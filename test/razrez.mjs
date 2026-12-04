// TEST KOSOVNICE IN RAZREZA: QR nalepke (odkodiranje!), optimizacija razreza,
// skladišče ostankov, mase, primerjava strategij – kot bi jih preveril vodja delavnice.
import { round } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, profileById } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { planCuts, compareStrategies, labelPieces, qrContentForPiece } from '../js/cutplan.js';
import { qrMatrix, qrSVG, QRTooLong } from '../js/qr.js';
import { computeBOM, computeCut, compareCutStrategies } from '../js/output.js';
import jsQR from 'jsqr';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;

// ================= 1. QR KODE (odkodiranje!) =================
console.log('1) QR kode: odkodiranje nalepk');
function decodeQR(text, level = 'M') {
  const m = qrMatrix(text, level);
  const n = m.length, quiet = 4, scale = 4;
  const size = (n + 2 * quiet) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!m[y][x]) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const px = (x + quiet) * scale + dx, py = (y + quiet) * scale + dy;
      const i = (py * size + px) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  const res = jsQR(data, size, size);
  return res ? res.data : null;
}
const testLabels = [
  'D21-140-007',
  'WPC-D21-140|1666.7|Projekt Roksal|P3',
  'TE-N40-40-012',
  'kos s šumniki čžš',
  'A'.repeat(120),
];
for (const t of testLabels) {
  ok(decodeQR(t) === t, `QR se pravilno odkodira: "${t.slice(0, 30)}${t.length > 30 ? '…' : ''}"`);
}
ok(qrSVG('Nalepka', 22).includes('<svg') && qrSVG('Nalepka', 22).includes('rect'), 'QR SVG izrisan');
let tooLong = false;
try { qrMatrix('X'.repeat(300)); } catch (e) { tooLong = e instanceof QRTooLong; }
ok(tooLong, 'preveč dolga vsebina: jasna napaka');
ok(decodeQR(qrContentForPiece({ label: 'OS-001', len: 1250.5 }, 'Projekt', 'P1')) !== null, 'vsebina nalepke kosa odkodirana');

// ================= 2. OPTIMIZACIJA RAZREZA =================
console.log('2) Optimizacija razreza: kosi, žaga, palice, odpad');
const pieces = [];
for (let i = 0; i < 12; i++) pieces.push({ len: 1000 + i * 370, name: 'test' });
for (let i = 0; i < 5; i++) pieces.push({ len: 5750, name: 'test' });
const plan = planCuts(pieces, { stockLen: 5800, kerf: 3, minOffcut: 300, useOffcuts: false });
// vsak kos postavljen natanko enkrat
const placed = plan.bars.flatMap(b => b.cuts.map(c => c.len));
ok(placed.length === pieces.length, `vseh ${pieces.length} kosov postavljenih (${placed.length})`);
ok(near(placed.reduce((s, v) => s + v, 0), pieces.reduce((s, p) => s + p.len, 0), 2), 'skupna dolžina kosov ohranjena');
// nobena palica ni prepolna (žaga med kosi)
ok(plan.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * 3 <= b.stockLen + 1), 'nobena palica ni prepolna');
// kos 5750 potrebuje svojo palico (5750 + žaga > prostor za še en kos)
const bigBars = plan.bars.filter(b => b.cuts.some(c => c.len === 5750));
ok(bigBars.every(b => b.cuts.length === 1), 'palica s kosom 5750 mm vsebuje le ta kos');
// odpad izračunano
ok(plan.wastePct > 0 && plan.wastePct < 60, `izračunan odpad ${plan.wastePct} %`);
// predolgi kosi se razrežejo
const over = planCuts([{ len: 11500, name: 'dolg' }], { stockLen: 5800, kerf: 3 });
ok(over.cuts.length === 2 && over.splitCount === 1, 'kos 11500 mm razrezan na 2 dela (spoj)');
ok(over.cuts.every(c => c.len <= 5800), 'razdeljeni kosi ne presegajo standardne dolžine');
// ročni kos natanko dolžine palice
const exact = planCuts([{ len: 5800, name: 'ravno' }], { stockLen: 5800, kerf: 3 });
ok(exact.barsCount === 1 && exact.wastePct === 0, 'kos 5800 mm natanko ena palica, 0 % odpada');

