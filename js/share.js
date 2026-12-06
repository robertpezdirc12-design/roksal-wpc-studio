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

// Klasifikacija elementa v 5 korakov sestavljanja po plasteh (VisualFencePro vzorec brez WebGL):
// 1 Temelji in podlaga → 2 Stebri / podnožja → 3 Nosilci / podkonstrukcija → 4 WPC deske / letve → 5 Pokrovi in zaključki
export const BUILD_STAGES = [
  { stage: 1, key: 'temelji', label: '1. Temelji', desc: 'Betonski temelji / sidrna podlaga' },
  { stage: 2, key: 'stebri', label: '2. Stebri', desc: 'Kovinski stebri, tetive in podnožja' },
  { stage: 3, key: 'nosilci', label: '3. Nosilci', desc: 'Nosilci, podkonstrukcija in letve' },
  { stage: 4, key: 'deske', label: '4. WPC letve', desc: 'WPC obloga, polnila in pohodne deske' },
  { stage: 5, key: 'pokrovi', label: '5. Pokrovi', desc: 'Pokrovčki stebrov, ročaj, vrata in zaključki' },
];

export function entityBuildStage(e) {
  const role = String(e?.meta?.role || '').toLowerCase();
  const layer = String(e?.layer || '').toLowerCase();
  if (role.includes('foot') || role.includes('found') || layer === 'l-objekt') return 1;
  if (role === 'post' || role.includes('pedestal') || role.includes('stringer') || layer === 'l-stebri') return 2;
  if (role === 'carrier' || role.includes('joist') || role.includes('batten') || layer === 'l-podkon' || layer === 'l-letve' || layer === 'l-pritrditev') return 3;
  if (role === 'handrail' || role === 'cap' || role === 'finish' || role === 'gate' || layer === 'l-izrezi' || layer === 'l-oznake') return 5;
  if (role === 'board' || role === 'tread' || role === 'cladding' || layer === 'l-deske') return 4;
  return 4;
}

// SVG posameznega pogleda z vgrajenimi 5 plastmi sestavljanja (<g class="b-stage" data-stage="1..5">)
export function viewSVG(view) {
  try {
    const stagePrims = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    const postRects = [];
    for (const e of (view?.entities || []).slice(0, 160)) {
      const st = entityBuildStage(e);
      if (e.type === 'rect' && e.pts && e.pts.length >= 2) {
        const x = Math.min(e.pts[0].x, e.pts[1].x);
        const yTop = Math.max(e.pts[0].y, e.pts[1].y);
        const w = Math.abs(e.pts[1].x - e.pts[0].x);
        const h = Math.abs(e.pts[1].y - e.pts[0].y);
        const p = { t: 'rect', x: Math.round(x), y: Math.round(-yTop), w: Math.max(2, Math.round(w)), h: Math.max(2, Math.round(h)) };
        stagePrims[st].push(p);
        if (st === 2 && h > w * 2) postRects.push(p);
      } else if (e.type === 'circle' && e.pts && e.pts[0]) {
        stagePrims[st].push({ t: 'circle', c: { x: Math.round(e.pts[0].x), y: Math.round(-e.pts[0].y) }, r: Math.max(4, Math.round(e.r || 12)) });
      } else if (e.pts && e.pts.length > 1 && e.type !== 'text') {
        stagePrims[st].push({
          t: 'polyline',
          pts: e.pts.map(q => ({ x: Math.round(q.x), y: Math.round(-q.y) })),
          closed: !!e.closed || e.type === 'poly',
        });
      }
    }
    // Če pogled nima eksplicitnih točkovnih temeljev ali pokrovčkov stebrov, jih dodamo iz geometrije stebrov,
    // da ima kupec pri animaciji res vseh 5 življenjskih korakov (temelj → steber → nosilec → deske → pokrovi).
    if (postRects.length) {
      if (!stagePrims[1].length) {
        for (const pr of postRects) {
          const fw = Math.round(pr.w * 2.4), fh = Math.round(Math.max(110, pr.h * 0.14));
          stagePrims[1].push({ t: 'rect', x: Math.round(pr.x - (fw - pr.w) / 2), y: pr.y + pr.h, w: fw, h: fh });
        }
      }
      if (!stagePrims[5].length) {
        for (const pr of postRects) {
          const cw = Math.round(pr.w * 1.36), ch = Math.round(Math.max(24, pr.w * 0.32));
          stagePrims[5].push({ t: 'rect', x: Math.round(pr.x - (cw - pr.w) / 2), y: pr.y - ch, w: cw, h: ch });
        }
      }
    }

    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const list of Object.values(stagePrims)) {
      for (const p of list) {
        const pts = p.t === 'circle'
          ? [{ x: p.c.x - p.r, y: p.c.y - p.r }, { x: p.c.x + p.r, y: p.c.y + p.r }]
          : p.t === 'rect' ? [{ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y + p.h }] : p.pts;
        for (const q of pts) {
          minx = Math.min(minx, q.x); miny = Math.min(miny, q.y);
          maxx = Math.max(maxx, q.x); maxy = Math.max(maxy, q.y);
        }
      }
    }
    if (!isFinite(minx)) return '';
    const span = Math.max(maxx - minx, maxy - miny, 400);
    const pad = Math.round(span * 0.07);
    const sw = Math.max(4, Math.round(span * 0.0032));
    const vb = `${minx - pad} ${miny - pad} ${maxx - minx + pad * 2} ${maxy - miny + pad * 2}`;
    const STAGE_STYLE = {
      1: `fill="#94a3b8" fill-opacity="0.45" stroke="#475569" stroke-width="${sw}"`,
      2: `fill="#334155" fill-opacity="0.88" stroke="#0f172a" stroke-width="${sw}"`,
      3: `fill="#0284c7" fill-opacity="0.42" stroke="#0369a1" stroke-width="${sw}"`,
      4: `fill="#9a6338" fill-opacity="0.78" stroke="#5c3a1e" stroke-width="${Math.max(3, Math.round(sw * 0.8))}"`,
      5: `fill="#1e293b" fill-opacity="0.9" stroke="#2563eb" stroke-width="${sw}"`,
    };
    const renderPrim = (p) => {
      if (p.t === 'rect') return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}"/>`;
      if (p.t === 'circle') return `<circle cx="${p.c.x}" cy="${p.c.y}" r="${p.r}"/>`;
      const d = p.pts.map(q => `${q.x},${q.y}`).join(' ') + (p.closed ? ' ' + p.pts[0].x + ',' + p.pts[0].y : '');
      return `<polyline points="${d}"/>`;
    };
    const groups = [1, 2, 3, 4, 5].map(st => {
      if (!stagePrims[st].length) return '';
      return `<g class="b-stage" data-stage="${st}" ${STAGE_STYLE[st]}>${stagePrims[st].map(renderPrim).join('')}</g>`;
    }).join('');
    return `<svg class="layered-build-svg" viewBox="${vb}" data-base-vb="${vb}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:210px"><g class="b-viewport">${groups}</g></svg>`;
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

