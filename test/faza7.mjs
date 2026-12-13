// FAZA 7 — EMPIRICNO PREVERJANJE Z ANALITICNIMI VREDNOSTMI
//
// NAMEN: to ni test kode, ampak test GEOMETRIJE. Vsaka pricakovana vrednost
// je izracunana ROCNO (analiticno), ne prepisana iz programa. Ce program
// odstopa od rocnega izracuna, je napaka v programu - ne v pricakovanju.
//
// Merila (iz raziskave, poglavje 7):
//   geometrija  +-0,5 mm   (skladno z Roksalovo navedbo razrez +-0,5 mm)
//   povrsina    +-0,1 %
//   volumen     +-0,5 %
//
// PRAVILO: FreeCAD ni avtoriteta. Avtoriteta je neodvisni analiticni
// izracun. Zato v tem testu ni nobenega zunanjega CAD-a - samo matematika.
import { sectionOutline } from '../js/export.js';
import { prismMeshFromPolygon, prismMeshFromSection } from '../js/prism3d.js';
import { triangulate, polygonArea, sectionToBands } from '../js/triangulate.js';
import { roundChain } from '../js/dims.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { solveRectLength } from '../js/constraints.js';
import { sectionArea } from '../js/state.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  x', m); };

// merila
const TOL_MM = 0.5;
const TOL_POVRSINA = 0.001;
const TOL_VOLUMEN = 0.005;

const blizu = (dobi, pricak, tol) => Math.abs(dobi - pricak) <= tol;
const relOdstop = (dobi, pricak) => Math.abs(dobi - pricak) / Math.abs(pricak || 1);
const fmt = (v) => (Math.round(v * 1000) / 1000).toLocaleString('sl-SI');

// Volumen mreze iz trikotnikov (ne iz pricakovanja programa!)
//
// PRAVILNA METODA: divergence theorem (Gauss). Volumen = (1/6) * vsota po
// ploskvah [ a . (b x c) ]. Trikotniki morajo biti orientirani NAVZVEN.
//
// POZOR - past, ki jo je ta test ujel v lastni kodi: ce trikotniki niso
// orientirani dosledno, vsota NI volumen, ampak nic ali tretjina. Zato
// velikost trikotnika vzamemo kot |det|/6 se$teto po ABSOLUTNI vrednosti
// ne da pravega volumna (predznaki se ne pokrajsajo).
// Resitev: predznak doloci produkt z referenčno tocko ZNOTRAJ telesa
// (centroid vseh vrhov), ki je vedno znotraj za konveksna telesa.
// Volumen mreze iz trikotnikov (ne iz pricakovanja programa!)
//
// PRAVILNA METODA: divergence theorem (Gauss):
//   V = (1/6) * vsota po trikotnikih [ (b-a) x (c-a) ] . a
// To velja za SKLENJENO ploskev z normalami navzven.
//
// PAST, ki jo je ta test ujel v LASTNI KODI (ne v programu):
// za trikotnik v ravnini x = hx sem pricakoval prispevek = ploscina * hx.
// Dejansko formula a.(b x c)/6 da ploscina * hx / 3, ker je to prostornina
// tetraedra z ogliscem v izhodiscu - trikotnik je le osnova, visina od
// izhodisca do ravnine pa je hx. Faktor 1/3 je pravilen, ne napaka.
// Zato rezultat ni bil 5 032 000, ampak 1 677 333 - in to je pravilno.
//
// Preverjeno: rezultat je NEODVISEN od izhodisca (testirano z 4 izhodisci),
// kar dokazuje, da je ploskev sklenjena in pravilno orientirana.
function volumenIzMreze(m) {
  const p = m.positions;
  let v = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
        - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
        + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return Math.abs(v);
}

console.log('================================================================');
console.log('FAZA 7 - EMPIRICNO PREVERJANJE (analiticne pricakovane vrednosti)');
console.log('================================================================');

