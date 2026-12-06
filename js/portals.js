// 3 ločeni portali dostopa za Roksal d.o.o. (WoodCore®):
//   1) PISARNA (geslo pisarne) – polni dostop: cenik, marže, nabiralnik povpraševanj, ponudbe, izdaja nalogov monterjem.
//   2) MONTER (osebni PIN ali povezava #nalog=...) – strogo tehnični pogled BREZ CEN (€), zaklenjena vloga,
//      dodeljeni delovni nalogi, meritve, razrez z QR nalepkami, WoodCore 15-letna kontrola in primopredajni zapisnik s podpisom.
//   3) STRANKA (javni WoodCore konfigurator povpraševanja + osebni portal ponudbe s kodo/#share=...) –
//      popolnoma ločeno od pisarniškega CAD vmesnika in cenika surovih palic.

import { state, commit, bus, WOODCORE_COLORS, woodcoreColorById, profileById, importJSON, exportJSON } from './state.js';
import { computeBOM, computeCut, estimateGenPrice } from './output.js';
import { wpcFenceGeometry } from './wpcfence.js';
import { deckGeometry } from './deck.js';
import { facadeGeometry } from './facade.js';
import { applyParamsToForm, generateFromForm } from './formmap.js';
import { decodeSharePayload } from './share.js';
import { applyPermissions } from './versions.js';
import { toast } from './measure.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SESS_KEY = 'roksal-portal-session-v1';
const CP_DRAFT_KEY = 'roksal-cp-draft-v1';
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

export async function logoutPortalSession() {
  savePortalSession(null);
  _myItemsCache = { loaded: false, inquiries: [], quotes: [] };
  try {
    await fetch('/api/access', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
  } catch (e) { /* tiho */ }
  state.user = { role: 'upravitelj', name: 'Projektant' };
  closeCustomerPortalUI();
  syncRoleBodyClasses();
  applyPermissions();
  closePortalAuthModal();
  toast('Odjavljeni iz portala.');
}

export const ROKSAL_INSTALLERS = ['Igor Lozar', 'Marko', 'Matej', 'Tilen', 'Viktor'];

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
export function syncRoleBodyClasses() {
  if (typeof document === 'undefined') return;
  const role = state.user?.role || 'upravitelj';
  const sess = getPortalSession();
  const isMonter = role === 'monter' || sess?.portal === 'monter';
  const isStranka = sess?.portal === 'stranka';

  document.body.classList.toggle('role-monter', isMonter);
  document.body.classList.toggle('portal-monter', sess?.portal === 'monter');
  document.body.classList.toggle('portal-stranka', isStranka);
  document.body.classList.toggle('portal-pisarna', sess?.portal === 'pisarna');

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
      pBtn.textContent = '🔑 Dostopi (3)';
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

function renderPortalAuthBody() {
  const host = el('portal-auth-body');
  if (!host) return;
  const sess = getPortalSession();
  host.innerHTML = `
    <div class="pa-tabs" role="tablist" aria-label="Izbira dostopa">
      <button type="button" class="pa-tab ${_authTarget === 'stranka' ? 'active' : ''}" data-pa-tab="stranka">
        <b>🏠 Stranka</b><span>Izračun povpraševanja ali ogled ponudbe</span>
      </button>
      <button type="button" class="pa-tab ${_authTarget === 'monter' ? 'active' : ''}" data-pa-tab="monter">
        <b>🔧 Monter</b><span>Tehnični nalogi, meritve & razrez (brez cen)</span>
      </button>
      <button type="button" class="pa-tab ${_authTarget === 'pisarna' ? 'active' : ''}" data-pa-tab="pisarna">
        <b>🏢 Pisarna Kranj</b><span>Cenik, ponudbe, povpraševanja & nalogi</span>
      </button>
    </div>

    ${sess ? `<div class="pa-active-banner">
      <span>Trenutno prijavljeni: <b>${esc((sess.portal || '').toUpperCase())} – ${esc(sess.name || '')}</b>${sess.email ? ` <span class="muted">(${esc(sess.email)})</span>` : ''}</span>
      <button type="button" class="btn small" id="pa-logout-btn">Odjava</button>
    </div>` : ''}

    <div class="pa-sso-bar">
      <button type="button" class="btn google-sso-btn" id="pa-google-auto" data-google-target="${esc(_authTarget === 'stranka' ? 'stranka' : (_authTarget === 'monter' ? 'monter' : 'auto'))}">
        ${GOOGLE_G_SVG}
        <span>${_authTarget === 'stranka' ? 'Prijava stranke z Googlom (1-klik podatki & Moji projekti)' : (_authTarget === 'monter' ? 'Prijava monterja z Googlom na telefonu (30-dnevna seja)' : 'Prijava z Googlom · samodejna prepoznava (Pisarna / Monter / Stranka)')}</span>
      </button>
      <div class="muted" style="font-size:11.5px;margin-top:4px">
        Strežniški OAuth 2.0 + PKCE · ${_googleConfigured ? '<b>Google SSO aktiven</b>' : 'v produkciji nastavite <code>GOOGLE_CLIENT_ID</code> in <code>GOOGLE_CLIENT_SECRET</code>'}
      </div>
    </div>

    ${_authTarget === 'stranka' ? `
      <div class="pa-pane">
        <p style="margin:0 0 10px">Dobrodošli pri <b>Roksal d.o.o. – WoodCore® WPC</b> (15-letna garancija, salon Savska Loka 21, Kranj). <b>Konfigurator deluje takoj brez obvezne prijave:</b></p>
        <div class="pa-stranka-cards">
          <div class="pa-scard">
            <b>✨ Novo povpraševanje (brez registracije)</b>
            <p class="muted">Izrišite svojo WoodCore teraso, ograjo, pregradno steno ali napušč, izberite barvo in pošljite povpraševanje v salon Kranj.</p>
          </div>
          <div class="pa-scard">
            <b>📄 Že imate kodo ponudbe?</b>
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
        <p style="margin:0 0 10px">Na lastnem telefonu uporabite <b>Google prijavo zgoraj</b>, na skupni tablici v delavnici pa vnesite <b>4-mestni PIN</b> ali <b>št. delovnega naloga</b> (vse cene in ponudbe so strogo skrite):</p>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <label class="grow">PIN monterja (delavnica / teren)
            <input id="pa-secret-input" type="password" inputmode="numeric" autocomplete="off" placeholder="npr. 1010 (Igor), 2020 (Marko) …">
          </label>
          <label class="grow">Št. delovnega naloga (izbirno)
            <input id="pa-wo-code" placeholder="npr. DN-...">
          </label>
        </div>
        <p class="hint" style="margin:6px 0 0">Ekipa Roksal: Igor Lozar, Marko, Matej, Tilen, Viktor (PIN <code>INSTALLER_PINS</code> ali osebni Gmail <code>GOOGLE_INSTALLER_EMAILS</code>).</p>
        <div class="pa-err" id="pa-err" hidden></div>
        <div class="row right" style="margin-top:12px;gap:8px">
          <button type="button" class="btn" id="pa-cancel-btn">Prekliči</button>
          <button type="button" class="btn primary" id="portal-auth-submit">Prijava monterja →</button>
        </div>
      </div>
    ` : `
      <div class="pa-pane">
        <p style="margin:0 0 10px">Za osebno revizijsko sled uporabite <b>Google SSO prijavo zgoraj</b> (<code>GOOGLE_OFFICE_EMAILS</code>), ali vnesite rezervno <b>geslo Pisarne Roksal</b>:</p>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <label class="grow">Ime referenta / projektanta
            <input id="pa-office-name" value="${esc(sess?.portal === 'pisarna' ? sess.name : 'Irena – Pisarna Kranj')}">
          </label>
          <label class="grow">Rezervno geslo pisarne
            <input id="pa-secret-input" type="password" autocomplete="current-password" placeholder="Vnesite geslo pisarne">
          </label>
        </div>
        <p class="hint" style="margin:6px 0 0">Dovoljeni Google računi: <code>GOOGLE_OFFICE_EMAILS</code> · rezervno geslo: <code>OFFICE_PASSWORD</code> (demo: <code>roksal-kranj</code>).</p>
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
  enterOfficePortal({ name: officeName, token });
  closePortalAuthModal();
}

// ==================== 2. VSTOP V PISARNO ====================
export function enterOfficePortal({ name = 'Pisarna Kranj', email = '', sub = '', provider = 'password', token = '' } = {}) {
  savePortalSession({ portal: 'pisarna', role: 'pisarna', name, email, sub, provider, token, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  closeCustomerPortalUI();
  state.user = { role: 'upravitelj', name, ...(email ? { email, provider } : {}) };
  document.body.classList.remove('field-mode');
  syncRoleBodyClasses();
  applyPermissions();
  commit();
  document.querySelector('.tab-btn[data-tab="office"]')?.click();
  toast(`Prijavljeni v Pisarno (${name}${email ? ` · ${email}` : ''})`);
}

// ==================== 3. PORTAL MONTERJA (BREZ CEN + DELOVNI NALOGI + PRIMOPREDAJA) ====================
let _monterOrders = [];
let _activeWorkOrder = null;

export async function fetchWorkOrdersForInstaller(installerName = '') {
  let serverList = [];
  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: portalAuthHeaders(),
      body: JSON.stringify({ action: 'workorder.list', installer: installerName || 'vsi' }),
    });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j.workorders)) serverList = j.workorders;
    }
  } catch (e) { /* offline */ }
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

