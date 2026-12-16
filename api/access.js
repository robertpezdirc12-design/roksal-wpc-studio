// Vercel funkcija: hibridno preverjanje dostopa za 3 portale (Pisarna / Monter / Stranka):
//   - Google OAuth 2.0 Authorization Code + PKCE (S256) + podpisani state + HttpOnly sejni piškotek
//   - Pametno samodejno usmerjanje po vlogi (Pisarna allowlist / Monter allowlist brez cen / Stranka preverjena identiteta)
//   - Rezervno geslo Pisarne (OFFICE_PASSWORD) in hitri 4-mestni PIN za delavnico (INSTALLER_PINS)
const crypto = require('crypto');

const PROD_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+-[a-z0-9]+\.e2b\.app$/;

function isProdEnv() {
  return process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
}

function originAllowed(origin, { allowEmpty = false } = {}) {
  if (!origin || typeof origin !== 'string') return !!allowEmpty;
  if (PROD_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '')) return true;
  if (!isProdEnv() && PREVIEW_ORIGIN_RE.test(origin)) return true;
  const extra = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}

function requestOriginAllowed(req, { allowEmpty = false } = {}) {
  const origin = req?.headers?.origin;
  if (origin) return originAllowed(origin);
  if (allowEmpty) return true;
  // Some same-origin browser fetches omit Origin. Sec-Fetch-Site is browser-controlled;
  // accepting only the exact same-origin value preserves CSRF protection without
  // treating origin-less scripts, curl, or cross-site requests as trusted.
  return String(req?.headers?.['sec-fetch-site'] || '').toLowerCase() === 'same-origin';
}

const SESSION_COOKIE = 'roksal_portal_sess';
const OAUTH_TX_COOKIE = 'roksal_oauth_tx';
const _PROCESS_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

const _attempts = new Map();
const _revokedTokensLocal = new Set();
let _pgPoolInstance = null;

function revocationKvConfig() {
  return {
    url: String(process.env.KV_REST_API_URL || '').replace(/\/+$/, ''),
    token: String(process.env.KV_REST_API_TOKEN || ''),
  };
}

function revocationKey(token) {
  return `roksal:session:revoked:${crypto.createHash('sha256').update(String(token)).digest('hex')}`;
}

async function revocationKv(command) {
  const { url, token } = revocationKvConfig();
  if (!url || !token || typeof fetch !== 'function') return revocationSql(command);
  try {
    const response = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([command]),
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) {
      const fallback = await revocationSql(command);
      return fallback.ok ? fallback : { configured: true, ok: false };
    }
    const result = await response.json();
    if (result?.[0]?.error) {
      const fallback = await revocationSql(command);
      return fallback.ok ? fallback : { configured: true, ok: false };
    }
    return { configured: true, ok: true, value: result?.[0]?.result };
  } catch {
    const fallback = await revocationSql(command);
    return fallback.ok ? fallback : { configured: true, ok: false };
  }
}

// Skupni števec za omejevanje zahtevkov lahko živi v KV/Upstash ali v centralnem
// PostgreSQL (portal_rate_limits). Oba sta trajna in skupna med instancami; procesni
// pomnilnik ostaja izključno lokalna razvojna pomoč.
function rateLimitSqlConfigured() {
  const url = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || '').trim();
  return !!(url && typeof fetch === 'function');
}

function _pgPool() {
  if (_pgPoolInstance) return _pgPoolInstance;
  let Pool = null;
  try {
    ({ Pool } = require('pg'));
  } catch (e) {
    return null;
  }
  if (!Pool) return null;
  const url = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || '').trim();
  if (!url) return null;
  let ssl = false;
  try {
    const parsed = new URL(url);
    if (!/^(localhost|127\.0\.0\.1)$/.test(parsed.hostname)) {
      // Privzeto preverjaj TLS certifikat (MITM zaščita). Izrecni opt-out samo za debug.
      ssl = process.env.PG_TLS_INSECURE === '1' ? { rejectUnauthorized: false } : true;
    }
  } catch (e) {
    return null;
  }
  _pgPoolInstance = new Pool({ connectionString: url, ssl, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 4000 });
  if (typeof _pgPoolInstance.on === 'function') _pgPoolInstance.on('error', () => {});
  return _pgPoolInstance;
}

