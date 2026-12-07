import { errorCategory } from './consultation-ai.js';
import { audioSampleRate, maxAudioSeconds, solMaxInputTokens } from '../../src/lib/consultation-limits.mjs';

// Global Standard prices in nano-USD per token. The card must match the operator's grant.
export const modelRates = new Map([
  ['gpt-6-luna', { card: 'standard-0.10-0.125-0.50', inputRate: 100, cacheReadRate: 10,
    cacheWriteRate: 125, outputRate: 500, inputCeiling: 1_050_000 }],
  ['gpt-6.2-sol', { card: 'standard-2.00-2.50-10.00', inputRate: 2000, cacheReadRate: 100,
    cacheWriteRate: 2500, outputRate: 10000, inputCeiling: solMaxInputTokens }],
]);

const outputLimit = 32768; // Includes hidden reasoning and the visible answer.
export const cycleCeilingMicrousd = 200_000_000;
const accountCeilingMicrousd = 10_000_000;
const accountMonthStartSql = "unixepoch(unixepoch(), 'unixepoch', 'start of month')";
const accountResetSql = `unixepoch(${accountMonthStartSql}, 'unixepoch', '+1 month')`;
// Each origin keeps its own keyed pseudonyms. Verified monthly records for
// the same Core ID share the cap, including a session that crosses midnight.
const accountUsageSql = `
  SELECT coalesce(sum(usage.reserved_microusd), 0) AS used
  FROM (SELECT ? AS reset_at, ? AS account_key) AS this_month
  LEFT JOIN consultation_account_months AS current USING (reset_at, account_key)
  LEFT JOIN consultation_account_months AS previous ON previous.reset_at = ? AND previous.account_key = ?
  JOIN consultation_account_months AS usage ON usage.reset_at = this_month.reset_at
    AND (usage.account_key = this_month.account_key OR usage.core_id = coalesce(current.core_id, previous.core_id))
`;
export const audioRateCard = 'gpt-transcribe-0.0045-per-minute';
const audioMinuteCost = 4500;
const encoder = new TextEncoder();

function budgetDatabase(env) {
  return env.CONSULTATION_BUDGET_DB ?? env.CONSULTATION_DB;
}

function textCost(rates, input, output, { cached = 0, written = 0 } = {}) {
  const longContext = input > 272000;
  const inputCost = (input - cached - written) * rates.inputRate + cached * rates.cacheReadRate +
    written * rates.cacheWriteRate;
  const outputCost = output * rates.outputRate;
  return Math.ceil((inputCost * (longContext ? 2 : 1) + outputCost * (longContext ? 1.5 : 1)) / 1000);
}

function cacheUsage(usage) {
  const details = usage.input_tokens_details;
  if (details === undefined) return {}; // The current explicit prompt has no cache breakpoint.
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const { cached_tokens: cached = 0, cache_write_tokens: written = 0, cache_write_tokens_details: lifetimes } = details;
  if (![cached, written].every(value => Number.isSafeInteger(value) && value >= 0) ||
      cached + written > usage.input_tokens) return null;
  if (lifetimes === undefined) return written === 0 ? { cached } : null;
  // Consultation requests allow at most 30-minute writes. An unknown or longer
  // lifetime cannot be reconciled with the price reserved before dispatch.
  if (!lifetimes || Object.keys(lifetimes).length !== 2 ||
      lifetimes.ttl_30m_tokens !== written || lifetimes.ttl_12h_tokens !== 0) return null;
  return { cached, written };
}

