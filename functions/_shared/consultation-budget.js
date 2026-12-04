import { errorCategory } from './consultation-ai.js';
import { audioSampleRate, maxAudioSeconds, solMaxInputTokens } from '../../src/lib/consultation-limits.mjs';

// Global Standard text pricing. The rate card must match the operator's grant.
export const modelRates = new Map([
  ['gpt-6-luna', { card: 'standard-0.10-0.125-0.50', maxInputRate: 0.125, outputRate: 0.5, inputCeiling: 1_050_000 }],
  ['gpt-6.2-sol', { card: 'standard-2.00-2.50-10.00', maxInputRate: 2.5, outputRate: 10, inputCeiling: solMaxInputTokens }],
]);

const outputLimit = 32768; // Includes hidden reasoning and the visible answer.
const expiryMarginSeconds = 300;
export const cycleCeilingMicrousd = 200_000_000;
export const audioRateCard = 'gpt-transcribe-0.0045-per-minute';
const audioMinuteCost = 4500;
const encoder = new TextEncoder();

// USD per million tokens equals micro-USD per token. Charge all input at
// the highest applicable 30-minute cache rate, without assuming a cache hit.
function textCost(rates, input, output) {
  const longContext = input > 272000;
  return Math.ceil(input * rates.maxInputRate * (longContext ? 2 : 1) +
    output * rates.outputRate * (longContext ? 1.5 : 1));
}

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function receiptKeys(secret, subject, payload, audio) {
  // Scope both tags to the ledger. A database reader cannot test guesses at chat text.
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const [actor, request] = await Promise.all([
    crypto.subtle.sign('HMAC', key, encoder.encode((audio ? 'consultation/voice-quota/' : 'consultation/quota/') + subject)),
    crypto.subtle.sign('HMAC', key, encoder.encode('consultation/retry/' + subject + '/' + JSON.stringify(payload))),
  ]);
  return { actor: hex(actor), request: hex(request) };
}

async function loadFundedGrant(env, { inputTokens = 0, audioSamples } = {}) {
  const db = env.CONSULTATION_DB;
  if (!db || typeof env.OPENAI_API_KEY !== 'string' || !env.OPENAI_API_KEY.trim()) {
    console.warn('consultation-api', { stage: 'provider_configuration' });
    return { state: 'unavailable' };
  }
  const grant = await db.prepare(`
    SELECT starts_at, expires_at, organization_id, project_id, model, rate_card, audio_rate_card, budget_microusd, reserved_microusd
    FROM consultation_grants WHERE starts_at <= unixepoch() AND expires_at > unixepoch() + ?
  `).bind(expiryMarginSeconds).first();
  if (!grant) {
    console.warn('consultation-api', { stage: 'budget', reason: 'no_current_grant' });
    return { state: 'unavailable' };
  }
  if (![grant.budget_microusd, grant.reserved_microusd].every(value =>
      Number.isSafeInteger(value) && value >= 0 && value <= cycleCeilingMicrousd)) {
    console.warn('consultation-api', { stage: 'budget', reason: 'invalid_cycle_amount' });
    return { state: 'unavailable' };
  }
  const rates = modelRates.get(grant.model);
  if (!rates || rates.card !== grant.rate_card ||
      !/^org[-_][A-Za-z0-9_-]{1,120}$/.test(grant.organization_id) ||
      !/^proj_[A-Za-z0-9_-]{1,120}$/.test(grant.project_id)) {
    console.warn('consultation-api', { stage: 'budget', reason: rates?.card === grant.rate_card ? 'billing_scope' : 'model_rate_card' });
    return { state: 'unavailable' };
  }

  const audio = audioSamples !== undefined;
  if (audio && (!Number.isSafeInteger(audioSamples) || audioSamples < 1 || audioSamples > audioSampleRate * maxAudioSeconds)) {
    return { state: 'invalid_request' };
  }
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0) return { state: 'invalid_request' };
  if (audio && grant.audio_rate_card !== audioRateCard) return { state: 'unavailable' };
  // A valid request cannot be billed for input beyond the model's input window.
  const boundedInput = Math.min(inputTokens, rates.inputCeiling);
  const cost = audio ? Math.ceil(audioSamples / (audioSampleRate * 60)) * audioMinuteCost :
    textCost(rates, boundedInput, outputLimit);
  const remaining = grant.budget_microusd - grant.reserved_microusd;
  if (remaining < cost) return { state: 'limit_reached' };
  return { state: 'ready', grant, cost, boundedInput, voiceAvailable: grant.audio_rate_card === audioRateCard && remaining >= audioMinuteCost };
}

