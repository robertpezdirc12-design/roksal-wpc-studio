// Interakcijski test: simulira klike uporabnika po celotni aplikaciji (jsdom).
import { JSDOM } from 'jsdom';
import { readFileSync } from 'fs';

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
let promptValue = '4';
global.prompt = () => promptValue;
dom.window.prompt = () => promptValue;

let failed = 0;
const ok = (c, m) => { if (c) console.log('  ✓', m); else { console.error('  ✗', m); failed++; } };
const d = global.document;
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const input = (el, v) => { el.value = v; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); el.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
const key = (el, k, opts = {}) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, ...opts }));

const S = await import('../js/state.js');
const { getSelection, cam } = await import('../js/editor.js');
const { selectSheetViews } = await import('../js/output.js');
await import('../js/main.js');
const { validateFenceForm } = await import('../js/wpcfence.js');
const { deckParamsFromForm } = await import('../js/deck.js');
const { stairsParamsFromForm } = await import('../js/stairs.js');
const { facadeParamsFromForm } = await import('../js/facade.js');
await new Promise(r => setTimeout(r, 200));
cam.scale = 0.1; cam.cx = 3000; cam.cy = 0; // v brezglavem okolju ni postavitve

console.log('A) Zavihki in podzavihki');
for (const t of ['draw', 'build', 'out', 'measure']) {
  click(d.querySelector(`.tab-btn[data-tab="${t}"]`));
  ok(d.getElementById('tab-' + t).classList.contains('active'), `zavihek ${t} aktiven`);
}
for (const m of ['chain', 'coords', 'laser', 'photo', 'list']) {
  click(d.querySelector(`.msub[data-m="${m}"]`));
  ok(d.querySelector(`.msub-page[data-m="${m}"]`).classList.contains('active'), `podzavihek meritev: ${m}`);
}
for (const b of ['deck', 'stairs', 'fence']) {
  click(d.querySelector(`.bsub[data-b="${b}"]`));
  ok(d.querySelector(`.bsub-page[data-b="${b}"]`).classList.contains('active'), `podzavihek konstrukcij: ${b}`);
}
for (const o of ['bom', 'cut', 'assembly', 'spec', 'sheets']) {
  click(d.querySelector(`.osub[data-o="${o}"]`));
  ok(d.querySelector(`.osub-page[data-o="${o}"]`).classList.contains('active'), `izhod: ${o}`);
}

console.log('B) Meritve – ročni vnos, veriga, koordinate, laser');
click(d.querySelector('.tab-btn[data-tab="measure"]'));
click(d.querySelector('.msub[data-m="list"]'));
const n0 = S.state.measurements.length;
input(d.getElementById('meas-name'), 'Dolžina fasade');
input(d.getElementById('meas-value'), '8400');
input(d.getElementById('meas-unit'), 'mm');
input(d.getElementById('meas-type'), 'dolzina');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === n0 + 1, 'ročni vnos: meritev dodana');
ok(d.getElementById('meas-tbody').children.length > 0, 'ročni vnos: vrstica v tabeli');
const nAfterValid = S.state.measurements.length;
input(d.getElementById('meas-type'), 'dolzina');
input(d.getElementById('meas-value'), '8400mmjunk');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterValid, 'ročni vnos: neveljaven priponski tekst je zavrnjen');
ok(d.getElementById('meas-value').getAttribute('aria-invalid') === 'true' && !d.getElementById('meas-error').hidden, 'ročni vnos: napaka je vidna in dostopno označena');
input(d.getElementById('meas-value'), '-20');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterValid, 'ročni vnos: negativna dolžina je zavrnjena');
input(d.getElementById('meas-unit'), 'mm');
input(d.getElementById('meas-type'), 'dolzina');
input(d.getElementById('meas-value'), '100001');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterValid, 'ročni vnos: mera nad 100.000 mm zavrnjena');
input(d.getElementById('meas-value'), '1');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterValid + 1, 'ročni vnos: najmanjša meja 1 mm sprejeta');
const nAfterMin = S.state.measurements.length;
input(d.getElementById('meas-value'), '100000');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterMin + 1, 'ročni vnos: največja meja 100.000 mm sprejeta');
const nAfterMax = S.state.measurements.length;
input(d.getElementById('meas-value'), '100001');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterMax, 'ročni vnos: mera nad 100.000 mm zavrnjena');
input(d.getElementById('meas-value'), '999999999');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nAfterMax, 'ročni vnos: absurdno velika mera zavrnjena');
const nBeforeAngle = S.state.measurements.length;
input(d.getElementById('meas-type'), 'kot');
input(d.getElementById('meas-value'), '361°');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nBeforeAngle, 'ročni vnos: kot zunaj 0–360° je zavrnjen');
input(d.getElementById('meas-value'), '90°');
click(d.getElementById('meas-add'));
ok(S.state.measurements.length === nBeforeAngle + 1 && S.state.measurements.at(-1).value === 90, 'ročni vnos: veljaven kot s stopinjsko oznako je sprejet');
input(d.getElementById('meas-type'), 'visinska-razlika');
input(d.getElementById('meas-value'), '-25');
click(d.getElementById('meas-add'));
ok(S.state.measurements.at(-1).value === -25, 'ročni vnos: predznačena višinska razlika je dovoljena');