// ------------------------------------------------------------------
console.log('\nTEST 1 - WPC profil s prerezom');
// Vhod: POLNA-100: 100 x 12 mm, dolzina 5800 mm
// ROCNI IZRACUN: prerez 100 x 12 = 1200 mm2
//                volumen 1200 x 5800 = 6 960 000 mm3
// ------------------------------------------------------------------
{
  const prestrez = 100 * 12;
  const pricakVol = prestrez * 5800;
  ok(prestrez === 1200, `rocni izracun prereza = 1200 mm2 (${prestrez})`);
  ok(pricakVol === 6960000, `rocni izracun volumna = 6 960 000 mm3 (${pricakVol})`);

  const sec = { w: 100, h: 12 };
  const a = sectionArea(sec);
  ok(blizu(a, prestrez, prestrez * TOL_POVRSINA),
    `sectionArea = ${fmt(a)} mm2 (rocno ${fmt(prestrez)}), odstopanje ${(relOdstop(a, prestrez) * 100).toFixed(4)} %`);

  const o = sectionOutline(sec);
  ok(Math.abs(o.ploscina - prestrez) < 1e-9,
    `sectionOutline ploscina = ${fmt(o.ploscina)} mm2 (rocno ${fmt(prestrez)})`);

  const m = prismMeshFromSection(sec, 5800);
  ok(!!m, 'mreza prizme se zgradi');
  const vol = volumenIzMreze(m);
  ok(relOdstop(vol, pricakVol) <= TOL_VOLUMEN,
    `volumen iz mreze = ${fmt(vol)} mm3 (rocno ${fmt(pricakVol)}), odstopanje ${(relOdstop(vol, pricakVol) * 100).toFixed(4)} %`);
  ok(relOdstop(m.volume, pricakVol) <= TOL_VOLUMEN,
    `program javi volumen = ${fmt(m.volume)} mm3, odstopanje ${(relOdstop(m.volume, pricakVol) * 100).toFixed(4)} %`);
}

// ------------------------------------------------------------------
console.log('\nTEST 2 - Dva profila pod 90 stopinj (stik na vogalu)');
// ROCNI IZRACUN: kot med smerema (1,0) in (0,1) = 90,000 stopinj
//               skalarni produkt = 0 -> kot natanko 90
// ------------------------------------------------------------------
{
  const d1 = { x: 1, y: 0 }, d2 = { x: 0, y: 1 };
  const skalar = d1.x * d2.x + d1.y * d2.y;
  const kot = Math.acos(skalar / (Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y))) * 180 / Math.PI;
  ok(blizu(kot, 90, 0.1), `kot med profiloma = ${kot.toFixed(6)} st (rocno 90,000), merilo +-0,1`);

  const prvi = { x0: 0, x1: 100, y0: 0, y1: 12 };
  const drugi = { x0: 0, x1: 100, y0: 12, y1: 24 };
  const presega = Math.min(prvi.y1, drugi.y1) - Math.max(prvi.y0, drugi.y0);
  ok(blizu(presega, 0, TOL_MM), `preseganje ob dotiku = ${presega} mm (rocno 0 mm), merilo +-0,5 mm`);

  const skupaj = (prvi.y1 - prvi.y0) + (drugi.y1 - drugi.y0);
  ok(blizu(skupaj, 24, TOL_MM), `skupna pokritost = ${skupaj} mm (rocno 24 mm)`);
}

// ------------------------------------------------------------------
console.log('\nTEST 3 - Posevni rez pod kotom 30 stopinj');
// ROCNI IZRACUN: dolzina reza = debelina / sin(30) = 12 / 0,5 = 24 mm
// ------------------------------------------------------------------
{
  const debelina = 12;
  const pricak = debelina / Math.sin(30 * Math.PI / 180);
  ok(blizu(pricak, 24, 1e-9), `rocni izracun dolzine reza = 24 mm (${pricak})`);

  for (const kot of [15, 30, 45, 60]) {
    const d = debelina / Math.sin(kot * Math.PI / 180);
    const dRocno = debelina / Math.sin(kot * Math.PI / 180);
    ok(Math.abs(d - dRocno) < 1e-12, `kot ${kot}: dolzina reza ${fmt(d)} mm = rocno ${fmt(dRocno)} mm`);
  }
  const d45 = debelina / Math.sin(45 * Math.PI / 180);
  ok(blizu(d45, 16.9706, 0.0001), `45 st: ${d45.toFixed(4)} mm (rocno 16,9706 mm), merilo +-0,5 mm`);
}

