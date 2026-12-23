// Interaktivni risalni pogled: kamera, mreža, pripenjanje (snap), izbira, ročaji, render.
import {
  dist, sub, add, mul, norm, perp, segDist, segIntersect, arcFrom3, bbox, bboxPad,
  niceGrid, clamp, mid, ang,
} from './geometry.js';
import {
  state, activeView, layerById, layerVisible, layerLocked, entityBBox, allBBox,
  findEntity, resolveAnchor, pushUndo, commit, bus,
} from './state.js';
import { entityPrimitives, drawPrims } from './draw.js';
import { dimPrimitives } from './dims.js';

export const cam = { cx: 0, cy: 0, scale: 0.1 }; // px na mm
let canvas = null, g = null, dpr = 1;
let _resizeEditor = null;
export function resizeEditor() { _resizeEditor?.(); }
let handlers = { down: null, move: null, up: null, dbl: null, cancel: null, preview: null, key: null };
let selection = new Set();
let snapState = null;
let drag = null;
let boxSelect = null;
let hoverWorld = null;

export function setToolHandlers(h) { handlers = Object.assign({ down: null, move: null, up: null, dbl: null, cancel: null, preview: null, key: null }, h); }
export function getSelection() { return [...selection]; }
export function setSelection(ids) { selection = new Set(ids); requestRender(); bus.emit('selection', getSelection()); }
export function clearSelection() { selection.clear(); requestRender(); bus.emit('selection', getSelection()); }
export function isSelected(id) { return selection.has(id); }

// ---- Faza 4: PDF podloga v 2D risbi (samo v pomnilniku seje, nikoli v state/localStorage) ----
let blueprintUnderlay = null;

export function computeUnderlayScreenRect(underlay, toScreenFn = worldToScreen) {
  if (!underlay || !(underlay.widthMm > 0) || !(underlay.heightMm > 0)) return null;
  const ox = Number(underlay.offsetX) || 0;
  const oy = Number(underlay.offsetY) || 0;
  const tl = toScreenFn({ x: ox, y: oy + underlay.heightMm });
  const br = toScreenFn({ x: ox + underlay.widthMm, y: oy });
  return {
    x: Math.min(tl.x, br.x),
    y: Math.min(tl.y, br.y),
    w: Math.abs(br.x - tl.x),
    h: Math.abs(br.y - tl.y),
  };
}

export function syncUnderlayBar() {
  if (typeof document === 'undefined') return;
  const bar = document.getElementById('ed-underlay-bar');
  if (!bar) return;
  if (!blueprintUnderlay) { bar.hidden = true; return; }
  bar.hidden = false;
  const vis = document.getElementById('ed-ul-visible');
  const op = document.getElementById('ed-ul-opacity');
  const ox = document.getElementById('ed-ul-ox');
  const oy = document.getElementById('ed-ul-oy');
  const lbl = document.getElementById('ed-ul-label');
  if (vis) vis.checked = blueprintUnderlay.visible !== false;
  if (op) op.value = String(Math.round((blueprintUnderlay.opacity ?? 0.38) * 100));
  if (ox) ox.value = String(Math.round(blueprintUnderlay.offsetX || 0));
  if (oy) oy.value = String(Math.round(blueprintUnderlay.offsetY || 0));
  if (lbl) {
    const scaleTxt = blueprintUnderlay.impliedScaleDenom ? `~1:${Math.round(blueprintUnderlay.impliedScaleDenom)}` : '';
    const calTxt = blueprintUnderlay.calibrated ? 'kalibrirano' : '⚠ nominalno';
    lbl.textContent = `Podloga str. ${blueprintUnderlay.page || 1}${scaleTxt ? ` · ${scaleTxt}` : ''} (${calTxt})`;
  }
}

export function setBlueprintUnderlay(data) {
  if (!data || !data.image) return null;
  const widthMm = Number(data.widthMm);
  const heightMm = Number(data.heightMm);
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) return null;
  blueprintUnderlay = {
    image: data.image,
    widthMm,
    heightMm,
    offsetX: Number(data.offsetX) || 0,
    offsetY: Number(data.offsetY) || 0,
    opacity: clamp(Number.isFinite(Number(data.opacity)) ? Number(data.opacity) : 0.38, 0.05, 1),
    visible: data.visible !== false,
    page: Number(data.page) || 1,
    filename: String(data.filename || 'načrt.pdf'),
    calibrated: !!data.calibrated,
    impliedScaleDenom: Number(data.impliedScaleDenom) || null,
  };
  syncUnderlayBar();
  requestRender();
  return getBlueprintUnderlay();
}

