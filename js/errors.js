// Zajem napak: globalna handlerja (napake in zavrnjene obljube) v obročasti dnevnik
// (50 zapisov, lokalno). Namen: uporabnik dobi jasno obvestilo in lahko PRENESI
// poročilo o napakah za podporo; ko bo na voljo Sentry DSN, se isti zapisi
// posredujejo tudi tja (pripravljeno – glej forwardToSentry).
const LS_ERR = 'roksal-errors';
let log = [];
let toastShown = false;

export function logError(kind, message, stack) {
  try {
    log.unshift({
      t: new Date().toISOString(),
      kind: String(kind || 'error'),
      message: String(message || '(brez sporočila)').slice(0, 300),
      stack: String(stack || '').slice(0, 600),
    });
    log = log.slice(0, 50);
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_ERR, JSON.stringify(log));
  } catch (e) { /* tiho */ }
}

function notifyOnce() {
  if (toastShown || typeof document === 'undefined') return;
  toastShown = true;
  import('./measure.js').then(({ toast }) => {
    toast('Prišlo je do napake – podrobnosti so v pomoči (Prenesi poročilo o napakah).');
  }).catch(() => { /* tiho */ });
}

export function initErrorLog() {
  if (typeof window === 'undefined') return;
  try {
    if (typeof localStorage !== 'undefined') {
      const prev = JSON.parse(localStorage.getItem(LS_ERR) || '[]');
      if (Array.isArray(prev)) log = prev.slice(0, 50);
    }
  } catch (e) { /* tiho */ }
  window.addEventListener('error', (ev) => {
    logError('error', ev.message, ev.error && ev.error.stack);
    notifyOnce();
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason;
    logError('unhandledrejection', r && (r.message || r), r && r.stack);
    notifyOnce();
  });
}

export function errorReport() {
  return JSON.stringify({
    app: 'Roksal WPC Studio',
    generated: new Date().toISOString(),
    ua: typeof navigator !== 'undefined' ? String(navigator.userAgent).slice(0, 120) : '',
    errors: log,
  }, null, 2);
}

export function downloadErrorReport() {
  if (typeof document === 'undefined') return;
  const blob = new Blob([errorReport()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `porocilo-o-napakah-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// pripravljeno za Sentry: ko bo DSN nastavljen, se zapisi posredujejo tudi zunaj
export function forwardToSentry() { /* namerno prazno – brez zunanjih storitev do odločitve */ }
