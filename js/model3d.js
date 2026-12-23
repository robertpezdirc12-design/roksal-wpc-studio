// Parametrični 3D model: vsak konstrukcijski element je samostojen objekt s podatki
// (ime, material, mere L×W×H, profil/prerez, količina, položaj, orientacija, pritrditev,
// povezave, oznaka in številka kosa). Model nastane IZ ISTIH podatkov kot 2D risbe
// (generatorji ga izločijo skupaj z risbami) -> 2D in 3D se nikoli ne moreta raziti.
import { round, clamp, dist, bbox, uid } from './geometry.js';
import { state, profileById, applyGenerated, pushUndo, commit, bus } from './state.js';

// ---- materiali in barve ----
export const MATERIALS = {
  wpc: { label: 'WPC kompozit', color: [125, 155, 118] },
  jeklo: { label: 'Jeklo (cinkano)', color: [107, 125, 153] },
  aluminij: { label: 'Aluminij', color: [168, 180, 194] },
  beton: { label: 'Beton', color: [155, 155, 149] },
  les: { label: 'Les', color: [176, 141, 87] },
  vijak: { label: 'Nerjavno jeklo (pritrditev)', color: [192, 86, 63] },
  podlaga: { label: 'Obstoječa podlaga', color: [140, 140, 140] },
  drugo: { label: 'Drugo', color: [170, 170, 175] },
};
export function materialFor(profileId, role = '') {
  const p = profileById(profileId) || {};
  const k = p.kind || '';
  // Profili WoodCore (wc-*) v katalogu nimajo polja 'kind' - imajo pa
  // 'boardWidth' (deske) ali pa so po idu ocitno letve/ročaji/stebri.
  // Prej so zato vse terasne deske padle v material 'drugo' (siva), 3D pa
  // ni kazal izbranega odtenka. Zdaj jih prepoznamo po prerezu in imenu.
  const wcId = String(p.id || profileId || '');
  if (wcId.startsWith('wc-')) {
    if (role === 'substrate' || role === 'joist') return 'les';
    if (/steber|alu-cev/.test(wcId)) return 'aluminij';
    if (/rocaj|zakljucna|podlozna/.test(wcId)) return 'wpc';
    if (p.boardWidth || p.boardThick || role === 'board' || role === 'fascia') return 'wpc';
    return 'wpc';
  }
  if (k === 'screw' || k === 'clip' || k === 'anchor' && role !== 'footing') return 'vijak';
  if (k === 'anchor' || k === 'concrete' || role === 'footing') return 'beton';
  if ((p.id || '').startsWith('wpc')) return 'wpc';
  if ((p.id || '').startsWith('jeklo')) return 'jeklo';
  if ((p.id || '').startsWith('al-')) return 'aluminij';
  if ((p.id || '').includes('les') || k === 'board' && role === 'substrate') return 'les';
  return 'drugo';
}

const GEN_PREFIX = { fence: 'OG', wpcfence: 'OG', deck: 'TE', stairs: 'ST', facade: 'FA' };
const ROLE_PREFIX = {
  post: 'S', board: 'D', rail: 'N', counter: 'P', batten: 'L', handrail: 'R', gate: 'V',
  joist: 'N', pedestal: 'P', fascia: 'O', stringer: 'N', tread: 'D', riser: 'C',
  starter: 'O', finish: 'O', corner: 'O', flash: 'O', mesh: 'O', carrier: 'N',
  anchor: 'T', bracket: 'K', substrate: 'Z', 'base-plate': 'K', plate: 'D', step: 'D',
  base: 'B',
};

// ---- tovarna elementa ----
export function elBox(o) {
  return {
    id: o.id || uid('m3'),
    genKey: o.genKey || '',
    compId: o.compId || null,
    name: o.name || 'Element',
    material: o.material || materialFor(o.profileId, o.role),
    profileId: o.profileId || null,
    profile: o.profile || (profileById(o.profileId) || {}).name || '—',
    L: round(o.L || 1, 1), W: round(o.W || 1, 1), H: round(o.H || 1, 1),
    pieceLen: o.pieceLen != null ? round(o.pieceLen, 1) : null,   // dolžina kosa za razrez
    qty: o.qty || 1,
    pos: { x: round(o.pos.x, 1), y: round(o.pos.y, 1), z: round(o.pos.z, 1) },
    rot: { x: round(o.rot?.x || 0, 2), y: round(o.rot?.y || 0, 2), z: round(o.rot?.z || 0, 2) },
    fixing: o.fixing || '—',
    connections: [],
    tag: '', pieceNo: 0,
    role: o.role || 'drugo',
    region: o.region || 0,
    // Dejanski prerez profila (ce je znan). Neobvezno: 39 od 40 profilov
    // v Roksalu prereza nima, zato izvoz ostane pri kocki. Prenese se, da
    // 3D izvoz lahko izrise utore in luknje (P1-2).
    section: o.section || (o.profileId ? (profileById(o.profileId) || {}).section || null : null),
  };
}

// številke kosov: po komponentah zaporedno (S-01, D-01, …)
export function assignPieceNumbers(elements) {
  const counters = {};
  for (const e of elements) {
    const prefix = ROLE_PREFIX[e.role] || 'X';
    const key = (e.genKey || '') + '/' + prefix;
    counters[key] = (counters[key] || 0) + 1;
    e.pieceNo = counters[key];
    e.tag = `${GEN_PREFIX[e.genKey] || 'XX'}-${prefix}${String(e.pieceNo).padStart(2, '0')}`;
  }
  return elements;
}