export function getBlueprintUnderlay() {
  if (!blueprintUnderlay) return null;
  const { image, ...meta } = blueprintUnderlay;
  return { ...meta, hasImage: !!image };
}

export function updateBlueprintUnderlay(patch = {}) {
  if (!blueprintUnderlay) return null;
  if (patch.visible !== undefined) blueprintUnderlay.visible = !!patch.visible;
  if (patch.opacity !== undefined && Number.isFinite(Number(patch.opacity))) {
    blueprintUnderlay.opacity = clamp(Number(patch.opacity), 0.05, 1);
  }
  if (patch.offsetX !== undefined && Number.isFinite(Number(patch.offsetX))) {
    blueprintUnderlay.offsetX = Number(patch.offsetX);
  }
  if (patch.offsetY !== undefined && Number.isFinite(Number(patch.offsetY))) {
    blueprintUnderlay.offsetY = Number(patch.offsetY);
  }
  syncUnderlayBar();
  requestRender();
  return getBlueprintUnderlay();
}

export function clearBlueprintUnderlay() {
  blueprintUnderlay = null;
  syncUnderlayBar();
  requestRender();
}

export function worldToScreen(p) {
  return {
    x: (p.x - cam.cx) * cam.scale + canvas.clientWidth / 2,
    y: canvas.clientHeight / 2 - (p.y - cam.cy) * cam.scale,
  };
}
export function screenToWorld(p) {
  return {
    x: (p.x - canvas.clientWidth / 2) / cam.scale + cam.cx,
    y: (canvas.clientHeight / 2 - p.y) / cam.scale + cam.cy,
  };
}

let rafPending = false;
export function requestRender() {
  if (rafPending || typeof requestAnimationFrame !== 'function') return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; render(); });
}

export function fitView(bb = null) {
  if (!canvas) return;
  const target = bb || allBBox(activeView().id) || bbox([{ x: -3000, y: -2000 }, { x: 3000, y: 2000 }]);
  const pad = 1200;
  const b = bboxPad(target, pad);
  const sw = canvas.clientWidth || 800, sh = canvas.clientHeight || 600;
  if (sw < 10 || sh < 10) return; // platno še ni izmerjeno
  cam.cx = (b.minx + b.maxx) / 2;
  cam.cy = (b.miny + b.maxy) / 2;
  cam.scale = clamp(Math.min(sw / (b.w || 1), sh / (b.h || 1)), 0.002, 20);
  requestRender();
}

// ---- Pripenjanje (snap) ----
const snapSettings = { end: true, mid: true, center: true, inter: true, perp: true, grid: true, nearest: false };
export function getSnapSettings() { return snapSettings; }

