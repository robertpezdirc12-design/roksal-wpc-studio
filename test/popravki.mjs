// POPRAVKI IZ ZIVEGA PREGLEDA (390 px + pogled Celo + privzete mere).
//
// Vsaka kontrola ustreza konkretni napaki, ki jo je stranka videla v zivo.
// Brez meritve bi jih bilo nemogoce dokazati - zato so tu stevilke.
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
const consoleErrs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const text = String(msg.text() || '').slice(0, 220);
  if (/favicon\.ico/i.test(text) && /404|Failed to load resource/i.test(text)) return;
  consoleErrs.push(text);
});

console.log('\n1) Takoj ziv model: privzete mere ob odprtju');
await page.setViewport({ width: 1440, height: 1000 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2000));
const zacetek = await page.evaluate(() => ({
  kpi: document.getElementById('cp-kpis')?.innerText.replace(/\s+/g, ' ').trim() || '',
  bar: document.querySelector('.cp-deskbar-meta')?.innerText.replace(/\s+/g, ' ').trim() || '',
}));
check(/21,6 m²/.test(zacetek.kpi), `povrsina izracunana takoj (${zacetek.kpi.slice(0, 28)})`);
check(/48 kos/.test(zacetek.kpi), 'stevilo desk takoj');
check(/6,00 m × 3,60 m/.test(zacetek.bar), 'spodnja vrstica ni prazna');

console.log('\n2) Privzete mere so oznacene kot predlagane, ne vsiljene');
await klikniZavihek(page, 'Mere');
await new Promise((r) => setTimeout(r, 1200));
const op = await page.evaluate(() => {
  const n = document.getElementById('cp-suggested-note');
  return {
    obstaja: !!n, vidno: n ? getComputedStyle(n).display !== 'none' : false,
    besedilo: n ? n.innerText.replace(/\s+/g, ' ').trim() : '',
    len: document.getElementById('cp-len')?.value,
    dim: document.getElementById('cp-dim2')?.value,
    range: document.getElementById('cp-len-range')?.value,
  };
});
check(op.obstaja && op.vidno, 'opomba "Predlagane mere" je prikazana');
check(/predlagane mere niso izmera/i.test(op.besedilo), 'opomba pove, da to ni izmera na objektu');
check(op.len === '6000' && op.dim === '3600', `polji imata privzeti vrednosti (${op.len}/${op.dim})`);
check(op.range === op.len, 'drsnik je sinhroniziran s poljem');

console.log('\n3) Oznaka mere se ne prelomi v dve vrstici');
const hint = await page.evaluate(() => [...document.querySelectorAll('.cp-m-hint')].map((e) => {
  const b = e.getBoundingClientRect();
  return { t: e.textContent.trim(), vrstic: b.height > 18 ? 2 : 1 };
}));
check(hint.length >= 2, `najdene vsaj 2 oznaki (${hint.length})`);
check(hint.every((h) => h.vrstic === 1), `vse v eni vrstici (${hint.map((h) => h.t).join(', ')})`);

console.log('\n4) Pogled Celo: oznaka visine ni odrezana');
await page.evaluate(() => document.querySelector('[data-cp-viewmode="celo"]')?.click());
await new Promise((r) => setTimeout(r, 1200));
const celo = await page.evaluate(() => {
  const svg = document.querySelector('.cp-preview-svg svg');
  if (!svg) return { svg: false };
  return {
    svg: true,
    tekst: [...svg.querySelectorAll('text')].map((t) => {
      const b = t.getBBox();
      return { t: t.textContent.trim(), x: Math.round(b.x), desno: Math.round(b.x + b.width) };
    }),
  };
});
check(celo.svg, 'celo je izrisano');
check(!celo.tekst.some((x) => x.x < 0), `nic ne sega levo iz slike (${celo.tekst.map((x) => x.x).join(',')})`);
check(!celo.tekst.some((x) => x.desno > 400), 'nic ne sega desno iz slike');

console.log('\n5) 390 px: nic ne preliva, kategorije niso podvojene');
await page.setViewport({ width: 390, height: 844 });
await new Promise((r) => setTimeout(r, 1000));
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 1800));
const mob = await page.evaluate(() => {
  const W = 390;
  const prek = [];
  document.querySelectorAll('.cp-header *, .cp-stepper-btn, .cp-cats-block *').forEach((e) => {
    const b = e.getBoundingClientRect();
    if (b.width > 2 && (b.right > W + 1 || b.left < -1)) prek.push({ t: (e.innerText || '').trim().slice(0, 18), r: Math.round(b.right) });
  });
  return {
    dok: document.documentElement.scrollWidth,
    preliva: document.documentElement.scrollWidth > W + 2,
    prek: prek.slice(0, 6),
    stepper: [...document.querySelectorAll('.cp-stepper-btn')].map((e) => { const b = e.getBoundingClientRect(); return { t: e.innerText.replace(/\s+/g, ' ').slice(0, 12), r: Math.round(b.right) }; }),
    rail: getComputedStyle(document.querySelector('.cp-rail')).display,
    cats: getComputedStyle(document.querySelector('.cp-cats-block')).display,
  };
});
check(!mob.preliva, `stran brez preliva (sirina ${mob.dok})`);
check(mob.prek.length === 0, `nic ne sega cez zaslon${mob.prek.length ? ': ' + JSON.stringify(mob.prek) : ''}`);
check(mob.stepper.length === 4 && mob.stepper.every((s) => s.r <= 391), `vsi 4 zavihki znotraj 390 px (${mob.stepper.map((s) => s.r).join(',')})`);
check(mob.rail === 'none', 'levi trak skrit na telefonu (ni podvajanja)');
check(mob.cats === 'block', 'izbira kategorije vidna na telefonu');

console.log('\n6) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);
const csp = consoleErrs.filter((x) => /Content Security Policy|Refused to|CSP/i.test(x));
check(csp.length === 0, `brez CSP napak (${csp.length})${csp.length ? ': ' + csp[0] : ''}`);
check(consoleErrs.length === 0, `brez konzolnih napak (${consoleErrs.length})${consoleErrs.length ? ': ' + consoleErrs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST POPRAVKOV: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
