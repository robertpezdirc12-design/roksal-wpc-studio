// Projektna knjižnica: upravljanje več projektov v brskalniku – lokalni predpomnilnik,
// odpiranje, podvajanje in brisanje z vizualnimi podobami in povzetki. V seji Pisarne
// se knjižnica sinhronizira s centralnim PostgreSQL; izvoz/uvoz JSON ostaja prenosna kopija.
import { toast } from './measure.js';
import { state, setState, exportJSON, importJSON, commit, bus } from './state.js';
import { computeOffer } from './pisarna.js';
import { openLocalFirstDB, appendOpLog, syncSavedProjectToCloud } from './sync.js';
import { getPortalSession } from './portals.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const LIB_KEY = 'roksal-projects-v1';
const DATA_KEY = (id) => 'roksal-project-data-' + id;
let memLib = [];
let _libraryCloudSync = null;
const memData = {}; // hitri predpomnilnik + IndexedDB primarna hramba za velike projekte

async function idbSaveProject(entry, data) {
  const db = await openLocalFirstDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put({ id: entry.id, meta: entry, data });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) { resolve(false); }
  });
}

async function idbDeleteProject(id) {
  const db = await openLocalFirstDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) { resolve(false); }
  });
}

export async function hydrateProjectsFromIDB() {
  const db = await openLocalFirstDB();
  if (!db) return 0;
  const rows = await new Promise((resolve) => {
    try {
      const tx = db.transaction('projects', 'readonly');
      const req = tx.objectStore('projects').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch (e) { resolve([]); }
  });
  const knownIds = new Set(memLib.map(p => p.id));
  for (const r of rows) {
    if (r && r.id && r.data) memData[r.id] = r.data;
    if (r && r.meta && !knownIds.has(r.id)) {
      memLib.push(r.meta);
      knownIds.add(r.id);
    }
  }
  return rows.length;
}

function loadLib() {
  let disk = [];
  if (typeof localStorage !== 'undefined') {
    try { disk = JSON.parse(localStorage.getItem(LIB_KEY) || '[]') || []; } catch (e) { disk = []; }
  }
  const ids = new Set(disk.map(p => p.id));
  return [...disk, ...memLib.filter(p => !ids.has(p.id))];
}
function saveLib(list) {
  while (list.length > 60) {
    const dropped = list.shift();
    if (dropped) {
      idbDeleteProject(dropped.id).catch(() => {});
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(DATA_KEY(dropped.id)); } catch (e) { /* tiho */ }
    }
  }
  memLib = list;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LIB_KEY, JSON.stringify(list));
  } catch (e) { /* IndexedDB in memLib obdržita vse vnose brez izgube */ }
}
function saveData(id, data, entryMeta = null) {
  memData[id] = data;
  if (entryMeta) idbSaveProject(entryMeta, data).catch(() => {});
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DATA_KEY(id), data);
    return true;
  } catch (e) {
    return typeof indexedDB !== 'undefined';
  }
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

export async function syncLocalLibraryToCloud() {
  if (getPortalSession()?.portal !== 'pisarna') return { synced: 0, skipped: true };
  if (_libraryCloudSync) return _libraryCloudSync;
  _libraryCloudSync = (async () => {
    await hydrateProjectsFromIDB();
    let synced = 0;
    let conflicts = 0;
    const currentProject = state.project || {};
    const activeCloudId = String(currentProject.cloudId || currentProject.number || currentProject.name || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'default';
    for (const entry of loadLib()) {
      const raw = getData(entry.id);
      if (!raw) continue;
      let snapshot;
      try { snapshot = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { continue; }
      const project = snapshot?.project || {};
      const cloudId = String(project.cloudId || project.number || project.name || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'default';
      if (cloudId === activeCloudId) continue; // Active project is synchronized by js/sync.js.
      const result = await syncSavedProjectToCloud({ id: cloudId, name: project.name || entry.name, number: project.number || '', data: snapshot });
      if (result.reason === 'ok') synced++;
      else if (result.reason.includes('conflict') || result.reason === 'remote-changed' || result.reason === 'remote-missing') conflicts++;
      else if (result.reason === 'offline' || result.reason === 'network' || result.reason.startsWith('http-')) break;
    }
    return { synced, conflicts };
  })();
  try { return await _libraryCloudSync; }
  finally { _libraryCloudSync = null; }
}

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
  const stored = { ...entry };
  delete stored.data; // seznam ostane majhen
  entry.savedToDisk = saveData(id, data, stored);
  if (existing) Object.assign(existing, stored);
  else list.push(stored);
  saveLib(list);
  appendOpLog('library.save', { id, name: key }).catch(() => {});
  if (getPortalSession()?.portal === 'pisarna') {
    const snapshot = JSON.parse(data);
    const project = snapshot.project || {};
    const cloudId = String(project.cloudId || project.number || project.name || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'default';
    syncSavedProjectToCloud({ id: cloudId, name: project.name || key, number: project.number || '', data: snapshot })
      .then((result) => {
        if (result.reason !== 'ok') toast('Lokalna kopija je shranjena, vendar centralna baza zapisa še ni potrdila. Preverite sinhronizacijo.');
      })
      .catch(() => toast('Lokalna kopija je shranjena; centralna sinhronizacija ni uspela.'));
  }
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
  const copy = {
    ...p,
    id: newId,
    name: p.name + ' (kopija)',
    updated: new Date().toISOString().slice(0, 16).replace('T', ' '),
  };
  let duplicateData = data;
  try {
    const snapshot = typeof data === 'string' ? JSON.parse(data) : { ...data };
    snapshot.project = { ...(snapshot.project || {}), name: copy.name, number: '', cloudId: '' };
    duplicateData = JSON.stringify(snapshot);
    copy.meta = { ...(copy.meta || {}), number: '' };
  } catch { /* invalid local data remains an unmodified local copy */ }
  saveData(newId, duplicateData, copy);
  list.push(copy);
  saveLib(list);
  if (getPortalSession()?.portal === 'pisarna') syncLocalLibraryToCloud().catch(() => {});
  return copy;
}

export function deleteProject(id) {
  memData[id] = null;
  idbDeleteProject(id).catch(() => {});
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
         : '<div class="empty-box" role="status" aria-live="polite" style="margin:14px 0">Knjižnica je prazna.<br><span class="muted">Shranite trenutni projekt zgoraj in odprli ga boste lahko kadar koli.</span></div>';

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
  hydrateProjectsFromIDB().then(() => {
    if (getPortalSession()?.portal === 'pisarna') syncLocalLibraryToCloud().catch(() => {});
  }).catch(() => {});
  bus.on('role-change', () => {
    if (getPortalSession()?.portal === 'pisarna') syncLocalLibraryToCloud().catch(() => {});
  });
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
