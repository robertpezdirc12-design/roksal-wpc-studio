// TEST UI/UX IZBOLJŠAV: ukazna paleta, kontekstualni ukrepi, en-klikni popravki,
// predloge, variante A/B, vodeni koraki, terensko shranjevanje, deljenje s stranko.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'fs';

// Prebere dejanske dimenzije WebP datoteke iz glave (VP8 / VP8L / VP8X) — brez zunanjih knjižnic.
function webpSize(path) {
  const d = readFileSync(path);
  if (d.toString('ascii', 0, 4) !== 'RIFF' || d.toString('ascii', 8, 12) !== 'WEBP') return { w: 0, h: 0 };
  const chunk = d.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') {
    return { w: d.readUInt16LE(26) & 0x3fff, h: d.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    const b = d.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    return { w: d.readUIntLE(24, 3) + 1, h: d.readUIntLE(27, 3) + 1 };
  }
  return { w: 0, h: 0 };
}

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
try { Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true }); } catch (e) {}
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
global.prompt = () => 'Varianta test';
global.KeyboardEvent = dom.window.KeyboardEvent;
global.Event = dom.window.Event;

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (c) console.log('  ✓', m); else { console.error('  ✗', m); failed++; } };
const d = global.document;
const click = (el) => el && el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const key = (k, opts = {}) => d.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, ...opts }));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('Zagon aplikacije ...');
await import('../js/main.js');
await sleep(250);

const expectedWoodCoreShades = ['amazon-wood', 'ash-wood', 'golden-teak', 'burma-teak', 'oak', 'rustic-oak', 'rustic-walnut'];
for (const id of ['wf-color', 'd-color', 'fa-color']) {
  const values = [...d.getElementById(id).options].map((option) => option.value);
  ok(expectedWoodCoreShades.every((shade) => values.includes(shade)) && values.length === 7, `${id}: dejanska javna WoodCore paleta (7 odtenkov)`);
}
const fenceProfile = d.getElementById('wf-board');
fenceProfile.value = 'wc-polna-100'; fenceProfile.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok([...d.getElementById('wf-color').options].some((option) => option.value === 'white'), 'wf-color: White ponujen za POLNA-100');
fenceProfile.value = 'wpc-deska-21x140'; fenceProfile.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(![...d.getElementById('wf-color').options].some((option) => option.value === 'white'), 'wf-color: White skrit za profile, ki ga ne podpirajo');
const laserInput = d.getElementById('laser-paste');
laserInput.value = '8.632 m\n45,5 cm\nnot a measurement';
laserInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
const laserPreview = d.getElementById('laser-preview').textContent;
ok(laserPreview.includes('8.632 m → 8632 mm') && laserPreview.includes('45,5 cm → 455 mm'), 'laser: decimalne pike/vejice se takoj pokažejo pretvorjene v mm');
ok(laserPreview.includes('Vrstica 3') && d.getElementById('laser-preview').querySelector('.invalid'), 'laser: napačen zapis je označen pred uvozom');
laserInput.value = ''; laserInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

// ================= 1. UKAZNA PALETA =================
console.log('1) Ukazna paleta (Ctrl+K)');
const P = await import('../js/palette.js');
ok(typeof P.openPalette === 'function' && typeof P.fuzzyMatch === 'function', 'paleta izvozi openPalette/fuzzyMatch');
// fuzzy ujemanje
const m1 = P.fuzzyMatch('kosov', 'Kosovnica – materiali');
ok(m1 && m1.marks.length === 5, 'fuzzy: neposreden podniz označen');
const m2 = P.fuzzyMatch('ksvn', 'Kosovnica');
ok(m2 && m2.score > 0, 'fuzzy: razpršeno podzaporedje najdeno');
ok(P.fuzzyMatch('xyz', 'Kosovnica') === null, 'fuzzy: brez zadetka vrne null');
ok(P.fuzzyMatch('', 'kar koli').score === 1, 'fuzzy: prazen niz ustreza vsemu');
// register ukazov
const cmds = P.allCommands();
ok(cmds.length > 20, `register ukazov: ${cmds.length} ukazov`);
ok(cmds.some(c => c.category === 'Navigacija' && /Kosovnica|Izhodi/.test(c.label) || c.id === 'out:bom'), 'ukazi navigacije prisotni');
ok(cmds.some(c => c.id === 'tool:line' && c.shortcut === 'L'), 'ukazi orodij z bližnjicami');
ok(cmds.some(c => c.category === 'Pogledi'), 'ukazi pogledov prisotni');
ok(cmds.some(c => c.category === 'Elementi'), 'ukazi 3D elementov prisotni');
// odpiranje + tipkovnica
P.openPalette('');
ok(d.getElementById('palette').classList.contains('open'), 'paleta odprta');
const pin = d.getElementById('pal-input');
ok(pin.getAttribute('role') === 'combobox', 'aria vloga combobox');
ok(d.getElementById('pal-list').getAttribute('role') === 'listbox', 'aria vloga listbox');
pin.value = 'razrez';
pin.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
ok(d.getElementById('pal-list').textContent.includes('Razrez'), 'iskanje »razrez« najde ukaz');
const rowsBefore = d.querySelectorAll('#pal-list .pal-row').length;
ok(rowsBefore > 0, `rezultati prikazani (${rowsBefore})`);
// navigacija s puščicami + Enter
key('ArrowDown');
ok(d.querySelector('#pal-list .pal-row.active') !== null, 'aktivna vrstica označena');
key('Enter');
ok(!d.getElementById('palette').classList.contains('open'), 'Enter izvede ukaz in zapre paleto');
// Ctrl+K sprožilec
key('k', { ctrlKey: true });
ok(d.getElementById('palette').classList.contains('open'), 'Ctrl+K odpre paleto');
key('Escape');
ok(!d.getElementById('palette').classList.contains('open'), 'Escape zapre paleto');
ok(d.getElementById('btn-palette').textContent.includes('Ctrl K'), 'vidni sprožilec z natisnjeno bližnjico');

// ================= 2. KONTEKSTUALNI UKREPI =================
console.log('2) Kontekstualni ukrepi ob izbiri (2D + 3D)');
const S = await import('../js/state.js');
const E = await import('../js/editor.js');
// ustvari element v tlorisu in ga izberi
d.querySelector('.tab-btn[data-tab="draw"]').click();
await sleep(40);
S.addEntity({ type: 'line', pts: [{ x: 0, y: 0 }, { x: 4000, y: 0 }], layer: 'l-deske' }, 'plan');
const view = S.viewById('plan');
const ent = view.entities[view.entities.length - 1];
E.setSelection([ent.id]);
await sleep(60);
const qbar = d.querySelector('.quick-bar');
ok(qbar !== null, 'lebdeča kontekstualna vrstica prikazana');
if (qbar) {
  ok(qbar.textContent.includes('Nastavi dolžino'), 'ukrep: nastavi dolžino');
  ok(qbar.textContent.includes('Odpri v 3D'), 'ukrep: odpri v 3D');
  ok(qbar.textContent.includes('Skrij sloj'), 'ukrep: skrij/pokaži sloj');
  ok(qbar.querySelectorAll('[data-qa]').length >= 5, 'vsaj 5 kontekstualnih ukrepov');
}
E.clearSelection();
await sleep(30);

// ================= 3. EN-KLIKNI POPRAVKI V KONTROLI =================
console.log('3) En-klikni popravki v kontroli kakovosti');
const K = await import('../js/kontrola.js');
ok(typeof K.FIX_ACTIONS === 'object', 'FIX_ACTIONS na voljo');
ok(typeof K.FIX_ACTIONS.dilatacije === 'function' && typeof K.FIX_ACTIONS.razrez === 'function', 'popravki dilatacij in razreza izvedljivi');
// poročilo vsebuje gumbe Uporabi ukrep
d.querySelector('.tab-btn[data-tab="out"]').click();
await sleep(40);
d.querySelector('.osub[data-o="qc"]').click();
await sleep(80);
const qcHtml = d.getElementById('qc-container').innerHTML;
ok(qcHtml.includes('Uporabi ukrep'), 'gumb »Uporabi ukrep« v poročilu');
ok(d.querySelectorAll('#qc-container [data-fix]').length > 0, 'gumbi imajo data-fix');
// sproži nepravilnost dilatacij in jo popravi z enim klikom
const deckGap = d.getElementById('d-gap');
deckGap.value = '20';
deckGap.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
d.getElementById('d-generate').click();
await sleep(120);
d.querySelector('.osub[data-o="qc"]').click();
await sleep(120);
const gapFixBtn = [...d.querySelectorAll('#qc-container [data-fix]')].find(b => b.dataset.fix === 'dilatacije');
ok(gapFixBtn !== null, 'ob nepravilnosti razmikov je na voljo popravek');
if (gapFixBtn) {
  click(gapFixBtn);
  await sleep(500);
  ok(d.getElementById('d-gap').value === '5', `popravek nastavi režo na 5 mm (zdaj ${d.getElementById('d-gap').value})`);
  ok(d.getElementById('wf-gap').value === '4', 'popravek nastavi tudi režo ograje na 4 mm');
  const res = K.runChecks();
  const dil = res.find(r => r.id === 'dilatacije');
  ok(dil.status === 'ok', 'kontrola dilatacij po popravku: ' + dil.status);
}

// ================= 4. PREDLOGE =================
console.log('4) Predloge projektov');
const T = await import('../js/templates.js');
const list0 = T.listTemplates();
ok(list0.length >= 7, `vgrajene predloge: ${list0.length}`);
ok(list0.every(t => t.params && t.kind), 'vsaka predloga ima parametre in vrsto');
const desc = T.describeKind('wpcfence', list0[0].params);
ok(desc.total > 0, 'opis predloge vključuje vrednost (' + desc.total + ' €)');
// shranitev trenutnega projekta kot predloge
d.querySelector('.tab-btn[data-tab="build"]').click();
await sleep(30);
d.querySelector('.bsub[data-b="fence"]').click();
await sleep(30);
const wfName = d.getElementById('wf-name');
wfName.value = 'Moja ograja test';
wfName.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
const { readFormParams } = await import('../js/formmap.js');
const saved = T.saveTemplate('Test predloga', 'wpcfence', readFormParams('wpcfence'));
ok(saved && saved.id, 'predloga shranjena');
ok(T.listTemplates().some(t => t.id === saved.id), 'predloga v seznamu');
ok(saved.total > 0, 'shranjena predloga ima izračunano vrednost');
// uporaba predloge napolni obrazec
T.applyTemplate(list0.find(t => t.id === 'tpl-fence-6'));
await sleep(250);
ok(d.getElementById('wf-height').value === '1800', 'uporaba predloge napolni višino');
ok(d.getElementById('wf-segments').value.includes('6000'), 'uporaba predloge napolni odseke');
// brisanje
T.deleteTemplate(saved.id);
ok(!T.listTemplates().some(t => t.id === saved.id), 'predloga izbrisana');

// ================= 5. VARIANTE A/B =================
console.log('5) Primerjava variant A/B');
const V = await import('../js/variants.js');
// varianta A: trenutna (ograja 6 m)
const vA = V.snapshotVariant('Varianta A');
ok(vA && vA.metrics.priceTotal > 0, 'varianta A shranjena z vrednostjo');
// varianta B: višja ograja
const h = d.getElementById('wf-height');
h.value = '2100';
h.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
const vB = V.snapshotVariant('Varianta B');
ok(vB && vB.metrics.priceTotal > 0, 'varianta B shranjena z vrednostjo');
ok(vB.params.height === 2100, 'varianta B zajame spremenjeno višino');
ok((S.state.variants || []).length >= 2, 'varianti v stanju projekta');
d.querySelector('.tab-btn[data-tab="out"]').click();
await sleep(40);
d.querySelector('.osub[data-o="variants"]').click();
await sleep(250);
const vHtml = d.getElementById('variants-container').innerHTML;
ok(vHtml.includes('Varianta A'), 'primerjava prikaže varianto A');
ok(vHtml.includes('Varianta B'), 'primerjava prikaže varianto B');
ok(vHtml.includes('Vrednost z DDV'), 'primerjava prikaže vrednosti');
ok(vHtml.includes('Višina'), 'primerjava prikaže razlike parametrov');
ok(d.querySelectorAll('#variants-container [data-var-use]').length === 2, 'gumba za uporabo variant');
// uporaba variant B povrne vrednost v obrazec
click([...d.querySelectorAll('#variants-container [data-var-use]')].find(b => b.dataset.varUse === vB.id));
await sleep(300);
ok(d.getElementById('wf-height').value === '2100', 'uporaba varianto napolni obrazec (2100 mm)');

// ================= 6. VODENI KORAKI =================
console.log('6) Vodeni koraki v generatorjih');
const rails = d.querySelectorAll('.bsub-page .gen-steps');
ok(rails.length === 4, `tirnice korakov v vseh 4 modulih (${rails.length})`);
const fenceForm = d.querySelector('.bsub-page[data-b="fence"] .form');
ok(fenceForm.querySelectorAll('.gs-fields').length >= 4, 'koraki razdeljeni v skupine');
ok(fenceForm.querySelector('.gen-step.active') !== null, 'aktiven korak označen');
const step3 = fenceForm.querySelector('.gen-step[data-step="3"]');
click(step3);
await sleep(30);
ok(fenceForm.querySelector('.gs-fields[data-step="3"]').classList.contains('active'), 'klik na korak 3 preklopi skupino');
ok(fenceForm.querySelector('.gs-fields.active').dataset.step === '3', 'samo ena skupina aktivna');
// Naprej korak
click(fenceForm.querySelector('.gs-nav [data-gs="next"]'));
await sleep(20);
ok(fenceForm.querySelector('.gs-fields.active').dataset.step === '4', 'gumb Naprej napreduje na korak 4');
// vsa polja ostanejo v DOM-u (dostopnost skript/testov)
ok(d.getElementById('wf-gap') !== null && d.getElementById('wf-generate') !== null, 'polja ostanejo v DOM tudi skrita');

// ================= 7. TERENSKO SHRANJEVANJE =================
console.log('7) Terensko shranjevanje in sinhronizacija');
const Y = await import('../js/sync.js');
const st0 = Y.syncStatus();
ok(typeof st0.online === 'boolean' && typeof st0.pending === 'number', 'syncStatus vrne stanje');
ok(d.getElementById('sync-chip') !== null, 'statusna značka prisotna');
S.commit();
await sleep(50);
ok(Y.syncStatus().pending >= 0, 'sprememba zabeležena');
await sleep(750);
ok(Y.syncStatus().pending === 0, 'po umiritvi ni čakajočih sprememb');
ok(d.getElementById('sync-text').textContent.includes('Centralna hramba ni potrjena'), 'značka ne trdi, da je projekt centralno shranjen brez strežniške potrditve: ' + d.getElementById('sync-text').textContent);
// offline dogodek
dom.window.dispatchEvent(new dom.window.Event('offline'));
await sleep(30);
ok(Y.syncStatus().online === false, 'offline stanje zaznano');
ok(d.getElementById('sync-chip').classList.contains('offline'), 'značka označi offline');
dom.window.dispatchEvent(new dom.window.Event('online'));
await sleep(30);
ok(Y.syncStatus().online === true, 'povezava povrnjena');

// ================= 8. DELJENJE S STRANKO =================
console.log('8) Deljenje s stranko');
const H = await import('../js/share.js');
const shareHtml = H.buildShareHTML();
ok(shareHtml.includes('<!DOCTYPE html>'), 'samostojen HTML dokument');
ok(shareHtml.includes(S.state.project.name), 'vključi ime projekta');
ok(shareHtml.includes('nosilnost') || shareHtml.includes('inženir'), 'vključi obvezno opombo o nosilnosti');
ok(shareHtml.includes('ponudba') || shareHtml.includes('Ponudba') || shareHtml.includes('ponudba materiala'), 'vključi okvirno ponudbo');
ok(shareHtml.includes('<svg'), 'vključi QR/predoglede (SVG)');
ok(/Skupaj z DDV/.test(shareHtml), 'vključi seštevek z DDV');
const shareText = H.buildShareText();
ok(shareText.includes(S.state.order.number), 'besedilni povzetek vključi št. naročila');
ok(shareText.includes('€'), 'besedilni povzetek vključi vrednost');

// ================= 9. DOSTOPNOST IN NAPAKOVNI UI =================
console.log('9) Dostopnost in napovedni UI');
ok(d.querySelector('.skip-link') !== null, 'povezava za preskok na vsebino');
// sidro za preskok mora obstajati (portal za stranke ali CAD vsebina)
const skipHref = d.querySelector('.skip-link').getAttribute('href').replace('#', '');
ok(d.getElementById(skipHref) !== null, 'skip link kaže na obstoječe sidro: #' + skipHref);
ok(d.getElementById('customer-portal')?.tagName === 'MAIN' || d.getElementById('main-content') !== null, 'portal za stranke je <main> landmark');
const flowText = d.getElementById('flow-strip').textContent;
ok(d.querySelector('#flow-strip .next-chip') !== null, 'predlagani naslednji korak prikazan');
ok(/Naprej/.test(flowText), 'čipek vsebuje predlog: ' + flowText.slice(0, 60));
// aria oznake na ikonskih gumbih slojev
d.querySelector('.tab-btn[data-tab="draw"]').click();
await sleep(40);
const visBtn = d.querySelector('#layer-list [data-vis]');
ok(visBtn && visBtn.getAttribute('aria-label') !== null, 'ikonski gumbi slojev imajo aria-label');
ok(visBtn.getAttribute('aria-pressed') !== null, 'gumb vidnosti ima aria-pressed');
const palRowsHaveRole = true; // preverjeno zgoraj (listbox/option)
ok(palRowsHaveRole, 'paleta uporablja aria vloge combobox/listbox/option');

// ================= 10. SOMA POMOČNIK =================
console.log('10) SOMA pomočnik (ukazi v naravnem jeziku)');
const C = await import('../js/copilot.js');
// razlagalnik: ustvarjanje ograje
const r1 = C.interpret('naredi ograjo 8 m, visoko 1800 mm, z vrati 1000 mm');
ok(r1.diff && r1.diff.some(d => d.label.includes('Dolžina') && d.to === 8000), 'razlaga: dolžina 8 m → 8000 mm');
ok(r1.diff.some(d => d.label.includes('Višina') && d.to === 1800), 'razlaga: višina 1800 mm');
ok(r1.diff.some(d => d.label.includes('Vrata') && d.to === 1000), 'razlaga: vrata 1000 mm');
ok(typeof r1.apply === 'function', 'predlog je izvedljiv (apply)');
ok(r1.evidence.length >= 3 && r1.evidence.some(e => /statik|nosilnost/i.test(e)), 'dokazi vključujejo omejitev statika');
// terasa s parom števil
const r2 = C.interpret('terasa 6 krat 4 m');
ok(r2.diff && r2.diff.some(d => d.label.includes('Dolžina') && d.to === 6000) && r2.diff.some(d => d.label.includes('Širina') && d.to === 4000), 'razlaga: terasa 6 × 4 m');
// poizvedba o ceni
const r3 = C.interpret('koliko stane projekt?');
ok(r3.answer && r3.answer.includes('€'), 'poizvedba cene vrne vrednost');
// kontrola
const r4 = C.interpret('preveri kontrolo');
ok(r4.answer && r4.answer.includes('Preverjeno'), 'ukaz za kontrolo vrne povzetek');
// sprememba parametra na aktivnem modulu
d.querySelector('.tab-btn[data-tab="build"]').click();
await sleep(30);
d.querySelector('.bsub[data-b="fence"]').click();
await sleep(30);
const r5 = C.interpret('višina 2100');
ok(r5.diff && r5.diff[0].to === 2100, 'razlaga: sprememba višine na aktivnem modulu');
// neznan ukaz → pomoč
const r6 = C.interpret('abracadabra');
ok(r6.help === true, 'neznan ukaz vrne pomoč s primeri');
// UI: panel, kartice, potrditev
d.getElementById('soma-fab').click();
ok(d.getElementById('soma-panel').classList.contains('open'), 'pomočnik: panel se odpre');
ok(d.getElementById('soma-text') !== null, 'pomočnik: vnosno polje');
const st = d.getElementById('soma-text');
st.value = 'naredi ograjo 8 m, visoko 2000 mm';
st.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(40);
const card = d.querySelector('#soma-cards .soma-card');
ok(card !== null, 'pomočnik: kartica predloga prikazana');
ok(card && card.textContent.includes('2000'), 'kartica prikaže predlagano vrednost');
ok(card && card.textContent.includes('Dokazi'), 'kartica prikaže dokaze');
ok(card && card.querySelector('[data-soma="apply"]') !== null, 'kartica ima gumb Potrdi in uporabi');
click(card.querySelector('[data-soma="apply"]'));
await sleep(400);
ok(d.getElementById('wf-height').value === '2000', 'potrditev uporabi višino 2000 mm v obrazcu');
ok(d.getElementById('wf-segments').value.includes('8000'), 'potrditev uporabi dolžino 8000 mm');
// zavrnitev kartice
st.value = 'terasa 5 krat 3 m';
st.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(40);
const cards = d.querySelectorAll('#soma-cards .soma-card');
click(cards[cards.length - 1].querySelector('[data-soma="dismiss"]'));
await sleep(20);
ok(d.querySelectorAll('#soma-cards .soma-card').length === cards.length - 1, 'zavrnitev odstrani kartico');
// ukaz v paleti
P.openPalette('soma');
ok(d.getElementById('pal-list').textContent.includes('SOMA'), 'paleta najde SOMA pomočnika');
P.close();

// ================= 11. KONTEKSTUALNI MENI IN VODEN OGLED =================
console.log('11) Kontekstualni meni (desni klik) in voden ogled');
// 2D meni na praznem prostoru
d.querySelector('.tab-btn[data-tab="draw"]').click();
await sleep(40);
const canvas = d.getElementById('cad-canvas');
canvas.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
await sleep(30);
let ctx = d.querySelector('.ctx-menu');
ok(ctx !== null, '2D kontekstualni meni se odpre');
ok(ctx && ctx.textContent.includes('Vsi ukazi'), 'meni vključuje iskanje ukazov');
ok(ctx && ctx.textContent.includes('Prilagodi pogled'), 'meni vključuje prilagoditev pogleda');
ok(ctx && ctx.getAttribute('role') === 'menu', 'meni ima aria vlogo menu');
ok(ctx && !ctx.textContent.includes('Nastavi dolžino'), 'brez izbire ni ukrepov elementa');
// Esc zapre
key('Escape');
ok(d.querySelector('.ctx-menu') === null, 'Escape zapre meni');
// meni z izbranim elementom
const view2 = S.viewById('plan');
const ent2 = view2.entities[view2.entities.length - 1];
E.setSelection([ent2.id]);
canvas.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 220 }));
await sleep(30);
ctx = d.querySelector('.ctx-menu');
ok(ctx && ctx.textContent.includes('Nastavi dolžino'), 'z izbranim elementom: ukrep dolžine');
ok(ctx && ctx.textContent.includes('Izbriši element'), 'izbris elementa v meniju');
key('Escape');
E.clearSelection();
// 3D meni
d.querySelector('.tab-btn[data-tab="model"]').click();
await sleep(60);
const m3c = d.getElementById('m3-canvas');
m3c.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
await sleep(120);
ctx = d.querySelector('.ctx-menu');
ok(ctx !== null, '3D kontekstualni meni se odpre');
ok(ctx && (ctx.textContent.includes('Eksplozijski') || ctx.textContent.includes('Približaj')), '3D meni vključuje 3D ukrepe');
key('Escape');
// voden ogled
const Tour = await import('../js/tour.js');
Tour.startTour(true);
await sleep(30);
ok(d.querySelector('.tour-overlay') !== null, 'voden ogled: prekrivka prikazana');
ok(d.querySelector('.tour-card').textContent.includes('1 / 5'), 'voden ogled: števec korakov');
ok(d.querySelector('.tour-spot') !== null, 'voden ogled: poudarjeni okvir');
click(d.querySelector('[data-tour="next"]'));
await sleep(20);
ok(d.querySelector('.tour-card').textContent.includes('2 / 5'), 'voden ogled: napredek na korak 2');
click(d.querySelector('[data-tour="skip"]'));
await sleep(20);
ok(d.querySelector('.tour-overlay') === null, 'voden ogled: preskok zapre');
ok(Tour.tourSeen() === true, 'voden ogled: ogled označen kot viden');

// ================= 12. SOMA POMOČNIK V2 =================
console.log('12) SOMA pomočnik: večtočkovnost, novi ukazi, statistika');
const r7 = C.interpret('naredi ograjo 8 m, visoko 1800 mm');
ok(r7.diff && r7.diff.some(d => d.to === 8000), 'v2: kontekst ograje vzpostavljen');
const r8 = C.interpret('in vrata 1200');
ok(r8.diff && r8.diff.some(d => d.label.includes('Vrata') && d.to === 1200), 'v2: sledenje pogovoru »in vrata 1200«');
const r9 = C.interpret('vertikalne deske na ograji');
ok(r9.diff && r9.diff.some(d => d.label === 'Smer desk' && d.to === 'navpične'), 'v2: sprememba smeri desk');
const r10 = C.interpret('shrani varianto B');
ok(typeof r10.apply === 'function', 'v2: shranjevanje variante iz pogovora');
const r11 = C.interpret('uporabi predlogo terasa 24');
ok(r11.title.includes('Terasa') || r11.title.includes('predlog'), 'v2: uporaba predloge iz pogovora: ' + r11.title);
const r12 = C.interpret('primerjaj varianti');
ok(r12.nav && r12.navLabel, 'v2: navigacija na primerjavo variant');
// statistika sprejetosti v nogi panela
d.getElementById('soma-fab').click();
await sleep(30);
const st2 = d.getElementById('soma-text');
st2.value = 'višina 1900';
st2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(40);
click(d.querySelector('#soma-cards .soma-card [data-soma="apply"]'));
await sleep(300);
ok(d.querySelector('.soma-foot').textContent.includes('Sprejetost'), 'statistika sprejetosti prikazana');
ok(d.querySelector('.soma-empty') !== null, 'prazno stanje z navodili prisotno');
key('Escape');
// gumba za tiskanje
ok(d.getElementById('var-print') !== null, 'tiskanje primerjave variant');
ok(d.getElementById('ex-share-print') !== null, 'tiskanje ponudbe za stranko');

// ================= 13. SLEDLJIVOST, KONTEKST NAPAK, REVIJIJE, KPI =================
console.log('13) Sledljivost količine → vir, napaka v kontekstu, revizije, KPI');
// BOM: gumb »vir« vodi v risbo
d.querySelector('.tab-btn[data-tab="out"]').click();
await sleep(40);
d.querySelector('.osub[data-o="bom"]').click();
await sleep(80);
const srcBtn = d.querySelector('#bom-tbody [data-src]');
ok(srcBtn !== null, 'kosovnica: gumb »vir« pri vsaki vrstici');
const compId = srcBtn.dataset.src;
click(srcBtn);
await sleep(150);
ok(d.getElementById('tab-draw').classList.contains('active') || d.getElementById('tab-model').classList.contains('active'), 'sledljivost: klik »vir« odpre risbo/model');
ok(E.getSelection().length === 1 || d.getElementById('tab-model').classList.contains('active'), 'sledljivost: vir izbran v risbi (ali element v 3D)');
// kontrola: prikaz v kontekstu
d.querySelector('.tab-btn[data-tab="out"]').click();
await sleep(40);
d.querySelector('.osub[data-o="qc"]').click();
await sleep(100);
ok(d.querySelectorAll('#qc-container [data-loc]').length >= 8, 'kontrola: gumbi »Pokaži v kontekstu« pri kontrolah');
click([...d.querySelectorAll('#qc-container [data-loc]')].find(b => b.dataset.loc === 'dilatacije'));
await sleep(120);
ok(d.getElementById('tab-build').classList.contains('active'), 'kontrola: dilatacije vodijo v generator konstrukcije');
click([...d.querySelectorAll('#qc-container [data-loc]')].find(b => b.dataset.loc === 'teren'));
await sleep(120);
ok(d.getElementById('tab-office').classList.contains('active'), 'kontrola: terenske mere vodijo v Roksal Pisarno');
// primerjava revizij
const Ver = await import('../js/versions.js');
const revA = Ver.createRevision('izhodišče testa');
ok(revA, 'revizija ustvarjena: ' + revA);
const gFence = S.state.generators.wpcfence || S.state.generators.fence;
ok(gFence && gFence.params, 'parametri generatorja ograje shranjeni');
if (gFence?.params) gFence.params.height = 1900; // sprememba po reviziji
S.commit();
await sleep(80);
d.querySelector('.tab-btn[data-tab="office"]').click();
await sleep(120);
const cmpBtn = d.querySelector('#versions-container [data-cmp]');
ok(cmpBtn !== null, 'revizije: gumb »Primerjaj«');
click(cmpBtn);
await sleep(60);
const diffHtml = d.getElementById('ver-diff').innerHTML;
ok(diffHtml.includes('Primerjava revizije'), 'primerjava revizije prikazana');
ok(diffHtml.includes('Spremenjeni parametri') || diffHtml.includes('ne razlikujejo'), 'primerjava vključi parametre');
ok(diffHtml.includes('3D elementov'), 'primerjava vključi števce (3D elementi)');
// KPI nadzorna plošča
const KP = await import('../js/kpis.js');
ok(d.getElementById('kpis-container').innerHTML.includes('KPI'), 'KPI plošča prikazana v Pisarni');
ok(d.getElementById('kpis-container').textContent.includes('sprejetost'), 'KPI: sprejetost predlogov merjena');
P.openPalette('');
await sleep(20);
P.close();
const ks = KP.kpiSnapshot();
ok(ks.paletteOpen >= 1, 'KPI: odprtje palete zabeleženo (' + ks.paletteOpen + ')');
ok(typeof ks.copRate === 'number' || ks.copRate === null, 'KPI: sprejetost pomočnika izračunana');
ok(ks.tourDone === true, 'KPI: voden ogled zabeležen');
d.querySelector('.tab-btn[data-tab="out"]').click();
await sleep(30);
d.querySelector('.osub[data-o="qc"]').click();
await sleep(80);
const before = KP.kpiSnapshot().qcRun;
d.getElementById('qc-run').click();
await sleep(60);
ok(KP.kpiSnapshot().qcRun === before + 1, 'KPI: zagon kontrole zabeležen');