export function getSnap(worldPt, opts = {}) {
  const tol = (opts.tolPx ?? 10) / cam.scale;
  const view = activeView();
  let best = null;
  const consider = (p, type) => {
    const d = dist(p, worldPt);
    if (d < tol && (!best || d < best.d)) best = { p: { x: p.x, y: p.y }, type, d };
  };
  if (snapSettings.grid && opts.grid !== false) {
    const sp = niceGrid(cam.scale);
    const gp = { x: Math.round(worldPt.x / sp) * sp, y: Math.round(worldPt.y / sp) * sp };
    consider(gp, 'grid');
  }
  const segments = [];
  for (const e of view.entities) {
    if (!layerVisible(e.layer) || layerLocked(e.layer)) continue;
    const bb = entityBBox(e);
    if (bb && (worldPt.x < bb.minx - tol || worldPt.x > bb.maxx + tol || worldPt.y < bb.miny - tol || worldPt.y > bb.maxy + tol)) continue;
    if (e.type === 'circle') {
      if (snapSettings.center) consider(e.pts[0], 'center');
      if (snapSettings.nearest) {
        const d = dist(e.pts[0], worldPt);
        if (d > 1e-6) consider(add(e.pts[0], mul(norm(sub(worldPt, e.pts[0])), e.r)), 'edge');
      }
      continue;
    }
    if (e.type === 'arc') {
      const arcg = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
      if (arcg && snapSettings.center) consider(arcg.c, 'center');
    }
    if (e.type === 'text') { if (snapSettings.end) consider(e.pts[0], 'end'); continue; }
    const pts = e.type === 'rect'
      ? [e.pts[0], { x: e.pts[1].x, y: e.pts[0].y }, e.pts[1], { x: e.pts[0].x, y: e.pts[1].y }]
      : e.pts;
    if (snapSettings.end) for (const p of pts) consider(p, 'end');
    if (snapSettings.mid) {
      for (let i = 0; i < pts.length - 1; i++) consider(mid(pts[i], pts[i + 1]), 'mid');
      if (e.closed && pts.length > 2) consider(mid(pts[pts.length - 1], pts[0]), 'mid');
    }
    for (let i = 0; i < pts.length - 1; i++) segments.push([pts[i], pts[i + 1]]);
    if (e.closed && pts.length > 2) segments.push([pts[pts.length - 1], pts[0]]);
  }
  if (snapSettings.inter) {
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        const ip = segIntersect(segments[i][0], segments[i][1], segments[j][0], segments[j][1]);
        if (ip) consider(ip, 'inter');
      }
    }
  }
  if (snapSettings.perp && opts.from) {
    for (const [a, b] of segments) {
      const sd = segDist(opts.from, a, b);
      if (sd.t > 0.001 && sd.t < 0.999) consider(sd.q, 'perp');
    }
  }
  return best;
}

