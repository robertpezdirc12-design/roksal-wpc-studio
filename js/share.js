// Deljenje s stranko: samostojen HTML pogled (projekt, povzetek konstrukcij,
// ponudba, QR povezava do naročila, obvezni opombi o nosilnosti) in besedilni
// povzetek za sporočila. Datoteka je prenosljiva in deluje brez povezave.
import { state, commit } from './state.js';
import { computeOffer } from './pisarna.js';
import { estimateGenPrice } from './output.js';
import { genPreviewSVG } from './draw.js';
import { DISCLAIMER, DISCL_SHORT } from './norms.js';
import { qrSVG } from './qr.js';
import { buildGLBBytes, zipStoreAlignedBytes, buildUSDA } from './export.js';
import { appendOpLog } from './sync.js';

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return (typeof btoa !== 'undefined' ? btoa(s) : Buffer.from(bytes).toString('base64'));
}

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const VIEW_BY_KIND = { fence: 'wf-plan', deck: 'deck-plan', stairs: 'stair-side', facade: 'fac-elev' };

function moduleCards() {
  const out = [];
  for (const [key, g] of Object.entries(state.generators || {})) {
    if (!g || !g.summary) continue;
    const kind = key === 'fence' ? 'wpcfence' : key;
    let svg = '', est = null;
    try {
      const genFn = { wpcfence: () => null }[kind]; // predogled iz obstoječih pogledov
      const viewId = VIEW_BY_KIND[key] || VIEW_BY_KIND[kind];
      const view = (state.views || []).find(v => v.id === viewId);
      if (view) svg = viewSVG(view);
      est = g.price || null;
    } catch (e) { /* tiho */ }
    const s = g.summary;
    const bits = Object.entries(s)
      .filter(([k, v]) => typeof v === 'number' && isFinite(v))
      .slice(0, 8)
      .map(([k, v]) => `${summaryLabel(k)}: <b>${formatNum(v)}</b>`);
    out.push({ name: g.name || key, svg, bits, est });
  }
  return out;
}
function summaryLabel(k) {
  const L = {
    length: 'dolžina (mm)', height: 'višina (mm)', width: 'širina (mm)', steps: 'stopnic',
    posts: 'stebrov', boardPieces: 'kosov desk', battenPieces: 'letev', anchorQty: 'sider',
    areaM2: 'površina (m²)', area: 'površina (m²)', zones: 'delovnih površin', joints: 'stikov',
    joistPieces: 'letev', pedestalQty: 'podnožij', slopeDeg: 'naklon (°)', gates: 'vrat',
  };
  return L[k] || k;
}
function formatNum(v) {
  return Number.isInteger(v) ? String(v) : String(v).replace('.', ',');
}

// SVG posameznega pogleda (mini predogled za stranko)
export function viewSVG(view) {
  try {
    const prims = [];
    for (const e of view.entities.slice(0, 260)) {
      if (e.type === 'rect') {
        const x = Math.min(e.pts[0].x, e.pts[1].x), y = Math.min(e.pts[0].y, e.pts[1].y);
        const w = Math.abs(e.pts[1].x - e.pts[0].x), h = Math.abs(e.pts[1].y - e.pts[0].y);
        prims.push({ t: 'rect', x, y, w, h });
      } else if (e.type === 'circle') {
        prims.push({ t: 'circle', c: e.pts[0], r: e.r });
      } else if (e.pts && e.pts.length > 1) {
        prims.push({ t: 'polyline', pts: e.pts, closed: !!e.closed });
      }
    }
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of prims) {
      const pts = p.t === 'circle' ? [p.c] : p.t === 'rect' ? [{ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y + p.h }] : p.pts;
      for (const q of pts) {
        minx = Math.min(minx, q.x); miny = Math.min(miny, q.y);
        maxx = Math.max(maxx, q.x); maxy = Math.max(maxy, q.y);
      }
    }
    if (!isFinite(minx)) return '';
    const pad = 120;
    const vb = `${minx - pad} ${miny - pad} ${maxx - minx + pad * 2} ${maxy - miny + pad * 2}`;
    const body = prims.map(p => {
      if (p.t === 'rect') return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" stroke="#2563eb" stroke-width="14"/>`;
      if (p.t === 'circle') return `<circle cx="${p.c.x}" cy="${p.c.y}" r="${p.r}" fill="none" stroke="#2563eb" stroke-width="14"/>`;
      const d = p.pts.map(q => `${q.x},${q.y}`).join(' ') + (p.closed ? ' ' + p.pts[0].x + ',' + p.pts[0].y : '');
      return `<polyline points="${d}" fill="none" stroke="#2563eb" stroke-width="14"/>`;
    }).join('');
    return `<svg viewBox="${vb}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:150px">${body}</svg>`;
  } catch (e) { return ''; }
}

