// FAZA V5 - spodnja vrstica s povzetkom.
//
// Namizna razlicica mora biti ves cas vidna in kazati TISTO konstrukcijo,
// ki jo stranka ureja. Mobilna ze obstaja - tu preverimo, da se ne
// prikazeta obe hkrati (podvojen CTA) in da namizna ne prekrije vsebine.
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { zagotoviStreznik, odpriKonfigurator, klikniZavihek } from './pomocnik.mjs';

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
await page.setViewport({ width: 1440, height: 1000 });
await odpriKonfigurator(page, BASE);

console.log('\n1) Namizna vrstica je prikazana in lepljena');
const a = await page.evaluate(() => {
  const d = document.querySelector('.cp-deskbar');
  if (!d) return { obstaja: false };
  const s = getComputedStyle(d);
  return {
    obstaja: true, display: s.display, position: s.position,
    naDnu: Math.abs(d.getBoundingClientRect().bottom - window.innerHeight) < 2,
    meta: d.querySelector('.cp-deskbar-meta')?.innerText.replace(/\s+/g, ' ').trim() || '',
    gumb: d.querySelector('.cp-deskbar-actions .btn')?.innerText.trim() || '',
  };
});
check(a.obstaja, 'namizna vrstica je v DOM');
check(a.display === 'flex', `prikazana na 1440 px (display: ${a.display})`);
check(a.position === 'fixed', 'lepljena na dnu (position: fixed)');
check(a.naDnu, 'res na dnu okna');
// SPREMEMBA (privzete mere): vrstica ob odprtju ni vec prazna - model zivi od
// prve sekunde. Namesto praznine mora povedati, da so mere PREDLAGANE, sicer
// bi stranka mislila, da je Roksal ze izmeril njen objekt.
check(/predlagane mere/i.test(a.meta), `pove, da so mere predlagane, ne izmerjene (${a.meta.slice(0, 60)})`);
check(!/Mere še niso vnešene/i.test(a.meta), 'ne trdi vec, da mer ni (model je ze izracunan)');
check(/Naprej/i.test(a.gumb), `gumb za naprej (${a.gumb})`);

console.log('\n2) Po vnosu mer kaze prave stevilke');
await klikniZavihek(page, 'Mere');
await new Promise((r) => setTimeout(r, 900));
await page.evaluate(() => {
  const set = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  set('cp-len', 6000); set('cp-dim2', 3600);
});
await new Promise((r) => setTimeout(r, 1600));
const c = await page.evaluate(() => {
  const d = document.querySelector('.cp-deskbar');
  return {
    meta: d?.querySelector('.cp-deskbar-meta')?.innerText.replace(/\s+/g, ' ').trim() || '',
    korak: d?.querySelector('.cp-deskbar-step')?.innerText.trim() || '',
  };
});
check(/21,6 m²/.test(c.meta), `povrsina 21,6 m2 (${c.meta.slice(0, 30)})`);
check(/6,00 m × 3,60 m/.test(c.meta), 'mere 6,00 x 3,60 m');
check(/48 kos/.test(c.meta), 'stevilo desk 48 kos');
check(/Korak 3 \/ 4/.test(c.korak), `korak 3/4 (${c.korak})`);

console.log('\n3) Gumb premakne na naslednji korak');
await page.evaluate(() => document.getElementById('cp-deskbar-next')?.click());
await new Promise((r) => setTimeout(r, 1400));
const d2 = await page.evaluate(() => ({
  aktiven: document.querySelector('.cp-stepper-btn.active')?.innerText.replace(/\s+/g, ' ') || '',
  bar: document.querySelector('.cp-deskbar-step')?.innerText.trim() || '',
}));
check(/Povpra|4/.test(d2.aktiven), `zavihek napredoval (${d2.aktiven.slice(0, 16)})`);
check(/Korak 4 \/ 4/.test(d2.bar), `vrstica sledi koraku (${d2.bar})`);

console.log('\n4) Mobilno: samo ena vrstica (ne obe hkrati)');
await page.setViewport({ width: 390, height: 844 });
await new Promise((r) => setTimeout(r, 800));
const m = await page.evaluate(() => ({
  deskbar: getComputedStyle(document.querySelector('.cp-deskbar')).display,
  mobilna: getComputedStyle(document.querySelector('.cp-mobile-sticky-config')).display,
  preliva: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
}));
check(m.deskbar === 'none', `namizna skrita na 390 px (${m.deskbar})`);
check(m.mobilna !== 'none', `mobilna vidna (${m.mobilna})`);
check(!m.preliva, 'brez vodoravnega preliva na 390 px');

console.log('\n5) Vsebina ni prekrita na dnu');
await page.setViewport({ width: 1440, height: 1000 });
await new Promise((r) => setTimeout(r, 700));
const ov = await page.evaluate(() => {
  const d = document.querySelector('.cp-deskbar');
  const body = document.querySelector('.cp-body');
  return { padding: parseFloat(getComputedStyle(body || document.body).paddingBottom) || 0, visina: d.getBoundingClientRect().height };
});
check(ov.padding >= ov.visina - 4, `spodnji odmik (${Math.round(ov.padding)} px) pokrije vrstico (${Math.round(ov.visina)} px)`);

console.log('\n6) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST SPODNJE VRSTICE: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
