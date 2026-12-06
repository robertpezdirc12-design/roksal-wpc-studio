// Projektna knjižnica: upravljanje več projektov v brskalniku – shranjevanje,
// odpiranje, podvajanje in brisanje z vizualnimi podobami in povzetki.
// Podatki ostanejo lokalno (zasebnost naročnikov); izvoz/uvoz JSON ostaja
// glavni način prenosa med računalniki.
import { toast } from './measure.js';
import { state, setState, exportJSON, importJSON, commit, bus } from './state.js';
import { computeOffer } from './pisarna.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const LIB_KEY = 'roksal-projects-v1';
const DATA_KEY = (id) => 'roksal-project-data-' + id;
let memLib = [];
const memData = {}; // varnostni pomnilnik: projekti, ki se ne shranijo na disk (kvota)

function loadLib() {
  let disk = [];
  if (typeof localStorage !== 'undefined') {
    try { disk = JSON.parse(localStorage.getItem(LIB_KEY) || '[]') || []; } catch (e) { disk = []; }
  }
  // združi disk + pomnilnik (projekti, ki se niso zapisali na disk)
  const ids = new Set(disk.map(p => p.id));
  return [...disk, ...memLib.filter(p => !ids.has(p.id))];
}
function saveLib(list) {
  memLib = list;
  if (typeof localStorage === 'undefined') return;
  try {
    // velikost je omejena – hranimo največ 12 projektov (najstarejši izpadejo)
    while (list.length > 12) {
      const dropped = list.shift();
      if (dropped) { try { localStorage.removeItem(DATA_KEY(dropped.id)); } catch (e) { /* tiho */ } }
    }
    localStorage.setItem(LIB_KEY, JSON.stringify(list));
  } catch (e) { /* poln pomnilnik: knjižnica deluje v pomnilniku */ }
}
// podatki projektov so ločeni od seznama – kvota se ne izpolni hitro in
// veliki projekti delujejo vsaj v tekoči seji (memData)
function saveData(id, data) {
  memData[id] = data;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DATA_KEY(id), data);
    return true;
  } catch (e) { return false; }
}
function getData(id) {
  if (memData[id]) return memData[id];
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(DATA_KEY(id)) || null;
  } catch (e) { /* tiho */ }
  return null;
}

// miniaturna slika prvega zapolnjenega pogleda (SVG)
function thumbnail() {
  try {
    const view = (state.views || []).find(v => v.entities.length > 2) || (state.views || [])[0];
    if (!view || !view.entities.length) return '';
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    const shapes = view.entities.slice(0, 120).map(e => {
      const pts = e.type === 'circle' ? [{ x: e.pts[0].x - e.r, y: e.pts[0].y - e.r }, { x: e.pts[0].x + e.r, y: e.pts[0].y + e.r }] : e.pts;
      for (const p of pts) {
        minx = Math.min(minx, p.x); miny = Math.min(miny, p.y);
        maxx = Math.max(maxx, p.x); maxy = Math.max(maxy, p.y);
      }
      return e;
    });
    if (!isFinite(minx)) return '';
    const pad = 200;
    const vb = `${minx - pad} ${miny - pad} ${maxx - minx + pad * 2} ${maxy - miny + pad * 2}`;
    const body = shapes.map(e => {
      if (e.type === 'rect') {
        const x = Math.min(e.pts[0].x, e.pts[1].x), y = Math.min(e.pts[0].y, e.pts[1].y);
        const w = Math.abs(e.pts[1].x - e.pts[0].x), h = Math.abs(e.pts[1].y - e.pts[0].y);
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#2563eb" stroke-width="12"/>`;
      }
      if (e.type === 'circle') return `<circle cx="${e.pts[0].x}" cy="${e.pts[0].y}" r="${e.r}" fill="none" stroke="#2563eb" stroke-width="12"/>`;
      const d = (e.pts || []).map(p => `${p.x},${p.y}`).join(' ');
      return e.pts && e.pts.length > 1 ? `<polyline points="${d}" fill="none" stroke="#2563eb" stroke-width="12"/>` : '';
    }).join('');
    return `<svg viewBox="${vb}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%">${body}</svg>`;
  } catch (e) { return ''; }
}

function projectMeta() {
  let price = 0;
  try { price = computeOffer().total; } catch (e) { /* tiho */ }
  return {
    client: state.project?.client || state.order?.customer || '',
    number: state.project?.number || '',
    rev: state.project?.rev || 'A',
    ents: (state.views || []).reduce((s, v) => s + v.entities.length, 0),
    price,
  };
}

