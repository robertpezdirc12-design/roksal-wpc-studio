// TEST DOKUMENTACIJE: celoten komplet dokumentov, standardna glava risbe,
// standardna merila, tolerance, kotne in linearne oznake – kot bi ga pregledal nadzorni inženir.
import { round } from '../js/geometry.js';
import { state, newState, setState, applyGenerated } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry } from '../js/deck.js';
import { stairsGeometry } from '../js/stairs.js';
import { facadeGeometry } from '../js/facade.js';
import {
  buildDocSet, docPageHTML, titleBlockHTML, sitePlanSVG, STANDARD_SCALES, DOC_TYPES, viewType, standardScale,
} from '../js/dokumentacija.js';
import { computeBOM, computeCut } from '../js/output.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;

setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000, gates: [{ segment: 0, pos: 2000, width: 1000 }] }));
applyGenerated(deckGeometry({ mode: 'rect', length: 6000, width: 4000, slopePct: 1.5 }));
applyGenerated(stairsGeometry({ totalHeight: 2800, width: 1000 }));
applyGenerated(facadeGeometry({ length: 8000, height: 6000, openings: [{ x: 1200, y: 900, w: 1200, h: 1200, type: 'okno' }], obstacles: [{ x: 200, y: 0, w: 150, h: 6000, label: 'žleb' }] }));

// ================= 1. KOMPLETNOST KOMPLETA =================
console.log('1) Celoten komplet dokumentacije');
const docs = buildDocSet();
ok(docs.length >= 20, `komplet šteje ${docs.length} strani (pričakovano ≥ 20 za 4 module)`);
const types = new Set(docs.map(d => d.type));
for (const key of Object.keys(DOC_TYPES)) {
  ok(types.has(key), `dokument »${DOC_TYPES[key].title}« prisoten v kompletu`);
}
// zaporedje dokumentov in številke risb
const nums = docs.map(d => d.docNo);
ok(new Set(nums).size === nums.length, 'številke risb so unikatne');
ok(docs.every((d, i) => d.seq === i + 1), 'zaporedne številke dokumentov');
ok(docs.every(d => d.docNo.startsWith(state.project.number + '-')), 'številke risb vsebujejo št. projekta');

// ================= 2. STANDARDNA GLAVA RISBE =================
console.log('2) Standardna glava risbe (vsi podatki)');
const sample = docs.find(d => d.kind === 'view') || docs[0];
const tb = titleBlockHTML(sample);
for (const [field, pat] of [
  ['št. projekta', state.project.number], ['št. risbe', sample.docNo], ['datum', state.project.date],
  ['avtor', state.project.author], ['revizija', state.project.rev], ['material', 'WPC kompozit'],
  ['površinska obdelava', 'cinkano'], ['tolerance', '±1 mm'], ['enote', 'MM'], ['merilo', '1:'],
  ['namen', sample.purpose],
]) {
  ok(tb.includes(pat), `glava vsebuje ${field} ("${String(pat).slice(0, 24)}")`);
}
ok(tb.includes('Naročnik') && tb.includes('Projekt') && tb.includes('Izdelal'), 'glava: standardna polja (naročnik, projekt, izdelal)');

// ================= 3. STANDARDNA MERILA =================
console.log('3) Merila: 1:1, 1:2, 1:5, 1:10, 1:20, 1:50');
ok(STANDARD_SCALES.join() === '1,2,5,10,20,50', 'dovoljena merila: 1:1, 1:2, 1:5, 1:10, 1:20, 1:50');
ok(docs.filter(d => d.kind === 'view').every(d => STANDARD_SCALES.includes(d.scale)), 'vse risbe uporabljajo standardno merilo');
ok(docs.filter(d => d.kind === 'view').every(d => d.scale >= 1 && d.scale <= 50), 'merila v mejah 1:1–1:50');

