import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { AxePuppeteer } from '@axe-core/puppeteer';

const PORT = Number(process.env.UI_AUDIT_PORT || 4175);
const BASE_URL = process.env.UI_AUDIT_URL || `http://127.0.0.1:${PORT}`;
const ROUTES = ['/', '/izris/terasa', '/izris/stopnice', '/izris?modul=stopnice', '/izris/neznana-kategorija', '/ponudba', '/projekti'];
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];
const require = createRequire(import.meta.url);
const chromiumPackage = dirname(require.resolve('@sparticuz/chromium'));

// The slim Chromium build carries its Amazon Linux 2023 NSS/NSPR libraries.
// Extract them on Debian-based workspaces and expose them to the child process.
if (process.platform === 'linux') {
  const { inflate } = await import(pathToFileURL(join(chromiumPackage, 'lambdafs.js')).href);
  const libDir = '/tmp/al2023/lib';
  await inflate(join(chromiumPackage, '..', 'bin', 'al2023.tar.br'));
  process.env.LD_LIBRARY_PATH = `${libDir}:${process.env.LD_LIBRARY_PATH || ''}`;
}
chromium.setGraphicsMode = true;

let server;
let browser;
let failed = 0;
const results = [];
const pageErrors = [];
const failedRequests = [];

async function serverIsReady() {
  try {
    const response = await fetch(BASE_URL, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch { return false; }
}

try {
  if (!(await serverIsReady())) {
    server = spawn(process.execPath, ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverLog = '';
    server.stdout.on('data', (chunk) => { serverLog += chunk.toString(); });
    server.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });
    for (let i = 0; i < 80 && !(await serverIsReady()); i++) {
      if (server.exitCode !== null) throw new Error(`Local server exited early: ${serverLog}`);
      await delay(250);
    }
    if (!(await serverIsReady())) throw new Error(`Local server did not start: ${serverLog}`);
  }

  const executablePath = await chromium.executablePath();
  browser = await puppeteer.launch({
    executablePath,
    args: chromium.args,
    headless: true,
    defaultViewport: { width: 1280, height: 800 },
  });

  for (const route of ROUTES) {
    const page = await browser.newPage();
    page.on('pageerror', (error) => pageErrors.push(`${route}: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`${route}: ${message.text()}`);
    });
    page.on('requestfailed', (request) => failedRequests.push(`${route}: ${request.url()} (${request.failure()?.errorText || 'failed'})`));

    const response = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle2', timeout: 60000 });
    if (!response?.ok()) {
      failed++;
      console.error(`FAIL ${route}: HTTP ${response?.status() ?? 'no response'}`);
      await page.close();
      continue;
    }
    await page.waitForFunction(() => !!document.querySelector('h1'), { timeout: 15000 });
    if ((route === '/izris/stopnice' || route.includes('modul=stopnice')) && !await page.$('#cp-stairs-title')) {
      failed++;
      console.error(`FAIL ${route}: stopnice ne prikažejo namenskega informativnega pogleda.`);
    }
    if (route === '/izris/neznana-kategorija' && !await page.$('#cp-unknown-category-title')) {
      failed++;
      console.error(`FAIL ${route}: neznana kategorija ni izrecno obravnavana.`);
    }

    for (const viewport of VIEWPORTS) {
      await page.setViewport(viewport);
      await delay(120);
      const metrics = await page.evaluate(() => ({
        viewport: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        heading: document.querySelector('h1')?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 72) || '',
        customerPortal: document.body.classList.contains('portal-stranka'),
      }));
      const overflow = metrics.documentWidth > viewport.width || metrics.bodyWidth > viewport.width;
      results.push({ route, ...viewport, ...metrics, horizontalOverflow: overflow });
      const label = `${route} @ ${viewport.width}×${viewport.height}`;
      if (overflow) {
        failed++;
        console.error(`FAIL ${label}: horizontal overflow (doc ${metrics.documentWidth}px, body ${metrics.bodyWidth}px)`);
      } else {
        console.log(`PASS ${label}: no horizontal overflow — ${metrics.heading}`);
      }

      if (process.env.UI_A11Y === '1' && (viewport.width === 390 || viewport.width === 1280)) {
        const axe = await new AxePuppeteer(page).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
        const violations = axe.violations.map((item) => ({ id: item.id, impact: item.impact, description: item.help, nodes: item.nodes.length, targets: item.nodes.map((node) => node.target) }));
        console.log(`AXE ${label}: ${violations.length} violation type(s)${violations.length ? ` — ${JSON.stringify(violations)}` : ''}`);
      }
    }
    await page.close();
  }

  if (pageErrors.length) {
    failed += pageErrors.length;
    console.error('Browser console/page errors:', JSON.stringify(pageErrors, null, 2));
  } else console.log('PASS: no browser console errors or uncaught page exceptions.');
  if (failedRequests.length) {
    failed += failedRequests.length;
    console.error('Failed requests:', JSON.stringify(failedRequests, null, 2));
  } else console.log('PASS: no failed browser requests.');

  console.log(`Browser UI audit: ${results.length - failed} passed / ${results.length} viewport checks; ${failed} failure(s).`);
  if (failed) process.exitCode = 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await Promise.race([new Promise((resolve) => server.once('exit', resolve)), delay(3000)]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
}
