// TRIANGULACIJA POLIGONOV Z LUKNJAMI (P2-1)
//
// Lastna implementacija ear-clippinga z luknjami (angl. ear clipping with holes).
// Plan P2-1 ponuja dve poti: Clipper2 ali earcut (ISC) ALI lastna implementacija.
// Odločitev: LASTNA — ni nove odvisnosti, kodo lahko temeljito testiramo.
//
// Algoritem (standardni pristop, opisan v literaturi):
//   1. Luknje poveži z zunanjim obrisom z mostovi (bridges), tako da nastane
//      en sam (nekonveksen) poligon. Za vsako luknjo: poišči njeno najbolj
//      desno točko M, nato najbolj desno vidno točko P na zunanjem obrisu in
//      ju poveži. Most se ponovi, dokler vse luknje niso pripete.
//   2. Na tako združenem poligonu izvedi klasičen ear-clipping: poišči uho
//      (konveksno oglišče, katerega trikotnik ne vsebuje drugega oglišča),
//      odreži in ponovi.
//
// Omejitve (zavestne, dokumentirane):
//   - Poligon mora biti enostaven (brez samopresekov).
//   - Luknje morajo ležati strogo znotraj zunanjega obrisa.
//   - Vhod mora biti v enotah mm, obris CCW, luknje CW (normaliziramo sami).
//   - Algoritem je O(n²) — za profile (10–50 oglišč) to ni problem.
//
// Vrne { triangles: [{a,b,c}], area, ok, reason }
// Površina trikotnikov mora biti enaka površini obrisa minus luknje.

const EPS = 1e-9;

// ---- orientacija: +1 CCW, -1 CW, 0 degenerirano ----
// Uporabljamo shoelace (enako kot polygonArea), da sta definiciji usklajeni:
// pozitivna ploscina = CCW.
export function orientation(pts) {
  const a = polygonArea(pts);
  if (Math.abs(a) < EPS) return 0;
  return a > 0 ? 1 : -1;
}

export function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    s += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return s / 2;
}

// ---- tocka STROGO znotraj trikotnika ----
// Rob NE steje kot znotraj. To je bistveno pri mostovih iz lukenj: most
// ustvari podvojeni oglisci P in M, ki lezita natanko na robu kandidatnih
// trikotnikov. Ce bi ju steli kot blokatorja, algoritem ne bi nasel nobenega
// usesca (napaka, ki je ustavila triangulacijo pri kvadratu z luknjo).
function pointInTriangle(p, a, b, c) {
  const d1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const d2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  const d3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  return d1 > EPS && d2 > EPS && d3 > EPS;
}

// ali je oglišče b konveksno glede na a-b-c (poligon CCW)
function isConvex(a, b, c) {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return cross > EPS;
}

// ---- most med luknjo in zunanjim obrisom ----
// Poišči par (luknja[i], obris[j]), ki je viden in ne seka robov.
function findBridge(outer, hole) {
  // najbolj desna tocka luknje
  let mi = 0;
  for (let i = 1; i < hole.length; i++) if (hole[i].x > hole[mi].x) mi = i;
  const M = hole[mi];

  // kandidati na zunanjem obrisu, urejeni po razdalji
  const cand = [];
  for (let j = 0; j < outer.length; j++) {
    const P = outer[j];
    if (P.x < M.x - EPS) continue;            // mora biti desno od M
    cand.push({ j, d: (P.x - M.x) ** 2 + (P.y - M.y) ** 2 });
  }
  if (!cand.length) {
    // luknja je desno od vsega obrisa — vzemimo najblizje oglisce
    for (let j = 0; j < outer.length; j++) {
      const P = outer[j];
      cand.push({ j, d: (P.x - M.x) ** 2 + (P.y - M.y) ** 2 });
    }
  }
  cand.sort((a, b) => a.d - b.d);

  for (const { j } of cand) {
    const P = outer[j];
    const nj = (j + 1) % outer.length;
    const pj = (j - 1 + outer.length) % outer.length;
    // segment M–P ne sme sekati nobenega roba obrisa ali luknje
    if (!segmentCrossesPolygon(M, P, outer, j, nj, pj)) return { mi, j };
  }
  return { mi, j: cand[0].j };
}

