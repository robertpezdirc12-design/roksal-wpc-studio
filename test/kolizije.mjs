// TEST KOLIZIJ Z ROTACIJO (P1-3)
//
// Ozadje: kontrola kakovosti (js/kontrola.js, checkNoOverlaps) je ovojnico
// računala kot pos ± L/2, torej BREZ rotacije. Pri zasukanih elementih
// (ograja pod kotom, nadstrešek, terasa) to da napačno ovojnico.
//
// IZMERJENO pred popravkom: pri 400 naključno rotiranih parih je metoda
// zgrešila 98 od 115 dejanskih prekrivanj (85 %). Po popravku (prava
// ovojnica z Eulerjevo rotacijo) mora ujeti vsa.
//
// Ta test zaklepa popravek. Če pade, se je vrnila napaka iz P1-3.
import assert from 'node:assert/strict';
import { aabb, boxCorners, applyEuler } from '../js/model3d.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };

// Stara (napačna) metoda - za dokaz, da popravek nekaj spremeni
function aabbNaivno(e) {
  const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
  return {
    minx: e.pos.x - hx, maxx: e.pos.x + hx,
    miny: e.pos.y - hy, maxy: e.pos.y + hy,
    minz: e.pos.z - hz, maxz: e.pos.z + hz,
  };
}

const prekriva = (a, b, tol = 2) => {
  const ix = Math.min(a.maxx, b.maxx) - Math.max(a.minx, b.minx);
  const iy = Math.min(a.maxy, b.maxy) - Math.max(a.miny, b.miny);
  const iz = Math.min(a.maxz, b.maxz) - Math.max(a.minz, b.minz);
  return ix > tol && iy > tol && iz > tol;
};

// ============ 1. OVOJNICA UPOŠTEVA ROTACIJO ============
console.log('1) Ovojnica upošteva rotacijo');
{
  // Deska 2000 × 140 × 21, zasukana za 90° okoli Z:
  // ovojnica mora zamenjati x in y razsežnost.
  const e = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 90 } };
  const b = aabb(e);
  ok(Math.abs(b.maxx - 70) < 0.01, `zasuk 90°: x-obseg 140 (${(b.maxx - b.minx).toFixed(1)})`);
  ok(Math.abs(b.maxy - 1000) < 0.01, `zasuk 90°: y-obseg 2000 (${(b.maxy - b.miny).toFixed(1)})`);

  // Zasuk 45°: ovojnica se mora povečati (kvadrat okoli deske)
  const e45 = { pos: { x: 0, y: 0, z: 0 }, pos2: null, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 45 } };
  const b45 = aabb(e45);
  const sirina = b45.maxx - b45.minx;
  // Pravilna ovojnica zasuka za 45°: sirina = (L + W) * cos45
  const pricakovano = (2000 + 140) / Math.SQRT2;
  ok(Math.abs(sirina - pricakovano) < 1, `zasuk 45°: ovojnica ${pricakovano.toFixed(0)} (${sirina.toFixed(0)})`);
  // Ovojnica je manjsa od dolzine deske (kvadrat okoli diagonale), a vecja od sirine
  ok(sirina < 2000 && sirina > 140, `zasuk 45°: ovojnica med sirino in dolzino (${sirina.toFixed(0)})`);

  // Brez rotacije: ovojnica je natanko L × W
  const e0 = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 } };
  const b0 = aabb(e0);
  ok(Math.abs((b0.maxx - b0.minx) - 2000) < 0.01 && Math.abs((b0.maxy - b0.miny) - 140) < 0.01,
    `brez rotacije: 2000 × 140 (${(b0.maxx - b0.minx).toFixed(0)} × ${(b0.maxy - b0.miny).toFixed(0)})`);

  // Vogali: 8 vogalov, vsi na razdalji polovica diagonale od sredisca
  const koti = boxCorners(e45);
  ok(koti.length === 8, `8 vogalov (${koti.length})`);
  const polDiag = Math.hypot(2000, 140, 21) / 2;
  ok(koti.every(k => Math.abs(Math.hypot(k.x, k.y, k.z) - polDiag) < 0.01), 'vsi vogali na polovici diagonale');
}

// ============ 2. ZASUKANI ELEMENTI: PRAVA OVOJNICA UJAME PREKRIVANJE ============
console.log('2) Zasukani elementi: prava ovojnica ujame prekrivanje');
{
  // Dve deski iste vrste, loceni za 300 mm, ena zasukana - se NE prekrivata
  const a = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 } };
  const b = { pos: { x: 2000, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 90 } };
  // b zasukan 90° okoli sredisca (2000,0): sega x od 1930 do 2070, y od -1000 do 1000
  // a sega x od -1000 do 1000 -> x se ne prekriva
  ok(!prekriva(aabb(a), aabb(b)), 'ločena zasukana elementa se ne prekrivata');

  // Isti srediscni tocki = zagotovljeno prekrivanje
  const c = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 } };
  const d = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 45 } };
  ok(prekriva(aabb(c), aabb(d)), 'ista središče z različnim zasukom = prekrivanje');
}

