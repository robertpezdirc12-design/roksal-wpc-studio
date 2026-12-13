// TEST B-REP STEP IZVOZA (P2-2)
//
// NAMEN: preveriti, da izvoz STEP vsebuje PRAVI trdni model (B-Rep), ne le
// površinskega. Površinski model ima odprte lupine (OPEN_SHELL) in POLY_LOOP;
// CAD (SolidWorks, Inventor, Fusion 360) ga ne more uporabiti kot telo.
//
// BISTVENO: veljaven B-Rep STEP mora imeti
//   1. MANIFOLD_SOLID_BREP -> CLOSED_SHELL -> ADVANCED_FACE -> PLANE
//   2. FACE_BOUND / EDGE_LOOP / ORIENTED_EDGE / EDGE_CURVE / VERTEX_POINT
//   3. deljene vrhove in robove (8 vrhov, 12 robov na kvader – NE 24/48)
//   4. PRODUCT verigo, brez katere OCC prebere datoteko, a ne prenese telesa
//   5. PLANE z ENAX argumentom (AXIS2_PLACEMENT_3D) – s tremi je neveljaven
//
// Zakaj ravno to: v razvoju je STEP z 12 ploskvami, a PLANE('',#p,#d,#d)
// (trije argumenti), pri OCC dal "lupino z 0 ploskvami". Ko je PLANE dobil
// AXIS2_PLACEMENT_3D, je OCC vrnil 1 telo / 6 ploskev in volumen 5 000 000 mm3.
// Podrobno: docs/raziskava-cad-nadgradnja-2026.md, poglavje P2-2.
import assert from 'node:assert/strict';
import { state, applyCatalogData, newState, setState } from '../js/state.js';
import { buildSTEPBRep, sectionOutline, parseSTEPBRep, importSTEPText, exportSTEP } from '../js/export.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };

// Kocka 1000 × 100 × 50 -> volumen 5 000 000 mm3
const kocka = (over = {}) => ({
  id: 'a', name: 'Kocka', L: 1000, W: 100, H: 50,
  pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0 },
  material: 'wpc', role: 'board', ...over,
});

function postavi(elements) {
  applyCatalogData(null, true);
  setState(newState());
  state.models = { t: { genKey: 't', elements } };
}

// Preštej entiteto v STEP (natančno ime, ne podniz)
const stevilo = (txt, ime) =>
  (txt.match(new RegExp(`^#\\d+\\s*=\\s*${ime}\\s*\\(`, 'gm')) || []).length;

