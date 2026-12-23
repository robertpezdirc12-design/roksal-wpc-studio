// Modul za fasade: več delovnih površin, odprtine (okna/vrata), ovire (žlebovi, cevi),
// prezračevani sistem WPC obloge z JASNIM razlikovanjem štirih slojev:
//   1 nosilna podlaga · 2 sidranje · 3 podkonstrukcija · 4 WPC obloga.
import { round, clamp, bbox, uid } from './geometry.js';
import { state, profileById, undo, applyGenerated, commit } from './state.js';
import { genPreviewSVG } from './draw.js';
import { checkFacade, FACADE_NORMS, DISCLAIMER, proofHTML } from './norms.js';
import { elBox, finalizeModel } from './model3d.js';
import { estimateGenPrice } from './output.js';
import { symbolEntities } from './symbols.js';
import { validateFields, validateRows, presentValidationErrors, clearValidationMarks, strictNumber } from './generator-validation.js';

let idc = 0;
const nid = (p) => `${p}-${Date.now().toString(36)}-${(idc++).toString(36)}`;
const P = (x, y) => ({ p: { x, y } });
const dn = (v, d = 0) => String(d ? Number(v).toFixed(d) : Math.round(v)).replace('.', ',');
const num = (v, dd) => (v != null && v !== '' && isFinite(+v) ? +v : dd);
function L(a, b, layer, compId, role, genKey, extra = {}) {
  return Object.assign({ id: nid('e'), type: 'line', layer, pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], componentId: compId || null, meta: { genKey, role, confidence: 'measured' } }, extra);
}
function R(x1, y1, x2, y2, layer, compId, role, genKey, extra = {}) {
  return Object.assign({ id: nid('e'), type: 'rect', layer, pts: [{ x: Math.min(x1, x2), y: Math.min(y1, y2) }, { x: Math.max(x1, x2), y: Math.max(y1, y2) }], componentId: compId || null, meta: { genKey, role, confidence: 'measured' } }, extra);
}
function dim(type, refs, opts = {}) {
  return Object.assign({ id: nid('d'), type, refs, layer: 'l-kote', off: 400, side: 1 }, opts);
}
function T(p, text, height = 130, layer = 'l-oznake', genKey = 'facade') {
  return { id: nid('e'), type: 'text', layer, pts: [{ x: p.x, y: p.y }], text, height, meta: { genKey, role: 'label' } };
}
function Dot(p, r, layer, compId, role, genKey) {
  return { id: nid('e'), type: 'circle', layer, pts: [{ x: p.x, y: p.y }], r, componentId: compId || null, meta: { genKey, role, confidence: 'measured' } };
}

// ---- scanline pomočniki (even-odd) ----
function intervalsX(x1, x2, y, boxes, bands) {
  let iv = [[x1, x2]];
  const spans = [];
  for (const b of boxes) if (y > b.y + 2 && y < b.y + b.h - 2) spans.push([b.x, b.x + b.w]);
  for (const bd of bands) spans.push(bd);
  for (const [s1, s2] of spans) {
    const next = [];
    for (const [a, b] of iv) {
      if (s2 <= a || s1 >= b) { next.push([a, b]); continue; }
      if (a < s1) next.push([a, s1]);
      if (b > s2) next.push([s2, b]);
    }
    iv = next;
  }
  return iv.filter(([a, b]) => b - a > 30);
}
function intervalsY(y1, y2, x, boxes, bands) {
  let iv = [[y1, y2]];
  const spans = [];
  for (const b of boxes) if (x > b.x + 2 && x < b.x + b.w - 2) spans.push([b.y, b.y + b.h]);
  for (const bd of bands) spans.push(bd);
  for (const [s1, s2] of spans) {
    const next = [];
    for (const [a, b] of iv) {
      if (s2 <= a || s1 >= b) { next.push([a, b]); continue; }
      if (a < s1) next.push([a, s1]);
      if (b > s2) next.push([s2, b]);
    }
    iv = next;
  }
  return iv.filter(([a, b]) => b - a > 30);
}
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

export function parseBoxesText(text, withType = false) {
  return (text || '').split(/\r?\n/).map(l => {
    const m = l.trim().split(/[,;\t]+/);
    if (m.length < 4) return null;
    const [x, y, w, h] = m.map(v => parseFloat(String(v).replace(',', '.')));
    if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return null;
    return { x, y, w, h, label: (m[4] || '').trim(), type: withType ? ((m[5] || m[4] || 'okno').trim().toLowerCase().startsWith('vr') ? 'vrata' : 'okno') : undefined };
  }).filter(Boolean);
}

