// Roksal WPC Studio – zagon in vezava vmesnika.
import {
  state, bus, newState, hasProjectWork, setState, loadLocal, saveLocal, exportJSON, importJSON,
  undo, redo, undoCount, redoCount, peekUndoLabel, peekRedoLabel,
  commit, pushUndo, activeView, layerById, findEntity, findDim, entityLength,
  fmtM, PROFILES, profileById, annotateLatestChangePrice, WOODCORE_COLORS, woodcoreColorsForProfile,
} from './state.js';
import { initEditor, resizeEditor, requestRender, fitView, getSelection, setSelection, clearSelection, getSnapSettings, setToolHandlers } from './editor.js';
import { initTools, setTool, getTool, handleCommand, getDrawState } from './tools.js';
import { initMeasure, toast, downloadCSV, renderMeasTable } from './measure.js';
import { initPhoto } from './photo.js';
import { initFence } from './wpcfence.js';
import { initDeck, buildDemo } from './deck.js';
import { initStairs } from './stairs.js';
import { initFacade } from './facade.js';
import { initModel3D, refreshModel3D, focusBomRow } from './model3d.js';
import { initWorkshop, refreshWorkshop } from './workshop.js';
import { initDokumentacija, refreshDocs } from './dokumentacija.js';
import { initKontrola, refreshKontrola, updateQcBadge } from './kontrola.js';
import { initPisarna, refreshPisarna } from './pisarna.js';
import { initVersions, applyPermissions } from './versions.js';
import { initPalette } from './palette.js';
import { initQuickActions } from './quickactions.js';
import { initVariants } from './variants.js';
import { initWizard } from './wizard.js';
import { initSync, syncStatus } from './sync.js';
import { applyParamsToForm, generateFromForm } from './formmap.js';
import {
  initShare, viewSVG, buildShareSnapshot, decodeSharePayload, recordClientFeedback,
  BUILD_STAGES, buildUpnQrSVG, getArabaConfig, getQuoteFlow, normalizeIban, validUpnReference,
  recordShareViewed, recordQuoteSignature, markQuotePaid,
} from './share.js';
import { initCopilot } from './copilot.js';
import { initContextMenu } from './contextmenu.js';
import { initKpis } from './kpis.js';
import { initOperations } from './operations.js';
import { initSymbols } from './symbols.js';
import { genPreviewSVG } from './draw.js';
import { initProjects } from './projects.js';
import { initSettings, cycleTheme, playSound } from './settings.js';
import {
  initPortals, setCustomerQuoteOpener, isLockedCustomerSession, getPortalSession,
  enterCustomerPortal, openPortalAuthModal, getVerifiedGoogleIdentity, startGoogleOAuth,
  hasStaffPortalSession, setOfficeUnlockHandler, registerStudioBridge,
  syncMonterRouteFromActiveControls,
} from './portals.js';
import { phaseStatus, computeOffer } from './pisarna.js';
import { runChecks } from './kontrola.js';
import { computeCut, initOutput, refreshOutputs, printElement, computeBOM } from './output.js';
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

function syncWoodCoreColorOptions() {
  const forms = [
    ['wf-board', 'wf-color'],
    ['d-board-profile', 'd-color'],
    ['fa-board', 'fa-color'],
  ];
  const legacyNames = { teak: 'golden-teak', oak: 'oak' };
  for (const [profileId, colorId] of forms) {
    const profile = el(profileId);
    const color = el(colorId);
    if (!profile || !color) continue;
    const sync = () => {
      const current = legacyNames[color.value] || color.value;
      const woodCoreProfile = profile.value.startsWith('wc-');
      const choices = woodCoreProfile
        ? woodcoreColorsForProfile(profile.value)
        : WOODCORE_COLORS.filter((shade) => !shade.fenceOnly);
      const available = choices.length ? choices : WOODCORE_COLORS.filter((shade) => !shade.fenceOnly);
      color.replaceChildren(...available.map((shade) => {
        const option = document.createElement('option');
        option.value = shade.id;
        option.textContent = shade.name;
        return option;
      }));
      color.value = available.some((shade) => shade.id === current) ? current : (available[0]?.id || 'amazon-wood');
    };
    profile.addEventListener('change', sync);
    sync();
  }
}

function boot() {
  syncWoodCoreColorOptions();
  registerStudioBridge({ applyParamsToForm, generateFromForm, computeBOM, computeCut, decodeSharePayload, applyPermissions });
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
  initOutput();
  initPalette();
  initQuickActions();
  initVariants();
  initSync();
  initShare();
  initCopilot();
  initContextMenu();
  initKpis();
  initOperations();
  initSymbols();
  initProjects();
  initSettings();
  // Dinamični paketi (code-splitting: esbuild --splitting loči težke pomožne module iz prvega prenosa)
  import('./export.js').then(m => m.initExport()).catch(() => {});
  import('./blueprint.js').then(m => m.initBlueprint()).catch(() => {});
  import('./catalog.js').then(m => m.initCatalog()).catch(() => {});
  import('./templates.js').then(m => m.initTemplates()).catch(() => {});
  import('./tour.js').then(m => m.initTour()).catch(() => {});
  import('./aiextras.js').then(m => m.initAiExtras()).catch(() => {});
  import('./voice.js').then(m => m.initVoice()).catch(() => {});
  wirePWA();
  wireDragDrop();
  wireTabs();
  wireTopbar();
  wireFlowStrip();
  updateValueBadge();
  updateQcBadge();
  enhanceSwatches();
  bus.on('role-change', () => { updateValueBadge(); updateQcBadge(); });
  bus.on('change', () => { clearTimeout(updateValueBadge._t); updateValueBadge._t = setTimeout(() => { updateValueBadge(); updateQcBadge(); }, 250); });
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
  wireFocusTrap();
  wireShortcuts();
  wireKeysHelp();
  wireContextBar();
  el('btn-customer')?.addEventListener('click', () => openCustomerView(null));
  el('btn-portal-menu')?.addEventListener('click', () => openPortalAuthModal('pisarna'));
  el('cv-close')?.addEventListener('click', () => closeCustomerView());
  setCustomerQuoteOpener((snap) => openCustomerView(snap));
  setOfficeUnlockHandler(() => {
    if (!loadLocal() && !hasProjectWork(state)) {
      buildDemo();
    }
    const sess = getPortalSession();
    if (sess?.portal === 'pisarna' && state.user?.role === 'monter') {
      state.user = { role: 'upravitelj', name: sess.name || 'Pisarna Kranj', ...(sess.email ? { email: sess.email, provider: sess.provider } : {}) };
    }
    updateValueBadge();
    updateQcBadge();
    import('./welcome.js').then(({ initWelcome }) => initWelcome()).catch(() => { /* tiho */ });
  });
  initPortals();
  initShareUrlOnBoot();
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

  // Demo projekt in pozdravni zaslon CAD Studia se naložita LE ob aktivni seji osebja (Pisarna)!
  // Neprijavljeni obiskovalci na '/' vidijo čisto promocijsko vstopno stran brez demo cen v ozadju.
  const isDirectExternalLink = typeof location !== 'undefined' && (
    /^\/(monter|pisarna|stranka)(\/|$)/.test((location.pathname || '/')) ||
    /[?&](vloga|pogled|portal)=(monter|pisarna|stranka)\b/i.test(location.search || '') ||
    /^#(?:vloga|pogled|portal)=(?:monter|pisarna|stranka)\b/i.test(location.hash || '') ||
    (location.hash || '').startsWith('#share=') ||
    (location.hash || '').startsWith('#nalog=') ||
    (location.hash || '').startsWith('#portal=stranka') ||
    /[?&](share|nalog)=/.test(location.search || '') ||
    /[?&]portal=stranka\b/i.test(location.search || '') ||
    /[?&]oauth_ok=(stranka|monter)\b/i.test(location.search || '')
  );
  if (hasStaffPortalSession() && !isDirectExternalLink) {
    const loaded = loadLocal();
    const sess = getPortalSession();
    if (sess?.portal === 'pisarna' && state.user?.role === 'monter') {
      state.user = { role: 'upravitelj', name: sess.name || 'Pisarna Kranj', ...(sess.email ? { email: sess.email, provider: sess.provider } : {}) };
    }
    if (!loaded && !hasProjectWork(state)) {
      buildDemo();
      setTimeout(() => toast('Naložen demo projekt: WPC ograja + terasa. Raziščite zavihke 1–4.'), 400);
    }
    import('./welcome.js').then(({ initWelcome }) => initWelcome()).catch(() => { /* tiho */ });
  }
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
        const names = { sl: 'Jezik vmesnika: slovenščina', en: 'Interface language: English', hr: 'Jezik sučelja: hrvatski', de: 'Sprache: Deutsch' };
        toast(names[L.getLang()] || names.sl);
      });
    }
  }).catch(() => { /* tiho */ });
  // platno se po generiranju prilega risbi (fit-to-extents); opcijsko preklopi na primarni pogled modula
  window.addEventListener('roksal-fit', (ev) => {
    const preferred = ev?.detail?.view;
    import('./editor.js').then((m) => {
      if (preferred) {
        const vs = document.getElementById('view-select');
        if (vs && [...vs.options].some(o => o.value === preferred)) {
          if (vs.value !== preferred) {
            vs.value = preferred;
            vs.dispatchEvent(new Event('change', { bubbles: true }));
            return; // change handler pokliče fitView()
          }
        }
      }
      if (m.fitView) m.fitView();
    }).catch(() => { /* tiho */ });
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

  // Fokusna past v modalih (WAI-ARIA): Tab ostane znotraj odprtega modala.
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab') return;
    const modal = document.querySelector('.modal.open, [role="dialog"][aria-modal="true"]:not([hidden])');
    if (!modal) return;
    const focusable = [...modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter(n => !n.disabled && n.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (ev.shiftKey && document.activeElement === first) { last.focus(); ev.preventDefault(); }
    else if (!ev.shiftKey && document.activeElement === last) { first.focus(); ev.preventDefault(); }
  }, true);

  // Obnovi fokus po zaprtju modala (WAI-ARIA).
  const MutationObserver = (typeof globalThis !== 'undefined' && typeof globalThis.MutationObserver !== 'undefined') ? globalThis.MutationObserver : (typeof window !== 'undefined' && window.MutationObserver) ? window.MutationObserver : null;
  if (!MutationObserver) return;
  const _modalObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.attributeName !== 'class') continue;
      const modal = m.target;
      const wasOpen = (m.oldValue || '').split(/\s+/).includes('open');
      const isOpen = modal.classList.contains('open');
      if (!wasOpen && isOpen) {
        modal.dataset.prevFocus = (document.activeElement && document.activeElement.id) ? document.activeElement.id : '';
        const first = modal.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (first) setTimeout(() => { try { first.focus(); } catch (e) {} }, 0);
      } else if (wasOpen && !isOpen) {
        const prevId = modal.dataset.prevFocus;
        if (prevId) {
          const prev = document.getElementById(prevId);
          if (prev) { try { prev.focus(); } catch (e) {} }
        }
      }
    }
  });
  document.querySelectorAll('.modal').forEach(m => _modalObserver.observe(m, { attributes: true, attributeOldValue: true, attributeFilter: ['class'] }));

  // Roving tabindex za zavihke (WAI-ARIA tablist): levi/desni puščici premikajo fokus in aktivirajo zavihek.
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    const btn = document.activeElement;
    if (!btn || !btn.classList || !btn.classList.contains('tab-btn')) return;
    const tabs = [...document.querySelectorAll('.tab-btn')].filter(t => t.offsetParent !== null);
    const idx = tabs.indexOf(btn);
    if (idx < 0) return;
    const next = ev.key === 'ArrowRight' ? (idx + 1) % tabs.length : (idx <= 0 ? tabs.length - 1 : idx - 1);
    tabs[next].focus();
    tabs[next].click();
    ev.preventDefault();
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
  // zaščita pred dvojnimi kliki, varovalo ob zaprtju (beforeunload)
  initActionGuardsAndSafety();
  import('./help.js').then(m => m.initHelp()).catch(() => { initHelpAndDocSearch(); });
  import('./tutorials.js').then(m => m.initTutorials()).catch(() => { /* tiho */ });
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
let _navSets = null;
function getNavSets() {
  if (!_navSets) {
    _navSets = {
      '.tab-btn': [...document.querySelectorAll('.tab-btn')],
      '.msub': [...document.querySelectorAll('.msub')],
      '.bsub': [...document.querySelectorAll('.bsub')],
      '.osub': [...document.querySelectorAll('.osub')],
    };
  }
  return _navSets;
}
function syncAriaCurrent(cls) {
  const list = getNavSets()[cls] || document.querySelectorAll(cls);
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.classList.contains('active')) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

