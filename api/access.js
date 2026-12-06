// Vercel funkcija: ločeno preverjanje dostopa za Pisarno (geslo) in Monterje (osebni PIN)
// z varno primerjavo v konstantnem času in HMAC-SHA256 sejnimi žetoni (brez razkritja skrivnosti odjemalcu).
const crypto = require('crypto');

const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '')) return true;
  const extra = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}

const _attempts = new Map();
function rateLimited(ip, max = 18) {
  const now = Date.now();
  const recent = (_attempts.get(ip) || []).filter((t) => now - t < 60000);
  const limited = recent.length >= max;
  recent.push(now);
  _attempts.set(ip, recent);
  if (_attempts.size > 2000) _attempts.clear();
  return limited;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function getSecret() {
  return process.env.ACCESS_SECRET || process.env.AI_TOKEN_SECRET || process.env.AI_SAFETY_SECRET || 'roksal-woodcore-portal-secret-v1';
}

function parseInstallers() {
  const raw = String(process.env.INSTALLER_PINS || '1010:Igor Lozar,2020:Marko,3030:Matej,4040:Tilen,5050:Viktor');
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

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin && !originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();

  const installers = parseInstallers();
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      installers: installers.map((i) => i.name),
      customOfficePassword: !!process.env.OFFICE_PASSWORD,
      customInstallerPins: !!process.env.INSTALLER_PINS,
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'GET ali POST' });
  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'anon');
  if (rateLimited(ip)) return res.status(429).json({ error: 'Preveč poskusov prijave – počakajte minuto.' });

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (e) {
    return res.status(400).json({ error: 'neveljaven JSON' });
  }

  const action = String(body.action || '');
  if (action === 'verify') {
    const verified = verifyPortalToken(String(body.token || ''));
    if (!verified) return res.status(401).json({ ok: false, error: 'seja je potekla ali ni veljavna' });
    return res.status(200).json({ ok: true, session: verified });
  }

  if (action === 'login.office') {
    const officePass = String(process.env.OFFICE_PASSWORD || 'roksal-kranj');
    const candidate = String(body.password || '').trim();
    if (!safeEqual(candidate, officePass)) {
      return res.status(401).json({ ok: false, error: 'Napačno geslo pisarne.' });
    }
    const exp = Date.now() + 12 * 3600 * 1000;
    const session = { role: 'pisarna', name: String(body.name || 'Pisarna Kranj').slice(0, 60), exp };
    return res.status(200).json({ ok: true, session, token: signPortalToken(session) });
  }

  if (action === 'login.installer') {
    const pin = String(body.pin || '').trim();
    const hit = installers.find((i) => safeEqual(pin, i.pin));
    if (!hit) {
      return res.status(401).json({ ok: false, error: 'Neveljaven PIN monterja.' });
    }
    const exp = Date.now() + 12 * 3600 * 1000;
    const session = { role: 'monter', name: hit.name, exp };
    return res.status(200).json({ ok: true, session, token: signPortalToken(session) });
  }

  return res.status(400).json({ error: 'neznan action' });
};
module.exports.verifyPortalToken = verifyPortalToken;
