import { base64url, createRemoteJWKSet, customFetch, EncryptJWT, jwtDecrypt, jwtVerify } from 'jose';
import { prepareConsultationLoginMonth } from './consultation-budget.js';

const provider = 'https://auth.corepass.net';
const callbackPath = '/api/consultation/callback';
const flowCookie = '__Host-pb_consult_flow';
const sessionCookie = '__Host-pb_consult_session';
const flowSeconds = 600;
const sessionSeconds = 1800;
const shortSessionSeconds = 300;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const utf8 = new TextEncoder();
const documentFields = ['IDCARD', 'PASSPORT', 'RESIDENCE_PERMIT', 'DRIVER_LICENSE']
  .flatMap(document => ['DOCUMENT_NUMBER', 'NAME', 'NAME_EN', 'DOB'].map(field => document + '_' + field));
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
const jwksUrl = provider + '/.well-known/jwks.json';
const keys = createRemoteJWKSet(new URL(jwksUrl), {
  [customFetch]: (url, options) => providerFetch('jwks', url, options)
});
let discovery;

function now() { return Math.floor(Date.now() / 1000); }
function randomToken() { return base64url.encode(crypto.getRandomValues(new Uint8Array(32))); }
async function hash(value) {
  return base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value))));
}

function configured(request, env) {
  const url = new URL(request.url);
  const method = env.COREPASS_TOKEN_AUTH_METHOD ?? 'client_secret_basic';
  const credentialsReady = method === 'none'
    ? !env.COREPASS_CLIENT_SECRET
    : method === 'client_secret_basic' && typeof env.COREPASS_CLIENT_SECRET === 'string'
      && env.COREPASS_CLIENT_SECRET.trim().length > 0;
  return url.protocol === 'https:' && url.origin === env.CONSULTATION_ORIGIN
    && !!env.CONSULTATION_DB && tokenPattern.test(env.CONSULTATION_AUTH_SECRET ?? '')
    && credentialsReady && [env.COREPASS_CLIENT_ID, env.COREPASS_AUDIENCE, env.COREPASS_API_KEY]
      .every(value => typeof value === 'string' && value.trim().length > 0);
}

function cookie(request, name) {
  const values = (request.headers.get('cookie') ?? '').split(';').map(v => v.trim())
    .filter(v => v.startsWith(name + '='));
  return values.length === 1 ? values[0].slice(name.length + 1) : '';
}

function setCookie(response, name, value, seconds) {
  response.headers.append('Set-Cookie', name + '=' + value + '; Max-Age=' + seconds
    + '; Path=/; HttpOnly; Secure; SameSite=Lax');
}

function safePath(input, origin) {
  if (!input || input.length > 1024 || !input.startsWith('/') || input.startsWith('//') || /[\\\s]/.test(input)) return '/ja/';
  const url = new URL(input, origin);
  if (url.origin !== origin || url.pathname.startsWith('//')) return '/ja/';
  return url.pathname + url.hash;
}

function consultationReturn(input, origin, interrupted = false) {
  const url = new URL(safePath(input, origin), origin);
  url.searchParams.set('consultation', interrupted ? 'interrupted' : 'return');
  return url.pathname + url.search + url.hash;
}

export function authResponse(state, status = 200, details = {}) {
  return Response.json({ state, ...details }, { status, headers });
}

function redirect(location) {
  return new Response(null, { status: 303, headers: { ...headers, Location: location } });
}

class AuthFailure extends Error {
  constructor(stage, reason, status) {
    super(stage);
    this.stage = stage;
    this.reason = reason;
    this.status = status;
  }
}

const diagnosticTypes = new Set(['Error', 'TypeError', 'SyntaxError', 'DataError', 'OperationError',
  'AbortError', 'TimeoutError', 'DataCloneError', 'NetworkError']);
const claimNames = new Set(['iss', 'sub', 'aud', 'azp', 'exp', 'iat', 'nbf', 'nonce']);
const oauthErrors = new Set(['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client',
  'unsupported_grant_type', 'invalid_scope', 'server_error', 'temporarily_unavailable']);