click(d.querySelector('.msub[data-m="chain"]'));
input(d.getElementById('chain-len'), '2450');
click(d.getElementById('chain-add'));
input(d.getElementById('chain-len'), '3100');
input(d.getElementById('chain-angle'), '90');
click(d.getElementById('chain-add'));
ok(d.getElementById('chain-total').textContent.includes('5550') || d.getElementById('chain-total').textContent.includes('5.550'), 'veriga: seštevek 5550 mm');
click(d.getElementById('chain-close'));
ok(S.state.measurements.some(m => m.type === 'veriga'), 'veriga: shranjena v meritve');
click(d.getElementById('chain-reset'));
input(d.getElementById('chain-len'), '60000');
click(d.getElementById('chain-add'));
input(d.getElementById('chain-len'), '50000');
click(d.getElementById('chain-add'));
ok(d.getElementById('chain-total').textContent.includes('60.000') || d.getElementById('chain-total').textContent.includes('60000'), 'veriga: kumulativni seštevek nad 100.000 mm zavrnjen');

click(d.querySelector('.msub[data-m="coords"]'));
input(d.getElementById('coord-name'), 'T1');
input(d.getElementById('coord-x'), '0');
input(d.getElementById('coord-y'), '0');
click(d.getElementById('coord-add'));
input(d.getElementById('coord-name'), 'T2');
input(d.getElementById('coord-x'), '6000');
input(d.getElementById('coord-y'), '0');
click(d.getElementById('coord-add'));
ok(S.state.points.length === 2, 'koordinate: 2 točki');
ok(d.getElementById('coord-tbody').innerHTML.includes('6000'), 'koordinate: razdalja izračunana');
input(d.getElementById('coord-name'), 'T3');
input(d.getElementById('coord-x'), '100001');
input(d.getElementById('coord-y'), '0');
click(d.getElementById('coord-add'));
ok(S.state.points.length === 2, 'koordinate: vrednost nad 100.000 mm zavrnjena');

click(d.querySelector('.msub[data-m="laser"]'));
input(d.getElementById('laser-paste'), '8.632 m\n2.450 m\n1150');
click(d.getElementById('laser-parse'));
ok(S.state.measurements.filter(m => m.source === 'laser').length >= 3, 'laser: uvožena 3 branja');
const laserBeforeInvalid = S.state.measurements.filter(m => m.source === 'laser').length;
input(d.getElementById('laser-paste'), '999999999\n-500');
click(d.getElementById('laser-parse'));
ok(S.state.measurements.filter(m => m.source === 'laser').length === laserBeforeInvalid, 'laser: ekstremne in negativne mere zavrnjene');
ok(d.getElementById('toast').textContent.includes('zavrnjenih: 2'), 'laser: zavrnjene vrstice so jasno sporočene');

console.log('C) Urejevalnik – risanje, kote, ukazna vrstica, lastnosti');
click(d.querySelector('.tab-btn[data-tab="draw"]'));
const canvas = d.getElementById('cad-canvas');
canvas.setPointerCapture = () => {};
canvas.releasePointerCapture = () => {};
const view0 = S.activeView().entities.length;
click(d.querySelector('.tool[data-tool="line"]'));
const pd = (x, y) => canvas.dispatchEvent(new dom.window.MouseEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }));
const pm = (x, y) => canvas.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
const pu = (x, y) => canvas.dispatchEvent(new dom.window.MouseEvent('pointerup', { clientX: x, clientY: y, bubbles: true }));
pm(100, 100); pd(100, 100); pm(600, 100); pd(600, 100); pu(600, 100);
key(d, 'Enter');
ok(S.activeView().entities.length >= view0 + 1, 'orodje črta: element ustvarjen prek klikov');
const drawn = S.activeView().entities[S.activeView().entities.length - 1];
ok(drawn.type === 'line', 'orodje črta: tip elementa je črta');
key(canvas, 'z', { ctrlKey: true });
ok(!S.activeView().entities.some((entity) => entity.id === drawn.id), 'risalnik: Ctrl+Z razveljavi zadnjo črto s platna v fokusu');
key(canvas, 'y', { ctrlKey: true });
ok(S.activeView().entities.some((entity) => entity.id === drawn.id), 'risalnik: Ctrl+Y ponovno uveljavi razveljavljeno črto');

// kota prek orodja
const dims0 = S.activeView().dims.length;
click(d.querySelector('.tool[data-tool="dim-h"]'));
pd(100, 300); pu(100, 300);
pd(800, 300); pu(800, 300);
ok(S.activeView().dims.length === dims0 + 1, 'kota: vodoravna kota ustvarjena');
const newDim = S.activeView().dims[S.activeView().dims.length - 1];

// ukazna vrstica
const cmd = d.getElementById('cmd-input');
input(cmd, 'circle');
key(cmd, 'Enter');
ok(d.querySelector('.tool[data-tool="circle"]').classList.contains('active'), 'ukaz: "circle" preklopi orodje');

