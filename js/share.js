// Deljenje s stranko: samostojen HTML pogled (projekt, povzetek konstrukcij,
// ponudba, QR povezava do naročila, obvezni opombi o nosilnosti) in besedilni
// povzetek za sporočila. Datoteka je prenosljiva in deluje brez povezave.
import { state, commit, bus } from './state.js';
import { computeOffer } from './pisarna.js';
import { estimateGenPrice } from './output.js';
import { genPreviewSVG } from './draw.js';
import { DISCLAIMER, DISCL_SHORT } from './norms.js';
import { qrSVG } from './qr.js';
import { buildGLBBytes, zipStoreAlignedBytes, buildUSDA } from './export.js';
import { appendOpLog } from './sync.js';
import { toast } from './measure.js';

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
    baseHeight: 'sokl/podzidek (mm)', fillHeight: 'višina polnitve (mm)', rows: 'vrst',
    gateIssues: 'neumeščena vrata', segments: 'odsekov', corners: 'vogalov', bays: 'razponov',
    boardCount: 'desk (vrst)', step: 'korak (mm)',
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
  <div style="font-size:12px;letter-spacing:.8px;text-transform:uppercase;opacity:.8">WoodCore® · ponudba Roksal</div>
  <h1>${esc(p.name || 'WPC projekt')}</h1>
  <div class="meta">
    <span>Št. projekta: <b>${esc(p.number || '—')}</b></span>
    <span>Št. naročila: <b>${esc(o.number || '—')}</b></span>
    <span>Naročnik: <b>${esc(p.client || o.customer || '—')}</b></span>
    <span>Objekt: <b>${esc(p.objekt || o.object || '—')}</b></span>
    <span>Revizija: <b>${esc(p.rev || 'A')}</b></span>
    <span>Datum: <b>${p.date ? new Date(p.date + 'T00:00:00').toLocaleDateString('sl-SI') : new Date().toLocaleDateString('sl-SI')}</b></span>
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

  <div class="card">
    <h2>Pogoji in potrditev</h2>
    <div style="font-size:12.5px;color:#5b6676;line-height:1.7">
      Ponudba je informativna in velja po potrditvi končnih meritev na objektu. Cene materiala so izračunane po trenutni konfiguraciji; končna ponudba, dobavni rok in montaža se potrdijo pisno.
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:22px;font-size:12.5px">
      <div>
        <div style="border-top:1px solid #94a3b8;margin-top:34px;padding-top:6px">Ponudnik: Roksal / WoodCore®</div>
      </div>
      <div>
        <div style="border-top:1px solid #94a3b8;margin-top:34px;padding-top:6px">Naročnik (podpis): ${esc(p.client || o.customer || '____________________')}</div>
      </div>
    </div>
  </div>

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
  Izdelal: ${esc(p.author || 'Roksal')} · WoodCore® · Roksal · ${DISCL_SHORT}<br>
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
    const s = g.summary;
    const parts = [];
    if (s.length) parts.push(`dolžina ${formatNum(s.length)} mm`);
    if (s.height) parts.push(`višina ${formatNum(s.height)} mm`);
    if (s.baseHeight) parts.push(`sokl ${formatNum(s.baseHeight)} mm`);
    const area = s.areaM2 ?? s.area;
    if (area) parts.push(`površina ${formatNum(area)} m²`);
    if (s.posts) parts.push(`${formatNum(s.posts)} stebrov`);
    if (s.boardPieces) parts.push(`${formatNum(s.boardPieces)} kosov desk`);
    if (s.gates) parts.push(`${formatNum(s.gates)} vrat`);
    const detail = parts.length ? ` (${parts.join(', ')})` : '';
    lines.push(`• ${g.name || key}${detail}`);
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

