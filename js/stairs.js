// Modul za stopnice: izračun konstrukcije, risbe (tloris, stranski/čelni pogled, prerez, detajli),
// normativna preverjanja geometrije. Nosilnosti NE potrjuje – glej norms.js DISCLAIMER.
import { round, clamp, DEG, uid, dist } from './geometry.js';
import { state, profileById, undo, applyGenerated, pushUndo, commit } from './state.js';
import { genPreviewSVG } from './draw.js';
import { checkStairs, STAIR_NORMS, DISCLAIMER, proofHTML } from './norms.js';
import { elBox, finalizeModel } from './model3d.js';
import { estimateGenPrice } from './output.js';
import { symbolEntities } from './symbols.js';
import { validateFields, presentValidationErrors, clearValidationMarks, strictNumber } from './generator-validation.js';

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
// slovenski decimalni zapis
const dn = (v, d = 0) => String(d ? Number(v).toFixed(d) : Math.round(v)).replace('.', ',');

export function stairsGeometry(o) {
  const genKey = 'stairs';
  const H = Math.min(20000, Math.max(300, +o.totalHeight || 2800)); // varnostna meja (zanka stopnic)
  const W = Math.max(500, +o.width || 1000);
  const turn = o.turn === 'L' ? 'L' : 'straight';
  const useLanding = !!o.landing || turn === 'L';
  const boardW = o.boardProfile === 'wpc-deska-21x146' ? 146 : 140;
  const num = (v, d) => (v != null && v !== '' && isFinite(+v) ? +v : d);
  const gap = num(o.gap, 5);
  const overhang = num(o.overhang, 30);
  const floorThk = +o.floorThickness || 200;
  const openingL = +o.openingL || 0;
  const startX = +o.startX || 0;
  const startY = +o.startY || 0;
  const handrail = o.handrail !== false;
  const handrailSides = clamp(+o.handrailSides || 1, 1, 2);
  const treadMode = o.treadMode || 'boards';

  // --- izračun stopnic ---
  const n = clamp(Math.ceil(H / STAIR_NORMS.riserMax), 1, 60);
  const h = H / n;
  let g;
  if (o.slope && isFinite(+o.slope) && +o.slope > 5) {
    g = h / Math.tan(+o.slope * DEG);
  } else {
    g = clamp(630 - 2 * h, 240, 320);
  }
  g = Math.round(g / 5) * 5;
  const slopeDeg = Math.atan(h / g) / DEG;
  const n1 = useLanding ? (turn === 'L' ? Math.ceil(n / 2) : Math.floor(n / 2)) : n;
  const n2 = n - n1;
  const ld = Math.max(W, 1000); // globina podesta
  const run1 = n1 * g;
  const run2 = n2 * g;
  const runTotal = turn === 'L' ? run1 + ld : (useLanding ? run1 + ld + run2 : run1);
  const stairsLen = Math.hypot(run1, n1 * h) + (useLanding ? Math.hypot(run2, n2 * h) : 0);
  // ocena svetle višine nad stopniščem
  const headroomAvailable = openingL > 0 ? openingL * Math.tan(slopeDeg * DEG) - floorThk : null;
  const minOpening = (STAIR_NORMS.headroomBest + floorThk) / Math.tan(slopeDeg * DEG);

  // --- normativna preverjanja ---
  const warnings = checkStairs({
    h, g, slopeDeg, width: W,
    headroomAvailable,
    stepsPerFlight: Math.max(n1, n2 || 0),
    hasGuardNeed: true,
  });
  if (openingL > 0 && openingL < minOpening) {
    warnings.push(`Odprtina v stropu (${round(openingL)} mm) je krajša od priporočene ${round(minOpening)} mm – ocenjena svetla višina ${round(headroomAvailable)} mm pod priporočenimi ${STAIR_NORMS.headroomBest} mm.`);
  }
  if (o.availableLength && runTotal > +o.availableLength) {
    warnings.push(`Skupna dolžina stopnišča ${round(runTotal)} mm presega razpoložljivo dolžino ${round(+o.availableLength)} mm prostora.`);
  }
  const dh = n2 ? Math.abs((n1 * h) - (n2 * h)) : 0;
  if (n2 && Math.abs(n1 - n2) > 1) {
    warnings.push('Višini krakov nista enaki – preverite razdelitev višine med podeste (višinska razlika med podesti mora biti enaka višini stopnic).');
  }

  // --- komponente ---
  const comps = {};
  const mk = (key, profId, name, mode, extra = {}) => {
    const m = extra.mode || mode;
    comps[key] = {
      id: nid('c'), name, profileId: profId, profileName: (profileById(profId) || {}).name || name,
      spec: extra.spec || '', mode: m, unit: extra.unit || (m === 'm' ? 'm' : 'kos'),
      stockLen: extra.stockLen || (profileById(profId) || {}).stock || 6000,
      note: extra.note || '', genKey, gen: 'stairs',
    };
    if (extra.qty != null) comps[key].qty = extra.qty;
    return comps[key];
  };
  const stringerComp = mk('stringer', 'jeklo-50x200', 'Nosilci stopnic (stringer)', 'kos', { spec: `50×200×${Math.round(stairsLen + 300)}`, note: 'cinkano jeklo' });
  const treadComp = mk('tread', o.boardProfile || 'wpc-deska-21x140', 'WPC stopalne deske', 'kos', { spec: `21×${boardW}×${round(W - 20)}` });
  const riserComp = mk('riser', o.boardProfile || 'wpc-deska-21x140', 'Čelne obloge (WPC)', 'kos', { spec: `21×${boardW}` });
  const nosingComp = mk('nosing', 'wpc-konec-21x140', 'Zaključni robovi (nosing)', 'kos', { spec: `10×60×${round(W - 20)}` });
  const postComp = mk('post', 'jeklo-60x60', 'Stebriči ograje/oprijemala', 'kos', { spec: `60×60×${STAIR_NORMS.handrailHeight}` });
  const railComp = mk('rail', 'al-40x40', 'Oprijemalo', 'm', { spec: '40×40' });
  const screwComp = mk('screw', 'vijak-5x60', 'Vijaki 5×60 (stopnice)', 'kos', {});
  const anchorComp = mk('anchor', 'zlepek-8x80', 'Sidrni vijaki 8×80', 'kos', {});

  // --- risbe ---
  const plan = { name: 'Tloris stopnišča', entities: [], dims: [] };
  const side = { name: 'Stranski pogled', entities: [], dims: [] };
  const front = { name: 'Čelni pogled', entities: [], dims: [] };
  const sect = { name: 'Prerez skozi stopnico', entities: [], dims: [] };
  const dFix = { name: 'Detajl pritrditve stopnice', entities: [], dims: [] };
  const model = []; // 3D model – isti podatki kot risbe
  const dStr = { name: 'Detajl nosilne konstrukcije', entities: [], dims: [] };
  const dTerm = { name: 'Detajl zaključka (zgoraj/spodaj)', entities: [], dims: [] };

  const boardsPerStep = treadMode === 'plate' ? 1 : Math.max(1, Math.floor((g + overhang - boardW) / (boardW + gap)) + 1);

  // ---- stranski pogled: stopničasti profil, nosilci, oprijemalo ----
  const drawFlight = (view, x0, y0, steps, hh, gg, label, t3d = null) => {
    const t3 = t3d || { ox: x0, oy: y0, rotZ: 0, z0: 0 };
    const pitch = Math.atan2(hh, gg) * 180 / Math.PI;
    const place3 = (t, lateral, z) => ({
      x: t3.ox + Math.cos(t3.rotZ * Math.PI / 180) * t - Math.sin(t3.rotZ * Math.PI / 180) * lateral,
      y: t3.oy + Math.sin(t3.rotZ * Math.PI / 180) * t + Math.cos(t3.rotZ * Math.PI / 180) * lateral,
      z: t3.z0 + z,
    });
    const rot3 = t3.rotZ === 90 ? { x: pitch, z: 90 } : { y: -pitch, z: t3.rotZ || 0 };
    // obris stopnic
    const pts = [{ x: x0, y: y0 }];
    for (let i = 1; i <= steps; i++) {
      pts.push({ x: x0 + (i - 1) * gg, y: y0 + i * hh });
      pts.push({ x: x0 + i * gg, y: y0 + i * hh });
    }
    for (let i = 0; i < pts.length - 1; i++) view.entities.push(L(pts[i], pts[i + 1], 'l-objekt', null, 'profile', genKey));
    // tla
    view.entities.push(L({ x: x0 - 400, y: y0 }, { x: x0 + 200, y: y0 }, 'l-objekt', null, 'ground', genKey, { dash: true }));
    view.entities.push(L({ x: x0 + steps * gg, y: y0 + steps * hh }, { x: x0 + steps * gg + 500, y: y0 + steps * hh }, 'l-objekt', null, 'floor', genKey, { dash: true }));
    // nosilca (2 stranska)
    const ang = Math.atan2(steps * hh, steps * gg);
    const strLen = Math.hypot(steps * gg, steps * hh) + 300;
    for (const off of [-30, 30]) {
      const a = { x: x0 + off * Math.sin(ang) - 150 * Math.cos(ang), y: y0 + off * Math.cos(ang) - 150 * Math.sin(ang) };
      const b = { x: a.x + (strLen - 300) * Math.cos(ang), y: a.y + (strLen - 300) * Math.sin(ang) };
      view.entities.push(L(a, b, 'l-stebri', stringerComp.id, 'stringer', genKey, { width: 3 }));
      model.push(elBox({
        genKey, compId: stringerComp.id, name: `Nosilec (stringer) ${off > 0 ? 'desni' : 'levi'}`, profileId: 'jeklo-50x200',
        profile: `50×200×${Math.round(strLen - 300)}`, L: strLen - 300, W: 50, H: 200,
        pos: place3(steps * gg / 2, off, steps * hh / 2 - 150), rot: rot3,
        fixing: 'sidranje v podlago / podnožno ploščo', role: 'stringer',
      }));
    }
    // stopalne deske (robno – vidna ploščica vsake stopnice, brez količinske komponente)
    for (let i = 1; i <= steps; i++) {
      view.entities.push(R(x0 + (i - 1) * gg, y0 + i * hh, x0 + (i - 1) * gg + gg + overhang, y0 + i * hh + 21, 'l-deske', null, 'tread', genKey));
    }
    // oprijemalo
    if (handrail) {
      const rh = STAIR_NORMS.handrailHeight;
      const a = { x: x0, y: y0 + rh }, b = { x: x0 + steps * gg, y: y0 + steps * hh + rh };
      view.entities.push(L(a, b, 'l-letve', railComp.id, 'rail', genKey, { width: 2.4 }));
      model.push(elBox({
        genKey, compId: railComp.id, name: 'Oprijemalo', profileId: 'al-40x40',
        profile: `40×40×${Math.round(Math.hypot(steps * gg, steps * hh))}`, L: Math.hypot(steps * gg, steps * hh), W: 40, H: 40,
        pos: place3(steps * gg / 2, handrailSides === 2 ? 0 : W / 2 - 30, steps * hh / 2 + rh), rot: rot3,
        fixing: 'nosilec oprijemala, vijak M8', role: 'handrail',
      }));
      const posts = Math.max(2, Math.floor(steps / 4) + 1);
      for (let p = 0; p <= posts; p++) {
        const t = p / posts;
        const px = x0 + steps * gg * t, py = y0 + steps * hh * t;
        view.entities.push(R(px - 25, py, px + 25, py + rh, 'l-stebri', p === 0 ? postComp.id : null, 'post', genKey));
        model.push(elBox({
          genKey, compId: postComp.id, name: 'Stebrič oprijemala', profileId: 'jeklo-60x60',
          profile: `60×60×${rh}`, L: 60, W: 60, H: rh,
          pos: place3(steps * gg * t, handrailSides === 2 ? 0 : W / 2 - 30, steps * hh * t + rh / 2),
          rot: { z: t3.rotZ || 0 }, fixing: 'vijak 5×60 v nosilec', role: 'post',
        }));
      }
    }
    if (label) {
      view.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: x0 + steps * gg / 2, y: y0 - 700 }], text: label, height: 160, meta: { genKey, role: 'label' } });
    }
    return { strLen, ang };
  };

  const f1 = drawFlight(side, startX, startY, n1, h, g, turn === 'L' ? 'KRAK 1' : '', { ox: startX, oy: startY, rotZ: 0, z0: 0 });
  if (useLanding && n2) {
    if (turn === 'L') {
      drawFlight(side, startX + run1 + ld + 600, startY, n2, h, g, 'KRAK 2', { ox: startX + run1 + ld - W / 2, oy: startY + ld, rotZ: 90, z0: n1 * h });
    } else {
      // raven podest med krakoma
      side.entities.push(R(startX + run1, startY + n1 * h, startX + run1 + ld, startY + n1 * h + 21, 'l-deske', null, 'landing', genKey));
      drawFlight(side, startX + run1 + ld, startY + n1 * h, n2, h, g, '', { ox: startX + run1 + ld, oy: startY, rotZ: 0, z0: n1 * h });
    }
  }
  // kote stranskega pogleda
  side.dims.push(dim('v', [P(startX - 1200, startY), P(startX - 1200, startY + H)], { off: 0, side: -1, genKey, text: String(round(H)) }));
  side.dims.push(dim('h', [P(startX, startY - 900), P(startX + run1, startY - 900)], { off: 0, side: -1, genKey }));
  side.dims.push(dim('aligned', [P(startX, startY + h), P(startX + g, startY + h)], { off: -260, side: -1, genKey, text: `${round(g)}` }));
  side.dims.push(dim('v', [P(startX + g + 400, startY), P(startX + g + 400, startY + h)], { off: 0, side: 1, genKey, text: `${round(h, 1)}` }));
  if (handrail) side.dims.push(dim('v', [P(startX + run1 - 300, startY + n1 * h), P(startX + run1 - 300, startY + n1 * h + STAIR_NORMS.handrailHeight)], { off: 0, side: 1, genKey, text: String(STAIR_NORMS.handrailHeight) }));
  side.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: startX + run1 / 2, y: startY + H + 900 }], text: `Naklon ${dn(slopeDeg, 1)}° · h=${dn(h, 1)} mm · g=${dn(g)} mm`, height: 170, meta: { genKey, role: 'label' } });

  // ---- tloris ----
  const planRect = (x0, y0, w, d, steps, gg, alongY = false, f3d = null) => {
    plan.entities.push(R(x0, y0, x0 + w, y0 + d, 'l-objekt', null, 'outline', genKey));
    for (let i = 1; i <= steps; i++) {
      if (alongY) {
        plan.entities.push(L({ x: x0, y: y0 + i * gg }, { x: x0 + w, y: y0 + i * gg }, 'l-objekt', null, 'step-line', genKey, { dash: i === steps ? null : [120, 60] }));
      } else {
        plan.entities.push(L({ x: x0 + i * gg, y: y0 }, { x: x0 + i * gg, y: y0 + d }, 'l-objekt', null, 'step-line', genKey, { dash: i === steps ? null : [120, 60] }));
      }
      // stopalne deske v tlorisu (kosi za kosovnico + 3D)
      const stepEnd = (i - 1) * gg + gg + overhang;
      for (let j = 0; j < boardsPerStep; j++) {
        const b0 = (i - 1) * gg + j * (boardW + gap);
        if (b0 + boardW > stepEnd + 1) break;
        if (alongY) {
          plan.entities.push(R(x0 + 10, y0 + b0, x0 + w - 10, y0 + b0 + boardW, 'l-deske', treadComp.id, 'tread', genKey));
        } else {
          plan.entities.push(R(x0 + b0, y0 + 10, x0 + b0 + boardW, y0 + d - 10, 'l-deske', treadComp.id, 'tread', genKey));
        }
        model.push(elBox({
          genKey, compId: treadComp.id, name: `Stopalna deska ${i}.${j + 1}`, profileId: o.boardProfile || 'wpc-deska-21x140',
          profile: `21×${boardW}×${Math.round(d - 20)}`, L: boardW, W: d - 20, H: 21,
          pieceLen: d - 20,
          pos: alongY
            ? { x: x0 + w / 2, y: y0 + b0 + boardW / 2, z: (f3d ? f3d.z0 : 0) + i * h + 10.5 }
            : { x: x0 + b0 + boardW / 2, y: y0 + d / 2, z: (f3d ? f3d.z0 : 0) + i * h + 10.5 },
          rot: { z: alongY ? 90 : 0 },
          fixing: 'vijak 5×60 skozi desko v nosilec', role: 'tread',
        }));
      }
    }
    // ograja v tlorisu
    if (handrail) {
      if (alongY) {
        plan.entities.push(L({ x: x0, y: y0 }, { x: x0, y: y0 + steps * gg }, 'l-letve', null, 'rail', genKey, { width: 2 }));
        if (handrailSides === 2) plan.entities.push(L({ x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + steps * gg }, 'l-letve', null, 'rail', genKey, { width: 2 }));
      } else {
        plan.entities.push(L({ x: x0, y: y0 }, { x: x0 + steps * gg, y: y0 }, 'l-letve', null, 'rail', genKey, { width: 2 }));
        if (handrailSides === 2) plan.entities.push(L({ x: x0, y: y0 + d }, { x: x0 + steps * gg, y: y0 + d }, 'l-letve', null, 'rail', genKey, { width: 2 }));
      }
    }
    return { x: x0, y: y0, w, d };
  };
  if (turn === 'L') {
    const a = planRect(startX, startY, run1, W, n1, g, false, { z0: 0 });
    plan.entities.push(R(startX + run1, startY, startX + run1 + ld, startY + ld, 'l-objekt', null, 'landing', genKey, { fill: 'rgba(37,99,235,0.06)' }));
    const b = planRect(startX + run1 + ld - W, startY + ld, W, run2, n2, g, true, { z0: n1 * h });
    plan.dims.push(dim('h', [P(startX, startY - 800), P(startX + run1 + ld, startY - 800)], { off: 0, side: -1, genKey }));
    plan.dims.push(dim('v', [P(startX + run1 + ld + 800, startY), P(startX + run1 + ld + 800, startY + ld + run2)], { off: 0, side: 1, genKey }));
  } else {
    planRect(startX, startY, runTotal, W, n, g, false, { z0: 0 });
    plan.dims.push(dim('h', [P(startX, startY - 800), P(startX + runTotal, startY - 800)], { off: 0, side: -1, genKey, tol: true }));
    plan.dims.push(dim('v', [P(startX + runTotal + 800, startY), P(startX + runTotal + 800, startY + W)], { off: 0, side: 1, genKey }));
  }
  plan.dims.push(dim('chain', Array.from({ length: n1 + 1 }, (_, i) => P(startX + i * g, startY + W + 1400)), { off: 0, side: 1, genKey, showTotal: true }));
  if (openingL > 0) {
    plan.entities.push(L({ x: startX + runTotal - openingL, y: startY - 250 }, { x: startX + runTotal - openingL, y: startY + W + 250 }, 'l-izrezi', null, 'opening', genKey, { dash: true }));
    plan.entities.push(L({ x: startX + runTotal, y: startY - 250 }, { x: startX + runTotal, y: startY + W + 250 }, 'l-izrezi', null, 'opening', genKey, { dash: true }));
  }

  // ---- čelni pogled ----
  front.entities.push(R(startX, startY, startX + W, startY + H, 'l-objekt', null, 'outline', genKey));
  for (let i = 1; i < n; i++) {
    front.entities.push(L({ x: startX, y: startY + i * h }, { x: startX + W, y: startY + i * h }, 'l-objekt', null, 'step-line', genKey, { dash: [120, 60] }));
  }
  for (let i = 1; i <= n; i++) {
    front.entities.push(R(startX + 10, startY + (i - 1) * h, startX + W - 10, startY + i * h - 4, 'l-deske', riserComp.id, 'riser', genKey));
    model.push(elBox({
      genKey, compId: riserComp.id, name: `Čelna obloga ${i}`, profileId: o.boardProfile || 'wpc-deska-21x140',
      profile: `21×${boardW}×${Math.round(W - 20)}`, L: 21, W: W - 20, H: h - 4,
      pos: { x: startX + (i - 1) * g - 10.5, y: startY + W / 2, z: (i - 1) * h + (h - 4) / 2 },
      fixing: 'vijak 4×35 v nosilec', role: 'riser',
    }));
  }
  if (handrail) {
    front.entities.push(L({ x: startX, y: startY + H + STAIR_NORMS.handrailHeight }, { x: startX + W, y: startY + H + STAIR_NORMS.handrailHeight }, 'l-letve', null, 'rail', genKey, { width: 2.4 }));
  }
  front.dims.push(dim('v', [P(startX - 700, startY), P(startX - 700, startY + H)], { off: 0, side: -1, genKey, text: String(round(H)) }));
  front.dims.push(dim('h', [P(startX, startY - 700), P(startX + W, startY - 700)], { off: 0, side: -1, genKey, text: String(round(W)) }));

  // ---- prerez skozi stopnico (detajl v merilu) ----
  const sx = 0, sy = 0;
  sect.entities.push(R(sx, sy, sx + g + overhang, sy + 21, 'l-deske', null, 'tread', genKey, { fill: 'rgba(22,163,74,0.12)' })); // stopalna deska
  sect.entities.push(R(sx, sy - h, sx + 21, sy, 'l-deske', null, 'riser', genKey, { fill: 'rgba(22,163,74,0.08)' })); // čelna obloga
  sect.entities.push(R(sx - 40, sy - h - 200, sx + g, sy - h, 'l-stebri', null, 'stringer', genKey, { fill: 'rgba(37,99,235,0.10)' })); // rob nosilca
  sect.entities.push(R(sx + g, sy + 2, sx + g + overhang, sy + 21, 'l-letve', null, 'nosing', genKey)); // zaključni rob
  sect.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: sx + 60, y: sy + 10 }], r: 7, componentId: screwComp.id, meta: { genKey, role: 'screw' } });
  sect.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: sx + g - 60, y: sy + 10 }], r: 7, componentId: null, meta: { genKey, role: 'screw' } });
  sect.dims.push(dim('h', [P(sx, sy + 400), P(sx + g + overhang, sy + 400)], { off: 0, side: 1, genKey, text: `${round(g)}+${overhang}` }));
  sect.dims.push(dim('v', [P(sx + g + overhang + 250, sy - h), P(sx + g + overhang + 250, sy)], { off: 0, side: 1, genKey, text: round(h, 1) }));
  sect.dims.push(dim('v', [P(sx - 350, sy), P(sx - 350, sy + 21)], { off: 0, side: -1, genKey, text: '21' }));

  // ---- detajl pritrditve stopnice ----
  dFix.entities.push(R(0, -60, 420, 60, 'l-stebri', null, 'stringer', genKey, { fill: 'rgba(37,99,235,0.10)' }));
  const twF = g + overhang;
  dFix.entities.push(R(-160, 60, -160 + twF, 81, 'l-deske', null, 'tread', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dFix.entities.push(R(-60, -160, 20, 60, 'l-stebri', null, 'bracket', genKey, { fill: 'rgba(147,51,234,0.12)' }));
  for (const p of [{ x: -20, y: 70 }, { x: 300, y: 70 }]) {
    dFix.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [p], r: 9, componentId: screwComp.id, meta: { genKey, role: 'screw' } });
  }
  dFix.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: 120, y: 380 }], text: 'Vijak 5×60 (nerjavni) skozi desko v nosilec', height: 60, meta: { genKey, role: 'label' } });
  dFix.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: -160, y: -320 }], text: 'Kotnik 60×60×5, pritrditev M8', height: 60, meta: { genKey, role: 'label' } });
  dFix.dims.push(dim('h', [P(-160, 260), P(-160 + twF, 260)], { off: 0, side: 1, genKey, text: `${round(g + overhang)}` }));
  dFix.entities.push(...symbolEntities('bolt', 650, 60, { genKey, size: 'M8' }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // ---- detajl nosilne konstrukcije ----
  dStr.entities.push(R(0, 0, 50, 200, 'l-stebri', null, 'stringer', genKey, { fill: 'rgba(37,99,235,0.12)' }));
  dStr.entities.push({ id: nid('e'), type: 'circle', layer: 'l-izrezi', pts: [{ x: 25, y: 150 }], r: 9, meta: { genKey, role: 'hole' } });
  dStr.entities.push({ id: nid('e'), type: 'circle', layer: 'l-izrezi', pts: [{ x: 25, y: 50 }], r: 9, meta: { genKey, role: 'hole' } });
  dStr.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: 120, y: 150 }], text: 'Nosilec 50×200, cinkan – preveri statik!', height: 55, meta: { genKey, role: 'label' } });
  dStr.dims.push(dim('h', [P(0, 320), P(50, 320)], { off: 0, side: 1, genKey, text: '50' }));
  dStr.dims.push(dim('v', [P(-160, 0), P(-160, 200)], { off: 0, side: -1, genKey, text: '200' }));

  // ---- detajl zaključka ----
  // zgoraj: priključitev na etažo
  const twT = g + overhang;
  dTerm.entities.push(R(0, 0, twT, 21, 'l-deske', null, 'tread', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dTerm.entities.push(R(twT + 120, -200, twT + 320, 0, 'l-objekt', null, 'floor', genKey, { fill: 'rgba(120,120,120,0.15)' }));
  dTerm.entities.push(R(twT + 40, -120, twT + 120, 0, 'l-stebri', null, 'bracket', genKey, { fill: 'rgba(147,51,234,0.12)' }));
  dTerm.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: 60, y: 320 }], text: 'ZGORNJI ZAKLJUČEK: nivo pohoda = nivo etaže', height: 60, meta: { genKey, role: 'label' } });
  dTerm.dims.push(dim('h', [P(0, 200), P(twT, 200)], { off: 0, side: 1, genKey, text: `${round(g + overhang)}` }));
  // spodaj: sidranje v podlago
  dTerm.entities.push(R(900, -60, 1500, 60, 'l-stebri', null, 'stringer', genKey, { fill: 'rgba(37,99,235,0.10)' }));
  dTerm.entities.push(R(850, -160, 1550, -60, 'l-stebri', null, 'base-plate', genKey, { fill: 'rgba(120,120,120,0.18)' }));
  for (const p of [{ x: 950, y: -110 }, { x: 1450, y: -110 }]) {
    dTerm.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [p], r: 10, componentId: anchorComp.id, meta: { genKey, role: 'anchor' } });
  }
  dTerm.entities.push(L({ x: 800, y: -160 }, { x: 1600, y: -160 }, 'l-objekt', null, 'ground', genKey, { dash: true }));
  dTerm.entities.push({ id: nid('e'), type: 'text', layer: 'l-oznake', pts: [{ x: 700, y: -560 }], text: 'SPODNJI ZAKLJUČEK: podnožna plošča + sidra 8×80', height: 60, meta: { genKey, role: 'label' } });
  dTerm.dims.push(dim('v', [P(1650, -160), P(1650, 60)], { off: 0, side: 1, genKey, text: '220' }));
  dTerm.entities.push(...symbolEntities('anchor', 1900, -160, { genKey, size: 'sidro 8×80' }).map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));

  // --- količine ---
  const treadPieces = plan.entities.filter(e => e.meta.role === 'tread').length + (useLanding && n2 ? 0 : 0);
  const riserPieces = front.entities.filter(e => e.meta.role === 'riser').length;
  const postCount = (handrail ? (Math.max(2, Math.floor(n1 / 4) + 1) + 1) * handrailSides : 0) * (useLanding && n2 ? 2 : 1);
  const compsOut = [
    comps.stringer,
    comps.tread,
    comps.riser,
    { ...comps.nosing, mode: 'fixed', formula: { compId: riserComp.id, factor: 1 } },
    ...(handrail ? [{ ...comps.post, mode: 'fixed', qty: postCount }, comps.rail] : []),
    { ...comps.screw, mode: 'fixed', formula: { compId: treadComp.id, factor: 4 } },
    { ...comps.anchor, mode: 'fixed', formula: { compId: stringerComp.id, factor: 2 } },
  ];

  const assembly = [
    { genKey, n: 1, title: 'Izmera in priprava', desc: `Preverite skupno višino ${round(H)} mm in dolžino ${round(runTotal)} mm. Označite začetno in končno točko ter položaje nosilcev.`, items: [], tools: ['meter', 'laserski merilnik', 'vrvica', 'libela'], time: 45 },
    { genKey, n: 2, title: 'Montaža nosilcev', desc: `Namestite ${handrail ? 2 : 2} nosilca (stringer) dolžine ~${round(stairsLen + 300)} mm, izravnajte in sidrajte v podlago. NOSILNOST POTRDI POOBLAŠČENI INŽENIR.`, items: [{ name: 'Nosilci 50×200', qty: '2 kos' }, { name: 'Sidrni vijaki 8×80', qty: '4 kos' }], tools: ['vrtalnik', 'libela', 'kotnik'], time: 120 },
    { genKey, n: 3, title: 'Stopalne deske', desc: `Pritrdite ${treadPieces} kosov WPC desk z odmikom ${gap} mm in prednjim previsom ${overhang} mm. Vsako desko pritrdite z vijaki 5×60 v oba nosilca.`, items: [{ name: 'WPC stopalne deske', qty: `${treadPieces} kos` }, { name: 'Vijaki 5×60', qty: `${treadPieces * 4} kos` }], tools: ['vijačnik', 'dist. klinčki'], time: 150 },
    { genKey, n: 4, title: 'Čelne obloge in zaključni robovi', desc: `Namestite ${riserPieces} čelnih oblog in zaključne robove (nosing) na vsak pohod.`, items: [{ name: 'Čelne obloge', qty: `${riserPieces} kos` }, { name: 'Zaključni robovi', qty: `${n} kos` }], tools: ['vijačnik'], time: 90 },
    ...(handrail ? [{ genKey, n: 5, title: 'Ograja in oprijemalo', desc: `Montirajte stebriče in oprijemalo na višini ${STAIR_NORMS.handrailHeight} mm (za otroke tudi ${STAIR_NORMS.handrailHeightChild} mm). Preverite trdnost oprijema.`, items: [{ name: 'Stebriči 60×60', qty: `${postCount} kos` }, { name: 'Oprijemalo', qty: `${round(stairsLen / 1000, 1)} m` }], tools: ['vijačnik', 'libela'], time: 120 }] : []),
    { genKey, n: handrail ? 6 : 5, title: 'Kontrola', desc: 'Preverite stabilnost, enakomernost stopnic, oprijemalo in prehodnost. Geometrija NE nadomesti statičnega preverjanja.', items: [], tools: [], time: 20 },
  ];

  return {
    genKey, kind: 'stairs', name: o.name || 'Stopnice',
    params: o,
    model: finalizeModel(model),
    views: {
      'stair-plan': { ...plan }, 'stair-side': { ...side }, 'stair-front': { ...front }, 'stair-sect': { ...sect },
      'stair-fix': { ...dFix }, 'stair-stringer': { ...dStr }, 'stair-term': { ...dTerm },
    },
    components: compsOut,
    assembly,
    warnings,
    summary: {
      steps: n, riser: round(h, 1), tread: round(g), slopeDeg: round(slopeDeg, 1),
      runTotal: round(runTotal), width: W, height: H, stringers: 2,
      stringerLen: round(stairsLen + 300), treadPieces, riserPieces, postCount,
      boardsPerStep, comfort: round(2 * h + g), headroomAvailable: headroomAvailable != null ? round(headroomAvailable) : null,
      minOpening: round(minOpening),
    },
    reports: {
      fastening: `Stopalne deske: ${boardsPerStep} kos/stopnjo, pritrditev z vijaki 5×60 (2 na vsak nosilec). Čelne obloge: vijaki 4×35. Nosilci: sidranje 8×80, 2 sidri na nosilec.`,
      notes: [
        `Formule udobja: 2h+g = ${round(2 * h + g)} mm (priporočeno 600–650 mm).`,
        `Priporočeni razponi: h 120–175 mm, g ≥ 250 mm, naklon 20–45°, širina ≥ ${STAIR_NORMS.widthMin} mm.`,
        headroomAvailable != null ? `Ocena svetle višine: ${round(headroomAvailable)} mm (zahtevano ≥ ${STAIR_NORMS.headroomMin} mm).` : `Za preveritev svetle višine vnesite dolžino odprtine v stropu (priporočeno ≥ ${round(minOpening)} mm).`,
        DISCLAIMER,
      ],
    },
  };
}

