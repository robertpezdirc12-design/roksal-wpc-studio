// SOMA pomočnik: ukazi v naravnem jeziku → strukturiran predlog z razliko
// parametrov, dokazi in potrditvijo (vzorec: predlagaj → pokaži predogled →
// potrdi → izvedi). Deluje lokalno (pravilni razlagalnik) – brez zunanjih storitev.
// Večtočkovni pogovor: »in vrata 1200« se nanaša na nazadnje obravnavani modul.
// Geometrija in količine ostajajo v pristojnosti programa, nosilnost statika.
import { toast } from './measure.js';
import { playSound, getAiUsage, canUseAiCall, recordAiCall } from './settings.js';
import { OPERATIONS, runOperations, listWorkflows, saveWorkflow, renderOpLog } from './operations.js';
import { state, commit, pushUndo, bus } from './state.js';
import { parseLen } from './geometry.js';
import { GEN_FORMS, applyParamsToForm, readFormParams, generateFromForm } from './formmap.js';
import { computeOffer } from './pisarna.js';
import { runChecks } from './kontrola.js';
import { DISCLAIMER } from './norms.js';
import { snapshotVariant } from './variants.js';
import { listTemplates, applyTemplate } from './templates.js';
import { wpcFenceGeometry } from './wpcfence.js';
import { deckGeometry } from './deck.js';
import { stairsGeometry } from './stairs.js';
import { facadeGeometry } from './facade.js';
import { estimateGenPrice } from './output.js';
import { profileById, undo } from './state.js';
import { askMonterAi, stripPricesForInstaller } from './airoles.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// kontekst pogovora (večtočkovnost)
let lastContext = { kind: null };
const STATS_KEY = 'roksal-copilot-stats';
function copilotStats() {
  try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(STATS_KEY)) || '{}') || {}; } catch (e) { return {}; }
}
function bumpStat(k) {
  const s = copilotStats();
  s[k] = (s[k] || 0) + 1;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(STATS_KEY, JSON.stringify(s)); } catch (e) { /* tiho */ }
}

// ---- pretvorba števil v mm (slovenski decimalni zarezi, enote) ----
function toMm(raw, { bareLikelyMeters = true } = {}) {
  const s = String(raw).trim().replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m)?$/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  const u = (m[2] || '').toLowerCase();
  if (u) return parseLen(s);
  if (bareLikelyMeters && v <= 30) return Math.round(v * 1000); // »ograjo 8« → 8.000 mm
  return Math.round(v);
}
function extractNumbers(text) {
  const out = [];
  const re = /(\d+(?:[.,]\d+)?)\s*(mm|cm|m|°|%)?/gi;
  let m;
  while ((m = re.exec(text))) {
    out.push({ raw: m[1] + (m[2] || ''), unit: (m[2] || '').toLowerCase(), value: toMm(m[1] + (m[2] || '')) });
  }
  return out;
}

// ---- Kado oblak (izbirno): razumevanje jezika prek posrednika /api/kado ----
// Ključ je izključno na strežniški strani (server.py); odjemalec pošilja le
// ne-PII oznako namestitve. Ob vsaki napaki se uporabi lokalni razlagalnik.
const CLOUD_KEY = 'roksal-copilot-cloud';
const INSTALL_KEY = 'roksal-install-id';

export function sanitizeKado(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(/<kado_ad_context[^>]*>[\s\S]*?<\/kado_ad_context>/gi, '')
    // odstrani vse oznake razen osnovne oblike (b/i/br) – tudi DSMS in HTML iz modela
    .replace(/<[^<>]*>/g, (t) => (/^<\/?\s*(b|i|br|strong|em)\s*\/?>$/i.test(t) ? t : ''))
    .trim();
}
export function cloudEnabled() {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(CLOUD_KEY) === 'on'; } catch (e) { return false; }
}
function setCloudEnabled(on) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(CLOUD_KEY, on ? 'on' : 'off'); } catch (e) { /* tiho */ }
}
function installId() {
  try {
    if (typeof localStorage === 'undefined') return 'sess-' + Math.random().toString(36).slice(2, 12);
    let id = localStorage.getItem(INSTALL_KEY);
    if (!id) {
      id = Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
      localStorage.setItem(INSTALL_KEY, id);
    }
    return id;
  } catch (e) { return 'sess-' + Math.random().toString(36).slice(2, 12); }
}

const LABELS = {
  height: 'Višina', length: 'Dolžina', width: 'Širina', gap: 'Razmik med deskami',
  postSpacingMax: 'Razmik stebrov', joistSpacing: 'Razmik letev', battenSpacing: 'Razmik letev',
  boardDir: 'Smer desk', handrailHeight: 'Višina ročaja', totalHeight: 'Skupna višina',
  overhang: 'Previs pohoda', vent: 'Prezračevanje', anchorSpacing: 'Razmik sidranja',
  wallGap: 'Dilatacija ob steni', slopePct: 'Nagib', segments: 'Odseki', gates: 'Vrata',
  postProfile: 'Profil stebra', boardProfile: 'Profil deske', mount: 'Pritrditev', substrate: 'Podlaga',
};

// izlušči prvi veljaven JSON objekt iz besedila (model včasih razmišlja v content)
export function extractJSON(text) {
  if (typeof text !== 'string' || !text) return null;
  const cleaned = sanitizeKado(text).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(cleaned); } catch (e) { /* iščemo naprej */ }
  const start = cleaned.indexOf('{');
  while (start >= 0) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = !inStr;
      if (inStr) continue;
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(cleaned.slice(start, i + 1)); } catch (e) { break; }
        }
      }
    }
    return null;
  }
  return null;
}

// normalizacija imen parametrov (modeli včasih uporabijo length_mm, visina ipd.)
const PARAM_ALIASES = {
  visina: 'height', visina_ograje: 'height', height_mm: 'height', height_cm: 'height',
  dolzina: 'length', dolzina_mm: 'length', sirina: 'width', sirina_mm: 'width', width_mm: 'width',
  reza: 'gap', razmik: 'gap', razmik_med_deskami: 'gap', gap_mm: 'gap', odmik: 'gap',
  razmik_stebrov: 'postSpacingMax', razmik_letev: 'joistSpacing', razmik_letvev: 'battenSpacing',
  visina_rocaja: 'handrailHeight', skupna_visina: 'totalHeight', previs: 'overhang',
  prezracevanje: 'vent', prezracevalni_prostor: 'vent', sidranje: 'anchorSpacing',
  dolzina_terase: 'length', sirina_terase: 'width', dolzina_fasade: 'length', visina_fasade: 'height',
  nagib: 'slopePct', smer_desk: 'boardDir', odseki: 'segments', vrata: 'gates',
};
const SCHEMA_KEYS = ['height', 'length', 'width', 'gap', 'postSpacingMax', 'joistSpacing',
  'battenSpacing', 'handrailHeight', 'totalHeight', 'overhang', 'vent', 'anchorSpacing',
  'wallGap', 'slopePct', 'boardDir', 'segments', 'gates', 'postProfile', 'boardProfile',
  'mount', 'substrate', 'joistProfile', 'battenProfile', 'counterSpacing', 'handrailPos',
  'handrailProfile', 'carrierCount', 'handrail', 'carriers', 'fascia', 'landing', 'turn',
  'treadMode', 'openingL', 'floorThickness', 'wallOffset', 'startX', 'startY', 'handrailSides',
  'availableLength', 'zoneWidth', 'counter', 'counterProfile', 'corner', 'cornerReturn',
  'starter', 'finish', 'mesh', 'stock', 'heightMax', 'slopeDir', 'slope', 'mode', 'poly',
  'obstacles', 'openings', 'name'];
export function normalizeParamKey(k) {
  const key = String(k).trim();
  if (!key) return key;
  const lower = key.toLowerCase().replace(/[\s-]+/g, '_');
  if (PARAM_ALIASES[lower]) return PARAM_ALIASES[lower];
  const stripped = lower.replace(/_(mm|cm|m)$/, '');
  if (PARAM_ALIASES[stripped]) return PARAM_ALIASES[stripped];
  // če po odstranitvi sufiksa dobimo znan shemski ključ (length_mm -> length)
  const hit = SCHEMA_KEYS.find(s => s.toLowerCase() === stripped);
  if (hit) return hit;
  // camelCase neposredno iz sheme pustimo pri miru
  return key;
}

// preverjanje in prevod modelnega izhoda v naš predlog (isti tok potrditve)
// normalizacija imen modulov: modeli vračajo različne oznake (ograja/fence/wpc ograja …)
const MODULE_ALIASES = {
  ograja: 'wpcfence', 'wpc ograja': 'wpcfence', 'wpc-ograja': 'wpcfence', wpc_ograja: 'wpcfence',
  fence: 'wpcfence', 'wpc fence': 'wpcfence', wpc_fence: 'wpcfence', ograda: 'wpcfence',
  terasa: 'deck', terrase: 'deck', balkon: 'deck', deck: 'deck',
  stopnice: 'stairs', stopnisce: 'stairs', 'stopnišče': 'stairs', stairs: 'stairs',
  fasada: 'facade', facade: 'facade', obloga: 'facade',
};
function normModule(m) {
  const k = String(m || '').trim().toLowerCase();
  if (GEN_FORMS[k]) return k;
  return MODULE_ALIASES[k] || null;
}
// ---- deterministični suhi tek (dry-run delta: €, kg, kosi, opozorila) ----
const PURE_GEN = {
  wpcfence: wpcFenceGeometry,
  fence: wpcFenceGeometry,
  deck: deckGeometry,
  stairs: stairsGeometry,
  facade: facadeGeometry,
};

