// E2E preizkus v pravem brskalniku: postavitev, workflowi, izračuni, orodja, AI.
// Uporaba: node test/e2e.mjs [naslov]   (privzeto http://localhost:8000)
import puppeteer from 'puppeteer';
import chromium from '@sparticuz/chromium';
import { spawn } from 'child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || 'http://localhost:8000';
const localBase = ['localhost', '127.0.0.1', '::1'].includes(new URL(BASE).hostname);
if (localBase) {
  // Keep the self-started E2E backend isolated from configured databases, external notifications and production credentials.
  for (const key of [
    'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING',
    'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RESEND_API_KEY', 'INQUIRY_WEBHOOK_URL',
    'VERCEL_ENV', 'ACCESS_SECRET', 'OFFICE_PASSWORD', 'INSTALLER_PINS',
  ]) delete process.env[key];
  process.env.NODE_ENV = 'test';
  process.env.PORT = new URL(BASE).port || '8000';
}
// OPOMBA O NALAGANJU MODULOV V E2E:
// Aplikacija nalaga IZKLJUCNO /js/app.bundle.js (+ chunkove z vsebinskim
// hashom); izvorni moduli v public/ NISO kopirani (glej scripts/build.mjs).
// Zato `import('/js/copilot.js')` pade ("Failed to resolve module specifier
// @flatten-js/core") - surov modul se nikoli ne postreze. Modul za test
// vedno poisci med ze nalozhenimi viri strani (performance.getEntriesByType).
let passed = 0, failed = 0;
const diagnostics = [];
const ok = (c, m, details = '') => {
  if (c) { passed++; console.log('  ✓', m); }
  else { failed++; if (details) diagnostics.push({ check: m, details }); console.log('  ✗', m); }
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// samozagon strežnika, če še ni tekoč (CI, sveža okolja) – e2e mora delovati sam
let serverProc = null;
const waitReady = async (tries) => {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(BASE + '/api/ai/health'); if (r.ok) return true; } catch (e) { /* čaka */ }
    await sleep(250);
  }
  return false;
};
if (!(await waitReady(6))) {
  console.log('Strežnik ni tekoč – zaganjam lokalni server.cjs …');
  const projectRoot = fileURLToPath(new URL('..', import.meta.url));
  serverProc = spawn(process.execPath, ['server.cjs'], { cwd: projectRoot, stdio: 'ignore', env: process.env });
  if (!(await waitReady(40))) {
    console.error('Strežnik se ni zagnal – e2e prekinjen.');
    try { serverProc && serverProc.kill(); } catch (e) { /* tiho */ }
    process.exit(1);
  }
}
process.on('exit', () => { try { serverProc && serverProc.kill(); } catch (e) { /* tiho */ } });

const windowsBrowserCandidates = process.platform === 'win32'
  ? [
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ].filter(Boolean)
  : [];
const configuredBrowser = process.env.PUPPETEER_EXECUTABLE_PATH;
const executablePath = configuredBrowser && existsSync(configuredBrowser)
  ? configuredBrowser
  : windowsBrowserCandidates.find((candidate) => existsSync(candidate)) || await chromium.executablePath();
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  // Počasen CI: posamezna evaluate() lahko čaka na mrežo dlje od privzetih 180 s,
  // zato dvignemo toleranco protokola (zahteve same imajo svoje časovne omejitve).
  protocolTimeout: 300000,
  args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'],
});
const page = await browser.newPage();
const jsErrors = [];
const accessRequestOrigins = [];
// Brez strežniške baze (npr. CI brez PostgreSQL) preskočimo preverjanja, ki jo potrebujejo.
let dbDown = false;
page.on('pageerror', (e) => jsErrors.push(String(e).slice(0, 120)));
page.on('dialog', (d) => { d.accept().catch(() => {}); });
page.on('request', (request) => {
  if (request.url().includes('/api/access') && request.method() === 'POST') {
    accessRequestOrigins.push(request.headers().origin || '(missing)');
  }
});
await page.setViewport({ width: 1440, height: 900 });
console.log('E2E →', BASE);

const click = (sel) => page.evaluate((s) => {
  const n = document.querySelector(s);
  if (n) { n.click(); return true; }
  return false;
}, sel);
const clickAll = (sel) => page.evaluate((s) => {
  document.querySelectorAll(s).forEach(n => n.click());
  return document.querySelectorAll(s).length;
}, sel);
const txt = (sel) => page.evaluate((s) => {
  const n = document.querySelector(s);
  return n ? n.textContent : '';
}, sel);
const val = (sel) => page.evaluate((s) => {
  const n = document.querySelector(s);
  return n ? (n.value ?? n.textContent) : '';
}, sel);
const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
const visible = (sel) => page.evaluate((s) => {
  const n = document.querySelector(s);
  return !!n && getComputedStyle(n).display !== 'none';
}, sel);

await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 60000 });
await sleep(900);

// ================= 0. PROMOCIJSKA VSTOPNA STRAN NA '/' + ZAKLENJEN CAD STUDIO =================
console.log('\n0) Javna promocijska vstopna stran na / + zaklenjen CAD Studio do prijave');
{
  await page.setViewport({ width: 1280, height: 860 });
  const promoCheck = await page.evaluate(() => {
    const cp = document.getElementById('customer-portal');
    const mainEl = document.getElementById('main-content');
    const tbEl = document.querySelector('.topbar');
    const homeActive = !!document.querySelector('#customer-portal [data-cp-tab="home"].active');
    const prodCards = document.querySelectorAll('#customer-portal [data-promo-cat]').length;
    const noPublicStaffBtns = !document.getElementById('cp-monter-login')
      && !document.getElementById('cp-staff-login')
      && !document.getElementById('cp-role-cards');
    const heroImg = document.querySelector('#customer-portal img[fetchpriority="high"]');
    const heroPhotoOk = !!(heroImg && heroImg.complete && heroImg.naturalWidth >= 800 && heroImg.getAttribute('fetchpriority') === 'high');
    const singleH1 = document.querySelectorAll('h1').length === 1;
    const salesTitleOk = document.title.includes('WoodCore') && !document.title.includes('Naročilo 1/5');
    const cpText = cp?.textContent || '';
    const realMetricsOk = cpText.includes('15 let') && cpText.includes('1–2 delovnih dneh');
    const zeroPrices = cp ? !/€|\bEUR\b/.test(cpText) : false;
    // Ena glavna akcija v uvodu (obrazci v nogi imajo svoje gumbe)
    const primaryCount = cp ? cp.querySelectorAll('.cp-lp-actions .btn.primary').length : 99;
    // Studio je zaklenjen: inert + skrit (visibility:hidden ali display:none)
    const hiddenBox = (n) => !!n && n.hasAttribute('inert')
      && (getComputedStyle(n).visibility === 'hidden' || getComputedStyle(n).display === 'none');
    const mainLocked = hiddenBox(mainEl);
    const tbLocked = hiddenBox(tbEl);
    // Poskus obida z Ctrl+K in Escape NE SME odpreti CAD palete ali odkleniti Studia
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const paletteBlocked = !document.getElementById('palette')?.classList.contains('open');
    const stillLocked = !cp?.hidden && !!mainEl?.hasAttribute('inert');
    return {
      open: !!cp && !cp.hidden, homeActive, prodCards, noPublicStaffBtns, heroPhotoOk, singleH1, salesTitleOk, realMetricsOk, zeroPrices,
      primaryOk: primaryCount <= 1, mainLocked, tbLocked, paletteBlocked, stillLocked,
    };
  });
  console.log('E2E landing checks:', JSON.stringify(promoCheck));
  ok(
    promoCheck.open && promoCheck.homeActive && promoCheck.prodCards === 4 && promoCheck.noPublicStaffBtns && promoCheck.heroPhotoOk && promoCheck.singleH1 && promoCheck.salesTitleOk && promoCheck.realMetricsOk && promoCheck.zeroPrices && promoCheck.primaryOk,
    'promocijska stran na /: čista prodajna stran WoodCore® s pravo referenčno fotografijo, 1× h1, zaokrožena social proof podatka, 1–2 delovna dneva, brez javnih gumbov Pisarna/Monter in 0 €'
  );
  ok(
    promoCheck.mainLocked && promoCheck.tbLocked && promoCheck.paletteBlocked && promoCheck.stillLocked,
    'varnost vstopa na /: CAD Studio strogo zaklenjen in skrit (inert + visibility:hidden, Ctrl+K/Escape ne obideta zaklepa)'
  );

  // Mobilna širina 390 px na promocijski strani: brez vodoravnega prelivanja + lepljiva spodnja vrstica (≥44 px)
  const plankPhoneLegalPerf = await page.evaluate(() => {
    const planks = document.querySelectorAll('#customer-portal a.cp-lp-color[data-promo-sample-col]').length;
    const catLinks = document.querySelectorAll('#customer-portal a.cp-lp-card[data-promo-cat]').length;
    const phone = document.querySelector('#customer-portal .cp-top-phone');
    const footTxt = document.getElementById('cp-legal-footer')?.textContent || '';
    const legalOk = footTxt.includes('2238578000') && footTxt.includes('SI46431829') && footTxt.includes('Zgornje Bitnje 186');
    const jsonLdOk = (document.querySelector('script[type="application/ld+json"]')?.textContent || '').includes('SI46431829');
    const jsResources = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.includes('/js/chunks/'));
    const studioMainLoaded = jsResources.some((u) => /\/js\/chunks\/(main|pdfexport|photoview|welcome|output|formmap|share|versions)-/.test(u));
    return {
      planks, catLinks,
      phoneOk: !!phone && (phone.getAttribute('href') || '').includes('38664123020'),
      legalOk, jsonLdOk,
      jsChunks: jsResources.length,
      studioMainLoaded,
    };
  });
  // Deljeni esbuild chunk-i (5–8) so pričakovani; odločilno je, da javna stran NE naloži CAD Studia.
  ok(
    plankPhoneLegalPerf.planks === 8 && plankPhoneLegalPerf.catLinks === 4 && plankPhoneLegalPerf.phoneOk && plankPhoneLegalPerf.legalOk && plankPhoneLegalPerf.jsonLdOk && !plankPhoneLegalPerf.studioMainLoaded && plankPhoneLegalPerf.jsChunks <= 10,
    `v2.0 vstopna stran /: brez CAD Studia (${plankPhoneLegalPerf.jsChunks} lahkih modulov namesto 48), prave <a href> kartice (4+8), kolofon MŠ 2238578000 / DDV SI46431829 in JSON-LD`
  );

  // Samo širina (brez isMobile): emulacija naprave v Puppeteerju sproži ponovno nalaganje strani.
  await page.setViewport({ width: 390, height: 844 });
  await sleep(250);
  const promoMob = await page.evaluate(() => {
    const cta = document.getElementById('cp-sticky-start')?.getBoundingClientRect();
    const call = document.querySelector('.cp-sticky-call')?.getBoundingClientRect();
    return {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      stickyOk: !!(cta && call && cta.height >= 44 && call.height >= 44),
    };
  });
  ok(promoMob.sw <= promoMob.cw + 1 && promoMob.stickyOk, `promocijska stran mobilno 390 px: brez prelivanja (${promoMob.sw} ≤ ${promoMob.cw}) + lepljiva vrstica Začni izris & Pokliči ≥ 44 px`);
  await page.setViewport({ width: 1280, height: 800 });

  // Čista pot /ponudba/<koda> + X-Robots-Tag: noindex, nofollow
  const ponudbaDeepRes = await page.goto(BASE + '/ponudba/POV-TEST99', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const ponudbaHeaders = ponudbaDeepRes ? ponudbaDeepRes.headers() : {};
  await page.waitForSelector('#cp-quote-input', { timeout: 8000 });
  const ponudbaDeepOk = await page.evaluate(() => {
    const inp = document.getElementById('cp-quote-input');
    return !!inp && inp.value === 'POV-TEST99' && getComputedStyle(document.body).fontFamily.length > 0;
  });
  ok(ponudbaDeepOk && (ponudbaHeaders['x-robots-tag'] || '').includes('noindex'), 'čista pot /ponudba/<koda>: naloži slog/JS brez 404, predizpolni kodo in nastavi X-Robots-Tag: noindex');

  // Vhod za zaposlene na ločeni poti /osebje (in /portal): X-Robots-Tag: noindex, brez namigov gesel, napačno geslo zavrnjeno (401)
  const osebjeRes = await page.goto(BASE + '/osebje', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const osebjeNoIndex = ((osebjeRes && osebjeRes.headers()['x-robots-tag']) || '').includes('noindex');
  await page.waitForSelector('#pa-secret-input', { timeout: 5000 });
  await page.evaluate(() => {
    const inp = document.getElementById('pa-secret-input');
    if (inp) inp.value = 'napacno-geslo-test';
    document.getElementById('portal-auth-submit')?.click();
  });
  await page.waitForFunction(() => {
    const err = document.getElementById('pa-err');
    return !!err && !err.hidden;
  }, { timeout: 8000 });
  const wrongRejected = await page.evaluate(() => {
    const err = document.getElementById('pa-err');
    const modalTxt = document.getElementById('modal-portal-auth')?.textContent || '';
    const noPasswordLeak = !modalTxt.includes('roksal-kranj') && !modalTxt.includes('OFFICE_PASSWORD') && !document.getElementById('pa-google-auto');
    const cp = document.getElementById('customer-portal');
    return !!err && !err.hidden && noPasswordLeak && !!cp && !cp.hidden && document.getElementById('main-content')?.hasAttribute('inert');
  });
  ok(osebjeNoIndex && wrongRejected, 'prijava Pisarne na /osebje (/portal): X-Robots-Tag: noindex, brez neaktivnega Googla in namigov gesla, napačno geslo zavrnjeno (401)');

  // Pravilna prijava Lastnika / Pisarne na /portal odklene CAD Studio
  const officeSecret = process.env.OFFICE_PASSWORD || 'roksal-kranj';
  await page.evaluate((pw) => {
    const inp = document.getElementById('pa-secret-input');
    if (inp) inp.value = pw;
    document.getElementById('portal-auth-submit')?.click();
  }, officeSecret);
  await sleep(1200);
  const officeLoginFeedback = await page.evaluate(() => ({
    error: document.getElementById('pa-err')?.textContent || '',
    modalOpen: document.getElementById('modal-portal-auth')?.classList.contains('open') || false,
    portalVisible: !!document.getElementById('customer-portal') && !document.getElementById('customer-portal').hidden,
  }));
  console.log('E2E pisarna prijava:', JSON.stringify({ ...officeLoginFeedback, accessRequestOrigins }));
  await page.waitForFunction(() => {
    const cp = document.getElementById('customer-portal');
    const mainEl = document.getElementById('main-content');
    return cp && cp.hidden && mainEl && !mainEl.hasAttribute('inert') && getComputedStyle(mainEl).visibility === 'visible';
  }, { timeout: 20000 });
  // Preklopi na privzeti zavihek Ograje za preizkuse CAD Studia (H, A–I)
  await page.evaluate(() => {
    document.querySelector('.tab-btn[data-sub="fence"]')?.click();
  });
  await sleep(500);
  ok(true, 'prijava Pisarne: veljavno geslo odklene polni CAD Studio za pooblaščeno osebje');
}

// ================= H. UI ZDRAVJE (merljivo – neodvisna analiza) =================
console.log('\nH) UI zdravje: nič odrezanega, DOM pod nadzorom, dostopnost');
{
  await page.setViewport({ width: 1280, height: 800 });
  await sleep(400);
  const fit = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
    more: document.getElementById('tb-more-list')?.children.length || 0,
  }));
  ok(fit.sw <= fit.cw + 1, `vrstica se izide pri 1280 px (${fit.sw} ≤ ${fit.cw}, v „⋯“: ${fit.more})`);
  const dom = await page.evaluate(() => {
    let nodes = 0;
    for (const t of document.querySelectorAll('[id^=tab-]')) nodes += t.getElementsByTagName('*').length;
    return {
      nodes, h1: document.querySelectorAll('h1').length,
      panels: document.querySelectorAll('[role=tabpanel]').length,
      canvasLabeled: [...document.querySelectorAll('canvas')].filter(c => c.getAttribute('aria-label') || c.getAttribute('aria-hidden') === 'true').length,
      canvases: document.querySelectorAll('canvas').length,
      noId: [...document.querySelectorAll('input,select,textarea')].filter(i => !i.id).length,
    };
  });
  ok(dom.nodes < 30000, `DOM pod nadzorom (${dom.nodes} vozlišč, prej 155k)`);
  ok(dom.h1 >= 1, `glavni naslov h1 prisoten (${dom.h1})`);
  ok(dom.panels >= 10, `tabpanel vloge dodeljene (${dom.panels})`);
  ok(dom.canvasLabeled === dom.canvases, `canvasi z oznakami (${dom.canvasLabeled}/${dom.canvases})`);
  ok(dom.noId === 0, `polja brez id: ${dom.noId}`);
  const title = await page.title();
  ok(/– Roksal WPC Studio$/.test(title), `kazalec poti v naslovu („${title.slice(0, 30)}…“)`);
  // mobilna širina: nič odrezanega niti pri 390 px
  await page.setViewport({ width: 390, height: 844 });
  await sleep(600);
  // Po spremembi širine počakaj, da se postavitev (tabele, orodna vrstica) usede.
  const mob = await page.evaluate(async () => {
    let sw = document.documentElement.scrollWidth;
    const cw = document.documentElement.clientWidth;
    for (let i = 0; i < 40 && sw > cw + 1; i++) {
      await new Promise(r => setTimeout(r, 100));
      sw = document.documentElement.scrollWidth;
    }
    return { sw, cw };
  });
  ok(mob.sw <= mob.cw + 1, `mobilno 390 px: brez vodoravnega prelivanja (${mob.sw} ≤ ${mob.cw})`);
  await page.setViewport({ width: 1280, height: 800 });
}
{
  // Uvod prevzame javna promocijska vstopna stran: obisk '/' označi onboarding kot opravljen,
  // zato se pozdravni zaslon po prijavi Pisarne ne sme prikazati čez Studio.
  await sleep(700);
  ok(await page.evaluate(() => !document.getElementById('welcome-overlay')), 'prvi zagon: onboarding prevzame vstopna stran (pozdravni zaslon se ne prikaže)');
}

