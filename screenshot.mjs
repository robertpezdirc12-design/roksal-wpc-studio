// Posnetki vmesnika za vizualni pregled (puppeteer + lokalni strežnik).
// Uporaba: node screenshot.mjs [izhodni imenik]
import puppeteer from 'puppeteer';
import { mkdirSync } from 'fs';

const OUT = process.argv[2] || 'test/visual/ui';
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--force-device-scale-factor=1'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.goto('http://localhost:8000/', { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise(r => setTimeout(r, 1200));

const shot = async (name, fn) => {
  if (fn) { await fn(); await new Promise(r => setTimeout(r, 500)); }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('  ✓', name + '.png');
};

await shot('01-zacetek');
await shot('02-generator-ograja');
await shot('03-risalnik', async () => {
  await page.click('.tab-btn[data-tab="draw"]');
});
await shot('04-3d', async () => {
  await page.click('.tab-btn[data-tab="model"]');
});
await shot('05-kosovnica', async () => {
  await page.click('.tab-btn[data-tab="out"]');
  await page.click('.osub[data-o="bom"]');
});
await shot('06-kontrola', async () => {
  await page.click('.osub[data-o="qc"]');
});
await shot('07-pomocnik', async () => {
  await page.click('#soma-fab');
  await page.type('#soma-text', 'naredi teraso 6 krat 4 m');
  await page.keyboard.press('Enter');
});
await shot('08-pisarna', async () => {
  await page.keyboard.press('Escape');
  await page.click('.tab-btn[data-tab="office"]');
});
await shot('09-paleta', async () => {
  await page.keyboard.down('Control');
  await page.keyboard.press('k');
  await page.keyboard.up('Control');
  await page.type('#pal-input', 'razrez');
});
await shot('10-mobilno', async () => {
  await page.keyboard.press('Escape');
  await page.setViewport({ width: 420, height: 880 });
  await page.click('.tab-btn[data-tab="build"]');
});

await browser.close();
console.log('Konec. Posnetki v', OUT + '/');