function summarizePureGen(res) {
  if (!res) return null;
  let price = 0;
  try { price = estimateGenPrice(res)?.total || 0; } catch (e) { price = 0; }
  const modelEls = res.model || [];
  let massKg = 0, pieces = 0;
  for (const c of (res.components || [])) {
    const prof = profileById(c.profileId || c.profile) || {};
    if (c.mode === 'fixed') {
      const qty = +(c.qty || 0);
      pieces += qty;
      const meters = (c.pieceLen || 0) > 50 ? qty * c.pieceLen / 1000 : 0;
      massKg += meters ? meters * (prof.kgPerM ?? prof.mass ?? 0) : qty * (prof.kgPerPc ?? prof.mass ?? 0);
    } else {
      const els = modelEls.filter(e => e.compId === c.id);
      pieces += els.length || +(c.qty || 0);
      const meters = els.reduce((s, e) => s + (e.pieceLen ?? Math.max(e.L || 0, e.W || 0, e.H || 0)), 0) / 1000;
      massKg += meters * (prof.kgPerM ?? prof.mass ?? 0);
    }
  }
  return {
    price: Math.round(price * 100) / 100,
    massKg: Math.round(massKg * 10) / 10,
    pieces: Math.round(pieces),
    warnings: (res.warnings || []).length,
    summary: res.summary || {},
  };
}

export function computeDryRunDelta(kind, nextParams) {
  const fn = PURE_GEN[kind];
  if (!fn || !nextParams) return null;
  try {
    const baseParams = lastParams(kind) || {};
    const mergedNext = { ...baseParams, ...nextParams };
    const hasPrev = !!(state.generators?.[kind]?.summary || state.generators?.[kind === 'wpcfence' ? 'fence' : kind]?.summary);
    const before = hasPrev ? summarizePureGen(fn(baseParams)) : null;
    const after = summarizePureGen(fn(mergedNext));
    if (!after) return null;
    return {
      before,
      after,
      deltaPrice: before ? Math.round((after.price - before.price) * 100) / 100 : after.price,
      deltaMassKg: before ? Math.round((after.massKg - before.massKg) * 10) / 10 : after.massKg,
      deltaPieces: before ? (after.pieces - before.pieces) : after.pieces,
    };
  } catch (e) {
    return null;
  }
}

export function executeProposal(res) {
  if (!res) return false;
  pushUndo();
  try {
    if (res.module && res.params) {
      applyParamsToForm(res.module, { ...(lastParams(res.module) || {}), ...res.params });
      openModule(res.module);
      generateFromForm(res.module);
    } else if (typeof res.apply === 'function') {
      res.apply();
    }
    if (res.actions && res.actions.length) {
      res.opsLog = runOperations(res.actions);
    }
    commit();
    bumpStat('applied');
    playSound('ok');
    if (typeof document !== 'undefined') document.getElementById('soma-drawer')?.classList.remove('open');
    toast(`Predlog uveljavljen: ${res.title || 'Agentni ukaz izveden'}`, { label: 'Razveljavi', fn: () => { undo(); commit(); } });
    return true;
  } catch (e) {
    toast('Ukrep ni uspel: ' + e.message);
    return false;
  }
}

export function cloudToProposal(out, text) {
  if (!out || typeof out !== 'object') return null;
  const moduleKey = out.module ? normModule(out.module) : null;
  const diff = [];
  const params = {};
  if (moduleKey) {
    const fields = GEN_FORMS[moduleKey].fields;
    const current = lastParams(moduleKey) || {};
    for (const [rawK, v] of Object.entries(out.params || {})) {
      const k = normalizeParamKey(rawK);
      const f = fields[k];
      if (!f) continue; // neznana polja zavržemo – model ne sme iti izven sheme
      let val = v;
      if (f.type === 'check') val = !!v;
      else if (f.type === 'segments' && Array.isArray(v)) val = v.filter(s => isFinite(s?.length)).map(s => ({ length: +s.length, angle: +(s.angle || 0), slope: +(s.slope || 0) }));
      else if (f.type === 'gates' && Array.isArray(v)) val = v.filter(g => isFinite(g?.width)).map(g => ({ segment: +(g.segment || 0), pos: +(g.pos || 500), width: +g.width }));
      else if (Array.isArray(v)) val = v;
      else if (typeof v === 'number') val = v;
      else if (typeof v === 'string' && isFinite(parseFloat(v.replace(',', '.')))) val = parseFloat(v.replace(',', '.'));
      else val = v;
      params[k] = val;
      // ne predlagaj praznih sprememb – „1800 →“ brez nove vrednosti je zavajajoče
      if (val === undefined || val === null || val === '') continue;
      diff.push({ label: LABELS[k] || k, from: current[k], to: val, same: JSON.stringify(current[k]) === JSON.stringify(val),
                  key: k, editable: typeof val === 'number' });
    }
  }
  // strukturirana vprašanja z klikljivimi možnostmi (kadar manjkajo ključni podatki)
  const questions = (Array.isArray(out.questions) ? out.questions : []).slice(0, 3).map(q => ({
    question: sanitizeKado(String(q?.question || '')),
    options: (Array.isArray(q?.options) ? q.options : []).slice(0, 4).map(o => ({
      label: sanitizeKado(String(typeof o === 'string' ? o : o?.label || '')),
      description: sanitizeKado(String(o?.description || '')),
    })),
  })).filter(q => q.question && q.options.length);
  // operacije vmesnika (AI deluje, ne le svetuje) – le dovoljene iz registra
  const actions = (Array.isArray(out.actions) ? out.actions : [])
    .filter(a => a && typeof a === 'object')
    .map(a => ({ op: String(a.op || ''), args: { ...((a.args && typeof a.args === 'object') ? a.args : a), ...(a.tab ? { tab: a.tab } : {}), ...(a.sub ? { sub: a.sub } : {}), ...(a.module ? { module: a.module } : {}) } }))
    .filter(a => OPERATIONS[a.op])
    .slice(0, 6);
  const answer = out.explain || out.answer || out.error || '';
  if (!moduleKey && !diff.length && !answer && !questions.length && !actions.length) return null; // neuporaben odgovor → lokalni razlagalnik
  if (actions.length && !diff.length) {
    return {
      title: sanitizeKado(String(out.title || 'Operacije v vmesniku')),
      answer: answer ? sanitizeKado(String(answer)) : '',
      actions,
      evidence: ['Vir: AI (operacije izvedem po vaši potrditvi)', 'Vsaka operacija je zabeležena; razveljavitev je na voljo'],
    };
  }
  if (questions.length && !diff.length) {
    return {
      title: sanitizeKado(String(out.title || 'Potrebujem še nekaj podatkov')),
      answer: answer ? sanitizeKado(String(answer)) : '',
      questions,
      evidence: ['Vir: AI (preverite pred uporabo)', 'Odgovorite s klikom ali vpišite svojo vrednost'],
    };
  }
  const dryRun = moduleKey && diff.length ? computeDryRunDelta(moduleKey, params) : null;
  return {
    title: sanitizeKado(String(out.title || 'Predlog (Kado)')),
    answer: answer ? sanitizeKado(String(answer)) : '',
    module: moduleKey,
    params,
    diff: diff.length ? diff : undefined,
    dryRun,
    actions: actions.length ? actions : undefined,
    evidence: ['Vir: Kado oblak (AI predlog – preverite pred uporabo)', 'Omejitev: geometrijsko pravilnost preverja program; nosilnost potrdi pooblaščeni statik'],
    apply: moduleKey && diff.length ? () => {
      applyParamsToForm(moduleKey, { ...(lastParams(moduleKey) || {}), ...params });
      setTimeout(() => generateFromForm(moduleKey), 80);
    } : undefined,
  };
}

const AI_PROVIDER_KEY = 'roksal-copilot-provider';
const PROVIDER_LABELS = { munito: 'Munito AI (EU)', bytez: 'Bytez', kado: 'Kado oblak', crow: 'CrowLLM' };
const PROVIDERS_DEFAULT = { munito: 'deepseek-ai/deepseek-v4.1-flash-1214', bytez: 'Qwen/Qwen3-4B', kado: 'kado', crow: 'nemotron-3.5-bolt-e4b:free' };
// Modele izbiramo po KRATKI, potrjeni oznaki (benchmark) – za uporabnika berljivo ime za prikaz pa drži mapa.
const MODEL_LABELS = {
  'deepseek-ai/deepseek-v4.1-flash-1214': 'DeepSeek-V4.1-Flash-1214 (EU)',
  'deepseek-ai/deepseek-v4.1-flash-1017': 'DeepSeek-V4.1-Flash-1017 (zastarel)',
  'Qwen/Qwen3-4B': 'Qwen3-4B',
  'Qwen/Qwen2.5-VL-7B': 'Qwen2.5-VL-7B',
  'nemotron-3.5-super-vl': 'nemotron-3.5-super-vl:free',
  'nemotron-3.5-bolt-e4b:free': 'nemotron-3.5-bolt-e4b:free',
};
const modelLabel = (id) => MODEL_LABELS[id] || id;
// Usmerjanje nalog: najprej hitri delujoči brezplačni vira (Kado, CrowLLM), nato EU zaledje Munito (če je ključ).
// Bytez je zaradi izpada kataloga (404 za vse modele) izključen iz samodejne verige; ostaja le kot ročna izbira.
// Vizualni model se NIKOLI ne uporablja za besedilne naloge!
export const TASK_ROUTES = {
  intent: ['kado:kado', 'crow:nemotron-3.5-bolt-e4b:free', 'munito:deepseek-ai/deepseek-v4.1-flash-1214'],
  explain: ['kado:kado', 'crow:nemotron-3.5-bolt-e4b:free', 'munito:deepseek-ai/deepseek-v4.1-flash-1214'],
  customer: ['kado:kado', 'crow:nemotron-3.5-bolt-e4b:free', 'munito:deepseek-ai/deepseek-v4.1-flash-1214'],
  review: ['kado:kado', 'crow:nemotron-3.5-bolt-e4b:free', 'munito:deepseek-ai/deepseek-v4.1-flash-1214'],
  vision: ['crow:nemotron-3.5-super-vl', 'kado:kado', 'munito:deepseek-ai/deepseek-v4.1-flash-1214'],
};
const CHAIN_AUTO = [
  { provider: 'kado', model: 'kado' },
  { provider: 'crow', model: 'nemotron-3.5-bolt-e4b:free' },
  { provider: 'munito', model: 'deepseek-ai/deepseek-v4.1-flash-1214' },
];

function selectedProvider() {
  try { return localStorage.getItem(AI_PROVIDER_KEY) || 'auto'; } catch (e) { return 'auto'; }
}
function setSelectedProvider(v) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(AI_PROVIDER_KEY, v); } catch (e) { /* tiho */ }
}

