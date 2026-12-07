import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { onRequest } from '../functions/api/consultation/ask.js';
import { onRequest as transcribe } from '../functions/api/consultation/transcribe.js';
import { onRequestGet as getSession } from '../functions/api/consultation/session.js';
import { getConsultationAvailability, prepareConsultationLoginMonth, reserveConsultation, settleAnswer } from '../functions/_shared/consultation-budget.js';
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
  for (const filename of ['0001_consultation_auth.sql', '0002_consultation_budget.sql', '0003_consultation_voice.sql',
    '0004_consultation_monthly_renewal.sql', '0005_consultation_account_monthly_limit.sql',
    '0006_consultation_account_core_id.sql', '0007_consultation_shared_accounts.sql']) {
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
        run: () => ({ results: db.prepare(sql).all(...args) }),
      }) }),
      async batch(statements) {
        db.exec('BEGIN');
        try {
          const results = statements.map(stmt => stmt.run());
          db.exec('COMMIT');
          return results;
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
      const { instructions, input, tools, parallel_tool_calls, tool_choice, model, max_output_tokens } = JSON.parse(init.body);
      const bytes = Buffer.byteLength(JSON.stringify({ instructions, input, tools, parallel_tool_calls, tool_choice }));
      const tokens = Math.min(model === 'gpt-6.2-sol' ? 922000 : 1_050_000, bytes + 8192 + 32 * input.length);
      const inputRate = model === 'gpt-6.2-sol' ? 2.5 : 0.125;
      const outputRate = model === 'gpt-6.2-sol' ? 10 : 0.5;
      return total + Math.ceil(tokens * inputRate * (tokens > 272000 ? 2 : 1) +
        max_output_tokens * outputRate * (tokens > 272000 ? 1.5 : 1));
    }, 0);
  }
  return { ask, grant, reserved, env, db, provider, warn, pack, now, voice, enableVoice, maximumCharges };
}

const seconds = utc => Date.parse(utc) / 1000;

function controlClock(t, fixture, utc) {
  let time;
  fixture.db.function('unixepoch', () => time);
  t.mock.method(Date, 'now', () => time * 1000);
  function advance(nextUtc) {
    time = seconds(nextUtc);
    fixture.db.prepare('UPDATE consultation_sessions SET expires_at = ?').run(time + 3600);
  }
  advance(utc);
  return advance;
}

function setRenewal(fixture, { startsAt, anchorAt, templateStart, firstBudget = null, enabled = 1 }) {
  fixture.db.prepare(`INSERT INTO consultation_monthly_renewal
    (singleton, enabled, starts_at, anchor_at, template_grant_start, first_budget_microusd)
    VALUES (1, ?, ?, ?, ?, ?)`).run(enabled, seconds(startsAt), seconds(anchorAt), seconds(templateStart), firstBudget);
}

function grantPeriods(fixture) {
  return fixture.db.prepare(`SELECT starts_at, expires_at, budget_microusd, reserved_microusd, renews_monthly
    FROM consultation_grants ORDER BY starts_at`).all().map(row => [
    row.starts_at, row.expires_at, row.budget_microusd, row.reserved_microusd, row.renews_monthly,
  ]);
}

function monthlyAccounts(fixture) {
  return fixture.db.prepare('SELECT * FROM consultation_account_months ORDER BY reset_at, account_key').all();
}

async function sessionStatus(fixture) {
  const response = await getSession({ env: fixture.env, request: new Request(origin + '/api/consultation/session', {
    headers: { Cookie: '__Host-pb_consult_session=' + token },
  }) });
  assert.equal(response.status, 200);
  return response.json();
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
  assert.deepEqual(payload.tools.map(tool => tool.name), ['read_published_reports']);
  assert.equal(payload.parallel_tool_calls, false);
  assert.doesNotMatch(init.body, /Synthetic natal interpretation|Synthetic published introduction/);
  assert.match(payload.input[0].content, /Synthetic published report/);
  assert.equal(JSON.parse(payload.input[1].content.split('\n')[1]).currentPageReport, null);
  assert.deepEqual(payload.input.slice(2), [{ role: 'assistant', content: body.history[0].content.trim() }, { role: 'user', content: body.question }]);
  for (const value of [key, token, subject]) assert.ok(!init.body.includes(value));
  const ledger = JSON.stringify(f.db.prepare('SELECT * FROM consultation_reservations').all());
  for (const value of [key, token, subject, message.question, body.history[0].content, 'Synthetic answer.']) {
    assert.ok(!ledger.includes(value));
  }
});

function readCall(reportId, view, sectionIds = [], number = 1) {
  return {
    type: 'function_call', name: 'read_published_reports', call_id: 'call_read_' + number,
    arguments: JSON.stringify({ requests: [{ reportId, view, sectionIds }], coreBackground: false }),
  };
}

function toolResponse(call) {
  return Response.json({
    model: 'gpt-6-luna', status: 'completed', service_tier: 'default',
    usage: { input_tokens: 1000, output_tokens: 100, total_tokens: 1100 },
    output: [{ type: 'reasoning', id: 'rs_fixture', encrypted_content: 'opaque-continuation', summary: [],
      created_by: 'fixture-output-provenance' }, call],
  });
}

test('an ambiguous request can ask for clarification without fetching any report text or supplement', async t => {
  const f = fixture(t);
  f.grant();
  const another = { ...f.pack.reports[0], slug: 'steve-jobs-solar', title: 'Synthetic annual report',
    url: '/en/sample-reports/steve-jobs-solar', reportType: 'solar-return' };
  f.pack.reports.push(another);
  const readKV = t.mock.fn();
  Object.assign(f.env, { CONSULTATION_READINGS: { get: readKV } });
  const clarify = 'Would you like to read the natal or the annual report?';
  f.provider.mock.mockImplementationOnce(async (_url, init) => {
    assert.doesNotMatch(init.body, /Synthetic natal interpretation|Synthetic published introduction/);
    assert.match(init.body, /Synthetic annual report/);
    return Response.json({ status: 'completed', output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: clarify }] },
    ] });
  });
  assert.deepEqual(await (await f.ask({ ...message, question: 'Explain that report.' })).json(), { answer: clarify });
  assert.equal(f.provider.mock.callCount(), 1);
  assert.equal(readKV.mock.callCount(), 0);
});

