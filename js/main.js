// Roksal WPC Studio – zagon in vezava vmesnika.
import {
  state, bus, newState, setState, loadLocal, saveLocal, exportJSON, importJSON,
  undo, redo, commit, pushUndo, activeView, layerById, findEntity, findDim, entityLength,
  fmtM, PROFILES, profileById,
} from './state.js';
import { initEditor, requestRender, fitView, getSelection, setSelection, clearSelection, getSnapSettings, setToolHandlers } from './editor.js';
import { initTools, setTool, getTool, handleCommand, getDrawState } from './tools.js';
import { initMeasure, toast, downloadCSV, renderMeasTable } from './measure.js';
import { initPhoto } from './photo.js';
import { initFence } from './wpcfence.js';
import { initDeck, buildDemo } from './deck.js';
import { initStairs } from './stairs.js';
import { initFacade } from './facade.js';
import { initModel3D } from './model3d.js';
import { initWorkshop } from './workshop.js';
import { initDokumentacija } from './dokumentacija.js';
import { initKontrola, refreshKontrola } from './kontrola.js';
import { initPisarna, refreshPisarna } from './pisarna.js';
import { refreshModel3D } from './model3d.js';
import { refreshWorkshop } from './workshop.js';
import { refreshDocs } from './dokumentacija.js';
import { initVersions } from './versions.js';
import { initPalette } from './palette.js';
import { initQuickActions } from './quickactions.js';
import { initTemplates } from './templates.js';
import { initVariants } from './variants.js';
import { initWizard } from './wizard.js';
import { initSync } from './sync.js';
import { initShare } from './share.js';
import { initCopilot } from './copilot.js';
import { initContextMenu } from './contextmenu.js';
import { initTour } from './tour.js';
import { initKpis } from './kpis.js';
import { initOperations } from './operations.js';
import { initSymbols } from './symbols.js';
import { viewSVG } from './share.js';
import { genPreviewSVG } from './draw.js';
import { initProjects } from './projects.js';
import { initAiExtras } from './aiextras.js';
import { initVoice } from './voice.js';
import { initSettings, cycleTheme, playSound } from './settings.js';
import { initExport } from './export.js';
import { phaseStatus } from './pisarna.js';
import { runChecks } from './kontrola.js';
import { computeOffer } from './pisarna.js';
import { computeCut } from './output.js';
import { initOutput, refreshOutputs, printElement, computeBOM } from './output.js';
import { dimText, dimValue, applyDimEdit } from './dims.js';
import { round, parseLen, dist } from './geometry.js';

function el(id) { return document.getElementById(id); }

// enotna družina ikon (SVG namesto znakov iz pisave ▼◐⚙➤○●🔒)
const IC = {
  go: '<svg class="ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  done: '<svg class="ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg>',
  cur: '<svg class="ic" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="currentColor"/></svg>',
  todo: '<svg class="ic" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="5"/></svg>',
  lock: '<svg class="ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  unlock: '<svg class="ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7-2.6"/></svg>',
};

function boot() {
  initEditor(el('cad-canvas'));
  initTools();
  initMeasure();
  initPhoto();
  initFence();
  initDeck();
  initStairs();
  initFacade();
  initModel3D();
  initWorkshop();
  initDokumentacija();
  initKontrola();
  initPisarna();
  initVersions();
  initExport();
  initOutput();
  initPalette();
  initQuickActions();
  initTemplates();
  initVariants();
  initSync();
  initShare();
  initCopilot();
  initContextMenu();
  initTour();
  initKpis();
  initOperations();
  initSymbols();
  initProjects();
  initAiExtras();
  initVoice();
  initSettings();
  wirePWA();
  wireDragDrop();
  wireTabs();
  wireTopbar();
  wireFlowStrip();
  updateValueBadge();
  enhanceSwatches();
  bus.on('change', () => { clearTimeout(updateValueBadge._t); updateValueBadge._t = setTimeout(updateValueBadge, 250); });
  wireHud();
  enhanceFormInputs();
  enhanceSliders();
  enhanceTips();
  enhanceTables();
  bus.on('change', () => { clearTimeout(wireFlowStrip._t); wireFlowStrip._t = setTimeout(renderFlow, 300); });
  bus.on('change', () => { clearTimeout(enhanceTables._t); enhanceTables._t = setTimeout(() => { enhanceTables(); enhanceTips(); }, 250); });
  bus.on('storage-full', () => toast('Pomnilnik brskalnika je poln – delo ostane v tekoči seji. Projekt izvozite (ZIP/JSON) ali odstranite stare projekte.'));
  wireEditorPanels();
  wireModals();
  wireShortcuts();
  wireKeysHelp();
  wireContextBar();
  el('btn-customer')?.addEventListener('click', () => {
    renderCustomerView();
    el('customer-view').hidden = false;
  });
  el('cv-close')?.addEventListener('click', () => { el('customer-view').hidden = true; });
  document.addEventListener('click', (ev) => {
    const gen = ev.target.closest && ev.target.closest('#wf-generate, #d-generate, #s-generate, #fa-generate');
    if (gen) flashSuccess(gen);
  });
  syncTopbarHeight();
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncTopbarHeight);
    setTimeout(syncTopbarHeight, 300);
  }
  initWizard();

  // prvi zagon: naloži demo projekt (ograja + terasa)
  if (!loadLocal()) {
    buildDemo();
    setTimeout(() => toast('Naložen demo projekt: WPC ograja + terasa. Raziščite zavihke 1–4.'), 400);
  }
  // prva izkušnja: pozdravni zaslon (enkrat na napravo, ponovno prek pomoči)
  import('./welcome.js').then(({ initWelcome }) => initWelcome()).catch(() => { /* tiho */ });
  // fotovizualizacija: postavitev konstrukcije na fotografijo (vzorec Betafence)
  import('./photoview.js').then(({ initPhotoView }) => initPhotoView()).catch(() => { /* tiho */ });
  // arhivski PDF tehničnih risb (prava datoteka, ne tisk prek brskalnika)
  import('./pdfexport.js').then(({ initPdfExport }) => initPdfExport()).catch(() => { /* tiho */ });
  // varnostne kopije (IndexedDB + rezerva) – zaščita pred izgubo projekta
  import('./backup.js').then((B) => { B.initBackup(); if (typeof B.initBackupUI === 'function') B.initBackupUI(); }).catch(() => { /* tiho */ });
  // prilagoditev vrstice: presežek kontrol se zloži v meni „⋯“ (nič odrezanega)
  initTopbarFit();
  // i18n: jezik vmesnika (sl/en) z obstojem v localStorage
  import('./i18n.js').then((L) => {
    L.applyI18n();
    const sel = el('set-lang');
    if (sel) {
      sel.value = L.getLang();
      sel.addEventListener('change', () => {
        L.setLang(sel.value);
        L.applyI18n();
        toast(L.getLang() === 'en' ? 'Interface language: English' : 'Jezik vmesnika: slovenščina');
      });
    }
  }).catch(() => { /* tiho */ });
  // platno se po generiranju prilega risbi (fit-to-extents)
  window.addEventListener('roksal-fit', () => {
    import('./editor.js').then((m) => { if (m.fitView) m.fitView(); }).catch(() => { /* tiho */ });
  });
  // tipkovnica v menijih (WAI-ARIA): Esc zapre, puščici premikajo po vnosih
  document.addEventListener('keydown', (ev) => {
    const open = document.querySelector('details.tb-menu[open]');
    if (!open) return;
    if (ev.key === 'Escape') {
      open.removeAttribute('open');
      open.querySelector('summary')?.focus();
      ev.preventDefault();
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const items = [...open.querySelectorAll('button,[role="menuitem"],a')];
      if (!items.length) return;
      const idx = items.findIndex(n => n === document.activeElement);
      const next = ev.key === 'ArrowDown' ? (idx + 1) % items.length : (idx <= 0 ? items.length - 1 : idx - 1);
      items[next].focus();
      ev.preventDefault();
    }
  }, true);
  // sprostitev težkih vsebin ob zapustitvi zavihka (DOM ne raste v neskončnost)
  const releaseHeavy = () => {
    const active = document.querySelector('.osub-page.active');
    for (const id of ['doc-pages', 'ws-labels']) {
      const h = el(id);
      if (h && !(active && active.contains(h)) && h.children.length > 3) {
        h.innerHTML = '<p class="muted">Vsebina se naloži ob ponovnem odprtju zavihka.</p>';
      }
    }
  };
  document.addEventListener('click', (ev) => {
    if (ev.target && ev.target.closest && ev.target.closest('.osub, .tab-btn')) setTimeout(releaseHeavy, 350);
  }, true);
  el('doc-panel')?.addEventListener('click', (ev) => {
    if (ev.target && ev.target.closest && ev.target.closest('[data-o="ws"]')) {
      setTimeout(() => { import('./workshop.js').then((w) => w.refreshWorkshop && w.refreshWorkshop()).catch(() => {}); }, 80);
    }
  });
  // dostopnost + stalni kazalec poti (modul › korak) v naslovu zavihka
  initA11yPolish();
  // zajem napak (lokalni dnevnik + prenos poročila za podporo)
  import('./errors.js').then((E) => {
    E.initErrorLog();
    document.getElementById('btn-errlog')?.addEventListener('click', () => E.downloadErrorReport());
  }).catch(() => { /* tiho */ });
  // pravno obvestilo (pogoji uporabe, politika zasebnosti)
  document.getElementById('btn-pravno')?.addEventListener('click', () => document.getElementById('modal-pravno')?.classList.add('open'));
  document.getElementById('pravno-close')?.addEventListener('click', () => document.getElementById('modal-pravno')?.classList.remove('open'));
  // aktivni pogled: prvi zapolnjeni (generatorji ustvarijo svoje poglede)
  const curView = state.views.find(v => v.id === state.activeView);
  if (!curView || (!curView.entities.length && !curView.dims.length)) {
    const filled = state.views.find(v => v.entities.length > 0);
    if (filled) state.activeView = filled.id;
  }
  el('project-name').value = state.project.name || 'Nov projekt';
  el('unit-select').value = state.project.units || 'mm';
  renderLayers();
  renderPropPanel();
  renderDimList();
  requestRender();
  setTimeout(() => fitView(), 200);
}