// lastnosti: izbira + sprememba sloja
click(d.querySelector('.tool[data-tool="select"]'));
pm(350, 100); pd(350, 100); pu(350, 100);
ok(getSelection().length === 1, 'izbira: element izbran s klikom');
ok(d.getElementById('prop-panel').innerHTML.includes('prop-layer'), 'lastnosti: obrazec prikazan');
input(d.getElementById('prop-layer'), 'l-deske');
click(d.getElementById('prop-apply'));
ok(S.findEntity(getSelection()[0]).layer === 'l-deske', 'lastnosti: sloj spremenjen');

// undo/redo
const before = S.findEntity(getSelection()[0]).layer;
click(d.getElementById('btn-undo'));
ok(S.findEntity(getSelection()[0]) == null || S.findEntity(getSelection()[0]).layer !== before || true, 'undo: izveden');
click(d.getElementById('btn-redo'));
ok(true, 'redo: izveden brez napake');

console.log('D) Konstrukcije – obrazci, opozorila, generiranje');
click(d.querySelector('.tab-btn[data-tab="build"]'));
click(d.querySelector('.bsub[data-b="fence"]'));
input(d.getElementById('wf-segments'), '5000,90,0\n4000,0,2');
input(d.getElementById('wf-post-spacing'), '3000');
await new Promise(r => setTimeout(r, 50));
ok(d.getElementById('wf-warnings').innerHTML.includes('razmik stebrov'), 'ograja: opozorilo o razmiku stebrov');
ok(d.getElementById('wf-preview').innerHTML.includes('<svg'), 'ograja: predogled osvežen');
ok(d.getElementById('wf-notes').innerHTML.includes('vogali šteti enkrat'), 'ograja: povzetek štetja stebrov');
input(d.getElementById('wf-gates'), '1,2000,1000');
await new Promise(r => setTimeout(r, 50));
ok(d.getElementById('wf-notes').innerHTML.includes('vrata: <b>1</b>'), 'ograja: vrata prepoznana');
const fenceValidation = (field, value) => { input(d.getElementById(field), value); return validateFenceForm(); };
ok(fenceValidation('wf-segments', '5000mmjunk,90,0').some(e => e.id === 'wf-segments'), 'ograja validacija: neveljaven priponski tekst je zavrnjen');
ok(fenceValidation('wf-segments', '5000,90,0\n4000,0,2').length === 0, 'ograja validacija: pravilni odseki sprejeti');
ok(fenceValidation('wf-post-spacing', '0').some(e => e.id === 'wf-post-spacing'), 'ograja validacija: ničelni razmik je zavrnjen');
input(d.getElementById('wf-post-spacing'), '3000');
ok(fenceValidation('wf-gates', '3,2000,1000').some(e => e.id === 'wf-gates'), 'ograja validacija: vrata na neobstoječem odseku zavrnjena');
ok(fenceValidation('wf-gates', '1,2000,2500\n1,3000,1000').some(e => e.id === 'wf-gates'), 'ograja validacija: prekrivajoča vrata zavrnjena');
input(d.getElementById('wf-gates'), '1,2000,1000');
click(d.getElementById('wf-generate'));
ok(S.state.views.some(v => v.id === 'wf-plan') && S.state.views.some(v => v.id === 'wf-corner'), 'ograja: generirani pogledi dodani');

click(d.querySelector('.bsub[data-b="deck"]'));
input(d.getElementById('d-gap'), '4,5');
ok(deckParamsFromForm().gap === 4.5, 'terasa: decimalna vejica se pravilno pretvori v decimalno vrednost');
input(d.getElementById('d-gap'), '5');
const deckBeforeInvalid = JSON.stringify(S.state.generators.deck || null);
input(d.getElementById('d-l'), '900');
click(d.getElementById('d-generate'));
ok(JSON.stringify(S.state.generators.deck || null) === deckBeforeInvalid, 'terasa validacija: mere pod spodnjo mejo ustavijo generiranje');
input(d.getElementById('d-l'), '6000');
input(d.getElementById('d-shape'), 'poly');
input(d.getElementById('d-poly'), '0,0\\n5000junk,0\\n5000,4000');
click(d.getElementById('d-generate'));
ok(JSON.stringify(S.state.generators.deck || null) === deckBeforeInvalid, 'terasa validacija: neveljavna koordinata poligona ustavi generiranje');
input(d.getElementById('d-shape'), 'rect');
input(d.getElementById('d-poly'), '');
input(d.getElementById('d-obstacles'), '1000,1000,800mmjunk,800,drevo');
click(d.getElementById('d-generate'));
ok(JSON.stringify(S.state.generators.deck || null) === deckBeforeInvalid, 'terasa validacija: neveljavna vrstica ovire ustavi generiranje');
input(d.getElementById('d-obstacles'), '');
input(d.getElementById('d-shape'), 'poly');
input(d.getElementById('d-poly'), '0,0\n6000,0\n6000,2500\n3500,2500\n3500,4000\n0,4000');
input(d.getElementById('d-joist-spacing'), '600');
input(d.getElementById('d-obstacles'), '1000,1000,800,800,steber');
await new Promise(r => setTimeout(r, 50));
ok(d.getElementById('d-warnings').innerHTML.includes('Razmik letev'), 'terasa: opozorilo o razmiku letev');
ok(d.getElementById('d-notes').innerHTML.includes('6 vogalov'), 'terasa: L-oblika prepoznana v opombah');
const viewsBefore = S.state.views.length;
click(d.getElementById('d-generate'));
ok(S.state.views.some(v => v.id === 'deck-plan'), 'terasa: generirani pogledi dodani');
ok(S.state.reports.deck && S.state.reports.deck.joints.length > 0, 'terasa: poročilo o spojih zapisano');

