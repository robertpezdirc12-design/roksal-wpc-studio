// Tehnične risbe in dokumentacija: celoten komplet dokumentov projekta z standardno
// glavo risbe (št. projekta, št. risbe, datum, avtor, revizija, material, površinska
// obdelava, tolerance, mere v MM, standardna merila 1:1 … 1:50).
import { round, bbox, bboxPad, bboxUnion, dist } from './geometry.js';
import { state, viewById, bomRows, profileById, commit, bus } from './state.js';
import { sheetSVG, sheetFits, computeBOM, computeCut, GROUP_LABELS } from './output.js';
import { primsToSVG, mapPrims } from './draw.js';
import { dimPrimitives } from './dims.js';
import { downloadCSV, toast } from './measure.js';
import { DISCLAIMER } from './norms.js';
import { computeWind, solidityRatio, WIND_ZONES, TERRAIN, WIND_DISCLAIMER } from './wind.js';
import { computeSnow, pitchFromSlope, SNOW_REGIONS, SNOW_DISCLAIMER } from './snow.js';
import { computeSpan, spanTable, WPC_DEFAULTS, SPAN_DISCLAIMER } from './span.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

export const STANDARD_SCALES = [1, 2, 5, 10, 20, 50];
export const DOC_TYPES = {
  site: { code: 'SP', title: 'Situacijski načrt', purpose: 'Položaj konstrukcije na objektu' },
  plan: { code: 'PL', title: 'Tloris', purpose: 'Pogled od zgoraj' },
  front: { code: 'EL', title: 'Čelni pogled', purpose: 'Celotna širina in višina' },
  side: { code: 'SI', title: 'Stranski pogled', purpose: 'Globina in višine' },
  section: { code: 'SC', title: 'Prerez', purpose: 'Sestava konstrukcije' },
  detail: { code: 'DT', title: 'Detajlni načrti', purpose: 'Pritrditve, spoji in vogali' },
  assembly: { code: 'MA', title: 'Montažni načrt', purpose: 'Vrstni red montaže' },
  bom: { code: 'KO', title: 'Kosovnica', purpose: 'Seznam vseh elementov' },
  cutlist: { code: 'RL', title: 'Razrezna lista', purpose: 'Natančne dolžine posameznih kosov' },
  fixing: { code: 'PR', title: 'Pritrdilni načrt', purpose: 'Vijaki, sidra, sponke' },
  control: { code: 'KK', title: 'Kontrolni list', purpose: 'Kontrola pred izdelavo in montažo' },
};

// razvrsti pogled v tip dokumenta po imenu
export function viewType(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('tloris')) return 'plan';
  if (n.includes('pogled') && !n.includes('stranski')) return 'front';
  if (n.includes('stranski')) return 'side';
  if (n.includes('prerez')) return 'section';
  return 'detail';
}
const MODULE_NAMES = { wpcfence: 'WPC ograja', deck: 'Terasa', stairs: 'Stopnice', facade: 'Fasada' };

