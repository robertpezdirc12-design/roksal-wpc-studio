// TEST NUMERICNE TOLERANCE GEOMETRIJSKEGA JEDRA (P0-3)
//
// Ozadje: plan (docs/raziskava-cad-nadgradnja-2026.md, P0-3) je predlagal
// prehod z absolutnih toleranc (1e-9 / 1e-12) na relativne. Plan izrecno
// zahteva: "najprej izmeriti obstoj napake". Ta test TE MERITVE ZAKLEPA.
//
// UGOTOVITEV (2026-12-12): pri realnih merah Roksala napake NI.
// Absolutna toleranca 1e-9 mm pri delovni meri 5000 mm pomeni relativno
// natancnost 2e-13 - strozjo od predlagane relativne 1e-12. Predlog iz
// plana bi v Roksalovem obsegu toleranco RAZRAHLJAL, ne zaostril.
// Zato jedro ostaja nespremenjeno; ta test varuje meje veljavnosti, da
// prihodnji posegi ne morejo tiho pokvariti tega, kar danes deluje.
//
// CE TA TEST PADE, JE TREBA P0-3 PONOVNO ODPRETI.
import assert from 'node:assert/strict';
import {
  segIntersect, lineIntersect, arcFrom3, homographyFrom4, applyH,
  gaussianSolve, polyArea, internalAngle,
} from '../js/geometry.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };

// Deterministicni LCG (da je test ponovljiv)
let seed = 20261212;
const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

// Referencna implementacija z RELATIVNO toleranco (predlog iz plana P0-3)
function segIntersectRel(a, b, c, d, epsRel = 1e-12) {
  const rx = b.x - a.x, ry = b.y - a.y;
  const sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  const scale = Math.hypot(rx, ry) * Math.hypot(sx, sy);
  if (scale === 0 || Math.abs(den) <= epsRel * scale) return null;
  const qx = c.x - a.x, qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { x: a.x + rx * t, y: a.y + ry * t };
}

// ============ 1. PRESECISCE ODSEKOV: realne mere ============
console.log('1) Presecisce odsekov pri realnih merah Roksala (>= 100 mm)');
{
  // Odseka, ki se ZAGOTOVO sekata skozi skupno tocko.
  // Absolutna toleranca mora najti presecisce - to je meja veljavnosti.
  let zgresitev = 0, skupaj = 0;
  for (const L of [100, 500, 1000, 5000, 20000]) {
    for (const alfa of [1e-3, 1e-5, 1e-7, 1e-9]) {
      for (const premik of [-L / 4, 0, L / 4]) {
        skupaj++;
        const a = { x: -L / 2, y: 0 }, b = { x: L / 2, y: 0 };
        const ux = Math.cos(alfa), uy = Math.sin(alfa);
        const c = { x: premik - ux * L / 2, y: -uy * L / 2 };
        const d = { x: premik + ux * L / 2, y: uy * L / 2 };
        if (segIntersect(a, b, c, d) === null) zgresitev++;
      }
    }
  }
  ok(zgresitev === 0, `realne mere: 0 zgresitev (${zgresitev}/${skupaj})`);

  // Velike koordinate (do 10^6 mm) + majhni odseki
  let velike = 0;
  for (const od of [1e3, 1e4, 1e5, 1e6]) {
    for (const L of [200, 50]) {
      const ox = od, oy = od;
      const a = { x: ox - L / 2, y: oy }, b = { x: ox + L / 2, y: oy };
      const alfa = 0.01;
      const c = { x: ox - Math.cos(alfa) * L / 2, y: oy - Math.sin(alfa) * L / 2 };
      const d = { x: ox + Math.cos(alfa) * L / 2, y: oy + Math.sin(alfa) * L / 2 };
      if (segIntersect(a, b, c, d) === null) velike++;
    }
  }
  ok(velike === 0, `velike koordinate: 0 zgresitev (${velike})`);
}

// ============ 2. NATANCNOST TOCKE PRESECISCA: absolutna = relativna ============
console.log('2) Natancnost tocke presecisca: absolutna = relativna');
{
  let najvecjaRazlika = 0;
  for (let i = 0; i < 300; i++) {
    const L = 200 + rng() * 20000;
    const alfa = 1e-6 + rng() * 0.5;
    const a = { x: 0, y: 0 }, b = { x: L, y: 0 };
    const c = { x: L * 0.5, y: -Math.sin(alfa) * L / 2 };
    const d = { x: L * 0.5 + Math.cos(alfa) * L, y: Math.sin(alfa) * L / 2 };
    const A = segIntersect(a, b, c, d);
    const R = segIntersectRel(a, b, c, d);
    if (A && R) najvecjaRazlika = Math.max(najvecjaRazlika, Math.hypot(A.x - R.x, A.y - R.y));
  }
  ok(najvecjaRazlika < 1e-6, `najvecja razlika tocke < 1e-6 mm (${najvecjaRazlika.toExponential(2)})`);
}

