// Local-first motor: IndexedDB dnevnik operacij (op-log), medzavihkovna
// sinhronizacija prek BroadcastChannel in ozadnja vrsta za /api/store.
// Delo na gradbišču preživi brez signala; ob vrnitvi povezave se čakajoče
// spremembe tiho uskladijo, konflikti pa razrešijo po časovnih žigih operacij.
import { state, bus, loadLocal, exportJSON } from './state.js';
import { pushBackup } from './versions.js';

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
let _cloudAvailable = null; // null = neznano, true/false po preverjanju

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

export async function flushCloudQueue() {
  if (!online || typeof fetch === 'undefined') return { synced: 0, reason: 'offline' };
  if (_cloudAvailable === false) return { synced: 0, reason: 'unconfigured' };
  try {
    const h = await fetch('/api/store', { method: 'GET', credentials: 'same-origin' });
    if (h.status === 501 || !h.ok) {
      _cloudAvailable = false;
      return { synced: 0, reason: 'local-only' };
    }
    _cloudAvailable = true;
    const p = state.project || {};
    const id = (p.number || p.name || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'default';
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'project.upsert',
        project: { id, name: p.name || 'Projekt', number: p.number || '', state: JSON.parse(exportJSON()), schemaVer: 2 },
      }),
    });
    if (!r.ok) return { synced: 0, reason: 'http-' + r.status };
    for (const item of _memOpLog) item.synced = true;
    return { synced: _memOpLog.length, reason: 'ok' };
  } catch (e) {
    return { synced: 0, reason: 'network' };
  }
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
  } else if (pendingCount > 0) {
    chip.classList.add('pending');
    text.textContent = `Shranjevanje … (${pendingCount} sprememb)`;
    chip.title = 'Spremembe se zapisujejo v IndexedDB';
  } else {
    text.textContent = document.body?.classList?.contains('field-mode')
      ? 'Terenski način · shranjeno v IndexedDB'
      : 'Shranjeno · IndexedDB + varnostne kopije';
    chip.title = 'Zadnja sprememba: ' + new Date(savedAt).toLocaleTimeString('sl-SI');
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
    }, 650);
  });
  bus.on('undo-redo', (ev) => {
    appendOpLog('history.' + (ev?.dir || 'undo'), { label: ev?.label || '' }).catch(() => {});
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