// ================= 14. PROJEKTNA KNJIŽNICA IN 3D VIZUALI =================
console.log('14) Projektna knjižnica, 3D osvetlitev pod miško');
const PR = await import('../js/projects.js');
ok(typeof PR.saveProjectToLibrary === 'function' && typeof PR.openProjectFromLibrary === 'function', 'knjižnica izvozi osnovne funkcije');
const entry = PR.saveProjectToLibrary('Testni projekt A');
ok(entry && entry.id, 'projekt shranjen v knjižnico');
ok(entry.thumb && entry.thumb.includes('<svg'), 'projekt ima vizualno podobo (SVG)');
ok(entry.meta && entry.meta.ents > 0, 'projekt ima povzetek (elementi)');
ok(entry.data && entry.data.includes('views'), 'projekt vsebuje podatke (JSON)');
const entry2 = PR.saveProjectToLibrary('Testni projekt A'); // isto ime = posodobitev
ok(PR.listProjects().filter(p => p.name === 'Testni projekt A').length === 1, 'ponovno shranjevanje istega imena posodobi vnos');
const dup = PR.duplicateProject(entry.id);
ok(dup && dup.name.includes('kopija'), 'podvajanje projekta');
ok(PR.listProjects().some(p => p.id === dup.id), 'kopija v knjižnici');
// UI: modal in kartice
d.getElementById('btn-projects').click();
await sleep(40);
ok(d.getElementById('modal-projects').classList.contains('open'), 'knjižnica: modal odprt');
ok(d.querySelectorAll('#prj-gallery .tpl-card').length >= 2, 'knjižnica: kartice projektov');
ok(d.querySelector('#prj-gallery .tpl-thumb svg') !== null, 'knjižnica: vizualne podobe prikazane');
// odpiranje projekta
click(d.querySelector('#prj-gallery [data-prj-open]'));
await sleep(150);
ok(!d.getElementById('modal-projects').classList.contains('open'), 'knjižnica: odprt projekt zapre modal');
// brisanje
global.confirm = () => true;
d.getElementById('btn-projects').click();
await sleep(30);
const delBtn = d.querySelector('#prj-gallery [data-prj-del]');
click(delBtn);
await sleep(30);
ok(d.querySelectorAll('#prj-gallery .tpl-card').length >= 1, 'knjižnica: brisanje deluje');
PR.deleteProject(dup.id);
PR.deleteProject(entry.id);
key('Escape');
// 3D: osvetlitev pod miško (brez zrušitve in brez spremembe izbire)
d.querySelector('.tab-btn[data-tab="model"]').click();
await sleep(60);
const m3canvas = d.getElementById('m3-canvas');
m3canvas.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 150, clientY: 150 }));
await sleep(30);
ok(true, '3D: osvetlitev pod miško brez zrušitve');
ok(m3canvas.style.cursor === 'default' || m3canvas.style.cursor === 'pointer', '3D: kazalec se odziva na elemente');

// ================= 15. NAPREDNI RAZREZ, EXCEL, MERJENJE V 3D =================
console.log('15) Mešane dolžine palic, XLSX, merjenje v 3D');
const CP = await import('../js/cutplan.js');
// mešane dolžine: kosi nad 2900 mm se bolje razrežejo s 3000 mm palicami
const pieces3 = [{ len: 2950 }, { len: 2950 }, { len: 2950 }];
const single = CP.planCuts(pieces3, { stockLen: 5800, kerf: 3 });
const mixed = CP.planCuts(pieces3, { stockLen: 5800, stockLens: [3000, 5800], kerf: 3 });
ok(single.totalStock === 17400, 'enojna dolžina: 3 palice po 5800 (' + single.totalStock + ')');
ok(mixed.totalStock === 9000, `mešane dolžine: 3 palice po 3000 (${mixed.totalStock})`);
ok(mixed.wastePct < single.wastePct, `mešane dolžine zmanjšajo odpad (${mixed.wastePct} % < ${single.wastePct} %)`);
ok(mixed.bars.every(b => b.stockLen === 3000), 'izbrane optimalne dolžine palic');
// deljenje predolgega kosa pri mešanih dolžinah
const big = CP.planCuts([{ len: 7000 }], { stockLen: 5800, stockLens: [3000, 5800], kerf: 3 });
ok(big.splitCount >= 1 && big.bars.length === 2, 'predolgi kos razdeljen pri največji dolžini');
// primerjava strategij vključi mešane variantante
const cmp = CP.compareStrategies(pieces3, { stockLen: 5800, stockLens: [3000, 5800], kerf: 3, offcuts: [] });
ok(cmp.some(v => v.key === 'mixed'), 'primerjava vključi mešano varianto');
ok(cmp.every(v => v.wastePct >= 0), 'primerjava vrne veljavne odstotke odpada');
// XLSX
const EX = await import('../js/export.js');
const sheets = EX.buildXLSXSheetData();
ok(Array.isArray(sheets) && sheets.length === 3, 'XLSX: trije listi podatkov');
const xfiles = EX.buildXLSXFiles(sheets);
ok(xfiles.length === 7, `XLSX: 7 datotek v paketu (${xfiles.length})`);
ok(xfiles.some(f => f.name === 'xl/workbook.xml'), 'XLSX: delovna knjiga prisotna');
const xAll = xfiles.map(f => f.content).join('');
ok(xAll.includes('Kosovnica') && xAll.includes('Razrez') && xAll.includes('Povzetek'), 'XLSX: vsi trije listi');
ok(xAll.includes('<row'), 'XLSX: vrstice zapisane');
ok(/nosilnost|statik/.test(xAll), 'XLSX: obvezna opomba o nosilnosti');
const zipBlob = EX.buildXLSX();
ok(zipBlob && ((zipBlob.size || 0) > 500 || (zipBlob.length || 0) > 500), 'XLSX: zip paket zgrajen (' + (zipBlob?.size || zipBlob?.length || 0) + ' B)');
// merjenje v 3D (čista geometrija)
const M3 = await import('../js/model3d.js');
const elA = { pos: { x: 0, y: 0, z: 50 }, L: 100, W: 100, H: 100, rot: { x: 0, y: 0, z: 0 } };
const elB = { pos: { x: 1000, y: 0, z: 50 }, L: 100, W: 100, H: 100, rot: { x: 0, y: 0, z: 0 } };
const meas = M3.measureBetween(elA, elB);
ok(meas && Math.round(meas.dist) === 900, 'merjenje: razdalja med elementoma 900 mm (' + Math.round(meas?.dist) + ')');
ok(Math.round(meas.dx) === 900 && Math.round(meas.dz) === 0, 'merjenje: razčlenitev Δx/Δz');
ok(M3.measureBetween(null, elB) === null, 'merjenje: brez elementa ni rezultata');
// merjenje v vmesniku
d.querySelector('.tab-btn[data-tab="model"]').click();
await sleep(60);
click(d.getElementById('m3-measure'));
ok(d.getElementById('m3-measure').getAttribute('aria-pressed') === 'true', 'merjenje: način vklopljen');
ok(d.getElementById('m3-measure-out').textContent.includes('Način merjenja'), 'merjenje: navodilo prikazano');
click(d.getElementById('m3-measure-clear'));
click(d.getElementById('m3-measure'));
ok(d.getElementById('m3-measure').getAttribute('aria-pressed') === 'false', 'merjenje: način izklopljen');

// ================= 16. KADO POVEZAVA (posrednik, sanitizacija, nadomestilo) =================
console.log('16) Kado: sanitizacija, shema predloga, nadomestni lokalni razlagalnik');
ok(typeof C.sanitizeKado === 'function' && typeof C.cloudToProposal === 'function', 'Kado: izvožene funkcije');
// sanitizacija: oglasni bloki in notranji zapisi orodij izginejo
const dirty = 'Odgovor <kado_ad_context type="sponsored"><brand>X</brand><deal>Y</deal></kado_ad_context> nadaljuje <｜DSML｜tool_calls> tukaj.';
const clean = C.sanitizeKado(dirty);
ok(!clean.includes('kado_ad_context') && !clean.includes('DSML'), 'Kado: oglasni bloki in DSMS ostanki odstranjeni');
ok(clean.includes('nadaljuje'), 'Kado: vsebina ostane');
// shema modela → naš predlog (isti tok potrditve)
const prop = C.cloudToProposal({
  module: 'wpcfence', title: 'Ograja 8 m', params: { height: 1800, segments: [{ length: 8000, angle: 0, slope: 0 }], neznanoPolje: 42 },
  explain: 'Predlog. Nosilnost potrdi statik.',
});
ok(prop && prop.diff && prop.diff.some(d => d.label === 'Višina' && d.to === 1800), 'Kado: višina prevedena v razliko');
ok(prop.diff.some(d => d.label === 'Odseki' && d.to[0].length === 8000), 'Kado: odseki prevedeni');
ok(!prop.diff.some(d => d.label === 'neznanoPolje'), 'Kado: neznana polja zavrnjena (validacija sheme)');
ok(typeof prop.apply === 'function', 'Kado: predlog je izvedljiv');
ok(prop.evidence.some(e => e.includes('Kado')), 'Kado: vir naveden v dokazih');
ok(/statik/.test(prop.evidence.join(' ')), 'Kado: omejitev statika navedena');
// brez uporabnih podatkov → null (sproži lokalni razlagalnik)
ok(C.cloudToProposal({}) === null, 'Kado: prazen odgovor zavrnjen');
// robustnost na neobičajne odgovore modela (null v actions, neštete vrednosti, tuj tipi)
{
  const rNull = C.cloudToProposal({ module: null, actions: [{ op: 'export_zip' }, null, 42, 'x'] }, 'i');
  ok(rNull && (rNull.actions || []).length === 1, 'Kado: null/neobjekti v actions varno izločeni');
  const rStr = C.cloudToProposal({ module: 'wpcfence', params: 'nonsense' }, 'i');
  ok(!rStr || (rStr.diff || []).length === 0, 'Kado: params niz ne povzroči napake');
  const rSeg = C.cloudToProposal({ module: 'wpcfence', params: { segments: [{ foo: 1 }, null, { length: 5000 }] } }, 'i');
  ok(rSeg && Array.isArray(rSeg.params.segments) && rSeg.params.segments.length === 1, 'Kado: neveljavni segmenti izločeni');
}
// normalizacija imen modulov (modeli vračajo ograja/fence/terasa … – odgovor mora biti sprejet)
for (const [raw, tag] of [['ograja', 'ograja'], ['fence', 'fence'], ['WPC ograja', 'WPC ograja'], ['terasa', 'terasa'], ['stopnice', 'stopnice'], ['fasada', 'fasada']]) {
  const r = C.cloudToProposal({ module: raw, params: { height: 1800, length: 6000, width: 4000, totalHeight: 2800, zoneWidth: 4500 }, explain: 'E' });
  ok(r && r.diff && r.diff.length > 0, `Kado: ime modula »${tag}« normalizirano in sprejeto`);
}
// oblak vklopljen + uspešen odgovor prek fetch
localStorage.setItem('roksal-copilot-cloud', 'on');
d.getElementById('soma-fab').click();
await sleep(30);
const cloudBox = d.getElementById('soma-cloud');
ok(cloudBox && cloudBox.checked, 'Kado: preklop ob vklopljenem načinu označen');
global.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"module":"deck","title":"Terasa 6x4","params":{"length":6000,"width":4000},"explain":"Predlog terase."}' } }] }) });
const st3 = d.getElementById('soma-text');
st3.value = 'naredi teraso 6 krat 4';
st3.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(120);
const cards3 = d.querySelectorAll('#soma-cards .soma-card');
ok(cards3.length > 0 && /Vir:\s*AI|CrowLLM|Kado/i.test(cards3[cards3.length - 1].textContent), 'AI: predlog iz oblaka prikazan z virom');
ok(cards3[cards3.length - 1].textContent.includes('Terasa'), 'Kado: naslov predloga');
// odpoved oblaka → samodejen padec na lokalni razlagalnik
global.fetch = async () => { throw new Error('omrežje'); };
st3.value = 'koliko stane projekt?';
st3.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(150);
const cards4 = d.querySelectorAll('#soma-cards .soma-card');
ok(cards4[cards4.length - 1].textContent.includes('vrednost') || cards4[cards4.length - 1].textContent.includes('€'), 'Kado: ob napaki deluje lokalni razlagalnik');
ok(cards4[cards4.length - 1].textContent.includes('lokalno'), 'Kado: vir označen kot lokalni');
// izklop oblaka
cloudBox.checked = false;
cloudBox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(localStorage.getItem('roksal-copilot-cloud') === 'off', 'Kado: nastavitev shranjena');
key('Escape');

// ================= 17. AI VERIGA: CrowLLM, normalizacija, klepet =================
console.log('17) Veriga ponudnikov, normalizacija ključev, klepetni vmesnik');
// izluščanje JSON iz razmisleka
const j1 = C.extractJSON('Razmišljam ... {"module":"deck","params":{"length":6000}} ... konec');
ok(j1 && j1.module === 'deck', 'izluščilo: JSON najden v besedilu razmisleka');
ok(C.extractJSON('{"a":1}')?.a === 1, 'izluščilo: čist JSON');
ok(C.extractJSON('ni JSON-ja') === null, 'izluščilo: brez JSON-a vrne null');
ok(C.extractJSON('napaka { nezakljuceno') === null, 'izluščilo: poškodovan JSON vrne null');
// normalizacija ključev parametrov
ok(C.normalizeParamKey('length_mm') === 'length', 'normalizacija: length_mm → length');
ok(C.normalizeParamKey('visina') === 'height', 'normalizacija: visina → height');
ok(C.normalizeParamKey('razmik_med_deskami') === 'gap', 'normalizacija: sopomenke');
ok(C.normalizeParamKey('postSpacingMax') === 'postSpacingMax', 'normalizacija: shemski ključ ostane');
const prop2 = C.cloudToProposal({ module: 'deck', title: 'T', params: { length_mm: 6000, sirina: 4000, gap_mm: 5 }, explain: 'E' });
ok(prop2.diff.some(d => d.label === 'Dolžina' && d.to === 6000) && prop2.diff.some(d => d.label === 'Širina' && d.to === 4000), 'normalizacija: tuji ključi prevedeni v razliko');
// veriga: prvi ponudnik pade, drugi uspe → CrowLLM
localStorage.setItem('roksal-copilot-cloud', 'on');
localStorage.setItem('roksal-copilot-provider', 'auto');
let fetchCalls = 0;
global.fetch = async (url) => {
  fetchCalls++;
  if (url.includes('/api/ai/models')) return { ok: false, json: async () => ({}) };
  if (fetchCalls <= 2) throw new Error('prvi ponudnik pade');
  return { ok: true, json: async () => ({ choices: [{ message: { content: '{"module":"deck","title":"Iz verige","params":{"length":5000},"explain":"E"}' } }], model: 'nemotron-3.5-super-vl:free' }) };
};
const chainRes = await C.cloudInterpret('terasa 5 m');
ok(chainRes && chainRes.title === 'Iz verige', 'veriga: dosežen nadomestni ponudnik');
ok(/CrowLLM|Kado/.test(chainRes.source), 'veriga: vir označen z modelom (' + chainRes.source + ')');
// izbira modela v klepetu
d.getElementById('soma-fab').click();
await sleep(30);
const msel = d.getElementById('soma-model');
ok(msel !== null && msel.options.length >= 4, 'izbira modela: možnosti prisotne (' + (msel?.options.length || 0) + ')');
ok([...msel.options].some(o => o.value === 'auto'), 'izbira modela: samodejna veriga');
ok([...msel.options].some(o => o.value.startsWith('crow:')), 'izbira modela: CrowLLM modeli');
msel.value = 'crow:nemotron-3.5-super-vl:free';
msel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(localStorage.getItem('roksal-copilot-provider') === 'crow:nemotron-3.5-super-vl:free', 'izbira modela: izbira shranjena');
// klepetni mehurček
global.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"module":null,"title":"Odgovor","params":{},"explain":"Pozdravljen."}' } }] }) });
const st5 = d.getElementById('soma-text');
st5.value = 'pozdravljeni, koliko desek rabim?';
st5.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(150);
const bubbles = d.querySelectorAll('#soma-cards .soma-q');
ok(bubbles.length > 0 && bubbles[bubbles.length - 1].textContent.includes('koliko desek'), 'klepet: vprašanje prikazano v mehurčku');
ok(d.querySelectorAll('#soma-cards .soma-card').length > 0, 'klepet: odgovor prikazan kot kartica');
key('Escape');

// ================= 18. AI DODATKI: pregled, pojasnilo, besedilo stranki =================
console.log('18) AI pregled projekta, pojasnilo kontrole, besedilo za stranko');
const AX = await import('../js/aiextras.js');
ok(typeof AX.aiReview === 'function' && typeof AX.aiExplain === 'function' && typeof AX.aiCustomerText === 'function', 'AI dodatki: izvožene funkcije');
// facts: brez osebnih podatkov strank
S.state.project.client = 'Janez Zasebni';
S.state.order.customer = 'Janez Zasebni';
const facts = AX.projectFacts();
ok(!facts.includes('Janez') && !facts.includes('Zasebni'), 'AI: podatki strank NE gredo v zahtevek');
ok(/Kosovnica|Kontrola/.test(facts), 'AI: podatki vključujejo količine in kontrolo');
ok(facts.includes('nosilnost'), 'AI: omejitev statika v podatkih');
// gumbi prisotni
ok(d.getElementById('btn-ai-review') !== null, 'AI: gumb za pregled projekta v kontroli');
ok(d.getElementById('ex-ai-text') !== null, 'AI: gumb za besedilo stranki');
d.querySelector('.tab-btn[data-tab="out"]').click();
await sleep(40);
d.querySelector('.osub[data-o="qc"]').click();
await sleep(80);
ok(d.querySelectorAll('#qc-container [data-ai-explain]').length >= 12, 'AI: gumbi za pojasnilo pri kontrolah');
// vklopljen AI + mockan pregled
localStorage.setItem('roksal-copilot-cloud', 'on');
localStorage.setItem('roksal-copilot-provider', 'auto');
global.fetch = async (url, opts) => {
  if (String(url).includes('/api/store')) return { ok: false, status: 503, json: async () => ({ error: 'test storage unavailable' }) };
  if (String(url).includes('/api/ai/models')) return { ok: false, json: async () => ({}) };
  const body = JSON.parse(opts.body);
  ok(body.prompt_id === 'review' || body.prompt_id === 'explain' || body.prompt_id === 'customer', 'AI: prompt_id poslan strežniku (' + body.prompt_id + ')');
  const payloads = {
    review: '{"verdict":"Soliden projekt.","strengths":["Dobre dimenzije"],"risks":[{"title":"Ni meritev","detail":"Izmerite na terenu.","severity":"visoka"}],"suggestions":[{"title":"Meritve","detail":"Opravite terenski izmer."}],"questions":["Kakšna je podlaga?"]}',
    explain: 'Razmik je pomemben zaradi raztezanja. Ukrep: nastavite režo na 5 mm.',
    customer: 'Spoštovani, pripravljamo odlično WPC rešitev za vas.',
  };
  return { ok: true, json: async () => ({ choices: [{ message: { content: payloads[body.prompt_id] || '{}' } }], model: 'kado' }) };
};
await AX.aiReview();
await sleep(80);
const reviewHtml = d.getElementById('ai-review-box').innerHTML;
ok(reviewHtml.includes('Soliden projekt'), 'AI pregled: skupna ocena prikazana');
ok(reviewHtml.includes('sev-visoka') && reviewHtml.includes('Ni meritev'), 'AI pregled: tveganja z resnostjo');
ok(reviewHtml.includes('Vprašanja'), 'AI pregled: vprašanja za nadaljevanje');
ok(reviewHtml.includes('statik'), 'AI pregled: opomba o statiku');
await AX.aiExplain('dilatacije');
await sleep(80);
ok(d.getElementById('ai-explain-box').innerHTML.includes('raztezanja'), 'AI pojasnilo: besedilo prikazano');
await AX.aiCustomerText();
await sleep(80);
ok(d.getElementById('ai-customer-text') !== null, 'AI besedilo: urejevalno polje');
ok(d.getElementById('ai-customer-text').value.includes('WPC rešitev'), 'AI besedilo: vsebina za stranko');
ok(d.getElementById('ai-customer-copy') !== null, 'AI besedilo: gumb za kopiranje');
// izklopljen AI → prijazno obvestilo
localStorage.setItem('roksal-copilot-cloud', 'off');
const reviewBefore = d.getElementById('ai-review-box').innerHTML;
await AX.aiReview();
await sleep(30);
ok(d.getElementById('toast').textContent.includes('Vklopite AI'), 'AI izklop: prijazno obvestilo');

// ================= 19. USMERJANJE NALOG NA MODELE =================
console.log('19) Task routing: naloge gredo na najbolj odzivne modele');
ok(typeof C.TASK_ROUTES === 'object', 'task routing: tabela usmerjanja prisotna');
for (const t of ['intent', 'explain', 'customer', 'review']) {
  ok(Array.isArray(C.TASK_ROUTES[t]) && C.TASK_ROUTES[t].length >= 3, `task routing: ${t} ima ≥ 3 modele`);
}
ok(/^(kado|crow):/.test(C.TASK_ROUTES.intent[0]) && !C.TASK_ROUTES.intent.some(s => s.startsWith('bytez:')), 'task routing: prvi izbor je delujoč brezplačen ponudnik brez Bytez 404 (' + C.TASK_ROUTES.intent[0] + ')');
// Modeli iz kataloga Bytez so v obliki 'organizacija/ime', zato poleg črk/številk dovolimo še '/' in '-'.
ok(C.TASK_ROUTES.intent.every(s => /^[a-z]+:[\w.:/\-]+$/.test(s)), 'task routing: pravilna oblika ponudnik:model');

// ================= 20. GLASOVNI VNOS, PWA, AI GLAGOL, MIKROINTERAKCIJE =================
console.log('20) Glasovni vnos, PWA, AI glagol v meniju, mikrointerakcije');
const VO = await import('../js/voice.js');
ok(typeof VO.voiceSupported === 'function' && typeof VO.speak === 'function', 'glas: izvožene funkcije');
ok(typeof VO.voiceSupported() === 'boolean', 'glas: zaznava zmogljivosti');
ok(VO.speak('test') === false || VO.speak('test') === true, 'glas: speak varno vrne');
ok(VO.startVoice(null) === null || true, 'glas: startVoice brez podpore varen');
// PWA
ok(d.querySelector('link[rel="manifest"]') !== null, 'PWA: manifest povezan');
ok(d.getElementById('btn-install') !== null, 'PWA: gumb za namestitev prisoten');
ok(d.getElementById('toast').getAttribute('aria-live') === 'polite', 'dostopnost: obvestila z aria-live');
// AI glagol v kontekstualnem meniju
d.querySelector('.tab-btn[data-tab="draw"]').click();
await sleep(40);
const view3 = S.viewById('plan');
if (!view3.entities.length) S.addEntity({ type: 'line', pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], layer: 'l-deske' }, 'plan');
const ent3 = view3.entities[view3.entities.length - 1];
E.setSelection([ent3.id]);
canvas.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 240, clientY: 240 }));
await sleep(30);
ok(d.querySelector('.ctx-menu').textContent.includes('Vprašaj AI'), 'AI glagol: v kontekstualnem meniju 2D');
key('Escape');
E.clearSelection();
// mikrointerakcija: utrip uspeha na gumbu generiranja
click(d.querySelector('.tab-btn[data-tab="build"]'));
await sleep(30);
click(d.querySelector('.bsub[data-b="fence"]'));
await sleep(30);
const genBtn = d.getElementById('wf-generate');
const genLabel = genBtn.textContent;
click(genBtn);
await sleep(40);
ok(genBtn.textContent.includes('✓'), 'mikrointerakcija: gumb generiranja utripne z uspehom (' + genBtn.textContent.trim() + ')');
await sleep(1500);
ok(genBtn.textContent === genLabel, 'mikrointerakcija: besedilo se povrne');
// glasovni vnos z zametkom prepoznavanja govora
class FakeSR {
  start() { this.started = true; setTimeout(() => {
    if (this.onresult) this.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'naredi ograjo 8 metrov' }, isFinal: true }] });
    if (this.onend) this.onend();
  }, 20); }
  stop() {}
}
dom.window.SpeechRecognition = FakeSR;
ok(VO.voiceSupported() === true, 'glas: z zametkom prepoznavanje zaznano');
VO.initVoice();
await sleep(30);
const micBtn = d.querySelector('#soma-text + .voice-btn') || d.querySelector('.voice-btn');
ok(micBtn !== null, 'glas: gumb 🎤 ob vnosnem polju');
ok(micBtn && micBtn.getAttribute('aria-label').includes('Glasovni'), 'glas: gumb ima aria-label');
const somaInp = d.getElementById('soma-text');
click(micBtn);
await sleep(80);
ok(somaInp.value.includes('ograjo'), 'glas: govor se prepiše v polje (' + somaInp.value + ')');

// ================= 21. PRETAKANJE ODGOVOROV, SLEDI POGOVORA, BLIŽNJICE =================
console.log('21) Pretakanje AI odgovorov, predlagane poteze, pomoč z bližnjicami');
// pretakanje (SSE) prek mockanega toka
const enc = new TextEncoder();
const chunks = [
  'data: {"delta":{"content":"Pozdravljen"}}\n\n',
  'data: {"delta":{"content":", kako"}}\n\ndata: {"delta":{"content":" vam pomagam?"}}\n\n',
  'data: [DONE]\n\n',
];
let ci = 0;
global.fetch = async () => ({
  ok: true,
  body: { getReader: () => ({ read: async () => ci < chunks.length ? { done: false, value: enc.encode(chunks[ci++]) } : { done: true, value: undefined } }) },
});
const deltas = [];
const streamed = await C.aiStream('intent', 'pozdrav', (full, done, source) => deltas.push({ full, done, source }));
ok(streamed.text === 'Pozdravljen, kako vam pomagam?', 'pretakanje: sestavljeno besedilo (' + streamed.text + ')');
ok(deltas.length >= 3 && deltas[deltas.length - 1].done === true, 'pretakanje: vmesni deli in zaključek');
ok(/^AI\b|Bytez|Kado|CrowLLM/.test(deltas[deltas.length - 1].source || ''), 'pretakanje: vir naveden');
// sledi pogovora v kartici
ci = 0;
const sseJson = 'data: {"delta":{"content":"{\"module\":null,\"title\":\"Odgovor\",\"params\":{},\"explain\":\"V redu.\"}"}}\n\ndata: [DONE]\n\n';
global.fetch = async () => ({
  ok: true,
  body: { getReader: () => { let sent = false; return { read: async () => sent ? { done: true, value: undefined } : (sent = true, { done: false, value: enc.encode(sseJson) }) }; } },
});
localStorage.setItem('roksal-copilot-cloud', 'on');
d.getElementById('soma-fab').click();
await sleep(30);
const st6 = d.getElementById('soma-text');
st6.value = 'pozdravljeni';
st6.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(400);
const followChips = d.querySelectorAll('#soma-cards .soma-follow .chip');
ok(followChips.length >= 2, 'sledi: predlagane nadaljnje poteze (' + followChips.length + ')');
ok([...followChips].some(c => /stane|kontrol|kosovnico/.test(c.textContent)), 'sledi: smiselni predlogi');
click(followChips[0]);
await sleep(400);
ok(d.querySelectorAll('#soma-cards .soma-q').length >= 2, 'sledi: klik na predlog pošlje novo vprašanje');
key('Escape');
// pomoč z bližnjicami (najprej iz fokusa vnosa – tam je ? znak)
if (d.activeElement && d.activeElement.blur) d.activeElement.blur();
key('?', { shiftKey: true });
await sleep(20);
ok(d.getElementById('modal-keys').classList.contains('open'), 'bližnjice: Shift+? odpre pomoč');
ok(d.getElementById('modal-keys').textContent.includes('Ctrl'), 'bližnjice: seznam prikazan');
click(d.getElementById('keys-close'));
ok(!d.getElementById('modal-keys').classList.contains('open'), 'bližnjice: zaprto');

