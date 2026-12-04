import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { onRequest } from '../functions/api/consultation/ask.js';
import { onRequest as transcribe } from '../functions/api/consultation/transcribe.js';
import { onRequestGet as getSession } from '../functions/api/consultation/session.js';
import { getConsultationAvailability } from '../functions/_shared/consultation-budget.js';

const origin = 'https://consultation.example';
const token = 'x'.repeat(43);
const tokenHash = value => createHash('sha256').update(value).digest('base64url');
const sessionTag = tokenHash('consultation-ui-generation-v1:' + tokenHash(token));
const subject = 's'.repeat(43);
const key = 'fixture-provider-key';
const grantCost = 8704;
const message = { question: 'What stands out in the public reading?', locale: 'en', pagePath: '/en/', history: [] };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const filename of ['0001_consultation_auth.sql', '0002_consultation_budget.sql', '0003_consultation_voice.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + filename, import.meta.url), 'utf8'));
  }
  const now = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO consultation_sessions VALUES (?, ?, ?, ?)').run(
    createHash('sha256').update(token).digest('base64url'), 'ready', subject, now + 3600);
  function grant({ start = now - 60, end = now + 3600, budget = 10 * grantCost, daily = 3,
    model = 'gpt-6-luna', card = 'standard-0.10-0.125-0.50' } = {}) {
    db.prepare(`INSERT INTO consultation_grants
      (starts_at, expires_at, budget_microusd, organization_id, project_id, model, rate_card, daily_limit)
      VALUES (?, ?, ?, 'org-fixture', 'proj_fixture', ?, ?, ?)`).run(start, end, budget, model, card, daily);
  }
  const pack = {
    version: 1, subject: 'xcb', locale: 'en', pages: { '/en': null },
    cycles: [{ startsAt: new Date((now - 3600) * 1000).toISOString(),
      endsAt: new Date((now + 3600) * 1000).toISOString(), reading: 'Synthetic cycle interpretation.' }],
    officialSources: [{ url: 'https://coreblockchain.net/', title: 'Example source',
      asOf: '2020-01-01', statement: 'Synthetic reference.' }],
  };
  const env = {
    CONSULTATION_DB: { prepare: sql => ({ bind: (...args) => ({
      first: async () => db.prepare(sql).get(...args) ?? null,
    }) }) },
    CONSULTATION_READINGS: { get: async () => JSON.stringify(pack) },
    CONSULTATION_ORIGIN: origin, CONSULTATION_AUTH_SECRET: 'f'.repeat(43),
    COREPASS_CLIENT_ID: 'fixture', COREPASS_CLIENT_SECRET: 'fixture',
    COREPASS_API_KEY: 'fixture', COREPASS_AUDIENCE: 'fixture', OPENAI_API_KEY: key,
  };
  const provider = t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: 'completed', output: [{ type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: 'Synthetic answer.' }] }],
  }));
  const warn = t.mock.method(console, 'warn', () => {});
  function ask(body = message, headers = {}) {
    const request = new Request(origin + '/api/consultation/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin,
        Cookie: '__Host-pb_consult_session=' + token, 'X-Consultation-Session': sessionTag, ...headers }, body: JSON.stringify(body),
    });
    return onRequest({ request, env });
  }
  const reserved = () => db.prepare('SELECT SUM(reserved_microusd) AS amount FROM consultation_grants').get().amount;
  function voice(body, headers = {}) {
    return transcribe({ env, request: new Request(origin + '/api/consultation/transcribe?locale=en', {
      method: 'POST', body, headers: { 'Content-Type': 'audio/wav', Origin: origin,
        Cookie: '__Host-pb_consult_session=' + token, 'X-Consultation-Session': sessionTag, ...headers },
    }) });
  }
  const enableVoice = () => db.exec("UPDATE consultation_grants SET audio_rate_card = 'gpt-transcribe-0.0045-per-minute'");
  return { ask, grant, reserved, env, db, provider, warn, pack, now, voice, enableVoice };
}

function syntheticWav(samples = 16000) {
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  return bytes;
}

