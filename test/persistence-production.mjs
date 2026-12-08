// Produkcija ne sme potrditi poslovnih zapisov brez trajne hrambe.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const handler = require('../api/store.js');
const { signPortalToken } = require('../api/access.js');

function response() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}

const oldNodeEnv = process.env.NODE_ENV;
const oldVercelEnv = process.env.VERCEL_ENV;
const oldDb = process.env.DATABASE_URL;
const oldKvUrl = process.env.KV_REST_API_URL;
const oldKvToken = process.env.KV_REST_API_TOKEN;
const oldAllowEphemeral = process.env.ALLOW_EPHEMERAL_SHARES;
const oldAccessSecret = process.env.ACCESS_SECRET;
try {
  process.env.NODE_ENV = 'production';
  process.env.VERCEL_ENV = 'production';
  delete process.env.DATABASE_URL;
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  process.env.ALLOW_EPHEMERAL_SHARES = '1';
  process.env.ACCESS_SECRET = 'test-only-production-secret';

  for (const action of ['inquiry.submit', 'contractor.register']) {
    const res = response();
    await handler({
      method: 'POST',
      headers: { origin: 'http://localhost:8000', 'x-forwarded-for': `198.51.100.${action === 'inquiry.submit' ? '221' : '222'}` },
      body: { action },
    }, res);
    assert.equal(res.statusCode, 503, `${action}: production request without durable storage must fail closed`);
    assert.equal(res.body.ok, false, `${action}: response must not claim success`);
  }

  const officeToken = signPortalToken({ role: 'pisarna', exp: Date.now() + 60_000 });
  const quoteRes = response();
  await handler({
    method: 'POST',
    headers: { origin: 'http://localhost:8000', authorization: `Bearer ${officeToken}`, 'x-forwarded-for': '198.51.100.223' },
    body: { action: 'share.save', shareId: 'TEST-SHARE', snapshot: { project: { name: 'Test' } } },
  }, quoteRes);
  assert.equal(quoteRes.statusCode, 503, 'share.save: ALLOW_EPHEMERAL_SHARES must not bypass durable storage requirement');
  assert.equal(quoteRes.body.ok, false, 'share.save: no false success');
  console.log('PRODUCTION PERSISTENCE: inquiry, contractor, and quote submissions fail closed without durable storage.');
} finally {
  for (const [key, value] of Object.entries({ NODE_ENV: oldNodeEnv, VERCEL_ENV: oldVercelEnv, DATABASE_URL: oldDb, KV_REST_API_URL: oldKvUrl, KV_REST_API_TOKEN: oldKvToken, ALLOW_EPHEMERAL_SHARES: oldAllowEphemeral, ACCESS_SECRET: oldAccessSecret })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
