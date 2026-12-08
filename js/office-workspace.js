// Office workspace shell: each daily task lives in its own focused view.
const VIEWS = [
  { id: 'overview', label: 'Pregled', description: 'Kratke poti do dela, ki potrebuje pozornost.' },
  { id: 'requests', label: 'Povpraševanja', description: 'Prejeta povpraševanja strank.' },
  { id: 'quotes', label: 'Ponudbe', description: 'Priprava, pošiljanje in spremljanje ponudb.' },
  { id: 'project', label: 'Projekt in CAD', description: 'Podatki projekta, meritve in projektantski koraki.' },
  { id: 'order', label: 'Naročilo', description: 'Podatki in status izbranega naročila.' },
  { id: 'installers', label: 'Monterji in nalogi', description: 'Dodeljevanje terenskega dela in povezave za monterje.' },
  { id: 'procurement', label: 'Nabava in skladišče', description: 'Material, zaloga in nabavni seznam.' },
  { id: 'checks', label: 'Kontrola', description: 'Samodejna preverjanja pred izdajo.' },
  { id: 'customers', label: 'Stranke', description: 'Stranke in kontaktni podatki.' },
  { id: 'reports', label: 'Poročila', description: 'Pregled poslovnih kazalnikov.' },
];

const BLOCK_VIEW = {
  requests: 'requests',
  quotes: 'quotes',
  project: 'project',
  order: 'order',
  installers: 'installers',
  procurement: 'procurement',
  checks: 'checks',
  procurement: 'procurement',
};

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'html') node.innerHTML = value;
    else if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
  if (text) node.textContent = text;
  return node;
}

export function mountOfficeWorkspace(host, { activeView = 'overview', onViewChange = () => {}, counts = {} } = {}) {
  if (!host) return null;
  const safeView = VIEWS.some((view) => view.id === activeView) ? activeView : 'overview';
  const shell = el('div', { class: 'office-workspace' });
  const sidebar = el('aside', { class: 'office-workspace-sidebar', 'aria-label': 'Navigacija Pisarne' });
  sidebar.append(el('div', { class: 'office-workspace-brand' }, 'ROKSAL PISARNA'));
  const nav = el('nav', { class: 'office-workspace-nav', 'aria-label': 'Delovni prostori' });
  const main = el('main', { class: 'office-workspace-main' });
  const pages = new Map();

  for (const view of VIEWS) {
    const button = el('button', {
      type: 'button',
      class: 'office-workspace-navitem',
      dataset: { officeView: view.id },
      'aria-current': view.id === safeView ? 'page' : null,
    });
    button.append(el('span', { class: 'office-workspace-navlabel' }, view.label));
    if (Number(counts[view.id]) > 0) button.append(el('span', { class: 'office-workspace-count' }, String(counts[view.id])));
    button.addEventListener('click', () => {
      onViewChange(view.id);
      activate(view.id);
    });
    nav.append(button);

    const page = el('section', {
      class: 'office-workspace-page',
      dataset: { officePage: view.id },
      'aria-labelledby': `office-page-title-${view.id}`,
      hidden: view.id !== safeView ? '' : null,
    });
    page.append(el('h2', { class: 'office-workspace-title', id: `office-page-title-${view.id}` }, view.label));
    page.append(el('p', { class: 'office-workspace-description' }, view.description));
    pages.set(view.id, page);
    main.append(page);
  }

  const overview = pages.get('overview');
  overview.append(el('div', {
    class: 'office-overview-welcome',
    html: '<strong>Dobrodošli v Pisarni.</strong><span>Izberi opravilo v meniju. Vsak del je ločen, zato se ti ni treba prebijati skozi celoten sistem na enem zaslonu.</span>',
  }));
  const shortcuts = el('div', { class: 'office-overview-shortcuts' });
  const shortcutData = [
    ['requests', 'Odpri povpraševanja', 'Preglej nove zahteve strank.', counts.requests],
    ['quotes', 'Odpri ponudbe', 'Pripravi ali spremljaj ponudbo.', counts.quotes],
    ['installers', 'Odpri delovne naloge', 'Dodeli delo monterju.', counts.installers],
  ];
  for (const [view, title, desc, count] of shortcutData) {
    const button = el('button', { type: 'button', class: 'office-overview-shortcut', dataset: { officeView: view } });
    button.append(el('strong', {}, title));
    button.append(el('span', {}, desc));
    if (Number(count) > 0) button.append(el('span', { class: 'office-workspace-count' }, `${count} odprto`));
    button.addEventListener('click', () => {
      onViewChange(view);
      activate(view);
    });
    shortcuts.append(button);
  }
  overview.append(shortcuts);

  function activate(viewId) {
    for (const [id, page] of pages) page.hidden = id !== viewId;
    nav.querySelectorAll('[data-office-view]').forEach((button) => {
      if (button.dataset.officeView === viewId) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  sidebar.append(nav);
  shell.append(sidebar, main);

  // Move existing, fully wired business panels into their dedicated workspaces.
  host.querySelectorAll('[data-office-block]').forEach((block) => {
    const viewId = BLOCK_VIEW[block.dataset.officeBlock];
    if (viewId && pages.has(viewId)) pages.get(viewId).append(block);
  });
  // Discard empty layout wrappers left behind after their panels move to separate views.
  host.querySelectorAll(':scope > .grid-2').forEach((wrapper) => {
    if (!wrapper.children.length || [...wrapper.children].every((child) => !child.textContent.trim() && !child.children.length)) wrapper.remove();
  });
  // Preserve any remaining legacy content rather than dropping it.
  const orderPage = pages.get('order');
  while (host.firstChild) orderPage.append(host.firstChild);
  host.replaceChildren(shell);
  return shell;
}

export function updateOfficeWorkspaceCounts(host, counts = {}) {
  if (!host) return;
  host.querySelectorAll('[data-office-view]').forEach((button) => {
    const viewId = button.dataset.officeView;
    if (viewId === 'overview') return;
    const label = VIEWS.find((view) => view.id === viewId)?.label || '';
    const existing = button.querySelector('.office-workspace-count');
    const count = Number(counts[viewId]) || 0;
    if (count > 0) {
      if (existing) existing.textContent = String(count);
      else button.append(el('span', { class: 'office-workspace-count' }, String(count)));
    } else existing?.remove();
    // Keep the accessible name clear; the visual badge is supplementary.
    button.setAttribute('aria-label', label + (count > 0 ? `, ${count}` : ''));
  });
  const overviewCounts = [
    ['requests', 'Povpraševanja', 'Preglej nove zahteve strank.'],
    ['quotes', 'Ponudbe', 'Pripravi ali spremljaj ponudbo.'],
    ['installers', 'Delovni nalogi', 'Dodeli delo monterju.'],
  ];
  host.querySelectorAll('.office-overview-shortcut').forEach((button, i) => {
    const [key, title, desc] = overviewCounts[i] || [];
    if (!key) return;
    const count = Number(counts[key]) || 0;
    const badge = button.querySelector('.office-workspace-count');
    if (count > 0) {
      if (badge) badge.textContent = `${count} odprto`;
      else button.append(el('span', { class: 'office-workspace-count' }, `${count} odprto`));
    } else badge?.remove();
  });
}