// AR/3D kartica: GLB (model-viewer) + USDZ (AR Quick Look) vgrajena v stran
function arCard() {
  try {
    const has = Object.values(state.models || {}).some(m => (m.elements || []).length);
    if (!has) return '';
    const { bytes: glb } = buildGLBBytes();
    const usdz = zipStoreAlignedBytes([{ name: 'model.usda', content: buildUSDA() }]);
    const glbURL = 'data:model/gltf-binary;base64,' + b64(glb);
    const usdzURL = 'data:model/vnd.usdz+zip;base64,' + b64(usdz);
    return `<div class="card">
    <h2>3D ogled in obogatena resničnost (AR)</h2>
    <model-viewer src="${glbURL}" ar ar-modes="webxr scene-viewer quick-look" ar-scale="fixed"
      camera-controls auto-rotate shadow-intensity="1"
      alt="3D model WPC konstrukcije" style="width:100%;height:380px;background:#eef2f9;border-radius:10px"></model-viewer>
    <p style="font-size:12px;color:#5b6676;margin:10px 0">Na telefonu se dotaknite gumba <b>AR</b> – konstrukcija se postavi pred objekt v pravi velikosti
    (Android: Scene Viewer / WebXR · iPhone/iPad: AR Quick Look).</p>
    <p style="font-size:12.5px">
      <a rel="ar" href="${usdzURL}" style="color:#2563eb;font-weight:600">Poglej v AR (iPhone/iPad)</a>
      &nbsp;·&nbsp; <a download="model.usdz" href="${usdzURL}" style="color:#2563eb">Prenesi USDZ</a>
      &nbsp;·&nbsp; <a download="model.glb" href="${glbURL}" style="color:#2563eb">Prenesi GLB</a>
    </p>
  </div>
  <script type="module" src="https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js"></script>`;
  } catch (e) {
    return '';
  }
}

