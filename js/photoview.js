// Fotovizualizacija (vzorec Betafence – najmočnejši "aha" kategorije): 2D pogled
// izbranega modula se postavi na uporabnikovo fotografijo objekta. Položaj, velikost
// in nagib se vlečejo/nastavljajo, nastavitve se shranijo, izvoz je PNG za stranko.
// Prikaz je INFORMATIVEN (ilustracija projekta na lokaciji) in ni merodajna
// fotomontaža – na izvozu je to napisano.
import { state, commit } from './state.js';
import { entityPrimitives, drawPrims } from './draw.js';
import { toast } from './measure.js';

const VIEW_BY_KIND = { wpcfence: 'wf-elev', deck: 'deck-sect', stairs: 'stair-side', facade: 'fac-elev' };
const KIND_LABEL = { wpcfence: 'Ograja', deck: 'Terasa', stairs: 'Stopnice', facade: 'Fasada' };

let img = null;
let canvas = null, g = null;
let dragging = null;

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
    og.fillText('Informativni prikaz projekta na lokaciji – ni fotomontaža v merilu. Merodajne so tehnične risbe.', 18, canvas.height + 50);
    return out.toDataURL('image/png');
  } catch (e) {
    return null;
  }
}

export function initPhotoView() {
  if (typeof document === 'undefined') return;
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
      drawPhotoView();
    });
    document.getElementById(id)?.addEventListener('change', () => commit());
  }
  document.getElementById('pv-reset')?.addEventListener('click', () => {
    const s = pv();
    s.x = 0.5; s.y = 0.8; s.scale = 1; s.tilt = 1; s.opacity = 0.94;
    for (const [id, key] of [['pv-scale', 'scale'], ['pv-tilt', 'tilt'], ['pv-opacity', 'opacity']]) {
      const el = document.getElementById(id);
      if (el) el.value = s[key];
    }
    commit();
    drawPhotoView();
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
    ev.preventDefault();
  };
  const moveDrag = (ev) => {
    if (!dragging || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) / r.width;
    const py = ((ev.touches ? ev.touches[0].clientY : ev.clientY) - r.top) / r.height;
    pv().x = Math.min(1.2, Math.max(-0.2, px + dragging.dx));
    pv().y = Math.min(1.2, Math.max(-0.2, py + dragging.dy));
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