function wireTabs() {
  syncAriaCurrent('.tab-btn');
  syncAriaCurrent('.msub');
  syncAriaCurrent('.bsub');
  syncAriaCurrent('.osub');
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      syncAriaCurrent('.tab-btn');
      const tab = btn.dataset.tab;
      const swap = () => {
        document.querySelectorAll('.tab-page').forEach(p => p.classList.remove('active'));
        const target = el('tab-' + tab);
        if (target) target.classList.add('active');
      };
      try {
        if (ev?.isTrusted && tab !== 'office' && document.startViewTransition && !document.body.classList.contains('motion-reduced')) {
          const vt = document.startViewTransition(swap);
          vt?.ready?.catch?.(() => { try { swap(); } catch (e) {} });
          vt?.finished?.catch?.(() => {});
        } else {
          swap();
        }
      } catch (e) {
        try { swap(); } catch (e2) { /* ignore */ }
      }
      if (btn.dataset.sub) {
        // glavne postavke SOMA odprejo ustrezno vrsto konstrukcije
        const sub = document.querySelector(`.bsub[data-b="${btn.dataset.sub}"]`);
        if (sub && !sub.classList.contains('active')) sub.click();
      }
      if (tab === 'draw') {
        const syncDraw = () => {
          try { resizeEditor(); } catch (e) { /* tiho */ }
          try { fitView(); } catch (e) { /* tiho */ }
          try { requestRender(); } catch (e) { /* tiho */ }
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncDraw);
        setTimeout(syncDraw, 30);
      }
      if (tab === 'model') refreshModel3D();
      if (tab === 'office') refreshPisarna();
      if (tab === 'out') {
        try { refreshOutputs(); } catch (e) { console.warn('refreshOutputs:', e); }
        try { refreshWorkshop(); } catch (e) { console.warn('refreshWorkshop:', e); }
        try { refreshKontrola(); } catch (e) { console.warn('refreshKontrola:', e); }
        try { refreshDocs(); } catch (e) { console.warn('refreshDocs:', e); }
      }
      updateValueBadge();
      updateQcBadge();
    });
  });
  const sub = (cls, attr, pageSel) => {
    document.querySelectorAll(cls).forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll(cls).forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        syncAriaCurrent(cls);
        const v = btn.dataset[attr];
        document.querySelectorAll(pageSel).forEach(p => p.classList.toggle('active', p.dataset[attr] === v));
        if (attr === 'o') {
          try { refreshOutputs(); } catch (e) { console.warn('refreshOutputs:', e); }
          if (v === 'ws') { try { refreshWorkshop(); } catch (e) { console.warn('refreshWorkshop:', e); } }
          else if (v === 'doc') { try { refreshDocs(); } catch (e) { console.warn('refreshDocs:', e); } }
          else if (v === 'qc') { try { refreshKontrola(); } catch (e) { console.warn('refreshKontrola:', e); } }
          updateValueBadge();
          updateQcBadge();
        }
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
    for (const [id, val] of [['wf-segments', '5000,0,0,follow'], ['wf-gates', ''], ['wf-branches', '']]) {
      const inp = el(id);
      if (inp) { inp.value = val; inp.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    renderLayers(); renderPropPanel(); renderDimList();
    fitView();
    refreshOutputs();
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
  const runUndo = () => {
    const lbl = peekUndoLabel();
    if (undo()) {
      for (const [k, g] of Object.entries(state.generators || {})) {
        if (g && g.params) try { applyParamsToForm(k, g.params); } catch (e) { /* tiho */ }
      }
      renderPropPanel(); renderDimList(); renderMeasTable();
      toast(lbl ? `↩ Razveljavljeno: ${lbl}` : '↩ Razveljavljeno');
    } else {
      toast('Ni več korakov za razveljavitev.');
    }
  };
  const runRedo = () => {
    const lbl = peekRedoLabel();
    if (redo()) {
      for (const [k, g] of Object.entries(state.generators || {})) {
        if (g && g.params) try { applyParamsToForm(k, g.params); } catch (e) { /* tiho */ }
      }
      renderPropPanel(); renderDimList(); renderMeasTable();
      toast(lbl ? `↪ Uveljavljeno: ${lbl}` : '↪ Uveljavljeno');
    } else {
      toast('Ni korakov za ponovno uveljavitev.');
    }
  };
  const syncUndoButtons = () => {
    const uCnt = undoCount(), rCnt = redoCount();
    const uLbl = peekUndoLabel(), rLbl = peekRedoLabel();
    for (const id of ['tb-undo', 'btn-undo']) {
      const b = el(id);
      if (!b) continue;
      if (id === 'tb-undo') b.disabled = uCnt === 0;
      b.title = uCnt ? `Razveljavi (Ctrl+Z): ${uLbl} · še ${uCnt} korakov` : 'Razveljavi (Ctrl+Z) – sklad je prazen';
    }
    for (const id of ['tb-redo', 'btn-redo']) {
      const b = el(id);
      if (!b) continue;
      if (id === 'tb-redo') b.disabled = rCnt === 0;
      b.title = rCnt ? `Uveljavi (Ctrl+Y): ${rLbl} · še ${rCnt} korakov` : 'Uveljavi (Ctrl+Y) – sklad je prazen';
    }
  };
  el('btn-undo')?.addEventListener('click', runUndo);
  el('btn-redo')?.addEventListener('click', runRedo);
  el('tb-undo')?.addEventListener('click', runUndo);
  el('tb-redo')?.addEventListener('click', runRedo);
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    if (el('customer-portal') && !el('customer-portal').hidden) return;
    const target = ev.target;
    if (target?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    const key = ev.key.toLowerCase();
    if (key === 'z') { ev.preventDefault(); ev.shiftKey ? runRedo() : runUndo(); }
    else if (key === 'y') { ev.preventDefault(); runRedo(); }
  });
  bus.on('cmd-undo', runUndo);
  bus.on('cmd-redo', runRedo);
  bus.on('history-change', syncUndoButtons);
  bus.on('change', syncUndoButtons);
  setTimeout(syncUndoButtons, 150);
}

// ---------------- ena opravilna vrstica: spustna menija namesto pasov ----------------
function wireContextBar() {
  const navMenu = el('nav-menu');
  const subMenu = el('sub-menu');
  const flowMenu = el('flow-menu');
  const navList = el('nav-menu-list');
  const subList = el('sub-menu-list');
  const navLabel = el('nav-menu-label');
  const subLabel = el('sub-menu-label');
  if (!navList || !subList) return;
  const tabBtns = [...document.querySelectorAll('.nav-host .tab-btn')];
  const clean = (b) => (b.textContent || '').trim().replace(/\s+/g, ' ').replace(/^\d+\s*/, '');
  const cleanNextLabel = (node) => clean(node).replace(/(?:['"`]\s*)?\+\s*IC\.go\s*\+\s*(?:['"`]\s*)?/gi, '').replace(/IC\.go/gi, '').replace(/['"`]/g, '').replace(/\s+/g, ' ').trim();
  const OUT_QUICK = [
    ['bom', 'Kosovnica'],
    ['cut', 'Razrez'],
    ['doc', 'Dokumentacija'],
    ['qc', 'Kontrola'],
    ['ex', 'Izvoz'],
  ];
  const closeSiblingMenus = (keep) => {
    document.querySelectorAll('.tb-menu[open]').forEach(d => {
      if (d === keep || (keep && d.contains(keep))) return;
      d.removeAttribute('open');
    });
  };

  const isMonterMode = () => {
    const inPisarna = document.body.classList.contains('portal-pisarna');
    return !inPisarna && (document.body.classList.contains('role-monter') || document.body.classList.contains('portal-monter'));
  };

  const buildNav = () => {
    const next = document.querySelector('#flow-strip .next-chip');
    const outActiveKey = document.querySelector('#tab-out.active .osub.active')?.dataset?.o || '';
    const monter = isMonterMode();
    navList.innerHTML =
      (next ? `<button type="button" class="tb-item tb-go" id="nav-menu-next" role="menuitem">${IC.go} ${cleanNextLabel(next)}</button><div class="tb-sep"></div>` : '') +
      tabBtns.map((b, i) => ({ b, i })).filter(({ b }) => !(monter && b.dataset.tab === 'office')).map(({ b, i }) => {
        const isOut = b.dataset.tab === 'out';
        const isOn = b.classList.contains('active');
        const label = isOut ? 'Izpisi & risbe' : clean(b);
        const hintTitle = b.dataset.tab === 'draw' ? ' title="Bližnjica: tipka 6"' : b.dataset.tab === 'model' ? ' title="Bližnjica: tipka 7"' : '';
        const mainBtn = `<button type="button" class="tb-item ${isOn ? 'on' : ''}" data-nav-idx="${i}" role="menuitem"${hintTitle}>${label}</button>`;
        if (!isOut) return mainBtn;
        return mainBtn + OUT_QUICK.map(([key, txt]) =>
          `<button type="button" class="tb-item tb-subitem ${isOn && outActiveKey === key ? 'on' : ''}" data-nav-out="${key}" role="menuitem">${txt}</button>`
        ).join('');
      }).join('');
    navList.querySelectorAll('[data-nav-idx]').forEach(x => x.addEventListener('click', () => {
      tabBtns[+x.dataset.navIdx]?.click();
      syncMonterRouteFromActiveControls();
      buildNav(); buildSub();
      navMenu?.removeAttribute('open');
    }));
    navList.querySelectorAll('[data-nav-out]').forEach(x => x.addEventListener('click', () => {
      const key = x.dataset.navOut;
      const outBtn = tabBtns.find(b => b.dataset.tab === 'out');
      const oSubBtn = document.querySelector(`#tab-out .osub[data-o="${key}"]`);
      outBtn?.click();
      oSubBtn?.click();
      syncMonterRouteFromActiveControls();
      buildNav(); buildSub();
      navMenu?.removeAttribute('open');
    }));
    el('nav-menu-next')?.addEventListener('click', () => {
      document.querySelector('#flow-strip .next-chip')?.click();
      syncMonterRouteFromActiveControls();
      setTimeout(syncMonterRouteFromActiveControls, 50);
      navMenu?.removeAttribute('open');
    });
    const active = tabBtns.find(b => b.classList.contains('active'));
    if (navLabel && active) {
      navLabel.textContent = active.dataset.tab === 'out' ? 'Izpisi & risbe' : clean(active).split('·')[0].trim();
    }
  };

  const buildSub = () => {
    const page = document.querySelector('.tab-page.active');
    const btns = page ? [...page.querySelectorAll('.msub, .bsub, .osub')] : [];
    const monter = isMonterMode();
    const visibleBtns = btns.map((b, i) => ({ b, i })).filter(({ b }) => !(monter && b.dataset.o === 'variants'));
    if (!visibleBtns.length) { if (subMenu) subMenu.style.display = 'none'; return; }
    if (subMenu) subMenu.style.display = '';
    subList.innerHTML = visibleBtns.map(({ b, i }) => {
      const attr = b.classList.contains('osub') ? 'o' : b.classList.contains('bsub') ? 'b' : 'm';
      const val = b.dataset[attr] || '';
      return `<button type="button" class="tb-item ${b.classList.contains('active') ? 'on' : ''}" data-sub-idx="${i}" data-sub-attr="${attr}" data-sub-val="${val}" role="menuitem">${clean(b)}</button>`;
    }).join('');
    subList.querySelectorAll('[data-sub-idx]').forEach(x => x.addEventListener('click', () => {
      const attr = x.dataset.subAttr;
      const val = x.dataset.subVal;
      const target = (attr && val && page?.querySelector(`.${attr}sub[data-${attr}="${val}"]`)) || btns[+x.dataset.subIdx];
      target?.click();
      syncMonterRouteFromActiveControls();
      subMenu?.removeAttribute('open');
      buildNav(); buildSub();
      setTimeout(() => { buildNav(); buildSub(); }, 40);
    }));
    const active = btns.find(b => b.classList.contains('active'));
    if (subLabel) subLabel.textContent = active ? clean(active).split('·')[0].trim() : 'Vsebina';
  };

  navMenu?.addEventListener('toggle', () => { if (navMenu.open) { closeSiblingMenus(navMenu); buildNav(); } });
  subMenu?.addEventListener('toggle', () => { if (subMenu.open) { closeSiblingMenus(subMenu); buildSub(); } });

  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => {
    buildNav(); buildSub();
    setTimeout(() => { buildNav(); buildSub(); }, 45);
  }));
  document.addEventListener('click', (ev) => {
    if (ev.target.closest && ev.target.closest('.msub, .bsub, .osub')) {
      buildNav(); buildSub();
      setTimeout(() => { buildNav(); buildSub(); }, 45);
    }
    // Zapri meni po izbiri ukaza (tudi če ta odpre modal) ali ob kliku zunaj.
    if (ev.target.closest && ev.target.closest('.tb-menu .tb-item')) {
      document.querySelectorAll('.tb-menu[open]').forEach(d => d.removeAttribute('open'));
    }
    if (!(ev.target.closest && ev.target.closest('.tb-menu'))) {
      document.querySelectorAll('.tb-menu[open]').forEach(d => d.removeAttribute('open'));
    }
  });
  // meni toka dela: koraki s stanji iz skritega toka
  const flowList = el('flow-menu-list');
  const flowLabel = el('flow-menu-label');
  const buildFlow = () => {
    if (!flowList) return;
    const steps = [...document.querySelectorAll('#flow-strip .flow-step')];
    const next = document.querySelector('#flow-strip .next-chip');
    flowList.innerHTML =
      (next ? `<button type="button" class="tb-item tb-go" id="flow-menu-next" role="menuitem">${IC.go} ${cleanNextLabel(next)}</button><div class="tb-sep"></div>` : '') +
      steps.map((s, i) => {
        const done = s.classList.contains('done');
        const cur = s.classList.contains('current');
        return `<button type="button" class="tb-item ${cur ? 'on' : ''}" data-flow-idx="${i}" role="menuitem">${done ? IC.done : cur ? IC.cur : IC.todo} ${s.textContent.trim().replace(/\s+/g, ' ')}</button>`;
      }).join('');
    flowList.querySelectorAll('[data-flow-idx]').forEach(x => x.addEventListener('click', () => {
      document.querySelectorAll('#flow-strip .flow-step')[+x.dataset.flowIdx]?.click();
      syncMonterRouteFromActiveControls();
      setTimeout(syncMonterRouteFromActiveControls, 50);
      flowMenu?.removeAttribute('open');
    }));
    el('flow-menu-next')?.addEventListener('click', () => {
      document.querySelector('#flow-strip .next-chip')?.click();
      syncMonterRouteFromActiveControls();
      setTimeout(syncMonterRouteFromActiveControls, 50);
      flowMenu?.removeAttribute('open');
    });
    const doneCount = steps.filter(s => s.classList.contains('done')).length;
    if (flowLabel && steps.length) flowLabel.textContent = `Naročilo ${Math.min(doneCount + 1, steps.length)}/${steps.length}`;
    flowLabel.title = 'Tok naročila: naročilo → meritve → konstrukcija → dokumentacija → kontrola (ločeno od korakov čarovnika v modulu)';
  };
  flowMenu?.addEventListener('toggle', () => { if (flowMenu.open) { closeSiblingMenus(flowMenu); buildFlow(); } });

  buildNav();
  buildSub();
  buildFlow();
  bus.on('role-change', () => { buildNav(); buildSub(); });
  // strukturni pasovi so za vedno skriti (inline slog premaga tudi star predpomnjen CSS)
  document.querySelectorAll('.nav-host, .flow-host, .subtabs').forEach(n => {
    n.style.display = 'none';
    n.setAttribute('aria-hidden', 'true');
    n.setAttribute('hidden', '');
    if (n.classList.contains('nav-host') || n.classList.contains('flow-host')) n.setAttribute('inert', '');
  });
}

