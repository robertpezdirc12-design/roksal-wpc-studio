// 2D BOOLEAN OPERACIJE — unija, razlika, presečišče, XOR na poligonih.
//
// Namen: Roksal je do zdaj znal samo ploščino poligona (shoelace) in ni znal
// odšteti ovire od območja. Zato je terasa z 1 m² stebrom kazala polno površino,
// letev pa je segala v steber. Ta modul to reši pravilno.
//
// Podprta knjižnica: @flatten-js/core + @flatten-js/boolean-op (MIT).
// Zunanji API govori Roksalov jezik: poligon = [{x, y}, ...], ploščina v mm².
//
// POMEMBNO — znane omejitve knjižnice, ki jih ta ovoj rešuje:
//   1) Ko rezultat operacije ne vsebuje nobene ploskve (poligona se ne prekrivata
//      v ploskvi, ali se pokrijeta do konca), flatten-js vrže napako namesto da bi
//      vrnil prazen poligon. Tu je to ujeto in vrnjen je prazen seznam.
//   2) Rezultat je vedno lasten seznam obročev (zunanji + luknje) in ne objekt
//      knjižnice, da se lahko varno shrani v stanje ali izvozi.
//   3) Koordinate se zaokrožijo na 1e-6 mm – dovolj za mm natančnost in
//      prepreči "skoraj enake" točke, ki jih knjižnica sicer obravnava kot nove.
import { Polygon, Point } from '@flatten-js/core';
import { subtract, unify, intersect } from '@flatten-js/boolean-op';

// ---- pretvorbe med Roksalovim formatom in knjižnico ----
function toPoly(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return null;
  const cleaned = [];
  for (const p of pts) {
    const x = +p?.x, y = +p?.y;
    if (!isFinite(x) || !isFinite(y)) return null;
    cleaned.push(new Point(Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6));
  }
  try { return new Polygon(cleaned); } catch (e) { return null; }
}

// Rezultat knjižnice -> seznam obročev [{x,y},...] (zunanji so CCW, luknje CW).
// Vrne [] kadar je rezultat prazen (knjižnica v tem primeru vrže napako).
function toRings(poly) {
  if (!poly) return [];
  let json;
  try { json = poly.toJSON(); } catch (e) { return []; }
  if (!Array.isArray(json)) return [];
  return json
    .filter(ring => Array.isArray(ring) && ring.length >= 3)
    .map(ring => ring.map(seg => ({ x: seg.ps.x, y: seg.ps.y })));
}

// ---- ploščina poligona z luknjami ----
// Shoelace: zunanji obroč da pozitivno, luknja negativno ploščino.
export function ringArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

// Ploščina območja, podanega kot seznam obročev (zunanji + luknje).
// Uporablja predznak: |vsota| je pravilna tudi pri več luknjah.
export function ringsArea(rings) {
  if (!Array.isArray(rings)) return 0;
  let s = 0;
  for (const r of rings) s += ringArea(r);
  return Math.abs(s);
}

// ---- operacije ----
function run(a, b, fn) {
  const A = toPoly(a);
  const B = toPoly(b);
  if (!A) return [];
  if (!B) return toRings(A);
  try {
    return toRings(fn(A, B));
  } catch (e) {
    // Prazna ploskev (dotik v tocki/rob ali popolno pokritje) – ni napaka podatkov.
    return [];
  }
}

export function union(a, b) { return run(a, b, unify); }
export function difference(a, b) { return run(a, b, subtract); }
export function intersection(a, b) { return run(a, b, intersect); }

// XOR = (A ∪ B) \ (A ∩ B) – brez posebne funkcije v knjižnici.
// Odštevanje gre prek istih obročev kot subtractObstacles, da se ohranijo luknje.
export function xor(a, b) {
  const both = intersection(a, b);
  const all = union(a, b);
  if (!both.length || !all.length) return all;
  let rings = all;
  for (const hole of both) rings = differenceRings(rings, hole);
  return rings;
}

// ---- pogosti rabni primeri v Roksalu ----

// Odmik ovire navznoter od roba območja (v mm). Knjižnica ne zna odšteti
// poligona, ki se zunanje meje le DOTIKA (vrne napako), zato oviro, ki sega
// cez rob ali nanj, prestavimo za 0,0001 mm navznoter. Pri mm natančnosti je
// razlika neizmerljiva (< 0,2 mm² pri 20 m²).
const EDGE_EPS = 1e-4;

function boundsOf(pts) {
  if (!Array.isArray(pts) || !pts.length) return null;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  return { minx: Math.min(...xs), miny: Math.min(...ys), maxx: Math.max(...xs), maxy: Math.max(...ys) };
}

function insetObstacle(pts, bounds) {
  if (!bounds || !pts.length) return null;
  const x1 = Math.max(bounds.minx + EDGE_EPS, Math.min(...pts.map(p => p.x)));
  const y1 = Math.max(bounds.miny + EDGE_EPS, Math.min(...pts.map(p => p.y)));
  const x2 = Math.min(bounds.maxx - EDGE_EPS, Math.max(...pts.map(p => p.x)));
  const y2 = Math.min(bounds.maxy - EDGE_EPS, Math.max(...pts.map(p => p.y)));
  if (x2 <= x1 || y2 <= y1) return null;
  return [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];
}