function viewGenKey(view) {
  const counts = {};
  for (const e of view.entities) {
    const k = e.meta && e.meta.genKey;
    if (k) counts[k] = (counts[k] || 0) + 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : 'other';
}

// standardna merila: najmanjše standardno, ki se prilega listu
export function standardScale(viewId, availW, availH) {
  const pref = el('doc-scale')?.value || 'auto';
  if (pref !== 'auto') {
    const s = +pref;
    return STANDARD_SCALES.includes(s) ? s : 20;
  }
  for (const s of STANDARD_SCALES) if (sheetFits(viewId, s, availW, availH)) return s;
  return 50;
}

// ---- celoten komplet dokumentov ----
export function buildDocSet() {
  const docs = [];
  const p = state.project;
  const dims = (el('doc-format')?.value === 'A4') ? { w: 297, h: 210 } : { w: 420, h: 297 };
  const availW = dims.w - 24, availH = dims.h - 24 - 40;

  docs.push({ type: 'site', kind: 'site', title: DOC_TYPES.site.title, purpose: DOC_TYPES.site.purpose, module: '' });
  // pogledi po modulih
  const byModule = new Map();
  for (const v of state.views) {
    if (!v.entities.length) continue;
    const gk = viewGenKey(v);
    if (!byModule.has(gk)) byModule.set(gk, []);
    byModule.get(gk).push(v);
  }
  for (const [gk, views] of byModule) {
    const mod = MODULE_NAMES[gk] || 'Ostalo';
    for (const v of views) {
      const t = viewType(v.name);
      docs.push({ type: t, kind: 'view', viewId: v.id, title: `${DOC_TYPES[t].title} – ${mod}`, purpose: DOC_TYPES[t].purpose, module: mod, scale: standardScale(v.id, availW, availH) });
    }
  }
  docs.push({ type: 'assembly', kind: 'assembly', title: DOC_TYPES.assembly.title, purpose: DOC_TYPES.assembly.purpose, module: '' });
  docs.push({ type: 'bom', kind: 'bom', title: DOC_TYPES.bom.title, purpose: DOC_TYPES.bom.purpose, module: '' });
  docs.push({ type: 'cutlist', kind: 'cutlist', title: DOC_TYPES.cutlist.title, purpose: DOC_TYPES.cutlist.purpose, module: '' });
  docs.push({ type: 'fixing', kind: 'fixing', title: DOC_TYPES.fixing.title, purpose: DOC_TYPES.fixing.purpose, module: '' });
  docs.push({ type: 'control', kind: 'control', title: DOC_TYPES.control.title, purpose: DOC_TYPES.control.purpose, module: '' });

  // oštevilčenje risb: PROJEKTNA-ŠT-TIP-ZAP
  const counters = {};
  docs.forEach((d, i) => {
    const code = DOC_TYPES[d.type].code;
    counters[code] = (counters[code] || 0) + 1;
    d.code = code;
    d.docNo = `${p.number || 'RS'}-${code}${String(counters[code]).padStart(2, '0')}`;
    d.seq = i + 1;
  });
  return docs;
}

// ---- standardna glava risbe ----
export function titleBlockHTML(d) {
  const p = state.project;
  return `
  <table class="title-block doc-tb">
    <tr>
      <td class="tb-label">Naročnik</td><td>${esc(p.client || '—')}</td>
      <td class="tb-label">Projekt</td><td>${esc(p.name)}</td>
      <td class="tb-label">Št. projekta</td><td><b>${esc(p.number || '—')}</b></td>
      <td class="tb-label">Št. naročila</td><td><b>${esc(state.order?.number || '—')}</b></td>
    </tr>
    <tr>
      <td class="tb-label">Dokument</td><td>${esc(d.title)}</td>
      <td class="tb-label">Št. risbe</td><td><b>${esc(d.docNo)}</b></td>
      <td class="tb-label">Merilo</td><td><b>${d.scale ? '1:' + d.scale : '—'}</b></td>
    </tr>
    <tr>
      <td class="tb-label">Izdelal</td><td>${esc(p.author || '—')}</td>
      <td class="tb-label">Datum</td><td>${esc(p.date || '—')}</td>
      <td class="tb-label">Revizija</td><td>${esc(p.rev || 'A')}</td>
    </tr>
    <tr>
      <td class="tb-label">Material</td><td colspan="3">${esc(p.material || '—')}</td>
      <td class="tb-label">Površinska obdelava</td><td>${esc(p.finish || '—')}</td>
    </tr>
    <tr>
      <td class="tb-label">Tolerance</td><td colspan="3">${esc(p.tolerance || '—')}</td>
      <td class="tb-label">Enote</td><td><b>MM</b> (glavna proizvodna enota)</td>
    </tr>
    <tr>
      <td class="tb-label">Namen</td><td colspan="5">${esc(d.purpose)} · List ${d.seq}</td>
    </tr>
  </table>`;
}

// ---- situacijski načrt (položaj konstrukcij na objektu) ----
export function sitePlanSVG() {
  const regions = [
    { key: 'wpcfence', view: 'wf-plan', label: 'Ograja' },
    { key: 'deck', view: 'deck-plan', label: 'Terasa' },
    { key: 'stairs', view: 'stair-plan', label: 'Stopnice' },
    { key: 'facade', view: 'fac-elev', label: 'Fasada' },
  ].filter(r => {
    const v = viewById(r.view);
    return v && v.entities.length > 0;
  });
  if (!regions.length) return '';
  // shematska postavitev modulov (vrsta brez prekrivanja, realne mere ohranjene)
  const raw = [];
  for (const r of regions) {
    const v = viewById(r.view);
    let bb = null;
    for (const e of v.entities) {
      const b2 = bbox(e.pts);
      bb = bboxUnion(bb, b2);
    }
    if (bb) raw.push({ ...r, bb });
  }
  raw.sort((a, b) => (b.bb.w * b.bb.h) - (a.bb.w * a.bb.h));
  const gapX = Math.max(...raw.map(r => r.bb.w)) * 0.12 + 600;
  let cursorX = 0;
  const maxH = Math.max(...raw.map(r => r.bb.h));
  const boxes = raw.map(r => {
    const off = { x: cursorX - r.bb.minx, y: (maxH - r.bb.h) / 2 - r.bb.miny };
    cursorX += r.bb.w + gapX;
    return { ...r, bb: { ...r.bb, minx: r.bb.minx + off.x, maxx: r.bb.maxx + off.x, miny: r.bb.miny + off.y, maxy: r.bb.maxy + off.y } };
  });
  let site = null;
  for (const b of boxes) site = bboxUnion(site, b.bb);
  const pad = Math.max(1500, Math.max(site.w, site.h) * 0.18);
  site = bboxPad(site, pad);
  const prims = [];
  // rob objekta / zemljišča
  prims.push({ kind: 'poly', pts: [
    { x: site.minx, y: site.miny }, { x: site.maxx, y: site.miny },
    { x: site.maxx, y: site.maxy }, { x: site.minx, y: site.maxy },
  ], closed: true, stroke: '#8a8f98', w: 150, dash: [400, 200] });
  const lines = [
    { a: { x: site.minx, y: site.maxy }, b: { x: site.maxx, y: site.maxy }, color: '#bbb', w: 100 },
    { a: { x: site.minx, y: site.miny }, b: { x: site.maxx, y: site.miny }, color: '#bbb', w: 100 },
  ];
  prims.push(...lines.map(l => ({ kind: 'line', ...l })));
  for (const b of boxes) {
    prims.push({ kind: 'poly', pts: [
      { x: b.bb.minx, y: b.bb.miny }, { x: b.bb.maxx, y: b.bb.miny },
      { x: b.bb.maxx, y: b.bb.maxy }, { x: b.bb.minx, y: b.bb.maxy },
    ], closed: true, stroke: '#1d4ed8', w: 110 });
    const labelSize = Math.min(Math.min(b.bb.w, b.bb.h) * 0.24, site.w * 0.03);
    prims.push({ kind: 'text', p: { x: (b.bb.minx + b.bb.maxx) / 2, y: (b.bb.miny + b.bb.maxy) / 2 }, text: b.label, size: Math.max(site.w * 0.014, labelSize), color: '#1d4ed8', anchor: 'middle', bold: true });
    // kotne oznake položaja (linearne)
    prims.push({ kind: 'text', p: { x: b.bb.minx, y: b.bb.maxy + site.h * 0.03 }, text: `x=${round(b.bb.minx)} y=${round(b.bb.miny)}`, size: site.w * 0.018, color: '#555', anchor: 'start' });
    prims.push({ kind: 'text', p: { x: b.bb.minx, y: b.bb.maxy + site.h * 0.07 }, text: `${round(b.bb.w)} × ${round(b.bb.h)} mm`, size: site.w * 0.018, color: '#555', anchor: 'start' });
  }
  // severna puščica
  const ns = { x: site.maxx - site.w * 0.06, y: site.maxy - site.h * 0.06 };
  prims.push({ kind: 'line', a: { x: ns.x, y: ns.y }, b: { x: ns.x, y: ns.y + site.h * 0.12 }, color: '#111', w: 130 });
  prims.push({ kind: 'text', p: { x: ns.x, y: ns.y + site.h * 0.16 }, text: 'S', size: site.w * 0.03, color: '#111', anchor: 'middle', bold: true });
  prims.push({ kind: 'text', p: { x: site.minx + site.w * 0.02, y: site.maxy - site.h * 0.04 }, text: 'SITUACIJSKI NAČRT – mere v mm', size: site.w * 0.028, color: '#111', anchor: 'start', bold: true });
  prims.push({ kind: 'text', p: { x: site.minx + site.w * 0.02, y: site.miny + site.h * 0.04 }, text: 'Shematski prikaz modulov z realnimi merami – za dejanski položaj na objektu upoštevajte montažni načrt.', size: site.w * 0.017, color: '#666', anchor: 'start' });
  const maxY = site.maxy;
  const mapped = mapPrims(prims, q => ({ x: q.x, y: maxY - q.y }), true);
  // okvir: vsebina v preslikanih koordinatah y ∈ [−0.25h, 1.1h]
  const vx = site.minx - site.w * 0.06, vy = -site.h * 0.3, vw = site.w * 1.12, vh = site.h * 1.55;
  return `<svg width="100%" height="100%" viewBox="${vx} ${vy} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" class="sheet-svg">
    <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#fff"/>
    ${primsToSVG(mapped)}</svg>`;
}

// ---- vsebine dokumentov ----
function bomTableHTML() {
  const rows = computeBOM();
  return `<table class="data doc-table">
    <thead><tr><th>Št</th><th>Koda</th><th>Naziv</th><th>Prerez</th><th>Sloj</th><th>Dolžina kosa</th><th>Kosov</th><th>En.</th><th>Skupaj</th><th>Masa</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${r.pos}</td><td><code>${esc(r.code)}</code></td><td>${esc(r.name)}</td><td>${esc(r.spec)}</td>
      <td>${esc(GROUP_LABELS[r.group] || '—')}</td><td class="num">${esc(r.pieceLenText)}</td>
      <td class="num">${String(r.qty).replace('.', ',')}</td><td>${r.unit}</td>
      <td class="num">${r.totalLen ? r.totalLen + ' mm' : '—'}</td><td class="num">${r.mass ? round(r.mass, 1) + ' kg' : '—'}</td></tr>`).join('')}</tbody>
  </table>
  <p class="hint">Skupaj: ${rows.length} pozicij · masa ${round(rows.reduce((s, r) => s + (r.mass || 0), 0), 1)} kg. Mere v MM.</p>`;
}

function cutListHTML() {
  const res = computeCut();
  let html = '<table class="data doc-table"><thead><tr><th>Oznaka</th><th>Profil</th><th>Koda</th><th>Dolžina (mm)</th><th>Palica</th><th>Vrstni red</th></tr></thead><tbody>';
  let n = 0;
  for (const g of res.groups) {
    g.bars.forEach((b, bi) => b.cuts.forEach((c, ci) => {
      n++;
      html += `<tr><td><code>${esc(c.label || '')}</code></td><td>${esc(g.profile)}</td><td><code>${esc(g.code || '')}</code></td>
        <td class="num"><b>${round(c.len, 1)}</b></td><td>${(b.source === 'skladišče' ? 'O' : 'P') + (bi + 1)}</td><td>${ci + 1}</td></tr>`;
    }));
  }
  html += `</tbody></table><p class="hint">${n} kosov · tolerance razreza ±0,5 mm · žaga ${res.kerf} mm · vse dolžine v MM.</p>`;
  return html;
}

function fixingPlanHTML() {
  const rows = computeBOM().filter(r => r.group === 'pritrditev' || r.group === 'sidranje');
  return `<table class="data doc-table">
    <thead><tr><th>Koda</th><th>Element</th><th>Količina</th><th>En.</th><th>Opomba</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><code>${esc(r.code)}</code></td><td>${esc(r.name)}</td>
      <td class="num"><b>${String(r.qty).replace('.', ',')}</b></td><td>${r.unit}</td><td class="muted">${esc(r.note || '')}</td></tr>`).join('')}</tbody>
  </table>
  <p class="hint">Pravila: vijaki 5×60 skozi oblogo v nosilec (2 na kos) · sponke pri vsakem stiku · sidra glede na podlago (beton/opeka/les) · kotniki na vogalih.</p>`;
}