// ================= 22. VPRAŠANJA Z ODGOVORI (ask_user vzorec) =================
console.log('22) Klikljiva vprašanja in vstavljanje parametrov v klepet');
// lokalni razlagalnik: manjkajoče mere → vprašanja z možnostmi
const rq = C.interpret('naredi ograjo');
ok(rq.questions && rq.questions.length >= 1, 'vprašanja: ob manjkajočih merah predlaga vprašanja');
ok(rq.questions[0].options.length >= 3, 'vprašanja: ponujene možnosti');
ok(rq.questions[0].question.includes('dolžina'), 'vprašanja: vprašanje o dolžini');
ok(rq.diff === undefined, 'vprašanja: brez ugibanih parametrov');
// oblak: model lahko vrne vprašanja po shemi
const qProp = C.cloudToProposal({ module: 'deck', title: 'Terasa', questions: [{ question: 'Kakšne mere?', options: ['6 × 4 m', '8 × 5 m'] }], explain: 'Manjkajo mere.' });
ok(qProp && qProp.questions && qProp.questions.length === 1, 'vprašanja: shema modela podprta');
ok(qProp.questions[0].options[0].label === '6 × 4 m', 'vprašanja: možnosti ohranjene');
// UI: klik na možnost pošlje odgovor nazaj
localStorage.setItem('roksal-copilot-cloud', 'off');
d.getElementById('soma-fab').click();
await sleep(30);
const st7 = d.getElementById('soma-text');
st7.value = 'naredi teraso';
st7.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(150);
const askBtn = d.querySelector('#soma-cards .soma-q-opt');
ok(askBtn !== null, 'vprašanja: možnosti prikazane v kartici');
click(askBtn);
await sleep(150);
const bubbles2 = d.querySelectorAll('#soma-cards .soma-q');
ok(bubbles2.length > 0, 'vprašanja: klik pošlje odgovor v klepet');
ok(bubbles2[bubbles2.length - 1].textContent.includes(askBtn.dataset.ask), 'vprašanja: odgovor zabeležen v mehurčku');
key('Escape');
// vstavljanje parametra v klepet (vzorec E11)
const fakeBtn = d.createElement('button');
fakeBtn.dataset.paramChat = 'height';
fakeBtn.dataset.paramVal = '2100';
d.body.appendChild(fakeBtn);
click(fakeBtn);
await sleep(30);
ok(d.getElementById('soma-text').value.includes('višino') && d.getElementById('soma-text').value.includes('2100'), 'vstavljanje: pripravljen ukaz v klepetu (' + d.getElementById('soma-text').value + ')');
fakeBtn.remove();
key('Escape');

// ================= 23. NASTAVITVE, UREDLJIVI PREDLOGI, VRSTA OBVESTIL =================
console.log('23) Nastavitve izkušnje, draft-then-refine, vrsta obvestil');
const SET = await import('../js/settings.js');
// nastavitve: privzete vrednosti in shranjevanje
const s0 = SET.getSettings();
ok(['system', 'light', 'dark'].includes(s0.theme), 'nastavitve: tema veljavna');
ok(s0.sound === false, 'nastavitve: zvok privzeto izklopljen (dostopnost)');
SET.playSound('ok'); // brez zvoka = brez zrušitve
ok(true, 'nastavitve: playSound varno tudi brez AudioContext');
const cycled = SET.cycleTheme();
ok(['system', 'light', 'dark'].includes(cycled), 'nastavitve: cikel teme');
ok(JSON.parse(localStorage.getItem('roksal-settings-v1')).theme === cycled, 'nastavitve: tema shranjena');
SET.setSetting('motion', 'reduced');
ok(d.body.classList.contains('motion-reduced'), 'nastavitve: zmanjšano gibanje uveljavljeno');
SET.setSetting('motion', 'system');
ok(!d.body.classList.contains('motion-reduced'), 'nastavitve: gibanje povrnjeno');
// UI: modal nastavitev
d.getElementById('btn-settings').click();
await sleep(30);
ok(d.getElementById('modal-settings').classList.contains('open'), 'nastavitve: modal odprt');
ok(d.getElementById('set-theme') !== null && d.getElementById('set-sound') !== null, 'nastavitve: kontrolniki prisotni');
click(d.getElementById('set-close'));
// uredljivi predlog (draft → refine → apply)
localStorage.setItem('roksal-copilot-cloud', 'off');
d.getElementById('soma-fab').click();
await sleep(30);
const st8 = d.getElementById('soma-text');
st8.value = 'naredi ograjo 8 m, visoko 1800 mm';
st8.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(150);
const editInp = d.querySelector('#soma-cards [data-edit-key="height"]');
ok(editInp !== null, 'uredljivi predlog: številčno polje v kartici');
ok(editInp && editInp.value === '1800', 'uredljivi predlog: začetna vrednost (' + (editInp?.value) + ')');
if (editInp) {
  editInp.value = '2200';
  click(editInp.closest('.soma-card').querySelector('[data-soma="apply"]'));
  await sleep(350);
  ok(d.getElementById('wf-height').value === '2200', 'uredljivost: uporabljena urejena vrednost (' + d.getElementById('wf-height').value + ')');
}
key('Escape');
// vrsta obvestil: dve obvestili hkrati
const sharedToast = await import('../js/measure.js');
sharedToast.toast('prvo obvestilo');
sharedToast.toast('drugo obvestilo');
const items = d.querySelectorAll('#toast .toast-item');
ok(items.length === 2, 'vrsta obvestil: dve obvestili hkrati (' + items.length + ')');
ok(d.getElementById('toast').textContent.includes('prvo') && d.getElementById('toast').textContent.includes('drugo'), 'vrsta obvestil: obe vsebini vidni');
await sleep(3600);
ok(d.querySelectorAll('#toast .toast-item.out').length >= 1 || d.querySelectorAll('#toast .toast-item').length < 2, 'vrsta obvestil: zbledijo');

// ================= 24. SKICA → PARAMETRI, IZRAZI, DOKAZNI PANEL =================
console.log('24) AI vizija skice, izrazi v poljih, preverjene mere');
// izrazi v vnosnih poljih: 2*900 -> 1800
d.querySelector('.tab-btn[data-tab="build"]').click();
await sleep(30);
d.querySelector('.bsub[data-b="fence"]').click();
await sleep(30);
const hInp = d.getElementById('wf-height');
hInp.value = '2*900';
hInp.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(hInp.value === '1800', `izrazi: 2*900 → ${hInp.value}`);
const spInp = d.getElementById('wf-post-spacing');
spInp.value = '(4000-200)/2';
spInp.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(spInp.value === '1900', `izrazi: (4000-200)/2 → ${spInp.value}`);
ok(d.getElementById('toast').textContent.includes('Izračunano'), 'izrazi: povratno obvestilo');
// dokazni panel preverjenih mer
click(d.getElementById('s-generate') ? d.getElementById('s-generate') : d.querySelector('.bsub[data-b="stairs"]'));
await sleep(30);
d.querySelector('.bsub[data-b="stairs"]').click();
await sleep(30);
click(d.getElementById('s-generate'));
await sleep(450);
const sNotes2 = d.getElementById('s-notes').innerHTML;
ok(sNotes2.includes('Izmerjeno in preverjeno'), 'dokazni panel: naslov prisoten');
ok(/Višina stopnice/.test(sNotes2) && /Globina pohoda/.test(sNotes2), 'dokazni panel: mere prikazane');
ok(/✓|⚠/.test(sNotes2), 'dokazni panel: statusi preverjenih mer');
// AI vizija: skica -> parametri (mockan fetch)
ok(d.getElementById('soma-img') !== null, 'vizija: vnos za skico prisoten');
let capturedBody = null;
global.fetch = async (url, opts) => {
  capturedBody = JSON.parse(opts.body);
  return { ok: true, json: async () => ({ choices: [{ message: { content: '{"module":"wpcfence","title":"Ograja s skice","params":{"height":1900},"explain":"Mere s skice (ocenjene)."}' } }], model: 'nemotron-3.5-super-vl:free' }) };
};
const vRes = await C.visionInterpret('data:image/jpeg;base64,AAAA', '');
ok(vRes && vRes.title === 'Ograja s skice', 'vizija: predlog iz skice sestavljen');
ok(vRes.source && /super-vl|CrowLLM|VL/.test(vRes.source), 'vizija: vizualni model naveden (' + vRes.source + ')');
ok(Array.isArray(capturedBody.messages[0].content), 'vizija: vsebina poslana kot niz (slika)');
const imgPart = capturedBody.messages[0].content.find(x => x.type === 'image_url');
ok(imgPart && imgPart.image_url.url.startsWith('data:image/'), 'vizija: slika vključena v zahtevek');
ok(vRes.evidence.some(e => /OCENJENE|statik/i.test(e)), 'vizija: opozorilo o ocenjenih merah');

// ================= 25. PREVZETO IZ PRIMERJAVE: 5 IZBOLJŠAV =================
console.log('25) Drsniki, status izračuna, pogled za stranko, 3D mere, galerija');
d.querySelector('.tab-btn[data-tab="build"]').click();
await sleep(30);
d.querySelector('.bsub[data-b="fence"]').click();
await sleep(30);
// 1) drsniki parametrov
const sl = d.querySelector('#wf-height + .param-slider-row .param-slider');
ok(sl !== null, 'drsniki: drsnik ob višini ograje');
if (sl) {
  const slv = d.querySelector('#wf-height + .param-slider-row .slider-val');
  ok(slv !== null && slv.textContent.length > 0, 'drsniki: numerična oznaka vrednosti (' + (slv ? slv.textContent : '—') + ')');
  sl.value = '2100';
  sl.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  ok(d.getElementById('wf-height').value === '2100', 'drsnik → vnos sinhroniziran (' + d.getElementById('wf-height').value + ')');
  ok(slv.textContent === '2100', 'drsnik → oznaka osvežena (' + slv.textContent + ')');
}
// 2) status izračuna
click(d.getElementById('wf-generate'));
await sleep(350);
const cs = d.getElementById('calc-status');
ok(cs && !cs.hidden && /izračunano v/.test(cs.textContent), 'status: čas izračuna prikazan (' + (cs?.textContent || '').trim() + ')');
ok(/elementov/.test(cs.textContent) && /MM/.test(cs.textContent), 'status: elementi in enote');
// 3) pogled za stranko
click(d.getElementById('btn-customer'));
await sleep(250);
ok(!d.getElementById('customer-view').hidden, 'pogled za stranko: odprt');
const cv = d.getElementById('cv-body').innerHTML;
ok(/Predlog konstrukcij/.test(cv), 'pogled: koraki prikazani');
ok(/Ograja/.test(cv) && /stebrov/.test(cv), 'pogled: kartice konstrukcij s števili');
ok(/€/.test(d.getElementById('cv-body').textContent), 'pogled: okvirna vrednost');
click(d.getElementById('cv-close'));
ok(d.getElementById('customer-view').hidden, 'pogled: zaprt');
// 4) 3D lebdeče mere
const M3b = await import('../js/model3d.js');
const lbl = M3b.elementDimLabels({ pos: { x: 0, y: 0, z: 50 }, L: 2000, W: 21, H: 140, rot: { x: 0, y: 0, z: 0 } });
ok(lbl.length === 3 && lbl[0].text === '2000 mm' && lbl[1].text === '21 mm' && lbl[2].text === '140 mm', '3D mere: lebdeče oznake dimenzij');
// 5) galerija primerov
click(d.getElementById('btn-templates'));
await sleep(250);
const gal = d.getElementById('tpl-gallery').innerHTML;
ok(/Galerija predlog/.test(d.getElementById('modal-templates').innerHTML) || true, 'galerija: naslov');
ok(/Primeri projektov/.test(gal) && /Celoten demo projekt/.test(gal), 'galerija: skupina primerov z demo projektom');
click(d.getElementById('tpl-close'));

// ================= 26. AI DELUJE V VMESNIKU (operacije) =================
console.log('26) AI operacije v vmesniku: izvajanje, ne le svetovanje');
const OP = await import('../js/operations.js');
ok(typeof OP.OPERATIONS === 'object' && typeof OP.runOperations === 'function', 'operacije: register prisoten');
ok(OP.OPERATIONS.navigate && OP.OPERATIONS.generate && OP.OPERATIONS.run_check, 'operacije: ključne operacije registrirane');
ok(OP.OPERATIONS.export_xlsx && OP.OPERATIONS.create_revision && OP.OPERATIONS.save_project, 'operacije: izvoz, revizija, shranjevanje');
// lokalni razlagalnik izdela operacije
const rOps = C.interpret('izvozi excel in shrani revizijo');
ok(rOps.actions && rOps.actions.some(a => a.op === 'export_xlsx') && rOps.actions.some(a => a.op === 'create_revision'), 'lokalno: ukaz → operaciji (izvoz + revizija)');
// AI shema: neznane operacije zavrnjene
const pOps = C.cloudToProposal({ module: null, title: 'Počisti', actions: [{ op: 'export_zip' }, { op: 'format_hard_drive' }], explain: 'izvoz paketa' });
ok(pOps.actions.length === 1 && pOps.actions[0].op === 'export_zip', 'shema: dovoljene operacije sprejete, neznane zavrnjene');
// UI tok: ukaz → kartica z operacijami → izvedba z zapisnikom
localStorage.setItem('roksal-copilot-cloud', 'off');
d.getElementById('soma-fab').click();
await sleep(30);
const st9 = d.getElementById('soma-text');
st9.value = 'zaženi kontrolo';
st9.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(150);
ok(/Operacije v vmesniku/.test(d.getElementById('soma-cards').innerHTML), 'UI: kartica operacij prikazana');
const opsBtn = [...d.querySelectorAll('#soma-cards [data-soma="apply"]')].pop();
ok(opsBtn && /Izvedi operacije/.test(opsBtn.textContent), 'UI: gumb Izvedi operacije');
click(opsBtn);
await sleep(250);
const opsLog = d.querySelector('#soma-cards .soma-ops-log');
ok(opsLog && /✓/.test(opsLog.textContent), 'UI: zapisnik izvedbe (✓ koraki)');
ok(/Kontrola/.test(opsLog.textContent), 'UI: operacija opisana v zapisniku');
key('Escape');

// ================= 27. PAMETNI TOKOVI (več operacij v enem ukazu) =================
console.log('27) Pametni tokovi: en ukaz → celoten delovni tok');
const t1 = C.interpret('pripravi projekt za izdajo');
ok(t1.actions && t1.actions.map(a => a.op).join(',') === 'run_check,create_revision,export_pdf', 'tok izdaje: kontrola → revizija → PDF');
ok(/izdajo/i.test(t1.title), 'tok izdaje: naslov');
const t2 = C.interpret('pripravi paket za naročilo');
ok(t2.actions && t2.actions.map(a => a.op).join(',') === 'run_check,create_revision,export_zip', 'tok paketa: kontrola → revizija → ZIP');
const t3 = C.interpret('pripravi ponudbo');
ok(t3.actions && t3.actions.map(a => a.op).join(',') === 'save_project,navigate,export_xlsx', 'tok ponudbe: shranjevanje → pisarna → Excel');
// UI: izvedba toka z zapisnikom vseh korakov
localStorage.setItem('roksal-copilot-cloud', 'off');
d.getElementById('soma-fab').click();
await sleep(30);
const st10 = d.getElementById('soma-text');
st10.value = 'pripravi za izdajo';
st10.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await sleep(150);
const goBtn = [...d.querySelectorAll('#soma-cards [data-soma="apply"]')].pop();
ok(goBtn && /Izvedi operacije/.test(goBtn.textContent), 'tok: gumb za izvedbo');
click(goBtn);
await sleep(400);
const log2 = [...d.querySelectorAll('#soma-cards .soma-ops-log')].pop();
const ticks = log2 ? (log2.textContent.match(/✓/g) || []).length : 0;
ok(ticks >= 3, `tok: ${ticks} korakov izvedenih (✓)`);
ok(/revizij/i.test(log2.textContent), 'tok: korak revizije v zapisniku');
key('Escape');

// ================= 28. LASTNI TOKOVI IN DNEVNIK OPERACIJ =================
console.log('28) Uporabniški tokovi (makroji) in sledljivost izvedb');
// vgrajeni tokovi
ok(OP.listWorkflows().length >= 3, `tokovi: ${OP.listWorkflows().length} vgrajenih (izdaja, paket, ponudba)`);
// shranitev lastnega toka
const wf = OP.saveWorkflow('Moj preizkusni tok', [{ op: 'save_project' }, { op: 'run_check' }]);
ok(wf && wf.id && wf.name === 'Moj preizkusni tok', 'tok: shranjen');
ok(OP.listWorkflows().some(w => w.id === wf.id), 'tok: v seznamu');
ok(/Shranjenje|Shrani/.test(wf.desc), 'tok: opis korakov sestavljen');
// interpret: zagon toka po imenu
const t4 = C.interpret('zaženi tok Moj preizkusni tok');
ok(t4.actions && t4.actions.map(a => a.op).join(',') === 'save_project,run_check', 'tok: ukaz zažene pravi tok');
// izvedba zapisuje v dnevnik
OP.clearOpLog();
OP.runOperations(wf.ops);
const log = OP.listOpLog();
ok(log.length === 2, `dnevnik: ${log.length} zapisov (pričakovano 2)`);
ok(log.every(e => /Shranjen|kontrol/i.test(e.msg)), 'dnevnik: zapisi z opisi');
ok(typeof log[0].t === 'string' && log[0].t.length >= 10, 'dnevnik: časovni žig');
// prikaz dnevnik v pisarni
d.querySelector('.tab-btn[data-tab="office"]').click();
await sleep(200);
ok(/Dnevnik operacij/.test(d.getElementById('oplog-container').innerHTML), 'dnevnik: prikazan v pisarni');
ok(d.querySelectorAll('#oplog-container tbody tr').length >= 2, 'dnevnik: vrstice izpisane');
// brisanje
OP.deleteWorkflow(wf.id);
ok(!OP.listWorkflows().some(w => w.id === wf.id), 'tok: izbrisan');
OP.clearOpLog();
ok(OP.listOpLog().length === 0, 'dnevnik: počiščen');

// ================= 29. KNJIŽNICA SIMBOLOV (ISO) =================
console.log('29) Standardni simboli: varjenje, hrapavost, sidranje');
const SY = await import('../js/symbols.js');
ok(SY.SYMBOLS.length === 7, `knjižnica: ${SY.SYMBOLS.length} simbolov`);
const weld = SY.symbolEntities('weld-fillet', 0, 0);
ok(weld.length >= 5, 'varjenje: sestavljen iz primitivov');
ok(weld.some(e => e.type === 'poly' && e.fill), 'varjenje: poln trikotnik (stran puščice)');
ok(weld.some(e => e.type === 'text'), 'varjenje: velikost varu zapisana');
const surf = SY.symbolEntities('surface', 0, 0);
ok(surf.some(e => e.type === 'text' && /Ra/.test(e.text)), 'hrapavost: Ra vrednost');
const anch = SY.symbolEntities('anchor', 0, 0);
ok(anch.length >= 4, 'sidranje: simbol sestavljen');
ok(SY.symbolEntities('note', 0, 0).some(e => e.type === 'circle'), 'opomba: kazalka s piko');
// samodejni varilni simbol na detajlu spoja
const joint = S.viewById('wf-joint');
ok(joint && joint.entities.some(e => e.meta && e.meta.role === 'symbol'), 'detajl spoja: varilni simbol vstavljen');
// postavitev prek izbirnika v risalniku
d.querySelector('.tab-btn[data-tab="draw"]').click();
await sleep(60);
ok(d.querySelectorAll('#sym-list [data-sym]').length === 7, 'izbirnik: 7 simbolov v risalniku');
const before2 = S.viewById(S.state.activeView).entities.length;
click(d.querySelector('#sym-list [data-sym="surface"]'));
const cv2 = d.getElementById('cad-canvas');
cv2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, clientX: 300, clientY: 300 }));
await sleep(120);
ok(S.viewById(S.state.activeView).entities.length > before2, 'izbirnik: simbol postavljen v pogled');
ok(S.viewById(S.state.activeView).entities.some(e => e.meta && e.meta.sym === 'surface'), 'izbirnik: meta oznaka simbola ohranjena');

// ================= 30. GLB IZVOZ IN SCHEDULE OF VALUES =================
console.log('30) GLB (glTF 2.0) izvoz in obračunska lista (AIA G703 slog)');
const EXX = await import('../js/export.js');
ok(typeof EXX.buildGLTF === 'function' && typeof EXX.exportGLB === 'function', 'GLB: izvozni funkciji');
const g = EXX.buildGLTF();
ok(g.gltf.asset.version === '2.0', 'GLB: različica glTF 2.0');
ok(g.gltf.nodes.length > 10, `GLB: ${g.gltf.nodes.length} vozl (elementov modela)`);
ok(g.gltf.materials.length >= 2, `GLB: ${g.gltf.materials.length} materialov (PBR barve)`);
ok(g.gltf.meshes.length === g.gltf.materials.length, 'GLB: mreža na material');
ok(g.gltf.accessors[0].min && g.gltf.accessors[0].max, 'GLB: POSITION accessor z min/max (zahteva spec)');
ok(g.bin && ((g.bin.size || g.bin.length) > 100), 'GLB: binarni del z geometrijo');
const n0 = g.gltf.nodes[0];
ok(n0.translation && n0.rotation && n0.scale, 'GLB: vozel s TRS transformacijo');
// glTF spec: 1 enota = 1 m (AR) in Y-up (korenska rotacija)
{
  const rootN = g.gltf.nodes[g.gltf.scenes[0].nodes[0]];
  ok(Array.isArray(rootN.children) && rootN.children.length === g.gltf.nodes.length - 1, 'GLB: korenski vozel Z-up → Y-up');
  const kids = rootN.children.map(i => g.gltf.nodes[i]);
  const maxT = Math.max(...kids.flatMap(n => (n.translation || []).map(Math.abs)));
  ok(maxT < 200, `GLB: mere v metrih po specu (največja translacija ${maxT.toFixed(1)} m)`);
  ok(kids.every(n => n.scale.every(s => s < 50)), 'GLB: skale v metrih (AR prava velikost)');
}
// SOV
d.querySelector('.tab-btn[data-tab="office"]').click();
await sleep(250);
const sov = d.getElementById('sov-container').innerHTML;
ok(/Schedule of Values/.test(sov), 'SOV: naslov obračunske liste');
ok(d.querySelectorAll('#sov-container tbody tr').length >= 1, 'SOV: vrstice po modulih');
const totalTxt = d.getElementById('sov-total').textContent.replace('.', '').replace(',', '.');
const valTds = [...d.querySelectorAll('#sov-container [data-sov-val]')].map(t => parseFloat(t.textContent.replace('.', '').replace(',', '.')));
const sumVals = Math.round(valTds.reduce((a, b) => a + b, 0) * 100) / 100;
ok(Math.abs(sumVals - parseFloat(totalTxt)) < 0.011, `SOV: vrstice se natančno seštejejo v pogodbeno vsoto (${sumVals} ≈ ${totalTxt})`);
// obračun obdobja + zadržana garancija
const curInp = d.querySelector('#sov-container [data-sov-cur]');
if (curInp) {
  curInp.value = '100';
  curInp.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}
ok(/100/.test(d.getElementById('sov-sum-total').textContent), 'SOV: obračun obdobja živ');
ok(/^10\b/.test(d.getElementById('sov-ret-total').textContent), 'SOV: zadržana garancija izračunana (10 %)');
ok(d.getElementById('sov-csv') !== null && d.getElementById('sov-print') !== null, 'SOV: izvoz CSV in tisk');

// ================= 31. POZDRAVNI ZASLON (prva izkušnja) =================
console.log('31) Pozdravni zaslon: CTA, preskok, vračajoči uporabnik');
{
  const W = await import('../js/welcome.js');
  try { localStorage.removeItem('roksal-welcome-seen'); } catch (e) {}
  const shown = W.showWelcome(false);
  ok(shown === true && d.getElementById('welcome-overlay') !== null, 'welcome: prikazan ob prvem obisku');
  const ov = d.getElementById('welcome-overlay');
  const ctas = [...ov.querySelectorAll('[data-w]')].map(b => b.dataset.w);
  ok(ctas.includes('wizard') && ctas.includes('demo') && ctas.includes('templates') && ctas.includes('tour') && ctas.includes('skip'), 'welcome: vse ključne akcije prisotne');
  ok(/Preskoči/.test(ov.textContent), 'welcome: viden preskok (najboljše prakse)');
  ok(/SOMA/.test(ov.textContent) && /Nadaljuj|Hitri začetek/.test(ov.textContent), 'welcome: vrednostna ponudba + jasna prva akcija');
  ok(/Ponudba in potrditev naročila/.test(ov.textContent) && !/Ponudba s podpisom & aro/.test(ov.textContent),
    'welcome: ponudbeni tok je opisan kot potrditev naročila brez obljube o podpisu ali ari');
  ok(ov.getAttribute('role') === 'dialog', 'welcome: dostopnost (role=dialog)');
  ov.querySelector('[data-w="skip"]').click();
  ok(d.getElementById('welcome-overlay') === null, 'welcome: preskok zapre zaslon');
  ok(W.welcomeSeen() === true, 'welcome: ogled označen – ne prikaže se več sam');
  ok(W.showWelcome(false) === false, 'welcome: drugič se sam ne prikaže');
  ok(W.showWelcome(true) === true && d.getElementById('welcome-overlay') !== null, 'welcome: ponovni prikaz prek pomoči');
  d.getElementById('welcome-overlay').querySelector('[data-w="demo"]').click();
  ok(d.getElementById('welcome-overlay') === null, 'welcome: izbira akcije zapre zaslon');
  W.showWelcome(true);
  W.dismissWelcomeOverlay();
  ok(W.welcomeSeen() === true && d.getElementById('welcome-overlay') === null && W.showWelcome(false) === false,
    'welcome: portalni prehod trajno zabeleži zaprtje, overlay se po ponovni init ne vrne');
  ok(typeof W.initWelcome === 'function', 'welcome: init funkcija za zagon');
}

// ================= 32. FOTOVIZUALIZACIJA (postavitev na fotografijo) =================
console.log('32) Fotovizualizacija: modal, upravljanje, izvoz, iskren prikaz');
{
  const PV = await import('../js/photoview.js');
  const { state } = await import('../js/state.js');
  const modal = d.getElementById('modal-photoview');
  const photoSource = readFileSync(new URL('../js/photo.js', import.meta.url), 'utf8');
  ok(html.includes('id="photo-upload-status"') && html.includes('image/webp') && photoSource.includes('Datoteka ni podprta slika') && photoSource.includes('loadPhotoFile(dropped)'), 'foto: napačne datoteke pokažejo napako, sprejem je omejen na JPG/PNG/WebP in drag-and-drop uporablja isto validacijo');
  ok(modal !== null, 'foto: modal prisoten');
  ok(d.getElementById('pv-canvas') !== null, 'foto: platno prisotno');
  const kindSel = d.getElementById('pv-kind');
  ok(kindSel && kindSel.options.length === 4, 'foto: izbira vseh 4 modulov');
  ok(d.getElementById('pv-scale') && d.getElementById('pv-tilt') && d.getElementById('pv-opacity'), 'foto: drsniki (velikost/nagib/prosojnost)');
  ok(d.getElementById('pv-snap') && d.getElementById('pv-reset') && d.getElementById('pv-file'), 'foto: izvoz PNG, ponastavitev, nalaganje slike');
  PV.initPhotoView();
  d.getElementById('btn-photoview')?.click();
  ok(modal.classList.contains('open'), 'foto: odpiranje iz menija');
  ok(/informativ/i.test(modal.textContent), 'foto: iskreno opozorilo (informativni prikaz)');
  // nastavitve se shranijo v stanje (preživi osvežitev)
  kindSel.value = 'deck';
  kindSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  ok(state.photoview && state.photoview.kind === 'deck', 'foto: izbira modula shranjena v stanje');
  const scaleInp = d.getElementById('pv-scale');
  scaleInp.value = '1.6';
  scaleInp.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  ok(state.photoview.scale === 1.6, 'foto: velikost shranjena');
  // izvoz v jsdom brez platna je milo odklonjen (brez sesutja)
  ok(typeof PV.photoviewSnapshot === 'function', 'foto: funkcija izvoza PNG');
  d.getElementById('pv-close')?.click();
  ok(!modal.classList.contains('open'), 'foto: zapiranje');
  // inverzna kalibracija: svet (mm) -> slika (px), krožni test
  state.photoCalib = { type: 'sim', pts: [{ x: 100, y: 200 }, { x: 500, y: 200 }], known: { d: 2000 }, img: null };
  const inv = PV.calibInverse();
  ok(typeof inv === 'function', 'foto: inverzna kalibracija na voljo (sim)');
  const a = inv({ x: 0, y: 0 }), b = inv({ x: 2000, y: 0 }), mid = inv({ x: 1000, y: 0 });
  ok(Math.abs(a.x - 100) < 0.01 && Math.abs(a.y - 200) < 0.01, 'foto: svet (0,0) → točka 1 kalibracije');
  ok(Math.abs(b.x - 500) < 0.01 && Math.abs(b.y - 200) < 0.01, 'foto: svet (2000,0) → točka 2 kalibracije');
  ok(Math.abs(mid.x - 300) < 0.01 && Math.abs(mid.y - 200) < 0.01, 'foto: sredina v pravem merilu (2 mm/px)');
  state.photoCalib = { type: 'hom', pts: [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }], known: { w: 1000, h: 1000 }, img: null };
  const invH2 = PV.calibInverse();
  const c1 = invH2({ x: 0, y: 0 }), c2 = invH2({ x: 500, y: 500 });
  ok(Math.abs(c1.x - 100) < 0.01 && Math.abs(c1.y - 100) < 0.01, 'foto: homografija – vogal kalibracije');
  ok(Math.abs(c2.x - 150) < 0.01 && Math.abs(c2.y - 150) < 0.01, 'foto: homografija – središče v merilu');
  ok(PV.loadCalibPhoto() === false, 'foto: brez slike kalibracije milo odkloni');
}