export async function enterInstallerPortal({ name = 'Igor Lozar', email = '', sub = '', provider = 'pin', token = '', woCode = '' } = {}) {
  savePortalSession({ portal: 'monter', role: 'monter', name, email, sub, provider, token, exp: Date.now() + 30 * 24 * 3600 * 1000 });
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
  document.querySelector('.tab-btn[data-tab="out"]')?.click();
  setTimeout(() => document.querySelector('.osub[data-o="ws"]')?.click(), 40);
  toast(`🔧 Prijavljen monter: ${name} (cene in ponudbe so skrite)`);
}

function renderMonterBar() {
  let bar = el('monter-portal-bar');
  const sess = getPortalSession();
  const show = sess?.portal === 'monter' || state.user?.role === 'monter';
  if (!show) {
    if (bar) bar.hidden = true;
    return;
  }
  if (!bar) {
    bar = document.createElement('section');
    bar.id = 'monter-portal-bar';
    bar.className = 'monter-portal-bar';
    bar.setAttribute('aria-label', 'Delovni pult monterja');
    const mainEl = document.querySelector('main');
    if (mainEl && mainEl.parentNode) mainEl.parentNode.insertBefore(bar, mainEl);
  }
  bar.hidden = false;
  const wo = _activeWorkOrder;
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
        <button type="button" class="btn small" data-mpb-nav="bom">📦 Količine</button>
        <button type="button" class="btn small" data-mpb-nav="ws">🪚 Razrez & QR</button>
        <button type="button" class="btn small" data-mpb-nav="qc">🛡 WoodCore kontrola</button>
        <button type="button" class="btn small mpb-handover-btn" id="mpb-open-handover">✅ Zaključi & podpiši prevzem</button>
        ${sess?.portal === 'monter' ? `<button type="button" class="btn small" id="mpb-switch-office" title="Zahteva geslo Pisarne">🔒 Preklop v Pisarno</button>` : ''}
      </div>
    </div>
    ${wo ? `<div class="mpb-wo-meta">
      <span><b>Nalog:</b> <code>${esc(wo.id)}</code></span>
      <span><b>Stranka:</b> ${esc(wo.customer || '—')}</span>
      <span><b>Lokacija:</b> ${esc(wo.location || '—')}</span>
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
      if (k === 'meas') {
        document.querySelector('.tab-btn[data-tab="measure"]')?.click();
      } else {
        document.querySelector('.tab-btn[data-tab="out"]')?.click();
        setTimeout(() => document.querySelector(`.osub[data-o="${k}"]`)?.click(), 30);
      }
    });
  });
  el('mpb-open-handover')?.addEventListener('click', openHandoverModal);
  el('mpb-switch-office')?.addEventListener('click', () => openPortalAuthModal('pisarna'));
}

// ---- Primopredajni zapisnik monterja (WoodCore garancijske kljukice + podpis stranke + fotka) ----
let _hoPhotoData = '';
function openHandoverModal() {
  const m = el('modal-handover');
  if (!m) return;
  _hoPhotoData = '';
  const wo = _activeWorkOrder;
  const host = el('handover-body');
  if (!host) return;
  host.innerHTML = `
    <p class="muted" style="margin-top:0">Pred podpisom stranke potrdite obvezne točke <b>15-letne garancije WoodCore®</b>. Zapisnik se brez cen pošlje naravnost v Pisarno Kranj.</p>
    <div class="ho-checks">
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Padec terase ≥ 1 % (1 cm/m) in odvodnjavanje preverjeno" checked> Padec terase ≥ 1 % (1 cm/m) in nemoteno odtekanje vode</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Pri prečnem padcu: čelni rez 5° + spodnje izvrtine Ø 4,2 mm na 50 mm od roba" checked> Čelni rez 5° + spodnje drenažne izvrtine Ø 4,2 mm v prekatih (kjer teče prečno)</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Notranje ALU ojačitve vstavljene (Romb/Kubo) in predvrtanje Ø 4,2–4,5 mm" checked> Vstavljene notranje ALU cevi (Romb/Kubo) in predvrtanje WPC Ø 4,2–4,5 mm</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Dilatacije upoštevane (reže 4–6 mm, stena ≥ 10 mm, temp. montaže ≥ +5 °C)" checked> Dilatacije upoštevane in temperatura ob montaži nad +5 °C</label>
      <label class="chk-inline"><input type="checkbox" class="ho-chk" value="Objekt očiščen in predan naročniku brez pripomb" checked> Objekt očiščen in predan naročniku (stranka seznanjena s 5–10 % posvetlitvijo v 1. letu)</label>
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
      <canvas id="ho-sig-canvas" width="520" height="130" style="width:100%;height:130px;border:1.5px dashed var(--v2-line,#cbd5e1);border-radius:8px;background:#fff;touch-action:none"></canvas>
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
      cv.onpointerdown = (e) => { drawing = true; hasSig = true; const p = pt(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
      cv.onpointermove = (e) => { if (!drawing) return; const p = pt(e); ctx.lineTo(p.x, p.y); ctx.stroke(); };
      cv.onpointerup = () => { drawing = false; };
      el('ho-sig-clear')?.addEventListener('click', () => { ctx.clearRect(0, 0, cv.width, cv.height); hasSig = false; });
    }
  }
  el('ho-photo')?.addEventListener('change', (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => { _hoPhotoData = String(rd.result || '').slice(0, 175000); };
    rd.readAsDataURL(f);
  });

  const submitBtn = el('ho-submit-btn');
  if (submitBtn) {
    submitBtn.onclick = async () => {
      const signerName = (el('ho-signer')?.value || '').trim();
      if (!signerName) { toast('Vpišite ime naročnika ob prevzemu.'); return; }
      const checklist = [...host.querySelectorAll('.ho-chk:checked')].map((c) => c.value);
      let sigData = '';
      try { if (hasSig && cv?.toDataURL) sigData = cv.toDataURL('image/png'); } catch (e) { /* jsdom */ }
      const sess = getPortalSession();
      const woId = _activeWorkOrder?.id || state.order?.workOrderId || ('DN-' + (state.order?.number || 'TEREN'));
      const report = {
        installer: sess?.name || state.user?.name || 'Monter',
        signerName,
        note: (el('ho-note')?.value || '').trim(),
        checklist,
        sigData,
        photoData: _hoPhotoData,
      };
      // Lokalni zapis + strežnik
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
      try {
        await fetch('/api/store', {
          method: 'POST',
          credentials: 'same-origin',
          headers: portalAuthHeaders(),
          body: JSON.stringify({ action: 'workorder.complete', id: woId, report }),
        });
      } catch (e) { /* offline – ostane v lokalni shrambi */ }
      state.order = state.order || {};
      state.order.assembly = 'zaključeno (' + report.installer + ')';
      commit();
      m.classList.remove('open');
      renderMonterBar();
      bus.emit('portal-data-change');
      toast(`✓ Primopredajni zapisnik ${woId} oddan v Pisarno!`);
    };
  }
}

// ---- Pisarna: izdaja delovnega naloga monterju (brez cen!) in branje povpraševanj ----
export async function issueInstallerWorkOrder({ installer, plannedDate, note }) {
  const cleanState = stripClientFinancials(JSON.parse(exportJSON()));
  const existingWoId = state.order?.workOrderId;
  const woId = (existingWoId && existingWoId.length >= 16) ? existingWoId : ('DN-' + csprngToken(8));
  const wo = stripClientFinancials({
    id: woId,
    installer: installer || ROKSAL_INSTALLERS[0],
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
  state.order = state.order || {};
  state.order.workOrderId = woId;
  state.order.installer = wo.installer;
  state.order.assembly = `dodeljeno: ${wo.installer}`;

  const list = readLsList(WO_LS_KEY);
  const idx = list.findIndex((x) => x.id === woId);
  if (idx >= 0) list[idx] = wo; else list.unshift(wo);
  writeLsList(WO_LS_KEY, list);

  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: portalAuthHeaders(),
      body: JSON.stringify({ action: 'workorder.save', workorder: wo }),
    });
    if (r.status === 401 || r.status === 403) {
      toast('Za strežniško izdajo delovnega naloga se prijavite v Pisarno (🔑 Dostopi).');
    }
  } catch (e) { /* lokalno shranjeno */ }
  commit();
  bus.emit('portal-data-change');
  return wo;
}

