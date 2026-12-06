// Meritve: ročni vnos, izračuni (kot, naklon, površina, višinska razlika), verižno merjenje,
// koordinatne točke, laserski merilnik (ročni vnos branja / uvoz zapisa).
import { parseLen, parseCoord, fmtLen, round, dist, polyArea, polyLen, internalAngle, slopeInfo, DEG, uid } from './geometry.js';
import { state, addMeasurement, updateMeasurement, removeMeasurement, addEntities, addEntity, commit, pushUndo, bus, fmtM, findEntity, entityLength } from './state.js';
import { getSelection, requestRender, fitView } from './editor.js';

const TYPES = [
  ['dolzina', 'Dolžina'], ['visina', 'Višina'], ['sirina', 'Širina'], ['globina', 'Globina'],
  ['razdalja', 'Razdalja'], ['diagonala', 'Diagonala'], ['kot', 'Kot (°)'], ['naklon', 'Naklon (%)'],
  ['visinska-razlika', 'Višinska razlika'], ['povrsina', 'Površina (m²)'], ['obseg', 'Obseg'], ['veriga', 'Veriga odsekov'], ['drugo', 'Drugo'],
];
const SOURCES = [['manual', 'Ročni vnos'], ['laser', 'Laserski merilnik'], ['photo', 'Fotografija (ocenjeno)'], ['derived', 'Izračun'], ['import', 'Uvoz']];

function el(id) { return document.getElementById(id); }