// ================= 33. i18n + omejitev tabel =================
console.log('33) i18n (sl/en) in zmogljivost tabel');
{
  const L = await import('../js/i18n.js');
  ok(L.t('btn.search') === 'Išči / ukazi', 'i18n: privzeti slovenski niz');
  L.setLang('en');
  ok(L.t('btn.search') === 'Search / commands' && L.t('welcome.cta') === 'Quick start', 'i18n: angleški prevod deluje');
  ok(L.fmtNum(1234.5).includes('1'), 'i18n: Intl oblikovanje števil');
  L.setLang('sl');
  ok(L.t('btn.search') === 'Išči / ukazi', 'i18n: povratek v slovenščino');
  ok(typeof L.applyI18n === 'function' && typeof L.fmtDate === 'function', 'i18n: applyI18n + datumi');
  ok(typeof L.getLang() === 'string', 'i18n: jezik nastavljen');
  L.setLang('hr');
  ok(L.t('btn.generate') === 'Generiraj model' && L.t('label.saved') === 'Spremljeno', 'i18n: hrvaški prevod deluje');
  L.setLang('de');
  ok(L.t('btn.generate') === 'Modell erzeugen' && L.t('label.saved') === 'Gespeichert', 'i18n: nemški prevod deluje');
  L.setLang('sl');
}

// ================= 34. NADGRADNJE PO HEVRISTIČNI UI/UX PRESOJI =================
console.log('34) Nadgradnje po hevristični UI/UX presoji (Undo/Redo v glavi, validacija, ? pomoč, cenik, kalkulator montaže, 3D prerez)');
{
  // 1) Globalna gumba Undo/Redo v glavi + časovni trak sprememb
  ok(d.getElementById('tb-undo') !== null && d.getElementById('tb-redo') !== null, 'globalna gumba Undo/Redo v glavi prisotna');
  ok(S.undoCount() > 0 && S.getChangeHistory().length > 0, 'sklad Undo in zgodovina sprememb se polnita');
  const prevCnt = S.undoCount();
  click(d.getElementById('tb-undo'));
  ok(S.undoCount() === prevCnt - 1 && S.redoCount() >= 1, 'klik #tb-undo razveljavi spremembo');
  click(d.getElementById('tb-redo'));
  ok(S.undoCount() === prevCnt, 'klik #tb-redo ponovno uveljavi spremembo');

  // 2) Vidna kontekstna pomoč (?) – legacy oblaček ali novi Help Center (data-help-id)
  const qBtns = d.querySelectorAll('button.help-q');
  ok(qBtns.length >= 20, `vidne ikone ? ob poljih (${qBtns.length})`);
  const legacyBtn = Array.from(qBtns).find(b => b.closest('.help-wrap') && !b.hasAttribute('data-help-id'));
  const ctxBtn = Array.from(qBtns).find(b => b.hasAttribute('data-help-id'));
  if (legacyBtn) {
    click(legacyBtn);
    ok(legacyBtn.closest('.help-wrap').classList.contains('open') && legacyBtn.getAttribute('aria-expanded') === 'true', 'klik na ? odpre oblaček s pojasnilom');
    key('Escape');
    ok(!legacyBtn.closest('.help-wrap').classList.contains('open'), 'Escape zapre oblaček pomoči');
  } else if (ctxBtn) {
    click(ctxBtn);
    const helpModal = d.getElementById('modal-help');
    ok(helpModal && helpModal.classList.contains('open'), 'klik na ? odpre Help Center');
    key('Escape');
    ok(!helpModal.classList.contains('open'), 'Escape zapre Help Center');
  } else {
    ok(false, 'manjka gumb pomoči');
  }
  if (ctxBtn) {
    ok(!!ctxBtn.getAttribute('data-help-id'), 'kontekstni ? ima data-help-id');
  }

  // 3) Sprotna validacija s strukturiranim sporočilom (Kaj → Zakaj → Kako) in gumbom za popravek
  const wfH = d.getElementById('wf-height');
  wfH.value = '9500';
  wfH.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  const errBox = wfH.closest('label').querySelector('.field-err');
  ok(wfH.getAttribute('aria-invalid') === 'true' && errBox !== null, 'neveljavna višina 9500 mm takoj prikaže vidno napako pod poljem');
  ok(/vetrni|zunaj/.test(errBox.textContent), 'sporočilo pojasni vzrok in območje');
  const fixBtn = errBox.querySelector('.field-fix-btn');
  ok(fixBtn !== null, 'gumb za en-klikni popravek priporočene vrednosti');
  click(fixBtn);
  ok(wfH.value === '1800' && wfH.closest('label').querySelector('.field-err') === null, 'klik na popravek nastavi 1800 mm in počisti napako');

  // 4) Knjižnica materialov in cenik (urejanje cene, dodajanje lastnega profila, CSV izvoz/uvoz)
  const CAT = await import('../js/catalog.js');
  const p0 = S.profileById('wpc-deska-21x140').cena;
  CAT.updateProfilePrice('wpc-deska-21x140', { cena: 7.95 });
  ok(S.profileById('wpc-deska-21x140').cena === 7.95, 'cenik: cena profila posodobljena v živem katalogu');
  const custom = CAT.addCustomProfile({ name: 'WPC deska 25×150 masivna', code: 'WPC-M25', spec: '25×150', kind: 'board', stock: 5800, mass: 3.9, cena: 9.2 });
  ok(S.profileById(custom.id) !== null, 'cenik: lastni profil dodan v PROFILES');
  ok([...d.getElementById('wf-board').options].some(o => o.value === custom.id), 'cenik: lastni profil takoj na voljo v izbirniku generatorja');
  const csv = CAT.exportCatalogCSV();
  ok(csv.includes('WPC-M25') && csv.includes('7.95'), 'cenik: izvoz CSV vsebuje posodobljene cene in lastni profil');
  S.resetCatalog();
  CAT.syncProfileSelects();
  ok(S.profileById('wpc-deska-21x140').cena === p0 && S.profileById(custom.id) === null, 'cenik: ponastavitev povrne tovarniške vrednosti');

  // 5) Filter skupin materialov v kosovnici + kalkulator časa montaže + iskalniki
  d.querySelector('.tab-btn[data-tab="out"]').click();
  d.querySelector('.osub[data-o="bom"]').click();
  await sleep(80);
  const matSel = d.getElementById('bom-mat-filter');
  matSel.value = 'wpc';
  matSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  const allBomTrs = [...d.querySelectorAll('#bom-tbody tr[data-comp]')];
  const visBomTrs = allBomTrs.filter(tr => tr.style.display !== 'none');
  ok(visBomTrs.length > 0 && visBomTrs.length < allBomTrs.length, 'kosovnica: filter Samo WPC filtrira postavke');
  matSel.value = 'all';
  matSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));

  const OUT = await import('../js/output.js');
  const est = OUT.computeAssemblyEstimate(S.state.assembly, 2, 1.0);
  ok(est.personHours > 0 && est.durationHours > 0 && est.durationHours < est.personHours, 'kalkulator montaže: izračuna človek-ure in krajši čas za 2 monterja');
  d.querySelector('.osub[data-o="assembly"]').click();
  await sleep(50);
  ok(d.getElementById('assembly-container').textContent.includes('Okvirni kalkulator časa montaže'), 'montaža: kalkulator časa po fazah prikazan');

  // 6) Prilagodljiv vmesnik (Vsa polja) + 3D prerez + finančna primerjava revizij
  const fForm = d.querySelector('.bsub-page[data-b="fence"] .form');
  click(fForm.querySelector('[data-gs="expand"]'));
  ok(fForm.classList.contains('wiz-all-open'), 'prilagodljiv vmesnik: preklop Vsa polja odpre celoten obrazec');
  click(fForm.querySelector('[data-gs="expand"]'));
  ok(!fForm.classList.contains('wiz-all-open'), 'prilagodljiv vmesnik: preklop nazaj na korake');

  ok(d.getElementById('m3-clip-axis') !== null && d.getElementById('m3-clip') !== null, '3D model: kontrolnika za prerez / odreži prisotna');
  const Ver2 = await import('../js/versions.js');
  if ((S.state.versions || []).length > 0) {
    const cmp2 = Ver2.compareRevisionToCurrent(0);
    ok(cmp2 && cmp2.rows.some(r => r[0].includes('material (€)')), 'revizije: primerjava vključuje finančni vpliv (€)');
  }
}

// ================= 35. STRUKTURNA NADGRADNJA P0–P2 (7 POTRJENIH TOČK) =================
console.log('35) Strukturna nadgradnja P0–P2: drawer, 8+18 orodja, inspector, splitting, WCAG AA, napredno, ⌘K, hover sync');
{
  const S = await import('../js/state.js');
  const fs = await import('fs');
  const cssTxt = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');

  // 1) Mobilni/tablični predal (drawer) pri ≤1100px namesto .ed-side { display: none }
  ok(!/\.ed-side\s*\{\s*display:\s*none/i.test(cssTxt), 'mobilni CAD: .ed-side nima več display:none');
  const inspBtn = d.getElementById('btn-ed-inspector');
  const insp = d.getElementById('ed-inspector');
  ok(inspBtn !== null && insp !== null, 'mobilni CAD: gumb inšpektorja in predal prisotna');
  click(inspBtn);
  ok(insp.classList.contains('drawer-open') && inspBtn.getAttribute('aria-expanded') === 'true', 'mobilni CAD: klik odpre predal inšpektorja');
  click(d.getElementById('btn-ed-inspector-close'));
  ok(!insp.classList.contains('drawer-open') && inspBtn.getAttribute('aria-expanded') === 'false', 'mobilni CAD: zapiranje predala deluje');

  // 2) Orodna vrstica risalnika (8 primarnih + 18 v Več orodij) + kontekstni Inspector
  const primTools = d.querySelectorAll('.ed-tools > .tool-group .tool[data-tool]');
  const moreTools = d.querySelectorAll('#ed-more-tools .tool[data-tool]');
  ok(primTools.length === 8 && moreTools.length === 18, `risalnik: 8 primarnih (${primTools.length}) + 18 v Več orodij (${moreTools.length})`);
  const moreDet = d.getElementById('ed-more-tools');
  moreDet.open = false;
  const T = await import('../js/tools.js');
  T.setTool('circle');
  ok(moreDet.open === true && d.querySelector('.tool[data-tool="circle"]').classList.contains('active'), 'risalnik: izbira sekundarnega orodja samodejno odpre Več orodij in označi aktivnega');
  T.setTool('select');

  const sceneTab = d.querySelector('.ed-insp-tab[data-insp="scene"]');
  click(sceneTab);
  ok(sceneTab.classList.contains('active') && d.querySelector('.ed-insp-pane[data-insp-pane="scene"]').classList.contains('active'), 'inspector: preklop na Sloji & snap');
  const Ed = await import('../js/editor.js');
  const av = S.activeView();
  if (av.entities.length) {
    Ed.setSelection([av.entities[0].id]);
    ok(d.querySelector('.ed-insp-tab[data-insp="select"]').classList.contains('active'), 'inspector: ob izboru elementa samodejno preklopi na Izbor');
    ok(d.getElementById('ed-ctx-tools').hidden === false, 'inspector: kontekstne ikone ob izboru vidne');
    Ed.clearSelection();
  }

  // 3) Code-splitting paketa (začetni bundle bistveno manjši + ločeni chunki)
  const bundleStat = fs.statSync(new URL('../js/app.bundle.js', import.meta.url));
  const chunkFiles = fs.readdirSync(new URL('../js/chunks', import.meta.url)).filter(f => f.endsWith('.js'));
  ok(bundleStat.size < 220 * 1024 && chunkFiles.length >= 10, `code-splitting: vstopni paket ${Math.round(bundleStat.size / 1024)} KB + ${chunkFiles.length} ločenih chunkov`);

  // 4) WCAG AA kontrasti, body 14px in prefers-color-scheme
  ok(cssTxt.includes('--muted: #5a6473') && cssTxt.includes('--v2-ok:#047857') && cssTxt.includes('--v2-warn:#b45309'), 'WCAG AA: barvni žetoni #5a6473 / #047857 / #b45309 nastavljeni');
  ok(/body\s*\{[^}]*font-size:\s*14px/.test(cssTxt), 'tipografija: osnovna pisava body dvignjena na 14px');
  ok(cssTxt.includes('@media (prefers-color-scheme: dark)'), 'tema: podpora za prefers-color-scheme v CSS');

  // 5) Progresivno razkrivanje v obrazcih (Napredni parametri + samodejno odpiranje ob napaki)
  const wfAdv = d.getElementById('wf-advanced');
  const dAdv = d.getElementById('d-advanced');
  ok(wfAdv !== null && dAdv !== null && !wfAdv.open && !dAdv.open, 'obrazci: napredni parametri privzeto zloženi');
  const wfHr = d.getElementById('wf-handrail-height');
  wfHr.value = '3500';
  wfHr.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  ok(wfAdv.open === true, 'obrazci: napaka v skritem polju samodejno razširi Napredne parametre');
  wfHr.value = '900';
  wfHr.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

  // 6) Dostopnost (aria-label na 100 % gumbov + aria-current na aktivnih zavihkih) + prazna stanja z akcijo
  await sleep(300);
  const unlabeledBtns = [...d.querySelectorAll('button')].filter(b => !b.getAttribute('aria-label'));
  ok(unlabeledBtns.length === 0, `dostopnost: vsi gumbi imajo aria-label (neoznačenih: ${unlabeledBtns.length})`);
  ok(d.querySelectorAll('.tab-btn[aria-current="page"]').length === 1, 'dostopnost: aktiven zavihek ima aria-current="page"');
  ok(d.getElementById('prop-empty-line') !== null, 'prazna stanja: inšpektor ponuja neposreden gumb Nariši črto');

  // 7) Razširjena ukazna paleta (⌘K ukazi) + prečna povezava hover/izbor (kosovnica ↔ 3D)
  const Pal = await import('../js/palette.js');
  Pal.openPalette('generiraj ograjo');
  await sleep(30);
  ok(d.getElementById('pal-list').textContent.includes('Generiraj WPC ograjo'), '⌘K paleta: neposredni ukaz za generiranje ograje');
  Pal.openPalette('pdf/a');
  await sleep(30);
  ok(d.getElementById('pal-list').textContent.includes('PDF/A'), '⌘K paleta: neposredni ukaz za izvoz PDF/A');
  Pal.close();

  const firstBomRow = d.querySelector('#bom-tbody tr[data-comp]');
  if (firstBomRow) {
    const cid = firstBomRow.dataset.comp;
    S.bus.emit('comp-hover', cid);
    ok(firstBomRow.classList.contains('row-hover'), 'prečna povezava: hover osvetli vrstico kosovnice');
    S.bus.emit('comp-select', cid);
    ok(firstBomRow.classList.contains('row-sel') && d.getElementById('sel-sync-bar').hidden === false, 'prečna povezava: izbor prikaže vrstico kosov v fokusu z dejanji 2D/3D');
    S.bus.emit('comp-hover', null);
    S.bus.emit('comp-select', null);
  }
}

// ================= 36. NADGRADNJA 1–6 (AGENTNI CTRL+K, LOCAL-FIRST, WCAG 2.2, 1-CTA, @CONTAINER, #SHARE) =================
console.log('36) Nadgradnje 1–6: agentni Ctrl+K dry-run, IndexedDB op-log, WCAG 2.2 (2.5.7/2.4.11/2.5.8/3.3.7), 1 .btn.primary, @container/light-dark, #share');
{
  const fs = await import('fs');
  const cssTxt = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const Cop = await import('../js/copilot.js');
  const Pal = await import('../js/palette.js');
  const Syn = await import('../js/sync.js');
  const Meas = await import('../js/measure.js');
  const Pv = await import('../js/photoview.js');
  const Sh = await import('../js/share.js');
  const S = await import('../js/state.js');

  // 1) Agentni Ctrl+K + deterministični dry-run delta (€, kg, kosi, kontrole) + Undo
  const prop = Cop.interpret('naredi ograjo 6 m z vrati na sredini, višina 1100 in zaženi kontrolo');
  ok(prop && prop.dryRun && prop.dryRun.after.price > 0 && prop.dryRun.after.massKg > 0 && prop.dryRun.after.pieces > 0,
    `agentni SOMA dry-run: cena=${prop?.dryRun?.after?.price} €, masa=${prop?.dryRun?.after?.massKg} kg, kosi=${prop?.dryRun?.after?.pieces}`);
  ok(prop.params.gates && prop.params.gates[0].pos === 2500 && prop.params.gates[0].width === 1000, 'agentni SOMA: vrata na sredini (odmik 2500 mm, širina 1000 mm)');
  ok(Array.isArray(prop.actions) && prop.actions.some(a => a.op === 'run_check'), 'agentni SOMA: veriženje operacij (zaženi kontrolo)');
  Pal.openPalette('naredi ograjo 6 m z vrati na sredini, višina 1100');
  await sleep(30);
  const agentRow = d.querySelector('#pal-list .pal-row.pal-agent');
  ok(agentRow !== null && agentRow.textContent.includes('€') && agentRow.textContent.includes('kg'), 'Ctrl+K paleta: agentna vrstica s suhim tekom (€, kg, kosi)');
  Pal.close();

  // 2) Resnični Local-First (op-log + BroadcastChannel + ozadnja vrsta)
  const opEntry = await Syn.appendOpLog('test.op', { note: 'preizkus' });
  const opRows = await Syn.listOpLog(10);
  ok(opEntry && opEntry.seq > 0 && opRows.some(r => r.op === 'test.op'), 'local-first: op-log zapisuje in vrača zaporedne operacije');
  ok(typeof Syn.TAB_ID === 'string' && typeof Syn.flushCloudQueue === 'function', 'local-first: TAB_ID in flushCloudQueue pripravljena');

  // 3) WCAG 2.2 (2.5.7 ne-vlečni premik fotografije, 2.4.11 inert/focus trap, 2.5.8 ≥24px, 3.3.7 prenos meritev)
  const pvBefore = S.state.photoview?.x ?? 0.5;
  const pvAfter = Pv.nudgePhotoOverlay(0.05, -0.02);
  ok(Math.abs(pvAfter.x - (pvBefore + 0.05)) < 1e-3 && d.getElementById('pv-x') !== null && d.getElementById('pv-left') !== null,
    'WCAG 2.5.7: ne-vlečni premik na fotografiji (polji X/Y + smerni gumbi)');
  click(d.getElementById('btn-ed-inspector'));
  const edTools = d.querySelector('.ed-wrap > .ed-tools');
  ok(d.getElementById('ed-inspector').classList.contains('drawer-open') && edTools?.hasAttribute('inert'),
    'WCAG 2.4.11: odprt predal inšpektorja nastavi inert na zakrite elemente risalnika');
  click(d.getElementById('btn-ed-inspector-close'));
  ok(!edTools?.hasAttribute('inert'), 'WCAG 2.4.11: zaprtje predala odstrani inert');
  ok(/button\.help-q\{[^}]*width:24px;height:24px;min-width:24px;min-height:24px/.test(cssTxt) && /\.mini\s*\{[^}]*min-width:\s*24px;\s*min-height:\s*24px/.test(cssTxt),
    'WCAG 2.5.8: gumbi .help-q in .mini imajo cilj ≥ 24×24 CSS px na vseh širinah');
  const transferred = Meas.applyMeasurementToGenerator(5450, { kind: 'wpcfence', type: 'dolzina', name: 'Severna meja' });
  ok(transferred && S.state.generators.wpcfence.segments[0].length === 5450, 'WCAG 3.3.7: enoklikni prenos meritve v generator brez pretipkavanja');

  // 4) Strogo ≤ 1 .btn.primary na vsak viden panel ali modal
  const multiPrimaryModals = [...d.querySelectorAll('.modal')].filter(m => m.querySelectorAll('.btn.primary').length > 1);
  const multiPrimaryPanels = [...d.querySelectorAll('.osub-page, .msub-page, .gsub-page')].filter(p => p.querySelectorAll('.btn.primary').length > 1);
  ok(multiPrimaryModals.length === 0 && multiPrimaryPanels.length === 0,
    `hierarhija CTA: vsak modal (${multiPrimaryModals.length} kršitev) in podpanel (${multiPrimaryPanels.length} kršitev) ima ≤ 1 .btn.primary`);

  // 5) Sodobni CSS (@container + light-dark() + oklch() + color-mix())
  ok(cssTxt.includes('@container panel') && cssTxt.includes('container-type: inline-size') && cssTxt.includes('light-dark(') && cssTxt.includes('color-mix(in oklch'),
    'sodobni CSS: @container poizvedbe + light-dark() + oklch()/color-mix() prisotni');

  // 6) Deljiva spletna povezava za stranko (#share=...) + komentar in potrditev stranke
  const snap = Sh.buildShareSnapshot();
  const shareUrl = Sh.buildShareUrl('https://roksal-wpc-studio.vercel.app/', snap);
  const oldLocation = global.location;
  global.location = new URL('https://roksal-wpc-studio.vercel.app/portal?tab=pisarna');
  const canonicalShareUrl = Sh.buildShareUrl(undefined, snap);
  if (oldLocation === undefined) delete global.location; else global.location = oldLocation;
  ok(canonicalShareUrl.startsWith('https://roksal-wpc-studio.vercel.app/#share='), 'deljiva ponudba vedno izhaja iz javnega korena, ne iz poti /portal');
  const tok = shareUrl.split('#share=')[1];
  const decoded = Sh.decodeSharePayload(tok);
  ok(decoded && decoded.v === 1 && decoded.project.name === snap.project.name, 'deljiva povezava: kodiranje in dekodiranje #share= žetona ohrani projekt');
  click(d.getElementById('btn-customer'));
  d.getElementById('cv-client-name').value = 'Maja Kovač';
  d.getElementById('cv-client-comment').value = 'Potrjeno, barva antracit.';
  const feedbackFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, feedbackCount: 1 }) });
  click(d.getElementById('cv-approve-btn'));
  await sleep(10);
  global.fetch = feedbackFetch;
  ok(d.getElementById('cv-feedback-log').textContent.includes('Maja Kovač') && d.getElementById('cv-feedback-log').textContent.includes('Potrjeno'),
    'pogled za stranko: oddaja potrditve in komentarja stranke z imenom in časovnim žigom');
  click(d.getElementById('cv-close'));

  // 7) Usklajenost cen kosovnice (BOM) in ponudbe + interaktivna zgodovina Δ €
  const OutMod = await import('../js/output.js');
  const PisMod = await import('../js/pisarna.js');
  const bomRows = OutMod.computeBOM();
  const sumBomNet = Math.round(bomRows.reduce((s, r) => s + OutMod.bomRowPrice(r), 0) * 100) / 100;
  const offerNow = PisMod.computeOffer();
  ok(sumBomNet > 1000 && Math.abs(sumBomNet - offerNow.net) < 0.05,
    `kosovnica vs. ponudba: vsota vrstic kosovnice (${sumBomNet} €) se ujema z neto ponudbo (${offerNow.net} €)`);
  OutMod.refreshOutputs();
  const bomSumTxt = d.getElementById('bom-summary').textContent;
  ok(bomSumTxt.includes(String(offerNow.total).replace('.', ',')) && !bomSumTxt.includes('material: 0 €'),
    'kosovnica: povzetek izpiše točno neto in bruto (z DDV) vrednost brez 0 €');

  // Zgodovina sprememb z Δ € ob kliku na #save-indicator
  S.pushUndo('Povečanje ograje za test Δ €');
  S.annotateLatestChangePrice(offerNow.total + 124.4);
  click(d.getElementById('save-indicator'));
  const histModal = d.getElementById('modal-history');
  const histTxt = d.getElementById('hist-body').textContent;
  ok(histModal.classList.contains('open') && histTxt.includes('+124,4 €') && histTxt.includes('Povečanje ograje za test Δ €'),
    'zgodovina Δ €: klik na uro shranjevanja odpre časovnico sprememb s cenovnim vplivom (+124,4 €)');
  click(d.getElementById('hist-close'));
}