// povezave: elementa sta povezana, če se njuna ovoja (AABB + toleranca) dotikata
export function buildConnections(elements, tol = 45) {
  const boxes = elements.map(e => aabb(e));
  for (let i = 0; i < elements.length; i++) {
    const found = [];
    for (let j = 0; j < elements.length; j++) {
      if (i === j) continue;
      const a = boxes[i], b = boxes[j];
      if (a.minx - tol <= b.maxx && a.maxx + tol >= b.minx &&
          a.miny - tol <= b.maxy && a.maxy + tol >= b.miny &&
          a.minz - tol <= b.maxz && a.maxz + tol >= b.minz) {
        found.push({ id: elements[j].id, d: dist(elements[i].pos, elements[j].pos) });
      }
    }
    found.sort((x, y) => x.d - y.d);
    // brez reza – dotikanje je simetrična relacija, povezave naj ostanejo simetrične
    elements[i].connections = found.map(f => f.id);
  }
  return elements;
}
export function aabb(e) {
  // osno usmerjena ovojnica zavrtene škatle (natančna: vrhovi)
  const pts = boxCorners(e);
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y), zs = pts.map(p => p.z);
  return { minx: Math.min(...xs), maxx: Math.max(...xs), miny: Math.min(...ys), maxy: Math.max(...ys), minz: Math.min(...zs), maxz: Math.max(...zs) };
}
export function boxCorners(e) {
  const { x, y, z } = e.pos;
  const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
  const local = [
    { x: -hx, y: -hy, z: -hz }, { x: hx, y: -hy, z: -hz }, { x: hx, y: hy, z: -hz }, { x: -hx, y: hy, z: -hz },
    { x: -hx, y: -hy, z: hz }, { x: hx, y: -hy, z: hz }, { x: hx, y: hy, z: hz }, { x: -hx, y: hy, z: hz },
  ];
  return local.map(p => {
    const r = applyEuler(p, e.rot);
    return { x: x + r.x, y: y + r.y, z: z + r.z };
  });
}
export function applyEuler(p, rot) {
  const rx = (rot?.x || 0) * Math.PI / 180, ry = (rot?.y || 0) * Math.PI / 180, rz = (rot?.z || 0) * Math.PI / 180;
  let { x, y, z } = p;
  // vrstni red Z → Y → X
  let c = Math.cos(rz), s = Math.sin(rz);
  [x, y] = [x * c - y * s, x * s + y * c];
  c = Math.cos(ry); s = Math.sin(ry);
  [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(rx); s = Math.sin(rx);
  [y, z] = [y * c - z * s, y * s + z * c];
  return { x, y, z };
}

// ---- eksplozijski pogled: vektorji razstavljanja po vlogah ----
export function explodeVector(e, center) {
  const up = { x: 0, y: 0, z: 1 };
  const radial = { x: e.pos.x - center.x, y: e.pos.y - center.y, z: 0 };
  const rl = Math.hypot(radial.x, radial.y) || 1;
  const r = { x: radial.x / rl, y: radial.y / rl, z: 0 };
  const byRole = {
    post: { x: 0, y: 0, z: -1 }, stringer: { x: 0, y: 0, z: -1 }, pedestal: { x: 0, y: 0, z: -1.4 },
    board: { x: r.x * 0.3, y: r.y * 0.3, z: 1.2 }, tread: { x: 0, y: 0, z: 1.2 }, riser: { x: r.x, y: r.y, z: 0.4 },
    rail: { x: r.x * 1.1, y: r.y * 1.1, z: 0.2 }, joist: { x: r.x * 1.1, y: r.y * 1.1, z: 0.2 },
    counter: { x: r.x * 0.6, y: r.y * 0.6, z: -0.6 }, batten: { x: r.x * 1.3, y: r.y * 1.3, z: 0.2 },
    handrail: { x: 0, y: 0, z: 1.8 }, fascia: { x: r.x * 1.6, y: r.y * 1.6, z: -0.3 },
    gate: { x: r.x * 1.5, y: r.y * 1.5, z: 0.2 }, anchor: { x: 0, y: 0, z: -1.8 },
    substrate: { x: 0, y: 0, z: -2.2 }, bracket: { x: r.x * 1.4, y: r.y * 1.4, z: 0 },
  };
  const v = byRole[e.role] || { x: r.x * 0.8, y: r.y * 0.8, z: 0.6 };
  return { x: v.x + up.x * 0.001, y: v.y, z: v.z };
}

// ---- 3D izris (mali programski izrisovalnik na canvas 2D) ----
export function fitCameraDistance(diagonal, aspect, wideFactor = 2.4, minDistance = 3000, narrowFactor = 4, canvasCssWidth = 600) {
  const d = Number.isFinite(+diagonal) ? Math.max(0, +diagonal) : 0;
  const a = Number.isFinite(+aspect) ? +aspect : 1;
  const widthScale = Math.max(1, 600 / Math.max(260, Number(canvasCssWidth) || 600));
  return Math.max(minDistance, d * (a < 1.2 ? narrowFactor : wideFactor) * widthScale);
}

export function makeCamera({ az = 35, el = 28, dist = 26000, target = { x: 0, y: 0, z: 0 }, f = 2200 } = {}) {
  return { az, el, dist, target, f };
}
export function projector(cam, w, h) {
  const azR = cam.az * Math.PI / 180, elR = cam.el * Math.PI / 180;
  const ca = Math.cos(azR), sa = Math.sin(azR), ce = Math.cos(elR), se = Math.sin(elR);
  return (p) => {
    const dx = p.x - cam.target.x, dy = p.y - cam.target.y, dz = p.z - cam.target.z;
    // vrtenje okoli Z (azimut), nato okoli X (dvig)
    const x1 = ca * dx - sa * dy;
    const y1 = sa * dx + ca * dy;
    const z1 = dz;
    const y2 = ce * y1 - se * z1;
    const z2 = se * y1 + ce * z1;
    const depth = y2;
    const s = cam.f / Math.max(400, cam.dist - y2);
    return { x: w / 2 + x1 * s, y: h / 2 - z2 * s, depth, s };
  };
}

const FACE_IDX = [
  [0, 3, 2, 1], // spodaj (-Z)
  [4, 5, 6, 7], // zgoraj (+Z)
  [0, 1, 5, 4], // spredaj (-Y)
  [2, 3, 7, 6], // zadaj (+Y)
  [1, 2, 6, 5], // desno (+X)
  [3, 0, 4, 7], // levo (-X)
];

export function renderModel(ctx, w, h, scene) {
  const { elements, cam, hidden = new Set(), selected = null, highlight = [], explode = 0, dimOthers = false, grid = true, hover = null, sky = null, shadows = true } = scene;
  // RENTGEN: prozorne zgornje plasti (deske), da se vidi podkonstrukcija.
  // Brez tega stranka pri terasi vidi le vrhnjo ploskev, letve in podnozja
  // pa so skriti pod deskami - natanko to je bilo v porocilu pogresano.
  const xray = Array.isArray(scene.xrayRoles) ? scene.xrayRoles : [];
  // nebo z mehkim gradientom (profesionalni videz ogledovalnika)
  // WebGL način: sceno (nebo/mreža/sence/ploskve) riše webgl3d, 2D ostane le za HUD
  const mainInert = typeof document !== 'undefined' && !!document.querySelector('main')?.hasAttribute('inert');
  const glCanvas = (!mainInert && typeof document !== 'undefined') ? document.getElementById('m3-gl') : null;
  const glOk = !!(glCanvas && (glCanvas._glOk ?? (glCanvas._glOk = (() => {
    try {
      return !!glCanvas.getContext('webgl', { antialias: true, alpha: true, depth: true, premultipliedAlpha: false, preserveDrawingBuffer: true })
        || !!glCanvas.getContext('experimental-webgl', { antialias: true, alpha: true, depth: true, preserveDrawingBuffer: true });
    } catch (e) { return false; }
  })())));
  const useGL = glOk && !scene.flat;
  const glParts = useGL ? { sky: sky || ['#dde5ef', '#f4f6fa'], grid: [], shadows: [], faces: [] } : null;
  if (useGL) {
    ctx.clearRect(0, 0, w, h);
  } else {
    if (sky) {
      const gr = ctx.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, sky[0]);
      gr.addColorStop(1, sky[1]);
      ctx.fillStyle = gr;
    } else {
      ctx.fillStyle = '#eef1f4';
    }
    ctx.fillRect(0, 0, w, h);
  }
  const project = projector(cam, w, h);
  const hasBelowGround = elements.some(e => !hidden.has(e.id) && e.role === 'post' && (e.pos.z - e.H / 2) < -20);
  // tla (polprosojna ravnina z=0 pri ograjah vkopanih v tla, da se loči podzemni del stebra)
  if (grid) {
    const gc = scene.gridCenter || { x: 0, y: 0 };
    const step = 1000, n = 12;
    if (hasBelowGround) {
      const gPts = [
        project({ x: gc.x - n * step, y: gc.y - n * step, z: 0 }),
        project({ x: gc.x + n * step, y: gc.y - n * step, z: 0 }),
        project({ x: gc.x + n * step, y: gc.y + n * step, z: 0 }),
        project({ x: gc.x - n * step, y: gc.y + n * step, z: 0 }),
      ];
      if (glParts) {
        glParts.shadows.push({ pts: gPts, color: '#cbd5e1', alpha: 0.28 });
      } else {
        ctx.save();
        ctx.beginPath();
        gPts.forEach((p, idx) => idx ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.closePath();
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = 'rgb(203,213,225)';
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.strokeStyle = '#d3d9e0';
    ctx.lineWidth = 1;
    for (let i = -n; i <= n; i++) {
      const a = project({ x: gc.x + i * step, y: gc.y - n * step, z: 0 });
      const b = project({ x: gc.x + i * step, y: gc.y + n * step, z: 0 });
      const c = project({ x: gc.x - n * step, y: gc.y + i * step, z: 0 });
      const d = project({ x: gc.x + n * step, y: gc.y + i * step, z: 0 });
      if (glParts) {
        glParts.grid.push({ a, b, color: '#d3d9e0', w: 1 }, { a: c, b: d, color: '#d3d9e0', w: 1 });
      } else {
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
      }
    }
  }
  // mehke sence na tleh (svetloba od zgoraj-levo) – dajo modelu globino
  if (shadows && !scene.flat) {
    ctx.save();
    for (const e of elements) {
      if (hidden.has(e.id) || e.role === 'substrate') continue;
      const ex = explode ? explodeVector(e, scene.center || { x: 0, y: 0, z: 0 }) : { x: 0, y: 0, z: 0 };
      const pos = { x: e.pos.x + ex.x * explode, y: e.pos.y + ex.y * explode, z: e.pos.z + ex.z * explode };
      const lift = Math.max(0, pos.z + e.H / 2);
      const off = lift * 0.16; // daljša senca za višje elemente
      const corners = boxCorners({ ...e, pos: { x: pos.x, y: pos.y, z: 0 }, H: 0.01 });
      const pts = corners.slice(0, 4).map((c, i) => project({ x: c.x + off * 0.6, y: c.y + off * 0.6, z: 0.5 }));
      if (glParts) {
        glParts.shadows.push({ pts, color: 'rgb(30,42,62)', alpha: 0.1 });
      } else {
        ctx.beginPath();
        pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.closePath();
        ctx.fillStyle = 'rgb(30,42,62)';
        ctx.globalAlpha = 0.09;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }
  // obrazi vseh elementov, sortirani po globini (slikarski algoritem);
  // podlaga (substrat) se izriše kot ozadje – sicer bi jo veliki obrazi zmotno prekrili
  const faces = [];
  const bgFaces = [];
  for (const e of elements) {
    if (hidden.has(e.id)) continue;
    const ex = explode ? explodeVector(e, scene.center || { x: 0, y: 0, z: 0 }) : { x: 0, y: 0, z: 0 };
    const pos = { x: e.pos.x + ex.x * explode, y: e.pos.y + ex.y * explode, z: e.pos.z + ex.z * explode };
    const corners = boxCorners({ ...e, pos });
    const verts = corners.map(project);
    // colorOverride: kategorija lahko vsili barvo dolocenemu materialu
    // (npr. terasa naj kaze odtenek, ki ga je stranka izbrala).
    const base = (scene.colorOverride && scene.colorOverride[e.material]) || MATERIALS[e.material]?.color || MATERIALS.drugo.color;
    const isBg = e.role === 'substrate';
    for (const fi of FACE_IDX) {
      const v = fi.map(i => verts[i]);
      // normala v projiciranem prostoru za odločanje o vidnosti
      const ax = v[1].x - v[0].x, ay = v[1].y - v[0].y;
      const bx = v[2].x - v[0].x, by = v[2].y - v[0].y;
      const crossZ = ax * by - ay * bx;
      if (crossZ >= 0) continue; // zadnji obrazi (y na platnu je obrnjen navzdol, zato je zunanja normala < 0)
      const depth = (v[0].depth + v[1].depth + v[2].depth + v[3].depth) / 4;
      // senčenje po legi obraza
      const world = fi.map(i => corners[i]);
      const nrm = faceNormal(world);
      const light = Math.max(0, nrm.x * -0.4 + nrm.y * -0.6 + nrm.z * 0.7);
      const k = 0.52 + 0.48 * light;
      const isHi = highlight.includes(e.id);
      const isSel = selected === e.id;
      const isHov = hover === e.id;
      const dimmed = dimOthers && !isHi && !isSel && !isBg && !isHov;
      const clamp255 = (v) => Math.max(0, Math.min(255, v));
      const col = isSel ? [70, 120, 220] : isHi ? [230, 140, 40] : isHov ? [clamp255(base[0] * 0.75 + 80), clamp255(base[1] * 0.75 + 80), clamp255(base[2] * 0.75 + 80)] : base;
      const xr = xray.includes(e.role);
      const face = {
        depth, pts: v.map(p => ({ x: p.x, y: p.y })),
        fill: `rgb(${Math.round(col[0] * k * (dimmed ? 0.55 : 1))},${Math.round(col[1] * k * (dimmed ? 0.55 : 1))},${Math.round(col[2] * k * (dimmed ? 0.55 : 1))})`,
        stroke: isSel || isHi ? '#24406e' : isHov ? '#0e7490' : 'rgba(40,50,65,0.35)',
        alpha: xr ? 0.22 : 1,
        role: e.role || '',
      };
      (isBg ? bgFaces : faces).push(face);
    }
  }
  const paint = (f) => {
    ctx.beginPath();
    f.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath();
    ctx.globalAlpha = f.alpha != null ? f.alpha : 1;
    ctx.fillStyle = f.fill;
    ctx.fill();
    // Pri rentgenu ne risemo obrob - sicer prozorna deska izgleda polna.
    if (f.alpha == null || f.alpha > 0.9) {
      ctx.strokeStyle = f.stroke;
      ctx.lineWidth = (f.stroke === '#24406e' || f.stroke === '#0e7490') ? 1.6 : 0.7;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  // Deterministično ločevanje slojev: v normalnem 3D pogledu morajo deske/obrobe
  // vedno prekriti podkonstrukcijo (tudi kadar painterjev "povprečni depth" zavaja).
  // V rentgenskem načinu (xrayRoles vsebuje 'board') obdržimo globinsko sortiranje,
  // da prosojne deske razkrijejo letve/podnožja.
  const ROLE_LAYER = {
    substrate: 0, anchor: 0,
    pedestal: 1, footing: 1,
    post: 2, beam: 2, stringer: 2, brace: 2, wall: 2,
    joist: 3, counter: 3, batten: 3, nogging: 3, ledger: 3, sleeper: 3,
    rail: 4, frame: 4, infill: 4,
    tread: 5, riser: 5,
    board: 6, decking: 6, panel: 6, slat: 6, plank: 6,
    fascia: 7, cladding: 7, gate: 7, skirt: 7, trim: 7,
    handrail: 8, cap: 8, nosing: 8,
  };
  const xrayActive = xray.includes('board');
  const roleLayer = (r) => (ROLE_LAYER[r] ?? 4);
  const byDepth = (a, b) => b.depth - a.depth;
  const byLayerThenDepth = (a, b) => (roleLayer(a.role) - roleLayer(b.role)) || (b.depth - a.depth);
  const sortFaces = xrayActive ? byDepth : byLayerThenDepth;
  bgFaces.sort(sortFaces);
  faces.sort(sortFaces);
  if (glParts) {
    // WebGL: globinska slika ploskev + ozadje v enem prehodu (sence/mreža/nebo zgoraj)
    glParts.faces.push(...bgFaces, ...faces);
    import('./webgl3d.js').then(({ drawSceneGL }) => {
      drawSceneGL(glCanvas, glParts, w, h, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    }).catch(() => { /* rezerva: brez slike – preklop nazaj ob naslednjem izrisu */ });
  } else {
    for (const f of bgFaces) paint(f);
    for (const f of faces) paint(f);
  }
  return faces.length + bgFaces.length;
}
function faceNormal(pts) {
  const a = pts[0], b = pts[1], c = pts[2];
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  const n = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
  const l = Math.hypot(n.x, n.y, n.z) || 1;
  return { x: n.x / l, y: n.y / l, z: n.z / l };
}

// Mapiranje koordinat CSS-piksla v dejanske ločljivosti platna (tudi DPR/Retina).
export function canvasPointToPixels(clientX, clientY, rect, width, height) {
  const r = rect || { left: 0, top: 0, width, height };
  return {
    x: (clientX - r.left) * width / (r.width || width || 1),
    y: (clientY - r.top) * height / (r.height || height || 1),
  };
}

function convexHull2D(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length <= 2) return sorted;
  const cross = (o, a, b) => (a.x-o.x)*(b.y-o.y) - (a.y-o.y)*(b.x-o.x);
  const lower = [], upper = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}
function distanceToSegment(px, py, a, b) {
  const dx=b.x-a.x, dy=b.y-a.y, d2=dx*dx+dy*dy;
  const t=d2 ? Math.max(0,Math.min(1,((px-a.x)*dx+(py-a.y)*dy)/d2)) : 0;
  return Math.hypot(px-(a.x+t*dx),py-(a.y+t*dy));
}
function pointInConvexHull(x, y, hull, tolerance = 4) {
  if (!hull.length) return false;
  if (hull.length === 1) return Math.hypot(x-hull[0].x,y-hull[0].y) <= tolerance;
  if (hull.length === 2) return distanceToSegment(x,y,hull[0],hull[1]) <= tolerance;
  let inside = true;
  for (let i=0;i<hull.length;i++) {
    const a=hull[i], b=hull[(i+1)%hull.length];
    const cross=(b.x-a.x)*(y-a.y)-(b.y-a.y)*(x-a.x);
    if (cross < 0) inside = false;
    if (distanceToSegment(x,y,a,b) <= tolerance) return true;
  }
  return inside;
}

// izbira elementa: samo projicirana geometrija (z minimalnim 4px hit area), ne središčni krog.
export function pickElement(elements, cam, w, h, mx, my, hidden = new Set(), explode = 0, center = null, xrayActive = false) {
  const project = projector(cam, w, h);
  const layers = { substrate:0, anchor:0, pedestal:1, footing:1, post:2, beam:2, stringer:2, brace:2, wall:2, joist:3, counter:3, batten:3, nogging:3, ledger:3, sleeper:3, rail:4, frame:4, infill:4, tread:5, riser:5, board:6, decking:6, panel:6, slat:6, plank:6, fascia:7, cladding:7, gate:7, skirt:7, trim:7, handrail:8, cap:8, nosing:8 };
  const faces = [], explodeCenter = center || { x:0,y:0,z:0 };
  for (const e of elements) {
    if (hidden.has(e.id)) continue;
    const ex = explode ? explodeVector(e, explodeCenter) : {x:0,y:0,z:0};
    const pos = {x:e.pos.x+ex.x*explode,y:e.pos.y+ex.y*explode,z:e.pos.z+ex.z*explode};
    const corners = boxCorners({...e,pos}), projected = corners.map(project);
    for (const indices of FACE_IDX) {
      const pts = indices.map(i=>projected[i]);
      const crossZ=(pts[1].x-pts[0].x)*(pts[2].y-pts[0].y)-(pts[1].y-pts[0].y)*(pts[2].x-pts[0].x);
      if(crossZ>=0) continue;
      const depth=pts.reduce((s,p)=>s+p.depth,0)/pts.length;
      faces.push({e,depth,role:e.role||'',hull:convexHull2D(pts)});
    }
  }
  faces.sort((a,b)=> (xrayActive ? 0 : ((layers[a.role]??4)-(layers[b.role]??4))) || (b.depth-a.depth));
  for(let i=faces.length-1;i>=0;i--) if(pointInConvexHull(mx,my,faces[i].hull,4)) return faces[i].e;
  return null;
}

// zaključna obdelava modela: številke kosov + povezave
export function finalizeModel(m) { return buildConnections(assignPieceNumbers(m)); }

// model center / bbox (z izračunamo ročno, bbox v geometry.js pokriva le x/y)
export function modelBBox(elements) {
  const pts = elements.flatMap(e => boxCorners(e));
  const bb = bbox(pts);
  if (!bb) return null;
  const zs = pts.map(p => p.z);
  return { ...bb, minz: Math.min(...zs), maxz: Math.max(...zs) };
}
export function modelCenter(elements) {
  const bb = modelBBox(elements);
  return bb ? { x: (bb.minx + bb.maxx) / 2, y: (bb.miny + bb.maxy) / 2, z: (bb.minz + bb.maxz) / 2 } : { x: 0, y: 0, z: 0 };
}

// ================= UPORABNIŠKI VMESNIK 3D =================
let m3Rendered = false;
const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const ui = {
  cam: makeCamera(), hidden: new Set(), selected: null, highlight: [],
  explode: 0, filter: 'all', drag: null, ready: false,
  measureMode: false, measure: null, measureResult: null,
  clipAxis: 'none', clipPct: 100,
};

export function allModelElements() {
  const out = [];
  for (const [genKey, m] of Object.entries(state.models || {})) {
    for (const e of m.elements) out.push(e);
  }
  return out;
}
function visibleElements() {
  const base = allModelElements().filter(e => (ui.filter === 'all' || e.genKey === ui.filter));
  if (!ui.clipAxis || ui.clipAxis === 'none' || ui.clipPct >= 100 || !base.length) return base;
  const ax = ui.clipAxis;
  let mn = Infinity, mx = -Infinity;
  for (const e of base) {
    const v = e.pos?.[ax] ?? 0;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  if (!isFinite(mn) || mx <= mn) return base;
  const limit = mn + (mx - mn) * (Math.max(2, ui.clipPct) / 100);
  return base.filter(e => (e.pos?.[ax] ?? 0) <= limit);
}

const ROLE_LABELS = {
  post: 'Stebri', board: 'Deske/obloge', rail: 'Nosilci/letev', carrier: 'Nosilci', handrail: 'Ročaji',
  gate: 'Vrata', base: 'Sokl/podzidek', footing: 'Temelji', joist: 'Legarji/nosilci', batten: 'Letve',
  counter: 'Kontraletve', pedestal: 'Podnožja', substrate: 'Podlaga', bracket: 'Kotniki',
  starter: 'Začetni profili', finish: 'Zaključni profili', corner: 'Vogalni elementi', trim: 'Obrobe',
  cap: 'Pokrovi', frame: 'Okvirji', infill: 'Polnila', beam: 'Nosilci', brace: 'Oporniki',
  fascia: 'Zaključne letve', tread: 'Pohodne plošče', riser: 'Čelnice', stringer: 'Policniki',
  anchor: 'Sidra', screw: 'Vijaki', clip: 'Sponke', panel: 'Paneli', flashing: 'Obrobe',
  mesh: 'Mrežica', other: 'Drugo'
};

export function render3DLegend() {
  if (typeof document === 'undefined') return;
  const body = document.getElementById('m3-legend-body');
  if (!body) return;
  const els = visibleElements().filter(e => !ui.hidden.has(e.id));
  const matCounts = new Map();
  const roleCounts = new Map();
  for (const e of els) {
    const m = e.material || 'drugo';
    matCounts.set(m, (matCounts.get(m) || 0) + 1);
    const r = e.role || 'other';
    roleCounts.set(r, (roleCounts.get(r) || 0) + 1);
  }
  const matRows = [...matCounts.entries()].sort((a,b)=>b[1]-a[1]).map(([k, n]) => {
    const m = MATERIALS[k] || MATERIALS.drugo;
    const c = m.color || [170,170,175];
    return `<div style="display:flex;align-items:center;gap:6px;margin:2px 0"><span style="display:inline-block;width:10px;height:10px;background:rgb(${c.join(',')});border-radius:2px;flex:0 0 10px"></span><span style="flex:1">${m.label || k}</span><span style="color:#64748b">${n}</span></div>`;
  }).join('');
  const topRoles = [...roleCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 6);
  const roleRows = topRoles.map(([k,n]) => `<span style="display:inline-block;margin:2px 4px 0 0;padding:1px 6px;border:1px solid var(--line);border-radius:999px;background:#f8fafc">${ROLE_LABELS[k] || k}: <b>${n}</b></span>`).join('');
  body.innerHTML = `
    <div style="margin-bottom:6px">${matRows || '<div class="muted">Ni vidnih elementov.</div>'}</div>
    <div style="font-weight:600;margin:6px 0 2px">Vidne vloge</div>
    <div>${roleRows || '<span class="muted">—</span>'}</div>
    <div class="muted" style="margin-top:6px">Skupaj vidnih: <b>${els.length}</b>${ui.hidden.size ? ` · skritih: ${ui.hidden.size}` : ''}${ui.clipAxis !== 'none' && ui.clipPct < 100 ? ` · prerez: ${ui.clipAxis.toUpperCase()} ${ui.clipPct}%` : ''}</div>
  `;
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || (typeof Element !== 'undefined' && !(t instanceof Element)) || t.id !== 'm3-legend-toggle') return;
    const body = document.getElementById('m3-legend-body');
    if (!body) return;
    const hidden = body.style.display === 'none';
    body.style.display = hidden ? '' : 'none';
    t.textContent = hidden ? 'Skrij' : 'Pokaži';
  });
}

export function refreshModel3D() {
  renderTree();
  renderData();
  render3DLegend();
  if (ui.resize) ui.resize(); else draw3D();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { if (ui.resize) ui.resize(); });
  setTimeout(() => { if (ui.resize) ui.resize(); }, 60);
}

// izolacija: prikaže le izbrani element (in sosednje iste komponente)
export function isolateElement(id) {
  const e = allModelElements().find(x => x.id === id);
  if (!e) return;
  ui.hidden.clear();
  for (const x of allModelElements()) {
    if (x.id !== id && x.compId !== e.compId) ui.hidden.add(x.id);
  }
  renderTree(); draw3D();
}
export function hideElement(id) { ui.hidden.add(id); renderTree(); draw3D(); }
export function showAllElements() { ui.hidden.clear(); renderTree(); draw3D(); }

// prečna izbira: element v 3D osvetli vrstico kosovnice in obratno
export function highlightBomRow(compId) {
  if (typeof document === 'undefined' || !compId) return;
  document.querySelectorAll('#bom-tbody tr').forEach(tr => tr.classList.remove('row-sel'));
  const row = document.querySelector(`#bom-tbody tr[data-comp="${compId}"]`);
  if (row) {
    row.classList.add('row-sel');
    if (row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  }
}
export function focusBomRow(compId) {
  const els = allModelElements().filter(e => e.compId === compId);
  document.querySelector('.tab-btn[data-tab="model"]')?.click();
  setTimeout(() => {
    if (!els.length) { refreshModel3D(); return; }
    selectElement(els[0].id);
    ui.cam.target = { x: els[0].pos.x, y: els[0].pos.y, z: els[0].pos.z };
    ui.cam.dist = Math.max(1500, Math.max(els[0].L, els[0].W, els[0].H) * 8);
    draw3D();
  }, 80);
}

export function initModel3D() {
  bus.on('m3-isolate', (id) => isolateElement(id));
  bus.on('m3-hide', (id) => hideElement(id));
  bus.on('m3-showall', () => showAllElements());
  const canvas = document.getElementById('m3-canvas');
  if (!canvas) return;
  ui.ready = true;
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    const r = canvas.parentElement.getBoundingClientRect();
    if (r.width >= 20 && r.height >= 20) {
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      canvas.style.width = '100%';
      canvas.style.height = '100%';
    } else if (!canvas.width || !canvas.height) {
      canvas.width = 600;
      canvas.height = 420;
    }
    draw3D();
  };
  ui.resize = resize;
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();

  // rotacija / premik / približanje
  canvas.addEventListener('pointerdown', (ev) => {
    const r = canvas.getBoundingClientRect();
    ui.drag = { mode: ev.button === 0 ? 'orbit' : 'pan', x: ev.clientX, y: ev.clientY, az: ui.cam.az, el: ui.cam.el, tx: ui.cam.target.x, ty: ui.cam.target.y };
    canvas.setPointerCapture?.(ev.pointerId);
    if (ev.button === 0 && !ev.shiftKey) {
      // klik za izbiro (brez vlečenja)
      ui.drag.click = { x: ev.clientX - r.left, y: ev.clientY - r.top, t: Date.now() };
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!ui.drag) {
      // osvetlitev pod miško (brez posega v izbiro)
      const r = canvas.getBoundingClientRect();
      const hit = pickAt3D(ev.clientX - r.left, ev.clientY - r.top);
      const id = hit ? hit.id : null;
      canvas.style.cursor = id ? 'pointer' : 'default';
      if (id !== (ui.hover || null)) {
        ui.hover = id;
        bus.emit('comp-hover', hit ? (hit.compId || null) : null);
        draw3D();
      }
      return;
    }
    const dx = ev.clientX - ui.drag.x, dy = ev.clientY - ui.drag.y;
    if (ui.drag.mode === 'orbit') {
      ui.cam.az = ui.drag.az + dx * 0.45;
      ui.cam.el = clamp(ui.drag.el + dy * 0.35, -89, 89);
    } else {
      const k = ui.cam.dist / 1600;
      ui.cam.target.x = ui.drag.tx - dx * k * Math.cos(ui.cam.az * Math.PI / 180);
      ui.cam.target.y = ui.drag.ty + dx * k * Math.sin(ui.cam.az * Math.PI / 180) - dy * k * 0.2;
    }
    if (Math.abs(dx) + Math.abs(dy) > 6 && ui.drag.click) ui.drag.click = null;
    draw3D();
  });
  canvas.addEventListener('pointerup', (ev) => {
    const r = canvas.getBoundingClientRect();
    if (ui.drag && ui.drag.click) {
      const els = visibleElements();
      const el = pickElement(els, ui.cam, canvas.clientWidth, canvas.clientHeight, ui.drag.click.x, ui.drag.click.y, ui.hidden,
        ui.explode / 100 * Math.max(1500, ui.cam.dist * 0.13), els.length ? modelCenter(els) : { x: 0, y: 0, z: 0 });
      if (ui.measureMode) {
        handleMeasureClick(el);
      } else {
        selectElement(el ? el.id : null);
      }
    }
    ui.drag = null;
  });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    ui.cam.dist = clamp(ui.cam.dist * Math.exp(ev.deltaY * 0.0012), 800, 400000);
    draw3D();
  }, { passive: false });

  // kontrolniki
  document.getElementById('m3-explode')?.addEventListener('input', (ev) => {
    ui.explode = +ev.target.value;
    document.getElementById('m3-explode-val').textContent = ui.explode + ' %';
    draw3D();
  });
  document.getElementById('m3-clip-axis')?.addEventListener('change', (ev) => {
    ui.clipAxis = ev.target.value || 'none';
    draw3D();
  });
  bus.on('comp-hover', (compId) => {
    const next = compId ? allModelElements().filter(e => e.compId === compId).map(e => e.id) : [];
    ui.highlight = next;
    if (document.getElementById('tab-model')?.classList.contains('active')) draw3D();
  });
  document.getElementById('m3-clip')?.addEventListener('input', (ev) => {
    ui.clipPct = +ev.target.value;
    const lbl = document.getElementById('m3-clip-val');
    if (lbl) lbl.textContent = ui.clipPct + ' %';
    if (ui.clipAxis === 'none' && ui.clipPct < 100) {
      ui.clipAxis = 'x';
      const sel = document.getElementById('m3-clip-axis');
      if (sel) sel.value = 'x';
    }
    draw3D();
  });
  document.getElementById('m3-filter')?.addEventListener('change', (ev) => {
    ui.filter = ev.target.value;
    ui.selected = null;
    renderTree();
    renderData();
    draw3D();
  });
  document.getElementById('m3-reset')?.addEventListener('click', () => {
    fitCamera();
    ui.explode = 0;
    ui.clipAxis = 'none';
    ui.clipPct = 100;
    const sl = document.getElementById('m3-explode');
    if (sl) sl.value = 0;
    document.getElementById('m3-explode-val').textContent = '0 %';
    const cAx = document.getElementById('m3-clip-axis');
    if (cAx) cAx.value = 'none';
    const cSl = document.getElementById('m3-clip');
    if (cSl) cSl.value = 100;
    const cVal = document.getElementById('m3-clip-val');
    if (cVal) cVal.textContent = '100 %';
    ui.hidden.clear();
    renderTree();
    draw3D();
  });
  document.getElementById('m3-measure')?.addEventListener('click', () => {
    ui.measureMode = !ui.measureMode;
    ui.measure = null;
    ui.measureResult = null;
    ui.highlight = [];
    const btn = document.getElementById('m3-measure');
    if (btn) {
      btn.classList.toggle('primary', ui.measureMode);
      btn.setAttribute('aria-pressed', ui.measureMode ? 'true' : 'false');
    }
    const out = document.getElementById('m3-measure-out');
    if (out) out.textContent = ui.measureMode
      ? 'Način merjenja: kliknite prvi element, nato drugi.'
      : 'Merjenje izklopljeno.';
    draw3D();
  });
  document.getElementById('m3-measure-clear')?.addEventListener('click', () => clearMeasure());
  document.getElementById('m3-showall')?.addEventListener('click', () => {
    ui.hidden.clear();
    renderTree();
    draw3D();
  });
  document.getElementById('m3-hide-fasteners')?.addEventListener('click', () => {
    for (const e of visibleElements()) if (e.material === 'vijak') ui.hidden.add(e.id);
    renderTree();
    draw3D();
  });
  const preset = (az, elv) => {
    ui.cam.az = az; ui.cam.el = elv;
    fitCamera();
    draw3D();
  };
  document.querySelectorAll('[data-vc]').forEach(f => f.addEventListener('click', () => {
    const [az, elv] = f.dataset.vc.split(',').map(Number);
    preset(az, elv);
  }));
  document.getElementById('m3-view-iso')?.addEventListener('click', () => preset(32, 26));
  document.getElementById('m3-view-top')?.addEventListener('click', () => preset(0, 88));
  document.getElementById('m3-view-front')?.addEventListener('click', () => preset(0, 4));
  document.getElementById('m3-focus-sel')?.addEventListener('click', () => {
    const e = allModelElements().find(x => x.id === ui.selected);
    if (e) {
      ui.cam.target = { x: e.pos.x, y: e.pos.y, z: e.pos.z };
      ui.cam.dist = Math.max(1200, Math.max(e.L, e.W, e.H) * 6);
      draw3D();
    }
  });

  let m3Timer = null;
  bus.on('change', () => {
    if (!ui.ready) return;
    if (!el('tab-model')?.classList.contains('active') && m3Rendered) return;
    clearTimeout(m3Timer);
    m3Timer = setTimeout(() => { renderTree(); renderData(); draw3D(); }, 80);
  });
  fitCamera();
  renderTree();
  renderData();
  draw3D();
}

export function fitCamera() {
  const els = visibleElements();
  if (!els.length) return;
  const bb = modelBBox(els);
  const c = modelCenter(els);
  ui.cam.target = c;
  const canvas = document.getElementById('m3-canvas');
  const w = Math.max(300, canvas?.clientWidth || 900);
  const h = Math.max(240, canvas?.clientHeight || 540);
  const padL = 44, padR = Math.min(112, Math.round(w * 0.16)), padT = 68, padB = 38;
  const usableW = Math.max(120, w - padL - padR);
  const usableH = Math.max(120, h - padT - padB);
  const corners = [
    { x: bb.minx, y: bb.miny, z: bb.minz }, { x: bb.maxx, y: bb.miny, z: bb.minz },
    { x: bb.maxx, y: bb.maxy, z: bb.minz }, { x: bb.minx, y: bb.maxy, z: bb.minz },
    { x: bb.minx, y: bb.miny, z: bb.maxz }, { x: bb.maxx, y: bb.miny, z: bb.maxz },
    { x: bb.maxx, y: bb.maxy, z: bb.maxz }, { x: bb.minx, y: bb.maxy, z: bb.maxz },
  ];
  // Rešimo točno oddaljenost kamere, da je vseh 8 oglišč v celoti znotraj vidnega polja
  // (tudi mimo zgornje informacijske vrstice in kocke pogledov na desni).
  let dist = Math.max(3000, Math.hypot(bb.w, bb.h, bb.maxz - bb.minz) * 2.2);
  for (let iter = 0; iter < 12; iter++) {
    const P = projector({ ...ui.cam, dist }, w, h);
    const pts = corners.map(P);
    const sx0 = Math.min(...pts.map(p => p.x)), sx1 = Math.max(...pts.map(p => p.x));
    const sy0 = Math.min(...pts.map(p => p.y)), sy1 = Math.max(...pts.map(p => p.y));
    const spanX = Math.max(1, sx1 - sx0), spanY = Math.max(1, sy1 - sy0);
    const k = Math.max(spanX / usableW, spanY / usableH);
    if (k <= 0.96 && k >= 0.85) break;
    dist = Math.max(2200, dist * k * 1.06);
  }
  ui.cam.dist = dist;
}

function syncViewCube() {
  const inner = typeof document !== 'undefined' ? document.getElementById('vc-inner') : null;
  if (inner) inner.style.transform = `rotateX(${ui.cam.el}deg) rotateY(${-ui.cam.az}deg)`;
}

// način merjenja: prvi klik določi začetni element, drugi končnega
function handleMeasureClick(hit) {
  const out = document.getElementById('m3-measure-out');
  if (!hit) {
    ui.measure = null;
    ui.measureResult = null;
    if (out) out.textContent = 'Kliknite element za začetek merjenja.';
    draw3D();
    return;
  }
  if (!ui.measure || ui.measure.b) {
    ui.measure = { a: hit.id, b: null };
    ui.measureResult = null;
    ui.highlight = [hit.id];
    if (out) out.textContent = `Začetek: ${hit.name} (${hit.tag}). Kliknite drugi element.`;
  } else {
    ui.measure.b = hit.id;
    const a = allModelElements().find(x => x.id === ui.measure.a);
    const res = measureBetween(a, hit);
    ui.measureResult = res;
    ui.highlight = [ui.measure.a, hit.id];
    if (out && res) {
      out.innerHTML = `Merjenje: <code>${String(a?.tag || '').replace(/</g, '&lt;')}</code> ↔ <code>${String(hit.tag || '').replace(/</g, '&lt;')}</code><br>
        <b>${Math.round(res.dist)} mm</b> (${(res.dist / 1000).toFixed(2).replace('.', ',')} m)<br>
        <span class="muted">Δx ${Math.round(res.dx)} · Δy ${Math.round(res.dy)} · Δz ${Math.round(res.dz)} mm</span>`;
    }
  }
  draw3D();
}
export function clearMeasure() {
  ui.measure = null;
  ui.measureResult = null;
  ui.highlight = [];
  const out = document.getElementById('m3-measure-out');
  if (out) out.textContent = 'Merjenje počiščeno.';
  draw3D();
}

function draw3D() {
  const canvas = document.getElementById('m3-canvas');
  if (!canvas) return;
  // WebGL plast pod 2D platnom (globinska slika, senčenje, AA); 2D ostane HUD
  try {
    if (!document.getElementById('m3-gl') && canvas.parentElement) {
      const glc = document.createElement('canvas');
      glc.id = 'm3-gl';
      glc.setAttribute('aria-hidden', 'true');
      canvas.parentElement.insertBefore(glc, canvas);
    }
  } catch (e) { /* tiho – ostane Canvas 2D */ }
  syncViewCube();
  const g = canvas.getContext('2d');
  if (!g) return;
  const dpr = window.devicePixelRatio || 1;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const els = visibleElements();
  const center = els.length ? modelCenter(els) : { x: 0, y: 0, z: 0 };
  const dark = typeof document !== 'undefined' && document.body.classList.contains('theme-dark');
  renderModel(g, canvas.clientWidth, canvas.clientHeight, {
    elements: els, cam: ui.cam, hidden: ui.hidden, selected: ui.selected, hover: ui.hover || null,
    highlight: ui.highlight, explode: ui.explode / 100 * Math.max(1500, ui.cam.dist * 0.13),
    center, gridCenter: center, dimOthers: ui.highlight.length > 0,
    sky: dark ? ['#141b28', '#22304a'] : ['#dde5ef', '#f4f6fa'],
  });
  // merilna črta med najbližjima točkama
  if (ui.measureResult) {
    const P = projector(ui.cam, canvas.clientWidth, canvas.clientHeight);
    const a = P(ui.measureResult.pa), b = P(ui.measureResult.pb);
    g.strokeStyle = '#dc2626';
    g.lineWidth = 2;
    g.setLineDash([7, 5]);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.setLineDash([]);
    for (const p of [a, b]) {
      g.fillStyle = '#dc2626';
      g.beginPath(); g.arc(p.x, p.y, 4, 0, Math.PI * 2); g.fill();
    }
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const label = `${Math.round(ui.measureResult.dist)} mm`;
    g.font = 'bold 13px sans-serif';
    const tw = g.measureText(label).width;
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.fillRect(mx - tw / 2 - 7, my - 22, tw + 14, 21);
    g.strokeStyle = '#dc2626'; g.lineWidth = 1;
    g.strokeRect(mx - tw / 2 - 7, my - 22, tw + 14, 21);
    g.fillStyle = '#b91c1c';
    g.fillText(label, mx - tw / 2, my - 6);
  }
  // lebdeče mere izbranega elementa (vzorec oznak na modelu)
  const selEl = ui.selected ? allModelElements().find(x => x.id === ui.selected) : null;
  if (selEl) {
    const P = projector(ui.cam, canvas.clientWidth, canvas.clientHeight);
    for (const lb of elementDimLabels(selEl)) {
      const q = P(lb.p);
      g.font = 'bold 11px sans-serif';
      const tw = g.measureText(lb.text).width;
      g.fillStyle = 'rgba(255,255,255,0.92)';
      g.fillRect(q.x - tw / 2 - 6, q.y - 13, tw + 12, 19);
      g.strokeStyle = '#4f46e5'; g.lineWidth = 1;
      g.strokeRect(q.x - tw / 2 - 6, q.y - 13, tw + 12, 19);
      g.fillStyle = '#3730a3';
      g.fillText(lb.text, q.x - tw / 2, q.y + 1);
    }
  }
  syncViewCube();
  // HUD z berljivim ozadjem (nikoli se ne zlije z modelom)
  const hudText = `Elementov: ${els.length - [...ui.hidden].filter(id => els.some(e => e.id === id)).length}/${els.length} · rotacija: vleci · približaj: kolesce · izbira: klik`;
  g.font = '12px sans-serif';
  const hudW = g.measureText(hudText).width;
  g.fillStyle = dark ? 'rgba(15,23,42,0.78)' : 'rgba(255,255,255,0.86)';
  g.fillRect(8, 6, Math.min(hudW + 16, Math.max(120, canvas.clientWidth - 118)), 22);
  g.fillStyle = dark ? 'rgba(226,232,240,0.92)' : 'rgba(20,30,45,0.88)';
  g.fillText(hudText, 16, 21);
}

function renderTree() {
  const host = document.getElementById('m3-tree');
  if (!host) return;
  const els = visibleElements();
  const groups = new Map();
  for (const e of els) {
    const key = e.genKey + '||' + (e.profile || e.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const genName = (k) => ({ wpcfence: 'WPC ograja', fence: 'Ograja', deck: 'Terasa', stairs: 'Stopnice', facade: 'Fasada' }[k] || k);
  let html = '';
  const byGen = new Map();
  for (const [key, list] of groups) {
    const gen = key.split('||')[0];
    if (!byGen.has(gen)) byGen.set(gen, []);
    byGen.get(gen).push([key.split('||')[1], list]);
  }
  for (const [gen, items] of byGen) {
    html += `<details open><summary class="m3-gen">${genName(gen)}</summary>`;
    for (const [label, list] of items.sort((a, b) => a[0].localeCompare(b[0]))) {
      const allHidden = list.every(e => ui.hidden.has(e.id));
      html += `<div class="m3-group">
        <button class="m3-eye" data-group-hide="${list.map(e => e.id).join(',')}">${allHidden ? '⛔' : '👁'}</button>
        <span class="m3-label">${label} <b>×${list.length}</b></span>
      </div>`;
      for (const e of list.slice(0, 40)) {
        html += `<div class="m3-item ${ui.selected === e.id ? 'sel' : ''}">
          <button class="m3-eye" data-hide="${e.id}">${ui.hidden.has(e.id) ? '⛔' : '👁'}</button>
          <button class="m3-pick" data-pick="${e.id}"><code>${e.tag}</code> ${e.name}</button>
        </div>`;
      }
      if (list.length > 40) html += `<div class="m3-item muted">… in še ${list.length - 40} kosov</div>`;
    }
    html += '</details>';
  }
       host.innerHTML = html || '<div class="empty-box" role="status" aria-live="polite">Ni elementov – generirajte konstrukcijo.</div>';
  m3Rendered = els.length > 0;
  render3DLegend();
  host.querySelectorAll('[data-hide]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.hide;
    ui.hidden.has(id) ? ui.hidden.delete(id) : ui.hidden.add(id);
    renderTree(); draw3D();
  }));
  host.querySelectorAll('[data-group-hide]').forEach(b => b.addEventListener('click', () => {
    const ids = b.dataset.groupHide.split(',');
    const allHidden = ids.every(id => ui.hidden.has(id));
    ids.forEach(id => allHidden ? ui.hidden.delete(id) : ui.hidden.add(id));
    renderTree(); draw3D();
  }));
  host.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => selectElement(b.dataset.pick)));
}

