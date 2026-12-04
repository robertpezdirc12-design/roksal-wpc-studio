// Kontekstualni ukrepi ob izbiri (po vzoru modernih CAD orodij): lebdeča vrstica
// z najpogostejšimi ukrepi neposredno ob izbranem elementu v 2D in 3D.
// Kombinira obstoječo prečno izbiro 3D ↔ kosovnica z ukrepi za en klik.
import { state, bus, activeView, findEntity, layerById, pushUndo, commit, entityLength, fmtM } from './state.js';
import { getSelection, clearSelection, worldToScreen, requestRender } from './editor.js';
import { toast } from './measure.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

let bar2d = null, bar3d = null;

function makeBar(cls) {
  const div = document.createElement('div');
  div.className = 'quick-bar ' + (cls || '');
  div.setAttribute('role', 'toolbar');
  div.setAttribute('aria-label', 'Kontekstualni ukrepi');
  return div;
}

// ---------------- 2D kontekstualni ukrepi ----------------
function show2DBar() {
  const ids = getSelection();
  const host = el('tab-draw');
  if (!host || !host.classList.contains('active')) return hide2DBar();
  if (!ids.length) return hide2DBar();
  const e = findEntity(ids[0]);
  if (!e) return hide2DBar();
  if (!bar2d) {
    bar2d = makeBar();
    host.querySelector('.canvas-holder')?.appendChild(bar2d);
  }
  // pozicija: nad sredino izbrane ovojnice (v zaslonu)
  const pts = (e.pts || []).map(worldToScreen).filter(Boolean);
  const holder = host.querySelector('.canvas-holder');
  let x = 20, y = 20;
  if (pts.length && holder) {
    x = Math.max(8, Math.min(...pts.map(p => p.x)));
    y = Math.max(8, Math.min(...pts.map(p => p.y)) - 46);
  }
  bar2d.style.left = x + 'px';
  bar2d.style.top = y + 'px';
  const layer = layerById(e.layer);
  bar2d.innerHTML = `
    <button class="pri" data-qa="len">Nastavi dolžino</button>
    <button data-qa="color">Barva</button>
    <button data-qa="hide-layer">${layer && layer.visible ? 'Skrij sloj' : 'Pokaži sloj'}</button>
    <button data-qa="to3d">Odpri v 3D</button>
    <button data-qa="copy">Kopiraj</button>
    <button class="danger" data-qa="del">Izbriši</button>`;
  bar2d.querySelectorAll('[data-qa]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    on2DAction(b.dataset.qa, e);
  }));
}
function hide2DBar() { if (bar2d) bar2d.style.display = 'none'; }

function on2DAction(action, e) {
  const view = state.views.find(v => v.entities.includes(e)) || activeView();
  switch (action) {
    case 'len': {
      const cur = entityLength(e);
      const raw = prompt(`Nova dolžina elementa (trenutno ${fmtM(cur)}):`, Math.round(cur));
      if (raw == null) return;
      const v = parseFloat(String(raw).replace(',', '.'));
      if (!isFinite(v) || v <= 0) { toast('Neveljavna dolžina'); return; }
      pushUndo();
      if (e.type === 'line' && e.pts.length >= 2) {
        const a = e.pts[0], b = e.pts[1];
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const k = v / d;
        e.pts[1] = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      } else if (e.type === 'rect') {
        e.pts[1] = { x: e.pts[0].x + v, y: e.pts[1].y };
      } else { toast('Pri tem tipu elementa dolžine ni mogoče neposredno nastaviti'); return; }
      commit();
      requestRender();
      toast('Dolžina nastavljena – kote, količine in kosovnica posodobljeni');
      break;
    }
    case 'color': {
      const inp = document.querySelector(`#layer-list [data-color="${e.layer}"]`);
      if (inp) inp.click();
      else toast('Barva sloja se ureja v panelu Sloji');
      break;
    }
    case 'hide-layer': {
      // vklopimo obstoječi gumb v panelu slojev (enoten vir logike vidnosti)
      const btn = document.querySelector(`#layer-list [data-vis="${e.layer}"]`);
      if (btn) btn.click();
      else toast('Sloj ni najden v panelu');
      break;
    }
    case 'to3d': {
      document.querySelector('.tab-btn[data-tab="model"]')?.click();
      setTimeout(() => {
        const target = e.componentId
          ? document.querySelector(`#m3-tree [data-pick]`) && [...document.querySelectorAll('#m3-tree [data-pick]')]
              .find(b => { const id = b.dataset.pick; return (state.models && Object.values(state.models).some(m => m.elements.some(x => x.id === id && x.compId === e.componentId))); })
          : null;
        if (target) target.click();
        else toast('Element nima povezanega 3D kosa (2D geometrija)');
      }, 120);
      break;
    }
    case 'copy': document.querySelector('.tool[data-tool="copy"]')?.click(); break;
    case 'del': {
      pushUndo();
      view.entities = view.entities.filter(x => x.id !== e.id);
      view.dims = view.dims.filter(d => !(d.refs || []).some(r => r && r.e === e.id));
      clearSelection();
      commit();
      requestRender();
      toast('Element izbrisan');
      hide2DBar();
      break;
    }
  }
}

