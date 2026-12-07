import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { base64url, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { getConsultationSession } from '../functions/_shared/consultation-auth.js';
import { onRequestGet as login } from '../functions/api/consultation/login.js';
import { onRequestGet as callback } from '../functions/api/consultation/callback.js';
import { onRequestGet as session } from '../functions/api/consultation/session.js';
import { onRequestPost as logout } from '../functions/api/consultation/logout.js';

const origin = 'https://astrology.example';
const provider = 'https://auth.corepass.net';
const clientId = 'fixture-client';
const coreId = 'ab' + '34'.repeat(21);
const browserHeaders = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document'
};
const schema = (await Promise.all(['0001_consultation_auth.sql', '0002_consultation_budget.sql',
  '0003_consultation_voice.sql', '0004_consultation_monthly_renewal.sql', '0005_consultation_account_monthly_limit.sql']
  .map(filename => readFile(new URL('../migrations/' + filename, import.meta.url), 'utf8')))).join('\n');
const coreIdSchema = await readFile(new URL('../migrations/0006_consultation_account_core_id.sql', import.meta.url), 'utf8');
const signingKey = await generateKeyPair('RS256');
const publicJwk = { ...await exportJWK(signingKey.publicKey), kid: 'fixture', alg: 'RS256', use: 'sig' };

function database(withCoreId = true) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  if (withCoreId) sqlite.exec(coreIdSchema);
  return {
    sqlite,
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return { bind: (...args) => ({
        run: () => ({ meta: { changes: statement.run(...args).changes } }),
        first: () => statement.get(...args) ?? null
      }) };
    },
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    }
  };
}

function environment() {
  return {
    CONSULTATION_DB: database(), CONSULTATION_ORIGIN: origin,
    CONSULTATION_AUTH_SECRET: base64url.encode(crypto.getRandomValues(new Uint8Array(32))),
    COREPASS_CLIENT_ID: clientId, COREPASS_CLIENT_SECRET: 'fixture-client-password',
    COREPASS_AUDIENCE: origin, COREPASS_API_KEY: 'fixture-provider-key'
  };
}

function makeRequest(path, cookies = '', options = {}) {
  return new Request(origin + path, { ...options, headers: { Cookie: cookies, ...options.headers } });
}

function cookieFrom(response, prefix) {
  return response.headers.getSetCookie().find(value => value.startsWith(prefix))?.split(';')[0];
}

async function start(env, returnTo = '/en/#consultation') {
  const response = await login({ request: makeRequest('/api/consultation/login?returnTo=' + encodeURIComponent(returnTo)), env });
  assert.equal(response.status, 303);
  const url = new URL(response.headers.get('Location'));
  assert.equal(url.origin + url.pathname, provider + '/oauth2/auth');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'openid');
  assert.equal(url.searchParams.get('audience'), env.COREPASS_AUDIENCE);
  assert.equal(url.searchParams.get('redirect_uri'), origin + '/api/consultation/callback');
  assert.match(response.headers.getSetCookie()[0], /HttpOnly; Secure; SameSite=Lax/);
  const cookie = cookieFrom(response, '__Host-pb_consult_flow=');
  const request = makeRequest('/api/consultation/callback?code=sample&state=' + url.searchParams.get('state'), cookie);
  return { url, cookie, request };
}