// ---------------- odpiranje z vlečenjem (drag & drop) ----------------
function wireDragDrop() {
  const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
  document.addEventListener('dragover', stop);
  document.addEventListener('drop', (ev) => {
    stop(ev);
    const f = ev.dataTransfer?.files?.[0];
    if (!f) return;
    const name = f.name.toLowerCase();
    const rd = new FileReader();
    rd.onload = () => {
      try {
        if (name.endsWith('.json')) {
          importJSON(String(rd.result));
          el('project-name').value = state.project.name || '';
          renderLayers(); renderPropPanel(); renderDimList();
          fitView();
          refreshOutputs();
          toast('Projekt naložen z vlečenjem: ' + f.name);
        } else if (name.endsWith('.dxf')) {
          import('./export.js').then(({ importDXFText }) => {
            const n = importDXFText(String(rd.result));
            requestRender();
            toast(`Uvožen DXF: ${n} elementov v aktivni pogled`);
          });
        } else {
          toast('Podprti datoteki za vlečenje: .json (projekt) in .dxf (risba)');
        }
      } catch (e) { toast('Napaka pri nalaganju: ' + e.message); }
    };
    rd.readAsText(f);
  });
}

// ---------------- zavihki ----------------
function wireTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      const swap = () => {
        document.querySelectorAll('.tab-page').forEach(p => p.classList.remove('active'));
        el('tab-' + tab).classList.add('active');
      };
      if (document.startViewTransition && !document.body.classList.contains('motion-reduced')) {
        document.startViewTransition(swap);
      } else {
        swap();
      }
      if (btn.dataset.sub) {
        // glavne postavke SOMA odprejo ustrezno vrsto konstrukcije
        const sub = document.querySelector(`.bsub[data-b="${btn.dataset.sub}"]`);
        if (sub && !sub.classList.contains('active')) sub.click();
      }
      if (tab === 'draw') setTimeout(() => { requestRender(); }, 30);
      if (tab === 'out') refreshOutputs();
      if (tab === 'model') refreshModel3D();
      if (tab === 'office') refreshPisarna();
      if (tab === 'out') { refreshWorkshop(); refreshKontrola(); refreshDocs(); }
    });
  });
  const sub = (cls, attr, pageSel) => {
    document.querySelectorAll(cls).forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll(cls).forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const v = btn.dataset[attr];
        document.querySelectorAll(pageSel).forEach(p => p.classList.toggle('active', p.dataset[attr] === v));
        if (attr === 'o') refreshOutputs();
      });
    });
  };
  sub('.msub', 'm', '.msub-page');
  sub('.bsub', 'b', '.bsub-page');
  sub('.osub', 'o', '.osub-page');
}

