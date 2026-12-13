// TEST TRIANGULACIJE Z LUKNJAMI (P2-1)
//
// Ozadje: prejsnja razlicica 3D prereza (P1-2) je znala samo PRAVOKOTNIKE.
// Roksalovi profili pa so oblikovani - ROMB, KROG, utori, luknje. Ta modul
// doda lastno triangulacijo z luknjami, zato te oblike dobijo pravo 3D
// geometrijo namesto kocke.
//
// Implementacija je LASTNA (plan P2-1 dopusca lastno ear-clipping + luknje).
// Ni nove odvisnosti - earcut (ISC) ni bil potreben.
//
// Kljucno preverjanje: ploscina triangulacije = ploscina obrisa minus luknje.
// To je natancen test, ker triangulacija ne sme ne izgubiti ne podvojiti snovi.
import assert from 'node:assert/strict';
import {
  triangulate, earClip, mergeHoles, orientation, polygonArea,
  sectionToBands, sectionToPolygon,
} from '../js/triangulate.js';
import { prismMeshFromPolygon, prismMeshFromSection } from '../js/prism3d.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

// ============ 1. OSNOVE ============
console.log('1) Orientacija in ploščina');
{
  const ccw = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const cw = [...ccw].reverse();
  ok(orientation(ccw) === 1, 'CCW -> +1');
  ok(orientation(cw) === -1, 'CW -> -1');
  ok(orientation([{ x: 0, y: 0 }, { x: 1, y: 1 }]) === 0, 'degenerirano -> 0');
  ok(near(polygonArea(ccw), 10000), `ploščina 10000 (${polygonArea(ccw)})`);
  ok(near(polygonArea(cw), -10000), `obrnjen -10000 (${polygonArea(cw)})`);
}

// ============ 2. ENOGLIČNI POLIGONI BREZ LUKENJ ============
console.log('2) Poligoni brez lukenj');
{
  // Kvadrat
  const r1 = triangulate([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  ok(r1.ok && r1.triangles.length === 2, `kvadrat: 2 trikotnika (${r1.triangles.length})`);
  ok(near(r1.area, 10000), `kvadrat: ploščina 10000 (${r1.area})`);

  // L-oblika
  const L = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 50 }, { x: 0, y: 50 }];
  const r2 = triangulate(L);
  ok(r2.ok, 'L-oblika: uspe');
  ok(near(r2.area, 2100), `L-oblika: 2100 (${r2.area})`);
  ok(r2.triangles.length === 4, `L-oblika: 4 trikotniki (${r2.triangles.length})`);

  // U-oblika
  const U = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 80, y: 60 }, { x: 80, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 60 }, { x: 0, y: 60 }];
  const r3 = triangulate(U);
  ok(r3.ok, 'U-oblika: uspe');
  ok(near(r3.area, Math.abs(polygonArea(U))), `U-oblika: ${Math.abs(polygonArea(U))} (${r3.area})`);

  // ROMB (Roksalov profil)
  const romb = [{ x: 0, y: -13 }, { x: 33.5, y: 0 }, { x: 0, y: 13 }, { x: -33.5, y: 0 }];
  const r4 = triangulate(romb);
  ok(r4.ok && r4.triangles.length === 2, `ROMB: 2 trikotnika (${r4.triangles.length})`);
  ok(near(r4.area, 67 * 26 / 2), `ROMB: ploščina ${67 * 26 / 2} (${r4.area})`);

  // KROG 32 oglišč
  const krog = Array.from({ length: 32 }, (_, i) => {
    const a = i / 32 * Math.PI * 2;
    return { x: Math.cos(a) * 1000, y: Math.sin(a) * 1000 };
  });
  const r5 = triangulate(krog);
  ok(r5.ok, 'KROG: uspe');
  ok(r5.triangles.length === 30, `KROG: 30 trikotnikov (${r5.triangles.length})`);
  const analiticno = Math.PI * 1e6;
  const relNapaka = Math.abs(r5.area - analiticno) / analiticno;
  ok(relNapaka < 0.01, `KROG: znotraj 1 % analitične (${(relNapaka * 100).toFixed(3)} %)`);

  // Vsi trikotniki so pozitivno orientirani (proti urnemu kazalcu)
  let vsiPoz = true;
  for (const t of r5.triangles) {
    const a2 = (t.b.x - t.a.x) * (t.c.y - t.a.y) - (t.b.y - t.a.y) * (t.c.x - t.a.x);
    if (a2 <= 0) vsiPoz = false;
  }
  ok(vsiPoz, 'vsi trikotniki pozitivno orientirani');
}

