// Regression coverage for the focused office workspaces and their list-first interactions.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountOfficeWorkspace, updateOfficeWorkspaceCounts } from '../js/office-workspace.js';

let checks = 0;
const ok = (condition, message) => { checks++; assert.ok(condition, message); };
const dom = new JSDOM(`<!doctype html><main id="office">
  <section data-office-block="requests"><h3>Povpraševanja</h3><article class="office-inq-row">Povpraševanje Ana · Ljubljana</article><article class="office-inq-row">Povpraševanje Borut · Kranj</article></section>
  <section data-office-block="quotes"><h3>Ponudba NR-1</h3><table class="data"><tbody><tr><td>WPC deska</td></tr><tr><td>Jekleni steber</td></tr></tbody></table></section>
  <section data-office-block="order"><h3>Faza 1 · Naročilo</h3><article class="office-phase">Faza 1 · Podatki naročila</article><article class="office-phase">Faza 2 · Meritve</article></section>
  <section data-office-block="installers"><h3>Delovni nalogi</h3><article class="office-inq-row">Nalog DN-1 · Igor</article></section>
  <section data-office-block="procurement"><h3>Nabava</h3><table class="data"><tbody><tr><td>Material A</td></tr></tbody></table></section>
  <section data-office-block="checks"><h3>Kontrola</h3></section>
  <div class="grid-2"><section data-office-block="order">Nested order fields</section><section data-office-block="quotes">Nested offer rows</section></div>
</main>`);
globalThis.document = dom.window.document;
const host = document.querySelector('#office');
let selected = 'overview';
let openedProjectId = '';
let openedOrderId = '';
mountOfficeWorkspace(host, {
  activeView: 'overview',
  onViewChange: (view) => { selected = view; },
  onProjectOpen: (id) => { openedProjectId = id; },
  onOrderOpen: (record) => { openedOrderId = record.id; },
  projectSummary: { name: 'Terasa Novak', number: 'RS-1', revision: 'B', stats: { Meritve: 4 } },
  orderSummary: { number: 'NR-1', customer: 'Ana Novak', status: 'v delu' },
  savedProjects: [{ id: 'prj-test-1', name: 'Shranjena terasa', meta: { client: 'Ana Novak', number: 'RS-2', rev: 'B' }, updated: 'danes' }],
  orderRecords: [{ id: 'NR-2', number: 'NR-2', customer: 'Ana Novak', status: 'v delu', updatedAt: 'danes' }],
  quoteRecords: [
    { shareId: 'sh-2', project: { number: 'RS-2', client: 'Ana Novak' }, quoteFlow: { status: 'sent' }, updatedAt: 'danes' },
    { shareId: 'sh-draft', project: { number: 'RS-DRAFT', client: 'Borut' }, quoteFlow: { status: 'draft' }, draft: true, updatedAt: 'danes' },
  ],
});

for (const view of ['overview', 'requests', 'quotes', 'projects', 'project', 'order', 'installers', 'procurement', 'checks', 'customers', 'reports']) {
  ok(!!host.querySelector(`[data-office-page="${view}"]`), `view ${view} obstaja`);
}
ok(host.querySelector('[data-office-page="overview"]').hidden === false, 'Pregled je začetni prikaz');
ok(host.querySelector('[data-office-page="requests"] .office-inq-row'), 'povpraševanja so znotraj svojega pogleda');
ok(!host.querySelector('[data-office-page="overview"] .office-inq-row'), 'Pregled ne vsebuje seznama povpraševanj');
ok(host.querySelector('[data-office-page="quotes"] table.data'), 'ponudba je v svojem pogledu');
ok(host.querySelector('[data-office-page="order"] .office-phase'), 'potek naročila je znotraj naročila');
ok(!host.querySelector('[data-office-page="order"] table.data'), 'tabela ponudbe ni znotraj naročila');
ok(host.querySelectorAll('.office-workspace-page .grid-2').length === 0, 'premaknjeni moduli ne pustijo praznih mrežnih ovojev');
ok(host.querySelector('[data-office-page="project"]').textContent.includes('Terasa Novak'), 'projektni povzetek je izrisan');
ok(host.querySelector('[data-office-page="projects"]').textContent.includes('Shranjena terasa'), 'register pokaže shranjeni projekt');
host.querySelector('[data-office-page="projects"] .office-record-summary button').click();
ok(openedProjectId === 'prj-test-1', 'register odpre izbrani shranjeni projekt prek povratnega klica');
ok(host.querySelector('[data-office-page="order"]').textContent.includes('NR-1'), 'povzetek naročila je izrisan');
ok(host.querySelector('[data-office-page="order"]').textContent.includes('NR-2'), 'seznam shranjenih naročil je prikazan');
host.querySelector('[data-office-page="order"] .office-record-summary button').click();
ok(openedOrderId === 'NR-2', 'gumb naročila posreduje izbran zapis za nalaganje');
ok(host.querySelector('[data-office-page="quotes"]').textContent.includes('RS-2'), 'seznam izdanih ponudb je prikazan');
ok(host.querySelector('[data-office-page="quotes"]').textContent.includes('osnutek'), 'seznam loči osnutek od izdane ponudbe');
ok(host.querySelectorAll('[data-office-search]').length === 6, 'iskanje je prisotno samo v pogledih s seznami');

const search = host.querySelector('[data-office-search="requests"]');
search.value = 'Kranj';
search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
const inquiryRows = host.querySelectorAll('[data-office-page="requests"] .office-inq-row');
ok(inquiryRows[0].hidden && !inquiryRows[1].hidden, 'iskanje filtrira vrstice povpraševanj');
ok(host.querySelector('[data-office-search-status="requests"]').textContent === '1 zadetkov', 'iskanje izpiše število zadetkov');

updateOfficeWorkspaceCounts(host, { requests: 2, quotes: 1, installers: 1 }, {
  priorities: [{ title: 'Novo povpraševanje · Ana', detail: 'Terasa', view: 'requests' }],
  customerRecords: [{ name: 'Ana Novak', email: 'ana@example.com', requests: 2 }],
  reportMetrics: { 'Nova povpraševanja': 2 },
});
ok(host.querySelector('[data-office-view="requests"] .office-workspace-count')?.textContent === '2', 'navigacijski števec se osveži');
ok(host.querySelector('[data-office-priorities]').textContent.includes('Ana'), 'Pregled pokaže prioritetno opravilo');
ok(host.querySelector('[data-office-customers]').textContent.includes('ana@example.com'), 'imenik prikaže kontakt');
ok(host.querySelector('[data-office-report-metrics]').textContent.includes('2'), 'poročilo prikaže metriko');

host.querySelector('[data-office-view="installers"]').click();
ok(selected === 'installers', 'navigacija obvesti klicatelja o izbranem pogledu');
ok(!host.querySelector('[data-office-page="installers"]').hidden, 'izbrani pogled se pokaže');
ok(host.querySelector('[data-office-view="installers"]').getAttribute('aria-current') === 'page', 'izbrani pogled je označen za dostopnost');

console.log(`OFFICE WORKSPACE: vseh ${checks} kontrol uspešnih.`);
