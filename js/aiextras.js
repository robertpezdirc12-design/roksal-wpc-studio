// AI dodatki: strokovni pregled projekta (z 24-urnim predpomnilnikom), pojasnilo kontrole in besedilo za stranko.
// Vzorec iz prakse (2026): AI predlaga in opozarja, človek preveri in potrdi –
// zato so vsi izhodi označeni kot predlogi in jih je treba pred uporabo preveriti.
import { state } from './state.js';
import { aiComplete, cloudEnabled } from './copilot.js';
import { runChecks } from './kontrola.js';
import { computeOffer } from './pisarna.js';
import { DISCLAIMER } from './norms.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const REVIEW_CACHE_KEY = 'roksal-ai-review-cache-v1';
const REVIEW_TTL_MS = 24 * 60 * 60 * 1000;

function toast(m) {
  const t = el('toast');
  if (!t) return;
  t.textContent = m;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3600);
}

export function hashFacts(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return 'fnv1a_' + h.toString(16) + '_' + s.length;
}

function readReviewCacheMap() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(REVIEW_CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) { return {}; }
}

function writeReviewCacheMap(map) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(REVIEW_CACHE_KEY, JSON.stringify(map));
  } catch (e) { /* tiho */ }
}

export function getCachedAiReview(facts) {
  const key = hashFacts(facts);
  const map = readReviewCacheMap();
  const hit = map[key];
  if (!hit || typeof hit !== 'object') return null;
  if (Date.now() - (hit.ts || 0) > REVIEW_TTL_MS) return null;
  return hit;
}

function setCachedAiReview(facts, json, source) {
  const key = hashFacts(facts);
  const map = readReviewCacheMap();
  const now = Date.now();
  for (const [k, v] of Object.entries(map)) {
    if (!v || now - (v.ts || 0) > REVIEW_TTL_MS) delete map[k];
  }
  const keys = Object.keys(map);
  if (keys.length >= 12) delete map[keys[0]];
  map[key] = { ts: now, json, source };
  writeReviewCacheMap(map);
}

export function clearAiReviewCache() {
  writeReviewCacheMap({});
}

// povzetek projekta BREZ osebnih podatkov strank (le geometrija in količine)
export function projectFacts() {
  const out = [];
  for (const [key, g] of Object.entries(state.generators || {})) {
    if (!g || !g.summary) continue;
    const s = g.summary;
    const bits = Object.entries(s)
      .filter(([k, v]) => typeof v === 'number' && isFinite(v))
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    out.push(`- ${g.name || key}: ${bits}`);
  }
  let price = null;
  try { price = computeOffer(); } catch (e) { /* tiho */ }
  const qc = runChecks();
  const counts = { ok: 0, ocenjeno: 0, pregled: 0 };
  qc.forEach(r => counts[r.status]++);
  const problems = qc.filter(r => r.status !== 'ok').map(r => `- ${r.name}: ${r.detail}`);
  return [
    'PODATKI PROJEKTA (brez osebnih podatkov):',
    ...out,
    price ? `Kosovnica: ${price.items.length} postavk, material skupaj z DDV ${price.total} EUR.` : '',
    `Kontrola pravilnosti: preverjeno ${counts.ok}, ocenjeno ${counts.ocenjeno}, za pregled ${counts.pregled}.`,
    problems.length ? 'Odprta vprašanja kontrole:' : '',
    ...problems,
    'Omejitev: programska geometrija; nosilnost potrdi pooblaščeni statik.',
  ].filter(Boolean).join('\n');
}