// Only allowlisted fields reach diagnostics. Provider bodies, URLs and tokens stay out of logs.
function diagnostic(stage, error) {
  if (error instanceof AuthFailure) {
    console.warn('consultation_auth', { stage: error.stage, reason: error.reason, status: error.status });
    return;
  }
  const details = { stage, reason: 'unexpected' };
  if (typeof error?.code === 'string' && /^ERR_(JOSE|JWT|JWS|JWKS|JWE)_[A-Z_]+$/.test(error.code)) {
    details.reason = error.code;
    if (claimNames.has(error.claim)) details.claim = error.claim;
  } else if (stage.startsWith('session_')) {
    const messages = [error?.message, error?.cause?.message];
    for (const marker of ['no such table', 'SQLITE_CONSTRAINT', 'SQLITE_BUSY', 'SQLITE_FULL', 'D1_ERROR']) {
      if (messages.some(message => typeof message === 'string' && message.includes(marker))) {
        details.reason = marker;
        break;
      }
    }
  }
  if (diagnosticTypes.has(error?.name)) details.type = error.name;
  if (diagnosticTypes.has(error?.cause?.name)) details.causeType = error.cause.name;
  console.warn('consultation_auth', details);
}

async function providerFetch(stage, url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: 'manual', signal: options?.signal ?? AbortSignal.timeout(8000) });
  } catch (error) {
    throw new AuthFailure(stage, ['AbortError', 'TimeoutError'].includes(error?.name) ? 'timeout' : 'connection');
  }
  if (!response.ok) {
    let reason = 'http_error';
    if (stage === 'token_exchange') {
      const body = await response.json().catch(() => null);
      if (oauthErrors.has(body?.error)) reason = body.error;
    }
    throw new AuthFailure(stage, reason, response.status);
  }
  return response;
}

async function providerJson(stage, url, options) {
  const response = await providerFetch(stage, url, options);
  try {
    return await response.json();
  } catch {
    throw new AuthFailure(stage, 'invalid_json', response.status);
  }
}

async function trustedIssuer() {
  if (discovery && discovery.expires > now()) return discovery.issuer;
  const meta = await providerJson('discovery', provider + '/.well-known/openid-configuration');
  if (meta?.issuer !== provider || meta.jwks_uri !== jwksUrl ||
      meta.authorization_endpoint !== provider + '/oauth2/auth' || meta.token_endpoint !== provider + '/oauth2/token') {
    throw new AuthFailure('discovery', 'unexpected_metadata');
  }
  discovery = { issuer: meta.issuer, expires: now() + 300 };
  return meta.issuer;
}

export async function beginLogin({ request, env }) {
  if (!configured(request, env)) return authResponse('unavailable', 503);
  try {
    const { origin, searchParams } = new URL(request.url);
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    const returnTo = safePath(searchParams.get('returnTo'), origin);
    const flow = await new EncryptJWT({ state, nonce, verifier, returnTo })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setAudience(origin + callbackPath).setIssuedAt().setExpirationTime(now() + flowSeconds)
      .encrypt(base64url.decode(env.CONSULTATION_AUTH_SECRET));
    const params = new URLSearchParams({
      response_type: 'code', client_id: env.COREPASS_CLIENT_ID, redirect_uri: origin + callbackPath,
      scope: 'openid', audience: env.COREPASS_AUDIENCE, prompt: 'consent', state, nonce,
      code_challenge: await hash(verifier), code_challenge_method: 'S256'
    });
    const response = redirect(provider + '/oauth2/auth?' + params);
    setCookie(response, flowCookie, flow, flowSeconds);
    return response;
  } catch (error) {
    diagnostic('login', error);
    return authResponse('unavailable', 503);
  }
}

async function readFlow(request, env) {
  const encrypted = cookie(request, flowCookie);
  if (!encrypted || encrypted.length > 4096) return null;
  try {
    const { payload } = await jwtDecrypt(encrypted, base64url.decode(env.CONSULTATION_AUTH_SECRET), {
      keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
      audience: env.CONSULTATION_ORIGIN + callbackPath, requiredClaims: ['exp', 'iat']
    });
    const states = new URL(request.url).searchParams.getAll('state');
    return states.length === 1 && states[0] === payload.state ? payload : null;
  } catch {
    return null;
  }
}