export async function listOfficeInquiries() {
  let srv = [];
  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: portalAuthHeaders(),
      body: JSON.stringify({ action: 'inquiry.list' }),
    });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j.inquiries)) srv = j.inquiries;
    }
  } catch (e) { /* tiho */ }
  const loc = readLsList(INQ_LS_KEY);
  const map = new Map();
  for (const x of [...loc, ...srv]) if (x && x.id) map.set(x.id, x);
  return [...map.values()].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function loadInquiryIntoStudio(inq) {
  if (!inq) return;
  state.project.name = `${inq.categoryLabel || 'WPC'} – ${inq.customerName}`;
  state.project.client = inq.customerName || '';
  state.project.clientEmail = inq.verifiedEmail || inq.email || '';
  state.project.location = inq.location || '';
  state.order = state.order || {};
  state.order.number = state.order.number || ('NAR-' + inq.id.replace(/^POV-/, ''));
  state.order.customer = inq.customerName || '';
  state.order.object = inq.location || '';
  state.order.phone = inq.phone || '';
  state.order.email = inq.email || '';
  state.order.notes = inq.note || '';

  const L = Number(inq.lengthMm) || 5000;
  const W = Number(inq.widthOrHeightMm) || 3000;
  const col = inq.wpcColor || 'amazon-wood';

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
    applyParamsToForm('wpcfence', {
      name: `${inq.categoryLabel || 'Ograja'} – ${inq.customerName}`,
      segments: [{ length: L, angle: 0, slope: 0 }],
      height: W,
      existingPosts: !!inq.existingPosts,
      postProfile: 'wc-alu-steber-60',
      postSpacingMax: 1800,
      boardProfile: inq.profileId || (isVert ? 'wc-polna-100' : 'wc-romb-67x26'),
      wpcColor: col,
      boardDir: isVert ? 'vertical' : 'horizontal',
      gap: inq.category === 'carport' ? 12 : 5,
      handrail: inq.category !== 'carport',
      handrailProfile: 'wc-rocaj-92x45',
    });
    generateFromForm('wpcfence');
  }

  // Označi povpraševanje kot prevzeto v obdelavo
  const loc = readLsList(INQ_LS_KEY);
  const hit = loc.find((x) => x.id === inq.id);
  if (hit) { hit.status = 'v obdelavi'; writeLsList(INQ_LS_KEY, loc); }
  fetch('/api/store', {
    method: 'POST',
    credentials: 'same-origin',
    headers: portalAuthHeaders(),
    body: JSON.stringify({ action: 'inquiry.status', id: inq.id, status: 'v obdelavi' }),
  }).catch(() => {});

  commit();
  toast(`Povpraševanje ${inq.id} (${inq.customerName}) preneseno v model in ponudbo!`);
}