// ---------------- pogled za stranko (sestavljanje po plasteh + podpis + ara UPN QR / Stripe) ----------------
let _activeSharedSnap = null;
let _lastCvTrigger = null;
let _cvPlayTimers = [];
bus.on('google-identity-ready', () => {
  if (typeof document !== 'undefined' && el('customer-view')?.hidden === false) {
    renderCustomerView(_activeSharedSnap);
  }
});

function clearCvTimers() {
  while (_cvPlayTimers.length) clearTimeout(_cvPlayTimers.pop());
}

function openCustomerView(sharedSnap = null) {
  _lastCvTrigger = typeof document !== 'undefined' ? document.activeElement : null;
  _activeSharedSnap = sharedSnap || null;
  if (sharedSnap) recordShareViewed(sharedSnap);
  renderCustomerView(sharedSnap);
  const cv = el('customer-view');
  if (!cv) return;
  const copyBtn = el('cv-copy-link');
  if (copyBtn) copyBtn.hidden = !!(sharedSnap && isLockedCustomerSession());
  cv.hidden = false;
  document.querySelector('.topbar')?.setAttribute('inert', '');
  document.querySelector('#main-content')?.setAttribute('inert', '');
  (el('cv-client-name') || el('cv-close'))?.focus();
}

function closeCustomerView() {
  clearCvTimers();
  const cv = el('customer-view');
  if (cv) cv.hidden = true;
  const wasSharedUrl = typeof location !== 'undefined' && location.hash.startsWith('#share=');
  if (typeof history !== 'undefined' && history.replaceState && wasSharedUrl) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* tiho */ }
  }
  // Če je stranka v zaklenjenem portalu (ali prišla prek #share=), je NE spustimo v pisarniški CAD studio!
  // Zaposleni, ki si ogleda lastno povezavo, se vrne v studio; stranka ostane v svojem portalu.
  if (isLockedCustomerSession() || (_activeSharedSnap && wasSharedUrl && !hasStaffPortalSession())) {
    enterCustomerPortal('');
    return;
  }
  document.querySelector('.topbar')?.removeAttribute('inert');
  document.querySelector('#main-content')?.removeAttribute('inert');
  (_lastCvTrigger || el('btn-customer'))?.focus?.();
}

function initShareUrlOnBoot() {
  if (typeof location === 'undefined') return;
  const h = location.hash || '';
  if (h.startsWith('#share=')) {
    const snap = decodeSharePayload(h.slice('#share='.length));
    if (snap) {
      openCustomerView(snap);
      return;
    }
    toast('Povezava je bila spremenjena in ni več veljavna. Kontaktirajte pisarno.');
    return;
  }
  const sp = typeof URLSearchParams !== 'undefined' ? new URLSearchParams(location.search || '') : null;
  const shareId = sp ? sp.get('share') : '';
  if (shareId && typeof fetch !== 'undefined') {
    fetch('/api/store?share=' + encodeURIComponent(shareId))
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && d.share) openCustomerView(d.share); })
      .catch(() => {});
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    if ((location.hash || '').startsWith('#share=')) initShareUrlOnBoot();
  });
}

function fmtMoneySl(n) {
  const [i, d] = Number(n || 0).toFixed(2).split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d;
}

