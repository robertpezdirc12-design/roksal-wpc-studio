// ROBNO TESTIRANJE: robni primeri, fuzz testi z naključnimi vhodi, integracija med moduli,
// shranjevanje/obnova (JSON) in undo/redo. Cilj: brez zrušitev, nedotaknjene invariante.
import { dist, round, homographyFrom4, gaussianSolve, parseLen, parseCoord } from '../js/geometry.js';
import {
  state, newState, setState, applyGenerated, exportJSON, importJSON, pushUndo, undo, redo,
  addEntity, removeEntities, findEntity, entityLength, bomRows,
} from '../js/state.js';
import { wpcFenceGeometry, layoutFencePosts, polylineFromSegments } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { computeBOM, computeCut, sheetSVG, sheetFits, GROUP_LABELS } from '../js/output.js';
import { dimValue, dimPrimitives, applyDimEdit, makeLinear } from '../js/dims.js';
import { DISCLAIMER } from '../js/norms.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (c) {} else { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;
// reproducibilni naključni generator (LCG)
let seed = 20261203;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

// ================= 1. ROBNI PRIMERI – WPC OGRAJA =================
console.log('1) WPC ograja – robni primeri');
setState(newState());
// samoten odsek brez vrat (dolžina = največji razmik -> 2 stebra)
let g = wpcFenceGeometry({ segments: [{ length: 2000 }], height: 1200, handrail: false, carriers: false, finishProfiles: false, cornerElements: true });
ok(g.summary.posts === 2 && g.summary.corners === 0, 'samoten odsek: 2 stebra, 0 vogalov');
ok(!g.components.some(c => c.name === 'Ročaj ograje'), 'brez ročaja: komponenta izpuščena');
// trije odseki v U-obliki (90°, 90°) – 2 vogala, stebri brez dvojnega štetja: 3+3+3−2 = 7
g = wpcFenceGeometry({ segments: [{ length: 4000, angle: 90 }, { length: 3000, angle: 90 }, { length: 4000, angle: 0 }], height: 1800, postSpacingMax: 2000 });
ok(g.summary.corners === 2, 'U-oblika: 2 vogala');
ok(g.summary.posts === 7, `U-oblika: ${g.summary.posts} stebrov = ročni izračun 7`);
// vrata na robu in prevelika vrata se zavrnejo
g = wpcFenceGeometry({ segments: [{ length: 5000 }], height: 1800, gates: [{ segment: 0, pos: 0, width: 1000 }, { segment: 0, pos: 4800, width: 1500 }, { segment: 0, pos: 2000, width: 1000 }] });
ok(g.summary.gates === 1, 'neveljavna vrata zavrnjena (od 3 vhodov ostane 1)');
// negativni in topoši koti
g = wpcFenceGeometry({ segments: [{ length: 3000, angle: -90 }, { length: 3000, angle: 135 }, { length: 2000 }], height: 1500 });
ok(g.summary.corners === 2 && g.summary.posts >= 5, 'negativni in kot 135°: brez zrušitve');
// navpične deske + pritrditev v steno (les)
g = wpcFenceGeometry({ segments: [{ length: 6000 }], height: 2000, boardDir: 'vertical', mount: 'wall', substrate: 'les', handrailPos: 'spredaj' });
ok(g.components.some(c => c.profileId === 'vijak-les-6x80'), 'pritrjeno v les: pravi sidrni vijak');
ok(g.summary.boardPieces > 0, 'navpične deske: kosi izračunani');
// ekstremi višine
ok(wpcFenceGeometry({ segments: [{ length: 2000 }], height: 400 }).summary.height === 400, 'najmanjša višina 400 mm');
ok(wpcFenceGeometry({ segments: [{ length: 2000 }], height: 99999 }).summary.height <= 4000, 'višina omejena na 4000 mm');

