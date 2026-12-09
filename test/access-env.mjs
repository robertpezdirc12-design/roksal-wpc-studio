// Regression coverage for the Vercel environment variable names visible in the existing project settings.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const access = require('../api/access.js');

function response() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    getHeader(name) { return this.headers[name.toLowerCase()]; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}
const envKeys = ['NODE_ENV', 'VERCEL_ENV', 'ACCESS_SECRET', 'TAJNA_DOSTOPA', 'OFFICE_PASSWORD', 'GESLO_PISARNICE', 'INSTALLER_PINS', 'GOOGLE_OFFICE_EMAILS', 'GOOGLE_INSTALLER_EMAILS', 'KV_REST_API_URL', 'KV_REST_API_TOKEN'];
const oldFetch = globalThis.fetch;
const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
try {
  process.env.NODE_ENV = 'production';
  process.env.VERCEL_ENV = 'production';
  delete process.env.ACCESS_SECRET;
  process.env.OFFICE_PASSWORD = 'legacy-value-that-must-not-override-explicit-localized-setting';
  process.env.TAJNA_DOSTOPA = 'test-only-session-secret-not-production';
  process.env.KV_REST_API_URL = 'https://kv.test.invalid';
  process.env.KV_REST_API_TOKEN = 'test-only-kv-token';
  globalThis.fetch = async (_url, options = {}) => {
    const commands = JSON.parse(options.body || '[]');
    return { ok: true, json: async () => commands.map(([op]) => ({ result: op === 'INCR' ? 1 : 1 })) };
  };
  const password = 'unit-test-office-password';
  const salt = '00112233445566778899aabbccddeeff';
  const hash = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64).toString('hex');
  process.env.GESLO_PISARNICE = `scrypt$${salt}$${hash}`;

  const ok = response();
  await access({ method: 'POST', headers: { origin: 'http://localhost:8000', 'x-forwarded-for': '198.51.100.231' }, body: { action: 'login.office', password } }, ok);
  assert.equal(ok.statusCode, 200, 'GESLO_PISARNICE scrypt setting should authorize valid office login');
  assert.equal(ok.body.session.role, 'pisarna');
  assert.ok(access.verifyPortalToken(ok.body.token), 'TAJNA_DOSTOPA should sign a verifiable session token');

  const sameOriginFetch = response();
  await access({ method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'x-forwarded-for': '198.51.100.233' }, body: { action: 'login.office', password } }, sameOriginFetch);
  assert.equal(sameOriginFetch.statusCode, 200, 'browser same-origin POST without Origin may be accepted via Sec-Fetch-Site');

  const originlessScript = response();
  await access({ method: 'POST', headers: { 'x-forwarded-for': '198.51.100.234' }, body: { action: 'login.office', password } }, originlessScript);
  assert.equal(originlessScript.statusCode, 403, 'originless POST without browser same-origin metadata must remain rejected');

  const bad = response();
  await access({ method: 'POST', headers: { origin: 'http://localhost:8000', 'x-forwarded-for': '198.51.100.232' }, body: { action: 'login.office', password: 'wrong-password' } }, bad);
  assert.equal(bad.statusCode, 401, 'invalid password must remain rejected');
  console.log('ACCESS ENV: localized Vercel office password and session secret aliases verified.');
} finally {
  globalThis.fetch = oldFetch;
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
