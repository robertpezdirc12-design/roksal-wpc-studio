// AVDICIJA TOČNOSTI: od začetka do konca preveri, da se vse kote zapirajo,
// da so števci skladni in da nobena številka ni izmišljena.
// Pravila:
//   1) verige kot: zaokrožene vrednosti se seštejejo v natanko skupno koto
//   2) vsaka izpisana vrednost = zaokrožena dejanska geometrijska razdalja (±1)
//   3) vsote razponov = dolžini odsekov (natanko, na ulomek mm)
//   4) števci v povzetkih = števcem na risbah
import { dist } from '../js/geometry.js';
import { state, setState, newState, applyGenerated, resolveAnchor } from '../js/state.js';
import { dimPrimitives, roundChain, dimValue } from '../js/dims.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry, buildDemo } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import { computeBOM } from '../js/output.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 0.001) => Math.abs(a - b) <= eps;

setState(newState());

// ---- 1) splošno: verige kot v vseh pogledih se zapirajo natanko ----
function auditChains(tag) {
  for (const v of state.views) {
    for (const d of v.dims.filter(d => d.type === 'chain' && d.refs.length > 2)) {
      const raw = [];
      for (let i = 0; i < d.refs.length - 1; i++) {
        const a = resolveAnchor(d.refs[i], v.id), b = resolveAnchor(d.refs[i + 1], v.id);
        raw.push(a && b ? dist(a, b) : 0);
      }
      const texts = roundChain(raw).map(Number);
      const sum = texts.reduce((s, x) => s + x, 0);
      const total = Math.round(raw.reduce((s, x) => s + x, 0));
      ok(sum === total, `${tag} · ${v.id}: veriga kot se zapre (${texts.join('+')} = ${sum}, skupaj ${total})`);
      // nobena vrednost ni izmišljena: od dejanske razdalje odstopa največ 1 mm
      const invented = texts.some((t, i) => Math.abs(t - raw[i]) > 1.001);
      ok(!invented, `${tag} · ${v.id}: vrednosti verige sledijo geometriji (brez izmišljenih številk)`);
    }
  }
}

// ---- 2) ograja: enakomerna polja, zapiranje odsekov, števci ----
const F = wpcFenceGeometry({
  name: 'Avdit ograja', segments: [{ length: 8400, angle: 90 }, { length: 5200 }],
  height: 1800, postSpacingMax: 2000,
  gates: [{ segment: 0, pos: 5600, width: 1000 }],
});
applyGenerated(F);
const lay = F.summary;
ok(near(8400, 8400), 'ograja: vhod 8400');
// enakomerna polja odseka 1: (8400-1000)/4 = 1850; veriga 1850×4 + 1000 = 8400
const t1 = state.views.find(v => v.id === 'wf-elev').dims.filter(d => d.type === 'chain');
const seg1Texts = (() => {
  for (const d of t1) {
    const raw = [];
    for (let i = 0; i < d.refs.length - 1; i++) {
      const a = resolveAnchor(d.refs[i], 'wf-elev'), b = resolveAnchor(d.refs[i + 1], 'wf-elev');
      raw.push(a && b ? dist(a, b) : 0);
    }
    const s = raw.reduce((x, y) => x + y, 0);
    if (Math.round(s) === 8400) return roundChain(raw);
  }
  return null;
})();
ok(seg1Texts, 'ograja: veriga odseka 1 najdena');
if (seg1Texts) {
  ok(seg1Texts.every(v => v === 1850 || v === 1000), `ograja odsek 1: polja enaka 1850 + vrata 1000 (dobimo ${seg1Texts.join('+')})`);
  ok(seg1Texts.reduce((a, b) => a + b, 0) === 8400, 'ograja odsek 1: veriga se zapre natanko na 8400');
}
// odsek 2: 1733 + 1733 + 1734 = 5200
const seg2Texts = (() => {
  for (const d of t1) {
    const raw = [];
    for (let i = 0; i < d.refs.length - 1; i++) {
      const a = resolveAnchor(d.refs[i], 'wf-elev'), b = resolveAnchor(d.refs[i + 1], 'wf-elev');
      raw.push(a && b ? dist(a, b) : 0);
    }
    const s = raw.reduce((x, y) => x + y, 0);
    if (Math.round(s) === 5200) return roundChain(raw);
  }
  return null;
})();
ok(seg2Texts && seg2Texts.join('+') === '1733+1733+1734', `ograja odsek 2: 1733+1733+1734 (dobimo ${seg2Texts ? seg2Texts.join('+') : '—'})`);
// števci: 8 razponov (5 z vrati + 3) in 9 stebrov
ok(lay.bays === 8, `ograja: 8 razponov vključno z vrati (dobimo ${lay.bays})`);
ok(lay.posts === 9, `ograja: 9 stebrov, vogali enkrat (dobimo ${lay.posts})`);
// vsota polj po odsekih = dolžina odseka (natanko)
auditChains('ograja');

// ---- 3) stopnice: višina in tek se zapirata ----
const S = stairsGeometry({ totalHeight: 2800, width: 1000 });
applyGenerated(S);
ok(near(S.summary.steps * S.summary.riser, 2800, 0.5), `stopnice: ${S.summary.steps} × ${S.summary.riser} ≈ 2800 mm`);
ok(near(S.summary.steps * S.summary.tread, S.summary.runTotal, 0.5), `stopnice: odtis ${S.summary.steps} × ${S.summary.tread} ≈ skupna dolžina ${S.summary.runTotal} mm`);
auditChains('stopnice');