export async function getConsultationAvailability(env) {
  try {
    const { state, voiceAvailable } = await loadFundedGrant(env);
    return voiceAvailable ? { state, voiceAvailable } : { state };
  } catch (error) {
    console.warn('consultation-api', { stage: 'budget_status', reason: errorCategory(error) });
    return { state: 'unavailable' };
  }
}

export async function reserveConsultation(env, subject, payload, units) {
  if (!units || (!units.inputTokens && !units.audioSamples)) return { state: 'invalid_request' };
  const audio = units.audioSamples !== undefined;
  const funding = await loadFundedGrant(env, units);
  if (funding.state !== 'ready') return { state: funding.state };
  const { grant, cost } = funding;
  const db = env.CONSULTATION_DB;
  const keys = await receiptKeys(env.CONSULTATION_AUTH_SECRET, subject, payload, audio);
  // One SQLite write (including the charge trigger) serializes all allocators.
  // Recheck every billing assumption at the point of commitment.
  const reserved = await db.prepare(`
    INSERT INTO consultation_reservations (grant_start, created_at, subject_key, request_key, cost_microusd)
    SELECT starts_at, unixepoch(), ?, ?, ? FROM consultation_grants
    WHERE starts_at = ? AND starts_at <= unixepoch() AND expires_at > unixepoch() + ?
      AND model = ? AND rate_card = ? AND organization_id = ? AND project_id = ?
      AND (? = 0 OR audio_rate_card = ?)
      AND budget_microusd BETWEEN 0 AND ? AND reserved_microusd BETWEEN 0 AND ?
      AND budget_microusd - reserved_microusd >= ?
      AND NOT EXISTS (SELECT 1 FROM consultation_reservations
           WHERE subject_key = ? AND request_key = ? AND created_at >= unixepoch() - 86400)
    RETURNING rowid AS id, cost_microusd
  `).bind(keys.actor, keys.request, cost, grant.starts_at, expiryMarginSeconds,
    grant.model, grant.rate_card, grant.organization_id, grant.project_id, Number(audio), audioRateCard,
    cycleCeilingMicrousd, cycleCeilingMicrousd, cost,
    keys.actor, keys.request).first();
  if (reserved?.cost_microusd !== cost) {
    const current = await loadFundedGrant(env, units);
    return { state: current.state === 'ready' ? 'rate_limited' : current.state };
  }
  return { state: 'ready', model: audio ? 'gpt-transcribe' : grant.model, outputLimit,
    grantStart: grant.starts_at, id: reserved.id, requestKey: keys.request, cost,
    inputTokens: audio ? undefined : funding.boundedInput,
    organization: grant.organization_id, project: grant.project_id, expiresAt: grant.expires_at,
    dispatchBefore: grant.expires_at - expiryMarginSeconds };
}

export async function settleAnswer(env, reservation, result) {
  if (result.model !== reservation.model || result.serviceTier !== 'default') {
    console.warn('consultation-api', { stage: 'settlement', reason: 'unconfirmed_model_or_tier' });
    return;
  }
  const input = result.usage?.input_tokens;
  const output = result.usage?.output_tokens;
  if (!Number.isSafeInteger(input) || input < 1 || input > reservation.inputTokens ||
      !Number.isSafeInteger(output) || output < 1 || output > reservation.outputLimit ||
      result.usage.total_tokens !== input + output) {
    console.warn('consultation-api', { stage: 'settlement', reason: 'unconfirmed_usage' });
    return;
  }
  const cost = textCost(modelRates.get(reservation.model), input, output);
  if (cost >= reservation.cost) return;
  const key = [reservation.id, reservation.requestKey, reservation.grantStart, reservation.cost];
  const matches = 'rowid = ? AND request_key = ? AND grant_start = ? AND cost_microusd = ?';
  const db = env.CONSULTATION_DB;
  try {
    // Both writes commit together. Only the original charge can release
    // the surplus, even if settlement is retried after a lost database reply.
    await db.batch([
      db.prepare(`UPDATE consultation_grants SET reserved_microusd = reserved_microusd - ?
        WHERE starts_at = ? AND EXISTS (SELECT 1 FROM consultation_reservations WHERE ${matches})`)
        .bind(reservation.cost - cost, reservation.grantStart, ...key),
      db.prepare(`UPDATE consultation_reservations SET cost_microusd = ? WHERE ${matches}`).bind(cost, ...key),
    ]);
  } catch (error) {
    console.warn('consultation-api', { stage: 'settlement', reason: errorCategory(error) });
  }
}
