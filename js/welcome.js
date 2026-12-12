// Pozdravni zaslon (prva izkušnja) po vzoru najboljših orodij (Trex Deck Designer,
// Simpson Strong-Tie Fence Planner, 360Configurator): en zaslon z vrednostno
// ponudbo, OČITNIMI akcijami (čarovnik / demo / predloge / voden ogled) in
// gumbom za preskok. Uporabniku, ki se vrača, ponudi nadaljevanje dela.
import { state, bus } from './state.js';
import { t } from './i18n.js';
import { PHOTO_CARDS } from './wizard.js';

const SEEN_KEY = 'roksal-welcome-seen';

export function welcomeSeen() {
  try { return typeof localStorage !== 'undefined' && !!localStorage.getItem(SEEN_KEY); } catch (e) { return true; }
}
function markSeen() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* tiho */ }
}

// Portal/direct-route transitions dismiss onboarding deliberately; persist that dismissal
// so reinitializing the welcome module after a role switch cannot resurrect the overlay.
export function dismissWelcomeOverlay() {
  markSeen();
  if (typeof document !== 'undefined') document.getElementById('welcome-overlay')?.remove();
}

const ICONS = {
  wand: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M15 4V2M15 10V8M8 5h2M20 5h2M18.5 7.5 20 9M18.5 2.5 20 1M3 21l9-9M12.5 8.5l3 3"/></svg>',
  cube: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M12 12l9-5M12 12v10M12 12 3 7"/></svg>',
  layers: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2l10 6-10 6L2 8z"/><path d="M2 14l10 6 10-6"/></svg>',
  doc: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>',
  spark: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2l2.2 6.2L20 10l-5.8 1.8L12 18l-2.2-6.2L4 10l5.8-1.8z"/><path d="M19 15l.9 2.6L22 18.5l-2.1.9L19 22l-.9-2.6L16 18.5l2.1-.9z"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z"/></svg>',
};