test('an explicit regeneration is funded once per intended action, within the question allowance', async t => {
  const f = fixture(t);
  f.grant({ daily: 3 });
  assert.ok((await (await f.ask()).json()).answer);
  assert.equal((await f.ask(message, { 'X-Consultation-Regeneration': 'bad-id' })).status, 400);
  const headers = { 'X-Consultation-Regeneration': crypto.randomUUID() };
  const outcomes = await Promise.all([f.ask(message, headers), f.ask(message, headers)].map(async p => (await p).json()));
  assert.equal(outcomes.filter(result => result.answer).length, 1);
  assert.equal(outcomes.filter(result => result.state === 'rate_limited').length, 1);
  assert.equal((await f.ask(message, headers)).status, 429);
  assert.equal(f.provider.mock.callCount(), 2);
  assert.ok((await (await f.ask(message, { 'X-Consultation-Regeneration': crypto.randomUUID() })).json()).answer);
  assert.equal((await f.ask(message, { 'X-Consultation-Regeneration': crypto.randomUUID() })).status, 429);
  assert.equal(f.provider.mock.callCount(), 3);
  assert.equal(f.reserved(), 3 * grantCost);
});

test('dictation requires opt-in, a matching session, and validated PCM; its allowance preserves a full question', async t => {
  const f = fixture(t);
  const audio = syntheticWav(60 * 16000);
  f.grant({ daily: 1 });
  assert.deepEqual(await (await f.voice(audio)).json(), { state: 'unavailable' });
  f.enableVoice();
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'ready', voiceAvailable: true, voiceDailyLimit: 1 });
  assert.equal((await f.voice(audio, { 'X-Consultation-Session': 'stale' })).status, 409);
  assert.equal((await f.voice(audio, { Cookie: '' })).status, 401);
  assert.equal((await f.voice(syntheticWav(60 * 16000 + 1))).status, 400);
  const invalid = syntheticWav();
  invalid.writeUInt32LE(8000, 24);
  assert.equal((await f.voice(invalid)).status, 400);
  invalid.writeUInt32LE(16000, 24);
  invalid.writeUInt32LE(50, 40);
  assert.equal((await f.voice(invalid)).status, 400);
  assert.equal(f.provider.mock.callCount(), 0);
  f.provider.mock.mockImplementationOnce(async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(init.body.get('model'), 'gpt-transcribe');
    assert.equal(init.body.get('languages[]'), 'en');
    assert.equal(init.headers['OpenAI-Organization'], 'org-fixture');
    const file = init.body.get('file');
    assert.equal(file.type, 'audio/wav');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), audio);
    return Response.json({ text: 'Editable question.' });
  });
  assert.deepEqual(await (await f.voice(audio)).json(), { text: 'Editable question.' });
  assert.deepEqual(await (await f.voice(syntheticWav())).json(), { state: 'rate_limited' });
  assert.ok((await (await f.ask()).json()).answer);
  assert.equal(f.reserved(), grantCost + 4500);
});

test('audio retries and concurrent text share the same last dollars, including on unknown delivery', async t => {
  const f = fixture(t);
  const audio = syntheticWav();
  f.grant({ budget: grantCost });
  f.enableVoice();
  f.provider.mock.mockImplementation(async () => { throw new DOMException('fixture-audio', 'TimeoutError'); });
  const results = await Promise.all([f.voice(audio), f.voice(audio), f.ask()].map(async p => (await p).json()));
  assert.equal(results.filter(result => result.state === 'unavailable').length, 1);
  assert.equal(f.provider.mock.callCount(), 1);
  assert.ok([4500, grantCost].includes(f.reserved()));
  f.db.exec('UPDATE consultation_grants SET budget_microusd = 200000');
  if (f.reserved() === grantCost) await f.voice(audio);
  const calls = f.provider.mock.callCount();
  assert.deepEqual(await (await f.voice(audio)).json(), { state: 'rate_limited' });
  assert.equal(f.provider.mock.callCount(), calls);
});

