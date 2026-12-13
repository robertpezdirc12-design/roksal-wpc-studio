// PREREZ PROFILA → 3D GEOMETRIJA (P1-2, minimalna različica)
//
// Ozadje: Roksal je vsak element izvažal kot ENOTNO KOCKO, skalirano na
// L × W × H. Profil, ki ima vpisan dejanski prerez (npr. ročaj z utorom
// 53×30), se v 3D ni videl - utor je izginil.
//
// Ta modul iz prereza zgradi pravo prizmo:
//   - zunanji obris prereza (pravokotnik w × h)
//   - luknje / utori (pravokotniki, lahko odprti na rob)
//   - ekstruzija po dolžini L
//
// PRISTOP: prerez je NEOBVEZEN. Če profil prereza nima (39 od 40 profilov
// v Roksalu ga nima - podatki niso znani), vrne null in izvoz ostane pri
// kocki. Podatkov NE izmišljujemo.
//
// Omejitev (namenoma): prerez je sestavljen iz PRAVOKOTNIKOV. Za Roksalove
// WPC profile (deska, letev, ročaj, polna palica) to zadošča. Poljubni
// poligon (romb, krog) ta različica NE podpira - takrat vrne null in
// uporabi se kocka. To je zavestna meja, ne spregled.
//
// Enote: mm. Geometrija je v LOKALNEM koordinatnem sistemu elementa
// (središče v izhodišču, dolžina po X, prerez v ravnini Y-Z).

import { normalizeSection } from './state.js';
import { triangulate, sectionToBands } from './triangulate.js';

const EPS = 1e-6;

// ---- prerez → seznam pravokotnikov, ki sestavljajo TRDNO snov ----
// Vrne [{y0, z0, y1, z1}] v lokalnih koordinatah prereza (središče v 0,0).
// Zunanji pravokotnik minus luknje = do 4 trakovi okoli vsake luknje.
// Za več lukenj je rezultat pravilen, a ne minimalen (dopustno: gre za
// prikaz in volumen, ne za optimalno triangulacijo).
export function sectionToRects(section) {
  const s = normalizeSection(section);
  if (!s) return null;
  const { w, h, holes } = s;

  // Zunanji rob v lokalnih koord. (središče prereza v izhodišču)
  const Y0 = -w / 2, Y1 = w / 2, Z0 = -h / 2, Z1 = h / 2;

  if (!holes.length) {
    return [{ y0: Y0, z0: Z0, y1: Y1, z1: Z1 }];
  }

  // Z eno luknjo: razdelimo na 4 trakove (levo, desno, spodaj, zgoraj).
  // To je natanko pravilno in brez prekrivanj.
  if (holes.length === 1) {
    const o = holes[0];
    // luknja je podana v koord. od (0,0) do (w,h) → pretvorimo v lokalne
    const hy0 = o.x - w / 2, hy1 = o.x + o.w - w / 2;
    const hz0 = o.y - h / 2, hz1 = o.y + o.h - h / 2;
    const out = [];
    // spodnji trak (pod luknjo), če je
    if (hz0 > Z0 + EPS) out.push({ y0: Y0, z0: Z0, y1: Y1, z1: hz0 });
    // zgornji trak (nad luknjo), če je
    if (hz1 < Z1 - EPS) out.push({ y0: Y0, z0: hz1, y1: Y1, z1: Z1 });
    // levi trak (med spodnjim in zgornjim), če je
    if (hy0 > Y0 + EPS) out.push({ y0: Y0, z0: Math.max(Z0, hz0), y1: hy0, z1: Math.min(Z1, hz1) });
    // desni trak
    if (hy1 < Y1 - EPS) out.push({ y0: hy1, z0: Math.max(Z0, hz0), y1: Y1, z1: Math.min(Z1, hz1) });
    return out.length ? out : [{ y0: Y0, z0: Z0, y1: Y1, z1: Z1 }];
  }

  // Več lukenj: varnostna pot. Vrni polno ploskev (kocka) - bolje pravilen
  // volumen brez utorov kot napačen volumen z njimi. Roksalov ročaj ima eno.
  return [{ y0: Y0, z0: Z0, y1: Y1, z1: Z1 }];
}

