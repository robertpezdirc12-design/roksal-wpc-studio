// Vercel funkcija: strežniška hramba projektov in deljivih povezav za stranke.
// Če DATABASE_URL ni nastavljen, projekti vrnejo 501 (aplikacija deluje lokalno v IndexedDB),
// medtem ko deljive povezave (#share=...) delujejo samostojno prek URL žetona in toplega predpomnilnika.
const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '');
}
const _b = new Map();
const _shares = new Map(); // topli predpomnilnik deljivih pogledov in odzivov strank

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

  // Branje deljive povezave (?share=id) iz toplega predpomnilnika ali baze
  const shareQueryId = req.query && req.query.share ? String(req.query.share).slice(0, 64) : '';
  if (req.method === 'GET' && shareQueryId && _shares.has(shareQueryId)) {
    return res.status(200).json({ ok: true, share: _shares.get(shareQueryId) });
  }

  const body = req.method === 'POST'
    ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
    : {};
  const action = req.method === 'POST' ? String(body.action || 'project.upsert') : '';

  // Shranjevanje deljivega pogleda, stanja prodajnega toka (sent → viewed → signed → paid) in odziva stranke
  const SHARE_ACTIONS = ['share.save', 'share.feedback', 'share.viewed', 'share.sign', 'share.paid'];
  if (req.method === 'POST' && SHARE_ACTIONS.includes(action)) {
    const shareId = String(body.shareId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!shareId) return res.status(400).json({ error: 'manjka shareId' });
    const nowIso = new Date().toISOString();
    const prev = _shares.get(shareId) || { shareId, feedback: [] };

    if (action === 'share.save') {
      const snapIn = body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : {};
      const prevFlow = prev.quoteFlow || snapIn.quoteFlow || {};
      const quoteFlow = {
        status: prevFlow.status && prevFlow.status !== 'draft' ? prevFlow.status : 'sent',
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
        updatedAt: nowIso,
        quoteFlow,
        feedback: prev.feedback && prev.feedback.length ? prev.feedback : (snapIn.feedback || []),
      };
      _shares.set(shareId, snap);
      if (_shares.size > 500) _shares.delete(_shares.keys().next().value);
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, shareId, quoteFlow, mode: 'edge-ephemeral' });
    } else if (action === 'share.viewed') {
      const qf = prev.quoteFlow || { status: 'sent', sentAt: prev.createdAt || nowIso, viewedCount: 0 };
      qf.viewedCount = (qf.viewedCount || 0) + 1;
      qf.firstViewedAt = qf.firstViewedAt || nowIso;
      qf.lastViewedAt = nowIso;
      if (!qf.status || qf.status === 'draft' || qf.status === 'sent') qf.status = 'viewed';
      prev.quoteFlow = qf;
      prev.updatedAt = nowIso;
      _shares.set(shareId, prev);
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode: 'edge-ephemeral' });
    } else if (action === 'share.sign') {
      const sigIn = body.signature && typeof body.signature === 'object' ? body.signature : {};
      const signerName = String(sigIn.signerName || 'Stranka').slice(0, 120);
      const comment = String(sigIn.comment || '').slice(0, 1000);
      const sigData = String(sigIn.sigData || '').slice(0, 48000); // PNG dataURL ali SVG podpis
      const arabaEur = Number(sigIn.arabaEur || 0) || 0;
      const arabaPct = Number(sigIn.arabaPct || 30) || 30;
      const arabaMethod = sigIn.arabaMethod === 'stripe' ? 'stripe' : 'upn';
      const paidNow = !!sigIn.paidNow;
      const qf = prev.quoteFlow || { sentAt: prev.createdAt || nowIso, viewedCount: 1, firstViewedAt: nowIso };
      qf.status = paidNow ? 'paid' : 'signed';
      qf.signedAt = nowIso;
      if (paidNow) qf.paidAt = nowIso;
      qf.signature = { signerName, comment, sigData, arabaEur, arabaPct, arabaMethod, signedAt: nowIso };
      prev.quoteFlow = qf;
      const fbEntry = {
        author: signerName,
        status: 'approved',
        comment: comment || `Podpisana ponudba · araba ${arabaPct} % (${arabaEur.toFixed(2).replace('.', ',')} € · ${arabaMethod === 'stripe' ? 'Stripe' : 'UPN TRR'})`,
        iso: nowIso,
        signed: true,
      };
      prev.feedback = [...(prev.feedback || []), fbEntry].slice(-50);
      prev.updatedAt = nowIso;
      _shares.set(shareId, prev);
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode: 'edge-ephemeral' });
    } else if (action === 'share.paid') {
      const qf = prev.quoteFlow || { sentAt: prev.createdAt || nowIso };
      qf.status = 'paid';
      qf.paidAt = nowIso;
      qf.paidRef = String(body.paidRef || 'Potrjeno plačilo arabe').slice(0, 160);
      prev.quoteFlow = qf;
      prev.updatedAt = nowIso;
      _shares.set(shareId, prev);
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, shareId, quoteFlow: qf, mode: 'edge-ephemeral' });
    } else if (action === 'share.feedback') {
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
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, shareId, feedbackCount: prev.feedback.length, mode: 'edge-ephemeral' });
    }
  }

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
      if (shareQueryId) {
        const rs = await client.query('SELECT state_json FROM projects WHERE id = $1 AND deleted = false', ['share_' + shareQueryId]);
        if (!rs.rows.length) return res.status(404).json({ error: 'povezava ni najdena' });
        return res.status(200).json({ ok: true, share: rs.rows[0].state_json });
      }
      const r = await client.query('SELECT count(*)::int AS n FROM projects WHERE deleted = false');
      return res.status(200).json({ configured: true, projects: r.rows[0].n, ok: true });
    }
    if (req.method === 'POST') {
      if (SHARE_ACTIONS.includes(action)) {
        const shareId = String(body.shareId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
        let snap = _shares.get(shareId) || body.snapshot || {};
        if (action !== 'share.save') {
          // Združi z obstoječim zapisom v Postgresu, če je bila instanca hladna
          const existing = await client.query('SELECT state_json FROM projects WHERE id = $1 AND deleted = false', ['share_' + shareId]);
          if (existing.rows.length && existing.rows[0].state_json) {
            const dbSnap = typeof existing.rows[0].state_json === 'string' ? JSON.parse(existing.rows[0].state_json) : existing.rows[0].state_json;
            snap = { ...dbSnap, ...snap, quoteFlow: { ...(dbSnap.quoteFlow || {}), ...(snap.quoteFlow || {}) } };
            _shares.set(shareId, snap);
          }
        }
        await client.query(
          `INSERT INTO projects (id, org_id, name, number, state_json, schema_ver, updated_at)
           VALUES ($1, 'share', $2, $3, $4, 2, now())
           ON CONFLICT (id) DO UPDATE SET state_json = $4, updated_at = now()`,
          ['share_' + shareId, String(snap.project?.name || 'Deljeni pogled').slice(0, 200), shareId, JSON.stringify(snap)]
        );
        return res.status(200).json({ ok: true, shareId, quoteFlow: snap.quoteFlow || null, mode: 'postgres' });
      }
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