// ---- Zadetek (hit test) ----
export function pickEntityAt(worldPt, tolPx = 6) {
  const view = activeView();
  const tol = tolPx / cam.scale;
  let best = null;
  const consider = (e, d) => { if (d < tol && (!best || d < best.d)) best = { e, d }; };
  for (let i = view.entities.length - 1; i >= 0; i--) {
    const e = view.entities[i];
    if (!layerVisible(e.layer) || layerLocked(e.layer)) continue;
    switch (e.type) {
      case 'line': consider(e, segDist(worldPt, e.pts[0], e.pts[1]).d); break;
      case 'poly':
        for (let k = 0; k < e.pts.length - 1; k++) consider(e, segDist(worldPt, e.pts[k], e.pts[k + 1]).d);
        if (e.closed && e.pts.length > 2) consider(e, segDist(worldPt, e.pts[e.pts.length - 1], e.pts[0]).d);
        break;
      case 'rect': {
        const a = e.pts[0], b = e.pts[1];
        const c = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
        for (let k = 0; k < 4; k++) consider(e, segDist(worldPt, c[k], c[(k + 1) % 4]).d);
        break;
      }
      case 'circle': consider(e, Math.abs(dist(e.pts[0], worldPt) - e.r)); break;
      case 'arc': {
        const arcg = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
        if (arcg) {
          const a = ang(arcg.c, worldPt);
          const dAng = Math.abs(((a - arcg.a0) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
          const sweep = Math.abs(arcg.a1 - arcg.a0);
          const inside = arcg.ccw ? (a - arcg.a0 + Math.PI * 2) % (Math.PI * 2) <= sweep + 1e-6 : (arcg.a0 - a + Math.PI * 2) % (Math.PI * 2) <= sweep + 1e-6;
          if (inside) consider(e, Math.abs(dist(arcg.c, worldPt) - arcg.r));
        }
        break;
      }
      case 'text': case 'point': consider(e, dist(e.pts[0], worldPt)); break;
      case 'cut': {
        const a = e.pts[0], b = e.pts[1];
        const c = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
        for (let k = 0; k < 4; k++) consider(e, segDist(worldPt, c[k], c[(k + 1) % 4]).d);
        break;
      }
      default: break;
    }
  }
  return best ? best.e : null;
}

export function pickDimAt(worldPt, tolPx = 6) {
  const view = activeView();
  const tol = (tolPx + 3) / cam.scale;
  for (let i = view.dims.length - 1; i >= 0; i--) {
    const d = view.dims[i];
    for (const p of dimPrimitives(d, { view, textH: 120 / cam.scale * 0.9 })) {
      if (p.kind === 'line' && segDist(worldPt, p.a, p.b).d < tol) return d;
      if (p.kind === 'text' && dist(worldPt, p.p) < tol * 3) return d;
      if (p.kind === 'arc' && Math.abs(dist(p.c, worldPt) - p.r) < tol) return d;
    }
  }
  return null;
}

export function pickHandle(worldPt, tolPx = 8) {
  const tol = tolPx / cam.scale;
  for (const id of selection) {
    const e = findEntity(id);
    if (!e) continue;
    const pts = e.type === 'rect'
      ? [e.pts[0], { x: e.pts[1].x, y: e.pts[0].y }, e.pts[1], { x: e.pts[0].x, y: e.pts[1].y }]
      : e.pts;
    for (let i = 0; i < pts.length; i++) {
      if (dist(pts[i], worldPt) < tol) {
        return { ent: e, index: e.type === 'rect' ? [0, 1, 2, 3][i] : i, p: pts[i] };
      }
    }
    if (e.type === 'rect') {
      const mids = [
        { x: (pts[0].x + pts[1].x) / 2, y: pts[0].y, index: 'm-top' },
        { x: pts[1].x, y: (pts[1].y + pts[2].y) / 2, index: 'm-right' },
        { x: (pts[2].x + pts[3].x) / 2, y: pts[2].y, index: 'm-bottom' },
        { x: pts[0].x, y: (pts[3].y + pts[0].y) / 2, index: 'm-left' },
      ];
      for (const m of mids) {
        if (dist(m, worldPt) < tol) return { ent: e, index: m.index, p: m };
      }
    }
    if (e.type === 'circle' && Math.abs(dist(e.pts[0], worldPt) - e.r) < tol) {
      return { ent: e, index: 'r', p: worldPt };
    }
  }
  return null;
}

// ---- Render ----
export function render() {
  if (!canvas || !g) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#fdfdfc';
  g.fillRect(0, 0, w, h);

  // mreža
  if (document.getElementById('grid-toggle')?.checked !== false) {
    const sp = niceGrid(cam.scale);
    const tl = screenToWorld({ x: 0, y: 0 }), br = screenToWorld({ x: w, y: h });
    g.strokeStyle = sp * cam.scale > 26 ? '#e8e8e4' : '#f1f1ee';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = Math.floor(tl.x / sp) * sp; x <= br.x; x += sp) {
      const s = worldToScreen({ x, y: 0 });
      g.moveTo(s.x, 0); g.lineTo(s.x, h);
    }
    for (let y = Math.floor(br.y / sp) * sp; y <= tl.y; y += sp) {
      const s = worldToScreen({ x: 0, y });
      g.moveTo(0, s.y); g.lineTo(w, s.y);
    }
    g.stroke();
  }
  // osi
  const o = worldToScreen({ x: 0, y: 0 });
  g.strokeStyle = '#d6d6d0'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, o.y); g.lineTo(w, o.y); g.moveTo(o.x, 0); g.lineTo(o.x, h); g.stroke();

  // kalibrirana PDF podloga pod vsemi WPC sloji (nikoli ne gre v razrez ali kosovnico)
  if (blueprintUnderlay && blueprintUnderlay.visible && blueprintUnderlay.image) {
    const ur = computeUnderlayScreenRect(blueprintUnderlay, worldToScreen);
    if (ur && ur.w > 1 && ur.h > 1) {
      g.save();
      g.globalAlpha = clamp(blueprintUnderlay.opacity, 0.05, 1);
      try { g.drawImage(blueprintUnderlay.image, ur.x, ur.y, ur.w, ur.h); } catch (e) { /* neveljavna slika */ }
      g.globalAlpha = 0.85;
      g.strokeStyle = blueprintUnderlay.calibrated ? '#2563eb' : '#d97706';
      g.lineWidth = 1.2;
      g.setLineDash([6, 4]);
      g.strokeRect(ur.x, ur.y, ur.w, ur.h);
      g.setLineDash([]);
      g.font = 'bold 11px sans-serif';
      g.fillStyle = blueprintUnderlay.calibrated ? '#1d4ed8' : '#b45309';
      const uTag = `PDF podloga · str. ${blueprintUnderlay.page}${blueprintUnderlay.calibrated ? '' : ' (⚠ nominalno merilo)'}`;
      g.fillText(uTag, ur.x + 6, Math.max(12, ur.y - 5));
      g.restore();
    }
  }

  const view = activeView();
  const scale = cam.scale;
  const toScreen = worldToScreen;
  // entitete po slojih
  for (const e of view.entities) {
    const layer = layerById(e.layer);
    if (layer && !layer.visible) continue;
    const conf = e.meta?.confidence;
    const isPlan = conf === 'plan_read' || conf === 'plan_calibrated';
    const est = conf === 'estimated' || isPlan;
    const prims = entityPrimitives(e, {
      color: (layer && layer.color) || '#111827',
      width: (layer && layer.width) || 1.4,
      dash: !!(layer && layer.dash) || est,
      textH: 12 / scale,
    });
    drawPrims(g, prims, toScreen, { scale, widthScale: 1 });
    if (est) {
      // oznaka ne-terenske mere (načrt ali ocena iz fotografije)
      const bb = entityBBox(e);
      if (bb) {
        const tag = isPlan ? '📄 iz načrta' : '≈ ocenjeno';
        drawPrims(g, [{ kind: 'text', p: { x: bb.minx, y: bb.maxy + 140 / scale }, text: tag, size: 11 / scale, color: isPlan ? '#2563eb' : '#f59e0b', anchor: 'start' }], toScreen, { scale });
      }
    }
  }
  // kote
  for (const d of view.dims) {
    const layer = layerById(d.layer);
    if (layer && !layer.visible) continue;
    const prims = dimPrimitives(d, { view, color: (layer && layer.color) || '#e11d48', textH: 11.5 / scale, width: 1 });
    drawPrims(g, prims, toScreen, { scale });
    if (selection.has(d.id)) {
      drawPrims(g, prims.map(p => ({ ...p, color: '#2563eb' })), toScreen, { scale });
    }
  }
  // predogled orodja
  if (handlers.preview) {
    const pr = handlers.preview();
    if (pr && pr.length) drawPrims(g, pr, toScreen, { scale });
  }
  // izbira + ročaji
  for (const id of selection) {
    const e = findEntity(id);
    if (!e) continue;
    const prims = entityPrimitives(e, { color: '#2563eb', width: 2.6, textH: 12 / scale });
    drawPrims(g, prims, toScreen, { scale });
    const pts = e.type === 'rect'
      ? [e.pts[0], { x: e.pts[1].x, y: e.pts[0].y }, e.pts[1], { x: e.pts[0].x, y: e.pts[1].y }]
      : e.pts;
    g.fillStyle = '#2563eb';
    for (const p of pts) {
      const s = toScreen(p);
      g.fillRect(s.x - 3.5, s.y - 3.5, 7, 7);
    }
    if (e.type === 'rect') {
      const mids = [
        { x: (pts[0].x + pts[1].x) / 2, y: pts[0].y },
        { x: pts[1].x, y: (pts[1].y + pts[2].y) / 2 },
        { x: (pts[2].x + pts[3].x) / 2, y: pts[2].y },
        { x: pts[0].x, y: (pts[3].y + pts[0].y) / 2 },
      ];
      g.fillStyle = '#60a5fa';
      for (const p of mids) {
        const s = toScreen(p);
        g.fillRect(s.x - 3, s.y - 3, 6, 6);
      }
    }
    if (e.type === 'circle') {
      const s = toScreen({ x: e.pts[0].x + e.r, y: e.pts[0].y });
      g.fillStyle = '#2563eb'; g.fillRect(s.x - 3.5, s.y - 3.5, 7, 7);
    }
  }
  // okvir izbire
  if (boxSelect) {
    const a = toScreen(boxSelect.a), b = toScreen(boxSelect.b);
    g.fillStyle = 'rgba(37,99,235,0.08)';
    g.strokeStyle = '#2563eb';
    g.setLineDash([5, 4]);
    g.lineWidth = 1;
    g.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    g.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    g.setLineDash([]);
  }
  // snap oznaka
  if (snapState) {
    const s = toScreen(snapState.p);
    g.strokeStyle = '#e11d48'; g.lineWidth = 1.4;
    const sym = { end: 5, mid: 6, center: 6, inter: 8, perp: 8, grid: 4, edge: 6, nearest: 4 }[snapState.type] || 5;
    g.beginPath();
    if (sym === 8) { // kvadrat + X
      g.rect(s.x - 5, s.y - 5, 10, 10);
    } else if (sym === 6) { // trikotnik
      g.moveTo(s.x, s.y - 6); g.lineTo(s.x + 5.5, s.y + 4); g.lineTo(s.x - 5.5, s.y + 4); g.closePath();
    } else if (sym === 4) { // križec
      g.moveTo(s.x - 5, s.y); g.lineTo(s.x + 5, s.y); g.moveTo(s.x, s.y - 5); g.lineTo(s.x, s.y + 5);
    } else { g.rect(s.x - 4, s.y - 4, 8, 8); }
    g.stroke();
    g.fillStyle = '#e11d48';
    g.font = '10px sans-serif';
    g.fillText(snapState.type, s.x + 9, s.y - 7);
  }
}

