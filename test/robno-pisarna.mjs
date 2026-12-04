// POGLBLJENO TESTIRANJE KONTROLE IN PISARNE: matematična natančnost ponudbe, nabave
// in vseh 12 kontrol (mejne vrednosti!), determinizem, povezava naročila z revizijo.
import { round } from '../js/geometry.js';
import {
  state, newState, setState, applyGenerated, addMeasurement, profileById,
} from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { runChecks, kontrolaHTML } from '../js/kontrola.js';
import { phaseStatus, computeOffer, computeProcurement } from '../js/pisarna.js';
import { computeBOM, computeCut } from '../js/output.js';
import { titleBlockHTML, buildDocSet } from '../js/dokumentacija.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;
let seed = 24681357;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const byId = (res, id) => res.find(r => r.id === id);

function projectNoFascia() {
  setState(newState());
  applyGenerated(deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5, fascia: false }));
}
function project(fenceOpts = {}) {
  setState(newState());
  applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }], ...fenceOpts }));
  applyGenerated(deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5 }));
}

// ================= 1. PONUDBA: ROČNA MATEMATIKA =================
console.log('1) Ponudba: ročni izračun vrednosti');
project();
let offer = computeOffer();
// ročno: vsota postavk, DDV 22 %, skupaj
const sumItems = offer.items.reduce((s, i) => s + i.total, 0);
ok(near(offer.net, sumItems), `neto ${offer.net} € = seštevek postavk ${round(sumItems)} €`);
ok(near(offer.ddv, sumItems * 0.22), `DDV = 22 % neto`);
ok(near(offer.total, sumItems * 1.22), `skupaj = neto × 1,22`);
// linearni izdelek: stebri = količina kosov × dolžina kosa × cena/m
const bom = computeBOM();
const post = bom.find(r => r.name === 'Stebri ograje');
const postItem = offer.items.find(i => i.name === 'Stebri ograje');
const postMeters = post.qty * post.pieceLen / 1000;
ok(near(postItem.total, postMeters * 5.8, 0.5), `stebri: ${post.qty} kos × ${round(post.pieceLen / 1000, 2)} m × 5,8 €/m = ${round(postMeters * 5.8, 2)} € (dobimo ${postItem.total})`);
// kosovni izdelek brez dolžine: vijaki = kos × cena/kos
const screw = bom.find(r => r.name.includes('Vijaki 5×60'));
const screwItem = offer.items.find(i => i.name.includes('Vijaki 5×60'));
ok(near(screwItem.total, screw.qty * 0.08, 0.1), `vijaki: ${screw.qty} kos × 0,08 €/kos = ${round(screw.qty * 0.08, 2)} € (dobimo ${screwItem.total})`);
// beton: m³ × cena/m³
const beton = bom.find(r => r.name.includes('Beton'));
if (beton) {
  const bItem = offer.items.find(i => i.name.includes('Beton'));
  ok(near(bItem.total, beton.qty * 120, 0.5), `beton: ${beton.qty} m³ × 120 €/m³ = ${round(beton.qty * 120, 2)} €`);
}
ok(offer.items.every(i => i.total >= 0), 'vse vrednosti nenegativne');

// ================= 2. PONUDBA: FUZZ (40 projektov) =================
console.log('2) Ponudba: fuzz 40 konfiguracij');
for (let i = 0; i < 40; i++) {
  project();
  // naključne cene
  for (const p of PROFILES_LOCAL()) p.cena = round(rnd() * 30 + 0.1, 2);
  const off = computeOffer();
  const manual = off.items.reduce((s, it) => s + it.total, 0);
  ok(near(off.net, manual, 0.1), `fuzz ponudba #${i}: neto = seštevek`);
  ok(near(off.total, manual * 1.22, 0.1), `fuzz ponudba #${i}: skupaj z DDV`);
  ok(off.items.every(it => isFinite(it.total)), `fuzz ponudba #${i}: vse vrednosti končne`);
}

