// Fotovizualizacija (vzorec Betafence – najmočnejši "aha" kategorije): 2D pogled
// izbranega modula se postavi na uporabnikovo fotografijo objekta. Položaj, velikost
// in nagib se vlečejo/nastavljajo, nastavitve se shranijo, izvoz je PNG za stranko.
// Prikaz je INFORMATIVEN (ilustracija projekta na lokaciji) in ni merodajna
// fotomontaža – na izvozu je to napisano.
import { state, commit } from './state.js';
import { entityPrimitives, drawPrims } from './draw.js';
import { similarityFrom2, homographyFrom4, applyH, dist } from './geometry.js';
import { toast } from './measure.js';

const VIEW_BY_KIND = { wpcfence: 'wf-elev', deck: 'deck-sect', stairs: 'stair-side', facade: 'fac-elev' };
const KIND_LABEL = { wpcfence: 'Ograja', deck: 'Terasa', stairs: 'Stopnice', facade: 'Fasada' };

let img = null;
let canvas = null, g = null;
let dragging = null;

function rotPt(p, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}
function invertH(H) {
  const a = H[0][0], b = H[0][1], c = H[0][2];
  const d = H[1][0], e = H[1][1], f = H[1][2];
  const g2 = H[2][0], h = H[2][1], i = H[2][2];
  const A = e * i - f * h, B = -(d * i - f * g2), C = d * h - e * g2;
  const det = a * A + b * B + c * C;
  if (!det) return null;
  const D = -(b * i - c * h), E = a * i - c * g2, F = -(a * h - b * g2);
  const G = b * f - c * e, Hh = -(a * f - c * d), I = a * e - b * d;
  return [[A / det, D / det, G / det], [B / det, E / det, Hh / det], [C / det, F / det, I / det]];
}

// inverzna kalibracija: svet (mm) -> točka na sliki (px) – iz shranjene kalibracije foto modula
export function calibInverse() {
  const c = state.photoCalib;
  if (!c || !c.pts || !c.pts.length) return null;
  if (c.type === 'sim' && c.known && +c.known.d > 0) {
    const sim = similarityFrom2(c.pts, [{ x: 0, y: 0 }, { x: +c.known.d, y: 0 }]);
    return (w) => rotPt({ x: (w.x - sim.t.x) / sim.s, y: (w.y - sim.t.y) / sim.s }, -sim.ang);
  }
  if (c.type === 'hom' && c.known && +c.known.w > 0) {
    const m = homographyFrom4(c.pts, [
      { x: 0, y: 0 }, { x: +c.known.w, y: 0 }, { x: +c.known.w, y: +c.known.h }, { x: 0, y: +c.known.h },
    ]);
    const inv = m && invertH(m);
    return inv ? (w) => applyH(inv, w) : null;
  }
  return null;
}

function pv() {
  state.photoview = state.photoview || { kind: 'wpcfence', x: 0.5, y: 0.8, scale: 1, tilt: 1, opacity: 0.94 };
  return state.photoview;
}

function primsFor(kind) {
  const viewId = VIEW_BY_KIND[kind] || VIEW_BY_KIND.wpcfence;
  const view = (state.views || []).find(v => v.id === viewId) || (state.views || []).find(v => (v.name || '').toLowerCase().includes('pogled'));
  if (!view) return [];
  const out = [];
  for (const e of view.entities) {
    // na fotografiji rišemo le geometrijo (silhueto) – merilni zapisi ostanejo na risbah
    const prims = entityPrimitives(e, { color: '#111827', width: 1, textH: 60 });
    out.push(...prims.filter(p => p.kind !== 'text'));
  }
  return out;
}

// svet → platno: merilo, relativni položaj (x,y = sredina konstrukcije), navpični nagib (foreshortening)
function makeToScreen(w, h, bb) {
  const s = pv();
  const base = bb && bb.w ? Math.min(w * 0.8 / bb.w, h * 0.7 / bb.h) * s.scale : 1;
  const cx = s.x * w, cy = s.y * h;
  return (p) => ({
    x: cx + (p.x - (bb ? (bb.minx + bb.maxx) / 2 : 0)) * base,
    y: cy - (p.y - (bb ? (bb.miny + bb.maxy) / 2 : 0)) * base * (s.tilt ?? 1),
  });
}