async function consumeFlow(env, flow) {
  const db = env.CONSULTATION_DB;
  const [, , inserted] = await db.batch([
    db.prepare('DELETE FROM consultation_used_logins WHERE expires_at <= ?').bind(now()),
    db.prepare('DELETE FROM consultation_sessions WHERE expires_at <= ?').bind(now()),
    db.prepare('INSERT OR IGNORE INTO consultation_used_logins (state_hash, expires_at) VALUES (?, ?)')
      .bind(await hash(flow.state), flow.exp)
  ]);
  return inserted.meta.changes === 1;
}

async function authenticate(env, code, flow) {
  const issuer = await trustedIssuer();
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: env.CONSULTATION_ORIGIN + callbackPath,
    code_verifier: flow.verifier
  });
  const tokenHeaders = {};
  if (env.COREPASS_TOKEN_AUTH_METHOD === 'none') {
    body.set('client_id', env.COREPASS_CLIENT_ID);
  } else {
    const credentials = encodeCredential(env.COREPASS_CLIENT_ID) + ':' + encodeCredential(env.COREPASS_CLIENT_SECRET);
    tokenHeaders.Authorization = 'Basic ' + btoa(credentials);
  }
  const tokens = await providerJson('token_exchange', provider + '/oauth2/token', {
    method: 'POST', headers: tokenHeaders, body
  });
  if (typeof tokens?.id_token !== 'string') throw new AuthFailure('identity_token', 'missing_token');
  const { payload } = await jwtVerify(tokens.id_token, keys, {
    algorithms: ['RS256'], issuer, audience: env.COREPASS_CLIENT_ID,
    requiredClaims: ['sub', 'iat', 'exp', 'nonce']
  });
  // jwtVerify checks client ID membership. This site trusts a single recipient.
  if (Array.isArray(payload.aud) && payload.aud.length !== 1) {
    throw new AuthFailure('identity_token', 'multiple_audiences');
  }
  if (payload.azp !== undefined && payload.azp !== env.COREPASS_CLIENT_ID) {
    throw new AuthFailure('identity_token', 'authorized_party');
  }
  if (!Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
      payload.iat < flow.iat - 60 || payload.iat > now() + 60 || payload.exp <= payload.iat) {
    throw new AuthFailure('identity_token', 'issuance_time');
  }
  if (payload.nonce !== flow.nonce) throw new AuthFailure('identity_token', 'nonce');
  if (typeof payload.sub !== 'string' || !/^coreid:[0-9a-fA-F]{44}$/.test(payload.sub) || payload.ext?.business) {
    throw new AuthFailure('identity_token', 'personal_subject');
  }
  return { coreId: payload.sub.slice(7).toLowerCase(), expires: payload.exp };
}

function encodeCredential(value) {
  return new URLSearchParams([['v', value]]).toString().slice(2);
}

async function isDocumentVerified(coreId, env) {
  const url = new URL('/api/v1/blockchain/verified', provider);
  url.searchParams.set('user', coreId);
  for (const field of documentFields) url.searchParams.append('items', field);
  const result = await providerJson('document_status', url, { headers: { Authorization: env.COREPASS_API_KEY } });
  const verified = result?.data?.verifiedItems ?? [];
  const unverified = result?.data?.unVerifiedItems ?? [];
  if (result?.success !== true || !Array.isArray(verified) || !Array.isArray(unverified) ||
      !documentFields.every(field => verified.includes(field) !== unverified.includes(field))) {
    throw new AuthFailure('document_status', 'incomplete_field_status');
  }
  return documentFields.some(field => verified.includes(field));
}