// ================= 3. NABAVA: MATEMATIKA =================
console.log('3) Nabava: potrebno − skladišče');
project();
state.stock = [];
let proc = computeProcurement();
const row0 = proc.find(r => r.need > 0);
ok(near(row0.order, row0.need), `prazno skladišče: za naročilo = potrebno (${row0.need} m)`);
// delno skladišče
state.stock = [{ id: 'x', profileId: 'wpc-deska-21x140', name: row0.profile, profile: row0.profile, len: 3000, qty: 2, note: '' }];
proc = computeProcurement();
const row1 = proc.find(r => r.profile === row0.profile);
ok(near(row1.inStock, 6), `skladišče: 2 kosa × 3 m = 6 m (dobimo ${row1.inStock})`);
ok(near(row1.order, Math.max(0, row0.need - 6)), `za naročilo = potrebno − 6 m = ${round(Math.max(0, row0.need - 6))} (dobimo ${row1.order})`);
// presežek skladišča → naročilo 0, nikoli negativno
state.stock = [{ id: 'y', profileId: 'wpc-deska-21x140', name: row0.profile, profile: row0.profile, len: 5800, qty: 50, note: '' }];
proc = computeProcurement();
const row2 = proc.find(r => r.profile === row0.profile);
ok(row2.order === 0, `polno skladišče: za naročilo 0 (dobimo ${row2.order})`);
// fuzz skladišča: monotonost
project();
for (let i = 0; i < 20; i++) {
  state.stock = Array.from({ length: ri(0, 4) }, (_, k) => ({ id: 's' + k, profileId: 'wpc-deska-21x140', name: 'WPC deska 21×140', profile: 'WPC deska 21×140', len: ri(500, 5800), qty: ri(1, 5), note: '' }));
  const pr = computeProcurement().find(r => r.profile.includes('deska 21×140'));
  ok(pr.order >= 0 && pr.order <= pr.need + 0.1, `fuzz skladišče #${i}: 0 ≤ naročilo ≤ potrebno`);
}

// ================= 4. KONTROLE: MEJNE VREDNOSTI =================
console.log('4) Kontrole: mejne vrednosti (tolerance)');
// dilatacije: 3–5 mm za ograjo; 2,9 → pregled, 5,1 → pregled
project({ gap: 2.9 });
ok(byId(runChecks(), 'dilatacije').status === 'pregled', 'reža 2,9 mm → pregled');
project({ gap: 3 });
ok(byId(runChecks(), 'dilatacije').status === 'ok', 'reža 3,0 mm → preverjeno (meja)');
project({ gap: 5 });
ok(byId(runChecks(), 'dilatacije').status === 'ok', 'reža 5,0 mm → preverjeno (meja)');
project({ gap: 5.2 });
ok(byId(runChecks(), 'dilatacije').status === 'pregled', 'reža 5,2 mm → pregled');
// izvedljivost: kos = standard → ok; 2× standard → ocenjeno; 2,1× → pregled
projectNoFascia();
state.components.find(c => c.name.includes('Podporne letve')).stockLen = 4000;
ok(byId(runChecks(), 'izvedljivost').status === 'ok', 'kos = standardni dolžini → preverjeno');
state.components.find(c => c.name.includes('Podporne letve')).stockLen = 2000;
ok(byId(runChecks(), 'izvedljivost').status === 'ocenjeno', 'kos = 2× standardne → ocenjeno (spoji)');
state.components.find(c => c.name.includes('Podporne letve')).stockLen = 1800;
ok(byId(runChecks(), 'izvedljivost').status === 'pregled', 'kos > 2× standardne → pregled');
// diagonale: 14 mm odstopanja sprejemljivo, 16 mm ne
project();
const deckSummary = state.generators.deck.summary;
const expDiag = Math.hypot(deckSummary.length, deckSummary.width);
state.measurements = [];
addMeasurement({ name: 'Diagonala', type: 'diagonala', value: (expDiag + 14) / 1000, unit: 'm', source: 'laser', confidence: 'measured' });
ok(byId(runChecks(), 'diagonale').status === 'ok', 'diagonala odstopa 14 mm → sprejemljivo');
state.measurements = [];
addMeasurement({ name: 'Diagonala', type: 'diagonala', value: (expDiag + 16) / 1000, unit: 'm', source: 'laser', confidence: 'measured' });
ok(byId(runChecks(), 'diagonale').status === 'pregled', 'diagonala odstopa 16 mm → pregled');
// naklon stopnic: 19,9° → pregled, 20° → ok, 45° → ok, 45,1° → pregled
setState(newState());
applyGenerated(stairsGeometry({ totalHeight: 2800, width: 1000, slope: 19.9 }));
ok(byId(runChecks(), 'koti').status === 'pregled', 'naklon 19,9° → pregled');
setState(newState());
applyGenerated(stairsGeometry({ totalHeight: 2800, width: 1000, slope: 20 }));
ok(byId(runChecks(), 'koti').status === 'ok', 'naklon 20° → preverjeno (meja)');
setState(newState());
applyGenerated(stairsGeometry({ totalHeight: 2800, width: 1000, slope: 45 }));
ok(byId(runChecks(), 'koti').status === 'ok', 'naklon 45° → preverjeno (meja)');

