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
  // nedovoljen izvor → 403 brez CORS glave
  let res = mockRes();
  await chat({ method: 'POST', headers: { origin: 'https://evil.example' }, body: {} }, res);
  ok(res.statusCode === 403, `nedovoljen izvor zavrnjen (403, dobimo ${res.statusCode})`);
  ok(!res.headers['access-control-allow-origin'], 'nedovoljen izvor: brez ACAO glave');
  // dovoljen izvor → odmev origin + Vary
  res = mockRes();
  await chat({ method: 'OPTIONS', headers: { origin: 'https://roksal-wpc-studio.vercel.app' }, body: {} }, res);
  ok(res.statusCode === 204 && res.headers['access-control-allow-origin'] === 'https://roksal-wpc-studio.vercel.app', 'dovoljen izvor: ACAO odmevan');
  ok(res.headers.vary === 'Origin', 'dovoljen izvor: Vary: Origin');
  // localhost (e2e/testi) dovoljen
  res = mockRes();
  await chat({ method: 'OPTIONS', headers: { origin: 'http://localhost:8000' }, body: {} }, res);
  ok(res.statusCode === 204, 'localhost dovoljen (e2e)');
  // brez safety_id → 400 (brez klica v omrežje)
  res = mockRes();
  await chat({ method: 'POST', headers: {}, body: { provider: 'kado' } }, res);
  ok(res.statusCode === 400, 'brez safety_id: 400');
  // neznan ponudnik → 400
  res = mockRes();
  await chat({ method: 'POST', headers: {}, body: { provider: 'hack', safety_id: 'abcdefgh12345678' } }, res);
  ok(res.statusCode === 400, 'neznan ponudnik: 400');
  // preveliko telo → 413
  res = mockRes();
  await chat({ method: 'POST', headers: {}, body: JSON.stringify({ x: 'y'.repeat(70000) }) }, res);
  ok(res.statusCode === 413, 'preveliko telo: 413');
  // models: nedovoljen izvor zavrnjen, dovoljen vrne LE allowlist
  res = mockRes();
  await models({ method: 'GET', headers: { origin: 'https://evil.example' } }, res);
  ok(res.statusCode === 403, 'models: nedovoljen izvor 403');
  res = mockRes();
  await models({ method: 'GET', headers: {} }, res);
  ok(res.body && Array.isArray(res.body.kado) && res.body.kado.length === 1 && res.body.allowlist === true, 'models: le dovoljeni modeli (allowlist)');
  // hitrostna vrata: po 20 zahtevah v minuti → 429
  let got429 = false;
  for (let i = 0; i < 25; i++) {
    const rr = mockRes();
    await chat({ method: 'POST', headers: { 'x-forwarded-for': '203.0.113.7' }, body: { provider: 'kado' } }, rr);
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

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST VARNOSTI: vseh ${checks} kontrol uspešnih (AI posrednik · shema · sličice · napake · PDF/A · prodajni tok + UPNQR)`);
process.exit(failed ? 1 : 0);