function inferProviderFromModel(prov, model) {
  if (prov && prov !== 'auto') return prov;
  const m = String(model || '');
  if (/nemotron/i.test(m)) return 'crow';
  if (/^kado/i.test(m)) return 'kado';
  if (/deepseek|munito/i.test(m)) return 'munito';
  if (/qwen|bytez/i.test(m)) return 'bytez';
  return 'auto';
}

function formatAiSource(prov, model) {
  const realProv = inferProviderFromModel(prov, model);
  if (realProv === 'auto' && (!model || model === 'auto')) return 'AI';
  const pLabel = PROVIDER_LABELS[realProv] || realProv;
  const mLabel = model && model !== 'auto' ? ` · ${modelLabel(model)}` : '';
  return `AI · ${pLabel}${mLabel}`;
}

function formatAiError(status, data, fallbackProvider) {
  const errObj = data && data.error;
  const prov = (errObj && errObj.provider) || fallbackProvider || '';
  const code = (errObj && errObj.upstream) || status || '';
  const msg = (typeof errObj === 'string' ? errObj : (errObj && errObj.message)) || '';
  const head = [prov, code].filter(Boolean).join(': ');
  if (head && msg) return msg.includes(prov) && msg.includes(String(code)) ? msg : `${head} – ${msg}`;
  if (msg) return msg;
  return head ? `${head} – AI ni dosegljiv` : 'AI ni dosegljiv';
}

async function fetchAi(provider, model, text, promptId = 'intent', wantJson = true, maxTokens = 1200, contentArg = null, budgetMs = null) {
  // Kratka oznaka iz benchmarka → polno ime modela, ki ga zahteva strežnik (vizualni modeli).
  const requestModel = MODEL_LABELS[model] && model === 'Qwen/Qwen2.5-VL-7B' ? 'Qwen/Qwen2.5-VL-7B-Instruct' : model;
  if (!canUseAiCall()) {
    const u = getAiUsage();
    throw new Error(`Dosežen dnevni proračun AI (${u.calls}/${u.limit} klicev)`);
  }
  const timeoutMs = budgetMs || (promptId === 'review' || promptId === 'vision' || promptId === 'blueprint_roi' ? 14000 : 4900);
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const resp = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider, model: requestModel, safety_id: installId(), max_tokens: maxTokens, prompt_id: promptId,
        budget_ms: Math.max(1500, timeoutMs - 300),
        ...(wantJson ? { response_format: { type: 'json_object' } } : {}),
        messages: [{ role: 'user', content: contentArg || text }],
      }),
      signal: ctrl ? ctrl.signal : undefined,
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || data?.error) {
      const err = new Error(formatAiError(resp.status, data, provider));
      if (provider === 'auto' && data && data.error && Array.isArray(data.error.tried) && data.error.tried.length >= 1) {
        err.exhausted = true;
      }
      throw err;
    }
    recordAiCall(promptId);
    const content = data?.choices?.[0]?.message?.content || '';
    const usedProv = data?._provider || provider;
    return { text: content, out: wantJson ? extractJSON(content) : null,
             provider: usedProv, model: data?._model || data?.model || model };
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
      throw new Error(`${provider}: timeout (>${Math.round(timeoutMs / 1000 * 10) / 10} s)`);
    }
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 'provider:model' → { provider, model }; model lahko vsebuje dvopičje (npr. 'nemotron-3.5-bolt-e4b:free'),
// zato razdelimo samo na prvem dvopičju.
function parseModelRef(ref) {
  const s = String(ref || '');
  const i = s.indexOf(':');
  if (i < 0) return { provider: 'bytez', model: s };
  return { provider: s.slice(0, i), model: s.slice(i + 1) };
}

// splošni AI klic prek verige ponudnikov (za pregled, pojasnila, besedila)
function buildChain(promptId) {
  if (promptId === 'vision') return [...TASK_ROUTES.vision].map(parseModelRef);
  const sel = selectedProvider();
  const parse = parseModelRef;
  const dedupe = (list) => {
    const seen = new Set();
    return list.filter(c => {
      if (/super-vl|Qwen2\.5-VL/i.test(c.model)) return false; // vizualni modeli nikoli za besedilo
      const k = c.provider + ':' + c.model;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const route = (TASK_ROUTES[promptId] || TASK_ROUTES.intent).map(parse);
  if (sel === 'auto') return dedupe([...route, ...CHAIN_AUTO]);
  const chosen = parse(sel);
  if (!chosen.model || /super-vl|Qwen2\.5-VL/i.test(chosen.model)) {
    chosen.model = PROVIDERS_DEFAULT[chosen.provider] || 'kado';
  }
  return dedupe([chosen, ...route, ...CHAIN_AUTO]);
}

// pretakanje odgovora po delih (SSE) – strogo omejeno na skupni časovni rok (privzeto 4,5 s)
export async function aiStream(promptId, userText, onDelta, opts = {}) {
  if (!canUseAiCall()) {
    const u = getAiUsage();
    throw new Error(`Dosežen dnevni proračun AI (${u.calls}/${u.limit} klicev)`);
  }
  const budgetMs = opts.budgetMs || (promptId === 'review' ? 14000 : 4500);
  const deadline = Date.now() + budgetMs;
  const sel = selectedProvider();
  // V načinu 'auto' pošljemo EN klic s provider:'auto' – strežnik opravi preklop med ponudniki znotraj roka in s cooldownom nedelujočih ključev.
  const chain = sel === 'auto' && promptId !== 'vision'
    ? [{ provider: 'auto', model: 'auto' }, ...buildChain(promptId)]
    : buildChain(promptId).slice(0, 2);
  let lastErr = null;
  for (const step of chain) {
    const remaining = deadline - Date.now();
    if (remaining < 400) {
      lastErr = lastErr || new Error(`timeout (>${Math.round(budgetMs / 1000 * 10) / 10} s)`);
      break;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), remaining) : null;
    let usedProvider = step.provider;
    let usedModel = step.model;
    try {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: step.provider,
          model: step.model === 'Qwen/Qwen2.5-VL-7B' ? 'Qwen/Qwen2.5-VL-7B-Instruct' : step.model,
          safety_id: installId(),
          max_tokens: promptId === 'review' ? 1600 : 1200,
          prompt_id: promptId,
          stream: true,
          budget_ms: Math.max(1500, remaining - 250),
          ...(promptId === 'intent' || promptId === 'review' ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'user', content: userText }],
        }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => null);
        // Če strežnik v načinu 'auto' že izčrpa vse konfigurirane ponudnike (tried.length >= 2), ne ponavljaj znova.
        const exhausted = step.provider === 'auto' && errData && errData.error && Array.isArray(errData.error.tried) && errData.error.tried.length >= 1;
        lastErr = new Error(formatAiError(resp.status, errData, step.provider));
        if (exhausted) break;
        continue;
      }
      const ctype = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || '';
      if (!resp.body || !resp.body.getReader || ctype.includes('application/json')) {
        const data = await resp.json().catch(() => null);
        if (!data || data.error) throw new Error(formatAiError(resp.status, data, step.provider));
        const content = data?.choices?.[0]?.message?.content || '';
        if (!content) throw new Error(`${step.provider}: prazen odgovor`);
        usedProvider = data._provider || step.provider;
        usedModel = data._model || data.model || step.model;
        recordAiCall(promptId);
        const source = formatAiSource(usedProvider, usedModel);
        onDelta && onDelta(sanitizeKado(content), true, source);
        return { text: sanitizeKado(content), json: extractJSON(content), source };
      }
      const reader = resp.body.getReader();
      const dec = new TextDecoder();
      let buf = '', full = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          const t = line.trim();
          if (!t.startsWith('data:')) continue;
          const data = t.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const j = JSON.parse(data);
            if (j && j.meta) {
              if (j.meta.provider) usedProvider = j.meta.provider;
              if (j.meta.model) usedModel = j.meta.model;
              continue;
            }
            const d = j?.delta?.content || '';
            if (d) {
              full += d;
              onDelta && onDelta(sanitizeKado(full), false);
            }
          } catch (e) { /* delni okvir */ }
        }
      }
      if (!full) throw new Error(`${usedProvider}: prazen tok`);
      recordAiCall(promptId);
      const source = formatAiSource(usedProvider, usedModel);
      onDelta && onDelta(sanitizeKado(full), true, source);
      return { text: sanitizeKado(full), json: extractJSON(full), source };
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
        lastErr = new Error(`${usedProvider}: timeout (>${Math.round(budgetMs / 1000 * 10) / 10} s)`);
      } else {
        lastErr = e;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr || new Error('AI ni na voljo');
}

export async function aiComplete(promptId, userText, opts = {}) {
  const wantJson = opts.json !== false && (promptId === 'intent' || promptId === 'review' ? true : !!opts.json);
  const budgetMs = opts.budgetMs || (promptId === 'review' || promptId === 'vision' || promptId === 'blueprint_roi' ? 14000 : 4900);
  const deadline = Date.now() + budgetMs;
  const sel = selectedProvider();
  const chain = sel === 'auto' && promptId !== 'vision'
    ? [{ provider: 'auto', model: 'auto' }, ...buildChain(promptId)]
    : buildChain(promptId).slice(0, 2);
  let lastErr = null;
  for (const step of chain) {
    const remaining = deadline - Date.now();
    if (remaining < 400) {
      lastErr = lastErr || new Error(`timeout (>${Math.round(budgetMs / 1000 * 10) / 10} s)`);
      break;
    }
    try {
      const r = await fetchAi(step.provider, step.model, userText, promptId, wantJson, opts.maxTokens || 1200, null, remaining);
      if (wantJson && !r.out) throw new Error(`${r.provider}: neveljaven JSON`);
      return { text: sanitizeKado(r.text), json: r.out, source: formatAiSource(r.provider, r.model) };
    } catch (e) {
      lastErr = e;
      if (e && e.exhausted) break;
    }
  }
  throw lastErr || new Error('AI ni na voljo');
}

// veriga: izbrani vir → nadomestni → null (takrat uporabimo lokalni razlagalnik)
export async function cloudInterpret(text) {
  try {
    const r = await aiComplete('intent', text, { json: true });
    const proposal = r.json ? cloudToProposal(r.json, text) : null;
    if (proposal) proposal.source = r.source;
    return proposal;
  } catch (e) {
    throw e;
  }
}

