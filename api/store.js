// Vercel funkcija: avtenticirana strežniška hramba projektov, povpraševanj, delovnih nalogov in podpisanih ponudb.
// Varnostni model (P0):
//   - Obvezen veljaven Origin na vseh POST klicih (zavrne gole curl/CSRF klice s 403).
//   - Stroga RBAC avtorizacija prek HMAC HttpOnly seje / Bearer žetona (api/access.js):
//       * pisarna: inquiry.list, inquiry.status, workorder.save, share.save, share.paid, project.upsert, project.list
//       * pisarna | monter: workorder.list (monter vidi izključno svoje dodeljene naloge, 100 % brez cen)
//       * stranka (Google seja): customer.my_items (izključno lastni e-naslov)
//       * capability žetoni: inquiry.submit, GET/POST nalog (obstoječ neuganljiv DN-...), GET/POST share (obstoječ sh-... ali HMAC podpis)
//   - Produkcija: izključno centralni PostgreSQL za poslovne zapise; brez KV/pomnilniškega potrjevanja.
//     Lokalna IndexedDB je odjemalski predpomnilnik in lahko čaka na sinhronizacijo, ni vir resnice.
const crypto = require('crypto');
const {
  getSessionFromReq,
  isProdEnv,
  requestOriginAllowed,
  rateLimited,
  durableRateLimitStorageConfigured,
  signDetachedHmac,
  verifyDetachedHmac,
} = require('./access.js');


function normalizeIban(value = '') {
  const iban = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^SI\d{17}$/.test(iban)) return '';
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1 ? iban : '';
}

function isShareInactive(sh) {
  if (!sh || typeof sh !== 'object') return false;
  if (sh.revoked === true) return true;
  if (sh.expiresAt) {
    const expMs = Date.parse(sh.expiresAt);
    if (Number.isFinite(expMs) && expMs < Date.now()) return true;
  }
  return false;
}

const _shares = new Map();
const _quoteDrafts = new Map();
const _inquiries = new Map();
const _workorders = new Map();
const _orders = new Map();

const FINANCIAL_KEYS = new Set([
  'cena', 'total', 'net', 'ddv', 'offer', 'araba', 'arabaCfg', 'arabaEur', 'arabaPct',
  'price', 'stripeUrl', 'iban', 'sov', 'quoteFlow', 'priceDelta',
  'discount', 'popust', 'margin', 'marza', 'unitPrice',
]);

function stripFinancials(val) {
  if (Array.isArray(val)) return val.map(stripFinancials);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (FINANCIAL_KEYS.has(k)) continue;
      out[k] = stripFinancials(v);
    }
    return out;
  }
  return val;
}

// ---- Singleton Postgres Pool (namesto new Client() na vsak zahtevek) ----
let _pgPool = null;
let _pgPoolUrl = '';
let _pgPoolInitError = null;
let _pgSchemaEnsured = false;
let _pgSchemaPromise = null;

function safeErrCode(err) {
  const raw = (err && (err.code || (Array.isArray(err.errors) && err.errors[0] && err.errors[0].code))) || '';
  const cleaned = String(raw).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40);
  if (cleaned) return cleaned;
  const name = err && err.name ? String(err.name).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) : '';
  return (name === 'AbortError' || name === 'TimeoutError') ? name : '';
}

function getDatabaseUrl() {
  return String(process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || '').trim();
}

function getDbPool() {
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    _pgPool = null;
    _pgPoolUrl = '';
    _pgSchemaEnsured = false;
    _pgSchemaPromise = null;
    _pgPoolInitError = { reason: 'env_missing', code: 'ENV_MISSING' };
    return null;
  }
  if (_pgPool && _pgPoolUrl === connectionString) return _pgPool;
  if (_pgPool && _pgPoolUrl !== connectionString) {
    try { _pgPool.end?.().catch(() => {}); } catch { /* tiho */ }
    _pgPool = null;
    _pgSchemaEnsured = false;
    _pgSchemaPromise = null;
  }
  let Pool = null;
  try {
    ({ Pool } = require('pg'));
  } catch (err) {
    _pgPoolInitError = { reason: 'pg_module_missing', code: safeErrCode(err) || 'PG_MODULE_MISSING' };
    return null;
  }
  let ssl = undefined;
  try {
    const parsed = new URL(connectionString);
    const sslMode = String(parsed.searchParams.get('sslmode') || '').toLowerCase();
    const hasCustomSslParams = !!(
      parsed.searchParams.get('sslrootcert')
      || parsed.searchParams.get('sslcert')
      || parsed.searchParams.get('sslkey')
      || parsed.searchParams.get('ssl')
      || sslMode === 'no-verify'
      || sslMode === 'disable'
    );
    if (/^(localhost|127\.0\.0\.1)$/.test(parsed.hostname)) {
      if (!hasCustomSslParams) ssl = false;
    } else if (process.env.PG_TLS_INSECURE === '1') {
      ssl = { rejectUnauthorized: false };
    } else if (!hasCustomSslParams) {
      ssl = true;
    }
  } catch (err) {
    _pgPoolInitError = { reason: 'db_url_invalid', code: safeErrCode(err) || 'DB_URL_INVALID' };
    return null;
  }
  try {
    _pgPool = new Pool({
      connectionString,
      ...(ssl !== undefined ? { ssl } : {}),
      max: 3,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 4000,
    });
    if (typeof _pgPool.on === 'function') _pgPool.on('error', () => {});
    _pgPoolUrl = connectionString;
    _pgPoolInitError = null;
    return _pgPool;
  } catch (err) {
    _pgPoolInitError = { reason: 'db_pool_init_failed', code: safeErrCode(err) || 'DB_POOL_INIT_FAILED' };
    return null;
  }
}

