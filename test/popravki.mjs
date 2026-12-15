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

console.log('\n6) /izris/stopnice: ena aktivna postavka, polja pod napisi');
await page.setViewport({ width: 1400, height: 900 });
await page.goto(BASE + '/izris/stopnice', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('#cp-stairs-form', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 1200));
const stairs = await page.evaluate(() => {
  const active = [...document.querySelectorAll('.cp-rail-item.active')].map((a) => a.textContent.replace(/\s+/g, ' ').trim());
  const phone = document.querySelector('.cp-top-phone')?.textContent.replace(/\s+/g, ' ').trim() || '';
  const fields = [...document.querySelectorAll('#cp-stairs-form label.cp-stairs-field')].map((l) => {
    const cs = getComputedStyle(l);
    const input = l.querySelector('input,select,textarea');
    const lr = l.getBoundingClientRect();
    const ir = input ? input.getBoundingClientRect() : null;
    return { text: l.textContent.replace(/\s+/g, ' ').trim().slice(0, 30), dir: cs.flexDirection, stacked: ir ? ir.top >= lr.top - 2 && ir.width > 100 : false };
  });
  const note = fields.find((f) => /Opomba/i.test(f.text));
  return { active, phone, fields, note };
});
check(stairs.active.length === 1, `le ena aktivna postavka v meniju (${stairs.active.join(' | ')})`);
check(stairs.active[0] && /Stopnice/i.test(stairs.active[0]), `aktivna je Stopnice (${stairs.active[0] || ''})`);
check(/064 123 030/.test(stairs.phone), `glava kaže 064 123 030 (${stairs.phone})`);
check(stairs.fields.length >= 4, `najdena polja stopnic (${stairs.fields.length})`);
check(stairs.fields.every((f) => f.dir === 'column'), `vsa polja so v stolpcu (${stairs.fields.map((f) => f.dir).join(',')})`);
check(!!stairs.note && stairs.note.stacked, `Opomba je pod napisom (stacked=${stairs.note?.stacked})`);

// Barva oznak stopnic mora biti tematska (var(--v2-ink-2)), da je berljiva v temnem načinu.
const stairsLabelColor = await page.evaluate(() => getComputedStyle(document.querySelector('#cp-stairs-form label.cp-stairs-field')).color);
check(/^rgb\(/.test(stairsLabelColor) && stairsLabelColor !== 'rgb(51, 65, 85)', `stopnice: barva oznak ni več trda #334155 (${stairsLabelColor})`);

// Živ preračun in stranski prerez: ob vpisu se takoj izračuna višina stopnice, globina in izriše SVG.
const stairsCalc0 = await page.evaluate(() => {
  const set = (id, v) => { const e = document.getElementById(id); if (!e) return; e.value = v; e.dispatchEvent(new Event('input',{bubbles:true})); };
  set('cp-stairs-width', '1200');
  set('cp-stairs-count', '5');
  set('cp-stairs-height', '900');
  return true;
});
check(stairsCalc0, 'stopnice: vnos mer izveden');
await new Promise((r) => setTimeout(r, 400));
const stairsCalc = await page.evaluate(() => ({
  riser: document.getElementById('cp-stairs-riser')?.textContent.trim() || '',
  riserCls: document.getElementById('cp-stairs-riser')?.className || '',
  riserNote: document.getElementById('cp-stairs-riser-note')?.textContent.trim() || '',
  depth: document.getElementById('cp-stairs-depth')?.textContent.trim() || '',
  svg: !!document.querySelector('#cp-stairs-section svg'),
  label: document.querySelector('#cp-stairs-section svg')?.getAttribute('aria-label') || '',
  texts: [...document.querySelectorAll('#cp-stairs-section svg text')].map((t) => t.textContent.trim()).join(' | '),
}));
check(/180,0 mm/.test(stairsCalc.riser), `stopnice: višina stopnice 900/5 = 180,0 mm (${stairsCalc.riser})`);
check(/is-ok/.test(stairsCalc.riserCls) && /razponu 150–200/.test(stairsCalc.riserNote), `stopnice: 180 mm je zelena oznaka v razponu (${stairsCalc.riserNote})`);
check(/261 mm/.test(stairsCalc.depth), `stopnice: priporočena globina 261 mm za polno desko 128 (${stairsCalc.depth})`);
check(stairsCalc.svg && /Stranski prerez/.test(stairsCalc.label), `stopnice: SVG stranski prerez je izrisan (${stairsCalc.label.slice(0, 50)})`);
check(/g = 261 mm/.test(stairsCalc.texts) && /h = 180,0 mm/.test(stairsCalc.texts), `stopnice: prerez izpiše h in g (${stairsCalc.texts.slice(0, 70)})`);

// Izven razpona: 1200/5 = 240 mm -> opozorilo (nad 200 mm).
await page.evaluate(() => { const e = document.getElementById('cp-stairs-height'); e.value = '1200'; e.dispatchEvent(new Event('input',{bubbles:true})); });
await new Promise((r) => setTimeout(r, 350));
const stairsHigh = await page.evaluate(() => ({
  cls: document.getElementById('cp-stairs-riser')?.className || '',
  txt: document.getElementById('cp-stairs-riser')?.textContent.trim() || '',
}));
check(/is-high/.test(stairsHigh.cls) && /240,0/.test(stairsHigh.txt), `stopnice: 240 mm opozori kot nad 200 mm (${stairsHigh.txt})`);
// Nazaj na 900 mm za preostale kontrole.
await page.evaluate(() => { const e = document.getElementById('cp-stairs-height'); e.value = '900'; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); });
await new Promise((r) => setTimeout(r, 300));

