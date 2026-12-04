// Geometrija – čiste matematične funkcije. Enote: milimetri (mm), koti v radianih.
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const V = (x, y) => ({ x, y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const len = (a) => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const norm = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
export const perp = (a) => ({ x: -a.y, y: a.x });
export const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const clone = (o) => JSON.parse(JSON.stringify(o));
export const uid = (p = 'id') => p + '-' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const round = (v, dec = 2) => { const p = Math.pow(10, dec); return Math.round(v * p) / p; };

export function rot(p, c, ang) {
  const s = Math.sin(ang), co = Math.cos(ang);
  const dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co };
}
export const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
export const normalizeAngle = (a) => { while (a < 0) a += TAU; while (a >= TAU) a -= TAU; return a; };

// Razdalja točke do odseka -> {d, t, q}
export function segDist(p, a, b) {
  const ab = sub(b, a);
  const den = dot(ab, ab);
  const t = den < 1e-12 ? 0 : clamp(dot(sub(p, a), ab) / den, 0, 1);
  const q = add(a, mul(ab, t));
  return { d: dist(p, q), t, q };
}

// Presečišče dveh odsekov (vključujoč meje) ali null
export function segIntersect(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(c, a), s) / den;
  const u = cross(sub(c, a), r) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return add(a, mul(r, t));
}

// Presečišče neskončnih premic
export function lineIntersect(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(c, a), s) / den;
  return add(a, mul(r, t));
}

// Paličasta ploščina (shoelace) – pozitivna za nasprotno smer urinega kazalca
export function polyArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    s += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return s / 2;
}
export function polyLen(pts, closed = false) {
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) s += dist(pts[i], pts[i + 1]);
  if (closed && pts.length > 2) s += dist(pts[pts.length - 1], pts[0]);
  return s;
}
export function bbox(pts) {
  if (!pts || !pts.length) return null;
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const p of pts) {
    if (p.x < minx) minx = p.x; if (p.x > maxx) maxx = p.x;
    if (p.y < miny) miny = p.y; if (p.y > maxy) maxy = p.y;
  }
  return { minx, miny, maxx, maxy, w: maxx - minx, h: maxy - miny };
}
export function bboxUnion(a, b) {
  if (!a) return b; if (!b) return a;
  return bbox([{ x: a.minx, y: a.miny }, { x: a.maxx, y: a.maxy }, { x: b.minx, y: b.miny }, { x: b.maxx, y: b.maxy }]);
}
export function bboxPad(bb, pad) {
  if (!bb) return null;
  return { minx: bb.minx - pad, miny: bb.miny - pad, maxx: bb.maxx + pad, maxy: bb.maxy + pad, w: bb.w + 2 * pad, h: bb.h + 2 * pad };
}

// Krožnica skozi 3 točke -> {c, r, a0, a1, ccw} ali null (točke so kolinearne)
export function arcFrom3(p1, pm, p2) {
  const ax = p1.x, ay = p1.y, bx = pm.x, by = pm.y, cx = p2.x, cy = p2.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return null;
  const sq = (p) => p.x * p.x + p.y * p.y;
  const ux = (sq(p1) * (by - cy) + sq(pm) * (cy - ay) + sq(p2) * (ay - by)) / d;
  const uy = (sq(p1) * (cx - bx) + sq(pm) * (ax - cx) + sq(p2) * (bx - ax)) / d;
  const c = { x: ux, y: uy };
  const r = dist(c, p1);
  const a0 = Math.atan2(p1.y - c.y, p1.x - c.x);
  const am = Math.atan2(pm.y - c.y, pm.x - c.x);
  const a1 = Math.atan2(p2.y - c.y, p2.x - c.x);
  const ccw = normalizeAngle(am - a0) < normalizeAngle(a1 - a0);
  return { c, r, a0, a1, ccw };
}

// Lepa mreža glede na povečavo (px na mm)
export function niceGrid(scale) {
  const t = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000];
  for (const v of t) if (v * scale >= 10) return v;
  return 50000;
}

// ---- Enote in zapis ----
export function toUnit(mm, unit) {
  if (unit === 'cm') return mm / 10;
  if (unit === 'm') return mm / 1000;
  return mm;
}
export function fromUnit(v, unit) {
  if (unit === 'cm') return v * 10;
  if (unit === 'm') return v * 1000;
  return v;
}
export function fmtLen(mm, unit = 'mm', dec = null) {
  const v = toUnit(mm, unit);
  let d = dec;
  if (d === null) d = unit === 'm' ? 3 : unit === 'cm' ? 1 : (Math.abs(v - Math.round(v)) < 1e-6 ? 0 : 1);
  return v.toFixed(d).replace('.', ',') + ' ' + unit;
}
export function fmtNum(v, dec = 2) { return v.toFixed(dec).replace('.', ','); }