// ==================== 4. PORTAL ZA STRANKO (Hitri WoodCore konfigurator + Ogled ponudbe) ====================
const CP_CATEGORIES = [
  { id: 'deck', label: 'Terasa WoodCore®', dim2: 'Širina terase (mm)', defL: 6000, defW: 3600, profiles: ['wc-klasik-4000', 'wc-rustic-4000'] },
  { id: 'fence-horiz', label: 'Prečna ograja', dim2: 'Višina ograje (mm)', defL: 7200, defW: 1200, profiles: ['wc-romb-67x26', 'wc-polna-128', 'wc-klasik-4000'] },
  { id: 'fence-vert', label: 'Pokončna ograja', dim2: 'Višina ograje (mm)', defL: 8000, defW: 1500, profiles: ['wc-polna-100', 'wc-polna-128'] },
  { id: 'carport', label: 'Zapiranje nadstreška / stena', dim2: 'Višina stene (mm)', defL: 4200, defW: 2200, profiles: ['wc-kubo-80x42', 'wc-romb-67x26'] },
  { id: 'soffit', label: 'WPC napušč / strop', dim2: 'Širina napušča (mm)', defL: 9000, defW: 900, profiles: ['wc-polna-100'] },
  { id: 'facade', label: 'Prezračevana fasada', dim2: 'Višina fasade (mm)', defL: 6000, defW: 2800, profiles: ['wc-romb-67x26', 'wc-kubo-80x42', 'wc-polna-100'] },
];

let _cpState = {
  tab: 'config', // 'config' | 'quote' | 'my'
  category: 'deck',
  profileId: 'wc-klasik-4000',
  wpcColor: 'amazon-wood',
  lengthMm: 6000,
  widthOrHeightMm: 3600,
  existingPosts: false,
  wantMontage: true,
  quoteCode: '',
  submittedInquiry: null,
  draftName: '',
  draftPhone: '',
  draftEmail: '',
  draftLoc: '',
  draftNote: '',
};

function saveCustomerDraft() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (el('cp-name')) _cpState.draftName = el('cp-name').value || _cpState.draftName;
    if (el('cp-phone')) _cpState.draftPhone = el('cp-phone').value || _cpState.draftPhone;
    if (el('cp-email')) _cpState.draftEmail = el('cp-email').value || _cpState.draftEmail;
    if (el('cp-loc')) _cpState.draftLoc = el('cp-loc').value || _cpState.draftLoc;
    if (el('cp-note')) _cpState.draftNote = el('cp-note').value || _cpState.draftNote;
    sessionStorage.setItem(CP_DRAFT_KEY, JSON.stringify(_cpState));
  } catch (e) { /* tiho */ }
}

function restoreCustomerDraft() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    const raw = sessionStorage.getItem(CP_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      Object.assign(_cpState, parsed);
    }
  } catch (e) { /* tiho */ }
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

export function enterCustomerPortal(quoteCode = '', { name = '', email = '', sub = '', provider = '' } = {}) {
  restoreCustomerDraft();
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
  if (quoteCode) {
    _cpState.tab = 'quote';
    _cpState.quoteCode = quoteCode;
  } else if (!_cpState.tab) {
    _cpState.tab = 'config';
  }
  syncRoleBodyClasses();
  openCustomerPortalUI();
  if (resolvedEmail) {
    fetchMyCustomerItems().then(() => { if (_cpState.tab === 'my') renderCustomerPortal(); });
  }
  if (quoteCode) {
    openQuoteByCodeOrToken(quoteCode);
  }
}

function openCustomerPortalUI() {
  let host = el('customer-portal');
  if (!host) return;
  host.hidden = false;
  document.querySelector('.topbar')?.setAttribute('inert', '');
  document.querySelector('main')?.setAttribute('inert', '');
  renderCustomerPortal();
}

export function closeCustomerPortalUI() {
  const host = el('customer-portal');
  if (host) host.hidden = true;
  if (el('customer-view')?.hidden !== false) {
    document.querySelector('.topbar')?.removeAttribute('inert');
    document.querySelector('main')?.removeAttribute('inert');
  }
}

function buildLiveWoodCoreSVG(st) {
  const col = woodcoreColorById(st.wpcColor);
  const L = Math.max(500, +st.lengthMm || 5000);
  const W = Math.max(400, +st.widthOrHeightMm || 3000);
  if (st.category === 'deck' || st.category === 'soffit') {
    const rows = 11;
    let rects = '';
    for (let i = 0; i < rows; i++) {
      const y = 26 + i * 16;
      const jointX = (i % 2 === 0 ? 0.64 : 0.36) * 340 + 30;
      const split = L > 4000;
      if (split) {
        rects += `<rect x="30" y="${y}" width="${jointX - 32}" height="13" rx="2" fill="${col.hex}" stroke="${col.grain}" stroke-width="0.8"/>`;
        rects += `<rect x="${jointX}" y="${y}" width="${370 - jointX}" height="13" rx="2" fill="${col.hex}" stroke="${col.grain}" stroke-width="0.8"/>`;
      } else {
        rects += `<rect x="30" y="${y}" width="340" height="13" rx="2" fill="${col.hex}" stroke="${col.grain}" stroke-width="0.8"/>`;
      }
    }
    return `<svg viewBox="0 0 400 225" width="100%" height="200" role="img" aria-label="Predogled WoodCore konstrukcije">
      <rect width="400" height="225" rx="12" fill="#0f172a"/>
      <rect x="24" y="20" width="352" height="184" rx="5" fill="#1e293b" stroke="#475569" stroke-width="1.5"/>
      ${rects}
      <text x="30" y="217" fill="#cbd5e1" font-size="11" font-family="system-ui,sans-serif">${(L / 1000).toFixed(2).replace('.', ',')} m × ${(W / 1000).toFixed(2).replace('.', ',')} m · ${esc(col.name)} · 15 let garancije</text>
    </svg>`;
  }
  const isVert = st.category === 'fence-vert' || st.category === 'carport' || st.profileId === 'wc-polna-100';
  const bays = Math.max(1, Math.min(5, Math.ceil(L / 1800)));
  const bayPx = 340 / bays;
  let slats = '';
  if (isVert) {
    const count = 24;
    for (let i = 0; i < count; i++) {
      const x = 32 + i * (336 / count);
      slats += `<rect x="${x.toFixed(1)}" y="34" width="${Math.max(5, 336 / count - 3).toFixed(1)}" height="148" rx="1.5" fill="${col.hex}" stroke="${col.grain}" stroke-width="0.7"/>`;
    }
  } else {
    const rows = 9;
    for (let r = 0; r < rows; r++) {
      slats += `<rect x="30" y="${36 + r * 16}" width="340" height="12.5" rx="1.5" fill="${col.hex}" stroke="${col.grain}" stroke-width="0.7"/>`;
    }
  }
  let postsSvg = '';
  for (let b = 0; b <= bays; b++) {
    const px = 27 + b * bayPx;
    postsSvg += `<rect x="${px.toFixed(1)}" y="28" width="8" height="162" rx="1.5" fill="${st.existingPosts ? '#64748b' : '#334155'}" stroke="#94a3b8" stroke-dasharray="${st.existingPosts ? '3,2' : 'none'}"/>`;
  }
  return `<svg viewBox="0 0 400 225" width="100%" height="200" role="img" aria-label="Predogled WoodCore ograje ali fasade">
    <rect width="400" height="225" rx="12" fill="#0f172a"/>
    <rect x="18" y="188" width="364" height="14" rx="3" fill="#334155"/>
    ${slats}
    ${postsSvg}
    <rect x="25" y="24" width="350" height="7" rx="2" fill="${col.grain}"/>
    <text x="26" y="216" fill="#cbd5e1" font-size="11" font-family="system-ui,sans-serif">${(L / 1000).toFixed(2).replace('.', ',')} m × ${(W / 1000).toFixed(2).replace('.', ',')} m · ${st.existingPosts ? 'obstoječi stebrički' : `${bays + 1} stebrov`} · ${esc(col.name)}</text>
  </svg>`;
}