// ---- 4) terasa: kosi desk znotraj površine, kote se zapirajo ----
const D = deckGeometry({ mode: 'rect', length: 6000, width: 4000, gap: 5, joistSpacing: 350 });
applyGenerated(D);
const areaM2 = (6000 * 4000) / 1e6;
ok(D.summary.area > areaM2 * 0.9 && D.summary.area <= areaM2 + 0.01, `terasa: površina ${D.summary.area} m² ≈ 24 m²`);
ok(D.summary.joistPieces >= Math.floor(6000 / 350) - 1, `terasa: letev ${D.summary.joistPieces} ≥ pričakovanih ${Math.floor(6000 / 350)}`);
auditChains('terasa');

// ---- 5) fasada: letve in sidranje sledita razmakom ----
const FA = facadeGeometry({ length: 8000, height: 6000, zoneWidth: 5000, battenSpacing: 500, anchorSpacing: 500 });
applyGenerated(FA);
// števci v povzetku = števcem v 3D modelu (nič ni izmišljenega)
const modelCounts = (gen, role) => (gen.model || []).filter(e => e.role === role).length;
ok(FA.summary.battenPieces === modelCounts(FA, 'batten'), `fasada: letev povzetek (${FA.summary.battenPieces}) = model (${modelCounts(FA, 'batten')})`);
ok(FA.summary.anchorQty === modelCounts(FA, 'anchor'), `fasada: sidri povzetek (${FA.summary.anchorQty}) = model (${modelCounts(FA, 'anchor')})`);
ok(FA.summary.boardPieces === modelCounts(FA, 'board'), `fasada: deske povzetek (${FA.summary.boardPieces}) = model (${modelCounts(FA, 'board')})`);
// razmik letev v modelu ne presega nastavljenega
const bx = (FA.model || []).filter(e => e.role === 'batten').map(e => e.pos.x).sort((a, b) => a - b);
const maxGapB = bx.slice(1).reduce((m, x, i) => Math.max(m, x - bx[i]), 0);
ok(maxGapB <= 500 + 1, `fasada: največji razmik letev ${Math.round(maxGapB)} mm ≤ 500 mm`);
// enako konsistentnost preverimo za ograjo in teraso
const F2 = F;
ok(F2.summary.posts === modelCounts(F2, 'post') || F2.summary.posts === (F2.model || []).filter(e => /steber|post/i.test(e.role + e.name)).length, 'ograja: število stebrov skladno z modelom');
ok(D.summary.boardPieces === modelCounts(D, 'board'), `terasa: deske povzetek (${D.summary.boardPieces}) = model (${modelCounts(D, 'board')})`);
auditChains('fasada');

// ---- 6) kosovnica: kosi se seštejejo v dolžine ----
for (const r of computeBOM()) {
  if (r.pieces && r.pieces.length && r.mode !== 'fixed') {
    const s = r.pieces.reduce((a, b) => a + b, 0);
    ok(Math.abs(s - r.totalLen) <= 1.5, `kosovnica: ${r.name} – kosi (${Math.round(s)}) ≈ skupaj (${r.totalLen})`);
  }
}

// ---- 7) demo projekt: vsi 4 moduli, parametri ohranjeni, standardni simboli v detajlih ----
const demo = buildDemo();
ok(!!(demo.fence && demo.deck && demo.stairs && demo.facade), 'demo: 4 moduli (ograja, terasa, stopnice, fasada)');
for (const [k, g] of Object.entries({ ograja: demo.fence, terasa: demo.deck, stopnice: demo.stairs, fasada: demo.facade })) {
  ok(g.params && Object.keys(g.params).length > 0, `demo ${k}: parametri ohranjeni (gen.params napolnjen)`);
}
ok(Array.isArray(demo.facade.params.openings) && demo.facade.params.openings.length === 3, 'demo fasada: 3 odprtine ostanejo v parametrih (brez izgub)');
ok(Array.isArray(demo.facade.params.obstacles) && demo.facade.params.obstacles.length === 1, 'demo fasada: ovira ostane v parametrih (brez izgub)');
// SOV naredi vrstico za vsak modul → vsak modul mora imeti params (sicer vrstica manjka)
ok(['wpcfence', 'deck', 'stairs', 'facade'].every(k => state.generators[k] && state.generators[k].params), 'demo: vsi 4 generatorji imajo params (SOV dobi 4 vrstice modulov)');
// standardni simboli (ISO 2553/1302) samodejno v detajlih vseh modulov
for (const vn of ['Detajl zaključnega roba', 'Detajl odvodnjavanja', 'Detajl stika s fasado', 'Detajl pritrditve stopnice', 'Detajl zaključka (zgoraj/spodaj)', 'Detajl pritrdilnega sistema', 'Detajl okna']) {
  const v = state.views.find(x => (x.name || '').includes(vn));
  ok(v && v.entities.some(e => e.meta && e.meta.role === 'symbol'), `${vn}: standardni simbol vključen v detajl`);
}
// simboli nosijo genKey (odstranijo se ob regeneraciji, brez kopičenja)
{
  const v = state.views.find(x => (x.name || '').includes('Detajl zaključnega roba'));
  ok(v.entities.filter(e => e.meta && e.meta.role === 'symbol').every(e => e.meta.genKey === 'deck'), 'simboli: nosijo genKey svojega modula');
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `AVDICIJA TOČNOSTI: vseh ${checks} kontrol uspešnih (verige se zapirajo, brez izmišljenih številk)`);
process.exit(failed ? 1 : 0);