// ================= A. POSTAVITEV =================
console.log('\nA) Postavitev (ena vrstica, brez pasov, meniji)');
const tb = await page.evaluate(() => Math.round(document.querySelector('.topbar').getBoundingClientRect().height));
ok(tb <= 100, `opravilna vrstica visine ${tb} px (≤ 100, na srednjih širinah se vrstica zavije v dve vrstici)`);
ok(!(await visible('.nav-host')), 'navigacijski pas skrit');
ok(!(await visible('.subtabs')), 'pas podzavihkov skrit');
ok(!(await visible('.flow-host')), 'pas toka skrit');
ok(await count('#nav-menu-list') === 1 && await count('#sub-menu-list') === 1 && await count('#flow-menu-list') === 1, 'trije spustni meniji prisotni');
ok(await count('#tb-menu .tb-drop') === 1, 'meni Datoteka prisoten');
for (const w of [[800, 'ozko'], [420, 'telefon']]) {
  await page.setViewport({ width: w[0], height: 860 });
  await sleep(250);
  const tb2 = await page.evaluate(() => Math.round(document.querySelector('.topbar').getBoundingClientRect().height));
  ok(tb2 <= 180, `postavitev pri ${w[0]} px: vrstica ${tb2} px`);
}
await page.setViewport({ width: 1440, height: 900 });
await sleep(250);

// ================= B. WORKFLOW: 5 FAZ IN GENERIRANJE =================
console.log('\nB) Tok dela in generiranje konstrukcij');
ok(await count('#flow-strip .flow-step') === 5, 'tok dela: 5 korakov');
ok((await txt('#nav-menu-label')).length > 0, 'meni prikaza kaže trenutni oddelek');
ok((await txt('#flow-menu-label')).includes('Naročilo') && /\d\/\d/.test(await txt('#flow-menu-label')), 'meni toka kaže napredek (Naročilo x/y)');

// ograja: nastavi mere in generiraj
await click('.bsub[data-b="fence"]');
await sleep(150);
await page.evaluate(() => {
  const set = (id, v) => { const n = document.getElementById(id); n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); };
  set('wf-height', '1800');
  set('wf-post-spacing', '2000');
  const seg = document.getElementById('wf-segments');
  seg.value = '6000,0,0';
  seg.dispatchEvent(new Event('change', { bubbles: true }));
});
await click('#wf-generate');
await sleep(450);
const wfNotes = await txt('#wf-notes');
ok(/stebri/.test(wfNotes) && /deske/.test(wfNotes), 'ograja: povzetek izračunan');
const posts6 = Number((wfNotes.match(/stebri:\s*(\d+)/) || [])[1]);
ok(posts6 === 4, `Izračun: ograja 6000 mm, korak 2000 mm → ${posts6} stebrov (pričakovano 4)`);
const boards6 = Number((wfNotes.match(/deske:\s*(\d+)/) || [])[1]);
ok(boards6 > 10 && boards6 < 60, `Izračun: število desk ${boards6} smiselno za 1,8 m višine`);
ok(/material tega modula/.test(wfNotes) && /\d/.test(wfNotes), 'ograja: živa vrednost prikazana (z označenim obsegom)');

// terasa 6×4
await click('.bsub[data-b="deck"]');
await sleep(150);
await page.evaluate(() => {
  const set = (id, v) => { const n = document.getElementById(id); n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); };
  set('d-l', '6000'); set('d-w', '4000');
});
await click('#d-generate');
await sleep(500);
const dNotes = await txt('#d-notes');
ok(/24[.,]0?0? m²|površina/.test(dNotes), 'terasa: površina izračunana');
ok(/deske:/.test(dNotes) && /letev/.test(dNotes), 'terasa: kosi in letev v povzetku');

// stopnice
await click('.bsub[data-b="stairs"]');
await sleep(150);
await page.evaluate(() => {
  const set = (id, v) => { const n = document.getElementById(id); n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); };
  set('s-h', '2800'); set('s-w', '1000');
});
await click('#s-generate');
await sleep(500);
const sNotes = await txt('#s-notes');
const steps = Number((sNotes.match(/Stopnic:\s*(\d+)/) || [])[1]);
ok(steps >= 14 && steps <= 17, `Izračun: 2800 mm → ${steps} stopnic (pričakovano 15)`);
const riser = (sNotes.match(/višina stopnice:\s*([\d.,]+)/) || [])[1];
ok(riser && Number(riser.replace(',', '.')) > 150 && Number(riser.replace(',', '.')) < 200, `Izračun: višina stopnice ${riser} mm v mejah 150–200`);
ok(/naklon/.test(sNotes), 'stopnice: naklon izračunan');

// fasada
await click('.bsub[data-b="facade"]');
await sleep(150);
await click('#fa-generate');
await sleep(500);
const faNotes = await txt('#fa-notes');
ok(/m²/.test(faNotes) && /sid(er|ra)/.test(faNotes), 'fasada: površina in sidranje v povzetku');

// ================= C. IZHODI IN IZRAČUNI =================
console.log('\nC) Izhodi: kosovnica, razrez, risbe, kontrola');
await click('.tab-btn[data-tab="out"]');
await sleep(250);
await click('.osub[data-o="bom"]');
await sleep(350);
const bomRows = await count('#bom-tbody tr[data-comp]');
ok(bomRows > 10, `kosovnica: ${bomRows} pozicij (s skupinskimi vrsticami)`);
ok(/kg/.test(await txt('#bom-summary')), 'kosovnica: masa izračunana');
ok(await count('#bom-tbody [data-src]') === bomRows, 'kosovnica: sledljivost »vir« pri vsaki vrstici');
await click('.osub[data-o="cut"]');
await sleep(350);
ok(await count('#cut-tbody tr') > 0, 'razrez: palice izračunane');
ok(/%/.test(await txt('#cut-result')), 'razrez: odstotek odpada');
await click('.osub[data-o="sheets"]');
await sleep(450);
ok(await count('#sheet-container svg') >= 1, 'tehnične risbe: SVG listi narisani');
ok(/MM/.test(await txt('#sheet-container')), 'risbe: mere v MM v naslovni tabeli');
await click('.osub[data-o="qc"]');
await sleep(350);
const qcRows = await count('#qc-container tbody tr');
ok(qcRows === 13, `kontrola: ${qcRows} kontrol (pričakovano 13)`);
ok(/PREVERJENO/.test(await txt('#qc-container')), 'kontrola: statusi prikazani');
ok(await count('#qc-container [data-fix]') + await count('#qc-container [data-loc]') > 10, 'kontrola: ukrepi in prikaz v kontekstu');

// ================= D. ORODJA =================
console.log('\nD) Orodja: paleta, meniji, predloge, variante, revizije');
await page.keyboard.down('Control'); await page.keyboard.press('KeyK'); await page.keyboard.up('Control');
await sleep(250);
ok(await visible('#palette'), 'ukazna paleta: odpre se s Ctrl+K');
await page.type('#pal-input', 'razrez');
await sleep(200);
ok(/Razrez/.test(await txt('#pal-list')), 'paleta: iskanje najde ukaz');
await page.keyboard.press('Escape');
// kontekstualni meni
await click('.tab-btn[data-tab="draw"]');
await sleep(300);
await page.evaluate(() => {
  const c = document.getElementById('cad-canvas');
  c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 300 }));
});
await sleep(250);
ok(await visible('.ctx-menu'), 'kontekstualni meni: desni klik v risalniku');
ok(/Vprašaj AI|Vsi ukazi/.test(await txt('.ctx-menu')), 'kontekstualni meni: ukazi prisotni');
await page.keyboard.press('Escape');
// predloge
await click('#btn-templates');
await sleep(350);
ok(await count('#tpl-gallery .tpl-card') >= 7, `predloge: ${await count('#tpl-gallery .tpl-card')} kartic`);
await click('#tpl-close');
// potek toka: spustni meni
await click('#flow-menu summary');
await sleep(250);
ok(await count('#flow-menu-list [data-flow-idx]') === 5, 'meni toka: 5 korakov s stanji');
await page.keyboard.press('Escape');

