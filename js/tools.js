// Orodja za risanje/urejanje, kote, ukazna vrstica in tipkovne bližnjice.
import {
  dist, add, sub, mul, norm, perp, rot, ang, parseLen, parseCoord, DEG, mid, clamp, round,
} from './geometry.js';
import {
  state, activeView, addEntity, addEntities, addDim, removeEntities, removeDims, findEntity,
  pushUndo, commit, layerLocked, entityLength, fmtM, bus,
} from './state.js';
import {
  setToolHandlers, getSnap, requestRender, getSelection, setSelection, clearSelection,
  pickEntityAt, screenToWorld, worldToScreen, fitView, getSnapSettings, cam,
} from './editor.js';
import { makeLinear, refFromEntity, refFromPoint, chooseTier, applyDimEdit, dimValue } from './dims.js';

let currentTool = 'select';
let pts = [];            // zbrane točke aktivnega orodja
let cursorWorld = { x: 0, y: 0 };
let lastSnap = null;
let hint = '';
let polyEntity = null;   // za tekočo polilinijo
let chainMode = false;

const hints = {
  select: 'Izberite element (klik), več elementov (Shift+klik), območje (vlečenje). Dvoklik na koto = sprememba vrednosti.',
  line: 'Črta: klikajte točke. Vnesite dolžino (npr. 4500) ali koordinato (@1000,0). Enter = konec, Esc = prekliči.',
  poly: 'Polilinija: klikajte točke. Vnesite dolžino/kot. Enter = konec, Esc = prekliči.',
  rect: 'Pravokotnik: dve točki (diagonala).',
  polygon: 'Poligon: središče, nato točka oglišča.',
  circle: 'Krog: središče, nato točka na obodu (ali vnesite radij).',
  arc: 'Lok: tri točke (začetek, vmesna, konec).',
  fillet: 'Zaobljen rob: izberite dve črti, nato vnesite radij.',
  cut: 'Izrez: pravokotno območje izreza (dve točki) na izbranem elementu.',
  divide: 'Razdelitev: izberite črto/polilinijo, nato vnesite število delov.',
  offset: 'Vzporednica: izberite element, nato stran in oddaljenost.',
  move: 'Premik: izberite elemente, osnovna točka, ciljna točka.',
  copy: 'Kopiranje: osnovna točka, ciljna točka.',
  rotate: 'Vrtenje: osnovna točka, referenčna točka, nato kot (stopinje).',
  mirror: 'Zrcaljenje: dve točki simetrijske osi.',
  'dim-h': 'Vodoravna kota: dve točki, nato stran kote.',
  'dim-v': 'Navpična kota: dve točki, nato stran kote.',
  'dim-aligned': 'Poševna kota: dve točki, nato stran kote.',
  'dim-angle': 'Kotna kota: tri točke (kraka in oglišče).',
  'dim-rad': 'Radij: izberite krog ali lok.',
  'dim-dia': 'Premer: izberite krog.',
  'dim-chain': 'Verižna kota: klikajte zaporedne točke, Enter = konec.',
  'dim-elev': 'Višinska kota: točka, nato vrednost v ukazni vrstici.',
  label: 'Oznaka: točka, nato besedilo v ukazni vrstici.',
  section: 'Oznaka prereza: dve točki (linija A-A).',
  detail: 'Oznaka detajla: središče, nato točka kroga.',
};

export function setTool(name) {
  currentTool = name;
  pts = [];
  polyEntity = null;
  hint = hints[name] || '';
  bus.emit('tool', { tool: name, hint });
  requestRender();
}
export function getTool() { return currentTool; }
export function getHint() { return hint; }
export function getDrawState() { return { tool: currentTool, pts: pts.slice() }; }

