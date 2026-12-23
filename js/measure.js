// Meritve: ročni vnos, izračuni (kot, naklon, površina, višinska razlika), verižno merjenje,
// koordinatne točke, laserski merilnik (ročni vnos branja / uvoz zapisa).
import { parseLen, parseCoord, fmtLen, round, dist, polyArea, polyLen, internalAngle, slopeInfo, DEG, uid } from './geometry.js';
import { state, addMeasurement, updateMeasurement, removeMeasurement, addEntities, addEntity, commit, pushUndo, bus, fmtM, findEntity, entityLength, isPlanConfidence, isNonFieldConfidence, confidenceMeta } from './state.js';
import { getSelection, requestRender, fitView } from './editor.js';

const TYPES = [
  ['dolzina', 'Dolžina'], ['visina', 'Višina'], ['sirina', 'Širina'], ['globina', 'Globina'],
  ['razdalja', 'Razdalja'], ['diagonala', 'Diagonala'], ['kot', 'Kot (°)'], ['naklon', 'Naklon (%)'],
  ['visinska-razlika', 'Višinska razlika'], ['povrsina', 'Površina (m²)'], ['obseg', 'Obseg'], ['veriga', 'Veriga odsekov'], ['drugo', 'Drugo'],
];
const SOURCES = [['manual', 'Ročni vnos'], ['laser', 'Laserski merilnik'], ['pdf', 'PDF načrt'], ['photo', 'Fotografija (ocenjeno)'], ['derived', 'Izračun'], ['import', 'Uvoz']];

function el(id) { return document.getElementById(id); }

function validLinearMm(mm, label = 'Mera') {
  if (!Number.isFinite(mm) || mm < 1 || mm > 100000) {
    toast(`${label}: dovoljena vrednost je 1–100.000 mm.`);
    return false;
  }
  return true;
}

function parseManualMeasurement(raw, type, unit) {
  const text = String(raw || '').trim();
  if (!text) return { error: 'Vnesite vrednost meritve.' };

  let value;
  if (type === 'kot' || type === 'naklon' || type === 'povrsina') {
    const suffixPattern = type === 'kot' ? '°?' : type === 'naklon' ? '%?' : '(?:m²|m2)?';
    const match = text.match(new RegExp(`^([+-]?(?:\\d+(?:[.,]\\d*)?|[.,]\\d+))\\s*${suffixPattern}$`, 'i'));
    if (!match) return { error: type === 'kot' ? 'Vnesite kot kot število stopinj (npr. 90°).' : type === 'naklon' ? 'Vnesite naklon kot število ali odstotek (npr. 2,5 %).' : 'Vnesite površino v m² (npr. 12,5).'};
    value = Number(match[1].replace(',', '.'));
    if (!Number.isFinite(value)) return { error: 'Vrednost meritve ni veljavno število.' };
    if (type === 'kot' && (value < 0 || value > 360)) return { error: 'Kot mora biti med 0° in 360°.' };
    if (type === 'povrsina' && value <= 0) return { error: 'Površina mora biti večja od 0 m².' };
    return { value };
  }

  const match = text.match(/^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(mm|cm|m)?$/i);
  if (!match) return { error: 'Vnesite samo število z enoto mm, cm ali m (npr. 4500, 450 cm ali 4,5 m).' };
  const sourceUnit = (match[2] || unit).toLowerCase();
  const mm = parseLen(`${match[1]}${sourceUnit}`);
  if (!Number.isFinite(mm)) return { error: 'Vrednost meritve ni veljavna.' };
  if (type !== 'visinska-razlika' && mm <= 0) return { error: 'Vrednost mora biti večja od 0; za višinsko razliko je dovoljen tudi predznak.' };
  if (Math.abs(mm) > 100000 || (type !== 'visinska-razlika' && mm < 1)) return { error: 'Mera mora biti med 1 in 100.000 mm (višinska razlika sme biti tudi negativna).' };
  value = unit === 'm' ? mm / 1000 : unit === 'cm' ? mm / 10 : mm;
  return { value };
}