// No external requests. The fixture signs the OIDC ID token and serves the
// published Connector routes so verification runs through the public handlers.
function mockProvider(t, env, flow, options = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, provider);
    assert.equal(init.redirect, 'manual');
    calls.push(parsed.pathname);
    switch (parsed.pathname) {
      case '/.well-known/openid-configuration':
        return Response.json({
          issuer: provider, authorization_endpoint: provider + '/oauth2/auth',
          token_endpoint: provider + '/oauth2/token', jwks_uri: provider + '/.well-known/jwks.json'
        });
      case '/.well-known/jwks.json': return Response.json({ keys: [publicJwk] });
      case '/oauth2/token': {
        assert.equal(init.method, 'POST');
        if (options.publicClient) {
          assert.equal(new Headers(init.headers).has('Authorization'), false);
          assert.equal(init.body.get('client_id'), env.COREPASS_CLIENT_ID);
        } else {
          assert.equal(init.headers.Authorization, 'Basic ' + btoa(env.COREPASS_CLIENT_ID + ':' + env.COREPASS_CLIENT_SECRET));
          assert.equal(init.body.has('client_id'), false);
        }
        assert.equal(init.body.has('client_secret'), false);
        assert.equal(init.body.get('code'), 'sample');
        const encoded = new TextEncoder().encode(init.body.get('code_verifier'));
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
        assert.equal(base64url.encode(digest), flow.url.searchParams.get('code_challenge'));
        if (options.oauthError) return Response.json({
          error: options.oauthError, error_description: 'private fixture credential diagnostics'
        }, { status: 401 });
        const seconds = Math.floor(Date.now() / 1000);
        const claims = {
          sub: 'coreid:' + coreId, aud: env.COREPASS_CLIENT_ID, iss: provider,
          exp: seconds + 7200, iat: seconds, nonce: flow.url.searchParams.get('nonce'), ...options.claims
        };
        const token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
          .sign(options.key ?? signingKey.privateKey);
        return Response.json({ id_token: token, access_token: 'fixture-unused-token' });
      }
      case '/api/v1/blockchain/verified': {
        assert.equal(init.headers.Authorization, env.COREPASS_API_KEY);
        assert.equal(parsed.searchParams.get('user'), coreId);
        const fields = parsed.searchParams.getAll('items');
        assert.deepEqual(fields, [
          'IDCARD_DOCUMENT_NUMBER', 'IDCARD_NAME', 'IDCARD_NAME_EN', 'IDCARD_DOB',
          'PASSPORT_DOCUMENT_NUMBER', 'PASSPORT_NAME', 'PASSPORT_NAME_EN', 'PASSPORT_DOB',
          'RESIDENCE_PERMIT_DOCUMENT_NUMBER', 'RESIDENCE_PERMIT_NAME', 'RESIDENCE_PERMIT_NAME_EN', 'RESIDENCE_PERMIT_DOB',
          'DRIVER_LICENSE_DOCUMENT_NUMBER', 'DRIVER_LICENSE_NAME', 'DRIVER_LICENSE_NAME_EN', 'DRIVER_LICENSE_DOB'
        ]);
        if (options.status) return new Response('private fixture upstream detail', { status: options.status });
        const verifiedItems = options.verifiedFields ?? ['IDCARD_DOCUMENT_NUMBER'];
        return Response.json({
          success: true, data: options.invalidData ? {} : options.unverified
            ? { unVerifiedItems: fields } : { verifiedItems, unVerifiedItems: fields.filter(field => !verifiedItems.includes(field)) }
        });
      }
      default: throw new Error('Unexpected upstream path');
    }
  });
  return calls;
}