function csprngHex(byteLen = 12) {
  const arr = new Uint8Array(byteLen);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteLen; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function encodeSharePayload(snap) {
  const clean = { ...snap };
  const sig = clean._shareSig || '';
  delete clean._shareSig;
  delete clean._shareB64;
  const b64Part = utf8ToB64Url(JSON.stringify(clean));
  return sig ? `${b64Part}.${sig}` : b64Part;
}

export function decodeSharePayload(token) {
  try {
    if (!token) return null;
    const raw = String(token).trim();
    const dotIdx = raw.indexOf('.');
    const b64Part = dotIdx > 0 ? raw.slice(0, dotIdx) : raw;
    const sigPart = dotIdx > 0 ? raw.slice(dotIdx + 1) : '';
    const obj = JSON.parse(b64UrlToUtf8(b64Part));
    if (!obj || typeof obj !== 'object' || !obj.v) return null;
    if (sigPart) obj._shareSig = sigPart;
    obj._shareB64 = b64Part;
    return obj;
  } catch (e) { return null; }
}

// ---- Slovenski UPN QR po uradnem Tehničnem standardu ZBS (19 polj + 20. kontrolna vsota, V15, ECC_M, ECI=4 ISO-8859-2) ----
const ISO88592_SPECIAL = {
  'Ą': 0xA1, '˘': 0xA2, 'Ł': 0xA3, '¤': 0xA4, 'Ľ': 0xA5, 'Ś': 0xA6, '§': 0xA7, '¨': 0xA8,
  'Š': 0xA9, 'Ş': 0xAA, 'Ť': 0xAB, 'Ź': 0xAC, 'Ž': 0xAE, 'Ż': 0xAF, '°': 0xB0, 'ą': 0xB1,
  '˛': 0xB2, 'ł': 0xB3, '´': 0xB4, 'ľ': 0xB5, 'ś': 0xB6, 'ˇ': 0xB7, '¸': 0xB8, 'š': 0xB9,
  'ş': 0xBA, 'ť': 0xBB, 'ź': 0xBC, '˝': 0xBD, 'ž': 0xBE, 'ż': 0xBF, 'Ŕ': 0xC0, 'Á': 0xC1,
  'Â': 0xC2, 'Ă': 0xC3, 'Ä': 0xC4, 'Ĺ': 0xC5, 'Ć': 0xC6, 'Ç': 0xC7, 'Č': 0xC8, 'É': 0xC9,
  'Ę': 0xCA, 'Ë': 0xCB, 'Ě': 0xCC, 'Í': 0xCD, 'Î': 0xCE, 'Ď': 0xCF, 'Đ': 0xD0, 'Ń': 0xD1,
  'Ň': 0xD2, 'Ó': 0xD3, 'Ô': 0xD4, 'Ő': 0xD5, 'Ö': 0xD6, '×': 0xD7, 'Ř': 0xD8, 'Ů': 0xD9,
  'Ú': 0xDA, 'Ű': 0xDB, 'Ü': 0xDC, 'Ý': 0xDD, 'Ţ': 0xDE, 'ß': 0xDF, 'ŕ': 0xE0, 'á': 0xE1,
  'â': 0xE2, 'ă': 0xE3, 'ä': 0xE4, 'ĺ': 0xE5, 'ć': 0xE6, 'ç': 0xE7, 'č': 0xE8, 'é': 0xE9,
  'ę': 0xEA, 'ë': 0xEB, 'ě': 0xEC, 'í': 0xED, 'î': 0xEE, 'ď': 0xEF, 'đ': 0xF0, 'ń': 0xF1,
  'ň': 0xF2, 'ó': 0xF3, 'ô': 0xF4, 'ő': 0xF5, 'ö': 0xF6, '÷': 0xF7, 'ř': 0xF8, 'ů': 0xF9,
  'ú': 0xFA, 'ű': 0xFB, 'ü': 0xFC, 'ý': 0xFD, 'ţ': 0xFE, '˙': 0xFF,
};

export function encodeIso88592(str) {
  const s = String(str || '');
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if (code === 0x0A || (code >= 0x20 && code <= 0x7E)) out[i] = code;
    else if (ISO88592_SPECIAL[ch] !== undefined) out[i] = ISO88592_SPECIAL[ch];
    else out[i] = 0x20;
  }
  return out;
}

