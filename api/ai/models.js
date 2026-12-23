// Vercel serverless funkcija: modeli, ki jih posrednik DEJANSKO sprejme (allowlist).
// Ne razkrivamo celotnih seznamov ponudnikov – le modele, dovoljene za klice.
const PROD_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+-[a-z0-9]+\.e2b\.app$/;

function originAllowed(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (PROD_ORIGIN_RE.test(origin)) return true;
  if (!process.env.VERCEL && PREVIEW_ORIGIN_RE.test(origin)) return true;
  const appOrigin = (process.env.APP_ORIGIN || '').trim();
  return !!appOrigin && origin === appOrigin;
}

// Modeli, ki jih posrednik DEJANSKO sprejme – en vir resnice za /api/ai/models, chat in UI.
// Bytez je krovni katalog (100.000+ modelov); naloge usmerjamo na najkakovostnejši BREZPLAČNI model:
//   intent/review/explain/customer → Qwen/Qwen3-4B (odprt, brezplačen, dovolj zmogljiv za JSON in slovenščino)
//   vision (skice/fotografije)      → Qwen/Qwen2.5-VL-7B-Instruct (odprt, brezplačen, večmodalni)
// Zaporedje je tudi vrstni red padcev: najprej primarni brezplačni model, nato zanesljiva zaledja.
const MODELS = {
  intent: ['Qwen/Qwen3-4B', 'nemotron-3.5-bolt-e4b:free', 'deepseek-ai/deepseek-v4.1-flash-1214', 'kado-overflow'],
  review: ['Qwen/Qwen3-4B', 'nemotron-3.5-bolt-e4b:free', 'deepseek-ai/deepseek-v4.1-flash-1214', 'kado-overflow'],
  explain: ['Qwen/Qwen3-4B', 'nemotron-3.5-bolt-e4b:free', 'deepseek-ai/deepseek-v4.1-flash-1214', 'kado-overflow'],
  customer: ['Qwen/Qwen3-4B', 'nemotron-3.5-bolt-e4b:free', 'deepseek-ai/deepseek-v4.1-flash-1214', 'kado-overflow'],
  vision: ['deepseek-ai/deepseek-v4.1-flash-1214', 'Qwen/Qwen2.5-VL-7B-Instruct', 'nemotron-3.5-super-vl:free'],
};

const BYTEZ_BASE = 'https://api.bytez.com/models/v2';
const MUNITO_EU_BASE = 'https://api.eu.munito.ai/inference/v1';

// deepseek-ai/deepseek-v4.1-flash-1017 je zastarel od 2027-01-05 (zamenja ga 1214) –
// začasno ostaja v allowlistu za združljivost, privzeti model je 1214.
const MODEL_ALLOWLIST = {
  kado: new Set(['kado', 'kado-overflow']),
  crow: new Set(['nemotron-3.5-bolt-e4b:free', 'nemotron-3.5-super-vl:free']),
  munito: new Set([
    'deepseek-ai/deepseek-v4.1-flash-1214',
    'deepseek-ai/deepseek-v4.1-flash-1017',
  ]),
};

function providerFor(model) {
  if (MODEL_ALLOWLIST.kado.has(model)) return 'kado';
  if (MODEL_ALLOWLIST.crow.has(model)) return 'crow';
  if (MODEL_ALLOWLIST.munito.has(model)) return 'munito';
  return 'bytez';
}

// Iz berljive oznake 'provider:model' (npr. 'bytez:Qwen/Qwen3-4B') naredi { provider, model }.
function parseModelRef(ref) {
  const s = String(ref || '');
  const i = s.indexOf(':');
  if (i < 0) return { provider: providerFor(s), model: s };
  return { provider: s.slice(0, i), model: s.slice(i + 1) };
}

// Človeku berljiv katalog dovoljenih modelov za /api/ai/models (brez razkritja ključev).
function modelCatalog() {
  return {
    munito: [...MODEL_ALLOWLIST.munito],
    bytez: [...new Set([...MODELS.intent, ...MODELS.vision].filter((mm) => providerFor(mm) === 'bytez'))],
    crow: [...MODEL_ALLOWLIST.crow],
    kado: [...MODEL_ALLOWLIST.kado],
  };
}

module.exports.handler = async function handler(req, res) {
  const h = (req && req.headers) || {};
  const origin = h.origin;
  if (origin) {
    if (!originAllowed(origin)) return res.status(403).json({ error: 'nedovoljen izvor' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (String(h['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
    return res.status(403).json({ error: 'nedovoljen izvor' });
  }
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.status(200).json({ ...modelCatalog(), allowlist: true });
};

// Vir resnice in krmilnik za api/ai/chat.js (CommonJS): modeli, usmerjanje in katalog.
module.exports.BYTEZ_BASE = BYTEZ_BASE;
module.exports.MUNITO_EU_BASE = MUNITO_EU_BASE;
module.exports.MODELS = MODELS;
module.exports.MODEL_ALLOWLIST = MODEL_ALLOWLIST;
module.exports.providerFor = providerFor;
module.exports.parseModelRef = parseModelRef;
module.exports.modelCatalog = modelCatalog;
module.exports.originAllowed = originAllowed;