function anchorAt(wp) {
  // če je točka na entiteti -> sidro entitete (asociativna kota), sicer statična točka
  const tol = 16 / cam.scale;
  const view = activeView();
  for (let i = view.entities.length - 1; i >= 0; i--) {
    const e = view.entities[i];
    if (layerLocked(e.layer)) continue;
    if (e.type === 'circle') {
      if (dist(e.pts[0], wp) < tol) return { e: e.id, i: 0, v: view.id };
      continue;
    }
    for (let k = 0; k < e.pts.length; k++) {
      if (dist(e.pts[k], wp) < tol) return { e: e.id, i: k, v: view.id };
    }
    if (e.type === 'rect') {
      const a = e.pts[0], b = e.pts[1];
      const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
      for (let k = 0; k < 4; k++) if (dist(corners[k], wp) < tol) return { e: e.id, i: k, v: view.id };
    }
  }
  return refFromPoint(wp);
}

function lastPoint() { return pts.length ? pts[pts.length - 1] : null; }

function orthoAdjust(p, from) {
  if (!from) return p;
  const el = document.getElementById('ortho-toggle');
  if (!el || !el.checked) return p;
  const dx = p.x - from.x, dy = p.y - from.y;
  if (Math.abs(dx) > Math.abs(dy) * 2) return { x: p.x, y: from.y };
  if (Math.abs(dy) > Math.abs(dx) * 2) return { x: from.x, y: p.y };
  return p;
}

function addLinePoint(wp) {
  const from = lastPoint();
  const p = from ? orthoAdjust(wp, from) : wp;
  pts.push(p);
  if (currentTool === 'line' && pts.length >= 2) {
    addEntity({ type: 'line', layer: 'l-objekt', pts: [pts[pts.length - 2], p] }, null, pts.length === 2);
    pts = [p];
  } else if (currentTool === 'poly') {
    if (!polyEntity) {
      polyEntity = addEntity({ type: 'poly', layer: 'l-objekt', pts: [p], closed: false }, null, true);
    } else {
      polyEntity.pts.push(p);
      commit();
    }
    pts = polyEntity.pts.slice();
  }
}

function finishTool() {
  if (currentTool === 'poly' && polyEntity && polyEntity.pts.length < 2) {
    removeEntities([polyEntity.id]);
    polyEntity = null;
  }
  pts = [];
  polyEntity = null;
  requestRender();
}