// ================= FASADA =================
export function facadeGeometry(o) {
  const genKey = 'facade';
  // varnostne meje: dolžina/višina in število odprtin sta omejena (zanka con/desk)
  const Ltot = clamp(num(o.length, 8000), 1000, 100000);
  const H = clamp(num(o.height, 6000), 1000, 15000);
  const boardDir = o.boardDir === 'vertical' ? 'vertical' : 'horizontal';
  const boardProfObj = profileById(o.boardProfile) || {};
  const boardW = boardProfObj.boardWidth || (o.boardProfile === 'wpc-deska-21x146' ? 146 : 140);
  const wpcColor = o.wpcColor || 'amazon-wood';
  const gap = num(o.gap, 5);
  const stock = num(o.stock, boardProfObj.stock || 5800);
  const battenSpacing = clamp(num(o.battenSpacing, 500), 150, 1500);
  const counter = o.counter !== false;
  const counterSpacing = clamp(num(o.counterSpacing, 600), 200, 1500);
  const vent = num(o.vent, 30);
  const substrate = o.substrate || 'beton';
  const anchorSpacing = clamp(num(o.anchorSpacing, 500), 150, 1500);
  const zoneWidth = clamp(num(o.zoneWidth, 5000), 1000, 30000);
  const corner = !!o.corner;
  const cornerReturn = num(o.cornerReturn, 300);
  const starter = o.starter !== false;
  const finish = o.finish !== false;
  const mesh = o.mesh !== false;
  const openings = (o.openings || []).filter(b => isFinite(+b.x) && +b.w > 50).slice(0, 100);
  const obstacles = (o.obstacles || []).filter(b => isFinite(+b.x) && +b.w > 10).slice(0, 50);

  // delovne površine (cone) z dilatacijskimi stiki
  const zoneGap = FACADE_NORMS.zoneGap;
  const boundaries = [];
  for (let x = zoneWidth; x < Ltot - 400; x += zoneWidth) boundaries.push(x);
  const zoneBands = boundaries.map(x => [x - zoneGap / 2, x + zoneGap / 2]);
  const zones = [];
  let zx = 0;
  for (const b of boundaries) { zones.push([zx, b]); zx = b; }
  zones.push([zx, Ltot]);

  // ---- normativna preverjanja ----
  const warnings = checkFacade({
    battenSpacing, anchorSpacing, gap, vent, zoneWidth, substrate,
    openings: openings.length, height: H,
  });
  if (!counter) warnings.push('Brez prečnih letev (distančnikov) ni prezračevalnega prostora – pri WPC fasadah je prezračevanje obvezno.');
  if (o.boardProfile === 'wc-romb-67x26') {
    warnings.push('WoodCore ROMB fasada: skupna debelina sistema nad izolacijo = 71 mm → izolacijo na predelu WPC fasade stanjšajte za ≥ 75 mm (črna podlaga + alu obroba oken 2 mm; macesnovi morali 40×60 @ 700–800 mm; predvrtanje WPC Ø 4,2–4,5 mm za vijak 3,9 mm).');
  } else if (o.boardProfile === 'wc-polna-100') {
    warnings.push('WoodCore POLNA-100 fasada / napušč: izolacijo stanjšajte za ≥ 60 mm (macesen 40×70 + prečna letev 20×70 @ ≤ 500 mm, vidni RF vijaki, obvezno predvrtanje WPC Ø 4,2–4,5 mm).');
  } else if (o.boardProfile === 'wc-kubo-80x42') {
    warnings.push('WoodCore KUBO 80×42 fasada: montaža z notranjo ALU cevjo (20×60×2 / 25×25×2 / 20×20×2 mm) na črne vodoravne ALU nosilce 20×60×2 mm; odtenka Amazon Wood in Rustic Walnut sta dobavljiva v dolžini 5000 mm.');
  }
  if (obstacles.length) warnings.push(`Upoštevajte ${obstacles.length} ovir (žlebovi, cevi …): oblogo okoli njih prilagodite z odmikom ${FACADE_NORMS.openingGap} mm.`);
  if (corner) warnings.push('Vogalni ovitek: preverite dilatacije na vogalu in uporabite vogalni profil.');
  warnings.push('Podlaga mora biti ravna in nosilna; izravnava se izvede s podkonstrukcijo (nastavitev letev).');

  // ---- komponente (s slojem sistema) ----
  const mk = (key, profId, name, mode, group, extra = {}) => ({
    id: nid('c'), name, profileId: profId, profileName: (profileById(profId) || {}).name || name,
    spec: extra.spec || '', mode: extra.mode || mode, unit: extra.unit || ((extra.mode || mode) === 'm' ? 'm' : 'kos'),
    stockLen: extra.stockLen || (profileById(profId) || {}).stock || 5800,
    note: extra.note || '', group, genKey, gen: 'facade',
    ...(extra.qty != null ? { qty: extra.qty } : {}),
    ...(extra.formula ? { formula: extra.formula } : {}),
  });
  const areaM2 = round(Ltot * H / 1e6, 2);
  const substrateComp = mk('substrate', null, `Nosilna podlaga (${substrate === 'beton' ? 'beton' : substrate === 'opeka' ? 'opeka/zid' : substrate === 'les' ? 'lesena konstrukcija' : 'panel/sandwich'})`, 'fixed', 'podlaga', { qty: areaM2, unit: 'm²', spec: `${round(Ltot)}×${round(H)} mm`, note: 'obstoječe stanje – podatkovna količina' });
  const anchorProf = substrate === 'les' ? 'vijak-les-6x80' : substrate === 'panel' ? 'sidro-panel' : 'zlepek-8x80';
  const anchorComp = mk('anchor', anchorProf, substrate === 'les' ? 'Lesni vijaki 6×80 (sidranje)' : substrate === 'panel' ? 'Sidra za votle podlage' : 'Zidni vložki + vijaki 8×80', 'fixed', 'sidranje', { qty: 0, note: `podlaga: ${substrate}` });
  const counterComp = counter ? mk('counter', o.counterProfile || 'jeklo-40x40', 'Prečne letve – distančniki', 'kos', 'podkonstrukcija', { spec: `40×40×${vent}` }) : null;
  const battenComp = mk('batten', o.battenProfile || 'wpc-letev-40x60', 'Nosilne letve', 'kos', 'podkonstrukcija', { spec: '40×60' });
  const boardComp = mk('board', o.boardProfile || 'wpc-deska-21x140', 'WPC deske fasade', 'kos', 'obloga', { spec: `21×${boardW}` });
  const starterComp = starter ? mk('starter', 'zacetni-profil', 'Začetni profil', 'm', 'profili', { stockLen: 3000 }) : null;
  const finishComp = finish ? mk('finish', 'zacetni-profil', 'Zaključni profil', 'm', 'profili', { stockLen: 3000 }) : null;
  const cornerComp = corner ? mk('corner', 'vogalni-profil', 'Vogalni profil', 'm', 'profili', { stockLen: 3000 }) : null;
  const flashComp = openings.length ? mk('flash', 'obroba-okno', 'Kaplje / obrobe odprtin', 'm', 'profili', { stockLen: 3000 }) : null;
  const meshComp = mesh ? mk('mesh', 'mrezica', 'Mrežica proti žuželkam', 'm', 'profili', { stockLen: 10000 }) : null;
  const screwComp = mk('screw', 'vijak-4.2x50', 'Vijaki za WPC oblogo', 'fixed', 'pritrditev', { formula: { compId: boardComp.id, factor: 2 } });
  const clipComp = mk('clip', 'klipsa', 'Montažne sponke', 'fixed', 'pritrditev', { formula: { compId: boardComp.id, factor: 2 } });
  const battenScrewComp = mk('bscrew', 'vijak-5x60', 'Vijaki podkonstrukcije', 'fixed', 'pritrditev', { qty: 0 });

  // ---- pogledi ----
  const elev = { name: 'Čelni pogled fasade', entities: [], dims: [] };
  const boards = { name: 'Razpored desk', entities: [], dims: [] };
  const sub = { name: 'Razpored podkonstrukcije', entities: [], dims: [] };
  const sectH = { name: 'Horizontalni prerez', entities: [], dims: [] };
  const sectV = { name: 'Vertikalni prerez', entities: [], dims: [] };
  const dCorner = { name: 'Detajl vogala', entities: [], dims: [] };
  const dWindow = { name: 'Detajl okna', entities: [], dims: [] };
  const dDoor = { name: 'Detajl vrat', entities: [], dims: [] };
  const dTerm = { name: 'Detajl zaključkov (spodaj/zgoraj)', entities: [], dims: [] };
  const dFix = { name: 'Detajl pritrdilnega sistema', entities: [], dims: [] };

  const allBoxes = [...openings, ...obstacles];
  const jointsReport = [];
  let boardPieces = 0, battenPieces = 0, counterPieces = 0, anchorQty = 0;
  const model = []; // 3D model – isti podatki kot risbe
  model.push(elBox({
    genKey, compId: substrateComp.id, name: `Nosilna podlaga (${substrate})`, profileId: null,
    profile: 'obstoječi zid', L: Ltot, W: 200, H: H,
    pos: { x: Ltot / 2, y: -100, z: H / 2 }, material: substrate === 'les' ? 'les' : 'podlaga',
    fixing: 'obstoječe stanje', role: 'substrate',
  }));

  // ---- 1) čelni pogled ----
  elev.entities.push(R(0, 0, Ltot, H, 'l-objekt', null, 'outline', genKey));
  for (let i = 1; i < zones.length; i++) {
    const x = boundaries[i - 1];
    elev.entities.push(L({ x, y: -250 }, { x, y: H + 250 }, 'l-izrezi', null, 'zone', genKey, { dash: true }));
    elev.entities.push(T({ x: x + 80, y: H + 300 }, `dilatacija ${zoneGap} mm`, 110));
    elev.entities.push(T({ x: (zones[i - 1][0] + zones[i - 1][1]) / 2 - 300, y: H - 500 }, `D${i}`, 240));
  }
  elev.entities.push(T({ x: zones[zones.length - 1][0] + 300, y: H - 500 }, `D${zones.length}`, 240));
  let wi = 0, oi = 0;
  for (const b of openings) {
    wi++;
    elev.entities.push(R(b.x, b.y, b.x + b.w, b.y + b.h, 'l-izrezi', null, 'opening', genKey, { fill: 'rgba(147,51,234,0.08)' }));
    elev.entities.push(T({ x: b.x + 60, y: b.y + b.h + 120 }, `${(b.type === 'vrata' || (b.label || '').toLowerCase().startsWith('vr')) ? 'VRATA' : 'OKNO'} ${wi}${b.label ? ' – ' + b.label : ''}`, 130));
    elev.entities.push(L({ x: b.x + 55, y: b.y + b.h + 95 }, { x: b.x + b.w / 2, y: b.y + b.h }, 'l-oznake', null, 'leader', genKey));
    elev.dims.push(dim('h', [P(b.x, b.y - 350), P(b.x + b.w, b.y - 350)], { off: 0, side: -1, genKey, text: String(Math.round(b.w)) }));
  }
  for (const b of obstacles) {
    oi++;
    elev.entities.push(R(b.x, b.y, b.x + b.w, b.y + b.h, 'l-izrezi', null, 'obstacle', genKey, { fill: 'rgba(245,158,11,0.10)' }));
    elev.entities.push(T({ x: b.x + 60, y: b.y + b.h + 120 }, `ovira: ${b.label || 'brez imena'}`, 110));
  }
  if (corner) {
    elev.entities.push(R(Ltot, 0, Ltot + cornerReturn, H, 'l-objekt', null, 'corner-return', genKey, { fill: 'rgba(120,120,120,0.08)' }));
    elev.entities.push(T({ x: Ltot + 60, y: H + 300 }, `vogalni ovitek ${cornerReturn} mm`, 110));
  }
  if (starter) elev.entities.push(L({ x: 0, y: 0 }, { x: Ltot, y: 0 }, 'l-letve', null, 'starter', genKey, { width: 3 }));
  if (finish) elev.entities.push(L({ x: 0, y: H }, { x: Ltot, y: H }, 'l-letve', null, 'finish', genKey, { width: 3 }));
  elev.dims.push(dim('h', [P(0, -800), P(Ltot, -800)], { off: 0, side: -1, genKey, tol: true }));
  elev.dims.push(dim('v', [P(Ltot + (corner ? cornerReturn : 0) + 800, 0), P(Ltot + (corner ? cornerReturn : 0) + 800, H)], { off: 0, side: 1, genKey, tol: true }));
  elev.dims.push(dim('chain', zones.map((z) => P(z[0], H + 1400)).concat([P(Ltot, H + 1400)]), { off: 0, side: 1, genKey, showTotal: true, text: null }));
  elev.entities.push(T({ x: 0, y: -1500 }, `Delovnih površin: ${zones.length} · odprtin: ${openings.length} · ovir: ${obstacles.length} · podlaga: ${substrate}`, 150));

  // ---- 2) razpored desk ----
  const boardStep = boardW + gap;
  const rowsAcross = boardDir === 'horizontal'
    ? Math.max(1, Math.floor((H - 2 * gap) / boardStep))
    : Math.max(1, Math.floor((Ltot - 2 * gap) / boardStep));
  for (let i = 0; i < rowsAcross; i++) {
    const c = gap + (i + 0.5) * boardStep;
    let intervals = [], rowPieces = [], rowJoints = [];
    if (boardDir === 'horizontal') {
      intervals = intervalsX(0, Ltot, c, allBoxes, zoneBands);
      for (const [a, b] of intervals) {
        const { pieces, joints } = splitPieces(a, b, i, stock);
        for (const [pa, pb] of pieces) {
          boards.entities.push(L({ x: pa, y: c }, { x: pb, y: c }, 'l-deske', boardComp.id, 'board', genKey, { width: Math.min(stepW(boardStep, gap), 120) }));
          boardPieces++;
          rowPieces.push(round(pb - pa));
          model.push(elBox({
            genKey, compId: boardComp.id, name: `WPC deska (vrsta ${i + 1})`, profileId: o.boardProfile || 'wpc-deska-21x140',
            profile: `21×${boardW}×${round(pb - pa)}`, L: pb - pa, W: 21, H: boardW,
            pieceLen: pb - pa,
            pos: { x: (pa + pb) / 2, y: vent + 70.5, z: c },
            fixing: 'sponka + vijak 4,2×50 v nosilno letev', role: 'board',
          }));
        }
        for (const j of joints) {
          rowJoints.push(round(j));
          boards.entities.push(L({ x: j, y: c - boardStep / 2 + 8 }, { x: j, y: c + boardStep / 2 - 8 }, 'l-izrezi', null, 'joint', genKey, { dash: true }));
        }
      }
    } else {
      intervals = intervalsY(0, H, c, allBoxes, zoneBands);
      for (const [a, b] of intervals) {
        const { pieces, joints } = splitPieces(a, b, i, stock);
        for (const [pa, pb] of pieces) {
          boards.entities.push(L({ x: c, y: pa }, { x: c, y: pb }, 'l-deske', boardComp.id, 'board', genKey, { width: Math.min(boardStep - gap, 120) }));
          boardPieces++;
          rowPieces.push(round(pb - pa));
          model.push(elBox({
            genKey, compId: boardComp.id, name: `WPC deska (stolpec ${i + 1})`, profileId: o.boardProfile || 'wpc-deska-21x140',
            profile: `21×${boardW}×${round(pb - pa)}`, L: boardStep - gap, W: 21, H: pb - pa,
            pieceLen: pb - pa,
            pos: { x: c, y: vent + 70.5, z: (pa + pb) / 2 },
            fixing: 'sponka + vijak 4,2×50 v nosilno letev', role: 'board',
          }));
        }
        for (const j of joints) {
          rowJoints.push(round(j));
          boards.entities.push(L({ x: c - boardStep / 2 + 8, y: j }, { x: c + boardStep / 2 - 8, y: j }, 'l-izrezi', null, 'joint', genKey, { dash: true }));
        }
      }
    }
    if (rowPieces.length) jointsReport.push({ row: i + 1, pieces: rowPieces, joints: rowJoints });
  }
  boards.dims.push(dim('h', [P(0, H + 500), P(boardStep, H + 500)], { off: 0, side: 1, genKey, text: String(Math.round(boardStep)) }));
  boards.entities.push(T({ x: 0, y: -700 }, `WPC obloga: ${boardPieces} kosov, spoji zamaknjeni po delovnih površinah (D1–D${zones.length}), reže ${gap} mm`, 140));

  // ---- 3) razpored podkonstrukcije ----
  // nosilne letve (pravokotno na deske)
  const battenPos = [];
  if (boardDir === 'horizontal') {
    for (let x = battenSpacing / 2; x < Ltot; x += battenSpacing) {
      if (zoneBands.some(([a, b]) => x > a && x < b)) continue;
      battenPos.push(x);
      const iv = intervalsY(0, H, x, allBoxes, []);
      for (const [a, b] of iv) {
        sub.entities.push(L({ x, y: a }, { x, y: b }, 'l-podkon', battenComp.id, 'batten', genKey, { width: 3 }));
        battenPieces++;
        model.push(elBox({
          genKey, compId: battenComp.id, name: 'Nosilna letev (navpična)', profileId: o.battenProfile || 'wpc-letev-40x60',
          profile: `40×60×${round(b - a)}`, L: 40, W: 60, H: b - a,
          pos: { x, y: vent + 30, z: (a + b) / 2 },
          fixing: 'vijak 5×60 skozi letev v prečno letev', role: 'batten',
        }));
      }
    }
    // prečne letve (vzporedno z deskami) + sidranje
    if (counter) {
      for (let y = counterSpacing / 2; y < H; y += counterSpacing) {
        const iv = intervalsX(0, Ltot, y, allBoxes, zoneBands);
        for (const [a, b] of iv) {
          sub.entities.push(L({ x: a, y }, { x: b, y }, 'l-podkon', counterComp.id, 'counter', genKey, { width: 1.6 }));
          counterPieces++;
          model.push(elBox({
            genKey, compId: counterComp.id, name: 'Prečna letev (distančnik)', profileId: o.counterProfile || 'jeklo-40x40',
            profile: `40×40×${round(b - a)}`, L: b - a, W: vent, H: 40,
            pos: { x: (a + b) / 2, y: vent / 2, z: y },
            fixing: 'sidro skozi letev v podlago', role: 'counter',
          }));
          const n = Math.max(2, Math.ceil((b - a) / anchorSpacing) + 1);
          anchorQty += n;
          for (let k = 0; k < n; k++) {
            const ax = a + (b - a) * (n === 1 ? 0.5 : k / (n - 1));
            sub.entities.push(Dot({ x: ax, y }, 22, 'l-pritrditev', anchorComp.id, 'anchor', genKey));
            model.push(elBox({
              genKey, compId: anchorComp.id, name: 'Sidro', profileId: anchorProf,
              profile: anchorProf, L: 20, W: 60, H: 20,
              pos: { x: ax, y: -5, z: y }, material: 'vijak',
              fixing: `sidranje v podlago (${substrate})`, role: 'anchor',
            }));
          }
        }
      }
    } else {
      for (const x of battenPos) {
        const iv = intervalsY(0, H, x, allBoxes, []);
        for (const [a, b] of iv) anchorQty += Math.max(2, Math.ceil((b - a) / anchorSpacing) + 1);
      }
    }
  } else {
    for (let y = battenSpacing / 2; y < H; y += battenSpacing) {
      if (zoneBands.some(([a, b]) => y > a && y < b)) continue;
      const iv = intervalsX(0, Ltot, y, allBoxes, []);
      for (const [a, b] of iv) {
        sub.entities.push(L({ x: a, y }, { x: b, y }, 'l-podkon', battenComp.id, 'batten', genKey, { width: 3 }));
        battenPieces++;
        model.push(elBox({
          genKey, compId: battenComp.id, name: 'Nosilna letev (vodoravna)', profileId: o.battenProfile || 'wpc-letev-40x60',
          profile: `40×60×${round(b - a)}`, L: b - a, W: 60, H: 40,
          pos: { x: (a + b) / 2, y: vent + 30, z: y },
          fixing: 'vijak 5×60 skozi letev v prečno letev', role: 'batten',
        }));
      }
    }
    if (counter) {
      for (let x = counterSpacing / 2; x < Ltot; x += counterSpacing) {
        const iv = intervalsY(0, H, x, allBoxes, zoneBands);
        for (const [a, b] of iv) {
          sub.entities.push(L({ x, y: a }, { x, y: b }, 'l-podkon', counterComp.id, 'counter', genKey, { width: 1.6 }));
          counterPieces++;
          model.push(elBox({
            genKey, compId: counterComp.id, name: 'Prečna letev (distančnik)', profileId: o.counterProfile || 'jeklo-40x40',
            profile: `40×40×${round(b - a)}`, L: 40, W: vent, H: b - a,
            pos: { x, y: vent / 2, z: (a + b) / 2 },
            fixing: 'sidro skozi letev v podlago', role: 'counter',
          }));
          const n = Math.max(2, Math.ceil((b - a) / anchorSpacing) + 1);
          anchorQty += n;
          for (let k = 0; k < n; k++) {
            const ay = a + (b - a) * (n === 1 ? 0.5 : k / (n - 1));
            sub.entities.push(Dot({ x, y: ay }, 22, 'l-pritrditev', anchorComp.id, 'anchor', genKey));
            model.push(elBox({
              genKey, compId: anchorComp.id, name: 'Sidro', profileId: anchorProf,
              profile: anchorProf, L: 20, W: 60, H: 20,
              pos: { x, y: -5, z: ay }, material: 'vijak',
              fixing: `sidranje v podlago (${substrate})`, role: 'anchor',
            }));
          }
        }
      }
    }
  }
  sub.dims.push(dim('h', [P(0, H + 500), P(battenPos[0] ?? battenSpacing / 2, H + 500)], { off: 0, side: 1, genKey, text: String(Math.round(battenSpacing / 2)) }));
  sub.dims.push(dim('h', [P(0, -700), P(battenSpacing, -700)], { off: 0, side: -1, genKey, text: String(Math.round(battenSpacing)) }));
  sub.entities.push(T({ x: 0, y: H + 1100 }, `Nosilne letve: ${battenPieces} kosov (razmik ${Math.round(battenSpacing)} mm) · prečne letve: ${counterPieces} kosov (prezračevalni prostor ${Math.round(vent)} mm) · sidranje: ${anchorQty} kosov (razmik ${Math.round(anchorSpacing)} mm)`, 140));
  sub.entities.push(T({ x: 0, y: -1300 }, `Podlaga: ${substrate} · sistem: podlaga → sidranje → podkonstrukcija → WPC obloga`, 140));

  // ---- 4) horizontalni prerez (skozi sistem) ----
  // koordinate: x = vzdolž zidu, y = globina (0 = lice zidu navzven)
  const SH = 1200; // dolžina odseka
  sectH.entities.push(R(-60, -220, SH, 0, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  sectH.entities.push(T({ x: 20, y: -120 }, '1 NOSILNA PODLAGA', 60));
  if (counter) {
    for (let x = 250; x < SH; x += 400) {
      sectH.entities.push(R(x, 0, x + 60, vent, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
      sectH.entities.push(Dot({ x: x + 30, y: -80 }, 26, 'l-pritrditev', null, 'anchor', genKey));
      sectH.entities.push(L({ x: x + 30, y: -140 }, { x: x + 30, y: vent + 90 }, 'l-pritrditev', null, 'anchor-line', genKey, { dash: true, width: 1.2 }));
      sectH.entities.push(R(x - 20, vent, x + 80, vent + 60, 'l-podkon', null, 'batten', genKey, { fill: 'rgba(8,145,178,0.10)' }));
    }
  }
  sectH.entities.push(R(-60, vent + 60, SH, vent + 81, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  sectH.entities.push(L({ x: 600, y: vent + 60 }, { x: 600, y: vent + 81 }, 'l-izrezi', null, 'joint', genKey, { dash: true }));
  sectH.entities.push(T({ x: 30, y: vent + 130 }, '4', 80));
  sectH.entities.push(T({ x: 480, y: -120 }, '2', 80));
  sectH.entities.push(T({ x: 260, y: vent + 200 }, '3', 80));
  sectH.dims.push(dim('v', [P(SH + 180, 0), P(SH + 180, vent)], { off: 0, side: 1, genKey, text: String(Math.round(vent)) }));
  sectH.dims.push(dim('v', [P(SH + 380, vent + 60), P(SH + 380, vent + 81)], { off: 0, side: 1, genKey, text: '21' }));
  sectH.entities.push(T({ x: -60, y: vent + 400 }, `HORIZONTALNI PREREZ – prezračevalni prostor ${Math.round(vent)} mm`, 90));
  sectH.entities.push(T({ x: -60, y: -350 }, '1 nosilna podlaga · 2 sidranje · 3 podkonstrukcija · 4 WPC obloga', 60));

  // ---- 5) vertikalni prerez ----
  sectV.entities.push(R(-220, -60, 0, H, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  sectV.entities.push(T({ x: -160, y: H * 0.1 }, '1', 80));
  if (counter) {
    for (let y = 250; y < H; y += 400) {
      sectV.entities.push(R(0, y, vent, y + 60, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
      sectV.entities.push(Dot({ x: -80, y: y + 30 }, 26, 'l-pritrditev', null, 'anchor', genKey));
    }
    sectV.entities.push(R(vent, 0, vent + 60, H, 'l-podkon', null, 'batten', genKey, { fill: 'rgba(8,145,178,0.10)' }));
  }
  let yb = 20;
  while (yb < H - 30) {
    sectV.entities.push(R(vent + 60, yb, vent + 81, yb + boardW, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
    yb += boardStep;
  }
  if (starter) {
    sectV.entities.push(R(vent + 40, -70, vent + 120, 20, 'l-letve', null, 'starter', genKey, { fill: 'rgba(13,148,136,0.18)' }));
    if (mesh) sectV.entities.push(R(vent, -30, vent + 40, 0, 'l-letve', null, 'mesh', genKey, { fill: 'rgba(245,158,11,0.25)' }));
    sectV.entities.push(T({ x: vent + 150, y: -120 }, `začetni profil${mesh ? ' + mrežica proti žuželkam' : ''}`, 55));
  }
  if (finish) {
    sectV.entities.push(R(vent + 40, H - 20, vent + 130, H + 60, 'l-letve', null, 'finish', genKey, { fill: 'rgba(13,148,136,0.18)' }));
    sectV.entities.push(T({ x: vent + 150, y: H + 40 }, 'zaključni profil', 55));
  }
  sectV.entities.push(T({ x: vent + 100, y: H * 0.45 }, '3', 80));
  sectV.entities.push(T({ x: vent + 240, y: H * 0.7 }, '4', 80));
  sectV.entities.push(T({ x: -160, y: H * 0.55 }, '2', 80));
  sectV.dims.push(dim('h', [P(0, H + 400), P(vent, H + 400)], { off: 0, side: 1, genKey, text: String(Math.round(vent)) }));
  sectV.dims.push(dim('v', [P(vent + 400, 0), P(vent + 400, H)], { off: 0, side: 1, genKey }));
  sectV.entities.push(T({ x: -220, y: H + 700 }, `VERTIKALNI PREREZ – ${boardDir === 'horizontal' ? 'vodoravne deske' : 'navpične deske'}`, 90));
  sectV.entities.push(T({ x: -220, y: H + 400 }, '1 nosilna podlaga · 2 sidranje · 3 podkonstrukcija · 4 WPC obloga', 60));

  // ---- 6) detajl vogala ----
  dCorner.entities.push(R(-200, -200, 0, 300, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  dCorner.entities.push(R(-200, -200, 300, 0, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  dCorner.entities.push(R(0, -60, vent, 300, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
  dCorner.entities.push(R(-60, 0, 300, vent, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
  dCorner.entities.push(R(vent, -40, vent + 60, 300, 'l-podkon', null, 'batten', genKey, { fill: 'rgba(8,145,178,0.10)' }));
  dCorner.entities.push(R(-40, vent, 300, vent + 60, 'l-podkon', null, 'batten', genKey, { fill: 'rgba(8,145,178,0.10)' }));
  dCorner.entities.push(R(vent + 60, -40, vent + 81, 300, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dCorner.entities.push(R(-40, vent + 60, 300, vent + 81, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dCorner.entities.push(R(vent + 45, vent + 45, vent + 96, vent + 96, 'l-letve', null, 'corner-profile', genKey, { fill: 'rgba(147,51,234,0.25)' }));
  dCorner.entities.push(T({ x: 120, y: 220 }, 'vogalni profil 50×50', 55));
  dCorner.dims.push(dim('h', [P(vent + 60, vent + 300), P(vent + 81, vent + 300)], { off: 0, side: 1, genKey, text: '21' }));
  dCorner.entities.push(T({ x: -200, y: 420 }, 'DETAJL VOGALA – dilatacija med oblogama, vogalni profil', 80));

  // ---- 7) detajl okna ----
  const wo = openings.find(b => !(b.type === 'vrata' || (b.label || '').toLowerCase().startsWith('vr'))) || { x: 200, y: 800, w: 1200, h: 1200, label: 'okno' };
  const WX = 0, WY = 0, WW = wo.w + 400, WH = wo.h + 400;
  dWindow.entities.push(R(WX, WY, WX + WW, WY + WH, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.15)' }));
  dWindow.entities.push(R(WX + 200, WY + 200, WX + 200 + wo.w, WY + 200 + wo.h, 'l-izrezi', null, 'opening', genKey, { fill: 'rgba(147,51,234,0.12)' }));
  // deske okoli odprtine
  dWindow.entities.push(R(WX, WY + WH + 30, WX + WW, WY + WH + 51, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dWindow.entities.push(R(WX, WY - 51, WX + WW, WY - 30, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dWindow.entities.push(R(WX + WW + 30, WY - 30, WX + WW + 51, WY + WH + 30, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  // kaplja / obroba
  dWindow.entities.push(R(WX + 120, WY + WH - 20, WX + WW - 120, WY + WH + 40, 'l-letve', null, 'flash', genKey, { fill: 'rgba(13,148,136,0.25)' }));
  dWindow.entities.push(R(WX + 160, WY + 160, WX + WW - 160, WY + 220, 'l-letve', null, 'sill', genKey, { fill: 'rgba(13,148,136,0.25)' }));
  dWindow.entities.push(T({ x: WX + WW * 0.28, y: WY + WH + 90 }, 'kaplja (obroba)', 55));
  dWindow.entities.push(T({ x: WX + 220, y: WY + 260 }, `odmik odprtine ${FACADE_NORMS.openingGap} mm`, 55));
  dWindow.dims.push(dim('h', [P(WX + 200, WY - 350), P(WX + 200 + wo.w, WY - 350)], { off: 0, side: -1, genKey, text: String(Math.round(wo.w)) }));
  dWindow.dims.push(dim('v', [P(WX + WW + 350, WY + 200), P(WX + WW + 350, WY + 200 + wo.h)], { off: 0, side: 1, genKey, text: String(Math.round(wo.h)) }));
  dWindow.entities.push(T({ x: WX, y: WY + WH + 400 }, 'DETAJL OKNA – obroba, kaplja, dilatacija okoli odprtine', 80));
  dWindow.entities.push(...symbolEntities('note', WX + WW - 135, WY + WH - 260, { genKey, size: `odmik ${FACADE_NORMS.openingGap} mm` }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // ---- 8) detajl vrat ----
  const doo = openings.find(b => (b.type === 'vrata' || (b.label || '').toLowerCase().startsWith('vr'))) || { x: 300, y: 0, w: 1000, h: 2100, label: 'vrata' };
  const DX = 0, DY = 0, DW = doo.w + 400, DH = doo.h + 300;
  dDoor.entities.push(R(DX, DY, DX + DW, DY + DH, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.15)' }));
  dDoor.entities.push(R(DX + 200, DY, DX + 200 + doo.w, DY + doo.h, 'l-izrezi', null, 'opening', genKey, { fill: 'rgba(147,51,234,0.12)' }));
  dDoor.entities.push(R(DX, DY + DH - 170, DX + DW, DY + DH - 149, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dDoor.entities.push(R(DX + DW + 30, DY, DX + DW + 51, DY + DH - 170, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dDoor.entities.push(R(DX + 150, DY - 30, DX + DW - 150, DY + 30, 'l-letve', null, 'threshold', genKey, { fill: 'rgba(13,148,136,0.25)' }));
  dDoor.entities.push(T({ x: DX + 300, y: DY + 80 }, 'prag / odkapni profil', 55));
  dDoor.entities.push(T({ x: DX + 230, y: DY + DH - 120 }, `odmik ${FACADE_NORMS.openingGap} mm`, 55));
  dDoor.dims.push(dim('h', [P(DX + 200, DY - 350), P(DX + 200 + doo.w, DY - 350)], { off: 0, side: -1, genKey, text: String(Math.round(doo.w)) }));
  dDoor.dims.push(dim('v', [P(DX + DW + 350, DY), P(DX + DW + 350, DY + doo.h)], { off: 0, side: 1, genKey, text: String(Math.round(doo.h)) }));
  dDoor.entities.push(T({ x: DX, y: DY + DH + 200 }, 'DETAJL VRAT – prag, stranske obrobe, dilatacija', 80));

  // ---- 9) detajl zaključkov ----
  // spodaj
  dTerm.entities.push(R(-200, -220, 400, 0, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  dTerm.entities.push(R(0, 0, 60, vent, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
  dTerm.entities.push(R(60, -20, 120, vent + 40, 'l-letve', null, 'starter', genKey, { fill: 'rgba(13,148,136,0.22)' }));
  if (mesh) dTerm.entities.push(R(60, -26, 120, -14, 'l-letve', null, 'mesh', genKey, { fill: 'rgba(245,158,11,0.30)' }));
  dTerm.entities.push(R(120, vent + 40, 141, vent + 61, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dTerm.entities.push(T({ x: -200, y: -380 }, 'SPODNJI ZAKLJUČEK: začetni profil + mrežica', 55));
  dTerm.dims.push(dim('v', [P(320, 0), P(320, vent)], { off: 0, side: 1, genKey, text: String(Math.round(vent)) }));
  // zgoraj
  dTerm.entities.push(R(700, -220, 1300, 0, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  dTerm.entities.push(R(700, 0, 760, vent, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
  dTerm.entities.push(R(760, vent - 60, 781, vent, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dTerm.entities.push(R(745, vent + 20, 860, vent + 80, 'l-letve', null, 'finish', genKey, { fill: 'rgba(13,148,136,0.22)' }));
  dTerm.entities.push(T({ x: 880, y: vent + 130 }, 'ZGORNJI ZAKLJUČEK: zaključni profil', 55));
  dTerm.entities.push(T({ x: -200, y: 320 }, 'DETAJL ZAKLJUČKOV', 80));

  // ---- 10) detajl pritrdilnega sistema (4 sloji) ----
  dFix.entities.push(R(-260, -240, 0, 240, 'l-objekt', null, 'substrate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  dFix.entities.push(T({ x: -130, y: -180 }, '1', 80));
  dFix.entities.push(L({ x: -120, y: 0 }, { x: 200, y: 0 }, 'l-pritrditev', null, 'anchor-line', genKey, { dash: true, width: 1.5 }));
  dFix.entities.push(R(-120, -14, -20, 14, 'l-pritrditev', null, 'anchor', genKey, { fill: 'rgba(220,38,38,0.30)' }));
  dFix.entities.push(R(-20, -9, 200, 9, 'l-pritrditev', null, 'anchor', genKey, { fill: 'rgba(220,38,38,0.30)' }));
  dFix.entities.push(T({ x: -120, y: 260 }, '2', 80));
  dFix.entities.push(R(0, -60, vent, 60, 'l-podkon', null, 'counter', genKey, { fill: 'rgba(8,145,178,0.15)' }));
  dFix.entities.push(T({ x: vent / 2 - 25, y: -190 }, '3', 80));
  dFix.entities.push(R(vent, -90, vent + 60, 90, 'l-podkon', null, 'batten', genKey, { fill: 'rgba(8,145,178,0.10)' }));
  dFix.entities.push(R(vent + 60, -110, vent + 81, 110, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dFix.entities.push(Dot({ x: vent + 70, y: 60 }, 14, 'l-pritrditev', null, 'screw', genKey));
  dFix.entities.push(T({ x: vent + 130, y: 170 }, '4', 80));
  dFix.dims.push(dim('h', [P(0, -320), P(vent, -320)], { off: 0, side: -1, genKey, text: String(Math.round(vent)) }));
  dFix.dims.push(dim('h', [P(vent + 60, 320), P(vent + 81, 320)], { off: 0, side: 1, genKey, text: '21' }));
  dFix.entities.push(T({ x: -260, y: 420 }, `DETAJL PRITRDILNEGA SISTEMA – podlaga ${substrate}, sidranje ${anchorProf}`, 80));
  dFix.entities.push(T({ x: -260, y: -420 }, '1 nosilna podlaga · 2 sidranje · 3 podkonstrukcija (prečna + nosilna letev) · 4 WPC obloga', 60));
  dFix.entities.push(...symbolEntities('anchor', 600, 0, { genKey, size: anchorProf }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // ---- količine ----
  const flashLen = openings.reduce((s, b) => s + 2 * (+b.w) + 350, 0);
  const compsOut = [
    substrateComp,
    { ...anchorComp, qty: anchorQty },
    ...(counterComp ? [counterComp] : []),
    battenComp,
    boardComp,
    ...(starterComp ? [{ ...starterComp, mode: 'fixed', qty: round(Ltot / 1000, 1), unit: 'm', note: 'rezanje po standardnih dolžinah 3 m' }] : []),
    ...(finishComp ? [{ ...finishComp, mode: 'fixed', qty: round(Ltot / 1000, 1), unit: 'm', note: 'rezanje po standardnih dolžinah 3 m' }] : []),
    ...(cornerComp ? [{ ...cornerComp, mode: 'fixed', qty: round(H / 1000, 1), unit: 'm', note: 'rezanje po standardnih dolžinah 3 m' }] : []),
    ...(flashComp ? [{ ...flashComp, mode: 'fixed', qty: round(flashLen / 1000, 1), unit: 'm', note: 'kaplje nad in pod odprtinami' }] : []),
    ...(meshComp ? [{ ...meshComp, mode: 'fixed', qty: round(Ltot / 1000, 1), unit: 'm' }] : []),
    screwComp,
    clipComp,
    { ...battenScrewComp, qty: Math.round(battenPieces * 2 + counterPieces * 2) },
  ];

  const assembly = [
    { genKey, n: 1, title: 'Priprava podlage', desc: `Preverite ravnost in nosilnost podlage (${substrate}). Označite položaje letev in delovne površine D1–D${zones.length} z dilatacijskimi stiki ${zoneGap} mm.`, items: [], tools: ['libela', 'vrvica', 'meter'], time: 60 },
    { genKey, n: 2, title: 'Sidranje in prečne letve', desc: `Pritrdite ${counterPieces} prečnih letev (distančnikov, globina ${Math.round(vent)} mm) s ${anchorQty} sidri (razmik ${Math.round(anchorSpacing)} mm) – za ${substrate} uporabite ${anchorProf}.`, items: [{ name: 'Prečne letve', qty: `${counterPieces} kos` }, { name: 'Sidranje', qty: `${anchorQty} kos` }], tools: ['vrtalnik', 'libela'], time: 150 },
    { genKey, n: 3, title: 'Nosilne letve', desc: `Montirajte ${battenPieces} nosilnih letev (razmik ${Math.round(battenSpacing)} mm) in izravnajte površino. Preverite prezračevalni prostor ${Math.round(vent)} mm.`, items: [{ name: 'Nosilne letve', qty: `${battenPieces} kos` }, { name: 'Vijaki podkonstrukcije', qty: `${Math.round(battenPieces * 2 + counterPieces * 2)} kos` }], tools: ['vijačnik', 'libela', 'vodna tehtnica'], time: 180 },
    { genKey, n: 4, title: 'Začetni profil in mrežica', desc: starter ? `Namestite začetni profil${mesh ? ' in mrežico proti žuželkam' : ''} – preprečitev vstopa žuželk in podpih pod oblogo.` : 'Preverite spodnji začetek obloge.', items: starter ? [{ name: 'Začetni profil', qty: `${Math.ceil(Ltot / 3000)} kos` }] : [], tools: ['vijačnik'], time: 45 },
    { genKey, n: 5, title: 'WPC obloga', desc: `Polagajte deske (${boardDir === 'horizontal' ? 'vodoravno' : 'navpično'}) z režo ${gap} mm, spoji zamaknjeni po delovnih površinah. Skupaj ${boardPieces} kosov.`, items: [{ name: 'WPC deske', qty: `${boardPieces} kos` }, { name: 'Sponke', qty: `${boardPieces * 2} kos` }, { name: 'Vijaki', qty: `${boardPieces * 2} kos` }], tools: ['vijačnik', 'dist. klinčki'], time: 300 },
    ...(openings.length ? [{ genKey, n: 6, title: 'Obloge odprtin', desc: `Izvedite kape/obrobe okoli ${openings.length} odprtin (okna, vrata) z odmikom ${FACADE_NORMS.openingGap} mm in preverite vodotesnost.`, items: [{ name: 'Kaplje / obrobe', qty: `${round(openings.reduce((s, b) => s + 2 * (+b.w) + 350, 0) / 1000, 1)} m` }], tools: ['škarje za pločevino', 'vijačnik'], time: 120 }] : []),
    { genKey, n: openings.length ? 7 : 6, title: 'Vogali in zaključki', desc: `${corner ? 'Vogalni ovitek z vogalnim profilom' : 'Robni zaključki'} in ${finish ? 'zaključni profil zgoraj' : 'zaključek obloge'}.`, items: finish ? [{ name: 'Zaključni profil', qty: `${Math.ceil(Ltot / 3000)} kos` }] : [], tools: ['vijačnik'], time: 90 },
    { genKey, n: openings.length ? 8 : 7, title: 'Kontrola', desc: 'Preverite prezračevalni prostor, dilatacijske reže, vodotesnost odprtin in varnost pritrditve. Nosilnost sidranja in vetrne obremenitve potrdi pooblaščeni inženir.', items: [], tools: ['libela'], time: 25 },
  ];

  return {
    genKey, kind: 'facade', name: o.name || 'Fasada',
    params: o,
    views: {
      'fac-elev': { ...elev }, 'fac-boards': { ...boards }, 'fac-sub': { ...sub },
      'fac-sect-h': { ...sectH }, 'fac-sect-v': { ...sectV },
      'fac-corner': { ...dCorner }, 'fac-window': { ...dWindow }, 'fac-door': { ...dDoor },
      'fac-term': { ...dTerm }, 'fac-fix': { ...dFix },
    },
    model: finalizeModel(model),
    components: compsOut,
    assembly,
    warnings,
    summary: {
      length: round(Ltot), height: round(H), zones: zones.length,
      openings: openings.length, obstacles: obstacles.length,
      boardPieces, battenPieces, counterPieces, anchorQty,
      boardDir, substrate, vent: round(vent), areaM2,
    },
    reports: {
      fastening: `Sistem fasade (4 sloji): (1) nosilna podlaga ${substrate} → (2) sidranje ${anchorProf}, razmik ${Math.round(anchorSpacing)} mm → (3) podkonstrukcija: prečne letve ${counterPieces} kos (prezračevalni prostor ${Math.round(vent)} mm) + nosilne letve ${battenPieces} kos (razmik ${Math.round(battenSpacing)} mm) → (4) WPC obloga ${boardPieces} kos, pritrditev s sponkami/vijaki 4,2×50.`,
      joints: jointsReport.slice(0, 60),
      notes: [
        `Fasada je razdeljena na ${zones.length} delovnih površin (D1–D${zones.length}) z dilatacijskimi stiki ${zoneGap} mm.`,
        `Skupaj ${boardPieces} kosov WPC desk, ${jointsReport.reduce((s, r) => s + r.joints.length, 0)} stikov – lokacije so v pogledu »Razpored desk«.`,
        `Prezračevalni prostor ${Math.round(vent)} mm omogoča odvod vlage in hlajenje obloge (priporočeno ${FACADE_NORMS.ventGapBest[0]}–${FACADE_NORMS.ventGapBest[1]} mm).`,
        `Razlikovanje slojev: nosilna podlaga (siva) · sidranje (rdeče) · podkonstrukcija (modro-zelena) · WPC obloga (zelena).`,
        `Obremenitev vetra in nosilnost sidranja v podlago (${substrate}) NE potrjuje programska geometrija.`,
        DISCLAIMER,
      ],
    },
  };
}
function stepW(step, gap) { return Math.max(20, step - gap); }

// ---- Vezava obrazca ----
function val(id) { const e = document.getElementById(id); return e ? e.value : null; }
const formNum = (id, fallback = 0) => strictNumber(val(id)) ?? fallback;
function chk(id) { const e = document.getElementById(id); return e ? e.checked : true; }

export function facadeParamsFromForm() {
  return {
    name: val('fa-name') || 'Fasada',
    length: formNum('fa-len', 8000),
    height: formNum('fa-h', 6000),
    boardDir: val('fa-dir') || 'horizontal',
    boardProfile: val('fa-board') || 'wpc-deska-21x140',
    wpcColor: val('fa-color') || 'amazon-wood',
    gap: formNum('fa-gap', 5),
    battenProfile: val('fa-batten') || 'wpc-letev-40x60',
    battenSpacing: formNum('fa-batten-spacing', 500),
    counter: chk('fa-counter'),
    counterProfile: val('fa-counter-profile') || 'jeklo-40x40',
    counterSpacing: formNum('fa-counter-spacing', 600),
    vent: formNum('fa-vent', 30),
    substrate: val('fa-substrate') || 'beton',
    anchorSpacing: formNum('fa-anchor-spacing', 500),
    zoneWidth: formNum('fa-zone', 5000),
    openings: parseBoxesText(val('fa-openings') || '', true),
    obstacles: parseBoxesText(val('fa-obstacles') || ''),
    corner: chk('fa-corner'),
    cornerReturn: formNum('fa-corner-return', 300),
    starter: chk('fa-starter'),
    finish: chk('fa-finish'),
    mesh: chk('fa-mesh'),
    stock: 5800,
  };
}

function validateFacadeForm() {
  const errors = validateFields([
    { id: 'fa-len', label: 'Dolžina fasade', min: 1000, max: 100000, unit: 'mm' },
    { id: 'fa-h', label: 'Višina fasade', min: 1000, max: 15000, unit: 'mm' },
    { id: 'fa-zone', label: 'Širina delovne površine', min: 1000, max: 30000, unit: 'mm' },
    { id: 'fa-gap', label: 'Dilatacijska reža', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'fa-batten-spacing', label: 'Razmik nosilnih letev', min: 150, max: 1500, unit: 'mm' },
    ...(chk('fa-counter') ? [{ id: 'fa-counter-spacing', label: 'Razmik prečnih letev', min: 200, max: 1500, unit: 'mm' }] : []),
    { id: 'fa-vent', label: 'Prezračevalni prostor', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 'fa-anchor-spacing', label: 'Razmik sidranja', min: 150, max: 1500, unit: 'mm' },
    ...(chk('fa-corner') ? [{ id: 'fa-corner-return', label: 'Dolžina povratka', min: 0, exclusiveMin: true, unit: 'mm' }] : []),
  ]);
  const length = strictNumber(val('fa-len'));
  const height = strictNumber(val('fa-h'));
  const validateBox = (isOpening) => (values) => {
    const [x, y, w, h] = values;
    if (w <= 0 || h <= 0) return 'širina in višina morata biti večji od 0 mm.';
    if (isOpening && (x < 0 || y < 0 || x + w > length || y + h > height)) return 'odprtina mora biti v mejah fasade (x/y ≥ 0 in x+w/y+h znotraj stene).';
    return null;
  };
  const openings = validateRows('fa-openings', { fields: 4, minFields: 4, maxFields: 6, label: 'Odprtina', validateRow: validateBox(true) });
  if (String(val('fa-openings') || '').trim() && String(val('fa-openings')).split(/\r?\n/).filter(line => line.trim()).length > 100) {
    openings.push({ id: 'fa-openings', message: 'Vnesenih je več kot 100 odprtin; generator upošteva največ 100.' });
  }
  const obstacles = validateRows('fa-obstacles', { fields: 4, minFields: 4, maxFields: 6, label: 'Ovira', validateRow: validateBox(false) });
  if (String(val('fa-obstacles') || '').trim() && String(val('fa-obstacles')).split(/\r?\n/).filter(line => line.trim()).length > 50) {
    obstacles.push({ id: 'fa-obstacles', message: 'Vnesenih je več kot 50 ovir; generator upošteva največ 50.' });
  }
  return [...errors, ...openings, ...obstacles];
}

function showGen(gen, previewId, warnId, notesId) {
  const pv = document.getElementById(previewId);
  if (pv) pv.innerHTML = genPreviewSVG(gen, 'fac-elev') + genPreviewSVG(gen, 'fac-sub');
  const w = document.getElementById(warnId);
  if (w) w.innerHTML = gen.warnings.map(x => `<div class="warn-box">${x.replace(/</g, '&lt;')}</div>`).join('');
  const n = document.getElementById(notesId);
  if (n) {
    const s = gen.summary;
    n.innerHTML = `Površina: <b>${dn(s.areaM2, 2)} m²</b> · delovnih površin: <b>${s.zones}</b> · desk: <b>${s.boardPieces} kosov</b> · letev: <b>${s.battenPieces}</b> · prečnih letev: <b>${s.counterPieces}</b> · sider: <b>${s.anchorQty}</b> · odprtin: <b>${s.openings}</b>${(function(){ const est = estimateGenPrice(gen); return est ? ` · <span class='live-price'>material tega modula: <b>${String(est.total).replace('.', ',')} €</b> z DDV</span>` : ''; })()}` + proofHTML('facade', s);
  }
}

export function initFacade() {
  const refresh = () => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    showGen(facadeGeometry(facadeParamsFromForm()), 'fa-preview', 'fa-warnings', 'fa-notes');
  };
  for (const id of ['fa-name', 'fa-len', 'fa-h', 'fa-dir', 'fa-board', 'fa-color', 'fa-gap', 'fa-batten', 'fa-batten-spacing', 'fa-counter', 'fa-counter-profile', 'fa-counter-spacing', 'fa-vent', 'fa-substrate', 'fa-anchor-spacing', 'fa-zone', 'fa-openings', 'fa-obstacles', 'fa-corner', 'fa-corner-return', 'fa-starter', 'fa-finish', 'fa-mesh']) {
    document.getElementById(id)?.addEventListener('input', refresh);
    document.getElementById(id)?.addEventListener('change', refresh);
  }
  const generateFacadeNow = ({ printAfter = false } = {}) => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    const errors = validateFacadeForm();
    presentValidationErrors('fa-warnings', errors);
    if (errors.length) return false;
    const p = facadeParamsFromForm();
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const gen = facadeGeometry(p);
    setTimeout(() => window.setCalcStatus && window.setCalcStatus((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, (gen.model || []).length), 0);
    gen.params = p;
    applyGenerated(gen);
    try { window.dispatchEvent(new CustomEvent('roksal-fit', { detail: { view: 'fac-elev' } })); } catch (e) { /* tiho */ }
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = printAfter
        ? 'Fasada generirana – pripravljam ponudbeni paket (PDF)...'
        : `Fasada generirana: ${gen.summary.zones} delovnih površin, ${gen.summary.boardPieces} kosov desk, ${gen.summary.anchorQty} sider`;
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
    return true;
  };
  document.getElementById('fa-generate')?.addEventListener('click', (event) => {
    const ok = generateFacadeNow();
    if (!ok) { event.preventDefault(); event.stopImmediatePropagation(); }
  });
  document.getElementById('fa-quote-pack')?.addEventListener('click', () => generateFacadeNow({ printAfter: true }));
  document.getElementById('fa-copy-summary')?.addEventListener('click', async () => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    const errors = validateFacadeForm();
    presentValidationErrors('fa-warnings', errors);
    if (errors.length) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = `Povzetek ni na voljo – ${errors[0].message || 'preveri vnos.'}`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4500); }
      return;
    }
    const p = facadeParamsFromForm();
    const gen = facadeGeometry(p);
    const s = gen.summary || {};
    const price = (typeof estimateGenPrice === 'function') ? estimateGenPrice({ ...gen, params: p }) : null;
    const priceTxt = price && price.total ? `\nOcena materiala: ${String(price.total).replace('.', ',')} € z DDV` : '';
    const lines = [
      `Povzetek ponudbe – WPC fasada`,
      `Projekt: ${p.name || 'Fasada'}`,
      `Dimenzije: ${dn(p.length || 0)} × ${dn(p.height || 0)} mm, smer: ${p.boardDir === 'vertical' ? 'navpična' : 'vodoravna'}`,
      `Površina: ${dn(s.areaM2 ?? s.area ?? 0, 2)} m², cone: ${s.zones || 0}, deske: ${s.boardPieces || 0} kosov`,
      `Podkonstrukcija: letve ${s.battenPieces || 0}, prečne ${s.counterPieces || 0}, sidra: ${s.anchorQty || 0}${priceTxt}`,
      `Opomba: informativni izračun; končno ponudbo potrdi Roksal.`,
    ];
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Povzetek ponudbe kopiran (pripravljeno za WhatsApp/e-mail).'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    } catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (_) { /* tiho */ } document.body.removeChild(ta);
      const t = document.getElementById('toast'); if (t) { t.textContent = 'Povzetek ponudbe kopiran.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    }
  });
  refresh();
}