// ---- razlagalnik namenov ----
const KIND_WORDS = [
  [/ogra(j|j[ae]|ja)/i, 'wpcfence'], [/ograj/i, 'wpcfence'],
  [/teras/i, 'deck'], [/stopnic/i, 'stairs'], [/fasad/i, 'facade'],
];

export function interpret(text) {
  const t = (text || '').trim();
  if (!t) return { title: 'Vnesite ukaz', help: true };
  const lower = t.toLowerCase();
  const nums = extractNumbers(t);
  const evidence = [];
  const kindHit = KIND_WORDS.find(([re]) => re.test(lower));
  const activeKind = currentKind();

  // 1) ustvarjanje / regeneracija konstrukcije
  if (kindHit && (/(naredi|ustvari|generiraj|zgrad|postavi|prenovi|spremeni|prilagodi|dodaj)/i.test(lower) || nums.length > 0)) {
    const kind = kindHit[1];
    const params = { ...(lastParams(kind) || {}) };
    const diff = [];
    const set = (key, value, label, shown = null) => {
      if (value == null) return;
      const disp = shown != null ? shown : value;
      const same = JSON.stringify(params[key]) === JSON.stringify(value);
      diff.push({ label, from: params[key], to: disp, same, key, editable: typeof value === 'number' });
      params[key] = value;
      evidence.push(`${label}: ${fmtVal(disp)}${same ? ' (že nastavljeno)' : ''}`);
    };
    if (kind === 'wpcfence') {
      const len = firstWithUnit(nums, ['m', '']);
      const h = matchAfter(lower, nums, t, /(visok\w*|višin\w*)/i);
      const hasGateWord = /(vrat\w*|prehod\w*)/i.test(lower);
      const gateExplicit = matchAfter(lower, nums, t, /(vrat\w*|prehod\w*)/i);
      const gate = gateExplicit ?? (hasGateWord ? 1000 : null);
      if (len != null) {
        set('segments', [{ length: len, angle: 0, slope: 0 }], 'Dolžina ograje', len);
        evidence.push(`Razlaga: en odsek dolžine ${len} mm`);
      }
      set('height', h, 'Višina ograje');
      if (gate != null) {
        const segLen = params.segments?.[0]?.length || 6000;
        const centered = /(sredin|centr)/i.test(lower);
        const pos = centered
          ? Math.max(100, Math.round((segLen - gate) / 2))
          : Math.max(500, Math.round(segLen / 2) - Math.round(gate / 2));
        set('gates', [{ segment: 0, pos, width: gate }], 'Vrata', gate);
        evidence.push(`Odmik vrat od začetka odseka: ${pos} mm`);
      }
    } else if (kind === 'deck') {
      const pair = matchPair(t);
      if (pair) {
        set('length', pair[0], 'Dolžina terase');
        set('width', pair[1], 'Širina terase');
      } else {
        set('length', firstWithUnit(nums, ['m', '']), 'Dolžina terase');
        set('width', matchAfter(lower, nums, t, /(širina|širok)/i), 'Širina terase');
      }
      set('height', matchAfter(lower, nums, t, /(višina|visoko|visok)/i), 'Višina terase');
    } else if (kind === 'stairs') {
      set('totalHeight', matchAfter(lower, nums, t, /(višina|visoko|skupna)/i), 'Skupna višina');
      set('width', matchAfter(lower, nums, t, /(širina|širok)/i), 'Širina stopnic');
    } else if (kind === 'facade') {
      const pair = matchPair(t);
      if (pair) {
        set('length', pair[0], 'Dolžina fasade');
        set('height', pair[1], 'Višina fasade');
      } else {
        set('length', firstWithUnit(nums, ['m', '']), 'Dolžina fasade');
        set('height', matchAfter(lower, nums, t, /(višina|visoko)/i), 'Višina fasade');
      }
    }
    if (!diff.length) {
      // vprašanja z klikljivimi možnostmi (namesto ugibanja mer)
      const Q = {
        wpcfence: [{ question: 'Kakšna naj bo dolžina ograje?', options: ['4 m', '6 m', '8 m', '12 m'] },
                   { question: 'Kakšna naj bo višina?', options: ['1500 mm', '1800 mm', '2000 mm', '2100 mm'] }],
        deck: [{ question: 'Kakšne naj bodo mere terase?', options: ['4 × 3 m', '6 × 4 m', '8 × 5 m'] },
               { question: 'Kakšna naj bo višina konstrukcije?', options: ['150 mm', '200 mm', '300 mm'] }],
        stairs: [{ question: 'Kakšna je skupna višina?', options: ['2500 mm', '2800 mm', '3000 mm'] },
                 { question: 'Kakšna naj bo širina stopnic?', options: ['900 mm', '1000 mm', '1200 mm'] }],
        facade: [{ question: 'Kakšne so mere fasade?', options: ['8 × 6 m', '10 × 6 m', '12 × 6 m'] }],
      }[kind] || [];
      return {
        title: `${GEN_FORMS[kind].title}: potrebujem še mere`,
        answer: 'Prepoznal sem vrsto konstrukcije, a manjkajo mere. Odgovorite s klikom ali vpišite svoje vrednosti.',
        questions: Q.map(q => ({ question: q.question, options: q.options.map(o => ({ label: o, description: '' })) })),
        evidence: ['Prisotne mere v besedilu: ' + (nums.length ? nums.map(n => n.raw).join(', ') : 'nič')],
      };
    }
    lastContext.kind = kind;
    const chained = [];
    if (/(zaženi|preveri).*kontrol/i.test(lower)) chained.push({ op: 'run_check' });
    if (/shrani.*revizij/i.test(lower)) chained.push({ op: 'create_revision', args: { note: 'Agentni ukaz' } });
    const dryRun = computeDryRunDelta(kind, params);
    return {
      title: `${GEN_FORMS[kind].title}: predlagane spremembe`,
      module: kind,
      params,
      diff,
      dryRun,
      actions: chained.length ? chained : undefined,
      evidence: ['Vir: ukaz v naravnem jeziku', ...evidence, 'Omejitev: geometrija se preračuna samodejno; nosilnost potrdi statik'],
      apply: () => {
        applyParamsToForm(kind, params);
        openModule(kind);
        setTimeout(() => generateFromForm(kind), 80);
      },
    };
  }

  // 2) sprememba parametra (npr. »višina 2100«, »reža 5«, »in vrata 1200«)
  const paramIntent = matchParamIntent(lower);
  if (paramIntent && nums.length && activeKind) {
    const params = { ...(lastParams(activeKind) || {}) };
    const value = matchAfter(lower, nums, t, paramIntent.re) ?? firstWithUnit(nums, []);
    if (value != null) {
      lastContext.kind = activeKind;
      // vrata se zapisujejo kot niz zapisov (odsek, pozicija, širina)
      const finalVal = paramIntent.key === 'gates'
        ? [{ segment: 0, pos: Math.max(500, Math.round((params.segments?.[0]?.length || 6000) / 2) - Math.round(value / 2)), width: value }]
        : value;
      return {
        title: `${GEN_FORMS[activeKind].title}: ${paramIntent.label} → ${fmtVal(value)}`,
        module: activeKind,
        params,
        diff: [{ label: paramIntent.label, from: params[paramIntent.key], to: value, key: paramIntent.key, editable: paramIntent.key !== 'gates' }],
        evidence: ['Vir: ukaz v naravnem jeziku', `Modul: ${GEN_FORMS[activeKind].title}`, 'Omejitev: nosilnost potrdi statik'],
        apply: () => {
          params[paramIntent.key] = finalVal;
          applyParamsToForm(activeKind, params);
          setTimeout(() => generateFromForm(activeKind), 80);
        },
      };
    }
  }

  // 2b) smer desk (»vertikalne deske«)
  const dirMatch = lower.match(/(vertikal|navpič)/i) ? 'vertical' : lower.match(/(vodoravn|horizontal)/i) ? 'horizontal' : null;
  if (dirMatch && kindHit && /(desk|oblog|polag)/i.test(lower)) {
    const kind = kindHit[1];
    const params = { ...(lastParams(kind) || {}) };
    const from = params.boardDir === 'vertical' ? 'navpične' : 'vodoravne';
    const to = dirMatch === 'vertical' ? 'navpične' : 'vodoravne';
    lastContext.kind = kind;
    return {
      title: `${GEN_FORMS[kind].title}: smer desk → ${to}`,
      diff: [{ label: 'Smer desk', from, to }],
      evidence: ['Vir: ukaz v naravnem jeziku', 'Vpliv: spremeni se postavitev desk, letev in razrez', 'Omejitev: nosilnost potrdi statik'],
      apply: () => {
        params.boardDir = dirMatch;
        applyParamsToForm(kind, params);
        setTimeout(() => generateFromForm(kind), 80);
      },
    };
  }

  // 2c) variante: shranjevanje in primerjava
  if (/(shrani|shranite|zabeleži)\s+variant/i.test(lower)) {
    const nameM = t.match(/variant\w*\s+(.+)$/i);
    return {
      title: 'Shranjevanje trenutne zasnove kot variante',
      evidence: ['Vir: ukaz v naravnem jeziku', 'Varianta zajame parametre, povzetek in vrednost'],
      apply: () => {
        const v = snapshotVariant(nameM ? nameM[1].trim() : undefined);
        toast(v ? 'Varianta shranjena: ' + v.name : 'Za shranjevanje odprite generator konstrukcije');
      },
    };
  }
  if (/primerja/i.test(lower) && /variant/i.test(lower)) {
    return {
      title: 'Primerjava variant A/B',
      answer: 'Odpiram primerjavo variant. Če ju še nimate, najprej shranite dve varianti (»shrani varianto A«, spremenite parametre, »shrani varianto B«).',
      evidence: ['Vir: ukaz v naravnem jeziku'],
      nav: () => { document.querySelector('.tab-btn[data-tab="out"]')?.click(); setTimeout(() => document.querySelector('.osub[data-o="variants"]')?.click(), 30); },
      navLabel: 'Odpri primerjavo',
    };
  }

  // 2d) predloge (»uporabi predlogo ograja standard«)
  if (/(predlog|šablon|template)/i.test(lower) && /(uporabi|naloži|vzemi|odpre)/i.test(lower)) {
    const q = lower.replace(/.*predlog\w*\s*/i, '').trim();
    const tpls = listTemplates();
    const tpl = tpls.find(x => x.name.toLowerCase().includes(q)) || tpls.find(x => x.name.toLowerCase().includes(q.split(' ')[0] || q));
    if (tpl) {
      return {
        title: 'Uporaba predloge: ' + tpl.name,
        answer: esc(tpl.desc || ''),
        evidence: ['Vir: galerija predlog', 'Učinek: parametri se napolnijo in model se regenerira'],
        apply: () => applyTemplate(tpl),
      };
    }
    return {
      title: 'Predloga ni najdena',
      answer: 'Na voljo so: ' + tpls.map(x => esc(x.name)).join(' · '),
      evidence: ['Vir: galerija predlog'],
    };
  }

  // 2d) pametni tokovi: en ukaz izvede celoten delovni tok (več operacij)
  if (/(pripravi|pripravite).*(izdaj)|za izdajo|izdaj projekt/.test(lower)) {
    return {
      title: 'Priprava projekta za izdajo',
      answer: 'Izvedel bom celoten tok: kontrola kakovosti → revizija risb → tehnične risbe v PDF.',
      actions: [
        { op: 'run_check' },
        { op: 'create_revision', args: { note: 'Priprava za izdajo' } },
        { op: 'export_pdf' },
      ],
      evidence: ['Tok izvedem po vrsti po vaši potrditvi', 'Vsak korak je zabeležen; revizija omogoča povrnitev'],
    };
  }
  if (/(pripravi|pripravite).*paket|paket za naročilo/.test(lower)) {
    return {
      title: 'Priprava paketa za naročilo',
      answer: 'Izvedel bom: kontrola → revizija → ZIP paket (projekt, risbe, kosovnica).',
      actions: [
        { op: 'run_check' },
        { op: 'create_revision', args: { note: 'Paket za naročilo' } },
        { op: 'export_zip' },
      ],
      evidence: ['Paket vsebuje projekt, risbe in kosovnico', 'Izvedba po potrditvi'],
    };
  }
  if (/(pripravi|pripravite).*ponudb|pripravi ponudbo/.test(lower)) {
    return {
      title: 'Priprava ponudbe',
      answer: 'Izvedel bom: shranjevanje projekta → Roksal Pisarna → Excel s kosovnico za ponudbo.',
      actions: [
        { op: 'save_project' },
        { op: 'navigate', args: { tab: 'office' } },
        { op: 'export_xlsx' },
      ],
      evidence: ['Excel vsebuje povzetek, kosovnico in razrez', 'Izvedba po potrditvi'],
    };
  }

  // 2d-2) zagon shranjenega toka: »zaženi tok Priprava za izdajo«
  if (/(zaženi|poženi|zaženite)\s+tok/i.test(lower)) {
    const name = t.replace(/^\s*(zaženi|poženi|zaženite)\s+tok\s*/i, '').trim();
    const wf = listWorkflows().find(w => w.name.toLowerCase() === name.toLowerCase())
      || listWorkflows().find(w => name && w.name.toLowerCase().includes(name.toLowerCase()))
      || listWorkflows()[0];
    return {
      title: 'Tok: ' + wf.name,
      answer: wf.desc,
      actions: wf.ops,
      evidence: ['Tok izvedem po vrsti po vaši potrditvi', `Korakov: ${wf.ops.length}`],
    };
  }

  // 2e) dejanja v vmesniku: izvozi, kontrola, shrani, revizija (AI deluje)
  const act = [];
  if (/(izvoz|izvozi|natisni)/.test(lower)) {
    if (/pdf|tiskaj|risb/.test(lower)) act.push({ op: 'export_pdf' });
    if (/excel|xlsx/.test(lower)) act.push({ op: 'export_xlsx' });
    if (/dxf/.test(lower)) act.push({ op: 'export_dxf' });
    if (/zip|paket/.test(lower)) act.push({ op: 'export_zip' });
  }
  if (/(zaženi|zeni|zaženite|poženi)/.test(lower) && /kontrol/.test(lower)) act.push({ op: 'run_check' });
  if (/shrani/.test(lower) && /revizij/.test(lower)) act.push({ op: 'create_revision', args: { note: 'Prek SOMA pomočnika' } });
  else if (/shrani/.test(lower) && /projekt/.test(lower)) act.push({ op: 'save_project' });
  if (act.length) {
    return {
      title: 'Operacije v vmesniku',
      actions: act,
      evidence: ['Operacije izvedem po vaši potrditvi', 'Vsak korak je zabeležen in povrnljiv (Ctrl+Z)'],
    };
  }

  // 3) kontrola (pred ceno/ponudbo, da npr. »koliko napak je v kontroli?« ali »kontrola pred ponudbo« ne skoči na ceno!)
  if (/(kontrol|napak|praviln|preveri|opozoril|\bqc\b|tveganj|pregled\s+projekt)/i.test(lower)) {
    const res = runChecks();
    const counts = { ok: 0, ocenjeno: 0, pregled: 0 };
    res.forEach(r => counts[r.status]++);
    const bad = res.filter(r => r.status !== 'ok').map(r => `• ${r.name}: ${r.status === 'ocenjeno' ? 'ocenjeno' : 'potreben pregled'}`);
    return {
      title: 'Kontrola pravilnosti',
      answer: `Preverjeno: <b>${counts.ok}</b> · ocenjeno: <b>${counts.ocenjeno}</b> · potrebuje pregled projektanta/statika: <b>${counts.pregled}</b>${bad.length ? '<br>' + bad.join('<br>') : ''}`,
      evidence: ['Vir: samodejna kontrola pred izdajo', DISCLAIMER],
      nav: () => { document.querySelector('.tab-btn[data-tab="out"]')?.click(); setTimeout(() => document.querySelector('.osub[data-o="qc"]')?.click(), 30); },
      navLabel: 'Odpri kontrolo',
    };
  }

  // 4) priprava in postopek ponudbe (ločeno od samega vprašanja o ceni!)
  if (/(ponudb|predračun|predracun)/i.test(lower) && !/(koliko\s+stane|kakšna\s+je\s+cena|kaka\s+je\s+cena)/i.test(lower)) {
    const off = computeOffer();
    return {
      title: 'Priprava ponudbe',
      answer: `Trenutna osnova kosovnice: <b>${off.items.length}</b> postavk · material z DDV <b>${String(off.total).replace('.', ',')} €</b> (neto ${String(off.net).replace('.', ',')} € + DDV ${String(off.ddv).replace('.', ',')} €).<br>Koraki v Pisarni: 1) preveri mere in kontrolo, 2) vnesi podatke stranke in aro/IBAN, 3) klikni <b>✦ AI spremni dopis &amp; razlaga cene</b>, 4) izvozi PDF/Excel ali pošlji povezavo stranki.`,
      actions: [
        { op: 'navigate', args: { tab: 'office' } },
      ],
      evidence: ['Vir: Roksal Pisarna + dejanska kosovnica', 'Nič se ne pošlje samodejno – dopis in zneske vedno preveri pisarna'],
      nav: () => { document.querySelector('.tab-btn[data-tab="office"]')?.click(); },
      navLabel: 'Odpri Pisarna / Ponudbe',
    };
  }

  // 5) poizvedbe o ceni / vrednosti materiala
  if (/(cena|ceni|cene|stane|stroš|vrednost|koliko\s+je|koliko\s+bo|koliko\s+stane)/i.test(lower)) {
    const off = computeOffer();
    return {
      title: 'Okvirna vrednost projekta',
      answer: `Material z DDV: <b>${String(off.total).replace('.', ',')} €</b> (brez DDV ${String(off.net).replace('.', ',')} €, DDV ${String(off.ddv).replace('.', ',')} €) · ${off.items.length} postavk.`,
      evidence: ['Vir: kosovnica in cenik Roksal', 'Omejitev: okvirna vrednost materiala; montaža se obravnava ločeno'],
    };
  }

  // 5) navigacija
  const nav = matchNav(lower);
  if (nav) {
    return {
      title: 'Odpiram: ' + nav.label,
      evidence: ['Navigacijski ukaz'],
      apply: nav.go,
    };
  }

  return {
    title: 'Nisem prepričan, kaj želite',
    help: true,
    answer: 'Poskusite enega od primerov:',
    evidence: [
      '»naredi ograjo 8 m, visoko 1800 mm, z vrati 1000 mm«',
      '»terasa 6 krat 4 m«',
      '»vertikalne deske na ograji«',
      '»shrani varianto B«',
      '»uporabi predlogo terasa 24 m²«',
      '»višina 2100« (spremeni aktivni modul)',
      '»koliko stane projekt?«',
      '»preveri kontrolo«',
    ],
  };
}