test('approved input reaches standard Responses only after a funded reservation', async t => {
  const f = fixture(t);
  f.grant({ budget: 184320, model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00' });
  const body = { ...message, history: [{ role: 'assistant', content: 'Earlier discussion.' }] };
  const response = await f.ask(body);
  assert.deepEqual(await response.json(), { answer: 'Synthetic answer.' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(f.reserved(), 184320);
  const [url, init] = f.provider.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(init.redirect, 'manual');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.headers['OpenAI-Organization'], 'org-fixture');
  assert.equal(init.headers['OpenAI-Project'], 'proj_fixture');
  const payload = JSON.parse(init.body);
  assert.equal(payload.model, 'gpt-6.2-sol');
  assert.equal(payload.max_output_tokens, 2048);
  assert.equal(payload.store, false);
  assert.equal(payload.service_tier, 'default');
  assert.equal(payload.tools, undefined);
  assert.match(payload.instructions, /Synthetic cycle interpretation/);
  assert.deepEqual(payload.input, [...body.history, { role: 'user', content: message.question }]);
  for (const value of [key, token, subject]) assert.ok(!init.body.includes(value));
  const ledger = JSON.stringify(f.db.prepare('SELECT * FROM consultation_reservations').all());
  for (const value of [key, token, subject, message.question, body.history[0].content, 'Synthetic answer.']) {
    assert.ok(!ledger.includes(value));
  }
});

test('competing questions cannot spend the final reservation twice', async t => {
  const f = fixture(t);
  f.grant({ budget: grantCost });
  const outcomes = await Promise.all(['first', 'second', 'third'].map(async question =>
    (await f.ask({ ...message, question })).json()));
  assert.equal(outcomes.filter(outcome => outcome.answer).length, 1);
  assert.equal(outcomes.filter(outcome => outcome.state === 'limit_reached').length, 2);
  assert.equal(f.provider.mock.callCount(), 1);
  assert.equal(f.reserved(), grantCost);
});

test('an open tab cannot send its previous conversation using another login', async t => {
  const f = fixture(t);
  f.grant();
  const nextToken = 'y'.repeat(43);
  const current = async value => (await getSession({ env: f.env,
    request: new Request(origin + '/api/consultation/session', {
      headers: { Cookie: '__Host-pb_consult_session=' + value }
    }) })).json();
  const previous = await current(token);
  f.db.exec('UPDATE consultation_sessions SET expires_at = 0');
  f.db.prepare('INSERT INTO consultation_sessions VALUES (?, ?, ?, ?)').run(
    tokenHash(nextToken), 'ready', 'z'.repeat(43), f.now + 3600);
  const replacement = await current(nextToken);
  assert.notEqual(previous.sessionTag, replacement.sessionTag);
  assert.equal((await current(token)).state, 'login_required');
  assert.ok(![subject, token, tokenHash(token)].includes(previous.sessionTag));
  const history = [{ role: 'user', content: 'Previous private question.' }];
  const cookie = { Cookie: '__Host-pb_consult_session=' + nextToken };
  for (const stale of [previous.sessionTag, '']) {
    const response = await f.ask({ ...message, history }, { ...cookie, 'X-Consultation-Session': stale });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { state: 'session_changed' });
  }
  assert.equal(f.provider.mock.callCount(), 0);
  assert.equal(f.reserved(), 0);
  assert.ok((await (await f.ask(message, { ...cookie, 'X-Consultation-Session': replacement.sessionTag })).json()).answer);
  assert.equal(f.provider.mock.callCount(), 1);
  assert.ok(!f.provider.mock.calls[0].arguments[1].body.includes(history[0].content));
  f.db.exec("UPDATE consultation_sessions SET state = 'unavailable', subject = NULL");
  const afterFailedLogin = await f.ask({ ...message, history }, { ...cookie, 'X-Consultation-Session': previous.sessionTag });
  assert.equal(afterFailedLogin.status, 409);
  assert.equal(f.provider.mock.callCount(), 1);
});

test('retries and daily limits also hold with spare credit', async t => {
  const f = fixture(t);
  f.grant({ daily: 2 });
  const outcomes = await Promise.all([f.ask(), f.ask()].map(async response => (await response).json()));
  assert.equal(outcomes.filter(outcome => outcome.answer).length, 1);
  assert.equal(outcomes.filter(outcome => outcome.state === 'rate_limited').length, 1);
  assert.ok((await (await f.ask({ ...message, question: 'Second question' })).json()).answer);
  assert.deepEqual(await (await f.ask({ ...message, question: 'Third question' })).json(), { state: 'rate_limited' });
  assert.equal(f.provider.mock.callCount(), 2);
});

test('unconfirmed, expired, near expiry, future and mismatched grants fail closed', async t => {
  const f = fixture(t);
  const check = async () => assert.deepEqual(await (await f.ask()).json(), { state: 'unavailable' });
  await check();
  f.grant({ start: f.now - 7200, end: f.now - 600 });
  await check();
  f.grant({ start: f.now - 500, end: f.now + 120 });
  await check();
  f.grant({ start: f.now + 121, end: f.now + 5000 });
  await check();
  assert.throws(() => f.grant(), /overlaps/);
  f.db.exec('DELETE FROM consultation_grants');
  f.grant({ card: 'other-price' });
  await check();
  assert.equal(f.provider.mock.callCount(), 0);
  assert.equal(f.reserved(), 0);
});

test('the $200 cycle ceiling applies at entry and before any provider request', async t => {
  const f = fixture(t);
  assert.throws(() => f.grant({ budget: 200_000_001 }), /CHECK constraint/);
  f.grant({ budget: 200_000_000 });
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'ready' });
  assert.throws(() => f.db.exec('UPDATE consultation_grants SET budget_microusd = 200000001'), /CHECK constraint/);
  assert.equal(f.reserved(), 0);
  assert.equal(f.provider.mock.callCount(), 0);

  // Model an old database returning a row outside the new schema's range.
  const binding = f.env.CONSULTATION_DB;
  f.env.CONSULTATION_DB = { prepare(sql) {
    if (!sql.includes('SELECT starts_at, expires_at')) return binding.prepare(sql);
    return { bind: (...args) => ({ first: async () => ({
      ...await binding.prepare(sql).bind(...args).first(), budget_microusd: 200_000_001,
    }) }) };
  } };
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'unavailable' });
  assert.deepEqual(await (await f.ask()).json(), { state: 'unavailable' });
  assert.equal(f.reserved(), 0);
  assert.equal(f.provider.mock.callCount(), 0);
});

