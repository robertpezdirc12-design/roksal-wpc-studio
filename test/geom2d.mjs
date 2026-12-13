// TEST 2D BOOLEAN OPERACIJ: unija, razlika, presečišče, odštevanje ovir.
//
// Ozadje: Roksal je znal samo ploščino poligona (shoelace) in ni znal odšteti
// ovire. Terasa z 1 m² stebrom je kazala polno površino. Ta test preverja,
// da je odštevanje pravilno tudi pri robnih primerih (ovira čez rob, na vogalu,
// prekrivajoče ovire, ovira, ki pokrije vse).
import assert from 'node:assert/strict';
import {
  ringArea, ringsArea, union, difference, intersection, xor,
  subtractObstacles, obstacleRect, pointInRings, describe,
} from '../js/geom2d.js';

let checks = 0;
let failed = 0;
const ok = (cond, msg) => { checks++; if (cond) return; failed++; console.log('  ✗', msg); };
const near = (a, b, tol = 1000) => Math.abs(a - b) <= tol;

// L-oblika 6×5 m z izrezanim vogalom: 21 m²
const L = [
  { x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2000 },
  { x: 3000, y: 2000 }, { x: 3000, y: 5000 }, { x: 0, y: 5000 },
];
const A = 21000000;

// ================= 1. ploščina in orientacija =================
console.log('1) Ploščina in orientacija obročev');
{
  ok(near(Math.abs(ringArea(L)), A), `L-oblika ima 21 m² (${Math.abs(ringArea(L))})`);
  ok(ringArea(L) > 0, 'zunanji obroč (CCW) ima pozitivno ploščino');
  const cw = [...L].reverse();
  ok(ringArea(cw) < 0, 'obrnjen obroč ima negativno ploščino');
  ok(ringsArea([L]) === Math.abs(ringArea(L)), 'ringsArea enega obroča');
  // obroč + luknja: ploščina se odšteje
  const hole = [...[{ x: 500, y: 500 }, { x: 2000, y: 500 }, { x: 2000, y: 2000 }, { x: 500, y: 2000 }]].reverse();
  ok(near(ringsArea([L, hole]), A - 2250000), `obroč + luknja = ${ringsArea([L, hole])}`);
  ok(ringsArea([]) === 0, 'prazen seznam obročev ima ploščino 0');
  ok(ringsArea([{ x: 0, y: 0 }]) === 0, 'premalo točk -> ploščina 0');
}

// ================= 2. osnovne operacije =================
console.log('2) Unija, razlika, presečišče');
{
  const a = [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }];
  const b = [{ x: 1000, y: 1000 }, { x: 3000, y: 1000 }, { x: 3000, y: 3000 }, { x: 1000, y: 3000 }];
  ok(near(ringsArea(difference(a, b)), 3e6), 'razlika: 4 - 1 = 3 m²');
  ok(near(ringsArea(union(a, b)), 7e6), 'unija: 4 + 4 - 1 = 7 m²');
  ok(near(ringsArea(intersection(a, b)), 1e6), 'presečišče: 1 m²');
  ok(near(ringsArea(xor(a, b)), 6e6), 'XOR: 7 - 1 = 6 m²');
  // nepovezana poligona
  const c = [{ x: 10000, y: 10000 }, { x: 11000, y: 10000 }, { x: 11000, y: 11000 }, { x: 10000, y: 11000 }];
  ok(near(ringsArea(union(a, c)), 5e6), 'unija nepovezanih: 4 + 1 = 5 m²');
  ok(difference(a, c).length === 1, 'razlika z nepovezanim pusti območje celo');
  ok(intersection(a, c).length === 0, 'presečišče nepovezanih je prazno');
}

// ================= 3. odštevanje ovir =================
console.log('3) Odštevanje ovir od območja');
{
  const brez = subtractObstacles(L, []);
  ok(near(brez.area, A), `brez ovir ostane 21 m² (${brez.area})`);

  const ena = subtractObstacles(L, [{ x: 1000, y: 1000, w: 1000, h: 1000 }]);
  ok(near(ena.area, A - 1e6), `1 notranja ovira: 20 m² (${ena.area})`);
  ok(ena.removed === 1e6, `odvzeto je natanko 1 m² (${ena.removed})`);
  ok(ena.removedPct > 4 && ena.removedPct < 5, `odvzeto ~4,8 % (${ena.removedPct})`);

  const dve = subtractObstacles(L, [{ x: 500, y: 500, w: 500, h: 500 }, { x: 2000, y: 3500, w: 500, h: 500 }]);
  ok(near(dve.area, A - 5e5), `dve ločeni oviri: 20,5 m² (${dve.area})`);

  const zunaj = subtractObstacles(L, [{ x: 9000, y: 9000, w: 500, h: 500 }]);
  ok(near(zunaj.area, A), `ovira povsem zunaj ne odvzame nič (${zunaj.area})`);
  ok(zunaj.removed === 0, 'odvzeto 0 pri oviri zunaj');
}