function primsBBoxLocal(prims) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const take = (p) => {
    minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x);
    miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y);
  };
  for (const p of prims) {
    if (p.kind === 'line') { take(p.a); take(p.b); }
    else if (p.pts) p.pts.forEach(take);
    else if (p.p) take(p.p);
  }
  if (!isFinite(minx)) return null;
  return { minx, miny, maxx, maxy, w: maxx - minx, h: maxy - miny };
}

export function drawPhotoView() {
  if (!canvas || !g) return;
  const w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0f172a';
  g.fillRect(0, 0, w, h);
  if (img) {
    // cover-fit fotografije
    const sc = Math.max(w / img.width, h / img.height);
    const dw = img.width * sc, dh = img.height * sc;
    g.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  } else {
    g.fillStyle = '#334155';
    g.font = '15px system-ui';
    g.textAlign = 'center';
    g.fillText('Naložite fotografijo objekta (ali uporabite pogled brez nje)', w / 2, h / 2);
    g.textAlign = 'left';
  }
  const prims = primsFor(pv().kind);
  const bb = primsBBoxLocal(prims);
  g.globalAlpha = Math.min(1, Math.max(0.3, pv().opacity ?? 0.94));
  drawPrims(g, prims, makeToScreen(w, h, bb), { widthScale: 1.2 });
  g.globalAlpha = 1;
}

export function photoviewSnapshot() {
  if (!canvas) return null;
  try {
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height + 64;
    const og = out.getContext('2d');
    og.drawImage(canvas, 0, 0);
    // napisni pas: projekt + modul + opomba (iskrenost: informativni prikaz)
    og.fillStyle = 'rgba(15,23,42,0.92)';
    og.fillRect(0, canvas.height, out.width, 64);
    og.fillStyle = '#fff';
    og.font = '600 19px system-ui';
    og.fillText(`${state.project?.name || 'WPC projekt'} · ${KIND_LABEL[pv().kind] || ''}`, 18, canvas.height + 28);
    og.font = '13px system-ui';
    og.fillStyle = '#cbd5e1';
    og.fillText(pv().fromCalib
      ? 'Postavitev v merilu (kalibracija iz fotografije). Merodajne so tehnične risbe.'
      : 'Informativni prikaz projekta na lokaciji – ni fotomontaža v merilu. Merodajne so tehnične risbe.',
      18, canvas.height + 50);
    return out.toDataURL('image/png');
  } catch (e) {
    return null;
  }
}

// postavitev konstrukcije v PRAVEM merilu (iz kalibracije foto modula) – vključno z
// nagibom (perspektiva) in položajem središča kalibriranega območja
export function placeTrueScale() {
  const inv = calibInverse();
  const c = state.photoCalib;
  if (!inv || !c || !img || !canvas) {
    toast('Najprej kalibrirajte fotografijo v zavihku Meritve (2 točki ali 4 vogali)');
    return false;
  }
  const w = canvas.width, h = canvas.height;
  const sc = Math.max(w / img.width, h / img.height);
  const dx = (w - img.width * sc) / 2, dy = (h - img.height * sc) / 2;
  const Wc = c.type === 'sim'
    ? { x: +c.known.d / 2, y: 0 }
    : { x: +c.known.w / 2, y: +c.known.h / 2 };
  const p0 = inv(Wc), pX = inv({ x: Wc.x + 1000, y: Wc.y }), pY = inv({ x: Wc.x, y: Wc.y + 1000 });
  const pxPerMMx = dist(p0, pX) / 1000;
  const pxPerMMy = dist(p0, pY) / 1000;
  if (!isFinite(pxPerMMx) || pxPerMMx <= 0) return false;
  const canvasPxPerMM = pxPerMMx * sc;
  const prims = primsFor(pv().kind);
  const bb = primsBBoxLocal(prims);
  const base0 = bb && bb.w ? Math.min(w * 0.8 / bb.w, h * 0.7 / bb.h) : 1;
  const s = pv();
  s.scale = canvasPxPerMM / (base0 || 1);
  s.tilt = Math.min(1.3, Math.max(0.3, pxPerMMy / (pxPerMMx || 1)));
  s.x = (p0.x * sc + dx) / w;
  s.y = (p0.y * sc + dy) / h;
  s.fromCalib = true;
  commit();
  for (const [id, key] of [['pv-scale', 'scale'], ['pv-tilt', 'tilt']]) {
    const el = document.getElementById(id);
    if (el) el.value = s[key];
  }
  drawPhotoView();
  toast('Konstrukcija postavljena v pravem merilu (kalibracija iz fotografije)');
  return true;
}

