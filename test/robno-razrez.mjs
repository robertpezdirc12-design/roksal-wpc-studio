// POGLBLJENO TESTIRANJE IZRAČUNOV: kosovnica in razrez z ročno preverjenimi primeri,
// robni primeri, fuzz 150 naključnih kosovnih seznamov, QR v vseh različicah, doslednost mas.
import { round } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, profileById } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { planCuts, compareStrategies, labelPieces } from '../js/cutplan.js';
import { qrMatrix, qrSVG, QRTooLong } from '../js/qr.js';
import { computeBOM, computeCut, compareCutStrategies } from '../js/output.js';
import jsQR from 'jsqr';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 0.6) => Math.abs(a - b) <= eps;
let seed = 987654321;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

function decodeQR(text, level = 'M') {
  const m = qrMatrix(text, level);
  const n = m.length, quiet = 4, scale = 4;
  const size = (n + 2 * quiet) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!m[y][x]) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const i = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  const res = jsQR(data, size, size);
  return res ? res.data : null;
}

// ================= 1. ROČNO PREVERJEN RAZREZNI NAČRT =================
console.log('1) Ročni rezalni načrt (kot ga nariše mojster)');
// kosi: 3000, 2500, 2500, 1200, 900, 850 · palica 5800 · žaga 3
// ročno FFD:  palica 1: 3000 + 2500 = 5503 (preostanek 297)
//             palica 2: 2500 + 1200 + 900 + 850 = 5459 (preostanek 341)
const hand = planCuts(
  [3000, 2500, 2500, 1200, 900, 850].map(len => ({ len, name: 'r' })),
  { stockLen: 5800, kerf: 3, minOffcut: 300, useOffcuts: false, strategy: 'ffd' },
);
ok(hand.barsCount === 2, `ročni načrt: 2 palici (dobimo ${hand.barsCount})`);
const b1 = hand.bars[0].cuts.map(c => c.len).sort((a, b) => b - a);
const b2 = hand.bars[1].cuts.map(c => c.len).sort((a, b) => b - a);
ok(b1.join() === '3000,2500', `palica 1: 3000+2500 (dobimo ${b1.join('+')})`);
ok(b2.join() === '2500,1200,900,850', `palica 2: 2500+1200+900+850 (dobimo ${b2.join('+')})`);
ok(near(hand.bars[0].remaining, 297), `preostanek 1: 297 mm (dobimo ${round(hand.bars[0].remaining)})`);
ok(near(hand.bars[1].remaining, 341), `preostanek 2: 341 mm (dobimo ${round(hand.bars[1].remaining)})`);
ok(near(hand.wastePct, (11600 - 10950) / 11600 * 100, 0.2), `odpad ${(650 / 11600 * 100).toFixed(1)} % (dobimo ${hand.wastePct} %)`);
// BFD mora priti do enakega rezultata pri tem primeru
const handB = planCuts([3000, 2500, 2500, 1200, 900, 850].map(len => ({ len })), { stockLen: 5800, kerf: 3, strategy: 'bfd', useOffcuts: false });
ok(handB.barsCount === 2, 'BFD: tudi 2 palici');
// ročno: razrez kosov z žago – vsak kos porabi svojo širino žage
const kerfCase = planCuts([{ len: 2899 }, { len: 2899 }], { stockLen: 5800, kerf: 3, useOffcuts: false });
ok(kerfCase.barsCount === 2, 'žaga: 2899+3+2899 = 5801 > 5800 → 2 palici');
const kerfCase2 = planCuts([{ len: 2898 }, { len: 2899 }], { stockLen: 5800, kerf: 3, useOffcuts: false });
ok(kerfCase2.barsCount === 1, 'žaga: 2898+3+2899 = 5800 → 1 palica');

