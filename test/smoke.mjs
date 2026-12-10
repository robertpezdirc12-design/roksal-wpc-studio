// Smoke test čiste logike (teče v Node, brez DOM).
import { homographyFrom4, applyH, similarityFrom2, applySim, parseLen, polyArea, internalAngle, slopeInfo, segIntersect, arcFrom3, round, dist } from '../js/geometry.js';
import { state, newState, setState, addEntity, bomRows, entityLength, findEntity, applyGenerated } from '../js/state.js';
import { makeLinear, dimValue, applyDimEdit, dimPrimitives } from '../js/dims.js';
import { wpcFenceGeometry, layoutFencePosts } from '../js/wpcfence.js';
import { deckGeometry, buildDemo, parsePolyText, parseObstaclesText } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry, parseBoxesText } from '../js/facade.js';
import { computeBOM, computeCut } from '../js/output.js';
import { DISCLAIMER } from '../js/norms.js';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg);
  else { console.error('  ✗', msg); failed++; }
}
function near(a, b, eps = 0.5) { return Math.abs(a - b) <= eps; }

console.log('1) Geometrija');
ok(near(parseLen('4500'), 4500), 'parseLen mm');
ok(near(parseLen('4,5 m'), 4500), 'parseLen m z decimalko');
ok(near(parseLen('120cm'), 1200), 'parseLen cm');
ok(near(Math.abs(polyArea([{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }])), 24e6), 'površina 6×4 m');
const ang = internalAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 });
ok(near(ang.int, 90, 0.1), 'notranji kot 90°');
const sl = slopeInfo({ x: 0, y: 0 }, { x: 10000, y: 200 });
ok(near(sl.pct, 2, 0.01), 'naklon 2 %');
const ip = segIntersect({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 });
ok(ip && near(ip.x, 5) && near(ip.y, 5), 'presečišče odsekov');
const arc = arcFrom3({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 });
ok(arc && near(arc.r, 1) && near(arc.c.x, 0) && near(arc.c.y, 0), 'lok skozi 3 točke');

console.log('2) Kalibracija fotografije');
const H = homographyFrom4(
  [{ x: 100, y: 100 }, { x: 500, y: 120 }, { x: 520, y: 400 }, { x: 90, y: 380 }],
  [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }]
);
ok(H !== null, 'homografija rešena');
const w1 = applyH(H, { x: 100, y: 100 }), w2 = applyH(H, { x: 500, y: 120 });
ok(near(Math.hypot(w2.x - w1.x, w2.y - w1.y), 6000, 2), 'homografija: znana širina 6000 mm');
const sim = similarityFrom2([{ x: 0, y: 0 }, { x: 200, y: 0 }], [{ x: 0, y: 0 }, { x: 4000, y: 0 }]);
const sp = applySim(sim, { x: 100, y: 0 });
ok(near(sp.x, 2000, 1), 'podobnost: 2-točkovna kalibracija');

console.log('3) Model in parametrične kote');
setState(newState());
const line = addEntity({ type: 'line', layer: 'l-objekt', pts: [{ x: 0, y: 0 }, { x: 5000, y: 0 }] }, null, false);
const dim = makeLinear('h', { e: line.id, i: 0 }, { e: line.id, i: 1 }, { off: 400 });
ok(near(dimValue(dim, state.views[0]), 5000), 'kota meri 5000 mm');
applyDimEdit(dim, 4200, state.views[0]);
ok(near(dimValue(dim, state.views[0]), 4200), 'po urejanju kota meri 4200 mm');
ok(near(entityLength(findEntity(line.id)), 4200), 'geometrija se je prilagodila koti');
ok(dimPrimitives(dim, { view: state.views[0], textH: 120 }).length >= 4, 'izris kote proizvaja primitive');