let _rateLimitSchemaReady = null;
function ensureRateLimitSchema(pool) {
  if (_rateLimitSchemaReady) return _rateLimitSchemaReady;
  _rateLimitSchemaReady = pool.query(
    `CREATE TABLE IF NOT EXISTS portal_rate_limits (
       bucket_key TEXT PRIMARY KEY,
       hits INTEGER NOT NULL DEFAULT 0,
       expires_at TIMESTAMPTZ NOT NULL
     )`
  ).catch((error) => { _rateLimitSchemaReady = null; throw error; });
  return _rateLimitSchemaReady;
}

async function rateLimitedViaSql(ip, max, bucket) {
  const pool = _pgPool();
  if (!pool) return null;
  try {
    await ensureRateLimitSchema(pool);
    const minBucket = Math.floor(Date.now() / 60000);
    const ipHash = crypto.createHash('sha256').update(String(ip || 'anon')).digest('hex').slice(0, 32);
    const key = `roksal:rl:${bucket}:${minBucket}:${ipHash}`;
    const result = await pool.query(
      `INSERT INTO portal_rate_limits (bucket_key, hits, expires_at)
       VALUES ($1, 1, now() + interval '90 seconds')
       ON CONFLICT (bucket_key) DO UPDATE
         SET hits = CASE WHEN portal_rate_limits.expires_at < now() THEN 1 ELSE portal_rate_limits.hits + 1 END,
             expires_at = CASE WHEN portal_rate_limits.expires_at < now() THEN now() + interval '90 seconds' ELSE portal_rate_limits.expires_at END
       RETURNING hits`,
      [key]
    );
    if (Math.random() < 0.02) {
      pool.query('DELETE FROM portal_rate_limits WHERE expires_at < now()').catch(() => {});
    }
    return Number(result?.rows?.[0]?.hits || 0) > max;
  } catch (error) {
    return null;
  }
}

// Preklic sej: skupna KV shramba ali centralni PostgreSQL (portal_revoked_sessions).
// V produkciji brez obeh seje namerno ne veljajo (fail-closed).
let _revocationSchemaReady = null;
function ensureRevocationSchema(pool) {
  if (_revocationSchemaReady) return _revocationSchemaReady;
  _revocationSchemaReady = pool.query(
    `CREATE TABLE IF NOT EXISTS portal_revoked_sessions (
       token_hash TEXT PRIMARY KEY,
       expires_at TIMESTAMPTZ NOT NULL
     )`
  ).catch((error) => { _revocationSchemaReady = null; throw error; });
  return _revocationSchemaReady;
}

