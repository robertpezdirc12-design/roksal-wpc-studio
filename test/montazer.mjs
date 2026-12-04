// MONTERJEV TEST: praktična kontrola mer – kot bi monter pred montažo izmeril risbo z metrom.
// Neodvisni pričakovani izračuni (ročne formule) se primerjajo z dejanskim modelom, kotami,
// kosovnico in razrezom.
import { dist, round, polyArea } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, entityLength, resolveAnchor } from '../js/state.js';
import { dimValue, dimText, dimPrimitives } from '../js/dims.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { computeBOM, computeCut } from '../js/output.js';

let failed = 0;
const ok = (c, m) => { if (c) console.log('  ✓', m); else { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;
const view = (id) => state.views.find(v => v.id === id);
const dimVals = (id) => (view(id)?.dims || []).map(d => dimValue(d, view(id)));
// besedila kot, kot jih monter prebere z risbe
const dimTexts = (id) => (view(id)?.dims || []).flatMap(d =>
  dimPrimitives(d, { view: view(id), textH: 120 }).filter(p => p.kind === 'text').map(p => p.text));

setState(newState());

// ================= 1. FASADA =================
console.log('1) FASADA 8000 × 6000 – mere na risbah');
const FP = {
  name: 'Fasada', length: 8000, height: 6000, boardDir: 'horizontal',
  boardProfile: 'wpc-deska-21x140', gap: 5, battenSpacing: 500, counter: true,
  counterSpacing: 600, vent: 30, substrate: 'beton', anchorSpacing: 500, zoneWidth: 4500,
  openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' },
             { x: 5200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' },
             { x: 3400, y: 0, w: 1000, h: 2100, type: 'vrata', label: 'vrata' }],
  obstacles: [{ x: 200, y: 0, w: 150, h: 6000, label: 'žleb' }],
  corner: true, cornerReturn: 300, starter: true, finish: true, mesh: true,
};
const F = facadeGeometry(FP);
applyGenerated(F);

// ročni izračun (kot monter s kalkulatorjem):
//   korak vrste = 140 + 5 = 145 mm
//   vrst = floor((6000 − 2×5) / 145) = 41
//   coni: 0–4500, 4500–8000 (dilatacija 10 mm)
//   letve: x = 250, 750, … (razmik 500) · prečne: y = 300, 900, … (razmik 600)
const stepExpected = 145;
const rowsExpected = Math.floor((6000 - 10) / 145);
ok(F.summary.boardDir === 'horizontal', 'smer desk: vodoravno');
const fD = dimVals('fac-elev');
ok(fD.some(v => near(v, 8000)), 'kota dolžine fasade = 8000 mm');
ok(fD.some(v => near(v, 6000)), 'kota višine fasade = 6000 mm');
ok(fD.some(v => near(v, 4500)) && fD.some(v => near(v, 3500)) || (dimTexts('fac-elev').includes('4500') && dimTexts('fac-elev').includes('3500')), 'coni: koti 4500 + 3500 = 8000 mm');
ok(fD.filter(v => near(v, 1200)).length >= 2, 'okni: širini 1200 mm na risbi');
ok(fD.some(v => near(v, 1000)), 'vrata: širina 1000 mm na risbi');

// mere desk: razdalja med zaporednimi vrstami na razporedi desk = 145 mm
const boardLines = view('fac-boards').entities.filter(e => e.meta?.role === 'board');
const rowYs = [...new Set(boardLines.map(e => Math.round(e.pts[0].y)))].sort((a, b) => a - b);
ok(near(rowYs[1] - rowYs[0], stepExpected), `razmik vrst desk = ${rowYs[1] - rowYs[0]} mm (pričakovano ${stepExpected})`);
ok(near(rowYs.length, rowsExpected, 2), `število vrst desk = ${rowYs.length} (ročni izračun ${rowsExpected})`);
// skupna dolžina kosov desk = pokritje površine brez odprtin, ovire in dilatacije (ročni seštevek po vrsticah)
const boardSum = boardLines.reduce((s, e) => s + entityLength(e), 0);
let coverageExpected = 0;
for (const y of rowYs) {
  let span = 8000 - 10 - 150; // obod − dilatacija − žleb (polna višina)
  for (const o of FP.openings) if (y > o.y + 2 && y < o.y + o.h - 2) span -= o.w;
  coverageExpected += span;
}
ok(Math.abs(boardSum - coverageExpected) < coverageExpected * 0.02, `skupna dolžina desk ${Math.round(boardSum)} mm = ročni seštevek ${Math.round(coverageExpected)} mm (±2 %)`);

// podkonstrukcija: razmiki med letvami in sidri
const sub = view('fac-sub').entities;
const battenXs = [...new Set(sub.filter(e => e.meta?.role === 'batten' && e.pts[0].x === e.pts[1].x).map(e => Math.round(e.pts[0].x)))].sort((a, b) => a - b);
ok(near(battenXs[1] - battenXs[0], 500), `razmik nosilnih letev = ${battenXs[1] - battenXs[0]} mm (zahtevano 500)`);
const counterYs = [...new Set(sub.filter(e => e.meta?.role === 'counter' && e.pts[0].y === e.pts[1].y).map(e => Math.round(e.pts[0].y)))].sort((a, b) => a - b);
ok(near(counterYs[1] - counterYs[0], 600), `razmik prečnih letev = ${counterYs[1] - counterYs[0]} mm (zahtevano 600)`);
// sidra: največji razmik na isti prečni letvi ≤ 500 mm
const anchors = sub.filter(e => e.meta?.role === 'anchor').map(e => e.pts[0]);
let maxAnchorGap = 0;
for (const c of sub.filter(e => e.meta?.role === 'counter')) {
  const onLine = anchors.filter(a => near(a.y, c.pts[0].y, 2) && a.x >= c.pts[0].x - 5 && a.x <= c.pts[1].x + 5).sort((a, b) => a.x - b.x);
  for (let i = 1; i < onLine.length; i++) maxAnchorGap = Math.max(maxAnchorGap, onLine[i].x - onLine[i - 1].x);
}
ok(maxAnchorGap <= 501, `največji razmik sidranja = ${Math.round(maxAnchorGap)} mm (dovoljeno ≤ 500)`);
ok(F.summary.anchorQty === anchors.length, `število sidrišč ${anchors.length} = izračunu ${F.summary.anchorQty}`);
// prereza: prezračevalni prostor = 30 mm (kota na obeh prerezih)
ok(dimVals('fac-sect-h').some(v => near(v, 30)) && dimVals('fac-sect-v').some(v => near(v, 30)), 'prezračevalni prostor 30 mm označen na obeh prerezih');
ok(dimVals('fac-sect-h').some(v => near(v, 21)), 'debelina WPC deske 21 mm na prerezu');
// 4 sloji označeni
for (const lbl of ['nosilna podlaga', 'sidranje', 'podkonstrukcija', 'wpc obloga']) {
  ok(view('fac-fix').entities.some(e => e.type === 'text' && (e.text || '').toLowerCase().includes(lbl)), `detajl pritrdilnega sistema vsebuje »${lbl}«`);
}
// kosi: seštevek kosov v razrezu = kosovnica
const bomF = computeBOM();
const deskF = bomF.find(r => r.name === 'WPC deske fasade');
ok(deskF && deskF.pieces.length === F.summary.boardPieces, `kosovnica: ${deskF ? deskF.pieces.length : 0} kosov desk = modelu`);
ok(near(deskF.totalLen, boardSum, 2), 'kosovnica: skupna dolžina desk = seštevku kosov na risbi');
ok(bomF.some(r => r.group === 'podlaga' && near(r.qty, 48, 0.1)), 'kosovnica: nosilna podlaga 48 m² (8×6)');
ok(bomF.some(r => r.group === 'sidranje' && r.qty === F.summary.anchorQty), `kosovnica: sidranje ${F.summary.anchorQty} kosov`);

// ================= 2. TERASA =================
console.log('2) TERASA 6000 × 4000 – mere na risbah');
const DP = {
  name: 'Terasa', mode: 'rect', length: 6000, width: 4000, boardDir: 'length',
  boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800, joistProfile: 'wpc-letev-40x60',
  joistSpacing: 350, supportSpacing: 500, height: 150, fascia: true, slopePct: 1.5, slopeDir: 'x+',
  wallGap: 10,
};
const D = deckGeometry(DP);
applyGenerated(D);
// ročno: vrst = floor((4000 − 2×10)/145) + 1 = 28 · letve: floor(6000/350)+1 = 18
ok(near(D.summary.boardCount, Math.floor((4000 - 20) / 145) + 1), `vrst desk ${D.summary.boardCount} = ročni izračun ${Math.floor((4000 - 20) / 145) + 1}`);
ok(near(D.summary.joistCount, Math.floor(6000 / 350) + 1), `letev ${D.summary.joistCount} = ročni izračun ${Math.floor(6000 / 350) + 1}`);
const jLines = view('deck-joists').entities.filter(e => e.meta?.role === 'joist').map(e => Math.round(e.pts[0].x)).sort((a, b) => a - b);
ok(near(jLines[1] - jLines[0], 353, 1), `dejanski razmik letev na risbi = ${jLines[1] - jLines[0]} mm (6000/17)`);
ok(dimVals('deck-plan').some(v => near(v, 6000)) && dimVals('deck-plan').some(v => near(v, 4000)), 'tloris: koti 6000 × 4000 mm');
const deckSum = view('deck-boards').entities.filter(e => e.meta?.role === 'board').reduce((s, e) => s + entityLength(e), 0);
// 28 vrst × (6000 − 20 robnih rež) = seštevek dolžin kosov
ok(near(deckSum, 28 * 5980, 28 * 5980 * 0.06), `pokritje desk: ${Math.round(deckSum)} mm ≈ 28 × 5980 mm`);

// ================= 3. STOPNICE =================
console.log('3) STOPNICE H=2800 – mere na risbah');
const S = stairsGeometry({ name: 'Stopnice', totalHeight: 2800, width: 1000, availableLength: 4500 });
applyGenerated(S);
// ročno: n = ceil(2800/175) = 16 → h = 175 · g = 630 − 2×175 = 280 → tek = 16×280 = 4480
ok(near(S.summary.steps, 16) && near(S.summary.riser, 175), `16 stopnic × 175 mm = 2800 mm`);
ok(near(S.summary.tread, 280), 'pohod 280 mm (formula udobja)');
ok(near(S.summary.runTotal, 4480), `tek 4480 mm = 16 × 280`);
ok(near(S.summary.comfort, 2 * 175 + 280, 1), `2h+g = ${S.summary.comfort} mm (priporočeno 600–650)`);
const sD = dimVals('stair-side');
ok(sD.some(v => near(v, 2800)) && sD.some(v => near(v, 4480)) && sD.some(v => near(v, 280)) && sD.some(v => near(v, 175)), 'stranski pogled: kote 2800 / 4480 / 280 / 175');
const pD = dimVals('stair-plan');
ok(pD.some(v => near(v, 4480)) && pD.some(v => near(v, 1000)), 'tloris: kota teka 4480 in širine 1000 mm');
ok(near(S.summary.riser * S.summary.steps, 2800, 1), 'kontrola: višina stopnic × število = skupna višina');

// ================= 4. WPC OGRAJA (LOMLJENA) =================
console.log('4) WPC OGRAJA – lomljena ograja, vogali brez dvojnega štetja');
// ročno (monter s kalkulatorjem):
//   odsek 1: 5000 mm, zavoj 90°, odsek 2: 4000 mm · razmik stebrov ≤ 2000
//   odsek 1: vrata na 2000, širina 1000 → razpona [0–2000] in [3000–5000] → stebri 0, 2000, 3000, 5000
//   odsek 2: razpona [0–2000] in [2000–4000] → stebri 0*, 2000, 4000  (*vogalni = stebri 5000 odseka 1!)
//   SKUPAJ brez dvojnega štetja: 4 + 3 − 1 = 6 stebrov · 1 vogal · 2 vrataša · 4 razponi
const FN = wpcFenceGeometry({
  name: 'Ograja', segments: [{ length: 5000, angle: 90 }, { length: 4000, angle: 0 }],
  height: 1800, postSpacingMax: 2000, boardDir: 'horizontal', boardProfile: 'wpc-deska-21x140',
  gap: 5, handrail: true, handrailHeight: 900, carriers: true, carrierCount: 2,
  mount: 'ground', substrate: 'beton',
  gates: [{ segment: 0, pos: 2000, width: 1000 }], cornerElements: true, finishProfiles: true,
});
applyGenerated(FN);
ok(near(FN.summary.posts, 6), `stebri: ${FN.summary.posts} = ročni izračun 6 (brez dvojnega štetja)`);
ok(near(FN.summary.corners, 1), `vogali: ${FN.summary.corners} = ročni izračun 1`);
ok(near(FN.summary.gates, 1), 'vrata: 1 par');
ok(near(FN.summary.bays, 4), `razponi: ${FN.summary.bays} = ročni izračun 4`);
// kontrola na risbah: koliko kvadratov stebrov je v tlorisu?
const planPosts = view('wf-plan').entities.filter(e => e.meta?.role === 'post');
ok(planPosts.length === 6, `tloris: ${planPosts.length} narisanih stebrov (brez podvojenih)`);
const posArr = planPosts.map(e => e.pts[0]);
ok(posArr.every((p, i) => posArr.every((q, j) => i === j || dist(p, q) > 2)), 'tloris: nobena dva stebra nista na isti točki');
ok(view('wf-plan').entities.filter(e => e.type === 'text' && (e.text || '') === 'VOGAL').length === 1, 'tloris: natanko 1 označen vogal');
// kote: dolžini odsekov in kot zavoja 90°
const pD2 = dimVals('wf-plan');
ok(pD2.some(v => near(v, 5000)) && pD2.some(v => near(v, 4000)), 'tloris: koti odsekov 5000 in 4000 mm');
ok(pD2.some(v => near(v, 90, 0.5)), 'tloris: kot zavoja 90°');
// čelni pogled: verižne kote razponov (2000+1000+2000 | 2000+2000) in višina
const eD2 = dimVals('wf-elev');
ok(eD2.some(v => near(v, 1800)), 'čelni pogled: višina ograje 1800 mm');
ok(eD2.some(v => near(v, 1000)), 'čelni pogled: širina vrat 1000 mm');
const eTxt = dimTexts('wf-elev');
ok(eTxt.filter(t => t === '2000').length >= 4 && eTxt.filter(t => t === '1000').length >= 1, 'čelni pogled: verižne kote razponov (4 × 2000 + vrata 1000)');
// kosovnica: stebri 6 (ne 7!), vogalni elementi 1 (ne 2!)
const bomO = computeBOM();
const postRow = bomO.find(r => r.name === 'Stebri ograje');
ok(postRow && postRow.qty === 6, `kosovnica: stebri ${postRow ? postRow.qty : '?'} = 6 (brez dvojnega štetja)`);
const cornerRow = bomO.find(r => r.name === 'Vogalni elementi');
ok(cornerRow && cornerRow.qty === 1, `kosovnica: vogalni elementi ${cornerRow ? cornerRow.qty : '?'} = 1`);
const wfBoards = bomO.find(r => r.name === 'WPC deske ograje');
ok(wfBoards && wfBoards.pieces.length === 44, `kosovnica: deske ${wfBoards ? wfBoards.pieces.length : '?'} kosov = 4 razponi × 11 vrst`);
// ročaj: dolžina = skupna dolžina ograje 9000 mm
const railRow = bomO.find(r => r.name === 'Ročaj ograje');
ok(railRow && near(railRow.totalLen, 9000, 2), `kosovnica: ročaj ${railRow ? railRow.totalLen : '?'} mm = 5000 + 4000`);

// ================= 5. KOSOVNICA = RAZREZ =================
console.log('5) KOSOVNICA ↔ RAZREZ (monterjeva kontrola materiala)');
const bomAll = computeBOM();
const cut = computeCut();
let mismatch = 0, checkedCuts = 0;
for (const g of cut.groups) {
  const cutSum = g.bars.reduce((s, b) => s + b.cuts.reduce((x, c) => x + c.len, 0), 0);
  // kosovnica lahko združi več komponent z istim profilom (npr. deske vseh modulov);
  // fiksne komponente s kosom (stebri, okvirji) prispevajo qty × pieceLen
  const bomTotal = bomAll.filter(r => (r.profile || r.name) === g.profile)
    .reduce((s, r) => s + (r.mode === 'fixed' ? (r.pieceLen ? r.qty * r.pieceLen : 0) : r.totalLen), 0);
  if (!bomTotal) continue;
  checkedCuts++;
  if (Math.abs(cutSum - bomTotal) > Math.max(50, bomTotal * 0.02)) mismatch++;
}
ok(mismatch === 0 && checkedCuts > 0, `razrez: seštevki kosov se ujemajo s kosovnico (${checkedCuts} profilov)`);
ok(cut.groups.every(g => g.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * cut.kerf <= g.stockLen + 1)), 'razrez: nobena palica ni prepolna');
ok(cut.groups.every(g => g.cuts.every(c => c.len <= g.stockLen + 1)), 'razrez: brez kosov daljših od standardne dolžine');

console.log(failed ? `\nNAPAKE: ${failed}` : '\nMONTERJEV TEST: vse mere se ujemajo.');
process.exit(failed ? 1 : 0);
