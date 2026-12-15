// FAZA V4 - preklop pogledov: 3D · Tloris · Celo · Stran.
//
// Preverja, da vsak pogled uposteva DEJANSKE mere (ne okrasne slike) in da
// so kote pravilne. Terasa 6,00 x 3,60 m: tloris mora pokazati 6,00 in
// 3,60, celo dolzino 6,00 in globino 3,60 (NE visino 3,60 - globina ni
// visina), stran globino 3,60.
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

console.log('\n1) Zavihki pogledov (3D za ograje IN terase)');
const z = await page.evaluate(() => [...document.querySelectorAll('[data-cp-viewmode]')].map((b) => b.innerText.trim()));
// OD 2026-12-14 je 3D na voljo tudi za terase: model se gradi z deckGeometry,
// istim generatorjem kot kosovnica (48 desk / 17 letev / 136 podnozij pri
// 6,0 x 3,6 m). Prej je test pravilno zahteval, da 3D za teraso NI ponujen -
// takrat ga res ni bilo. Zdaj je, zato test zahteva, da JE.
check(z.length === 4, `terasa: stirje zavihki (${z.length})`);
check(z.includes('Tloris') && z.includes('Čelo') && z.includes('Stran'), `oznake: ${z.join(' · ')}`);
check(z.includes('3D'), 'terasa: 3D je ponujen (model iz deckGeometry)');
// Ograja mora imeti 3D.
await odpriKonfigurator(page, BASE, '/izris/ograja-precna');
const zf = await page.evaluate(() => [...document.querySelectorAll('[data-cp-viewmode]')].map((b) => b.innerText.trim()));
check(zf.includes('3D'), `ograja: 3D je na voljo (${zf.join(' · ')})`);
// Nazaj na teraso za preostale meritve.
await odpriKonfigurator(page, BASE);

console.log('\n2) Mere so vnesene');
await klikniZavihek(page, 'Mere');
await new Promise((r) => setTimeout(r, 900));
await page.evaluate(() => {
  const set = (id, v) => { const e = document.getElementById(id); if (e) { e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  set('cp-len', 6000); set('cp-dim2', 3600);
});
await new Promise((r) => setTimeout(r, 1700));

console.log('\n3) Tloris: koti 6,00 x 3,60 m in stevilo vrst');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="tloris"]')?.click());
await new Promise((r) => setTimeout(r, 1200));
const tl = await page.evaluate(() => {
  const svg = document.querySelector('.cp-preview-svg svg');
  if (!svg) return { svg: false };
  return { svg: true, label: svg.getAttribute('aria-label') || '', txt: [...svg.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean) };
});
check(tl.svg, 'tloris je izrisan');
check(/Tloris/i.test(tl.label), `opis pove "Tloris" (${tl.label})`);
check(tl.txt.includes('6,00 m'), 'kota dolzine 6,00 m');
check(tl.txt.includes('3,60 m'), 'kota sirine 3,60 m');
check(tl.txt.some((t) => /\d+ vrst × \d+ mm/.test(t)), `stevilo vrst (${tl.txt.find((t) => /vrst/.test(t)) || '—'})`);

console.log('\n4) Celo: dolzina 6,00, globina 3,60 (ne visina 3,60)');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="celo"]')?.click());
await new Promise((r) => setTimeout(r, 1200));
const ce = await page.evaluate(() => {
  const svg = document.querySelector('.cp-preview-svg svg');
  if (!svg) return { svg: false };
  return { svg: true, label: svg.getAttribute('aria-label') || '', txt: [...svg.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean) };
});
check(ce.svg, 'celo je izrisano');
check(/celni/i.test(ce.label), `opis pove "celni" (${ce.label.slice(0, 50)})`);
check(/globina 3,60 m/i.test(ce.label), 'globina je oznacena kot globina, ne visina');
check(ce.txt.includes('6,00 m'), 'dolzina 6,00 m');
// Globina se ne sme prikazati kot visina - zato nizka konstrukcija.
check(ce.txt.some((t) => /konstr\./i.test(t)), `visina je oznacena kot konstrukcija (${ce.txt.find((t) => /konstr/.test(t)) || '—'})`);