function estimateCustomerPreview(st) {
  try {
    const L = Math.max(500, +st.lengthMm || 5000);
    const W = Math.max(400, +st.widthOrHeightMm || 3000);
    let gen;
    if (st.category === 'deck') {
      gen = deckGeometry({ length: L, width: W, boardProfile: st.profileId, joistProfile: 'wc-podlozna-40x30', gap: 5, stock: 4000, slopePct: 1.5 });
    } else if (st.category === 'facade' || st.category === 'soffit') {
      gen = facadeGeometry({ length: L, height: W, boardProfile: st.profileId, battenProfile: 'wc-macesen-40x60', gap: 5, vent: 25, counter: true });
    } else {
      const isVert = st.category === 'fence-vert' || st.category === 'carport' || st.profileId === 'wc-polna-100';
      gen = wpcFenceGeometry({
        segments: [{ length: L, angle: 0, slope: 0 }], height: W, existingPosts: st.existingPosts,
        postProfile: 'wc-alu-steber-60', postSpacingMax: 1800, boardProfile: st.profileId,
        boardDir: isVert ? 'vertical' : 'horizontal', gap: 5, handrail: st.category !== 'carport', handrailProfile: 'wc-rocaj-92x45',
      });
    }
    const est = estimateGenPrice(gen) || { total: 0 };
    const areaM2 = ((L / 1000) * (W / 1000)).toFixed(1).replace('.', ',');
    const low = Math.round(est.total * 0.95);
    const high = Math.round(est.total * 1.08);
    return { areaM2, low, high, boards: gen.summary?.boardPieces || 0 };
  } catch (e) {
    return { areaM2: '—', low: 0, high: 0, boards: 0 };
  }
}

async function openQuoteByCodeOrToken(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return false;
  // 1) Če je celoten URL ali #share= žeton
  const hashIdx = raw.indexOf('#share=');
  if (hashIdx >= 0) {
    const snap = decodeSharePayload(raw.slice(hashIdx + 7));
    if (snap && _openSharedQuoteCb) { _openSharedQuoteCb(snap); return true; }
  }
  const directDecode = decodeSharePayload(raw);
  if (directDecode && _openSharedQuoteCb) { _openSharedQuoteCb(directDecode); return true; }

  // 2) Strežnik /api/store?share=... ali lokalni predpomnilnik
  const cleanId = raw.replace(/^.*share=/, '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanId) {
    try {
      const r = await fetch('/api/store?share=' + encodeURIComponent(cleanId));
      if (r.ok) {
        const j = await r.json();
        if (j && j.share && _openSharedQuoteCb) { _openSharedQuoteCb(j.share); return true; }
      }
    } catch (e) { /* offline */ }
    const locSnap = readLocalShare(cleanId);
    if (locSnap && _openSharedQuoteCb) { _openSharedQuoteCb(locSnap); return true; }
  }
  const errEl = el('cp-quote-err');
  if (errEl) { errEl.textContent = 'Ponudbe s to kodo ni bilo mogoče najti. Preverite kodo ali uporabite celotno povezavo iz e-pošte / SMS-a.'; errEl.hidden = false; }
  return false;
}

