import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { onRequest } from '../functions/api/consultation/ask.js';
import { onRequest as transcribe } from '../functions/api/consultation/transcribe.js';
import { onRequestGet as getSession } from '../functions/api/consultation/session.js';
import { getConsultationAvailability, reserveConsultation, settleAnswer } from '../functions/_shared/consultation-budget.js';
import { audioSampleRate, maxAudioSeconds, maxQuestionBytes, maxRequestBytes, maxAudioWavBytes } from '../src/lib/consultation-limits.mjs';

const origin = 'https://consultation.example';
const token = 'x'.repeat(43);
const tokenHash = value => createHash('sha256').update(value).digest('base64url');
const sessionTag = tokenHash('consultation-ui-generation-v1:' + tokenHash(token));
const subject = 's'.repeat(43);
const key = 'fixture-provider-key';
const oneShortAnswerBudget = 20000;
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
  function grant({ start = now - 60, end = now + 3600, budget = 1_000_000, daily = 3,
    model = 'gpt-6-luna', card = 'standard-0.10-0.125-0.50' } = {}) {
    db.prepare(`INSERT INTO consultation_grants
      (starts_at, expires_at, budget_microusd, organization_id, project_id, model, rate_card, daily_limit)
      VALUES (?, ?, ?, 'org-fixture', 'proj_fixture', ?, ?, ?)`).run(start, end, budget, model, card, daily);
  }
  const pack = {
    lang: 'en',
    reports: [{
      slug: 'steve-jobs-natal', subject: 'steve-jobs', reportType: 'natal',
      title: 'Synthetic published report', url: '/en/sample-reports/steve-jobs-natal',
      intro: 'Synthetic published introduction.',
      sections: [{ id: 'heading-example', level: 2, heading: 'Example reading', body: 'Synthetic natal interpretation.' }],
    }],
  };
  const env = {
    CONSULTATION_DB: {
      prepare: sql => ({ bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: () => db.prepare(sql).run(...args),
      }) }),
      async batch(statements) {
        db.exec('BEGIN');
        try {
          statements.forEach(stmt => stmt.run());
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    },
    ASSETS: { fetch: async request => {
      assert.equal(request.url, origin + '/en/consultation-readings.json');
      return Response.json(pack);
    } },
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
  function maximumCharges() {
    return provider.mock.calls.reduce((total, { arguments: [url, init] }) => {
      if (url.endsWith('/audio/transcriptions')) return total +
        4500 * Math.ceil((init.body.get('file').size - 44) / (32000 * 60));
      const { instructions, input, model, max_output_tokens } = JSON.parse(init.body);
      const tokens = Math.min(922000, Buffer.byteLength(JSON.stringify({ instructions, input })) + 8192 + 32 * input.length);
      const inputRate = model === 'gpt-6.2-sol' ? 2.5 : 0.125;
      const outputRate = model === 'gpt-6.2-sol' ? 10 : 0.5;
      return total + Math.ceil(tokens * inputRate * (tokens > 272000 ? 2 : 1) +
        max_output_tokens * outputRate * (tokens > 272000 ? 1.5 : 1));
    }, 0);
  }
  return { ask, grant, reserved, env, db, provider, warn, pack, now, voice, enableVoice, maximumCharges };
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

test('explicit regenerations pass the old daily count and are funded once per intended action', async t => {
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
  assert.equal((await f.ask(message, { 'X-Consultation-Regeneration': crypto.randomUUID() })).status, 200);
  assert.equal(f.provider.mock.callCount(), 4);
  assert.equal(f.reserved(), f.maximumCharges());
});

test('dictation requires opt-in, a matching session, and validated PCM; its allowance preserves a full question', async t => {
  const f = fixture(t);
  const audio = syntheticWav(60 * 16000);
  f.grant({ daily: 1 });
  assert.deepEqual(await (await f.voice(audio)).json(), { state: 'unavailable' });
  f.enableVoice();
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'ready', voiceAvailable: true });
  assert.equal((await f.voice(audio, { 'X-Consultation-Session': 'stale' })).status, 409);
  assert.equal((await f.voice(audio, { Cookie: '' })).status, 401);
  assert.equal((await f.voice(syntheticWav(Math.floor((maxAudioWavBytes - 44) / 2) + 1))).status, 400);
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
  for (const samples of [16000, 60 * 16000 + 1, Math.floor(maxAudioSeconds * audioSampleRate)]) {
    f.provider.mock.mockImplementationOnce(async () => Response.json({ text: 'Editable question.' }));
    assert.equal((await f.voice(syntheticWav(samples))).status, 200);
  }
  assert.equal(f.reserved(), (1 + 1 + 2 + 14) * 4500);
  assert.ok((await (await f.ask()).json()).answer);
  assert.equal(f.reserved(), f.maximumCharges());
});

