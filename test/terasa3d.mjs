// 3D ODER ZA TERASE (porocilo stranke: "terase imajo samo 2D SVG").
//
// Kontrole merijo DEJANSKO sliko na platnu, ne le da je canvas v DOM-u:
//  - ali se 3D sploh izrise (barvni piksli, ne prazno platno),
//  - ali je model CEL v kadru (ne odrezan ob robovih),
//  - ali stevilke v 3D ustrezajo kosovnici (48 desk / 17 letev / 136 podnozij),
//  - ali rentgen res pokaze podkonstrukcijo,
//  - ali je na telefonu 390 px se vse znotraj zaslona.
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { zagotoviStreznik, klikniZavihek } from './pomocnik.mjs';

const { base: BASE, ustavi } = await zagotoviStreznik(process.argv[2]);
let checks = 0, failed = 0;
const check = (ok, msg) => { checks++; if (ok) console.log('  ✓ ' + msg); else { failed++; console.log('  ✗ ' + msg); } };

const b = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || await chromium.executablePath(),
  headless: true, protocolTimeout: 300000,
  args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const page = await b.newPage();
const errs = [];
const consoleErrs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const text = String(msg.text() || '').slice(0, 220);
  if (/favicon\.ico/i.test(text) && /404|Failed to load resource/i.test(text)) return;
  consoleErrs.push(text);
});

// steje, koliko pikslov NI ozadje - in koliko jih je na robovih (odrezano)
const meriPiksle = () => {
  const c = document.getElementById('cp-3d-canvas');
  if (!c) return { napaka: 'ni platna' };
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let rob = 0, noter = 0; const barve = new Set();
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      const R = d[i], G = d[i + 1], B = d[i + 2];
      const ozadje = (Math.abs(R - G) < 40 && Math.abs(G - B) < 50 && R > 200);
      if (!ozadje) {
        barve.add(`${R >> 3},${G >> 3},${B >> 3}`);
        if (x < 3 || y < 3 || x > c.width - 4 || y > c.height - 4) rob++; else noter++;
      }
    }
  }
  return { sirina: c.width, visina: c.height, rob, noter, odtenkov: barve.size };
};

console.log('\n1) Terasa ima gumb 3D (prej ga ni bilo)');
await page.setViewport({ width: 1440, height: 1000 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2200));
const gumbi = await page.evaluate(() => [...document.querySelectorAll('[data-cp-viewmode]')].map((e) => e.dataset.cpViewmode));
check(gumbi.includes('3d'), `gumb 3D je pri terasi (${gumbi.join(', ')})`);
check(gumbi.includes('tloris') && gumbi.includes('celo') && gumbi.includes('stran'), '2D pogledi ostanejo');

console.log('\n2) 3D se RES izrise (ne prazno platno)');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="3d"]')?.click());
await new Promise((r) => setTimeout(r, 4200));
const p1 = await page.evaluate(meriPiksle);
check(!p1.napaka, 'platno obstaja');
check(p1.noter > 20000, `model je izrisan (${p1.noter} pikslov modela)`);
check(p1.odtenkov > 40, `globinsko senčenje (${p1.odtenkov} razlicnih odtenkov)`);
check(p1.rob < 120, `model ni odrezan ob robovih (${p1.rob} pikslov na robu)`);

console.log('\n3) Model dobi vso sirino (porocilo: Roksal 3 stolpci, vzorec veliko platno)');
const sirina = await page.evaluate(() => {
  const g = document.querySelector('.cp-grid');
  return { razred: g ? g.className : '', platno: document.getElementById('cp-3d-canvas')?.width || 0, visina: document.getElementById('cp-3d-canvas')?.getBoundingClientRect().height || 0 };
});
check(/cp-grid-3d/.test(sirina.razred), 'postavitev se ob 3D razsiri cez celo sirino');
check(sirina.platno >= 700, `platno je siroko (${sirina.platno} px, prej 341)`);
check(sirina.visina >= 300, `platno je visoko (${Math.round(sirina.visina)} px, prej 280)`);