function cleanUpnText(s, maxLen = 33) {
  const raw = String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  let out = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x20 && code <= 0x7E) || ISO88592_SPECIAL[ch] !== undefined) out += ch;
    if (out.length >= maxLen) break;
  }
  return out.trim();
}

function asciiAlnumUpn(s, maxLen = 34) {
  return String(s || '').replace(/\s+/g, '').replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, maxLen);
}

export function normalizeIban(value = '') {
  const iban = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^SI\d{17}$/.test(iban)) return '';
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1 ? iban : '';
}

export function buildUpnReference(projectNumber = '') {
  const digits = String(projectNumber || '').replace(/\D/g, '').slice(-12);
  return `SI00 ${digits.padStart(12, '0')}`;
}

export function validUpnReference(value = '') {
  return /^SI00\s?\d{12}$/i.test(String(value || '').replace(/\s+/g, ''));
}

export function getArabaConfig(snapOverride = null) {
  if (snapOverride && snapOverride.arabaCfg) return snapOverride.arabaCfg;
  const o = state.order || {};
  const cfg = o.arabaCfg || {};
  const pct = Math.min(100, Math.max(5, Number(cfg.pct ?? 30) || 30));
  const iban = String(cfg.iban || '').trim();
  const recipient = String(cfg.recipient || 'Roksal d.o.o.').trim();
  const recipientStreet = String(cfg.recipientStreet || 'Savska Loka 21').trim();
  const recipientCity = String(cfg.recipientCity || '4000 Kranj').trim();
  const stripeUrl = String(cfg.stripeUrl || '').trim();
  const refNum = String(o.number || state.project?.number || '2026001');
  const reference = buildUpnReference(refNum);
  return { pct, iban, recipient, recipientStreet, recipientCity, stripeUrl, reference };
}

export function buildUpnQrPayload({
  payerIban = '',
  deposit = false,
  withdrawal = false,
  payerRef = '',
  payerName = 'Kupec',
  payerStreet = '',
  payerCity = '',
  amountEur = 0,
  paymentDate = '',
  urgent = false,
  purposeCode = 'OTHR',
  purpose = 'Araba za WPC ponudbo',
  dueDate = '',
  iban = '',
  reference = '',
  recipientName = 'Roksal d.o.o.',
  recipientStreet = 'Savska Loka 21',
  recipientCity = '4000 Kranj',
} = {}) {
  const cleanIban = normalizeIban(iban);
  if (!cleanIban) throw new TypeError('Neveljaven IBAN prejemnika; UPN QR ni mogoče ustvariti.');
  if (!validUpnReference(reference)) throw new TypeError('Neveljaven UPN sklic; UPN QR ni mogoče ustvariti.');
  const cents = String(Math.min(99999999999, Math.max(0, Math.round(Number(amountEur || 0) * 100)))).padStart(11, '0');
  const cleanRef = asciiAlnumUpn(reference, 26);
  const code4 = String(purposeCode || 'OTHR').replace(/[^A-Za-z]/g, '').toUpperCase().padEnd(4, 'X').slice(0, 4);
  const d = dueDate !== undefined && dueDate !== null && String(dueDate) !== ''
    ? cleanUpnText(dueDate, 10)
    : (dueDate === null ? '' : (() => {
        const dt = new Date(Date.now() + 7 * 86400000);
        return `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}.${dt.getFullYear()}`;
      })());

  // ZBS UPN QR: natanko 19 podatkovnih polj (1..19) + 20. vrstica 3-mestna kontrolna vsota (strlen(N1..N19) + 19)
  const fields19 = [
    'UPNQR',                                      // 1. Vodilni slog (5)
    asciiAlnumUpn(payerIban, 19),                 // 2. IBAN plačnika (19)
    deposit ? 'X' : '',                           // 3. Polog (1)
    withdrawal ? 'X' : '',                        // 4. Dvig (1)
    asciiAlnumUpn(payerRef, 26),                  // 5. Referenca plačnika (26)
    cleanUpnText(payerName, 33),                  // 6. Ime plačnika (33)
    cleanUpnText(payerStreet, 33),                // 7. Ulica in št. plačnika (33)
    cleanUpnText(payerCity, 33),                  // 8. Kraj plačnika (33)
    cents,                                        // 9. Znesek v centih (11)
    cleanUpnText(paymentDate, 10),                // 10. Datum plačila (10)
    urgent ? 'X' : '',                            // 11. Nujno (1)
    code4,                                        // 12. Koda namena (4)
    cleanUpnText(purpose, 42),                    // 13. Namen plačila (42)
    d,                                            // 14. Rok plačila (10)
    cleanIban,                                    // 15. IBAN prejemnika (34)
    cleanRef,                                     // 16. Referenca prejemnika (26)
    cleanUpnText(recipientName, 33),              // 17. Ime prejemnika (33)
    cleanUpnText(recipientStreet, 33),            // 18. Ulica in št. prejemnika (33)
    cleanUpnText(recipientCity, 33),              // 19. Kraj prejemnika (33)
  ];
  const body19 = fields19.map((l) => l + '\n').join('');
  const chk = String(body19.length).padStart(3, '0'); // 20. Kontrolna vsota = vsota dolžin polj 1..19 + 19 ločil \n
  return `${body19}${chk}\n`;
}