// ---- Vezava obrazca ----
function val(id) { const e = document.getElementById(id); return e ? e.value : null; }
const formNum = (id, fallback = 0) => strictNumber(val(id)) ?? fallback;
function chk(id) { const e = document.getElementById(id); return e ? e.checked : true; }

export function stairsParamsFromForm() {
  return {
    name: val('s-name') || 'Stopnice',
    totalHeight: formNum('s-h', 2800),
    availableLength: formNum('s-len', 0),
    width: formNum('s-w', 1000),
    turn: val('s-turn') || 'straight',
    landing: chk('s-landing'),
    slope: formNum('s-slope', 0),
    openingL: formNum('s-opening', 0),
    floorThickness: formNum('s-floor', 200),
    wallOffset: formNum('s-wall', 0),
    startX: formNum('s-startx', 0),
    startY: formNum('s-starty', 0),
    handrail: chk('s-rail'),
    handrailSides: parseInt(val('s-rail-sides') || '1', 10),
    treadMode: val('s-tread') || 'boards',
    boardProfile: val('s-board') || 'wpc-deska-21x140',
    gap: formNum('s-gap', 5),
    overhang: formNum('s-overhang', 30),
  };
}

function showGen(gen, previewId, warnId, notesId) {
  const pv = document.getElementById(previewId);
  if (pv) pv.innerHTML = genPreviewSVG(gen, 'stair-side') + genPreviewSVG(gen, 'stair-plan');
  const w = document.getElementById(warnId);
  if (w) w.innerHTML = gen.warnings.map(x => `<div class="warn-box">${x.replace(/</g, '&lt;')}</div>`).join('') +
    `<div class="warn-box red"><b>Konstrukcijska nosilnost in varnost:</b> ${DISCLAIMER.split('Statične nosilnosti')[1] ? 'programska geometrija NE potrjuje nosilnosti in skladnosti z gradbenimi predpisi.' : ''} Potrditev statika je obvezna.</div>`;
  const n = document.getElementById(notesId);
  if (n) {
    const s = gen.summary;
    n.innerHTML = `Stopnic: <b>${s.steps}</b> · višina stopnice: <b>${dn(s.riser, 1)} mm</b> · pohod: <b>${dn(s.tread)} mm</b> · naklon: <b>${dn(s.slopeDeg, 1)}°</b> · skupna dolžina: <b>${dn(s.runTotal)} mm</b> · udobje 2h+g: <b>${dn(s.comfort)} mm</b>${(function(){ const est = estimateGenPrice(gen); return est ? ` · <span class='live-price'>material tega modula: <b>${String(est.total).replace('.', ',')} €</b> z DDV</span>` : ''; })()}` + proofHTML('stairs', s);
  }
}