// ---- Predogled aktivnega orodja ----
function preview() {
  const out = [];
  const col = '#2563eb';
  const tp = (p, text) => out.push({ kind: 'text', p: add(p, { x: 140, y: 140 }), text, size: 130, color: col, anchor: 'start' });
  const mark = (p) => out.push({ kind: 'dot', p, color: col });

  if (currentTool === 'line' || currentTool === 'poly') {
    if (pts.length) {
      const from = lastPoint();
      const p = orthoAdjust(cursorWorld, from);
      out.push({ kind: 'line', a: from, b: p, color: col, w: 1.4, dash: [80, 60] });
      tp(mid(from, p), fmtM(dist(from, p)));
      for (const q of pts) mark(q);
    }
  } else if (currentTool === 'rect') {
    if (pts.length === 1) {
      out.push({ kind: 'poly', pts: [pts[0], { x: cursorWorld.x, y: pts[0].y }, cursorWorld, { x: pts[0].x, y: cursorWorld.y }], closed: true, stroke: col, w: 1.4, dash: [80, 60] });
      tp(pts[0], `${fmtM(Math.abs(cursorWorld.x - pts[0].x))} × ${fmtM(Math.abs(cursorWorld.y - pts[0].y))}`);
    }
  } else if (currentTool === 'circle') {
    if (pts.length === 1) {
      out.push({ kind: 'arc', c: pts[0], r: dist(pts[0], cursorWorld), a0: 0, a1: Math.PI * 2, ccw: true, color: col, w: 1.4, dash: [80, 60] });
      tp(cursorWorld, 'R ' + fmtM(dist(pts[0], cursorWorld)));
    }
  } else if (currentTool === 'arc') {
    for (const q of pts) mark(q);
    if (pts.length === 1) out.push({ kind: 'line', a: pts[0], b: cursorWorld, color: col, dash: [80, 60] });
    if (pts.length === 2) out.push({ kind: 'line', a: pts[0], b: pts[1], color: col, dash: [80, 60] });
  } else if (currentTool === 'polygon') {
    if (pts.length === 1) {
      out.push({ kind: 'line', a: pts[0], b: cursorWorld, color: col, dash: [80, 60] });
    }
  } else if (currentTool === 'cut') {
    if (pts.length === 1) {
      out.push({ kind: 'poly', pts: [pts[0], { x: cursorWorld.x, y: pts[0].y }, cursorWorld, { x: pts[0].x, y: cursorWorld.y }], closed: true, stroke: '#9333ea', w: 1.4, dash: [60, 40] });
    }
  } else if (currentTool.startsWith('dim-') || currentTool === 'label' || currentTool === 'section' || currentTool === 'detail' || currentTool === 'dim-elev') {
    for (const q of pts) mark(q);
    if (pts.length >= 1) out.push({ kind: 'line', a: pts[pts.length - 1], b: cursorWorld, color: col, dash: [80, 60] });
    if (currentTool === 'dim-h' && pts.length === 2) {
      out.push({ kind: 'line', a: pts[0], b: { x: pts[1].x, y: pts[0].y }, color: col, dash: [40, 40] });
    }
    if (currentTool === 'dim-v' && pts.length === 2) {
      out.push({ kind: 'line', a: pts[0], b: { x: pts[0].x, y: pts[1].y }, color: col, dash: [40, 40] });
    }
    if (currentTool === 'dim-chain' && pts.length >= 1) {
      out.push({ kind: 'line', a: pts[0], b: cursorWorld, color: col, dash: [40, 40] });
    }
    if (currentTool === 'detail' && pts.length === 1) {
      out.push({ kind: 'arc', c: pts[0], r: dist(pts[0], cursorWorld), a0: 0, a1: Math.PI * 2, ccw: true, color: col, dash: [60, 40] });
    }
    if (currentTool === 'rotate' && pts.length === 2) {
      out.push({ kind: 'line', a: pts[0], b: pts[1], color: col, dash: [60, 40] });
      out.push({ kind: 'line', a: pts[0], b: cursorWorld, color: col, dash: [60, 40] });
    }
  } else if (currentTool === 'rotate' || currentTool === 'mirror' || currentTool === 'move' || currentTool === 'copy') {
    for (const q of pts) mark(q);
    if (pts.length) out.push({ kind: 'line', a: pts[pts.length - 1], b: cursorWorld, color: col, dash: [80, 60] });
  }
  return out;
}

