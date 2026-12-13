// TEST DRSNIKOV ZA MERE (FAZA V3)
//
// NAMEN: preveri, da so drsniki pod merilnimi polji res povezani z njimi
// v OBE smeri in da tipkovnica dela, kar obljublja oznaka "↑↓ 50 mm · Shift ×10".
//
// ZAKAJ POSEBNI TEST: med izdelavo se je izkazalo, da brskalnik Shift+↑↓
// NE pomnozi sam. Brez merjenja bi oznaka na zaslonu lagala. Ta test to
// preveri v dejanskem brskalniku (puppeteer), ne le v kodi.
//
// Zagon: node test/drsniki.mjs [naslov]
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { zagotoviStreznik, odpriKonfigurator, klikniZavihek, pregledStrani } from './_streznik.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const { base: BASE, ustavi } = await zagotoviStreznik(process.argv[2]);
const ok = (c, m) => { if (c) { console.log('  ✓', m); return 1; } console.log('  ✗', m); return 0; };
let checks = 0, failed = 0;
globalThis.__neuspele = [];
const check = (c, m) => { const r = ok(c, m); checks++; if (!r) { failed++; globalThis.__neuspele.push(m); } };

// Zagon streznika je v _streznik.mjs (skupni modul) - tu ga ne podvajamo.

const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || await chromium.executablePath(),
  headless: true, args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'], protocolTimeout: 300000,
});
const page = await browser.newPage();
const napake = [];
page.on('pageerror', (e) => napake.push(String(e).slice(0, 100)));
await page.setViewport({ width: 1440, height: 900 });
// Cakanje na element, ne fiksni sleep: v pocasnem CI se JS lahko se ni izvedel
// in bi kliknil v prazno (od tod undefined v vseh nadaljnjih kontrola).
const pred = await pregledStrani(BASE);
console.log('DIAGNOSTIKA strani:', JSON.stringify(pred));
await odpriKonfigurator(page, BASE);

// Merilna polja so v zavihku "Mere" (korak 3) - tam so tudi drsniki.
await klikniZavihek(page, 'Mere');

const stanje = () => page.evaluate(() => ({
  drsnik: document.getElementById('cp-len-range')?.value,
  polje: document.getElementById('cp-len')?.value,
}));

console.log('1) Drsniki obstajajo in imajo smiselne meje');
{
  const r = await page.evaluate(() => {
    const rs = [...document.querySelectorAll('.cp-range-input')];
    return rs.map((x) => ({ id: x.id, min: +x.min, max: +x.max, step: +x.step, tab: x.getAttribute('tabindex') }));
  });
  check(r.length >= 3, `izrisanih ${r.length} drsnikov (dolzina, stranica B, višina)`);
  check(r.every((x) => x.step === 50), 'vsi drsniki imajo korak 50 mm');
  // Drsnik ne sme ujeti fokusa pred poljem - polje je za natancen vnos.
  check(r.every((x) => x.tab === '-1'), 'drsniki so tabindex=-1 (tipkovnica gre najprej na polje)');
  check(r.every((x) => x.min === 300), 'spodnja meja je 300 mm (pod tem ni konstrukcije)');
}

console.log('2) Drsnik -> polje');
{
  await page.evaluate(() => { const r = document.getElementById('cp-len-range'); r.value = '6000'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await new Promise(r => setTimeout(r, 400));
  const s = await stanje();
  check(s.polje === '6000', `vlecenje drsnika vpise v polje (${s.polje})`);
}

console.log('3) Polje -> drsnik (tudi izven obsega drsnika)');
{
  await page.evaluate(() => { const f = document.getElementById('cp-len'); f.value = '25000'; f.dispatchEvent(new Event('input', { bubbles: true })); });
  await new Promise(r => setTimeout(r, 350));
  const s = await page.evaluate(() => ({ d: document.getElementById('cp-len-range').value, izven: document.getElementById('cp-len-range').hasAttribute('data-cp-out-of-range') }));
  check(s.d === '20000', `drsnik se ustavi na svojem maksimumu (${s.d}, polje 25000)`);
  check(s.izven, 'drsnik je oznacen, da je vrednost izven njegovega obsega');
}

console.log('4) Tipkovnica: ↑↓ = 50 mm, Shift+↑↓ = 500 mm');
{
  await page.evaluate(() => { const r = document.getElementById('cp-len-range'); r.value = '5000'; r.dispatchEvent(new Event('input', { bubbles: true })); r.focus(); });
  await new Promise(r => setTimeout(r, 250));
  // Preveri, da smo se vedno na zavihku "Mere" - sicer polja ni v DOM in
  // bi test dobil undefined (kar se je zgodilo v prvem poskusu).
  const naMere = await page.evaluate(() => !!document.getElementById('cp-len-range'));
  check(naMere, 'polje in drsnik sta se vedno v DOM pred tipkovnico');
  const zacetek = (await stanje()).drsnik;
  check(zacetek === '5000', `izhodisce je 5000 (${zacetek})`);
  await page.keyboard.press('ArrowUp');
  await new Promise(r => setTimeout(r, 180));
  const poEnem = await stanje();
  check(+poEnem.drsnik - +zacetek === 50, `↑ doda 50 mm (${zacetek} -> ${poEnem.d})`);
  check(poEnem.polje === poEnem.drsnik, 'polje in drsnik ostaneta sinhronizirana');

  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowUp'); await page.keyboard.up('Shift');
  await new Promise(r => setTimeout(r, 220));
  const poShift = await stanje();
  check(+poShift.drsnik - +poEnem.drsnik === 500, `Shift+↑ doda 500 mm (${poEnem.drsnik} -> ${poShift.drsnik})`);

  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Shift');
  await new Promise(r => setTimeout(r, 220));
  const nazaj = await stanje();
  check(+poShift.drsnik - +nazaj.drsnik === 500, `Shift+↓ odvzame 500 mm (${poShift.drsnik} -> ${nazaj.drsnik})`);
}

console.log('5) Oznaka na zaslonu se ujema z dejanskim vedenjem');
{
  const hint = await page.evaluate(() => document.querySelector('.cp-range-hint')?.textContent || '');
  check(/50 mm/.test(hint) && /Shift/.test(hint), `oznaka obstaja in omenja korak ("${hint.trim()}")`);
  check(napake.length === 0, `brez JS napak (${napake.length})`);
}

await browser.close();
console.log(`\n${failed ? `NAPAKE: ${failed} / ${checks} kontrol` : `TEST DRSNIKOV: vseh ${checks} kontrol uspesnih.`}`);
// Anotacija za GitHub Actions: ::error:: gre v zavihkek 'Annotations' tudi,
// ko dnevnik teka ni dostopen. Brez tega vzrok padca v CI ni viden.
if (failed) {
  const neuspele = [];
  console.error('NEUSPELE:', failed, 'od', checks);
  console.error('::error::Drsniki: ' + failed + ' od ' + checks + ' kontrol ni uspelo');
}
if (typeof globalThis.__neuspele === 'object' && globalThis.__neuspele.length) {
  console.error('::error::Podrobnosti: ' + globalThis.__neuspele.join(' | ').slice(0, 800));
}
process.exit(failed ? 1 : 0);