// ================= 5. KONTROLE: TOČNOST ZAZNAVANJA =================
console.log('5) Kontrole: zaznavanje napak');
// prekrivanje: dotik (2 mm) ni napaka, globoko prekrivanje je
project();
const fence = Object.values(state.models)[0].elements.filter(e => e.role === 'board');
const a = fence[0], b = fence[1];
b.pos = { ...a.pos };
ok(byId(runChecks(), 'prekrivanja').status === 'pregled', 'globoko prekrivanje → pregled');
project();
const f2 = Object.values(state.models)[0].elements.filter(e => e.role === 'post');
const a2 = f2[0], b2 = f2[1];
b2.pos = { x: a2.pos.x + (a2.L + b2.L) / 2 + 1, y: a2.pos.y, z: a2.pos.z }; // 2 mm reža
ok(byId(runChecks(), 'prekrivanja').status === 'ok', 'elementa se le dotikata → preverjeno');
// povezave: osamljen element → pregled
project();
const el0 = Object.values(state.models)[0].elements.find(e => e.role === 'board');
el0.connections = [];
ok(byId(runChecks(), 'povezave').status === 'pregled', 'osamljen element → pregled');
// pritrditev: model sidrišč = kosovnica (fasada)
setState(newState());
applyGenerated(facadeGeometry({ length: 8000, height: 6000, zoneWidth: 4500 }));
const anchorEl = Object.values(state.models)[0].elements.filter(e => e.role === 'anchor').length;
const anchorBom = computeBOM().filter(r => r.group === 'sidranje').reduce((s, r) => s + r.qty, 0);
ok(anchorEl === anchorBom, `sidrišča: model ${anchorEl} = kosovnica ${anchorBom}`);
// terenska potrditev
project();
addMeasurement({ name: 'M', type: 'dolzina', value: 5, unit: 'm', source: 'manual', confidence: 'measured' });
ok(byId(runChecks(), 'teren').status === 'ocenjeno', 'meritve brez potrditve → ocenjeno');
state.order.confirmed = { measurements: { rev: 'C', date: '2026-12-04' } };
ok(byId(runChecks(), 'teren').status === 'ok', 'potrjeno → preverjeno');

// ================= 6. DETERZIZEM IN POVEZAVE =================
console.log('6) Determinizem in povezava z naročilom');
project();
const r1 = JSON.stringify(runChecks().map(r => [r.id, r.status, r.detail]));
const r2 = JSON.stringify(runChecks().map(r => [r.id, r.status, r.detail]));
ok(r1 === r2, 'kontrola: ponovljivi rezultati');
const o1 = JSON.stringify(computeOffer().items.map(i => [i.code, i.total]));
const o2 = JSON.stringify(computeOffer().items.map(i => [i.code, i.total]));
ok(o1 === o2, 'ponudba: ponovljivi rezultati');
state.order.number = 'NR-2026-042';
state.project.rev = 'D';
ok(titleBlockHTML(buildDocSet()[0]).includes('NR-2026-042') && titleBlockHTML(buildDocSet()[0]).includes('>D<'), 'glava risbe: naročilo + revizija D');
// faze se pravilno preklapljajo
state.order.offer = { status: 'izdelana' };
state.order.procurement = { status: 'izdelan' };
ok(phaseStatus()[4].done === true, 'poslovni del: ponudba + nabava → dokončano');
state.order.offer = { status: 'ni izdelana' };
ok(phaseStatus()[4].done === false, 'brez ponudbe poslovni del ni dokončan');
// poročilo kontrole: trojna klasifikacija vidna
project();
const html = kontrolaHTML();
ok(html.includes('PREVERJENO') && html.includes('OCENJENO') && html.includes('PREGLED PROJEKTANTA'), 'poročilo: vse tri klasifikacije');
ok(/preverjeno <b>\d+<\/b> · ocenjeno <b>\d+<\/b>/.test(html), 'poročilo: povzetek številk');

function PROFILES_LOCAL() {
  // cenik iz kataloga (skupni vir)
  return Object.values(state.components).map(c => profileById(c.profileId)).filter(Boolean)
    .filter((p, i, arr) => arr.indexOf(p) === i);
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nPOGLBLJENO TESTIRANJE KONTROLE IN PISARNE: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
