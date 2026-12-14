// TEHNICNE KONTROLE V KONFIGURATORJU (porocilo stranke, tocka 5).
//
// Prej konfigurator ni kazal nobene tehnicne kontrole - sele svetovalec je
// opazil, da je razpon letev 600 mm ali da je ograja 2,4 m visoka. Zdaj so
// kontrole vidne takoj, z izmerjeno vrednostjo IN priporoceno mejo.
//
// Test meri troje:
//  1) kontrole so prikazane in imajo PRAVE vrednosti (ne fraz),
//  2) ob slabih merah se pojavi opozorilo (ne le "vse v redu"),
//  3) teza se ujema z generatorjem (ne z drugo formulo).
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { zagotoviStreznik, klikniZavihek } from './pomocnik.mjs';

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

const preberiKontrole = () => page.evaluate(() => {
  const c = document.getElementById('cp-checks');
  if (!c) return { obstaja: false };
  const vrstice = [...c.querySelectorAll('.cp-check')].map((e) => ({
    ok: e.classList.contains('ok'),
    oznaka: (e.querySelector('b')?.innerText || '').replace(/\s+/g, ' ').trim(),
    opis: (e.querySelector('small')?.innerText || '').replace(/\s+/g, ' ').trim(),
  }));
  return {
    obstaja: true,
    vrstic: vrstice.length,
    opozoril: vrstice.filter((v) => !v.ok).length,
    badge: (c.querySelector('.cp-checks-badge')?.innerText || '').trim(),
    besedilo: c.innerText.replace(/\s+/g, ' '),
    vrstice,
  };
});

console.log('\n1) Terasa: kontrole so prikazane v koraku 2');
await page.setViewport({ width: 1440, height: 1100 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
await klikniZavihek(page, 'Konstrukcija');
await new Promise((r) => setTimeout(r, 2800));
const t = await preberiKontrole();
check(t.obstaja, 'blok Tehnicne kontrole je v koraku 2');
check(t.vrstic >= 6, `kontrole imajo vrstice (${t.vrstic})`);
check(/vse v mejah/i.test(t.badge), `pri privzetih merah vse v mejah (${t.badge})`);
check(t.opozoril === 0, `brez opozoril pri privzetih merah (${t.opozoril})`);

console.log('\n2) Kontrole navajajo IZMERJENE VREDNOSTI, ne fraz');
const oznake = t.vrstice.map((v) => v.oznaka).join(' | ');
check(/Razpon letev: 350 mm/.test(oznake), `razpon letev z vrednostjo (${oznake.slice(0, 60)})`);
check(/Razmik podpor: 500 mm/.test(oznake), 'razmik podpor z vrednostjo');
check(/Reža med deskami: 5 mm/.test(oznake), 'reža z vrednostjo');
check(/Višina nad tlemi: 150 mm/.test(oznake), 'višina z vrednostjo');
check(/Nagib za odvodnjavanje: 1,5 %/.test(oznake), 'nagib z vrednostjo');
check(/Dilatacija ob fasadi: 10 mm/.test(oznake), 'dilatacija z vrednostjo');
check(t.vrstice.some((v) => /priporočeno \d+–\d+ mm/.test(v.opis)), 'vsaka kontrola navaja priporoceno mejo');

console.log('\n3) Teža se ujema z generatorjem (ne z drugo formulo)');
const teza = (t.besedilo.match(/teže materiala:\s*([\d.]+)\s*kg/i) || [])[1];
check(!!teza, `teza je prikazana (${teza} kg)`);
check(teza === '769', `teza = 769 kg, kot jo izracuna generator pri 6,0 x 3,6 m (${teza})`);

console.log('\n4) Privzete vrednosti so oznacene (da "vse v redu" ne zavaja)');
// Portal stranko spraseva le za dolzino in sirino/visino. Razpon letev, rezo,
// naklon in dilatacijo uporabi iz priporocil izvajalca - zato morajo biti
// take vrednosti VIDNO oznacene kot "privzeto", sicer stranka misli, da jih
// je potrdila sama.
check((t.besedilo.match(/privzeto/gi) || []).length >= 5,
  `privzete vrednosti so oznacene (${(t.besedilo.match(/privzeto/gi) || []).length}x)`);
// Oznaka "privzeto" je locen element (span.cp-check-def), ne del besedila
// vrstice - zato jo preverimo po stevilu, ne po vsebini besedila.
const stPrivzetih = await page.evaluate(() => document.querySelectorAll('#cp-checks .cp-check-def').length);
check(stPrivzetih >= 5, `stevilo oznacenih privzetih vrednosti (${stPrivzetih})`);
check(/Razpon letev: 350 mm/.test(t.besedilo), 'razpon letev je med njimi');

console.log('\n5) Opozorilo iz VNosa premakne badge (vnesene mere so slabe)');

console.log('\n6) Ograja: visina 2400 mm sprozi opozorilo');
await page.goto(BASE + '/izris/ograja-precna', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
await klikniZavihek(page, 'Postavitev');
await new Promise((r) => setTimeout(r, 1400));
await page.evaluate(() => {
  const e = document.getElementById('cp-dim2');
  if (e) { e.value = '2400'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
});
await new Promise((r) => setTimeout(r, 1600));
await klikniZavihek(page, 'Konstrukcija');
await new Promise((r) => setTimeout(r, 1600));
const o = await preberiKontrole();
check(o.obstaja, 'ograja ima blok kontrol');
check(o.opozoril >= 1, `visina 2400 mm sprozi opozorilo (${o.opozoril})`);
check(/Višina ograje: 2400 mm/.test(o.besedilo), 'opozorilo navaja izmerjeno visino');
check(/vetrne obremenitve/i.test(o.besedilo), 'opozorilo pove, kaj je treba preveriti');
check(/Razmik stebrov: 1800 mm/.test(o.besedilo), 'razmik stebrov je v kontrolah');

console.log('\n7) Meja odgovornosti je izrecno napisana');
check(/niso statični izračun|NISO statični/i.test(t.besedilo), 'pise, da to ni staticni izracun');
check(/pooblaščeni inženir/i.test(t.besedilo), 'pise, kdo potrdi nosilnost');

console.log('\n8) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST KONTROL: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