function assemblyHTML() {
  const steps = [...state.assembly].sort((a, b) => (a.genKey || '').localeCompare(b.genKey || '') || a.n - b.n);
  const genName = (k) => MODULE_NAMES[k] || k;
  let last = null;
  return steps.map(s => {
    const head = s.genKey !== last ? `<h4>${genName(s.genKey)}</h4>` : '';
    last = s.genKey;
    return `${head}<div class="doc-step"><b>${s.n}.</b> <b>${esc(s.title)}</b> – ${esc(s.desc)}
      ${s.items && s.items.length ? `<span class="muted"> (${s.items.map(i => `${esc(i.name)}: ${esc(String(i.qty))}`).join('; ')})</span>` : ''}</div>`;
  }).join('') || '<div class="muted">Ni korakov montaže.</div>';
}

function controlListHTML() {
  const items = [
    ['sp-1', 'Mere na objektu preverjene (merjeno / ocenjeno)', 'splošno'],
    ['sp-2', 'Risbe, mere in tolerance potrjene', 'splošno'],
    ['sp-3', 'Material naročen po kosovnici (kode profilov)', 'splošno'],
    ['sp-4', 'Orodja, stroji in varnostna oprema pripravljeni', 'splošno'],
    ['pr-1', 'Kosi razrezani po razrezni listi (±0,5 mm)', 'pred izdelavo'],
    ['pr-2', 'Oznake (QR) nalepljene na kose', 'pred izdelavo'],
    ['pr-3', 'Uporabni ostanki shranjeni v skladišče', 'pred izdelavo'],
    ['pr-4', 'Mere kosov naključno preverjene', 'pred izdelavo'],
    ['mo-1', 'Tloris in položaji preneseni na objekt', 'pred montažo'],
    ['mo-2', 'Sidranje prilagojeno vrsti podlage', 'pred montažo'],
    ['mo-3', 'Dilatacijske reže vzpostavljene (4–6 mm, 10 mm ob steni)', 'pred montažo'],
    ['mo-4', 'Nagib za odvodnjavanje preverjen (1–2 %)', 'pred montažo'],
    ['mo-5', 'Ograje in ročaji varni in stabilni', 'pred montažo'],
    ['mo-6', 'Kontrolni list izpolnjen in podpisan', 'pred montažo'],
  ];
  const checks = state.project.checks || {};
  let html = '', group = '';
  for (const [id, text, g] of items) {
    if (g !== group) { html += `<h4>${g}</h4>`; group = g; }
    html += `<label class="chk doc-check"><input type="checkbox" data-check="${id}" ${checks[id] ? 'checked' : ''}> ${esc(text)}</label>`;
  }
  return html + `<p class="hint">Odgovorna oseba: ______________________ &nbsp; Datum: __________ &nbsp; Podpis: __________</p>`;
}

