// Kontekstualni meni z desnim klikom (po vzoru Onshape/Fusion): ukrepi, prilagojeni
// kontekstu (izbrani element / prazen prostor), z nedavnimi ukazi na vrhu.
// Deluje v 2D risalniku in v 3D modelu; zapre se ob kliku zunaj ali Esc.
import { state, bus, activeView, findEntity, layerById, entityLength, fmtM, pushUndo, commit } from './state.js';
import { getSelection, setSelection, clearSelection, screenToWorld, pickEntityAt, fitView, requestRender, getSnapSettings } from './editor.js';
import { setTool, getTool } from './tools.js';
import { toast } from './measure.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

function askAI(text) {
  import('./copilot.js').then((m) => m.askCopilot(text)).catch(() => { /* tiho */ });
}

let menuEl = null;
const recent = []; // nedavno uporabljeni ukazi menija (max 4)

function remember(id) {
  recent.unshift(id);
  while (recent.length > 4) recent.pop();
}

function buildMenu(x, y, items) {
  closeMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'ctx-menu';
  menuEl.setAttribute('role', 'menu');
  menuEl.setAttribute('aria-label', 'Kontekstualni meni');
  const shown = [];
  // nedavni ukazi na vrhu (frecency vzorec)
  const recents = recent.map(id => items.find(i => i.id === id)).filter(Boolean).slice(0, 3);
  const withSep = recents.length ? [...recents, { sep: true, id: 'sep-r' }, ...items] : items;
  menuEl.innerHTML = withSep.map(i => i.sep
    ? '<div class="ctx-sep" role="separator"></div>'
    : `<button class="ctx-item ${i.pri ? 'pri' : ''} ${i.danger ? 'danger' : ''}" role="menuitem" data-ctx="${i.id}" ${i.disabled ? 'disabled' : ''}>
         <span class="ctx-ic">${i.icon || '▸'}</span>${i.label}${i.shortcut ? `<kbd class="pal-kbd">${i.shortcut}</kbd>` : ''}
       </button>`).join('');
  document.body.appendChild(menuEl);
  // pozicija znotraj zaslona
  const mw = menuEl.offsetWidth, mh = menuEl.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  menuEl.style.left = Math.min(x, vw - mw - 8) + 'px';
  menuEl.style.top = Math.min(y, vh - mh - 8) + 'px';
  menuEl.querySelectorAll('[data-ctx]').forEach(b => {
    const item = items.find(i => i.id === b.dataset.ctx) || recents.find(i => i.id === b.dataset.ctx);
    b.addEventListener('click', () => {
      if (!item) return;
      remember(item.id);
      closeMenu();
      try { item.action(); } catch (e) { console.error('ctx', e); }
    });
    shown.push(b);
  });
  // tipkovnična navigacija
  let cur = 0;
  const paint = () => shown.forEach((b, i) => b.classList.toggle('active', i === cur));
  paint();
  menuEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.preventDefault(); closeMenu(); }
    else if (ev.key === 'ArrowDown') { ev.preventDefault(); cur = (cur + 1) % shown.length; paint(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); cur = (cur - 1 + shown.length) % shown.length; paint(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); shown[cur]?.click(); }
  });
  setTimeout(() => menuEl?.querySelector('[data-ctx]')?.focus(), 10);
}

export function closeMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
}

// ---------------- 2D meni ----------------
function editorMenu(ev) {
  const world = screenToWorld({ x: ev.offsetX ?? ev.clientX, y: ev.offsetY ?? ev.clientY });
  const picked = pickEntityAt(world, 8);
  if (picked) {
    const sel = getSelection();
    if (!sel.includes(picked.id)) setSelection([picked.id]);
  }
  const ids = getSelection();
  const e = ids.length ? findEntity(ids[0]) : null;
  const view = activeView();
  const layer = e ? layerById(e.layer) : null;

  const items = [];
  if (e) {
    items.push(
      { id: 'e-len', label: 'Nastavi dolžino …', icon: '↔', pri: true, action: () => quickLen(e) },
      { id: 'e-props', label: 'Lastnosti elementa', icon: '⚙', action: () => { document.querySelector('#prop-panel input')?.focus(); } },
      { id: 'e-color', label: 'Barva sloja …', icon: '🎨', action: () => document.querySelector(`#layer-list [data-color="${e.layer}"]`)?.click() },
      { id: 'e-layer', label: layer && layer.visible ? 'Skrij sloj' : 'Pokaži sloj', icon: '👁', action: () => document.querySelector(`#layer-list [data-vis="${e.layer}"]`)?.click() },
      { id: 'e-copy', label: 'Kopiraj', icon: '❐', shortcut: 'X', action: () => setTool('copy') },
      { id: 'e-to3d', label: 'Odpri v 3D', icon: '🧊', action: () => to3D(e) },
      { id: 'e-del', label: 'Izbriši element', icon: '🗑', danger: true, shortcut: 'Del', action: () => delEntity(e) },
      { id: 'e-ai', label: '✦ Vprašaj AI o elementu', icon: '✦', pri: true, action: () => askAI(`Pojasni vlogo elementa »${e.name}« (${e.type}, ${Math.round(entityLength(e))} mm) v konstrukciji in morebitne povezave.`) },
      { sep: true, id: 'sep1' },
    );
  }
  items.push(
    { id: 'm-fit', label: 'Prilagodi pogled', icon: '⛶', action: () => fitView() },
    { id: 'm-grid', label: getSnapSettings().grid ? 'Izklopi mrežo' : 'Vklopi mrežo', icon: '▦', shortcut: 'F7', action: () => { const b = el('grid-toggle'); if (b) { b.checked = !b.checked; b.dispatchEvent(new window.Event('change', { bubbles: true })); } requestRender(); } },
    { id: 'm-snap', label: 'Pripenjanje (snap)', icon: '⊕', shortcut: 'F3', action: () => { const s = getSnapSettings(); s.end = !s.end; requestRender(); toast('Pripenjanje: ' + (s.end ? 'vklopljeno' : 'delno izklopljeno')); } },
    { sep: true, id: 'sep2' },
    { id: 'm-undo', label: 'Razveljavi', icon: '↩', shortcut: 'Ctrl+Z', action: () => bus.emit('cmd-undo') },
    { id: 'm-redo', label: 'Uveljavi', icon: '↪', shortcut: 'Ctrl+Y', action: () => bus.emit('cmd-redo') },
    { sep: true, id: 'sep3' },
    { id: 'm-cmd', label: 'Vsi ukazi …', icon: '🔍', shortcut: 'Ctrl+K', pri: true, action: () => import('./palette.js').then(m => m.openPalette('')) },
  );
  buildMenu(ev.clientX, ev.clientY, items);
}

