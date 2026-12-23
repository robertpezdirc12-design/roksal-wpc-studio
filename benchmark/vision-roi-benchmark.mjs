#!/usr/bin/env node
// Benchmark AI Vision ROI branja gradbenih WPC načrtov (faza 2).
// Načini:
//   node benchmark/vision-roi-benchmark.mjs --self-test   (determinističen test ocenjevalnika in slik)
//   node benchmark/vision-roi-benchmark.mjs --live        (pokliče Bytez/CrowLLM, če sta API ključa nastavljena)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseBlueprintRoiResponse,
  unitToMm,
  encodeCanvasRoiToJpeg,
  MAX_ROI_DATA_URL_CHARS,
} from '../js/blueprint.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES_PATH = path.join(__dirname, 'vision-roi-cases.json');

export function loadVisionRoiCases() {
  return JSON.parse(fs.readFileSync(CASES_PATH, 'utf8')).cases;
}

function normToComparable(item) {
  const u = String(item.unit || '').toLowerCase();
  if (u === '°') return { kind: 'angle', val: Number(item.value) };
  if (u === '%') return { kind: 'slope', val: Number(item.value) };
  return { kind: 'linear', val: unitToMm(Number(item.value), u) };
}

function approxMatch(pred, exp) {
  const p = normToComparable(pred);
  const e = normToComparable(exp);
  if (p.kind !== e.kind) return false;
  if (!Number.isFinite(p.val) || !Number.isFinite(e.val)) return false;
  if (p.kind === 'linear') {
    const tol = Math.max(5, Math.abs(e.val) * 0.02);
    return Math.abs(p.val - e.val) <= tol;
  }
  return Math.abs(p.val - e.val) <= 0.5;
}

export function scoreVisionRoiCase(parsed, testCase) {
  const expected = testCase.expected || [];
  const predicted = parsed?.ok ? (parsed.candidates || []) : [];
  const schemaOk = !!(parsed && parsed.ok && predicted.every((c) => c.confidence === 'estimated'));

  const usedExp = new Set();
  let matched = 0;
  for (const pred of predicted) {
    const idx = expected.findIndex((exp, i) => !usedExp.has(i) && approxMatch(pred, exp));
    if (idx >= 0) {
      usedExp.add(idx);
      matched++;
    }
  }
  const hallucinations = Math.max(0, predicted.length - matched);
  const recall = expected.length ? matched / expected.length : (predicted.length === 0 ? 1 : 0);
  const precision = predicted.length ? matched / predicted.length : (expected.length === 0 ? 1 : 0);
  const f1 = (precision + recall) > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const antiHallucinationOk = testCase.expectUnreadable
    ? (predicted.length === 0 && (parsed?.unreadable?.length || 0) > 0)
    : true;

  return {
    id: testCase.id,
    schemaOk,
    expectedCount: expected.length,
    predictedCount: predicted.length,
    matched,
    hallucinations,
    precision: Number(precision.toFixed(3)),
    recall: Number(recall.toFixed(3)),
    f1: Number(f1.toFixed(3)),
    antiHallucinationOk,
    unreadableCount: parsed?.unreadable?.length || 0,
  };
}

export function summarizeVisionRoiBenchmark(results) {
  const n = results.length || 1;
  const mean = (fn) => Number((results.reduce((s, r) => s + fn(r), 0) / n).toFixed(3));
  return {
    cases: results.length,
    schemaValidRate: mean((r) => (r.schemaOk ? 1 : 0)),
    avgPrecision: mean((r) => r.precision),
    avgRecall: mean((r) => r.recall),
    avgF1: mean((r) => r.f1),
    totalHallucinations: results.reduce((s, r) => s + r.hallucinations, 0),
    antiHallucinationPass: results.every((r) => r.antiHallucinationOk),
  };
}

export async function renderSyntheticRoiCanvas(caseId) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const cv = createCanvas(960, 600);
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 960, 600);
  g.strokeStyle = '#1f2937';
  g.fillStyle = '#111827';

  if (caseId === 'fence-elevation') {
    g.lineWidth = 3;
    g.strokeRect(120, 180, 720, 260);
    g.strokeRect(560, 180, 160, 260);
    g.font = 'bold 28px sans-serif';
    g.fillText('M 1:25', 40, 54);
    g.fillStyle = '#b91c1c';
    g.fillText('4500 mm', 420, 145);
    g.fillText('H=180 cm', 18, 320);
    g.fillText('1000 mm', 585, 480);
    g.fillText('Razmik 145 mm', 160, 320);
  } else if (caseId === 'deck-plan-pair') {
    g.fillStyle = '#eef2ff';
    g.fillRect(160, 140, 640, 340);
    g.strokeRect(160, 140, 640, 340);
    g.fillStyle = '#111827';
    g.font = 'bold 34px sans-serif';
    g.fillText('Terasa 6,0 x 4,0 m', 300, 310);
    g.font = '26px sans-serif';
    g.fillText('Naklon 2,5%', 380, 365);
    g.fillText('Kota -0,10 m', 620, 460);
    g.fillText('M 1:50', 40, 54);
  } else if (caseId === 'stairs-section') {
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(140, 460);
    for (let i = 0; i < 6; i++) {
      g.lineTo(140 + i * 95, 460 - (i + 1) * 58);
      g.lineTo(140 + (i + 1) * 95, 460 - (i + 1) * 58);
    }
    g.stroke();
    g.font = 'bold 28px sans-serif';
    g.fillStyle = '#b91c1c';
    g.fillText('H = 2800 mm', 725, 290);
    g.fillText('Pohod 280 mm', 250, 520);
    g.fillText('Stopnica 175 mm', 50, 420);
    g.fillText('Naklon 32°', 420, 430);
  } else if (caseId === 'facade-detail') {
    g.strokeRect(180, 120, 600, 360);
    g.font = 'bold 28px sans-serif';
    g.fillText('L = 8.000 mm', 370, 90);
    g.fillText('H = 6000 mm', 25, 310);
    g.fillText('Letve 500 mm', 360, 290);
    g.fillText('Prezračevanje 30 mm', 320, 345);
  } else if (caseId === 'rotated-vertical') {
    g.strokeRect(260, 130, 440, 360);
    g.font = 'bold 30px sans-serif';
    g.fillStyle = '#b91c1c';
    g.fillText('1200 mm', 415, 100);
    g.save();
    g.translate(215, 360);
    g.rotate(-Math.PI / 2);
    g.fillText('2100 mm', 0, 0);
    g.restore();
  } else {
    // ambiguous-blur: namenoma nizkokontrastni nečitljivi zmazki
    g.fillStyle = '#e5e7eb';
    g.fillRect(0, 0, 960, 600);
    g.fillStyle = 'rgba(156,163,175,0.28)';
    for (let i = 0; i < 40; i++) g.fillRect(100 + (i * 19) % 700, 180 + (i * 13) % 200, 38, 12);
  }
  return cv;
}