test('specific passages are read on demand and regeneration uses the current text at the same URL', async t => {
  const f = fixture(t);
  f.grant();
  const report = f.pack.reports[0];
  report.sections.push({ id: 'heading-other', level: 2, heading: 'Another topic', body: 'Unrelated chapter body.' });
  const body = { ...message, pagePath: report.url + '/', sectionId: 'heading-example' };
  const requestPassage = () => toolResponse(readCall(report.slug, 'sections', [body.sectionId]));
  f.provider.mock.mockImplementationOnce(requestPassage);
  assert.deepEqual(await (await f.ask(body)).json(), { answer: 'Synthetic answer.' });
  report.sections[0].body = 'Updated natal interpretation from the new release.';
  const headers = { 'X-Consultation-Regeneration': crypto.randomUUID() };
  f.provider.mock.mockImplementationOnce(requestPassage);
  assert.deepEqual(await (await f.ask(body, headers)).json(), { answer: 'Synthetic answer.' });

  const [first, before, regenerate, after] = f.provider.mock.calls.map(call => JSON.parse(call.arguments[1].body));
  for (const initial of [first, regenerate]) {
    assert.doesNotMatch(JSON.stringify(initial), /natal interpretation|Unrelated chapter body/);
    const location = JSON.parse(initial.input[1].content.split('\n')[1]);
    assert.equal(location.currentPageReport, report.url);
    assert.equal(location.currentSection.id, body.sectionId);
    assert.deepEqual(initial.input.at(-1), { role: 'user', content: body.question });
  }
  assert.match(before.input.at(-1).output, /Synthetic natal interpretation/);
  assert.match(after.input.at(-1).output, /Updated natal interpretation/);
  assert.doesNotMatch(after.input.at(-1).output, /Synthetic natal interpretation/);
  for (const withPassage of [before, after]) {
    assert.doesNotMatch(JSON.stringify(withPassage), /Unrelated chapter body|fixture-output-provenance/);
    assert.equal(withPassage.input.at(-1).call_id, 'call_read_1');
    assert.ok(withPassage.input.some(item => item.encrypted_content === 'opaque-continuation'));
  }
  assert.equal((await f.ask(body, headers)).status, 429);
  assert.equal(f.provider.mock.callCount(), 4);
});

test('each model turn must be funded and attempted reads cannot continue indefinitely', async t => {
  const f = fixture(t);
  const templateStart = '2032-01-01T12:00:00Z', startsAt = '2032-01-15T12:00:00Z';
  controlClock(t, f, startsAt);
  f.grant({ start: seconds(templateStart), end: seconds(startsAt) });
  setRenewal(f, { startsAt, anchorAt: startsAt, templateStart });
  const outline = () => toolResponse(readCall(f.pack.reports[0].slug, 'outline'));
  f.provider.mock.mockImplementation(outline);
  const result = await (await f.ask()).json();
  assert.deepEqual(result, { state: 'error' });
  assert.equal(f.provider.mock.callCount(), 3);
  assert.equal(JSON.parse(f.provider.mock.calls[2].arguments[1].body).tool_choice, 'none');
  assert.match(JSON.stringify(f.warn.mock.calls.map(c => c.arguments)), /invalid_read_call/);
  // All three responses returned confirmed usage, including the unusable final call.
  assert.equal(f.reserved(), 3 * 150);
  f.provider.mock.mockImplementationOnce(() => {
    f.db.exec('UPDATE consultation_grants SET budget_microusd = 0 WHERE renews_monthly = 1');
    return outline();
  });
  assert.deepEqual(await (await f.ask({ ...message, question: 'Another reading?' })).json(),
    { state: 'limit_reached', sharedResetAt: seconds('2032-02-15T12:00:00Z') });
  assert.equal(f.provider.mock.callCount(), 4);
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
  assert.equal(f.reserved(), 4000);
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 4000);
  assert.equal(f.db.prepare('SELECT cost_microusd FROM consultation_reservations').get().cost_microusd, 4000);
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
  assert.equal(f.reserved(), 272001 * 4 + 12000 * 15);
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, f.reserved());
  assert.equal(f.provider.mock.callCount(), 0);
});