// ================= 3. SKLADIŠČE OSTANKOV =================
console.log('3) Skladišče ostankov');
const needs = [{ len: 2500, name: 'a' }, { len: 2500, name: 'b' }, { len: 2500, name: 'c' }];
const noStock = planCuts(needs, { stockLen: 5800, kerf: 3, useOffcuts: false });
ok(noStock.barsCount === 2, 'brez skladišča: 2 palici (2500+3+2500 v eni)');
const withStock = planCuts(needs, { stockLen: 5800, kerf: 3, useOffcuts: true, offcuts: [{ id: 'o1', len: 2600, qty: 2 }] });
ok(withStock.barsCount === 1 && withStock.offcutsUsed === 2, `skladišče uporabljeno: ${withStock.offcutsUsed} ostankov, ${withStock.barsCount} nova palica`);
ok(withStock.savedOffcuts.every(s => s.len >= 300), 'shranjeni ostanki nad mejo');
// ohranjanje uporabnih ostankov
const remain = planCuts([{ len: 4000, name: 'x' }], { stockLen: 5800, kerf: 3, minOffcut: 300, useOffcuts: false });
ok(remain.savedOffcuts.length === 1 && near(remain.savedOffcuts[0].len, 5800 - 4000), `odrezan ostanek ${round(remain.savedOffcuts[0]?.len || 0)} mm shranjen`);

// ================= 4. PRIMERJAVA STRATEGIJ =================
console.log('4) Primerjava razreznih rešitev');
const mixed = [];
for (let i = 0; i < 30; i++) mixed.push({ len: 900 + (i * 613) % 4200, name: 'm' });
const variants = compareStrategies(mixed, { stockLen: 6000, kerf: 3, minOffcut: 300, offcuts: [{ id: 'w1', len: 3100, qty: 3 }] });
ok(variants.length === 4, 'štiri strategije na voljo');
ok(variants.every(v => v.bars > 0 && v.wastePct >= 0), 'vse strategije vrnejo veljavne rezultate');
ok(variants.some(v => v.offcutsUsed > 0), 'strategije z ostanki jih dejansko porabijo');
ok(variants.filter(v => !v.useOffcuts).every(v => v.offcutsUsed === 0), 'brez skladišča ni porabljenih ostankov');

// ================= 5. KOSOVNICA: MERE IN MASE =================
console.log('5) Kosovnica: koda, prerez, masa, dolžina kosa');
setState(newState());
const F = wpcFenceGeometry({ segments: [{ length: 6000 }], height: 1800, postSpacingMax: 2000, mount: 'ground' });
applyGenerated(F);
const bom = computeBOM();
const boards = bom.find(r => r.name === 'WPC deske ograje');
ok(boards && boards.code === 'WPC-D21-140', `koda profila: ${boards ? boards.code : '?'}`);
ok(boards && boards.spec.includes('21×140'), 'prerez naveden');
ok(boards && boards.pieceLenText !== '—', `dolžina posameznega kosa: ${boards ? boards.pieceLenText : '?'}`);
// ročni izračun mase: deske = Σ kosov × 3,38 kg/m
const expMass = boards.totalLen / 1000 * 3.38;
ok(near(boards.mass, expMass, expMass * 0.02 + 0.1), `masa desk ${boards.mass} kg = ročni izračun ${round(expMass, 1)} kg`);
const posts = bom.find(r => r.name === 'Stebri ograje');
ok(posts.qty === 4, `4 stebri (6000 mm / 2000 mm) = ${posts.qty}`);
ok(near(posts.mass, posts.qty * 2.2 * 3.77, 1), `masa stebrov ${posts.mass} kg = ${posts.qty} × 2,2 m × 3,77 kg/m`);
const screws = bom.find(r => r.name && r.name.includes('Vijaki 5×60'));
ok(screws && screws.mass > 0 && screws.qty > 0, `vijaki: ${screws ? screws.qty : 0} kos, ${screws ? screws.mass : 0} kg`);
// palice in odpad v kosovnici
const cut = computeCut();
const cutBoards = cut.groups.find(g => g.profile.includes('21×140'));
ok(cutBoards && cutBoards.barsCount > 0, `potrebne palice: ${cutBoards ? cutBoards.barsCount : 0}`);
ok(cutBoards && cutBoards.wastePct >= 0, `odpad: ${cutBoards ? cutBoards.wastePct : 0} %`);

