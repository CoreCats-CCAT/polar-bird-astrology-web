import { errorCategory, transcribeAudio } from '../../_shared/consultation-ai.js';
import { reserveConsultation } from '../../_shared/consultation-budget.js';
import { postSession, readBoundedBody, reply } from '../../_shared/consultation-request.js';

const wavHeaderBytes = 44;
const bytesPerSecond = 16000 * 2;
const maxWavBytes = wavHeaderBytes + bytesPerSecond * 60;

function isSupportedWav(bytes) {
  if (!bytes || bytes.length <= wavHeaderBytes || bytes.length > maxWavBytes || bytes.length % 2 !== 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Only canonical RIFF PCM with a single data chunk. Every two data bytes
  // represent exactly one sample, so the file size bounds the actual duration.
  return view.getUint32(0) === 0x52494646 && view.getUint32(4, true) === bytes.length - 8 &&
    view.getUint32(8) === 0x57415645 && view.getUint32(12) === 0x666d7420 &&
    view.getUint32(16, true) === 16 && view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === 16000 && view.getUint32(28, true) === bytesPerSecond &&
    view.getUint16(32, true) === 2 && view.getUint16(34, true) === 16 &&
    view.getUint32(36) === 0x64617461 && view.getUint32(40, true) === bytes.length - wavHeaderBytes;
}

export async function onRequest({ request, env }) {
  let stage = 'voice_session';
  try {
    const session = await postSession(request, env, 'audio/wav');
    if (session.state !== 'ready') return reply(session);
    if (!env.CONSULTATION_READINGS) return reply({ state: 'unavailable' });
    stage = 'voice_input';
    const locale = new URL(request.url).searchParams.get('locale');
    if (!['ja', 'en', 'de'].includes(locale)) return reply({ state: 'invalid_request' });
    const bytes = await readBoundedBody(request, maxWavBytes);
    if (!isSupportedWav(bytes)) return reply({ state: 'invalid_request' });
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    // Wrapped in the same keyed retry fingerprint as other operations. Neither
    // the audio nor its unkeyed digest is written to the ledger.
    stage = 'voice_budget';
    const reservation = await reserveConsultation(env, session.subject, { audio: [...digest] }, { audio: true });
    if (reservation.state !== 'ready') return reply(reservation);
    stage = 'voice_provider';
    return reply(await transcribeAudio(reservation, env, bytes, locale));
  } catch (error) {
    console.warn('consultation-api', { stage, reason: errorCategory(error) });
    return reply({ state: 'unavailable' });
  }
}