// ---- Orodja: klik ----
function onDown(wp, info) {
  cursorWorld = wp;
  const snap = info && info.snap;
  switch (currentTool) {
    case 'line': case 'poly':
      addLinePoint(wp);
      break;
    case 'rect': {
      if (pts.length === 0) pts.push(wp);
      else {
        addEntity({ type: 'rect', layer: 'l-objekt', pts: [pts[0], wp] });
        pts = [];
      }
      break;
    }
    case 'cut': {
      if (pts.length === 0) pts.push(wp);
      else {
        addEntity({ type: 'cut', layer: 'l-izrezi', pts: [pts[0], wp] });
        pts = [];
      }
      break;
    }
    case 'circle': {
      if (pts.length === 0) pts.push(wp);
      else {
        addEntity({ type: 'circle', layer: 'l-objekt', pts: [pts[0]], r: dist(pts[0], wp) });
        pts = [];
      }
      break;
    }
    case 'arc': {
      pts.push(wp);
      if (pts.length === 3) {
        addEntity({ type: 'arc', layer: 'l-objekt', pts: [pts[0], pts[1], pts[2]] });
        pts = [];
      }
      break;
    }
    case 'polygon': {
      if (pts.length === 0) pts.push(wp);
      else {
        const c = pts[0];
        const r = dist(c, wp);
        const n = clamp(parseInt(prompt('Število oglišč poligona:', '6') || '6', 10), 3, 64);
        const start = ang(c, wp);
        const poly = [];
        for (let i = 0; i < n; i++) {
          const a = start + i * Math.PI * 2 / n;
          poly.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r });
        }
        addEntity({ type: 'poly', layer: 'l-objekt', pts: poly, closed: true });
        pts = [];
      }
      break;
    }
    case 'divide': {
      const e = pickEntityAt(wp);
      if (!e) { hint = 'Element ni najden – poskusite znova.'; break; }
      const n = clamp(parseInt(prompt('Število enakih delov:', '4') || '4', 10), 2, 200);
      const marks = [];
      const pl = entityLength(e);
      if (e.type === 'line') {
        for (let i = 1; i < n; i++) {
          const t = i / n;
          marks.push({ type: 'point', layer: 'l-konstr', pts: [{ x: e.pts[0].x + (e.pts[1].x - e.pts[0].x) * t, y: e.pts[0].y + (e.pts[1].y - e.pts[0].y) * t }], name: `1/${n}` });
        }
      } else if (e.type === 'poly' || e.type === 'rect') {
        const ptsArr = e.type === 'rect'
          ? [e.pts[0], { x: e.pts[1].x, y: e.pts[0].y }, e.pts[1], { x: e.pts[0].x, y: e.pts[1].y }]
          : e.pts;
        let acc = 0, target = pl / n, k = 1;
        for (let i = 0; i < ptsArr.length - 1; i++) {
          const seg = dist(ptsArr[i], ptsArr[i + 1]);
          while (acc + seg >= target - 1e-6 && k < n) {
            const t = (target - acc) / seg;
            marks.push({ type: 'point', layer: 'l-konstr', pts: [{ x: ptsArr[i].x + (ptsArr[i + 1].x - ptsArr[i].x) * t, y: ptsArr[i].y + (ptsArr[i + 1].y - ptsArr[i].y) * t }], name: `1/${n}` });
            k++; target = (pl / n) * k;
          }
          acc += seg;
        }
      }
      addEntities(marks);
      setTool('select');
      break;
    }
    case 'offset': {
      const e = pickEntityAt(wp);
      if (!e || e.type !== 'line') { hint = 'Izberite črto za vzporednico.'; break; }
      const d = parseLen(prompt('Oddaljenost vzporednice (mm/cm/m):', '500') || '500');
      if (d == null) break;
      const dir = norm(sub(e.pts[1], e.pts[0]));
      const n = perp(dir);
      const side = ((wp.x - e.pts[0].x) * n.x + (wp.y - e.pts[0].y) * n.y) > 0 ? 1 : -1;
      addEntity({ type: 'line', layer: e.layer, pts: [add(e.pts[0], mul(n, d * side)), add(e.pts[1], mul(n, d * side))] });
      setTool('select');
      break;
    }
    case 'fillet': {
      if (pts.length === 0) { pts.push(wp); hint = 'Izberite še drugo črto.'; }
      else {
        const tol = 20 / cam.scale;
        const view = activeView();
        const findLine = (p) => view.entities.find(e => e.type === 'line' && Math.min(dist(e.pts[0], p), dist(e.pts[1], p)) < tol);
        const l1 = findLine(pts[0]), l2 = findLine(wp);
        if (!l1 || !l2 || l1 === l2) { hint = 'Potrebni sta dve črti z najdenima krajema.'; pts = []; break; }
        const r = parseLen(prompt('Radij zaoblitve:', '300') || '300') || 300;
        // skupno presečišče -> zaoblitev na obeh straneh
        const d1 = norm(sub(l1.pts[1], l1.pts[0])), d2 = norm(sub(l2.pts[1], l2.pts[0]));
        const cross1 = perp(d1), cross2 = perp(d2);
        const toP1 = pts[0], toP2 = wp;
        const s1 = ((toP1.x - l1.pts[0].x) * cross1.x + (toP1.y - l1.pts[0].y) * cross1.y) > 0 ? 1 : -1;
        const s2 = ((toP2.x - l2.pts[0].x) * cross2.x + (toP2.y - l2.pts[0].y) * cross2.y) > 0 ? 1 : -1;
        // točki na črtah v oddaljenosti r od oglišča
        const vx1 = { x: l1.pts[0].x + d1.x * r * -s1, y: l1.pts[0].y + d1.y * r * -s1 };
        // enostavnejša varianta: tangent točki okoli presečišča
        const ip = segToLineIntersect(l1, l2);
        if (!ip) { hint = 'Črti se ne sekata.'; pts = []; break; }
        const t1 = nearestPointOnLine(l1, ip, r);
        const t2 = nearestPointOnLine(l2, ip, r);
        addEntity({ type: 'arc', layer: 'l-objekt', pts: [t1, midPointOnArc(t1, t2, ip, r), t2] });
        pts = [];
        setTool('select');
      }
      break;
    }
    case 'move': case 'copy': case 'rotate': case 'mirror': {
      pts.push(wp);
      if (currentTool === 'move' && pts.length === 2) {
        transformSelection('move', pts[0], pts[1]);
        pts = []; setTool('select');
      } else if (currentTool === 'copy' && pts.length === 2) {
        transformSelection('copy', pts[0], pts[1]);
        pts = []; setTool('select');
      } else if (currentTool === 'rotate') {
        if (pts.length === 3) {
          const a1 = ang(pts[0], pts[1]), a2 = ang(pts[0], pts[2]);
          transformSelection('rotate', pts[0], null, a2 - a1);
          pts = []; setTool('select');
        }
      } else if (currentTool === 'mirror' && pts.length === 2) {
        transformSelection('mirror', pts[0], pts[1]);
        pts = []; setTool('select');
      }
      break;
    }
    // ---- kote ----
    case 'dim-h': case 'dim-v': case 'dim-aligned': {
      pts.push(wp);
      if (pts.length === 2) {
        const refA = anchorAt(pts[0]), refB = anchorAt(pts[1]);
        const a = pts[0], b = pts[1];
        const base = currentTool === 'dim-v' ? { x: 0, y: 1 } : { x: 1, y: 0 };
        const side = ((cursorWorld.x - a.x) * base.x + (cursorWorld.y - a.y) * base.y) >= 0 ? 1 : -1;
        const off = chooseTier(activeView(), a, b);
        addDim(makeLinear(currentTool === 'dim-aligned' ? 'aligned' : currentTool.slice(4), refA, refB, { off, side }));
        pts = [];
      }
      break;
    }
    case 'dim-chain': {
      pts.push(wp);
      break;
    }
    case 'dim-angle': {
      pts.push(wp);
      if (pts.length === 3) {
        // vrstni red: krak1, oglišče, krak2 -> uporabnik klikne v tem vrstnem redu
        addDim({ type: 'angle', refs: [anchorAt(pts[0]), anchorAt(pts[1]), anchorAt(pts[2])], off: 600, layer: 'l-kote' });
        pts = [];
      }
      break;
    }
    case 'dim-rad': case 'dim-dia': {
      const e = pickEntityAt(wp);
      if (!e || (e.type !== 'circle' && e.type !== 'arc')) { hint = 'Izberite krog ali lok.'; break; }
      addDim({ type: currentTool === 'dim-rad' ? 'radius' : 'diameter', refs: [{ e: e.id, i: 0, v: activeView().id }], dir: ang(e.pts[0], wp), layer: 'l-kote' });
      break;
    }
    case 'dim-elev': {
      const ref = anchorAt(wp);
      const val = parseLen(prompt('Višinska kota (vrednost, npr. 0 ali 150 ali -80):', '0') || '0');
      if (val == null) break;
      const label = prompt('Oznaka (npr. HH, CH, +0.000 – pustite prazno):', '') || '';
      addDim({ type: 'elev', refs: [ref], value: val, label, layer: 'l-kote' });
      break;
    }
    case 'label': {
      const ref = anchorAt(wp);
      const text = prompt('Besedilo oznake (material, vijak, detajl ...):', 'WPC deska 21×140') || 'oznaka';
      addDim({ type: 'label', refs: [ref], labelPt: add(wp, { x: 700, y: 500 }), text, layer: 'l-oznake' });
      break;
    }
    case 'section': {
      pts.push(wp);
      if (pts.length === 2) {
        const name = prompt('Oznaka prereza (eno črko):', 'A') || 'A';
        addDim({ type: 'section', refs: [anchorAt(pts[0]), anchorAt(pts[1])], name, layer: 'l-oznake' });
        pts = [];
      }
      break;
    }
    case 'detail': {
      if (pts.length === 0) pts.push(wp);
      else {
        const name = prompt('Številka detajla:', '1') || '1';
        addDim({ type: 'detail', refs: [{ p: { x: pts[0].x, y: pts[0].y } }], off: dist(pts[0], wp), name, layer: 'l-oznake' });
        pts = [];
      }
      break;
    }
    default:
      break;
  }
  hint = hints[currentTool] || hint;
  bus.emit('tool', { tool: currentTool, hint });
}

