// Office workspace shell: each daily task lives in its own focused view.
const OFFICE_TABLE_OBSERVERS = new WeakMap();

const VIEWS = [
  { id: 'overview', label: 'Pregled', description: 'Kratke poti do dela, ki potrebuje pozornost.' },
  { id: 'requests', label: 'Povpraševanja', description: 'Prejeta povpraševanja strank.' },
  { id: 'quotes', label: 'Ponudbe', description: 'Priprava, pošiljanje in spremljanje ponudb.' },
  { id: 'projects', label: 'Projekti in izrisi', description: 'Shranjeni projekti, risbe in revizije.' },
  { id: 'project', label: 'Projekt in CAD', description: 'Podatki aktivnega projekta, meritve in projektantski koraki.' },
  { id: 'order', label: 'Naročilo', description: 'Podatki in status izbranega naročila.' },
  { id: 'installers', label: 'Monterji in nalogi', description: 'Dodeljevanje terenskega dela in povezave za monterje.' },
  { id: 'procurement', label: 'Nabava in skladišče', description: 'Material, zaloga in nabavni seznam.' },
  { id: 'checks', label: 'Kontrola', description: 'Samodejna preverjanja pred izdajo.' },
  { id: 'customers', label: 'Stranke', description: 'Stranke združene iz povpraševanj, naročil in ponudb.' },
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
};

function filterWorkspacePage(page, query, statusNode) {
  const needle = String(query || '').trim().toLocaleLowerCase('sl');
  const candidates = [...page.querySelectorAll('.office-inq-row, .office-phase, .office-customer-card, .office-record-summary, table.data tbody tr, .office-inquiry-detail')];
  let visible = 0;
  for (const candidate of candidates) {
    const match = !needle || candidate.textContent.toLocaleLowerCase('sl').includes(needle);
    candidate.hidden = !match;
    if (match) visible += 1;
  }
  if (statusNode) statusNode.textContent = needle ? `${visible} zadetkov` : '';
}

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

export const OFFICE_VIEW_SLUGS = {
  overview: 'pregled',
  requests: 'povprasevanja',
  quotes: 'ponudbe',
  projects: 'projekti',
  project: 'projekt',
  order: 'narocilo',
  installers: 'nalogi',
  procurement: 'nabava',
  checks: 'kontrola',
  customers: 'stranke',
  reports: 'porocila',
};
export function officeViewFromPath(pathname = '') {
  const m = String(pathname || '').match(/^\/pisarna\/([a-z0-9-]+)\/?$/i);
  if (!m) return '';
  const slug = m[1].toLowerCase();
  return Object.entries(OFFICE_VIEW_SLUGS).find(([, s]) => s === slug)?.[0] || '';
}
export function officeViewTitle(viewId) {
  const hit = VIEWS.find((v) => v.id === viewId);
  return `${hit ? hit.label : 'Pregled'} – Pisarna | Roksal`;
}

function renderOfficeFetchErrorSlot(host, viewId, label, errorMsg, onRetry) {
  const slot = host.querySelector(`[data-office-fetch-error="${viewId}"]`);
  if (!slot) return;
  slot.replaceChildren();
  const msg = String(errorMsg || '').trim();
  if (!msg) {
    slot.hidden = true;
    return;
  }
  const box = el('div', { class: 'warn-box', role: 'alert' });
  box.append(el('b', {}, `Napaka pri nalaganju (${label}): `));
  box.append(document.createTextNode(`${msg} `));
  const retry = el('button', { type: 'button', class: 'btn small', dataset: { retryPortal: viewId } }, 'Poskusi znova');
  retry.addEventListener('click', () => { if (typeof onRetry === 'function') onRetry(); });
  box.append(retry);
  slot.append(box);
  slot.hidden = false;
}