// lebdeče mere na modelu (vzorec: oznake dimenzij neposredno v 3D)
export function elementDimLabels(element) {
  if (!element) return [];
  const c = boxCorners(element);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
  return [
    { text: `${Math.round(element.L)} mm`, p: mid(c[0], c[1]) },
    { text: `${Math.round(element.W)} mm`, p: mid(c[1], c[2]) },
    { text: `${Math.round(element.H)} mm`, p: mid(c[1], c[5]) },
  ];
}

// merjenje razdalje med dvema elementoma: najbližji točki oglišč in razčlenitev po oseh
export function measureBetween(a, b) {
  if (!a || !b) return null;
  const ca = boxCorners(a), cb = boxCorners(b);
  let best = null;
  for (const pa of ca) {
    for (const pb of cb) {
      const dx = pa.x - pb.x, dy = pa.y - pb.y, dz = pa.z - pb.z;
      const d = Math.hypot(dx, dy, dz);
      if (!best || d < best.dist) {
        best = { dist: d, pa, pb, dx: Math.abs(dx), dy: Math.abs(dy), dz: Math.abs(dz) };
      }
    }
  }
  return best;
}

// javni dostop do izbire (kontekstualni meni, hitri ukrepi)
export function selectElementPublic(id) { selectElement(id); }
export function getSelectedElement() { return allModelElements().find(x => x.id === ui.selected) || null; }
export function pickAt3D(mx, my) {
  const canvas = typeof document !== 'undefined' ? document.getElementById('m3-canvas') : null;
  if (!canvas) return null;
  const els = visibleElements();
  return pickElement(els, ui.cam, canvas.clientWidth, canvas.clientHeight, mx, my, ui.hidden,
    ui.explode / 100 * Math.max(1500, ui.cam.dist * 0.13), els.length ? modelCenter(els) : { x: 0, y: 0, z: 0 });
}

