// ROKSAL Help Center (v1) — structured, searchable, contextual.
// Content is loaded from docs/help/sl/ (separate from code). Offline-capable via SW cache.
import { t } from './i18n.js';

const MANIFEST_URL = '/docs/help/sl/manifest.json';
const ARTICLE_URL = (id) => `/docs/help/sl/articles/${encodeURIComponent(id)}.json`;

let _manifest = null;
let _manifestPromise = null;
const _articleCache = new Map();
let _activeId = null;
let _activeCategory = 'all';
let _search = '';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function loadManifest() {
  if (_manifest) return _manifest;
  if (_manifestPromise) return _manifestPromise;
  _manifestPromise = fetch(MANIFEST_URL, { cache: 'no-store' }).then(r => {
    if (!r.ok) throw new Error('help manifest ' + r.status);
    return r.json();
  }).then(data => { _manifest = data; return data; }).catch(err => {
    console.warn('[help] manifest load failed', err);
    _manifestPromise = null;
    throw err;
  });
  return _manifestPromise;
}

async function loadArticle(id) {
  if (_articleCache.has(id)) return _articleCache.get(id);
  const p = fetch(ARTICLE_URL(id), { cache: 'no-store' }).then(r => {
    if (!r.ok) throw new Error('help article ' + id + ' ' + r.status);
    return r.json();
  }).then(data => { _articleCache.set(id, data); return data; }).catch(err => {
    _articleCache.delete(id);
    throw err;
  });
  _articleCache.set(id, p);
  return p;
}

function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function articleMatches(a, q) {
  if (!q) return true;
  const hay = normalize([a.title, a.summary, ...(a.keywords||[]), ...(a.modules||[])].join(' '));
  return q.split(/\s+/).filter(Boolean).every(tok => hay.includes(tok));
}

function categoryTitle(manifest, id) {
  const c = (manifest.categories || []).find(x => x.id === id);
  return c ? c.title : id;
}

function statusBadge(status) {
  if (status === 'planned') return '<span class="help-badge planned">Načrtovano</span>';
  if (status === 'changed') return '<span class="help-badge changed">Posodobljeno</span>';
  return '<span class="help-badge available">Na voljo</span>';
}

function renderNav(manifest) {
  const cats = manifest.categories || [];
  const counts = {};
  for (const a of (manifest.articles||[])) counts[a.category] = (counts[a.category]||0)+1;
  const active = _activeCategory;
  const allCount = (manifest.articles||[]).length;
  return `
    <button type="button" class="help-cat ${active==='all'?'active':''}" data-help-cat="all">
      <span>Vse teme</span><small>${allCount}</small>
    </button>
    ${cats.map(c => `
      <button type="button" class="help-cat ${active===c.id?'active':''}" data-help-cat="${esc(c.id)}">
        <span>${esc(c.title)}</span><small>${counts[c.id]||0}</small>
      </button>`).join('')}
  `;
}

function renderList(manifest) {
  const q = normalize(_search);
  const items = (manifest.articles || []).filter(a => {
    if (_activeCategory !== 'all' && a.category !== _activeCategory) return false;
    return articleMatches(a, q);
  });
  if (!items.length) {
    return `<div class="help-empty">
      <b>Ni zadetkov</b>
      <p>Poskusite drug izraz (npr. “mera”, “vrata”, “PDF”, “razmik stebrov”, “prijava”).</p>
    </div>`;
  }
  return items.map(a => `
    <button type="button" class="help-article-item ${_activeId===a.id?'active':''}" data-help-article="${esc(a.id)}">
      <div class="help-article-item-top">
        <strong>${esc(a.title)}</strong>
        ${statusBadge(a.status)}
      </div>
      <p>${esc(a.summary || '')}</p>
      <span class="help-article-meta">${esc(categoryTitle(manifest, a.category))}</span>
    </button>`).join('');
}

