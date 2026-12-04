// Terenski tok in stanje shranjevanja: statusna značka v glavi, sledenje čakajočim
// spremembam, odziv na izgubo/povrnitev povezave. Delo na terenu poteka lokalno
// (offline-first) in se varuje z varnostnimi kopijami – brez izgube podatkov.
import { state, bus, saveLocal } from './state.js';
import { pushBackup } from './versions.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

let pendingCount = 0;
let savedAt = Date.now();
let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

export function syncStatus() {
  return {
    online,
    pending: pendingCount,
    savedAt,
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
    text.textContent = 'Brez povezave · delo poteka lokalno';
    chip.title = 'Povezava ni na voljo – vse spremembe se shranjujejo lokalno in varujejo z varnostnimi kopijami';
  } else if (pendingCount > 0) {
    chip.classList.add('pending');
    text.textContent = `Shranjevanje … (${pendingCount} sprememb)`;
    chip.title = 'Spremembe se shranjujejo';
  } else {
    text.textContent = document.body?.classList?.contains('field-mode')
      ? 'Terenski način · shranjeno lokalno'
      : 'Shranjeno · lokalno + varnostne kopije';
    chip.title = 'Zadnja sprememba: ' + new Date(savedAt).toLocaleTimeString('sl-SI');
  }
}

export function initSync() {
  if (typeof document === 'undefined') return;
  let settleTimer = null;
  bus.on('change', () => {
    pendingCount++;
    renderChip();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      // saveLocal iz state.js ima 400 ms debounce – po njem so podatki na disku
      pendingCount = 0;
      savedAt = Date.now();
      renderChip();
    }, 650);
  });
  const onOff = () => {
    online = false;
    pushBackup(true); // pred izgubo povezave zagotovimo trdno kopijo
    renderChip();
  };
  const onOn = () => {
    online = true;
    renderChip();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('offline', onOff);
    window.addEventListener('online', onOn);
  }
  renderChip();
}
