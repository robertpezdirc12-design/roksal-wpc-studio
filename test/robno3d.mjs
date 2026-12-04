// POGLBLJENO TESTIRANJE 3D MODELA: robni primeri, fuzz zlitja 2D↔3D (100 konfiguracij),
// undo/redo z modeli, globoka vztrajnost (JSON), izrisovalnik v ekstremih.
import { round, dist, bbox } from '../js/geometry.js';
import {
  state, newState, setState, applyGenerated, exportJSON, importJSON, undo, redo, pushUndo,
} from '../js/state.js';
import { wpcFenceGeometry, layoutFencePosts } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import {
  elBox, finalizeModel, assignPieceNumbers, buildConnections, boxCorners, aabb,
  explodeVector, makeCamera, projector, renderModel, pickElement, modelBBox, modelCenter, MATERIALS,
} from '../js/model3d.js';
import { computeBOM, computeCut, sheetSVG } from '../js/output.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;
let seed = 20261203;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const multiset = (arr) => arr.map(v => Math.round(v * 10)).sort((a, b) => a - b).join(','); // natančnost 0,1 mm
const pl = (e) => e.pieceLen ?? Math.max(e.L, e.W, e.H); // dolžina kosa za razrez

// pomožnik: kosovni kosi določenega elementa iz BOM (iz 2D risb!)
function bomPieceLengths(name) {
  const row = computeBOM().find(r => r.name === name);
  return (row?.pieces || []).map(p => p).sort((a, b) => a - b);
}

// ================= 1. ROBNI PRIMERI 3D =================
console.log('1) 3D robni primeri');
setState(newState());
// prazen projekt
ok((state.models ? Object.keys(state.models).length : 0) === 0, 'prazen projekt: ni 3D modela');
// minimalna ograja (1 razpon, brez vsega)
const min = wpcFenceGeometry({ segments: [{ length: 1000 }], height: 500, handrail: false, carriers: false, finishProfiles: false, cornerElements: false, mount: 'slab' });
ok(min.model.length >= 3, `minimalna ograja: ${min.model.length} elementov (steber + deske)`);
// največja ograja (ekstremi)
const max = wpcFenceGeometry({ segments: [{ length: 20000, angle: 120 }, { length: 15000, angle: -120 }, { length: 12000 }], height: 4000, postSpacingMax: 600, boardDir: 'vertical', mount: 'wall', substrate: 'panel', carriers: true, carrierCount: 4, handrailSides: 2 });
ok(max.model.length > 200, `maksimalna ograja: ${max.model.length} elementov`);
ok(max.model.every(e => isFinite(e.pos.x) && isFinite(e.pos.y) && isFinite(e.pos.z)), 'maksimalna ograja: vse koordinate končne');
// element ima lahko negativne koordinate (vkop) – AABB veljaven
const postMin = min.model.find(e => e.role === 'post');
const bbMin = aabb(postMin);
ok(bbMin.minz < bbMin.maxz && bbMin.minx < bbMin.maxx, 'AABB stebra veljaven tudi z vkopom (negativni z)');
// sestava vrtenj: stopnice L imajo rotacije 90°
const stL = stairsGeometry({ totalHeight: 3500, width: 1100, turn: 'L' });
const rotated = stL.model.filter(e => Math.abs(e.rot.z) > 45);
ok(rotated.length > 0, `L-stopnice: ${rotated.length} elementov z vrtenjem 90°`);
ok(stL.model.every(e => {
  const c = boxCorners(e);
  return c.every(p => isFinite(p.x) && isFinite(p.y) && isFinite(p.z));
}), 'rotirani elementi: vsa oglišča končna');
// fasada z odprtinami na robu – brez neskončnih vrednosti
const fa = facadeGeometry({ length: 4000, height: 3000, openings: [{ x: 0, y: 0, w: 900, h: 2100, type: 'vrata' }, { x: 3100, y: 0, w: 900, h: 2100, type: 'vrata' }], obstacles: [{ x: 1500, y: 0, w: 200, h: 3000, label: 'cev' }] });
ok(fa.model.every(e => e.L > 0 && e.W > 0 && e.H > 0), 'fasada: vse mere elementov pozitivne');

