// Boot test: aplikacija se zažene v jsdom brez napak, izhodi se izrišejo.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });

global.window = dom.window;
global.document = dom.window.document;
try { Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true }); } catch (e) { /* Node 22: obstoječi navigator zadošča */ }
global.localStorage = dom.window.localStorage;
global.sessionStorage = dom.window.sessionStorage;
dom.window.sessionStorage.setItem('roksal-portal-session-v1', JSON.stringify({ portal: 'pisarna', role: 'pisarna', name: 'Pisarna Kranj', exp: Date.now() + 3600000 }));
global.Image = dom.window.Image;
global.FileReader = dom.window.FileReader;
global.Blob = dom.window.Blob;
global.URL = dom.window.URL;
global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
global.requestAnimationFrame = (fn) => setTimeout(fn, 0);
global.confirm = () => true;
global.prompt = () => '5';

let failed = 0;
const ok = (c, m) => { if (c) console.log('  ✓', m); else { console.error('  ✗', m); failed++; } };

const errors = [];
dom.window.addEventListener('error', (e) => errors.push(e.message));
process.on('uncaughtException', (e) => { errors.push(String(e)); });

console.log('Zagon aplikacije (main.js) ...');
await import('../js/main.js');
await new Promise(r => setTimeout(r, 300));

ok(errors.length === 0, 'brez napak pri zagonu' + (errors.length ? ': ' + errors.join(' | ') : ''));