// skica/slika -> parametri (vzorec: tekst/skica → parametrični predlog);
// vizija poteka le ob izrecnem vklopu AI in izbiri slike (zasebnost!)
export function downscaleImageElement(img, maxDim = 800, quality = 0.6) {
  const w = Math.max(1, img.naturalWidth || img.width || 800);
  const h = Math.max(1, img.naturalHeight || img.height || 600);
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * scale));
  cv.height = Math.max(1, Math.round(h * scale));
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', quality);
}

export async function visionInterpret(dataUrl, userText) {
  const prompt = userText || 'Preberi mere s te skice ali fotografije WPC konstrukcije. ' +
    'Prepoznaj vrsto (ograja/terasa/stopnice/fasada) in ključne mere v mm. ' +
    'Vrni SAMO JSON po shemi: {"module":..., "title":..., "params":{...}, "questions":[{"question","options"}], "explain":"..."}. ' +
    'Če mere niso zanesljivo berljive, jih ne ugibaj – vprašaj z možnostmi. Vedno dodaj: nosilnost potrdi statik.';
  const content = [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: dataUrl } },
  ];
  // Vizijo podpira izključno večmodalni model (ne padamo na besedilne modele!)
  const chain = [...TASK_ROUTES.vision].map(parseModelRef);
  let lastErr = null;
  for (const step of chain) {
    try {
      const r = await fetchAi(step.provider, step.model, prompt, 'vision', true, 1200, content);
      const proposal = r.out ? cloudToProposal(r.out, 'skica') : null;
      if (proposal) {
        proposal.source = `${PROVIDER_LABELS[step.provider] || step.provider} · ${modelLabel(step.model)}`;
        return proposal;
      }
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('vizualni model ni na voljo');
}

// ---- pomožni vzorci ----
function currentKind() {
  if (lastContext.kind) return lastContext.kind;
  const active = typeof document !== 'undefined' ? document.querySelector('.bsub.active')?.dataset?.b : null;
  return { fence: 'wpcfence', deck: 'deck', stairs: 'stairs', facade: 'facade' }[active] || 'wpcfence';
}
function lastParams(kind) {
  const stored = state.generators?.[kind]?.params || state.generators?.[kind === 'wpcfence' ? 'fence' : kind]?.params;
  if (stored) return JSON.parse(JSON.stringify(stored));
  try { return readFormParams(kind) || {}; } catch (e) { return {}; }
}
function firstWithUnit(nums, units) {
  for (const u of units) {
    const n = nums.find(x => x.unit === u && x.value != null);
    if (n) return n.value;
  }
  return null;
}
function matchAfter(lower, nums, text, re) {
  const m = lower.match(re);
  if (!m) return null;
  const tail = lower.slice(m.index + m[0].length);
  const clause = tail.split(/[,;]|\b(?:višin|visok|širin|širok|dolžin|rež|razmik|vrat|prehod|naklon|prezrač|ročaj)\w*/i)[0] || '';
  const n = clause.match(/(\d+(?:[.,]\d+)?)\s*(mm|cm|m)?/i);
  return n ? toMm(n[1] + (n[2] || '')) : null;
}
function matchPair(text) {
  const m = text.toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(mm|cm|m)?\s*(?:krat|x|×)\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)?/i);
  if (!m) return null;
  return [toMm(m[1] + (m[2] || '')), toMm(m[3] + (m[4] || ''))];
}
function matchParamIntent(lower) {
  const intents = [
    { re: /(višina|višino|visoko|visok)/i, key: 'height', label: 'Višina' },
    { re: /(dolžina|dolžino|dolgo)/i, key: 'length', label: 'Dolžina' },
    { re: /(širina|širino|širok)/i, key: 'width', label: 'Širina' },
    { re: /(reža|razmik med deskami|odmik med deskami)/i, key: 'gap', label: 'Razmik med deskami' },
    { re: /(razmik stebrov)/i, key: 'postSpacingMax', label: 'Razmik stebrov' },
    { re: /(razmik letev)/i, key: 'joistSpacing', label: 'Razmik letev' },
    { re: /(naklon)/i, key: 'slope', label: 'Naklon' },
    { re: /(prezračevanje|prezračevalni)/i, key: 'vent', label: 'Prezračevalni prostor' },
    { re: /(ročaj)/i, key: 'handrailHeight', label: 'Višina ročaja' },
    { re: /(vrat)/i, key: 'gates', label: 'Vrata' },
  ];
  return intents.find(i => i.re.test(lower)) || null;
}
function matchNav(lower) {
  const items = [
    { re: /kosovnic/i, label: 'Kosovnica', go: () => navOut('bom') },
    { re: /razrez/i, label: 'Razrez', go: () => navOut('cut') },
    { re: /(tehnične risbe|risbe|liste)/i, label: 'Tehnične risbe', go: () => navOut('sheets') },
    { re: /dokumentacij/i, label: 'Dokumentacija', go: () => navOut('doc') },
    { re: /(3d|model)/i, label: '3D model', go: () => document.querySelector('.tab-btn[data-tab="model"]')?.click() },
    { re: /meritv/i, label: 'Meritve', go: () => document.querySelector('.tab-btn[data-tab="measure"]')?.click() },
    { re: /pisarn/i, label: 'Roksal Pisarna', go: () => document.querySelector('.tab-btn[data-tab="office"]')?.click() },
    { re: /terens/i, label: 'Terenski način', go: () => document.getElementById('btn-field')?.click() },
    { re: /delavnic/i, label: 'Delavnica', go: () => navOut('ws') },
  ];
  if (!/(odpri|prikaži|pokaži|odprem|preklopi|grem)/i.test(lower)) return null;
  return items.find(i => i.re.test(lower)) || null;
}
function navOut(sub) {
  document.querySelector('.tab-btn[data-tab="out"]')?.click();
  setTimeout(() => document.querySelector(`.osub[data-o="${sub}"]`)?.click(), 30);
}
function openModule(kind) {
  const spec = GEN_FORMS[kind];
  document.querySelector('.tab-btn[data-tab="build"]')?.click();
  setTimeout(() => document.querySelector(`.bsub[data-b="${spec.sub}"]`)?.click(), 30);
}
function fmtVal(v) {
  if (Array.isArray(v)) return v.length === 1 && v[0].length ? `${v[0].length} mm` : `${v.length} vnosov`;
  return typeof v === 'boolean' ? (v ? 'da' : 'ne') : String(v ?? '—').replace('.', ',');
}

