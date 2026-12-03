const providerDeadlineMs = 45000;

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

export async function generateAnswer(reservation, env, prompt) {
  if (Math.floor(Date.now() / 1000) >= reservation.dispatchBefore) return { state: 'unavailable' };
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(providerDeadlineMs),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      'OpenAI-Organization': reservation.organization, 'OpenAI-Project': reservation.project },
    body: JSON.stringify({
      model: reservation.model, ...prompt, store: false, service_tier: 'default',
      prompt_cache_options: { mode: 'explicit', ttl: '30m' }, reasoning: { effort: 'low' },
      max_output_tokens: reservation.outputLimit,
    }),
  });
  const id = responseId(response);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const known = ['credit_balance_exhausted', 'insufficient_quota', 'rate_limit_exceeded',
      'model_not_found', 'invalid_api_key', 'invalid_value', 'unsupported_parameter', 'server_error'];
    const code = known.includes(error?.error?.code) ? error.error.code : 'unclassified';
    console.warn('consultation-api', { stage: 'provider_status', status: response.status, code, id });
    if (['credit_balance_exhausted', 'insufficient_quota'].includes(code)) return { state: 'limit_reached' };
    return { state: response.status === 429 ? 'rate_limited' : 'unavailable' };
  }
  let body;
  try {
    body = await response.json();
  } catch (error) {
    console.warn('consultation-api', { stage: 'provider_output', id, reason: errorCategory(error) });
    return { state: 'error' };
  }
  const answer = Array.isArray(body?.output) ? body.output
    .filter(item => item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content))
    .flatMap(item => item.content)
    .map(part => part?.type === 'output_text' ? part.text : part?.type === 'refusal' ? part.refusal : '')
    .filter(text => typeof text === 'string' && text.trim()).join('\n').trim() : '';
  if (body?.status !== 'completed' || !answer) {
    const reason = body?.incomplete_details?.reason;
    console.warn('consultation-api', { stage: 'provider_output', id,
      reason: ['max_output_tokens', 'content_filter'].includes(reason) ? reason : 'missing_completed_answer' });
    return { state: 'error' };
  }
  return { answer };
}
