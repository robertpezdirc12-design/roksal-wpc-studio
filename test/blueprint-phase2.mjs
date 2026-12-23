// Preskus faze 2: AI Vision ROI izrez, stroga JSON shema, api/ai/chat.js blueprint_roi in benchmark ocenjevalnik.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
  extractBlueprintJson,
  normalizeRoiBox,
  parseBlueprintRoiResponse,
  requestBlueprintRoiAnalysis,
  encodeCanvasRoiToJpeg,
  MAX_ROI_DATA_URL_CHARS,
} from '../js/blueprint.js';
import {
  loadVisionRoiCases,
  scoreVisionRoiCase,
  summarizeVisionRoiBenchmark,
  renderSyntheticRoiCanvas,
} from '../benchmark/vision-roi-benchmark.mjs';

const require = createRequire(import.meta.url);
function loadChatFresh() {
  const p = require.resolve('../api/ai/chat.js');
  delete require.cache[p];
  return require('../api/ai/chat.js');
}

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ✓', msg); }
  else { failed++; console.error('  ✗', msg); }
}

console.log('A) Normalizacija ROI okvirja in ekstrakcija JSON');
const box = normalizeRoiBox({ x: 300, y: 200 }, { x: 100, y: 50 }, 800, 600);
ok(box && box.x === 100 && box.y === 50 && box.w === 200 && box.h === 150, 'normalizeRoiBox uredi obrnjen poteg miške');
const clamped = normalizeRoiBox({ x: -20, y: -10 }, { x: 999, y: 999 }, 400, 300);
ok(clamped && clamped.x === 0 && clamped.y === 0 && clamped.w === 400 && clamped.h === 300, 'normalizeRoiBox omeji koordinate na robove strani');
ok(normalizeRoiBox({ x: 10, y: 10 }, { x: 15, y: 15 }, 400, 300) === null, 'zavrne premajhen ROI okvir (< 12 pt)');

const fenced = 'Tu je rezultat:\n```json\n{"scale":"1:50","dimensions":[{"label":"Višina","value":1800,"unit":"mm"}],"unreadable":[]}\n```';
const parsedFence = extractBlueprintJson(fenced);
ok(parsedFence && parsedFence.scale === '1:50' && parsedFence.dimensions.length === 1, 'extractBlueprintJson očisti markdown fence in ekstrahira JSON');
ok(extractBlueprintJson('neveljaven odgovor brez JSON') === null, 'extractBlueprintJson vrne null ob neveljavnem besedilu');

console.log('B) Stroga shema AI Vision ROI in navzkrižno preverjanje proti vektorskemu PDF');
const existingPlan = [
  { id: 'bp-1-1', page: 1, origin: 'vector', type: 'visina', value: 1800, unit: 'mm', valueMm: 1800, bbox: { x: 120, y: 80, w: 60, h: 14 }, ignored: false },
  { id: 'bp-1-2', page: 1, origin: 'vector', type: 'dolzina', value: 4500, unit: 'mm', valueMm: 4500, bbox: { x: 130, y: 110, w: 80, h: 14 }, ignored: false },
];
const aiRaw = JSON.stringify({
  scale: 'M 1:50',
  dimensions: [
    { label: 'Višina ograje', rawText: '180 cm', value: 180, unit: 'cm', type: 'visina', clarity: 'high', confidence: 'measured' },
    { label: 'Dolžina ograje', rawText: '4800 mm', value: 4800, unit: 'mm', type: 'dolzina', clarity: 'medium' },
    { label: 'Naklon', rawText: '2,5 %', value: 2.5, unit: '%', type: 'naklon', clarity: 'low' },
    { label: 'Kot', rawText: '90°', value: 90, unit: '°', type: 'kot', clarity: 'high' },
    { label: 'Slaba enota', value: 12, unit: 'in', type: 'dolzina' },
    { label: 'Absurdna', value: 999999, unit: 'mm', type: 'dolzina' },
    { label: 'Negativna', value: -50, unit: 'mm', type: 'dolzina' },
  ],
  unreadable: ['Spodnji desni kot'],
  notes: 'Ocenjene vrednosti – nosilnost potrdi statik.',
});
const res = parseBlueprintRoiResponse(aiRaw, { page: 1, roiBbox: { x: 100, y: 60, w: 200, h: 120 }, model: 'Qwen2.5-VL-7B', existingCandidates: existingPlan });
ok(res.ok && res.candidates.length === 4, `sprejme 4 veljavne dimenzije (${res.candidates.length})`);
ok(res.rejected.length === 3, `zavrne 3 neveljavne dimenzije v rejected[] (${res.rejected.length})`);
ok(res.candidates.every(c => c.confidence === 'estimated' && c.origin === 'ai_roi'), 'AI nikoli ne sme vrniti measured/plan_read (tudi če model pošlje confidence="measured")');
ok(res.candidates[0].crossCheck === 'match' && res.candidates[0].matchedPlanId === 'bp-1-1', '180 cm (1800 mm) označi crossCheck="match" z vektorskim 1800 mm');
ok(res.candidates[1].crossCheck === 'conflict' && res.candidates[1].matchedPlanId === 'bp-1-2', '4800 mm vs 4500 mm označi crossCheck="conflict"');
ok(res.unreadable.length === 1 && res.scale === 'M 1:50', 'ohrani unreadable[] in scale');

