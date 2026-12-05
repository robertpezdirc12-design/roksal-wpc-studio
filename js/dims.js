// Kote in oznake: vrednosti so vezane na geometrijo (parametrično), izris v canvas in SVG.
import { dist, ang, norm, perp, add, mul, sub, mid, rot, arcFrom3, round, DEG, clamp } from './geometry.js';
import { state, resolveAnchor, moveAnchor, findEntity, fmtMshort, unitLabel, pushUndo, commit, entityLength } from './state.js';

const ARROW = 90; // velikost puščice v mm (svet)

export function dimValue(dim, view) {
  const R = (i) => resolveAnchor(dim.refs[i], view && view.id);
  switch (dim.type) {
    case 'h': { const a = R(0), b = R(1); return a && b ? Math.abs(b.x - a.x) : 0; }
    case 'v': { const a = R(0), b = R(1); return a && b ? Math.abs(b.y - a.y) : 0; }
    case 'aligned': { const a = R(0), b = R(1); return a && b ? dist(a, b) : 0; }
    case 'angle': {
      const p1 = R(0), v = R(1), p2 = R(2);
      if (!p1 || !v || !p2) return 0;
      const a1 = ang(v, p1), a2 = ang(v, p2);
      let d = (a2 - a1) * 180 / Math.PI;
      while (d < 0) d += 360;
      while (d >= 360) d -= 360;
      return d > 180 ? 360 - d : d;
    }
    case 'radius': case 'diameter': {
      const e = findEntity(dim.refs[0].e);
      if (!e) return 0;
      if (e.type === 'circle') return dim.type === 'radius' ? e.r : e.r * 2;
      const g = e.type === 'arc' ? arcFrom3(e.pts[0], e.pts[1], e.pts[2]) : null;
      return g ? (dim.type === 'radius' ? g.r : g.r * 2) : 0;
    }
    case 'elev': return dim.value ?? 0;
    case 'chain': {
      let s = 0;
      for (let i = 0; i < dim.refs.length - 1; i++) {
        const a = resolveAnchor(dim.refs[i], view && view.id), b = resolveAnchor(dim.refs[i + 1], view && view.id);
        if (a && b) s += dist(a, b);
      }
      return s;
    }
    default: return dim.value ?? 0;
  }
}

export function dimText(dim, view) {
  if (dim.text != null) {
    const t0 = String(dim.text).replace('.', ',');
    return dim.tol ? t0 + tolSuffix() : t0;
  }
  const v = dimValue(dim, view);
  switch (dim.type) {
    case 'angle': return round(v, 1).toFixed(1).replace('.', ',') + '°';
    case 'radius': return 'R ' + fmtMshort(v);
    case 'diameter': return 'Ø ' + fmtMshort(v);
    case 'elev': return (dim.label ? dim.label + ' ' : '') + (v >= 0 ? '+' : '−') + fmtMshort(Math.abs(v));
    case 'section': return (dim.name || 'A') + '–' + (dim.name || 'A');
    case 'detail': return 'Detajl ' + (dim.name || '1');
    default: return dim.tol ? fmtMshort(v) + tolSuffix() : fmtMshort(v);
  }
}

// splošna toleranca iz naslovne tabele (ISO 129: vsaka kota ima toleranco;
// splošna je navedena v naslovni tabeli, ključne mere jo nosijo tudi samostojno)
function tolSuffix() {
  try {
    const t = (typeof state !== 'undefined' && state.project && state.project.toleranceMM) || 1;
    return ' ±' + String(t).replace('.', ',');
  } catch (e) { return ' ±1'; }
}

// Zapiranje verige: zaokrožene vrednosti se morajo sešteti v točno skupno koto
// (npr. 5200/3 -> 1733 + 1733 + 1734, ne 1733 × 3 = 5199).
export function roundChain(values) {
  const total = Math.round(values.reduce((s, v) => s + v, 0));
  const floors = values.map(v => Math.max(0, Math.floor(v)));
  const res = floors.slice();
  let rest = total - floors.reduce((s, v) => s + v, 0);
  const order = values.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => (b.f - a.f) || (b.i - a.i));
  for (const { i } of order) {
    if (rest <= 0) break;
    res[i] += 1;
    rest--;
  }
  return res;
}