// ---------------- 3D kontekstualni ukrepi ----------------
export function show3DBar(element) {
  const wrap = el('m3-canvas-wrap') || el('tab-model');
  if (!wrap) return;
  if (!element) return hide3DBar();
  if (!bar3d) {
    bar3d = makeBar('quick-bar-3d');
    bar3d.style.top = '12px';
    bar3d.style.left = '12px';
    wrap.appendChild(bar3d);
  }
  bar3d.style.display = 'flex';
  bar3d.innerHTML = `
    <button class="pri" data-qa3="focus">Približaj</button>
    <button data-qa3="isolate">Izoliraj</button>
    <button data-qa3="showall">Pokaži vse</button>
    <button data-qa3="bom">Odpri v kosovnici</button>
    <button data-qa3="gen">Uredi parametre</button>`;
  bar3d.querySelectorAll('[data-qa3]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    on3DAction(b.dataset.qa3, element);
  }));
}
function hide3DBar() { if (bar3d) bar3d.style.display = 'none'; }

function on3DAction(action, element) {
  switch (action) {
    case 'focus': el('m3-focus-sel')?.click(); break;
    case 'isolate': {
      bus.emit('m3-isolate', element.id);
      toast('Izoliran element: ' + element.name);
      break;
    }
    case 'showall': el('m3-showall')?.click(); toast('Prikazani vsi elementi'); break;
    case 'bom': {
      document.querySelector('.tab-btn[data-tab="out"]')?.click();
      setTimeout(() => {
        document.querySelector('.osub[data-o="bom"]')?.click();
        setTimeout(() => {
          const row = document.querySelector(`#bom-tbody tr[data-comp="${element.compId}"]`);
          if (row) { row.classList.add('row-sel'); row.scrollIntoView({ block: 'nearest' }); }
        }, 80);
      }, 30);
      break;
    }
    case 'gen': {
      const map = { wpcfence: 'fence', deck: 'deck', stairs: 'stairs', facade: 'facade' };
      const sub = map[element.genKey] || 'fence';
      document.querySelector('.tab-btn[data-tab="build"]')?.click();
      setTimeout(() => document.querySelector(`.bsub[data-b="${sub}"]`)?.click(), 30);
      break;
    }
  }
}

// ---------------- zagon ----------------
export function initQuickActions() {
  if (typeof document === 'undefined') return;
  bus.on('m3-selection', (e) => { e ? show3DBar(e) : hide3DBar(); });
  bus.on('selection', () => {
    // rafiniran prikaz: le ko je izbran element
    const ids = getSelection();
    if (ids.length) show2DBar();
    else hide2DBar();
  });
  // skrij ob menjavi zavihka
  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.tab !== 'draw') hide2DBar();
  }));
}
