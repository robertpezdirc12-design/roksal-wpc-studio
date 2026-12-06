// Predloge projektov: galerija preverjenih zasnov + shranjevanje trenutnega projekta
// kot predloge. Cilj (po vzoru konfiguratorjev): nov projekt iz predloge < 2 min.
import { bus } from './state.js';
import { GEN_FORMS, applyParamsToForm, readFormParams, generateFromForm } from './formmap.js';
import { wpcFenceGeometry } from './wpcfence.js';
import { deckGeometry } from './deck.js';
import { stairsGeometry } from './stairs.js';
import { facadeGeometry } from './facade.js';
import { estimateGenPrice } from './output.js';
import { genPreviewSVG } from './draw.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const TPL_KEY = 'roksal-templates-v1';
let memTemplates = [];

export const GEN_FN = {
  wpcfence: { fn: wpcFenceGeometry, view: 'wf-plan' },
  deck: { fn: deckGeometry, view: 'deck-plan' },
  stairs: { fn: stairsGeometry, view: 'stair-side' },
  facade: { fn: facadeGeometry, view: 'fac-elev' },
};

// ---- vgrajene predloge (preverjene zasnove) ----
export const BUILTIN_TEMPLATES = [
  {
    id: 'tpl-fence-6', builtin: true, kind: 'wpcfence', name: 'Ograja standard 6 m',
    desc: 'Ravna ograja 6 m · 1.800 mm · jekleni stebri · vodoravne deske',
    params: { name: 'Ograja standard 6 m', segments: [{ length: 6000, angle: 0, slope: 0 }], height: 1800, postProfile: 'jeklo-60x60', postSpacingMax: 2000, boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'horizontal', handrail: true, handrailHeight: 900, handrailPos: 'zgoraj', handrailProfile: 'al-40x40', carriers: true, carrierCount: 2, mount: 'ground', substrate: 'beton', gates: [], finishProfiles: true, cornerElements: true },
  },
  {
    id: 'tpl-fence-l', builtin: true, kind: 'wpcfence', name: 'Ograja lomljena z vrati',
    desc: 'Lomljena ograja 5+4 m · vogal 90° · vrata 1.000 mm',
    params: { name: 'Ograja lomljena', segments: [{ length: 5000, angle: 90, slope: 0 }, { length: 4000, angle: 0, slope: 1 }], height: 1800, postProfile: 'jeklo-60x60', postSpacingMax: 2000, boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'horizontal', handrail: true, handrailHeight: 900, handrailPos: 'zgoraj', handrailProfile: 'al-40x40', carriers: true, carrierCount: 2, mount: 'ground', substrate: 'beton', gates: [{ segment: 0, pos: 2000, width: 1000 }], finishProfiles: true, cornerElements: true },
  },
  {
    id: 'tpl-deck-24', builtin: true, kind: 'deck', name: 'Terasa 24 m² pravokotna',
    desc: '6.000 × 4.000 mm · vzdolžne deske · nagib 1,5 %',
    params: { name: 'Terasa 24 m²', mode: 'rect', length: 6000, width: 4000, boardDir: 'length', boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800, joistProfile: 'wpc-letev-40x60', joistSpacing: 350, supportSpacing: 500, height: 150, heightMax: 150, fascia: true, slopePct: 1.5, slopeDir: 'x+', wallGap: 10, poly: [], obstacles: [] },
  },
  {
    id: 'tpl-deck-l', builtin: true, kind: 'deck', name: 'Terasa L 20 m²',
    desc: 'L oblika · vogalne točke · podnožja · zaključne letve',
    params: { name: 'Terasa L', mode: 'poly', length: 6000, width: 4000, boardDir: 'length', boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800, joistProfile: 'wpc-letev-40x60', joistSpacing: 350, supportSpacing: 500, height: 150, heightMax: 150, fascia: true, slopePct: 1.5, slopeDir: 'x+', wallGap: 10, poly: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2500 }, { x: 3500, y: 2500 }, { x: 3500, y: 4000 }, { x: 0, y: 4000 }], obstacles: [] },
  },
  {
    id: 'tpl-stairs-r', builtin: true, kind: 'stairs', name: 'Stopnice ravne 2.800 mm',
    desc: 'Enokrake · širina 1.000 mm · WPC pohodi · oprijemalo',
    params: { name: 'Stopnice ravne', totalHeight: 2800, availableLength: 4500, width: 1000, turn: 'straight', landing: false, slope: 0, openingL: 0, floorThickness: 200, wallOffset: 50, startX: 0, startY: 0, handrail: true, handrailSides: 1, treadMode: 'boards', boardProfile: 'wpc-deska-21x140', gap: 5, overhang: 30 },
  },
  {
    id: 'tpl-stairs-l', builtin: true, kind: 'stairs', name: 'Stopnice L z podestom',
    desc: 'Dvokrake 90° · vmesni podest · oprijemalo obeh strani',
    params: { name: 'Stopnice L', totalHeight: 3000, availableLength: 4200, width: 1000, turn: 'L', landing: true, slope: 0, openingL: 0, floorThickness: 200, wallOffset: 50, startX: 0, startY: 0, handrail: true, handrailSides: 2, treadMode: 'boards', boardProfile: 'wpc-deska-21x140', gap: 5, overhang: 30 },
  },
  {
    id: 'tpl-facade-8', builtin: true, kind: 'facade', name: 'Fasada 8 × 6 m',
    desc: 'Vodoravne deske · prezračevanje 30 mm · 2 okni',
    params: { name: 'Fasada 8×6', length: 8000, height: 6000, zoneWidth: 5000, boardDir: 'horizontal', boardProfile: 'wpc-deska-21x140', gap: 5, battenProfile: 'wpc-letev-40x60', battenSpacing: 500, counter: true, counterProfile: 'jeklo-40x40', counterSpacing: 600, vent: 30, substrate: 'beton', anchorSpacing: 500, corner: false, cornerReturn: 300, starter: true, finish: true, mesh: true, openings: [{ x: 1200, y: 900, w: 1200, h: 1200, label: 'okno', type: 'okno' }, { x: 5200, y: 900, w: 1200, h: 1200, label: 'okno', type: 'okno' }], obstacles: [] },
  },
  // ---- Prave Roksal WoodCore® predloge (terasa 4,0+2,2m, menjava desk, pokončna Polna-100, nadstrešek, napušč) ----
  {
    id: 'tpl-wc-deck', builtin: true, kind: 'deck', name: 'WoodCore KLASIK terasa (4,0 + 2,2 m)',
    desc: '6.200 × 3.800 mm · KLASIK 150×25 · kombinirani razrez 4,0 m + 2,2 m · padec 1,5 %',
    params: { name: 'Terasa WoodCore KLASIK', mode: 'rect', length: 6200, width: 3800, boardDir: 'length', boardProfile: 'wc-klasik-4000', wpcColor: 'amazon-wood', gap: 5, stock: 4000, joistProfile: 'wc-podlozna-40x30', joistSpacing: 350, supportSpacing: 500, height: 65, heightMax: 65, fascia: true, slopePct: 1.5, slopeDir: 'x+', wallGap: 12, poly: [], obstacles: [] },
  },
  {
    id: 'tpl-wc-fence-existing', builtin: true, kind: 'wpcfence', name: 'Menjava desk na obstoječih stebričkih (ROMB)',
    desc: 'Balkonska/dvoriščna menjava desk · WoodCore ROMB 67×26 z ALU cevjo · obstoječi stebrički',
    params: { name: 'Menjava desk – WoodCore ROMB', segments: [{ length: 7200, angle: 0, slope: 0 }], height: 1100, existingPosts: true, postProfile: 'wc-alu-steber-60', postSpacingMax: 1800, boardProfile: 'wc-romb-67x26', wpcColor: 'rustic-walnut', gap: 5, boardDir: 'horizontal', handrail: true, handrailHeight: 1100, handrailPos: 'zgoraj', handrailProfile: 'wc-rocaj-92x45', carriers: true, carrierCount: 2, mount: 'slab', substrate: 'beton', gates: [], finishProfiles: true, cornerElements: false },
  },
  {
    id: 'tpl-wc-fence-vert', builtin: true, kind: 'wpcfence', name: 'Pokončna ograja WoodCore POLNA-100',
    desc: '8,0 m · pokončne deske POLNA-100 (100×12 mm) · prašno barvani ALU stebri',
    params: { name: 'Pokončna ograja POLNA-100', segments: [{ length: 8000, angle: 0, slope: 0 }], height: 1500, existingPosts: false, postProfile: 'wc-alu-steber-60', postSpacingMax: 2000, boardProfile: 'wc-polna-100', wpcColor: 'anthracite', gap: 5, boardDir: 'vertical', handrail: true, handrailHeight: 1500, handrailPos: 'zgoraj', handrailProfile: 'wc-rocaj-92x45', carriers: true, carrierCount: 2, mount: 'ground', substrate: 'beton', gates: [], finishProfiles: true, cornerElements: true },
  },
  {
    id: 'tpl-wc-carport', builtin: true, kind: 'wpcfence', name: 'Pregradna stena / zapiranje nadstreška (KUBO)',
    desc: 'Zapiranje nadstreška ali letne kuhinje · WoodCore KUBO 80×42 z ALU jedrom · višina 2.200 mm',
    params: { name: 'Zapiranje nadstreška – KUBO', segments: [{ length: 4200, angle: 0, slope: 0 }], height: 2200, existingPosts: true, postProfile: 'wc-alu-steber-60', postSpacingMax: 2100, boardProfile: 'wc-kubo-80x42', wpcColor: 'amazon-wood', gap: 15, boardDir: 'vertical', handrail: false, handrailHeight: 900, handrailPos: 'zgoraj', handrailProfile: 'al-40x40', carriers: true, carrierCount: 3, mount: 'slab', substrate: 'beton', gates: [], finishProfiles: true, cornerElements: false },
  },
  {
    id: 'tpl-wc-soffit', builtin: true, kind: 'facade', name: 'WPC napušč / strop (POLNA-100)',
    desc: 'Stropna / napuščna obloga WoodCore POLNA-100 na macesnovih moralih @ ≤ 500 mm',
    params: { name: 'WPC napušč POLNA-100', length: 9000, height: 1200, zoneWidth: 5800, boardDir: 'horizontal', boardProfile: 'wc-polna-100', wpcColor: 'oak', gap: 4, battenProfile: 'wc-macesen-40x60', battenSpacing: 450, counter: true, counterProfile: 'wc-macesen-40x60', counterSpacing: 700, vent: 25, substrate: 'les', anchorSpacing: 450, corner: false, cornerReturn: 200, starter: true, finish: true, mesh: true, openings: [], obstacles: [] },
  },
];