function segToLineIntersect(l1, l2) {
  const d1 = sub(l1.pts[1], l1.pts[0]), d2 = sub(l2.pts[1], l2.pts[0]);
  const den = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((l2.pts[0].x - l1.pts[0].x) * d2.y - (l2.pts[0].y - l1.pts[0].y) * d2.x) / den;
  return add(l1.pts[0], mul(d1, t));
}
function nearestPointOnLine(l, ip, r) {
  const d = norm(sub(l.pts[1], l.pts[0]));
  const cands = [add(ip, mul(d, r)), add(ip, mul(d, -r))];
  // izberi točko, ki leži na odseku črte
  const onSeg = (p) => {
    const t = ((p.x - l.pts[0].x) * d.x + (p.y - l.pts[0].y) * d.y) / (dist(l.pts[0], l.pts[1]) || 1);
    return t >= 0 && t <= 1;
  };
  return onSeg(cands[0]) ? cands[0] : cands[1];
}
function midPointOnArc(t1, t2, ip, r) {
  const m = mid(t1, t2);
  const dir = norm(sub(m, ip));
  return add(ip, mul(dir, r));
}

// Transformacije izbire
export function transformSelection(mode, base, target, angleRad = 0) {
  const ids = getSelection();
  if (!ids.length) { hint = 'Najprej izberite elemente.'; return; }
  pushUndo();
  for (const id of ids) {
    const e = findEntity(id);
    if (!e) continue;
    if (mode === 'move') {
      const d = sub(target, base);
      e.pts = e.pts.map(p => add(p, d));
    } else if (mode === 'copy') {
      const d = sub(target, base);
      const ne = JSON.parse(JSON.stringify(e));
      ne.id = null;
      ne.pts = ne.pts.map(p => add(p, d));
      addEntity(ne, null, false);
    } else if (mode === 'rotate') {
      e.pts = e.pts.map(p => rot(p, base, angleRad));
    } else if (mode === 'mirror') {
      const dir = norm(sub(target, base));
      e.pts = e.pts.map(p => mirrorPoint(p, base, dir));
    }
  }
  commit();
}
function mirrorPoint(p, base, dir) {
  const v = sub(p, base);
  const t = v.x * dir.x + v.y * dir.y;
  const proj = mul(dir, t);
  return add(base, sub(mul(proj, 2), v));
}

