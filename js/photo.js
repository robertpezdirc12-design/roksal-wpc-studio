// Meritve iz fotografije: kalibracija (2 točki = znana razdalja ali 4 točke = perspektivna ravnina),
// merjenje razdalj, kotov in površin. Vse meritve so označene kot OCENJENE in niso podlaga za razrez.
import {
  dist, round, polyArea, polyLen, internalAngle, homographyFrom4, applyH, similarityFrom2, applySim, bbox, uid,
} from './geometry.js';
import { state, addMeasurement, addEntity, commit } from './state.js';
import { toast, renderMeasTable } from './measure.js';

let img = null;
let canvas = null, g = null;
let view = { scale: 1, ox: 0, oy: 0 };
let calibPts = [];      // slika (px)
let measurePts = [];    // slika (px)
let H = null;           // homografija ali podobnost
let mode = 'sim';       // 'sim' (2 točki) | 'hom' (4 točke)
let phase = 'idle';     // 'calib' | 'measure'
let activeImageMeta = null; // kadar je naložena stran iz PDF-načrta

export function loadImageIntoPhoto(dataUrl, meta = null) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onerror = () => reject(new Error('Slike strani ni bilo mogoče dekodirati.'));
    im.onload = () => {
      img = im;
      activeImageMeta = meta && typeof meta === 'object' ? { ...meta } : null;
      const empty = document.getElementById('photo-empty');
      if (empty) empty.hidden = true;
      const warn = document.getElementById('photo-warn');
      if (warn) {
        warn.style.display = 'block';
        warn.textContent = activeImageMeta?.source === 'pdf'
          ? `Način: kalibracija PDF-načrta${activeImageMeta.page ? ` (str. ${activeImageMeta.page})` : ''} – ni terensko potrjeno`
          : 'Način: ocenjene mere iz fotografije';
      }
      requestAnimationFrame(() => {
        fitImage();
        resetAll();
        draw();
        readout();
        resolve(true);
      });
    };
    im.src = String(dataUrl || '');
  });
}

