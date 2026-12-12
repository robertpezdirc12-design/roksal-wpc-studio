// Voden ogled sistema: poudarjanje ključnih področij z razlago in koraki
// (po vzoru sodobnih onboarding tokov – vezano na smiselne akcije, ne na
// abstrakten ogled vmesnika). Ne blokira dela: prekine se lahko kadarkoli.
import { toast } from './measure.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const SEEN_KEY = 'roksal-tour-v1';

export const TOUR_STEPS = [
  {
    sel: '#flow-menu > summary',
    activate: () => {},
    title: '1 · Tok dela',
    text: 'Od naročila do kontrole v petih korakih. Kazalnik pokaže, kaj je opravljeno, čipek »Naprej« pa predlaga naslednji korak.',
  },
  {
    sel: '#tab-measure .panel',
    activate: () => document.querySelector('.tab-btn[data-tab="measure"]')?.click(),
    title: '2 · Meritve in geometrija',
    text: 'Mere vnesite ročno (mm/cm/m), z laserjem ali iz fotografije (vedno označene kot ocenjene). Mere so vezane na geometrijo – sprememba samodejno posodobi risbe in kosovnico.',
  },
  {
    sel: '#build-photo-picker',
    activate: () => { document.querySelector('.tab-btn[data-tab="build"]')?.click(); document.querySelector('.bsub[data-b="fence"]')?.click(); },
    title: '3 · Generatorji konstrukcij',
    text: 'Štirje moduli (ograje, terase, stopnice, fasade) vodijo po korakih: mere → obloga → podkonstrukcija → detajli → generiranje. Živa cena je ves čas vidna.',
  },
  {
    sel: '#btn-palette',
    fallback: '#tb-more > summary',
    title: '4 · Ukazna paleta in pomoč',
    text: 'Ctrl+K odpre iskanje vseh ukazov, modulov in elementov. SOMA pomočnik (✦ spodaj desno) razume ukaze v naravnem jeziku in predlaga spremembe s predogledom.',
  },
  {
    sel: '.m3-canvas-wrap',
    activate: () => document.querySelector('.tab-btn[data-tab="model"]')?.click(),
    title: '5 · 3D, risbe in kontrola',
    text: '3D model nastane iz istih podatkov kot tehnične risbe – nikoli se ne razhajata. Kontrola pred izdajo pri vsaki nepravilnosti predlaga ukrep, ki ga izvedete z enim klikom.',
  },
];

let step = -1;
let overlay = null;
let activatedStep = -1;

function renderStep() {
  const s = TOUR_STEPS[step];
  if (activatedStep !== step) {
    activatedStep = step;
    s?.activate?.();
  }
  if (!s) return;
  let target = document.querySelector(s.sel);
  const vw = window.innerWidth, vh = window.innerHeight;
  let rect = { left: vw / 2 - 150, top: vh / 2 - 60, width: 300, height: 90 };
  const targetRect = (node) => node?.getBoundingClientRect?.();
  let measured = targetRect(target);
  if ((!measured || measured.width <= 0 || measured.height <= 0) && s.fallback) {
    target = document.querySelector(s.fallback);
    measured = targetRect(target);
  }
  if (measured && measured.width > 0 && measured.height > 0) {
    rect = { left: measured.left, top: measured.top, width: measured.width, height: measured.height };
  }
  const pad = 7;
  const spot = overlay.querySelector('.tour-spot');
  spot.style.left = Math.max(0, rect.left - pad) + 'px';
  spot.style.top = Math.max(0, rect.top - pad) + 'px';
  spot.style.width = (rect.width + pad * 2) + 'px';
  spot.style.height = (rect.height + pad * 2) + 'px';

  const card = overlay.querySelector('.tour-card');
  card.innerHTML = `
    <div class="tour-title">${s.title}</div>
    <div class="tour-text">${s.text}</div>
    <div class="tour-ctrl">
      <span class="muted">${step + 1} / ${TOUR_STEPS.length}</span>
      <span>
        <button class="btn small" data-tour="skip">Preskoči</button>
        <button class="btn small" data-tour="prev" ${step === 0 ? 'disabled' : ''}>← Nazaj</button>
        <button class="btn small primary" data-tour="next">${step === TOUR_STEPS.length - 1 ? 'Zaključi' : 'Naprej →'}</button>
      </span>
    </div>`;
  // položaj kartice: pod poudarjenim elementom, če je prostor, sicer nad
  const cardTop = rect.top + rect.height + pad * 2 + 12;
  card.style.left = Math.min(Math.max(12, rect.left - pad), vw - 380) + 'px';
  card.style.top = (cardTop + 180 > vh ? Math.max(12, rect.top - 190) : cardTop) + 'px';
  card.querySelectorAll('[data-tour]').forEach(b => b.addEventListener('click', () => {
    const a = b.dataset.tour;
    if (a === 'skip') endTour(false);
    else if (a === 'prev') { step = Math.max(0, step - 1); renderStep(); }
    else if (a === 'next') {
      if (step === TOUR_STEPS.length - 1) endTour(true);
      else { step++; renderStep(); }
    }
  }));
}

export function startTour(fromStart = true) {
  if (typeof document === 'undefined') return;
  endTour(false, true);
  step = fromStart ? 0 : Math.max(0, step);
  activatedStep = -1;
  overlay = document.createElement('div');
  overlay.className = 'tour-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Voden ogled sistema');
  overlay.innerHTML = `
    <div class="tour-spot" aria-hidden="true"></div>
    <div class="tour-card"></div>`;
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKey);
  renderStep();
}
function onKey(ev) {
  if (!overlay) return;
  if (ev.key === 'Escape') endTour(false);
  else if (ev.key === 'ArrowRight') { step = Math.min(TOUR_STEPS.length - 1, step + 1); renderStep(); }
  else if (ev.key === 'ArrowLeft') { step = Math.max(0, step - 1); renderStep(); }
}
export function endTour(completed = false, silent = false) {
  document.removeEventListener('keydown', onKey);
  if (overlay) { overlay.remove(); overlay = null; }
  step = -1;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* tiho */ }
  if (completed && !silent) toast('Voden ogled zaključen – srečno pri projektiranju!');
}
export function tourSeen() {
  try { return typeof localStorage !== 'undefined' && !!localStorage.getItem(SEEN_KEY); } catch (e) { return true; }
}

export function initTour() {
  if (typeof document === 'undefined') return;
  el('btn-tour')?.addEventListener('click', () => {
    el('modal-help')?.classList.remove('open');
    // H3: open Help Center with tutorials; fallback to legacy spotlight tour
    if (window.__ROKSAL_OPEN_HELP_CENTER__) {
      window.__ROKSAL_OPEN_HELP_CENTER__();
    } else {
      import('./help.js').then(m => m.openHelpCenter()).catch(() => startTour(true));
    }
  });
  // prvi zagon: povabilo z gumbom (ne vsiljivo)
  if (!tourSeen()) {
    setTimeout(() => toast('Dobrodošli v Roksal WPC Studio. Želite hiter voden ogled?', {
      label: 'Voden ogled',
      fn: () => {
        if (window.__ROKSAL_OPEN_HELP_CENTER__) window.__ROKSAL_OPEN_HELP_CENTER__();
        else startTour(true);
      },
    }), 1200);
  }
}