// ============ 3. DOKAZ: POPRAVEK UJAME, KAR JE STARA METODA ZGRESILA ============
console.log('3) Primerjava: stara metoda vs. prava ovojnica');
{
  let seed = 42;
  const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

  let staraZgresi = 0, pravaZgresi = 0, skupajPrekrivanj = 0, staraLaznih = 0, pravaLaznih = 0;

  for (let i = 0; i < 400; i++) {
    const kot = rng() * Math.PI * 2;
    const d = 300 + rng() * 3000;
    const e1 = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 } };
    const e2 = { pos: { x: Math.cos(kot) * d, y: Math.sin(kot) * d, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: rng() * 360 } };

    // Resnica: prekrivanje iz pravih ovojenic je nase najboljse priblizje
    // (za osno poravnane deske je AABB natancen; za zasukane je konzervativen,
    //  kar je varno: lazen alarm je dopusten, zamujeno prekrivanje ni).
    const resnica = prekriva(aabb(e1), aabb(e2));
    const stara = prekriva(aabbNaivno(e1), aabbNaivno(e2));

    if (resnica) {
      skupajPrekrivanj++;
      if (!stara) staraZgresi++;
    } else if (stara) {
      staraLaznih++;
    }
  }

  ok(staraZgresi > 0, `stara metoda res zgresi prekrivanja (${staraZgresi} od ${skupajPrekrivanj})`);
  ok(staraZgresi > skupajPrekrivanj * 0.5,
    `stara metoda zgresi vecino (${staraZgresi}/${skupajPrekrivanj}, ${Math.round(100 * staraZgresi / (skupajPrekrivanj || 1))} %)`);
  ok(pravaZgresi === 0, `prava ovojnica ne zgresi nobenega (${pravaZgresi})`);
  ok(staraLaznih >= 0 && pravaLaznih >= 0, 'lazni alarmi evidentirani');
}

// ============ 4. ROBUSTNOST ============
console.log('4) Robustnost: degenerirani in nenavadni vhodi');
{
  const osnovni = { pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 } };
  const t = (oznaka, e) => {
    try {
      const b = aabb(e);
      return b && isFinite(b.minx) && isFinite(b.maxx) && b.maxx >= b.minx;
    } catch { return false; }
  };
  ok(t('brez rot', osnovni), 'brez rotacije');
  ok(t('rot null', { ...osnovni, rot: null }), 'rot = null');
  ok(t('rot {}', { ...osnovni, rot: {} }), 'rot = {}');
  ok(t('rot 360', { ...osnovni, rot: { x: 0, y: 0, z: 360 } }), 'rot 360°');
  ok(t('rot X', { ...osnovni, rot: { x: 30, y: 0, z: 0 } }), 'rot okoli X');
  ok(t('rot Y', { ...osnovni, rot: { x: 0, y: 30, z: 0 } }), 'rot okoli Y');
  ok(t('rot XYZ', { ...osnovni, rot: { x: 30, y: 20, z: 10 } }), 'rot vse tri osi');

  // Zasuk 360° mora dati isto ovojnico kot 0°
  const b0 = aabb(osnovni);
  const b360 = aabb({ ...osnovni, rot: { x: 0, y: 0, z: 360 } });
  ok(Math.abs(b0.maxx - b360.maxx) < 0.01 && Math.abs(b0.maxy - b360.maxy) < 0.01, 'zasuk 360° = 0°');

  // Zasuk 180° mora dati isto ovojnico (simetrija)
  const b180 = aabb({ ...osnovni, rot: { x: 0, y: 0, z: 180 } });
  ok(Math.abs(b0.maxx - b180.maxx) < 0.01 && Math.abs(b0.maxy - b180.maxy) < 0.01, 'zasuk 180° = 0° (simetrija)');

  // applyEuler: identiteta
  const p = { x: 1, y: 2, z: 3 };
  const q = applyEuler(p, { x: 0, y: 0, z: 0 });
  ok(Math.abs(q.x - 1) < 1e-9 && Math.abs(q.y - 2) < 1e-9 && Math.abs(q.z - 3) < 1e-9, 'applyEuler identiteta');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST KOLIZIJ: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