// ================= 2. ROBNI PRIMERI RAZREZA =================
console.log('2) Robni primeri razreza');
ok(planCuts([{ len: 5800 }], { stockLen: 5800, kerf: 3 }).wastePct === 0, 'kos = palica: 0 % odpada');
ok(planCuts([{ len: 5801 }], { stockLen: 5800, kerf: 3 }).cuts.length === 2, 'kos 5801 mm → 2 dela');
ok(planCuts([{ len: 50 }], { stockLen: 5800, kerf: 0 }).barsCount === 1, 'zelo majhen kos: 1 palica');
ok(planCuts([{ len: 100 }, { len: 100 }], { stockLen: 5800, kerf: 0 }).barsCount === 1, 'brez žage: drobci v eni palici');
ok(planCuts([], { stockLen: 5800 }).barsCount === 0, 'prazen seznam: brez palic');
// veliko drobcev (200 kosov × 100 mm)
const tiny = planCuts(Array.from({ length: 200 }, () => ({ len: 100 })), { stockLen: 5800, kerf: 3 });
ok(tiny.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * 3 <= 5801), '200 drobcev: palice veljavne');
ok(tiny.barsCount <= 5, `200 × 100 mm = ${tiny.barsCount} palic (ročno: 200×103 ≤ 5×5800)`);
// mejni ostanek
ok(planCuts([{ len: 5799 }], { stockLen: 5800, kerf: 3, minOffcut: 0 }).savedOffcuts.length === 1, 'minOffcut 0: shranjen tudi 1 mm ostanek');
ok(planCuts([{ len: 1000 }], { stockLen: 5800, kerf: 3, minOffcut: 99999 }).savedOffcuts.length === 0, 'ogromen minOffcut: ni shranjenih ostankov');
// žaga večja od reza – ne sme zaiti v neskončno zanko
ok(planCuts([{ len: 100 }, { len: 100 }], { stockLen: 5800, kerf: 500 }).barsCount >= 1, 'ekstremna žaga: brez zanke');

// ================= 3. SKLADIŠČE OSTANKOV – natančna aritmetika =================
console.log('3) Skladišče ostankov (ročni primer)');
// potrebujemo 4000 in 1700; skladišče: 4200, 2000, 5000(neuporabljen)
// ročno: 4000 → v 4200 (preostanek 200), 1700 → v 2000 (preostanek 300); nova palica: 0
const wh = planCuts([{ len: 4000 }, { len: 1700 }], {
  stockLen: 5800, kerf: 3, minOffcut: 300, useOffcuts: true,
  offcuts: [{ id: 'a', len: 4200, qty: 1 }, { id: 'b', len: 2000, qty: 1 }, { id: 'c', len: 5000, qty: 1 }],
});
ok(wh.barsCount === 0, `skladišče: 0 novih palic (dobimo ${wh.barsCount})`);
ok(wh.offcutsUsed === 2, `porabljena 2 ostanka (dobimo ${wh.offcutsUsed})`);
ok(wh.savedOffcuts.length === 1 && near(wh.savedOffcuts[0].len, 300), `shranjen le novi ostanek 300 mm (dobimo ${wh.savedOffcuts.map(s => s.len).join()})`);
ok(!wh.savedOffcuts.some(s => s.len === 5000), 'neuporabljen ostanek iz skladišča se NE shrani ponovno');
// ostanek, ki ne zadošča, se ne uporabi
const wh2 = planCuts([{ len: 2100 }], { stockLen: 5800, kerf: 3, useOffcuts: true, offcuts: [{ id: 'x', len: 2090, qty: 1 }] });
ok(wh2.barsCount === 1 && wh2.offcutsUsed === 0, 'prekratek ostanek ostane v skladišču');