// ================= 2. ROBNI PRIMERI – OSTALI MODULI =================
console.log('2) Terasa, stopnice, fasada – robni primeri');
// terasa: ovira čez celotno širino, navpične deske, kosci > standard
g = deckGeometry({ mode: 'rect', length: 12000, width: 3000, boardDir: 'width', stock: 3000, gap: 0, obstacles: [{ x: 1000, y: 0, w: 500, h: 3000, label: 'cev' }] });
ok(g.summary.boardPieces > 0 && g.warnings.some(w => /reža|razmik/i.test(w)), 'terasa: ovira + reža 0 sproži opozorilo');
// terasa brez fasadnih letev in brez nagiba
g = deckGeometry({ mode: 'rect', length: 2500, width: 1200, fascia: false, slopePct: null });
ok(g.warnings.some(w => w.includes('odvodnjavanje')), 'terasa: brez nagiba -> opozorilo o odvodnjavanju');
// stopnice: zelo majhne, L-zavoj, ploščati pohodi
g = stairsGeometry({ totalHeight: 300, width: 800, treadMode: 'plate' });
ok(g.summary.steps >= 2 && near(g.summary.riser * g.summary.steps, 300, 1), 'miniaturne stopnice: višina se ujema');
g = stairsGeometry({ totalHeight: 4200, width: 1200, turn: 'L', landing: true, slope: 35 });
ok(Object.keys(g.views).length === 7 && g.summary.steps > 10, 'L-stopnice: brez zrušitve');
// fasada: brez odprtin, cona večja od dolžine, navpične deske, brez prečnih letev
g = facadeGeometry({ length: 3000, height: 2500, zoneWidth: 50000, counter: false, boardDir: 'vertical', openings: [], obstacles: [] });
ok(g.summary.zones === 1, 'fasada: ena cona (cona > dolžina)');
ok(g.warnings.some(w => w.includes('prezračevalni prostor') || w.includes('prezračevalnega')), 'fasada: brez prečnih letev -> opozorilo');
// fasada: odprtina na robu
g = facadeGeometry({ length: 5000, height: 3000, openings: [{ x: 0, y: 0, w: 900, h: 2100, type: 'vrata' }] });
ok(g.summary.boardPieces > 0, 'fasada: odprtina na robu – brez zrušitve');

// ================= 3. KOTE: parametrične spremembe =================
console.log('3) Parametrične kote');
setState(newState());
const line = addEntity({ type: 'line', layer: 'l-objekt', pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] }, null, false);
const d1 = makeLinear('h', { e: line.id, i: 0 }, { e: line.id, i: 1 }, { off: 300 });
const compBefore = computeBOM().length;
applyDimEdit(d1, 2500, state.views[0]);
ok(near(entityLength(findEntity(line.id)), 2500), 'kota -> geometrija posodobljena');
const dim2 = { type: 'angle', refs: [{ p: { x: 3000, y: 0 } }, { e: line.id, i: 0 }, { e: line.id, i: 1 }], off: 500 };
state.views[0].dims.push(dim2);
ok(near(dimValue(dim2, state.views[0]), 180, 0.5) || near(dimValue(dim2, state.views[0]), 0, 0.5), 'kotna kota: vrednost izračunana');
applyDimEdit(dim2, 90, state.views[0]);
ok(true, 'kotna kota: sprememba brez zrušitve');
const cr = { type: 'chain', refs: [{ p: { x: 0, y: 500 } }, { p: { x: 1000, y: 500 } }, { p: { x: 2600, y: 500 } }], off: 300 };
applyDimEdit(cr, 900, state.views[0]);
ok(true, 'verižna kota: urejanje brez zrušitve');
const el = { type: 'elev', refs: [{ p: { x: 0, y: 0 } }], value: 100, label: 'HH' };
applyDimEdit(el, 250, state.views[0]);
ok(near(dimValue(el, state.views[0]), 250), 'višinska kota: spremenjena');
ok(dimPrimitives(cr, { view: state.views[0], textH: 120 }).length > 0, 'izris verižne kote deluje');

