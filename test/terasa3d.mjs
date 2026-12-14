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
import { zagotoviStreznik } from './pomocnik.mjs';

const { base: BASE, ustavi } = await zagotoviStreznik(process.argv[2]);
let checks = 0, failed = 0;
const check = (ok, msg) => { checks++; if (ok) console.log('  ✓ ' + msg); else { failed++; console.log('  ✗ ' + msg); } };

const b = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: true, protocolTimeout: 300000,
  args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const page = await b.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));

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

console.log('\n8) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST 3D TERASE: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