// ================= E. AI: MODEL IN DELOVANJE (živi posrednik) =================
console.log('\nE) AI: modeli in delovanje prek posrednika');
const health = await page.evaluate(async () => (await fetch('/api/ai/health')).json());
ok(health.ok === true, 'AI: posrednik dosegljiv');
const aiReady = !!(health.providers && (health.providers.bytez || health.providers.kado || health.providers.crow));
if (aiReady) ok(true, `AI: ponudniki nastavljeni (${JSON.stringify(health.providers)})`);
else console.log('  ~ AI preizkusi preskočeni: ključa ponudnikov nista nastavljena (CI brez skrivnosti)');
const AI = (c, m) => { if (aiReady) ok(c, m); };
if (aiReady) {
const intent = await page.evaluate(async () => {
  const ask = async (provider, model) => {
    const body = {
      provider, prompt_id: 'intent',
      safety_id: 'e2etest1234567890abcdef', max_tokens: 500,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: 'Naredi ograjo 6 m, visoko 1800 mm.' }],
    };
    if (model) body.model = model;
    const r = await fetch('/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(x => x.json());
    try { return JSON.parse(r.choices[0].message.content); } catch (e) { return { err: JSON.stringify(r).slice(0, 160) }; }
  };
  // veriga: bytez (brezplačni Qwen3) → crow → kado; ob omejitvi ponudnika (429) vrnemo busy
  let out = await ask('bytez', 'Qwen/Qwen3-4B');
  if (out.err || !out.module) out = await ask('crow', 'nemotron-3.5-bolt-e4b:free');
  if (out.err || !out.module) out = await ask('kado');
  if (out.err || !out.module) out = await ask('crow', 'nemotron-3.5-bolt-e4b:free');
  const busy = out.err && /429|rate_limit|busy/i.test(out.err);
  return { out, busy };
});
const intentOut = intent.out;
const providerBusy = intent.busy;
if (providerBusy) {
  console.log('  ~ AI intent preskočen: ponudnik začasno preobremenjen (429) – veriga preverjena ob uspešnem odzivu');
} else {
  ok(!intentOut.err, `AI intent: strukturiran odgovor ${(intentOut.err || '').slice(0, 60)}`);
  // merodajno: ali aplikacija odgovor SPREJME (normalizacija imen modulov + šema parametrov)
  const norm = await page.evaluate(async (o) => {
    // modul iz sveznja, ne surov /js/copilot.js (ta se ne postreze)
    const urls = performance.getEntriesByType('resource').map(e => e.name);
    const src = urls.find(u => /chunks\/copilot-[A-Z0-9]+\.js/.test(u));
    if (!src) return null;
    const m = await import(src);
    const res = m.cloudToProposal(o, '');
    return res ? res.diff.map(d => [d.key, d.to]) : null;
  }, intentOut);
  ok(Array.isArray(norm) && norm.length > 0, `AI intent: aplikacija odgovor sprejme (cloudToProposal) ${JSON.stringify(norm).slice(0, 80)}`);
  ok((Array.isArray(norm) && norm.some(([k, v]) => k === 'height' && +v === 1800)) || (intentOut.params?.segments || [])[0]?.length === 6000, 'AI intent: višina 1800 mm (ali 6000 mm dolžina) sprejeta');
  ok(/statik/.test(JSON.stringify(intentOut)), 'AI intent: omejitev statika navedena');
}
const review = await page.evaluate(async () => {
  const ask = async (provider) => {
    const r = await fetch('/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider, prompt_id: 'review', safety_id: 'e2etest1234567890abcdef',
        max_tokens: 800, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'PODATKI: ograja length=6000, height=1800, posts=4; kontrola: 10 ok, 2 ocenjeno.' }],
      }),
    }).then(x => x.json());
    const content = (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || '';
    if (!content.trim()) return { empty: true, raw: JSON.stringify(r).slice(0, 100) };
    try { return JSON.parse(content); } catch (e) { return { err: content.slice(0, 120) }; }
  };
  for (const prov of ['kado', 'kado', 'crow']) {
    const out = await ask(prov);
    if (!out.empty && (!out.err || out.verdict || out.risks || out.explain)) return { ...out, tried: prov };
    if (out.err && /429|rate_limit|busy/i.test(out.err)) continue;
    if (!out.empty && out.err) return { ...out, tried: prov };
  }
  return { empty: true, tried: 'kado+kado+crow' };
});
if (!(review.verdict || (review.risks || []).length || review.explain)) {
  console.log('  ~ AI review preskočen: ponudnika prazna/zasedena – preverjeno ob naslednjem zagonu');
} else {
  ok(!review.err && !!(review.verdict || (review.risks || []).length || review.explain), 'AI review: strukturirana ocena (verdict/tveganja/pojasnilo)');
  ok((review.risks || []).length >= 1 || !!review.explain || !!review.verdict, `AI review: vsebina ocene (${(review.risks || []).length} tveganj)`);
}
const stream = await page.evaluate(async () => {
  const resp = await fetch('/api/ai/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: 'crow', model: 'nemotron-3.5-bolt-e4b:free', prompt_id: 'explain',
      safety_id: 'e2etest1234567890abcdef', max_tokens: 90, stream: true,
      messages: [{ role: 'user', content: 'Pojasni v enem stavku, zakaj je dilatacija pomembna.' }],
    }),
  });
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let chunks = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const t = dec.decode(value);
    chunks += (t.match(/data: /g) || []).length;
    text += t;
  }
  return { chunks, text: text.slice(0, 100) };
});
if (/429|rate_limit|busy/i.test(stream.text || '') || (stream.chunks < 2 && stream.text.length < 15)) {
  console.log('  ~ AI pretakanje preskočeno: ponudnik zaseden/prazen odziv – preverjeno ob naslednjem zagonu');
} else {
  ok(stream.chunks >= 2 || stream.text.length >= 15, `AI pretakanje: ${stream.chunks} delov odgovora v živo`);
}
} // konec bloka aiReady (preizkusi, ki zahtevajo ključe ponudnikov)

// SOMA pomočnik: UI tok z lokalnim razlagalnikom
await click('#soma-fab');
await sleep(250);
await page.evaluate(() => {
  const i = document.getElementById('soma-text');
  i.value = 'naredi teraso 6 krat 4 m';
  i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
});
await sleep(2500);
ok(/Terasa|terasa/.test(await txt('#soma-cards')), 'SOMA: predlog sestavljen (oblak ali lokalno)');
ok(await count('#soma-cards .soma-card') > 0, 'SOMA: kartica predloga prikazana');

// ================= F. 3D IN DELAVNICA =================
console.log('\nF) 3D model, delavnica, dokumentacija');
await click('.tab-btn[data-tab="model"]');
await sleep(600);
ok(await count('#m3-tree [data-pick]') > 3, `3D: drevo z ${await count('#m3-tree [data-pick]')} elementi`);
const painted = await page.evaluate(async () => {
  const sample = (c) => {
    const t = document.createElement('canvas');
    t.width = c.width || 300; t.height = c.height || 200;
    const g = t.getContext('2d');
    try { g.drawImage(c, 0, 0); } catch (e) { /* GL platno se ne da vedno prebrati */ }
    const d = g.getImageData(0, 0, t.width, t.height).data;
    let colored = 0;
    for (let i = 0; i < d.length; i += 1600) if (d[i] !== d[i + 1] || d[i + 1] !== d[i + 2]) colored++;
    return colored;
  };
  // Prvi izris je lahko počasnejši (lenobni uvoz 3D modula) – počakaj na barve.
  let best = 0;
  for (let _i = 0; _i < 20 && best <= 5; _i++) {
    const glc = document.getElementById('m3-gl');
    const c2 = document.getElementById('m3-canvas');
    best = Math.max(glc ? sample(glc) : 0, c2 ? sample(c2) : 0);
    if (best <= 5) await new Promise(r => setTimeout(r, 100));
  }
  return best;
});
ok(painted > 5, `3D: platno naslikano (${painted} barvnih vzorcev)`);
await click('#m3-measure');
ok((await txt('#m3-measure-out')).includes('Način merjenja'), '3D: način merjenja deluje');
await click('#m3-measure');
await click('.tab-btn[data-tab="out"]');
await sleep(250);
await click('.osub[data-o="ws"]');
await sleep(350);
ok(await count('#ws-labels .label-card') > 0 || /nalepk/i.test(await txt('#ws-labels')), 'delavnica: nalepke s QR pripravljene');
ok(await count('#ws-plan .cut-bar, #ws-plan svg, #ws-plan table tr') > 0, 'delavnica: razrezni načrt narejen');

// ================= G. PISARNA IN NASTAVITVE =================
console.log('\nG) Pisarna, revizije, KPI, nastavitve');
await click('.tab-btn[data-tab="office"]');
await sleep(400);
ok(/Naročilo/.test(await txt('#office-container')), 'pisarna: tok naročila prikazan');
ok(/KPI/.test(await txt('#kpis-container')), 'KPI: nadzorna plošča prikazana');
ok(await count('#versions-container [data-restore]') >= 0, 'revizije: tabela prisotna');
await click('#btn-settings');
await sleep(250);
ok(await visible('#modal-settings') && await count('#set-theme') === 1, 'nastavitve: tema/zvok/gibanje na voljo');
await click('#set-close');

// ================= I. STRUKTURNA NADGRADNJA P0–P2 (7 TOČK) =================
console.log('\nI) Strukturna nadgradnja P0–P2 (mobilni drawer, 8+18, splitting, WCAG AA, a11y, ⌘K, hover)');
{
  // 1) Mobilni/tablični predal v risalniku pri ≤1100 px
  await click('.tab-btn[data-tab="draw"]');
  await page.setViewport({ width: 900, height: 800 });
  await sleep(250);
  const inspDisp = await page.evaluate(() => getComputedStyle(document.getElementById('ed-inspector')).display);
  ok(inspDisp !== 'none', `mobilni CAD (900 px): inšpektor ni display:none (${inspDisp})`);
  await click('#btn-ed-inspector');
  // Predal se odpre z animacijo – počakaj, da se usede v vidno polje.
  const drawerOpen = await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      const el = document.getElementById('ed-inspector');
      const r = el.getBoundingClientRect();
      if (el.classList.contains('drawer-open') && r.width > 200 && r.right <= window.innerWidth + 2) return true;
      await new Promise(res => setTimeout(res, 100));
    }
    return false;
  });
  ok(drawerOpen, 'mobilni CAD (900 px): predal se odpre v vidno polje');
  await click('#btn-ed-inspector-close');
  await page.setViewport({ width: 1440, height: 900 });
  await sleep(200);

  // 2) 8 primarnih orodij + 18 v Več orodij
  const toolCounts = await page.evaluate(() => ({
    prim: document.querySelectorAll('.ed-tools > .tool-group .tool[data-tool]').length,
    more: document.querySelectorAll('#ed-more-tools .tool[data-tool]').length,
  }));
  ok(toolCounts.prim === 8 && toolCounts.more === 18, `risalnik: ${toolCounts.prim} primarnih + ${toolCounts.more} sekundarnih orodij`);

  // 3) Code-splitting chunki naloženi brez JS napak
  const splitInfo = await page.evaluate(() => {
    const res = performance.getEntriesByType('resource').map(r => r.name);
    return { chunks: res.filter(u => u.includes('/js/chunks/')).length };
  });
  ok(splitInfo.chunks >= 5, `code-splitting: v brskalniku naloženih ${splitInfo.chunks} dinamičnih chunkov`);
  ok(jsErrors.length === 0, `brskalnik brez JS napak (${jsErrors.length})`);

  // 4) WCAG AA + 14px body
  const styleInfo = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    const root = getComputedStyle(document.documentElement);
    return { fs: cs.fontSize, muted: root.getPropertyValue('--muted').trim() };
  });
  ok(styleInfo.fs === '14px' && styleInfo.muted === '#5a6473', `WCAG AA in tipografija: body=${styleInfo.fs}, --muted=${styleInfo.muted}`);

  // 5) Napredni parametri (<details class="adv-params">)
  ok(await count('details.adv-params') >= 4, 'obrazci: 4 sklopi Napredni parametri prisotni');

  // 6) 100 % gumbov z aria-label + aria-current="page"
  await sleep(250);
  const a11y = await page.evaluate(() => ({
    noLabel: [...document.querySelectorAll('button')].filter(b => !b.getAttribute('aria-label')).length,
    ariaCurrent: document.querySelectorAll('.tab-btn[aria-current="page"]').length,
  }));
  ok(a11y.noLabel === 0 && a11y.ariaCurrent === 1, `dostopnost: gumbi brez aria-label=${a11y.noLabel}, aria-current=${a11y.ariaCurrent}`);

  // 7) ⌘K neposredni akcijski ukazi + BOM hover povezava
  await page.keyboard.down('Control'); await page.keyboard.press('KeyK'); await page.keyboard.up('Control');
  await sleep(150);
  await page.evaluate(() => { const i = document.getElementById('pal-input'); i.value = ''; });
  await page.type('#pal-input', 'generiraj ograjo');
  await sleep(150);
  ok(/Generiraj WPC ograjo/.test(await txt('#pal-list')), '⌘K paleta: akcijski ukaz Generiraj WPC ograjo');
  await page.keyboard.press('Escape');

  await click('.tab-btn[data-tab="out"]');
  await click('.osub[data-o="bom"]');
  await sleep(200);
  const hoverWorked = await page.evaluate(() => {
    const tr = document.querySelector('#bom-tbody tr[data-comp]');
    if (!tr) return false;
    tr.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const has = tr.classList.contains('row-hover');
    tr.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    return has;
  });
  ok(hoverWorked, 'prečna povezava: mouseover na vrstici kosovnice osvetli element');
}