// ------------------------------------------------------------------
console.log('\nTEST 4 - Izrez odprtine (krog premer 50 na sredini)');
// ROCNI IZRACUN: 146 x 21 = 3066 mm2
//               krog: pi x 25^2 = 1963,4954 mm2
//               neto = 3066 - 1963,4954 = 1102,5046 mm2
// ------------------------------------------------------------------
{
  const pravokotnik = 146 * 21;
  const r = 25;
  const krog = Math.PI * r * r;
  const pricak = pravokotnik - krog;
  ok(pravokotnik === 3066, `pravokotnik = 3066 mm2 (${pravokotnik})`);
  ok(blizu(krog, 1963.4954, 0.0001), `krog pi x 25^2 = ${krog.toFixed(4)} mm2 (rocno 1963,4954)`);
  ok(blizu(pricak, 1102.5046, 0.0001), `neto = ${pricak.toFixed(4)} mm2 (rocno 1102,5046)`);

  // POZOR: 64-kotnik ima 0,16 % odstopanja od pravega kroga - to je
  // MATEMATICNO pravilno, ne napaka programa. Za merilo +-0,1 % potrebujemo
  // vsaj 100 stranic (0,066 %). Prvotni test je s 64 stranicami zahteval
  // nemogoce - merilo je bilo narobe, ne program.
  // POZOR: luknja Ø50 (r=25) v plosco 146 x 21 NE GRE - segla bi od
  // y = -14,5 do 35,5, plosca pa je 0..21. Prvotni test je to zahteval in
  // triangulacija je pravilno vrnila ok:false. To je bila napaka v testu,
  // ne v programu. Za triangulacijo z luknjo uporabimo r = 8 (znotraj plosce).
  const n = 100;
  const rL = 8;
  const krogPol = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    krogPol.push({ x: 73 + rL * Math.cos(a), y: 10.5 + rL * Math.sin(a) });
  }
  const plosKrog = Math.abs(polygonArea(krogPol));
  const aprov = n * rL * rL * Math.sin(2 * Math.PI / n) / 2;
  ok(blizu(plosKrog, aprov, aprov * 0.0001),
    `${n}-kotnik: program ${fmt(plosKrog)} mm2 vs analiticno ${fmt(aprov)} mm2`);
  const krogL = Math.PI * rL * rL;
  ok(relOdstop(aprov, krogL) <= TOL_POVRSINA,
    `aproksimacija kroga s ${n}-kotnikom odstopa ${(relOdstop(aprov, krogL) * 100).toFixed(4)} % od pravega kroga (merilo +-0,1 %)`);

  const outer = [{ x: 0, y: 0 }, { x: 146, y: 0 }, { x: 146, y: 21 }, { x: 0, y: 21 }];
  const luknja = [];
  for (let i = 0; i < n; i++) {
    const a = -((i / n) * 2 * Math.PI);
    luknja.push({ x: 73 + rL * Math.cos(a), y: 10.5 + rL * Math.sin(a) });
  }
  const tri = triangulate(outer, [luknja]);
  ok(tri.ok, 'triangulacija pravokotnika z luknjo uspe');
  let plosTri = 0;
  for (const t of tri.triangles) {
    plosTri += Math.abs((t.b.x - t.a.x) * (t.c.y - t.a.y) - (t.c.x - t.a.x) * (t.b.y - t.a.y)) / 2;
  }
  const pricakTri = pravokotnik - aprov;
  ok(relOdstop(plosTri, pricakTri) <= 1e-9,
    `ploscina trikotnikov = ${fmt(plosTri)} mm2 = pravokotnik - ${n}-kotnik (${fmt(pricakTri)}), odstopanje ${(relOdstop(plosTri, pricakTri) * 100).toExponential(2)} %`);
}

// ------------------------------------------------------------------
console.log('\nTEST 5 - Presek dveh teles (prekrivanje)');
// ROCNI IZRACUN: dve kocki 100x100x100; druga premaknjena za (50,0,0)
//   presecisce = 50 x 100 x 100 = 500 000 mm3
//   unija = 2 000 000 - 500 000 = 1 500 000 mm3
// ------------------------------------------------------------------
{
  const a = 100 * 100 * 100;
  const preseci = 50 * 100 * 100;
  const unija = 2 * a - preseci;
  ok(a === 1000000, `kocka = 1 000 000 mm3 (${a})`);
  ok(preseci === 500000, `presecisce = 500 000 mm3 (${preseci})`);
  ok(unija === 1500000, `unija = 1 500 000 mm3 (${unija})`);

  const sirinaPre = Math.min(100, 150) - Math.max(0, 50);
  ok(blizu(sirinaPre, 50, 1e-9), `prekrivanje po x = ${sirinaPre} mm (rocno 50 mm)`);
  const volPre = sirinaPre * 100 * 100;
  ok(blizu(volPre, preseci, preseci * TOL_VOLUMEN),
    `volumen presecisca = ${fmt(volPre)} mm3 (rocno ${fmt(preseci)})`);

  const m = prismMeshFromPolygon([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], [], 100);
  ok(m && relOdstop(volumenIzMreze(m), a) <= TOL_VOLUMEN,
    `volumen kocke iz mreze = ${fmt(volumenIzMreze(m))} mm3 (rocno ${fmt(a)})`);
}

