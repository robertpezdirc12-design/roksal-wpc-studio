// TEST IZVOZA/UVOZA: DXF, STL, 3MF, STEP, SVG – krožni testi (izvoz → uvoz → enake mere).
import { round, dist, polyArea } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, entityLength } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import {
  exportDXF, parseDXF, importDXFText, exportSTL, export3MF, exportSTEP,
  parseSTEP, importSTEPText, zipStore, allElements3D,
} from '../js/export.js';
import { sheetSVG } from '../js/output.js';
import { readFileSync } from 'node:fs';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;

setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }] }));
applyGenerated(deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5 }));

// ================= 1. DXF =================
console.log('1) DXF: izvoz in uvoz (mm)');
const dxf = exportDXF('wf-plan');
ok(dxf.startsWith('0\nSECTION') && dxf.trim().endsWith('EOF'), 'DXF: veljavna struktura');
ok(dxf.includes('LINE') && dxf.includes('LWPOLYLINE'), 'DXF: LINE in LWPOLYLINE entitete');
const ents = parseDXF(dxf);
ok(ents.length > 10, `DXF: ${ents.length} entitet prepoznanih`);
// mere se ohranijo: obstaja črta dolžine 5000 (odsek ograje)
ok(ents.some(e => e.type === 'line' && near(dist(e.pts[0], e.pts[1]), 5000, 1.5)), 'DXF: črta 5000 mm ohranja dolžino');
ok(ents.some(e => e.type === 'poly'), 'DXF: polilinija ohranjena');
// krožni test: uvoz nazaj v prazen projekt
const entityCountBefore = state.views.reduce((s, v) => s + v.entities.length, 0);
setState(newState());
const imported = importDXFText(dxf);
ok(imported === ents.length, `DXF: uvoženih ${imported} entitet (izvoženih ${ents.length})`);
const reLine = state.views.find(v => v.id === 'plan').entities.find(e => e.type === 'line' && e.meta?.source === 'import');
ok(reLine && near(entityLength(reLine), 5000, 1.5), 'DXF: uvožena črta ohranja dolžino 5000 mm');
// TEXT entiteta
setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 3000 }], height: 1500 }));
const dxf2 = exportDXF('wf-elev');
ok(dxf2.includes('TEXT'), 'DXF: besedila izvožena');

// ================= 2. STL =================
console.log('2) STL (3D tisk)');
setState(newState());
applyGenerated(deckGeometry({ mode: 'rect', length: 3000, width: 2000 }));
const els = allElements3D();
const stl = exportSTL();
ok(stl.startsWith('solid') && stl.trim().endsWith('endsolid roksal'), 'STL: veljavna struktura');
const facets = (stl.match(/facet normal/g) || []).length;
ok(facets === els.length * 12, `STL: ${facets} trikotnikov = ${els.length} teles × 12`);
ok(!/NaN|Infinity/.test(stl), 'STL: brez neveljavnih koordinat');
ok((stl.match(/vertex/g) || []).length === facets * 3, 'STL: vsak trikotnik ima 3 oglišča');
// normalne enotske
const normals = [...stl.matchAll(/facet normal ([-\d.]+) ([-\d.]+) ([-\d.]+)/g)].slice(0, 12)
  .map(m => Math.hypot(+m[1], +m[2], +m[3]));
ok(normals.every(n => near(n, 1, 0.01)), 'STL: normalne so enotske');

// ================= 3. 3MF (ZIP) =================
console.log('3) 3MF (ZIP z XML)');
const model3mf = export3MF();
ok(model3mf.includes('<mesh>') && model3mf.includes('<triangles>'), '3MF: vsebuje mrežo trikotnikov');
ok(model3mf.includes('unit="millimeter"'), '3MF: enote milimetri');
const zip = zipStore([{ name: 'a.txt', content: 'pozdrav' }]);
const zipBuf = Buffer.from(await zip.arrayBuffer());
ok(zipBuf[0] === 0x50 && zipBuf[1] === 0x4b, 'ZIP: magični PK začetek');
ok(zipBuf.includes(Buffer.from('a.txt')) && zipBuf.includes(Buffer.from('pozdrav')), 'ZIP: vsebina datoteke v arhivu');
ok(zipBuf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06])), 'ZIP: konec centralnega imenika');
const zip3 = zipStore([{ name: '[Content_Types].xml', content: 'x' }, { name: '3D/3dmodel.model', content: model3mf }]);
const b3 = Buffer.from(await zip3.arrayBuffer());
ok(b3.includes(Buffer.from('3D/3dmodel.model')), '3MF: paket vsebuje 3D/3dmodel.model');