test('itemized cache usage charges each input token once and uncertain cache usage keeps both reservations', async t => {
  const f = fixture(t);
  f.grant({ budget: 5_000_000, model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00' });
  const reservation = await reserveConsultation(f.env, subject, message, { inputTokens: 300_000 });
  assert.equal(reservation.state, 'ready');
  const details = { cached_tokens: 100_000, cache_write_tokens: 100_000,
    cache_write_tokens_details: { ttl_30m_tokens: 100_000, ttl_12h_tokens: 0 } };
  const result = { model: reservation.model, serviceTier: 'default',
    usage: { input_tokens: 272_001, output_tokens: 12_000, total_tokens: 284_001, input_tokens_details: details } };
  for (const malformed of [{ ...details, cached_tokens: 200_000 }, { ...details, cached_tokens: -1 },
    { ...details, cache_write_tokens_details: { ttl_30m_tokens: 40_000, ttl_12h_tokens: 60_000 } },
    { ...details, cache_write_tokens_details: { ttl_30m_tokens: 50_000, ttl_12h_tokens: 0 } },
    { ...details, cache_write_tokens_details: undefined }]) {
    await settleAnswer(f.env, reservation, { ...result, usage: { ...result.usage, input_tokens_details: malformed } });
    assert.equal(f.reserved(), reservation.cost);
    assert.equal(monthlyAccounts(f)[0].reserved_microusd, reservation.cost);
    assert.deepEqual(f.warn.mock.calls.at(-1).arguments,
      ['consultation-api', { stage: 'settlement', reason: 'unconfirmed_cache_usage' }]);
  }
  await Promise.all([settleAnswer(f.env, reservation, result), settleAnswer(f.env, reservation, result)]);
  const expected = 72_001 * 4 + 100_000 * 0.2 + 100_000 * 5 + 12_000 * 15;
  assert.equal(f.reserved(), expected);
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, expected);
  assert.equal(f.db.prepare('SELECT cost_microusd FROM consultation_reservations').get().cost_microusd, expected);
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
  assert.equal(f.reserved(), 2 * 180 + 2 * 4500);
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

test('unconfirmed, expired, future and mismatched grants fail closed', async t => {
  const f = fixture(t);
  const check = async () => assert.deepEqual(await (await f.ask()).json(), { state: 'unavailable' });
  await check();
  f.grant({ start: f.now - 7200, end: f.now - 600 });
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

test('explicit monthly renewal bridges a fixed grant and keeps the UTC anchor through leap month and skipped periods', async t => {
  const f = fixture(t);
  const templateStart = '2032-01-01T00:00:00Z';
  const startsAt = '2032-01-16T00:00:00Z';
  const anchorAt = '2032-01-31T12:34:56Z';
  const advance = controlClock(t, f, '2032-01-15T23:59:59Z');
  f.grant({ start: seconds(templateStart), end: seconds(startsAt), budget: 200_000_000 });
  f.enableVoice();
  const availability = () => getConsultationAvailability(f.env);
  assert.deepEqual(await availability(), { state: 'ready', voiceAvailable: true });
  advance(startsAt);
  assert.deepEqual(await availability(), { state: 'unavailable' });
  setRenewal(f, { startsAt, anchorAt, templateStart, firstBudget: 12_000_000, enabled: 0 });
  assert.deepEqual(await availability(), { state: 'unavailable' });
  assert.equal(grantPeriods(f).length, 1);

  f.db.exec('UPDATE consultation_monthly_renewal SET enabled = 1');
  const available = await Promise.all([availability(), availability(), availability()]);
  assert.ok(available.every(result => result.state === 'ready' && result.voiceAvailable));
  const fixed = [seconds(templateStart), seconds(startsAt), 200_000_000, 0, 0];
  const bridge = [seconds(startsAt), seconds(anchorAt), 12_000_000, 0, 1];
  assert.deepEqual(grantPeriods(f), [fixed, bridge]);

  advance(anchorAt);
  assert.deepEqual(await availability(), { state: 'ready', voiceAvailable: true });
  const leapBoundary = '2032-02-29T12:34:56Z';
  const marchBoundary = '2032-03-31T12:34:56Z';
  advance(leapBoundary);
  assert.equal((await availability()).state, 'ready');
  advance('2032-06-01T00:00:00Z');
  assert.equal((await availability()).state, 'ready');
  const full = (start, end) => [seconds(start), seconds(end), 200_000_000, 0, 1];
  const june = full('2032-05-31T12:34:56Z', '2032-06-30T12:34:56Z');
  assert.deepEqual(grantPeriods(f), [fixed, bridge, full(anchorAt, leapBoundary), full(leapBoundary, marchBoundary), june]);

  f.db.exec(`UPDATE consultation_monthly_renewal SET enabled = 0;
    UPDATE consultation_grants SET budget_microusd = 0 WHERE renews_monthly = 1 AND expires_at > unixepoch();`);
  assert.deepEqual(await availability(), { state: 'limit_reached' });
  advance('2032-06-30T12:34:56Z');
  assert.deepEqual(await availability(), { state: 'unavailable' });
  assert.equal(grantPeriods(f).length, 5);
  assert.equal(f.provider.mock.callCount(), 0);
});

test('monthly creation preserves a fixed overlap and never tops up that period', async t => {
  const f = fixture(t);
  const templateStart = '2033-01-01T00:00:00Z';
  const startsAt = '2033-01-15T00:00:00Z';
  const anchorAt = '2033-02-01T00:00:00Z';
  const fixedStart = '2033-01-20T00:00:00Z';
  const fixedEnd = '2033-01-21T00:00:00Z';
  const advance = controlClock(t, f, startsAt);
  f.grant({ start: seconds(templateStart), end: seconds(startsAt) });
  f.grant({ start: seconds(fixedStart), end: seconds(fixedEnd), budget: 2_000_000 });
  setRenewal(f, { startsAt, anchorAt, templateStart });
  const availability = () => getConsultationAvailability(f.env);
  assert.deepEqual(await availability(), { state: 'unavailable' });
  advance(fixedStart);
  assert.deepEqual(await availability(), { state: 'ready' });
  f.db.prepare('UPDATE consultation_grants SET reserved_microusd = budget_microusd WHERE starts_at = ?').run(seconds(fixedStart));
  assert.deepEqual(await availability(), { state: 'limit_reached', sharedResetAt: seconds(anchorAt) });
  advance(fixedEnd);
  assert.deepEqual(await availability(), { state: 'unavailable' });
  assert.equal(grantPeriods(f).length, 2);
  advance(anchorAt);
  assert.deepEqual(await availability(), { state: 'ready' });
  assert.deepEqual(grantPeriods(f).at(-1),
    [seconds(anchorAt), seconds('2033-03-01T00:00:00Z'), 1_000_000, 0, 1]);
});

test('shared denials use the funded renewal schedule across a fixed grant, partial month and leap day', async t => {
  const f = fixture(t);
  const templateStart = '2032-01-01T00:00:00Z', startsAt = '2032-01-16T00:00:00Z';
  const anchorAt = '2032-01-31T12:34:56Z', leapDay = '2032-02-29T12:34:56Z';
  const advance = controlClock(t, f, '2032-01-14T00:00:00Z');
  f.grant({ start: seconds(templateStart), end: seconds('2032-01-15T00:00:00Z') });
  f.enableVoice();
  setRenewal(f, { templateStart, startsAt, anchorAt });
  f.db.exec('UPDATE consultation_grants SET reserved_microusd = budget_microusd - 4500');
  const denial = { state: 'limit_reached', sharedResetAt: seconds(startsAt) };
  const initial = await sessionStatus(f);
  assert.equal(initial.state, 'ready');
  assert.equal(initial.voiceAvailable, true);
  assert.equal(initial.sharedResetAt, undefined);
  assert.deepEqual(await (await f.ask()).json(), denial);
  assert.deepEqual(await (await f.voice(syntheticWav(audioSampleRate * 60 + 1))).json(), denial);
  // Even a short recording now fails before the reservation write.
  f.db.exec('UPDATE consultation_grants SET reserved_microusd = budget_microusd');
  assert.deepEqual(await (await f.voice(syntheticWav())).json(), denial);
  assert.deepEqual(await sessionStatus(f), { ...denial, signedIn: true, sessionTag,
    sessionExpiresAt: seconds('2032-01-14T01:00:00Z') });
  assert.equal(grantPeriods(f).length, 1);
  for (const [opens, next] of [[startsAt, anchorAt], [anchorAt, leapDay]]) {
    advance(opens);
    assert.equal((await sessionStatus(f)).state, 'ready');
    f.db.prepare('UPDATE consultation_grants SET budget_microusd = 0 WHERE starts_at = ?').run(seconds(opens));
    assert.deepEqual(await (await f.ask()).json(), { state: 'limit_reached', sharedResetAt: seconds(next) });
  }
  advance(leapDay);
  assert.equal((await sessionStatus(f)).state, 'ready');
  assert.equal(f.provider.mock.callCount(), 0);
});

test('a shared denial retains its undated response when the next renewal cannot be confirmed', async t => {
  const f = fixture(t);
  const start = '2032-01-01T00:00:00Z', end = '2032-01-20T12:00:00Z';
  controlClock(t, f, '2032-01-15T00:00:00Z');
  f.grant({ start: seconds(start), end: seconds(end) });
  f.db.exec('UPDATE consultation_grants SET reserved_microusd = budget_microusd');
  const undated = async () => assert.deepEqual(await (await f.ask()).json(), { state: 'limit_reached' });
  await undated();
  setRenewal(f, { templateStart: start, startsAt: end, anchorAt: end, enabled: 0, firstBudget: 0 });
  await undated();
  f.db.exec('UPDATE consultation_monthly_renewal SET enabled = 1');
  await undated();
  f.db.exec('UPDATE consultation_monthly_renewal SET first_budget_microusd = NULL');
  f.grant({ start: seconds('2032-02-02T00:00:00Z'), end: seconds('2032-02-03T00:00:00Z') });
  await undated(); // The renewal writer cannot open its planned period around another grant.
  f.db.exec('DROP TABLE consultation_monthly_renewal');
  await undated();
  assert.match(JSON.stringify(f.warn.mock.calls.map(call => call.arguments)), /shared_renewal_status/);
  assert.equal(f.provider.mock.callCount(), 0);
});

test('a monthly period that expires before creation is skipped while the first question uses the new period', async t => {
  const f = fixture(t);
  const templateStart = '2032-01-01T00:00:00Z';
  const startsAt = '2032-01-15T00:00:00Z';
  const boundary = '2032-01-31T00:00:00Z';
  const advance = controlClock(t, f, '2032-01-30T23:59:59Z');
  f.grant({ start: seconds(templateStart), end: seconds(startsAt) });
  setRenewal(f, { startsAt, anchorAt: boundary, templateStart, firstBudget: 0 });
  const binding = f.env.CONSULTATION_DB;
  let writes = 0;
  f.env.CONSULTATION_DB = { ...binding, prepare(sql) {
    const query = binding.prepare(sql);
    if (!sql.includes('INSERT INTO consultation_grants')) return query;
    return { bind: (...args) => ({ run: () => {
      if (++writes === 1) advance(boundary);
      return query.bind(...args).run();
    } }) };
  } };
  assert.ok((await (await f.ask()).json()).answer);
  assert.equal(writes, 2);
  assert.deepEqual(grantPeriods(f).map(period => period[0]), [seconds(templateStart), seconds(boundary)]);
  assert.equal(f.provider.mock.callCount(), 1);
});

test('a reservation crossing the grant lookup boundary retries once, with deduplication across periods', async t => {
  const f = fixture(t);
  const templateStart = '2032-01-01T00:00:00Z';
  const boundary = '2032-01-31T00:00:00Z';
  const advance = controlClock(t, f, '2032-01-30T23:59:59Z');
  f.grant({ start: seconds(templateStart), end: seconds(boundary) });
  setRenewal(f, { startsAt: boundary, anchorAt: boundary, templateStart });
  const oldDelivery = { 'X-Consultation-Request': crypto.randomUUID() };
  assert.ok((await (await f.ask(message, oldDelivery)).json()).answer);

  const binding = f.env.CONSULTATION_DB;
  let crossed = false;
  f.env.CONSULTATION_DB = { ...binding, prepare(sql) {
    const query = binding.prepare(sql);
    if (!sql.includes('INSERT INTO consultation_reservations')) return query;
    return { bind: (...args) => ({ first: async () => {
      if (!crossed) {
        crossed = true;
        advance(boundary);
      }
      return query.bind(...args).first();
    } }) };
  } };
  const newDelivery = { 'X-Consultation-Request': crypto.randomUUID() };
  assert.ok((await (await f.ask(message, newDelivery)).json()).answer);
  assert.deepEqual(await (await f.ask(message, oldDelivery)).json(), { state: 'rate_limited' });
  const charges = f.db.prepare('SELECT grant_start FROM consultation_reservations ORDER BY rowid').all();
  assert.deepEqual(charges.map(row => row.grant_start), [seconds(templateStart), seconds(boundary)]);
  assert.equal(f.provider.mock.callCount(), 2);
});

test('fixed grants use the real deadline and booked monthly calls can finish on the old reservation across midnight', async t => {
  const f = fixture(t);
  const templateStart = '2032-01-01T00:00:00Z';
  const firstMonth = '2032-01-31T00:00:00Z';
  const secondMonth = '2032-02-29T00:00:00Z';
  const advance = controlClock(t, f, '2032-01-30T23:59:59Z');
  f.grant({ start: seconds(templateStart), end: seconds(firstMonth) });
  setRenewal(f, { startsAt: firstMonth, anchorAt: firstMonth, templateStart });
  const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  assert.ok((await (await f.ask()).json()).answer);
  assert.equal(timeout.mock.calls.at(-1).arguments[0], 1000);

  const binding = f.env.CONSULTATION_DB;
  let crossAfterBooking = firstMonth;
  f.env.CONSULTATION_DB = { ...binding, prepare(sql) {
    const query = binding.prepare(sql);
    if (!sql.includes('INSERT INTO consultation_reservations')) return query;
    return { bind: (...args) => ({ first: async () => {
      const reserved = await query.bind(...args).first();
      if (reserved && crossAfterBooking) {
        advance(crossAfterBooking);
        crossAfterBooking = null;
      }
      return reserved;
    } }) };
  } };
  const fixed = await f.ask({ ...message, question: 'Fixed after its boundary' });
  assert.deepEqual(await fixed.json(), { state: 'unavailable' });
  assert.equal(f.provider.mock.callCount(), 1);

  advance('2032-02-28T23:59:59Z');
  crossAfterBooking = secondMonth;
  f.provider.mock.mockImplementationOnce(async () => {
    assert.equal((await getConsultationAvailability(f.env)).state, 'ready');
    return Response.json({
      status: 'completed', model: 'gpt-6-luna', service_tier: 'default',
      usage: { input_tokens: 400, output_tokens: 300, total_tokens: 700 },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Boundary answer.' }] }],
    });
  });
  assert.deepEqual(await (await f.ask({ ...message, question: 'Monthly at its boundary' })).json(),
    { answer: 'Boundary answer.' });
  assert.equal(timeout.mock.calls.at(-1).arguments[0], 600000);
  const periods = grantPeriods(f);
  assert.equal(periods.find(row => row[0] === seconds(firstMonth))[3], 190);
  assert.equal(periods.find(row => row[0] === seconds(secondMonth))[3], 0);
  assert.equal(f.provider.mock.callCount(), 2);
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

test('simultaneous reservations honor one account cap and preserve the separate shared budget', async t => {
  const f = fixture(t);
  controlClock(t, f, '2032-01-15T00:00:00Z');
  f.grant({ start: seconds('2032-01-01T00:00:00Z'), end: seconds('2032-01-31T00:00:00Z'),
    model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00', budget: 200_000_000 });
  setRenewal(f, { templateStart: '2032-01-01T00:00:00Z', startsAt: '2032-01-31T00:00:00Z',
    anchorAt: '2032-01-31T00:00:00Z' });
  f.enableVoice();
  const reserve = (label, inputTokens, account = subject) => reserveConsultation(f.env, account, { label }, { inputTokens });
  const resetAt = seconds('2032-02-01T00:00:00Z');
  const intents = ['first', 'second'];
  const outcomes = await Promise.all(intents.map(intent => reserve(intent, 922000)));
  assert.equal(outcomes.filter(result => result.state === 'ready').length, 1);
  assert.deepEqual(outcomes.find(result => result.state !== 'ready'),
    { state: 'account_request_too_large', accountResetAt: resetAt });
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 5_101_520);
  assert.equal(f.reserved(), 5_101_520);
  assert.equal((await reserve('fills remainder', 881392)).state, 'ready');
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 10_000_000);
  assert.equal(f.reserved(), 10_000_000);

  const endpointStatus = await sessionStatus(f);
  assert.equal(endpointStatus.state, 'account_limit_reached');
  assert.equal(endpointStatus.accountResetAt, resetAt);
  assert.equal(endpointStatus.sharedResetAt, undefined);
  assert.equal(endpointStatus.voiceAvailable, undefined);
  const answer = await f.ask();
  const audio = await f.voice(syntheticWav());
  for (const response of [answer, audio]) {
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { state: 'account_limit_reached', accountResetAt: resetAt });
  }
  // A redelivery uses the existing identity even after the account reaches its ceiling.
  const delivered = intents[outcomes.findIndex(result => result.state === 'ready')];
  assert.equal((await reserve(delivered, 922000)).state, 'rate_limited');
  assert.equal((await reserve('another account', 1000, 'z'.repeat(43))).state, 'ready');
  assert.equal(monthlyAccounts(f).length, 2);
  assert.equal(f.provider.mock.callCount(), 0);
});

test('a remaining audio minute can be used even if there is not enough account credit to reserve an answer', async t => {
  const f = fixture(t);
  const advance = controlClock(t, f, '2032-01-03T00:00:00Z');
  f.grant({ start: seconds('2032-01-02T00:00:00Z'), end: seconds('2032-02-02T00:00:00Z'),
    model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00', budget: 200_000_000 });
  const reserve = async (label, remainderTokens) => {
    for (const inputTokens of [922000, remainderTokens]) {
      const previous = await reserveConsultation(f.env, subject, { label, inputTokens }, { inputTokens });
      assert.equal(previous.state, 'ready');
    }
  };
  await reserve('one minute remains', 880492);
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 9_995_500);
  const withoutVoice = await sessionStatus(f);
  assert.equal(withoutVoice.state, 'account_limit_reached');
  assert.deepEqual(await (await f.ask()).json(), { state: 'account_limit_reached', accountResetAt: withoutVoice.accountResetAt });

  f.enableVoice();
  const status = await sessionStatus(f);
  assert.equal(status.state, 'ready');
  assert.equal(status.voiceAvailable, true);
  const answer = await f.ask();
  assert.equal(answer.status, 429);
  assert.deepEqual(await answer.json(), { state: 'account_request_too_large', accountResetAt: status.accountResetAt });
  f.provider.mock.mockImplementationOnce(async () => Response.json({ text: 'Synthetic transcription.' }));
  assert.deepEqual(await (await f.voice(syntheticWav())).json(), { text: 'Synthetic transcription.' });
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 10_000_000);
  assert.equal(f.reserved(), 10_000_000);

  advance('2032-01-31T15:00:00Z'); // Midnight in Japan does not replenish the account.
  const beforeReset = await sessionStatus(f);
  assert.equal(beforeReset.state, 'account_limit_reached');
  assert.equal(beforeReset.accountResetAt, seconds('2032-02-01T00:00:00Z'));
  assert.deepEqual(await (await f.ask()).json(), { state: 'account_limit_reached', accountResetAt: beforeReset.accountResetAt });
  advance('2032-02-01T00:00:00Z');
  await reserve('less than a minute remains', 880992);
  assert.equal(monthlyAccounts(f)[1].reserved_microusd, 9_998_000);
  const insufficient = await sessionStatus(f);
  assert.equal(insufficient.state, 'account_limit_reached');
  for (const response of [await f.ask(), await f.voice(syntheticWav(32000))]) {
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { state: 'account_limit_reached', accountResetAt: insufficient.accountResetAt });
  }
  assert.equal(f.provider.mock.callCount(), 1);
});

test('shared credit that can fund voice only still enables voice, and answer denial stays shared', async t => {
  const f = fixture(t);
  f.grant({ budget: 4500, model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00' });
  f.enableVoice();
  const initial = await sessionStatus(f);
  assert.equal(initial.state, 'ready');
  assert.equal(initial.voiceAvailable, true);
  assert.deepEqual(await (await f.ask()).json(), { state: 'limit_reached' });
  f.provider.mock.mockImplementationOnce(async () => Response.json({ text: 'Synthetic transcription.' }));
  assert.deepEqual(await (await f.voice(syntheticWav())).json(), { text: 'Synthetic transcription.' });
  assert.equal((await sessionStatus(f)).state, 'limit_reached');
});

test('two environments share the live grant, reservations and the verified account ceiling across UTC rollover', async t => {
  const f = fixture(t);
  const advance = controlClock(t, f, '2032-01-31T23:59:59Z');
  f.grant({ start: seconds('2032-01-20T00:00:00Z'), end: seconds('2032-02-15T00:00:00Z'),
    model: 'gpt-6.2-sol', card: 'standard-2.00-2.50-10.00', budget: 200_000_000 });
  const preview = f.env;
  const production = { ...preview, CONSULTATION_BUDGET_DB: preview.CONSULTATION_DB,
    CONSULTATION_DB: { prepare() { throw Error('Budget operation in authentication DB'); } },
    CONSULTATION_AUTH_SECRET: 'p'.repeat(43) };
  const otherSubject = 'r'.repeat(43), coreId = 'ab'.repeat(22);
  const login = async (env, reader) => (await prepareConsultationLoginMonth(env, reader, coreId)).run();
  const book = (env, reader, label, tokens) => reserveConsultation(env, reader, { label }, { inputTokens: tokens });
  await login(preview, subject);
  const old = await book(preview, subject, 'existing preview question', 922000);
  assert.equal(old.state, 'ready');
  await login(production, otherSubject);
  assert.equal((await book(production, otherSubject, 'same reader', 922000)).state, 'account_request_too_large');
  assert.equal((await book(production, otherSubject, 'remaining credit', 881392)).state, 'ready');
  for (const [env, reader] of [[preview, subject], [production, otherSubject]]) {
    assert.equal((await getConsultationAvailability(env, reader)).state, 'account_limit_reached');
  }
  assert.equal(f.reserved(), 10_000_000);
  advance('2032-02-01T00:00:01Z');
  // Both sessions are still active. Only the new month can fund another charge.
  const bookings = await Promise.all([book(preview, subject, 'new month A', 922000),
    book(production, otherSubject, 'new month B', 922000)]);
  assert.deepEqual(bookings.map(result => result.state).sort(), ['account_request_too_large', 'ready']);
  const winner = bookings.findIndex(result => result.state === 'ready');
  await settleAnswer(winner === 0 ? preview : production, bookings[winner], {
    model: 'gpt-6.2-sol', serviceTier: 'default', usage: { input_tokens: 1000, output_tokens: 200, total_tokens: 1200 },
  });
  assert.equal(f.reserved(), 10_004_000);
  assert.equal(monthlyAccounts(f).filter(row => row.reset_at === seconds('2032-03-01T00:00:00Z'))
    .reduce((total, row) => total + row.reserved_microusd, 0), 4000);
  // Two different people in different environments compete for the final shared funds.
  f.db.prepare('UPDATE consultation_grants SET budget_microusd = reserved_microusd + ?').run(5_101_520);
  const last = await Promise.all([book(preview, subject, 'last A', 922000),
    book(production, 'q'.repeat(43), 'last B', 922000)]);
  assert.deepEqual(last.map(result => result.state).sort(), ['limit_reached', 'ready']);
  assert.equal(f.reserved(), 15_105_520);
});

test('the shared ledger rolls back an older writer exceeding the combined cap, including first use after midnight', async t => {
  const f = fixture(t);
  f.grant({ budget: 200_000_000 });
  const reset = seconds('2032-03-01T00:00:00Z'), id = 'ab'.repeat(22);
  const login = f.db.prepare('INSERT INTO consultation_account_months VALUES (?, ?, ?, ?)');
  login.run(reset, 'production', 9_999_500, id);
  login.run(reset, 'preview', 200, id);
  const insert = f.db.prepare(`INSERT INTO consultation_reservations
    (grant_start, created_at, subject_key, request_key, cost_microusd, account_reset_at, account_key)
    VALUES (?, unixepoch(), 'old-writer', 'request', 4500, ?, ?)`);
  assert.throws(() => insert.run(f.now - 60, reset, 'preview'), /monthly allowance exceeded/);
  // A session carried from the previous month attaches its verified Core ID
  // immediately after the charge, in the older writer's D1 batch.
  login.run(seconds('2032-02-01T00:00:00Z'), 'previous', 0, id);
  const carry = f.env.CONSULTATION_DB.prepare(`UPDATE consultation_account_months AS current SET core_id = previous.core_id
    FROM consultation_account_months AS previous WHERE current.account_key = 'new-month' AND previous.account_key = 'previous'`).bind();
  const charge = f.env.CONSULTATION_DB.prepare(`INSERT INTO consultation_reservations
    (grant_start, created_at, subject_key, request_key, cost_microusd, account_reset_at, account_key)
    VALUES (?, unixepoch(), 'old-writer', 'request', 4500, ?, 'new-month')`).bind(f.now - 60, reset);
  await assert.rejects(f.env.CONSULTATION_DB.batch([charge, carry]), /monthly allowance exceeded/);
  assert.equal(f.reserved(), 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM consultation_reservations').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM consultation_account_months WHERE reset_at = ?').get(reset).n, 2);
});

test('UTC rollover is independent of the shared period and late settlement refunds only the original month', async t => {
  const f = fixture(t);
  const firstReset = '2032-02-01T00:00:00Z';
  const nextReset = seconds('2032-03-01T00:00:00Z');
  const advance = controlClock(t, f, '2032-01-31T23:59:59Z');
  const sharedStart = seconds('2032-01-20T00:00:00Z');
  f.grant({ start: sharedStart, end: seconds('2032-02-15T00:00:00Z'), budget: 200_000_000 });
  assert.equal((await sessionStatus(f)).accountResetAt, seconds(firstReset));

  const first = { 'X-Consultation-Request': crypto.randomUUID() };
  f.provider.mock.mockImplementationOnce(async () => {
    advance(firstReset);
    assert.equal((await sessionStatus(f)).accountResetAt, nextReset);
    return Response.json({
      status: 'completed', model: 'gpt-6-luna', service_tier: 'default',
      usage: { input_tokens: 400, output_tokens: 300, total_tokens: 700 },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Boundary answer.' }] }],
    });
  });
  assert.deepEqual(await (await f.ask(message, first)).json(), { answer: 'Boundary answer.' });
  assert.equal(monthlyAccounts(f)[0].reset_at, seconds(firstReset));
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 190);
  assert.deepEqual(await (await f.ask(message, first)).json(), { state: 'rate_limited' });
  const second = { 'X-Consultation-Regeneration': crypto.randomUUID() };
  assert.ok((await (await f.ask(message, second)).json()).answer);
  const months = monthlyAccounts(f);
  assert.deepEqual(months.map(row => row.reset_at), [seconds(firstReset), nextReset]);
  assert.notEqual(months[0].account_key, months[1].account_key);
  assert.equal(months[0].reserved_microusd, 190);
  assert.equal(f.reserved(), months[0].reserved_microusd + months[1].reserved_microusd);
  assert.equal(f.db.prepare('SELECT COUNT(DISTINCT grant_start) AS count FROM consultation_reservations').get().count, 1);
  assert.equal(f.provider.mock.callCount(), 2);
});

test('the first reservation at UTC midnight uses the new account month even if it read the previous one', async t => {
  const f = fixture(t);
  const advance = controlClock(t, f, '2032-01-31T23:59:59Z');
  const sharedStart = seconds('2032-01-20T00:00:00Z');
  f.grant({ start: sharedStart, end: seconds('2032-02-15T00:00:00Z') });
  const binding = f.env.CONSULTATION_DB;
  let writes = 0;
  f.env.CONSULTATION_DB = { ...binding, prepare(sql) {
    const query = binding.prepare(sql);
    if (!sql.includes('INSERT INTO consultation_reservations')) return query;
    return { bind: (...args) => ({ first: async () => {
      if (++writes === 1) advance('2032-02-01T00:00:00Z');
      return query.bind(...args).first();
    } }) };
  } };
  assert.ok((await (await f.ask()).json()).answer);
  assert.equal(writes, 2);
  const months = monthlyAccounts(f);
  assert.equal(months.length, 1);
  assert.equal(months[0].reset_at, seconds('2032-03-01T00:00:00Z'));
  assert.equal(f.db.prepare('SELECT grant_start FROM consultation_reservations').get().grant_start, sharedStart);
  assert.equal(f.provider.mock.callCount(), 1);
});

test('a verified account is carried forward only by a funded operation and its old identified row expires', async t => {
  const f = fixture(t);
  const advance = controlClock(t, f, '2032-01-31T23:59:59Z');
  const coreId = 'ab'.repeat(22);
  const oldReset = seconds('2032-02-01T00:00:00Z');
  const newReset = seconds('2032-03-01T00:00:00Z');
  f.grant({ start: seconds('2032-01-20T00:00:00Z'), end: seconds('2032-02-15T00:00:00Z') });
  f.enableVoice();
  const login = await prepareConsultationLoginMonth(f.env, subject, coreId);
  await login.run();
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 0);
  f.provider.mock.mockImplementation(async url => url.endsWith('/transcriptions') ?
    Response.json({ text: 'Synthetic transcription.' }) : Response.json({
      model: 'gpt-6-luna', status: 'completed', service_tier: 'default',
      usage: { input_tokens: 400, output_tokens: 300, total_tokens: 700 },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Synthetic answer.' }] }],
    }));
  const oldDelivery = { 'X-Consultation-Request': crypto.randomUUID() };
  assert.ok((await (await f.ask(message, oldDelivery)).json()).answer);

  advance('2032-02-01T00:00:00Z');
  assert.equal((await sessionStatus(f)).accountResetAt, newReset);
  assert.deepEqual(await (await f.ask(message, oldDelivery)).json(), { state: 'rate_limited' });
  assert.deepEqual(monthlyAccounts(f).map(({ reset_at, core_id, reserved_microusd }) => [reset_at, core_id, reserved_microusd]),
    [[oldReset, coreId, 190]]);

  const [answer, audio] = await Promise.all([
    f.ask(message, { 'X-Consultation-Request': crypto.randomUUID() }), f.voice(syntheticWav()),
  ]);
  assert.deepEqual(await answer.json(), { answer: 'Synthetic answer.' });
  assert.deepEqual(await audio.json(), { text: 'Synthetic transcription.' });
  assert.deepEqual(monthlyAccounts(f).map(({ reset_at, core_id, reserved_microusd }) => [reset_at, core_id, reserved_microusd]),
    [[oldReset, coreId, 190], [newReset, coreId, 4690]]);
  assert.equal(f.reserved(), 4880);
  for (const { arguments: [url, request] } of f.provider.mock.calls) {
    if (url.endsWith('/transcriptions')) {
      assert.deepEqual([...request.body.keys()], ['file', 'model', 'languages[]']);
      assert.equal(request.body.get('model'), 'gpt-transcribe');
      assert.equal(request.body.get('languages[]'), 'en');
      assert.deepEqual(Buffer.from(await request.body.get('file').arrayBuffer()), syntheticWav());
    } else {
      assert.ok(!request.body.includes(coreId));
    }
  }
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM consultation_reservations').all()).includes(coreId));

  const anotherAccount = 'z'.repeat(43);
  advance('2032-02-03T00:00:00Z');
  assert.equal((await reserveConsultation(f.env, anotherAccount, { intent: 'at-cutoff' }, { inputTokens: 1000 })).state, 'ready');
  assert.ok(monthlyAccounts(f).some(item => item.reset_at === oldReset && item.core_id === coreId));
  advance('2032-02-03T00:00:01Z');
  assert.equal((await reserveConsultation(f.env, anotherAccount, { intent: 'after-cutoff' }, { inputTokens: 1000 })).state, 'ready');
  const identified = monthlyAccounts(f).filter(item => item.core_id === coreId);
  assert.equal(identified.length, 1);
  assert.equal(identified[0].reset_at, newReset);
});

test('legacy receipts only count toward the shared grant, and receipt cleanup cannot reset the active account month', async t => {
  const f = fixture(t);
  const start = seconds('2032-01-14T00:00:00Z');
  const at = '2032-01-15T00:00:00Z';
  const advance = controlClock(t, f, at);
  f.grant({ start, end: seconds('2032-02-10T00:00:00Z'), budget: 200_000_000 });
  f.enableVoice();
  const oldDelivery = crypto.randomUUID();
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(f.env.CONSULTATION_AUTH_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hash = async value => Buffer.from(await crypto.subtle.sign('HMAC', key, encoder.encode(value))).toString('hex');
  const actor = await hash('consultation/quota/' + subject);
  const request = await hash('consultation/retry/' + subject + '/' + JSON.stringify({ submission: oldDelivery }));
  f.db.prepare(`INSERT INTO consultation_reservations (grant_start, created_at, subject_key, request_key, cost_microusd)
    VALUES (?, ?, ?, ?, ?)`).run(start, seconds(at), actor, request, 100_000);
  assert.equal(f.reserved(), 100_000);
  assert.equal(monthlyAccounts(f).length, 0);
  assert.deepEqual(await (await f.ask(message, { 'X-Consultation-Request': oldDelivery })).json(), { state: 'rate_limited' });

  f.provider.mock.mockImplementation(async () => Response.json({ text: 'Synthetic transcription.' }));
  assert.ok((await (await f.voice(syntheticWav())).json()).text);
  const first = monthlyAccounts(f)[0];
  advance('2032-01-18T00:00:00Z');
  assert.ok((await (await f.voice(syntheticWav(32000))).json()).text);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM consultation_reservations').get().count, 1);
  assert.equal(monthlyAccounts(f)[0].account_key, first.account_key);
  assert.equal(monthlyAccounts(f)[0].reserved_microusd, 9000);
  assert.equal(f.reserved(), 109_000);

  advance('2032-02-03T00:00:00Z');
  assert.ok((await (await f.voice(syntheticWav())).json()).text);
  assert.equal(monthlyAccounts(f).length, 2);
  advance('2032-02-03T00:00:01Z');
  assert.ok((await (await f.voice(syntheticWav(48000))).json()).text);
  const months = monthlyAccounts(f);
  assert.equal(months.length, 1);
  assert.notEqual(months[0].account_key, first.account_key);
  assert.equal(months[0].reserved_microusd, 9000);
  assert.equal(f.reserved(), 118_000);
});

test('availability reflects missing configuration and mid-cycle reductions without spending', async t => {
  const f = fixture(t);
  const sessionState = async () => (await getSession({ env: f.env, request: new Request(origin + '/api/consultation/session', {
    headers: { Cookie: '__Host-pb_consult_session=' + token },
  }) })).json();
  assert.deepEqual(await getConsultationAvailability(f.env), { state: 'unavailable' });
  f.grant();
  const initialSession = await sessionState();
  assert.ok(initialSession.accountResetAt > f.now && initialSession.accountResetAt - f.now <= 31 * 86400);
  assert.deepEqual(initialSession, {
    state: 'ready', signedIn: true, sessionTag, sessionExpiresAt: f.now + 3600, accountResetAt: initialSession.accountResetAt,
  });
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
  const templateStart = '2032-01-01T00:00:00Z', boundary = '2032-01-20T00:00:00Z';
  controlClock(t, f, '2032-01-15T00:00:00Z');
  f.grant({ start: seconds(templateStart), end: seconds(boundary), daily: 4 });
  setRenewal(f, { templateStart, startsAt: boundary, anchorAt: boundary });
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