// ---- Slovenski UPN QR (ZBS standard UPNQR) + konfiguracija arabe in prodajni tok ----
function asciiUpn(s, maxLen = 33) {
  return String(s || '')
    .replace(/[čć]/g, 'c').replace(/[ČĆ]/g, 'C')
    .replace(/š/g, 's').replace(/Š/g, 'S')
    .replace(/ž/g, 'z').replace(/Ž/g, 'Z')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function getArabaConfig(snapOverride = null) {
  if (snapOverride && snapOverride.arabaCfg) return snapOverride.arabaCfg;
  const o = state.order || {};
  const cfg = o.arabaCfg || {};
  const pct = Math.min(100, Math.max(5, Number(cfg.pct ?? 30) || 30));
  const iban = String(cfg.iban || 'SI56 0201 0000 0000 000').trim();
  const recipient = String(cfg.recipient || 'Roksal d.o.o.').trim();
  const stripeUrl = String(cfg.stripeUrl || '').trim();
  const refNum = String(o.number || state.project?.number || '2026-001').replace(/[^0-9-]/g, '') || '2026-001';
  const reference = `SI00 ${refNum}`;
  return { pct, iban, recipient, stripeUrl, reference };
}

export function buildUpnQrPayload({ payerName = 'Kupec', amountEur = 0, iban = 'SI56020100000000000', reference = 'SI002026-001', recipientName = 'Roksal d.o.o.', purpose = 'Araba za WPC ponudbo', dueDate = '' } = {}) {
  const cents = String(Math.max(0, Math.round(Number(amountEur || 0) * 100))).padStart(11, '0');
  const cleanIban = asciiUpn(iban.replace(/\s+/g, ''), 34) || 'SI56020100000000000';
  const cleanRef = asciiUpn(reference.replace(/\s+/g, ''), 26) || 'SI99';
  const d = dueDate || (() => {
    const dt = new Date(Date.now() + 7 * 86400000);
    return `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}.${dt.getFullYear()}`;
  })();
  // 18 vrstic UPNQR pred 19. kontrolno vrstico (vsota dolžin vrstic 1..18 vključno z \n)
  const lines18 = [
    'UPNQR', '', '', '', '',
    asciiUpn(payerName, 33), '', '',
    cents, '', '',
    'OTHR',
    asciiUpn(purpose, 42),
    d,
    cleanIban,
    cleanRef,
    asciiUpn(recipientName, 33),
    '', '',
  ];
  // ZBS UPNQR ima 18 polj (indeksi 0..17) + 19. kontrolna vsota
  const fields18 = lines18.slice(0, 18);
  const body18 = fields18.map(l => l + '\n').join('');
  const chk = String(body18.length).padStart(3, '0');
  return `${body18}${chk}\n`;
}

export function buildUpnQrSVG(opts = {}) {
  const payload = buildUpnQrPayload(opts);
  try {
    return { svg: qrSVG(payload, 36, 'L'), payload };
  } catch (e) {
    return { svg: '', payload };
  }
}

export function getQuoteFlow(snapOverride = null) {
  if (snapOverride && snapOverride.quoteFlow) return snapOverride.quoteFlow;
  state.order = state.order || {};
  state.order.quoteFlow = state.order.quoteFlow || {
    status: 'draft', // draft | sent | viewed | signed | paid
    sentAt: null,
    viewedCount: 0,
    firstViewedAt: null,
    lastViewedAt: null,
    signedAt: null,
    paidAt: null,
    paidRef: '',
    signature: null,
  };
  return state.order.quoteFlow;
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
    // kompakten a večplasten SVG (do 140 primitivov v 5 skupinah <g data-stage="1..5">)
    const compactView = v ? { ...v, entities: (v.entities || []).slice(0, 140) } : null;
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
  const arabaCfg = getArabaConfig();
  const arabaEur = Math.round(((offer.total || 0) * arabaCfg.pct)) / 100;
  const qf = getQuoteFlow();
  return {
    v: 1,
    shareId,
    createdAt: new Date().toISOString(),
    project: {
      name: p.name || 'Projekt',
      number: p.number || '',
      orderNumber: o.number || '',
      client: p.client || o.customer || '',
      clientEmail: p.clientEmail || o.email || '',
      objekt: p.objekt || o.object || '',
      rev: p.rev || 'A',
      author: p.author || 'Roksal',
    },
    cards,
    offer: {
      total: offer.total || 0,
      net: offer.net || 0,
      ddv: offer.ddv || 0,
      itemCount: (offer.items || []).length,
    },
    arabaCfg: { ...arabaCfg, arabaEur },
    quoteFlow: {
      status: qf.status || 'sent',
      sentAt: qf.sentAt || new Date().toISOString(),
      viewedCount: qf.viewedCount || 0,
      firstViewedAt: qf.firstViewedAt || null,
      lastViewedAt: qf.lastViewedAt || null,
      signedAt: qf.signedAt || null,
      paidAt: qf.paidAt || null,
      signature: qf.signature ? { ...qf.signature, sigData: '' } : null, // URL ostane kratek, poln podpis je v shrambi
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
  const qf = getQuoteFlow();
  const nowIso = new Date().toISOString();
  if (!qf.status || qf.status === 'draft') qf.status = 'sent';
  qf.sentAt = qf.sentAt || nowIso;
  commit();
  const snap = buildShareSnapshot();
  const url = buildShareUrl(null, snap);
  try {
    const rawMap = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('roksal-shares-local-v1') || '{}') : {};
    const keys = Object.keys(rawMap);
    while (keys.length >= 3) delete rawMap[keys.shift()];
    rawMap[snap.shareId] = snap;
    if (typeof localStorage !== 'undefined') localStorage.setItem('roksal-shares-local-v1', JSON.stringify(rawMap));
  } catch (e) { /* tiho */ }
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
    pv.innerHTML = `<div class="share-card"><b>Prodajna povezava za podpis in arabo je poslana/kopirana${ok ? ' v odložišče' : ''}.</b><br>
      <input class="share-url-inp" readonly value="${esc(url)}" aria-label="Deljiva povezava za stranko" style="width:100%;margin:6px 0;font-family:var(--mono,monospace);font-size:12px">
      <span class="muted">Stranka na telefonu vidi animirano sestavljanje po plasteh, podpiše ponudbo in poravna arabo prek UPN QR ali Stripe. Stanje se spremlja v Roksal Pisarni.</span></div>`;
  }
  const t = el('toast');
  if (t) {
    t.textContent = ok ? 'Deljiva povezava za stranko kopirana v odložišče (stanje: Poslano)' : 'Deljiva povezava pripravljena v predogledu (stanje: Poslano)';
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 3200);
  }
  return { ok, url, snap };
}

