// Interaktivni predogled UX komponent (paketi 18–21) v sekciji #ux-komponente.
// Sekcija je statičen HTML v index.html; ta modul doda osnovno vedenje klikov,
// da komponente v predogledu delujejo (dropdown, akordion, zavihki, segmenti,
// čipi, strani) in da gumb "Nalagam" stanje nalaganja pokaže šele ob kliku.
export function initUxDemo() {
  const root = document.getElementById('ux-komponente');
  if (!root || root.dataset.uxDemoInit === '1') return;
  root.dataset.uxDemoInit = '1';

  // Sekcija je skrita iz javne strani. Prikaže se samo z neposredno povezavo #ux-komponente.
  const syncVisibility = () => {
    root.hidden = typeof location === 'undefined' || location.hash !== '#ux-komponente';
  };
  syncVisibility();
  if (typeof window !== 'undefined') window.addEventListener('hashchange', syncVisibility);

  // Dropdown: klik na gumb odpre/zapre meni; klik drugam ga zapre.
  root.querySelectorAll('.dropdown').forEach((dd) => {
    const btn = dd.querySelector('.dropdown-toggle');
    if (!btn) return;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const open = dd.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  });
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('#ux-komponente .dropdown')) return;
    root.querySelectorAll('.dropdown.open').forEach((dd) => {
      dd.classList.remove('open');
      dd.querySelector('.dropdown-toggle')?.setAttribute('aria-expanded', 'false');
    });
  });

  // Akordion: klik na glavo odpre/zapre element.
  root.querySelectorAll('.accordion-header').forEach((head) => {
    head.addEventListener('click', () => {
      head.closest('.accordion-item')?.classList.toggle('accordion-open');
    });
  });

  // Zavihki: klik aktivira zavihek.
  root.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      tab.parentElement?.querySelectorAll('.tab').forEach((t) => t.classList.remove('tab-active'));
      tab.classList.add('tab-active');
    });
  });

  // Segmentirani gumb: klik nastavi aria-pressed.
  root.querySelectorAll('.segmented button').forEach((b) => {
    b.addEventListener('click', () => {
      b.parentElement?.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
    });
  });

  // Čip: klik na ✕ odstrani čip.
  root.querySelectorAll('.chip-remove').forEach((b) => {
    b.addEventListener('click', () => b.closest('.chip')?.remove());
  });

  // Strani: klik nastavi trenutno stran.
  root.querySelectorAll('.pagination button').forEach((b) => {
    b.addEventListener('click', () => {
      b.parentElement?.querySelectorAll('button').forEach((x) => x.removeAttribute('aria-current'));
      b.setAttribute('aria-current', 'page');
    });
  });

  // Drawer: gumb odpre stranski predal, križec, klik zunaj ali Esc ga zapre.
  const drawer = root.querySelector('[data-ux-drawer]');
  const drawerBackdrop = root.querySelector('[data-ux-drawer-backdrop]');
  const setDrawer = (open) => {
    if (!drawer) return;
    drawer.hidden = !open;
    drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (drawerBackdrop) drawerBackdrop.hidden = !open;
    if (open) drawer.querySelector('button, [href], input')?.focus();
    else root.querySelector('[data-ux-drawer-open]')?.focus();
  };
  root.querySelectorAll('[data-ux-drawer-open]').forEach((b) => b.addEventListener('click', () => setDrawer(true)));
  root.querySelectorAll('[data-ux-drawer-close]').forEach((b) => b.addEventListener('click', () => setDrawer(false)));
  drawerBackdrop?.addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && drawer && !drawer.hidden) setDrawer(false);
  });

  // Gumb "Nalagam": ob kliku prikaže stanje nalaganja in ga po 1,5 s konča.
  root.querySelectorAll('[data-ux-loading]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('btn-loading')) return;
      btn.classList.add('btn-loading');
      btn.setAttribute('aria-busy', 'true');
      setTimeout(() => {
        btn.classList.remove('btn-loading');
        btn.removeAttribute('aria-busy');
      }, 1500);
    });
  });
}
