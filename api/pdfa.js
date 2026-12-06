// Vercel funkcija: strežniški PDF/A-2b (arhivski dokument s podpisnim poljem).
// Vhod: JSON { title, author, pages: [{ w, h, items[] }] } – mm enote.
// Varnost: dovoljeni izvori (kot AI posrednik), hitrostna vrata, omejitev velikosti.
const { buildPDFA } = require('../js/pdfa.cjs');

const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '');
}
const _b = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const recent = (_b.get(ip) || []).filter((t) => now - t < 60000);
  const limited = recent.length >= 6;
  recent.push(now);
  _b.set(ip, recent);
  if (_b.size > 2000) _b.clear();
  return limited;
}

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin && !originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'samo POST' });

  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (raw.length > 900000) return res.status(413).json({ error: 'telo zahteve preveliko' });
  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'anon');
  if (rateLimited(ip)) return res.status(429).json({ error: 'Preveč zahtevkov za PDF – poskusite čez minuto.' });

  let spec;
  try { spec = JSON.parse(raw); } catch (e) { return res.status(400).json({ error: 'neveljaven JSON' }); }
  if (!spec || !Array.isArray(spec.pages) || !spec.pages.length || spec.pages.length > 120) {
    return res.status(400).json({ error: 'pričakujem 1–120 strani (pages)' });
  }
  try {
    const bytes = buildPDFA({
      title: String(spec.title || 'Dokumentacija').slice(0, 120),
      author: String(spec.author || 'Roksal WPC Studio').slice(0, 120),
      pages: spec.pages.map(pg => ({
        w: +pg.w || 297, h: +pg.h || 210,
        items: (pg.items || []).slice(0, 4000),
      })),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="dokumentacija-pdfa.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(Buffer.from(bytes));
  } catch (e) {
    return res.status(500).json({ error: 'izdelava PDF/A ni uspela: ' + String(e && e.message || e).slice(0, 160) });
  }
};
