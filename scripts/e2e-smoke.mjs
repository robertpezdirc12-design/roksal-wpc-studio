#!/usr/bin/env node
/**
 * Ročni Playwright E2E smoke za Roksal WPC Studio (CAD).
 * Ni del `npm run check` (zahteva Chromium + Playwright).
 *
 * Uporaba:
 *   PLAYWRIGHT_BROWSERS_PATH=/home/user/tools/playwright-browsers node scripts/e2e-smoke.mjs
 *   BASE_URL=http://127.0.0.1:8765 node scripts/e2e-smoke.mjs   # če strežnik že teče
 *   E2E_REAL_PORTAL=1 E2E_PORTAL_PASSWORD=... BASE_URL=https://... node scripts/e2e-smoke.mjs
 *
 * Prijava:
 * - privzeto (lokalni static build): sessionStorage seed (brez backend gesla)
 * - E2E_REAL_PORTAL=1 + E2E_PORTAL_PASSWORD: pravi UI portal flow (Pisarna)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.resolve(process.env.E2E_OUT_DIR || path.join(repo, '.e2e-out'));
fs.mkdirSync(outDir, { recursive: true });

async function loadPlaywright() {
  const candidates = [
    'playwright',
    '/home/user/tools/npm-global/lib/node_modules/playwright/index.mjs',
  ];
  for (const p of candidates) {
    try { return await import(p); } catch { /* next */ }
  }
  throw new Error('Playwright ni najden. Namesti playwright ali nastavi uvozno pot.');
}

function startServer(port) {
  const proc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', path.join(repo, 'public')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  return proc;
}

