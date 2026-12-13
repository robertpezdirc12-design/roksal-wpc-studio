// TEST KONTUR RAZREZA (P2-3, vmesni korak)
//
// NAMEN: preveriti, da iz prereza + dolžine nastane pravilna 2D kontura,
// ki jo CNC/vodni rezalnik lahko uporabi.
//
// BISTVENO: kontura mora imeti ENAKO ploščino kot prerez × dolžina, sicer
// bi stroj odrezal preveč ali premalo. To je natancen test.
import assert from 'node:assert/strict';
import {
  cutContour, cutContoursForElements, groupContours,
  buildCutDXF, buildCutSVG, cutSummary,
} from '../js/cutcontour.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

// ============ 1. OSNOVNA KONTURA ============
console.log('1) Kontura iz prereza in dolžine');
{
  // Polna deska: 140 × 21, L = 2000
  const c = cutContour({ w: 140, h: 21 }, 2000);
  ok(c !== null, 'polna deska: kontura se zgradi');
  ok(c.outer.length === 4, 'pravokotni obris ima 4 točke');
  ok(c.holes.length === 0, 'brez lukenj');
  ok(near(c.area, 21 * 2000), `ploščina = višina × L (${c.area} vs ${21 * 2000})`);
  ok(near(c.length, 2000) && near(c.height, 21), 'dolžina in višina sta pravilni');

  // Ročaj: utor se dotika spodnjega roba -> NI luknja
  const r = cutContour({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] }, 4000);
  ok(r !== null, 'ročaj: kontura se zgradi');
  ok(r.holes.length === 0, 'utor na robu ni luknja (0 lukenj v konturi)');
  ok(r.warnings.length === 1, 'opozorilo o utoru na robu je prisotno');
  ok(near(r.area, 45 * 4000), `ročaj: ploščina = 45 × 4000 (${r.area})`);
}

// ============ 2. NOTRANJE LUKNJE ============
console.log('2) Notranje luknje');
{
  // Luknja 40 × 40 na sredini prereza 100 × 100
  const c = cutContour({ w: 100, h: 100, holes: [{ x: 30, y: 30, w: 40, h: 40 }] }, 1000);
  ok(c !== null, 'kontura z luknjo se zgradi');
  ok(c.holes.length === 1, '1 luknja');
  ok(c.warnings.length === 0, 'brez opozoril');
  // ploščina = 100×1000 − 40×1000
  ok(near(c.area, 100 * 1000 - 40 * 1000, 0.01), `ploščina minus luknja (${c.area} vs ${100 * 1000 - 40 * 1000})`);

  // Dve luknji
  const c2 = cutContour({ w: 100, h: 100, holes: [{ x: 10, y: 10, w: 20, h: 20 }, { x: 60, y: 60, w: 30, h: 30 }] }, 500);
  ok(c2.holes.length === 2, 'dve luknji');
  ok(near(c2.area, 100 * 500 - 20 * 500 - 30 * 500), `ploščina z dvema luknjama (${c2.area})`);

  // Luknja, ki se dotika roba, se izloči z opozorilom
  const c3 = cutContour({ w: 100, h: 100, holes: [{ x: 0, y: 40, w: 100, h: 20 }] }, 500);
  ok(c3.holes.length === 0, 'luknja čez celo višino se izloči');
  ok(c3.warnings.length === 1, 'opozorilo za luknjo na robu');
}

// ============ 3. LUKE SO ZAPRTE IN ORIENTIRANE ============
console.log('3) Geometrija konture');
{
  const c = cutContour({ w: 100, h: 100, holes: [{ x: 30, y: 30, w: 40, h: 40 }] }, 1000);
  // vse točke končna števila
  let koncno = true;
  for (const p of [...c.outer, ...c.holes.flat()]) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) koncno = false;
  }
  ok(koncno, 'vse točke so končna števila');
  // zunanji obris: ploščina pozitivna (CCW)
  ok(c.outer.length >= 4, 'zunanji obris ima vsaj 4 točke');
  // luknja leži znotraj obrisa
  const hl = c.holes[0];
  const znotraj = hl.every(p => p.x >= 0 && p.x <= c.length && p.y >= 0 && p.y <= c.height);
  ok(znotraj, 'luknja leži znotraj obrisa');
}

// ============ 4. DEGENERIRANI VHODI ============
console.log('4) Degenerirani vhodi');
{
  ok(cutContour(null, 1000) === null, 'null prerez -> null');
  ok(cutContour(undefined, 1000) === null, 'undefined prerez -> null');
  ok(cutContour({ w: 10, h: 10 }, 0) === null, 'ničelna dolžina -> null');
  ok(cutContour({ w: 10, h: 10 }, -5) === null, 'negativna dolžina -> null');
  ok(cutContour({ w: 0, h: 10 }, 1000) === null, 'ničelna širina -> null');
  ok(cutContour({}, 1000) === null, 'prazen objekt -> null');
}

// ============ 5. ELEMENTI IN ZDRUŽEVANJE ============
console.log('5) Elementi in združevanje enakih kosov');
{
  const els = [
    { id: '1', tag: 'D-01', name: 'Deska', L: 2000, section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } },
    { id: '2', tag: 'D-02', name: 'Deska', L: 2000, section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } },
    { id: '3', tag: 'D-03', name: 'Deska', L: 2000, section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } },
    { id: '4', tag: 'L-01', name: 'Letev', L: 1500, section: null },
  ];
  const { contours, skipped } = cutContoursForElements(els);
  ok(contours.length === 3, `3 konture (${contours.length})`);
  ok(skipped.length === 1, '1 element brez prereza je naveden');
  ok(skipped[0].reason === 'brez prereza', 'razlog je "brez prereza"');

  const groups = groupContours(contours);
  ok(groups.length === 1, `3 enaki kosi = 1 skupina (${groups.length})`);
  ok(groups[0].qty === 3, 'skupina ima 3 kose');

  // različni dolžini = različni skupini
  const els2 = [
    { name: 'A', L: 2000, section: { w: 92, h: 45 } },
    { name: 'B', L: 3000, section: { w: 92, h: 45 } },
  ];
  ok(groupContours(cutContoursForElements(els2).contours).length === 2, 'različni dolžini = 2 skupini');

  // različen prerez = različni skupini
  const els3 = [
    { name: 'A', L: 2000, section: { w: 92, h: 45 } },
    { name: 'B', L: 2000, section: { w: 140, h: 21 } },
  ];
  ok(groupContours(cutContoursForElements(els3).contours).length === 2, 'različen prerez = 2 skupini');
}