// ---- izpis dokumenta ----
export function docPageHTML(d) {
  let body = '';
  if (d.kind === 'view') body = `<div class="doc-body">${sheetSVG(d.viewId, d.scale || 20)}</div>`;
  else if (d.kind === 'site') body = `<div class="doc-body">${sitePlanSVG()}</div>`;
  else if (d.kind === 'bom') body = `<div class="doc-body">${bomTableHTML()}</div>`;
  else if (d.kind === 'cutlist') body = `<div class="doc-body">${cutListHTML()}</div>`;
  else if (d.kind === 'fixing') body = `<div class="doc-body">${fixingPlanHTML()}</div>`;
  else if (d.kind === 'assembly') body = `<div class="doc-body">${assemblyHTML()}</div>`;
  else if (d.kind === 'control') body = `<div class="doc-body">${controlListHTML()}</div>`;
  const dims = (el('doc-format')?.value === 'A4') ? { w: 297, h: 210 } : { w: 420, h: 297 };
  return `<div class="sheet doc-page" style="width:${dims.w}mm;height:${dims.h}mm" data-doc="${d.docNo}">
    <div class="sheet-header">
      <div class="sheet-title">${esc(d.title)} <span class="doc-no">${esc(d.docNo)}</span></div>
      <div class="sheet-sub">Namen: ${esc(d.purpose)}${d.module ? ' · ' + esc(d.module) : ''}</div>
    </div>
    ${body}
    <div class="sheet-note">MERE V MM · Merilo ${d.scale ? '1:' + d.scale : 'v izvirni velikosti'} · ${esc(DOC_TYPES[d.type].purpose)}</div>
    ${titleBlockHTML(d)}
  </div>`;
}

