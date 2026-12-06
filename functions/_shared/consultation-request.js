import { getConsultationSession } from './consultation-auth.js';

const statuses = {
  invalid_request: 400, input_too_long: 413, login_required: 401, verification_required: 403,
  limit_reached: 429, account_limit_reached: 429, account_request_too_large: 429, rate_limited: 429,
  unavailable: 503, error: 502, session_changed: 409,
};

export function validOperationId(id) {
  return id === null || /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id);
}

export function reply(body) {
  return Response.json(body, {
    status: body.state ? statuses[body.state] : 200,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function postSession(request, env, contentType) {
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(request.url).origin ||
      request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== contentType) {
    return { state: 'invalid_request' };
  }
  const session = await getConsultationSession(request, env);
  if (session.sessionTag && request.headers.get('X-Consultation-Session') !== session.sessionTag) {
    return { state: 'session_changed' };
  }
  if (session.state === 'ready' && session.subject) return session;
  return { state: ['login_required', 'verification_required'].includes(session.state) ? session.state : 'unavailable' };
}

export async function readBoundedBody(request, limit) {
  if (!request.body || Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