function setManualMeasurementError(message) {
  const input = el('meas-value');
  const error = el('meas-error');
  if (input) {
    input.classList.add('invalid');
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
  toast(message);
}

function clearManualMeasurementError() {
  const input = el('meas-value');
  const error = el('meas-error');
  input?.classList.remove('invalid');
  input?.removeAttribute('aria-invalid');
  if (error) { error.textContent = ''; error.hidden = true; }
}

export function initMeasure() {
  const laserInput = el('laser-paste');
  const laserPreview = el('laser-preview');
  const refreshLaserPreview = () => {
    if (!laserPreview) return;
    const lines = (laserInput?.value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    laserPreview.replaceChildren();
    if (!lines.length) {
      laserPreview.textContent = 'Vnesene vrednosti bodo pred uvozom prikazane v milimetrih.';
      return;
    }
    const list = document.createElement('ul');
    list.className = 'laser-preview-list';
    lines.forEach((line, index) => {
      const item = document.createElement('li');
      const match = line.match(/^([\d.,]+)\s*(mm|cm|m)?$/i);
      const mm = match ? parseLen(match[1] + (match[2] || 'mm')) : null;
      const valid = mm != null && Number.isFinite(mm) && mm >= 1 && mm <= 100000;
      item.className = valid ? 'valid' : 'invalid';
      item.textContent = !valid
        ? `⚠ Vrstica ${index + 1}: »${line}« ni veljavna mera 1–100.000 mm.`
        : `✓ ${line} → ${fmtLen(mm)}`;
      list.append(item);
    });
    laserPreview.append(list);
  };
  laserInput?.addEventListener('input', refreshLaserPreview);
  refreshLaserPreview();

  // obrazec za ročni vnos
  const typeSel = el('meas-type');
  if (typeSel) typeSel.innerHTML = TYPES.map(t => `<option value="${t[0]}">${t[1]}</option>`).join('');
  const srcSel = el('meas-source');
  if (srcSel) srcSel.innerHTML = SOURCES.map(s => `<option value="${s[0]}">${s[1]}</option>`).join('');

  el('meas-value')?.addEventListener('input', clearManualMeasurementError);
  el('meas-add')?.addEventListener('click', () => {
    const input = el('meas-value');
    const unit = el('meas-unit').value;
    const type = el('meas-type').value;
    const parsed = parseManualMeasurement(input.value, type, unit);
    if (parsed.error) { setManualMeasurementError(parsed.error); return; }
    clearManualMeasurementError();
    const value = parsed.value;
    const src = el('meas-source').value;
    const rawConf = el('meas-conf').value;
    const conf = src === 'photo'
      ? 'estimated'
      : src === 'pdf'
        ? (rawConf === 'plan_calibrated' || rawConf === 'estimated' ? rawConf : 'plan_read')
        : rawConf;
    addMeasurement({
      name: el('meas-name').value || (TYPES.find(t => t[0] === type) || [])[1] || 'Meritev',
      type, value, unit: type === 'kot' ? '°' : type === 'naklon' ? '%' : type === 'povrsina' ? 'm²' : unit,
      source: src, confidence: conf,
      note: el('meas-note').value || '',
    });
    input.value = ''; el('meas-name').value = ''; el('meas-note').value = '';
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
    if (len == null || !validLinearMm(len, 'Dolžina odseka')) { if (len == null) toast('Neveljavna dolžina odseka'); return; }
    const angle = el('chain-angle').value.trim() ? parseFloat(el('chain-angle').value.replace(',', '.')) : null;
    const acc = (chain.length ? chain[chain.length - 1].acc : 0) + len;
    if (!validLinearMm(acc, 'Skupna dolžina verige')) return;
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
  el('chain-to-gen')?.addEventListener('click', () => {
    if (!chain.length) { toast('Najprej dodajte vsaj en odsek v verigo'); return; }
    const activeGen = document.querySelector('.gsub.active')?.dataset?.g || 'wpcfence';
    const pts = chainPoints(chain);
    if (activeGen === 'deck' && pts.length >= 3) {
      applyPolygonToDeck(pts);
      return;
    }
    state.generators.wpcfence = state.generators.wpcfence || {};
    state.generators.wpcfence.segments = chain.map((s, idx) => ({
      length: Math.round(s.len),
      angle: idx === 0 ? 0 : (s.angle || 0),
      slope: 0,
      mode: 'follow',
    }));
    commit();
    document.querySelector('.tab-btn[data-tab="gen"]')?.click();
    document.querySelector('.gsub[data-g="wpcfence"]')?.click();
    const segTa = document.getElementById('wf-segments');
    if (segTa) {
      const lines = (state.generators.wpcfence.segments || []).map((s) => `${Math.round(s.length)},${s.angle || 0},${s.slope || 0},${s.mode || 'follow'}`);
      segTa.value = lines.join('\n');
      segTa.dispatchEvent(new Event('input', { bubbles: true }));
      segTa.dispatchEvent(new Event('change', { bubbles: true }));
    }
    toast(`Veriga (${chain.length} odsekov) prenesena v WPC ograjo brez pretipkavanja`);
  });
  el('chain-reset')?.addEventListener('click', () => { chain = []; renderChain(); });

  // ---- koordinate ----
  el('coord-add')?.addEventListener('click', () => {
    const x = parseLen(el('coord-x').value), y = parseLen(el('coord-y').value);
    const z = el('coord-z').value.trim() ? parseLen(el('coord-z').value) : 0;
    if (x == null || y == null || z == null) { toast('Neveljavni koordinati'); return; }
    if (![x, y, z].every((v) => Number.isFinite(v) && Math.abs(v) <= 100000)) { toast('Koordinate morajo biti med −100.000 in 100.000 mm.'); return; }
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
      let imported = 0, rejected = 0;
      for (const ln of lines) {
        const parts = ln.split(/[;,\t]/);
        if (parts.length < 2) { rejected++; continue; }
        const x = parseLen(parts[1]), y = parseLen(parts[2] || '0'), z = parts[3] ? parseLen(parts[3]) : 0;
        if (x == null || y == null || z == null || ![x, y, z].every((v) => Number.isFinite(v) && Math.abs(v) <= 100000)) { rejected++; continue; }
        state.points.push({ id: uid('pt'), name: parts[0] || `T${state.points.length + 1}`, x, y, z });
        imported++;
      }
      commit();
      renderCoords();
      toast(imported ? `Uvoženih ${imported} koordinatnih točk${rejected ? ` · zavrnjenih: ${rejected} (območje ±100.000 mm)` : ''}` : `Ni veljavnih koordinatnih točk${rejected ? ` · zavrnjenih: ${rejected}` : ''}`);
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
  el('coord-to-gen')?.addEventListener('click', () => {
    if (state.points.length < 2) { toast('Dodajte vsaj 2 koordinatni točki za prenos v konstrukcijo'); return; }
    const activeGen = document.querySelector('.gsub.active')?.dataset?.g || 'deck';
    if (activeGen === 'wpcfence' || state.points.length === 2) {
      const segs = [];
      for (let i = 1; i < state.points.length; i++) {
        const d = Math.round(dist(state.points[i - 1], state.points[i]));
        if (d > 0) segs.push({ length: d, angle: 0, slope: 0 });
      }
      if (segs.length) {
        applyMeasurementToGenerator(segs[0].length, { kind: 'wpcfence', segments: segs });
        return;
      }
    }
    applyPolygonToDeck(state.points);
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
    if (!validLinearMm(v, 'Branje laserja')) return;
    addMeasurement({ name: 'Branje laserja', type: 'dolzina', value: round(v / 1000, 4), unit: 'm', source: 'laser', confidence: 'measured', note: el('laser-note').value || '' });
    renderMeasTable(); renderLaser();
  });
  el('laser-plus')?.addEventListener('click', () => {
    const v = parseLen(el('laser-value').value);
    if (v == null) { toast('Vnesite veljavno branje merilnika'); return; }
    if (!validLinearMm(v, 'Branje laserja') || !validLinearMm(laserChain + v, 'Skupna veriga laserja')) return;
    laserChain += v;
    el('laser-value').value = '';
    renderLaser();
  });
  el('laser-minus')?.addEventListener('click', () => {
    const v = parseLen(el('laser-value').value);
    if (v == null) { toast('Vnesite veljavno branje merilnika'); return; }
    if (!validLinearMm(v, 'Branje laserja') || !validLinearMm(laserChain - v, 'Skupna veriga laserja')) return;
    laserChain -= v;
    el('laser-value').value = '';
    renderLaser();
  });
  el('laser-clear')?.addEventListener('click', () => { laserChain = 0; renderLaser(); });
  el('laser-save-chain')?.addEventListener('click', () => {
    if (!validLinearMm(laserChain, 'Skupna veriga laserja')) return;
    addMeasurement({ name: 'Veriga (laser)', type: 'veriga', value: round(laserChain / 1000, 4), unit: 'm', source: 'laser', confidence: 'measured', note: 'seštevek branj' });
    laserChain = 0;
    renderMeasTable(); renderLaser();
  });
  el('laser-apply')?.addEventListener('click', () => {
    const sel = getSelection();
    const v = parseLen(el('laser-value').value);
    if (!sel.length) { toast('Najprej izberite črto v risbi'); return; }
    if (v == null) { toast('Vnesite branje merilnika'); return; }
    if (!validLinearMm(v, 'Branje laserja')) return;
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
    let n = 0, rejected = 0;
    for (const ln of lines) {
      const m = ln.trim().match(/^([\d.,]+)\s*(mm|cm|m)?$/i);
      if (!m) { rejected++; continue; }
      const v = parseLen(m[1] + (m[2] || 'mm'));
      if (v == null || !Number.isFinite(v) || v < 1 || v > 100000) { rejected++; continue; }
      addMeasurement({ name: 'Branje laserja (uvoz)', type: 'dolzina', value: round(v / 1000, 4), unit: 'm', source: 'laser', confidence: 'measured', note: ln.trim() });
      n++;
    }
    el('laser-paste').value = '';
    renderMeasTable(); renderLaser();
    toast(n ? `Uvoženih ${n} meritev${rejected ? ` · zavrnjenih: ${rejected} (območje 1–100.000 mm)` : ''}` : `Ni veljavnih vrednosti${rejected ? ` · zavrnjenih: ${rejected}` : ''}`);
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
    if (fconf === 'plan') {
      if (!isPlanConfidence(m.confidence)) return false;
    } else if (fconf !== 'all' && m.confidence !== fconf) return false;
    if (q && !(`${m.name} ${m.note} ${m.type} ${m.meta?.rawText || ''} ${m.meta?.filename || ''}`.toLowerCase().includes(q))) return false;
    return true;
  });
  if (!rows.length) {
    const hasFilter = !!q || fconf !== 'all';
    tb.innerHTML = `<tr class="empty-row"><td colspan="9">
      <div class="empty-box" role="status" aria-live="polite" style="margin:6px 0;text-align:center">
        <b>${hasFilter ? 'Nobena meritev ne ustreza filtru.' : 'Ni vnesenih meritev.'}</b>
        <div class="muted" style="margin:4px 0 8px">${hasFilter ? 'Počistite iskalni niz ali filter zanesljivosti.' : 'Začnite z vnosom prve izmerjene dolžine, kota ali višine.'}</div>
        ${hasFilter
          ? '<button type="button" class="btn small" id="meas-empty-reset" aria-label="Počisti filter meritev">Počisti filter</button>'
          : '<button type="button" class="btn small" id="meas-empty-add" aria-label="Dodaj prvo meritev">＋ Dodaj prvo meritev</button>'}
      </div>
    </td></tr>`;
    document.getElementById('meas-empty-reset')?.addEventListener('click', () => {
      const ms = document.getElementById('meas-search'); if (ms) ms.value = '';
      const mc = document.getElementById('meas-filter-conf'); if (mc) mc.value = 'all';
      renderMeasTable();
    });
    document.getElementById('meas-empty-add')?.addEventListener('click', () => {
      const inp = document.getElementById('meas-value') || document.getElementById('meas-name');
      if (inp) { inp.focus(); if (!inp.value && inp.id === 'meas-value') inp.placeholder = 'npr. 5000 mm'; }
    });
  } else {
    tb.innerHTML = rows.map((m) => {
      const cm = confidenceMeta(m.confidence);
      const isPlan = isPlanConfidence(m.confidence);
      const rowCls = m.confidence === 'estimated' ? 'est' : isPlan ? 'plan' : '';
      const pageTag = m.meta?.page ? ` <span class="muted">str. ${Number(m.meta.page)}</span>` : '';
      return `<tr class="${rowCls}">
      <td>${state.measurements.indexOf(m) + 1}</td>
      <td>${esc(m.name)}${pageTag}</td>
      <td>${esc((TYPES.find(t => t[0] === m.type) || [])[1] || m.type)}</td>
      <td class="num"><b>${fmtMeasVal(m)}</b></td>
      <td>${esc(m.unit)}</td>
      <td>${esc((SOURCES.find(s => s[0] === m.source) || [])[1] || m.source)}</td>
      <td><span class="badge ${cm.badge}">${esc(cm.label)}</span></td>
      <td class="muted">${esc(m.note || '')}</td>
      <td>
        ${isPlan ? `<button class="mini" data-confirm-field="${m.id}" title="Označi kot terensko potrjeno mero za razrez" aria-label="Terensko potrdi meritev ${esc(m.name)}">✓ potrdi</button>` : ''}
        ${['mm', 'cm', 'm'].includes(m.unit) ? `<button class="mini" data-use-gen="${m.id}" aria-label="Prenesi meritev ${esc(m.name)} v konstrukcijo">→ konstr.</button>` : ''}
        <button class="mini" data-send="${m.id}" aria-label="Pošlji meritev ${esc(m.name)} v risbo">↗ risba</button>
        <button class="mini danger" data-del="${m.id}" aria-label="Izbriši meritev ${esc(m.name)}">×</button>
      </td></tr>`;
    }).join('');
  }
  tb.querySelectorAll('[data-confirm-field]').forEach(b => b.addEventListener('click', () => {
    const m = state.measurements.find(x => x.id === b.dataset.confirmField);
    if (!m) return;
    const prevConf = m.confidence;
    updateMeasurement(m.id, {
      confidence: 'measured',
      meta: { ...(m.meta || {}), verified: true, previousConfidence: prevConf, verifiedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') },
      note: `${m.note ? m.note + ' · ' : ''}terensko potrjeno`,
    });
    renderMeasTable();
    toast(`Mera »${m.name}« je zdaj označena kot terensko potrjena.`);
  }));
  tb.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { removeMeasurement(b.dataset.del); renderMeasTable(); }));
  tb.querySelectorAll('[data-use-gen]').forEach(b => b.addEventListener('click', () => {
    const m = state.measurements.find(x => x.id === b.dataset.useGen);
    if (!m) return;
    const mm = m.unit === 'm' ? m.value * 1000 : m.unit === 'cm' ? m.value * 10 : m.value;
    applyMeasurementToGenerator(mm, { type: m.type, name: m.name });
    if (isNonFieldConfidence(m.confidence)) {
      toast(`Pozor: prenesena mera »${m.name}« (${confidenceMeta(m.confidence).short}) še ni terensko potrjena.`);
    }
  }));
  tb.querySelectorAll('[data-send]').forEach(b => b.addEventListener('click', () => {
    const m = state.measurements.find(x => x.id === b.dataset.send);
    if (!m) return;
    const mm = m.unit === 'm' ? m.value * 1000 : m.unit === 'cm' ? m.value * 10 : m.unit === 'mm' ? m.value : null;
    const nonField = isNonFieldConfidence(m.confidence);
    const layer = nonField ? 'l-foto' : 'l-oznake';
    const n = state.measurements.indexOf(m) + 1;
    if (mm == null || !Number.isFinite(mm) || Math.abs(mm) < 1 || Math.abs(mm) > 100000) {
      toast('Napaka: meritev ni veljavna za risbo (dolžina mora biti 1–100.000 mm). Popravite jo pred prenosom.');
      return;
    }
    const suffix = m.confidence === 'estimated' ? ' ≈' : isPlanConfidence(m.confidence) ? ' [načrt]' : '';
    addEntity({ type: 'line', layer, pts: [{ x: 0, y: -n * 300 }, { x: mm, y: -n * 300 }], meta: { source: m.source, confidence: m.confidence, page: m.meta?.page } });
    addEntity({ type: 'text', layer, pts: [{ x: 0, y: -n * 300 + 150 }], text: `${m.name}: ${fmtMeasVal(m)} ${m.unit}${suffix}`, height: 130, meta: { source: m.source, confidence: m.confidence, page: m.meta?.page } });
    commit();
    requestRender();
    toast(`1 meritev prenesena v risbo · sloj ${layer === 'l-foto' ? (isPlanConfidence(m.confidence) ? 'Načrt (nepotrjeno)' : 'Fotografija (ocenjeno)') : 'Oznake'}`);
  }));
  // povzetek
  const sum = document.getElementById('meas-summary');
  if (sum) {
    const est = state.measurements.filter(m => m.confidence === 'estimated').length;
    const plan = state.measurements.filter(m => isPlanConfidence(m.confidence)).length;
    const meas = state.measurements.length - est - plan;
    const planPart = plan ? ` · iz načrta: <b>${plan}</b>` : '';
    sum.innerHTML = `Skupaj meritev: <b>${state.measurements.length}</b> · merjenih: <b>${meas}</b>${planPart} · ocenjenih: <b>${est}</b>`;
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
        const tag = m.confidence === 'estimated' ? ' (≈)' : isPlanConfidence(m.confidence) ? ' (načrt)' : '';
        return `<option value="${m.id}">${esc(m.name)} = ${round(mm)} mm${tag}</option>`;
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
        else if (isPlanConfidence(m.confidence)) toast('Pozor: ta mera je iz PDF-načrta – pred razrezom jo preverite na objektu!');
      }
    };
  }
}

function applyPolygonToDeck(pts) {
  const polyStr = pts.map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join('\n');
  state.generators.deck = state.generators.deck || {};
  state.generators.deck.shape = 'poly';
  state.generators.deck.poly = pts.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  commit();
  document.querySelector('.tab-btn[data-tab="gen"]')?.click();
  document.querySelector('.gsub[data-g="deck"]')?.click();
  const sh = document.getElementById('d-shape');
  if (sh) { sh.value = 'poly'; sh.dispatchEvent(new Event('change', { bubbles: true })); }
  const ta = document.getElementById('d-poly');
  if (ta) { ta.value = polyStr; ta.dispatchEvent(new Event('input', { bubbles: true })); }
  toast(`Poligon (${pts.length} oglišč) prenesen v WPC teraso brez pretipkavanja`);
}

// WCAG 3.3.7 (Redundant Entry): neposredni enoklikni prenos izmerjene vrednosti
// iz zavihka Meritve v aktivni generator brez ročnega pretipkavanja.
export function applyMeasurementToGenerator(mm, opts = {}) {
  const val = Math.round(+mm || 0);
  if (val <= 0) return false;
  const activeKind = opts.kind || (typeof document !== 'undefined' && document.querySelector('.gsub.active')?.dataset?.g) || 'wpcfence';
  const mType = opts.type || 'dolzina';
  const nameLc = String(opts.name || '').toLowerCase();
  const isHeight = mType === 'visina' || /vi[sš]in/.test(nameLc);
  const isWidth = mType === 'sirina' || /[sš]irin|globin/.test(nameLc);

  state.generators[activeKind] = state.generators[activeKind] || {};
  let fieldId = null;

  if (activeKind === 'wpcfence') {
    if (isHeight) {
      state.generators.wpcfence.height = val;
      fieldId = 'wf-h';
    } else {
      const segs = Array.isArray(opts.segments) && opts.segments.length
        ? opts.segments
        : [{ length: val, angle: 0, slope: 0 }];
      state.generators.wpcfence.segments = segs;
      if (typeof document !== 'undefined') {
        const wrap = document.getElementById('wf-segments');
        const addBtn = document.getElementById('wf-add-seg');
        while (addBtn && wrap && wrap.querySelectorAll('.seg-row').length < segs.length) addBtn.click();
        const firstInput = wrap?.querySelector('.seg-row [data-k="length"]');
        if (firstInput) {
          firstInput.value = String(segs[0].length);
          firstInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    }
  } else if (activeKind === 'deck') {
    if (isWidth) { state.generators.deck.width = val; fieldId = 'd-w'; }
    else { state.generators.deck.length = val; fieldId = 'd-l'; }
  } else if (activeKind === 'stairs') {
    if (isWidth) { state.generators.stairs.width = val; fieldId = 's-w'; }
    else { state.generators.stairs.totalHeight = val; fieldId = 's-h'; }
  } else if (activeKind === 'facade') {
    if (isHeight) { state.generators.facade.height = val; fieldId = 'fa-h'; }
    else { state.generators.facade.length = val; fieldId = 'fa-len'; }
  }

  commit();
  if (typeof document !== 'undefined') {
    document.querySelector('.tab-btn[data-tab="gen"]')?.click();
    document.querySelector(`.gsub[data-g="${activeKind}"]`)?.click();
    if (fieldId) {
      const inp = document.getElementById(fieldId);
      if (inp) {
        inp.value = String(val);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    toast(`Meritev (${val} mm) prenesena v modul ${activeKind} brez pretipkavanja`);
  }
  return true;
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
    b.setAttribute('aria-label', action.label);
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
