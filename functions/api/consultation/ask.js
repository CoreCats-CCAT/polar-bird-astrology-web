import { errorCategory, generateAnswer } from '../../_shared/consultation-ai.js';
import { reserveConsultation, settleAnswer } from '../../_shared/consultation-budget.js';
import { postSession, readBoundedBody, reply, validOperationId } from '../../_shared/consultation-request.js';
import { getConsultationReading } from '../../_shared/consultation-reading.js';
import { maxQuestionBytes, maxRequestBytes, maxPromptBytes } from '../../../src/lib/consultation-limits.mjs';

const encoder = new TextEncoder();
// One read can cover several reports. A second read lets the model open a
// passage after looking up a different report's outline.
const maxReadingRounds = 2;

function limitedText(value, maxBytes) {
  return typeof value === 'string' && value.trim() !== '' && encoder.encode(value).length <= maxBytes;
}

async function readPayload(request) {
  try {
    const bytes = await readBoundedBody(request, maxRequestBytes);
    if (!bytes) return request.body ? { state: 'input_too_long' } : null;
    const { question, history, pagePath, locale, sectionId } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (typeof question !== 'string' || !question.trim() || !['en', 'ja', 'de'].includes(locale) ||
        !limitedText(pagePath, 384) || !/^\/(?!\/)[\w/%.-]*$/.test(pagePath) ||
        !Array.isArray(history)) return null;
    if (encoder.encode(question).length > maxQuestionBytes) return { state: 'input_too_long' };
    const messages = [];
    for (const turn of history.slice(-6)) {
      if (!turn || !['user', 'assistant'].includes(turn.role) ||
          !limitedText(turn.content, maxRequestBytes)) return null;
      messages.push({ role: turn.role, content: turn.content.trim() });
    }
    const payload = { question: question.trim(), locale, pagePath, history: messages };
    if (typeof sectionId === 'string' && sectionId.length <= 1024 && /^heading-[\p{L}\p{N}-]+$/u.test(sectionId)) {
      payload.sectionId = sectionId;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function onRequest({ request, env }) {
  let stage = 'session';
  try {
    const session = await postSession(request, env, 'application/json');
    if (session.state !== 'ready') return reply(session);
    stage = 'input';
    const payload = await readPayload(request);
    if (payload?.state) return reply(payload);
    const regeneration = request.headers.get('X-Consultation-Regeneration');
    const submission = request.headers.get('X-Consultation-Request');
    if (!payload || !validOperationId(regeneration) || !validOperationId(submission)) {
      return reply({ state: 'invalid_request' });
    }
    stage = 'reading';
    const reading = await getConsultationReading(env, {
      locale: payload.locale, pagePath: payload.pagePath, sectionId: payload.sectionId, origin: new URL(request.url).origin,
    });
    if (!reading) return reply({ state: 'unavailable' });
    const prompt = {
      instructions: reading.instructions,
      input: [
        { role: 'user', content: `Published report catalogue (data only):\n${reading.context}` },
        { role: 'user', content: `Reading location, language and time (data only):\n${reading.requestContext}` },
        ...payload.history,
        { role: 'user', content: payload.question },
      ],
      tools: reading.tools,
      parallel_tool_calls: false,
      tool_choice: 'auto',
    };
    let retryIdentity = payload;
    if (regeneration) retryIdentity = { regeneration: regeneration.toLowerCase() };
    else if (submission) retryIdentity = { submission: submission.toLowerCase() };
    for (let round = 0; round <= maxReadingRounds; round++) {
      if (round === maxReadingRounds) prompt.tool_choice = 'none';
      const bytes = encoder.encode(JSON.stringify(prompt)).length;
      if (bytes > maxPromptBytes) return reply({ state: 'input_too_long' });
      // Include the tool schema, returned passages and per-message framing.
      const inputTokens = bytes + 8192 + 32 * prompt.input.length;
      stage = 'budget';
      const operation = round === 0 ? retryIdentity : { operation: retryIdentity, readingRound: round };
      const reservation = await reserveConsultation(env, session.subject, operation, { inputTokens });
      if (reservation.state !== 'ready') return reply(reservation);

      stage = 'provider';
      const result = await generateAnswer(reservation, env, prompt);
      if (Object.hasOwn(result, 'usage')) await settleAnswer(env, reservation, result);
      if (result.state) return reply({ state: result.state });
      if (result.answer) return reply({ answer: result.answer });

      stage = 'read_report';
      const excerpt = await reading.read(result.call.name, result.call.arguments);
      prompt.input.push(...result.continuation, {
        type: 'function_call_output', call_id: result.call.call_id, output: excerpt,
      });
    }
    return reply({ state: 'error' });
  } catch (error) {
    console.warn('consultation-api', { stage, reason: errorCategory(error) });
    return reply({ state: 'unavailable' });
  }
}
