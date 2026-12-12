import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium as playwrightChromium } from '@playwright/test';
import chromium from '@sparticuz/chromium';
import AxeBuilder from '@axe-core/playwright';

const port = Number(process.env.PLAYWRIGHT_AUDIT_PORT || 4188);
const baseUrl = process.env.PLAYWRIGHT_AUDIT_URL || `http://127.0.0.1:${port}`;
const routes = ['/', '/izris/terasa', '/izris/stopnice', '/izris?modul=stopnice', '/izris/neznana-kategorija', '/ponudba', '/projekti'];
const viewports = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const require = createRequire(import.meta.url);
const chromiumPackage = dirname(require.resolve('@sparticuz/chromium'));
let server;
let browser;
let failures = 0;

async function serverReady() {
  try {
    return (await fetch(baseUrl, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

try {
  if (!(await serverReady())) {
    server = spawn(process.execPath, ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
      stdio: 'ignore',
    });
    for (let i = 0; i < 80 && !(await serverReady()); i++) {
      if (server.exitCode !== null) throw new Error('Local server exited before becoming ready.');
      await delay(250);
    }
    if (!(await serverReady())) throw new Error(`Local server did not start on port ${port}.`);
  }

  if (process.platform === 'linux') {
    const { inflate } = await import(pathToFileURL(join(chromiumPackage, 'lambdafs.js')).href);
    await inflate(join(chromiumPackage, '..', 'bin', 'al2023.tar.br'));
    process.env.LD_LIBRARY_PATH = `/tmp/al2023/lib:${process.env.LD_LIBRARY_PATH || ''}`;
  }
  chromium.setGraphicsMode = true;
  browser = await playwrightChromium.launch({
    executablePath: await chromium.executablePath(),
    args: chromium.args,
    headless: true,
  });

  for (const route of routes) {
    const context = await browser.newContext({ viewport: viewports[0] });
    const page = await context.newPage();
    page.on('pageerror', (error) => {
      failures++;
      console.error(`PAGE ERROR ${route}: ${error.message}`);
    });
    page.on('console', (message) => {
      if (message.type() === 'error') {
        failures++;
        console.error(`CONSOLE ERROR ${route}: ${message.text()}`);
      }
    });
    const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle', timeout: 60000 });
    if (!response?.ok()) {
      failures++;
      console.error(`HTTP FAIL ${route}: ${response?.status() ?? 'no response'}`);
      await context.close();
      continue;
    }

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      const dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        title: document.title,
      }));
      if (dimensions.document > viewport.width || dimensions.body > viewport.width) {
        failures++;
        console.error(`OVERFLOW ${route} @ ${viewport.width}: document ${dimensions.document}px, body ${dimensions.body}px`);
      } else {
        console.log(`PASS ${route} @ ${viewport.width}x${viewport.height}: ${dimensions.title}`);
      }

      if (process.env.UI_A11Y === '1') {
        const audit = await new AxeBuilder({ page }).withTags([
          'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa',
        ]).analyze();
        for (const violation of audit.violations) {
          failures++;
          const targets = violation.nodes.map((node) => node.target.join(' ')).join(', ');
          console.error(`AXE ${route} @ ${viewport.width}: ${violation.impact} ${violation.id} — ${violation.help}; target: ${targets}`);
        }
        if (!audit.violations.length) console.log(`AXE PASS ${route} @ ${viewport.width}: no detected WCAG A/AA violations`);
      }
    }
    await context.close();
  }

  console.log(`Playwright UI audit: ${failures ? `${failures} failure(s)` : 'all checks passed'}.`);
  if (failures) process.exitCode = 1;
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
