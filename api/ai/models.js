// Vercel serverless funkcija: modeli, ki jih posrednik DEJANSKO sprejme (allowlist).
// Ne razkrivamo celotnih seznamov ponudnikov – le modele, dovoljene za klice.
const PROD_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+-[a-z0-9]+\.e2b\.app$/;

function originAllowed(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (PROD_ORIGIN_RE.test(origin)) return true;
  if (!process.env.VERCEL && PREVIEW_ORIGIN_RE.test(origin)) return true;
  const appOrigin = (process.env.APP_ORIGIN || '').trim();
  return !!appOrigin && origin === appOrigin;
}

const MODEL_ALLOWLIST = {
  kado: ['kado', 'kado-overflow'],
  crow: ['nemotron-3.5-bolt-e4b:free', 'nemotron-3.5-super-vl:free'],
};

module.exports = async function handler(req, res) {
  const h = (req && req.headers) || {};
  const origin = h.origin;
  if (origin) {
    if (!originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (String(h['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
    return res.status(403).json({ error: 'nedovoljen izvor' });
  }
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.status(200).json({ kado: MODEL_ALLOWLIST.kado, crow: MODEL_ALLOWLIST.crow, allowlist: true });
};
