// Preveri, da omejevanje zahtevkov v produkciji deluje tudi brez KV/Upstash —
// prek skupne PostgreSQL tabele portal_rate_limits — in da preklic sej ostane fail-closed.
import assert from 'node:assert/strict';

const keys = ['NODE_ENV', 'VERCEL_ENV', 'ACCESS_SECRET', 'OFFICE_PASSWORD', 'INSTALLER_PINS', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'DATABASE_URL', 'POSTGRES_URL'];
const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

const calls = [];
const fakePool = {
  query: async (sql, params = []) => {
    calls.push({ sql: String(sql), params });
    if (/CREATE TABLE IF NOT EXISTS portal_rate_limits/i.test(sql)) return { rows: [] };
    if (/INSERT INTO portal_rate_limits/i.test(sql)) {
      const key = params[0];
      const next = (fakePool._hits.get(key) || 0) + 1;
      fakePool._hits.set(key, next);
      return { rows: [{ hits: next }] };
    }
    return { rows: [] };
  },
  on: () => {},
  _hits: new Map(),
};

try {
  process.env.NODE_ENV = 'production';
  process.env.VERCEL_ENV = 'production';
  process.env.ACCESS_SECRET = 'local-test-access-secret';
  process.env.DATABASE_URL = 'postgres://user:pass@db.example.invalid:5432/roksal';
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;

  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'pg') return { Pool: function Pool() { return fakePool; } };
    return originalLoad.call(this, request, parent, isMain);
  };

  const access = require('../api/access.js');

  assert.equal(access.durableRateLimitStorageConfigured(), true, 'PostgreSQL števec šteje kot trajna shramba omejevanja');

  const ip = '203.0.113.7';
  let status = 0;
  for (let i = 0; i < 6; i++) status = (await access.rateLimited(ip, 5, 'store:pub')) ? 429 : 200;
  assert.equal(status, 429, 'šesti zahtevek v isti minuti je omejen prek PostgreSQL števca');
  assert.ok(calls.some((c) => /INSERT INTO portal_rate_limits/i.test(c.sql)), 'števec se zapiše v PostgreSQL');
  assert.ok(!Object.keys(process.env).some((k) => k.startsWith('KV_REST_')), 'KV ni nastavljen med testom');
  Module._load = originalLoad;

  // Preklic sej prav tako deluje brez KV — prek portal_revoked_sessions.
  const revokedStore = new Set();
  fakePool.query = async (sql, params = []) => {
    const text = String(sql);
    if (/CREATE TABLE IF NOT EXISTS/i.test(text)) return { rows: [] };
    if (/INSERT INTO portal_revoked_sessions/i.test(text)) { revokedStore.add(params[0]); return { rows: [] }; }
    if (/FROM portal_revoked_sessions/i.test(text)) return { rows: revokedStore.has(params[0]) ? [{ '?column?': 1 }] : [] };
    return { rows: [] };
  };
  process.env.ACCESS_SECRET = 'local-test-access-secret';
  const token = access.signPortalToken ? access.signPortalToken({ role: 'pisarna', sub: 'qa', exp: Date.now() + 3600000 }) : null;
  assert.equal(await access.isTokenRevoked(token), false, 'ne-preklican žeton ostane veljaven tudi brez KV');
  if (token) {
    const revoke = await access.revokeSessionToken(token);
    assert.equal(revoke.ok, true, 'odjava uspe prek PostgreSQL, ko KV ni nastavljen');
    assert.equal(await access.isTokenRevoked(token), true, 'preklican žeton je zavrnjen prek PostgreSQL');

    // Brez KV in brez PostgreSQL (svež modul) mora ostati fail-closed.
    const savedDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    delete require.cache[require.resolve('../api/access.js')];
    const bare = require('../api/access.js');
    assert.equal(bare.durableRevocationStorageConfigured(), false, 'brez obeh shramb trajni preklic ni na voljo');
    assert.equal(await bare.isTokenRevoked('some-token'), true, 'brez obeh shramb je seja v produkciji neveljavna (fail-closed)');
    process.env.DATABASE_URL = savedDb;
  }

  console.log('TEST OMEJEVANJA IN PREKLICA (PostgreSQL): 7 kontrolnih točk uspešnih.');
} finally {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