function renderQuotePipelineHTML(qf) {
  const st = qf?.status || 'sent';
  const rank = { draft: 0, sent: 1, viewed: 2, signed: 3, paid: 4 }[st] ?? 1;
  const fmtT = (iso) => iso ? new Date(iso).toLocaleString('sl-SI', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const steps = [
    { r: 1, key: 'sent', label: '1. Poslano', sub: fmtT(qf?.sentAt) || 'pripravljeno' },
    { r: 2, key: 'viewed', label: `2. Ogledano${qf?.viewedCount ? ` (${qf.viewedCount}×)` : ''}`, sub: fmtT(qf?.lastViewedAt || qf?.firstViewedAt) || 'čaka ogled' },
    { r: 3, key: 'signed', label: '3. Podpisano', sub: qf?.signature?.signerName ? `${qf.signature.signerName} · ${fmtT(qf.signedAt)}` : (fmtT(qf?.signedAt) || 'čaka podpis') },
    { r: 4, key: 'paid', label: '4. Ara plačana', sub: fmtT(qf?.paidAt) || 'čaka nakazilo' },
  ];
  return `<div class="cv-pipeline" id="cv-pipeline" role="status" aria-label="Stanje ponudbe">
    ${steps.map(s => `<div class="cv-pipe-step ${rank >= s.r ? 'done' : ''} ${rank === s.r ? 'current' : ''}" data-pipe="${s.key}">
      <b>${escC(s.label)}</b><span>${escC(s.sub)}</span>
    </div>`).join('<span class="cv-pipe-sep" aria-hidden="true">→</span>')}
  </div>`;
}

function wireLayeredBuildCard(cardEl) {
  const svg = cardEl.querySelector('svg.layered-build-svg') || cardEl.querySelector('.cv-svg svg');
  if (!svg) return;
  const stageGroups = [...svg.querySelectorAll('.b-stage')];
  const caption = cardEl.querySelector('.cv-stage-caption');
  const setStage = (upto) => {
    stageGroups.forEach(g => {
      const s = +g.dataset.stage || 4;
      const on = s <= upto;
      g.style.opacity = on ? '1' : '0.06';
      g.style.transform = on ? 'translateY(0)' : 'translateY(-14px)';
      g.style.transition = 'opacity .28s ease, transform .28s ease';
    });
    cardEl.querySelectorAll('[data-build-set]').forEach(btn => {
      const on = +btn.dataset.buildSet === upto;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (caption) {
      const info = BUILD_STAGES.find(x => x.stage === upto);
      caption.textContent = upto >= 5
        ? 'Prikazana celotna konstrukcija (vseh 5 plasti: temelji → stebri → nosilci → WPC letve → pokrovi)'
        : `Plast ${upto}/5 — ${info ? info.desc : ''}`;
    }
  };
  cardEl.querySelectorAll('[data-build-set]').forEach(btn => {
    btn.addEventListener('click', () => {
      clearCvTimers();
      setStage(+btn.dataset.buildSet || 5);
    });
  });
  cardEl.querySelector('[data-build-play]')?.addEventListener('click', () => {
    clearCvTimers();
    [1, 2, 3, 4, 5].forEach((st, idx) => {
      _cvPlayTimers.push(setTimeout(() => setStage(st), idx * 520));
    });
  });

  // Povečava in pomik (zoom & pan) neposredno na obstoječem SVG brez WebGL
  const baseVb = (svg.getAttribute('data-base-vb') || svg.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
  if (baseVb.length === 4 && baseVb.every(isFinite)) {
    let [vx, vy, vw, vh] = baseVb;
    const applyVb = () => svg.setAttribute('viewBox', `${Math.round(vx)} ${Math.round(vy)} ${Math.round(vw)} ${Math.round(vh)}`);
    const zoomBy = (factor) => {
      const nw = Math.min(baseVb[2] * 2.2, Math.max(baseVb[2] * 0.22, vw * factor));
      const nh = Math.min(baseVb[3] * 2.2, Math.max(baseVb[3] * 0.22, vh * factor));
      vx += (vw - nw) / 2;
      vy += (vh - nh) / 2;
      vw = nw; vh = nh;
      applyVb();
    };
    cardEl.querySelector('[data-svg-zoom="in"]')?.addEventListener('click', () => zoomBy(0.76));
    cardEl.querySelector('[data-svg-zoom="out"]')?.addEventListener('click', () => zoomBy(1.3));
    cardEl.querySelector('[data-svg-zoom="reset"]')?.addEventListener('click', () => { [vx, vy, vw, vh] = baseVb; setStage(5); applyVb(); });
    let pan = null;
    svg.style.cursor = 'grab';
    svg.style.touchAction = 'none';
    svg.addEventListener('pointerdown', (ev) => {
      pan = { x: ev.clientX, y: ev.clientY, vx, vy };
      svg.style.cursor = 'grabbing';
      try { svg.setPointerCapture?.(ev.pointerId); } catch (e) { /* sintetično */ }
    });
    svg.addEventListener('pointermove', (ev) => {
      if (!pan) return;
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) return;
      vx = pan.vx - (ev.clientX - pan.x) * (vw / r.width);
      vy = pan.vy - (ev.clientY - pan.y) * (vh / r.height);
      applyVb();
    });
    const stopPan = () => { pan = null; svg.style.cursor = 'grab'; };
    svg.addEventListener('pointerup', stopPan);
    svg.addEventListener('pointercancel', stopPan);
    svg.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      zoomBy(ev.deltaY < 0 ? 0.85 : 1.18);
    }, { passive: false });
  }
  setStage(5);
}

function buildFallbackSignatureSvgDataUrl(name) {
  const clean = String(name || 'Podpis stranke').replace(/[<>&"']/g, '').slice(0, 40);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="90" viewBox="0 0 360 90">
    <rect width="360" height="90" fill="#ffffff"/>
    <path d="M18 68 Q95 62 180 66 T342 64" stroke="#cbd5e1" stroke-width="1.4" fill="none"/>
    <text x="26" y="54" font-family="'Segoe Script','Brush Script MT',cursive,serif" font-size="30" font-style="italic" fill="#1e3a8a">${clean}</text>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function renderCustomerView(sharedSnap = null) {
  clearCvTimers();
  const body = el('cv-body');
  if (!body) return;
  const snap = sharedSnap || buildShareSnapshot();
  const p = snap.project || {};
  const qf = snap.quoteFlow || getQuoteFlow();
  const arabaCfg = getArabaConfig(snap);
  const offerTotal = snap.offer ? snap.offer.total : 0;
  const offerItems = snap.offer ? snap.offer.itemCount : 0;
  const arabaEur = Math.round(offerTotal * (arabaCfg.pct || 30)) / 100;
  const restEur = Math.max(0, offerTotal - arabaEur);
  const customerTitle = (!p.name || p.name === 'Nov projekt') ? [p.objekt, p.client, p.orderNumber || p.number].filter(Boolean).join(' · ') || 'Ponudba WoodCore' : p.name;
  el('cv-title').textContent = `${customerTitle} · ${p.number || ''} · rev. ${p.rev || 'A'}`;

  const cardsHtml = (snap.cards || []).map((c, idx) => `<div class="cv-card" data-card-idx="${idx}">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
        <h3 style="margin:0">${escC(c.title)}: ${escC(c.name || '')}</h3>
        <div class="cv-zoom-bar" role="group" aria-label="Povečava predogleda">
          <button type="button" class="mini" data-build-play title="Animiraj grajenje konstrukcije od temeljev do pokrovov">▶ Sestavi po plasteh</button>
          <button type="button" class="mini" data-svg-zoom="in" aria-label="Povečaj prikaz">＋</button>
          <button type="button" class="mini" data-svg-zoom="out" aria-label="Pomanjšaj prikaz">－</button>
          <button type="button" class="mini" data-svg-zoom="reset" aria-label="Ponastavi pogled">⟲</button>
        </div>
      </div>
      <div class="cv-layer-pills" role="group" aria-label="Plasti konstrukcije">
        ${BUILD_STAGES.map(st => `<button type="button" class="cv-layer-pill ${st.stage === 5 ? 'active' : ''}" data-build-set="${st.stage}" aria-pressed="${st.stage === 5 ? 'true' : 'false'}">${escC(st.label)}</button>`).join('')}
      </div>
      <div class="cv-svg">${c.svg || ''}</div>
      <div class="cv-stage-caption muted" style="font-size:11.5px;margin:4px 0 6px">Prikazana celotna konstrukcija (povlecite za premik, kolesce/+ za povečavo)</div>
      <div class="cv-nums">${(c.nums || []).map(n => `<span>${escC(n)}</span>`).join('')}</div>
    </div>`).join('');

  const fbList = Array.isArray(snap.feedback) ? snap.feedback : [];
  const paymentValid = !!normalizeIban(arabaCfg.iban) && validUpnReference(arabaCfg.reference);
  const payerNameInitial = String(p.client || getVerifiedGoogleIdentity()?.name || '').trim();
  const payerStreetInitial = String(p.clientStreet || qf.signature?.payerStreet || '').trim();
  const payerCityInitial = String(p.clientCity || qf.signature?.payerCity || '').trim();
  const upn = paymentValid && payerNameInitial && payerStreetInitial && payerCityInitial ? buildUpnQrSVG({
    payerName: payerNameInitial,
    payerStreet: payerStreetInitial,
    payerCity: payerCityInitial,
    amountEur: arabaEur,
    iban: arabaCfg.iban,
    reference: arabaCfg.reference,
    recipientName: arabaCfg.recipient,
    recipientStreet: arabaCfg.recipientStreet,
    recipientCity: arabaCfg.recipientCity,
    purpose: `Ara ${arabaCfg.pct}% ponudba ${p.orderNumber || p.number || 'WPC'}`,
  }) : { svg: '' };

  const renderFbRows = (rows) => rows.length
    ? rows.slice().reverse().map(f => `<div class="cv-fb-item ${f.status === 'approved' ? 'ok' : ''}">
        <span class="badge ${f.status === 'approved' ? 'ok' : 'warn'}">${f.status === 'approved' ? '✓ Potrjeno' : '💬 Komentar'}</span>
        <b>${escC(f.author || 'Stranka')}</b>
        <span class="muted">· ${escC(new Date(f.iso || Date.now()).toLocaleString('sl-SI'))}</span>
        ${f.comment ? `<div class="cv-fb-text">${escC(f.comment)}</div>` : ''}
      </div>`).join('')
    : '<div class="muted" style="font-size:12.5px">Še ni oddanih potrditev ali komentarjev stranke.</div>';

  body.innerHTML = `
    ${renderQuotePipelineHTML(qf)}
    <div class="cv-steps"><span class="on">1 Predlog konstrukcij (po plasteh)</span><span>→</span><span class="on">2 Ključne mere</span><span>→</span><span class="on">3 Ponudba & ara</span><span>→</span><span class="on">4 E-podpis naročila</span></div>
    ${cardsHtml || '<div class="empty-box">Projekt še nima generiranih konstrukcij.</div>'}
    ${offerItems > 0 ? `<div class="cv-card cv-price">
      <h3>Ponudba in razrez plačila (ara ${arabaCfg.pct} %)</h3>
      <div class="cv-total">${fmtMoneySl(offerTotal)} € <i>z DDV</i></div>
      <div class="cv-nums">
        <span><b>Ara ob potrditvi (${arabaCfg.pct} %): ${fmtMoneySl(arabaEur)} €</b></span>
        <span>Preostanek ob izvedbi: ${fmtMoneySl(restEur)} €</span>
        <span>${offerItems} postavk materiala in pritrditve</span>
      </div>
    </div>` : ''}
    <div class="cv-card cv-feedback" id="cv-feedback-card">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
        <h3 style="margin:0">Potrditev ponudbe, lastnoročni podpis in plačilo are</h3>
        ${(() => {
          const gId = getVerifiedGoogleIdentity();
          return gId?.email
            ? `<span class="google-verified-pill" id="cv-google-pill">✓ Identiteta potrjena z Googlom: <b>${escC(gId.email)}</b></span>`
            : `<button type="button" class="btn small google-sso-btn" id="cv-google-verify" title="Neobvezna potrditev identitete z Googlom ob e-podpisu">G · Potrdi identiteto z Googlom</button>`;
        })()}
      </div>
      <p class="hint" style="margin-top:0">Spodaj vpišite svoje podatke, se podpišite s prstom ali miško in poravnajte aro prek mobilne banke (UPN QR)${arabaCfg.stripeUrl ? ' ali kartice (Stripe)' : ''}.</p>
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <label style="min-width:220px;flex:1" for="cv-client-name">Ime in priimek / naziv plačnika
          <input id="cv-client-name" value="${escC(p.client || getVerifiedGoogleIdentity()?.name || '')}" placeholder="npr. Janez Novak" autocomplete="name" required>
        </label>
        <label style="min-width:220px;flex:1" for="cv-payer-street">Ulica in hišna številka plačnika
          <input id="cv-payer-street" value="${escC(p.clientStreet || qf.signature?.payerStreet || '')}" placeholder="npr. Glavna ulica 12" autocomplete="street-address" required>
        </label>
        <label style="min-width:180px;flex:1" for="cv-payer-city">Poštna številka in kraj plačnika
          <input id="cv-payer-city" value="${escC(p.clientCity || qf.signature?.payerCity || '')}" placeholder="npr. 1000 Ljubljana" autocomplete="postal-code" required>
        </label>
        <label style="min-width:260px;flex:2" for="cv-client-comment">Komentar ali opomba k izvedbi (izbirno)
          <input id="cv-client-comment" placeholder="npr. Barva antracit, montaža po 15. maju">
        </label>
      </div>

      <div class="cv-sign-araba-grid">
        <div class="cv-sig-box">
          <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:4px">
            <b style="font-size:13px">1. Elektronski podpis naročnika</b>
            <button type="button" class="mini" id="cv-sig-clear">Počisti podpis</button>
          </div>
          <canvas id="cv-sig-canvas" width="440" height="128" role="img" aria-label="Polje za lastnoročni podpis stranke"></canvas>
          <div class="muted" style="font-size:11.5px;margin-top:4px">Podpišite se s prstom na zaslonu ali z miško (če polje pustite prazno, se ob kliku ustvari elektronski žig imena).</div>
        </div>

        <div class="cv-araba-box" id="cv-araba-box">
          <b style="font-size:13px;display:block;margin-bottom:6px">2. Plačilo are (${arabaCfg.pct} % = ${fmtMoneySl(arabaEur)} €)</b>
          <div class="cv-upn-wrap">
            <div class="cv-upn-qr" id="cv-upn-qr" role="img" aria-label="Slovenski UPN QR nalog za mobilno banko">${upn.svg || ''}</div>
            <p id="cv-upn-payer-hint" class="muted" role="status" ${upn.svg ? 'hidden' : ''}>Za pravilen UPN QR vnesite plačnikovo ime, ulico in poštno številko ter kraj.</p>
            ${!paymentValid && !arabaCfg.stripeUrl ? '<p class="warn-box red" role="alert">Plačilo trenutno ni mogoče: podatki UPN (IBAN ali sklic) niso veljavni. Obrnite se na Roksal, da vam pošlje popravljeno ponudbo.</p>' : ''}
            <div class="cv-upn-meta">
              <div><span class="muted">Prejemnik:</span> <b>${escC(arabaCfg.recipient)}</b></div>
              <div><span class="muted">TRR (IBAN):</span> <code id="cv-iban-txt">${escC(arabaCfg.iban)}</code></div>
              <div><span class="muted">Sklic:</span> <code id="cv-ref-txt">${escC(arabaCfg.reference)}</code></div>
              <div><span class="muted">Znesek are:</span> <b>${fmtMoneySl(arabaEur)} €</b></div>
              <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
                ${paymentValid ? '<button type="button" class="mini" id="cv-copy-upn">📋 Kopiraj TRR in sklic</button>' : ''}
                ${arabaCfg.stripeUrl ? `<a class="btn small" id="cv-stripe-btn" href="${escC(arabaCfg.stripeUrl)}" target="_blank" rel="noopener noreferrer">💳 Plačaj aro prek Stripe</a>` : ''}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
        <button type="button" class="btn primary" id="cv-sign-btn">✍ Podpiši ponudbo in potrdi naročilo</button>
        <button type="button" class="btn" id="cv-paid-btn">💶 Potrjujem, da je ara nakazana</button>
        <button type="button" class="btn" id="cv-approve-btn">✓ Potrjujem zasnovo (brez podpisa)</button>
        <button type="button" class="btn" id="cv-comment-btn">💬 Oddaj samo komentar</button>
      </div>
      <div id="cv-sign-receipt" style="margin-top:10px">${qf?.signature ? `<div class="gs-gen-ok">✓ Ponudba podpisana: <b>${escC(qf.signature.signerName)}</b> (${escC(new Date(qf.signature.signedAt || Date.now()).toLocaleString('sl-SI'))}) · ara ${fmtMoneySl(qf.signature.arabaEur ?? arabaEur)} €</div>` : ''}</div>
      <div id="cv-feedback-log" style="margin-top:12px">${renderFbRows(fbList)}</div>
    </div>
    <div class="cv-card" id="cv-roksal-contact" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <div>
        <b style="font-size:13.5px">Roksal d.o.o. · Salon WoodCore® Savska Loka 21, 4000 Kranj</b>
        <div class="muted" style="font-size:12.5px;margin-top:2px">📞 Terase: <a href="tel:064123020">064 123 020</a> · 📞 Ograje: <a href="tel:064123030">064 123 030</a> · 📞 Fasade: <a href="tel:064120969">064 120 969</a> · ✉ <a href="mailto:info@roksal.com">info@roksal.com</a></div>
      </div>
      <button type="button" class="btn small" id="cv-open-portal-inq">📦 Novo povpraševanje & brezplačen vzorec →</button>
    </div>`;

  el('cv-open-portal-inq')?.addEventListener('click', () => {
    closeCustomerView();
    enterCustomerPortal('');
  });

  // Vezava sestavljanja po plasteh in povečave za vsako kartico
  body.querySelectorAll('.cv-card[data-card-idx]').forEach(wireLayeredBuildCard);

  // Vezava podpisnega platna (PointerEvent + Mouse + Touch, deluje tudi v brezglavih brskalnikih)
  const sigCanvas = el('cv-sig-canvas');
  let sigHasInk = false;
  let sigCtx = null;
  try { sigCtx = sigCanvas?.getContext?.('2d') || null; } catch (e) { sigCtx = null; }
  const resetSigPad = () => {
    sigHasInk = false;
    if (!sigCtx || !sigCanvas) return;
    sigCtx.fillStyle = '#ffffff';
    sigCtx.fillRect(0, 0, sigCanvas.width, sigCanvas.height);
    sigCtx.strokeStyle = '#cbd5e1';
    sigCtx.lineWidth = 1;
    sigCtx.beginPath();
    sigCtx.moveTo(20, sigCanvas.height - 26);
    sigCtx.lineTo(sigCanvas.width - 20, sigCanvas.height - 26);
    sigCtx.stroke();
  };
  resetSigPad();
  if (sigCanvas && sigCtx) {
    let pen = null;
    sigCanvas.style.touchAction = 'none';
    const ptOf = (ev) => {
      const r = sigCanvas.getBoundingClientRect();
      const s = (ev.touches && ev.touches[0]) || ev;
      return {
        x: (s.clientX - r.left) * (sigCanvas.width / Math.max(1, r.width)),
        y: (s.clientY - r.top) * (sigCanvas.height / Math.max(1, r.height)),
      };
    };
    const down = (ev) => {
      pen = ptOf(ev);
      sigHasInk = true;
      sigCtx.strokeStyle = '#1e3a8a';
      sigCtx.lineWidth = 2.4;
      sigCtx.lineCap = 'round';
      sigCtx.lineJoin = 'round';
      sigCtx.beginPath();
      sigCtx.moveTo(pen.x, pen.y);
      sigCtx.lineTo(pen.x + 0.4, pen.y + 0.4);
      sigCtx.stroke();
      try { sigCanvas.setPointerCapture?.(ev.pointerId); } catch (e) { /* sintetično */ }
      ev.preventDefault();
    };
    const move = (ev) => {
      if (!pen) return;
      const np = ptOf(ev);
      sigCtx.beginPath();
      sigCtx.moveTo(pen.x, pen.y);
      sigCtx.lineTo(np.x, np.y);
      sigCtx.stroke();
      pen = np;
      ev.preventDefault();
    };
    const up = () => { pen = null; };
    sigCanvas.addEventListener('pointerdown', down);
    sigCanvas.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    sigCanvas.addEventListener('mousedown', down);
    sigCanvas.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }
  el('cv-sig-clear')?.addEventListener('click', resetSigPad);

  // QR se izriše šele, ko so izpolnjeni vsi obvezni podatki plačnika.
  const refreshPayerQr = () => {
    const nm = el('cv-client-name')?.value?.trim() || '';
    const street = el('cv-payer-street')?.value?.trim() || '';
    const city = el('cv-payer-city')?.value?.trim() || '';
    const qrHost = el('cv-upn-qr');
    const hint = el('cv-upn-payer-hint');
    if (!qrHost) return false;
    const ready = !!(paymentValid && nm && street && city);
    qrHost.innerHTML = ready ? buildUpnQrSVG({
      payerName: nm, payerStreet: street, payerCity: city,
      amountEur: arabaEur, iban: arabaCfg.iban, reference: arabaCfg.reference,
      recipientName: arabaCfg.recipient, recipientStreet: arabaCfg.recipientStreet,
      recipientCity: arabaCfg.recipientCity,
      purpose: `Ara ${arabaCfg.pct}% ponudba ${p.orderNumber || p.number || 'WPC'}`,
    }).svg : '';
    if (hint) hint.hidden = ready;
    return ready;
  };
  ['cv-client-name', 'cv-payer-street', 'cv-payer-city'].forEach((id) => {
    el(id)?.addEventListener('input', refreshPayerQr);
    el(id)?.addEventListener('change', refreshPayerQr);
  });

  el('cv-copy-upn')?.addEventListener('click', async () => {
    const txt = `Prejemnik: ${arabaCfg.recipient}\nIBAN: ${arabaCfg.iban}\nSklic: ${arabaCfg.reference}\nZnesek are: ${fmtMoneySl(arabaEur)} EUR`;
    try { await navigator.clipboard?.writeText?.(txt); } catch (e) { /* tiho */ }
    toast('Podatki za UPN nakazilo (IBAN + sklic + znesek) kopirani');
  });

  let usedStripe = false;
  el('cv-stripe-btn')?.addEventListener('click', () => { usedStripe = true; });

  const refreshPipelineUI = (flowObj) => {
    const oldPipe = el('cv-pipeline');
    if (oldPipe) oldPipe.outerHTML = renderQuotePipelineHTML(flowObj);
  };

  el('cv-sign-btn')?.addEventListener('click', async () => {
    const signerName = el('cv-client-name')?.value?.trim() || p.client || 'Stranka';
    const comment = el('cv-client-comment')?.value?.trim() || '';
    if (!usedStripe && !refreshPayerQr()) {
      const rec = el('cv-sign-receipt');
      if (rec) rec.textContent = 'Za potrditev ponudbe vnesite ime, ulico ter poštno številko in kraj plačnika, da bo UPN QR popoln.';
      el('cv-client-name')?.focus();
      toast('Manjkajo obvezni podatki plačnika za UPN QR.');
      return;
    }
    if (!sigHasInk || !sigCanvas || !sigCanvas.toDataURL) {
      const rec = el('cv-sign-receipt');
      if (rec) rec.textContent = 'Za podpis ponudbe morate podpis ročno narisati v podpisnem polju.';
      toast('Podpis manjka. Podpišite se ročno v polje.');
      return;
    }
    let sigData = '';
    try { sigData = sigCanvas.toDataURL('image/png'); } catch (e) {
      const rec = el('cv-sign-receipt');
      if (rec) rec.textContent = 'Podpisa ni bilo mogoče prebrati. Poskusite znova.';
      return;
    }
    const gId = getVerifiedGoogleIdentity();
    const signBtn = el('cv-sign-btn');
    if (signBtn) { signBtn.disabled = true; signBtn.textContent = 'Shranjujem podpis …'; }
    const signResult = await recordQuoteSignature({
      signerName, comment, sigData,
      payerStreet: el('cv-payer-street')?.value?.trim() || '',
      payerCity: el('cv-payer-city')?.value?.trim() || '',
      arabaPct: arabaCfg.pct, arabaEur,
      arabaMethod: usedStripe ? 'stripe' : 'upn',
      paidNow: false,
      verifiedEmail: gId?.email || '',
      verifiedSub: gId?.sub || '',
      authProvider: gId?.email ? 'google' : '',
    }, _activeSharedSnap || snap);
    if (!signResult.ok) {
      if (signBtn) { signBtn.disabled = false; signBtn.textContent = 'Podpiši ponudbo'; }
      const rec = el('cv-sign-receipt');
      if (rec) rec.textContent = signResult.error || 'Centralna hramba ni potrdila podpisa.';
      toast(signResult.error || 'Centralna hramba ni potrdila podpisa.');
      return;
    }
    const { snap: updated, quoteFlow } = signResult;
    if (signBtn) signBtn.textContent = 'Podpis shranjen';
    if (_activeSharedSnap) _activeSharedSnap = updated;
    if (el('cv-client-comment')) el('cv-client-comment').value = '';
    refreshPipelineUI(quoteFlow);
    const rec = el('cv-sign-receipt');
    if (rec) {
      rec.innerHTML = `<div class="gs-gen-ok">✓ Hvala, <b>${escC(signerName)}</b>${gId?.email ? ` <span class="google-verified-pill">✓ ${escC(gId.email)}</span>` : ''}! Ponudba je podpisana (${escC(new Date().toLocaleTimeString('sl-SI'))}). Za začetek izdelave nakažite aro <b>${fmtMoneySl(arabaEur)} €</b> s skeniranjem UPN QR kode${arabaCfg.stripeUrl ? ' ali prek Stripe' : ''}.</div>`;
    }
    const logHost = el('cv-feedback-log');
    if (logHost) logHost.innerHTML = renderFbRows(updated.feedback || []);
    toast(`Ponudba podpisana (${signerName}) – stanje: Podpisano`);
  });

  el('cv-paid-btn')?.addEventListener('click', async () => {
    const signerName = el('cv-client-name')?.value?.trim() || p.client || 'Stranka';
    if (!getQuoteFlow(_activeSharedSnap).signedAt) {
      toast('Pred prijavo plačila najprej podpišite ponudbo.');
      el('cv-sign-btn')?.focus();
      return;
    }
    const notice = await markQuotePaid(`Sporočilo kupca o nakazilu (${signerName})`, _activeSharedSnap || snap, { byCustomer: true });
    if (!notice.ok) { toast(notice.error); return; }
    refreshPipelineUI(notice.quoteFlow);
    const rec = el('cv-sign-receipt');
    if (rec) {
      rec.innerHTML = `<div class="gs-gen-ok">💶 Sporočilo o nakazilu (${fmtMoneySl(arabaEur)} €) je poslano. Plačilo bo potrdila Pisarna.</div>`;
    }
    toast('Obvestilo o nakazilu je shranjeno; čaka na potrditev Pisarne.');
  });

  const submitFb = async (status) => {
    const author = el('cv-client-name')?.value?.trim() || p.client || 'Stranka';
    const comment = el('cv-client-comment')?.value?.trim() || '';
    if (status === 'comment' && !comment) {
      toast('Vnesite komentar ali kliknite Podpiši ponudbo');
      el('cv-client-comment')?.focus();
      return;
    }
    const feedback = await recordClientFeedback({ author, status, comment }, _activeSharedSnap || snap);
    if (!feedback.ok) { toast(feedback.error || 'Centralna hramba ni potrdila odziva.'); return; }
    const { snap: updated } = feedback;
    if (_activeSharedSnap) _activeSharedSnap = updated;
    if (el('cv-client-comment')) el('cv-client-comment').value = '';
    const logHost = el('cv-feedback-log');
    if (logHost) logHost.innerHTML = renderFbRows(updated.feedback || []);
    toast(status === 'approved'
      ? `Hvala, ${author}! Zasnova je označena kot potrjena.`
      : `Komentar stranke (${author}) je zabeležen.`);
  };
  el('cv-approve-btn')?.addEventListener('click', () => submitFb('approved'));
  el('cv-comment-btn')?.addEventListener('click', () => submitFb('comment'));
  el('cv-google-verify')?.addEventListener('click', () => startGoogleOAuth('stranka'));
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
  try { navigator.serviceWorker.register('/sw.js').catch(() => { /* okolje brez SW */ }); } catch (e) { /* tiho */ }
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
    if (el('customer-portal') && !el('customer-portal').hidden) return;
    if (el('customer-view') && !el('customer-view').hidden) return;
    if (document.querySelector('.modal.open')) return;
    const tag = ev.target && ev.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target?.isContentEditable;
    if (!typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      if (ev.key === '6') {
        ev.preventDefault();
        document.querySelector('.tab-btn[data-tab="draw"]')?.click();
        syncMonterRouteFromActiveControls();
        return;
      }
      if (ev.key === '7') {
        ev.preventDefault();
        document.querySelector('.tab-btn[data-tab="model"]')?.click();
        syncMonterRouteFromActiveControls();
        return;
      }
    }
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
    if (el('customer-portal') && !el('customer-portal').hidden) return;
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

  // orodja (8 primarnih + 18 v meniju »Več orodij«)
  document.querySelectorAll('.tool').forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  bus.on('tool', ({ tool }) => {
    document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    const more = el('ed-more-tools');
    const moreSum = el('ed-more-summary');
    const secBtn = more?.querySelector(`.tool[data-tool="${tool}"]`);
    if (secBtn && more) {
      more.open = true;
      if (moreSum) moreSum.textContent = `Več orodij · aktivno: ${secBtn.textContent.replace(/\s+/g, ' ').trim()}`;
    } else if (moreSum) {
      moreSum.textContent = 'Več orodij (18)';
    }
  });

  // Inšpektor (Izbor vs Sloji & snap) + mobilni/tablični predal (drawer pri ≤1100 px)
  const setInspMode = (mode) => {
    document.querySelectorAll('.ed-insp-tab').forEach(b => {
      const act = b.dataset.insp === mode;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', act ? 'true' : 'false');
    });
    document.querySelectorAll('.ed-insp-pane').forEach(p => {
      p.classList.toggle('active', p.dataset.inspPane === mode);
    });
  };
  document.querySelectorAll('.ed-insp-tab').forEach(b => {
    b.addEventListener('click', () => setInspMode(b.dataset.insp));
  });
  let lastDrawerTrigger = null;
  const setDrawerOpen = (open) => {
    const insp = el('ed-inspector');
    const bd = el('ed-drawer-backdrop');
    const btn = el('btn-ed-inspector');
    if (!insp) return;
    if (open) lastDrawerTrigger = document.activeElement;
    insp.classList.toggle('drawer-open', !!open);
    if (bd) bd.hidden = !open;
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    // WCAG 2.4.11: ko je predal odprt kot prekrivni sloj, ozadje risalnika postane inert
    const layout = insp.closest('.ed-wrap, .editor-layout');
    if (layout) {
      layout.querySelectorAll(':scope > :not(#ed-inspector):not(#ed-drawer-backdrop)').forEach(sib => {
        if (open) sib.setAttribute('inert', '');
        else sib.removeAttribute('inert');
      });
    }
    if (open) {
      (el('btn-ed-inspector-close') || insp.querySelector('button, input, select, [tabindex]:not([tabindex="-1"])'))?.focus?.();
    } else if (lastDrawerTrigger) {
      (lastDrawerTrigger || btn)?.focus?.();
      lastDrawerTrigger = null;
    }
  };
  el('btn-ed-inspector')?.addEventListener('click', () => {
    setDrawerOpen(!el('ed-inspector')?.classList.contains('drawer-open'));
  });
  el('btn-ed-inspector-close')?.addEventListener('click', () => setDrawerOpen(false));
  el('ed-drawer-backdrop')?.addEventListener('click', () => setDrawerOpen(false));
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && el('ed-inspector')?.classList.contains('drawer-open')) {
      setDrawerOpen(false);
    }
  });

  // kontekstne ikone ob izboru elementa v risalniku (vzorec Fusion/Figma)
  el('ed-ctx-copy')?.addEventListener('click', () => setTool('copy'));
  el('ed-ctx-3d')?.addEventListener('click', () => {
    const ids = getSelection();
    const e = ids.length ? findEntity(ids[0]) : null;
    if (e && e.componentId) focusBomRow(e.componentId);
    else document.querySelector('.tab-btn[data-tab="model"]')?.click();
  });
  el('ed-ctx-del')?.addEventListener('click', () => {
    const ids = getSelection();
    if (!ids.length) return;
    pushUndo();
    const view = activeView();
    view.entities = view.entities.filter(x => !ids.includes(x.id));
    view.dims = view.dims.filter(d => !(d.refs || []).some(r => r && ids.includes(r.e)));
    clearSelection();
    commit();
    renderPropPanel();
    renderDimList();
    requestRender();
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

  // izbira -> lastnosti + samodejni preklop inšpektorja na »Izbor« + prečna povezava
  bus.on('selection', () => {
    const ids = getSelection();
    const ctxBar = el('ed-ctx-tools');
    if (ctxBar) ctxBar.hidden = !ids.length;
    if (ids.length) {
      setInspMode('select');
      const e = findEntity(ids[0]);
      if (e && e.componentId) bus.emit('comp-select', e.componentId);
    }
    renderPropPanel();
  });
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
    host.innerHTML = `<div class="empty-box">
      <b>Nič ni izbrano v risbi.</b>
      <div class="muted" style="margin:4px 0 8px">Kliknite element na platnu ali začnite z risanjem:</div>
      <div class="row" style="gap:6px">
        <button type="button" class="btn small primary" id="prop-empty-line" aria-label="Začni risati črto">╱ Nariši črto</button>
        <button type="button" class="btn small" id="prop-empty-rect" aria-label="Začni risati pravokotnik">▭ Pravokotnik</button>
        <button type="button" class="btn small" id="prop-empty-layers" aria-label="Prikaži sloje in pripenjanje">Sloji &amp; snap</button>
      </div>
    </div>`;
    el('prop-empty-line')?.addEventListener('click', () => setTool('line'));
    el('prop-empty-rect')?.addEventListener('click', () => setTool('rect'));
    el('prop-empty-layers')?.addEventListener('click', () => document.querySelector('.ed-insp-tab[data-insp="scene"]')?.click());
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
          <label class="grow">T${i + 1} x <input id="prop-px-${i}" data-px="${i}" value="${round(p.x, 1)}"></label>
          <label class="grow">y <input id="prop-py-${i}" data-py="${i}" value="${round(p.y, 1)}"></label>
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
    if (isMonterMode()) return;
    document.querySelector('.tab-btn[data-tab="office"]')?.click();
  });
  el('qc-badge')?.addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    document.querySelector('.osub[data-o="qc"]')?.click();
  });
  el('btn-help')?.addEventListener('click', () => {
    import('./help.js').then(m => m.openHelpCenter()).catch(() => el('modal-help')?.classList.add('open'));
  });
  el('help-close')?.addEventListener('click', () => el('modal-help')?.classList.remove('open'));
  const syncQuoteMetaUI = () => {
    const set = (id, val) => { const n = el(id); if (n && document.activeElement !== n && n.value !== (val || '')) n.value = val || ''; };
    set('q-client', state.project.client || '');
    set('q-objekt', state.project.objekt || '');
    set('q-number', state.project.number || '');
    // datuma ne briši iz UI, če v stanju ni nastavljen (UI privzame današnji)
    if (state.project.date) set('q-date', state.project.date);
  };
  const bindQuoteMetaUI = () => {
    // privzeti datum (samo UI) – če ni nastavljen, pokaži danes
    if (!state.project.date) {
      const d = new Date();
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const n = el('q-date'); if (n && !n.value) n.value = iso;
    }
    const bind = (id, key) => {
      const n = el(id);
      if (!n || n.dataset.bound === '1') return;
      n.dataset.bound = '1';
      n.addEventListener('input', () => {
        state.project[key] = n.value;
        // keep project modal in sync if open/loaded later
        const modalMap = { client: 'proj-client', objekt: 'proj-objekt', number: 'proj-number' };
        const mid = modalMap[key];
        if (mid && el(mid) && el(mid).value !== n.value) el(mid).value = n.value;
      });
      n.addEventListener('change', () => { state.project[key] = n.value; commit(); });
    };
    bind('q-client', 'client');
    bind('q-objekt', 'objekt');
    bind('q-number', 'number');
    bind('q-date', 'date');
    syncQuoteMetaUI();
  };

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
    syncQuoteMetaUI();
    el('modal-project').classList.remove('open');
    toast('Podatki projekta shranjeni');
  });
  bindQuoteMetaUI();
  bus.on('change', syncQuoteMetaUI);
  for (const id of ['modal-help', 'modal-project', 'modal-templates']) {
    el(id)?.addEventListener('click', (ev) => {
      if (ev.target === el(id)) el(id).classList.remove('open');
    });
  }
  // dostopnost: Escape zapre odprto modalno okno in povrne fokus
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    const openModal = document.querySelector('.modal.open');
    if (openModal) {
      openModal.classList.remove('open');
      (_lastModalTrigger || el('btn-help'))?.focus?.();
      return;
    }
    const cv = el('customer-view');
    if (cv && !cv.hidden) {
      closeCustomerView();
    }
  });
}