// ================= 4. STEP =================
console.log('4) STEP: izvoz in uvoz (krožni test)');
const step = exportSTEP();
ok(step.startsWith('ISO-10303-21;') && step.trim().endsWith('END-ISO-10303-21;'), 'STEP: veljavna ovojnica');
ok(step.includes('CARTESIAN_POINT') && step.includes('POLY_LOOP') && step.includes('SHELL_BASED_SURFACE_MODEL'), 'STEP: FACETED struktura');
ok(step.includes('FILE_SCHEMA'), 'STEP: FILE_SCHEMA naveden');
const loops = parseSTEP(step);
ok(loops.length === els.length * 12, `STEP: ${loops.length} zank obraza = ${els.length} teles × 12`);
// uvoz: gručenje površin v telesa
const imported3D = importSTEPText(step);
ok(imported3D === els.length, `STEP: uvoz združi obraze v ${imported3D} teles (pričakovano ${els.length})`);
const imp = state.models.import.elements[0];
ok(near(imp.L, els[0].L, 2) || near(imp.W, els[0].W, 2) || near(imp.H, els[0].H, 2), 'STEP: mere uvoženega telesa ohranjene');
ok(!/NaN/.test(step), 'STEP: brez neveljavnih koordinat');

// ================= 5. SVG / PDF podlaga =================
console.log('5) SVG risbe');
const svg = sheetSVG('deck-plan', 20);
ok(svg.includes('<svg') && svg.includes('viewBox'), 'SVG: veljaven izris');
ok(/width="[\d.]+mm"/.test(svg), 'SVG: mere v mm');
ok(!svg.includes('NaN') && !svg.includes('Infinity'), 'SVG: brez neveljavnih vrednosti');