// ================= UPORABNIŠKI VMESNIK =================
let history = [];

function panelHTML() {
  const p = state.project || {};
  const o = state.order || {};
  return `
    <div class="soma-head">
      <div>
        <b>✦ SOMA pomočnik</b>
        <div class="soma-scope">Na podlagi: ${esc(p.name || 'projekt')} · ${esc(p.number || '')} · naročilo ${esc(o.number || '—')}</div>
      </div>
      <div class="soma-head-right">
        <label class="soma-cloud-toggle" title="Razumevanje jezika prek AI (Kado / CrowLLM). Veriga nadomestil: ob napaki poskusi drugega, na koncu lokalni razlagalnik. Podatki strank se ne pošiljajo.">
          <input type="checkbox" id="soma-cloud"> AI
          <select id="soma-model" aria-label="Izbira AI modela" title="Izberite ponudnika in model"></select>
        </label>
        <button class="btn small" id="soma-close" aria-label="Zapri pomočnika">×</button>
      </div>
    </div>
    <div class="soma-body" id="soma-body">
      <div class="soma-empty">Povejte mi, kaj želite narediti, npr. <i>»naredi ograjo 8 m, visoko 1800 mm«</i> ali <i>»koliko stane projekt?«</i> Predlog vedno potrdite z ogledom razlike.</div>
      <div class="soma-chips" id="soma-chips">
        ${listWorkflows().map(w => `<button class="chip" data-run-wf="${w.id}">▶ ${esc(w.name)}</button>`).join('')}
        <button class="chip" data-say="naredi ograjo 8 m, visoko 1800 mm, z vrati 1000 mm">Naredi ograjo 8 m z vrati</button>
        <button class="chip" data-say="terasa 6 krat 4 m">Terasa 6 × 4 m</button>
        <button class="chip" data-say="koliko stane projekt?">Koliko stane projekt?</button>
        <button class="chip" data-say="preveri kontrolo">Preveri kontrolo</button>
      </div>
      <div id="soma-cards"></div>
    </div>
    <div class="soma-input">
      <input id="soma-text" placeholder="Napišite ukaz v naravnem jeziku …" aria-label="Ukaz za SOMA pomočnika">
      <label class="voice-btn" title="Naložite skico ali fotografijo – AI prebere mere (vizija deluje le ob vklopljenem AI)" aria-label="Naloži skico za AI">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/><circle cx="12" cy="13" r="3.5"/></svg><input type="file" id="soma-img" accept="image/*" hidden>
      </label>
      <button class="btn" id="soma-send">Pošlji</button>
    </div>
    <div class="soma-foot">Geometrija in količine: program · nosilnost in varnost: pooblaščeni statik</div>`;
}

function fmtDeltaBadge(dr) {
  if (!dr || !dr.after) return '';
  const sign = (v) => (v > 0 ? '+' : '') + String(v).replace('.', ',');
  const priceStr = dr.before
    ? `<b>${String(dr.before.price).replace('.', ',')} € → ${String(dr.after.price).replace('.', ',')} €</b> (${sign(dr.deltaPrice)} €)`
    : `<b>${String(dr.after.price).replace('.', ',')} €</b> z DDV`;
  const massStr = dr.before
    ? `Masa: ${sign(dr.deltaMassKg)} kg (skupaj ${String(dr.after.massKg).replace('.', ',')} kg)`
    : `Masa: ${String(dr.after.massKg).replace('.', ',')} kg`;
  const pcsStr = dr.before
    ? `Kosi: ${sign(dr.deltaPieces)} (${dr.after.pieces})`
    : `Kosi: ${dr.after.pieces}`;
  const warnStr = dr.after.warnings ? `<span class="badge warn">⚠ ${dr.after.warnings} opozoril</span>` : '<span class="badge ok">✓ brez opozoril</span>';
  return `<div class="soma-delta"><span>⚡ Suhi tek: ${priceStr}</span><span>${massStr}</span><span>${pcsStr}</span>${warnStr}</div>`;
}