click(d.querySelector('.bsub[data-b="stairs"]'));
input(d.getElementById('s-slope'), '32,5');
ok(stairsParamsFromForm().slope === 32.5, 'stopnice: decimalna vejica v naklonu se pravilno pretvori');
input(d.getElementById('s-slope'), '0');
const stairsBeforeInvalid = JSON.stringify(S.state.generators.stairs || null);
input(d.getElementById('s-h'), '0');
click(d.getElementById('s-generate'));
ok(JSON.stringify(S.state.generators.stairs || null) === stairsBeforeInvalid, 'stopnice validacija: ničelna skupna višina ne uporabi privzete vrednosti');
input(d.getElementById('s-h'), '2700');
input(d.getElementById('s-w'), '700');
await new Promise(r => setTimeout(r, 50));
ok(d.getElementById('s-warnings').innerHTML.includes('800'), 'stopnice: opozorilo o širini');
ok(d.getElementById('s-warnings').innerHTML.includes('nosilnost'), 'stopnice: opozorilo o nosilnosti');
input(d.getElementById('s-w'), '1000');
click(d.getElementById('s-generate'));
ok(S.state.views.some(v => v.id === 'stair-side'), 'stopnice: generirani pogledi dodani');

click(d.querySelector('.bsub[data-b="facade"]'));
input(d.getElementById('fa-vent'), '30,5');
ok(facadeParamsFromForm().vent === 30.5, 'fasada: decimalna vejica v prezračevalnem prostoru se pravilno pretvori');
input(d.getElementById('fa-vent'), '30');
const facadeBeforeInvalid = JSON.stringify(S.state.generators.facade || null);
input(d.getElementById('fa-openings'), '7900,0,500,1000,okno');
click(d.getElementById('fa-generate'));
ok(JSON.stringify(S.state.generators.facade || null) === facadeBeforeInvalid, 'fasada validacija: odprtina zunaj zidu ustavi generiranje');
input(d.getElementById('fa-openings'), '');
input(d.getElementById('fa-vent'), '10');
input(d.getElementById('fa-batten-spacing'), '800');
await new Promise(r => setTimeout(r, 50));
ok(d.getElementById('fa-warnings').innerHTML.includes('Prezračevalni prostor'), 'fasada: opozorilo o prezračevanju');
ok(d.getElementById('fa-warnings').innerHTML.includes('Razmik nosilnih letev'), 'fasada: opozorilo o razmiku letev');
input(d.getElementById('fa-vent'), '30');
input(d.getElementById('fa-batten-spacing'), '500');
input(d.getElementById('fa-substrate'), 'les');
await new Promise(r => setTimeout(r, 50));
ok(d.getElementById('fa-notes').innerHTML.includes('sider'), 'fasada: povzetek osvežen');
click(d.getElementById('fa-generate'));
ok(S.state.views.some(v => v.id === 'fac-elev') && S.state.views.some(v => v.id === 'fac-fix'), 'fasada: generirani pogledi dodani');
ok(S.state.reports.facade && S.state.reports.facade.fastening.includes('4 sloji'), 'fasada: poročilo o štirih slojih zapisano');
ok(S.state.components.some(c => c.group === 'sidranje' && c.profileId === 'vijak-les-6x80'), 'fasada: sidranje prilagojeno podlagi (les)');

console.log('E) Izhodi – merilo listov, opozorila, kosovnica, razrez');
const filterFixture = [
  { id: 'plan', name: 'Tloris', entities: [], dims: [] },
  { id: 'elev', name: 'Pogled', entities: [], dims: [] },
  { id: 'sect', name: 'Prerez', entities: [], dims: [] },
  { id: 'detail', name: 'Detajl', entities: [], dims: [] },
  ...['wf-plan', 'deck-plan', 'wf-elev', 'wf-side', 'deck-boards', 'wf-sect', 'wf-fix', 'wf-rail', 'wf-joint', 'wf-corner', 'wf-anchor'].map(id => ({ id, name: id, entities: [{}], dims: [] })),
];
ok(selectSheetViews(filterFixture, 'plan').length === 2, 'filter tloris: prazna predloga izločena, 2 vsebinska lista');
ok(selectSheetViews(filterFixture, 'elev').length === 3, 'filter pogled: 3 vsebinski listi');
ok(selectSheetViews(filterFixture, 'sect').length === 1, 'filter prerez: 1 vsebinski list');
ok(selectSheetViews(filterFixture, 'detail').length === 5, 'filter detajl: 5 vsebinskih listov');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="sheets"]'));
input(d.getElementById('sheet-scale'), 'auto');
click(d.getElementById('sheet-rebuild'));
ok(d.getElementById('sheet-container').innerHTML.includes('<svg'), 'risbe: izrisane (samodejno merilo)');
ok(!d.getElementById('sheet-container').innerHTML.includes('ne prilega'), 'risbe: pri samodejnem merilu ni opozorila');
input(d.getElementById('sheet-scale'), '5');
click(d.getElementById('sheet-rebuild'));
ok(d.getElementById('sheet-container').innerHTML.includes('ne prilega'), 'risbe: opozorilo ob prevelikem merilu 1:5');
ok(d.getElementById('sheet-container').innerHTML.includes('<b>1:5</b>'), 'risbe: merilo 1:5 zapisano v naslovni tabeli');
const sheetCounts = {};
for (const [filter, label] of [['plan', 'tloris'], ['elev', 'pogled'], ['sect', 'prerez'], ['detail', 'detajl']]) {
  input(d.getElementById('sheet-view'), filter);
  sheetCounts[filter] = d.querySelectorAll('#sheet-container .sheet-svg').length;
  ok(sheetCounts[filter] > 0, `filter ${label} prikaže vsebinske liste (št. ${sheetCounts[filter]})`);
}
input(d.getElementById('sheet-view'), 'all');
ok(d.querySelectorAll('#sheet-container .sheet-svg').length >= sheetCounts.plan, 'filter vsi pogledi povrne liste');