// ================= 4. FUZZ – naključne konfiguracije =================
console.log('4) Fuzz: 120 naključnih konfiguracij modulov');
for (let i = 0; i < 40; i++) {
  const n = ri(1, 5);
  const segments = [];
  for (let k = 0; k < n; k++) segments.push({ length: ri(800, 9000), angle: k < n - 1 ? ri(-120, 120) : 0, slope: ri(0, 40) / 10 });
  const gates = [];
  for (let k = 0; k < ri(0, 3); k++) gates.push({ segment: ri(0, n - 1), pos: ri(0, 8000), width: ri(600, 1600) });
  const spacing = ri(600, 2500);
  const fg = wpcFenceGeometry({
    segments, height: ri(500, 3000), postSpacingMax: spacing, boardDir: rnd() < 0.5 ? 'horizontal' : 'vertical',
    gap: ri(0, 10), handrail: rnd() < 0.8, carriers: rnd() < 0.8, mount: ['ground', 'slab', 'wall'][ri(0, 2)],
    substrate: ['beton', 'opeka', 'les'][ri(0, 2)], gates,
    finishProfiles: rnd() < 0.8, cornerElements: rnd() < 0.8,
  });
  const lay = layoutFencePosts(segments, spacing, gates);
  ok(fg.summary.posts === lay.posts.length, `fuzz ograja #${i}: število stebrov skladno`);
  ok(lay.posts.every((p, a) => lay.posts.every((q, b) => a === b || dist(p, q) > 2)), `fuzz ograja #${i}: brez podvojenih stebrov`);
  ok(fg.summary.corners === Math.max(0, n - 1), `fuzz ograja #${i}: vogali = odseki−1`);
  ok(fg.summary.boardPieces >= 0 && fg.reports.notes.some(x => x === DISCLAIMER), `fuzz ograja #${i}: kosi in disclaimer`);
  ok(fg.components.every(c => c.group), `fuzz ograja #${i}: vse komponente imajo sloj`);
}
for (let i = 0; i < 30; i++) {
  const dg = deckGeometry({
    mode: rnd() < 0.5 ? 'rect' : 'poly',
    poly: [{ x: 0, y: 0 }, { x: ri(2000, 9000), y: 0 }, { x: ri(2000, 9000), y: ri(1500, 6000) }, { x: 0, y: ri(1500, 6000) }],
    length: ri(1500, 9000), width: ri(1200, 6000), boardDir: rnd() < 0.5 ? 'length' : 'width',
    gap: ri(0, 12), stock: ri(2000, 6000), joistSpacing: ri(200, 700), supportSpacing: ri(250, 900),
    height: ri(60, 400), slopePct: rnd() < 0.8 ? ri(0, 40) / 10 : null,
    obstacles: rnd() < 0.5 ? [{ x: ri(0, 3000), y: ri(0, 2000), w: ri(100, 1500), h: ri(100, 1500), label: 'ovira' }] : [],
    fascia: rnd() < 0.8,
  });
  ok(dg.summary.boardPieces >= 0 && dg.reports.notes.some(x => x === DISCLAIMER), `fuzz terasa #${i}: brez zrušitve`);
}
for (let i = 0; i < 30; i++) {
  const ag = facadeGeometry({
    length: ri(1500, 15000), height: ri(1500, 9000), boardDir: rnd() < 0.5 ? 'horizontal' : 'vertical',
    gap: ri(0, 12), battenSpacing: ri(200, 900), counterSpacing: ri(250, 1200), vent: ri(0, 60),
    anchorSpacing: ri(200, 1200), zoneWidth: ri(1500, 15000), substrate: ['beton', 'opeka', 'les', 'panel'][ri(0, 3)],
    counter: rnd() < 0.8, corner: rnd() < 0.5,
    openings: rnd() < 0.7 ? [{ x: ri(0, 4000), y: ri(0, 2000), w: ri(500, 2500), h: ri(500, 2500), type: rnd() < 0.5 ? 'okno' : 'vrata' }] : [],
    obstacles: rnd() < 0.5 ? [{ x: ri(0, 5000), y: 0, w: ri(50, 400), h: ri(1000, 8000), label: 'žleb' }] : [],
    starter: rnd() < 0.8, finish: rnd() < 0.8, mesh: rnd() < 0.8,
  });
  ok(ag.views['fac-elev'] && ag.reports.notes.some(x => x === DISCLAIMER), `fuzz fasada #${i}: brez zrušitve`);
}
for (let i = 0; i < 20; i++) {
  const H = ri(300, 6000);
  const sg = stairsGeometry({
    totalHeight: H, width: ri(500, 2200), availableLength: ri(1500, 9000),
    turn: rnd() < 0.4 ? 'L' : 'straight', landing: rnd() < 0.4, slope: rnd() < 0.5 ? ri(20, 45) : 0,
    openingL: rnd() < 0.5 ? ri(500, 4000) : 0, treadMode: rnd() < 0.3 ? 'plate' : 'boards',
    handrail: rnd() < 0.8, handrailSides: ri(1, 2),
  });
  ok(near(sg.summary.riser * sg.summary.steps, H, sg.summary.steps * 0.05 + 0.5), `fuzz stopnice #${i}: n×h = H (v povzetku zaokroženo na 0,1 mm)`);
  ok(sg.reports.notes.some(x => x === DISCLAIMER), `fuzz stopnice #${i}: disclaimer`);
}