const d = global.document;
ok(d.getElementById('meas-tbody') !== null, 'tabela meritev prisotna');
ok(d.getElementById('layer-list').innerHTML.includes('layer-row'), 'seznam slojev narisano');
ok(d.getElementById('view-select').options.length >= 10, 'dinamični pogledi v izbirniku: ' + d.getElementById('view-select').options.length);
ok(d.getElementById('wf-preview').innerHTML.includes('<svg'), 'predogled ograje narisano');
ok(d.getElementById('wf-notes').innerHTML.includes('vogali šteti enkrat'), 'ograja: povzetek brez dvojnega štetja');
ok(d.getElementById('d-preview').innerHTML.includes('<svg'), 'predogled terase narisano');
ok(d.getElementById('s-preview').innerHTML.includes('<svg'), 'predogled stopnic narisano');
ok(d.getElementById('s-warnings').innerHTML.includes('nosilnost'), 'stopnice: opozorilo o nosilnosti prikazano');
ok(d.getElementById('fa-preview').innerHTML.includes('<svg'), 'predogled fasade narisano');
ok(d.getElementById('fa-notes').innerHTML.includes('delovnih površin'), 'fasada: povzetek sistema prikazan');
ok(d.getElementById('bom-tbody').innerHTML.includes('Nosilna podlaga'), 'kosovnica: sloj »nosilna podlaga« prikazan');
ok(d.getElementById('bom-tbody').innerHTML.includes('Sidranje'), 'kosovnica: sloj »sidranje« prikazan');
ok(d.getElementById('spec-container').innerHTML.includes('4 sloji'), 'specifikacija: opis štirih slojev fasade');
ok(d.getElementById('bom-tbody').innerHTML.includes('WPC-D21-140'), 'kosovnica: koda profila prikazana');
ok(d.getElementById('bom-tbody').innerHTML.includes('kg'), 'kosovnica: masa prikazana');
ok(d.getElementById('ws-plan').innerHTML.includes('cut-bar'), 'delavnica: razrezni načrt z palicami');
ok(d.getElementById('ws-labels').innerHTML.includes('label-card'), 'delavnica: nalepke s QR narisane');
ok(d.getElementById('ws-labels').innerHTML.includes('<svg'), 'delavnica: QR kode izrisane');
ok(d.getElementById('ws-offcuts').innerHTML.includes('Skladišče'), 'delavnica: skladišče ostankov prikazano');
ok(d.getElementById('doc-list').innerHTML.includes('Št. risbe'), 'dokumentacija: seznam dokumentov');
// strani so leno naložene: odprtje zavihka dokumentacije jih izriše (kot pri uporabniku)
d.querySelector('[data-o="doc"]')?.click();
await new Promise(r => setTimeout(r, 80));
ok(d.getElementById('doc-pages').innerHTML.includes('doc-tb'), 'dokumentacija: strani z glavo risbe');
ok(d.getElementById('doc-pages').innerHTML.includes('Situacijski'), 'dokumentacija: situacijski načrt prisoten');
ok(d.getElementById('doc-pages').innerHTML.includes('Kontrolni list'), 'dokumentacija: kontrolni list prisoten');
ok(d.getElementById('doc-pages').innerHTML.includes('MM'), 'dokumentacija: navedba enot MM');
ok(d.getElementById('office-container').innerHTML.includes('Naročilo in stranka'), 'pisarna: tok naročila prikazan');
ok(d.getElementById('office-container').innerHTML.includes('Potrdi rezultat'), 'pisarna: potrjevanje rezultatov na voljo');
ok(d.getElementById('office-container').innerHTML.includes('Ponudba'), 'pisarna: ponudba prikazana');
ok(d.getElementById('office-container').innerHTML.includes('Nabava'), 'pisarna: nabavni seznam prikazan');
ok(d.getElementById('qc-container').innerHTML.includes('PREVERJENO'), 'kontrola: statusi prikazani');
ok(d.getElementById('qc-container').innerHTML.includes('PREGLED PROJEKTANTA'), 'kontrola: status pregleda prisoten');
ok(d.getElementById('doc-pages').innerHTML.includes('Št. naročila'), 'glava risbe: št. naročila');
ok(d.getElementById('role-select') !== null, 'pravice: izbirnik vloge prisoten');
ok(d.getElementById('btn-field') !== null, 'terenski način: gumb prisoten');
ok(d.getElementById('save-indicator').textContent.includes('Samodejno'), 'samodejno shranjevanje: indikator');
ok(d.getElementById('versions-container').innerHTML.includes('Revizije'), 'revizije: prikazane v pisarni');
ok(d.getElementById('ex-dxf') && d.getElementById('ex-stl') && d.getElementById('ex-3mf') && d.getElementById('ex-step'), 'izvoz: DXF/STL/3MF/STEP gumbi prisotni');
ok(d.getElementById('im-dxf') && d.getElementById('im-step'), 'uvoz: DXF/STEP gumba prisotna');
ok(d.querySelector('.tab-group')?.textContent.includes('SOMA'), 'navigacija: struktura SOMA');
const navText = d.querySelector('.tabs').textContent;
ok(navText.includes('Stopnice') && navText.includes('Terase') && navText.includes('Fasade') && navText.includes('Ograje'), 'navigacija: 4 vrste izdelkov SOMA');
ok(navText.includes('Skupna orodja') && navText.includes('Roksal'), 'navigacija: skupna orodja in Roksal');
ok(d.querySelectorAll('.tab-btn[data-sub]').length === 4, 'navigacija: vsaka vrsta izdelka ima svoj vstop');
ok(d.getElementById('qc-badge').textContent.includes('Kontrola'), 'UI: žeton kontrole v glavi');
ok(d.getElementById('btn-theme') !== null, 'UI: preklop teme prisoten');
ok(d.getElementById('bom-search') !== null, 'UI: iskanje po kosovnici');
ok(d.getElementById('m3-view-iso') && d.getElementById('m3-view-top') && d.getElementById('m3-view-front'), 'UI: 3D pogledi (izo/zgoraj/spredaj)');
ok(d.querySelectorAll('#flow-strip .flow-step').length === 5, 'UI: kazalnik toka dela s 5 koraki');
ok(d.getElementById('ed-hud') !== null, 'UI: HUD risalnika prisoten');
ok(d.querySelector('th.sortable-th') !== null, 'UI: razvrščanje tabel vključeno');
ok(d.getElementById('value-badge').textContent.includes('€'), 'UI: žeton vrednosti s ceno');
ok(d.querySelector('.mat-swatch') !== null, 'UI: vizualni vzorci materialov');
ok(d.querySelector('#bom-tbody tr[data-comp]') !== null, 'UI: vrstice kosovnice povezane z 3D');
ok(d.getElementById('spec-container').innerHTML.includes('Pritrditev'), 'specifikacija: pritrditev opisana');
ok(d.getElementById('spec-container').innerHTML.includes('Spoji desk'), 'specifikacija: tabela spojev desk');
ok(d.getElementById('bom-tbody').children.length > 5, 'kosovnica: ' + d.getElementById('bom-tbody').children.length + ' vrstic');
ok(d.getElementById('cut-bars').innerHTML.includes('cut-bar'), 'razrez: vizualne palice narisane');
ok(d.getElementById('assembly-container').innerHTML.includes('step'), 'montaža: koraki napisani');
ok(d.getElementById('sheet-container').innerHTML.includes('<svg'), 'tehnične risbe: SVG vsebina');
ok(d.getElementById('sheet-container').innerHTML.includes('title-block'), 'tehnične risbe: naslovna tabela');
ok(d.getElementById('sheet-container').innerHTML.includes('sheet-note'), 'tehnične risbe: opomba o nosilnosti');
ok(d.getElementById('dim-list').innerHTML.length > 10, 'seznam kot napolnjen');
ok(d.getElementById('m3-tree').innerHTML.includes('m3-item') || d.getElementById('m3-tree').innerHTML.includes('m3-group'), '3D: dreveso elementov narisano');
ok(d.getElementById('m3-canvas') !== null, '3D: platno prisotno');
ok(d.getElementById('m3-data').innerHTML.includes('Kliknite element'), '3D: začetno stanje podatkovne plošče');
ok(d.getElementById('assembly-container').innerHTML.includes('nosilnosti') || d.getElementById('assembly-container').innerHTML.includes('inženir'), 'montaža: opozorilo o nosilnosti');

