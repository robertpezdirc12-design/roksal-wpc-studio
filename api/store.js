// Vercel funkcija: strežniška hramba projektov (večuporabniškost).
// Če DATABASE_URL ni nastavljen, vrne 501 (aplikacija deluje lokalno naprej).
// Varnost: dovoljeni izvori, hitrostna vrata; pripravljeno za seje (vloga v bazi).
const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '');
}
const _b = new Map();
function rateLimited(ip, max = 30) {
  const now = Date.now();
  const recent = (_b.get(ip) || []).filter((t) => now - t < 60000);
  const limited = recent.length >= max;
  recent.push(now);
  _b.set(ip, recent);
  if (_b.size > 2000) _b.clear();
  return limited;
}

function getPool() {
  if (!process.env.DATABASE_URL) return null;
  try {
    // pg je vezan v času gradnje (npm install); če ga ni, ostanemo brez baze
    return require('pg');
  } catch (e) { return null; }
}

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin && !originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'anon');
  if (rateLimited(ip)) return res.status(429).json({ error: 'Preveč zahtevkov – poskusite čez minuto.' });

  const pg = getPool();
  const { Client } = pg || {};
  if (!pg || !process.env.DATABASE_URL) {
    return res.status(501).json({
      configured: false,
      message: 'Strežniška hramba ni nastavljena (DATABASE_URL). Projekti se shranjujejo lokalno (IndexedDB).',
      schema: 'docs/postgres-schema.sql',
    });
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    if (req.method === 'GET') {
      // zdravstveno stanje + štetje projektov (brez vsebin)
      const r = await client.query('SELECT count(*)::int AS n FROM projects WHERE deleted = false');
      return res.status(200).json({ configured: true, projects: r.rows[0].n, ok: true });
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const action = String(body.action || 'project.upsert');
      if (action === 'project.upsert') {
        const p = body.project || {};
        if (!p.id || !p.name) return res.status(400).json({ error: 'pričakujem project.id in project.name' });
        await client.query(
          `INSERT INTO projects (id, org_id, name, number, state_json, schema_ver, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())
           ON CONFLICT (id) DO UPDATE SET name = $3, number = $4, state_json = $5, schema_ver = $6, updated_at = now()`,
          [String(p.id).slice(0, 64), String(p.orgId || 'default'), String(p.name).slice(0, 200), String(p.number || '').slice(0, 64), JSON.stringify(p.state || {}), +p.schemaVer || 2]
        );
        await client.query('INSERT INTO audit_log (org_id, action, object) VALUES ($1, $2, $3)', [String(p.orgId || 'default'), 'project.upsert', String(p.id).slice(0, 64)]);
        return res.status(200).json({ ok: true, saved: p.id });
      }
      if (action === 'project.list') {
        const r = await client.query('SELECT id, name, number, updated_at FROM projects WHERE deleted = false ORDER BY updated_at DESC LIMIT 50');
        return res.status(200).json({ ok: true, projects: r.rows });
      }
      return res.status(400).json({ error: 'neznan action: ' + action.slice(0, 40) });
    }
    return res.status(405).json({ error: 'GET ali POST' });
  } catch (e) {
    return res.status(500).json({ error: 'napaka baze: ' + String(e && e.message || e).slice(0, 160) });
  } finally {
    await client.end().catch(() => {});
  }
};