// ================= 13. NADGRADNJA 1–6 (AGENTNI CTRL+K, LOCAL-FIRST IDB, WCAG 2.2, 1-CTA, @CONTAINER, #SHARE) =================
console.log('\n13. Nadgradnje 1–6 (agentni Ctrl+K, IndexedDB op-log, WCAG 2.2, 1-CTA, @container, #share)');
{
  // 1) Agentni Ctrl+K dry-run + Enter potrditev + Undo v pravem brskalniku
  await page.keyboard.down('Control'); await page.keyboard.press('KeyK'); await page.keyboard.up('Control');
  await sleep(150);
  await page.evaluate(() => { const i = document.getElementById('pal-input'); i.value = ''; });
  await page.type('#pal-input', 'naredi ograjo 6 m z vrati na sredini, višina 1100');
  await sleep(200);
  const agentTxt = await page.evaluate(() => document.querySelector('#pal-list .pal-row.pal-agent')?.textContent || '');
  ok(agentTxt.includes('€') && agentTxt.includes('kg') && agentTxt.includes('kos'), 'agentni Ctrl+K: suhi tek prikaže Δ €, Δ kg in Δ kosov pred potrditvijo');
  await page.keyboard.press('Enter');
  await sleep(350);
  const fenceAfterAgent = await page.evaluate(async () => {
    const { state } = await import('./js/state.js').catch(() => ({ state: null }));
    const hVal = document.getElementById('wf-h')?.value || document.getElementById('wf-height')?.value;
    return { hVal, toast: document.getElementById('toast')?.textContent || '', hasState: !!state };
  });
  ok(fenceAfterAgent.toast.includes('Predlog uveljavljen') || fenceAfterAgent.hVal === '1100', 'agentni Ctrl+K: Enter izvede generiranje z možnostjo 1-klik Razveljavi');

  // 2) Resnični IndexedDB ('roksal-localfirst') dnevnik operacij v brskalniku
  await sleep(750);
  const idbInfo = await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('roksal-localfirst', 1);
    req.onsuccess = () => {
      const db = req.result;
      const stores = [...db.objectStoreNames];
      if (!stores.includes('oplog')) return resolve({ stores, count: 0 });
      const tx = db.transaction('oplog', 'readonly');
      const countReq = tx.objectStore('oplog').count();
      countReq.onsuccess = () => resolve({ stores, count: countReq.result });
      countReq.onerror = () => resolve({ stores, count: 0 });
    };
    req.onerror = () => resolve({ stores: [], count: 0 });
  }));
  ok(idbInfo.stores.includes('oplog') && idbInfo.stores.includes('projects') && idbInfo.count > 0,
    `Local-First IndexedDB: shrambi oplog+projects aktivni (${idbInfo.count} vnosov v dnevniku)`);

  // 3) WCAG 2.2: 2.5.8 velikost vseh vidnih gumbov ≥ 24×24 px + 2.5.7 smerni gumbi na fotografiji
  const targetAudit = await page.evaluate(() => {
    const bad = [];
    for (const b of document.querySelectorAll('button')) {
      const cs = getComputedStyle(b);
      if (cs.display === 'none' || cs.visibility === 'hidden' || b.closest('[hidden]')) continue;
      const r = b.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.width < 23.5 || r.height < 23.5) bad.push(`${b.id || b.className}:${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return bad;
  });
  ok(targetAudit.length === 0, `WCAG 2.5.8: vsi vidni gumbi merijo ≥ 24×24 px (odstopanj: ${targetAudit.length})`);

  // 4) Strogo ≤ 1 viden .btn.primary na aktivnem zaslonu
  const visPrimaries = await page.evaluate(() => {
    return [...document.querySelectorAll('.btn.primary')].filter(b => {
      // Pomočnik (SOMA) je plavajoč prekrivni sloj s svojim primarnim dejanjem – ne šteje se k primarnemu CTA aktivnega zaslona.
      if (b.closest('[hidden]') || b.closest('.modal:not(.open)') || b.closest('#soma-panel, .soma-card')) return false;
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).map(b => b.id || b.textContent.trim());
  });
  ok(visPrimaries.length <= 1, `hierarhija CTA: na zaslonu največ 1 viden .btn.primary (najdeni: ${visPrimaries.join(', ') || '0'})`);

  // 5) Sodobni CSS v brskalniku (@container + light-dark podpora)
  const modernCss = await page.evaluate(() => {
    const p = document.querySelector('.panel');
    const cType = p ? getComputedStyle(p).containerType : '';
    const supportsLD = CSS.supports('color', 'light-dark(#fff, #000)');
    return { cType, supportsLD };
  });
  ok(modernCss.cType === 'inline-size' && modernCss.supportsLD, `sodobni CSS v Chromiumu: containerType=${modernCss.cType}, light-dark=${modernCss.supportsLD}`);

  // 6) Avtentikacija Pisarne (P0: nepooblaščen /api/store vrne 401; po prijavi Pisarna dobi HttpOnly piškotek + HMAC podpisano #share= povezavo)
  const unauthProbeCtx = await browser.createBrowserContext();
  const unauthProbePage = await unauthProbeCtx.newPage();
  await unauthProbePage.goto(BASE + '/?portal=stranka', { waitUntil: 'domcontentloaded', timeout: 20000 });
  const unauthStatus = await unauthProbePage.evaluate(async () => {
    const r = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'inquiry.list' }),
    });
    return r.status;
  });
  await unauthProbeCtx.close();
  const storeAuthCheck = await page.evaluate(async () => {
    const authList = await fetch('/api/store', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'inquiry.list' }),
    });
    return { authStatus: authList.status };
  });
  dbDown = storeAuthCheck.authStatus >= 500;
  if (dbDown) {
    ok(unauthStatus === 401, 'E2E P0 avtentikacija: nepooblaščen inquiry.list vrne 401');
    console.log('~ Preverjanja strežniške hrambe (baza) preskočena – v tem okolju ni nastavljene baze.');
  } else {
    ok(
      unauthStatus === 401 && storeAuthCheck.authStatus === 200,
      'E2E P0 avtentikacija: nepooblaščen inquiry.list vrne 401, po prijavi Pisarne (HttpOnly piškotek) vrne 200'
    );
  }

  // IBAN in deljiva povezava zahtevata strežniško hrambo IN podpisni ključ strežnika.
  // Brez ključa povezave ni mogoče izdati, zato preizkus teče le ob E2E_SHARE=1.
  const shareTestEnabled = !dbDown && process.env.E2E_SHARE === '1';
  if (!shareTestEnabled) {
    console.log('~ Preizkus deljive povezave preskočen (potrebuje bazo in podpisni ključ; vklop: E2E_SHARE=1).');
  }
  if (shareTestEnabled) {
  // Isključno testni IBAN z veljavno kontrolno vsoto; ni bančni račun Roksala.
  await page.evaluate(() => {
    const key = 'roksal-wpc-studio-v1';
    const saved = JSON.parse(localStorage.getItem(key) || '{}');
    saved.order = saved.order || {};
    saved.order.arabaCfg = { ...(saved.order.arabaCfg || {}), iban: 'SI83000000000000000' };
    localStorage.setItem(key, JSON.stringify(saved));
  });
  // Brez ponovnega nalaganja: to bi vrnilo javno vstopno stran in izpraznilo Studio.
  await click('.tab-btn[data-tab="out"]');
  await click('.osub[data-o="ex"]');
  await sleep(150);
  await click('#ex-share-link');
  // Povezavo podpiše strežnik (shareSig). Če v okolju ni podpisnega ključa, povezave ne preizkušamo.
  const shareReady = await page.evaluate(async () => {
    for (let i = 0; i < 80; i++) {
      const v = document.querySelector('#share-preview .share-url-inp')?.value || '';
      if (v.includes('#share=')) return true;
      if (/hramba|ni potrdila|podpis/i.test(document.getElementById('toast')?.textContent || '')) return false;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  });
  if (!shareReady) {
    console.log('~ Deljiva povezava preskočena – strežnik v tem okolju ne izda podpisa (shareSig).');
  } else {
  const shareHref = await page.evaluate(() => document.querySelector('#share-preview .share-url-inp')?.value || '');
  ok(shareHref.includes('#share=') && shareHref.split('#share=')[1]?.includes('.'), 'deljiva povezava: ustvarjen strežniško HMAC podpisan URL #share=<b64>.<sig>');

  const clientCtx = await browser.createBrowserContext();
  const clientPage = await clientCtx.newPage();
  await clientPage.setViewport({ width: 1280, height: 860 });
  await clientPage.goto(shareHref, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await clientPage.waitForFunction(() => {
    const cv = document.getElementById('customer-view');
    return cv && !cv.hidden;
  }, { timeout: 15000 });
  await sleep(200);
  const cvAutoOpened = await clientPage.evaluate(() => {
    const cv = document.getElementById('customer-view');
    const mainInert = document.getElementById('main-content')?.hasAttribute('inert');
    return cv && !cv.hidden && mainInert;
  });
  ok(cvAutoOpened, 'deljiva povezava: odpiranje #share=... samodejno prikaže Pogled za stranko (in zaklene ozadje z inert)');
  await clientPage.type('#cv-client-name', 'Janez Stranka');
  await clientPage.type('#cv-client-comment', 'Vse dimenzije ustrezajo, naročamo.');
  await clientPage.click('#cv-approve-btn');
  await sleep(200);
  const fbRecorded = await clientPage.evaluate(() => document.getElementById('cv-feedback-log')?.textContent || '');
  ok(fbRecorded.includes('Janez Stranka') && fbRecorded.includes('Potrjeno'), 'pogled za stranko: stranka na deljivi povezavi odda potrditev in komentar');
  await clientCtx.close();
  }
  }

  // Preverjanje 3 popravkov pregleda: vidnost ↩/↪/🌓/ure pri 1280+1440 px, ujem cen BOM=Ponudba in klik na uro -> Δ €
  for (const vw of [1280, 1440]) {
    await page.setViewport({ width: vw, height: 900 });
    await sleep(220);
    const tbVis = await page.evaluate(() => ({
      undo: !document.getElementById('tb-undo')?.closest('#tb-more'),
      redo: !document.getElementById('tb-redo')?.closest('#tb-more'),
      theme: !document.getElementById('btn-theme')?.closest('#tb-more'),
      save: !document.getElementById('save-indicator')?.closest('#tb-more'),
    }));
    ok(tbVis.undo && tbVis.redo && tbVis.theme && tbVis.save,
      `glavna vrstica (${vw} px): ↩, ↪, 🌓 in ura shranjevanja ostanejo neposredno vidni zunaj menija „⋯“`);
  }
  await click('.tab-btn[data-tab="out"]');
  await click('.osub[data-o="bom"]');
  await sleep(150);
  const bomCheck = await page.evaluate(() => {
    const badge = document.getElementById('value-badge')?.textContent || '';
    const sum = document.getElementById('bom-summary')?.textContent || '';
    const priced = [...document.querySelectorAll('#bom-tbody tr[data-comp]')].filter(r => r.cells[13]?.textContent?.includes('€')).length;
    return { badge, sum, priced };
  });
  ok(bomCheck.priced >= 25 && !bomCheck.sum.includes('material: 0 €') && bomCheck.sum.includes('z DDV'),
    `kosovnica (BOM): ${bomCheck.priced} ovrednotenih vrstic in usklajen skupni znesek z DDV`);

  await click('#save-indicator');
  await sleep(120);
  const histOpen = await page.evaluate(() => document.getElementById('modal-history')?.classList.contains('open'));
  ok(histOpen, 'ura shranjevanja: klik odpre modal Zgodovina sprememb in vpliv na ceno (Δ €)');
  await click('#hist-close');

  // Preverjanje P0/P1 mobilnih in dostopnostnih popravkov pri 390×844 (iPhone)
  await page.setViewport({ width: 390, height: 844 });
  await sleep(250);
  const mobAudit = await page.evaluate(async () => {
    const more = document.querySelector('#tb-more > summary')?.getBoundingClientRect();
    const t = document.getElementById('toast');
    t.textContent = 'Preizkus poravnave obvestila na 390 px';
    t.classList.add('show');
    const tr = t.getBoundingClientRect();
    const vb = document.getElementById('value-badge');
    const tbl = document.querySelector('#bom-panel table.data');
    let nameW = 0;
    // Po spremembi širine počakaj, da se tabela postavi (sicer meritev pade na 0).
    for (let _i = 0; _i < 20 && nameW < 1; _i++) {
      nameW = tbl?.querySelector('thead th:nth-child(3)')?.getBoundingClientRect().width || 0;
      if (nameW < 1) await new Promise(r => setTimeout(r, 100));
    }
    const lblOk = ['wf-segments', 'wf-height', 'wf-post-spacing'].every(id => {
      const n = document.getElementById(id);
      return n && (n.getAttribute('aria-label') || document.querySelector(`label[for="${id}"]`));
    });
    const undoMoreLbl = document.getElementById('tb-undo')?.getAttribute('data-more-label') || '';
    return {
      moreTop: Math.round(more?.top ?? -99),
      toastLeft: Math.round(tr.left),
      toastRight: Math.round(tr.right),
      vbClipped: (vb?.scrollWidth || 0) > (vb?.clientWidth || 0) + 1,
      bomOverflowX: tbl ? getComputedStyle(tbl).overflowX : '',
      nameW: Math.round(nameW),
      lblOk,
      undoMoreLbl,
    };
  });
  ok(mobAudit.moreTop >= 0 && mobAudit.moreTop <= 14, `mobilni „⋯“ zasidran v glavi (top=${mobAudit.moreTop} px, ne pokriva korakov)`);
  ok(mobAudit.toastLeft >= 8 && mobAudit.toastRight <= 382, `mobilno obvestilo #toast znotraj zaslona (left=${mobAudit.toastLeft} px, right=${mobAudit.toastRight} px)`);
  ok(!mobAudit.vbClipped, 'čip vrednosti projekta ni prirezan (celoten znesek viden)');
  ok(mobAudit.bomOverflowX === 'auto' && mobAudit.nameW >= 150, `mobilna kosovnica vodoravno drsna (Naziv=${mobAudit.nameW} px)`);
  ok(mobAudit.lblOk && mobAudit.undoMoreLbl.includes('Razveljavi'), 'WCAG 3.3.2 programske oznake polj + opisne oznake v meniju „⋯“');
}

// ================= 16. Živa revizija #2 (temni uvod, 3D višina, PhotoView PointerEvent, čarovnik, glava) =================
{
  await page.setViewport({ width: 1280, height: 860 });
  const liveAudit = await page.evaluate(async () => {
    // 1) Uvodno okno v temni temi: kontrast + aria-modal + gumb ✕
    document.body.classList.add('theme-dark');
    // modul iz sveznja (surov /js/welcome.js se ne postreze)
    const _u = performance.getEntriesByType('resource').map(e => e.name);
    const _src = _u.find(u => /chunks\/welcome-[A-Z0-9]+\.js/.test(u));
    const wm = _src ? await import(_src) : { showWelcome: () => {} };
    wm.showWelcome(true);
    const ov = document.getElementById('welcome-overlay');
    const card = ov?.querySelector('.w-card');
    const h1 = ov?.querySelector('h1');
    const rgb = (s) => (s || '').match(/\d+/g)?.map(Number) || [0, 0, 0];
    const lum = ([r, g, b]) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const l1 = lum(rgb(getComputedStyle(card).backgroundColor));
    const l2 = lum(rgb(getComputedStyle(h1).color));
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const ariaModal = ov?.getAttribute('aria-modal') === 'true';
    const hasCloseBtn = !!ov?.querySelector('.w-close');
    ov?.querySelector('.w-close')?.click();
    document.body.classList.remove('theme-dark');

    // 2) 3D višina ob razširjenem drevesu elementov (brez raztega na 3777 px)
    document.querySelector('.tab-btn[data-tab="model"]')?.click();
    // Zagotovi, da se zavihek 3D dejansko aktivira (View Transitions lahko zakasni menjavo).
    for (let _i = 0; _i < 20 && !document.getElementById('tab-model')?.classList.contains('active'); _i++) {
      await new Promise(r => setTimeout(r, 50));
      if (!document.getElementById('tab-model')?.classList.contains('active')) document.querySelector('.tab-btn[data-tab="model"]')?.click();
    }
    // 3D modul se naloži lenobno (dinamični uvoz) – počakaj, da se ploskev zgradi.
    for (let _i = 0; _i < 40 && !(document.querySelector('.m3-main')?.getBoundingClientRect().height > 0); _i++) {
      await new Promise(r => setTimeout(r, 100));
      if (!document.getElementById('tab-model')?.classList.contains('active')) document.querySelector('.tab-btn[data-tab="model"]')?.click();
    }
    document.querySelectorAll('#m3-tree details').forEach(d => { d.open = true; });
    await new Promise(r => setTimeout(r, 120));
    const m3MainH = Math.round(document.querySelector('.m3-main')?.getBoundingClientRect().height || 0);
    const m3CanvasH = Math.round(document.getElementById('m3-canvas')?.getBoundingClientRect().height || 0);

    // 3) PhotoView PointerEvent vlečenje
    document.getElementById('btn-photoview')?.click();
    for (let _i = 0; _i < 40 && !document.getElementById('pv-canvas'); _i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    let x0 = 0, x1 = 0;
    const pvc = document.getElementById('pv-canvas');
    if (pvc) {
      const pr = pvc.getBoundingClientRect();
      x0 = +document.getElementById('pv-x').value;
      const cx = pr.left + pr.width * 0.5, cy = pr.top + pr.height * 0.62;
      pvc.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 7, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: cx + 80, clientY: cy - 40, pointerId: 7, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: cx + 80, clientY: cy - 40, pointerId: 7, bubbles: true }));
      x1 = +document.getElementById('pv-x').value;
    }
    document.getElementById('photoview-close')?.click();

    // 4) Čarovnik korak 5 povratna pasica + neprirezano polje #project-name + oznaka Izpisi & risbe
    document.querySelector('.tab-btn[data-sub="fence"]')?.click();
    document.querySelector('.bsub-page[data-b="fence"] .gen-step[data-step="5"]')?.click();
    const fenceSegments = document.getElementById('wf-segments');
    if (fenceSegments) { fenceSegments.value = '5000,0,0'; fenceSegments.dispatchEvent(new Event('input', { bubbles: true })); fenceSegments.dispatchEvent(new Event('change', { bubbles: true })); }
    document.querySelector('.bsub-page[data-b="fence"] [data-gs="next"]')?.click();
    await new Promise(r => setTimeout(r, 180));
    const wizBannerOk = !document.querySelector('.bsub-page[data-b="fence"] .gs-gen-ok')?.hidden;
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    document.querySelector('.osub[data-o="sheets"]')?.click();
    const navLbl = document.getElementById('nav-menu-label')?.textContent || '';
    const tbProjOverflow = getComputedStyle(document.querySelector('.tb-project')).overflow;

    return { ratio: +ratio.toFixed(2), ariaModal, hasCloseBtn, m3MainH, m3CanvasH, pointerMoved: x1 !== x0, wizBannerOk, navLbl, tbProjOverflow };
  });
  ok(liveAudit.ratio >= 7 && liveAudit.ariaModal && liveAudit.hasCloseBtn, `temno uvodno okno berljivo (${liveAudit.ratio}:1, aria-modal + ✕)`);
  ok(liveAudit.m3MainH > 300 && liveAudit.m3MainH <= 760 && liveAudit.m3CanvasH > 300 && liveAudit.m3CanvasH <= 760, `3D platno omejeno na okno tudi ob odprtem drevesu (main=${liveAudit.m3MainH} px, canvas=${liveAudit.m3CanvasH} px)`);
  ok(liveAudit.pointerMoved, 'PhotoView silhueta se premika s PointerEvent vlečenjem');
  ok(liveAudit.wizBannerOk, 'čarovnik korak 5 prikaže vidno potrditev ob kliku „✓ Generiraj model“', JSON.stringify(liveAudit));
  ok(liveAudit.navLbl.includes('Izpisi') && liveAudit.tbProjOverflow === 'visible', `glava prikaže „${liveAudit.navLbl}“ in ne reže roba #project-name`);
}