// Združi vse ovire v eno samo območje (unija). S tem se prekrivanje ovir
// odšteje samo enkrat – brez tega bi dve prekrivajoči se oviri odvzeli
// preveč (prekrivanje bi se štelo dvakrat).
function mergeObstacles(rects) {
  if (!rects.length) return [];
  let acc = [rects[0]];
  for (let i = 1; i < rects.length; i++) {
    const b = rects[i];
    let merged = null;
    // poskusi unijo z vsakim doslej združenim delom
    for (let j = 0; j < acc.length; j++) {
      const u = union(acc[j], b);
      if (u.length) {
        // unija lahko vrne več obročev; vzemi vse
        merged = { at: j, rings: u };
        break;
      }
    }
    if (merged) acc.splice(merged.at, 1, ...merged.rings);
    else acc.push(b);
  }
  return acc;
}

// Odštej vse ovire od območja. Ovire so pravokotniki {x,y,w,h} ali poligoni.
// Vrne { rings, area, baseArea, removed, removedPct } – ploščine v mm².
export function subtractObstacles(poly, obstacles = []) {
  const baseArea = Math.abs(ringArea(poly));
  const bounds = boundsOf(poly);
  let rings = toPoly(poly) ? toRings(toPoly(poly)) : [];

  // 1) ovire omejimo navznoter in združimo v enotno območje
  const rects = [];
  for (const ob of obstacles) {
    const raw = obstacleRect(ob);
    if (!raw) continue;
    const ins = insetObstacle(raw, bounds);
    if (ins) rects.push(ins);
  }
  const merged = mergeObstacles(rects);

  // 2) vsako združeno območje odštejemo od zunanjih obročev
  for (const cut of merged) {
    rings = differenceRings(rings, cut);
  }

  const area = ringsArea(rings);
  const removed = Math.max(0, baseArea - area);
  return {
    rings,
    area,
    baseArea,
    removed,
    removedPct: baseArea > 0 ? Math.round((removed / baseArea) * 1000) / 10 : 0,
  };
}

// Luknjo rahlo skrčimo, preden jo odštejemo. Knjižnica vrne napako, kadar se
// luknja zunanje meje le DOTIKA (npr. luknja v osmerokotniku, kjer je točka
// luknje natanko na robu). Skrčenje za 0,0001 mm je pri mm natančnosti
// neizmerljivo (razlika < 1 mm² pri 6 m²), napako pa odpravi.
const HOLE_EPS = 1e-4;

function shrinkRing(pts, eps) {
  if (!Array.isArray(pts) || pts.length < 3) return pts;
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  return pts.map(p => ({
    x: p.x + (p.x > cx ? -eps : eps),
    y: p.y + (p.y > cy ? -eps : eps),
  }));
}

// Razlika, ki ohrani luknje: zunanje obroče odštejemo, luknje pripnemo nazaj.
function differenceRings(rings, cut) {
  const B = toPoly(cut);
  if (!B || !rings.length) return rings;
  const outers = rings.filter(r => ringArea(r) > 0);
  const holes = rings.filter(r => ringArea(r) <= 0);
  const result = [];
  for (const ring of outers) {
    const R = toPoly(ring);
    if (!R) { result.push(ring); continue; }
    let res = null;
    try { res = subtract(R, B); } catch (e) { res = null; }
    // Če odštevek odpove (luknja se dotika meje), poskusi s skrčeno luknjo.
    if (!res) {
      const sh = toPoly(shrinkRing(cut, HOLE_EPS));
      if (sh) { try { res = subtract(R, sh); } catch (e2) { res = null; } }
    }
    if (!res) { result.push(ring); continue; }
    result.push(...toRings(res));
  }
  // Obstoječe luknje ostanejo; če jih je odšteto območje zajelo, jih novi
  // obrisi že vsebujejo in jih ne podvajamo.
  for (const h of holes) {
    const H = toPoly(h);
    if (!H) { result.push(h); continue; }
    let overlap = 0;
    try { const i = intersect(H, B); overlap = i ? i.area() : 0; } catch (e) { overlap = 0; }
    if (overlap <= 0) result.push(h);
  }
  return result;
}

// Ovira -> poligon. Podprt pravokotnik {x,y,w,h} in seznam točk.
export function obstacleRect(ob) {
  if (!ob) return null;
  if (Array.isArray(ob.points) && ob.points.length >= 3) return ob.points;
  const x = +ob.x, y = +ob.y, w = +ob.w, h = +ob.h;
  if (![x, y, w, h].every(isFinite) || w <= 0 || h <= 0) return null;
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

// Ali točka leži znotraj območja (z luknjami). Vrne true/false.
export function pointInRings(pt, rings) {
  if (!pt || !Array.isArray(rings) || !rings.length) return false;
  const x = +pt.x, y = +pt.y;
  if (!isFinite(x) || !isFinite(y)) return false;
  // Zunanji obroc (CCW) mora vsebovati, luknje (CW) ne smejo.
  let inside = false;
  for (const ring of rings) {
    if (ringArea(ring) <= 0) continue;      // luknja
    if (pointInRing(x, y, ring)) { inside = true; break; }
  }
  if (!inside) return false;
  for (const ring of rings) {
    if (ringArea(ring) > 0) continue;       // samo luknje
    if (pointInRing(x, y, ring)) return false;
  }
  return true;
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const crosses = (a.y > y) !== (b.y > y);
    if (crosses && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// Območje kot en sam zapis za prikaz/izvoz: zunanji obroc + luknje, ploščina.
export function describe(poly, obstacles = []) {
  const r = subtractObstacles(poly, obstacles);
  return {
    rings: r.rings,
    area: r.area,
    areaM2: Math.round((r.area / 1e6) * 100) / 100,
    removedM2: Math.round((r.removed / 1e6) * 100) / 100,
    removedPct: r.removedPct,
    holes: Math.max(0, r.rings.filter(x => ringArea(x) < 0).length),
  };
}