// ---- Izris: primitivi (skupni za canvas in SVG) ----
// kind: line | arc | poly | text | dot
export function dimPrimitives(dim, ctx) {
  const view = ctx.view;
  const R = (i) => resolveAnchor(dim.refs[i], view && view.id);
  const out = [];
  const col = ctx.color || '#e11d48';
  const th = ctx.textH || 120; // višina besedila v mm sveta
  const w = ctx.width || 1.1;
  const mkText = (p, text, rotA = 0, anchor = 'middle') => out.push({ kind: 'text', p, text, size: th, rot: rotA, color: col, anchor, bold: false });

  const arrowAt = (p, dir, size = ARROW) => {
    const d = norm(dir);
    const n = perp(d);
    const tip = p;
    const b1 = add(add(p, mul(d, size)), mul(n, size * 0.16));
    const b2 = add(add(p, mul(d, size)), mul(n, -size * 0.16));
    out.push({ kind: 'poly', pts: [tip, b1, b2], fill: col });
  };

  if (dim.type === 'h' || dim.type === 'v' || dim.type === 'aligned' || dim.type === 'chain') {
    const pairs = dim.type === 'chain'
      ? dim.refs.slice(0, -1).map((_, i) => [i, i + 1])
      : [[0, 1]];
    // veriga: prikazane vrednosti se seštejejo v natanko skupno koto
    let chainTexts = null;
    if (dim.type === 'chain' && dim.refs.length > 2) {
      const raws = pairs.map(([i, j]) => { const a = R(i), b = R(j); return a && b ? dist(a, b) : 0; });
      chainTexts = roundChain(raws).map(v => String(v).replace('.', ','));
    }
    for (const [pairIdx, [i, j]] of pairs.entries()) {
      const a = R(i), b = R(j);
      if (!a || !b) continue;
      let dir, meas;
      if (dim.type === 'h') { dir = { x: Math.sign(b.x - a.x) || 1, y: 0 }; meas = { x: b.x, y: a.y }; }
      else if (dim.type === 'v') { dir = { x: 0, y: Math.sign(b.y - a.y) || 1 }; meas = { x: a.x, y: b.y }; }
      else { dir = norm(sub(b, a)); meas = b; }
      const n = perp(dir);
      const off = (dim.off ?? 400) * (dim.side ?? 1);
      const a2 = add(a, mul(n, off));
      const b2 = add(meas, mul(n, off));
      // velikost puščice: sorazmerna višini zapisa (ISO ~1,3×), zmanjšana le, ko se ne izide
      const span = dist(a, meas);
      const A = Math.min(ARROW, th * 1.3, Math.max(span * 0.9, th * 0.5));
      // podaljški
      out.push({ kind: 'line', a: add(a, mul(n, off * 0.25)), b: add(a2, mul(n, th * 0.9)), color: col, w: w * 0.8 });
      out.push({ kind: 'line', a: add(meas, mul(n, off * 0.25)), b: add(b2, mul(n, th * 0.9)), color: col, w: w * 0.8 });
      // dimenzionska črta
      out.push({ kind: 'line', a: a2, b: b2, color: col, w });
      // ISO 129-1: puščice znotraj, ko je prostor; pri ozkih kotah zunaj; pri zelo ozkih poševne zareze
      if (span >= A * 2.2) {
        arrowAt(a2, dir, A);
        arrowAt(b2, mul(dir, -1), A);
      } else if (span >= A * 0.9) {
        arrowAt(a2, mul(dir, -1), A);
        arrowAt(b2, dir, A);
      } else {
        const t = mul(add(dir, n), th * 0.3);
        out.push({ kind: 'line', a: sub(a2, t), b: add(a2, t), color: col, w: w * 1.6 });
        out.push({ kind: 'line', a: sub(b2, t), b: add(b2, t), color: col, w: w * 1.6 });
      }
      const m = mid(a2, b2);
      const rotA = dim.type === 'aligned' ? Math.atan2(dir.y, dir.x) : 0;
      const txt = chainTexts ? chainTexts[pairIdx] : dimText(dim, view);
      mkText(add(m, mul(n, th * 1.05)), txt, rotA);
    }
    if (dim.type === 'chain' && dim.refs.length > 2 && dim.showTotal !== false) {
      const a = R(0), b = R(dim.refs.length - 1);
      if (a && b) {
        const dir = { x: Math.sign(b.x - a.x) || 1, y: 0 };
        const n = { x: 0, y: 1 };
        const off = (dim.off ?? 400) * (dim.side ?? 1) + (dim.totalOffset ?? 900) * (dim.side ?? 1);
        const a2 = { x: a.x, y: a.y + off }, b2 = { x: b.x, y: b.y + off };
        out.push({ kind: 'line', a: a2, b: b2, color: col, w });
        const At = Math.min(ARROW, Math.max(18, dist(a2, b2) * 0.16));
        arrowAt(a2, { x: -1, y: 0 }, At); arrowAt(b2, { x: 1, y: 0 }, At);
        mkText({ x: (a2.x + b2.x) / 2, y: a2.y + th * 0.75 }, dimText(dim, view));
      }
    }
  } else if (dim.type === 'angle') {
    const p1 = R(0), v = R(1), p2 = R(2);
    if (p1 && v && p2) {
      const r = dim.off ?? 600;
      const a1 = ang(v, p1), a2 = ang(v, p2);
      let sweep = a2 - a1;
      while (sweep <= -Math.PI) sweep += Math.PI * 2;
      while (sweep > Math.PI) sweep -= Math.PI * 2;
      const start = a1, end = a1 + sweep;
      const q1 = add(v, mul({ x: Math.cos(start), y: Math.sin(start) }, r));
      const q2 = add(v, mul({ x: Math.cos(end), y: Math.sin(end) }, r));
      out.push({ kind: 'arc', c: v, r, a0: start, a1: end, ccw: sweep > 0, color: col, w });
      out.push({ kind: 'line', a: v, b: add(v, mul({ x: Math.cos(start), y: Math.sin(start) }, r * 1.12)), color: col, w: w * 0.8 });
      out.push({ kind: 'line', a: v, b: add(v, mul({ x: Math.cos(end), y: Math.sin(end) }, r * 1.12)), color: col, w: w * 0.8 });
      arrowAt(q1, { x: Math.cos(start + Math.PI / 2 * Math.sign(sweep)), y: Math.sin(start + Math.PI / 2 * Math.sign(sweep)) });
      arrowAt(q2, { x: -Math.cos(end + Math.PI / 2 * Math.sign(sweep)), y: -Math.sin(end + Math.PI / 2 * Math.sign(sweep)) });
      const bis = (start + end) / 2;
      mkText(add(v, mul({ x: Math.cos(bis), y: Math.sin(bis) }, r * 1.35)), dimText(dim, view));
    }
  } else if (dim.type === 'radius' || dim.type === 'diameter') {
    const e = findEntity(dim.refs[0].e);
    if (e) {
      let c, r;
      if (e.type === 'circle') { c = e.pts[0]; r = e.r; }
      else {
        const g = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
        if (g) { c = g.c; r = g.r; }
      }
      if (c && r) {
        const aA = dim.dir ?? -Math.PI / 4;
        const edge = add(c, mul({ x: Math.cos(aA), y: Math.sin(aA) }, dim.type === 'diameter' ? -r : r));
        const outP = add(c, mul({ x: Math.cos(aA), y: Math.sin(aA) }, r * 1.25));
        out.push({ kind: 'line', a: edge, b: outP, color: col, w });
        if (dim.type === 'diameter') {
          const edge2 = add(c, mul({ x: Math.cos(aA), y: Math.sin(aA) }, r));
          out.push({ kind: 'line', a: edge2, b: add(c, mul({ x: Math.cos(aA), y: Math.sin(aA) }, -r * 1.12)), color: col, w });
        }
        out.push({ kind: 'dot', p: c, color: col });
        mkText(add(outP, mul({ x: Math.cos(aA), y: Math.sin(aA) }, th * 0.6)), dimText(dim, view), 0, 'start');
      }
    }
  } else if (dim.type === 'elev') {
    const p = R(0);
    if (p) {
      const s = th * 1.1;
      out.push({ kind: 'poly', pts: [{ x: p.x, y: p.y }, { x: p.x - s * 0.45, y: p.y + s * 0.8 }, { x: p.x + s * 0.45, y: p.y + s * 0.8 }], fill: col });
      out.push({ kind: 'line', a: { x: p.x - s * 1.6, y: p.y }, b: { x: p.x + s * 1.6, y: p.y }, color: col, w });
      mkText({ x: p.x + s * 1.8, y: p.y - s * 0.15 }, dimText(dim, view), 0, 'start');
    }
  } else if (dim.type === 'label') {
    const p = R(0), lp = dim.labelPt || (p ? add(p, { x: 500, y: 500 }) : null);
    if (p && lp) {
      out.push({ kind: 'line', a: p, b: lp, color: col, w: w * 0.8 });
      out.push({ kind: 'line', a: lp, b: add(lp, { x: th * 2.2, y: 0 }), color: col, w: w * 0.8 });
      out.push({ kind: 'dot', p, color: col });
      mkText(add(lp, { x: th * 0.4, y: th * 0.55 }), dim.text || 'oznaka', 0, 'start');
    }
  } else if (dim.type === 'section') {
    const a = R(0), b = R(1);
    if (a && b) {
      const d = norm(sub(b, a));
      const n = perp(d);
      const L = dist(a, b);
      out.push({ kind: 'line', a, b, color: col, w: w * 1.6 });
      for (const [p, sgn] of [[a, -1], [b, 1]]) {
        out.push({ kind: 'line', a: add(p, mul(d, sgn * -120)), b: add(p, mul(d, sgn * (L * 0.06 + 120))), color: col, w: w * 1.2 });
        const c = add(p, mul(d, sgn * (L * 0.08 + 250)));
        out.push({ kind: 'arc', c, r: th * 1.15, a0: 0, a1: Math.PI * 2, ccw: true, color: col, w });
        mkText(c, dim.name || 'A');
      }
    }
  } else if (dim.type === 'detail') {
    const c = R(0);
    if (c) {
      const r = dim.off ?? 400;
      out.push({ kind: 'arc', c, r, a0: 0, a1: Math.PI * 2, ccw: true, color: col, w: w * 1.2 });
      mkText({ x: c.x, y: c.y - r - th * 0.6 }, dim.name || '1');
    }
  }
  return out;
}