console.log('4) WPC ograja (lomljena ograja)');
setState(newState());
// lomljena ograja: odsek 5000 mm + zavoj 90° + odsek 4000 mm, vrata na 1. odseku
const fence = wpcFenceGeometry({
  name: 'Ograja', segments: [{ length: 5000, angle: 90 }, { length: 4000, angle: 0 }],
  height: 1800, postSpacingMax: 2000, boardDir: 'horizontal', boardProfile: 'wpc-deska-21x140',
  gap: 5, handrail: true, carriers: true, mount: 'ground',
  gates: [{ segment: 0, pos: 2000, width: 1000 }], cornerElements: true, finishProfiles: true,
});
ok(Object.keys(fence.views).length === 10, 'ograja: 10 pogledov risb (vključno s terenskim profilom)');
ok(fence.summary.posts === 6, 'ograja: 6 stebrov (vogal štet enkrat – ročni izračun 6)');
ok(fence.summary.corners === 1, 'ograja: 1 vogal');
ok(fence.summary.gates === 1, 'ograja: 1 vrata');
ok(fence.summary.bays === 5, 'ograja: 5 razponov (2 polji + vrata + 2 polji – razpon vključuje odprtino)');
ok(fence.summary.rows === 11, 'ograja: 11 vrst desk (floor(1720/145))');
ok(fence.summary.boardPieces === 44, 'ograja: 44 kosov desk (11 vrst × 4 razponi)');
ok(fence.warnings.some(w => w.includes('dvojnega štetja')), 'ograja: opozorilo o dvojnem štetju vogalov');
ok(fence.warnings.some(w => w.includes('nosilnosti')), 'ograja: opozorilo o nosilnosti prisotno');
ok(fence.reports.notes.some(n => n.includes('ENKRAT')), 'ograja: poročilo pojasnjuje štetje vogalov');
const lp = layoutFencePosts([{ length: 5000, angle: 90 }, { length: 4000 }], 2000, [{ segment: 0, pos: 2000, width: 1000 }]);
ok(lp.posts.length === 6 && lp.posts.filter(p => p.kind === 'corner').length === 1, 'ograja: postavitev stebrov brez dvojnega štetja');
ok(lp.posts.every((p, i) => lp.posts.every((q, j) => i === j || dist(p, q) > 2)), 'ograja: brez podvojenih stebrov na isti točki');
applyGenerated(fence);

console.log('5) Generator terase (pravokotna + ovira)');
const deck = deckGeometry({
  name: 'Terasa', mode: 'rect', length: 6000, width: 4000, boardDir: 'length',
  boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800, joistSpacing: 350, supportSpacing: 500,
  height: 150, fascia: true, slopePct: 1.5, slopeDir: 'x+', wallGap: 10,
  obstacles: [{ x: 4200, y: 2600, w: 1200, h: 1000, label: 'drevo' }],
});
ok(deck.summary.boardPieces > 40, 'terasa: ' + deck.summary.boardPieces + ' kosov desk');
ok(deck.summary.joints > 0, 'terasa: zabeleženih stikov desk = ' + deck.summary.joints);
ok(deck.reports.joints.length > 0, 'terasa: poročilo o spojih zapisano');
ok(deck.reports.fastening.includes('sponk'), 'terasa: opis pritrditve prisoten');
ok(deck.views['deck-boards'].entities.some(e => e.meta && e.meta.role === 'joint'), 'terasa: stiki označeni v risbi');
ok(deck.views['deck-drain'].entities.length > 2, 'terasa: detajl odvodnjavanja narisano');
ok(deck.views['deck-facade'].dims.length >= 2, 'terasa: detajl stika s fasado kotiran');
applyGenerated(deck);

