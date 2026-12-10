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
  process.env.BYTEZ_API_KEY = process.env.BYTEZ_API_KEY || 'test-key-ne-resnicen';
  const { readFileSync } = await import('fs');
  const { createRequire } = await import('module');
  const loadCjs = (rel) => {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const mod = { exports: {} };
    const req = createRequire(new URL(rel, import.meta.url));
    new Function('module', 'exports', 'require', 'process', src)(mod, mod.exports, req, process);
    return mod.exports;
  };
  const chat = loadCjs('../api/ai/chat.js');
  // models.js izvaža tudi katalog za chat.js – privzeta izvozna pot ostane funkcija (Vercel handler).
  const modelsMod = loadCjs('../api/ai/models.js');
  const models = modelsMod.handler;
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
    Array.isArray(res.body.bytez) && res.body.bytez.includes('Qwen/Qwen3-4B') && res.body.bytez.includes('Qwen/Qwen2.5-VL-7B-Instruct') && Array.isArray(res.body.kado) && res.body.kado.includes('kado') && res.body.kado.includes('kado-overflow') && res.body.allowlist === true,
    'models: allowlist vključuje brezplačna Bytez modela (besedilo + vizija) ter kado in kado-overflow'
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
    ok(revUp?.model === 'nemotron-3.5-bolt-e4b:free' && revUp?.max_tokens === 1600, 'review + usmerjanje: vizualni super-vl preusmerjen na besedilni bolt-e4b in max_tokens=1600 ohranjen');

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

    // c) Bytez: brezplačni Qwen3-4B za besedilo in Qwen2.5-VL-7B za vizijo – modula se ne zamenjujeta
    res = mockRes();
    await chat({
      method: 'POST',
      headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.14' },
      body: { provider: 'bytez', model: 'Qwen/Qwen3-4B', prompt_id: 'intent', max_tokens: 400, safety_id: 'install12345678', messages: [{ role: 'user', content: 'Naredi ograjo 8 m' }] },
    }, res);
    const bytezUp = capturedUpstreams[capturedUpstreams.length - 1];
    ok(
      res.statusCode === 200 && bytezUp?.url === 'https://api.bytez.com/models/v2/openai/v1/chat/completions' && bytezUp?.payload?.model === 'Qwen/Qwen3-4B',
      'bytez: besedilni klic uporabi brezplačni Qwen3-4B prek OpenAI-združljive poti'
    );

    res = mockRes();
    await chat({
      method: 'POST',
      headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.15' },
      body: { provider: 'bytez', model: 'Qwen/Qwen3-4B', prompt_id: 'vision', safety_id: 'install12345678', messages: [{ role: 'user', content: [{ type: 'text', text: 'Preberi skico' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] },
    }, res);
    const bytezVis = capturedUpstreams[capturedUpstreams.length - 1]?.payload;
    ok(res.statusCode === 200 && bytezVis?.model === 'Qwen/Qwen2.5-VL-7B-Instruct', 'bytez vizija: besedilni model se preusmeri na večmodalni Qwen2.5-VL');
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
  ok(txt.startsWith('%PDF-1.7'), 'PDF/A-2b: glava %PDF-1.7 po ISO 32000-1 / ISO 19005-2');
  ok(txt.includes('/Type /FontFile2') || txt.includes('/FontFile2'), 'PDF/A: pisava vgrajena (FontFile2)');
  ok(txt.includes('/SigFlags 3') && txt.includes('PodpisProjektanta'), 'PDF/A: podpisno polje (AcroForm)');
  ok(txt.includes('pdfaid:part') && txt.includes('pdfaid:conformance') && txt.includes('pdf:Producer'), 'PDF/A: XMP metapodatki (part=2, B + usklajen pdf:Producer)');
  ok(txt.includes('/OutputIntents [') && txt.includes('/S /GTS_PDFA1') && txt.includes('sRGB'), 'PDF/A: /OutputIntents v /Catalog s podtipom /GTS_PDFA1 sRGB');
  ok(txt.includes('/Type /Pages /Kids [') && !/\/Type \/Pages \/Kids \[[^\]]+\] \/Count \d+ \/Parent/.test(txt), 'PDF/A: korensko vozlišče /Pages brez prepovedanega ključa /Parent');
  ok(txt.includes('/Metadata'), 'PDF/A: Metadata v katalogu');
}

// ================= 6. Prodajni tok api/store.js (RBAC + Origin + podpisana ponudba) + uradni ZBS UPNQR =================
console.log('6) Prodajni tok api/store.js (RBAC + Origin + HMAC ponudba) in ZBS UPNQR (jsQR V15/M/ECI=4)');
{
  const { createRequire } = await import('module');
  const req = createRequire(import.meta.url);
  const storeHandler = req('../api/store.js');
  const accessMod = req('../api/access.js');
  const jsQR = req('jsqr');

  const officeTok = accessMod.signPortalToken({ role: 'pisarna', portal: 'pisarna', name: 'Irena Kranj', exp: Date.now() + 3600000 });
  const monterMarkoTok = accessMod.signPortalToken({ role: 'monter', portal: 'monter', name: 'Marko', exp: Date.now() + 3600000 });

  const callStore = async (method, query, body, { token = '', origin = 'https://roksal-wpc-studio.vercel.app' } = {}) => {
    let code = 200, payload = null;
    const headers = { 'x-forwarded-for': '10.9.8.7' };
    if (origin !== null) headers.origin = origin;
    if (token) headers.authorization = `Bearer ${token}`;
    const fakeReq = { method, headers, query, body };
    const fakeRes = {
      setHeader() {},
      status(c) { code = c; return this; },
      json(obj) { payload = obj; return this; },
      end() { return this; },
    };
    await storeHandler(fakeReq, fakeRes);
    return { code, payload };
  };

  // P0: klic POST brez glave Origin (curl) in nepooblaščeno branje seznamov / potrjevanje plačil
  const rNoOrigin = await callStore('POST', {}, { action: 'inquiry.submit', inquiry: { customerName: 'Test', phone: '040' } }, { origin: null });
  const rSampleWithoutAddress = await callStore('POST', {}, { action: 'inquiry.submit', inquiry: { customerName: 'Test', phone: '041123456', lengthMm: 4000, widthOrHeightMm: 3000, consentPrivacy: true, wantSample: true, sampleAddress: '' } });
  ok(rNoOrigin.code === 403, 'store.js P0: POST brez glave Origin (curl) zavrnjen s 403');
  ok(rSampleWithoutAddress.code === 400, 'store.js: vzorec brez naslova za dostavo je zavrnjen na strežniku');
  const rUnauthInq = await callStore('POST', {}, { action: 'inquiry.list' });
  const rUnauthWo = await callStore('POST', {}, { action: 'workorder.list' });
  ok(rUnauthInq.code === 401 && rUnauthWo.code === 401, 'store.js P0: neavtenticiran inquiry.list in workorder.list zavrnjena s 401');
  const rMonterInq = await callStore('POST', {}, { action: 'inquiry.list' }, { token: monterMarkoTok });
  ok(rMonterInq.code === 403, 'store.js P0: monter nima dostopa do inquiry.list (403)');
  const rNoOrderList = await callStore('POST', {}, { action: 'order.list' });
  const rNoQuoteList = await callStore('POST', {}, { action: 'share.list' });
  const rNoProjectList = await callStore('POST', {}, { action: 'project.list' });
  const rNoProjectGet = await callStore('POST', {}, { action: 'project.get', id: 'RS-1' });
  const rNoDraftList = await callStore('POST', {}, { action: 'quote.draft.list' });
  const rMonterOrderList = await callStore('POST', {}, { action: 'order.list' }, { token: monterMarkoTok });
  ok(rNoOrderList.code === 401 && rNoQuoteList.code === 401, 'store.js: naročila in ponudbe zahtevajo prijavo');
  ok(rNoProjectList.code === 401 && rNoProjectGet.code === 401, 'store.js: seznam in branje projektov zahtevata prijavo');
  ok(rNoDraftList.code === 401, 'store.js: osnutki ponudb zahtevajo prijavo');
  ok(rMonterOrderList.code === 403, 'store.js: monter nima dostopa do evidence naročil');

  const sid = 'sh-test-flow-96bit-a1b2c3d4e5f6';
  const snapObj = { v: 1, shareId: sid, project: { name: 'Ograja Novak' }, offer: { total: 4200 }, arabaCfg: { pct: 30, arabaEur: 1260, iban: 'SI11 0201 0000 0000 000', reference: 'SI00 000020260001' } };
  const snapB64 = Buffer.from(JSON.stringify(snapObj), 'utf8').toString('base64url');

  const rUnauthSave = await callStore('POST', {}, { action: 'share.save', shareId: sid, snapshot: snapObj });
  ok(rUnauthSave.code === 401, 'store.js P0: neavtenticiran share.save zavrnjen s 401');

  const invalidPaymentSnap = { ...snapObj, arabaCfg: { ...snapObj.arabaCfg, iban: 'SI56 0201 0000 0000 000' } };
  const rInvalidIban = await callStore('POST', {}, { action: 'share.save', shareId: sid, snapshot: invalidPaymentSnap }, { token: officeTok });
  const invalidRefSnap = { ...snapObj, arabaCfg: { ...snapObj.arabaCfg, reference: 'SI00 -2026-001' } };
  const rInvalidRef = await callStore('POST', {}, { action: 'share.save', shareId: sid, snapshot: invalidRefSnap }, { token: officeTok });
  ok(rInvalidIban.code === 400 && rInvalidRef.code === 400, 'store.js P0: ponudba z IBAN-om ali UPN referenco, ki ne prestaneta validacije, ni izdana');

  const rSave = await callStore('POST', {}, { action: 'share.save', shareId: sid, snapshot: snapObj, shareB64: snapB64 }, { token: officeTok });
  ok(rSave.code === 200 && rSave.payload?.quoteFlow?.status === 'sent' && !!rSave.payload?.shareSig, 'store.js: Pisarna shrani ponudbo in prejme strežniški HMAC podpis (shareSig)');
  const rQuoteList = await callStore('POST', {}, { action: 'share.list' }, { token: officeTok });
  ok(rQuoteList.code === 200 && rQuoteList.payload?.quotes?.some((q) => q.shareId === sid), 'store.js: Pisarna lahko našteje shranjene ponudbe');
  ok(!('offer' in rQuoteList.payload.quotes.find((q) => q.shareId === sid)), 'store.js: seznam ponudb vrača metapodatke, ne cene in celotne vsebine');
  const draftId = sid + '-draft';
  const rDraftSave = await callStore('POST', {}, { action: 'quote.draft.save', shareId: draftId, snapshot: { shareId: draftId, project: { name: 'Osnutek test', number: 'RS-DRAFT', client: 'Test' }, offer: { total: 9999 } } }, { token: officeTok });
  const rDraftList = await callStore('POST', {}, { action: 'quote.draft.list' }, { token: officeTok });
  ok(rDraftSave.code === 200 && rDraftSave.payload?.shareId === draftId, 'store.js: Pisarna shrani osnutek brez izdaje ponudbe');
  ok(rDraftList.code === 200 && rDraftList.payload?.drafts?.some((q) => q.shareId === draftId), 'store.js: Pisarna našteje osnutke ponudb');
  ok(!('offer' in rDraftList.payload.drafts.find((q) => q.shareId === draftId)), 'store.js: seznam osnutkov ne vrača cenovne vsebine');
  const orderRecord = { id: 'NR-TEST-1', number: 'NR-TEST-1', customer: 'Test stranka', status: 'v pripravi', projectNumber: 'RS-TEST', revision: 'A' };
  const rOrderSave = await callStore('POST', {}, { action: 'order.save', order: orderRecord }, { token: officeTok });
  const rOrderList = await callStore('POST', {}, { action: 'order.list' }, { token: officeTok });
  ok(rOrderSave.code === 200 && rOrderSave.payload?.order?.id === orderRecord.id, 'store.js: Pisarna shrani naročilo');
  ok(rOrderList.code === 200 && rOrderList.payload?.orders?.some((o) => o.id === orderRecord.id), 'store.js: Pisarna lahko našteje shranjena naročila');

  const rFakeSign = await callStore('POST', {}, { action: 'share.sign', shareId: 'sh-neobstojeca-999', signature: { signerName: 'Napadalec' } });
  ok(rFakeSign.code === 404, 'store.js P0: share.sign za neobstoječi shareId zavrnjen s 404');

  const rTamperSign = await callStore('POST', {}, {
    action: 'share.sign', shareId: sid, shareB64: snapB64 + 'A', shareSig: rSave.payload.shareSig,
    signature: { signerName: 'Napadalec', arabaEur: 1 },
  });
  ok(rTamperSign.code === 403, 'store.js P0: spremenjen base64 ponudbe z neujemajočim HMAC podpisom zavrnjen s 403');

  const rView = await callStore('POST', {}, { action: 'share.viewed', shareId: sid });
  ok(rView.code === 200 && rView.payload?.quoteFlow?.status === 'viewed' && rView.payload?.quoteFlow?.viewedCount === 1, 'store.js: share.viewed preide v „viewed“ (1×)');

  // Stranka poskusi poslati ponarejeno arabo 0.01 €, strežnik pa uveljavi uradnih 1260 €
  const rSign = await callStore('POST', {}, {
    action: 'share.sign', shareId: sid, shareB64: snapB64, shareSig: rSave.payload.shareSig,
    signature: { signerName: 'Janez Novak', payerStreet: 'Cesta 12', payerCity: '4000 Kranj', arabaPct: 5, arabaEur: 0.01, arabaMethod: 'upn', sigData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pS8AAAAASUVORK5CYII=' },
  });
  ok(
    rSign.code === 200 &&
    rSign.payload?.quoteFlow?.status === 'signed' &&
    rSign.payload?.quoteFlow?.signature?.arabaEur === 1260,
    'store.js P0: share.sign zaklene uradni strežniški znesek arabe (1260 €) in ignorira prirejenega na odjemalcu'
  );

  const rUnauthPaid = await callStore('POST', {}, { action: 'share.paid', shareId: sid });
  ok(rUnauthPaid.code === 401, 'store.js P0: nepooblaščen share.paid zavrnjen s 401 (potrditev TRR dovoljena le Pisarni)');
  const rPaid = await callStore('POST', {}, { action: 'share.paid', shareId: sid, paidRef: 'UPN SI00 2026-001' }, { token: officeTok });
  ok(rPaid.code === 200 && rPaid.payload?.quoteFlow?.status === 'paid' && rPaid.payload?.quoteFlow?.paidVerified === true, 'store.js: Pisarna potrdi share.paid (paidVerified=true)');
  const rGet = await callStore('GET', { share: sid }, null, { origin: null });
  ok(rGet.code === 200 && rGet.payload?.share?.quoteFlow?.status === 'paid' && !!rGet.payload?.share?.expiresAt && rGet.payload?.share?.feedback?.some(f => f.status === 'approved'), 'store.js: GET ?share vrne celoten podpisan zapis z datumom poteka (expiresAt)');

  // Preklic (share.revoke -> 410 Gone) in potek (expiresAt v preteklosti -> 410 Gone)
  const rUnauthRevoke = await callStore('POST', {}, { action: 'share.revoke', shareId: sid });
  const rRevoke = await callStore('POST', {}, { action: 'share.revoke', shareId: sid }, { token: officeTok });
  const rAfterRevokeGet = await callStore('GET', { share: sid }, null, { origin: null });
  const rAfterRevokeSign = await callStore('POST', {}, { action: 'share.sign', shareId: sid, signature: { signerName: 'Pozno' } });
  ok(rUnauthRevoke.code === 401 && rRevoke.code === 200 && rAfterRevokeGet.code === 410 && rAfterRevokeSign.code === 410, 'store.js P1: share.revoke dovoljen le Pisarni; preklicana ponudba vrne 410 Gone stranki');

  await callStore('POST', {}, { action: 'share.save', shareId: 'sh-expired-test', expiresAt: '2020-01-01T00:00:00.000Z', snapshot: { project: { name: 'Potekla' }, arabaCfg: { iban: 'SI11 0201 0000 0000 000', reference: 'SI00 000020260001' } } }, { token: officeTok });
  const rExpiredGet = await callStore('GET', { share: 'sh-expired-test' }, null, { origin: null });
  ok(rExpiredGet.code === 410 && rExpiredGet.payload?.expired === true, 'store.js P1: potekla ponudba (expiresAt < zdaj) vrne 410 Gone');

  const prevProdEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  try {
    const rProdEphemeral = await callStore('POST', {}, { action: 'share.save', shareId: 'sh-prod-nodb', snapshot: { project: { name: 'Prod' } } }, { token: officeTok });
    ok(rProdEphemeral.code === 503, 'store.js P1: v produkciji brez trajne baze (DATABASE_URL / KV) je izdaja ponudbe blokirana s 503');
  } finally {
    if (prevProdEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevProdEnv;
  }

  const fsCheck = req('fs');
  const storeSrc = fsCheck.readFileSync('api/store.js', 'utf8');
  const pdfaApiSrc = fsCheck.readFileSync('api/pdfa.js', 'utf8');
  const vercelSrc = fsCheck.readFileSync('vercel.json', 'utf8');
  ok(!storeSrc.includes('e.message') && !pdfaApiSrc.includes('e.message') && storeSrc.includes('AND org_id = $1') && vercelSrc.includes('Strict-Transport-Security'), 'api/store.js + api/pdfa.js + vercel.json: brez razkrivanja e.message, z org_id filtrom in HSTS glavo');

  // Uradni ZBS UPN QR test: 19 polj + 20. vrstica kontrolna vsota + neodvisno branje z jsQR (Version 15, ECC_M, ECI=4 ISO-8859-2)
  const { buildUpnQrPayload, buildUpnQrSVG, encodeIso88592 } = await import('../js/share.js');
  const { normalizeIban, buildUpnReference, validUpnReference } = await import('../js/share.js');
  ok(!normalizeIban('SI56 0201 0000 0000 000') && normalizeIban('SI11 0201 0000 0000 000') === 'SI11020100000000000', 'UPN ponudbe: IBAN preverjen z mod-97; napačen IBAN je zavrnjen');
  ok(buildUpnReference('RS-2026-001') === 'SI00 000002026001' && validUpnReference('SI00 000020260001') && !validUpnReference('SI00 -2026-001'), 'UPN ponudbe: referenca SI00 je normalizirana v 12 števk');
  const { qrMatrix } = await import('../js/qr.js');

  const zbsRef = buildUpnQrPayload({
    payerName: 'Janez Čop',
    payerStreet: 'Slovenska cesta 12',
    payerCity: '4000 Kranj',
    amountEur: 1260.5,
    dueDate: '15.12.2026',
    iban: 'SI11 0201 0000 0000 000',
    reference: 'SI00 123456789012',
    recipientName: 'RentaCar d.o.o.',
    recipientStreet: 'Pohorska ulica 22',
    recipientCity: '2000 Maribor',
    purposeCode: 'OTHR',
    purpose: 'Araba za WPC konstrukcijo Žagar-Šubic',
  });
  const zbsLines = zbsRef.split('\n');
  // ZBS standard: 19 podatkovnih vrstic (indeksi 0..18) + 20. vrstica kontrolna vsota (indeks 19) + zaključni \n (indeks 20 prazen)
  const expectedSum19 = zbsLines.slice(0, 19).reduce((acc, l) => acc + l.length + 1, 0);
  ok(
    zbsLines.length === 21 &&
    zbsLines[0] === 'UPNQR' &&
    zbsLines[8] === '00000126050' &&
    zbsLines[16] === 'RentaCar d.o.o.' &&
    zbsLines[17] === 'Pohorska ulica 22' &&
    zbsLines[18] === '2000 Maribor' &&
    zbsLines[19] === String(expectedSum19).padStart(3, '0') &&
    zbsLines[20] === '',
    'UPNQR ZBS standard: točno 19 podatkovnih polj (vključno z Ulico in Krajem prejemnika) + 20. kontrolna vsota'
  );

  const isoBytes = encodeIso88592(zbsRef);
  const mat15 = qrMatrix(zbsRef, 'M', { minVersion: 15, maxVersion: 15, eci: 4, bytes: isoBytes });
  const quiet = 4, scale = 4, side = (mat15.length + 2 * quiet) * scale;
  const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < mat15.length; y++) {
    for (let x = 0; x < mat15.length; x++) {
      if (!mat15[y][x]) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const idx = (((y + quiet) * scale + dy) * side + ((x + quiet) * scale + dx)) * 4;
          rgba[idx] = 0; rgba[idx + 1] = 0; rgba[idx + 2] = 0;
        }
      }
    }
  }
  const decodedQr = jsQR(rgba, side, side);
  const hasEci4 = decodedQr?.chunks?.some((c) => c.type === 'eci' && c.assignmentNumber === 4);
  const exactIsoMatch = !!decodedQr && decodedQr.binaryData.length === isoBytes.length &&
    decodedQr.binaryData.every((b, idx) => b === isoBytes[idx]) &&
    decodedQr.binaryData.includes(0xC8) && // 'Č' v ISO-8859-2
    decodedQr.binaryData.includes(0xAE) && // 'Ž' v ISO-8859-2
    decodedQr.binaryData.includes(0xA9);   // 'Š' v ISO-8859-2
  ok(
    mat15.length === 77 &&
    decodedQr?.version === 15 &&
    hasEci4 &&
    exactIsoMatch,
    'UPNQR neodvisni bralnik jsQR: potrjena Version 15 (77×77), ECC_M, ECI=4 in bajtno točen ISO-8859-2 (Č/Š/Ž)'
  );

  const upnQr = buildUpnQrSVG({ payerName: 'Janez Čop', amountEur: 1260.5, iban: 'SI11 0201 0000 0000 000', reference: 'SI00 000020260001' });
  let defaultUpnBlocked = false;
  let invalidIbanBlocked = false;
  let invalidReferenceBlocked = false;
  try { buildUpnQrPayload({ payerName: 'Janez Čop', amountEur: 1260.5 }); } catch { defaultUpnBlocked = true; }
  try { buildUpnQrPayload({ iban: 'SI56020100000000000', reference: 'SI00 000020260001' }); } catch { invalidIbanBlocked = true; }
  try { buildUpnQrPayload({ iban: 'SI11 0201 0000 0000 000', reference: 'SI99 000020260001' }); } catch { invalidReferenceBlocked = true; }
  ok(defaultUpnBlocked && invalidIbanBlocked && invalidReferenceBlocked, 'UPN QR: manjkajoč/neveljaven IBAN ali sklic ne ustvari privzetega/neveljavnega QR');
  ok(upnQr.svg.startsWith('<svg') && upnQr.svg.includes('viewBox="0 0 85 85"'), 'UPNQR SVG: Version 15 + 4 moduli tihe cone (85×85)');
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
  const portalsSrc = readFs('js/portals.js', 'utf8');
  const robotsSrc = readFs('robots.txt', 'utf8');
  ok(
    accessSrc.includes('crypto.timingSafeEqual') &&
    accessSrc.includes('createHmac') &&
    !accessSrc.includes('roksal-woodcore-portal-secret') &&
    !portalsSrc.includes('fallbackMap') &&
    !portalsSrc.includes('roksal-kranj') &&
    !portalsSrc.includes('Igor Lozar') &&
    !portalsSrc.includes('OFFICE_PASSWORD') &&
    !portalsSrc.includes('INSTALLER_PINS') &&
    !portalsSrc.includes('GOOGLE_OFFICE_EMAILS') &&
    !portalsSrc.includes('GOOGLE_INSTALLER_EMAILS') &&
    !portalsSrc.includes('GOOGLE_CLIENT_ID') &&
    robotsSrc.includes('Disallow: /portal') &&
    robotsSrc.includes('Disallow: /osebje') &&
    robotsSrc.includes('Disallow: /ponudba/'),
    'api/access.js, js/portals.js & robots.txt P0: brez javnih demo gesel, imen monterjev ali env spremenljivk ter Disallow: /portal + /osebje + /ponudba/'
  );
  const accessHandler = reqCjs('../api/access.js');
  const callAccess = async (method, body = null, headers = { host: 'localhost:8000', origin: 'http://localhost:8000' }) => {
    let code = 200, payload = null;
    const req = { method, headers, body, socket: { remoteAddress: '127.0.0.1' } };
    const res = {
      setHeader() {},
      getHeader() { return undefined; },
      status(c) { code = c; return this; },
      json(p) { payload = p; return this; },
      end() { return this; },
    };
    await accessHandler(req, res);
    return { code, payload };
  };
  const rNoOrigAcc = await callAccess('POST', { action: 'login.office', password: 'roksal-kranj' }, { host: 'localhost:8000' });
  ok(rNoOrigAcc.code === 403, 'api/access.js P0: POST brez Origin zavrnjen s 403');
  const rEvil = await callAccess('POST', { action: 'login.office', password: 'roksal-kranj' }, { origin: 'https://evil.example', host: 'roksal.vercel.app' });
  ok(rEvil.code === 403, 'api/access.js: tuj Origin zavrnjen s 403');
  const rRosterAnon = await callAccess('GET', null, { host: 'localhost:8000' });
  ok(rRosterAnon.code === 200 && Array.isArray(rRosterAnon.payload?.installers) && rRosterAnon.payload.installers.length === 0, 'api/access.js: javni GET brez seje NE razkrije imen monterjev (installers=[])');
  const rBadPin = await callAccess('POST', { action: 'login.installer', pin: '9999' });
  ok(rBadPin.code === 401, 'api/access.js: napačen PIN monterja zavrnjen s 401');
  const rGoodPin = await callAccess('POST', { action: 'login.installer', pin: '1010' });
  ok(rGoodPin.code === 200 && rGoodPin.payload?.session?.role === 'monter' && rGoodPin.payload?.session?.name === 'Igor Lozar', 'api/access.js: veljaven PIN 1010 vrne vlogo monter (Igor Lozar)');
  const rGoodOff = await callAccess('POST', { action: 'login.office', password: 'roksal-kranj', name: 'Irena' });
  ok(rGoodOff.code === 200 && rGoodOff.payload?.session?.role === 'pisarna' && !!rGoodOff.payload?.token, 'api/access.js: veljavno geslo pisarne vrne podpisan HMAC žeton');
  const rRosterAuth = await callAccess('GET', null, { host: 'localhost:8000', authorization: `Bearer ${rGoodOff.payload.token}` });
  ok(rRosterAuth.code === 200 && rRosterAuth.payload?.installers?.length >= 5 && !JSON.stringify(rRosterAuth.payload).includes('1010'), 'api/access.js: avtenticirana Pisarna prejme seznam imen monterjev brez PIN kod');
  const shaPin = 'sha256$' + reqCjs('crypto').createHash('sha256').update('7391', 'utf8').digest('hex');
  ok(accessHandler.verifySecretCandidate('7391', shaPin) && !accessHandler.verifySecretCandidate('0000', shaPin), 'api/access.js: zgoščen PIN sha256$<hex> se preveri konstantno-časovno brez hranjenja čistopisa');
  const rVerify = await callAccess('POST', { action: 'verify', token: rGoodOff.payload.token });
  ok(rVerify.code === 200 && rVerify.payload?.session?.role === 'pisarna', 'api/access.js: verify potrdi veljaven žeton in zavrne ponarejenega');
  const rTamper = await callAccess('POST', { action: 'verify', token: rGoodOff.payload.token + 'x' });
  ok(rTamper.code === 401, 'api/access.js: spremenjen HMAC žeton zavrnjen s 401');

  const prevVercelEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  try {
    const rProdOff = await callAccess('POST', { action: 'login.office', password: 'roksal-kranj' });
    const rProdPin = await callAccess('POST', { action: 'login.installer', pin: '1010' });
    ok(rProdOff.code === 503 && rProdPin.code === 503, 'api/access.js P0 fail-closed: v produkciji brez env spremenljivk sta demo geslo in demo PIN strogo onemogočena (503)');
  } finally {
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
  }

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

    const officeCookie = (rCbOffice.headers['set-cookie'] || []).find((c) => c.startsWith('roksal_portal_sess='))?.split(';')[0] || '';
    const callStore = async (body, cookie = '') => {
      let sc = 200, pl = null;
      const req = { method: 'POST', query: {}, headers: { host: 'localhost:8000', origin: 'http://localhost:8000', ...(cookie ? { cookie } : {}) }, body, socket: { remoteAddress: '127.0.0.1' } };
      const res = { setHeader() {}, getHeader() { return undefined; }, status(c) { sc = c; return this; }, json(p) { pl = p; return this; }, end() { return this; } };
      await storeHandler(req, res);
      return { statusCode: sc, payload: pl };
    };
    const rMajaSub = await callStore({ action: 'inquiry.submit', inquiry: { id: 'POV-MAJA1', customerName: 'Maja Novak', phone: '041111222', lengthMm: 5000, widthOrHeightMm: 3000, consentPrivacy: true } }, custCookie);
    const majaAssignedId = rMajaSub.payload?.inquiry?.id || '';
    await callStore({ action: 'inquiry.submit', inquiry: { id: 'POV-DRUGI', customerName: 'Drug Kupec', phone: '041999888', email: 'drug@primer.si', lengthMm: 4000, widthOrHeightMm: 2000, consentPrivacy: true } }, '');
    await callStore({ action: 'share.save', shareId: 'sh-maja-1', snapshot: { project: { name: 'Terasa Maja' }, arabaCfg: { iban: 'SI11 0201 0000 0000 000', reference: 'SI00 000020260001' } } }, officeCookie);
    const rSigned = await callStore({ action: 'share.sign', shareId: 'sh-maja-1', signature: { signerName: 'Maja Novak', payerStreet: 'Cesta 12', payerCity: '4000 Kranj', arabaEur: 950, sigData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pS8AAAAASUVORK5CYII=' } }, custCookie);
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
      /^POV-[0-9A-F]{8}$/.test(majaAssignedId) &&
      rMajaMy.payload?.inquiries[0]?.id === majaAssignedId &&
      rMajaMy.payload?.quotes?.some((q) => q.shareId === 'sh-maja-1'),
      'api/store.js customer.my_items: stranka vidi izključno svoje povpraševanje (strežniški ID) in podpisano ponudbo (brez tujih podatkov)'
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