// ============ 3. LUKNJE ============
console.log('3) Poligoni z luknjami');
{
  const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const hole = [{ x: 30, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 70 }, { x: 30, y: 70 }];

  const r1 = triangulate(sq, [hole]);
  ok(r1.ok, 'kvadrat z luknjo: uspe');
  ok(near(r1.area, 8400), `ploščina 8400 (${r1.area})`);
  ok(r1.triangles.length === 8, `8 trikotnikov (${r1.triangles.length})`);

  // Dve luknji
  const r2 = triangulate(sq, [
    [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }],
    [{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 90 }, { x: 60, y: 90 }],
  ]);
  ok(r2.ok, 'dve luknji: uspe');
  ok(near(r2.area, 10000 - 400 - 900), `dve luknji: ${10000 - 400 - 900} (${r2.area})`);

  // Tri luknje
  const r3 = triangulate(sq, [
    [{ x: 5, y: 5 }, { x: 20, y: 5 }, { x: 20, y: 20 }, { x: 5, y: 20 }],
    [{ x: 40, y: 40 }, { x: 55, y: 40 }, { x: 55, y: 55 }, { x: 40, y: 55 }],
    [{ x: 75, y: 75 }, { x: 95, y: 75 }, { x: 95, y: 95 }, { x: 75, y: 95 }],
  ]);
  ok(r3.ok, 'tri luknje: uspe');
  ok(near(r3.area, 10000 - 225 - 225 - 400), `tri luknje: ploščina (${r3.area})`);

  // Romb z luknjo
  const romb = [{ x: 0, y: -13 }, { x: 33.5, y: 0 }, { x: 0, y: 13 }, { x: -33.5, y: 0 }];
  const r4 = triangulate(romb, [[{ x: -5, y: -3 }, { x: 5, y: -3 }, { x: 5, y: 3 }, { x: -5, y: 3 }]]);
  ok(r4.ok, 'romb z luknjo: uspe');
  ok(near(r4.area, 67 * 26 / 2 - 60), `romb z luknjo: ${67 * 26 / 2 - 60} (${r4.area})`);

  // Krog z luknjo
  const krog = Array.from({ length: 32 }, (_, i) => {
    const a = i / 32 * Math.PI * 2;
    return { x: Math.cos(a) * 1000, y: Math.sin(a) * 1000 };
  });
  const luk = Array.from({ length: 16 }, (_, i) => {
    const a = -i / 16 * Math.PI * 2;
    return { x: Math.cos(a) * 400, y: Math.sin(a) * 400 };
  });
  const r5 = triangulate(krog, [luk]);
  ok(r5.ok, 'krog z luknjo: uspe');
  ok(near(r5.area, Math.abs(polygonArea(krog)) - Math.abs(polygonArea(luk)), 1), `krog z luknjo: ploščina (${r5.area.toFixed(1)})`);
}