export function mountOfficeWorkspace(host, { activeView = 'overview', onViewChange = () => {}, counts = {}, customerRecords = [], reportMetrics = {}, projectSummary = {}, orderSummary = {}, savedProjects = [], orderRecords = [], quoteRecords = [], onProjectOpen = () => {}, onOrderOpen = () => {}, fetchErrors = {}, onRetryPortal = () => {} } = {}) {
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
    if (['requests', 'quotes', 'order', 'installers', 'procurement', 'customers'].includes(view.id)) {
      const toolbar = el('div', { class: 'office-workspace-toolbar' });
      const searchLabel = el('label', { class: 'office-workspace-search' });
      searchLabel.append(el('span', { class: 'sr-only' }, `Išči v pogledu ${view.label}`));
      const search = el('input', { type: 'search', placeholder: `Išči v pogledu ${view.label}…`, dataset: { officeSearch: view.id }, autocomplete: 'off' });
      const resultStatus = el('span', { class: 'muted', role: 'status', dataset: { officeSearchStatus: view.id } });
      search.addEventListener('input', () => filterWorkspacePage(page, search.value, resultStatus));
      searchLabel.append(search);
      toolbar.append(searchLabel, resultStatus);
      page.append(toolbar);
    }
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
  const workflow = el('section', { class: 'office-workflow', 'aria-labelledby': 'office-workflow-title' });
  const workflowHeading = el('div', { class: 'office-workflow-heading' });
  workflowHeading.append(el('h3', { id: 'office-workflow-title' }, 'Potek dela'), el('p', {}, 'Do naslednjega koraka lahko skočiš neposredno; vsi obstoječi pogledi in orodja ostanejo na voljo.'));
  workflow.append(workflowHeading);
  const workflowSteps = el('ol', { class: 'office-workflow-steps' });
  const steps = [
    ['project', 'Projektiranje', 'Model, meritve in risbe'],
    ['checks', 'Preverjanje', 'Kontrola pred izdajo'],
    ['quotes', 'Ponudba', 'Priprava in spremljanje'],
    ['order', 'Naročilo', 'Podatki in faze izvedbe'],
    ['procurement', 'Material', 'Nabava in zaloga'],
    ['installers', 'Montaža', 'Delovni nalogi za teren'],
  ];
  steps.forEach(([view, title, description], index) => {
    const item = el('li', { class: 'office-workflow-step' });
    const action = el('button', { type: 'button', class: 'office-workflow-action', dataset: { officeWorkflowView: view } });
    action.append(el('span', { class: 'office-workflow-number', 'aria-hidden': 'true' }, String(index + 1)), el('strong', {}, title), el('span', {}, description));
    action.addEventListener('click', () => { onViewChange(view); activate(view); });
    item.append(action);
    workflowSteps.append(item);
  });
  workflow.append(workflowSteps);
  overview.append(workflow);
  const priorityPanel = el('section', { class: 'office-overview-priorities', 'aria-labelledby': 'office-priorities-title' });
  priorityPanel.append(el('h3', { id: 'office-priorities-title' }, 'Za pozornost'));
  priorityPanel.append(el('div', { class: 'muted', dataset: { officePriorities: '' } }, 'Nalagam današnje povpraševanje in terenske naloge …'));
  overview.append(priorityPanel);

  const projectsPage = pages.get('projects');
  projectsPage.append(el('div', { dataset: { officeFetchError: 'projects' }, hidden: '' }));
  const projectsIntro = el('p', { class: 'office-workspace-empty', dataset: { officeEmpty: 'projects' } }, savedProjects.length ? `${savedProjects.length} shranjenih projektov.` : 'Knjižnica je še prazna. Projekte lahko shranite iz projektantskega modula.');
  if (fetchErrors.projects && !savedProjects.length) projectsIntro.hidden = true;
  projectsPage.append(projectsIntro);
  const projectLibrary = el('div', { class: 'office-customer-list' });
  for (const saved of savedProjects.slice().reverse()) {
    const row = el('article', { class: 'office-record-summary' });
    row.append(el('div', { class: 'office-record-summary-heading' }, saved.name || 'Projekt'));
    row.append(el('div', { class: 'office-record-summary-meta' }, [saved.meta?.client, saved.meta?.number, saved.meta?.rev ? `Rev. ${saved.meta.rev}` : '', saved.updated].filter(Boolean).join(' · ')));
    const open = el('button', { type: 'button', class: 'btn small' }, saved.remote ? 'Odpri iz oblaka' : 'Odpri projekt');
    open.addEventListener('click', () => onProjectOpen(saved.id, !!saved.remote));
    row.append(open);
    projectLibrary.append(row);
  }
  projectsPage.append(projectLibrary);

  const projectPage = pages.get('project');
  const projectCard = el('section', { class: 'office-record-summary', 'aria-label': 'Aktivni projekt' });
  projectCard.append(el('div', { class: 'office-record-summary-heading' }, projectSummary.name || 'Aktivni projekt'));
  projectCard.append(el('div', { class: 'office-record-summary-meta' }, [projectSummary.number, projectSummary.client, projectSummary.revision ? `Rev. ${projectSummary.revision}` : ''].filter(Boolean).join(' · ') || 'Projektni podatki še niso izpolnjeni.'));
  const projectStats = el('div', { class: 'office-record-summary-stats' });
  for (const [label, value] of Object.entries(projectSummary.stats || {})) {
    const stat = el('div', { class: 'office-record-summary-stat' });
    stat.append(el('span', {}, label), el('strong', {}, String(value)));
    projectStats.append(stat);
  }
  projectCard.append(projectStats);
  projectPage.append(projectCard);
  const projectActions = el('div', { class: 'office-overview-shortcuts' });
  for (const [tab, sub, title, description] of [
    ['draw', '', '2D risalnik (6)', 'Odpri 2D risbo aktivnega projekta z dejanskimi merami in kotami.'],
    ['model', '', '3D – shematski (7)', 'Odpri shematski 3D model trenutnega projekta.'],
    ['measure', '', 'Odpri meritve', 'Dodaj terenske mere in fotografije.'],
    ['out', 'sheets', 'Odpri risbe in dokumentacijo', 'Preglej tehnične risbe, kosovnico in izvoze.'],
  ]) {
    const action = el('button', { type: 'button', class: 'office-overview-shortcut', dataset: { officeCadTab: tab } });
    action.append(el('strong', {}, title), el('span', {}, description));
    action.addEventListener('click', () => {
      document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.click();
      if (sub) document.querySelector(`#tab-out .osub[data-o="${sub}"]`)?.click();
    });
    projectActions.append(action);
  }
  projectPage.append(projectActions);

  const quotePage = pages.get('quotes');
  quotePage.append(el('h3', {}, 'Izdane ponudbe'));
  quotePage.append(el('div', { dataset: { officeFetchError: 'quotes' }, hidden: '' }));
  const quotesEmpty = el('p', { class: 'office-workspace-empty', dataset: { officeEmpty: 'quotes' } }, quoteRecords.length ? `${quoteRecords.length} ponudb v strežniški evidenci.` : 'Ni še izdanih ponudb v strežniški evidenci. Osnutek lahko izdate iz aktivnega naročila.');
  if (fetchErrors.quotes && !quoteRecords.length) quotesEmpty.hidden = true;
  quotePage.append(quotesEmpty);
  const quoteList = el('div', { class: 'office-customer-list' });
  for (const quote of quoteRecords) {
    const row = el('article', { class: 'office-record-summary' });
    row.append(el('div', { class: 'office-record-summary-heading' }, quote.project?.number || quote.project?.name || quote.shareId || 'Ponudba'));
    const status = quote.draft ? 'osnutek' : (quote.revoked ? 'preklicana' : (quote.quoteFlow?.status || 'poslana'));
    row.append(el('div', { class: 'office-record-summary-meta' }, [quote.project?.client, status, quote.updatedAt].filter(Boolean).join(' · ')));
    quoteList.append(row);
  }
  quotePage.append(quoteList);

  const orderPage = pages.get('order');
  const orderCard = el('section', { class: 'office-record-summary', 'aria-label': 'Aktivno naročilo' });
  orderCard.append(el('div', { class: 'office-record-summary-heading' }, orderSummary.number || 'Naročilo v pripravi'));
  orderCard.append(el('div', { class: 'office-record-summary-meta' }, [orderSummary.customer, orderSummary.object, orderSummary.date].filter(Boolean).join(' · ') || 'Dodaj stranko in lokacijo objekta spodaj.'));
  if (orderSummary.status) orderCard.append(el('span', { class: 'wc-status-pill warn' }, orderSummary.status));
  orderPage.append(orderCard);
  orderPage.append(el('h3', {}, 'Shranjena naročila'));
  orderPage.append(el('div', { dataset: { officeFetchError: 'order' }, hidden: '' }));
  const orderEmpty = el('p', { class: 'office-workspace-empty', dataset: { officeEmpty: 'order' } }, orderRecords.length ? `${orderRecords.length} naročil v strežniški evidenci.` : 'Ni še shranjenih naročil. Uporabite »Shrani naročilo v evidenco« v podatkih naročila.');
  if (fetchErrors.order && !orderRecords.length) orderEmpty.hidden = true;
  orderPage.append(orderEmpty);
  const orderList = el('div', { class: 'office-customer-list' });
  for (const record of orderRecords) {
    const row = el('article', { class: 'office-record-summary' });
    row.append(el('div', { class: 'office-record-summary-heading' }, record.number || 'Naročilo'));
    row.append(el('div', { class: 'office-record-summary-meta' }, [record.customer, record.object, record.status, record.updatedAt].filter(Boolean).join(' · ')));
    const open = el('button', { type: 'button', class: 'btn small' }, 'Naloži naročilo');
    open.addEventListener('click', () => onOrderOpen(record));
    row.append(open);
    orderList.append(row);
  }
  orderPage.append(orderList);

  const customerPage = pages.get('customers');
  customerPage.append(el('div', { dataset: { officeFetchError: 'customers' }, hidden: '' }));
  customerPage.append(el('p', { class: 'office-workspace-empty' }, 'Imenik združuje podatke iz povpraševanj, shranjenih naročil in ponudb, po e-pošti ali telefonu (kjer je podatek na voljo). Osnovnega zapisa stranke še ni mogoče urejati.'));
  customerPage.append(el('div', { class: 'office-customer-list', dataset: { officeCustomers: '' } }));
  const reportPage = pages.get('reports');
  reportPage.append(el('div', { dataset: { officeFetchError: 'reports' }, hidden: '' }));
  reportPage.append(el('div', { class: 'office-report-metrics', dataset: { officeReportMetrics: '' } }));
  reportPage.append(el('p', { class: 'muted' }, 'Povzetek prikazuje podatke trenutnega projekta in Pisarne, ne pa računovodskih ali finančnih izkazov.'));

  renderOfficeFetchErrorSlot(shell, 'projects', 'oblačni projekti', fetchErrors.projects, onRetryPortal);
  renderOfficeFetchErrorSlot(shell, 'quotes', 'ponudbe', fetchErrors.quotes, onRetryPortal);
  renderOfficeFetchErrorSlot(shell, 'order', 'naročila', fetchErrors.order, onRetryPortal);
  renderOfficeFetchErrorSlot(shell, 'customers', 'stranke', fetchErrors.customers, onRetryPortal);
  renderOfficeFetchErrorSlot(shell, 'reports', 'poročila', fetchErrors.reports, onRetryPortal);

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
  const pruneEmptyGrids = (root) => root.querySelectorAll('.grid-2').forEach((wrapper) => {
    if (!wrapper.children.length || [...wrapper.children].every((child) => !child.textContent.trim() && !child.children.length)) wrapper.remove();
  });
  pruneEmptyGrids(host);
  pruneEmptyGrids(shell);
  // Preserve any remaining legacy content rather than dropping it.
  while (host.firstChild) orderPage.append(host.firstChild);
  // Several office panels are rendered dynamically, after the global table enhancer runs.
  // Make horizontally scrollable data tables keyboard reachable and give them a useful name.
  const enhanceOfficeTables = (root) => root.querySelectorAll?.('.office-workspace-page table.data').forEach((table) => {
    if (!table.hasAttribute('tabindex')) table.setAttribute('tabindex', '0');
    if (!table.hasAttribute('aria-label') && !table.caption) {
      const title = table.closest('.office-workspace-page')?.querySelector('.office-workspace-title')?.textContent?.trim();
      table.setAttribute('aria-label', title ? `Tabela – ${title}` : 'Podatkovna tabela');
    }
    if (table.parentElement?.classList.contains('office-table-scroll')) return;
    const wrap = document.createElement('div');
    wrap.className = 'office-table-scroll';
    table.parentNode?.insertBefore(wrap, table);
    wrap.appendChild(table);
  });
  enhanceOfficeTables(shell);
  host.replaceChildren(shell);
  if (typeof MutationObserver !== 'undefined') {
    OFFICE_TABLE_OBSERVERS.get(host)?.disconnect();
    const tableObserver = new MutationObserver(() => enhanceOfficeTables(host));
    tableObserver.observe(host, { childList: true, subtree: true });
    OFFICE_TABLE_OBSERVERS.set(host, tableObserver);
  }
  return shell;
}

