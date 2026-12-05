// TEST KONTROLE PRAVILNOSTI: samodejna kontrola pred izdajo risbe mora ločeno
// označiti: preverjeno · ocenjeno · potrebuje pregled projektanta/statika.
import { round } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, addMeasurement } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { runChecks, CHECKS, kontrolaHTML } from '../js/kontrola.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const byId = (res, id) => res.find(r => r.id === id);

function freshProject() {
  setState(newState());
  applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }] }));
  applyGenerated(deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5 }));
  applyGenerated(stairsGeometry({ totalHeight: 2800, width: 1000 }));
  applyGenerated(facadeGeometry({ length: 8000, height: 6000, zoneWidth: 4500, openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno' }] }));
}

// ================= 1. ZDRAV PROJEKT =================
console.log('1) Zdrav projekt: kontrole poročajo pravilne statuse');
freshProject();
let res = runChecks();
ok(res.length === 13, `13 kontrol izvedenih (dobimo ${res.length})`);
ok(res.every(r => ['ok', 'ocenjeno', 'pregled'].includes(r.status)), 'vsaka kontrola ima status');
ok(res.every(r => typeof r.detail === 'string' && r.detail.length > 5), 'vsaka kontrola ima obrazložitev');
ok(byId(res, 'stranice').status === 'ok', 'stranice: ' + byId(res, 'stranice').detail);
ok(byId(res, 'nasprotne').status === 'ok', 'nasprotne stranice: ' + byId(res, 'nasprotne').detail);
ok(byId(res, 'koti').status === 'ok', 'koti: ' + byId(res, 'koti').detail);
ok(byId(res, 'povezave').status === 'ok', 'povezave: ' + byId(res, 'povezave').detail);
ok(byId(res, 'prekrivanja').status === 'ok', 'prekrivanja: ' + byId(res, 'prekrivanja').detail);
ok(byId(res, 'pritrditev').status === 'ok', 'pritrditev: ' + byId(res, 'pritrditev').detail);
ok(byId(res, 'dilatacije').status === 'ok', 'dilatacije: ' + byId(res, 'dilatacije').detail);
ok(['ok', 'ocenjeno'].includes(byId(res, 'izvedljivost').status), 'izvedljivost: ' + byId(res, 'izvedljivost').detail);
ok(byId(res, 'bom3d').status === 'ok', 'kosovnica↔3D: ' + byId(res, 'bom3d').detail);
ok(byId(res, 'razrez').status === 'ok', 'razrez↔kosovnica: ' + byId(res, 'razrez').detail);
// brez terenskih meritev: ocenjeno/pregled, nikoli "preverjeno"
ok(byId(res, 'teren').status !== 'ok', 'kritične mere: brez potrditve niso "preverjeno"');
ok(byId(res, 'diagonale').status === 'ocenjeno', 'diagonale: brez terenske meritve so ocenjene');

// ================= 2. NAMERNI NAPAKI =================
console.log('2) Namerno vnesene napake → status »pregled«');
// a) prekinjena povezava v 3D
freshProject();
const els = Object.values(state.models)[0].elements;
els.find(e => e.role === 'board').connections = [];
res = runChecks();
ok(byId(res, 'povezave').status === 'pregled', 'prekinjena povezava zaznana');
// b) prekrivanje istovrstnih elementov
freshProject();
const boards = Object.values(state.models)[0].elements.filter(e => e.role === 'board');
boards[1].pos = { ...boards[0].pos };
res = runChecks();
ok(byId(res, 'prekrivanja').status === 'pregled', 'prekrivanje istovrstnih elementov zaznano');
// c) napačen dilatacijski razmik
freshProject();
state.generators.deck.params.gap = 2;
res = runChecks();
ok(byId(res, 'dilatacije').status === 'pregled', 'premajhna dilatacijska reža zaznana');
// d) kos neizvedljiv iz standardne dolžine
freshProject();
state.components.find(c => c.name.includes('Podporne letve')).stockLen = 1200;
res = runChecks();
ok(byId(res, 'izvedljivost').status === 'pregled', 'kos nad standardno dolžino zaznan');
// e) neskladje kosovnice in 3D (manjkajoč element v modelu)
freshProject();
const m0 = Object.values(state.models)[0];
m0.elements = m0.elements.filter(e => e.role !== 'board');
res = runChecks();
ok(byId(res, 'bom3d').status === 'pregled', 'neskladje kosovnice in 3D zaznano');
// f) napačen kot
freshProject();
state.generators.wpcfence.params.segments[0].angle = 45;
res = runChecks();
ok(byId(res, 'koti').status === 'pregled', 'nepravilen kot vogala zaznan');

// ================= 3. POTRDITVE IN OCENE =================
console.log('3) Potrjene mere na terenu');
freshProject();
addMeasurement({ name: 'Diagonala terase', type: 'diagonala', value: 7.211, unit: 'm', source: 'laser', confidence: 'measured' });
res = runChecks();
ok(byId(res, 'diagonale').status === 'ok', 'izmerjena diagonala se ujema: ' + byId(res, 'diagonale').detail);
state.order.confirmed = { measurements: { rev: 'B', date: '2026-12-03' } };
res = runChecks();
ok(byId(res, 'teren').status === 'ok', 'potrjene kritične mere → preverjeno');
// ocenjene meritve → kritične mere ostanejo ocenjene
freshProject();
addMeasurement({ name: 'Dolžina iz fotografije', type: 'dolzina', value: 8, unit: 'm', source: 'photo', confidence: 'estimated' });
res = runChecks();
ok(byId(res, 'teren').status === 'ocenjeno', 'ocenjene meritve → status ocenjeno');

// ================= 4. POROČILO =================
console.log('4) Poročilo kontrole');
freshProject();
const html = kontrolaHTML();
ok(html.includes('PREVERJENO') && html.includes('OCENJENO') && html.includes('PREGLED PROJEKTANTA'), 'poročilo ločeno označi vse tri statuse');
ok(html.includes('Kontrola pred izdajo risbe'), 'poročilo: povzetek');
ok(html.includes('nosilnosti'), 'poročilo: obvestilo o nosilnosti (statik)');
ok((html.match(/badge/g) || []).length >= 12, 'poročilo: vseh 12 kontrol z značkami');

// ================= 5. PRIPOROČENI UKREPI =================
console.log('5) Priporočeni ukrepi ob nepravilnosti');
freshProject();
res = runChecks();
ok(res.every(r => r.status === 'ok' || (typeof r.fix === 'string' && r.fix.length > 10)), 'vsaka nepravilnost predlaga ukrep');
ok(res.filter(r => r.status === 'ok').every(r => r.fix === ''), 'pri preverjenih kontrolah ni ukrepa');
// sproži dilatacijsko nepravilnost → ukrep mora omenjati režo
state.generators.deck.params.gap = 20;
res = runChecks();
const gapRes = byId(res, 'dilatacije');
ok(gapRes.status === 'pregled', 'razmik 20 mm zaznan kot nepravilnost');
ok(/rež/i.test(gapRes.fix), 'ukrep omenja režo: ' + gapRes.fix);
state.generators.deck.params.gap = 5;
// sproži terensko nepravilnost → ukrep omenja potrditev v Pisarni
freshProject();
res = runChecks();
const fieldRes = byId(res, 'teren');
ok(fieldRes.status !== 'ok', 'nepotrjene mere: status ' + fieldRes.status);
ok(/Roksal/i.test(fieldRes.fix), 'ukrep omenja potrditev v Roksal Pisarni');
// poročilo vsebuje stolpec ukrepov
const html2 = kontrolaHTML();
ok(html2.includes('Priporočeni ukrep'), 'poročilo: stolpec Priporočeni ukrep');
ok(html2.includes('fix-cell'), 'poročilo: celice ukrepov');
ok(html2.includes('→'), 'poročilo: puščica ukrepa');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST KONTROLE: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