// ---- shramba uporabniških predlog ----
export function listTemplates() {
  return [...BUILTIN_TEMPLATES, ...loadUserTemplates()];
}
function loadUserTemplates() {
  if (typeof localStorage === 'undefined') return memTemplates;
  try { return JSON.parse(localStorage.getItem(TPL_KEY) || '[]'); } catch (e) { return memTemplates; }
}
function saveUserTemplates(list) {
  memTemplates = list;
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(TPL_KEY, JSON.stringify(list)); } catch (e) { /* poln pomnilnik */ }
}

// povzetek + vrednost ob shranjevanju (da galerija pokaže ključne podatke)
export function describeKind(kind, params) {
  try {
    const g = GEN_FN[kind].fn(params);
    const est = estimateGenPrice(g);
    const s = g.summary || {};
    const bits = [];
    if (s.length) bits.push(`${Math.round(s.length)} mm`);
    if (s.areaM2 ?? s.area) bits.push(`${(s.areaM2 ?? s.area).toFixed(1).replace('.', ',')} m²`);
    if (s.steps) bits.push(`${s.steps} stopenj`);
    if (s.posts) bits.push(`${s.posts} stebrov`);
    if (s.boardPieces) bits.push(`${s.boardPieces} kosov desk`);
    return { text: bits.join(' · '), total: est ? est.total : null, summary: s };
  } catch (e) {
    return { text: '', total: null, summary: {} };
  }
}