export function updateOfficeWorkspaceCounts(host, counts = {}, { customerRecords = [], priorities = [], reportMetrics = {}, fetchErrors = null, onRetryPortal = () => {} } = {}) {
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
    const [key] = overviewCounts[i] || [];
    if (!key) return;
    const count = Number(counts[key]) || 0;
    const badge = button.querySelector('.office-workspace-count');
    // Keep the native button name derived from its visible title, description, and count.
    button.removeAttribute('aria-label');
    if (count > 0) {
      if (badge) badge.textContent = `${count} odprto`;
      else button.append(el('span', { class: 'office-workspace-count' }, `${count} odprto`));
    } else badge?.remove();
  });

  const priorityHost = host.querySelector('[data-office-priorities]');
  if (priorityHost) {
    priorityHost.replaceChildren();
    if (!priorities.length) priorityHost.textContent = 'Ni odprtih novih povpraševanj ali aktivnih delovnih nalogov.';
    for (const item of priorities.slice(0, 5)) {
      const row = el('div', { class: 'office-priority-row' });
      row.append(el('strong', {}, item.title || 'Opravilo'), el('span', {}, item.detail || ''));
      const button = el('button', { type: 'button', class: 'btn small' }, item.viewLabel || 'Odpri');
      button.addEventListener('click', () => {
        host.querySelector(`[data-office-view="${item.view}"]`)?.click();
      });
      row.append(button);
      priorityHost.append(row);
    }
  }

  const customerHost = host.querySelector('[data-office-customers]');
  if (customerHost) {
    customerHost.replaceChildren();
    if (!customerRecords.length && !(fetchErrors && fetchErrors.customers)) {
      customerHost.append(el('p', { class: 'muted' }, 'Ni strank v trenutno naloženih evidencah. Osveži podatke Pisarne.'));
    }
    for (const customer of customerRecords) {
      const card = el('article', { class: 'office-customer-card' });
      card.append(el('strong', {}, customer.name || 'Neimenovana stranka'));
      const contact = [customer.phone, customer.email].filter(Boolean).join(' · ');
      if (contact) card.append(el('span', {}, contact));
      if (customer.location) card.append(el('span', { class: 'muted' }, customer.location));
      const activity = [
        customer.requests ? `${customer.requests} povpraševanj` : '',
        customer.orders ? `${customer.orders} naročil` : '',
        customer.quotes ? `${customer.quotes} ponudb` : '',
      ].filter(Boolean).join(' · ') || 'Stranka';
      card.append(el('span', { class: 'office-workspace-count' }, activity));
      customerHost.append(card);
    }
  }

  if (fetchErrors) {
    renderOfficeFetchErrorSlot(host, 'projects', 'oblačni projekti', fetchErrors.projects, onRetryPortal);
    renderOfficeFetchErrorSlot(host, 'quotes', 'ponudbe', fetchErrors.quotes, onRetryPortal);
    renderOfficeFetchErrorSlot(host, 'order', 'naročila', fetchErrors.order, onRetryPortal);
    renderOfficeFetchErrorSlot(host, 'customers', 'stranke', fetchErrors.customers, onRetryPortal);
    renderOfficeFetchErrorSlot(host, 'reports', 'poročila', fetchErrors.reports, onRetryPortal);
    for (const [viewId, hasItems] of [
      ['quotes', Number(counts.quotes) > 0],
      ['order', Number(counts.order) > 0],
      ['projects', Number(counts.projects) > 0],
    ]) {
      const emptyEl = host.querySelector(`[data-office-empty="${viewId}"]`);
      if (emptyEl) emptyEl.hidden = !!(fetchErrors[viewId] && !hasItems);
    }
  }

  const metricHost = host.querySelector('[data-office-report-metrics]');
  if (metricHost) {
    metricHost.replaceChildren();
    for (const [label, value] of Object.entries(reportMetrics)) {
      const card = el('article', { class: 'office-report-card' });
      card.append(el('span', {}, label), el('strong', {}, String(value)));
      metricHost.append(card);
    }
  }
}