// ---- Izračun vrednosti kota (uporabnik jo spremeni -> geometrija se prilagodi) ----
export function applyDimEdit(dim, newValue, view) {
  const R = (i) => resolveAnchor(dim.refs[i], view && view.id);
  if (dim.type === 'radius' || dim.type === 'diameter') {
    const e = findEntity(dim.refs[0].e);
    if (!e) return false;
    pushUndo();
    const nr = dim.type === 'radius' ? newValue : newValue / 2;
    if (e.type === 'circle') e.r = nr;
    else if (e.type === 'arc') {
      const g = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
      if (!g) return false;
      const s = nr / (g.r || 1);
      e.pts = e.pts.map(p => ({ x: g.c.x + (p.x - g.c.x) * s, y: g.c.y + (p.y - g.c.y) * s }));
    }
    commit();
    return true;
  }
  if (dim.type === 'elev') {
    pushUndo();
    dim.value = newValue;
    commit();
    return true;
  }
  if (dim.type === 'angle') {
    const p1 = R(0), v = R(1), p2 = R(2);
    if (!p1 || !v || !p2) return false;
    const cur = dimValue(dim, view);
    pushUndo();
    const delta = (newValue - cur) * DEG * (dim.side ?? 1);
    const np2 = rot(p2, v, delta);
    moveAnchor(dim.refs[2], np2, view && view.id);
    commit();
    return true;
  }
  // linearne kote: premakni drugo sidro v smeri kote
  const a = R(0), b = R(1);
  if (!a || !b) return false;
  pushUndo();
  if (dim.type === 'h') {
    const sign = Math.sign(b.x - a.x) || 1;
    moveAnchor(dim.refs[1], { x: a.x + sign * newValue, y: b.y }, view && view.id);
  } else if (dim.type === 'v') {
    const sign = Math.sign(b.y - a.y) || 1;
    moveAnchor(dim.refs[1], { x: b.x, y: a.y + sign * newValue }, view && view.id);
  } else {
    const dir = norm(sub(b, a));
    moveAnchor(dim.refs[1], add(a, mul(dir, newValue)), view && view.id);
  }
  commit();
  return true;
}

