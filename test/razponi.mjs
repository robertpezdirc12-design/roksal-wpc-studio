// TEST RAZPONOV: nosilnost in deformacija desk na leteh (EN 1995-1-1 po analogiji)
// proti ročnim vrednostim. Ročni referenčni izračun (deska 140×21, pas 145 mm):
//   I = 140·21³/12 = 108045 mm⁴ · W = 140·21²/6 = 10290 mm³
//   fm,d = 20·0,8/1,3 = 12,3077 MPa
//   qULS = 1,35·0,3 + 1,5·1,5 = 2,655 kN/m² → qL = 2,655·0,145 = 0,384975 N/mm
//   s (trdnost) = √(8·12,3077·10290/0,384975) = √2 631 745 = 1622,3 mm
//   qSLS = 0,3 + 1,5 = 1,8 → qL = 0,261 N/mm
//   s (deformacija) = ∛(384·4000·108045/(5·0,261·1,27·300)) = ∛(3,3378·10⁸) = 693,6 mm
//   pri razmiku 350 mm: σ = 0,384975·350²/(8·10290) = 0,573 MPa (4,7 %)
//     wfin = 5·0,261·350⁴·1,27/(384·4000·108045) = 0,150 mm ≤ 1,17 mm (12,8 %)
import { state, newState, setState } from '../js/state.js';
import { buildDemo } from '../js/deck.js';
import { computeSpan, spanTable, WPC_DEFAULTS, SPAN_DISCLAIMER } from '../js/span.js';
import { runChecks } from '../js/kontrola.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ================= 1. Ročni kontrolni izračun =================
console.log('1) Osnovni izračun proti ročnim vrednostim');
{
  const r = computeSpan({ boardWidth: 140, thickness: 21, tributary: 145, E: 4000, fmk: 20, kmod: 0.8, gammaM: 1.3, kdef: 0.9, psi2: 0.3, g: 0.3, Q: 1.5, S: 0 });
  ok(near(r.I, 108045, 0.5), `I = 108045 mm⁴ (dobimo ${r.I})`);
  ok(near(r.W, 10290, 0.5), `W = 10290 mm³ (dobimo ${r.W})`);
  ok(near(r.fmd, 12.3077, 0.001), `fm,d = 12,3077 MPa (dobimo ${r.fmd.toFixed(4)})`);
  ok(near(r.qU, 2.655, 0.001), `qULS = 2,655 kN/m² (dobimo ${r.qU.toFixed(3)})`);
  ok(near(r.sStr, 1622.3, 1), `s (trdnost) = 1622 mm (dobimo ${r.sStr.toFixed(1)})`);
  ok(near(r.sDef, 693.6, 1.5), `s (deformacija) = 694 mm (dobimo ${r.sDef.toFixed(1)})`);
  ok(near(r.sMax, Math.min(r.sStr, r.sDef), 0.01), 's max = min(trdnost, deformacija)');
  ok(r.sDef < r.sStr, 'deformacija krmili (WPC: tipično deformacija/plazenje)');
  // preverjanje pri 350 mm
  const c = computeSpan({ boardWidth: 140, thickness: 21, tributary: 145, E: 4000, fmk: 20, kdef: 0.9, psi2: 0.3, g: 0.3, Q: 1.5, S: 0, currentSpacing: 350 });
  ok(near(c.sigma, 0.573, 0.01), `σ = 0,573 MPa pri 350 mm (dobimo ${c.sigma.toFixed(3)})`);
  ok(near(c.wfin, 0.15, 0.01), `wfin = 0,150 mm pri 350 mm (dobimo ${c.wfin.toFixed(3)})`);
  ok(c.utilStr < 0.05 + 0.01 && c.utilDef < 0.13 + 0.02, 'izkoriščenosti pri 350 mm majhni (4,7 % / 12,8 %)');
}

// ================= 2. Scenariji in robustnost =================
console.log('2) Razponska tabele: monotono, realno, brez NaN');
{
  const rows = spanTable({ boardWidth: 140, thickness: 21, tributary: 145 });
  ok(rows.length === 5, 'pet scenarijev (terasa + sneg 0–2,5)');
  let mono = true, finite = true;
  for (let i = 0; i < rows.length; i++) {
    if (!isFinite(rows[i].sMax)) finite = false;
    if (i > 0 && rows[i].sMax >= rows[i - 1].sMax) mono = false;
  }
  ok(finite, 'vse vrednosti končne (brez NaN)');
  ok(mono, 'več snega → manjši dopustni razmik (monotono)');
  ok(rows[0].sMax > 300 && rows[0].sMax < 3000, `osnovni scenarij realen (${Math.round(rows[0].sMax)} mm)`);
  // privzete vrednosti so označene (ETA opozorilo)
  ok(computeSpan({}).defaultProps === true, 'privzete vrednosti materiala označene kot primerjalne');
  ok(computeSpan({ E: 7000 }).defaultProps === false, 'vnesene vrednosti odstranijo oznako');
  // NaN regresija: manjkajoči vhodi
  const bare = computeSpan({});
  ok(isFinite(bare.sMax) && bare.sMax > 0, 'brez vhodov: privzete vrednosti (brez NaN)');
  // kdef = 0 je veljaven (nič plazenja)
  ok(isFinite(computeSpan({ kdef: 0, psi2: 0 }).sDef), 'kdef = 0 veljaven (nič plazenja)');
  ok(typeof SPAN_DISCLAIMER === 'string' && /analogiji/i.test(SPAN_DISCLAIMER) && SPAN_DISCLAIMER.includes('ETA'), 'disclaimer: analogija z EN 1995 + ETA');
}

// ================= 3. Integracija: QC in dokumentacija =================
console.log('3) Kontrola kakovosti: 13. preverjanje razpona letev');
{
  setState(newState());
  buildDemo(); // terasa: razmik letev 350 mm
  const res = runChecks();
  const sp = res.find(x => x.id === 'razponi');
  ok(!!sp, 'kontrola razponov prisotna v seznamu');
  ok(sp.status === 'ok', `razmik 350 mm znotraj dopustnega (status ${sp.status}: ${sp.detail.slice(0, 60)})`);
  // prekoračen razmik → opozorilo
  state.generators.deck.params.joistSpacing = 2000;
  const sp2 = runChecks().find(x => x.id === 'razponi');
  ok(sp2.status !== 'ok' && /presega/.test(sp2.detail), `razmik 2000 mm prekoračen (status ${sp2.status})`);
  ok(Array.isArray(sp2.refs), 'prekoračitev nosi sklice elementov (za BCF)');
  state.generators.deck.params.joistSpacing = 350;
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST RAZPONOV: vseh ${checks} kontrol uspešnih (EN 1995-1-1 analogija)`);
process.exit(failed ? 1 : 0);
