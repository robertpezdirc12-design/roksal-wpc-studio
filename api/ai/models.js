// Vercel serverless funkcija: modeli, ki jih posrednik DEJANSKO sprejme (allowlist).
// Ne razkrivamo celotnih seznamov ponudnikov – le modele, dovoljene za klice.
const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '');
}
const MODEL_ALLOWLIST = {
  kado: ['kado'],
  crow: ['nemotron-3.5-super-vl:free', 'nemotron-3.5-bolt-e4b:free'],
};

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin && !originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({ kado: MODEL_ALLOWLIST.kado, crow: MODEL_ALLOWLIST.crow, allowlist: true });
};