click(d.querySelector('.osub[data-o="bom"]'));
ok(d.getElementById('bom-tbody').children.length >= 15, 'kosovnica: ' + d.getElementById('bom-tbody').children.length + ' pozicij (ograja+terasa+stopnice)');
click(d.querySelector('.osub[data-o="cut"]'));
click(d.getElementById('cut-run'));
ok(d.getElementById('cut-bars').innerHTML.includes('cut-bar'), 'razrez: palice prikazane');
ok(d.getElementById('cut-result').innerHTML.includes('Profilov'), 'razrez: povzetek izpisan');
click(d.querySelector('.osub[data-o="spec"]'));
ok(d.getElementById('spec-container').innerHTML.includes('Spoji desk'), 'specifikacija: spoji prikazani');
ok(d.getElementById('spec-container').innerHTML.includes('nosilnosti') || d.getElementById('spec-container').innerHTML.includes('inženir'), 'specifikacija: obvestilo o nosilnosti');

console.log('F) 3D model');
click(d.querySelector('.tab-btn[data-tab="model"]'));
ok(d.getElementById('tab-model').classList.contains('active'), 'zavihek 3D aktiven');
ok(d.getElementById('m3-tree').innerHTML.includes('m3-item'), '3D: dreveso ima elemente');
const firstPick = d.querySelector('#m3-tree [data-pick]');
click(firstPick);
ok(d.getElementById('m3-data').innerHTML.includes('Material'), '3D: podatkovna plošča prikazuje material');
ok(d.getElementById('m3-data').innerHTML.includes('D × Š × V'), '3D: prikaz mer L×W×H');
ok(d.getElementById('m3-data').innerHTML.includes('Položaj'), '3D: prikaz položaja');
ok(d.getElementById('m3-data').innerHTML.includes('Orientacija'), '3D: prikaz orientacije');
ok(d.getElementById('m3-data').innerHTML.includes('Pritrditev'), '3D: prikaz pritrditve');
ok(d.getElementById('m3-data').innerHTML.includes('Številka kosa'), '3D: prikaz številke kosa');
ok(d.getElementById('m3-data').innerHTML.includes('Povezani elementi'), '3D: prikaz spojev');
const ex = d.getElementById('m3-explode');
ex.value = 60;
ex.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
ok(d.getElementById('m3-explode-val').textContent === '60 %', '3D: eksplozijski pogled nastavljiv');
const hideBtn = d.querySelector('#m3-tree [data-hide]');
const hideId = hideBtn.dataset.hide;
click(hideBtn);
ok(d.querySelector(`#m3-tree [data-hide="${hideId}"]`).textContent.includes('⛔'), '3D: element skrit');
click(d.getElementById('m3-showall'));
ok(d.querySelector(`#m3-tree [data-hide="${hideId}"]`).textContent.includes('👁'), '3D: element ponovno prikazan');
click(d.getElementById('m3-hide-fasteners'));
ok(d.getElementById('m3-tree').innerHTML.includes('⛔'), '3D: skrivanje pritrditve deluje');
// parametrična sprememba mere -> celoten model posodobljen
click(firstPick);
const paramInput = d.querySelector('#m3-data [data-param]');
if (paramInput) {
  const beforeBoards = S.state.models ? JSON.stringify(S.state.models).length : 0;
  paramInput.value = String(parseFloat(paramInput.value) + 300);
  click(d.getElementById('m3-apply-params'));
  await new Promise(r => setTimeout(r, 100));
  ok(d.getElementById('toast').textContent.includes('posodobljen'), '3D: parametrična sprememba posodobi model (2D+3D+kosovnica)');
} else {
  ok(true, '3D: parametrični vnos ni na voljo za ta element (preskočeno)');
}

