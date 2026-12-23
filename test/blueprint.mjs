// Preskus faze 1: lokalni uvoz PDF-načrtov (pdfjs-dist Apache-2.0) in 4-stopenjska zanesljivost meritev.
import fs from 'node:fs';
import {
  isPdfMagic,
  parseEuNumber,
  unitToMm,
  detectScaleFromText,
  mergeTextItems,
  extractDimensionsFromTextItems,
  recalcCandidateUnit,
  computeTwoPointScale,
  measureDistanceMm,
  extractDimensionsFromPdfBytes,
  PT_TO_MM,
} from '../js/blueprint.js';
import { PDFDoc } from '../js/pdf.js';
import {
  state,
  setState,
  newState,
  addMeasurement,
  addEntity,
  addComponent,
  bomRows,
  CONFIDENCE_LEVELS,
  normalizeConfidence,
  isPlanConfidence,
  isNonFieldConfidence,
} from '../js/state.js';
import { runChecks } from '../js/kontrola.js';
import { phaseStatus } from '../js/pisarna.js';

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ✓', msg); }
  else { failed++; console.error('  ✗', msg); }
}

console.log('A) Validacija PDF podpisa, števil in meril');
ok(isPdfMagic(new TextEncoder().encode('%PDF-1.4\n...')) === true, 'sprejme %PDF-1.4 glavo');
ok(isPdfMagic(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])) === false, 'zavrne PNG kot neveljaven PDF');
ok(isPdfMagic(new TextEncoder().encode('navadno besedilo')) === false, 'zavrne navadno besedilo');

ok(parseEuNumber('4.500', 'mm') === 4500, 'EU tisočice: 4.500 mm → 4500');
ok(parseEuNumber('4,5', 'm') === 4.5, 'SI decimalna vejica: 4,5 → 4.5');
ok(parseEuNumber('1.234,56', 'mm') === 1234.56, 'mešani EU zapis: 1.234,56 → 1234.56');
ok(unitToMm(4.5, 'm') === 4500 && unitToMm(180, 'cm') === 1800 && unitToMm(900, 'mm') === 900, 'pretvorba m/cm/mm v mm');

const sc50 = detectScaleFromText('Tloris ograje M 1:50');
ok(sc50 && sc50.denom === 50 && Math.abs(sc50.mmPerPt - PT_TO_MM * 50) < 1e-6, 'zazna merilo M 1:50');
const sc100 = detectScaleFromText('Merilo 1 : 100');
ok(sc100 && sc100.denom === 100, 'zazna merilo 1 : 100');
ok(detectScaleFromText('Opomba brez merila 1234') === null, 'ne izmisli merila brez razmerja');

console.log('B) Združevanje razcepljenih žetonov, rotacija in filtriranje šuma');
const splitItems = [
  { str: '4', transform: [10, 0, 0, 10, 100, 400], width: 6, height: 10, hasEOL: false },
  { str: ',', transform: [10, 0, 0, 10, 106, 400], width: 3, height: 10, hasEOL: false },
  { str: '5', transform: [10, 0, 0, 10, 109, 400], width: 6, height: 10, hasEOL: false },
  { str: 'm', transform: [10, 0, 0, 10, 117, 400], width: 8, height: 10, hasEOL: true },
];
const merged = mergeTextItems(splitItems, 842);
ok(merged.length === 1 && merged[0].str === '4,5 m', `združi razcepljene žetone (${merged.map(x => x.str).join('|')})`);
ok(merged[0].bbox.w >= 24 && merged[0].bbox.y < 842, 'ohrani združen bbox v viewport koordinatah');