const badRes = parseBlueprintRoiResponse('brez JSON', { page: 1 });
ok(badRes.ok === false && badRes.error, 'neveljaven AI odgovor varno vrne ok=false');

console.log('C) Klic requestBlueprintRoiAnalysis (fallback veriga + omejitve)');
const calls = [];
const mockFetch = async (url, init) => {
  const b = JSON.parse(init.body);
  calls.push({ url, provider: b.provider, model: b.model, prompt_id: b.prompt_id, reasoning_effort: b.reasoning_effort });
  if (b.provider === 'munito' || b.provider === 'bytez') return { ok: false, status: 503, json: async () => ({ error: 'offline' }) };
  return { ok: true, status: 200, json: async () => ({ _provider: 'crow', _model: 'nemotron-3.5-super-vl:free', choices: [{ message: { content: '{"dimensions":[{"label":"A","value":1200,"unit":"mm","type":"dolzina","clarity":"high"}]}' } }] }) };
};
const rCall = await requestBlueprintRoiAnalysis('data:image/jpeg;base64,AAAA', { hint: 'test', fetchFn: mockFetch, checkQuota: false, installId: 'testinstall12345' });
ok(calls.length === 3 && calls[0].provider === 'munito' && calls[0].reasoning_effort === 'low' && calls[1].provider === 'bytez' && calls[1].reasoning_effort === undefined && calls[2].provider === 'crow' && calls[0].prompt_id === 'blueprint_roi', 'padec iz munito DeepSeek-V4.1-Flash-1214 (EU, reasoning_effort=low) → bytez Qwen2.5-VL → crow super-vl z prompt_id=blueprint_roi');
ok(rCall.model === 'nemotron-3.5-super-vl:free', 'vrne uporabljen model');

let threwOversize = false;
try { await requestBlueprintRoiAnalysis('data:image/jpeg;base64,' + 'A'.repeat(MAX_ROI_DATA_URL_CHARS + 10), { fetchFn: mockFetch, checkQuota: false }); }
catch { threwOversize = true; }
ok(threwOversize, 'odjemalec zavrne prevelik ROI (> 390 KB) pred pošiljanjem');

