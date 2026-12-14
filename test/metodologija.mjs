// FAZA V7 - javna metodologija /metodologija.
//
// Preverja, da so na strani RES formule, ki jih koda uporablja, in da
// stran posteno pove, cesa NE izracuna. To drugo je pomembnejse od prvega:
// ce bi obljubljali vec, kot znamo, bi stranka to odkrila na objektu.
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { zagotoviStreznik } from './pomocnik.mjs';

const { base: BASE, ustavi } = await zagotoviStreznik(process.argv[2]);
let checks = 0, failed = 0;
const check = (ok, msg) => { checks++; if (ok) console.log('  ✓ ' + msg); else { failed++; console.log('  ✗ ' + msg); } };

const b = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: true,
  protocolTimeout: 300000,
  args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'],
});
const page = await b.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
await page.setViewport({ width: 1440, height: 1000 });
await page.goto(BASE + '/metodologija', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-meth', { timeout: 60000 });
await new Promise((r) => setTimeout(r, 1200));

console.log('\n1) Stran se odpre brez prijave');
const a = await page.evaluate(() => {
  const c = document.querySelector('.cp-meth');
  return {
    obstaja: !!c,
    naslov: c?.querySelector('h1')?.innerText.trim() || '',
    sekcij: c ? c.querySelectorAll('.cp-meth-sec h2').length : 0,
    h2: c ? [...c.querySelectorAll('.cp-meth-sec h2')].map((x) => x.innerText.trim()) : [],
    prijava: !!document.querySelector('.cp-auth-modal.open'),
    leviTrak: !!document.querySelector('.cp-rail'),
  };
});
check(a.obstaja, 'stran je izrisana');
check(/Kako izračunamo/i.test(a.naslov), `naslov: "${a.naslov}"`);
check(a.sekcij >= 6, `vsaj 6 sekcij (${a.sekcij})`);
check(!a.prijava, 'brez prijavnega okna (javna stran)');
check(!a.leviTrak, 'brez levega traku orodij (ni delovni zavihek)');

console.log('\n2) Formule so res na strani');
const formule = await page.evaluate(() => [...document.querySelectorAll('.cp-meth-formula code')].map((c) => c.innerText.trim()));
check(formule.length >= 8, `vsaj 8 formul (${formule.length})`);
check(formule.some((f) => /A = L × W/.test(f)), 'formula za povrsino');
check(formule.some((f) => /vrst =/.test(f)), 'formula za stevilo vrst');
check(formule.some((f) => /odpad/i.test(f)), 'formula za odpadek');
check(formule.some((f) => /stebri =/.test(f)), 'formula za stevre');

console.log('\n3) Primer se ujema z izracunom v portalu');
const primer = await page.evaluate(() => document.querySelector('.cp-meth-example')?.innerText.replace(/\s+/g, ' ') || '');
// 3600 / 155 = 23,2 -> 24 vrst; 6,0 x 3,6 = 21,6 m2
check(/24 vrst/.test(primer), 'primer: 24 vrst (3600/155 navzgor)');
check(/21,6 m²|21,6 m2/.test(primer), 'primer: 21,6 m2');
check(/150 mm/.test(primer) && /5 mm/.test(primer), 'primer navaja desko 150 mm + fugo 5 mm');

console.log('\n4) Tabela odpadka se ujema z dejanskimi stevilkami');
const tab = await page.evaluate(() => {
  const t = document.querySelector('.cp-meth-table');
  if (!t) return null;
  return [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim()));
});
check(!!tab && tab.length === 2, 'tabela ima dve vrstici');
if (tab) {
  const p22 = tab.find((r) => /2,2/.test(r[0]));
  const p40 = tab.find((r) => /4,0/.test(r[0]));
  check(!!p22 && !!p40, 'dolzini 2,2 m in 4,0 m');
  if (p22 && p40) {
    check(+p22[3] > +p40[3], `2,2 m ima vec spojev (${p22[3]} > ${p40[3]})`);
    check(parseFloat(p22[2]) < parseFloat(p40[2]), `2,2 m ima manj odpadka (${p22[2]} < ${p40[2]})`);
    check(/min|palic|48|72/.test(p22[1] + p40[1]), 'stevilo palic je navedeno');
  }
}

console.log('\n5) POSTENOST: stran pove, cesa NE izracuna');
const vsebina = await page.evaluate(() => document.querySelector('.cp-meth')?.innerText || '');
check(/NE zajema|ne zajema/i.test(vsebina), 'razdelek "cesa NE zajema"');
check(/stati[čc]n/i.test(vsebina), 'omentira staticno nosilnost');
check(/temelj/i.test(vsebina), 'omentira temeljenje');
check(/beton/i.test(vsebina), 'omentira beton');
check(/orientacijsk/i.test(vsebina), 'pove, da je izracun orientacijski');
check(/[ČC]lovek|potrdi Roksal|pregleda/i.test(vsebina), 'pove, da stevilke potrdi clovek');

console.log('\n6) Naslov in SEO');
const seo = await page.evaluate(() => ({
  naslov: document.title,
  robots: document.querySelector('meta[name="robots"]')?.content || '',
  canonical: document.querySelector('link[rel="canonical"]')?.href || '',
  desc: document.querySelector('meta[name="description"]')?.content || '',
}));
check(/izračunamo/i.test(seo.naslov), `naslov zavihka: "${seo.naslov.slice(0, 45)}"`);
check(/index/.test(seo.robots), `robots dovoljuje indeksiranje (${seo.robots})`);
check(/\/metodologija$/.test(seo.canonical), 'canonical kaze na /metodologija');
check(seo.desc.length > 40, 'opis je izpolnjen');

console.log('\n7) Povezava s konfiguratorjem');
const cta = await page.evaluate(() => ({
  naIzris: !!document.querySelector('.cp-meth a[href="/izris"]'),
  domov: !!document.querySelector('.cp-meth a[href="/"]'),
  telefon: /064 120 969/.test(document.querySelector('.cp-meth')?.innerText || ''),
}));
check(cta.naIzris, 'gumb vodi v konfigurator');
check(cta.domov, 'povezava domov');
check(cta.telefon, 'telefon fasad 064 120 969');

console.log('\n8) Mobilno 390 px');
await page.setViewport({ width: 390, height: 844 });
await new Promise((r) => setTimeout(r, 800));
const m = await page.evaluate(() => ({
  preliva: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
  berljivo: parseFloat(getComputedStyle(document.querySelector('.cp-meth-sec p')).fontSize) >= 12,
  sirina: document.querySelector('.cp-meth')?.getBoundingClientRect().width || 0,
}));
check(!m.preliva, 'brez vodoravnega preliva na 390 px');
check(m.berljivo, 'pisava berljiva (>= 12 px)');
check(m.sirina <= 390, `stran se prilega (${Math.round(m.sirina)} px)`);

console.log('\n9) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST METODOLOGIJE: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