export function buildShareHTML() {
  const p = state.project || {};
  const o = state.order || {};
  const offer = computeOffer();
  const cards = moduleCards();
  const qr = (() => {
    try { return qrSVG(`${p.number || 'RS'}|${o.number || ''}`, 28, 'M'); } catch (e) { return ''; }
  })();
  return `<!DOCTYPE html>
<html lang="sl"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(p.name)} – povzetek projekta (Roksal)</title>
<style>
  body{font-family:'Segoe UI',system-ui,sans-serif;margin:0;background:#f6f7fb;color:#17202e}
  .wrap{max-width:920px;margin:0 auto;padding:32px 24px}
  header{background:#101a2c;color:#eaf0fb;padding:28px 24px}
  header .in{max-width:920px;margin:0 auto}
  h1{margin:6px 0;font-size:26px}
  .meta{display:flex;gap:22px;flex-wrap:wrap;font-size:13px;opacity:.92}
  .card{background:#fff;border:1px solid #e4e8f0;border-radius:12px;padding:18px 20px;margin:14px 0}
  .card h2{margin:0 0 8px;font-size:17px}
  .mods{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
  .mod{background:#fff;border:1px solid #e4e8f0;border-radius:12px;overflow:hidden}
  .mod .svg{background:#f8fafc;border-bottom:1px solid #e4e8f0}
  .mod .b{padding:13px 15px;font-size:13px;line-height:1.7}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{background:#eef2f9;text-align:left;padding:9px 12px}
  td{padding:8px 12px;border-top:1px solid #e4e8f0}
  .tot{font-size:16px;font-weight:800;text-align:right;margin-top:10px}
  .warn{background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:10px;padding:13px 16px;font-size:12.5px;margin:14px 0}
  footer{color:#5b6676;font-size:11.5px;padding:18px 24px 34px;max-width:920px;margin:0 auto}
  .qr{display:flex;gap:18px;align-items:center}
  .qr svg{background:#fff;padding:8px;border:1px solid #e4e8f0;border-radius:10px}
  @media print{header{background:#fff;color:#17202e;border-bottom:2px solid #17202e}}
</style></head><body>
<header><div class="in">
  <div style="font-size:12px;letter-spacing:.8px;text-transform:uppercase;opacity:.8">Roksal WPC Studio · povzetek projekta za stranko</div>
  <h1>${esc(p.name || 'WPC projekt')}</h1>
  <div class="meta">
    <span>Št. projekta: <b>${esc(p.number || '—')}</b></span>
    <span>Št. naročila: <b>${esc(o.number || '—')}</b></span>
    <span>Naročnik: <b>${esc(p.client || o.customer || '—')}</b></span>
    <span>Objekt: <b>${esc(p.objekt || o.object || '—')}</b></span>
    <span>Revizija: <b>${esc(p.rev || 'A')}</b></span>
    <span>Datum: <b>${new Date().toLocaleDateString('sl-SI')}</b></span>
  </div>
</div></header>
<div class="wrap">
  <div class="mods">
    ${cards.map(c => `<div class="mod">
      <div class="svg">${c.svg || ''}</div>
      <div class="b"><b>${esc(c.name)}</b><br>${c.bits.join('<br>')}</div>
    </div>`).join('')}
    ${cards.length === 0 ? '<div class="card">Projekt še nima generiranih konstrukcij.</div>' : ''}
  </div>

  ${arCard()}

  <div class="card">
    <h2>Okvirna ponudba materiala</h2>
    <table>
      <thead><tr><th>Št</th><th>Koda</th><th>Postavka</th><th>Količina</th><th>Enota</th><th>Cena</th><th>Skupaj</th></tr></thead>
      <tbody>
        ${offer.items.slice(0, 40).map(i => `<tr>
          <td>${i.pos}</td><td>${esc(i.code)}</td><td>${esc(i.name)}</td>
          <td>${formatNum(i.qty)}</td><td>${esc(i.unit)}</td>
          <td>${formatNum(i.cena)} ${esc(i.cenaUnit)}</td><td>${formatNum(i.total)} €</td>
        </tr>`).join('')}
      </tbody>
    </table>
    <div class="tot">Skupaj z DDV: ${formatNum(offer.total)} €</div>
    <p style="font-size:11.5px;color:#5b6676">Okvirna vrednost materiala po trenutni zasnovi. Končna ponudba se pripravi v Roksal Pisarni po potrditvi meritev.</p>
  </div>

  <div class="warn"><b>Obvezna opomba:</b> ${esc(DESCRIPTION_SAFE())}</div>

  <div class="card qr">
    ${qr}
    <div>
      <b>Povezava projekta</b><br>
      <span style="font-size:12.5px;color:#5b6676">QR koda vsebuje številko projekta in naročila za hitro povezavo v Roksal Pisarni.<br>
      Št. projekta: ${esc(p.number || '—')} · št. naročila: ${esc(o.number || '—')}</span>
    </div>
  </div>
</div>
<footer>
  Izdelal: ${esc(p.author || 'Roksal')} · Roksal WPC Studio · ${DISCL_SHORT}<br>
  Dokument je informativen – tehnične risbe, kosovnica in montažna dokumentacija so del celotnega projektnega paketa.
</footer>
</body></html>`;
}
function DESCRIPTION_SAFE() { return DISCLAIMER; }

export function buildShareText() {
  const p = state.project || {};
  const o = state.order || {};
  const offer = computeOffer();
  const lines = [
    `${p.name || 'WPC projekt'} (${p.number || ''}) · naročilo ${o.number || '—'} · rev. ${p.rev || 'A'}`,
    `Naročnik: ${p.client || o.customer || '—'} · objekt: ${p.objekt || o.object || '—'}`,
  ];
  for (const [key, g] of Object.entries(state.generators || {})) {
    if (!g || !g.summary) continue;
    lines.push(`• ${g.name || key}`);
  }
  lines.push(`Okvirna vrednost materiala z DDV: ${String(offer.total).replace('.', ',')} €`);
  lines.push(DISCL_SHORT);
  return lines.join('\n');
}

