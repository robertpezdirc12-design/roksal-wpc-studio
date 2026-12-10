// Primerjava variant A/B (po vzoru Trex/Onshape »compare«): shranjene variante
// aktivnega generatorja se primerjajo zraven – parametri, kosi in vrednost.
// Odločitev z enim klikom: izbrano varianto uporabimo prek normalnega toka
// (obrazec → generator → 2D + 3D + kosovnica).
import { toast } from './measure.js';
import { state, commit, pushUndo, bus } from './state.js';
import { GEN_FORMS, applyParamsToForm, readFormParams, generateFromForm } from './formmap.js';
import { GEN_FN, describeKind } from './templates.js';
import { estimateGenPrice } from './output.js';
import { genPreviewSVG } from './draw.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

function currentKind() {
  const active = typeof document !== 'undefined' ? document.querySelector('.bsub.active')?.dataset?.b : null;
  return { fence: 'wpcfence', deck: 'deck', stairs: 'stairs', facade: 'facade' }[active] || 'wpcfence';
}

export function snapshotVariant(name, kind = null) {
  kind = kind || currentKind();
  const params = readFormParams(kind);
  if (!params) return null;
  let gen = null;
  try { gen = GEN_FN[kind].fn(params); } catch (e) { return null; }
  const est = estimateGenPrice(gen);
  const d = describeKind(kind, params);
  const variant = {
    id: 'var-' + Math.random().toString(36).slice(2, 8),
    name: name || 'Varianta ' + ((state.variants || []).length + 1),
    kind,
    params,
    metrics: {
      priceNet: est ? est.net : 0,
      priceTotal: est ? est.total : 0,
      elements: (gen.model || []).length,
      components: (gen.components || []).length,
      summary: d.text,
    },
    created: new Date().toISOString().slice(0, 16).replace('T', ' '),
  };
  state.variants = state.variants || [];
  state.variants.push(variant);
  commit();
  return variant;
}

export function applyVariant(id) {
  const v = (state.variants || []).find(x => x.id === id);
  if (!v) return false;
  pushUndo();
  applyParamsToForm(v.kind, v.params);
  const spec = GEN_FORMS[v.kind];
  document.querySelector('.tab-btn[data-tab="build"]')?.click();
  setTimeout(() => {
    document.querySelector(`.bsub[data-b="${spec.sub}"]`)?.click();
    setTimeout(() => generateFromForm(v.kind), 60);
  }, 30);
  return true;
}

export function deleteVariant(id) {
  state.variants = (state.variants || []).filter(x => x.id !== id);
  commit();
  persistVariantsBackup();
}

// ---- primerjava parametrov (z oznakami polj iz formmap) ----
function paramRows(kind, a, b) {
  const fields = GEN_FORMS[kind]?.fields || {};
  const keys = new Set([...Object.keys(a?.params || {}), ...Object.keys(b?.params || {})]);
  const label = (k) => {
    // prijazna imena ključev
    const L = {
      height: 'Višina', length: 'Dolžina', width: 'Širina', gap: 'Razmik med deskami',
      postSpacingMax: 'Razmik stebrov', joistSpacing: 'Razmik letev', battenSpacing: 'Razmik letev',
      boardDir: 'Smer desk', boardProfile: 'Profil deske', postProfile: 'Profil stebra',
      mount: 'Pritrditev', substrate: 'Podlaga', handrail: 'Ročaj', handrailHeight: 'Višina ročaja',
      totalHeight: 'Skupna višina', treadMode: 'Pohodi', overhang: 'Previs', vent: 'Prezračevanje',
      anchorSpacing: 'Razmik sidranja', slopePct: 'Nagib (%)', wallGap: 'Dilatacija ob steni',
      turn: 'Tip', landing: 'Podest', carriers: 'Nosilci', carrierCount: 'Nosilcev na razpon',
      mode: 'Oblika', zoneWidth: 'Delovna površina', counter: 'Prečne letve', counterSpacing: 'Razmik prečnih',
      openingL: 'Odprtina v stropu', floorThickness: 'Debelina plošče', wallOffset: 'Odmik od sten',
      counterProfile: 'Profil prečnih', battenProfile: 'Profil letev', joistProfile: 'Profil letev',
      supportSpacing: 'Razmik podpor', heightMax: 'Največja višina', fascia: 'Zaključne letve',
      slopeDir: 'Smer odtoka', slope: 'Naklon (°)', starter: 'Začetni profil', finish: 'Zaključni profil',
      mesh: 'Mrežica', corner: 'Vogalni ovitek', cornerReturn: 'Dolžina povratka',
      finishProfiles: 'Zaključni profili', cornerElements: 'Vogalni elementi', handrailPos: 'Položaj ročaja',
      handrailProfile: 'Profil ročaja', handrailSides: 'Strani oprijemala', stock: 'Standardna dolžina',
      availableLength: 'Razpoložljiva dolžina', startX: 'Začetek X', startY: 'Začetek Y', name: 'Ime',
    };
    return L[k] || k;
  };
  const rows = [];
  for (const k of keys) {
    if (k === 'name') continue;
    const va = a?.params?.[k], vb = b?.params?.[k];
    const fmt = (v) => Array.isArray(v) ? `${v.length} vnosov` : typeof v === 'boolean' ? (v ? 'da' : 'ne') : v == null ? '—' : String(v).replace('.', ',');
    const diff = JSON.stringify(va) !== JSON.stringify(vb);
    rows.push(`<tr${diff ? ' style="background:#fffbeb"' : ''}><td>${label(k)}</td><td>${fmt(va)}</td><td>${fmt(vb)}</td><td>${diff ? '<b class="up">≠</b>' : ''}</td></tr>`);
  }
  return rows.join('');
}