console.log('\n4) Stevilke v 3D se ujemajo s kosovnico');
const stevec = await page.evaluate(() => document.getElementById('cp-3d-count')?.textContent || '');
const kpi = await page.evaluate(() => document.getElementById('cp-kpis')?.innerText.replace(/\s+/g, ' ') || '');
check(/48 kos desk/.test(stevec), `stevec 3D pove stevilo desk (${stevec.slice(0, 44)})`);
check(/17 letev/.test(stevec), 'stevec 3D pove stevilo letev');
check(/136 podnozij/.test(stevec), 'stevec 3D pove stevilo podnozij');
check(/48 kos/.test(kpi), 'KPI v 2D in 3D se ujemata (48 kos)');

console.log('\n5) Rentgen pokaze podkonstrukcijo');
const predX = await page.evaluate(meriPiksle);
await page.evaluate(() => document.getElementById('cp-3d-xray')?.click());
await new Promise((r) => setTimeout(r, 3200));
const poX = await page.evaluate(meriPiksle);
const oznaka = await page.evaluate(() => document.getElementById('cp-3d-xray')?.textContent.trim() || '');
check(/Rentgen/.test(oznaka) && oznaka.includes('●'), `gumb je vklopljen (${oznaka})`);
check(poX.noter !== predX.noter, `slika se spremeni ob vklopu rentgena (${predX.noter} → ${poX.noter} pikslov)`);
check(poX.noter > 1000, 'rentgen ne izprazni modela');

console.log('\n6) Vrnitev na 2D in ostali pogledi delujejo');
await page.evaluate(() => document.getElementById('cp-3d-to-2d')?.click());
await new Promise((r) => setTimeout(r, 1500));
const nazaj = await page.evaluate(() => ({
  razred: document.querySelector('.cp-grid')?.className || '',
  svg: !!document.querySelector('.cp-preview-svg svg'),
}));
check(!/cp-grid-3d/.test(nazaj.razred), 'postavitev se vrne v dva stolpca');
check(nazaj.svg, '2D izris je spet prikazan');

console.log('\n7) Telefon 390 px: 3D znotraj zaslona');
await page.setViewport({ width: 390, height: 844 });
await new Promise((r) => setTimeout(r, 900));
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
await page.evaluate(() => document.querySelector('[data-cp-viewmode="3d"]')?.click());
await new Promise((r) => setTimeout(r, 3600));
const mob = await page.evaluate(() => {
  const c = document.getElementById('cp-3d-canvas');
  const cw = c ? c.getBoundingClientRect() : { width: 0, height: 0 };
  return {
    dok: document.documentElement.scrollWidth,
    platno: Math.round(cw.width) + 'x' + Math.round(cw.height),
    previs: cw.width > 390,
    zavihki: [...document.querySelectorAll('.cp-stepper-btn')].map((e) => Math.round(e.getBoundingClientRect().right)),
    visinaZaslona: window.innerHeight,
    platnoVisina: Math.round(cw.height),
  };
});
check(mob.dok <= 392, `stran brez preliva (${mob.dok})`);
check(!mob.previs, `3D platno se prilega zaslonu (${mob.platno})`);
check(mob.platnoVisina <= 340, `3D ne zavzame celega zaslona - vidi se tudi obrazec (${mob.platnoVisina} px od ${mob.visinaZaslona})`);
check(mob.zavihki.length === 4 && mob.zavihki.every((r) => r <= 391), `zavihki znotraj zaslona (${mob.zavihki.join(',')})`);