// ================= 4. VSEBINE DOKUMENTOV =================
console.log('4) Vsebine dokumentov');
const allHTML = docs.map(docPageHTML).join('');
// situacijski načrt
const site = sitePlanSVG();
ok(site.includes('Ograja') && site.includes('Terasa') && site.includes('Fasada') && site.includes('Stopnice'), 'situacijski načrt: vse konstrukcije označene');
ok(site.includes('SITUACIJSKI NAČRT'), 'situacijski načrt: naslov');
ok(site.includes('>S<'), 'situacijski načrt: severna puščica');
ok(/x=\d+ y=\d+/.test(site) && /\d+ × \d+ mm/.test(site), 'situacijski načrt: linearne koordinate in mere v mm');
// kosovnica v dokumentu
const bomDoc = docs.find(d => d.type === 'bom');
const bomHTML = docPageHTML(bomDoc);
const bomRowsCount = computeBOM().length;
ok((bomHTML.match(/<tr>/g) || []).length >= bomRowsCount, `kosovnica: ${bomRowsCount} vrstic v dokumentu`);
ok(bomHTML.includes('kg') && bomHTML.includes('Mere v MM'), 'kosovnica: masa in enote MM');
// razrezna lista: natančne dolžine kosov
const cutDoc = docs.find(d => d.type === 'cutlist');
const cutHTML = docPageHTML(cutDoc);
const cutRes = computeCut();
const cutCount = cutRes.groups.reduce((s, g) => s + g.cuts.length, 0);
ok((cutHTML.match(/<code>/g) || []).length >= cutCount, `razrezna lista: ${cutCount} kosov z oznakami`);
ok(cutHTML.includes('±0,5 mm') && cutHTML.includes('tolerance'), 'razrezna lista: toleranca razreza navedena');
const firstCut = cutRes.groups[0].cuts[0];
ok(cutHTML.includes(String(round(firstCut.len, 1))), `razrezna lista: natančne dolžine (npr. ${round(firstCut.len, 1)} mm)`);
// pritrdilni načrt
const fixHTML = docPageHTML(docs.find(d => d.type === 'fixing'));
ok(fixHTML.includes('Vijaki') && (fixHTML.includes('Sponke') || fixHTML.includes('sponk')), 'pritrdilni načrt: vijaki in sponke');
ok(fixHTML.includes('sidra') || fixHTML.includes('Sidr') || fixHTML.includes('Zidni'), 'pritrdilni načrt: sidra');
// montažni načrt
const asmHTML = docPageHTML(docs.find(d => d.type === 'assembly'));
ok(asmHTML.split('<b>1.</b>').length >= 2 && asmHTML.split('<b>2.</b>').length >= 2, 'montažni načrt: oštevilčen vrstni red (koraki 1, 2 …)');
ok(asmHTML.includes('Montaža') || asmHTML.includes('montaž') || asmHTML.includes('Kontrola'), 'montažni načrt: koraki navedeni');
// kontrolni list
const ctrlHTML = docPageHTML(docs.find(d => d.type === 'control'));
ok((ctrlHTML.match(/data-check=/g) || []).length >= 10, 'kontrolni list: kontrolne točke s kljukicami');
ok(ctrlHTML.includes('Podpis') && ctrlHTML.includes('Datum'), 'kontrolni list: prostor za podpis in datum');

// ================= 5. KOTNE IN LINEARNE OZNAKE, TOLERANCE =================
console.log('5) Oznake in tolerance');
ok(allHTML.includes('MM'), 'vsi dokumenti: mere v MM');
ok(state.project.tolerance.includes('±0,5°'), 'tolerance: kotne ±0,5°');
ok(state.project.tolerance.includes('±1 mm') && state.project.tolerance.includes('±2 mm'), 'tolerance: linearne in montažne');
// linearne oznake brez enot (mm implicitno), kotne s stopinjami
const viewDoc = docs.find(d => d.kind === 'view' && d.viewId === 'wf-plan');
const wfHTML = docPageHTML(viewDoc);
ok(wfHTML.includes('°') || allHTML.includes('°'), 'kotne oznake (°) prisotne v risbah');
ok(!/<text[^>]*>[^<]*\d+ cm/.test(allHTML), 'ni centimetrov v oznakah');
// razdelitev na mm kot glavno enoto – v glavi vsake strani
ok((allHTML.match(/glavna proizvodna enota/g) || []).length >= docs.length - 1, 'vsaka stran nosi navedbo o enotah MM');