// ================= 8. PDF (arhivski) =================
console.log('8) PDF: zapis, strani, iskalno besedilo, struktura');
{
  const { buildRisbePDF } = await import('../js/pdfexport.js');
  const { bytes, pages } = buildRisbePDF({ format: 'A3' });
  const txt = Buffer.from(bytes).toString('latin1');
  ok(txt.startsWith('%PDF-1.4'), 'PDF: glava %PDF-1.4');
  ok(txt.trimEnd().endsWith('%%EOF'), 'PDF: zaključek %%EOF');
  ok((txt.match(/\/Type \/Page /g) || []).length === pages, `PDF: ${pages} strani z vsebino`);
  ok(pages >= 5, `PDF: večstranski zapis (${pages} strani)`);
  ok(txt.includes('/ToUnicode'), 'PDF: ToUnicode CMap (iskalno besedilo s č/š/ž)');
  ok(txt.includes('/Root') && txt.includes('startxref') && txt.includes('/Producer (Roksal WPC Studio)'), 'PDF: katalog, xref, producer');
  ok(/\/MediaBox \[0 0 1190\.5[0-9] 841\./.test(txt), 'PDF: format A3 v točkah (1190,55×841,89 pt = 420×297 mm)');
  ok(txt.includes('Helvetica'), 'PDF: standardna pisava (brez zunanjih virov)');
}

// ================= 8b. TUJ DXF (neodvisno orodje) =================
// Roksalov DXF se testira SAM S SEBOJ: exportDXF -> parseDXF. Taksen test ne
// more pasti, tudi ce datoteke ne odpre noben drug program na svetu.
// Tukaj beremo datoteko, ki jo je zapisalo ZUNANJE orodje (ezdxf, MIT),
// torej Roksalov bralec ni bil nikoli vpleten v njeno nastajanje.
console.log('8b) TUJ DXF: branje datoteke, ki je Roksal ni zapisal');

function readFixture(name) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

// --- 8b.1 pravi DXF (HEADER + TABLES + BLOCKS + ENTITIES, R2010) ---
{
  const ents = parseDXF(readFixture('tuj-dxf.dxf'));
  const polys = ents.filter(e => e.type === 'poly');
  ok(polys.length === 1, `tuj DXF: najdena natanko 1 polilinija (najdenih ${polys.length})`);
  const p = polys[0];
  ok(p && p.pts.length === 4, `tuj DXF: polilinija ima 4 tocke (${p?.pts.length})`);
  ok(p && p.closed === true, 'tuj DXF: zastavica "closed" (koda 70) prebrana');
  ok(p && p.layer === '0', `tuj DXF: sloj prebran (${p?.layer})`);

  if (p && p.pts.length === 4) {
    // Y je v Roksalu obrnjen (SVG konvencija: y navzdol), zato je -1200.
    const xs = p.pts.map(q => q.x), ys = p.pts.map(q => -q.y);
    ok(near(Math.min(...xs), 0, 0.001) && near(Math.max(...xs), 5000, 0.001),
      `tuj DXF: sirina 5000 mm (${Math.max(...xs) - Math.min(...xs)})`);
    ok(near(Math.min(...ys), 0, 0.001) && near(Math.max(...ys), 1200, 0.001),
      `tuj DXF: visina 1200 mm (${Math.max(...ys) - Math.min(...ys)})`);
    // ploscina: 5000 x 1200 = 6.000.000 mm2
    const a = Math.abs(polyArea(p.pts));
    ok(near(a, 5000 * 1200, 1), `tuj DXF: ploscina 6.000.000 mm2 (${Math.round(a)})`);
  }
}

// --- 8b.2 REGRESIJA: bralec ne sme brati vsebine BLOCKS ---
// V DXF so entitete tudi v BLOCKS (definicije blokov). Bralec, ki tega ne
// loci, prebere simbole s velikostjo ~1 enote, ki jih nihce ni narisal.
// Ta kontrola obstane tudi potem, ko se DXF izvoz popravi (to je DRUGA napaka).
{
  const ents = parseDXF(readFixture('tuj-dxf-z-bloki.dxf'));
  const polys = ents.filter(e => e.type === 'poly');
  ok(polys.length === 1,
    `tuj DXF z BLOCKS: samo 1 entiteta iz ENTITIES (prebranih ${polys.length}; vec = branje definicij blokov)`);
  const big = polys.filter(e => Math.abs(polyArea(e.pts)) > 1000);
  ok(big.length === 1, `tuj DXF z BLOCKS: natanko 1 entiteta s ploscino > 1000 mm2 (${big.length})`);
  if (big.length === 1) {
    ok(near(Math.abs(polyArea(big[0].pts)), 5000 * 1200, 1),
      `tuj DXF z BLOCKS: velika entiteta je prava (${Math.round(Math.abs(polyArea(big[0].pts)))} mm2)`);
  }
}

// ================= 9. PDF projektni paket (kazalo + tabele) =================
console.log('9) PDF paket: kazalo, kosovnica, razrez, kontrole, obtežbe');
{
  const { buildDokumentPDF } = await import('../js/pdfexport.js');
  const { bytes, pages } = await buildDokumentPDF({ format: 'A3' });
  const txt = Buffer.from(bytes).toString('latin1');
  ok(pages > 8, `paket: ${pages} strani (naslovnica + risbe + tabele)`);
  ok((txt.match(/\/Type \/Page /g) || []).length === pages, 'paket: število strani skladno');
  ok(txt.includes('KAZALO'), 'paket: kazalo vsebine');
  ok(txt.includes('postavka') && txt.includes('kosov'), 'paket: kosovnica s stolpci');
  ok(txt.includes('palic') && txt.includes('odpad'), 'paket: povzetek razreza');
  ok(txt.includes('ugotovitev') && txt.includes('kontrola'), 'paket: kontrola kakovosti');
  ok(txt.includes('1991-1-4') && txt.includes('1991-1-3'), 'paket: obtežbe (veter + sneg) s standardi');
  ok(txt.includes('OMEJITEV'), 'paket: obvezna omejitev odgovornosti');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST IZVOZA/UVOZA: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
