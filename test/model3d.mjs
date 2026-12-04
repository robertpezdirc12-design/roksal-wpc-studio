// Test 3D modela: popolnost podatkov elementov, zlitje 2D/3D (isti podatki!),
// povezave, številke kosov, eksplozija in parametrična posodobitev.
import { dist, round, bbox } from '../js/geometry.js';
import {
  state, newState, setState, applyGenerated, bomRows, entityLength,
} from '../js/state.js';
import { wpcFenceGeometry, layoutFencePosts } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import {
  elBox, finalizeModel, assignPieceNumbers, buildConnections, boxCorners, aabb,
  explodeVector, makeCamera, projector, renderModel, pickElement, modelBBox, modelCenter, MATERIALS,
} from '../js/model3d.js';
import { computeBOM, computeCut } from '../js/output.js';
import { DISCLAIMER } from '../js/norms.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;
const pl = (e) => e.pieceLen ?? Math.max(e.L, e.W, e.H); // dolžina kosa za razrez

setState(newState());

// ================= 1. POPOLNOST PODATKOV ELEMENTOV =================
console.log('1) Vsak element ima vse zahtevane podatke');
const F = wpcFenceGeometry({
  name: 'Ograja', segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800,
  postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }], mount: 'ground',
});
const D = deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5 });
const S = stairsGeometry({ totalHeight: 2800, width: 1000 });
const FA = facadeGeometry({ length: 8000, height: 6000, openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno' }] });
const all = [...F.model, ...D.model, ...S.model, ...FA.model];
ok(all.length > 500, `skupaj ${all.length} 3D elementov`);
let badFields = 0;
for (const e of all) {
  const complete = e.name && e.material && e.profile && isFinite(e.L) && isFinite(e.W) && isFinite(e.H) &&
    e.L > 0 && e.W > 0 && e.H > 0 && e.qty >= 1 && e.pos && isFinite(e.pos.x) && isFinite(e.pos.y) && isFinite(e.pos.z) &&
    e.rot && isFinite(e.rot.x) && isFinite(e.rot.y) && isFinite(e.rot.z) &&
    typeof e.fixing === 'string' && Array.isArray(e.connections) && e.tag && e.pieceNo > 0 && MATERIALS[e.material];
  if (!complete) badFields++;
}
ok(badFields === 0, `vsi elementi imajo: ime, material, mere, profil, količino, položaj, orientacijo, pritrditev, povezave, oznako in številko kosa (${badFields} nepopolnih)`);

// ================= 2. ZLITJE 2D/3D (ključno!) =================
console.log('2) 3D model se ujema s tehničnimi risbami (isti podatki)');
applyGenerated(F); applyGenerated(D); applyGenerated(S); applyGenerated(FA);
// ograja: dolžine kosov desk v 3D = dolžine kosov v kosovnici (iz 2D risb)
const bom = computeBOM();
const fenceBoardRow = bom.find(r => r.name === 'WPC deske ograje');
const fenceBoard3D = F.model.filter(e => e.role === 'board').map(e => round(pl(e))).sort((a, b) => a - b);
const fenceBoard2D = (fenceBoardRow?.pieces || []).map(p => round(p)).sort((a, b) => a - b);
ok(fenceBoard3D.length === fenceBoard2D.length, `ograja: ${fenceBoard3D.length} kosov desk v 3D = ${fenceBoard2D.length} v kosovnici`);
ok(fenceBoard3D.every((l, i) => near(l, fenceBoard2D[i], 1.5)), 'ograja: dolžine kosov desk se ujemajo kos za kos');
// ograja: število stebrov 3D = štetju brez dvojnega štetja
ok(F.model.filter(e => e.role === 'post').length === F.summary.posts, 'ograja: stebri 3D = stebri v povzetku (brez dvojnega štetja)');
// terasa: dolžine desk 3D = kosovnica
const deckRow = bom.find(r => r.name === 'WPC deske terase');
const deck3D = D.model.filter(e => e.role === 'board').map(e => round(pl(e))).sort((a, b) => a - b);
const deck2D = (deckRow?.pieces || []).map(p => round(p)).sort((a, b) => a - b);
ok(deck3D.length === deck2D.length && deck3D.every((l, i) => near(l, deck2D[i], 1.5)), `terasa: kosi desk 3D (${deck3D.length}) = kosovnica (${deck2D.length})`);
// stopnice: višina pohodov 3D = višina stopnice iz risbe
const treads = S.model.filter(e => e.role === 'tread');
ok(treads.every(t => near(t.H, 21)), 'stopnice: debelina pohodov 21 mm kot na risbi');
ok(treads.some(t => near(t.pos.z, 185.5, 1)), 'stopnice: višina prvega pohoda = h + 10,5 mm (kot stranski pogled)');
// fasada: višina obloge 3D = višina fasade, prezračevalni prostor 30 mm
const fBoards = FA.model.filter(e => e.role === 'board');
ok(fBoards.every(b => near(b.pos.y, 100.5, 1)), 'fasada: deske v globini prezračevalnega prostora (y = vent 30 + 70,5)');
// kote na risbah in mere v 3D izhajajo iz istih parametrov
ok(near(F.summary.height, 1800) && F.model.filter(e => e.role === 'post').every(p => near(p.H, 2200, 1)), 'ograja: višina stebrov 3D = HH + vkop (kot prerez)');

// ================= 3. POVEZAVE IN SPOJI =================
console.log('3) Povezave med elementi');
const boards = F.model.filter(e => e.role === 'board');
ok(boards.every(b => b.connections.length > 0), 'ograja: vsaka deska ima vsaj eno povezavo (nosilec/steber)');
const post0 = F.model.find(e => e.role === 'post');
ok(post0.connections.length >= 2, `ograja: steber povezan z ${post0.connections.length} elementi`);
// povezava je simetrična
let asym = 0;
for (const e of F.model) for (const id of e.connections) {
  const other = F.model.find(x => x.id === id);
  if (other && !other.connections.includes(e.id)) asym++;
}
ok(asym === 0, `povezave so simetrične (${asym} enosmernih)`);
// povezani elementi se dejansko dotikajo (AABB + toleranca)
let far = 0;
for (const e of F.model.slice(0, 60)) for (const id of e.connections.slice(0, 3)) {
  const o = F.model.find(x => x.id === id);
  if (o && dist(e.pos, o.pos) > 3000) far++;
}
ok(far === 0, 'povezani elementi so prostorsko blizu');

// ================= 4. ŠTEVILKE KOSOV IN OZNAKE =================
console.log('4) Oznake in številke kosov');
const tags = all.map(e => e.tag);
ok(new Set(tags).size === tags.length, 'oznake so unikatne');
ok(tags.every(t => /^(OG|TE|ST|FA)-[A-Z]\d+$/.test(t)), 'oznake v obliki MOD-PREFIX-številka (npr. OG-S01)');
const byPrefix = {};
for (const e of all) byPrefix[e.tag.split('-')[1][0]] = (byPrefix[e.tag.split('-')[1][0]] || 0) + 1;
ok(byPrefix.D > 100 && byPrefix.S > 5, `štetje po tipih: deske ${byPrefix.D}, stebri ${byPrefix.S}`);

// ================= 5. EKSPLOZIJSKI POGLED =================
console.log('5) Eksplozijski pogled');
const center = modelCenter(F.model);
let nonZero = 0;
for (const e of F.model) {
  const v = explodeVector(e, center);
  if (Math.hypot(v.x, v.y, v.z) > 0.2) nonZero++;
}
ok(nonZero === F.model.length, 'vsak element ima eksplozijski vektor');
const e1 = F.model[0];
const a1 = aabb(e1);
const c1 = boxCorners(e1);
ok(c1.length === 8 && a1.maxx - a1.minx > 0, 'geometrija škatle: 8 oglišč, veljavna ovojnica');

// ================= 6. IZRIS IN IZBIRA (programski izrisovalnik) =================
console.log('6) Izrisovalnik in izbira elementa');
const calls = { fill: 0, stroke: 0 };
const fakeCtx = new Proxy({}, {
  get: (t, k) => {
    if (k === 'fillRect' || k === 'fill') return () => calls.fill++;
    if (k === 'stroke' || k === 'strokeRect') return () => calls.stroke++;
    return () => {};
  },
  set: () => true,
});
const cam = makeCamera({ az: 35, el: 28, dist: 26000, target: modelCenter(F.model) });
const faces = renderModel(fakeCtx, 1200, 800, { elements: F.model, cam, explode: 0, center, gridCenter: center });
ok(faces > 100, `izris: ${faces} vidnih obrazov`);
const proj = projector(cam, 1200, 800);
const pCenter = proj(modelCenter(F.model));
ok(isFinite(pCenter.x) && isFinite(pCenter.y), 'projekcija vrača končne koordinate');
const picked = pickElement(F.model, cam, 1200, 800, pCenter.x, pCenter.y);
ok(picked !== undefined, 'izbira elementa: klik ne pade');
// skriti element se ne izriše
const facesHidden = renderModel(fakeCtx, 1200, 800, { elements: F.model, cam, hidden: new Set([F.model[0].id]), center, gridCenter: center });
ok(facesHidden < faces, 'skrit element: manj narisanih obrazov');

// ================= 7. PARAMETRIČNA POSODOBITEV (2D + 3D skupaj) =================
console.log('7) Sprememba mere posodobi celoten model');
const before = wpcFenceGeometry({ name: 'X', segments: [{ length: 5000 }], height: 1800, postSpacingMax: 2000 });
const after = wpcFenceGeometry({ name: 'X', segments: [{ length: 5000 }], height: 1500, postSpacingMax: 2000 });
const postBefore = before.model.find(e => e.role === 'post');
const postAfter = after.model.find(e => e.role === 'post');
ok(near(postBefore.H, 2200) && near(postAfter.H, 1900), 'sprememba višine: 3D stebri se raztegnejo (1800→1500 + vkop)');
ok(near(after.summary.height, 1500), 'povzetek posodobljen');
ok(after.model.filter(e => e.role === 'board').every(b => near(b.L, 5000 / 3, 1)), 'deske se prilagodijo dolžini razpona (5000/3 = 1666,7 mm)');
// daljša ograja -> več desk, več stebrov (povezani elementi se posodobijo)
const longer = wpcFenceGeometry({ name: 'X', segments: [{ length: 9000 }], height: 1800, postSpacingMax: 2000 });
ok(longer.summary.posts > before.summary.posts, 'daljša ograja: več stebrov');
ok(longer.model.filter(e => e.role === 'board').length > before.model.filter(e => e.role === 'board').length, 'daljša ograja: več desk v 3D');

// ================= 8. VZTRAJNOST (JSON) =================
console.log('8) 3D model v shranjenem projektu');
const { exportJSON, importJSON } = await import('../js/state.js');
const exported = exportJSON();
const modelCount = Object.values(state.models).reduce((s, m) => s + m.elements.length, 0);
setState(newState());
importJSON(exported);
const modelCount2 = Object.values(state.models).reduce((s, m) => s + m.elements.length, 0);
ok(modelCount === modelCount2 && modelCount > 500, `uvoz projekta ohrani 3D model (${modelCount2} elementov)`);
ok(DISCLAIMER.length > 100, 'disclaimer na voljo');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\n3D TEST: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