// ================= 4. robni primeri =================
console.log('4) Robni primeri (rob, vogal, pokritje, prekrivanje)');
{
  // ovira sega čez rob -> odvzame le del, ki je znotraj
  const cez = subtractObstacles(L, [{ x: 5500, y: 0, w: 1500, h: 800 }]);
  ok(near(cez.area, A - 500 * 800), `ovira čez rob odvzame le znotraj (${cez.area})`);

  // steber natanko na vogalu
  const vogal = subtractObstacles(L, [{ x: 0, y: 0, w: 500, h: 500 }]);
  ok(near(vogal.area, A - 2.5e5), `steber na vogalu odvzame 0,25 m² (${vogal.area})`);

  // dve oviri, ki se prekrivata -> prekrivanje se ne šteje dvakrat
  const prekriv = subtractObstacles(L, [
    { x: 500, y: 500, w: 1500, h: 1500 },
    { x: 1500, y: 1500, w: 1000, h: 1000 },
  ]);
  ok(near(prekriv.area, A - (2250000 + 1000000 - 250000)),
    `prekrivajoči oviri odvzameta 3 m², ne 3,25 (${prekriv.area})`);

  // ovira pokrije vse
  const vse = subtractObstacles(L, [{ x: -1000, y: -1000, w: 9000, h: 9000 }]);
  ok(vse.area < 1000, `ovira pokrije vse -> ploščina ~0 (${vse.area})`);

  // tri prekrivajoče (veriga)
  const tri = subtractObstacles(L, [
    { x: 500, y: 500, w: 1000, h: 1000 },
    { x: 1000, y: 1000, w: 1000, h: 1000 },
    { x: 1500, y: 1500, w: 1000, h: 1000 },
  ]);
  ok(near(tri.area, A - (3e6 - 2 * 250000)), `tri prekrivajoče -> 18,5 m² (${tri.area})`);
}

// ================= 5. pomožne funkcije =================
console.log('5) Pretvorbe in točka v območju');
{
  const r = obstacleRect({ x: 10, y: 20, w: 100, h: 50 });
  ok(r.length === 4, 'pravokotnik -> 4 točke');
  ok(r[2].x === 110 && r[2].y === 70, 'nasprotni vogal je (x+w, y+h)');
  ok(near(Math.abs(ringArea(r)), 5000), `ploščina pravokotnika 5000 (${Math.abs(ringArea(r))})`);
  ok(obstacleRect({ x: 0, y: 0, w: 0, h: 100 }) === null, 'nična širina -> ni ovire');
  ok(obstacleRect({ x: 0, y: 0, w: NaN, h: 100 }) === null, 'neštevilska širina -> ni ovire');
  ok(obstacleRect({ points: L })?.length === 6, 'poligon kot ovira se sprejme');
  ok(obstacleRect(null) === null, 'null -> ni ovire');

  const zOvira = subtractObstacles(L, [{ x: 1000, y: 1000, w: 1000, h: 1000 }]);
  ok(pointInRings({ x: 300, y: 300 }, zOvira.rings), 'točka zunaj ovire je v območju');
  ok(!pointInRings({ x: 1500, y: 1500 }, zOvira.rings), 'točka znotraj ovire NI v območju');
  ok(!pointInRings({ x: 9000, y: 9000 }, zOvira.rings), 'točka izven območja ni v območju');
  ok(!pointInRings(null, zOvira.rings), 'null točka -> false');

  const d = describe(L, [{ x: 1000, y: 1000, w: 1000, h: 1000 }]);
  ok(d.areaM2 === 20, `describe: 20 m² (${d.areaM2})`);
  ok(d.removedM2 === 1, `describe: odvzeto 1 m² (${d.removedM2})`);
  ok(d.holes === 1, `describe: ena luknja (${d.holes})`);
}

// ================= 6. vpliv na teraso (integracija) =================
console.log('6) Terasa: ovira zmanjša površino in material');
{
  const deck = await import('../js/deck.js');
  const st = await import('../js/state.js');
  st.setState(st.newState());
  const base = { name: 'Test', length: 5000, width: 4000, boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'length', stock: 4000 };
  const brez = deck.deckGeometry({ ...base, obstacles: [] });
  const z = deck.deckGeometry({ ...base, obstacles: [{ x: 1000, y: 1000, w: 1000, h: 1000, label: 'steber' }] });

  // ZUNANJA površina ostane enaka (ovire so odprtine, ne izguba tlorisa)
  ok(brez.summary.area === 20, `brez ovire: zunanja 20 m² (${brez.summary.area})`);
  ok(z.summary.area === 20, `z oviro: zunanja površina ostane 20 m² (${z.summary.area})`);
  // NETO površina za polaganje se zmanjša
  ok(z.summary.netArea === 19, `z oviro: neto za deske 19 m² (${z.summary.netArea})`);
  ok(brez.summary.netArea === 20, `brez ovire: neto 20 m² (${brez.summary.netArea})`);
  ok(z.summary.obstacleArea === 1, `ovire zavzamejo 1 m² (${z.summary.obstacleArea})`);
  ok(z.warnings.some(w => /Ovire \(odprtine\) zavzamejo/.test(w)), 'opozorilo o odprtinah je prisotno');

  // material: skupna dolžina desk se zmanjša
  const dolz = (r) => r.model.filter(e => e.role === 'board').reduce((s, e) => s + (e.L || 0), 0);
  ok(dolz(z) < dolz(brez), `z oviro je skupna dolžina desk manjša (${Math.round(dolz(z))} < ${Math.round(dolz(brez))})`);
  const zmanjsano = dolz(brez) - dolz(z);
  ok(zmanjsano > 5000, `ovira 1 m² odvzame vsaj 5 m dolžine desk (${Math.round(zmanjsano)} mm)`);

  // brez ovir se površina ne spremeni
  ok(brez.summary.obstacleArea === 0, 'brez ovir je odvzeto 0 m²');
  st.setState(st.newState());
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST 2D BOOLEAN: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
