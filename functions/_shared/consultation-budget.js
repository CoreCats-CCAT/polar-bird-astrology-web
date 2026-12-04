import { errorCategory } from './consultation-ai.js';

// Global Standard text pricing. The rate card must match the operator's grant.
export const modelRates = new Map([
  ['gpt-6-luna', { card: 'standard-0.10-0.125-0.50', maxInputRate: 0.125, outputRate: 0.5, outputLimit: 1024 }],
  ['gpt-6.2-sol', { card: 'standard-2.00-2.50-10.00', maxInputRate: 2.5, outputRate: 10, outputLimit: 2048 }],
]);

// One byte per token plus room for message framing and server instructions.
// The actual serialized prompt must fit in 56 KiB. The long-context tariff cannot apply.
const inputTokenCeiling = 65536;
const expiryMarginSeconds = 300;
export const cycleCeilingMicrousd = 200_000_000;
export const audioRateCard = 'gpt-transcribe-0.0045-per-minute';
const audioCost = 4500; // Reserve a full minute for each validated recording of up to 60 seconds.
const encoder = new TextEncoder();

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

async function loadFundedGrant(env, audio = false) {
  const db = env.CONSULTATION_DB;
  if (!db || typeof env.OPENAI_API_KEY !== 'string' || !env.OPENAI_API_KEY.trim()) {
    console.warn('consultation-api', { stage: 'provider_configuration' });
    return { state: 'unavailable' };
  }
  const grant = await db.prepare(`
    SELECT starts_at, expires_at, organization_id, project_id, model, rate_card, audio_rate_card, budget_microusd, reserved_microusd, daily_limit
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

  // USD per million tokens numerically equals micro-USD per token.
  if (audio && grant.audio_rate_card !== audioRateCard) return { state: 'unavailable' };
  const cost = audio ? audioCost : Math.ceil(inputTokenCeiling * rates.maxInputRate + rates.outputLimit * rates.outputRate);
  const remaining = grant.budget_microusd - grant.reserved_microusd;
  if (remaining < cost) return { state: 'limit_reached' };
  return { state: 'ready', grant, rates, cost, voiceAvailable: grant.audio_rate_card === audioRateCard && remaining >= audioCost };
}

export async function getConsultationAvailability(env) {
  try {
    const { state, voiceAvailable, grant } = await loadFundedGrant(env);
    if (!voiceAvailable) return { state };
    const limit = grant.daily_limit;
    return Number.isSafeInteger(limit) && limit >= 1
      ? { state, voiceAvailable, voiceDailyLimit: limit }
      : { state, voiceAvailable };
  } catch (error) {
    console.warn('consultation-api', { stage: 'budget_status', reason: errorCategory(error) });
    return { state: 'unavailable' };
  }
}

export async function reserveConsultation(env, subject, payload, { audio = false } = {}) {
  const funding = await loadFundedGrant(env, audio);
  if (funding.state !== 'ready') return { state: funding.state };
  const { grant, rates, cost } = funding;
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
      AND (SELECT COUNT(*) FROM consultation_reservations
           WHERE subject_key = ? AND created_at >= unixepoch('now','start of day')) < daily_limit
      AND NOT EXISTS (SELECT 1 FROM consultation_reservations
           WHERE subject_key = ? AND request_key = ? AND created_at >= unixepoch() - 86400)
    RETURNING cost_microusd
  `).bind(keys.actor, keys.request, cost, grant.starts_at, expiryMarginSeconds,
    grant.model, grant.rate_card, grant.organization_id, grant.project_id, Number(audio), audioRateCard,
    cycleCeilingMicrousd, cycleCeilingMicrousd, cost,
    keys.actor, keys.actor, keys.request).first();
  if (reserved?.cost_microusd !== cost) {
    const current = await loadFundedGrant(env, audio);
    return { state: current.state === 'ready' ? 'rate_limited' : current.state };
  }
  return { state: 'ready', model: audio ? 'gpt-transcribe' : grant.model, outputLimit: rates.outputLimit,
    organization: grant.organization_id, project: grant.project_id, dispatchBefore: grant.expires_at - expiryMarginSeconds };
}