// ---- Ukazna vrstica ----
export function handleCommand(text) {
  const s = (text || '').trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  const toolMap = {
    line: 'line', crta: 'line', poly: 'poly', polilinija: 'poly', rect: 'rect', pravokotnik: 'rect',
    circle: 'circle', krog: 'circle', arc: 'arc', lok: 'arc', polygon: 'polygon', poligon: 'polygon',
    kota: 'dim-h', dim: 'dim-h', kot: 'dim-angle', radius: 'dim-rad', premer: 'dim-dia',
    move: 'move', copy: 'copy', rotate: 'rotate', mirror: 'mirror', divide: 'divide', offset: 'offset',
    elev: 'dim-elev', label: 'label', sekcija: 'section', detajl: 'detail', fillet: 'fillet', izrez: 'cut',
  };
  if (toolMap[lower]) { setTool(toolMap[lower]); return true; }
  if (lower === 'undo') { bus.emit('cmd-undo'); return true; }
  if (lower === 'redo') { bus.emit('cmd-redo'); return true; }
  if (lower === 'fit') { fitView(); return true; }
  // številčni vnos
  const lp = lastPoint();
  const abs = parseCoord(s, lp);
  if (abs && (s.includes(',') || s.includes(';') || s.includes(' ') || s.includes('@') || s.includes('<'))) {
    onDown(abs, {});
    requestRender();
    return true;
  }
  const d = parseLen(s);
  if (d != null && lp) {
    let dir = norm(sub(cursorWorld, lp));
    const ortho = document.getElementById('ortho-toggle')?.checked;
    if (ortho) {
      if (Math.abs(cursorWorld.x - lp.x) > Math.abs(cursorWorld.y - lp.y)) dir = { x: Math.sign(cursorWorld.x - lp.x) || 1, y: 0 };
      else dir = { x: 0, y: Math.sign(cursorWorld.y - lp.y) || 1 };
    }
    onDown(add(lp, mul(dir, d)), {});
    requestRender();
    return true;
  }
  if (d != null && currentTool === 'circle' && pts.length === 1) {
    onDown(add(pts[0], { x: d, y: 0 }), {});
    return true;
  }
  return false;
}

