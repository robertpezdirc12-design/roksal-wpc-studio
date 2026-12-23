// Izhodi: kosovnica (BOM), razrez (optimizacija), montaža, tehnične risbe (tisk/PDF).
import { round, bbox, bboxPad, dist, clamp } from './geometry.js';
import {
  state, bomRows, profileById, PROFILES, entityBBox, layerVisible, resolveAnchor, entitiesOfComponent,
  allBBox, viewById, fmtM, bus, commit,
} from './state.js';
import { entityPrimitives, drawPrims, primsToSVG, mapPrims, gridSVG } from './draw.js';
import { dimPrimitives } from './dims.js';
import { downloadCSV, toast } from './measure.js';
import { DISCLAIMER } from './norms.js';
import { focusBomRow } from './model3d.js';
import { setSelection, fitView } from './editor.js';
import { planCuts, labelPieces, compareStrategies, compareStockLengths, qrContentForPiece } from './cutplan.js';

function el(id) { return typeof document !== 'undefined' ? document.getElementById(id) : null; }

// ================= CENOVNA OCENA GENERATORJA (live cena v obrazcih) =================
export function estimateGenPrice(gen) {
  if (!gen || !gen.components) return null;
  const modelEls = gen.model || [];
  let net = 0;
  for (const c of gen.components) {
    const prof = profileById(c.profileId) || {};
    const cena = prof.cena || 0;
    let value = 0;
    if (c.mode === 'fixed') {
      const meters = (c.pieceLen || 0) > 50 ? (c.qty || 0) * c.pieceLen / 1000 : 0;
      if (meters) value = meters * cena;
      else value = (c.qty || 0) * cena;
    } else {
      const els = modelEls.filter(e => e.compId === c.id);
      const meters = els.reduce((s, e) => s + (e.pieceLen ?? Math.max(e.L, e.W, e.H)), 0) / 1000;
      value = meters * cena;
    }
    net += value;
  }
  return { net: round(net, 2), total: round(net * 1.22, 2) };
}

// ================= KOSOVNICA =================
export const GROUP_LABELS = {
  podlaga: 'Nosilna podlaga', sidranje: 'Sidranje', podkonstrukcija: 'Podkonstrukcija',
  pritrditev: 'Pritrditev', obloga: 'WPC obloga', profili: 'Profili in zaključki',
};
const GROUP_ORDER = ['podlaga', 'sidranje', 'podkonstrukcija', 'pritrditev', 'obloga', 'profili', ''];

export function computeBOM() {
  return bomRows().map((r, i) => {
    const prof = profileById(r.comp.profileId) || {};
    const kgM = prof.kgPerM || 0, kgPc = prof.kgPerPc || 0;
    let mass = 0;
    if (r.comp.mode === 'fixed') {
      if (r.comp.pieceLen > 50) mass = (r.qty * r.comp.pieceLen / 1000) * kgM;
      else if (r.unit === 'm') mass = r.qty * kgM;   // tekoči metri (profili, mrežica)
      else mass = r.qty * kgPc;
    } else {
      mass = (r.totalLen / 1000) * kgM;
    }
    // dolžina posameznega kosa (poravnano ali razpon)
    let pieceLenText = '—';
    if (r.pieces && r.pieces.length) {
      const mn = Math.min(...r.pieces), mx = Math.max(...r.pieces);
      pieceLenText = nearEps(mn, mx) ? String(round(mn, 1)) : `${round(mn, 1)}–${round(mx, 1)}`;
    } else if (r.comp.pieceLen > 50) {
      pieceLenText = String(round(r.comp.pieceLen, 1));
    }
    return {
      pos: i + 1,
      name: r.comp.name,
      profileId: r.comp.profileId || '',
      profile: r.comp.profileName || r.comp.profileId || '',
      code: prof.code || '—',
      spec: r.comp.spec || '',
      mode: r.comp.mode,
      group: r.comp.group || '',
      qty: r.comp.mode === 'm' ? round(r.qty, 2) : Math.round(r.qty * 100) / 100,
      unit: r.unit,
      totalLen: round(r.totalLen, 0),
      pieces: r.pieces,
      pieceLenText,
      mass: round(mass, 2),
      stockLen: r.comp.stockLen || 0,
      pieceLen: r.comp.pieceLen || 0,
      note: r.comp.note || '',
      gen: r.comp.gen || '',
      est: !!r.est,
      compId: r.comp.id,
    };
  }).filter(r => r.qty > 0 || r.mode === 'fixed')
    .sort((a, b) => (GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)) || a.pos - b.pos)
    .map((r, i) => ({ ...r, pos: i + 1 }));
}
const nearEps = (a, b) => Math.abs(a - b) <= 1.5;