function validateStairsForm() {
  const errors = validateFields([
    { id: 's-h', label: 'Skupna višina', min: 300, max: 20000, unit: 'mm' },
    { id: 's-w', label: 'Širina stopnic', min: 500, unit: 'mm' },
    { id: 's-len', label: 'Razpoložljiva dolžina', min: 0, optional: true, unit: 'mm' },
    { id: 's-slope', label: 'Naklon', min: 0, unit: '°' },
    { id: 's-opening', label: 'Dolžina odprtine', min: 0, optional: true, unit: 'mm' },
    { id: 's-floor', label: 'Debelina plošče', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 's-wall', label: 'Oddaljenost od sten', min: 0, unit: 'mm' },
    { id: 's-gap', label: 'Reža med deskami', min: 0, exclusiveMin: true, unit: 'mm' },
    { id: 's-overhang', label: 'Prednji previs', min: 0, unit: 'mm' },
  ]);
  const slope = strictNumber(val('s-slope'));
  if (slope != null && slope >= 90) errors.push({ id: 's-slope', message: 'Naklon mora biti manjši od 90°, da stopnišče ohrani pozitivno vodoravno globino.' });
  if (slope != null && slope > 0 && slope <= 5) errors.push({ id: 's-slope', message: 'Vrednosti 1–5° generator ne uporabi kot ročni naklon; vnesite 0 za samodejno ali kot nad 5°.' });
  return errors;
}