function cardHTML(res) {
  return `
    ${res.q ? `<div class="soma-q">${/📎/.test(res.q) ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-1px"><path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/><circle cx="12" cy="13" r="3.5"/></svg> skica / fotografija' : esc(res.q)}</div>` : ''}
    ${res.img ? `<div class="soma-thumb"><img src="${res.img}" alt="Naložena skica"></div>` : ''}
    ${res.opsLog && res.opsLog.length ? `<div class="soma-ops-log">${res.opsLog.map(o => `<div class="${o.ok ? 'ok' : 'err'}">${o.ok ? '✓' : '✗'} ${esc(o.msg)}</div>`).join('')}</div>` : ''}
    <div class="soma-card">
      <h5>${esc(res.title)}</h5>
      ${res.answer ? `<div class="soma-answer">${res.answer}</div>` : ''}
      ${res.diff ? `<table class="soma-diff">${res.diff.map(d => `
        <tr><td>${esc(d.label)}</td><td>${esc(fmtVal(d.from))}</td><td>→</td><td>${
          d.editable && typeof d.to === 'number'
            ? `<input class="soma-edit" data-edit-key="${esc(d.key)}" value="${String(d.to).replace('.', ',')}" aria-label="${esc(d.label)} – uredljiva vrednost">`
            : `<b>${d.to === undefined || d.to === null || d.to === '' ? '—' : esc(fmtVal(d.to))}</b>`
        }</td></tr>`).join('')}</table>` : ''}
      ${fmtDeltaBadge(res.dryRun)}
      ${res.aiError ? `<div class="soma-ai-err" role="alert" style="margin:6px 0;padding:6px 8px;border:1px solid #d97706;border-radius:6px;background:rgba(217,119,6,0.12);font-size:12px"><b>⚠ AI ni dosegljiv:</b> ${esc(res.aiError)} — spodaj je lokalni odgovor.</div>` : ''}
      ${res.source ? `<div class="soma-src-tag">Vir: <b>${esc(res.source)}</b></div>` : ''}
      ${res.evidence?.length ? `<div class="soma-evidence"><b>Dokazi:</b><br>${res.evidence.map(e => '• ' + esc(e)).join('<br>')}</div>` : ''}
      ${res.questions && res.questions.length ? `<div class="soma-ask">${res.questions.map((q, qi) => `
        <div class="soma-q-item">
          <div class="soma-q-text">${esc(q.question)}</div>
          <div class="soma-q-opts">${q.options.map(o => `
            <button class="chip soma-q-opt" data-ask="${esc(o.label)}" title="${esc(o.description || '')}">${esc(o.label)}</button>`).join('')}
          </div>
        </div>`).join('')}</div>` : ''}
      ${!(res.questions && res.questions.length) && res.follow && res.follow.length ? `<div class="soma-follow">${res.follow.map(f => `<button class="chip" data-follow="${esc(f)}">${esc(f)}</button>`).join('')}</div>` : ''}
      ${res.actions && res.actions.length ? `<div class="soma-ops"><b>⚙ Operacije v vmesniku (izvedem po potrditvi)</b>${res.actions.map(a => `<span class="soma-op">${esc((OPERATIONS[a.op] && OPERATIONS[a.op].label) || a.op)}</span>`).join('')}</div>` : ''}
      <div class="soma-btns">
        ${res.apply || (res.actions && res.actions.length) ? `<button class="btn primary small" data-soma="apply">${res.actions && res.actions.length && !res.apply ? 'Izvedi operacije' : 'Potrdi in uporabi'}</button>` : ''}
        ${res.nav ? `<button class="btn ${res.apply || (res.actions && res.actions.length) ? '' : 'primary '}small" data-soma="nav">${esc(res.navLabel || 'Odpri')}</button>` : ''}
        ${res.diff ? `<button class="btn small" data-soma="edit">Uredi parametre</button>` : ''}
        ${res.actions && res.actions.length ? `<button class="btn small" data-soma="save-wf">Shrani kot tok</button>` : ''}
        <button class="btn small" data-soma="dismiss">Zavrni</button>
      </div>
    </div>`;
}

function renderCards() {
  const host = el('soma-cards');
  if (!host) return;
  host.innerHTML = history.slice(-3).map(cardHTML).join('');
  host.querySelectorAll('.soma-card').forEach((card, i) => {
    const res = history.slice(-3)[i];
    card.querySelector('[data-soma="apply"]')?.addEventListener('click', () => {
      pushUndo();
      try {
        // uredljivi predlog: uporabimo vrednosti iz polj (draft → refine → apply)
        if (res.module && res.params) {
          const edited = { ...res.params };
          card.querySelectorAll('[data-edit-key]').forEach(inp => {
            const v = parseFloat(String(inp.value).replace(',', '.'));
            if (isFinite(v)) edited[inp.dataset.editKey] = v;
          });
          applyParamsToForm(res.module, { ...(lastParams(res.module) || {}), ...edited });
          setTimeout(() => generateFromForm(res.module), 80);
        } else if (res.apply) {
          res.apply();
        }
      } catch (e) { toast('Ukrep ni uspel: ' + e.message); return; }
      // izvedba operacij vmesnika (z zapisnikom korakov)
      let opsLog = [];
      if (res.actions && res.actions.length) {
        opsLog = runOperations(res.actions);
        res.opsLog = opsLog;
      }
      commit();
      bumpStat('applied');
      playSound('ok');
      const doneCount = opsLog.filter(o => o.ok).length;
      toast(res.actions && res.actions.length
        ? `SOMA: izvedeno ${doneCount}/${opsLog.length} operacij – preverite rezultat`
        : 'SOMA: ukrep izveden – model, risbe in kosovnica posodobljeni');
      res.applied = true;
      renderCards();
      renderFoot();
    });
    card.querySelector('[data-soma="nav"]')?.addEventListener('click', () => {
      bumpStat('applied');
      try { res.nav(); } catch (e) { /* tiho */ }
      renderFoot();
    });
    card.querySelector('[data-soma="edit"]')?.addEventListener('click', () => {
      if (res.apply) { res.apply(); }
      toast('Parametri naloženi v obrazec – uredite jih po potrebi');
    });
    card.querySelector('[data-soma="save-wf"]')?.addEventListener('click', () => {
      const name = prompt('Ime toka (npr. Moja priprava izdaje):', 'Moj tok');
      if (name == null) return;
      const wf = saveWorkflow(name, res.actions || []);
      toast('Tok shranjen: ' + wf.name + ' (' + wf.ops.length + ' korakov)');
      renderCards();
    });
    card.querySelectorAll('[data-follow]').forEach(b => b.addEventListener('click', () => send(b.dataset.follow)));
    card.querySelectorAll('[data-ask]').forEach(b => b.addEventListener('click', () => {
      const qText = b.closest('.soma-q-item')?.querySelector('.soma-q-text')?.textContent || '';
      playSound('ok');
      send(`${qText.replace(/\?/g, '').trim()}: ${b.dataset.ask}`);
    }));
    card.querySelector('[data-soma="dismiss"]')?.addEventListener('click', () => {
      bumpStat('dismissed');
      history = history.filter(h => h !== res);
      renderCards();
      renderFoot();
    });
  });
  if (host.lastElementChild && host.lastElementChild.scrollIntoView) {
    host.lastElementChild.scrollIntoView({ block: 'nearest' });
  }
}

function renderFoot() {
  const foot = document.querySelector('.soma-foot');
  if (!foot) return;
  const s = copilotStats();
  const total = (s.applied || 0) + (s.dismissed || 0);
  const rate = total ? Math.round((s.applied || 0) / total * 100) : null;
  foot.innerHTML = 'Geometrija in količine: program · nosilnost in varnost: pooblaščeni statik'
    + `<br>Razlagalec: <b>${cloudEnabled() ? (selectedProvider() === 'auto' ? 'AI veriga (samodejno) + lokalno nadomestilo' : 'AI: ' + esc(selectedProvider()) + ' + lokalno nadomestilo') : 'lokalno (brez povezave)'}</b>`
    + ` · <button type="button" class="mini" id="soma-probe-ai" title="Preveri živo stanje AI ključev (brez razkritja skrivnosti)">Preveri AI</button>`
    + (rate != null ? ` · Sprejetost predlogov: <b>${rate} %</b> (${total} odločitev)` : '')
    + `<div id="soma-probe-out" class="muted" style="margin-top:4px;font-size:11px"></div>`;
  el('soma-probe-ai')?.addEventListener('click', runAiProbe);
}

async function runAiProbe() {
  const out = el('soma-probe-out');
  if (!out || typeof fetch !== 'function') return;
  out.textContent = 'Preverjam AI ponudnike …';
  try {
    const r = await fetch('/api/ai/health?probe=1', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.probe) {
      out.textContent = `Diagnostika ni uspela (HTTP ${r.status}${d.error ? ': ' + d.error : ''}).`;
      return;
    }
    const parts = Object.entries(d.probe).map(([name, info]) => {
      if (!info.configured) return `${name}: brez ključa`;
      const autoNote = info.inAuto === false ? ' [ni v auto]' : '';
      return info.ok
        ? `✓ ${name}${autoNote} (${info.status}, ${info.latencyMs} ms)`
        : `✗ ${name}${autoNote} (${info.status}${info.errorShort ? ': ' + info.errorShort : ''})`;
    });
    out.textContent = parts.join(' · ') + (d.activeProvider ? ` → aktiven: ${d.activeProvider}` : ' → noben ponudnik ni dosegljiv');
  } catch (e) {
    out.textContent = 'Diagnostika ni uspela: ' + String((e && e.message) || e);
  }
}

function followUps(res) {
  if (res.diff && res.apply) return ['Koliko stane?', 'Prikaži kosovnico', 'Preveri kontrolo'];
  if (/kontrol/i.test(res.title || '')) return ['Pojasni največje tveganje', 'Prikaži kosovnico'];
  return ['Pojasni podrobneje', 'Koliko stane projekt?', 'Preveri kontrolo'];
}

async function sendImage(dataUrl) {
  const pending = {
    title: 'Berem skico (AI vizija) …',
    q: '📎 skica / fotografija',
    img: dataUrl,
    answer: '',
    streaming: true,
    evidence: ['Slika je bila poslana izbranemu AI modelu. Mere iz skice so ocenjene – pred uporabo jih preverite!'],
  };
  history.push(pending);
  renderCards();
  try {
    const res = await visionInterpret(dataUrl);
    history = history.filter(h => h !== pending);
    if (!res) return;
    res.q = '📎 skica / fotografija';
    res.img = dataUrl;
    res.evidence = ['Vir: AI vizija iz skice (mere so OCENJENE – preverite pred uporabo)', 'Omejitev: nosilnost potrdi pooblaščeni statik'];
    res.follow = followUps(res);
    history.push(res);
  } catch (e) {
    history = history.filter(h => h !== pending);
    history.push({
      title: 'Branje skice ni uspelo',
      q: '📎 skica / fotografija',
      img: dataUrl,
      answer: 'Vizualni model trenutno ni dosegljiv. Poskusite znova ali mere vpišite ročno / z glasom.',
      evidence: ['Nadomestilo: lokalni razlagalnik deluje za besedilne ukaze.'],
    });
  }
  renderCards();
  renderFoot();
}

function isMonterMode() {
  if (state.user && state.user.role === 'monter') return true;
  try {
    const raw = typeof sessionStorage !== 'undefined' && sessionStorage.getItem('roksal-portal-session');
    if (raw && JSON.parse(raw)?.portal === 'monter') return true;
  } catch (e) { /* tiho */ }
  return false;
}

async function send(text) {
  let res = null;
  let aiError = null;
  // Vloga monter: strogo tehnična razlaga risbe in montaže BREZ cen in BREZ €!
  if (isMonterMode()) {
    const pending = {
      title: 'Pripravljam razlago za monterja (brez cen, največ 5 s) …',
      q: stripPricesForInstaller(text),
      answer: '',
      streaming: true,
      evidence: ['Portal monterja: cene in zneski so strogo izključeni.'],
    };
    history.push(pending);
    renderCards();
    const mr = await askMonterAi(text, state);
    history = history.filter(h => h !== pending);
    res = {
      title: stripPricesForInstaller(mr.title),
      answer: esc(stripPricesForInstaller(mr.answer)).replace(/\n/g, '<br>'),
      source: mr.source,
      aiError: mr.aiError || null,
      q: stripPricesForInstaller(text),
      evidence: ['Strogo brez cen / brez € (vloga monter)', 'Mere vedno preverite na terenu; nosilnost potrdi pooblaščeni statik.'],
    };
    history.push(res);
    renderCards();
    renderFoot();
    return;
  }
  if (cloudEnabled() && typeof fetch === 'function') {
    const pending = {
      title: 'Razmišljam (AI, največ 5 s) …',
      q: text,
      answer: '',
      streaming: true,
      evidence: ['Poizvedba teče z rokom 5 s; ob napaki se takoj prikaže vzrok in lokalni odgovor.'],
    };
    history.push(pending);
    renderCards();
    try {
      const r = await aiStream('intent', text, (full, done, source) => {
        pending.answer = full;
        if (done) { pending.source = source; pending.title = 'AI odgovor'; }
        clearTimeout(send._t);
        send._t = setTimeout(renderCards, 90);
      }, { budgetMs: 4500 });
      const proposal = r.json ? cloudToProposal(r.json, text) : null;
      res = proposal || {
        title: 'AI odgovor',
        answer: r.text,
        source: r.source,
        evidence: ['Vir: AI (preverite pred uporabo)', 'Omejitev: nosilnost potrdi pooblaščeni statik'],
      };
      if (!res.source) res.source = r.source || 'AI';
    } catch (e) {
      aiError = String((e && e.message) || 'AI ni dosegljiv');
      res = null; // takojšnji padec na lokalni razlagalnik (brez druge 45 s zanke!)
    }
    history = history.filter(h => h !== pending);
  }
  if (!res) {
    res = interpret(text);
    res.source = 'lokalno';
    if (aiError) res.aiError = aiError;
  }
  if (!res.q) res.q = text;
  res.follow = followUps(res);
  if (!res.help && (res.apply || res.diff)) bumpStat('shown');
  history.push(res);
  renderCards();
  renderFoot();
}

// (obvestila: skupna vrsta iz measure.js)


function initModelSelect() {
  const sel = el('soma-model');
  if (!sel) return;
  const fill = (crowModels, munitoModels = ['deepseek-ai/deepseek-v4.1-flash-1214']) => {
    const cur = selectedProvider();
    sel.innerHTML = `
      <option value="auto">Samodejno (veriga)</option>
      <optgroup label="Kado (privzeto v auto)">
        <option value="kado:kado">kado</option>
        <option value="kado:kado-overflow">kado-overflow</option>
      </optgroup>
      <optgroup label="CrowLLM (v auto)">
        ${(crowModels || []).slice(0, 30).map(m => `<option value="crow:${esc(m)}">${esc(m)}</option>`).join('')}
      </optgroup>
      <optgroup label="Munito AI (EU)">
        ${(munitoModels || []).filter(m => !m.endsWith('1017')).slice(0, 10).map(m => `<option value="munito:${esc(m)}">${esc(modelLabel(m))} (besedilo + slika)</option>`).join('')}
      </optgroup>
      <optgroup label="Bytez (ročno – katalog vrača 404)">
        <option value="bytez:Qwen/Qwen3-4B">Qwen3 4B (ročno)</option>
        <option value="bytez:Qwen/Qwen2.5-VL-7B-Instruct">Qwen2.5-VL 7B (slika, ročno)</option>
      </optgroup>`;
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : 'auto';
  };
  fill(['nemotron-3.5-bolt-e4b:free', 'nemotron-3.5-super-vl:free']);
  // osveži sezname dovoljenih modelov prek posrednika (če je na voljo)
  if (typeof fetch === 'function') {
    fetch('/api/ai/models').then(r => r.ok ? r.json() : null).then(d => {
      if (d && (Array.isArray(d.crow) && d.crow.length || Array.isArray(d.munito) && d.munito.length)) {
        fill(Array.isArray(d.crow) && d.crow.length ? [...new Set([...d.crow])] : ['nemotron-3.5-bolt-e4b:free', 'nemotron-3.5-super-vl:free'],
             Array.isArray(d.munito) && d.munito.length ? [...new Set([...d.munito])] : ['deepseek-ai/deepseek-v4.1-flash-1214']);
      }
    }).catch(() => { /* ostanejo privzeti */ });
  }
  sel.addEventListener('change', () => {
    setSelectedProvider(sel.value);
    renderFoot();
  });
}

export function openCopilot() {
  const panel = el('soma-panel');
  if (!panel) return;
  const cloudBox = el('soma-cloud');
  if (cloudBox) cloudBox.checked = cloudEnabled();
  panel.classList.add('open');
  el('soma-text')?.focus();
  renderCards();
  renderFoot();
}
export function closeCopilot() { el('soma-panel')?.classList.remove('open'); }

// vstavljanje parametra v klepet iz 3D panela (vzorec »insert« iz SOMA)
if (typeof document !== 'undefined') {
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-param-chat]');
    if (!b) return;
    const key = b.dataset.paramChat;
    const val = b.dataset.paramVal || '';
    const ACC = {
      height: 'višino', length: 'dolžino', width: 'širino', gap: 'režo med deskami',
      postSpacingMax: 'razmik stebrov', joistSpacing: 'razmik letev', battenSpacing: 'razmik letev',
      handrailHeight: 'višino ročaja', totalHeight: 'skupno višino', overhang: 'previs pohoda',
      vent: 'prezračevalni prostor', anchorSpacing: 'razmik sidranja', wallGap: 'dilatacijo ob steni',
      slopePct: 'naklon',
    };
    const label = ACC[key] || `parameter »${(LABELS[key] || key).toLowerCase()}«`;
    openCopilot();
    const inp = el('soma-text');
    if (inp) {
      inp.value = `Spremeni ${label} na ${val}`;
      inp.focus();
    }
  });
}

// AI glagol na obstoječi površini (kontekstualni meni): vprašanje o elementu
export function askCopilot(text) {
  openCopilot();
  const inp = el('soma-text');
  if (inp) {
    inp.value = text;
    inp.focus();
    send(text);
    inp.value = '';
  }
}

export function initCopilot() {
  if (typeof document === 'undefined') return;
  // plavajoči sprožilec
  const fab = document.createElement('button');
  fab.id = 'soma-fab';
  fab.className = 'soma-fab';
  fab.title = 'SOMA pomočnik – ukazi v naravnem jeziku';
  fab.setAttribute('aria-label', 'Odpri SOMA pomočnika');
  fab.textContent = '✦ SOMA';
  document.body.appendChild(fab);
  // panel
  const panel = document.createElement('aside');
  panel.id = 'soma-panel';
  panel.className = 'soma-panel';
  panel.setAttribute('role', 'complementary');
  panel.setAttribute('aria-label', 'SOMA pomočnik');
  panel.innerHTML = panelHTML();
  document.body.appendChild(panel);

  fab.addEventListener('click', () => {
    el('soma-panel').classList.contains('open') ? closeCopilot() : openCopilot();
  });
  el('soma-close')?.addEventListener('click', closeCopilot);
  const cloudBox = el('soma-cloud');
  if (cloudBox) {
    cloudBox.checked = cloudEnabled();
    cloudBox.addEventListener('change', () => {
      setCloudEnabled(cloudBox.checked);
      renderFoot();
      toast(cloudBox.checked
        ? 'AI vklopljen – vprašanja gredo v izbrani model, ob napaki veriga nadomestil'
        : 'Lokalni razlagalnik – deluje tudi brez povezave');
    });
  }
  initModelSelect();
  el('soma-send')?.addEventListener('click', () => {
    const inp = el('soma-text');
    if (inp && inp.value.trim()) { send(inp.value); inp.value = ''; }
  });
  el('soma-text')?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.value.trim()) { send(ev.target.value); ev.target.value = ''; }
    if (ev.key === 'Escape') closeCopilot();
  });
  el('soma-img')?.addEventListener('change', (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(f.type)) {
      toast('Datoteka ni podprta slika. Izberite JPG, PNG ali WebP.');
      ev.target.value = '';
      return;
    }
    if (!cloudEnabled()) {
      toast('Za branje skice vklopite AI (izbirnik zgoraj) – slika se pošlje izbranemu modelu');
      ev.target.value = '';
      return;
    }
    const rd = new FileReader();
    rd.onerror = () => toast('Slike ni bilo mogoče prebrati. Poskusite z drugo datoteko.');
    rd.onload = () => {
      const img = new Image();
      img.onerror = () => toast('Slike ni bilo mogoče odpreti. Izberite veljaven JPG, PNG ali WebP.');
      img.onload = () => {
        // pomanjšamo na največ 800 px / JPEG 0.60 (~40–90 KB base64 za zanesljivo vizijo)
        sendImage(downscaleImageElement(img, 800, 0.6));
      };
      img.src = String(rd.result);
    };
    rd.readAsDataURL(f);
    ev.target.value = '';
  });
  el('soma-chips')?.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-say]');
    if (b) send(b.dataset.say);
    const wfBtn = ev.target.closest('[data-run-wf]');
    if (wfBtn) {
      const wf = listWorkflows().find(w => w.id === wfBtn.dataset.runWf);
      if (wf) send('zaženi tok ' + wf.name);
    }
  });
  bus.on('change', () => {
    const scope = document.querySelector('.soma-scope');
    if (scope) {
      const p = state.project || {}, o = state.order || {};
      scope.textContent = `Na podlagi: ${p.name || 'projekt'} · ${p.number || ''} · naročilo ${o.number || '—'}`;
    }
  });
}