// ---------------- vrhnja vrstica ----------------
function wireTopbar() {
  el('project-name').addEventListener('change', () => {
    state.project.name = el('project-name').value;
    commit();
    refreshOutputs();
  });
  el('unit-select').addEventListener('change', () => {
    state.project.units = el('unit-select').value;
    commit();
    refreshOutputs();
  });
  el('btn-new').addEventListener('click', () => {
    if (!confirm('Ustvarite nov projekt? Trenutna vsebina bo izgubljena (priporočamo izvoz JSON).')) return;
    setState(newState());
    el('project-name').value = state.project.name;
    renderLayers(); renderPropPanel(); renderDimList();
    fitView();
    toast('Nov projekt');
  });
  el('btn-demo').addEventListener('click', () => {
    buildDemo();
    renderLayers(); renderPropPanel(); renderDimList();
    fitView();
    refreshOutputs();
    toast('Demo projekt naložen');
  });
  el('btn-save').addEventListener('click', () => { saveLocal(); toast('Projekt shranjen v brskalnik'); });
  el('btn-export').addEventListener('click', () => {
    const blob = new Blob([exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (state.project.name || 'projekt').replace(/\s+/g, '-') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  el('btn-open').addEventListener('click', () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json';
    inp.onchange = () => {
      const f = inp.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          importJSON(String(rd.result));
          el('project-name').value = state.project.name || '';
          renderLayers(); renderPropPanel(); renderDimList();
          fitView();
          toast('Projekt naložen');
        } catch (e) { toast('Napaka pri nalaganju: ' + e.message); }
      };
      rd.readAsText(f);
    };
    inp.click();
  });
  el('btn-print').addEventListener('click', () => {
    const node = el('sheet-container');
    if (node) printElement(node, 'Tehnične risbe – ' + state.project.name);
  });
  el('btn-zoomfit')?.addEventListener('click', () => fitView());
  el('btn-undo')?.addEventListener('click', () => { undo(); renderPropPanel(); renderDimList(); });
  el('btn-redo')?.addEventListener('click', () => { redo(); renderPropPanel(); renderDimList(); });
  bus.on('cmd-undo', () => { undo(); renderPropPanel(); renderDimList(); });
  bus.on('cmd-redo', () => { redo(); renderPropPanel(); renderDimList(); });
}

// ---------------- ena opravilna vrstica: spustna menija namesto pasov ----------------
function wireContextBar() {
  const navList = el('nav-menu-list');
  const subList = el('sub-menu-list');
  const navLabel = el('nav-menu-label');
  const subLabel = el('sub-menu-label');
  const subMenu = el('sub-menu');
  if (!navList || !subList) return;
  const tabBtns = [...document.querySelectorAll('.nav-host .tab-btn')];
  const clean = (b) => (b.textContent || '').trim().replace(/\s+/g, ' ').replace(/^\d+\s*/, '');

  const buildNav = () => {
    const next = document.querySelector('#flow-strip .next-chip');
    navList.innerHTML =
      (next ? `<button class="tb-item tb-go" id="nav-menu-next" role="menuitem">${IC.go} ${next.textContent.trim().replace(/\s+/g, ' ')}</button><div class="tb-sep"></div>` : '') +
      tabBtns.map((b, i) => `<button class="tb-item ${b.classList.contains('active') ? 'on' : ''}" data-nav-idx="${i}" role="menuitem">${clean(b)}</button>`).join('');
    navList.querySelectorAll('[data-nav-idx]').forEach(x => x.addEventListener('click', () => {
      tabBtns[+x.dataset.navIdx]?.click();
      el('nav-menu')?.removeAttribute('open');
    }));
    el('nav-menu-next')?.addEventListener('click', () => {
      document.querySelector('#flow-strip .next-chip')?.click();
      el('nav-menu')?.removeAttribute('open');
    });
    const active = tabBtns.find(b => b.classList.contains('active'));
    if (navLabel && active) navLabel.textContent = clean(active).split('·')[0].trim();
  };

  const buildSub = () => {
    const page = document.querySelector('.tab-page.active');
    const btns = page ? [...page.querySelectorAll('.msub, .bsub, .osub')] : [];
    if (!btns.length) { if (subMenu) subMenu.style.display = 'none'; return; }
    if (subMenu) subMenu.style.display = '';
    subList.innerHTML = btns.map((b, i) => `<button class="tb-item ${b.classList.contains('active') ? 'on' : ''}" data-sub-idx="${i}" role="menuitem">${clean(b)}</button>`).join('');
    subList.querySelectorAll('[data-sub-idx]').forEach(x => x.addEventListener('click', () => {
      btns[+x.dataset.subIdx]?.click();
      el('sub-menu')?.removeAttribute('open');
      setTimeout(buildSub, 40);
    }));
    const active = btns.find(b => b.classList.contains('active'));
    if (subLabel) subLabel.textContent = active ? clean(active).split('·')[0].trim() : 'Vsebina';
  };

  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => {
    setTimeout(() => { buildNav(); buildSub(); }, 35);
  }));
  document.addEventListener('click', (ev) => {
    if (ev.target.closest && ev.target.closest('.msub, .bsub, .osub')) setTimeout(buildSub, 35);
    // zapri odprta spustna menija ob kliku zunaj
    if (!(ev.target.closest && ev.target.closest('.tb-menu'))) {
      document.querySelectorAll('.tb-menu[open]').forEach(d => d.removeAttribute('open'));
    }
  });
  // meni toka dela: koraki s stanji iz skritega toka
  const flowMenu = el('flow-menu');
  const flowList = el('flow-menu-list');
  const flowLabel = el('flow-menu-label');
  const buildFlow = () => {
    if (!flowList) return;
    const steps = [...document.querySelectorAll('#flow-strip .flow-step')];
    const next = document.querySelector('#flow-strip .next-chip');
    flowList.innerHTML =
      (next ? `<button class="tb-item tb-go" id="flow-menu-next" role="menuitem">${IC.go} ${next.textContent.trim().replace(/\s+/g, ' ')}</button><div class="tb-sep"></div>` : '') +
      steps.map((s, i) => {
        const done = s.classList.contains('done');
        const cur = s.classList.contains('current');
        return `<button class="tb-item ${cur ? 'on' : ''}" data-flow-idx="${i}" role="menuitem">${done ? IC.done : cur ? IC.cur : IC.todo} ${s.textContent.trim().replace(/\s+/g, ' ')}</button>`;
      }).join('');
    flowList.querySelectorAll('[data-flow-idx]').forEach(x => x.addEventListener('click', () => {
      document.querySelectorAll('#flow-strip .flow-step')[+x.dataset.flowIdx]?.click();
      flowMenu?.removeAttribute('open');
    }));
    el('flow-menu-next')?.addEventListener('click', () => {
      document.querySelector('#flow-strip .next-chip')?.click();
      flowMenu?.removeAttribute('open');
    });
    const doneCount = steps.filter(s => s.classList.contains('done')).length;
    if (flowLabel && steps.length) flowLabel.textContent = `Naročilo ${Math.min(doneCount + 1, steps.length)}/${steps.length}`;
    flowLabel.title = 'Tok naročila: naročilo → meritve → konstrukcija → dokumentacija → kontrola (ločeno od korakov čarovnika v modulu)';
  };
  flowMenu?.addEventListener('toggle', () => { if (flowMenu.open) buildFlow(); });

  buildNav();
  buildSub();
  buildFlow();
  // strukturni pasovi so za vedno skriti (inline slog premaga tudi star predpomnjen CSS)
  document.querySelectorAll('.nav-host, .flow-host, .subtabs').forEach(n => {
    n.style.display = 'none';
    n.setAttribute('aria-hidden', 'true');
    n.setAttribute('hidden', '');
  });
}