function metricRows(a, b) {
  const m = (v) => v?.metrics || {};
  const row = (label, va, vb, fmt = (x) => String(x).replace('.', ','), lowerBetter = true) => {
    const diff = va !== vb;
    const better = (typeof va === 'number' && typeof vb === 'number') ? (lowerBetter ? (va < vb ? 'a' : vb < va ? 'b' : '') : (va > vb ? 'a' : vb > va ? 'b' : '')) : '';
    let delta = '';
    if (typeof va === 'number' && typeof vb === 'number' && diff) {
      const d = vb - va;
      const pct = va !== 0 ? ((d / va) * 100) : null;
      const sign = d > 0 ? '+' : '';
      delta = `<span class="muted" style="font-size:11px">${sign}${fmt(Number.isInteger(d) ? d : Math.round(d * 100) / 100)}${pct != null ? ` (${sign}${pct.toFixed(1).replace('.', ',')} %)` : ''}</span>`;
    }
    return `<tr><td>${label}</td><td class="${better === 'a' ? 'down' : ''}">${fmt(va)}</td><td class="${better === 'b' ? 'down' : ''}">${fmt(vb)}</td><td>${diff ? `<b class="up">≠</b> ${delta}` : ''}</td></tr>`;
  };
  return [
    row('Vrednost z DDV (€)', m(a).priceTotal ?? 0, m(b).priceTotal ?? 0),
    row('3D elementov', m(a).elements ?? 0, m(b).elements ?? 0),
    row('Komponent kosovnice', m(a).components ?? 0, m(b).components ?? 0),
  ].join('');
}

export function renderVariants() {
  const host = el('variants-container');
  if (!host) return;
  const list = state.variants || [];
  const selA = el('var-a'), selB = el('var-b');
  const opts = list.map(v => `<option value="${v.id}">${v.name} · ${GEN_FORMS[v.kind]?.title || v.kind}</option>`).join('');
  if (selA) {
    const curA = selA.value;
    selA.innerHTML = '<option value="">— izberite varianto A —</option>' + opts;
    if (list.some(v => v.id === curA)) selA.value = curA;
  }
  if (selB) {
    const curB = selB.value;
    selB.innerHTML = '<option value="">— izberite varianto B —</option>' + opts;
    if (list.some(v => v.id === curB)) selB.value = curB;
  }
  if (list.length < 2) {
    host.innerHTML = `<div class="muted" style="padding:14px">Shranite vsaj dve varianti (»Shrani trenutno kot varianto«) za primerjavo A/B.
      Varianta zajame parametre aktivnega generatorja, povzetek in vrednost.</div>`;
    return;
  }
  const a = list.find(v => v.id === (selA?.value || list[list.length - 2].id)) || list[0];
  const b = list.find(v => v.id === (selB?.value || list[list.length - 1].id)) || list[1];
  if (selA && !selA.value) selA.value = a.id;
  if (selB && !selB.value) selB.value = b.id;
  const sameKind = a.kind === b.kind;
  const thumb = (v) => {
    try { return genPreviewSVGFor(v); } catch (e) { return ''; }
  };
  host.innerHTML = `
    <div class="ab-compare">
      <div class="ab-card ${sameKind ? 'sel' : ''}">
        <h4>Varianta A · ${a.name}</h4>
        <div class="ab-mini">${thumb(a)}</div>
        <div class="muted" style="font-size:12px">${a.metrics?.summary || ''}</div>
        <button class="btn small" data-var-use="${a.id}" style="margin-top:8px">Uporabi varianto A</button>
        <button class="mini danger" data-var-del="${a.id}">×</button>
      </div>
      <div class="ab-card">
        <h4>Varianta B · ${b.name}</h4>
        <div class="ab-mini">${thumb(b)}</div>
        <div class="muted" style="font-size:12px">${b.metrics?.summary || ''}</div>
        <button class="btn small" data-var-use="${b.id}" style="margin-top:8px">Uporabi varianto B</button>
        <button class="mini danger" data-var-del="${b.id}">×</button>
      </div>
    </div>
    ${!sameKind ? '<div class="warn-box" style="margin-top:12px">Varianti sta različnih vrst konstrukcij – primerjava parametrov ni smiselna, primerjata se le vrednosti.</div>' : ''}
    <table class="ab-diff" style="margin-top:14px">
      <thead><tr><th>Merilo</th><th>A · ${a.name}</th><th>B · ${b.name}</th><th></th></tr></thead>
      <tbody>
        ${metricRows(a, b)}
        ${sameKind ? paramRows(a.kind, a, b) : ''}
      </tbody>
    </table>`;
  host.querySelectorAll('[data-var-use]').forEach(btn => btn.addEventListener('click', () => {
    if (applyVariant(btn.dataset.varUse)) toast('Varianta uporabljena – model, risbe in kosovnica posodobljeni');
  }));
  host.querySelectorAll('[data-var-del]').forEach(btn => btn.addEventListener('click', () => {
    deleteVariant(btn.dataset.varDel);
    renderVariants();
  }));
}