const noiseRes = extractDimensionsFromTextItems([
  { str: 'Datum: 13.12.2026', transform: [10, 0, 0, 10, 20, 700], width: 90, height: 10, hasEOL: true },
  { str: 'ISO 129 EN 1991 C25/30', transform: [10, 0, 0, 10, 20, 680], width: 120, height: 10, hasEOL: true },
  { str: 'Tel: +386 41 234 567', transform: [10, 0, 0, 10, 20, 660], width: 100, height: 10, hasEOL: true },
  { str: 'Fax +43 1 555 888', transform: [10, 0, 0, 10, 20, 650], width: 90, height: 10, hasEOL: true },
  { str: '4 ,5 m', transform: [10, 0, 0, 10, 20, 645], width: 34, height: 10, hasEOL: true },
  { str: 'Letnica 2026', transform: [10, 0, 0, 10, 20, 640], width: 60, height: 10, hasEOL: true },
  { str: 'Ograja H=1800 mm', transform: [10, 0, 0, 10, 20, 500], width: 95, height: 10, hasEOL: true },
  { str: '1200', transform: [0, 10, -10, 0, 300, 400], width: 28, height: 10, hasEOL: true },
  { str: 'Naklon 2,5%', transform: [10, 0, 0, 10, 20, 460], width: 65, height: 10, hasEOL: true },
  { str: 'Kot 90°', transform: [10, 0, 0, 10, 20, 440], width: 40, height: 10, hasEOL: true },
  { str: 'Kota +2,45', transform: [10, 0, 0, 10, 20, 420], width: 55, height: 10, hasEOL: true },
  { str: '±0,00', transform: [10, 0, 0, 10, 20, 400], width: 35, height: 10, hasEOL: true },
], { page: 1, pageHeightPt: 842 });
ok(noiseRes.candidates.some(c => c.valueMm === 1800 && c.type === 'visina' && c.suggestedLabel.includes('Ograja')), 'prepozna Ograja H=1800 mm kot višino');
ok(noiseRes.candidates.some(c => c.value === 1200 && c.angleDeg === -90), 'prepozna navpično rotirano CAD koto 1200');
ok(noiseRes.candidates.some(c => c.type === 'naklon' && c.value === 2.5), 'prepozna naklon 2,5%');
ok(noiseRes.candidates.some(c => c.type === 'kot' && c.value === 90), 'prepozna kot 90°');
ok(noiseRes.candidates.some(c => c.type === 'visinska-razlika' && c.value === 2.45), 'prepozna višinsko koto +2,45');
ok(noiseRes.candidates.some(c => c.type === 'visinska-razlika' && c.value === 0), 'prepozna ±0,00');
ok(noiseRes.candidates.some(c => c.valueMm === 4500 && c.unit === 'm'), 'prepozna razcepljeno CAD decimalko "4 ,5 m" → 4500 mm');
ok(!noiseRes.candidates.some(c => c.rawText === '+386' || c.rawText === '+43' || c.rawText === '2026' || c.rawText === '1991' || c.rawText === '129' || c.rawText === '234' || c.rawText === '567' || c.rawText === '555' || c.rawText === '888'), 'filtrira datume, letnice, norme in mednarodne telefone (+386/+43)');

const bareCm = recalcCandidateUnit(noiseRes.candidates.find(c => c.rawText === '1200'), 'cm');
ok(bareCm.unit === 'cm' && bareCm.valueMm === 12000, 'preklop privzete enote mm → cm preračuna gole CAD številke');
const expMm = recalcCandidateUnit(noiseRes.candidates.find(c => c.valueMm === 1800), 'cm');
ok(expMm.unit === 'mm' && expMm.valueMm === 1800, 'izrecne enote (mm) se ob preklopu privzete enote ne pokvarijo');

console.log('C) Večstranski vektorski PDF (Roksal PDFDoc → pdfjs-dist) in prazen/skeniran PDF');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const doc = new PDFDoc('Test blueprint');
const p1 = doc.addPage(420, 297);
p1.text(20, 20, 'M 1:50', { size: 5, bold: true });
p1.text(40, 80, 'Ograja dolzina L=4.500 mm', { size: 4 });
p1.text(40, 110, 'Visina H=180 cm', { size: 4 });
const p2 = doc.addPage(420, 297);
p2.text(40, 90, 'Terasa 6,0 x 4,0 m', { size: 5 });
p2.text(40, 130, 'Naklon 2%', { size: 4 });
const realRes = await extractDimensionsFromPdfBytes(doc.toBytes(), { pdfjsModule: pdfjs, disableFontFace: true });
ok(realRes.pageCount === 2 && realRes.hasTextLayer, 'prebere večstranski PDF z besedilnim slojem');
ok(realRes.scaleHints.some(h => h.denom === 50 && h.page === 1), 'zazna merilo M 1:50 na strani 1');
ok(realRes.candidates.some(c => c.page === 1 && c.valueMm === 4500 && c.confidence === 'plan_read'), 'prebere 4.500 mm na str. 1 kot plan_read');
ok(realRes.candidates.some(c => c.page === 1 && c.valueMm === 1800), 'prebere 180 cm → 1800 mm na str. 1');
ok(realRes.candidates.some(c => c.page === 2 && c.valueMm === 6000 && c.type === 'dolzina'), 'prebere 6,0 m dolžino para na str. 2');
ok(realRes.candidates.some(c => c.page === 2 && c.valueMm === 4000 && c.type === 'sirina'), 'prebere 4,0 m širino para na str. 2');
ok(realRes.candidates.some(c => c.page === 2 && c.type === 'naklon' && c.value === 2), 'prebere 2% naklon na str. 2');
ok(realRes.candidates.every(c => c.bbox && c.bbox.w > 0 && c.bbox.h > 0 && c.bbox.y >= 0), 'vsak kandidat ima pozitiven bbox v viewport koordinatah');

const emptyDoc = new PDFDoc('Skeniran PDF');
emptyDoc.addPage(210, 297);
const emptyRes = await extractDimensionsFromPdfBytes(emptyDoc.toBytes(), { pdfjsModule: pdfjs, disableFontFace: true });
ok(emptyRes.pageCount === 1 && emptyRes.hasTextLayer === false && emptyRes.candidates.length === 0, 'skeniran/prazen PDF pravilno označi hasTextLayer=false brez izmišljenih mer');