test('audio retries and concurrent text share the same last dollars, including on unknown delivery', async t => {
  const f = fixture(t);
  const audio = syntheticWav();
  f.grant({ budget: oneShortAnswerBudget });
  f.enableVoice();
  f.provider.mock.mockImplementation(async () => { throw new DOMException('fixture-audio', 'TimeoutError'); });
  const results = await Promise.all([f.voice(audio), f.voice(audio), f.ask()].map(async p => (await p).json()));
  assert.equal(results.filter(result => result.state === 'unavailable').length, 1);
  assert.equal(f.provider.mock.callCount(), 1);
  assert.equal(f.reserved(), f.maximumCharges());
  f.db.exec('UPDATE consultation_grants SET budget_microusd = 200000');
  if (f.reserved() !== 4500) await f.voice(audio);
  const calls = f.provider.mock.callCount();
  assert.deepEqual(await (await f.voice(audio)).json(), { state: 'rate_limited' });
  assert.equal(f.provider.mock.callCount(), calls);
});

test('approved input reaches standard Responses only after a funded reservation', async t => {
  const f = fixture(t);
  f.grant({ budget: 4_000_000, model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00' });
  const body = { ...message, question: '星の意味は？'.repeat(20000),
    history: [{ role: 'assistant', content: 'Earlier discussion. '.repeat(3000) }] };
  const response = await f.ask(body);
  assert.deepEqual(await response.json(), { answer: 'Synthetic answer.' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(f.reserved(), f.maximumCharges());
  const [url, init] = f.provider.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(init.redirect, 'manual');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.headers['OpenAI-Organization'], 'org-fixture');
  assert.equal(init.headers['OpenAI-Project'], 'proj_fixture');
  const payload = JSON.parse(init.body);
  assert.equal(payload.model, 'gpt-6.2-sol');
  assert.equal(payload.max_output_tokens, 32768);
  assert.equal(payload.reasoning.effort, 'high');
  assert.equal(payload.store, false);
  assert.equal(payload.service_tier, 'default');
  assert.equal(payload.tools, undefined);
  assert.doesNotMatch(payload.instructions, /Synthetic natal interpretation/);
  assert.match(payload.input[0].content, /Synthetic natal interpretation/);
  assert.equal(JSON.parse(payload.input[1].content.split('\n')[1]).currentPageReport, null);
  assert.deepEqual(payload.input.slice(2), [{ role: 'assistant', content: body.history[0].content.trim() }, { role: 'user', content: body.question }]);
  for (const value of [key, token, subject]) assert.ok(!init.body.includes(value));
  const ledger = JSON.stringify(f.db.prepare('SELECT * FROM consultation_reservations').all());
  for (const value of [key, token, subject, message.question, body.history[0].content, 'Synthetic answer.']) {
    assert.ok(!ledger.includes(value));
  }
});

test('regeneration at the same report URL uses the updated published release', async t => {
  const f = fixture(t);
  f.grant();
  const body = { ...message, pagePath: f.pack.reports[0].url + '/' };
  assert.deepEqual(await (await f.ask(body)).json(), { answer: 'Synthetic answer.' });
  f.pack.reports[0].sections[0].body = 'Updated natal interpretation from the new release.';
  const headers = { 'X-Consultation-Regeneration': crypto.randomUUID() };
  assert.deepEqual(await (await f.ask(body, headers)).json(), { answer: 'Synthetic answer.' });

  const [before, after] = f.provider.mock.calls.map(call => JSON.parse(call.arguments[1].body));
  assert.match(before.input[0].content, /Synthetic natal interpretation/);
  assert.match(after.input[0].content, /Updated natal interpretation/);
  assert.doesNotMatch(after.input[0].content, /Synthetic natal interpretation/);
  for (const payload of [before, after]) {
    assert.equal(JSON.parse(payload.input[1].content.split('\n')[1]).currentPageReport, f.pack.reports[0].url);
    assert.deepEqual(payload.input.at(-1), { role: 'user', content: body.question });
  }
});

test('completed, verified usage returns only the unused charge without returning usage to the client', async t => {
  const f = fixture(t);
  f.grant({ model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00' });
  f.provider.mock.mockImplementationOnce(async () => Response.json({
    status: 'completed', model: 'gpt-6.2-sol', service_tier: 'default',
    usage: { input_tokens: 1000, output_tokens: 200, total_tokens: 1200 },
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Settled answer.' }] }],
  }));
  assert.deepEqual(await (await f.ask()).json(), { answer: 'Settled answer.' });
  assert.equal(f.reserved(), 4500);
  assert.equal(f.db.prepare('SELECT cost_microusd FROM consultation_reservations').get().cost_microusd, 4500);
  assert.equal((await f.ask()).status, 429);
  assert.equal(f.provider.mock.callCount(), 1);
});

test('ceiling, long-context tariff, uncertain usage and repeated settlements preserve the budget', async t => {
  const f = fixture(t);
  f.grant({ budget: 10_000_000, model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00' });
  const reserve = await reserveConsultation(f.env, subject, message, { inputTokens: 2_000_000 });
  assert.equal(f.reserved(), 922000 * 5 + 32768 * 15);
  const usage = { input_tokens: 272001, output_tokens: 12000, total_tokens: 284001 };
  const valid = { model: reserve.model, serviceTier: 'default', usage };
  for (const result of [{}, { ...valid, serviceTier: 'priority' }, { ...valid, model: 'other-model' },
    { ...valid, usage: { ...usage, total_tokens: 1 } }, { ...valid, usage: { input_tokens: 922001, output_tokens: 1, total_tokens: 922002 } }]) {
    await settleAnswer(f.env, reserve, result);
    assert.equal(f.reserved(), reserve.cost);
  }
  await Promise.all([settleAnswer(f.env, reserve, valid), settleAnswer(f.env, reserve, valid)]);
  assert.equal(f.reserved(), 272001 * 5 + 12000 * 15);
  assert.equal(f.provider.mock.callCount(), 0);
});

test('an intentional repeat can reuse the same question or recording while each operation stays idempotent', async t => {
  const f = fixture(t);
  f.grant({ daily: 1 });
  f.enableVoice();
  f.provider.mock.mockImplementation(async url => url.endsWith('/transcriptions') ?
    Response.json({ text: 'Repeated recording.' }) : Response.json({
      model: 'gpt-6-luna', status: 'completed', service_tier: 'default',
      usage: { input_tokens: 800, output_tokens: 200, total_tokens: 1000 },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Repeated answer.' }] }],
    }));
  const wav = syntheticWav();
  for (const send of [headers => f.ask(message, headers), headers => f.voice(wav, headers)]) {
    assert.equal((await send({ 'X-Consultation-Request': 'incorrect' })).status, 400);
    const headers = { 'X-Consultation-Request': crypto.randomUUID() };
    const parallel = await Promise.all([send(headers), send(headers)]);
    assert.deepEqual(parallel.map(response => response.status).sort(), [200, 429]);
    assert.equal((await send(headers)).status, 429);
    assert.equal((await send({ 'X-Consultation-Request': crypto.randomUUID() })).status, 200);
  }
  assert.equal(f.reserved(), 2 * 200 + 2 * 4500);
  assert.equal(f.provider.mock.callCount(), 4);
});

test('competing questions cannot spend the final reservation twice', async t => {
  const f = fixture(t);
  f.grant({ budget: oneShortAnswerBudget });
  const outcomes = await Promise.all(['first', 'second', 'third'].map(async question =>
    (await f.ask({ ...message, question })).json()));
  assert.equal(outcomes.filter(outcome => outcome.answer).length, 1);
  assert.equal(outcomes.filter(outcome => outcome.state === 'limit_reached').length, 2);
  assert.equal(f.provider.mock.callCount(), 1);
  assert.equal(f.reserved(), f.maximumCharges());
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

test('retries remain blocked while subsequent questions use available credit', async t => {
  const f = fixture(t);
  f.grant({ daily: 2 });
  const outcomes = await Promise.all([f.ask(), f.ask()].map(async response => (await response).json()));
  assert.equal(outcomes.filter(outcome => outcome.answer).length, 1);
  assert.equal(outcomes.filter(outcome => outcome.state === 'rate_limited').length, 1);
  assert.ok((await (await f.ask({ ...message, question: 'Second question' })).json()).answer);
  assert.ok((await (await f.ask({ ...message, question: 'Third question' })).json()).answer);
  assert.ok((await (await f.ask({ ...message, question: 'Fourth question' })).json()).answer);
  assert.equal(f.provider.mock.callCount(), 4);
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
  assert.equal((await sessionState()).voiceAvailable, true);
  assert.equal(Object.hasOwn(await sessionState(), 'voiceDailyLimit'), false);
  f.db.exec('UPDATE consultation_grants SET daily_limit = 2');
  assert.equal(Object.hasOwn(await sessionState(), 'voiceDailyLimit'), false);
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
  assert.equal(f.reserved(), f.maximumCharges());
  assert.equal(f.provider.mock.callCount(), 1);
});

test('first-party origin, verified session, published material and UTF-8 bounds are required', async t => {
  const f = fixture(t);
  f.grant();
  assert.equal((await f.ask(message, { Origin: 'https://other.example' })).status, 400);
  assert.deepEqual(await (await f.ask(message, { Cookie: '' })).json(), { state: 'login_required' });
  assert.equal((await f.ask({ ...message, question: 'a'.repeat(maxQuestionBytes + 1) })).status, 413);
  assert.equal((await f.ask({ ...message, history: [{ role: 'system', content: 'Test' }] })).status, 400);
  assert.deepEqual(await (await f.ask({ ...message, extra: 'a'.repeat(maxRequestBytes) })).json(), { state: 'input_too_long' });
  f.pack.reports = [];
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
  assert.equal(f.reserved(), f.maximumCharges());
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
  assert.equal(f.reserved(), f.maximumCharges());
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
  assert.equal(f.reserved(), f.maximumCharges());
  const logs = JSON.stringify(f.warn.mock.calls.map(call => call.arguments));
  for (const safe of ['budget', 'SQLITE_IOERR', 'provider_output', 'SyntaxError', 'req_fixture']) assert.ok(logs.includes(safe));
  assert.ok(!logs.includes(diagnosticMarker));
});