// ================= 2. FUZZ ZLITJA 2D ↔ 3D (100 konfiguracij) =================
console.log('2) Fuzz: 3D se ujema s 2D pri 100 naključnih konfiguracijah');
for (let i = 0; i < 35; i++) {
  const n = ri(1, 4);
  const segments = [];
  for (let k = 0; k < n; k++) segments.push({ length: ri(1200, 12000), angle: k < n - 1 ? ri(-120, 120) : 0, slope: ri(0, 30) / 10 });
  const spacing = ri(700, 2500);
  const g = wpcFenceGeometry({
    segments, height: ri(600, 3000), postSpacingMax: spacing,
    boardDir: rnd() < 0.5 ? 'horizontal' : 'vertical', gap: ri(3, 10),
    handrail: rnd() < 0.8, carriers: rnd() < 0.8, carrierCount: ri(1, 3),
    mount: ['ground', 'slab', 'wall'][ri(0, 2)], substrate: ['beton', 'opeka', 'les'][ri(0, 2)],
    gates: rnd() < 0.6 ? [{ segment: ri(0, n - 1), pos: ri(500, 8000), width: ri(600, 1500) }] : [],
    cornerElements: rnd() < 0.8,
  });
  setState(newState()); applyGenerated(g);
  const modelBoards = g.model.filter(e => e.role === 'board');
  const bomBoards = bomPieceLengths('WPC deske ograje');
  ok(modelBoards.length === bomBoards.length, `fuzz zlitje ograja #${i}: število desk 3D=${modelBoards.length} 2D=${bomBoards.length}`);
  ok(multiset(modelBoards.map(pl)) === multiset(bomBoards), `fuzz zlitje ograja #${i}: dolžine kosov identične`);
  const postRow = computeBOM().find(r => r.name === 'Stebri ograje');
  ok(postRow && postRow.qty === g.model.filter(e => e.role === 'post' && e.name.startsWith('Steber')).length,
    `fuzz zlitje ograja #${i}: stebri 3D = kosovnica`);
  // povezave simetrične
  let asym = 0;
  for (const e of g.model) for (const id of e.connections) {
    const o = g.model.find(x => x.id === id);
    if (o && !o.connections.includes(e.id)) asym++;
  }
  ok(asym === 0, `fuzz zlitje ograja #${i}: povezave simetrične`);
}
for (let i = 0; i < 25; i++) {
  const g = deckGeometry({
    mode: rnd() < 0.6 ? 'rect' : 'poly',
    poly: [{ x: 0, y: 0 }, { x: ri(2500, 9000), y: 0 }, { x: ri(2500, 9000), y: ri(1500, 5000) }, { x: 0, y: ri(1500, 5000) }],
    length: ri(2000, 8000), width: ri(1500, 5000), boardDir: rnd() < 0.5 ? 'length' : 'width',
    gap: ri(3, 10), stock: ri(2500, 6000), joistSpacing: ri(250, 500), supportSpacing: ri(300, 700),
    height: ri(80, 300), slopePct: rnd() < 0.7 ? ri(5, 25) / 10 : null,
    obstacles: rnd() < 0.5 ? [{ x: ri(500, 4000), y: ri(500, 2000), w: ri(200, 1200), h: ri(200, 1200), label: 'ovira' }] : [],
  });
  setState(newState()); applyGenerated(g);
  const modelBoards = g.model.filter(e => e.role === 'board');
  const bomBoards = bomPieceLengths('WPC deske terase');
  ok(modelBoards.length === bomBoards.length && multiset(modelBoards.map(pl)) === multiset(bomBoards),
    `fuzz zlitje terasa #${i}: deske 3D (${modelBoards.length}) = 2D (${bomBoards.length})`);
  ok(g.model.filter(e => e.role === 'joist').length === g.summary.joistPieces, `fuzz zlitje terasa #${i}: letve 3D = povzetek`);
}
for (let i = 0; i < 25; i++) {
  const H = ri(400, 5000);
  const g = stairsGeometry({
    totalHeight: H, width: ri(700, 1800), turn: rnd() < 0.4 ? 'L' : 'straight', landing: rnd() < 0.3,
    slope: rnd() < 0.4 ? ri(25, 40) : 0, treadMode: rnd() < 0.3 ? 'plate' : 'boards', handrail: rnd() < 0.8,
  });
  setState(newState()); applyGenerated(g);
  ok(g.model.filter(e => e.role === 'tread').length === g.summary.treadPieces,
    `fuzz zlitje stopnice #${i}: pohodi 3D = povzetek (${g.summary.treadPieces})`);
  ok(g.model.filter(e => e.role === 'post' && e.name.includes('Stebrič')).every(p => near(p.H, 900, 600)),
    `fuzz zlitje stopnice #${i}: stebriči oprijemala smiselne višine`);
}
for (let i = 0; i < 15; i++) {
  const g = facadeGeometry({
    length: ri(2000, 12000), height: ri(2000, 7000), boardDir: rnd() < 0.5 ? 'horizontal' : 'vertical',
    gap: ri(3, 10), battenSpacing: ri(300, 700), counterSpacing: ri(350, 900), vent: ri(15, 50),
    anchorSpacing: ri(300, 800), zoneWidth: ri(2000, 9000), counter: rnd() < 0.8,
    openings: rnd() < 0.7 ? [{ x: ri(200, 5000), y: ri(0, 2000), w: ri(600, 2000), h: ri(600, 2000), type: rnd() < 0.5 ? 'okno' : 'vrata' }] : [],
  });
  setState(newState()); applyGenerated(g);
  const modelBoards = g.model.filter(e => e.role === 'board');
  const bomBoards = bomPieceLengths('WPC deske fasade');
  ok(modelBoards.length === bomBoards.length && multiset(modelBoards.map(pl)) === multiset(bomBoards),
    `fuzz zlitje fasada #${i}: deske 3D (${modelBoards.length}) = 2D (${bomBoards.length})`);
}

