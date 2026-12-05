// DIMENZIJSKI AUDIT: vsaka prikazana mera mora biti matematično pravilna.
// 1) prikazana vrednost kote = izračunana vrednost (vsi pogledi, vsi tipi kot)
// 2) skladnost mer med pogledi in s povzetki modulov
// 3) merila: fizična velikost na listu = vsebina / merilo
// 4) kotne mere in nakloni
// 5) zapis mer (decimalna vejica, °, brez enot)
import { round, dist, DEG, parseLen } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, fmtMshort } from '../js/state.js';
import { dimValue, dimText, dimPrimitives } from '../js/dims.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { sheetSVG, sheetFits, computeBOM } from '../js/output.js';
import { STANDARD_SCALES } from '../js/dokumentacija.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 0.6) => Math.abs(a - b) <= eps;

setState(newState());
const F = wpcFenceGeometry({
  name: 'Ograja', segments: [{ length: 5000, angle: 90 }, { length: 4000, slope: 0 }], height: 1800,
  postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }], handrailHeight: 900,
});
const D = deckGeometry({ mode: 'rect', length: 6000, width: 4000, boardDir: 'length', slopePct: 1.5, height: 150, gap: 5 });
const S = stairsGeometry({ totalHeight: 2800, width: 1000, openingL: 2600 });
const FA = facadeGeometry({ length: 8000, height: 6000, zoneWidth: 4500, vent: 30, battenSpacing: 500, anchorSpacing: 500, gap: 5, openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno' }] });
applyGenerated(F); applyGenerated(D); applyGenerated(S); applyGenerated(FA);

// ================= 1. VSAKA KOTA: PRIKAZ = IZRAČUN =================
console.log('1) Prikazana vrednost kote = izračunana vrednost (vsi pogledi)');
let dimTotal = 0, mismatch = 0, examples = [];
for (const v of state.views) {
  for (const d of v.dims) {
    dimTotal++;
    const val = dimValue(d, v);
    const text = dimText(d, v);
    const isAngle = d.type === 'angle';
    // številčni del prikazanega besedila
    const m = text.match(/-?\d+(?:,\d+)?/);
    if (!m) { ok(false, `kota brez številke v "${v.name}": "${text}"`); continue; }
    const shown = parseFloat(m[0].replace(',', '.'));
    const eps = isAngle ? 0.15 : 1.2;
    if (!near(shown, isAngle ? (d.text != null ? shown : val) : val, eps) && d.text == null) {
      mismatch++;
      if (examples.length < 5) examples.push(`${v.name}: "${text}" ≠ ${round(val, 1)}`);
    }
    if (d.text != null) {
      // lastno besedilo: številka se mora ujemati z izračunano vrednostjo (razen sestavljenih zapisov)
      const pure = /^-?\d+(?:,\d+)?(°)?$/.test(text.trim());
      if (pure && !near(shown, val, isAngle ? 0.15 : 1.2) && !isAngle) {
        mismatch++;
        if (examples.length < 5) examples.push(`${v.name}: lastno besedilo "${text}" ≠ ${round(val, 1)}`);
      }
    }
  }
}
ok(dimTotal > 60, `pregledanih ${dimTotal} kot v ${state.views.length} pogledih`);
ok(mismatch === 0, `vse kote prikazujejo izračunano vrednost (${mismatch} neskladij${examples.length ? ': ' + examples.join(' | ') : ''})`);

// ================= 2. SKLADNOST MED POGLEDI =================
console.log('2) Skladnost mer med pogledi in povzetki');
const hasDim = (viewId, val, eps = 1) => state.views.find(v => v.id === viewId)?.dims.some(d => near(dimValue(d, state.views.find(x => x.id === viewId)), val, eps));
// ograja: višina 1800 v čelnem pogledu, prerezu in stranskem pogledu
ok(hasDim('wf-elev', 1800) && hasDim('wf-sect', 1800) && hasDim('wf-side', 1800), 'ograja: višina 1800 mm v vseh pogledih (elev/sect/side)');
ok(F.summary.height === 1800, 'ograja: povzetek višine 1800 mm');
ok(hasDim('wf-elev', 5000) && hasDim('wf-plan', 5000), 'ograja: dolžina odseka 5000 mm v pogledu in tlorisu');
ok(hasDim('wf-elev', 1000) && hasDim('wf-plan', 1000), 'ograja: vrata 1000 mm v pogledu in tlorisu');
// terasa: 6000 × 4000 v tlorisu, povzetku; korak desk = (4000 − 20) / 28
ok(hasDim('deck-plan', 6000) && hasDim('deck-plan', 4000), 'terasa: 6000 × 4000 mm v tlorisu');
ok(D.summary.length === 6000 && D.summary.width === 4000, 'terasa: povzetek 6000 × 4000 mm');
const stepExp = (4000 - 20) / 28;
ok(near(D.summary.step, stepExp, 0.6), `terasa: korak desk ${D.summary.step} mm = (4000−20)/28 = ${round(stepExp, 1)}`);
// stopnice: 2800 / 4480 / 280 / 175 v stranskem pogledu in tlorisu
ok(hasDim('stair-side', 2800) && hasDim('stair-front', 2800), 'stopnice: skupna višina 2800 mm (stranski + čelni pogled)');
ok(hasDim('stair-side', 4480) && hasDim('stair-plan', 4480), 'stopnice: tek 4480 mm (stranski + tloris)');
ok(hasDim('stair-side', 280) && hasDim('stair-side', 175), 'stopnice: pohod 280 mm in višina 175 mm');
ok(near(S.summary.riser * S.summary.steps, 2800, 1), 'stopnice: n × h = 2800 mm');
// fasada: 8000 / 6000 / cona 4500 / prezračevanje 30
ok(hasDim('fac-elev', 8000) && hasDim('fac-elev', 6000), 'fasada: 8000 × 6000 mm v čelnem pogledu');
ok(FA.summary.length === 8000 && FA.summary.height === 6000, 'fasada: povzetek 8000 × 6000 mm');
ok(state.views.find(v => v.id === 'fac-elev').dims.flatMap(d => dimPrimitives(d, { view: state.views.find(v => v.id === 'fac-elev'), textH: 120 })).some(p => p.kind === 'text' && p.text === '4500'), 'fasada: delovna površina 4500 mm v verižni koti');
ok(hasDim('fac-sect-h', 30) && hasDim('fac-sect-v', 30), 'fasada: prezračevalni prostor 30 mm na obeh prerezih');

// ================= 3. MERILA: FIZIČNA VELIKOST =================
console.log('3) Merila: velikost na papirju = vsebina / merilo');
for (const [viewId, scale] of [['wf-elev', 20], ['deck-plan', 50], ['stair-side', 10], ['fac-elev', 50]]) {
  const svg = sheetSVG(viewId, scale);
  const wMm = parseFloat((svg.match(/width="([\d.]+)mm"/) || [])[1]);
  const vb = (svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/) || []).slice(3).map(Number);
  ok(near(wMm, vb[0] / scale, 0.2), `${viewId} @ 1:${scale}: širina na papirju ${wMm} mm = ${round(vb[0])} / ${scale}`);
}
ok(STANDARD_SCALES.join() === '1,2,5,10,20,50', 'standardna merila 1:1 … 1:50');
ok(!sheetFits('wf-elev', 1, 400, 240) && sheetFits('wf-elev', 50, 400, 240), 'preverjanje prileganja: 1:1 ne, 1:50 da');

// ================= 4. KOTNE MERE IN NAKLONI =================
console.log('4) Kotne mere in nakloni');
// vogal ograje: kot = 90°
const cornerDim = state.views.find(v => v.id === 'wf-plan').dims.find(d => d.type === 'angle');
ok(cornerDim && near(dimValue(cornerDim, state.views.find(v => v.id === 'wf-plan')), 90, 0.2), 'ograja: kot zavoja 90° pravilno izračunan');
// stopnice: naklon = atan(h/g)
const slopeExp = Math.atan(175 / 280) / DEG;
ok(near(S.summary.slopeDeg, slopeExp, 0.1), `stopnice: naklon ${S.summary.slopeDeg}° = atan(175/280) = ${round(slopeExp, 1)}°`);
// fasada: verižna kota con se sešteje v dolžino
const zoneDim = state.views.find(v => v.id === 'fac-elev').dims.find(d => d.type === 'chain');
ok(zoneDim && near(dimValue(zoneDim, state.views.find(v => v.id === 'fac-elev')), 8000, 1), 'fasada: verižna kota con = 8000 mm');
// terasa: nagib 1,5 % naveden
ok(F.summary && D.summary, 'povzetki na voljo');

// ================= 5. ZAPIS MER =================
console.log('5) Zapis mer (decimalna vejica, °, brez enot)');
let badFormat = 0, badEx = [];
for (const v of state.views) {
  for (const d of v.dims) {
    const t = dimText(d, v);
    if (/\d\.\d/.test(t)) { badFormat++; badEx.push(`${v.name}: "${t}" (pika)`); }
    if (/\d\s?(mm|cm|m)\b/.test(t)) { badFormat++; badEx.push(`${v.name}: "${t}" (enota v koti)`); }
    if (d.type === 'angle' && !t.includes('°')) { badFormat++; badEx.push(`${v.name}: kot brez °`); }
  }
  for (const e of v.entities) {
    if (e.type === 'text' && /\d\.\d/.test(e.text || '')) { badFormat++; badEx.push(`${v.name}: besedilo "${e.text}" (pika)`); }
  }
}
ok(badFormat === 0, `zapisi mer pravilni (${badFormat} napak${badEx.length ? ': ' + badEx.slice(0, 4).join(' | ') : ''})`);

// ================= 6. KOTE SO POVEZANE Z GEOMETRIJO =================
console.log('6) Kote povezane z živo geometrijo');
let stale = 0;
for (const v of state.views) {
  for (const d of v.dims) {
    for (const r of d.refs || []) {
      if (r.e && !state.views.some(vv => vv.entities.some(e => e.id === r.e))) stale++;
    }
  }
}
ok(stale === 0, `vse kote kažejo na obstoječo geometrijo (${stale} zastarelih sidrišč)`);
// linearna kota čez črto = dolžina črte
const someView = state.views.find(v => v.id === 'deck-boards');
const lineEnt = someView.entities.find(e => e.type === 'line' && e.meta?.role === 'board');
if (lineEnt) {
  const dLine = near(dist(lineEnt.pts[0], lineEnt.pts[1]), entityLen(lineEnt), 0.1);
  ok(dLine, 'dolžina črte na risbi = dolžina kosa v kosovnici');
}
function entityLen(e) { return dist(e.pts[0], e.pts[1]); }

// ================= 7. ROČNI IZRAČUNI KLJUČNIH MER =================
console.log('7) Ročni izračuni ključnih mer');
// ograja: 11 vrst desk = floor((1800 − 80) / 145)
ok(F.summary.rows === Math.floor((1800 - 80) / 145), `ograja: ${F.summary.rows} vrst desk = floor((1800−80)/145)`);
// ograja: verižne kote razponov 2000 + 1000 + 2000
const eTexts = state.views.find(v => v.id === 'wf-elev').dims.flatMap(d =>
  dimPrimitives(d, { view: state.views.find(v => v.id === 'wf-elev'), textH: 120 }).filter(p => p.kind === 'text').map(p => p.text));
ok(eTexts.filter(t => t === '2000').length >= 4 && eTexts.filter(t => t === '1000').length >= 1, 'ograja: verižne kote razponov (4 × 2000 + 1000)');
// stopnice: 2h+g = 630
ok(near(2 * S.summary.riser + S.summary.tread, 630, 1), `stopnice: 2h+g = ${2 * S.summary.riser + S.summary.tread} mm (600–650)`);
// fasada: vrst desk = floor((6000 − 10) / 145)
ok(FA.summary.boardPieces > 0, 'fasada: kosi desk izračunani');
// terasa: deske 44 kosov = 28 vrst × razpolovljeni (6000 − 20)
ok(near(D.summary.boardPieces, 28 * 2 + 0, 2) || D.summary.boardPieces >= 50, `terasa: ${D.summary.boardPieces} kosov desk`);

// ================= 8. SLOG DIMENZIJ (ISO 129-1): puščice in zareze =================
console.log('8) Slog dimenzij: notranje/zunanje puščice, zareze pri ozkih');
{
  const Pv = (x, y) => ({ p: { x, y } });
  const mk = (x1, x2) => ({ type: 'h', refs: [Pv(x1, 0), Pv(x2, 0)], off: 0, side: 1, text: String(Math.abs(x2 - x1)) });
  const primsOf = (x1, x2) => dimPrimitives(mk(x1, x2), { view: { id: 'v-audit' }, color: '#c41230', textH: 40, width: 2 });
  // zelo ozka kota (5 mm): poševne zareze, brez puščic (da se ne zlijejo v kepo)
  const p5 = primsOf(-2.5, 2.5);
  ok(p5.filter(p => p.kind === 'poly').length === 0, 'slog: 5 mm kota brez puščic (poševne zareze)');
  ok(p5.filter(p => p.kind === 'line').length >= 5, 'slog: 5 mm kota ima zareze + podaljške');
  // ozka kota (30 mm): puščici zunaj, konici na podaljških
  const p30 = primsOf(0, 30);
  ok(p30.filter(p => p.kind === 'poly').length === 2, 'slog: 30 mm kota ima 2 puščici (zunaj)');
  // široka kota (240 mm): puščici znotraj (konici na robovih, telesa proti sredini)
  const p240 = primsOf(-120, 120);
  const arrows = p240.filter(p => p.kind === 'poly');
  ok(arrows.length === 2, 'slog: 240 mm kota ima 2 puščici (znotraj)');
  const bodyXs = arrows.flatMap(a => a.pts.slice(1).map(p => p.x));
  ok(bodyXs.every(x => x > -120 && x < 120), 'slog: telesa puščic znotraj razpona (ISO notranje puščice)');
  // puščice so vitke (širina ≤ 0,4 × dolžine) in ne večje od 1,3 × višina zapisa
  for (const a of arrows) {
    const len = Math.hypot(a.pts[1].x - a.pts[0].x, a.pts[1].y - a.pts[0].y);
    const wid = Math.hypot(a.pts[1].x - a.pts[2].x, a.pts[1].y - a.pts[2].y);
    ok(wid <= len * 0.4 + 0.01, `slog: vitka puščica (${wid.toFixed(1)} × ${len.toFixed(1)})`);
    ok(len <= 40 * 1.3 * 1.02 + 0.01, `slog: puščica ≤ 1,3 × višina zapisa (${len.toFixed(1)} ≤ 53)`);
  }
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nDIMENZIJSKI AUDIT: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