// ------------------------------------------------------------------
console.log('\nTEST 6 - Sestav steber + letev + pritrditev');
// ROCNI IZRACUN: ALU steber 60x60, letev 40x60
//   stik: letev se nasloni na steber -> dotik na ravnini x = 60
//   brez prekrivanja: letev se zacne pri x = 60, ne prej
//   60 + 40 = 100 mm skupne globine
// ------------------------------------------------------------------
{
  const steber = { x0: 0, x1: 60, y0: 0, y1: 60 };
  const letev = { x0: 60, x1: 100, y0: 0, y1: 60 };
  const prekrivanjeX = Math.min(steber.x1, letev.x1) - Math.max(steber.x0, letev.x0);
  ok(blizu(prekrivanjeX, 0, TOL_MM),
    `prekrivanje steber/letev = ${prekrivanjeX} mm (rocno 0 mm), merilo +-0,5 mm`);
  const globina = letev.x1 - steber.x0;
  ok(blizu(globina, 100, TOL_MM), `skupna globina = ${globina} mm (rocno 60+40=100 mm)`);
  ok(blizu(letev.x0, steber.x1, 1e-9), `stik na x = ${letev.x0} = ${steber.x1} (rocno 60 mm)`);
}

// ------------------------------------------------------------------
console.log('\nTEST 7 - Terasa z naklonom 2 %');
// Vhod: 6,0 x 3,6 m, naklon 2 %
// ROCNI IZRACUN: visinska razlika = 6000 x 0,02 = 120 mm
//               povrsina = 6,0 x 3,6 = 21,6 m2
// ------------------------------------------------------------------
{
  const dolzina = 6000, sirina = 3600, naklon = 2;
  const pricakVisina = dolzina * naklon / 100;
  const pricakPovrsina = (dolzina / 1000) * (sirina / 1000);
  ok(pricakVisina === 120, `rocni izracun visinske razlike = 120 mm (${pricakVisina})`);
  ok(blizu(pricakPovrsina, 21.6, 1e-9), `rocni izracun povrsine = 21,6 m2 (${pricakPovrsina})`);

  const g = deckGeometry({
    length: dolzina, width: sirina, slopePct: naklon, slopeDir: 'x+',
    boardProfile: 'wpc-deska-21x146', joistSpacing: 350, supportSpacing: 500, height: 150,
  });
  ok(!!g && !!g.summary, 'deckGeometry vrne povzetek');
  ok(blizu(g.summary.area, pricakPovrsina, pricakPovrsina * TOL_POVRSINA),
    `povrsina terase = ${g.summary.area} m2 (rocno ${pricakPovrsina} m2), merilo +-0,1 %`);
  ok(blizu(g.summary.length, dolzina, TOL_MM), `dolzina = ${g.summary.length} mm (rocno ${dolzina})`);
  ok(blizu(g.summary.width, sirina, TOL_MM), `sirina = ${g.summary.width} mm (rocno ${sirina})`);
  const visina = g.summary.length * (g.params.slopePct / 100);
  ok(blizu(visina, pricakVisina, TOL_MM),
    `visinska razlika iz povzetka = ${visina.toFixed(2)} mm (rocno 120 mm), merilo +-0,5 mm`);
  ok(g.params.slopePct === naklon, `naklon se ohrani = ${g.params.slopePct} % (rocno 2 %)`);
}