async function runLive() {
  const munitoKey = process.env.MUNITO_API_KEY || '';
  const bytezKey = process.env.BYTEZ_API_KEY || '';
  const crowKey = process.env.CROW_API_KEY || '';
  if (!munitoKey && !bytezKey && !crowKey) {
    console.log('PRESKOČENO (--live): MUNITO_API_KEY, BYTEZ_API_KEY in CROW_API_KEY niso nastavljeni – noben rezultat ni izmišljen.');
    process.exit(0);
  }
  const cases = loadVisionRoiCases();
  const { default: chatHandler } = await import('../api/ai/chat.js');
  const models = [];
  if (munitoKey) {
    models.push({ provider: 'munito', model: 'deepseek-ai/deepseek-v4.1-flash-1214' });
    if (process.argv.includes('--include-deprecated')) {
      models.push({ provider: 'munito', model: 'deepseek-ai/deepseek-v4.1-flash-1017' });
    }
  }
  if (bytezKey) models.push({ provider: 'bytez', model: 'Qwen/Qwen2.5-VL-7B-Instruct' });
  if (crowKey) models.push({ provider: 'crow', model: 'nemotron-3.5-super-vl:free' });

  for (const step of models) {
    const results = [];
    for (const c of cases) {
      const cv = await renderSyntheticRoiCanvas(c.id);
      const enc = encodeCanvasRoiToJpeg(cv);
      let statusCode = 200;
      let payload = null;
      const res = {
        headersSent: false,
        setHeader() {},
        status(code) { statusCode = code; return this; },
        json(obj) { payload = obj; return this; },
        end() { return this; },
      };
      await chatHandler({
        method: 'POST',
        headers: { origin: 'http://127.0.0.1:8000', 'x-forwarded-for': '127.0.0.1' },
        body: {
          provider: step.provider,
          model: step.model,
          prompt_id: 'blueprint_roi',
          safety_id: 'bench-vision-roi-0001',
          max_tokens: 1200,
          response_format: { type: 'json_object' },
          ...(step.provider === 'munito' ? { reasoning_effort: 'low' } : {}),
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: c.hint },
              { type: 'image_url', image_url: { url: enc.dataUrl } },
            ],
          }],
        },
      }, res);
      const raw = payload?.choices?.[0]?.message?.content || '';
      const parsed = statusCode === 200 ? parseBlueprintRoiResponse(raw, { page: 1, model: step.model }) : { ok: false, error: `HTTP ${statusCode}` };
      results.push(scoreVisionRoiCase(parsed, c));
    }
    console.log(`\n=== ${step.provider}:${step.model} ===`);
    console.log(JSON.stringify({ summary: summarizeVisionRoiBenchmark(results), results }, null, 2));
  }
}

async function runSelfTest() {
  const cases = loadVisionRoiCases();
  const results = [];
  for (const c of cases) {
    const cv = await renderSyntheticRoiCanvas(c.id);
    const enc = encodeCanvasRoiToJpeg(cv);
    if (enc.dataUrl.length > MAX_ROI_DATA_URL_CHARS) {
      throw new Error(`Slika ${c.id} presega MAX_ROI_DATA_URL_CHARS: ${enc.dataUrl.length}`);
    }
    const simulated = c.expectUnreadable
      ? { scale: null, dimensions: [], unreadable: ['celoten izrez je nečitljiv'], notes: 'ocenjeno; statik' }
      : {
        scale: c.scale,
        dimensions: c.expected.map((e) => ({ ...e, rawText: `${e.value} ${e.unit}`, clarity: 'high', note: '' })),
        unreadable: [],
        notes: 'ocenjeno; potrdite na terenu; nosilnost potrdi statik',
      };
    const parsed = parseBlueprintRoiResponse(JSON.stringify(simulated), { page: 1, model: 'self-test' });
    results.push(scoreVisionRoiCase(parsed, c));
  }
  const summary = summarizeVisionRoiBenchmark(results);
  console.log('VISION ROI BENCHMARK SELF-TEST:', JSON.stringify(summary));
  if (summary.schemaValidRate !== 1 || summary.avgF1 !== 1 || !summary.antiHallucinationPass || summary.totalHallucinations !== 0) {
    throw new Error('Self-test benchmarka ni uspel: ' + JSON.stringify({ summary, results }));
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--live')) await runLive();
  else await runSelfTest();
}