function renderReviewBox(box, j, sourceLabel, fromCache = false) {
  if (!box) return;
  box.innerHTML = `
    <div class="ai-review">
      <div class="ai-review-head" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b>✦ AI pregled projekta</b>
        <span class="muted">vir: ${esc(sourceLabel)}${fromCache ? ' · predpomnilnik 24h' : ''} <button type="button" class="mini" id="btn-ai-review-refresh" title="Ponovno zaženi svež AI pregled">↻ Osveži</button></span>
      </div>
      <div class="ai-verdict">${esc(j.verdict || '')}</div>
      ${(j.strengths || []).length ? `<h4>Prednosti</h4><ul>${j.strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      ${(j.risks || []).length ? `<h4>Tveganja</h4>${j.risks.map(k => `
        <div class="ai-risk sev-${esc((k.severity || 'nizka').toLowerCase())}">
          <b>${esc(k.title)}</b> <span class="ai-sev">${esc(k.severity || '')}</span><br>${esc(k.detail || '')}
        </div>`).join('')}` : ''}
      ${(j.suggestions || []).length ? `<h4>Predlogi</h4><ul>${j.suggestions.map(s => `<li><b>${esc(s.title)}</b> – ${esc(s.detail)}</li>`).join('')}</ul>` : ''}
      ${(j.questions || []).length ? `<h4>Vprašanja za nadaljevanje</h4><ul>${j.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
      <p class="hint">AI pregled je <b>predlog</b> – vsako trditev preverite; končno presojo in nosilnost potrdi pooblaščeni statik/inženir.</p>
    </div>`;
  el('btn-ai-review-refresh')?.addEventListener('click', () => aiReview({ force: true }));
}

// ---- 1) AI pregled projekta (z 24-urnim predpomnilnikom po projectFacts) ----
export async function aiReview(opts = {}) {
  const box = el('ai-review-box');
  if (!cloudEnabled()) {
    toast('Vklopite AI (izbirnik v SOMA pomočniku) za strokovni pregled projekta');
    return;
  }
  const force = !!(opts && opts.force === true);
  const facts = projectFacts();
  if (!force) {
    const cached = getCachedAiReview(facts);
    if (cached && cached.json) {
      renderReviewBox(box, cached.json, cached.source || 'predpomnilnik', true);
      toast('AI pregled projekta naložen iz predpomnilnika (24 h)');
      return;
    }
  }
  if (box) box.innerHTML = '<div class="empty-box">AI pregleduje projekt … (običajno nekaj sekund)</div>';
  try {
    const r = await aiComplete('review', facts, { json: true, maxTokens: 1600 });
    const j = r.json || {};
    setCachedAiReview(facts, j, r.source);
    renderReviewBox(box, j, r.source, false);
    toast('AI pregled projekta pripravljen');
  } catch (e) {
    const why = e && e.message ? ` (${esc(e.message)})` : '';
    if (box) box.innerHTML = `<div class="empty-box">Pregled ni uspel${why}. Poskusite znova ali preklopite model v SOMA pomočniku.</div>`;
  }
}

// ---- 2) AI pojasnilo kontrole ----
export async function aiExplain(checkId) {
  const target = el('ai-explain-box');
  if (!cloudEnabled()) {
    toast('Vklopite AI (izbirnik v SOMA pomočniku) za pojasnila');
    return;
  }
  const res = runChecks().find(r => r.id === checkId);
  if (!res) return;
  if (target) {
    target.innerHTML = `<div class="empty-box">AI pojasnjuje: <b>${esc(res.name)}</b> …</div>`;
    if (target.scrollIntoView) target.scrollIntoView({ block: 'nearest' });
  }
  try {
    const r = await aiComplete('explain',
      `Kontrola: ${res.name}\nStatus: ${res.status}\nUgotovitev: ${res.detail}\nPriporočeni ukrep: ${res.fix || '—'}`,
      { json: false });
    if (target) {
      target.innerHTML = `
        <div class="ai-review">
          <div class="ai-review-head"><b>✦ AI pojasnilo</b><span class="muted">vir: ${esc(r.source)}</span></div>
          <div class="ai-answer">${esc(r.text)}</div>
          <p class="hint">Pošljite vprašanja naprej v <b>SOMA pomočniku</b> ali popravite parameter z ukrepom kontrole.</p>
        </div>`;
    }
  } catch (e) {
    const why = e && e.message ? ` (${esc(e.message)})` : '';
    if (target) target.innerHTML = `<div class="empty-box">Pojasnilo ni uspelo${why}.</div>`;
  }
}

// ---- 3) AI besedilo za stranko ----
export async function aiCustomerText() {
  const box = el('share-ai-box');
  if (!cloudEnabled()) {
    toast('Vklopite AI (izbirnik v SOMA pomočniku) za besedilo stranki');
    return;
  }
  if (box) box.innerHTML = '<div class="empty-box">Pripravljam besedilo za stranko …</div>';
  try {
    const r = await aiComplete('customer', projectFacts(), { json: false });
    if (box) {
      box.innerHTML = `
        <div class="ai-review">
          <div class="ai-review-head"><b>✦ Besedilo za stranko</b><span class="muted">vir: ${esc(r.source)}</span></div>
          <textarea id="ai-customer-text" rows="7" style="width:100%">${esc(r.text)}</textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn small" id="ai-customer-copy">Kopiraj besedilo</button>
            <span class="muted">Uredite po potrebi – pred pošiljanjem vedno preverite vsebino.</span>
          </div>
        </div>`;
      el('ai-customer-copy')?.addEventListener('click', async () => {
        const ta = el('ai-customer-text');
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(ta.value);
        } catch (e) { /* ročno kopiranje */ }
        toast('Besedilo kopirano');
      });
    }
  } catch (e) {
    const why = e && e.message ? ` (${esc(e.message)})` : '';
    if (box) box.innerHTML = `<div class="empty-box">Besedilo ni uspelo${why}.</div>`;
  }
}

// ---- zagon: gumbi in delegirani kliki ----
export function initAiExtras() {
  if (typeof document === 'undefined') return;
  el('btn-ai-review')?.addEventListener('click', () => aiReview());
  el('ex-ai-text')?.addEventListener('click', aiCustomerText);
  // delegirano: gumbi »AI pojasnilo« v kontroli (deluje tudi po ponovnem izrisu)
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-ai-explain]');
    if (b) aiExplain(b.dataset.aiExplain);
  });
}