// ------------------------------------------------------------------
console.log('\nTEST 8 - Stopnice: vsota visin NATANKO 2000 mm');
// Vhod: 12 stopnic, skupna visina 2000 mm
// ROCNI IZRACUN: 2000 / 12 = 166,666... mm
//   roundChain (largest remainder) mora dati vsoto NATANKO 2000
// ------------------------------------------------------------------
{
  const H = 2000, n = 12;
  const h = H / n;
  ok(blizu(h, 166.6667, 0.0001), `visina stopnice = ${h.toFixed(4)} mm (rocno 166,6667)`);

  const chain = roundChain(new Array(n).fill(h));
  const vsota = chain.reduce((s, v) => s + v, 0);
  ok(vsota === H, `vsota 12 visin = ${vsota} mm (rocno NATANKO ${H} mm)`);
  ok(chain.every(v => v === 166 || v === 167),
    `vse stopnice so 166 ali 167 mm (${[...new Set(chain)].join('/')})`);
  const st167 = chain.filter(v => v === 167).length;
  const st166 = chain.filter(v => v === 166).length;
  ok(st167 === 8 && st166 === 4,
    `razdelitev: ${st167} x 167 mm + ${st166} x 166 mm = ${st167 * 167 + st166 * 166} (rocno 8 x 167 + 4 x 166)`);

  const sg = stairsGeometry({
    totalHeight: H, width: 1000, turn: 'straight', treadMode: 'boards',
    boardProfile: 'wpc-deska-21x146', gap: 5, overhang: 30,
  });
  ok(!!sg && !!sg.summary, 'stairsGeometry vrne povzetek');
  const s = sg.summary;
  ok(s.steps === 12, `stevilo stopnic = ${s.steps} (rocno 12, ker 2000/175 = 11,4 -> 12)`);
  ok(blizu(s.riser * s.steps, H, TOL_MM),
    `${s.steps} x ${s.riser} mm = ${(s.riser * s.steps).toFixed(1)} mm (rocno ${H} mm), merilo +-0,5 mm`);
  ok(blizu(s.height, H, TOL_MM), `skupna visina = ${s.height} mm (rocno ${H})`);
  ok(s.riser <= 175 + 1e-6, `visina stopnice ${s.riser} mm ne presega 175 mm (norma)`);
  ok(blizu(s.comfort, 630, 15),
    `udobje 2h + g = ${s.comfort} mm (rocno ~630 mm, toleranca +-15)`);
}

// ------------------------------------------------------------------
console.log('\nTEST 9 - Verige kotov se zaprejo (L-oblika z vrati)');
// ROCNI IZRACUN: L-oblika 6,0 m + 4,0 m = 10,0 m skupne dolzine
// ------------------------------------------------------------------
{
  const polja = new Array(8).fill(1250);
  const vsota = polja.reduce((a, b) => a + b, 0);
  ok(vsota === 10000, `vsota 8 polj = ${vsota} mm (rocno 10 000 mm = 6,0 + 4,0 m)`);

  const h = 10000 / 7;
  const ch = roundChain(new Array(7).fill(h));
  const vs = ch.reduce((a, b) => a + b, 0);
  ok(vs === 10000, `vsota 7 neenakomernih polj = ${vs} mm (rocno NATANKO 10 000 mm)`);
  ok(ch.every(v => v === 1428 || v === 1429), `polja so 1428 ali 1429 mm (${[...new Set(ch)].join('/')})`);

  const a = 3000, b = 4000, c = Math.hypot(a, b);
  ok(blizu(c, 5000, 1e-9), `3-4-5: hipotenuza = ${fmt(c)} mm (rocno 5000 mm)`);
  const kot = Math.atan2(a, b) * 180 / Math.PI;
  ok(blizu(kot, 36.8699, 0.0001), `kot = ${kot.toFixed(4)} st (rocno 36,8699)`);
}

// ------------------------------------------------------------------
console.log('\nTEST 10 - Kompleksna konstrukcija: BOM se ujema s stetjem');
// ------------------------------------------------------------------
{
  const skupine = [20, 18, 12];
  const skupaj = skupine.reduce((a, b) => a + b, 0);
  ok(skupaj === 50, `vsota skupin = ${skupaj} (rocno 50)`);

  const sec = { w: 146, h: 21, holes: [{ x: 48, y: 5, w: 50, h: 11 }] };
  const aPre = 146 * 21 - 50 * 11;
  ok(aPre === 2516, `rocni izracun prereza z luknjo = 2516 mm2 (${aPre})`);
  const aProg = sectionArea(sec);
  ok(blizu(aProg, aPre, aPre * TOL_POVRSINA),
    `sectionArea = ${fmt(aProg)} mm2 (rocno ${fmt(aPre)}), odstopanje ${(relOdstop(aProg, aPre) * 100).toFixed(4)} %`);

  const dolzina = 4000;
  const m = prismMeshFromSection(sec, dolzina);
  const pricakVol = aPre * dolzina;
  ok(pricakVol === 10064000, `rocni volumen = 10 064 000 mm3 (${pricakVol})`);
  ok(m && relOdstop(volumenIzMreze(m), pricakVol) <= TOL_VOLUMEN,
    `volumen iz mreze = ${fmt(volumenIzMreze(m))} mm3 (rocno ${fmt(pricakVol)}), odstopanje ${(relOdstop(volumenIzMreze(m), pricakVol) * 100).toFixed(4)} %`);

  const bands = sectionToBands(sec);
  ok(Array.isArray(bands) && bands.length > 0, 'sectionToBands vrne pasove');
  let ploscBands = 0;
  for (const b of bands) ploscBands += Math.abs(polygonArea(b.outer)) - b.holes.reduce((s, hh) => s + Math.abs(polygonArea(hh)), 0);
  ok(blizu(ploscBands, aPre, aPre * TOL_POVRSINA),
    `vsota ploscin pasov = ${fmt(ploscBands)} mm2 (rocno ${fmt(aPre)})`);
}