console.log('\n5) Stran: globina 3,60 m');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="stran"]')?.click());
await new Promise((r) => setTimeout(r, 1200));
const st = await page.evaluate(() => {
  const svg = document.querySelector('.cp-preview-svg svg');
  if (!svg) return { svg: false };
  return { svg: true, label: svg.getAttribute('aria-label') || '', txt: [...svg.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean) };
});
check(st.svg, 'stran je izrisan');
check(/globina 3,60 m/i.test(st.label), `opis pove globino (${st.label.slice(0, 45)})`);
check(st.txt.includes('3,60 m'), 'kota globine 3,60 m');

console.log('\n6) Preklop nazaj na tloris ohrani mere');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="tloris"]')?.click());
await new Promise((r) => setTimeout(r, 1200));
const tl2 = await page.evaluate(() => {
  const svg = document.querySelector('.cp-preview-svg svg');
  return svg ? [...svg.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean) : [];
});
check(tl2.includes('6,00 m') && tl2.includes('3,60 m'), 'mere ostanejo po preklopu');

console.log('\n6b) Drsnik Stranica C: vrednost ne skoci nazaj ob preklopu pogleda');
{
  // U-oblika: drsnik C premaknemo (dogodek 'input', brez 'change'/blur), nato
  // takoj kliknemo drug pogled. Pred popravkom se je vrednost izgubila, ker
  // se prekreslitev bere iz stanja (_cpState), polje pa je imelo novo vrednost.
  await page.evaluate(() => document.querySelector('[data-cp-viewmode="tloris"]')?.click());
  await new Promise((r) => setTimeout(r, 900));
  await page.evaluate(() => document.querySelector('[data-cp-shape="U"]')?.click());
  await new Promise((r) => setTimeout(r, 1100));
  const prej = await page.evaluate(() => {
    const c = document.getElementById('cp-side-c');
    const r = document.getElementById('cp-side-c-range');
    if (c) { c.value = '2100'; c.dispatchEvent(new Event('input', { bubbles: true })); }
    if (r) { r.value = '2100'; r.dispatchEvent(new Event('input', { bubbles: true })); }
    return { c: c?.value || '', r: r?.value || '' };
  });
  await new Promise((r) => setTimeout(r, 250));
  // Preklop pogleda (pred popravkom je tu vrednost padla na staro/prazno).
  await page.evaluate(() => document.querySelector('[data-cp-viewmode="celo"]')?.click());
  await new Promise((r) => setTimeout(r, 1100));
  const poCelu = await page.evaluate(() => ({
    c: document.getElementById('cp-side-c')?.value || '',
    r: document.getElementById('cp-side-c-range')?.value || '',
  }));
  await page.evaluate(() => document.querySelector('[data-cp-viewmode="tloris"]')?.click());
  await new Promise((r) => setTimeout(r, 1100));
  const poTlorisu = await page.evaluate(() => ({
    c: document.getElementById('cp-side-c')?.value || '',
    r: document.getElementById('cp-side-c-range')?.value || '',
    svg: !!document.querySelector('.cp-preview-svg svg'),
    txt: [...document.querySelectorAll('.cp-preview-svg svg text')].map((t) => t.textContent.trim()).join(' '),
  }));
  check(prej.c === '2100' && prej.r === '2100', `drsnik C nastavljen na 2100 pred preklopom (${prej.c}/${prej.r})`);
  check(poCelu.c === '2100', `Stranica C ostane 2100 po preklopu na Celo (${poCelu.c})`);
  check(poCelu.r === '2100', `drsnik C ostane 2100 po preklopu na Celo (${poCelu.r})`);
  check(poTlorisu.c === '2100' && poTlorisu.r === '2100', `Stranica C in drsnik ostaneta 2100 po vrnitvi na Tloris (${poTlorisu.c}/${poTlorisu.r})`);
  check(poTlorisu.svg && /U-oblika/.test(poTlorisu.txt), 'tloris U-oblika se izrise z novo vrednostjo');
}

console.log('\n7) Mobilno 390 px');
await page.setViewport({ width: 390, height: 844 });
await new Promise((r) => setTimeout(r, 900));
const mo = await page.evaluate(() => {
  const svg = document.querySelector('.cp-preview-svg svg');
  return { svg: !!svg, preliva: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    gumbiVidni: [...document.querySelectorAll('[data-cp-viewmode]')].filter((b) => b.offsetWidth > 0).length };
});
check(mo.svg, 'pogled ostane viden na 390 px');
check(!mo.preliva, 'brez vodoravnega preliva');
check(mo.gumbiVidni === 4, `vsi stirje zavihki vidni na telefonu (${mo.gumbiVidni})`);

console.log('\n8) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST POGLEDOV: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