function selectElement(id) {
  ui.selected = id;
  ui.highlight = [];
  const e = allModelElements().find(x => x.id === id);
  const compId = e ? e.compId : null;
  highlightBomRow(compId);
  bus.emit('comp-select', compId);
  renderTree();
  renderData();
  draw3D();
  bus.emit('m3-selection', e || null);
}

function renderData() {
  const host = document.getElementById('m3-data');
  if (!host) return;
  const e = allModelElements().find(x => x.id === ui.selected);
  if (!e) {
    const first = visibleElements()[0];
         host.innerHTML = `<div class="empty-box" role="status" aria-live="polite">Kliknite element v modelu ali v drevesu za prikaz podatkov.${first ? `<div style="margin-top:8px"><button type="button" class="btn small primary" id="m3-empty-pick">🎯 Izberi prvi kos (${first.tag})</button></div>` : ''}</div>`;
    document.getElementById('m3-empty-pick')?.addEventListener('click', () => selectElement(first.id));
    return;
  }
  const conns = e.connections.map(id => allModelElements().find(x => x.id === id)).filter(Boolean);
  const genParams = state.generators?.[e.genKey]?.params;
  const paramRows = genParams ? paramFields(e.genKey, genParams) : '';
  host.innerHTML = `
    <div class="m3-sheet">
      <h4><code>${e.tag}</code> ${e.name}</h4>
      <table class="data">
        <tr><th>Material</th><td>${MATERIALS[e.material]?.label || e.material}</td></tr>
        <tr><th>Profil / prerez</th><td>${e.profile} ${e.profileId ? `<code>${e.profileId}</code>` : ''}</td></tr>
        <tr><th>D × Š × V</th><td>${e.L} × ${e.W} × ${e.H} mm</td></tr>
        <tr><th>Količina</th><td>${e.qty} kos</td></tr>
        <tr><th>Položaj (x, y, z)</th><td>${e.pos.x}, ${e.pos.y}, ${e.pos.z} mm</td></tr>
        <tr><th>Orientacija</th><td>${e.rot.x}° / ${e.rot.y}° / ${e.rot.z}°</td></tr>
        <tr><th>Pritrditev</th><td>${e.fixing}</td></tr>
        <tr><th>Številka kosa</th><td>${e.tag} (${e.pieceNo}.)</td></tr>
      </table>
      <h4>Povezani elementi (spoji) <span class="muted">${conns.length}</span></h4>
      <div class="m3-conn">
        ${conns.map(c => `<button class="mini" data-conn="${c.id}"><code>${c.tag}</code> ${c.name}</button>`).join('') || '<span class="muted">brez povezav</span>'}
      </div>
      <div class="row" style="margin-top:8px">
        <button class="btn small" id="m3-show-joint">Osvetli spoje</button>
        <button class="btn small" id="m3-hide-el">Skrij element</button>
      </div>
    </div>
    ${paramRows ? `<div class="m3-sheet"><h4>Parametrične mere (samodejno posodobijo 2D + 3D + kosovnico)</h4>${paramRows}
      <button class="btn primary small" id="m3-apply-params" style="margin-top:6px">Posodobi model</button></div>` : ''}`;
  host.querySelectorAll('[data-conn]').forEach(b => b.addEventListener('click', () => selectElement(b.dataset.conn)));
  document.getElementById('m3-show-joint')?.addEventListener('click', () => {
    ui.highlight = e.connections.slice();
    draw3D();
  });
  document.getElementById('m3-hide-el')?.addEventListener('click', () => {
    ui.hidden.add(e.id);
    renderTree(); draw3D();
  });
  document.getElementById('m3-apply-params')?.addEventListener('click', () => applyParams(e.genKey));
}