// ============ 4. PREREZ -> PASOVI (utori, odprti na rob) ============
console.log('4) Prerez -> pasovi (utor na robu ni luknja, ampak vbočitev)');
{
  const skupnaPloscina = (sec) => {
    const bands = sectionToBands(sec);
    if (!bands || !bands.length) return { area: 0, ok: false, bands: 0 };
    let a = 0, good = true;
    for (const b of bands) {
      const r = triangulate(b.outer, b.holes);
      a += r.area;
      if (!r.ok) good = false;
    }
    return { area: a, ok: good, bands: bands.length };
  };

  // Rocaj: utor se dotika spodnjega roba
  const r1 = skupnaPloscina({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] });
  ok(r1.ok, 'ročaj: triangulacija uspe');
  ok(near(r1.area, 92 * 45 - 53 * 30), `ročaj: 2550 (${r1.area})`);
  ok(r1.bands === 3, `ročaj: 3 pasovi (${r1.bands})`);

  // Poln prerez
  const r2 = skupnaPloscina({ w: 140, h: 21, holes: [] });
  ok(r2.ok && near(r2.area, 2940), `poln prerez: 2940 (${r2.area})`);

  // Luknja na sredini
  const r3 = skupnaPloscina({ w: 100, h: 100, holes: [{ x: 30, y: 30, w: 40, h: 40 }] });
  ok(r3.ok && near(r3.area, 8400), `luknja na sredini: 8400 (${r3.area})`);

  // Dve notranji luknji
  const r4 = skupnaPloscina({ w: 100, h: 100, holes: [{ x: 10, y: 10, w: 20, h: 20 }, { x: 60, y: 60, w: 30, h: 30 }] });
  ok(r4.ok && near(r4.area, 8700), `dve luknji: 8700 (${r4.area})`);

  // Utor na vrhu
  const r5 = skupnaPloscina({ w: 80, h: 40, holes: [{ x: 10, y: 20, w: 60, h: 20 }] });
  ok(r5.ok && near(r5.area, 2000), `utor na vrhu: 2000 (${r5.area})`);

  // Luknja cez celo sirino (prerez na dva dela)
  const r6 = skupnaPloscina({ w: 60, h: 50, holes: [{ x: 0, y: 10, w: 60, h: 20 }] });
  ok(r6.ok && near(r6.area, 1800), `luknja čez celo širino: 1800 (${r6.area})`);

  // Utor + notranja luknja
  const r7 = skupnaPloscina({ w: 100, h: 60, holes: [{ x: 20, y: 0, w: 60, h: 15 }, { x: 30, y: 30, w: 20, h: 20 }] });
  ok(r7.ok && near(r7.area, 4700), `utor + notranja luknja: 4700 (${r7.area})`);
}

// ============ 5. 3D MREŽE ============
console.log('5) 3D mreže iz prereza in poljubnega obrisa');
{
  const m1 = prismMeshFromSection({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] }, 3000);
  ok(m1 !== null, 'ročaj: mreža se zgradi');
  ok(near(m1.volume, 2550 * 3000, 1), `ročaj: volumen = ploščina × L (${m1.volume})`);
  ok(m1.positions.length === m1.normals.length, 'vrhovi in normale se ujemajo');
  ok(Math.max(...m1.indices) < m1.positions.length / 3, 'indeksi v mejah');

  // Vse normale so enotske
  let enotske = true;
  for (let i = 0; i < m1.normals.length; i += 3) {
    const l = Math.hypot(m1.normals[i], m1.normals[i + 1], m1.normals[i + 2]);
    if (Math.abs(l - 1) > 0.001) enotske = false;
  }
  ok(enotske, 'vse normale enotske');

  // KLJUCNO (dodano 2026-12-12): normale morajo biti SKLADNE z usmerjenostjo
  // trikotnikov, ne le enotske. Prejsnji test je preverjal samo dolzino, zato
  // je napaka v prism3d.js ostala neujeta: 8 od 12 trikotnikov kocke je bilo
  // obrnjenih (back-face culling bi v brskalniku pokazal luknje v modelu).
  // Zunanji obris mora imeti VSE trikotnike skladne (dot > 0.5).
  {
    const p = m1.positions, nrm = m1.normals, idx = m1.indices;
    let neskladnih = 0, testiranih = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
      const gl = Math.hypot(gx, gy, gz);
      if (gl < 1e-12) continue;
      testiranih++;
      const dx = (nrm[a] + nrm[b] + nrm[c]) / 3;
      const dy = (nrm[a + 1] + nrm[b + 1] + nrm[c + 1]) / 3;
      const dz = (nrm[a + 2] + nrm[b + 2] + nrm[c + 2]) / 3;
      const dot = (gx / gl) * dx + (gy / gl) * dy + (gz / gl) * dz;
      if (dot < 0.5) neskladnih++;
    }
    ok(neskladnih === 0, `normale skladne z usmerjenostjo trikotnikov (0 od ${testiranih} neskladnih, dobi ${neskladnih})`);

    // divergenca (Gauss) mora dati volumen, ki ga javi program
    let vol = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      vol += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
            - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
            + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
    }
    ok(Math.abs(Math.abs(vol) - m1.volume) < Math.max(1, m1.volume * 1e-9),
      `volumen iz trikotnikov (Gauss) = ${Math.abs(vol).toFixed(0)} = program ${m1.volume.toFixed(0)}`);
  }

  // ROMB
  const romb = [{ x: 0, y: -13 }, { x: 33.5, y: 0 }, { x: 0, y: 13 }, { x: -33.5, y: 0 }];
  const m2 = prismMeshFromPolygon(romb, [], 4000);
  ok(m2 !== null, 'ROMB: mreža se zgradi');
  ok(near(m2.volume, 67 * 26 / 2 * 4000, 1), `ROMB: volumen (${m2.volume})`);

  // KROG
  const krog = Array.from({ length: 32 }, (_, i) => {
    const a = i / 32 * Math.PI * 2;
    return { x: Math.cos(a) * 1000, y: Math.sin(a) * 1000 };
  });
  const m3 = prismMeshFromPolygon(krog, [], 1000);
  ok(m3 !== null, 'KROG: mreža se zgradi');
  ok(m3.triangles === 30, `KROG: 30 trikotnikov v mreži (${m3.triangles})`);
  ok(near(m3.volume, 3121445 * 1000, 2000), `KROG: volumen (${(m3.volume / 1e9).toFixed(4)} dm³)`);

  // Degenerirani vhodi
  ok(prismMeshFromPolygon([], [], 1000) === null, 'prazen obris -> null');
  ok(prismMeshFromPolygon(romb, [], 0) === null, 'ničelna dolžina -> null');
  ok(prismMeshFromPolygon([{ x: 0, y: 0 }, { x: 1, y: 1 }], [], 1000) === null, 'premalo oglišč -> null');
}

