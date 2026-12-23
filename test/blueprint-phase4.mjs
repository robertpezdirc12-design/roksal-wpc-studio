// Preskus faze 4: kalibrirana PDF podloga v 2D risalniku, lokalni OCR parser in dokumentacija.
import fs from 'node:fs';
import {
  computeUnderlayDimensions,
  parseOcrTextToCandidates,
  PT_TO_MM,
} from '../js/blueprint.js';
import {
  computeUnderlayScreenRect,
  setBlueprintUnderlay,
  getBlueprintUnderlay,
  updateBlueprintUnderlay,
  clearBlueprintUnderlay,
} from '../js/editor.js';

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ✓', msg); }
  else { failed++; console.error('  ✗', msg); }
}

console.log('A) Izračun realnih mer PDF podloge (kalibrirano vs nominalno)');
const cal = computeUnderlayDimensions(842, 595, PT_TO_MM * 50, 100);
ok(cal && cal.calibrated === true && Math.round(cal.widthMm) === 14852 && Math.round(cal.impliedScaleDenom) === 50, `kalibrirano merilo 1:50 povozi nominalno (${cal?.widthMm} mm)`);
const nom = computeUnderlayDimensions(842, 595, null, 25);
ok(nom && nom.calibrated === false && Math.round(nom.impliedScaleDenom) === 25 && Math.round(nom.widthMm) === 7426, 'nominalno merilo 1:25 označeno kot nekalibrirano');
const fb = computeUnderlayDimensions(842, 595, null, null);
ok(fb && fb.calibrated === false && fb.impliedScaleDenom === 50, 'brez merila varno pade na nominalnih 1:50 (calibrated=false)');
ok(computeUnderlayDimensions(0, 595) === null && computeUnderlayDimensions(-10, 100) === null, 'zavrne neveljavne dimenzije strani');

console.log('B) Pretvorba podloge v zaslonske koordinate in nadzor stanja v editor.js');
const mockScreen = (p) => ({ x: 100 + p.x * 0.1, y: 500 - p.y * 0.1 });
const rect = computeUnderlayScreenRect({ widthMm: 6000, heightMm: 4000, offsetX: 500, offsetY: 200 }, mockScreen);
ok(rect && rect.x === 150 && rect.y === 80 && rect.w === 600 && rect.h === 400, `Y-os pravilno obrnjena v 2D risalniku (${JSON.stringify(rect)})`);

ok(setBlueprintUnderlay({ image: null, widthMm: 6000, heightMm: 4000 }) === null, 'zavrne podlogo brez slike');
ok(setBlueprintUnderlay({ image: { fake: true }, widthMm: -10, heightMm: 4000 }) === null, 'zavrne negativno širino podloge');
const ul = setBlueprintUnderlay({
  image: { fake: true },
  widthMm: 10000,
  heightMm: 7000,
  offsetX: 100,
  offsetY: 50,
  opacity: 0.4,
  page: 2,
  filename: 'nacrt.pdf',
  calibrated: true,
  impliedScaleDenom: 50,
});
ok(ul && ul.hasImage === true && ul.page === 2 && ul.calibrated === true && ul.opacity === 0.4, 'setBlueprintUnderlay shrani metapodatke brez razkritja slike');
const upd = updateBlueprintUnderlay({ opacity: 5, visible: false, offsetX: 300 });
ok(upd && upd.opacity === 1 && upd.visible === false && upd.offsetX === 300, 'updateBlueprintUnderlay omeji prosojnost na [0.05, 1] in posodobi zamik');
const updLow = updateBlueprintUnderlay({ opacity: 0 });
ok(updLow && updLow.opacity === 0.05, 'prosojnost omejena na spodnjo mejo 0.05');
clearBlueprintUnderlay();
ok(getBlueprintUnderlay() === null, 'clearBlueprintUnderlay v celoti počisti podlogo');

console.log('C) Lokalni OCR razčlenjevalnik besedila (vedno estimated, brez oblaka)');
const ocr = parseOcrTextToCandidates([
  'Projekt: Terasa Novak',
  'Terasa 6,0 x 4,0 m',
  'Ograja H = 180 cm',
  'Naklon 2,5%',
  'Tel: +386 41 234 567',
  '4 ,5 m',
].join('\n'), { page: 3 });
ok(ocr.length >= 4, `izvleče vsaj 4 OCR kandidate (${ocr.length})`);
ok(ocr.every((c) => c.confidence === 'estimated' && c.origin === 'ocr_local'), 'vsi OCR kandidati so strogo zaklenjeni na estimated in ocr_local');
ok(!ocr.some((c) => Math.round(c.valueMm) === 386), 'OCR filtrira mednarodno telefonsko številko +386');
ok(ocr.some((c) => Math.round(c.valueMm) === 4500), 'OCR prepozna razcepljeno CAD decimalko 4 ,5 m → 4500 mm');
ok(parseOcrTextToCandidates('   \n  ').length === 0, 'prazen OCR niz varno vrne []');

console.log('D) UI pogodba (faza 4), CSP in dokumentacija');
const html = fs.readFileSync('index.html', 'utf8');
const pdfTabMatch = html.match(/<div class="msub-page" data-m="pdf">([\s\S]*?)<!-- Fotografija -->/);
ok(!!pdfTabMatch && pdfTabMatch[1].includes('id="bp-send-underlay"') && pdfTabMatch[1].includes('id="bp-ocr-box"') && pdfTabMatch[1].includes('id="bp-ocr-check"'), 'index.html vsebuje gumb Podloga v 2D in lokalni OCR panel');
const primaryBtns = (pdfTabMatch?.[1].match(/btn primary/g) || []).length;
ok(primaryBtns <= 1, `podpanel PDF načrt še vedno ohranja ≤ 1 .btn.primary (${primaryBtns})`);
ok(html.includes('id="ed-underlay-bar"') && html.includes('id="ed-ul-opacity"') && html.includes('id="ed-ul-clear"'), '2D risalnik vsebuje orodno vrstico #ed-underlay-bar');
const sw = fs.readFileSync('sw.js', 'utf8');
ok(sw.includes("const CACHE = 'roksal-wpc-v214';") && !sw.includes('tessdata'), 'sw.js ostaja nespremenjen in brez težkih OCR podatkov');
ok(fs.existsSync('docs/blueprint-pdf.md'), 'dokumentacija docs/blueprint-pdf.md obstaja');

console.log(failed ? `\nNAPAKE: ${failed} / ${passed + failed} kontrol` : `\nBLUEPRINT FAZA 4: vseh ${passed} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