// ---- Spletna deljiva povezava (#share=...) + odziv in potrditev stranke ----
function utf8ToB64Url(str) {
  const bytes = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(str)
    : Buffer.from(str, 'utf8');
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64UrlToUtf8(tok) {
  const b64s = String(tok || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(tok || '').length + 3) % 4);
  if (typeof atob !== 'undefined' && typeof TextDecoder !== 'undefined') {
    const bin = atob(b64s);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(u8);
  }
  return Buffer.from(b64s, 'base64').toString('utf8');
}

export function encodeSharePayload(snap) {
  return utf8ToB64Url(JSON.stringify(snap));
}

export function decodeSharePayload(token) {
  try {
    if (!token) return null;
    const obj = JSON.parse(b64UrlToUtf8(token));
    return obj && typeof obj === 'object' && obj.v ? obj : null;
  } catch (e) { return null; }
}

export function buildShareSnapshot() {
  const p = state.project || {};
  const o = state.order || {};
  let offer = { total: 0, items: [] };
  try { offer = computeOffer(); } catch (e) { /* tiho */ }
  const KINDS = [['wpcfence', 'Ograja'], ['deck', 'Terasa'], ['stairs', 'Stopnice'], ['facade', 'Fasada']];
  const views = { wpcfence: 'wf-elev', deck: 'deck-plan', stairs: 'stair-side', facade: 'fac-elev' };
  const cards = [];
  for (const [kind, title] of KINDS) {
    const g = state.generators?.[kind];
    if (!g || !g.summary) continue;
    const v = (state.views || []).find(vv => vv.id === views[kind]);
    // kompaktnejši SVG (do 60 primitivov), da ostane URL kratek in takoj deljiv
    const compactView = v ? { ...v, entities: (v.entities || []).slice(0, 60) } : null;
    const s = g.summary;
    const nums = [];
    if (s.length) nums.push(`dolžina ${Math.round(s.length)} mm`);
    if (s.height) nums.push(`višina ${Math.round(s.height)} mm`);
    if (s.area ?? s.areaM2) nums.push(`površina ${(s.area ?? s.areaM2).toFixed(1).replace('.', ',')} m²`);
    if (s.steps) nums.push(`${s.steps} stopenj`);
    if (s.posts) nums.push(`${s.posts} stebrov`);
    if (s.boardPieces) nums.push(`${s.boardPieces} kosov desk`);
    cards.push({ kind, title, name: g.name || '', nums, svg: compactView ? viewSVG(compactView) : '' });
  }
  const shareId = p.shareId || ('sh-' + (p.number || 'prj').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) + '-' + Date.now().toString(36).slice(-5));
  if (state.project && !state.project.shareId) state.project.shareId = shareId;
  return {
    v: 1,
    shareId,
    createdAt: new Date().toISOString(),
    project: {
      name: p.name || 'Projekt',
      number: p.number || '',
      client: p.client || o.customer || '',
      objekt: p.objekt || o.object || '',
      rev: p.rev || 'A',
      author: p.author || 'Roksal',
    },
    cards,
    offer: {
      total: offer.total || 0,
      itemCount: (offer.items || []).length,
    },
    feedback: Array.isArray(p.clientFeedback) ? p.clientFeedback.slice(-15) : [],
  };
}

export function buildShareUrl(baseHref = null, snapOverride = null) {
  const snap = snapOverride || buildShareSnapshot();
  const base = (baseHref || (typeof location !== 'undefined' ? location.href.split('#')[0].split('?')[0] : 'https://roksal-wpc-studio.vercel.app/'));
  const tok = encodeSharePayload(snap);
  return `${base}#share=${tok}`;
}