console.log('6) Terasa L-oblike (poligon) in parserja');
const poly = parsePolyText('0,0\n6000,0\n6000,2500\n3500,2500\n3500,4000\n0,4000');
ok(poly.length === 6, 'parser vogalov: 6 točk');
const obs = parseObstaclesText('4200,2600,1200,1000,drevo');
ok(obs.length === 1 && obs[0].label === 'drevo', 'parser ovir: 1 ovira z imenom');
const deckL = deckGeometry({
  name: 'Terasa L', mode: 'poly', poly, boardDir: 'length',
  boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800, joistSpacing: 350, supportSpacing: 500,
  height: 150, fascia: true, slopePct: 1.5,
});
ok(deckL.summary.poly === 6, 'L-oblika: 6 vogalov');
ok(near(deckL.summary.area, 20.25, 0.2), 'L-oblika: površina ' + deckL.summary.area + ' m² (pričakovano 20,25)');
ok(deckL.summary.boardPieces >= 40, 'L-oblika: ' + deckL.summary.boardPieces + ' kosov desk (28 vrst, daljši krak v 2 kosih)');
ok(deckL.warnings.some(w => w.includes('Nepravilna oblika') || w.includes('vogali')), 'L-oblika: opozorilo o vogalih');

console.log('7) Modul za stopnice');
const st = stairsGeometry({ name: 'Stopnice', totalHeight: 2800, width: 1000, availableLength: 4500 });
ok(st.summary.steps === 16, 'stopnice: 16 stopnic (2800/175)');
ok(near(st.summary.riser, 175), 'stopnice: višina stopnice 175 mm');
ok(st.summary.tread >= 250, 'stopnice: pohod ' + st.summary.tread + ' mm');
ok(st.summary.slopeDeg > 20 && st.summary.slopeDeg < 45, 'stopnice: naklon ' + st.summary.slopeDeg + '°');
ok(Object.keys(st.views).length === 7, 'stopnice: 7 pogledov risb (' + Object.keys(st.views).map(k => st.views[k].name).join(', ') + ')');
ok(st.views['stair-fix'].dims.length >= 1 && st.views['stair-stringer'].dims.length >= 2, 'stopnice: detajli kotirani');
ok(st.components.length >= 7, 'stopnice: komponente (' + st.components.length + ')');
ok(st.assembly.length >= 5, 'stopnice: koraki montaže (' + st.assembly.length + ')');
ok(st.reports.notes.some(n => n.includes('nosilnosti') || n === DISCLAIMER), 'stopnice: opozorilo o nosilnosti v opombah');
const stBad = stairsGeometry({ totalHeight: 2500, width: 700, openingL: 800, floorThickness: 200 });
ok(stBad.warnings.length >= 2, 'stopnice: neustrezna geometrija sproži opozorila (' + stBad.warnings.length + ')');
ok(stBad.warnings.some(w => w.includes('800')), 'stopnice: opozorilo o širini');
ok(stBad.summary.headroomAvailable != null, 'stopnice: ocena svetle višine izračunana');
const stSlope = stairsGeometry({ totalHeight: 3000, width: 1000, slope: 30 });
ok(near(stSlope.summary.slopeDeg, 30, 0.6), 'stopnice: vklopljen naklon 30° -> ' + stSlope.summary.slopeDeg + '°');
applyGenerated(st);