// ---- uporabniški vmesnik ----
export function refreshDocs() { renderDocSet(); }

export function initDokumentacija() {
  el('doc-generate')?.addEventListener('click', () => {
    ensureDocPages();
    toast('Komplet dokumentacije osvežen');
  });
  // Format in merilo vplivata na velikost/število listov; osveži seznam takoj,
  // da števec ne ostane v zastarelem stanju do naslednjega ročnega klika.
  for (const id of ['doc-format', 'doc-scale']) {
    el(id)?.addEventListener('change', () => {
      renderDocSet();
      const pages = el('doc-pages');
      if (pages?.dataset.force === '1') ensureDocPages();
    });
  }
  el('doc-print-all')?.addEventListener('click', () => {
    ensureDocPages();
    const pages = el('doc-pages');
    if (pages) printAll(pages);
  });
  // ob odprtju zavihka dokumentacije (ali tiskanja) se strani izrišejo
  document.addEventListener('click', (ev) => {
    try {
      if (ev.target && ev.target.closest && ev.target.closest('[data-o="doc"]')) setTimeout(ensureDocPages, 40);
    } catch (e) { /* tiho */ }
  }, true);
  el('doc-export-list')?.addEventListener('click', () => {
    const docs = buildDocSet();
    downloadCSV('dokumentacija-seznam.csv', [
      ['zap', 'st_risbe', 'tip', 'naslov', 'namen', 'modul', 'merilo'],
      ...docs.map(d => [d.seq, d.docNo, d.code, d.title, d.purpose, d.module || '', d.scale ? '1:' + d.scale : '']),
    ]);
  });
  let docTimer = null;
  bus.on('change', () => {
    const host = el('doc-pages');
    if (!el('tab-out')?.classList.contains('active') && host && host.children.length) return;
    clearTimeout(docTimer);
    docTimer = setTimeout(() => { if (el('doc-pages') && el('doc-pages').children.length) renderDocSet(); }, 120);
  });
  renderDocSet();
}

function printAll(node) {
  const root = document.getElementById('print-root');
  if (!root) { window.print(); return; }
  root.innerHTML = '';
  root.appendChild(node.cloneNode(true));
  document.title = 'Dokumentacija – ' + (state.project.name || '');
  window.print();
}

// ---- Ocena vetrne obremenitve (SIST EN 1991-1-4 + A101) ----
function fenceWindBase() {
  const g = state.generators && state.generators.wpcfence;
  if (!g || !g.params) return null;
  const p = g.params;
  const length = (p.segments || []).reduce((s, x) => s + (+x.length || 0), 0);
  const prof = profileById(p.boardProfile);
  const nums = String(prof?.spec || '21×140').match(/\d+/g) || [21, 140];
  const boardW = +nums[nums.length - 1] || 140; // vidna širina deske
  return {
    h: p.height || 1800,
    length: length || 6000,
    phi: solidityRatio(boardW, p.gap ?? 5),
    bay: p.postSpacingMax || 2000,
    boardW,
  };
}