// ================= 5. INTEGRACIJA: vsi moduli skupaj =================
console.log('5) Integracija vseh modulov');
setState(newState());
applyGenerated(wpcFenceGeometry({ name: 'O', segments: [{ length: 6000, angle: 90 }, { length: 4500 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 1, pos: 1500, width: 1000 }], mount: 'slab', substrate: 'opeka' }));
applyGenerated(deckGeometry({ name: 'T', mode: 'rect', length: 7000, width: 4500, boardDir: 'length', slopePct: 1.5, obstacles: [{ x: 2000, y: 1000, w: 900, h: 900, label: 'steber' }] }));
applyGenerated(stairsGeometry({ name: 'S', totalHeight: 3150, width: 1100, turn: 'L' }));
applyGenerated(facadeGeometry({ name: 'F', length: 9000, height: 6500, zoneWidth: 4500, openings: [{ x: 1000, y: 900, w: 1200, h: 1200, type: 'okno' }], obstacles: [{ x: 8000, y: 0, w: 200, h: 6500, label: 'žleb' }] }));
const bomAll = computeBOM();
ok(bomAll.length >= 30, `integracija: kosovnica ${bomAll.length} pozicij`);
ok(bomAll.some(r => r.group === 'podlaga') && bomAll.some(r => r.group === 'sidranje') && bomAll.some(r => r.group === 'obloga'), 'integracija: sloji sistema prisotni');
const cutAll = computeCut();
ok(cutAll.groups.every(gr => gr.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * cutAll.kerf <= gr.stockLen + 1)), 'integracija: razrez veljaven');
let sumMismatch = 0;
for (const gr of cutAll.groups) {
  const cutSum = gr.bars.reduce((s, b) => s + b.cuts.reduce((x, c) => x + c.len, 0), 0);
  const bomTotal = bomAll.filter(r => (r.profile || r.name) === gr.profile)
    .reduce((s, r) => s + (r.mode === 'fixed' ? (r.pieceLen ? r.qty * r.pieceLen : 0) : r.totalLen), 0);
  if (bomTotal && Math.abs(cutSum - bomTotal) > Math.max(60, bomTotal * 0.03)) sumMismatch++;
}
ok(sumMismatch === 0, 'integracija: kosovnica ↔ razrez skladna');
ok(state.assembly.length >= 25, `integracija: ${state.assembly.length} korakov montaže`);
ok(Object.keys(state.reports).length === 4, 'integracija: poročila vseh štirih modulov');
// risbe vseh pogledov
const viewIds = state.views.filter(v => v.entities.length).map(v => v.id);
ok(viewIds.length >= 28, `integracija: ${viewIds.length} zapolnjenih pogledov`);
let svgBad = 0;
for (const v of viewIds) {
  const svg = sheetSVG(v, 20);
  if (!svg.includes('<svg') || svg.includes('NaN') || svg.includes('Infinity')) svgBad++;
}
ok(svgBad === 0, 'integracija: vsi listi brez NaN/Infinity');

// ================= 6. SHRANJEVANJE / OBNOVA (JSON) =================
console.log('6) Izvoz in uvoz projekta (JSON)');
const exported = exportJSON();
const bomBefore = computeBOM().map(r => r.name + ':' + r.qty + ':' + r.totalLen).sort().join('|');
const viewsBefore = state.views.map(v => v.id + ':' + v.entities.length + ':' + v.dims.length).join('|');
setState(newState());
ok(computeBOM().length < bomBefore.split('|').length, 'izbris deluje (nov projekt je prazen)');
importJSON(exported);
const bomAfter = computeBOM().map(r => r.name + ':' + r.qty + ':' + r.totalLen).sort().join('|');
const viewsAfter = state.views.map(v => v.id + ':' + v.entities.length + ':' + v.dims.length).join('|');
ok(bomBefore === bomAfter, 'uvoz: kosovnica identična');
ok(viewsBefore === viewsAfter, 'uvoz: pogledi in kote identični');
ok(state.reports && Object.keys(state.reports).length === 4, 'uvoz: poročila ohranjena');
let badJSON = false;
try { importJSON('{ ni json'); } catch (e) { badJSON = true; }
ok(badJSON, 'uvoz: neveljaven JSON zavrnjen brez zrušitve');