async function ensurePortalSchema(pool) {
  if (_pgSchemaEnsured || !pool) return;
  if (!_pgSchemaPromise) {
    _pgSchemaPromise = (async () => {
      const check = await pool.query(
        `SELECT to_regclass('organizations') AS org,
                to_regclass('portal_records') AS pr,
                to_regclass('projects') AS pj,
                to_regclass('audit_log') AS al,
                to_regclass('portal_migrations') AS pm`
      );
      const row = check?.rows?.[0];
      if (!row || !row.org || !row.pr || !row.pj || !row.al || !row.pm) {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS organizations (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          INSERT INTO organizations (id, name) VALUES ('default', 'Roksal d.o.o.') ON CONFLICT (id) DO NOTHING;
          CREATE TABLE IF NOT EXISTS portal_records (
            key TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            owner_ref TEXT NOT NULL DEFAULT '',
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS portal_records_kind_idx ON portal_records(kind, updated_at DESC);
          CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            number TEXT NOT NULL DEFAULT '',
            state_json JSONB NOT NULL,
            schema_ver INTEGER NOT NULL DEFAULT 2,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted BOOLEAN NOT NULL DEFAULT false
          );
          CREATE INDEX IF NOT EXISTS projects_org_idx ON projects(org_id, updated_at DESC);
          CREATE TABLE IF NOT EXISTS audit_log (
            id BIGSERIAL PRIMARY KEY,
            org_id TEXT,
            user_id TEXT,
            action TEXT NOT NULL,
            object TEXT NOT NULL DEFAULT '',
            detail JSONB,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS audit_org_idx ON audit_log(org_id, created_at DESC);
          CREATE TABLE IF NOT EXISTS portal_migrations (
            name TEXT PRIMARY KEY,
            completed_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
        `);
      }
      _pgSchemaEnsured = true;
    })().catch((err) => {
      _pgSchemaPromise = null;
      throw err;
    });
  }
  return _pgSchemaPromise;
}

async function notifyNewInquiry(record) {
  if (!record || typeof fetch !== 'function') return;
  const tasks = [];
  let notificationFailures = 0;
  let officeNotified = false;
  let customerNotified = false;
  const webhookUrl = String(process.env.INQUIRY_WEBHOOK_URL || '').trim();
  if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
    tasks.push(fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'inquiry.created', inquiry: { ...record, sitePhotoDataUrl: record.hasSitePhoto ? '[attached]' : '' } }),
      signal: AbortSignal.timeout(2500),
    }).then((r) => { if (!r.ok) notificationFailures += 1; else officeNotified = true; }).catch(() => { notificationFailures += 1; }));
  }
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    const toEmail = String(process.env.NOTIFY_EMAIL || 'info@roksal.com').trim();
    const fromEmail = String(process.env.NOTIFY_FROM_EMAIL || 'Roksal WoodCore <onboarding@resend.dev>').trim();
    const baseUrl = String(process.env.PUBLIC_BASE_URL || 'https://roksal-wpc-studio.vercel.app').replace(/\/+$/, '');
    const trackUrl = `${baseUrl}/ponudba/${encodeURIComponent(record.id)}`;
    const constructionLines = (rec) => {
      const list = Array.isArray(rec.constructions) && rec.constructions.length
        ? rec.constructions
        : [{ categoryLabel: rec.categoryLabel, shape: rec.shape, lengthMm: rec.lengthMm, widthOrHeightMm: rec.widthOrHeightMm, sideBMm: rec.sideBMm, sideCMm: rec.sideCMm, profileId: rec.profileId, wpcColor: rec.wpcColor, surface: rec.surface }];
      return list.map((c, i) => {
        const prefix = list.length > 1 ? `Konstrukcija ${i + 1}/${list.length}: ` : 'Konstrukcija: ';
        const sides = c.sideBMm ? ` (B: ${c.sideBMm} mm${c.sideCMm ? `, C: ${c.sideCMm} mm` : ''})` : '';
        return `  ${prefix}${c.categoryLabel || c.category} (${c.shape}-oblika) · ${c.lengthMm} × ${c.widthOrHeightMm} mm${sides} · ${c.profileId} / ${c.wpcColor}${c.surface ? ' / ' + c.surface : ''}`;
      });
    };
    const lines = [
      `Novo povpraševanje ${record.id} (${record.categoryLabel})`,
      `Stranka: ${record.customerName} · Tel: ${record.phone}${record.email ? ' · E-pošta: ' + record.email : ''}`,
      `Kraj: ${record.location || 'ni naveden'}`,
      ...constructionLines(record),
      `Profil: ${record.profileId} · Barva: ${record.wpcColor}${record.surface ? ` · Površina: ${record.surface}` : ''}`,
      `Dostava: ${record.delivery === 'pickup' ? 'Osebni prevzem v salonu Kranj' : 'Dostava po Sloveniji (cena po naslovu in teži)'}`,
      `Vzorec po pošti: ${record.wantSample ? ('DA – ' + (record.sampleAddress || 'naslov ob klicu')) : 'NE'}`,
      `Montaža ekipe Roksal: ${record.wantMontage ? 'DA' : 'Samo material'}`,
      `Soglasje ZVOP-2/GDPR: DA (${record.consentAt || record.createdAt})`,
      record.note ? `Opomba: ${record.note}` : '',
    ].filter(Boolean).join('\n');
    tasks.push(fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: fromEmail, to: [toEmail], subject: `[WoodCore] Novo povpraševanje ${record.id} – ${record.customerName}`, text: lines }),
      signal: AbortSignal.timeout(2500),
    }).then((r) => { if (!r.ok) notificationFailures += 1; else officeNotified = true; }).catch(() => { notificationFailures += 1; }));

    // Samodejno potrdilo stranki po e-pošti s kodo POV-... in obljubljenim rokom 1–2 delovna dneva
    if (record.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(record.email)) {
      const custText = [
        `Pozdravljeni, ${record.customerName}!`,
        '',
        `Prejeli smo vaše povpraševanje za WoodCore® konstrukcijo pod številko ${record.id}.`,
        'Naš svetovalec v razstavnem salonu Roksal Kranj bo izračunal optimalno kombinacijo palic in vam v 1–2 delovnih dneh poslal osebno ponudbo.',
        '',
        `Povzetek vašega izrisa:`,
        `• Številka povpraševanja: ${record.id}`,
        ...(Array.isArray(record.constructions) && record.constructions.length > 1
          ? record.constructions.map((c, i) => {
            const sides = c.sideBMm ? ` (stranica B: ${c.sideBMm} mm${c.sideCMm ? `, stranica C: ${c.sideCMm} mm` : ''})` : '';
            return `• Konstrukcija ${i + 1}: ${c.categoryLabel || c.category} (${c.shape}-oblika) – ${c.lengthMm} × ${c.widthOrHeightMm} mm${sides}`;
          })
          : [
            `• Konstrukcija: ${record.categoryLabel} (${record.shape}-oblika)`,
            `• Mere: ${record.lengthMm} × ${record.widthOrHeightMm} mm${record.sideBMm ? ` (stranica B: ${record.sideBMm} mm${record.sideCMm ? `, stranica C: ${record.sideCMm} mm` : ''})` : ''}`,
          ]),
        `• Odtenek WoodCore®: ${record.wpcColor}`,
        record.wantSample ? `• Brezplačen vzorec barve: naročen za pošiljanje iz salona Kranj` : '',
        '',
        `Status obdelave lahko kadarkoli spremljate tukaj:`,
        trackUrl,
        '',
        'Za vsa vprašanja smo vam z veseljem na voljo:',
        'ROKSAL, trgovina in posredništvo, d.o.o. · Razstavni salon Savska loka 21, 4000 Kranj',
        'Terase: 064 123 020 · Ograje in fasade: 064 123 030 · info@roksal.com',
      ].filter((x) => x !== null).join('\n');
      tasks.push(fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromEmail,
          to: [record.email],
          reply_to: toEmail,
          subject: `Potrdilo povpraševanja ${record.id} – Roksal WoodCore® (ponudba v 1–2 dneh)`,
          text: custText,
        }),
        signal: AbortSignal.timeout(2500),
      }).then((r) => { if (!r.ok) notificationFailures += 1; else customerNotified = true; }).catch(() => { notificationFailures += 1; }));
    }
  }
  if (tasks.length) await Promise.allSettled(tasks);
  return { configured: tasks.length > 0, delivered: tasks.length > 0 && notificationFailures === 0, failed: notificationFailures, officeNotified, customerNotified };
}

// ---- Vercel KV / Upstash REST pomočniki ----
function hasKv() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN && typeof fetch === 'function');
}

async function kvPipeline(cmds) {
  const kvUrl = String(process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
  const kvToken = String(process.env.KV_REST_API_TOKEN || '');
  const r = await fetch(`${kvUrl}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kvToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
    signal: AbortSignal.timeout(2500),
  });
  if (!r.ok) throw new Error('kv_http_' + r.status);
  return r.json();
}

// Enkratni uvoz stare produkcijske KV evidence v PostgreSQL. Po uspehu se zapisi
// berejo izključno iz PostgreSQL; ob napaki se migracija ponovi pri naslednjem klicu.
async function migrateLegacyKvKind(pool, kind) {
  if (!isProdEnv() || !pool || !hasKv()) return;
  const migrationName = `kv-to-postgres:${kind}:v1`;
  const done = await pool.query('SELECT 1 FROM portal_migrations WHERE name = $1 LIMIT 1', [migrationName]);
  if (done.rows.length) return;
  try {
    const pageSize = 500;
    let start = 0;
    while (true) {
      const index = await kvPipeline([['ZREVRANGE', `roksal:idx:${kind}`, start, start + pageSize - 1]]);
      const keys = index?.[0]?.result;
      if (!Array.isArray(keys) || !keys.length) break;
      for (let offset = 0; offset < keys.length; offset += 50) {
        const page = keys.slice(offset, offset + 50);
        const records = await kvPipeline(page.map((key) => ['GET', `roksal:rec:${key}`]));
        for (let i = 0; i < page.length; i++) {
          const raw = records?.[i]?.result;
          if (!raw) continue; // KV TTL may have expired before migration.
          const payload = JSON.parse(raw);
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('legacy_record_invalid');
          const recordKey = String(page[i]).slice(0, 200);
          const ownerRef = String(payload.verifiedEmail || payload.email || payload.installer || payload.project?.clientEmail || '').trim().toLowerCase().slice(0, 160);
          await pool.query(
            `INSERT INTO portal_records (key, kind, owner_ref, payload, updated_at)
             VALUES ($1, $2, $3, $4, now()) ON CONFLICT (key) DO NOTHING`,
            [recordKey, kind, ownerRef, JSON.stringify(payload)]
          );
        }
      }
      start += keys.length;
      if (keys.length < pageSize) break;
    }
    await pool.query('INSERT INTO portal_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [migrationName]);
  } catch (error) {
    throw durableStorageError(error);
  }
}

async function importLegacyKvRecord(pool, kind, id) {
  if (!isProdEnv() || !pool || !hasKv()) return null;
  const key = `${kind}_${id}`;
  try {
    const result = await kvPipeline([['GET', `roksal:rec:${key}`]]);
    const raw = result?.[0]?.result;
    if (!raw) return null;
    const payload = JSON.parse(raw);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('legacy_record_invalid');
    const ownerRef = String(payload.verifiedEmail || payload.email || payload.installer || payload.project?.clientEmail || '').trim().toLowerCase().slice(0, 160);
    await pool.query(
      `INSERT INTO portal_records (key, kind, owner_ref, payload, updated_at)
       VALUES ($1, $2, $3, $4, now()) ON CONFLICT (key) DO NOTHING`,
      [key, kind, ownerRef, JSON.stringify(payload)]
    );
    const stored = await pool.query('SELECT payload FROM portal_records WHERE key = $1', [key]);
    if (!stored.rows.length) return null;
    return typeof stored.rows[0].payload === 'string' ? JSON.parse(stored.rows[0].payload) : stored.rows[0].payload;
  } catch (error) {
    throw durableStorageError(error);
  }
}

// ---- portal_records: PostgreSQL v produkciji; KV/pomnilnik samo v neprodukcijskem okolju ----
function describeStorageError(cause = null) {
  if (!cause && _pgPoolInitError) {
    const { reason, code } = _pgPoolInitError;
    if (reason === 'env_missing') {
      return {
        reason,
        code,
        error: 'Manjka okoljska spremenljivka baze (DATABASE_URL / POSTGRES_URL) v Vercelu. Lastnik mora v Vercel → Settings → Environment Variables nastaviti ali znova povezati Neon PostgreSQL in ponovno objaviti.',
      };
    }
    if (reason === 'pg_module_missing') {
      return {
        reason,
        code,
        error: `Strežniški gonilnik PostgreSQL (pg) ni naložen (koda ${code}). Preverite namestitev odvisnosti in ponovno objavite.`,
      };
    }
    if (reason === 'db_url_invalid') {
      return {
        reason,
        code,
        error: `Povezovalni niz DATABASE_URL / POSTGRES_URL ni veljaven URL (koda ${code}). Preverite nastavitev v Vercelu.`,
      };
    }
    return {
      reason: reason || 'db_pool_init_failed',
      code: code || 'DB_POOL_INIT_FAILED',
      error: `Inicializacija povezave do PostgreSQL ni uspela (koda ${code || 'DB_POOL_INIT_FAILED'}). Preverite DATABASE_URL v Vercelu.`,
    };
  }
  const code = safeErrCode(cause);
  if (code === '28P01' || code === '28000') {
    return { reason: 'db_auth_failed', code, error: `Baza je zavrnila prijavo (koda ${code}). Preverite geslo in uporabnika DATABASE_URL v Vercelu / Neonu.` };
  }
  if (code === '3D000') {
    return { reason: 'db_not_found', code, error: 'Ciljna baza podatkov ne obstaja (koda 3D000). Preverite ime baze v DATABASE_URL.' };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { reason: 'db_dns_failed', code, error: `Gostitelja baze ni mogoče razrešiti prek DNS (koda ${code}). Preverite, da Neon projekt obstaja in da povezava DATABASE_URL velja.` };
  }
  if (['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID'].includes(code)) {
    return { reason: 'db_tls_failed', code, error: `Preverjanje TLS/SSL certifikata baze ni uspelo (koda ${code}). Preverite SSL nastavitve DATABASE_URL.` };
  }
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', '57P03', '57P01', '08000', '08001', '08003', '08006'].includes(code)) {
    return { reason: 'db_unreachable', code, error: `Centralna baza PostgreSQL ni dosegljiva (koda ${code}). Preverite v Neonu, ali je baza zagnana in ali povezava DATABASE_URL velja.` };
  }
  if (code === '53300' || code === '53400') {
    return { reason: 'db_too_many_connections', code, error: `Baza ima trenutno preveč odprtih povezav (koda ${code}). Poskusite znova čez trenutek.` };
  }
  if (['53000', '53100', '53200', 'XX000'].includes(code)) {
    return { reason: 'db_resource_error', code, error: `Baza je vrnila napako stanja ali kvote (koda ${code}). Preverite Neon nadzorno ploščo (kvota / zagon).` };
  }
  if (code === '42501') {
    return { reason: 'db_permission_denied', code, error: 'Uporabnik baze nima dovoljenj za branje ali ustvarjanje tabel (koda 42501). Preverite pravice v Neon / PostgreSQL.' };
  }
  if (code === '42P01' || code === '42703') {
    return { reason: 'db_schema_error', code, error: `Shema baze ni usklajena (manjka tabela ali stolpec, koda ${code}). Preverite docs/postgres-schema.sql.` };
  }
  if (code === '23505' || code === '40P01' || code === '40001') {
    return { reason: 'db_concurrency_error', code, error: `Sočasna inicializacija ali zapis v bazi ni uspel (koda ${code}). Poskusite znova.` };
  }
  if (code === 'AbortError' || code === 'TimeoutError') {
    return { reason: 'db_timeout', code, error: `Povezava do baze je presegla časovno omejitev (${code}). Poskusite znova.` };
  }
  return {
    reason: 'db_unavailable',
    code: code || 'DB_UNAVAILABLE',
    error: `Centralna hramba PostgreSQL ni dosegljiva (${code ? `koda ${code}` : 'neznana koda napake'}). Preverite stanje Neon baze in DATABASE_URL v Vercelu ter poskusite znova.`,
  };
}

function durableStorageError(cause = null) {
  const error = new Error('Centralna PostgreSQL hramba ni nastavljena ali dosegljiva.');
  error.code = 'DURABLE_STORAGE_UNAVAILABLE';
  if (cause) error.cause = cause;
  return error;
}

async function savePortalRecord(kind, id, payload, ownerRef = '') {
  const key = `${kind}_${id}`;
  const pool = getDbPool();
  if (isProdEnv() && !pool) throw durableStorageError();
  if (pool) {
    try {
      await ensurePortalSchema(pool);
      await pool.query(
        `INSERT INTO portal_records (key, kind, owner_ref, payload, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (key) DO UPDATE SET owner_ref = $3, payload = $4, updated_at = now()`,
        [key, kind, String(ownerRef || '').toLowerCase().slice(0, 160), JSON.stringify(payload)]
      );
      return 'postgres';
    } catch (error) {
      if (isProdEnv()) throw durableStorageError(error);
      throw error;
    }
  }
  if (hasKv()) {
    try {
      const ttl = 180 * 86400;
      await kvPipeline([
        ['SET', `roksal:rec:${key}`, JSON.stringify(payload), 'EX', ttl],
        ['ZADD', `roksal:idx:${kind}`, Date.now(), key],
      ]);
      return 'kv';
    } catch (e) {
      // Produkcija nikoli ne sme potrditi zapisa, ki je ostal samo v pomnilniku procesa.
      if (isProdEnv()) throw new Error('durable_storage_write_failed');
    }
  }
  if (isProdEnv()) throw new Error('durable_storage_not_configured');
  return 'edge-ephemeral';
}

async function loadPortalRecord(kind, id, memMap) {
  const pool = getDbPool();
  if (isProdEnv() && !pool) throw durableStorageError();
  if (!isProdEnv() && memMap && memMap.has(id)) return memMap.get(id);
  const key = `${kind}_${id}`;
  if (pool) {
    try {
      await ensurePortalSchema(pool);
      const rs = await pool.query('SELECT payload FROM portal_records WHERE key = $1', [key]);
      if (rs.rows.length) {
        const val = typeof rs.rows[0].payload === 'string' ? JSON.parse(rs.rows[0].payload) : rs.rows[0].payload;
        if (memMap) memMap.set(id, val);
        return val;
      }
      const legacy = await importLegacyKvRecord(pool, kind, id);
      if (legacy && memMap) memMap.set(id, legacy);
      return legacy;
    } catch (error) {
      if (isProdEnv()) throw durableStorageError(error);
      throw error;
    }
  }
  if (hasKv()) {
    try {
      const j = await kvPipeline([['GET', `roksal:rec:${key}`]]);
      const raw = j?.[0]?.result;
      if (raw) {
        const val = JSON.parse(raw);
        if (memMap) memMap.set(id, val);
        return val;
      }
    } catch (e) { /* tiho */ }
  }
  return null;
}

async function listPortalRecords(kind, memMap, limit = 100) {
  const pool = getDbPool();
  if (isProdEnv() && !pool) throw durableStorageError();
  if (pool) {
    try {
      await ensurePortalSchema(pool);
      await migrateLegacyKvKind(pool, kind);
      const rs = await pool.query(
        'SELECT payload FROM portal_records WHERE kind = $1 ORDER BY updated_at DESC LIMIT $2',
        [kind, limit]
      );
      return rs.rows.map((r) => (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload));
    } catch (error) {
      if (isProdEnv()) throw durableStorageError(error);
      throw error;
    }
  }
  if (hasKv()) {
    try {
      const idxRes = await kvPipeline([['ZREVRANGE', `roksal:idx:${kind}`, 0, limit - 1]]);
      const keys = idxRes?.[0]?.result;
      if (Array.isArray(keys) && keys.length) {
        const getRes = await kvPipeline(keys.map((k) => ['GET', `roksal:rec:${k}`]));
        return getRes.map((x) => (x && x.result ? JSON.parse(x.result) : null)).filter(Boolean);
      }
    } catch (e) { /* padec na spomin */ }
  }
  return [...memMap.values()].reverse().slice(0, limit);
}

function requireRole(res, sess, allowedRoles) {
  if (!sess || !sess.role) {
    res.status(401).json({ ok: false, error: 'Za ta dostop je obvezna prijava v portal.' });
    return false;
  }
  if (!allowedRoles.includes(sess.role)) {
    res.status(403).json({ ok: false, error: 'Vaša vloga nima dovoljenja za to dejanje.' });
    return false;
  }
  return true;
}

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin;
  const isGetOrOpt = req.method === 'GET' || req.method === 'OPTIONS';
  if (!requestOriginAllowed(req, { allowEmpty: isGetOrOpt })) {
    return res.status(403).json({ error: 'nedovoljen izvor' });
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (isProdEnv() && !durableRateLimitStorageConfigured()) {
    return res.status(503).json({
      ok: false,
      reason: 'env_missing',
      code: 'ENV_MISSING',
      error: 'Manjka okoljska spremenljivka trajne hrambe v Vercelu (DATABASE_URL / POSTGRES_URL ali KV_REST_API_URL + KV_REST_API_TOKEN). Lastnik mora nastaviti povezavo v Vercel → Settings → Environment Variables in ponovno objaviti.',
    });
  }

  const callerSess = await getSessionFromReq(req);
  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'anon');
  const maxPerMin = callerSess ? Number(process.env.STORE_AUTH_RATE_MAX || 300) : Number(process.env.STORE_PUB_RATE_MAX || 75);
  const bucket = callerSess ? 'store:auth' : 'store:pub';
  if (await rateLimited(ip, maxPerMin, bucket)) {
    return res.status(429).json({ error: 'Preveč zahtevkov – poskusite čez minuto.' });
  }

  // ---- GET: deljiva povezava (?share=id), delovni nalog (?nalog=id) ali stanje hrambe (samo Pisarna) ----
  if (req.method === 'GET') {
    const shareQueryId = req.query && req.query.share ? String(req.query.share).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
    if (shareQueryId) {
      try {
        const sh = await loadPortalRecord('share', shareQueryId, _shares);
        if (!sh) return res.status(404).json({ ok: false, error: 'Ponudba v strežniški hrambi ni najdena.' });
        if (isShareInactive(sh) && (!callerSess || callerSess.role !== 'pisarna')) {
          return res.status(410).json({ ok: false, revoked: !!sh.revoked, expired: !sh.revoked, error: 'Ponudba je potekla ali je bila preklicana v Pisarni.' });
        }
        return res.status(200).json({ ok: true, share: sh });
      } catch (e) {
        return res.status(500).json({ error: 'Napaka pri branju ponudbe.' });
      }
    }

    const nalogQueryId = req.query && req.query.nalog ? String(req.query.nalog).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
    if (nalogQueryId) {
      try {
        const wo = await loadPortalRecord('workorder', nalogQueryId, _workorders);
        if (!wo) return res.status(404).json({ ok: false, error: 'Delovni nalog ni najden.' });
        const isAssignedInstaller = callerSess?.role === 'monter'
          && String(callerSess.name || '').trim().toLowerCase() === String(wo.installer || '').trim().toLowerCase();
        const isOffice = callerSess?.role === 'pisarna';
        if (isOffice || isAssignedInstaller) {
          return res.status(200).json({ ok: true, workorder: stripFinancials(wo) });
        }
        // The unguessable order code remains a limited capability for code-only field access;
        // never disclose customer identity/contact/location, project snapshots, or signed records here.
        const limited = stripFinancials(wo);
        for (const key of ['customer', 'customerName', 'customerEmail', 'clientEmail', 'email', 'phone', 'location', 'address', 'projectState', 'sourceInquiryId', 'note']) delete limited[key];
        limited.projectName = 'Delovni nalog';
        if (limited.handover) {
          limited.handover = {
            status: limited.handover.sigData ? 'podpisan' : 'brez podpisa',
            completedAt: limited.handover.completedAt || '',
          };
        }
        return res.status(200).json({ ok: true, workorder: limited });
      } catch (e) {
        return res.status(500).json({ error: 'Napaka pri branju delovnega naloga.' });
      }
    }

    if (!requireRole(res, callerSess, ['pisarna'])) return;
    const pool = getDbPool();
    if (!pool && isProdEnv()) {
      const diag = describeStorageError(null);
      return res.status(503).json({
        ok: false,
        configured: diag.reason !== 'env_missing',
        mode: 'unavailable',
        reason: diag.reason,
        code: diag.code,
        error: diag.error,
        message: diag.error,
        schema: 'docs/postgres-schema.sql',
      });
    }
    if (!pool && !hasKv()) {
      return res.status(501).json({ configured: false, reason: 'env_missing', message: 'Strežniška hramba ni nastavljena.', schema: 'docs/postgres-schema.sql' });
    }
    if (pool) {
      try {
        await ensurePortalSchema(pool);
        const orgId = String((req.query && req.query.orgId) || 'default').slice(0, 64);
        const r = await pool.query('SELECT count(*)::int AS n FROM projects WHERE deleted = false AND org_id = $1', [orgId]).catch(() => ({ rows: [{ n: 0 }] }));
        return res.status(200).json({ configured: true, mode: 'postgres', projects: r.rows[0].n, ok: true });
      } catch (e) {
        const diag = describeStorageError(e);
        console.error('[store:get:db]', diag.code || 'db_err');
        return res.status(503).json({ ok: false, configured: true, mode: 'unavailable', reason: diag.reason, code: diag.code, error: diag.error });
      }
    }
    return res.status(200).json({ configured: true, mode: 'kv', ok: true });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'GET ali POST' });

  const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (rawBody.length > 2000000) return res.status(413).json({ error: 'telo zahteve preveliko' });

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (e) {
    return res.status(400).json({ error: 'neveljaven JSON' });
  }
  const action = String(body.action || 'project.upsert');

  try {
    // ---- 1. Osebni projekti preverjene stranke (Google OAuth HttpOnly seja) ----
    if (action === 'customer.my_items') {
      const verifiedEmail = callerSess && callerSess.email ? String(callerSess.email).trim().toLowerCase() : '';
      if (!verifiedEmail) {
        return res.status(401).json({ ok: false, error: 'Prijavite se z Googlom za pregled svojih projektov.' });
      }
      const allInq = await listPortalRecords('inquiry', _inquiries, 120);
      const allSh = await listPortalRecords('share', _shares, 120);
      const myInquiries = allInq
        .filter((inq) => String(inq.verifiedEmail || inq.email || '').trim().toLowerCase() === verifiedEmail);
      const myQuotes = allSh
        .filter((sh) => {
          const sigEmail = String(sh?.quoteFlow?.signature?.verifiedEmail || '').trim().toLowerCase();
          const projEmail = String(sh?.project?.clientEmail || '').trim().toLowerCase();
          return sigEmail === verifiedEmail || projEmail === verifiedEmail;
        })
        .map((sh) => ({
          shareId: sh.shareId,
          projectName: sh?.project?.name || 'Ponudba Roksal WoodCore®',
          status: sh?.quoteFlow?.status || 'sent',
          signedAt: sh?.quoteFlow?.signedAt || null,
          paidAt: sh?.quoteFlow?.paidAt || null,
          updatedAt: sh.updatedAt || null,
        }));
      return res.status(200).json({ ok: true, email: verifiedEmail, inquiries: myInquiries, quotes: myQuotes });
    }

    // ---- 2. Povpraševanja strank (Stranka -> Pisarna) ----
    const sanitizeSitePhoto = (raw) => {
      const s = String(raw || '').trim();
      if (!s || s.length > 160000) return '';
      return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '';
    };
    const maskInitials = (fullName) => {
      const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return 'N.';
      return parts.slice(0, 3).map((p) => (p[0] ? p[0].toUpperCase() + '.' : '')).join(' ');
    };
    const syncLinkedInquiry = async (rawInqId, patch = {}) => {
      const id = String(rawInqId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      if (!id) return null;
      const cur = await loadPortalRecord('inquiry', id, _inquiries);
      if (!cur) return null;
      Object.assign(cur, patch, { updatedAt: new Date().toISOString() });
      _inquiries.set(id, cur);
      await savePortalRecord('inquiry', id, cur, cur.email);
      return cur;
    };

    // Združeni konfigurator: eno povpraševanje lahko vsebuje več konstrukcij
    // (npr. terasa + ograja). Vsako normaliziramo enako strogo kot glavno.
    const INQ_CATEGORIES = {
      deck: 'Terasa WoodCore®',
      'fence-horiz': 'Prečna ograja',
      'fence-vert': 'Pokončna ograja',
      carport: 'Zapiranje nadstreška / stena',
      soffit: 'WPC napušč / strop',
      facade: 'Prezračevana fasada',
      partition: 'Pregradna stena (notranja/zunanja)',
      stairs: 'Zunanje stopnice WoodCore®',
    };
    const INQ_FENCE_CATS = new Set(['fence-horiz', 'fence-vert', 'carport', 'partition']);
    const normalizeConstruction = (raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const cat = String(raw.category || '').trim().slice(0, 32);
      if (!INQ_CATEGORIES[cat]) return null;
      const shape = ['I', 'L', 'U'].includes(String(raw.shape || 'I').toUpperCase())
        ? String(raw.shape || 'I').toUpperCase() : 'I';
      const len = Number(raw.lengthMm);
      const dim2 = Number(raw.widthOrHeightMm);
      const fenceLike = INQ_FENCE_CATS.has(cat);
      const useShape = fenceLike ? shape : 'I';
      const sideB = useShape === 'L' || useShape === 'U' ? Number(raw.sideBMm) : 0;
      const sideC = useShape === 'U' ? Number(raw.sideCMm) : 0;
      if (
        !Number.isFinite(len) || len < 300 || len > 100000 ||
        !Number.isFinite(dim2) || dim2 < 300 || dim2 > 50000 ||
        ((useShape === 'L' || useShape === 'U') && (!Number.isFinite(sideB) || sideB < 300 || sideB > 100000)) ||
        (useShape === 'U' && (!Number.isFinite(sideC) || sideC < 300 || sideC > 100000))
      ) return null;
      const hasGate = fenceLike ? !!raw.hasGate : false;
      return {
        category: cat,
        categoryLabel: String(raw.categoryLabel || INQ_CATEGORIES[cat]).slice(0, 80),
        profileId: String(raw.profileId || 'wc-klasik-4000').slice(0, 64),
        wpcColor: String(raw.wpcColor || 'amazon-wood').slice(0, 40),
        surface: cat === 'deck' ? String(raw.surface || '').slice(0, 40) : '',
        shape: useShape,
        lengthMm: Math.round(len),
        sideBMm: useShape === 'L' || useShape === 'U' ? Math.round(sideB) : 0,
        sideCMm: useShape === 'U' ? Math.round(sideC) : 0,
        widthOrHeightMm: Math.round(dim2),
        hasGate,
        gateWidthMm: hasGate ? Math.max(600, Math.min(4000, Number(raw.gateWidthMm) || 1000)) : 0,
        gateType: raw.gateType === 'drive' ? 'drive' : 'walk',
        gateHinge: raw.gateHinge === 'right' ? 'right' : 'left',
        postSpacingMm: fenceLike ? Math.max(1200, Math.min(2400, Math.round(+raw.postSpacingMm || 1800))) : 0,
        existingPosts: fenceLike ? !!raw.existingPosts : false,
        mountType: String(raw.mountType || 'concrete').slice(0, 32),
        postType: String(raw.postType || 'alu-antracit').slice(0, 40),
        terrain: String(raw.terrain || 'flat').slice(0, 16),
      };
    };

    if (action === 'inquiry.submit') {
      // Povpraševanja vsebujejo osebne podatke in so poslovni zapisi: produkcija jih ne sme
      // potrditi, če ni trajnega backend-a (ali če je backend nedosegljiv).
      if (isProdEnv() && !getDbPool()) {
        const diag = describeStorageError(null);
        return res.status(503).json({
          ok: false,
          reason: diag.reason,
          code: diag.code,
          error: `Oddaja povpraševanja ni uspela: ${diag.error}`,
        });
      }
      const nowIso = new Date().toISOString();
      const inqIn = body.inquiry && typeof body.inquiry === 'object' ? body.inquiry : {};
      const customerName = String(inqIn.customerName || '').trim().slice(0, 120);
      const phone = String(inqIn.phone || '').trim().slice(0, 60);
      if (!customerName || !phone) {
        return res.status(400).json({ ok: false, error: 'Vpišite svoje ime in telefonsko številko za kontakt.' });
      }
      if (inqIn.consentPrivacy !== true) {
        return res.status(400).json({ ok: false, error: 'Za oddajo povpraševanja potrdite soglasje za obdelavo podatkov (ZVOP-2 / GDPR).' });
      }
      if (inqIn.wantSample && !String(inqIn.sampleAddress || '').trim()) {
        return res.status(400).json({ ok: false, error: 'Za pošiljanje vzorca je obvezen naslov za dostavo.' });
      }
      const shape = ['I', 'L', 'U'].includes(String(inqIn.shape || 'I').toUpperCase()) ? String(inqIn.shape || 'I').toUpperCase() : 'I';
      const rawLen = Number(inqIn.lengthMm);
      const rawDim2 = Number(inqIn.widthOrHeightMm);
      const rawSideB = shape === 'L' || shape === 'U' ? Number(inqIn.sideBMm) : 0;
      const rawSideC = shape === 'U' ? Number(inqIn.sideCMm) : 0;
      if (
        !Number.isFinite(rawLen) || rawLen < 300 || rawLen > 100000 ||
        !Number.isFinite(rawDim2) || rawDim2 < 300 || rawDim2 > 50000 ||
        ((shape === 'L' || shape === 'U') && (!Number.isFinite(rawSideB) || rawSideB < 300 || rawSideB > 100000)) ||
        (shape === 'U' && (!Number.isFinite(rawSideC) || rawSideC < 300 || rawSideC > 100000))
      ) {
        return res.status(400).json({ ok: false, error: 'Prosimo, vpišite veljavne mere konstrukcije v milimetrih (dolžina najmanj 300 mm in širina/višina najmanj 300 mm).' });
      }

      // Dodatne konstrukcije v isti ponudbi (največ 4, vključno z glavno).
      let extraConstructions = [];
      if (Array.isArray(inqIn.constructions) && inqIn.constructions.length) {
        if (inqIn.constructions.length > 4) {
          return res.status(400).json({ ok: false, error: 'V eni ponudbi je lahko največ 4 konstrukcije.' });
        }
        const norm = inqIn.constructions.slice(0, 4).map(normalizeConstruction);
        if (norm.some((c) => !c)) {
          return res.status(400).json({ ok: false, error: 'Ena od konstrukcij nima veljavnih mer (najmanj 300 mm). Preverite mere in poskusite znova.' });
        }
        extraConstructions = norm;
      }

      const verifiedEmail = callerSess && callerSess.email ? String(callerSess.email).trim().toLowerCase() : '';
      const sitePhotoDataUrl = sanitizeSitePhoto(inqIn.sitePhotoDataUrl);

      // P0-3: Oznako POV-... VEDNO dodeli strežnik (nikoli ne sprejme ID-ja iz brskalnika in nikoli ne prepiše obstoječega zapisa!)
      let inquiryId = '';
      let record = null;
      let mode = 'edge-ephemeral';
      const pool = getDbPool();
      for (let attempt = 0; attempt < 6; attempt++) {
        const candidateId = 'POV-' + crypto.randomBytes(4).toString('hex').toUpperCase();
        if (_inquiries.has(candidateId)) continue;
        const candidateRec = {
          id: candidateId,
          createdAt: nowIso,
          updatedAt: nowIso,
          status: 'novo',
          customerName,
          phone,
          email: String(verifiedEmail || inqIn.email || '').trim().slice(0, 120),
          verifiedEmail: verifiedEmail || '',
          authProvider: verifiedEmail ? String(callerSess.provider || 'google') : '',
          location: String(inqIn.location || '').trim().slice(0, 160),
          category: String(inqIn.category || 'deck').slice(0, 32),
          categoryLabel: String(inqIn.categoryLabel || 'Terasa').slice(0, 80),
          profileId: String(inqIn.profileId || 'wc-klasik-4000').slice(0, 64),
          wpcColor: String(inqIn.wpcColor || 'amazon-wood').slice(0, 40),
          surface: String(inqIn.surface || '').slice(0, 40),
          delivery: String(inqIn.delivery || 'delivery').slice(0, 16),
          lengthMm: Math.round(rawLen),
          widthOrHeightMm: Math.round(rawDim2),
          shape,
          sideBMm: shape === 'L' || shape === 'U' ? Math.round(rawSideB) : 0,
          sideCMm: shape === 'U' ? Math.round(rawSideC) : 0,
          hasGate: !!inqIn.hasGate,
          gateWidthMm: Math.max(600, Math.min(6000, Number(inqIn.gateWidthMm) || 1000)),
          wantSample: !!inqIn.wantSample,
          sampleAddress: String(inqIn.sampleAddress || '').trim().slice(0, 240),
          sampleSentAt: null,
          sitePhotoDataUrl,
          hasSitePhoto: !!sitePhotoDataUrl,
          consentPrivacy: true,
          consentAt: nowIso,
          consentVersion: 'zvop2-gdpr-2026-v1',
          linkedShareId: '',
          linkedWorkOrderId: '',
          existingPosts: !!inqIn.existingPosts,
          wantMontage: inqIn.wantMontage !== false,
          mountType: String(inqIn.mountType || 'concrete').slice(0, 32),
          postType: String(inqIn.postType || 'alu-antracit').slice(0, 40),
          terrain: String(inqIn.terrain || 'flat').slice(0, 16),
          terrainDeltaMm: Math.max(0, Math.min(5000, Number(inqIn.terrainDeltaMm) || 0)),
          terrainDeltaBMm: Math.max(0, Math.min(5000, Number(inqIn.terrainDeltaBMm) || 0)),
          terrainDeltaCMm: Math.max(0, Math.min(5000, Number(inqIn.terrainDeltaCMm) || 0)),
          gateBayIndex: Number.isFinite(+inqIn.gateBayIndex) ? Math.round(+inqIn.gateBayIndex) : -1,
          gateSegment: Math.max(0, Math.min(2, Math.round(+inqIn.gateSegment || 0))),
          gateType: inqIn.gateType === 'drive' ? 'drive' : 'walk',
          gateHinge: inqIn.gateHinge === 'right' ? 'right' : 'left',
          postSpacingMm: Math.max(1200, Math.min(2400, Math.round(+inqIn.postSpacingMm || 1800))),
          segHeightMm: Math.max(0, Math.min(4000, Math.round(+inqIn.segHeightMm || 0))),
          segHeightBMm: Math.max(0, Math.min(4000, Math.round(+inqIn.segHeightBMm || 0))),
          segHeightCMm: Math.max(0, Math.min(4000, Math.round(+inqIn.segHeightCMm || 0))),
          segBayCountA: Math.max(0, Math.min(60, Math.round(+inqIn.segBayCountA || 0))),
          segBayCountB: Math.max(0, Math.min(60, Math.round(+inqIn.segBayCountB || 0))),
          segBayCountC: Math.max(0, Math.min(60, Math.round(+inqIn.segBayCountC || 0))),
          segBayWidthsA: Array.isArray(inqIn.segBayWidthsA) ? inqIn.segBayWidthsA.slice(0,60).map(v=>Math.max(100,Math.min(10000,Math.round(+v||0)))).filter(v=>v>0) : null,
          segBayWidthsB: Array.isArray(inqIn.segBayWidthsB) ? inqIn.segBayWidthsB.slice(0,60).map(v=>Math.max(100,Math.min(10000,Math.round(+v||0)))).filter(v=>v>0) : null,
          segBayWidthsC: Array.isArray(inqIn.segBayWidthsC) ? inqIn.segBayWidthsC.slice(0,60).map(v=>Math.max(100,Math.min(10000,Math.round(+v||0)))).filter(v=>v>0) : null,
          note: String(inqIn.note || '').trim().slice(0, 1000),
        };
        // Seznam vseh konstrukcij (glavna + dodatne) za pisarno in izpis ponudbe.
        candidateRec.constructions = (extraConstructions.length ? extraConstructions : []).slice();
        if (!candidateRec.constructions.length) {
          candidateRec.constructions = [{
            category: candidateRec.category,
            categoryLabel: candidateRec.categoryLabel,
            profileId: candidateRec.profileId,
            wpcColor: candidateRec.wpcColor,
            surface: candidateRec.surface,
            shape: candidateRec.shape,
            lengthMm: candidateRec.lengthMm,
            sideBMm: candidateRec.sideBMm,
            sideCMm: candidateRec.sideCMm,
            widthOrHeightMm: candidateRec.widthOrHeightMm,
            hasGate: candidateRec.hasGate,
            gateWidthMm: candidateRec.hasGate ? candidateRec.gateWidthMm : 0,
            gateType: candidateRec.gateType,
            gateHinge: candidateRec.gateHinge,
            postSpacingMm: candidateRec.postSpacingMm,
            existingPosts: candidateRec.existingPosts,
            mountType: candidateRec.mountType,
            postType: candidateRec.postType,
            terrain: candidateRec.terrain,
          }];
        }
        candidateRec.constructionsCount = candidateRec.constructions.length;
        if (pool) {
          await ensurePortalSchema(pool);
          const ins = await pool.query(
            `INSERT INTO portal_records (key, kind, owner_ref, payload, updated_at)
             VALUES ($1, 'inquiry', $2, $3, now())
             ON CONFLICT (key) DO NOTHING
             RETURNING key`,
            [`inquiry_${candidateId}`, String(candidateRec.email || '').toLowerCase().slice(0, 160), JSON.stringify(candidateRec)]
          );
          if (!ins.rowCount) continue;
          await pool.query(
            `INSERT INTO audit_log (org_id, user_id, action, object, detail) VALUES ($1, $2, $3, $4, $5)`,
            ['roksal', candidateRec.email || 'stranka', 'inquiry.submit', candidateId, JSON.stringify({ category: candidateRec.category, hasPhoto: candidateRec.hasSitePhoto, consentAt: nowIso })]
          ).catch(() => {});
          inquiryId = candidateId;
          record = candidateRec;
          mode = 'postgres';
          break;
        }
        if (hasKv()) {
          const existingKv = await loadPortalRecord('inquiry', candidateId, null);
          if (existingKv) continue;
          mode = await savePortalRecord('inquiry', candidateId, candidateRec, candidateRec.email);
        }
        inquiryId = candidateId;
        record = candidateRec;
        break;
      }
      if (!record || !inquiryId) {
        return res.status(500).json({ ok: false, error: 'Generiranje enolične številke povpraševanja ni uspelo. Poskusite znova.' });
      }
      _inquiries.set(inquiryId, record);
      if (_inquiries.size > 300) _inquiries.delete(_inquiries.keys().next().value);
      const notifications = await notifyNewInquiry(record);
      if (!notifications?.officeNotified) {
        // Dnevnik vsebuje le ID in stanje, nikoli kontaktnih ali drugih osebnih podatkov.
        console.error(`[inquiry.notification] pisarniško obvestilo ni potrjeno (${inquiryId})`);
      }
      return res.status(200).json({ ok: true, inquiry: record, mode, notifications });
    }

    if (action === 'inquiry.track') {
      if (await rateLimited(ip, 15, 'inquiry:track')) return res.status(429).json({ ok: false, error: 'Preveč preverjanj kode. Poskusite znova čez minuto.' });
      const rawId = String(body.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      const normId = /^pov-/i.test(rawId) ? rawId.toUpperCase() : rawId;
      const cur = normId ? (await loadPortalRecord('inquiry', normId, _inquiries) || await loadPortalRecord('inquiry', rawId, _inquiries)) : null;
      if (!cur) return res.status(404).json({ ok: false, error: 'Povpraševanje s to kodo ni najdeno.' });
      // Varovanje zasebnosti (GDPR) in poslovnega modela (0 €): brez osebnih podatkov in brez cen/žetonov ponudb!
      return res.status(200).json({
        ok: true,
        tracking: {
          id: cur.id,
          maskedCustomer: maskInitials(cur.customerName),
          categoryLabel: cur.categoryLabel || cur.category || 'WoodCore® projekt',
          constructionsCount: Array.isArray(cur.constructions) ? cur.constructions.length : 1,
          shape: cur.shape || 'I',
          wpcColor: cur.wpcColor || 'amazon-wood',
          hasGate: !!cur.hasGate,
          wantSample: !!cur.wantSample,
          sampleSentAt: cur.sampleSentAt || null,
          hasSitePhoto: !!(cur.hasSitePhoto || cur.sitePhotoDataUrl),
          status: cur.status || 'novo',
          hasQuoteReady: !!cur.linkedShareId,
          hasWorkOrder: !!cur.linkedWorkOrderId,
          createdAt: cur.createdAt || null,
          updatedAt: cur.updatedAt || cur.createdAt || null,
        },
      });
    }

    if (action === 'inquiry.list') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      const inquiries = await listPortalRecords('inquiry', _inquiries, 100);
      return res.status(200).json({ ok: true, inquiries });
    }

    if (action === 'inquiry.status') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      const id = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      const cur = await loadPortalRecord('inquiry', id, _inquiries);
      if (!cur) return res.status(404).json({ ok: false, error: 'Povpraševanje ni najdeno.' });
      const nowIso = new Date().toISOString();
      if (body.status !== undefined) cur.status = String(body.status || 'v obdelavi').slice(0, 40);
      if (body.sampleSent !== undefined) cur.sampleSentAt = body.sampleSent ? (cur.sampleSentAt || nowIso) : null;
      cur.updatedAt = nowIso;
      _inquiries.set(id, cur);
      const mode = await savePortalRecord('inquiry', id, cur, cur.email);
      return res.status(200).json({ ok: true, id, status: cur.status, sampleSentAt: cur.sampleSentAt, mode });
    }

    // ---- 3. Evidenca naročil (samo Pisarna; monterji še naprej vidijo le delovne naloge) ----
    if (action === 'order.save') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      const input = body.order && typeof body.order === 'object' ? body.order : {};
      const id = String(input.id || input.number || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
      if (!id || !input.number) return res.status(400).json({ ok: false, error: 'pričakujem order.id in order.number' });
      const previous = await loadPortalRecord('order', id, _orders);
      const order = {
        ...(previous || {}), ...input, id,
        number: String(input.number).slice(0, 64),
        status: String(input.status || 'v pripravi').slice(0, 40),
        updatedAt: new Date().toISOString(),
        createdAt: previous?.createdAt || new Date().toISOString(),
      };
      await savePortalRecord('order', id, order, String(order.customerEmail || '').trim().toLowerCase());
      _orders.set(id, order);
      if (_orders.size > 500) _orders.delete(_orders.keys().next().value);
      return res.status(200).json({ ok: true, order });
    }
    if (action === 'order.list') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      const orders = await listPortalRecords('order', _orders, 200);
      return res.status(200).json({ ok: true, orders });
    }

    // ---- 3. Delovni nalogi za monterje (Pisarna <-> Monter, STROGO BREZ CEN!) ----
    if (action === 'workorder.save') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      const nowIso = new Date().toISOString();
      const woIn = stripFinancials(body.workorder && typeof body.workorder === 'object' ? body.workorder : {});
      const woId = String(woIn.id || ('DN-' + crypto.randomBytes(8).toString('hex').toUpperCase())).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      const prevWo = (await loadPortalRecord('workorder', woId, _workorders)) || {};
      const cleanWo = stripFinancials({
        ...prevWo,
        ...woIn,
        id: woId,
        sourceInquiryId: String(woIn.sourceInquiryId || prevWo.sourceInquiryId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32),
        installer: String(woIn.installer || prevWo.installer || 'Monter').slice(0, 80),
        status: String(woIn.status || prevWo.status || 'dodeljen').slice(0, 40),
        issuedBy: String(callerSess.name || callerSess.email || 'Pisarna').slice(0, 80),
        updatedAt: nowIso,
        createdAt: prevWo.createdAt || nowIso,
      });
      _workorders.set(woId, cleanWo);
      if (_workorders.size > 300) _workorders.delete(_workorders.keys().next().value);
      const mode = await savePortalRecord('workorder', woId, cleanWo, cleanWo.installer);
      if (cleanWo.sourceInquiryId) {
        await syncLinkedInquiry(cleanWo.sourceInquiryId, { status: 'v izvedbi', linkedWorkOrderId: woId });
      }
      return res.status(200).json({ ok: true, workorder: cleanWo, mode });
    }

    if (action === 'workorder.get') {
      const woId = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      const wo = woId ? await loadPortalRecord('workorder', woId, _workorders) : null;
      if (!wo) return res.status(404).json({ ok: false, error: 'Delovni nalog ni najden.' });
      return res.status(200).json({ ok: true, workorder: stripFinancials(wo) });
    }

    if (action === 'workorder.list') {
      if (!requireRole(res, callerSess, ['pisarna', 'monter'])) return;
      // Če kliče monter, strežnik vedno vrne izključno naloge tega monterja (ne more našteti tujih nalogov)
      const requestedInst = String(body.installer || '').trim().toLowerCase();
      const effectiveInst = callerSess.role === 'monter'
        ? String(callerSess.name || '').trim().toLowerCase()
        : requestedInst;
      const allWo = await listPortalRecords('workorder', _workorders, 100);
      const workorders = allWo
        .filter((w) => !effectiveInst || effectiveInst === 'vsi' || String(w.installer || '').trim().toLowerCase() === effectiveInst)
        .map(stripFinancials);
      return res.status(200).json({ ok: true, workorders });
    }

    if (action === 'workorder.complete') {
      const nowIso = new Date().toISOString();
      const woId = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      const prevWo = woId ? await loadPortalRecord('workorder', woId, _workorders) : null;
      if (!prevWo) {
        return res.status(404).json({ ok: false, error: 'Delovni nalog ni najden – oddaja primopredaje zavrnjena.' });
      }
      const repIn = (body.report && typeof body.report === 'object') ? body.report : ((body.handover && typeof body.handover === 'object') ? body.handover : {});
      const requiredHandoverChecks = [
        'Padec terase ≥ 1 % (1 cm/m) in odvodnjavanje preverjeno',
        'Pri prečnem padcu: čelni rez 5° + spodnje izvrtine Ø 4,2 mm na 50 mm od roba',
        'Notranje ALU ojačitve vstavljene (Romb/Kubo) in predvrtanje Ø 4,2–4,5 mm',
        'Dilatacije upoštevane (reže 4–6 mm, stena ≥ 10 mm, temp. montaže ≥ +5 °C)',
        'Objekt očiščen in predan naročniku brez pripomb',
      ];
      const submittedChecks = Array.isArray(repIn.checklist) ? repIn.checklist : [];
      const signatureMatch = String(repIn.sigData || '').match(/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/);
      const signatureBytes = signatureMatch ? Buffer.from(signatureMatch[1], 'base64') : Buffer.alloc(0);
      const hasPngSignature = signatureBytes.length >= 24
        && signatureBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      if (!String(repIn.signerName || '').trim()) {
        return res.status(400).json({ ok: false, error: 'Manjka ime prevzemnika; primopredaja ni zaključena.' });
      }
      if (!hasPngSignature) {
        return res.status(400).json({ ok: false, error: 'Manjka veljaven PNG podpis prevzemnika; primopredaja ni zaključena.' });
      }
      if (requiredHandoverChecks.some((item) => !submittedChecks.includes(item))) {
        return res.status(400).json({ ok: false, error: 'Vseh pet obveznih garancijskih potrdil mora biti izrecno potrjenih.' });
      }
      const installerIdentity = (callerSess && (callerSess.role === 'monter' || callerSess.role === 'pisarna'))
        ? String(callerSess.name || repIn.installer || prevWo.installer || 'Monter').slice(0, 80)
        : String(repIn.installer || prevWo.installer || 'Monter').slice(0, 80);
      prevWo.status = 'zaključeno';
      prevWo.completedAt = nowIso;
      const handoverRecord = {
        workOrderId: woId,
        installer: installerIdentity,
        signerName: String(repIn.signerName || 'Naročnik').slice(0, 120),
        note: String(repIn.note || '').slice(0, 1000),
        checklist: Array.isArray(repIn.checklist) ? repIn.checklist.map((x) => String(x).slice(0, 120)).slice(0, 12) : [],
        sigData: String(repIn.sigData || '').slice(0, 48000),
        photoData: String(repIn.photoData || '').slice(0, 180000),
        completedAt: nowIso,
      };
      const auditDocument = {
        workOrderId: handoverRecord.workOrderId,
        installer: handoverRecord.installer,
        signerName: handoverRecord.signerName,
        note: handoverRecord.note,
        checklist: handoverRecord.checklist,
        completedAt: handoverRecord.completedAt,
        signatureSha256: crypto.createHash('sha256').update(handoverRecord.sigData).digest('hex'),
        photoSha256: handoverRecord.photoData ? crypto.createHash('sha256').update(handoverRecord.photoData).digest('hex') : '',
      };
      const forwardedFor = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
      const audit = {
        algorithm: 'SHA-256',
        documentHash: crypto.createHash('sha256').update(JSON.stringify(auditDocument)).digest('hex'),
        recordedAt: nowIso,
        ipHash: forwardedFor ? crypto.createHash('sha256').update(forwardedFor).digest('hex') : '',
        userAgent: String(req.headers?.['user-agent'] || '').slice(0, 300),
      };
      handoverRecord.audit = audit;
      prevWo.handover = handoverRecord;
      prevWo.updatedAt = nowIso;
      const cleanWo = stripFinancials(prevWo);
      _workorders.set(woId, cleanWo);
      const mode = await savePortalRecord('workorder', woId, cleanWo, cleanWo.installer);
      if (cleanWo.sourceInquiryId) {
        await syncLinkedInquiry(cleanWo.sourceInquiryId, { status: 'zaključeno', linkedWorkOrderId: woId });
      }
      return res.status(200).json({ ok: true, workorder: cleanWo, mode });
    }

    // ---- Evidenca osnutkov ponudb (osnutek se ne izda in ne ustvari javne povezave) ----
    if (action === 'quote.draft.save' || action === 'quote.draft.list') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      if (action === 'quote.draft.list') {
        const [drafts, issued] = await Promise.all([
          listPortalRecords('quote_draft', _quoteDrafts, 200),
          listPortalRecords('share', _shares, 200),
        ]);
        const issuedIds = new Set(issued.map((item) => item.shareId).filter(Boolean));
        return res.status(200).json({ ok: true, drafts: drafts.filter((d) => !issuedIds.has(d.shareId)).map((d) => ({
          shareId: d.shareId, project: { name: d.project?.name || '', number: d.project?.number || '', client: d.project?.client || '', clientEmail: d.project?.clientEmail || '' },
          quoteFlow: { status: 'draft' }, updatedAt: d.updatedAt || '', sourceInquiryId: d.sourceInquiryId || '', revoked: false,
        })) });
      }
      const snapshot = body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : {};
      const shareId = String(body.shareId || snapshot.shareId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      if (!shareId || !snapshot.project) return res.status(400).json({ ok: false, error: 'pričakujem shareId in podatke projekta' });
      const previous = await loadPortalRecord('quote_draft', shareId, _quoteDrafts);
      const draft = { ...(previous || {}), ...snapshot, shareId, quoteFlow: { ...(snapshot.quoteFlow || {}), status: 'draft' }, updatedAt: new Date().toISOString() };
      await savePortalRecord('quote_draft', shareId, draft, String(draft.project?.clientEmail || '').trim().toLowerCase());
      _quoteDrafts.set(shareId, draft);
      if (_quoteDrafts.size > 500) _quoteDrafts.delete(_quoteDrafts.keys().next().value);
      return res.status(200).json({ ok: true, shareId, updatedAt: draft.updatedAt });
    }

    // ---- 4. Deljive ponudbe (Pisarna -> Stranka: sent -> viewed -> signed -> paid, s potekom in preklicem) ----
    const SHARE_ACTIONS = ['share.save', 'share.list', 'share.revoke', 'share.feedback', 'share.viewed', 'share.sign', 'share.paid_notice', 'share.paid'];
    if (SHARE_ACTIONS.includes(action)) {
      const shareId = String(body.shareId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      if (action === 'share.list') {
        if (!requireRole(res, callerSess, ['pisarna'])) return;
        const records = await listPortalRecords('share', _shares, 200);
        const quotes = records.map((s) => ({
          shareId: s.shareId, project: { name: s.project?.name || '', number: s.project?.number || '', client: s.project?.client || '', clientEmail: s.project?.clientEmail || '' },
          quoteFlow: s.quoteFlow || {}, expiresAt: s.expiresAt || null, updatedAt: s.updatedAt || '',
          sourceInquiryId: s.sourceInquiryId || s.project?.sourceInquiryId || '', revoked: !!s.revoked,
        }));
        return res.status(200).json({ ok: true, quotes });
      }
      if (!shareId) return res.status(400).json({ error: 'manjka shareId' });
      const nowIso = new Date().toISOString();

      if (action === 'share.save') {
        if (!requireRole(res, callerSess, ['pisarna'])) return;
        if (isProdEnv() && !getDbPool()) {
          const diag = describeStorageError(null);
          return res.status(503).json({
            ok: false,
            reason: diag.reason,
            code: diag.code,
            error: `Izdaja ponudbe ni uspela: ${diag.error}`,
          });
        }
        const prev = (await loadPortalRecord('share', shareId, _shares)) || { shareId, feedback: [] };
        const snapIn = body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : {};
        const payment = snapIn.arabaCfg || {};
        if (!normalizeIban(payment.iban)) {
          return res.status(400).json({ ok: false, error: 'Neveljaven IBAN prejemnika. Ponudba ni bila izdana; preverite TRR v nastavitvah.' });
        }
        if (!/^SI00\s?\d{12}$/i.test(String(payment.reference || '').replace(/\s+/g, ''))) {
          return res.status(400).json({ ok: false, error: 'Neveljavna UPN referenca. Uporabite SI00 in natanko 12 števk.' });
        }
        const prevFlow = prev.quoteFlow || snapIn.quoteFlow || {};
        const ttlDays = Math.max(1, Math.min(365, Number(body.expiresInDays || snapIn.expiresInDays || 30) || 30));
        const expiresAt = body.expiresAt && Number.isFinite(Date.parse(String(body.expiresAt)))
          ? new Date(Date.parse(String(body.expiresAt))).toISOString()
          : new Date(Date.now() + ttlDays * 86400000).toISOString();
        const quoteFlow = {
          status: (prevFlow.status && prevFlow.status !== 'draft' && prevFlow.status !== 'revoked') ? prevFlow.status : 'sent',
          sentAt: prevFlow.sentAt || nowIso,
          viewedCount: prevFlow.viewedCount || 0,
          firstViewedAt: prevFlow.firstViewedAt || null,
          lastViewedAt: prevFlow.lastViewedAt || null,
          signedAt: prevFlow.signedAt || null,
          paidAt: prevFlow.paidAt || null,
          paidRef: prevFlow.paidRef || '',
          signature: prevFlow.signature || null,
        };
        const snap = {
          ...prev,
          ...snapIn,
          shareId,
          revoked: false,
          revokedAt: null,
          expiresAt,
          updatedAt: nowIso,
          quoteFlow,
          feedback: prev.feedback && prev.feedback.length ? prev.feedback : (snapIn.feedback || []),
        };
        const ownerEmail = String(snap?.project?.clientEmail || '').trim().toLowerCase();
        const mode = await savePortalRecord('share', shareId, snap, ownerEmail);
        // Cache šele po uspešnem trajnem zapisu, da napaka ne pusti navidezno veljavne ponudbe.
        _shares.set(shareId, snap);
        if (_shares.size > 500) _shares.delete(_shares.keys().next().value);
        const srcInqId = snap?.sourceInquiryId || snap?.project?.sourceInquiryId || '';
        if (srcInqId) {
          await syncLinkedInquiry(srcInqId, { status: 'ponudba pripravljena', linkedShareId: shareId });
        }
        const shareSig = body.shareB64 ? signDetachedHmac(String(body.shareB64)) : '';
        return res.status(200).json({ ok: true, shareId, shareSig, expiresAt, quoteFlow, mode });
      }

      if (action === 'share.revoke') {
        if (!requireRole(res, callerSess, ['pisarna'])) return;
        const prev = await loadPortalRecord('share', shareId, _shares);
        if (!prev) return res.status(404).json({ ok: false, error: 'Ponudba ni najdena.' });
        prev.revoked = true;
        prev.revokedAt = nowIso;
        prev.revokedBy = String(callerSess.email || callerSess.name || 'Pisarna').slice(0, 80);
        prev.quoteFlow = { ...(prev.quoteFlow || {}), status: 'revoked', revokedAt: nowIso };
        prev.updatedAt = nowIso;
        _shares.set(shareId, prev);
        const mode = await savePortalRecord('share', shareId, prev, prev?.project?.clientEmail || '');
        return res.status(200).json({ ok: true, shareId, revoked: true, quoteFlow: prev.quoteFlow, mode });
      }

      if (action === 'share.paid') {
        if (!requireRole(res, callerSess, ['pisarna'])) return;
        const prev = await loadPortalRecord('share', shareId, _shares);
        if (!prev) return res.status(404).json({ ok: false, error: 'Ponudba ni najdena.' });
        const qf = prev.quoteFlow || { sentAt: prev.createdAt || nowIso };
        qf.status = 'paid';
        qf.paidAt = nowIso;
        qf.paidVerified = true;
        qf.paidVerifiedBy = String(callerSess.name || callerSess.email || 'Pisarna').slice(0, 80);
        qf.paidRef = String(body.paidRef || 'Potrjeno v Roksal Pisarni').slice(0, 160);
        prev.quoteFlow = qf;
        prev.updatedAt = nowIso;
        _shares.set(shareId, prev);
        const mode = await savePortalRecord('share', shareId, prev, prev?.project?.clientEmail || '');
        return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode });
      }

      // Dejanja stranke na obstoječi ponudbi (ali s strežniško podpisanim HMAC snapshotom)
      let prev = await loadPortalRecord('share', shareId, _shares);
      if (!prev) {
        if (body.shareB64 && body.shareSig && verifyDetachedHmac(String(body.shareB64), String(body.shareSig))) {
          try {
            const recovered = JSON.parse(Buffer.from(String(body.shareB64), 'base64url').toString('utf8'));
            if (recovered && recovered.shareId === shareId) prev = recovered;
          } catch (e) { /* neveljaven b64 */ }
        } else if (body.shareB64 && body.shareSig) {
          return res.status(403).json({ ok: false, error: 'Vsebina ponudbe je bila nepooblaščeno spremenjena.' });
        }
      }
      if (!prev) {
        return res.status(404).json({ ok: false, error: 'Ponudba ne obstaja ali ni bila izdana v Pisarni.' });
      }
      if (isShareInactive(prev)) {
        return res.status(410).json({ ok: false, revoked: !!prev.revoked, expired: !prev.revoked, error: 'Ponudba je potekla ali je bila preklicana v Pisarni.' });
      }

      if (action === 'share.viewed') {
        const qf = prev.quoteFlow || { status: 'sent', sentAt: prev.createdAt || nowIso, viewedCount: 0 };
        qf.viewedCount = (qf.viewedCount || 0) + 1;
        qf.firstViewedAt = qf.firstViewedAt || nowIso;
        qf.lastViewedAt = nowIso;
        if (!qf.status || qf.status === 'draft' || qf.status === 'sent') qf.status = 'viewed';
        prev.quoteFlow = qf;
        prev.updatedAt = nowIso;
        _shares.set(shareId, prev);
        const mode = await savePortalRecord('share', shareId, prev, prev?.project?.clientEmail || '');
        return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode });
      }

      if (action === 'share.sign') {
        // Če je poslan spremenjen shareB64 z napačnim podpisom, zavrni
        if (body.shareB64 && body.shareSig && !verifyDetachedHmac(String(body.shareB64), String(body.shareSig))) {
          return res.status(403).json({ ok: false, error: 'Ponarejena vsebina ponudbe – podpis zavrnjen.' });
        }
        const sigIn = body.signature && typeof body.signature === 'object' ? body.signature : {};
        const signerName = String(sigIn.signerName || 'Stranka').slice(0, 120);
        const comment = String(sigIn.comment || '').slice(0, 1000);
        const payerStreet = String(sigIn.payerStreet || '').trim().slice(0, 120);
        const payerCity = String(sigIn.payerCity || '').trim().slice(0, 120);
        if (!payerStreet || !payerCity) return res.status(400).json({ ok: false, error: 'Za podpis in UPN plačilo vnesite ulico ter poštno številko in kraj plačnika.' });
        const sigData = String(sigIn.sigData || '').slice(0, 48000);
        if (!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(sigData) || sigData.length < 32) {
          return res.status(400).json({ ok: false, error: 'Podpis manjka ali ni veljaven. Ponudba ni bila označena kot podpisana.' });
        }
        const documentHash = crypto.createHash('sha256').update(JSON.stringify(prev)).digest('hex');
        // Znesek arabe VEDNO vzamemo iz uradne ponudbe na strežniku (ne zaupamo odjemalčevemu znesku!)
        const canonicalPct = Number(prev?.arabaCfg?.pct || sigIn.arabaPct || 30) || 30;
        const canonicalTotal = Number(prev?.offer?.total || 0);
        const canonicalAraba = prev?.arabaCfg?.arabaEur !== undefined
          ? Number(prev.arabaCfg.arabaEur)
          : (canonicalTotal > 0 ? Math.round(canonicalTotal * canonicalPct) / 100 : (Number(sigIn.arabaEur || 0) || 0));
        const arabaMethod = sigIn.arabaMethod === 'stripe' ? 'stripe' : 'upn';
        const qf = prev.quoteFlow || { sentAt: prev.createdAt || nowIso, viewedCount: 1, firstViewedAt: nowIso };
        if (qf.status !== 'paid') qf.status = 'signed';
        qf.signedAt = nowIso;
        const verifiedEmail = callerSess && callerSess.email ? String(callerSess.email).trim().toLowerCase() : '';
        const verifiedSub = callerSess && callerSess.sub ? String(callerSess.sub).slice(0, 64) : '';
        qf.signature = {
          signerName,
          comment,
          payerStreet,
          payerCity,
          sigData,
          arabaEur: canonicalAraba,
          arabaPct: canonicalPct,
          arabaMethod,
          signedAt: nowIso,
          documentHash,
          ...(verifiedEmail ? { verifiedEmail, verifiedSub, authProvider: String(callerSess.provider || 'google') } : {}),
        };
        prev.quoteFlow = qf;
        const fbEntry = {
          author: signerName,
          status: 'approved',
          comment: comment || `Podpisana ponudba · araba ${canonicalPct} % (${canonicalAraba.toFixed(2).replace('.', ',')} € · ${arabaMethod === 'stripe' ? 'Stripe' : 'UPN TRR'})`,
          iso: nowIso,
          signed: true,
        };
        prev.feedback = [...(prev.feedback || []), fbEntry].slice(-50);
        prev.updatedAt = nowIso;
        _shares.set(shareId, prev);
        const ownerEmail = verifiedEmail || String(prev?.project?.clientEmail || '').trim().toLowerCase();
        const mode = await savePortalRecord('share', shareId, prev, ownerEmail);
        return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode });
      }

      if (action === 'share.paid_notice') {
        // Obvestilo stranke, da je nakazala arabo (NE nadomesti uradne bančne potrditve Pisarne paidVerified=true!)
        const qf = prev.quoteFlow || { sentAt: prev.createdAt || nowIso };
        qf.customerPaidNoticeAt = nowIso;
        qf.paidRef = String(body.paidRef || 'Sporočilo kupca o nakazilu arabe').slice(0, 160);
        prev.quoteFlow = qf;
        prev.updatedAt = nowIso;
        _shares.set(shareId, prev);
        const mode = await savePortalRecord('share', shareId, prev, prev?.project?.clientEmail || '');
        return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode });
      }

      if (action === 'share.feedback') {
        const entry = body.entry && typeof body.entry === 'object' ? {
          author: String(body.entry.author || 'Stranka').slice(0, 120),
          status: body.entry.status === 'approved' ? 'approved' : 'comment',
          comment: String(body.entry.comment || '').slice(0, 1000),
          iso: String(body.entry.iso || nowIso).slice(0, 40),
        } : null;
        if (!entry) return res.status(400).json({ error: 'neveljaven odziv' });
        prev.feedback = [...(prev.feedback || []), entry].slice(-50);
        prev.updatedAt = nowIso;
        _shares.set(shareId, prev);
        const mode = await savePortalRecord('share', shareId, prev, prev?.project?.clientEmail || '');
        return res.status(200).json({ ok: true, shareId, feedbackCount: prev.feedback.length, mode });
      }
    }

    // ---- 5. Oblačna hramba celotnih projektov Studia (samo Pisarna) ----
    if (action === 'project.upsert' || action === 'project.list' || action === 'project.get') {
      if (!requireRole(res, callerSess, ['pisarna'])) return;
      const pool = getDbPool();
      if (!pool) {
        const diag = describeStorageError(null);
        return res.status(503).json({
          ok: false,
          configured: diag.reason !== 'env_missing',
          reason: diag.reason,
          code: diag.code,
          error: diag.error,
          message: diag.error,
          schema: 'docs/postgres-schema.sql',
        });
      }
      try {
        await ensurePortalSchema(pool);
        if (action === 'project.upsert') {
          const p = body.project || {};
          if (!p.id || !p.name) return res.status(400).json({ error: 'pričakujem project.id in project.name' });
          const orgId = String(p.orgId || 'default').slice(0, 64);
          await pool.query('INSERT INTO organizations (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [orgId, orgId === 'default' ? 'Roksal d.o.o.' : orgId]);
          const savedProject = await pool.query(
            `INSERT INTO projects (id, org_id, name, number, state_json, schema_ver, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, now())
             ON CONFLICT (id) DO UPDATE SET name = $3, number = $4, state_json = $5, schema_ver = $6, updated_at = now()
             RETURNING updated_at`,
            [String(p.id).slice(0, 64), orgId, String(p.name).slice(0, 200), String(p.number || '').slice(0, 64), JSON.stringify(p.state || {}), +p.schemaVer || 2]
          );
          await pool.query('INSERT INTO audit_log (org_id, user_id, action, object) VALUES ($1, $2, $3, $4)', [
            orgId,
            String(callerSess.email || callerSess.name || 'pisarna').slice(0, 120),
            'project.upsert',
            String(p.id).slice(0, 64),
          ]).catch(() => {});
          return res.status(200).json({ ok: true, saved: p.id, updatedAt: savedProject.rows[0]?.updated_at || new Date().toISOString() });
        }
        const orgId = String(body.orgId || 'default').slice(0, 64);
        if (action === 'project.get') {
          const id = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
          if (!id) return res.status(400).json({ ok: false, error: 'manjka project id' });
          const r = await pool.query('SELECT id, name, number, state_json, schema_ver, updated_at FROM projects WHERE deleted = false AND org_id = $1 AND id = $2 LIMIT 1', [orgId, id]);
          if (!r.rows.length) return res.status(404).json({ ok: false, error: 'Projekt ni najden.' });
          const row = r.rows[0];
          return res.status(200).json({ ok: true, project: { ...row, state: typeof row.state_json === 'string' ? JSON.parse(row.state_json) : row.state_json } });
        }
        const r = await pool.query('SELECT id, name, number, updated_at FROM projects WHERE deleted = false AND org_id = $1 ORDER BY updated_at DESC LIMIT 50', [orgId]);
        return res.status(200).json({ ok: true, projects: r.rows });
      } catch (error) {
        if (isProdEnv()) throw durableStorageError(error);
        throw error;
      }
    }

    if (action === 'newsletter.subscribe') {
      if (body.consent !== true) return res.status(400).json({ ok: false, error: 'Za prijavo je potrebna izrecna privolitev za e-novice.' });
      const email = String(body.email || '').trim().slice(0, 120);
      const name = String(body.name || '').trim().slice(0, 120);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return res.status(400).json({ ok: false, error: 'Vpišite veljaven e-poštni naslov.' });
      }
      const id = 'NL-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      const createdAt = new Date().toISOString();
      const consentText = String(body.consentText || '').trim().slice(0, 500);
      const consentVersion = String(body.consentVersion || '').trim().slice(0, 80);
      const consentChannel = String(body.consentChannel || '').trim().slice(0, 40);
      if (!consentText || !consentVersion || !consentChannel) return res.status(400).json({ ok: false, error: 'Manjkajo podatki o privolitvi.' });
      const rec = { id, email, name, createdAt, kind: 'newsletter', consent: { granted: true, text: consentText, version: consentVersion, at: createdAt, channel: consentChannel } };
      const pool = getDbPool();
      if (isProdEnv() && !pool) throw durableStorageError();
      if (pool) {
        await ensurePortalSchema(pool);
        await pool.query(`INSERT INTO portal_records (key, kind, owner_ref, payload, updated_at) VALUES ($1, 'newsletter', $2, $3, now()) ON CONFLICT (key) DO NOTHING`, [`newsletter_${id}`, email, JSON.stringify(rec)]);
      } else {
        if (!global._newsletter) global._newsletter = new Map();
        global._newsletter.set(id, rec);
      }
      return res.status(200).json({ ok: true, id });
    }

    if (action === 'contractor.register') {
      // Registracija podizvajalca je poslovni zapis; trenutno se trajno zapisuje samo v Postgres.
      if (isProdEnv() && !getDbPool()) {
        const diag = describeStorageError(null);
        return res.status(503).json({
          ok: false,
          reason: diag.reason,
          code: diag.code,
          error: `Registracija ni uspela: ${diag.error}`,
        });
      }
      const name = String(body.name || '').trim().slice(0, 120);
      const company = String(body.company || '').trim().slice(0, 160);
      const phone = String(body.phone || '').trim().slice(0, 40);
      const email = String(body.email || '').trim().slice(0, 120);
      const region = String(body.region || '').trim().slice(0, 120);
      const note = String(body.note || '').trim().slice(0, 1000);
      if (!name || !phone) {
        return res.status(400).json({ ok: false, error: 'Vpišite ime in telefonsko številko.' });
      }
      const id = 'POD-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      const rec = { id, name, company, phone, email, region, note, createdAt: new Date().toISOString(), kind: 'contractor' };
      const pool = getDbPool();
      if (pool) {
        await ensurePortalSchema(pool);
        await pool.query(`INSERT INTO portal_records (key, kind, owner_ref, payload, updated_at) VALUES ($1, 'contractor', $2, $3, now()) ON CONFLICT (key) DO NOTHING`, [`contractor_${id}`, email || phone, JSON.stringify(rec)]);
      } else {
        if (!global._contractors) global._contractors = new Map();
        global._contractors.set(id, rec);
      }
      return res.status(200).json({ ok: true, id });
    }

    return res.status(400).json({ error: 'neznan action: ' + action.slice(0, 40) });
  } catch (e) {
    if (e && e.code === 'DURABLE_STORAGE_UNAVAILABLE') {
      const diag = describeStorageError(e.cause || null);
      console.error('[store:durable]', diag.code || 'unavailable');
      return res.status(503).json({
        ok: false,
        reason: diag.reason,
        code: diag.code,
        error: diag.error,
      });
    }
    console.error('[store:error]', e && e.code ? e.code : 'internal_err');
    return res.status(500).json({ error: 'Napaka strežniške shrambe.' });
  }
};

module.exports.stripFinancials = stripFinancials;