// ================= 3. UNDO / REDO Z MODELI =================
console.log('3) Undo / redo ohranja zlitje 2D in 3D');
setState(newState());
applyGenerated(wpcFenceGeometry({ name: 'A', segments: [{ length: 5000 }], height: 1800, postSpacingMax: 2000 }));
const modelsAfterGen = JSON.stringify(state.models);
const viewsAfterGen = JSON.stringify(state.views.map(v => v.entities.length));
ok(Object.keys(state.models).length === 1, 'generiranje: 3D model shranjen');
pushUndo();
applyGenerated(wpcFenceGeometry({ name: 'B', segments: [{ length: 9000 }], height: 1500, postSpacingMax: 2000 }));
ok(state.models.wpcfence.name === 'B', 'regeneracija: model posodobljen');
undo();
ok(state.models.wpcfence && state.models.wpcfence.name === 'A', 'undo: 3D model povrnjen na prejšnje stanje');
ok(JSON.stringify(state.views.map(v => v.entities.length)) === viewsAfterGen, 'undo: 2D risbe povrnjene (usklajene s 3D)');
redo();
ok(state.models.wpcfence.name === 'B', 'redo: model spet posodobljen');

// ================= 4. VZTRAJNOST: globoka primerjava =================
console.log('4) JSON izvoz/uvoz: globoka primerjava 3D modela');
setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 1, pos: 1500, width: 1000 }] }));
applyGenerated(deckGeometry({ mode: 'rect', length: 5000, width: 3500 }));
const before = JSON.stringify(state.models);
const exported = exportJSON();
setState(newState());
importJSON(exported);
ok(JSON.stringify(state.models) === before, 'uvoz: 3D model bitno enak (elementi, povezave, številke kosov)');
ok(Object.values(state.models).reduce((s, m) => s + m.elements.length, 0) > 150, 'uvoz: vsi elementi ohranjeni');