export function parseLen(str) {
  if (str == null) return null;
  let s = String(str).trim().replace(',', '.').replace(/\s+/g, '');
  let unit = 'mm';
  const m = s.match(/(mm|cm|m)$/i);
  if (m) { unit = m[1].toLowerCase(); s = s.slice(0, -m[1].length); }
  const v = parseFloat(s);
  if (!isFinite(v)) return null;
  return fromUnit(v, unit);
}

// Vnos koordinat: "x,y" | "@dx,dy" | "d<kot" | "@d<kot" | "x y" | "x;y"
// Decimalna vejica velja znotraj števila (12,5), ločilo koordinat je vejica med števili
// ali presledek/";".
export function parseCoord(str, last) {
  if (!str) return null;
  const s = str.trim();
  const rel = s.startsWith('@');
  const body = (rel ? s.slice(1) : s).trim();
  if (body.includes('<')) {
    const [dS, aS] = body.split('<');
    const d = parseLen(dS);
    const a = parseFloat(String(aS).replace(',', '.'));
    if (d == null || !isFinite(a)) return null;
    const r = a * DEG;
    const p = { x: Math.cos(r) * d, y: Math.sin(r) * d };
    return last ? add(last, p) : p;
  }
  let xs, ys;
  if (/[;\s]/.test(body)) {
    const parts = body.split(/[;\s]+/).filter(Boolean);
    if (parts.length < 2) return null;
    [xs, ys] = parts;
  } else {
    const parts = body.split(',');
    if (parts.length === 2) [xs, ys] = parts;
    else if (parts.length === 4) { xs = parts[0] + ',' + parts[1]; ys = parts[2] + ',' + parts[3]; }
    else return null;
  }
  const x = parseLen(xs), y = parseLen(ys);
  if (x == null || y == null) return null;
  return last ? add(last, { x, y }) : { x, y };
}

// Naklon med točkama -> {pct, deg, dh, dist}
export function slopeInfo(a, b) {
  const dh = b.y - a.y;
  const dx = dist(a, b);
  const pct = dx < 1e-9 ? 0 : (dh / dx) * 100;
  const deg = Math.atan2(dh, Math.hypot(b.x - a.x, 0)) * 180 / Math.PI;
  return { pct, deg: dx < 1e-9 ? 0 : Math.atan(dh / Math.abs(b.x - a.x)) * 180 / Math.PI, dh, dist: dx };
}

// Notranji/zunanji kot v točki v (v stopinjah)
export function internalAngle(a, v, b) {
  const a1 = Math.atan2(a.y - v.y, a.x - v.x);
  const a2 = Math.atan2(b.y - v.y, b.x - v.x);
  let diff = (a2 - a1) * 180 / Math.PI;
  while (diff < 0) diff += 360;
  while (diff >= 360) diff -= 360;
  const int = diff > 180 ? 360 - diff : diff;
  return { int, ext: 180 - int, raw: diff };
}

// ---- Linearna algebra (za homografijo) ----
export function gaussianSolve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Homografija iz 4 parov točk (slika -> svet) -> 3x3 matrika
export function homographyFrom4(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = gaussianSolve(A, b);
  if (!h) return null;
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
}
export function applyH(H, p) {
  const w = H[2][0] * p.x + H[2][1] * p.y + H[2][2];
  return {
    x: (H[0][0] * p.x + H[0][1] * p.y + H[0][2]) / w,
    y: (H[1][0] * p.x + H[1][1] * p.y + H[1][2]) / w,
  };
}
// Podobnost iz 2 parov (merilo + vrtenje + premik)
export function similarityFrom2(src, dst) {
  const d1 = sub(src[1], src[0]);
  const d2 = sub(dst[1], dst[0]);
  const s = len(d2) / (len(d1) || 1);
  const rAng = Math.atan2(d2.y, d2.x) - Math.atan2(d1.y, d1.x);
  const moved = mul(rot(src[0], { x: 0, y: 0 }, rAng), s);
  return { s, ang: rAng, t: sub(dst[0], moved) };
}
export function applySim(sim, p) {
  const q = rot(p, { x: 0, y: 0 }, sim.ang);
  return { x: q.x * sim.s + sim.t.x, y: q.y * sim.s + sim.t.y };
}