export async function copyShareLink() {
  const snap = buildShareSnapshot();
  const url = buildShareUrl(null, snap);
  // Ozadnja objava na /api/store (če je na voljo)
  if (typeof fetch !== 'undefined') {
    fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.save', shareId: snap.shareId, snapshot: snap }),
    }).catch(() => {});
  }
  let ok = false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url);
      ok = true;
    }
  } catch (e) { /* fallback */ }
  if (!ok && typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
  }
  const pv = el('share-preview');
  if (pv) {
    pv.innerHTML = `<div class="share-card"><b>Deljiva spletna povezava je pripravljena${ok ? ' in kopirana v odložišče' : ''}.</b><br>
      <input class="share-url-inp" readonly value="${esc(url)}" aria-label="Deljiva povezava za stranko" style="width:100%;margin:6px 0;font-family:var(--mono,monospace);font-size:12px">
      <span class="muted">Stranka na tej povezavi vidi čist 3-koračni predogled zasnove, okvirno vrednost ter odda komentar ali potrditev.</span></div>`;
  }
  const t = el('toast');
  if (t) {
    t.textContent = ok ? 'Deljiva povezava za stranko kopirana v odložišče' : 'Deljiva povezava pripravljena v predogledu';
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 3200);
  }
  return { ok, url, snap };
}

export function recordClientFeedback({ author, status, comment }, activeSnap = null) {
  const entry = {
    author: String(author || state.project?.client || 'Stranka').trim() || 'Stranka',
    status: status === 'approved' ? 'approved' : 'comment',
    comment: String(comment || '').trim(),
    iso: new Date().toISOString(),
  };
  state.project = state.project || {};
  state.project.clientFeedback = Array.isArray(state.project.clientFeedback) ? state.project.clientFeedback : [];
  state.project.clientFeedback.push(entry);
  commit();
  appendOpLog('client.feedback', entry).catch(() => {});

  const snap = activeSnap || buildShareSnapshot();
  snap.feedback = [...(snap.feedback || []), entry].slice(-15);
  if (typeof history !== 'undefined' && history.replaceState && typeof location !== 'undefined' && location.hash.startsWith('#share=')) {
    try { history.replaceState(null, '', '#share=' + encodeSharePayload(snap)); } catch (e) { /* tiho */ }
  }
  if (typeof fetch !== 'undefined' && snap.shareId) {
    fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.feedback', shareId: snap.shareId, entry }),
    }).catch(() => {});
  }
  return { entry, snap };
}

// ---- zagon ----
export function initShare() {
  if (typeof document === 'undefined') return;
  el('ex-share-link')?.addEventListener('click', () => copyShareLink());
  el('cv-copy-link')?.addEventListener('click', () => copyShareLink());
  el('ex-share')?.addEventListener('click', () => {
    const html = buildShareHTML();
    try {
      const blob = new Blob([html], { type: 'text/html' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (state.project.name || 'projekt').replace(/\s+/g, '-') + '-za-stranko.html';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { /* okolje brez prenosa datotek (headless) */ }
    const pv = el('share-preview');
    if (pv) {
      pv.innerHTML = `<div class="share-card"><b>Pogled za stranko pripravljen.</b><br>
        <span class="muted">Prenesena je samostojna HTML datoteka s povzetkom konstrukcij, okvirno ponudbo, QR povezavo in obvezno opombo o nosilnosti. Deluje tudi brez povezave.</span></div>`;
    }
    const t = el('toast');
    if (t) { t.textContent = 'Pogled za stranko prenesen (HTML)'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
  });
  el('ex-share-print')?.addEventListener('click', () => {
    try {
      const w = window.open('', '_blank');
      if (w && w.document) {
        w.document.write(buildShareHTML());
        w.document.close();
        setTimeout(() => w.print(), 250);
        return;
      }
    } catch (e) { /* headless */ }
    toast('Tiskanje ni na voljo v tem okolju – uporabite »Pogled za stranko (HTML)« in natisnite datoteko');
  });
  el('ex-copy-summary')?.addEventListener('click', async () => {
    const text = buildShareText();
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; }
    } catch (e) { /* fallback spodaj */ }
    if (!ok && typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
    }
    const t = el('toast');
    if (t) { t.textContent = ok ? 'Povzetek projekta kopiran v odložišče' : 'Kopiranje ni uspelo – povzetek ročno prekopirajte'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
  });
}
