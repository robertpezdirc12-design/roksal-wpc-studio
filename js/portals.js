// 3 ločeni portali dostopa za Roksal d.o.o. (WoodCore®):
//   1) PISARNA (geslo pisarne) – polni dostop: cenik, marže, nabiralnik povpraševanj, ponudbe, izdaja nalogov monterjem.
//   2) MONTER (osebni PIN ali povezava #nalog=...) – strogo tehnični pogled BREZ CEN (€), zaklenjena vloga,
//      dodeljeni delovni nalogi, meritve, razrez z QR nalepkami, WoodCore 15-letna kontrola in primopredajni zapisnik s podpisom.
//   3) STRANKA (javni WoodCore konfigurator povpraševanja + osebni portal ponudbe s kodo/#share=...) –
//      popolnoma ločeno od pisarniškega CAD vmesnika in cenika surovih palic.

import { state, newState, hasProjectWork, commit, flushLocalSave, clearPersistedMonterRole, bus, WOODCORE_COLORS, woodcoreColorById, woodcoreColorsForProfile, woodcoreColorAvailable, profileById, importJSON, exportJSON } from './state.js';
import { mountCustomerChat, openMonterAiDrawer } from './airoles.js';
import { dismissWelcomeOverlay } from './welcome.js';
import { compareStockLengths } from './cutplan.js';
import { kontroleZaKategorijo, tezaTerase, tezaOgraje, DECK_PRIVZETO } from './portalkontrole.js';

let _studioBridge = {};

const normalizePortalRole = (value) => ({
  monter: 'monter', installer: 'monter',
  pisarna: 'pisarna', office: 'pisarna',
  stranka: 'stranka', customer: 'stranka',
})[String(value || '').trim().toLowerCase()] || '';

export function resolvePortalIntent(pathname = '/', search = '', hash = '') {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/';
  if (path === '/monter' || path.startsWith('/monter/')) return 'monter';
  if (path === '/pisarna' || path.startsWith('/pisarna/')) return 'pisarna';
  if (path === '/stranka' || path.startsWith('/stranka/')) return 'stranka';
  const query = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const fragment = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  for (const key of ['vloga', 'pogled', 'portal']) {
    const role = normalizePortalRole(query.get(key) || fragment.get(key));
    if (role) return role;
  }
  if (path === '/osebje' || path === '/portal') return 'pisarna';
  return '';
}

export function registerStudioBridge(fns = {}) {
  _studioBridge = { ..._studioBridge, ...fns };
}

function applyPermissions() {
  if (typeof document === 'undefined') return;
  // Pult monterja: če še ni v DOM, ga zgradimo, ko bo stran pripravljena (sicer bar pusti praznino).
  const curSess = getPortalSession();
  if (curSess?.portal !== 'pisarna' && curSess?.portal !== 'stranka' && state.user?.role === 'monter' && !el('monter-portal-bar')) scheduleRoleSync();
  if (_studioBridge.applyPermissions) {
    _studioBridge.applyPermissions();
    return;
  }
  if (hasStaffPortalSession()) {
    import('./versions.js').then((m) => m.applyPermissions && m.applyPermissions()).catch(() => {});
  }
}

function toast(msg) {
  if (typeof document === 'undefined') return;
  const box = document.getElementById('toast');
  if (!box) return;
  box.textContent = String(msg || '');
  box.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => box.classList.remove('show'), 3200);
}

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SESS_KEY = 'roksal-portal-session-v1';
const CP_DRAFT_KEY = 'roksal-cp-draft-v1';
const CP_DESIGNS_KEY = 'roksal-cp-saved-designs-v1';
const INQ_LS_KEY = 'roksal-inquiries-v1';
const WO_LS_KEY = 'roksal-workorders-v1';
const SHARE_LS_KEY = 'roksal-shares-local-v1';

const GOOGLE_G_SVG = `<svg class="g-ico" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.55-5.17 3.55-8.97z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.24A7.2 7.2 0 0 1 4.9 12c0-.78.14-1.54.38-2.24V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.93.46 3.77 1.29 5.38l3.99-3.14z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/></svg>`;

let _googleConfigured = false;
let _myItemsCache = { loaded: false, inquiries: [], quotes: [] };

export function getVerifiedGoogleIdentity() {
  const s = getPortalSession();
  if (s && s.provider === 'google' && s.email) {
    return { name: s.name || '', email: s.email, sub: s.sub || '', role: s.portal || s.role || 'stranka' };
  }
  return null;
}

export function startGoogleOAuth(target = 'auto', customReturnTo = '') {
  if (typeof window === 'undefined' || typeof location === 'undefined') return;
  saveCustomerDraft();
  let ret = customReturnTo;
  if (!ret) {
    const u = new URL(location.href);
    u.searchParams.delete('oauth_ok');
    u.searchParams.delete('oauth_err');
    u.searchParams.delete('oauth_email');
    ret = u.pathname + u.search + u.hash;
  }
  const url = `/api/access?oauth=google_start&target=${encodeURIComponent(target)}&return_to=${encodeURIComponent(ret || '/')}`;
  window.location.href = url;
}

let _onOfficeUnlockCb = null;
export function setOfficeUnlockHandler(fn) { _onOfficeUnlockCb = fn; }

let _ensureStudioCb = null;
export function setStudioBootHandler(fn) { _ensureStudioCb = fn; }

// Strežniška seja pisarne/monterja, zaznana na javni strani (ne vsili Studia). Uporabi jo gumb "← Pisarna".
let _serverStaffSession = null;

let _portalsInitialized = false;

export function hasStaffPortalSession() {
  const s = getPortalSession();
  return !!(s && (s.portal === 'pisarna' || s.portal === 'monter'));
}

export async function logoutPortalSession() {
  savePortalSession(null);
  _serverStaffSession = null;
  _monterOrders = [];
  _activeWorkOrder = null;
  _myItemsCache = { loaded: false, inquiries: [], quotes: [] };
  const officeHost = el('office-container');
  if (officeHost) officeHost.replaceChildren();
  const mbar = el('monter-portal-bar');
  if (mbar) { mbar.innerHTML = ''; mbar.hidden = true; }
  state.user = { role: 'upravitelj', name: 'Projektant' };
  document.body.classList.remove('field-mode', 'role-monter', 'portal-monter', 'portal-pisarna', 'portal-stranka');
  syncMonterFoldState(false);
  bus.emit('portal-logout');
  document.querySelectorAll('.tab-page').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => { b.classList.remove('active'); b.removeAttribute('aria-current'); });
  if (typeof location !== 'undefined' && typeof history !== 'undefined' && history.replaceState) {
    if (/^\/(monter|pisarna|portal|osebje|stranka)(\/|$)/i.test(location.pathname || '') || (location.hash || '').startsWith('#nalog=')) {
      try { history.replaceState(null, '', '/'); } catch { /* tiho */ }
    }
  }
  // Ena aktivna vloga naenkrat: počisti morebitno prejšnjo sejo monterja v lokalni shrambi (ne briše projekta).
  clearPersistedMonterRole();
  syncRoleBodyClasses();
  applyPermissions();
  renderPortalAuthBody();
  let serverRevoked = false;
  let revokeError = '';
  try {
    const response = await fetch('/api/access', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
    const result = await response.json().catch(() => ({}));
    serverRevoked = response.ok && result.ok === true;
    revokeError = result.error || '';
  } catch (e) { revokeError = 'Strežnik ni dosegljiv.'; }
  closePortalAuthModal();
  enterCustomerPortal('', { tab: 'home' });
  syncPublicSeo('/');
  applyPermissions();
  toast(serverRevoked
    ? 'Odjavljeni – strežniška seja je razveljavljena.'
    : `Lokalna odjava je zaključena, strežniškega preklica seje ni bilo mogoče potrditi${revokeError ? `: ${revokeError}` : '.'}`);
}

export const ROKSAL_INSTALLERS = [];

function setInstallerRoster(list) {
  if (!Array.isArray(list) || !list.length) return;
  const cleaned = list.map((s) => String(s || '').trim()).filter(Boolean);
  if (!cleaned.length) return;
  ROKSAL_INSTALLERS.splice(0, ROKSAL_INSTALLERS.length, ...cleaned);
  bus.emit('portal-data-change');
}

function csprngToken(byteLen = 8) {
  const arr = new Uint8Array(byteLen);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteLen; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

const FINANCIAL_KEYS = new Set([
  'cena', 'total', 'net', 'ddv', 'offer', 'araba', 'arabaCfg', 'arabaEur', 'arabaPct',
  'price', 'stripeUrl', 'iban', 'sov', 'quoteFlow', 'priceDelta',
  'discount', 'popust', 'margin', 'marza', 'unitPrice',
]);

export function stripClientFinancials(val) {
  if (Array.isArray(val)) return val.map(stripClientFinancials);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (FINANCIAL_KEYS.has(k)) continue;
      out[k] = stripClientFinancials(v);
    }
    return out;
  }
  return val;
}

function scrubRuntimeMonterPrices() {
  if (Array.isArray(state.catalog)) {
    for (const p of state.catalog) { if (p && typeof p === 'object') p.cena = 0; }
  }
  if (state.order && typeof state.order === 'object') {
    delete state.order.offer;
    delete state.order.arabaCfg;
    delete state.order.quoteFlow;
  }
}

function portalAuthHeaders() {
  const sess = getPortalSession();
  const h = { 'Content-Type': 'application/json' };
  if (sess && sess.token) h.Authorization = `Bearer ${sess.token}`;
  return h;
}

// ---- Lokalni + strežniški most (deluje prek /api/store IN med zavihki brez baze) ----
function readLsList(key) {
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { return []; }
}
function writeLsList(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list.slice(0, 120))); } catch (e) { /* tiho */ }
}
export function cacheLocalShare(shareId, snap) {
  if (!shareId || !snap || typeof localStorage === 'undefined') return;
  try {
    const map = JSON.parse(localStorage.getItem(SHARE_LS_KEY) || '{}');
    map[shareId] = snap;
    localStorage.setItem(SHARE_LS_KEY, JSON.stringify(map));
  } catch (e) { /* tiho */ }
}
export function readLocalShare(shareId) {
  try {
    const map = JSON.parse(localStorage.getItem(SHARE_LS_KEY) || '{}');
    return map[shareId] || null;
  } catch (e) { return null; }
}

// ---- Seja portala ----
export function getPortalSession() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(SESS_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s && s.exp && Date.now() > s.exp) {
      sessionStorage.removeItem(SESS_KEY);
      return null;
    }
    return s;
  } catch (e) { return null; }
}

function savePortalSession(sess) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (!sess) sessionStorage.removeItem(SESS_KEY);
    else sessionStorage.setItem(SESS_KEY, JSON.stringify(sess));
  } catch (e) { /* tiho */ }
}

export function isLockedCustomerSession() {
  const s = getPortalSession();
  return !!(s && s.portal === 'stranka');
}

export function isLockedInstallerSession() {
  const s = getPortalSession();
  return !!(s && s.portal === 'monter');
}

// ---- Uveljavitev pravic in strogega skrivanja cen za Monterja in Stranko ----
// Značko in pult monterja osvežimo, ko so objekti v DOM (po pripravljenosti aplikacije), sicer bar obstane prazen.
let _roleSyncPending = false;
function scheduleRoleSync() {
  if (_roleSyncPending || typeof window === 'undefined') return;
  _roleSyncPending = true;
  setTimeout(() => { _roleSyncPending = false; syncRoleBodyClasses(); }, 0);
}

function syncMonterFoldState(isMonter) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('details[data-monter-fold]').forEach((d) => {
    d.open = !isMonter;
  });
}

export function syncRoleBodyClasses() {
  if (typeof document === 'undefined') return;
  const sess = getPortalSession();
  const isPisarna = sess?.portal === 'pisarna';
  // Seja portala je glavni vir resnice: zastarel state.user.role = 'monter' iz localStorage/IndexedDB
  // ali uvoženega JSON-a ne sme nikoli skriti Pisarne ali prikazati vrstice MONTER · BREZ CEN.
  if (isPisarna && state.user?.role === 'monter' && !state.user?.rolePreview) {
    state.user = { role: 'upravitelj', name: sess.name || 'Pisarna Kranj', ...(sess.email ? { email: sess.email, provider: sess.provider } : {}) };
  }
  const role = (isPisarna && !state.user?.rolePreview) ? 'upravitelj' : (state.user?.role || 'upravitelj');
  const isMonter = !isPisarna && (role === 'monter' || sess?.portal === 'monter');
  const cpHost = el('customer-portal');
  // Razred portal-stranka skrije CAD Studio (CSS display:none). Če je portal zaprt,
  // razreda NE smemo dodati – sicer ostaneta skrita oba pogleda in stran je prazna.
  const isStranka = sess?.portal === 'stranka' && !!cpHost && !cpHost.hidden;

  if (isPisarna) {
    document.body.classList.remove('field-mode', 'role-monter', 'portal-monter', 'portal-stranka');
    const mbar = el('monter-portal-bar');
    if (mbar) { mbar.innerHTML = ''; mbar.hidden = true; }
  }
  document.body.classList.toggle('role-monter', isMonter);
  document.body.classList.toggle('portal-monter', !isPisarna && sess?.portal === 'monter');
  document.body.classList.toggle('portal-stranka', isStranka);
  document.body.classList.toggle('cp-open', !!(cpHost && !cpHost.hidden));
  document.body.classList.toggle('portal-pisarna', isPisarna);
  syncMonterFoldState(isMonter);

  // Sensitive office data must not remain inspectable in the DOM for customer/installer sessions.
  if (isMonter || isStranka) {
    const office = el('office-container');
    if (office) office.replaceChildren();
  }

  const rs = el('role-select');
  if (rs) {
    if (sess?.portal === 'monter') {
      rs.value = 'monter';
      rs.disabled = true;
      rs.title = 'Seja monterja je zaklenjena – za dostop do Pisarne kliknite »Portal« in vnesite geslo pisarne.';
    } else if (sess?.portal === 'stranka') {
      rs.disabled = true;
    } else {
      rs.disabled = false;
    }
  }

  // Posodobi #value-badge in #save-indicator (brez € / cen za monterja tudi v DOM in tooltipih)
  const vb = el('value-badge');
  if (vb && isMonter) {
    vb.hidden = true;
    vb.textContent = '';
    vb.removeAttribute('aria-label');
    vb.removeAttribute('title');
  }
  const si = el('save-indicator');
  if (si) {
    si.title = isMonter
      ? 'Kliknite za zgodovino sprememb'
      : 'Kliknite za zgodovino sprememb in vpliv na ceno (Δ €)';
  }
  // Če je monter, preprečimo razvrščanje kosovnice po ceni in zapremo morebitni zavihek Pisarna
  if (isMonter) {
    const bomSortEl = el('bom-sort');
    if (bomSortEl && bomSortEl.value === 'value') {
      bomSortEl.value = 'pos';
      bomSortEl.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
    if (el('tab-office')?.classList.contains('active')) {
      document.querySelector('.tab-btn[data-tab="measure"]')?.click();
    }
    el('modal-catalog')?.classList.remove('open');
  }
  // Obvestilo glavnim pogledom (npr. ponovni izris #value-badge ob preklopu vloge)
  bus.emit('role-change', isMonter ? 'monter' : role);

  // Posodobi značko aktivnega dostopa v glavi
  const pBtn = el('btn-portal-switch');
  if (pBtn) {
    const gBadge = sess?.provider === 'google' ? ' ✓' : '';
    if (sess?.portal === 'monter') {
      pBtn.textContent = `🔧 Monter: ${sess.name || 'Teren'}${gBadge}`;
      pBtn.className = 'btn tb-ghost portal-chip monter';
    } else if (sess?.portal === 'pisarna') {
      pBtn.textContent = `🏢 ${sess.name || 'Pisarna Kranj'}${gBadge}`;
      pBtn.className = 'btn tb-ghost portal-chip pisarna';
    } else if (sess?.portal === 'stranka') {
      pBtn.textContent = sess.email ? `🏠 ${sess.name || sess.email}${gBadge}` : '🏠 Portal stranke';
      pBtn.className = 'btn tb-ghost portal-chip stranka';
    } else {
      pBtn.textContent = '🔑 Portali (3)';
      pBtn.className = 'btn tb-ghost portal-chip';
    }
  }

  renderMonterBar();
}

// ==================== 1. PRIJAVA V PORTALE (Pisarna / Monter / Stranka) ====================
let _authTarget = 'pisarna';

export function openPortalAuthModal(defaultPortal = 'pisarna') {
  _authTarget = defaultPortal;
  const m = el('modal-portal-auth');
  if (!m) return;
  renderPortalAuthBody();
  m.classList.add('open');
  setTimeout(() => {
    (el('pa-secret-input') || el('pa-quote-code'))?.focus?.();
  }, 40);
}

export function closePortalAuthModal() {
  el('modal-portal-auth')?.classList.remove('open');
}

function portalAuthSessionIsReal(sess) { return !!sess && !(sess.portal === 'stranka' && !sess.email); }

function renderPortalAuthBody() {
  const host = el('portal-auth-body');
  if (!host) return;
  const sess = getPortalSession();
  host.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px"><span class="muted" style="font-size:12px">Izberite dostop</span><button type="button" class="help-q" data-help-id="portals-overview" aria-label="Pomoč: portali" title="Pomoč o portalih">?</button></div>
    <div class="pa-tabs" role="group" aria-label="Izbira dostopa">
      <button type="button" class="pa-tab ${_authTarget === 'stranka' ? 'active' : ''}" data-pa-tab="stranka" aria-pressed="${_authTarget === 'stranka' ? 'true' : 'false'}">
        <b>🏠 Stranka</b><span>Izračun povpraševanja ali ogled ponudbe</span>
      </button>
      <button type="button" class="pa-tab ${_authTarget === 'monter' ? 'active' : ''}" data-pa-tab="monter" aria-pressed="${_authTarget === 'monter' ? 'true' : 'false'}">
        <b>🔧 Monter</b><span>Tehnični nalogi, meritve & razrez (brez cen)</span>
      </button>
      <button type="button" class="pa-tab ${_authTarget === 'pisarna' ? 'active' : ''}" data-pa-tab="pisarna" aria-pressed="${_authTarget === 'pisarna' ? 'true' : 'false'}">
        <b>🏢 Pisarna Kranj</b><span>Cenik, ponudbe, povpraševanja & nalogi</span>
      </button>
    </div>

    ${portalAuthSessionIsReal(sess) ? `<div class="pa-active-banner">
      <span>Trenutno prijavljeni: <b>${esc((sess.portal || '').toUpperCase())} – ${esc(sess.name || '')}</b>${sess.email ? ` <span class="muted">(${esc(sess.email)})</span>` : ''}</span>
      <button type="button" class="btn small" id="pa-logout-btn">Odjava</button>
    </div>` : ''}

    ${_googleConfigured ? `
    <div class="pa-sso-bar">
      <button type="button" class="btn google-sso-btn" id="pa-google-auto" data-google-target="${esc(_authTarget === 'stranka' ? 'stranka' : (_authTarget === 'monter' ? 'monter' : 'auto'))}">
        ${GOOGLE_G_SVG}
        <span>${_authTarget === 'stranka' ? 'Prijava stranke z Googlom (1-klik podatki & Moji projekti)' : (_authTarget === 'monter' ? 'Prijava monterja z Googlom na telefonu (30-dnevna seja)' : 'Prijava z Googlom za pooblaščene račune Roksal d.o.o.')}</span>
      </button>
      <div class="muted" style="font-size:11.5px;margin-top:4px">
        Varna strežniška prijava OAuth 2.0 + PKCE · <b>Google SSO aktiven</b>
      </div>
    </div>
    ` : ''}

    ${_authTarget === 'stranka' ? `
      <div class="pa-pane">
        <p style="margin:0 0 10px">Dobrodošli pri <b>Roksal d.o.o. – WoodCore® WPC</b> (15-letna garancija, salon Savska Loka 21, Kranj). <b>Konfigurator deluje takoj brez obvezne prijave:</b></p>
        <div class="pa-stranka-cards">
          <div class="pa-scard">
            <b>Novo povpraševanje (brez registracije)</b>
            <p class="muted">Izrišite svojo WoodCore teraso, ograjo, pregradno steno ali napušč, izberite barvo in pošljite povpraševanje v salon Kranj.</p>
          </div>
          <div class="pa-scard">
            <b>Že imate kodo ponudbe?</b>
            <label for="pa-quote-code" class="sr-only">Koda ponudbe</label>
            <input id="pa-quote-code" placeholder="Vpišite kodo ponudbe (npr. sh-...) ali pustite prazno" aria-label="Koda ponudbe">
          </div>
        </div>
        <div class="pa-err" id="pa-err" hidden></div>
        <div class="row right" style="margin-top:12px;gap:8px">
          <button type="button" class="btn" id="pa-cancel-btn">Prekliči</button>
          <button type="button" class="btn primary" id="portal-auth-submit">Vstopi v portal za stranko →</button>
        </div>
      </div>
    ` : _authTarget === 'monter' ? `
      <div class="pa-pane">
        <p style="margin:0 0 10px">Vnesite svoj <b>osebni PIN monterja</b> ali <b>oznako delovnega naloga</b> iz SMS-a / e-pošte:</p>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <label class="grow">PIN monterja (delavnica / teren)
            <input id="pa-secret-input" type="password" inputmode="numeric" autocomplete="off" placeholder="Vnesite osebni PIN">
          </label>
          <label class="grow">Št. delovnega naloga (izbirno)
            <input id="pa-wo-code" placeholder="npr. DN-...">
          </label>
        </div>
        <p class="hint" style="margin:6px 0 0">Dostop je omejen na pooblaščeno terensko ekipo Roksal d.o.o.</p>
        <div class="pa-err" id="pa-err" hidden></div>
        <div class="row right" style="margin-top:12px;gap:8px">
          <button type="button" class="btn" id="pa-cancel-btn">Prekliči</button>
          <button type="button" class="btn primary" id="portal-auth-submit">Prijava monterja →</button>
        </div>
      </div>
    ` : `
      <div class="pa-pane">
        <p style="margin:0 0 10px">Vnesite <b>geslo Pisarne Roksal Kranj</b> za vstop v projektantsko in komercialno okolje:</p>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <label class="grow">Ime svetovalca / projektanta
            <input id="pa-office-name" value="${esc(sess?.portal === 'pisarna' ? sess.name : '')}" placeholder="npr. Pisarna Kranj">
          </label>
          <label class="grow">Geslo pisarne
            <input id="pa-secret-input" type="password" autocomplete="current-password" placeholder="Vnesite geslo pisarne">
          </label>
        </div>
        <p class="hint" style="margin:6px 0 0">Dostop samo za pooblaščeno osebje Roksal d.o.o. Kranj.</p>
        <div class="pa-err" id="pa-err" hidden></div>
        <div class="row right" style="margin-top:12px;gap:8px">
          <button type="button" class="btn" id="pa-cancel-btn">Prekliči</button>
          <button type="button" class="btn primary" id="portal-auth-submit">Odpri Pisarno →</button>
        </div>
      </div>
    `}`;

  host.querySelectorAll('[data-pa-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      _authTarget = b.dataset.paTab;
      renderPortalAuthBody();
    });
  });
  el('pa-cancel-btn')?.addEventListener('click', closePortalAuthModal);
  el('pa-logout-btn')?.addEventListener('click', () => logoutPortalSession());
  el('pa-google-auto')?.addEventListener('click', (ev) => {
    const tgt = ev.currentTarget?.dataset?.googleTarget || 'auto';
    startGoogleOAuth(tgt);
  });
  el('pa-secret-input')?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') el('portal-auth-submit')?.click();
  });
  el('pa-quote-code')?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') el('portal-auth-submit')?.click();
  });
  el('portal-auth-submit')?.addEventListener('click', handlePortalSubmit);
}

function showAuthErr(msg) {
  const box = el('pa-err');
  if (!box) return;
  box.textContent = msg;
  box.hidden = false;
}

async function handlePortalSubmit() {
  if (_authTarget === 'stranka') {
    const code = (el('pa-quote-code')?.value || '').trim();
    closePortalAuthModal();
    enterCustomerPortal(code);
    return;
  }

  if (_authTarget === 'monter') {
    const pin = (el('pa-secret-input')?.value || '').trim();
    const woCode = (el('pa-wo-code')?.value || '').trim();
    if (!pin && !woCode) {
      showAuthErr('Vnesite PIN monterja ali številko delovnega naloga.');
      return;
    }
    if (pin) {
      let okLogin = false;
      let installerName = 'Monter';
      let token = '';
      try {
        const r = await fetch('/api/access', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'login.installer', pin }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) {
          okLogin = true;
          installerName = j.session?.name || 'Monter';
          token = j.token || '';
        } else {
          showAuthErr(j.error || 'Neveljaven PIN monterja.');
          return;
        }
      } catch (e) {
        // Fail-closed: ob nedosegljivem strežniku prijava s PIN-om ni nikoli dovoljena lokalno!
        showAuthErr('Strežnik za preverjanje dostopa ni dosegljiv. Preverite povezavo in poskusite znova.');
        return;
      }
      if (!okLogin) {
        showAuthErr('Neveljaven PIN monterja.');
        return;
      }
      await enterInstallerPortal({ name: installerName, token, woCode });
      closePortalAuthModal();
      return;
    }
    // Dostop samo s kodo delovnega naloga
    const loaded = await loadWorkOrderById(woCode);
    if (!loaded) {
      showAuthErr('Delovni nalog s to oznako ni bil najden.');
      return;
    }
    await enterInstallerPortal({ name: loaded.installer || 'Monter', token: '', woCode });
    closePortalAuthModal();
    return;
  }

  // Pisarna
  const password = (el('pa-secret-input')?.value || '').trim();
  const officeName = (el('pa-office-name')?.value || 'Pisarna Kranj').trim();
  if (!password) {
    showAuthErr('Vnesite geslo pisarne.');
    return;
  }
  let okOffice = false;
  let token = '';
  try {
    const r = await fetch('/api/access', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login.office', password, name: officeName }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) {
      okOffice = true;
      token = j.token || '';
      if (Array.isArray(j.installers)) setInstallerRoster(j.installers);
    } else {
      showAuthErr(j.error || 'Napačno geslo pisarne.');
      return;
    }
  } catch (e) {
    // Fail-closed: ob blokiranem ali nedosegljivem API-ju dostop do Pisarne je strogo zavrnjen!
    showAuthErr('Strežnik za preverjanje dostopa ni dosegljiv. Preverite povezavo in poskusite znova.');
    return;
  }
  if (!okOffice) {
    showAuthErr('Napačno geslo pisarne.');
    return;
  }
  await enterOfficePortal({ name: officeName, token });
  closePortalAuthModal();
}

// ==================== 2. VSTOP V PISARNO ====================
function activateStudioTabSync(tabName, subSelector = '', buildSub = '') {
  if (typeof document === 'undefined') return;
  const tabTarget = buildSub
    ? (document.querySelector(`.tab-btn[data-tab="${tabName}"][data-sub="${buildSub}"]`) || document.querySelector(`.tab-btn[data-tab="${tabName}"]`))
    : document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = tabTarget ? b === tabTarget : b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.tab-page').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
  if (buildSub) {
    const bBtn = document.querySelector(`.bsub[data-b="${buildSub}"]`);
    if (bBtn) {
      document.querySelectorAll('.bsub').forEach((b) => {
        const on = b === bBtn;
        b.classList.toggle('active', on);
        if (on) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      document.querySelectorAll('.bsub-page').forEach((p) => {
        p.classList.toggle('active', p.dataset.b === buildSub);
      });
    }
  }
  tabTarget?.click();
  if (subSelector) {
    const subBtn = document.querySelector(subSelector);
    if (subBtn) {
      const grp = subBtn.classList.contains('osub') ? '.osub' : '';
      if (grp) {
        const attr = 'o';
        document.querySelectorAll(grp).forEach((b) => {
          const on = b === subBtn;
          b.classList.toggle('active', on);
          if (on) b.setAttribute('aria-current', 'page');
          else b.removeAttribute('aria-current');
        });
        document.querySelectorAll('.osub-page').forEach((p) => {
          p.classList.toggle('active', p.dataset[attr] === subBtn.dataset[attr]);
        });
      }
      subBtn.click();
    }
  }
}

export async function enterOfficePortal({ name = 'Pisarna Kranj', email = '', sub = '', provider = 'password', token = '' } = {}) {
  // Ena aktivna vloga naenkrat: počisti morebitno prejšnjo sejo monterja/stranke
  _serverStaffSession = null;
  _monterOrders = [];
  _activeWorkOrder = null;
  state.user = { role: 'upravitelj', name, ...(email ? { email, provider } : {}) };
  const mbar = el('monter-portal-bar');
  if (mbar) { mbar.innerHTML = ''; mbar.hidden = true; }
  document.body.classList.remove('field-mode', 'role-monter', 'portal-monter', 'portal-stranka');
  savePortalSession({ portal: 'pisarna', role: 'pisarna', name, email, sub, provider, token, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  if (_ensureStudioCb) {
    try { await _ensureStudioCb(); } catch (e) { /* tiho */ }
  }
  closeCustomerPortalUI();
  closePortalAuthModal();
  state.user = { role: 'upravitelj', name, ...(email ? { email, provider } : {}) };
  document.body.classList.remove('field-mode', 'role-monter', 'portal-monter', 'portal-stranka');
  syncRoleBodyClasses();
  applyPermissions();
  if (_onOfficeUnlockCb) {
    try { _onOfficeUnlockCb(); } catch (e) { /* tiho */ }
  }
  // loadLocal() znotraj _onOfficeUnlockCb lahko obnovi state.user.role = 'monter' iz prejšnje seje.
  // Takoj znova uveljavimo vlogo Pisarne in jo sinhrono zapišemo v lokalno shrambo.
  state.user = { role: 'upravitelj', name, ...(email ? { email, provider } : {}) };
  document.body.classList.remove('field-mode', 'role-monter', 'portal-monter', 'portal-stranka');
  syncRoleBodyClasses();
  applyPermissions();
  commit();
  try { flushLocalSave(); } catch { /* tiho */ }
  const targetPath = (typeof location !== 'undefined' && /^\/pisarna\/[a-z0-9-]+\/?$/i.test(location.pathname || ''))
    ? location.pathname.replace(/\/+$/, '')
    : '/pisarna/pregled';
  if (typeof location !== 'undefined' && typeof history !== 'undefined' && history.replaceState) {
    if (location.pathname !== targetPath) {
      try { history.replaceState(null, '', targetPath + (location.search || '') + (location.hash || '')); } catch { /* tiho */ }
    }
  }
  activateStudioTabSync('office');
  if (typeof document !== 'undefined') {
    const activeNavLbl = document.querySelector('.office-workspace-navitem[aria-current="page"] .office-workspace-navlabel')?.textContent?.trim();
    document.title = `${activeNavLbl || 'Pregled'} – Pisarna | Roksal`;
  }
  toast(`Prijavljeni v Pisarno (${name}${email ? ` · ${email}` : ''})`);
}

// ==================== 3. PORTAL MONTERJA (BREZ CEN + DELOVNI NALOGI + PRIMOPREDAJA) ====================
let _monterOrders = [];
let _activeWorkOrder = null;

const _portalFetchMeta = {
  inquiries: { ok: true, error: '', status: 0, code: '', reason: '', at: 0 },
  workorders: { ok: true, error: '', status: 0, code: '', reason: '', at: 0 },
  orders: { ok: true, error: '', status: 0, code: '', reason: '', at: 0 },
  quotes: { ok: true, error: '', status: 0, code: '', reason: '', at: 0 },
  projects: { ok: true, error: '', status: 0, code: '', reason: '', at: 0 },
};
export function getPortalFetchMeta() {
  return {
    inquiries: { ..._portalFetchMeta.inquiries },
    workorders: { ..._portalFetchMeta.workorders },
    orders: { ..._portalFetchMeta.orders },
    quotes: { ..._portalFetchMeta.quotes },
    projects: { ..._portalFetchMeta.projects },
  };
}
async function postStoreJson(body, timeoutMs = 4500) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: portalAuthHeaders(),
      body: JSON.stringify(body),
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = r.status === 401 || r.status === 403
        ? `Dostop zavrnjen (${r.status}) – prijavite se v Pisarno.`
        : (j?.error || `Strežnik je vrnil napako (${r.status}).`);
      return { ok: false, status: r.status, data: j, error: msg, code: j?.code || '', reason: j?.reason || '' };
    }
    return { ok: true, status: r.status, data: j, error: '', code: '', reason: '' };
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: null,
      code: aborted ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR',
      reason: aborted ? 'timeout' : 'network',
      error: aborted
        ? 'Časovna omejitev strežnika (4,5 s) – poskusite znova.'
        : 'Strežnik trenutno ni dosegljiv – preverite povezavo.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchWorkOrdersForInstaller(installerName = '') {
  let serverList = [];
  const res = await postStoreJson({ action: 'workorder.list', installer: installerName || 'vsi' }, 4500);
  if (res.ok) {
    if (Array.isArray(res.data?.workorders)) serverList = res.data.workorders;
    _portalFetchMeta.workorders = { ok: true, error: '', status: res.status, code: '', reason: '', at: Date.now() };
  } else {
    _portalFetchMeta.workorders = { ok: false, error: res.error, status: res.status, code: res.code || '', reason: res.reason || '', at: Date.now() };
  }
  const localList = readLsList(WO_LS_KEY).map(stripClientFinancials);
  const merged = new Map();
  if (_activeWorkOrder && _activeWorkOrder.id) {
    merged.set(_activeWorkOrder.id, stripClientFinancials(_activeWorkOrder));
  }
  for (const w of [...localList, ...serverList]) {
    if (!w || !w.id) continue;
    if (installerName && installerName !== 'vsi' && String(w.installer || '').toLowerCase() !== installerName.toLowerCase()) continue;
    merged.set(w.id, w);
  }
  _monterOrders = [...merged.values()].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return _monterOrders;
}

export async function loadWorkOrderById(woId) {
  const cleanId = String(woId || '').trim();
  if (!cleanId) return null;
  let wo = null;
  try {
    const r = await fetch('/api/store?nalog=' + encodeURIComponent(cleanId), { credentials: 'same-origin' });
    if (r.ok) {
      const j = await r.json();
      if (j && j.workorder) wo = stripClientFinancials(j.workorder);
    }
  } catch (e) { /* tiho */ }
  if (!wo) {
    wo = readLsList(WO_LS_KEY).map(stripClientFinancials).find((x) => x.id === cleanId) || null;
  }
  if (wo) {
    _activeWorkOrder = wo;
    const prevSess = getPortalSession();
    if (wo.projectState) {
      try {
        importJSON(JSON.stringify(stripClientFinancials(wo.projectState)));
      } catch (e) { /* tiho */ }
    }
    if (prevSess?.portal === 'monter' || state.user?.role === 'monter') {
      scrubRuntimeMonterPrices();
    }
    if (prevSess?.portal === 'monter') {
      state.user = { role: 'monter', name: prevSess.name || wo.installer || 'Monter', sessionLocked: true };
    }
  }
  return wo;
}

const MONTER_VIEW_MAP = {
  nalogi: { tab: 'out', sub: 'ws', title: 'Delovni nalogi' },
  delavnica: { tab: 'out', sub: 'ws', title: 'Razrez in QR' },
  razrez: { tab: 'out', sub: 'cut', title: 'Razrez' },
  kosovnica: { tab: 'out', sub: 'bom', title: 'Kosovnica' },
  risbe: { tab: 'out', sub: 'sheets', title: 'Tehnične risbe' },
  montaza: { tab: 'out', sub: 'assembly', title: 'Montaža' },
  kontrola: { tab: 'out', sub: 'qc', title: 'WoodCore kontrola' },
  specifikacija: { tab: 'out', sub: 'spec', title: 'Specifikacija' },
  dokumentacija: { tab: 'out', sub: 'doc', title: 'Dokumentacija' },
  izvoz: { tab: 'out', sub: 'ex', title: 'Izvoz CAD' },
  meritve: { tab: 'measure', sub: '', title: 'Meritve' },
  risba: { tab: 'draw', sub: '', title: '2D risba' },
  '3d': { tab: 'model', sub: '', title: '3D model' },
  stopnice: { tab: 'build', buildSub: 'stairs', sub: '', title: 'Stopnice' },
  terase: { tab: 'build', buildSub: 'deck', sub: '', title: 'Terase' },
  fasade: { tab: 'build', buildSub: 'facade', sub: '', title: 'Fasade' },
  ograje: { tab: 'build', buildSub: 'fence', sub: '', title: 'Ograje' },
};
function monterSlugFromControls(tab, sub = '', buildSub = '') {
  if (tab === 'build') return ({ stairs: 'stopnice', deck: 'terase', facade: 'fasade', fence: 'ograje' })[buildSub] || 'ograje';
  if (tab === 'measure') return 'meritve';
  if (tab === 'draw') return 'risba';
  if (tab === 'model') return '3d';
  if (tab === 'out') {
    return ({ ws: 'delavnica', cut: 'razrez', bom: 'kosovnica', sheets: 'risbe', sheet: 'risbe', assembly: 'montaza', qc: 'kontrola', spec: 'specifikacija', doc: 'dokumentacija', ex: 'izvoz' })[sub] || 'nalogi';
  }
  return 'nalogi';
}
function monterViewFromPath(pathname = '') {
  const m = String(pathname || '').match(/^\/monter\/([a-z0-9-]+)\/?$/i);
  return m && MONTER_VIEW_MAP[m[1].toLowerCase()] ? m[1].toLowerCase() : 'nalogi';
}
export function syncMonterUrlAndTitle(slug = '') {
  if (typeof document === 'undefined') return;
  if (getPortalSession()?.portal === 'pisarna') return;
  const resolved = slug && MONTER_VIEW_MAP[slug] ? slug : monterViewFromPath(typeof location !== 'undefined' ? location.pathname : '');
  const info = MONTER_VIEW_MAP[resolved] || MONTER_VIEW_MAP.nalogi;
  document.title = `${info.title} – Monter | Roksal`;
  if (typeof history !== 'undefined' && history.replaceState && typeof location !== 'undefined') {
    const target = `/monter/${resolved}`;
    if (location.pathname !== target) {
      try { history.replaceState(null, '', target + (location.search || '') + (location.hash || '')); } catch { /* tiho */ }
    }
  }
}

export function syncMonterRouteFromActiveControls() {
  if (typeof document === 'undefined') return;
  const sess = getPortalSession();
  if (sess?.portal === 'pisarna' || sess?.portal === 'stranka') return;
  if (sess?.portal !== 'monter' && state.user?.role !== 'monter') return;
  const activeTabBtn = document.querySelector('.tab-btn.active');
  const t = activeTabBtn?.dataset?.tab || 'out';
  const bs = t === 'build' ? (activeTabBtn?.dataset?.sub || document.querySelector('.bsub.active')?.dataset?.b || 'fence') : '';
  const os = t === 'out' ? (document.querySelector('.osub.active')?.dataset?.o || 'ws') : '';
  syncMonterUrlAndTitle(monterSlugFromControls(t, os, bs));
}

export async function enterInstallerPortal({ name = 'Monter', email = '', sub = '', provider = 'pin', token = '', woCode = '' } = {}) {
  // Ena aktivna vloga naenkrat: počisti morebitno prejšnjo sejo pisarne/stranke
  _serverStaffSession = null;
  _myItemsCache = { loaded: false, inquiries: [], quotes: [] };
  const officeHost = el('office-container');
  if (officeHost) officeHost.replaceChildren();
  document.body.classList.remove('portal-pisarna', 'portal-stranka');
  savePortalSession({ portal: 'monter', role: 'monter', name, email, sub, provider, token, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  if (_ensureStudioCb) {
    try { await _ensureStudioCb(); } catch (e) { /* tiho */ }
  }
  closeCustomerPortalUI();
  state.user = { role: 'monter', name, ...(email ? { email, provider } : {}), sessionLocked: true };
  scrubRuntimeMonterPrices();
  await fetchWorkOrdersForInstaller(name);
  if (woCode && _activeWorkOrder?.id !== woCode) {
    await loadWorkOrderById(woCode);
  } else if (!woCode && _monterOrders.length && !_activeWorkOrder) {
    await loadWorkOrderById(_monterOrders[0].id);
  }
  const resolvedName = _activeWorkOrder?.installer || name;
  state.user = { role: 'monter', name: resolvedName, ...(email ? { email, provider } : {}), sessionLocked: true };
  scrubRuntimeMonterPrices();
  syncRoleBodyClasses();
  applyPermissions();
  const initialSlug = monterViewFromPath(typeof location !== 'undefined' ? location.pathname : '');
  const initialView = MONTER_VIEW_MAP[initialSlug] || MONTER_VIEW_MAP.nalogi;
  closePortalAuthModal();
  activateStudioTabSync(initialView.tab, initialView.sub ? `.osub[data-o="${initialView.sub}"]` : '', initialView.buildSub || '');
  syncMonterFoldState(true);
  // Ko je zavihki vrstica pripravljena, se pult monterja izriše brez zakasnitve.
  if (!el('monter-portal-bar')) setTimeout(() => renderMonterBar(), 60);
  // Pult monterja mora biti v DOM takoj, ko je stran pripravljena (tudi ob neposredni povezavi #nalog=).
  renderMonterBar();
  scheduleRoleSync();
  syncMonterUrlAndTitle(initialSlug);
  toast(`🔧 Prijavljen monter: ${name} (cene in ponudbe so skrite)`);
}

function renderMonterBar() {
  let bar = el('monter-portal-bar');
  const sess = getPortalSession();
  const show = sess?.portal === 'monter' || (sess?.portal !== 'pisarna' && sess?.portal !== 'stranka' && state.user?.role === 'monter');
  if (!show) {
    if (bar) { bar.innerHTML = ''; bar.hidden = true; }
    return;
  }
  const topAnchor = document.querySelector('#tab-measure') || document.querySelector('#tab-out') || document.querySelector('.flow-host');
  if (!bar) {
    bar = document.createElement('section');
    bar.id = 'monter-portal-bar';
    bar.className = 'monter-portal-bar';
    bar.setAttribute('aria-label', 'Delovni pult monterja');
  }
  if (topAnchor && topAnchor.parentNode && bar.nextElementSibling !== topAnchor && bar.compareDocumentPosition?.(topAnchor) !== 4) {
    topAnchor.parentNode.insertBefore(bar, topAnchor);
  } else if (!bar.parentNode && document.body) {
    document.body.prepend(bar);
  }
  bar.hidden = false;
  const wo = _activeWorkOrder;
  const hasAssignedWorkOrder = !!(wo?.id || state.order?.workOrderId);
  bar.innerHTML = `
    <div class="mpb-top">
      <div class="mpb-who">
        <span class="mpb-badge">🔧 MONTER · BREZ CEN</span>
        <b>${esc(sess?.name || state.user?.name || 'Terenska ekipa Roksal')}</b>
        ${_monterOrders.length ? `<select id="mpb-wo-select" aria-label="Izberi dodeljen delovni nalog">
          ${_monterOrders.map((w) => `<option value="${esc(w.id)}" ${wo && wo.id === w.id ? 'selected' : ''}>${esc(w.id)} · ${esc(w.customer || w.projectName || 'Projekt')} (${esc(w.status || 'dodeljen')})</option>`).join('')}
        </select>` : '<span class="muted">Trenutni lokalni načrt (ni še izdanih nalogov iz Pisarne)</span>'}
        <button type="button" class="btn small" id="mpb-refresh-wo" title="Osveži dodeljene naloge iz Pisarne">🔄 Osveži naloge</button>
      </div>
      <div class="mpb-actions">
        <button type="button" class="btn small" data-mpb-nav="meas">📏 Meritve</button>
        <button type="button" class="btn small" data-mpb-nav="sheets">📐 Risbe</button>
        <button type="button" class="btn small" data-mpb-nav="draw" title="Odpri 2D risalnik trenutnega projekta (tipka 6)">✏️ 2D risalnik</button>
        <button type="button" class="btn small" data-mpb-nav="model" title="Odpri 3D shematski model trenutnega projekta (tipka 7)">🧊 3D – shematski</button>
        <button type="button" class="btn small" data-mpb-nav="bom">📦 Količine</button>
        <button type="button" class="btn small" data-mpb-nav="ws">🪚 Razrez & QR</button>
        <button type="button" class="btn small" data-mpb-nav="qc">🛡 WoodCore kontrola</button>
        <button type="button" class="btn small" id="mpb-ai-explain" title="Preprosta AI razlaga risbe, korakov montaže in opozoril na mere (strogo brez cen)">✦ AI razlaga risbe</button>
        <button type="button" class="btn small mpb-handover-btn" id="mpb-open-handover" ${hasAssignedWorkOrder ? '' : 'disabled title="Najprej mora Pisarna dodeliti delovni nalog."'}>✅ Zaključi & podpiši prevzem</button>
        <button type="button" class="help-q" data-help-id="install-handover" aria-label="Pomoč: prevzem" title="Pomoč o prevzemu">?</button>
        ${sess?.portal === 'monter' ? `<button type="button" class="btn small" id="mpb-switch-office" title="Zahteva geslo Pisarne">🔒 Preklop v Pisarno</button>` : ''}
      </div>
    </div>
    ${wo ? `<div class="mpb-wo-meta">
      <span><b>Nalog:</b> <code>${esc(wo.id)}</code></span>
      <span><b>Stranka:</b> ${esc(wo.customer || '—')}</span>
      <span><b>Lokacija:</b> ${wo.location ? `<a href="https://maps.google.com/?q=${encodeURIComponent(wo.location)}" target="_blank" rel="noopener noreferrer" title="Odpri navigacijo do objekta">📍 ${esc(wo.location)}</a>` : '—'}</span>
      ${wo.phone ? `<span><b>Tel:</b> <a href="tel:${esc(wo.phone)}">${esc(wo.phone)}</a></span>` : ''}
      ${wo.plannedDate ? `<span><b>Termin montaže:</b> ${esc(wo.plannedDate)}</span>` : ''}
      ${wo.note ? `<span><b>Navodilo pisarne:</b> ${esc(wo.note)}</span>` : ''}
      <span><b>Status:</b> <strong class="${wo.status === 'zaključeno' ? 'ok-txt' : ''}">${esc(wo.status || 'dodeljen')}</strong></span>
    </div>` : ''}`;

  el('mpb-wo-select')?.addEventListener('change', async (ev) => {
    await loadWorkOrderById(ev.target.value);
    renderMonterBar();
    toast('Naložen delovni nalog ' + ev.target.value);
  });
  el('mpb-refresh-wo')?.addEventListener('click', async () => {
    await fetchWorkOrdersForInstaller(sess?.name || '');
    if (_monterOrders.length && !_activeWorkOrder) await loadWorkOrderById(_monterOrders[0].id);
    renderMonterBar();
    toast(`Osveženi delovni nalogi (${_monterOrders.length})`);
  });
  bar.querySelectorAll('[data-mpb-nav]').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.dataset.mpbNav;
      const slugMap = { meas: 'meritve', sheets: 'risbe', draw: 'risba', model: '3d', bom: 'kosovnica', ws: 'delavnica', cut: 'razrez', qc: 'kontrola' };
      if (k === 'meas') {
        activateStudioTabSync('measure');
      } else if (k === 'draw') {
        activateStudioTabSync('draw');
      } else if (k === 'model') {
        activateStudioTabSync('model');
      } else {
        activateStudioTabSync('out', `.osub[data-o="${k}"]`);
      }
      syncMonterUrlAndTitle(slugMap[k] || 'nalogi');
    });
  });
  if (typeof document !== 'undefined' && !window.__roksalMonterAiDelegated) {
    window.__roksalMonterAiDelegated = true;
    document.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest && ev.target.closest('#mpb-ai-explain');
      if (!btn) return;
      try {
        openMonterAiDrawer(state);
      } catch (e) {
        toast('Napaka pri odpiranju AI razlage risbe: ' + (e?.message || 'neznano'));
      }
    });
  }
  el('mpb-open-handover')?.addEventListener('click', openHandoverModal);
  el('mpb-switch-office')?.addEventListener('click', () => openPortalAuthModal('pisarna'));
}

// ---- Primopredajni zapisnik monterja (WoodCore garancijske kljukice + podpis stranke + fotka) ----
let _hoPhotoData = '';
let _hoPhotoProcessing = false;
function openHandoverModal() {
  const m = el('modal-handover');
  if (!m) return;
  _hoPhotoData = '';
  const wo = _activeWorkOrder;
  if (!wo?.id && !state.order?.workOrderId) {
    toast('Primopredaje ni mogoče zaključiti: najprej mora Pisarna izdati delovni nalog.');
    return;
  }
  const host = el('handover-body');
  if (!host) return;
  host.innerHTML = `
    <p class="muted" style="margin-top:0">Pred podpisom stranke potrdite obvezne točke <b>15-letne garancije WoodCore®</b>. Zapisnik se brez cen pošlje naravnost v Pisarno Kranj.</p>
    <div class="ho-checks">
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Padec terase ≥ 1 % (1 cm/m) in odvodnjavanje preverjeno"> Padec terase ≥ 1 % (1 cm/m) in nemoteno odtekanje vode</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Pri prečnem padcu: čelni rez 5° + spodnje izvrtine Ø 4,2 mm na 50 mm od roba"> Čelni rez 5° + spodnje drenažne izvrtine Ø 4,2 mm v prekatih (kjer teče prečno)</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Notranje ALU ojačitve vstavljene (Romb/Kubo) in predvrtanje Ø 4,2–4,5 mm"> Vstavljene notranje ALU cevi (Romb/Kubo) in predvrtanje WPC Ø 4,2–4,5 mm</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Dilatacije upoštevane (reže 4–6 mm, stena ≥ 10 mm, temp. montaže ≥ +5 °C)"> Dilatacije upoštevane in temperatura ob montaži nad +5 °C</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Objekt očiščen in predan naročniku brez pripomb"> Objekt očiščen in predan naročniku (stranka seznanjena s 5–10 % posvetlitvijo v 1. letu)</label>
    </div>
    <div class="row" style="gap:10px;margin-top:10px;flex-wrap:wrap">
      <label class="grow">Ime in priimek prevzemnika (stranka)
        <input id="ho-signer" value="${esc(wo?.customer || state.order?.customer || state.project?.client || '')}" placeholder="npr. Janez Novak">
      </label>
      <label class="grow">Fotografija zaključene montaže (izbirno)
        <input id="ho-photo" type="file" accept="image/*">
      </label>
    </div>
    <label style="display:block;margin-top:8px">Opomba monterja s terena
      <textarea id="ho-note" rows="2" placeholder="npr. Vse mere štimajo, dodana vmesna ojačitev pri ograji ..."></textarea>
    </label>
    <div style="margin-top:8px">
      <div class="row" style="justify-content:space-between;align-items:center">
        <b>Podpis naročnika ob prevzemu montaže</b>
        <button type="button" class="btn small" id="ho-sig-clear">Počisti podpis</button>
      </div>
      <canvas id="ho-sig-canvas" width="520" height="130" tabindex="0" role="img" aria-label="Podpis naročnika. Narišite podpis z miško ali zaslonom na dotik." style="width:100%;height:130px;border:1.5px dashed var(--v2-line,#cbd5e1);border-radius:8px;background:#fff;touch-action:none"></canvas>
    </div>`;
  m.classList.add('open');

  // Vezava platna za podpis
  const cv = el('ho-sig-canvas');
  let hasSig = false;
  if (cv && cv.getContext) {
    const ctx = cv.getContext('2d');
    if (ctx) {
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#0f172a';
      let drawing = false;
      const pt = (e) => {
        const r = cv.getBoundingClientRect();
        const cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
        const cy = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
        return { x: cx * (cv.width / Math.max(1, r.width)), y: cy * (cv.height / Math.max(1, r.height)) };
      };
      cv.onpointerdown = (e) => { drawing = true; const p = pt(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
      cv.onpointermove = (e) => { if (!drawing) return; const p = pt(e); ctx.lineTo(p.x, p.y); ctx.stroke(); hasSig = true; };
      cv.onpointerup = () => { drawing = false; };
      el('ho-sig-clear')?.addEventListener('click', () => { ctx.clearRect(0, 0, cv.width, cv.height); hasSig = false; });
    }
  }
  el('ho-photo')?.addEventListener('change', async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    _hoPhotoData = '';
    if (!/^image\/(jpeg|png|webp)$/i.test(f.type)) {
      toast('Nepodprta datoteka. Izberite fotografijo JPG, PNG ali WebP.');
      ev.target.value = '';
      return;
    }
    _hoPhotoProcessing = true;
    try {
      const rawUrl = await new Promise((resolve, reject) => {
        const rd = new FileReader();
        rd.onload = () => typeof rd.result === 'string' ? resolve(rd.result) : reject(new Error('read'));
        rd.onerror = () => reject(new Error('read'));
        rd.readAsDataURL(f);
      });
      const image = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('decode'));
        im.src = rawUrl;
      });
      const maxSide = 1280;
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height, 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
      canvas.height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      let quality = 0.78;
      let compressed = canvas.toDataURL('image/jpeg', quality);
      while (compressed.length > 165000 && quality > 0.42) {
        quality = Math.max(0.42, quality - 0.12);
        compressed = canvas.toDataURL('image/jpeg', quality);
      }
      while (compressed.length > 165000 && canvas.width > 640) {
        canvas.width = Math.max(640, Math.round(canvas.width * 0.8));
        canvas.height = Math.max(1, Math.round(canvas.height * 0.8));
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        compressed = canvas.toDataURL('image/jpeg', 0.55);
      }
      if (!compressed.startsWith('data:image/jpeg;base64,') || compressed.length > 170000) throw new Error('size');
      _hoPhotoData = compressed;
      if (compressed.length < rawUrl.length * 0.9) toast('Fotografija je bila pomanjšana/stisnjena za varno shranjevanje.');
    } catch {
      _hoPhotoData = '';
      toast('Fotografije ni bilo mogoče varno pripraviti. Poskusite z drugo sliko ali manjšo datoteko.');
    } finally {
      _hoPhotoProcessing = false;
    }
    ev.target.value = '';
  });

  const submitBtn = el('ho-submit-btn');
  if (submitBtn) {
    submitBtn.onclick = async () => {
      if (_hoPhotoProcessing) { toast('Počakajte, da se fotografija pripravi za shranjevanje.'); return; }
      const signerName = (el('ho-signer')?.value || '').trim();
      if (!signerName) { toast('Vpišite ime naročnika ob prevzemu.'); el('ho-signer')?.focus(); return; }
      if (!hasSig) { toast('Pred oddajo dodajte podpis naročnika na podpisno polje.'); el('ho-sig-canvas')?.focus?.(); return; }
      const checks = [...host.querySelectorAll('.ho-chk')];
      const checklist = checks.filter((c) => c.checked).map((c) => c.value);
      if (checklist.length !== checks.length) { toast('Preglejte in potrdite vse obvezne kontrolne točke; neoznačene točke ne morete potrditi kot izvedene.'); checks.find(c => !c.checked)?.focus(); return; }
      let sigData = '';
      try { if (hasSig && cv?.toDataURL) sigData = cv.toDataURL('image/png'); } catch (e) { /* jsdom */ }
      const sess = getPortalSession();
      const woId = _activeWorkOrder?.id || state.order?.workOrderId;
      if (!woId) { toast('Delovni nalog ni več na voljo. Osvežite seznam in poskusite znova.'); return; }
      const report = {
        installer: sess?.name || state.user?.name || 'Monter',
        signerName,
        note: (el('ho-note')?.value || '').trim(),
        checklist,
        sigData,
        photoData: _hoPhotoData,
      };
      let serverSaved = false;
      let serverError = '';
      try {
        const response = await fetch('/api/store', {
          method: 'POST',
          credentials: 'same-origin',
          headers: portalAuthHeaders(),
          body: JSON.stringify({ action: 'workorder.complete', id: woId, report }),
        });
        serverSaved = response.ok;
        if (!serverSaved) {
          const responseBody = await response.json().catch(() => ({}));
          serverError = responseBody.error || `Napaka strežnika (${response.status}).`;
        }
      } catch { serverError = 'Strežniška hramba trenutno ni dosegljiva.'; }
      if (!serverSaved) {
        toast(`Primopredaja ni potrjena v centralni bazi. Podpis in fotografija ostaneta v obrazcu; poskusite znova. ${serverError}`);
        return;
      }
      const list = readLsList(WO_LS_KEY);
      const idx = list.findIndex((x) => x.id === woId);
      const updated = stripClientFinancials({
        ...(idx >= 0 ? list[idx] : (_activeWorkOrder || { id: woId, customer: signerName })),
        status: 'zaključeno',
        completedAt: new Date().toISOString(),
        handover: { ...report, completedAt: new Date().toISOString() },
        updatedAt: new Date().toISOString(),
      });
      if (idx >= 0) list[idx] = updated; else list.unshift(updated);
      writeLsList(WO_LS_KEY, list);
      _activeWorkOrder = updated;
      state.order = state.order || {};
      state.order.assembly = 'zaključeno (' + report.installer + ')';
      commit();
      m.classList.remove('open');
      renderMonterBar();
      bus.emit('portal-data-change');
      toast(serverSaved ? `✓ Primopredajni zapisnik ${woId} oddan v Pisarno.` : `Zapisnik ${woId} shranjen lokalno; strežniška potrditev ni uspela. Osvežite naloge, ko boste znova povezani.`);
    };
  }
}

// ---- Pisarna: izdaja delovnega naloga monterju (brez cen!) in branje povpraševanj ----
export function shouldReuseWorkOrderId(order = {}) {
  // Isti nalog posodobimo le za isto povpraševanje. Star nalog iz demo ali
  // prejšnjega projekta ne sme požreti novega naloga za novo stranko.
  return !!(order.workOrderId && order.workOrderId.length >= 16
    && (order.workOrderSourceInquiryId || '') === (order.sourceInquiryId || ''));
}
// Vitek projekt za delovni nalog: monter potrebuje parametre generatorjev,
// kosovnico in risbe – ne pa verzij, fotografij v base64 in regenerabilnih
// 3D modelov. Celoten izvoz je presegel strežniško mejo 2 MB in izdaja je padla.
export function slimWorkOrderState(rawState) {
  const clean = stripClientFinancials(JSON.parse(JSON.stringify(rawState || {})));
  for (const key of ['versions', 'variants', 'photoCalib', 'photoview', 'snow', 'wind', 'spanProps', 'uiSelectedComp', 'catalog', '_savedAt']) delete clean[key];
  if (clean.models && typeof clean.models === 'object') {
    for (const [kind, g] of Object.entries(clean.generators || {})) {
      if (g && g.params) delete clean.models[kind]; // obnovi se iz parametrov
    }
  }
  const scrubDataUrls = (val) => {
    if (typeof val === 'string') return val.startsWith('data:') ? '' : val;
    if (Array.isArray(val)) return val.map(scrubDataUrls);
    if (val && typeof val === 'object') {
      for (const k of Object.keys(val)) val[k] = scrubDataUrls(val[k]);
    }
    return val;
  };
  return scrubDataUrls(clean);
}
export async function issueInstallerWorkOrder({ installer, plannedDate, note }) {
  const cleanState = slimWorkOrderState(JSON.parse(exportJSON()));
  const woId = shouldReuseWorkOrderId(state.order || {}) ? state.order.workOrderId : ('DN-' + csprngToken(8));
  const { computeBOM, computeCut } = _studioBridge.computeBOM ? _studioBridge : await import('./output.js');
  const wo = stripClientFinancials({
    id: woId,
    sourceInquiryId: state.order?.sourceInquiryId || '',
    installer: installer || ROKSAL_INSTALLERS[0] || 'Monter',
    plannedDate: plannedDate || '',
    note: note || '',
    status: 'dodeljen',
    projectName: state.project?.name || 'WPC projekt',
    customer: state.order?.customer || state.project?.client || '',
    location: state.order?.object || state.project?.location || '',
    phone: state.order?.phone || '',
    bomSummary: computeBOM().map((r) => ({ code: r.code, name: r.name, qty: r.qty, unit: r.unit, pieceLenText: r.pieceLenText })),
    barsCount: computeCut().groups.reduce((s, g) => s + g.barsCount, 0),
    projectState: cleanState,
    updatedAt: new Date().toISOString(),
  });
  let body = JSON.stringify({ action: 'workorder.save', workorder: wo });
  if (body.length > 1900000) {
    // Zadnja varovalka pod strežniško mejo 2 MB: modeli se obnovijo iz parametrov.
    wo.projectState.models = {};
    body = JSON.stringify({ action: 'workorder.save', workorder: wo });
  }
  if (body.length > 1900000) {
    toast('Delovni nalog ni izdan: projekt je prevelik za pošiljanje. Odstranite fotografije in poskusite znova.');
    return null;
  }
  let response;
  let responseBody = {};
  try {
    response = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: portalAuthHeaders(),
      body,
    });
    responseBody = await response.json().catch(() => ({}));
  } catch {
    toast('Delovni nalog ni izdan: centralna hramba ni dosegljiva. Poskusite znova, ko bo povezava na voljo.');
    return null;
  }
  if (!response.ok) {
    toast(response.status === 401 || response.status === 403
      ? 'Za strežniško izdajo delovnega naloga se prijavite v Pisarno (🔑 Dostopi).'
      : `Delovni nalog ni izdan: ${responseBody.error || `strežnik je vrnil ${response.status}`}.`);
    return null;
  }
  state.order = state.order || {};
  state.order.workOrderId = woId;
  state.order.workOrderSourceInquiryId = state.order.sourceInquiryId || '';
  state.order.installer = wo.installer;
  state.order.assembly = `dodeljeno: ${wo.installer}`;

  const list = readLsList(WO_LS_KEY);
  const idx = list.findIndex((x) => x.id === woId);
  if (idx >= 0) list[idx] = wo; else list.unshift(wo);
  writeLsList(WO_LS_KEY, list);
  commit();
  bus.emit('portal-data-change');
  return wo;
}

export async function listOfficeProjects() {
  const res = await postStoreJson({ action: 'project.list' }, 4500);
  if (res.ok) {
    _portalFetchMeta.projects = { ok: true, error: '', status: res.status, code: '', reason: '', at: Date.now() };
    return Array.isArray(res.data?.projects) ? res.data.projects : [];
  }
  _portalFetchMeta.projects = { ok: false, error: res.error, status: res.status, code: res.code || '', reason: res.reason || '', at: Date.now() };
  return [];
}

export async function fetchOfficeProject(id) {
  const res = await postStoreJson({ action: 'project.get', id }, 4500);
  return res.ok ? (res.data?.project || null) : null;
}

export async function listOfficeOrders() {
  const res = await postStoreJson({ action: 'order.list' }, 4500);
  if (res.ok) {
    _portalFetchMeta.orders = { ok: true, error: '', status: res.status, code: '', reason: '', at: Date.now() };
    return Array.isArray(res.data?.orders) ? res.data.orders : [];
  }
  _portalFetchMeta.orders = { ok: false, error: res.error, status: res.status, code: res.code || '', reason: res.reason || '', at: Date.now() };
  return [];
}

export async function saveOfficeOrder(order) {
  if (!order || !order.number) return { ok: false, error: 'Manjka številka naročila.' };
  try {
    const r = await fetch('/api/store', { method: 'POST', credentials: 'same-origin', headers: portalAuthHeaders(), body: JSON.stringify({ action: 'order.save', order }) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? j : { ok: false, error: j.error || `Napaka strežnika (${r.status}).` };
  } catch { return { ok: false, error: 'Strežniška hramba trenutno ni dosegljiva.' }; }
}

export async function listOfficeQuotes() {
  const [issuedRes, draftsRes] = await Promise.all([
    postStoreJson({ action: 'share.list' }, 4500),
    postStoreJson({ action: 'quote.draft.list' }, 4500),
  ]);
  if (issuedRes.ok && draftsRes.ok) {
    _portalFetchMeta.quotes = { ok: true, error: '', status: issuedRes.status, code: '', reason: '', at: Date.now() };
  } else {
    const errs = [...new Set([issuedRes.ok ? '' : issuedRes.error, draftsRes.ok ? '' : draftsRes.error].filter(Boolean))];
    const firstFail = !issuedRes.ok ? issuedRes : draftsRes;
    _portalFetchMeta.quotes = {
      ok: false,
      error: errs.join(' · ') || 'Napaka pri branju ponudb.',
      status: firstFail.status,
      code: firstFail.code || '',
      reason: firstFail.reason || '',
      at: Date.now(),
    };
  }
  const issued = issuedRes.ok ? (issuedRes.data || {}) : {};
  const drafts = draftsRes.ok ? (draftsRes.data || {}) : {};
  return [
    ...(Array.isArray(issued.quotes) ? issued.quotes : []),
    ...(Array.isArray(drafts.drafts) ? drafts.drafts.map((draft) => ({ ...draft, draft: true })) : []),
  ].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export async function saveOfficeQuoteDraft(snapshot) {
  if (!snapshot?.shareId || !snapshot?.project) return { ok: false, error: 'Osnutek ponudbe nima projektnih podatkov.' };
  try {
    const r = await fetch('/api/store', { method: 'POST', credentials: 'same-origin', headers: portalAuthHeaders(), body: JSON.stringify({ action: 'quote.draft.save', shareId: snapshot.shareId, snapshot }) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? j : { ok: false, error: j.error || `Napaka strežnika (${r.status}).` };
  } catch { return { ok: false, error: 'Strežniška hramba trenutno ni dosegljiva.' }; }
}

export async function listOfficeInquiries() {
  let srv = [];
  const res = await postStoreJson({ action: 'inquiry.list' }, 4500);
  if (res.ok) {
    if (Array.isArray(res.data?.inquiries)) srv = res.data.inquiries;
    _portalFetchMeta.inquiries = { ok: true, error: '', status: res.status, code: '', reason: '', at: Date.now() };
  } else {
    _portalFetchMeta.inquiries = { ok: false, error: res.error, status: res.status, code: res.code || '', reason: res.reason || '', at: Date.now() };
  }
  const loc = readLsList(INQ_LS_KEY);
  const map = new Map();
  for (const x of [...loc, ...srv]) if (x && x.id) map.set(x.id, x);
  return [...map.values()].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function updateOfficeInquiryStatus(id, patch = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const loc = readLsList(INQ_LS_KEY);
  const hit = loc.find((x) => x.id === cleanId);
  if (hit) {
    if (patch.status !== undefined) hit.status = patch.status;
    if (patch.sampleSent !== undefined) hit.sampleSentAt = patch.sampleSent ? new Date().toISOString() : null;
    writeLsList(INQ_LS_KEY, loc);
  }
  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: portalAuthHeaders(),
      body: JSON.stringify({ action: 'inquiry.status', id: cleanId, ...patch }),
    });
    const j = await r.json().catch(() => ({}));
    bus.emit('portal-data-change');
    return r.ok && j.ok !== false;
  } catch (e) {
    bus.emit('portal-data-change');
    return false;
  }
}

export function renderImportContextBanner(ctx = null) {
  if (typeof document === 'undefined') return;
  const slots = ['m3-import-context', 'm3-import-context-build']
    .map(id => document.getElementById(id)).filter(Boolean);
  if (!slots.length) return;
  let data = ctx;
  if (!data) {
    try { data = JSON.parse(sessionStorage.getItem('roksal-import-pov') || 'null'); } catch { data = null; }
  }
  if (!data || !data.id) { slots.forEach(el => { el.style.display = 'none'; el.innerHTML = ''; }); return; }
  const id = String(data.id);
  const label = String(data.label || '').trim();
  const name = String(data.name || '').trim();
  const cat = String(data.category || '').trim();
  const detail = [label, name].filter(Boolean).join(' · ');
  const inner = `<div class="m3-import-context-inner"><span class="m3-import-context-badge">POV</span><div class="m3-import-context-text"><b>Uvoženo iz povpraševanja ${esc(id)}</b>${detail ? `<span>${esc(detail)}</span>` : ''}<span class="m3-import-context-sub">Parametri so preneseni v generator. Preveri mere in nato nadaljuj z izvozom/ponudbo.</span></div><div class="m3-import-context-actions"><button type="button" class="btn small" data-m3-import-open="1">Odpri parametre</button><button type="button" class="btn small ghost" data-m3-import-dismiss="1" aria-label="Skrij">Skrij</button></div></div>`;
  slots.forEach((el) => { el.style.display = ''; el.innerHTML = inner; });
  const dismiss = () => { slots.forEach(el => { el.style.display='none'; el.innerHTML=''; }); try{sessionStorage.removeItem('roksal-import-pov');}catch{} };
  document.querySelectorAll('[data-m3-import-dismiss]').forEach(btn => btn.addEventListener('click', dismiss));
  document.querySelectorAll('[data-m3-import-open]').forEach(btn => btn.addEventListener('click', () => {
    // C3: open the exact generator section for the imported inquiry
    const isDeck = cat === 'deck';
    const isFacade = (cat === 'facade' || cat === 'soffit');
    const sub = isDeck ? 'deck' : isFacade ? 'facade' : 'fence';
    const tabBtn = document.querySelector(`.tab-btn[data-tab="build"][data-sub="${sub}"]`)
      || document.querySelector('.tab-btn[data-tab="build"]');
    tabBtn?.click();
    setTimeout(() => {
      const targetId = isDeck ? 'deck-name' : isFacade ? 'fac-name' : 'wf-name';
      const target = document.getElementById(targetId) || document.getElementById('wf-name') || document.querySelector('[id$="-name"]');
      if (target) {
        const card = target.closest('details, .card, .panel, .gen-card, .acc, .m3-card, fieldset') || target.parentElement;
        if (card && card.tagName === 'DETAILS' && !card.open) card.open = true;
        // also open ancestor details
        let p = target.parentElement;
        while (p && p !== document.body) { if (p.tagName === 'DETAILS' && !p.open) p.open = true; p = p.parentElement; }
        const focusCard = target.closest('.card, .panel, .gen-card, .acc, .m3-card, fieldset, details') || card;
        if (focusCard) {
          focusCard.classList.add('m3-import-focus');
          setTimeout(() => focusCard.classList.remove('m3-import-focus'), 1800);
        }
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        try { target.focus?.({ preventScroll: true }); } catch { try { target.focus?.(); } catch {} }
        // flash the specific input too
        target.classList?.add('m3-import-focus-input');
        setTimeout(() => target.classList?.remove('m3-import-focus-input'), 1800);
      } else {
        // fallback: at least bring the build tab into view
        const pane = document.getElementById('tab-build');
        pane?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      }
    }, 180);
  }));
}

// Prenos povpraševanja mora začeti ČIST projekt: Pisarna ob prijavi naloži
// demo projekt (ograja + terasa + stopnice + fasada), generator povpraševanja
// pa zamenja le svoj modul – ostali demo moduli bi ostali v kosovnici in
// ponudba bi pokazala splošen projekt namesto strankinega izdelka.
// Ohrani se le, kar ni del projekta: nastavitve plačila (araba/IBAN),
// skladišče in vloga uporabnika.
export function resetProjectForInquiry(inq) {
  const arabaCfg = state.order?.arabaCfg;
  const stock = state.stock;
  const user = state.user;
  const fresh = newState();
  for (const key of Object.keys(state)) if (!(key in fresh)) delete state[key];
  Object.assign(state, fresh);
  // Enolična številka in cloud ID iz povpraševanja: privzeti RS-…-001 je isti
  // kot demo projekt, zato je sinhronizacija čist in star projekt pisala na isti zapis.
  const suffix = String(inq.id || '').replace(/^POV-/, '').replace(/[^A-Za-z0-9-]/g, '');
  if (suffix) {
    state.project.number = `RS-${new Date().getFullYear()}-${suffix}`;
    state.project.cloudId = `POV-${suffix}`;
  }
  if (Array.isArray(stock)) state.stock = stock;
  if (user) state.user = user;
  state.project.name = `${inq.categoryLabel || 'WPC'} – ${inq.customerName}`;
  state.project.client = inq.customerName || '';
  state.project.clientEmail = inq.verifiedEmail || inq.email || '';
  state.project.location = inq.location || '';
  state.project.objekt = inq.location || '';
  state.order.sourceInquiryId = inq.id;
  state.order.number = 'NAR-' + String(inq.id || '').replace(/^POV-/, '');
  state.order.customer = inq.customerName || '';
  state.order.object = inq.location || '';
  state.order.phone = inq.phone || '';
  state.order.email = inq.email || '';
  state.order.notes = inq.note || '';
  state.order.productType = inq.categoryLabel || state.order.productType;
  if (arabaCfg) state.order.arabaCfg = arabaCfg;
  return state;
}

export async function loadInquiryIntoStudio(inq, { openPhotoview = false } = {}) {
  if (!inq) return;
  if (inq.category === 'stairs') {
    toast('Stopnice: uvoz v 3D studio še ni podprt. Povpraševanje pripravite ročno.');
    return;
  }
  // Klik na »Prenesi v projekt« je izrecna namera. Potrditveno okno
  // brskalnika se lahko tiho zapre (avtomatizacija, blokada dialogov) in
  // prenos se potem ne zgodi, uporabnik pa vidi star projekt. Namesto
  // tega prejšnji projekt samodejno shranimo v knjižnico in prenos izvedemo.
  if (hasProjectWork(state) && state.order?.sourceInquiryId !== inq.id) {
    try {
      const { saveProjectToLibrary } = await import('./projects.js');
      saveProjectToLibrary(state.project?.name || 'Nov projekt');
    } catch (e) { /* prenos se kljub temu izvede */ }
  }
  // Status najprej: če generiranje modela spodaj spodleti, povpraševanje vseeno
  // ne sme ostati NOVO, pisarna pa mora videti, ali je strežnik potrdil spremembo.
  if (!inq.status || inq.status === 'novo') {
    const accepted = await updateOfficeInquiryStatus(inq.id, { status: 'v obdelavi' });
    if (accepted) inq.status = 'v obdelavi';
    else toast(`Opozorilo: statusa povpraševanja ${inq.id} ni bilo mogoče spremeniti v »v obdelavi«.`);
  }
  resetProjectForInquiry(inq);

  const L = Number(inq.lengthMm) || 5000;
  const W = Number(inq.widthOrHeightMm) || 3000;
  const col = inq.wpcColor || 'amazon-wood';
  const { applyParamsToForm, generateFromForm } = _studioBridge.applyParamsToForm ? _studioBridge : await import('./formmap.js');

  if (inq.category === 'deck') {
    applyParamsToForm('deck', {
      name: `Terasa – ${inq.customerName}`,
      mode: 'rect', length: L, width: W, boardDir: 'length',
      boardProfile: inq.profileId || 'wc-klasik-4000', wpcColor: col,
      gap: 5, stock: 4000, joistProfile: 'wc-podlozna-40x30',
      joistSpacing: 350, supportSpacing: 500, height: 65, heightMax: 65,
      fascia: true, slopePct: 1.5, slopeDir: 'x+', wallGap: 12,
    });
    generateFromForm('deck');
  } else if (inq.category === 'facade' || inq.category === 'soffit') {
    applyParamsToForm('facade', {
      name: `${inq.category === 'soffit' ? 'WPC napušč' : 'Fasada'} – ${inq.customerName}`,
      length: L, height: W, boardDir: 'horizontal',
      boardProfile: inq.profileId || (inq.category === 'soffit' ? 'wc-polna-100' : 'wc-romb-67x26'),
      wpcColor: col, gap: 5, battenProfile: 'wc-macesen-40x60',
      battenSpacing: inq.category === 'soffit' ? 450 : 700, counter: true, vent: 25,
      substrate: inq.category === 'soffit' ? 'les' : 'beton',
    });
    generateFromForm('facade');
  } else {
    const isVert = inq.category === 'fence-vert' || inq.profileId === 'wc-polna-100' || inq.category === 'carport';
    const shape = String(inq.shape || 'I').toUpperCase();
    const sideB = Math.max(500, Number(inq.sideBMm) || 3200);
    const sideC = Math.max(500, Number(inq.sideCMm) || L);
    const terrainMode = (inq.terrain === 'steps') ? 'step' : 'follow';
    const slopePct = (deltaMm, segLen) => (segLen > 0 && (inq.terrain === 'slope' || inq.terrain === 'steps')) ? (Math.max(0, +deltaMm || 0) / segLen) * 100 : 0;
    const dA = Math.max(0, +inq.terrainDeltaMm || 0);
    const dB = Math.max(0, +inq.terrainDeltaBMm || 0);
    const dC = Math.max(0, +inq.terrainDeltaCMm || 0);
    const segH = [Math.max(0,+inq.segHeightMm||0), Math.max(0,+inq.segHeightBMm||0), Math.max(0,+inq.segHeightCMm||0)];
    const segBC = [Math.max(0,Math.round(+inq.segBayCountA||0)), Math.max(0,Math.round(+inq.segBayCountB||0)), Math.max(0,Math.round(+inq.segBayCountC||0))];
    const segBW = [inq.segBayWidthsA, inq.segBayWidthsB, inq.segBayWidthsC];
    const segBase = (len, idx, angle) => {
      const o = { length: len, angle, slope: +slopePct([dA,dB,dC][idx] || 0, len).toFixed(3), mode: terrainMode };
      if (segH[idx] >= 400) o.height = Math.round(segH[idx]);
      if (Array.isArray(segBW[idx]) && segBW[idx].length) o.bayWidths = segBW[idx].map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0).slice(0,60);
      else if (segBC[idx] >= 1) o.bayCount = segBC[idx];
      return o;
    };
    const segments = shape === 'U'
      ? [segBase(L, 0, 90), segBase(sideB, 1, 90), segBase(sideC, 2, 0)]
      : shape === 'L'
        ? [segBase(L, 0, 90), segBase(sideB, 1, 0)]
        : [segBase(L, 0, 0)];
    const postSpacingMax = Math.max(1200, Math.min(2400, Math.round(+inq.postSpacingMm || 1800)));
    const gateSeg = Math.max(0, Math.min(segments.length - 1, Math.round(+inq.gateSegment || 0)));
    const segLenForGate = Math.max(500, Number(segments[gateSeg]?.length) || L);
    const gateW = Math.max(600, Math.min(segLenForGate - 200, Number(inq.gateWidthMm) || 1000));
    let gatePos = Math.max(100, Math.round((segLenForGate - gateW) / 2));
    if (Number.isFinite(+inq.gateBayIndex) && +inq.gateBayIndex >= 0) {
      const nBays = Math.max(1, (Array.isArray(segBW[gateSeg]) && segBW[gateSeg].length) ? segBW[gateSeg].length : (segBC[gateSeg] >= 1 ? segBC[gateSeg] : Math.ceil(Math.max(1, segLenForGate - gateW) / postSpacingMax)));
      const widths = (Array.isArray(segBW[gateSeg]) && segBW[gateSeg].length === nBays)
        ? segBW[gateSeg].map(v=>Math.max(100,+v||0))
        : Array.from({length:nBays}, () => segLenForGate / nBays);
      const usable = Math.max(1, segLenForGate - gateW);
      const fixed = widths.slice(0,-1).reduce((a,b)=>a+b,0);
      const last = usable - fixed;
      let scaled;
      if (last >= 100 || widths.length === 1) {
        scaled = widths.length === 1 ? [usable] : [...widths.slice(0,-1), last];
      } else {
        const sumW = widths.reduce((a,b)=>a+b,0) || 1;
        scaled = widths.map(w => (w/sumW) * usable);
        scaled[scaled.length-1] += (usable - scaled.reduce((a,b)=>a+b,0));
      }
      const boundaries = [0]; for (let k=0;k<nBays;k++) boundaries.push(boundaries[k] + scaled[k]);
      const k = Math.max(0, Math.min(nBays, Math.round(+inq.gateBayIndex)));
      const bayPos = Math.round(boundaries[k] || 0);
      gatePos = Math.max(100, Math.min(Math.max(100, segLenForGate - gateW - 100), bayPos));
    }
    const gates = inq.hasGate && segLenForGate >= gateW + 200
      ? [{ segment: gateSeg, pos: gatePos, width: gateW, type: inq.gateType === 'drive' ? 'drive' : 'walk', hinge: inq.gateHinge === 'right' ? 'right' : 'left' }]
      : [];
    const mountMap = { concrete: 'ground', plate: 'slab', existing: 'ground' };
    const mount = mountMap[String(inq.mountType || '')] || 'ground';
    applyParamsToForm('wpcfence', {
      name: `${inq.categoryLabel || 'Ograja'} – ${inq.customerName}`,
      segments,
      gates,
      height: W,
      existingPosts: !!inq.existingPosts || String(inq.mountType || '') === 'existing',
      postProfile: 'wc-alu-steber-60',
      postSpacingMax,
      mount,
      boardProfile: inq.profileId || (isVert ? 'wc-polna-100' : 'wc-romb-67x26'),
      wpcColor: col,
      boardDir: isVert ? 'vertical' : 'horizontal',
      gap: inq.category === 'carport' ? 12 : 5,
      handrail: inq.category !== 'carport',
      handrailProfile: 'wc-rocaj-92x45',
    });
    generateFromForm('wpcfence');
  }

  // Če je stranka priložila fotografijo lokacije / obstoječih stebričkov, jo samodejno pripravimo za Fotomontažo
  if (inq.sitePhotoDataUrl && /^data:image\/(jpeg|png|webp);base64,/.test(inq.sitePhotoDataUrl)) {
    state.photoCalib = {
      ...(state.photoCalib || {}),
      img: inq.sitePhotoDataUrl,
      sourceInquiryId: inq.id,
    };
    const pvKind = inq.category === 'deck'
      ? 'deck'
      : (inq.category === 'facade' || inq.category === 'soffit') ? 'facade' : 'wpcfence';
    state.photoview = {
      ...(state.photoview || { x: 0.5, y: 0.62, scale: 1, tilt: 1, opacity: 0.94 }),
      kind: pvKind,
    };
  }

  commit();
  flushLocalSave(); // prehod /pisarna → /portal ne sme izgubiti prenesenega projekta
  const projectNameInput = document.getElementById('project-name');
  if (projectNameInput) projectNameInput.value = state.project.name || '';
  const projectClientInput = document.getElementById('proj-client');
  if (projectClientInput) projectClientInput.value = state.project.client || '';

  const onOtherPortal = typeof location !== 'undefined' && /\/(pisarna|stranka|monter)\/?$/i.test((location.pathname || '').replace(/\/+$/, '') || '/');
  const _importCtx = { id: inq.id || '', label: inq.categoryLabel || inq.category || '', name: inq.customerName || '', category: inq.category || '' };
  if (openPhotoview) {
    if (onOtherPortal) {
      try { sessionStorage.setItem('roksal-open-tab', 'model'); sessionStorage.setItem('roksal-open-photoview', '1'); sessionStorage.setItem('roksal-import-pov', JSON.stringify(_importCtx)); } catch {}
      location.assign('/portal');
      return;
    }
    try { sessionStorage.setItem('roksal-import-pov', JSON.stringify(_importCtx)); } catch {}
    setTimeout(() => document.getElementById('btn-photoview')?.click(), 60);
    toast(`Povpraševanje ${inq.id} preneseno v Fotomontažo na fotografiji stranke!`);
  } else {
    if (onOtherPortal) {
      try { sessionStorage.setItem('roksal-open-tab', 'model'); sessionStorage.setItem('roksal-import-pov', JSON.stringify(_importCtx)); } catch {}
      location.assign('/portal');
      return;
    }
    // Preklopi v Studio/model, da uporabnik takoj vidi prenesen parametrični projekt
    const modelTab = document.querySelector('.tab-btn[data-tab="model"]');
    if (modelTab) {
      modelTab.click();
    } else {
      document.querySelector('.tab-btn[data-tab="project"]')?.click();
    }
    // C3 deeper: poleg model taba osveži/fokusiraj 3D kontekst + pokaži izvor POV
    setTimeout(() => {
      try { document.getElementById('m3-fit')?.click(); } catch {}
      try { renderImportContextBanner(_importCtx); } catch {}
      try { document.getElementById('m3-reset')?.click(); } catch {}
    }, 120);
    toast(`Povpraševanje ${inq.id} (${inq.customerName}) preneseno v studio: parametrični model + BOM pripravljena.`);
  }
}

// ==================== 4. PORTAL ZA STRANKO (Hitri WoodCore konfigurator + Ogled ponudbe — BREZ JAVNIH CEN, PP ZÄUNE model) ====================
// Površine desk WoodCore® (glej CP_SURFACE_FAMILIES: površina = stran iste deske 150 × 25 mm)
const CP_SURFACE_FAMILIES = {
  // Roksal ponuja le terasno desko 150 x 25 mm. "Površina" ni ločen izdelek, ampak stran iste
  // deske: KLASIK ima na eni strani gosto, na drugi široko rebra; RUSTIC je na eni strani
  // popolnoma gladka, na drugi gosto rebričena.
  klasik: [
    { id: 'gosto-rebrasto', label: 'Gosto rebrasta stran', sub: 'Drobna rebra na eni strani deske · 150 × 25 mm' },
    { id: 'siroko-rebrasto', label: 'Široko rebrasta stran', sub: 'Široka rebra na drugi strani iste deske · 150 × 25 mm' },
  ],
  rustic: [
    { id: 'gladko', label: 'Gladka stran', sub: 'Popolnoma gladka stran deske RUSTIC · 150 × 25 mm' },
    { id: 'gosto-rebrasto', label: 'Gosto rebričena stran', sub: 'Drobna rebra na hrbtni strani deske RUSTIC · 150 × 25 mm' },
  ],
};

function cpSurfaceFamily(profileId) {
  return String(profileId || '').includes('rustic') ? 'rustic' : 'klasik';
}

function cpSurfacesForProfile(profileId) {
  return CP_SURFACE_FAMILIES[cpSurfaceFamily(profileId)] || CP_SURFACE_FAMILIES.klasik;
}

function normalizeCpSurface() {
  const list = cpSurfacesForProfile(_cpState.profileId);
  if (!list.some((s) => s.id === _cpState.surface)) _cpState.surface = list[0].id;
}

const CP_CATEGORIES = [
  { id: 'deck', slug: 'terasa', label: 'Terasa WoodCore®', dim2: 'Širina terase (mm)', defL: 6000, defW: 3600, presets: [[4000, 3000], [5000, 3500], [6000, 3600]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h18M3 12h18M3 16h18"/><path d="M5 6v14M19 6v14"/></svg>', profiles: ['wc-klasik-4000', 'wc-rustic-4000'] },
  { id: 'fence-horiz', slug: 'ograja-precna', label: 'Prečna ograja', dim2: 'Višina ograje (mm)', defL: 7200, defW: 1200, presets: [[5400, 1200], [7200, 1400], [10800, 1600]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/><path d="M7 4v16M17 4v16"/></svg>', profiles: ['wc-romb-67x26', 'wc-polna-128', 'wc-klasik-4000'] },
  { id: 'fence-vert', slug: 'ograja-pokoncna', label: 'Pokončna ograja', dim2: 'Višina ograje (mm)', defL: 8000, defW: 1500, presets: [[6000, 1400], [8000, 1500], [12000, 1800]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4v16M10 4v16M14 4v16M18 4v16"/><path d="M4 8h16M4 16h16"/></svg>', profiles: ['wc-polna-100', 'wc-polna-128'] },
  { id: 'carport', slug: 'nadstresek', label: 'Zapiranje nadstreška / stena', dim2: 'Višina stene (mm)', defL: 4200, defW: 2200, presets: [[3000, 2200], [4200, 2200], [5800, 2400]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6"/><path d="M5 10v9M19 10v9"/><path d="M9 19v-5h6v5"/></svg>', profiles: ['wc-kubo-80x42', 'wc-romb-67x26'] },
  { id: 'soffit', slug: 'napusc', label: 'WPC napušč / strop', dim2: 'Širina napušča (mm)', defL: 9000, defW: 900, presets: [[6000, 800], [9000, 900], [12000, 1000]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h18"/><path d="M3 7v4M7 7v2M11 7v2M15 7v2M19 7v2"/><path d="M3 15h18"/></svg>', profiles: ['wc-polna-100'] },
  { id: 'facade', slug: 'fasada', label: 'Prezračevana fasada', dim2: 'Višina fasade (mm)', defL: 6000, defW: 2800, presets: [[4000, 2600], [6000, 2800], [8000, 3000]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 8h16M4 13h16M4 18h16"/></svg>', profiles: ['wc-romb-67x26', 'wc-kubo-80x42', 'wc-polna-100'] },
  { id: 'partition', slug: 'pregrada', label: 'Pregradna stena (notranja/zunanja)', dim2: 'Višina pregrade (mm)', defL: 4000, defW: 2000, presets: [[3000, 1800], [4000, 2000], [6000, 2200]], icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V6l8-3 8 3v14"/><path d="M4 20h16"/><path d="M12 3v17"/></svg>', profiles: ['wc-romb-67x26', 'wc-polna-100', 'wc-polna-128', 'wc-kubo-80x42'] },
];

function findCategoryByIdOrSlug(raw) {
  const q = String(raw || '').trim().toLowerCase();
  if (!q) return null;
  return CP_CATEGORIES.find((c) => c.id === q || c.slug === q) || null;
}

function isPlainLeftClick(ev) {
  return !!ev && ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey;
}

const PUBLIC_SEO = {
  '/': { title: 'WoodCore® WPC terase, ograje in fasade po meri | Roksal Kranj', description: 'Načrtujte WoodCore® teraso, ograjo ali fasado. Brezplačen izris, vzorec barve in osebna ponudba Roksal Kranj.' },
  '/izris': { title: 'Konfigurator WPC teras, ograj in fasad | Roksal Kranj', description: 'Izberite vrsto WoodCore® projekta, vnesite mere in pripravite izris ter povpraševanje za osebno ponudbo.' },
  '/izris/terasa': { title: 'WPC terasa WoodCore® po meri | Roksal Kranj', description: 'Izberite mere, profil in odtenek WoodCore® terase. Oglejte si predogled in pošljite povpraševanje za osebno ponudbo.' },
  '/izris/ograja-precna': { title: 'Prečna WPC ograja WoodCore® po meri | Roksal Kranj', description: 'Načrtujte prečno WoodCore® ograjo, izberite profil in barvo ter pridobite osebno ponudbo.' },
  '/izris/ograja-pokoncna': { title: 'Pokončna WPC ograja WoodCore® po meri | Roksal Kranj', description: 'Načrtujte pokončno WoodCore® ograjo z izbranim profilom in odtenkom. Pošljite mere za osebno ponudbo.' },
  '/izris/fasada': { title: 'Prezračevana WPC fasada WoodCore® | Roksal Kranj', description: 'Načrtujte prezračevano WoodCore® fasado po meri in pošljite povpraševanje za ponudbo Roksal.' },
  '/izris/napusc': { title: 'WPC napušč in strop WoodCore® | Roksal Kranj', description: 'Načrtujte WoodCore® napušč ali strop po meri, izberite odtenek in pošljite povpraševanje.' },
  '/izris/nadstresek': { title: 'WPC zapiranje nadstreška WoodCore® | Roksal Kranj', description: 'Načrtujte WoodCore® steno za nadstrešek po meri in pošljite povpraševanje za osebno ponudbo.' },
  '/metodologija': { title: 'Kako izračunamo material in razrez | Roksal Kranj', description: 'Javno objavljene formule: kako iz mer izračunamo število desk, spoje, palice in odpadek — z omejitvami, ki jih pošteno povemo.' },
  '/izris/pregrada': { title: 'WPC pregradna stena WoodCore® | Roksal Kranj', description: 'Načrtujte notranjo ali zunanjo WoodCore® pregradno steno po meri.' },
  '/izris/stopnice': { title: 'Zunanje WPC stopnice WoodCore® | Roksal Kranj', description: 'Načrtujte varne zunanje WoodCore® stopnice po meri in pošljite povpraševanje.' },
};

export function syncPublicSeo(path = '/') {
  if (typeof document === 'undefined') return;
  const pathname = String(path || '/').split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  const seo = PUBLIC_SEO[pathname];
  const privateRoute = pathname === '/projekti' || pathname === '/ponudba' || pathname.startsWith('/ponudba/');
  const title = seo?.title || (privateRoute ? 'Osebna ponudba | Roksal Kranj' : PUBLIC_SEO['/'].title);
  const description = seo?.description || PUBLIC_SEO['/'].description;
  const origin = document.querySelector('link[rel="canonical"]')?.href
    ? new URL(document.querySelector('link[rel="canonical"]').href).origin
    : (typeof location !== 'undefined' ? location.origin : '');
  const canonicalPath = seo ? pathname : (privateRoute ? (pathname.startsWith('/ponudba') ? '/ponudba' : '/projekti') : '/');
  document.title = title;
  const setMeta = (selector, attr, value) => {
    let node = document.querySelector(selector);
    if (!node) { node = document.createElement('meta'); node.setAttribute(selector.includes('property=') ? 'property' : 'name', selector.match(/(?:name|property)="([^"]+)"/)?.[1] || ''); document.head.appendChild(node); }
    node.setAttribute(attr, value);
  };
  setMeta('meta[name="description"]', 'content', description);
  setMeta('meta[name="robots"]', 'content', privateRoute ? 'noindex, nofollow' : 'index, follow');
  setMeta('meta[property="og:title"]', 'content', title);
  setMeta('meta[property="og:description"]', 'content', description);
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical && origin) canonical.href = `${origin}${canonicalPath}`;
  setMeta('meta[property="og:url"]', 'content', `${origin}${canonicalPath}`);
}

function pushCustomerUrl(path) {
  syncPublicSeo(path);
  if (typeof history !== 'undefined' && history.pushState && typeof location !== 'undefined') {
    try {
      if (location.pathname + location.search !== path) history.pushState(null, '', path);
    } catch (e) { /* tiho */ }
  }
}

const CP_SHAPES = [
  { id: 'I', label: 'Ravna (I)', sub: '1 stranica', icon: '<svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M3 10h18"/><circle cx="3" cy="10" r="1.8" fill="currentColor"/><circle cx="21" cy="10" r="1.8" fill="currentColor"/></svg>' },
  { id: 'L', label: 'L-oblika', sub: '2 stranici (1 vogal)', icon: '<svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3v10h14"/><circle cx="5" cy="3" r="1.7" fill="currentColor"/><circle cx="5" cy="13" r="1.7" fill="currentColor"/><circle cx="19" cy="13" r="1.7" fill="currentColor"/></svg>' },
  { id: 'U', label: 'U-oblika', sub: '3 stranice (2 vogala)', icon: '<svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3v10h16V3"/><circle cx="4" cy="3" r="1.7" fill="currentColor"/><circle cx="4" cy="13" r="1.7" fill="currentColor"/><circle cx="20" cy="13" r="1.7" fill="currentColor"/><circle cx="20" cy="3" r="1.7" fill="currentColor"/></svg>' },
];

const ROKSAL_REVIEWS = [
  { who: 'Sunrose 7 · Heritage Boutique Hotel', where: 'Bohinj', quote: 'Rad bi se lepo zahvalil za sodelovanje pri projektu izgradnje okrasnega bazena v Sunrose 7. Nam in gostom je opravljeno delo zelo všeč.' },
  { who: 'Pizzeria Olivia', where: 'Gostinska terasa', quote: 'Terasa je bila izjemno hitro postavljena in tudi odzivi strank so vrhunski.' },
  { who: 'Družina Novak', where: '7 let brez strehe', quote: 'WPC imamo že 7 let na terasi brez strehe, operem spomladi z visokotlačnim čistilcem in je še vedno kot nov. Deske ne drsijo.' },
  { who: 'Stranka iz Kranja', where: 'Montaža terase', quote: 'Montaža je bila strokovna in čista, stranka zelo zadovoljna. WoodCore se obnese odlično tudi v slovenskem podnebju.' },
  { who: 'Družina Kovač', where: 'Pokončna ograja, Kranj', quote: 'Ograja je vizualno lepa in brez vzdrževanja. Po dveh zimah še vedno kot nova, barva stabilna.' },
  { who: 'Marko', where: 'Fasada Romb, Ljubljana', quote: 'Fasada z Romb profilom daje hiši moderen izgled. Montaža hitra, detajli pa natančni.' },
  { who: 'Tilen', where: 'Nadstrešek in stena', quote: 'Zaprta stena nadstreška je odlična za zasebnost. Kubo profil ima lep 3D učinek.' },
  { who: 'Viktor', where: 'Stopnice in terasa', quote: 'Stopnice so stabilne in ne drsijo. Priporočam vsem, ki želijo varno rešitev za zunanje stopnice.' },
  { who: 'Družina Horvat', where: 'Visoke grede', quote: 'Visoke grede iz WoodCore so odporne na vlago in lepo izgledajo. Priporočamo.' },
];

const CP_DEFAULT_STATE = {
  tab: 'home', // 'home' | 'config' | 'quote' | 'my'
  category: 'deck',
  profileId: 'wc-klasik-4000',
  wpcColor: 'amazon-wood',
  surface: 'gosto-rebrasto', // id iz CP_SURFACE_FAMILIES glede na profil (KLASIK: gosto/siroko, RUSTIC: gladko/gosto)
  delivery: 'delivery', // delivery | pickup (dostava po Sloveniji / osebni prevzem)
  shape: 'I', // 'I' | 'L' | 'U' za ograje/nadstreške
  lengthMm: '',
  sideBMm: '',
  sideCMm: '',
  widthOrHeightMm: '',
  hasGate: false,
  gateWidthMm: 1000,
  gateType: 'walk',
  gateHinge: 'left',
  gateBayIndex: -1,
  gateSegment: 0,
  postSpacingMm: 1800,
  existingPosts: false,
  wantMontage: true,
  wantSample: false,
  consentPrivacy: false,
  privacyModalOpen: false,
  submitting: false,
  submitFailed: false,
  submitErrorMsg: '',
  sitePhotoDataUrl: '',
  sitePhotoName: '',
  quoteCode: '',
  trackedInquiry: null,
  submittedInquiry: null,
  draftName: '',
  draftPhone: '',
  draftEmail: '',
  draftLoc: '',
  draftSampleAddr: '',
  draftNote: '',
  // A1/A3: UX izboljšave (korak-po-korak)
  wizardStep: 1, // 1=sistem,2=stebri/pritrditev,3=oblika/teren,4=podrobnosti
  mountType: 'concrete', // concrete | plate | existing
  postType: 'alu-antracit', // alu-antracit | alu-blank
  terrain: 'flat', // flat | slope | steps
  terrainDeltaMm: 0,
  terrainDeltaBMm: 0,
  terrainDeltaCMm: 0,
  segHeightMm: 0,
  segHeightBMm: 0,
  segHeightCMm: 0,
  segBayCountA: 0,
  segBayCountB: 0,
  segBayCountC: 0,
  segBayWidthsA: null,
  segBayWidthsB: null,
  segBayWidthsC: null,
  showBom: false,
  previewMode: (typeof window !== 'undefined' && window.innerWidth >= 1024) ? '3d' : '2d', // 2d | 3d (3D privzeto na namizju)
  submitStep: 1, // 1=povzetek, 2=kontakt+pošlji
  draftSavedAt: 0,
  _undo: [],
  _redo: [],
  // Združeni konfigurator (točka 2): druga konstrukcija v isti ponudbi (npr. terasa + ograja)
  secondEnabled: false,
  secondCategory: 'fence-horiz',
  secondProfileId: 'wc-romb-67x26',
  secondWpcColor: 'amazon-wood',
  secondSurface: '',
  secondShape: 'I',
  secondLengthMm: '',
  secondSideBMm: '',
  secondSideCMm: '',
  secondWidthOrHeightMm: '',
  secondHasGate: false,
  secondGateWidthMm: 1000,
  secondGateType: 'walk',
  secondGateHinge: 'left',
  secondPostSpacingMm: 1800,
  secondExistingPosts: false,
  secondMountType: 'concrete',
  secondPostType: 'alu-antracit',
  secondTerrain: 'flat',
  // Katera konstrukcija je odprta na koraku 3: 'primary' | 'second'.
  // Ko stranka doda drugo konstrukcijo, se prva skrči v pregledno kartico,
  // druga pa se odpre kot "čist list" (UX poročilo, točka 5).
  activeConstruction: 'primary',
};
let _cpState = { ...CP_DEFAULT_STATE };

let _cp3dCam = { az: 35, el: 28, distMul: 1.0 };
let _cp3dRenderToken = 0;

const CP_DRAFT_LS_KEY = 'roksal-cp-draft-ls-v1';
const CP_DRAFT_MAX_UNDO = 40;

function cpDraftSnapshot() {
  const keep = ['tab','category','profileId','wpcColor','surface','delivery','shape','lengthMm','sideBMm','sideCMm','widthOrHeightMm','hasGate','gateWidthMm','gateType','gateHinge','gateBayIndex','gateSegment','postSpacingMm','existingPosts','wantMontage','wantSample','mountType','postType','terrain','terrainDeltaMm','terrainDeltaBMm','terrainDeltaCMm','segHeightMm','segHeightBMm','segHeightCMm','segBayCountA','segBayCountB','segBayCountC','segBayWidthsA','segBayWidthsB','segBayWidthsC','wizardStep','submitStep','draftName','draftPhone','draftEmail','draftLoc','draftSampleAddr','draftNote','secondEnabled','secondCategory','secondProfileId','secondWpcColor','secondSurface','secondShape','secondLengthMm','secondSideBMm','secondSideCMm','secondWidthOrHeightMm','secondHasGate','secondGateWidthMm','secondGateType','secondGateHinge','secondPostSpacingMm','secondExistingPosts','secondMountType','secondPostType','secondTerrain','activeConstruction'];
  const o = {};
  keep.forEach((k) => { o[k] = _cpState[k]; });
  o.draftSavedAt = Date.now();
  return o;
}

function cpSaveDraft() {
  try {
    if (typeof localStorage === 'undefined') return;
    const snap = cpDraftSnapshot();
    // ne shranjuj osebnih podatkov brez soglasja - ime/email/tel/lokacija/naslov/opomba se shranijo lokalno samo kot osnutek na tej napravi
    localStorage.setItem(CP_DRAFT_LS_KEY, JSON.stringify(snap));
    _cpState.draftSavedAt = snap.draftSavedAt;
  } catch (e) { /* tiho */ }
}

function cpLoadDraft() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CP_DRAFT_LS_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object') return null;
    // veljaven samo 30 dni
    if (d.draftSavedAt && (Date.now() - Number(d.draftSavedAt)) > 30 * 24 * 3600 * 1000) return null;
    return d;
  } catch (e) { return null; }
}

// PRIVZETE MERE OB ODPRTJU (takoj ziv model)
//
// Vzorec: konfigurator odpre ze narisano konstrukcijo in takoj pokaze
// povrsino, stevilo desk in razrez. Roksal je prej odprl prazno stanje
// ("Vnesite mere"), zato sta bila predogled in spodnja vrstica prazna,
// dokler stranka ni sama vpisala mer - in mnogi je niso.
//
// POMEMBNO: privzete mere so le ZACETNA PONUDBA, ne trditev. Stranka jih
// takoj vidi v poljih in jih lahko spremeni; v povzetku je jasno, da so
// orientacijske. Nikoli ne prepisemo mer, ki jih je stranka ze vnesla,
// ne v shranjenem osnutku.
function cpPredlagajMere() {
  const cat = findCategoryByIdOrSlug(_cpState.category) || CP_CATEGORIES[0];
  const defL = Number(cat.defL) || 6000;
  const defW = Number(cat.defW) || 3000;
  let spremenjeno = false;
  const prazno = (v) => v === '' || v == null || !(Number(String(v).replace(',', '.')) >= 300);
  if (prazno(_cpState.lengthMm)) { _cpState.lengthMm = defL; spremenjeno = true; }
  if (prazno(_cpState.widthOrHeightMm)) { _cpState.widthOrHeightMm = defW; spremenjeno = true; }
  // Ograje INterase L/U oblike imajo se stranici B in C - predlagaj le, ce
  // je oblika odprta. Prej je bil pogoj samo za ograje, zato je pri terasi
  // klik na L-oblika pustil Stranico B PRAZNO in predogled je se naprej
  // risal pravokotnik - stranka je morala sama uganiti, kaj vpisati.
  const isFence = isFenceCategory(_cpState.category);
  const imaObliko = isFence || _cpState.category === 'deck';
  if (imaObliko && _cpState.shape !== 'I') {
    // Krak pri terasi je 0,4 x dolzina (6,0 m -> 2,4 m) - razmerje, ki ga
    // stranka takoj prepozna kot L, ne pa pol terase.
    const krak = isFence ? 0.6 : 0.4;
    if (prazno(_cpState.sideBMm)) { _cpState.sideBMm = Math.max(300, Math.round(defL * krak)); spremenjeno = true; }
    if ((_cpState.shape === 'U') && prazno(_cpState.sideCMm)) { _cpState.sideCMm = Math.max(300, Math.round(defL * krak)); spremenjeno = true; }
  }
  if (spremenjeno) _cpState._merePredlagane = true;
  return spremenjeno;
}

function cpApplyDraft(d) {
  if (!d) return;
  const keep = ['category','profileId','wpcColor','surface','delivery','shape','lengthMm','sideBMm','sideCMm','widthOrHeightMm','hasGate','gateWidthMm','gateType','gateHinge','gateBayIndex','gateSegment','postSpacingMm','existingPosts','wantMontage','wantSample','mountType','postType','terrain','terrainDeltaMm','terrainDeltaBMm','terrainDeltaCMm','segHeightMm','segHeightBMm','segHeightCMm','segBayCountA','segBayCountB','segBayCountC','segBayWidthsA','segBayWidthsB','segBayWidthsC','wizardStep','submitStep','draftName','draftPhone','draftEmail','draftLoc','draftSampleAddr','draftNote','secondEnabled','secondCategory','secondProfileId','secondWpcColor','secondSurface','secondShape','secondLengthMm','secondSideBMm','secondSideCMm','secondWidthOrHeightMm','secondHasGate','secondGateWidthMm','secondGateType','secondGateHinge','secondPostSpacingMm','secondExistingPosts','secondMountType','secondPostType','secondTerrain','activeConstruction'];
  keep.forEach((k) => { if (d[k] !== undefined) _cpState[k] = d[k]; });
  _cpState.draftSavedAt = d.draftSavedAt || Date.now();
  const cat = findCategoryByIdOrSlug(_cpState.category) || CP_CATEGORIES[0];
  _cpState.category = cat.id;
  if (!cat.profiles.includes(_cpState.profileId)) _cpState.profileId = cat.profiles[0];
  if (_cpState.secondEnabled) {
    const cat2 = findCategoryByIdOrSlug(_cpState.secondCategory) || CP_CATEGORIES[1];
    _cpState.secondCategory = cat2.id;
    if (!cat2.profiles.includes(_cpState.secondProfileId)) _cpState.secondProfileId = cat2.profiles[0];
  }
  normalizeCpSurface();
}

function cpHasMeaningfulDraft(d) {
  if (!d) return false;
  return !!(String(d.lengthMm||'') || String(d.widthOrHeightMm||'') || String(d.draftName||'') || String(d.draftEmail||'') || String(d.draftPhone||'') || d.category && d.category !== 'deck');
}

function cpUndoPush() {
  try {
    const snap = cpDraftSnapshot();
    const last = _cpState._undo[_cpState._undo.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(snap)) return;
    _cpState._undo.push(snap);
    if (_cpState._undo.length > CP_DRAFT_MAX_UNDO) _cpState._undo.shift();
    _cpState._redo = [];
  } catch (e) { /* tiho */ }
}

function cpUndo() {
  const prev = _cpState._undo.pop();
  if (!prev) return false;
  _cpState._redo.push(cpDraftSnapshot());
  cpApplyDraft(prev);
  return true;
}

function cpRedo() {
  const next = _cpState._redo.pop();
  if (!next) return false;
  _cpState._undo.push(cpDraftSnapshot());
  cpApplyDraft(next);
  return true;
}

// Testni pripomoček: povrne konfigurator v začetno stanje brez osnutka.
// Uporabljajo ga UI/UX testi, da bloki ne vplivajo drug na drugega.
export function resetCustomerDraftForTest() {
  _cpState = { ...CP_DEFAULT_STATE };
  _cpState._undo = [];
  _cpState._redo = [];
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(CP_DRAFT_KEY); } catch (e) { /* tiho */ }
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(CP_DRAFT_LS_KEY); } catch (e) { /* tiho */ }
}

function cpResetConfig() {
  const keepTab = _cpState.tab;
  const keepCat = _cpState.category;
  const def = { ...CP_DEFAULT_STATE };
  Object.keys(def).forEach((k) => { _cpState[k] = def[k]; });
  _cpState.activeConstruction = 'primary';
  _cpState.tab = keepTab;
  _cpState.category = keepCat;
  const cat = findCategoryByIdOrSlug(keepCat) || CP_CATEGORIES[0];
  _cpState.profileId = cat.profiles[0];
  _cpState.lengthMm = '';
  _cpState.widthOrHeightMm = '';
  _cpState.sideBMm = '';
  _cpState.sideCMm = '';
  _cpState._undo = [];
  _cpState._redo = [];
  normalizeCpSurface();
  cpSaveDraft();
}

// Preklop izdelka začne čist izris: mere, oblika, vrata, teren in korak
// prejšnjega izdelka se ne prenašajo (npr. terasa 5x3,5 m ne postane
// 3,5 m visoka ograja, vrata ne pridejo v fasado). Kontakt ostane.
function cpSwitchCategory(next, { keepColor = '', wantSample = null } = {}) {
  if (!next) return;
  const keep = {
    draftName: _cpState.draftName, draftPhone: _cpState.draftPhone,
    draftEmail: _cpState.draftEmail, draftLoc: _cpState.draftLoc,
    draftSampleAddr: _cpState.draftSampleAddr, draftNote: _cpState.draftNote,
    delivery: _cpState.delivery, consentPrivacy: _cpState.consentPrivacy,
    wantSample: wantSample === null ? _cpState.wantSample : !!wantSample,
  };
  const def = { ...CP_DEFAULT_STATE };
  Object.keys(def).forEach((k) => { _cpState[k] = def[k]; });
  Object.assign(_cpState, keep);
  _cpState.tab = 'config';
  _cpState.category = next.id;
  _cpState.previewMode = cpDefaultPreviewMode(next.id);
  _cpState.profileId = next.profiles[0];
  _cpState.wizardStep = 1;
  _cpState.submitStep = 1;
  _cpState.sitePhotoDataUrl = '';
  _cpState.sitePhotoName = '';
  _cpState.submittedInquiry = null;
  _cpState._undo = [];
  _cpState._redo = [];
  _cpState._editorSeg = 0;
  _cpState._editorTool = '';
  _cpState.editorMode = false;
  const wanted = keepColor || '';
  if (wanted && woodcoreColorAvailable(_cpState.profileId, wanted)) _cpState.wpcColor = wanted;
  else if (!woodcoreColorAvailable(_cpState.profileId, _cpState.wpcColor)) {
    const avail = woodcoreColorsForProfile(_cpState.profileId);
    if (avail.length) _cpState.wpcColor = avail[0].id;
  }
  normalizeCpSurface();
  cpSaveDraft();
}

// POVRSINA KONSTRUKCIJE - en sam vir resnice.
//
// Prej so tri mesta (KPI v koraku 1, KPI v predogledu, oznaka v vrstici)
// racunala povrsino na pamet z L x W. Za L/U obliko terase to ni pravilno
// (izrez se ne steje). Zato je zdaj tu ena funkcija, ki jo vsi klicejo.
function cpDeckPolygon(st) {
  const L = Math.max(0, +st.lengthMm || 0), W = Math.max(0, +st.widthOrHeightMm || 0);
  const shape = String(st.shape || 'I').toUpperCase();
  const B = Math.max(0, +st.sideBMm || 0), C = Math.max(0, +st.sideCMm || 0);
  const rect = [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: W }, { x: 0, y: W }];
  if (shape === 'U' && B >= 300 && C >= 300 && B + C < L && B < W) {
    return [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: W }, { x: L - B, y: W }, { x: L - B, y: B }, { x: C, y: B }, { x: C, y: W }, { x: 0, y: W }];
  }
  if (shape === 'L' && B >= 300 && B < L && B < W) {
    return [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: B }, { x: B, y: B }, { x: B, y: W }, { x: 0, y: W }];
  }
  // Degenerate arm dimensions use the same safe rectangular fallback for
  // area, customer preview and the deck generator.
  return rect;
}

function cpDeckAreaMm2(st) {
  const pts = cpDeckPolygon(st);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

function cpPovrsinaM2(st) {
  const L = Math.max(0, +st.lengthMm || 0);
  const W = Math.max(0, +st.widthOrHeightMm || 0);
  if (L <= 0 || W <= 0) return 0;
  const shape = st.category === 'deck' ? String(st.shape || 'I').toUpperCase() : 'I';
  if (shape === 'L' || shape === 'U') {
    const B = Math.max(0, +st.sideBMm || 0);
    const C = Math.max(0, +st.sideCMm || 0);
    if (B >= 300 && (shape !== 'U' || C >= 300)) {
      return cpDeckAreaMm2(st) / 1e6;
    }
  }
  const totalL = isFenceCategory(st.category) ? totalFenceLengthMm(st) : L;
  return (totalL / 1000) * (W / 1000);
}

function cpDimsComplete(st) {
  if (!(+st.lengthMm >= 300) || !(+st.widthOrHeightMm >= 300)) return false;
  // L/U: velja za ograje IN terase. Pri terasi je "stranica" zgornji krak:
  // A = dolzina, W = globina, B = krak v obliki L, C = krak v obliki U.
  const imaObliko = isFenceCategory(st.category) || st.category === 'deck';
  if (imaObliko && (st.shape === 'L' || st.shape === 'U') && !(+st.sideBMm >= 300)) return false;
  if (imaObliko && st.shape === 'U' && !(+st.sideCMm >= 300)) return false;
  return true;
}

// --- Združeni konfigurator: druga konstrukcija (terasa + ograja v eni ponudbi) ---
function cpSecondState() {
  return {
    category: _cpState.secondCategory,
    profileId: _cpState.secondProfileId,
    wpcColor: _cpState.secondWpcColor,
    surface: _cpState.secondSurface,
    shape: _cpState.secondShape,
    lengthMm: _cpState.secondLengthMm,
    sideBMm: _cpState.secondSideBMm,
    sideCMm: _cpState.secondSideCMm,
    widthOrHeightMm: _cpState.secondWidthOrHeightMm,
    hasGate: _cpState.secondHasGate,
    gateWidthMm: _cpState.secondGateWidthMm,
    gateType: _cpState.secondGateType,
    gateHinge: _cpState.secondGateHinge,
    postSpacingMm: _cpState.secondPostSpacingMm,
    existingPosts: _cpState.secondExistingPosts,
    mountType: _cpState.secondMountType,
    postType: _cpState.secondPostType,
    terrain: _cpState.secondTerrain,
    wantSample: _cpState.wantSample,
  };
}
function cpSecondDimsComplete() {
  if (!_cpState.secondEnabled) return true;
  const s = cpSecondState();
  if (!(+s.lengthMm >= 300) || !(+s.widthOrHeightMm >= 300)) return false;
  if (isFenceCategory(s.category) && (s.shape === 'L' || s.shape === 'U') && !(+s.sideBMm >= 300)) return false;
  if (isFenceCategory(s.category) && s.shape === 'U' && !(+s.sideCMm >= 300)) return false;
  return true;
}
function cpConstructionsList() {
  const primary = {
    category: _cpState.category,
    profileId: _cpState.profileId,
    wpcColor: _cpState.wpcColor,
    surface: _cpState.category === 'deck' ? _cpState.surface : '',
    shape: _cpState.shape,
    lengthMm: _cpState.lengthMm,
    sideBMm: _cpState.sideBMm,
    sideCMm: _cpState.sideCMm,
    widthOrHeightMm: _cpState.widthOrHeightMm,
    hasGate: _cpState.hasGate,
    gateWidthMm: _cpState.gateWidthMm,
    gateType: _cpState.gateType,
    gateHinge: _cpState.gateHinge,
    postSpacingMm: _cpState.postSpacingMm,
    existingPosts: _cpState.existingPosts,
    mountType: _cpState.mountType,
    postType: _cpState.postType,
    terrain: _cpState.terrain,
    wantSample: _cpState.wantSample,
  };
  const list = [primary];
  if (_cpState.secondEnabled) list.push(cpSecondState());
  return list;
}
// Normalizira eno konstrukcijo v obliko za zaledje (inquiry.constructions[]).
function cpBuildConstructionPayload(st) {
  const c = findCategoryByIdOrSlug(st.category) || CP_CATEGORIES[0];
  const fence = isFenceCategory(c.id);
  const shape = fence ? (st.shape || 'I') : 'I';
  const num = (v) => (Number.isFinite(+v) && +v > 0 ? Math.round(+v) : 0);
  return {
    category: c.id,
    categoryLabel: c.label,
    profileId: st.profileId,
    wpcColor: st.wpcColor,
    surface: c.id === 'deck' ? (st.surface || '') : '',
    shape,
    lengthMm: num(st.lengthMm),
    sideBMm: fence && (shape === 'L' || shape === 'U') ? num(st.sideBMm) : 0,
    sideCMm: fence && shape === 'U' ? num(st.sideCMm) : 0,
    widthOrHeightMm: num(st.widthOrHeightMm),
    hasGate: fence ? !!st.hasGate : false,
    gateWidthMm: fence && st.hasGate ? Math.max(600, Math.min(4000, num(st.gateWidthMm) || 1000)) : 0,
    gateType: st.gateType === 'drive' ? 'drive' : 'walk',
    gateHinge: st.gateHinge === 'right' ? 'right' : 'left',
    postSpacingMm: fence ? Math.max(1200, Math.min(2400, num(st.postSpacingMm) || 1800)) : 0,
    existingPosts: fence ? !!st.existingPosts : false,
    mountType: st.mountType || 'concrete',
    postType: st.postType || 'alu-antracit',
    terrain: st.terrain || 'flat',
  };
}
function cpBuildBomCombined() {
  const rows = [];
  const list = cpConstructionsList();
  const seen = new Map();
  list.forEach((st, idx) => {
    const est = estimateCustomerPreview(st);
    const bom = cpBuildBom(st, est);
    bom.forEach((r) => {
      const key = r.name + '|' + r.note;
      if (seen.has(key)) {
        const prev = seen.get(key);
        // Seštejemo kose, če sta isti profil+barva
        const m1 = String(prev.qty).match(/^(\d+)\s*kos$/);
        const m2 = String(r.qty).match(/^(\d+)\s*kos$/);
        if (m1 && m2) prev.qty = `${+m1[1] + +m2[1]} kos`;
        else prev.qty = 'po meri';
        prev.note = prev.note + ` · konstrukcija ${idx + 1}`;
      } else {
        const copy = { ...r };
        if (list.length > 1) copy.note = copy.note + ` · konstrukcija ${idx + 1}`;
        seen.set(key, copy);
        rows.push(copy);
      }
    });
  });
  // Vzorec samo enkrat
  const sampleRows = rows.filter((r) => r.name.includes('Vzorec'));
  if (sampleRows.length > 1) {
    const first = sampleRows[0];
    for (let i = 1; i < sampleRows.length; i++) rows.splice(rows.indexOf(sampleRows[i]), 1);
    first.qty = '1 komplet';
  }
  return rows;
}

// --- Strožja, takojšnja validacija mer (UX poročilo: točka 3 + Error Log Napaka 2) ---
// Sanitizira besedilo v številski niz: dovoli števke, eno decimalno piko in morebitni
// začetni minus; vejico samodejno pretvori v piko (slovenski zapis decimalk 10,5 → 10.5).
function cpSanitizeNumeric(raw) {
  if (raw == null) return '';
  let s = String(raw).replace(/,/g, '.');
  s = s.replace(/[^\d.\-]/g, '');   // odstrani vse razen števk, pike in minusa
  s = s.replace(/(?!^)-/g, '');     // minus velja samo na začetku
  const parts = s.split('.');
  if (parts.length > 2) s = parts[0] + '.' + parts.slice(1).join(''); // natanko ena decimalna pika
  return s;
}

function cpMeasureErrorEl(input) {
  const id = input.getAttribute('aria-describedby');
  return id ? document.getElementById(id) : null;
}

// Sprotna validacija kontaktov (ime, telefon, e-pošta) in stopnic (Paket 4).
function cpSetFieldErr(input, msg) {
  if (!input) return;
  const errEl = input.getAttribute('aria-describedby') ? document.getElementById(input.getAttribute('aria-describedby')) : null;
  if (errEl) { errEl.textContent = msg || ''; if ('hidden' in errEl) errEl.hidden = !msg; }
  if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
}

function cpValidateStairsField(input) {
  if (!input) return true;
  const raw = (input.value || '').trim();
  const id = input.id;
  if (id === 'cp-stairs-width' || id === 'cp-stairs-height') {
    if (raw === '') { cpSetFieldErr(input, 'Vpišite mero v mm (najmanj 300 mm).'); return false; }
    const n = Number(raw);
    if (!Number.isFinite(n)) { cpSetFieldErr(input, 'Vnesite samo število.'); return false; }
    if (n < 300) { cpSetFieldErr(input, 'Najmanj 300 mm za varno izvedbo.'); return false; }
    if (n > 10000) { cpSetFieldErr(input, 'Največ 10000 mm.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-stairs-count') {
    if (raw === '') { cpSetFieldErr(input, 'Vpišite število stopnic (1–60).'); return false; }
    const n = Number(raw);
    if (!Number.isFinite(n)) { cpSetFieldErr(input, 'Vnesite samo število.'); return false; }
    if (n < 1 || n > 60) { cpSetFieldErr(input, 'Število stopnic: 1–60.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-stairs-name') {
    if (raw === '') { cpSetFieldErr(input, 'Vpišite ime in priimek.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-stairs-phone') {
    if (raw === '') { cpSetFieldErr(input, 'Vpišite telefonsko številko.'); return false; }
    if (!/^[+\d\s\-()]{6,}$/.test(raw)) { cpSetFieldErr(input, 'Neveljavna telefonska številka.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-stairs-email') {
    if (raw !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw)) { cpSetFieldErr(input, 'Neveljaven e-poštni naslov.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  cpSetFieldErr(input, ''); return true;
}

function cpValidateContactField(input) {
  if (!input) return true;
  const raw = (input.value || '').trim();
  const id = input.id;
  if (id === 'cp-name') {
    if (raw === '') { cpSetFieldErr(input, 'Vpišite ime in priimek.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-phone') {
    if (raw === '') { cpSetFieldErr(input, 'Vpišite telefonsko številko.'); return false; }
    if (!/^[+\d\s\-()]{6,}$/.test(raw)) { cpSetFieldErr(input, 'Neveljavna telefonska številka.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-email') {
    if (raw !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw)) { cpSetFieldErr(input, 'Neveljaven e-poštni naslov.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  if (id === 'cp-sample-addr') {
    if (input.hasAttribute('required') && raw === '') { cpSetFieldErr(input, 'Vpišite naslov za pošiljanje vzorca.'); return false; }
    cpSetFieldErr(input, ''); return true;
  }
  cpSetFieldErr(input, ''); return true;
}

function cpUpdateStairsSubmitState() {
  const btn = document.getElementById('cp-stairs-submit');
  if (!btn) return;
  const ids = ['cp-stairs-width', 'cp-stairs-count', 'cp-stairs-height', 'cp-stairs-name', 'cp-stairs-phone'];
  const valid = ids.every((id) => { const el = document.getElementById(id); return el ? cpValidateStairsField(el) : true; });
  btn.disabled = !valid || !!_cpState.stairsSubmitting;
}

function cpReadLiveNum(id, fallback) {
  const v = el(id)?.value;
  const n = v != null && v !== '' ? Number(cpSanitizeNumeric(v)) : NaN;
  return Number.isFinite(n) ? n : (+fallback || 0);
}

function cpValidateMeasure(input, force) {
  const errEl = cpMeasureErrorEl(input);
  const min = parseFloat(input.getAttribute('min'));
  const max = parseFloat(input.getAttribute('max'));
  const required = !input.hasAttribute('optional');
  const label = (input.getAttribute('data-label') || input.getAttribute('aria-label') || 'Vrednost')
    .replace(/\*/g, '').replace(/\(mm\)/g, '').replace(/\(m\)/g, '').trim();
  const raw = (input.value || '').trim();
  const setErr = (msg) => {
    if (errEl) { errEl.textContent = msg || ''; errEl.hidden = !msg; }
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  };
  if (raw === '') {
    if (force && required) setErr(`${label}: vpišite število.`); else setErr('');
    cpUpdateExtremeWarn();
    return;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) { setErr('Vnesite samo število.'); cpUpdateExtremeWarn(); return; }
  // Sporočila niso tehnične kode, ampak razlaga, kaj naj stranka naredi.
  // Minimalna mera ni birokratska omejitev: pod 300 mm konstrukcija nima
  // uporabne nosilne dolžine, pod 1 m pa se ne da stabilno izvesti.
  if (Number.isFinite(min) && num < min) {
    const cat = findCategoryByIdOrSlug(_cpState.category);
    const isHeightField = /višina|širina|stranica|širina vrat/i.test(label);
    const hint = min >= 300
      ? (isHeightField
        ? `Konstrukcijo izdelujemo od ${(min / 1000).toFixed(1).replace('.', ',')} m višine naprej — nižje ni mogoče izvesti varno.`
        : `Vsaj ${(min / 1000).toFixed(1).replace('.', ',')} m dolžine je potrebno za stabilno konstrukcijo.`)
      : `Najmanj ${min} mm.`;
    setErr(`${label}: ${hint} Prosim, prilagodite mero.`);
    cpUpdateExtremeWarn();
    return;
  }
  if (Number.isFinite(max) && num > max) {
    const hint = max >= 50000
      ? `Nad ${(max / 10000).toFixed(0)} m gre za večji objekt — za takšno izvedbo potrebujemo ogled in individualno ponudbo.`
      : `Za to polje je zgornja meja ${max} mm.`;
    setErr(`${label}: ${hint} Prosimo, zmanjšajte mero ali nas pokličite.`);
    cpUpdateExtremeWarn();
    return;
  }
  setErr('');
  cpUpdateExtremeWarn();
}

// Priklopi takojšnjo validacijo na vsa merilna polja (.cp-measure) znotraj danega območja.
// Drsnik z tipkovnico pod merilnim poljem.
//
// Vzorec (pregled BuildPlot3D): pod vsakim merilnim poljem je drsnik, ki ga
// lahko vleceš, tipki ↑↓ pa premakneta za en korak, Shift+↑↓ pa za deset.
// Koda je lastna; prevzet je princip, ne izraz.
//
// Zakaj to pomaga: pri tipkanju mora stranka vedeti tocno stevilko. Pri
// drsniku zadene priblizno in vidi, kaj se zgodi z izrisom - tipkanje ostane
// za natancno vrednost. Oboje hkrati.
//
// Korak: 50 mm je smiseln za WPC (deska 150x25, palice po 100 mm). Shift x10
// = 500 mm. Vrednosti so vedno cele mm - nikoli decimalke.
function cpRangeHTML(id, { min, max, step = 50, value = '', label = '' }) {
  const v = Number(value);
  const has = Number.isFinite(v) && v > 0;
  const vrednost = has ? Math.min(max, Math.max(min, Math.round(v))) : '';
  return `<div class="cp-range" data-cp-range-for="${id}">
    <input type="range" id="${id}-range" class="cp-range-input" min="${min}" max="${max}" step="${step}"
      value="${vrednost || min}" aria-label="${label || 'Drsnik'} (drsnik)" tabindex="-1"
      ${has ? '' : 'data-cp-empty="1"'}>
    <span class="cp-range-hint" aria-hidden="true">↑↓ ${step} mm · Shift ×10</span>
  </div>`;
}

function cpBindMeasureInputs(scope) {
  const root = scope || document;
  root.querySelectorAll('input.cp-measure').forEach((input) => {
    const onInput = () => {
      const cleaned = cpSanitizeNumeric(input.value);
      if (cleaned !== input.value) {
        const pos = input.selectionStart;
        input.value = cleaned;
        try { if (pos != null) input.setSelectionRange(pos, pos); } catch (e) { /* tiho */ }
      }
      cpValidateMeasure(input, false);
      cpScheduleLivePreview(input);
    };
    input.addEventListener('input', onInput);
    input.addEventListener('blur', () => cpValidateMeasure(input, true));
  });
  cpBindRanges(root);
}

// Povezava drsnik <-> polje, obojesmerno.
//
// Vzorec: drsnik in polje morata biti ISTA vrednost, ne dve. Zato:
//  - vlecenje drsnika vpise vrednost v polje in sprozi obstojeci 'input',
//    ki ga ze poslusa cpBindMeasureInputs (ziva predogled se osvezi sam)
//  - tipkanje v polje premakne drsnik
//  - ↑↓ na drsniku = en korak (50 mm), Shift+↑↓ = deset korakov (500 mm)
//    (brskalnik to naredi sam, a le ce step ni 1 - zato step=50)
//  - drsnik ima tabindex=-1: tipkovnica najprej pride do polja, kjer je
//    natancen vnos; drsnik je bliznjica z misko/dotikom, ne ovira.
function cpBindRanges(root) {
  root.querySelectorAll('.cp-range-input').forEach((range) => {
    const id = range.id.replace(/-range$/, '');
    const field = root.querySelector('#' + id) || document.getElementById(id);
    if (!field) return;
    const min = Number(range.min) || 0;
    const max = Number(range.max) || 0;
    const clampR = (v) => Math.min(max, Math.max(min, Math.round(v)));
    const sinkroniziraj = () => {
      const v = Number(field.value);
      const veljavna = Number.isFinite(v) && v >= min;
      range.value = String(veljavna ? clampR(v) : min);
      range.toggleAttribute('data-cp-out-of-range', Number.isFinite(v) && v > max);
      range.classList.toggle('is-empty', !(Number.isFinite(v) && v > 0));
    };
    sinkroniziraj();
    // Drsnik -> polje
    range.addEventListener('input', () => {
      field.value = range.value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      range.classList.remove('is-empty');
    });
    // Polje -> drsnik (input pokrije tipkanje, change pa programsko nastavljanje)
    field.addEventListener('input', sinkroniziraj);
    field.addEventListener('change', sinkroniziraj);
    // Tipkovnica na drsniku.
    //
    // PREVERJENO, DA BRSKALNIK SAM NE DA Shift x10: izmerjeno v Chromiumu -
    // 5000 -> ArrowUp 5050 -> Shift+ArrowUp 5100 (torej +50, ne +500).
    // Zato Shift obravnavamo sami. Brez tega bi bila oznaka "Shift x10"
    // laz: pisalo bi nekaj, cesar drsnik ne dela.
    range.addEventListener('keydown', (ev) => {
      if (!ev.shiftKey) return;
      const korak = Number(range.step) || 50;
      let delta = 0;
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') delta = korak * 10;
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') delta = -korak * 10;
      else return;
      ev.preventDefault();
      const v = clampR(Number(range.value) + delta);
      range.value = String(v);
      field.value = String(v);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      range.classList.remove('is-empty');
    });
  });
}

// --- Živi predogled med tipkanjem -------------------------------------------
// Prej se je geometrija prerisala šele na 'change' (Tab/klik drugam), zato
// uporabnik med vnašanjem mer ni videl odziva. Tu po ~180 ms posodobimo SAMO
// predogled, KPI ploščo in oznake mer — ne celega obrazca — da fokus in
// kazalec v polju ostaneta nedotaknjena.
const CP_LIVE_INPUT_MAP = {
  'cp-len': ['lengthMm', 'primary'],
  'cp-dim2': ['widthOrHeightMm', 'primary'],
  'cp-side-b': ['sideBMm', 'primary'],
  'cp-side-c': ['sideCMm', 'primary'],
  'cp-second-len': ['secondLengthMm', 'second'],
  'cp-second-dim2': ['secondWidthOrHeightMm', 'second'],
  'cp-second-side-b': ['secondSideBMm', 'second'],
  'cp-second-side-c': ['secondSideCMm', 'second'],
};
let _cpLiveTimer = null;
function cpScheduleLivePreview(input) {
  const map = CP_LIVE_INPUT_MAP[input.id];
  if (!map) return;
  if (_cpLiveTimer) clearTimeout(_cpLiveTimer);
  _cpLiveTimer = setTimeout(() => {
    _cpLiveTimer = null;
    cpApplyLivePreview(input.id, input.value);
  }, 180);
}

function cpApplyLivePreview(fieldId, rawValue) {
  if (typeof document === 'undefined') return;
  if (!CP_LIVE_INPUT_MAP[fieldId]) return;
  const parsed = Number(cpSanitizeNumeric(rawValue));
  if (CP_LIVE_INPUT_MAP[fieldId][1] === 'primary' && Number.isFinite(parsed) && parsed >= 300) {
    _cpState._merePredlagane = false;
  }
  cpFlushMeasureFieldsToState();
  cpRefreshPreviewOnly();
}

// Zapiše vrednosti merilnih polj v stanje in osnutek.
//
// Klik na pogled (Tloris/3D/Čelo/Stran) prekresli portal iz `_cpState`.
// Vrednost, ki je bila v polje vnesena samo s tipkanjem ali vlečenjem drsnika
// (dogodek 'input', brez 'change'/blur), dotlej še ni bila v stanju - polje
// je po preklopu pogleda skočilo nazaj na staro vrednost (npr. Stranica C).
function cpFlushMeasureFieldsToState() {
  if (typeof document === 'undefined') return;
  const readVisible = (id) => {
    const input = document.getElementById(id);
    if (!input || input.hidden) return null;
    const n = cpReadLiveNum(id, NaN);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  const flushed = {};
  [
    ['cp-len', 'lengthMm'],
    ['cp-dim2', 'widthOrHeightMm'],
    ['cp-side-b', 'sideBMm'],
    ['cp-side-c', 'sideCMm'],
    ['cp-second-len', 'secondLengthMm'],
    ['cp-second-dim2', 'secondWidthOrHeightMm'],
    ['cp-second-side-b', 'secondSideBMm'],
    ['cp-second-side-c', 'secondSideCMm'],
  ].forEach(([id, key]) => {
    const v = readVisible(id);
    if (v != null) { _cpState[key] = v; flushed[key] = v; }
  });
  // Osnutek: posodobi samo izmerjene mere. Obstoječega osnutka sicer ne
  // prepišemo s trenutnim korakom čarovnika (preklop pogleda ne sme
  // spremeniti, na katerem koraku se osnutek odpre ob naslednjem obisku).
  try {
    if (typeof sessionStorage === 'undefined') return;
    const raw = sessionStorage.getItem(CP_DRAFT_KEY);
    if (raw) {
      const draft = JSON.parse(raw);
      if (draft && typeof draft === 'object') {
        Object.assign(draft, flushed);
        sessionStorage.setItem(CP_DRAFT_KEY, JSON.stringify(draft));
        return;
      }
    }
    saveCustomerDraft();
  } catch (e) { /* tiho */ }
}

// Sestavi začasno stanje iz TRENUTNIH vrednosti vseh merilnih polj na zaslonu.
// Tako predogled odraža tudi nedokončane vnose (npr. med tipkanjem "6500" še
// preden uporabnik zapusti polje), ne da bi pri tem pokvaril shranjeno stanje.
function cpPreviewStateFromDom() {
  const st = { ..._cpState };
  const apply = (id, key) => {
    const input = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (!input) return;
    const n = Number(cpSanitizeNumeric(input.value));
    if (Number.isFinite(n) && n > 0) st[key] = Math.round(n);
  };
  apply('cp-len', 'lengthMm');
  apply('cp-dim2', 'widthOrHeightMm');
  apply('cp-side-b', 'sideBMm');
  apply('cp-side-c', 'sideCMm');
  apply('cp-second-len', 'secondLengthMm');
  apply('cp-second-dim2', 'secondWidthOrHeightMm');
  apply('cp-second-side-b', 'secondSideBMm');
  apply('cp-second-side-c', 'secondSideCMm');
  return st;
}

// Zamenja samo vsebino predogleda in KPI-jev; obrazec, fokus in stanje ostanejo.
function cpRefreshPreviewOnly() {
  const card = document.querySelector('#customer-portal .cp-preview-card');
  if (!card) return;
  const svgBox = card.querySelector('.cp-preview-svg');
  const kpiBox = card.querySelector('#cp-kpis');
  const dimNote = card.querySelector('#cp-live-dims');
  if (!svgBox && !kpiBox && !dimNote) return;
  let st = cpPreviewStateFromDom();
  // Med urejanjem druge konstrukcije predogled prikazuje drugo, ne prve.
  if (_cpState.secondEnabled && _cpState.activeConstruction === 'second') {
    st = { ...st, ...cpSecondState() };
    const apply2 = (id, key) => {
      const input = document.getElementById(id);
      if (!input) return;
      const n = Number(cpSanitizeNumeric(input.value));
      if (Number.isFinite(n) && n > 0) st[key] = Math.round(n);
    };
    apply2('cp-second-len', 'lengthMm');
    apply2('cp-second-dim2', 'widthOrHeightMm');
    apply2('cp-second-side-b', 'sideBMm');
    apply2('cp-second-side-c', 'sideCMm');
  }
  const isFence = isFenceCategory(st.category);
  const totalL = isFence ? totalFenceLengthMm(st) : (+st.lengthMm || 0);
  const ok = cpDimsComplete(st);
  if (svgBox && _cpState.previewMode !== '3d') {
    try {
      const pMode = ['tloris', 'celo', 'stran'].includes(_cpState.previewMode) ? _cpState.previewMode : (_cpState.previewMode || '2d');
      svgBox.innerHTML = cpRenderView(st, profileById(st.profileId) || {}, pMode);
      svgBox.setAttribute('data-cp-view', pMode);
    } catch (e) { /* tiho */ }
  }
  if (kpiBox) {
    const est = estimateCustomerPreview(st);
    const area = ok ? `${cpPovrsinaM2(st).toFixed(1).replace('.', ',')} m²` : 'Vpišite mere';
    kpiBox.innerHTML = `
      <div><span>Površina / obseg</span><b>${area}</b></div>
      <div><span>Skupna dolžina</span><b>${ok ? `${(totalL / 1000).toFixed(2).replace('.', ',')} m` : '—'}</b></div>
      <div><span>Št. desk/lamel (ocena)</span><b>${ok ? `${est.boards} kos` : 'Po meri'}</b></div>
      <div><span>Sestava sistema</span><b>${esc(est.specLabel)}</b></div>`;
    if (ok) {
      const c = kpiBox.parentElement?.querySelector('.cp-stock-compare');
      const html = cpStockLengthCompareHTML(st);
      if (c) { if (html) c.outerHTML = html; else c.remove(); }
      else if (html) kpiBox.insertAdjacentHTML('afterend', html);
    }
  }
  if (dimNote) {
    const L = +st.lengthMm || 0;
    const W = +st.widthOrHeightMm || 0;
    dimNote.textContent = ok
      ? `Meri se v živo: ${(totalL / 1000).toFixed(2).replace('.', ',')} m × ${(W / 1000).toFixed(2).replace('.', ',')} m`
      : (L >= 300 && W >= 300
        ? `Meri se v živo: ${(L / 1000).toFixed(2).replace('.', ',')} m × ${(W / 1000).toFixed(2).replace('.', ',')} m`
        : 'Vnesite mere za takojšen prikaz geometrije.');
  }
  const deskbar = document.querySelector('#customer-portal .cp-deskbar');
  if (deskbar) {
    const est = estimateCustomerPreview(st);
    const areaText = ok ? `${cpPovrsinaM2(st).toFixed(1).replace('.', ',')} m²` : 'Mere še niso vnesene';
    const dimsText = ok ? `${(totalL / 1000).toFixed(2).replace('.', ',')} m × ${(+st.widthOrHeightMm / 1000).toFixed(2).replace('.', ',')} m` : '—';
    const boardsText = ok ? `${est.boards} kos` : '—';
    const bEl = deskbar.querySelector('.cp-deskbar-meta > b');
    if (bEl) bEl.textContent = areaText;
    const flagEl = deskbar.querySelector('.cp-deskbar-flag');
    if (ok && flagEl) flagEl.remove();
    const dEl = deskbar.querySelector('[data-cp-deskbar-dims]');
    if (dEl) dEl.textContent = dimsText;
    const cEl = deskbar.querySelector('[data-cp-deskbar-boards]');
    if (cEl) cEl.textContent = boardsText;
  }
  const d3Count = document.getElementById('cp-3d-count');
  if (d3Count && !ok) {
    d3Count.textContent = 'Orientacijski 3D prikaz — vnesite mere za izračun količin.';
  }
  const d3Cfg = document.querySelector('[data-cp-3d-config]');
  if (d3Cfg) {
    const catInfo = findCategoryByIdOrSlug(st.category) || CP_CATEGORIES[0];
    const colInfo = WOODCORE_COLORS.find((c) => c.id === st.wpcColor) || WOODCORE_COLORS[0];
    d3Cfg.textContent = `Konfiguracija: ${catInfo.label} · ${ok ? `${(totalL / 1000).toFixed(2).replace('.', ',')} m × ${(+st.widthOrHeightMm / 1000).toFixed(2).replace('.', ',')} m` : 'mere še niso vnesene'} · ${colInfo.name} · ${cpTerrainLabel(st.terrain)}`;
  }
}

// Mehka (ne-blokirajoča) opozorila za ekstremne mere, da uporabnik ne "zamrzne" pri 0×0 ali 100×100 m.
function cpUpdateExtremeWarn() {
  const note = document.getElementById('cp-dim-soft-warn');
  if (!note) return;
  const L = cpReadLiveNum('cp-len', _cpState.lengthMm);
  const W = cpReadLiveNum('cp-dim2', _cpState.widthOrHeightMm);
  const SB = cpReadLiveNum('cp-side-b', _cpState.sideBMm);
  const SC = cpReadLiveNum('cp-side-c', _cpState.sideCMm);
  let warn = '';
  const cat = _cpState.category;
  if (cat === 'deck' || cat === 'facade' || cat === 'soffit') {
    const area = (L / 1000) * (W / 1000);
    if (area > 250) warn = `Navajanje tako velike površine (${area.toFixed(0)} m²): za individualno ponudbo oddajte povpraševanje, svetovalec vas pokliče v 1–2 delovnih dneh.`;
  } else if (isFenceCategory(cat)) {
    const shape = _cpState.shape || 'I';
    const total = L + (shape === 'L' || shape === 'U' ? SB : 0) + (shape === 'U' ? SC : 0);
    if (total > 60000) warn = `Navajanje tako dolge ograje (${(total / 1000).toFixed(0)} m): za individualno ponudbo oddajte povpraševanje, svetovalec vas pokliče v 1–2 delovnih dneh.`;
  }
  note.textContent = warn;
  note.hidden = !warn;
}

// Debounce za shranjevanje osnutka (UX poročilo: Error Log Napaka 1 – prepreči prekrivanje
// zaporednih zapisov v shrambo/zaledje pri hitrem klikanju Nazaj/Naprej "potrdi mere").
let _cpSaveTimer = null, _cpSaveLast = 0;
function cpDebouncedSave() {
  const now = Date.now();
  if (now - _cpSaveLast >= 150) { _cpSaveLast = now; saveCustomerDraft(); }
  if (_cpSaveTimer) clearTimeout(_cpSaveTimer);
  _cpSaveTimer = setTimeout(() => { _cpSaveTimer = null; _cpSaveLast = Date.now(); saveCustomerDraft(); }, 220);
}

async function compressSitePhotoFile(file) {
  if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) {
    toast('Nepodprta datoteka. Izberite fotografijo JPG, PNG ali WebP.');
    return '';
  }
  if (typeof FileReader === 'undefined') return '';
  const rawUrl = await new Promise((resolve) => {
    const rd = new FileReader();
    rd.onload = () => resolve(typeof rd.result === 'string' ? rd.result : '');
    rd.onerror = () => resolve('');
    rd.readAsDataURL(file);
  });
  if (!rawUrl || !rawUrl.startsWith('data:image/')) return '';
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return rawUrl.length <= 155000 ? rawUrl : '';
  }
  return new Promise((resolve) => {
    const im = new Image();
    const fallbackTimer = setTimeout(() => resolve(rawUrl.length <= 155000 ? rawUrl : ''), 1500);
    im.onload = () => {
      clearTimeout(fallbackTimer);
      try {
        const maxSide = 720;
        const w0 = im.naturalWidth || im.width || 640;
        const h0 = im.naturalHeight || im.height || 480;
        const scale = Math.min(1, maxSide / Math.max(w0, h0, 1));
        const cw = Math.max(1, Math.round(w0 * scale));
        const ch = Math.max(1, Math.round(h0 * scale));
        const cv = document.createElement('canvas');
        cv.width = cw;
        cv.height = ch;
        const ctx = cv.getContext && cv.getContext('2d');
        if (!ctx) {
          resolve(rawUrl.length <= 155000 ? rawUrl : '');
          return;
        }
        ctx.drawImage(im, 0, 0, cw, ch);
        // Prepis prek platna samodejno odstrani GPS/EXIF metapodatke fotografije stranke
        let out = cv.toDataURL('image/jpeg', 0.72);
        if (out.length > 155000) out = cv.toDataURL('image/jpeg', 0.52);
        resolve(out.startsWith('data:image/') && out.length <= 158000 ? out : '');
      } catch (e) {
        resolve(rawUrl.length <= 155000 ? rawUrl : '');
      }
    };
    im.onerror = () => {
      clearTimeout(fallbackTimer);
      resolve(rawUrl.length <= 155000 ? rawUrl : '');
    };
    im.src = rawUrl;
  });
}

function printCustomerSpecSheet() {
  if (typeof document === 'undefined') return;
  const cat = CP_CATEGORIES.find((c) => c.id === _cpState.category) || CP_CATEGORIES[0];
  const col = woodcoreColorById(_cpState.wpcColor);
  const pInfo = profileShortDesc(_cpState.profileId);
  const est = estimateCustomerPreview(_cpState);
  const isFence = isFenceCategory(_cpState.category);
  const inq = _cpState.submittedInquiry;
  const root = document.getElementById('print-root');
  if (root) {
    root.innerHTML = `
      <section style="font-family:system-ui,sans-serif;padding:24px;color:#0f172a;max-width:780px;margin:0 auto">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #9a3412;padding-bottom:12px;margin-bottom:16px">
          <div>
            <h1 style="margin:0;font-size:20px">Roksal WoodCore® · Tehnični list izrisa stranke</h1>
            <div style="font-size:12.5px;color:#475569;margin-top:4px">Savska Loka 21, 4000 Kranj · terase 064 123 020 · ograje 064 123 030 · fasade 064 120 969 · info@roksal.com</div>
          </div>
          <div style="text-align:right;font-size:12.5px">
            ${inq?.id ? `<div><b>Št. povpraševanja:</b> ${esc(inq.id)}</div>` : ''}
            <div><b>Datum:</b> ${new Date().toISOString().slice(0, 10)}</div>
          </div>
        </div>
        <div style="margin-bottom:14px">${buildLiveWoodCoreSVG(_cpState)}</div>
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px">
          <tbody>
            <tr><td style="padding:6px;border-bottom:1px solid #cbd5e1"><b>Program:</b></td><td style="padding:6px;border-bottom:1px solid #cbd5e1">${esc(cat.label)}${isFence ? ` · ${esc(_cpState.shape || 'I')}-oblika` : ''}</td></tr>
            <tr><td style="padding:6px;border-bottom:1px solid #cbd5e1"><b>Mere:</b></td><td style="padding:6px;border-bottom:1px solid #cbd5e1">${Math.round(_cpState.lengthMm)} mm${isFence && (_cpState.shape === 'L' || _cpState.shape === 'U') ? ` + ${+_cpState.sideBMm >= 300 ? Math.round(_cpState.sideBMm) + ' mm' : 'manjka stranica B'}` : ''}${isFence && _cpState.shape === 'U' ? ` + ${+_cpState.sideCMm >= 300 ? Math.round(_cpState.sideCMm) + ' mm' : 'manjka stranica C'}` : ''} × ${Math.round(_cpState.widthOrHeightMm)} mm${isFence && _cpState.hasGate ? ` · prehodna vrata ${Math.round(_cpState.gateWidthMm || 1000)} mm` : ''}</td></tr>
            <tr><td style="padding:6px;border-bottom:1px solid #cbd5e1"><b>Izbrani profil in odtenek:</b></td><td style="padding:6px;border-bottom:1px solid #cbd5e1">${esc(pInfo.badge)} (${esc(pInfo.sub)}) · <b>${esc(col.name)}</b></td></tr>
            <tr><td style="padding:6px;border-bottom:1px solid #cbd5e1"><b>Informativni obseg:</b></td><td style="padding:6px;border-bottom:1px solid #cbd5e1">${est.areaM2} m² · ~${est.boards} kosov desk · ${esc(est.specLabel)}</td></tr>
          </tbody>
        </table>
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:12px;font-size:12.5px">
          <b>Garancijske zahteve za pripravo podlage (15-letna garancija WoodCore®):</b>
          <ul style="margin:6px 0 0 18px;padding:0">
            <li>Terase: obvezen vzdolžni ali prečni padec podlage 1–2 % za odvodnjavanje in zračni sloj pod podkonstrukcijo.</li>
            <li>Ograje ROMB / KUBO: vključena notranja aluminijasta ojačitev; pri razponu nad 1500 mm vmesna kovinska ojačitev.</li>
            <li>Ta list je tehnični povzetek izrisa brez cen — uradno ponudbo z optimizacijo palic pripravi Pisarna Roksal Kranj.</li>
          </ul>
        </div>
      </section>`;
  }
  try { window.print?.(); } catch (e) { /* jsdom */ }
  toast('Tehnični list izrisa je pripravljen za tiskanje ali shranjevanje v PDF.');
}

function saveCustomerDraft() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (el('cp-name')) _cpState.draftName = el('cp-name').value || _cpState.draftName;
    if (el('cp-phone')) _cpState.draftPhone = el('cp-phone').value || _cpState.draftPhone;
    if (el('cp-email')) _cpState.draftEmail = el('cp-email').value || _cpState.draftEmail;
    if (el('cp-loc')) _cpState.draftLoc = el('cp-loc').value || _cpState.draftLoc;
    if (el('cp-sample-addr')) _cpState.draftSampleAddr = el('cp-sample-addr').value || _cpState.draftSampleAddr;
    if (el('cp-note')) _cpState.draftNote = el('cp-note').value || _cpState.draftNote;
    // zajemi mere iz DOM, če so na zaslonu (wizard korak 3)
    const _len = el('cp-len'); if (_len && _len.value !== '') { const n = Number(_len.value); if (Number.isFinite(n)) _cpState.lengthMm = Math.round(n); }
    const _d2 = el('cp-dim2'); if (_d2 && _d2.value !== '') { const n = Number(_d2.value); if (Number.isFinite(n)) _cpState.widthOrHeightMm = Math.round(n); }
    const _sb = el('cp-side-b'); if (_sb && _sb.value !== '' && !_sb.hidden) { const n = Number(_sb.value); if (Number.isFinite(n)) _cpState.sideBMm = Math.round(n); }
    const _sc = el('cp-side-c'); if (_sc && _sc.value !== '' && !_sc.hidden) { const n = Number(_sc.value); if (Number.isFinite(n)) _cpState.sideCMm = Math.round(n); }
    const _len2 = el('cp-second-len'); if (_len2 && _len2.value !== '') { const n = Number(_len2.value); if (Number.isFinite(n)) _cpState.secondLengthMm = Math.round(n); }
    const _d22 = el('cp-second-dim2'); if (_d22 && _d22.value !== '') { const n = Number(_d22.value); if (Number.isFinite(n)) _cpState.secondWidthOrHeightMm = Math.round(n); }
    const _sb2 = el('cp-second-side-b'); if (_sb2 && _sb2.value !== '' && !_sb2.hidden) { const n = Number(_sb2.value); if (Number.isFinite(n)) _cpState.secondSideBMm = Math.round(n); }
    const _sc2 = el('cp-second-side-c'); if (_sc2 && _sc2.value !== '' && !_sc2.hidden) { const n = Number(_sc2.value); if (Number.isFinite(n)) _cpState.secondSideCMm = Math.round(n); }
    // Zavihka ne shranjujemo: kateri zavihek je odprt, določa URL ob vstopu.
    // Pogleda (2D/3D) ne shranjujemo: na namizju je privzeto 3D, na telefonu 2D.
    const slimDraft = { ..._cpState, sitePhotoDataUrl: '', tab: '', _undo: [], _redo: [] };
    delete slimDraft.previewMode;
    sessionStorage.setItem(CP_DRAFT_KEY, JSON.stringify(slimDraft));
    // A1: trajnejši lokalni osnutek za "Nadaljuj zadnji izris" (brez fotografije)
    try { localStorage.setItem(CP_DRAFT_LS_KEY, JSON.stringify({ ...cpDraftSnapshot(), draftName:_cpState.draftName, draftPhone:_cpState.draftPhone, draftEmail:_cpState.draftEmail, draftLoc:_cpState.draftLoc, draftSampleAddr:_cpState.draftSampleAddr, draftNote:_cpState.draftNote })); } catch(e) {}
  } catch (e) { /* tiho */ }
}

function restoreCustomerDraft() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(CP_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') { delete parsed.previewMode; Object.assign(_cpState, parsed, { _undo: [], _redo: [] }); return; }
      }
    }
    // A1: če ni session osnutka, predlagaj lokalni (uporabnik ga lahko naloži prek gumba; tukaj samo zaznamujemo)
  } catch (e) { /* tiho */ }
}

function cpResumeDraftAvailable() {
  const d = cpLoadDraft();
  if (!cpHasMeaningfulDraft(d)) return null;
  // ne ponujaj, če je že isti/aktiven osnutek v seji
  try {
    const ss = sessionStorage.getItem(CP_DRAFT_KEY);
    if (ss) return null;
  } catch(e) {}
  return d;
}

export function applySharedCustomerConfig(rawConfig = null) {
  if (rawConfig == null && typeof location === 'undefined') return false;
  try {
    const sp = new URLSearchParams((rawConfig == null && typeof location !== 'undefined') ? (location.search || '') : '');
    const raw = rawConfig == null ? sp.get('cfg') : String(rawConfig);
    if (raw && raw.length <= 2000) {
      const cfg = JSON.parse(raw);
      const category = findCategoryByIdOrSlug(cfg.c);
      if (!category) return false;
      const profileId = category.profiles.includes(cfg.p) ? cfg.p : category.profiles[0];
      const colorAvailable = WOODCORE_COLORS.some((item) => item.id === cfg.k && (!item.fenceOnly || profileId === 'wc-polna-100'));
      _cpState.category = category.id;
      _cpState.profileId = profileId;
      _cpState.wpcColor = colorAvailable ? cfg.k : 'amazon-wood';
      if (category.id === 'deck' && ['gosto-rebrasto', 'siroko-rebrasto', 'gladko'].includes(cfg.u)) _cpState.surface = cfg.u;
      if (['I', 'L', 'U'].includes(cfg.s)) _cpState.shape = cfg.s;
      const bounded = (value, min, max) => Number.isFinite(+value) ? Math.max(min, Math.min(max, Math.round(+value))) : '';
      _cpState.lengthMm = bounded(cfg.l, 300, 100000);
      _cpState.widthOrHeightMm = bounded(cfg.w, 300, 50000);
      _cpState.sideBMm = bounded(cfg.b, 300, 100000);
      _cpState.sideCMm = bounded(cfg.d, 300, 100000);
      _cpState.hasGate = !!cfg.g;
      _cpState.gateWidthMm = bounded(cfg.q, 600, 4000) || 1000;
      _cpState.existingPosts = !!cfg.e;
      _cpState.wantMontage = cfg.m !== false;
      _cpState.mountType = (cfg.mount && ['concrete','plate','existing'].includes(cfg.mount)) ? cfg.mount : 'concrete';
      _cpState.postType = (cfg.post && ['alu-antracit','alu-blank'].includes(cfg.post)) ? cfg.post : 'alu-antracit';
      _cpState.terrain = (cfg.terrain && ['flat','slope','steps'].includes(cfg.terrain)) ? cfg.terrain : 'flat';
      _cpState.terrainDeltaMm = cfg.td != null ? (bounded(cfg.td, 0, 5000) || 0) : 0;
      _cpState.terrainDeltaBMm = cfg.tdb != null ? (bounded(cfg.tdb, 0, 5000) || 0) : 0;
      _cpState.terrainDeltaCMm = cfg.tdc != null ? (bounded(cfg.tdc, 0, 5000) || 0) : 0;
      _cpState.segHeightMm = cfg.shA != null ? (bounded(cfg.shA, 0, 4000) || 0) : 0;
      _cpState.segHeightBMm = cfg.shB != null ? (bounded(cfg.shB, 0, 4000) || 0) : 0;
      _cpState.segHeightCMm = cfg.shC != null ? (bounded(cfg.shC, 0, 4000) || 0) : 0;
      _cpState.segBayCountA = cfg.bcA != null ? (bounded(cfg.bcA, 0, 60) || 0) : 0;
      _cpState.segBayCountB = cfg.bcB != null ? (bounded(cfg.bcB, 0, 60) || 0) : 0;
      _cpState.segBayCountC = cfg.bcC != null ? (bounded(cfg.bcC, 0, 60) || 0) : 0;
      _cpState.segBayWidthsA = Array.isArray(cfg.bwA) && cfg.bwA.length ? cfg.bwA.map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0).slice(0,60) : null;
      _cpState.segBayWidthsB = Array.isArray(cfg.bwB) && cfg.bwB.length ? cfg.bwB.map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0).slice(0,60) : null;
      _cpState.segBayWidthsC = Array.isArray(cfg.bwC) && cfg.bwC.length ? cfg.bwC.map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0).slice(0,60) : null;
      _cpState.gateBayIndex = (cfg.gb != null && Number.isFinite(+cfg.gb)) ? Math.round(+cfg.gb) : -1;
      _cpState.gateSegment = (cfg.gs != null && Number.isFinite(+cfg.gs)) ? Math.max(0, Math.min(2, Math.round(+cfg.gs))) : 0;
      _cpState.gateType = (cfg.gt === 'drive' || cfg.gt === 'walk') ? cfg.gt : 'walk';
      _cpState.gateHinge = (cfg.gh === 'left' || cfg.gh === 'right') ? cfg.gh : 'left';
      _cpState.postSpacingMm = (cfg.ps != null && Number.isFinite(+cfg.ps)) ? Math.max(1200, Math.min(2400, Math.round(+cfg.ps))) : 1800;
      _cpState.tab = 'config';
      _cpState.wizardStep = 3;
      return true;
    }
    // C3: preprosti query parametri (cat,l,w,barva,oblikа,vrata)
    const l = +sp.get('l'); const w = +sp.get('w');
    const barva = sp.get('barva') || sp.get('color') || '';
    let changed = false;
    const catParam = sp.get('cat') || sp.get('category') || '';
    if (catParam) {
      const matched = findCategoryByIdOrSlug(catParam);
      if (matched) {
        _cpState.category = matched.id;
        if (!_cpState.profileId || !matched.profiles.includes(_cpState.profileId)) _cpState.profileId = matched.profiles[0];
        changed = true;
      }
    }
    if (Number.isFinite(l) && l >= 300 && l <= 100000) { _cpState.lengthMm = Math.round(l); changed = true; }
    if (Number.isFinite(w) && w >= 300 && w <= 100000) { _cpState.widthOrHeightMm = Math.round(w); changed = true; }
    if (barva && WOODCORE_COLORS.some((c) => c.id === barva)) { _cpState.wpcColor = barva; changed = true; }
    if (sp.get('oblika') && ['I','L','U'].includes(sp.get('oblika').toUpperCase())) { _cpState.shape = sp.get('oblika').toUpperCase(); changed = true; }
    const vrata = sp.get('vrata');
    const vrataNum = Number(vrata);
    if (vrata === '1') { _cpState.hasGate = true; changed = true; }
    else if (vrata && Number.isFinite(vrataNum) && vrataNum >= 600) { _cpState.hasGate = true; _cpState.gateWidthMm = Math.round(Math.min(4000, vrataNum)); changed = true; }
    if (changed) { _cpState.tab = 'config'; _cpState.wizardStep = 3; return true; }
    return false;
  } catch { return false; }
}

export function buildCustomerConfigLink() {
  const category = CP_CATEGORIES.find((item) => item.id === _cpState.category) || CP_CATEGORIES[0];
  const value = (id, fallback) => el(id)?.value ?? fallback;
  const checked = (id, fallback) => el(id) ? !!el(id).checked : !!fallback;
  const cfg = {
    c: category.id,
    p: value('cp-profile', _cpState.profileId),
    k: _cpState.wpcColor,
    u: _cpState.surface,
    s: _cpState.shape,
    l: value('cp-len', _cpState.lengthMm),
    w: value('cp-dim2', _cpState.widthOrHeightMm),
    b: value('cp-side-b', _cpState.sideBMm),
    d: value('cp-side-c', _cpState.sideCMm),
    g: checked('cp-has-gate', _cpState.hasGate),
    q: value('cp-gate-width', _cpState.gateWidthMm),
    e: checked('cp-existing-posts', _cpState.existingPosts),
    m: checked('cp-want-montage', _cpState.wantMontage),
    mount: _cpState.mountType || 'concrete',
    post: _cpState.postType || 'alu-antracit',
    terrain: _cpState.terrain || 'flat',
    td: _cpState.terrainDeltaMm || 0,
    tdb: _cpState.terrainDeltaBMm || 0,
    tdc: _cpState.terrainDeltaCMm || 0,
    shA: _cpState.segHeightMm || 0,
    shB: _cpState.segHeightBMm || 0,
    shC: _cpState.segHeightCMm || 0,
    bcA: _cpState.segBayCountA || 0,
    bcB: _cpState.segBayCountB || 0,
    bcC: _cpState.segBayCountC || 0,
    bwA: Array.isArray(_cpState.segBayWidthsA) && _cpState.segBayWidthsA.length ? _cpState.segBayWidthsA : null,
    bwB: Array.isArray(_cpState.segBayWidthsB) && _cpState.segBayWidthsB.length ? _cpState.segBayWidthsB : null,
    bwC: Array.isArray(_cpState.segBayWidthsC) && _cpState.segBayWidthsC.length ? _cpState.segBayWidthsC : null,
    gb: Number.isFinite(+_cpState.gateBayIndex) ? +_cpState.gateBayIndex : -1,
    gs: Math.max(0, Math.min(2, Math.round(+_cpState.gateSegment || 0))),
    gt: (_cpState.gateType === 'drive' ? 'drive' : 'walk'),
    gh: (_cpState.gateHinge === 'right' ? 'right' : 'left'),
    ps: Math.max(1200, Math.min(2400, Math.round(+_cpState.postSpacingMm || 1800))),
  };
  const query = new URLSearchParams({ cfg: JSON.stringify(cfg) });
  const origin = typeof location !== 'undefined' ? location.origin : '';
  return `${origin}/izris/${category.slug}?${query.toString()}`;
}

function getSavedCustomerDesigns() {
  try {
    const saved = JSON.parse(localStorage.getItem(CP_DESIGNS_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((item) => item && typeof item.id === 'string' && typeof item.url === 'string').slice(0, 20) : [];
  } catch { return []; }
}

function saveCurrentCustomerDesign() {
  const url = buildCustomerConfigLink();
  const category = CP_CATEGORIES.find((item) => item.id === _cpState.category) || CP_CATEGORIES[0];
  const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const saved = [{ id, name: `${category.label} · ${new Date().toLocaleDateString('sl-SI')}`, url, savedAt: new Date().toISOString() }, ...getSavedCustomerDesigns()].slice(0, 20);
  try {
    localStorage.setItem(CP_DESIGNS_KEY, JSON.stringify(saved));
    cpSaveDraft();
    toast('✓ Zasnova je shranjena v tem brskalniku. Za drugo napravo uporabite »Deli konfiguracijo«.');
    return true;
  } catch {
    toast('Zasnovo ni bilo mogoče shraniti v brskalnik. Uporabite »Deli konfiguracijo«.');
    return false;
  }
}

function removeSavedCustomerDesign(id) {
  const saved = getSavedCustomerDesigns().filter((item) => item.id !== id);
  try { localStorage.setItem(CP_DESIGNS_KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ }
}

async function copySavedCustomerDesignLink(id) {
  const design = getSavedCustomerDesigns().find((item) => item.id === id);
  if (!design) { toast('Shranjene zasnove ni več na voljo.'); return; }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(design.url);
      toast('Povezava do shranjene zasnove je kopirana.');
    } else if (typeof window !== 'undefined' && window.prompt) window.prompt('Kopirajte povezavo:', design.url);
    else toast('Kopiranje ni na voljo v tem brskalniku.');
  } catch {
    if (typeof window !== 'undefined' && window.prompt) window.prompt('Kopirajte povezavo:', design.url);
    else toast('Povezave ni bilo mogoče kopirati.');
  }
}

async function copyCustomerConfigLink() {
  const url = buildCustomerConfigLink();
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      toast('✓ Povezava konfiguracije je kopirana (brez osebnih podatkov). Prejemnik bo videl isti izris in mere.');
    } else if (typeof window !== 'undefined' && window.prompt) {
      window.prompt('Kopirajte povezavo do konfiguracije:', url);
    } else toast(url);
  } catch {
    if (typeof window !== 'undefined' && window.prompt) window.prompt('Kopirajte povezavo do konfiguracije:', url);
    else toast('Povezave ni bilo mogoče kopirati.');
  }
}

async function fetchMyCustomerItems() {
  const gIdent = getVerifiedGoogleIdentity();
  if (!gIdent?.email) return { inquiries: [], quotes: [] };
  const emailLower = gIdent.email.toLowerCase();
  let srvInq = [];
  let srvQuotes = [];
  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'customer.my_items' }),
    });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j.inquiries)) srvInq = j.inquiries;
      if (Array.isArray(j.quotes)) srvQuotes = j.quotes;
    }
  } catch (e) { /* lokalni predpomnilnik */ }
  const locInq = readLsList(INQ_LS_KEY).filter((x) => String(x?.verifiedEmail || x?.email || '').toLowerCase() === emailLower);
  const inqMap = new Map();
  for (const x of [...locInq, ...srvInq]) if (x && x.id) inqMap.set(x.id, x);
  _myItemsCache = { loaded: true, inquiries: [...inqMap.values()], quotes: srvQuotes };
  return _myItemsCache;
}

let _openSharedQuoteCb = null;
export function setCustomerQuoteOpener(fn) { _openSharedQuoteCb = fn; }

let _staffAuthBackdrop = false;

// Na /osebje, /pisarna, /monter in /portal se pod prijavnim oknom ne izrisuje
// celotna domača stran (.cp-lp), ampak namensko ozadje za zaposlene.
export function openStaffAuthBackdrop() {
  _staffAuthBackdrop = true;
  openCustomerPortalUI();
  syncRoleBodyClasses();
}

export function enterCustomerPortal(quoteCode = '', { name = '', email = '', sub = '', provider = '', category = '', color = '', wantSample = false, tab = '' } = {}) {
  restoreCustomerDraft();
  _staffAuthBackdrop = false;
  applySharedCustomerConfig();
  const prev = getPortalSession();
  const resolvedEmail = email || (prev?.portal === 'stranka' ? prev.email : '') || '';
  const resolvedName = name || (prev?.portal === 'stranka' ? prev.name : '') || 'Stranka';
  const resolvedProvider = provider || (prev?.portal === 'stranka' ? prev.provider : '') || '';
  const resolvedSub = sub || (prev?.portal === 'stranka' ? prev.sub : '') || '';
  savePortalSession({
    portal: 'stranka',
    role: 'stranka',
    name: resolvedName,
    email: resolvedEmail,
    sub: resolvedSub,
    provider: resolvedProvider,
    exp: Date.now() + 30 * 24 * 3600 * 1000,
  });
  if (resolvedEmail) {
    if (!_cpState.draftName) _cpState.draftName = resolvedName !== 'Stranka' ? resolvedName : '';
    if (!_cpState.draftEmail) _cpState.draftEmail = resolvedEmail;
  }
  if (tab) {
    _cpState.tab = tab;
  }
  if (category) {
    const matched = findCategoryByIdOrSlug(category);
    if (matched) {
      _cpState.tab = 'config';
      if (_cpState.category !== matched.id) {
        cpSwitchCategory(matched, { keepColor: color || '', wantSample: wantSample ? true : null });
      }
    }
  }
  // reset submit step ob novem vstopu v konfigurator (ne puščaj zaklenjenega "potrdi")
  if (_cpState.tab === 'config') { _cpState.submitStep = 1; }
  // Ne vpisuj privzetih mer samodejno: količine in površina se prikažejo šele po vnosu mer.
  if (color && WOODCORE_COLORS.some((c) => c.id === color)) {
    _cpState.wpcColor = color;
  }
  if (wantSample) {
    _cpState.wantSample = true;
  }
  if (quoteCode) {
    _cpState.tab = 'quote';
    _cpState.quoteCode = quoteCode;
  } else if (!_cpState.tab) {
    _cpState.tab = 'home';
  }
  openCustomerPortalUI();
  syncRoleBodyClasses();
  if (resolvedEmail) {
    fetchMyCustomerItems().then(() => { if (_cpState.tab === 'my') renderCustomerPortal(); });
  }
  if (quoteCode) {
    openQuoteByCodeOrToken(quoteCode);
  }
}

function openCustomerPortalUI() {
  const host = el('customer-portal');
  if (!host) return;
  host.hidden = false;
  document.body.classList.add('cp-open');
  document.getElementById('studio-sr-h1')?.remove();
  document.querySelector('.topbar')?.setAttribute('inert', '');
  document.querySelector('.nav-host')?.setAttribute('inert', '');
  document.querySelector('.flow-host')?.setAttribute('inert', '');
  document.querySelector('#main-content')?.setAttribute('inert', '');
  renderCustomerPortal();
}

export function closeCustomerPortalUI() {
  _staffAuthBackdrop = false;
  const host = el('customer-portal');
  if (host) {
    host.hidden = true;
    host.innerHTML = '';
  }
  document.body.classList.remove('cp-open');
  document.getElementById('cp-ai-fab')?.remove();
  document.getElementById('cp-ai-panel')?.remove();
  const mainEl = document.getElementById('main-content');
  if (mainEl && !document.getElementById('studio-sr-h1')) {
    const h1 = document.createElement('h1');
    h1.id = 'studio-sr-h1';
    h1.className = 'sr-only';
    h1.textContent = 'Roksal WPC Studio – projektiranje WPC konstrukcij';
    mainEl.prepend(h1);
  }
  if (el('customer-view')?.hidden !== false) {
    document.querySelector('.topbar')?.removeAttribute('inert');
    document.querySelector('#main-content')?.removeAttribute('inert');
  }
  if (typeof location !== 'undefined' && typeof history !== 'undefined' && history.replaceState) {
    if (['/portal', '/osebje', '/izris', '/ponudba', '/projekti', '/salon'].some((p) => location.pathname === p || location.pathname.startsWith(p + '/'))) {
      try { history.replaceState(null, '', '/' + (location.hash || '')); } catch (e) { /* tiho */ }
    }
  }
}

function buildProfileThumbSVG(pid, col) {
  const h = col?.hex || '#6d4c34';
  const g = col?.grain || '#4a3221';
  if (pid.includes('rustic')) {
    return `<svg viewBox="0 0 76 30" width="68" height="26" aria-hidden="true">
      <rect x="3" y="6" width="70" height="18" rx="3" fill="${h}" stroke="${g}" stroke-width="1.2"/>
      <path d="M8 11q14-3 28 0t32 0M8 16q16 3 30 0t30 0M11 20q15-2 29 0t26 0" fill="none" stroke="${g}" stroke-width="1" opacity="0.85"/>
      <rect x="10" y="11" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.55"/>
      <rect x="25" y="11" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.55"/>
      <rect x="42" y="11" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.55"/>
      <rect x="57" y="11" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.55"/>
    </svg>`;
  }
  if (pid.includes('romb')) {
    return `<svg viewBox="0 0 76 30" width="68" height="26" aria-hidden="true">
      <polygon points="12,6 70,6 64,24 6,24" fill="${h}" stroke="${g}" stroke-width="1.2"/>
      <rect x="23" y="10" width="30" height="10" rx="1.5" fill="#94a3b8" stroke="#475569" stroke-width="1"/>
      <rect x="26" y="12" width="24" height="6" rx="1" fill="#0f172a" opacity="0.65"/>
    </svg>`;
  }
  if (pid.includes('kubo')) {
    return `<svg viewBox="0 0 76 30" width="68" height="26" aria-hidden="true">
      <rect x="10" y="4" width="56" height="22" rx="2.5" fill="${h}" stroke="${g}" stroke-width="1.2"/>
      <rect x="20" y="8" width="36" height="14" rx="1.5" fill="#94a3b8" stroke="#475569" stroke-width="1"/>
      <rect x="23" y="10.5" width="30" height="9" rx="1" fill="#0f172a" opacity="0.7"/>
    </svg>`;
  }
  if (pid.includes('polna')) {
    return `<svg viewBox="0 0 76 30" width="68" height="26" aria-hidden="true">
      <rect x="6" y="7" width="64" height="16" rx="2.5" fill="${h}" stroke="${g}" stroke-width="1.3"/>
      <path d="M12 12h52M12 15.5h52M12 19h52" stroke="${g}" stroke-width="0.9" opacity="0.65"/>
    </svg>`;
  }
  // KLASIK (votli komorni profil z drobnim utorom)
  return `<svg viewBox="0 0 76 30" width="68" height="26" aria-hidden="true">
    <path d="M4 8h6v-2h5v2h5v-2h5v2h5v-2h5v2h5v-2h5v2h5v-2h5v2h5v-2h5v2h6v16H4z" fill="${h}" stroke="${g}" stroke-width="1.1"/>
    <rect x="10" y="12" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.6"/>
    <rect x="25" y="12" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.6"/>
    <rect x="42" y="12" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.6"/>
    <rect x="57" y="12" width="9" height="8" rx="1.2" fill="#0f172a" opacity="0.6"/>
  </svg>`;
}

function profileShortDesc(pid) {
  if (pid.includes('rustic')) return { badge: 'RUSTIC 150×25', sub: '3D lesni relief · protizdrsna' };
  if (pid.includes('romb')) return { badge: 'ROMB 67×26', sub: 'Poševni romb + skrita ALU ojačitev' };
  if (pid.includes('kubo')) return { badge: 'KUBO 80×42', sub: '3D fasadna letev + ALU jedro' };
  if (pid.includes('polna-128')) return { badge: 'POLNA 128×16', sub: 'Masivni polni prerez brez komor' };
  if (pid.includes('polna')) return { badge: 'POLNA 100×12', sub: 'Masivna polna deska · obojestranska' };
  return { badge: 'KLASIK 150×25', sub: 'Komorni profil · droben / širok utor' };
}

function profileThumbPhoto(pid, colorId) {
  // Real product photos (docs/photos/odtenki) — used instead of SVG illustrations for a realistic feel.
  // Falls back to SVG thumb when no photo is mapped.
  const rusticColors = new Set(['rustic-oak', 'rustic-walnut']);
  const klasikColors = new Set(['amazon-wood', 'ash-wood', 'burma-teak', 'golden-teak', 'oak-wood']);
  if (pid.includes('rustic')) {
    const c = rusticColors.has(colorId) ? colorId : 'rustic-oak';
    return `/docs/photos/odtenki/${c}.webp`;
  }
  if (pid.includes('klasik')) {
    const c = klasikColors.has(colorId) ? colorId : 'oak-wood';
    return `/docs/photos/odtenki/${c}.webp`;
  }
  return null;
}

function isFenceCategory(catId) {
  return catId === 'fence-horiz' || catId === 'fence-vert' || catId === 'carport' || catId === 'partition';
}

function cpSupports3D(catId) {
  return catId === 'deck' || catId === 'facade' || catId === 'soffit' || isFenceCategory(catId);
}

function cpDefaultPreviewMode(catId) {
  try {
    if (typeof window !== 'undefined' && window.innerWidth >= 1024 && cpSupports3D(catId)) return '3d';
  } catch (e) { /* tiho */ }
  return '2d';
}

// ---- Telefon po vrsti izdelka ----
// Vir: roksal.com/o-nas (preverjeno 2026-12-13) navaja TRI številke:
//   064 123 020 – terase, 064 123 030 – ograje, 064 120 969 – fasade.
// Prej je koda fasade vodila na 030 ("ograje in fasade"), kar je bilo napačno:
// stranka s fasado je klicala svetovalca za ograje. Fasada ima svojo številko.
const CP_PHONE_DECK = { number: '064 123 020', tel: '+38664123020', contact: 'Aljaž', scope: 'terase' };
const CP_PHONE_FENCE = { number: '064 123 030', tel: '+38664123030', contact: 'Irena', scope: 'ograje' };
const CP_PHONE_FACADE = { number: '064 120 969', tel: '+38664120969', contact: 'Roksal', scope: 'fasade' };

function cpPhoneForCategory(catId) {
  if (catId === 'facade') return CP_PHONE_FACADE;
  if (catId === 'stairs') return CP_PHONE_FENCE;
  const deckLike = catId === 'deck' || catId === 'soffit' || !catId;
  return deckLike ? CP_PHONE_DECK : CP_PHONE_FENCE;
}

// Glava vedno nosi ENO stevilko – tisto, ki ustreza trenutni konstrukciji.
// Obe stevilki z oznakama sta v CTA-ju na domaci strani, v nogi in v mobilnem sticky gumbu;
// v glavi bi dve stevilki podrli poravnavo z zavihki na ozjih zaslonih.
function cpPhoneHeaderHTML() {
  const catForPhone = (_cpState.tab === 'stairs') ? 'stairs' : _cpState.category;
  const p = cpPhoneForCategory(catForPhone);
  const label = p.scope === 'terase' ? 'terase' : (catForPhone === 'stairs' ? 'ograje, fasade in stopnice' : 'ograje in fasade');
  return `<a href="tel:${p.tel}" class="cp-top-phone" id="cp-top-phone" aria-label="Pokličite svetovanje Roksal za ${label} ${p.number} (${p.contact})">📞 ${p.number}</a>`;
}

function totalFenceLengthMm(st) {
  const a = Math.max(500, +st.lengthMm || 5000);
  if (!isFenceCategory(st.category)) return a;
  const shape = String(st.shape || 'I').toUpperCase();
  const b = shape === 'L' || shape === 'U' ? Math.max(500, +st.sideBMm || 3600) : 0;
  const c = shape === 'U' ? Math.max(500, +st.sideCMm || a) : 0;
  return a + b + c;
}

function fenceSegmentsInfo(st) {
  const isFence = isFenceCategory(st.category);
  const shape = isFence ? String(st.shape || 'I').toUpperCase() : 'I';
  const a = Math.max(500, +st.lengthMm || 5000);
  const b = (shape === 'L' || shape === 'U') ? Math.max(500, +st.sideBMm || 3600) : 0;
  const c = shape === 'U' ? Math.max(500, +st.sideCMm || a) : 0;
  const segs = [{ idx:0, name:'A', len:a }];
  if (shape === 'L' || shape === 'U') segs.push({ idx:1, name:'B', len:b });
  if (shape === 'U') segs.push({ idx:2, name:'C', len:c });
  const spacing = Math.max(1200, Math.min(2400, +st.postSpacingMm || 1800));
  const segHeights = [Math.max(0,+st.segHeightMm||0), Math.max(0,+st.segHeightBMm||0), Math.max(0,+st.segHeightCMm||0)];
  const segBayCounts = [Math.max(0,Math.round(+st.segBayCountA||0)), Math.max(0,Math.round(+st.segBayCountB||0)), Math.max(0,Math.round(+st.segBayCountC||0))];
  const segBayWidthsArr = [st.segBayWidthsA, st.segBayWidthsB, st.segBayWidthsC];
  // gate resolution (per-segment) — needed before width distribution so usable length is correct
  const gateSeg = (isFence && st.hasGate && Number.isFinite(+st.gateSegment)) ? Math.max(0, Math.min(segs.length - 1, Math.round(+st.gateSegment))) : 0;
  const gateWRaw = Math.max(600, Math.round(+st.gateWidthMm || 1000));
  let globalBay = 0;
  for (const seg of segs) {
    const gateActiveOnSeg = isFence && !!st.hasGate && seg.idx === gateSeg && seg.len >= gateWRaw + 200;
    const gateW = gateActiveOnSeg ? Math.max(600, Math.min(seg.len - 200, gateWRaw)) : 0;
    const usable = Math.max(1, seg.len - gateW);
    seg.gateWidthMmOnSeg = gateW;
    seg.usableLen = usable;
    const forced = segBayCounts[seg.idx] || 0;
    const custom = Array.isArray(segBayWidthsArr[seg.idx]) ? segBayWidthsArr[seg.idx].map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0) : null;
    if (custom && custom.length >= 1) {
      seg.bays = Math.max(1, Math.min(60, custom.length));
      const slice = custom.slice(0, seg.bays).map(w => Math.max(100, w));
      const fixed = slice.slice(0, -1).reduce((a,b)=>a+b,0);
      const last = usable - fixed;
      if (last >= 100 || slice.length === 1) {
        seg.bayWidths = slice.length === 1 ? [usable] : [...slice.slice(0,-1), last];
      } else {
        const sum = slice.reduce((a,b)=>a+b,0) || 1;
        seg.bayWidths = slice.map(w => Math.round((w / sum) * usable));
        seg.bayWidths[seg.bayWidths.length-1] += (usable - seg.bayWidths.reduce((a,b)=>a+b,0));
      }
      seg.bayW = Math.round(usable / seg.bays);
      seg.customWidths = true;
    } else {
      seg.bays = forced >= 1 ? Math.max(1, Math.min(60, forced)) : Math.max(1, Math.ceil(usable / spacing));
      seg.bayW = Math.round(usable / seg.bays);
      seg.bayWidths = Array.from({ length: seg.bays }, () => seg.bayW);
      const sum2 = seg.bayWidths.reduce((a,b)=>a+b,0);
      seg.bayWidths[seg.bayWidths.length-1] += (usable - sum2);
      seg.customWidths = false;
    }
    seg.bayStart = globalBay;
    seg.heightMm = segHeights[seg.idx] >= 400 ? Math.round(segHeights[seg.idx]) : 0;
    seg.bayCountOverride = forced >= 1 ? seg.bays : 0;
    globalBay += seg.bays;
  }
  const totalBays = Math.max(1, globalBay);
  let gateBayInSeg = -1;
  if (isFence && st.hasGate) {
    if (Number.isFinite(+st.gateBayIndex) && +st.gateBayIndex >= 0) {
      gateBayInSeg = Math.max(0, Math.min(segs[gateSeg].bays - 1, Math.round(+st.gateBayIndex)));
    } else {
      gateBayInSeg = Math.floor(segs[gateSeg].bays / 2);
    }
  }
  const gateGlobalBay = gateBayInSeg >= 0 ? segs[gateSeg].bayStart + gateBayInSeg : -1;
  return { shape, segs, spacing, totalBays, totalL: segs.reduce((s,x)=>s+x.len,0), gateSeg, gateBayInSeg, gateGlobalBay };
}

function buildLiveWoodCoreSVG(st) {
  const col = woodcoreColorById(st.wpcColor);
  const L = Math.max(500, +st.lengthMm || 5000);
  const W = Math.max(400, +st.widthOrHeightMm || 3000);
  const texSrc = col.tex || col.photo || '';
  const grainDefs = `<defs>
    <linearGradient id="cpWoodGrad" x1="0" y1="0" x2="1" y2="0.15">
      <stop offset="0%" stop-color="${col.hex}"/>
      <stop offset="52%" stop-color="${col.grain}"/>
      <stop offset="100%" stop-color="${col.hex}"/>
    </linearGradient>
    <pattern id="cpTexPat" patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1">
      <image href="${texSrc}" xlink:href="${texSrc}" width="1" height="1" preserveAspectRatio="none"/>
    </pattern>
    <linearGradient id="cpSlatShade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.18"/>
      <stop offset="30%" stop-color="#ffffff" stop-opacity="0.02"/>
      <stop offset="70%" stop-color="#000000" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.36"/>
    </linearGradient>
  </defs>`;
  if (st.category === 'deck' || st.category === 'soffit') {
    const rows = 11;
    let clips = '';
    let rects = '';
    // Fotografska tekstura odtenka: vsaka deska pokaže drug izsek, da se zrno ne ponavlja
    const windows = [0, 74, 22, 96, 44, 12, 88, 34, 60, 8, 78];
    for (let i = 0; i < rows; i++) {
      const y = 26 + i * 16;
      const jointX = ((i % 2 === 0 ? 0.64 : 0.36) * 340 + 30).toFixed(1);
      const split = L > 4000;
      clips += `<clipPath id="cpRow${i}"><rect x="30" y="${y}" width="340" height="13" rx="1.4"/></clipPath>`;
      rects += `<image href="${texSrc}" xlink:href="${texSrc}" x="${(30 - windows[i] * 0.45).toFixed(1)}" y="${y}" width="436" height="13" preserveAspectRatio="none" clip-path="url(#cpRow${i})"/>`;
      rects += `<rect x="30" y="${y}" width="340" height="13" rx="1.4" fill="url(#cpBoardShade)"/>`;
      rects += `<line x1="30" y1="${y + 6.4}" x2="370" y2="${y + 6.4}" stroke="#0f172a" stroke-width="1.1" opacity="0.26"/>`;
      rects += `<line x1="30" y1="${y + 7.7}" x2="370" y2="${y + 7.7}" stroke="#ffffff" stroke-width="0.8" opacity="0.09"/>`;
      if (split) rects += `<line x1="${jointX}" y1="${y}" x2="${jointX}" y2="${y + 13}" stroke="#0f172a" stroke-width="1.8" opacity="0.9"/>`;
    }
    const deckDefs = `<defs>
      <linearGradient id="cpBoardShade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.18"/>
        <stop offset="26%" stop-color="#ffffff" stop-opacity="0.02"/>
        <stop offset="64%" stop-color="#000000" stop-opacity="0.03"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.34"/>
      </linearGradient>
      <linearGradient id="cpDeckVignette" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#0f172a" stop-opacity="0.34"/>
        <stop offset="16%" stop-color="#0f172a" stop-opacity="0"/>
        <stop offset="84%" stop-color="#0f172a" stop-opacity="0"/>
        <stop offset="100%" stop-color="#0f172a" stop-opacity="0.4"/>
      </linearGradient>
      <filter id="cpDeckShadow" x="-25%" y="-25%" width="150%" height="160%">
        <feDropShadow dx="0" dy="7" stdDeviation="7" flood-color="#020617" flood-opacity="0.55"/>
      </filter>
      ${clips}
    </defs>`;
    return `<svg viewBox="0 0 400 240" width="100%" height="220" role="img" aria-label="Predogled WoodCore terase v odtenku ${esc(col.name)}">
      ${deckDefs}
      <rect width="400" height="240" rx="12" fill="#0f172a"/>
      <rect x="24" y="20" width="352" height="184" rx="6" fill="#1e293b" stroke="#475569" stroke-width="1.3"/>
      <g filter="url(#cpDeckShadow)">${rects}</g>
      <rect x="30" y="26" width="340" height="173" fill="url(#cpDeckVignette)"/>
      ${/* Enaka napaka kot pri ograji: ena vrstica je segala prek roba. */''}
      <text x="30" y="214" fill="#e2e8f0" font-size="12" font-family="system-ui,sans-serif">${+st.lengthMm >= 300 && +st.widthOrHeightMm >= 300 ? `${(L / 1000).toFixed(2).replace('.', ',')} m × ${(W / 1000).toFixed(2).replace('.', ',')} m` : 'Vzorčni prikaz · vpišite mere'} · ${esc(col.name)}</text>
      <text x="30" y="228" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">15 let garancije · Roksal WoodCore®</text>
    </svg>`;
  }
  const info = fenceSegmentsInfo(st);
  const totalL = info.totalL;
  const shape = info.shape;
  const isVert = st.category === 'fence-vert' || st.category === 'carport' || st.profileId === 'wc-polna-100';
  const postSpacingMm = info.spacing;
  const bays = info.totalBays;
  const hasGate = isFenceCategory(st.category) && !!st.hasGate;
  const gateBayIdx = hasGate ? info.gateGlobalBay : -1;
  const terrain = st.terrain || 'flat';
  const terrainDelta = Math.max(0, +st.terrainDeltaMm || 0);
  const dimsKnown = cpDimsComplete(st);
  const mm = (n) => `${Math.round(n)} mm`;
  const m = (n) => `${(n/1000).toFixed(2).replace('.', ',')} m`;

  // Per-segment layout (proportional to segment lengths)
  const segLens = info.segs.map(s => s.len);
  const drawX0 = 31;
  const drawW = 340;
  const segLayouts = [];
  let accX = drawX0;
  info.segs.forEach((seg, si) => {
    const wPx = (seg.len / Math.max(1, totalL)) * drawW;
    segLayouts.push({ ...seg, x: accX, w: wPx });
    accX += wPx;
  });
  // helper: global bay -> pixel x/width (gate-aware: gate is a real gap at boundary)
  const bayGeom = (globalIdx) => {
    for (const sl of segLayouts) {
      const local = globalIdx - sl.bayStart;
      if (local >= 0 && local < sl.bays) {
        const widths = (Array.isArray(sl.bayWidths) && sl.bayWidths.length === sl.bays) ? sl.bayWidths : Array.from({length: sl.bays}, () => (sl.usableLen || sl.len) / Math.max(1, sl.bays));
        const gateActive = !!(hasGate && sl.idx === info.gateSeg && (sl.gateWidthMmOnSeg || 0) > 0);
        const gateWpx = gateActive ? sl.w * ((sl.gateWidthMmOnSeg || 0) / Math.max(1, sl.len)) : 0;
        const gateBoundary = gateActive ? Math.max(0, Math.min(sl.bays, info.gateBayInSeg)) : -1;
        let xOff = 0;
        for (let i = 0; i < local; i++) {
          if (gateActive && i === gateBoundary) xOff += gateWpx;
          xOff += sl.w * ((widths[i] || 0) / Math.max(1, sl.len));
        }
        if (gateActive && local === gateBoundary) xOff += gateWpx;
        const bw = sl.w * ((widths[local] || 0) / Math.max(1, sl.len));
        const actualMm = Math.round(widths[local] || 0);
        return { x: sl.x + xOff, w: bw, seg: sl, local, actualMm, gateActive, gateWpx, gateBoundary };
      }
    }
    const bw = drawW / Math.max(1,bays);
    return { x: drawX0 + globalIdx * bw, w: bw, seg: segLayouts[0], local: globalIdx, actualMm: Math.round((segLayouts[0]?.len || totalL) / Math.max(1,bays)) };
  };
  const gateGapGeom = () => {
    if (!hasGate || info.gateBayInSeg < 0) return null;
    const sl = segLayouts.find(s => s.idx === info.gateSeg);
    if (!sl || !(sl.gateWidthMmOnSeg > 0)) return null;
    const widths = (Array.isArray(sl.bayWidths) && sl.bayWidths.length === sl.bays) ? sl.bayWidths : Array.from({length: sl.bays}, () => (sl.usableLen || sl.len) / Math.max(1, sl.bays));
    const gateWpx = sl.w * ((sl.gateWidthMmOnSeg || 0) / Math.max(1, sl.len));
    const k = Math.max(0, Math.min(sl.bays, info.gateBayInSeg));
    let xOff = 0;
    for (let i = 0; i < k; i++) xOff += sl.w * ((widths[i] || 0) / Math.max(1, sl.len));
    return { x: sl.x + xOff, w: gateWpx, seg: sl, gateWmm: sl.gateWidthMmOnSeg };
  };

  let slats = '';
  const globalH = Math.max(400, W);
  const maxSegH = Math.max(globalH, ...segLayouts.map(sl => (sl.heightMm >= 400 ? sl.heightMm : globalH)));
  const refH = Math.max(400, maxSegH);
  const baseY = 188;
  const drawHpx = 152;
  const hPx = (mm) => drawHpx * (Math.max(400, mm) / refH);
  const topYFor = (mm) => baseY - hPx(mm);
  if (isVert) {
    for (const sl of segLayouts) {
      const segH = sl.heightMm >= 400 ? sl.heightMm : globalH;
      const yTop = topYFor(segH);
      const h = baseY - yTop;
      const count = Math.max(6, Math.round(sl.w / 14));
      for (let i = 0; i < count; i++) {
        const x = sl.x + i * (sl.w / count);
        const sw = Math.max(4, sl.w / count - 3).toFixed(1);
        slats += `<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${sw}" height="${h.toFixed(1)}" rx="1.5" fill="url(#cpTexPat)" stroke="${col.grain}" stroke-width="0.5" stroke-opacity="0.5"/>`;
        slats += `<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${sw}" height="${h.toFixed(1)}" rx="1.5" fill="url(#cpSlatShade)" stroke="none"/>`;
      }
    }
  } else {
    for (const sl of segLayouts) {
      const segH = sl.heightMm >= 400 ? sl.heightMm : globalH;
      const yTop = topYFor(segH);
      const h = baseY - yTop;
      const rows = Math.max(4, Math.round(h / 16));
      const rowH = Math.max(8, (h / rows) - 3.5);
      for (let r = 0; r < rows; r++) {
        const y = yTop + 2 + r * (h / rows);
        const rh = Math.min(rowH, baseY - y - 2);
        if (rh < 4) continue;
        slats += `<rect x="${(sl.x + 2).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(4, sl.w - 4).toFixed(1)}" height="${rh.toFixed(1)}" rx="1.5" fill="url(#cpTexPat)" stroke="${col.grain}" stroke-width="0.5" stroke-opacity="0.5"/>`;
        slats += `<rect x="${(sl.x + 2).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(4, sl.w - 4).toFixed(1)}" height="${rh.toFixed(1)}" rx="1.5" fill="url(#cpSlatShade)" stroke="none"/>`;
      }
      // per-segment height label if different
      if (sl.heightMm >= 400 && Math.abs(sl.heightMm - globalH) > 5) {
        slats += `<text x="${(sl.x + sl.w/2).toFixed(1)}" y="${Math.max(10, yTop - 4).toFixed(1)}" text-anchor="middle" fill="#fbbf24" font-size="8" font-family="system-ui,sans-serif">${(sl.heightMm/1000).toFixed(2).replace('.',',')} m</text>`;
      }
    }
  }
  let gateSvg = '';
  if (gateBayIdx >= 0) {
    const gap = gateGapGeom();
    const gg = gap || bayGeom(gateBayIdx);
    const gx = gg.x + 2;
    const gw = Math.max(38, gg.w - 4);
    const gateSegH = (gg.seg && gg.seg.heightMm >= 400) ? gg.seg.heightMm : globalH;
    const gTopY = topYFor(gateSegH);
    const gBotY = 186;
    const gH2 = Math.max(60, gBotY - gTopY);
    const hingeLeft = (st.gateHinge !== 'right');
    const hingeX = hingeLeft ? (gx + 5) : (gx + gw - 5);
    const knobX = hingeLeft ? (gx + gw - 10) : (gx + 10);
    const swingDir = hingeLeft ? -1 : 1;
    const midY = gTopY + gH2 * 0.52;
    const swingR = Math.max(16, Math.min(gw * 0.55, gH2 * 0.35));
    gateSvg = `<g aria-label="Prehodna vrata">
      <rect x="${gx.toFixed(1)}" y="${(gTopY+1).toFixed(1)}" width="${gw.toFixed(1)}" height="${(gH2-1).toFixed(1)}" rx="2" fill="#0f172a" opacity="0.32"/>
      <rect x="${(gx + 2).toFixed(1)}" y="${(gTopY+3).toFixed(1)}" width="${(gw - 4).toFixed(1)}" height="${(gH2-5).toFixed(1)}" rx="2" fill="none" stroke="#e2e8f0" stroke-width="1.8"/>
      <line x1="${hingeX.toFixed(1)}" y1="${(gTopY+10).toFixed(1)}" x2="${hingeX.toFixed(1)}" y2="${(gBotY-10).toFixed(1)}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4,3" opacity="0.75"/>
      <circle cx="${hingeX.toFixed(1)}" cy="${(gTopY+16).toFixed(1)}" r="1.8" fill="#cbd5e1"/><circle cx="${hingeX.toFixed(1)}" cy="${(gBotY-16).toFixed(1)}" r="1.8" fill="#cbd5e1"/>
      <path d="M ${hingeX.toFixed(1)} ${midY.toFixed(1)} A ${swingR.toFixed(1)} ${swingR.toFixed(1)} 0 0 ${hingeLeft?0:1} ${(hingeX + swingDir*swingR).toFixed(1)} ${(midY - swingR*0.55).toFixed(1)}" fill="none" stroke="#7dd3fc" stroke-width="0.9" stroke-dasharray="3,2" opacity="0.7"/>
      <polygon points="${hingeX.toFixed(1)},${(gTopY+12).toFixed(1)} ${(hingeX + swingDir*swingR).toFixed(1)},${(midY - swingR*0.55).toFixed(1)} ${(hingeX + swingDir*swingR*0.92).toFixed(1)},${(midY + swingR*0.18).toFixed(1)} ${hingeX.toFixed(1)},${(gBotY-12).toFixed(1)}" fill="#e2e8f0" fill-opacity="0.08" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="3,2" opacity="0.7"/>
      <circle cx="${knobX.toFixed(1)}" cy="${midY.toFixed(1)}" r="3.2" fill="#f8fafc"/>
      <rect x="${(knobX - 6).toFixed(1)}" y="${(midY-1.5).toFixed(1)}" width="7" height="3" rx="1" fill="#f8fafc"/>
      <text x="${(gx + gw/2).toFixed(1)}" y="${(midY+10).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-size="7.2" font-family="system-ui,sans-serif">VRATA</text>
      <text x="${(gx + gw/2).toFixed(1)}" y="${(midY+20).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-size="6.2" font-family="system-ui,sans-serif">${Math.round(+(gg.gateWmm||st.gateWidthMm)||1000)} mm · ${st.gateType==='drive'?'dvokrilna':'enokrilna'} · ${hingeLeft?'L':'D'}</text>
    </g>`;
  }
  let postsSvg = '';
  let bayLabels = '';
  let segDividers = '';
  let handlesSvg = '';
  let segEndHandles = '';
  for (let b = 0; b <= bays; b++) {
    const g = b < bays ? bayGeom(b) : null;
    const px = b < bays ? (g.x - 4) : (drawX0 + drawW - 4);
    const isSegStart = segLayouts.some(sl => sl.bayStart === b && b !== 0);
    const isCorner = isSegStart;
    const slForPost = b < bays ? g.seg : (segLayouts[segLayouts.length - 1] || { heightMm: 0 });
    let postSegH = (slForPost && slForPost.heightMm >= 400) ? slForPost.heightMm : globalH;
    if (isSegStart && b < bays) {
      const prevSl = segLayouts.find(sl => (sl.bayStart + sl.bays) === b) || slForPost;
      const prevH = (prevSl && prevSl.heightMm >= 400) ? prevSl.heightMm : globalH;
      postSegH = Math.max(postSegH, prevH);
    }
    const postTopY = topYFor(postSegH);
    const postH = Math.max(20, 190 - postTopY);
    postsSvg += `<rect x="${px.toFixed(1)}" y="${postTopY.toFixed(1)}" width="${isCorner ? 10 : 8}" height="${postH.toFixed(1)}" rx="1.5" fill="${st.existingPosts ? '#64748b' : (isCorner ? '#1e293b' : '#334155')}" stroke="${isCorner ? '#38bdf8' : '#94a3b8'}" stroke-dasharray="${st.existingPosts ? '3,2' : 'none'}"/>`;
    if (isSegStart && g) {
      const divPrev = segLayouts.find(sl => (sl.bayStart + sl.bays) === b) || g.seg;
      const divH1 = (g.seg && g.seg.heightMm >= 400) ? g.seg.heightMm : globalH;
      const divH2 = (divPrev && divPrev.heightMm >= 400) ? divPrev.heightMm : globalH;
      const divTopY = topYFor(Math.max(divH1, divH2));
      segDividers += `<line x1="${g.x.toFixed(1)}" y1="${(divTopY-2).toFixed(1)}" x2="${g.x.toFixed(1)}" y2="192" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="4,3" opacity="0.7"/>`;
    }
    // B2: draggable post boundary (internal within segment)
    if (b > 0 && b < bays && !isSegStart) {
      const gPrev = bayGeom(b - 1);
      const segIdx = gPrev.seg.idx;
      const leftLocal = b - gPrev.seg.bayStart - 1;
      const hx = px + 4;
      const sl = gPrev.seg;
      handlesSvg += `<g class="cp-boundary-handle" data-cp-boundary-seg="${segIdx}" data-cp-boundary-left="${leftLocal}" data-cp-boundary-x0="${(+sl.x).toFixed(2)}" data-cp-boundary-w="${(+sl.w).toFixed(2)}" data-cp-boundary-len="${Math.round(sl.len)}" style="cursor:ew-resize">
        <line x1="${hx.toFixed(1)}" y1="30" x2="${hx.toFixed(1)}" y2="196" stroke="#60a5fa" stroke-width="1" stroke-dasharray="3,2" opacity="0.55"/>
        <rect x="${(hx-7).toFixed(1)}" y="36" width="14" height="154" fill="transparent"/>
        <circle cx="${hx.toFixed(1)}" cy="28" r="4.5" fill="#3b82f6" stroke="#fff" stroke-width="1" opacity="0.9"><title>Povleci za spremembo širine polja (P${leftLocal+1}/P${leftLocal+2})</title></circle>
        <circle cx="${hx.toFixed(1)}" cy="198" r="4.5" fill="#3b82f6" stroke="#fff" stroke-width="1" opacity="0.9"/>
      </g>`;
    }
    if (b < bays) {
      const bx = g.x + g.w / 2;
      const isGate = b === gateBayIdx;
      bayLabels += `<text x="${bx.toFixed(1)}" y="207" text-anchor="middle" fill="${isGate ? '#fbbf24' : '#e2e8f0'}" font-size="10.5" font-weight="700" font-family="system-ui,sans-serif">${isGate ? '🚪 P'+(g.local+1) : 'P'+(g.local+1)}</text>`;
      bayLabels += `<text x="${bx.toFixed(1)}" y="217" text-anchor="middle" fill="${isGate ? '#fde68a' : '#cbd5e1'}" font-size="9.5" font-family="system-ui,sans-serif">${(g.actualMm || g.seg.bayW)+' mm'}</text>`;
      if (shape !== 'I' && g.local === 0) {
        bayLabels += `<g class="cp-seg-label-hit" data-cp-select-seg="${g.seg.idx}" style="cursor:pointer"><rect x="${(g.x + 1).toFixed(1)}" y="40" width="34" height="18" rx="5" fill="rgba(15,23,42,.5)" stroke="#64748b" stroke-width="0.8"/><text x="${(g.x + 18).toFixed(1)}" y="53" text-anchor="middle" fill="#7dd3fc" font-size="10" font-weight="700" font-family="system-ui,sans-serif">${g.seg.name}</text><title>Izberi stranico ${g.seg.name}</title></g>`;
      }
      // B2: klikljivo polje (segment + bay-in-segment)
      const hitTopY = topYFor((g.seg && g.seg.heightMm >= 400) ? g.seg.heightMm : globalH);
      const hitH = Math.max(20, 190 - hitTopY);
      bayLabels += `<rect class="cp-bay-hit" data-cp-bay="${g.local}" data-cp-seg="${g.seg.idx}" x="${(g.x+2).toFixed(1)}" y="${hitTopY.toFixed(1)}" width="${Math.max(10,g.w-4).toFixed(1)}" height="${hitH.toFixed(1)}" fill="transparent" stroke="${isGate ? '#fde68a' : 'transparent'}" stroke-width="${isGate ? 1.2 : 0}" style="cursor:pointer"><title>Stranica ${g.seg.name} · polje P${g.local+1} (${g.actualMm || g.seg.bayW} mm)${isGate ? ' – vrata pred tem poljem' : ' – klikni za postavitev vrat'}</title></rect>`;
    }
  }
  // B2: ročice za dolžino segmenta (konec vsake stranice)
  let segHighlightSvg = '';
  for (let si = 0; si < segLayouts.length; si++) {
    const sl = segLayouts[si];
    const endX = sl.x + sl.w;
    const isActiveSeg = !!(st.editorMode && segLayouts.length > 1 && Number(st._editorSeg || 0) === Number(sl.idx));
    if (isActiveSeg) {
      const sh = Math.max(400, Math.min(4000, +sl.heightMm || globalH || 1800));
      const sTop = topYFor(sh);
      segHighlightSvg += `<rect x="${(+sl.x+1).toFixed(1)}" y="${(sTop-4).toFixed(1)}" width="${Math.max(10, sl.w-2).toFixed(1)}" height="${(194 - sTop).toFixed(1)}" rx="4" fill="rgba(37,99,235,.05)" stroke="#60a5fa" stroke-width="1.2" stroke-dasharray="5,3" pointer-events="none"/>`;
      const _edLen = Math.round(+sl.len || 0);
      segHighlightSvg += `<text x="${(+sl.x + sl.w/2).toFixed(1)}" y="${Math.max(18, sTop-8).toFixed(1)}" text-anchor="middle" fill="#2563eb" font-size="8.5" font-weight="700" font-family="system-ui,sans-serif">Urejate: ${sl.name}${_edLen ? ` · ${_edLen} mm` : ''}</text>`;
    }
    segEndHandles += `<g class="cp-seg-end-handle" data-cp-seg-end="${sl.idx}" data-cp-seg-end-x="${(+sl.x).toFixed(2)}" data-cp-seg-end-w="${(+sl.w).toFixed(2)}" data-cp-seg-end-len="${Math.round(sl.len)}" style="cursor:ew-resize">
      <line x1="${endX.toFixed(1)}" y1="30" x2="${endX.toFixed(1)}" y2="196" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="4,2" opacity="0.75"/>
      <rect x="${(endX-7).toFixed(1)}" y="36" width="14" height="154" fill="transparent"/>
      <polygon points="${(endX-5).toFixed(1)},24 ${(endX+5).toFixed(1)},28 ${(endX-5).toFixed(1)},32" fill="#f59e0b" stroke="#fff" stroke-width="0.8" opacity="0.95"><title>Povleci za spremembo dolžine stranice ${sl.name} (${Math.round(sl.len)} mm)</title></polygon>
      <polygon points="${(endX-5).toFixed(1)},198 ${(endX+5).toFixed(1)},202 ${(endX-5).toFixed(1)},206" fill="#f59e0b" stroke="#fff" stroke-width="0.8" opacity="0.95"/>
    </g>`;
  }

  // terrain hint (per-segment aware)
  let terrainSvg = '';
  const _deltas = [Math.max(0,+st.terrainDeltaMm||0), Math.max(0,+st.terrainDeltaBMm||0), Math.max(0,+st.terrainDeltaCMm||0)];
  const _deltaParts = info.segs.map((seg,i)=>_deltas[i]>0?`${seg.name} Δ${Math.round(_deltas[i])}mm`:'').filter(Boolean);
  const _deltaLabel = _deltaParts.length ? _deltaParts.join(' · ') : (terrainDelta?`~${terrainDelta} mm`:'');
  if (terrain === 'slope') {
    terrainSvg = `<path d="M18 190 L382 176" stroke="#f59e0b" stroke-width="1.6" stroke-dasharray="5,3" fill="none"/><text x="250" y="173" fill="#fbbf24" font-size="7" font-family="system-ui,sans-serif">naklon ${esc(_deltaLabel)}</text>`;
  } else if (terrain === 'steps') {
    terrainSvg = `<path d="M18 190 H140 V182 H260 V174 H382" stroke="#f59e0b" stroke-width="1.6" fill="none"/><text x="250" y="171" fill="#fbbf24" font-size="7" font-family="system-ui,sans-serif">stopnice ${esc(_deltaLabel)}</text>`;
  }

  const shapeLabel = shape === 'U' ? 'U-oblika (A+B+C)' : (shape === 'L' ? 'L-oblika (A+B)' : 'Ravna linija');
  // Stranice so prej stale v isti vrstici kot mere in oblika, zato je podnaslov
  // segel 562 enot cez rob 400. Zdaj so svoj odstavek, z loceno oznako.
  const segLabel = segLens.length > 1 ? segLens.map((v,i)=>String.fromCharCode(65+i)+'='+(v/1000).toFixed(2).replace('.',',')+' m').join(' · ') : '';
  const missingSide = isFenceCategory(st.category) && (shape === 'L' || shape === 'U') && !(+st.sideBMm >= 300) ? 'stranico B' : (isFenceCategory(st.category) && shape === 'U' && !(+st.sideCMm >= 300) ? 'stranico C' : '');
  // "Vzorčni prikaz · vpišite mere" je z vrati segel 405 od 400 enot – le 5 cez rob,
  // a se je odrezalo. Krajse besedilo se prilega tudi v najdaljsi kombinaciji.
  const totalLabel = dimsKnown ? `${m(totalL)} × ${m(W)}` : (missingSide ? `Vpišite ${missingSide}` : 'Vpišite mere');
  const mountLabel = st.mountType === 'plate' ? 'plošča' : (st.mountType === 'existing' ? 'obstoječe' : 'vbetoniranje');

  // top rail per segment (follows segment height)
  let topRails = '';
  for (const sl of segLayouts) {
    const segH = sl.heightMm >= 400 ? sl.heightMm : globalH;
    const yTop = topYFor(segH) - 4;
    topRails += `<rect x="${(sl.x - 2).toFixed(1)}" y="${yTop.toFixed(1)}" width="${(sl.w + 4).toFixed(1)}" height="7" rx="2" fill="url(#cpTexPat)" stroke="${col.grain}" stroke-width="0.4" stroke-opacity="0.5"/>`;
  }

  return `<svg viewBox="0 0 400 266" width="100%" height="266" role="img" aria-label="Predogled WoodCore ograje ali fasade" style="touch-action:none">
    ${grainDefs}
    <rect width="400" height="266" rx="12" fill="#0f172a"/>
    <rect x="18" y="188" width="364" height="14" rx="3" fill="#334155"/>
    ${terrainSvg}
    ${slats}
    ${segDividers}
    ${gateSvg}
    ${isFenceCategory(st.category) ? postsSvg : ''}
    ${topRails}
    ${segHighlightSvg}
    <!-- A2: mere -->
    <line x1="27" y1="24" x2="367" y2="24" stroke="#60a5fa" stroke-width="0.8"/>
    <line x1="27" y1="21" x2="27" y2="27" stroke="#60a5fa" stroke-width="0.8"/>
    <line x1="367" y1="21" x2="367" y2="27" stroke="#60a5fa" stroke-width="0.8"/>
    <text x="197" y="19" text-anchor="middle" fill="#bfdbfe" font-size="11" font-weight="700" font-family="system-ui,sans-serif">${dimsKnown ? m(totalL) : 'skupna dolžina'}</text>
    <line x1="18" y1="40" x2="18" y2="186" stroke="#60a5fa" stroke-width="0.8"/>
    <line x1="15" y1="40" x2="21" y2="40" stroke="#60a5fa" stroke-width="0.8"/>
    <line x1="15" y1="186" x2="21" y2="186" stroke="#60a5fa" stroke-width="0.8"/>
    <text x="17" y="116" transform="rotate(-90 17 116)" text-anchor="middle" fill="#bfdbfe" font-size="11" font-weight="700" font-family="system-ui,sans-serif">${dimsKnown ? m(W) : 'višina'}</text>
    ${bayLabels}
    ${isFenceCategory(st.category) ? handlesSvg : ''}
    ${isFenceCategory(st.category) ? segEndHandles : ''}
    ${/* Podnaslov risbe je bil v ENI vrstici in je segel 54 enot prek desnega roba
         (izmerjeno 454 od 400) – odrezal se je na sredi besede "vbetoniranje".
         Pri L-obliki z vrati je bil se slabs: 562 od 400.
         Zdaj so TRI vrstice, vsaka z eno mislijo. Razpolozljiva sirina je 362
         enot; izmerjeno: 1) 378 -> 2) 281 3) 175, vse se prilegajo. */''}
    <text x="26" y="234" fill="#e2e8f0" font-size="12" font-family="system-ui,sans-serif">${totalLabel} · ${esc(shapeLabel)}${hasGate ? ' · vrata '+Math.round(+st.gateWidthMm||1000)+' mm'+(shape!=='I' && info.gateBayInSeg>=0 ? ' ('+info.segs[info.gateSeg]?.name+' P'+(info.gateBayInSeg+1)+')' : (info.gateBayInSeg>=0 ? ' (P'+(info.gateBayInSeg+1)+')' : '')) : ''}</text>
    ${segLabel ? `<text x="26" y="246" fill="#cbd5e1" font-size="11" font-family="system-ui,sans-serif">Stranice: ${segLabel}</text>` : ''}
    <text x="26" y="258" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">${esc(col.name)} · ${esc(mountLabel)}</text>
  </svg>`;
}

function estimateCustomerPreview(st) {
  try {
    const prof = profileById(st.profileId) || {};
    if (!cpDimsComplete(st)) {
      return {
        areaM2: 0,
        boards: 0,
        specLabel: prof.name || st.profileId || 'WoodCore®',
      };
    }
    const MAX_DIM = 100000; // varnostna meja: usklajeno z dovoljeno mejo obrazca; prepreči zelo dolgo zanko pri ekstremnem vnosu
    const L = Math.min(MAX_DIM, Math.max(300, +st.lengthMm));
    const W = Math.min(MAX_DIM, Math.max(300, +st.widthOrHeightMm));
    const bW = Number(prof.w) || (st.profileId?.includes('romb') ? 67 : st.profileId?.includes('kubo') ? 80 : st.profileId?.includes('polna-100') ? 100 : st.profileId?.includes('polna-128') ? 128 : 150);
    // Profil hrani dolzino v 'stock'. Staro branje 'stockLen' je vedno vrnilo
    // undefined in padlo na trdi fallback - za deck slucajno pravilen (4000),
    // za druge kategorije pa ne nujno. Zato beri 'stock' in fallback le kot rezervo.
    const stockLen = Number(prof.stock) || Number(prof.stockLen) || (st.category === 'deck' ? 4000 : 5800);
    if (st.category === 'deck') {
      const shape = String(st.shape || 'I').toUpperCase();
      // L/U oblika: povrsina ni L x W. Oblika L nastane tako, da od polnega
      // pravokotnika odrezemo izrez (L-B) x (W-B); pri U odrezemo dva taka
      // izreza. Formulo smo preverili z generatorjem (deckGeometry): L
      // 6,0 x 4,0 s krakom 2,5 m da 18,75 m2 in 42 kosov desk. Prva razlicica
      // je odstevala B x B in dala 20,25 m2 - napacno.
      const B = Math.min(MAX_DIM, Math.max(0, +st.sideBMm || 0));
      const C = Math.min(MAX_DIM, Math.max(0, +st.sideCMm || 0));
      const krakiOk = shape !== 'I' && B >= 300 && (shape !== 'U' || C >= 300);
      if (krakiOk) {
        // En vir resnice za površino (isti kot cpPovrsinaM2) — prepreči razhajanje U/L.
        const natancno = cpDeckAreaMm2(st) / 1e6;
        const rows = Math.max(1, Math.ceil(W / (bW + 5)));
        // Število desk pri L/U: uporabi generator (točen), a SAMO če predpomnilnik
        // ustreza trenutnim meram/obliki. Sicer bi ob preklopu I->L ostalo staro
        // število pravokotnika (npr. 48 namesto 40 pri 6,0×3,6 m, krak 2,4 m).
        const kljuc = [st.lengthMm, st.widthOrHeightMm, st.profileId, st.wpcColor, st.shape, st.sideBMm, st.sideCMm].join('|');
        const gen = (_cpDeckGenZadnji && _cpDeckGenZadnji.kljuc === kljuc) ? _cpDeckGenZadnji.gen : null;
        const izGen = gen && gen.summary && Number(gen.summary.boardPieces) > 0 ? Number(gen.summary.boardPieces) : 0;
        // Deterministični fallback po dejanskih vrsticah (takoj pravilen, brez async).
        let boardsCalc = 0;
        for (let i = 0; i < rows; i++) {
          const yMm = W - (i + 0.5) * (bW + 5);
          if (shape === 'U') {
            if (yMm > B) {
              const gapW = L - Math.max(0, C) - Math.max(0, B);
              if (gapW <= 0) boardsCalc += Math.max(1, Math.ceil(L / stockLen));
              else boardsCalc += Math.max(1, Math.ceil(Math.max(0, C) / stockLen)) + Math.max(1, Math.ceil(Math.max(0, B) / stockLen));
            } else {
              boardsCalc += Math.max(1, Math.ceil(L / stockLen));
            }
          } else {
            if (yMm > B) boardsCalc += Math.max(1, Math.ceil(B / stockLen));
            else boardsCalc += Math.max(1, Math.ceil(L / stockLen));
          }
        }
        const boards = izGen || boardsCalc;
        return {
          areaM2: natancno.toFixed(1).replace('.', ','),
          boards,
          specLabel: shape === 'L'
            ? `L-oblika · krak ${(B / 1000).toFixed(1).replace('.', ',')} m`
            : `U-oblika · kraka ${(B / 1000).toFixed(1).replace('.', ',')} in ${(C / 1000).toFixed(1).replace('.', ',')} m`,
        };
      }
      const rows = Math.max(1, Math.ceil(W / (bW + 5)));
      const perRow = Math.max(1, Math.ceil(L / stockLen));
      const areaM2 = ((L / 1000) * (W / 1000)).toFixed(1).replace('.', ',');
      return {
        areaM2,
        boards: rows * perRow,
        specLabel: L > 4000 ? 'Kombinacija 4,0 + 2,2 m' : 'Palice 4,0 m · 5 mm fuga',
      };
    }
    if (st.category === 'facade' || st.category === 'soffit') {
      const rows = Math.max(1, Math.ceil(W / (bW + 5)));
      const perRow = Math.max(1, Math.ceil(L / stockLen));
      const areaM2 = ((L / 1000) * (W / 1000)).toFixed(1).replace('.', ',');
      return {
        areaM2,
        boards: rows * perRow,
        specLabel: st.category === 'soffit' ? 'Prezračevan strop · 25 mm' : 'Prezračevana · ALU jedro',
      };
    }
    if (!cpDimsComplete(st)) return { areaM2: '—', boards: 0, specLabel: 'Vpišite vse stranice' };
    const totalL = totalFenceLengthMm(st);
    const _fi = fenceSegmentsInfo(st);
    const isVert = st.category === 'fence-vert' || st.category === 'carport' || st.profileId === 'wc-polna-100';
    const gap = st.category === 'carport' ? 12 : 5;
    const postSpacingMm = _fi.spacing;
    const bays = _fi.totalBays;
    const posts = bays + 1;
    const boards = isVert
      ? Math.max(1, Math.ceil(totalL / (bW + gap)))
      : Math.max(1, Math.ceil(W / (bW + gap))) * bays;
    const areaM2 = ((totalL / 1000) * (W / 1000)).toFixed(1).replace('.', ',');
    return {
      areaM2,
      boards,
      specLabel: st.existingPosts ? 'Obstoječi stebrički' : `${posts} ALU stebrov${st.hasGate ? ' + vrata' : ''}`,
    };
  } catch (e) {
    return { areaM2: '—', boards: 0, specLabel: 'Po meri WoodCore®' };
  }
}

async function openSharedQuoteWithStudio(snap) {
  if (!snap) return false;
  if (_ensureStudioCb) {
    try { await _ensureStudioCb(); } catch (e) { /* tiho */ }
  }
  if (_openSharedQuoteCb) {
    _openSharedQuoteCb(snap);
    return true;
  }
  return false;
}

async function openQuoteByCodeOrToken(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return false;
  // 1) Če je celoten URL ali #share= žeton (šele tukaj po potrebi naložimo dekoder share.js)
  const hashIdx = raw.indexOf('#share=');
  if (hashIdx >= 0) {
    const { decodeSharePayload } = await import('./share.js');
    const snap = decodeSharePayload(raw.slice(hashIdx + 7));
    if (snap && await openSharedQuoteWithStudio(snap)) return true;
  }
  if (!/^pov-/i.test(raw) && !/^sh-/i.test(raw) && raw.length > 48) {
    const { decodeSharePayload } = await import('./share.js');
    const directDecode = decodeSharePayload(raw);
    if (directDecode && await openSharedQuoteWithStudio(directDecode)) return true;
  }

  // 2) Sledenje oddanemu povpraševanju s kodo POV-... (brez osebnih podatkov in 0 €)
  const cleanId = raw.replace(/^.*share=/, '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (/^pov-/i.test(cleanId)) {
    const normPov = cleanId.toUpperCase();
    try {
      const r = await fetch('/api/store', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inquiry.track', id: normPov }),
      });
      if (r.ok) {
        const j = await r.json();
        if (j && j.tracking) {
          _cpState.trackedInquiry = j.tracking;
          const recent = readLsList(INQ_LS_KEY).filter((x) => String(x?.id || '').toUpperCase() !== String(j.tracking.id || '').toUpperCase());
          recent.unshift({ ...j.tracking, lengthMm: 0, widthOrHeightMm: 0, locallyTracked: true });
          writeLsList(INQ_LS_KEY, recent);
          _cpState.quoteCode = j.tracking.id;
          _cpState.tab = 'quote';
          pushCustomerUrl('/ponudba/' + encodeURIComponent(j.tracking.id));
          renderCustomerPortal();
          return true;
        }
      }
    } catch (e) { /* offline fallback */ }
    const locInq = readLsList(INQ_LS_KEY).find((x) => String(x?.id || '').toUpperCase() === normPov);
    if (locInq) {
      _cpState.trackedInquiry = {
        id: locInq.id,
        maskedCustomer: 'Stranka',
        categoryLabel: locInq.categoryLabel || locInq.category || 'WoodCore® projekt',
        shape: locInq.shape || 'I',
        wpcColor: locInq.wpcColor || 'amazon-wood',
        hasGate: !!locInq.hasGate,
        wantSample: !!locInq.wantSample,
        sampleSentAt: locInq.sampleSentAt || null,
        hasSitePhoto: !!locInq.sitePhotoDataUrl,
        status: locInq.status || 'novo',
        hasQuoteReady: !!locInq.linkedShareId,
        hasWorkOrder: !!locInq.linkedWorkOrderId,
      };
      _cpState.quoteCode = locInq.id;
      _cpState.tab = 'quote';
      pushCustomerUrl('/ponudba/' + encodeURIComponent(locInq.id));
      renderCustomerPortal();
      return true;
    }
  }

  // 3) Strežnik /api/store?share=... ali lokalni predpomnilnik (samo če ne gre za POV-... kodo povpraševanja)
  if (cleanId && !/^pov-/i.test(cleanId)) {
    try {
      const r = await fetch('/api/store?share=' + encodeURIComponent(cleanId));
      if (r.ok) {
        const j = await r.json();
        if (j && j.share && await openSharedQuoteWithStudio(j.share)) return true;
      }
    } catch (e) { /* offline */ }
    const locSnap = readLocalShare(cleanId);
    if (locSnap && await openSharedQuoteWithStudio(locSnap)) return true;
  }
  const errEl = el('cp-quote-err');
  if (errEl) { errEl.textContent = 'Kode ni bilo mogoče najti. Preverite kodo povpraševanja (POV-...) ali uporabite celotno povezavo iz e-pošte / SMS-a.'; errEl.hidden = false; }
  return false;
}

function renderLegalFooterHTML(includeId = false) {
  return `
    <footer class="cp-promo-footer" ${includeId ? 'id="cp-legal-footer"' : ''}>
      <div class="cp-legal-company">
        <b>ROKSAL, trgovina in posredništvo, d.o.o.</b>
        <span>Sedež družbe: Zgornje Bitnje 186, 4209 Žabnica · PE Razstavni salon in skladišče: <b>Savska loka 21, 4000 Kranj</b></span>
        <span>Matična št.: <b>2238578000</b> · ID za DDV: <b>SI46431829</b> (davčni zavezanec) · Vpis: Okrožno sodišče v Kranju</span>
        <span class="cp-hours"><b>Salon Savska loka 21:</b> pon–čet 7.00–15.30 · pet 7.00–14.00 · pon in sre do 18.00 po dogovoru · sob, ned in prazniki zaprto</span>
      </div>
      <div class="cp-contact-strip">
        <span>Terase: <a href="tel:+38664123020">064 123 020</a></span>
        <span>Ograje: <a href="tel:+38664123030">064 123 030</a></span>
        <span>Fasade: <a href="tel:+38664120969">064 120 969</a></span>
        <span><a href="mailto:info@roksal.com">info@roksal.com</a></span>
        <a href="https://www.google.com/maps/search/?api=1&amp;query=Roksal+Savska+loka+21+Kranj" target="_blank" rel="noopener" class="cp-legal-link">Pokaži pot ↗</a>
        <a href="https://www.facebook.com/roksal" target="_blank" rel="noopener" class="cp-legal-link">Facebook</a>
        <a href="https://www.instagram.com/roksal" target="_blank" rel="noopener" class="cp-legal-link">Instagram</a>
        <a href="https://roksal.com/pravno-obvestilo/" target="_blank" rel="noopener" class="cp-legal-link" data-open-privacy="1">Varstvo podatkov (ZVOP-2)</a>
        <a href="https://roksal.com/splosni-pogoji/" target="_blank" rel="noopener" class="cp-legal-link">Splošni pogoji</a>
        <a href="/metodologija" class="cp-legal-link">Kako izračunamo</a>
        <a href="/osebje" id="cp-footer-portal" class="cp-staff-footlink" rel="nofollow">Prijava za osebje</a>
      </div>
    </footer>`;
}

function renderPrivacyModalHTML() {
  if (!_cpState.privacyModalOpen) return '';
  return `
    <div class="cp-privacy-backdrop" id="cp-privacy-modal" role="dialog" aria-modal="true" aria-labelledby="cp-priv-title">
      <div class="cp-privacy-dialog">
        <div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
          <h2 id="cp-priv-title" style="margin:0;font-size:17px">Informacije o varstvu osebnih podatkov (ZVOP-2 / GDPR)</h2>
          <button type="button" class="btn small" id="cp-close-privacy" aria-label="Zapri obvestilo o zasebnosti">✕ Zapri</button>
        </div>
        <p style="margin:0 0 8px;font-size:13px"><b>Upravljavec osebnih podatkov:</b> ROKSAL, trgovina in posredništvo, d.o.o., Zgornje Bitnje 186, 4209 Žabnica (PE Salon: Savska loka 21, 4000 Kranj), matična št. <code>2238578000</code>, ID za DDV <code>SI46431829</code>, e-pošta: <a href="mailto:info@roksal.com">info@roksal.com</a>.</p>
        <ul style="margin:0 0 10px 18px;padding:0;font-size:12.8px;line-height:1.5">
          <li><b>Namen in pravna podlaga (člen 6(1)(a) in (b) GDPR):</b> izključno priprava neobvezujoče ponudbe po vaših merah, svetovanje, morebitno pošiljanje brezplačnega vzorca WoodCore® po pošti ter priprava informativne fotomontaže ob priloženi fotografiji objekta.</li>
          <li><b>Obdelovani podatki:</b> ime, telefon, izbirno e-naslov, kraj/naslov za vzorec, mere konstrukcije in neobvezna fotografija lokacije (GPS/EXIF metapodatki se ob pomanjšavi v brskalniku samodejno odstranijo).</li>
          <li><b>Hramba in obdelovalci:</b> podatke lahko obdela strežniška hramba in ponudniki, ki zagotavljajo gostovanje, prijavo ali druge funkcije aplikacije. Regija gostovanja, roki hrambe in morebitni prenosi podatkov morajo biti navedeni v uradni politiki zasebnosti; pred oddajo podatkov preverite <a href="https://roksal.com/pravno-obvestilo/" target="_blank" rel="noopener">uradno pravno obvestilo</a>.</li>
          <li><b>Vaše pravice:</b> kadarkoli lahko zahtevate dostop, popravek, omejitev ali izbris podatkov z zahtevo na <a href="mailto:info@roksal.com">info@roksal.com</a> ter vložite pritožbo pri Informacijskem pooblaščencu RS.</li>
        </ul>
        <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:12.5px">Celotna besedila: <a href="https://roksal.com/pravno-obvestilo/" target="_blank" rel="noopener">Pravno obvestilo</a> · <a href="https://roksal.com/splosni-pogoji/" target="_blank" rel="noopener">Splošni pogoji poslovanja</a></span>
          <button type="button" class="btn" id="cp-accept-privacy">Sprejmi in zapri</button>
        </div>
      </div>
    </div>`;
}

function renderPromoHomeHTML() {
  const REFS = [
    { src: '/docs/photos/ref/ref-sunrose-pool.webp', cap: 'Bazenska terasa · Sunrose 7, Bohinj', alt: 'Bazenska terasa iz WoodCore desk ob hotelu Sunrose 7 v Bohinju' },
    { src: '/docs/photos/ref/ref-terrace-236.webp', cap: 'Bazenska terasa s pergolo', alt: 'Bazenska terasa iz WPC desk s pergolo in ležalniki' },
    { src: '/docs/photos/ref/ref-detail.webp', cap: 'Detajl fuge in zaključne letve', alt: 'Detajl stika desk WoodCore in zaključne letve' },
    { src: '/docs/photos/ref/ref-rooftop.webp', cap: 'Strešna terasa nad mestom', alt: 'Strešna terasa iz WPC desk z jedilno mizo in razgledom' },
    { src: '/docs/photos/ref/ref-terrace-232.webp', cap: 'Terasa ob bazenu, svetel odtenek', alt: 'Terasa ob bazenu iz svetlih WPC desk' },
    { src: '/docs/photos/ref/ref-walnut.webp', cap: 'Temnejši odtenek z vidno strukturo', alt: 'Terasa v temnejšem odtenku z vidno strukturo desk' },
  ];

  // Galerija: 8 kategorij z realnimi fotografijami iz Roksalove galerije izvedb.
  // Atribucija navaja le podatke, ki jih navaja vir (odtenek, profil, opis); projekt/lokacijo dodamo, ko je dokumentirana.
  const CP_GALLERY = [
    { label: 'Terase', href: 'https://roksal.com/galerija-wpc-deske/terase/', src: '/docs/photos/gal/terase.webp', alt: 'WPC terasa ob savni in jacuzziju v odtenku Ash wood - apartmaji na Gorenjskem', desc: 'Terasa ob savni in jacuzziju', shade: 'Ash wood', profile: 'terasna deska', where: 'Apartmaji na Gorenjskem' },
    { label: 'Prečne ograje', href: 'https://roksal.com/galerija-wpc-deske/wpc-ograje-precne/', src: '/docs/photos/gal/precne-ograje.webp', alt: 'Prečna balkonska ograja iz Romb desk v antracit odtenku Amazon wood', desc: 'Prečna balkonska ograja, antracit', shade: 'Amazon wood', profile: 'Romb', where: '' },
    { label: 'Pokončne ograje', href: 'https://roksal.com/galerija-wpc-deske/wpc-pokoncne-ograje/', src: '/docs/photos/gal/pokoncne-ograje.webp', alt: 'Pokončna balkonska ograja iz polnih desk 100 v odtenku Amazon wood', desc: 'Pokončna balkonska ograja z ozkimi letvami', shade: 'Amazon wood', profile: 'Polna deska 100', where: '' },
    { label: 'Fasade', href: 'https://roksal.com/galerija-wpc-deske/wpc-fasada/', src: '/docs/photos/gal/fasade.webp', alt: 'Prezračevana fasada z vertikalnimi Romb deskami v odtenku Oak wood in antracit vrati', desc: 'Prezračevana fasada z vertikalnimi deskami', shade: 'Oak wood', profile: 'Romb', where: '' },
    { label: 'Pregradne stene', href: 'https://roksal.com/galerija-wpc-deske/wpc-pregradne-stene/', src: '/docs/photos/gal/pregradne-stene.webp', alt: 'Pregradna stena iz vertikalnih Kubo desk v odtenku Amazon wood', desc: 'Pregradna stena za več zasebnosti', shade: 'Amazon wood', profile: 'Kubo', where: '' },
    { label: 'Napušči', href: 'https://roksal.com/galerija-wpc-deske/napusc/', src: '/docs/photos/gal/napusci.webp', alt: 'Napušč iz polnih desk 100 v odtenku Rustic oak', desc: 'Napušč iz polne deske 100', shade: 'Rustic oak', profile: 'Polna deska 100', where: '' },
    { label: 'Stopnice', href: 'https://roksal.com/galerija-wpc-deske/wpc-stopnice/', src: '/docs/photos/gal/stopnice.webp', alt: 'Terasa s stopnicami iz terasnih desk v odtenku Oak wood', desc: 'Terasa s stopnicami na vrtu', shade: 'Oak wood', profile: 'terasna deska', where: '' },
    { label: 'Visoke grede', href: 'https://roksal.com/galerija-wpc-deske/wpc-visoke-grede/', src: '/docs/photos/gal/visoke-grede.webp', alt: 'Visoke grede iz desk 150 v odtenku Rustic walnut', desc: 'Visoke grede z rustikalnim videzom', shade: 'Rustic walnut', profile: 'Deska 150', where: '' },
  ];


  return `
    <section class="cp-lp-hero" aria-label="Roksal WoodCore – terase, ograje in fasade">
      <figure class="cp-lp-hero__media">
        <img src="/docs/photos/hero-sunrose7.webp" alt="Izvedba WoodCore WPC terase ob bazenu – Boutique Hotel Sunrose 7 v Bohinju (odtenek Rustic Oak)" width="1280" height="800" fetchpriority="high" decoding="async">
        <figcaption>Lastna izvedba · Boutique Hotel Sunrose 7, Bohinj · WoodCore® Rustic oak</figcaption>
      </figure>
      <div class="cp-lp-hero__copy">
        <p class="cp-lp-kicker">Roksal d.o.o. · Kranj · 15 let pisne garancije</p>
        <h1>Terasa, ograja ali fasada po meri — izris in ponudba v 1–2 delovnih dneh</h1>
        <p class="cp-lp-lead">WoodCore® lesni kompozit brez barvanja in oljenja. Vnesite mere in izberite odtenek — mi izračunamo optimalen razrez in pripravimo ponudbo v 1–2 dneh.</p>
        <div class="cp-lp-actions">
          <a href="/izris" class="btn primary" id="cp-hero-start">Začni brezplačen izris</a>
          <a href="#cp-colors-sec" class="cp-lp-link" id="cp-hero-samples">Izberi odtenek in vzorec →</a>
          ${cpResumeDraftAvailable() ? `<a href="/izris" class="cp-lp-link" id="cp-hero-resume" style="border:1px dashed #94a3b8;padding:10px 14px;border-radius:10px">↩ Nadaljuj zadnji izris</a>` : ''}
        </div>
        <p class="cp-lp-path">Tri koraki do ponudbe: <b>izberi konstrukcijo</b> → <b>vnesi mere</b> → <b>prejmi ponudbo v 1–2 dneh</b>. Brez registracije.</p>
        <ul class="cp-lp-proof">
          <li>Brezplačen izris in vzorec po pošti</li>
          <li>Brez registracije in brez obveznosti</li>
          <li>Salon v Kranju · montaža po Sloveniji</li>
          <li><b>Več kot 9.000</b> zadovoljnih strank</li>
          <li><b>Več kot 419.000</b> vgrajenih desk WoodCore®</li>
        </ul>
      </div>
    </section>

    <ul class="cp-lp-facts" aria-label="Storitve Roksal">
      <li><b>Izris po meri</b><span>za vaš projekt</span></li>
      <li><b>15 let</b><span>pisne garancije WoodCore®</span></li>
      <li><b>Vzorec po pošti</b><span>izbranega odtenka</span></li>
      <li><b>Montaža</b><span>po Sloveniji</span></li>
    </ul>

    <div class="cp-promo-banner" role="status" aria-label="Trenutna akcija">
      <b>Osebna ponudba za vaš projekt:</b> izberite profil in odtenek WoodCore®, nato nam pošljite mere. Za trenutno veljavne akcije in dobavni rok nas pokličite. <a href="tel:${cpPhoneForCategory(_cpState.category).tel}">Pokličite za ponudbo →</a>
    </div>

    <section class="cp-lp-section" aria-label="Program izdelkov WoodCore">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Program</p>
          <h2>Izberite konstrukcijo in izrišite svoje mere</h2>
        </div>
        <p class="cp-lp-sub">Vsaka kartica odpre pregleden obrazec v 4 sklopih, brez registracije.</p>
      </div>
      <div class="cp-lp-products">
        <a href="/izris/terasa" class="cp-lp-card" data-promo-cat="deck">
          <span class="cp-lp-card__photo">
            <img src="/docs/photos/cat-terasa.webp" alt="Izvedba WPC terase WoodCore Oak wood z zaključno letvijo" width="640" height="400" loading="lazy" decoding="async">
            <span class="cp-lp-card__tag">KLASIK &amp; RUSTIC 150 × 25</span>
          </span>
          <span class="cp-lp-card__body">
            <b>WPC terase po meri</b>
            <small>Palice 4,0 + 2,2 m za minimalen odpad, skrito INOX vijačenje, protizdrsna površina za bazene in balkone.</small>
            <em>Izriši teraso →</em>
          </span>
        </a>
        <a href="/izris/ograja-precna" class="cp-lp-card" data-promo-cat="fence-horiz">
          <span class="cp-lp-card__photo">
            <img src="/docs/photos/cat-ograja-precna.webp" alt="Lomljena L-ograja WoodCore Romb Amazon wood na balkonu" width="640" height="400" loading="lazy" decoding="async">
            <span class="cp-lp-card__tag">ROMB 67 × 26 + ALU jedro</span>
          </span>
          <span class="cp-lp-card__body">
            <b>Prečne in lomljene L/U ograje</b>
            <small>Ravna, L ali U postavitev z vrati; ALU ojačitev preprečuje krivljenje do 1,8 m.</small>
            <em>Izriši prečno ograjo →</em>
          </span>
        </a>
        <a href="/izris/ograja-pokoncna" class="cp-lp-card" data-promo-cat="fence-vert">
          <span class="cp-lp-card__photo">
            <img src="/docs/photos/cat-ograja-pokoncna.webp" alt="Pokončna ograja WoodCore Polna deska 100 v odtenku Rustic oak" width="640" height="400" loading="lazy" decoding="async">
            <span class="cp-lp-card__tag">POLNA DESKA 100 / 128</span>
          </span>
          <span class="cp-lp-card__body">
            <b>Pokončne ograje in vrata</b>
            <small>Masivni polni profili brez votlih komor, enako obdelani z obeh strani, z ALU ročajem in vrati po meri.</small>
            <em>Izriši pokončno ograjo →</em>
          </span>
        </a>
        <a href="/izris/fasada" class="cp-lp-card" data-promo-cat="facade">
          <span class="cp-lp-card__photo">
            <img src="/docs/photos/cat-fasada.webp" alt="Prezračevana fasada WoodCore Kubo in stropni opaž Romb v odtenku Rustic walnut" width="640" height="400" loading="lazy" decoding="async">
            <span class="cp-lp-card__tag">KUBO 80 × 42 &amp; napušči</span>
          </span>
          <span class="cp-lp-card__body">
            <b>Prezračevane fasade in stropi</b>
            <small>Arhitekturni 3D profili z ALU ojačitvijo za fasade, nadstreške in stropne opaže brez vzdrževanja.</small>
            <em>Izriši fasado →</em>
          </span>
        </a>
      </div>
    </section>

    <section class="cp-lp-section" id="cp-colors-sec" aria-label="Barvna lestvica in vzorci WoodCore">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Odtenki</p>
          <h2>Osem odtenkov WoodCore® — 5 KLASIK, 2 RUSTIK in White</h2>
        </div>
        <p class="cp-lp-sub">Izbira odtenka predizpolni barvo v izrisu in doda brezplačen fizični vzorec po pošti. White je na voljo samo za pokončno POLNO DESKO-100, zato odpre izris pokončne ograje.</p>
      </div>
      <div class="cp-lp-colors">
        ${WOODCORE_COLORS.map((c) => `
          <a href="/izris/${c.fenceOnly ? 'ograja-pokoncna' : 'terasa'}?barva=${encodeURIComponent(c.id)}&vzorec=1" class="cp-lp-color" data-promo-sample-col="${esc(c.id)}" data-promo-sample-cat="${c.fenceOnly ? 'fence-vert' : 'deck'}" aria-label="Izriši v odtenku ${esc(c.name)} in naroči brezplačen vzorec">
            <span class="cp-lp-color__photo">
              <img src="${esc(c.photo || '')}" alt="WoodCore ${esc(c.name)} – ${c.fenceOnly ? 'polna deska-100, prerez brez komor' : 'terasna deska, prerez s komorami'}" width="720" height="389" loading="lazy" decoding="async">
            </span>
            <span class="cp-lp-color__body">
              <span class="cp-lp-color__family">${esc(c.family || 'WoodCore')}</span>
              <b>${esc(c.name)}</b>
              <small>${esc(c.note || '')}</small>
            </span>
            <span class="cp-lp-color__cta">Izris + vzorec <span aria-hidden="true">→</span></span>
          </a>
        `).join('')}
      </div>
    </section>

    <section class="cp-lp-material" aria-label="O materialu WoodCore">
      <figure class="cp-lp-material__media">
        <img src="/docs/photos/ref/ref-material.webp" alt="Makro posnetek površine in profila WoodCore WPC deske" width="1280" height="720" loading="lazy" decoding="async">
      </figure>
      <div class="cp-lp-material__copy">
        <p class="cp-lp-eyebrow">Material</p>
        <h2>Leseni videz, ki ga ni treba negovati</h2>
        <p>WoodCore® je kompozit bambusovih vlaken in reciklirane plastike. Ne sivi, ne poka, se ne drobi in ne potrebuje olja ali laka — dovolj je občasno čiščenje z vodo.</p>
        <ul class="cp-lp-material__list">
          <li><b>60 %</b><span>bambusova vlakna</span></li>
          <li><b>30 %</b><span>recikliran HDPE</span></li>
          <li><b>10 %</b><span>aditivi za UV in barvo</span></li>
          <li><b>15 let</b><span>pisne garancije</span></li>
        </ul>
        <p style="margin-top:10px;font-size:12.5px"><a href="https://roksal.com/tehnicna-dokumentacija/" target="_blank" rel="noopener" class="cp-lp-outlink">Tehnična dokumentacija in pogoji garancije (PDF) ↗</a></p>
      </div>
    </section>

    <section class="cp-lp-section" aria-label="Izvedbe Roksal">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Reference</p>
          <h2>Izvedbe, ki jih lahko vidite v živo</h2>
        </div>
        <a class="cp-lp-outlink" href="https://roksal.com/galerija-wpc-deske/terase/" target="_blank" rel="noopener">Celotna galerija teras ↗</a>
      </div>
      <ul class="cp-lp-refs">
        ${REFS.map((r) => `
          <li>
            <figure>
              <img src="${r.src}" alt="${esc(r.alt)}" width="1280" height="800" loading="lazy" decoding="async">
              <figcaption>${esc(r.cap)}</figcaption>
            </figure>
          </li>
        `).join('')}
      </ul>
    </section>

    <section class="cp-lp-section" aria-label="Potek od izrisa do montaže">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Postopek</p>
          <h2>Od vaših mer do izvedbe v štirih korakih</h2>
        </div>
        <p class="cp-lp-sub">Brez obveznosti in brez registracije.</p>
      </div>
      <ol class="cp-lp-steps">
        <li><span class="cp-lp-steps__n">1</span><b>Spletni izris</b><span>Izberete obliko (ravna, L ali U), vpišete približne mere ter želena vrata ali obstoječe stebričke.</span></li>
        <li><span class="cp-lp-steps__n">2</span><b>Vzorec na dom</b><span>Označite odtenek WoodCore® in vzorec vam iz salona v Kranju pošljemo po pošti skupaj s ponudbo.</span></li>
        <li><span class="cp-lp-steps__n">3</span><b>Ponudba v 1–2 dneh</b><span>Svetovalec izračuna optimalno kombinacijo palic z najmanjšim odpadom in pripravi točno ponudbo.</span></li>
        <li><span class="cp-lp-steps__n">4</span><b>Izmera in montaža</b><span>Naša ekipa opravi kontrolno izmero na objektu, razrez in vgradnjo s 15-letno garancijo.</span></li>
      </ol>
    </section>

    <section class="cp-lp-section cp-lp-salon" id="cp-salon-footer" aria-label="Mnenja naročnikov in podatki podjetja">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Zaupanje</p>
          <h2>Preverjeno na domovih, hotelih in gostinskih terasah</h2>
        </div>
        <p class="cp-lp-sub">Izkušnje naročnikov po več letih uporabe.</p>
      </div>
      <div class="cp-lp-reviews">
        ${ROKSAL_REVIEWS.map((rv) => `
          <blockquote>
            <p>»${esc(rv.quote)}«</p>
            <footer><b>${esc(rv.who)}</b> · <span>${esc(rv.where)}</span></footer>
          </blockquote>
        `).join('')}
      </div>

    <section class="cp-lp-section" aria-label="Pogosta vprašanja">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">FAQ</p>
          <h2>Pogosta vprašanja o WoodCore®</h2>
        </div>
        <p class="cp-lp-sub">Odgovori na najpogostejša vprašanja o materialu, montaži in garanciji.</p>
      </div>
      <div class="cp-faq">
        <details><summary>Ali WoodCore® potrebuje barvanje ali oljenje?</summary><p>Ne. WoodCore® je kompozit (60 % bambusova vlakna + 30 % recikliran HDPE + 10 % aditivi) z vgrajeno barvo. Ne potrebuje barvanja, oljenja ali impregnacije. V prvem letu barva enakomerno posvetli za 5–10 %, nato ostane stabilna.</p></details>
        <details><summary>Pri kateri temperaturi je dovoljena montaža?</summary><p>Montaža ni primerna pod +5 °C. Pri nižjih temperaturah se material krči, kar lahko vpliva na dilatacije in dolgoročno stabilnost.</p></details>
        <details><summary>Kako čistim teraso ali ograjo?</summary><p>Redno čiščenje z vodo do 60 barov (visokotlačni čistilec z razpršilno konico). Ne uporabljajte abrazivnih sredstev. Za trdovratne madeže uporabite blago detergentno raztopino in mehko krtačo.</p></details>
        <details><summary>Kako shranjujem deske pred montažo?</summary><p>V suhem, zračnem prostoru, zaščitene pred direktnim soncem in vlago. Deske naj bodo podprte po celotni dolžini, da se ne ukrivijo.</p></details>
        <details><summary>Kaj krije 15-letna garancija?</summary><p>WoodCore® ima 15-letno pisno garancijo na strukturno integriteto in stabilnost barve (ob upoštevanju montažnih navodil). Garancija zahteva kontrolno izmero in primopredajni zapisnik ob zaključku montaže.</p></details>
        <details><summary>Ali dostavljate po Sloveniji?</summary><p>Da. Dostava po Sloveniji z izračunom cene po naslovu in teži. Osebni prevzem je možen v salonu Savska loka 21, Kranj. Za natančno ceno dostave nas kontaktirajte.</p></details>
        <details><summary>Kako dobim vzorec odtenka?</summary><p>Označite želeni odtenek v konfiguratorju in oddajte povpraševanje — vzorec vam brezplačno pošljemo po pošti skupaj s ponudbo. Ogled v živo je možen v salonu v Kranju.</p></details>
      </div>
    </section>

    <section class="cp-lp-section" aria-label="E-novice">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">E-novice</p>
          <h2>Novice in akcije</h2>
        </div>
        <p class="cp-lp-sub">Prijavite se na e-novice Roksal in bodite obveščeni o akcijah in delovnem času.</p>
      </div>
      <form class="cp-newsletter" id="cp-newsletter-form" novalidate>
        <label class="grow">E-poštni naslov
          <input type="email" id="cp-nl-email" placeholder="vas@email.si" aria-label="E-poštni naslov za e-novice" aria-describedby="cp-nl-error" required>
        </label>
        <label class="cp-nl-consent" for="cp-nl-consent"><input type="checkbox" id="cp-nl-consent" aria-describedby="cp-nl-error" required><span><b>Obvezno soglasje:</b> Izrecno soglašam, da Roksal d.o.o. moj e-poštni naslov uporablja za pošiljanje e-novic in ponudb. Privolitev lahko kadarkoli prekličem. <a href="/zasebnost" target="_blank" rel="noopener">Obvestilo o zasebnosti</a>.</span></label>
        <div class="cp-nl-error cp-field-err" id="cp-nl-error" role="alert" aria-live="polite"></div>
        <button type="submit" class="btn" id="cp-nl-btn">Prijavi se</button>
      </form>
      <div id="cp-nl-status" class="muted" style="font-size:12px;margin-top:6px" aria-live="polite"></div>
    </section>

    <section class="cp-lp-section" aria-label="Podizvajalci in poslovni partnerji">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Sodelovanje</p>
          <h2>Podizvajalci in poslovni partnerji</h2>
        </div>
        <p class="cp-lp-sub">Iščemo montažne ekipe po Sloveniji. Pošljite predstavitev ali se prijavite spodaj.</p>
      </div>
      <p class="muted" style="font-size:13px;margin:0 0 4px">Iščemo podizvajalce in montažne ekipe: <a href="mailto:info@roksal.com?subject=Podizvajalec%20Roksal">pošljite nam svojo predstavitev</a> ali <button type="button" class="btn small" id="cp-contractor-open">Prijava podizvajalca →</button>. Poslovni partnerji in distributerji: <a href="mailto:info@roksal.com?subject=Poslovno%20partnerstvo">kontaktirajte nas</a>.</p>
      <div id="cp-contractor-form" hidden style="margin-top:10px;padding:12px;border:1.5px solid var(--v2-line,#e2e8f0);border-radius:10px;background:var(--v2-surface-2,#f8fafc)">
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <label class="grow">Ime in priimek * <input id="cp-ctr-name" placeholder="npr. Janez Novak"></label>
          <label class="grow">Podjetje <input id="cp-ctr-company" placeholder="npr. Monterstvo d.o.o."></label>
        </div>
        <div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">
          <label class="grow">Telefon * <input id="cp-ctr-phone" type="tel" placeholder="041 123 456"></label>
          <label class="grow">E-pošta <input id="cp-ctr-email" type="email" placeholder="info@podjetje.si"></label>
        </div>
        <div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">
          <label class="grow">Regija delovanja <input id="cp-ctr-region" placeholder="npr. Gorenjska"></label>
        </div>
        <label style="display:block;margin-top:8px">Opis izkušenj / referenc
          <textarea id="cp-ctr-note" rows="2" placeholder="npr. Montaža teras in ograj, 5 let izkušenj ..."></textarea>
        </label>
        <div class="row" style="margin-top:10px;gap:8px;align-items:center">
          <button type="button" class="btn small" id="cp-ctr-submit">Pošlji prijavo</button>
          <button type="button" class="btn small" id="cp-ctr-cancel">Prekliči</button>
          <span id="cp-ctr-status" class="muted" style="font-size:12px" aria-live="polite"></span>
        </div>
      </div>
    </section>

    <section class="cp-lp-section" aria-label="Galerija WoodCore">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Galerija</p>
          <h2>Realne izvedbe po kategorijah</h2>
        </div>
        <p class="cp-lp-sub">Osem kategorij iz Roksalove galerije izvedb. Ob vsaki fotografiji navajamo odtenek in vir, projekt oziroma lokacijo pa, kadar je dokumentirana.</p>
      </div>
      <ul class="cp-lp-gal">
        ${CP_GALLERY.map((g) => `
          <li>
            <a class="cp-lp-gal__card" href="${g.href}" target="_blank" rel="noopener">
              <figure>
                <img src="${g.src}" alt="${esc(g.alt)}" width="900" height="675" loading="lazy" decoding="async">
                <figcaption>
                  <b>${esc(g.label)}</b>
                  <span class="cp-lp-gal__desc">${esc(g.desc)}</span>
                  <span class="cp-lp-gal__meta">Odtenek ${esc(g.shade)} · ${esc(g.profile)}${g.where ? ` · ${esc(g.where)}` : ''}</span>
                  <span class="cp-lp-gal__src">Foto: Roksal galerija ↗</span>
                </figcaption>
              </figure>
            </a>
          </li>
        `).join('')}
      </ul>
    </section>

    <section class="cp-lp-section" aria-label="Več aplikacij WoodCore">
      <div class="cp-lp-head">
        <div>
          <p class="cp-lp-eyebrow">Več aplikacij</p>
          <h2>WoodCore® tudi za stopnice, visoke grede, klopi in vrtno pohištvo</h2>
        </div>
        <p class="cp-lp-sub">Izrišite stopnice v konfiguratorju; za ostale aplikacije nam pošljite mere in pripravili bomo individualno ponudbo.</p>
      </div>
      <div class="cp-lp-apps">
        ${[['Stopnice zunanje','/izris?modul=stopnice'],['Visoke grede','mailto:info@roksal.com?subject=Visoke%20grede%20WoodCore'],['Vrtne ute in nadstreški','mailto:info@roksal.com?subject=Vrtne%20ute%20WoodCore'],['Letne kuhinje','mailto:info@roksal.com?subject=Letne%20kuhinje%20WoodCore'],['Klopi in mize','mailto:info@roksal.com?subject=Klopi%20in%20mize%20WoodCore']].map(([label, href]) => `
          <a href="${href}" class="cp-lp-app">${esc(label)} →</a>
        `).join('')}
      </div>
    </section>

      <div class="cp-lp-cta">
        <div>
          <h2>Najprej brezplačno izmerimo in izrišemo — šele nato se odločite.</h2>
          <p>Ponudba v 1–2 delovnih dneh, brez obveznosti. Vzorec odtenka pošljemo po pošti.</p>
        </div>
        <div class="cp-lp-cta__actions">
          <a href="/izris" class="cp-lp-cta__btn">Konfigurator: izračunaj ceno →</a>
          <a href="tel:+38664123020" class="cp-lp-cta__tel cp-lp-cta__tel--deck" aria-label="Pokličite za terase 064 123 020">📞 Terase 064 123 020</a>
          <a href="tel:+38664123030" class="cp-lp-cta__tel cp-lp-cta__tel--fence" aria-label="Pokličite za ograje 064 123 030">📞 Ograje 064 123 030</a>
          <a href="tel:+38664120969" class="cp-lp-cta__tel" aria-label="Pokličite za fasade 064 120 969">📞 Fasade 064 120 969</a>
        </div>
      </div>

      ${renderLegalFooterHTML(true)}
    </section>
    </div>
  `;
}

function renderUnknownCategoryHTML(slug) {
  return `
    <section class="cp-quote-box" aria-labelledby="cp-unknown-category-title">
      <h1 id="cp-unknown-category-title" style="margin:0 0 8px;font-size:22px">Tega izrisa nismo našli</h1>
      <p class="muted">Kategorija »${esc(slug)}« ni na voljo. Izberite eno od podprtih konstrukcij ali nas kontaktirajte za individualno ponudbo.</p>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:16px">
        <a class="btn primary" href="/izris">Izberi konstrukcijo →</a>
        <a class="btn" href="mailto:info@roksal.com?subject=Povpra%C5%A1evanje%20za%20WPC%20konstrukcijo">Piši nam</a>
      </div>
    </section>`;
}

// --- Stopnice: živ preračun višine stopnice, priporočene globine in prerez ---
//
// Vzorec: stranka vpiše širino, število stopnic in skupno višino, portal pa
// sproti pokaže:
//  - višino posamezne stopnice (h = skupna višina / število stopnic) z barvno
//    oznako ergonomskega razpona 150–200 mm (zunaj razpona opozori, ne blokira),
//  - priporočeno globino nastopne ploskve iz izbranega profila:
//    2 × polna deska + 5 mm fuga (npr. Polna deska 128 mm -> 261 mm),
//  - čist SVG stranski prerez, ki se odzove na vsak vnos.
// Isti izračun gre tudi v opombo oddanega povpraševanja POV-..., da svetovalec
// v Pisarni takoj vidi, s katerimi številkami je stranka računala.
const CP_STAIRS_DEFAULT_PROFILE = 'wc-polna-128';
const CP_STAIRS_WIDTH_FALLBACK = { 'wc-polna-128': 128, 'wc-polna-100': 100, 'wc-klasik-4000': 150 };
const CP_STAIRS_RISER_MIN = 150;
const CP_STAIRS_RISER_MAX = 200;

function cpStairsBoardWidth(profileId) {
  const p = profileById(profileId) || {};
  return Number(p.boardWidth) || CP_STAIRS_WIDTH_FALLBACK[profileId] || 150;
}

function cpStairsCalc(vals) {
  const v = vals && typeof vals === 'object' ? vals : {};
  const heightMm = Number(v.heightMm) || 0;
  const stepCount = Math.round(Number(v.stepCount) || 0);
  const profileId = v.profileId || CP_STAIRS_DEFAULT_PROFILE;
  const boardWidth = cpStairsBoardWidth(profileId);
  const depthMm = Math.round(2 * boardWidth + 5);
  const hasRiser = heightMm > 0 && stepCount >= 1;
  const riserMm = hasRiser ? heightMm / stepCount : 0;
  const riserTxt = hasRiser ? riserMm.toFixed(1).replace('.', ',') : '—';
  const status = !hasRiser ? 'na'
    : riserMm < CP_STAIRS_RISER_MIN ? 'low'
    : riserMm > CP_STAIRS_RISER_MAX ? 'high' : 'ok';
  return { heightMm, stepCount, profileId, boardWidth, depthMm, hasRiser, riserMm, riserTxt, status };
}

function cpStairsSideSVG(calc, colorHex) {
  const W = 400, H = 250;
  const requestedN = Math.max(1, Math.round(calc.stepCount || 0));
  const n = Math.min(60, requestedN);
  const riser = calc.hasRiser ? calc.riserMm : 180;
  const tread = calc.depthMm;
  const sample = !calc.hasRiser;
  const runMm = n * tread;
  const totalH = calc.hasRiser ? calc.heightMm : n * riser;
  const padL = 46, padR = 34, padT = 48, padB = 48;
  const k = Math.min((W - padL - padR) / Math.max(1, runMm), (H - padT - padB) / Math.max(1, totalH));
  const x0 = padL;
  const yBase = H - padB;
  const pts = [`${x0.toFixed(1)},${yBase.toFixed(1)}`];
  for (let i = 1; i <= n; i++) {
    const xa = x0 + (i - 1) * tread * k;
    const xb = x0 + i * tread * k;
    const y = yBase - i * riser * k;
    pts.push(`${xa.toFixed(1)},${y.toFixed(1)}`);
    pts.push(`${xb.toFixed(1)},${y.toFixed(1)}`);
  }
  const xEnd = x0 + runMm * k;
  const yTop = yBase - totalH * k;
  const fill = sample ? '#64748b' : (colorHex || '#8b6642');
  const riserColor = calc.status === 'ok' ? '#4ade80'
    : calc.status === 'low' || calc.status === 'high' ? '#fbbf24' : '#94a3b8';
  const statusShort = calc.status === 'ok' ? 'v razponu 150–200 mm'
    : calc.status === 'low' ? 'pod 150 mm'
    : calc.status === 'high' ? 'nad 200 mm' : 'vpišite mere';
  const midY = (yTop + yBase) / 2;
  const label = sample
    ? `Stranski prerez stopnic – vzorčni prikaz (${n} stopnic)`
    : `Stranski prerez stopnic: ${n}${requestedN > 60 ? ` od ${requestedN} (prikazanih največ 60)` : ''} stopnic, višina stopnice ${calc.riserTxt} mm, priporočena globina ${tread} mm`;
  return cpViewFrame(`
    <g stroke="#64748b" stroke-width="1.2" stroke-dasharray="4 3">
      <line x1="14" y1="${yBase.toFixed(1)}" x2="${W - 12}" y2="${yBase.toFixed(1)}"/>
    </g>
    <g stroke="#7dd3fc" stroke-width="1" fill="none" opacity=".85">
      <line x1="${(x0 - 14).toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${(x0 - 14).toFixed(1)}" y2="${yBase.toFixed(1)}"/>
      <line x1="${(x0 - 18).toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${(x0 - 10).toFixed(1)}" y2="${yTop.toFixed(1)}"/>
      <line x1="${(x0 - 18).toFixed(1)}" y1="${yBase.toFixed(1)}" x2="${(x0 - 10).toFixed(1)}" y2="${yBase.toFixed(1)}"/>
      <line x1="${x0.toFixed(1)}" y1="${(yBase + 14).toFixed(1)}" x2="${(x0 + tread * k).toFixed(1)}" y2="${(yBase + 14).toFixed(1)}"/>
      <line x1="${x0.toFixed(1)}" y1="${(yBase + 10).toFixed(1)}" x2="${x0.toFixed(1)}" y2="${(yBase + 18).toFixed(1)}"/>
      <line x1="${(x0 + tread * k).toFixed(1)}" y1="${(yBase + 10).toFixed(1)}" x2="${(x0 + tread * k).toFixed(1)}" y2="${(yBase + 18).toFixed(1)}"/>
    </g>
    <polygon points="${pts.join(' ')} ${xEnd.toFixed(1)},${yBase.toFixed(1)}"
      fill="${fill}" fill-opacity="${sample ? '0.35' : '0.9'}"
      stroke="${sample ? '#94a3b8' : '#e2e8f0'}" stroke-width="1.4"
      stroke-dasharray="${sample ? '5 3' : 'none'}" stroke-linejoin="round"/>
    <text x="${(x0 - 22).toFixed(1)}" y="${midY.toFixed(1)}" fill="#7dd3fc" font-size="11" text-anchor="middle"
      font-family="system-ui,sans-serif" transform="rotate(-90 ${(x0 - 22).toFixed(1)} ${midY.toFixed(1)})">${Math.round(totalH)} mm</text>
    <text x="16" y="20" fill="#cbd5e1" font-size="11" font-family="system-ui,sans-serif">Stranski prerez · ${n}${requestedN > 60 ? ` od ${requestedN} (omejeno na 60)` : ''} stopnic</text>
    <text x="16" y="36" fill="${riserColor}" font-size="11" font-weight="700" font-family="system-ui,sans-serif">h = ${calc.riserTxt} mm · ${statusShort}</text>
    <text x="${(x0 + (tread * k) / 2).toFixed(1)}" y="${(yBase + 33).toFixed(1)}" fill="#7dd3fc" font-size="10.5" text-anchor="middle"
      font-family="system-ui,sans-serif">g = ${tread} mm</text>
  `, label);
}

function cpStairsCalcInner(vals) {
  const c = cpStairsCalc(vals);
  const col = woodcoreColorById(vals && vals.color) || {};
  const statusMsg = c.status === 'ok'
    ? `V ergonomskem razponu ${CP_STAIRS_RISER_MIN}–${CP_STAIRS_RISER_MAX} mm.`
    : c.status === 'low'
      ? `Pod ${CP_STAIRS_RISER_MIN} mm – za to višino je stopnic preveč.`
      : c.status === 'high'
        ? `Nad ${CP_STAIRS_RISER_MAX} mm – za to višino je stopnic premalo.`
        : 'Vpišite število stopnic in skupno višino.';
  return `
    <div class="cp-stairs-calc-stats" aria-live="polite">
      <div class="cp-stairs-calc-row">
        <span class="cp-stairs-calc-label">Višina stopnice</span>
        <b class="cp-stairs-calc-val is-${c.status}" id="cp-stairs-riser">${c.riserTxt}${c.hasRiser ? ' mm' : ''}</b>
        <span class="cp-stairs-calc-sub" id="cp-stairs-riser-note">${statusMsg}</span>
      </div>
      <div class="cp-stairs-calc-row">
        <span class="cp-stairs-calc-label">Priporočena globina nastopne ploskve</span>
        <b class="cp-stairs-calc-val" id="cp-stairs-depth">${c.depthMm} mm</b>
        <span class="cp-stairs-calc-sub" id="cp-stairs-depth-note">2 × polna deska ${c.boardWidth} mm + 5 mm fuga</span>
      </div>
      <p class="cp-stairs-calc-note">Izračun je orientacijski: višina stopnice = skupna višina ÷ število stopnic, globina pa 2 × širina deske izbranega profila + 5 mm fuga. Končno geometrijo potrdi svetovalec.</p>
    </div>
    <div class="cp-stairs-section" id="cp-stairs-section">${cpStairsSideSVG(c, col.hex)}</div>`;
}

function cpReadStairsDraftFromDom() {
  const v = (id) => (el(id)?.value ?? '');
  return {
    widthMm: v('cp-stairs-width'),
    stepCount: v('cp-stairs-count'),
    heightMm: v('cp-stairs-height'),
    profileId: el('cp-stairs-profile')?.value || CP_STAIRS_DEFAULT_PROFILE,
    color: el('cp-stairs-color')?.value || 'amazon-wood',
    noteRaw: v('cp-stairs-note'),
    name: v('cp-stairs-name'),
    phone: v('cp-stairs-phone'),
    email: v('cp-stairs-email'),
    loc: v('cp-stairs-loc'),
    consent: !!el('cp-stairs-consent')?.checked,
  };
}

function renderStairsInquiryHTML() {
  const sub = _cpState.stairsSubmitted;
  if (sub && sub.id) {
    return `
    <section class="cp-quote-box" aria-labelledby="cp-stairs-title">
      <h1 id="cp-stairs-title" style="margin:0 0 8px;font-size:22px">Zunanje WoodCore® stopnice</h1>
      <div class="cp-success" style="padding:18px;border:1px solid #bbf7d0;background:#f0fdf4;border-radius:14px">
        <h2 style="margin:0 0 8px;font-size:20px">Povpraševanje je oddano ✓</h2>
        <p style="margin:0 0 8px">Koda za sledenje: <b>${esc(sub.id)}</b></p>
        <p class="muted" style="margin:0">Kodo shranite. V zavihku <b>Moja ponudba</b> lahko spremljate status povpraševanja.</p>
      </div>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:16px">
        <a class="btn" href="/">Nazaj na domov</a>
        <a class="btn" href="/izris/terasa">Odpri konfigurator terase</a>
      </div>
    </section>`;
  }

  const err = _cpState.stairsError || '';
  const d = (_cpState.stairsDraft && typeof _cpState.stairsDraft === 'object') ? _cpState.stairsDraft : {};
  const selProfile = d.profileId || CP_STAIRS_DEFAULT_PROFILE;
  const selColor = d.color || 'amazon-wood';
  const profileOptions = [
    ['wc-polna-128', 'Polna deska 128 × 16 mm'],
    ['wc-polna-100', 'Polna deska 100 × 12 mm'],
    ['wc-klasik-4000', 'Klasik 150 × 25 mm'],
  ].map(([id, label]) => `<option value="${esc(id)}"${selProfile === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const colorOptions = (typeof WOODCORE_COLORS !== 'undefined' ? WOODCORE_COLORS : [])
    .filter((c) => c && c.id && c.name)
    .map((c) => `<option value="${esc(c.id)}"${selColor === c.id ? ' selected' : ''}>${esc(c.name)}</option>`)
    .join('');

  return `
    <section class="cp-quote-box" aria-labelledby="cp-stairs-title">
      <h1 id="cp-stairs-title" style="margin:0 0 8px;font-size:22px">Zunanje WoodCore® stopnice</h1>
      <p class="muted">Izpolnite približne mere stopnic. Povpraševanje oddamo v isti sistem kot ostale WoodCore® konstrukcije — prejmete kodo <b>POV-...</b> za sledenje. Za hitro svetovanje lahko pokličete tudi <a href="tel:+38664123030">064 123 030</a> (ograje/fasade/stopnice).</p>
      ${err ? `<div id="cp-stairs-err" role="alert" style="margin:12px 0;padding:10px 12px;border:1px solid #fecaca;background:#fef2f2;border-radius:10px;color:#991b1b">${esc(err)}</div>` : `<div id="cp-stairs-err" role="alert" hidden></div>`}
      <form id="cp-stairs-form" class="cp-form cp-stairs-form" novalidate style="display:grid;gap:12px;margin-top:14px;max-width:760px">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
          <label class="cp-stairs-field">Širina stopnic (mm) *
            <input id="cp-stairs-width" type="number" min="300" max="10000" step="10" placeholder="npr. 1200" required aria-required="true" aria-describedby="cp-err-stairs-width" value="${esc(d.widthMm ?? '')}">
            <span class="cp-field-err" id="cp-err-stairs-width" role="alert" aria-live="polite"></span>
          </label>
          <label class="cp-stairs-field">Število stopnic *
            <input id="cp-stairs-count" type="number" min="1" max="60" step="1" placeholder="npr. 5" required aria-required="true" aria-describedby="cp-err-stairs-count" value="${esc(d.stepCount ?? '')}">
            <span class="cp-field-err" id="cp-err-stairs-count" role="alert" aria-live="polite"></span>
          </label>
          <label class="cp-stairs-field">Skupna višina (mm) *
            <input id="cp-stairs-height" type="number" min="300" max="10000" step="10" placeholder="npr. 900" required aria-required="true" aria-describedby="cp-err-stairs-height" value="${esc(d.heightMm ?? '')}">
            <span class="cp-field-err" id="cp-err-stairs-height" role="alert" aria-live="polite"></span>
          </label>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
          <label class="cp-stairs-field">Profil
            <select id="cp-stairs-profile">${profileOptions}</select>
          </label>
          <label class="cp-stairs-field">Odtenek
            <select id="cp-stairs-color">${colorOptions || '<option value="amazon-wood">Amazon Wood</option>'}</select>
          </label>
        </div>
        <div class="cp-stairs-calc" id="cp-stairs-calc" aria-label="Izračun stopnic">${cpStairsCalcInner({ heightMm: d.heightMm, stepCount: d.stepCount, profileId: selProfile, color: selColor })}</div>
        <label class="cp-stairs-field">Opomba
          <textarea id="cp-stairs-note" rows="3" placeholder="Oblika stopnic, zaključek roba, posebnosti objekta ...">${esc(d.noteRaw || '')}</textarea>
        </label>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
          <label class="cp-stairs-field">Ime in priimek *
            <input id="cp-stairs-name" type="text" autocomplete="name" required aria-required="true" aria-describedby="cp-err-stairs-name" placeholder="Ime in priimek" value="${esc(d.name || '')}">
            <span class="cp-field-err" id="cp-err-stairs-name" role="alert" aria-live="polite"></span>
          </label>
          <label class="cp-stairs-field">Telefon *
            <input id="cp-stairs-phone" type="tel" autocomplete="tel" required aria-required="true" aria-describedby="cp-err-stairs-phone" placeholder="npr. 040 123 456" value="${esc(d.phone || '')}">
            <span class="cp-field-err" id="cp-err-stairs-phone" role="alert" aria-live="polite"></span>
          </label>
          <label class="cp-stairs-field">E-pošta
            <input id="cp-stairs-email" type="email" autocomplete="email" aria-describedby="cp-err-stairs-email" placeholder="za potrditev in ponudbo" value="${esc(d.email || '')}">
            <span class="cp-field-err" id="cp-err-stairs-email" role="alert" aria-live="polite"></span>
          </label>
          <label class="cp-stairs-field">Kraj izvedbe
            <input id="cp-stairs-loc" type="text" autocomplete="address-level2" placeholder="npr. Kranj" value="${esc(d.loc || '')}">
          </label>
        </div>
        <label class="cp-stairs-consent" style="display:flex;gap:8px;align-items:flex-start;flex-direction:row">
          <input id="cp-stairs-consent" type="checkbox" required style="margin-top:4px"${d.consent ? ' checked' : ''}>
          <span>Soglašam, da Roksal d.o.o. uporabi moje podatke za pripravo ponudbe in kontakt (GDPR/ZVOP-2). *</span>
        </label>
        <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:4px">
          <button type="submit" class="btn primary" id="cp-stairs-submit" ${_cpState.stairsSubmitting ? 'disabled' : ''} aria-busy="${_cpState.stairsSubmitting ? 'true' : 'false'}">${_cpState.stairsSubmitting ? '<span class="cp-spinner" aria-hidden="true"></span>Pošiljanje …' : 'Pošlji povpraševanje →'}</button>
          <a class="btn" href="tel:+38664123030">Pokliči 064 123 030</a>
          <a class="btn" href="/">Nazaj na domov</a>
        </div>
      </form>
    </section>`;
}


// ZAVIHKI KONFIGURATORJA
//
// Vzorec: obrazec je razdeljen na zavihke, ki jih stranka preklaplja, namesto
// na korake, skozi katere mora naprej (pregled BuildPlot3D 2026-12-13).
// Razlika za stranko: pri korakih mora priti do konca, da vidi kosovnico;
// pri zavihkih lahko pogleda karkoli, kadarkoli.
//
// NAMENOMA BREZ ZAVIHKA 'CENA'. Roksal v strankarskem portalu ne prikazuje
// cen (test 'model BREZ javnih cen'); ceno potrdi svetovalec. Zavihki so
// zato: Mere, Konstrukcija, Material in razrez, Povpraševanje.
//
// Zaporedje n je enako kot prej (1-4), da ostane zdruzljivo z wizardStep in
// data-cp-step - logika se ne spreminja, le predstavitev.
function cpWizardStepsForCategory(catId) {
  if (isFenceCategory(catId)) {
    return [
      { n: 1, id: 'system', label: 'Profil in barva', short: 'Profil', sub: 'WoodCore sistem' },
      { n: 2, id: 'mount', label: 'Konstrukcija', short: 'Konstrukcija', sub: 'stebri, teren' },
      { n: 3, id: 'shape', label: 'Postavitev', short: 'Postavitev', sub: 'oblika, vrata' },
      { n: 4, id: 'details', label: 'Povpraševanje', short: 'Povpraševanje', sub: 'povzetek, kontakt' },
    ];
  }
  return [
    { n: 1, id: 'system', label: 'Profil in barva', short: 'Profil', sub: 'WoodCore sistem' },
    { n: 2, id: 'mount', label: 'Konstrukcija', short: 'Konstrukcija', sub: 'način izvedbe' },
    { n: 3, id: 'shape', label: 'Mere', short: 'Mere', sub: 'dimenzije' },
    { n: 4, id: 'details', label: 'Povpraševanje', short: 'Povpraševanje', sub: 'povzetek, kontakt' },
  ];
}

function cpMountLabel(v) {
  return ({ concrete:'Vbetoniranje v temelje', plate:'Privijačenje na podstavek/ploščo', existing:'Obstoječi stebri/podkonstrukcija' })[v] || v;
}
function cpTerrainLabel(v) {
  return ({ flat:'Raven teren', slope:'Naklon', steps:'Stopnice/terase' })[v] || v;
}

// PRIMERJAVA DOLZIN PALIC ZA STRANKO (FAZA V6)
//
// Vzorec (pregled BuildPlot3D): "cut list in stock lengths" - stranka vidi,
// koliko odpadka pusti posamezna standardna dolzina, preden naroci.
//
// Roksal podatke ze ima (profil.stock / altStocks), a jih ni kazal. Stranka
// je videla le "Kombinacija 4,0 + 2,2 m" brez razlage, kaj to pomeni.
//
// POMEMBNO - kar sem izmeril in zaradi cesa prikaz ni le ena stevilka:
// pri 24 kosih po 6000 mm da palica 2200 mm 9,1 % odpadka, a 48 SPOJEV;
// palica 4000 mm da 25 % odpadka, a le 24 spojev. Ce bi prikazali le
// odstotek odpadka, bi stranko napeljali v resitev z veliko vidnimi spoji
// na terasi. Zato sta v tabeli VEDNO oba podatka.
//
// Vraca HTML ali '' (ce ni dveh dolzin - takrat ni cesa primerjati).
// POGLEDI: TLORIS · CELO · STRAN (FAZA V4)
//
// Vzorec: isti izris, trije pogledi, preklop z zavihki. Obstojeci 2D SVG je
// lep, a NE uposteva mer (fiksna sirina 340 px, vedno 11 vrst) - zato ni
// mogel sluziti kot tloris. Ti pogledi so merjeni: izris se prilagodi
// dejanskim merah in prikaze kote.
//
// Zakaj trije pogledi: stranka pred narocilom potrebuje tloris (koliko
// desk, kje so spoji), celo (visina, smer desk) in stran (globina, lega
// glede na tla). Brez tega mora verjeti stevilkam na besedo.
//
// Vse meritve so v mm, pretvorba v px je enotna (fit v 360 x 240 okno).
const CP_VIEW_BOX = { w: 400, h: 250, pad: 34 };

function cpViewScale(realW, realH) {
  const aw = CP_VIEW_BOX.w - CP_VIEW_BOX.pad * 2;
  const ah = CP_VIEW_BOX.h - CP_VIEW_BOX.pad * 2 - 14; // 14 px za kote
  const k = Math.min(aw / Math.max(1, realW), ah / Math.max(1, realH));
  return { k, w: realW * k, h: realH * k };
}

function cpViewFrame(inner, label) {
  const { w, h, pad } = CP_VIEW_BOX;
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="235" role="img" aria-label="${esc(label)}">
    <rect width="${w}" height="${h}" rx="12" fill="#0f172a"/>${inner}</svg>`;
}

// Kota: crta z oznako meritve v mm -> m.
function cpDimLine(x1, y1, x2, y2, mm, side = 'h') {
  const mid = side === 'h' ? (x1 + x2) / 2 : null;
  const my = side === 'h' ? y1 / 1 : null;
  const txt = (mm / 1000).toFixed(2).replace('.', ',') + ' m';
  const ox = side === 'h' ? 0 : -8;
  return `<g stroke="#7dd3fc" stroke-width="1" fill="none" opacity=".85">
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>
      <line x1="${x1}" y1="${y1 - 4}" x2="${x1}" y2="${y1 + 4}"/>
      <line x1="${x2}" y1="${y2 - 4}" x2="${x2}" y2="${y2 + 4}"/>
    </g>
    <text x="${side === 'h' ? mid : x1 + ox}" y="${side === 'h' ? my - 6 : (y1 + y2) / 2}" fill="#7dd3fc" font-size="10.5" text-anchor="${side === 'h' ? 'middle' : 'end'}" font-family="system-ui,sans-serif">${txt}</text>`;
}

// --- TLORIS: pogled od zgoraj, deske po dolzini ---
// TLORIS TERASE Z OBLIKO L/U
//
// Prej je bil tloris vedno pravokotnik - ob izbiri L oblike bi stranka videla
// pravokotnik s pravokotno povrsino, kar je zavajajoce. Tu narisemo dejansko
// obliko: deske tecejo po dolzini A, izrez je viden kot praznina.
function cpViewTlorisTerasaOblika(st, prof) {
  const L = Math.max(300, +st.lengthMm || 0);
  const W = Math.max(300, +st.widthOrHeightMm || 0);
  const B = Math.max(0, +st.sideBMm || 0);
  const C = Math.max(0, +st.sideCMm || 0);
  const shape = String(st.shape || 'I').toUpperCase();
  const bW = Number(prof.w) || Number(prof.boardWidth) || 150;
  const gap = 5;
  const { w, h } = cpViewScale(L, W);
  const x0 = (CP_VIEW_BOX.w - w) / 2;
  const y0 = (CP_VIEW_BOX.h - h) / 2 - 6;
  const sx = w / L;           // px na mm vodoravno
  const sy = h / W;           // px na mm navpicno
  const vrst = Math.max(1, Math.ceil(W / (bW + gap)));
  const vrH = h / vrst;
  // Meja oblike: pri L je izrez (L-B) x (W-B) v zgornjem desnem kotu,
  // pri U sta izreza dva. Deske, ki padejo v izrez, se ne narisejo.
  const vIzrezu = (yMm) => {
    if (shape === 'I') return false;
    if (shape === 'L') return yMm < (W - B);
    if (shape === 'U') return yMm < (W - B) || yMm < (W - C) ? false : false;
    return false;
  };
  let deske = '';
  for (let i = 0; i < vrst; i++) {
    const y = y0 + i * vrH;
    const yMm = W - (i + 0.5) * (bW + gap);   // od spodaj navzgor
    if (shape === 'L' && yMm > B) {
      // Zgornji del: le levi krak (širina B). Spodnja osnova (yMm <= B) je polna širina.
      deske += `<rect x="${x0.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, B * sx).toFixed(1)}" height="${Math.max(0.8, vrH - 0.9).toFixed(1)}" fill="url(#cpVP)"/>`;
    } else if (shape === 'U' && yMm > B) {
      // U: zgornje vrstice imajo dva kraka (levi C, desni B), spodnja osnova je polna širina.
      const gapW = L - B - C;
      if (gapW <= 0) {
        deske += `<rect x="${x0.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0.8, vrH - 0.9).toFixed(1)}" fill="url(#cpVP)"/>`;
      } else {
        deske += `<rect x="${x0.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, C * sx).toFixed(1)}" height="${Math.max(0.8, vrH - 0.9).toFixed(1)}" fill="url(#cpVP)"/>`;
        deske += `<rect x="${(x0 + w - B * sx).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, B * sx).toFixed(1)}" height="${Math.max(0.8, vrH - 0.9).toFixed(1)}" fill="url(#cpVP)"/>`;
      }
    } else {
      deske += `<rect x="${x0.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0.8, vrH - 0.9).toFixed(1)}" fill="url(#cpVP)"/>`;
    }
  }
  const label = shape === 'L'
    ? `Tloris terase L: ${(L / 1000).toFixed(2).replace('.', ',')} × ${(W / 1000).toFixed(2).replace('.', ',')} m, krak ${(B / 1000).toFixed(2).replace('.', ',')} m`
    : shape === 'U'
      ? `Tloris terase U: ${(L / 1000).toFixed(2).replace('.', ',')} × ${(W / 1000).toFixed(2).replace('.', ',')} m, kraka ${(B / 1000).toFixed(2).replace('.', ',')} in ${(C / 1000).toFixed(2).replace('.', ',')} m`
      : `Tloris terase ${(L / 1000).toFixed(2).replace('.', ',')} × ${(W / 1000).toFixed(2).replace('.', ',')} m`;
  return cpViewFrame(`
    <defs><linearGradient id="cpVP" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#c9a27a"/>
      <stop offset="55%" stop-color="#a87f56"/>
      <stop offset="100%" stop-color="#8b6642"/>
    </linearGradient></defs>
    <g>${deske}</g>
    ${cpDimLine(x0, y0 + h + 14, x0 + w, y0 + h + 14, L, 'h')}
    <g stroke="#7dd3fc" stroke-width="1" fill="none" opacity=".85">
      <line x1="${x0 - 12}" y1="${y0}" x2="${x0 - 12}" y2="${y0 + h}"/>
      <line x1="${x0 - 16}" y1="${y0}" x2="${x0 - 8}" y2="${y0}"/>
      <line x1="${x0 - 16}" y1="${y0 + h}" x2="${x0 - 8}" y2="${y0 + h}"/>
    </g>
    <text x="${x0}" y="${y0 - 8}" fill="#7dd3fc" font-size="10.5" text-anchor="start" font-family="system-ui,sans-serif">${(W / 1000).toFixed(2).replace('.', ',')} m</text>
    <text x="${CP_VIEW_BOX.w / 2}" y="16" fill="#cbd5e1" font-size="11" text-anchor="middle" font-family="system-ui,sans-serif">${vrst} vrst × ${(bW + gap)} mm${shape !== 'I' ? ` · ${shape}-oblika` : ''}</text>
  `, label);
}

function cpViewTloris(st, prof) {
  // Terasa z L/U obliko ima svoj izris - pravokotnik bi lagal o povrsini.
  if (st.category === 'deck') {
    const shape = String(st.shape || 'I').toUpperCase();
    const B = +st.sideBMm || 0;
    const C = +st.sideCMm || 0;
    if ((shape === 'L' && B >= 300) || (shape === 'U' && B >= 300 && C >= 300)) {
      return cpViewTlorisTerasaOblika(st, prof);
    }
  }
  const L = Math.max(300, +st.lengthMm || 0);
  const W = Math.max(300, +st.widthOrHeightMm || 0);
  const bW = Number(prof.w) || Number(prof.boardWidth) || 150;
  const gap = 5;
  const { k, w, h } = cpViewScale(L, W);
  const x0 = (CP_VIEW_BOX.w - w) / 2;
  const y0 = (CP_VIEW_BOX.h - h) / 2 - 6;
  const vrst = Math.max(1, Math.ceil(W / (bW + gap)));
  const vrH = h / vrst;
  let deske = '';
  for (let i = 0; i < vrst; i++) {
    const y = y0 + i * vrH;
    deske += `<rect x="${x0.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0.8, vrH - 0.9).toFixed(1)}" fill="url(#cpVP)"/>`;
    // Spoj na polovici dolzine, ce je palica krajsa od terase.
    if (L > 4000) {
      const sx = x0 + w * 0.64;
      deske += `<line x1="${sx.toFixed(1)}" y1="${y.toFixed(1)}" x2="${sx.toFixed(1)}" y2="${(y + vrH - 0.9).toFixed(1)}" stroke="#0f172a" stroke-width="1.1" opacity=".55"/>`;
    }
  }
  const label = `Tloris terase ${(L / 1000).toFixed(2).replace('.', ',')} × ${(W / 1000).toFixed(2).replace('.', ',')} m`;
  return cpViewFrame(`
    <defs><linearGradient id="cpVP" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#c9a27a"/>
      <stop offset="55%" stop-color="#a87f56"/>
      <stop offset="100%" stop-color="#8b6642"/>
    </linearGradient></defs>
    <g>${deske}</g>
    ${cpDimLine(x0, y0 + h + 14, x0 + w, y0 + h + 14, L, 'h')}
    ${`<g stroke="#7dd3fc" stroke-width="1" fill="none" opacity=".85">
      <line x1="${x0 - 12}" y1="${y0}" x2="${x0 - 12}" y2="${y0 + h}"/>
      <line x1="${x0 - 16}" y1="${y0}" x2="${x0 - 8}" y2="${y0}"/>
      <line x1="${x0 - 16}" y1="${y0 + h}" x2="${x0 - 8}" y2="${y0 + h}"/>
    </g>
    <text x="${x0}" y="${y0 - 8}" fill="#7dd3fc" font-size="10.5" text-anchor="start" font-family="system-ui,sans-serif">${(W / 1000).toFixed(2).replace('.', ',')} m</text>`}
    <text x="${CP_VIEW_BOX.w / 2}" y="16" fill="#cbd5e1" font-size="11" text-anchor="middle" font-family="system-ui,sans-serif">${vrst} vrst × ${(bW + gap)} mm</text>
  `, label);
}

// --- CELO: pogled spredaj ---
//
// POZOR: za terase je widthOrHeightMm GLOBINA, ne visina. Prej je celo
// kazalo 3,60 m kot visino, kar bi stranko zavedlo. Visina terase ni
// vnesena - zato za terase narisemo pogled spredaj s pravim visinskim
// razponom (debelina konstrukcije) in globino oznacimo loceno.
function cpViewCelo(st) {
  const L = Math.max(300, +st.lengthMm || 0);
  const rawH = Math.max(300, +st.widthOrHeightMm || 0);
  const isFenceCat = isFenceCategory(st.category);
  const H = isFenceCat ? rawH : Math.max(220, Math.min(rawH * 0.22, 620)); // terasa: nizka konstrukcija
  const globina = isFenceCat ? null : rawH;
  const { k, w, h } = cpViewScale(L, H);
  const x0 = (CP_VIEW_BOX.w - w) / 2;
  const y0 = (CP_VIEW_BOX.h - h) / 2 - 6;
  const isFence = isFenceCat;
  let fill = `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#3f3a33" stroke="#6b6459"/>`;
  if (isFence) {
    // Pokoncna ograja: navpicne lamele.
    const lam = Math.max(1, Math.round(w / 9));
    for (let i = 0; i < lam; i++) {
      fill += `<line x1="${(x0 + i * (w / lam)).toFixed(1)}" y1="${y0.toFixed(1)}" x2="${(x0 + i * (w / lam)).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="#1c1917" stroke-width="1.4" opacity=".6"/>`;
    }
  } else {
    // Terasa spredaj: vodoravna linija desk (rob) + spodnji rob.
    fill += `<line x1="${x0.toFixed(1)}" y1="${(y0 + h * 0.18).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h * 0.18).toFixed(1)}" stroke="#1c1917" stroke-width="2" opacity=".55"/>`;
  }
  const visTxt = isFenceCat ? `${(H / 1000).toFixed(2).replace('.', ',')} m` : `konstr. ${(H / 1000).toFixed(2).replace('.', ',')} m`;
  const label = isFenceCat
    ? `Celni pogled ${(L / 1000).toFixed(2).replace('.', ',')} × ${(H / 1000).toFixed(2).replace('.', ',')} m`
    : `Celni pogled dolzina ${(L / 1000).toFixed(2).replace('.', ',')} m, globina ${(globina / 1000).toFixed(2).replace('.', ',')} m`;
  return cpViewFrame(`
    <line x1="18" y1="${(y0 + h + 6).toFixed(1)}" x2="${CP_VIEW_BOX.w - 18}" y2="${(y0 + h + 6).toFixed(1)}" stroke="#64748b" stroke-width="1.4" stroke-dasharray="4 3"/>
    ${fill}
    ${cpDimLine(x0, y0 + h + 18, x0 + w, y0 + h + 18, L, 'h')}
    <g stroke="#7dd3fc" stroke-width="1" fill="none" opacity=".85">
      <line x1="${x0 - 12}" y1="${y0}" x2="${x0 - 12}" y2="${y0 + h}"/>
      <line x1="${x0 - 16}" y1="${y0}" x2="${x0 - 8}" y2="${y0}"/>
      <line x1="${x0 - 16}" y1="${y0 + h}" x2="${x0 - 8}" y2="${y0 + h}"/>
    </g>
    <text x="${x0}" y="${y0 - 8}" fill="#7dd3fc" font-size="10.5" text-anchor="start" font-family="system-ui,sans-serif">${visTxt}</text>
    <text x="${CP_VIEW_BOX.w / 2}" y="16" fill="#cbd5e1" font-size="11" text-anchor="middle" font-family="system-ui,sans-serif">${isFence ? 'pokončno' : `globina ${(globina / 1000).toFixed(2).replace('.', ',')} m · pogled s čela`}</text>
  `, label);
}

// --- STRAN: pogled s strani, globina ---
function cpViewStran(st, prof) {
  const W = Math.max(300, +st.widthOrHeightMm || 0);
  const H = Math.max(300, +st.widthOrHeightMm || 0);
  const bW = Number(prof.w) || Number(prof.boardWidth) || 150;
  const { k, w, h } = cpViewScale(W, Math.max(300, H));
  const x0 = (CP_VIEW_BOX.w - w) / 2;
  const y0 = (CP_VIEW_BOX.h - h) / 2 - 6;
  // Sirina = globina terase; debelina deske je tanka crta (graficno pretirana).
  const deb = Math.max(3, Math.min(10, h * 0.06));
  const vrst = Math.max(1, Math.ceil(W / (bW + 5)));
  let lamel = '';
  for (let i = 0; i < vrst; i++) {
    lamel += `<rect x="${x0.toFixed(1)}" y="${(y0 + (h - deb) * (i / Math.max(1, vrst - 1))).toFixed(1)}" width="${w.toFixed(1)}" height="${deb.toFixed(1)}" fill="#4a4238" stroke="#1c1917" stroke-width="0.6"/>`;
  }
  const label = `Stranski pogled globina ${(W / 1000).toFixed(2).replace('.', ',')} m`;
  return cpViewFrame(`
    <line x1="18" y1="${(y0 + h + 6).toFixed(1)}" x2="${CP_VIEW_BOX.w - 18}" y2="${(y0 + h + 6).toFixed(1)}" stroke="#64748b" stroke-width="1.4" stroke-dasharray="4 3"/>
    ${lamel}
    ${cpDimLine(x0, y0 + h + 18, x0 + w, y0 + h + 18, W, 'h')}
    <text x="${CP_VIEW_BOX.w / 2}" y="16" fill="#cbd5e1" font-size="11" text-anchor="middle" font-family="system-ui,sans-serif">${vrst} desk · debelina ${deb} px</text>
  `, label);
}

// Preklop pogledov: vrne HTML za izbrani pogled.
function cpRenderView(st, prof, mode) {
  if (mode === 'celo') return cpViewCelo(st);
  if (mode === 'stran') return cpViewStran(st, prof);
  if (mode === 'tloris') return cpViewTloris(st, prof);
  // '2d' = privzeti izris. Pri L/U terasi prikaži dejansko obliko (ne pravokotnika).
  if (st.category === 'deck') {
    const shape = String(st.shape || 'I').toUpperCase();
    const B = +st.sideBMm || 0;
    const C = +st.sideCMm || 0;
    if ((shape === 'L' && B >= 300) || (shape === 'U' && B >= 300 && C >= 300)) {
      return cpViewTlorisTerasaOblika(st, prof);
    }
  }
  return buildLiveWoodCoreSVG(st); // '2d' = obstoječi izris (pravokotna terasa)
}

// JAVNA METODOLOGIJA (FAZA V7)
//
// Vzorec: stran /methodology z javno objavljenimi formulami. Prepisujemo
// PRISTOP (povej, kako racunas, in priznaj omejitve), ne besedila.
//
// BISTVO: stran mora obranjati ZAUPANJE, ne prodajati. Zato pove tudi,
// cesa NE izracunamo (staticna presoja, beton, elektrika) in da izracun
// ni nadomestilo za projektanta. Ce bi obljubljali vec, kot znamo, bi
// stranka to odkrila na objektu.
//
// Vse stevilke so prepisane iz kode (cutplan.js, estimateCustomerPreview),
// ne izmisljene - vsaka formula ima svoj vir.
function renderMetodologijaHTML() {
  // Naslov nastavimo TUKAJ, ne le v syncPublicSeo: main.js ima "polish"
  // opazovalec, ki ob spremembi DOM-a prepise document.title, kadar meni,
  // da portal ni aktiven - in takrat je naslov ze nastavljen, a se prepise.
  // Ker se ta funkcija klice ob vsakem izrisu, je naslov vedno pravi.
  if (typeof document !== 'undefined') {
    document.title = 'Kako izračunamo material in razrez | Roksal Kranj';
  }
  const sekcija = (st, naslov, telo) => `<section class="cp-meth-sec"><h2>${st}. ${esc(naslov)}</h2>${telo}</section>`;
  return `
  <div class="cp-meth">
    <a href="/" class="cp-meth-back">← Domov</a>
    <h1>Kako izračunamo material in razrez</h1>
    <p class="cp-meth-lead">Tu so objavljene formule, po katerih Roksal izračuna količine za vašo teraso, ograjo ali fasado. Namenoma jih pokažemo: če lahko preverite številke, jim lažje zaupate. Hkrati pošteno povemo, česa izračun <b>ne</b> zajema.</p>

    ${sekcija(1, 'Površina in število vrst', `
      <p>Površina je preprosto <code>dolžina × širina</code>. Število vrst desk dobimo tako, da globino delimo s širino deske, povečano za fuga, in zaokrožimo <b>navzgor</b> (nikoli ne zaokrožujemo navzdol — manjkajoča deska ustavi delo).</p>
      <div class="cp-meth-formula">
        <div><span>Površina</span><code>A = L × W</code></div>
        <div><span>Število vrst</span><code>vrst = ⌈ W ÷ (širina deske + fuga) ⌉</code></div>
        <div><span>Fuga</span><code>5 mm</code> (terase in fasade)</div>
      </div>
      <p class="cp-meth-example"><b>Primer:</b> terasa 6,00 × 3,60 m, deska 150 mm + 5 mm fuge → <code>3600 ÷ 155 = 23,2</code> → <b>24 vrst</b>. Površina <b>21,6 m²</b>.</p>`)}

    ${sekcija(2, 'Kosi in dolžine palic', `
      <p>Vsaka vrstа je en kos, dolg kolikor je terasa. Ker so standardne palice krajše od dolgih teras, kos razdelimo na več palic — nastane <b>spoj</b>. Spoj je viden in ga je treba utemeljiti, ne skriti.</p>
      <div class="cp-meth-formula">
        <div><span>Kosov</span><code>kosi = vrst × ⌈ L ÷ dolžina palice ⌉</code></div>
        <div><span>Spojev</span><code>spoji = kosi × (⌈ L ÷ palica ⌉ − 1)</code></div>
      </div>
      <div class="cp-meth-warn">
        <b>Manj odpadka ni vedno bolje.</b> Pri terasi 6,00 × 3,60 m:
        <table class="cp-meth-table">
          <thead><tr><th>Palica</th><th>Palic</th><th>Odpad</th><th>Spojev</th></tr></thead>
          <tbody>
            <tr><td><b>2,2 m</b></td><td>72</td><td>9,1 %</td><td>48</td></tr>
            <tr><td><b>4,0 m</b></td><td>48</td><td>25 %</td><td>24</td></tr>
          </tbody>
        </table>
        Krajša palica da manj odpadka, a dvakrat več spojev na vidni površini. Zato v konfiguratorju pokažemo <b>oba podatka</b> in ne le odstotka, ki bi vas napeljal v slabšo rešitev.
      </div>`)}

    ${sekcija(3, 'Odpad in izkoristek', `
      <p>Odpad merimo kot delež naročenega materiala, ki ostane nerazrezan. V izračunu upoštevamo tudi <b>rez</b> (debelina lista žage).</p>
      <div class="cp-meth-formula">
        <div><span>Odpad</span><code>odpad % = (naročeno − izrezano) ÷ naročeno × 100</code></div>
        <div><span>Rez</span><code>4 mm</code> na vsak rez</div>
      </div>
      <p>Ostanke, ki so daljši od nastavljene meje, shranimo v skladišče ostankov in jih pri naslednjem naročilu uporabimo namesto novih palic. To zniža odpadek in ceno — zato je v razrezu vidno, koliko palic je prišlo iz ostankov.</p>`)}

    ${sekcija(4, 'Stebri, nosilci in pritrdila', `
      <p>Pri ograjah število stebrov določi razmik polj, pri terasah pa podkonstrukcija.</p>
      <div class="cp-meth-formula">
        <div><span>Stebri (ograja)</span><code>stebri = število polj + 1</code></div>
        <div><span>Razmik polj</span><code>privzeto 1800 mm</code> (nastavljivo)</div>
        <div><span>Podkonstrukcija</span><code>po meri glede na podlago</code></div>
      </div>
      <p>Število stebrov je vedno za eno večje od števila polj — prvi in zadnji steber nosita rob.</p>`)}

    ${sekcija(5, 'Česa izračun NE zajema', `
      <p>To je najpomembnejši del strani. Naš izračun je <b>količinski predračun</b>, ne statična presoja in ne projekt.</p>
      <ul class="cp-meth-list">
        <li><b>Statična nosilnost</b> — ali podkonstrukcija prenese obremenitev, določi pooblaščeni statik glede na podlago in obtežbo.</li>
        <li><b>Temeljenje</b> — globino in vrsto temeljev določi izvajalec ali statik po ogledu terena.</li>
        <li><b>Beton, elektrika, vodovod</b> — količine betona in inštalacij niso del izračuna.</li>
        <li><b>Odvodnjavanje in nagibi</b> — predlagamo jih, potrdi pa izvajalec na objektu.</li>
        <li><b>Odmiki od meje in soglasja</b> — preveri jih stranka pred naročilom.</li>
      </ul>
      <div class="cp-meth-warn">Izračun je <b>orientacijski</b>. Končne količine, razrez in ceno potrdi Roksal po pregledu mer in morebitnem ogledu. Pred izvedbo obvezno preverite mere na objektu — fotografija ali tloris nista podlaga za natančen razrez.</div>`)}

    ${sekcija(6, 'Kdo potrdi številke', `
      <p>Vsako povpraševanje pregleda človek. Če se naše številke razlikujejo od vaših mer, prejmemo opombo in skupaj ugotovimo, kje je razlika — preden se material naroči.</p>
      <div class="cp-meth-cta">
        <a href="/izris" class="btn primary">Izriši konstrukcijo →</a>
        <a href="/" class="btn">Nazaj domov</a>
      </div>
      <p class="cp-meth-foot">Roksal · WoodCore® · Savska Loka 21, 4000 Kranj · Terase <b>064 123 020</b> · Ograje in fasade <b>064 120 969</b></p>`)}
  </div>`;
}

function cpStockLengthCompareHTML(st) {
  try {
    const prof = profileById(st.profileId) || {};
    // Profil hrani dolzino v 'stock' (ne 'stockLen') - preverjeno v state.js.
    const dolzine = [...new Set([
      Number(prof.stock) || 0,
      ...(Array.isArray(prof.altStocks) ? prof.altStocks.map(Number) : []),
    ].filter((l) => Number.isFinite(l) && l >= 200))].sort((a, b) => a - b);
    if (dolzine.length < 2) return '';
    const L = Math.max(0, +st.lengthMm || 0);
    const W = Math.max(0, +st.widthOrHeightMm || 0);
    if (!L || !W) return '';
    const bW = Number(prof.w) || 150;
    const gap = 5;
    // Kosi: deske po dolzini terase => vsaka vrstica je en kos dolzine L
    const vrst = Math.max(1, Math.ceil(W / (bW + gap)));
    const kosi = Array.from({ length: vrst }, (_, i) => ({ id: 'V' + (i + 1), len: L, label: 'deska' }));
    const primerjava = compareStockLengths(kosi, { stockLens: dolzine, kerf: 4, minOffcut: 300 });
    if (!primerjava.length) return '';
    const najboljsa = primerjava[0];
    const najmanjSpojev = [...primerjava].sort((a, b) => (a.splits - b.splits) || (a.wastePct - b.wastePct))[0];
    const vrstice = primerjava.map((x) => {
      const oznake = [];
      if (x.stockLen === najboljsa.stockLen) oznake.push('<span class="cp-stock-tag manj">najmanj odpadka</span>');
      if (x.stockLen === najmanjSpojev.stockLen && x.stockLen !== najboljsa.stockLen) oznake.push('<span class="cp-stock-tag spoji">najmanj spojev</span>');
      return `<tr>
        <td><b>${(x.stockLen / 1000).toFixed(1).replace('.', ',')} m</b></td>
        <td class="num">${x.bars}</td>
        <td class="num">${String(x.wastePct).replace('.', ',')} %</td>
        <td class="num">${x.splits}</td>
        <td>${oznake.join(' ')}</td>
      </tr>`;
    }).join('');
    return `<div class="cp-stock-compare">
      <div class="cp-stock-compare-head"><b>Dolžine palic in odpadek</b></div>
      <div class="cp-stock-compare-sub">${vrst} vrst × ${(L / 1000).toFixed(2).replace('.', ',')} m. Krajše palice pomenijo manj odpadka, a več spojev — spoji so na terasi vidni.</div>
      <table class="cp-stock-table">
        <thead><tr><th scope="col">Palica</th><th scope="col">Palic</th><th scope="col">Odpad</th><th scope="col">Spojev</th><th scope="col"><span class="sr-only">Izbor</span></th></tr></thead>
        <tbody>${vrstice}</tbody>
      </table>
      <div class="cp-stock-compare-foot">Končno dolžino potrdi Roksal glede na stanje na objektu in obstoječe ostanke v skladišču.</div>
    </div>`;
  } catch (e) { return ''; }
}

function cpBuildBom(st, est) {
  const cat = CP_CATEGORIES.find((c) => c.id === st.category) || CP_CATEGORIES[0];
  const prof = profileById(st.profileId) || {};
  const col = woodcoreColorById(st.wpcColor) || { name: st.wpcColor };
  const L = Math.max(0, +st.lengthMm || 0);
  const W = Math.max(0, +st.widthOrHeightMm || 0);
  const isFence = isFenceCategory(st.category);
  const totalL = isFence ? totalFenceLengthMm(st) : L;
  const rows = [];
  const area = (totalL/1000) * (W/1000);
  if (area > 0) {
    rows.push({ name: `${prof.name || 'WoodCore profil'} – ${col.name}`, note: isFence ? `${(totalL/1000).toFixed(2).replace('.',',')} m × ${(W/1000).toFixed(2).replace('.',',')} m` : `${(L/1000).toFixed(2).replace('.',',')} m × ${(W/1000).toFixed(2).replace('.',',')} m`, qty: est.boards ? `${est.boards} kos` : 'po meri' });
  }
  if (isFence) {
    const _fi = fenceSegmentsInfo(st);
    const postSpacingMm = _fi.spacing;
    const bays = _fi.totalBays;
    const posts = st.existingPosts ? 0 : (bays + 1);
    if (st.existingPosts) rows.push({ name: 'Obstoječi stebri/podkonstrukcija', note: 'Ponovna uporaba obstoječih stebrov', qty: 'po ogledu' });
    else rows.push({ name: 'ALU/WPC stebri (sistem)', note: `Razmik cca ${postSpacingMm} mm · ${cpMountLabel(st.mountType)}`, qty: `${posts} kos` });
    if (!st.existingPosts) {
      rows.push({ name: st.mountType === 'plate' ? 'Podstavki/plošče za privijačenje' : (st.mountType === 'existing' ? 'Pritrdilni material' : 'Sidra/temeljenje stebrov'), note: cpMountLabel(st.mountType), qty: `${posts} kompletov` });
    }
    if (st.hasGate) rows.push({ name: 'Prehodna vrata', note: `Širina ${Math.round(+st.gateWidthMm||1000)} mm · enokrilna (osnova)`, qty: '1 komplet' });
    rows.push({ name: 'Zaključki, spojni in pritrdilni material', note: 'Glede na izbrani sistem in teren', qty: 'po meri' });
  } else {
    rows.push({ name: 'Podkonstrukcija/nosilci', note: st.mountType === 'existing' ? 'Obstoječa podkonstrukcija (po ogledu)' : 'Prilagojeno podlagi', qty: 'po meri' });
    rows.push({ name: 'Pritrdilni material/zaključki', note: cpMountLabel(st.mountType), qty: 'po meri' });
  }
  if (st.wantSample) rows.push({ name: 'Vzorec barve po pošti', note: col.name, qty: '1 komplet' });
  return rows;
}

// TEHNICNE KONTROLE (korak 2)
//
// Stranka prej ni videla nobene kontrole - sele svetovalec je opazil, da je
// razpon letev prevelik ali da je ograja previsoka za izbrani sistem. Zdaj
// so kontrole vidne takoj, z izmerjeno vrednostjo in priporoceno mejo.
// Meje so v js/portalkontrole.js, prepisane iz generatorjev (norme, wpcfence).
// Generator terase potrebujemo za tezo in za stevilke v 3D. Ker je modul
// velik, ga ne uvažamo na zacetku; ko je enkrat nalozan, ga obdrzimo.
// Kljuc je sestavljen iz mer, da se ob spremembi mere preracuna.
let _cpDeckGenMod = null;
let _cpDeckGenZadnji = { kljuc: '', gen: null };
function _cpDeckGen(st) {
  // Sinhroni klic ni mogoc (import je async), zato vrnemo zadnji izracun,
  // ce se mere niso spremenile. Prvi klic samo sprozi nalaganje in vrne null;
  // ob naslednji prekreslitvi je vrednost ze na voljo.
  const kljuc = [st.lengthMm, st.widthOrHeightMm, st.profileId, st.wpcColor, st.shape, st.sideBMm, st.sideCMm].join('|');
  if (_cpDeckGenZadnji.kljuc === kljuc && _cpDeckGenZadnji.gen) return _cpDeckGenZadnji.gen;
  void (async () => {
    try {
      if (!_cpDeckGenMod) _cpDeckGenMod = await import('./deck.js');
      const gL = Math.max(1000, +st.lengthMm || 6000);
      const gW = Math.max(800, +st.widthOrHeightMm || 3600);
      const gPoly = cpDeckPolygon({
        lengthMm: gL, widthOrHeightMm: gW, shape: st.shape,
        sideBMm: st.sideBMm, sideCMm: st.sideCMm,
      });
      const hasNotchedShape = gPoly.length > 4;
      const g = _cpDeckGenMod.deckGeometry({
        name: 'Kontrole', mode: hasNotchedShape ? 'poly' : 'rect',
        poly: hasNotchedShape ? gPoly : undefined,
        length: gL,
        width: gW,
        boardProfile: st.profileId || 'wc-klasik-4000',
        wpcColor: st.wpcColor || 'amazon-wood',
        gap: 5, stock: (profileById(st.profileId) || {}).stock || 4000,
        height: 150, heightMax: 150, fascia: true, slopePct: 1.5, wallGap: 10,
      });
      _cpDeckGenZadnji = { kljuc, gen: g };
      if (g) renderCustomerPortal();
    } catch (e) { /* tiho */ }
  })();
  return _cpDeckGenZadnji.gen && _cpDeckGenZadnji.kljuc === kljuc ? _cpDeckGenZadnji.gen : null;
}
function _cpDeckGenCache() { return null; }

function cpKontroleHTML(st, catId) {
  const dimsOk = cpDimsComplete(st);
  if (!dimsOk) {
    return `<div class="cp-checks" id="cp-checks">
      <div class="cp-checks-head"><b>Tehnične kontrole</b><span class="cp-checks-badge">po vnosu mer</span></div>
      <p class="cp-checks-hint">Ko vpišete mere, tu preverimo razpon, reže, višine in težo — z izmerjeno vrednostjo in priporočeno mejo.</p>
    </div>`;
  }
  let izracun = {};
  let teza = { kg: 0 };
  try {
    if (catId === 'deck') {
      izracun = { ...DECK_PRIVZETO };
      // Tezo vzamemo iz GENERATORJA, ne iz lastne formule. Prej je bila tu
      // druga formula in je dala 744 kg, generator pa 769 - dve stevilki za
      // isti objekt. Generator se uvozi dinamicno (velik modul, ne sme v
      // zacetni svezenj) in ima sinhrono obliko, ker je bil ze nalozan za 3D.
      try {
        const g = _cpDeckGenCache(st) || _cpDeckGen(st);
        if (g && g.summary) izracun.tezaKg = tezaTerase(g.summary, profileById).kg;
      } catch (e) { /* brez teze - kontrole ostanejo */ }
    } else if (isFenceCategory(catId) || catId === 'carport' || catId === 'partition') {
      const fi = fenceSegmentsInfo(st);
      izracun = { postSpacingMm: fi.spacing, stebri: fi.totalBays + 1 };
      teza = tezaOgraje(st, profileById, totalFenceLengthMm(st));
      izracun.tezaKg = teza.kg;
    }
  } catch (e) {
    izracun = {};
  }
  const res = kontroleZaKategorijo(catId, st, izracun);
  if (!res.kontrole.length) return '';
  const vseOk = res.opozoril === 0;
  // Stejemo le opozorila, ki izhajajo iz VNESENIH vrednosti. Privzete
  // vrednosti ne morejo biti "v redu" ali "slabo" - so le informacija.
  const izVnosov = res.kontrole.filter((x) => !x.ok && !x.privzeto).length;
  const vrstice = res.kontrole.map((x) => `<div class="cp-check ${x.ok ? 'ok' : 'warn'}${x.informativno ? ' info' : ''}">
      <span class="cp-check-ic" aria-hidden="true">${x.ok ? '✓' : '!'}</span>
      <span class="cp-check-body">
        <b>${esc(x.oznaka)}: ${esc(x.prikaz != null ? String(x.prikaz) : String(x.vrednost))} ${esc(x.enota)}</b>${x.privzeto ? ' <span class="cp-check-def" title="Portal te vrednosti ne sprasuje – uporabljena je priporocena vrednost izvajalca">privzeto</span>' : ''}
        <small>${x.meja.lo !== 0 || x.meja.hi !== Infinity ? `priporočeno ${x.meja.lo}–${x.meja.hi === Infinity ? '∞' : x.meja.hi} ${esc(x.enota)} · ` : ''}${esc(x.opis)}</small>
      </span>
    </div>`).join('');
  return `<div class="cp-checks" id="cp-checks">
    <div class="cp-checks-head">
      <b>Tehnične kontrole</b>
      <span class="cp-checks-badge ${vseOk ? 'ok' : 'warn'}">${vseOk ? 'vse v mejah' : izVnosov + ' za preveriti'}</span>
    </div>
    ${vrstice}
    <p class="cp-checks-hint">Označene <b>privzeto</b> so priporočene vrednosti izvajalca (portal jih ne sprašuje) — končne potrdi Roksal. To so geometrijske kontrole po priporočilih gradbene prakse in <b>niso statični izračun</b>. Nosilnost in pritrditve potrdi pooblaščeni inženir.</p>
  </div>`;
}

function renderConfigWizardHTML({cat, col, est, gIdent, prefillName, prefillEmail}) {
  const steps = cpWizardStepsForCategory(_cpState.category);
  const step = Math.min(4, Math.max(1, Number(_cpState.wizardStep || 1)));
  const isFence = isFenceCategory(_cpState.category);
  const resume = (!_cpState._resumeDismissed && cpResumeDraftAvailable());
  const dimsOk = cpDimsComplete(_cpState) && cpSecondDimsComplete();
  const totalL = isFence ? totalFenceLengthMm(_cpState) : (+_cpState.lengthMm || 0);
  const areaLabel = dimsOk ? `${cpPovrsinaM2(_cpState).toFixed(1).replace('.', ',')} m²` : 'Vpišite mere';
  const bom = _cpState.secondEnabled ? cpBuildBomCombined() : cpBuildBom(_cpState, est);

  const stepperHTML = `
    <nav class="cp-stepper" aria-label="Koraki konfiguratorja">
      ${steps.map(s => `<button type="button" class="cp-stepper-btn ${step===s.n?'active':''} ${step>s.n?'done':''}" data-cp-step="${s.n}" aria-current="${step===s.n?'step':'false'}">
        <span class="cp-stepper-num">${step>s.n ? '✓' : s.n}</span>
        <span class="cp-stepper-meta"><b><span class="cp-step-full">${esc(s.label)}</span><span class="cp-step-short" aria-hidden="true">${esc(s.short || s.label)}</span></b><small>${esc(s.sub)}</small></span>
      </button>`).join('')}
    </nav>`;

  const curStep = steps.find((s) => s.n === step) || steps[0];
  const nextStep = steps.find((s) => s.n === step + 1);
  const stepGuideHints = isFence
    ? {
        1: 'Izberite profil in barvo WoodCore®.',
        2: 'Izberite stebre, pritrditev in teren.',
        3: 'Izberite obliko, vnesite mere in po potrebi dodajte vrata.',
        4: 'Preverite povzetek, vpišite kontakt in pošljite povpraševanje.',
      }
    : {
        1: 'Izberite profil in barvo WoodCore®.',
        2: 'Izberite pritrditev in teren.',
        3: 'Izberite obliko in vnesite mere.',
        4: 'Preverite povzetek, vpišite kontakt in pošljite povpraševanje.',
      };
  const stepGuideHTML = `
    <div class="cp-step-guide" aria-label="Vodič po korakih">
      <span class="cp-guide-pos">Korak ${step} od 4</span>
      <b class="cp-guide-title">${esc(curStep.label)}</b>
      <span class="cp-guide-help">${esc(stepGuideHints[step] || '')}</span>
      ${nextStep ? `<span class="cp-guide-next">Sledi: <b>${nextStep.n}. ${esc(nextStep.label)}</b></span>` : '<span class="cp-guide-next">Zadnji korak</span>'}
    </div>`;

  const resumeHTML = resume ? `
    <div class="cp-resume-banner" role="status">
      <div><b>Nadaljuj zadnji izris?</b> <span class="muted">Na tej napravi je shranjen osnutek (${resume.category ? esc((CP_CATEGORIES.find(c=>c.id===resume.category)||{}).label||'izris') : 'izris'}${resume.draftSavedAt ? ', ' + new Date(resume.draftSavedAt).toLocaleDateString('sl-SI') : ''}).</span></div>
      <div class="cp-resume-actions">
        <button type="button" class="btn small primary" id="cp-resume-draft">Nadaljuj zadnji izris</button>
        <button type="button" class="btn small" id="cp-dismiss-resume">Začni novega</button>
      </div>
    </div>` : '';

  const step1 = `
    <div class="cp-cats-block">
    <div class="cp-step-label">1. Vrsta konstrukcije</div>
    <div class="cp-cats" role="radiogroup" aria-label="Vrsta konstrukcije">
      ${CP_CATEGORIES.map((c) => `<a href="/izris/${esc(c.slug)}" class="cp-cat-btn ${c.id === _cpState.category ? 'active' : ''}" data-cp-cat="${c.id}">${esc(c.label)}</a>`).join('')}
    </div>
    </div>
    <p class="cp-microcopy">To lahko kasneje spremeniš — predogled in povzetek se posodobita sproti.</p>

    <div class="cp-step-label" style="margin-top:14px">Izbira WoodCore® profila in teksture <button type="button" class="help-q" data-help-id="systems-profiles" aria-label="Pomoč: profil in tekstura" title="Pomoč">?</button></div>
    <div class="cp-prof-cards" role="radiogroup" aria-label="Vizualna izbira WoodCore profila">
      ${cat.profiles.map((pid) => {
        const info = profileShortDesc(pid);
        const photo = profileThumbPhoto(pid, _cpState.wpcColor);
        const svg = buildProfileThumbSVG(pid, col);
        const thumb = photo
          ? `<div class="cp-prof-thumb has-photo"><img class="cp-prof-photo" src="${esc(photo)}" alt="${esc(info.badge)} – pravi WoodCore profil" loading="lazy" decoding="async" data-cp-prof-photo><div class="cp-prof-svg cp-prof-svg-fallback" style="display:none" aria-hidden="true">${svg}</div></div>`
          : `<div class="cp-prof-thumb has-svg"><div class="cp-prof-svg" aria-hidden="true">${svg}</div></div>`;
        return `<button type="button" class="cp-prof-card ${pid === _cpState.profileId ? 'active' : ''}" data-cp-prof="${esc(pid)}" aria-pressed="${pid === _cpState.profileId ? 'true' : 'false'}">${thumb}<div class="cp-prof-meta"><b>${esc(info.badge)}</b><span>${esc(info.sub)}</span></div></button>`;
      }).join('')}
    </div>
    ${_cpState.category === 'deck' ? `
      <div class="cp-step-label" style="margin-top:12px">Površina deske WoodCore® <small class="muted" style="font-weight:400;font-size:12px">— izberite, katera stran deske 150 × 25 mm bo vidna</small></div>
      <div class="cp-surface-cards" role="radiogroup" aria-label="Površina deske WoodCore">
        ${cpSurfacesForProfile(_cpState.profileId).map((s2) => `<button type="button" class="cp-surface-card ${s2.id === _cpState.surface ? 'active' : ''}" data-cp-surface="${s2.id}" role="radio" aria-checked="${s2.id === _cpState.surface ? 'true' : 'false'}"><b>${esc(s2.label)}</b><small>${esc(s2.sub)}</small></button>`).join('')}
      </div>` : ''}
    <div class="sr-only"><label for="cp-profile">WoodCore® profil<select id="cp-profile" aria-label="WoodCore profil">${cat.profiles.map((pid) => { const p = profileById(pid) || { name: pid }; return `<option value="${esc(pid)}" ${pid === _cpState.profileId ? 'selected' : ''}>${esc(p.name)}</option>`; }).join('')}</select></label></div>
    <div style="margin-top:12px">
      <span style="font-size:12.5px;font-weight:600;display:block;margin-bottom:6px">Barvni odtenek WoodCore®: <b>${esc(col.name)}</b> <span class="muted" style="font-weight:400">(${esc(col.family)})</span></span>
      <div class="cp-swatches cp-swatches-labeled">
        ${WOODCORE_COLORS.filter((c) => !c.fenceOnly || _cpState.profileId === 'wc-polna-100').map((c) => `<button type="button" class="cp-swatch-tile ${c.id === _cpState.wpcColor ? 'active' : ''}" data-cp-col="${c.id}" aria-pressed="${c.id === _cpState.wpcColor ? 'true' : 'false'}" aria-label="Odtenek ${esc(c.name)}"><span class="cp-swatch" style="background-color:${c.hex};background-image:url('${c.tex || c.photo}')"></span><small>${esc(c.name)}</small></button>`).join('')}
      </div>
    </div>
    ${_cpState.secondEnabled ? `
    <div class="cp-second-summary" aria-live="polite">
      <b>✓ V ponudbi sta 2 konstrukciji</b>
      <span>Drugo konstrukcijo uredite v koraku 3.</span>
    </div>` : ''}`;

  const step2 = `
    <div class="cp-step-label">2. ${isFence ? 'Stebri in pritrditev' : 'Montaža in podlaga'} <button type="button" class="help-q" data-help-id="mounting-posts" aria-label="Pomoč: pritrditev" title="Pomoč">?</button></div>
    <p class="cp-step-help">Izberite način pritrditve. To vpliva na pripravo ponudbe in seznam materiala.</p>
    <div class="cp-mount-grid" role="radiogroup" aria-label="Način pritrditve">
      ${[
        {id:'concrete', label:'Vbetoniranje', sub:'Stebri se vbetonirajo v temelje (najbolj stabilno).'},
        {id:'plate', label:'Privijačenje na ploščo', sub:'Podstavek se privijači na betonsko ploščo/podlago.'},
        {id:'existing', label:'Obstoječa podkonstrukcija', sub:'Obstoječi stebri/podlaga – po ogledu potrdimo ustreznost.'},
      ].map(o => `<button type="button" class="cp-choice-card ${_cpState.mountType===o.id?'active':''}" data-cp-mount="${o.id}" aria-pressed="${_cpState.mountType===o.id?'true':'false'}"><b>${esc(o.label)}</b><small>${esc(o.sub)}</small></button>`).join('')}
    </div>

    ${isFence ? `
    <div class="cp-step-label" style="margin-top:14px">Steber (osnova)</div>
    <div class="cp-mount-grid" role="radiogroup" aria-label="Tip stebra">
      ${[
        {id:'alu-antracit', label:'Alu antracit', sub:'Najpogostejša izbira za WoodCore ograje.'},
        {id:'alu-blank', label:'Alu blank/srebrn', sub:'Nevtralna kovinska izvedba.'},
      ].map(o => `<button type="button" class="cp-choice-card ${_cpState.postType===o.id?'active':''}" data-cp-posttype="${o.id}" aria-pressed="${_cpState.postType===o.id?'true':'false'}"><b>${esc(o.label)}</b><small>${esc(o.sub)}</small></button>`).join('')}
      <div class="cp-choice-card" style="opacity:.85;cursor:default"><b>Po ogledu</b><small>Končni tip/višino stebrov potrdi svetovalec glede na podlago in teren.</small></div>
    </div>
    <div class="row" style="gap:14px;margin-top:12px;flex-wrap:wrap">
      <label class="chk-inline" for="cp-existing-posts"><input type="checkbox" id="cp-existing-posts" ${_cpState.existingPosts ? 'checked' : ''}> Imam že obstoječe stebričke (samo menjava desk)</label>
    </div>
    <label style="display:block;margin-top:10px;max-width:320px" for="cp-post-spacing">Razmak stebrov / širina polja (mm) <button type="button" class="help-q" data-help-id="config-fence" aria-label="Pomoč: razmik stebrov" title="Pomoč">?</button>
      <select id="cp-post-spacing">
        ${[1400,1500,1600,1800,2000,2200].map(v=>`<option value="${v}" ${(+_cpState.postSpacingMm||1800)===v?'selected':''}>${v} mm (${(v/1000).toFixed(2).replace('.',',')} m)</option>`).join('')}
      </select>
    </label>
    <p class="cp-microcopy">Vpliva na število polj in stebrov v predogledu ter povzetku materiala. Končno potrdimo po meri/ogledu.</p>` : ''}

    <div class="cp-step-label" style="margin-top:14px">Teren <button type="button" class="help-q" data-help-id="measure-height-slope" aria-label="Pomoč: teren in naklon" title="Pomoč">?</button></div>
    <p class="cp-step-help">Za točno ponudbo upoštevamo teren. V predogledu označimo izbrano situacijo.</p>
    <div class="cp-mount-grid" role="radiogroup" aria-label="Teren">
      ${[
        {id:'flat', label:'Raven teren', sub:'Brez naklona / brez stopnic.'},
        {id:'slope', label:'Naklon', sub:'Teren pada/narašča – potrebna prilagoditev po meri.'},
        {id:'steps', label:'Stopnice / terase', sub:'Več nivojev – ograja sledi stopnjenju.'},
      ].map(o => `<button type="button" class="cp-choice-card ${_cpState.terrain===o.id?'active':''}" data-cp-terrain="${o.id}" aria-pressed="${_cpState.terrain===o.id?'true':'false'}"><b>${esc(o.label)}</b><small>${esc(o.sub)}</small></button>`).join('')}
    </div>
    ${_cpState.terrain !== 'flat' ? (() => {
      const _shape = isFence ? String(_cpState.shape || 'I').toUpperCase() : 'I';
      const segs = [{k:'A', id:'cp-terrain-delta', val:_cpState.terrainDeltaMm||'', show:true},
                    {k:'B', id:'cp-terrain-delta-b', val:_cpState.terrainDeltaBMm||'', show:isFence && (_shape==='L'||_shape==='U')},
                    {k:'C', id:'cp-terrain-delta-c', val:_cpState.terrainDeltaCMm||'', show:isFence && _shape==='U'}].filter(x=>x.show);
      const label = _cpState.terrain === 'steps' ? 'Višinska razlika/stopnja (mm)' : 'Višinska razlika naklona (mm)';
      const perSeg = isFence && segs.length > 1;
      return `<div style="margin-top:10px">
        <div class="cp-step-label" style="margin-top:0;font-size:12px">${perSeg ? 'Višinska razlika po segmentih' : label}</div>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          ${segs.map(seg => `<label style="display:block;max-width:220px" for="${seg.id}">${perSeg ? `Stranica ${seg.k} (mm)` : label}<input id="${seg.id}" type="text" inputmode="decimal" class="cp-measure" data-label="Naklon/stopnica" min="0" max="5000" step="10" value="${esc(seg.val)}"></label>`).join('')}
        </div>
        <p class="cp-microcopy">${_cpState.terrain === 'steps' ? 'Za stopnice vpiši višinsko razliko posamezne stranice (orientacijsko). ' : 'Za naklon vpiši višinsko razliko posamezne stranice (orientacijsko). '}${perSeg ? 'Vsaka stranica L/U je lahko drugačna. ' : ''}Končno izmero potrdimo na ogledu.</p>
      </div>`;
    })() : ''}`;

  // Telo merilnih polj za glavno konstrukcijo (uporabljeno v razširjeni kartici).
  const primaryMeasureBody = `
    ${/* Oblika je smiselna tudi za teraso: L in U sta na vrtovih pogosta
         (terase okoli hise). Generator ju ze zna (mode: 'poly'), zato je
         izbira tu in ne le pri ograjah. */''}
    ${(isFence || _cpState.category === 'deck') ? `<div class="cp-shapes" role="radiogroup" aria-label="Oblika ${isFence ? 'ograje' : 'terase'}">${CP_SHAPES.map((sh) => `<button type="button" class="cp-shape-btn ${(_cpState.shape || 'I') === sh.id ? 'active' : ''}" data-cp-shape="${sh.id}" aria-pressed="${(_cpState.shape || 'I') === sh.id ? 'true' : 'false'}">${sh.icon}<span><b>${esc(sh.label)}</b><small>${esc(sh.sub)}</small></span></button>`).join('')}</div>` : ''}
    <div class="cp-dim-presets">
      <span class="muted">Hitra izbira okvirnih mer:</span>
      ${(cat.presets || [[4000, 3000], [6000, 3600]]).map(([pL, pW]) => `<button type="button" class="cp-preset-chip ${+_cpState.lengthMm === pL && +_cpState.widthOrHeightMm === pW ? 'active' : ''}" data-cp-preset="${pL}x${pW}">${(pL / 1000).toFixed(1).replace('.', ',')} × ${(pW / 1000).toFixed(1).replace('.', ',')} m</button>`).join('')}
      <button type="button" class="cp-chip-btn" id="cp-reset-config" title="Ponastavi mere in izbire na začetne">Ponastavi</button>
    </div>
    <div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">
      <label class="grow" for="cp-len">${isFence && (_cpState.shape === 'L' || _cpState.shape === 'U') ? 'Stranica A (mm) *' : 'Dolžina (mm) *'} ${+_cpState.lengthMm >= 300 ? `<small class="cp-m-hint">(= ${(+_cpState.lengthMm / 1000).toFixed(2).replace('.', ',')} m)</small>` : ''}
        <input id="cp-len" type="text" inputmode="decimal" class="cp-measure" data-label="Dolžina" required min="300" max="100000" step="100" value="${esc(_cpState.lengthMm)}" placeholder="npr. ${cat.defL} (${(cat.defL / 1000).toFixed(1).replace('.', ',')} m)" aria-describedby="cp-err-len">
        ${cpRangeHTML('cp-len', { min: 300, max: 20000, step: 50, value: _cpState.lengthMm, label: 'Dolžina' })}
        <span class="cp-field-err" id="cp-err-len" role="alert" aria-live="polite"></span>
      </label>
      <label class="grow" for="cp-side-b"${(isFence || _cpState.category === 'deck') && (_cpState.shape === 'L' || _cpState.shape === 'U') ? '' : ' hidden'}>Stranica B (mm) * ${+_cpState.sideBMm >= 300 ? `<small class="cp-m-hint">(= ${(+_cpState.sideBMm / 1000).toFixed(2).replace('.', ',')} m)</small>` : ''}
        <input id="cp-side-b"${(isFence || _cpState.category === 'deck') && (_cpState.shape === 'L' || _cpState.shape === 'U') ? '' : ' hidden'} type="text" inputmode="decimal" class="cp-measure" data-label="Stranica B" required min="300" max="100000" step="100" value="${esc(_cpState.sideBMm)}" placeholder="npr. 3600 (3,6 m)" aria-describedby="cp-err-side-b">
        ${cpRangeHTML('cp-side-b', { min: 300, max: 20000, step: 50, value: _cpState.sideBMm, label: 'Stranica B' })}
        <span class="cp-field-err" id="cp-err-side-b" role="alert" aria-live="polite"></span>
      </label>
      <label class="grow" for="cp-side-c"${(isFence || _cpState.category === 'deck') && _cpState.shape === 'U' ? '' : ' hidden'}>Stranica C (mm) * ${+_cpState.sideCMm >= 300 ? `<small class="cp-m-hint">(= ${(+_cpState.sideCMm / 1000).toFixed(2).replace('.', ',')} m)</small>` : ''}
        <input id="cp-side-c"${(isFence || _cpState.category === 'deck') && _cpState.shape === 'U' ? '' : ' hidden'} type="text" inputmode="decimal" class="cp-measure" data-label="Stranica C" required min="300" max="100000" step="100" value="${esc(_cpState.sideCMm)}" placeholder="npr. 5000 (5,0 m)" aria-describedby="cp-err-side-c">
        ${cpRangeHTML('cp-side-c', { min: 300, max: 20000, step: 50, value: _cpState.sideCMm, label: 'Stranica C' })}
        <span class="cp-field-err" id="cp-err-side-c" role="alert" aria-live="polite"></span>
      </label>
      <label class="grow cp-measure-label" for="cp-dim2"><span class="cp-measure-label-txt">${esc(cat.dim2)} * ${+_cpState.widthOrHeightMm >= 300 ? `<small class="cp-m-hint">(= ${(+_cpState.widthOrHeightMm / 1000).toFixed(2).replace('.', ',')} m)</small>` : ''}</span><button type="button" class="help-q cp-measure-help" data-help-id="measure-height-slope" aria-label="Pomoč: višina" title="Pomoč">?</button>
        <input id="cp-dim2" type="text" inputmode="decimal" class="cp-measure" data-label="${isFence ? 'Višina' : 'Širina'}" required min="300" max="50000" step="50" value="${esc(_cpState.widthOrHeightMm)}" placeholder="npr. ${cat.defW} (${(cat.defW / 1000).toFixed(1).replace('.', ',')} m)" aria-describedby="cp-err-dim2">
        ${cpRangeHTML('cp-dim2', { min: 300, max: 12000, step: 50, value: _cpState.widthOrHeightMm, label: isFence ? 'Višina' : 'Širina' })}
        <span class="cp-field-err" id="cp-err-dim2" role="alert" aria-live="polite"></span>
      </label>
    </div>

    <div id="cp-dim-soft-warn" class="cp-soft-warn" role="status" aria-live="polite" hidden></div>

    ${_cpState._merePredlagane && cpDimsComplete(_cpState) ? `<div class="cp-suggested-note" id="cp-suggested-note">
      <b>Predlagane mere.</b> Za hitri začetek smo vpisali tipične mere za izbrano konstrukcijo.
      Spremenite jih na svoje — izračun se posodobi sproti. Predlagane mere niso izmera na objektu.
    </div>` : ''}

    ${isFence ? (() => {
      const _info = fenceSegmentsInfo(_cpState);
      const _ps = _info.spacing;
      const _gateSeg = _info.gateSeg;
      const _gateBay = _info.gateBayInSeg;
      const segmentsHtml = totalL >= 300 ? _info.segs.map((seg) => {
        const chips = Array.from({length: seg.bays}).map((_, i) => {
          const isGate = _cpState.hasGate && _gateSeg === seg.idx && _gateBay === i;
          return `<button type="button" class="cp-field-chip ${isGate ? 'is-gate' : ''}" data-cp-bay="${i}" data-cp-seg="${seg.idx}" aria-pressed="${isGate ? 'true':'false'}" title="${isGate ? 'Klikni za odstranitev vrat' : 'Klikni za postavitev vrat na to polje'}">
            <b>P${i+1}</b><span>${(seg.bayWidths && seg.bayWidths[i]) ? seg.bayWidths[i] : seg.bayW} mm</span>${isGate ? '<em>🚪 vrata</em>' : '<em>polje</em>'}
          </button>`;
        }).join('');
        const segLabel = _info.segs.length > 1 ? `Stranica ${seg.name}` : 'Polja';
        const _d = [Math.max(0,+_cpState.terrainDeltaMm||0), Math.max(0,+_cpState.terrainDeltaBMm||0), Math.max(0,+_cpState.terrainDeltaCMm||0)][seg.idx] || 0;
        const _terrainNote = (_cpState.terrain && _cpState.terrain !== 'flat') ? ` · ${_cpState.terrain === 'steps' ? 'stopnja' : 'naklon'}${_d?` Δ${Math.round(_d)} mm`:''}` : '';
        const segHKey = ['segHeightMm','segHeightBMm','segHeightCMm'][seg.idx] || 'segHeightMm';
        const segBCKey = ['segBayCountA','segBayCountB','segBayCountC'][seg.idx] || 'segBayCountA';
        const segLenKey = ['lengthMm','sideBMm','sideCMm'][seg.idx] || 'lengthMm';
        const segHVal = Math.max(0, +_cpState[segHKey] || 0);
        const segBCVal = Math.max(0, Math.round(+_cpState[segBCKey] || 0));
        const globalH = Math.max(300, +_cpState.widthOrHeightMm || 1800);
        const shownH = segHVal >= 400 ? segHVal : globalH;
        const hIsCustom = segHVal >= 400;
        const bcIsCustom = segBCVal >= 1;
        const widthInputs = Array.from({length: seg.bays}).map((_, i) => {
          const w = (seg.bayWidths && seg.bayWidths[i]) ? seg.bayWidths[i] : seg.bayW;
          return `<label class="cp-bayw"><span>P${i+1}</span><input type="text" inputmode="decimal" class="cp-measure" data-label="Širina polja" min="200" max="6000" step="10" value="${Math.round(w)}" data-cp-baywidth="${seg.idx}" data-cp-baywidth-idx="${i}" style="width:78px"></label>`;
        }).join('');
        const _advOpen = bcIsCustom || hIsCustom || !!seg.customWidths;
        return `<div class="cp-seg-block">
          <div class="cp-seg-head">
            <b>${segLabel}</b>
            <span>${(seg.len/1000).toFixed(2).replace('.',',')} m · ${seg.bays} polj · ~${seg.bayW} mm${_terrainNote}${hIsCustom ? ` · višina ${Math.round(shownH)} mm` : ''}</span>
          </div>
          ${_info.segs.length > 1 ? `<div class="cp-seg-controls" aria-label="Nastavitve ${segLabel}" style="gap:10px;align-items:flex-end">
            <label class="cp-seg-ctrl">Dolžina stranice ${seg.name} (mm)
              <input type="text" inputmode="decimal" class="cp-measure" data-label="Dolžina stranice ${seg.name}" min="300" max="100000" step="50" value="${Math.round(seg.len)}" data-cp-seg-len="${seg.idx}" data-cp-seg-key="${segLenKey}" style="width:110px">
            </label>
            <span class="muted" style="font-size:12px;padding-bottom:8px">Višina/število polj: ${_advOpen ? 'prilagojeno' : 'samodejno'}.</span>
          </div>` : `<div class="cp-seg-controls" aria-label="Nastavitve ${segLabel}">
            <span class="muted" style="font-size:12px">Višina/število polj: ${_advOpen ? 'prilagojeno' : 'samodejno'}.</span>
          </div>`}
          <div class="cp-fields-grid" aria-label="Polja ${segLabel}">${chips}</div>
          <details class="cp-baywidths cp-seg-advanced" ${_advOpen ? 'open' : ''}>
            <summary>Prilagodi polja / višino (napredno) ${_advOpen ? '<em>· prilagojeno</em>' : '<span class="muted">· samodejno</span>'}</summary>
            <div style="margin-top:8px;display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
              <label class="cp-seg-ctrl">Višina (mm)
                <input type="text" inputmode="decimal" class="cp-measure" data-label="Višina" min="400" max="4000" step="50" value="${Math.round(shownH)}" data-cp-seg-height="${seg.idx}" placeholder="${globalH}" style="width:100px">
              </label>
              <label class="cp-seg-ctrl">Št. polj
                <div class="cp-seg-bays">
                  <button type="button" class="btn small" data-cp-baycount-delta="${seg.idx}" data-delta="-1" aria-label="Manj polj">−</button>
                  <input type="number" min="1" max="60" step="1" value="${seg.bays}" data-cp-baycount="${seg.idx}" style="width:68px;text-align:center">
                  <button type="button" class="btn small" data-cp-baycount-delta="${seg.idx}" data-delta="1" aria-label="Več polj">+</button>
                </div>
              </label>
              ${bcIsCustom || hIsCustom || seg.customWidths ? `<button type="button" class="btn small" data-cp-seg-reset="${seg.idx}" title="Ponastavi višino/število polj/širine na samodejno">Ponastavi na samodejno</button>` : ''}
            </div>
            <div style="margin-top:10px">
              <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:#334155">Širine polj · paneli (mm) ${seg.customWidths ? '<em>· ročno</em>' : '<span class="muted">(enakomerno)</span>'}</div>
              <div class="cp-baywidths-grid">${widthInputs}</div>
              <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                <button type="button" class="btn small" data-cp-baywidths-equal="${seg.idx}">Poravnaj enakomerno</button>
                <span class="muted" style="font-size:11px">Zadnje polje prevzame preostanek ${(_cpState.hasGate && Math.round(+_cpState.gateSegment||0)===seg.idx) ? 'uporabne dolžine (brez odprtine za vrata)' : 'dolžine segmenta'}.</span>
              </div>
            </div>
          </details>
        </div>`;
      }).join('') : `<p class="cp-microcopy" style="margin:6px 0 0">Vnesite dolžino, da se prikažejo polja (P1, P2 …).</p>`;
      return `
    <div class="cp-field-editor" aria-label="Urejanje polj in vrat">
      <h3>Polja in vrata</h3>
      <div class="row" style="align-items:flex-end">
        <label class="chk-inline" for="cp-has-gate" style="margin-top:6px"><input type="checkbox" id="cp-has-gate" ${_cpState.hasGate ? 'checked' : ''}> Vključi prehodna vrata</label>
        ${_cpState.hasGate ? `<label for="cp-gate-width">Širina vrat (mm)<input id="cp-gate-width" type="text" inputmode="decimal" class="cp-measure" data-label="Širina vrat" min="600" max="4000" step="50" value="${_cpState.gateWidthMm || 1000}" style="width:110px"></label>
        <label for="cp-gate-type">Tip vrat
          <select id="cp-gate-type" style="min-width:150px">
            <option value="walk" ${(_cpState.gateType||'walk')==='walk'?'selected':''}>Enokrilna / peš</option>
            <option value="drive" ${_cpState.gateType==='drive'?'selected':''}>Dvokrilna / vozna</option>
          </select>
        </label>
        <label for="cp-gate-hinge">Odpiranje
          <select id="cp-gate-hinge" style="min-width:120px">
            <option value="left" ${(_cpState.gateHinge||'left')==='left'?'selected':''}>Levo</option>
            <option value="right" ${_cpState.gateHinge==='right'?'selected':''}>Desno</option>
          </select>
        </label>
        <span class="muted" style="font-size:12px">Klikni polje za postavitev vrat.</span>` : '<span class="muted" style="font-size:12px">Po potrebi dodajte vrata – napredne nastavitve polj so spodaj.</span>'}
      </div>
      ${segmentsHtml}
      <p class="cp-microcopy">Razpored je orientacijski (razmik ${_ps} mm). ${_info.segs.length>1 ? 'Polja so prikazana po stranicah (A/B/C).' : ''} Končni razrez potrdi Roksal.</p>
    </div>`;
    })() : `<p class="cp-microcopy">Vnesite okvirne mere. Končni izračun in optimalni razrez pripravi Roksal.</p>`}
`;

  // Kartice konstrukcij (UX poročilo, točka 5): ko je dodana druga
  // konstrukcija, se neaktivna skrči v kompakten povzetek, aktivna pa ostane
  // odprta. Tako stranka vidi, da je dodala več stvari, a ni utopljena v poljih.
  const activeC = _cpState.activeConstruction === 'second' && _cpState.secondEnabled ? 'second' : 'primary';
  const cpShortDims = (st, c) => {
    const fence = isFenceCategory(c.id);
    const L = fence ? totalFenceLengthMm(st) : (+st.lengthMm || 0);
    const W = +st.widthOrHeightMm || 0;
    if (!(L >= 300) || !(W >= 300)) return 'mere še niso vnesene';
    const f = (v) => (v / 1000).toFixed(2).replace('.', ',').replace(/,00$/, '').replace(',0$', '');
    return `${f(L)} × ${f(W)} m`;
  };
  const cat2ForCard = findCategoryByIdOrSlug(_cpState.secondCategory) || CP_CATEGORIES[1];
  const primaryCardHead = `
    <button type="button" class="cp-construction-card-head" data-cp-construction="primary" aria-expanded="${activeC === 'primary' ? 'true' : 'false'}">
      <span class="cp-cc-index">1</span>
      <span class="cp-cc-title"><b>${esc(cat.label)}</b><small>${esc(cpShortDims(_cpState, cat))} · ${esc(col.name)}</small></span>
      <span class="cp-cc-action">${activeC === 'primary' ? 'Urejam' : 'Uredi →'}</span>
    </button>`;
  const secondCardHead = _cpState.secondEnabled ? `
    <button type="button" class="cp-construction-card-head" data-cp-construction="second" aria-expanded="${activeC === 'second' ? 'true' : 'false'}">
      <span class="cp-cc-index">2</span>
      <span class="cp-cc-title"><b>${esc(cat2ForCard.label)}</b><small>${esc(cpShortDims(cpSecondState(), cat2ForCard))}</small></span>
      <span class="cp-cc-action">${activeC === 'second' ? 'Urejam' : 'Uredi →'}</span>
    </button>` : '';

  // Predogled prikazuje TISTO konstrukcijo, ki jo stranka trenutno ureja.
  // Brez tega bi ob urejanju ograje še vedno gledala teraso (zmeda).
  const previewSt = activeC === 'second' && _cpState.secondEnabled ? cpSecondState() : _cpState;
  const previewCat = activeC === 'second' && _cpState.secondEnabled ? cat2ForCard : cat;
  const previewCol = activeC === 'second' && _cpState.secondEnabled
    ? (woodcoreColorById(_cpState.secondWpcColor) || { name: _cpState.secondWpcColor })
    : col;
  const previewIsFence = isFenceCategory(previewCat.id);
  const previewEst = estimateCustomerPreview(previewSt);
  const previewTotalL = previewIsFence ? totalFenceLengthMm(previewSt) : (+previewSt.lengthMm || 0);
  const previewDimsOk = cpDimsComplete(previewSt) && !(activeC !== 'second' && _cpState._merePredlagane);
  const previewLabel = (_cpState.secondEnabled && activeC === 'second') ? `Predogled: konstrukcija 2 — ${previewCat.label}` : 'Živi predogled konstrukcije';
  // Povrsina aktivne konstrukcije (ne vedno prve) – za mobilno povzetek vrstico.
  const previewAreaLabel = previewDimsOk
    ? `${cpPovrsinaM2(previewSt).toFixed(1).replace('.', ',')} m²`
    : 'Vpišite mere';

  const step3 = `
    <div class="cp-step-label">3. ${isFence ? 'Oblika in mere postavitve' : 'Mere konstrukcije'} <button type="button" class="help-q" data-help-id="measure-basics" aria-label="Pomoč: merjenje" title="Pomoč">?</button></div>
    ${_cpState.secondEnabled ? `<div class="cp-construction-cards" aria-label="Konstrukcije v ponudbi">
      <div class="cp-construction-card ${activeC === 'primary' ? 'active' : ''}">${primaryCardHead}${activeC === 'primary' ? `<div class="cp-construction-card-body">${primaryMeasureBody}</div>` : ''}</div>
      <div class="cp-construction-card ${activeC === 'second' ? 'active' : ''}">${secondCardHead}</div>
      <p class="cp-microcopy" style="margin:8px 0 0">Mere vnesete za vsako konstrukcijo posebej. Neaktivna se skrči, da ostaneta obe pregledni.</p>
    </div>` : primaryMeasureBody}

    ${/* Stikalo za drugo konstrukcijo je TUKAJ, ne v koraku 1: stranka se zanj odloci
         sele, ko je prvo vnesla. V koraku 1 je bilo 1824 px (2,2 zaslona) globoko,
         torej pred vnosom mer – in ga je morala iskati. */''}
    <div class="cp-second-toggle"${_cpState.secondEnabled ? '' : ' style="margin-top:14px"'}>
      <label class="chk-inline" for="cp-second-enabled" style="font-weight:600"><input type="checkbox" id="cp-second-enabled" ${_cpState.secondEnabled ? 'checked' : ''}> ${_cpState.secondEnabled ? 'Druga konstrukcija je dodana' : 'Dodaj še eno konstrukcijo (npr. terasa + ograja)'}</label>
      <p class="cp-microcopy" style="margin:6px 0 0">Obe konstrukciji gresta v eno povpraševanje in eno ponudbo. Kontakt vnesete samo enkrat.</p>
      ${_cpState.secondEnabled ? `
      <div style="margin-top:10px">
        <div class="cp-cats" role="radiogroup" aria-label="Druga konstrukcija">
          ${CP_CATEGORIES.map((c) => `<a href="#" class="cp-cat-btn ${c.id === _cpState.secondCategory ? 'active' : ''}" data-cp-second-cat="${c.id}">${esc(c.label)}</a>`).join('')}
        </div>
        <div class="row" style="gap:10px;margin-top:10px;flex-wrap:wrap">
          <label class="grow" for="cp-second-profile">Profil
            <select id="cp-second-profile">${(findCategoryByIdOrSlug(_cpState.secondCategory)||CP_CATEGORIES[1]).profiles.map((pid) => { const p = profileById(pid) || { name: pid }; return `<option value="${esc(pid)}" ${pid === _cpState.secondProfileId ? 'selected' : ''}>${esc(p.name)}</option>`; }).join('')}</select>
          </label>
          <label class="grow" for="cp-second-color">Odtenek
            <select id="cp-second-color">${WOODCORE_COLORS.filter((c) => !c.fenceOnly || _cpState.secondProfileId === 'wc-polna-100').map((c) => `<option value="${esc(c.id)}" ${c.id === _cpState.secondWpcColor ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          </label>
        </div>
      </div>` : ''}
    </div>

    ${_cpState.secondEnabled && activeC === 'second' ? (() => {
      const cat2 = findCategoryByIdOrSlug(_cpState.secondCategory) || CP_CATEGORIES[1];
      const isFence2 = isFenceCategory(cat2.id);
      return `
    <div class="cp-second-block cp-construction-card-body" style="margin-top:10px;padding:14px;border:1px solid #cbd5e1;border-radius:12px;background:#f8fafc">
      <p class="cp-microcopy" style="margin-top:0">Ta konstrukcija bo v isti ponudbi in skupnem BOM-u. Mere vnesite za drugo konstrukcijo.</p>
      ${isFence2 ? `<div class="cp-shapes" role="radiogroup" aria-label="Oblika druge ograje">${CP_SHAPES.map((sh) => `<button type="button" class="cp-shape-btn ${(_cpState.secondShape || 'I') === sh.id ? 'active' : ''}" data-cp-second-shape="${sh.id}" aria-pressed="${(_cpState.secondShape || 'I') === sh.id ? 'true' : 'false'}">${sh.icon}<span><b>${esc(sh.label)}</b><small>${esc(sh.sub)}</small></span></button>`).join('')}</div>` : ''}
      <div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">
        <label class="grow" for="cp-second-len">${isFence2 && (_cpState.secondShape === 'L' || _cpState.secondShape === 'U') ? 'Stranica A (mm) *' : 'Dolžina (mm) *'}
          <input id="cp-second-len" type="text" inputmode="decimal" class="cp-measure" data-label="Dolžina (2)" required min="300" max="100000" step="100" value="${esc(_cpState.secondLengthMm)}" placeholder="npr. ${cat2.defL}" aria-describedby="cp-err-second-len">
          <span class="cp-field-err" id="cp-err-second-len" role="alert" aria-live="polite"></span>
        </label>
        <label class="grow" for="cp-second-side-b"${isFence2 && (_cpState.secondShape === 'L' || _cpState.secondShape === 'U') ? '' : ' hidden'}>Stranica B (mm) *
          <input id="cp-second-side-b"${isFence2 && (_cpState.secondShape === 'L' || _cpState.secondShape === 'U') ? '' : ' hidden'} type="text" inputmode="decimal" class="cp-measure" data-label="Stranica B (2)" required min="300" max="100000" step="100" value="${esc(_cpState.secondSideBMm)}" placeholder="npr. 3600" aria-describedby="cp-err-second-side-b">
          <span class="cp-field-err" id="cp-err-second-side-b" role="alert" aria-live="polite"></span>
        </label>
        <label class="grow" for="cp-second-side-c"${isFence2 && _cpState.secondShape === 'U' ? '' : ' hidden'}>Stranica C (mm) *
          <input id="cp-second-side-c"${isFence2 && _cpState.secondShape === 'U' ? '' : ' hidden'} type="text" inputmode="decimal" class="cp-measure" data-label="Stranica C (2)" required min="300" max="100000" step="100" value="${esc(_cpState.secondSideCMm)}" placeholder="npr. 5000" aria-describedby="cp-err-second-side-c">
          <span class="cp-field-err" id="cp-err-second-side-c" role="alert" aria-live="polite"></span>
        </label>
        <label class="grow" for="cp-second-dim2">${esc(cat2.dim2)} *
          <input id="cp-second-dim2" type="text" inputmode="decimal" class="cp-measure" data-label="${isFence2 ? 'Višina (2)' : 'Širina (2)'}" required min="300" max="50000" step="50" value="${esc(_cpState.secondWidthOrHeightMm)}" placeholder="npr. ${cat2.defW}" aria-describedby="cp-err-second-dim2">
          <span class="cp-field-err" id="cp-err-second-dim2" role="alert" aria-live="polite"></span>
        </label>
      </div>
      ${isFence2 ? `<div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="chk-inline" for="cp-second-has-gate"><input type="checkbox" id="cp-second-has-gate" ${_cpState.secondHasGate ? 'checked' : ''}> Vrata na drugi ograji</label>
        ${_cpState.secondHasGate ? `<label for="cp-second-gate-width">Širina vrat (mm)<input id="cp-second-gate-width" type="text" inputmode="decimal" class="cp-measure" data-label="Širina vrat (2)" min="600" max="4000" step="50" value="${_cpState.secondGateWidthMm || 1000}" style="width:110px"></label>` : ''}
      </div>` : ''}
    </div>`;
    })() : ''}

    <div class="row" style="gap:14px;margin-top:12px;flex-wrap:wrap">
      <label class="chk-inline" for="cp-want-montage"><input type="checkbox" id="cp-want-montage" ${_cpState.wantMontage ? 'checked' : ''}> Želim ponudbo z montažo Roksal</label>
      <label class="chk-inline" for="cp-want-sample"><input type="checkbox" id="cp-want-sample" ${_cpState.wantSample ? 'checked' : ''}> Želim vzorec izbrane barve po pošti</label>
    </div>
    ${_cpState.wantSample ? `<div style="margin-top:8px"><label for="cp-sample-addr" style="display:block;font-size:12.5px">Naslov za pošiljanje vzorca WoodCore® (ulica, poštna št. in kraj)<input id="cp-sample-addr" autocomplete="street-address" required aria-required="true" aria-describedby="cp-err-sample-addr" value="${esc(_cpState.draftSampleAddr || _cpState.sampleAddr || '')}" placeholder="npr. Prešernova 12, 4000 Kranj"></label><small id="cp-err-sample-addr" class="field-error" hidden></small></div>` : ''}`;

  const submitStep = Math.min(2, Math.max(1, Number(_cpState.submitStep || 1)));
  const secondSummary = _cpState.secondEnabled ? (() => {
    const cat2 = findCategoryByIdOrSlug(_cpState.secondCategory) || CP_CATEGORIES[1];
    const col2 = woodcoreColorById(_cpState.secondWpcColor) || { name: _cpState.secondWpcColor };
    const est2 = estimateCustomerPreview(cpSecondState());
    const dims2Ok = cpSecondDimsComplete();
    const isFence2 = isFenceCategory(cat2.id);
    const totalL2 = isFence2 ? totalFenceLengthMm(cpSecondState()) : (+_cpState.secondLengthMm || 0);
    return `
        <div><span>Druga konstrukcija</span><b>${esc(cat2.label)}</b></div>
        <div><span>Profil / barva (2)</span><b>${esc((profileById(_cpState.secondProfileId)||{}).name || _cpState.secondProfileId)} · ${esc(col2.name)}</b></div>
        <div><span>Mere (2)</span><b>${dims2Ok ? `${(totalL2/1000).toFixed(2).replace('.',',')} m × ${(+_cpState.secondWidthOrHeightMm/1000).toFixed(2).replace('.',',')} m` : 'Vpišite mere (2)'}</b></div>
        <div><span>Površina (2)</span><b>${est2.areaM2} m² · ${est2.boards} kos</b></div>
        <div><span>Vrata (2)</span><b>${isFence2 && _cpState.secondHasGate ? `Da, ${Math.round(+_cpState.secondGateWidthMm||1000)} mm` : 'Ne'}</b></div>`;
  })() : '';
  const summary = `
    <div class="cp-summary-box" aria-label="Povzetek konfiguracije">
      <h3>Povzetek izrisa${_cpState.secondEnabled ? ' (združena ponudba: 2 konstrukciji)' : ''}</h3>
      <div class="cp-summary-grid">
        <div><span>Vrsta</span><b>${esc(cat.label)}</b></div>
        <div><span>Profil / barva</span><b>${esc((profileById(_cpState.profileId)||{}).name || _cpState.profileId)} · ${esc(col.name)}</b></div>
        <div><span>Mere</span><b>${dimsOk ? `${(totalL/1000).toFixed(2).replace('.',',')} m × ${(+_cpState.widthOrHeightMm/1000).toFixed(2).replace('.',',')} m` : 'Vpišite mere'}</b></div>
        <div><span>Površina / obseg</span><b>${areaLabel}</b></div>
        <div><span>Oblika / teren</span><b>${isFence ? esc((CP_SHAPES.find(s=>s.id===_cpState.shape)||{}).label || _cpState.shape) : '—'} · ${esc(cpTerrainLabel(_cpState.terrain))}</b></div>
        <div><span>Pritrditev</span><b>${esc(cpMountLabel(_cpState.mountType))}${isFence ? ` · ${esc(_cpState.postType||'steber')}` : ''}</b></div>
        <div><span>Vrata</span><b>${isFence && _cpState.hasGate ? `Da, ${Math.round(+_cpState.gateWidthMm||1000)} mm · ${_cpState.gateType==='drive'?'dvokrilna/vozna':'enokrilna/peš'} · odpiranje ${_cpState.gateHinge==='right'?'desno':'levo'}${(isFence && String(_cpState.shape||'I')!=='I') ? ` · stranica ${String.fromCharCode(65+Math.max(0,Math.min(2,Math.round(+_cpState.gateSegment||0))))}, P${Math.max(1,Math.round((+_cpState.gateBayIndex||0))+1)}` : (Number.isFinite(+_cpState.gateBayIndex)&&+_cpState.gateBayIndex>=0 ? ` · P${Math.round(+_cpState.gateBayIndex)+1}` : '')}` : 'Ne'}</b></div>
        ${secondSummary}
        <div><span>Storitev</span><b>${_cpState.wantMontage ? 'Z montažo Roksal' : 'Samo dobava/ponudba'}${_cpState.wantSample ? ' · vzorec po pošti' : ''}</b></div>
        ${_cpState.wantSample ? `<div><span>Naslov za vzorec</span><b>${esc(_cpState.draftSampleAddr || 'manjka – vpišite spodaj')}</b></div>` : ''}
      </div>
      <p class="cp-microcopy">To lahko kasneje spremeniš. Za točno ponudbo preverimo mere, podlago in optimalni razrez.${_cpState.secondEnabled ? ' Obe konstrukciji bosta v eni ponudbi s skupnim BOM-om.' : ''}</p>
    </div>`;

  const step4 = `
    <div class="cp-step-label">4. Povzetek in pošiljanje</div>
    ${summary}
    <div class="cp-bom-card">
      <button type="button" class="cp-bom-head" id="cp-bom-toggle" aria-expanded="${_cpState.showBom ? 'true' : 'false'}">
        <b>Orientacijski povzetek materiala (BOM)</b>
        <span class="muted">${_cpState.showBom ? 'Skrij' : 'Prikaži'}</span>
      </button>
      ${_cpState.showBom ? `<div class="cp-bom-body">
        <table class="cp-bom-table"><thead><tr><th>Postavka</th><th>Opis</th><th>Količina</th></tr></thead><tbody>
          ${bom.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.note)}</td><td>${esc(r.qty)}</td></tr>`).join('')}
        </tbody></table>
        <div class="cp-bom-note">To je orientacijski seznam za pripravo ponudbe. Končne količine, razrez in cena so odvisni od dejanskih mer/podlage – potrdi jih Roksal (brez obveznosti).</div>
      </div>` : ''}
    </div>

    <div class="cp-step-label" style="margin-top:14px">${submitStep === 1 ? 'Kontaktni podatki za osebno ponudbo' : 'Potrditev in pošiljanje'}</div>
    <div class="cp-step-help">${submitStep === 1 ? 'Vnesite kontakt – ponudbo in morebitni vzorec pripravimo po teh podatkih.' : 'Preverite kontakt in pošljite povpraševanje. Pošiljanje gre neposredno v Pisarno Roksal.'}</div>

    <div style="display:${submitStep===1 ? 'block':'none'}">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap">
        <b style="font-size:13px">Kam vam pošljemo osebno ponudbo v 1–2 delovnih dneh?</b>
        ${gIdent?.email ? `<span class="google-verified-pill" id="cp-google-pill">✓ Preverjen Google račun: <b>${esc(gIdent.email)}</b></span>` : (_googleConfigured ? `<button type="button" class="btn small google-sso-btn" id="cp-google-fill">${GOOGLE_G_SVG} <span>Izpolni z Googlom (1 klik)</span></button>` : '')}
      </div>
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <label class="grow" for="cp-name">Ime in priimek * <input id="cp-name" required aria-required="true" autocomplete="name" value="${esc(prefillName)}" placeholder="npr. Maja Novak" aria-describedby="cp-err-name"><span class="cp-field-err" id="cp-err-name" role="alert" aria-live="polite"></span></label>
        <label class="grow" for="cp-phone">Telefon * <input id="cp-phone" type="tel" required aria-required="true" autocomplete="tel" value="${esc(_cpState.draftPhone)}" placeholder="npr. 041 123 456" aria-describedby="cp-err-phone"><span class="cp-field-err" id="cp-err-phone" role="alert" aria-live="polite"></span></label>
      </div>
      <div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">
        <label class="grow" for="cp-email">E-pošta <input id="cp-email" type="email" autocomplete="email" value="${esc(prefillEmail)}" ${gIdent?.email ? 'readonly' : ''} placeholder="ime@primer.si" aria-describedby="cp-err-email"><span class="cp-field-err" id="cp-err-email" role="alert" aria-live="polite"></span></label>
        <label class="grow" for="cp-loc">Kraj objekta <input id="cp-loc" autocomplete="address-level2" value="${esc(_cpState.draftLoc)}" placeholder="npr. Kranj / Ljubljana"></label>
      </div>
      ${_cpState.wantSample ? `<label style="display:block;margin-top:8px" for="cp-sample-addr">Naslov za pošiljanje vzorca WoodCore® (ulica, poštna št. in kraj) *<input id="cp-sample-addr" autocomplete="street-address" required aria-required="true" aria-describedby="cp-err-sample-addr" value="${esc(_cpState.draftSampleAddr || '')}" placeholder="npr. Prešernova 12, 4000 Kranj"><small id="cp-err-sample-addr" class="field-error" hidden></small></label>` : ''}
      <label style="display:block;margin-top:8px" for="cp-note">Opomba ali želje (izbirno)
        <textarea id="cp-note" rows="2" placeholder="npr. Podlaga je betonska plošča, dostop z dvorišča, ogled v salonu ...">${esc(_cpState.draftNote)}</textarea>
      </label>
      <div class="cp-photo-upload-row" style="margin-top:10px">
        <label class="cp-photo-upload-lbl" for="cp-site-photo">
          <b>Fotografija lokacije / obstoječih stebričkov</b> <span class="muted">(neobvezno – za natančnejšo fotomontažo v Kranju)</span>
          <input id="cp-site-photo" type="file" accept="image/*" aria-label="Priloži fotografijo lokacije">
        </label>
        ${_cpState.sitePhotoDataUrl ? ` <div class="cp-photo-preview" id="cp-site-photo-preview"> <img src="${esc(_cpState.sitePhotoDataUrl)}" alt="Priložena fotografija objekta"> <span>✓ Priložena fotografija (${esc(_cpState.sitePhotoName || 'slika objekta')})</span> <button type="button" class="btn small" id="cp-clear-photo" aria-label="Odstrani priloženo fotografijo">✕ Odstrani</button> </div> ` : ''}
      </div>
    </div>

    <div style="display:${submitStep===2 ? 'block':'none'}">
      <div class="cp-summary-box">
        <h3>Pred pošiljanjem</h3>
        <div class="cp-summary-grid">
          <div><span>Ime</span><b>${esc(prefillName || _cpState.draftName || '—')}</b></div>
          <div><span>Telefon</span><b>${esc(_cpState.draftPhone || '—')}</b></div>
          <div><span>E-pošta</span><b>${esc(prefillEmail || _cpState.draftEmail || '—')}</b></div>
          <div><span>Kraj</span><b>${esc(_cpState.draftLoc || '—')}</b></div>
        </div>
        <p class="cp-microcopy">S klikom na "Pošlji" bo povpraševanje poslano v Pisarno Roksal Kranj. Odgovorimo v 1–2 delovnih dneh.</p>
      </div>
    </div>

    <div class="cp-consent-box">
      <label class="chk-inline cp-consent-lbl" for="cp-consent-privacy">
        <input type="checkbox" id="cp-consent-privacy" required ${_cpState.consentPrivacy ? 'checked' : ''}>
        <span>Soglašam z obdelavo osebnih podatkov${_cpState.sitePhotoDataUrl ? ' in priložene fotografije objekta' : ''} za pripravo osebne ponudbe ter pošiljanje vzorcev skladno z <a href="https://roksal.com/pravno-obvestilo/" id="cp-open-privacy" target="_blank" rel="noopener">Varstvom osebnih podatkov (ZVOP-2 / GDPR)</a> in <a href="https://roksal.com/splosni-pogoji/" target="_blank" rel="noopener">Splošnimi pogoji</a> podjetja ROKSAL d.o.o. *</span>
      </label>
    </div>
    <div class="pa-err" id="cp-err" ${_cpState.submitErrorMsg ? '' : 'hidden'} style="margin-top:8px">
      ${_cpState.submitErrorMsg ? ` <div><b>${esc(_cpState.submitErrorMsg)}</b></div> ${_cpState.submitFailed ? `<div style="margin-top:4px;font-size:12.5px">Preverite povezavo in kliknite <b>Poskusi znova</b> ali pokličite Pisarno Kranj na <a href="tel:+38664123020"><b>064 123 020</b></a> (<a href="mailto:info@roksal.com">info@roksal.com</a>).</div>` : ''} ` : ''}
    </div>
  `;

  const body = step === 1 ? step1 : step === 2 ? step2 : step === 3 ? step3 : step4;

  const nav = `
    <div class="cp-wiz-nav">
      <div class="cp-undo-row">
        <button type="button" class="cp-chip-btn" id="cp-undo" ${_cpState._undo.length ? '' : 'disabled'} title="Razveljavi zadnjo spremembo">↶ Razveljavi</button>
        <button type="button" class="cp-chip-btn" id="cp-redo" ${_cpState._redo.length ? '' : 'disabled'} title="Uveljavi">↷ Uveljavi</button>
        <button type="button" class="cp-chip-btn" id="cp-reset-config" title="Ponastavi izris" ${step===3?'style="display:none"':''}>Ponastavi</button>
      </div>
      <div class="right">
        ${step > 1 ? `<button type="button" class="btn" id="cp-step-prev">← Nazaj</button>` : `<span class="muted" style="font-size:12px">Korak 1 od 4</span>`}
        ${step < 4 ? `<button type="button" class="btn primary" id="cp-step-next">Naprej →</button>` : `
          ${submitStep === 1 ? `<button type="button" class="btn primary" id="cp-step-next">Preglej in nadaljuj →</button>` : `<button type="button" class="btn" id="cp-submit-back">← Uredi kontakt</button>`}
        `}
      </div>
    </div>`;

  const moreActions = `
        <button type="button" class="btn small" id="cp-save-design" title="Shrani konfiguracijo v ta brskalnik brez osebnih podatkov">💾 Shrani zasnovo</button>
        <button type="button" class="btn small" id="cp-copy-design-link" title="Kopira povezavo samo z nastavitvami konstrukcije, brez osebnih podatkov">🔗 Deli konfiguracijo</button>
        <button type="button" class="btn small" id="cp-print-spec" title="Natisni ali shrani tehnični povzetek izrisa brez cen">📄 Tehnični list (PDF)</button>`;
  const actions = `
    <div class="row" style="margin-top:12px;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      ${step < 4 ? `
      <details class="cp-more-actions">
        <summary class="cp-more-actions-summary">⋯ Več možnosti</summary>
        <div class="cp-inline-actions" style="margin-top:8px">${moreActions}</div>
      </details>` : `
      <div class="cp-inline-actions">${moreActions}</div>`}
      ${step === 4 ? `<button type="button" class="btn primary big" id="cp-submit-inq" ${_cpState.submitting || _cpState.submittedInquiry ? 'disabled' : ''} aria-busy="${_cpState.submitting ? 'true' : 'false'}" style="${submitStep===1 ? 'display:none' : ''}">${_cpState.submitting ? '<span class="cp-spinner" aria-hidden="true"></span>Pošiljanje v Pisarno Kranj …' : (_cpState.submittedInquiry ? 'Povpraševanje je že oddano ✓' : (_cpState.submitFailed ? 'Poskusi znova →' : 'Pošlji povpraševanje za brezplačno ponudbo →'))}</button>` : ''}
    </div>`;

  const segKeys = (_cpState.shape === 'U') ? ['A','B','C'] : (_cpState.shape === 'L' ? ['A','B'] : ['A']);
  const editorSeg = Math.min(segKeys.length - 1, Math.max(0, Number(_cpState._editorSeg || 0)));
  const et = _cpState._editorTool || '';
  const _edGlobalH = Math.max(300, +_cpState.widthOrHeightMm || 1800);
  const _edSegHKeys = ['segHeightMm','segHeightBMm','segHeightCMm'];
  const _edCurSegH = (+_cpState[_edSegHKeys[editorSeg]] || 0) >= 400 ? Math.round(+_cpState[_edSegHKeys[editorSeg]]) : Math.round(_edGlobalH);
  const _edTerrainDKeys = ['terrainDeltaMm','terrainDeltaBMm','terrainDeltaCMm'];
  const _edCurDelta = Math.max(0, Math.round(+_cpState[_edTerrainDKeys[editorSeg]] || 0));
  const _edTerrainIsSlope = _cpState.terrain === 'slope' || _cpState.terrain === 'steps';
  const _edGateW = Math.max(600, Math.min(4000, Math.round(+_cpState.gateWidthMm || 1000)));
  const _edLenKeys = ['lengthMm','sideBMm','sideCMm'];
  const _edCurLen = Math.max(0, Math.round(+_cpState[_edLenKeys[editorSeg]] || 0));
  const editorTools = ((step === 2 || step === 3) && isFence && _cpState.editorMode) ? `
        <div class="cp-editor-tools" aria-label="Orodja naprednega urejevalnika">
          <span class="cp-editor-tools-label">Orodja:</span>
          <button type="button" class="cp-editor-tool ${et==='dims'?'active':''}" data-cp-tool="dims">📏 Mere</button>
          <button type="button" class="cp-editor-tool ${et==='gate'?'active':''}" data-cp-tool="gate">🚪 Vrata</button>
          <button type="button" class="help-q" data-help-id="config-gates" aria-label="Pomoč: vrata" title="Pomoč o vratih">?</button>
          <button type="button" class="cp-editor-tool ${et==='fields'?'active':''}" data-cp-tool="fields">📐 Polja</button>
          <button type="button" class="cp-editor-tool ${et==='terrain'?'active':''}" data-cp-tool="terrain">⛰ Teren</button>
          <button type="button" class="cp-editor-tool ${et==='posts'?'active':''}" data-cp-tool="posts">🧱 Stebri</button>
          <button type="button" class="cp-editor-tool cp-editor-tool-muted" data-cp-tool="reset">↺ Ponastavi</button>
          <span class="cp-editor-tools-divider" aria-hidden="true"></span>
          <button type="button" class="cp-editor-tool cp-editor-tool-muted" id="cp-undo-toolbar" ${(_cpState._undo && _cpState._undo.length) ? '' : 'disabled'} title="Razveljavi (Ctrl+Z)" aria-label="Razveljavi">↶</button>
          <button type="button" class="cp-editor-tool cp-editor-tool-muted" id="cp-redo-toolbar" ${(_cpState._redo && _cpState._redo.length) ? '' : 'disabled'} title="Uveljavi" aria-label="Uveljavi">↷</button>
          ${segKeys.length > 1 ? `<span class="cp-editor-seg-wrap" aria-label="Izbrana stranica"><span class="cp-editor-tools-label">Stranica:</span>${segKeys.map((k,i)=>{ const lv=+_cpState[_edLenKeys[i]]||0; const m = lv>=1000 ? (lv/1000).toFixed(lv%1000===0?0:1).replace('.',',')+'m' : (lv>0?Math.round(lv)+'mm':''); return `<button type="button" class="cp-editor-seg ${i===editorSeg?'active':''}" data-cp-editor-seg="${i}" aria-pressed="${i===editorSeg?'true':'false'}" title="Stranica ${k}${lv?` · ${Math.round(lv)} mm`:''}">${k}${m?` <span class="cp-editor-seg-dim">${m}</span>`:''}</button>`; }).join('')}</span>` : ''}
          ${step === 3 ? `<span class="cp-editor-quick-group">
            <label class="cp-editor-quick-h" title="Dolžina izbrane stranice (mm)">Dolžina ${segKeys.length>1 ? segKeys[editorSeg] : ''} <input id="cp-editor-seg-len" type="text" inputmode="decimal" class="cp-measure" data-label="Dolžina" min="300" max="100000" step="10" value="${_edCurLen || ''}" data-cp-editor-seg-len="${editorSeg}" aria-label="Dolžina stranice ${segKeys[editorSeg]} (mm)"><span>mm</span></label>
            <label class="cp-editor-quick-h" title="Višina izbrane stranice (mm)">Višina ${segKeys.length>1 ? segKeys[editorSeg] : ''} <input type="text" inputmode="decimal" class="cp-measure" data-label="Višina" min="400" max="4000" step="50" value="${_edCurSegH}" data-cp-seg-height="${editorSeg}" aria-label="Višina stranice ${segKeys[editorSeg]} (mm)"><span>mm</span></label>
            ${_edTerrainIsSlope ? `<label class="cp-editor-quick-h" title="Naklon/stopnica za izbrano stranico (mm)">Δ ${segKeys.length>1 ? segKeys[editorSeg] : 'teren'} <input id="cp-editor-terrain-delta" type="text" inputmode="decimal" class="cp-measure" data-label="Naklon/stopnica" min="0" max="5000" step="10" value="${_edCurDelta}" data-cp-editor-terrain-delta="${editorSeg}" aria-label="Naklon stranice ${segKeys[editorSeg]} (mm)"><span>mm</span></label>` : ''}
            ${et === 'gate' ? `<label class="cp-editor-quick-h" title="Vključi ali izključi vrata"><input id="cp-editor-gate-on" type="checkbox" ${_cpState.hasGate ? 'checked' : ''} aria-label="Vrata vključena"> Vrata vklop</label>${_cpState.hasGate ? `<label class="cp-editor-quick-h" title="Širina vrat (mm)">Širina <input id="cp-editor-gate-width" type="number" min="600" max="4000" step="50" value="${_edGateW}" aria-label="Širina vrat (mm)"><span>mm</span></label><label class="cp-editor-quick-h" title="Tip vrat">Tip <select id="cp-editor-gate-type" aria-label="Tip vrat"><option value="walk" ${(_cpState.gateType||'walk')==='walk'?'selected':''}>Enokrilna/peš</option><option value="drive" ${_cpState.gateType==='drive'?'selected':''}>Dvokrilna/vozna</option></select></label><label class="cp-editor-quick-h" title="Smer odpiranja vrat">Odpiranje <select id="cp-editor-gate-hinge" aria-label="Odpiranje vrat"><option value="left" ${(_cpState.gateHinge||'left')==='left'?'selected':''}>Levo</option><option value="right" ${_cpState.gateHinge==='right'?'selected':''}>Desno</option></select></label>` : ''}` : ''}
          </span>` : ''}
        </div>
        <p class="cp-editor-hint">Namig: povleci ročice na predogledu za dolžino/segment. Klik na oznako strani izbere segment. ${_cpState._editorTool === 'gate' ? 'Orodje Vrata je aktivno — klik na polje postavi/premakne vrata.' : 'Za postavitev vrat izberi orodje Vrata, nato klikni polje.'}${segKeys.length > 1 ? ' Izberi stranico za urejanje.' : ''}</p>` : '';

  return `
    <div class="cp-grid ${(step === 2 || step === 3) && isFence && _cpState.editorMode ? 'cp-editor-mode' : ''} ${_cpState.previewMode === '3d' ? 'cp-grid-3d' : ''}">
      <div class="cp-form-card">
        <h1 class="cp-form-title">Hitri izris konstrukcije WoodCore® — ponudba v 1–2 delovnih dneh</h1>
        <p class="muted" style="margin-top:0">Štirje zavihki: profil, konstrukcija, mere in povpraševanje. Preklapljate lahko kadarkoli — predogled in povzetek se posodabljata sproti. ${isFence ? 'Za ograje lahko nastavite tudi obliko, teren in vrata.' : ''}</p>
        ${resumeHTML}
        ${stepperHTML}
        ${stepGuideHTML}
        ${body}
        ${nav}
        ${actions}
        ${_cpState.submittedInquiry ? `<div class="cp-success-box" id="cp-success-box" role="status" aria-live="polite"> <b>✓ Povpraševanje ${esc(_cpState.submittedInquiry.id)} je potrjeno v Pisarni Roksal Kranj!</b> <div>Hvala, ${esc(_cpState.submittedInquiry.customerName)}. Naša ekipa bo izračunala optimalen razrez in vam v 1–2 delovnih dneh poslala uradno ponudbo${_cpState.submittedInquiry.wantSample ? ' ter odposlala vzorec izbrane barve' : ''}${_cpState.submittedInquiry.hasSitePhoto || _cpState.submittedInquiry.sitePhotoDataUrl ? ' in pripravila fotomontažo na vaši fotografiji' : ''}.</div> <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap"> <a href="/ponudba/${encodeURIComponent(_cpState.submittedInquiry.id)}" class="btn small" id="cp-track-submitted">Spremljaj status (${esc(_cpState.submittedInquiry.id)})</a> <button type="button" class="btn small" id="cp-print-spec-done">Natisni povzetek</button> <button type="button" class="btn small" id="cp-add-another">+ Dodaj še eno konstrukcijo</button> </div> </div>` : ''}
      </div>

      <div class="cp-preview-card">
        <div class="cp-preview-context">Korak ${step} od 4 · ${esc(curStep.label)} · ${esc(previewCat.label)}</div>
        <div class="cp-preview-toolbar">
          <h2 style="margin:0">${esc(previewLabel)}</h2>
          <div class="right" style="gap:8px;flex-wrap:wrap">
            ${(step === 2 || step === 3) && isFence ? `<button type="button" class="btn small ${_cpState.editorMode ? 'primary' : ''}" id="cp-editor-toggle" aria-pressed="${_cpState.editorMode ? 'true' : 'false'}" title="Večji predogled in hitra orodja za mere, vrata, polja, teren in stebre">${_cpState.editorMode ? '🛠 Zapri urejevalnik' : '🛠 Napredni urejevalnik'}</button>` : ''}
            <div class="cp-view-toggle" role="group" aria-label="Pogled predogleda">
              ${/* 3D je za ograje IN terase. Za terase se model gradi iz
                   istega generatorja kot kosovnica (js/deck.js), zato 3D ni
                   laz - prikaze deske, letve, podnozja in visino nad tlemi. */''}
              ${(previewIsFence || previewCat.id === 'deck' || previewCat.id === 'facade' || previewCat.id === 'soffit') ? `<button type="button" class="${_cpState.previewMode==='3d'?'active':''}" data-cp-viewmode="3d">3D</button>` : ''}
              <button type="button" class="${(!(previewIsFence || previewCat.id === 'deck' || previewCat.id === 'facade' || previewCat.id === 'soffit') || !['3d','celo','stran'].includes(_cpState.previewMode)) && !['celo','stran'].includes(_cpState.previewMode)?'active':''}" data-cp-viewmode="tloris">Tloris</button>
              <button type="button" class="${_cpState.previewMode==='celo'?'active':''}" data-cp-viewmode="celo">Čelo</button>
              <button type="button" class="${_cpState.previewMode==='stran'?'active':''}" data-cp-viewmode="stran">Stran</button>
            </div>
          </div>
        </div>
        ${editorTools}
        ${_cpState.previewMode === '3d' ? `<div class="cp-3d-panel" style="border:1px solid #e2e8f0;border-radius:12px;background:#0f172a;color:#e2e8f0;padding:12px;min-height:260px;display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">
              <div style="font-size:14px;font-weight:700">3D predogled</div>
              <div style="font-size:12px;color:#cbd5e1">${_cpState.hasGate ? 'Povleci za vrtenje · kolesce za približanje · vrata: animacija odpiranja' : 'Povleci za vrtenje · kolesce za približanje'}</div>
            </div>
            <div id="cp-3d-wrap" style="position:relative;width:100%;min-height:260px;border-radius:10px;overflow:hidden;background:linear-gradient(180deg,#dbe7f3 0%,#f4f6fa 100%)">
              <canvas id="cp-3d-canvas" tabindex="0" aria-label="3D model: uporabite puščici levo/desno za pregled kosov ali Enter za izbiro" style="display:block;width:100%;touch-action:none;cursor:grab"></canvas><div id="cp-3d-tooltip" class="cp-3d-tooltip" role="status" aria-live="polite"></div>
              <div id="cp-3d-fallback" style="display:none;position:absolute;inset:0;align-items:center;justify-content:center;padding:16px;text-align:center;color:#334155;font-size:13px"></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button type="button" class="btn small" id="cp-3d-xray" aria-pressed="${_cpState._cp3dXray ? 'true' : 'false'}">${_cpState._cp3dXray ? '● ' : ''}Rentgen</button>
              <button type="button" class="btn small" id="cp-3d-to-2d">← Nazaj na 2D</button>
              <span style="font-size:12px;color:#cbd5e1" id="cp-3d-count">Orientacijski 3D prikaz konfiguracije (ne nadomesti tehničnega načrta).</span>
            </div>
            <div style="font-size:12px;color:#cbd5e1" data-cp-3d-config>Konfiguracija: ${esc(previewCat.label)} · ${previewDimsOk ? `${(previewTotalL/1000).toFixed(2).replace('.',',')} m × ${(+previewSt.widthOrHeightMm/1000).toFixed(2).replace('.',',')} m` : 'mere še niso vnesene'} · ${esc(previewCol.name)} · ${esc(cpTerrainLabel(previewSt.terrain))}</div>
          </div>` : `<div class="cp-preview-svg" data-cp-view="${esc(_cpState.previewMode || 'tloris')}">${cpRenderView(previewSt, profileById(previewSt.profileId) || {}, _cpState.previewMode === '3d' ? 'tloris' : _cpState.previewMode)}</div>`}
        <div class="cp-live-dims-note" id="cp-live-dims" aria-live="polite">${previewDimsOk ? `Meri se v živo: ${(previewTotalL/1000).toFixed(2).replace('.', ',')} m × ${(+previewSt.widthOrHeightMm/1000).toFixed(2).replace('.', ',')} m` : 'Vnesite mere za takojšen prikaz geometrije.'}</div>
        <div class="cp-kpis" id="cp-kpis">
          <div><span>Površina / obseg</span><b>${previewDimsOk ? `${cpPovrsinaM2(previewSt).toFixed(1).replace('.', ',')} m²` : 'Vpišite mere'}</b></div>
          <div><span>Skupna dolžina</span><b>${previewDimsOk ? `${(previewTotalL/1000).toFixed(2).replace('.', ',')} m` : '—'}</b></div>
          <div><span>Št. desk/lamel (ocena)</span><b>${previewDimsOk ? `${previewEst.boards} kos` : 'Po meri'}</b></div>
          <div><span>Sestava sistema</span><b>${esc(previewEst.specLabel)}</b></div>
        </div>
        ${cpKontroleHTML(previewSt, previewCat.id)}
        ${previewDimsOk ? cpStockLengthCompareHTML(previewSt) : ''}
        ${step < 4 ? `
        <div class="cp-quote-note" style="margin-top:10px">
          <b>Brezplačna ponudba v 1–2 delovnih dneh.</b> Končni znesek potrdi svetovalec (teren, podlaga, optimalen razrez).
        </div>
        <details class="cp-bom-card" style="margin-top:10px">
          <summary class="cp-bom-head"><b>Podrobnosti ponudbe in material</b><span class="muted">Prikaži</span></summary>
          <div class="cp-bom-body">
            <div class="cp-bom-card" style="margin:0 0 10px;border:none;padding:0">
              <button type="button" class="cp-bom-head" id="cp-bom-toggle-preview" aria-expanded="${_cpState.showBom ? 'true' : 'false'}" style="padding:0 0 8px">
                <b>Povzetek materiala</b>
                <span class="muted">${_cpState.showBom ? 'Skrij' : 'Prikaži'}</span>
              </button>
              ${_cpState.showBom ? `<div class="cp-bom-body">
                <table class="cp-bom-table"><thead><tr><th>Postavka</th><th>Količina</th></tr></thead><tbody>
                  ${bom.map(r => `<tr><td>${esc(r.name)}<div class="muted" style="font-size:11px">${esc(r.note)}</div></td><td>${esc(r.qty)}</td></tr>`).join('')}
                </tbody></table>
                <div class="cp-bom-note">Orientacijsko. Končne količine in cena se potrdijo z Roksal ponudbo.</div>
              </div>` : ''}
            </div>
            <fieldset class="cp-delivery" style="margin:0 0 10px">
              <legend>Kako želite prejeti naročilo?</legend>
              <label class="chk-inline" for="cp-del-drug"><input type="radio" id="cp-del-drug" name="cp-delivery" value="delivery" data-cp-delivery ${_cpState.delivery !== 'pickup' ? 'checked' : ''}> Dostava po Sloveniji</label>
              <label class="chk-inline" for="cp-del-pickup"><input type="radio" id="cp-del-pickup" name="cp-delivery" value="pickup" data-cp-delivery ${_cpState.delivery === 'pickup' ? 'checked' : ''}> Osebni prevzem v salonu Kranj</label>
            </fieldset>
            <ul class="cp-perks" style="margin-top:0">
              <li>✓ <b>15-letna garancija WoodCore®</b> (HDPE vezivo, brez barvanja)</li>
              <li>✓ Optimalen izkoristek palic <b>4,0 m + 2,2 m</b> (terase) oz. <b>5,8 m</b> (ALU ojačitev)</li>
              <li>✓ Ogled vzorcev: <b>Savska Loka 21, Kranj</b> · 064 123 020 / 030 / 969</li>
            </ul>
            <div class="cp-trust-badges" role="group" aria-label="Roksal zagotovila">
              <span><b>20 let</b> na trgu</span>
              <span><b>15 let</b> garancije</span>
              <span><b>9.000+</b> strank</span>
              <span><b>Salon Kranj</b></span>
            </div>
          </div>
        </details>
        ` : `
        <div class="cp-bom-card" style="margin-top:10px">
          <button type="button" class="cp-bom-head" id="cp-bom-toggle-preview" aria-expanded="${_cpState.showBom ? 'true' : 'false'}">
            <b>Povzetek materiala</b>
            <span class="muted">${_cpState.showBom ? 'Skrij' : 'Prikaži'}</span>
          </button>
          ${_cpState.showBom ? `<div class="cp-bom-body">
            <table class="cp-bom-table"><thead><tr><th>Postavka</th><th>Količina</th></tr></thead><tbody>
              ${bom.map(r => `<tr><td>${esc(r.name)}<div class="muted" style="font-size:11px">${esc(r.note)}</div></td><td>${esc(r.qty)}</td></tr>`).join('')}
            </tbody></table>
            <div class="cp-bom-note">Orientacijsko. Končne količine in cena se potrdijo z Roksal ponudbo.</div>
          </div>` : ''}
        </div>
        <fieldset class="cp-delivery">
          <legend>Kako želite prejeti naročilo?</legend>
          <label class="chk-inline" for="cp-del-drug"><input type="radio" id="cp-del-drug" name="cp-delivery" value="delivery" data-cp-delivery ${_cpState.delivery !== 'pickup' ? 'checked' : ''}> Dostava po Sloveniji</label>
          <label class="chk-inline" for="cp-del-pickup"><input type="radio" id="cp-del-pickup" name="cp-delivery" value="pickup" data-cp-delivery ${_cpState.delivery === 'pickup' ? 'checked' : ''}> Osebni prevzem v salonu Kranj</label>
        </fieldset>
        <div class="cp-quote-note">
          <b>Osebna ponudba v 1–2 delovnih dneh:</b> končni znesek je odvisen od podlage, terena in optimalnega razreza palic brez nepotrebnega odpada — natančen izračun pripravi svetovalec v Kranju.
        </div>
        <div class="cp-trust-badges" role="group" aria-label="Roksal zagotovila">
          <span><b>20 let</b> na trgu</span>
          <span><b>15 let</b> garancije</span>
          <span><b>Več kot 9.000</b> strank</span>
          <span><b>Salon Kranj</b></span>
        </div>
        <ul class="cp-perks">
          <li>✓ <b>15-letna garancija WoodCore®</b> (lesni kompozit s HDPE vezivom, brez trščic in barvanja)</li>
          <li>✓ Optimalen izkoristek palic <b>4,0 m + 2,2 m</b> (terase) oz. <b>5,8 m</b> z notranjo ALU ojačitvijo (Romb / Kubo)</li>
          <li>✓ Ogled vzorcev v živo: <b>Savska Loka 21, 4000 Kranj</b> · Terase <b>064 123 020</b> · Ograje <b>064 123 030</b> · Fasade <b>064 120 969</b></li>
        </ul>
        <section class="cp-reviews" aria-label="Mnenja naročnikov Roksal">
          ${ROKSAL_REVIEWS.map((rv) => ` <blockquote class="cp-review"> <p>»${esc(rv.quote)}«</p> <footer><b>${esc(rv.who)}</b> · <span>${esc(rv.where)}</span></footer> </blockquote> `).join('')}
        </section>
        `}
      </div>
    </div>
    ${_cpState.submittedInquiry ? '' : `<div class="cp-deskbar" role="region" aria-label="Povzetek konstrukcije">
      <div class="cp-deskbar-meta">
        <span class="cp-deskbar-dot" aria-hidden="true"></span>
        <b>${previewDimsOk ? esc(previewAreaLabel) : 'Mere še niso vnesene'}</b>
        ${_cpState._merePredlagane ? `<span class="cp-deskbar-flag" title="Mere, ki smo jih predlagali, dokler jih ne potrdite">predlagane mere</span>` : ''}
        <span class="cp-deskbar-sep" aria-hidden="true">·</span>
        <span>${esc(previewCat.label)}</span>
        <span class="cp-deskbar-sep" aria-hidden="true">·</span>
        <span data-cp-deskbar-dims>${previewDimsOk ? `${(previewTotalL/1000).toFixed(2).replace('.',',')} m × ${(+previewSt.widthOrHeightMm/1000).toFixed(2).replace('.',',')} m` : '—'}</span>
        <span class="cp-deskbar-sep" aria-hidden="true">·</span>
        <span data-cp-deskbar-boards>${previewDimsOk ? `${previewEst.boards} kos` : '—'}</span>
        <span class="cp-deskbar-sep" aria-hidden="true">·</span>
        <span>${esc(previewCol.name)}</span>
      </div>
      <div class="cp-deskbar-actions">
        <span class="cp-deskbar-step">Korak ${step} / 4 · ${esc(curStep.short || curStep.label)}</span>
        ${/* NAMENOMA brez .primary: E2E zahteva najvec 1 primary CTA na strani,
             da stranka ne vidi vec enakovrednih glavnih gumbov. Ta vrstica je
             bliznjica, glavni gumb je v obrazcu - zato sekundarni slog. */''}
        ${step < 4
          ? `<button type="button" class="btn" id="cp-deskbar-next">Naprej →</button>`
          : (submitStep === 1
            ? `<button type="button" class="btn" id="cp-deskbar-next">Preglej →</button>`
            : `<button type="button" class="btn" id="cp-deskbar-submit" ${_cpState.submitting || _cpState.submittedInquiry ? 'disabled' : ''} aria-busy="${_cpState.submitting ? 'true' : 'false'}">${_cpState.submitting ? '<span class="cp-spinner dark" aria-hidden="true"></span>Pošiljanje…' : 'Pošlji povpraševanje →'}</button>`)}
      </div>
    </div>
    <div class="cp-mobile-sticky cp-mobile-sticky-config" role="region" aria-label="Hitri povzetek">
      <div class="cp-mobile-sticky-meta">
        ${/* Spodnja vrstica mora kazati TISTO konstrukcijo, ki jo stranka ureja.
             Prej je vedno brala prvo (izmerjeno: ob urejanju ograje je kazala
             "15,0 m² · 40 kos" od terase, medtem ko je izris kazal ograjo). */''}
        <b>${previewDimsOk ? esc(previewAreaLabel) : 'Vnesite mere'}</b>
        <span>Korak ${step} od 4 · ${esc(curStep.label)}${previewDimsOk ? ` · ${previewEst.boards} kos · ${(previewTotalL/1000).toFixed(2).replace('.',',')} m` : ''}</span>
      </div>
      ${step < 4
        ? `<button type="button" class="btn primary" id="cp-step-next-mobile">Naprej →</button>`
        : (submitStep === 1
          ? `<button type="button" class="btn primary" id="cp-step-next-mobile">Preglej →</button>`
          : `<button type="button" class="btn primary" id="cp-submit-inq-mobile" ${_cpState.submitting || _cpState.submittedInquiry ? 'disabled' : ''} aria-busy="${_cpState.submitting ? 'true' : 'false'}">${_cpState.submitting ? '<span class="cp-spinner" aria-hidden="true"></span>Pošiljanje…' : 'Pošlji →'}</button>`)}
    </div>`}`;
}
// Krmiljenje 3D pogleda (vrtenje s vleko, priblizevanje s kolescem in s
// prsti na telefonu). Izdvojeno, ker ga potrebujeta oba modelska pota:
// ograje (wpcfence) in terase (deck). Prej je bilo krmiljenje zapisano le v
// poti za ograje - ce bi ga kopirali, bi se oba razsla ob prvi spremembi.
function _cp3dBindControls(draw, start) {
  const c = document.getElementById('cp-3d-canvas');
  if (!c) return;
  let az = Number.isFinite(start?.az) ? start.az : 35;
  let elv = Number.isFinite(start?.el) ? start.el : 28;
  let distMul = Number.isFinite(start?.distMul) ? start.distMul : 1;
  let dragging = false, lastX = 0, lastY = 0;
  const clampEl = (v) => Math.max(-12, Math.min(82, v));
  draw(az, elv, distMul);
  c.onpointerdown = (ev) => {
    dragging = true; lastX = ev.clientX; lastY = ev.clientY;
    c.style.cursor = 'grabbing';
    try { c.setPointerCapture?.(ev.pointerId); } catch (e) { /* tiho */ }
  };
  c.onpointermove = (ev) => {
    if (!dragging) return;
    az += (ev.clientX - lastX) * 0.45;
    elv = clampEl(elv - (ev.clientY - lastY) * 0.3);
    lastX = ev.clientX; lastY = ev.clientY;
    _cp3dCam = { az, el: elv, distMul };
    draw(az, elv, distMul);
  };
  const stop = (ev) => {
    dragging = false; c.style.cursor = 'grab';
    try { c.releasePointerCapture?.(ev.pointerId); } catch (e) { /* tiho */ }
  };
  c.onpointerup = stop;
  c.onpointerleave = stop;
  c.onpointercancel = stop;
  c.onwheel = (ev) => {
    ev.preventDefault();
    distMul = Math.max(0.45, Math.min(4.5, distMul + (ev.deltaY > 0 ? 0.12 : -0.12)));
    _cp3dCam = { az, el: elv, distMul };
    draw(az, elv, distMul);
  };
}

function _cp3dBindPicker(canvas, pickElement, canvasPointToPixels, elements, draw) {
  if (!canvas) return;
  const ctx = canvas._cpPickCtx || (canvas._cpPickCtx = {});
  const incoming = Array.isArray(elements) ? elements : [];
  const stable = e => e ? `${e.role}|${e.name}|${Math.round(e.pos?.x || 0)}|${Math.round(e.pos?.y || 0)}|${Math.round(e.pos?.z || 0)}` : null;
  const old = ctx.elements || [];
  const previousSelected = old.find(e => e.id === ctx.selected);
  const previousHover = old.find(e => e.id === ctx.hover);
  const selectedKey = ctx.selectedKey || stable(previousSelected), hoverKey = ctx.hoverKey || stable(previousHover);
  ctx.selectedKey = selectedKey; ctx.hoverKey = hoverKey;
  Object.assign(ctx, {
    elements: incoming,
    hover: incoming.some(e => e.id === ctx.hover) ? ctx.hover : (incoming.find(e => stable(e) === hoverKey)?.id || null),
    selected: incoming.some(e => e.id === ctx.selected) ? ctx.selected : (incoming.find(e => stable(e) === selectedKey)?.id || null),
  });
  const paint = draw || ctx.draw;
  if (paint) ctx.draw = paint;
  const tip = document.getElementById('cp-3d-tooltip');
  ctx.updateTooltip = (element) => {
    if (!tip) return;
    if (!element) { tip.textContent = ''; tip.hidden = true; return; }
    const roles = { board:'deska', joist:'letev', pedestal:'podnožje', fascia:'obroba', post:'stebriček ograje', batten:'letev', carrier:'nosilec', anchor:'sidro', substrate:'podlaga', counter:'kontraletva' };
    const role = roles[element.role] || element.role || 'kos';
    const count = ctx.elements.filter(e => e.role === element.role && Math.round(e.L) === Math.round(element.L) && Math.round(e.W) === Math.round(element.W) && Math.round(e.H) === Math.round(element.H)).length;
    tip.textContent = `${element.name} · ${role} · ${Math.round(element.L)} × ${Math.round(element.W)} × ${Math.round(element.H)} mm · ${count}× v sestavi`;
    tip.hidden = false;
  };
  if (canvas.dataset.cpPickBound) return;
  canvas.dataset.cpPickBound = '1';
  const identify = (ev) => {
    const r = canvas.getBoundingClientRect();
    const c = canvas._cpPickCtx;
    if (!r.width || !r.height || !c?.cam) return null;
    const { x, y } = canvasPointToPixels(ev.clientX, ev.clientY, r, canvas.width, canvas.height);
    return pickElement(c.elements || [], c.cam, canvas.width, canvas.height, x, y, undefined, 0, null, !!c.xrayActive);
  };
  canvas.addEventListener('pointermove', (ev) => {
    const c = canvas._cpPickCtx;
    if (!c) return;
    if (c.pointer && (ev.buttons & 1) === 0) c.pointer = null;
    if (c.pointer && Math.abs(ev.clientX-c.pointer.x)+Math.abs(ev.clientY-c.pointer.y)>5) return;
    const hit = identify(ev); c.hover = hit?.id || null;
c.hoverKey = hit ? `${hit.role}|${hit.name}|${Math.round(hit.pos?.x || 0)}|${Math.round(hit.pos?.y || 0)}|${Math.round(hit.pos?.z || 0)}` : null;
    canvas.style.cursor = hit ? 'pointer' : 'grab';
    c.updateTooltip?.(hit); c.draw?.();
  });
  canvas.addEventListener('pointerdown', ev => { canvas._cpPickCtx.pointer={x:ev.clientX,y:ev.clientY}; });
  canvas.addEventListener('pointerup', ev => {
    const c=canvas._cpPickCtx;
    if(c?.pointer && Math.abs(ev.clientX-c.pointer.x)+Math.abs(ev.clientY-c.pointer.y)<6) {
      const hit=identify(ev); c.selected=hit?.id||null; c.hover=c.selected;
      c.selectedKey = c.hoverKey = hit ? `${hit.role}|${hit.name}|${Math.round(hit.pos?.x || 0)}|${Math.round(hit.pos?.y || 0)}|${Math.round(hit.pos?.z || 0)}` : null;
      c.updateTooltip?.(hit); c.draw?.();
    }
    if(c)c.pointer=null;
  });
  for(const name of ['pointerleave','pointercancel']) canvas.addEventListener(name,()=>{
    const c=canvas._cpPickCtx; if(!c)return;
    c.pointer=null;c.hover=null;c.hoverKey=null;
    c.updateTooltip?.(c.elements.find(e=>e.id===c.selected)||null);c.draw?.();
  });
  canvas.addEventListener('keydown',ev=>{
    const c=canvas._cpPickCtx, list=c?.elements||[];
    if(!list.length||!['ArrowLeft','ArrowRight','Enter'].includes(ev.key))return;
    ev.preventDefault();let i=list.findIndex(e=>e.id===c.selected);
    if(ev.key==='ArrowRight')i=(i+1)%list.length;
    else if(ev.key==='ArrowLeft')i=i<=0?list.length-1:i-1;
    else i=i<0?0:i;
    const hit=list[i];c.selected=c.hover=hit.id;c.selectedKey=c.hoverKey=`${hit.role}|${hit.name}|${Math.round(hit.pos?.x||0)}|${Math.round(hit.pos?.y||0)}|${Math.round(hit.pos?.z||0)}`;c.updateTooltip?.(hit);c.draw?.();
  });
}

async function renderCp3D() {
  const token = ++_cp3dRenderToken;
  const canvas = document.getElementById('cp-3d-canvas');
  const fallback = document.getElementById('cp-3d-fallback');
  if (!canvas) return;
  try {
    const { wpcFenceGeometry } = await import('./wpcfence.js');
    const { renderModel, makeCamera, modelBBox, pickElement, canvasPointToPixels, fitCameraDistance } = await import('./model3d.js');
    if (token !== _cp3dRenderToken) return;
    const canvas2 = document.getElementById('cp-3d-canvas');
    const fallback2 = document.getElementById('cp-3d-fallback');
    if (!canvas2) return;
    const activeC = (_cpState.secondEnabled && _cpState.activeConstruction === 'second') ? 'second' : 'primary';
    const st = activeC === 'second' ? cpSecondState() : _cpState;
    const catIsFence = isFenceCategory(st.category);

    // ---- TERASE: pravi 3D model s podkonstrukcijo ----
    //
    // Prej je bil 3D na voljo samo za ograje, zato je stranka pri terasi
    // videla le 2D tloris/celo/stran - in ni mogla presoditi, kako bo terasa
    // RES stala (podnozja, letve, zakljucna letev, visina nad tlemi).
    // Zdaj uporabimo isti generator kot Studio (js/deck.js), zato so stevilke
    // v 3D enake kosovnici: 48 desk, 17 letev, 136 podnozij pri 6,0 x 3,6 m.
    if (st.category === 'deck') {
      const { deckGeometry } = await import('./deck.js');
      const { renderModel: rM, makeCamera: mCam, modelBBox: mBox, pickElement, canvasPointToPixels } = await import('./model3d.js');
      if (token !== _cp3dRenderToken) return;
      const dL = Math.max(1000, +st.lengthMm || 6000);
      const dW = Math.max(800, +st.widthOrHeightMm || 3600);
      const profD = profileById(st.profileId) || {};
      // L/U: generator sprejme poligon, ne le pravokotnika. Zato obliko
      // pretvorimo v poligon (vogali v mm) - enako, kot to dela Studio.
      const dShape = String(st.shape || 'I').toUpperCase();
      const dB = Math.max(0, +st.sideBMm || 0);
      const dC = Math.max(0, +st.sideCMm || 0);
      let dPoly = null;
      if (dShape === 'L' && dB >= 300) {
        dPoly = cpDeckPolygon({ lengthMm:dL, widthOrHeightMm:dW, shape:'L', sideBMm:dB });
      } else if (dShape === 'U' && dB >= 300 && dC >= 300) {
        dPoly = cpDeckPolygon({ lengthMm:dL, widthOrHeightMm:dW, shape:'U', sideBMm:dB, sideCMm:dC });
      }
      const gen = deckGeometry({
        name: 'Terasa konfigurator',
        mode: dPoly && dPoly.length > 4 ? 'poly' : 'rect',
        poly: dPoly && dPoly.length > 4 ? dPoly : undefined,
        length: dL, width: dW,
        boardProfile: st.profileId || 'wc-klasik-4000',
        wpcColor: st.wpcColor || 'amazon-wood',
        gap: 5,
        stock: Number(profD.stock) || 4000,
        // Visina terase nad tlemi: privzeto 150 mm (nastavljiva podnozja),
        // ce je stranka izbrala teren z naklonom, upostevamo visinsko razliko.
        height: Math.max(60, Math.min(600, 150 + Math.max(0, +st.terrainDeltaMm || 0))),
        heightMax: Math.max(60, Math.min(700, 150 + Math.max(0, +st.terrainDeltaMm || 0))),
        fascia: true,
        slopePct: 1.5,
        wallGap: 10,
      });
      const dElems = (gen && gen.model) || [];
      if (!dElems.length) throw new Error('no deck model');
      // Barva: 3D mora kazati IZBRANI odtenek stranke, ne generične zelene.
      // model3d MATERIALS pozna le materiale (wpc/alu/les), zato barvo
      // odtenka vnesemo prek scene.colorOverride za wpc dele.
      const odtenek = WOODCORE_COLORS.find((c) => c.id === (st.wpcColor || 'amazon-wood')) || {};
      const hexToRgb = (h) => {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ''));
        if (!m) return null;
        const n = parseInt(m[1], 16);
        return [n >> 16 & 255, n >> 8 & 255, n & 255];
      };
      const wpcRgb = hexToRgb(odtenek.hex) || [125, 155, 118];
      const dBox = mBox(dElems);
      const dCenter = { x: (dBox.minx + dBox.maxx) / 2, y: (dBox.miny + dBox.maxy) / 2, z: (dBox.minz + dBox.maxz) / 2 };
      // Diagonala je premalo: platno je siroko (600+) in nizko (280 px), zato
      // se terasa odreze po visini. Oddaljenost mora upostevati RAZMERJE platna
      // in kot gledanja - sicer model vedno sega cez rob.
      const dDiag = Math.hypot(dBox.w, dBox.h, dBox.maxz - dBox.minz);
      const dCanvas = document.getElementById('cp-3d-canvas');
      const dRect = dCanvas ? dCanvas.getBoundingClientRect() : { width: 600, height: 280 };
      const dAspect = Math.max(0.5, Math.min(4, (dRect.width || 600) / (dRect.height || 280)));
      // Pri nizkem platnu (aspect > 2) je treba kader odpreti se dodatno.
      const dBaseDist = fitCameraDistance(dDiag, dAspect, 2.2 + Math.max(0, dAspect - 1.4) * 1.5, 6000, 4.0, dRect.width);
      const hitCanvas = document.getElementById('cp-3d-canvas');
      const dPickCtx = hitCanvas ? (hitCanvas._cpPickCtx || (hitCanvas._cpPickCtx = {})) : {};
      Object.assign(dPickCtx, { elements: dElems, hover: dElems.some(e => e.id === dPickCtx.hover) ? dPickCtx.hover : null, selected: dElems.some(e => e.id === dPickCtx.selected) ? dPickCtx.selected : null, pointer: null, cameraState: _cp3dCam });
      const dDraw = (az, elv, distMul) => {
        _cp3dCam = { az, el: elv, distMul };
        const c = document.getElementById('cp-3d-canvas');
        if (!c) return;
        const rect2 = c.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cw = Math.max(320, Math.round((rect2.width || 600) * dpr));
        const ch = Math.max(260, Math.round((rect2.height || 280) * dpr));
        if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
        const ctx2 = c.getContext('2d');
        if (!ctx2) return;
        const cam2 = dPickCtx.cam = mCam({ az, el: elv, dist: dBaseDist * distMul, target: dCenter, f: 2200 });
        dPickCtx.cameraState = { az, el: elv, distMul };
        dPickCtx.draw = () => dDraw(...Object.values(dPickCtx.cameraState));
        ctx2.clearRect(0, 0, cw, ch);
        rM(ctx2, cw, ch, {
          elements: dPickCtx.elements, cam: cam2, hidden: new Set(), selected: dPickCtx.selected, hover: dPickCtx.hover, highlight: [], explode: 0,
          grid: true, sky: ['#dbe7f3', '#f4f6fa'], shadows: false,
          gridCenter: { x: dCenter.x, y: dCenter.y }, center: dCenter,
          colorOverride: { wpc: wpcRgb },
          xrayRoles: _cpState._cp3dXray ? ['board'] : [],
        });
      };
      _cp3dBindControls(dDraw, { az: Number.isFinite(_cp3dCam.az) ? _cp3dCam.az : 38, el: Number.isFinite(_cp3dCam.el) ? _cp3dCam.el : 26, distMul: Number.isFinite(_cp3dCam.distMul) ? _cp3dCam.distMul : 1 });
      if (hitCanvas) {
        const tooltip = document.getElementById('cp-3d-tooltip');
        const updateTooltip = (element) => {
          if (!tooltip) return;
          const roleName = ({ board:'deska', joist:'letev', pedestal:'podnožje', fascia:'obroba', post:'stebriček ograje' })[element?.role] || element?.role || '';
          const count = element ? dPickCtx.elements.filter(e => e.role === element.role && Math.round(e.L) === Math.round(element.L) && Math.round(e.W) === Math.round(element.W) && Math.round(e.H) === Math.round(element.H)).length : 0;
          tooltip.textContent = element ? `${element.name} · ${roleName} · ${Math.round(element.L)} × ${Math.round(element.W)} × ${Math.round(element.H)} mm · ${count}× v sestavi` : '';
          tooltip.hidden = !element;
        };
        dPickCtx.updateTooltip = updateTooltip;
        if (!hitCanvas.dataset.cpPickBound) {
          hitCanvas.dataset.cpPickBound = '1';
          const identify = (ev) => {
            const r = hitCanvas.getBoundingClientRect();
            if (!r.width || !r.height || !hitCanvas._cpPickCtx?.cam) return null;
            const { x: mx, y: my } = canvasPointToPixels(ev.clientX, ev.clientY, r, hitCanvas.width, hitCanvas.height);
            return pickElement(hitCanvas._cpPickCtx.elements, hitCanvas._cpPickCtx.cam, hitCanvas.width, hitCanvas.height, mx, my);
          };
          hitCanvas.addEventListener('pointermove', (ev) => {
            const ctx = hitCanvas._cpPickCtx;
            if (!ctx) return;
            if (ctx.pointer && (ev.buttons & 1) === 0) ctx.pointer = null;
            if (ctx.pointer && Math.abs(ev.clientX-ctx.pointer.x)+Math.abs(ev.clientY-ctx.pointer.y)>5) return;
            const el = identify(ev);
            ctx.hover = el?.id || null;
            hitCanvas.style.cursor = el ? 'pointer' : 'grab';
            ctx.updateTooltip?.(el);
            ctx.draw?.();
          });
          hitCanvas.addEventListener('pointerdown', ev => { hitCanvas._cpPickCtx.pointer={x:ev.clientX,y:ev.clientY}; });
          hitCanvas.addEventListener('pointerup', ev => {
            const ctx = hitCanvas._cpPickCtx;
            if (ctx?.pointer && Math.abs(ev.clientX-ctx.pointer.x)+Math.abs(ev.clientY-ctx.pointer.y)<6) {
              const el=identify(ev); ctx.selected=el?.id||null; ctx.hover=ctx.selected;
              ctx.updateTooltip?.(el); ctx.draw?.();
            }
            if (ctx) ctx.pointer=null;
          });
          for (const eventName of ['pointerleave','pointercancel']) {
            hitCanvas.addEventListener(eventName, () => {
              const ctx=hitCanvas._cpPickCtx;
              if (!ctx) return;
              ctx.pointer=null; ctx.hover=null;
              const sel = ctx.elements.find((e) => e.id === ctx.selected) || null;
              ctx.updateTooltip?.(sel); ctx.draw?.();
            });
          }
          hitCanvas.addEventListener('keydown', ev => {
            const ctx=hitCanvas._cpPickCtx, els=ctx?.elements || [];
            if (!els.length || !['ArrowLeft','ArrowRight','Enter'].includes(ev.key)) return;
            ev.preventDefault();
            let index=els.findIndex(e=>e.id===ctx.selected);
            if (ev.key==='ArrowRight') index=(index+1)%els.length;
            else if (ev.key==='ArrowLeft') index=(index<=0?els.length-1:index-1);
            else index=index<0?0:index;
            const el=els[index]; ctx.selected=ctx.hover=el.id;
            ctx.updateTooltip?.(el); ctx.draw?.();
          });
        }
        dPickCtx.updateTooltip(dPickCtx.elements.find(e=>e.id===dPickCtx.selected) || null);
      }
      const dSum = gen.summary || {};
      const dNote = document.getElementById('cp-3d-count');
      const dDimsOk = cpDimsComplete(st) && !(activeC !== 'second' && _cpState._merePredlagane);
      if (dNote) {
        dNote.textContent = dDimsOk
          ? `${dSum.boardPieces || 0} kos desk · ${dSum.joistPieces || 0} letev · ${dSum.pedestalQty || 0} podnozij · ${dSum.joints || 0} stikov`
          : 'Orientacijski 3D prikaz — vnesite mere za izračun količin.';
      }
      return;
    }

    // ---- FASADA IN NAPUSC: generator facade.js ----
    //
    // Prezracevana fasada in napusc sta ploskovni konstrukciji z
    // podkonstrukcijo (letve, distancniki, sidra) - v 2D se sloji ne vidijo.
    // V 3D se vidi, kako globoko se obloga odmakne od podlage.
    if (st.category === 'facade' || st.category === 'soffit') {
      const { facadeGeometry } = await import('./facade.js');
      const { renderModel: rM2, makeCamera: mCam2, modelBBox: mBox2 } = await import('./model3d.js');
      if (token !== _cp3dRenderToken) return;
      const fL = Math.max(1000, +st.lengthMm || 6000);
      const fH = Math.max(500, +st.widthOrHeightMm || 2800);
      const odtenek2 = WOODCORE_COLORS.find((c) => c.id === (st.wpcColor || 'amazon-wood')) || {};
      const hex2 = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
      const fRgb = hex2(odtenek2.hex) || [125, 155, 118];
      let fGen = null;
      try {
        fGen = facadeGeometry({
          length: fL, height: fH,
          boardProfile: st.profileId || 'wc-romb-67x26',
          wpcColor: st.wpcColor || 'amazon-wood',
          gap: 5, vent: 30, substrate: 'beton',
          boardDir: st.category === 'soffit' ? 'horizontal' : 'horizontal',
        });
      } catch (e) { fGen = null; }
      const fElems = (fGen && fGen.model) || [];
      if (!fElems.length) throw new Error('no facade model');
      const fBox = mBox2(fElems);
      const fCenter = { x: (fBox.minx + fBox.maxx) / 2, y: (fBox.miny + fBox.maxy) / 2, z: (fBox.minz + fBox.maxz) / 2 };
      const fDiag = Math.hypot(fBox.w, fBox.h, fBox.maxz - fBox.minz);
      const fCanvas = document.getElementById('cp-3d-canvas');
      const fRect = fCanvas ? fCanvas.getBoundingClientRect() : { width: 600, height: 280 };
      const fAspect = Math.max(0.5, Math.min(4, (fRect.width || 600) / (fRect.height || 280)));
      // Fasada je PLOSKOVNA (6,0 x 2,8 m) in pri kotu 12° se odpre po celi
      // sirini - 2,2x diagonala je premalo, model sega cez rob. 3,4x + rezerva
      // za razmerje platna da celo fasado v kader.
      const fBaseDist = fitCameraDistance(fDiag, fAspect, 3.4 + Math.max(0, fAspect - 1.4) * 1.6, 6000, 4.5, fRect.width);
      const fPickCtx = fCanvas ? (fCanvas._cpPickCtx || (fCanvas._cpPickCtx = {})) : {};
      const fDraw = (az, elv, distMul) => {
        _cp3dCam = { az, el: elv, distMul };
        const c = document.getElementById('cp-3d-canvas');
        if (!c) return;
        const rect3 = c.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cw = Math.max(320, Math.round((rect3.width || 600) * dpr));
        const ch = Math.max(260, Math.round((rect3.height || 280) * dpr));
        if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
        const ctx3 = c.getContext('2d');
        if (!ctx3) return;
        const cam3 = mCam2({ az, el: elv, dist: fBaseDist * distMul, target: fCenter, f: 2200 });
        fPickCtx.xrayActive = !!_cpState._cp3dXray;
        Object.assign(fPickCtx, { elements: fElems, cam: cam3, draw: () => fDraw(_cp3dCam.az, _cp3dCam.el, _cp3dCam.distMul) });
        ctx3.clearRect(0, 0, cw, ch);
        rM2(ctx3, cw, ch, {
          elements: fPickCtx.elements, cam: cam3, hidden: new Set(), selected: fPickCtx.selected, hover: fPickCtx.hover, highlight: [], explode: 0,
          grid: true, sky: ['#dbe7f3', '#f4f6fa'], shadows: false,
          gridCenter: { x: fCenter.x, y: fCenter.y }, center: fCenter,
          colorOverride: { wpc: fRgb },
          // Rentgen: podkonstrukcija (letve, distancniki) pod oblogo.
          xrayRoles: _cpState._cp3dXray ? ['board'] : [],
        });
      };
      _cp3dBindPicker(fCanvas, pickElement, canvasPointToPixels, fElems, () => fDraw(_cp3dCam.az, _cp3dCam.el, _cp3dCam.distMul));
      _cp3dBindControls(fDraw, { az: Number.isFinite(_cp3dCam.az) ? _cp3dCam.az : 30, el: Number.isFinite(_cp3dCam.el) ? _cp3dCam.el : 12, distMul: Number.isFinite(_cp3dCam.distMul) ? _cp3dCam.distMul : 1 });
      const fS = fGen.summary || {};
      const fNote = document.getElementById('cp-3d-count');
      const fDimsOk = cpDimsComplete(st) && !(activeC !== 'second' && _cpState._merePredlagane);
      if (fNote) {
        fNote.textContent = fDimsOk
          ? `${fS.boardPieces || 0} kos obloge · ${fS.battenPieces || 0} nosilnih letev · ${fS.counterPieces || 0} distancnikov · ${fS.anchorQty || 0} sider`
          : 'Orientacijski 3D prikaz — vnesite mere za izračun količin.';
      }
      return;
    }

    if (!catIsFence) {
      if (fallback2) { fallback2.style.display = 'flex'; fallback2.textContent = '3D predogled za to kategorijo ni na voljo. Uporabite 2D predogled ali Studio.'; }
      canvas2.style.display = 'none';
      return;
    }
    const L = Math.max(500, +st.lengthMm || 5000);
    const W = Math.max(400, +st.widthOrHeightMm || 1800);
    const shape = String(st.shape || 'I').toUpperCase();
    const sideB = Math.max(500, +st.sideBMm || 3600);
    const sideC = Math.max(500, +st.sideCMm || L);
    const terrainMode = (st.terrain === 'steps') ? 'step' : 'follow';
    const slopePct = (deltaMm, segLen) => (segLen > 0 && (st.terrain === 'slope' || st.terrain === 'steps')) ? (Math.max(0, +deltaMm || 0) / segLen) * 100 : 0;
    const dA = Math.max(0, +st.terrainDeltaMm || 0);
    const dB = Math.max(0, +st.terrainDeltaBMm || 0);
    const dC = Math.max(0, +st.terrainDeltaCMm || 0);
    const segH = [Math.max(0,+st.segHeightMm||0), Math.max(0,+st.segHeightBMm||0), Math.max(0,+st.segHeightCMm||0)];
    const segBC = [Math.max(0,Math.round(+st.segBayCountA||0)), Math.max(0,Math.round(+st.segBayCountB||0)), Math.max(0,Math.round(+st.segBayCountC||0))];
    const segBW = [st.segBayWidthsA, st.segBayWidthsB, st.segBayWidthsC];
    const segBase = (len, idx, angle) => {
      const o = { length: len, angle, slope: +slopePct([dA,dB,dC][idx] || 0, len).toFixed(3), mode: terrainMode };
      if (segH[idx] >= 400) o.height = Math.round(segH[idx]);
      if (Array.isArray(segBW[idx]) && segBW[idx].length) o.bayWidths = segBW[idx].map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0).slice(0,60);
      else if (segBC[idx] >= 1) o.bayCount = segBC[idx];
      return o;
    };
    const segments = shape === 'U'
      ? [segBase(L, 0, 90), segBase(sideB, 1, 90), segBase(sideC, 2, 0)]
      : shape === 'L'
        ? [segBase(L, 0, 90), segBase(sideB, 1, 0)]
        : [segBase(L, 0, 0)];

    const info = fenceSegmentsInfo(st);
    const gateSeg = info.gateSeg;
    const segLenForGate = Math.max(500, Number(segments[gateSeg]?.length) || L);
    const gateW = Math.max(600, Math.min(segLenForGate - 200, Number(st.gateWidthMm) || 1000));
    const segInfoForGate = info.segs[gateSeg] || info.segs[0] || { bays: 1, bayW: info.spacing, len: segLenForGate };
    const nBaysForGate = Math.max(1, segInfoForGate.bays || 1);
    // widths from fenceSegmentsInfo already sum to usable (gate-aware)
    const widthsForGate = (Array.isArray(segInfoForGate.bayWidths) && segInfoForGate.bayWidths.length === nBaysForGate)
      ? segInfoForGate.bayWidths.slice()
      : Array.from({ length: nBaysForGate }, () => Math.max(1, (segInfoForGate.usableLen || (segLenForGate - gateW))) / nBaysForGate);
    const boundariesForGate = [0];
    for (let k=0;k<nBaysForGate;k++) boundariesForGate.push(boundariesForGate[k] + (widthsForGate[k] || 0));
    let gatePos = Math.max(100, Math.round((segLenForGate - gateW) / 2));
    if (Number.isFinite(+st.gateBayIndex) && +st.gateBayIndex >= 0) {
      const k = Math.max(0, Math.min(nBaysForGate, Math.round(+st.gateBayIndex)));
      const bayPos = Math.round(boundariesForGate[k] || 0);
      gatePos = Math.max(100, Math.min(Math.max(100, segLenForGate - gateW - 100), bayPos));
    }
    const gatesBase = st.hasGate && segLenForGate >= gateW + 200
      ? [{ segment: gateSeg, pos: gatePos, width: gateW, type: st.gateType === 'drive' ? 'drive' : 'walk', hinge: st.gateHinge === 'right' ? 'right' : 'left' }]
      : [];

    const isVert = st.category === 'fence-vert' || st.profileId === 'wc-polna-100' || st.category === 'carport';
    const mountMap = { concrete: 'ground', plate: 'slab', existing: 'ground' };
    const mount = mountMap[String(st.mountType || '')] || 'ground';

    const buildElements = (gateOpenDeg = 28) => {
      const gates = gatesBase.map(g => ({ ...g, openDeg: gateOpenDeg }));
      const geom = wpcFenceGeometry({
        name: 'Konfigurator 3D',
        segments,
        gates,
        height: W,
        existingPosts: !!st.existingPosts || String(st.mountType || '') === 'existing',
        postProfile: 'wc-alu-steber-60',
        postSpacingMax: info.spacing,
        mount,
        boardProfile: st.profileId || (isVert ? 'wc-polna-100' : 'wc-romb-67x26'),
        wpcColor: st.wpcColor || 'amazon-wood',
        boardDir: isVert ? 'vertical' : 'horizontal',
        gap: st.category === 'carport' ? 12 : 5,
        handrail: st.category !== 'carport',
        handrailProfile: 'wc-rocaj-92x45',
      });
      return (geom && geom.model) || [];
    };
    let elements = buildElements(gatesBase.length ? 0 : 28);
    if (!elements.length) throw new Error('no model');

    const box = modelBBox(elements);
    const minx = box?.minx ?? 0, maxx = box?.maxx ?? L, miny = box?.miny ?? 0, maxy = box?.maxy ?? 200, minz = box?.minz ?? 0, maxz = box?.maxz ?? W;
    const center = { x: (minx + maxx) / 2, y: (miny + maxy) / 2, z: (minz + maxz) / 2 };
    const size = Math.max(maxx - minx, maxy - miny, maxz - minz, 1000);
    const fenceDiag = Math.hypot((box?.w ?? (maxx-minx)), (box?.h ?? (maxy-miny)), (maxz - minz));
    const fenceRect = canvas2.getBoundingClientRect();
    const fenceAspect = Math.max(0.5, Math.min(4, (fenceRect.width || 600) / (fenceRect.height || 280)));
    const baseDist = fitCameraDistance(fenceDiag, fenceAspect, 3.2, 3000, 4.2, fenceRect.width);
    const fencePickCtx = canvas2._cpPickCtx || (canvas2._cpPickCtx = {});

    const draw = (az, elv, distMul) => {
      _cp3dCam = { az, el: elv, distMul };
      const c = document.getElementById('cp-3d-canvas');
      if (!c) return;
      const rect = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.max(320, Math.round((rect.width || 600) * dpr));
      const ch = Math.max(260, Math.round((rect.height || 280) * dpr));
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const cam = makeCamera({ az, el: elv, dist: baseDist * distMul, target: center, f: 2200 });
      const byStable = key => elements.find(e => `${e.role}|${e.name}|${Math.round(e.pos?.x || 0)}|${Math.round(e.pos?.y || 0)}|${Math.round(e.pos?.z || 0)}` === key);
      fencePickCtx.selected = elements.some(e => e.id === fencePickCtx.selected) ? fencePickCtx.selected : (byStable(fencePickCtx.selectedKey)?.id || null);
      fencePickCtx.hover = elements.some(e => e.id === fencePickCtx.hover) ? fencePickCtx.hover : (byStable(fencePickCtx.hoverKey)?.id || null);
      Object.assign(fencePickCtx, { elements, cam, draw: () => draw(_cp3dCam.az, _cp3dCam.el, _cp3dCam.distMul) });
      ctx.clearRect(0, 0, cw, ch);
      // Rentgen tudi pri ograjah: prozorne deske razkrijejo stebre in letve.
      // Pri terasi je to nujno (podkonstrukcija je pod deskami), pri ograji pa
      // pomaga videti, ali je steber res tam, kjer stranka misli.
      const xrayF = _cpState._cp3dXray ? ['board'] : [];
      fencePickCtx.xrayActive = xrayF.includes('board');
      const fenceCol = WOODCORE_COLORS.find((c) => c.id === (st.wpcColor || 'amazon-wood')) || {};
      const fHex = /^#?([0-9a-f]{6})$/i.exec(String(fenceCol.hex || ''));
      const fenceRgb = fHex ? [parseInt(fHex[1], 16) >> 16 & 255, parseInt(fHex[1], 16) >> 8 & 255, parseInt(fHex[1], 16) & 255] : null;
      renderModel(ctx, cw, ch, { elements: fencePickCtx.elements, cam, hidden: new Set(), selected: fencePickCtx.selected, hover: fencePickCtx.hover, highlight: [], explode: 0, grid: true, sky: ['#dbe7f3', '#f4f6fa'], shadows: false, gridCenter: { x: center.x, y: center.y }, center, ...(fenceRgb ? { colorOverride: { wpc: fenceRgb } } : {}), xrayRoles: xrayF });
    };

    const az0 = Number.isFinite(_cp3dCam.az) ? _cp3dCam.az : 35;
    const el0 = Number.isFinite(_cp3dCam.el) ? _cp3dCam.el : 28;
    const dm0 = Number.isFinite(_cp3dCam.distMul) ? _cp3dCam.distMul : 1.0;
    let az = az0, elv = el0, distMul = dm0;
    _cp3dBindPicker(canvas2, pickElement, canvasPointToPixels, elements, () => draw(az, elv, distMul));
    draw(az, elv, distMul);
    // B2 fine: subtle gate-leaf opening animation (shows 3D leaf geometry)
    if (gatesBase.length > 0) {
      const start = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const dur = 900;
      const step = (nowTs) => {
        if (token !== _cp3dRenderToken) return;
        const now = Number.isFinite(nowTs) ? nowTs : ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
        const t = Math.min(1, (now - start) / dur);
        const ease = 1 - Math.pow(1 - t, 3);
        elements = buildElements(ease * 28);
        draw(az, elv, distMul);
        if (t < 1 && typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(step);
      };
      if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(step);
    }

    let dragging = false, lastX = 0, lastY = 0;
    canvas2.onpointerdown = (ev) => { dragging = true; lastX = ev.clientX; lastY = ev.clientY; canvas2.setPointerCapture?.(ev.pointerId); canvas2.style.cursor = 'grabbing'; };
    canvas2.onpointermove = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX; lastY = ev.clientY;
      az += dx * 0.5;
      elv = Math.max(5, Math.min(80, elv - dy * 0.3));
      _cp3dCam = { az, el: elv, distMul };
      draw(az, elv, distMul);
    };
    const stopDrag = (ev) => { dragging = false; canvas2.style.cursor = 'grab'; try { canvas2.releasePointerCapture?.(ev.pointerId); } catch {} };
    canvas2.onpointerup = stopDrag;
    canvas2.onpointerleave = stopDrag;
    canvas2.onpointercancel = stopDrag;
    canvas2.onwheel = (ev) => { ev.preventDefault(); distMul = Math.max(0.45, Math.min(4.5, distMul + (ev.deltaY > 0 ? 0.12 : -0.12))); _cp3dCam = { az, el: elv, distMul }; draw(az, elv, distMul); };
  } catch (err) {
    const fallback3 = document.getElementById('cp-3d-fallback');
    const canvas3 = document.getElementById('cp-3d-canvas');
    if (fallback3) { fallback3.style.display = 'flex'; fallback3.textContent = '3D predogled trenutno ni na voljo. Uporabite 2D predogled.'; }
    if (canvas3) canvas3.style.display = 'none';
    console.warn('cp3d:', err);
  }
}

// LEVA NAVIGACIJA KONFIGURATORJA
//
// Vzorec prevzet po pregledu BuildPlot3D (posnetki 2026-12-13): orodja so
// zbrana v trajnem levem stolpcu, razvrscena v skupine, aktivno je oznaceno.
// Koda in postavitev sta LASTNI - od vzorca je prevzet samo princip
// (orodje -> skupina -> aktivno stanje), ne izraz. Glej
// docs/vmesnik-buildplot-vzor-2026-12-13.md §0.
//
// Zakaj to pomaga: v prejsnji postavitvi je bila izbira tipa konstrukcije
// v 1. koraku desne plosce, zato je stranka ob vsakem premiku koraka
// izgubila pogled na to, kaj vse lahko izrise. Tu je seznam vedno viden.
// Kateri zavihki so "delovni" in dobijo levo navigacijo.
// Domov je promocijska stran - tam leva navigacija ne pomaga in bi jo
// podrla; zato jo dobijo le izris, stopnice, ponudba in projekti.
function cpIsWorkTab() {
  return ['config', 'stairs', 'quote', 'my'].includes(_cpState.tab);
}

function cpRenderSideRail(cat, gIdent) {
  const activeCat = _cpState.tab === 'config';
  const orodja = CP_CATEGORIES.map((c) => `
    <a href="/izris/${esc(c.slug)}" class="cp-rail-item ${activeCat && c.id === cat.id ? 'active' : ''}"
       ${activeCat && c.id === cat.id ? 'aria-current="page"' : ''} title="${esc(c.label)}">
      <span class="cp-rail-ico" aria-hidden="true">${c.icon || ''}</span>
      <span class="cp-rail-label">${esc(cpRailShortLabel(c))}</span>
    </a>`).join('');
  return `
    <aside class="cp-rail" aria-label="Orodja za izris">
      <div class="cp-rail-group">
        <span class="cp-rail-head">Izris</span>
        ${orodja}
        <a href="/izris/stopnice" class="cp-rail-item ${_cpState.tab === 'stairs' ? 'active' : ''}" title="Zunanje stopnice">
          <span class="cp-rail-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h4v-4h4v-4h4V8h4V4"/></svg></span>
          <span class="cp-rail-label">Stopnice</span>
        </a>
      </div>
      <div class="cp-rail-group">
        <span class="cp-rail-head">Moje delo</span>
        <a href="/ponudba" class="cp-rail-item ${_cpState.tab === 'quote' ? 'active' : ''}" title="Moja ponudba">
          <span class="cp-rail-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l5 5v13H6z"/><path d="M15 3v5h5"/><path d="M9 13h6M9 17h6"/></svg></span>
          <span class="cp-rail-label">Moja ponudba</span>
        </a>
        <a href="/projekti" class="cp-rail-item ${_cpState.tab === 'my' ? 'active' : ''}" title="Moji projekti">
          <span class="cp-rail-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></span>
          <span class="cp-rail-label">Moji projekti</span>
        </a>
      </div>
      <div class="cp-rail-group cp-rail-account">
        ${gIdent?.email
          ? `<span class="cp-rail-user" title="${esc(gIdent.email)}">✓ ${esc(gIdent.email.split('@')[0])}</span>`
          : `<a href="/osebje" class="cp-rail-item cp-rail-muted" title="Prijava za osebje"><span class="cp-rail-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.2"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/></svg></span><span class="cp-rail-label">Prijava</span></a>`}
      </div>
    </aside>`;
}

// Kratke oznake za levo navigacijo - polna imena so predolga za 200 px steber.
function cpRailShortLabel(c) {
  const kratko = {
    deck: 'Terasa', 'fence-horiz': 'Prečna ograja', 'fence-vert': 'Pokončna ograja',
    carport: 'Nadstrešek', soffit: 'Napušč', facade: 'Fasada', partition: 'Pregrada',
  };
  return kratko[c.id] || c.label;
}

function renderCustomerPortal() {
  const host = el('customer-portal');
  if (!host) return;
  if (_staffAuthBackdrop) {
    if (typeof document !== 'undefined') document.title = 'Portal za zaposlene | Roksal d.o.o. Kranj';
    host.innerHTML = `
      <div class="cp-shell cp-staff-auth-shell">
        <header class="cp-top">
          <a href="/" class="cp-brand" aria-label="Roksal WoodCore – na domačo stran">
            <span class="cp-logo" aria-hidden="true">R</span>
            <div>
              <b>Roksal · WoodCore®</b>
              <span>Razstavni salon Savska Loka 21, Kranj</span>
            </div>
          </a>
        </header>
        <div class="cp-staff-auth-main">
          <p class="cp-lp-eyebrow">Portal za osebje</p>
          <h1>Prijava za zaposlene Roksal</h1>
          <p>Za vstop v Pisarno Kranj ali terenski portal Monter uporabite prijavno okno.</p>
          <a href="/" class="btn">Nazaj na javno stran</a>
        </div>
      </div>`;
    return;
  }
  const cat = CP_CATEGORIES.find((c) => c.id === _cpState.category) || CP_CATEGORIES[0];
  if (!cat.profiles.includes(_cpState.profileId)) _cpState.profileId = cat.profiles[0];
  normalizeCpSurface(); // površina mora ustrezati družini profila (KLASIK / RUSTIC)
  // Barve filtriramo po izbranem profilu (roksal.com: Kubo 4, POLNA-128 5, POLNA-100 8, Romb/terasni 7)
  if (!woodcoreColorAvailable(_cpState.profileId, _cpState.wpcColor)) {
    const avail = woodcoreColorsForProfile(_cpState.profileId);
    if (avail.length) _cpState.wpcColor = avail[0].id;
  }
  const est = estimateCustomerPreview(_cpState);
  const col = woodcoreColorById(_cpState.wpcColor);
  const gIdent = getVerifiedGoogleIdentity();
  const prefillName = _cpState.draftName || gIdent?.name || '';
  const prefillEmail = gIdent?.email || _cpState.draftEmail || '';

  if (typeof document !== 'undefined') {
    const TAB_TITLES = {
      home: 'WoodCore® WPC terase, ograje in fasade | Roksal Kranj – ponudba v 1–2 dneh',
      config: 'Izris konstrukcije – ponudba v 1–2 delovnih dneh | Roksal WoodCore®',
      quote: 'Moja ponudba in sledenje povpraševanju | Roksal WoodCore®',
      my: 'Moji projekti in garancija | Roksal WoodCore®',
      stairs: 'Zunanje WoodCore® stopnice – povpraševanje | Roksal Kranj',
      'not-found': 'Kategorije izrisa ni mogoče najti | Roksal WoodCore®',
    };
    document.title = TAB_TITLES[_cpState.tab] || TAB_TITLES.home;
  }

  host.innerHTML = `
    <div class="cp-shell">
      <header class="cp-top">
        <a href="/" class="cp-brand" id="cp-brand-home" aria-label="Roksal WoodCore – na domačo stran">
          <span class="cp-logo">R</span>
          <div>
            <b>Roksal · WoodCore®</b>
            <span>Razstavni salon Savska Loka 21, Kranj</span>
          </div>
        </a>
        <nav class="cp-nav" aria-label="Glavna navigacija">
          <a href="/" class="cp-tab ${_cpState.tab === 'home' ? 'active' : ''}" data-cp-tab="home" ${_cpState.tab === 'home' ? 'aria-current="page"' : ''}>Domov</a>
          <a href="/izris/${esc(cat.slug)}" class="cp-tab ${_cpState.tab === 'config' ? 'active' : ''}" data-cp-tab="config" ${_cpState.tab === 'config' ? 'aria-current="page"' : ''}>Izris konstrukcije</a>
          <a href="/ponudba" class="cp-tab ${_cpState.tab === 'quote' ? 'active' : ''}" data-cp-tab="quote" ${_cpState.tab === 'quote' ? 'aria-current="page"' : ''}>Moja ponudba</a>
          <a href="/projekti" class="cp-tab ${_cpState.tab === 'my' ? 'active' : ''}" data-cp-tab="my" ${_cpState.tab === 'my' ? 'aria-current="page"' : ''}>Moji projekti${gIdent?.email ? ' ✓' : ''}</a>
          <button type="button" class="cp-tab" id="cp-help-btn" aria-label="Odpri pomoč">? Pomoč</button>
          ${cpPhoneHeaderHTML()}
          ${gIdent?.email ? `
            <span class="google-verified-pill" id="cp-header-user" title="Prijavljeni z Googlom">✓ ${esc(gIdent.email)}</span>
            <button type="button" class="btn small" id="cp-logout-btn">Odjava</button>
          ` : ''}
        </nav>
      </header>

      <div class="cp-body ${cpIsWorkTab() ? 'cp-body--work' : ''}">
        ${cpIsWorkTab() ? cpRenderSideRail(cat, gIdent) : ''}
        <div class="cp-work-main">
        ${_cpState.tab === 'metodologija' ? renderMetodologijaHTML() : _cpState.tab === 'stairs' ? renderStairsInquiryHTML() : _cpState.tab === 'not-found' ? renderUnknownCategoryHTML(_cpState.unknownCategorySlug) : _cpState.tab === 'home' ? renderPromoHomeHTML() : _cpState.tab === 'quote' || _cpState.tab === 'my' ? '' : `
            ${renderConfigWizardHTML({cat, col, est, gIdent, prefillName, prefillEmail})}
        `}
        ${_cpState.tab === 'quote' ? (() => {
          const tr = _cpState.trackedInquiry;
          const stLower = String(tr?.status || '').toLowerCase();
          const step2 = tr && ['v obdelavi', 'ponudba pripravljena', 'v izvedbi', 'zaključeno'].includes(stLower);
          const step3 = tr && (tr.hasQuoteReady || ['ponudba pripravljena', 'v izvedbi', 'zaključeno'].includes(stLower));
          const step4 = tr && (tr.hasWorkOrder || ['v izvedbi', 'zaključeno'].includes(stLower));
          return `
          <div class="cp-quote-box">
            <h1 style="margin:0 0 8px;font-size:22px">Odprite osebno ponudbo ali preverite status povpraševanja <button type="button" class="help-q" data-help-id="portals-overview" aria-label="Pomoč: ponudba in sledenje" title="Pomoč">?</button></h1>
            <p class="muted">Vpišite kodo ponudbe (<code>sh-...</code> / povezavo <code>#share=...</code>) za ogled ponudbe, njeno potrditev in podatke za plačilo are — ali kodo povpraševanja (<code>POV-...</code>) za sledenje statusu. <button type="button" class="help-q" data-help-id="trouble-sync" aria-label="Pomoč: sledenje in sinhronizacija" title="Pomoč">?</button></p>
            <div class="row" style="gap:8px;max-width:600px;margin-top:12px">
              <label for="cp-quote-input" class="sr-only">Koda ponudbe ali povpraševanja</label>
              <input id="cp-quote-input" class="grow" value="${esc(_cpState.quoteCode)}" placeholder="Koda ponudbe (sh-...) ali povpraševanja (POV-...)">
              <button type="button" class="btn primary" id="cp-open-quote-btn">Preveri / Odpri →</button>
            </div>
            <div class="pa-err" id="cp-quote-err" hidden style="max-width:600px;margin-top:10px"></div>

            ${!tr ? `
            <div class="cp-quote-empty" id="cp-quote-empty">
              <div class="cp-qe-steps">
                <b>Kako poteka?</b>
                <ol>
                  <li><span>1</span> Izpolnite <a href="/izris">izris konstrukcije</a> in oddajte povpraševanje.</li>
                  <li><span>2</span> Na e-pošto prejmete kodo povpraševanja <code>POV-…</code> in nato ponudbe <code>sh-…</code>.</li>
                  <li><span>3</span> Kodo vpišete zgoraj — tukaj vidite status, ponudbo in podatke za are.</li>
                </ol>
              </div>
              <div class="cp-qe-example">
                <b>Primer kode</b>
                <span class="cp-qe-chip" aria-hidden="true">sh-8f3a2c14</span>
                <span class="muted">Ponudba <code>sh-…</code> ali povpraševanje <code>POV-…</code>. Koda je v e-pošti in SMS-u.</span>
                <button type="button" class="btn small" id="cp-fill-example" aria-describedby="cp-qe-example-note">Vpiši primer</button>
              </div>
              <p class="muted" id="cp-qe-example-note" style="margin:10px 0 0">Primer služi samo prikazu oblike kode — ne odpre ponudbe. Če kode ne najdete, pokličite <a href="tel:+38664123020">064 123 020</a> (terase) ali <a href="tel:+38664123030">064 123 030</a> (ograje in fasade).</p>
            </div>` : ''}

            ${tr ? `
              <div class="cp-tracker-card" id="cp-tracked-box" aria-live="polite">
                <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                  <div>
                    <b>Povpraševanje <code>${esc(tr.id)}</code></b> · <span>${esc(tr.categoryLabel)} (${esc(tr.shape || 'I')}-oblika · odtenek <b>${esc(tr.wpcColor)}</b>)</span>
                  </div>
                  <span class="wc-status-pill ${step3 || step4 ? 'ok' : 'warn'}">${esc(tr.status || 'novo')}</span>
                </div>
                <ol class="cp-track-steps" aria-label="Potek obdelave povpraševanja">
                  <li class="done"><b>1. Prejeto</b><span>Izris je v nabiralniku Kranj</span></li>
                  <li class="${step2 ? 'done' : ''}"><b>2. Tehnična obdelava</b><span>Optimizacija palic${tr.hasSitePhoto ? ' + fotomontaža' : ''}</span></li>
                  <li class="${step3 ? 'done' : ''}"><b>3. Ponudba pripravljena</b><span>${step3 ? 'Poslana na vaš kontakt' : 'V pripravi (1–2 delovna dneva)'}</span></li>
                  <li class="${step4 ? 'done' : ''}"><b>4. Izvedba / montaža</b><span>${stLower === 'zaključeno' ? 'Primopredaja zaključena ✓' : step4 ? 'Dodeljeno monterju Roksal' : 'Po potrditvi ponudbe'}</span></li>
                </ol>
                ${tr.wantSample ? `
                  <div class="cp-track-sample">
                    <b>Vzorec barve WoodCore®:</b>
                    ${tr.sampleSentAt ? '<span class="ok-txt"><b>✓ Odposlan po pošti</b></span>' : '<span>V pripravi za odpremo iz salona Kranj</span>'}
                  </div>
            ` : ''}
              </div>
            ` : ''}

            <div class="cp-contact-strip" style="margin-top:22px">
              <span>Terase: <a href="tel:+38664123020">064 123 020</a></span>
              <span>Ograje (Irena): <a href="tel:+38664123030">064 123 030</a></span>
              <span>Fasade: <a href="tel:+38664120969">064 120 969</a></span>
              <span><a href="mailto:info@roksal.com">info@roksal.com</a></span>
            </div>
          </div>`;
        })() : ''}
        ${_cpState.tab === 'my' ? `
          <div class="cp-quote-box" id="cp-my-box">
            <h1 style="margin:0 0 8px;font-size:22px">Moji projekti, povpraševanja in ponudbe <button type="button" class="help-q" data-help-id="portals-overview" aria-label="Pomoč: moji projekti" title="Pomoč">?</button></h1>
            ${(() => { const saved = getSavedCustomerDesigns(); return `<section class="cp-saved-designs" aria-labelledby="cp-saved-designs-title"><h2 id="cp-saved-designs-title" style="font-size:17px">Moje shranjene zasnove (${saved.length})</h2>${saved.length ? saved.map((item) => `<div class="office-inq-row" style="margin:8px 0"><div><b>${esc(item.name || 'WPC zasnova')}</b><div class="muted">Shranjeno v tem brskalniku · brez osebnih podatkov</div></div><div class="row" style="gap:6px"><a class="btn small" href="${esc(item.url)}">Odpri</a><button type="button" class="btn small" data-share-saved-design="${esc(item.id)}">Deli</button><button type="button" class="btn small danger" data-delete-saved-design="${esc(item.id)}">Izbriši</button></div></div>`).join('') : '<p class="muted">Zasnovo lahko shranite tukaj in jo odprete tudi po zaprtju zavihka. Shrani se samo konfiguracija, ne osebni podatki.</p>'}</section>`; })()}
            ${!gIdent?.email ? `
              ${_googleConfigured ? `
                ${(() => { const localItems = readLsList(INQ_LS_KEY).slice(0, 10); return localItems.length ? `<h3 style="margin:12px 0 6px;font-size:15px">Povpraševanja shranjena na tej napravi</h3>${localItems.map((inq) => `<div class="office-inq-row" style="margin:8px 0"><div><b><code>${esc(inq.id)}</code> · ${esc(inq.categoryLabel || inq.category)}</b><span class="wc-status-pill ${inq.status === 'novo' ? 'warn' : 'ok'}">${esc(inq.status || 'novo')}</span></div><button type="button" class="btn small" data-open-my-quote="${esc(inq.id)}">Preveri status →</button></div>`).join('')}` : ''; })()}
                <p class="muted">Za pregled vseh svojih oddanih povpraševanj, aktivnih ponudb in podpisanih naročil se prijavite z istim Google računom, s katerim ste oddali povpraševanje ali podpisali ponudbo. Brez prijave so prikazana le povpraševanja, shranjena v tem brskalniku.</p>
                <div style="margin-top:14px">
                  <button type="button" class="btn google-sso-btn" id="cp-my-google-btn">${GOOGLE_G_SVG} <span>Prijava z Googlom za ogled mojih projektov</span></button>
                </div>
              ` : (() => {
                const locList = readLsList(INQ_LS_KEY);
                return `
                  <p class="muted">Tukaj so shranjena vaša nedavna povpraševanja na tej napravi. Če imate kodo ponudbe (<code>sh-...</code>) ali povpraševanja (<code>POV-...</code>) iz e-pošte ali SMS-a, jo lahko odprete v zavihku <b>Moja ponudba</b>.</p>
                  ${locList.length ? locList.slice(0, 10).map((inq) => `
                    <div class="office-inq-row" style="margin:10px 0">
                      <div>
                        <b><code>${esc(inq.id)}</code> · ${esc(inq.categoryLabel || inq.category)}</b> · <span class="wc-status-pill ${inq.status === 'novo' ? 'warn' : 'ok'}">${esc(inq.status || 'novo')}</span>
                        ${inq.locallyTracked ? '' : `<div class="muted">${Math.round(inq.lengthMm || 0)} × ${Math.round(inq.widthOrHeightMm || 0)} mm · barva: <b>${esc(inq.wpcColor || '')}</b></div>`}
                      </div>
                      <button type="button" class="btn small" data-open-my-quote="${esc(inq.id)}">Preveri status →</button>
                    </div>
                  `).join('') : `
                    <div style="margin-top:14px">
                      <button type="button" class="btn primary" id="cp-my-start-btn">Začni brezplačen 4-koračni izris →</button>
                    </div>
                  `}
                `;
              })()}
            ` : `
              <p class="muted">Prikazani so projekti, povezani z vašim preverjenim računom <b>${esc(gIdent.email)}</b>.</p>
              <h3 style="margin:14px 0 6px;font-size:15px">Moje osebne ponudbe (${_myItemsCache.quotes.length})</h3>
              ${_myItemsCache.quotes.length ? _myItemsCache.quotes.map((q) => `
                <div class="office-inq-row" style="margin-bottom:8px">
                  <div>
                    <b>${esc(q.projectName)}</b> · <code>${esc(q.shareId)}</code> · <span class="wc-status-pill ${q.status === 'paid' || q.status === 'signed' ? 'ok' : 'warn'}">${esc(q.status)}</span>
                  </div>
                  <button type="button" class="btn small" data-open-my-quote="${esc(q.shareId)}">Odpri ponudbo →</button>
                </div>
              `).join('') : '<div class="muted" style="font-size:13px">Ni še povezanih ponudb za ta e-naslov.</div>'}

              <h3 style="margin:18px 0 6px;font-size:15px">Oddana povpraševanja (${_myItemsCache.inquiries.length})</h3>
              ${_myItemsCache.inquiries.length ? _myItemsCache.inquiries.map((inq) => {
                const inqCat = findCategoryByIdOrSlug(inq.category) || CP_CATEGORIES[0];
                const inqUrl = `/izris/${esc(inqCat.slug)}?${new URLSearchParams({barva:inq.wpcColor||'amazon-wood', l:String(Math.round(+inq.lengthMm||0)||''), w:String(Math.round(+inq.widthOrHeightMm||0)||'')}).toString()}`;
                return `
                <div class="office-inq-row" style="margin-bottom:8px">
                  <div>
                    <b><code>${esc(inq.id)}</code> · ${esc(inq.categoryLabel || inq.category)}</b> · <span class="wc-status-pill ${inq.status === 'novo' ? 'warn' : 'ok'}">${esc(inq.status || 'novo')}</span>
                    ${inq.wantSample ? `<span class="wc-status-pill ${inq.sampleSentAt ? 'ok' : 'warn'}">${inq.sampleSentAt ? '✓ Vzorec poslan' : 'Vzorec naročen'}</span>` : ''}
                    <div class="muted">${Math.round(inq.lengthMm)} × ${Math.round(inq.widthOrHeightMm)} mm · barva: <b>${esc(inq.wpcColor)}</b></div>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap">
                    <a href="${inqUrl}" class="btn small" data-cp-open-inq-config="${esc(inqCat.slug)}" data-inq-l="${esc(String(Math.round(+inq.lengthMm||0)||''))}" data-inq-w="${esc(String(Math.round(+inq.widthOrHeightMm||0)||''))}" data-inq-color="${esc(inq.wpcColor||'amazon-wood')}" data-inq-shape="${esc(inq.shape||'I')}" data-inq-cat="${esc(inqCat.id)}">Uredi v konfiguratorju</a>
                    ${inq.linkedShareId ? `<button type="button" class="btn small" data-open-my-quote="${esc(inq.linkedShareId)}">Odpri ponudbo →</button>` : ''}
                  </div>
                </div>`;
              }).join('') : '<div class="muted" style="font-size:13px">Še nimate oddanih povpraševanj.</div>'}
            `}
          </div>
        ` : ''}
      </div>
        </div>
    </div>
    ${renderPrivacyModalHTML()}
    ${_cpState.tab === 'home' ? `<div class="cp-mobile-sticky" aria-label="Hitri mobilni ukrepi"><a href="/izris" class="cp-sticky-cta" id="cp-sticky-start">Konfigurator: izračunaj ceno →</a><a href="tel:+38664123020" class="cp-sticky-call" aria-label="Terase: pokliči 064 123 020; ograje: 064 123 030; fasade: 064 120 969">📞 064 123 020</a></div>` : ''}
    </div>
  `;
  cpBindMeasureInputs(host);
  cpUpdateExtremeWarn();
  el('cp-brand-home')?.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    _cpState.tab = 'home';
    pushCustomerUrl('/');
    renderCustomerPortal();
  });
  host.querySelectorAll('[data-cp-tab]').forEach((b) => b.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    _cpState.tab = b.dataset.cpTab;
    const href = b.getAttribute('href') || '/';
    pushCustomerUrl(href);
    if (_cpState.tab === 'my' && gIdent?.email) {
      fetchMyCustomerItems().then(() => renderCustomerPortal());
    }
    renderCustomerPortal();
  }));
  el('cp-hero-start')?.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    _cpState.tab = 'config';
    pushCustomerUrl('/izris/' + cat.slug);
    renderCustomerPortal();
  });
  el('cp-hero-resume')?.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    const d = cpLoadDraft();
    if (d) { cpApplyDraft(d); _cpState._resumeDismissed = true; _cpState.tab = 'config'; }
    else { _cpState.tab = 'config'; }
    pushCustomerUrl('/izris/' + ((findCategoryByIdOrSlug(_cpState.category)||CP_CATEGORIES[0]).slug));
    renderCustomerPortal();
  });
  el('cp-hero-samples')?.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    const sec = el('cp-colors-sec');
    if (sec && sec.scrollIntoView) {
      sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      saveCustomerDraft();
      _cpState.wantSample = true;
      _cpState.tab = 'config';
      pushCustomerUrl('/izris/' + cat.slug);
      renderCustomerPortal();
    }
  });
  host.querySelectorAll('[data-promo-cat]').forEach((b) => b.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    const next = findCategoryByIdOrSlug(b.dataset.promoCat);
    if (next) {
      cpSwitchCategory(next);
      pushCustomerUrl('/izris/' + next.slug);
    }
    _cpState.tab = 'config';
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-promo-sample-col]').forEach((b) => b.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    const sampleCat = findCategoryByIdOrSlug(b.dataset.promoSampleCat) || CP_CATEGORIES[0];
    cpSwitchCategory(sampleCat, { keepColor: b.dataset.promoSampleCol || 'amazon-wood', wantSample: true });
    pushCustomerUrl("/izris/" + sampleCat.slug + "?barva=" + encodeURIComponent(_cpState.wpcColor) + "&vzorec=1");
    renderCustomerPortal();
  }));
  host.querySelectorAll('#cp-footer-portal').forEach((lnk) => lnk.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    pushCustomerUrl('/osebje');
    openPortalAuthModal('pisarna');
  }));
  host.querySelectorAll('[data-open-privacy], #cp-open-privacy').forEach((lnk) => lnk.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    _cpState.privacyModalOpen = true;
    renderCustomerPortal();
  }));
  el('cp-close-privacy')?.addEventListener('click', () => {
    _cpState.privacyModalOpen = false;
    renderCustomerPortal();
  });
  el('cp-accept-privacy')?.addEventListener('click', () => {
    _cpState.consentPrivacy = true;
    _cpState.privacyModalOpen = false;
    saveCustomerDraft();
    renderCustomerPortal();
  });
  el('cp-privacy-modal')?.addEventListener('click', (ev) => {
    if (ev.target === el('cp-privacy-modal')) {
      _cpState.privacyModalOpen = false;
      renderCustomerPortal();
    }
  });
  el('cp-sticky-start')?.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    _cpState.tab = 'config';
    pushCustomerUrl('/izris/' + cat.slug);
    renderCustomerPortal();
  });
  el('cp-my-start-btn')?.addEventListener('click', () => {
    saveCustomerDraft();
    _cpState.tab = 'config';
    pushCustomerUrl('/izris/' + cat.slug);
    renderCustomerPortal();
  });
  el('cp-logout-btn')?.addEventListener('click', () => logoutPortalSession());
  el('cp-help-btn')?.addEventListener('click', () => {
    if (typeof window !== 'undefined' && window.__ROKSAL_OPEN_HELP_CENTER__) window.__ROKSAL_OPEN_HELP_CENTER__();
    else window.__ROKSAL_OPEN_HELP__?.('start-first-project');
  });
  if (_cpState.tab === 'home' || _cpState.tab === 'config' || _cpState.tab === 'stairs' || CP_CATEGORIES.some((c) => c.id === _cpState.tab)) {
    mountCustomerChat(() => ({
      category: _cpState.category,
      lengthMm: _cpState.lengthMm,
      widthOrHeightMm: _cpState.widthOrHeightMm,
      wpcColor: _cpState.wpcColor,
      profileId: _cpState.profileId,
    }));
  } else {
    document.getElementById('cp-ai-fab')?.remove();
    document.getElementById('cp-ai-panel')?.remove();
  }
  el('cp-open-staff')?.addEventListener('click', async () => {
    const s = getPortalSession();
    const staff = (s && (s.portal === 'pisarna' || s.portal === 'monter' || s.role === 'pisarna' || s.role === 'monter')) ? s : _serverStaffSession;
    if (staff?.portal === 'monter' || staff?.role === 'monter') {
      _serverStaffSession = null;
      await enterInstallerPortal({ name: staff.name || 'Monter', email: staff.email || '', sub: staff.sub || '', provider: staff.provider || 'pin' });
      return;
    }
    _serverStaffSession = null;
    await enterOfficePortal({ name: staff?.name || 'Pisarna Kranj', email: staff?.email || '', sub: staff?.sub || '', provider: staff?.provider || 'password' });
  });
  el('cp-google-fill')?.addEventListener('click', () => startGoogleOAuth('stranka', '/izris/' + cat.slug));
  el('cp-my-google-btn')?.addEventListener('click', () => {
    _cpState.tab = 'my';
    saveCustomerDraft();
    startGoogleOAuth('stranka', '/projekti');
  });
  host.querySelectorAll('[data-open-my-quote]').forEach((b) => b.addEventListener('click', () => {
    openQuoteByCodeOrToken(b.dataset.openMyQuote);
  }));
  host.querySelectorAll('[data-cp-open-inq-config]').forEach((a) => a.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    const cat = findCategoryByIdOrSlug(a.dataset.inqCat || a.dataset.cpOpenInqConfig);
    if (cat) { _cpState.category = cat.id; _cpState.profileId = cat.profiles[0]; }
    const l = +a.dataset.inqL; const w = +a.dataset.inqW;
    if (l >= 300) _cpState.lengthMm = Math.round(l);
    if (w >= 300) _cpState.widthOrHeightMm = Math.round(w);
    if (a.dataset.inqColor) _cpState.wpcColor = a.dataset.inqColor;
    if (a.dataset.inqShape) _cpState.shape = a.dataset.inqShape;
    _cpState.tab = 'config';
    _cpState.wizardStep = 3;
    pushCustomerUrl('/izris/' + ((cat||CP_CATEGORIES[0]).slug));
    renderCustomerPortal();
  }));
  el('cp-open-quote-btn')?.addEventListener('click', () => openQuoteByCodeOrToken(el('cp-quote-input')?.value || ''));
  // Prazno stanje: "Vpiši primer" samo pokaže OBLIKO kode. Ne sme klicati
  // openQuoteByCodeOrToken, ker bi sicer poslal zahtevo za neobstoječo kodo
  // in uporabniku prikazal napako, čeprav je hotel le primer.
  el('cp-fill-example')?.addEventListener('click', () => {
    const inp = el('cp-quote-input');
    if (!inp) return;
    inp.value = 'sh-8f3a2c14';
    inp.focus();
    if (typeof inp.setSelectionRange === 'function') { try { inp.setSelectionRange(0, inp.value.length); } catch (e) { /* tiho */ } }
    const err = el('cp-quote-err');
    if (err) { err.hidden = true; err.textContent = ''; }
  });

  host.querySelectorAll('[data-cp-cat]').forEach((b) => b.addEventListener('click', (ev) => {
    if (b.tagName === 'A' && !isPlainLeftClick(ev)) return;
    ev.preventDefault();
    saveCustomerDraft();
    const next = findCategoryByIdOrSlug(b.dataset.cpCat);
    if (!next) return;
    if (next.id !== _cpState.category) cpSwitchCategory(next);
    else { _cpState.wizardStep = 1; _cpState.submitStep = 1; }
    pushCustomerUrl('/izris/' + next.slug);
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-preset]').forEach((b) => b.addEventListener('click', () => {
    cpUndoPush();
    saveCustomerDraft();
    const [pL, pW] = String(b.dataset.cpPreset || '').split('x').map(Number);
    if (pL >= 300 && pW >= 300) {
      _cpState.lengthMm = pL;
      _cpState.widthOrHeightMm = pW;
      _cpState._merePredlagane = false;
      _cpState.submitErrorMsg = '';
      _cpState.submitFailed = false;
      saveCustomerDraft();
      renderCustomerPortal();
    }
  }));
  host.querySelectorAll('[data-cp-shape]').forEach((b) => b.addEventListener('click', () => {
    cpUndoPush();
    _cpState.shape = b.dataset.cpShape || 'I';
    // Oblika se je spremenila — predpomnjen generator (in število kosov) nista več veljavna.
    _cpDeckGenZadnji = { kljuc: '', gen: null };
    // Klik na L/U mora TAKOJ izrisati obliko: ce je Stranica B (ali C pri U)
    // prazna, jo predlagaj zdaj - drugace predogled ostane pravokotnik,
    // dokler stranka sama ne ugane vrednosti.
    cpPredlagajMere();
    const maxSeg = _cpState.shape === 'U' ? 2 : (_cpState.shape === 'L' ? 1 : 0);
    if ((+_cpState.gateSegment || 0) > maxSeg) { _cpState.gateSegment = 0; _cpState.gateBayIndex = -1; _cpState.hasGate = false; }
    if (maxSeg < 2) { _cpState.segBayWidthsC = null; _cpState.segBayCountC = 0; _cpState.segHeightCMm = 0; _cpState.terrainDeltaCMm = 0; }
    if (maxSeg < 1) { _cpState.segBayWidthsB = null; _cpState.segBayCountB = 0; _cpState.segHeightBMm = 0; _cpState.terrainDeltaBMm = 0; }
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  // Nadomestni SVG, če fotografija profila ne naloži. Prej je to delal inline
  // onerror, ki ga CSP (script-src 'self') blokira — zato je ob napaki ostala prazna sličica.
  host.querySelectorAll('[data-cp-prof-photo]').forEach((img) => {
    const showFallback = () => {
      const thumb = img.closest('.cp-prof-thumb');
      if (!thumb) return;
      img.style.display = 'none';
      const fb = thumb.querySelector('.cp-prof-svg-fallback');
      if (fb) fb.style.display = 'flex';
      thumb.classList.remove('has-photo');
      thumb.classList.add('has-svg');
    };
    if (img.complete && img.naturalWidth === 0) showFallback();
    else img.addEventListener('error', showFallback, { once: true });
  });
  host.querySelectorAll('[data-cp-prof]').forEach((b) => b.addEventListener('click', () => {
    cpUndoPush();
    _cpState.profileId = b.dataset.cpProf;
    if (!woodcoreColorAvailable(_cpState.profileId, _cpState.wpcColor)) {
      const avail = woodcoreColorsForProfile(_cpState.profileId);
      if (avail.length) _cpState.wpcColor = avail[0].id;
    }
    normalizeCpSurface(); // površina izbrane družine profila (gladko samo pri RUSTIC)
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-col]').forEach((b) => b.addEventListener('click', () => {
    cpUndoPush();
    _cpState.wpcColor = b.dataset.cpCol;
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-surface]').forEach((b) => b.addEventListener('click', () => {
    cpUndoPush();
    _cpState.surface = b.dataset.cpSurface;
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-delivery]').forEach((b) => b.addEventListener('change', () => {
    _cpState.delivery = b.value;
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  const parseDimInput = (val) => {
    const t = String(val ?? '').trim();
    if (!t) return '';
    const n = Number(t);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : '';
  };
  // Prekreslitev portala zamenja celoten DOM in s tem izgubi fokus. Ker vsak
  // 'change' sproži renderCustomerPortal(), se pri Tabu izgubi mesto v obrazcu in
  // nadaljnji vnos pade v prazno. Zato pred prekreslitvijo zapomnimo, kam je
  // uporabnik namenjen (Tab naprej/nazaj ali klik na drugo polje), in po njej
  // vrnemo fokus tja. Tako obrazec deluje s tipkovnico in z miško.
  let _cpFocusIntent = null;
  const cpFocusableFields = () => Array.from(
    host.querySelectorAll('.cp-form-card input, .cp-form-card select, .cp-form-card textarea, .cp-form-card button'),
  ).filter((n) => !n.disabled && !n.closest('[hidden]') && n.offsetParent !== null);
  host.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const list = cpFocusableFields();
    const idx = list.indexOf(document.activeElement);
    if (idx < 0) return;
    const next = list[e.shiftKey ? idx - 1 : idx + 1];
    if (next && next.id) _cpFocusIntent = next.id;
  }, true);
  host.addEventListener('pointerdown', (e) => {
    const t = e.target.closest && e.target.closest('input, select, textarea, button');
    if (t && t.id) _cpFocusIntent = t.id;
  }, true);
  const rerenderKeepFocus = (fieldId) => {
    const intent = _cpFocusIntent;
    _cpFocusIntent = null;
    renderCustomerPortal();
    const target = intent || fieldId;
    if (!target) return;
    const next = el(target);
    if (!next) return;
    // Prekreslitev ustvari NOVO polje, zato morebitno sporočilo o neveljavni
    // meri (ki ga je postavil cpBindMeasureInputs) izgine skupaj s starim DOM.
    // Tu ga po prekreslitvi obnovimo, da stranka vidi razlago, kaj popraviti.
    if (next.classList?.contains('cp-measure')) cpValidateMeasure(next, true);
    next.focus({ preventScroll: true });
  };
  el('cp-len')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.lengthMm = parseDimInput(e.target.value); _cpState._merePredlagane = false; _cpDeckGenZadnji = { kljuc: '', gen: null }; saveCustomerDraft(); rerenderKeepFocus('cp-len'); });
  el('cp-side-b')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.sideBMm = parseDimInput(e.target.value); _cpState._merePredlagane = false; _cpDeckGenZadnji = { kljuc: '', gen: null }; saveCustomerDraft(); rerenderKeepFocus('cp-side-b'); });
  el('cp-side-c')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.sideCMm = parseDimInput(e.target.value); _cpState._merePredlagane = false; _cpDeckGenZadnji = { kljuc: '', gen: null }; saveCustomerDraft(); rerenderKeepFocus('cp-side-c'); });
  el('cp-dim2')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.widthOrHeightMm = parseDimInput(e.target.value); _cpState._merePredlagane = false; _cpDeckGenZadnji = { kljuc: '', gen: null }; saveCustomerDraft(); rerenderKeepFocus('cp-dim2'); });
  el('cp-second-len')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.secondLengthMm = parseDimInput(e.target.value); saveCustomerDraft(); rerenderKeepFocus('cp-second-len'); });
  el('cp-second-side-b')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.secondSideBMm = parseDimInput(e.target.value); saveCustomerDraft(); rerenderKeepFocus('cp-second-side-b'); });
  el('cp-second-side-c')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.secondSideCMm = parseDimInput(e.target.value); saveCustomerDraft(); rerenderKeepFocus('cp-second-side-c'); });
  el('cp-second-dim2')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.secondWidthOrHeightMm = parseDimInput(e.target.value); saveCustomerDraft(); rerenderKeepFocus('cp-second-dim2'); });
  el('cp-second-gate-width')?.addEventListener('change', (e) => { cpUndoPush(); saveCustomerDraft(); _cpState.secondGateWidthMm = Math.max(600, Math.min(4000, +e.target.value || 1000)); rerenderKeepFocus('cp-second-gate-width'); });
  el('cp-has-gate')?.addEventListener('change', (e) => { cpUndoPush(); saveCustomerDraft(); _cpState.hasGate = !!e.target.checked; rerenderKeepFocus('cp-has-gate'); });
  el('cp-editor-gate-on')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.hasGate = !!e.target.checked; saveCustomerDraft(); rerenderKeepFocus('cp-editor-gate-on'); });
  el('cp-gate-width')?.addEventListener('change', (e) => { cpUndoPush(); saveCustomerDraft(); _cpState.gateWidthMm = Math.max(600, Math.min(4000, +e.target.value || 1000)); rerenderKeepFocus('cp-gate-width'); });
  el('cp-editor-gate-width')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.gateWidthMm = Math.max(600, Math.min(4000, +e.target.value || 1000)); saveCustomerDraft(); rerenderKeepFocus('cp-editor-gate-width'); });
  el('cp-gate-type')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.gateType = e.target.value === 'drive' ? 'drive' : 'walk'; saveCustomerDraft(); rerenderKeepFocus('cp-gate-type'); });
  el('cp-gate-hinge')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.gateHinge = e.target.value === 'right' ? 'right' : 'left'; saveCustomerDraft(); rerenderKeepFocus('cp-gate-hinge'); });
  el('cp-editor-gate-type')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.gateType = e.target.value === 'drive' ? 'drive' : 'walk'; saveCustomerDraft(); rerenderKeepFocus('cp-editor-gate-type'); });
  el('cp-editor-gate-hinge')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.gateHinge = e.target.value === 'right' ? 'right' : 'left'; saveCustomerDraft(); rerenderKeepFocus('cp-editor-gate-hinge'); });
  el('cp-profile')?.addEventListener('change', (e) => { saveCustomerDraft(); _cpState.profileId = e.target.value; rerenderKeepFocus('cp-profile'); });
  el('cp-existing-posts')?.addEventListener('change', (e) => { cpUndoPush(); saveCustomerDraft(); _cpState.existingPosts = !!e.target.checked; rerenderKeepFocus('cp-existing-posts'); });
  el('cp-want-montage')?.addEventListener('change', (e) => { _cpState.wantMontage = !!e.target.checked; saveCustomerDraft(); });
  el('cp-want-sample')?.addEventListener('change', (e) => { saveCustomerDraft(); _cpState.wantSample = !!e.target.checked; rerenderKeepFocus('cp-want-sample'); });
  el('cp-consent-privacy')?.addEventListener('change', (e) => { _cpState.consentPrivacy = !!e.target.checked; saveCustomerDraft(); });
  el('cp-sample-addr')?.addEventListener('change', () => saveCustomerDraft());
  el('cp-site-photo')?.addEventListener('change', async (ev) => {
    saveCustomerDraft();
    const f = ev.target?.files?.[0];
    if (!f) return;
    const compressed = await compressSitePhotoFile(f);
    if (compressed) {
      _cpState.sitePhotoDataUrl = compressed;
      _cpState.sitePhotoName = f.name || 'fotografija.jpg';
      renderCustomerPortal();
    }
  });
  el('cp-clear-photo')?.addEventListener('click', () => {
    saveCustomerDraft();
    _cpState.sitePhotoDataUrl = '';
    _cpState.sitePhotoName = '';
    renderCustomerPortal();
  });
  el('cp-save-design')?.addEventListener('click', () => saveCurrentCustomerDesign());
  el('cp-copy-design-link')?.addEventListener('click', () => copyCustomerConfigLink());
  host.querySelectorAll('[data-share-saved-design]').forEach((button) => button.addEventListener('click', () => copySavedCustomerDesignLink(button.dataset.shareSavedDesign)));
  host.querySelectorAll('[data-delete-saved-design]').forEach((button) => button.addEventListener('click', () => {
    removeSavedCustomerDesign(button.dataset.deleteSavedDesign);
    renderCustomerPortal();
  }));
  el('cp-print-spec')?.addEventListener('click', () => { saveCustomerDraft(); printCustomerSpecSheet(); });
  el('cp-print-spec-done')?.addEventListener('click', () => { saveCustomerDraft(); printCustomerSpecSheet(); });
  // Povpraševanje je oddano – stranka lahko v enakem procesu doda še eno konstrukcijo
  // (teraso + ograjo/fasado) brez ponovnega vnašanja kontaktnih podatkov (UX poročilo: točka 2).
  el('cp-add-another')?.addEventListener('click', () => {
    const keep = {
      draftName: _cpState.draftName, draftPhone: _cpState.draftPhone, draftEmail: _cpState.draftEmail,
      draftLoc: _cpState.draftLoc, draftSampleAddr: _cpState.draftSampleAddr, draftNote: _cpState.draftNote,
      delivery: _cpState.delivery, consentPrivacy: _cpState.consentPrivacy, wantSample: _cpState.wantSample,
    };
    cpResetConfig();
    Object.assign(_cpState, keep);
    _cpState.wizardStep = 1;
    _cpState.submitStep = 1;
    _cpState.submittedInquiry = null;
    _cpState.submitErrorMsg = '';
    _cpState.submitFailed = false;
    cpSaveDraft();
    renderCustomerPortal();
    toast('Dodajte še eno konstrukcijo – kontaktni podatki so shranjeni.');
  });
  // Preklop med karticama konstrukcij na koraku 3
  host.querySelectorAll('[data-cp-construction]').forEach((head) => head.addEventListener('click', () => {
    saveCustomerDraft();
    _cpState.activeConstruction = head.dataset.cpConstruction === 'second' ? 'second' : 'primary';
    renderCustomerPortal();
    // Po preklopu peljemo fokus na prvo merilno polje odprte konstrukcije,
    // da stranka takoj nadaljuje z vnosom (in ne išče polja).
    const target = _cpState.activeConstruction === 'second' ? 'cp-second-len' : 'cp-len';
    setTimeout(() => el(target)?.focus?.({ preventScroll: true }), 60);
  }));
  // Združeni konfigurator: druga konstrukcija v isti ponudbi
  el('cp-second-enabled')?.addEventListener('change', (ev) => {
    cpUndoPush();
    _cpState.secondEnabled = !!ev.target.checked;
    // Ob vklopu se druga konstrukcija odpre kot "čist list", prva se skrči —
    // a samo če so mere prve že vnesene. Sicer bi stranka pristala pred
    // prazno drugo konstrukcijo, prva pa bi se skrila brez mer. Takrat
    // pustimo prvo odprto, da dokonča, kar je začela.
    if (!_cpState.secondEnabled) _cpState.activeConstruction = 'primary';
    else _cpState.activeConstruction = cpDimsComplete(_cpState) ? 'second' : 'primary';
    if (_cpState.secondEnabled && !_cpState.secondCategory) _cpState.secondCategory = 'fence-horiz';
    if (_cpState.secondEnabled) {
      const cat2 = findCategoryByIdOrSlug(_cpState.secondCategory) || CP_CATEGORIES[1];
      _cpState.secondCategory = cat2.id;
      if (!cat2.profiles.includes(_cpState.secondProfileId)) _cpState.secondProfileId = cat2.profiles[0];
      if (!_cpState.secondLengthMm) _cpState.secondLengthMm = cat2.defL;
      if (!_cpState.secondWidthOrHeightMm) _cpState.secondWidthOrHeightMm = cat2.defW;
    }
    saveCustomerDraft();
    renderCustomerPortal();
  });
  host.querySelectorAll('[data-cp-second-cat]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.preventDefault();
    cpUndoPush();
    const next = findCategoryByIdOrSlug(b.dataset.cpSecondCat);
    if (!next) return;
    _cpState.secondCategory = next.id;
    _cpState.secondProfileId = next.profiles[0];
    _cpState.secondLengthMm = '';
    _cpState.secondWidthOrHeightMm = '';
    _cpState.secondSideBMm = '';
    _cpState.secondSideCMm = '';
    _cpState.secondHasGate = false;
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-second-shape]').forEach((b) => b.addEventListener('click', () => {
    cpUndoPush();
    _cpState.secondShape = b.dataset.cpSecondShape || 'I';
    saveCustomerDraft();
    renderCustomerPortal();
  }));
  el('cp-second-profile')?.addEventListener('change', (ev) => {
    cpUndoPush();
    _cpState.secondProfileId = ev.target.value;
    saveCustomerDraft();
    renderCustomerPortal();
  });
  el('cp-second-color')?.addEventListener('change', (ev) => {
    cpUndoPush();
    _cpState.secondWpcColor = ev.target.value;
    saveCustomerDraft();
    renderCustomerPortal();
  });
  el('cp-second-has-gate')?.addEventListener('change', (ev) => {
    cpUndoPush();
    _cpState.secondHasGate = !!ev.target.checked;
    saveCustomerDraft();
    renderCustomerPortal();
  });
  el('cp-track-submitted')?.addEventListener('click', (ev) => {
    if (!isPlainLeftClick(ev)) return;
    ev.preventDefault();
    const id = _cpState.submittedInquiry?.id;
    if (id) openQuoteByCodeOrToken(id);
  });
  el('cp-quote-input')?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') openQuoteByCodeOrToken(el('cp-quote-input')?.value || '');
  });

  // Clear per-field errors on input (K2). Merilna polja (cp-len, cp-dim2, cp-side-b/c)
  // so izvzeta: tam takojšnjo validacijo upravlja cpBindMeasureInputs (samo počisti, če je veljavno).
  ['cp-name', 'cp-phone', 'cp-email'].forEach((fid) => {
    el(fid)?.addEventListener('input', () => {
      const errEl = el('cp-err-' + fid.replace('cp-', ''));
      if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
      const inp = el(fid);
      if (inp) inp.removeAttribute('aria-invalid');
    });
  });

  // A1-C3: wizard / preview / BOM / undo / resume
  host.querySelectorAll('[data-cp-step]').forEach((b) => b.addEventListener('click', () => {
    saveCustomerDraft();
    const target = Math.min(4, Math.max(1, Number(b.dataset.cpStep || 1)));
    if (target === 4 && (!cpDimsComplete(_cpState) || (_cpState.wantSample && !String(_cpState.draftSampleAddr || '').trim()))) {
      _cpState.wizardStep = 3;
      _cpState.submitErrorMsg = 'Najprej vpišite vse mere' + (_cpState.wantSample ? ' in naslov za vzorec.' : '.');
      renderCustomerPortal();
      return;
    }
    _cpState.wizardStep = target;
    renderCustomerPortal();
  }));
  el('cp-step-next-mobile')?.addEventListener('click', () => el('cp-step-next')?.click());
  el('cp-submit-inq-mobile')?.addEventListener('click', () => el('cp-submit-inq')?.click());
  // Namizna spodnja vrstica (FAZA V5) preusmeri na iste gumbe kot mobilna -
  // ena pot, da se obe ne moreta razvesti.
  el('cp-deskbar-next')?.addEventListener('click', () => el('cp-step-next')?.click());
  el('cp-deskbar-submit')?.addEventListener('click', () => el('cp-submit-inq')?.click());

  // Point 5: canvas-first "Napredni urejevalnik"
  el('cp-editor-toggle')?.addEventListener('click', () => {
    saveCustomerDraft();
    _cpState.editorMode = !_cpState.editorMode;
    if (!_cpState.editorMode) _cpState._editorTool = '';
    renderCustomerPortal();
  });
  host.querySelectorAll('[data-cp-editor-seg]').forEach((btn) => btn.addEventListener('click', () => {
    const idx = Math.max(0, Number(btn.dataset.cpEditorSeg || 0));
    _cpState._editorSeg = idx;
    const scrollY = window.scrollY;
    saveCustomerDraft();
    renderCustomerPortal();
    window.scrollTo(0, scrollY);
    // po renderju odpri izbrani segment (če smo na koraku 3)
    setTimeout(() => {
      const segs = [...document.querySelectorAll('.cp-seg-advanced')];
      const target = segs[idx];
      if (target) { target.open = true; target.scrollIntoView?.({behavior:'smooth', block:'nearest'}); }
    }, 40);
  }));
  host.querySelectorAll('[data-cp-tool]').forEach((btn) => btn.addEventListener('click', () => {
    const tool = btn.dataset.cpTool;
    const segIdx = Math.min(2, Math.max(0, Number(_cpState._editorSeg || 0)));
    const dimId = segIdx === 2 ? 'cp-side-c' : (segIdx === 1 ? 'cp-side-b' : 'cp-len');
    const focusEl = (id) => { const n = el(id); if (n) { n.scrollIntoView?.({behavior:'smooth', block:'center'}); n.focus?.({preventScroll:true}); return true; } return false; };
    const scrollTo = (sel) => { const n = document.querySelector(sel); if (n) { n.scrollIntoView?.({behavior:'smooth', block:'center'}); const inp = n.matches('input,select,textarea,button') ? n : n.querySelector('input,select,textarea,button'); inp?.focus?.({preventScroll:true}); return true; } return false; };
    _cpState._editorTool = (tool === 'reset') ? '' : tool;
    if (tool === 'reset') { el('cp-reset-config')?.click(); return; }
    const targetStep = (tool === 'terrain' || tool === 'posts') ? 2 : 3;
    const stepChanged = (_cpState.wizardStep || 1) !== targetStep;
    if (stepChanged) _cpState.wizardStep = targetStep;
    if (tool === 'gate' && !_cpState.hasGate) _cpState.hasGate = true;
    const scrollY = window.scrollY;
    saveCustomerDraft();
    renderCustomerPortal();
    if (!stepChanged) window.scrollTo(0, scrollY);
    const afterRender = () => {
      if (tool === 'dims') { if (!focusEl('cp-editor-seg-len')) { if (!focusEl(dimId)) focusEl('cp-len'); } return; }
      if (tool === 'gate') { if (!focusEl('cp-editor-gate-width')) focusEl('cp-gate-width'); return; }
      if (tool === 'fields') {
        const segs = [...document.querySelectorAll('.cp-seg-advanced')];
        const target = segs[segIdx] || segs[0];
        if (target) { target.open = true; target.scrollIntoView?.({behavior:'smooth', block:'center'}); const inp = target.querySelector('input,select,button'); if (inp) inp.focus?.({preventScroll:true}); }
        return;
      }
      if (tool === 'terrain') { if (!scrollTo('[data-cp-terrain]')) scrollTo('#cp-terrain-delta'); return; }
      if (tool === 'posts') { if (!focusEl('cp-post-spacing')) scrollTo('[data-cp-mount]'); return; }
    };
    setTimeout(afterRender, 60);
  }));
  el('cp-step-next')?.addEventListener('click', () => {
    cpDebouncedSave();
    const setFieldErr = (fieldId, msg = '') => { const errEl = el('cp-err-' + fieldId.replace('cp-', '')); if (errEl) { errEl.textContent = msg; errEl.hidden = !msg; } const inp = el(fieldId); if (inp) { if (msg) inp.setAttribute('aria-invalid','true'); else inp.removeAttribute('aria-invalid'); } };
    const isFence = isFenceCategory(_cpState.category);
    const shape = isFence ? (_cpState.shape || 'I') : 'I';
    const readLen = () => Number((el('cp-len')?.value ?? _cpState.lengthMm) || 0);
    const readDim2 = () => Number((el('cp-dim2')?.value ?? _cpState.widthOrHeightMm) || 0);
    const readSideB = () => isFence && (shape === 'L' || shape === 'U') ? Number((el('cp-side-b')?.value ?? _cpState.sideBMm) || 0) : 0;
    const readSideC = () => isFence && shape === 'U' ? Number((el('cp-side-c')?.value ?? _cpState.sideCMm) || 0) : 0;
    const validateDims = () => {
      const errs = {};
      const lengthMm = readLen();
      const widthOrHeightMm = readDim2();
      const sideBMm = readSideB();
      const sideCMm = readSideC();
      if (!lengthMm || lengthMm < 300) errs['cp-len'] = 'Vpišite dolžino (najmanj 300 mm).';
      if (!widthOrHeightMm || widthOrHeightMm < 300) errs['cp-dim2'] = 'Vpišite širino/višino (najmanj 300 mm).';
      if (isFence && (shape === 'L' || shape === 'U') && (!sideBMm || sideBMm < 300)) errs['cp-side-b'] = 'Vpišite stranico B (najmanj 300 mm).';
      if (isFence && shape === 'U' && (!sideCMm || sideCMm < 300)) errs['cp-side-c'] = 'Vpišite stranico C (najmanj 300 mm).';
      return errs;
    };

    // A5: step 4 first click validates contact and shows confirmation
    if (_cpState.wizardStep === 4 && (_cpState.submitStep || 1) === 1) {
      const customerName = (el('cp-name')?.value || '').trim();
      const phone = (el('cp-phone')?.value || '').trim();
      const email = (el('cp-email')?.value || '').trim();
      ['cp-name','cp-phone','cp-email','cp-len','cp-dim2','cp-side-b','cp-side-c','cp-sample-addr'].forEach((id)=>setFieldErr(id,''));
      const errs = validateDims();
      if (!customerName) errs['cp-name'] = 'Vpišite ime in priimek.';
      if (!phone || phone.replace(/\D/g,'').length < 6) errs['cp-phone'] = 'Vpišite telefonsko številko (vsaj 6 števk).';
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs['cp-email'] = 'E-poštni naslov ni videti pravilen.';
      if (_cpState.wantSample && !((el('cp-sample-addr')?.value || _cpState.draftSampleAddr || '').trim())) errs['cp-sample-addr'] = 'Vpišite naslov za pošiljanje vzorca.';
      const badIds = Object.keys(errs);
      if (badIds.length) {
        _cpState.submitErrorMsg = 'Preverite označena polja.';
        _cpState.submitStep = 1;
        // skoči na korak, kjer je prvo polje
        const firstBad = badIds[0];
        if (['cp-len','cp-dim2','cp-side-b','cp-side-c','cp-gate-width'].includes(firstBad)) _cpState.wizardStep = 3;
        else _cpState.wizardStep = 4;
        renderCustomerPortal();
        // po renderju ponovno prikaži VSE napake (render jih počisti)
        for (const [id,msg] of Object.entries(errs)) {
          const errEl = el('cp-err-' + id.replace('cp-', ''));
          if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
          const inp = el(id);
          if (inp) inp.setAttribute('aria-invalid','true');
        }
        const focusId = badIds.find((id) => el(id));
        if (focusId) el(focusId)?.focus?.({preventScroll:false});
        return;
      }
      _cpState.submitErrorMsg = '';
      _cpState.draftName = customerName; _cpState.draftPhone = phone; _cpState.draftEmail = email;
      _cpState.draftLoc = (el('cp-loc')?.value || '').trim();
      _cpState.draftNote = (el('cp-note')?.value || '').trim();
      if (el('cp-sample-addr')) _cpState.draftSampleAddr = (el('cp-sample-addr')?.value || '').trim();
      _cpState.submitStep = 2;
      saveCustomerDraft();
      renderCustomerPortal();
      return;
    }
    // Step 3 -> 4: validate dimensions and sample address before advancing
    if (_cpState.wizardStep === 3) {
      const errs = validateDims();
      if (_cpState.wantSample && !((el('cp-sample-addr')?.value || _cpState.draftSampleAddr || '').trim())) errs['cp-sample-addr'] = 'Vpišite naslov za pošiljanje vzorca.';
      const badIds = Object.keys(errs);
      if (badIds.length) {
        ['cp-len','cp-dim2','cp-side-b','cp-side-c','cp-sample-addr'].forEach((id)=>setFieldErr(id,''));
        for (const [id,msg] of Object.entries(errs)) setFieldErr(id,msg);
        const firstBad = badIds[0];
        const inp = el(firstBad);
        if (inp) { inp.scrollIntoView?.({ behavior:'smooth', block:'center' }); inp.focus?.({preventScroll:true}); }
        return;
      }
      // persist valid dimensions
      _cpState.lengthMm = Math.round(readLen());
      _cpState.widthOrHeightMm = Math.round(readDim2());
      if (isFence && (shape === 'L' || shape === 'U')) _cpState.sideBMm = Math.round(readSideB());
      if (isFence && shape === 'U') _cpState.sideCMm = Math.round(readSideC());
      if (el('cp-sample-addr')) _cpState.draftSampleAddr = (el('cp-sample-addr').value || '').trim();
    }
    _cpState.wizardStep = Math.min(4, (_cpState.wizardStep || 1) + 1);
    renderCustomerPortal();
  });
  el('cp-step-prev')?.addEventListener('click', () => {
    if (_cpState.wizardStep === 4 && (_cpState.submitStep || 1) === 2) { _cpState.submitStep = 1; cpDebouncedSave(); renderCustomerPortal(); return; }
    _cpState.wizardStep = Math.max(1, (_cpState.wizardStep || 1) - 1);
    cpDebouncedSave();
    renderCustomerPortal();
  });
  el('cp-submit-back')?.addEventListener('click', () => { _cpState.submitStep = 1; saveCustomerDraft(); renderCustomerPortal(); });
  host.querySelectorAll('[id="cp-reset-config"]').forEach((b) => b.addEventListener('click', () => {
    if (confirm('Ponastavim konfiguracijo na začetne vrednosti? (kontaktni podatki ostanejo)')) {
      const keep = {draftName:_cpState.draftName,draftPhone:_cpState.draftPhone,draftEmail:_cpState.draftEmail,draftLoc:_cpState.draftLoc,draftSampleAddr:_cpState.draftSampleAddr,draftNote:_cpState.draftNote,category:_cpState.category,tab:_cpState.tab};
      cpResetConfig();
      Object.assign(_cpState, keep);
      _cpState.wizardStep = 1;
      _cpState.submitStep = 1;
      renderCustomerPortal();
      cpSaveDraft();
      try { const _sd = { ..._cpState, sitePhotoDataUrl: '', tab: '', _undo: [], _redo: [] }; delete _sd.previewMode; sessionStorage.setItem(CP_DRAFT_KEY, JSON.stringify(_sd)); } catch (e) { /* tiho */ }
    }
  }));
  el('cp-undo')?.addEventListener('click', () => { if (cpUndo()) { renderCustomerPortal(); saveCustomerDraft(); } });
  el('cp-redo')?.addEventListener('click', () => { if (cpRedo()) { renderCustomerPortal(); saveCustomerDraft(); } });
  el('cp-undo-toolbar')?.addEventListener('click', () => { if (cpUndo()) { renderCustomerPortal(); saveCustomerDraft(); } });
  el('cp-redo-toolbar')?.addEventListener('click', () => { if (cpRedo()) { renderCustomerPortal(); saveCustomerDraft(); } });
  el('cp-bom-toggle')?.addEventListener('click', () => { _cpState.showBom = !_cpState.showBom; renderCustomerPortal(); });
  el('cp-bom-toggle-preview')?.addEventListener('click', () => { _cpState.showBom = !_cpState.showBom; renderCustomerPortal(); });
  el('cp-resume-draft')?.addEventListener('click', () => { const d = cpLoadDraft(); if (d) { cpApplyDraft(d); _cpState._resumeDismissed = true; _cpState.tab = 'config'; saveCustomerDraft(); renderCustomerPortal(); toast('Osnutek naložen.'); } });
  el('cp-dismiss-resume')?.addEventListener('click', () => { _cpState._resumeDismissed = true; renderCustomerPortal(); });
  host.querySelectorAll('[data-cp-viewmode]').forEach((b) => b.addEventListener('click', () => { cpFlushMeasureFieldsToState(); _cpState.previewMode = b.dataset.cpViewmode || '2d'; renderCustomerPortal(); }));
  el('cp-3d-to-2d')?.addEventListener('click', () => { cpFlushMeasureFieldsToState(); _cpState.previewMode = '2d'; renderCustomerPortal(); });
  // Rentgen: prozorne deske, da se vidi podkonstrukcija (letve, podnozja).
  el('cp-3d-xray')?.addEventListener('click', () => {
    _cpState._cp3dXray = !_cpState._cp3dXray;
    const g = el('cp-3d-xray');
    if (g) { g.setAttribute('aria-pressed', _cpState._cp3dXray ? 'true' : 'false'); g.textContent = (_cpState._cp3dXray ? '● ' : '') + 'Rentgen'; }
    const pickCtx = el('cp-3d-canvas')?._cpPickCtx;
    if (pickCtx?.draw) pickCtx.draw();
    else void renderCp3D();
  });
  // 3D deluje za ograje IN terase. Za ostale kategorije (fasada, obloga,
  // nadstresek) pademo nazaj na 2D, da stranka ne obtici na praznem 3D panelu.
  const _cp3dMozna = isFenceCategory(_cpState.category) || _cpState.category === 'deck'
    || _cpState.category === 'facade' || _cpState.category === 'soffit';
  if (_cpState.previewMode === '3d' && !_cp3dMozna) { _cpState.previewMode = '2d'; }
  if (_cpState.previewMode === '3d') { void renderCp3D(); }
  host.querySelectorAll('[data-cp-mount]').forEach((b) => b.addEventListener('click', () => { cpUndoPush(); _cpState.mountType = b.dataset.cpMount; if (_cpState.mountType === 'existing') _cpState.existingPosts = true; saveCustomerDraft(); renderCustomerPortal(); }));
  host.querySelectorAll('[data-cp-posttype]').forEach((b) => b.addEventListener('click', () => { cpUndoPush(); _cpState.postType = b.dataset.cpPosttype; saveCustomerDraft(); renderCustomerPortal(); }));

  el('cp-post-spacing')?.addEventListener('change', (e) => {
    cpUndoPush();
    _cpState.postSpacingMm = Math.max(1200, Math.min(2400, Math.round(+e.target.value || 1800)));
    saveCustomerDraft();
    renderCustomerPortal();
  });
  host.querySelectorAll('[data-cp-terrain]').forEach((b) => b.addEventListener('click', () => { cpUndoPush(); _cpState.terrain = b.dataset.cpTerrain; if (_cpState.terrain === 'flat') _cpState.terrainDeltaMm = 0; saveCustomerDraft(); renderCustomerPortal(); }));

  host.querySelectorAll('[data-cp-select-seg]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    const seg = Math.max(0, Math.min(2, Number(b.getAttribute('data-cp-select-seg') || 0)));
    _cpState._editorSeg = seg;
    if (_cpState.editorMode) _cpState._editorTool = 'fields';
    const scrollY = window.scrollY;
    saveCustomerDraft();
    renderCustomerPortal();
    window.scrollTo(0, scrollY);
    if (_cpState.editorMode) {
      setTimeout(() => {
        const segs = [...document.querySelectorAll('.cp-seg-advanced')];
        const target = segs[seg];
        if (target) target.open = true;
      }, 40);
    }
  }));
  host.querySelectorAll('[data-cp-bay]').forEach((b) => b.addEventListener('click', () => {
    const idx = Number(b.getAttribute('data-cp-bay'));
    const seg = Number(b.getAttribute('data-cp-seg') || 0);
    if (!Number.isFinite(idx)) return;
    const inEditor = !!_cpState.editorMode;
    const tool = _cpState._editorTool || '';
    // V editor načinu: samo orodje "Vrata" postavlja/premika vrata; druga orodja izberejo segment/polje.
    if (inEditor && tool !== 'gate') {
      _cpState._editorSeg = Math.max(0, Math.min(2, seg));
      if (!tool) _cpState._editorTool = 'fields';
      const scrollY = window.scrollY;
      saveCustomerDraft();
      renderCustomerPortal();
      window.scrollTo(0, scrollY);
      setTimeout(() => {
        const segs = [...document.querySelectorAll('.cp-seg-advanced')];
        const target = segs[Math.max(0, Math.min(2, seg))];
        if (target) { target.open = true; target.scrollIntoView?.({behavior:'smooth', block:'nearest'}); }
      }, 40);
      const segName = String.fromCharCode(65 + Math.max(0, Math.min(2, seg)));
      toast(`Izbrano: stranica ${segName}, P${idx+1}. Za vrata izberi orodje Vrata.`);
      return;
    }
    cpUndoPush();
    _cpState._editorSeg = Math.max(0, Math.min(2, seg));
    if (inEditor) _cpState._editorTool = 'gate';
    const same = _cpState.hasGate && Math.round(+_cpState.gateBayIndex) === idx && Math.round(+_cpState.gateSegment || 0) === seg;
    if (!same) {
      _cpState.hasGate = true; _cpState.gateBayIndex = idx; _cpState.gateSegment = Math.max(0, Math.min(2, seg));
      _cpState.wizardStep = Math.max(_cpState.wizardStep||1, 3);
      const segName = String.fromCharCode(65 + Math.max(0, Math.min(2, seg)));
      toast((String(_cpState.shape || 'I') === 'I') ? `Vrata postavljena na polje P${idx+1}.` : `Vrata: stranica ${segName}, polje P${idx+1}.`);
    } else {
      _cpState.hasGate = false; _cpState.gateBayIndex = -1; _cpState.gateSegment = 0;
      toast('Vrata odstranjena.');
    }
    saveCustomerDraft();
    renderCustomerPortal();
  }));

  const segLenKeys = ['lengthMm','sideBMm','sideCMm'];
  const segHKeys = ['segHeightMm','segHeightBMm','segHeightCMm'];
  const segBCKeys = ['segBayCountA','segBayCountB','segBayCountC'];
  host.querySelectorAll('[data-cp-seg-len]').forEach((inp) => inp.addEventListener('change', (e) => {
    cpUndoPush();
    const idx = Math.max(0, Math.min(2, Math.round(+inp.dataset.cpSegLen || 0)));
    const k = segLenKeys[idx];
    const v = Math.max(300, Math.min(100000, Math.round(+e.target.value || 0)));
    _cpState[k] = v;
    saveCustomerDraft(); renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-seg-height]').forEach((inp) => inp.addEventListener('change', (e) => {
    cpUndoPush();
    const idx = Math.max(0, Math.min(2, Math.round(+inp.dataset.cpSegHeight || 0)));
    const k = segHKeys[idx];
    const raw = Math.round(+e.target.value || 0);
    const globalH = Math.max(300, +_cpState.widthOrHeightMm || 1800);
    _cpState[k] = (raw >= 400 && Math.abs(raw - globalH) > 1) ? Math.max(400, Math.min(4000, raw)) : 0;
    saveCustomerDraft(); renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-baycount]').forEach((inp) => inp.addEventListener('change', (e) => {
    cpUndoPush();
    const idx = Math.max(0, Math.min(2, Math.round(+inp.dataset.cpBaycount || 0)));
    const k = segBCKeys[idx];
    _cpState[k] = Math.max(1, Math.min(60, Math.round(+e.target.value || 1)));
    const bwKeys2 = ['segBayWidthsA','segBayWidthsB','segBayWidthsC'];
    _cpState[bwKeys2[idx]] = null; // reset custom widths when count changes
    saveCustomerDraft(); renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-baycount-delta]').forEach((btn) => btn.addEventListener('click', () => {
    cpUndoPush();
    const idx = Math.max(0, Math.min(2, Math.round(+btn.dataset.cpBaycountDelta || 0)));
    const delta = Math.round(+btn.dataset.delta || 0);
    const k = segBCKeys[idx];
    const infoSeg = fenceSegmentsInfo(_cpState);
    const seg = infoSeg.segs[idx];
    const cur = Math.max(1, seg ? seg.bays : (+_cpState[k] || 1));
    _cpState[k] = Math.max(1, Math.min(60, cur + delta));
    const bwKeys2 = ['segBayWidthsA','segBayWidthsB','segBayWidthsC'];
    _cpState[bwKeys2[idx]] = null; // reset custom widths when count changes
    saveCustomerDraft(); renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-seg-reset]').forEach((btn) => btn.addEventListener('click', () => {
    cpUndoPush();
    const idx = Math.max(0, Math.min(2, Math.round(+btn.dataset.cpSegReset || 0)));
    _cpState[segHKeys[idx]] = 0;
    _cpState[segBCKeys[idx]] = 0;
    const bwKeys = ['segBayWidthsA','segBayWidthsB','segBayWidthsC'];
    _cpState[bwKeys[idx]] = null;
    saveCustomerDraft(); renderCustomerPortal();
  }));

  const bwKeys = ['segBayWidthsA','segBayWidthsB','segBayWidthsC'];
  host.querySelectorAll('[data-cp-baywidth]').forEach((inp) => inp.addEventListener('change', (e) => {
    cpUndoPush();
    const segIdx = Math.max(0, Math.min(2, Math.round(+inp.dataset.cpBaywidth || 0)));
    const bayIdx = Math.max(0, Math.min(59, Math.round(+inp.dataset.cpBaywidthIdx || 0)));
    const infoSeg = fenceSegmentsInfo(_cpState);
    const seg = infoSeg.segs[segIdx];
    if (!seg) return;
    const widths = Array.from({length: seg.bays}, (_, i) => (seg.bayWidths && seg.bayWidths[i]) ? Math.round(seg.bayWidths[i]) : Math.round(seg.bayW));
    widths[bayIdx] = Math.max(200, Math.min(10000, Math.round(+e.target.value || widths[bayIdx] || 1000)));
    _cpState[bwKeys[segIdx]] = widths;
    _cpState[segBCKeys[segIdx]] = widths.length;
    saveCustomerDraft(); renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-baywidths-equal]').forEach((btn) => btn.addEventListener('click', () => {
    cpUndoPush();
    const segIdx = Math.max(0, Math.min(2, Math.round(+btn.dataset.cpBaywidthsEqual || 0)));
    _cpState[bwKeys[segIdx]] = null;
    saveCustomerDraft(); renderCustomerPortal();
  }));

  // B2: drag post boundary on SVG to resize adjacent fields
  host.querySelectorAll('[data-cp-boundary-seg]').forEach((handle) => {
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      cpUndoPush();
      const segIdx = Math.max(0, Math.min(2, Math.round(+handle.dataset.cpBoundarySeg || 0)));
      const leftLocal = Math.max(0, Math.round(+handle.dataset.cpBoundaryLeft || 0));
      const segX0 = +handle.dataset.cpBoundaryX0 || 0;
      const segWpx = +handle.dataset.cpBoundaryW || 1;
      const segLenMm = +handle.dataset.cpBoundaryLen || 1;
      const infoSeg = fenceSegmentsInfo(_cpState);
      const seg = infoSeg.segs[segIdx];
      if (!seg) return;
      const widths = Array.from({length: seg.bays}, (_, i) => (seg.bayWidths && seg.bayWidths[i]) ? Math.round(seg.bayWidths[i]) : Math.round(seg.bayW));
      const startX = ev.clientX;
      const startWidths = widths.slice();
      const pxPerMm = segWpx / Math.max(1, segLenMm);
      const svg = handle.closest('svg');
      const svgRect = svg ? svg.getBoundingClientRect() : null;
      const svgScale = svgRect ? (400 / Math.max(1, svgRect.width)) : 1;
      const onMove = (mv) => {
        const dxPx = (mv.clientX - startX) * svgScale;
        const dMm = dxPx / Math.max(0.001, pxPerMm);
        const next = startWidths.slice();
        const a = leftLocal;
        const b = leftLocal + 1;
        if (b >= next.length) return;
        const sumPair = (startWidths[a] || 0) + (startWidths[b] || 0);
        let newA = Math.round((startWidths[a] || 0) + dMm);
        newA = Math.max(200, Math.min(sumPair - 200, newA));
        next[a] = newA;
        next[b] = sumPair - newA;
        const bwKeys2 = ['segBayWidthsA','segBayWidthsB','segBayWidthsC'];
        const segBCKeys2 = ['segBayCountA','segBayCountB','segBayCountC'];
        _cpState[bwKeys2[segIdx]] = next;
        _cpState[segBCKeys2[segIdx]] = next.length;
        // live width inputs
        host.querySelectorAll(`[data-cp-baywidth="${segIdx}"]`).forEach((inp) => {
          const i = Math.round(+inp.dataset.cpBaywidthIdx || 0);
          if (next[i] != null) inp.value = String(next[i]);
        });
        // live handle position
        const totalMm = next.reduce((acc,v)=>acc+v,0) || segLenMm;
        let xOffMm = 0;
        for (let i=0;i<=leftLocal;i++) xOffMm += next[i] || 0;
        const newHx = segX0 + (xOffMm / Math.max(1,totalMm)) * segWpx;
        handle.querySelectorAll('line').forEach(line => { line.setAttribute('x1', newHx.toFixed(1)); line.setAttribute('x2', newHx.toFixed(1)); });
        handle.querySelectorAll('circle').forEach(c => c.setAttribute('cx', newHx.toFixed(1)));
        handle.querySelectorAll('rect').forEach(r => r.setAttribute('x', (newHx-7).toFixed(1)));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        saveCustomerDraft();
        renderCustomerPortal();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });

  // B2: drag segment end handle to resize segment length
  host.querySelectorAll('[data-cp-seg-end]').forEach((handle) => {
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      cpUndoPush();
      const segIdx = Math.max(0, Math.min(2, Math.round(+handle.dataset.cpSegEnd || 0)));
      const segWpx = +handle.dataset.cpSegEndW || 1;
      const segLenMm = +handle.dataset.cpSegEndLen || 1;
      const lenKeys = ['lengthMm', 'sideBMm', 'sideCMm'];
      const key = lenKeys[segIdx] || 'lengthMm';
      const startX = ev.clientX;
      const startLen = Math.max(500, +_cpState[key] || segLenMm || 5000);
      const pxPerMm = segWpx / Math.max(1, segLenMm);
      const svg = handle.closest('svg');
      const svgRect = svg ? svg.getBoundingClientRect() : null;
      const svgScale = svgRect ? (400 / Math.max(1, svgRect.width)) : 1;
      const onMove = (mv) => {
        const dxPx = (mv.clientX - startX) * svgScale;
        const dMm = dxPx / Math.max(0.001, pxPerMm);
        const newLen = Math.max(500, Math.min(100000, Math.round(startLen + dMm)));
        _cpState[key] = newLen;
        // live length input
        const inpId = segIdx === 0 ? 'cp-len' : (segIdx === 1 ? 'cp-side-b' : 'cp-side-c');
        const inp = host.querySelector('#' + inpId);
        if (inp) inp.value = String(newLen);
        // live handle position (approximate: scale within original segment box)
        const newWpx = segWpx * (newLen / Math.max(1, segLenMm));
        const endX = (+handle.dataset.cpSegEndX || 0) + newWpx;
        handle.querySelectorAll('line').forEach(line => { line.setAttribute('x1', endX.toFixed(1)); line.setAttribute('x2', endX.toFixed(1)); });
        handle.querySelectorAll('rect').forEach(r => r.setAttribute('x', (endX-7).toFixed(1)));
        handle.querySelectorAll('polygon').forEach((p, i) => {
          const tip = endX + 5;
          const base = endX - 5;
          const y0 = i === 0 ? 24 : 198;
          const y1 = i === 0 ? 28 : 202;
          const y2 = i === 0 ? 32 : 206;
          p.setAttribute('points', `${base.toFixed(1)},${y0} ${tip.toFixed(1)},${y1} ${base.toFixed(1)},${y2}`);
        });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        saveCustomerDraft();
        renderCustomerPortal();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });
  el('cp-terrain-delta')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.terrainDeltaMm = Math.max(0, Math.min(5000, +e.target.value || 0)); saveCustomerDraft(); rerenderKeepFocus('cp-terrain-delta'); });
  el('cp-terrain-delta-b')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.terrainDeltaBMm = Math.max(0, Math.min(5000, +e.target.value || 0)); saveCustomerDraft(); rerenderKeepFocus('cp-terrain-delta-b'); });
  el('cp-terrain-delta-c')?.addEventListener('change', (e) => { cpUndoPush(); _cpState.terrainDeltaCMm = Math.max(0, Math.min(5000, +e.target.value || 0)); saveCustomerDraft(); rerenderKeepFocus('cp-terrain-delta-c'); });
  el('cp-editor-seg-len')?.addEventListener('change', (e) => {
    cpUndoPush();
    const idx = Math.max(0, Math.min(2, Math.round(+e.target.dataset.cpEditorSegLen || 0)));
    const keys = ['lengthMm','sideBMm','sideCMm'];
    const ids = ['cp-len','cp-side-b','cp-side-c'];
    const val = parseDimInput(e.target.value);
    _cpState[keys[idx]] = val;
    const mainEl = el(ids[idx]); if (mainEl) mainEl.value = val === '' ? '' : String(val);
    saveCustomerDraft();
    rerenderKeepFocus('cp-editor-seg-len');
  });
  el('cp-editor-terrain-delta')?.addEventListener('change', (e) => { cpUndoPush(); const idx = Math.max(0, Math.min(2, Math.round(+e.target.dataset.cpEditorTerrainDelta || 0))); const keys = ['terrainDeltaMm','terrainDeltaBMm','terrainDeltaCMm']; _cpState[keys[idx]] = Math.max(0, Math.min(5000, +e.target.value || 0)); saveCustomerDraft(); rerenderKeepFocus('cp-editor-terrain-delta'); });

  // Stopnice: živ preračun ob vsakem vnosu (brez prekreslitve obrazca, da
  // fokus in kazalec ostaneta v polju). Vnos se sproti zapiše v stairsDraft,
  // da preživi morebitno prekreslitev (npr. napaka pri oddaji).
  const cpBindStairsLive = () => {
    const form = el('cp-stairs-form');
    const box = el('cp-stairs-calc');
    if (!form || !box) return;
    const sync = () => {
      const draft = cpReadStairsDraftFromDom();
      _cpState.stairsDraft = draft;
      box.innerHTML = cpStairsCalcInner(draft);
    };
    ['cp-stairs-width', 'cp-stairs-count', 'cp-stairs-height'].forEach((id) => {
      el(id)?.addEventListener('input', sync);
      const input = el(id);
      if (input) {
        const handler = () => { cpValidateStairsField(input); cpUpdateStairsSubmitState(); };
        input.addEventListener('input', handler);
        input.addEventListener('blur', handler);
      }
    });
    ['cp-stairs-name', 'cp-stairs-phone', 'cp-stairs-email'].forEach((id) => {
      const input = el(id);
      if (!input) return;
      const handler = () => { cpValidateStairsField(input); cpUpdateStairsSubmitState(); };
      input.addEventListener('input', handler);
      input.addEventListener('blur', handler);
    });
    el('cp-stairs-profile')?.addEventListener('change', sync);
    el('cp-stairs-color')?.addEventListener('change', sync);
    ['cp-stairs-note', 'cp-stairs-name', 'cp-stairs-phone', 'cp-stairs-email', 'cp-stairs-loc'].forEach((id) => {
      el(id)?.addEventListener('input', () => { _cpState.stairsDraft = cpReadStairsDraftFromDom(); });
    });
    el('cp-stairs-consent')?.addEventListener('change', () => { _cpState.stairsDraft = cpReadStairsDraftFromDom(); });
  };
  cpBindStairsLive();

  // Paket 4: sprotna validacija kontaktov (ime, telefon, e-pošta, vzorec).
  ['cp-name', 'cp-phone', 'cp-email', 'cp-sample-addr'].forEach((id) => {
    const input = el(id);
    if (!input) return;
    const handler = () => cpValidateContactField(input);
    input.addEventListener('input', handler);
    input.addEventListener('blur', handler);
  });
  // Paket 4: sprotna validacija e-novic.
  const nlEmailInput = el('cp-nl-email');
  if (nlEmailInput) {
    const nlHandler = () => {
      const raw = (nlEmailInput.value || '').trim();
      const errBox = el('cp-nl-error');
      if (raw !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw)) {
        nlEmailInput.setAttribute('aria-invalid', 'true');
        if (errBox) errBox.textContent = 'Vpišite veljaven e-poštni naslov (npr. ime@example.si).';
      } else {
        nlEmailInput.removeAttribute('aria-invalid');
      }
    };
    nlEmailInput.addEventListener('input', nlHandler);
    nlEmailInput.addEventListener('blur', nlHandler);
  }

  // Stopnice: preprost obrazec -> isti POV-... sistem kot ostale konstrukcije.
  el('cp-stairs-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (_cpState.stairsSubmitting) return;
    const name = (el('cp-stairs-name')?.value || '').trim();
    const phone = (el('cp-stairs-phone')?.value || '').trim();
    const email = (el('cp-stairs-email')?.value || '').trim();
    const loc = (el('cp-stairs-loc')?.value || '').trim();
    const widthMm = Math.round(Number(el('cp-stairs-width')?.value || 0));
    const stepCount = Math.round(Number(el('cp-stairs-count')?.value || 0));
    const heightMm = Math.round(Number(el('cp-stairs-height')?.value || 0));
    const profileId = el('cp-stairs-profile')?.value || CP_STAIRS_DEFAULT_PROFILE;
    const color = el('cp-stairs-color')?.value || 'amazon-wood';
    const noteRaw = (el('cp-stairs-note')?.value || '').trim();
    const consent = !!el('cp-stairs-consent')?.checked;

    // Shrani vnos pred morebitnim renderjem (napaka/pošiljanje), da se obrazec ne izprazni.
    _cpState.stairsDraft = {
      widthMm: el('cp-stairs-width')?.value || '',
      stepCount: el('cp-stairs-count')?.value || '',
      heightMm: el('cp-stairs-height')?.value || '',
      name, phone, email, loc, profileId, color, noteRaw, consent,
    };

    const showErr = (msg) => { _cpState.stairsError = msg; _cpState.stairsSubmitting = false; renderCustomerPortal(); };
    if (widthMm < 300 || widthMm > 10000) return showErr('Vpišite širino stopnic v mm (najmanj 300 mm).');
    if (stepCount < 1 || stepCount > 60) return showErr('Vpišite število stopnic (1–60).');
    if (heightMm < 300 || heightMm > 10000) return showErr('Vpišite skupno višino v mm (najmanj 300 mm).');
    if (!name) return showErr('Vpišite ime in priimek.');
    if (!phone) return showErr('Vpišite telefonsko številko.');
    if (!consent) return showErr('Za oddajo povpraševanja potrdite soglasje za obdelavo podatkov.');

    _cpState.stairsError = '';
    _cpState.stairsSubmitting = true;
    renderCustomerPortal();

    const stairsCalc = cpStairsCalc({ heightMm, stepCount, profileId });
    const note = [
      `Število stopnic: ${stepCount}`,
      `Višina stopnice: ${stairsCalc.riserTxt} mm`,
      `Priporočena globina nastopne ploskve: ${stairsCalc.depthMm} mm (2 × polna deska ${stairsCalc.boardWidth} mm + 5 mm fuga)`,
      noteRaw,
    ].filter(Boolean).join('\n');
    const inquiryPayload = {
      customerName: name,
      phone,
      email,
      location: loc,
      note,
      category: 'stairs',
      categoryLabel: 'Zunanje stopnice WoodCore®',
      profileId,
      wpcColor: color,
      surface: '',
      delivery: 'delivery',
      shape: 'I',
      lengthMm: widthMm,
      sideBMm: 0,
      sideCMm: 0,
      widthOrHeightMm: heightMm,
      hasGate: false,
      gateWidthMm: 1000,
      wantSample: false,
      sampleAddress: '',
      sitePhotoDataUrl: '',
      existingPosts: false,
      wantMontage: false,
      consentPrivacy: true,
      mountType: 'concrete',
      postType: 'alu-antracit',
      terrain: 'flat',
      constructions: [{
        category: 'stairs',
        categoryLabel: 'Zunanje stopnice WoodCore®',
        profileId,
        wpcColor: color,
        surface: '',
        shape: 'I',
        lengthMm: widthMm,
        sideBMm: 0,
        sideCMm: 0,
        widthOrHeightMm: heightMm,
        hasGate: false,
        gateWidthMm: 0,
        gateType: 'walk',
        gateHinge: 'left',
        postSpacingMm: 1800,
        existingPosts: false,
        mountType: 'concrete',
        postType: 'alu-antracit',
        terrain: 'flat',
      }],
      stepCount,
    };

    try {
      const r = await fetch('/api/store', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inquiry.submit', inquiry: inquiryPayload }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j && j.ok && j.inquiry && j.inquiry.id) {
        _cpState.stairsSubmitting = false;
        _cpState.stairsSubmitted = j.inquiry;
        _cpState.stairsError = '';
        _cpState.stairsDraft = null;
        renderCustomerPortal();
        toast(`Povpraševanje oddano. Koda: ${j.inquiry.id}`);
      } else {
        _cpState.stairsSubmitting = false;
        _cpState.stairsError = (j && j.error) ? j.error : 'Povpraševanja ni bilo mogoče oddati. Poskusite znova ali nas pokličite.';
        renderCustomerPortal();
      }
    } catch (err) {
      _cpState.stairsSubmitting = false;
      _cpState.stairsError = 'Povezave ni bilo mogoče vzpostaviti. Preverite internetno povezavo in poskusite znova.';
      renderCustomerPortal();
    }
  });

  el('cp-submit-inq')?.addEventListener('click', async () => {
    if (_cpState.submitting) return;
    const customerName = (el('cp-name')?.value || '').trim();
    const phone = (el('cp-phone')?.value || '').trim();
    const isFence = isFenceCategory(_cpState.category);
    const shape = isFence ? (_cpState.shape || 'I') : 'I';
    const lengthMm = Number((el('cp-len')?.value ?? _cpState.lengthMm) || 0);
    const widthOrHeightMm = Number((el('cp-dim2')?.value ?? _cpState.widthOrHeightMm) || 0);
    const sideBMm = isFence && (shape === 'L' || shape === 'U') ? Number((el('cp-side-b')?.value ?? _cpState.sideBMm) || 0) : 0;
    const sideCMm = isFence && shape === 'U' ? Number((el('cp-side-c')?.value ?? _cpState.sideCMm) || 0) : 0;
    const consentPrivacy = !!(el('cp-consent-privacy')?.checked ?? _cpState.consentPrivacy);

    _cpState.lengthMm = lengthMm >= 300 ? Math.round(lengthMm) : (el('cp-len')?.value || '');
    _cpState.widthOrHeightMm = widthOrHeightMm >= 300 ? Math.round(widthOrHeightMm) : (el('cp-dim2')?.value || '');
    if (isFence && (shape === 'L' || shape === 'U')) _cpState.sideBMm = sideBMm >= 300 ? Math.round(sideBMm) : (el('cp-side-b')?.value || '');
    if (isFence && shape === 'U') _cpState.sideCMm = sideCMm >= 300 ? Math.round(sideCMm) : (el('cp-side-c')?.value || '');
    _cpState.consentPrivacy = consentPrivacy;
    saveCustomerDraft();

    const fieldIds = ['cp-name', 'cp-phone', 'cp-email', 'cp-len', 'cp-dim2', 'cp-side-b', 'cp-side-c', 'cp-sample-addr', 'cp-second-len', 'cp-second-dim2', 'cp-second-side-b', 'cp-second-side-c'];
    const setFieldErr = (fieldId, msg = '') => {
      const errEl = el('cp-err-' + fieldId.replace('cp-', ''));
      if (errEl) { errEl.textContent = msg; errEl.hidden = !msg; }
      const inp = el(fieldId);
      if (inp) {
        if (msg) inp.setAttribute('aria-invalid', 'true');
        else inp.removeAttribute('aria-invalid');
      }
    };
    const showValidationErr = (msg, focusId = '') => {
      _cpState.submitFailed = false;
      _cpState.submitErrorMsg = msg;
      const errEl = el('cp-err');
      if (errEl) {
        errEl.innerHTML = `<div><b>${esc(msg)}</b></div>`;
        errEl.hidden = false;
      }
      if (focusId) {
        const field = el(focusId);
        field?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        field?.focus?.({ preventScroll: true });
      }
    };

    // Reset error state at the start of each validation pass
    fieldIds.forEach((id) => setFieldErr(id, ''));
    const _errBox = el('cp-err');
    if (_errBox) { _errBox.hidden = true; _errBox.innerHTML = ''; }

    const jumpToFieldErr = (fieldId, msg) => {
      const stepFor = ['cp-len','cp-dim2','cp-side-b','cp-side-c','cp-gate-width','cp-second-len','cp-second-dim2','cp-second-side-b','cp-second-side-c','cp-second-gate-width'].includes(fieldId) ? 3 : 4;
      if (_cpState.wizardStep !== stepFor || !el(fieldId)) { _cpState.wizardStep = stepFor; _cpState.submitStep = 1; renderCustomerPortal(); }
      setFieldErr(fieldId, msg);
      const f = el(fieldId);
      f?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      f?.focus?.({ preventScroll: true });
    };
    if (lengthMm < 300 || lengthMm > 100000) {
      showValidationErr('Manjkajo mere: vpišite dolžino v mm (najmanj 300 mm).', 'cp-len');
      jumpToFieldErr('cp-len', 'Vpišite dolžino v mm (najmanj 300 mm, npr. 5000 za 5 m).');
      return;
    }
    if (isFence && (shape === 'L' || shape === 'U') && (sideBMm < 300 || sideBMm > 100000)) {
      showValidationErr('Manjkajo mere: vpišite dolžino stranice B v mm (najmanj 300 mm).', 'cp-side-b');
      jumpToFieldErr('cp-side-b', 'Vpišite dolžino stranice B v mm (najmanj 300 mm).');
      return;
    }
    if (isFence && shape === 'U' && (sideCMm < 300 || sideCMm > 100000)) {
      showValidationErr('Manjkajo mere: vpišite dolžino stranice C v mm (najmanj 300 mm).', 'cp-side-c');
      jumpToFieldErr('cp-side-c', 'Vpišite dolžino stranice C v mm (najmanj 300 mm).');
      return;
    }
    if (widthOrHeightMm < 300 || widthOrHeightMm > 50000) {
      showValidationErr('Manjkajo mere: vpišite višino oz. globino v mm (najmanj 300 mm).', 'cp-dim2');
      jumpToFieldErr('cp-dim2', `Vpišite polje »${cat.dim2}« v mm (najmanj 300 mm).`);
      return;
    }
    // Druga konstrukcija (združeni konfigurator): preveri mere in sinhroniziraj iz DOM
    if (_cpState.secondEnabled) {
      const cat2 = findCategoryByIdOrSlug(_cpState.secondCategory) || CP_CATEGORIES[1];
      const isFence2 = isFenceCategory(cat2.id);
      const shape2 = isFence2 ? (_cpState.secondShape || 'I') : 'I';
      const l2 = Number((el('cp-second-len')?.value ?? _cpState.secondLengthMm) || 0);
      const w2 = Number((el('cp-second-dim2')?.value ?? _cpState.secondWidthOrHeightMm) || 0);
      const b2 = isFence2 && (shape2 === 'L' || shape2 === 'U') ? Number((el('cp-second-side-b')?.value ?? _cpState.secondSideBMm) || 0) : 0;
      const c2 = isFence2 && shape2 === 'U' ? Number((el('cp-second-side-c')?.value ?? _cpState.secondSideCMm) || 0) : 0;
      _cpState.secondShape = shape2;
      _cpState.secondLengthMm = l2 >= 300 ? Math.round(l2) : '';
      _cpState.secondWidthOrHeightMm = w2 >= 300 ? Math.round(w2) : '';
      _cpState.secondSideBMm = b2 >= 300 ? Math.round(b2) : '';
      _cpState.secondSideCMm = c2 >= 300 ? Math.round(c2) : '';
      if (l2 < 300 || l2 > 100000) {
        showValidationErr('Druga konstrukcija: vpišite dolžino v mm (najmanj 300 mm).', 'cp-second-len');
        jumpToFieldErr('cp-second-len', 'Vpišite dolžino v mm (najmanj 300 mm, npr. 5000 za 5 m).');
        return;
      }
      if (isFence2 && (shape2 === 'L' || shape2 === 'U') && (b2 < 300 || b2 > 100000)) {
        showValidationErr('Druga konstrukcija: vpišite dolžino stranice B v mm (najmanj 300 mm).', 'cp-second-side-b');
        jumpToFieldErr('cp-second-side-b', 'Vpišite dolžino stranice B v mm (najmanj 300 mm).');
        return;
      }
      if (isFence2 && shape2 === 'U' && (c2 < 300 || c2 > 100000)) {
        showValidationErr('Druga konstrukcija: vpišite dolžino stranice C v mm (najmanj 300 mm).', 'cp-second-side-c');
        jumpToFieldErr('cp-second-side-c', 'Vpišite dolžino stranice C v mm (najmanj 300 mm).');
        return;
      }
      if (w2 < 300 || w2 > 50000) {
        showValidationErr('Druga konstrukcija: vpišite višino oz. globino v mm (najmanj 300 mm).', 'cp-second-dim2');
        jumpToFieldErr('cp-second-dim2', `Vpišite polje »${cat2.dim2}« v mm (najmanj 300 mm).`);
        return;
      }
    }
    // Per-field validation (contact details)
    const phoneRe = /^(\+386|0)[1-9][0-9]{7,8}$/;
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const applyContactFieldErrors = () => {
      const _name = (el('cp-name')?.value || customerName || '').trim();
      const _phone = (el('cp-phone')?.value || phone || '').trim();
      const _email = (el('cp-email')?.value || '').trim();
      const _sample = (el('cp-sample-addr')?.value || _cpState.draftSampleAddr || '').trim();
      let has = false;
      if (!_name) { setFieldErr('cp-name', 'Ime in priimek je obvezen.'); has = true; }
      if (!_phone) { setFieldErr('cp-phone', 'Telefonska številka je obvezna.'); has = true; }
      else if (!phoneRe.test(_phone.replace(/\s+/g, ''))) { setFieldErr('cp-phone', 'Vpišite veljavno slovensko številko (npr. 041 123 456 ali +386 41 123 456).'); has = true; }
      if (_email && !emailRe.test(_email)) { setFieldErr('cp-email', 'Vpišite veljaven e-poštni naslov (npr. ime@primer.si).'); has = true; }
      if (_cpState.wantSample && !_sample) { setFieldErr('cp-sample-addr', 'Za pošiljanje vzorca vpišite naslov za dostavo.'); has = true; }
      const first = fieldIds.find((id) => el(id)?.getAttribute('aria-invalid') === 'true');
      return { has, first };
    };
    let { has: hasErr, first: firstErr } = applyContactFieldErrors();
    if (!consentPrivacy) {
      showValidationErr('Za oddajo povpraševanja označite soglasje za obdelavo osebnih podatkov (ZVOP-2 / GDPR).', 'cp-consent-privacy');
    }
    if (hasErr || !consentPrivacy) {
      // Fokus vedno na prvo neveljavno polje (ime -> telefon -> e-pošta), šele nato na soglasje.
      if (hasErr && consentPrivacy) showValidationErr('Preverite označena polja (ime, telefon, e-pošta, naslov vzorca).');
      const needsStep4 = firstErr && ['cp-name','cp-phone','cp-email','cp-sample-addr'].includes(firstErr);
      if (needsStep4 && (_cpState.wizardStep !== 4 || _cpState.submitStep !== 1)) {
        _cpState.wizardStep = 4; _cpState.submitStep = 1; renderCustomerPortal();
        ({ has: hasErr, first: firstErr } = applyContactFieldErrors());
      }
      if (firstErr) el(firstErr)?.focus?.();
      else el('cp-consent-privacy')?.focus?.();
      return;
    }

    _cpState.submitting = true;
    _cpState.submitFailed = false;
    _cpState.submitErrorMsg = '';
    _cpState.submittedInquiry = null;
    const submitBtn = el('cp-submit-inq');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Pošiljanje v Pisarno Kranj …';
    }
    const errEl = el('cp-err');
    if (errEl) errEl.hidden = true;

    const inquiryPayload = {
      customerName,
      phone,
      email: gIdent?.email || (el('cp-email')?.value || '').trim(),
      location: (el('cp-loc')?.value || '').trim(),
      note: (el('cp-note')?.value || '').trim(),
      category: _cpState.category,
      categoryLabel: cat.label,
      profileId: _cpState.profileId,
      wpcColor: _cpState.wpcColor,
      surface: _cpState.category === 'deck' ? _cpState.surface : '',
      delivery: _cpState.delivery,
      shape,
      lengthMm: Math.round(lengthMm),
      sideBMm: isFence && (shape === 'L' || shape === 'U') ? Math.round(sideBMm) : 0,
      sideCMm: isFence && shape === 'U' ? Math.round(sideCMm) : 0,
      widthOrHeightMm: Math.round(widthOrHeightMm),
      hasGate: isFence ? !!_cpState.hasGate : false,
      gateWidthMm: isFence && _cpState.hasGate ? (_cpState.gateWidthMm || 1000) : 1000,
      wantSample: !!_cpState.wantSample,
      sampleAddress: _cpState.wantSample ? (el('cp-sample-addr')?.value || _cpState.draftSampleAddr || '').trim() : '',
      sitePhotoDataUrl: _cpState.sitePhotoDataUrl || '',
      existingPosts: _cpState.existingPosts,
      wantMontage: _cpState.wantMontage,
      consentPrivacy: true,
      mountType: _cpState.mountType || 'concrete',
      postType: _cpState.postType || 'alu-antracit',
      terrain: _cpState.terrain || 'flat',
      terrainDeltaMm: Math.max(0, +_cpState.terrainDeltaMm || 0),
      terrainDeltaBMm: Math.max(0, +_cpState.terrainDeltaBMm || 0),
      terrainDeltaCMm: Math.max(0, +_cpState.terrainDeltaCMm || 0),
      gateBayIndex: Number.isFinite(+_cpState.gateBayIndex) ? Math.round(+_cpState.gateBayIndex) : -1,
      gateSegment: Math.max(0, Math.min(2, Math.round(+_cpState.gateSegment || 0))),
      gateType: _cpState.gateType === 'drive' ? 'drive' : 'walk',
      gateHinge: _cpState.gateHinge === 'right' ? 'right' : 'left',
      postSpacingMm: Math.max(1200, Math.min(2400, Math.round(+_cpState.postSpacingMm || 1800))),
      segHeightMm: Math.max(0, Math.round(+_cpState.segHeightMm || 0)),
      segHeightBMm: Math.max(0, Math.round(+_cpState.segHeightBMm || 0)),
      segHeightCMm: Math.max(0, Math.round(+_cpState.segHeightCMm || 0)),
      segBayCountA: Math.max(0, Math.round(+_cpState.segBayCountA || 0)),
      segBayCountB: Math.max(0, Math.round(+_cpState.segBayCountB || 0)),
      segBayCountC: Math.max(0, Math.round(+_cpState.segBayCountC || 0)),
      segBayWidthsA: Array.isArray(_cpState.segBayWidthsA) ? _cpState.segBayWidthsA.slice(0,60).map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0) : null,
      segBayWidthsB: Array.isArray(_cpState.segBayWidthsB) ? _cpState.segBayWidthsB.slice(0,60).map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0) : null,
      segBayWidthsC: Array.isArray(_cpState.segBayWidthsC) ? _cpState.segBayWidthsC.slice(0,60).map(v=>Math.max(100,Math.round(+v||0))).filter(v=>v>0) : null,
      constructions: cpConstructionsList().map(cpBuildConstructionPayload),
    };

    try {
      const r = await fetch('/api/store', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inquiry.submit', inquiry: inquiryPayload }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j && j.ok && j.inquiry && j.inquiry.id) {
        _cpState.submitting = false;
        _cpState.submitFailed = false;
        _cpState.submitErrorMsg = '';
        _cpState.submittedInquiry = j.inquiry;
        if (j.notifications && !j.notifications.officeNotified) {
          toast('Povpraševanje je zabeleženo, vendar pisarna ni prejela elektronskega opozorila. Shranite kodo in za potrditev pokličite Roksal.');
        } else if (j.notifications && !j.notifications.customerNotified) {
          toast(j.inquiry.email ? 'Povpraševanje je oddano, vendar potrditvenega e-poštnega sporočila nismo mogli potrditi. Shranite kodo za sledenje.' : 'Povpraševanje je oddano. Za e-poštno potrdilo vnesite e-poštni naslov; shranite kodo za sledenje.');
        }
        // Clear form fields to prevent duplicate submission
        _cpState.draftName = '';
        _cpState.draftPhone = '';
        _cpState.draftEmail = '';
        _cpState.draftLoc = '';
        _cpState.draftNote = '';
        _cpState.consentPrivacy = false;
        _cpState.submitStep = 1;
        _cpState.wizardStep = 1;
        const list = readLsList(INQ_LS_KEY).filter((x) => x && x.id !== j.inquiry.id);
        // Sledenje ne vrača površine, dostave in profila; dodamo jih v lokalni zapis.
        list.unshift({
          ...j.inquiry,
          surface: inquiryPayload.surface,
          delivery: inquiryPayload.delivery,
          profileId: inquiryPayload.profileId,
          constructions: inquiryPayload.constructions,
          constructionsCount: inquiryPayload.constructions.length,
        });
        writeLsList(INQ_LS_KEY, list);
        if (gIdent?.email) fetchMyCustomerItems();
        bus.emit('portal-data-change');
        renderCustomerPortal();
        // Scroll to success confirmation (K3 fix)
        setTimeout(() => {
          const box = document.getElementById('cp-success-box');
          if (box) {
            box.scrollIntoView({ behavior: 'smooth', block: 'start' });
            box.focus?.();
          }
        }, 100);
        return;
      }
      _cpState.submitting = false;
      _cpState.submitFailed = true;
      _cpState.submitErrorMsg = (j && j.error) ? String(j.error) : `Pošiljanje povpraševanja ni uspelo (strežnik ${r.status}).`;
      renderCustomerPortal();
    } catch (e) {
      _cpState.submitting = false;
      _cpState.submitFailed = true;
      _cpState.submitErrorMsg = 'Povezava s strežnikom ni uspela — povpraševanje še NI bilo oddano.';
      renderCustomerPortal();
    }
  });

  // Newsletter (e-novice) — backend shramba
  const nlForm = el('cp-newsletter-form');
  if (nlForm) {
    nlForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const emailInput = el('cp-nl-email');
      const consentInput = el('cp-nl-consent');
      const email = (emailInput?.value || '').trim();
      const btn = el('cp-nl-btn');
      const status = el('cp-nl-status');
      const errBox = el('cp-nl-error');
      const showErr = (msg, field) => {
        if (errBox) errBox.textContent = msg;
        if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
      };
      const clearErr = () => {
        if (errBox) errBox.textContent = '';
        emailInput?.removeAttribute('aria-invalid');
        consentInput?.removeAttribute('aria-invalid');
      };
      clearErr();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        showErr('Vpišite veljaven e-poštni naslov (npr. ime@example.si).', emailInput);
        return;
      }
      const consent = consentInput?.checked === true;
      if (!consent) {
        showErr('Za prijavo je potrebno obvezno soglasje. Potrdite polje »Obvezno soglasje«.', consentInput);
        return;
      }
      if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.innerHTML = '<span class="cp-spinner dark" aria-hidden="true"></span>Pošiljanje…'; }
      try {
        const r = await fetch('/api/store', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'newsletter.subscribe', email, consent: true, consentVersion: 'newsletter-2026-12-08', consentText: 'Soglašam, da Roksal d.o.o. moj e-poštni naslov uporablja za pošiljanje e-novic in ponudb.', consentChannel: 'website' }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) {
          if (status) status.textContent = '✓ Uspešno prijavljeni na e-novice Roksal!';
          if (el('cp-nl-email')) el('cp-nl-email').value = '';
        } else {
          if (status) status.textContent = (j && j.error) ? String(j.error) : 'Prijava ni uspela.';
        }
      } catch (e) {
        if (status) status.textContent = 'Povezava s strežnikom ni uspela.';
      } finally {
        if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = 'Prijavi se'; }
      }
    });
  }

  // Podizvajalci — prijava
  el('cp-contractor-open')?.addEventListener('click', () => {
    const f = el('cp-contractor-form');
    if (f) f.hidden = !f.hidden;
  });
  el('cp-ctr-cancel')?.addEventListener('click', () => {
    const f = el('cp-contractor-form');
    if (f) f.hidden = true;
  });
  el('cp-ctr-submit')?.addEventListener('click', async () => {
    const name = (el('cp-ctr-name')?.value || '').trim();
    const phone = (el('cp-ctr-phone')?.value || '').trim();
    if (!name || !phone) {
      const s = el('cp-ctr-status');
      if (s) s.textContent = 'Vpišite ime in telefonsko številko.';
      return;
    }
    const btn = el('cp-ctr-submit');
    const status = el('cp-ctr-status');
    if (btn) { btn.disabled = true; btn.textContent = 'Pošiljanje…'; }
    try {
      const r = await fetch('/api/store', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'contractor.register',
          name,
          company: (el('cp-ctr-company')?.value || '').trim(),
          phone,
          email: (el('cp-ctr-email')?.value || '').trim(),
          region: (el('cp-ctr-region')?.value || '').trim(),
          note: (el('cp-ctr-note')?.value || '').trim(),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        if (status) status.textContent = '✓ Prijava prejeta — kontaktirali vas bomo.';
        ['cp-ctr-name','cp-ctr-company','cp-ctr-phone','cp-ctr-email','cp-ctr-region','cp-ctr-note'].forEach((id) => { const e = el(id); if (e) e.value = ''; });
      } else {
        if (status) status.textContent = (j && j.error) ? String(j.error) : 'Prijava ni uspela.';
      }
    } catch (e) {
      if (status) status.textContent = 'Povezava s strežnikom ni uspela.';
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Pošlji prijavo'; }
    }
  });
  cpSyncNavScrollHint();
}

// Odkritljivost vodoravnega drsenja v mobilni navigaciji.
// Izmerjeno pri 390 px: .cp-nav ima 346 px okvirja in 551 px vsebine, zato sta
// "Moji projekti" in "Pomoč" za robom. Senca na desnem robu pove, da seznam gre
// naprej; ko uporabnik pride do konca, senca izgine (brez lažnega namiga).
function cpSyncNavScrollHint() {
  const nav = document.querySelector('#customer-portal .cp-nav');
  if (!nav) return;
  const sync = () => {
    const drsno = nav.scrollWidth > nav.clientWidth + 4;
    const naKoncu = nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 4;
    nav.classList.toggle('is-scrollable', drsno);
    nav.classList.toggle('at-end', naKoncu);
  };
  sync();
  if (!nav._cpScrollBound) {
    nav._cpScrollBound = true;
    nav.addEventListener('scroll', sync, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      try { new ResizeObserver(sync).observe(nav); } catch (e) { /* tiho */ }
    }
  }
}

const OAUTH_ERR_MESSAGES = {
  google_not_configured: 'Prijava z Googlom trenutno ni aktivna. Uporabite svoj osebni PIN ali geslo pisarne.',
  office_not_authorized: 'Ta Google račun ni uvrščen na seznam pooblaščenih e-naslovov Pisarne Kranj.',
  installer_not_authorized: 'Ta Google račun ni uvrščen na seznam terenskih monterjev. Uporabite svoj osebni PIN.',
  unverified_email: 'Google račun nima potrjenega e-poštnega naslova.',
  invalid_state: 'Seja prijave je potekla – poskusite znova.',
  access_denied: 'Prijava z Googlom je bila preklicana.',
};

async function syncServerAccessSession({ oauthOk = '', oauthErr = '', oauthEmail = '' } = {}) {
  if (typeof fetch === 'undefined') return false;
  try {
    const r = await fetch('/api/access', { credentials: 'same-origin' });
    if (!r.ok) return false;
    const j = await r.json().catch(() => ({}));
    const prevGoogle = _googleConfigured;
    _googleConfigured = !!j.googleConfigured;
    if (Array.isArray(j.installers) && j.installers.length) {
      setInstallerRoster(j.installers);
    }
    if (prevGoogle !== _googleConfigured) {
      if (el('modal-portal-auth')?.classList.contains('open')) renderPortalAuthBody();
      if (el('customer-portal') && !el('customer-portal').hidden) renderCustomerPortal();
    }

    if (oauthErr) {
      const msg = OAUTH_ERR_MESSAGES[oauthErr] || `Prijava z Googlom ni uspela (${oauthErr}).`;
      const fullMsg = oauthEmail ? `${msg} (${oauthEmail})` : msg;
      toast(fullMsg);
      const errBox = el('pa-err');
      if (errBox) { errBox.textContent = fullMsg; errBox.hidden = false; }
    }

    const srvSess = j.session;
    if (!srvSess || !srvSess.role) return;

    const hash = typeof location !== 'undefined' ? (location.hash || '') : '';
    if (hash.startsWith('#share=')) {
      savePortalSession({
        portal: srvSess.portal || srvSess.role,
        role: srvSess.role,
        name: srvSess.name || '',
        email: srvSess.email || '',
        sub: srvSess.sub || '',
        provider: srvSess.provider || '',
        exp: srvSess.exp || (Date.now() + 12 * 3600 * 1000),
      });
      bus.emit('google-identity-ready', srvSess);
      if (oauthOk) toast(`✓ Identiteta potrjena z Googlom (${srvSess.email || srvSess.name})`);
      return false;
    }

    if (srvSess.role === 'monter') {
      const explicitMonter = oauthOk === 'monter'
        || resolvePortalIntent((typeof location !== 'undefined' && location.pathname) || '/', (typeof location !== 'undefined' && location.search) || '', (typeof location !== 'undefined' && location.hash) || '') === 'monter'
        || /[?&]open=monter\b/i.test((typeof location !== 'undefined' && location.search) || '');
      if (explicitMonter) {
        _serverStaffSession = null;
        dismissWelcomeOverlay();
        closePortalAuthModal();
        await enterInstallerPortal({
          name: srvSess.name || 'Monter',
          email: srvSess.email || '',
          sub: srvSess.sub || '',
          provider: srvSess.provider || 'google',
        });
        return true;
      }
      // Seja monterja obstaja, a uporabnik je odprl javno vstopno stran (npr. Vercel "Odpri aplikacijo")
      // — pokaži domačo stran in ne vsili Studia. Seja ostane na strežniku; gumb "← Monter" jo odpre namerno.
      _serverStaffSession = { ...srvSess, role: 'monter', portal: 'monter' };
      if (oauthOk) toast(`✓ Prijavljeni kot ${srvSess.email || srvSess.name || 'Monter'}`);
      if (el('customer-portal') && !el('customer-portal').hidden) renderCustomerPortal();
      return false;
    }
    if (srvSess.role === 'pisarna' && !/[?&]portal=stranka\b/i.test((typeof location !== 'undefined' && location.search) || '')) {
      const explicitStudio = oauthOk === 'pisarna'
        || resolvePortalIntent((typeof location !== 'undefined' && location.pathname) || '/', (typeof location !== 'undefined' && location.search) || '', (typeof location !== 'undefined' && location.hash) || '') === 'pisarna'
        || /[?&]open=pisarna\b/i.test((typeof location !== 'undefined' && location.search) || '');
      if (explicitStudio) {
        _serverStaffSession = null;
        closePortalAuthModal();
        await enterOfficePortal({
          name: srvSess.name || 'Pisarna Kranj',
          email: srvSess.email || '',
          sub: srvSess.sub || '',
          provider: srvSess.provider || 'password',
        });
        return true;
      }
      // Seja pisarne obstaja, a uporabnik je odprl javno vstopno stran (npr. gumb Vercel "Odpri aplikacijo")
      // — pokaži domačo stran in ne vsili Studia. Seja ostane na strežniku; gumb "← Pisarna" jo odpre namerno.
      _serverStaffSession = { ...srvSess, role: 'pisarna', portal: 'pisarna' };
      if (oauthOk) toast(`✓ Prijavljeni kot ${srvSess.email || srvSess.name || 'Pisarna Kranj'}`);
      if (el('customer-portal') && !el('customer-portal').hidden) renderCustomerPortal();
      return false;
    }
    if (srvSess.role === 'stranka') {
      dismissWelcomeOverlay();
      enterCustomerPortal('', {
        name: srvSess.name || 'Stranka',
        email: srvSess.email || '',
        sub: srvSess.sub || '',
        provider: srvSess.provider || 'google',
      });
      return true;
    }
    return false;
  } catch (e) { /* lokalno brez strežnika */ }
  return false;
}

// ==================== 5. ZAGON IN URL USMERJANJE ====================
export async function initPortals() {
  if (_portalsInitialized) return;
  _portalsInitialized = true;
  if (typeof location !== 'undefined') syncPublicSeo(location.pathname || '/');

  el('btn-portal-switch')?.addEventListener('click', () => {
    const s = getPortalSession();
    openPortalAuthModal(s?.portal || 'pisarna');
  });
  el('pa-close-btn')?.addEventListener('click', closePortalAuthModal);
  el('modal-portal-auth')?.addEventListener('click', (ev) => {
    if (ev.target === el('modal-portal-auth')) closePortalAuthModal();
  });
  el('ho-close-btn')?.addEventListener('click', () => el('modal-handover')?.classList.remove('open'));
  el('modal-handover')?.addEventListener('click', (ev) => {
    if (ev.target === el('modal-handover')) el('modal-handover')?.classList.remove('open');
  });

  if (typeof window !== 'undefined') {
    document.addEventListener('click', (ev) => {
      if (!ev?.isTrusted) return;
      if (getPortalSession()?.portal !== 'monter' && state.user?.role !== 'monter') return;
      const tabBtn = ev.target?.closest?.('.tab-btn');
      if (tabBtn) {
        const t = tabBtn.dataset.tab || 'out';
        const bs = t === 'build' ? (tabBtn.dataset.sub || document.querySelector('.bsub.active')?.dataset?.b || 'fence') : '';
        const os = t === 'out' ? (document.querySelector('.osub.active')?.dataset?.o || 'ws') : '';
        syncMonterUrlAndTitle(monterSlugFromControls(t, os, bs));
        return;
      }
      const bBtn = ev.target?.closest?.('.bsub');
      if (bBtn) {
        syncMonterUrlAndTitle(monterSlugFromControls('build', '', bBtn.dataset.b || 'fence'));
        return;
      }
      const oBtn = ev.target?.closest?.('.osub');
      if (oBtn) {
        syncMonterUrlAndTitle(monterSlugFromControls('out', oBtn.dataset.o || 'ws', ''));
      }
    });
    window.addEventListener('popstate', () => {
      if (hasStaffPortalSession()) return;
      syncPublicSeo(location.pathname || '/');
      const p = (location.pathname || '/').replace(/\/+$/, '') || '/';
      const sp = new URLSearchParams(location.search || '');
      const intent = resolvePortalIntent(p, location.search || '', location.hash || '');
      if (intent === 'monter' || intent === 'pisarna') {
        openPortalAuthModal(intent);
      } else if (p === '/izris' || p.startsWith('/izris/')) {
        const subSlug = p.startsWith('/izris/') ? decodeURIComponent(p.slice('/izris/'.length)) : (sp.get('cat') || '');
        const category = subSlug || sp.get('cat') || '';
        const stairsIntent = subSlug === 'stopnice' || sp.get('modul') === 'stopnice';
        const unknownCategory = !!category && !stairsIntent && !findCategoryByIdOrSlug(category);
        _cpState.unknownCategorySlug = unknownCategory ? category : '';
        enterCustomerPortal('', { tab: stairsIntent ? 'stairs' : (unknownCategory ? 'not-found' : 'config'), category, color: sp.get('barva') || '', wantSample: sp.get('vzorec') === '1' });
      } else if (intent === 'stranka') {
        const directConfig = sp.get('portal') === 'stranka' || new URLSearchParams((location.hash || '').replace(/^#/, '')).get('portal') === 'stranka';
        enterCustomerPortal('', { tab: directConfig ? 'config' : 'home' });
      } else if (p === '/ponudba' || p.startsWith('/ponudba/')) {
        const subCode = p.startsWith('/ponudba/') ? decodeURIComponent(p.slice('/ponudba/'.length)) : (sp.get('koda') || '');
        enterCustomerPortal(subCode, { tab: 'quote' });
      } else if (p === '/metodologija') {
        enterCustomerPortal('', { tab: 'metodologija' });
      } else if (p === '/projekti') {
        enterCustomerPortal('', { tab: 'my' });
      } else {
        enterCustomerPortal('', { tab: 'home' });
      }
    });
  }

  bus.on('change', () => syncRoleBodyClasses());

  let oauthOk = '';
  let oauthErr = '';
  let oauthEmail = '';
  let isShareLink = false;

  // Preveri neposredne vstopne URL-je (/portal, /izris, /ponudba, /projekti, ?portal=..., ali #nalog=DN-...)
  if (typeof location !== 'undefined') {
    const cleanPath = (location.pathname || '/').replace(/\/+$/, '') || '/';
    const sp = typeof URLSearchParams !== 'undefined' ? new URLSearchParams(location.search || '') : null;
    const portalParam = sp ? (sp.get('portal') || '').toLowerCase() : '';
    const nalogParam = sp ? (sp.get('nalog') || '') : '';
    const shareParam = sp ? (sp.get('share') || '') : '';
    oauthOk = sp ? (sp.get('oauth_ok') || '').toLowerCase() : '';
    oauthErr = sp ? (sp.get('oauth_err') || '') : '';
    oauthEmail = sp ? (sp.get('oauth_email') || '') : '';
    const hash = location.hash || '';
    const roleIntent = resolvePortalIntent(cleanPath, location.search || '', hash);
    isShareLink = hash.startsWith('#share=') || !!shareParam;

    // Počisti enkratne oauth_* parametre iz naslovne vrstice
    if ((oauthOk || oauthErr) && typeof history !== 'undefined' && history.replaceState) {
      try {
        const cleanU = new URL(location.href);
        cleanU.searchParams.delete('oauth_ok');
        cleanU.searchParams.delete('oauth_err');
        cleanU.searchParams.delete('oauth_email');
        history.replaceState(null, '', cleanU.pathname + cleanU.search + cleanU.hash);
      } catch (e) { /* tiho */ }
    }

    // 0 ms zaklep vloge monterja že pred povratkom omrežja
    if (oauthOk === 'monter') {
      dismissWelcomeOverlay();
      savePortalSession({ portal: 'monter', role: 'monter', name: 'Monter', provider: 'google', exp: Date.now() + 12 * 3600 * 1000 });
      state.user = { role: 'monter', name: 'Monter', sessionLocked: true };
      syncRoleBodyClasses();
      applyPermissions();
    }

    if (hash.startsWith('#nalog=') || nalogParam) {
      const woCode = nalogParam || decodeURIComponent(hash.slice('#nalog='.length));
      dismissWelcomeOverlay();
      // Takoj zakleni vlogo monterja (0 ms okno brez cen že med nalaganjem z omrežja)
      savePortalSession({ portal: 'monter', name: 'Monter', token: '', exp: Date.now() + 12 * 3600 * 1000 });
      state.user = { role: 'monter', name: 'Monter', sessionLocked: true };
      syncRoleBodyClasses();
      applyPermissions();
      loadWorkOrderById(woCode).then((wo) => {
        enterInstallerPortal({ name: wo?.installer || 'Monter', woCode });
      });
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (roleIntent === 'monter' || roleIntent === 'pisarna') {
      dismissWelcomeOverlay();
      const curSess = getPortalSession();
      if (curSess?.portal === roleIntent) {
        closePortalAuthModal();
        if (roleIntent === 'monter') {
          await enterInstallerPortal({ name: curSess.name || 'Monter', email: curSess.email || '', sub: curSess.sub || '', provider: curSess.provider || 'pin', token: curSess.token || '' });
        } else {
          await enterOfficePortal({ name: curSess.name || 'Pisarna Kranj', email: curSess.email || '', sub: curSess.sub || '', provider: curSess.provider || 'password', token: curSess.token || '' });
        }
        syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
        return;
      }
      if (!hasStaffPortalSession()) openStaffAuthBackdrop();
      const targetTab = roleIntent;
      openPortalAuthModal(targetTab);
      if (typeof document !== 'undefined') document.title = 'Portal za zaposlene | Roksal d.o.o. Kranj';
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (cleanPath === '/salon') {
      dismissWelcomeOverlay();
      enterCustomerPortal('', { tab: 'home' });
      setTimeout(() => el('cp-salon-footer')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 120);
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (cleanPath === '/izris' || cleanPath.startsWith('/izris/') || roleIntent === 'stranka' || oauthOk === 'stranka') {
      const subSlug = cleanPath.startsWith('/izris/') ? decodeURIComponent(cleanPath.slice('/izris/'.length)) : '';
      const catParam = subSlug || (sp ? (sp.get('cat') || '').trim() : '');
      const stairsIntent = subSlug === 'stopnice' || catParam === 'stopnice' || (sp && sp.get('modul') === 'stopnice');
      const unknownCategory = !!catParam && !stairsIntent && !findCategoryByIdOrSlug(catParam);
      _cpState.unknownCategorySlug = unknownCategory ? catParam : '';
      const colorParam = sp ? (sp.get('barva') || '').trim() : '';
      const sampleParam = sp ? (sp.get('vzorec') === '1') : false;
      const hashPortal = new URLSearchParams(hash.replace(/^#/, '')).get('portal');
      const configIntent = cleanPath === '/izris' || cleanPath.startsWith('/izris/') || portalParam === 'stranka' || hashPortal === 'stranka' || oauthOk === 'stranka';
      dismissWelcomeOverlay();
      enterCustomerPortal('', { tab: stairsIntent ? 'stairs' : (unknownCategory ? 'not-found' : (configIntent ? 'config' : 'home')), category: catParam, color: colorParam, wantSample: sampleParam });
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (cleanPath === '/ponudba' || cleanPath.startsWith('/ponudba/')) {
      const subCode = cleanPath.startsWith('/ponudba/') ? decodeURIComponent(cleanPath.slice('/ponudba/'.length)) : (sp ? (sp.get('koda') || '').trim() : '');
      dismissWelcomeOverlay();
      enterCustomerPortal(subCode, { tab: 'quote' });
      if (subCode) setTimeout(() => openQuoteByCodeOrToken(subCode), 60);
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (cleanPath === '/metodologija') {
      // Javna stran s formulami (FAZA V7) - brez prijave, namenoma.
      dismissWelcomeOverlay();
      enterCustomerPortal('', { tab: 'metodologija' });
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (cleanPath === '/projekti') {
      dismissWelcomeOverlay();
      enterCustomerPortal('', { tab: 'my' });
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
  }

  // Če ni aktivne seje Pisarne ali Monterja, se na '/' VEDNO odpre javna promocijska vstopna stran (CAD Studio je zaklenjen!)
  const existing = getPortalSession();
  const _pathNow = (typeof location !== 'undefined' ? (location.pathname || '/').replace(/\/+$/, '') || '/' : '/');
  const _searchNow = (typeof location !== 'undefined' ? (location.search || '') : '');
  const _hashNow = (typeof location !== 'undefined' ? (location.hash || '') : '');
  const roleIntentNow = resolvePortalIntent(_pathNow, _searchNow, _hashNow);
  const explicitStaffIntent = oauthOk === 'pisarna' || oauthOk === 'monter'
    || roleIntentNow === 'monter' || roleIntentNow === 'pisarna'
    || /[?&]open=(monter|pisarna)\b/i.test(_searchNow);
  const publicEntry = typeof window !== 'undefined' && !!window.__ROKSAL_PUBLIC_ENTRY__;
  const staffLocal = existing?.portal === 'monter' || existing?.portal === 'pisarna';
  if (existing?.portal === 'monter' && (explicitStaffIntent || !publicEntry)) {
    state.user = { role: 'monter', name: existing.name || 'Monter', sessionLocked: true };
    fetchWorkOrdersForInstaller(existing.name || '').then(() => syncRoleBodyClasses());
  } else if (existing?.portal === 'pisarna' && (explicitStaffIntent || !publicEntry)) {
    state.user = { role: 'upravitelj', name: existing.name || 'Pisarna Kranj', ...(existing.email ? { email: existing.email, provider: existing.provider } : {}) };
  } else if (!isShareLink) {
    dismissWelcomeOverlay();
    restoreCustomerDraft();
    // Na javni vstopni točki '/' najprej preveri strežniško sejo: prijavljenega
    // osebja (veljaven cookie, a potekel/izbrisan lokalni zapis) ne sme najprej
    // utripniti strankarski portal in nato studio (meritve).
    // Enako velja za lokalno sejo osebja brez eksplicitnega namena (npr. Vercel "Odpri aplikacijo" na '/').
    const rootShell = el('main-content');
    if (rootShell) rootShell.style.visibility = 'hidden';
    const navHandled = await Promise.race([
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail }),
      new Promise((resolve) => setTimeout(() => resolve(false), 2500)),
    ]);
    if (rootShell) rootShell.style.visibility = '';
    if (!navHandled && !staffLocal) {
      enterCustomerPortal('', { tab: 'home' });
    } else if (!navHandled && staffLocal && getPortalSession()) {
      // Lokalna seja osebja ostane shranjena; na javnem vstopu pokaži landing (gumb "← Monter/Pisarna").
      enterCustomerPortal('', { tab: 'home' });
    }
    syncRoleBodyClasses();
    return;
  } else {
    // Pri #share=... zaklenemo vlogo kot stranko, da zaprtje ponudbe vrne na promocijsko stran in NE v CAD Studio!
    if (!staffLocal) savePortalSession({ portal: 'stranka', role: 'stranka', name: 'Stranka', exp: Date.now() + 30 * 24 * 3600 * 1000 });
  }
  syncRoleBodyClasses();
  syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
}