async function revocationSql(command) {
  const pool = _pgPool();
  if (!pool) return { configured: false, ok: false };
  try {
    await ensureRevocationSchema(pool);
    const [op, key, , ttl] = command;
    const tokenHash = String(key).replace(/^roksal:session:revoked:/, '').slice(0, 64);
    if (op === 'GET') {
      const found = await pool.query('SELECT 1 FROM portal_revoked_sessions WHERE token_hash = $1 AND expires_at > now() LIMIT 1', [tokenHash]);
      return { configured: true, ok: true, value: found.rows.length ? '1' : null };
    }
    if (op === 'SET') {
      await pool.query(
        `INSERT INTO portal_revoked_sessions (token_hash, expires_at) VALUES ($1, now() + ($2 || ' seconds')::interval)
         ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
        [tokenHash, String(Number(ttl) > 0 ? Number(ttl) : 60)]
      );
      return { configured: true, ok: true, value: 'OK' };
    }
    return { configured: true, ok: false };
  } catch (error) {
    return { configured: true, ok: false };
  }
}

function durableRateLimitStorageConfigured() {
  return !!((revocationKvConfig().url && revocationKvConfig().token) || rateLimitSqlConfigured());
}

function durableRevocationStorageConfigured() {
  return !!((revocationKvConfig().url && revocationKvConfig().token) || rateLimitSqlConfigured());
}

function rateLimitedMemory(ip, max, bucket) {
  const now = Date.now();
  const attemptKey = `${bucket}:${ip}`;
  const recent = (_attempts.get(attemptKey) || []).filter((t) => now - t < 60000);
  const limited = recent.length >= max;
  recent.push(now);
  _attempts.set(attemptKey, recent);
  if (_attempts.size > 2000) _attempts.clear();
  return limited;
}

async function rateLimited(ip, max = 24, bucket = 'access') {
  const now = Date.now();
  const kvUrl = String(process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
  const kvToken = String(process.env.KV_REST_API_TOKEN || '');
  const kvReady = !!(kvUrl && kvToken && typeof fetch === 'function');
  const sqlReady = rateLimitSqlConfigured();

  // Brez trajnega števca v produkciji ostane fail-closed (varnost).
  if (isProdEnv() && !kvReady && !sqlReady) return true;

  // 1) Poskusi KV/Upstash.
  if (kvReady) {
    try {
      const minBucket = Math.floor(now / 60000);
      const ipHash = crypto.createHash('sha256').update(String(ip || 'anon')).digest('hex').slice(0, 32);
      const key = `roksal:rl:${bucket}:${minBucket}:${ipHash}`;
      const response = await fetch(`${kvUrl}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${kvToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['INCR', key], ['EXPIRE', key, 90]]),
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) {
        const result = await response.json();
        if (!result?.[0]?.error && !result?.[1]?.error) {
          return Number(result?.[0]?.result || 0) > max;
        }
      }
    } catch (e) { /* nadaljuj na SQL */ }
    // KV nedosegljiv/nedelujoč -> poskusi SQL.
    const viaSqlOnKvFailure = await rateLimitedViaSql(ip, max, bucket);
    if (viaSqlOnKvFailure !== null) return viaSqlOnKvFailure;
    // SQL tudi nedosegljiv -> procesni pomnilnik (da uporabniki niso zaklenjeni).
    return rateLimitedMemory(ip, max, bucket);
  }

  // 2) Poskusi PostgreSQL.
  if (sqlReady) {
    const viaSql = await rateLimitedViaSql(ip, max, bucket);
    if (viaSql !== null) return viaSql;
    // SQL nedosegljiv -> procesni pomnilnik.
    return rateLimitedMemory(ip, max, bucket);
  }

  // 3) Lokalni razvoj: procesni pomnilnik.
  return rateLimitedMemory(ip, max, bucket);
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Podpora za zgoščene (hashed) PIN-e in gesla v produkciji:
//   - "sha256$<64hex>" ali "sha256:<64hex>"
//   - "scrypt$<saltHex>$<hashHex>"
//   - navadno besedilo (konstantno-časovna primerjava safeEqual)
function verifySecretCandidate(candidate, configured) {
  const cand = String(candidate ?? '');
  const conf = String(configured ?? '').trim();
  if (!cand || !conf) return false;
  if (conf.startsWith('sha256$') || conf.startsWith('sha256:')) {
    const expectedHex = conf.slice(7).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expectedHex)) return false;
    const actualHex = crypto.createHash('sha256').update(cand, 'utf8').digest('hex');
    return safeEqual(actualHex, expectedHex);
  }
  if (conf.startsWith('scrypt$')) {
    const parts = conf.split('$');
    if (parts.length !== 3) return false;
    try {
      const salt = Buffer.from(parts[1], 'hex');
      const expected = Buffer.from(parts[2], 'hex');
      if (!salt.length || !expected.length) return false;
      const derived = crypto.scryptSync(cand, salt, expected.length);
      return crypto.timingSafeEqual(derived, expected);
    } catch (e) {
      return false;
    }
  }
  return safeEqual(cand, conf);
}