console.log('D) Varnostni ovoj strežnika api/ai/chat.js za prompt_id=blueprint_roi');
function mockRes() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; },
    end() { return this; },
  };
}
const origFetch = global.fetch;
const origMunito = process.env.MUNITO_API_KEY;
const origMunitoBase = process.env.MUNITO_BASE_URL;
const origBytez = process.env.BYTEZ_API_KEY;
const origCrow = process.env.CROW_API_KEY;
process.env.MUNITO_API_KEY = 'test-munito';
process.env.MUNITO_BASE_URL = 'https://evil.example/v1'; // mora biti zavrnjen na EU gostitelja
process.env.BYTEZ_API_KEY = 'test-bytez';
process.env.CROW_API_KEY = 'test-crow';
const chat = loadChatFresh();
const healthMod = require('../api/ai/health.js');
const modelsMod = require('../api/ai/models.js');
const captured = [];
global.fetch = async (url, init) => {
  captured.push({ url, payload: JSON.parse(init.body) });
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"dimensions":[],"unreadable":[],"notes":"ok statik"}' } }] }) };
};
const validOrigin = { origin: 'https://roksal-wpc-studio.vercel.app' };
try {
  // 0) Munito EU gostitelj, privzeti nezastareli model 1214, SSRF zaščita MUNITO_BASE_URL in health/models katalog
  const rM = mockRes();
  await chat({
    method: 'POST',
    headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.40' },
    body: JSON.stringify({
      provider: 'munito', model: 'unlisted/evil-model', prompt_id: 'blueprint_roi', safety_id: 'install12345678',
      reasoning_effort: 'low',
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Preberi ROI' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }],
    }),
  }, rM);
  const mCap = captured[0];
  ok(rM.statusCode === 200 && mCap?.url === 'https://api.eu.munito.ai/inference/v1/chat/completions' && mCap?.payload?.model === 'deepseek-ai/deepseek-v4.1-flash-1214' && mCap?.payload?.reasoning_effort === 'low', 'munito uporabi EU gostitelja (zavrže neveljaven MUNITO_BASE_URL), privzeti model 1214 in reasoning_effort=low');
  const rH = mockRes();
  await healthMod({ method: 'GET', headers: validOrigin }, rH);
  ok(rH.body?.providers?.munito === true, 'health.js vrne boolean munito=true brez razkritja ključa');
  const rCat = mockRes();
  await modelsMod.handler({ method: 'GET', headers: validOrigin }, rCat);
  ok(Array.isArray(rCat.body?.munito) && rCat.body.munito.includes('deepseek-ai/deepseek-v4.1-flash-1214'), 'models.js vključuje munito allowlist');

  // 1) Sprejme 100 KB JPEG in preusmeri besedilni model na Qwen2.5-VL-7B-Instruct
  const bigJpg = 'data:image/jpeg;base64,' + 'A'.repeat(100000);
  const r1 = mockRes();
  await chat({
    method: 'POST',
    headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.41' },
    body: JSON.stringify({
      provider: 'bytez', model: 'Qwen/Qwen3-4B', prompt_id: 'blueprint_roi', safety_id: 'install12345678',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Preberi ROI' }, { type: 'image_url', image_url: { url: bigJpg } }] }],
    }),
  }, r1);
  ok(r1.statusCode === 200 && captured[1]?.payload?.model === 'Qwen/Qwen2.5-VL-7B-Instruct' && captured[1]?.payload?.messages?.[0]?.content?.includes('ROI'), 'strežnik sprejme blueprint_roi, uporabi ROI prompt in preusmeri na Qwen2.5-VL-7B-Instruct');

  // 2) Zavrne > 420 KB sliko
  const tooBig = 'data:image/jpeg;base64,' + 'A'.repeat(430000);
  const r2 = mockRes();
  await chat({
    method: 'POST',
    headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.42' },
    body: JSON.stringify({
      provider: 'bytez', prompt_id: 'blueprint_roi', safety_id: 'install12345678',
      messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: tooBig } }] }],
    }),
  }, r2);
  ok(r2.statusCode === 400, `strežnik zavrne preveliko ROI sliko (${r2.statusCode})`);

  // 3) Zavrne 2 sliki v enem zahtevku
  const r3 = mockRes();
  await chat({
    method: 'POST',
    headers: { ...validOrigin, 'x-forwarded-for': '198.51.100.43' },
    body: JSON.stringify({
      provider: 'crow', prompt_id: 'blueprint_roi', safety_id: 'install12345678',
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } },
      ] }],
    }),
  }, r3);
  ok(r3.statusCode === 400, 'strežnik zavrne več kot 1 sliko na zahtevek');
} finally {
  global.fetch = origFetch;
  if (origMunito === undefined) delete process.env.MUNITO_API_KEY; else process.env.MUNITO_API_KEY = origMunito;
  if (origMunitoBase === undefined) delete process.env.MUNITO_BASE_URL; else process.env.MUNITO_BASE_URL = origMunitoBase;
  if (origBytez === undefined) delete process.env.BYTEZ_API_KEY; else process.env.BYTEZ_API_KEY = origBytez;
  if (origCrow === undefined) delete process.env.CROW_API_KEY; else process.env.CROW_API_KEY = origCrow;
}