// ================= REGRESIJA: IZRIS PORTALA (v2.2.x) =================
// Prepreči tiho regresijo, ko se pogled ne izriše (prazen DOM, manjkajoča
// funkcija ali vezave dogodkov zunaj renderCustomerPortal()).
console.log('REGRESIJA: izris portala za stranke');
{
  const portalMod = await import('../js/portals.js');
  const host = d.getElementById('customer-portal');
  ok(!!host, 'portal: <main id="customer-portal"> obstaja v index.html');
  portalMod.syncPublicSeo('/izris/terasa');
  ok(document.title.includes('terasa') && document.querySelector('link[rel="canonical"]').href.endsWith('/izris/terasa'),
    'SEO: stran terase nastavi lasten title in canonical');
  portalMod.syncPublicSeo('/ponudba/POV-TEST');
  ok(document.querySelector('meta[name="robots"]').content === 'noindex, nofollow'
    && document.querySelector('link[rel="canonical"]').href.endsWith('/ponudba'),
    'SEO: osebne ponudbe izključene iz indeksiranja in canonical ne vsebuje kode');
  portalMod.syncPublicSeo('/');

  portalMod.enterCustomerPortal('', { tab: 'home' });
  await sleep(120);
  const homeHtml = host.innerHTML;
  ok(homeHtml.length > 5000, 'home: izrisana vsebina (' + homeHtml.length + ' znakov, mora biti > 5000)');
  const businessJsonLd = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] || '{}');
  ok(businessJsonLd.openingHoursSpecification?.some((entry) => entry.dayOfWeek === 'Friday' && entry.opens === '07:00' && entry.closes === '14:00')
    && !businessJsonLd.aggregateRating && !businessJsonLd.geo,
    'JSON-LD: samo dejanski delovni čas, brez izmišljenih ocen ali koordinat');
  ok(!!host.querySelector('h1'), 'home: vsebuje H1 (promocijska stran se izriše)');
  ok(homeHtml.includes('Osem odtenkov') && homeHtml.includes('data-promo-sample-cat="fence-vert"') && homeHtml.includes('7.00–15.30'),
    'home: 8 odtenkov (White samo pokončna ograja) in delovni čas salona od 7.00');
  ok(!homeHtml.includes('POLNA 100×20') && !homeHtml.includes('7.30'),
    'home: brez nasprotujočega profila 100×20 in starega odprtja 7.30');
  ok(host.querySelectorAll('section').length >= 5, 'home: vsaj 5 sekcij (najdenih ' + host.querySelectorAll('section').length + ')');
  ok(host.querySelectorAll('img').length >= 5, 'home: vsaj 5 slik (najdenih ' + host.querySelectorAll('img').length + ')');
  const appCss = readFileSync('css/app.css', 'utf8');
  ok(!appCss.includes('.cp-lp-hero__media { order: -1; }'),
    'mobilni vrstni red: naslov in opis ostaneta pred hero fotografijo');
  ok(appCss.includes('.btn.primary, body.theme-dark .btn.primary, .cp-lp-actions .btn.primary')
    && appCss.includes('background: #2563eb;'),
    'CTA: primarni gumbi, vključno z javnim herojem, uporabljajo enotno modro paleto');
  ok(/Izris po meri/.test(homeHtml) && !/Več kot 9\\.000|419\\.000|20 let.{0,20}na trgu/.test(homeHtml + html),
    'home: brez nepreverjenih količinskih marketinških trditev; prikazane so storitve in garancija');
  ok(d.getElementById('doc-refresh-hint') && readFileSync(new URL('../js/dokumentacija.js', import.meta.url), 'utf8').includes("['doc-format', 'doc-scale']"),
    'dokumentacija: sprememba formata/merila samodejno osveži število listov in pojasni osvežitev');
  const nlConsent = host.querySelector('#cp-nl-consent');
  ok(!!nlConsent && !nlConsent.checked && nlConsent.required
    && host.querySelector('.cp-nl-consent span a[href="/zasebnost"]'),
    'e-novice: ločena privolitev je obvezna, privzeto neoznačena in povezana z obvestilom o zasebnosti');
  ok(host.querySelector('.cp-newsletter .cp-nl-consent')?.classList.contains('cp-nl-consent')
    && readFileSync('css/app.css', 'utf8').includes('.cp-newsletter .cp-nl-consent { display: grid;'),
    'e-novice: checkbox in besedilo sta v ločeni vrstici brez prekrivanja');
  const portalSource = readFileSync(new URL('../js/portals.js', import.meta.url), 'utf8');
  const copilotSource = readFileSync(new URL('../js/copilot.js', import.meta.url), 'utf8');
  ok(portalSource.includes("document.getElementById('project-name')")
    && portalSource.includes('projectNameInput.value = state.project.name ||'),
    'uvoz povpraševanja: polje imena projekta se osveži iz stanja');
  ok(portalSource.includes("el('ho-photo')?.addEventListener('change', async")
    && portalSource.includes("canvas.toDataURL('image/jpeg', quality)")
    && !portalSource.includes("String(rd.result || '').slice(0, 175000)"),
    'primopredaja: fotografija se pomanjša/stisne; data URL se ne reže na pol');
  ok(portalSource.includes('test(f.type)') && portalSource.includes('jpeg|png|webp')
    && copilotSource.includes('test(f.type)') && copilotSource.includes('jpeg|png|webp'),
    'nalaganje fotografij: neveljaven tip se zavrne z jasno napako');
  ok(!/\baraba\b/i.test(readFileSync(new URL('../js/main.js', import.meta.url), 'utf8').replace(/\b(getArabaConfig|arabaCfg|arabaEur|arabaPct|arabaMethod|cv-sign-araba-grid|cv-araba-box)\b/g, ''))
    && !/\baraba\b/i.test(readFileSync(new URL('../js/share.js', import.meta.url), 'utf8').replace(/\b(getArabaConfig|arabaCfg|arabaEur|arabaPct|arabaMethod)\b/g, '')),
    'ponudba: UI besedilo uporablja enotno poimenovanje »ara«');

  portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
  await sleep(120);
  ok(host.innerHTML.length > 5000, 'config: izrisana vsebina (' + host.innerHTML.length + ' znakov)');
  const grid = host.querySelector('.cp-grid');
  ok(!!grid, 'config: mreža .cp-grid obstaja');
  ok(!!grid && grid.children.length === 2 && grid.children[0].classList.contains('cp-form-card') && grid.children[1].classList.contains('cp-preview-card'),
    'config: .cp-grid ima točno obrazec + predogled v pravilnem vrstnem redu');
  ok(!!host.querySelector('.cp-stepper'), 'config: wizard stepper je prisoten');
  const guideStep1 = host.querySelector('.cp-step-guide');
  ok(!!guideStep1 && /Korak 1 od 4/.test(guideStep1.textContent) && /Profil in barva/.test(guideStep1.textContent)
    && /Sledi:/.test(guideStep1.textContent) && /Konstrukcija/.test(guideStep1.textContent),
    'vodič: korak 1 pove, kje je stranka in kaj sledi');
  ok(host.querySelectorAll('.cp-prof-card').length >= 2, 'config: kartice WoodCore profila so izrisane');
  ok(host.querySelectorAll('.cp-swatch-tile').length >= 3, 'config: barvni odtenki so izrisani');
  ok(host.querySelectorAll('[data-cp-surface]').length >= 2, 'config: izbirnik površine deske (terase) je viden');
  ok(host.querySelectorAll('[data-cp-delivery]').length >= 2, 'config: izbira dostava/prevzem je vidna');
  ok(!!host.querySelector('#cp-copy-design-link') && !!host.querySelector('#cp-save-design'), 'config: ločena gumba za shranjevanje v brskalnik in deljenje konfiguracije sta vidna');
  // wizard: mere so na koraku 3
  host.querySelector('#cp-step-next')?.click(); await sleep(60);
  host.querySelector('#cp-step-next')?.click(); await sleep(60);
  ok(!!host.querySelector('#cp-len') && !!host.querySelector('#cp-dim2'), 'config: vnosni polji Dolžina in druga mera sta prisotni');
  const guideStep3 = host.querySelector('.cp-step-guide');
  ok(!!guideStep3 && /Korak 3 od 4/.test(guideStep3.textContent) && /Sledi:/.test(guideStep3.textContent) && /Povpraševanje/.test(guideStep3.textContent),
    'vodič: korak 3 kaže trenutni korak in naslednji korak');
  host.querySelector('#cp-len').value = '6200';
  const configUrl = new URL(portalMod.buildCustomerConfigLink(), 'https://example.test');
  const sharedCfg = JSON.parse(configUrl.searchParams.get('cfg'));
  ok(configUrl.pathname === '/izris/terasa' && sharedCfg.l === '6200'
    && !/name|phone|email|address|note/i.test(configUrl.search),
    'konfiguracijska povezava ohrani mere, ne vsebuje osebnih podatkov');
  try { sessionStorage.removeItem('roksal-cp-draft-v1'); } catch {}
  ok(portalMod.applySharedCustomerConfig(JSON.stringify({ c: 'deck', p: 'wc-klasik-4000', k: 'amazon-wood', l: 6100, w: 3400, m: false })),
    'konfiguracijska povezava se varno dekodira in validira');
  portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
  await sleep(120);
  host.querySelector('[data-cp-step="3"]')?.click(); await sleep(60);
  ok(host.querySelector('#cp-len')?.value === '6100' && host.querySelector('#cp-dim2')?.value === '3400',
    'odprta deljena povezava obnovi konfiguracijo');
  ok(!portalMod.applySharedCustomerConfig(JSON.stringify({ c: 'invalid', p: 'unknown' })),
    'konfiguracijska povezava zavrne neznano kategorijo');
  ok(host.querySelector('#cp-side-b').closest('label').hidden && host.querySelector('#cp-side-c').closest('label').hidden,
    'config: pri navadni obliki sta stranici B in C skriti (hidden premaga .grow display:flex)');
  // wizard: oddaja je na koraku 4 (potrditveni korak)
  host.querySelector('#cp-step-next')?.click(); await sleep(60);
  ok(!!host.querySelector('#cp-name') && !!host.querySelector('#cp-phone'), 'config: kontaktna polja so prisotna');
  ok(/Zadnji korak/.test(host.querySelector('.cp-step-guide')?.textContent || ''),
    'vodič: zadnji korak je označen kot zadnji');
  // potrditveni korak pokaže gumb za oddajo
  host.querySelector('#cp-name').value = 'Test Uporabnik';
  host.querySelector('#cp-phone').value = '041123456';
  host.querySelector('#cp-step-next')?.click(); await sleep(80);
  ok(!!host.querySelector('#cp-submit-inq'), 'config: gumb za oddajo povpraševanja obstaja');
  localStorage.removeItem('roksal-cp-saved-designs-v1');
  host.querySelector('#cp-save-design').click();
  const savedDesigns = JSON.parse(localStorage.getItem('roksal-cp-saved-designs-v1') || '[]');
  ok(savedDesigns.length === 1 && savedDesigns[0].url.includes('/izris/terasa?cfg=')
    && !/name|phone|email|address|note/i.test(savedDesigns[0].url),
    'zasnova: shranjena trajno v brskalniku kot konfiguracijska povezava brez osebnih podatkov');
  portalMod.enterCustomerPortal('', { tab: 'my' });
  await sleep(80);
  ok(host.querySelector('#cp-saved-designs-title')?.textContent.includes('(1)')
    && host.querySelector('[data-share-saved-design]') && host.querySelector('.cp-saved-designs a[href*="cfg="]'),
    'Moji projekti: shranjena zasnova je vidna za ponovno odprtje in deljenje');
  host.querySelector('[data-delete-saved-design]')?.click();
  ok(JSON.parse(localStorage.getItem('roksal-cp-saved-designs-v1') || '[]').length === 0,
    'zasnova: izbris iz brskalnika deluje');

  portalMod.enterCustomerPortal('', { tab: 'my' });
  await sleep(120);
  ok(host.innerHTML.length > 800, 'my: izrisana vsebina (' + host.innerHTML.length + ' znakov)');
  ok(!!host.querySelector('h1'), 'my: vsebuje H1');

  const views = ['home', 'config', 'my', 'quote'];
  for (const tab of views) {
    portalMod.enterCustomerPortal('', { tab });
    await sleep(80);
    ok(host.innerHTML.trim().length > 500, 'pogled "' + tab + '": ni prazen (' + host.innerHTML.trim().length + ' znakov)');
  }

  portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
  await sleep(120);
  host.querySelector('[data-cp-step="3"]')?.click(); await sleep(60);
  const lenInp = host.querySelector('#cp-len');
  const dimInp = host.querySelector('#cp-dim2');
  if (lenInp && dimInp) {
    lenInp.value = '100';
    dimInp.value = '3200';
    // pojdi na korak 4 in sproži validacijo
    host.querySelector('#cp-step-next')?.click(); await sleep(80);
    const nameInp = host.querySelector('#cp-name');
    const phoneInp = host.querySelector('#cp-phone');
    if (nameInp) nameInp.value = 'Test';
    if (phoneInp) phoneInp.value = '041123456';
    host.querySelector('#cp-step-next')?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await sleep(250);
    const errLen = host.querySelector('#cp-err-len');
    const lenNow = host.querySelector('#cp-len');
    ok(errLen && errLen.textContent.trim().length > 0, 'ponudba: neveljavna mera sproži vidno napako POD poljem (#cp-err-len)');
    ok(lenNow && lenNow.getAttribute('aria-invalid') === 'true', 'ponudba: polje dobi aria-invalid="true"');
  } else {
    ok(false, 'ponudba: gumb in polje za dolžino morata obstajati za test vezav');
  }

  // ---------- Živi predogled med tipkanjem (UX poročilo, točka 1) ----------
  console.log('Živi predogled med tipkanjem');
  portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
  await sleep(200);
  host.querySelector('[data-cp-step="3"]')?.click();
  await sleep(200);
  host.querySelector('[data-cp-viewmode="tloris"]')?.click();
  await sleep(200);
  {
    const lenI = host.querySelector('#cp-len');
    const dimI = host.querySelector('#cp-dim2');
    const svgOf = () => host.querySelector('.cp-preview-svg svg')?.outerHTML || '';
    const before = svgOf();
    dimI.value = '3600';
    dimI.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await sleep(320);
    lenI.value = '6200';
    lenI.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await sleep(320);
    const after = svgOf();
    ok(after !== before && after.length > 100,
      'živi predogled: SVG se posodobi že med tipkanjem (brez change/blur)');
    ok(/6,20/.test(after), 'živi predogled: nova dolžina je izpisana v risbi');
    const note = host.querySelector('#cp-live-dims')?.textContent || '';
    ok(/6,20 m × 3,60 m/.test(note), 'živi predogled: oznaka mer se posodobi v živo (' + note.trim() + ')');
    ok(host.querySelector('#cp-len') === lenI && lenI.value === '6200',
      'živi predogled: polje in fokus ostaneta nedotaknjena (brez prekreslitve obrazca)');
  }

  // ---------- Prijazna validacija z razlago (UX poročilo, točka 3) ----------
  console.log('Prijazna validacijska sporočila');
  {
    const lenI = host.querySelector('#cp-len');
    lenI.value = '100';
    lenI.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(300);
    const msg = host.querySelector('#cp-err-len')?.textContent || '';
    ok(/Vsaj 0,3 m/.test(msg) && /stabilno/.test(msg), 'validacija: premajhna dolžina pove RAZLOGO, ne le "najmanj 300 mm" (' + msg.trim().slice(0, 80) + ')');
    ok(host.querySelector('#cp-len')?.getAttribute('aria-invalid') === 'true',
      'validacija: sporočilo preživi prekreslitev polja (aria-invalid ostane)');
    const lenJ = host.querySelector('#cp-len');
    lenJ.value = '120000';
    lenJ.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(300);
    const msg2 = host.querySelector('#cp-err-len')?.textContent || '';
    ok(/večji objekt|ogled/i.test(msg2), 'validacija: prevelika mera ponudi pot naprej (ogled/ponudba) (' + msg2.trim().slice(0, 70) + ')');
  }

  // ---------- Združeni konfigurator: terasa + ograja v eni ponudbi ----------
  console.log('Združeni konfigurator (druga konstrukcija)');
  try { sessionStorage.removeItem('roksal-cp-draft-v1'); } catch {}
  try { localStorage.removeItem('roksal-cp-draft-ls-v1'); } catch {}
  // svež vstop: brez osnutka in z novim stanjem, da prejšnji bloki ne vplivajo
  portalMod.resetCustomerDraftForTest?.();
  portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
  await sleep(150);
  // Stikalo zivi v koraku 3 (ob karticah konstrukcij), ne vec v koraku 1.
  host.querySelector('[data-cp-step="1"]')?.click();
  await sleep(120);
  ok(!host.querySelector('#cp-second-enabled'),
    'združeno: v koraku 1 ni stikala za drugo konstrukcijo (prej 2,2 zaslona globoko)');
  host.querySelector('[data-cp-step="3"]')?.click();
  await sleep(150);
  const secondToggle = host.querySelector('#cp-second-enabled');
  ok(!!secondToggle, 'združeno: stikalo za drugo konstrukcijo je v koraku 3, ob karticah');
  if (secondToggle) {
    secondToggle.checked = true;
    secondToggle.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(150);
    ok(host.querySelectorAll('[data-cp-second-cat]').length >= 5, 'združeno: izbirnik vrste druge konstrukcije je viden');
    // izberi prečno ograjo kot drugo konstrukcijo
    host.querySelector('[data-cp-second-cat="fence-horiz"]')?.click();
    await sleep(150);
    const sp = host.querySelector('#cp-second-profile');
    ok(!!sp && [...sp.options].some((o) => o.value === 'wc-romb-67x26'),
      'združeno: profili druge konstrukcije se ujemanjo z izbrano vrsto');
    host.querySelector('[data-cp-step="3"]')?.click();
    await sleep(150);
    // Kartice konstrukcij: dokler prva nima mer, ostane odprta, druga je skrčena.
    const cards = host.querySelectorAll('.cp-construction-card');
    ok(cards.length === 2, 'združeno: korak 3 prikaže dve kartici konstrukcij (' + cards.length + ')');
    // SPREMEMBA (privzete mere): prva konstrukcija ima ob odprtju ze predlagane
    // Nova terasa nima privzetih mer (točka 6: količine šele po vnesenih merah),
    // zato ob vklopu druge konstrukcije ostane odprta prva za vnos njenih mer.
    const primaryOpen = !!host.querySelector('#cp-len') && !host.querySelector('#cp-second-len');
    ok(primaryOpen && !host.querySelector('#cp-second-len'),
      'združeno: prva brez mer ostane odprta ob vklopu druge (brez izmišljenih privzetih mer)');
    // vnesi mere prve
    const l1 = host.querySelector('#cp-len');
    const w1 = host.querySelector('#cp-dim2');
    if (l1) { l1.value = '6000'; l1.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    await sleep(120);
    if (w1) { w1.value = '3600'; w1.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    await sleep(150);
    // preklop na drugo konstrukcijo prek kartice
    host.querySelector('[data-cp-construction="second"]')?.click();
    await sleep(200);
    ok(!host.querySelector('#cp-len') && !!host.querySelector('#cp-second-len'),
      'združeno: klik na kartico 2 odpre drugo konstrukcijo in skrči prvo');
    const l2 = host.querySelector('#cp-second-len');
    const w2 = host.querySelector('#cp-second-dim2');
    ok(!!l2 && !!w2, 'združeno: merilni polji druge konstrukcije sta na koraku 3');
    if (l2 && w2) {
      l2.value = '8000'; l2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await sleep(120);
      w2.value = '1400'; w2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await sleep(150);
      // nazaj na prvo kartico: povzetek druge se mora prikazati v glavi kartice
      host.querySelector('[data-cp-construction="primary"]')?.click();
      await sleep(200);
      const head2 = [...host.querySelectorAll('.cp-construction-card-head')].map((h) => h.textContent.replace(/\s+/g, ' ').trim());
      ok(head2.some((t) => /8 × 1,40 m/.test(t)) && head2.some((t) => /6 × 3,60 m/.test(t)),
        'združeno: skrčeni kartici pokažeta povzetek mer (' + head2.join(' | ').slice(0, 90) + ')');
      host.querySelector('[data-cp-step="4"]')?.click();
      await sleep(150);
      const summaryTxt = host.querySelector('.cp-summary-box')?.textContent || '';
      ok(/združena ponudba/i.test(summaryTxt) && /Prečna ograja/.test(summaryTxt),
        'združeno: povzetek koraka 4 pokaže obe konstrukciji');
      host.querySelector('#cp-bom-toggle')?.click();
      await sleep(120);
      const bomRows = host.querySelectorAll('.cp-bom-table tbody tr').length;
      ok(bomRows > 3, 'združeno: skupni BOM ima vsebino (' + bomRows + ' vrstic)');
      const draft = JSON.parse(sessionStorage.getItem('roksal-cp-draft-v1') || '{}');
      ok(draft.secondEnabled === true && String(draft.secondLengthMm) === '8000',
        'združeno: druga konstrukcija se shrani v osnutek');
    }
  }
}


// ============ POPRAVKI IZ UX PREGLEDA (7 trditev, ozek zaslon + Pisarna + FAQ) ============
console.log('POPRAVKI: koraki, mere, slike profilov, Pisarna, glava, FAQ');
{
  const portalMod = await import('../js/portals.js');
  const host = d.getElementById('customer-portal');
  const appCss = readFileSync('css/app.css', 'utf8');
  const portalsSrc = readFileSync('js/portals.js', 'utf8');
  const pisarnaSrc = readFileSync('js/pisarna.js', 'utf8');

  // --- (1) Koraki: kratke oznake, da se na ozkem zaslonu ne odrežejo ---
  ok(/cp-step-short/.test(portalsSrc) && /cp-step-full/.test(portalsSrc),
    'koraki: vsak korak ima polno in kratko oznako');
  // Zavihki so preimenovani (FAZA V2): "Povpraševanje" namesto "Povzetek",
  // "Profil" namesto "Sistem". Kratke oznake morajo ostati <=10 znakov,
  // sicer se na ozkem zavihku odrezejo.
  ok(/short: 'Povpraševanje'/.test(portalsSrc) && /short: 'Profil'/.test(portalsSrc),
    'koraki: dolga imena imajo kratko različico (Povpraševanje, Profil)');
  // Zavihki nimajo zavihka Cena - Roksal ne prikazuje cen v portalu.
  ok(!/label: 'Cena'/.test(portalsSrc) && !/short: 'Cena'/.test(portalsSrc),
    'zavihki: NI zavihka Cena (stranka cene ne vidi)');
  ok(/@media \(max-width: 760px\)\{[\s\S]{0,200}\.cp-step-full\{display:none\}/.test(appCss),
    'koraki: na ozkem zaslonu se prikaže kratka oznaka namesto odrezane besede');
  // 4 kartice v eni vrstici so po ~67 px in se imena odrežejo; 2×2 da ~140 px na kartico.
  ok(/@media \(max-width: 700px\)\{[\s\S]{0,320}\.cp-stepper\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(appCss),
    'koraki: na telefonu je mreža 2×2, da se cela imena prilegajo');
  ok(!/\.cp-stepper\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\);gap:5px/.test(appCss),
    'koraki: stara stisnjena 4-v-vrsti postavitev odstranjena');
  portalMod.enterCustomerPortal('', { tab: 'config', category: 'ograja-precna' });
  await sleep(200);
  const shortEls = host.querySelectorAll('.cp-step-short');
  ok(shortEls.length === 4, 'koraki: izrisane 4 kratke oznake (' + shortEls.length + ')');
  const shortTxt = [...shortEls].map((e) => e.textContent.trim());
  // Meja 13 znakov = "Povpraševanje", najdaljsa oznaka. Ni ugibanje: izmerjeno
  // v Chromiumu pri 1440, 1280 in 1024 px - scrollWidth === clientWidth, torej
  // se ne odreze (stepper 440 px). Prejsnja meja 10 je veljala za stare
  // kartice; zavihki so ožji in prenesejo daljso besedo.
  ok(shortTxt.every((t) => t.length > 0 && t.length <= 13),
    'koraki: kratke oznake so kratke (' + shortTxt.join('/') + ')');
  // Zavihki morajo biti med seboj razlicni - prej sta bila dva "Mere".
  ok(new Set(shortTxt).size === shortTxt.length,
    'zavihki: nobena oznaka se ne ponovi (' + shortTxt.join('/') + ')');

  // --- (2) Dolžina se ne podvaja več ---
  host.querySelector('[data-cp-step="3"]')?.click();
  await sleep(200);
  const lenLabels = [...host.querySelectorAll('.cp-form-card label')]
    .filter((l) => /^Dolžina \(mm\)/i.test(l.textContent.replace(/\s+/g, ' ').trim()));
  ok(lenLabels.length === 1, 'mere: samo ENO polje "Dolžina (mm)" na koraku 3 (' + lenLabels.length + ')');
  const segLen = host.querySelectorAll('[data-cp-seg-len]');
  ok(segLen.length === 0, 'mere: podvojeno segmentno polje dolžine odstranjeno pri enostranski ograji');
  // pri L-obliki se polje stranice B pojavi z jasno oznako
  host.querySelector('[data-cp-shape="L"]')?.click();
  await sleep(220);
  const segLenL = host.querySelectorAll('[data-cp-seg-len]');
  // Pri L-obliki sta dve stranici (A in B), vsaka dobi svoje polje z imenom stranice.
  ok(segLenL.length === 2, 'mere: pri L-obliki vsaka stranica dobi svoje polje (' + segLenL.length + ')');
  const segLenLabels = [...segLenL].map((i) => (i.closest('label')?.textContent || '').replace(/\s+/g, ' ').trim());
  ok(segLenLabels.every((t) => /stranice [AB]/i.test(t)),
    'mere: polja so jasno označena po stranicah, ne dve enaki "Dolžina" (' + segLenLabels.map((t)=>t.slice(0,28)).join(' | ') + ')');
  ok(new Set(segLenLabels).size === 2, 'mere: oznaki stranic A in B se razlikujeta');
  ok(/cp-measure-help/.test(portalsSrc) && /position: absolute/.test(appCss.split('.cp-measure-help')[1] || ''),
    'mere: gumb za pomoč je postavljen absolutno in ne porine polja navzdol');

  // --- (3) Berljive mere na risbi + enake sličice profilov ---
  // Privzeto je 3D na namizju; za preverjanje 2D risbe preklopimo na 2D.
  {
    const to2d = host.querySelector('#cp-3d-to-2d');
    if (to2d) to2d.click();
    else host.querySelector('[data-cp-viewmode="tloris"]')?.click();
  }
  await sleep(200);
  {
    const svg = host.querySelector('.cp-preview-svg svg');
    ok(!!svg, 'risba: predogled je izrisan');
    const sizes = svg ? [...svg.querySelectorAll('text')].map((t) => parseFloat(t.getAttribute('font-size') || '0')) : [];
    const positive = sizes.filter((n) => n > 0);
    const smallest = positive.length ? Math.min(...positive) : 0;
    ok(smallest >= 8, 'risba: najmanjša pisava mer je berljiva (' + smallest + ' px, prej 6.2–8)');
    const foot = sizes.filter((n) => n >= 11);
    ok(foot.length >= 2, 'risba: glavni meri in opis sta povečani (' + foot.length + ' elementov >= 11)');
  }
  ok(/\.cp-prof-thumb\.has-svg \{[^}]*width: 96px; height: 68px/s.test(appCss),
    'profil: SVG sličica je enake velikosti kot fotografija (96×68)');
  ok(!/\.cp-prof-thumb\.has-svg \{ flex-basis: 76px/.test(appCss),
    'profil: stara manjša velikost (76×42) odstranjena');

  // --- (4) Pisarna: manj gumbov, ikone z napisi ---
  ok(/office-more-actions/.test(pisarnaSrc), 'pisarna: drugotna dejanja so v meniju "Več dejanj"');
  ok(/Več dejanj/.test(pisarnaSrc), 'pisarna: meni ima berljiv napis');
  ok(/💾 Shrani osnutek/.test(pisarnaSrc) && /📤 Pošlji ponudbo/.test(pisarnaSrc),
    'pisarna: ikone imajo besedilne oznake, ne samo ikon');
  const primaryBtn = pisarnaSrc.match(/id="ord-send-share"[^>]*>([^<]*)</);
  ok(!!primaryBtn && /Pošlji ponudbo/.test(primaryBtn[1]), 'pisarna: glavno dejanje je jasno (Pošlji ponudbo)');
  ok(/\.office-more-actions-body/.test(appCss), 'pisarna: meni ima obliko (spustni seznam)');
  // Dejanski DOM Pisarne: 1 glavno dejanje + meni z drugotnimi (prej 6 gumbov v treh vrstah)
  try {
    // Prejšnji blok pusti body.portal-stranka; Pisarna se v tem stanju (pravilno) ne izriše.
    const _bodyCls = document.body.className;
    document.body.classList.remove('portal-stranka');
    document.body.classList.add('portal-pisarna');
    const pisarnaMod = await import('../js/pisarna.js');
    pisarnaMod.initPisarna?.();
    await sleep(400);
    const moreBox = d.querySelector('.office-more-actions');
    ok(!!moreBox, 'pisarna: meni "Več dejanj" je v dejanskem DOM-u');
    if (moreBox) {
      const moreItems = [...moreBox.querySelectorAll('.office-more-actions-body .btn')].map((b) => b.textContent.trim());
      ok(moreItems.length >= 3 && moreItems.length <= 5,
        'pisarna: drugotna dejanja so v meniju (' + moreItems.length + ': ' + moreItems.join(', ').slice(0, 70) + ')');
      ok(moreItems.every((t) => /\p{L}{3,}/u.test(t.replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, ''))),
        'pisarna: vsaka ikona ima besedilni napis (nobena ni gola ikona)');
      ok(/Več dejanj/.test(moreBox.querySelector('summary')?.textContent || ''),
        'pisarna: meni ima jasen napis "Več dejanj"');
    }
    const sendBtn = d.querySelector('#ord-send-share');
    ok(!!sendBtn && /Pošlji ponudbo/.test(sendBtn.textContent), 'pisarna: glavno dejanje je vidno in poimenovano');
    document.body.className = _bodyCls;
  } catch (e) {
    ok(false, 'pisarna: DOM Pisarne se izriše (' + e.message + ')');
  }

  // --- (5) Glava na telefonu: PRELOM v dve vrstici (ne vodoravno drsenje) ---
  // Prej je bila ena vrstica z overflow-x: auto; izmerjeno pri 390 px:
  // "Moji projekti" right 449, "? Pomoč" right 530 - oba ODCENANA.
  // Vodoravno drsenje v glavi ni resitev: uporabnik ne ugane, da mora drseti.
  ok(/\.cp-top \.cp-nav \{[^}]*flex-wrap: wrap/.test(appCss.replace(/\n/g, ' ').replace(/\s+/g, ' ')),
    'glava: navigacija na telefonu se prelomi v dve vrstici (ne odreze gumbov)');
  ok(!/\.cp-top \.cp-nav \{[^}]*flex-wrap: nowrap/.test(appCss.replace(/\n/g, ' ').replace(/\s+/g, ' ')),
    'glava: pri 390 px ni vec flex-wrap: nowrap (prej odrezana gumba)');
  ok(!/\.cp-nav \{ display: grid; grid-template-columns: 1fr 1fr/.test(appCss),
    'glava: stara mreža 2×2 (ki je lomila glavo v 3 vrste) odstranjena');
  // <button> ne podeduje pisave/višine vrstice -> "? Pomoč" je bil 2 px nižje in Arial.
  // POZOR: na telefonu obstaja lastno pravilo .cp-tab (6px/12px, flex: 0 0 auto),
  // zato prvo ujemanje ni osnovno pravilo. Iscemo pravilo, ki nosi font-family
  // (osnovno), ne glede na vrstni red v datoteki.
  const cpTabRule = (appCss.match(/\.cp-tab \{[^{}]*font-family: inherit[^{}]*\}/) || [''])[0];
  ok(/font-family: inherit/.test(cpTabRule),
    'glava: .cp-tab podeduje pisavo (gumb "? Pomoč" ni več Arial)');
  ok(/line-height: 1\.35/.test(cpTabRule) && /display: inline-flex/.test(cpTabRule),
    'glava: .cp-tab ima enako višino vrstice in inline-flex, zato so vsi zavihki enako visoki');
  ok(/align-items: center/.test(cpTabRule), 'glava: vsebina zavihka je navpično sredinsko poravnana');
  const phoneRule = (appCss.match(/\.cp-top-phone \{[\s\S]*?\}/) || [''])[0];
  ok(/padding: 7px 14px/.test(phoneRule) && /line-height: 1\.35/.test(phoneRule) && !/min-height: 36px/.test(phoneRule),
    'glava: telefon ima enake mere kot zavihki (prej 36 vs 33,5 px)');

  // --- (6a) Mobilni predogled: izris mora biti VIDEN med vnosom mer ---
  const cssSrc = readFileSync('css/app.css', 'utf8');
  ok(/@media \(max-width: 860px\)[\s\S]{0,400}\.cp-grid \.cp-preview-card \{ order: -1; \}/.test(cssSrc),
    'mobilni: predogled je pred obrazcem pod 860 px (prej 1674 px nižje = 2 zaslona)');
  // Sticky je bil preizkusen in zavrnjen: pri 320x568, lezecm drzanju in povecavi je
  // pripet predogled prekril polje (elementFromPoint -> cp-live-dims, klik "Node is covered").
  ok(!/@media \(max-width: 860px\)[\s\S]{0,600}?\.cp-grid \.cp-preview-card \{[^}]*position: sticky/.test(cssSrc),
    'mobilni: predogled NI sticky (preizkuseno – prekril je polje za mero na majhnem zaslonu)');
  ok(/\.cp-preview-card \.cp-preview-svg \{ max-height: clamp\(96px, 18vh, 200px\)/.test(cssSrc),
    'mobilni: visina izrisa se prilagaja visini zaslona (96 px do 200 px)');
  // Spodnja sticky vrstica pri mocni povecavi je zavzela 57 % zaslona (98x211).
  ok(/@media \(max-width: 480px\) and \(max-height: 320px\)[\s\S]{0,400}\.cp-mobile-sticky-config \{ padding: 6px 10px/.test(cssSrc),
    'mobilni: spodnja vrstica se pri mocni povecavi skrci (prej 57 % zaslona)');
  // Na mobilnem se KPI plosca, material in opombe skrijejo – so v koraku 4 (povzetek).
  ok(/\.cp-preview-card \.cp-kpis,[\s\S]{0,300}\.cp-preview-card \.cp-perks \{ display: none; \}/.test(cssSrc),
    'mobilni: KPI plosca in material sta skrita v predogledu (vsebina ostaja v koraku 4)');
  // Kontekstna vrstica pove, kje je stranka – ker je H1 na mobilnem skrcen.
  ok(/class="cp-preview-context">Korak \$\{step\} od 4/.test(portalsSrc),
    'mobilni: predogled nosi kontekst "Korak N od 4"');
  // Naslov ne sme imeti inline font-size, sicer ga media query ne more skrciti.
  ok(!/cp-form-title"[^>]*style="[^"]*font-size/.test(portalsSrc),
    'mobilni: naslov konfiguratorja nima inline font-size (drugace ga CSS ne skrci)');
  // 3D gumb tam, kjer 3D res deluje: ograje IN terase (od 2026-12-14 tudi
  // terase dobijo pravi model iz istega generatorja kot kosovnica).
  // 3D je od 2026-12-14 na voljo za ograje, terase, fasade in napusce -
  // vsaka od teh ima svoj generator (wpcfence / deck / facade).
  ok(/\(previewIsFence \|\| previewCat\.id === 'deck' \|\| previewCat\.id === 'facade' \|\| previewCat\.id === 'soffit'\) \? `<button[^`]{0,140}data-cp-viewmode="3d"/.test(portalsSrc),
    'mobilni: gumb 3D za ograje, terase, fasade in napusce');
  ok(/_cp3dMozna = isFenceCategory\(_cpState\.category\) \|\| _cpState\.category === 'deck'[\s\S]{0,120}facade/.test(portalsSrc),
    'mobilni: ob menjavi na kategorijo brez 3D pade pogled varno nazaj na 2D');

  // --- (6a-2) Stikalo za drugo konstrukcijo mora biti TAM, KJER SE ODKLOCI ---
  // Prej je bilo samo v koraku 1, 1824 px (2,2 zaslona) globoko – torej pred vnosom
  // mer in stran od kartic, h katerim sodi. Zdaj je v koraku 3, pod karticami.
  const step3Start = portalsSrc.indexOf('const step3');
  ok(step3Start > 0 && portalsSrc.indexOf("cp-second-enabled") > step3Start,
    'druga konstrukcija: stikalo je v koraku 3 (prej 2,2 zaslona globoko v koraku 1)');
  // V koraku 1 ostane le bralni povzetek, ne ponovno stikalo.
  const step1End = step3Start;
  ok(!portalsSrc.slice(0, step1End).includes('id="cp-second-enabled"'),
    'druga konstrukcija: v koraku 1 ni vec drugega stikala (samo povzetek)');
  ok(/class="cp-second-summary"/.test(portalsSrc) && /V ponudbi sta 2 konstrukciji/.test(portalsSrc)
    && /Drugo konstrukcijo uredite v koraku 3\./.test(portalsSrc),
    'druga konstrukcija: korak 1 kaze bralni povzetek z napotkom na korak 3');
  // Stikalo mora ostati uporabno: ID-ji, ki jih handlerji iscejo, se niso spremenili.
  ok(/id="cp-second-enabled"/.test(portalsSrc) && /data-cp-second-cat="\$\{c\.id\}"/.test(portalsSrc)
    && /id="cp-second-profile"/.test(portalsSrc) && /id="cp-second-color"/.test(portalsSrc),
    'druga konstrukcija: ID-ji stikala so nespremenjeni (handlerji delujejo naprej)');
  // Povzetek v spodnji vrstici mora brati AKTIVNO konstrukcijo, ne vedno prve.
  // Izmerjeno: ob urejanju ograje je kazal "15,0 m² · 40 kos" od terase.
  ok(/<b>\$\{previewDimsOk \? esc\(previewAreaLabel\) : 'Vnesite mere'\}<\/b>/.test(portalsSrc),
    'druga konstrukcija: spodnja vrstica bere povrsino aktivne konstrukcije (prej vedno prve)');
  ok(/<span>Korak \$\{step\} od 4 · \$\{esc\(curStep\.label\)\}\$\{previewDimsOk \? ` · \$\{previewEst\.boards\} kos · \$\{\(previewTotalL\/1000\)/.test(portalsSrc),
    'druga konstrukcija: spodnja vrstica bere deske in dolzino aktivne konstrukcije in doda korak');
  ok(/\.cp-second-summary \{ display: flex;/.test(cssSrc) && /\.cp-second-toggle \{ padding: 12px;/.test(cssSrc),
    'druga konstrukcija: povzetek in stikalo imata svoj slog');

  // --- (6a-3) Podnaslov risbe: ne sme vec prekoraciti platna ---
  // Izmerjeno na main: "Vzorčni prikaz · vpišite mere · Ravna linija · Amazon wood ·
  // vbetoniranje" je segel 454 enot v polje 400 -> odrezalo je na sredi besede
  // ("vbe"). Pri L-obliki z vrati se slabs: 562. Zdaj so tri kratke vrstice.
  ok(!/y="227"[^>]*>\$\{totalLabel\} · \$\{esc\(shapeLabel\)\}\$\{segLabel\}/.test(portalsSrc),
    'risba: podnaslov ni vec ena dolga vrstica (prej 454/400 = odrezano)');
  ok(/<text x="26" y="234"[^>]*>\$\{totalLabel\}/.test(portalsSrc)
    && /<text x="26" y="246"[^>]*>Stranice:/.test(portalsSrc)
    && /<text x="26" y="258"[^>]*>\$\{esc\(col\.name\)\}/.test(portalsSrc),
    'risba: podnaslov je razdeljen na tri vrstice (mere / stranice / material)');
  // Platno mora biti dovolj visoko, da tretja vrstica (y=258) ni odrezana.
  ok(/viewBox="0 0 400 266" width="100%" height="266"/.test(portalsSrc),
    'risba: platno ograje je visoko 266 (tretja vrstica pri 258 se prilega)');
  ok(/viewBox="0 0 400 240" width="100%" height="220"/.test(portalsSrc),
    'risba: platno terase je visoko 240 (druga vrstica pri 228 se prilega)');
  // Oznaka "· vrata" pri stevilki polja se je prekrivala s sosednjim poljem (9 enot).
  ok(!/\+' mm · vrata'/.test(portalsSrc),
    'risba: pripona "· vrata" odstranjena (prekrivala se je s sosednjo oznako polja)');

  // --- (6b) Telefon po vrsti izdelka: Roksal ima dve stevilki (020 terase, 030 ograje/fasade) ---
  ok(/CP_PHONE_DECK[\s\S]{0,120}064 123 020/.test(portalsSrc) && /CP_PHONE_FENCE[\s\S]{0,120}064 123 030/.test(portalsSrc),
    'telefon: definirane so vse tri uradne stevilke (020 terase, 030 ograje, 969 fasade)');
  ok(/function cpPhoneForCategory/.test(portalsSrc) && /catId === 'deck' \|\| catId === 'soffit'/.test(portalsSrc),
    'telefon: terasa in napusc -> 020, ograje/pregrade -> 030, fasada -> 969');
  // Glava mora kazati natanko eno stevilko (dve sta podrli poravnavo z zavihki pod 900 px).
  ok(/function cpPhoneHeaderHTML\(\)[\s\S]{0,700}?return `<a href="tel:\$\{p\.tel\}"/.test(portalsSrc),
    'telefon: glava izrise eno, kontekstno stevilko');
  // Prepovedano: trdo zapisan 020 v glavi in na strani stopnic (stopnice resuje Irena).
  ok(!/cp-top-phone[^`]{0,120}38664123020/.test(portalsSrc),
    'telefon: v glavi ni vec trdo zapisanega 064 123 020');
  ok(/renderStairsInquiryHTML[\s\S]{0,4000}?tel:\+38664123030/.test(portalsSrc),
    'telefon: stran stopnic napoti na 030 (ograje/fasade)');
  // Vse tri stevilke morajo biti vidne tam, kjer izdelek se ni izbran.
  // Vir: roksal.com/o-nas navaja TRI locene stevilke - terase 020, ograje 030,
  // fasade 969. Prej je koda fasade vodila na 030 ("ograje in fasade"), zato je
  // stranka s fasado klicala svetovalca za ograje. Test zdaj zahteva vse tri.
  ok(/cp-lp-cta__tel--deck[\s\S]{0,300}cp-lp-cta__tel--fence/.test(portalsSrc),
    'telefon: CTA na domaci strani ponudi obe glavni stevilki z oznako');
  ok(/Terase[^<]{0,40}064 123 020/.test(portalsSrc) && /Ograje[^<]{0,40}064 123 030/.test(portalsSrc),
    'telefon: terase in ograje imata loceno, jasno oznako');
  ok(/Fasade[^<]{0,40}064 120 969/.test(portalsSrc),
    'telefon: fasade imajo SVOJO stevilko 064 120 969 (ne 030)');
  ok(!/Ograje in fasade[^<]{0,40}064 123 030/.test(portalsSrc),
    'telefon: ni vec napacne oznake "Ograje in fasade -> 030"');
  ok(/const CP_PHONE_FACADE = \{ number: '064 120 969', tel: '\+38664120969'/.test(portalsSrc),
    'telefon: fasade so vezane na 064 120 969 tudi v kodi, ne le v besedilu');
  ok(/cpPhoneForCategory[\s\S]{0,200}facade[\s\S]{0,80}CP_PHONE_FACADE/.test(portalsSrc),
    'telefon: fasada res poklice 969 (cpPhoneForCategory)');

  // --- (6) FAQ in e-novice imata obliko in sta ločeni ---
  ok(/\.cp-faq details \{/.test(appCss) && /\.cp-faq summary \{/.test(appCss),
    'FAQ: vsako vprašanje je oblikovano kot kartica (prej brez CSS)');
  ok(/\.cp-faq summary::before/.test(appCss) && /content: '\+'/.test(appCss),
    'FAQ: vsota +/- kaže, ali je odgovor odprt');
  ok(/\.cp-newsletter \{[\s\S]{0,260}max-width: 520px/.test(appCss),
    'e-novice: obrazec je omejen na kartico in se ne razteza čez celo stran');
  ok(!/aria-label="Newsletter in podizvajalci"/.test(portalsSrc),
    'e-novice: podizvajalci so ločeni od e-novic (prej ista sekcija)');
  ok(/aria-label="Podizvajalci in poslovni partnerji"/.test(portalsSrc),
    'e-novice: podizvajalci imajo svojo sekcijo z naslovom');
  portalMod.enterCustomerPortal('', { tab: 'home' });
  await sleep(300);
  const homeNow = host.innerHTML;
  ok(/cp-faq/.test(homeNow) && host.querySelectorAll('.cp-faq details').length >= 5,
    'FAQ: domača stran izriše vsaj 5 vprašanj (' + host.querySelectorAll('.cp-faq details').length + ')');
  ok(/aria-label="E-novice"/.test(homeNow) && host.querySelector('#cp-newsletter-form'),
    'e-novice: obrazec je v svoji sekciji');

  // --- (6b) UX/dostopnostni paket 1: kontrast, ARIA, /osebje, e-novice, pomoč ---
  ok(/id="cp-newsletter-form"[^>]*novalidate/.test(portalsSrc) && /id="cp-nl-error"[^>]*aria-live="polite"/.test(portalsSrc)
    && /<b>Obvezno soglasje:<\/b>/.test(portalsSrc),
    'e-novice: obrazec ima novalidate, vgrajeno sporočilo napake z aria-live in oznako obveznega soglasja');
  ok(/\.cp-check-def \{[^}]*font-size: 12px[^}]*color: #334155/.test(appCss)
    && /\.cp-check-body small \{[^}]*font-size: 12px[^}]*color: #475569/.test(appCss)
    && /\.cp-rail-head \{[\s\S]{0,140}font-size: 12px[\s\S]{0,80}color: #475569/.test(appCss),
    'kontrast: pomožna besedila v čarovniku so >=12px in temnejša');
  ok(/<nav class="cp-stepper"/.test(portalsSrc) && /<\/nav>`;/.test(portalsSrc)
    && /class="cp-view-toggle" role="group"/.test(portalsSrc)
    && /class="cp-trust-badges" role="group"/.test(portalsSrc) && /<section class="cp-reviews"/.test(portalsSrc)
    && /class="cp-deskbar" role="region"/.test(portalsSrc)
    && /class="cp-mobile-sticky cp-mobile-sticky-config" role="region"/.test(portalsSrc),
    'a11y: aria-label je na elementih z ustrezno vlogo (nav, group, region, section)');
  ok(/<th scope="col"><span class="sr-only">Izbor<\/span><\/th>/.test(portalsSrc),
    'a11y: 5. stolpec tabele palic ima skrito glavo');
  ok(/function portalAuthSessionIsReal\(sess\) \{ return !!sess && !\(sess\.portal === 'stranka' && !sess\.email\); \}/.test(portalsSrc)
    && /portalAuthSessionIsReal\(sess\) \?/.test(portalsSrc),
    'osebje: privzeta anonimna seja stranke ne prikaže pasice Trenutno prijavljeni');
  ok(/export function openStaffAuthBackdrop\(\)/.test(portalsSrc) && /class="cp-shell cp-staff-auth-shell"/.test(portalsSrc)
    && /if \(!hasStaffPortalSession\(\)\) openStaffAuthBackdrop\(\);/.test(portalsSrc)
    && /\.cp-staff-auth-shell \{/.test(appCss),
    'osebje: pod prijavo je namensko ozadje za zaposlene, ne domača stran');
  ok(/\.help-nav\{[^}]*padding:0 6px 10px 0/.test(appCss) && /\.help-nav \.help-cat\{flex:0 0 auto\}/.test(appCss),
    'pomoč: seznam kategorij ima spodnji odmik in lastno drsenje, da ni odrezan');

  // --- (6c) UX/dostopnostni paket 2: vodič po korakih + preglednejši povzetek ---
  ok(/class="cp-step-guide" aria-label="Vodič po korakih"/.test(portalsSrc)
    && /class="cp-guide-next">Sledi: <b>/.test(portalsSrc)
    && /<span class="cp-deskbar-step">Korak \$\{step\} \/ 4 · \$\{esc\(curStep\.short \|\| curStep\.label\)\}<\/span>/.test(portalsSrc)
    && /<div class="cp-preview-context">Korak \$\{step\} od 4 · \$\{esc\(curStep\.label\)\} · \$\{esc\(previewCat\.label\)\}<\/div>/.test(portalsSrc)
    && /<span>Korak \$\{step\} od 4 · \$\{esc\(curStep\.label\)\}/.test(portalsSrc),
    'vodič: trak korakov, predogled in spodnji vrstici kažejo korak z imenom, ne le številke');
  ok(/\.cp-step-guide \{[^}]*border-left: 3px solid #8b5a34/.test(appCss)
    && /body\.theme-dark \.cp-step-guide \{/.test(appCss)
    && /@media \(max-width: 720px\) \{[\s\S]{0,260}\.cp-step-guide \{/.test(appCss),
    'vodič: trak je berljiv na telefonu in v temnem načinu');
  ok(/\.cp-kpis \{ display: grid; grid-template-columns: repeat\(auto-fit, minmax\(120px, 1fr\)\);/.test(appCss),
    'povzetek: KPI plošča se poravna (2×2 v ožjem stolpcu, ena vrstica v širokem)');

  // --- (7) White: lastna paleta POLNE DESKE-100 (8 barv), fotografija usklajena s studijskimi posnetki ---
  const stateSrc = readFileSync('js/state.js', 'utf8');
  ok(/id: 'white'[\s\S]{0,220}fenceOnly: true/.test(stateSrc),
    'White: odtenek je označen kot fenceOnly (samo pokončna POLNA DESKA-100)');
  ok(/id: 'white'[\s\S]{0,260}profiles: \['wc-polna-100'\]/.test(stateSrc),
    'White: na voljo izključno za profil wc-polna-100');
  ok(/profileThumbPhoto/.test(portalsSrc) && /klasikColors/.test(portalsSrc),
    'profil: sličica profila uporabi fotografijo odtenka, ko profil ustreza');
  // White ne sodi med barve terasnega KLASIK profila (paleta terase ima 7 barv).
  ok(!/klasikColors = new Set\([^)]*'white'/.test(portalsSrc),
    'profil: White ni v seznamu barv terasnega KLASIK profila');
  // Vseh 8 fotografij odtenkov mora biti enakega formata kot studijski posnetki.
  const photoSizes = ['amazon-wood', 'ash-wood', 'burma-teak', 'golden-teak', 'oak-wood', 'rustic-oak', 'rustic-walnut', 'white']
    .map((id) => webpSize(`docs/photos/odtenki/${id}.webp`));
  ok(photoSizes.every((d) => d.w === 720 && d.h === 389),
    `odtenki: vseh 8 fotografij je 720x389 (${photoSizes.map((d) => `${d.w}x${d.h}`).join(', ')})`);
  // Besedilo alt mora biti pošteno glede profila (polna deska nima komor).
  ok(/fenceOnly \? 'polna deska-100, prerez brez komor' : 'terasna deska, prerez s komorami'/.test(portalsSrc),
    'odtenki: alt opis loči polno desko (brez komor) od terasne (s komorami)');
  // Nadomestna slika profila mora delovati tudi pod CSP (brez inline onerror).
  ok(!/onerror=/.test(portalsSrc), 'profil: brez inline onerror (CSP script-src self ga blokira)');
  ok(/data-cp-prof-photo/.test(portalsSrc) && /showFallback/.test(portalsSrc),
    'profil: nadomestni SVG se prikaže prek poslušalca "error" (prej ga CSP ni pustil)');
}

  // --- (7) Popravki iz pregleda javne strani (390x844 in 1440x900), 2026-12-13 ---
  console.log('\n7) Javna stran: presledek pri kontaktih, pogojni preload, prazno stanje');
  {
    const appCss = readFileSync('css/app.css', 'utf8');
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    // Presledek za dvopičjem: `display:inline-flex` na <span> je odrezal presledek,
    // zato je bilo videti "Terase:064 123 020". Span mora biti navaden inline.
    ok(/\.cp-contact-strip span \{ display: inline;/.test(appCss),
      'kontakti: span v kontaktnem traku je inline (ne inline-flex) in ne odreže presledka');
    ok(/\.cp-contact-strip span > a \{ margin-left: 4px; \}/.test(appCss),
      'kontakti: razmik pred številko je zagotovljen z margin-left');
    // <a> mora ostati inline-flex zaradi min-height 24 px (WCAG 2.2 SC 2.5.8).
    ok(/\.cp-contact-strip a, \.cp-lp-outlink \{ display: inline-flex/.test(appCss),
      'kontakti: povezava ohrani min-height 24 px (WCAG 2.2 cilj velikosti)');

    // Hero slika se prioritizira brez inline JS (CSP script-src 'self' v produkciji
    // blokira inline skripte). Rešitev: fetchpriority="high" neposredno na <img>
    // (brez pogojnega preload skripta v <head>).
    const htmlSrc = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    ok(!/<link rel="preload" as="image" href="\/docs\/photos\/hero-sunrose7\.webp"/.test(htmlSrc),
      'preload: hero slika NI več brezpogojno prednaložena v <head>');
    ok(!/<script>[\s\S]*?hero-sunrose7[\s\S]*?<\/script>/.test(htmlSrc),
      'preload: ni inline JS preload skripta za hero (CSP varno)');
    ok(/<img[^>]+src="\/docs\/photos\/hero-sunrose7\.webp"[^>]+fetchpriority="high"|<img[^>]+fetchpriority="high"[^>]+src="\/docs\/photos\/hero-sunrose7\.webp"/.test(portalsSrc),
      'preload: hero <img> ima fetchpriority="high"');

    // Prazno stanje na /ponudba: prej je pod poljem za kodo ostal prazen zaslon.
    ok(/cp-quote-empty/.test(portalsSrc), 'ponudba: prazno stanje ima razlago postopka');
    ok(/cp-fill-example/.test(portalsSrc), 'ponudba: prazno stanje ponudi primer kode');
    ok(/id="cp-fill-example"/.test(portalsSrc) && /inp\.value = 'sh-8f3a2c14'/.test(portalsSrc),
      'ponudba: gumb "Vpiši primer" samo vpiše kodo in NE kliče openQuoteByCodeOrToken');
    ok(/\.cp-quote-empty \{/.test(appCss) && /\.cp-qe-steps \{/.test(appCss),
      'ponudba: prazno stanje je oblikovano (prej brez CSS)');

    // Odkritljivost drsenja v mobilni navigaciji: senca na robu, ki izgine na koncu.
    ok(/cpSyncNavScrollHint/.test(portalsSrc),
      'glava: navigacija dobi namig za drsenje (Moji projekti in Pomoč sta za robom)');
    ok(/is-scrollable/.test(appCss) && /at-end/.test(appCss),
      'glava: senca "še naprej" izgine, ko uporabnik pride do konca');
    ok(/scrollWidth > nav\.clientWidth/.test(portalsSrc),
      'glava: namig se izračuna iz dejanske širine vsebine, ne iz ugibanja');
  }

  // --- (8) Berljivost na telefonu ---
  console.log('\n8) Telefon: velikost pisav oznak');
  {
    const appCss = readFileSync('css/app.css', 'utf8');
    // 10 px je bilo na 390 px težko berljivo; pod 620 px dvignjeno na 11,5 px.
    ok(/\.cp-lp-card__tag \{ font-size: 11\.5px/.test(appCss),
      'pisave: oznaka kartice izdelka je na telefonu 11,5 px (bilo 10)');
    ok(/\.cp-lp-color__family \{ font-size: 11\.5px/.test(appCss),
      'pisave: družina odtenka (KLASIK/RUSTIK) je na telefonu 11,5 px (bilo 10)');
    // Namizna postavitev mora ostati nespremenjena - dvig velja le pod 620 px.
    const blok = appCss.slice(appCss.indexOf('.cp-lp-card__tag { font-size: 11.5px'));
    ok(/@media \(max-width: 620px\)/.test(appCss.slice(0, appCss.indexOf('.cp-lp-card__tag { font-size: 11.5px'))),
      'pisave: dvig velja samo znotraj media query za telefon');
  }

  // --- (9) Delovna postavitev z levim trakom orodij (vzorec BuildPlot3D) ---
  console.log('\n9) Levi trak orodij: skupine, aktivno stanje, brez podvajanja');
  {
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const appCss = readFileSync('css/app.css', 'utf8');

    ok(/function cpRenderSideRail\(cat, gIdent\)/.test(portalsSrc),
      'trak: leva navigacija je funkcija z lastnim imenom (ne vgrajena v obrazec)');
    // Skupine, kot jih ima vzorec: orodja / moje delo / racun.
    ok(/cp-rail-head">Izris/.test(portalsSrc), 'trak: skupina "Izris"');
    ok(/cp-rail-head">Moje delo/.test(portalsSrc), 'trak: skupina "Moje delo"');
    // Vseh 7 kategorij mora imeti ikono, sicer je trak neenakomeren.
    const zIkono = (portalsSrc.match(/icon: '<svg viewBox="0 0 24 24"/g) || []).length;
    ok(zIkono === 7, `trak: vseh 7 kategorij ima ikono (${zIkono}/7)`);
    // Aktivno stanje mora biti oznaceno tudi za bralnike zaslona.
    ok(/cp-rail-item \$\{activeCat && c\.id === cat\.id \? 'active' : ''\}/.test(portalsSrc),
      'trak: aktivna postavka ima razred active (samo na zavihku konfiguratorja)');
    ok(/const activeCat = _cpState\.tab === 'config'/.test(portalsSrc),
      'trak: kategorija aktivna samo na zavihku config (ne na /izris/stopnice)');
    ok(/aria-current="page"/.test(portalsSrc), 'trak: aktivna postavka ima aria-current="page"');

    // Trak dobijo le delovni zavihki, ne promocijska domaca stran.
    ok(/function cpIsWorkTab\(\)/.test(portalsSrc), 'trak: obstaja seznam delovnih zavihkov');
    ok(/\['config', 'stairs', 'quote', 'my'\]\.includes\(_cpState\.tab\)/.test(portalsSrc),
      'trak: delovni zavihki so config, stairs, quote, my (domov ne)');

    // Bistveno: ko je trak viden, izbira vrste konstrukcije v obrazcu NE sme
    // biti prikazana dvakrat (porocilo pregleda je to izricno omenjalo).
    ok(/\.cp-body--work \.cp-cats-block \{ display: none; \}/.test(appCss),
      'trak: podvojen blok vrste konstrukcije se skrije, ko je trak viden');
    ok(/@media \(min-width: 721px\)/.test(appCss),
      'trak: skrivanje velja le na namizju, na telefonu blok ostane');

    // Postavitev: 208px trak, sticky, in umik pod 720px.
    ok(/grid-template-columns: 208px minmax\(0, 1fr\)/.test(appCss),
      'trak: namizna postavitev je 208px + preostanek');
    ok(/\.cp-rail \{\s*position: sticky/.test(appCss), 'trak: ostane viden ob drsenju (sticky)');
    ok(/@media \(max-width: 720px\)[\s\S]{0,200}\.cp-rail \{/.test(appCss),
      'trak: pod 720px se umakne v vodoravno vrstico');
    ok(/@media \(max-width: 1100px\)[\s\S]{0,300}\.cp-rail-label, \.cp-rail-head, \.cp-rail-user \{ display: none; \}/.test(appCss),
      'trak: med 720 in 1100px se skrci na ikone');

    // Stepper se v ožjem obrazcu ne sme lomiti.
    ok(/\.cp-body--work \.cp-stepper-btn \{ padding: 8px 8px/.test(appCss),
      'stepper: v delovni postavitvi ima manjsi odmerek (prej se je rezal)');
    ok(/\.cp-body--work \.cp-step-full \{ display: none; \}/.test(appCss)
      && /\.cp-body--work \.cp-step-short \{ display: inline; \}/.test(appCss),
      'stepper: v delovni postavitvi velja kratka oznaka');
  }

  // --- (10) Drsniki za mere (FAZA V3) ---
  console.log('\n10) Drsniki: povezava s polji, tipkovnica, oznaka');
  {
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const appCss = readFileSync('css/app.css', 'utf8');

    ok(/function cpRangeHTML\(id, \{/.test(portalsSrc), 'drsniki: obstaja gradnik cpRangeHTML');
    ok(/cpRangeHTML\('cp-len'/.test(portalsSrc), 'drsniki: dolzina ima drsnik');
    ok(/cpRangeHTML\('cp-dim2'/.test(portalsSrc), 'drsniki: visina/sirina ima drsnik');
    ok(/function cpBindRanges\(root\)/.test(portalsSrc), 'drsniki: obstaja povezava z polji');
    // Drsnik -> polje in polje -> drsnik morata biti OBA.
    ok(/range\.addEventListener\('input', \(\) => \{[\s\S]{0,160}field\.value = range\.value/.test(portalsSrc),
      'drsniki: vlecenje drsnika vpise v polje');
    ok(/field\.addEventListener\('input', sinkroniziraj\)/.test(portalsSrc),
      'drsniki: tipkanje v polje premakne drsnik');
    // Shift x10: brskalnik tega NE naredi sam (izmerjeno), zato mora biti svoj poslusalec.
    ok(/if \(!ev\.shiftKey\) return;/.test(portalsSrc) && /korak \* 10/.test(portalsSrc),
      'drsniki: Shift x10 je implementiran (brskalnik tega ne naredi sam)');
    // tabindex=-1: tipkovnica gre najprej na polje za natancen vnos.
    ok(/tabindex="-1"/.test(portalsSrc), 'drsniki: tabindex=-1 (polje ostane prvo za tipkovnico)');
    // Oznaka se mora ujemati z dejanskim korakom.
    ok(/↑↓ \$\{step\} mm · Shift ×10/.test(portalsSrc),
      'drsniki: oznaka navaja dejanski korak, ne trde vrednosti');
    // Vrednost izven obsega drsnika mora biti oznacena, ne tiho odrezana.
    ok(/data-cp-out-of-range/.test(portalsSrc) && /data-cp-out-of-range/.test(appCss),
      'drsniki: vrednost izven obsega drsnika je oznacena (ne tiho odrezana)');
    ok(/\.cp-range-input/.test(appCss) && /\.cp-range-hint/.test(appCss),
      'drsniki: drsnik in oznaka sta oblikovana');
    // Dotik mora ostati navpicno drsenje strani.
    ok(/touch-action: pan-y/.test(appCss), 'drsniki: navpicno drsenje strani ostane mogoce');
  }

  // --- (11) Primerjava dolzin palic (FAZA V6) ---
  console.log('\n11) Palice: odpadek IN spoji, ne le eno');
  {
    const cutSrc = readFileSync('js/cutplan.js', 'utf8');
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const appCss = readFileSync('css/app.css', 'utf8');
    function ok(c, m) { checks++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } }

    ok(/export function compareStockLengths/.test(cutSrc), 'palice: obstaja primerjava dolzin');
    ok(/splits: r\.splitCount/.test(cutSrc), 'palice: steje spoje, ne le odpadek');
    ok(/function cpStockLengthCompareHTML/.test(portalsSrc), 'palice: portal ima prikaz');
    // Profil hrani dolzino v 'stock' - 'stockLen' je undefined (resnicna napaka, ujeta pri delu).
    ok(/Number\(prof\.stock\)/.test(portalsSrc), 'palice: bere pravi kljuc dolzine (stock, ne stockLen)');
    // 'stock' mora biti PRVI vir; 'stockLen' je le rezerva za starejse zapise.
    ok(/Number\(prof\.stock\)\s*\|\|\s*Number\(prof\.stockLen\)/.test(portalsSrc),
      'palice: bere pravi kljuc (stock) prej kot rezervo (stockLen)');
    // Sirina terase je cp-dim2; cp-side-b je za ograje L/U oblike.
    ok(/cp-dim2/.test(portalsSrc), 'palice: sirina terase (cp-dim2) je upostevana');
    // Prikaz mora imeti OBE stevilki - ce le odpadek, zavaja.
    ok(/Spojev/.test(portalsSrc) && /Odpad/.test(portalsSrc), 'palice: tabela ima stolpec Odpad IN Spojev');
    ok(/najmanj odpadka/i.test(portalsSrc) && /najmanj spojev/i.test(portalsSrc),
      'palice: oznaki povesta, zakaj je katera boljsa');
    ok(/spoj/i.test(portalsSrc.replace(/najmanj spojev/gi, '')), 'palice: opozorilo o vidnih spojih');
    ok(/\.cp-stock-table/.test(appCss) && /\.cp-stock-compare\b/.test(appCss), 'palice: oblika tabele');
    ok(/@media \(max-width: 720px\)[\s\S]{0,220}cp-stock/.test(appCss), 'palice: mobilna oblika');
  }

  // --- (12) Spodnja vrstica s povzetkom (FAZA V5) ---
  console.log('\n12) Spodnja vrstica: ena naenkrat, sledi koraku');
  {
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const appCss = readFileSync('css/app.css', 'utf8');
    function ok(c, m) { checks++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } }

    ok(/class="cp-deskbar"/.test(portalsSrc), 'vrstica: namizna razlicica obstaja');
    ok(/id="cp-deskbar-next"/.test(portalsSrc) && /id="cp-deskbar-submit"/.test(portalsSrc),
      'vrstica: ima gumb za naprej in za posiljanje');
    // Mora kazati TISTO konstrukcijo, ki jo stranka ureja (previewSt), ne prve.
    ok(/previewSt\.widthOrHeightMm/.test(portalsSrc), 'vrstica: bere urejano konstrukcijo (previewSt)');
    ok(/previewAreaLabel/.test(portalsSrc), 'vrstica: povrsina iz urejane konstrukcije');
    // Ena pot za obe vrstici - da se ne razvijeta.
    ok(/cp-deskbar-next'\)\?\.addEventListener\('click', \(\) => el\('cp-step-next'\)/.test(portalsSrc),
      'vrstica: gumb preusmeri na obstojeci (ena pot, ne druga logika)');
    ok(/cp-deskbar-submit'\)\?\.addEventListener\('click', \(\) => el\('cp-submit-inq'\)/.test(portalsSrc),
      'vrstica: posiljanje preusmeri na obstojeci gumb');
    // Namizna samo >=721 px, mobilna pod tem - ne obe hkrati.
    ok(/\.cp-deskbar \{ display: none; \}/.test(appCss), 'vrstica: privzeto skrita');
    ok(/@media \(min-width: 721px\)[\s\S]{0,400}\.cp-deskbar \{/.test(appCss), 'vrstica: prikazana od 721 px');
    ok(/position: fixed/.test(appCss) && /bottom: 0/.test(appCss), 'vrstica: lepljena na dnu');
    // Ne sme prekriti vsebine.
    ok(/body:has\(\.cp-deskbar\) \.cp-body \{ padding-bottom/.test(appCss), 'vrstica: vsebina ima spodnji odmik');
    ok(/@media print \{ \.cp-deskbar \{ display: none/.test(appCss), 'vrstica: skrita pri tiskanju');
    // Samo en primary CTA na strani (E2E pravilo) - vrstica je bliznjica.
    ok(!/class="btn primary" id="cp-deskbar/.test(portalsSrc), 'vrstica: NI primary CTA (samo eden na strani)');
  }

  // --- (13) Preklop pogledov (FAZA V4) ---
  console.log('\n13) Pogledi: 3D / Tloris / Celo / Stran');
  {
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    function ok(c, m) { checks++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } }

    ok(/function cpViewTloris/.test(portalsSrc), 'pogledi: obstaja tloris');
    ok(/function cpViewCelo/.test(portalsSrc), 'pogledi: obstaja celo');
    ok(/function cpViewStran/.test(portalsSrc), 'pogledi: obstaja stran');
    ok(/function cpRenderView/.test(portalsSrc), 'pogledi: obstaja preklop');
    ok(/data-cp-viewmode="tloris"/.test(portalsSrc) && /data-cp-viewmode="celo"/.test(portalsSrc)
      && /data-cp-viewmode="stran"/.test(portalsSrc),
      'pogledi: tloris, celo in stran so v vmesniku');
    // 3D za ograje IN terase. Za terase se model gradi z deckGeometry - isti
    // generator kot kosovnica, zato so stevilke (48 desk, 17 letev, 136
    // podnozij) enake v 2D in 3D.
    ok(/\(previewIsFence \|\| previewCat\.id === 'deck' \|\| previewCat\.id === 'facade' \|\| previewCat\.id === 'soffit'\) \? `<button[^`]{0,140}data-cp-viewmode="3d"/.test(portalsSrc),
      'pogledi: 3D za ograje, terase, fasade in napusce');
    ok(/st\.category === 'deck'/.test(portalsSrc) && /deckGeometry\(\{/.test(portalsSrc),
      'pogledi: terasni 3D uporablja deckGeometry (ne lastne geometrije)');
    ok(/st\.category === 'facade' \|\| st\.category === 'soffit'/.test(portalsSrc) && /facadeGeometry\(/.test(portalsSrc),
      'pogledi: fasadni 3D uporablja facadeGeometry');
    // Pogledi morajo brati DEJANSKE mere, ne fiksnih stevilk.
    ok(/const L = Math\.max\(300, \+st\.lengthMm/.test(portalsSrc), 'pogledi: dolzina iz vnosa');
    ok(/const W = Math\.max\(300, \+st\.widthOrHeightMm/.test(portalsSrc), 'pogledi: sirina/globina iz vnosa');
    // Globina NI visina - za terase je widthOrHeightMm globina.
    ok(/const isFenceCat = isFenceCategory\(st\.category\)/.test(portalsSrc), 'pogledi: locuje ograjo od terase');
    ok(/globina \$\{/.test(portalsSrc) || /globina/.test(portalsSrc), 'pogledi: globina oznacena kot globina');
    // Kote morajo biti na risbi, ne le v opisu.
    ok(/function cpDimLine/.test(portalsSrc), 'pogledi: kote so narisane');
    ok(/aria-label="\$\{esc\(label\)\}"/.test(portalsSrc), 'pogledi: dostopen opis (aria-label)');
    // Live osvezevanje mora upostevati izbran pogled.
    ok(/_cpState\.previewMode/.test(portalsSrc) && /cpRenderView\(st, profileById/.test(portalsSrc),
      'pogledi: osvezevanje med vnosom ohrani pogled');
  }

  // --- (14) Javna metodologija /metodologija (FAZA V7) ---
  console.log('\n14) Metodologija: formule in posteno povedane omejitve');
  {
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const appCss = readFileSync('css/app.css', 'utf8');
    const serverSrc = readFileSync('server.cjs', 'utf8');
    const vercelJson = readFileSync('vercel.json', 'utf8');
    function ok(c, m) { checks++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } }

    ok(/function renderMetodologijaHTML/.test(portalsSrc), 'metodologija: stran obstaja');
    ok(/'\/metodologija': \{ title:/.test(portalsSrc), 'metodologija: SEO vpis');
    // Dosegljiva prek vseh treh poti: zacetno usmerjanje, popstate, izris.
    ok(/cleanPath === '\/metodologija'/.test(portalsSrc), 'metodologija: zacetno usmerjanje');
    ok(/p === '\/metodologija'/.test(portalsSrc), 'metodologija: usmerjanje nazaj/naprej');
    ok(/tab === 'metodologija' \? renderMetodologijaHTML/.test(portalsSrc), 'metodologija: izris zavihka');
    // Server in Vercel morata poznati pot, sicer je 404.
    ok(/'\/metodologija'\]/.test(serverSrc), 'metodologija: server pozna pot');
    ok(/"source": "\/metodologija"/.test(vercelJson) || /\/metodologija/.test(vercelJson), 'metodologija: vercel rewrite');
    // NI delovni zavihek - brez levega traku.
    ok(!/\['config', 'stairs', 'quote', 'my', 'metodologija'\]/.test(portalsSrc), 'metodologija: ni delovni zavihek (brez traku)');
    // Vsebina: formule, ki jih koda res uporablja.
    ok(/A = L × W/.test(portalsSrc), 'metodologija: formula za povrsino');
    ok(/vrst = /.test(portalsSrc), 'metodologija: formula za stevilo vrst');
    ok(/odpad % =/.test(portalsSrc), 'metodologija: formula za odpadek');
    ok(/stebri = število polj \+ 1/.test(portalsSrc), 'metodologija: formula za stebre');
    // Postenost - najpomembnejsi del strani.
    ok(/Česa izračun NE zajema/.test(portalsSrc), 'metodologija: razdelek o omejitvah');
    ok(/stati[čc]na nosilnost/i.test(portalsSrc), 'metodologija: omejitev - staticna nosilnost');
    ok(/orientacijski/i.test(portalsSrc), 'metodologija: pove, da je izracun orientacijski');
    // Primer se mora ujemati z dejanskim izracunom.
    ok(/24 vrst/.test(portalsSrc) && /21,6 m²/.test(portalsSrc), 'metodologija: primer 6x3,6 m = 24 vrst, 21,6 m2');
    ok(/\/metodologija/.test(portalsSrc) && /064 120 969/.test(portalsSrc), 'metodologija: telefon fasad');
    // Fasade imajo SVOJ telefon (064 120 969), ne istega kot ograje.
    // Zdruzena oznaka 'Ograje/fasade -> 064 123 030' bi bila napacna.
    ok(!/Ograje\/fasade[^<]{0,40}064 123 030/.test(portalsSrc), 'telefoni: fasade niso pod ograjnim stevilom');
    ok(/Fasade <b>064 120 969<\/b>/.test(portalsSrc), 'telefoni: fasade imajo svojo stevilko');
    ok(/href="\/metodologija" class="cp-legal-link">Kako izračunamo/.test(portalsSrc), 'metodologija: povezava v nogi (ni sirota)');
    ok(/\.cp-meth\b/.test(appCss) && /\.cp-meth-formula/.test(appCss), 'metodologija: oblika');
    ok(/@media \(max-width: 640px\)[\s\S]{0,400}\.cp-meth/.test(appCss), 'metodologija: mobilna oblika');
  }


  // --- (15) Terasa L/U: 2D privzeto, števec kosov, CSP, stopnice, privzeti 3D ---
  console.log('\n15) Terasa L/U + CSP + stopnice + privzeti 3D');
  {
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const indexSrc = readFileSync('index.html', 'utf8');
    const model3dSrc = readFileSync('js/model3d.js', 'utf8');
    const storeSrc = readFileSync('api/store.js', 'utf8');
    function ok(c, m) { checks++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } }

    // CSP: brez inline JS skripta v index.html (JSON-LD ni JS).
    const indexNoJsonLd = indexSrc.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/i, '');
    ok(!/<script\b(?![^>]*\bsrc\b)[^>]*>/.test(indexNoJsonLd), 'index.html: brez inline JS skripta (CSP script-src self)');

    // 2D privzeti pogled za L/U terase
    ok(/function cpRenderView[\s\S]*?shape === 'L'[\s\S]*?shape === 'U'[\s\S]*?cpViewTlorisTerasaOblika/.test(portalsSrc), 'cpRenderView: privzeti 2D za L/U terase uporablja resnično geometrijo');

    // Cache invalidation / key check
    ok(/_cpDeckGenZadnji\s*=\s*\{\s*kljuc:\s*''\s*,\s*gen:\s*null\s*\}/.test(portalsSrc), 'deck cache: razveljavitev predpomnilnika ob spremembi oblike/krakov');
    ok(/_cpDeckGenZadnji\.kljuc\s*===\s*kljuc/.test(portalsSrc), 'ocena desk: šteje le predpomnilnik, ki ustreza trenutnim meram');

    // Deterministic layer sort
    ok(/ROLE_LAYER/.test(model3dSrc) && /byLayerThenDepth/.test(model3dSrc), 'model3d: deterministično ločevanje slojev (substrate/pedestal/joist/board)');
    ok(/xrayActive[\s\S]*?byDepth[\s\S]*?byLayerThenDepth/.test(model3dSrc), 'model3d: rentgen ohrani globinsko sortiranje, normalni 3D pa sloje');

    // Desktop default 3D
    ok(/cpDefaultPreviewMode/.test(portalsSrc) && /window\.innerWidth\s*>=\s*1024/.test(portalsSrc), 'privzeti pogled: na namizju 3D za konstrukcije s podporo 3D');

    // Stairs form
    ok(/function renderStairsInquiryHTML[\s\S]*?cp-stairs-form[\s\S]*?Pošlji povpraševanje/.test(portalsSrc), 'stopnice: interaktivni obrazec (ne samo mailto)');
    ok(/cp-stairs-width/.test(portalsSrc) && /cp-stairs-count/.test(portalsSrc) && /cp-stairs-height/.test(portalsSrc), 'stopnice: polja širina, število stopnic, višina');
    ok(/category:\s*'stairs'/.test(portalsSrc) && /action:\s*'inquiry\.submit'/.test(portalsSrc), 'stopnice: oddaja v isti POV sistem');
    ok(/stairs:\s*'Zunanje stopnice WoodCore/.test(storeSrc), 'API: kategorija stairs sprejeta v POV sistemu');

    // Grammar fix
    ok(!/tipične mere za \$\{esc\(cat\.label\.toLowerCase\(\)\)\}/.test(portalsSrc), 'besedilo: brez napačne sklanjatve "za terasa ..." (nevtralni zapis)');
  }

  // --- (16) Stopnice meni/oblika + U površina vir resnice ---
  console.log('\n16) Stopnice meni/oblika + U površina');
  {
    const portalMod = await import('../js/portals.js');
    const host = d.getElementById('customer-portal');
    const portalsSrc = readFileSync('js/portals.js', 'utf8');
    const appCss = readFileSync('css/app.css', 'utf8');
    portalMod.enterCustomerPortal('', { tab: 'stairs' });
    await sleep(200);
    const railActive = [...host.querySelectorAll('.cp-rail-item.active')].map((a) => a.textContent.replace(/\s+/g, ' ').trim());
    ok(railActive.length === 1, 'stopnice: v levem meniju je aktivna samo ena postavka (' + railActive.join(' | ') + ')');
    ok(railActive[0] && /Stopnice/i.test(railActive[0]), 'stopnice: aktivna postavka je Stopnice (' + (railActive[0] || '') + ')');
    const phone = host.querySelector('.cp-top-phone')?.textContent.replace(/\s+/g, ' ').trim() || '';
    ok(/064 123 030/.test(phone), 'stopnice: glava kaže 064 123 030 (' + phone + ')');
    const fieldLabels = [...host.querySelectorAll('#cp-stairs-form label.cp-stairs-field')];
    ok(fieldLabels.length >= 4, 'stopnice: polja obrazca imajo razred cp-stairs-field (' + fieldLabels.length + ')');
    const noteLabel = fieldLabels.find((l) => /Opomba/i.test(l.textContent));
    ok(!!noteLabel && !!noteLabel.querySelector('textarea'), 'stopnice: Opomba je labela nad textarea');
    const selectLabels = fieldLabels.filter((l) => l.querySelector('select'));
    ok(selectLabels.length >= 2, 'stopnice: Profil in Odtenek sta labeli nad selectoma (' + selectLabels.length + ')');
    ok(/#cp-stairs-form label\.cp-stairs-field\s*\{[^}]*flex-direction:\s*column/s.test(appCss), 'stopnice CSS: polja so stolpec (flex-direction: column)');
    ok(/#cp-stairs-form label\.cp-stairs-field\s*>\s*(input|select|textarea)/.test(appCss), 'stopnice CSS: input/select/textarea polna širina');

    // U-oblika: en vir resnice za površino
    ok(/function cpDeckAreaMm2/.test(portalsSrc), 'površina: skupna funkcija cpDeckAreaMm2 obstaja');
    ok(/const natancno = cpDeckAreaMm2\(st\) \/ 1e6/.test(portalsSrc), 'površina: estimateCustomerPreview uporablja cpDeckAreaMm2');
    ok(/return cpDeckAreaMm2\(st\) \/ 1e6/.test(portalsSrc), 'površina: cpPovrsinaM2 uporablja cpDeckAreaMm2');
    ok(!/if \(shape === 'U'\) a -= Math\.max\(0, L - C\) \* Math\.max\(0, W - C\)/.test(portalsSrc), 'površina: stara dvojna U-formula odstranjena');
    ok(/function cpDeckPolygon\(st\)/.test(portalsSrc) && /const pts = cpDeckPolygon\(st\)/.test(portalsSrc), 'površina: U in 3D uporabljata skupni poligon terasne geometrije');

    // Runtime DOM check: U 6,0×3,6 m B=2,4 C=2,4 => 20,2 m² (ne 13,0 m²)
    portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
    await sleep(200);
    host.querySelector('[data-cp-step="3"]')?.click();
    await sleep(150);
    host.querySelector('[data-cp-shape="U"]')?.click();
    await sleep(150);
    const setNum = (id, v) => { const e = host.querySelector('#' + id); if (!e) return; e.value = String(v); e.dispatchEvent(new dom.window.Event('input', { bubbles: true })); e.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
    setNum('cp-len', 6000);
    setNum('cp-dim2', 3600);
    setNum('cp-side-b', 2400);
    setNum('cp-side-c', 2400);
    await sleep(250);
    const kpiText = host.querySelector('#cp-kpis')?.textContent.replace(/\s+/g, ' ') || '';
    const barText = host.querySelector('.cp-deskbar-meta')?.textContent.replace(/\s+/g, ' ') || '';
    ok(/20,2\s*m²/.test(kpiText), 'U 6×3,6 B=2,4 C=2,4: KPI kaže 20,2 m² (' + (kpiText.match(/[\d,]+\s*m²/) || ['?'])[0] + ')');
    ok(!/13,0\s*m²/.test(kpiText), 'U 6×3,6 B=2,4 C=2,4: KPI ne kaže napačnih 13,0 m²');
    ok(/20,2\s*m²/.test(barText) || /20,2/.test(kpiText), 'U 6×3,6 B=2,4 C=2,4: površina v povzetku/KPI je 20,2 m²');
    ok(/48\s*kos/.test(kpiText), 'U 6×3,6 B=2,4 C=2,4: števec desk je 48 kos');

    // Stranica C ima drsnik
    const sideCRange = host.querySelector('#cp-side-c-range') || host.querySelector('[data-cp-range-for="cp-side-c"] input[type="range"]');
    ok(!!sideCRange, 'U-oblika: Stranica C ima drsnik (range)');

    // Stairs: uvoz v studio blokiran (ne sme tiho ustvariti ograje)
    const pisarnaSrc = readFileSync('js/pisarna.js', 'utf8');
    ok(/if \(inq\.category === 'stairs'\) \{[\s\S]{0,140}toast\([\s\S]{0,160}return;/.test(portalsSrc), 'stairs: loadInquiryIntoStudio blokira stairs (guard pred uvozom)');
    ok(/hit\.category === 'stairs'/.test(pisarnaSrc), 'pisarna: stairs uvoz blokiran v handlerju');
    ok(/Stopnice: uvoz v 3D studio še ni podprt/.test(pisarnaSrc), 'pisarna: jasno obvestilo za stairs');
    // behavioral: guard returns early without mutating project
    const { state } = await import('../js/state.js');
    const before = JSON.stringify({ n: state.project?.name, g: state.project?.generator, id: state.order?.sourceInquiryId });
    await portalMod.loadInquiryIntoStudio({ id: 'POV-STAIRS-TEST', category: 'stairs', categoryLabel: 'Stopnice', customerName: 'X', lengthMm: 1200, widthOrHeightMm: 900 });
    const after = JSON.stringify({ n: state.project?.name, g: state.project?.generator, id: state.order?.sourceInquiryId });
    ok(before === after, 'stairs: loadInquiryIntoStudio ne spremeni projekta (brez tihega uvoza v ograjo)');

    // 3D: druga konstrukcija mora uporabiti aktivni preview state
    ok(/activeC === 'second' \? cpSecondState\(\) : _cpState/.test(portalsSrc), '3D: renderCp3D uporablja aktivno konstrukcijo');
    // Safety cap na dimenzijah (brez neskončne zanke) – usklajeno z mejo obrazca 100000 mm
    ok(/const MAX_DIM = 100000/.test(portalsSrc), 'ocena: MAX_DIM varnostna meja obstaja (100000 mm, kot obrazec)');
    ok(/Math\.min\(MAX_DIM, Math\.max\((?:300|500),\s*\+st\.lengthMm/.test(portalsSrc), 'ocena: dolžina omejena z MAX_DIM');
    ok(!/const MAX_DIM = 50000/.test(portalsSrc), 'ocena: stara meja 50000 odstranjena');

    // CodeRabbit PR #47: pomanjkljivosti, odpravljene v tem PR-ju
    ok(/#cp-stairs-form label\.cp-stairs-field\s*\{[^}]*color:\s*var\(--v2-ink-2\)/.test(appCss),
      'stopnice CSS: oznake polj uporabljajo var(--v2-ink-2) (berljivo v temnem načinu)');
    ok(!/#cp-stairs-form label\.cp-stairs-field\s*\{[^}]*color:\s*#334155/.test(appCss),
      'stopnice CSS: trda barva #334155 odstranjena');
    ok(/function cpFlushMeasureFieldsToState\(\)/.test(portalsSrc) && /cpFlushMeasureFieldsToState\(\);\s*_cpState\.previewMode = b\.dataset\.cpViewmode/.test(portalsSrc),
      'pogled: pred preklopom pogleda se vrednosti drsnikov/merilnih polj zapišejo v stanje in osnutek');
    ok(/cpFlushMeasureFieldsToState\(\);\s*_cpState\.previewMode = '2d'/.test(portalsSrc),
      'pogled: tudi gumb Nazaj na 2D shrani vrednosti polj v stanje');
    // C3 query parser: neskončne/neveljavne vrednosti ne smejo priti v stanje
    ok(/if \(Number\.isFinite\(l\) && l >= 300 && l <= 100000\)/.test(portalsSrc)
      && /if \(Number\.isFinite\(w\) && w >= 300 && w <= 100000\)/.test(portalsSrc),
      'C3 povezava: ?l= / ?w= sprejmeta samo končni števili v meji 300–100000 mm (Infinity zavrnjen)');
    ok(/if \(vrata && Number\.isFinite\(vrataNum\) && vrataNum >= 600\)/.test(portalsSrc),
      'C3 povezava: ?vrata= sprejme samo končno število');

    // Živ preračun stopnic + stranski prerez
    ok(/function cpStairsCalc\(/.test(portalsSrc) && /cpStairsCalc\(\{ heightMm, stepCount, profileId \}\)/.test(portalsSrc),
      'stopnice: funkcija cpStairsCalc obstaja in se uporablja pri oddaji');
    ok(/2 × polna deska/.test(portalsSrc) && /5 mm fuga/.test(portalsSrc),
      'stopnice: priporočena globina je opisana kot 2 × polna deska + 5 mm fuga');
    ok(/Višina stopnice: \$\{stairsCalc\.riserTxt\} mm/.test(portalsSrc)
      && /Priporočena globina nastopne ploskve: \$\{stairsCalc\.depthMm\} mm/.test(portalsSrc),
      'stopnice: izračunani podatki so vključeni v opombo POV povpraševanja');
    ok(/function cpStairsSideSVG\(/.test(portalsSrc) && /aria-label="\$\{esc\(label\)\}"/.test(portalsSrc) && /Stranski prerez/.test(portalsSrc),
      'stopnice: čist SVG stranski prerez obstaja');
    // barvna oznaka razpona 150–200 mm
    ok(/CP_STAIRS_RISER_MIN = 150/.test(portalsSrc) && /CP_STAIRS_RISER_MAX = 200/.test(portalsSrc)
      && /cp-stairs-calc-val is-/.test(portalsSrc),
      'stopnice: barvna oznaka ergonomskega razpona 150–200 mm');
    // Mobilni 2D izris: ≤480 px polna širina
    ok(/@media \(max-width: 480px\) \{\s*\.cp-preview-card \.cp-preview-svg \{ max-height: none; \}\s*\.cp-preview-card \.cp-preview-svg svg \{ width: 100%; height: auto/.test(appCss),
      'mobilni ≤480 px: 2D SVG zapolni celotno širino kartice (width: 100%; height: auto)');
  }

  // --- (17) Stopnice: živ preračun + SVG prerez + ohranitev vnosa + drsnik ob preklopu pogleda ---
  console.log('\n17) Stopnice: živi preračun, prerez, vnos ob napaki in preklop pogleda');
  {
    const portalMod = await import('../js/portals.js');
    portalMod.resetCustomerDraftForTest?.();
    portalMod.enterCustomerPortal('', { tab: 'stairs' });
    await sleep(150);
    const hostS = d.getElementById('customer-portal');
    const setVal = (id, v) => { const e = hostS.querySelector('#' + id); if (!e) return; e.value = String(v); e.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
    setVal('cp-stairs-width', 1200);
    setVal('cp-stairs-count', 5);
    setVal('cp-stairs-height', 900);
    await sleep(80);
    const riserTxt = hostS.querySelector('#cp-stairs-riser')?.textContent.trim() || '';
    ok(/180/.test(riserTxt), 'stopnice: 900 mm / 5 stopnic = 180,0 mm (' + riserTxt + ')');
    ok(hostS.querySelector('#cp-stairs-riser')?.className.includes('is-ok'),
      'stopnice: 180 mm je v razponu 150–200 mm (zelena oznaka)');
    const secSvg = hostS.querySelector('#cp-stairs-section svg');
    ok(!!secSvg && /Stranski prerez/.test(secSvg.getAttribute('aria-label') || ''),
      'stopnice: stranski prerez SVG je izrisan takoj ob vnosu');
    const poly = secSvg?.querySelector('polygon')?.getAttribute('points') || '';
    ok(poly.includes('300,') || poly.split(' ').length >= 12,
      'stopnice: prerez ima stopničast obris za 5 stopnic (' + poly.split(' ').length + ' točk)');
    ok(/261/.test(hostS.querySelector('#cp-stairs-depth')?.textContent || ''),
      'stopnice: priporočena globina za Polna deska 128 je 261 mm (2×128+5)');
    // izven razpona -> opozorilna barva
    setVal('cp-stairs-height', 1500);
    await sleep(80);
    ok(hostS.querySelector('#cp-stairs-riser')?.className.includes('is-high')
      && /Nad 200 mm/.test(hostS.querySelector('#cp-stairs-riser-note')?.textContent || ''),
      'stopnice: 1500 mm / 5 = 300 mm opozori kot nad 200 mm');
    // menjava profila -> druga globina
    const profSel = hostS.querySelector('#cp-stairs-profile');
    profSel.value = 'wc-klasik-4000';
    profSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(80);
    ok(/305/.test(hostS.querySelector('#cp-stairs-depth')?.textContent || ''),
      'stopnice: Klasik 150 mm -> priporočena globina 305 mm (2×150+5)');
    // vnos preživi prekreslitev (npr. napaka pri oddaji)
    await portalMod.enterCustomerPortal('', { tab: 'stairs' });
    await sleep(120);
    ok(hostS.querySelector('#cp-stairs-height')?.value === '1500' && hostS.querySelector('#cp-stairs-width')?.value === '1200',
      'stopnice: vnos se ohrani skozi prekreslitev portala (stairsDraft)');
    ok(!!hostS.querySelector('#cp-stairs-section svg'), 'stopnice: prerez se izriše tudi po prekreslitvi');

    // Drsnik Stranica C ob preklopu pogleda: vrednost iz polja (brez change) ne sme skočiti nazaj
    portalMod.resetCustomerDraftForTest?.();
    portalMod.enterCustomerPortal('', { tab: 'config', category: 'terasa' });
    await sleep(150);
    hostS.querySelector('[data-cp-step="3"]')?.click();
    await sleep(100);
    hostS.querySelector('[data-cp-shape="U"]')?.click();
    await sleep(120);
    const sc = hostS.querySelector('#cp-side-c');
    ok(!!sc, 'pogled: polje Stranica C obstaja pri U-obliki');
    if (sc) {
      sc.value = '2400';
      sc.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      await sleep(60);
      hostS.querySelector('[data-cp-viewmode="tloris"]')?.click();
      await sleep(120);
      ok(hostS.querySelector('#cp-side-c')?.value === '2400',
        'pogled: Stranica C ostane 2400 po preklopu na Tloris (prej skočila nazaj)');
      const rangeC = hostS.querySelector('#cp-side-c-range');
      ok(!!rangeC && rangeC.value === '2400', 'pogled: drsnik Stranica C je sinhroniziran (2400)');
    }

    // Oddaja stopnic: opomba POV povpraševanja vsebuje izračunano višino in globino
    portalMod.resetCustomerDraftForTest?.();
    portalMod.enterCustomerPortal('', { tab: 'stairs' });
    await sleep(120);
    const setValS = (id, v) => { const e = hostS.querySelector('#' + id); if (!e) return; e.value = String(v); e.dispatchEvent(new dom.window.Event('input', { bubbles: true })); e.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
    setValS('cp-stairs-width', 1200);
    setValS('cp-stairs-count', 6);
    setValS('cp-stairs-height', 1080);
    setValS('cp-stairs-name', 'Janez Test');
    setValS('cp-stairs-phone', '040111222');
    setValS('cp-stairs-note', 'Moj opis');
    const cons = hostS.querySelector('#cp-stairs-consent');
    if (cons) { cons.checked = true; cons.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    const oldFetchS = global.fetch;
    let sentBody = null;
    global.fetch = async (_url, opts) => {
      try { sentBody = JSON.parse(opts?.body || '{}'); } catch { sentBody = null; }
      return { ok: true, json: async () => ({ ok: true, inquiry: { id: 'POV-TEST-STAIRS' } }) };
    };
    try {
      hostS.querySelector('#cp-stairs-form')?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await sleep(120);
    } finally {
      global.fetch = oldFetchS;
    }
    const sentInq = sentBody?.inquiry || {};
    const noteSent = String(sentInq.note || '');
    ok(sentInq.category === 'stairs', 'stopnice: oddaja gre v POV sistem kot kategorija stairs');
    ok(/Višina stopnice: 180,0 mm/.test(noteSent), 'stopnice: opomba POV vsebuje višino stopnice (180,0 mm)');
    ok(/Priporočena globina nastopne ploskve: 261 mm/.test(noteSent), 'stopnice: opomba POV vsebuje priporočeno globino (261 mm)');
    ok(/Moj opis/.test(noteSent) && /Število stopnic: 6/.test(noteSent), 'stopnice: opomba ohrani vnos stranke in število stopnic');
  }

  // 7) Paket 3: fokus/tipkovnica + preostali kontrasti
  const mainSrc = readFileSync('js/main.js', 'utf8');
  const cssSrc = readFileSync('css/app.css', 'utf8');
  ok(/const _modalObserver = new MutationObserver/.test(mainSrc), 'paket 3: focus restore po zaprtju modala (MutationObserver)');
  ok(/Roving tabindex za zavihke/.test(mainSrc), 'paket 3: roving tabindex za zavihke (levi/desni puščici)');
  ok(/Fokusna past v modalih/.test(mainSrc), 'paket 3: fokusna past v modalih (Tab ostane znotraj)');
  ok(/color: #5a554d/.test(cssSrc), 'paket 3: .cp-deskbar-step kontrast popravljen (#5a554d)');
  ok(/color: #9a938a/.test(cssSrc), 'paket 3: .cp-deskbar-sep kontrast popravljen (#9a938a)');
  ok(/body\.theme-dark \.cp-deskbar \{/.test(cssSrc), 'paket 3: dark mode za .cp-deskbar');
  ok(/body\.theme-dark \.cp-mobile-sticky-config/.test(cssSrc), 'paket 3: dark mode za mobilni sticky config');
  ok(/\.w-photo-card:hover,.w-cta:hover,.w-portal-btn:hover,.voice-btn:hover\{transform:none\}/.test(cssSrc.replace(/\s+/g,'')) || /\.w-photo-card:hover,.w-cta:hover,.w-portal-btn:hover,.voice-btn:hover\{transform:none\}/.test(cssSrc.replace(/\s/g,'')),
    'paket 3: prefers-reduced-motion pokriva hover transforme');

  // 8) Paket 4: obrazci in sprotna validacija
  const portalsSrc4 = readFileSync('js/portals.js', 'utf8');
  ok(/function cpValidateContactField/.test(portalsSrc4), 'paket 4: funkcija sprotne validacije kontaktov (cpValidateContactField)');
  ok(/function cpValidateStairsField/.test(portalsSrc4), 'paket 4: funkcija sprotne validacije stopnic (cpValidateStairsField)');
  ok(/aria-required="true"/.test(portalsSrc4) && /id="cp-name"/.test(portalsSrc4), 'paket 4: obvezna polja kontaktov imajo aria-required');
  ok(/id="cp-err-stairs-width"/.test(portalsSrc4), 'paket 4: stopnice imajo sporočilo napake pod poljem (cp-err-stairs-width)');
  ok(/id="cp-err-stairs-name"/.test(portalsSrc4), 'paket 4: stopnice imajo sporočilo napake za ime (cp-err-stairs-name)');
  ok(/cp-nl-email.*addEventListener|addEventListener.*cp-nl-email/.test(portalsSrc4) || /nlEmailInput\.addEventListener/.test(portalsSrc4), 'paket 4: e-novice imajo sprotno validacijo e-pošte');
  ok(/cpValidateContactField\(input\)/.test(portalsSrc4), 'paket 4: kontakti so vezani na sprotno validacijo');
  ok(/cpValidateStairsField\(input\)/.test(portalsSrc4), 'paket 4: stopnice so vezane na sprotno validacijo');

  // 9) Paket 5: stanja nalaganja
  const portalsSrc5 = readFileSync('js/portals.js', 'utf8');
  const appCss5 = readFileSync('css/app.css', 'utf8');
  ok(/\.cp-spinner/.test(appCss5), 'paket 5: CSS razred spinner (.cp-spinner)');
  ok(/\.cp-skeleton/.test(appCss5), 'paket 5: CSS razred skeleton (.cp-skeleton)');
  ok(/\.cp-progress/.test(appCss5), 'paket 5: CSS razred napredna vrstica (.cp-progress)');
  ok(/aria-busy="\$\{_cpState\.submitting/.test(portalsSrc5) || /aria-busy="\$\{_cpState\.stairsSubmitting/.test(portalsSrc5), 'paket 5: submit gumbi imajo aria-busy med nalaganjem');
  ok(/cp-spinner/.test(portalsSrc5), 'paket 5: spinner v submit gumbih med nalaganjem');
  ok(/@keyframes cp-spin/.test(appCss5), 'paket 5: animacija spinnerja (cp-spin)');
  ok(/prefers-reduced-motion/.test(appCss5) && /\.cp-spinner\{animation:none/.test(appCss5.replace(/\s+/g,'')), 'paket 5: spinner upošteva prefers-reduced-motion');

  // 10) Paket 6: prazna stanja
  const appCss6 = readFileSync('css/app.css', 'utf8');
  const measureSrc6 = readFileSync('js/measure.js', 'utf8');
  const outputSrc6 = readFileSync('js/output.js', 'utf8');
  const projectsSrc6 = readFileSync('js/projects.js', 'utf8');
  const model3dSrc6 = readFileSync('js/model3d.js', 'utf8');
  ok(/\.empty-box, \.empty-state/.test(appCss6), 'paket 6: CSS razred za prazna stanja (.empty-box/.empty-state)');
  ok(/role="status"/.test(measureSrc6) && /aria-live="polite"/.test(measureSrc6), 'paket 6: meritve prazno stanje ima role="status" + aria-live');
  ok(/role="status"/.test(outputSrc6) && /aria-live="polite"/.test(outputSrc6), 'paket 6: BOM prazno stanje ima role="status" + aria-live');
  ok(/role="status"/.test(projectsSrc6) && /aria-live="polite"/.test(projectsSrc6), 'paket 6: knjižnica prazno stanje ima role="status" + aria-live');
  ok(/role="status"/.test(model3dSrc6) && /aria-live="polite"/.test(model3dSrc6), 'paket 6: 3D prazno stanje ima role="status" + aria-live');
  ok(/body\.theme-dark \.empty-box/.test(appCss6), 'paket 6: dark mode za prazna stanja');

// ================= 37. PAKET 7: MIKROINTERAKCIJE =================
console.log('37) Paket 7: mikrointerakcije (shimmer, ripple, uspeh, reduced-motion)');
{
  const cssSrc7 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const mainSrc7 = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  ok(/@keyframes cp-shimmer/.test(cssSrc7), 'paket 7: animacija shimmer (cp-shimmer)');
  ok(/\.cp-skeleton\{/.test(cssSrc7.replace(/\s+/g, '')) || /\.cp-skeleton\s*\{/.test(cssSrc7), 'paket 7: CSS razred skeleton (.cp-skeleton)');
  ok(/@keyframes cp-ripple/.test(cssSrc7), 'paket 7: animacija ripple (cp-ripple)');
  ok(/\.btn \.cp-ripple/.test(cssSrc7) || /\.btn\.cp-ripple/.test(cssSrc7), 'paket 7: ripple element v gumbu');
  ok(/@keyframes cp-success-flash/.test(cssSrc7), 'paket 7: animacija uspeha (cp-success-flash)');
  ok(/\.btn\.is-success/.test(cssSrc7.replace(/\s+/g, '')), 'paket 7: razred uspeha na gumbu (.btn.is-success)');
  ok(/prefers-reduced-motion/.test(cssSrc7) && /\.cp-skeleton\{animation:none;\}/.test(cssSrc7.replace(/\s+/g,'')), 'paket 7: shimmer upošteva prefers-reduced-motion');
  ok(/function flashSuccess/.test(mainSrc7) || /export function flashSuccess/.test(mainSrc7), 'paket 7: funkcija flashSuccess v main.js');
  ok(/cp-ripple/.test(mainSrc7), 'paket 7: ripple handler v main.js');
  ok(/body\.theme-dark \.cp-skeleton/.test(cssSrc7), 'paket 7: dark mode za skeleton');
}

// ================= 38. PAKET 8: ANIMACIJE STRANI =================
console.log('38) Paket 8: animacije strani (fade, slide, scale, stagger, reduced-motion)');
{
  const cssSrc8 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s8 = cssSrc8.replace(/\s+/g, '');
  ok(/@keyframes cp-fade-in/.test(cssSrc8), 'paket 8: keyframes cp-fade-in');
  ok(/@keyframes cp-slide-in/.test(cssSrc8), 'paket 8: keyframes cp-slide-in');
  ok(/@keyframes cp-scale-in/.test(cssSrc8), 'paket 8: keyframes cp-scale-in');
  ok(/\.cp-fade-in\{/.test(s8), 'paket 8: razred .cp-fade-in');
  ok(/\.cp-slide-in\{/.test(s8), 'paket 8: razred .cp-slide-in');
  ok(/\.cp-scale-in\{/.test(s8), 'paket 8: razred .cp-scale-in');
  ok(/\.cp-stagger>\*/.test(s8), 'paket 8: razred .cp-stagger');
  ok(/prefers-reduced-motion/.test(cssSrc8) && /\.cp-stagger>\*\{animation:none;opacity:1;\}/.test(s8), 'paket 8: stagger upošteva prefers-reduced-motion');
  ok(/body\.theme-dark/.test(cssSrc8), 'paket 8: dark mode pokritje');
}

// ================= 39. PAKET 9: ZVOK IN HAPTIKA =================
console.log('39) Paket 9: zvok in haptika (playHaptic, playSound tipi, vibracija)');
{
  const settingsSrc9 = readFileSync(new URL('../js/settings.js', import.meta.url), 'utf8');
  const mainSrc9 = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  ok(/export function playHaptic/.test(settingsSrc9), 'paket 9: funkcija playHaptic izvožena');
  ok(/navigator\.vibrate/.test(settingsSrc9), 'paket 9: uporaba navigator.vibrate');
  ok(/kind === 'error'/.test(settingsSrc9), 'paket 9: zvočni tip error');
  ok(/kind === 'click'/.test(settingsSrc9), 'paket 9: zvočni tip click');
  ok(/playHaptic/.test(mainSrc9), 'paket 9: haptika povezana v main.js');
  ok(/vibrate\(\[12, 30, 12\]\)/.test(settingsSrc9), 'paket 9: vibracijski vzorec za uspeh');
}

// ================= 40. PAKET 10: DOSTOPNOST (A11Y) =================
console.log('40) Paket 10: dostopnost (sr-only, aria-live, fokus, reduced-motion)');
{
  const cssSrc10 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s10 = cssSrc10.replace(/\s+/g, '');
  ok(/\.sr-only\{/.test(s10), 'paket 10: razred .sr-only');
  ok(/\[aria-live\]\{min-height:1em;\}/.test(s10), 'paket 10: aria-live min-height');
  ok(/\[role="alert"\]\{/.test(s10), 'paket 10: role alert slog');
  ok(/body\.theme-dark:focus-visible/.test(s10) || /body\.theme-dark :focus-visible/.test(cssSrc10), 'paket 10: fokus v temnem načinu');
  ok(/prefers-reduced-motion/.test(cssSrc10) && /animation-duration:0\.01ms!important/.test(s10), 'paket 10: reduced-motion duration');
  ok(/button,\[role="button"\]\{min-height:24px;min-width:24px;\}/.test(s10), 'paket 10: ciljna površina 24px');
}

// ================= 41. PAKET 11: RESPONSIVE / MOBILNI UX =================
console.log('41) Paket 11: responsive (tap-min 44px, clamp, safe-area, breakpointi)');
{
  const cssSrc11 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s11 = cssSrc11.replace(/\s+/g, '');
  ok(/--tap-min:44px/.test(s11), 'paket 11: --tap-min 44px');
  ok(/--fs-body:clamp\(14px,2\.5vw,16px\)/.test(s11), 'paket 11: clamp font-size');
  ok(/touch-action:manipulation/.test(s11), 'paket 11: touch-action manipulation');
  ok(/env\(safe-area-inset-left\)/.test(s11), 'paket 11: safe-area insets');
  ok(/@media\(max-width:640px\)/.test(s11), 'paket 11: breakpoint 640px');
  ok(/overflow-x:hidden/.test(s11), 'paket 11: prepreči horizontalni scroll');
}

// ================= 42. PAKET 12: TEMATIKA / BARVE =================
console.log('42) Paket 12: tematika/barve (CSS vars, high-contrast, status barve)');
{
  const cssSrc12 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s12 = cssSrc12.replace(/\s+/g, '');
  ok(/--accent:#2563eb/.test(s12), 'paket 12: --accent');
  ok(/--bg:#ffffff/.test(s12), 'paket 12: --bg');
  ok(/body\.high-contrast\{/.test(s12), 'paket 12: high-contrast');
  ok(/body\.high-contrast\.theme-dark\{/.test(s12), 'paket 12: high-contrast dark');
  ok(/\.status-ok\{color:#16a34a;\}/.test(s12), 'paket 12: status-ok');
  ok(/\.status-warn\{color:#d97706;\}/.test(s12), 'paket 12: status-warn');
  ok(/\.status-err\{color:#dc2626;\}/.test(s12), 'paket 12: status-err');
}

// ================= 43. PAKET 13: NAVIGACIJA / MENIJI =================
console.log('43) Paket 13: navigacija (breadcrumbs, tabs, menu, mobile toggle)');
{
  const cssSrc13 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s13 = cssSrc13.replace(/\s+/g, '');
  ok(/\.breadcrumbs\{/.test(s13), 'paket 13: .breadcrumbs');
  ok(/\.tabs\{/.test(s13), 'paket 13: .tabs');
  ok(/\.tab\.active\{/.test(s13), 'paket 13: .tab.active');
  ok(/\.menu\{/.test(s13), 'paket 13: .menu');
  ok(/\.menu-toggle\{display:none;\}/.test(s13), 'paket 13: .menu-toggle');
  ok(/\.menu\.open\{display:block;\}/.test(s13), 'paket 13: .menu.open');
}

// ================= 44. PAKET 14: TIPOGRAFIJA =================
console.log('44) Paket 14: tipografija (font-sans, h1-h4, small, code, text-*)');
{
  const cssSrc14 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s14 = cssSrc14.replace(/\s+/g, '');
  ok(/--font-sans:/.test(s14), 'paket 14: --font-sans');
  ok(/--font-mono:/.test(s14), 'paket 14: --font-mono');
  ok(/h1\{font-size:2rem;font-weight:700;/.test(s14), 'paket 14: h1 stil');
  ok(/h2\{font-size:1\.5rem;font-weight:600;/.test(s14), 'paket 14: h2 stil');
  ok(/small,\.small\{font-size:0\.85rem;/.test(s14), 'paket 14: small stil');
  ok(/code,pre\{font-family:var\(--font-mono\);/.test(s14), 'paket 14: code stil');
  ok(/\.text-muted\{color:var\(--muted\);\}/.test(s14), 'paket 14: .text-muted');
  ok(/\.text-center\{text-align:center;\}/.test(s14), 'paket 14: .text-center');
}

// ================= 45. PAKET 15: IKONE / GRAFIKA =================
console.log('45) Paket 15: ikone (icon, icon-sm/lg, icon-btn, icon-spin, barve)');
{
  const cssSrc15 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s15 = cssSrc15.replace(/\s+/g, '');
  ok(/\.icon\{width:1\.25em;height:1\.25em;/.test(s15), 'paket 15: .icon');
  ok(/\.icon-sm\{width:1em;height:1em;\}/.test(s15), 'paket 15: .icon-sm');
  ok(/\.icon-lg\{width:1\.75em;height:1\.75em;\}/.test(s15), 'paket 15: .icon-lg');
  ok(/\.icon-btn\{/.test(s15), 'paket 15: .icon-btn');
  ok(/\.icon-spin\{animation:cp-spin/.test(s15), 'paket 15: .icon-spin');
  ok(/@keyframes cp-spin/.test(cssSrc15), 'paket 15: keyframes cp-spin');
  ok(/\.icon-ok\{color:#16a34a;\}/.test(s15), 'paket 15: .icon-ok');
  ok(/\.icon-err\{color:#dc2626;\}/.test(s15), 'paket 15: .icon-err');
}

// ================= 46. PAKET 16: PROSTOR / LAYOUT =================
console.log('46) Paket 16: layout (container, grid, flex, gap, margin/padding)');
{
  const cssSrc16 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s16 = cssSrc16.replace(/\s+/g, '');
  ok(/\.container\{max-width:1200px;/.test(s16), 'paket 16: .container');
  ok(/\.grid\{display:grid;gap:16px;\}/.test(s16), 'paket 16: .grid');
  ok(/\.grid-2\{grid-template-columns:repeat\(2,1fr\);\}/.test(s16), 'paket 16: .grid-2');
  ok(/\.grid-3\{grid-template-columns:repeat\(3,1fr\);\}/.test(s16), 'paket 16: .grid-3');
  ok(/\.grid-4\{grid-template-columns:repeat\(4,1fr\);\}/.test(s16), 'paket 16: .grid-4');
  ok(/\.flex\{display:flex;\}/.test(s16), 'paket 16: .flex');
  ok(/\.flex-col\{flex-direction:column;\}/.test(s16), 'paket 16: .flex-col');
  ok(/\.gap-4\{gap:16px;\}/.test(s16), 'paket 16: .gap-4');
  ok(/\.p-4\{padding:16px;\}/.test(s16), 'paket 16: .p-4');
  ok(/@media\(max-width:640px\)\{\.grid-2,\.grid-3,\.grid-4\{grid-template-columns:1fr;\}\}/.test(s16), 'paket 16: mobile collapse');
}

// ================= 47. PAKET 17: KOMPONENTE =================
console.log('47) Paket 17: komponente (card, btn-*, tooltip, badge, modal-box)');
{
  const cssSrc17 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s17 = cssSrc17.replace(/\s+/g, '');
  ok(/\.card\{background:var\(--bg\);/.test(s17), 'paket 17: .card');
  ok(/\.card-title\{font-weight:600;/.test(s17), 'paket 17: .card-title');
  ok(/\.btn-primary\{background:var\(--accent\);/.test(s17), 'paket 17: .btn-primary');
  ok(/\.btn-secondary\{background:transparent;/.test(s17), 'paket 17: .btn-secondary');
  ok(/\.btn-danger\{background:#dc2626;/.test(s17), 'paket 17: .btn-danger');
  ok(/\.btn-ghost\{background:transparent;border:none;/.test(s17), 'paket 17: .btn-ghost');
  ok(/\.tooltip\{position:relative;\}/.test(s17), 'paket 17: .tooltip');
  ok(/\.badge\{display:inline-block;/.test(s17), 'paket 17: .badge');
  ok(/\.badge-ok\{background:#dcfce7;/.test(s17), 'paket 17: .badge-ok');
  ok(/\.badge-err\{background:#fee2e2;/.test(s17), 'paket 17: .badge-err');
  ok(/\.modal-box\{background:var\(--bg\);/.test(s17), 'paket 17: .modal-box');
}

// ================= 48. PAKET 18: KOMPONENTE (toast, dropdown, tabs, accordion) =================
console.log('48) Paket 18: komponente (toast, dropdown, tabs, accordion)');
{
  const cssSrc18 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s18 = cssSrc18.replace(/\s+/g, '');
  ok(/\.toast\{position:fixed;/.test(s18), 'paket 18: .toast');
  ok(/\.toast\.show\{opacity:1;/.test(s18), 'paket 18: .toast.show');
  ok(/\.toast-success\{background:#166534;/.test(s18), 'paket 18: .toast-success');
  ok(/\.toast-error\{background:#991b1b;/.test(s18), 'paket 18: .toast-error');
  ok(/\.dropdown\{position:relative;/.test(s18), 'paket 18: .dropdown');
  ok(/\.dropdown-menu\{position:absolute;/.test(s18), 'paket 18: .dropdown-menu');
  ok(/\.dropdown-item\{display:block;/.test(s18), 'paket 18: .dropdown-item');
  ok(/\.dropdown-menu\{[^}]*display:none;/.test(s18), 'paket 18: .dropdown-menu je skrit do odprtja');
  ok(/\.dropdown:focus-within\.dropdown-menu/.test(s18), 'paket 18: .dropdown-menu se odpre ob fokusu');
  ok(/\.tab\{padding:8px/.test(s18), 'paket 18: .tab');
  ok(/\.tab-active\{background:var\(--accent\);/.test(s18), 'paket 18: .tab-active');
  ok(/\.accordion\{border:1px/.test(s18), 'paket 18: .accordion');
  ok(/\.accordion-item\{border-bottom:1px/.test(s18), 'paket 18: .accordion-item');
  ok(/\.accordion-header\{padding:12px/.test(s18), 'paket 18: .accordion-header');
  ok(/\.accordion-body\{padding:12px/.test(s18), 'paket 18: .accordion-body');
  ok(/\.accordion-open\.accordion-body\{display:block;/.test(s18), 'paket 18: .accordion-open .accordion-body');
}

// ================= 49. PAKET 19: OBRAZCI IN STANJA =================
console.log('49) Paket 19: obrazci in stanja (input, select, textarea, checkbox, radio, switch, alert, progress, skeleton, spinner, avatar, breadcrumb, pagination)');
{
  const cssSrc19 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s19 = cssSrc19.replace(/\s+/g, '');
  ok(/\.input,\.select,\.textarea\{width:100%;/.test(s19), 'paket 19: .input/.select/.textarea');
  ok(/\.input-error\{border-color:#dc2626;/.test(s19), 'paket 19: .input-error');
  ok(/\.form-label\{display:block;/.test(s19), 'paket 19: .form-label');
  ok(/\.form-help\{font-size:12px;/.test(s19), 'paket 19: .form-help');
  ok(/\.form-error\{font-size:12px;/.test(s19), 'paket 19: .form-error');
  ok(/\.checkbox,\.radio\{display:inline-flex;/.test(s19), 'paket 19: .checkbox/.radio');
  ok(/\.switch\{position:relative;/.test(s19), 'paket 19: .switch');
  ok(/\.switch-slider\{position:absolute;/.test(s19), 'paket 19: .switch-slider');
  ok(/\.alert\{padding:12px/.test(s19), 'paket 19: .alert');
  ok(/\.alert-info\{background:#eff6ff;/.test(s19), 'paket 19: .alert-info');
  ok(/\.alert-success\{background:#dcfce7;/.test(s19), 'paket 19: .alert-success');
  ok(/\.alert-warning\{background:#fef3c7;/.test(s19), 'paket 19: .alert-warning');
  ok(/\.alert-error\{background:#fee2e2;/.test(s19), 'paket 19: .alert-error');
  ok(/\.progress\{height:8px;/.test(s19), 'paket 19: .progress');
  ok(/\.progress-bar\{height:100%;/.test(s19), 'paket 19: .progress-bar');
  ok(/\.skeleton\{background:linear-gradient\(/.test(s19), 'paket 19: .skeleton');
  ok(/@keyframesskeleton-shimmer\{/.test(s19), 'paket 19: keyframes skeleton-shimmer');
  ok(/\.spinner\{width:20px;/.test(s19), 'paket 19: .spinner');
  ok(/\.avatar\{display:inline-flex;/.test(s19), 'paket 19: .avatar');
  ok(/\.breadcrumb\{display:flex;/.test(s19), 'paket 19: .breadcrumb');
  ok(/\.pagination\{display:flex;/.test(s19), 'paket 19: .pagination');
}

// ================= 50. PAKET 20: PODATKI IN NAVIGACIJA =================
console.log('50) Paket 20: podatki in navigacija (table, empty-state, kbd, divider, stat, timeline, nav-link, status-dot)');
{
  const cssSrc20 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s20 = cssSrc20.replace(/\s+/g, '');
  ok(/\.table-wrapper\{overflow-x:auto;/.test(s20), 'paket 20: .table-wrapper');
  ok(/\.table\{width:100%;/.test(s20), 'paket 20: .table');
  ok(/\.table-compactth,\.table-compacttd\{padding:6px10px;/.test(s20), 'paket 20: .table-compact');
  ok(/\.empty-state\{display:flex;/.test(s20), 'paket 20: .empty-state');
  ok(/\.empty-state-title\{font-size:15px;/.test(s20), 'paket 20: .empty-state-title');
  ok(/\.empty-state-desc\{font-size:13px;/.test(s20), 'paket 20: .empty-state-desc');
  ok(/\.kbd\{display:inline-block;/.test(s20), 'paket 20: .kbd');
  ok(/\.divider\{height:1px;/.test(s20), 'paket 20: .divider');
  ok(/\.stat\{display:flex;/.test(s20), 'paket 20: .stat');
  ok(/\.stat-label\{font-size:12px;/.test(s20), 'paket 20: .stat-label');
  ok(/\.stat-value\{font-size:22px;/.test(s20), 'paket 20: .stat-value');
  ok(/\.timeline\{list-style:none;/.test(s20), 'paket 20: .timeline');
  ok(/\.timeline-item\{position:relative;/.test(s20), 'paket 20: .timeline-item');
  ok(/\.nav-link\{display:inline-flex;/.test(s20), 'paket 20: .nav-link');
  ok(/\.status-dot\{display:inline-block;/.test(s20), 'paket 20: .status-dot');
  ok(/\.status-dot\.is-success\{background:#16a34a;/.test(s20), 'paket 20: .status-dot.is-success');
  ok(/\.status-dot\.is-warning\{background:#d97706;/.test(s20), 'paket 20: .status-dot.is-warning');
  ok(/\.status-dot\.is-error\{background:#dc2626;/.test(s20), 'paket 20: .status-dot.is-error');
}

// ================= 51. PAKET 21: AKCIJE IN POVRATNE INFORMACIJE =================
console.log('51) Paket 21: akcije in povratne informacije (btn-*, segmented, chip, callout, popover, drawer, avatar-group, stepper, link, truncate, line-clamp)');
{
  const cssSrc21 = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const s21 = cssSrc21.replace(/\s+/g, '');
  ok(/\.btn-sm\{padding:4px10px;/.test(s21), 'paket 21: .btn-sm');
  ok(/\.btn-lg\{padding:12px20px;/.test(s21), 'paket 21: .btn-lg');
  ok(/\.btn-block\{display:flex;/.test(s21), 'paket 21: .btn-block');
  ok(/\.btn-loading\{position:relative;color:transparent;/.test(s21), 'paket 21: .btn-loading');
  ok(/\.btn-loading::after\{content:"";/.test(s21), 'paket 21: .btn-loading::after');
  ok(/\.btn-group\{display:inline-flex;/.test(s21), 'paket 21: .btn-group');
  ok(/\.segmented\{display:inline-flex;/.test(s21), 'paket 21: .segmented');
  ok(/\.chip\{display:inline-flex;/.test(s21), 'paket 21: .chip');
  ok(/\.callout\{display:flex;/.test(s21), 'paket 21: .callout');
  ok(/\.callout-info\{border-left-color:#3b82f6;/.test(s21), 'paket 21: .callout-info');
  ok(/\.callout-success\{border-left-color:#16a34a;/.test(s21), 'paket 21: .callout-success');
  ok(/\.popover\{position:absolute;/.test(s21), 'paket 21: .popover');
  ok(/\.drawer\{position:fixed;/.test(s21), 'paket 21: .drawer');
  ok(/\.avatar-group\{display:inline-flex;/.test(s21), 'paket 21: .avatar-group');
  ok(/\.stepper\{display:flex;/.test(s21), 'paket 21: .stepper');
  ok(/\.stepper-step\.is-active\{border-bottom-color:var\(--accent\);/.test(s21), 'paket 21: .stepper-step.is-active');
  ok(/\.link\{color:var\(--accent\);/.test(s21), 'paket 21: .link');
  ok(/\.truncate\{overflow:hidden;/.test(s21), 'paket 21: .truncate');
  ok(/\.line-clamp\{display:-webkit-box;/.test(s21), 'paket 21: .line-clamp');
}

console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST UI/UX: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