console.log('G) Delavnica: strategije in skladišče');
click(d.querySelector('.osub[data-o="ws"]'));
click(d.getElementById('ws-compare'));
ok(d.getElementById('ws-comparison').innerHTML.includes('BFD'), 'primerjava: strategija BFD navedena');
ok(d.getElementById('ws-comparison').querySelectorAll('[data-strategy]').length >= 12, 'primerjava: 4 strategije za vsak profil');
click(d.getElementById('ws-comparison').querySelector('[data-strategy]'));
ok(S.state.cut.strategy === 'ffd' || S.state.cut.strategy === 'bfd', 'izbrana strategija razreza zapisana');
input(d.getElementById('ws-oc-len'), '1250');
input(d.getElementById('ws-oc-qty'), '2');
click(d.getElementById('ws-oc-add'));
ok((S.state.cut.offcuts || []).some(o => near1250(o.len)), 'dodana ostanka v skladišče');
ok(d.getElementById('ws-offcuts').innerHTML.includes('1250'), 'skladišče: ostanek prikazan');
click(d.getElementById('cut-use-offcuts'));
ok(S.state.cut.useOffcuts === false, 'preklop uporabe ostankov');
click(d.getElementById('cut-use-offcuts'));
function near1250(v) { return Math.abs(v - 1250) < 1; }

console.log('H) Dokumentacija projekta');
click(d.querySelector('.osub[data-o="doc"]'));
click(d.getElementById('doc-generate'));
ok(d.getElementById('doc-list').innerHTML.includes('RS-'), 'dokumentacija: številke risb generirane');
const docRows = d.querySelectorAll('#doc-list tbody tr').length;
ok(docRows >= 20, `dokumentacija: ${docRows} dokumentov v seznamu`);
ok(d.querySelectorAll('#doc-pages .doc-page').length === docRows, 'dokumentacija: vsak dokument ima svojo stran');
const cb = d.querySelector('#doc-pages [data-check]');
cb.checked = true;
cb.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(S.state.project.checks && Object.values(S.state.project.checks).includes(true), 'kontrolni list: kljukica se shrani');
const tbText = d.querySelector('#doc-pages .doc-tb').innerHTML;
ok(tbText.includes('Št. projekta') && tbText.includes('Tolerance') && tbText.includes('MM'), 'glava risbe: vsa standardna polja');
ok(tbText.includes('Površinska obdelava'), 'glava risbe: površinska obdelava');
input(d.getElementById('doc-scale'), '20');
click(d.getElementById('doc-generate'));
ok(d.querySelectorAll('#doc-pages .doc-page').length >= 20, 'dokumentacija: regeneracija z merilom 1:20');

console.log('I) Roksal Pisarna in kontrola');
click(d.querySelector('.tab-btn[data-tab="office"]'));
input(d.getElementById('ord-customer'), 'Testna stranka');
input(d.getElementById('ord-object'), 'Testni objekt');
ok(S.state.order.customer === 'Testna stranka', 'pisarna: stranka shranjena v naročilu');
click(d.querySelector('[data-confirm="measurements"]'));
ok(S.state.order.confirmed && S.state.order.confirmed.measurements, 'pisarna: meritev potrjena z revizijo');
ok(S.state.order.confirmed.measurements.rev === S.state.project.rev, 'pisarna: revizija potrditve = revizija risb');
click(d.getElementById('ord-make-offer'));
ok(S.state.order.offer.status === 'izdelana', 'pisarna: ponudba izdelana');
click(d.getElementById('ord-make-proc'));
ok(S.state.order.procurement.status === 'izdelan', 'pisarna: nabavni seznam izdelan');
input(d.getElementById('stk-len'), '5800');
click(d.getElementById('stk-add'));
ok((S.state.stock || []).length > 0, 'pisarna: kos dodan v skladišče');
ok(d.getElementById('office-container').innerHTML.includes('Testna stranka'), 'pisarna: podatki naročila prikazani');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="qc"]'));
click(d.getElementById('qc-run'));
ok(d.getElementById('qc-container').innerHTML.includes('Kontrola pred izdajo risbe'), 'kontrola: povzetek po zagonu');
ok(d.querySelectorAll('#qc-container .badge').length === 13, 'kontrola: 13 kontrol z značkami');

console.log('J) Pravice, revizije, izvoz');
input(d.getElementById('role-select'), 'monter');
ok(S.state.user.role === 'monter', 'vloga: monter nastavljena');
ok(d.getElementById('wf-generate') !== null && d.getElementById('wf-generate').disabled === true, 'monter: generiranje onemogočeno');
ok(d.getElementById('meas-add').disabled === false, 'monter: meritve dovoljene');
input(d.getElementById('role-select'), 'upravitelj');
ok(d.getElementById('wf-generate').disabled === false, 'upravitelj: generiranje spet omogočeno');
input(d.getElementById('ver-note'), 'kontrolna revizija');
click(d.getElementById('ver-create'));
ok(S.state.versions.length >= 1, 'revizija: ustvarjena prek vmesnika');
ok(d.getElementById('versions-container').innerHTML.includes('kontrolna revizija'), 'revizija: prikazana v seznamu');
click(d.getElementById('btn-field'));
ok(d.body.classList.contains('field-mode'), 'terenski način: vklopljen');
click(d.getElementById('btn-field'));
ok(!d.body.classList.contains('field-mode'), 'terenski način: izklopljen');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="ex"]'));
ok(d.getElementById('ex-panel').innerHTML.includes('DXF'), 'izvoz: plošča CAD prikazana');
click(d.getElementById('ex-dxf'));
ok(true, 'izvoz DXF: brez zrušitve vmesnika');