// sledljivost količine: vsaka vrstica kosovnice vodi nazaj na vir v risbi
// (raziskava: »vsaka količina naj bo povezana z listom, iz katerega izhaja«).
export function focusSource2D(compId) {
  const ents = entitiesOfComponent(compId);
  const e = ents[0];
  if (!e) {
    // element živi le v 3D modelu → odpri 3D
    focusBomRow(compId);
    return;
  }
  const view = state.views.find(v => v.entities.includes(e));
  if (!view) return;
  state.activeView = view.id;
  document.querySelector('.tab-btn[data-tab="draw"]')?.click();
  setTimeout(() => {
    const vs = el('view-select');
    if (vs && [...vs.options].some(o => o.value === view.id)) {
      vs.value = view.id;
      vs.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
    setSelection([e.id]);
    fitView(entityBBox(e));
  }, 60);
}
function allViewsEntities() {
  const out = [];
  for (const v of state.views || []) out.push(...(v.entities || []));
  return out;
}

export function bomRowPrice(r) {
  // cena posamezne pozicije iz cenika profila (isti deterministični izračun kot computeOffer v Pisarni)
  try {
    const prof = profileById(r.profileId || r.profile || '') || {};
    const cena = +prof.cena || 0;
    if (!cena) return 0;
    const qty = r.unit === 'm' || r.unit === 'm³' ? round(r.qty, 2) : Math.ceil(+r.qty || 0);
    const linear = r.unit === 'm' || (r.pieces && r.pieces.length > 0) || (r.pieceLen || 0) > 50;
    const meters = linear
      ? ((r.totalLen || 0) / 1000 || (qty * (r.pieceLen || 0)) / 1000 || (r.unit === 'm' ? qty : 0))
      : 0;
    return round(linear ? meters * cena : qty * cena, 2);
  } catch (e) { return 0; }
}
let bomSort = 'pos';
let bomMatFilter = 'all';
function matchesBomMatFilter(r) {
  if (bomMatFilter === 'all') return true;
  const pid = String(r.profileId || r.profile || '').toLowerCase();
  const nm = String(r.name || '').toLowerCase();
  const code = String(r.code || '').toLowerCase();
  const prof = profileById(r.profileId || r.profile || '') || {};
  const isMetalWc = pid.startsWith('wc-alu') || pid.startsWith('wc-ojacitev') || pid.startsWith('wc-ste') || code.includes('ALU') || code.includes('STE') || code.includes('OJA');
  if (bomMatFilter === 'wpc') return !isMetalWc && (pid.startsWith('wpc') || pid.startsWith('wc-') || nm.includes('wpc') || nm.includes('woodcore') || code.startsWith('wpc') || code.startsWith('wc-'));
  if (bomMatFilter === 'metal') return isMetalWc || pid.startsWith('jeklo') || pid.startsWith('al-') || nm.includes('jekl') || nm.includes('alumin') || ['PRO-Z30', 'PRO-V50', 'PRO-KAP', 'MRZ-A'].includes(r.code);
  if (bomMatFilter === 'fastener') return ['screw', 'anchor', 'clip', 'cap', 'hinge', 'lock', 'support'].includes(prof.kind) || nm.includes('vijak') || nm.includes('sidr') || nm.includes('sponk') || nm.includes('tečaj') || nm.includes('ključavn') || nm.includes('podnož');
  if (bomMatFilter === 'concrete') return pid.startsWith('beton') || nm.includes('beton') || nm.includes('temelj');
  return true;
}
function renderBOM() {
  const tb = el('bom-tbody');
  if (!tb) return;
  const allRows = computeBOM();
  const q = (el('bom-search')?.value || '').trim().toLowerCase();
  const rowMatches = (r) => {
    if (!matchesBomMatFilter(r)) return false;
    if (!q) return true;
    const hay = `${r.code} ${r.name} ${r.spec} ${GROUP_LABELS[r.group] || r.group || ''} ${r.note || ''}`.toLowerCase();
    return hay.includes(q);
  };
  const filteredRows = allRows.filter(rowMatches);
  const cut = computeCut();
  const cutBy = new Map(cut.groups.map(g => [g.profile, g]));
  const val = (r) => bomRowPrice(r);
  const BOM_CAP = bomShowAll ? 5000 : 80; // zmogljivost: prikazanih prvih 80 vrstic
  const sorted = [...allRows].sort((a, b) => {
    if (bomSort === 'value') return val(b) - val(a);
    if (bomSort === 'mass') return (b.mass || 0) - (a.mass || 0);
    if (bomSort === 'name') return String(a.name).localeCompare(String(b.name), 'sl');
    return (a.pos || 0) - (b.pos || 0);
  }).slice(0, BOM_CAP);
  // pri razvrstitvi po številki: združevanje po slojih sistema s seštevki
  const isMonter = (state.user?.role || state.role) === 'monter' || (typeof document !== 'undefined' && document.body?.classList.contains('role-monter'));
  const renderRow = (r) => {
    const g = cutBy.get(r.profile || r.name);
    const hasBars = !!(cut.barsByComp && cut.barsByComp.has(r.compId));
    const compBars = hasBars ? cut.barsByComp.get(r.compId) : null;
    const isSharedBar = !!(cut.sharedBarsByComp && cut.sharedBarsByComp.has(r.compId));
    const barsTitle = isSharedBar
      ? ' title="Del optimizirane palice z drugo pozicijo istega profila"'
      : '';
    const barsText = hasBars ? (isSharedBar && compBars === 0 ? '0*' : String(compBars)) : '—';
    const hit = rowMatches(r);
    const prof = profileById(r.profileId || r.profile || '') || {};
    const linear = r.unit === 'm' || (r.pieces && r.pieces.length > 0) || (r.pieceLen || 0) > 50;
    const unitTag = linear ? '€/m' : (r.unit === 'm³' ? '€/m³' : r.unit === 'm²' ? '€/m²' : '€/kos');
    const rowNet = val(r);
    return `<tr data-comp="${r.compId}" title="Klikni za ogled elementa v 3D modelu" style="cursor:pointer${hit ? '' : ';display:none'}">
    <td class="num">${r.pos}</td><td><code>${esc(r.code)}</code></td><td>${esc(r.name)}</td><td>${esc(r.spec)}</td>
    <td>${r.group ? `<span class="badge ok">${esc(GROUP_LABELS[r.group] || r.group)}</span>` : '—'}</td>
    <td class="num">${esc(r.pieceLenText)}</td>
    <td class="num"><b>${String(r.qty).replace('.', ',')}</b></td><td>${r.unit}</td>
    <td class="num">${r.totalLen ? r.totalLen + ' mm' : '—'}</td>
    <td class="num"${barsTitle}>${barsText}</td>
    <td class="num">${r.mass ? String(r.mass).replace('.', ',') + ' kg' : '—'}</td>
    <td class="num">${g ? g.wastePct + ' %' : '—'}</td>
    <td class="num col-price">${isMonter ? '' : (prof.cena ? String(prof.cena).replace('.', ',') + ' ' + unitTag : '—')}</td>
    <td class="num col-price"><b>${isMonter ? '' : (rowNet ? String(round(rowNet, 2)).replace('.', ',') + ' €' : '—')}</b></td>
    <td class="muted">${esc(r.note)} <button class="mini" data-src="${r.compId}" title="Pokaži vir v risbi (sledljivost količine)">vir</button></td></tr>`;
  };
  let bodyHtml;
  if (!sorted.length) {
         bodyHtml = `<tr class="empty-row"><td colspan="15"><div class="empty-box" role="status" aria-live="polite" style="margin:6px 0;text-align:center">
      <b>Kosovnica se prikaže po izrisu konstrukcije.</b>
      <div class="muted" style="margin:4px 0 8px">Začni z ograjo, teraso, stopnicami ali fasado; količine in razrez se nato izračunajo iz istega modela.</div>
      <button type="button" class="btn small" id="bom-empty-open">Odpri generator ograje</button>
    </div></td></tr>`;
  } else if (bomSort === 'pos') {
    const groups = new Map();
    for (const r of sorted) {
      const k = r.group || 'drugo';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    bodyHtml = [...groups.entries()].map(([k, rs]) => {
      const visRs = rs.filter(rowMatches);
      const gVal = visRs.reduce((s2, r) => s2 + val(r), 0);
      const gMass = visRs.reduce((s2, r) => s2 + (r.mass || 0), 0);
      return `<tr class="group"${visRs.length ? '' : ' style="display:none"'}><td colspan="10"><b>${esc(GROUP_LABELS[k] || k)}</b> · ${visRs.length} pozicij</td>
        <td class="num">${gMass ? round(gMass, 1) + ' kg' : ''}</td>
        <td></td>
        <td class="num col-price"></td>
        <td class="num col-price"><b>${isMonter ? '' : (gVal ? String(round(gVal, 2)).replace('.', ',') + ' €' : '')}</b></td><td></td></tr>`
        + rs.map(renderRow).join('');
    }).join('');
  } else {
    bodyHtml = sorted.map(renderRow).join('');
  }
  tb.innerHTML = bodyHtml;
  el('bom-empty-open')?.addEventListener('click', () => document.querySelector('.tab-btn[data-sub="fence"]')?.click());
  const sum = el('bom-summary');
  if (sum) {
    const totalMass = filteredRows.reduce((s, r) => s + (r.mass || 0), 0);
    const totalBars = cut.groups.reduce((s, g) => s + g.barsCount, 0);
    const totalWaste = cut.groups.length ? round(cut.groups.reduce((s, g) => s + g.wastePct, 0) / cut.groups.length, 1) : 0;
    const totalVal = round(filteredRows.reduce((s, r) => s + val(r), 0), 2);
    const totalGross = round(totalVal * 1.22, 2);
    const filterInfo = (bomMatFilter !== 'all' || q) ? ` (prikazano <b>${filteredRows.length}</b> od ${allRows.length})` : '';
    const priceChunk = isMonter ? '' : ` · <span class="live-price">material: <b>${String(totalVal).replace('.', ',')} € neto</b> (<b>${String(totalGross).replace('.', ',')} € z DDV</b>)</span>`;
    sum.innerHTML = `Pozicij: <b>${filteredRows.length}</b>${filterInfo} · skupna masa: <b>${round(totalMass, 1)} kg</b> · potrebnih palic: <b>${totalBars}</b> · povprečni odpad: <b>${totalWaste} %</b>${priceChunk} · kosovnica se posodobi samodejno ob spremembi geometrije.`;
    if (allRows.length > BOM_CAP) {
      const btn = document.createElement('button');
      btn.className = 'btn small';
      btn.style.marginTop = '8px';
      btn.textContent = `Prikaži vseh ${allRows.length} pozicij`;
      btn.addEventListener('click', () => { bomShowAll = true; renderBOM(); });
      sum.appendChild(btn);
    }
  }
}
let bomShowAll = false;

// ================= RAZREZ =================
const defaultStock = {};
export function computeCut() {
  const kerf = +el('cut-kerf')?.value || state.cut.kerf || 3;
  const includeEst = el('cut-include-est')?.checked ?? state.cut.includeEstimated;
  const strategy = el('cut-strategy')?.value || state.cut.strategy || 'ffd';
  const useOffcuts = el('cut-use-offcuts')?.checked ?? state.cut.useOffcuts ?? true;
  const minOffcut = +el('cut-min-offcut')?.value || state.cut.minOffcut || 300;
  // dodatne standardne dolžine palic (mešani razrez)
  const extraStocks = (el('cut-stocks')?.value || '')
    .split(/[,;\s]+/)
    .map(v => parseFloat(v.replace(',', '.')))
    .filter(v => isFinite(v) && v >= 500);
  const rows = computeBOM();
  const byProfile = new Map();
  for (const r of rows) {
    const key = r.profile || r.name;
    const profObj = profileById(r.profileId || r.profile || '') || {};
    const addCut = (len, est) => {
      if (!byProfile.has(key)) byProfile.set(key, { profile: key, code: r.code, spec: r.spec, stockLen: r.stockLen || 5800, altStocks: Array.isArray(profObj.altStocks) ? profObj.altStocks : [], cuts: [], hasEst: false });
      const grp = byProfile.get(key);
      if (!includeEst && est) return;
      grp.cuts.push({ len: round(len, 1), name: r.name, est: !!est, profileCode: r.code, compId: r.compId });
      if (est) grp.hasEst = true;
    };
    if (r.mode === 'fixed') {
      if (r.pieceLen > 50 && r.stockLen > 50 && r.qty > 0) {
        for (let k = 0; k < Math.round(r.qty); k++) addCut(r.pieceLen, r.est);
      }
      continue;
    }
    if (r.mode === 'm') {
      addCut(r.totalLen, false);
    } else {
      for (const p of r.pieces) addCut(p, r.est);
    }
  }
  // razrez po profilih; skladišče ostankov se troši med profili
  const warehouseRemaining = (state.cut.offcuts || []).flatMap(o =>
    Array.from({ length: Math.max(1, o.qty || 1) }, () => ({ id: o.id + '-' + Math.random().toString(36).slice(2, 6), len: o.len, note: o.note || '' })));
  const out = [];
  let splitCount = 0;
  const savedOffcuts = [];
  for (const grp of byProfile.values()) {
    labelPieces(grp.cuts, grp.code);
    // pri več standardnih dolžinah preizkusimo vsako dolžino posebej in mešano
    // rešitev ter izberemo najboljšo (najmanj porabljenega materiala, nato manj palic)
    const combinedExtra = [...(grp.altStocks || []), ...extraStocks];
    const stockLens = combinedExtra.length ? [...new Set([grp.stockLen, ...combinedExtra])] : null;
    const candidates = stockLens
      ? [...stockLens.map(l => ({ stockLen: l })), { stockLen: grp.stockLen, stockLens }]
      : [{ stockLen: grp.stockLen }];
    let plan = null;
    for (const cand of candidates) {
      const attempt = planCuts(grp.cuts, {
        stockLen: grp.stockLen, kerf, minOffcut,
        offcuts: warehouseRemaining.filter(o => !o.used), strategy, useOffcuts,
        ...cand,
      });
      if (!plan
        || attempt.totalStock < plan.totalStock - 1
        || (Math.abs(attempt.totalStock - plan.totalStock) <= 1 && attempt.barsCount < plan.barsCount)) {
        plan = attempt;
      }
    }
    for (const oc of plan.usedOffcuts) {
      const real = warehouseRemaining.find(o => o.id === oc.id);
      if (real) real.used = true;
    }
    splitCount += plan.splitCount;
    savedOffcuts.push(...plan.savedOffcuts.map(s => ({ ...s, profile: grp.profile })));
    out.push({
      profile: grp.profile, code: grp.code, spec: grp.spec, stockLen: grp.stockLen,
      // alternativne dolzine palic, da lahko prikazemo primerjavo (FAZA V6)
      altStocks: Array.isArray(grp.altStocks) ? grp.altStocks : [],
      bars: plan.bars, cuts: plan.cuts, wastePct: plan.wastePct, wasteLen: plan.wasteLen,
      barsCount: plan.barsCount, splitCount: plan.splitCount, savedOffcuts: plan.savedOffcuts,
      usedOffcuts: plan.usedOffcuts, totalCut: plan.totalCut, est: grp.hasEst,
    });
  }
  // Vsaki poziciji kosovnice dodelimo dejansko število njenih palic (vsota == totalBars v glavi).
  // Če palico v optimizaciji razreza deli več pozicij istega profila, jo prištejemo poziciji
  // z največjo porabljeno dolžino na tej palici (ostale dobijo oznako deljene palice).
  const barsByComp = new Map();
  const sharedBarsByComp = new Set();
  for (const g of out) {
    for (const c of g.cuts || []) {
      if (c.compId && !barsByComp.has(c.compId)) barsByComp.set(c.compId, 0);
    }
    for (const b of g.bars || []) {
      const lenByComp = new Map();
      let firstComp = '';
      for (const c of b.cuts || []) {
        if (!c.compId) continue;
        if (!firstComp) firstComp = c.compId;
        lenByComp.set(c.compId, (lenByComp.get(c.compId) || 0) + (c.len || 0));
      }
      if (!lenByComp.size) continue;
      if (lenByComp.size > 1) {
        for (const cid of lenByComp.keys()) sharedBarsByComp.add(cid);
      }
      let owner = firstComp;
      let bestLen = -1;
      for (const [cid, l] of lenByComp.entries()) {
        if (l > bestLen) { bestLen = l; owner = cid; }
      }
      barsByComp.set(owner, (barsByComp.get(owner) || 0) + 1);
    }
  }
  return {
    groups: out, barsByComp, sharedBarsByComp, kerf, includeEst, splitCount, savedOffcuts, strategy, useOffcuts, minOffcut,
    warehouseUsed: warehouseRemaining.filter(o => o.used).length,
    compare: (piecesOverride) => compareStrategies(piecesOverride, {
      stockLen: out[0]?.stockLen, kerf, minOffcut, offcuts: state.cut.offcuts || [],
      ...(extraStocks.length ? { stockLens: [...new Set([out[0]?.stockLen || 5800, ...extraStocks])] } : {}),
    }),
  };
}

// primerjava razreznih rešitev za vse profile
export function compareCutStrategies() {
  const res = computeCut();
  const byKey = new Map();
  for (const g of res.groups) byKey.set(g.profile, g.cuts.map(c => ({ len: c.len, label: c.label, name: c.name, est: c.est })));
  const result = new Map();
  for (const [profile, pieces] of byKey) {
    const stockLen = res.groups.find(g => g.profile === profile)?.stockLen || 5800;
    result.set(profile, compareStrategies(pieces, { stockLen, kerf: res.kerf, minOffcut: res.minOffcut, offcuts: state.cut.offcuts || [] }));
  }
  return result;
}

// Pregled dolzin palic: zakaj je izbrana ta dolzina in kaj bi dala druga.
//
// Roksal pri razrezu ze sam izbere najboljso dolzino (computeCut primerja
// totalStock, nato barsCount). A stranka tega ni videla - v tabeli je pisalo
// le "standardna dolzina 4000 mm", brez razlage. Tu je razlaga.
//
// POMEMBNO: manj odpadka NI vedno bolje. Pri 24 kosih po 6000 mm da 2200 mm
// 9,1 % odpadka, a zahteva 48 spojev; 4000 mm da 25 %, a le 24 spojev.
// Zato prikaz pokaze OBOJE - odstotek in stevilo spojev. Ce bi kazali le
// odstotek, bi stranko napeljali v resitev z veliko vidnimi spoji.
function renderStockLengthCompare(res) {
  const vrstice = [];
  for (const g of res.groups || []) {
    const dolzine = [...new Set([g.stockLen, ...(g.altStocks || [])].filter((l) => Number.isFinite(+l) && +l >= 200))].map(Number).sort((a, b) => a - b);
    if (dolzine.length < 2) continue;
    const pieces = g.cuts.map((c) => ({ len: c.len, label: c.label, name: c.name }));
    let primerjava;
    try { primerjava = compareStockLengths(pieces, { stockLens: dolzine, kerf: res.kerf, minOffcut: res.minOffcut }); } catch (e) { continue; }
    if (!primerjava.length) continue;
    const izbrana = primerjava.find((x) => x.stockLen === g.stockLen) || primerjava[0];
    const najboljsa = primerjava[0];
    const oznaka = (x) => {
      if (x.stockLen === g.stockLen) return '<span class="stock-tag izbrana">izbrano</span>';
      if (x === najboljsa && x.wastePct < izbrana.wastePct - 1) return '<span class="stock-tag boljsa">manj odpadka</span>';
      return '';
    };
    vrstice.push(`<div class="stock-compare-group">
      <div class="stock-compare-head"><code>${esc(g.code || '')}</code> ${esc(g.profile)} <span class="muted">· ${pieces.length} kosov</span></div>
      <table class="stock-compare">
        <thead><tr><th>Dolžina palice</th><th>Palic</th><th>Odpad</th><th>Spojev</th><th></th></tr></thead>
        <tbody>${primerjava.map((x) => `<tr class="${x.stockLen === g.stockLen ? 'is-current' : ''}">
          <td><b>${(x.stockLen / 1000).toFixed(1).replace('.', ',')} m</b></td>
          <td class="num">${x.bars}</td>
          <td class="num">${String(x.wastePct).replace('.', ',')} %</td>
          <td class="num">${x.splits}</td>
          <td>${oznaka(x)}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>`);
  }
  if (!vrstice.length) return '';
  return `<details class="stock-compare-wrap">
    <summary><b>Primerjava dolžin palic</b> <span class="muted">— zakaj ${(res.groups?.[0]?.stockLen || 0) ? '' : ''}je izbrana ta dolžina</span></summary>
    <p class="stock-compare-note">Manj odpadka ni vedno bolje: krajše palice dajo manj odpadka, a več spojev. Spoji so na terasi vidni, zato jih pokažemo ob odpadku.</p>
    ${vrstice.join('')}
  </details>`;
}

function renderCut() {
  const host = el('cut-result');
  if (!host) return;
  const res = computeCut();
  const tb = el('cut-tbody');
  const allCuts = res.groups.flatMap(g => g.cuts);
  const estCount = allCuts.filter(c => c.est).length;
  host.innerHTML = `
    <div class="cut-summary">
      <span>Profilov: <b>${res.groups.length}</b></span>
      <span>Rezov: <b>${allCuts.length}</b></span>
      <span>Palic/letev: <b>${res.groups.reduce((s, g) => s + g.barsCount, 0)}</b></span>
      <span>Odpad: <b>${res.groups.length ? round(res.groups.reduce((s, g) => s + g.wastePct, 0) / res.groups.length, 1) : 0} %</b></span>
    </div>
    ${estCount ? `<div class="warn-box">POZOR: ${estCount} kosov izvira iz ocenjenih mer (fotografija). Pred razrezom obvezno preverite mere na objektu – fotografija ni podlaga za natančen razrez.</div>` : ''}
    ${res.splitCount ? `<div class="warn-box blue">Opomba: ${res.splitCount} kosov je daljših od standardne dolžine in so bili razrezani na več delov (spoj se na mestu stika).</div>` : ''}
    ${renderStockLengthCompare(res)}
    <div class="hint">Strategija: <b>${res.strategy === 'bfd' ? 'BFD – najtesnejši prostor' : 'FFD – največji kosi prvi'}</b> · uporaba ostankov iz skladišča: <b>${res.useOffcuts ? 'da' : 'ne'}</b> · porabljenih ostankov: ${res.warehouseUsed} · kosov z oznako: ${res.groups.reduce((s, g) => s + g.cuts.length, 0)}</div>`;
  if (tb) {
    tb.innerHTML = res.groups.map(g => `
      <tr class="group"><td colspan="6"><b><code>${esc(g.code || '')}</code> ${esc(g.profile)}</b> ${esc(g.spec)} · standardna dolžina ${g.stockLen} mm · ${g.barsCount} palic · odpad ${g.wastePct} % (${round(g.wasteLen)} mm)</td></tr>
      ${g.bars.map((b, bi) => `<tr>
        <td>${b.source === 'skladišče' ? 'O' : ''}${bi + 1}</td>
        <td>${b.cuts.map(c => `<code>${c.label || ''}</code> ${round(c.len, 1)}${c.est ? ' ≈' : ''}`).join(' + ') || '(ostanek)'}</td>
        <td class="num">${round(b.cuts.reduce((s, c) => s + c.len, 0))}</td>
        <td class="num">${round(b.remaining ?? b.rest ?? 0)}</td>
        <td colspan="2" class="muted">${esc(b.source || '')} · porabljeno ${round((b.stockLen || b.len) - (b.remaining ?? b.rest ?? 0))} mm</td>
      </tr>`).join('')}`).join('');
  }
  // vizualni prikaz palic
  const bars = el('cut-bars');
  if (bars) {
    let html = '';
    for (const g of res.groups) {
      html += `<div class="cut-group"><h4><code>${esc(g.code || '')}</code> ${esc(g.profile)} <span class="muted">(${g.barsCount} palic × ${g.stockLen} mm · odpad ${g.wastePct} %)</span></h4>`;
      g.bars.forEach((b, i) => {
        const base = b.source === 'skladišče' ? b.len : g.stockLen;
        let x = 0;
        const segs = b.cuts.map(c => {
          const w = (c.len / base) * 100;
          const s = `<div class="cut-seg${c.est ? ' est' : ''}" style="left:${x}%;width:${Math.max(0.6, w)}%" title="${c.label || ''} · ${round(c.len, 1)} mm">${w > 9 ? `<b>${c.label || ''}</b><br>${round(c.len)}` : ''}</div>`;
          x += w;
          return s;
        }).join('');
        html += `<div class="cut-bar"><span class="cut-label">${b.source === 'skladišče' ? 'Ostanek' : 'Palica'} ${i + 1}</span><div class="cut-track">${segs}</div></div>`;
      });
      html += `</div>`;
    }
    bars.innerHTML = html || '<div class="muted">Ni kosov za razrez.</div>';
    // uporabni ostanki
    const oc = el('cut-offcuts');
    if (oc) {
      oc.innerHTML = res.savedOffcuts.length
        ? `<h4>Uporabni ostanki (za skladišče)</h4><table class="data"><thead><tr><th>Oznaka</th><th>Dolžina (mm)</th><th>Izvor</th></tr></thead><tbody>
           ${res.savedOffcuts.map((s, i) => `<tr><td>OS-${String(i + 1).padStart(3, '0')}</td><td class="num">${round(s.len)}</td><td>${esc(s.from)}</td></tr>`).join('')}</tbody></table>
           <button class="btn small" id="cut-save-offcuts">Shrani ${res.savedOffcuts.length} ostankov v skladišče</button>`
        : '<div class="muted">Ni uporabnih ostankov (vse pod mejo ${res.minOffcut} mm).</div>';
      el('cut-save-offcuts')?.addEventListener('click', () => {
        for (const s of res.savedOffcuts) {
          const ex = (state.cut.offcuts || []).find(o => Math.abs(o.len - s.len) < 1);
          if (ex) ex.qty = (ex.qty || 1) + 1;
          else (state.cut.offcuts = state.cut.offcuts || []).push({ id: 'oc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), len: s.len, qty: 1, note: s.from });
        }
        commit();
        renderCut();
        toast(`${res.savedOffcuts.length} ostankov shranjenih v skladišče`);
      });
    }
  }
}

function exportCutCSV() {
  const res = computeCut();
  const rows = [['profil', 'palica', 'zap_št_reza', 'dolzina_mm', 'ocenjeno', 'odpad_mm']];
  for (const g of res.groups) {
    g.bars.forEach((b, bi) => {
      b.cuts.forEach((c, ci) => rows.push([g.profile, bi + 1, ci + 1, c.len, c.est ? 'DA' : 'NE', '']));
      rows.push([g.profile, bi + 1, 'skupaj', round(b.cuts.reduce((s, c) => s + c.len, 0)), '', round(b.rest)]);
    });
  }
  downloadCSV('razrez.csv', rows);
}

// Strojni seznam razreza: ena vrstica = kos na palici s pozicijo reza (mm od začetka),
// vrstnim redom reza in podatki za žago/optimizator (stolpci po CutOptim/MachiningDoctor).
export function cutMachineRows(res = computeCut()) {
  const rows = [['palica_st', 'palica_vir', 'palica_dolzina_mm', 'vrstni_red', 'oznaka', 'profil',
    'dolzina_mm', 'pozicija_mm', 'od_konca_mm', 'kerf_mm', 'ocenjeno', 'sestavljeni_kos', 'opomba']];
  for (const g of res.groups) {
    let bi = 0;
    for (const b of g.bars) {
      bi++;
      // pozicije: kosi so v vrstnem redu polnjenja; strojni red = po poziciji
      let pos = 0;
      const placed = b.cuts.map((c, i) => {
        const p = pos;
        pos += c.len + (i < b.cuts.length - 1 ? res.kerf : 0);
        return { c, pos: p };
      });
      const barLen = b.source === 'skladišče' ? (b.len ?? b.stockLen) : g.stockLen;
      placed.sort((x, y) => x.pos - y.pos).forEach((pl, si) => {
        rows.push([
          bi, b.source === 'skladišče' ? 'skladišče' : 'nova palica', round(barLen), si + 1,
          pl.c.label || '', g.profile, round(pl.c.len, 1), round(pl.pos, 1),
          round(barLen - pl.pos - pl.c.len, 1), res.kerf,
          pl.c.est ? 'DA' : 'NE', pl.c.split ? 'DA' : 'NE',
          pl.c.est ? 'ocenjena mera – preveriti na objektu' : (pl.c.split ? 'sestavljen kos (spoj)' : ''),
        ]);
      });
    }
  }
  return rows;
}
function exportCutMachineCSV() {
  const rows = cutMachineRows();
  downloadCSV('razrez-strojni.csv', rows);
  return rows.length - 1;
}

// Izvoz kosov za zunanje optimizatorje (CutOptim, 10015, CutLogic …): kos, dolžina, količina.
export function cutImportRows(res = computeCut()) {
  const rows = [['piece_label', 'length', 'qty', 'profile']];
  const seen = new Map();
  for (const g of res.groups) {
    for (const c of g.cuts) {
      const key = g.profile + '|' + round(c.len, 1);
      seen.set(key, (seen.get(key) || 0) + 1);
    }
  }
  for (const [key, qty] of seen) {
    const [profile, len] = key.split('|');
    rows.push([`${profile} ${len}`, len, qty, profile]);
  }
  rows.push([]);
  rows.push(['# nastavitve', 'stock_len', res.groups[0]?.stockLen || 5800, '']);
  rows.push(['# nastavitve', 'kerf', res.kerf, '']);
  return rows;
}
function exportCutImportCSV() {
  const rows = cutImportRows();
  downloadCSV('razrez-uvoz.csv', rows);
  return rows.length - 3;
}

// ================= SPECIFIKACIJA (spoji, pritrditev) =================
function renderSpec() {
  const host = el('spec-container');
  if (!host) return;
  const reps = state.reports || {};
  const keys = Object.keys(reps).filter(k => reps[k]);
  if (!keys.length) {
    host.innerHTML = '<div class="muted">Ni podatkov – generirajte konstrukcijo v zavihku Konstrukcije.</div>';
    return;
  }
  const genName = (k) => k === 'fence' ? 'Ograja' : k === 'stairs' ? 'Stopnice' : 'Terasa';
  host.innerHTML = keys.map(k => {
    const rep = reps[k];
    const rows = rep.joints || [];
    return `
    <h3>${genName(k)}</h3>
    <h4>Pritrditev in izvedba</h4>
    <p>${esc(rep.fastening || 'Ni podatka.')} </p>
    ${rows.length ? `
      <h4>Spoji desk (po vrsticah)</h4>
      <table class="data">
        <thead><tr><th>Vrstica</th><th>Kosi (dolžine v mm)</th><th>Lokacije stikov (mm)</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${r.row}</td><td>${r.pieces.join(' + ')}</td><td class="muted">${r.joints.length ? r.joints.join(', ') : 'brez stikov'}</td></tr>`).join('')}</tbody>
      </table>
      <p class="hint">Skupaj stikov: <b>${rows.reduce((s, r) => s + r.joints.length, 0)}</b>. Spoji so zamaknjeni med vrstami; pri izvedbi upoštevajte dilatacije in reže.</p>
    ` : '<p class="muted">Ni zabeleženih stikov desk (deske v tej konstrukciji nimajo stikov).</p>'}
    <h4>Opombe</h4>
    <ul>${(rep.notes || []).map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
  }).join('') + `<div class="warn-box red">${esc(DISCLAIMER)}</div>`;
}

// ================= MONTAŽA + KALKULATOR ČASA MONTAŽE (#11, #18) =================
let asmCrew = 2;
let asmTerrain = 1.0;

function classifyAssemblyPhase(s) {
  const txt = `${s.title || ''} ${s.desc || ''}`.toLowerCase();
  if (/zakolič|priprav|merit|označ|pregled podlage/.test(txt) || s.n === 1) return 'priprava';
  if (/stebr|temelj|sidr|podkonstrukcij|letev|nosil|podnož| tetiv/.test(txt)) return 'podkonstrukcija';
  if (/zaključ|kapic|obrob|kontrol|čiščen|vrata|ročaj|ograja stopnic/.test(txt)) return 'zakljucki';
  return 'obloga';
}

export function computeAssemblyEstimate(steps = state.assembly, crew = asmCrew, terrainFactor = asmTerrain) {
  const phases = {
    priprava: { label: '1. Priprava in zakoličba', min: 0, steps: 0 },
    podkonstrukcija: { label: '2. Temelji, sidranje in podkonstrukcija', min: 0, steps: 0 },
    obloga: { label: '3. Montaža WPC obloge / desk', min: 0, steps: 0 },
    zakljucki: { label: '4. Zaključki, vrata in končna kontrola', min: 0, steps: 0 },
  };
  for (const s of (steps || [])) {
    const k = classifyAssemblyPhase(s);
    const m = Math.max(10, +s.time || 25);
    phases[k].min += m;
    phases[k].steps += 1;
  }
  const basePersonMin = Object.values(phases).reduce((a, p) => a + p.min, 0);
  const adjustedPersonMin = Math.round(basePersonMin * (terrainFactor || 1));
  const crewEff = crew <= 1 ? 1 : crew === 2 ? 1.75 : 2.4; // realni izkoristek ekipe na terenu
  const durationMin = Math.round(adjustedPersonMin / crewEff);
  const personHours = round(adjustedPersonMin / 60, 1);
  const durationHours = round(durationMin / 60, 1);
  const workDays = round(durationHours / 7.5, 1);
  return { phases, basePersonMin, adjustedPersonMin, personHours, durationMin, durationHours, workDays, crew, terrainFactor };
}

function renderAssembly() {
  const host = el('assembly-container');
  if (!host) return;
  const allSteps = [...state.assembly].sort((a, b) => (a.genKey || '').localeCompare(b.genKey || '') || a.n - b.n);
  if (!allSteps.length) {
    host.innerHTML = '<div class="muted">Ni korakov montaže – najprej generirajte konstrukcijo v zavihku Konstrukcije.</div>';
    return;
  }
  const q = (el('assembly-search')?.value || '').trim().toLowerCase();
  const steps = !q ? allSteps : allSteps.filter(s => {
    const hay = `${s.title || ''} ${s.desc || ''} ${(s.tools || []).join(' ')} ${(s.items || []).map(i => i.name).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
  const est = computeAssemblyEstimate(allSteps, asmCrew, asmTerrain);
  const calcHtml = `<div class="asm-calc-card">
    <div class="row bar" style="margin-bottom:8px">
      <h4 style="margin:0" class="grow">⏱ Okvirni kalkulator časa montaže (po fazah)</h4>
      <label>Ekipa
        <select id="asm-crew">
          <option value="1"${asmCrew === 1 ? ' selected' : ''}>1 monter</option>
          <option value="2"${asmCrew === 2 ? ' selected' : ''}>2 monterja (priporočeno)</option>
          <option value="3"${asmCrew === 3 ? ' selected' : ''}>3 monterji</option>
        </select>
      </label>
      <label>Pogoji na objektu
        <select id="asm-terrain">
          <option value="0.9"${asmTerrain === 0.9 ? ' selected' : ''}>Pripravljena ravna podlaga (×0,9)</option>
          <option value="1"${asmTerrain === 1 ? ' selected' : ''}>Običajni pogoji (×1,0)</option>
          <option value="1.25"${asmTerrain === 1.25 ? ' selected' : ''}>Zahteven teren / naklon / izrezi (×1,25)</option>
        </select>
      </label>
    </div>
    <div class="asm-kpi-strip">
      <div><span class="muted">Skupaj človek-ur</span><br><b>${String(est.personHours).replace('.', ',')} h</b> (${est.adjustedPersonMin} min)</div>
      <div><span class="muted">Predviden čas na objektu (${asmCrew} ${asmCrew === 1 ? 'monter' : 'monterja/i'})</span><br><b>~${String(est.durationHours).replace('.', ',')} h</b> (~${String(est.workDays).replace('.', ',')} del. dni)</div>
      <div><span class="muted">Število korakov</span><br><b>${allSteps.length} korakov</b>${q ? ` (prikazano ${steps.length})` : ''}</div>
    </div>
    <table class="data" style="margin-top:8px">
      <thead><tr><th>Faza montaže</th><th class="num">Korakov</th><th class="num">Človek-minute</th><th class="num">Okvirno na objektu</th></tr></thead>
      <tbody>${Object.values(est.phases).filter(p => p.steps > 0).map(p => {
        const adj = Math.round(p.min * asmTerrain);
        const onSite = Math.round(adj / (asmCrew <= 1 ? 1 : asmCrew === 2 ? 1.75 : 2.4));
        return `<tr><td>${esc(p.label)}</td><td class="num">${p.steps}</td><td class="num">${adj} min</td><td class="num"><b>~${onSite} min</b> (${String(round(onSite / 60, 1)).replace('.', ',')} h)</td></tr>`;
      }).join('')}</tbody>
    </table>
    <div class="muted" style="font-size:11px;margin-top:4px">Ocena ne vključuje časa sušenja betonskih temeljev (običajno 24–72 h pred obremenitvijo).</div>
  </div>`;

  let lastGen = null;
  const genName = (k) => k === 'fence' || k === 'wpcfence' ? 'Ograja' : k === 'stairs' ? 'Stopnice' : k === 'facade' ? 'Fasada' : 'Terasa';
  const stepsHtml = steps.length ? steps.map(s => {
    const head = s.genKey !== lastGen ? `<h3>${genName(s.genKey)}</h3>` : '';
    lastGen = s.genKey;
    return `${head}<div class="step">
      <div class="step-n">${s.n}</div>
      <div class="step-body">
        <h4>${esc(s.title)}</h4>
        <p>${esc(s.desc)}</p>
        ${s.items && s.items.length ? `<ul class="items">${s.items.map(i => `<li>${esc(i.name)} – <b>${esc(String(i.qty))}</b></li>`).join('')}</ul>` : ''}
        <div class="step-meta">
          ${s.tools && s.tools.length ? `<span>Orodja: ${s.tools.map(esc).join(', ')}</span>` : ''}
          ${s.time ? `<span>Čas: ~${s.time} min</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('') : `<div class="muted" style="margin:12px 0">Ni korakov montaže za iskalni niz „${esc(q)}“.</div>`;
  host.innerHTML = calcHtml + stepsHtml + `<div class="warn-box red">${esc(DISCLAIMER)}</div>`;
  el('asm-crew')?.addEventListener('change', (ev) => { asmCrew = +ev.target.value || 2; renderAssembly(); });
  el('asm-terrain')?.addEventListener('change', (ev) => { asmTerrain = +ev.target.value || 1; renderAssembly(); });
}

// ================= TEHNIČNE RISBE =================
// Robovi vsebine primitivov (vključno z razširitvijo besedil in kotami)
function primsBBox(prims) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const pt = (x, y) => {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
  };
  for (const p of prims) {
    if (p.kind === 'line') { pt(p.a.x, p.a.y); pt(p.b.x, p.b.y); }
    else if (p.kind === 'poly' || p.kind === 'polylineRounded') for (const q of p.pts) pt(q.x, q.y);
    else if (p.kind === 'arc') {
      pt(p.c.x - p.r, p.c.y - p.r); pt(p.c.x + p.r, p.c.y + p.r);
    } else if (p.kind === 'text') {
      const w = (p.text || '').length * (p.size || 120) * 0.68;
      const s = p.size || 120;
      const x0 = p.anchor === 'start' ? p.p.x : p.anchor === 'end' ? p.p.x - w : p.p.x - w / 2;
      pt(x0, p.p.y - s * 0.8); pt(x0 + w, p.p.y + s * 0.8);
    } else if (p.kind === 'dot') pt(p.p.x, p.p.y);
  }
  if (!isFinite(minx)) return null;
  return { minx, miny, maxx, maxy, w: maxx - minx, h: maxy - miny };
}
function sheetPad(bb0) { return Math.max(260, Math.max(bb0.w, bb0.h) * 0.08); }

export function sheetSVG(viewId, scale) {
  const view = viewById(viewId);
  if (!view) return '';
  const prims = [];
  for (const e of view.entities) {
    const layer = state.layers.find(l => l.id === e.layer);
    if (layer && !layer.visible) continue;
    prims.push(...entityPrimitives(e, {
      color: '#111', width: 0.25 * scale, textH: 3 * scale,
      dash: (layer && layer.dash) || !!(e.meta && e.meta.confidence && e.meta.confidence !== 'measured'),
    }));
  }
  for (const d of view.dims) {
    prims.push(...dimPrimitives(d, { view, color: '#c41230', textH: 2.8 * scale, width: 0.22 * scale }));
  }
  const bb0 = primsBBox(prims);
  if (!bb0) return '<div class="muted">Pogled je prazen.</div>';
  const pad = sheetPad(bb0);
  const bb = bboxPad(bb0, pad);
  const maxY = bb.maxy;
  const mapped = mapPrims(prims, p => ({ x: p.x, y: maxY - p.y }), true);
  const w = bb.w, h = bb.h;
  // pravo merilo: širina/višina SVG v mm na papirju (1:scale)
  const mmW = (w / scale).toFixed(1), mmH = (h / scale).toFixed(1);
  return `<svg width="${mmW}mm" height="${mmH}mm" viewBox="${bb.minx} ${0} ${w} ${h}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" class="sheet-svg">
    <rect x="${bb.minx}" y="0" width="${w}" height="${h}" fill="#ffffff"/>
    ${primsToSVG(mapped)}
  </svg>`;
}

// Ali se vsebina pri danem merilu prilega telu lista (mm)?
export function sheetFits(viewId, scale, availW, availH) {
  const view = viewById(viewId);
  if (!view || (!view.entities.length && !view.dims.length)) return true;
  const prims = [];
  for (const e of view.entities) {
    const layer = state.layers.find(l => l.id === e.layer);
    if (layer && !layer.visible) continue;
    prims.push(...entityPrimitives(e, { color: '#111', width: 0.25 * scale, textH: 3 * scale }));
  }
  for (const d of view.dims) prims.push(...dimPrimitives(d, { view, textH: 2.8 * scale }));
  const bb0 = primsBBox(prims);
  if (!bb0) return true;
  const pad = sheetPad(bb0);
  return (bb0.w + 2 * pad) / scale <= availW && (bb0.h + 2 * pad) / scale <= availH;
}

export function selectSheetViews(views = [], filter = 'all') {
  const hasContent = (v) => !!v && ((v.entities || []).length > 0 || (v.dims || []).length > 0);
  if (filter === 'all') return views.filter(hasContent);
  const matches = (v) => {
    const id = String(v.id || '').toLowerCase();
    const name = String(v.name || '').toLowerCase();
    if (filter === 'plan') return /(?:^|-)plan$/.test(id) || /tloris|floor plan/.test(name);
    if (filter === 'elev') return /(?:^|)-(?:elev|side|front|boards|facade)$/.test(id) || /pogled|fasada|stransk|razpored desk/.test(name);
    if (filter === 'sect') return /(?:^|-)sect(?:-[a-z0-9]+)?$/.test(id) || /prerez|section/.test(name);
    if (filter === 'detail') return /detajl|detail/.test(name)
      || /(?:^|)-(?:fix|rail|joint|corner|anchor|edge|drain|term|stringer|window|door)$/.test(id);
    return id === filter;
  };
  return views.filter(v => hasContent(v) && matches(v));
}

function renderSheets() {
  const host = el('sheet-container');
  if (!host) return;
  const scaleSel = el('sheet-scale')?.value || 'auto';
  const format = el('sheet-format')?.value || 'A3';
  const only = el('sheet-view')?.value || 'all';
  const views = selectSheetViews(state.views, only);
  const p = state.project;
  const dims = format === 'A3' ? { w: 420, h: 297 } : { w: 297, h: 210 };
  const availW = dims.w - 18, availH = dims.h - 54;
  const STD = [5, 10, 20, 25, 50, 100, 200];
  const warns = [];
  const scaleFor = (v) => {
    if (scaleSel !== 'auto') {
      const s = +scaleSel;
      if (!sheetFits(v.id, s, availW, availH)) {
        const need = STD.find(x => sheetFits(v.id, x, availW, availH)) || 200;
        warns.push(`Pogled »${v.name}« se pri 1:${s} ne prilega listu ${format} – predlagam merilo 1:${need}.`);
      }
      return s;
    }
    const s = STD.find(x => sheetFits(v.id, x, availW, availH)) || 200;
    if (!sheetFits(v.id, s, availW, availH)) {
      warns.push(`Pogled »${v.name}« se ne prilega listu niti pri 1:${s} – uporabite večji format ali razdelite vsebino.`);
    }
    return s;
  };
  const body = views.map((v, i) => {
    const scale = scaleFor(v);
    return `
    <div class="sheet" style="width:min(${dims.w}mm,100%);aspect-ratio:${dims.w}/${dims.h}">
      <div class="sheet-header">
        <div class="sheet-title">${esc(p.name)} – ${esc(v.name)}</div>
        <div class="sheet-sub">${esc(p.objekt || '')} ${esc(p.client ? '· ' + p.client : '')}</div>
      </div>
      <div class="sheet-body">${sheetSVG(v.id, scale)}</div>
      <div class="sheet-note">Geometrijska preveritev – nosilnost in skladnost z gradbenimi predpisi potrdi pooblaščeni inženir.</div>
      <table class="title-block">
        <tr><td class="tb-label">Naročnik</td><td>${esc(p.client || '—')}</td>
            <td class="tb-label">Št. projekta</td><td><b>${esc(p.number || '—')}</b></td>
            <td class="tb-label">Merilo</td><td><b>1:${scale}</b></td></tr>
        <tr><td class="tb-label">Projekt</td><td>${esc(p.name)}</td>
            <td class="tb-label">Št. risbe</td><td><b>${esc((p.number || 'RS') + '-PL' + String(i + 1).padStart(2, '0'))}</b></td>
            <td class="tb-label">Format</td><td>${format}</td></tr>
        <tr><td class="tb-label">Izdelal</td><td>${esc(p.author || '')}</td>
            <td class="tb-label">Datum</td><td>${esc(p.date || '')}</td>
            <td class="tb-label">Revizija</td><td>${esc(p.rev || 'A')}</td></tr>
        <tr><td class="tb-label">Pogled</td><td>${esc(v.name)}</td>
            <td class="tb-label">Material / obdelava</td><td colspan="3" class="muted">${esc((p.material || '') + ' · ' + (p.finish || ''))}</td></tr>
        <tr><td class="tb-label">Tolerance</td><td colspan="3" class="muted">${esc(p.tolerance || '—')}</td>
            <td class="tb-label">Enote</td><td><b>MM</b></td></tr>
      </table>
    </div>`;
  }).join('') || '<div class="muted">Ni vsebine.</div>';
  // strnjeno: eno opozorilo z vsemi pogledi namesto ponovitev
  const compactWarns = warns.map(w => {
    const m = w.match(/^Pogled »(.+?)« se pri 1:(\d+) ne prilega listu \w+ – predlagam merilo 1:(\d+)\.$/);
    return m ? `»${m[1]}« → predlagam 1:${m[3]}` : w;
  });
  const warnBox = warns.length === 1
    ? `<div class="warn-box">${esc(warns[0])}</div>`
    : warns.length > 1
      ? `<div class="warn-box"><b>Merilo: ${warns.length} pogledov se ne prilega izbranemu formatu</b> – ${compactWarns.map(esc).join(' · ')}</div>`
      : '';
  host.innerHTML = warnBox + `<div class="sheet-nav" aria-label="Navigacija po tehničnih risbah"><label>List <select id="sheet-page-select" aria-label="Izberi list tehnične risbe">${views.map((v,i)=>`<option value="${i}">${i+1} / ${views.length} · ${esc(v.name)}</option>`).join('')}</select></label><button type="button" class="btn small" id="sheet-prev" aria-label="Prejšnji list">←</button><button type="button" class="btn small" id="sheet-next" aria-label="Naslednji list">→</button><span>${views.length} listov</span></div>` + body;
  const sheets = [...host.querySelectorAll('.sheet')];
  const goToSheet = (index) => { const i=Math.max(0,Math.min(sheets.length-1,index)); sheets[i]?.scrollIntoView({behavior:'smooth',block:'start'}); const select=el('sheet-page-select'); if(select) select.value=String(i); };
  el('sheet-prev')?.addEventListener('click',()=>goToSheet((+(el('sheet-page-select')?.value||0))-1));
  el('sheet-next')?.addEventListener('click',()=>goToSheet((+(el('sheet-page-select')?.value||0))+1));
  el('sheet-page-select')?.addEventListener('change',ev=>goToSheet(+ev.target.value));
}

// ================= TISKANJE =================
export function printElement(node, title = 'Tisk') {
  const root = document.getElementById('print-root');
  if (!root) { window.print(); return; }
  root.innerHTML = '';
  const clone = node.cloneNode(true);
  root.appendChild(clone);
  document.title = title;
  window.print();
}

function updateSelSyncBar(compId) {
  const bar = el('sel-sync-bar');
  if (!bar) return;
  if (!compId) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  const comp = (state.components || []).find(c => c.id === compId);
  const label = comp ? `${comp.name}${comp.spec ? ' (' + comp.spec + ')' : ''}` : compId;
  bar.hidden = false;
  bar.innerHTML = `<span>🎯 Izbran kos v fokusu: <b>${esc(label)}</b></span>
    <span class="row" style="gap:6px">
      <button type="button" class="btn small" id="sel-sync-3d" aria-label="Pokaži izbrani kos v 3D modelu">🧊 Odpri v 3D</button>
      <button type="button" class="btn small" id="sel-sync-2d" aria-label="Pokaži izvor kosa v 2D risbi">📐 Odpri v 2D</button>
      <button type="button" class="btn small" id="sel-sync-clear" aria-label="Počisti izbor kosa">✕ Počisti</button>
    </span>`;
  el('sel-sync-3d')?.addEventListener('click', () => focusBomRow(compId));
  el('sel-sync-2d')?.addEventListener('click', () => focusSource2D(compId));
  el('sel-sync-clear')?.addEventListener('click', () => {
    state.uiSelectedComp = null;
    bus.emit('comp-select', null);
  });
}

// ================= INICIALIZACIJA =================
export function initOutput() {
  bus.on('comp-select', (compId) => {
    state.uiSelectedComp = compId || null;
    const rows = el('bom-tbody')?.rows || [];
    for (let i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('row-sel', !!compId && rows[i].dataset.comp === compId);
    }
    updateSelSyncBar(compId);
  });
  bus.on('comp-hover', (compId) => {
    const rows = el('bom-tbody')?.rows || [];
    for (let i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('row-hover', !!compId && rows[i].dataset.comp === compId);
    }
  });
  el('bom-tbody')?.addEventListener('mouseover', (ev) => {
    const tr = ev.target.closest && ev.target.closest('tr[data-comp]');
    bus.emit('comp-hover', tr ? tr.dataset.comp : null);
  });
  el('bom-tbody')?.addEventListener('mouseout', (ev) => {
    if (!ev.relatedTarget || !el('bom-tbody')?.contains(ev.relatedTarget)) {
      bus.emit('comp-hover', null);
    }
  });
  el('bom-tbody')?.addEventListener('click', (ev) => {
    // sledljivost: klik na »vir« odpre risbo z izvorom količine (ne 3D)
    const srcBtn = ev.target.closest && ev.target.closest('[data-src]');
    if (srcBtn && srcBtn.dataset.src) {
      ev.stopPropagation();
      bus.emit('comp-select', srcBtn.dataset.src);
      focusSource2D(srcBtn.dataset.src);
      return;
    }
    const tr = ev.target.closest && ev.target.closest('tr[data-comp]');
    if (tr && tr.dataset.comp) {
      bus.emit('comp-select', tr.dataset.comp);
      focusBomRow(tr.dataset.comp);
    }
  });
  el('bom-search')?.addEventListener('input', () => renderBOM());
  bus.on('role-change', () => renderBOM());
  el('bom-mat-filter')?.addEventListener('change', (ev) => { bomMatFilter = ev.target.value || 'all'; renderBOM(); });
  el('bom-sort')?.addEventListener('change', (ev) => { bomSort = ev.target.value || 'pos'; renderBOM(); });
  el('assembly-search')?.addEventListener('input', () => renderAssembly());
  el('bom-export')?.addEventListener('click', () => {
    const q = (el('bom-search')?.value || '').toLowerCase();
    const rows = [['št', 'koda', 'naziv', 'prerez', 'sloj_sistema', 'dolzina_kosa', 'količina', 'enota', 'skupna_dolžina_mm', 'palic', 'masa_kg', 'opomba'],
      ...computeBOM().filter(r => !q || (r.name + ' ' + r.code + ' ' + r.spec).toLowerCase().includes(q))
        .map(r => [r.pos, r.code, r.name, r.spec, GROUP_LABELS[r.group] || '', r.pieceLenText, String(r.qty).replace('.', ','), r.unit, r.totalLen, '', r.mass, r.note])];
    for (const r of computeBOM()) rows.push([r.pos, r.name, r.profile, r.spec, GROUP_LABELS[r.group] || '', String(r.qty).replace('.', ','), r.unit, r.totalLen, r.pieces ? r.pieces.length : '', r.note]);
    downloadCSV('kosovnica.csv', rows);
  });
  el('bom-print')?.addEventListener('click', () => printElement(el('bom-panel'), 'Kosovnica'));
  el('cut-run')?.addEventListener('click', () => { renderCut(); toast('Razrez preračunan'); });
  el('cut-export')?.addEventListener('click', exportCutCSV);
  el('cut-export-machine')?.addEventListener('click', () => {
    const n = exportCutMachineCSV();
    toast(`Strojni seznam: ${n} kosov s pozicijami (razrez-strojni.csv)`);
  });
  el('cut-export-import')?.addEventListener('click', () => {
    const n = exportCutImportCSV();
    toast(`Izvoz za optimizator: ${n} različnih kosov (razrez-uvoz.csv)`);
  });
  el('cut-print')?.addEventListener('click', () => printElement(el('cut-panel'), 'Razrez'));
  el('assembly-print')?.addEventListener('click', () => printElement(el('assembly-panel'), 'Montaža'));
  el('sheet-rebuild')?.addEventListener('click', renderSheets);
  ['sheet-format', 'sheet-scale', 'sheet-view'].forEach((id) => el(id)?.addEventListener('change', renderSheets));
  el('sheet-print')?.addEventListener('click', () => printElement(el('sheet-container'), 'Tehnične risbe'));
  el('spec-print')?.addEventListener('click', () => printElement(el('spec-panel'), 'Specifikacija'));
  el('cut-include-est')?.addEventListener('change', (ev) => {
    state.cut.includeEstimated = ev.target.checked;
    commit();
    renderCut();
  });
  let outTimer = null;
  bus.on('change', () => {
    const host = el('bom-tbody');
    if (!el('tab-out')?.classList.contains('active') && host && host.children.length) return;
    clearTimeout(outTimer);
    outTimer = setTimeout(() => { renderBOM(); renderCut(); renderAssembly(); renderSheets(); renderSpec(); }, 60);
  });
  renderBOM();
  renderCut();
  renderAssembly();
  renderSheets();
  renderSpec();
}

export function refreshOutputs() {
  renderBOM();
  renderCut();
  renderAssembly();
  renderSheets();
  renderSpec();
}

function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