let _lastModalTrigger = null;
function wireFocusTrap() {
  if (typeof document === 'undefined') return;
  // Normalize every modal (including those opened by feature modules): label, focus, and isolate the background.
  const syncModalA11y = () => {
    const open = [...document.querySelectorAll('.modal.open')];
    if (open.length > 1) open.slice(0, -1).forEach(modal => modal.classList.remove('open'));
    document.querySelectorAll('.modal').forEach((modal) => {
      const title = modal.querySelector('.modal-box h1, .modal-box h2, .modal-box h3');
      if (!modal.hasAttribute('aria-label') && !modal.hasAttribute('aria-labelledby') && title) {
        if (!title.id) title.id = `${modal.id || 'modal'}-title`;
        modal.setAttribute('aria-labelledby', title.id);
      }
      modal.querySelector('.modal-box')?.setAttribute('tabindex', '-1');
    });
    document.querySelectorAll('.tb-menu[open]').forEach(menu => menu.removeAttribute('open'));
    const active = open.at(-1) || null;
    const cpVisible = !!(el('customer-portal') && !el('customer-portal').hidden);
    const cvVisible = !!(el('customer-view') && !el('customer-view').hidden);
    document.querySelectorAll('body > *').forEach(node => {
      if (node === active || node.contains(active) || node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
      if (node.classList?.contains('nav-host') || node.classList?.contains('flow-host')) {
        node.setAttribute('inert', '');
        return;
      }
      if (!active && (cpVisible || cvVisible) && (node.classList?.contains('topbar') || node.id === 'main-content')) {
        node.setAttribute('inert', '');
        return;
      }
      if (active) node.setAttribute('inert', ''); else node.removeAttribute('inert');
    });
    if (active && !active.contains(document.activeElement)) {
      const target = active.querySelector('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || active.querySelector('.modal-box');
      target?.focus?.();
      // Some lazy modal modules finish opening after the class mutation; reassert focus after their handler.
      setTimeout(() => {
        if (active.classList.contains('open') && !active.contains(document.activeElement)) {
          (active.querySelector('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || active.querySelector('.modal-box'))?.focus?.();
        }
      }, 0);
    }
  };
  const modalObserver = new document.defaultView.MutationObserver(syncModalA11y);
  document.querySelectorAll('.modal').forEach(m => modalObserver.observe(m, {attributes:true, attributeFilter:['class']}));
  syncModalA11y();
  document.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('button, [role="button"]') : null;
    if (btn && !btn.closest('.modal') && !btn.closest('#customer-view')) {
      _lastModalTrigger = btn;
    }
  }, true);
  document.addEventListener('click', () => {
    setTimeout(() => {
      const modal = document.querySelector('.modal.open');
      if (!modal || modal.contains(document.activeElement)) return;
      (modal.querySelector('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || modal.querySelector('.modal-box'))?.focus?.();
    }, 0);
  });

  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const getActiveTrap = () => {
    const cv = el('customer-view');
    if (cv && !cv.hidden) return cv;
    const m = document.querySelector('.modal.open');
    if (m) return m;
    const insp = el('ed-inspector');
    if (insp && insp.classList.contains('drawer-open')) return insp;
    return null;
  };
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab') return;
    const trap = getActiveTrap();
    if (!trap) return;
    const nodes = [...trap.querySelectorAll(FOCUSABLE)].filter(n => !n.closest('[hidden]') && !n.closest('[inert]') && getComputedStyle(n).display !== 'none' && getComputedStyle(n).visibility !== 'hidden');
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const cur = document.activeElement;
    if (!trap.contains(cur)) {
      ev.preventDefault();
      (ev.shiftKey ? last : first).focus();
      return;
    }
    if (ev.shiftKey && cur === first) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && cur === last) {
      ev.preventDefault();
      first.focus();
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

// ---- pametni vnosi + sprotna validacija s pojasnilom Kaj → Zakaj → Kako popraviš (#3, #14) ----
const FIELD_RULES = {
  'wf-height': { min: 300, max: 3000, rec: 1800, unit: 'mm', why: 'Višina nad 3000 mm močno poveča vetrni moment na stebre in sidra.', fix: 'Izberite višino med 600 in 2400 mm (standardno 1800 mm).' },
  'wf-post-spacing': { min: 600, max: 2500, rec: 1800, unit: 'mm', why: 'Prevelik razmik stebrov povzroči poves WPC desk in preobremenitev sider ob vetru.', fix: 'Priporočamo razmik 1500–2000 mm (pri močni burji do 1500 mm).' },
  'wf-gap': { min: 2, max: 25, rec: 5, unit: 'mm', why: 'WPC profili se temperaturno raztezajo; brez reže pride do napenjanja in ukrivljanja.', fix: 'Nastavite dilatacijsko režo 4–6 mm.' },
  'wf-handrail-height': { min: 500, max: 1400, rec: 1000, unit: 'mm', why: 'Varovalna višina držala mora ustrezati ergonomiji in varnosti.', fix: 'Standardna višina držala je 900–1100 mm.' },
  'd-l': { min: 500, max: 60000, rec: 6000, unit: 'mm', why: 'Dolžina terase zunaj meja povzroči nerealno mrežo podkonstrukcije.', fix: 'Vnesite dolžino v milimetrih (npr. 6000 mm ali 6 m).' },
  'd-w': { min: 500, max: 30000, rec: 4000, unit: 'mm', why: 'Širina terase mora omogočati vsaj dva nosilca podkonstrukcije.', fix: 'Vnesite širino med 500 in 30000 mm (npr. 4000 mm).' },
  'd-gap': { min: 3, max: 12, rec: 5, unit: 'mm', why: 'Premajhna reža zadržuje vodo in prepreči raztezanje desk; prevelika je nevarna za hojo.', fix: 'Priporočena reža med deskami terase je 5–6 mm.' },
  'd-wallgap': { min: 10, max: 60, rec: 15, unit: 'mm', why: 'Ob steni je nujna dilatacija vsaj 10 mm za raztezanje in odvodnjavanje.', fix: 'Nastavite odmik od stene 10–20 mm.' },
  'd-joist-spacing': { min: 150, max: 500, rec: 350, unit: 'mm', why: 'Pri razmiku letev nad 400–500 mm se WPC deska pod obremenitvijo upogiba čez L/300.', fix: 'Za WPC deske 21 mm uporabite razmik letev 300–400 mm.' },
  'd-support-spacing': { min: 300, max: 2000, rec: 800, unit: 'mm', why: 'Prevelik razpon med podnožji preobremeni podkonstrukcijsko letev.', fix: 'Za WPC letve 40×60 nastavite 500–800 mm, za jeklo do 1500 mm.' },
  'd-slope': { min: 0, max: 8, rec: 1.5, unit: '%', why: 'Brez minimalnega padca zastaja voda, nad 5 % pa je površina neprijetna.', fix: 'Priporočen padec za odvodnjavanje je 1–2 %.' },
  's-h': { min: 180, max: 6000, rec: 1200, unit: 'mm', why: 'Skupna višina določa število stopnic po Blondelovem pravilu (2V + G ≈ 630 mm).', fix: 'Vnesite skupno višino v mm (vsaj 180 mm za eno stopnico).' },
  's-len': { min: 250, max: 15000, rec: 2100, unit: 'mm', why: 'Prekratka tlorisna dolžina povzroči prestrme in nevarne stopnice.', fix: 'Povečajte tlorisno dolžino (približno 270–300 mm na stopnico).' },
  's-w': { min: 500, max: 2500, rec: 1000, unit: 'mm', why: 'Preozke stopnice otežujejo prehod, preširoke pa zahtevajo vmesno tetivo.', fix: 'Priporočena uporabna širina stopnic je 900–1200 mm.' },
  's-overhang': { min: 0, max: 40, rec: 25, unit: 'mm', why: 'Previs nad 40 mm brez podpore tvega odlom prednjega roba WPC deske.', fix: 'Nastavite prednji previs pohoda med 20 in 30 mm.' },
  'fa-len': { min: 500, max: 60000, rec: 8000, unit: 'mm', why: 'Dolžina fasadnega polja mora biti med 0,5 m in 60 m.', fix: 'Vnesite dolžino stene v mm (npr. 8000).' },
  'fa-h': { min: 500, max: 25000, rec: 3000, unit: 'mm', why: 'Višina fasade vpliva na vetrni tlak in vertikalno sidranje.', fix: 'Vnesite višino v mm (npr. 3000).' },
  'fa-batten-spacing': { min: 150, max: 650, rec: 400, unit: 'mm', why: 'Prevelik razmik podkonstrukcijskih letev povzroči valovanje fasadne obloge.', fix: 'Uporabite razmik letev 350–500 mm.' },
  'fa-vent': { min: 20, max: 80, rec: 30, unit: 'mm', why: 'Prezračevalni kanal pod 20 mm ne odvaja kondenza za WPC oblogo.', fix: 'Zagotovite prezračevalni sloj vsaj 25–30 mm z mrežico spodaj/zgoraj.' },
  'fa-anchor-spacing': { min: 150, max: 1000, rec: 600, unit: 'mm', why: 'Redko sidranje ne prenese srka vetra na vogalih objekta.', fix: 'Priporočamo sidranje na 400–600 mm.' },
  'cut-kerf': { min: 0, max: 12, rec: 3, unit: 'mm', why: 'Širina žaginega lista nad 12 mm ni običajna za krožne žage.', fix: 'Običajna debelina lista je 2,8–4 mm.' },
  'cut-min-offcut': { min: 50, max: 3000, rec: 300, unit: 'mm', why: 'Meja določa, katere ostanke delavnica shrani za naslednja naročila.', fix: 'Priporočena meja uporabnega ostanka je 250–500 mm.' },
};

let formDirty = false;

function renderFieldError(inp, errObj) {
  const lbl = inp.closest('label');
  if (!lbl) return;
  let box = lbl.querySelector('.field-err');
  if (!errObj) {
    inp.classList.remove('invalid');
    inp.removeAttribute('aria-invalid');
    inp.title = '';
    if (box) box.remove();
    return;
  }
  inp.classList.add('invalid');
  inp.setAttribute('aria-invalid', 'true');
  inp.title = `${errObj.what} — ${errObj.why} ${errObj.how}`;
  const adv = inp.closest('details.adv-params');
  if (adv && !adv.open) adv.open = true;
  if (!box) {
    box = document.createElement('div');
    box.className = 'field-err';
    box.setAttribute('role', 'alert');
    lbl.appendChild(box);
  }
  box.innerHTML = `<span><b>${errObj.what}</b> · ${errObj.why} <em>${errObj.how}</em></span>` +
    (errObj.fixVal != null ? ` <button type="button" class="mini field-fix-btn">Nastavi ${String(errObj.fixVal).replace('.', ',')} ${errObj.unit || ''}</button>` : '');
  box.querySelector('.field-fix-btn')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    inp.value = String(errObj.fixVal);
    inp.dispatchEvent(new window.Event('input', { bubbles: true }));
    inp.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}

function validateField(inp) {
  if (!inp) return true;
  const rule = FIELD_RULES[inp.id];
  const mn = rule ? rule.min : (inp.dataset.min != null ? parseFloat(inp.dataset.min) : null);
  const mx = rule ? rule.max : (inp.dataset.max != null ? parseFloat(inp.dataset.max) : null);
  if (mn == null || mx == null) return true;
  const raw = String(inp.value ?? '').trim();
  if (raw === '') {
    renderFieldError(inp, {
      what: 'Manjkajoča vrednost',
      why: rule?.why || 'Polje ne sme biti prazno za pravilen izračun geometrije.',
      how: rule?.fix || `Vnesite število med ${mn} in ${mx} mm.`,
      fixVal: rule?.rec ?? mn,
      unit: rule?.unit || 'mm',
    });
    return false;
  }
  // če uporabnik še tipka mersko enoto (npr. "6 m") ali izraz, počakamo na pretvorbo ob change
  if (/[a-zA-Z+\-*/()]/.test(raw) && !/^-?\d/.test(raw)) return true;
  const v = parseFloat(raw.replace(',', '.'));
  if (!isFinite(v) && !/[a-zA-Z]/.test(raw)) {
    renderFieldError(inp, {
      what: 'Neveljaven številski vnos',
      why: 'Polje pričakuje številsko mero (ali vnos z enoto, npr. 4,5 m).',
      how: rule?.fix || `Vnesite vrednost med ${mn} in ${mx}.`,
      fixVal: rule?.rec ?? mn,
      unit: rule?.unit || 'mm',
    });
    return false;
  }
  if (isFinite(v) && (v < mn || v > mx)) {
    const unit = rule?.unit || 'mm';
    renderFieldError(inp, {
      what: `Vrednost ${String(v).replace('.', ',')} ${unit} je zunaj priporočenega območja (${mn}–${mx} ${unit})`,
      why: rule?.why || 'Vrednost zunaj dovoljenih meja lahko povzroči konstrukcijsko ali montažno neskladnost.',
      how: rule?.fix || `Uporabite vrednost med ${mn} in ${mx} ${unit}.`,
      fixVal: rule?.rec ?? Math.min(mx, Math.max(mn, Math.round(v))),
      unit,
    });
    return false;
  }
  renderFieldError(inp, null);
  return true;
}

function validateTextareaSyntax(ta) {
  if (!ta || ta.id !== 'wf-segments') return;
  const lines = String(ta.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const badLine = lines.findIndex(ln => {
    const p = ln.split(/[;,\s]+/);
    const len = parseFloat((p[0] || '').replace(',', '.'));
    return !isFinite(len) || len < 200 || len > 100000;
  });
  if (!lines.length || badLine >= 0) {
    renderFieldError(ta, {
      what: !lines.length ? 'Ni vnesenih odsekov ograje' : `Vrstica ${badLine + 1} nima veljavne dolžine (200–100000 mm)`,
      why: 'Generator ograje potrebuje vsaj en odsek v obliki dolžina,kot,naklon.',
      how: 'Primer pravilnega vnosa: 6000,90,0 (dolžina v mm, kot v °, naklon v %).',
      fixVal: !lines.length ? '6000,0,0' : null,
      unit: '',
    });
  } else {
    renderFieldError(ta, null);
  }
}

function enhanceFormInputs() {
  for (const [id, r] of Object.entries(FIELD_RULES)) {
    const inp = el(id);
    if (inp && inp.dataset.min == null) {
      inp.dataset.min = String(r.min);
      inp.dataset.max = String(r.max);
    }
  }
  document.querySelectorAll('#tab-build input, #tab-measure input, #cut-panel input').forEach(inp => {
    if (inp.dataset.smart) return;
    inp.dataset.smart = '1';
    inp.addEventListener('change', () => {
      // Ročni vnos mer ima strogo parser-validacijo v measure.js; ne normaliziraj ga s parseFloat/parseLen, ki sprejme pripone kot "10mmxyz".
      if (inp.id === 'meas-value') return;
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
    inp.addEventListener('input', () => {
      if (inp.closest('#tab-build')) formDirty = true;
      validateField(inp);
    });
    validateField(inp);
  });
  const wfSeg = el('wf-segments');
  if (wfSeg && !wfSeg.dataset.smartTa) {
    wfSeg.dataset.smartTa = '1';
    // Validacija šele ob prvem vnosu ali izgubi fokusa (brez rdeče napake ob prvem obisku pred vnosom)
    wfSeg.addEventListener('input', () => { formDirty = true; validateTextareaSyntax(wfSeg); });
    wfSeg.addEventListener('blur', () => { if (String(wfSeg.value || '').trim()) validateTextareaSyntax(wfSeg); });
    bus.on('change', () => {
      if (wfSeg.classList.contains('invalid') && String(wfSeg.value || '').trim()) validateTextareaSyntax(wfSeg);
    });
  }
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

// ---- kontekstualna pomoč (? značke z oblačkom na klik/fokus/lebdenje — #4) ----
const FIELD_TIPS = {
  'wf-segments': 'Vsaka vrstica je odsek: dolžina (mm), kot naslednjega odseka (°), naklon (%). Primer: 5000,90,0.',
  'wf-height': 'Skupna višina ograje od tal/podlage v mm (standardno 1200–1800 mm; ob močni burji preverite vetrni izračun).',
  'wf-gates': 'Vsaka vrstica so vrata: št. odseka, pozicija od začetka (mm), širina vrat (mm). Primer: 1,2000,1000.',
  'wf-post-spacing': 'Največji dovoljeni osni razmik stebrov (priporočeno 1500–2000 mm). Vogalni steber se šteje enkrat.',
  'wf-gap': 'Dilatacijska reža med WPC deskami ograje (priporočeno 4–6 mm zaradi toplotnega raztezanja).',
  'wf-mount': 'Način temeljenja/sidranja stebrov: prirobnica na betonski venec ali točkovni vkop v beton C25/30.',
  'd-l': 'Dolžina terase v mm (lahko vpišete tudi npr. 6 m ali izraz 4500+1500).',
  'd-w': 'Širina terase od stene objekta navzven v mm.',
  'd-gap': 'Reža med deskami terase za odtekanje vode in raztezanje (standardno 5 mm s skritimi sponkami).',
  'd-poly': 'Vsaka vrstica je vogal poligona: x,y (mm). Zaporedje določa obliko L / U / nepravilne terase.',
  'd-obstacles': 'Vsaka vrstica je ovira: x,y,širina,višina,ime (mm). Program okoli nje samodejno izreže deske in doda obrobo.',
  'd-wallgap': 'Obvezna dilatacija ob fasadi/steni: najmanj 10 mm (priporočeno 15 mm), da konstrukcija ne pritiska v steno.',
  'd-joist-spacing': 'Osni razmik podkonstrukcijskih letev (za WPC 21 mm priporočeno 300–400 mm po izračunu L/300).',
  'd-support-spacing': 'Razmik nastavljivih podnožij ali točkovnih podpor vzdolž podkonstrukcijske letve (500–800 mm za WPC letev).',
  'd-slope': 'Vzdolžni padec terase (1–2 % stran od objekta) preprečuje zastajanje meteorne vode.',
  'fa-openings': 'Vsaka vrstica je odprtina v fasadi: x,y,širina,višina,vrsta (okno/vrata v mm).',
  'fa-obstacles': 'Vsaka vrstica je preboj/ovira: x,y,širina,višina,ime (žleb, cev, zunanja enota klime …).',
  'fa-vent': 'Prezračevalni kanal za WPC fasado (25–40 mm) omogoča odvod vlage in hlajenje obloge poleti.',
  'fa-batten-spacing': 'Osni razmik nosilnih letev fasade (priporočeno 350–500 mm).',
  'fa-anchor-spacing': 'Vertikalni razmik sider v nosilno steno (400–600 mm, odvisno od podlage: beton, opeka, les).',
  's-h': 'Skupna višinska razlika od spodnjih do zgornjih tal v mm – program sam izračuna optimalno število stopnic.',
  's-len': 'Razpoložljiva tlorisna dolžina stopnišča v mm.',
  's-opening': 'Dolžina stropne odprtine (mm) za kontrolo svetle prehodne višine (≥ 2000 mm); 0 = zunanje stopnice.',
  's-overhang': 'Prednji previs pohodne deske čez čelo stopnice (priporočeno 20–30 mm).',
  'cut-kerf': 'Debelina žaginega lista (izguba pri vsakem rezu v mm, običajno 3 mm).',
  'cut-strategy': 'FFD razvrsti najdaljše kose najprej; BFD poišče palico z najmanjšim preostankom.',
  'cut-min-offcut': 'Ostanki krajši od te dolžine se štejejo kot odpad in se ne vračajo v skladišče.',
  'meas-value': 'Mero lahko vpišete kot 4500, 450 cm ali 4,5 m – program jo pretvori v milimetre.',
  'cal-dist': 'Dejanska izmerjena razdalja med označenima točkama na fotografiji (npr. širina podboja 900 mm).',
};

let helpPopBound = false;
function enhanceTips() {
  for (const [id, tip] of Object.entries(FIELD_TIPS)) {
    const inp = document.getElementById(id);
    if (!inp) continue;
    if (!inp.dataset.tip) inp.dataset.tip = tip;
    const lbl = inp.closest('label');
    if (!lbl || lbl.querySelector('.help-q')) continue;
    // Ohranimo programsko oznako polja (WCAG 3.3.2 / 4.1.2), preden v <label> vstavimo gumb ?
    if (!lbl.htmlFor && inp.id) lbl.htmlFor = inp.id;
    if (!inp.hasAttribute('aria-label')) {
      const lblTxt = (lbl.childNodes[0]?.textContent || '').replace(/\s+/g, ' ').trim();
      if (lblTxt) inp.setAttribute('aria-label', lblTxt);
    }
    const wrap = document.createElement('span');
    wrap.className = 'help-wrap';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'help-q';
    btn.textContent = '?';
    btn.setAttribute('aria-label', 'Pomoč: ' + tip);
    btn.setAttribute('aria-expanded', 'false');
    const pop = document.createElement('span');
    pop.className = 'help-pop';
    pop.setAttribute('role', 'tooltip');
    pop.textContent = tip;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const willOpen = !wrap.classList.contains('open');
      document.querySelectorAll('.help-wrap.open').forEach(w => {
        w.classList.remove('open');
        w.querySelector('.help-q')?.setAttribute('aria-expanded', 'false');
      });
      wrap.classList.toggle('open', willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    wrap.append(btn, pop);
    inp.insertAdjacentElement('beforebegin', wrap);
  }
  if (!helpPopBound && typeof document !== 'undefined') {
    helpPopBound = true;
    document.addEventListener('click', (ev) => {
      if (ev.target.closest && ev.target.closest('.help-wrap')) return;
      document.querySelectorAll('.help-wrap.open').forEach(w => {
        w.classList.remove('open');
        w.querySelector('.help-q')?.setAttribute('aria-expanded', 'false');
      });
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        document.querySelectorAll('.help-wrap.open').forEach(w => {
          w.classList.remove('open');
          w.querySelector('.help-q')?.setAttribute('aria-expanded', 'false');
        });
      }
    });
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
  document.querySelectorAll('table.data').forEach((table) => {
    makeSortable(table);
    // CSS-rendered data tables can scroll horizontally; make the scroll region keyboard reachable.
    if (!table.hasAttribute('tabindex')) table.setAttribute('tabindex', '0');
    if (!table.hasAttribute('aria-label') && !table.caption) {
      const title = table.closest('.panel, .office-workspace-page, .tab-page')?.querySelector('h3, h4, h2');
      table.setAttribute('aria-label', title?.textContent?.trim() ? `Tabela: ${title.textContent.trim()}` : 'Podatkovna tabela');
    }
  });
}


// ---- dostopnost: id-ji polj + kazalec poti v naslovu zavihka ----
function initA11yPolish() {
  let n = 0, bn = 0;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const polish = () => {
    const root = document.body;
    if (root) {
      const stack = [root];
      while (stack.length) {
        const node = stack.pop();
        if (node.namespaceURI === SVG_NS) continue;
        const tag = node.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
          if (!node.id) node.id = 'fld-auto-' + (++n);
          const lbl = node.closest('label');
          if (lbl && !lbl.htmlFor && !node.classList.contains('param-slider')) lbl.htmlFor = node.id;
        } else if (tag === 'BUTTON') {
          if (!node.hasAttribute('aria-label')) {
            const fromTitle = (node.getAttribute('title') || '').trim();
            const cloneText = (node.textContent || '').replace(/\s+/g, ' ').trim();
            node.setAttribute('aria-label', cloneText || fromTitle || ('Gumb ' + (++bn)));
          }
        }
        let c = node.firstElementChild;
        while (c) {
          if (c.namespaceURI !== SVG_NS) stack.push(c);
          c = c.nextElementSibling;
        }
      }
    }
    syncAriaCurrent('.tab-btn');
    syncAriaCurrent('.msub');
    syncAriaCurrent('.bsub');
    syncAriaCurrent('.osub');
    const cpHost = el('customer-portal');
    const cpActive = !!(cpHost && !cpHost.hidden);
    if (!cpActive) {
      const inPisarna = document.body.classList.contains('portal-pisarna');
      const inMonter = !inPisarna && (document.body.classList.contains('role-monter') || document.body.classList.contains('portal-monter'));
      const inOffice = el('tab-office')?.classList.contains('active') && !inMonter;
      if (inOffice) {
        const curBtn = document.querySelector('.office-workspace-navitem[aria-current="page"] .office-workspace-navlabel');
        const lbl = curBtn?.textContent?.trim() || 'Pregled';
        document.title = `${lbl} – Pisarna | Roksal`;
      } else if (inMonter) {
        const pathMatch = (typeof location !== 'undefined' ? (location.pathname || '') : '').match(/^\/monter\/([a-z0-9-]+)\/?$/i);
        const slugViewMap = {
          nalogi: { tab: 'out', sub: 'ws', title: 'Delovni nalogi' },
          delavnica: { tab: 'out', sub: 'ws', title: 'Razrez in QR' },
          razrez: { tab: 'out', sub: 'cut', title: 'Razrez' },
          kosovnica: { tab: 'out', sub: 'bom', title: 'Kosovnica' },
          risbe: { tab: 'out', sub: 'sheets', title: 'Tehnične risbe' },
          montaza: { tab: 'out', sub: 'assembly', title: 'Montaža' },
          kontrola: { tab: 'out', sub: 'qc', title: 'WoodCore kontrola' },
          specifikacija: { tab: 'out', sub: 'spec', title: 'Specifikacija' },
          dokumentacija: { tab: 'out', sub: 'doc', title: 'Dokumentacija' },
          izvoz: { tab: 'out', sub: 'ex', title: 'Izvoz CAD' },
          meritve: { tab: 'measure', sub: '', title: 'Meritve' },
          risba: { tab: 'draw', sub: '', title: '2D risba' },
          '3d': { tab: 'model', sub: '', title: '3D model' },
          stopnice: { tab: 'build', buildSub: 'stairs', title: 'Stopnice' },
          terase: { tab: 'build', buildSub: 'deck', title: 'Terase' },
          fasade: { tab: 'build', buildSub: 'facade', title: 'Fasade' },
          ograje: { tab: 'build', buildSub: 'fence', title: 'Ograje' },
        };
        const slugEntry = pathMatch ? slugViewMap[pathMatch[1].toLowerCase()] : null;
        const activeTab = document.querySelector('.tab-btn.active')?.dataset?.tab || 'out';
        const activeSub = activeTab === 'out' ? (document.querySelector('.osub.active')?.dataset?.o || 'ws') : '';
        const activeBuild = activeTab === 'build' ? (document.querySelector('.tab-btn.active')?.dataset?.sub || document.querySelector('.bsub.active')?.dataset?.b || '') : '';
        const slugMatchesActive = !!(slugEntry && slugEntry.tab === activeTab && (
          (activeTab === 'out' && (slugEntry.sub === activeSub || (slugEntry.sub === 'sheets' && activeSub === 'sheet')))
          || (activeTab === 'build' && slugEntry.buildSub === activeBuild)
          || (activeTab !== 'out' && activeTab !== 'build')
        ));
        const mTitles = { ws: 'Razrez in QR', cut: 'Razrez', bom: 'Kosovnica', sheets: 'Tehnične risbe', sheet: 'Tehnične risbe', assembly: 'Montaža', qc: 'WoodCore kontrola', spec: 'Specifikacija', doc: 'Dokumentacija', ex: 'Izvoz CAD', measure: 'Meritve', build: 'Konstrukcija', draw: '2D risba', model: '3D model' };
        const bTitles = { stairs: 'Stopnice', deck: 'Terase', facade: 'Fasade', fence: 'Ograje' };
        const lbl = (slugMatchesActive ? slugEntry.title : '') || bTitles[activeBuild] || mTitles[activeSub] || mTitles[activeTab] || 'Delovni nalogi';
        document.title = `${lbl} – Monter | Roksal`;
      } else {
        const mod = el('nav-menu-label')?.textContent?.trim() || '';
        const flow = el('flow-menu-label')?.textContent?.trim() || '';
        const bits = [mod, flow].filter(Boolean).join(' › ');
        document.title = (bits ? bits + ' – ' : '') + 'Roksal WPC Studio';
      }
    }
  };
  polish();
  const schedulePolish = () => { clearTimeout(polish._t); polish._t = setTimeout(polish, 180); };
  bus.on('change', schedulePolish);
  document.addEventListener('click', schedulePolish, true);
  if (typeof MutationObserver !== 'undefined' && document.body && !/jsdom/i.test(typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
    new MutationObserver(schedulePolish).observe(document.body, { childList: true, subtree: true });
  }
}

// ---- prilagoditev vrstice: presežek kontrol se zloži v „⋯“ (ključne ikone ↩, ↪, 🌓 in ura ostanejo vidne) ----
function initTopbarFit() {
  // Vrstni red zlaganja: najprej podvojeni/sekundarni elementi, ŠELE NA KONCU (na ozkih telefonih) ↩, ↪, 🌓 in ura shranjevanja
  const OVERFLOW = ['#sync-chip', '#btn-install', '.tb-role', '#btn-field', '#btn-settings', '#btn-help', '#btn-quick-tpl', '#save-indicator', '#btn-theme', '#tb-redo', '#tb-undo'];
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
    // Na telefonu je ⋯ dejanski glavni meni: vanj prestavimo projekt, poglede in vsa orodja.
    if (window.matchMedia?.('(max-width: 700px)').matches) {
      const mobileItems = ['.tb-project', '#nav-menu', '#flow-menu', '#sub-menu', '#tb-menu', '#btn-palette', '#value-badge', '#qc-badge', '.tb-div', '#tb-undo', '#tb-redo', '#btn-field', '#btn-theme', '#btn-settings', '#btn-install', '#btn-portal-switch', '.tb-role', '#btn-help', '#sync-chip', '#save-indicator'];
      for (const sel of mobileItems) {
        const node = pick(sel);
        if (!node || node === moreBtn || node.parentElement === moreList) continue;
        if (!homes.has(node)) homes.set(node, { parent: node.parentElement, next: node.nextSibling });
        moreList.appendChild(node);
      }
      if (moreBtn) moreBtn.hidden = false;
      return;
    }
    if (moreBtn) moreBtn.hidden = true;

    // 2) če je širina tesna, najprej zlagamo sekundarne elemente (#btn-portal-switch, #sync-chip, .tb-role …)
    const SECONDARY = ['#btn-portal-switch', '#sync-chip', '#btn-install', '.tb-role', '#btn-field', '#btn-settings', '#btn-help', '#btn-quick-tpl'];
    for (const sel of SECONDARY) {
      if (!overflowed()) break;
      const node = pick(sel);
      if (!node || node.parentElement === moreList) continue;
      if (!homes.has(node)) homes.set(node, { parent: node.parentElement, next: node.nextSibling });
      if (moreBtn) moreBtn.hidden = false;
      moreList.appendChild(node);
    }

    // 3) če še vedno primanjkuje prostora (npr. tablica/telefon < 1180 px), vklopi kompaktni način in po potrebi zloži preostanek
    if (overflowed()) {
      topbar.classList.add('tb-compact');
      for (const sel of OVERFLOW) {
        if (!overflowed()) break;
        const node = pick(sel);
        if (!node || node.parentElement === moreList) continue;
        if (!homes.has(node)) homes.set(node, { parent: node.parentElement, next: node.nextSibling });
        if (moreBtn) moreBtn.hidden = false;
        moreList.appendChild(node);
      }
    }
    if (moreBtn) moreBtn.hidden = moreList.children.length === 0;
  };
  fit();
  setTimeout(fit, 80);
  el('btn-quick-tpl')?.addEventListener('click', () => {
    el('btn-templates')?.click();
    setTimeout(() => {
      const inp = el('tpl-name');
      if (inp) {
        if (!inp.value) inp.value = (state.project?.name || 'Projekt') + ' – predloga';
        inp.focus();
        inp.select?.();
      }
    }, 60);
  });
  // Enkrat po spremembi širine ni dovolj: ob hitrem preklapljanju širin (npr. obračanje telefona,
  // odpiranje orodne vrstice) se postavitev lahko usede pozneje, zato preverimo še enkrat.
  window.addEventListener('resize', () => { clearTimeout(fit._t); fit._t = setTimeout(fit, 100); setTimeout(fit, 400); });
  // Prehod čez mejo 700 px (mobilni ⋯ meni) mora takoj preložiti elemente.
  try {
    window.matchMedia?.('(max-width: 700px)')?.addEventListener?.('change', () => setTimeout(fit, 0));
  } catch (e) { /* starejši brskalniki */ }
  bus.on('change', () => { clearTimeout(fit._c); fit._c = setTimeout(fit, 100); });
}

// ---- žeton vrednosti (po vzoru Trex: trajna cena v glavi) ----
function fmtEurSl(n) {
  const [intPart, decPart] = Number(n || 0).toFixed(2).split('.');
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + decPart;
}
function isMonterMode() {
  return (state.user?.role || state.role) === 'monter'
    || (typeof document !== 'undefined' && (document.body?.classList.contains('role-monter') || document.body?.classList.contains('portal-monter')));
}
function updateValueBadge() {
  const b = el('value-badge');
  if (!b) return;
  if (isMonterMode()) {
    b.hidden = true;
    b.textContent = '';
    b.removeAttribute('aria-label');
    b.removeAttribute('title');
    return;
  }
  b.hidden = false;
  b.setAttribute('title', 'Vrednost projekta z DDV – klik za ponudbo');
  try {
    const off = computeOffer();
    annotateLatestChangePrice(off.total);
    const bars = computeCut().groups.reduce((s, g) => s + g.barsCount, 0);
    b.innerHTML = `<span class="vb-pre">Projekt: </span><b>${fmtEurSl(off.total)} €</b><span class="vb-bars"> · ${bars} palic</span>`;
    b.setAttribute('aria-label', `Projekt: ${fmtEurSl(off.total)} € · ${bars} palic`);
  } catch (e) { b.textContent = '—'; }
}

// ---- vizualni vzorci materialov (po vzoru Trex/UltraFence) ----
const SWATCH_COLORS = { wpc: '#7d9b76', jeklo: '#6b7d99', aluminij: '#a8b4c2', beton: '#9b9b95', les: '#b08d57', drugo: '#b0b0b8' };
function profileSwatchColor(pid) {
  const p = profileById(pid) || {};
  const id = p.id || pid || '';
  if (id.startsWith('wc-alu') || id.startsWith('wc-ste') || id.startsWith('wc-ojacitev')) return SWATCH_COLORS.aluminij;
  if (id.startsWith('wc-macesen')) return SWATCH_COLORS.les;
  if (id.startsWith('wpc') || id.startsWith('wc-')) return '#8b5a34';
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

// ---- zaščita pred dvojnimi kliki (#6), indikator izračuna (#5) in varovalo ob zaprtju (#2) ----
function initActionGuardsAndSafety() {
  const GEN_IDS = ['wf-generate', 'd-generate', 's-generate', 'fa-generate'];
  const HEAVY_IDS = [
    ...GEN_IDS,
    'doc-generate', 'doc-pdf', 'doc-offer-pack', 'doc-pdfa', 'sheet-pdf',
    'ex-zip', 'ex-offer-pack', 'ex-xlsx', 'ex-ifc', 'ex-step', 'ex-step-brep', 'ex-stl', 'ex-3mf', 'ex-glb', 'ex-usdz',
    'cut-run', 'ws-compare', 'ex-ai-text',
  ];
  for (const id of HEAVY_IDS) {
    const btn = el(id);
    if (!btn || btn.dataset.busyGuard) continue;
    btn.dataset.busyGuard = '1';
    btn.addEventListener('click', (ev) => {
      if (btn.dataset.busy === '1' && !(GEN_IDS.includes(id) && formDirty)) {
        ev.stopImmediatePropagation();
        ev.preventDefault();
        return;
      }
      btn.dataset.busy = '1';
      btn.setAttribute('aria-busy', 'true');
      btn.classList.add('is-busy');
      if (GEN_IDS.includes(id)) {
        formDirty = false;
        const s = el('calc-status');
        if (s) { s.hidden = false; s.innerHTML = '<span class="calc-dot"></span> ⏳ Izračunam geometrijo, kosovnico in 3D model …'; }
      }
      const cooldown = id === 'doc-pdfa' || id === 'ex-ai-text' || id === 'ex-zip' || id === 'ex-offer-pack' || id === 'doc-offer-pack' ? 1200 : 120;
      setTimeout(() => {
        delete btn.dataset.busy;
        btn.removeAttribute('aria-busy');
        btn.classList.remove('is-busy');
      }, cooldown);
    }, true);
  }
  let userEdited = false;
  if (typeof document !== 'undefined') {
    const markUserEdit = (ev) => { if (!ev || ev.isTrusted !== false) userEdited = true; };
    document.addEventListener('input', markUserEdit, true);
    document.addEventListener('pointerdown', markUserEdit, true);
    document.addEventListener('keydown', markUserEdit, true);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', (ev) => {
      if (typeof navigator !== 'undefined' && navigator.webdriver) return;
      if (!userEdited) return;
      const pending = (typeof syncStatus === 'function' ? syncStatus().pending : 0) > 0;
      if (pending || formDirty) {
        ev.preventDefault();
        ev.returnValue = 'Imate nepotrjene spremembe v obrazcu ali shranjevanje v teku.';
        return ev.returnValue;
      }
    });
  }
}

// ---- iskalnik v Dokumentaciji (pomoč ima lasten Help Center modul) ----
function initHelpAndDocSearch() {
  el('doc-search')?.addEventListener('input', () => {
    import('./dokumentacija.js').then(m => m.renderDocSet && m.renderDocSet()).catch(() => {});
  });
}

function parseDeckObstacleRows(text) {
  return (text || '').split(/\r?\n/).map(l => {
    const m = l.trim().split(/[,;\t]+/);
    if (m.length < 4) return null;
    const [x, y, w, h] = m.map(v => parseFloat(String(v).replace(',', '.')));
    return isFinite(x) && isFinite(y) && isFinite(w) && isFinite(h) ? { x, y, w, h, label: (m[4] || '').trim() } : null;
  }).filter(Boolean);
}
function syncDeckObstacleFromSelection() {
  const selIds = getSelection();
  if (!selIds || !selIds.length) return false;
  const view = activeView();
  if (!view || !/^deck-/.test(view.id || '')) return false;
  const obsTa = document.getElementById('d-obstacles');
  if (!obsTa) return false;
  const rows = parseDeckObstacleRows(obsTa.value || '');
  let changed = false;
  for (const id of selIds) {
    const ent = (view.entities || []).find(e => e.id === id);
    if (!ent || ent.type !== 'rect' || ent.meta?.role !== 'obstacle') continue;
    const oi = ent.meta.obstacleIndex;
    if (typeof oi !== 'number' || !rows[oi]) continue;
    const xs = (ent.pts || []).map(p => p.x);
    const ys = (ent.pts || []).map(p => p.y);
    if (xs.length < 2 || ys.length < 2) continue;
    const minx = Math.min(...xs), maxx = Math.max(...xs);
    const miny = Math.min(...ys), maxy = Math.max(...ys);
    const nx = Math.round(minx);
    const ny = Math.round(miny);
    const nw = Math.max(1, Math.round(maxx - minx));
    const nh = Math.max(1, Math.round(maxy - miny));
    if (rows[oi].x === nx && rows[oi].y === ny && rows[oi].w === nw && rows[oi].h === nh) continue;
    rows[oi].x = nx; rows[oi].y = ny; rows[oi].w = nw; rows[oi].h = nh;
    changed = true;
  }
  if (!changed) return false;
  obsTa.value = rows.map(r => [r.x, r.y, r.w, r.h, (r.label || '').trim()].join(',')).join('\n');
  obsTa.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}
bus.on('entity-drag-end', () => {
  try {
    const changed = syncDeckObstacleFromSelection();
    if (!changed) return;
    // Auto-preračun po 2D premiku ovire (brez izgube pogleda/izbora).
    bus.emit('deck-regenerate', { preserveView: true, preserveSelection: true, silent: true });
    const genBtn = document.getElementById('d-generate');
    if (genBtn) { genBtn.classList.remove('needs-regenerate'); delete genBtn.dataset.dirty2d; genBtn.style.boxShadow = ''; }
    toast('Ovira posodobljena iz 2D – preračun narejen (pogled/izbor ohranjen).');
  } catch { /* no-op */ }
});

let _studioBooted = false;

export function bootStudio() {
  if (_studioBooted) return;
  _studioBooted = true;
  boot();
}

export { openCustomerView };

bootStudio();
// C3: focus tab / photoview after "Prenesi v projekt" navigation from pisarna
try {
  const focusTab = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('roksal-open-tab') : null;
  const openPhoto = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('roksal-open-photoview') : null;
  if (focusTab) {
    sessionStorage.removeItem('roksal-open-tab');
    setTimeout(() => {
      const btn = document.querySelector(`.tab-btn[data-tab="${focusTab}"]`);
      if (btn) btn.click();
      if (focusTab === 'model') {
        const fit = document.getElementById('m3-fit');
        if (fit) fit.click();
      }
    }, 180);
  }
  if (openPhoto) {
    sessionStorage.removeItem('roksal-open-photoview');
    setTimeout(() => { try { document.getElementById('btn-photoview')?.click(); } catch {} }, 320);
  }
  const importCtxRaw = sessionStorage.getItem('roksal-import-pov');
  if (importCtxRaw) {
    sessionStorage.removeItem('roksal-import-pov');
    let importCtx = null;
    try { importCtx = JSON.parse(importCtxRaw); } catch {}
    setTimeout(async () => {
      try {
        const mod = await import('./portals.js');
        if (mod && typeof mod.renderImportContextBanner === 'function') mod.renderImportContextBanner(importCtx);
      } catch {}
    }, 260);
  }
} catch {}

// ===== MIKROINTERAKCIJE (paket 7) =====
function prefersReducedMotion() {
  try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}
document.addEventListener('click', (e) => {
  const btn = e.target && e.target.closest ? e.target.closest('.btn') : null;
  if (!btn || prefersReducedMotion()) return;
  const rect = btn.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const ripple = document.createElement('span');
  ripple.className = 'cp-ripple';
  ripple.style.width = ripple.style.height = size + 'px';
  ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
  ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
  btn.appendChild(ripple);
  setTimeout(() => { try { ripple.remove(); } catch {} }, 550);
}, true);

// Paket 9: haptika ob kliku gumbov
import('./settings.js').then((m) => {
  if (typeof m.playHaptic === 'function') {
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.btn') : null;
      if (!btn) return;
      try { m.playHaptic('tap'); } catch {}
    }, true);
  }
}).catch(() => {});