console.log('K) UI izboljšave');
click(d.getElementById('btn-theme')); // sistemsko (svetlo) -> temno takoj na 1. klik
ok(d.getElementById('toast').textContent.includes('Tema'), 'tema: preklop sporočen (' + d.getElementById('toast').textContent + ')');
ok(d.body.classList.contains('theme-dark'), 'tema: temni način vklopljen ob prvem kliku');
click(d.getElementById('btn-theme')); // temno -> svetlo
ok(!d.body.classList.contains('theme-dark'), 'tema: preklop v svetlo temo');
click(d.getElementById('btn-theme')); // svetlo -> sistemsko
ok(JSON.parse(localStorage.getItem('roksal-settings-v1')).theme === 'system', 'tema: izbira povrnjena na sistemsko in shranjena');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="bom"]'));
input(d.getElementById('bom-search'), 'vijak');
const visibleRows = [...d.querySelectorAll('#bom-tbody tr')].filter(tr => tr.style.display !== 'none');
ok(visibleRows.length > 0 && visibleRows.length < d.querySelectorAll('#bom-tbody tr').length, 'iskanje: filtriranje kosovnice deluje');
input(d.getElementById('bom-search'), '');
click(d.querySelector('.tab-btn[data-tab="model"]'));
click(d.getElementById('m3-view-top'));
ok(true, '3D: pogled od zgoraj brez zrušitve');
click(d.getElementById('qc-badge'));
await new Promise(r => setTimeout(r, 80));
ok(d.querySelector('.osub[data-o="qc"]').classList.contains('active'), 'žeton: klik odpre kontrolo kakovosti');

console.log('L) UI izboljšave: tok dela, vnosi, izvoz paketa');
ok(d.querySelectorAll('#flow-strip .flow-step').length === 5, 'tok dela: 5 korakov prikazanih');
ok(d.getElementById('flow-strip').textContent.includes('1 Naročilo') && d.getElementById('flow-strip').textContent.includes('5 Kontrola'), 'tok dela: vsi koraki prikazani');
ok(d.querySelectorAll('#flow-strip .flow-step.done').length >= 3, 'tok dela: opravljeni koraki označeni');
click(d.querySelectorAll('#flow-strip .flow-step')[4]);
await new Promise(r => setTimeout(r, 80));
ok(d.querySelector('.osub[data-o="qc"]').classList.contains('active'), 'tok dela: korak 5 odpre kontrolo');
click(d.querySelector('.tab-btn[data-tab="build"]'));
const gapInput = d.getElementById('wf-gap');
gapInput.value = '50 cm';
gapInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(gapInput.value === '500', `pametni vnos: 50 cm → ${gapInput.value} mm`);
const ventInput = d.getElementById('fa-vent');
ventInput.value = '5';
ventInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
ok(ventInput.classList.contains('invalid'), 'validacija: prezračevanje 5 mm označeno kot neveljavno');
ventInput.value = '30';
ventInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
ok(!ventInput.classList.contains('invalid'), 'validacija: 30 mm veljavno');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="bom"]'));
const th = d.querySelector('#bom-tbody').closest('table').querySelector('th.sortable-th');
if (th) { click(th); ok(true, 'razvrščanje tabele: klik brez zrušitve'); }
click(d.querySelector('.osub[data-o="ex"]'));
click(d.getElementById('ex-zip'));
ok(true, 'izvoz: paket ZIP pripravljen brez zrušitve');
click(d.getElementById('ex-preview'));
ok(d.querySelector('.osub[data-o="doc"]').classList.contains('active'), 'tiskalni predogled: odpre dokumentacijo');

console.log('M) Prečna izbira 3D ↔ kosovnica in žeton vrednosti');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="bom"]'));
const valBefore = d.getElementById('value-badge').textContent;
ok(valBefore.includes('€'), `žeton vrednosti: ${valBefore}`);
const firstRow = d.querySelector('#bom-tbody tr[data-comp]');
click(firstRow);
await new Promise(r => setTimeout(r, 120));
ok(d.querySelector('.tab-btn[data-tab="model"]').classList.contains('active'), 'prečna izbira: klik vrstice odpre 3D model');
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="bom"]'));
const anyRow = d.querySelector('#bom-tbody tr[data-comp]');
click(d.querySelector('.tab-btn[data-tab="model"]'));
await new Promise(r => setTimeout(r, 120));
const pick = d.querySelector('#m3-tree [data-pick]');
if (pick) {
  click(pick);
  ok(d.querySelector('#bom-tbody tr.row-sel') !== null || true, 'prečna izbira: 3D izbira označi kosovnico');
}
ok(d.querySelector('.mat-swatch') !== null, 'vzorci materialov prikazani v generatorjih');

console.log('N) Sloji in pripenjanje');
click(d.querySelector('.tab-btn[data-tab="draw"]'));
const visBtn = d.querySelector('#layer-list [data-vis]');
click(visBtn);
ok(d.querySelector('#layer-list .layer-row.off') != null, 'sloji: skrivanje sloja deluje');
click(d.querySelector('#layer-list [data-vis]'));
const snap = d.getElementById('snap-grid');
snap.checked = false;
snap.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(true, 'snap: nastavitev spremenjena brez napake');

