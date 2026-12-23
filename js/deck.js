// Modul za terase: pravokotne, L-, U- in nepravilne oblike (poligon), ovire, spoji desk,
// podkonstrukcija, odvodnjavanje, detajli. Kosovnica in razrez izhajajo iz modela.
import { round, clamp, polyArea, polyLen, dist, uid, bbox, DEG } from './geometry.js';
import { subtractObstacles } from './geom2d.js';
import { solveRectLength } from './constraints.js';
import { state, profileById, undo, applyGenerated, commit, bus, activeView } from './state.js';
import { cam, fitView, getSelection, setSelection, requestRender } from './editor.js';
import { genPreviewSVG } from './draw.js';
import { checkDeck, DECK_NORMS, DISCLAIMER, proofHTML } from './norms.js';
import { wpcFenceGeometry } from './wpcfence.js';
import { facadeGeometry } from './facade.js';
import { stairsGeometry } from './stairs.js';
import { elBox, finalizeModel } from './model3d.js';
import { estimateGenPrice } from './output.js';
import { symbolEntities } from './symbols.js';
import { validateFields, validateRows, presentValidationErrors, clearValidationMarks, strictNumber } from './generator-validation.js';

let idc = 0;
const nid = (p) => `${p}-${Date.now().toString(36)}-${(idc++).toString(36)}`;
const P = (x, y) => ({ p: { x, y } });
function L(a, b, layer, compId, role, genKey, extra = {}) {
  return Object.assign({ id: nid('e'), type: 'line', layer, pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], componentId: compId || null, meta: { genKey, role, confidence: 'measured' } }, extra);
}
function R(x1, y1, x2, y2, layer, compId, role, genKey, extra = {}) {
  return Object.assign({ id: nid('e'), type: 'rect', layer, pts: [{ x: Math.min(x1, x2), y: Math.min(y1, y2) }, { x: Math.max(x1, x2), y: Math.max(y1, y2) }], componentId: compId || null, meta: { genKey, role, confidence: 'measured' } }, extra);
}
function dim(type, refs, opts = {}) {
  return Object.assign({ id: nid('d'), type, refs, layer: 'l-kote', off: 400, side: 1 }, opts);
}
function T(p, text, height = 140, layer = 'l-oznake', genKey = 'deck') {
  return { id: nid('e'), type: 'text', layer, pts: [{ x: p.x, y: p.y }], text, height, meta: { genKey, role: 'label' } };
}
// slovenski decimalni zapis
const dn = (v, d = 0) => String(d ? Number(v).toFixed(d) : Math.round(v)).replace('.', ',');

// ---- Geometrija poligona: preseki s premicami (even-odd) ----
function intervalsX(poly, y) {
  const xs = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      xs.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x));
    }
  }
  xs.sort((p, q) => p - q);
  const out = [];
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 20) out.push([xs[i], xs[i + 1]]);
  return out;
}
function intervalsY(poly, x) {
  const ys = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x)) {
      ys.push(a.y + (x - a.x) / (b.x - a.x) * (b.y - a.y));
    }
  }
  ys.sort((p, q) => p - q);
  const out = [];
  for (let i = 0; i + 1 < ys.length; i += 2) if (ys[i + 1] - ys[i] > 20) out.push([ys[i], ys[i + 1]]);
  return out;
}
function subtractSpans(intervals, spans) {
  let out = intervals.map(iv => [...iv]);
  for (const [s1, s2] of spans) {
    const next = [];
    for (const [a, b] of out) {
      if (s2 <= a || s1 >= b) { next.push([a, b]); continue; }
      if (a < s1) next.push([a, s1]);
      if (b > s2) next.push([s2, b]);
    }
    out = next.filter(([a, b]) => b - a > 20);
  }
  return out;
}
// razdeli odsek na kose (z zamikom stikov) -> {pieces:[[a,b]], joints:[x]}
function splitPieces(x1, x2, rowIdx, stock, stagger = 0.5) {
  const pieces = [], joints = [];
  const total = x2 - x1;
  if (total <= stock) { pieces.push([x1, x2]); return { pieces, joints }; }
  const off = (rowIdx % 2) ? stock * stagger : 0;
  let x = x1 - off;
  while (x < x2 - 20) {
    const a = Math.max(x, x1), b = Math.min(x + stock, x2);
    if (b - a > 20) {
      pieces.push([a, b]);
      if (a > x1 + 20) joints.push(a);
      if (b < x2 - 20) joints.push(b);
    }
    x += stock;
  }
  return { pieces, joints };
}