export function initMeasure() {
  // obrazec za ročni vnos
  const typeSel = el('meas-type');
  if (typeSel) typeSel.innerHTML = TYPES.map(t => `<option value="${t[0]}">${t[1]}</option>`).join('');
  const srcSel = el('meas-source');
  if (srcSel) srcSel.innerHTML = SOURCES.map(s => `<option value="${s[0]}">${s[1]}</option>`).join('');

  el('meas-add')?.addEventListener('click', () => {
    const raw = el('meas-value').value.trim();
    const unit = el('meas-unit').value;
    const type = el('meas-type').value;
    let value = null;
    if (['kot', 'naklon'].includes(type)) {
      value = parseFloat(raw.replace(',', '.'));
    } else if (type === 'povrsina') {
      value = parseFloat(raw.replace(',', '.'));
    } else {
      const mm = parseLen(raw + (raw.match(/(mm|cm|m)$/i) ? '' : unit));
      if (mm == null) { toast('Neveljavna vrednost mere'); return; }
      value = unit === 'm' ? mm / 1000 : unit === 'cm' ? mm / 10 : mm;
    }
    if (!isFinite(value)) { toast('Neveljavna vrednost'); return; }
    const src = el('meas-source').value;
    addMeasurement({
      name: el('meas-name').value || (TYPES.find(t => t[0] === type) || [])[1] || 'Meritev',
      type, value, unit: type === 'kot' ? '°' : type === 'naklon' ? '%' : type === 'povrsina' ? 'm²' : unit,
      source: src, confidence: src === 'photo' ? 'estimated' : el('meas-conf').value,
      note: el('meas-note').value || '',
    });
    el('meas-value').value = ''; el('meas-name').value = ''; el('meas-note').value = '';
    renderMeasTable();
  });

  el('meas-search')?.addEventListener('input', renderMeasTable);
  el('meas-filter-conf')?.addEventListener('change', renderMeasTable);

  // ---- izračuni ----
  el('calc-angle')?.addEventListener('click', () => {
    const a = pc('ang-a'), b = pc('ang-b'), c = pc('ang-c');
    if (!a || !b || !c) { toast('Vnesite vse tri točke (x,y)'); return; }
    const r = internalAngle(a, b, c);
    addMeasurement({ name: 'Notranji kot', type: 'kot', value: round(r.int, 2), unit: '°', source: 'derived', confidence: 'measured', note: `zunanji kot ${round(r.ext, 2)}°` });
    renderMeasTable();
  });
  el('calc-slope')?.addEventListener('click', () => {
    const h1 = parseFloat((el('slope-h1').value || '').replace(',', '.'));
    const h2 = parseFloat((el('slope-h2').value || '').replace(',', '.'));
    const d = parseLen(el('slope-d').value);
    if (!isFinite(h1) || !isFinite(h2) || d == null) { toast('Vnesite višini in vodoravno razdaljo'); return; }
    const r = slopeInfo({ x: 0, y: h1 }, { x: d, y: h2 });
    addMeasurement({ name: 'Naklon', type: 'naklon', value: round(r.pct, 2), unit: '%', source: 'derived', confidence: 'measured', note: `${round(r.deg, 2)}°, Δh ${round(r.dh, 1)} mm` });
    renderMeasTable();
  });
  el('calc-dh')?.addEventListener('click', () => {
    const h1 = parseFloat((el('dh-1').value || '').replace(',', '.'));
    const h2 = parseFloat((el('dh-2').value || '').replace(',', '.'));
    if (!isFinite(h1) || !isFinite(h2)) { toast('Vnesite obe višini'); return; }
    addMeasurement({ name: 'Višinska razlika', type: 'visinska-razlika', value: round(h2 - h1, 1), unit: 'mm', source: 'derived', confidence: 'measured', note: '' });
    renderMeasTable();
  });
  el('calc-area')?.addEventListener('click', () => {
    const pts = parsePoints(el('area-pts').value);
    if (pts.length < 3) { toast('Potrebne so vsaj tri točke (x,y) – po ena v vrstici)'); return; }
    const A = Math.abs(polyArea(pts));
    const O = polyLen(pts, true);
    addMeasurement({ name: 'Površina', type: 'povrsina', value: round(A / 1e6, 3), unit: 'm²', source: 'derived', confidence: 'measured', note: `obseg ${round(O)} mm` });
    addMeasurement({ name: 'Obseg', type: 'obseg', value: round(O / 1000, 3), unit: 'm', source: 'derived', confidence: 'measured', note: '' });
    renderMeasTable();
    toast('Dodani površina in obseg');
  });

  // ---- verižno merjenje ----
  let chain = [];
  const renderChain = () => {
    const tb = el('chain-tbody');
    if (!tb) return;
    tb.innerHTML = chain.map((s, i) => `<tr>
      <td>${i + 1}</td><td>${fmtLen(s.len)}</td><td>${s.angle != null ? round(s.angle, 1) + '°' : '—'}</td>
      <td>${fmtLen(s.acc)}</td>
      <td><button class="mini danger" data-ci="${i}">×</button></td></tr>`).join('');
    tb.querySelectorAll('[data-ci]').forEach(b => b.addEventListener('click', () => {
      chain.splice(+b.dataset.ci, 1);
      let acc = 0;
      for (const s of chain) { acc += s.len; s.acc = acc; }
      renderChain();
    }));
    const total = chain.reduce((s, x) => s + x.len, 0);
    el('chain-total').textContent = fmtLen(total);
    const pts = chainPoints(chain);
    if (pts.length >= 3) {
      el('chain-area').textContent = (Math.abs(polyArea(pts)) / 1e6).toFixed(3).replace('.', ',') + ' m²';
    } else el('chain-area').textContent = '—';
  };
  el('chain-add')?.addEventListener('click', () => {
    const len = parseLen(el('chain-len').value);
    if (len == null) { toast('Neveljavna dolžina odseka'); return; }
    const angle = el('chain-angle').value.trim() ? parseFloat(el('chain-angle').value.replace(',', '.')) : null;
    const acc = (chain.length ? chain[chain.length - 1].acc : 0) + len;
    chain.push({ len, angle, acc });
    el('chain-len').value = '';
    renderChain();
  });
  el('chain-close')?.addEventListener('click', () => {
    if (chain.length < 2) return;
    const pts = chainPoints(chain);
    const total = chain.reduce((s, x) => s + x.len, 0);
    const A = pts.length >= 3 ? Math.abs(polyArea(pts)) : 0;
    addMeasurement({ name: 'Verižno merjenje', type: 'veriga', value: round(total / 1000, 3), unit: 'm', source: 'manual', confidence: 'measured', note: `odsekov: ${chain.length}${A ? `, površina ${(A / 1e6).toFixed(2)} m²` : ''}` });
    renderMeasTable();
    toast('Veriga shranjena v meritve');
  });
  el('chain-send')?.addEventListener('click', () => {
    const pts = chainPoints(chain);
    if (pts.length < 2) { toast('Dodajte vsaj dva odseka'); return; }
    addEntity({ type: 'poly', layer: 'l-objekt', pts, closed: false, meta: { source: 'manual', confidence: 'measured' } });
    fitView();
    toast('Veriga poslana v risbo (pogled Tloris)');
  });
  el('chain-reset')?.addEventListener('click', () => { chain = []; renderChain(); });

  // ---- koordinate ----
  el('coord-add')?.addEventListener('click', () => {
    const x = parseLen(el('coord-x').value), y = parseLen(el('coord-y').value);
    const z = el('coord-z').value.trim() ? parseLen(el('coord-z').value) : 0;
    if (x == null || y == null) { toast('Neveljavni koordinati'); return; }
    state.points.push({ id: uid('pt'), name: el('coord-name').value || `T${state.points.length + 1}`, x, y, z: z || 0 });
    commit();
    renderCoords();
    el('coord-x').value = ''; el('coord-y').value = ''; el('coord-z').value = ''; el('coord-name').value = '';
  });
  el('coord-export')?.addEventListener('click', () => {
    const rows = [['ime', 'x_mm', 'y_mm', 'z_mm'], ...state.points.map(p => [p.name, round(p.x, 1), round(p.y, 1), round(p.z || 0, 1)])];
    downloadCSV('koordinate.csv', rows);
  });
  el('coord-import')?.addEventListener('change', (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const lines = String(rd.result).split(/\r?\n/).filter(Boolean);
      for (const ln of lines) {
        const parts = ln.split(/[;,\t]/);
        if (parts.length < 2) continue;
        const x = parseLen(parts[1]), y = parseLen(parts[2] || '0');
        if (x == null || y == null) continue;
        state.points.push({ id: uid('pt'), name: parts[0] || `T${state.points.length + 1}`, x, y, z: parts[3] ? parseLen(parts[3]) || 0 : 0 });
      }
      commit();
      renderCoords();
      toast('Koordinate uvožene');
    };
    rd.readAsText(f);
    ev.target.value = '';
  });
  el('coord-send')?.addEventListener('click', () => {
    if (!state.points.length) return;
    addEntities(state.points.map(p => ({ type: 'point', layer: 'l-konstr', pts: [{ x: p.x, y: p.y }], name: p.name, meta: { source: 'manual', confidence: 'measured' } })));
    fitView();
    toast('Točke poslane v risbo');
  });

  // ---- laserski merilnik ----
  let laserChain = 0;
  const renderLaser = () => {
    el('laser-chain').textContent = fmtLen(laserChain);
    el('laser-history').innerHTML = state.measurements.filter(m => m.source === 'laser').slice(-8).reverse()
      .map(m => `<div class="laser-row"><b>${fmtLen(m.value * (m.unit === 'm' ? 1000 : m.unit === 'cm' ? 10 : 1))}</b> <span class="muted">${m.created || ''}</span></div>`).join('') || '<div class="muted">Ni zapisov</div>';
  };
  el('laser-record')?.addEventListener('click', () => {
    const v = parseLen(el('laser-value').value);
    if (v == null) { toast('Vnesite branje merilnika'); return; }
    addMeasurement({ name: 'Branje laserja', type: 'dolzina', value: round(v / 1000, 4), unit: 'm', source: 'laser', confidence: 'measured', note: el('laser-note').value || '' });
    renderMeasTable(); renderLaser();
  });
  el('laser-plus')?.addEventListener('click', () => {
    const v = parseLen(el('laser-value').value);
    if (v == null) return;
    laserChain += v;
    el('laser-value').value = '';
    renderLaser();
  });
  el('laser-minus')?.addEventListener('click', () => {
    const v = parseLen(el('laser-value').value);
    if (v == null) return;
    laserChain -= v;
    el('laser-value').value = '';
    renderLaser();
  });
  el('laser-clear')?.addEventListener('click', () => { laserChain = 0; renderLaser(); });
  el('laser-save-chain')?.addEventListener('click', () => {
    if (!laserChain) return;
    addMeasurement({ name: 'Veriga (laser)', type: 'veriga', value: round(laserChain / 1000, 4), unit: 'm', source: 'laser', confidence: 'measured', note: 'seštevek branj' });
    laserChain = 0;
    renderMeasTable(); renderLaser();
  });
  el('laser-apply')?.addEventListener('click', () => {
    const sel = getSelection();
    const v = parseLen(el('laser-value').value);
    if (!sel.length) { toast('Najprej izberite črto v risbi'); return; }
    if (v == null) { toast('Vnesite branje merilnika'); return; }
    pushUndo();
    let applied = 0;
    for (const id of sel) {
      const e = findEntity(id);
      if (e && e.type === 'line') {
        const d = dist(e.pts[0], e.pts[1]) || 1;
        const s = v / d;
        e.pts[1] = { x: e.pts[0].x + (e.pts[1].x - e.pts[0].x) * s, y: e.pts[0].y + (e.pts[1].y - e.pts[0].y) * s };
        applied++;
      }
    }
    commit();
    requestRender();
    toast(applied ? `Dolžina nastavljena na ${fmtLen(v)} (${applied} elementov)` : 'Izbrani elementi niso črte');
  });
  el('laser-parse')?.addEventListener('click', () => {
    const lines = (el('laser-paste').value || '').split(/\r?\n/).filter(Boolean);
    let n = 0;
    for (const ln of lines) {
      const m = ln.trim().match(/^([\d.,]+)\s*(mm|cm|m)?$/i);
      if (!m) continue;
      const v = parseLen(m[1] + (m[2] || 'mm'));
      if (v == null) continue;
      addMeasurement({ name: 'Branje laserja (uvoz)', type: 'dolzina', value: round(v / 1000, 4), unit: 'm', source: 'laser', confidence: 'measured', note: ln.trim() });
      n++;
    }
    el('laser-paste').value = '';
    renderMeasTable(); renderLaser();
    toast(n ? `Uvoženih ${n} meritev` : 'Ni prepoznanih vrednosti');
  });

  renderMeasTable();
  renderCoords();
  renderLaser();
  bus.on('change', () => { renderMeasTable(); renderCoords(); });

  function pc(id) { return parseCoord(el(id).value, null); }
}

