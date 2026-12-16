// Lahek javni vstopni pogon (v2.0.0):
// Za javne obiskovalce na /, /izris/*, /ponudba/*, /projekti, /salon in /osebje (pred prijavo)
// zažene SAMO prodajni portal WoodCore® brez 2D/3D CAD studia in brez 40+ inženirskih paketov.
// Celoten CAD Studio (main.js) se naloži dinamično šele ob prijavi Pisarne/Monterja ali ogledu 3D ponudbe (#share=...).

import {
  initPortals,
  hasStaffPortalSession,
  setStudioBootHandler,
  setCustomerQuoteOpener,
} from './portals.js';
import { initSettings } from './settings.js';

let _studioPromise = null;

function ensureStudio() {
  if (!_studioPromise) {
    _studioPromise = import('./main.js').then((m) => {
      if (m && typeof m.bootStudio === 'function') m.bootStudio();
      return m;
    });
  }
  return _studioPromise;
}

function wirePublicPWA() {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof location !== 'undefined' && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

function needsImmediateStudio() {
  if (typeof location === 'undefined') return hasStaffPortalSession();
  const h = location.hash || '';
  const s = location.search || '';
  const path = (location.pathname || '/').replace(/\/+$/, '') || '/';
  if (h.startsWith('#share=') || h.startsWith('#nalog=')) return true;
  if (/[?&](share|nalog)=/.test(s)) return true;
  if (/[?&]oauth_ok=(pisarna|monter)\b/i.test(s)) return true;
  if (!hasStaffPortalSession()) return false;
  // Lokalna seja osebja: studio bootaj samo ob eksplicitnem namenu (ne na javnem '/').
  if (path === '/monter' || path === '/pisarna' || path === '/portal' || path === '/osebje') return true;
  if (/[?&](portal|vloga|pogled)=(monter|pisarna)\b/i.test(s)) return true;
  if (/[?&]open=(monter|pisarna)\b/i.test(s)) return true;
  return false;
}

setStudioBootHandler(() => ensureStudio());
setCustomerQuoteOpener(async (snap) => {
  const m = await ensureStudio();
  if (m && typeof m.openCustomerView === 'function') m.openCustomerView(snap);
});

if (needsImmediateStudio()) {
  ensureStudio();
} else {
  if (typeof window !== 'undefined') window.__ROKSAL_PUBLIC_ENTRY__ = true;
  initSettings();
  wirePublicPWA();
  initPortals();
  import('./help.js').then(m => m.initHelp()).catch(() => { /* tiho */ });
  import('./tutorials.js').then(m => m.initTutorials()).catch(() => { /* tiho */ });
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        const authModal = document.getElementById('modal-portal-auth');
        if (authModal && authModal.classList.contains('open')) authModal.classList.remove('open');
      }
    });
  }
}

// Predogled UX komponent v sekciji #ux-komponente (neodvisno od prijave).
import('./ux-demo.js').then(m => m.initUxDemo()).catch(() => { /* tiho */ });