function relAge(tsOrIso) {
  if (!tsOrIso) return '';
  const t = typeof tsOrIso === 'number' ? tsOrIso : Date.parse(String(tsOrIso).replace(' ', 'T'));
  if (!isFinite(t)) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (diffMin < 1) return 'pravkar';
  if (diffMin < 60) return `pred ${diffMin} min`;
  const h = Math.round(diffMin / 60);
  if (h < 24) return `pred ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'včeraj' : `pred ${d} dnevi`;
}

export function listProjects() { return loadLib(); }

export function saveProjectToLibrary(name) {
  const key = (name || state.project?.name || 'Nov projekt').trim();
  const list = loadLib();
  const existing = list.find(p => p.name === key);
  const id = existing ? existing.id : 'prj-' + Math.random().toString(36).slice(2, 8);
  const data = exportJSON();
  const entry = {
    id,
    name: key,
    updated: new Date().toISOString().slice(0, 16).replace('T', ' '),
    updatedTs: Date.now(),
    thumb: thumbnail(),
    meta: projectMeta(),
    data, // vrnemo ga za klicatelja; v knjižnici je shranjen ločeno
  };
  entry.savedToDisk = saveData(id, data);
  const stored = { ...entry };
  delete stored.data; // seznam ostane majhen
  if (existing) Object.assign(existing, stored);
  else list.push(stored);
  saveLib(list);
  return entry;
}

export function openProjectFromLibrary(id) {
  const p = loadLib().find(x => x.id === id);
  if (!p) return false;
  const data = getData(id);
  if (!data) return false;
  importJSON(data);
  return true;
}

export function duplicateProject(id) {
  const list = loadLib();
  const p = list.find(x => x.id === id);
  if (!p) return null;
  const data = getData(id);
  if (!data) return null;
  const newId = 'prj-' + Math.random().toString(36).slice(2, 8);
  saveData(newId, data);
  const copy = {
    ...p,
    id: newId,
    name: p.name + ' (kopija)',
    updated: new Date().toISOString().slice(0, 16).replace('T', ' '),
  };
  list.push(copy);
  saveLib(list);
  return copy;
}

export function deleteProject(id) {
  memData[id] = null;
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(DATA_KEY(id)); } catch (e) { /* tiho */ }
  saveLib(loadLib().filter(x => x.id !== id));
}

// ---- prikaz knjižnice (modal) ----
export function renderLibrary() {
  const host = el('prj-gallery');
  if (!host) return;
  const list = loadLib();
  host.innerHTML = list.length ? `<div class="tpl-grid">${list.slice().reverse().map(p => `
    <div class="tpl-card" data-prj="${esc(p.id)}" tabindex="0" role="button" aria-label="Odpri projekt ${esc(p.name)}">
      <div class="tpl-thumb">${safeThumb(p.thumb)}</div>
      <div class="tpl-body">
        <h4>${esc(p.name)}</h4>
        <p>${esc(p.meta?.client || '—')} · ${esc(p.meta?.number || '')} · rev. ${esc(p.meta?.rev || 'A')}</p>
        <p>${p.meta?.ents || 0} elementov${p.meta?.price ? ` · ≈ ${String(p.meta.price).replace('.', ',')} €` : ''}</p>
        <p class="muted">posodobljeno ${esc(p.updated || '')}${relAge(p.updatedTs || p.updated) ? ` · <b>${esc(relAge(p.updatedTs || p.updated))}</b>` : ''}</p>
        <div style="margin-top:6px">
          <button class="mini" data-prj-open="${p.id}">Odpri</button>
          <button class="mini" data-prj-dup="${p.id}">Podvoji</button>
          <button class="mini danger" data-prj-del="${p.id}">Izbriši</button>
        </div>
      </div>
    </div>`).join('')}</div>`
    : '<div class="empty-box" style="margin:14px 0">Knjižnica je prazna.<br><span class="muted">Shranite trenutni projekt zgoraj in odprli ga boste lahko kadar koli.</span></div>';

  host.querySelectorAll('[data-prj-open]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (openProjectFromLibrary(b.dataset.prjOpen)) {
      el('modal-projects')?.classList.remove('open');
      afterLoad();
    }
  }));
  host.querySelectorAll('[data-prj]').forEach(card => card.addEventListener('click', (ev) => {
    if (ev.target.closest('button')) return;
    if (openProjectFromLibrary(card.dataset.prj)) {
      el('modal-projects')?.classList.remove('open');
      afterLoad();
    }
  }));
  host.querySelectorAll('[data-prj-dup]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    duplicateProject(b.dataset.prjDup);
    renderLibrary();
  }));
  host.querySelectorAll('[data-prj-del]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (typeof confirm !== 'undefined' && !confirm('Izbrišem projekt iz knjižnice? Podatkov ni mogoče obnoviti (priporočamo izvoz JSON).')) return;
    deleteProject(b.dataset.prjDel);
    renderLibrary();
  }));
}
function afterLoad() {
  toast('Projekt naložen iz knjižnice – risbe, 3D in kosovnica so usklajeni');
  bus.emit('change');
  // osveži ključne panele
  document.querySelector('.tab-btn[data-tab="draw"]')?.click();
  setTimeout(() => { const btn = document.getElementById('btn-zoomfit'); btn?.click(); }, 120);
}
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
// varnostno: sličica je lahko SVG iz uvoza – dovolimo le SVG brez dogodkov in javascript:
export function safeThumb(thumb) {
  const t = String(thumb || '');
  if (!/^<svg[\s>]/i.test(t.trim())) return '<div class="muted" style="padding:24px">brez predogleda</div>';
  return t.replace(/ on[a-z]+\s*=/gi, ' data-blocked=').replace(/javascript:/gi, '');
}
// (obvestila: skupna vrsta iz measure.js)


// ---- zagon ----
export function initProjects() {
  if (typeof document === 'undefined') return;
  el('btn-projects')?.addEventListener('click', () => {
    renderLibrary();
    el('modal-projects')?.classList.add('open');
  });
  el('prj-close')?.addEventListener('click', () => el('modal-projects')?.classList.remove('open'));
  el('modal-projects')?.addEventListener('click', (ev) => {
    if (ev.target === el('modal-projects')) el('modal-projects')?.classList.remove('open');
  });
  el('prj-save')?.addEventListener('click', () => {
    const name = el('prj-name')?.value?.trim() || state.project?.name || 'Nov projekt';
    const entry = saveProjectToLibrary(name);
    if (el('prj-name')) el('prj-name').value = '';
    renderLibrary();
    toast('Projekt shranjen v knjižnico: ' + entry.name);
  });
}
