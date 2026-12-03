import { readFileSync, writeFileSync } from 'node:fs';
import { audioRateCard, cycleCeilingMicrousd, modelRates } from '../functions/_shared/consultation-budget.js';

const fields = ['startsAt', 'expiresAt', 'organizationId', 'projectId', 'model',
  'verifiedFreeRemainingUsd', 'earmarkedElsewhereUsd', 'allocationCapUsd', 'voice'];
const unitsPerMicrodollar = 10n ** 12n; // Calculate in 10^-18 USD, then round the final allocation down.

function usd(value, name) {
  if (typeof value !== 'string' || !/^\d{1,18}(?:\.\d{1,18})?$/.test(value)) {
    throw new Error(`${name} must be a nonnegative USD decimal string (up to 18 decimal places).`);
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(18, '0'));
}

function unixSeconds(value, name) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) {
    throw new Error(`${name} must use YYYY-MM-DDTHH:mm:ssZ.`);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value.replace('Z', '.000Z')) {
    throw new Error(`${name} must be a valid UTC date and time.`);
  }
  return date.getTime() / 1000;
}

export function prepareGrantSql(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !fields.includes(key))) {
    throw new Error('Expected a JSON object containing only documented grant fields.');
  }
  const { organizationId, projectId, model, voice = false } = input;
  if (typeof organizationId !== 'string' || !/^org[-_][A-Za-z0-9_-]{1,120}$/.test(organizationId)) throw new Error('Invalid organizationId.');
  if (typeof projectId !== 'string' || !/^proj_[A-Za-z0-9_-]{1,120}$/.test(projectId)) throw new Error('Invalid projectId.');
  if (!modelRates.has(model)) throw new Error(`Choose a supported model: ${[...modelRates.keys()].join(', ')}.`);
  if (typeof voice !== 'boolean') throw new Error('voice must be true or false.');

  const start = unixSeconds(input.startsAt, 'startsAt');
  const end = unixSeconds(input.expiresAt, 'expiresAt');
  if (end <= start || end - start > 31 * 86400) throw new Error('The grant period must be positive and at most 31 days.');

  const free = usd(input.verifiedFreeRemainingUsd, 'verifiedFreeRemainingUsd');
  const earmarked = usd(input.earmarkedElsewhereUsd, 'earmarkedElsewhereUsd');
  const available = free > earmarked ? free - earmarked : 0n;
  const ceiling = BigInt(cycleCeilingMicrousd) * unitsPerMicrodollar;
  const cap = Object.hasOwn(input, 'allocationCapUsd') ? usd(input.allocationCapUsd, 'allocationCapUsd') : ceiling;
  const budget = [available, cap, ceiling].reduce((a, b) => a < b ? a : b) / unitsPerMicrodollar;
  // The D1 overlap trigger rejects every retry. Never replace or update a live grant.
  return `INSERT INTO consultation_grants
  (starts_at, expires_at, organization_id, project_id, model, rate_card, audio_rate_card, budget_microusd)
VALUES (${start}, ${end}, '${organizationId}', '${projectId}', '${model}', '${modelRates.get(model).card}', ${voice ? `'${audioRateCard}'` : 'NULL'}, ${budget});\n`;
}

if (import.meta.main) {
  try {
    const [source, destination, ...extra] = process.argv.slice(2);
    if (!source || extra.length) throw new Error('Usage: node scripts/prepare-consultation-grant.mjs INPUT.json [OUTPUT.sql]');
    const input = readFileSync(source, 'utf8').replace(/^\uFEFF/, '');
    let grant;
    try {
      grant = JSON.parse(input);
    } catch {
      throw new Error('The input must be valid UTF-8 JSON.');
    }
    const sql = prepareGrantSql(grant);
    if (destination) writeFileSync(destination, sql, { flag: 'wx' });
    else process.stdout.write(sql);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