// ============ 6. ROBUSTNOST ============
console.log('6) Robustnost in degenerirani vhodi');
{
  ok(triangulate(null).ok === false, 'null -> ni ok');
  ok(triangulate([{ x: 0, y: 0 }, { x: 1, y: 1 }]).ok === false, '2 točki -> ni ok');
  ok(triangulate([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }]).ok === false, 'podvojene točke -> ni ok');
  ok(triangulate([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], []).ok === true, 'prazna luknja -> ok');

  // Luknja zunaj obrisa mora biti prezrta (ali vrniti napako, a brez sesutja)
  const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const t = triangulate(sq, [[{ x: 200, y: 200 }, { x: 250, y: 200 }, { x: 250, y: 250 }, { x: 200, y: 250 }]]);
  ok(typeof t.ok === 'boolean', 'luknja zunaj obrisa ne sesuje');

  // Zelo majhen poligon
  const majhen = triangulate([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
  ok(majhen.ok && near(majhen.area, 1), `1×1 mm: ploščina 1 (${majhen.area})`);

  // Zelo velik
  const velik = triangulate([{ x: 0, y: 0 }, { x: 50000, y: 0 }, { x: 50000, y: 50000 }, { x: 0, y: 50000 }]);
  ok(velik.ok && near(velik.area, 2.5e9, 1), `50 m × 50 m: ploščina (${velik.area})`);
}

// ============ 7. LASTNOSTI TRIANGULACIJE ============
console.log('7) Lastnosti triangulacije (invariante)');
{
  // Za enostaven poligon z n oglišči in h luknjami velja:
  //   stevilo trikotnikov = n + 2*(h luknjic) - 2 + 2*st_mostov
  // Preverimo vsaj, da je stevilo trikotnikov smiselno in ploscina natancna.
  const primeri = [
    { o: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], h: [], pricak: 10000 },
    { o: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], h: [[{ x: 30, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 70 }, { x: 30, y: 70 }]], pricak: 8400 },
    { o: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 50 }, { x: 0, y: 50 }], h: [], pricak: 2100 },
  ];
  for (const p of primeri) {
    const r = triangulate(p.o, p.h);
    ok(r.ok, `primer ok (${p.o.length} oglišč, ${p.h.length} lukenj)`);
    ok(near(r.area, p.pricak), `ploščina ${p.pricak} (${r.area})`);
    // vsi indeksi trikotnikov so veljavne tocke
    let veljavno = true;
    for (const t of r.triangles) {
      for (const q of [t.a, t.b, t.c]) {
        if (!isFinite(q.x) || !isFinite(q.y)) veljavno = false;
      }
    }
    ok(veljavno, 'vsa oglišča trikotnikov so končna števila');
  }
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST TRIANGULACIJE: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