function genPreviewSVGFor(v) {
  // predogled iz shranjenih parametrov (brez posega v stanje)
  try {
    const gen = GEN_FN[v.kind].fn(v.params);
    return genPreviewSVG(gen, GEN_FN[v.kind].view);
  } catch (e) { return ''; }
}

// (obvestila: skupna vrsta iz measure.js)


const VAR_LS_KEY = 'roksal-variants-v1';

function persistVariantsBackup() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(VAR_LS_KEY, JSON.stringify(state.variants || []));
  } catch (e) { /* tiho */ }
}

function loadVariantsBackup() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(VAR_LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(v => v && typeof v === 'object' && v.kind && v.params) : [];
  } catch (e) { return []; }
}

function mergeVariants(loaded) {
  const existing = state.variants || [];
  const ids = new Set(existing.map(v => v.id));
  let added = 0;
  for (const v of loaded) {
    const id = v.id || ('var-' + Math.random().toString(36).slice(2, 8));
    if (ids.has(id)) continue;
    existing.push({ ...v, id });
    ids.add(id);
    added++;
  }
  state.variants = existing;
  if (added > 0) { commit(); persistVariantsBackup(); }
  return added;
}

function downloadJSON(name, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---- zagon ----
export function initVariants() {
  if (typeof document === 'undefined') return;
  // obnovi lokalni backup, če je stanje prazno
  if ((!state.variants || state.variants.length === 0)) {
    const backup = loadVariantsBackup();
    if (backup.length) { state.variants = backup; }
  }
  renderVariants();
  el('var-snap')?.addEventListener('click', () => {
    const name = typeof prompt !== 'undefined' ? prompt('Ime variante:', 'Varianta ' + ((state.variants?.length || 0) + 1)) : null;
    const v = snapshotVariant(name || undefined);
    if (v) {
      persistVariantsBackup();
      toast('Varianta shranjena: ' + v.name);
      renderVariants();
    } else toast('Za shranjevanje variante najprej odprite generator konstrukcije');
  });
  el('var-print')?.addEventListener('click', () => {
    import('./output.js').then(({ printElement }) => {
      const host = el('variants-container');
      if (host) printElement(host, 'Primerjava variant – ' + (state.project?.name || 'projekt'));
    });
  });
  el('var-apply-a')?.addEventListener('click', () => {
    const id = el('var-a')?.value;
    if (id && applyVariant(id)) toast('Varianta A uporabljena');
  });
  el('var-export')?.addEventListener('click', () => {
    const list = state.variants || [];
    if (!list.length) { toast('Ni variant za izvoz.'); return; }
    downloadJSON('roksal-variante.json', { version: 1, exportedAt: new Date().toISOString(), variants: list });
    toast(`Izvoženih variant: ${list.length}.`);
  });
  el('var-import')?.addEventListener('change', async (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const data = JSON.parse(txt);
      const arr = Array.isArray(data) ? data : (Array.isArray(data?.variants) ? data.variants : []);
      const added = mergeVariants(arr);
      renderVariants();
      toast(added ? `Uvoženih novih variant: ${added}.` : 'Ni novih variant za uvoz (morda že obstajajo).');
    } catch (err) {
      toast('Uvoz variant ni uspel (neveljaven JSON).');
    } finally {
      e.target.value = '';
    }
  });
  el('var-a')?.addEventListener('change', renderVariants);
  el('var-b')?.addEventListener('change', renderVariants);
  // osveži ob vsakem prikazu strani variant
  document.querySelectorAll('.osub').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.o === 'variants') setTimeout(renderVariants, 20);
  }));
  bus.on('change', () => {
    persistVariantsBackup();
    if (el('tab-out')?.classList.contains('active') && el('variants-container')) {
      clearTimeout(initVariants._t);
      initVariants._t = setTimeout(renderVariants, 200);
    }
  });
}