function quickLen(e) {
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
  } else { toast('Pri tem tipu dolžine ni mogoče nastaviti'); return; }
  commit();
  requestRender();
  toast('Dolžina nastavljena – kote, količine in kosovnica posodobljeni');
}
function delEntity(e) {
  const view = state.views.find(v => v.entities.includes(e)) || activeView();
  pushUndo();
  view.entities = view.entities.filter(x => x.id !== e.id);
  view.dims = view.dims.filter(d => !(d.refs || []).some(r => r && r.e === e.id));
  clearSelection();
  commit();
  requestRender();
  toast('Element izbrisan');
}
function to3D(e) {
  document.querySelector('.tab-btn[data-tab="model"]')?.click();
  setTimeout(() => {
    const target = [...document.querySelectorAll('#m3-tree [data-pick]')].find(b => {
      const id = b.dataset.pick;
      return Object.values(state.models || {}).some(m => m.elements.some(x => x.id === id && x.compId === e.componentId));
    });
    if (target && e.componentId) target.click();
    else toast('Element nima povezanega 3D kosa');
  }, 120);
}

// ---------------- 3D meni ----------------
async function modelMenu(ev) {
  const m3 = await import('./model3d.js');
  const rect = ev.target.getBoundingClientRect?.() || { left: 0, top: 0 };
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  const picked = m3.pickAt3D ? m3.pickAt3D(mx, my) : null;
  if (picked && m3.selectElementPublic) m3.selectElementPublic(picked.id);
  const e = picked || (m3.getSelectedElement ? m3.getSelectedElement() : null);
  const items = [];
  if (e) {
    items.push(
      { id: 'm-focus', label: 'Približaj element', icon: '🔍', pri: true, action: () => el('m3-focus-sel')?.click() },
      { id: 'm-iso', label: 'Izoliraj', icon: '🎯', action: () => bus.emit('m3-isolate', e.id) },
      { id: 'm-hide', label: 'Skrij element', icon: '🚫', action: () => bus.emit('m3-hide', e.id) },
      { id: 'm-showall', label: 'Pokaži vse', icon: '👁', action: () => bus.emit('m3-showall') },
      { id: 'm-joint', label: 'Osvetli spoje', icon: '🔗', action: () => el('m3-show-joint')?.click() },
      { sep: true, id: 'sep1' },
      { id: 'm-bom', label: 'Odpri v kosovnici', icon: '📋', action: () => { document.querySelector('.tab-btn[data-tab="out"]')?.click(); setTimeout(() => document.querySelector('.osub[data-o="bom"]')?.click(), 30); } },
      { id: 'm-params', label: 'Uredi parametre modula', icon: '⚙', action: () => el('m3-data')?.scrollIntoView?.({ block: 'nearest' }) },
      { id: 'm-ai', label: '✦ Vprašaj AI o elementu', icon: '✦', pri: true, action: () => askAI(`Pojasni vlogo elementa »${e.name}« (${e.profile || e.role}, ${e.L}×${e.W}×${e.H} mm) v 3D modelu.`) },
    );
    items.push({ sep: true, id: 'sep2' });
  }
  items.push(
    { id: 'm-explode', label: 'Eksplozijski pogled', icon: '💥', action: () => { const s = el('m3-explode'); if (s) { s.value = s.value === '0' ? '45' : '0'; s.dispatchEvent(new window.Event('input', { bubbles: true })); } } },
    { id: 'm-cmd', label: 'Vsi ukazi …', icon: '🔍', shortcut: 'Ctrl+K', pri: true, action: () => import('./palette.js').then(m => m.openPalette('')) },
  );
  buildMenu(ev.clientX, ev.clientY, items);
}

// ---------------- zagon ----------------
export function initContextMenu() {
  if (typeof document === 'undefined') return;
  el('cad-canvas')?.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    editorMenu(ev);
  });
  el('m3-canvas')?.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    modelMenu(ev);
  });
  document.addEventListener('mousedown', (ev) => {
    if (menuEl && !menuEl.contains(ev.target)) closeMenu();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && menuEl) closeMenu();
  });
  // prepreči privzeti brskalniški meni na platnih
  for (const id of ['cad-canvas', 'm3-canvas']) {
    el(id)?.addEventListener('click', () => closeMenu());
  }
}
