// Lokalni delovni predpomnilnik: IndexedDB dnevnik operacij in medzavihkovna
// sinhronizacija prek BroadcastChannel. Produkcijska osrednja hramba je PostgreSQL;
// potrjen lokalni zapis ni prikazan kot potrjen osrednji zapis. Offline spremembe
// se ob prijavi/spletu pošljejo s preverjanjem oddaljene revizije pred prepisom.
import { state, bus, loadLocal, exportJSON } from './state.js';
import { pushBackup } from './versions.js';
import { getPortalSession } from './portals.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

const LF_DB = 'roksal-localfirst';
const LF_VER = 1;
const BC_NAME = 'roksal-wpc-sync';
const MAX_OPLOG = 250;

export const TAB_ID = 'tab-' + Math.random().toString(36).slice(2, 10);

let pendingCount = 0;
let savedAt = Date.now();
let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
let _seq = Date.now() * 100;
const _memOpLog = [];
let _bc = null;
let _suppressBroadcast = false;
let _cloudAvailable = null; // central PostgreSQL status; retried on subsequent changes
let _cloudState = 'idle';
let _cloudSyncInFlight = null;
let _cloudSyncAgain = false;
const CLOUD_SYNC_META_KEY = 'roksal-cloud-sync-meta-v1';

export function openLocalFirstDB() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(LF_DB, LF_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('oplog')) {
          db.createObjectStore('oplog', { keyPath: 'seq' });
        }
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}

export async function appendOpLog(op, detail = {}) {
  const entry = {
    seq: ++_seq,
    ts: Date.now(),
    iso: new Date().toISOString(),
    tabId: TAB_ID,
    op: String(op || 'change'),
    projectNumber: state.project?.number || '',
    projectName: state.project?.name || '',
    detail,
    synced: false,
  };
  _memOpLog.push(entry);
  while (_memOpLog.length > MAX_OPLOG) _memOpLog.shift();

  const db = await openLocalFirstDB();
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction('oplog', 'readwrite');
        const store = tx.objectStore('oplog');
        store.put(entry);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  broadcastSync({ type: 'oplog', entry });
  return entry;
}

export async function listOpLog(limit = 100) {
  const db = await openLocalFirstDB();
  if (db) {
    const rows = await new Promise((resolve) => {
      try {
        const tx = db.transaction('oplog', 'readonly');
        const req = tx.objectStore('oplog').getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
    if (Array.isArray(rows) && rows.length) {
      return rows.sort((a, b) => b.seq - a.seq).slice(0, limit);
    }
  }
  return _memOpLog.slice().reverse().slice(0, limit);
}

export function getSyncChannel() {
  if (_bc) return _bc;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      _bc = new BroadcastChannel(BC_NAME);
      _bc.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || msg.tabId === TAB_ID) return;
        if (msg.type === 'state-sync') {
          _suppressBroadcast = true;
          try { loadLocal(); } finally { _suppressBroadcast = false; }
        }
        bus.emit('remote-sync', msg);
      };
    }
  } catch (e) { _bc = null; }
  return _bc;
}

export function broadcastSync(payload = {}) {
  if (_suppressBroadcast) return false;
  const ch = getSyncChannel();
  if (!ch) return false;
  try {
    ch.postMessage({ ...payload, tabId: TAB_ID, ts: payload.ts || Date.now() });
    return true;
  } catch (e) { return false; }
}

function isOfficeSession() {
  return getPortalSession()?.portal === 'pisarna';
}