// ---- Samodejno razporejanje: izbira oddaljenosti, da se kote ne prekrivajo ----
export function chooseTier(view, a, b, base = 400, gap = 320) {
  const segs = [];
  for (const d of view.dims) {
    const R = (i) => resolveAnchor(d.refs[i], view.id);
    const p1 = R(0), p2 = R(1);
    if (p1 && p2 && (d.type === 'h' || d.type === 'v' || d.type === 'aligned' || d.type === 'chain')) {
      segs.push({ a: p1, b: p2, off: d.off ?? 400, side: d.side ?? 1, type: d.type });
    }
  }
  const dir = norm(sub(b, a));
  const n = perp(dir);
  let tier = 0;
  const overlaps = (off) => {
    const a2 = add(a, mul(n, off)), b2 = add(b, mul(n, off));
    for (const s of segs) {
      const sDir = norm(sub(s.b, s.a));
      const sN = perp(sDir);
      const sa = add(s.a, mul(sN, s.off * s.side)), sb = add(s.b, mul(sN, s.off * s.side));
      if (segNear(segDist2(a2, b2, sa, sb))) return true;
    }
    return false;
  };
  while (tier < 24 && overlaps((tier + 1) * base)) tier++;
  return (tier + 1) * base;
}
function segDist2(a1, b1, a2, b2) {
  // hitra ocena: če se projekcije na premico prvega odseka prekrivajo in sta odseka blizu
  const minD = Math.min(
    ptSeg(a1, a2, b2), ptSeg(b1, a2, b2), ptSeg(a2, a1, b1), ptSeg(b2, a1, b1)
  );
  return minD;
}
function ptSeg(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y;
  const den = abx * abx + aby * aby || 1;
  const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / den, 0, 1);
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}
function segNear(d) { return d < 260; }

// ---- Tovvarne dimenzij ----
export function makeLinear(type, refA, refB, opts = {}) {
  return {
    type, refs: [refA, refB], off: opts.off ?? 400, side: opts.side ?? 1,
    layer: 'l-kote', text: opts.text ?? null,
  };
}
export function refFromEntity(ent, pointIndex, view) {
  return { e: ent.id, i: pointIndex, v: (view && view.id) || undefined };
}
export function refFromPoint(p) { return { p: { x: p.x, y: p.y } }; }