// ================= 6. NADGRADNJA PODATKOV PROJEKTA =================
console.log('6) Podatki projekta v dokumentaciji');
state.project.number = 'RS-2026-042';
state.project.rev = 'B';
const docs2 = buildDocSet();
ok(docs2.every(d => d.docNo.startsWith('RS-2026-042-')), 'sprememba št. projekta se odrazi v vseh številkah risb');
ok(titleBlockHTML(docs2[0]).includes('RS-2026-042') && titleBlockHTML(docs2[0]).includes('>B<'), 'glava: nova številka projekta in revizija');
state.project.checks = { 'pr-1': true };
ok(docPageHTML(docs2.find(d => d.type === 'control')).includes('checked'), 'kontrolni list: stanje kljukic ohranjeno');

// ================= 7. ZAPIS RAZVOJNIH FAZ =================
// Dokument raziskave je edini zapis, kaj je od CAD nadgradnje narejeno in
// kaj ostaja odprto. Ce kdo izbrise zapis ali pusti staro omejitev, test pade.
console.log('7) Zapis razvojnih faz (CAD nadgradnja)');
{
  const fs = await import('node:fs');
  const pot = new URL('../docs/raziskava-cad-nadgradnja-2026.md', import.meta.url);
  const doc = fs.existsSync(pot) ? fs.readFileSync(pot, 'utf8') : '';
  ok(doc.length > 1000, 'dokument raziskave obstaja in ni prazen');
  ok(doc.includes('P2-1'), 'P2-1 je zabeležen');
  ok(doc.includes('NAREJENO'), 'P2-1 nosi oznako NAREJENO');
  // omejitev iz P1-2 mora biti oznacena kot odpravljena, ne viseti kot odprta
  ok(/ODPRAVLJENO v P2-1/.test(doc), 'omejitev P1-2 (samo pravokotniki) je označena kot odpravljena');
  // pojasnilo, zakaj lastna koda in ne earcut
  ok(/earcut/.test(doc) && /ISC/.test(doc), 'odločitev o earcut/ISC je dokumentirana');
  // utor, odprt na rob, mora biti pojasnjen (to je bila prava napaka)
  ok(/utor, odprt na rob/i.test(doc), 'poseben problem utora, odprtega na rob, je pojasnjen');
  ok(doc.includes('triangulacija.mjs'), 'test triangulacije je omenjen');

  // SPLOSNO PRAVILO: vsaka tocka P0-x/P1-x/P2-x iz plana mora imeti zapis
  // o stanju. Prej je P0-1 kazal kot "treba narediti", ceprav je bila koda
  // ze zdruzena - dokument je zaostajal za repozitorijem.
  const tocke = [...doc.matchAll(/^#### (P\d-\d)/gm)].map(m => m[1]);
  ok(tocke.length >= 9, `plan ima vse točke (${tocke.length}: ${tocke.join(', ')})`);
  const nezapisane = [];
  for (const t of tocke) {
    const i = doc.indexOf('#### ' + t);
    // meja bloka: naslednja #### ali katera koli ###/## raven
    const kandidati = ['\n#### ', '\n### ', '\n## '].map(m => doc.indexOf(m, i + 5)).filter(k => k > 0);
    const j = kandidati.length ? Math.min(...kandidati) : doc.length;
    const blok = doc.slice(i, j);
    // vsaka tocka mora imeti bodisi zapis o izvedbi bodisi oznako odpovedi/zamika
    // 'ODPRTO' je veljaven zapis SAMO ce ima zraven obrazlozitev (kaj manjka
    // in zakaj). Golo "ODPRTO" brez razloga ni zapis stanja.
    const zaprto = /NAREJENO|REŠENO|ZAKLJUČENO|ZAPRTO|OPRAVLJENO|ODPOVEDANO/i.test(blok);
    const odprtoZRazlogom = /ODPRTO/i.test(blok) && /manjka|blokada|predpogoj|zahteva|ni mogo|treba dobiti/i.test(blok);
    if (!zaprto && !odprtoZRazlogom) nezapisane.push(t);
  }
  ok(nezapisane.length === 0, `vsaka točka ima zapis o stanju${nezapisane.length ? ' (manjka: ' + nezapisane.join(', ') + ')' : ''}`);
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST DOKUMENTACIJE: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