const STYLE = `
#welcome-overlay{position:fixed;inset:0;z-index:220;display:flex;align-items:center;justify-content:center;
  background:rgba(12,18,32,.62);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);padding:18px}
#welcome-overlay .w-card{position:relative;background:var(--v2-surface,#fff);color:var(--v2-ink,#17202e);border:1px solid var(--v2-line,#e4e8f0);border-radius:18px;max-width:860px;width:100%;
  box-shadow:0 24px 80px rgba(2,8,23,.42);overflow:hidden;animation:wIn .35s ease}
body.theme-dark #welcome-overlay .w-card{background:#171e2e;color:#f1f5f9;border-color:#2d3a52}
@keyframes wIn{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:none}}
#welcome-overlay .w-close{position:absolute;top:14px;right:14px;width:36px;height:36px;min-width:36px;min-height:36px;border-radius:10px;
  border:1px solid var(--v2-line,#e4e8f0);background:var(--v2-surface-2,#f4f6fb);color:inherit;font-size:16px;font-weight:700;
  display:inline-flex;align-items:center;justify-content:center;cursor:pointer;opacity:.85}
body.theme-dark #welcome-overlay .w-close{background:#243047;border-color:#354258;color:#f1f5f9}
#welcome-overlay .w-close:hover{opacity:1;border-color:#2563eb}
#welcome-overlay .w-head{padding:26px 56px 10px 30px}
#welcome-overlay .w-badge{display:inline-flex;align-items:center;gap:10px;font-size:12px;letter-spacing:.8px;
  text-transform:uppercase;opacity:.78}
#welcome-overlay .w-logo{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#2563eb,#7c3aed);
  color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px}
#welcome-overlay h1{margin:12px 0 6px;font-size:26px;line-height:1.2;color:inherit}
#welcome-overlay .w-sub{margin:0;font-size:14.5px;opacity:.86;line-height:1.55;color:inherit}
#welcome-overlay .w-vals{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;padding:18px 30px 4px}
#welcome-overlay .w-val{display:flex;gap:11px;align-items:flex-start;background:var(--v2-surface-2,#f4f6fb);border:1px solid var(--v2-line,#e4e8f0);
  border-radius:12px;padding:11px 13px;font-size:12.5px;line-height:1.5;color:inherit}
body.theme-dark #welcome-overlay .w-val{background:#20293c;border-color:#354258;color:#e2e8f0}
#welcome-overlay .w-val svg{flex:none;margin-top:1px;color:#3b82f6}
#welcome-overlay .w-val b{display:block;font-size:13px}
#welcome-overlay .w-ctas{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;padding:12px 30px 8px}
#welcome-overlay .w-photo-strip{padding:12px 30px 2px}
#welcome-overlay .w-photo-label{font-size:12.5px;font-weight:700;margin-bottom:8px;opacity:.9}
#welcome-overlay .w-photo-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
#welcome-overlay .w-photo-card{border:1.5px solid var(--v2-line,#e4e8f0);background:var(--v2-surface-2,#f8fafc);border-radius:11px;padding:6px;text-align:left;cursor:pointer;color:inherit;transition:.15s}
body.theme-dark #welcome-overlay .w-photo-card{background:#20293c;border-color:#354258;color:#f1f5f9}
#welcome-overlay .w-photo-card:hover{border-color:#2563eb;transform:translateY(-2px)}
#welcome-overlay .w-photo-card svg{display:block;border-radius:7px;height:66px}
#welcome-overlay .w-photo-card b{display:block;font-size:12.5px;margin-top:5px}
#welcome-overlay .w-photo-card span{display:block;font-size:11px;opacity:.78;line-height:1.3}
@media (max-width:640px){#welcome-overlay .w-photo-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  #welcome-overlay .w-photo-strip{padding-left:18px;padding-right:18px}}
#welcome-overlay .w-cta{display:flex;align-items:center;gap:11px;padding:14px 15px;border-radius:13px;border:1.5px solid var(--v2-line,#e4e8f0);
  background:var(--v2-surface,#fff);cursor:pointer;font-size:13.5px;font-weight:600;text-align:left;color:inherit;transition:.16s}
body.theme-dark #welcome-overlay .w-cta:not(.primary){background:#20293c;border-color:#354258;color:#f1f5f9}
#welcome-overlay .w-cta:hover{border-color:#2563eb;transform:translateY(-2px);box-shadow:0 8px 22px rgba(37,99,235,.18)}
#welcome-overlay .w-cta.primary{background:linear-gradient(135deg,#2563eb,#4f46e5);border-color:transparent;color:#fff}
#welcome-overlay .w-cta .w-cta-sub{display:block;font-weight:400;font-size:11.5px;opacity:.82;margin-top:2px}
#welcome-overlay .w-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
  padding:12px 30px 22px;font-size:11.5px;opacity:.78}
#welcome-overlay .w-skip{background:none;border:none;color:inherit;cursor:pointer;font-size:12.5px;text-decoration:underline;opacity:.9}
#welcome-overlay .w-portals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;padding:10px 30px 4px}
#welcome-overlay .w-portal-btn{border:1.5px solid var(--v2-line,#e4e8f0);background:var(--v2-surface-2,#f8fafc);border-radius:12px;padding:10px 12px;text-align:left;cursor:pointer;color:inherit;transition:.15s}
#welcome-overlay .w-portal-btn.w-portal-hero{border:2px solid #b45309;background:#fffbeb;color:#0f172a}
body.theme-dark #welcome-overlay .w-portal-btn{background:#20293c;border-color:#354258;color:#f1f5f9}
body.theme-dark #welcome-overlay .w-portal-btn.w-portal-hero{background:#20293c;border-color:#f59e0b;color:#f8fafc}
#welcome-overlay .w-portal-btn:hover{border-color:#2563eb;transform:translateY(-2px);box-shadow:0 8px 20px rgba(37,99,235,.15)}
#welcome-overlay .w-portal-btn b{display:block;font-size:13px;margin-bottom:2px}
#welcome-overlay .w-portal-btn span{display:block;font-size:11px;opacity:.8;line-height:1.35}
@media (max-width:640px){#welcome-overlay .w-portals{grid-template-columns:1fr;padding-left:18px;padding-right:18px}}
@media (max-width:640px){#welcome-overlay h1{font-size:20px}#welcome-overlay .w-head{padding:20px 54px 8px 18px}
  #welcome-overlay .w-vals,#welcome-overlay .w-ctas,#welcome-overlay .w-foot{padding-left:18px;padding-right:18px}
  #welcome-overlay .w-close{width:44px;height:44px;top:10px;right:10px}}
`;