test('availability reflects missing configuration and mid-cycle reductions without spending', async t => {
  const f = fixture(t);
  const sessionState = async () => (await getSession({ env: f.env, request: new Request(origin + '/api/consultation/session', {
    headers: { Cookie: '__Host-pb_consult_session=' + token },
  }) })).json();
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'unavailable' });
  f.grant();
  assert.deepEqual(await sessionState(), { state: 'ready', signedIn: true, sessionTag, sessionExpiresAt: f.now + 3600 });
  f.enableVoice();
  assert.equal((await sessionState()).voiceDailyLimit, 3);
  f.db.exec('UPDATE consultation_grants SET daily_limit = 2');
  assert.equal((await sessionState()).voiceDailyLimit, 2);
  // A partial or incompatible data source can omit a valid count. Keep the
  // earlier voice-availability response and avoid publishing a guessed limit.
  for (const daily_limit of [undefined, 0]) {
    const env = { ...f.env, CONSULTATION_DB: { prepare: sql => ({ bind: (...args) => ({
      first: async () => ({ ...await f.env.CONSULTATION_DB.prepare(sql).bind(...args).first(), daily_limit }),
    }) }) } };
    assert.deepEqual(await getConsultationAvailability(env), { state: 'ready', voiceAvailable: true });
  }
  assert.equal(f.provider.mock.callCount(), 0);
  assert.deepEqual(await getConsultationAvailability({ ...f.env, OPENAI_API_KEY: '' }), { state: 'unavailable' });
  assert.deepEqual(await getConsultationAvailability({ ...f.env, CONSULTATION_DB: null }), { state: 'unavailable' });
  f.db.exec("UPDATE consultation_grants SET model = 'unconfirmed-model'");
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'unavailable' });
  f.db.exec("UPDATE consultation_grants SET model = 'gpt-6-luna'");
  assert.ok((await (await f.ask()).json()).answer);
  f.db.exec('UPDATE consultation_grants SET budget_microusd = 0');
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'limit_reached' });
  assert.deepEqual(await sessionState(), { state: 'limit_reached', signedIn: true, sessionTag, sessionExpiresAt: f.now + 3600 });
  assert.deepEqual(await (await f.ask({ ...message, question: 'After reduction?' })).json(), { state: 'limit_reached' });
  assert.equal(f.reserved(), grantCost);
  assert.equal(f.provider.mock.callCount(), 1);
});