export function recordShareViewed(activeSnap = null) {
  const nowIso = new Date().toISOString();
  const qf = getQuoteFlow();
  qf.sentAt = qf.sentAt || activeSnap?.quoteFlow?.sentAt || nowIso;
  qf.viewedCount = (qf.viewedCount || 0) + 1;
  qf.firstViewedAt = qf.firstViewedAt || nowIso;
  qf.lastViewedAt = nowIso;
  if (!qf.status || qf.status === 'draft' || qf.status === 'sent') qf.status = 'viewed';
  if (activeSnap) {
    activeSnap.quoteFlow = { ...(activeSnap.quoteFlow || {}), ...qf };
  }
  commit();
  appendOpLog('quote.viewed', { shareId: activeSnap?.shareId || state.project?.shareId || '', count: qf.viewedCount }).catch(() => {});
  const sid = activeSnap?.shareId || state.project?.shareId;
  if (typeof fetch !== 'undefined' && sid) {
    fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.viewed', shareId: sid }),
    }).catch(() => {});
  }
  return qf;
}

export function recordQuoteSignature({
  signerName, comment = '', sigData = '', arabaPct = 30, arabaEur = 0, arabaMethod = 'upn', paidNow = false,
  verifiedEmail = '', verifiedSub = '', authProvider = '',
} = {}, activeSnap = null) {
  const nowIso = new Date().toISOString();
  const author = String(signerName || state.project?.client || 'Stranka').trim() || 'Stranka';
  const qf = getQuoteFlow();
  qf.sentAt = qf.sentAt || nowIso;
  qf.viewedCount = Math.max(1, qf.viewedCount || 0);
  qf.firstViewedAt = qf.firstViewedAt || nowIso;
  qf.lastViewedAt = nowIso;
  qf.status = paidNow ? 'paid' : 'signed';
  qf.signedAt = nowIso;
  if (paidNow) qf.paidAt = nowIso;
  qf.signature = {
    signerName: author,
    comment: String(comment || '').trim(),
    sigData: String(sigData || ''),
    arabaPct: Number(arabaPct || 30),
    arabaEur: Number(arabaEur || 0),
    arabaMethod: arabaMethod === 'stripe' ? 'stripe' : 'upn',
    signedAt: nowIso,
    ...(verifiedEmail ? { verifiedEmail: String(verifiedEmail).trim().toLowerCase(), verifiedSub: String(verifiedSub || ''), authProvider: String(authProvider || 'google') } : {}),
  };
  if (state.order) {
    state.order.status = paidNow ? 'potrjeno – araba plačana' : 'podpisana ponudba';
    state.order.offer = { ...(state.order.offer || {}), status: 'izdelana', signedBy: author, signedAt: nowIso };
  }
  const fbText = comment
    ? `${comment} (podpisano · araba ${arabaPct} % = ${arabaEur.toFixed(2).replace('.', ',')} €)`
    : `Ponudba elektronsko podpisana · potrjena araba ${arabaPct} % (${arabaEur.toFixed(2).replace('.', ',')} € prek ${arabaMethod === 'stripe' ? 'Stripe' : 'UPN QR'})`;
  const { entry, snap } = recordClientFeedback({ author, status: 'approved', comment: fbText }, activeSnap);
  snap.quoteFlow = { ...(snap.quoteFlow || {}), ...qf, signature: { ...qf.signature, sigData: '' } };
  appendOpLog('quote.signed', { signerName: author, arabaEur, arabaMethod, paidNow }).catch(() => {});

  if (typeof fetch !== 'undefined' && snap.shareId) {
    fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.sign', shareId: snap.shareId, signature: qf.signature }),
    }).catch(() => {});
  }
  return { entry, snap, quoteFlow: qf };
}