console.log('E) Vision ROI Benchmark (6 primerov, adaptivno JPEG kodiranje, kazen za halucinacije)');
const cases = loadVisionRoiCases();
ok(cases.length === 6, `naloženih 6 referenčnih ROI primerov (${cases.length})`);
const perfectScores = [];
for (const c of cases) {
  const cv = await renderSyntheticRoiCanvas(c.id);
  const enc = encodeCanvasRoiToJpeg(cv);
  ok(enc.dataUrl.startsWith('data:image/jpeg;base64,') && enc.dataUrl.length <= MAX_ROI_DATA_URL_CHARS, `ROI slika ${c.id} kodirana (${enc.approxKb} KB ≤ 390 KB)`);
  const sim = c.expectUnreadable
    ? { scale: null, dimensions: [], unreadable: ['nečitljivo'], notes: 'ocenjeno' }
    : { scale: c.scale, dimensions: c.expected.map((e) => ({ ...e, rawText: `${e.value} ${e.unit}`, clarity: 'high' })), unreadable: [] };
  perfectScores.push(scoreVisionRoiCase(parseBlueprintRoiResponse(JSON.stringify(sim)), c));
}
const perfSummary = summarizeVisionRoiBenchmark(perfectScores);
ok(perfSummary.avgF1 === 1 && perfSummary.antiHallucinationPass && perfSummary.schemaValidRate === 1, 'benchmark ocenjevalnik pravilno oceni popolne odgovore (F1=1.0)');

const halluCase = cases.find((c) => c.id === 'ambiguous-blur');
const halluScore = scoreVisionRoiCase(parseBlueprintRoiResponse('{"dimensions":[{"label":"Izmišljeno","value":3000,"unit":"mm","type":"dolzina"}],"unreadable":[]}'), halluCase);
ok(halluScore.hallucinations === 1 && halluScore.antiHallucinationOk === false && halluScore.precision === 0, 'benchmark kaznuje halucinirano mero na nečitljivem izrezu');

console.log('F) UI pogodba (faza 2) in RBAC');
const html = fs.readFileSync('index.html', 'utf8');
const pdfTabMatch = html.match(/<div class="msub-page" data-m="pdf">([\s\S]*?)<!-- Fotografija -->/);
ok(!!pdfTabMatch && pdfTabMatch[1].includes('data-bp-mode="roi"') && pdfTabMatch[1].includes('id="bp-roi-consent"') && pdfTabMatch[1].includes('id="bp-roi-analyze"'), 'index.html vsebuje ROI orodje, soglasje in gumb za analizo');
const primaryBtns = (pdfTabMatch?.[1].match(/btn primary/g) || []).length;
ok(primaryBtns <= 1, `podpanel PDF načrt še vedno ima ≤ 1 .btn.primary (${primaryBtns})`);
const versionsSrc = fs.readFileSync('js/versions.js', 'utf8');
ok(versionsSrc.includes('#bp-roi-analyze'), 'MEAS_BTS v js/versions.js ščiti #bp-roi-analyze pred vlogo ogled');

console.log(failed ? `\nNAPAKE: ${failed} / ${passed + failed} kontrol` : `\nBLUEPRINT FAZA 2: vseh ${passed} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