async function pseudonym(coreId, env) {
  const key = await crypto.subtle.importKey('raw', base64url.decode(env.CONSULTATION_AUTH_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const data = utf8.encode('consultation-quota-v1:' + coreId);
  return base64url.encode(new Uint8Array(await crypto.subtle.sign('HMAC', key, data)));
}

async function sessionHash(request) {
  const token = cookie(request, sessionCookie);
  return tokenPattern.test(token) ? hash(token) : null;
}

async function createSession(request, env, result, returnTo) {
  const db = env.CONSULTATION_DB;
  const token = randomToken();
  const expiry = Math.min(result.expires, now() + (result.state === 'ready' ? sessionSeconds : shortSessionSeconds));
  if (expiry <= now()) throw new AuthFailure('session_create', 'expired');
  const replacement = db.prepare('INSERT INTO consultation_sessions (token_hash, state, subject, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await hash(token), result.state, result.subject ?? null, expiry);
  const previous = await sessionHash(request);
  const statements = previous
    ? [db.prepare('DELETE FROM consultation_sessions WHERE token_hash = ?').bind(previous), replacement]
    : [replacement];
  if (result.state === 'ready') {
    const month = await prepareConsultationLoginMonth(env, result.subject, result.coreId);
    if (env.CONSULTATION_BUDGET_DB) {
      // D1 batches cannot span databases. Record verified identity before
      // replacing a working session. Repeating this upsert preserves all usage.
      await month.run();
    } else {
      statements.push(month);
    }
  }
  await db.batch(statements);
  const response = redirect(consultationReturn(returnTo, env.CONSULTATION_ORIGIN));
  setCookie(response, sessionCookie, token, expiry - now());
  setCookie(response, flowCookie, '', 0);
  return response;
}

export async function finishLogin({ request, env }) {
  if (!configured(request, env)) return authResponse('unavailable', 503);
  const flow = await readFlow(request, env);
  if (!flow) return authResponse('login_required', 400);
  try {
    if (!await consumeFlow(env, flow)) return authResponse('login_required', 400);
    const params = new URL(request.url).searchParams;
    if (params.getAll('error').length === 1 && params.get('error') === 'access_denied' && !params.has('code')) {
      const response = redirect(consultationReturn(flow.returnTo, env.CONSULTATION_ORIGIN, true));
      setCookie(response, flowCookie, '', 0);
      return response;
    }
    let result;
    try {
      if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code')) {
        const reason = oauthErrors.has(params.get('error')) ? params.get('error') : 'invalid_authorization_response';
        throw new AuthFailure('authorization', reason);
      }
      const { coreId, expires } = await authenticate(env, params.get('code'), flow);
      result = await isDocumentVerified(coreId, env)
        ? { state: 'ready', subject: await pseudonym(coreId, env), coreId, expires }
        : { state: 'verification_required', expires };
    } catch (error) {
      diagnostic('identity_token', error);
      result = { state: 'unavailable', expires: now() + shortSessionSeconds };
    }
    return await createSession(request, env, result, flow.returnTo);
  } catch (error) {
    diagnostic('session_write', error);
    return authResponse('unavailable', 503);
  }
}

export async function getConsultationSession(request, env) {
  if (!configured(request, env)) return { state: 'unavailable' };
  try {
    const tokenHash = await sessionHash(request);
    if (!tokenHash) return { state: 'login_required' };
    const row = await env.CONSULTATION_DB.prepare(
      'SELECT state, subject, expires_at FROM consultation_sessions WHERE token_hash = ? AND expires_at > ?'
    ).bind(tokenHash, now()).first();
    if (!row) return { state: 'login_required' };
    // A per-login generation marker. It cannot authenticate requests or link separate logins.
    const details = { sessionTag: await hash('consultation-ui-generation-v1:' + tokenHash), sessionExpiresAt: row.expires_at };
    if (row.state === 'ready' && typeof row.subject === 'string' && tokenPattern.test(row.subject)) {
      return { state: 'ready', subject: row.subject, ...details };
    }
    return { state: row.state === 'verification_required' ? 'verification_required' : 'unavailable', ...details };
  } catch (error) {
    diagnostic('session_read', error);
    return { state: 'unavailable' };
  }
}

export async function logout({ request, env }) {
  if (!configured(request, env)) return authResponse('unavailable', 503);
  if (request.headers.get('Origin') !== env.CONSULTATION_ORIGIN) return authResponse('login_required', 403);
  try {
    const tokenHash = await sessionHash(request);
    if (tokenHash) await env.CONSULTATION_DB.prepare('DELETE FROM consultation_sessions WHERE token_hash = ?')
      .bind(tokenHash).run();
    const response = authResponse('login_required');
    setCookie(response, sessionCookie, '', 0);
    setCookie(response, flowCookie, '', 0);
    return response;
  } catch (error) {
    diagnostic('session_logout', error);
    return authResponse('unavailable', 503);
  }
}
