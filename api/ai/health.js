// Vercel serverless funkcija: stanje AI ponudnikov (brez razkritja ključev in brez ACAO: *).
// Za zaupanja vredne klicatelje podpira tudi ?probe=1 (hiter 3s živi test vsakega ključa; brez skrivnosti).
const crypto = require('crypto');

const PROD_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+-[a-z0-9]+\.e2b\.app$/;
const _probeBuckets = new Map();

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

function probeRateLimited(ip) {
  const now = Date.now();
  const recent = (_probeBuckets.get(ip) || []).filter((t) => now - t < 60000);
  const limited = recent.length >= 6;
  recent.push(now);
  _probeBuckets.set(ip, recent);
  if (_probeBuckets.size > 1000) _probeBuckets.clear();
  return limited;
}

function scrubSecret(msg, secret) {
  let s = String(msg || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (secret && secret.length >= 6) s = s.split(secret).join('***');
  return s;
}

function wantsProbe(req) {
  if (req && req.query && String(req.query.probe) === '1') return true;
  const raw = String((req && req.url) || '');
  const qIdx = raw.indexOf('?');
  if (qIdx < 0) return false;
  try {
    return new URLSearchParams(raw.slice(qIdx + 1)).get('probe') === '1';
  } catch (e) {
    return false;
  }
}

async function probeOne(name, cfg, ip) {
  if (!cfg.key) {
    return { configured: false, ok: false, status: 503, model: cfg.model, latencyMs: 0, errorShort: 'ključ ni nastavljen' };
  }
  const t0 = Date.now();
  const payload = {
    model: cfg.model,
    messages: [{ role: 'user', content: 'Odgovori z eno besedo: OK' }],
    max_tokens: 4,
  };
  if (cfg.needsSid) {
    const salt = process.env.AI_TOKEN_SECRET || process.env.ACCESS_SECRET || cfg.key;
    payload.safety_identifier = 'rk_' + crypto.createHmac('sha256', salt).update(`${ip}|probe`).digest('hex').slice(0, 32);
  }
  const doPost = async (authVal) => fetch(cfg.url, {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) RoksalWPCStudio/1.0',
      'Content-Type': 'application/json',
      Authorization: authVal,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(4500),
  });
  try {
    let resp = await doPost('Bearer ' + cfg.key);
    let authMode = 'bearer';
    if (name === 'bytez' && resp.status === 401) {
      resp = await doPost(cfg.key);
      authMode = 'raw';
    }
    const latencyMs = Date.now() - t0;
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      return { configured: true, ok: true, status: resp.status, model: cfg.model, latencyMs, authMode, inAuto: cfg.inAuto !== false };
    }
    const rawMsg = (data && data.error && (data.error.message || data.error)) || data?.message || resp.statusText || 'napaka';
    return {
      configured: true,
      ok: false,
      status: resp.status,
      model: cfg.model,
      latencyMs,
      authMode,
      inAuto: cfg.inAuto !== false,
      errorShort: scrubSecret(rawMsg, cfg.key),
    };
  } catch (e) {
    const latencyMs = Date.now() - t0;
    const isTimeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return {
      configured: true,
      ok: false,
      status: isTimeout ? 504 : 502,
      model: cfg.model,
      latencyMs,
      inAuto: cfg.inAuto !== false,
      errorShort: isTimeout ? 'timeout (>4.5 s)' : scrubSecret(e && e.message ? e.message : e, cfg.key),
    };
  }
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
    if (wantsProbe(req)) {
      const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || (req.headers && req.headers['x-real-ip']) || 'anon');
      if (probeRateLimited(ip)) {
        return res.status(429).json({ error: 'Preveč diagnostičnih preverjanj – poskusite čez minuto.' });
      }
      const munitoBase = (process.env.MUNITO_BASE_URL || 'https://api.eu.munito.ai/inference/v1').replace(/\/+$/, '');
      const targets = [
        ['kado', { url: 'https://api.kado.so/v1/chat/completions', key: process.env.KADO_API_KEY || '', model: 'kado', needsSid: true, inAuto: true }],
        ['crow', { url: 'https://crowllm.com/v1/chat/completions', key: process.env.CROW_API_KEY || '', model: 'nemotron-3.5-bolt-e4b:free', needsSid: false, inAuto: true }],
        ['munito', { url: `${munitoBase}/chat/completions`, key: process.env.MUNITO_API_KEY || '', model: 'deepseek-ai/deepseek-v4.1-flash-1214', needsSid: false, inAuto: true }],
        ['bytez', { url: 'https://api.bytez.com/models/v2/openai/v1/chat/completions', key: process.env.BYTEZ_API_KEY || '', model: 'Qwen/Qwen3-4B', needsSid: false, inAuto: false }],
      ];
      const entries = await Promise.all(targets.map(async ([name, cfg]) => [name, await probeOne(name, cfg, ip)]));
      out.probe = Object.fromEntries(entries);
      const firstOk = entries.find(([, r]) => r.ok && r.inAuto !== false) || entries.find(([, r]) => r.ok);
      out.activeProvider = firstOk ? firstOk[0] : null;
    }
  }
  return res.status(200).json(out);
};
