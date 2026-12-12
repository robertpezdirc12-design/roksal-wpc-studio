// ROKSAL interactive tutorials (H3) — guided steps over real UI controls.
// Content/definitions are loaded from docs/help/sl/tutorials.json.
const TUTORIALS_URL = '/docs/help/sl/tutorials.json';
const LS_KEY = 'roksal:tutorial:v1';

let _data = null;
let _dataPromise = null;
let _active = null; // {id, index, paused, steps, title}
let _ui = null;

function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function $(sel){ if(!sel) return null; try { return document.querySelector(sel); } catch { return null; } }
function $all(sel){ if(!sel) return []; try { return Array.from(document.querySelectorAll(sel)); } catch { return []; } }
function visible(el){
  if(!el || !(el instanceof Element)) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none';
}
function firstVisible(selector){
  if (!selector) return null;
  // selector may be comma-separated list
  const parts = String(selector).split(',').map(s=>s.trim()).filter(Boolean);
  for (const p of parts) {
    const candidates = $all(p);
    const v = candidates.find(visible);
    if (v) return v;
    if (candidates[0]) return candidates[0];
  }
  return null;
}

async function loadTutorials(){
  if (_data) return _data;
  if (_dataPromise) return _dataPromise;
  _dataPromise = fetch(TUTORIALS_URL, { cache: 'no-store' }).then(r => {
    if (!r.ok) throw new Error('tutorials ' + r.status);
    return r.json();
  }).then(d => { _data = d; return d; }).catch(e => { _dataPromise = null; throw e; });
  return _dataPromise;
}

function loadProgress(){
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch { return {}; }
}
function saveProgress(obj){
  try { localStorage.setItem(LS_KEY, JSON.stringify(obj || {})); } catch {}
}
function setProgress(id, patch){
  const p = loadProgress();
  p[id] = { ...(p[id]||{}), ...patch, updatedAt: new Date().toISOString() };
  saveProgress(p);
}
export function getTutorialProgress(id){
  const p = loadProgress();
  return p[id] || null;
}