// ---------------- pogled za stranko (poenostavljen 3-korakov prikaz) ----------------
function renderCustomerView() {
  const body = el('cv-body');
  if (!body) return;
  const p = state.project || {};
  el('cv-title').textContent = `${p.name || 'Projekt'} · ${p.number || ''} · rev. ${p.rev || 'A'}`;
  const KINDS = [['wpcfence', 'Ograja'], ['deck', 'Terasa'], ['stairs', 'Stopnice'], ['facade', 'Fasada']];
  const views = { wpcfence: 'wf-elev', deck: 'deck-plan', stairs: 'stair-side', facade: 'fac-elev' };
  let cards = '';
  for (const [kind, title] of KINDS) {
    const key = kind === 'wpcfence' ? 'wpcfence' : kind;
    const g = state.generators?.[key] || state.generators?.[kind];
    if (!g || !g.summary) continue;
    const v = state.views.find(v => v.id === views[kind]);
    const svg = v ? viewSVG(v) : '';
    const s = g.summary;
    const nums = [];
    if (s.length) nums.push(`dolžina ${Math.round(s.length)} mm`);
    if (s.height) nums.push(`višina ${Math.round(s.height)} mm`);
    if (s.area ?? s.areaM2) nums.push(`površina ${(s.area ?? s.areaM2).toFixed(1).replace('.', ',')} m²`);
    if (s.steps) nums.push(`${s.steps} stopenj`);
    if (s.posts) nums.push(`${s.posts} stebrov`);
    if (s.boardPieces) nums.push(`${s.boardPieces} kosov desk`);
    cards += `<div class="cv-card"><h3>${title}: ${escC(g.name || '')}</h3>
      <div class="cv-svg">${svg}</div>
      <div class="cv-nums">${nums.map(n => `<span>${n}</span>`).join('')}</div></div>`;
  }
  let offer = null;
  try { offer = computeOffer(); } catch (e) { /* tiho */ }
  body.innerHTML = `
    <div class="cv-steps"><span class="on">1 Predlog konstrukcij</span><span>→</span><span class="on">2 Ključne mere</span><span>→</span><span class="on">3 Okvirna vrednost</span></div>
    ${cards || '<div class="empty-box">Projekt še nima generiranih konstrukcij.</div>'}
    ${offer ? `<div class="cv-card cv-price"><h3>Okvirna vrednost materiala</h3>
      <div class="cv-total">${String(offer.total).replace('.', ',')} € <i>z DDV</i></div>
      <div class="cv-nums"><span>${offer.items.length} postavk</span><span>material in pritrditev</span><span>montaža po dogovoru</span></div></div>` : ''}`;
}
function escC(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// ---------------- lepljiva navigacija: sinhronizacija višine ----------------
function syncTopbarHeight() {
  const tb = document.querySelector('.topbar');
  if (tb) document.documentElement.style.setProperty('--topbar-h', tb.offsetHeight + 'px');
}

// ---------------- PWA: namestitev in delovanje brez povezave ----------------
function wirePWA() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try { navigator.serviceWorker.register('sw.js').catch(() => { /* okolje brez SW */ }); } catch (e) { /* tiho */ }
  let deferred = null;
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', (ev) => {
      ev.preventDefault();
      deferred = ev;
      const b = el('btn-install');
      if (b) b.hidden = false;
    });
  }
  el('btn-install')?.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    try { await deferred.userChoice; } catch (e) { /* tiho */ }
    deferred = null;
    const b = el('btn-install');
    if (b) b.hidden = true;
    toast('Aplikacija nameščena – deluje tudi brez povezave');
  });
}

// mikrointerakcija: kratek utrip uspeha na gumbih generiranja
function flashSuccess(btn, label = '✓ Generirano') {
  if (!btn || btn.dataset.flash) return;
  playSound('ok');
  btn.dataset.flash = '1';
  const old = btn.textContent;
  btn.classList.add('btn-success');
  btn.textContent = label;
  setTimeout(() => { btn.classList.remove('btn-success'); btn.textContent = old; delete btn.dataset.flash; }, 1300);
}

// ---------------- globalne tipkovne bližnjice ----------------
function wireShortcuts() {
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    const k = ev.key.toLowerCase();
    if (k === 's') {
      ev.preventDefault();
      saveLocal();
      toast('Projekt shranjen (Ctrl+S)');
    } else if (k === 'p') {
      ev.preventDefault();
      const node = el('sheet-container');
      if (node) printElement(node, 'Tehnične risbe – ' + state.project.name);
    }
  });
}

// ---------------- pomoč z bližnjicami (Shift+?) ----------------
function wireKeysHelp() {
  el('btn-keys')?.addEventListener('click', () => el('modal-keys')?.classList.add('open'));
  el('keys-close')?.addEventListener('click', () => el('modal-keys')?.classList.remove('open'));
  el('modal-keys')?.addEventListener('click', (ev) => {
    if (ev.target === el('modal-keys')) el('modal-keys')?.classList.remove('open');
  });
  document.addEventListener('keydown', (ev) => {
    const tag = ev.target && ev.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (ev.key === '?' && !typing) {
      ev.preventDefault();
      el('modal-keys')?.classList.toggle('open');
    }
    if (ev.key === 'Escape') el('modal-keys')?.classList.remove('open');
  });
}

// ---------------- editor paneli ----------------
function wireEditorPanels() {
  // pogledi (dinamični – generatorji dodajajo nove)
  const vs = el('view-select');
  const renderViewSelect = () => {
    const cur = state.activeView;
    vs.innerHTML = state.views.map(v => `<option value="${escC(v.id)}">${escC(v.name)}</option>`).join('');
    vs.value = state.views.some(v => v.id === cur) ? cur : state.views[0].id;
  };
  renderViewSelect();
  bus.on('change', renderViewSelect);
  bus.on('change', () => {
    // zastareli paneli se osvežijo ob preklopu zavihka
    if (el('tab-out')?.classList.contains('active')) refreshOutputs();
  });
  vs.addEventListener('change', () => {
    state.activeView = vs.value;
    commit();
    clearSelection();
    fitView();
    renderDimList();
  });

  // orodja
  document.querySelectorAll('.tool').forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  bus.on('tool', ({ tool }) => {
    document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  });

  // snap
  const snapMap = { 'snap-end': 'end', 'snap-mid': 'mid', 'snap-center': 'center', 'snap-inter': 'inter', 'snap-perp': 'perp', 'snap-grid': 'grid' };
  for (const [id, key] of Object.entries(snapMap)) {
    el(id)?.addEventListener('change', (ev) => { getSnapSettings()[key] = ev.target.checked; requestRender(); });
  }

  // ukazna vrstica
  const cmd = el('cmd-input');
  cmd?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const ok = handleCommand(cmd.value);
      if (!ok && cmd.value.trim()) toast('Neznan ukaz: ' + cmd.value.trim());
      cmd.value = '';
    } else if (ev.key === 'Escape') {
      cmd.value = '';
      cmd.blur();
    }
  });

  // status
  bus.on('cursor', ({ world }) => {
    const st = el('st-coord');
    if (st) st.textContent = `X: ${round(world.x, 1)}  Y: ${round(world.y, 1)}  [${state.project.units || 'mm'}]`;
  });
  bus.on('tool', ({ hint }) => { const h = el('st-hint'); if (h) h.textContent = hint || ''; });

  // izbira -> lastnosti
  bus.on('selection', () => { renderPropPanel(); });
  bus.on('dim-dblclick', (d) => editDimDialog(d));
  bus.on('change', () => { renderDimList(); });

  // dodaj sloj
  el('layer-add')?.addEventListener('click', () => {
    pushUndo();
    const id = 'l-' + Math.random().toString(36).slice(2, 7);
    state.layers.push({ id, name: 'Nov sloj', color: '#334155', visible: true, locked: false, width: 1.4 });
    commit();
    renderLayers();
    renderPropPanel();
  });
}