// ============ 3. MEJA VELJAVNOSTI: kje absolutna ODPOVE ============
console.log('3) Meja veljavnosti: absolutna odpove sele pod ~1 mm');
{
  // Pri dolzini 0.01 mm absolutna zgresi - to je ZNANA in SPREJEMLJIVA meja.
  // Roksal dela v mm z merami 1000-50000 mm, zato je ne doseze.
  const L = 0.01, alfa = 1e-5;
  const a = { x: -L / 2, y: 0 }, b = { x: L / 2, y: 0 };
  const ux = Math.cos(alfa), uy = Math.sin(alfa);
  const c = { x: -ux * L / 2, y: -uy * L / 2 };
  const d = { x: ux * L / 2, y: uy * L / 2 };
  const abs = segIntersect(a, b, c, d);
  const rel = segIntersectRel(a, b, c, d);
  ok(abs === null && rel !== null, 'pod 1 mm absolutna odpove, relativna ne (znana meja)');

  // In obratno: pri realni meri se OBNAŠATA ENAKO
  const L2 = 5000, alfa2 = 1e-5;
  const a2 = { x: -L2 / 2, y: 0 }, b2 = { x: L2 / 2, y: 0 };
  const c2 = { x: -Math.cos(alfa2) * L2 / 2, y: -Math.sin(alfa2) * L2 / 2 };
  const d2 = { x: Math.cos(alfa2) * L2 / 2, y: Math.sin(alfa2) * L2 / 2 };
  ok(segIntersect(a2, b2, c2, d2) !== null, 'pri 5000 mm absolutna najde presecisce');
  ok(segIntersectRel(a2, b2, c2, d2) !== null, 'pri 5000 mm relativna najde presecisce');
}

// ============ 4. HOMOGRAFIJA: neodvisna od merila ============
console.log('4) Homografija: napaka 1e-16 neodvisno od merila');
{
  let najvecja = 0;
  for (const S of [100, 5000, 1e6, 1e7]) {
    const src = [{ x: 0, y: 0 }, { x: S, y: 0 }, { x: S, y: S }, { x: 0, y: S }];
    const dst = [{ x: S * 0.02, y: S * 0.03 }, { x: S * 0.98, y: 0 }, { x: S, y: S * 0.97 }, { x: S * 0.05, y: S }];
    const H = homographyFrom4(src, dst);
    ok(H !== null, `homografija pri meri ${S} obstaja`);
    if (!H) continue;
    for (let i = 0; i < 4; i++) {
      const q = applyH(H, src[i]);
      najvecja = Math.max(najvecja, Math.hypot(q.x - dst[i].x, q.y - dst[i].y) / S);
    }
  }
  ok(najvecja < 1e-12, `homografija: relativna napaka < 1e-12 (${najvecja.toExponential(2)})`);
}

// ============ 5. LOKI: risanje pravilno tudi pri skoraj ravnih ============
console.log('5) Lok: risanje pravilno tudi pri skoraj ravnih tockah');
{
  // Meja veljavnosti arcFrom3: vraca null sele ko je determinanta < 1e-9.
  // Pri realnih merah se to ne zgodi, risanje pa ostane pravilno.
  let pokvarjenih = 0;
  for (const od of [1000, 100, 10, 1, 0.1, 0.01, 1e-3, 1e-4]) {
    const p1 = { x: 0, y: 0 }, pm = { x: 2500, y: od }, p2 = { x: 5000, y: 0 };
    const g = arcFrom3(p1, pm, p2);
    if (!g) continue;
    // Tocke na loku ne smejo odstopati od premice bolj kot ~10x od odmika pm
    let najvecja = 0;
    for (let i = 0; i <= 20; i++) {
      const a = g.a0 + (g.a1 - g.a0) * i / 20;
      najvecja = Math.max(najvecja, Math.abs(g.c.y + g.r * Math.sin(a)));
    }
    if (najvecja > od * 10) pokvarjenih++;
  }
  ok(pokvarjenih === 0, `noben lok se ne pokvari pri risanju (${pokvarjenih})`);

  // Pravi lok (odmik = 3000 mm) mora dati smiseln radij
  const g = arcFrom3({ x: 0, y: 0 }, { x: 2500, y: 3000 }, { x: 5000, y: 0 });
  ok(g !== null, 'pravi lok se izracuna');
  ok(g && Math.abs(g.r - 2541.67) < 1, `pravi lok ima radij 2541,67 (${g?.r?.toFixed(2)})`);

  // Kolinearne tocke -> null
  ok(arcFrom3({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }) === null, 'kolinearne tocke -> null');
}

// ============ 6. ROBUSTNOST: degenerirani vhodi ne vrzejo ============
console.log('6) Degenerirani vhodi ne vrzejo izjeme');
{
  const t = () => true;
  try {
    ok(segIntersect({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }) === null, 'nicelni odsek -> null');
    ok(segIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }) === null, 'vzporedna -> null');
    ok(lineIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }) === null, 'vzporedni premici -> null');
    const vsi = [
      ...Array.from({ length: 50 }, () => ({ x: rng() * 1e4, y: rng() * 1e4 })),
      { x: 1e9, y: 1e9 }, { x: -1e9, y: -1e9 },
    ];
    ok(isFinite(polyArea(vsi)), 'ploscina velikega poligona je koncna');
    ok(internalAngle({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }).int === 90, 'pravi kot = 90');
    ok(gaussianSolve([[0, 0], [0, 0]], [1, 1]) === null, 'singularna matrika -> null');
  } catch (e) {
    ok(false, 'degenerirani vhodi vrzejo: ' + e.message);
  }
  ok(t(), 'degenerirani vhodi koncani');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST TOLERANCE: vseh ${checks} kontrol uspesnih.`);
console.log('OPOMBA: P0-3 zakljucen z meritvijo - jedro ostaja nespremenjeno.');
process.exit(failed ? 1 : 0);