export function buildUpnQrSVG(opts = {}) {
  const payload = buildUpnQrPayload(opts);
  const bytes = encodeIso88592(payload);
  try {
    // ZBS Tehnični standard UPN QR §5.1: obvezna Version 15 (77x77), ECC_M, Mode Byte, ECI vrednost 4 (ISO-8859-2)
    return { svg: qrSVG(payload, 36, 'M', { minVersion: 15, maxVersion: 15, eci: 4, bytes }), payload, bytes };
  } catch (e) {
    return { svg: '', payload, bytes };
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
  const shareId = (p.shareId && p.shareId.length >= 20) ? p.shareId : ('sh-' + csprngHex(12));
  if (state.project) state.project.shareId = shareId;
  const arabaCfg = getArabaConfig();
  const arabaEur = Math.round(((offer.total || 0) * arabaCfg.pct)) / 100;
  const qf = getQuoteFlow();
  return {
    v: 1,
    shareId,
    sourceInquiryId: o.sourceInquiryId || '',
    createdAt: new Date().toISOString(),
    project: {
      name: (!p.name || p.name === 'Nov projekt') ? [p.objekt, p.client, o.number || p.number].filter(Boolean).join(' · ') || 'Ponudba WoodCore' : p.name,
      number: p.number || '',
      orderNumber: o.number || '',
      sourceInquiryId: o.sourceInquiryId || '',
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
  // Shared customer quotes must always open from the public app entry, never from a staff-only route.
  const base = baseHref || (typeof location !== 'undefined' ? `${location.origin}/` : 'https://roksal-wpc-studio.vercel.app/');
  const tok = encodeSharePayload(snap);
  return `${base}#share=${tok}`;
}

export async function copyShareLink() {
  const payment = getArabaConfig();
  if (!normalizeIban(payment.iban)) {
    const msg = 'Ponudbe ni mogoče izdati: v nastavitvah vnesite veljaven IBAN prejemnika (kontrolna vsota mod-97).';
    toast(msg);
    return { ok: false, url: '', snap: null, error: 'invalid_iban' };
  }
  if (!validUpnReference(payment.reference)) {
    const msg = 'Ponudbe ni mogoče izdati: referenca UPN mora biti SI00 in natanko 12 števk.';
    toast(msg);
    return { ok: false, url: '', snap: null, error: 'invalid_reference' };
  }
  const qf = getQuoteFlow();
  const nowIso = new Date().toISOString();
  if (!qf.status || qf.status === 'draft') qf.status = 'sent';
  qf.sentAt = qf.sentAt || nowIso;
  commit();
  const snap = buildShareSnapshot();
  state.order = state.order || {};
  state.order.publishedShareId = snap.shareId;
  commit();
  const b64Payload = encodeSharePayload(snap);
  let url = buildShareUrl(null, snap);
  try {
    const rawMap = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('roksal-shares-local-v1') || '{}') : {};
    const keys = Object.keys(rawMap);
    while (keys.length >= 3) delete rawMap[keys.shift()];
    rawMap[snap.shareId] = snap;
    if (typeof localStorage !== 'undefined') localStorage.setItem('roksal-shares-local-v1', JSON.stringify(rawMap));
  } catch (e) { /* tiho */ }
  // Strežniški zapis + HMAC podpis ponudbe na /api/store (preprečuje prirejanje cene v URL-ju)
  if (typeof fetch !== 'undefined') {
    try {
      const r = await fetch('/api/store', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'share.save', shareId: snap.shareId, snapshot: snap, shareB64: b64Payload }),
      });
      const saved = await r.json().catch(() => ({}));
      if (!r.ok || !saved?.shareSig) {
        const error = saved.error || `Centralna hramba ni potrdila izdaje ponudbe (${r.status}).`;
        toast(error);
        return { ok: false, url: '', snap: null, error: 'storage_not_confirmed' };
      }
      // Veljavnost (expiresAt) preveri streznik ob vsakem dejanju; vsebine podpisa ne spreminjamo,
      // sicer se HMAC podpis ponudbe ne ujema vec in stranka podpisa ne more oddati.
      snap._shareSig = saved.shareSig;
      snap._shareB64 = b64Payload;
      url = buildShareUrl(null, snap);
    } catch (e) {
      toast('Centralna hramba ni dosegljiva. Ponudba ni izdana in povezave ni mogoče deliti.');
      return { ok: false, url: '', snap: null, error: 'storage_unreachable' };
    }
  } else {
    toast('Centralna hramba ni dosegljiva. Ponudba ni izdana.');
    return { ok: false, url: '', snap: null, error: 'storage_unreachable' };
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
    pv.innerHTML = `<div class="share-card"><b>Povezava za ogled in potrditev ponudbe je pripravljena${ok ? ' v odložišču' : ''}.</b><br>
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

export async function recordShareViewed(activeSnap = null) {
  const sid = activeSnap?.shareId || state.project?.shareId;
  if (!sid || typeof fetch === 'undefined') return null;
  // Varnostna mreza: uporabnik nima nikoli svoje kopije povezave brez podpisa iz Pisarne (podpis bi bil zavrnjen).
  if (!snap._shareSig && typeof console !== 'undefined') console.warn('[share] manjka podpis ponudbe iz Pisarne');
  let response;
  let result;
  try {
    response = await fetch('/api/store', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.viewed', shareId: sid }),
    });
    result = await response.json().catch(() => ({}));
  } catch { return null; }
  if (!response.ok || !result?.quoteFlow) return null;
  const qf = { ...getQuoteFlow(), ...result.quoteFlow };
  if (activeSnap) activeSnap.quoteFlow = { ...(activeSnap.quoteFlow || {}), ...qf };
  state.order = state.order || {};
  state.order.quoteFlow = { ...(state.order.quoteFlow || {}), ...qf };
  commit();
  try { bus.emit('quote-flow-updated', qf); } catch (e) { /* tiho */ }
  appendOpLog('quote.viewed', { shareId: sid, count: qf.viewedCount }).catch(() => {});
  return qf;
}

export async function recordQuoteSignature({
  signerName, comment = '', sigData = '', arabaPct = 30, arabaEur = 0, arabaMethod = 'upn', paidNow = false,
  verifiedEmail = '', verifiedSub = '', authProvider = '', payerStreet = '', payerCity = '',
} = {}, activeSnap = null) {
  const nowIso = new Date().toISOString();
  const author = String(signerName || state.project?.client || 'Stranka').trim() || 'Stranka';
  const snap = activeSnap || buildShareSnapshot();
  if (!snap?.shareId) return { ok: false, error: 'Ponudba nima veljavne strežniške oznake.' };
  const signature = {
    signerName: author,
    comment: String(comment || '').trim(),
    payerStreet: String(payerStreet || '').trim().slice(0, 120),
    payerCity: String(payerCity || '').trim().slice(0, 120),
    sigData: String(sigData || ''),
    arabaPct: Number(arabaPct || 30),
    arabaEur: Number(arabaEur || 0),
    arabaMethod: arabaMethod === 'stripe' ? 'stripe' : 'upn',
    signedAt: nowIso,
    ...(verifiedEmail ? { verifiedEmail: String(verifiedEmail).trim().toLowerCase(), verifiedSub: String(verifiedSub || ''), authProvider: String(authProvider || 'google') } : {}),
  };
  let response;
  let result;
  try {
    response = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'share.sign', shareId: snap.shareId, signature,
        shareSig: activeSnap?._shareSig || snap._shareSig || '',
        // Vsebino pošljemo iz povezave, po kateri je stranka odprla ponudbo (to je natanko podpisana izdaja).
        shareB64: activeSnap?._shareB64 || snap._shareB64 || [],
      }),
    });
    result = await response.json().catch(() => ({}));
  } catch {
    return { ok: false, error: 'Centralna hramba trenutno ni dosegljiva. Ponudba ni podpisana.' };
  }
  if (!response.ok || !result?.quoteFlow) {
    return { ok: false, error: result?.error || `Centralna hramba ni potrdila podpisa (${response.status}).` };
  }

  const qf = { ...getQuoteFlow(), ...result.quoteFlow };
  const canonical = qf.signature || signature;
  const fbText = comment
    ? `${comment} (podpisano · araba ${canonical.arabaPct} % = ${Number(canonical.arabaEur || 0).toFixed(2).replace('.', ',')} €)`
    : `Ponudba elektronsko podpisana · potrjena araba ${canonical.arabaPct} % (${Number(canonical.arabaEur || 0).toFixed(2).replace('.', ',')} € prek ${canonical.arabaMethod === 'stripe' ? 'Stripe' : 'UPN QR'})`;
  const entry = { author, status: 'approved', comment: fbText, iso: canonical.signedAt || nowIso };
  state.project = state.project || {};
  state.project.clientFeedback = Array.isArray(state.project.clientFeedback) ? state.project.clientFeedback : [];
  state.project.clientFeedback.push(entry);
  snap.feedback = [...(snap.feedback || []), entry].slice(-15);
  snap.quoteFlow = { ...(snap.quoteFlow || {}), ...qf };
  if (state.order) {
    state.order.status = canonical.paidVerified ? 'potrjeno – araba plačana' : 'podpisana ponudba';
    state.order.offer = { ...(state.order.offer || {}), status: 'izdelana', signedBy: author, signedAt: canonical.signedAt || nowIso };
  }
  if (typeof history !== 'undefined' && history.replaceState && typeof location !== 'undefined' && location.hash.startsWith('#share=')) {
    try { history.replaceState(null, '', '#share=' + encodeSharePayload(snap)); } catch { /* tiho */ }
  }
  commit();
  appendOpLog('quote.signed', { signerName: author, arabaEur: canonical.arabaEur, arabaMethod: canonical.arabaMethod, paidNow }).catch(() => {});
  return { ok: true, entry, snap, quoteFlow: qf };
}

export async function markQuotePaid(paidRef = 'Potrjeno plačilo arabe', activeSnap = null, { byCustomer = false } = {}) {
  const sid = activeSnap?.shareId || state.project?.shareId;
  if (!sid || typeof fetch === 'undefined') return { ok: false, error: 'Ponudba ni dosegljiva v centralni hrambi.' };
  const ref = String(paidRef || 'Potrjeno plačilo arabe').slice(0, 160);
  let response;
  let result;
  try {
    response = await fetch('/api/store', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: byCustomer ? 'share.paid_notice' : 'share.paid', shareId: sid, paidRef: ref }),
    });
    result = await response.json().catch(() => ({}));
  } catch {
    return { ok: false, error: 'Centralna hramba trenutno ni dosegljiva. Plačilno stanje ni posodobljeno.' };
  }
  if (!response.ok || !result?.quoteFlow) {
    return { ok: false, error: result?.error || `Centralna hramba ni potrdila spremembe (${response.status}).` };
  }
  const qf = { ...getQuoteFlow(), ...result.quoteFlow };
  // Pisarna mora novo stanje videti takoj v prodajnem toku (brez ročnega osveževanja).
  state.order = state.order || {};
  state.order.quoteFlow = { ...(state.order.quoteFlow || {}), ...qf };
  if (!byCustomer && qf.paidVerified) {
    if (state.order) state.order.status = 'potrjeno – araba plačana';
  }
  if (activeSnap) activeSnap.quoteFlow = { ...(activeSnap.quoteFlow || {}), ...qf };
  commit();
  appendOpLog(byCustomer ? 'quote.paid-notice' : 'quote.paid', { paidRef: ref, paidAt: qf.paidAt || null }).catch(() => {});
  return { ok: true, quoteFlow: qf };
}

export async function revokeShareLink() {
  const sid = state.project?.shareId;
  if (!sid) {
    toast('Za ta projekt še ni izdane deljive povezave.');
    return false;
  }
  if (typeof fetch === 'undefined') {
    toast('Preklic ni potrjen: centralna hramba ni dosegljiva.');
    return false;
  }
  let response;
  let body = {};
  try {
    response = await fetch('/api/store', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.revoke', shareId: sid }),
    });
    body = await response.json().catch(() => ({}));
  } catch {
    toast('Preklic ni potrjen: centralna hramba trenutno ni dosegljiva.');
    return false;
  }
  if (!response.ok) {
    toast(body.error || `Preklic ni potrjen (${response.status}).`);
    return false;
  }
  const qf = getQuoteFlow();
  qf.status = 'revoked';
  qf.revokedAt = new Date().toISOString();
  commit();
  toast('🚫 Deljiva povezava je preklicana v centralni hrambi.');
  return true;
}

export async function syncQuoteFlowFromServer() {
  const sid = state.order?.publishedShareId || state.project?.shareId || state.order?.quoteDraftId;
  if (!sid || typeof fetch === 'undefined') return null;
  try {
    const r = await fetch('/api/store?share=' + encodeURIComponent(sid) + '&_=' + Date.now(), { credentials: 'same-origin', cache: 'no-store' });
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

export async function recordClientFeedback({ author, status, comment }, activeSnap = null) {
  const entry = {
    author: String(author || state.project?.client || 'Stranka').trim() || 'Stranka',
    status: status === 'approved' ? 'approved' : 'comment',
    comment: String(comment || '').trim(),
    iso: new Date().toISOString(),
  };
  const snap = activeSnap || buildShareSnapshot();
  if (!snap?.shareId || typeof fetch === 'undefined') {
    return { ok: false, error: 'Ponudba ni dosegljiva v centralni hrambi.' };
  }
  let response;
  let result;
  try {
    response = await fetch('/api/store', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share.feedback', shareId: snap.shareId, entry }),
    });
    result = await response.json().catch(() => ({}));
  } catch {
    return { ok: false, error: 'Centralna hramba ni dosegljiva. Odziv ni bil poslan.' };
  }
  if (!response.ok) return { ok: false, error: result?.error || `Centralna hramba ni potrdila odziva (${response.status}).` };

  state.project = state.project || {};
  state.project.clientFeedback = Array.isArray(state.project.clientFeedback) ? state.project.clientFeedback : [];
  state.project.clientFeedback.push(entry);
  commit();
  appendOpLog('client.feedback', entry).catch(() => {});
  snap.feedback = [...(snap.feedback || []), entry].slice(-15);
  if (typeof history !== 'undefined' && history.replaceState && typeof location !== 'undefined' && location.hash.startsWith('#share=')) {
    try { history.replaceState(null, '', '#share=' + encodeSharePayload(snap)); } catch { /* tiho */ }
  }
  return { ok: true, entry, snap };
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