function hasProdSecretConfigured() {
  return !!(process.env.ACCESS_SECRET || process.env.TAJNA_DOSTOPA || process.env.AI_TOKEN_SECRET || process.env.AI_SAFETY_SECRET);
}

function getSecret() {
  // Podpiramo tudi obstoječe slovensko ime TAJNA_DOSTOPA; vrednost mora biti enaka v vseh produkcijskih instancah.
  return process.env.ACCESS_SECRET || process.env.TAJNA_DOSTOPA || process.env.AI_TOKEN_SECRET || process.env.AI_SAFETY_SECRET || _PROCESS_EPHEMERAL_SECRET;
}

function signDetachedHmac(dataStr) {
  return crypto.createHmac('sha256', getSecret()).update(String(dataStr || '')).digest('base64url');
}

function verifyDetachedHmac(dataStr, sig) {
  if (!dataStr || !sig) return false;
  const expected = signDetachedHmac(dataStr);
  return safeEqual(String(sig), expected);
}

function parseInstallers() {
  const devFallback = (!isProdEnv() && process.env.ROKSAL_DISABLE_DEV_DEFAULTS !== '1')
    ? '1010:Igor Lozar,2020:Marko,3030:Matej,4040:Tilen,5050:Viktor'
    : '';
  const raw = String(process.env.INSTALLER_PINS !== undefined ? process.env.INSTALLER_PINS : devFallback);
  const out = [];
  for (const part of raw.split(',')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const pin = part.slice(0, idx).trim();
    const name = part.slice(idx + 1).trim();
    if (pin && name) out.push({ pin, name });
  }
  return out;
}

function parseOfficeEmails() {
  const raw = String(process.env.GOOGLE_OFFICE_EMAILS || '');
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function parseInstallerEmails() {
  const raw = String(process.env.GOOGLE_INSTALLER_EMAILS || '');
  const out = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx > 0) {
      const email = trimmed.slice(0, idx).trim().toLowerCase();
      const name = trimmed.slice(idx + 1).trim();
      if (email) out.push({ email, name: name || email });
    } else {
      out.push({ email: trimmed.toLowerCase(), name: trimmed.split('@')[0] });
    }
  }
  return out;
}

function matchesEmailRule(email, rules) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return false;
  const domain = '@' + clean.split('@').pop();
  return rules.some((r) => (r.startsWith('@') ? r === domain : r === clean));
}

function resolveGoogleRole(email, displayName, requestedTarget = 'auto') {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const officeRules = parseOfficeEmails();
  const installerRules = parseInstallerEmails();
  const isOffice = matchesEmailRule(cleanEmail, officeRules);
  const instHit = installerRules.find((x) => (x.email.startsWith('@') ? ('@' + cleanEmail.split('@').pop()) === x.email : x.email === cleanEmail));

  if (requestedTarget === 'pisarna') {
    if (!isOffice) return { error: 'office_not_authorized' };
    return { role: 'pisarna', name: displayName || cleanEmail };
  }
  if (requestedTarget === 'monter') {
    if (!instHit) return { error: 'installer_not_authorized' };
    return { role: 'monter', name: instHit.name || displayName || 'Monter' };
  }
  if (requestedTarget === 'stranka') {
    return { role: 'stranka', name: displayName || cleanEmail.split('@')[0] || 'Stranka' };
  }
  // 'auto': Pisarna -> Monter -> Stranka
  if (isOffice) return { role: 'pisarna', name: displayName || cleanEmail };
  if (instHit) return { role: 'monter', name: instHit.name || displayName || 'Monter' };
  return { role: 'stranka', name: displayName || cleanEmail.split('@')[0] || 'Stranka' };
}

function signPortalToken(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyPortalToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.', 2);
  const expected = crypto.createHmac('sha256', getSecret()).update(body).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p || !p.exp || Date.now() > p.exp) return null;
    return p;
  } catch (e) {
    return null;
  }
}