// ---- Tipkovnica ----
export function initTools() {
  setToolHandlers({
    isTool: () => currentTool !== 'select',
    down: (wp, info) => {
      if (currentTool === 'select') return false;
      onDown(wp, info);
      return true;
    },
    move: (wp) => { cursorWorld = wp; },
    up: () => {},
    dbl: () => {
      if (currentTool === 'line' || currentTool === 'poly') { finishTool(); return true; }
      return false;
    },
    cancel: () => {
      if (pts.length) { pts = []; polyEntity = null; }
      else setTool('select');
      requestRender();
    },
    preview,
    lastPoint,
  });

  window.addEventListener('keydown', (ev) => {
    const tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (ev.key === 'Escape') {
      if (pts.length) { pts = []; polyEntity = null; requestRender(); }
      else setTool('select');
    } else if (ev.key === 'Enter') {
      if (currentTool === 'dim-chain' && pts.length >= 2) {
        addDim({ type: 'chain', refs: pts.map(p => anchorAt(p)), off: 400, side: 1, layer: 'l-kote' });
        pts = [];
        requestRender();
      } else if (currentTool === 'line' || currentTool === 'poly') {
        finishTool();
      }
    } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
      const ids = getSelection();
      if (ids.length) {
        removeEntities(ids);
        removeDims(ids);
        clearSelection();
      }
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      bus.emit(ev.shiftKey ? 'cmd-redo' : 'cmd-undo');
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
      ev.preventDefault();
      bus.emit('cmd-redo');
    } else if (ev.key === 'F8') {
      ev.preventDefault();
      const el = document.getElementById('ortho-toggle');
      if (el) el.checked = !el.checked;
    } else if (ev.key === 'F7') {
      ev.preventDefault();
      const el = document.getElementById('grid-toggle');
      if (el) el.checked = !el.checked;
      requestRender();
    } else if (ev.key === 'F3') {
      ev.preventDefault();
      const s = getSnapSettings();
      s.grid = !s.grid;
      requestRender();
    } else {
      const map = { l: 'line', p: 'poly', r: 'rect', c: 'circle', a: 'arc', d: 'dim-h', v: 'dim-v', q: 'dim-aligned', t: 'dim-chain', g: 'dim-angle', e: 'dim-elev', o: 'label', m: 'move', x: 'copy' };
      if (!ev.ctrlKey && !ev.metaKey && map[ev.key.toLowerCase()]) setTool(map[ev.key.toLowerCase()]);
    }
  });
  setTool('select');
}