// naloži fotografijo iz shranjene kalibracije (isti posnetek kot pri meritvah)
export function loadCalibPhoto(cb) {
  const c = state.photoCalib;
  if (!c || !c.img) {
    toast('Ni shranjene kalibrirane fotografije – najprej jo kalibrirajte v zavihku Meritve');
    return false;
  }
  const im = new Image();
  im.onload = () => { img = im; drawPhotoView(); if (cb) cb(); };
  im.src = c.img;
  return true;
}

export function syncPhotoPosInputs() {
  if (typeof document === 'undefined') return;
  const s = pv();
  const ix = document.getElementById('pv-x');
  const iy = document.getElementById('pv-y');
  if (ix) ix.value = String(Math.round((s.x ?? 0.5) * 100));
  if (iy) iy.value = String(Math.round((s.y ?? 0.8) * 100));
}

export function nudgePhotoOverlay(dx, dy) {
  const s = pv();
  s.x = Math.min(1.2, Math.max(-0.2, +((s.x ?? 0.5) + dx).toFixed(4)));
  s.y = Math.min(1.2, Math.max(-0.2, +((s.y ?? 0.8) + dy).toFixed(4)));
  s.fromCalib = false;
  syncPhotoPosInputs();
  commit();
  drawPhotoView();
  return { x: s.x, y: s.y };
}