// 2D tloris na telefonu (≤480 px): SVG zapolni celotno širino kartice brez praznega desnega roba.
console.log('\n7b) Telefon 390 px: 2D SVG na polno širino kartice');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="tloris"]')?.click());
await new Promise((r) => setTimeout(r, 1500));
const mob2d = await page.evaluate(() => {
  const card = document.querySelector('.cp-preview-card');
  const box = document.querySelector('.cp-preview-svg');
  const svg = box?.querySelector('svg');
  if (!card || !box || !svg) return { svg: false };
  const csCard = getComputedStyle(card);
  const cr = card.getBoundingClientRect();
  const br = box.getBoundingClientRect();
  const sr = svg.getBoundingClientRect();
  const notranjaSirina = cr.width - parseFloat(csCard.paddingLeft || '0') - parseFloat(csCard.paddingRight || '0');
  return {
    svg: true,
    kartica: Math.round(cr.width),
    notranja: Math.round(notranjaSirina),
    box: Math.round(br.width),
    svgW: Math.round(sr.width),
    svgH: Math.round(sr.height),
    leviRob: Math.round(sr.left - br.left),
    desniRob: Math.round(br.right - sr.right),
    overflow: document.documentElement.scrollWidth > 392,
  };
});
check(mob2d.svg, '2D SVG je prisoten na telefonu');
if (mob2d.svg) {
  check(Math.abs(mob2d.svgW - mob2d.notranja) <= 2, `2D SVG zapolni celotno širino kartice (${mob2d.svgW} od ${mob2d.notranja} px)`);
  check(mob2d.svgW > mob2d.kartica * 0.9, `2D SVG ni več ozek (${mob2d.svgW} px v kartici ${mob2d.kartica} px)`);
  check(Math.abs(mob2d.leviRob) <= 2 && Math.abs(mob2d.desniRob) <= 2, `ni praznega roba levo/desno (${mob2d.leviRob}/${mob2d.desniRob} px)`);
  check(!mob2d.overflow, 'stran brez vodoravnega preliva pri polni širini');
}