function minimumOperation(textMinimum, voiceEnabled) {
  return voiceEnabled ? Math.min(textMinimum, audioMinuteCost) : textMinimum;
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

async function accountKeyForMonth(secret, subject, resetAt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const message = encoder.encode(`consultation/account-month/v1:${resetAt}:${subject}`);
  return hex(await crypto.subtle.sign('HMAC', key, message));
}

async function accountWindow(db, secret, subject) {
  const { reset_at: resetAt, previous_reset_at: previousResetAt } = await db.prepare(`
    SELECT ${accountResetSql} AS reset_at,
      CASE WHEN unixepoch() <= ${accountMonthStartSql} + 2 * 86400 THEN ${accountMonthStartSql} END AS previous_reset_at
  `).bind().first();
  if (!Number.isSafeInteger(resetAt)) throw new RangeError('Missing consultation account month boundary');
  const account = { resetAt, previousResetAt, accountKey: await accountKeyForMonth(secret, subject, resetAt), previousKey: null };
  if (previousResetAt !== null) {
    const previousKey = await accountKeyForMonth(secret, subject, previousResetAt);
    const prior = await db.prepare(`
      SELECT 1 AS identified FROM consultation_account_months
      WHERE reset_at = ? AND account_key = ? AND core_id IS NOT NULL
    `).bind(previousResetAt, previousKey).first();
    if (prior) account.previousKey = previousKey;
  }
  return account;
}

export async function prepareConsultationLoginMonth(env, subject, coreId) {
  const db = budgetDatabase(env);
  const { resetAt, accountKey } = await accountWindow(db, env.CONSULTATION_AUTH_SECRET, subject);
  return db.prepare(`
    INSERT INTO consultation_account_months (reset_at, account_key, reserved_microusd, core_id)
    VALUES (?, ?, 0, ?)
    ON CONFLICT (reset_at, account_key) DO UPDATE SET core_id = excluded.core_id
    WHERE consultation_account_months.core_id IS NULL
  `).bind(resetAt, accountKey, coreId);
}

function monthlyGrantPeriod(renewal, nowSeconds) {
  const anchor = new Date(renewal.anchor_at * 1000);
  const now = new Date(nowSeconds * 1000);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  function boundary(monthOfYear) {
    const lastDay = new Date(Date.UTC(year, monthOfYear + 1, 0)).getUTCDate();
    const day = Math.min(anchor.getUTCDate(), lastDay);
    return Date.UTC(year, monthOfYear, day, anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds()) / 1000;
  }
  const current = boundary(month);
  const [start, end] = current <= nowSeconds ? [current, boundary(month + 1)] : [boundary(month - 1), current];
  return [Math.max(start, renewal.starts_at), end];
}

async function createCurrentMonthlyGrant(db) {
  const renewal = await db.prepare(`
    SELECT starts_at, anchor_at, template_grant_start, unixepoch() AS observed_at
    FROM consultation_monthly_renewal
    WHERE singleton = 1 AND enabled = 1 AND starts_at <= unixepoch()
  `).bind().first();
  if (!renewal) return;

  const [startsAt, expiresAt] = monthlyGrantPeriod(renewal, renewal.observed_at);
  // Recheck the active rule and non-overlap in the same write that inserts the period.
  // SQLite serializes concurrent writers; only the current period is considered.
  await db.prepare(`
    INSERT INTO consultation_grants
      (starts_at, expires_at, organization_id, project_id, model, rate_card, audio_rate_card,
       budget_microusd, daily_limit, renews_monthly)
    SELECT ?, ?, template.organization_id, template.project_id, template.model, template.rate_card,
      template.audio_rate_card,
      CASE WHEN renewal.starts_at = ?
        THEN min(template.budget_microusd, coalesce(renewal.first_budget_microusd, template.budget_microusd))
        ELSE template.budget_microusd END,
      template.daily_limit, 1
    FROM consultation_monthly_renewal AS renewal
    JOIN consultation_grants AS template ON template.starts_at = renewal.template_grant_start
    WHERE renewal.singleton = 1 AND renewal.enabled = 1 AND renewal.starts_at = ?
      AND renewal.anchor_at = ? AND renewal.template_grant_start = ? AND template.renews_monthly = 0
      AND ? <= unixepoch() AND ? > unixepoch()
      AND NOT EXISTS (SELECT 1 FROM consultation_grants WHERE starts_at < ? AND expires_at > ?)
  `).bind(startsAt, expiresAt, startsAt, renewal.starts_at, renewal.anchor_at, renewal.template_grant_start,
    startsAt, expiresAt, expiresAt, startsAt).run();
  return expiresAt;
}

async function activeGrant(db) {
  const query = db.prepare(`
    SELECT starts_at, expires_at, organization_id, project_id, model, rate_card, audio_rate_card,
      budget_microusd, reserved_microusd, renews_monthly
    FROM consultation_grants WHERE starts_at <= unixepoch() AND expires_at > unixepoch()
  `).bind();
  const current = await query.first();
  if (current) return current;
  const expiry = await createCurrentMonthlyGrant(db);
  if (expiry === undefined) return null;
  const created = await query.first();
  if (created) return created;
  const elapsed = await db.prepare('SELECT unixepoch() >= ? AS passed').bind(expiry).first();
  if (!elapsed?.passed) return null;
  // A boundary can pass between reading the calendar and committing the grant.
  // Try the period that is current now, without filling the elapsed one.
  await createCurrentMonthlyGrant(db);
  return query.first();
}

async function loadFundedGrant(env, units) {
  const db = budgetDatabase(env);
  if (!db || typeof env.OPENAI_API_KEY !== 'string' || !env.OPENAI_API_KEY.trim()) {
    console.warn('consultation-api', { stage: 'provider_configuration' });
    return { state: 'unavailable' };
  }
  const grant = await activeGrant(db);
  if (!grant) {
    console.warn('consultation-api', { stage: 'budget', reason: 'no_current_grant' });
    return { state: 'unavailable' };
  }
  return grantFunding(grant, units);
}

function grantFunding(grant, { inputTokens = 0, audioSamples } = {}) {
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
  // Before usage is confirmed, cover the maximum 30-minute cache-write rate.
  const cost = audio ? Math.ceil(audioSamples / (audioSampleRate * 60)) * audioMinuteCost :
    textCost(rates, boundedInput, outputLimit, { written: boundedInput });
  const sharedRemaining = grant.budget_microusd - grant.reserved_microusd;
  const textMinimum = textCost(rates, 0, outputLimit);
  const voiceAvailable = grant.audio_rate_card === audioRateCard && sharedRemaining >= audioMinuteCost;
  const operationMinimum = minimumOperation(textMinimum, voiceAvailable);
  return { state: sharedRemaining < cost ? 'limit_reached' : 'ready',
    grant, cost, boundedInput, textMinimum, voiceAvailable, operationMinimum, sharedRemaining };
}

async function fundingDenial(db, { state, grant }, units) {
  const denial = { state };
  if (state !== 'limit_reached') return denial;

  try {
    // An expiry alone promises no renewal. Read the enabled rule, its template
    // and any intervening fixed grant together, while the denied grant is active.
    const renewal = await db.prepare(`
      SELECT rule.starts_at, rule.anchor_at, rule.first_budget_microusd,
        template.budget_microusd, template.organization_id, template.project_id,
        template.model, template.rate_card, template.audio_rate_card,
        (SELECT min(starts_at) FROM consultation_grants WHERE starts_at >= current.expires_at) AS next_grant_start
      FROM consultation_grants AS current
      JOIN consultation_monthly_renewal AS rule ON rule.singleton = 1 AND rule.enabled = 1
      JOIN consultation_grants AS template ON template.starts_at = rule.template_grant_start AND template.renews_monthly = 0
      WHERE current.starts_at = ? AND current.starts_at <= unixepoch() AND current.expires_at > unixepoch()
    `).bind(grant.starts_at).first();
    if (!renewal) return denial;
    let [start, end] = monthlyGrantPeriod(renewal, Math.max(grant.expires_at, renewal.starts_at));
    // A fixed grant can run past the start of a calculated monthly period.
    // The grant writer skips that whole overlapping period.
    if (start < grant.expires_at) [start, end] = monthlyGrantPeriod(renewal, end);
    if (renewal.next_grant_start !== null && renewal.next_grant_start < end) return denial;
    const budget = start === renewal.starts_at && renewal.first_budget_microusd !== null
      ? Math.min(renewal.budget_microusd, renewal.first_budget_microusd) : renewal.budget_microusd;
    const next = grantFunding({ ...renewal, budget_microusd: budget, reserved_microusd: 0 }, units);
    if (next.state === 'ready' || (!units && next.voiceAvailable)) denial.sharedResetAt = start;
  } catch (error) {
    console.warn('consultation-api', { stage: 'shared_renewal_status', reason: errorCategory(error) });
  }
  return denial;
}

export async function getConsultationAvailability(env, subject) {
  try {
    const db = budgetDatabase(env);
    const funding = await loadFundedGrant(env);
    const { state, voiceAvailable, operationMinimum } = funding;
    if (!subject || (state !== 'ready' && !voiceAvailable)) {
      return state === 'ready' && voiceAvailable ? { state, voiceAvailable } : fundingDenial(db, funding);
    }
    const account = await accountWindow(db, env.CONSULTATION_AUTH_SECRET, subject);
    const usage = await db.prepare(accountUsageSql)
      .bind(account.resetAt, account.accountKey, account.previousResetAt, account.previousKey).first();
    const remaining = accountCeilingMicrousd - usage.used;
    const accountResetAt = account.resetAt;
    if (remaining < operationMinimum) return { state: 'account_limit_reached', accountResetAt };
    if (voiceAvailable && remaining >= audioMinuteCost) return { state: 'ready', voiceAvailable: true, accountResetAt };
    return { state, accountResetAt };
  } catch (error) {
    console.warn('consultation-api', { stage: 'budget_status', reason: errorCategory(error) });
    return { state: 'unavailable' };
  }
}

export async function reserveConsultation(env, subject, payload, units) {
  if (!units || (!units.inputTokens && !units.audioSamples)) return { state: 'invalid_request' };
  const audio = units.audioSamples !== undefined;
  const funding = await loadFundedGrant(env, units);
  const db = budgetDatabase(env);
  if (!funding.grant || funding.sharedRemaining < funding.operationMinimum) return fundingDenial(db, funding, units);
  const secret = env.CONSULTATION_AUTH_SECRET;
  const keys = await receiptKeys(secret, subject, payload, audio);
  const attempt = async current => {
    const account = await accountWindow(db, secret, subject);
    return await reserveFromGrant(db, current, keys, audio, account) ??
      await reservationDenial(db, current, keys, account, units);
  };
  const first = await attempt(funding);
  if (first) return first;

  const current = await loadFundedGrant(env, units);
  if (!current.grant || current.sharedRemaining < current.operationMinimum) return fundingDenial(db, current, units);
  // Retry once when a period, price or remaining balance changed before the denial read.
  return await attempt(current) ?? { state: 'rate_limited' };
}

async function reserveFromGrant(db, { grant, cost, boundedInput }, keys, audio, account) {
  // One SQLite write (including the charge trigger) serializes all allocators.
  // Recheck every billing assumption at the point of commitment.
  const charge = db.prepare(`
    INSERT INTO consultation_reservations
      (grant_start, created_at, subject_key, request_key, cost_microusd, account_reset_at, account_key)
    SELECT starts_at, unixepoch(), ?, ?, ?, ?, ? FROM consultation_grants
    WHERE starts_at = ? AND starts_at <= unixepoch() AND expires_at > unixepoch()
      AND model = ? AND rate_card = ? AND organization_id = ? AND project_id = ?
      AND (? = 0 OR audio_rate_card = ?)
      AND budget_microusd BETWEEN 0 AND ? AND reserved_microusd BETWEEN 0 AND ?
      AND budget_microusd - reserved_microusd >= ?
      AND ${accountResetSql} = ?
      AND (${accountUsageSql}) <= ?
      AND NOT EXISTS (SELECT 1 FROM consultation_reservations
           WHERE subject_key = ? AND request_key = ? AND created_at >= unixepoch() - 86400)
    RETURNING rowid AS id, cost_microusd
  `).bind(keys.actor, keys.request, cost, account.resetAt, account.accountKey, grant.starts_at,
    grant.model, grant.rate_card, grant.organization_id, grant.project_id, Number(audio), audioRateCard,
    cycleCeilingMicrousd, cycleCeilingMicrousd, cost,
    account.resetAt, account.resetAt, account.accountKey, account.previousResetAt, account.previousKey,
    accountCeilingMicrousd - cost,
    keys.actor, keys.request);
  let reserved;
  if (account.previousKey) {
    // The current row exists only after a successful reservation or verified login.
    // Copy inside the reservation transaction without returning the Core ID to JS.
    const [inserted] = await db.batch([charge, db.prepare(`
      UPDATE consultation_account_months AS current SET core_id = previous.core_id
      FROM consultation_account_months AS previous
      WHERE current.reset_at = ? AND current.account_key = ? AND current.core_id IS NULL
        AND previous.reset_at = ? AND previous.account_key = ? AND previous.core_id IS NOT NULL
    `).bind(account.resetAt, account.accountKey, account.previousResetAt, account.previousKey)]);
    reserved = inserted.results[0];
  } else {
    reserved = await charge.first();
  }
  if (reserved?.cost_microusd !== cost) return null;
  return { state: 'ready', model: audio ? 'gpt-transcribe' : grant.model, outputLimit,
    grantStart: grant.starts_at, id: reserved.id, requestKey: keys.request, cost,
    inputTokens: audio ? undefined : boundedInput,
    organization: grant.organization_id, project: grant.project_id, expiresAt: grant.expires_at,
    renewsMonthly: grant.renews_monthly === 1 };
}

async function reservationDenial(db, { grant, cost, textMinimum }, keys, account, units) {
  const latest = await db.prepare(`
    WITH active_grant AS (
      SELECT budget_microusd - reserved_microusd AS remaining, audio_rate_card
      FROM consultation_grants
      WHERE starts_at = ? AND starts_at <= unixepoch() AND expires_at > unixepoch()
        AND model = ? AND rate_card = ? AND organization_id = ? AND project_id = ?
        AND (? = 0 OR audio_rate_card = ?)
    )
    SELECT ${accountResetSql} AS reset_at,
      EXISTS (SELECT 1 FROM consultation_reservations
        WHERE subject_key = ? AND request_key = ? AND created_at >= unixepoch() - 86400) AS duplicate,
      (SELECT remaining FROM active_grant) AS shared_remaining,
      (SELECT audio_rate_card FROM active_grant) AS audio_rate_card,
      (${accountUsageSql}) AS account_used
  `).bind(grant.starts_at, grant.model, grant.rate_card, grant.organization_id, grant.project_id,
    Number(units.audioSamples !== undefined), audioRateCard, keys.actor, keys.request,
    account.resetAt, account.accountKey, account.previousResetAt, account.previousKey).first();
  if (latest.duplicate) return { state: 'rate_limited' };
  if (latest.reset_at !== account.resetAt || latest.shared_remaining === null) return null;
  const remaining = accountCeilingMicrousd - latest.account_used;
  const voiceAvailable = latest.audio_rate_card === audioRateCard && latest.shared_remaining >= audioMinuteCost;
  const minimum = minimumOperation(textMinimum, voiceAvailable);
  if (latest.shared_remaining >= minimum && remaining < minimum) {
    return { state: 'account_limit_reached', accountResetAt: account.resetAt };
  }
  if (latest.shared_remaining < cost) return fundingDenial(db, { state: 'limit_reached', grant }, units);
  if (remaining >= cost) return null;
  return { state: 'account_request_too_large', accountResetAt: account.resetAt };
}

export async function settleAnswer(env, reservation, result) {
  const rates = modelRates.get(reservation.model);
  if (!rates || result.model !== reservation.model || result.serviceTier !== 'default') {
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
  const cache = cacheUsage(result.usage);
  if (!cache) {
    console.warn('consultation-api', { stage: 'settlement', reason: 'unconfirmed_cache_usage' });
    return;
  }
  const cost = textCost(rates, input, output, cache);
  if (cost >= reservation.cost) return;
  const key = [reservation.id, reservation.requestKey, reservation.grantStart, reservation.cost];
  const matches = 'rowid = ? AND request_key = ? AND grant_start = ? AND cost_microusd = ?';
  const db = budgetDatabase(env);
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