console.log('D) 2-točkovna kalibracija merila');
const cal = computeTwoPointScale({ x: 100, y: 100 }, { x: 100 + 255.1181, y: 100 }, 4500);
ok(cal && Math.abs(cal.impliedScaleDenom - 50) < 0.1, `2-točkovna kalibracija pravilno vrne ~1:50 (${cal?.impliedScaleDenom})`);
ok(Math.abs(measureDistanceMm({ x: 0, y: 0 }, { x: 0, y: 102.0472 }, cal.mmPerPt) - 1800) < 1, 'izmerjena kalibrirana razdalja je točna (1800 mm)');
ok(computeTwoPointScale({ x: 10, y: 10 }, { x: 10, y: 10 }, 1000) === null, 'zavrne sovpadajoči kalibracijski točki');

console.log('E) 4-stopenjski model zanesljivosti (state, kontrola, pisarna, razrez)');
ok(Object.keys(CONFIDENCE_LEVELS).join(',') === 'measured,plan_read,plan_calibrated,estimated', 'vse 4 stopnje zanesljivosti definirane');
ok(isPlanConfidence('plan_read') && isPlanConfidence('plan_calibrated') && !isPlanConfidence('measured'), 'isPlanConfidence loči mere iz načrta');
ok(isNonFieldConfidence('plan_read') && isNonFieldConfidence('plan_calibrated') && isNonFieldConfidence('estimated') && !isNonFieldConfidence('measured'), 'isNonFieldConfidence zajame vse ne-terenske stopnje');
ok(normalizeConfidence('neznano') === 'measured', 'normalizeConfidence varno normalizira neznane vrednosti');

setState(newState());
addMeasurement({ name: 'Diagonala načrt', type: 'diagonala', value: 5000, unit: 'mm', source: 'pdf', confidence: 'plan_read' });
addMeasurement({ name: 'Širina kalibr.', type: 'sirina', value: 3000, unit: 'mm', source: 'pdf', confidence: 'plan_calibrated' });
const checksPlan = runChecks();
const terenChk = checksPlan.find(c => c.id === 'teren');
const diagChk = checksPlan.find(c => c.id === 'diagonale');
ok(terenChk.status === 'ocenjeno' && terenChk.detail.includes('iz načrta'), `kontrola teren: plan mere niso potrjene (${terenChk.detail})`);
ok(diagChk.status === 'ocenjeno', `kontrola diagonale: nepotrjena PDF diagonala ne gre kot 'ok' (${diagChk.status})`);
const phases = phaseStatus();
ok(phases[1].state.includes('0 merjenih') && phases[1].state.includes('2 iz načrta'), `pisarna: fazni povzetek loči načrt (${phases[1].state})`);

addComponent({ id: 'c-plan-test', name: 'Test letev', mode: 'm', stockLen: 5800 });
addEntity({ type: 'line', layer: 'l-foto', pts: [{ x: 0, y: 0 }, { x: 2000, y: 0 }], componentId: 'c-plan-test', meta: { source: 'pdf', confidence: 'plan_read' } });
const bomRow = bomRows().find(r => r.comp.id === 'c-plan-test');
ok(bomRow && bomRow.est === true, 'bomRows označi plan_read entitete kot est=true (blokirano v privzetem razrezu)');
ok(state.cut.includeEstimated === false, 'privzeti includeEstimated ostane false');

console.log('F) Pogodba UI, builda, SW in svežnja');
const html = fs.readFileSync('index.html', 'utf8');
const pdfTabMatch = html.match(/<div class="msub-page" data-m="pdf">([\s\S]*?)<!-- Fotografija -->/);
ok(!!pdfTabMatch, 'index.html vsebuje podzavihek data-m="pdf"');
const primaryBtns = (pdfTabMatch?.[1].match(/btn primary/g) || []).length;
ok(primaryBtns <= 1, `podpanel PDF načrt ima ≤ 1 .btn.primary (${primaryBtns})`);
ok(html.includes('value="plan_read"') && html.includes('value="plan_calibrated"') && html.includes('value="plan"'), 'index.html selecti vsebujejo plan_read, plan_calibrated in filter plan');

const sw = fs.readFileSync('sw.js', 'utf8');
ok(!/pdf\.worker|pdf\.min\.mjs|pdfjs/.test(sw), 'sw.js SHELL ne napihuje predpomnilnika s PDF.js');

ok(fs.existsSync('public/js/pdfjs/pdf.min.mjs') && fs.existsSync('public/js/pdfjs/pdf.worker.min.mjs') && fs.existsSync('public/js/pdfjs/LICENSE'), 'build prekopira pdf.min.mjs, pdf.worker.min.mjs in Apache-2.0 LICENSE v public/js/pdfjs/');
const bundle = fs.readFileSync('public/js/app.bundle.js', 'utf8');
ok(!bundle.includes('pdf.worker.min.mjs') && !bundle.includes('GlobalWorkerOptions'), 'PDF.js NI v glavni datoteki app.bundle.js');

console.log(failed ? `\nNAPAKE: ${failed} / ${passed + failed} kontrol` : `\nBLUEPRINT FAZA 1: vseh ${passed} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