export function saveTemplate(name, kind, params, desc = '') {
  const d = describeKind(kind, params);
  let svg = '';
  try { svg = genPreviewSVG(GEN_FN[kind].fn(params), GEN_FN[kind].view); } catch (e) { /* tiho */ }
  const tpl = {
    id: 'tpl-' + Math.random().toString(36).slice(2, 8),
    builtin: false,
    kind,
    name: name || GEN_FORMS[kind].title + ' (predloga)',
    desc: desc || d.text,
    params,
    svg,
    total: d.total,
    created: new Date().toISOString().slice(0, 10),
  };
  const list = loadUserTemplates();
  list.push(tpl);
  saveUserTemplates(list);
  return tpl;
}

export function deleteTemplate(id) {
  saveUserTemplates(loadUserTemplates().filter(t => t.id !== id));
}

export function applyTemplate(tpl) {
  if (!tpl) return false;
  applyParamsToForm(tpl.kind, tpl.params);
  // odpri pravi modul in generiraj prek normalnega gumba (enoten tok)
  const spec = GEN_FORMS[tpl.kind];
  document.querySelector('.tab-btn[data-tab="build"]')?.click();
  setTimeout(() => {
    document.querySelector(`.bsub[data-b="${spec.sub}"]`)?.click();
    setTimeout(() => generateFromForm(tpl.kind), 60);
  }, 30);
  return true;
}

// ---- galerija (modal) ----
function thumbFor(tpl) {
  if (tpl.svg) return tpl.svg;
  try {
    return genPreviewSVG(GEN_FN[tpl.kind].fn(tpl.params), GEN_FN[tpl.kind].view);
  } catch (e) {
    return '<div class="muted" style="padding:20px">predogled ni na voljo</div>';
  }
}

