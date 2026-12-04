import { errorCategory, transcribeAudio } from '../../_shared/consultation-ai.js';
import { reserveConsultation } from '../../_shared/consultation-budget.js';
import { postSession, readBoundedBody, reply, validOperationId } from '../../_shared/consultation-request.js';
import { audioSampleRate, maxAudioSeconds, maxAudioWavBytes } from '../../../src/lib/consultation-limits.mjs';

const wavHeaderBytes = 44;
const bytesPerSecond = audioSampleRate * 2;
const maxWavBytes = Math.min(maxAudioWavBytes, wavHeaderBytes + bytesPerSecond * maxAudioSeconds);

function isSupportedWav(bytes) {
  if (!bytes || bytes.length <= wavHeaderBytes || bytes.length > maxWavBytes || bytes.length % 2 !== 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Only canonical RIFF PCM with a single data chunk. Every two data bytes
  // represent exactly one sample, so the file size bounds the actual duration.
  return view.getUint32(0) === 0x52494646 && view.getUint32(4, true) === bytes.length - 8 &&
    view.getUint32(8) === 0x57415645 && view.getUint32(12) === 0x666d7420 &&
    view.getUint32(16, true) === 16 && view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === audioSampleRate && view.getUint32(28, true) === bytesPerSecond &&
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
    const submission = request.headers.get('X-Consultation-Request');
    if (!['ja', 'en', 'de'].includes(locale) || !validOperationId(submission)) return reply({ state: 'invalid_request' });
    const bytes = await readBoundedBody(request, maxWavBytes);
    if (!isSupportedWav(bytes)) return reply({ state: 'invalid_request' });
    // Older clients identify retries by the recording. Only the keyed
    // fingerprint goes into the ledger in either case.
    const retryIdentity = submission ? { submission: submission.toLowerCase() } :
      { audio: [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))] };
    stage = 'voice_budget';
    const audioSamples = (bytes.length - wavHeaderBytes) / 2;
    const reservation = await reserveConsultation(env, session.subject, retryIdentity, { audioSamples });
    if (reservation.state !== 'ready') return reply(reservation);
    stage = 'voice_provider';
    return reply(await transcribeAudio(reservation, env, bytes, locale));
  } catch (error) {
    console.warn('consultation-api', { stage, reason: errorCategory(error) });
    return reply({ state: 'unavailable' });
  }
}