// ================= 6. OZNAKE KOSOV =================
console.log('6) Oznake kosov');
const labels = [];
for (const g of cut.groups) for (const b of g.bars) for (const c of b.cuts) labels.push(c.label);
ok(labels.length > 20, `${labels.length} označenih kosov`);
ok(new Set(labels).size === labels.length, 'vse oznake unikatne');
ok(labels.every(l => l && l.includes('-')), 'oznake v obliki KODA-številka');
ok(labels.some(l => l.includes('/')) || (() => {
  const pc = labelPieces([{ len: 11500, name: 'dolg' }], 'X');
  const pl2 = planCuts(pc, { stockLen: 5800, kerf: 3 });
  return pl2.cuts.every(c => c.label && c.label.includes('/'));
})(), 'razrezani dolgi kosi dobijo pod-oznako (npr. X-001/1)');

// ================= 7. INTEGRACIJA: CEL PROJEKT =================
console.log('7) Integracija: kosovnica in razrez celotnega projekta');
setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }] }));
applyGenerated(deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5 }));
applyGenerated(stairsGeometry({ totalHeight: 2800, width: 1000 }));
applyGenerated(facadeGeometry({ length: 8000, height: 6000, openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno' }] }));
const bomAll = computeBOM();
ok(bomAll.every(r => r.code && r.mass >= 0), 'vsaka pozicija ima kodo in maso');
const totalMass = bomAll.reduce((s, r) => s + r.mass, 0);
ok(totalMass > 500 && totalMass < 20000, `skupna masa projekta ${round(totalMass, 1)} kg (smiselno)`);
const cutAll = computeCut();
ok(cutAll.groups.every(g => g.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * cutAll.kerf <= b.stockLen + 1 || b.source === 'skladišče')), 'razrez celotnega projekta veljaven');
// vijaki in sponke prisotni v kosovnici
ok(bomAll.some(r => r.name.toLowerCase().includes('vijak')), 'vijaki v kosovnici');
ok(bomAll.some(r => r.name.toLowerCase().includes('sponk') || r.name.toLowerCase().includes('kotnik')), 'sponke/kotniki v kosovnici');
ok(bomAll.some(r => r.group === 'sidranje'), 'pritrilni elementi v kosovnici');
// primerjava strategij na celotnem projektu
const cmp = compareCutStrategies();
ok(cmp.size >= 4, `primerjava za ${cmp.size} profilov`);
for (const [profile, vars] of cmp) ok(vars.length === 4, `primerjava za ${profile}: 4 strategije`);

// ================= 8. UPORABA V DELAVNICI =================
console.log('8) Podatki za delavnico');
// oznaka + QR vsebina za vsak kos
let qrOk = 0;
for (const g of cutAll.groups.slice(0, 3)) for (const b of g.bars.slice(0, 1)) for (const c of b.cuts.slice(0, 3)) {
  const content = qrContentForPiece({ label: c.label, len: c.len, profileCode: g.code }, 'Projekt', 'P1');
  if (decodeQR(content) === content) qrOk++;
}
ok(qrOk > 0, `${qrOk} delavniških nalepk uspešno odkodiranih`);
// shranjevanje ostankov v skladišče
state.cut.offcuts = [];
const res2 = computeCut();
ok(res2.savedOffcuts.length > 0, `uporabnih ostankov za skladišče: ${res2.savedOffcuts.length}`);
ok(res2.warehouseUsed === 0, 'prazno skladišče: nič porabljenega');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST KOSOVNICE IN RAZREZA: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