console.log('\n8) L-oblika terase: 2D, 3D in številke se ujemajo (6,0×3,6 m, krak 2,4 m = 40 kos)');
await page.setViewport({ width: 1440, height: 1050 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
await klikniZavihek(page, 'Mere');
await new Promise((r) => setTimeout(r, 1400));
await page.evaluate(() => {
  const f = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  f('cp-len', 6000); f('cp-dim2', 3600);
});
await new Promise((r) => setTimeout(r, 1400));
const oblige = await page.evaluate(() => [...document.querySelectorAll('[data-cp-shape]')].map((e) => e.dataset.cpShape));
check(oblige.includes('L') && oblige.includes('U'), `terasa ponuja obliko I/L/U (${oblige.join(',')}) - prej samo pravokotnik`);
await page.evaluate(() => document.querySelector('[data-cp-shape="L"]')?.click());
await new Promise((r) => setTimeout(r, 1300));
const stranicaB = await page.evaluate(() => {
  const e = document.getElementById('cp-side-b');
  return { obstaja: !!e, viden: e ? e.offsetParent !== null : false };
});
check(stranicaB.viden, 'polje za krak B se odpre ob izbiri L');
await page.evaluate(() => {
  const e = document.getElementById('cp-side-b');
  if (e) { e.value = '2400'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
});
await new Promise((r) => setTimeout(r, 2800));
const l = await page.evaluate(() => ({
  kpiM2: (document.getElementById('cp-kpis')?.innerText.match(/([\d,]+) m²/) || [])[1],
  kpiKos: (document.getElementById('cp-kpis')?.innerText.match(/(\d+) kos/) || [])[1],
  barM2: (document.querySelector('.cp-deskbar-meta')?.innerText.match(/([\d,]+) m²/) || [])[1],
  spec: (document.querySelector('.cp-kpis')?.innerText.match(/Sestava sistema\s*(.+)/) || [])[1] || '',
}));
check(l.kpiM2 === '17,3', `površina L-oblike je 17,3 m2, ne polni pravokotnik 21,6 (${l.kpiM2})`);
check(l.barM2 === l.kpiM2, `spodnja vrstica se ujema s KPI (${l.barM2} = ${l.kpiM2})`);
check(l.kpiKos === '40', `številka desk je takoj prava (${l.kpiKos}, pričakovano 40)`);
check(/L-oblika/.test(l.spec), `sestava pove obliko (${l.spec})`);
await page.evaluate(() => document.querySelector('[data-cp-viewmode="tloris"]')?.click());
await new Promise((r) => setTimeout(r, 1500));
const tl = await page.evaluate(() => {
  const s = document.querySelector('.cp-preview-svg svg');
  const rects = s ? [...s.querySelectorAll('rect[fill="url(#cpVP)\"]')].map((r) => ({ x: +r.getAttribute('x'), w: +r.getAttribute('width') })) : [];
  return { stevilo: rects.length, ozke: rects.filter((r) => r.w < 200).length, tekst: s ? [...s.querySelectorAll('text')].map((t) => t.textContent.trim()).join(' ') : '' };
});
check(/L-oblika/.test(tl.tekst), 'tloris oznaci L-obliko');
check(tl.ozke > 0, `tloris ima zožene vrstice v kraku, ne polnih (${tl.ozke} od ${tl.stevilo})`);
await page.evaluate(() => document.querySelector('[data-cp-viewmode="3d"]')?.click());
await new Promise((r) => setTimeout(r, 4800));
const t3 = await page.evaluate(() => document.getElementById('cp-3d-count')?.textContent || '');
check(/40 kos desk/.test(t3), `3D upošteva L-izrez (${t3.slice(0, 50)})`);
check(/106 podnozij/.test(t3), `3D šteje podnožja za L-obliko (${t3.slice(0, 50)})`);

// Privzeti 2D pogled (mobilni, mode '2d') mora prikazati L, ne pravokotnika.
await page.setViewport({ width: 390, height: 844 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2200));
await klikniZavihek(page, 'Mere');
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => {
  const f = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  f('cp-len', 6000); f('cp-dim2', 3600);
});
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => document.querySelector('[data-cp-shape="L"]')?.click());
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => { const e = document.getElementById('cp-side-b'); if (e) { e.value = '2400'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } });
await new Promise((r) => setTimeout(r, 2800));
const d2 = await page.evaluate(() => {
  const s = document.querySelector('.cp-preview-svg svg');
  const mode = document.querySelector('.cp-preview-svg')?.dataset?.cpView || '';
  const rects = s ? [...s.querySelectorAll('rect[fill="url(#cpVP)\"]')].map((r) => ({ x: +r.getAttribute('x'), w: +r.getAttribute('width') })) : [];
  return { mode, stevilo: rects.length, ozke: rects.filter((r) => r.w < 200).length, tekst: s ? [...s.querySelectorAll('text')].map((t) => t.textContent.trim()).join(' ') : '' };
});
check(d2.mode === '2d', `privzeti mobilni pogled je '2d' (${d2.mode})`);
check(/L-oblika/.test(d2.tekst), `privzeti 2D pogled na mobilnem pokaže L-obliko (${d2.tekst.slice(0, 70)})`);
check(d2.ozke > 0, `privzeti 2D pogled ima zožene vrstice v kraku (${d2.ozke} od ${d2.stevilo})`);
const mobKos = await page.evaluate(() => (document.getElementById('cp-kpis')?.innerText.match(/(\d+) kos/) || [])[1] || '');
check(mobKos === '40', `številka na mobilnem se ujema (${mobKos})`);