function parsePoints(text) {
  return (text || '').split(/\r?\n/).map(l => parseCoord(l.trim(), null)).filter(Boolean);
}
function chainPoints(chain) {
  // veriga: dolžine in zavoji (koti med odseki)
  const pts = [{ x: 0, y: 0 }];
  let a = 0;
  for (const s of chain) {
    if (s.angle != null) a = s.angle * DEG;
    pts.push({ x: pts[pts.length - 1].x + Math.cos(a) * s.len, y: pts[pts.length - 1].y + Math.sin(a) * s.len });
    a = s.angle != null ? s.angle * DEG : a;
  }
  return pts;
}

export function renderMeasTable() {
  const tb = document.getElementById('meas-tbody');
  if (!tb) return;
  const q = (document.getElementById('meas-search')?.value || '').toLowerCase();
  const fconf = document.getElementById('meas-filter-conf')?.value || 'all';
  const rows = state.measurements.filter(m => {
    if (fconf !== 'all' && m.confidence !== fconf) return false;
    if (q && !(`${m.name} ${m.note} ${m.type}`.toLowerCase().includes(q))) return false;
    return true;
  });
  if (!rows.length) {
    const hasFilter = !!q || fconf !== 'all';
    tb.innerHTML = `<tr class="empty-row"><td colspan="9">
      <div class="empty-box" style="margin:6px 0;text-align:center">
        <b>${hasFilter ? 'Nobena meritev ne ustreza filtru.' : 'Ni vnesenih meritev.'}</b>
        <div class="muted" style="margin:4px 0 8px">${hasFilter ? 'Počistite iskalni niz ali filter zanesljivosti.' : 'Začnite z vnosom prve izmerjene dolžine, kota ali višine.'}</div>
        ${hasFilter
          ? '<button type="button" class="btn small" id="meas-empty-reset" aria-label="Počisti filter meritev">Počisti filter</button>'
          : '<button type="button" class="btn small primary" id="meas-empty-add" aria-label="Dodaj prvo meritev">＋ Dodaj prvo meritev</button>'}
      </div>
    </td></tr>`;
    document.getElementById('meas-empty-reset')?.addEventListener('click', () => {
      const ms = document.getElementById('meas-search'); if (ms) ms.value = '';
      const mc = document.getElementById('meas-filter-conf'); if (mc) mc.value = 'all';
      renderMeasTable();
    });
    document.getElementById('meas-empty-add')?.addEventListener('click', () => {
      const inp = document.getElementById('m-val') || document.getElementById('m-name');
      if (inp) { inp.focus(); if (!inp.value && inp.id === 'm-val') inp.placeholder = 'npr. 5000 mm'; }
    });
  } else {
    tb.innerHTML = rows.map((m) => `<tr class="${m.confidence === 'estimated' ? 'est' : ''}">
      <td>${state.measurements.indexOf(m) + 1}</td>
      <td>${esc(m.name)}</td>
      <td>${esc((TYPES.find(t => t[0] === m.type) || [])[1] || m.type)}</td>
      <td class="num"><b>${fmtMeasVal(m)}</b></td>
      <td>${esc(m.unit)}</td>
      <td>${esc((SOURCES.find(s => s[0] === m.source) || [])[1] || m.source)}</td>
      <td>${m.confidence === 'estimated' ? '<span class="badge warn">≈ ocenjeno</span>' : '<span class="badge ok">✓ merjeno</span>'}</td>
      <td class="muted">${esc(m.note || '')}</td>
      <td>
        <button class="mini" data-send="${m.id}" aria-label="Pošlji meritev ${esc(m.name)} v risbo">↗ risba</button>
        <button class="mini danger" data-del="${m.id}" aria-label="Izbriši meritev ${esc(m.name)}">×</button>
      </td></tr>`).join('');
  }
  tb.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { removeMeasurement(b.dataset.del); renderMeasTable(); }));
  tb.querySelectorAll('[data-send]').forEach(b => b.addEventListener('click', () => {
    const m = state.measurements.find(x => x.id === b.dataset.send);
    if (!m) return;
    const mm = m.unit === 'm' ? m.value * 1000 : m.unit === 'cm' ? m.value * 10 : m.unit === 'mm' ? m.value : null;
    const layer = m.confidence === 'estimated' ? 'l-foto' : 'l-oznake';
    const n = state.measurements.indexOf(m) + 1;
    if (mm != null && mm > 10) {
      addEntity({ type: 'line', layer, pts: [{ x: 0, y: -n * 300 }, { x: mm, y: -n * 300 }], meta: { source: m.source, confidence: m.confidence } });
    }
    addEntity({ type: 'text', layer, pts: [{ x: 0, y: -n * 300 + 150 }], text: `${m.name}: ${fmtMeasVal(m)} ${m.unit}${m.confidence === 'estimated' ? ' ≈' : ''}`, height: 130, meta: { source: m.source, confidence: m.confidence } });
    commit();
    requestRender();
    toast('Meritev dodana v risbo');
  }));
  // povzetek
  const sum = document.getElementById('meas-summary');
  if (sum) {
    const est = state.measurements.filter(m => m.confidence === 'estimated').length;
    sum.innerHTML = `Skupaj meritev: <b>${state.measurements.length}</b> · merjenih: <b>${state.measurements.length - est}</b> · ocenjenih: <b>${est}</b>`;
  }
  refreshMeasSources();
}