// ================= TERASA =================
export function deckGeometry(o) {
  const genKey = 'deck';
  // varnostne meje: ekstremni vnosi ne smejo zamrzniti izračuna (zanka letev/podpor)
  const clampNotes = [];
  const cl = (v, lo, hi, label) => {
    const n = +v || 0;
    if (n > hi) { clampNotes.push(`${label} ${round(n)} mm je omejena na ${hi} mm.`); return hi; }
    return Math.max(lo, n || lo);
  };
  // ---- oblika ----
  let poly;
  if (o.mode === 'poly' && Array.isArray(o.poly) && o.poly.length >= 3) {
    poly = o.poly.map(p => ({
      x: Math.max(-50000, Math.min(50000, +p.x || 0)),
      y: Math.max(-50000, Math.min(50000, +p.y || 0)),
    })).filter(p => isFinite(p.x) && isFinite(p.y));
  }
  if (!poly || poly.length < 3) {
    const Ltot = cl(o.length, 1000, 50000, 'Dolžina terase');
    const W = cl(o.width, 800, 50000, 'Širina terase');
    poly = [{ x: 0, y: 0 }, { x: Ltot, y: 0 }, { x: Ltot, y: W }, { x: 0, y: W }];
  }
  const bb = bbox(poly);
  const perim = polyLen(poly, true);
  // Površina se zmanjša za ovire (stebri, drevesa, odprtine). Prej se je štela
  // polna ploskev, zato je bila kosovnica desk pri terasi z oviro prevelika.
  const obst = (o.obstacles || []).filter(ob => isFinite(+ob.x) && isFinite(+ob.w) && +ob.w > 0 && +ob.h > 0);
  const grossArea = Math.abs(polyArea(poly));
  // POVRŠINA OSTAJA BRUTO (zunanji obris). Ovire so odprtine, ki jih deske
  // obidejo (1D intervali spodaj) – ne zmanjšujejo tlorisa, zato se tu ne
  // odštevajo. Neto površino za polaganje pokažemo ločeno (netArea).
  const areaInfo = subtractObstacles(poly, obst);
  const area = grossArea;
  const netArea = areaInfo.area;
  const obstacleArea = Math.max(0, grossArea - netArea);

  const boardProfObj = profileById(o.boardProfile) || {};
  const boardW = boardProfObj.boardWidth || (o.boardProfile === 'wpc-deska-21x146' ? 146 : 140);
  const boardThick = boardProfObj.boardThick || 21;
  const wpcColor = o.wpcColor || 'amazon-wood';
  const num = (v, d) => (v != null && v !== '' && isFinite(+v) ? +v : d);
  const gap = num(o.gap, 5);
  const stock = +o.stock || boardProfObj.stock || 5800;
  const joistSpacing = clamp(+o.joistSpacing || 350, 150, 800);
  const supportSpacing = clamp(+o.supportSpacing || 500, 200, 1500);
  const H = +o.height || 150;
  const Hmax = +o.heightMax || H;
  const fascia = o.fascia !== false;
  const alongLength = o.boardDir !== 'width';
  const wallGap = num(o.wallGap, 10);
  const edge = wallGap;
  const slopePct = o.slopePct != null && o.slopePct !== '' ? +o.slopePct : null;
  const slopeDir = o.slopeDir || 'x+';
  const obstacles = (o.obstacles || []).filter(ob => isFinite(+ob.x) && isFinite(+ob.w));

  // ---- normativna preverjanja ----
  const warnings = checkDeck({ joistSpacing, supportSpacing, gap, height: H, slopePct, boardThickness: boardThick });
  warnings.unshift(...clampNotes);
  const perpToSlope = (alongLength && (slopeDir === 'y+' || slopeDir === 'y-')) || (!alongLength && (slopeDir === 'x+' || slopeDir === 'x-'));
  if (slopePct != null && slopePct < 1.0) {
    warnings.push(`GARANCIJA WOODCORE (15 let): naklon ${dn(slopePct, 1)} % je manjši od obveznega minimuma 1 % (1 cm/m) – nevarnost zastajanja vode in zmrzali v prekatih!`);
  }
  if (perpToSlope) {
    warnings.push('OBVEZNO ZA MONTERJA (deske pravokotno na padec – garancija WoodCore): čelni rez desk pod kotom 5° + spodnje drenažne izvrtine Ø 4,2 mm na 50 mm od roba v vsak prekat!');
  }
  if (String(o.boardProfile || '').startsWith('wc-')) {
    warnings.push('WoodCore 4,0 m + 2,2 m optimizacija: razrez samodejno kombinira obe dolžini palic. Raztezanje 12 mm / 4 m (-30 °C do +40 °C); montaža dovoljena le nad +5 °C; posvetlitev 5–10 % v 1. letu.');
  }
  if (slopePct == null) warnings.push('Ni nastavljenega nagiba za odvodnjavanje – priporočamo 1–2 % v smeri odvodnjavanja.');
  if (Hmax - H > 40) warnings.push(`Višinska razlika ${round(Hmax - H)} mm med točkami terase – preverite razpon nastavljivih podnožij (običajno 60–100 mm) ali uporabite podložke.`);
  if (poly.length > 4) warnings.push(`Nepravilna oblika s ${poly.length} vogali – preverite križišča letev in dilatacije pri notranjih vogalih.`);
  if (obstacleArea > 0) {
    warnings.push(`Ovire (odprtine) zavzamejo ${round(obstacleArea / 1e6, 2)} m² od ${round(grossArea / 1e6, 2)} m² – za polaganje desk ostane ${round(netArea / 1e6, 2)} m². Deske ovire obidejo.`);
  }
  for (const ob of obstacles) {
    const inside = poly.some(p => p.x >= +ob.x && p.x <= +ob.x + +ob.w && p.y >= +ob.y && p.y <= +ob.y + +ob.h) ||
      intervalsX(poly, +ob.y + +ob.h / 2).some(([a, b]) => +ob.x + +ob.w / 2 >= a && +ob.x + +ob.w / 2 <= b);
    if (!inside) warnings.push(`Ovira "${ob.label || 'brez imene'}" je zunaj oboda terase – preverite vnos.`);
  }
  warnings.push(`Podlaga: nagib ${slopePct ?? '1–2'} % za odvodnjavanje, utrjen tampon in prezračevanje pod konstrukcijo.`);

  // ---- komponente ----
  const mk = (key, profId, name, mode, extra = {}) => {
    const m = extra.mode || mode;
    return {
      id: nid('c'), name, profileId: profId, profileName: (profileById(profId) || {}).name || name,
      spec: extra.spec || '', mode: m, unit: extra.unit || (m === 'm' ? 'm' : 'kos'),
      stockLen: extra.stockLen || (profileById(profId) || {}).stock || 5800,
      note: extra.note || '', group: extra.group || '', genKey, gen: 'deck',
    };
  };
  const boardComp = mk('board', o.boardProfile || 'wpc-deska-21x140', 'WPC deske terase', 'kos', { spec: `21×${boardW}`, group: 'obloga' });
  const joistComp = mk('joist', o.joistProfile || 'wpc-letev-40x60', 'Podporne letve (podkonstrukcija)', 'kos', { spec: '40×60', group: 'podkonstrukcija' });
  const pedComp = mk('ped', 'podnozje-nastavljivo', 'Nastavljiva podnožja', 'kos', { spec: '60–100 mm', group: 'podkonstrukcija' });
  const screwComp = mk('screw', 'vijak-4.2x50', 'Vijaki 4,2×50 (deske)', 'kos', { group: 'pritrditev' });
  const clipComp = mk('clip', 'klipsa', 'Montažne sponke', 'kos', { group: 'pritrditev' });
  const fasciaComp = fascia ? mk('fascia', 'wpc-konec-21x140', 'Zaključne letve (fasada terase)', 'kos', { spec: '10×60', stockLen: 3000, group: 'profili', note: '4 kosi po stranicah' }) : null;
  const spacerComp = mk('spacer', 'wpc-konec-21x140', 'Podložke / distančniki', 'kos', { mode: 'fixed', qty: 0, group: 'profili', note: 'za izravnavo višinskih razlik' });

  // ---- razporeditev desk ----
  const plan = { name: 'Tloris terase', entities: [], dims: [] };
  const boardsView = { name: 'Razpored desk', entities: [], dims: [] };
  const joistsView = { name: 'Razpored nosilcev', entities: [], dims: [] };
  const sect = { name: 'Prerez podkonstrukcije', entities: [], dims: [] };
  const dFacade = { name: 'Detajl stika s fasado', entities: [], dims: [] };
  const dCorner = { name: 'Vogalni detajl', entities: [], dims: [] };
  const dEdge = { name: 'Detajl zaključnega roba', entities: [], dims: [] };
  const dStair = { name: 'Detajl stopnic', entities: [], dims: [] };
  const dDrain = { name: 'Detajl odvodnjavanja', entities: [], dims: [] };

  const model = []; // 3D model – isti podatki kot risbe
  // Predznačena ploščina določi, na kateri strani roba leži zunanja normala.
  const signedArea = poly.reduce((sum, p, i) => {
    const q = poly[(i + 1) % poly.length];
    return sum + p.x * q.y - q.x * p.y;
  }, 0) / 2;
  const outwardSign = signedArea >= 0 ? 1 : -1;
  // obod
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    plan.entities.push(L(a, b, 'l-objekt', null, 'outline', genKey));
    if (fascia) {
      const edgeLen = dist(a, b);
      if (edgeLen <= 1e-3) continue;
      plan.entities.push(L(a, b, 'l-letve', fasciaComp.id, 'fascia', genKey));
      const ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      // Zunaj oboda (13.5 mm: polovica širine + 1 mm), z 1 mm odmika
      // na obeh koncih in 0.5 mm višinskega odmika, da STEP ne zlepi
      // fasade z deskami/letvami/sosednjo fasado v isto telo.
      model.push(elBox({
        genKey, compId: fasciaComp.id, name: `Zaključna letev ${round(Math.max(1, edgeLen - 2))} mm`, profileId: 'wpc-konec-21x140',
        profile: `10×60×${round(Math.max(1, edgeLen - 2))}`, L: Math.max(1, edgeLen - 2), W: 25, H: 60,
        pos: { x: (a.x + b.x) / 2 + outwardSign * (b.y - a.y) / edgeLen * 13.5, y: (a.y + b.y) / 2 - outwardSign * (b.x - a.x) / edgeLen * 13.5, z: -9.5 },
        rot: { z: ang }, fixing: 'vijak 4,2×50 skozi letve v podkonstrukcijo', role: 'fascia',
      }));
    }
  }
  // vogali
  poly.forEach((p, i) => {
    const prev = poly[(i - 1 + poly.length) % poly.length], next = poly[(i + 1) % poly.length];
    const cross = (p.x - prev.x) * (next.y - p.y) - (p.y - prev.y) * (next.x - p.x);
    plan.entities.push({ id: nid('e'), type: 'point', layer: 'l-oznake', pts: [{ x: p.x, y: p.y }], name: `${cross > 0 ? 'V' : 'NV'}${i + 1}`, meta: { genKey, role: 'corner' } });
  });
  // ovire
  for (let oi = 0; oi < obstacles.length; oi++) {
    const ob = obstacles[oi];
    const name = (ob.label || 'ovira').trim();
    const obLabel = `${name} (${dn(+ob.x)},${dn(+ob.y)} · ${dn(+ob.w)}×${dn(+ob.h)} mm)`;
    const mkOb = (layer2) => { const e = R(+ob.x, +ob.y, +ob.x + +ob.w, +ob.y + +ob.h, layer2, null, 'obstacle', genKey, { fill: 'rgba(147,51,234,0.10)' }); e.meta.obstacleIndex = oi; e.meta.obstacleLabel = ob.label || ''; return e; };
    const mkLbl = (h) => { const e = T({ x: +ob.x, y: +ob.y + +ob.h + 120 }, obLabel, h); e.meta.obstacleIndex = oi; e.meta.role = 'obstacle-label'; return e; };
    plan.entities.push(mkOb('l-izrezi')); plan.entities.push(mkLbl(110));
    boardsView.entities.push(mkOb('l-izrezi')); boardsView.entities.push(mkLbl(100));
    joistsView.entities.push(mkOb('l-izrezi')); joistsView.entities.push(mkLbl(100));
  }

  // deske: scanline čez poligon
  const crossMin = alongLength ? bb.miny : bb.minx;
  const crossMax = alongLength ? bb.maxy : bb.maxx;
  const runMin = alongLength ? bb.minx : bb.miny;
  const runMax = alongLength ? bb.maxx : bb.maxy;
  const boardCount = Math.max(1, Math.floor((crossMax - crossMin - 2 * edge) / (boardW + gap)) + 1);
  const step = (crossMax - crossMin - 2 * edge) / boardCount;
  const jointsReport = [];
  let boardPieces = 0;

  for (let i = 0; i < boardCount; i++) {
    const c = crossMin + edge + (i + 0.5) * step;
    let spans = [];
    for (const ob of obstacles) {
      const o1 = alongLength ? +ob.y : +ob.x, o2 = alongLength ? +ob.y + +ob.h : +ob.x + +ob.w;
      if (c > o1 && c < o2) spans.push(alongLength ? [+ob.x, +ob.x + +ob.w] : [+ob.y, +ob.y + +ob.h]);
    }
    const intervals = subtractSpans(
      alongLength ? intervalsX(poly, c) : intervalsY(poly, c),
      spans
    );
    const rowPieces = [];
    const rowJoints = [];
    for (const [a, b] of intervals) {
      const { pieces, joints } = splitPieces(a, b, i, stock);
      for (const [pa, pb] of pieces) {
        const p1 = alongLength ? { x: pa, y: c } : { x: c, y: pa };
        const p2 = alongLength ? { x: pb, y: c } : { x: c, y: pb };
        boardsView.entities.push(L(p1, p2, 'l-deske', boardComp.id, 'board', genKey, { width: Math.min(step - gap, 120) }));
        boardPieces++;
        rowPieces.push(round(pb - pa));
        model.push(elBox({
          genKey, compId: boardComp.id, name: `WPC deska (vrsta ${i + 1})`, profileId: o.boardProfile || 'wpc-deska-21x140',
          profile: `21×${boardW}×${round(pb - pa)}`,
          L: pb - pa, W: step - gap, H: 21,
          pieceLen: pb - pa,
          pos: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2, z: 10.5 },
          rot: { z: alongLength ? 0 : 90 },
          fixing: 'sponka + vijak 4,2×50 v letev', role: 'board',
        }));
      }
      for (const j of joints) {
        rowJoints.push(round(j));
        const j1 = alongLength ? { x: j, y: c - step / 2 + 8 } : { x: c - step / 2 + 8, y: j };
        const j2 = alongLength ? { x: j, y: c + step / 2 - 8 } : { x: c + step / 2 - 8, y: j };
        boardsView.entities.push(L(j1, j2, 'l-izrezi', null, 'joint', genKey, { dash: true }));
      }
    }
    if (rowPieces.length) jointsReport.push({ row: i + 1, pieces: rowPieces, joints: rowJoints });
  }

  // letve podkonstrukcije (pravokotno na deske) + podnožja
  let joistPieces = 0, pedestalQty = 0;
  const runLen = runMax - runMin;
  const joistCount = Math.max(2, Math.floor(runLen / joistSpacing) + 1);
  const jStep = runLen / (joistCount - 1);
  for (let j = 0; j < joistCount; j++) {
    const t = runMin + j * jStep;
    let spans = [];
    for (const ob of obstacles) {
      const o1 = alongLength ? +ob.x : +ob.y, o2 = alongLength ? +ob.x + +ob.w : +ob.y + +ob.h;
      if (t > o1 && t < o2) spans.push(alongLength ? [+ob.y, +ob.y + +ob.h] : [+ob.x, +ob.x + +ob.w]);
    }
    const intervals = subtractSpans(alongLength ? intervalsY(poly, t) : intervalsX(poly, t), spans);
    for (const [a, b] of intervals) {
      const p1 = alongLength ? { x: t, y: a } : { x: a, y: t };
      const p2 = alongLength ? { x: t, y: b } : { x: b, y: t };
      joistsView.entities.push(L(p1, p2, 'l-podkon', joistComp.id, 'joist', genKey, { dash: true, width: 2 }));
      joistPieces++;
      model.push(elBox({
        genKey, compId: joistComp.id, name: 'Podporna letev', profileId: o.joistProfile || 'wpc-letev-40x60',
        profile: `40×60×${round(b - a)}`,
        L: alongLength ? 60 : b - a, W: alongLength ? b - a : 60, H: 60,
        // Z-VISINA LETVE: deska je pri z = 10,5 z H = 21 (od 0 do +21 mm),
        // letev pa je visoka 60 mm. Prej je bila pri z = 5 (od -25 do +35),
        // torej 14 mm CEZ zgornjo ploskev desk - terasa je v 3D izgledala kot
        // resetka ze pred Rentgenom. Letev mora biti POD desko: zgornji rob
        // naj bo natanko ob spodnjem robu deske (0), torej z = -H/2 = -30
        // (od -60 do 0 mm). Tako se sreca tudi s podnozjem (vrh pri -25 mm
        // pri H = 150) in Rentgen ima kaj razkriti.
        pos: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2, z: -30 },
        fixing: 'vijak 4×35 skozi letev v podnožje', role: 'joist',
      }));
      const supports = Math.max(2, Math.floor((b - a) / supportSpacing) + 1);
      for (let s = 0; s < supports; s++) {
        const u = a + (b - a) * (supports === 1 ? 0.5 : s / (supports - 1));
        const pc = alongLength ? { x: t, y: u } : { x: u, y: t };
        joistsView.entities.push({ id: nid('e'), type: 'circle', layer: 'l-podkon', pts: [pc], r: 45, componentId: pedComp.id, meta: { genKey, role: 'pedestal' } });
        pedestalQty++;
        model.push(elBox({
          genKey, compId: pedComp.id, name: 'Nastavljivo podnožje', profileId: 'podnozje-nastavljivo',
          spec: '60–100', profile: '60–100 mm', L: 90, W: 90, H: H - 50,
          pos: { x: pc.x, y: pc.y, z: -H / 2 },
          fixing: 'nastavitev višine, brez sidranja v podlago', role: 'pedestal',
        }));
      }
    }
  }

  // kote tlorisa
  plan.dims.push(dim('h', [P(bb.minx, bb.miny - 600), P(bb.maxx, bb.miny - 600)], { off: 0, side: -1, genKey, tol: true }));
  plan.dims.push(dim('v', [P(bb.maxx + 600, bb.miny), P(bb.maxx + 600, bb.maxy)], { off: 0, side: 1, genKey, tol: true }));
  plan.entities.push(T({ x: bb.minx, y: bb.maxy + 900 }, `Površina: ${dn(area / 1e6, 2)} m² · Obseg: ${dn(perim)} mm`, 160));
  // smer odvodnjavanja
  if (slopePct != null) {
    const cx = (bb.minx + bb.maxx) / 2, cy = (bb.miny + bb.maxy) / 2;
    const dirV = { 'x+': { x: 1, y: 0 }, 'x-': { x: -1, y: 0 }, 'y+': { x: 0, y: 1 }, 'y-': { x: 0, y: -1 } }[slopeDir] || { x: 1, y: 0 };
    const a = { x: cx - dirV.x * 600, y: cy - dirV.y * 600 }, b = { x: cx + dirV.x * 600, y: cy + dirV.y * 600 };
    plan.entities.push(L(a, b, 'l-oznake', null, 'drain', genKey, { width: 3 }));
    plan.entities.push(T({ x: b.x + dirV.x * 250, y: b.y + dirV.y * 250 }, `odvodnjavanje ${dn(slopePct, 1)} %`, 130));
  }
  // kote razporeda desk
  boardsView.dims.push(dim('h', [P(bb.minx, bb.maxy + 500), P(bb.minx + step, bb.maxy + 500)], { off: 0, side: 1, genKey, text: String(dn(step)) }));
  boardsView.entities.push(T({ x: bb.minx, y: bb.miny - 700 }, `Spoji desk so zamaknjeni; reža ${gap} mm, robna reža ${wallGap} mm. Skupaj kosov: ${boardPieces}`, 140));
  // kote razporeda letev
  joistsView.dims.push(dim('chain', Array.from({ length: Math.min(joistCount, 12) }, (_, i) => P(runMin + i * jStep, bb.miny - 500)), { off: 0, side: -1, genKey, showTotal: true }));
  joistsView.entities.push(T({ x: bb.minx, y: bb.maxy + 500 }, `Razmik letev ${dn(jStep)} mm · podnožja na ${dn(supportSpacing)} mm`, 140));

  // ---- prerez podkonstrukcije ----
  const crossW = alongLength ? (bb.maxy - bb.miny) : (bb.maxx - bb.minx);
  const yBase = 0;
  const sectRowCount = Math.min(boardCount, Math.floor(crossW / (boardW + gap)));
  for (let s = 0; s < 3; s++) {
    const x = crossW * (s / 2);
    sect.entities.push(R(x - 60, yBase - H + 25, x + 60, yBase - 25, 'l-podkon', null, 'pedestal', genKey, { fill: 'rgba(37,99,235,0.10)' }));
  }
  sect.entities.push(R(-40, yBase - 25, crossW + 40, yBase - 25 + 60, 'l-podkon', null, 'joist', genKey, { fill: 'rgba(8,145,178,0.12)' }));
  for (let i = 0; i < sectRowCount; i++) {
    const x0 = edge + i * step, x1 = x0 + step - gap;
    sect.entities.push(R(x0, yBase, x1, yBase + 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  }
  if (fascia) sect.entities.push(R(-40, yBase - 85, crossW + 40, yBase - 25, 'l-letve', null, 'fascia', genKey));
  sect.entities.push(L({ x: -250, y: yBase - H }, { x: crossW + 250, y: yBase - H }, 'l-objekt', null, 'ground', genKey, { dash: true }));
  sect.dims.push(dim('v', [P(crossW + 320, yBase - H), P(crossW + 320, yBase + 21)], { off: 0, side: 1, genKey, text: String(H + 21) }));
  sect.dims.push(dim('h', [P(edge, yBase + 600), P(edge + step, yBase + 600)], { off: 0, side: 1, genKey, text: String(dn(step)) }));
  sect.entities.push(T({ x: 0, y: yBase + 1100 }, `Razmik podpor ≤ ${DECK_NORMS.supportSpacingMax} mm · višina ≥ ${DECK_NORMS.heightMin} mm za prezračevanje`, 130));

  // ---- detajli ----
  // stik s fasado
  dFacade.entities.push(R(-260, -260, 0, 520, 'l-objekt', null, 'wall', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  dFacade.entities.push(R(wallGap, 0, wallGap + 320, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dFacade.entities.push(R(wallGap + 320 + gap, 0, wallGap + 320 + gap + 150, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.08)' }));
  dFacade.entities.push(R(wallGap - 20, -85, wallGap + 300, -25, 'l-podkon', null, 'joist', genKey, { fill: 'rgba(8,145,178,0.12)' }));
  dFacade.entities.push(T({ x: 120, y: 420 }, `Dilatacija ob fasadi ${wallGap} mm (min. ${DECK_NORMS.wallGapMin} mm)`, 110));
  dFacade.dims.push(dim('h', [P(0, 260), P(wallGap, 260)], { off: 0, side: 1, genKey, text: String(wallGap) }));
  dFacade.dims.push(dim('h', [P(wallGap + 320, 260), P(wallGap + 320 + gap, 260)], { off: 0, side: 1, genKey, text: String(gap) }));
  dFacade.dims.push(dim('v', [P(wallGap + 520, -85), P(wallGap + 520, 21)], { off: 0, side: 1, genKey }));
  dFacade.entities.push(...symbolEntities('note', wallGap / 2 + 75, wallGap / 2 - 55, { genKey, size: `dilatacija ${wallGap} mm` }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // vogalni detajl
  dCorner.entities.push(R(0, 0, 420, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dCorner.entities.push(R(420 + gap, 0, 420 + gap + 420, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.08)' }));
  dCorner.entities.push(R(200, -85, 260, -25, 'l-podkon', null, 'joist', genKey, { fill: 'rgba(8,145,178,0.12)' }));
  dCorner.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: 230, y: -25 }], r: 10, componentId: clipComp.id, meta: { genKey, role: 'clip' } });
  dCorner.entities.push(T({ x: 60, y: 360 }, `Vogalni stik: reža ${gap} mm, sponka na vsaki letvi`, 110));
  dCorner.dims.push(dim('h', [P(420, 260), P(420 + gap, 260)], { off: 0, side: 1, genKey, text: String(gap) }));

  // zaključni rob
  dEdge.entities.push(R(0, 0, 380, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dEdge.entities.push(R(380, -85, 440, 21, 'l-letve', null, 'fascia', genKey, { fill: 'rgba(13,148,136,0.15)' }));
  dEdge.entities.push(R(300, -85, 380, -25, 'l-podkon', null, 'joist', genKey, { fill: 'rgba(8,145,178,0.12)' }));
  for (const p of [{ x: 120, y: 10 }, { x: 300, y: 10 }]) {
    dEdge.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [p], r: 8, componentId: screwComp.id, meta: { genKey, role: 'screw' } });
  }
  dEdge.entities.push(T({ x: 40, y: 340 }, 'Zaključna letev 10×60, vijaki 4,2×50 skozi desko v letev', 110));
  dEdge.dims.push(dim('h', [P(380, 260), P(440, 260)], { off: 0, side: 1, genKey, text: '60' }));
  dEdge.entities.push(...symbolEntities('bolt', 560, 30, { genKey, size: 'vijak 4,2×50' }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // stopnice (prehod)
  for (let i = 0; i < 3; i++) {
    const y0 = i * 150;
    dStair.entities.push(R(0, y0, 280, y0 + 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
    dStair.entities.push(R(0, y0 - 129, 21, y0, 'l-deske', null, 'riser', genKey, { fill: 'rgba(22,163,74,0.08)' }));
  }
  dStair.entities.push(T({ x: 360, y: 300 }, 'Priporočeno: h 150 mm, g 280 mm, 2h+g ≈ 580–630 mm', 110));
  dStair.dims.push(dim('v', [P(-200, 0), P(-200, 150)], { off: 0, side: -1, genKey, text: '150' }));
  dStair.dims.push(dim('h', [P(0, 500), P(280, 500)], { off: 0, side: 1, genKey, text: '280' }));

  // odvodnjavanje
  dDrain.entities.push(R(0, 0, 380, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dDrain.entities.push(R(380 + gap, 0, 500, 21, 'l-letve', null, 'edge-profile', genKey, { fill: 'rgba(13,148,136,0.15)' }));
  dDrain.entities.push(R(380, -85, 380 + gap + 120, -25, 'l-objekt', null, 'channel', genKey, { fill: 'rgba(37,99,235,0.10)' }));
  dDrain.entities.push(L({ x: -60, y: 21 }, { x: 380, y: 21 + 380 * ((slopePct || 1.5) / 100) }, 'l-oznake', null, 'slope', genKey, { width: 2 }));
  dDrain.entities.push(T({ x: 20, y: 340 }, `Nagib ${slopePct != null ? dn(slopePct, 1) : '1–2'} % proti odvodnjavanju · reža ${gap} mm odvaja vodo`, 110));
  dDrain.dims.push(dim('h', [P(380, 260), P(380 + gap, 260)], { off: 0, side: 1, genKey, text: String(gap) }));
  dDrain.entities.push(...symbolEntities('slope', 620, 40, { genKey, size: `i = ${slopePct != null ? dn(slopePct, 1) : '1,5'} %` }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // ---- količine ----
  const clipQty = boardPieces * 2;
  const compsOut = [
    boardComp,
    joistComp,
    { ...pedComp, mode: 'fixed', formula: { compId: pedComp.id, factor: 1 } },
    { ...screwComp, mode: 'fixed', formula: { compId: boardComp.id, factor: 2 } },
    { ...clipComp, mode: 'fixed', formula: { compId: boardComp.id, factor: 2 } },
    ...(fasciaComp ? [fasciaComp] : []),
  ];

  const assembly = [
    { genKey, n: 1, title: 'Izmera in priprava podlage', desc: `Preverite obod (${poly.length} vogalov), višine ${H}–${Hmax} mm in nagib ${slopePct ?? '1–2'} % proti odvodnjavanju. Utrdite tampon.`, items: [], tools: ['meter', 'laserski merilnik', 'vrvica', 'libela'], time: 60 },
    { genKey, n: 2, title: 'Nastavitev podnožij', desc: `Razporedite ${pedestalQty} nastavljivih podnožij (razmik ${round(supportSpacing)} mm) in jih nivelirajte. Pri višinskih razlikah uporabite podložke.`, items: [{ name: 'Nastavljiva podnožja', qty: `${pedestalQty} kos` }, { name: 'Podložke', qty: `${Math.ceil(pedestalQty / 4)} kos` }], tools: ['vodna tehtnica', 'libela'], time: 90 },
    { genKey, n: 3, title: 'Podkonstrukcija', desc: `Montirajte ${joistPieces} letev z razmikom ${dn(jStep)} mm. Pri notranjih vogalih in ovirah prilagodite stike letev.`, items: [{ name: 'Letve 40×60', qty: `${joistPieces} kos` }, { name: 'Vijaki 4×35', qty: `${joistPieces * 3} kos` }], tools: ['vijačnik', 'libela'], time: 120 },
    { genKey, n: 4, title: 'Polaganje desk', desc: `Začnite ob fasadi z dilatacijo ${wallGap} mm. Med deskami upoštevajte režo ${gap} mm (sponke). Stike desk ZAMAKAJTE – glejte razpored desk (skupaj ${boardPieces} kosov, ${jointsReport.reduce((s, r) => s + r.joints.length, 0)} stikov).`, items: [{ name: 'WPC deske', qty: `${boardPieces} kos` }, { name: 'Sponke', qty: `${clipQty} kos` }, { name: 'Vijaki 4,2×50', qty: `${clipQty} kos` }], tools: ['vijačnik', 'dist. klinčki'], time: 240 },
    ...(fascia ? [{ genKey, n: 5, title: 'Zaključne letve in robovi', desc: 'Namestite zaključne letve okoli oboda, pri vogalih upoštevajte dilatacije.', items: [{ name: 'Zaključne letve', qty: `${Math.ceil(perim / 3000)} kos` }], tools: ['vijačnik'], time: 60 }] : []),
    { genKey, n: fascia ? 6 : 5, title: 'Odvodnjavanje in kontrola', desc: `Preverite nagib ${slopePct ?? '1–2'} %, prehodnost (stopnice), odmike in vse pritrditve.`, items: [], tools: ['libela'], time: 25 },
  ];

  return {
    genKey, kind: 'deck', name: o.name || 'Terasa',
    params: o,
    views: {
      'deck-plan': { ...plan }, 'deck-boards': { ...boardsView }, 'deck-joists': { ...joistsView }, 'deck-sect': { ...sect },
      'deck-facade': { ...dFacade }, 'deck-corner': { ...dCorner }, 'deck-edge': { ...dEdge },
      'deck-stair': { ...dStair }, 'deck-drain': { ...dDrain },
    },
    model: finalizeModel(model),
    components: compsOut,
    assembly,
    warnings,
    summary: {
      poly: poly.length, area: round(area / 1e6, 2), perim: round(perim),
      grossArea: round(grossArea / 1e6, 2), netArea: round(netArea / 1e6, 2), obstacleArea: round(obstacleArea / 1e6, 2),
      length: round(bb.maxx - bb.minx), width: round(bb.maxy - bb.miny),
      boardCount, boardPieces, joistCount, joistPieces, pedestalQty, step: round(step),
      joints: jointsReport.reduce((s, r) => s + r.joints.length, 0),
    },
    reports: {
      joints: jointsReport.slice(0, 60),
      fastening: `Deske se pritrdijo s sponkami (clip) v vsako letev + vijak 4,2×50 na vsakem stiku deske. Skupaj sponk/vijakov: ${clipQty}. Spoji desk so zamaknjeni med vrstami (stagger), reže ${gap} mm.`,
      notes: [
        `Oblika: ${poly.length === 4 ? 'pravokotna' : poly.length + '-kotna (L/U/nepravilna)'}, zunanja površina ${(area / 1e6).toFixed(2)} m²${obstacleArea > 0 ? `, od tega ${(obstacleArea / 1e6).toFixed(2)} m² odprtin (za deske ${(netArea / 1e6).toFixed(2)} m²)` : ''}.`,
        `Skupaj ${boardPieces} kosov desk, ${jointsReport.reduce((s, r) => s + r.joints.length, 0)} stikov – lokacije stikov so prikazane v pogledu »Razpored desk«.`,
        DISCLAIMER,
      ],
    },
  };
}

// ---- Vezava obrazca ----
function val(id) { const e = document.getElementById(id); return e ? e.value : null; }
const formNum = (id, fallback = 0) => strictNumber(val(id)) ?? fallback;
function chk(id) { const e = document.getElementById(id); return e ? e.checked : true; }

export function parsePolyText(text) {
  return (text || '').split(/\r?\n/).map(l => {
    const m = l.trim().split(/[,;\t\s]+/);
    if (m.length < 2) return null;
    const x = parseFloat(m[0].replace(',', '.')), y = parseFloat(m[1].replace(',', '.'));
    return isFinite(x) && isFinite(y) ? { x, y } : null;
  }).filter(Boolean);
}
export function parseObstaclesText(text) {
  return (text || '').split(/\r?\n/).map(l => {
    const m = l.trim().split(/[,;\t]+/);
    if (m.length < 4) return null;
    const [x, y, w, h] = m.map(v => parseFloat(String(v).replace(',', '.')));
    return isFinite(x) && isFinite(y) && isFinite(w) && isFinite(h) ? { x, y, w, h, label: (m[4] || '').trim() } : null;
  }).filter(Boolean);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function obstacleRowsToText(rows) {
  return rows.map(r => [r.x, r.y, r.w, r.h, (r.label || '').trim()].map(v => String(v ?? '')).join(',')).join('\n');
}
function readObstacleTableRows() {
  const tbody = document.getElementById('d-obstacles-rows');
  if (!tbody) return null;
  const rows = [];
  tbody.querySelectorAll('tr[data-obs-i]').forEach(tr => {
    const get = (f) => tr.querySelector(`[data-obs-f="${f}"]`)?.value ?? '';
    const x = parseFloat(String(get('x')).replace(',', '.'));
    const y = parseFloat(String(get('y')).replace(',', '.'));
    const w = parseFloat(String(get('w')).replace(',', '.'));
    const h = parseFloat(String(get('h')).replace(',', '.'));
    const label = String(get('label') || '').trim();
    if ([x,y,w,h].every(Number.isFinite)) rows.push({ x, y, w, h, label });
  });
  return rows;
}
function renderObstacleTable() {
  const tbody = document.getElementById('d-obstacles-rows');
  const ta = document.getElementById('d-obstacles');
  if (!tbody || !ta) return;
  const rows = parseObstaclesText(ta.value || '');
  if (!rows.length) {
    tbody.innerHTML = '<tr class="muted-row"><td colspan="6" style="padding:8px;color:var(--muted)">Ni ovir. Klikni “+ Dodaj oviro”.</td></tr>';
    return;
  }
  const mode = document.getElementById('d-shape')?.value || 'rect';
  const L = Math.max(0, parseFloat(String(document.getElementById('d-l')?.value || '').replace(',', '.')) || 0);
  const W = Math.max(0, parseFloat(String(document.getElementById('d-w')?.value || '').replace(',', '.')) || 0);
  tbody.innerHTML = rows.map((r, i) => {
    const outOfBounds = mode === 'rect' && L > 0 && W > 0 && (r.x < 0 || r.y < 0 || r.w <= 0 || r.h <= 0 || (r.x + r.w) > L + 1 || (r.y + r.h) > W + 1);
    const warn = outOfBounds ? ' title="Ovira presega meje terase (pravokotnik). Preveri X/Y/širino/višino."' : '';
    const style = outOfBounds ? ' style="background:#fff7ed"' : '';
    return `
    <tr data-obs-i="${i}"${style}${warn}>
      <td><input type="number" class="obs-inp" data-obs-f="x" value="${escapeHtml(r.x)}" step="any" style="width:78px"></td>
      <td><input type="number" class="obs-inp" data-obs-f="y" value="${escapeHtml(r.y)}" step="any" style="width:78px"></td>
      <td><input type="number" class="obs-inp" data-obs-f="w" value="${escapeHtml(r.w)}" step="any" min="1" style="width:78px"></td>
      <td><input type="number" class="obs-inp" data-obs-f="h" value="${escapeHtml(r.h)}" step="any" min="1" style="width:78px"></td>
      <td><input type="text" class="obs-inp" data-obs-f="label" value="${escapeHtml(r.label || '')}" placeholder="ovira" style="width:120px"></td>
      <td style="white-space:nowrap"><button type="button" class="btn small obs-center" data-obs-center="${i}" title="Postavi na sredino terase" aria-label="Centriraj oviro">◎</button> <button type="button" class="btn small obs-dup" data-obs-dup="${i}" title="Podvoji oviro" aria-label="Podvoji oviro">⎘</button> <button type="button" class="btn small obs-del" data-obs-del="${i}" title="Odstrani oviro" aria-label="Odstrani oviro">✕</button></td>
    </tr>`;
  }).join('');
}
function syncObstacleTableToTextarea() {
  const ta = document.getElementById('d-obstacles');
  if (!ta) return;
  const rows = readObstacleTableRows();
  if (!rows) return;
  ta.value = obstacleRowsToText(rows);
}

export function deckParamsFromForm() {
  return {
    name: val('d-name') || 'Terasa',
    mode: val('d-shape') || 'rect',
    poly: parsePolyText(val('d-poly') || ''),
    obstacles: parseObstaclesText(val('d-obstacles') || ''),
    length: formNum('d-l', 6000),
    width: formNum('d-w', 4000),
    boardDir: val('d-board-dir') || 'length',
    boardProfile: val('d-board-profile') || 'wpc-deska-21x140',
    wpcColor: val('d-color') || 'amazon-wood',
    gap: formNum('d-gap', 5),
    stock: formNum('d-stock', 5800),
    joistProfile: val('d-joist-profile') || 'wpc-letev-40x60',
    joistSpacing: formNum('d-joist-spacing', 350),
    supportSpacing: formNum('d-support-spacing', 500),
    height: formNum('d-height', 150),
    heightMax: formNum('d-hmax', formNum('d-height', 150)),
    fascia: chk('d-fascia'),
    slopePct: val('d-slope') != null && val('d-slope').trim() !== '' ? strictNumber(val('d-slope')) : null,
    slopeDir: val('d-slope-dir') || 'x+',
    wallGap: formNum('d-wallgap', 10),
  };
}

function showGen(gen, previewId, warnId, notesId) {
  const pv = document.getElementById(previewId);
  if (pv) pv.innerHTML = genPreviewSVG(gen, 'deck-plan', ['deck-boards']);
  const w = document.getElementById(warnId);
  if (w) w.innerHTML = gen.warnings.map(x => `<div class="warn-box">${x.replace(/</g, '&lt;')}</div>`).join('');
  const n = document.getElementById(notesId);
  if (n) {
    const s = gen.summary;
    n.innerHTML = `Oblika: <b>${s.poly} vogalov</b> · površina: <b>${dn(s.area, 2)} m²</b> · deske: <b>${s.boardPieces} kosov</b> (${s.boardCount} vrst) · letev: <b>${s.joistPieces}</b> · podnožij: <b>${s.pedestalQty}</b> · <b>${s.joints} stikov desk</b>${(function(){ const est = estimateGenPrice(gen); return est ? ` · <span class='live-price'>material tega modula: <b>${String(est.total).replace('.', ',')} €</b> z DDV</span>` : ''; })()}` + proofHTML('deck', s);
  }
}

function validateDeckForm() {
  const polyMode = val('d-shape') === 'poly';
  const errors = validateFields([
    ...(!polyMode ? [
      { id: 'd-l', label: 'Dolžina terase', min: 1000, max: 50000, unit: 'mm' },
      { id: 'd-w', label: 'Širina terase', min: 800, max: 50000, unit: 'mm' },
    ] : []),
    { id: 'd-gap', label: 'Reža med deskami', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'd-joist-spacing', label: 'Razmik letev', min: 150, max: 800, unit: 'mm' },
    { id: 'd-support-spacing', label: 'Razmik podpor', min: 200, max: 1500, unit: 'mm' },
    { id: 'd-height', label: 'Višina terase', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'd-hmax', label: 'Največja višina izravnave', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'd-wallgap', label: 'Dilatacija ob fasadi', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'd-stock', label: 'Dolžina palice', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'd-slope', label: 'Nagib', optional: true, unit: '%' },
  ]);
  const height = strictNumber(val('d-height'));
  const maxHeight = strictNumber(val('d-hmax'));
  if (height != null && maxHeight != null && maxHeight < height) errors.push({ id: 'd-hmax', message: 'Največja višina izravnave ne sme biti manjša od višine terase.' });

  if (polyMode) {
    const points = parsePolyText(val('d-poly') || '');
    const rows = String(val('d-poly') || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (rows.length < 3) errors.push({ id: 'd-poly', message: 'Poligonska oblika potrebuje vsaj tri oglišča.' });
    const pointErrors = validateRows('d-poly', { fields: 2, label: 'Poligon', validateRow: ([x, y]) => Math.abs(x) > 50000 || Math.abs(y) > 50000 ? 'koordinate so zunaj podprtega območja ±50000 mm.' : null });
    errors.push(...pointErrors);
    if (rows.length >= 3 && points.length === rows.length) {
      const area2 = points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p.x * q.y - q.x * p.y; }, 0);
      if (Math.abs(area2) < 1) errors.push({ id: 'd-poly', message: 'Poligon nima uporabne površine; preverite oglišča in njihov vrstni red.' });
    }
  }
  errors.push(...validateRows('d-obstacles', { fields: 4, minFields: 4, maxFields: 5, label: 'Ovira', validateRow: ([, , w, h]) => w <= 0 || h <= 0 ? 'širina in višina morata biti večji od 0 mm.' : null }));
  return errors;
}

export function initDeck() {
  let wizardOn = false;
  let wizardStep = 1;
  const WIZ_STEPS = {
    1: 'Korak 1/3: določite obliko in mere terase.',
    2: 'Korak 2/3: izberite deske, podkonstrukcijo in detajle.',
    3: 'Korak 3/3: preverite povzetek in generirajte / izvozite ponudbeni paket.',
  };

  const renderDeckWizardSummary = () => {
    const host = document.getElementById('d-wizard-summary');
    if (!host) return;
    const p = deckParamsFromForm();
    const shape = p.mode === 'poly' ? 'L/U/nepravilna (poligon)' : 'Pravokotna';
    const dir = p.boardDir === 'width' ? 'vzdolž širine' : 'vzdolž dolžine';
    const dims = p.mode === 'poly'
      ? `${(p.poly || []).length} točk`
      : `${dn(p.length, 0)} × ${dn(p.width, 0)} mm`;
    const profile = document.getElementById('d-board-profile')?.selectedOptions?.[0]?.textContent?.trim() || p.boardProfile || '—';
    const color = document.getElementById('d-color')?.selectedOptions?.[0]?.textContent?.trim() || p.color || '—';
    const joist = document.getElementById('d-joist-profile')?.selectedOptions?.[0]?.textContent?.trim() || p.joistProfile || '—';
    const items = [
      ['Oblika', shape],
      ['Mere', dims],
      ['Smer desk', dir],
      ['Deska / barva', `${profile} · ${color}`],
      ['Podkonstrukcija', `${joist} · razmik ${dn(p.joistSpacing, 0)} mm`],
      ['Višina / padec', `${dn(p.height, 0)} mm · padec ${dn(p.slopePct, 2)} %`],
    ];
    host.innerHTML = items.map(([k, v]) => `<div class="wiz-sum-item"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  };

  const syncDeckWizard = () => {
    const wizard = document.getElementById('d-wizard');
    const nav = document.getElementById('d-wizard-nav');
    const toggle = document.getElementById('d-wizard-toggle');
    const hint = document.getElementById('d-wizard-hint');
    const bar = document.getElementById('d-wizard-bar');
    const stepLabel = document.getElementById('d-wiz-step-label');
    const panels = Array.from(document.querySelectorAll('[data-dstep-panel]'));
    const steps = Array.from(document.querySelectorAll('.wiz-step[data-dstep]'));
    if (toggle) {
      toggle.textContent = wizardOn ? 'Čarovnik: vklopljen' : 'Čarovnik: izklopljen';
      toggle.setAttribute('aria-pressed', wizardOn ? 'true' : 'false');
      toggle.classList.toggle('primary', wizardOn);
    }
    wizard?.classList.toggle('dwiz-hidden', !wizardOn);
    nav?.classList.toggle('dwiz-hidden', !wizardOn);
    panels.forEach((panel) => {
      const step = Number(panel.getAttribute('data-dstep-panel'));
      panel.classList.toggle('dwiz-hidden', wizardOn && step !== wizardStep);
    });
    steps.forEach((btn) => {
      const step = Number(btn.getAttribute('data-dstep'));
      const active = step === wizardStep;
      const done = step < wizardStep;
      btn.classList.toggle('active', active);
      btn.classList.toggle('done', wizardOn && done);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (hint) hint.textContent = WIZ_STEPS[wizardStep] || WIZ_STEPS[1];
    if (bar) bar.style.width = `${Math.round((wizardStep / 3) * 100)}%`;
    if (stepLabel) stepLabel.textContent = `Korak ${wizardStep} / 3`;
    const prev = document.getElementById('d-wiz-prev');
    const next = document.getElementById('d-wiz-next');
    if (prev) prev.disabled = wizardStep <= 1;
    if (next) {
      next.disabled = wizardStep >= 3;
      next.textContent = wizardStep >= 2 ? 'Na povzetek →' : 'Naprej →';
    }
    renderDeckWizardSummary();
  };

  const setDeckWizardStep = (n) => {
    wizardStep = Math.max(1, Math.min(3, Number(n) || 1));
    syncDeckWizard();
  };

  const refresh = () => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    showGen(deckGeometry(deckParamsFromForm()), 'd-preview', 'd-warnings', 'd-notes');
    renderDeckWizardSummary();
  };
  for (const id of ['d-name', 'd-shape', 'd-poly', 'd-obstacles', 'd-l', 'd-w', 'd-board-dir', 'd-board-profile', 'd-color', 'd-gap', 'd-stock', 'd-joist-profile', 'd-joist-spacing', 'd-support-spacing', 'd-height', 'd-hmax', 'd-fascia', 'd-slope', 'd-slope-dir', 'd-wallgap']) {
    document.getElementById(id)?.addEventListener('input', refresh);
    document.getElementById(id)?.addEventListener('change', refresh);
  }
  document.getElementById('d-wizard-toggle')?.addEventListener('click', () => {
    wizardOn = !wizardOn;
    if (wizardOn) wizardStep = 1;
    syncDeckWizard();
  });
  document.querySelectorAll('.wiz-step[data-dstep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!wizardOn) wizardOn = true;
      setDeckWizardStep(btn.getAttribute('data-dstep'));
    });
  });
  document.getElementById('d-wiz-prev')?.addEventListener('click', () => setDeckWizardStep(wizardStep - 1));
  document.getElementById('d-wiz-next')?.addEventListener('click', () => setDeckWizardStep(wizardStep + 1));

  const syncDeckShapeUI = () => {
    const shape = document.getElementById('d-shape')?.value || 'rect';
    const polyWrap = document.getElementById('d-poly-wrap');
    if (polyWrap) polyWrap.style.display = shape === 'poly' ? '' : 'none';
    document.querySelectorAll('#d-shape-presets [data-d-preset]').forEach((btn) => {
      const p = btn.dataset.dPreset;
      const active = (p === 'rect' && shape === 'rect') || (p !== 'rect' && shape === 'poly' && (document.getElementById('d-poly')?.dataset.preset || '') === p);
      btn.classList.toggle('active', active);
    });
  };

  const applyDeckShapePreset = (preset) => {
    const lRaw = parseFloat(String(document.getElementById('d-l')?.value || '').replace(',', '.'));
    const wRaw = parseFloat(String(document.getElementById('d-w')?.value || '').replace(',', '.'));
    const L = (Number.isFinite(lRaw) && lRaw > 0) ? lRaw : 6000;
    const W = (Number.isFinite(wRaw) && wRaw > 0) ? wRaw : 4000;
    const shapeSel = document.getElementById('d-shape');
    const polyTa = document.getElementById('d-poly');
    const obsTa = document.getElementById('d-obstacles');
    const r = (n) => Math.max(100, Math.round(n / 10) * 10);
    if (preset === 'rect') {
      if (shapeSel) shapeSel.value = 'rect';
      if (polyTa) polyTa.dataset.preset = '';
    } else if (preset === 'L') {
      if (shapeSel) shapeSel.value = 'poly';
      const La = r(L * 0.55);
      const Wb = r(W * 0.45);
      if (polyTa) {
        polyTa.value = `0,0\n${r(L)},0\n${r(L)},${Wb}\n${La},${Wb}\n${La},${r(W)}\n0,${r(W)}`;
        polyTa.dataset.preset = 'L';
      }
    } else if (preset === 'T') {
      if (shapeSel) shapeSel.value = 'poly';
      const L1 = r(L * 0.30);
      const L2 = r(L * 0.70);
      const W1 = r(W * 0.45);
      if (polyTa) {
        // T: široka spodnja ploskev + sredinski "steblo" navzgor
        polyTa.value = `0,${W1}\n${L1},${W1}\n${L1},0\n${L2},0\n${L2},${W1}\n${r(L)},${W1}\n${r(L)},${r(W)}\n0,${r(W)}`;
        polyTa.dataset.preset = 'T';
      }
    } else if (preset === 'U') {
      if (shapeSel) shapeSel.value = 'poly';
      const L1 = r(L * 0.33);
      const L2 = r(L * 0.67);
      const W1 = r(W * 0.45);
      if (polyTa) {
        polyTa.value = `0,0\n${r(L)},0\n${r(L)},${r(W)}\n${L2},${r(W)}\n${L2},${W1}\n${L1},${W1}\n${L1},${r(W)}\n0,${r(W)}`;
        polyTa.dataset.preset = 'U';
      }
    } else if (preset === 'O') {
      if (shapeSel) shapeSel.value = 'poly';
      // O (dvorišče): zunanji pravokotnik + pravokotna ovira v sredini
      if (polyTa) {
        polyTa.value = `0,0\n${r(L)},0\n${r(L)},${r(W)}\n0,${r(W)}`;
        polyTa.dataset.preset = 'O';
      }
      const ox = r(L * 0.25);
      const oy = r(W * 0.25);
      const ow = r(L * 0.50);
      const oh = r(W * 0.50);
      if (obsTa) {
        obsTa.value = `${ox},${oy},${ow},${oh},dvorišče`;
        obsTa.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } else if (preset === 'circle') {
      if (shapeSel) shapeSel.value = 'poly';
      // Krog aproksimiran s 24 točkami (znotraj L x W bounding boxa)
      const cx = L / 2;
      const cy = W / 2;
      const rx = L / 2;
      const ry = W / 2;
      const n = 24;
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n - Math.PI / 2;
        pts.push(`${r(cx + rx * Math.cos(a))},${r(cy + ry * Math.sin(a))}`);
      }
      if (polyTa) {
        polyTa.value = pts.join('\n');
        polyTa.dataset.preset = 'circle';
      }
    }
    // O-preset nastavi dvorišče; pri drugih presetih počisti samo samodejno "dvorišče" oviro
    if (preset !== 'O' && obsTa && /^\s*-?\d[\d.,\s-]*dvorišče\s*$/i.test(obsTa.value || '')) {
      obsTa.value = '';
      obsTa.dispatchEvent(new Event('input', { bubbles: true }));
    }
    syncDeckShapeUI();
    refresh();
  };

  document.querySelectorAll('#d-shape-presets [data-d-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyDeckShapePreset(btn.dataset.dPreset));
  });
  document.getElementById('d-shape')?.addEventListener('change', () => {
    const polyTa = document.getElementById('d-poly');
    if (polyTa) polyTa.dataset.preset = '';
    syncDeckShapeUI();
  });
  // če uporabnik ročno ureja poligon, ne ohranjamo aktivnega L/U preseta
  document.getElementById('d-poly')?.addEventListener('input', () => {
    const polyTa = document.getElementById('d-poly');
    if (polyTa) polyTa.dataset.preset = '';
    syncDeckShapeUI();
  });

  let suppressObstacleTableRender = false;
  const refreshObstacleTable = () => { if (!suppressObstacleTableRender) renderObstacleTable(); };

  const obsTa = document.getElementById('d-obstacles');
  // Programski input (dodaj/počisti/prefill) osveži tabelo takoj; ročni vnos v textarea osveži na change (blur), da ne skače med tipkanjem.
  obsTa?.addEventListener('input', (e) => { if (!e.isTrusted) refreshObstacleTable(); });
  obsTa?.addEventListener('change', refreshObstacleTable);

  document.getElementById('d-obstacles-rows')?.addEventListener('input', () => {
    suppressObstacleTableRender = true;
    try { syncObstacleTableToTextarea(); obsTa?.dispatchEvent(new Event('input', { bubbles: true })); } finally { suppressObstacleTableRender = false; }
  });
  document.getElementById('d-obstacles-rows')?.addEventListener('change', () => {
    suppressObstacleTableRender = true;
    try { syncObstacleTableToTextarea(); obsTa?.dispatchEvent(new Event('input', { bubbles: true })); } finally { suppressObstacleTableRender = false; }
    renderObstacleTable();
  });
  document.getElementById('d-obstacles-rows')?.addEventListener('click', (e) => {
    const delBtn = e.target?.closest?.('[data-obs-del]');
    const dupBtn = e.target?.closest?.('[data-obs-dup]');
    const centerBtn = e.target?.closest?.('[data-obs-center]');
    if (!delBtn && !dupBtn && !centerBtn) return;
    const rows = parseObstaclesText(obsTa?.value || '');
    if (delBtn) {
      const idx = Number(delBtn.getAttribute('data-obs-del'));
      if (idx < 0 || idx >= rows.length) return;
      rows.splice(idx, 1);
    } else if (dupBtn) {
      const idx = Number(dupBtn.getAttribute('data-obs-dup'));
      if (idx < 0 || idx >= rows.length) return;
      const copy = { ...rows[idx] };
      const n = Math.max(50, Math.round((+copy.w || 300) * 0.1));
      copy.x = Math.round((+copy.x || 0) + n);
      copy.y = Math.round((+copy.y || 0) + n);
      copy.label = copy.label ? `${copy.label} (kopija)` : `ovira ${rows.length + 1}`;
      rows.splice(idx + 1, 0, copy);
    } else if (centerBtn) {
      const idx = Number(centerBtn.getAttribute('data-obs-center'));
      if (idx < 0 || idx >= rows.length) return;
      const L = Math.max(1000, parseFloat(String(document.getElementById('d-l')?.value || '').replace(',', '.')) || 6000);
      const W = Math.max(1000, parseFloat(String(document.getElementById('d-w')?.value || '').replace(',', '.')) || 4000);
      const r = rows[idx];
      r.x = Math.round(Math.max(0, (L - (+r.w || 0)) / 2));
      r.y = Math.round(Math.max(0, (W - (+r.h || 0)) / 2));
    }
    if (obsTa) {
      obsTa.value = obstacleRowsToText(rows);
      obsTa.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });

  document.getElementById('d-obstacle-add')?.addEventListener('click', () => {
    const ta = document.getElementById('d-obstacles');
    if (!ta) return;
    const L = Math.max(1000, parseFloat(String(document.getElementById('d-l')?.value || '').replace(',', '.')) || 6000);
    const W = Math.max(1000, parseFloat(String(document.getElementById('d-w')?.value || '').replace(',', '.')) || 4000);
    const existing = (ta.value || '').trim().split(/\r?\n/).filter(Boolean).length;
    const ox = Math.round(Math.min(L - 400, L * 0.15 + existing * Math.max(120, L * 0.08)));
    const oy = Math.round(Math.min(W - 400, W * 0.15 + existing * Math.max(120, W * 0.08)));
    const ow = Math.round(Math.max(300, Math.min(L * 0.25, L - ox - 100)));
    const oh = Math.round(Math.max(300, Math.min(W * 0.25, W - oy - 100)));
    const line = `${ox},${oy},${ow},${oh},ovira ${existing + 1}`;
    ta.value = (ta.value || '').trim() ? (ta.value.replace(/\s*$/, '') + '\n' + line) : line;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // ZAKLEP POVRŠINE (P1-1): uporabnik poda želeno površino, reševalnik
  // omejitev izračuna dolžino pri podani širini. Brez tega bi moral
  // dolžino ugibati; reševalnik jo reši iz omejitve L × W = A.
  document.getElementById('d-area-apply')?.addEventListener('click', () => {
    const note = document.getElementById('d-area-note');
    const rawArea = String(document.getElementById('d-area-lock')?.value || '').replace(',', '.').trim();
    const rawW = String(document.getElementById('d-w')?.value || '').replace(',', '.').trim();
    const area = parseFloat(rawArea);
    const width = parseFloat(rawW);
    const setNote = (txt, cls) => {
      if (!note) return;
      note.textContent = txt;
      note.style.color = cls === 'err' ? 'var(--danger, #b91c1c)' : cls === 'ok' ? 'var(--ok, #15803d)' : '';
    };
    if (!isFinite(area) || area <= 0) { setNote('Vnesite želeno površino v m² (npr. 20).', 'err'); return; }
    if (!isFinite(width) || width <= 0) { setNote('Najprej vnesite širino terase v mm.', 'err'); return; }
    if (val('d-shape') === 'poly') {
      setNote('Zaklep površine deluje pri pravokotni obliki. Pri poligonu površino določajo vogalne točke.', 'err');
      return;
    }
    const L = solveRectLength(width, area);
    if (!L) { setNote('Izračun ni uspel – preverite vnose.', 'err'); return; }
    const elL = document.getElementById('d-l');
    if (elL) {
      elL.value = String(L);
      elL.dispatchEvent(new Event('input', { bubbles: true }));
      elL.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const dejanska = (L * width) / 1e6;
    const odstop = Math.abs(dejanska - area);
    setNote(`Dolžina ${L} mm pri širini ${Math.round(width)} mm → ${dejanska.toFixed(2)} m²` +
      (odstop > 0.005 ? ` (zaokroženo z ${odstop.toFixed(3)} m² razlike)` : ''), 'ok');
  });

  document.getElementById('d-obstacle-clear')?.addEventListener('click', () => {
    const ta = document.getElementById('d-obstacles');
    if (!ta) return;
    ta.value = '';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });

  renderObstacleTable();
  ['d-l','d-w','d-shape'].forEach(id => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => { if (!document.activeElement?.closest?.('#d-obstacles-rows')) renderObstacleTable(); });
    el?.addEventListener('change', () => { if (!document.activeElement?.closest?.('#d-obstacles-rows')) renderObstacleTable(); });
  });

  const generateDeckNow = ({ printAfter = false, preserveView = false, preserveSelection = false, silent = false } = {}) => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    const errors = validateDeckForm();
    presentValidationErrors('d-warnings', errors);
    if (errors.length) {
      if (wizardOn) {
        const step1Ids = new Set(['d-name', 'd-l', 'd-l-src', 'd-w', 'd-w-src', 'd-shape', 'd-poly', 'd-obstacles']);
        const firstId = errors[0]?.id;
        if (firstId) setDeckWizardStep(step1Ids.has(firstId) ? 1 : 2);
        // po preklopu koraka znova pokaži napake na vidnem polju
        setTimeout(() => {
          clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
          presentValidationErrors('d-warnings', errors);
        }, 0);
      }
      return false;
    }
    // ohrani pogled/izbor pri auto-recalc (2D drag ovire)
    let savedCam = null;
    let selectedObstacleIdx = null;
    if (preserveView) savedCam = { cx: cam.cx, cy: cam.cy, scale: cam.scale };
    if (preserveSelection) {
      try {
        const sel = getSelection();
        const v = activeView();
        for (const id of sel) {
          const ent = (v.entities || []).find(e => e.id === id);
          if ((ent?.meta?.role === 'obstacle' || ent?.meta?.role === 'deck-obstacle') && Number.isFinite(ent.meta.obstacleIndex)) {
            selectedObstacleIdx = ent.meta.obstacleIndex;
            break;
          }
        }
      } catch (e) { /* tiho */ }
    }
    const p = deckParamsFromForm();
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const gen = deckGeometry(p);
    setTimeout(() => window.setCalcStatus && window.setCalcStatus((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, (gen.model || []).length), 0);
    gen.params = p;
    applyGenerated(gen);
    if (preserveView && savedCam) {
      cam.cx = savedCam.cx; cam.cy = savedCam.cy; cam.scale = savedCam.scale;
      requestRender();
    } else {
      try { window.dispatchEvent(new CustomEvent('roksal-fit', { detail: { view: 'deck-plan' } })); } catch (e) { /* tiho */ }
    }
    if (preserveSelection && selectedObstacleIdx != null) {
      try {
        const v = activeView();
        const ent = (v.entities || []).find(e => (e?.meta?.role === 'obstacle' || e?.meta?.role === 'deck-obstacle') && e.meta.obstacleIndex === selectedObstacleIdx);
        if (ent) setSelection([ent.id]);
      } catch (e) { /* tiho */ }
    }
    const t = document.getElementById('toast');
    if (t && !silent) {
      t.textContent = printAfter
        ? 'Terasa generirana – pripravljam ponudbeni paket (PDF)...'
        : `Terasa generirana: ${gen.summary.boardPieces} kosov desk, ${gen.summary.joints} stikov, ${gen.summary.pedestalQty} podnožij`;
      const ub = document.createElement('button');
      ub.textContent = 'Razveljavi';
      ub.addEventListener('click', () => { undo(); t.classList.remove('show'); });
      t.appendChild(ub);
      t.classList.add('show');
      setTimeout(() => t.classList.remove('show'), 6000);
    }
    if (printAfter) {
      try { window.dispatchEvent(new Event('roksal-doc-refresh')); } catch (e) { /* tiho */ }
      setTimeout(() => {
        // ponudbeni paket: prednost ima ponudba za stranko (glava + povzetek + BOM + cene)
        const offerBtn = document.getElementById('ex-share-print');
        if (offerBtn) { offerBtn.click(); return; }
        try { document.getElementById('sheet-rebuild')?.click(); } catch (e) { /* tiho */ }
        const printBtn = document.getElementById('btn-print') || document.getElementById('sheet-print') || document.getElementById('doc-print');
        if (printBtn) printBtn.click();
        else window.print();
      }, 350);
    }
    const genBtn = document.getElementById('d-generate');
    if (genBtn) { genBtn.classList.remove('needs-regenerate'); delete genBtn.dataset.dirty2d; genBtn.style.boxShadow = ''; }
    return true;
  };
  document.getElementById('d-generate')?.addEventListener('click', (event) => {
    const ok = generateDeckNow();
    if (!ok) { event.preventDefault(); event.stopImmediatePropagation(); }
  });
  bus.on('deck-regenerate', (opts = {}) => { generateDeckNow({ preserveView: true, preserveSelection: true, silent: true, ...(opts || {}) }); });
  document.getElementById('d-quote-pack')?.addEventListener('click', () => generateDeckNow({ printAfter: true }));
  document.getElementById('d-copy-summary')?.addEventListener('click', async () => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    const errors = validateDeckForm();
    presentValidationErrors('d-warnings', errors);
    if (errors.length) {
      if (wizardOn) {
        const step1Ids = new Set(['d-name', 'd-l', 'd-l-src', 'd-w', 'd-w-src', 'd-shape', 'd-poly', 'd-obstacles']);
        const firstId = errors[0]?.id;
        if (firstId) setDeckWizardStep(step1Ids.has(firstId) ? 1 : 2);
      }
      const t = document.getElementById('toast');
      if (t) { t.textContent = `Povzetek ni na voljo – ${errors[0].message || 'preveri vnos.'}`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4500); }
      return;
    }
    const p = deckParamsFromForm();
    const gen = deckGeometry(p);
    const s = gen.summary || {};
    const dims = p.mode === 'poly' ? `poligon (${(p.poly || []).length} točk)` : `${dn(p.length, 0)} × ${dn(p.width, 0)} mm`;
    const dir = p.boardDir === 'width' ? 'vzdolž širine' : 'vzdolž dolžine';
    const profile = document.getElementById('d-board-profile')?.selectedOptions?.[0]?.textContent?.trim() || p.boardProfile || '';
    const color = document.getElementById('d-color')?.selectedOptions?.[0]?.textContent?.trim() || p.color || '';
    const price = (typeof estimateGenPrice === 'function') ? estimateGenPrice({ ...gen, params: p }) : null;
    const priceTxt = price && price.total ? `\nOcena materiala: ${String(price.total).replace('.', ',')} € z DDV` : '';
    const obsTxt = (p.obstacles || []).length ? `, ovire: ${(p.obstacles || []).length}` : '';
    const lines = [
      `Povzetek ponudbe – WPC terasa`,
      `Projekt: ${p.name || 'Terasa'}`,
      `Mere: ${dims}, smer desk: ${dir}${obsTxt}`,
      `Deska: ${profile}, barva: ${color}`,
      `Površina: ${dn(s.areaM2 ?? s.area ?? 0, 2)} m², deske: ${s.boardPieces || 0} kosov, stiki: ${s.joints || 0}`,
      `Podkonstrukcija: letve ${s.joistPieces || 0}, podnožja: ${s.pedestalQty || 0}, višina: ${dn(p.height || 0)} mm${priceTxt}`,
      `Opomba: informativni izračun; končno ponudbo potrdi Roksal.`,
    ];
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Povzetek ponudbe kopiran (pripravljeno za WhatsApp/e-mail).'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (_) { /* tiho */ }
      document.body.removeChild(ta);
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Povzetek ponudbe kopiran.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    }
  });
  syncDeckShapeUI();
  syncDeckWizard();
  refresh();
}

// ---- Demo projekt (ograja + terasa + stopnice + fasada) ----
// En objekt parametrov služi generatorju IN gen.params (brez dvojnikov → brez izgubljenih ključev).
export function buildDemo() {
  const fp = {
    name: 'WPC ograja – dvorišče', segments: [{ length: 8400, angle: 90, slope: 0 }, { length: 5200, angle: 0, slope: 1.5 }],
    height: 1800, postProfile: 'jeklo-60x60', postSpacingMax: 2100,
    boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'horizontal',
    handrail: true, handrailHeight: 900, handrailPos: 'zgoraj', carriers: true, carrierCount: 2,
    mount: 'ground', substrate: 'beton', gates: [{ segment: 0, pos: 5600, width: 1000 }],
    finishProfiles: true, cornerElements: true,
  };
  const fence = wpcFenceGeometry(fp); fence.params = fp; applyGenerated(fence);

  const dp = {
    name: 'Terasa – južna stran', mode: 'rect', length: 6000, width: 4000, boardDir: 'length',
    boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800, joistProfile: 'wpc-letev-40x60',
    joistSpacing: 350, supportSpacing: 500, height: 150, fascia: true, slopePct: 1.5, slopeDir: 'x+',
    wallGap: 10, obstacles: [{ x: 4200, y: 2600, w: 1200, h: 1000, label: 'drevo' }],
  };
  const deck = deckGeometry(dp); deck.params = dp; applyGenerated(deck);

  const sp = {
    name: 'Stopnice – terasa', totalHeight: 450, availableLength: 0, width: 1200,
    turn: 'straight', landing: false, slope: 0, openingL: 0, floorThickness: 200,
    wallOffset: 0, startX: 0, startY: 0, handrail: true, handrailSides: 1,
    treadMode: 'boards', boardProfile: 'wpc-deska-21x140', gap: 5, overhang: 30,
  };
  const stairs = stairsGeometry(sp); stairs.params = sp; applyGenerated(stairs);

  const fap = {
    name: 'Fasada – južna stran', length: 8000, height: 6000, boardDir: 'horizontal',
    boardProfile: 'wpc-deska-21x140', gap: 5, battenSpacing: 500, counter: true,
    counterSpacing: 600, vent: 30, substrate: 'beton', anchorSpacing: 500, zoneWidth: 4500,
    openings: [
      { x: 1200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' },
      { x: 5200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' },
      { x: 3400, y: 0, w: 1000, h: 2100, type: 'vrata', label: 'vrata' },
    ],
    obstacles: [{ x: 200, y: 0, w: 150, h: 6000, label: 'žleb' }],
    corner: true, cornerReturn: 300, starter: true, finish: true, mesh: true,
  };
  const facade = facadeGeometry(fap); facade.params = fap; applyGenerated(facade);

  return { fence, deck, stairs, facade };
}