function ensureUI(){
  if (_ui) return _ui;
  const root = document.createElement('div');
  root.id = 'tutorial-root';
  root.innerHTML = `
    <div class="tut-highlight" id="tut-highlight" aria-hidden="true"></div>
    <div class="tut-card" id="tut-card" role="dialog" aria-modal="false" aria-label="Voden vodič">
      <div class="tut-top">
        <span class="tut-eyebrow" id="tut-eyebrow">Vodič</span>
        <button type="button" class="tut-x" id="tut-close" aria-label="Zapri vodič">×</button>
      </div>
      <div class="tut-progress"><span id="tut-step-count"></span><span id="tut-paused" class="tut-paused" style="display:none">Premor</span></div>
      <h4 id="tut-title"></h4>
      <p id="tut-body"></p>
      <div id="tut-missing" class="tut-missing" style="display:none"></div>
      <div class="tut-actions">
        <button type="button" class="btn small" id="tut-restart">Znova</button>
        <button type="button" class="btn small" id="tut-back">Nazaj</button>
        <button type="button" class="btn small" id="tut-pause">Premor</button>
        <button type="button" class="btn small" id="tut-skip">Preskoči korak</button>
        <button type="button" class="btn small primary" id="tut-next">Naprej</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  _ui = {
    root,
    card: root.querySelector('#tut-card'),
    highlight: root.querySelector('#tut-highlight'),
    eyebrow: root.querySelector('#tut-eyebrow'),
    title: root.querySelector('#tut-title'),
    body: root.querySelector('#tut-body'),
    count: root.querySelector('#tut-step-count'),
    missing: root.querySelector('#tut-missing'),
    paused: root.querySelector('#tut-paused'),
  };
  root.querySelector('#tut-close').addEventListener('click', () => closeTutorial());
  root.querySelector('#tut-next').addEventListener('click', () => nextStep());
  root.querySelector('#tut-back').addEventListener('click', () => prevStep());
  root.querySelector('#tut-skip').addEventListener('click', () => nextStep(true));
  root.querySelector('#tut-restart').addEventListener('click', () => restartTutorial());
  root.querySelector('#tut-pause').addEventListener('click', () => togglePause());
  window.addEventListener('resize', () => positionTutorial(), { passive: true });
  window.addEventListener('scroll', () => positionTutorial(), { passive: true });
  document.addEventListener('keydown', (e) => {
    if (!_active || !_ui?.root.classList.contains('open')) return;
    if (e.key === 'Escape') { e.preventDefault(); closeTutorial(); }
  });
  return _ui;
}

function cssEsc(v){
  try { return CSS && CSS.escape ? CSS.escape(String(v)) : String(v).replace(/[^a-zA-Z0-9_-]/g, '\\$&'); } catch { return String(v); }
}
function activateTab(name){
  if (!name) return;
  const btn = document.querySelector(`[data-tab="${cssEsc(name)}"]`);
  if (btn instanceof HTMLElement) btn.click();
}
function activateSubtab(attr, name){
  if (!name) return;
  const btn = document.querySelector(`[${attr}="${cssEsc(name)}"]`);
  if (btn instanceof HTMLElement) btn.click();
}
function activateMsub(name){
  if (!name) return;
  const btn = document.querySelector(`.msub[data-m="${cssEsc(name)}"]`);
  if (btn instanceof HTMLElement) btn.click();
}

function prepStep(step){
  if (step.tab) activateTab(step.tab);
  if (step.subtab) activateSubtab('data-b', step.subtab);
  if (step.msub) activateMsub(step.msub);
  if (step.osub) activateSubtab('data-o', step.osub);
  // route hint for portal
  if (step.route && window.location.pathname !== step.route) {
    // soft navigation for SPA portal
    try { window.history.pushState({}, '', step.route); window.dispatchEvent(new PopStateEvent('popstate')); } catch {}
  }
}

function currentStep(){ return _active ? _active.steps[_active.index] : null; }

function positionTutorial(){
  if (!_active || !_ui) return;
  const step = currentStep();
  const target = firstVisible(step?.selector);
  const hl = _ui.highlight;
  const card = _ui.card;
  if (target && visible(target)) {
    const r = target.getBoundingClientRect();
    const pad = 6;
    hl.style.display = 'block';
    hl.style.left = Math.max(4, r.left - pad) + 'px';
    hl.style.top = Math.max(4, r.top - pad) + 'px';
    hl.style.width = (r.width + pad*2) + 'px';
    hl.style.height = (r.height + pad*2) + 'px';
    // place card
    const margin = 12;
    let top = r.bottom + margin;
    let left = Math.min(window.innerWidth - 380, Math.max(12, r.left));
    if (step?.placement === 'top' || (top + 260 > window.innerHeight && r.top > 280)) {
      top = Math.max(12, r.top - 260);
    }
    if (step?.placement === 'right') {
      left = Math.min(window.innerWidth - 380, r.right + margin);
      top = Math.max(12, Math.min(window.innerHeight - 280, r.top));
    }
    if (step?.placement === 'left') {
      left = Math.max(12, r.left - 380);
      top = Math.max(12, Math.min(window.innerHeight - 280, r.top));
    }
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    card.style.right = 'auto';
    card.style.bottom = 'auto';
  } else {
    hl.style.display = 'none';
    card.style.left = 'auto';
    card.style.right = '18px';
    card.style.bottom = '18px';
    card.style.top = 'auto';
  }
}

function renderStep(){
  const ui = ensureUI();
  if (!_active) return;
  const step = currentStep();
  if (!step) { completeTutorial(); return; }
  prepStep(step);
  // allow DOM to update after tab switch
  setTimeout(() => {
    const target = firstVisible(step.selector);
    const found = target && visible(target);
    ui.eyebrow.textContent = `Vodič: ${_active.title}`;
    ui.title.textContent = step.title || '';
    ui.body.textContent = step.body || '';
    ui.count.textContent = `Korak ${_active.index + 1} / ${_active.steps.length}`;
    ui.paused.style.display = _active.paused ? 'inline-flex' : 'none';
    ui.missing.style.display = found ? 'none' : 'block';
    ui.missing.textContent = found ? '' : 'Ta element trenutno ni viden na zaslonu. Lahko odprete pravi zavihek/korak ali nadaljujete na naslednji korak.';
    ui.root.querySelector('#tut-pause').textContent = _active.paused ? 'Nadaljuj' : 'Premor';
    ui.root.querySelector('#tut-back').disabled = _active.index === 0;
    ui.root.querySelector('#tut-next').textContent = _active.index === _active.steps.length - 1 ? 'Zaključi' : 'Naprej';
    ui.card.style.opacity = _active.paused ? '0.78' : '1';
    if (found) {
      try { target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); } catch {}
    }
    positionTutorial();
  }, 60);
  positionTutorial();
}

export async function startTutorial(id, opts = {}){
  const data = await loadTutorials();
  const t = (data.tutorials || []).find(x => x.id === id);
  if (!t) throw new Error('Neznan vodič: ' + id);
  const ui = ensureUI();
  const startIndex = (opts.restart ? 0 : (opts.index ?? 0));
  _active = { id: t.id, title: t.title, steps: t.steps || [], index: Math.max(0, Math.min(startIndex, (t.steps||[]).length - 1)), paused: false, entryRoute: t.entryRoute || '', entryTab: t.entryTab || '', entrySubtab: t.entrySubtab || '' };
  // best-effort prep for tutorial entry context
  if (t.entryTab) activateTab(t.entryTab);
  if (t.entrySubtab) activateSubtab('data-b', t.entrySubtab);
  if (t.entryRoute && window.location.pathname !== t.entryRoute) {
    try { window.history.pushState({}, '', t.entryRoute); window.dispatchEvent(new PopStateEvent('popstate')); } catch {}
  }
  ui.root.classList.add('open');
  setProgress(t.id, { status: 'in_progress', index: _active.index, title: t.title });
  renderStep();
}

export async function resumeTutorial(id){
  const p = getTutorialProgress(id);
  if (!p) return startTutorial(id);
  return startTutorial(id, { index: p.index || 0 });
}

function nextStep(){
  if (!_active) return;
  if (_active._done) { closeTutorial(); return; }
  if (_active.paused) { togglePause(); return; }
  if (_active.index < _active.steps.length - 1) {
    _active.index += 1;
    setProgress(_active.id, { status: 'in_progress', index: _active.index });
    renderStep();
  } else {
    completeTutorial();
  }
}
function prevStep(){
  if (!_active || _active.index === 0) return;
  _active.index -= 1;
  setProgress(_active.id, { status: 'in_progress', index: _active.index });
  renderStep();
}
function togglePause(){
  if (!_active) return;
  _active.paused = !_active.paused;
  setProgress(_active.id, { status: _active.paused ? 'paused' : 'in_progress', index: _active.index });
  renderStep();
}
function restartTutorial(){
  if (!_active) return;
  _active.index = 0;
  _active.paused = false;
  setProgress(_active.id, { status: 'in_progress', index: 0 });
  renderStep();
}
function completeTutorial(){
  if (!_active) return;
  setProgress(_active.id, { status: 'completed', index: 0, completedAt: new Date().toISOString() });
  const ui = ensureUI();
  ui.title.textContent = 'Vodič zaključen';
  ui.body.textContent = 'Odlično. Vodič lahko kadarkoli znova zaženete iz Centra za pomoč.';
  ui.count.textContent = `${_active.title}`;
  ui.missing.style.display = 'none';
  ui.highlight.style.display = 'none';
  ui.root.querySelector('#tut-next').textContent = 'Zapri';
  ui.root.querySelector('#tut-pause').textContent = 'Premor';
  ui.root.querySelector('#tut-back').disabled = true;
  _active._done = true;
}
export function closeTutorial(){
  if (_ui) _ui.root.classList.remove('open');
  if (_active && !_active._done) {
    setProgress(_active.id, { status: 'paused', index: _active.index || 0 });
  }
  _active = null;
}

export async function listTutorials(){
  const data = await loadTutorials();
  return (data.tutorials || []).map(t => ({ ...t, progress: getTutorialProgress(t.id) }));
}

export function initTutorials(){
  ensureUI();
  if (typeof window !== 'undefined') {
    window.__ROKSAL_START_TUTORIAL__ = (id, opts) => { startTutorial(id, opts || {}).catch(err => { console.warn('[tutorial]', err); alert('Vodiča ni mogoče zagnati: ' + (err?.message || err)); }); };
    window.__ROKSAL_LIST_TUTORIALS__ = () => listTutorials();
    window.__ROKSAL_CLOSE_TUTORIAL__ = () => closeTutorial();
  }
}
