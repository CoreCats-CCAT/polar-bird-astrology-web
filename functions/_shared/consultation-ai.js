const consultationReasoningEffort = 'high';
const providerDeadlineMs = 10 * 60 * 1000;
const spendingLimits = new Set([
  'credit_balance_exhausted', 'insufficient_quota', 'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded',
]);

// Log only bounded categories and the provider's correlation ID. Text, raw exceptions,
// response bodies, identities, credentials, and request headers never enter diagnostics.
export function errorCategory(error) {
  for (let detail = error, i = 0; detail && i < 4; detail = detail.cause, i++) {
    for (const code of ['SQLITE_BUSY', 'SQLITE_CONSTRAINT', 'SQLITE_FULL', 'SQLITE_IOERR', 'SQLITE_ERROR']) {
      if (typeof detail.message === 'string' && detail.message.includes(code)) return code;
    }
    if (['TimeoutError', 'AbortError', 'SyntaxError', 'TypeError', 'RangeError'].includes(detail.name)) {
      return detail.name;
    }
  }
  return 'unclassified';
}

function responseId(response) {
  const id = response.headers.get('x-request-id');
  return /^req_[a-zA-Z0-9-]{1,80}$/.test(id ?? '') ? id : undefined;
}

async function providerJson(reservation, env, endpoint, payload) {
  const remaining = reservation.expiresAt * 1000 - Date.now();
  if (!reservation.renewsMonthly && remaining <= 0) return { state: 'unavailable' };
  const timeout = reservation.renewsMonthly ? providerDeadlineMs : Math.min(providerDeadlineMs, remaining);
  const multipart = payload instanceof FormData;
  const headers = { Authorization: `Bearer ${env.OPENAI_API_KEY}`,
    'OpenAI-Organization': reservation.organization, 'OpenAI-Project': reservation.project };
  if (!multipart) headers['Content-Type'] = 'application/json';
  const response = await fetch('https://api.openai.com/v1/' + endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
    headers,
    body: multipart ? payload : JSON.stringify(payload),
  });
  const id = responseId(response);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const known = ['rate_limit_exceeded', 'context_length_exceeded',
      'model_not_found', 'invalid_api_key', 'invalid_value', 'unsupported_parameter', 'server_error'];
    const reported = error?.error?.code;
    const code = spendingLimits.has(reported) || known.includes(reported) ? reported : 'unclassified';
    console.warn('consultation-api', { stage: 'provider_status', endpoint, status: response.status, code, id });
    if (spendingLimits.has(code)) return { state: 'limit_reached' };
    if (endpoint === 'responses' && code === 'context_length_exceeded') return { state: 'input_too_long' };
    return { state: response.status === 429 ? 'rate_limited' : 'unavailable' };
  }
  try {
    return { body: await response.json(), id };
  } catch (error) {
    console.warn('consultation-api', { stage: 'provider_output', endpoint, id, reason: errorCategory(error) });
    return { state: 'error' };
  }
}

export async function transcribeAudio(reservation, env, bytes, locale) {
  const form = new FormData();
  form.set('file', new Blob([bytes], { type: 'audio/wav' }), 'question.wav');
  form.set('model', reservation.model);
  form.set('languages[]', locale);
  const result = await providerJson(reservation, env, 'audio/transcriptions', form);
  if (result.state) return result;
  const text = result.body?.text;
  if (typeof text !== 'string' || !text.trim()) {
    console.warn('consultation-api', { stage: 'transcription_output', id: result.id, reason: 'missing_text' });
    return { state: 'error' };
  }
  return { text: text.trim() };
}

export async function generateAnswer(reservation, env, prompt) {
  const result = await providerJson(reservation, env, 'responses', {
    model: reservation.model, ...prompt, store: false, service_tier: 'default',
    prompt_cache_options: { mode: 'explicit', ttl: '30m' },
    reasoning: { effort: reservation.model === 'gpt-6.2-sol' ? consultationReasoningEffort : 'low' },
    max_output_tokens: reservation.outputLimit,
  });
  if (result.state) return result;
  const { body, id } = result;
  const billing = { usage: body?.usage, model: body?.model, serviceTier: body?.service_tier };
  const output = Array.isArray(body?.output) ? body.output : [];
  const calls = output.filter(item => item?.type === 'function_call');
  if (body?.status === 'completed' && calls.length) {
    const [call] = calls;
    if (prompt.tool_choice === 'none' || calls.length !== 1 || !call.call_id ||
        typeof call.call_id !== 'string' || typeof call.name !== 'string' || typeof call.arguments !== 'string' ||
        !output.every(item => ['reasoning', 'message', 'function_call'].includes(item?.type))) {
      console.warn('consultation-api', { stage: 'provider_output', id, reason: 'invalid_read_call' });
      return { ...billing, state: 'error' };
    }
    // Replay stateless reasoning and the matching call in this request only.
    // The API's output provenance field is not part of a response input item.
    const continuation = output.map(({ created_by, ...item }) => item);
    return { ...billing, call, continuation };
  }
  const answer = output
    .filter(item => item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content))
    .flatMap(item => item.content)
    .map(part => part?.type === 'output_text' ? part.text : part?.type === 'refusal' ? part.refusal : '')
    .filter(text => typeof text === 'string' && text.trim()).join('\n').trim();
  if (body?.status !== 'completed' || !answer) {
    const reason = body?.incomplete_details?.reason;
    console.warn('consultation-api', { stage: 'provider_output', id,
      reason: ['max_output_tokens', 'content_filter'].includes(reason) ? reason : 'missing_completed_answer' });
    return { ...billing, state: 'error' };
  }
  return { ...billing, answer };
}