function refreshMeasSources() {
  for (const selId of ['d-l-src', 'd-w-src', 'fa-len-src']) {
    const sel = document.getElementById(selId);
    if (!sel) continue;
    const cur = sel.value;
    sel.innerHTML = '<option value="">— ročni vnos —</option>' + state.measurements
      .filter(m => ['dolzina', 'sirina', 'visina', 'razdalja', 'diagonala', 'veriga'].includes(m.type))
      .map(m => {
        const mm = m.unit === 'm' ? m.value * 1000 : m.unit === 'cm' ? m.value * 10 : m.value;
        return `<option value="${m.id}">${esc(m.name)} = ${round(mm)} mm${m.confidence === 'estimated' ? ' (≈)' : ''}</option>`;
      }).join('');
    sel.value = cur;
    sel.onchange = () => {
      const m = state.measurements.find(x => x.id === sel.value);
      if (!m) return;
      const mm = m.unit === 'm' ? m.value * 1000 : m.unit === 'cm' ? m.value * 10 : m.value;
      const target = { 'd-l-src': 'd-l', 'd-w-src': 'd-w', 'fa-len-src': 'fa-len' }[selId];
      const inp = document.getElementById(target);
      if (inp) {
        inp.value = round(mm);
        if (m.confidence === 'estimated') toast('Pozor: ta mera je ocenjena (fotografija) – preverite na objektu!');
      }
    };
  }
}