test('first-party origin, verified session, current coverage and UTF-8 bounds are required', async t => {
  const f = fixture(t);
  f.grant();
  assert.equal((await f.ask(message, { Origin: 'https://other.example' })).status, 400);
  assert.deepEqual(await (await f.ask(message, { Cookie: '' })).json(), { state: 'login_required' });
  assert.equal((await f.ask({ ...message, question: '星'.repeat(801) })).status, 400);
  assert.equal((await f.ask({ ...message, history: [{ role: 'system', content: 'Test' }] })).status, 400);
  assert.equal((await f.ask({ ...message, extra: 'a'.repeat(33000) })).status, 400);
  f.pack.cycles = [];
  assert.deepEqual(await (await f.ask()).json(), { state: 'unavailable' });
  f.db.exec("UPDATE consultation_sessions SET state = 'verification_required', subject = NULL");
  assert.deepEqual(await (await f.ask()).json(), { state: 'verification_required' });
  assert.equal(f.provider.mock.callCount(), 0);
  assert.equal(f.reserved(), 0);
});

test('unknown delivery and provider balance exhaustion consume their reservation and redact diagnostics', async t => {
  const f = fixture(t);
  f.grant();
  f.provider.mock.mockImplementationOnce(async () => { throw new DOMException(key, 'TimeoutError'); });
  assert.deepEqual(await (await f.ask()).json(), { state: 'unavailable' });
  assert.deepEqual(await (await f.ask()).json(), { state: 'rate_limited' });
  f.provider.mock.mockImplementationOnce(async () => Response.json({
    error: { code: 'credit_balance_exhausted', message: message.question + key },
  }, { status: 429, headers: { 'x-request-id': 'req_fixture' } }));
  assert.deepEqual(await (await f.ask({ ...message, question: 'New question.' })).json(), { state: 'limit_reached' });
  assert.equal(f.reserved(), 2 * grantCost);
  const logs = JSON.stringify(f.warn.mock.calls.map(call => call.arguments));
  for (const safe of ['TimeoutError', 'provider_status', 'credit_balance_exhausted', 'req_fixture']) assert.ok(logs.includes(safe));
  for (const sensitive of [key, message.question, token, subject]) assert.ok(!logs.includes(sensitive));
  assert.equal(f.provider.mock.callCount(), 2);
});

test('provider spending limits are reported separately from temporary rate limits', async t => {
  const f = fixture(t);
  f.grant({ daily: 4 });
  for (const [code, state] of [
    ['organization_spend_limit_exceeded', 'limit_reached'],
    ['project_spend_limit_exceeded', 'limit_reached'],
    ['api_key_spend_limit_exceeded', 'limit_reached'],
    ['rate_limit_exceeded', 'rate_limited'],
  ]) {
    f.provider.mock.mockImplementationOnce(async () => Response.json({ error: { code } }, { status: 429 }));
    assert.deepEqual(await (await f.ask({ ...message, question: code })).json(), { state });
  }
  assert.equal(f.provider.mock.callCount(), 4);
  assert.equal(f.reserved(), 4 * grantCost);
});

test('unexpected storage and malformed provider failures remain distinguishable without raw diagnostics', async t => {
  const f = fixture(t);
  f.grant();
  const db = f.env.CONSULTATION_DB;
  const diagnosticMarker = 'private failure detail';
  f.env.CONSULTATION_DB = {
    prepare(sql) {
      if (!sql.includes('consultation_grants')) return db.prepare(sql);
      throw new Error(diagnosticMarker, { cause: new Error('SQLITE_IOERR ' + diagnosticMarker) });
    },
  };
  assert.deepEqual(await (await f.ask()).json(), { state: 'unavailable' });
  assert.equal(f.provider.mock.callCount(), 0);
  f.env.CONSULTATION_DB = db;
  f.provider.mock.mockImplementationOnce(async () => new Response(diagnosticMarker, {
    status: 200, headers: { 'x-request-id': 'req_fixture' },
  }));
  assert.deepEqual(await (await f.ask()).json(), { state: 'error' });
  assert.equal(f.reserved(), grantCost);
  const logs = JSON.stringify(f.warn.mock.calls.map(call => call.arguments));
  for (const safe of ['budget', 'SQLITE_IOERR', 'provider_output', 'SyntaxError', 'req_fixture']) assert.ok(logs.includes(safe));
  assert.ok(!logs.includes(diagnosticMarker));
});
