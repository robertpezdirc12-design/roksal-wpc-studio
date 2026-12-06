// Vercel funkcija: strežniška hramba projektov in deljivih povezav za stranke.
// Če DATABASE_URL ni nastavljen, projekti vrnejo 501 (aplikacija deluje lokalno v IndexedDB),
// medtem ko deljive povezave (#share=...) delujejo samostojno prek URL žetona in toplega predpomnilnika.
const { getSessionFromReq } = require('./access.js');

const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '')) return true;
  const extra = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}
const _b = new Map();
const _shares = new Map(); // topli predpomnilnik deljivih pogledov in odzivov strank
const _inquiries = new Map(); // povpraševanja strank iz WoodCore konfiguratorja -> Pisarna
const _workorders = new Map(); // tehnični delovni nalogi (brez cen!) -> Monter

const FINANCIAL_KEYS = new Set([
  'cena', 'total', 'net', 'ddv', 'offer', 'araba', 'arabaEur', 'arabaPct',
  'price', 'stripeUrl', 'iban', 'sov', 'quoteFlow', 'priceDelta',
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
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'anon');
  if (rateLimited(ip)) return res.status(429).json({ error: 'Preveč zahtevkov – poskusite čez minuto.' });

  // Branje deljive povezave (?share=id) ali delovnega naloga monterja (?nalog=id) iz toplega predpomnilnika
  const shareQueryId = req.query && req.query.share ? String(req.query.share).slice(0, 64) : '';
  if (req.method === 'GET' && shareQueryId && _shares.has(shareQueryId)) {
    return res.status(200).json({ ok: true, share: _shares.get(shareQueryId) });
  }
  const nalogQueryId = req.query && req.query.nalog ? String(req.query.nalog).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
  if (req.method === 'GET' && nalogQueryId && _workorders.has(nalogQueryId)) {
    return res.status(200).json({ ok: true, workorder: stripFinancials(_workorders.get(nalogQueryId)) });
  }

  let body = {};
  if (req.method === 'POST') {
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    } catch (e) {
      return res.status(400).json({ error: 'neveljaven JSON' });
    }
  }
  const action = req.method === 'POST' ? String(body.action || 'project.upsert') : '';
  const callerSess = getSessionFromReq(req);

  // ---- Osebni projekti preverjene stranke (Google OAuth HttpOnly seja) ----
  if (req.method === 'POST' && action === 'customer.my_items') {
    const verifiedEmail = callerSess && callerSess.email ? String(callerSess.email).trim().toLowerCase() : '';
    if (!verifiedEmail) {
      return res.status(401).json({ ok: false, error: 'Prijavite se z Googlom za pregled svojih projektov.' });
    }
    const myInquiries = [..._inquiries.values()]
      .filter((inq) => String(inq.verifiedEmail || inq.email || '').trim().toLowerCase() === verifiedEmail)
      .reverse();
    const myQuotes = [..._shares.values()]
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
      }))
      .reverse();
    return res.status(200).json({ ok: true, email: verifiedEmail, inquiries: myInquiries, quotes: myQuotes });
  }

  // ---- Povpraševanja strank (Stranka -> Pisarna) ----
  const INQUIRY_ACTIONS = ['inquiry.submit', 'inquiry.list', 'inquiry.status'];
  if (req.method === 'POST' && INQUIRY_ACTIONS.includes(action)) {
    const nowIso = new Date().toISOString();
    if (action === 'inquiry.submit') {
      const inqIn = body.inquiry && typeof body.inquiry === 'object' ? body.inquiry : {};
      const customerName = String(inqIn.customerName || '').trim().slice(0, 120);
      const phone = String(inqIn.phone || '').trim().slice(0, 60);
      if (!customerName || !phone) {
        return res.status(400).json({ error: 'Vpišite ime in telefonsko številko za kontakt.' });
      }
      const inquiryId = String(inqIn.id || ('POV-' + Math.random().toString(36).slice(2, 6).toUpperCase() + '-' + Date.now().toString(36).slice(-3).toUpperCase())).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      const verifiedEmail = callerSess && callerSess.email ? String(callerSess.email).trim().toLowerCase() : '';
      const record = {
        id: inquiryId,
        createdAt: nowIso,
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
        lengthMm: Math.max(300, Math.min(100000, Number(inqIn.lengthMm) || 5000)),
        widthOrHeightMm: Math.max(300, Math.min(50000, Number(inqIn.widthOrHeightMm) || 3000)),
        existingPosts: !!inqIn.existingPosts,
        wantMontage: inqIn.wantMontage !== false,
        note: String(inqIn.note || '').trim().slice(0, 1000),
      };
      _inquiries.set(inquiryId, record);
      if (_inquiries.size > 300) _inquiries.delete(_inquiries.keys().next().value);
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, inquiry: record, mode: 'edge-ephemeral' });
      body._inquiryRecord = record;
    } else if (action === 'inquiry.list') {
      if (!process.env.DATABASE_URL) {
        return res.status(200).json({ ok: true, inquiries: [..._inquiries.values()].reverse() });
      }
    } else if (action === 'inquiry.status') {
      const id = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      const st = String(body.status || 'v obdelavi').slice(0, 40);
      if (_inquiries.has(id)) {
        const cur = _inquiries.get(id);
        cur.status = st;
        cur.updatedAt = nowIso;
        _inquiries.set(id, cur);
      }
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, id, status: st });
    }
  }

  // ---- Delovni nalogi za monterje (Pisarna <-> Monter, STROGO BREZ CEN!) ----
  const WO_ACTIONS = ['workorder.save', 'workorder.list', 'workorder.get', 'workorder.complete'];
  if (req.method === 'POST' && WO_ACTIONS.includes(action)) {
    const nowIso = new Date().toISOString();
    if (action === 'workorder.save') {
      const woIn = stripFinancials(body.workorder && typeof body.workorder === 'object' ? body.workorder : {});
      const woId = String(woIn.id || ('DN-' + Date.now().toString(36).toUpperCase())).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      const prevWo = _workorders.get(woId) || {};
      const cleanWo = stripFinancials({
        ...prevWo,
        ...woIn,
        id: woId,
        installer: String(woIn.installer || prevWo.installer || 'Igor Lozar').slice(0, 80),
        status: String(woIn.status || prevWo.status || 'dodeljen').slice(0, 40),
        updatedAt: nowIso,
        createdAt: prevWo.createdAt || nowIso,
      });
      _workorders.set(woId, cleanWo);
      if (_workorders.size > 300) _workorders.delete(_workorders.keys().next().value);
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, workorder: cleanWo, mode: 'edge-ephemeral' });
      body._woRecord = cleanWo;
    } else if (action === 'workorder.get') {
      const woId = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      if (_workorders.has(woId)) return res.status(200).json({ ok: true, workorder: stripFinancials(_workorders.get(woId)) });
      if (!process.env.DATABASE_URL) return res.status(404).json({ error: 'Delovni nalog ni najden.' });
    } else if (action === 'workorder.list') {
      const inst = String(body.installer || '').trim().toLowerCase();
      if (!process.env.DATABASE_URL) {
        const list = [..._workorders.values()]
          .filter((w) => !inst || inst === 'vsi' || String(w.installer || '').toLowerCase() === inst)
          .map(stripFinancials)
          .reverse();
        return res.status(200).json({ ok: true, workorders: list });
      }
    } else if (action === 'workorder.complete') {
      const woId = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      const repIn = (body.report && typeof body.report === 'object') ? body.report : ((body.handover && typeof body.handover === 'object') ? body.handover : {});
      const prevWo = _workorders.get(woId) || { id: woId };
      prevWo.status = 'zaključeno';
      prevWo.completedAt = nowIso;
      prevWo.handover = {
        installer: String(repIn.installer || prevWo.installer || 'Monter').slice(0, 80),
        signerName: String(repIn.signerName || 'Naročnik').slice(0, 120),
        note: String(repIn.note || '').slice(0, 1000),
        checklist: Array.isArray(repIn.checklist) ? repIn.checklist.map((x) => String(x).slice(0, 120)).slice(0, 12) : [],
        sigData: String(repIn.sigData || '').slice(0, 48000),
        photoData: String(repIn.photoData || '').slice(0, 180000),
        completedAt: nowIso,
      };
      prevWo.updatedAt = nowIso;
      _workorders.set(woId, stripFinancials(prevWo));
      if (!process.env.DATABASE_URL) return res.status(200).json({ ok: true, workorder: _workorders.get(woId), mode: 'edge-ephemeral' });
      body._woRecord = _workorders.get(woId);
    }
  }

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
      const verifiedEmail = callerSess && callerSess.email ? String(callerSess.email).trim().toLowerCase() : '';
      const verifiedSub = callerSess && callerSess.sub ? String(callerSess.sub).slice(0, 64) : '';
      qf.signature = {
        signerName,
        comment,
        sigData,
        arabaEur,
        arabaPct,
        arabaMethod,
        signedAt: nowIso,
        ...(verifiedEmail ? { verifiedEmail, verifiedSub, authProvider: String(callerSess.provider || 'google') } : {}),
      };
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
      if (nalogQueryId) {
        const rs = await client.query('SELECT state_json FROM projects WHERE id = $1 AND deleted = false', ['wo_' + nalogQueryId]);
        if (!rs.rows.length) return res.status(404).json({ error: 'delovni nalog ni najden' });
        const rawWo = typeof rs.rows[0].state_json === 'string' ? JSON.parse(rs.rows[0].state_json) : rs.rows[0].state_json;
        return res.status(200).json({ ok: true, workorder: stripFinancials(rawWo) });
      }
      const r = await client.query('SELECT count(*)::int AS n FROM projects WHERE deleted = false');
      return res.status(200).json({ configured: true, projects: r.rows[0].n, ok: true });
    }
    if (req.method === 'POST') {
      if (action === 'inquiry.submit' && body._inquiryRecord) {
        const rec = body._inquiryRecord;
        await client.query(
          `INSERT INTO projects (id, org_id, name, number, state_json, schema_ver, updated_at)
           VALUES ($1, 'inquiry', $2, $3, $4, 2, now())
           ON CONFLICT (id) DO UPDATE SET state_json = $4, updated_at = now()`,
          ['inq_' + rec.id, String(rec.customerName || 'Stranka').slice(0, 200), rec.id, JSON.stringify(rec)]
        );
        return res.status(200).json({ ok: true, inquiry: rec, mode: 'postgres' });
      }
      if (action === 'inquiry.list') {
        const rs = await client.query("SELECT state_json FROM projects WHERE org_id = 'inquiry' AND deleted = false ORDER BY updated_at DESC LIMIT 100");
        const inquiries = rs.rows.map((x) => (typeof x.state_json === 'string' ? JSON.parse(x.state_json) : x.state_json));
        return res.status(200).json({ ok: true, inquiries, mode: 'postgres' });
      }
      if (action === 'inquiry.status') {
        const id = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        const rs = await client.query('SELECT state_json FROM projects WHERE id = $1 AND deleted = false', ['inq_' + id]);
        if (rs.rows.length) {
          const cur = typeof rs.rows[0].state_json === 'string' ? JSON.parse(rs.rows[0].state_json) : rs.rows[0].state_json;
          cur.status = String(body.status || 'v obdelavi').slice(0, 40);
          cur.updatedAt = new Date().toISOString();
          await client.query('UPDATE projects SET state_json = $1, updated_at = now() WHERE id = $2', [JSON.stringify(cur), 'inq_' + id]);
        }
        return res.status(200).json({ ok: true, id, mode: 'postgres' });
      }
      if ((action === 'workorder.save' || action === 'workorder.complete') && body._woRecord) {
        const wo = stripFinancials(body._woRecord);
        await client.query(
          `INSERT INTO projects (id, org_id, name, number, state_json, schema_ver, updated_at)
           VALUES ($1, 'workorder', $2, $3, $4, 2, now())
           ON CONFLICT (id) DO UPDATE SET state_json = $4, updated_at = now()`,
          ['wo_' + wo.id, String(wo.installer || 'Monter').slice(0, 200), wo.id, JSON.stringify(wo)]
        );
        return res.status(200).json({ ok: true, workorder: wo, mode: 'postgres' });
      }
      if (action === 'workorder.get') {
        const woId = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
        const rs = await client.query('SELECT state_json FROM projects WHERE id = $1 AND deleted = false', ['wo_' + woId]);
        if (!rs.rows.length) return res.status(404).json({ error: 'Delovni nalog ni najden.' });
        const rawWo = typeof rs.rows[0].state_json === 'string' ? JSON.parse(rs.rows[0].state_json) : rs.rows[0].state_json;
        return res.status(200).json({ ok: true, workorder: stripFinancials(rawWo), mode: 'postgres' });
      }
      if (action === 'workorder.list') {
        const inst = String(body.installer || '').trim().toLowerCase();
        const rs = await client.query("SELECT state_json FROM projects WHERE org_id = 'workorder' AND deleted = false ORDER BY updated_at DESC LIMIT 100");
        const workorders = rs.rows
          .map((x) => (typeof x.state_json === 'string' ? JSON.parse(x.state_json) : x.state_json))
          .filter((w) => !inst || inst === 'vsi' || String(w.installer || '').toLowerCase() === inst)
          .map(stripFinancials);
        return res.status(200).json({ ok: true, workorders, mode: 'postgres' });
      }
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
module.exports.stripFinancials = stripFinancials;