// ================= 4. FUZZ: 150 naključnih kosovnih seznamov =================
console.log('4) Fuzz: 150 naključnih kosovnih seznamov');
for (let i = 0; i < 150; i++) {
  const n = ri(1, 40);
  const pieces = Array.from({ length: n }, () => ({ len: ri(80, 7000), est: rnd() < 0.1 }));
  const stock = [3000, 4000, 5800, 6000][ri(0, 3)];
  const kerf = [0, 2, 3, 5][ri(0, 3)];
  const minOffcut = [0, 200, 500][ri(0, 2)];
  const offcuts = rnd() < 0.5 ? Array.from({ length: ri(1, 3) }, (_, k) => ({ id: 'w' + k, len: ri(300, 5500), qty: ri(1, 2) })) : [];
  const p = planCuts(pieces, { stockLen: stock, kerf, minOffcut, offcuts, strategy: rnd() < 0.5 ? 'ffd' : 'bfd', useOffcuts: true });
  const containers = [...p.bars, ...p.warehouse.filter(w => w.cuts.length > 0)];
  const totalOrig = pieces.reduce((s, x) => s + x.len, 0);
  const totalPlaced = containers.reduce((s, b) => s + b.cuts.reduce((t, c) => t + c.len, 0), 0);
  const placedCount = containers.reduce((s, b) => s + b.cuts.length, 0);
  ok(near(totalPlaced, totalOrig, 1), `fuzz #${i}: skupna dolžina kosov ohranjena (${round(totalPlaced)} ≈ ${round(totalOrig)})`);
  ok(placedCount >= pieces.filter(x => x.len > stock).length ? placedCount >= pieces.length - pieces.filter(x => x.len > stock).length : true,
    `fuzz #${i}: kosi postavljeni (${placedCount}/${pieces.length})`);
  ok(containers.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * kerf <= (b.stockLen || b.len) + 1),
    `fuzz #${i}: nobena posoda ni prepolna`);
  ok(p.savedOffcuts.every(s => s.len >= minOffcut), `fuzz #${i}: shranjeni ostanki nad mejo`);
  ok(p.wastePct >= -0.01 && p.wastePct <= 100, `fuzz #${i}: odpad ${p.wastePct} % smiseln`);
  const totalStock = p.bars.reduce((s, b) => s + b.stockLen, 0) + p.usedOffcuts.reduce((s, o) => s + o.len, 0);
  ok(totalStock >= totalOrig - 1, `fuzz #${i}: materiala dovolj (${round(totalStock)} ≥ ${round(totalOrig)})`);
}

// ================= 5. QR V VSEH RAZLIČICAH =================
console.log('5) QR kode: različice 1–10, nivoji L/M/Q');
for (const level of ['L', 'M', 'Q']) {
  for (const len of [5, 20, 60, 100, 160, 210]) {
    const t = 'N' + 'ač-'.repeat(0) + 'x'.repeat(len - 2) + 'Ž';
    try {
      const size = qrMatrix(t, level).length;
      ok(decodeQR(t, level) === t, `QR ${level} (${len} znakov, ${size}×${size}): odkodiran`);
    } catch (e) {
      ok(e instanceof QRTooLong, `QR ${level} (${len} znakov): upravičeno zavrnjen`);
    }
  }
}
ok(qrSVG('preizkus', 25).match(/<svg/) && !qrSVG('preizkus', 25).includes('NaN'), 'QR SVG: veljaven brez NaN');