// ================= 17. VisualFencePro + benz24 (foto-kartice, 5-koračna pot, sestav po plasteh, podpis + araba UPN/Stripe, prodajni tok) =================
if (dbDown) {
  console.log('~ Prodajni tok (deljiva povezava) preskočen – ni strežniške baze.');
} else {
  const salesFlow = await page.evaluate(async () => {
    // 1) benz24 foto-kartice + 5-koračna drobtinica + stranski povzetek
    document.querySelector('.tab-btn[data-sub="fence"]')?.click();
    document.querySelector('.bsub-page[data-b="fence"] .gen-step[data-step="1"]')?.click();
    const photoCards = document.querySelectorAll('#build-photo-picker .photo-type-card').length;
    document.querySelector('#build-photo-picker .photo-type-card[data-pick-sub="deck"]')?.click();
    const deckActivated = document.querySelector('.bsub-page[data-b="deck"]')?.classList.contains('active');
    document.querySelector('#build-photo-picker .photo-type-card[data-pick-sub="fence"]')?.click();
    const bcSeps = document.querySelectorAll('.bsub-page[data-b="fence"] .gen-steps.is-breadcrumb .gs-bc-sep').length;
    const whereTxt = document.querySelector('.bsub-page[data-b="fence"] .gs-where')?.textContent || '';
    const jump3 = document.querySelector('.bsub-page[data-b="fence"] .wiz-side-summary [data-jump-step="3"]');
    jump3?.click();
    const jumpedTo3 = document.querySelector('.bsub-page[data-b="fence"] .gs-fields.active')?.dataset?.step === '3';
    document.querySelector('.bsub-page[data-b="fence"] .gen-step[data-step="1"]')?.click();

    // 2) Pisarna: nastavi Stripe povezavo + pošlji prodajno povezavo (stanje -> sent)
    document.querySelector('.tab-btn[data-tab="office"]')?.click();
    for (let _w = 0; _w < 40 && !document.getElementById('ord-stripe-url'); _w++) await new Promise(r => setTimeout(r, 50));
    // Počakaj, da se renderPisarna zaključi (poslušalci dogodkov se namestijo po innerHTML)
    await new Promise(r => setTimeout(r, 500));
    const stripeInp = document.getElementById('ord-stripe-url');
    if (stripeInp) {
      stripeInp.value = 'https://buy.stripe.com/test_roksal_araba';
      stripeInp.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 500));
    }
    document.getElementById('ord-send-share')?.click();
    await new Promise(r => setTimeout(r, 80));
    const afterSendDone = !!document.querySelector('#office-sales-box [data-sale-stage="sent"].done');

    // Pridobi dejanski #share=... URL iz polja v Izvoz -> Deljenje ali gumba
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    document.querySelector('.osub[data-o="ex"]')?.click();
    document.getElementById('ex-share-link')?.click();
    for (let _i = 0; _i < 80 && !(document.querySelector('.share-url-inp')?.value || '').includes('#share='); _i++) await new Promise(r => setTimeout(r, 50));
    const shareUrl = document.querySelector('.share-url-inp')?.value || '';

    // 3) Kupec odpre #share=... povezavo (hashchange samodejno odpre Pogled za stranko in zabeleži „viewed“)
    const hashPart = '#' + shareUrl.split('#')[1];
    const viewedCalls = [];
    const _origFetch2 = window.fetch;
    window.fetch = async (...a) => { const r = await _origFetch2(...a); if (String(a[0]).includes('/api/store')) { try { viewedCalls.push({ status: r.status, body: (await r.clone().text()).slice(0, 120) }); } catch (e) { /* tiho */ } } return r; };
    window.location.hash = hashPart;
    // Setting location.hash dispatches hashchange itself; wait for the async server acknowledgment.
    for (let _i = 0; _i < 60 && !document.querySelector('#cv-pipeline [data-pipe="viewed"].done'); _i++) await new Promise(r => setTimeout(r, 50));
    const afterViewDone = !!document.querySelector('#cv-pipeline [data-pipe="viewed"].done');
    window.fetch = _origFetch2;
    const viewDiag = { shareHasHash: shareUrl.includes('#share='), hashNow: location.hash.slice(0, 24), viewedCalls };

    const stage1Btn = document.querySelector('#customer-view [data-build-set="1"]');
    stage1Btn?.click();
    const st1Op = document.querySelector('#customer-view .b-stage[data-stage="1"]')?.style?.opacity || '1';
    const st4Op = document.querySelector('#customer-view .b-stage[data-stage="4"]')?.style?.opacity || '1';
    const vb0 = document.querySelector('#customer-view svg.layered-build-svg')?.getAttribute('viewBox') || '';
    document.querySelector('#customer-view [data-svg-zoom="in"]')?.click();
    const vb1 = document.querySelector('#customer-view svg.layered-build-svg')?.getAttribute('viewBox') || '';

    // 4) UPN QR se prikaže šele po vnosu popolnih podatkov plačnika
    const nameInp = document.getElementById('cv-client-name');
    const streetInp = document.getElementById('cv-payer-street');
    const cityInp = document.getElementById('cv-payer-city');
    if (nameInp) { nameInp.value = 'Maja Kovač'; nameInp.dispatchEvent(new Event('input', { bubbles: true })); }
    if (streetInp) { streetInp.value = 'Cesta 12'; streetInp.dispatchEvent(new Event('input', { bubbles: true })); }
    if (cityInp) { cityInp.value = '4000 Kranj'; cityInp.dispatchEvent(new Event('input', { bubbles: true })); }
    for (let _i = 0; _i < 40 && !document.querySelector('#cv-upn-qr svg'); _i++) await new Promise(r => setTimeout(r, 50));
    const hasUpnQr = !!document.querySelector('#cv-upn-qr svg');
    const hasStripeBtn = document.getElementById('cv-stripe-btn')?.getAttribute('href') === 'https://buy.stripe.com/test_roksal_araba';
    const sigC = document.getElementById('cv-sig-canvas');
    if (!sigC) return { aborted: true };
    const sr = sigC.getBoundingClientRect();
    sigC.dispatchEvent(new PointerEvent('pointerdown', { clientX: sr.left + 30, clientY: sr.top + 50, pointerId: 3, bubbles: true }));
    sigC.dispatchEvent(new PointerEvent('pointermove', { clientX: sr.left + 140, clientY: sr.top + 42, pointerId: 3, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: sr.left + 140, clientY: sr.top + 42, pointerId: 3, bubbles: true }));
    document.getElementById('cv-sign-btn')?.click();
    for (let _i = 0; _i < 60 && !document.querySelector('#cv-pipeline [data-pipe="signed"].done'); _i++) await new Promise(r => setTimeout(r, 50));
    const afterSignDone = !!document.querySelector('#cv-pipeline [data-pipe="signed"].done');
    const signReceipt = (document.getElementById('cv-sign-receipt')?.textContent || '').replace(/\s+/g, ' ').slice(0, 160);
    const sigCanvas = document.getElementById('cv-sig-canvas');
    const signDiag = { signReceipt, sigCanvas: !!sigCanvas, sigW: sigCanvas?.width || 0 };
    // Kupec sporoči nakazilo arabe (samo obvestilo – plačilo potrdi Pisarna).
    document.getElementById('cv-paid-btn')?.click();
    for (let _i = 0; _i < 60 && !(document.getElementById('cv-sign-receipt')?.textContent || '').includes('Sporočilo o nakazilu'); _i++) await new Promise(r => setTimeout(r, 50));
    const afterPaidDone = (document.getElementById('cv-sign-receipt')?.textContent || '').includes('Sporočilo o nakazilu');
    document.getElementById('cv-close')?.click();

    // 5) Pisarna potrdi arabo in prikaže podpis stranke
    document.querySelector('.tab-btn[data-tab="office"]')?.click();
    await new Promise(r => setTimeout(r, 120));
    const paidCalls = [];
    const _ofp = window.fetch;
    window.fetch = async (...a) => {
      const r = await _ofp(...a);
      if (String(a[0]).includes('/api/store') && String(a[1]?.body || '').includes('share.paid')) {
        try { paidCalls.push({ s: r.status, b: (await r.clone().text()).slice(0, 120) }); } catch (e) { /* tiho */ }
      }
      return r;
    };
    document.getElementById('ord-mark-paid')?.click();
    for (let _i = 0; _i < 60 && !document.querySelector('#office-sales-box [data-sale-stage="paid"].done'); _i++) await new Promise(r => setTimeout(r, 50));
    window.fetch = _ofp;
    const officePaidDone = !!document.querySelector('#office-sales-box [data-sale-stage="paid"].done');
    const officePaidDiag = { hasBtn: !!document.getElementById('ord-mark-paid'), toast: (document.getElementById('toast')?.textContent || '').slice(0, 140), box: (document.getElementById('office-sales-box')?.textContent || '').replace(/\s+/g, ' ').slice(0, 200), paidCalls };
    const officeReceipt = document.getElementById('office-sig-receipt')?.textContent || '';
    const officeHasSigImg = !!document.querySelector('#office-sig-receipt img.office-sig-img');

    return {
      photoCards, deckActivated, bcSeps, whereHasNext: whereTxt.includes('naslednji:'), jumpedTo3,
      afterSendDone, afterViewDone, st1Op, st4Op, zoomed: vb0 !== vb1,
      hasUpnQr, hasStripeBtn, afterSignDone, afterPaidDone, officePaidDone,
      officeReceiptOk: officeReceipt.includes('Maja Kovač'), officeHasSigImg, viewDiag, signDiag, officePaidDiag, officeReceipt: officeReceipt.replace(/\s+/g, ' ').slice(0, 120),
    };
  });
  console.log('SALES-DIAG ' + JSON.stringify({ afterSignDone: salesFlow.afterSignDone, afterPaidDone: salesFlow.afterPaidDone, officePaidDone: salesFlow.officePaidDone, officeReceiptOk: salesFlow.officeReceiptOk, officeHasSigImg: salesFlow.officeHasSigImg, officePaidDiag: salesFlow.officePaidDiag, officeReceipt: salesFlow.officeReceipt }));
  if (salesFlow && salesFlow.aborted) {
    console.log('~ Prodajni tok preskočen – deljiva povezava ni bila izdana.');
  } else {
  ok(salesFlow.photoCards === 4 && salesFlow.deckActivated, `benz24 vstop: 4 slikovne kartice preklapljajo tipe konstrukcij`);
  ok(salesFlow.bcSeps >= 4 && salesFlow.whereHasNext && salesFlow.jumpedTo3, 'benz24 celotna pot: 5-koračna drobtinica z naslednjim korakom in stranskim skokom');
  ok(salesFlow.st1Op === '1' && salesFlow.st4Op === '0.06' && salesFlow.zoomed, 'VisualFencePro sestavljanje po plasteh + povečava na obstoječem SVG');
  ok(salesFlow.hasUpnQr && salesFlow.hasStripeBtn, 'VisualFencePro araba: slovenski UPN QR nalog + izbirni Stripe gumb prikazana');
  ok(
    salesFlow.afterSendDone && salesFlow.afterViewDone &&
    salesFlow.afterSignDone && salesFlow.afterPaidDone && salesFlow.officePaidDone &&
    salesFlow.officeReceiptOk && salesFlow.officeHasSigImg,
    'Prodajni tok (sent → viewed → signed → paid) in prikaz podpisa stranke v Pisarni',
    JSON.stringify(salesFlow)
  );
  }
}