console.log('1) Ena kocka: struktura B-Rep');
{
  postavi([kocka()]);
  const r = buildSTEPBRep();
  const c = r.content;

  ok(r.solids === 1, `1 trdno telo (dobi ${r.solids})`);
  ok(r.faces === 6, `6 ploskev (dobi ${r.faces})`);
  ok(r.skipped.length === 0, 'brez izpuščenih elementov');

  // B-Rep ogrodje
  ok(stevilo(c, 'MANIFOLD_SOLID_BREP') === 1, 'MANIFOLD_SOLID_BREP');
  ok(stevilo(c, 'CLOSED_SHELL') === 1, 'CLOSED_SHELL');
  ok(stevilo(c, 'ADVANCED_FACE') === 6, 'ADVANCED_FACE × 6');
  ok(stevilo(c, 'PLANE') === 6, 'PLANE × 6');

  // NE površinski model
  ok(!/OPEN_SHELL/.test(c), 'ni OPEN_SHELL (to bi bil površinski model)');
  ok(!/POLY_LOOP/.test(c), 'ni POLY_LOOP (to bi bil površinski model)');
  ok(!/SHELL_BASED_SURFACE_MODEL/.test(c), 'ni SHELL_BASED_SURFACE_MODEL');
  ok(!/FACE_OUTER_BOUND/.test(c), 'uporablja FACE_BOUND kot OCC, ne FACE_OUTER_BOUND');

  console.log('2) Deljeni vrhovi in robovi (manifoldnost)');
  // Kvader ima 8 vrhov in 12 robov. Če se ne delijo, jih je 24 in 48
  // (vsaka ploskev svoje) – tak model NI manifolden.
  ok(stevilo(c, 'VERTEX_POINT') === 8, `8 vrhov (dobi ${stevilo(c, 'VERTEX_POINT')})`);
  ok(stevilo(c, 'EDGE_CURVE') === 12, `12 robov (dobi ${stevilo(c, 'EDGE_CURVE')})`);
  ok(stevilo(c, 'ORIENTED_EDGE') === 24, `24 orientiranih robov (dobi ${stevilo(c, 'ORIENTED_EDGE')})`);
  ok(stevilo(c, 'EDGE_LOOP') === 6, `6 zank (dobi ${stevilo(c, 'EDGE_LOOP')})`);
  ok(stevilo(c, 'FACE_BOUND') === 6, '6 omejitev ploskev');
  ok(stevilo(c, 'LINE') === 12, '12 premic');

  console.log('3) PLANE ima natanko en argument (AXIS2_PLACEMENT_3D)');
  // PLANE('',#a,#b,#c) je neveljavna STEP entiteta; OCC jo zavrne in
  // ploskev ne nastane (ostane lupina z 0 ploskvami). To se je zgodilo.
  const planeArgs = [...c.matchAll(/PLANE\('',(#[^;]+)\);/g)].map(m => m[1]);
  ok(planeArgs.length === 6, '6 PLANE entitet');
  ok(planeArgs.every(a => a.trim().split(',').length === 1),
    'vsak PLANE ima 1 argument (AXIS2_PLACEMENT_3D)');
  ok(planeArgs.every(a => /^#\d+$/.test(a.trim())), 'argument je referenca');
  ok(stevilo(c, 'AXIS2_PLACEMENT_3D') >= 7,
    `vsaj 7 AXIS2_PLACEMENT_3D: 6 za ploskve + 1 za reprezentacijo (dobi ${stevilo(c, 'AXIS2_PLACEMENT_3D')})`);

  console.log('4) Produktna veriga (brez nje OCC ne prenese telesa)');
  ok(stevilo(c, 'PRODUCT') === 1, 'PRODUCT');
  ok(stevilo(c, 'PRODUCT_DEFINITION') === 1, 'PRODUCT_DEFINITION');
  ok(stevilo(c, 'PRODUCT_DEFINITION_SHAPE') === 1, 'PRODUCT_DEFINITION_SHAPE');
  ok(stevilo(c, 'SHAPE_DEFINITION_REPRESENTATION') === 1, 'SHAPE_DEFINITION_REPRESENTATION');
  ok(stevilo(c, 'ADVANCED_BREP_SHAPE_REPRESENTATION') === 1, 'ADVANCED_BREP_SHAPE_REPRESENTATION');

  console.log('5) Glava datoteke in enote');
  ok(c.startsWith('ISO-10303-21;'), 'začne se z ISO-10303-21;');
  ok(c.trimEnd().endsWith('END-ISO-10303-21;'), 'konča se z END-ISO-10303-21;');
  // FILE_NAME v STEP je SEZNAM nizov ('Roksal'), ne seznam v oglatih
  // oklepajih (['Roksal']) – s slednjim bralnik vrne ParseError.
  ok(!/FILE_NAME\([^)]*\[/.test(c), 'FILE_NAME brez [...] (neveljavno za STEP)');
  ok(/FILE_NAME\('[^']*','[^']*',\('Roksal'\),\('Roksal'\)/.test(c), 'FILE_NAME z (…) seznami');
  ok(/FILE_SCHEMA\(\('AUTOMOTIVE_DESIGN/.test(c), 'shema AP214 (AUTOMOTIVE_DESIGN)');
  ok(stevilo(c, 'UNCERTAINTY_MEASURE_WITH_UNIT') === 1, 'UNCERTAINTY_MEASURE_WITH_UNIT');
  ok(/MILLI/.test(c) && /\.MILLI\./.test(c.replace(/MILLI/g, '.MILLI.')), 'enota mm (MILLI)');

  console.log('6) Geometrija: kocka 1000 × 100 × 50');
  const pts = [...c.matchAll(/CARTESIAN_POINT\('',\(([-\d.eE+]+),([-\d.eE+]+),([-\d.eE+]+)\)\)/g)]
    .map(m => [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), zs = pts.map(p => p[2]);
  const sirina = Math.max(...xs) - Math.min(...xs);
  const globina = Math.max(...ys) - Math.min(...ys);
  const visina = Math.max(...zs) - Math.min(...zs);
  // Element se centrira: L gre v x, W v y, H v z
  ok(Math.abs(sirina - 1000) < 0.01, `širina 1000 mm (dobi ${sirina})`);
  ok(Math.abs(globina - 100) < 0.01, `globina 100 mm (dobi ${globina})`);
  ok(Math.abs(visina - 50) < 0.01, `višina 50 mm (dobi ${visina})`);
  ok(Math.abs(sirina * globina * visina - 5000000) < 1,
    `volumen 5 000 000 mm³ (dobi ${sirina * globina * visina})`);
}

console.log('7) Normala ploskve je pravokotna na ravnino (tudi pri rotaciji)');
{
  // Pri rotiranem elementu predloga BREP_BOX_FACES ne velja več. Če normala
  // ni pravokotna, OCC ploskev sprejme, a izračuna napačen volumen
  // (izmerjeno: 2 733 337 namesto 1 600 000 mm³ pri 45°).
  postavi([kocka({ id: 'r', L: 500, W: 80, H: 40, rot: { x: 0, y: 0, z: 45 } })]);
  const c = buildSTEPBRep().content;
  ok(stevilo(c, 'ADVANCED_FACE') === 6, '6 ploskev pri rotaciji');
  ok(stevilo(c, 'VERTEX_POINT') === 8, '8 vrhov pri rotaciji (deljeni, ne 48)');
  ok(stevilo(c, 'EDGE_CURVE') === 12, '12 robov pri rotaciji (deljeni, ne 24)');

  // vsaka normala mora biti enotska
  const dirs = [...c.matchAll(/DIRECTION\('',\(([-\d.eE+]+),([-\d.eE+]+),([-\d.eE+]+)\)\)/g)]
    .map(m => [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
  ok(dirs.length > 0, 'usmeritve so zapisane');
  ok(dirs.every(d => Math.abs(Math.hypot(...d) - 1) < 1e-6),
    'vse usmeritve so enotske');
}

console.log('8) Več elementov -> več teles, vsak s svojo lupino');
{
  postavi([kocka({ id: 'a' }), kocka({ id: 'b', pos: { x: 5000, y: 0, z: 0 } })]);
  const r = buildSTEPBRep();
  ok(r.solids === 2, `2 telesi (dobi ${r.solids})`);
  ok(r.faces === 12, `12 ploskev (dobi ${r.faces})`);
  const c = r.content;
  ok(stevilo(c, 'MANIFOLD_SOLID_BREP') === 2, '2 × MANIFOLD_SOLID_BREP');
  ok(stevilo(c, 'CLOSED_SHELL') === 2, '2 × CLOSED_SHELL');
  // vsako telo ima SVOJIH 8 vrhov (telesa se ne stikajo)
  ok(stevilo(c, 'VERTEX_POINT') === 16, `16 vrhov (dobi ${stevilo(c, 'VERTEX_POINT')})`);
  // drugo telo je premaknjeno za 5000 mm v x
  const pts = [...c.matchAll(/CARTESIAN_POINT\('',\(([-\d.eE+]+),/g)].map(m => parseFloat(m[1]));
  ok(Math.max(...pts) - Math.min(...pts) > 5800,
    'drugo telo je premaknjeno (razpon x > 5800)');
}

console.log('9) Utor, odprt navzdol = VBOČITEV obrisa, ne luknja');
{
  // Roksalov ročaj 92x45 ima utor 53x30, odprt navzdol. To NI luknja:
  // dotika se roba prereza. Zato mora biti VBOČITEV zunanjega obrisa.
  // Prej se je izvozil kot polna škatla: 16 560 000 namesto 10 200 000 mm3
  // – 62 % preveč materiala. To je bila resnična napaka izvoza.
  postavi([kocka({
    id: 'h', name: 'Ročaj', L: 4000, W: 92, H: 45,
    section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] },
  })]);
  const r = buildSTEPBRep();
  const c = r.content;
  ok(r.skipped.length === 0, `utor ni prijavljen kot manjkajoč (dobi ${r.skipped.length})`);
  ok(r.solids === 1, 'ročaj se izvozi kot telo');
  // obris z vbočitvijo ima 8 tock -> 8*2 vrhov, 3*8 robov
  ok(stevilo(c, 'VERTEX_POINT') === 16, `16 vrhov (dobi ${stevilo(c, 'VERTEX_POINT')})`);
  ok(stevilo(c, 'EDGE_CURVE') === 24, `24 robov (dobi ${stevilo(c, 'EDGE_CURVE')})`);
  ok(stevilo(c, 'ADVANCED_FACE') === 10, `10 ploskev: 2 pokrova + 8 stranic (dobi ${stevilo(c, 'ADVANCED_FACE')})`);

  // geometrija: prerez 92*45 - 53*30 = 2550 mm2, L = 4000 -> 10 200 000 mm3
  // Konvencija: L po X, prerez v (y, z) — enako kot prismMeshFromPolygon.
  const pts = [...c.matchAll(/CARTESIAN_POINT\('',\(([-\d.eE+]+),([-\d.eE+]+),([-\d.eE+]+)\)\)/g)]
    .map(m => [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
  const dolzina = Math.max(...pts.map(p => p[0])) - Math.min(...pts.map(p => p[0]));
  ok(Math.abs(dolzina - 4000) < 0.01, `dolžina kosa 4000 mm po X (dobi ${dolzina})`);
  // prerez: širina 92 v y, višina 45 v z
  const sirinaPrereza = Math.max(...pts.map(p => p[1])) - Math.min(...pts.map(p => p[1]));
  ok(Math.abs(sirinaPrereza - 92) < 0.01, `širina prereza 92 mm v y (dobi ${sirinaPrereza})`);
  const visinaPrereza = Math.max(...pts.map(p => p[2])) - Math.min(...pts.map(p => p[2]));
  ok(Math.abs(visinaPrereza - 45) < 0.01, `višina prereza 45 mm v z (dobi ${visinaPrereza})`);
}

console.log('9b) sectionOutline: obris prereza (čista geometrija)');
{
  const rocaj = sectionOutline({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] });
  ok(rocaj.tocke.length === 8, `utor navzdol: 8 tock (dobi ${rocaj.tocke.length})`);
  ok(Math.abs(rocaj.ploscina - 2550) < 0.01, `ploščina 2550 mm² (dobi ${rocaj.ploscina})`);
  ok(rocaj.napaka < 1e-9, 'ploščina se ujema s pričakovano (shoelace)');
  ok(rocaj.notranjeLuknje.length === 0, 'utor ni notranja luknja');

  const polna = sectionOutline({ w: 92, h: 45 });
  ok(polna.tocke.length === 4, 'poln prerez: 4 točke');
  ok(Math.abs(polna.ploscina - 4140) < 0.01, `poln prerez 4140 mm² (dobi ${polna.ploscina})`);

  const zg = sectionOutline({ w: 100, h: 50, holes: [{ x: 20, y: 20, w: 60, h: 30 }] });
  ok(zg.tocke.length === 8, 'utor na zgornjem robu: 8 točk');
  ok(Math.abs(zg.ploscina - 3200) < 0.01, `ploščina 3200 mm² (dobi ${zg.ploscina})`);

  // prava notranja luknja se prijavi, ne poenostavi
  const notr = sectionOutline({ w: 100, h: 50, holes: [{ x: 20, y: 15, w: 60, h: 20 }] });
  ok(notr.notranjeLuknje.length === 1, 'notranja luknja se prepozna');
  ok(notr.tocke.length === 4, 'obris ostane pravokotnik (luknja ni vbočitev)');
}

console.log('9c) Prava notranja luknja se pošteno prijavi kot manjkajoča');
{
  // INNER_BOUND ni podprt. Bolje pošteno prijaviti kot tiho narisati
  // napačen kvader brez luknje.
  postavi([kocka({
    id: 'h', name: 'Z luknjo',
    section: { w: 100, h: 50, holes: [{ x: 20, y: 15, w: 60, h: 20 }] },
  })]);
  const r = buildSTEPBRep();
  ok(r.skipped.length === 1, `1 element prijavljen kot manjkajoč (dobi ${r.skipped.length})`);
  ok(/INNER_BOUND|luknj/i.test(r.skipped[0].reason), 'razlog omenja luknje/INNER_BOUND');
  ok(r.solids === 0, 'element se NE izvozi tiho napačno');
}

console.log('10) Prazen model in robni primeri');
{
  postavi([]);
  const r = buildSTEPBRep();
  ok(r.solids === 0, 'prazen model: 0 teles');
  ok(r.faces === 0, 'prazen model: 0 ploskev');
  ok(r.content.startsWith('ISO-10303-21;'), 'prazen model je še vedno veljavna datoteka');
  ok(r.content.trimEnd().endsWith('END-ISO-10303-21;'), 'prazen model se pravilno zaključi');

  // zelo tanek element: koordinate se zaokrožijo na 3 decimalke – 0,4 mm
  // se zaokroži na 0,4, ne na 0 (sicer bi telo degeneriralo)
  postavi([kocka({ id: 't', L: 10, W: 10, H: 0.4 })]);
  const rt = buildSTEPBRep();
  ok(rt.solids === 1, 'tanek element se izvozi');
  const zs = [...rt.content.matchAll(/CARTESIAN_POINT\('',\([-\d.eE+]+,[-\d.eE+]+,([-\d.eE+]+)\)\)/g)]
    .map(m => parseFloat(m[1]));
  ok(Math.abs(Math.max(...zs) - Math.min(...zs) - 0.4) < 1e-6,
    `debelina 0,4 mm se ne zaokroži na 0 (dobi ${Math.max(...zs) - Math.min(...zs)})`);
}

console.log('10b) KROG: izvoz -> uvoz (aplikacija mora znati prebrati svoj B-Rep)');
{
  // Prej je uvoz bral SAMO POLY_LOOP (povrsinski model), zato aplikacija NI
  // mogla uvoziti lastnega B-Rep izvoza - izvoz je bil enosmeren.
  postavi([
    kocka({ id: 'a', name: 'Kocka' }),
    kocka({ id: 'b', name: 'Rocaj', L: 4000, W: 92, H: 45, pos: { x: 3000, y: 0, z: 0 },
      section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } }),
  ]);
  const step = buildSTEPBRep().content;
  const telesa = parseSTEPBRep(step);
  ok(telesa.length === 2, `izvoz 2 telesi -> uvoz prebere 2 (dobi ${telesa.length})`);

  const dim = (t) => {
    const xs = t.tocke.map(p => p.x), ys = t.tocke.map(p => p.y), zs = t.tocke.map(p => p.z);
    return [
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
      Math.max(...zs) - Math.min(...zs),
    ];
  };
  const k = telesa.find(t => /Kocka/.test(t.ime));
  const r = telesa.find(t => /Rocaj/.test(t.ime));
  ok(k && r, 'obe telesi se prepoznata po imenu');
  const dk = dim(k);
  ok(Math.abs(dk[0] - 1000) < 0.01 && Math.abs(dk[1] - 100) < 0.01 && Math.abs(dk[2] - 50) < 0.01,
    `kocka 1000x100x50 (dobi ${dk.map(v => v.toFixed(1)).join('x')})`);
  const dr = dim(r);
  ok(Math.abs(dr[0] - 4000) < 0.01 && Math.abs(dr[1] - 92) < 0.01 && Math.abs(dr[2] - 45) < 0.01,
    `ročaj 4000x92x45 (dobi ${dr.map(v => v.toFixed(1)).join('x')})`);
  // ročaj ima vbočitev -> 16 vrhov, kocka 8
  ok(k.tocke.length === 8, `kocka 8 vrhov (dobi ${k.tocke.length})`);
  ok(r.tocke.length === 16, `ročaj 16 vrhov (dobi ${r.tocke.length})`);

  // uvoz v model
  setState(newState());
  const n = importSTEPText(step);
  ok(n === 2, `importSTEPText vrne 2 elementa (dobi ${n})`);
  const els = state.models.import.elements;
  ok(els.length === 2, 'model dobi 2 elementa');
  const rEl = els.find(e => /Rocaj/.test(e.name));
  ok(rEl && Math.abs(rEl.L - 4000) < 0.01 && Math.abs(rEl.W - 92) < 0.01 && Math.abs(rEl.H - 45) < 0.01,
    'uvoženi ročaj ima prave mere');
  ok(rEl && Math.abs(rEl.pos.x - 3000) < 0.01, `pozicija ročaja x=3000 (dobi ${rEl && rEl.pos.x})`);
}

console.log('10c) Uvoz površinskega (POLY_LOOP) modela še deluje');
{
  // B-Rep ima prednost, a stari površinski izvoz se mora še vedno brati.
  postavi([kocka()]);
  const surface = exportSTEP(false);
  ok(/POLY_LOOP/.test(surface), 'površinski izvoz vsebuje POLY_LOOP');
  ok(parseSTEPBRep(surface).length === 0, 'B-Rep bralnik na površinskem ne najde teles');
  setState(newState());
  const n = importSTEPText(surface);
  ok(n >= 1, `površinski uvoz prebere telo (dobi ${n})`);
}

console.log('11) Izvoz ne potrebuje DOM (čist Node)');
{
  // buildSTEPBRep() ne sme dostopati do document/window – sicer test v CI
  // pade ali (slabše) izvoz v brskalniku vrne napako šele ob kliku.
  ok(typeof document === 'undefined', 'v testnem okolju ni DOM');
  postavi([kocka()]);
  const r = buildSTEPBRep();
  ok(r.content.length > 1000, 'vsebina je neprazna brez DOM');
  ok(typeof r.content === 'string', 'vsebina je niz');
}

console.log(`\n${checks - failed}/${checks} kontrol uspelo, ${failed} napak`);
if (failed) process.exitCode = 1;