export function initPhoto() {
  canvas = document.getElementById('photo-canvas');
  if (!canvas) return;
  g = canvas.getContext('2d');

  const file = document.getElementById('photo-file');
  const setPhotoError = (message = '') => {
    const status = document.getElementById('photo-upload-status');
    if (status) { status.textContent = message; status.hidden = !message; }
    if (message) toast(message);
  };
  const loadPhotoFile = (f) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(f.type) || !/\.(jpe?g|png|webp)$/i.test(f.name)) {
      setPhotoError('Datoteka ni podprta slika. Izberite JPG, PNG ali WebP.');
      return;
    }
    if (f.size > 12 * 1024 * 1024) {
      setPhotoError('Slika je prevelika. Največja dovoljena velikost je 12 MB.');
      return;
    }
    setPhotoError('');
    const rd = new FileReader();
    rd.onerror = () => setPhotoError('Datoteke ni bilo mogoče prebrati. Poskusite z drugo sliko.');
    rd.onload = () => {
      const im = new Image();
      im.onerror = () => setPhotoError('Slika je poškodovana ali je ni mogoče dekodirati.');
      im.onload = () => {
        img = im;
        activeImageMeta = null;
        const empty = document.getElementById('photo-empty');
        if (empty) empty.hidden = true;
        requestAnimationFrame(() => {
          fitImage();
          resetAll();
          const warn = document.getElementById('photo-warn');
          if (warn) {
            warn.style.display = 'block';
            warn.textContent = 'Način: ocenjene mere iz fotografije';
          }
          draw();
        });
      };
      im.src = String(rd.result || '');
    };
    rd.readAsDataURL(f);
  };
  file?.addEventListener('change', (ev) => {
    loadPhotoFile(ev.target.files?.[0]);
    ev.target.value = '';
  });
  const photoDrop = document.querySelector('.photo-main');
  photoDrop?.addEventListener('dragover', (ev) => { ev.preventDefault(); photoDrop.classList.add('drag-over'); });
  photoDrop?.addEventListener('dragleave', (ev) => { if (!photoDrop.contains(ev.relatedTarget)) photoDrop.classList.remove('drag-over'); });
  photoDrop?.addEventListener('drop', (ev) => {
    ev.preventDefault();
    photoDrop.classList.remove('drag-over');
    const dropped = ev.dataTransfer?.files?.[0];
    loadPhotoFile(dropped);
  });

  document.getElementById('photo-mode')?.addEventListener('change', (ev) => {
    mode = ev.target.value;
    resetAll();
  });
  document.getElementById('photo-calibrate')?.addEventListener('click', () => {
    if (!img) { toast('Najprej naložite fotografijo'); return; }
    calibPts = [];
    phase = 'calib';
    toast(mode === 'sim' ? 'Kliknite dve točki z ZNANO razdaljo' : 'Kliknite štiri vogale pravokotnika z ZNANIMA merama');
    draw();
  });
  document.getElementById('photo-undo')?.addEventListener('click', () => {
    if (phase === 'measure' && measurePts.length) measurePts.pop();
    else if (phase === 'calib' && calibPts.length) calibPts.pop();
    draw();
    readout();
  });
  document.getElementById('photo-clear')?.addEventListener('click', () => { resetAll(); draw(); readout(); });
  document.getElementById('photo-finish')?.addEventListener('click', () => {
    if (measurePts.length < 2) { toast('Najprej izmerite vsaj dve točki'); return; }
    exportMeasurements();
  });
  document.getElementById('photo-send')?.addEventListener('click', () => {
    if (!H || measurePts.length < 2) { toast('Kalibrirajte in izmerite točke'); return; }
    const fromPdf = activeImageMeta?.source === 'pdf';
    const src = fromPdf ? 'pdf' : 'photo';
    const conf = fromPdf ? 'plan_calibrated' : 'estimated';
    const wpts = measurePts.map(toWorld);
    addEntity({ type: 'poly', layer: 'l-foto', pts: wpts, closed: false, meta: { source: src, confidence: conf, ...(fromPdf ? { page: activeImageMeta.page } : {}) } });
    for (let i = 0; i < wpts.length - 1; i++) {
      addEntity({
        type: 'text', layer: 'l-foto',
        pts: [{ x: (wpts[i].x + wpts[i + 1].x) / 2, y: (wpts[i].y + wpts[i + 1].y) / 2 + 120 }],
        text: `${fromPdf ? '' : '≈ '}${round(dist(wpts[i], wpts[i + 1]))} mm${fromPdf ? ' [načrt]' : ''}`, height: 110,
        meta: { source: src, confidence: conf, ...(fromPdf ? { page: activeImageMeta.page } : {}) },
      });
    }
    commit();
    toast(fromPdf ? 'Kalibrirane mere iz PDF-načrta poslane v risbo (nepotrjeno)' : 'Ocenjene mere poslane v risbo (sloj: meritve iz fotografije)');
  });

  canvas.addEventListener('pointerdown', (ev) => {
    if (!img) return;
    const r = canvas.getBoundingClientRect();
    const p = screenToImg({ x: ev.clientX - r.left, y: ev.clientY - r.top });
    if (phase === 'calib') {
      calibPts.push(p);
      const need = mode === 'sim' ? 2 : 4;
      if (calibPts.length === need) {
        buildTransform();
        phase = 'measure';
        toast('Kalibracija končana – klikajte točke za merjenje');
      }
    } else if (phase === 'measure') {
      measurePts.push(p);
    }
    draw();
    readout();
  });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const f = Math.exp(-ev.deltaY * 0.0012);
    view.scale *= f;
    draw();
  }, { passive: false });

  window.addEventListener('resize', () => { if (img) { resize(); fitImage(); draw(); } });
  const photoHost = canvas.parentElement;
  if (typeof ResizeObserver !== 'undefined' && photoHost) new ResizeObserver(() => { if (img) { resize(); fitImage(); draw(); } }).observe(photoHost);
  document.addEventListener('click', (ev) => { if (ev.target?.closest?.('[data-m]')?.dataset?.m === 'photo') requestAnimationFrame(() => { resize(); if (img) fitImage(); draw(); }); }, true);
  resize();
  draw();
  readout();
}

function resetAll() {
  calibPts = [];
  measurePts = [];
  H = null;
  phase = 'idle';
}
function resize() {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.parentElement.getBoundingClientRect();
  const width = r.width || canvas.parentElement.clientWidth || 640;
  canvas.width = width * dpr;
  canvas.height = Math.max(240, r.height * dpr);
  canvas.style.width = width + 'px';
  canvas.style.height = Math.max(240, r.height) + 'px';
}
function fitImage() {
  resize();
  if (!img) return;
  const s = Math.min(canvas.clientWidth / img.width, canvas.clientHeight / img.height) * 0.92;
  view.scale = s;
  view.ox = (canvas.clientWidth - img.width * s) / 2;
  view.oy = (canvas.clientHeight - img.height * s) / 2;
}
function screenToImg(p) {
  return { x: (p.x - view.ox) / view.scale, y: (p.y - view.oy) / view.scale };
}
function imgToScreen(p) {
  return { x: p.x * view.scale + view.ox, y: p.y * view.scale + view.oy };
}

