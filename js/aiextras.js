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

let _extrasBound = false;

function buildLocalCheckExplain(res) {
  const statusLabel = res.status === 'ok' ? 'v redu' : res.status === 'ocenjeno' ? 'ocenjeno' : 'potrebuje pregled';
  const lines = [
    `Kontrola »${res.name}« ima status: ${statusLabel}.`,
    `Ugotovitev: ${res.detail || 'ni dodatnega opisa'}.`,
    res.fix ? `Priporočeni ukrep: ${res.fix}` : 'Priporočeni ukrep: preverite parameter v urejevalniku projekta.',
    'Omejitev: lokalna razlaga iz rezultata kontrole; nosilnost in statiko potrdi pooblaščeni statik/inženir.',
  ];
  return lines.join(' ');
}

function renderInlineExplain(triggerBtn, res, text, source, errorNote = '') {
  if (!triggerBtn || typeof document === 'undefined') return;
  const row = triggerBtn.closest && triggerBtn.closest('tr');
  if (!row || !row.parentNode) return;
  const next = row.nextElementSibling;
  if (next && next.classList && next.classList.contains('ai-inline-explain-row') && next.dataset.checkId === res.id) {
    next.remove();
  }
  const cols = Math.max(1, row.children ? row.children.length : 1);
  const tr = document.createElement('tr');
  tr.className = 'ai-inline-explain-row';
  tr.dataset.checkId = res.id;
  const td = document.createElement('td');
  td.colSpan = cols;
  td.style.cssText = 'background:#f8fafc;border-top:none;padding:8px 10px';
  td.innerHTML = `<div class="ai-review" role="status" aria-live="polite" style="margin:0">
    ${errorNote ? `<div class="warn-box" style="margin-bottom:6px;font-size:12px">⚠ ${esc(errorNote)}</div>` : ''}
    <div class="ai-review-head"><b>✦ Pojasnilo: ${esc(res.name)}</b><span class="muted">vir: ${esc(source)}</span></div>
    <div class="ai-answer">${esc(text)}</div>
  </div>`;
  tr.appendChild(td);
  row.parentNode.insertBefore(tr, row.nextSibling);
}

