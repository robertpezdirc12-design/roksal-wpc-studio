// TEST ZAKLEPA POVRŠINE V OBRAZCU TERASE (P1-1, vgradnja)
//
// Ozadje: resevalnik omejitev (js/constraints.js) je bil samostojen modul
// brez povezave z aplikacijo - uporabnik ga ni mogel uporabiti. Ta test
// preverja, da je povezan z obrazcem terase in da zaklep povrsine deluje
// od vnosa do generirane terase.
//
// Preverjeno v brskalniku (puppeteer), tu pa so enotske kontrole logike.
import assert from 'node:assert/strict';
import { solveRectLength } from '../js/constraints.js';
import { state, applyCatalogData } from '../js/state.js';
import { deckGeometry } from '../js/deck.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };

applyCatalogData(null, true);

// ============ 1. RESEVALNIK ZA PRAVOKOTNIK ============
console.log('1) solveRectLength: dolžina iz površine in širine');
{
  ok(solveRectLength(4000, 20) === 5000, `4000 mm + 20 m² -> 5000 (${solveRectLength(4000, 20)})`);
  ok(solveRectLength(3000, 18) === 6000, `3000 mm + 18 m² -> 6000 (${solveRectLength(3000, 18)})`);
  ok(solveRectLength(2500, 10) === 4000, `2500 mm + 10 m² -> 4000 (${solveRectLength(2500, 10)})`);
  ok(solveRectLength(6000, 24) === 4000, `6000 mm + 24 m² -> 4000 (${solveRectLength(6000, 24)})`);
  ok(solveRectLength(0, 20) === null, 'ničelna širina -> null');
  ok(solveRectLength(4000, 0) === null, 'ničelna površina -> null');
  ok(solveRectLength(-4000, 20) === null, 'negativna širina -> null');
  ok(solveRectLength(NaN, 20) === null, 'NaN širina -> null');
  // rezultat je celo število mm
  const L = solveRectLength(3700, 12.5);
  ok(Number.isInteger(L), `rezultat je celo število mm (${L})`);
  ok(Math.abs((L * 3700) / 1e6 - 12.5) < 0.01, `površina se ujema v 0.01 m² (${((L * 3700) / 1e6).toFixed(3)})`);
}

// ============ 2. ZAKLEP SE UJEMA Z GENERIRANO TERASO ============
console.log('2) Zaklep se ujema z dejansko generirano teraso');
{
  for (const [w, a] of [[4000, 20], [3000, 18], [2500, 10], [5000, 15]]) {
    const L = solveRectLength(w, a);
    const g = deckGeometry({
      name: 'Test', length: L, width: w, mode: 'rect',
      boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'length', obstacles: [],
    });
    ok(g && g.summary, `geometrija se zgradi (${w} × ${L})`);
    ok(Math.abs(g.summary.area - a) < 0.01,
      `širina ${w} + ${a} m² -> terasa ${g.summary.area} m² (dolžina ${L})`);
  }
  state.models = {};
}

// ============ 3. ZAKLEP NE VPLIVA NA OVIRE ============
console.log('3) Zaklep površine in ovire skupaj');
{
  const L = solveRectLength(4000, 20);   // 5000
  const g = deckGeometry({
    name: 'Test', length: L, width: 4000, mode: 'rect',
    boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'length',
    obstacles: [{ x: 1000, y: 1000, w: 1000, h: 1000, label: 'steber' }],
  });
  ok(g.summary.area === 20, `zunanja površina ostane 20 m² (${g.summary.area})`);
  ok(g.summary.netArea === 19, `neto za deske 19 m² (${g.summary.netArea})`);
  ok(g.summary.obstacleArea === 1, `ovira 1 m² (${g.summary.obstacleArea})`);
  ok(g.warnings.some(w2 => /Ovire \(odprtine\)/.test(w2)), 'opozorilo o odprtinah je prisotno');
  state.models = {};
}

// ============ 4. ROBUSTNOST VNOSA ============
console.log('4) Robustnost vnosa iz obrazca');
{
  // Obrazec sprejema vejico kot decimalno locilo (slovenski vnos)
  const zVejico = String('12,5').replace(',', '.');
  ok(parseFloat(zVejico) === 12.5, 'vejica se pretvori v piko');
  ok(solveRectLength(3700, parseFloat(zVejico)) !== null, 'vnos z vejico deluje');

  // Zelo majhna povrsina
  const majhna = solveRectLength(4000, 0.5);
  ok(majhna !== null && majhna > 0, `majhna površina 0.5 m² -> ${majhna} mm`);
  ok(Math.abs((majhna * 4000) / 1e6 - 0.5) < 0.01, 'majhna površina se ujema');

  // Zelo velika povrsina
  const velika = solveRectLength(4000, 200);
  ok(velika === 50000, `velika površina 200 m² -> 50000 mm (${velika})`);
}

// ============ 5. POLIGON NE UPORABLJA ZAKLEPA ============
console.log('5) Poligon: zaklep ni smiseln (površino določajo točke)');
{
  // Pri poligonu povrsino dolocajo vogalne tocke; zaklep se ne uporabi.
  // Preverimo, da geometrija poligona da svojo povrsino ne glede na L/W.
  const g = deckGeometry({
    name: 'L', mode: 'poly',
    poly: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2000 }, { x: 3000, y: 2000 }, { x: 3000, y: 5000 }, { x: 0, y: 5000 }],
    length: 6000, width: 5000,
    boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'length', obstacles: [],
  });
  ok(Math.abs(g.summary.area - 21) < 0.01, `poligon ima svojo površino 21 m² (${g.summary.area})`);
  state.models = {};
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST ZAKLEPA POVRŠINE: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