// parametri po modulih (ključne mere za spremembo)
function paramFields(genKey, params) {
  const defs = {
    wpcfence: [['height', 'Višina ograje (mm)'], ['postSpacingMax', 'Največji razmik stebrov (mm)'], ['gap', 'Razmik med deskami (mm)'], ['handrailHeight', 'Višina ročaja (mm)']],
    deck: [['length', 'Dolžina (mm)'], ['width', 'Širina (mm)'], ['joistSpacing', 'Razmik letev (mm)'], ['gap', 'Razmik med deskami (mm)'], ['height', 'Višina konstrukcije (mm)']],
    stairs: [['totalHeight', 'Skupna višina (mm)'], ['width', 'Širina (mm)'], ['overhang', 'Previs pohoda (mm)']],
    facade: [['length', 'Dolžina (mm)'], ['height', 'Višina (mm)'], ['battenSpacing', 'Razmik letev (mm)'], ['vent', 'Prezračevalni prostor (mm)']],
  }[genKey] || [];
  const RANGES = {
    height: '300–6000 mm', postSpacingMax: '1000–3000 mm', gap: '3–6 mm', handrailHeight: '800–1100 mm',
    length: '500–60000 mm', width: '500–30000 mm', joistSpacing: '150–600 mm',
    totalHeight: '300–6000 mm', overhang: '20–40 mm', battenSpacing: '150–900 mm',
    vent: '20–60 mm',
  };
  return defs.filter(([k]) => params[k] != null).map(([k, label]) =>
    `<label>${label}${RANGES[k] ? ` <span class="muted">(${RANGES[k]})</span>` : ''}
      <span class="param-row">
        <input data-param="${k}" value="${params[k]}">
        <button class="mini" data-param-chat="${k}" data-param-val="${params[k]}" title="Vstavi spremembo tega parametra v SOMA pomočnik">✦</button>
      </span>
    </label>`).join('');
}
function applyParams(genKey) {
  const params = JSON.parse(JSON.stringify(state.generators?.[genKey]?.params || {}));
  let changed = false;
  document.querySelectorAll('#m3-data [data-param]').forEach(inp => {
    const v = parseFloat(inp.value);
    if (isFinite(v) && v !== params[inp.dataset.param]) { params[inp.dataset.param] = v; changed = true; }
  });
  if (!changed) return;
  regenerate(genKey, params);
}

// regeneracija modula iz parametrov (2D + 3D + kosovnica + razrez se posodobijo skupaj)
export async function regenerate(genKey, params, opts = {}) {
  const mod = genKey === 'deck' ? await import('./deck.js')
    : genKey === 'stairs' ? await import('./stairs.js')
    : genKey === 'facade' ? await import('./facade.js')
    : await import('./wpcfence.js');
  const fn = genKey === 'deck' ? mod.deckGeometry : genKey === 'stairs' ? mod.stairsGeometry : genKey === 'facade' ? mod.facadeGeometry : mod.wpcFenceGeometry;
  const gen = fn(params);
  gen.params = params;
  applyGenerated(gen);
  const t = typeof document !== 'undefined' ? document.getElementById('toast') : null;
  if (t && !opts.quiet) {
    t.textContent = `Model posodobljen: 2D risbe, 3D model in kosovnica so usklajeni (${gen.summary.posts ?? gen.summary.boardPieces ?? ''} elementov spremenjenih)`;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 3600);
  }
}