test('missing configuration disables login and visiting a page makes no upstream calls', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  const request = makeRequest('/api/consultation/session');
  assert.deepEqual(await (await session({ request, env: {} })).json(), { state: 'unavailable' });
  assert.equal((await login({ request, env: {} })).status, 503);
  assert.deepEqual(await (await session({ request, env: environment() })).json(), { state: 'login_required' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('public clients exchange the code with their client ID and the matching S256 verifier', async t => {
  const env = environment();
  delete env.COREPASS_CLIENT_SECRET;
  env.COREPASS_TOKEN_AUTH_METHOD = 'none';
  const flow = await start(env);
  const calls = mockProvider(t, env, flow, { publicClient: true });
  const result = await callback({ request: flow.request, env });
  assert.equal(result.status, 303);
  const loggedIn = makeRequest('/api/consultation/session', cookieFrom(result, '__Host-pb_consult_session='));
  assert.equal((await getConsultationSession(loggedIn, env)).state, 'ready');
  assert.ok(calls.includes('/api/v1/blockchain/verified'));
});

test('missing or conflicting client credentials cannot start a login', async () => {
  const env = environment();
  const request = makeRequest('/api/consultation/login');
  for (const settings of [
    { COREPASS_CLIENT_SECRET: '' },
    { COREPASS_TOKEN_AUTH_METHOD: 'none' },
    { COREPASS_TOKEN_AUTH_METHOD: 'unsupported' }
  ]) {
    assert.equal((await login({ request, env: { ...env, ...settings } })).status, 503);
  }
});

test('verified identity-document attributes qualify without a verified document number', async t => {
  for (const field of ['PASSPORT_NAME', 'RESIDENCE_PERMIT_NAME_EN', 'DRIVER_LICENSE_DOB']) {
    await t.test(field, async child => {
      const env = environment();
      const flow = await start(env);
      mockProvider(child, env, flow, { verifiedFields: [field] });
      const result = await callback({ request: flow.request, env });
      const request = makeRequest('/api/consultation/session', cookieFrom(result, '__Host-pb_consult_session='));
      assert.equal((await getConsultationSession(request, env)).state, 'ready');
    });
  }
});

test('verified login, one-time callback, private quota identity and revocable same-origin logout', async t => {
  const env = environment();
  const flow = await start(env);
  const upstream = mockProvider(t, env, flow);
  const request = new Request(flow.request, { headers: { ...browserHeaders, Cookie: flow.cookie } });
  const [first, second] = await Promise.all([callback({ request, env }), callback({ request, env })]);
  assert.deepEqual([first.status, second.status].sort(), [303, 400]);
  const accepted = first.status === 303 ? first : second;
  const rejected = first.status === 400 ? first : second;
  assert.match(rejected.headers.get('content-type'), /^text\/html\b/);
  assert.equal(rejected.headers.get('location'), null);
  assert.deepEqual(rejected.headers.getSetCookie(), []);
  assert.equal(accepted.headers.get('location'), '/en/?consultation=return#consultation');
  assert.match(accepted.headers.get('cache-control'), /no-store/);
  const clientCookie = cookieFrom(accepted, '__Host-pb_consult_session=');
  const sessionRequest = makeRequest('/api/consultation/session', clientCookie);
  const identity = await getConsultationSession(sessionRequest, env);
  assert.equal(identity.state, 'ready');
  assert.match(identity.subject, /^[A-Za-z0-9_-]{43}$/);
  const callsAfterLogin = upstream.length;
  assert.deepEqual(await (await session({ request: sessionRequest, env })).json(), {
    state: 'unavailable', signedIn: true, sessionTag: identity.sessionTag, sessionExpiresAt: identity.sessionExpiresAt
  });
  assert.equal(upstream.length, callsAfterLogin);
  assert.equal(upstream.filter(url => url === '/oauth2/token').length, 1);
  const stored = env.CONSULTATION_DB.sqlite.prepare('SELECT * FROM consultation_sessions').get();
  assert.ok(stored.expires_at <= Math.floor(Date.now() / 1000) + 1800);
  assert.ok(!JSON.stringify(stored).includes(coreId));
  assert.ok(!clientCookie.includes(identity.subject) && !clientCookie.includes(coreId));
  const account = env.CONSULTATION_DB.sqlite.prepare('SELECT * FROM consultation_account_months').get();
  assert.equal(account.core_id, coreId);
  assert.equal(account.reserved_microusd, 0);
  assert.equal(account.reset_at % 86400, 0);
  const post = source => makeRequest('/api/consultation/logout', clientCookie, { method: 'POST', headers: { Origin: source } });
  assert.equal((await logout({ request: post('https://other.example'), env })).status, 403);
  assert.equal((await getConsultationSession(sessionRequest, env)).state, 'ready');
  assert.equal((await logout({ request: post(origin), env })).status, 200);
  assert.equal((await getConsultationSession(sessionRequest, env)).state, 'login_required');
});

test('a verified re-login fills the existing monthly row without changing the balance', async t => {
  const env = environment();
  t.after(() => env.CONSULTATION_DB.sqlite.close());
  const db = env.CONSULTATION_DB.sqlite;
  const first = await start(env);
  mockProvider(t, env, first, { claims: { sub: 'coreid:' + coreId.toUpperCase() } });
  const response = await callback({ request: first.request, env });
  assert.equal(response.status, 303);
  assert.ok(!JSON.stringify([...response.headers]).includes(coreId));
  const row = db.prepare('SELECT * FROM consultation_account_months').get();
  assert.equal(row.core_id, coreId);
  db.prepare('UPDATE consultation_account_months SET core_id = NULL, reserved_microusd = 1234').run();

  const second = await start(env);
  mockProvider(t, env, second);
  const clientCookie = cookieFrom(response, '__Host-pb_consult_session=');
  const request = new Request(second.request, { headers: { Cookie: `${second.cookie}; ${clientCookie}` } });
  assert.equal((await callback({ request, env })).status, 303);
  assert.deepEqual(db.prepare('SELECT * FROM consultation_account_months').all().map(item => ({ ...item })),
    [{ ...row, reserved_microusd: 1234 }]);
  assert.equal(db.prepare('SELECT count(*) AS count FROM consultation_sessions').get().count, 1);
});

test('a separate budget binding records verified usage while sessions and login replays stay in their own database', async t => {
  const env = environment(), other = environment();
  const ledger = database();
  env.CONSULTATION_BUDGET_DB = other.CONSULTATION_BUDGET_DB = ledger;
  for (const db of [env.CONSULTATION_DB, other.CONSULTATION_DB, ledger]) t.after(() => db.sqlite.close());
  ledger.sqlite.exec('DROP TABLE consultation_sessions; DROP TABLE consultation_used_logins');
  env.CONSULTATION_DB.sqlite.exec('DROP TABLE consultation_account_months');
  const first = await start(env);
  mockProvider(t, env, first);
  const accepted = await callback({ request: first.request, env });
  assert.equal(accepted.status, 303);
  const cookie = cookieFrom(accepted, '__Host-pb_consult_session=');
  const request = makeRequest('/api/consultation/session', cookie);
  assert.equal((await getConsultationSession(request, env)).state, 'ready');
  assert.equal((await getConsultationSession(request, other)).state, 'login_required');
  assert.equal(ledger.sqlite.prepare('SELECT core_id FROM consultation_account_months').get().core_id, coreId);
  assert.equal((await callback({ request: first.request, env })).status, 400);
  // A budget write failure leaves the existing session available and issues no replacement.
  ledger.sqlite.exec('DROP TABLE consultation_account_months');
  const second = await start(env);
  mockProvider(t, env, second);
  const warn = t.mock.method(console, 'warn', () => {});
  const blocked = await callback({ request: new Request(second.request, { headers: { Cookie: second.cookie + '; ' + cookie } }), env });
  assert.equal(blocked.status, 503);
  assert.deepEqual(blocked.headers.getSetCookie(), []);
  assert.equal((await getConsultationSession(request, env)).state, 'ready');
  assert.equal(env.CONSULTATION_DB.sqlite.prepare('SELECT count(*) AS n FROM consultation_sessions').get().n, 1);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), new RegExp(coreId));
});

test('the migration retains earlier anonymous monthly rows and rejects malformed identifiers', () => {
  const { sqlite } = database(false);
  try {
    sqlite.exec("INSERT INTO consultation_account_months VALUES (1893456000, 'fixture-old-key', 2500)");
    sqlite.exec(coreIdSchema);
    assert.deepEqual({ ...sqlite.prepare('SELECT * FROM consultation_account_months').get() },
      { reset_at: 1893456000, account_key: 'fixture-old-key', reserved_microusd: 2500, core_id: null });
    assert.throws(() => sqlite.prepare('UPDATE consultation_account_months SET core_id = ?').run(coreId.toUpperCase()), /CHECK constraint/);
  } finally {
    sqlite.close();
  }
});

test('a monthly account write failure rolls back the new session without exposing the Core ID', async t => {
  const env = environment();
  t.after(() => env.CONSULTATION_DB.sqlite.close());
  const flow = await start(env);
  mockProvider(t, env, flow);
  const logs = t.mock.method(console, 'warn', () => {});
  env.CONSULTATION_DB.sqlite.exec(`
    CREATE TRIGGER fail_account_write BEFORE INSERT ON consultation_account_months
    BEGIN SELECT RAISE(ABORT, 'SQLITE_CONSTRAINT ${coreId}'); END;
  `);
  const response = await callback({ request: flow.request, env });
  assert.equal(response.status, 503);
  assert.ok(!JSON.stringify([...response.headers]).includes(coreId));
  assert.deepEqual(await response.json(), { state: 'unavailable' });
  assert.equal(env.CONSULTATION_DB.sqlite.prepare('SELECT count(*) AS count FROM consultation_sessions').get().count, 0);
  assert.deepEqual(logs.mock.calls.at(-1).arguments,
    ['consultation_auth', { stage: 'session_write', reason: 'SQLITE_CONSTRAINT', type: 'Error' }]);
});

test('a single client audience in an array with a matching authorized party can sign in', async t => {
  const env = environment();
  const flow = await start(env);
  mockProvider(t, env, flow, { claims: { aud: [clientId], azp: clientId } });
  const response = await callback({ request: flow.request, env });
  const req = makeRequest('/api/consultation/session', cookieFrom(response, '__Host-pb_consult_session='));
  assert.equal((await getConsultationSession(req, env)).state, 'ready');
});

test('status, OIDC validation, outage handling and safe callback return', async t => {
  const otherKey = await generateKeyPair('RS256');
  for (const [name, options, state, canCheckDocument] of [
    ['unverified', { unverified: true, claims: { aud: [clientId] } }, 'verification_required', true],
    ['contact alone', { verifiedFields: ['EMAIL'] }, 'verification_required', true],
    ['provider unavailable', { status: 503 }, 'unavailable', true],
    ['incomplete response', { invalidData: true }, 'unavailable', true],
    ['token grant rejected', { oauthError: 'invalid_client' }, 'unavailable', false],
    ['invalid signature', { key: otherKey.privateKey }, 'unavailable', false],
    ['issuer', { claims: { iss: 'https://wrong.example' } }, 'unavailable', false],
    ['audience', { claims: { aud: 'other' } }, 'unavailable', false],
    ['additional audience with matching authorized party',
      { claims: { aud: [clientId, origin], azp: clientId } }, 'unavailable', false],
    ['additional audience without authorized party',
      { claims: { aud: [clientId, origin] } }, 'unavailable', false],
    ['authorized party', { claims: { azp: 'other' } }, 'unavailable', false],
    ['expired', { claims: { exp: 1000 } }, 'unavailable', false],
    ['nonce', { claims: { nonce: 'other' } }, 'unavailable', false]
  ]) {
    await t.test(name, async child => {
      const env = environment();
      const flow = await start(env, '//outside.example/');
      const logs = [];
      child.mock.method(console, 'warn', (...args) => logs.push(args));
      const calls = mockProvider(child, env, flow, options);
      const response = await callback({ request: flow.request, env });
      assert.equal(response.headers.get('location'), '/ja/?consultation=return');
      const req = makeRequest('/api/consultation/session', cookieFrom(response, '__Host-pb_consult_session='));
      const current = await getConsultationSession(req, env);
      assert.equal(current.state, state);
      assert.equal(current.subject, undefined);
      assert.match(current.sessionTag, /^[A-Za-z0-9_-]{43}$/);
      const status = await (await session({ request: req, env })).json();
      assert.equal(status.canReconnect === true, state === 'unavailable');
      if (options.status) {
        const logoutRequest = makeRequest('/api/consultation/logout', req.headers.get('cookie'), {
          method: 'POST', headers: { Origin: origin }
        });
        assert.equal((await logout({ request: logoutRequest, env })).status, 200);
        assert.equal((await getConsultationSession(req, env)).state, 'login_required');
        assert.equal((await login({ request: makeRequest('/api/consultation/login'), env })).status, 303);
      }
      assert.equal(calls.includes('/api/v1/blockchain/verified'), canCheckDocument);
      assert.ok(!JSON.stringify(logs).includes(coreId));
      assert.ok(!JSON.stringify(logs).includes(env.COREPASS_API_KEY));
      assert.ok(!JSON.stringify(logs).includes('private fixture'));
      if (options.status) assert.deepEqual(logs[0][1], { stage: 'document_status', reason: 'http_error', status: 503 });
      if (options.oauthError) assert.deepEqual(logs[0][1], { stage: 'token_exchange', reason: options.oauthError, status: 401 });
      if (Array.isArray(options.claims?.aud) && options.claims.aud.length > 1) {
        assert.equal(logs[0][1].stage, 'identity_token');
        assert.equal(logs[0][1].reason, 'multiple_audiences');
      } else if (!canCheckDocument && (options.claims?.iss || options.claims?.aud)) {
        assert.equal(logs[0][1].claim, options.claims.iss ? 'iss' : 'aud');
      }
      env.CONSULTATION_DB.sqlite.exec('UPDATE consultation_sessions SET expires_at = 0');
      assert.deepEqual(await getConsultationSession(req, env), { state: 'login_required' });
    });
  }
});

test('a missing session table fails closed and reports the migration issue without logging the cookie', async t => {
  const env = environment();
  const logs = [];
  t.mock.method(console, 'warn', (...parts) => logs.push(parts));
  env.CONSULTATION_DB.sqlite.exec('DROP TABLE consultation_sessions');
  const token = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const request = makeRequest('/api/consultation/session', '__Host-pb_consult_session=' + token);
  assert.deepEqual(await (await session({ request, env })).json(), { state: 'unavailable' });
  assert.equal(logs[0][1].stage, 'session_read');
  assert.equal(logs[0][1].reason, 'no such table');
  assert.ok(!JSON.stringify(logs).includes(token));
});

test('callback requires the browser-bound state and an interruption keeps the original session', async t => {
  const env = environment();
  const flow = await start(env);
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  for (const request of [
    new Request(flow.request.url),
    makeRequest('/api/consultation/callback?state=wrong&code=sample', flow.cookie)
  ]) assert.equal((await callback({ request, env })).status, 400);
  const existingToken = 's'.repeat(43);
  const tokenHash = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(existingToken))));
  env.CONSULTATION_DB.sqlite.prepare('INSERT INTO consultation_sessions VALUES (?, ?, ?, ?)')
    .run(tokenHash, 'ready', 'a'.repeat(43), Math.floor(Date.now() / 1000) + 600);
  const existingCookie = '__Host-pb_consult_session=' + existingToken;
  const cancelled = makeRequest('/api/consultation/callback?error=access_denied&state=' + flow.url.searchParams.get('state'),
    flow.cookie + '; ' + existingCookie);
  const response = await callback({ request: cancelled, env });
  assert.equal(response.headers.get('location'), '/en/?consultation=interrupted#consultation');
  assert.equal(cookieFrom(response, '__Host-pb_consult_session='), undefined);
  const previous = makeRequest('/api/consultation/session', existingCookie);
  assert.equal((await getConsultationSession(previous, env)).state, 'ready');
  const replay = await callback({ request: flow.request, env });
  assert.equal(replay.status, 400);
  assert.deepEqual(await replay.json(), { state: 'login_required' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('service failures offer browser recovery and keep unavailable for JSON clients', async () => {
  const env = { ...environment(), CONSULTATION_DB: undefined };
  const browser = await callback({ request: makeRequest('/api/consultation/callback', '', { headers: browserHeaders }), env });
  assert.equal(browser.status, 503);
  assert.match(browser.headers.get('content-type'), /^text\/html\b/);
  assert.match(await browser.text(), /CorePassのログインを完了できませんでした/);
  const json = await callback({ request: makeRequest('/api/consultation/callback'), env });
  assert.equal(json.status, 503);
  assert.deepEqual(await json.json(), { state: 'unavailable' });
});

test('browser recovery offers localized home links after a lost or expired login', async t => {
  const env = environment();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const flow = await start(env, '/de/sample-reports');
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  const path = '/api/consultation/callback?state=' + flow.url.searchParams.get('state')
    + '&code=callback-code-canary&returnTo=' + encodeURIComponent('https://outside.example/untrusted');
  const inputs = [
    { cookie: '', language: 'fr-CA,de-DE;q=0.9,en-US;q=0.5', expected: 'de' },
    { cookie: flow.cookie, language: 'de;q=0.2,en-GB;q=0.8', expected: 'en', elapsed: 601_000 },
    { cookie: '', language: 'fr,ja;q=0', expected: 'ja' }
  ];

  for (const { cookie, language, expected, elapsed } of inputs) {
    if (elapsed) t.mock.timers.tick(elapsed);
    const request = makeRequest(path, cookie, { headers: {
      ...browserHeaders, 'Accept-Language': language, Referer: 'https://outside.example/referrer'
    } });
    const response = await callback({ request, env });
    assert.equal(response.status, 400);
    assert.match(response.headers.get('content-type'), /^text\/html\b/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('location'), null);
    assert.deepEqual(response.headers.getSetCookie(), []);
    const body = await response.text();
    assert.ok(body.includes(`<html lang="${expected}">`));
    assert.match(body, /AI相談.*CorePassでログイン/);
    assert.match(body, /Ask AI.*Sign in with CorePass/);
    assert.match(body, /KI fragen.*Mit CorePass anmelden/);
    assert.deepEqual([...body.matchAll(/href="([^"]+)"/g)].map(match => match[1]).sort(),
      ['#de', '#en', '#ja', '/de', '/en', '/ja']);
    assert.doesNotMatch(body, /callback-code-canary|outside\.example/);
    assert.ok(!body.includes(flow.url.searchParams.get('state')));
  }

  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(env.CONSULTATION_DB.sqlite.prepare('SELECT COUNT(*) AS count FROM consultation_sessions').get().count, 0);
  assert.equal(env.CONSULTATION_DB.sqlite.prepare('SELECT COUNT(*) AS count FROM consultation_used_logins').get().count, 0);
});

test('non-navigation and JSON clients keep the callback error contract', async () => {
  const env = environment();
  for (const headers of [
    {},
    { Accept: '*/*' },
    { Accept: 'application/json,text/html;q=0.5' },
    { ...browserHeaders, Accept: 'text/html;q=0,*/*;q=0.8' },
    { Accept: 'text/html', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }
  ]) {
    const response = await callback({ request: makeRequest('/api/consultation/callback', '', { headers }), env });
    assert.equal(response.status, 400);
    assert.match(response.headers.get('content-type'), /^application\/json\b/);
    assert.deepEqual(await response.json(), { state: 'login_required' });
  }
});