// preklop zavihka na risalnik + izbira orodja
d.querySelector('.tab-btn[data-tab="draw"]').click();
d.querySelector('.tool[data-tool="line"]').click();
ok(d.querySelector('.tool[data-tool="line"]').classList.contains('active'), 'orodje črta aktivirano');

// ukazna vrstica
const cmd = d.getElementById('cmd-input');
cmd.value = 'circle';
cmd.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
ok(d.querySelector('.tool[data-tool="circle"]').classList.contains('active'), 'ukazna vrstica preklopi orodje');

// view-cube, live cena, priporočeni ukrepi
ok(d.getElementById('view-cube') !== null, 'UI: navigacijska kocka (view-cube) prisotna');
ok(d.querySelectorAll('#view-cube [data-vc]').length === 6, 'UI: view-cube ima 6 klikljivih stranic');
ok(d.getElementById('vc-inner') !== null, 'UI: notranjost kocke prisotna');
ok(d.getElementById('qc-container').innerHTML.includes('Priporočeni ukrep'), 'kontrola: stolpec priporočenih ukrepov');
ok(d.getElementById('qc-container').innerHTML.includes('fix-cell'), 'kontrola: ukrepi izpisani v celicah');
const genNotes = ['wf-notes', 'd-notes', 's-notes', 'fa-notes'].map(id => d.getElementById(id)?.innerHTML || '');
ok(genNotes.every(h => h.includes('material tega modula')), 'live cena: vsi generatorji poimenujejo obseg (material tega modula)');
ok(genNotes.every(h => /material tega modula: <b>[\d.,]+ €/.test(h)), 'live cena: znesek prikazan v generatorjih');

// UI/UX komponente
ok(d.getElementById('btn-palette') !== null, 'UI: ukazna paleta – sprožilec v glavi');
ok(d.getElementById('btn-palette').textContent.includes('Ctrl K'), 'UI: paleta natisnjeno bližnjico');
ok(d.getElementById('btn-templates') !== null, 'UI: galerija predlog – gumb');
ok(d.getElementById('sync-chip') !== null, 'UI: statusna značka shranjevanja');
ok(d.getElementById('modal-templates') !== null, 'UI: modal predlog prisoten');
ok(d.querySelector('.osub[data-o="variants"]') !== null, 'UI: stran variant A/B');
ok(d.getElementById('ex-share') !== null, 'UI: deljenje s stranko – gumb');
ok(d.querySelectorAll('.bsub-page .gen-steps').length === 4, 'UI: vodeni koraki v vseh 4 generatorjih');
ok(d.getElementById('flow-strip').querySelector('.next-chip') !== null, 'UI: predlagani naslednji korak');
ok(d.querySelector('.skip-link') !== null, 'UI: dostopnost – preskok na vsebino');
ok(d.getElementById('soma-fab') !== null, 'UI: SOMA pomočnik – sprožilec');
ok(d.getElementById('soma-panel') !== null, 'UI: SOMA pomočnik – panel');
ok(d.getElementById('btn-tour') !== null, 'UI: voden ogled – gumb v pomoči');
ok(d.getElementById('var-print') !== null && d.getElementById('ex-share-print') !== null, 'UI: tiskanje variant in ponudbe za stranko');
ok(d.getElementById('kpis-container') !== null, 'UI: KPI nadzorna plošča');
ok(d.querySelector('#bom-tbody [data-src]') !== null, 'UI: sledljivost količine → vir v kosovnici');
ok((d.getElementById('wf-segments').dataset.tip || '').includes('odsek'), 'UX: kontekstualni namigi na zahtevnih poljih');
ok((d.getElementById('cut-kerf').dataset.tip || '').includes('žaginega'), 'UX: namig pri izgubi žage');
ok(d.getElementById('prop-panel').innerHTML.includes('empty-box'), 'UX: prazno stanje lastnosti elementa');
ok(d.getElementById('m3-data').innerHTML.includes('empty-box'), 'UX: prazno stanje 3D podatkovne plošče');
ok(d.getElementById('btn-projects') !== null && d.getElementById('modal-projects') !== null, 'UI: projektna knjižnica');
ok(d.getElementById('ex-xlsx') !== null, 'UI: izvoz v Excel (XLSX)');
ok(d.getElementById('m3-measure') !== null && d.getElementById('m3-measure-out') !== null, 'UI: merjenje v 3D');
ok(d.getElementById('cut-stocks') !== null, 'UI: dodatne standardne dolžine palic');
ok(d.getElementById('soma-cloud') !== null, 'UI: preklop AI v pomočniku');
ok(d.querySelector('link[rel="manifest"]') !== null, 'UI: PWA manifest');
ok(d.getElementById('btn-install') !== null, 'UI: gumb za namestitev aplikacije');
ok(d.getElementById('btn-settings') !== null && d.getElementById('modal-settings') !== null, 'UI: nastavitve izkušnje');

console.log(failed ? `\nNAPAKE: ${failed}` : '\nBoot test uspešen.');
process.exit(failed ? 1 : 0);