async function waitForHttp(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Strežnik se ni odzval: ${url}`);
}

const { chromium } = await loadPlaywright();
const baseUrl = process.env.BASE_URL || '';
let server = null;
let url = baseUrl;
if (!url) {
  const port = 18765;
  server = startServer(port);
  url = `http://127.0.0.1:${port}/`;
  await waitForHttp(url);
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'sl-SI' });
const page = await context.newPage();
const report = [];
const shot = (n) => path.join(outDir, `e2e-${n}.png`);
const click = async (sel) => { await page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('not found ' + s); el.click(); }, sel); };
const clickId = async (id) => { await page.evaluate((id) => { const el = document.getElementById(id); if (!el) throw new Error('not found #' + id); el.click(); }, id); };

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1000);
  const realPortal = process.env.E2E_REAL_PORTAL === '1';
  const portalPassword = process.env.E2E_PORTAL_PASSWORD || '';
  if (realPortal && portalPassword) {
    // Real UI portal flow (works on deployed route with backend auth).
    await clickId('btn-portal-switch');
    await page.waitForTimeout(800);
    await page.evaluate(() => { const tabs = [...document.querySelectorAll('.pa-tab')]; tabs[2]?.click(); }); // Pisarna
    await page.waitForTimeout(400);
    await page.evaluate((pwd) => {
      const name = document.getElementById('pa-office-name');
      if (name) { name.value = 'E2E Pisarna'; name.dispatchEvent(new Event('input', { bubbles: true })); }
      const inp = document.getElementById('pa-secret-input');
      if (!inp) throw new Error('missing pa-secret-input');
      inp.value = pwd;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    }, portalPassword);
    await clickId('portal-auth-submit');
    await page.waitForTimeout(3000);
    report.push({ step: 'auth', mode: 'real-portal-ui' });
  } else {
    // Local static build convenience (no backend password check).
    await page.evaluate(() => {
      sessionStorage.setItem('roksal-portal-session-v1', JSON.stringify({ portal: 'pisarna', role: 'pisarna', name: 'Dev', email: 'dev@local', exp: Date.now() + 3600 * 1000 }));
    });
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    report.push({ step: 'auth', mode: 'session-seed-local' });
  }

  // Fence + sokl
  await page.evaluate(() => { const el = document.getElementById('wf-base-height'); el.value = '300'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await clickId('wf-generate');
  await page.waitForTimeout(1500);
  report.push({ step: 'fence-generated', ...(await page.evaluate(() => {
    const notes = document.getElementById('wf-notes')?.innerText || '';
    return { hasSokl: /sokl:\s*300\s*mm/i.test(notes), baseField: document.getElementById('wf-base-height')?.value, notes: notes.slice(0, 300) };
  })) });
  await click('.tab-btn[data-tab="draw"]');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: shot('fence-2d') });

  // Deck T
  await click('.tab-btn[data-tab="build"][data-sub="deck"]');
  await page.waitForTimeout(700);
  await click('[data-d-preset="T"]');
  await page.waitForTimeout(300);
  await clickId('d-generate');
  await page.waitForTimeout(1500);
  report.push({ step: 'deck-T', ...(await page.evaluate(() => ({
    shape: document.getElementById('d-shape')?.value,
    preset: document.getElementById('d-poly')?.dataset?.preset,
    notes: (document.getElementById('d-notes')?.innerText || '').slice(0, 250),
  }))) });
  await click('.tab-btn[data-tab="draw"]');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: shot('deck-t-2d') });

  // Deck O
  await click('.tab-btn[data-tab="build"][data-sub="deck"]');
  await page.waitForTimeout(400);
  await click('[data-d-preset="O"]');
  await page.waitForTimeout(300);
  await clickId('d-generate');
  await page.waitForTimeout(1500);
  report.push({ step: 'deck-O', ...(await page.evaluate(() => ({
    preset: document.getElementById('d-poly')?.dataset?.preset,
    obstacles: document.getElementById('d-obstacles')?.value,
    notes: (document.getElementById('d-notes')?.innerText || '').slice(0, 250),
  }))) });

  // Deck circle
  await click('[data-d-preset="circle"]');
  await page.waitForTimeout(300);
  await clickId('d-generate');
  await page.waitForTimeout(1500);
  report.push({ step: 'deck-circle', ...(await page.evaluate(() => ({
    preset: document.getElementById('d-poly')?.dataset?.preset,
    pointCount: (document.getElementById('d-poly')?.value || '').split('\n').filter(Boolean).length,
    notes: (document.getElementById('d-notes')?.innerText || '').slice(0, 250),
  }))) });
  await click('.tab-btn[data-tab="draw"]');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: shot('deck-circle-2d') });

  // Stairs
  await click('.tab-btn[data-tab="build"][data-sub="stairs"]');
  await page.waitForTimeout(700);
  await clickId('s-generate');
  await page.waitForTimeout(1500);
  report.push({ step: 'stairs-generated', ...(await page.evaluate(() => {
    const notes = document.getElementById('s-notes')?.innerText || '';
    return { hasNotes: notes.length > 20, notes: notes.slice(0, 250) };
  })) });

  // Facade
  await click('.tab-btn[data-tab="build"][data-sub="facade"]');
  await page.waitForTimeout(700);
  await clickId('fa-generate');
  await page.waitForTimeout(1500);
  report.push({ step: 'facade-generated', ...(await page.evaluate(() => {
    const notes = document.getElementById('fa-notes')?.innerText || '';
    return { hasNotes: notes.length > 20, notes: notes.slice(0, 250) };
  })) });

  const ok = report.every((r) => {
    if (r.step === 'fence-generated') return r.hasSokl === true;
    if (r.step.startsWith('deck-')) return /preset/.test(JSON.stringify(r));
    if (r.step === 'stairs-generated' || r.step === 'facade-generated') return r.hasNotes === true;
    return true;
  });
  report.push({ ok });
  fs.writeFileSync(path.join(outDir, 'e2e-smoke.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!ok) process.exit(1);
} finally {
  await browser.close().catch(() => {});
  if (server) server.kill('SIGTERM');
}