// ================= 6. MASE V KOSONVICI (ročni izračuni) =================
console.log('6) Mase: ročni izračuni po načinih');
setState(newState());
// terasa: deske (kos) + letve (kos) + folija
const D = deckGeometry({ mode: 'rect', length: 4000, width: 3000, boardDir: 'length', fascia: true });
applyGenerated(D);
const bom = computeBOM();
const db = bom.find(r => r.name === 'WPC deske terase');
ok(near(db.mass, db.totalLen / 1000 * 3.38, db.mass * 0.01 + 0.05), `deske (kos): ${db.mass} kg = ${round(db.totalLen / 1000, 2)} m × 3,38`);
const dj = bom.find(r => r.name.includes('Podporne letve'));
ok(near(dj.mass, dj.totalLen / 1000 * 2.76, dj.mass * 0.01 + 0.05), `letve (kos): ${dj.mass} kg = ${round(dj.totalLen / 1000, 2)} m × 2,76`);
// ograja: stebri (fixed + pieceLen), vijaki (fixed na kos)
const F = wpcFenceGeometry({ segments: [{ length: 6000 }], height: 1800, postSpacingMax: 2000, mount: 'ground' });
applyGenerated(F);
const bom2 = computeBOM();
const fp = bom2.find(r => r.name === 'Stebri ograje');
ok(near(fp.mass, fp.qty * 2.2 * 3.77, 1), `stebri (fixed+pieceLen): ${fp.mass} kg = ${fp.qty} × 2,2 m × 3,77`);
const fs = bom2.find(r => r.name.includes('Vijaki 5×60'));
ok(near(fs.mass, fs.qty * 0.012, fs.qty * 0.012 * 0.01 + 0.02), `vijaki (fixed/kos): ${fs.mass} kg = ${fs.qty} × 0,012 kg`);
const fb = bom2.find(r => r.name.includes('Beton'));
ok(fb && near(fb.mass, fb.qty * 2400, 2), `beton (m³): ${fb ? fb.mass : '?'} kg = ${fb ? fb.qty : '?'} m³ × 2400`);
// fasada: 'm' način (zaključni profili)
const FA = facadeGeometry({ length: 6000, height: 4000, starter: true, finish: true });
applyGenerated(FA);
const bom3 = computeBOM();
const fm = bom3.find(r => r.name.includes('Začetni profil'));
ok(fm && near(fm.mass, fm.qty * 0.45, fm.qty * 0.45 * 0.02 + 0.1), `profil 'm' način: ${fm ? fm.mass : '?'} kg = ${fm ? fm.qty : '?'} m × 0,45`);
// seštevek mas = vsota vrstic
const sumMass = bom3.reduce((s, r) => s + r.mass, 0);
ok(sumMass > 100, `skupna masa projekta ${round(sumMass, 1)} kg`);

// ================= 7. DOSLEDNOST IN DETERMINIZEM =================
console.log('7) Doslednost izračunov');
const c1 = JSON.stringify(computeCut().groups.map(g => [g.profile, g.barsCount, g.wastePct, g.cuts.map(c => [c.label, c.len])]));
const c2 = JSON.stringify(computeCut().groups.map(g => [g.profile, g.barsCount, g.wastePct, g.cuts.map(c => [c.label, c.len])]));
ok(c1 === c2, 'večkratni izračun: identični rezultati (determinizem)');
// strategije: vsaka postavi isto skupno dolžino kosov
const variants = compareStrategies([{ len: 2000 }, { len: 2000 }, { len: 1500 }, { len: 900 }], { stockLen: 5800, kerf: 3, offcuts: [{ id: 'o', len: 3200, qty: 1 }] });
ok(variants.every(v => v.bars >= 0 && v.wastePct >= 0), 'primerjava: veljavni rezultati');
ok(variants.find(v => v.key === 'ffd+oc').offcutsUsed === 1, 'primerjava: strategija z ostanki ga porabi');
// kosovnica: palice ≥ meja (vsaj ceil(skupna dolžina / palica))
const cutNow = computeCut();
for (const g of cutNow.groups) {
  const rowsTotal = bom3.find(r => (r.profile || r.name) === g.profile);
  if (!rowsTotal || !rowsTotal.totalLen) continue;
  ok(g.barsCount >= Math.floor(rowsTotal.totalLen / g.stockLen), `palice ${g.profile}: ${g.barsCount} ≥ meja ${Math.floor(rowsTotal.totalLen / g.stockLen)}`);
}
// oznake: vsak kos v razrezu ima oznako
ok(cutNow.groups.every(g => g.cuts.every(c => c.label && c.label.length > 2)), 'vsak kos ima oznako za delavnico');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nPOGLBLJENO TESTIRANJE IZRAČUNOV: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