// ---- prerez → 3D mreža (vrhovi, normale, indeksi) ----
// Dolžina prizme = L, prerez je v ravnini Y-Z, ekstruzija po X.
// Vrne { positions:number[], normals:number[], indices:number[], volume }
export function prismMesh(section, L) {
  const rects = sectionToRects(section);
  if (!rects || !(L > 0)) return null;

  const hx = L / 2;
  const positions = [], normals = [], indices = [];
  let volume = 0;

  // Vsak pravokotnik = zaprta škatla (6 ploskev). Skupaj tvorijo trdno snov.
  // Skupni volumen = vsota volumnov pravokotnikov (brez prekrivanj pri eni luknji).
  const boxFaces = [
    // [vogali v lokalnih koord. y,z], normala
    // +X in -X strani (čela prizme)
  ];

  for (const r of rects) {
    const { y0, z0, y1, z1 } = r;
    if (y1 - y0 < EPS || z1 - z0 < EPS) continue;
    volume += (y1 - y0) * (z1 - z0) * L;

    // 8 vogalov škatle
    const c = [
      [-hx, y0, z0], [hx, y0, z0], [hx, y1, z0], [-hx, y1, z0],  // spodaj (z0)
      [-hx, y0, z1], [hx, y0, z1], [hx, y1, z1], [-hx, y1, z1],  // zgoraj (z1)
    ];
    // 6 ploskev: [vogali, normala]
    const faces = [
      [[0, 3, 2, 1], [-1, 0, 0]], // -X čelo
      [[4, 5, 6, 7], [1, 0, 0]],  // +X čelo
      [[0, 1, 5, 4], [0, 0, -1]], // -Z
      [[3, 7, 6, 2], [0, 0, 1]],  // +Z
      [[0, 4, 7, 3], [0, -1, 0]], // -Y
      [[1, 2, 6, 5], [0, 1, 0]],  // +Y
    ];
    for (const [quad, n] of faces) {
      const base = positions.length / 3;
      for (const vi of quad) {
        positions.push(...c[vi]);
        normals.push(...n);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  if (!positions.length) return null;
  return { positions, normals, indices, volume };
}

// ---- pomožno: ali naj izvoz uporabi prerez ----
// Vrne prerez, če je smiseln za element, sicer null (izvoz ostane pri kocki).
export function sectionForElement(e) {
  if (!e || !e.section) return null;
  const s = normalizeSection(e.section);
  if (!s) return null;
  // prerez mora ustrezati dimenzijam elementa (W × H); dopuščamo 1 mm
  if (Math.abs(s.w - (e.W || 0)) > 1 || Math.abs(s.h - (e.H || 0)) > 1) return null;
  if (!(e.L > 0)) return null;
  return s;
}

// ---- pomožno: volumen prizme za preverjanje ----
export function prismVolume(section, L) {
  // P2-1: uporabi triangulacijo, ki je pravilna za POLJUBNO stevilo lukenj.
  // Stara pot (sectionToRects) je znala le eno luknjo; pri dveh je vrnila
  // polno kocko in s tem napacen volumen.
  const m = prismMeshFromSection(section, L);
  if (m) return m.volume;
  const fallback = prismMesh(section, L);
  return fallback ? fallback.volume : 0;
}

// ============================================================
// POLJUBNI PREREZ (P2-1): triangulacija z luknjami
// ============================================================
// Prejsnja razlicica je znala samo PRAVOKOTNIKE (sectionToRects). Ta
// funkcija podpira poljuben zunanji obris + luknje, zato dobijo 3D
// geometrijo tudi ROMB, KROG in oblikovani profili.
//
// Vhod: { outer:[{x,y}], holes:[[{x,y}]] } v mm (lokalne koordinate prereza)
// Vrne: { positions, normals, indices, volume } ali null
export function prismMeshFromPolygon(outer, holes, L) {
  if (!Array.isArray(outer) || outer.length < 3 || !(L > 0)) return null;
  const tri = triangulate(outer, holes || []);
  if (!tri.ok || !tri.triangles.length) return null;

  const hx = L / 2;
  const positions = [], normals = [], indices = [];

  // ---- 1. čela prizme (triangulirana ploskev na obeh koncih) ----
  // Sprednje čelo (+X) gleda v +X, zadnje (-X) v -X.
  for (const t of tri.triangles) {
    // +X
    let base = positions.length / 3;
    positions.push(hx, t.a.x, t.a.y, hx, t.b.x, t.b.y, hx, t.c.x, t.c.y);
    normals.push(1, 0, 0, 1, 0, 0, 1, 0, 0);
    indices.push(base, base + 1, base + 2);
    // -X (obrni vrstni red, da normala gleda ven)
    base = positions.length / 3;
    positions.push(-hx, t.a.x, t.a.y, -hx, t.c.x, t.c.y, -hx, t.b.x, t.b.y);
    normals.push(-1, 0, 0, -1, 0, 0, -1, 0, 0);
    indices.push(base, base + 1, base + 2);
  }

  // ---- 2. plašč: vsak rob obrisa in vsake luknje dobi kvad ----
  const addSkirt = (ring, flipNormal) => {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const ex = q.x - p.x, ey = q.y - p.y;
      const el = Math.hypot(ex, ey);
      if (el < EPS) continue;
      // normala roba v ravnini prereza (y,z), pravokotna na rob
      let nx = ey / el, ny = -ex / el;
      if (flipNormal) { nx = -nx; ny = -ny; }
      const base = positions.length / 3;
      // 4 vogali kvada. Vrstni red MORA dati geometrijsko normalo enako
      // deklarirani (0,nx,ny); sicer so trikotniki obrnjeni.
      //
      // POZOR - napaka, ki jo je ujel sele test FAZE 7 (2026-12-12):
      // prejsnji vrstni red p(-X),p(+X),q(+X),q(-X) je dal normalo
      // NASPROTNO deklarirani. Posledice:
      //   - predznacena vsota trikotnikov kocke = -333 333 namesto +1 000 000
      //   - 8 od 12 trikotnikov kocke je bilo obrnjenih (back-face culling
      //     v brskalniku bi pokazal luknje v modelu)
      // Stari test je preverjal le, da so normale ENOTSKE (dolzina 1), ne pa
      // ali so SKLADNE z usmerjenostjo trikotnikov - zato napaka ni bila ujeta.
      //
      // Zunanji obris (flipNormal=false): p(-X),q(-X),q(+X),p(+X) -> normala (0,nx,ny)
      // Luknja  (flipNormal=true):       p(-X),p(+X),q(+X),q(-X) -> normala (0,nx,ny)
      // Oba primera preverjena analiticno za vse 4 mozne postavitve; ker
      // luknja ze pride obrnjena (hCW + flip), se vrstni red NE sme obrniti.
      if (flipNormal) {
        positions.push(-hx, p.x, p.y, hx, p.x, p.y, hx, q.x, q.y, -hx, q.x, q.y);
      } else {
        positions.push(-hx, p.x, p.y, -hx, q.x, q.y, hx, q.x, q.y, hx, p.x, p.y);
      }
      for (let k = 0; k < 4; k++) normals.push(0, nx, ny);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  };
  // zunanji obris: normala ven
  const outerCCW = tri.triangles.length ? (function () {
    // orientacijo doloci iz ploscine
    let a2 = 0;
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      a2 += outer[i].x * outer[j].y - outer[j].x * outer[i].y;
    }
    return a2 > 0 ? outer : outer.slice().reverse();
  })() : outer;
  addSkirt(outerCCW, false);
  // luknje: normala navznoter v luknjo (obrnjena)
  for (const h of (holes || [])) {
    let a2 = 0;
    for (let i = 0; i < h.length; i++) {
      const j = (i + 1) % h.length;
      a2 += h[i].x * h[j].y - h[j].x * h[i].y;
    }
    const hCW = a2 > 0 ? h.slice().reverse() : h;
    addSkirt(hCW, true);
  }

  if (!positions.length) return null;
  return {
    positions, normals, indices,
    volume: tri.area * L,
    triangles: tri.triangles.length,
  };
}

// ---- prerez -> poljubna mreza (uporabi pasove, da podpre utore na robu) ----
export function prismMeshFromSection(section, L) {
  const bands = sectionToBands(section);
  if (!bands || !bands.length || !(L > 0)) return null;
  const positions = [], normals = [], indices = [];
  let volume = 0, tris = 0;
  for (const band of bands) {
    const m = prismMeshFromPolygon(band.outer, band.holes, L);
    if (!m) continue;
    const off = positions.length / 3;
    positions.push(...m.positions);
    normals.push(...m.normals);
    for (const ix of m.indices) indices.push(ix + off);
    volume += m.volume;
    tris += m.triangles;
  }
  if (!positions.length) return null;
  return { positions, normals, indices, volume, triangles: tris };
}