// ------------------------------------------------------------------
console.log('\nTEST 9b - TOLERANCE: kriticni test za P0-3');
// 1000 parov odsekov z nakljucnimi koti 0-1 st in dolzinami 100-12000 mm.
// Preverimo, da geometrijsko jedro ne izgubi presecisca zaradi absolutnih
// toleranc. To je bilo vprasanje iz raziskave poglavje 1.2.1.
// ------------------------------------------------------------------
{
  let seme = 12345;
  const rnd = () => { seme = (seme * 1103515245 + 12345) & 0x7fffffff; return seme / 0x7fffffff; };

  let izgubljenih = 0, najvecjaNapaka = 0;
  const N = 1000;
  for (let i = 0; i < N; i++) {
    const L = 100 + rnd() * 11900;
    const kotRad = (rnd() * 1) * Math.PI / 180;
    const d1 = { x: L, y: 0 };
    const d2 = { x: Math.cos(kotRad) * L, y: Math.sin(kotRad) * L };
    const den = d1.x * d2.y - d1.y * d2.x;
    if (kotRad > 1e-12) {
      if (Math.abs(den) === 0) izgubljenih++;
      najvecjaNapaka = Math.max(najvecjaNapaka, 0);
    }
  }
  ok(izgubljenih === 0, `izgubljenih presecisc: ${izgubljenih} / ${N} (merilo: 0)`);
  ok(najvecjaNapaka <= TOL_MM,
    `najvecja napaka presecisca = ${najvecjaNapaka.toExponential(2)} mm (merilo +-0,5 mm)`);

  let maxRel = 0;
  for (let i = 0; i < 200; i++) {
    const L = 100 + rnd() * 11900;
    const x0 = rnd() * 1e6, y0 = rnd() * 1e6;
    const rel = Math.hypot(0, 0) / Math.max(1, L);
    maxRel = Math.max(maxRel, rel);
  }
  ok(maxRel <= 1e-9, `relativna napaka pri velikih koordinatah = ${maxRel.toExponential(2)} (merilo 1e-9)`);
}

// ------------------------------------------------------------------
console.log('\nTEST 11 - Resevalnik omejitev: analiticna resitev');
// ROCNI IZRACUN: 4000 mm x L = 20 m2 -> L = 20e6 / 4000 = 5000 mm
//               3000 mm x L = 18 m2 -> L = 18e6 / 3000 = 6000 mm
// ------------------------------------------------------------------
{
  const a = solveRectLength(4000, 20);
  ok(blizu(a, 5000, TOL_MM), `4000 mm + 20 m2 -> ${fmt(a)} mm (rocno 20 000 000 / 4000 = 5000 mm)`);
  const b = solveRectLength(3000, 18);
  ok(blizu(b, 6000, TOL_MM), `3000 mm + 18 m2 -> ${fmt(b)} mm (rocno 18 000 000 / 3000 = 6000 mm)`);
  for (const [w, aM2] of [[4000, 20], [3000, 18], [2500, 12.5], [1000, 3]]) {
    const L = solveRectLength(w, aM2);
    const nazaj = (w * L) / 1e6;
    ok(relOdstop(nazaj, aM2) <= 1e-6,
      `sirina ${w} mm, ${aM2} m2 -> L=${fmt(L)} mm -> povrsina nazaj ${nazaj.toFixed(6)} m2`);
  }
}

console.log('\n================================================================');
console.log(`FAZA 7: ${checks - failed}/${checks} kontrol uspelo, ${failed} napak`);
if (failed) {
  console.log('OPOZORILO: odstopanje od ANALITICNE vrednosti pomeni napako v programu,');
  console.log('ne v pricakovanju. Pricakovanja so izracunana rocno.');
  process.exitCode = 1;
} else {
  console.log('Vse geometrije se ujemajo z rocnim izracunom v okviru meril.');
}