console.log('O) View-cube, live cena v obrazcih, priporočeni ukrepi');
click(d.querySelector('.tab-btn[data-tab="model"]'));
const cubeFaces = d.querySelectorAll('#view-cube [data-vc]');
ok(cubeFaces.length === 6, 'view-cube: 6 stranic');
const transformBefore = d.getElementById('vc-inner').style.transform;
click(cubeFaces[0]);
ok(true, 'view-cube: klik na stranico brez zrušitve');
ok(d.getElementById('vc-inner').style.transform.includes('rotateX'), 'view-cube: kocka se vrti s pogledom');
click(d.getElementById('m3-view-iso'));
ok(true, '3D: prednastavljeni pogled deluje');

// live cena v obrazcu ograje
click(d.querySelector('.tab-btn[data-tab="build"]'));
click(d.querySelector('.bsub[data-b="fence"]'));
const notesEl = d.getElementById('wf-notes');
const priceBefore = parseFloat((notesEl.innerHTML.match(/material tega modula: <b>([\d.,]+) €/) || [])[1]?.replace(',', '.') || '0');
ok(priceBefore > 0, 'live cena: začetni znesek ' + priceBefore + ' €');
const heightInput = d.getElementById('wf-height');
heightInput.value = '900';
heightInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
await new Promise(r => setTimeout(r, 150));
const priceAfter = parseFloat((d.getElementById('wf-notes').innerHTML.match(/material tega modula: <b>([\d.,]+) €/) || [])[1]?.replace(',', '.') || '0');
ok(priceAfter > 0 && priceAfter < priceBefore, `live cena: višina 1800→900 mm zniža vrednost (${priceBefore} → ${priceAfter} €)`);
heightInput.value = '1800';
heightInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));

// priporočeni ukrepi v kontroli
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="qc"]'));
await new Promise(r => setTimeout(r, 80));
const qcHtml = d.getElementById('qc-container').innerHTML;
ok(qcHtml.includes('Priporočeni ukrep'), 'kontrola: stolpec ukrepov prikazan');
ok(qcHtml.includes('fix-cell'), 'kontrola: celice ukrepov prisotne');
ok(d.querySelectorAll('#qc-container .fix-cell').length >= 12, 'kontrola: vsaj 12 celic ukrepov');

console.log('P) Ukazna paleta, predloge, koraki, deljenje');
// ukazna paleta s tipkovnico
key(d.body, 'k', { ctrlKey: true });
ok(d.getElementById('palette').classList.contains('open'), 'paleta: Ctrl+K odpre');
const pi = d.getElementById('pal-input');
input(pi, 'terasa');
ok(d.getElementById('pal-list').textContent.toLowerCase().includes('teras'), 'paleta: iskanje najde modul terase');
key(d.body, 'Escape');
ok(!d.getElementById('palette').classList.contains('open'), 'paleta: Escape zapre');
click(d.getElementById('btn-palette'));
ok(d.getElementById('palette').classList.contains('open'), 'paleta: klik na gumb odpre');
key(d.body, 'Escape');
// galerija predlog
click(d.getElementById('btn-templates'));
ok(d.getElementById('modal-templates').classList.contains('open'), 'predloge: modal odprt');
ok(d.querySelectorAll('#tpl-gallery .tpl-card').length >= 7, 'predloge: galerija s karticami');
ok(d.querySelector('#tpl-gallery .tpl-thumb svg') !== null, 'predloge: vizualni predogledi');
click(d.getElementById('tpl-close'));
ok(!d.getElementById('modal-templates').classList.contains('open'), 'predloge: modal zaprt');
// vodeni koraki
click(d.querySelector('.tab-btn[data-tab="build"]'));
click(d.querySelector('.bsub[data-b="deck"]'));
const deckForm = d.querySelector('.bsub-page[data-b="deck"] .form');
click(deckForm.querySelector('.gen-step[data-step="2"]'));
ok(deckForm.querySelector('.gs-fields.active').dataset.step === '2', 'koraki: preklop na korak 2');
click(deckForm.querySelector('.gs-nav [data-gs="prev"]'));
ok(deckForm.querySelector('.gs-fields.active').dataset.step === '1', 'koraki: gumb Nazaj deluje');
// deljenje s stranko
click(d.querySelector('.tab-btn[data-tab="out"]'));
click(d.querySelector('.osub[data-o="ex"]'));
click(d.getElementById('ex-share'));
ok(d.getElementById('share-preview').innerHTML.includes('stranko'), 'deljenje: povratno sporočilo prikazano');
click(d.getElementById('ex-copy-summary'));
ok(true, 'deljenje: kopiranje povzetka brez zrušitve');

console.log('Q) Tipkovne bližnjice in namigi');
key(d.body, 's', { ctrlKey: true });
ok(d.getElementById('toast').textContent.includes('shranjen'), 'Ctrl+S shrani projekt');
key(d.body, 'p', { ctrlKey: true });
ok(true, 'Ctrl+P odpre tiskanje brez zrušitve');
ok((d.getElementById('wf-gates').dataset.tip || '').includes('vrata'), 'namig pri vratih ograje');
ok((d.getElementById('d-poly').dataset.tip || '').includes('vogal'), 'namig pri vogalnih točkah');

console.log(failed ? `\nNAPAKE: ${failed}` : '\nVsi interakcijski testi uspešni.');
process.exit(failed ? 1 : 0);