function renderSection(sec) {
  const steps = Array.isArray(sec.steps) && sec.steps.length
    ? `<ol class="help-steps-list">${sec.steps.map(s => `<li>${inlineMd(esc(s))}</li>`).join('')}</ol>` : '';
  const body = Array.isArray(sec.body) && sec.body.length
    ? sec.body.map(p => `<p>${inlineMd(esc(p))}</p>`).join('') : (sec.body ? `<p>${inlineMd(esc(sec.body))}</p>` : '');
  const tips = Array.isArray(sec.tips) && sec.tips.length
    ? `<div class="help-callout tip"><b>Namig</b><ul>${sec.tips.map(tip => `<li>${inlineMd(esc(tip))}</li>`).join('')}</ul></div>` : '';
  const warn = sec.warning ? `<div class="help-callout warn"><b>Pomembno</b><p>${inlineMd(esc(sec.warning))}</p></div>` : '';
  const img = sec.image ? `<figure class="help-figure"><img src="${esc(sec.image)}" alt="${esc(sec.title||'Diagram')}" loading="lazy"></figure>` : '';
  return `
    <section class="help-section">
      ${sec.title ? `<h4>${esc(sec.title)}</h4>` : ''}
      ${body}
      ${steps}
      ${img}
      ${tips}
      ${warn}
    </section>`;
}