function buildTransform() {
  if (mode === 'sim') {
    const d = parseFloat((document.getElementById('cal-dist')?.value || '').replace(',', '.'));
    if (!isFinite(d) || d <= 0) { toast('Vnesite znano razdaljo (mm)'); return; }
    H = { kind: 'sim', sim: similarityFrom2(calibPts, [{ x: 0, y: 0 }, { x: d, y: 0 }]) };
    saveCalibration({ d });
  } else {
    const w = parseFloat((document.getElementById('cal-w')?.value || '').replace(',', '.'));
    const h = parseFloat((document.getElementById('cal-h')?.value || '').replace(',', '.'));
    if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) { toast('Vnesite znani širino in višino (mm)'); return; }
    const m = homographyFrom4(calibPts, [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]);
    if (!m) { toast('Kalibracija ni mogoča – točke so kolinearne'); return; }
    H = { kind: 'hom', m };
    saveCalibration({ w, h });
  }
}

// kalibracija se shrani tudi za fotovizualizacijo (postavitev konstrukcije v merilu)
function saveCalibration(known) {
  try {
    const fromPdf = activeImageMeta?.source === 'pdf';
    state.photoCalib = {
      img: fromPdf ? null : (img ? img.src : null),
      ...(fromPdf ? { blueprintRef: { docId: activeImageMeta.docId, filename: activeImageMeta.filename, page: activeImageMeta.page || 1 } } : {}),
      type: mode,
      pts: calibPts.map(p => ({ x: p.x, y: p.y })),
      known,
      date: new Date().toISOString(),
    };
    commit();
    toast(fromPdf
      ? 'Kalibracija PDF-strani shranjena – mere so označene kot kalibrirane iz načrta'
      : 'Kalibracija shranjena – v Pogledu na fotografiji lahko postavite konstrukcijo v pravem merilu');
  } catch (e) { /* tiho */ }
}

function toWorld(p) {
  if (!H) return { x: p.x, y: -p.y };
  return H.kind === 'sim' ? applySim(H.sim, p) : applyH(H.m, p);
}

function draw() {
  if (!g || !canvas) return;
  const dpr = window.devicePixelRatio || 1;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  g.fillStyle = '#111418';
  g.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  if (img) g.drawImage(img, view.ox, view.oy, img.width * view.scale, img.height * view.scale);

  const label = (p, text, col) => {
    const s = imgToScreen(p);
    g.fillStyle = col;
    g.font = '12px sans-serif';
    g.fillText(text, s.x + 8, s.y - 8);
  };
  // kalibracijske točke
  calibPts.forEach((p, i) => {
    const s = imgToScreen(p);
    g.fillStyle = '#ef4444';
    g.beginPath(); g.arc(s.x, s.y, 5, 0, Math.PI * 2); g.fill();
    label(p, mode === 'sim' ? `K${i + 1}` : `V${i + 1}`, '#ef4444');
  });
  if (calibPts.length > 1) {
    g.strokeStyle = '#ef4444'; g.lineWidth = 1.5; g.setLineDash([6, 4]);
    g.beginPath();
    calibPts.forEach((p, i) => { const s = imgToScreen(p); i ? g.lineTo(s.x, s.y) : g.moveTo(s.x, s.y); });
    if (mode === 'hom' && calibPts.length === 4) g.closePath();
    g.stroke();
    g.setLineDash([]);
  }
  // merilne točke
  if (measurePts.length) {
    g.strokeStyle = '#fbbf24'; g.lineWidth = 2;
    g.beginPath();
    measurePts.forEach((p, i) => { const s = imgToScreen(p); i ? g.lineTo(s.x, s.y) : g.moveTo(s.x, s.y); });
    g.stroke();
    measurePts.forEach((p, i) => {
      const s = imgToScreen(p);
      g.fillStyle = '#fbbf24';
      g.beginPath(); g.arc(s.x, s.y, 4, 0, Math.PI * 2); g.fill();
      if (i > 0 && H) {
        const w1 = toWorld(measurePts[i - 1]), w2 = toWorld(p);
        const midS = imgToScreen({ x: (p.x + measurePts[i - 1].x) / 2, y: (p.y + measurePts[i - 1].y) / 2 });
        g.fillStyle = '#fff';
        g.font = 'bold 12px sans-serif';
        g.fillText(`≈ ${round(dist(w1, w2))} mm`, midS.x + 6, midS.y - 6);
      }
    });
  }
}