export function renderCoords() {
  const tb = document.getElementById('coord-tbody');
  if (!tb) return;
  tb.innerHTML = state.points.map((p, i) => `<tr>
    <td>${esc(p.name)}</td>
    <td class="num">${round(p.x, 1)}</td><td class="num">${round(p.y, 1)}</td><td class="num">${round(p.z || 0, 1)}</td>
    <td class="muted">${i > 0 ? round(dist(state.points[i - 1], p), 1) + ' mm' : ''}</td>
    <td><button class="mini danger" data-pdel="${p.id}">×</button></td></tr>`).join('');
  tb.querySelectorAll('[data-pdel]').forEach(b => b.addEventListener('click', () => {
    state.points = state.points.filter(p => p.id !== b.dataset.pdel);
    commit();
    renderCoords();
  }));
}

export function fmtMeasVal(m) {
  const v = m.value;
  if (m.type === 'kot') return round(v, 2) + '°';
  if (m.type === 'naklon') return round(v, 2) + ' %';
  if (m.type === 'povrsina') return round(v, 3) + ' m²';
  return round(v, m.unit === 'm' ? 3 : 1) + '';
}

export function downloadCSV(filename, rows) {
  const csv = rows.map(r => r.map(c => {
    const s = String(c ?? '');
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(';')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
export function toast(msg, action = null) {
  const t = document.getElementById('toast');
  if (!t) { console.log(msg); return; }
  // vrsta obvestil: vsako svoj element, največ tri naenkrat
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = msg;
  if (action && action.label) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.addEventListener('click', () => {
      action.fn && action.fn();
      item.remove();
    });
    item.appendChild(b);
  }
  t.appendChild(item);
  while (t.children.length > 3) t.removeChild(t.firstChild);
  t.classList.add('show');
  setTimeout(() => {
    item.classList.add('out');
    setTimeout(() => item.remove(), 260);
  }, action ? 6000 : 3200);
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { if (!t.children.length) t.classList.remove('show'); }, 6300);
}