function inlineMd(s) {
  // very small safe formatter over already-escaped text: **bold**, `code`
  return s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function renderArticleShell(manifest, article) {
  const related = (article.related || []).map(id => {
    const a = (manifest.articles||[]).find(x => x.id === id);
    return a ? {id:a.id, title:a.title} : null;
  }).filter(Boolean);
  return `
    <div class="help-article">
      <div class="help-article-header">
        <button type="button" class="btn small help-back" id="help-back-to-list">← Vse teme</button>
        <div class="help-article-meta-row">
          <span class="help-article-meta">${esc(categoryTitle(manifest, article.category))}</span>
          ${statusBadge(article.status)}
        </div>
        <h3>${esc(article.title)}</h3>
        <p class="help-article-summary">${esc(article.summary || '')}</p>
      </div>
      <div class="help-article-body">
        ${(article.sections || []).map(renderSection).join('')}
        ${related.length ? `
          <div class="help-related">
            <b>Povezano</b>
            <div class="help-related-links">
              ${related.map(r => `<button type="button" class="help-related-link" data-help-article="${esc(r.id)}">${esc(r.title)}</button>`).join('')}
            </div>
          </div>` : ''}
        <div class="help-article-footer">
          <span class="muted">Posodobljeno: ${esc(article.updated || manifest.version || '')}</span>
          <span class="muted">ROKSAL Pomoč · vsebina ločena od kode</span>
        </div>
      </div>
    </div>`;
}

function renderArticleLoading(title) {
  return `<div class="help-article"><div class="help-article-header"><h3>${esc(title||'Nalaganje ...')}</h3><p class="muted">Nalaganje navodila ...</p></div></div>`;
}

function renderArticleError(id, err) {
  return `<div class="help-article"><div class="help-article-header"><h3>Navodilo ni na voljo</h3>
    <p class="muted">Članka (${esc(id)}) ni bilo mogoče naložiti. Preverite povezavo ali poskusite znova.</p>
    <p class="muted" style="font-size:12px">${esc(err?.message||err||'')}</p>
    <button type="button" class="btn small" id="help-retry-article" data-help-article="${esc(id)}">Poskusi znova</button>
  </div></div>`;
}

async function render() {
  const navEl = document.getElementById('help-nav');
  const listEl = document.getElementById('help-list');
  const detailEl = document.getElementById('help-detail');
  const statEl = document.getElementById('help-search-stat');
  if (!navEl || !listEl || !detailEl) return;
  let manifest;
  try {
    manifest = await loadManifest();
  } catch (err) {
    navEl.innerHTML = '';
    listEl.innerHTML = `<div class="help-empty"><b>Pomoči ni mogoče naložiti</b><p>${esc(err?.message||err)}</p></div>`;
    detailEl.innerHTML = '';
    return;
  }

  navEl.innerHTML = renderNav(manifest);
  listEl.innerHTML = renderList(manifest);
  const q = normalize(_search);
  const count = (manifest.articles||[]).filter(a => (_activeCategory==='all'||a.category===_activeCategory) && articleMatches(a,q)).length;
  if (statEl) statEl.textContent = q ? `Zadetkov: ${count}` : `${(manifest.articles||[]).length} tem`;

  if (_activeId) {
    const meta = (manifest.articles||[]).find(a => a.id === _activeId);
    detailEl.innerHTML = renderArticleLoading(meta?.title || _activeId);
    try {
      const article = await loadArticle(_activeId);
      // stale render guard
      if (_activeId !== article.id) return;
      detailEl.innerHTML = renderArticleShell(manifest, article);
    } catch (err) {
      detailEl.innerHTML = renderArticleError(_activeId, err);
    }
  } else {
    detailEl.innerHTML = `
      <div class="help-article help-home">
        <div class="help-article-header">
          <div class="help-article-meta-row"><span class="help-article-meta">ROKSAL Center za pomoč</span></div>
          <h3>Kako lahko pomagam?</h3>
          <p class="help-article-summary">Izberite temo levo ali uporabite iskanje. Pri poljih v aplikaciji poiščite ikono <b>?</b> za kontekstno pomoč.</p>
        </div>
        <div class="help-home-grid">
          ${(manifest.categories||[]).map(c => `
            <button type="button" class="help-home-card" data-help-cat="${esc(c.id)}">
              <strong>${esc(c.title)}</strong>
              <span>${esc(c.desc||'')}</span>
            </button>`).join('')}
        </div>
        <div class="help-section" style="margin-top:18px">
          <h4>Vodeni vodiči (korak za korakom)</h4>
          <p>Interaktivni vodiči te vodijo po pravih kontrolah v aplikaciji. Lahko jih preskočiš, ustaviš ali znova zaženeš.</p>
          <div id="help-tutorials" class="help-tutorials"><p class="muted">Nalaganje vodičev ...</p></div>
        </div>
        <div class="help-callout tip" style="margin-top:14px">
          <b>Hitri primeri iskanja</b>
          <ul>
            <li>“kako izmerim višino ograje”</li>
            <li>“razmik stebrov”</li>
            <li>“dodaj vrata”</li>
            <li>“izvozi PDF”</li>
            <li>“prijava monter”</li>
          </ul>
        </div>
        <div class="help-section" style="margin-top:18px">
          <h4>Novosti in povratne informacije</h4>
          <p>Program in navodila se posodabljajo po različicah. Če nekaj ne deluje ali manjka, nam to sporočite.</p>
          <div class="help-related-links">
            <button type="button" class="help-related-link" data-help-article="updates-feedback">Kaj je novega / različica</button>
            <button type="button" class="help-related-link" data-help-article="faq">FAQ – pogosta vprašanja</button>
            <a class="help-related-link" href="mailto:info@roksal.com?subject=ROKSAL%20Pomo%C4%8D%20-%20povratna%20informacija&body=Opi%C5%A1ite%20te%C5%BEavo%20ali%20predlog%3A%0A%0AKaj%20ste%20%C5%BEeleli%20narediti%3A%0AKje%20se%20je%20zgodilo%20(zaslon%2Fpolje)%3A%0AKoda%20projekta%2FPOV%20(%C4%8De%20obstaja)%3A%0A">Prijavi težavo / predlog</a>
          </div>
          <p class="muted" style="margin-top:10px;font-size:12px">Za tehnično podporo lahko priložite tudi “Poročilo o napakah” iz spodnjega gumba.</p>
        </div>
      </div>`;
    renderTutorialCards();
  }
}

export async function openHelpCenter(options = {}) {
  const modal = document.getElementById('modal-help');
  if (!modal) return;
  if (options.category) _activeCategory = options.category;
  if (options.articleId) _activeId = options.articleId;
  if (typeof options.search === 'string') {
    _search = options.search;
    const inp = document.getElementById('help-search');
    if (inp) inp.value = _search;
  }
  modal.classList.add('open');
  await render();
  // focus search when opening generally
  if (!options.articleId) {
    const inp = document.getElementById('help-search');
    if (inp) try { inp.focus({ preventScroll: true }); } catch {}
  }
}

export async function openHelp(articleId) {
  if (!articleId) return openHelpCenter();
  await openHelpCenter({ articleId });
}

async function renderTutorialCards(){
  const host = document.getElementById('help-tutorials');
  if (!host) return;
  try {
    const res = await fetch('/docs/help/sl/tutorials.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('tutorials ' + res.status);
    const data = await res.json();
    const items = data.tutorials || [];
    host.innerHTML = items.map(t => {
      let prog = null;
      try { prog = (JSON.parse(localStorage.getItem('roksal:tutorial:v1')||'{}')||{})[t.id] || null; } catch {}
      const status = prog?.status === 'completed' ? 'Zaključeno' : (prog?.status === 'paused' || prog?.status === 'in_progress' ? 'Nadaljuj' : 'Začni');
      return `
        <div class="help-tutorial-card">
          <div class="help-tutorial-card-main">
            <strong>${esc(t.title)}</strong>
            <p>${esc(t.summary || '')}</p>
            <span class="help-article-meta">${esc(t.estMinutes ? `~${t.estMinutes} min` : '')}${t.audience ? ` · ${esc(t.audience)}` : ''}</span>
          </div>
          <div class="help-tutorial-actions">
            <button type="button" class="btn small primary" data-start-tutorial="${esc(t.id)}">${status}</button>
            <button type="button" class="btn small" data-restart-tutorial="${esc(t.id)}">Znova</button>
          </div>
        </div>`;
    }).join('') || '<p class="muted">Vodiči še niso na voljo.</p>';
  } catch (err) {
    host.innerHTML = `<p class="muted">Vodičev ni bilo mogoče naložiti (${esc(err?.message || err)}).</p>`;
  }
}

function closeHelp() {
  const modal = document.getElementById('modal-help');
  if (modal) modal.classList.remove('open');
}

function bindHelpUI() {
  const modal = document.getElementById('modal-help');
  if (!modal || modal.dataset.helpBound === '1') return;
  modal.dataset.helpBound = '1';

  modal.addEventListener('click', (e) => {
    const t = e.target;
    const el = (t && t.nodeType === 1) ? t : (t && t.parentElement ? t.parentElement : null);
    if (!el || typeof el.closest !== 'function') return;
    const catBtn = el.closest('[data-help-cat]');
    if (catBtn) {
      _activeCategory = catBtn.getAttribute('data-help-cat') || 'all';
      _activeId = null;
      render();
      return;
    }
    const artBtn = el.closest('[data-help-article]');
    if (artBtn) {
      _activeId = artBtn.getAttribute('data-help-article') || null;
      render();
      return;
    }
    const startTut = el.closest('[data-start-tutorial]');
    if (startTut) {
      const id = startTut.getAttribute('data-start-tutorial');
      if (id) {
        closeHelp();
        const run = () => window.__ROKSAL_START_TUTORIAL__ && window.__ROKSAL_START_TUTORIAL__(id);
        if (window.__ROKSAL_START_TUTORIAL__) run();
        else import('./tutorials.js').then(m => { m.initTutorials(); run(); }).catch(console.warn);
      }
      return;
    }
    const restartTut = el.closest('[data-restart-tutorial]');
    if (restartTut) {
      const id = restartTut.getAttribute('data-restart-tutorial');
      if (id) {
        closeHelp();
        const run = () => window.__ROKSAL_START_TUTORIAL__ && window.__ROKSAL_START_TUTORIAL__(id, { restart: true });
        if (window.__ROKSAL_START_TUTORIAL__) run();
        else import('./tutorials.js').then(m => { m.initTutorials(); run(); }).catch(console.warn);
      }
      return;
    }
    const back = el.closest('#help-back-to-list');
    if (back) { _activeId = null; render(); return; }
    const retry = el.closest('#help-retry-article');
    if (retry) { _activeId = retry.getAttribute('data-help-article') || _activeId; _articleCache.delete(_activeId); render(); return; }
    if (el.closest('#help-close') || t === modal) { closeHelp(); return; }
  });

  const search = document.getElementById('help-search');
  if (search) {
    search.addEventListener('input', () => {
      _search = search.value || '';
      // keep active article but filter list; if searching, don't force-clear article
      render();
    });
  }

  // Contextual help triggers anywhere in the app: elements with data-help-id
  document.addEventListener('click', (e) => {
    const t = e.target;
    const el = (t && t.nodeType === 1) ? t : (t && t.parentElement ? t.parentElement : null);
    if (!el || typeof el.closest !== 'function') return;
    const trigger = el.closest('[data-help-id]');
    if (!trigger) return;
    // allow normal links/buttons that are not help triggers
    const id = trigger.getAttribute('data-help-id');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    openHelp(id);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) closeHelp();
  });
}

export function initHelp() {
  bindHelpUI();
  // expose for inline handlers rendered by string templates (portals)
  if (typeof window !== 'undefined') {
    window.__ROKSAL_OPEN_HELP__ = (id) => { openHelp(id).catch(console.warn); };
    window.__ROKSAL_OPEN_HELP_CENTER__ = (opts) => { openHelpCenter(opts || {}).catch(console.warn); };
  }
}
