// Varnostne kopije projekta: samodejne in ročne, shranjene v IndexedDB (z
// localStorage rezervo) – odgovor na največje tveganje pregleda: „localStorage
// je edina shramba → napoved izgube podatkov“. Ob odpovedi zapisa se samodejno
// ustvari varnostna kopija in uporabniku ponudi prenos.
import { state, bus, exportJSON, importJSON, commit } from './state.js';

const DB_NAME = 'roksal-backup';
const DB_STORE = 'backups';
const MAX_BACKUPS = 5;
const LS_PREFIX = 'roksal-backup-';

function openDB() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'ts' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}

async function idbPut(rec) {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(rec);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) { resolve(false); }
  });
}
async function idbAll() {
  const db = await openDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch (e) { resolve([]); }
  });
}
async function idbDelete(ts) {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete(ts);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) { resolve(false); }
  });
}

// zapis varnostne kopije (IndexedDB → localStorage rezerva)
let _lastTs = 0;
export async function saveBackup(reason = 'ročno') {
  _lastTs = Math.max(Date.now(), _lastTs + 1); // monoton edinstven ključ (tudi v isti ms)
  const rec = {
    ts: _lastTs,
    reason,
    name: state.project?.name || 'projekt',
    number: state.project?.number || '',
    data: exportJSON(),
  };
  let okStore = await idbPut(rec);
  if (!okStore) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LS_PREFIX + rec.ts, rec.data);
      okStore = true;
    } catch (e) { /* ni prostora – pomnilnik ostane */ }
  }
  // rotacija: obdrži zadnjih MAX_BACKUPS
  const all = await listBackups();
  if (all.length > MAX_BACKUPS) {
    for (const old of all.slice(0, all.length - MAX_BACKUPS)) {
      await idbDelete(old.ts);
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(LS_PREFIX + old.ts); } catch (e) { /* tiho */ }
    }
  }
  return rec;
}

// seznam varnostnih kopij (IndexedDB + localStorage rezerva, najnovejše prve)
export async function listBackups() {
  let recs = await idbAll();
  if (typeof localStorage !== 'undefined') {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LS_PREFIX)) {
          const ts = parseInt(k.slice(LS_PREFIX.length), 10);
          if (isFinite(ts) && !recs.find(r => r.ts === ts)) {
            recs.push({ ts, reason: 'rezerva', name: 'projekt', number: '', data: localStorage.getItem(k) });
          }
        }
      }
    } catch (e) { /* tiho */ }
  }
  return recs.sort((a, b) => b.ts - a.ts);
}

// obnovitev projekta iz varnostne kopije
export async function restoreBackup(ts) {
  const all = await listBackups();
  const rec = all.find(r => r.ts === ts);
  if (!rec || !rec.data) return false;
  try {
    // pred zamenjavo shranimo trenutno stanje kot varnostno kopijo
    await saveBackup('pred obnovo');
    importJSON(rec.data);
    return true;
  } catch (e) { return false; }
}

export function downloadBackup(ts = null) {
  return listBackups().then((all) => {
    const rec = ts ? all.find(r => r.ts === ts) : null;
    const data = rec ? rec.data : exportJSON();
    const blob = new Blob([data], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `varnostna-kopija-${state.project?.number || 'projekt'}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return true;
  });
}

// samodejna varnostna kopija ob odpovedi zapisa v localStorage (kvota!)
export function backupOnQuotaFailure() {
  saveBackup('kvota polna – samodejno').then(() => {
    if (typeof document !== 'undefined') {
      import('./measure.js').then(({ toast }) => {
        toast('Shranjevanje na disk ni uspelo – samodejna varnostna kopija je pripravljena. Prenesite jo (Datoteka → Varnostne kopije).', {
          label: 'Prenesi kopijo',
          fn: () => downloadBackup(),
        });
      }).catch(() => { /* tiho */ });
    }
  });
}

// periodično: varnostna kopija vsakih 5 minut, če so spremembe
let lastBackupTs = 0;
export function initBackup() {
  if (typeof document === 'undefined') return;
  bus.on('change', () => {
    const now = Date.now();
    if (now - lastBackupTs > 5 * 60 * 1000) {
      lastBackupTs = now;
      saveBackup('samodejno (5 min)').catch(() => { /* tiho */ });
    }
  });
}

// vmesnik: seznam varnostnih kopij v projektni knjižnici
export function initBackupUI() {
  const host = typeof document !== 'undefined' ? document.getElementById('backup-list') : null;
  if (!host) return;
  const render = async () => {
    const all = await listBackups();
    host.innerHTML = `<h4>Varnostne kopije (${all.length})</h4>
      <p class="hint">Samodejne kopije (vsakih 5 minut) in ročne – zaščita pred izgubo podatkov. Shranjene lokalno (IndexedDB).</p>
      <div class="row" style="gap:8px;margin:8px 0">
        <button class="btn primary small" id="bk-save">Nova varnostna kopija</button>
        <button class="btn small" id="bk-download">Prenesi trenutni projekt (JSON)</button>
      </div>
      <table class="data"><thead><tr><th>Čas</th><th>Projekt</th><th>Razlog</th><th></th></tr></thead><tbody>
      ${all.slice(0, 8).map(r => `<tr>
        <td>${new Date(r.ts).toLocaleString('sl-SI')}</td>
        <td>${String(r.name || '').replace(/</g, '&lt;')} ${r.number ? '(' + String(r.number).replace(/</g, '&lt;') + ')' : ''}</td>
        <td class="muted">${String(r.reason || '').replace(/</g, '&lt;')}</td>
        <td><button class="mini" data-bk-restore="${r.ts}">Obnovi</button>
            <button class="mini" data-bk-dl="${r.ts}">Prenesi</button></td>
      </tr>`).join('') || '<tr><td colspan="4" class="muted">Ni varnostnih kopij</td></tr>'}
      </tbody></table>`;
    host.querySelector('#bk-save')?.addEventListener('click', async () => {
      await saveBackup('ročno');
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Varnostna kopija shranjena'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2600); }
      render();
    });
    host.querySelector('#bk-download')?.addEventListener('click', () => downloadBackup());
    host.querySelectorAll('[data-bk-restore]').forEach(b => b.addEventListener('click', async () => {
      const okR = await restoreBackup(+b.dataset.bkRestore);
      const t = document.getElementById('toast');
      if (t) { t.textContent = okR ? 'Projekt obnovljen iz varnostne kopije' : 'Obnova ni uspela'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
      render();
    }));
    host.querySelectorAll('[data-bk-dl]').forEach(b => b.addEventListener('click', () => downloadBackup(+b.dataset.bkDl)));
  };
  render();
  // osveži ob odprtju modalne knjižnice
  document.getElementById('btn-projects')?.addEventListener('click', () => setTimeout(render, 120));
}