// Vnos se mora ohraniti ob validacijski napaki (ne sme se izprazniti).
await page.evaluate(() => {
  const set = (id, v) => { const e = document.getElementById(id); if (!e) return; e.value = v; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); };
  set('cp-stairs-width', '1200');
  set('cp-stairs-count', '5');
  set('cp-stairs-height', '900');
  set('cp-stairs-name', 'Janez Test');
  set('cp-stairs-phone', '040111222');
  set('cp-stairs-note', 'Moj testni opis');
});
await page.click('#cp-stairs-submit');
await new Promise((r) => setTimeout(r, 600));
const afterErr = await page.evaluate(() => ({
  err: document.getElementById('cp-stairs-err')?.textContent.trim() || '',
  width: document.getElementById('cp-stairs-width')?.value || '',
  count: document.getElementById('cp-stairs-count')?.value || '',
  height: document.getElementById('cp-stairs-height')?.value || '',
  name: document.getElementById('cp-stairs-name')?.value || '',
  phone: document.getElementById('cp-stairs-phone')?.value || '',
  note: document.getElementById('cp-stairs-note')?.value || '',
}));
check(/soglasje/i.test(afterErr.err), `stopnice: napaka soglasja prikazana (${afterErr.err.slice(0,50)})`);
check(afterErr.width === '1200' && afterErr.count === '5' && afterErr.height === '900', `stopnice: mere ostanejo po napaki (${afterErr.width}/${afterErr.count}/${afterErr.height})`);
check(afterErr.name === 'Janez Test' && afterErr.phone === '040111222', `stopnice: kontakt ostane po napaki (${afterErr.name}/${afterErr.phone})`);
check(afterErr.note === 'Moj testni opis', `stopnice: opomba ostane po napaki (${afterErr.note})`);

console.log('\n7) Druga konstrukcija v 3D: prikaže izbrano (ne prve)');
await page.setViewport({ width: 1400, height: 900 });
await page.goto(BASE + '/izris/terasa', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2400));
const deckCount = await page.evaluate(() => document.getElementById('cp-3d-count')?.textContent || '');
check(/kos desk/i.test(deckCount), `prva (terasa) 3D števec: deske (${deckCount.slice(0, 60)})`);
await page.evaluate(() => { for (const b of document.querySelectorAll('.cp-stepper-btn')) if (/Mere|Postavitev/i.test(b.textContent)) { b.click(); break; } });
await new Promise((r) => setTimeout(r, 900));
await page.evaluate(() => { const cb = document.getElementById('cp-second-enabled'); if (cb && !cb.checked) { cb.click(); } });
await new Promise((r) => setTimeout(r, 1000));
await page.evaluate(() => { const b = document.querySelector('[data-cp-construction="second"]'); if (b) b.click(); });
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => { document.querySelector('[data-cp-viewmode="3d"]')?.click(); });
await new Promise((r) => setTimeout(r, 3500));
const second = await page.evaluate(() => {
  const c = document.getElementById('cp-3d-canvas');
  let pixels = 0;
  if (c) { try { const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data; for (let i=0;i<d.length;i+=40){ if(d[i+3]>10) pixels++; } } catch(e) {} }
  return {
    count: document.getElementById('cp-3d-count')?.textContent || '',
    label: (document.querySelector('.cp-preview-card h2')?.textContent || '').replace(/\s+/g,' ').trim(),
    activeSecond: document.querySelector('[data-cp-construction="second"]')?.getAttribute('aria-expanded') || '',
    pixels,
    fallback: document.getElementById('cp-3d-fallback')?.style.display || '',
  };
});
check(!/kos desk/i.test(second.count), `druga konstrukcija v 3D ne kaže desk terase (${second.count.slice(0, 70)})`);
check(/Prečna ograja|ograja/i.test(second.label), `predogled kaže drugo konstrukcijo (${second.label})`);
check(second.activeSecond === 'true', `druga konstrukcija je aktivna (${second.activeSecond})`);
check(second.pixels > 1000, `3D platno druge konstrukcije je izrisano (${second.pixels} px)`);
check(second.fallback === 'none', '3D fallback ni prikazan');

console.log('\n8) Brez napak');
check(errs.length === 0, `brez JS napak (${errs.length})${errs.length ? ': ' + errs[0] : ''}`);
const csp = consoleErrs.filter((x) => /Content Security Policy|Refused to|CSP/i.test(x));
check(csp.length === 0, `brez CSP napak (${csp.length})${csp.length ? ': ' + csp[0] : ''}`);
check(consoleErrs.length === 0, `brez konzolnih napak (${consoleErrs.length})${consoleErrs.length ? ': ' + consoleErrs[0] : ''}`);

await b.close();
ustavi();
console.log(failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST POPRAVKOV: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