function projectCloudId(project = state.project || {}) {
  return (String(project.cloudId || project.number || project.name || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'default');
}

function cloudMetaStorages() {
  const storages = [];
  try { if (globalThis.localStorage) storages.push(globalThis.localStorage); } catch { /* storage disabled */ }
  try { if (globalThis.sessionStorage) storages.push(globalThis.sessionStorage); } catch { /* storage disabled */ }
  return storages;
}

function readCloudMeta() {
  let empty = {};
  for (const storage of cloudMetaStorages()) {
    try {
      const parsed = JSON.parse(storage.getItem(CLOUD_SYNC_META_KEY) || '{}');
      if (parsed && typeof parsed === 'object') {
        if (Object.keys(parsed).length) return parsed;
        empty = parsed;
      }
    } catch { /* try the other browser cache */ }
  }
  return empty;
}

function writeCloudMeta(id, updatedAt) {
  const meta = readCloudMeta();
  meta[id] = updatedAt;
  const serialized = JSON.stringify(meta);
  for (const storage of cloudMetaStorages()) {
    try { storage.setItem(CLOUD_SYNC_META_KEY, serialized); } catch { /* cache metadata is optional */ }
  }
}

export function markCloudProjectLoaded(id, updatedAt) {
  if (id && updatedAt) writeCloudMeta(String(id), String(updatedAt));
  _cloudState = 'saved';
  renderChip();
}

async function syncProjectSnapshot(id, name, number, projectState) {
  if (!online || typeof fetch === 'undefined') return { synced: 0, reason: 'offline' };
  if (!isOfficeSession()) return { synced: 0, reason: 'not-office' };
  const headers = { 'Content-Type': 'application/json' };
  const check = await fetch('/api/store', {
    method: 'POST', credentials: 'same-origin', headers,
    body: JSON.stringify({ action: 'project.get', id }),
  });
  if (check.status === 200) {
    const remote = (await check.json())?.project;
    const knownUpdatedAt = readCloudMeta()[id];
    if (!knownUpdatedAt) {
      _cloudAvailable = true;
      _cloudState = 'conflict';
      renderChip();
      return { synced: 0, reason: 'remote-exists-open-before-sync' };
    }
    if (String(remote?.updated_at || '') !== String(knownUpdatedAt)) {
      _cloudAvailable = true;
      _cloudState = 'conflict';
      renderChip();
      return { synced: 0, reason: 'remote-changed' };
    }
  } else if (check.status !== 404) {
    _cloudAvailable = check.status !== 503 && check.status !== 501;
    _cloudState = 'error';
    renderChip();
    return { synced: 0, reason: 'http-' + check.status };
  } else if (readCloudMeta()[id]) {
    _cloudState = 'conflict';
    renderChip();
    return { synced: 0, reason: 'remote-missing' };
  }

  const response = await fetch('/api/store', {
    method: 'POST', credentials: 'same-origin', headers,
    body: JSON.stringify({
      action: 'project.upsert',
      project: { id, name: name || 'Projekt', number: number || '', state: projectState, schemaVer: 2 },
    }),
  });
  if (!response.ok) {
    _cloudAvailable = response.status !== 503 && response.status !== 501;
    _cloudState = 'error';
    renderChip();
    return { synced: 0, reason: 'http-' + response.status };
  }
  const saved = await response.json().catch(() => ({}));
  if (saved.updatedAt) writeCloudMeta(id, saved.updatedAt);
  _cloudAvailable = true;
  _cloudState = 'saved';
  renderChip();
  return { synced: 1, reason: 'ok' };
}

export async function syncSavedProjectToCloud({ id, name, number = '', data } = {}) {
  const projectId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  if (!projectId || !data) return { synced: 0, reason: 'invalid-project' };
  let snapshot;
  try { snapshot = typeof data === 'string' ? JSON.parse(data) : data; }
  catch { return { synced: 0, reason: 'invalid-project-data' }; }
  return syncProjectSnapshot(projectId, name, number, snapshot);
}

async function syncCurrentProject() {
  const p = state.project || {};
  const id = projectCloudId(p);
  return syncProjectSnapshot(id, p.name || 'Projekt', p.number || '', JSON.parse(exportJSON()));
}

export async function flushCloudQueue() {
  if (_cloudSyncInFlight) {
    _cloudSyncAgain = true;
    return _cloudSyncInFlight;
  }
  _cloudSyncInFlight = (async () => {
    let result = { synced: 0, reason: 'idle' };
    do {
      _cloudSyncAgain = false;
      result = await syncCurrentProject().catch(() => {
        _cloudState = 'error';
        renderChip();
        return { synced: 0, reason: 'network' };
      });
    } while (_cloudSyncAgain && online && isOfficeSession());
    return result;
  })();
  try { return await _cloudSyncInFlight; }
  finally { _cloudSyncInFlight = null; }
}

export function syncStatus() {
  return {
    online,
    pending: pendingCount,
    savedAt,
    tabId: TAB_ID,
    hasBroadcastChannel: !!getSyncChannel(),
    opLogCount: _memOpLog.length,
    mode: typeof document !== 'undefined' && document.body.classList.contains('field-mode') ? 'field' : 'office',
    cloudState: _cloudState,
  };
}

function renderChip() {
  const chip = el('sync-chip');
  const text = el('sync-text');
  if (!chip || !text) return;
  chip.classList.remove('pending', 'offline');
  if (!online) {
    chip.classList.add('offline');
    text.textContent = 'Brez povezave · IndexedDB dnevnik aktiven';
    chip.title = 'Povezava ni na voljo – vse operacije se zapisujejo v IndexedDB in varujejo z varnostnimi kopijami';
  } else if (pendingCount > 0 || _cloudState === 'syncing') {
    chip.classList.add('pending');
    text.textContent = _cloudState === 'syncing' ? 'Sinhronizacija s centralno bazo …' : `Lokalni predpomnilnik shranjuje … (${pendingCount})`;
    chip.title = 'Lokalna kopija se zapisuje; stanje osrednje baze bo potrjeno ločeno.';
  } else if (isOfficeSession() && _cloudState === 'saved') {
    text.textContent = 'Projekt shranjen v centralni bazi';
    chip.title = 'Centralni PostgreSQL je potrdil zadnji zapis.';
  } else if (isOfficeSession() && _cloudState === 'conflict') {
    chip.classList.add('pending');
    text.textContent = 'Sinhronizacija ustavljena · preveri projekt v oblaku';
    chip.title = 'Oddaljena različica se razlikuje ali še ni bila odprta. Odprite projekt iz strežniške knjižnice pred nadaljevanjem.';
  } else if (isOfficeSession() && _cloudState === 'error') {
    chip.classList.add('offline');
    text.textContent = 'Centralna hramba ni potrjena';
    chip.title = 'Projekt je samo v lokalnem predpomnilniku, dokler osrednja baza ne potrdi zapisa.';
  } else {
    text.textContent = document.body?.classList?.contains('field-mode')
      ? 'Terenski način · lokalni predpomnilnik'
      : 'Lokalni predpomnilnik · osrednja baza ob prijavi';
    chip.title = 'Lokalna kopija brskalnika ni potrditev centralne hrambe.';
  }
}

export function initSync() {
  if (typeof document === 'undefined') return;
  getSyncChannel();
  let settleTimer = null;
  bus.on('change', () => {
    pendingCount++;
    renderChip();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      pendingCount = 0;
      savedAt = Date.now();
      renderChip();
      appendOpLog('project.change', { views: (state.views || []).length, comps: (state.components || []).length }).catch(() => {});
      broadcastSync({ type: 'state-sync', project: state.project?.name || '' });
      if (isOfficeSession()) {
        _cloudState = online ? 'syncing' : 'error';
        renderChip();
        flushCloudQueue().catch(() => {});
      }
    }, 650);
  });
  bus.on('undo-redo', (ev) => {
    appendOpLog('history.' + (ev?.dir || 'undo'), { label: ev?.label || '' }).catch(() => {});
  });
  bus.on('role-change', () => {
    if (!isOfficeSession()) return;
    _cloudState = 'syncing';
    renderChip();
    flushCloudQueue().catch(() => {});
  });
  bus.on('cloud-project-loaded', (project) => {
    if (!project?.id || !project?.updatedAt) return;
    markCloudProjectLoaded(project.id, project.updatedAt);
    flushCloudQueue().catch(() => {});
  });
  const onOff = () => {
    online = false;
    pushBackup(true);
    appendOpLog('network.offline').catch(() => {});
    renderChip();
  };
  const onOn = () => {
    online = true;
    appendOpLog('network.online').catch(() => {});
    flushCloudQueue().catch(() => {});
    renderChip();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('offline', onOff);
    window.addEventListener('online', onOn);
  }
  renderChip();
}