console.log('8) Modul za fasade');
const fac = facadeGeometry({
  name: 'Fasada', length: 8000, height: 6000, boardDir: 'horizontal',
  boardProfile: 'wpc-deska-21x140', gap: 5, battenSpacing: 500, counter: true,
  counterSpacing: 600, vent: 30, substrate: 'beton', anchorSpacing: 500, zoneWidth: 4500,
  openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' }, { x: 3400, y: 0, w: 1000, h: 2100, type: 'vrata', label: 'vrata' }],
  obstacles: [{ x: 200, y: 0, w: 150, h: 6000, label: 'žleb' }],
  corner: true, starter: true, finish: true, mesh: true,
});
ok(Object.keys(fac.views).length === 10, 'fasada: 10 pogledov risb');
ok(fac.views['fac-elev'].dims.length >= 3, 'fasada: čelni pogled kotiran');
ok(fac.summary.zones === 2, 'fasada: 2 delovni površini (8000/4500)');
ok(fac.summary.boardPieces > 100, 'fasada: ' + fac.summary.boardPieces + ' kosov desk');
ok(fac.summary.anchorQty > 100, 'fasada: ' + fac.summary.anchorQty + ' sidernih mest');
ok(fac.components.some(c => c.group === 'podlaga'), 'fasada: sloj »nosilna podlaga« v kosovnici');
ok(fac.components.some(c => c.group === 'sidranje'), 'fasada: sloj »sidranje« v kosovnici');
ok(fac.components.some(c => c.group === 'podkonstrukcija'), 'fasada: sloj »podkonstrukcija« v kosovnici');
ok(fac.components.some(c => c.group === 'obloga'), 'fasada: sloj »WPC obloga« v kosovnici');
ok(fac.reports.notes.some(n => n.includes('Nosilna podlaga') || n.includes('podlaga')), 'fasada: opomba o razlikovanju slojev');
ok(fac.reports.notes.some(n => n.includes('vetra') || n.includes('sidranja')), 'fasada: opomba o vetru/sidranju');
ok(fac.views['fac-fix'].entities.some(e => e.type === 'text' && (e.text || '').toLowerCase().includes('nosilna podlaga')), 'fasada: detajl pritrdilnega sistema označuje sloje');
ok(fac.views['fac-window'].entities.length > 5 && fac.views['fac-door'].entities.length > 5, 'fasada: detajla okna in vrat narisana');
ok(parseBoxesText('1200,900,1200,1200,okno', true)[0].type === 'okno', 'fasada: parser odprtin');
const facBad = facadeGeometry({ length: 8000, height: 6000, vent: 10, battenSpacing: 800, zoneWidth: 12000, gap: 2, counter: false, openings: [{ x: 0, y: 0, w: 1000, h: 1000 }] });
ok(facBad.warnings.length >= 5, 'fasada: neustrezna zasnova sproži opozorila (' + facBad.warnings.length + ')');
applyGenerated(fac);

console.log('9) Kosovnica in razrez');
const bom = computeBOM();
ok(bom.length >= 25, 'kosovnica: ' + bom.length + ' pozicij');
ok(bom.some(r => r.group === 'podlaga') && bom.some(r => r.group === 'sidranje') && bom.some(r => r.group === 'podkonstrukcija') && bom.some(r => r.group === 'obloga'), 'kosovnica: ločeni sloji sistema (podlaga/sidranje/podkonstrukcija/obloga)');
const desk = bom.find(r => r.name.includes('deske terase'));
ok(desk && desk.pieces.length === deck.summary.boardPieces, 'deske terase: ' + (desk ? desk.pieces.length : 0) + ' kosov');
const treads = bom.find(r => r.name.includes('stopalne'));
ok(treads && treads.pieces.length === st.summary.treadPieces, 'stopalne deske: ' + (treads ? treads.pieces.length : 0) + ' kosov');
const cut = computeCut();
ok(cut.groups.length > 0, 'razrez: ' + cut.groups.length + ' profilov');
ok(cut.groups.every(g => g.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * cut.kerf <= g.stockLen + 1)), 'razrez: nobena palica ni prepolna');
const wasteAvg = cut.groups.reduce((s, g) => s + g.wastePct, 0) / cut.groups.length;
ok(wasteAvg < 45, 'razrez: povprečni odpad ' + round(wasteAvg, 1) + ' %');

console.log('10) Demo projekt');
setState(newState());
buildDemo();
ok(computeBOM().length >= 25, 'demo kosovnica: ' + computeBOM().length + ' pozicij');
ok(state.assembly.length >= 16, 'demo montaža: ' + state.assembly.length + ' korakov');
ok(state.views.length >= 24, 'demo: ' + state.views.length + ' pogledov risb');
ok(state.reports.deck && state.reports.deck.joints.length > 0, 'demo: poročilo o spojih prisotno');
ok(state.reports.facade && state.reports.facade.joints.length > 0, 'demo: poročilo fasade prisotno');

console.log(failed ? `\nNAPAKE: ${failed}` : '\nVsi testi uspešni.');
process.exit(failed ? 1 : 0);