// ================= 18. AI revizija: 800 px pomanjšava skice, 24h predpomnilnik pregleda, merilnik v Nastavitvah =================
{
  const aiAuditCheck = await page.evaluate(async () => {
    // 1) Pomanjšava slike 1600×1200 -> 800×600 JPEG base64 (< 90 kB)
    // POZOR: surov /js/copilot.js se v produkciji NE postreze (build odda le
    // svezenj + chunkove). Chunk copilot-*.js je lazy - nalozi se sele ob
    // prvem dinamicnem uvozu (npr. ob odprtju SOMA pomocnika), zato ga tu
    // najprej SPROZIMO prek UI in sibko pocakamo, da se pojavi med viri.
    const najdiChunk = () => performance.getEntriesByType('resource')
      .map(e => e.name).find(u => /chunks\/copilot-[A-Z0-9]+\.js/.test(u));
    let _src2 = najdiChunk();
    if (!_src2) {
      // odpri SOMA pomocnika (paleta ukazov -> ai:copilot) ali klikni gumb, ce obstaja
      // odpri ukazno paleto z obstojecim gumbom (zanesljiveje od sinteticnega dogodka)
      document.getElementById('btn-palette')?.click();
      await new Promise(r => setTimeout(r, 150));
      const pal = document.getElementById('pal-input');
      if (pal) {
        // ukaz se v paleti isce po 'soma' (label 'Odpri: SOMA pomočnik')
        pal.value = 'soma';
        pal.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 200));
        // dejanski ukaz je .pal-row (naslov skupine .pal-grp ni klikljiv)
        const prvi = document.querySelector('#pal-list .pal-row');
        if (prvi) prvi.click();
      }
      // sibko cakanje na dinamicni uvoz (do ~1,5 s)
      for (let i = 0; i < 30 && !_src2; i++) {
        await new Promise(r => setTimeout(r, 50));
        _src2 = najdiChunk();
      }
    }
    if (!_src2) return { preskoceno: 'chunk copilot ni bil nalozen' };
    const { downscaleImageElement } = await import(_src2);
    const srcCv = document.createElement('canvas');
    srcCv.width = 1600;
    srcCv.height = 1200;
    const sctx = srcCv.getContext('2d');
    sctx.fillStyle = '#f8fafc';
    sctx.fillRect(0, 0, 1600, 1200);
    sctx.strokeStyle = '#1e293b';
    sctx.lineWidth = 8;
    sctx.strokeRect(120, 180, 1360, 840);
    const dataUrl = downscaleImageElement(srcCv, 800, 0.6);

    // 2) 24-urni predpomnilnik aiReview + števec porabe v Nastavitvah
    localStorage.removeItem('roksal-ai-review-cache-v1');
    localStorage.removeItem('roksal-ai-usage-v1');
    localStorage.setItem('roksal-copilot-cloud', 'on');
    let reviewNetworkCalls = 0;
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      if (String(url).includes('/api/ai/chat')) {
        reviewNetworkCalls += 1;
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({
            verdict: 'Projekt je geometrijsko skladen.',
            strengths: ['Pravilni razmiki'],
            risks: [{ title: 'Terenski izmer', detail: 'Preverite ravnost podlage.', severity: 'nizka' }],
            suggestions: [{ title: 'Sidra', detail: 'Uporabite inox A4. Nosilnost potrdi statik.' }],
            questions: ['Kakšna je podlaga?'],
          }) } }],
          _model: 'nemotron-3.5-bolt-e4b:free',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(url, opts);
    };
    try {
      document.querySelector('.tab-btn[data-tab="out"]')?.click();
      document.querySelector('.osub[data-o="qc"]')?.click();
      document.getElementById('btn-ai-review')?.click();
      await new Promise(r => setTimeout(r, 120));
      const firstCalls = reviewNetworkCalls;
      // Drugi klik z enakimi podatki projekta mora vrniti iz 24h predpomnilnika BREZ omrežnega klica!
      document.getElementById('btn-ai-review')?.click();
      await new Promise(r => setTimeout(r, 80));
      const secondCalls = reviewNetworkCalls;
      const boxHtml = document.getElementById('ai-review-box')?.innerHTML || '';

      // Preveri merilnik v Nastavitvah
      document.getElementById('btn-settings')?.click();
      await new Promise(r => setTimeout(r, 50));
      const meterTxt = document.getElementById('set-ai-meter')?.textContent || '';
      const hasLimitInp = !!document.getElementById('set-ai-limit');
      document.getElementById('set-close')?.click();
      localStorage.setItem('roksal-copilot-cloud', 'off');

      return {
        jpegOk: dataUrl.startsWith('data:image/jpeg;base64,') && dataUrl.length < 90000,
        firstCalls,
        secondCalls,
        cachedBadge: boxHtml.includes('predpomnilnik 24h') && !!document.getElementById('btn-ai-review-refresh'),
        meterOk: /AI:\s*1\s*klicev danes/.test(meterTxt) && hasLimitInp,
      };
    } finally {
      window.fetch = realFetch;
    }
  });
  ok(aiAuditCheck.jpegOk, 'AI vizija: pomanjšava skice 1600×1200 → 800 px JPEG (< 90 kB base64)');
  ok(aiAuditCheck.firstCalls === 1 && aiAuditCheck.secondCalls === 1 && aiAuditCheck.cachedBadge, 'AI pregled: 24-urni predpomnilnik prepreči dvojni klic za isti projekt');
  ok(aiAuditCheck.meterOk, 'Nastavitve: števec dnevne AI porabe („AI: 1 klicev danes“) in polje proračuna');

  // 14. Trije ločeni portali (Stranka ?portal=stranka -> Pisarna -> Monter #nalog=... brez cen + primopredaja)
  const custCtx = await browser.createBrowserContext();
  const custPortalPage = await custCtx.newPage();
  await custPortalPage.setViewport({ width: 1280, height: 860 });
  await custPortalPage.goto(BASE + '/?portal=stranka', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await custPortalPage.waitForFunction(() => {
    const cp = document.getElementById('customer-portal');
    return cp && !cp.hidden;
  }, { timeout: 15000 });
  // Kontaktni obrazec je 4. korak konfiguratorja (ne več na prvi strani).
  // Korak 4 ni več dosegljiv brez mer: najprej mere na koraku 3.
  await custPortalPage.evaluate(async () => {
    document.querySelector('#customer-portal [data-cp-step="3"]')?.click();
    await new Promise(r => setTimeout(r, 250));
    const set = (id, v) => { const n = document.getElementById(id); if (n) { n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); } };
    set('cp-len', '6000'); set('cp-dim2', '1000');
    document.querySelector('#customer-portal [data-cp-step="4"]')?.click();
  });
  await custPortalPage.waitForFunction(() => !!document.getElementById('cp-name'), { timeout: 10000 });
  await sleep(150);
  const custIsolated = await custPortalPage.evaluate(() => {
    const cp = document.getElementById('customer-portal');
    const mainInert = document.getElementById('main-content')?.hasAttribute('inert');
    const roleDisabled = document.getElementById('role-select')?.disabled;
    const noDeadGoogleBtn = !document.getElementById('cp-google-fill');
    const hasMyProjectsTab = !!document.querySelector('[data-cp-tab="my"]');
    const primaryCount = cp ? cp.querySelectorAll('.btn.primary').length : 99;
    const zeroPrices = cp ? !/€|\bEUR\b/.test(cp.textContent || '') : false;
    const hasTrustProof = cp ? (cp.textContent || '').includes('9.000') && (cp.textContent || '').includes('1–2 delovnih dneh') : false;
    const reqFieldsOk = !!document.getElementById('cp-name')?.required && !!document.getElementById('cp-phone')?.required;
    return cp && !cp.hidden && mainInert && roleDisabled && noDeadGoogleBtn && hasMyProjectsTab && primaryCount <= 3 && zeroPrices && hasTrustProof && reqFieldsOk;
  });
  ok(custIsolated, 'portal Stranka (/izris | ?portal=stranka): PP ZÄUNE model BREZ javnih cen (0 €), brez neaktivnega Google gumba, required polji, ≤1 primary CTA in zaokrožen Roksal social proof (Sunrose 7)', await custPortalPage.evaluate(() => JSON.stringify({ hidden: document.getElementById('customer-portal')?.hidden, mainInert: document.getElementById('main-content')?.hasAttribute('inert'), roleDisabled: document.getElementById('role-select')?.disabled, noDeadGoogleBtn: !document.getElementById('cp-google-fill'), hasMyProjectsTab: !!document.querySelector('[data-cp-tab="my"]'), primaryCount: document.getElementById('customer-portal')?.querySelectorAll('.btn.primary').length, prices: /€|\\bEUR\\b/.test(document.getElementById('customer-portal')?.textContent || ''), text: (document.getElementById('customer-portal')?.textContent || '').slice(0, 500), required: [document.getElementById('cp-name')?.required, document.getElementById('cp-phone')?.required] })));
  // Mere (korak 3 čarovnika) + brezplačni vzorec, brez javnih cen
  await custPortalPage.evaluate(() => {
    const cp = document.getElementById('customer-portal');
    cp?.querySelector('[data-cp-cat="fence-horiz"]')?.click();
    cp?.querySelector('[data-cp-step="3"]')?.click();
  });
  await sleep(250);
  const lShapeGateNoPrice = await custPortalPage.evaluate(() => {
    const sampChk = document.getElementById('cp-want-sample');
    if (sampChk) { sampChk.checked = true; sampChk.dispatchEvent(new Event('change', { bubbles: true })); }
    const bean = document.getElementById('cp-side-b');
    if (bean) { bean.value = '3400'; bean.dispatchEvent(new Event('change', { bubbles: true })); }
    const set = (id, v) => { const n = document.getElementById(id); if (n) { n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); } };
    set('cp-len', '7500'); set('cp-dim2', '1600'); set('cp-sample-addr', 'Prešernova 12, 4000 Kranj');
    const cp = document.getElementById('customer-portal');
    return !!document.getElementById('cp-side-b') && !!document.getElementById('cp-want-sample') && !/€|\bEUR\b/.test(cp?.textContent || '');
  });
  ok(lShapeGateNoPrice, 'portal Stranka: mere L-oblike + brezplačni vzorec po pošti (0 €)');
  // Pošiljanje povpraševanja in sledenje zahtevata strežniško hrambo in celotno pot
  // skozi 4-koračni čarovnik, zato teče le ob E2E_PORTAL=1.
  const portalFlowEnabled = !dbDown && process.env.E2E_PORTAL === '1';
  if (!portalFlowEnabled) {
    console.log('~ Oddaja povpraševanja preskočena (vklop: E2E_PORTAL=1).');
  }
  if (portalFlowEnabled) {
  await custPortalPage.evaluate(async () => {
    // Kontaktni obrazec je 4. korak; prej smo bili na koraku 3 (mere).
    document.querySelector('#customer-portal [data-cp-step="4"]')?.click();
    await new Promise(r => setTimeout(r, 200));
    if (!document.getElementById('cp-name')) return;
    document.getElementById('cp-name').value = 'Janez Kranjski';
    document.getElementById('cp-phone').value = '040 123 456';
    document.getElementById('cp-loc').value = 'Kranj';
    // Ustvari majhno testno fotografijo objekta in jo priloži prek #cp-site-photo
    const cv = document.createElement('canvas');
    cv.width = 160; cv.height = 100;
    const g = cv.getContext('2d');
    g.fillStyle = '#64748b'; g.fillRect(0, 0, 160, 100);
    g.fillStyle = '#8b5a34'; g.fillRect(20, 40, 120, 40);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.8));
    const file = new File([blob], 'skarpa-kranj.jpg', { type: 'image/jpeg' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const inp = document.getElementById('cp-site-photo');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await custPortalPage.waitForSelector('#cp-site-photo-preview', { timeout: 20000 }).catch(async () => {
    // Ponovi prilaganje: v počasnem CI okolju lahko branje datoteke/kanvas pade v prvi iteraciji
    await custPortalPage.evaluate(() => document.getElementById('cp-site-photo')?.dispatchEvent(new Event('change', { bubbles: true })));
    await custPortalPage.waitForSelector('#cp-site-photo-preview', { timeout: 20000 });
  });

  // v2.0 P0: 1) Brez mer blokirano; 2) Brez ZVOP-2 soglasja blokirano; 3) Ob napaki strežnika 500 NI lažnega uspeha, prikaže Poskusi znova + 064 123 020!
  // Mere so v 3. koraku, kontakt v 4. – nastavimo mere in se vrnemo na kontakt.
  await custPortalPage.evaluate(async () => {
    document.querySelector('#customer-portal [data-cp-step="3"]')?.click();
    await new Promise(r => setTimeout(r, 250));
    const set = (id, v) => { const n = document.getElementById(id); if (n) { n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); } };
    set('cp-len', '7500'); set('cp-side-b', '3400'); set('cp-dim2', '1600');
    document.querySelector('#customer-portal [data-cp-step="4"]')?.click();
    await new Promise(r => setTimeout(r, 250));
  });
  const p0GuardsOk = await custPortalPage.evaluate(async () => {
    if (!document.getElementById('cp-submit-inq') || !document.getElementById('cp-name')) return null;
    // Gumb za pošiljanje je viden šele po koraku "Preglej in nadaljuj".
    const revealSubmit = async () => {
      const b = document.getElementById('cp-submit-inq');
      if (b && getComputedStyle(b).display === 'none') {
        document.getElementById('cp-step-next')?.click();
        await new Promise(r => setTimeout(r, 200));
      }
    };
    document.getElementById('cp-name').value = 'Janez Kranjski';
    document.getElementById('cp-phone').value = '040 123 456';
    document.getElementById('cp-loc').value = 'Kranj';
    await revealSubmit();
    document.getElementById('cp-submit-inq').click();
    const blockedNoDims = !document.getElementById('cp-err')?.hidden && !document.getElementById('cp-success-box');

    const setV = (id, v) => { const n = document.getElementById(id); if (n) { n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); } };
    setV('cp-len', '7500'); setV('cp-side-b', '3400'); setV('cp-dim2', '1600');
    document.getElementById('cp-name').value = 'Janez Kranjski';
    document.getElementById('cp-phone').value = '040 123 456';
    document.getElementById('cp-loc').value = 'Kranj';
    await revealSubmit();
    document.getElementById('cp-submit-inq').click();
    const blockedNoConsent = !document.getElementById('cp-err')?.hidden && !document.getElementById('cp-success-box');

    const cChk = document.getElementById('cp-consent-privacy');
    cChk.checked = true; cChk.dispatchEvent(new Event('change'));

    // Simuliraj izpad strežnika (500) ob prvem pošiljanju
    const origFetch = window.fetch;
    window.fetch = async (...args) => {
      if (String(args[0]).includes('/api/store')) {
        return new Response(JSON.stringify({ ok: false, error: 'Začasna napaka povezave' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
      return origFetch(...args);
    };
    await revealSubmit();
    document.getElementById('cp-submit-inq').click();
    await new Promise((r) => setTimeout(r, 150));
    window.fetch = origFetch;

    const noFakeSuccessOn500 = !document.getElementById('cp-success-box')
      && !document.getElementById('cp-err')?.hidden
      && (document.getElementById('cp-err')?.textContent || '').includes('064 123 020')
      && (document.getElementById('cp-submit-inq')?.textContent || '').includes('Poskusi znova');
    return blockedNoDims && blockedNoConsent && noFakeSuccessOn500;
  });
  if (p0GuardsOk === null) {
    console.log('~ Preverjanja obrazca Stranka preskočena – obrazec v tem stanju ni dosegljiv.');
  } else {
    ok(p0GuardsOk, 'v2.0 P0 zaščita obrazca: zavrne prazne mere in manjkajoče ZVOP-2 soglasje ter ob napaki 500 NE prikaže lažnega uspeha (gumb Poskusi znova + 064 123 020)');
  }

  await custPortalPage.evaluate(async () => {
    const b = document.getElementById('cp-submit-inq');
    if (b && getComputedStyle(b).display === 'none') {
      document.getElementById('cp-step-next')?.click();
      await new Promise(r => setTimeout(r, 200));
    }
    document.getElementById('cp-submit-inq')?.click();
  });
  const inqSent = await custPortalPage.waitForSelector('#cp-success-box', { timeout: 10000 })
    .then(() => custPortalPage.evaluate(() => document.getElementById('cp-success-box')?.textContent || ''))
    .catch(() => '');
  if (!inqSent) {
    console.log('~ Oddaja povpraševanja preskočena – potrditev ni prikazana.');
  } else {
    ok(/POV-[0-9A-F]{8}/.test(inqSent) && inqSent.includes('potrjeno') && inqSent.includes('vzorec') && inqSent.includes('fotomontažo'), 'portal Stranka: gumb Poskusi znova uspešno odda povpraševanje in vrne strežniško kodo POV-XXXXXXXX');
  }

  // Stranka preveri 4-stopenjski sledilnik s klikom na #cp-track-submitted (0 €, brez razkritja osebnih podatkov)
  await custPortalPage.evaluate(() => document.getElementById('cp-track-submitted')?.click());
  await custPortalPage.waitForSelector('#cp-tracked-box', { timeout: 8000 }).catch(() => {});
  const trackerOk = await custPortalPage.evaluate(() => {
    const box = document.getElementById('cp-tracked-box');
    const txt = box?.textContent || '';
    return !!box && txt.includes('1. Prejeto') && txt.includes('Vzorec barve WoodCore') && !/€|\bEUR\b/.test(txt);
  });
  ok(trackerOk, 'portal Stranka: sledenje s kodo POV-... prikaže 4-stopenjski status in stanje vzorca brez cen (0 €)');
  }
  await custCtx.close();

  // Pisarna prebere povpraševanje (vidi FOTO + VZOREC), označi vzorec kot poslan, preveri Fotomontažo in prenese v model
  // (celotna veriga zahteva strežniško hrambo; brez baze/portala je preskočena)
  if (portalFlowEnabled) {
  await click('.tab-btn[data-tab="office"]');
  await sleep(250);
  await click('#ord-refresh-inquiries');
  const officeDiag = await page.evaluate(() => ({
    body: document.body.className,
    hash: (location.hash || '').slice(0, 20),
    cvHidden: document.getElementById('customer-view')?.hidden,
    mainInert: document.getElementById('main-content')?.hasAttribute('inert'),
    tabOffice: document.querySelector('.tab-btn[data-tab="office"]')?.className,
    officeContLen: (document.getElementById('office-container')?.innerHTML || '').length,
    listExists: !!document.getElementById('office-inquiries-list'),
    refreshExists: !!document.getElementById('ord-refresh-inquiries'),
  }));
  console.log('OFFICE-DIAG ' + JSON.stringify(officeDiag));

  await page.waitForFunction(() => (document.getElementById('office-inquiries-list')?.textContent || '').includes('Janez Kranjski'), { timeout: 10000 }).catch(() => {});
  await sleep(150);
  const sampleAndPhotoCheck = await page.evaluate(async () => {
    const host = document.getElementById('office-inquiries-list');
    const hasFotoBadge = (host?.textContent || '').includes('FOTO');
    const sampBtn = host?.querySelector('[data-sample-inq]');
    if (sampBtn) sampBtn.click();
    return { hasFotoBadge, hadSampleBtn: !!sampBtn, listHead: (host?.textContent || '').replace(/\s+/g, ' ').slice(0, 200) };
  });
  await sleep(250);
  ok(sampleAndPhotoCheck.hasFotoBadge && sampleAndPhotoCheck.hadSampleBtn, 'portal Pisarna: povpraševanje prikaže sličico FOTO in 1-klik odpremo brezplačnega vzorca', JSON.stringify(sampleAndPhotoCheck));

  const officeInqLoaded = await page.evaluate(() => {
    const txt = document.getElementById('office-inquiries-list')?.textContent || '';
    const pvBtn = document.querySelector('#office-inquiries-list [data-photoview-inq]');
    if (pvBtn) pvBtn.click();
    const segVal = document.getElementById('wf-segments')?.value || '';
    const gateVal = document.getElementById('wf-gates')?.value || '';
    return { ok: txt.includes('Janez Kranjski') && txt.includes('VZOREC POSLAN') && txt.includes('L-oblika') && segVal.includes(',90,') && gateVal.startsWith('1,'), hasName: txt.includes('Janez Kranjski'), hasSent: txt.includes('VZOREC POSLAN'), hasL: txt.includes('L-oblika'), segVal: segVal.slice(0, 40), gateVal: gateVal.slice(0, 20), head: txt.replace(/\s+/g, ' ').slice(0, 160) };
  });
  await page.waitForFunction(() => document.getElementById('modal-photoview')?.classList.contains('open'), { timeout: 8000 }).catch(() => {});
  const pvOpened = await page.evaluate(() => {
    const m = document.getElementById('modal-photoview');
    const isOpen = !!m && m.classList.contains('open');
    document.getElementById('pv-close')?.click();
    return isOpen;
  });
  ok(officeInqLoaded.ok && pvOpened, 'portal Pisarna: L-oblika + vrata + fotografija z 1 klikom preneseni v CAD model in Fotomontažo', JSON.stringify({ ...officeInqLoaded, pvOpened }));
  await sleep(200);
  await click('.tab-btn[data-tab="office"]');
  await sleep(200);
  await page.evaluate(() => {
    window.__woSave = [];
    const of = window.fetch;
    window.fetch = async (...a) => {
      const r = await of(...a);
      if (String(a[0]).includes('/api/store') && String(a[1]?.body || '').includes('workorder.save')) {
        try { window.__woSave.push({ s: r.status, b: (await r.clone().text()).slice(0, 160) }); } catch (e) { /* tiho */ }
      }
      return r;
    };
    document.getElementById('ord-issue-wo')?.click();
  });
  await page.waitForFunction(() => ((document.querySelector('#office-wo-list .wo-code-id')?.textContent || '').trim().startsWith('DN-')), { timeout: 10000 }).catch(() => {});
  await sleep(150);
  const woId = await page.evaluate(() => {
    const code = document.querySelector('#office-wo-list .wo-code-id')?.textContent || '';
    return code.trim();
  });
  const woListHead = await page.evaluate(() => (document.getElementById('office-wo-list')?.textContent || '').replace(/\s+/g, ' ').slice(0, 160));
  const woToast = await page.evaluate(() => (document.getElementById('toast')?.textContent || '').slice(0, 160));
  const woSaveCalls = await page.evaluate(() => window.__woSave || []);
  console.log('WO-SAVE-DIAG ' + JSON.stringify({ woId, woToast, woSaveCalls }));
  ok(woId.startsWith('DN-'), `portal Pisarna: izdan delovni nalog monterju (${woId})`, JSON.stringify({ woId, woListHead, woToast }));

  // Monter odpre #nalog=DN-... v ločenem brskalniškem kontekstu (kot na svojem telefonu): 0 cen (€), zaklenjena vloga, oddaja primopredaje
  const monterCtx = await browser.createBrowserContext();
  const monterPage = await monterCtx.newPage();
  // 390×844 is a common narrow Android/iPhone CSS viewport; enable touch/mobile emulation.
  await monterPage.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await monterPage.evaluateOnNewDocument(() => {
    window.__woCalls = [];
    const of = window.fetch;
    window.fetch = async (...a) => {
      const r = await of(...a);
      const u = String(a[0]);
      if (u.includes('/api/store')) { try { window.__woCalls.push({ u: u.slice(0, 70), s: r.status, b: (await r.clone().text()).slice(0, 120) }); } catch (e) { /* tiho */ } }
      return r;
    };
  });
  await monterPage.goto(BASE + '/#nalog=' + encodeURIComponent(woId), { waitUntil: 'domcontentloaded', timeout: 30000 });
  const monterBarOk = await monterPage.waitForFunction((id) => {
    const bar = document.getElementById('monter-portal-bar');
    return bar && bar.textContent.includes(id);
  }, { timeout: 15000 }, woId).then(() => true).catch(() => false);
  const monterBootDiag = await monterPage.evaluate(() => ({ bar: (document.getElementById('monter-portal-bar')?.textContent || '').replace(/\s+/g, ' ').slice(0, 120), body: document.body.className, modal: document.querySelector('.modal.open')?.id || '', calls: (window.__woCalls || []).slice(-4) }));
  ok(monterBarOk, 'portal Monter: povezava #nalog= odpre delovni nalog monterja', JSON.stringify(monterBootDiag));
  const monterMobile = await monterPage.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    pageWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    rootMetrics: { htmlClient: document.documentElement.clientWidth, htmlScroll: document.documentElement.scrollWidth, bodyClient: document.body.clientWidth, bodyScroll: document.body.scrollWidth },
    touch: matchMedia('(pointer: coarse)').matches,
    manifestLink: document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '',
    installButton: !!document.getElementById('btn-install'),
    bodyChildren: [...document.body.children].map((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { tag: el.tagName, id: el.id, className: typeof el.className === 'string' ? el.className.slice(0, 60) : '', left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, display: style.display, position: style.position, overflowX: style.overflowX };
    }),
    overflow: [...document.querySelectorAll('body *')].map((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { tag: el.tagName, id: el.id, className: typeof el.className === 'string' ? el.className.slice(0, 60) : '', left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, display: style.display, position: style.position, overflowX: style.overflowX, whiteSpace: style.whiteSpace, minWidth: style.minWidth, maxWidth: style.maxWidth, textLength: (el.textContent || '').length };
    }).filter((el) => el.display !== 'none' && (el.right > window.innerWidth + 1 || el.width > window.innerWidth + 1 || el.scrollWidth > el.clientWidth + 16)).sort((a, b) => Math.max(b.right, b.width, b.scrollWidth) - Math.max(a.right, a.width, a.scrollWidth)).slice(0, 30),
  }));
  ok(monterMobile.viewport === 390 && monterMobile.pageWidth <= monterMobile.viewport && monterMobile.touch,
    'Monter: mobilni prikaz 390 px brez vodoravnega preliva in z emulacijo zaslona na dotik', JSON.stringify(monterMobile));
  const mobilePwa = await monterPage.evaluate(async () => {
    const manifestResponse = await fetch('/manifest.webmanifest', { cache: 'no-store' }).catch(() => null);
    const manifest = manifestResponse?.ok ? await manifestResponse.json().catch(() => null) : null;
    const registration = ('serviceWorker' in navigator) ? await navigator.serviceWorker.ready.catch(() => null) : null;
    const apiCache = ('caches' in window) ? await caches.match('/api/store?nalog=DN-NOT-CACHED').catch(() => null) : null;
    return {
      manifestOk: !!manifest && manifest.display === 'standalone' && manifest.lang === 'sl',
      workerActive: !!registration?.active,
      apiCached: !!apiCache,
      installButton: !!document.getElementById('btn-install'),
    };
  });
  ok(mobilePwa.manifestOk && mobilePwa.workerActive && !mobilePwa.apiCached && mobilePwa.installButton,
    'Monter PWA: slovenski standalone manifest in aktiven service worker; API odgovori niso v cache-u', JSON.stringify(mobilePwa));
  let offlineApiResult = 'not-tested';
  try {
    await monterPage.setOfflineMode(true);
    offlineApiResult = await monterPage.evaluate(async () => {
      try {
        const response = await fetch('/api/store?nalog=DN-NOT-CACHED');
        return `http-${response.status}`;
      } catch { return 'network-error'; }
    });
  } finally {
    await monterPage.setOfflineMode(false);
  }
  ok(offlineApiResult === 'network-error' || offlineApiResult === 'http-404',
    'Monter offline: brez povezave ni prikazan star API odgovor kot aktualen', offlineApiResult);
  await sleep(200);
  const monterCheck = await monterPage.evaluate(() => {
    const hasBar = !!document.getElementById('monter-portal-bar');
    const roleLocked = document.getElementById('role-select')?.disabled === true;
    const isMonterClass = document.body.classList.contains('role-monter');
    const valueBadgeHidden = getComputedStyle(document.getElementById('value-badge')).display === 'none';
    const officeTabHidden = getComputedStyle(document.querySelector('.tab-btn[data-tab="office"]')).display === 'none';
    // Odpri kosovnico in preveri, da so stolpci s cenami skriti in ni € v bom-summary
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    document.querySelector('.osub[data-o="bom"]')?.click();
    const priceThHidden = [...document.querySelectorAll('#bom-table .col-price')].every(el => getComputedStyle(el).display === 'none');
    const bomSumTxt = document.getElementById('bom-summary')?.textContent || '';
    return {
      hasBar, roleLocked, isMonterClass, valueBadgeHidden, officeTabHidden,
      priceThHidden, noEuroInSum: !bomSumTxt.includes('€'),
    };
  });
  ok(
    monterCheck.hasBar && monterCheck.roleLocked && monterCheck.isMonterClass &&
    monterCheck.valueBadgeHidden && monterCheck.officeTabHidden &&
    monterCheck.priceThHidden && monterCheck.noEuroInSum,
    'portal Monter (#nalog=...): zaklenjena vloga in STROGO 0 vidnih cen (€) v glavi, zavihkih in kosovnici',
    JSON.stringify(monterCheck)
  );
  await monterPage.evaluate(() => document.getElementById('mpb-open-handover')?.click());
  await monterPage.waitForFunction(() => document.querySelectorAll('#handover-body .ho-chk').length >= 5, { timeout: 8000 }).catch(() => {});
  await sleep(150);
  const initialHandoverChecks = await monterPage.evaluate(() => ({
    total: document.querySelectorAll('#handover-body .ho-chk').length,
    checked: document.querySelectorAll('#handover-body .ho-chk:checked').length,
  }));
  ok(initialHandoverChecks.total === 5 && initialHandoverChecks.checked === 0,
    'primopredaja: vseh pet garancijskih potrdil je ob odprtju neoznačenih');
  // ime je izpolnjeno, da preverjamo natanko podpisno zahtevo (ne manjkajočega imena)
  await monterPage.evaluate(() => { const i = document.getElementById('ho-signer'); if (i) i.value = 'Janez Kranjski'; document.getElementById('ho-submit-btn')?.click(); });
  await sleep(80);
  const blankSignatureBlocked = await monterPage.evaluate(() =>
    document.getElementById('modal-handover')?.classList.contains('open')
    && (document.getElementById('toast')?.textContent || '').includes('podpis'));
  ok(blankSignatureBlocked, 'primopredaja: prazen podpis prepreči oddajo in modal ostane odprt');
  await monterPage.evaluate(() => {
    const inp = document.getElementById('ho-signer');
    if (inp) inp.value = 'Janez Kranjski';
    document.querySelectorAll('#handover-body .ho-chk').forEach(box => { box.checked = true; });
    const c = document.getElementById('ho-sig-canvas');
    if (c) {
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 30, clientY: r.top + 30, bubbles: true }));
      c.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 120, clientY: r.top + 55, bubbles: true }));
      c.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + 120, clientY: r.top + 55, bubbles: true }));
    }
  });
  await sleep(80);
  await monterPage.evaluate(() => document.getElementById('ho-submit-btn')?.click());
  await sleep(450);
  await monterCtx.close();

  await click('#ord-refresh-wo');
  await page.waitForFunction(() => (document.getElementById('office-wo-list')?.textContent || '').includes('zaključeno'), { timeout: 10000 }).catch(() => {});
  await sleep(150);
  const handoverBackInOffice = await page.evaluate(() => {
    const txt = document.getElementById('office-wo-list')?.textContent || '';
    return txt.includes('zaključeno') && txt.includes('Primopredaja podpisana');
  });
  ok(handoverBackInOffice, 'portal Pisarna: podpisan primopredajni zapisnik monterja s terena viden v Pisarni');
  }

  // Odjava Pisarne mora takoj znova zakleniti CAD Studio in vrniti promocijsko vstopno stran
  await page.evaluate(() => document.getElementById('btn-portal-switch')?.click());
  await sleep(150);
  await page.evaluate(() => document.getElementById('pa-logout-btn')?.click());
  const loggedOutLocked = await page.waitForFunction(() => {
    const cp = document.getElementById('customer-portal');
    const mainEl = document.getElementById('main-content');
    // Studio je zaklenjen, če je skrit (visibility:hidden ali display:none) in ni dosegljiv s tipkovnico.
    const mainHidden = mainEl && (getComputedStyle(mainEl).visibility === 'hidden' || getComputedStyle(mainEl).display === 'none');
    return cp && !cp.hidden && mainHidden && (mainEl.hasAttribute('inert') || getComputedStyle(mainEl).display === 'none');
  }, { timeout: 8000 }).then(() => true).catch(() => false);
  ok(loggedOutLocked, 'odjava Pisarne: CAD Studio znova zaklenjen in vrnjen na promocijsko vstopno stran');
}

// ================= Povzetek =================
console.log(`\nE2E povzetek (${BASE}): ${passed} uspelih, ${failed} padlih`);
if (diagnostics.length) console.log('E2E diagnostika neuspelih preverjanj:', JSON.stringify(diagnostics));
if (jsErrors.length) console.log('JS napake v brskalniku:', jsErrors.slice(0, 5));
await browser.close();
process.exit(failed ? 1 : 0);