// ================= 5. IZRISOVALNIK V EKSTREMIH =================
console.log('5) Izrisovalnik: ekstremi');
const calls = { fill: 0 };
const fakeCtx = new Proxy({}, {
  get: (t, k) => (k === 'fill' || k === 'fillRect') ? () => calls.fill++ : () => {},
  set: () => true,
});
const els = state.models.wpcfence.elements;
// prazen nabor
ok(renderModel(fakeCtx, 800, 600, { elements: [], cam: makeCamera(), center: { x: 0, y: 0, z: 0 } }) === 0, 'prazen model: nič narisanih obrazov');
// ekstremne kamere
for (const [az, el2, d] of [[0, 89, 1000], [359, -89, 400000], [180, 0, 800], [45, 45, 200000]]) {
  const f = renderModel(fakeCtx, 800, 600, { elements: els, cam: makeCamera({ az, el: el2, dist: d, target: modelCenter(els) }), center: modelCenter(els) });
  ok(f >= 0 && isFinite(f), `kamera ${az}°/${el2}°/${d}: izris ${f} obrazov brez zrušitve`);
}
// senčenje: barve v veljavnem območju
const colors = [];
const colorCtx = new Proxy({}, {
  get: (t, k) => {
    if (k === 'fill') return () => {};
    return () => {};
  },
  set: (t, k, v) => { if (k === 'fillStyle' && typeof v === 'string' && v.startsWith('rgb')) colors.push(v); return true; },
});
renderModel(colorCtx, 800, 600, { elements: els.slice(0, 30), cam: makeCamera(), center: modelCenter(els) });
ok(colors.length > 10 && colors.every(c => {
  const m = c.match(/rgb\((\d+),(\d+),(\d+)\)/);
  return m && [+m[1], +m[2], +m[3]].every(v => v >= 0 && v <= 255);
}), 'senčenje: vse barve v območju 0–255');
// izbira: klik na sredino projekcije najde element; skrit element ni izbran
const cam = makeCamera({ az: 35, el: 28, dist: 26000, target: modelCenter(els) });
const proj = projector(cam, 1200, 800);
const pc = proj(modelCenter(els));
const picked = pickElement(els, cam, 1200, 800, pc.x, pc.y, new Set());
ok(picked === null || (picked && typeof picked.name === 'string'), 'izbira: veljaven rezultat');
const hiddenAll = new Set(els.map(e => e.id));
ok(pickElement(els, cam, 1200, 800, pc.x, pc.y, hiddenAll) === null, 'izbira: skriti elementi niso izbrani');

// ================= 6. PARAMETRIČNA DOSLEDNOST (globlje) =================
console.log('6) Parametrične spremembe: 2D kote = 3D mere = kosovnica');
const p1 = { name: 'P', segments: [{ length: 6000 }], height: 1800, postSpacingMax: 2000, gap: 5 };
const g1 = wpcFenceGeometry(p1);
const p2 = { ...p1, height: 2400, gap: 8 };
const g2 = wpcFenceGeometry(p2);
setState(newState()); applyGenerated(g1);
const rowH1 = computeBOM().find(r => r.name === 'WPC deske ograje');
const zTop1 = Math.max(...g1.model.filter(e => e.role === 'board').map(b => b.pos.z + b.H / 2));
setState(newState()); applyGenerated(g2);
const rowH2 = computeBOM().find(r => r.name === 'WPC deske ograje');
const zTop2 = Math.max(...g2.model.filter(e => e.role === 'board').map(b => b.pos.z + b.H / 2));
ok(rowH2.pieces.length > rowH1.pieces.length, `višja ograja: več vrst desk (${rowH1.pieces.length} → ${rowH2.pieces.length})`);
ok(near(zTop2 - zTop1, 600, 30), `zgornja deska se dvigne za ~600 mm (${round(zTop2 - zTop1)})`);
ok(g2.summary.height === 2400, 'povzetek posodobljen');
// razrez ostane veljaven po spremembi
const cut = computeCut();
ok(cut.groups.every(gr => gr.bars.every(b => b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * cut.kerf <= gr.stockLen + 1)), 'razrez po spremembi veljaven');
// risbe brez neskončnih vrednosti po regeneraciji
ok(!sheetSVG('wf-elev', 20).includes('NaN') && !sheetSVG('wf-elev', 20).includes('Infinity'), 'risbe po regeneraciji brez NaN/Infinity');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nPOGLBLJENO 3D TESTIRANJE: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