function renderLayers() {
  const host = el('layer-list');
  if (!host) return;
  host.innerHTML = state.layers.map(l => `
    <div class="layer-row ${l.visible ? '' : 'off'} ${l.locked ? 'locked' : ''}" data-layer="${l.id}">
      <input type="color" class="sw" value="${l.color}" data-color="${l.id}" title="barva" aria-label="Barva sloja ${l.name}">
      <input type="text" value="${l.name}" data-name="${l.id}" aria-label="Ime sloja">
      <button data-vis="${l.id}" title="vidnost" aria-label="Preklopi vidnost sloja ${l.name}" aria-pressed="${l.visible}">${l.visible ? '👁' : '—'}</button>
      <button data-lock="${l.id}" title="zaklep" aria-label="Preklopi zaklep sloja ${l.name}" aria-pressed="${l.locked}">${l.locked ? IC.lock : IC.unlock}</button>
      <button data-del="${l.id}" title="izbriši" aria-label="Izbriši sloj ${l.name}">×</button>
    </div>`).join('');
  host.querySelectorAll('[data-vis]').forEach(b => b.addEventListener('click', () => {
    const l = layerById(b.dataset.vis);
    if (l) { l.visible = !l.visible; commit(); renderLayers(); requestRender(); }
  }));
  host.querySelectorAll('[data-lock]').forEach(b => b.addEventListener('click', () => {
    const l = layerById(b.dataset.lock);
    if (l) { l.locked = !l.locked; commit(); renderLayers(); }
  }));
  host.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
    if (state.layers.length <= 1) return;
    if (!confirm('Izbrišem sloj in vse njegove elemente?')) return;
    pushUndo();
    const id = b.dataset.del;
    state.layers = state.layers.filter(l => l.id !== id);
    for (const v of state.views) {
      v.entities = v.entities.filter(e => e.layer !== id);
      v.dims = v.dims.filter(d => d.layer !== id);
    }
    commit();
    renderLayers();
  }));
  host.querySelectorAll('[data-name]').forEach(inp => inp.addEventListener('change', () => {
    const l = layerById(inp.dataset.name);
    if (l) { l.name = inp.value; commit(); }
  }));
  host.querySelectorAll('[data-color]').forEach(inp => inp.addEventListener('input', () => {
    const l = layerById(inp.dataset.color);
    if (l) { l.color = inp.value; requestRender(); }
    commit();
  }));
}

function renderPropPanel() {
  const host = el('prop-panel');
  if (!host) return;
  const ids = getSelection();
  if (!ids.length) {
    host.innerHTML = '<div class="empty-box">Izberite element v risbi.<br><span class="muted">Nasvet: kliknite element ali uporabite kontekstualni meni z desnim klikom.</span></div>';
    return;
  }
  const view = activeView();
  const e = findEntity(ids[0], view.id);
  if (!e) { host.innerHTML = '<div class="muted">Element ni najden.</div>'; return; }
  const compOptions = ['<option value="">— brez —</option>']
    .concat(PROFILES.map(p => `<option value="${p.id}" ${e.componentProfile === p.id ? 'selected' : ''}>${p.name}</option>`))
    .join('');
  host.innerHTML = `
    <div class="form">
      <label>Tip: <b>${e.type}</b> · dolžina: <b>${fmtM(entityLength(e))}</b></label>
      <label>Sloj
        <select id="prop-layer">${state.layers.map(l => `<option value="${l.id}" ${e.layer === l.id ? 'selected' : ''}>${l.name}</option>`).join('')}</select>
      </label>
      <label>Material / profil (za kosovnico)
        <select id="prop-comp">${compOptions}</select>
      </label>
      ${e.pts.slice(0, 8).map((p, i) => `
        <div class="row">
          <label class="grow">T${i + 1} x <input data-px="${i}" value="${round(p.x, 1)}"></label>
          <label class="grow">y <input data-py="${i}" value="${round(p.y, 1)}"></label>
        </div>`).join('')}
      ${e.type === 'circle' ? `<label>Radij <input id="prop-r" value="${round(e.r, 1)}"></label>` : ''}
      <div class="row">
        <button class="btn primary" id="prop-apply">Uporabi</button>
        <button class="btn danger" id="prop-delete">Izbriši</button>
      </div>
    </div>`;
  el('prop-apply')?.addEventListener('click', () => {
    pushUndo();
    e.layer = el('prop-layer').value;
    const prof = el('prop-comp').value;
    e.componentProfile = prof || null;
    if (prof) {
      // poveži z obstoječo komponento tega profila ali ustvari novo
      let comp = state.components.find(c => c.profileId === prof && !c.genKey);
      if (!comp) {
        const p = profileById(prof);
        comp = { id: 'c-' + Math.random().toString(36).slice(2, 8), name: p ? p.name : prof, profileId: prof, profileName: p ? p.name : prof, spec: p ? p.spec : '', mode: 'kos', unit: 'kos', stockLen: p ? p.stock : 5800, note: 'uporabniško' };
        state.components.push(comp);
      }
      e.componentId = comp.id;
    } else {
      e.componentId = null;
    }
    e.pts.forEach((p, i) => {
      const px = host.querySelector(`[data-px="${i}"]`);
      const py = host.querySelector(`[data-py="${i}"]`);
      if (px) { const v = parseLen(px.value); if (v != null) p.x = v; }
      if (py) { const v = parseLen(py.value); if (v != null) p.y = v; }
    });
    const pr = el('prop-r');
    if (pr) { const v = parseLen(pr.value); if (v != null) e.r = v; }
    commit();
    renderPropPanel();
    toast('Lastnosti posodobljene – kosovnica preračunana');
  });
  el('prop-delete')?.addEventListener('click', () => {
    pushUndo();
    const view2 = activeView();
    view2.entities = view2.entities.filter(x => x.id !== e.id);
    view2.dims = view2.dims.filter(d => !(d.refs || []).some(r => r && r.e === e.id));
    clearSelection();
    commit();
    renderPropPanel();
    renderDimList();
  });
}