// ============ 6. DXF STRUKTURA ============
console.log('6) DXF izvoz');
{
  const k = [
    { tag: 'D-01', name: 'Ročaj', contour: cutContour({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] }, 4000) },
    { tag: 'D-02', name: 'Deska z luknjo', contour: cutContour({ w: 100, h: 100, holes: [{ x: 30, y: 30, w: 40, h: 40 }] }, 1200) },
  ];
  const { text, count } = buildCutDXF(k);
  ok(count === 2, 'stevec kosov');
  ok(text.includes('$ACADVER') && text.includes('AC1015'), 'HEADER: $ACADVER = AC1015');
  ok(text.includes('$INSUNITS'), 'HEADER: $INSUNITS');
  // mm = 4
  ok(/\$INSUNITS\n4\n/.test(text), '$INSUNITS = 4 (milimetri)');
  for (const sec of ['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES']) {
    ok(text.includes(sec), `sekcija ${sec}`);
  }
  ok(text.includes('CUT_OUTER'), 'sloj CUT_OUTER (zunanji obris)');
  ok(text.includes('CUT_HOLES'), 'sloj CUT_HOLES (luknje)');
  ok(text.includes('CUT_LABELS'), 'sloj CUT_LABELS (oznake)');
  ok(text.includes('LWPOLYLINE'), 'polilinije');
  ok(text.includes('TEXT'), 'oznake kosov');
  ok(text.trimEnd().endsWith('EOF'), 'datoteka se konča z EOF');

  // VSAKA entiteta mora imeti AcDbEntity pred svojim podrazredom
  // (brez tega ezdxf zavrne: "missing 'AcDbPolyline' subclass")
  const polyBlocks = text.split('LWPOLYLINE').slice(1);
  let vsi = true;
  for (const b of polyBlocks) {
    const chunk = b.slice(0, 200);
    if (!chunk.includes('AcDbEntity')) vsi = false;
    if (!chunk.includes('AcDbPolyline')) vsi = false;
  }
  ok(vsi, 'vsaka LWPOLYLINE ima AcDbEntity pred AcDbPolyline');
  const textBlocks = text.split('\nTEXT\n').slice(1);
  ok(textBlocks.length > 0 && textBlocks.every(b => b.slice(0, 200).includes('AcDbEntity')), 'TEXT ima AcDbEntity');

  // prazna kontura: datoteka mora biti kljub temu veljavna
  const prazen = buildCutDXF([]);
  ok(prazen.count === 0 && prazen.text.includes('EOF'), 'prazen DXF je veljaven');
}

// ============ 7. SVG STRUKTURA ============
console.log('7) SVG izvoz');
{
  const k = [
    { tag: 'D-01', name: 'Ročaj', contour: cutContour({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] }, 4000) },
  ];
  const { text, width, height, count } = buildCutSVG(k);
  ok(count === 1, 'stevec kosov');
  ok(text.startsWith('<svg'), 'začne se s <svg');
  ok(text.includes('xmlns="http://www.w3.org/2000/svg"'), 'ima xmlns');
  ok(/width="[\d.]+mm"/.test(text) && /height="[\d.]+mm"/.test(text), 'enoti mm v width/height');
  ok(/viewBox="0 0 [\d.]+ [\d.]+"/.test(text), 'viewBox v mm');
  ok(width > 4000 && height > 45, `mere so smiselne (${width.toFixed(0)}×${height.toFixed(0)})`);
  ok(text.includes('<path'), 'vsebuje pot');
  ok(text.includes('Z"'), 'poti so zaprte (Z)');
  ok(text.includes('id="cut-outer"'), 'skupina cut-outer');
  ok(text.includes('id="cut-labels"'), 'skupina cut-labels');

  // prazna: veljaven SVG brez poti
  const p0 = buildCutSVG([]);
  ok(p0.text.startsWith('<svg') && p0.count === 0, 'prazen SVG je veljaven');
}

// ============ 8. POVZETEK ============
console.log('8) Povzetek za uporabnika');
{
  const els = [
    { name: 'Deska', L: 2000, section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } },
    { name: 'Deska', L: 2000, section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } },
    { name: 'Letev', L: 1500, section: null },
  ];
  const { contours, skipped } = cutContoursForElements(els);
  const groups = groupContours(contours);
  const s = cutSummary(groups, skipped);
  ok(s.includes('1 različnih kosov') || s.includes('1 razli'), 'povzetek navaja število različnih kosov');
  ok(s.includes('2 kosov') || s.includes('skupaj 2'), 'povzetek navaja skupno število kosov');
  ok(s.includes('brez prereza'), 'povzetek pojasni, zakaj element ni vključen');
  ok(s.includes('izmišljujemo') || s.includes('prereza v katalogu'), 'povzetek pove, da podatkov ne izmišljujemo');
  // prazen vnos ne sme vreči
  ok(typeof cutSummary([], []) === 'string', 'prazen povzetek ne vreče');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST KONTUR RAZREZA: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
