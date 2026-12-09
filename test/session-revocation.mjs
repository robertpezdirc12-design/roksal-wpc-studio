// KV-backed session revocation regression: copied bearer tokens stop authorizing after logout.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const access = require('../api/access.js');

function response() {
  return {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    getHeader(name) { return this.headers[name.toLowerCase()]; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}

const keys = ['NODE_ENV', 'VERCEL_ENV', 'ACCESS_SECRET', 'OFFICE_PASSWORD', 'INSTALLER_PINS', 'KV_REST_API_URL', 'KV_REST_API_TOKEN'];
const prevEnv = Object.fromEntries(keys.map(k => [k, process.env[k]]));
const originalFetch = globalThis.fetch;
const kv = new Map();
const counters = new Map();
try {
  process.env.NODE_ENV = 'production';
  process.env.VERCEL_ENV = 'production';
  process.env.ACCESS_SECRET = 'local-test-session-secret-only';
  process.env.OFFICE_PASSWORD = 'test-office-password';
  process.env.INSTALLER_PINS = '1111:QA Monter';
  process.env.KV_REST_API_URL = 'https://kv.test.invalid';
  process.env.KV_REST_API_TOKEN = 'local-test-kv-token';
  globalThis.fetch = async (_url, options = {}) => {
    const commands = JSON.parse(options.body || '[]');
    const result = commands.map(([op, key, value]) => {
      if (op === 'INCR') {
        const next = (counters.get(key) || 0) + 1;
        counters.set(key, next);
        return { result: next };
      }
      if (op === 'EXPIRE') return { result: 1 };
      if (op === 'SET') { kv.set(key, value); return { result: 'OK' }; }
      if (op === 'GET') return { result: kv.get(key) ?? null };
      return { error: `unsupported test command ${op}` };
    });
    return { ok: true, json: async () => result };
  };

  const loginRes = response();
  await access({ method: 'POST', headers: { origin: 'http://localhost:8000', 'x-forwarded-for': '198.51.100.91' }, body: { action: 'login.office', password: 'test-office-password' } }, loginRes);
  assert.equal(loginRes.statusCode, 200, 'test office login succeeds');
  const token = loginRes.body.token;
  assert.ok(token, 'login returns a bearer token');
  let installerRateStatus = 0;
  for (let i = 0; i < 9; i++) {
    const attempt = response();
    await access({ method: 'POST', headers: { origin: 'http://localhost:8000', 'x-forwarded-for': '198.51.100.94' }, body: { action: 'login.installer', pin: '9999' } }, attempt);
    installerRateStatus = attempt.statusCode;
  }
  assert.equal(installerRateStatus, 429, 'shared KV rate limit blocks repeated invalid installer PIN attempts');
  const before = await access.getSessionFromReq({ headers: { authorization: `Bearer ${token}` } });
  assert.equal(before?.role, 'pisarna', 'token authorizes before logout');

  const logoutRes = response();
  await access({ method: 'POST', headers: { origin: 'http://localhost:8000', authorization: `Bearer ${token}`, 'x-forwarded-for': '198.51.100.91' }, body: { action: 'logout' } }, logoutRes);
  assert.equal(logoutRes.statusCode, 200, 'logout confirms durable revocation');
  assert.equal(logoutRes.body.durable, true, 'revocation persisted in shared KV');
  const setCookies = logoutRes.headers['set-cookie'] || [];
  assert.ok(setCookies.some(cookie => String(cookie).includes('roksal_portal_sess=') && String(cookie).includes('Max-Age=0')), 'logout clears session cookie');

  const after = await access.getSessionFromReq({ headers: { authorization: `Bearer ${token}` } });
  assert.equal(after, null, 'copied bearer token no longer authorizes after logout');
  const verifyRes = response();
  await access({ method: 'POST', headers: { origin: 'http://localhost:8000', 'x-forwarded-for': '198.51.100.92' }, body: { action: 'verify', token } }, verifyRes);
  assert.equal(verifyRes.statusCode, 401, 'verify rejects revoked token');

  const tokenWithoutDurableKv = access.signPortalToken({ role: 'pisarna', exp: Date.now() + 60_000 });
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  assert.equal(await access.getSessionFromReq({ headers: { authorization: `Bearer ${tokenWithoutDurableKv}` } }), null,
    'production refuses sessions when shared revocation storage is not configured');
  assert.equal(await access.rateLimited('198.51.100.95', 8, 'test:missing-kv'), true,
    'production refuses requests when durable shared rate-limit storage is missing');
  console.log('SESSION SECURITY: shared KV logout revokes copied tokens; production fails closed without shared revocation/rate-limit storage.');
} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(prevEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