export function initStairs() {
  const refresh = () => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    showGen(stairsGeometry(stairsParamsFromForm()), 's-preview', 's-warnings', 's-notes');
  };
  for (const id of ['s-name', 's-h', 's-len', 's-w', 's-turn', 's-landing', 's-slope', 's-opening', 's-floor', 's-wall', 's-startx', 's-starty', 's-rail', 's-rail-sides', 's-tread', 's-board', 's-gap', 's-overhang']) {
    document.getElementById(id)?.addEventListener('input', refresh);
    document.getElementById(id)?.addEventListener('change', refresh);
  }
  const generateStairsNow = ({ printAfter = false } = {}) => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    const errors = validateStairsForm();
    presentValidationErrors('s-warnings', errors);
    if (errors.length) return false;
    const p = stairsParamsFromForm();
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const gen = stairsGeometry(p);
    setTimeout(() => window.setCalcStatus && window.setCalcStatus((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, (gen.model || []).length), 0);
    gen.params = p;
    applyGenerated(gen);
    try { window.dispatchEvent(new CustomEvent('roksal-fit', { detail: { view: 'stair-side' } })); } catch (e) { /* tiho */ }
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = printAfter
        ? 'Stopnice generirane – pripravljam ponudbeni paket (PDF)...'
        : `Stopnice generirane: ${gen.summary.steps} stopnic, ${gen.summary.treadPieces} kosov desk`;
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
  document.getElementById('s-generate')?.addEventListener('click', (event) => {
    const ok = generateStairsNow();
    if (!ok) { event.preventDefault(); event.stopImmediatePropagation(); }
  });
  document.getElementById('s-quote-pack')?.addEventListener('click', () => generateStairsNow({ printAfter: true }));
  document.getElementById('s-copy-summary')?.addEventListener('click', async () => {
    clearValidationMarks(document.querySelector('#tab-build .bsub-page.active'));
    const errors = validateStairsForm();
    presentValidationErrors('s-warnings', errors);
    if (errors.length) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = `Povzetek ni na voljo – ${errors[0].message || 'preveri vnos.'}`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4500); }
      return;
    }
    const p = stairsParamsFromForm();
    const gen = stairsGeometry(p);
    const s = gen.summary || {};
    const price = (typeof estimateGenPrice === 'function') ? estimateGenPrice({ ...gen, params: p }) : null;
    const priceTxt = price && price.total ? `\nOcena materiala: ${String(price.total).replace('.', ',')} € z DDV` : '';
    const lines = [
      `Povzetek ponudbe – Stopnice`,
      `Projekt: ${p.name || 'Stopnice'}`,
      `Višina: ${dn(p.totalHeight || 0)} mm, širina: ${dn(p.width || 0)} mm, število stopnic: ${s.steps || 0}`,
      `Gazišča: ${s.treadPieces || 0} kosov desk, korak: ${dn(s.rise || 0)} / ${dn(s.run || 0)} mm${priceTxt}`,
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