function segmentsIntersect(a, b, c, d) {
  const d1 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d2 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  const d3 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
  const d4 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
      ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  return false;
}

function segmentCrossesPolygon(a, b, poly, skip1, skip2, skip3) {
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    if (i === skip1 || i === skip2 || i === skip3 || j === skip1 || j === skip2 || j === skip3) continue;
    if (segmentsIntersect(a, b, poly[i], poly[j])) return true;
  }
  return false;
}

// ---- zdruzi luknje z zunanjim obrisom v en sam poligon ----
export function mergeHoles(outerIn, holesIn) {
  // normaliziraj: zunanji CCW, luknje CW
  let outer = outerIn.slice();
  if (orientation(outer) === -1) outer.reverse();
  const holes = holesIn.map(h => {
    const c = h.slice();
    if (orientation(c) === 1) c.reverse();   // luknja mora biti CW
    return c;
  });

  // vsako luknjo pripni po vrsti (najbolj desna prva)
  const pending = holes.slice().sort((A, B) => {
    const ax = Math.max(...A.map(p => p.x)), bx = Math.max(...B.map(p => p.x));
    return bx - ax;
  });

  let result = outer.slice();
  for (const hole of pending) {
    const { mi, j } = findBridge(result, hole);
    // zacni na obrisu pri j, skoci na luknjo pri mi, obhod luknje, nazaj na M, nadaljuj
    // Zaporedje mora biti: ... P, M, h1..h3, M, P, naslednje ...
    // Most gre od obrisa P do luknje M in se VRNE na isto P. Ce se ne vrnemo
    // na P, nastane rez cez poligon in ploscina se izgubi (napaka, ki je
    // dajala 6900 namesto 8400 pri kvadratu z luknjo).
    const P = result[j];
    const pre = result.slice(0, j + 1);
    const post = result.slice(j + 1);
    const hRot = hole.slice(mi).concat(hole.slice(0, mi));
    const bridged = [...pre, ...hRot, { x: hRot[0].x, y: hRot[0].y }, { x: P.x, y: P.y }, ...post];
    result = bridged;
  }
  return result;
}

// ---- ear clipping na enostavnem poligonu ----
export function earClip(polyIn) {
  const poly = polyIn.map(p => ({ x: p.x, y: p.y }));
  const n0 = poly.length;
  if (n0 < 3) return { triangles: [], area: 0, ok: false, reason: 'premalo oglišč' };

  // normaliziraj na CCW
  if (orientation(poly) === -1) poly.reverse();

  const indices = poly.map((_, i) => i);
  const triangles = [];
  let guard = 0;
  const maxGuard = n0 * n0 + 100;

  while (indices.length > 3) {
    if (++guard > maxGuard) {
      return { triangles, area: triangles.reduce((s, t) => s + triArea(t), 0), ok: false, reason: 'preveč korakov (možen samopresek)' };
    }
    let cut = false;
    for (let k = 0; k < indices.length; k++) {
      const i0 = indices[(k - 1 + indices.length) % indices.length];
      const i1 = indices[k];
      const i2 = indices[(k + 1) % indices.length];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      if (!isConvex(a, b, c)) continue;
      // nobeno drugo oglisce ne sme lezati STROGO v trikotniku;
      // podvojena oglisca mostu (ista tocka) preskocimo
      let blocked = false;
      for (const idx of indices) {
        if (idx === i0 || idx === i1 || idx === i2) continue;
        const q = poly[idx];
        if ((q.x === a.x && q.y === a.y) || (q.x === b.x && q.y === b.y) || (q.x === c.x && q.y === c.y)) continue;
        if (pointInTriangle(q, a, b, c)) { blocked = true; break; }
      }
      if (blocked) continue;
      triangles.push({ a: { ...a }, b: { ...b }, c: { ...c } });
      indices.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) {
      // ni ušesa — poligon je degeneriran ali se sam preseka
      return { triangles, area: triangles.reduce((s, t) => s + triArea(t), 0), ok: false, reason: 'ni ušesa (degeneriran poligon)' };
    }
  }
  if (indices.length === 3) {
    const a = poly[indices[0]], b = poly[indices[1]], c = poly[indices[2]];
    if (Math.abs(triArea({ a, b, c })) > EPS) triangles.push({ a: { ...a }, b: { ...b }, c: { ...c } });
  }
  const area = triangles.reduce((s, t) => s + triArea(t), 0);
  return { triangles, area, ok: true };
}