function renderCustomerPortal() {
  const host = el('customer-portal');
  if (!host) return;
  const cat = CP_CATEGORIES.find((c) => c.id === _cpState.category) || CP_CATEGORIES[0];
  if (!cat.profiles.includes(_cpState.profileId)) _cpState.profileId = cat.profiles[0];
  const est = estimateCustomerPreview(_cpState);
  const col = woodcoreColorById(_cpState.wpcColor);
  const gIdent = getVerifiedGoogleIdentity();
  const prefillName = _cpState.draftName || gIdent?.name || '';
  const prefillEmail = gIdent?.email || _cpState.draftEmail || '';

  host.innerHTML = `
    <div class="cp-shell">
      <header class="cp-top">
        <div class="cp-brand">
          <span class="cp-logo">R</span>
          <div>
            <b>Roksal · WoodCore® WPC</b>
            <span>Salon Kranj (Savska Loka 21) · 15-letna garancija</span>
          </div>
        </div>
        <div class="cp-nav">
          <button type="button" class="cp-tab ${_cpState.tab === 'config' ? 'active' : ''}" data-cp-tab="config">✨ Izris & povpraševanje</button>
          <button type="button" class="cp-tab ${_cpState.tab === 'quote' ? 'active' : ''}" data-cp-tab="quote">📄 Moja ponudba (koda)</button>
          <button type="button" class="cp-tab ${_cpState.tab === 'my' ? 'active' : ''}" data-cp-tab="my">📁 Moji projekti${gIdent?.email ? ' ✓' : ''}</button>
          ${gIdent?.email ? `
            <span class="google-verified-pill" id="cp-header-user" title="Prijavljeni z Googlom">✓ ${esc(gIdent.email)}</span>
            <button type="button" class="btn small" id="cp-logout-btn">Odjava</button>
          ` : `
            <button type="button" class="btn small google-sso-btn" id="cp-header-google">${GOOGLE_G_SVG} <span>Prijava</span></button>
          `}
          <button type="button" class="btn small" id="cp-staff-login" title="Dostop za Pisarno ali Monterja">🔒 Osebje / Monter</button>
        </div>
      </header>

      <div class="cp-body">
        ${_cpState.tab === 'quote' ? `
          <div class="cp-quote-box">
            <h2>Odprite svojo osebno ponudbo in 3D prikaz</h2>
            <p class="muted">Vpišite kodo ponudbe ali prilepite povezavo, ki vam jo je poslala Pisarna Roksal Kranj. V pogledu lahko pregledate sestavo po plasteh, podpišete naročilo in poravnate arabo prek UPN QR ali Stripe.</p>
            <div class="row" style="gap:8px;max-width:560px;margin-top:12px">
              <label for="cp-quote-input" class="sr-only">Koda ponudbe ali povezava</label>
              <input id="cp-quote-input" class="grow" value="${esc(_cpState.quoteCode)}" placeholder="Koda ponudbe (npr. sh-...) ali povezava #share=..." aria-label="Koda ponudbe">
              <button type="button" class="btn primary" id="cp-open-quote-btn">Odpri ponudbo →</button>
            </div>
            <div class="pa-err" id="cp-quote-err" hidden style="max-width:560px;margin-top:10px"></div>
            <div class="cp-contact-strip" style="margin-top:22px">
              <span>📞 Terase: <a href="tel:064123020">064 123 020</a></span>
              <span>📞 Ograje & fasade (Irena): <a href="tel:064123030">064 123 030</a></span>
              <span>✉ <a href="mailto:info@roksal.com">info@roksal.com</a></span>
            </div>
          </div>
        ` : _cpState.tab === 'my' ? `
          <div class="cp-quote-box" id="cp-my-box">
            <h2>Moja povpraševanja, ponudbe in 15-letna garancija WoodCore®</h2>
            ${!gIdent?.email ? `
              <p class="muted">Za pregled vseh svojih oddanih povpraševanj, aktivnih ponudb in podpisanih naročil se prijavite z istim Google računom, s katerim ste oddali povpraševanje ali podpisali ponudbo.</p>
              <div style="margin-top:14px">
                <button type="button" class="btn google-sso-btn" id="cp-my-google-btn">${GOOGLE_G_SVG} <span>Prijava z Googlom za ogled mojih projektov</span></button>
              </div>
            ` : `
              <p class="muted">Prikazani so projekti, povezani z vašim preverjenim računom <b>${esc(gIdent.email)}</b>.</p>
              <h3 style="margin:14px 0 6px;font-size:15px">📄 Moje osebne ponudbe (${_myItemsCache.quotes.length})</h3>
              ${_myItemsCache.quotes.length ? _myItemsCache.quotes.map((q) => `
                <div class="office-inq-row" style="margin-bottom:8px">
                  <div>
                    <b>${esc(q.projectName)}</b> · <code>${esc(q.shareId)}</code> · <span class="wc-status-pill ${q.status === 'paid' || q.status === 'signed' ? 'ok' : 'warn'}">${esc(q.status)}</span>
                  </div>
                  <button type="button" class="btn small" data-open-my-quote="${esc(q.shareId)}">Odpri ponudbo →</button>
                </div>
              `).join('') : '<div class="muted" style="font-size:13px">Ni še povezanih ponudb za ta e-naslov.</div>'}

              <h3 style="margin:18px 0 6px;font-size:15px">📩 Oddana povpraševanja (${_myItemsCache.inquiries.length})</h3>
              ${_myItemsCache.inquiries.length ? _myItemsCache.inquiries.map((inq) => `
                <div class="office-inq-row" style="margin-bottom:8px">
                  <div>
                    <b><code>${esc(inq.id)}</code> · ${esc(inq.categoryLabel || inq.category)}</b> · <span class="wc-status-pill ${inq.status === 'novo' ? 'warn' : 'ok'}">${esc(inq.status || 'novo')}</span>
                    <div class="muted">${Math.round(inq.lengthMm)} × ${Math.round(inq.widthOrHeightMm)} mm · barva: <b>${esc(inq.wpcColor)}</b></div>
                  </div>
                </div>
              `).join('') : '<div class="muted" style="font-size:13px">Še nimate oddanih povpraševanj.</div>'}
            `}
          </div>
        ` : `
          <div class="cp-grid">
            <div class="cp-form-card">
              <h2>Hitri izris in povpraševanje WoodCore®</h2>
              <p class="muted" style="margin-top:0">Izberite vrsto konstrukcije, mere in barvo. Vaš izris s točnimi merami prejme direktno naša pisarna v Kranju za pripravo uradne ponudbe.</p>

              <div class="cp-cats" role="radiogroup" aria-label="Vrsta konstrukcije">
                ${CP_CATEGORIES.map((c) => `<button type="button" class="cp-cat-btn ${c.id === _cpState.category ? 'active' : ''}" data-cp-cat="${c.id}">${esc(c.label)}</button>`).join('')}
              </div>

              <div class="row" style="gap:10px;margin-top:10px;flex-wrap:wrap">
                <label class="grow">Dolžina (mm)
                  <input id="cp-len" type="number" min="500" max="50000" step="100" value="${_cpState.lengthMm}">
                </label>
                <label class="grow">${esc(cat.dim2)}
                  <input id="cp-dim2" type="number" min="300" max="15000" step="50" value="${_cpState.widthOrHeightMm}">
                </label>
              </div>

              <div class="row" style="gap:10px;margin-top:10px;flex-wrap:wrap">
                <label class="grow">WoodCore® profil
                  <select id="cp-profile">
                    ${cat.profiles.map((pid) => {
                      const p = profileById(pid) || { name: pid };
                      return `<option value="${esc(pid)}" ${pid === _cpState.profileId ? 'selected' : ''}>${esc(p.name)}</option>`;
                    }).join('')}
                  </select>
                </label>
              </div>

              <div style="margin-top:10px">
                <span style="font-size:12.5px;font-weight:600;display:block;margin-bottom:6px">Barvni odtenek WoodCore®: <b>${esc(col.name)}</b></span>
                <div class="cp-swatches">
                  ${WOODCORE_COLORS.map((c) => `<button type="button" class="cp-swatch ${c.id === _cpState.wpcColor ? 'active' : ''}" data-cp-col="${c.id}" title="${esc(c.name)} – ${esc(c.note)}" style="background:${c.hex}" aria-label="${esc(c.name)}"></button>`).join('')}
                </div>
              </div>

              <div class="row" style="gap:14px;margin-top:10px;flex-wrap:wrap">
                ${_cpState.category.startsWith('fence') || _cpState.category === 'carport' ? `
                  <label class="chk-inline"><input type="checkbox" id="cp-existing-posts" ${_cpState.existingPosts ? 'checked' : ''}> Imam že obstoječe stebričke (samo menjava desk)</label>
                ` : ''}
                <label class="chk-inline"><input type="checkbox" id="cp-want-montage" ${_cpState.wantMontage ? 'checked' : ''}> Želim ponudbo z montažo Roksal</label>
              </div>

              <hr style="border:none;border-top:1px solid var(--v2-line,#e2e8f0);margin:14px 0">
              <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap">
                <b style="font-size:13px">Kam vam pošljemo uradno ponudbo?</b>
                ${gIdent?.email
                  ? `<span class="google-verified-pill" id="cp-google-pill">✓ Preverjen Google račun: <b>${esc(gIdent.email)}</b></span>`
                  : `<button type="button" class="btn small google-sso-btn" id="cp-google-fill">${GOOGLE_G_SVG} <span>Izpolni z Googlom (1 klik)</span></button>`}
              </div>
              <div class="row" style="gap:10px;flex-wrap:wrap">
                <label class="grow">Ime in priimek * <input id="cp-name" value="${esc(prefillName)}" placeholder="npr. Maja Novak"></label>
                <label class="grow">Telefon * <input id="cp-phone" type="tel" value="${esc(_cpState.draftPhone)}" placeholder="npr. 041 123 456"></label>
              </div>
              <div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">
                <label class="grow">E-pošta <input id="cp-email" type="email" value="${esc(prefillEmail)}" ${gIdent?.email ? 'readonly' : ''} placeholder="ime@primer.si"></label>
                <label class="grow">Kraj objekta <input id="cp-loc" value="${esc(_cpState.draftLoc)}" placeholder="npr. Kranj / Ljubljana"></label>
              </div>
              <label style="display:block;margin-top:8px">Opomba ali želje (izbirno)
                <textarea id="cp-note" rows="2" placeholder="npr. Podlaga je betonska plošča, dostop z dvorišča ...">${esc(_cpState.draftNote)}</textarea>
              </label>
              <div class="pa-err" id="cp-err" hidden style="margin-top:8px"></div>
              <div class="row" style="margin-top:12px;justify-content:flex-end">
                <button type="button" class="btn primary big" id="cp-submit-inq">📩 Pošlji povpraševanje v salon Kranj</button>
              </div>
              ${_cpState.submittedInquiry ? `<div class="cp-success-box" id="cp-success-box">
                <b>✓ Povpraševanje ${_cpState.submittedInquiry.id} je oddano v Pisarno Roksal!</b>
                <div>Hvala, ${esc(_cpState.submittedInquiry.customerName)}. Naša ekipa v Kranju bo pregledala vaš izris in vas kontaktirala s ponudbo.</div>
              </div>` : ''}
            </div>

            <div class="cp-preview-card">
              <h3>Živi predogled konstrukcije</h3>
              ${buildLiveWoodCoreSVG(_cpState)}
              <div class="cp-kpis">
                <div><span>Površina / obseg</span><b>${est.areaM2} m²</b></div>
                <div><span>Št. WoodCore desk</span><b>${est.boards} kos</b></div>
                <div><span>Okvirni material z DDV</span><b>${est.low}–${est.high} €</b></div>
              </div>
              <ul class="cp-perks">
                <li>✓ <b>15-letna garancija WoodCore®</b> (60 % bambusova vlakna + 30 % HDPE, brez trščic in barvanja)</li>
                <li>✓ Optimalen izkoristek palic <b>4,0 m + 2,2 m</b> (terase) oz. <b>5,8 m</b> z notranjo ALU ojačitvijo (Romb / Kubo)</li>
                <li>✓ Ogled vzorcev v živo: <b>Savska Loka 21, 4000 Kranj</b> · Terase <b>064 123 020</b> · Ograje/fasade <b>064 123 030</b></li>
              </ul>
            </div>
          </div>
        `}
      </div>
    </div>`;

  // Vezava dogodkov
  host.querySelectorAll('[data-cp-tab]').forEach((b) => b.addEventListener('click', () => {
    saveCustomerDraft();
    _cpState.tab = b.dataset.cpTab;
    if (_cpState.tab === 'my' && gIdent?.email) {
      fetchMyCustomerItems().then(() => renderCustomerPortal());
    }
    renderCustomerPortal();
  }));
  el('cp-staff-login')?.addEventListener('click', () => openPortalAuthModal('pisarna'));
  el('cp-logout-btn')?.addEventListener('click', () => logoutPortalSession());
  el('cp-header-google')?.addEventListener('click', () => startGoogleOAuth('stranka', '/?portal=stranka'));
  el('cp-google-fill')?.addEventListener('click', () => startGoogleOAuth('stranka', '/?portal=stranka'));
  el('cp-my-google-btn')?.addEventListener('click', () => {
    _cpState.tab = 'my';
    saveCustomerDraft();
    startGoogleOAuth('stranka', '/?portal=stranka');
  });
  host.querySelectorAll('[data-open-my-quote]').forEach((b) => b.addEventListener('click', () => {
    openQuoteByCodeOrToken(b.dataset.openMyQuote);
  }));
  el('cp-open-quote-btn')?.addEventListener('click', () => openQuoteByCodeOrToken(el('cp-quote-input')?.value || ''));

  host.querySelectorAll('[data-cp-cat]').forEach((b) => b.addEventListener('click', () => {
    saveCustomerDraft();
    const next = CP_CATEGORIES.find((c) => c.id === b.dataset.cpCat);
    if (!next) return;
    _cpState.category = next.id;
    _cpState.lengthMm = next.defL;
    _cpState.widthOrHeightMm = next.defW;
    _cpState.profileId = next.profiles[0];
    renderCustomerPortal();
  }));
  host.querySelectorAll('[data-cp-col]').forEach((b) => b.addEventListener('click', () => {
    saveCustomerDraft();
    _cpState.wpcColor = b.dataset.cpCol;
    renderCustomerPortal();
  }));
  el('cp-len')?.addEventListener('change', (e) => { saveCustomerDraft(); _cpState.lengthMm = Math.max(500, +e.target.value || 5000); renderCustomerPortal(); });
  el('cp-dim2')?.addEventListener('change', (e) => { saveCustomerDraft(); _cpState.widthOrHeightMm = Math.max(300, +e.target.value || 1500); renderCustomerPortal(); });
  el('cp-profile')?.addEventListener('change', (e) => { saveCustomerDraft(); _cpState.profileId = e.target.value; renderCustomerPortal(); });
  el('cp-existing-posts')?.addEventListener('change', (e) => { saveCustomerDraft(); _cpState.existingPosts = !!e.target.checked; renderCustomerPortal(); });
  el('cp-want-montage')?.addEventListener('change', (e) => { _cpState.wantMontage = !!e.target.checked; saveCustomerDraft(); });

  el('cp-submit-inq')?.addEventListener('click', async () => {
    const customerName = (el('cp-name')?.value || '').trim();
    const phone = (el('cp-phone')?.value || '').trim();
    const errEl = el('cp-err');
    if (!customerName || !phone) {
      if (errEl) { errEl.textContent = 'Prosimo, vpišite svoje ime in telefonsko številko.'; errEl.hidden = false; }
      return;
    }
    if (errEl) errEl.hidden = true;
    saveCustomerDraft();
    const inquiry = {
      id: 'POV-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
      createdAt: new Date().toISOString(),
      status: 'novo',
      customerName,
      phone,
      email: gIdent?.email || (el('cp-email')?.value || '').trim(),
      verifiedEmail: gIdent?.email || '',
      authProvider: gIdent?.email ? 'google' : '',
      location: (el('cp-loc')?.value || '').trim(),
      note: (el('cp-note')?.value || '').trim(),
      category: _cpState.category,
      categoryLabel: cat.label,
      profileId: _cpState.profileId,
      wpcColor: _cpState.wpcColor,
      lengthMm: _cpState.lengthMm,
      widthOrHeightMm: _cpState.widthOrHeightMm,
      existingPosts: _cpState.existingPosts,
      wantMontage: _cpState.wantMontage,
    };
    const list = readLsList(INQ_LS_KEY);
    list.unshift(inquiry);
    writeLsList(INQ_LS_KEY, list);
    try {
      const r = await fetch('/api/store', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inquiry.submit', inquiry }),
      });
      if (r.ok) {
        const j = await r.json();
        if (j && j.inquiry) Object.assign(inquiry, j.inquiry);
      }
    } catch (e) { /* shranjeno lokalno */ }
    _cpState.submittedInquiry = inquiry;
    if (gIdent?.email) fetchMyCustomerItems();
    bus.emit('portal-data-change');
    renderCustomerPortal();
  });
}

