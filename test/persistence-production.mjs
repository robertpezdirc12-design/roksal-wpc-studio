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
const oldPostgresUrl = process.env.POSTGRES_URL;
const oldPostgresPrismaUrl = process.env.POSTGRES_PRISMA_URL;
const oldPostgresNonPoolingUrl = process.env.POSTGRES_URL_NON_POOLING;
const oldKvUrl = process.env.KV_REST_API_URL;
const oldKvToken = process.env.KV_REST_API_TOKEN;
const oldFetch = global.fetch;
const oldAllowEphemeral = process.env.ALLOW_EPHEMERAL_SHARES;
const oldAccessSecret = process.env.ACCESS_SECRET;
try {
  process.env.NODE_ENV = 'production';
  process.env.VERCEL_ENV = 'production';
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.POSTGRES_URL_NON_POOLING;
  // Even if the legacy KV fallback exists, production business records must require PostgreSQL.
  process.env.KV_REST_API_URL = 'https://kv.example.invalid';
  process.env.KV_REST_API_TOKEN = 'test-kv-token';
  global.fetch = async () => ({ ok: true, json: async () => [{ result: 1 }, { result: 1 }] });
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
  assert.equal(quoteRes.statusCode, 503, 'share.save: ALLOW_EPHEMERAL_SHARES and KV must not bypass PostgreSQL requirement');
  assert.equal(quoteRes.body.ok, false, 'share.save: no false success');

  const officeActions = [
    ['workorder.save', { workorder: { id: 'DN-PG-TEST', installer: 'Marko' } }],
    ['order.save', { order: { id: 'NR-PG-TEST', number: 'NR-PG-TEST' } }],
    ['project.upsert', { project: { id: 'PG-TEST', name: 'Test', state: {} } }],
  ];
  for (const [index, [action, payload]] of officeActions.entries()) {
    const res = response();
    await handler({
      method: 'POST',
      headers: { origin: 'http://localhost:8000', authorization: `Bearer ${officeToken}`, 'x-forwarded-for': `198.51.100.${230 + index}` },
      body: { action, ...payload },
    }, res);
    assert.equal(res.statusCode, 503, `${action}: production must fail closed without PostgreSQL even when KV is configured`);
    assert.equal(res.body.ok, false, `${action}: must not claim local/memory save as success`);
  }
  console.log('PRODUCTION PERSISTENCE: inquiries, quotes, projects, orders, and work orders fail closed without central PostgreSQL—even with KV configured.');
} finally {
  for (const [key, value] of Object.entries({ NODE_ENV: oldNodeEnv, VERCEL_ENV: oldVercelEnv, DATABASE_URL: oldDb, POSTGRES_URL: oldPostgresUrl, POSTGRES_PRISMA_URL: oldPostgresPrismaUrl, POSTGRES_URL_NON_POOLING: oldPostgresNonPoolingUrl, KV_REST_API_URL: oldKvUrl, KV_REST_API_TOKEN: oldKvToken, ALLOW_EPHEMERAL_SHARES: oldAllowEphemeral, ACCESS_SECRET: oldAccessSecret })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  if (oldFetch === undefined) delete global.fetch; else global.fetch = oldFetch;
}
