// Celoviti posnetki vmesnika za vizualni pregled (namizje, temna tema, nove funkcije).
// Uporaba: node screenshot.mjs [izhodni imenik] [naslov]
import puppeteer from 'puppeteer';
import { mkdirSync } from 'fs';

const OUT = process.argv[2] || 'test/visual/ui';
const BASE = process.argv[3] || 'http://localhost:8000';
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 950 });
await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise(r => setTimeout(r, 1300));

const click = (sel) => page.evaluate((s) => document.querySelector(s)?.click(), sel);
const shot = async (name, fn) => {
  try { if (fn) { await fn(); await new Promise(r => setTimeout(r, 450)); } } catch (e) { console.log('  (korak)', name, String(e).slice(0, 60)); }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('  ✓', name + '.png');
};

// 1) generator ograje z dokaznim panelom
await shot('01-generator-dokazi');
// 2) dokazni panel od blizu (izrez pod povzetkom)
await shot('02-dokazni-panel', async () => {
  await page.evaluate(() => document.querySelector('.bsub[data-b="stairs"]').click());
});
// 3) SOMA pomočnik (vizija + klepet)
await shot('03-pomocnik', async () => {
  await click('#soma-fab');
  await page.evaluate(() => {
    const i = document.getElementById('soma-text');
    i.value = 'naredi ograjo 8 m, visoko 1800 mm';
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
});
// 4) izrazi v poljih (toast)
await shot('04-izraz', async () => {
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const h = document.getElementById('wf-height');
    h.value = '2*900';
    h.dispatchEvent(new Event('change', { bubbles: true }));
  });
});
// 5) risalnik
await shot('05-risalnik', async () => click('.tab-btn[data-tab="draw"]'));
// 6) 3D
await shot('06-3d', async () => click('.tab-btn[data-tab="model"]'));
// 7) kosovnica
await shot('07-kosovnica', async () => {
  await click('.tab-btn[data-tab="out"]');
  await page.evaluate(() => document.querySelector('.osub[data-o="bom"]').click());
});
// 8) kontrola
await shot('08-kontrola', async () => page.evaluate(() => document.querySelector('.osub[data-o="qc"]').click()));
// 9) dokumentacija
await shot('09-dokumentacija', async () => page.evaluate(() => document.querySelector('.osub[data-o="doc"]').click()));
// 10) delavnica
await shot('10-delavnica', async () => page.evaluate(() => document.querySelector('.osub[data-o="ws"]').click()));
// 11) pisarna
await shot('11-pisarna', async () => click('.tab-btn[data-tab="office"]'));
// 12) ukazna paleta
await shot('12-paleta', async () => {
  await page.keyboard.down('Control'); await page.keyboard.press('KeyK'); await page.keyboard.up('Control');
  await page.type('#pal-input', 'risbe');
});
// 13) TEMNA TEMA – generator
await shot('13-temno-generator', async () => {
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('roksal-settings-v1') || '{}');
    localStorage.setItem('roksal-settings-v1', JSON.stringify({ ...s, theme: 'dark' }));
  });
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 1200));
});
// 14) temno – 3D in pomočnik
await shot('14-temno-3d', async () => click('.tab-btn[data-tab="model"]'));
await shot('15-temno-pomocnik', async () => click('#soma-fab'));
// 16) mobilno (svetlo)
await shot('16-mobilno', async () => {
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('roksal-settings-v1') || '{}');
    localStorage.setItem('roksal-settings-v1', JSON.stringify({ ...s, theme: 'light' }));
  });
  await page.setViewport({ width: 420, height: 880 });
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 1100));
});

await browser.close();
console.log('Konec. Posnetki v', OUT + '/');