function readout() {
  const out = document.getElementById('photo-readout');
  if (!out) return;
  if (!H) {
    out.innerHTML = `<div class="muted">Korak 1: nastavite način kalibracije in znano mero. Korak 2: kliknite »Kalibriraj« in označite referenčne točke. Korak 3: merite.</div>`;
    return;
  }
  const wpts = measurePts.map(toWorld);
  let total = 0;
  for (let i = 1; i < wpts.length; i++) total += dist(wpts[i - 1], wpts[i]);
  let html = `<div><b>Skupna dolžina:</b> ≈ ${round(total)} mm</div>`;
  if (wpts.length >= 3) {
    const A = Math.abs(polyArea(wpts));
    html += `<div><b>Površina:</b> ≈ ${(A / 1e6).toFixed(2)} m² &nbsp; <b>Obseg:</b> ≈ ${round(polyLen(wpts, false))} mm</div>`;
    const r = internalAngle(wpts[0], wpts[1], wpts[2]);
    html += `<div><b>Kot v 2. točki:</b> ≈ ${round(r.int, 1)}° (zunanji ${round(r.ext, 1)}°)</div>`;
    if (wpts.length >= 2) {
      const dh = wpts[wpts.length - 1].y - wpts[0].y;
      html += `<div><b>Višinska razlika (projekcija):</b> ≈ ${round(dh)} mm</div>`;
    }
    html += `<div><b>Sklenjena površina:</b> ≈ ${(A / 1e6).toFixed(2)} m²</div>`;
  }
  out.innerHTML = html;
}

function exportMeasurements() {
  const wpts = measurePts.map(toWorld);
  const fromPdf = activeImageMeta?.source === 'pdf';
  const src = fromPdf ? 'pdf' : 'photo';
  const conf = fromPdf ? 'plan_calibrated' : 'estimated';
  const prefix = fromPdf ? `PDF načrt${activeImageMeta.page ? ` (str. ${activeImageMeta.page})` : ''}` : 'Fotografija';
  const noteBase = fromPdf
    ? `Kalibrirano iz PDF-načrta (${activeImageMeta.filename || 'načrt'}, str. ${activeImageMeta.page || 1}) – ni terensko potrjeno`
    : 'Ocena iz fotografije – preverite na objektu';
  const meta = fromPdf
    ? { docId: activeImageMeta.docId, filename: activeImageMeta.filename, page: activeImageMeta.page || 1, verified: false }
    : undefined;
  let total = 0;
  for (let i = 1; i < wpts.length; i++) {
    const d = dist(wpts[i - 1], wpts[i]);
    total += d;
    addMeasurement({
      name: `${prefix} – odsek ${i}`, type: 'dolzina', value: round(d / 1000, 4), unit: 'm',
      source: src, confidence: conf, note: noteBase, ...(meta ? { meta } : {}),
    });
  }
  addMeasurement({
    name: `${prefix} – skupna dolžina`, type: 'veriga', value: round(total / 1000, 4), unit: 'm',
    source: src, confidence: conf, note: `odsekov: ${wpts.length - 1}${fromPdf ? ' · ni terensko potrjeno' : ''}`, ...(meta ? { meta } : {}),
  });
  if (wpts.length >= 3) {
    addMeasurement({
      name: `${prefix} – površina`, type: 'povrsina', value: round(Math.abs(polyArea(wpts)) / 1e6, 3), unit: 'm²',
      source: src, confidence: conf, note: noteBase, ...(meta ? { meta } : {}),
    });
    const r = internalAngle(wpts[0], wpts[1], wpts[2]);
    addMeasurement({
      name: `${prefix} – kot`, type: 'kot', value: round(r.int, 2), unit: '°',
      source: src, confidence: conf, note: noteBase, ...(meta ? { meta } : {}),
    });
  }
  renderMeasTable();
  toast(fromPdf ? 'Meritve shranjene kot KALIBRIRANE IZ NAČRTA (vir: PDF načrt)' : 'Meritve shranjene kot OCENJENE (vir: fotografija)');
}