function renderDimList() {
  const host = el('dim-list');
  if (!host) return;
  const view = activeView();
  if (!view.dims.length) {
    host.innerHTML = '<div class="empty-box">V tem pogledu ni kot.<br><span class="muted">Izberite orodje za koto (D, T, G, E) in označite točke.</span></div>';
    return;
  }
  host.innerHTML = view.dims.map((d, i) => `
    <div class="dim-row">
      <span>${i + 1}. ${dimText(d, view)}</span>
      <span>
        <button class="mini" data-dim-edit="${d.id}">uredi</button>
        <button class="mini danger" data-dim-del="${d.id}">×</button>
      </span>
    </div>`).join('');
  host.querySelectorAll('[data-dim-edit]').forEach(b => b.addEventListener('click', () => {
    const d = findDim(b.dataset.dimEdit);
    if (d) editDimDialog(d);
  }));
  host.querySelectorAll('[data-dim-del]').forEach(b => b.addEventListener('click', () => {
    pushUndo();
    view.dims = view.dims.filter(d => d.id !== b.dataset.dimDel);
    commit();
    renderDimList();
  }));
}

function editDimDialog(d) {
  const view = activeView();
  const cur = dimValue(d, view);
  const label = d.type === 'angle' ? 'kot (°)' : d.type === 'elev' ? 'višina (mm)' : 'nova vrednost (mm/cm/m)';
  const raw = prompt(`Spremeni koto – ${label}:`, d.type === 'angle' ? round(cur, 2) : round(cur, 1));
  if (raw == null) return;
  const v = d.type === 'angle' ? parseFloat(raw.replace(',', '.')) : parseLen(raw);
  if (v == null || !isFinite(v)) { toast('Neveljavna vrednost'); return; }
  if (applyDimEdit(d, v, view)) {
    commit();
    requestRender();
    renderDimList();
    renderPropPanel();
    toast('Geometrija prilagojeni koti – količine in kosovnica posodobljeni');
  }
}

// ---------------- modalna okna ----------------
function wireModals() {
  el('btn-theme')?.addEventListener('click', () => {
    const now = cycleTheme();
    toast('Tema: ' + (now === 'system' ? 'sistemska' : now === 'dark' ? 'temna' : 'svetla'));
  });
  el('value-badge')?.addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="office"]')?.click();
  });
  el('qc-badge')?.addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    setTimeout(() => document.querySelector('.osub[data-o="qc"]')?.click(), 30);
  });
  el('btn-help')?.addEventListener('click', () => el('modal-help').classList.add('open'));
  el('help-close')?.addEventListener('click', () => el('modal-help').classList.remove('open'));
  el('btn-project')?.addEventListener('click', () => {
    el('proj-name').value = state.project.name || '';
    el('proj-client').value = state.project.client || '';
    el('proj-objekt').value = state.project.objekt || '';
    el('proj-author').value = state.project.author || '';
    el('proj-rev').value = state.project.rev || '';
    el('proj-number').value = state.project.number || '';
    el('proj-material').value = state.project.material || '';
    el('proj-finish').value = state.project.finish || '';
    el('proj-tolerance').value = state.project.tolerance || '';
    el('modal-project').classList.add('open');
  });
  el('proj-cancel')?.addEventListener('click', () => el('modal-project').classList.remove('open'));
  el('proj-save')?.addEventListener('click', () => {
    state.project.name = el('proj-name').value;
    state.project.client = el('proj-client').value;
    state.project.objekt = el('proj-objekt').value;
    state.project.author = el('proj-author').value;
    state.project.rev = el('proj-rev').value;
    state.project.number = el('proj-number').value;
    state.project.material = el('proj-material').value;
    state.project.finish = el('proj-finish').value;
    state.project.tolerance = el('proj-tolerance').value;
    el('project-name').value = state.project.name;
    commit();
    refreshOutputs();
    el('modal-project').classList.remove('open');
    toast('Podatki projekta shranjeni');
  });
  for (const id of ['modal-help', 'modal-project', 'modal-templates']) {
    el(id)?.addEventListener('click', (ev) => {
      if (ev.target === el(id)) el(id).classList.remove('open');
    });
  }
  // dostopnost: Escape zapre odprto modalno okno in povrne fokus
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    for (const id of ['modal-help', 'modal-project', 'modal-templates', 'modal-projects']) {
      const m = el(id);
      if (m && m.classList.contains('open')) {
        m.classList.remove('open');
        el('btn-help')?.focus();
        break;
      }
    }
  });
}


// ---- kazalnik tokа dela (Naročilo → Meritve → Konstrukcija → Dokumentacija → Kontrola) ----
function renderFlow() {
  const host = el('flow-strip');
  if (!host) return;
  let phases = [];
  try { phases = phaseStatus(); } catch (e) { return; }
  let qcDone = false;
  try { qcDone = runChecks().every(r => r.status !== 'pregled'); } catch (e) { /* tiho */ }
  const steps = [
    { label: '1 Naročilo', done: phases[0] && phases[0].done, go: () => document.querySelector('.tab-btn[data-tab="office"]')?.click() },
    { label: '2 Meritve', done: phases[1] && phases[1].done, go: () => document.querySelector('.tab-btn[data-tab="measure"]')?.click() },
    { label: '3 Konstrukcija', done: phases[2] && phases[2].done, go: () => document.querySelector('.tab-btn[data-sub="fence"]')?.click() },
    { label: '4 Dokumentacija', done: phases[3] && phases[3].done, go: () => { document.querySelector('.tab-btn[data-tab="out"]')?.click(); setTimeout(() => document.querySelector('.osub[data-o="doc"]')?.click(), 30); } },
    { label: '5 Kontrola', done: qcDone, go: () => { document.querySelector('.tab-btn[data-tab="out"]')?.click(); setTimeout(() => document.querySelector('.osub[data-o="qc"]')?.click(), 30); } },
  ];
  const firstOpen = steps.findIndex(s => !s.done);
  host.innerHTML = steps.map((s, i) => `
    <div class="flow-step ${s.done ? 'done' : i === firstOpen ? 'current' : ''}" data-flow="${i}">
      <span class="flow-dot"></span>${s.label}
    </div>${i < steps.length - 1 ? '<span class="flow-arrow">›</span>' : ''}`).join('');
  host.querySelectorAll('[data-flow]').forEach(n => n.addEventListener('click', () => steps[+n.dataset.flow].go()));
  // napovedni UI: predlog naslednjega koraka na podlagi stanja projekta
  if (firstOpen >= 0) {
    const chip = document.createElement('span');
    chip.className = 'next-chip';
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '0');
    chip.title = 'Predlagani naslednji korak – kliknite za izvedbo';
    chip.textContent = 'Naprej: ' + steps[firstOpen].label.replace(/^\d+\s*/, '') + ' →';
    const go = () => steps[firstOpen].go();
    chip.addEventListener('click', go);
    chip.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    host.appendChild(chip);
  }
}
function wireFlowStrip() { renderFlow(); }