const OAUTH_ERR_MESSAGES = {
  google_not_configured: 'Google OAuth v okolju še ni nastavljen (vpišite GOOGLE_CLIENT_ID in GOOGLE_CLIENT_SECRET v .env / Vercel). Uporabite PIN ali geslo.',
  office_not_authorized: 'Ta Google račun ni uvrščen na seznam pooblaščenih e-naslovov Pisarne (GOOGLE_OFFICE_EMAILS).',
  installer_not_authorized: 'Ta Google račun ni uvrščen na seznam monterjev (GOOGLE_INSTALLER_EMAILS). Uporabite svoj 4-mestni PIN.',
  unverified_email: 'Google račun nima potrjenega e-poštnega naslova.',
  invalid_state: 'Seja prijave je potekla – poskusite znova.',
  access_denied: 'Prijava z Googlom je bila preklicana ali pa račun ni med Test users.',
};

async function syncServerAccessSession({ oauthOk = '', oauthErr = '', oauthEmail = '' } = {}) {
  if (typeof fetch === 'undefined') return;
  try {
    const r = await fetch('/api/access', { credentials: 'same-origin' });
    if (!r.ok) return;
    const j = await r.json().catch(() => ({}));
    _googleConfigured = !!j.googleConfigured;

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
      return;
    }

    if (srvSess.role === 'monter') {
      document.getElementById('welcome-overlay')?.remove();
      await enterInstallerPortal({
        name: srvSess.name || 'Monter',
        email: srvSess.email || '',
        sub: srvSess.sub || '',
        provider: srvSess.provider || 'google',
      });
      return;
    }
    if (srvSess.role === 'pisarna' && (oauthOk === 'pisarna' || srvSess.provider === 'google')) {
      document.getElementById('welcome-overlay')?.remove();
      enterOfficePortal({
        name: srvSess.name || 'Pisarna Kranj',
        email: srvSess.email || '',
        sub: srvSess.sub || '',
        provider: srvSess.provider || 'google',
      });
      return;
    }
    if (srvSess.role === 'stranka') {
      document.getElementById('welcome-overlay')?.remove();
      enterCustomerPortal('', {
        name: srvSess.name || 'Stranka',
        email: srvSess.email || '',
        sub: srvSess.sub || '',
        provider: srvSess.provider || 'google',
      });
    }
  } catch (e) { /* lokalno brez strežnika */ }
}