// ---- 1) AI pregled projekta (z 24-urnim predpomnilnikom po projectFacts) ----
export async function aiReview(opts = {}) {
  const box = el('ai-review-box');
  if (!cloudEnabled()) {
    toast('Vklopite AI (izbirnik v SOMA pomočniku) za strokovni pregled projekta');
    const checks = runChecks();
    const okN = checks.filter(r => r.status === 'ok').length;
    const estN = checks.filter(r => r.status === 'ocenjeno').length;
    const revN = checks.filter(r => r.status === 'pregled').length;
    if (box) {
      box.innerHTML = `<div class="ai-review" role="status" aria-live="polite">
        <div class="ai-review-head"><b>✦ Lokalni povzetek kontrole</b><span class="muted">vir: lokalno (AI izklopljen)</span></div>
        <div class="ai-answer">V redu: <b>${okN}</b> · ocenjeno: <b>${estN}</b> · potreben pregled: <b>${revN}</b>. Za podrobni AI pregled vklopite AI v SOMA pomočniku.</div>
      </div>`;
      if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
    }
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
  if (box) {
    box.innerHTML = '<div class="empty-box" role="status" aria-live="polite">AI pregleduje projekt … (največ 14 s)</div>';
    if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  }
  try {
    const r = await aiComplete('review', facts, { json: true, maxTokens: 1600 });
    const j = r.json || {};
    setCachedAiReview(facts, j, r.source);
    renderReviewBox(box, j, r.source, false);
    toast('AI pregled projekta pripravljen');
  } catch (e) {
    const why = e && e.message ? ` (${esc(e.message)})` : '';
    const checks = runChecks();
    const bad = checks.filter(r => r.status !== 'ok').slice(0, 6);
    if (box) {
      box.innerHTML = `<div class="ai-review" role="alert">
        <div class="warn-box" style="margin-bottom:6px;font-size:12px">⚠ AI pregled ni uspel${why} — prikazan je lokalni seznam opozoril.</div>
        <div class="ai-review-head"><b>✦ Lokalni povzetek kontrole</b><span class="muted">vir: lokalno</span></div>
        ${bad.length ? `<ul>${bad.map(b => `<li><b>${esc(b.name)}</b>: ${esc(b.detail)}</li>`).join('')}</ul>` : '<div class="ai-answer">Vse kontrole so v redu.</div>'}
      </div>`;
    }
  }
}

// ---- 2) AI pojasnilo kontrole ----
export async function aiExplain(checkId, triggerBtn = null) {
  const target = el('ai-explain-box');
  const res = runChecks().find(r => r.id === checkId);
  if (!res) {
    const msg = `Kontrola »${checkId}« ni bila najdena v trenutnem seznamu.`;
    if (target) target.innerHTML = `<div class="warn-box" role="alert">${esc(msg)}</div>`;
    toast(msg);
    return;
  }
  const btn = triggerBtn || (typeof document !== 'undefined' ? document.querySelector(`[data-ai-explain="${checkId}"]`) : null);
  const localText = buildLocalCheckExplain(res);
  if (!cloudEnabled()) {
    toast('Vklopite AI (izbirnik v SOMA pomočniku) za AI pojasnilo — prikazano lokalno');
    const note = 'Oblak AI je trenutno izklopljen v SOMA pomočniku — prikazano je lokalno pojasnilo iz kontrole.';
    if (target) {
      target.innerHTML = `<div class="ai-review" role="status" aria-live="polite">
        <div class="warn-box" style="margin-bottom:6px;font-size:12px">⚠ ${esc(note)}</div>
        <div class="ai-review-head"><b>✦ Pojasnilo: ${esc(res.name)}</b><span class="muted">vir: lokalno</span></div>
        <div class="ai-answer">${esc(localText)}</div>
      </div>`;
    }
    renderInlineExplain(btn, res, localText, 'lokalno', note);
    if (btn && btn.scrollIntoView) btn.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (target) {
    target.innerHTML = `<div class="empty-box" role="status" aria-live="polite">AI pojasnjuje: <b>${esc(res.name)}</b> (največ 5 s) …</div>`;
  }
  renderInlineExplain(btn, res, `AI pojasnjuje »${res.name}« (največ 5 s) …`, 'čakam AI');
  try {
    const r = await aiComplete('explain',
      `Kontrola: ${res.name}\nStatus: ${res.status}\nUgotovitev: ${res.detail}\nPriporočeni ukrep: ${res.fix || '—'}`,
      { json: false });
    if (target) {
      target.innerHTML = `
        <div class="ai-review" role="status" aria-live="polite">
          <div class="ai-review-head"><b>✦ AI pojasnilo: ${esc(res.name)}</b><span class="muted">vir: ${esc(r.source)}</span></div>
          <div class="ai-answer">${esc(r.text)}</div>
          <p class="hint">Pošljite vprašanja naprej v <b>SOMA pomočniku</b> ali popravite parameter z ukrepom kontrole.</p>
        </div>`;
    }
    renderInlineExplain(btn, res, r.text, r.source);
  } catch (e) {
    const why = (e && e.message) ? String(e.message) : 'neznana napaka';
    const note = `AI ni dosegljiv (${why}) — prikazano je lokalno pojasnilo iz kontrole.`;
    if (target) {
      target.innerHTML = `<div class="ai-review" role="alert">
        <div class="warn-box" style="margin-bottom:6px;font-size:12px">⚠ ${esc(note)}</div>
        <div class="ai-review-head"><b>✦ Pojasnilo: ${esc(res.name)}</b><span class="muted">vir: lokalno</span></div>
        <div class="ai-answer">${esc(localText)}</div>
      </div>`;
    }
    renderInlineExplain(btn, res, localText, 'lokalno', note);
  }
}

// ---- 3) AI besedilo za stranko ----
export async function aiCustomerText() {
  const box = el('share-ai-box');
  if (!cloudEnabled()) {
    toast('Vklopite AI (izbirnik v SOMA pomočniku) za besedilo stranki');
    if (box) {
      box.innerHTML = `<div class="ai-review" role="status" aria-live="polite">
        <div class="warn-box" style="margin-bottom:6px;font-size:12px">⚠ AI je trenutno izklopljen — vklopite ga v SOMA pomočniku.</div>
        <div class="ai-review-head"><b>✦ Lokalni osnutek za stranko</b><span class="muted">vir: lokalno</span></div>
        <textarea id="ai-customer-text" rows="5" style="width:100%">Spoštovani,\n\npošiljamo povzetek izračuna za vaš WPC projekt. Po potrebi nas kontaktirajte za potrditev mer na terenu.\n\nLep pozdrav,\nRoksal d.o.o.</textarea>
      </div>`;
      if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
    }
    return;
  }
  if (box) {
    box.innerHTML = '<div class="empty-box" role="status" aria-live="polite">Pripravljam besedilo za stranko (največ 5 s) …</div>';
    if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  }
  try {
    const r = await aiComplete('customer', projectFacts(), { json: false });
    if (box) {
      box.innerHTML = `
        <div class="ai-review" role="status" aria-live="polite">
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
    const why = (e && e.message) ? String(e.message) : 'neznana napaka';
    if (box) {
      box.innerHTML = `<div class="ai-review" role="alert">
        <div class="warn-box" style="margin-bottom:6px;font-size:12px">⚠ AI besedilo ni uspelo (${esc(why)}) — pripravljen je kratek lokalni osnutek.</div>
        <textarea id="ai-customer-text" rows="5" style="width:100%">Spoštovani,\n\npošiljamo povzetek izračuna za vaš WPC projekt. Po potrebi nas kontaktirajte za potrditev mer na terenu.\n\nLep pozdrav,\nRoksal d.o.o.</textarea>
      </div>`;
    }
  }
}

// ---- zagon: delegirani gumbi (deluje tudi po ponovnem izrisu) ----
export function initAiExtras() {
  if (typeof document === 'undefined' || _extrasBound) return;
  _extrasBound = true;
  document.addEventListener('click', (ev) => {
    const target = ev.target && ev.target.closest ? ev.target : null;
    if (!target) return;
    if (target.closest('#btn-ai-review')) {
      aiReview().catch((e) => toast('Napaka pri pregledu: ' + (e?.message || 'neznano')));
      return;
    }
    if (target.closest('#ex-ai-text')) {
      aiCustomerText().catch((e) => toast('Napaka pri pripravi besedila: ' + (e?.message || 'neznano')));
      return;
    }
    const b = target.closest('[data-ai-explain]');
    if (b) {
      aiExplain(b.dataset.aiExplain, b).catch((e) => toast('Napaka pri pojasnilu: ' + (e?.message || 'neznano')));
    }
  });
}