export function initPhotoView() {
  if (typeof document === 'undefined') return;
  canvas = document.getElementById('pv-canvas');
  const open = () => {
    const modal = document.getElementById('modal-photoview');
    if (!modal) return;
    modal.classList.add('open');
    canvas = document.getElementById('pv-canvas');
    if (canvas) {
      g = canvas.getContext ? canvas.getContext('2d') : null;
      const r = canvas.parentElement.getBoundingClientRect();
      canvas.width = Math.max(480, Math.round(Math.min(1100, r.width || 900)));
      canvas.height = Math.max(280, Math.round(canvas.width * 0.56));
    }
    const s = pv();
    const sel = document.getElementById('pv-kind');
    if (sel) sel.value = s.kind;
    for (const [id, key] of [['pv-scale', 'scale'], ['pv-tilt', 'tilt'], ['pv-opacity', 'opacity']]) {
      const el = document.getElementById(id);
      if (el) el.value = s[key] ?? el.value;
    }
    syncPhotoPosInputs();
    drawPhotoView();
  };
  document.getElementById('btn-photoview')?.addEventListener('click', open);
  document.getElementById('pv-close')?.addEventListener('click', () => document.getElementById('modal-photoview')?.classList.remove('open'));
  document.getElementById('pv-file')?.addEventListener('change', (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const im = new Image();
      im.onload = () => { img = im; drawPhotoView(); toast('Fotografija naložena – povlecite konstrukcijo na pravo mesto'); };
      im.src = rd.result;
    };
    rd.readAsDataURL(f);
    ev.target.value = '';
  });
  document.getElementById('pv-kind')?.addEventListener('change', (ev) => {
    pv().kind = ev.target.value;
    commit();
    drawPhotoView();
  });
  for (const [id, key] of [['pv-scale', 'scale'], ['pv-tilt', 'tilt'], ['pv-opacity', 'opacity']]) {
    document.getElementById(id)?.addEventListener('input', (ev) => {
      pv()[key] = parseFloat(ev.target.value) || 1;
      if (key !== 'opacity') pv().fromCalib = false; // ročna sprememba razveljavi oznako "v merilu"
      drawPhotoView();
    });
    document.getElementById(id)?.addEventListener('change', () => commit());
  }
  document.getElementById('pv-calib')?.addEventListener('click', () => loadCalibPhoto(() => {
    toast('Kalibrirana fotografija naložena – uporabite »Postavi v merilu«');
  }));
  document.getElementById('pv-truescale')?.addEventListener('click', () => placeTrueScale());
  document.getElementById('pv-reset')?.addEventListener('click', () => {
    const s = pv();
    s.x = 0.5; s.y = 0.8; s.scale = 1; s.tilt = 1; s.opacity = 0.94; s.fromCalib = false;
    for (const [id, key] of [['pv-scale', 'scale'], ['pv-tilt', 'tilt'], ['pv-opacity', 'opacity']]) {
      const el = document.getElementById(id);
      if (el) el.value = s[key];
    }
    syncPhotoPosInputs();
    commit();
    drawPhotoView();
  });
  // WCAG 2.5.7: ne-vlečne alternative (številski vnosi X/Y + smerni gumbi + tipkovnica)
  for (const [id, key] of [['pv-x', 'x'], ['pv-y', 'y']]) {
    const inp = document.getElementById(id);
    inp?.addEventListener('input', () => {
      const val = parseFloat(inp.value);
      if (!isFinite(val)) return;
      pv()[key] = Math.min(1.2, Math.max(-0.2, val / 100));
      pv().fromCalib = false;
      drawPhotoView();
    });
    inp?.addEventListener('change', () => commit());
  }
  document.getElementById('pv-left')?.addEventListener('click', () => nudgePhotoOverlay(-0.03, 0));
  document.getElementById('pv-right')?.addEventListener('click', () => nudgePhotoOverlay(0.03, 0));
  document.getElementById('pv-up')?.addEventListener('click', () => nudgePhotoOverlay(0, -0.03));
  document.getElementById('pv-down')?.addEventListener('click', () => nudgePhotoOverlay(0, 0.03));
  canvas?.addEventListener('keydown', (ev) => {
    const step = ev.shiftKey ? 0.01 : 0.03;
    const map = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (map[ev.key]) {
      ev.preventDefault();
      nudgePhotoOverlay(map[ev.key][0], map[ev.key][1]);
    }
  });
  document.getElementById('pv-snap')?.addEventListener('click', () => {
    const dataUrl = photoviewSnapshot();
    if (!dataUrl) { toast('Posnetek ni mogoč – odprite pogled znova'); return; }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `vizualizacija-${state.project?.number || 'projekt'}.png`;
    a.click();
    toast('Vizualizacija izvožena (PNG) – informativni prikaz za stranko');
  });
  // vlečenje konstrukcije po sliki
  const startDrag = (ev) => {
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) / r.width;
    const py = ((ev.touches ? ev.touches[0].clientY : ev.clientY) - r.top) / r.height;
    dragging = { dx: pv().x - px, dy: pv().y - py };
    pv().fromCalib = false;
    ev.preventDefault();
  };
  const moveDrag = (ev) => {
    if (!dragging || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) / r.width;
    const py = ((ev.touches ? ev.touches[0].clientY : ev.clientY) - r.top) / r.height;
    pv().x = Math.min(1.2, Math.max(-0.2, px + dragging.dx));
    pv().y = Math.min(1.2, Math.max(-0.2, py + dragging.dy));
    syncPhotoPosInputs();
    drawPhotoView();
    ev.preventDefault();
  };
  const endDrag = () => {
    if (dragging) { dragging = null; commit(); }
  };
  if (canvas) {
    canvas.addEventListener('mousedown', startDrag);
    canvas.addEventListener('mousemove', moveDrag);
    window.addEventListener('mouseup', endDrag);
    canvas.addEventListener('touchstart', startDrag, { passive: false });
    canvas.addEventListener('touchmove', moveDrag, { passive: false });
    canvas.addEventListener('touchend', endDrag);
  }
}