function triArea(t) {
  return ((t.b.x - t.a.x) * (t.c.y - t.a.y) - (t.b.y - t.a.y) * (t.c.x - t.a.x)) / 2;
}

// ---- glavni vstop: poligon z luknjami -> triangulacija ----
export function triangulate(outer, holes = []) {
  if (!Array.isArray(outer) || outer.length < 3) {
    return { triangles: [], area: 0, ok: false, reason: 'zunanji obris potrebuje vsaj 3 točke' };
  }
  const outerArea = Math.abs(polygonArea(outer));
  if (outerArea < EPS) return { triangles: [], area: 0, ok: false, reason: 'zunanji obris ima ničelno ploščino' };

  const holesArr = (holes || []).filter(h => Array.isArray(h) && h.length >= 3);
  const holesArea = holesArr.reduce((s, h) => s + Math.abs(polygonArea(h)), 0);
  const expected = outerArea - holesArea;

  if (!holesArr.length) {
    const r = earClip(outer);
    return { ...r, expected, error: Math.abs(r.area - expected) };
  }

  const merged = mergeHoles(outer, holesArr);
  const r = earClip(merged);
  return { ...r, expected, error: Math.abs(r.area - expected), mergedCount: merged.length };
}

// ---- prerez -> pasovi brez lukenj, odprtih na rob ----
// Roksalov rocaj ima utor, ki se DOTIKA spodnjega roba. Tak utor ni luknja,
// ampak vbocitev obrisa. Namesto posebnega algoritma prerez razdelimo na
// PRAVOKOTNE PASOVE po y; v vsakem pasu so luknje strogo znotraj, zato
// navadna triangulacija z luknjami zadostuje.
//
// Vrne [{ outer:[{x,y}], holes:[[...]] }] — seznam pasov.
// Skupna ploscina pasov = ploscina prereza.
export function sectionToBands(section) {
  const w = +section?.w, h = +section?.h;
  if (!(w > 0) || !(h > 0)) return null;
  const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2;

  // normaliziraj luknje v lokalne koordinate, obrezane na prerez
  const holes = [];
  for (const o of (section.holes || [])) {
    const ow = +o.w, oh = +o.h, ox = +o.x, oy = +o.y;
    if (!(ow > 0) || !(oh > 0)) continue;
    const hx0 = ox - w / 2, hy0 = oy - h / 2;
    const hx1 = hx0 + ow, hy1 = hy0 + oh;
    if (hx1 <= x0 + EPS || hx0 >= x1 - EPS) continue;
    if (hy1 <= y0 + EPS || hy0 >= y1 - EPS) continue;
    holes.push({
      x0: Math.max(x0, hx0), x1: Math.min(x1, hx1),
      y0: Math.max(y0, hy0), y1: Math.min(y1, hy1),
    });
  }
  if (!holes.length) {
    return [{ outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], holes: [] }];
  }

  // EDINI PRAVILNI PRISTOP: razdelitev po y na pasove med vsemi y-robovi.
  // Vsak pas obravnavamo posebej in v njem NI prekrivanja z drugimi pasovi.
  // Znotraj pasa:
  //   - luknja, ki se po y dotika roba pasa -> to je vbocitev (utor) ali
  //     prehod cez celo sirino -> razdelimo po x in izpustimo dele brez snovi
  //   - luknja strogo znotraj po y -> prava luknja, triangulacija z luknjami
  const ys = new Set([y0, y1]);
  for (const o of holes) { ys.add(o.y0); ys.add(o.y1); }
  const yS = [...ys].filter(v => v > y0 - EPS && v < y1 + EPS).sort((a, b) => a - b);

  const bands = [];
  for (let i = 0; i < yS.length - 1; i++) {
    const ya = yS[i], yb = yS[i + 1];
    if (yb - ya < EPS) continue;

    // luknje, ki pokrijejo ta pas po celotni visini
    const vPas = holes.filter(o => o.y0 <= ya + EPS && o.y0 < yb - EPS || o.y0 <= ya + EPS && o.y1 >= yb - EPS);
    const vPasPrave = holes.filter(o => o.y0 <= ya + EPS && o.y1 >= yb - EPS);
    if (!vPasPrave.length) {
      bands.push({ outer: [{ x: x0, y: ya }, { x: x1, y: ya }, { x: x1, y: yb }, { x: x0, y: yb }], holes: [] });
      continue;
    }

    // so luknje, ki se dotikajo roba prereza po x (cez celo sirino) -> prehod
    const prehod = vPasPrave.some(o => o.x0 <= x0 + EPS && o.x1 >= x1 - EPS);
    if (prehod) {
      // ta pas je v celoti praznina (cez celo sirino)
      continue;
    }

    // razdelitev po x: deli, ki jih pokrivajo luknje, so praznina
    const xs = new Set([x0, x1]);
    for (const o of vPasPrave) { xs.add(o.x0); xs.add(o.x1); }
    const xS = [...xs].filter(v => v > x0 - EPS && v < x1 + EPS).sort((a, b) => a - b);
    for (let k = 0; k < xS.length - 1; k++) {
      const xa = xS[k], xb = xS[k + 1];
      if (xb - xa < EPS) continue;
      const pokrita = vPasPrave.some(o => o.x0 <= xa + EPS && o.x1 >= xb - EPS);
      if (pokrita) continue;
      bands.push({ outer: [{ x: xa, y: ya }, { x: xb, y: ya }, { x: xb, y: yb }, { x: xa, y: yb }], holes: [] });
    }
  }
  return bands;
}