async function isTokenRevoked(token) {
  if (!token) return false;
  if (_revokedTokensLocal.has(String(token))) return true;
  const check = await revocationKv(['GET', revocationKey(token)]);
  if (!check.configured) return isProdEnv(); // brez skupne revocation shrambe produkcijske seje ne veljajo
  if (!check.ok) {
    // Shramba je nastavljena, a nedosegljiva (npr. kvota): ne zakleni vseh uporabnikov,
    // ampak se zanesi na procesni pomnilnik (seje ostanejo veljavne).
    return _revokedTokensLocal.has(String(token));
  }
  return check.value === '1';
}

async function getVerifiedSession(token) {
  const session = verifyPortalToken(String(token || ''));
  if (!session || session.typ || await isTokenRevoked(token)) return null;
  return session;
}

async function revokeSessionToken(token) {
  const clean = String(token || '').trim();
  if (!clean) return { ok: true, skipped: true };
  const payload = verifyPortalToken(clean);
  if (!payload || payload.typ) return { ok: true, skipped: true };
  const ttl = Math.ceil((Number(payload.exp) - Date.now()) / 1000);
  if (ttl <= 0) return { ok: true, skipped: true };
  const result = await revocationKv(['SET', revocationKey(clean), '1', 'EX', ttl]);
  if (!result.configured) {
    if (!isProdEnv()) {
      _revokedTokensLocal.add(clean);
      return { ok: true, durable: false };
    }
    return { ok: false, error: 'Shramba za strežniški preklic seje ni konfigurirana (KV_REST_API_URL/TOKEN).' };
  }
  if (!result.ok) {
    // Shramba nastavljena, a nedosegljiva: lokalni preklic, da odjava še vedno deluje.
    _revokedTokensLocal.add(clean);
    return { ok: true, durable: false };
  }
  return { ok: true, durable: true };
}

function parseCookies(req) {
  const raw = String((req && req.headers && req.headers.cookie) || '');
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
    }
  }
  return out;
}

function isSecureReq(req) {
  const proto = String((req && req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  if (proto === 'https') return true;
  const host = String((req && req.headers && req.headers.host) || '');
  return !host.startsWith('localhost') && !host.startsWith('127.0.0.1');
}

function buildCookieHeader(name, value, { maxAge = 0, path = '/', secure = false } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value || '')}`,
    `Path=${path}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function appendSetCookie(res, cookieStr) {
  const prev = res.getHeader ? res.getHeader('Set-Cookie') : undefined;
  if (!prev) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieStr]);
  }
}

async function getSessionFromReq(req) {
  const cookies = parseCookies(req);
  const auth = String((req && req.headers && req.headers.authorization) || '');
  const token = cookies[SESSION_COOKIE] || (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '');
  if (!token) return null;
  return getVerifiedSession(token);
}

function sanitizeReturnTo(raw) {
  const s = String(raw || '').trim();
  if (!s || !s.startsWith('/') || s.startsWith('//') || /[\r\n\\]/.test(s)) return '/';
  return s.slice(0, 400);
}

function getBaseOrigin(req) {
  if (process.env.APP_ORIGIN && /^https?:\/\//.test(process.env.APP_ORIGIN)) {
    return process.env.APP_ORIGIN.replace(/\/+$/, '');
  }
  const proto = isSecureReq(req) ? 'https' : 'http';
  const host = String((req && req.headers && req.headers.host) || 'localhost:8000').replace(/[^a-zA-Z0-9.:-]/g, '');
  return `${proto}://${host}`;
}

function appendStatusToReturnUrl(returnTo, paramsObj) {
  const clean = sanitizeReturnTo(returnTo);
  const hashIdx = clean.indexOf('#');
  const pathAndQuery = hashIdx >= 0 ? clean.slice(0, hashIdx) : clean;
  const hash = hashIdx >= 0 ? clean.slice(hashIdx) : '';
  const u = new URL(pathAndQuery || '/', 'http://local.roksal');
  for (const [k, v] of Object.entries(paramsObj || {})) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  }
  return u.pathname + u.search + hash;
}

function isGoogleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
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

  const secure = isSecureReq(req);
  const installers = parseInstallers();

  // ---- GET: OAuth 2.0 začetek, OAuth 2.0 povratni klic ali stanje aktivne seje ----
  if (req.method === 'GET') {
    const q = (req.query && typeof req.query === 'object')
      ? req.query
      : Object.fromEntries(new URL(req.url || '/api/access', 'http://localhost').searchParams.entries());

    // 1) Začetek Google OAuth 2.0 + PKCE (S256)
    if (q.oauth === 'google_start') {
      const target = ['auto', 'pisarna', 'monter', 'stranka'].includes(String(q.target || '')) ? String(q.target) : 'auto';
      const returnTo = sanitizeReturnTo(q.return_to || '/');
      if (!isGoogleConfigured()) {
        res.statusCode = 302;
        res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: 'google_not_configured' }));
        return res.end();
      }
      const nonce = crypto.randomBytes(18).toString('base64url');
      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
      const exp = Date.now() + 10 * 60 * 1000;

      const txToken = signPortalToken({ typ: 'oauth_tx', nonce, codeVerifier, target, returnTo, exp });
      const stateToken = signPortalToken({ typ: 'oauth_state', nonce, target, returnTo, exp });
      appendSetCookie(res, buildCookieHeader(OAUTH_TX_COOKIE, txToken, { maxAge: 600, path: '/api/access', secure }));

      const redirectUri = `${getBaseOrigin(req)}/api/access`;
      const authBase = process.env.GOOGLE_OAUTH_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
      const authUrl = new URL(authBase);
      authUrl.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('state', stateToken);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('prompt', 'select_account');

      res.statusCode = 302;
      res.setHeader('Location', authUrl.toString());
      return res.end();
    }

    // 2) Povratni klic iz Googla (?code=...&state=... ali ?error=...)
    if (q.code || q.error || q.state) {
      const statePayload = verifyPortalToken(String(q.state || ''));
      const returnTo = sanitizeReturnTo(statePayload?.returnTo || '/');
      appendSetCookie(res, buildCookieHeader(OAUTH_TX_COOKIE, '', { maxAge: 0, path: '/api/access', secure }));

      if (q.error) {
        res.statusCode = 302;
        res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: String(q.error).slice(0, 48) }));
        return res.end();
      }
      const cookies = parseCookies(req);
      const txPayload = verifyPortalToken(cookies[OAUTH_TX_COOKIE] || '');
      if (!statePayload || statePayload.typ !== 'oauth_state' || !txPayload || txPayload.typ !== 'oauth_tx' || !safeEqual(statePayload.nonce, txPayload.nonce)) {
        res.statusCode = 302;
        res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: 'invalid_state' }));
        return res.end();
      }
      if (!isGoogleConfigured() || !q.code) {
        res.statusCode = 302;
        res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: 'missing_code' }));
        return res.end();
      }

      try {
        const redirectUri = `${getBaseOrigin(req)}/api/access`;
        const tokenUrl = process.env.GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token';
        const form = new URLSearchParams({
          code: String(q.code),
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: txPayload.codeVerifier,
        });
        const tokResp = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
          body: form.toString(),
        });
        const tokJson = await tokResp.json().catch(() => ({}));
        if (!tokResp.ok || !tokJson.access_token) {
          res.statusCode = 302;
          res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: 'token_exchange_failed' }));
          return res.end();
        }

        const userInfoUrl = process.env.GOOGLE_OAUTH_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo';
        const uResp = await fetch(userInfoUrl, {
          headers: { Authorization: `Bearer ${tokJson.access_token}`, Accept: 'application/json' },
        });
        const profile = await uResp.json().catch(() => ({}));
        const email = String(profile.email || '').trim().toLowerCase();
        const emailVerified = profile.email_verified === true || profile.email_verified === 'true';
        if (!uResp.ok || !email || !emailVerified) {
          res.statusCode = 302;
          res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: 'unverified_email' }));
          return res.end();
        }

        const displayName = String(profile.name || profile.given_name || email.split('@')[0]).slice(0, 80);
        const resolved = resolveGoogleRole(email, displayName, statePayload.target || 'auto');
        if (resolved.error) {
          res.statusCode = 302;
          res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: resolved.error, oauth_email: email }));
          return res.end();
        }

        const maxAgeSec = 30 * 24 * 3600; // 30-dnevna Google seja na lastni napravi
        const session = {
          role: resolved.role,
          portal: resolved.role,
          name: resolved.name,
          email,
          sub: String(profile.sub || '').slice(0, 64),
          provider: 'google',
          exp: Date.now() + maxAgeSec * 1000,
        };
        const sessTok = signPortalToken(session);
        appendSetCookie(res, buildCookieHeader(SESSION_COOKIE, sessTok, { maxAge: maxAgeSec, path: '/', secure }));

        const destParams = { oauth_ok: resolved.role };
        if (resolved.role === 'stranka' && !returnTo.includes('#share=') && !returnTo.includes('portal=stranka')) {
          destParams.portal = 'stranka';
        }
        res.statusCode = 302;
        res.setHeader('Location', appendStatusToReturnUrl(returnTo, destParams));
        return res.end();
      } catch (e) {
        res.statusCode = 302;
        res.setHeader('Location', appendStatusToReturnUrl(returnTo, { oauth_err: 'oauth_network_error' }));
        return res.end();
      }
    }

    // 3) Običajen GET /api/access -> vrne konfiguracijo in morebitno aktivno HttpOnly sejo
    //    Imena monterjev se vrnejo IZKLJUČNO avtenticirani Pisarni (brez javnega razkrivanja zaposlenih).
    const activeSession = await getSessionFromReq(req);
    const showRoster = activeSession && activeSession.role === 'pisarna';
    return res.status(200).json({
      ok: true,
      googleConfigured: isGoogleConfigured(),
      session: activeSession || null,
      installers: showRoster ? installers.map((i) => i.name) : [],
      ...(showRoster ? {
        customOfficePassword: !!process.env.OFFICE_PASSWORD,
        customInstallerPins: !!process.env.INSTALLER_PINS,
      } : {}),
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'GET ali POST' });
  if (isProdEnv() && !durableRateLimitStorageConfigured()) {
    return res.status(503).json({ ok: false, error: 'Skupna trajna shramba za varnostne omejitve in preklic sej (KV ali PostgreSQL) ni konfigurirana.' });
  }
  const forwarded = (req.headers && (req.headers['x-forwarded-for'] || req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || req.headers['cf-connecting-ip'])) || '';
  const ip = String(String(forwarded).split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'anon');
  if (await rateLimited(ip, 120, 'access')) return res.status(429).json({ error: 'Preveč zahtevkov – počakajte minuto.' });

  const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (rawBody.length > 32768) return res.status(413).json({ error: 'telo zahteve preveliko' });
  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (e) {
    return res.status(400).json({ error: 'neveljaven JSON' });
  }

  const action = String(body.action || '');
  if (action === 'logout') {
    const cookies = parseCookies(req);
    const auth = String(req.headers?.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : (cookies[SESSION_COOKIE] || '');
    const revocation = await revokeSessionToken(token);
    appendSetCookie(res, buildCookieHeader(SESSION_COOKIE, '', { maxAge: 0, path: '/', secure }));
    if (!revocation.ok) return res.status(503).json({ ok: false, error: revocation.error, cookieCleared: true });
    return res.status(200).json({ ok: true, revoked: !!token && !revocation.skipped, durable: revocation.durable !== false });
  }

  if (action === 'verify') {
    const bearer = String(body.token || '').trim();
    const verified = bearer ? await getVerifiedSession(bearer) : await getSessionFromReq(req);
    if (!verified || verified.typ) return res.status(401).json({ ok: false, error: 'Seja je potekla, zaključena ali ni veljavna.' });
    return res.status(200).json({ ok: true, session: verified });
  }

  if (action === 'login.office') {
    if (await rateLimited(ip, 8, 'login:office')) return res.status(429).json({ ok: false, error: 'Preveč poskusov prijave v Pisarno. Poskusite znova čez minuto.' });
    if (isProdEnv() && !hasProdSecretConfigured()) {
      return res.status(503).json({ ok: false, error: 'V produkciji obvezno nastavite ACCESS_SECRET.' });
    }
    const devPass = (!isProdEnv() && process.env.ROKSAL_DISABLE_DEV_DEFAULTS !== '1') ? 'roksal-kranj' : '';
    const officePass = String(process.env.GESLO_PISARNICE || process.env.OFFICE_PASSWORD || devPass).trim();
    if (!officePass) {
      return res.status(503).json({ ok: false, error: 'Geslo pisarne v produkciji ni nastavljeno — prijavite se z Googlom ali nastavite OFFICE_PASSWORD.' });
    }
    const candidate = String(body.password || '').trim();
    if (!verifySecretCandidate(candidate, officePass)) {
      return res.status(401).json({ ok: false, error: 'Napačno geslo pisarne.' });
    }
    const maxAgeSec = 12 * 3600;
    const exp = Date.now() + maxAgeSec * 1000;
    const session = { role: 'pisarna', portal: 'pisarna', name: String(body.name || 'Pisarna Kranj').slice(0, 60), provider: 'password', exp };
    const token = signPortalToken(session);
    appendSetCookie(res, buildCookieHeader(SESSION_COOKIE, token, { maxAge: maxAgeSec, path: '/', secure }));
    return res.status(200).json({ ok: true, session, token, installers: installers.map((i) => i.name) });
  }

  if (action === 'login.installer') {
    if (await rateLimited(ip, 8, 'login:installer')) return res.status(429).json({ ok: false, error: 'Preveč poskusov prijave monterja. Poskusite znova čez minuto.' });
    if (isProdEnv() && !hasProdSecretConfigured()) {
      return res.status(503).json({ ok: false, error: 'V produkciji obvezno nastavite ACCESS_SECRET.' });
    }
    if (!installers.length) {
      return res.status(503).json({ ok: false, error: 'PIN kode monterjev v produkciji niso nastavljene — uporabite Google prijavo ali nastavite INSTALLER_PINS.' });
    }
    const pin = String(body.pin || '').trim();
    const hit = installers.find((i) => verifySecretCandidate(pin, i.pin));
    if (!hit) {
      return res.status(401).json({ ok: false, error: 'Neveljaven PIN monterja.' });
    }
    const maxAgeSec = 12 * 3600;
    const exp = Date.now() + maxAgeSec * 1000;
    const session = { role: 'monter', portal: 'monter', name: hit.name, provider: 'pin', exp };
    const token = signPortalToken(session);
    appendSetCookie(res, buildCookieHeader(SESSION_COOKIE, token, { maxAge: maxAgeSec, path: '/', secure }));
    return res.status(200).json({ ok: true, session, token });
  }

  return res.status(400).json({ error: 'neznan action' });
};

module.exports.signPortalToken = signPortalToken;
module.exports.verifyPortalToken = verifyPortalToken;
module.exports.signDetachedHmac = signDetachedHmac;
module.exports.verifyDetachedHmac = verifyDetachedHmac;
module.exports.verifySecretCandidate = verifySecretCandidate;
module.exports.isProdEnv = isProdEnv;
module.exports.getSessionFromReq = getSessionFromReq;
module.exports.revokeSessionToken = revokeSessionToken;
module.exports.isTokenRevoked = isTokenRevoked;
module.exports.resolveGoogleRole = resolveGoogleRole;
module.exports.originAllowed = originAllowed;
module.exports.requestOriginAllowed = requestOriginAllowed;
module.exports.rateLimited = rateLimited;
module.exports.durableRateLimitStorageConfigured = durableRateLimitStorageConfigured;
module.exports.durableRevocationStorageConfigured = durableRevocationStorageConfigured;