export function renderWindReport() {
  const host = el('wind-report');
  if (!host) return;
  const base = fenceWindBase();
  if (!base) {
    host.innerHTML = `<h4>Ocena vetrne obremenitve (SIST EN 1991-1-4)</h4>
      <p class="muted">Ocena je na voljo za ograje in proste stene – najprej generirajte ograjo v zavihku Konstrukcije.</p>`;
    return;
  }
  state.wind = state.wind || { zone: 1, altitude: 300, terrain: 'II', returnCorner: 0 };
  const wcfg = state.wind;
  const r = computeWind({ ...wcfg, h: base.h, length: base.length, phi: base.phi, bay: base.bay });
  const f = (v, d = 2) => (isFinite(v) ? v : 0).toFixed(d).replace('.', ',');
  host.innerHTML = `
    <h4>Ocena vetrne obremenitve (SIST EN 1991-1-4 + SI NA A101)</h4>
    <div class="form-row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0">
      <label>Vetrna cona <select id="wind-zone">${Object.entries(WIND_ZONES).map(([k, z]) => `<option value="${k}" ${+wcfg.zone === +k ? 'selected' : ''}>${z.name}</option>`).join('')}</select></label>
      <label>Nadmorska višina (m) <input id="wind-alt" type="number" min="0" max="2500" step="50" value="${wcfg.altitude}" style="width:90px"></label>
      <label>Kategorija terena <select id="wind-terrain">${Object.keys(TERRAIN).map(k => `<option ${wcfg.terrain === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label>Vogalni povratek <select id="wind-corner">
        <option value="0" ${!wcfg.returnCorner ? 'selected' : ''}>brez</option>
        <option value="0.5" ${wcfg.returnCorner == 0.5 ? 'selected' : ''}>do 0,5·h</option>
        <option value="1" ${wcfg.returnCorner == 1 ? 'selected' : ''}>nad h</option>
      </select></label>
      <button class="btn small" id="wind-print">Natisni</button>
      <button class="btn small" id="wind-csv">CSV</button>
    </div>
    <p class="muted" style="font-size:12px">Izhodišča: ograja <b>${round(base.h)} mm</b> visoka, <b>${round(base.length)} mm</b> dolga ·
      razmerje polnosti φ = <b>${f(base.phi, 3)}</b> (deska ${base.boardW} mm + reža) · razpon stebrov <b>${round(base.bay)} mm</b> · l/h = ${f(base.length / base.h)}</p>
    <table class="data">
      <thead><tr><th>Korak (člen)</th><th>Vrednost</th><th>Podlaga</th></tr></thead>
      <tbody>${r.steps.map(s => `<tr><td>${esc(s.label)}</td><td><b>${esc(String(s.value).replace(/\./g, ','))}</b></td><td class="muted">${esc(s.ref)}</td></tr>`).join('')}</tbody>
    </table>
    <table class="data" style="margin-top:8px">
      <thead><tr><th>Cona (Fig. 7.19)</th><th>cp,net</th><th>w = qp·cp,net</th></tr></thead>
      <tbody>${['A', 'B', 'C', 'D'].map(z => `<tr><td>Cona ${z}</td><td>${f(r.cp[z], 2)}</td><td><b>${f(r.w[z] / 1000, 2)} kN/m²</b></td></tr>`).join('')}</tbody>
    </table>
    <p style="margin:10px 0"><b>Skupna sila na ograjo:</b> ${f(r.Fw / 1000, 2)} kN ·
      <b>na razpon stebra:</b> ${f(r.Fpost, 0)} N · <b>moment v podnožju:</b> ${f(r.Mpost, 0)} Nm</p>
    <div class="warn-box amber">${esc(WIND_DISCLAIMER)}</div>`;

  const onCfg = () => {
    state.wind = {
      zone: +el('wind-zone')?.value || 1,
      altitude: +el('wind-alt')?.value || 300,
      terrain: el('wind-terrain')?.value || 'II',
      returnCorner: +el('wind-corner')?.value || 0,
    };
    commit();
    renderDocSet();
  };
  for (const id of ['wind-zone', 'wind-alt', 'wind-terrain', 'wind-corner']) el(id)?.addEventListener('change', onCfg);
  el('wind-print')?.addEventListener('click', () => {
    import('./output.js').then(({ printElement }) => printElement(host, 'Ocena vetrne obremenitve – ' + (state.project?.name || '')));
  });
  el('wind-csv')?.addEventListener('click', () => {
    const rows = [['korak', 'vrednost', 'podlaga'], ...r.steps.map(s => [s.label, String(s.value), s.ref]),
      [], ['cone', 'cp,net', 'w_kN_m2'], ...['A', 'B', 'C', 'D'].map(z => [z, round(r.cp[z], 3), round(r.w[z] / 1000, 3)])];
    downloadCSV('veter-' + (state.project?.number || 'projekt') + '.csv', rows);
  });
}

// ---- Ocena sneg obtežbe (SIST EN 1991-1-3 + A101) – terase in nizko naklonske površine ----
function deckSnowBase() {
  const g = state.generators && state.generators.deck;
  if (!g || !g.params) return null;
  const p = g.params;
  const area = g.summary?.area || (p.length && p.width ? (p.length * p.width) / 1e6 : 0);
  return {
    area: area || 0,
    pitch: pitchFromSlope(p.slopePct ?? 0),
    joistSpacing: p.joistSpacing || 350,
  };
}

export function renderSnowReport() {
  const host = el('snow-report');
  if (!host) return;
  const base = deckSnowBase();
  if (!base) {
    host.innerHTML = `<h4>Ocena sneg obtežbe (SIST EN 1991-1-3 + SI NA A101)</h4>
      <p class="muted">Ocena je na voljo za terase in nizko naklonske površine – najprej generirajte teraso v zavihku Konstrukcije.</p>`;
    return;
  }
  state.snow = state.snow || { region: 'A2', altitude: 300 };
  const scfg = state.snow;
  const r = computeSnow({ ...scfg, pitch: base.pitch, area: base.area, joistSpacing: base.joistSpacing });
  const f = (v, d = 2) => (isFinite(v) ? v : 0).toFixed(d).replace('.', ',');
  host.innerHTML = `
    <h4>Ocena sneg obtežbe (SIST EN 1991-1-3 + SI NA A101)</h4>
    <div class="form-row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0">
      <label>Klimatska regija <select id="snow-region">${Object.entries(SNOW_REGIONS).map(([k, z]) => `<option value="${k}" ${scfg.region === k ? 'selected' : ''}>${z.name}</option>`).join('')}</select></label>
      <label>Nadmorska višina (m) <input id="snow-alt" type="number" min="0" max="2500" step="50" value="${scfg.altitude}" style="width:90px"></label>
      <button class="btn small" id="snow-print">Natisni</button>
      <button class="btn small" id="snow-csv">CSV</button>
    </div>
    <p class="muted" style="font-size:12px">Izhodišča: terasa <b>${f(base.area, 1)} m²</b> (vodoravna projekcija) · nagib <b>${f(base.pitch, 1)}°</b> ·
      razmik letev <b>${round(base.joistSpacing)} mm</b> · regija: ${esc(r.regionInfo.name)}</p>
    <table class="data">
      <thead><tr><th>Korak (člen)</th><th>Vrednost</th><th>Podlaga</th></tr></thead>
      <tbody>${r.steps.map(s => `<tr><td>${esc(s.label)}</td><td><b>${esc(String(s.value).replace(/\./g, ','))}</b></td><td class="muted">${esc(s.ref)}</td></tr>`).join('')}</tbody>
    </table>
    <p style="margin:10px 0"><b>Strešna obtežba s = ${f(r.s, 3)} kN/m²</b> · skupna sila na teraso: <b>${f(r.F, 2)} kN</b> ·
      linearna obtežba na letev: <b>${f(r.qJoist, 3)} kN/m</b> · kombinacija: ψ0 = ${f(r.psi0, 1)}</p>
    <div class="warn-box amber">${esc(SNOW_DISCLAIMER)}</div>`;

  const onCfg = () => {
    state.snow = {
      region: el('snow-region')?.value || 'A2',
      altitude: +el('snow-alt')?.value || 300,
    };
    commit();
    renderDocSet();
  };
  for (const id of ['snow-region', 'snow-alt']) el(id)?.addEventListener('change', onCfg);
  el('snow-print')?.addEventListener('click', () => {
    import('./output.js').then(({ printElement }) => printElement(host, 'Ocena sneg obtežbe – ' + (state.project?.name || '')));
  });
  el('snow-csv')?.addEventListener('click', () => {
    const rows = [['korak', 'vrednost', 'podlaga'], ...r.steps.map(s => [s.label, String(s.value), s.ref])];
    downloadCSV('sneg-' + (state.project?.number || 'projekt') + '.csv', rows);
  });
}

// ---- Razponske tabele: nosilnost in deformacija desk (EN 1995-1-1 po analogiji) ----
function deckSpanBase() {
  const g = state.generators && state.generators.deck;
  if (!g || !g.params) return null;
  const p = g.params;
  const prof = profileById(p.boardProfile);
  const nums = String(prof?.spec || '21×140').match(/\d+/g) || [21, 140];
  const thickness = +nums[0] || 21;
  const boardW = +nums[nums.length - 1] || 140;
  return { thickness, boardW, tributary: boardW + (p.gap ?? 5), currentSpacing: p.joistSpacing || 350 };
}

export function renderSpanReport() {
  const host = el('span-report');
  if (!host) return;
  const base = deckSpanBase();
  if (!base) {
    host.innerHTML = `<h4>Razponske tabele (EN 1995-1-1 po analogiji)</h4>
      <p class="muted">Tabele nosilnosti in deformacije so na voljo za terase – najprej generirajte teraso.</p>`;
    return;
  }
  state.spanProps = state.spanProps || { E: WPC_DEFAULTS.E, fmk: WPC_DEFAULTS.fmk, kdef: WPC_DEFAULTS.kdef };
  const props = state.spanProps;
  let S = 0;
  try { if (state.snow) S = computeSnow({ ...state.snow, pitch: 0, area: 1 }).s; } catch (e) { S = 0; }
  const r = computeSpan({ ...base, ...props, g: 0.3, Q: 1.5, S });
  const rows = spanTable({ ...base, ...props });
  const f = (v, d = 1) => (isFinite(v) ? v : 0).toFixed(d).replace('.', ',');
  const util = (v) => Math.min(100, Math.max(0, Math.round(v * 100)));
  host.innerHTML = `
    <h4>Razponske tabele – nosilnost in deformacija desk (EN 1995-1-1 po analogiji)</h4>
    <div class="form-row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0">
      <label>E (MPa) <input id="span-E" type="number" min="100" max="50000" step="100" value="${props.E}" style="width:90px"></label>
      <label>fm,k (MPa) <input id="span-fmk" type="number" min="1" max="200" step="0.5" value="${props.fmk}" style="width:80px"></label>
      <label>kdef <input id="span-kdef" type="number" min="0" max="5" step="0.1" value="${props.kdef}" style="width:70px"></label>
      <button class="btn small" id="span-print">Natisni</button>
      <button class="btn small" id="span-csv">CSV</button>
    </div>
    <p class="muted" style="font-size:12px">Izhodišča: deska <b>${round(base.thickness)}×${round(base.boardW)} mm</b> · nosilni pas <b>${round(base.tributary)} mm</b> ·
      trenutni razmik letev <b>${round(base.currentSpacing)} mm</b> · sneg iz nastavitev: <b>${f(S, 2)} kN/m²</b>
      ${r.defaultProps ? ' · <b style="color:#b45309">PRIMERJALNE vrednosti materiala – obvezno zamenjajte z ETA vrednostmi proizvajalca!</b>' : ''}</p>
    <table class="data">
      <thead><tr><th>Scenarij</th><th>g / Q / S (kN/m²)</th><th>s – trdnost</th><th>s – deformacija L/300</th><th>Dopustni razmik letev</th></tr></thead>
      <tbody>${rows.map(row => `<tr><td>${esc(row.name)}</td><td>${f(row.g, 1)} / ${f(row.Q, 1)} / ${f(row.S, 1)}</td>
        <td>${f(row.sStr, 0)} mm</td><td>${f(row.sDef, 0)} mm</td><td><b>${f(row.sMax, 0)} mm</b></td></tr>`).join('')}</tbody>
    </table>
    <p style="margin:10px 0">Preverjanje trenutnega razmika <b>${round(base.currentSpacing)} mm</b>:
      trdnost <b>${f(r.sigma, 2)} / ${f(r.fmd, 2)} MPa</b> (${util(r.utilStr)} %) ·
      deformacija <b>${f(r.wfin, 2)} / ${f(r.wLim, 2)} mm</b> (${util(r.utilDef)} %)
      ${r.inputs.current <= r.sMax ? ' – <b style="color:#15803d">znotraj dopustnega razpona</b>' : ' – <b style="color:#b91c1c">PRESEŽENO – zmanjšajte razmik letev</b>'}</p>
    <table class="data" style="margin-top:8px">
      <thead><tr><th>Korak (formula)</th><th>Vrednost</th><th>Podlaga</th></tr></thead>
      <tbody>${r.steps.map(s => `<tr><td>${esc(s.label)}</td><td><b>${esc(String(s.value).replace(/\./g, ','))}</b></td><td class="muted">${esc(s.ref)}</td></tr>`).join('')}</tbody>
    </table>
    <div class="warn-box amber">${esc(SPAN_DISCLAIMER)}</div>`;

  const onCfg = () => {
    state.spanProps = {
      E: +el('span-E')?.value || WPC_DEFAULTS.E,
      fmk: +el('span-fmk')?.value || WPC_DEFAULTS.fmk,
      kdef: el('span-kdef')?.value === '' ? 0 : +el('span-kdef')?.value,
    };
    commit();
    renderDocSet();
  };
  for (const id of ['span-E', 'span-fmk', 'span-kdef']) el(id)?.addEventListener('change', onCfg);
  el('span-print')?.addEventListener('click', () => {
    import('./output.js').then(({ printElement }) => printElement(host, 'Razponske tabele – ' + (state.project?.name || '')));
  });
  el('span-csv')?.addEventListener('click', () => {
    const csv = [['scenarij', 'g_kN_m2', 'Q_kN_m2', 'S_kN_m2', 's_trdnost_mm', 's_deformacija_mm', 's_dopustni_mm'],
      ...rows.map(row => [row.name, row.g, row.Q, row.S, round(row.sStr), round(row.sDef), round(row.sMax)])];
    downloadCSV('razponske-tabele-' + (state.project?.number || 'projekt') + '.csv', csv);
  });
}

// LENO: strani dokumentacije se izrišejo šele, ko so vidne/potrebne – sicer je
// v DOM več kot 150.000 vozlišč že ob zagonu (merjeno: 3,6 s nalaganja).
function docPagesWanted() {
  const panel = el('doc-panel');
  const pages = el('doc-pages');
  const visible = !!(panel && panel.getClientRects && panel.getClientRects().length);
  return visible || (pages && pages.dataset.force === '1');
}
function ensureDocPages() {
  const pages = el('doc-pages');
  if (pages) pages.dataset.force = '1';
  renderDocSet();
}

export function renderDocSet() {
  renderWindReport();
  renderSnowReport();
  renderSpanReport();
  const allDocs = buildDocSet();
  const q = (el('doc-search')?.value || '').trim().toLowerCase();
  const docs = !q ? allDocs : allDocs.filter(d =>
    `${d.docNo || ''} ${d.title || ''} ${d.purpose || ''} ${d.module || ''}`.toLowerCase().includes(q)
  );
  const list = el('doc-list');
  const pages = el('doc-pages');
  if (!list || !pages) return;
  const counts = {};
  for (const d of docs) counts[d.code] = (counts[d.code] || 0) + 1;
  list.innerHTML = `<h4>Seznam dokumentov (${docs.length}${q ? ` od ${allDocs.length}` : ''} strani)</h4>
    <table class="data"><thead><tr><th>Zap.</th><th>Št. risbe</th><th>Dokument</th><th>Namen</th><th>Modul</th><th>Merilo</th></tr></thead>
    <tbody>${docs.map(d => `<tr><td>${d.seq}</td><td><code>${esc(d.docNo)}</code></td><td>${esc(d.title)}</td>
      <td class="muted">${esc(d.purpose)}</td><td>${esc(d.module || '—')}</td><td>${d.scale ? '1:' + d.scale : '—'}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Ni dokumentov za vneseni iskalni niz.</td></tr>'}</tbody></table>`;
  if (docPagesWanted()) {
    pages.innerHTML = docs.map(docPageHTML).join('');
  } else {
    pages.innerHTML = '<p class="muted">Strani risb se izrišejo ob odprtju zavihka ali tiskanju (zmanjšanje obremenitve brskalnika).</p>';
  }
  // kontrolni list: shranjevanje kljukic
  pages.querySelectorAll('[data-check]').forEach(cb => cb.addEventListener('change', () => {
    state.project.checks = state.project.checks || {};
    state.project.checks[cb.dataset.check] = cb.checked;
    commit();
  }));
}

function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
