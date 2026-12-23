// Vercel serverless funkcija: stanje AI ponudnikov (brez razkritja ključev in brez ACAO: *).
const PROD_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+-[a-z0-9]+\.e2b\.app$/;

function originAllowed(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (PROD_ORIGIN_RE.test(origin)) return true;
  if (!process.env.VERCEL && PREVIEW_ORIGIN_RE.test(origin)) return true;
  const appOrigin = (process.env.APP_ORIGIN || '').trim();
  return !!appOrigin && origin === appOrigin;
}

function isTrustedCaller(req) {
  const h = (req && req.headers) || {};
  if (h.origin) return originAllowed(h.origin);
  if (String(h['sec-fetch-site'] || '').toLowerCase() === 'same-origin') return true;
  if (typeof h.referer === 'string') {
    try {
      const u = new URL(h.referer);
      if (originAllowed(u.origin)) return true;
    } catch (e) { /* neveljaven referer */ }
  }
  const host = String(h.host || '').toLowerCase();
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return true;
  return false;
}

module.exports = async function handler(req, res) {
  const origin = req && req.headers && req.headers.origin;
  if (origin) {
    if (!originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'no-store');
  const trusted = isTrustedCaller(req);
  const out = { ok: true, sanitize: true, commit: process.env.VERCEL_GIT_COMMIT_SHA || null };
  if (trusted) {
    out.providers = {
      munito: !!process.env.MUNITO_API_KEY,
      kado: !!process.env.KADO_API_KEY,
      bytez: !!process.env.BYTEZ_API_KEY,
      crow: !!process.env.CROW_API_KEY,
    };
  }
  return res.status(200).json(out);
};