// ==================== 5. ZAGON IN URL USMERJANJE ====================
export function initPortals() {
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

  bus.on('change', () => syncRoleBodyClasses());

  let oauthOk = '';
  let oauthErr = '';
  let oauthEmail = '';

  // Preveri neposredne vstopne URL-je (?portal=stranka|monter|pisarna, ?oauth_ok=..., ali #nalog=DN-...)
  if (typeof location !== 'undefined') {
    const sp = typeof URLSearchParams !== 'undefined' ? new URLSearchParams(location.search || '') : null;
    const portalParam = sp ? (sp.get('portal') || '').toLowerCase() : '';
    const nalogParam = sp ? (sp.get('nalog') || '') : '';
    oauthOk = sp ? (sp.get('oauth_ok') || '').toLowerCase() : '';
    oauthErr = sp ? (sp.get('oauth_err') || '') : '';
    oauthEmail = sp ? (sp.get('oauth_email') || '') : '';
    const hash = location.hash || '';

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
      document.getElementById('welcome-overlay')?.remove();
      savePortalSession({ portal: 'monter', role: 'monter', name: 'Monter', provider: 'google', exp: Date.now() + 12 * 3600 * 1000 });
      state.user = { role: 'monter', name: 'Monter', sessionLocked: true };
      syncRoleBodyClasses();
      applyPermissions();
    }

    if (hash.startsWith('#nalog=') || nalogParam) {
      const woCode = nalogParam || decodeURIComponent(hash.slice('#nalog='.length));
      document.getElementById('welcome-overlay')?.remove();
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
    if (portalParam === 'stranka' || hash === '#portal=stranka' || oauthOk === 'stranka') {
      document.getElementById('welcome-overlay')?.remove();
      enterCustomerPortal('');
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (portalParam === 'monter' || hash === '#portal=monter') {
      document.getElementById('welcome-overlay')?.remove();
      openPortalAuthModal('monter');
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
    if (portalParam === 'pisarna' || hash === '#portal=pisarna') {
      document.getElementById('welcome-overlay')?.remove();
      openPortalAuthModal('pisarna');
      syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
      return;
    }
  }

  // Če že obstaja aktivna zaklenjena seja v sessionStorage (npr. osvežitev strani monterja ali stranke)
  const existing = getPortalSession();
  if (existing?.portal === 'stranka' && !(location.hash || '').startsWith('#share=')) {
    openCustomerPortalUI();
  } else if (existing?.portal === 'monter') {
    state.user = { role: 'monter', name: existing.name || 'Monter', sessionLocked: true };
    fetchWorkOrdersForInstaller(existing.name || '').then(() => syncRoleBodyClasses());
  }
  syncRoleBodyClasses();
  syncServerAccessSession({ oauthOk, oauthErr, oauthEmail });
}