export function renderGallery() {
  const host = el('tpl-gallery');
  if (!host) return;
  const list = listTemplates();
  const builtins = list.filter(t => t.builtin);
  const mine = list.filter(t => !t.builtin);
  const cardHTML = (t) => `
    <div class="tpl-card" data-tpl="${t.id}" tabindex="0" role="button" aria-label="Uporabi predlogo ${t.name}">
      <div class="tpl-thumb">${thumbFor(t)}</div>
      <div class="tpl-body">
        <h4>${escapeHtml(t.name)}</h4>
        <p>${escapeHtml(t.desc || '')}</p>
        ${t.total != null ? `<div class="tpl-badge">≈ ${String(t.total).replace('.', ',')} € z DDV</div>` : ''}
        ${t.builtin ? '<div class="tpl-badge" style="background:#dcfce7;color:#15803d">vgrajena</div>' : '<div class="tpl-badge" style="background:#f1f5f9;color:#475569">moja</div>'}
        ${t.builtin ? '' : `<button class="mini danger" data-tpl-del="${t.id}" title="Izbriši predlogo">×</button>`}
      </div>
    </div>`;
  host.innerHTML = `
    <h4>Primeri projektov</h4>
    <div class="tpl-grid">
      <div class="tpl-card tpl-demo" id="tpl-demo-all" tabindex="0" role="button" aria-label="Odpri celoten demo projekt">
        <div class="tpl-thumb tpl-demo-thumb">⌂</div>
        <div class="tpl-body"><h4>Celoten demo projekt</h4><p>Ograja + terasa + stopnice + fasada v enem projektu</p><div class="tpl-badge">vsi moduli</div></div>
      </div>
      ${builtins.map(cardHTML).join('')}
    </div>
    ${mine.length ? `<h4>Moje predloge</h4><div class="tpl-grid">${mine.map(cardHTML).join('')}</div>` : ''}
    <p class="hint">Namig: odprite modul, nastavite parametre in kliknite »Shrani trenutni projekt kot predlogo«.</p>`;
  el('tpl-demo-all')?.addEventListener('click', () => {
    import('./deck.js').then(({ buildDemo }) => {
      buildDemo();
      el('modal-templates')?.classList.remove('open');
      document.querySelector('.tab-btn[data-tab="build"]')?.click();
      if (typeof window !== 'undefined') {
        const t = el('toast');
        if (t) { t.textContent = 'Demo projekt naložen: ograja + terasa + stopnice + fasada'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
      }
    });
  });
  host.querySelectorAll('[data-tpl]').forEach(card => {
    const go = () => {
      const tpl = list.find(x => x.id === card.dataset.tpl);
      applyTemplate(tpl);
      el('modal-templates')?.classList.remove('open');
      if (typeof window !== 'undefined') {
        const t = el('toast');
        if (t) { t.textContent = 'Predloga uporabljena: ' + tpl.name + ' – model, risbe in kosovnica posodobljeni'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
      }
    };
    card.addEventListener('click', (ev) => { if (!ev.target.dataset.tplDel) go(); });
    card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
  });
  host.querySelectorAll('[data-tpl-del]').forEach(b => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    deleteTemplate(b.dataset.tplDel);
    renderGallery();
  }));
}
function escapeHtml(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// ---- zagon ----
export function initTemplates() {
  if (typeof document === 'undefined') return;
  el('btn-templates')?.addEventListener('click', () => {
    renderGallery();
    el('modal-templates')?.classList.add('open');
  });
  el('tpl-close')?.addEventListener('click', () => el('modal-templates')?.classList.remove('open'));
  el('modal-templates')?.addEventListener('click', (ev) => {
    if (ev.target === el('modal-templates')) el('modal-templates')?.classList.remove('open');
  });
  el('tpl-save')?.addEventListener('click', () => {
    // aktivni modul določi vrsto predloge
    const active = document.querySelector('.bsub.active')?.dataset?.b;
    const kind = { fence: 'wpcfence', deck: 'deck', stairs: 'stairs', facade: 'facade' }[active] || 'wpcfence';
    const params = readFormParams(kind);
    if (!params) { return; }
    const name = el('tpl-name')?.value?.trim();
    const tpl = saveTemplate(name, kind, params);
    if (el('tpl-name')) el('tpl-name').value = '';
    renderGallery();
    if (typeof window !== 'undefined') {
      const t = el('toast');
      if (t) { t.textContent = 'Predloga shranjena: ' + tpl.name; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
    }
  });
}