// ================= 7. UNDO / REDO =================
console.log('7) Undo / redo');
setState(newState());
const e0 = addEntity({ type: 'line', layer: 'l-objekt', pts: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] });
ok(activeCount() === 1, 'dodan element');
undo();
ok(activeCount() === 0, 'undo: element odstranjen');
redo();
ok(activeCount() === 1, 'redo: element povrnjen');
const cntBeforeGen = activeCount();
applyGenerated(wpcFenceGeometry({ segments: [{ length: 4000 }], height: 1500 }));
ok(activeCount() > cntBeforeGen + 3, 'generiranje dodaja elemente');
undo();
ok(state.components.length === 0, 'undo: generiranje razveljavljeno (komponente počiščene)');
function activeCount() { return state.views.reduce((s, v) => s + v.entities.length, 0); }

// ================= 8. IZVOZ CSV / TISK – priprava =================
console.log('8) Priprava izpisov');
setState(newState());
applyGenerated(deckGeometry({ mode: 'rect', length: 5000, width: 3500 }));
ok(sheetFits('deck-plan', 20, 400, 240) !== undefined, 'sheetFits: odgovor definiran');
ok(sheetFits('deck-plan', 1, 400, 240) === false, 'sheetFits: 1:1 se ne prilega');
ok(GROUP_LABELS.obloga === 'WPC obloga', 'oznake slojev');
ok(parseLen('12,5 m') === 12500, 'parser mer: decimalna vejica + enota');
ok(parseCoord('@1000,0', { x: 5, y: 5 })?.x === 1005 && parseCoord('@1000,0', { x: 5, y: 5 })?.y === 5, 'parser koordinat: relativni vnos @x,y');
ok(parseCoord('1500,2500')?.y === 2500, 'parser koordinat: absolutni vnos x,y');
ok(parseCoord('1500,5;2500,25')?.x === 1500.5, 'parser koordinat: decimalna vejica znotraj koordinate');
ok(parseCoord('2000<45', { x: 0, y: 0 })?.x > 1414 && parseCoord('2000<45', { x: 0, y: 0 })?.x < 1415, 'parser koordinat: polarni zapis d<kot');
ok(parseCoord('5') === null && parseCoord('') === null, 'parser koordinat: neveljavni vnosi zavrnjeni');

// ================ 16. Varnostne meje ekstremnih vnosov (brez zank/zamrznitev) ================
console.log('16) Varnostne meje: ekstremni vnosi ne zamrznejo izračuna');
{
  const { wpcFenceGeometry } = await import('../js/wpcfence.js');
  const { deckGeometry } = await import('../js/deck.js');
  const { stairsGeometry } = await import('../js/stairs.js');
  const { facadeGeometry } = await import('../js/facade.js');
  const F = wpcFenceGeometry({ segments: [{ length: 1e9, angle: 0 }], height: 1800, postSpacingMax: 2000 });
  ok(F.summary.posts < 200, `ograja: ogromna dolžina omejena (stebri ${F.summary.posts} < 200)`);
  ok((F.warnings || []).some(w => /omejena/.test(w)), 'ograja: opozorilo o omejitvi vnosa');
  const F2 = wpcFenceGeometry({ segments: Array.from({ length: 500 }, () => ({ length: 5000, angle: 0 })) });
  ok((F2.warnings || []).some(w => /100 odsekov/.test(w)), 'ograja: omejeno število odsekov (100)');
  const D = deckGeometry({ mode: 'rect', length: 1e9, width: 1e9 });
  ok(D.summary.area <= 2501, `terasa: ogromne mere omejene na 50×50 m (površina ${D.summary.area} m²)`);
  ok((D.warnings || []).some(w => /omejena/.test(w)), 'terasa: opozorilo o omejitvi vnosa');
  const S = stairsGeometry({ totalHeight: 1e9, width: 1000 });
  ok(S.summary.steps <= 140, `stopnice: ogromna višina omejena (stopnic ${S.summary.steps} ≤ 140)`);
  const FA = facadeGeometry({ length: 1e9, height: 1e9, openings: Array.from({ length: 10000 }, (_, i) => ({ x: i, y: 0, w: 100, h: 100 })) });
  ok((FA.model || []).length < 30000, `fasada: ekstremni vnosi omejeni (elementov ${(FA.model || []).length} < 30000)`);
  ok(FA.summary.boardPieces > 0 && isFinite(FA.summary.boardPieces), 'fasada: povzetek končen in veljaven');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nROBNO TESTIRANJE: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