// ---- Dogodki ----
export function initEditor(canvasEl) {
  canvas = canvasEl;
  g = canvas.getContext('2d');
  const resize = () => {
    dpr = window.devicePixelRatio || 1;
    const r = canvas.parentElement.getBoundingClientRect();
    if (r.width >= 20 && r.height >= 20) {
      canvas.width = Math.max(100, Math.round(r.width * dpr));
      canvas.height = Math.max(100, Math.round(r.height * dpr));
      canvas.style.width = r.width + 'px';
      canvas.style.height = r.height + 'px';
    } else if (!canvas.width || !canvas.height) {
      canvas.width = 600;
      canvas.height = 420;
    }
    requestRender();
  };
  _resizeEditor = resize;
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();

  const evtWorld = (ev) => {
    const r = canvas.getBoundingClientRect();
    const sp = { x: ev.clientX - r.left, y: ev.clientY - r.top };
    return { screen: sp, world: screenToWorld(sp) };
  };

  canvas.addEventListener('pointerdown', (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    const { screen, world } = evtWorld(ev);
    if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
      drag = { mode: 'pan', startScreen: screen, cam0: { ...cam } };
      return;
    }
    if (ev.button === 2) {
      if (handlers.cancel) handlers.cancel();
      return;
    }
    const snap = getSnap(world, { from: handlers.lastPoint ? handlers.lastPoint() : null });
    const wp = snap ? snap.p : world;
    snapState = snap;
    const toolActive = handlers.isTool ? handlers.isTool() : !!handlers.down;
    if (handlers.down && toolActive) {
      pushUndo();
      handlers.down(wp, { world, snap, shift: ev.shiftKey, ctrl: ev.ctrlKey || ev.metaKey, ev });
      requestRender();
      return;
    }
    // način izbire
    const handle = pickHandle(world);
    if (handle) {
      pushUndo();
      drag = { mode: 'handle', handle, start: world };
      return;
    }
    const ent = pickEntityAt(world);
    if (ent) {
      if (ev.shiftKey) {
        if (selection.has(ent.id)) selection.delete(ent.id); else selection.add(ent.id);
      } else if (!selection.has(ent.id)) {
        selection.clear(); selection.add(ent.id);
      }
      pushUndo();
      drag = {
        mode: 'move', start: world,
        orig: [...selection].map(id => {
          const e = findEntity(id);
          return e ? { id, pts: e.pts.map(p => ({ x: p.x, y: p.y })), r: e.r } : null;
        }).filter(Boolean),
      };
      bus.emit('selection', getSelection());
      requestRender();
      return;
    }
    if (!ev.shiftKey) { selection.clear(); bus.emit('selection', getSelection()); }
    boxSelect = { a: world, b: world };
    requestRender();
  });

  canvas.addEventListener('pointermove', (ev) => {
    const { world } = evtWorld(ev);
    hoverWorld = world;
    const snap = getSnap(world, { from: handlers.lastPoint ? handlers.lastPoint() : null });
    snapState = snap;
    const wp = snap ? snap.p : world;
    bus.emit('cursor', { world, snap });
    if (drag && drag.mode === 'pan') {
      const { screen } = evtWorld(ev);
      cam.cx = drag.cam0.cx - (screen.x - drag.startScreen.x) / cam.scale;
      cam.cy = drag.cam0.cy + (screen.y - drag.startScreen.y) / cam.scale;
      requestRender();
      return;
    }
    if (drag && drag.mode === 'handle') {
      const h = drag.handle;
      if (h.index === 'r') {
        h.ent.r = Math.max(1, dist(h.ent.pts[0], wp));
      } else if (h.ent.type === 'rect') {
        const i = h.index;
        if (i === 0) { h.ent.pts[0].x = wp.x; h.ent.pts[0].y = wp.y; }
        else if (i === 1) { h.ent.pts[1].x = wp.x; h.ent.pts[0].y = wp.y; }
        else if (i === 2) { h.ent.pts[1].x = wp.x; h.ent.pts[1].y = wp.y; }
        else if (i === 3) { h.ent.pts[0].x = wp.x; h.ent.pts[1].y = wp.y; }
        else if (i === 'm-top') { h.ent.pts[0].y = wp.y; }
        else if (i === 'm-right') { h.ent.pts[1].x = wp.x; }
        else if (i === 'm-bottom') { h.ent.pts[1].y = wp.y; }
        else if (i === 'm-left') { h.ent.pts[0].x = wp.x; }
      } else {
        h.ent.pts[h.index] = { x: wp.x, y: wp.y };
      }
      commit();
      return;
    }
    if (drag && drag.mode === 'move') {
      const dx = wp.x - drag.start.x, dy = wp.y - drag.start.y;
      for (const o of drag.orig) {
        const e = findEntity(o.id);
        if (!e) continue;
        e.pts = o.pts.map(p => ({ x: p.x + dx, y: p.y + dy }));
        if (o.r != null) e.r = o.r;
      }
      commit();
      return;
    }
    if (boxSelect) {
      boxSelect.b = world;
      requestRender();
      return;
    }
    if (handlers.move) {
      handlers.move(wp, { world, snap, shift: ev.shiftKey });
      requestRender();
      return;
    }
    requestRender();
  });

  canvas.addEventListener('pointerup', (ev) => {
    const { world } = evtWorld(ev);
    const snap = getSnap(world, { from: handlers.lastPoint ? handlers.lastPoint() : null });
    const wp = snap ? snap.p : world;
    if (drag && (drag.mode === 'handle' || drag.mode === 'move')) {
      const mode = drag.mode;
      drag = null;
      commit();
      bus.emit('entity-drag-end', { mode });
      return;
    }
    if (boxSelect) {
      const bb = bbox([boxSelect.a, boxSelect.b]);
      for (const e of activeView().entities) {
        if (!layerVisible(e.layer) || layerLocked(e.layer)) continue;
        const eb = entityBBox(e);
        if (eb && eb.minx >= bb.minx && eb.maxx <= bb.maxx && eb.miny >= bb.miny && eb.maxy <= bb.maxy) selection.add(e.id);
      }
      boxSelect = null;
      bus.emit('selection', getSelection());
      requestRender();
      return;
    }
    if (handlers.up) {
      handlers.up(wp, { world, snap, shift: ev.shiftKey });
      requestRender();
    }
  });

  canvas.addEventListener('dblclick', (ev) => {
    const { world } = evtWorld(ev);
    if (handlers.dbl) {
      const handled = handlers.dbl(world, {});
      if (handled !== false) { requestRender(); return; }
    }
    const d = pickDimAt(world);
    if (d) bus.emit('dim-dblclick', d);
  });

  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const { screen, world } = evtWorld(ev);
    const factor = Math.exp(-ev.deltaY * 0.0012);
    const ns = clamp(cam.scale * factor, 0.002, 20);
    // približaj pod miško
    const before = world;
    cam.scale = ns;
    const after = screenToWorld(screen);
    cam.cx += before.x - after.x;
    cam.cy += before.y - after.y;
    requestRender();
  }, { passive: false });

  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
  window.addEventListener('resize', resize);
  bus.on('change', requestRender);

  document.getElementById('ed-ul-visible')?.addEventListener('change', (ev) => updateBlueprintUnderlay({ visible: ev.target.checked }));
  document.getElementById('ed-ul-opacity')?.addEventListener('input', (ev) => updateBlueprintUnderlay({ opacity: Number(ev.target.value) / 100 }));
  document.getElementById('ed-ul-ox')?.addEventListener('change', (ev) => updateBlueprintUnderlay({ offsetX: Number(ev.target.value) || 0 }));
  document.getElementById('ed-ul-oy')?.addEventListener('change', (ev) => updateBlueprintUnderlay({ offsetY: Number(ev.target.value) || 0 }));
  document.getElementById('ed-ul-clear')?.addEventListener('click', () => clearBlueprintUnderlay());
  syncUnderlayBar();
}

export function getHoverWorld() { return hoverWorld; }
