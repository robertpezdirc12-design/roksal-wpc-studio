// FAZA V6 - primerjava dolzin palic v strankarskem portalu.
//
// Preverja, da portal pokaze OBE stevilki: odstotek odpadka IN stevilo spojev.
// Ce bi pokazal le odpadek, bi stranko napeljal v resitev z vidnimi spoji.
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { zagotoviStreznik } from './_streznik.mjs';

const { base: BASE, ustavi } = await zagotoviStreznik(process.argv[2]);
let checks = 0, failed = 0;
const check = (ok, msg) => { checks++; if (ok) console.log('  ✓ ' + msg); else { failed++; console.log('  ✗ ' + msg); } };

const b = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: true,
  // Pocasen CI: evaluate() lahko caka dlje od privzetih 180 s (kot E2E).
  protocolTimeout: 300000,
  args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'],
});
const page = await b.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
await page.setViewport({ width: 1440, height: 1100 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise((r) => setTimeout(r, 2400));

console.log('\n1) Mere so vnesene in povzetek se izracuna');
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.cp-stepper-btn')].find((x) => /Mere/.test(x.textContent));
  if (b) b.click();
});
await new Promise((r) => setTimeout(r, 900));
// POZOR: sirina terase je cp-dim2, NE cp-side-b (side-b je za ograje L/U oblike).
await page.evaluate(() => {
  const set = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  set('cp-len', 6000); set('cp-dim2', 3600);
});
await new Promise((r) => setTimeout(r, 1700));
const kpi = await page.evaluate(() => document.getElementById('cp-kpis')?.innerText.replace(/\s+/g, ' ').trim() || '');
check(/21,6 m²/.test(kpi), `povrsina 21,6 m2 (${kpi.slice(0, 40)})`);
check(/48 kos/.test(kpi), 'stevilo desk 48 kos');

console.log('\n2) Primerjava dolzin palic je prikazana');
const p = await page.evaluate(() => {
  const w = document.querySelector('.cp-stock-compare');
  if (!w) return { obstaja: false };
  return {
    obstaja: true,
    sub: w.querySelector('.cp-stock-compare-sub')?.innerText.replace(/\s+/g, ' ').trim() || '',
    vrstice: [...w.querySelectorAll('.cp-stock-table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim().replace(/\s+/g, ' '))),
    preliva: w.scrollWidth > w.clientWidth + 2,
  };
});
check(p.obstaja, 'blok primerjave je izrisan');
check((p.vrstice || []).length === 2, `dve dolzini palic (${(p.vrstice || []).length})`);
if (p.obstaja) {
  const v = p.vrstice;
  const P = (r) => ({ m: parseFloat(r[0].replace(',', '.')), palic: +r[1], odpad: parseFloat(r[2].replace(',', '.')), spoji: +r[3] });
  const a = P(v[0]), c = P(v[1]);
  console.log('\n3) Stevilke so resnicne, ne okrasne');
  check(a.m === 2.2 && c.m === 4.0, `dolzini 2,2 in 4,0 m (${a.m} / ${c.m})`);
  // Krajsi palici MANJ odpadka, a VEC spojev - to je bistvo prikaza.
  check(a.odpad < c.odpad, `2,2 m ima manj odpadka kot 4,0 m (${a.odpad} % < ${c.odpad} %)`);
  check(a.spoji > c.spoji, `2,2 m ima vec spojev kot 4,0 m (${a.spoji} > ${c.spoji})`);
  check(a.palic > c.palic, `2,2 m rabi vec palic kot 4,0 m (${a.palic} > ${c.palic})`);
  // Ce bi pokazali le odpadek, bi bil prikaz zavajajoc - zato oba podatka.
  check(a.odpad > 0 && a.spoji > 0, 'oba podatka sta prisotna (odpad IN spoji)');

  console.log('\n4) Oznaki povesta, zakaj je katera boljsa');
  const oznake = await page.evaluate(() => [...document.querySelectorAll('.cp-stock-tag')].map((e) => e.innerText.trim()));
  check(oznake.some((o) => /najmanj odpadka/i.test(o)), 'oznaka "najmanj odpadka"');
  check(oznake.some((o) => /najmanj spojev/i.test(o)), 'oznaka "najmanj spojev"');
  check(p.sub.length > 20 && /spoj/i.test(p.sub), 'podnapis opozori na spoje');
  check(!p.preliva, 'brez vodoravnega preliva');
}

console.log('\n5) Mobilni prikaz 390 px');
await page.setViewport({ width: 390, height: 844 });
await new Promise((r) => setTimeout(r, 800));
const m = await page.evaluate(() => {
  const w = document.querySelector('.cp-stock-compare');
  if (!w) return { obstaja: false };
  return {
    obstaja: true,
    preliva: w.scrollWidth > w.clientWidth + 2,
    dokument: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    berljivo: parseFloat(getComputedStyle(w.querySelector('.cp-stock-table td')).fontSize) >= 10,
  };
});
check(m.obstaja, 'blok ostane viden na 390 px');
check(!m.preliva, 'blok brez preliva na 390 px');
check(!m.dokument, 'stran brez preliva na 390 px');
check(m.berljivo, 'pisava ostane berljiva (>= 10 px)');

console.log('\n6) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST PALIC: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