export function showWelcome(force = false) {
  if (typeof document === 'undefined') return false;
  if (!force && welcomeSeen()) return false;
  document.getElementById('welcome-overlay')?.remove();
  // vračajoči uporabnik = že videl zaslon IN ima vsebino; prvi obisk je vedno "hitri začetek"
  const returning = welcomeSeen() && !!(state.project && state.project.number && (state.views || []).some(v => (v.entities || []).length));
  const wrap = document.createElement('div');
  wrap.id = 'welcome-overlay';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', 'Dobrodošli');
  wrap.innerHTML = `<style>${STYLE}</style>
  <div class="w-card">
    <button type="button" class="w-close" data-w="skip" aria-label="Zapri uvodno okno" title="Zapri (Esc)">✕</button>
    <div class="w-head">
      <div class="w-badge"><span class="w-logo">R</span> Roksal WPC Studio</div>
      <h1>${t('welcome.title')}</h1>
      <p class="w-sub">Ograje · terase · stopnice · fasade. Parametrični model nariše 2D tehnične risbe, zgradi 3D,
      izračuna kosovnico in razrez ter pripravi dokumentacijo, ponudbo in BIM izvoz – vse v brskalniku.</p>
    </div>
    <div class="w-vals">
      <div class="w-val">${ICONS.cube}<div><b>En model, vsi izhodi</b>2D risbe, 3D, kosovnica in razrez (WoodCore® 4,0 + 2,2 m / 5,8 m) se posodobijo skupaj.</div></div>
      <div class="w-val">${ICONS.doc}<div><b>Ponudba in potrditev naročila</b>Povezava na telefon: sestav po plasteh, strankina potrditev in podatki za plačilo prek UPN QR / Stripe.</div></div>
      <div class="w-val">${ICONS.spark}<div><b>AI asistent SOMA</b>Predlaga parametre, izvaja ukaze v vmesniku in pojasnjuje.</div></div>
    </div>
    <div class="w-portals" aria-label="Ločeni dostopi za Stranko, Monterja in Pisarno">
      <button type="button" class="w-portal-btn w-portal-hero" data-portal-entry="stranka">
        <b>🏠 Konfigurator za stranke · brezplačna ponudba & vzorec</b>
        <span>Konfigurator za L/U oblike, WoodCore® barve in vrata · 15 let garancije · več kot 9.000 zadovoljnih strank</span>
      </button>
      <button type="button" class="w-portal-btn" data-portal-entry="monter">
        <b>🔧 Vstop za monterja (PIN)</b>
        <span>Dodeljeni nalogi, meritve, razrez z QR nalepkami in primopredaja (brez cen)</span>
      </button>
      <button type="button" class="w-portal-btn" data-portal-entry="pisarna">
        <b>🏢 Pisarna Kranj (geslo)</b>
        <span>Cenik, nabiralnik povpraševanj strank, ponudbe in dodeljevanje monterjev</span>
      </button>
    </div>
    <div class="w-photo-strip">
      <div class="w-photo-label">Kaj želite načrtovati? (kliknite sliko za neposreden začetek)</div>
      <div class="w-photo-grid">
        ${PHOTO_CARDS.map(c => `<button type="button" class="w-photo-card" data-w-kind="${c.sub}">
          ${c.svg}
          <b>${c.title}</b>
          <span>${c.desc}</span>
        </button>`).join('')}
      </div>
    </div>
    <div class="w-ctas">
      ${returning
        ? `<button class="w-cta primary" data-w="continue">${ICONS.play}<span>Nadaljuj delo<span class="w-cta-sub">${String(state.project?.name || 'odprt projekt').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span></span></button>
           <button class="w-cta" data-w="wizard">${ICONS.wand}<span>Nov projekt<span class="w-cta-sub">čarovnik po korakih 1–5</span></span></button>`
        : `<button class="w-cta primary" data-w="wizard">${ICONS.wand}<span>${t('welcome.cta')}<span class="w-cta-sub">čarovnik po korakih 1–5 do prve risbe</span></span></button>`}
    </div>
    <p class="w-alt" style="margin:2px 30px 0;font-size:12.5px;opacity:.8">${t('welcome.alt')}:
      <button class="w-skip" data-w="demo">Demo projekt</button> ·
      <button class="w-skip" data-w="templates">Predloge</button> ·
      <button class="w-skip" data-w="tour">Voden ogled</button></p>
    <div class="w-foot">
      <span>Deluje v brskalniku · podatki ostanejo na vaši napravi · izvoz PDF/Excel/DXF/IFC/BCF/GLB ·
        <button class="w-skip" data-w="pravno" style="font-size:11.5px">Pogoji in zasebnost</button></span>
      <button class="w-skip" data-w="skip">Preskoči in razišči sam</button>
    </div>
  </div>`;
  document.body.appendChild(wrap);

  const close = () => { markSeen(); wrap.remove(); bus.emit('welcome-closed'); };
  wrap.addEventListener('click', (ev) => {
    const portalBtn = ev.target.closest('[data-portal-entry]');
    if (portalBtn) {
      const target = portalBtn.dataset.portalEntry;
      close();
      import('./portals.js').then(({ enterCustomerPortal, openPortalAuthModal }) => {
        if (target === 'stranka') enterCustomerPortal('');
        else openPortalAuthModal(target);
      });
      return;
    }
    const kindBtn = ev.target.closest('[data-w-kind]');
    if (kindBtn) {
      const sub = kindBtn.dataset.wKind;
      close();
      document.querySelector(`.tab-btn[data-sub="${sub}"]`)?.click();
      document.querySelector(`.bsub[data-b="${sub}"]`)?.click();
      return;
    }
    const btn = ev.target.closest('[data-w]');
    if (!btn) {
      if (ev.target === wrap) close();
      return;
    }
    const act = btn.dataset.w;
    if (act === 'skip' || act === 'continue') { close(); return; }
    if (act === 'pravno') {
      markSeen();
      wrap.remove();
      document.getElementById('modal-pravno')?.classList.add('open');
      return;
    }
    close();
    if (act === 'wizard') {
      // čarovnik je privzeti prikaz – fokusiramo prvo polje koraka 1
      document.querySelector('#wizard input, .wizard input, [data-wizard] input')?.focus?.();
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Korak 1 od 5: vnesite mere in obliko – nadaljujte z gumbom Naprej'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4200); }
    } else if (act === 'demo') {
      import('./deck.js').then(({ buildDemo }) => {
        buildDemo();
        const t = document.getElementById('toast');
        if (t) { t.textContent = 'Demo projekt naložen: ograja, terasa, stopnice in fasada – preklapljajte med moduli zgoraj'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4600); }
      });
    } else if (act === 'templates') {
      document.getElementById('btn-templates')?.click();
    } else if (act === 'tour') {
      import('./help.js').then(m => m.openHelpCenter()).catch(() => {
        import('./tour.js').then(({ startTour }) => startTour(true));
      });
    }
  });
  wrap.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') close(); });
  return true;
}

export function initWelcome() {
  if (typeof document === 'undefined') return;
  const skipForDirectLink = typeof location !== 'undefined' && (
    (location.hash || '').startsWith('#share=') ||
    (location.hash || '').startsWith('#nalog=') ||
    (location.hash || '').startsWith('#portal=') ||
    /[?&](portal|share|nalog)=/.test(location.search || '')
  );
  // prvi obisk: zaslon se pokaže za tekom nalaganja (razen ob neposredni povezavi za stranko/monterja)
  if (!welcomeSeen() && !skipForDirectLink) setTimeout(() => showWelcome(false), 650);
  document.getElementById('btn-welcome')?.addEventListener('click', () => showWelcome(true));
}