// ---- pretvorba pravokotnega prereza v poligon z luknjami ----
// Roksalov prerez: { w, h, holes:[{x,y,w,h}] } v koord. od (0,0) do (w,h).
// Vrne { outer:[{x,y}], holes:[[{x,y}]] } s središčem v (0,0).
export function sectionToPolygon(section) {
  const w = +section?.w, h = +section?.h;
  if (!(w > 0) || !(h > 0)) return null;
  const x0 = -w / 2, y0 = -h / 2, x1 = w / 2, y1 = h / 2;
  const outer = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const holes = [];
  for (const o of (section.holes || [])) {
    const ow = +o.w, oh = +o.h, ox = +o.x, oy = +o.y;
    if (!(ow > 0) || !(oh > 0)) continue;
    // pretvori iz koord. prereza (0..w, 0..h) v lokalne (-w/2..w/2)
    const hx0 = ox - w / 2, hy0 = oy - h / 2;
    const hx1 = hx0 + ow, hy1 = hy0 + oh;
    // luknja mora ležati znotraj obrisa
    if (hx0 < x0 - EPS || hy0 < y0 - EPS || hx1 > x1 + EPS || hy1 > y1 + EPS) continue;
    holes.push([{ x: hx0, y: hy0 }, { x: hx1, y: hy0 }, { x: hx1, y: hy1 }, { x: hx0, y: hy1 }]);
  }
  return { outer, holes };
}