console.log('\n8b) U-oblika terase: pravilna površina in števec (6,0×3,6 m, kraka 2,4+2,4 m)');
await page.setViewport({ width: 1440, height: 1050 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
await klikniZavihek(page, 'Mere');
await new Promise((r) => setTimeout(r, 1400));
await page.evaluate(() => {
  const f = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  f('cp-len', 6000); f('cp-dim2', 3600);
});
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => document.querySelector('[data-cp-shape="U"]')?.click());
await new Promise((r) => setTimeout(r, 1300));
await page.evaluate(() => {
  const f = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  f('cp-side-b', 2400); f('cp-side-c', 2400);
});
await new Promise((r) => setTimeout(r, 2800));
const u = await page.evaluate(() => ({
  kpiM2: (document.getElementById('cp-kpis')?.innerText.match(/([\d,]+) m²/) || [])[1],
  kpiKos: (document.getElementById('cp-kpis')?.innerText.match(/(\d+) kos/) || [])[1],
  barM2: (document.querySelector('.cp-deskbar-meta')?.innerText.match(/([\d,]+) m²/) || [])[1],
  barKos: (document.querySelector('.cp-deskbar-meta')?.innerText.match(/(\d+) kos/) || [])[1],
  spec: (document.querySelector('.cp-kpis')?.innerText.match(/Sestava sistema\s*(.+)/) || [])[1] || '',
  sum: (document.querySelector('.cp-deskbar-meta')?.textContent || document.querySelector('.cp-order-sum')?.textContent || '').replace(/\s+/g, ' ').trim(),
}));
check(u.kpiM2 === '20,2', `U-oblika: površina KPI je 20,2 m² (${u.kpiM2})`);
check(u.barM2 === '20,2', `U-oblika: površina v spodnji vrstici je 20,2 m² (${u.barM2})`);
check(u.kpiKos === '48', `U-oblika: število desk je 48 (${u.kpiKos})`);
check(u.barKos === '48', `U-oblika: število desk v povzetku je 48 (${u.barKos})`);
check(/U-oblika/.test(u.spec), `U-oblika: sestava pove U-obliko (${u.spec})`);
check(/20,2\s*m²/.test(u.sum), `U-oblika: povzetek/spodnja vrstica vsebuje 20,2 m² (${u.sum.slice(0, 90)})`);

console.log('\n9) Rentgen deluje tudi pri ograji');
await page.setViewport({ width: 1440, height: 1000 });
await page.goto(BASE + '/izris/ograja-precna', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
await page.evaluate(() => document.querySelector('[data-cp-viewmode="3d"]')?.click());
await new Promise((r) => setTimeout(r, 4200));
const oPred = await page.evaluate(meriPiksle);
const gumbO = await page.evaluate(() => !!document.getElementById('cp-3d-xray'));
check(gumbO, 'ograja ima gumb Rentgen');
await page.evaluate(() => document.getElementById('cp-3d-xray')?.click());
await new Promise((r) => setTimeout(r, 3200));
const oPo = await page.evaluate(meriPiksle);
check(oPo.noter !== oPred.noter, `rentgen spremeni sliko ograje (${oPred.noter} → ${oPo.noter})`);
check(oPo.noter > 1000, 'rentgen ne izprazni modela ograje');

console.log('\n10) Fasada in napusc imata 3D (prej ga nista imela)');
for (const kat of ['fasada', 'napusc']) {
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(BASE + '/izris/' + kat, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
  await new Promise((r) => setTimeout(r, 2400));
  const gumb = await page.evaluate(() => !!document.querySelector('[data-cp-viewmode="3d"]'));
  check(gumb, `${kat}: gumb 3D je na voljo`);
  await page.evaluate(() => document.querySelector('[data-cp-viewmode="3d"]')?.click());
  await new Promise((r) => setTimeout(r, 4400));
  const slika = await page.evaluate(meriPiksle);
  const fb = await page.evaluate(() => getComputedStyle(document.getElementById('cp-3d-fallback')).display);
  const st = await page.evaluate(() => document.getElementById('cp-3d-count')?.textContent || '');
  check(fb === 'none', `${kat}: brez sporočila "ni na voljo"`);
  check(slika.noter > 3000, `${kat}: model je izrisan (${slika.noter} pikslov)`);
  check(slika.rob < 150, `${kat}: model ni odrezan ob robovih (${slika.rob})`);
  check(/kos obloge/.test(st) && /nosilnih letev/.test(st), `${kat}: stevec navaja sloje (${st.slice(0, 46)})`);
  check(slika.odtenkov > 40, `${kat}: globinsko senčenje (${slika.odtenkov} odtenkov)`);
}

console.log('\n11) Letev pod desko (z-visina) in L-oblika s privzetim B');
{
  // Letve so bile pri z = 5 (od -25 do +35), deska pa od 0 do +21 - torej
  // 14 mm CEZ zgornjo ploskev. Terasa je v 3D izgledala kot resetka ze
  // pred Rentgenom. Zdaj mora biti vrh letve natanko ob spodnjem robu deske.
  // Geometrijo preberemo v Node (v brskalniku deck.js ne more uvoziti
  // @flatten-js/core brez import mapa).
  const { deckGeometry } = await import('../js/deck.js');
  const gz = deckGeometry({ lengthMm: 6000, widthM: 3600, shape: 'rect' });
  const jz = gz.model.find((e) => e.role === 'joist');
  const bz = gz.model.find((e) => e.role === 'board');
  const pz = gz.model.find((e) => e.role === 'pedestal');
  const zg = {
    letevVrh: jz.pos.z + jz.H / 2, letevDno: jz.pos.z - jz.H / 2,
    deskaDno: bz.pos.z - bz.H / 2, deskaVrh: bz.pos.z + bz.H / 2,
    podnozVrh: pz.pos.z + pz.H / 2,
  };
  check(zg.letevVrh <= zg.deskaDno + 0.5, `letev se ne dvigne cez desko (${zg.letevVrh} <= ${zg.deskaDno})`);
  check(zg.letevDno < zg.deskaDno - 20, `letev je POD desko (dno ${zg.letevDno})`);
  check(zg.podnozVrh >= zg.letevDno - 0.5 && zg.podnozVrh <= zg.letevVrh + 30,
    `podnozje se sreca z letvijo (podnoz vrh ${zg.podnozVrh}, letev ${zg.letevDno}..${zg.letevVrh})`);

  // L-oblika: klik na gumb mora TAKOJ predlagati Stranico B (prej prazno polje
  // in pravokotnik, dokler stranka ni sama uganila vrednosti).
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
  // Osnutek iz prejsnjega koraka bi prinesel staro vrednost B - pocistimo,
  // da test res meri PRIVZETO vrednost, ki jo predlaga aplikacija.
  await page.evaluate(() => {
    try { sessionStorage.removeItem('roksal-cp-draft-v1'); localStorage.removeItem('roksal-cp-draft-v1'); } catch (e) { /* tiho */ }
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
  await new Promise((r) => setTimeout(r, 2400));
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('.cp-stepper-btn')) if (/Mere/.test(b.textContent)) b.click();
  });
  await new Promise((r) => setTimeout(r, 1300));
  await page.evaluate(() => document.querySelector('[data-cp-shape="L"]')?.click());
  await new Promise((r) => setTimeout(r, 1300));
  const l = await page.evaluate(() => {
    const sb = document.getElementById('cp-side-b');
    return {
      obstaja: !!sb, skrit: sb ? sb.hidden : true, vrednost: sb ? sb.value : '',
      aktiven: document.querySelector('[data-cp-shape="L"]')?.classList.contains('active') || false,
      kpi: [...document.querySelectorAll('.cp-kpis b')].map((e) => e.textContent),
    };
  });
  check(l.obstaja && !l.skrit, 'L-oblika: polje Stranica B je vidno');
  check(+l.vrednost >= 300, `L-oblika: Stranica B ima privzeto vrednost (${l.vrednost} mm)`);
  check(l.aktiven, 'L-oblika: gumb je aktiven');
  check(l.kpi.some((t) => /L-oblika/.test(t)), 'L-oblika: povzetek navaja L-oblika');
  check(!l.kpi.some((t) => /^21,6 m/.test(t)), `L-oblika: povrsina ni vec pravokotnik 21,6 (${l.kpi.slice(0, 4).join(' · ')})`);
}

console.log('\n12) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);
const csp = consoleErrs.filter((x) => /Content Security Policy|Refused to|CSP/i.test(x));
check(csp.length === 0, `brez CSP napak (${csp.length})${csp.length ? ': ' + csp[0] : ''}`);
check(consoleErrs.length === 0, `brez konzolnih napak (${consoleErrs.length})${consoleErrs.length ? ': ' + consoleErrs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST 3D TERASE: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
