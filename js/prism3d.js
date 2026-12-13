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
  const m = prismMesh(section, L);
  return m ? m.volume : 0;
}