export function markQuotePaid(paidRef = 'Potrjeno plačilo arabe', activeSnap = null) {
  const nowIso = new Date().toISOString();
  const qf = getQuoteFlow();
  qf.sentAt = qf.sentAt || nowIso;
  qf.status = 'paid';
  qf.paidAt = nowIso;
  qf.paidRef = String(paidRef || 'Potrjeno plačilo arabe');
  if (state.order) state.order.status = 'potrjeno – araba plačana';
  commit();
  appendOpLog('quote.paid', { paidRef: qf.paidRef, paidAt: nowIso }).catch(() => {});
  if (activeSnap) activeSnap.quoteFlow = { ...(activeSnap.quoteFlow || {}), ...qf };
  const sid = activeSnap?.shareId || state.project?.shareId;
  if (typeof fetch !== 'undefined' && sid) {
    fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.paid', shareId: sid, paidRef: qf.paidRef }),
    }).catch(() => {});
  }
  return qf;
}

export async function syncQuoteFlowFromServer() {
  const sid = state.project?.shareId;
  if (!sid || typeof fetch === 'undefined') return null;
  try {
    const r = await fetch('/api/store?share=' + encodeURIComponent(sid));
    if (!r.ok) return null;
    const d = await r.json();
    if (d && d.share && d.share.quoteFlow) {
      state.order = state.order || {};
      state.order.quoteFlow = { ...(state.order.quoteFlow || {}), ...d.share.quoteFlow };
      if (Array.isArray(d.share.feedback) && d.share.feedback.length) {
        state.project.clientFeedback = d.share.feedback;
      }
      commit();
      return state.order.quoteFlow;
    }
  } catch (e) { /* brez povezave */ }
  return null;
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