// ---- HUD risalnika: koordinate, snap, dolžina odseka ----
function updateHud(world, snap) {
  const hud = el('ed-hud');
  if (!hud) return;
  const ds = getDrawState();
  const seg = ds.pts.length ? ' · odsek: <b>' + round(dist(ds.pts[ds.pts.length - 1], world), 1) + ' mm</b>' : '';
  hud.innerHTML = 'X: <b>' + round(world.x, 1) + '</b> &nbsp; Y: <b>' + round(world.y, 1) + '</b> mm<br>' +
    'snap: <b>' + (snap ? snap.type : '—') + '</b> · orodje: <b>' + ds.tool + '</b>' + seg;
}
function wireHud() {
  bus.on('cursor', ({ world, snap }) => updateHud(world, snap));
}

// ---- pametni vnosi (sprejme „6 m“, „6000mm“) + takojšnja validacija ----
function validateField(inp) {
  if (inp.dataset.min == null) return;
  const v = parseFloat(inp.value);
  const mn = parseFloat(inp.dataset.min), mx = parseFloat(inp.dataset.max);
  const bad = isFinite(v) && (v < mn || v > mx);
  inp.classList.toggle('invalid', bad);
  inp.title = bad ? 'Priporočeno območje: ' + mn + '–' + mx + ' mm' : '';
}
function enhanceFormInputs() {
  document.querySelectorAll('#tab-build input, #tab-measure input').forEach(inp => {
    if (inp.dataset.smart) return;
    inp.dataset.smart = '1';
    inp.addEventListener('change', () => {
      const raw = inp.value;
      // dovolimo preproste izraze: 2*900, 1800+50, (4000-200)/2
      const expr = raw.trim();
      if (/[+\-*/()]/.test(expr) && /^[0-9+\-*/().,\s]+$/.test(expr)) {
        try {
          const v = Function('"use strict"; return (' + expr.replace(/,/g, '.') + ')')();
          if (isFinite(v)) {
            inp.value = String(Math.round(v * 100) / 100);
            toast('Izračunano: ' + expr + ' = ' + inp.value);
            inp.dispatchEvent(new window.Event('input', { bubbles: true }));
            validateField(inp);
            return;
          }
        } catch (e) { /* neveljaven izraz – običajen vnos spodaj */ }
      }
      if (/[a-zA-Z]/.test(raw)) {
        const mm = parseLen(raw);
        if (mm != null && Math.abs(mm) > 0) {
          inp.value = String(Math.round(mm));
          toast('Pretvorjeno: ' + raw.trim() + ' → ' + Math.round(mm) + ' mm');
          inp.dispatchEvent(new window.Event('input', { bubbles: true }));
        }
      }
      validateField(inp);
    });
    inp.addEventListener('input', () => validateField(inp));
    validateField(inp);
  });
}

// ---- drsniki parametrov (Customizer vzorec): živ predogled ključnih mer ----
const SLIDER_RANGES = {
  'wf-height': [300, 3000], 'wf-post-spacing': [1000, 3000],
  'd-l': [1000, 20000], 'd-w': [1000, 15000], 'd-gap': [3, 10], 'd-joist-spacing': [150, 600],
  's-h': [300, 4000], 's-w': [500, 2200],
  'fa-len': [1000, 30000], 'fa-h': [1000, 15000], 'fa-batten-spacing': [150, 900], 'fa-vent': [20, 60],
};
function enhanceSliders() {
  for (const [id, [mn, mx]] of Object.entries(SLIDER_RANGES)) {
    const inp = el(id);
    if (!inp || inp.dataset.slider) continue;
    inp.dataset.slider = '1';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = mn; slider.max = mx;
    slider.step = (mx - mn) > 200 ? 10 : 1;
    slider.className = 'param-slider';
    slider.value = Math.min(mx, Math.max(mn, parseFloat(inp.value) || mn));
    slider.setAttribute('aria-label', (inp.closest('label')?.childNodes[0]?.textContent || id).trim() + ' – drsnik');
    const out = document.createElement('output');
    out.className = 'slider-val';
    out.setAttribute('aria-hidden', 'true'); // vrednost je že v številčnem polju
    const syncOut = () => { out.textContent = String(slider.value).replace('.', ','); };
    syncOut();
    slider.addEventListener('input', () => {
      inp.value = slider.value;
      syncOut();
      inp.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value);
      if (isFinite(v)) {
        slider.value = String(Math.min(mx, Math.max(mn, v)));
        syncOut();
      }
    });
    const row = document.createElement('div');
    row.className = 'param-slider-row';
    row.append(slider, out);
    inp.insertAdjacentElement('afterend', row);
  }
}

// ---- statusna vrstica izračuna (»izračunano v X ms · N elementov«) ----
function setCalcStatus(ms, elements) {
  const s = el('calc-status');
  if (!s) return;
  const t = Math.max(0, Math.round(ms * 10) / 10);
  s.innerHTML = `<span class="calc-dot"></span> izračunano v <b>${String(t).replace('.', ',')} ms</b> · ${elements} elementov · mere v MM`;
  s.hidden = false;
  s.classList.remove('fade');
  void s.offsetWidth;
  s.classList.add('fade');
}
window.setCalcStatus = setCalcStatus;

// ---- kontekstualni namigi za zahtevna polja (sistem data-tip) ----
const FIELD_TIPS = {
  'wf-segments': 'Vsaka vrstica je odsek: dolžina,kot naslednjega odseka (°),naklon (%). Primer: 5000,90,0',
  'wf-gates': 'Vsaka vrstica so vrata: številka odseka,pozicija od začetka (mm),širina (mm). Primer: 1,2000,1000',
  'wf-post-spacing': 'Največji dovoljeni razmik stebrov; vogalni steber se šteje enkrat za oba odseka.',
  'wf-gap': 'Priporočeno za ograje: 3–5 mm. Večji razmik pomeni večjo režo med deskami.',
  'd-poly': 'Vsaka vrstica je vogal: x,y (mm). Zaporedje določa obliko L / U / nepravilno.',
  'd-obstacles': 'Vsaka vrstica je ovira: x,y,širina,višina,ime (mm). Program okoli nje izreže deske.',
  'd-wallgap': 'Dilatacija ob steni: najmanj 10 mm (priporočeno 10–60 mm).',
  'd-joist-spacing': 'Razmik letev 150–600 mm; manjši razmik = več letev in trdnejša podlaga.',
  'fa-openings': 'Vsaka vrstica je odprtina: x,y,širina,višina,vrsta (okno/vrata).',
  'fa-obstacles': 'Vsaka vrstica je ovira: x,y,širina,višina,ime (žleb, cev, klima …).',
  'fa-vent': 'Prezračevalni prostor 20–60 mm; priporočeno 30 mm za zadosten pretok zraka.',
  'fa-anchor-spacing': 'Razmik sidranja 150–1200 mm, odvisen od podlage (beton, opeka, les, panel).',
  's-opening': 'Dolžina odprtine v stropu (mm) za preverjanje višine pod stopnicami; 0 = ni podatka.',
  's-overhang': 'Prednji previs pohoda 20–40 mm; priporočeno 30 mm.',
  'cut-kerf': 'Širina žaginega lista (izguba materiala) – upošteva se pri vsakem rezu.',
  'cut-min-offcut': 'Ostanki krajši od te meje se ne hranijo v skladišču.',
  'meas-value': 'Vrednost lahko vnesete kot 4500, 450 cm ali 4,5 – program pretvori v mm.',
  'cal-dist': 'Znana razdalja med referenčnima točkama na fotografiji (npr. širina vrat).',
};
function enhanceTips() {
  for (const [id, tip] of Object.entries(FIELD_TIPS)) {
    const inp = document.getElementById(id);
    if (inp && !inp.dataset.tip) inp.dataset.tip = tip;
  }
}

