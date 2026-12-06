// TEST VARNOSTI: AI posrednik (CORS, dovoljeni modeli, cap, hitrostna vrata),
// migracije sheme stanja, sanitizacija sličic – regresijske kontrole P0 popravkov.
import { newState, setState, migrateState, importJSON, exportJSON, state } from '../js/state.js';
import { safeThumb } from '../js/projects.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };

// ---- pomožni mock za Vercel handler ----
function mockRes() {
  const r = { headers: {}, statusCode: 200, body: null };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.end = () => r;
  r.write = () => true;
  return r;
}

// ================= 1. AI posrednik =================
console.log('1) AI posrednik: izvor, modeli, omejitve, hitrostna vrata');
{
  // api/ai/*.js so CommonJS (Vercel funkcije) – naložimo jih z rokavom
  process.env.KADO_API_KEY = process.env.KADO_API_KEY || 'test-key-ne-resnicen';
  process.env.CROW_API_KEY = process.env.CROW_API_KEY || 'test-key-ne-resnicen';
  const { readFileSync } = await import('fs');
  const { createRequire } = await import('module');
  const loadCjs = (rel) => {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', 'process', src)(mod, mod.exports, createRequire(import.meta.url), process);
    return mod.exports;
  };
  const chat = loadCjs('../api/ai/chat.js');
  const models = loadCjs('../api/ai/models.js');
  const health = loadCjs('../api/ai/health.js');
  const validOrigin = { origin: 'https://roksal-wpc-studio.vercel.app' };
  // nedovoljen izvor → 403 brez CORS glave
  let res = mockRes();
  await chat({ method: 'POST', headers: { origin: 'https://evil.example' }, body: {} }, res);
  ok(res.statusCode === 403, `nedovoljen izvor zavrnjen (403, dobimo ${res.statusCode})`);
  ok(!res.headers['access-control-allow-origin'], 'nedovoljen izvor: brez ACAO glave');
  // zahtevek brez Origin (npr. surov curl) → 403
  res = mockRes();
  await chat({ method: 'POST', headers: {}, body: { provider: 'kado', safety_id: 'abcdefgh12345678' } }, res);
  ok(res.statusCode === 403, `manjkajoč Origin zavrnjen (403, dobimo ${res.statusCode})`);
  // pokvarjen JSON niz → 400 (ne 500!)
  res = mockRes();
  await chat({ method: 'POST', headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.1' }, body: '{neveljaven-json' }, res);
  ok(res.statusCode === 400, `pokvarjen JSON vrne 400 (dobimo ${res.statusCode})`);
  // dovoljen izvor → odmev origin + Vary
  res = mockRes();
  await chat({ method: 'OPTIONS', headers: validOrigin, body: {} }, res);
  ok(res.statusCode === 204 && res.headers['access-control-allow-origin'] === 'https://roksal-wpc-studio.vercel.app', 'dovoljen izvor: ACAO odmevan');
  ok(res.headers.vary === 'Origin', 'dovoljen izvor: Vary: Origin');
  // localhost (e2e/testi) dovoljen
  res = mockRes();
  await chat({ method: 'OPTIONS', headers: { origin: 'http://localhost:8000' }, body: {} }, res);
  ok(res.statusCode === 204, 'localhost dovoljen (e2e)');
  // brez safety_id → 400 (brez klica v omrežje)
  res = mockRes();
  await chat({ method: 'POST', headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.2' }, body: { provider: 'kado' } }, res);
  ok(res.statusCode === 400, 'brez safety_id: 400');
  // neznan ponudnik → 400
  res = mockRes();
  await chat({ method: 'POST', headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.3' }, body: { provider: 'hack', safety_id: 'abcdefgh12345678' } }, res);
  ok(res.statusCode === 400, 'neznan ponudnik: 400');
  // preveliko telo za besedilno nalogo → 413
  res = mockRes();
  await chat({ method: 'POST', headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.4' }, body: JSON.stringify({ prompt_id: 'intent', x: 'y'.repeat(70000) }) }, res);
  ok(res.statusCode === 413, 'preveliko telo (intent > 60 kB): 413');
  // health: brez ACAO: * in brez razkritja ponudnikov zunanjemu klicatelju
  res = mockRes();
  await health({ method: 'GET', headers: {} }, res);
  ok(res.statusCode === 200 && res.headers['access-control-allow-origin'] !== '*' && !res.body.providers, 'health: brez ACAO:* in brez razkritja ključev neznanemu izvoru');
  res = mockRes();
  await health({ method: 'GET', headers: validOrigin }, res);
  ok(res.statusCode === 200 && res.body.providers && typeof res.body.providers.kado === 'boolean', 'health: zaupanja vreden izvor dobi stanje ponudnikov');
  // models: nedovoljen izvor zavrnjen, dovoljen vrne LE allowlist (kado + kado-overflow)
  res = mockRes();
  await models({ method: 'GET', headers: { origin: 'https://evil.example' } }, res);
  ok(res.statusCode === 403, 'models: nedovoljen izvor 403');
  res = mockRes();
  await models({ method: 'GET', headers: validOrigin }, res);
  ok(
    res.body && Array.isArray(res.body.kado) && res.body.kado.includes('kado') && res.body.kado.includes('kado-overflow') && res.body.allowlist === true,
    'models: allowlist vključuje kado in kado-overflow'
  );
  // preverjanje posredovanja upstreamu: vizija ohrani seznam content, review dobi 1600 tokenov, super-vl se pri besedilu preusmeri na bolt-e4b, safety_identifier je HMAC
  const origFetch = global.fetch;
  const capturedUpstreams = [];
  global.fetch = async (url, opts) => {
    capturedUpstreams.push({ url, payload: JSON.parse(opts.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{"module":"wpcfence","title":"Skica","params":{"height":1800},"explain":"OK statik."}' } }], model: 'mock' }),
    };
  };
  try {
    // a) Vizija (95 kB JPEG base64 > 60 kB besedilne meje) ohrani Array content brez "[object Object]"
    const bigB64 = 'data:image/jpeg;base64,' + 'A'.repeat(90000);
    res = mockRes();
    await chat({
      method: 'POST',
      headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.11' },
      body: JSON.stringify({
        provider: 'crow', model: 'nemotron-3.5-super-vl:free', prompt_id: 'vision', safety_id: 'install12345678',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Preberi skico' }, { type: 'image_url', image_url: { url: bigB64 } }] }],
      }),
    }, res);
    const visUp = capturedUpstreams[capturedUpstreams.length - 1]?.payload;
    const visUserContent = visUp?.messages?.[1]?.content;
    ok(
      res.statusCode === 200 && Array.isArray(visUserContent) && visUserContent[1]?.type === 'image_url' && visUserContent[1]?.image_url?.url === bigB64,
      'vizija: strežnik ohrani večmodalni seznam [text, image_url] in sprejme 90 kB JPEG'
    );
    // b) Besedilni klic s super-vl se varno preusmeri na bolt-e4b; review ohrani max_tokens=1600; kado dobi HMAC safety_identifier
    res = mockRes();
    await chat({
      method: 'POST',
      headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.12' },
      body: { provider: 'crow', model: 'nemotron-3.5-super-vl:free', prompt_id: 'review', max_tokens: 1600, safety_id: 'install12345678', messages: [{ role: 'user', content: 'Preglej projekt' }] },
    }, res);
    const revUp = capturedUpstreams[capturedUpstreams.length - 1]?.payload;
    ok(revUp?.model === 'nemotron-3.5-bolt-e4b:free' && revUp?.max_tokens === 1600, 'review + usmerjanje: super-vl preusmerjen na bolt-e4b in max_tokens=1600 ohranjen');

    res = mockRes();
    await chat({
      method: 'POST',
      headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.13' },
      body: { provider: 'kado', model: 'kado-overflow', prompt_id: 'explain', max_tokens: 600, safety_id: 'client-raw-id-123', messages: [{ role: 'user', content: 'Pojasni' }] },
    }, res);
    const kadoUp = capturedUpstreams[capturedUpstreams.length - 1]?.payload;
    ok(
      kadoUp?.model === 'kado-overflow' && typeof kadoUp?.safety_identifier === 'string' && kadoUp.safety_identifier.startsWith('rk_') && kadoUp.safety_identifier !== 'client-raw-id-123',
      'kado-overflow dovoljen in safety_identifier kriptografsko izpeljan (rk_...)'
    );
  } finally {
    global.fetch = origFetch;
  }
  // hitrostna vrata: po 20 zahtevah v minuti → 429
  let got429 = false;
  for (let i = 0; i < 25; i++) {
    const rr = mockRes();
    await chat({ method: 'POST', headers: { ...validOrigin, 'x-forwarded-for': '203.0.113.7' }, body: { provider: 'kado' } }, rr);
    if (rr.statusCode === 429) { got429 = true; break; }
  }
  ok(got429, 'hitrostna vrata: 429 po 20 zahtevah/min');
}

// ================= 2. Migracije sheme stanja =================
console.log('2) Shema stanja: schemaVersion + migracije + zavrnitev novejših');
{
  ok(newState().schemaVersion === 2, 'newState: schemaVersion = 2');
  const v1 = { views: [{ id: 'plan', name: 'T', entities: [], dims: [] }], project: {} };
  const m = migrateState(JSON.parse(JSON.stringify(v1)));
  ok(m && m.schemaVersion === 2 && m.models && m.generators, 'migracija v1 → v2 dopolni manjkajoča polja');
  ok(migrateState({ schemaVersion: 99, views: [] }) === null, 'novejša shema (99) zavrnjena');
  let threw = false;
  try { importJSON(JSON.stringify({ schemaVersion: 99, views: [] })); } catch (e) { threw = true; }
  ok(threw, 'uvoz novejše sheme vrže jasno napako');
  setState(newState());
  ok(JSON.parse(exportJSON()).schemaVersion === 2, 'izvoz vsebuje schemaVersion');
}

// ================= 3. Sanitizacija sličic (shranjeni XSS) =================
console.log('3) Sličice: uvožen SVG brez dogodkov in javascript:');
{
  ok(safeThumb('<svg onload="alert(1)"><rect/></svg>').includes('data-blocked='), 'sličica: onload odstranjen');
  ok(!safeThumb('<svg><a href="javascript:alert(1)">x</a></svg>').includes('javascript:'), 'sličica: javascript: odstranjen');
  ok(safeThumb('<img src=x onerror=alert(1)>').includes('brez predogleda'), 'sličica: ne-SVG zavrnjen');
  ok(safeThumb('<svg width="10"><rect/></svg>').startsWith('<svg'), 'sličica: veljaven SVG ohranjen');
}

// ================= 4. Zajem napak (dnevnik za podporo) =================
console.log('4) Zajem napak: dnevnik, poročilo, brez razkritja občutljivih podatkov');
{
  const E = await import('../js/errors.js');
  E.logError('error', 'preizkusna napaka: <script>', 'sled: vrstica 1');
  E.logError('unhandledrejection', 'zavrnjena obljuba', '');
  const rep = JSON.parse(E.errorReport());
  ok(rep.errors.length >= 2, 'dnevnik: obe napaki zabeleženi');
  ok(rep.errors.some(e => e.message.includes('preizkusna napaka')), 'dnevnik: sporočilo ohranjeno');
  ok(rep.errors.every(e => e.t && e.kind), 'dnevnik: čas in vrsta zapisa');
  ok(typeof rep.generated === 'string' && rep.app === 'Roksal WPC Studio', 'poročilo: glava z aplikacijo in časom');
  ok(rep.errors.every(e => e.message.length <= 300 && e.stack.length <= 600), 'poročilo: zapisi omejeni (brez neomejenih podatkov)');
  ok(typeof E.forwardToSentry === 'function', 'pripravljeno za Sentry (brez zunanjih klicev)');
}

// ================= 5. Strežniški PDF/A (arhivski) =================
console.log('5) PDF/A: struktura, podpisno polje, vgrajena pisava');
{
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const { buildPDFA } = req('../js/pdfa.cjs');
  const bytes = buildPDFA({
    title: 'Testni arhiv – čšž', author: 'Roksal',
    pages: [{ w: 297, h: 210, items: [{ kind: 'text', x: 30, y: 40, text: 'Kontrola čšž ČŠŽ ± 0,5°', size: 8 }] }],
  });
  const txt = Buffer.from(bytes).toString('latin1');
  ok(txt.startsWith('%PDF-1.4'), 'PDF/A: glava');
  ok(txt.includes('/Type /FontFile2') || txt.includes('/FontFile2'), 'PDF/A: pisava vgrajena (FontFile2)');
  ok(txt.includes('/SigFlags 3') && txt.includes('PodpisProjektanta'), 'PDF/A: podpisno polje (AcroForm)');
  ok(txt.includes('pdfaid:part') && txt.includes('pdfaid:conformance'), 'PDF/A: XMP metapodatki (part=2, B)');
  ok(txt.includes('/OutputIntent') && txt.includes('sRGB'), 'PDF/A: OutputIntent sRGB');
  ok(txt.includes('/Metadata'), 'PDF/A: Metadata v katalogu');
}

// ================= 6. Prodajni tok api/store.js (sent → viewed → signed → paid) + ZBS UPNQR =================
console.log('6) Prodajni tok api/store.js (sent → viewed → signed → paid) in ZBS UPNQR');
{
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const storeHandler = req('../api/store.js');
  const callStore = async (method, query, body) => {
    let code = 200, payload = null;
    const fakeReq = { method, headers: { origin: 'https://roksal-wpc-studio.vercel.app', 'x-forwarded-for': '10.9.8.7' }, query, body };
    const fakeRes = {
      setHeader() {},
      status(c) { code = c; return this; },
      json(obj) { payload = obj; return this; },
      end() { return this; },
    };
    await storeHandler(fakeReq, fakeRes);
    return { code, payload };
  };
  const sid = 'sh-test-flow-01';
  const rSave = await callStore('POST', {}, { action: 'share.save', shareId: sid, snapshot: { project: { name: 'Ograja Novak' }, offer: { total: 4200 } } });
  ok(rSave.code === 200 && rSave.payload?.quoteFlow?.status === 'sent', 'store.js: share.save nastavi stanje „sent“');
  const rView = await callStore('POST', {}, { action: 'share.viewed', shareId: sid });
  ok(rView.code === 200 && rView.payload?.quoteFlow?.status === 'viewed' && rView.payload?.quoteFlow?.viewedCount === 1, 'store.js: share.viewed preide v „viewed“ (1×)');
  const rSign = await callStore('POST', {}, { action: 'share.sign', shareId: sid, signature: { signerName: 'Janez Novak', arabaPct: 30, arabaEur: 1260, arabaMethod: 'upn', sigData: 'data:image/png;base64,iVBOR' } });
  ok(rSign.code === 200 && rSign.payload?.quoteFlow?.status === 'signed' && rSign.payload?.quoteFlow?.signature?.signerName === 'Janez Novak', 'store.js: share.sign shrani podpis in stanje „signed“');
  const rPaid = await callStore('POST', {}, { action: 'share.paid', shareId: sid, paidRef: 'UPN SI00 2026-001' });
  ok(rPaid.code === 200 && rPaid.payload?.quoteFlow?.status === 'paid' && !!rPaid.payload?.quoteFlow?.paidAt, 'store.js: share.paid preide v „paid“');
  const rGet = await callStore('GET', { share: sid }, null);
  ok(rGet.code === 200 && rGet.payload?.share?.quoteFlow?.status === 'paid' && rGet.payload?.share?.feedback?.some(f => f.status === 'approved'), 'store.js: GET ?share vrne celoten podpisan in plačan zapis');

  const { buildUpnQrPayload, buildUpnQrSVG } = await import('../js/share.js');
  const upnTxt = buildUpnQrPayload({ payerName: 'Janez Čop', amountEur: 1260.5, iban: 'SI56 0201 0000 0000 000', reference: 'SI00 2026-001', recipientName: 'Roksal d.o.o.' });
  const upnLines = upnTxt.split('\n');
  const body18Len = upnLines.slice(0, 18).map(l => l + '\n').join('').length;
  ok(upnLines[0] === 'UPNQR' && upnLines[8] === '00000126050' && +upnLines[18] === body18Len, 'UPNQR: 19-vrstični ZBS zapis in 3-mestna kontrolna vsota pravilna');
  const upnQr = buildUpnQrSVG({ payerName: 'Janez Čop', amountEur: 1260.5 });
  ok(upnQr.svg.startsWith('<svg') && upnQr.svg.includes('<path'), 'UPNQR: izrisan veljaven ISO QR SVG brez zunanjih knjižnic');
}

// ================= 7. Merilnik dnevne porabe AI in 24h predpomnilnik pregleda =================
console.log('7) Merilnik dnevne porabe AI + proračun + 24h predpomnilnik pregleda');
{
  const store = {};
  global.localStorage = global.localStorage || {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  const SET = await import('../js/settings.js');
  SET.resetAiUsage();
  SET.setSetting('aiDailyLimit', 2);
  ok(SET.canUseAiCall() === true && SET.getAiUsage().calls === 0, 'AI proračun: začetno stanje 0/2');
  SET.recordAiCall('intent');
  SET.recordAiCall('explain');
  ok(SET.getAiUsage().calls === 2 && SET.canUseAiCall() === false, 'AI proračun: po 2/2 klicih vrata zaprta');
  SET.setSetting('aiDailyLimit', 50);
  SET.resetAiUsage();

  const AX = await import('../js/aiextras.js');
  AX.clearAiReviewCache();
  const h1 = AX.hashFacts('PODATKI A');
  const h2 = AX.hashFacts('PODATKI B');
  ok(h1 !== h2 && h1 === AX.hashFacts('PODATKI A'), '24h predpomnilnik: deterministični FNV-1a odtis podatkov projekta');
}

// ================= 8. Ločeni dostopi (api/access.js) & strogo odstranjevanje cen za monterje =================
console.log('8) Ločeni dostopi (Pisarna / Monter) + stripFinancials za delovne naloge');
{
  const { readFileSync: readFs } = await import('fs');
  const { createRequire } = await import('module');
  const reqCjs = createRequire(import.meta.url);
  const accessSrc = readFs('api/access.js', 'utf8');
  ok(accessSrc.includes('crypto.timingSafeEqual') && accessSrc.includes('createHmac'), 'api/access.js: konstantno-časovna primerjava gesel/PIN-ov + HMAC podpis žetona');
  const accessHandler = reqCjs('../api/access.js');
  const callAccess = async (method, body = null, headers = { host: 'localhost:8000' }) => {
    let code = 200, payload = null;
    const req = { method, headers, body, socket: { remoteAddress: '127.0.0.1' } };
    const res = {
      setHeader() {},
      status(c) { code = c; return this; },
      json(p) { payload = p; return this; },
      end() { return this; },
    };
    await accessHandler(req, res);
    return { code, payload };
  };
  const rEvil = await callAccess('POST', { action: 'login.office', password: 'roksal-kranj' }, { origin: 'https://evil.example', host: 'roksal.vercel.app' });
  ok(rEvil.code === 403, 'api/access.js: tuj Origin zavrnjen s 403');
  const rRoster = await callAccess('GET');
  ok(rRoster.code === 200 && Array.isArray(rRoster.payload?.installers) && !JSON.stringify(rRoster.payload).includes('1010'), 'api/access.js: GET vrne imena monterjev BREZ razkritja PIN kod');
  const rBadPin = await callAccess('POST', { action: 'login.installer', pin: '9999' });
  ok(rBadPin.code === 401, 'api/access.js: napačen PIN monterja zavrnjen s 401');
  const rGoodPin = await callAccess('POST', { action: 'login.installer', pin: '1010' });
  ok(rGoodPin.code === 200 && rGoodPin.payload?.session?.role === 'monter' && rGoodPin.payload?.session?.name === 'Igor Lozar', 'api/access.js: veljaven PIN 1010 vrne vlogo monter (Igor Lozar)');
  const rGoodOff = await callAccess('POST', { action: 'login.office', password: 'roksal-kranj', name: 'Irena' });
  ok(rGoodOff.code === 200 && rGoodOff.payload?.session?.role === 'pisarna' && !!rGoodOff.payload?.token, 'api/access.js: veljavno geslo pisarne vrne podpisan HMAC žeton');
  const rVerify = await callAccess('POST', { action: 'verify', token: rGoodOff.payload.token });
  ok(rVerify.code === 200 && rVerify.payload?.session?.role === 'pisarna', 'api/access.js: verify potrdi veljaven žeton in zavrne ponarejenega');
  const rTamper = await callAccess('POST', { action: 'verify', token: rGoodOff.payload.token + 'x' });
  ok(rTamper.code === 401, 'api/access.js: spremenjen HMAC žeton zavrnjen s 401');

  const storeHandler = reqCjs('../api/store.js');
  ok(typeof storeHandler.stripFinancials === 'function', 'api/store.js: izvozi stripFinancials');
  const dirtyWo = {
    id: 'DN-TEST-1',
    installer: 'Igor Lozar',
    cena: 999,
    total: 4200,
    offer: { net: 3500, ddv: 770, total: 4270 },
    arabaCfg: { iban: 'SI56 0201', stripeUrl: 'https://buy.stripe.com/secret' },
    bom: [{ code: 'WC-KLASIK-4000', name: 'WoodCore KLASIK', qty: 24, cena: 12.9, total: 1238.4 }],
    snapshot: {
      project: { name: 'Terasa Kranj', sov: [{ total: 5000 }], quoteFlow: { arabaEur: 1200 } },
      catalog: [{ id: 'wc-klasik-4000', cena: 12.9 }],
    },
  };
  const cleanWo = storeHandler.stripFinancials(dirtyWo);
  const serialized = JSON.stringify(cleanWo);
  ok(
    !serialized.includes('"cena"') &&
    !serialized.includes('"total"') &&
    !serialized.includes('"offer"') &&
    !serialized.includes('"iban"') &&
    !serialized.includes('"stripeUrl"') &&
    !serialized.includes('"sov"') &&
    !serialized.includes('"quoteFlow"') &&
    cleanWo.bom[0].qty === 24 &&
    cleanWo.bom[0].code === 'WC-KLASIK-4000',
    'stripFinancials: popolnoma odstrani vse cene, ponudbe, IBAN in arabo, ohrani pa tehnične količine in kode'
  );

  // ================= 9. Google OAuth 2.0 + PKCE (S256) + HttpOnly piškotek + pametno usmerjanje vlog =================
  console.log('9) Google OAuth 2.0 + PKCE (S256) + CSRF zaščita + pisarna/monter/stranka izolacija');
  const http = await import('http');
  let mockProfile = { sub: 'google-sub-123', email: 'irena@roksal.com', email_verified: true, name: 'Irena Kranj' };
  let lastPkceVerifier = '';
  const mockGoogleSrv = http.createServer((req, res) => {
    if (req.url === '/token' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const p = new URLSearchParams(raw);
        lastPkceVerifier = p.get('code_verifier') || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'mock-acc-tok', token_type: 'Bearer' }));
      });
      return;
    }
    if (req.url === '/userinfo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(mockProfile));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => mockGoogleSrv.listen(0, '127.0.0.1', r));
  const gPort = mockGoogleSrv.address().port;

  const prevEnv = {
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    GOOGLE_OFFICE_EMAILS: process.env.GOOGLE_OFFICE_EMAILS,
    GOOGLE_INSTALLER_EMAILS: process.env.GOOGLE_INSTALLER_EMAILS,
    GOOGLE_OAUTH_TOKEN_URL: process.env.GOOGLE_OAUTH_TOKEN_URL,
    GOOGLE_OAUTH_USERINFO_URL: process.env.GOOGLE_OAUTH_USERINFO_URL,
  };
  process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.GOOGLE_OFFICE_EMAILS = '@roksal.com,vodja@roksal.si';
  process.env.GOOGLE_INSTALLER_EMAILS = 'igor.teren@gmail.com:Igor Lozar';
  process.env.GOOGLE_OAUTH_TOKEN_URL = `http://127.0.0.1:${gPort}/token`;
  process.env.GOOGLE_OAUTH_USERINFO_URL = `http://127.0.0.1:${gPort}/userinfo`;

  try {
    const callOAuth = async (method, urlPath, { body = null, cookie = '' } = {}) => {
      const hdrs = { host: 'localhost:8000', ...(cookie ? { cookie } : {}) };
      const resHeaders = {};
      let statusCode = 200;
      let jsonOut = null;
      const u = new URL(urlPath, 'http://localhost:8000');
      const req = {
        method,
        url: urlPath,
        query: Object.fromEntries(u.searchParams.entries()),
        headers: hdrs,
        body,
        socket: { remoteAddress: '127.0.0.1' },
      };
      const res = {
        get statusCode() { return statusCode; },
        set statusCode(v) { statusCode = v; },
        getHeader(k) { return resHeaders[k.toLowerCase()]; },
        setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
        status(c) { statusCode = c; return this; },
        json(p) { jsonOut = p; return this; },
        end() { return this; },
      };
      await accessHandler(req, res);
      return { statusCode, headers: resHeaders, payload: jsonOut };
    };

    // 9.1 Start OAuth -> PKCE S256 + HttpOnly tx piškotek
    const rStart = await callOAuth('GET', '/api/access?oauth=google_start&target=auto&return_to=%2F');
    const locUrl = new URL(rStart.headers.location);
    const txSetCookie = (rStart.headers['set-cookie'] || [])[0] || '';
    const txPair = txSetCookie.split(';')[0];
    const stateParam = locUrl.searchParams.get('state');
    const challengeParam = locUrl.searchParams.get('code_challenge');
    ok(
      rStart.statusCode === 302 &&
      locUrl.searchParams.get('code_challenge_method') === 'S256' &&
      challengeParam && challengeParam.length >= 40 &&
      txSetCookie.includes('HttpOnly') && txSetCookie.includes('SameSite=Lax'),
      'Google OAuth start: izda PKCE S256 izziv in HttpOnly SameSite=Lax transakcijski piškotek'
    );

    // 9.2 CSRF napad (brez ujemajočega roksal_oauth_tx piškotka) -> zavrnjen z invalid_state
    const rCsrf = await callOAuth('GET', `/api/access?code=auth123&state=${encodeURIComponent(stateParam)}`);
    ok(rCsrf.statusCode === 302 && String(rCsrf.headers.location || '').includes('oauth_err=invalid_state'), 'Google OAuth callback: brez ujemajočega CSRF piškotka zavrne s ?oauth_err=invalid_state');

    // 9.3 Nepooblaščen zunanji Gmail poskusi target=pisarna -> zavrnjen z office_not_authorized
    const rStartOff = await callOAuth('GET', '/api/access?oauth=google_start&target=pisarna&return_to=%2F');
    const offState = new URL(rStartOff.headers.location).searchParams.get('state');
    const offTx = ((rStartOff.headers['set-cookie'] || [])[0] || '').split(';')[0];
    mockProfile = { sub: 'ext-999', email: 'vsiljivec@gmail.com', email_verified: true, name: 'Nepooblaščen' };
    const rDenyOff = await callOAuth('GET', `/api/access?code=auth456&state=${encodeURIComponent(offState)}`, { cookie: offTx });
    ok(rDenyOff.statusCode === 302 && String(rDenyOff.headers.location || '').includes('oauth_err=office_not_authorized'), 'Google OAuth Pisarna: zunanji Gmail strogo zavrnjen z office_not_authorized');

    // 9.4 Pametno usmerjanje (target=auto): @roksal.com -> pisarna, monter Gmail -> monter, zunanji -> stranka
    mockProfile = { sub: 'off-1', email: 'irena@roksal.com', email_verified: true, name: 'Irena Kranj' };
    const rCbOffice = await callOAuth('GET', `/api/access?code=auth789&state=${encodeURIComponent(stateParam)}`, { cookie: txPair });
    const sessSetCookie = (rCbOffice.headers['set-cookie'] || []).find((c) => c.startsWith('roksal_portal_sess=')) || '';
    const cryptoNode = await import('crypto');
    const expectedChallenge = cryptoNode.createHash('sha256').update(lastPkceVerifier).digest('base64url');
    ok(
      rCbOffice.statusCode === 302 &&
      expectedChallenge === challengeParam &&
      String(rCbOffice.headers.location || '').includes('oauth_ok=pisarna') &&
      sessSetCookie.includes('HttpOnly'),
      'Google OAuth PKCE izmenjava: code_verifier ustreza S256 izzivu in @roksal.com dobi HttpOnly sejo Pisarne'
    );

    // Monter auto-role
    const rStartM = await callOAuth('GET', '/api/access?oauth=google_start&target=auto&return_to=%2F');
    mockProfile = { sub: 'mon-1', email: 'igor.teren@gmail.com', email_verified: true, name: 'Igor Gmail' };
    const rCbMonter = await callOAuth(
      'GET',
      `/api/access?code=authM&state=${encodeURIComponent(new URL(rStartM.headers.location).searchParams.get('state'))}`,
      { cookie: ((rStartM.headers['set-cookie'] || [])[0] || '').split(';')[0] }
    );
    ok(String(rCbMonter.headers.location || '').includes('oauth_ok=monter'), 'Google OAuth auto-role: monterjev e-naslov samodejno usmerjen v zaklenjeno vlogo monter');

    // Stranka auto-role + preverjen podpis ponudbe + izolacija customer.my_items
    const rStartC = await callOAuth('GET', '/api/access?oauth=google_start&target=auto&return_to=%2F');
    mockProfile = { sub: 'cust-77', email: 'maja.novak@gmail.com', email_verified: true, name: 'Maja Novak' };
    const rCbCust = await callOAuth(
      'GET',
      `/api/access?code=authC&state=${encodeURIComponent(new URL(rStartC.headers.location).searchParams.get('state'))}`,
      { cookie: ((rStartC.headers['set-cookie'] || [])[0] || '').split(';')[0] }
    );
    const custCookie = ((rCbCust.headers['set-cookie'] || []).find((c) => c.startsWith('roksal_portal_sess=')) || '').split(';')[0];
    ok(String(rCbCust.headers.location || '').includes('oauth_ok=stranka') && !!custCookie, 'Google OAuth auto-role: zunanji e-naslov samodejno usmerjen v Portal za stranko');

    const callStore = async (body, cookie = '') => {
      let sc = 200, pl = null;
      const req = { method: 'POST', query: {}, headers: { host: 'localhost:8000', ...(cookie ? { cookie } : {}) }, body, socket: { remoteAddress: '127.0.0.1' } };
      const res = { setHeader() {}, status(c) { sc = c; return this; }, json(p) { pl = p; return this; }, end() { return this; } };
      await storeHandler(req, res);
      return { statusCode: sc, payload: pl };
    };
    await callStore({ action: 'inquiry.submit', inquiry: { id: 'POV-MAJA1', customerName: 'Maja Novak', phone: '041111222', lengthMm: 5000, widthOrHeightMm: 3000 } }, custCookie);
    await callStore({ action: 'inquiry.submit', inquiry: { id: 'POV-DRUGI', customerName: 'Drug Kupec', phone: '041999888', email: 'drug@primer.si', lengthMm: 4000, widthOrHeightMm: 2000 } }, '');
    await callStore({ action: 'share.save', shareId: 'sh-maja-1', snapshot: { project: { name: 'Terasa Maja' } } });
    const rSigned = await callStore({ action: 'share.sign', shareId: 'sh-maja-1', signature: { signerName: 'Maja Novak', arabaEur: 950 } }, custCookie);
    ok(
      rSigned.payload?.quoteFlow?.signature?.verifiedEmail === 'maja.novak@gmail.com' &&
      rSigned.payload?.quoteFlow?.signature?.verifiedSub === 'cust-77',
      'api/store.js share.sign: strežnik iz HttpOnly seje kriptografsko pripne verifiedEmail in verifiedSub k e-podpisu'
    );
    const rUnauthMy = await callStore({ action: 'customer.my_items' }, '');
    const rMajaMy = await callStore({ action: 'customer.my_items' }, custCookie);
    ok(
      rUnauthMy.statusCode === 401 &&
      rMajaMy.statusCode === 200 &&
      rMajaMy.payload?.inquiries?.length === 1 &&
      rMajaMy.payload?.inquiries[0]?.id === 'POV-MAJA1' &&
      rMajaMy.payload?.quotes?.some((q) => q.shareId === 'sh-maja-1'),
      'api/store.js customer.my_items: stranka vidi izključno svoje povpraševanje in podpisano ponudbo (brez tujih podatkov)'
    );
  } finally {
    mockGoogleSrv.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST VARNOSTI: vseh ${checks} kontrol uspešnih (AI vizija/allowlist/Origin · shema · sličice · napake · PDF/A · prodajni tok + UPNQR · AI proračun · 3-portalna varnost)`);
process.exit(failed ? 1 : 0);