// ---- razvrščanje tabel po stolpcih ----
function makeSortable(table) {
  const thead = table.tHead;
  if (!thead || table.dataset.sortable) return;
  if (table.closest('#cut-panel')) return; // skupinske vrstice se ne razvrščajo
  table.dataset.sortable = '1';
  const ths = [...thead.querySelectorAll('th')];
  ths.forEach((th, idx) => {
    if (!th.textContent.trim()) return;
    th.classList.add('sortable-th');
    th.title = 'Klikni za razvrščanje';
    th.addEventListener('click', () => {
      const tbody = table.tBodies[0];
      if (!tbody) return;
      const rows = [...tbody.rows];
      const dir = th.dataset.dir === 'asc' ? -1 : 1;
      ths.forEach(o => { delete o.dataset.dir; });
      th.dataset.dir = dir === 1 ? 'asc' : 'desc';
      rows.sort((a, b) => {
        const av = (a.cells[idx]?.textContent || '').trim();
        const bv = (b.cells[idx]?.textContent || '').trim();
        const an = parseFloat(av.replace(',', '.')), bn = parseFloat(bv.replace(',', '.'));
        return (isFinite(an) && isFinite(bn)) ? (an - bn) * dir : av.localeCompare(bv, 'sl') * dir;
      });
      rows.forEach(r => tbody.appendChild(r));
    });
  });
}
function enhanceTables() {
  document.querySelectorAll('table.data').forEach(makeSortable);
}


// ---- dostopnost: id-ji polj + kazalec poti v naslovu zavihka ----
function initA11yPolish() {
  const polish = () => {
    let n = 0;
    for (const inp of document.querySelectorAll('input,select,textarea')) {
      if (!inp.id) inp.id = 'fld-auto-' + (++n);
    }
    const mod = el('nav-menu-label')?.textContent?.trim() || '';
    const flow = el('flow-menu-label')?.textContent?.trim() || '';
    const bits = [mod, flow].filter(Boolean).join(' › ');
    document.title = (bits ? bits + ' – ' : '') + 'Roksal WPC Studio';
  };
  polish();
  bus.on('change', () => { clearTimeout(polish._t); polish._t = setTimeout(polish, 350); });
  // dinamično generirana polja (čarovnik, poročila) dobijo id takoj po izrisu
  if (typeof MutationObserver !== 'undefined' && document.body) {
    new MutationObserver(() => { clearTimeout(polish._m); polish._m = setTimeout(polish, 250); })
      .observe(document.body, { childList: true, subtree: true });
  }
}

// ---- prilagoditev vrstice: presežek kontrol se zloži v „⋯“ (nič odrezanega) ----
function initTopbarFit() {
  const OVERFLOW = ['#sync-chip', '#save-indicator', '#btn-install', '#btn-help', '#btn-settings', '#btn-theme', '.tb-role', '#btn-field'];
  const moreList = document.getElementById('tb-more-list');
  const moreBtn = document.getElementById('tb-more');
  const topbar = document.querySelector('.topbar');
  if (!moreList || !topbar) return;
  const homes = new Map();
  const pick = (sel) => moreList.parentElement.querySelector(sel) || document.querySelector(sel);
  const overflowed = () => {
    const tb = document.querySelector('.topbar');
    const overTop = tb ? tb.scrollWidth > tb.clientWidth + 1 : false;
    return overTop || document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
  };
  const fit = () => {
    // 1) vrni vse elemente domov
    for (const [node, info] of homes) {
      if (node.parentElement === moreList && info.parent) info.parent.insertBefore(node, info.next || null);
    }
    topbar.classList.remove('tb-compact');
    // 2) zlagaj v „⋯“ dokler se vrstica ne izide (varnostni krog)
    for (let pass = 0; pass < 2 && overflowed(); pass++) {
      for (const sel of OVERFLOW) {
        if (!overflowed()) break;
        const node = pick(sel);
        if (!node || node.parentElement === moreList) continue;
        if (!homes.has(node)) homes.set(node, { parent: node.parentElement, next: node.nextSibling });
        moreList.appendChild(node);
      }
      // 3) kompaktni način: krajše oznake, nato ponovno zlaganje
      if (overflowed() && !topbar.classList.contains('tb-compact')) topbar.classList.add('tb-compact');
    }
    if (moreBtn) moreBtn.hidden = moreList.children.length === 0;
  };
  fit();
  window.addEventListener('resize', () => { clearTimeout(fit._t); fit._t = setTimeout(fit, 150); });
  bus.on('change', () => { clearTimeout(fit._c); fit._c = setTimeout(fit, 400); });
}

// ---- žeton vrednosti (po vzoru Trex: trajna cena v glavi) ----
function updateValueBadge() {
  const b = el('value-badge');
  if (!b) return;
  try {
    const off = computeOffer();
    const bars = computeCut().groups.reduce((s, g) => s + g.barsCount, 0);
    b.textContent = `Projekt: ${String(off.total).replace('.', ',')} € · ${bars} palic`;
  } catch (e) { b.textContent = '—'; }
}

// ---- vizualni vzorci materialov (po vzoru Trex/UltraFence) ----
const SWATCH_COLORS = { wpc: '#7d9b76', jeklo: '#6b7d99', aluminij: '#a8b4c2', beton: '#9b9b95', les: '#b08d57', drugo: '#b0b0b8' };
function profileSwatchColor(pid) {
  const p = profileById(pid) || {};
  const id = p.id || pid || '';
  if (id.startsWith('wpc')) return SWATCH_COLORS.wpc;
  if (id.startsWith('jeklo')) return SWATCH_COLORS.jeklo;
  if (id.startsWith('al-')) return SWATCH_COLORS.aluminij;
  if (id.startsWith('beton')) return SWATCH_COLORS.beton;
  if (id.includes('les')) return SWATCH_COLORS.les;
  return SWATCH_COLORS.drugo;
}
function enhanceSwatches() {
  document.querySelectorAll('#tab-build select').forEach(sel => {
    if (sel.dataset.swatch) return;
    const pid = sel.value;
    if (!profileById(pid)) return; // samo materialni izbirniki
    sel.dataset.swatch = '1';
    const sw = document.createElement('span');
    sw.className = 'mat-swatch';
    sel.insertAdjacentElement('afterend', sw);
    const update = () => {
      sw.style.background = profileSwatchColor(sel.value);
      const p = profileById(sel.value);
      sw.title = p ? `${p.name} · ${p.spec || ''}` : sel.value;
    };
    sel.addEventListener('change', update);
    update();
  });
}

boot();
