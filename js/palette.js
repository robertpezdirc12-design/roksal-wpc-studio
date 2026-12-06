// Ukazna paleta (Ctrl+K) – globalno iskanje in izvajanje ukazov, modulov, pogledov
// in elementov. Vzorec: Linear/Notion/Figma – fuzzy ujemanje, skupine, bližnjice,
// »zadnji in pogosti« (frecency), tipkovnična navigacija, aria-vloge.
import { state, activeView, findEntity, bus } from './state.js';
import { interpret, executeProposal } from './copilot.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

// ---- registri ukazov ----
const registry = [];        // osnovni ukazi (doda jih ta modul)
const providerFns = [];     // dinamični viri (pogledi, elementi, ukazi drugih modulov)
export function registerCommands(cmds) { registry.push(...cmds); }
export function registerCommandProvider(fn) { providerFns.push(fn); }

// ---- frecency (pogostost + svežina uporabe ukazov) ----
const FR_KEY = 'roksal-frecency-v1';
let frData = {};
try { frData = JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(FR_KEY)) || '{}'); } catch (e) { frData = {}; }
function bumpFrecency(id) {
  const now = Date.now();
  const rec = frData[id] || { n: 0, t: 0 };
  rec.n += 1;
  rec.t = now;
  frData[id] = rec;
  if (Object.keys(frData).length > 300) {
    // zastareli vnosi izpadejo
    const arr = Object.entries(frData).sort((a, b) => a[1].t - b[1].t).slice(0, 100);
    frData = Object.fromEntries(arr);
  }
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(FR_KEY, JSON.stringify(frData)); } catch (e) { /* tiho */ }
}
function frecencyScore(id) {
  const rec = frData[id];
  if (!rec) return 0;
  const ageDays = Math.max(0, (Date.now() - rec.t) / 86400000);
  return rec.n * Math.exp(-ageDays / 14); // razpad v dveh tednih
}

// ---- fuzzy ujemanje (podniz z utežmi + označba zadetkov) ----
export function fuzzyMatch(query, text) {
  const q = query.toLowerCase().trim();
  const t = text.toLowerCase();
  if (!q) return { score: 1, marks: [] };
  // neposreden podniz = močan zadetek
  const direct = t.indexOf(q);
  if (direct >= 0) {
    const marks = [];
    for (let i = 0; i < q.length; i++) marks.push(direct + i);
    return { score: 100 - direct + (direct === 0 ? 40 : 0), marks };
  }
  // podzaporedje (fuzzy)
  let ti = 0, score = 0, streak = 0;
  const marks = [];
  for (let i = 0; i < q.length; i++) {
    const ch = q[i];
    let found = -1;
    while (ti < t.length) {
      if (t[ti] === ch) { found = ti; break; }
      ti++;
    }
    if (found < 0) return null;
    marks.push(found);
    streak = (marks.length > 1 && marks[marks.length - 2] === found - 1) ? streak + 1 : 0;
    score += 10 + streak * 6 - Math.min(8, found - (marks[marks.length - 2] ?? found));
    ti++;
  }
  return { score, marks };
}
function highlight(text, marks) {
  if (!marks || !marks.length) return esc(text);
  const s = new Set(marks);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += s.has(i) ? `<b class="pal-hl">${esc(text[i])}</b>` : esc(text[i]);
  }
  return out;
}
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// ---- sestava seznama ukazov ----
export function allCommands() {
  const cmds = [...registry];
  for (const fn of providerFns) {
    try { cmds.push(...(fn() || [])); } catch (e) { /* vir napak ne sme podreti palete */ }
  }
  return cmds;
}

// ---- stanje palete ----
let open = false;
let query = '';
let cursor = 0;
let flat = [];   // poravnani zadetki za tipkovnico
const recents = []; // id-ji zadnjih uporabljenih ukazov

function buildResults() {
  const cmds = allCommands();
  const scored = [];
  for (const c of cmds) {
    const hay = [c.label, ...(c.keywords || []), c.category].join(' ');
    const m = fuzzyMatch(query, hay);
    if (!m) continue;
    scored.push({ cmd: c, score: m.score * 10 + frecencyScore(c.id) * 6 + (recents.includes(c.id) ? 25 : 0), marks: m.marks });
  }
  scored.sort((a, b) => b.score - a.score);
  const groups = [];
  const push = (title, items) => { if (items.length) groups.push({ title, items }); };
  if (!query.trim()) {
    const recentItems = recents.map(id => scored.find(s => s.cmd.id === id)).filter(Boolean).slice(0, 5);
    push('Zadnji in pogosti', recentItems);
    push('Priporočeno', scored.filter(s => !recents.includes(s.cmd.id)).slice(0, 5));
    push('Vsi ukazi', scored.slice(5, 24));
  } else {
    const byCat = new Map();
    for (const s of scored.slice(0, 24)) {
      const cat = s.cmd.category || 'Ostalo';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(s);
    }
    for (const [cat, items] of byCat) push(cat, items);
  }
  return groups;
}

function buildAgentItem(q) {
  const trimmed = (q || '').trim();
  if (trimmed.length < 4) return null;
  // sproži agenta ob številkah/merah ali večbesednih naravnih ukazih
  if (!/\d|\b(naredi|ustvari|postavi|spremeni|pripravi|shrani\s+variant|uporabi\s+predlog)/i.test(trimmed)) return null;
  let prop = null;
  try { prop = interpret(trimmed); } catch (e) { prop = null; }
  if (!prop || !(prop.diff?.length || prop.apply || prop.actions?.length)) return null;
  const diffTxt = (prop.diff || []).map(d => `${d.label}: ${d.from != null && d.from !== '' ? String(d.from) + ' → ' : ''}${d.to}`).join(' · ');
  const dr = prop.dryRun;
  let deltaTxt = '';
  if (dr && dr.after) {
    const sign = (v) => (v > 0 ? '+' : '') + String(v).replace('.', ',');
    deltaTxt = dr.before
      ? `${String(dr.before.price).replace('.', ',')} € → ${String(dr.after.price).replace('.', ',')} € (${sign(dr.deltaPrice)} €) · ${sign(dr.deltaMassKg)} kg · ${sign(dr.deltaPieces)} kos`
      : `${String(dr.after.price).replace('.', ',')} € z DDV · ${String(dr.after.massKg).replace('.', ',')} kg · ${dr.after.pieces} kos`;
  } else if (prop.actions?.length) {
    deltaTxt = `${prop.actions.length} operacij po vrsti`;
  }
  return {
    id: 'agent:exec',
    icon: '⚡',
    label: `${prop.title}${diffTxt ? ' — ' + diffTxt : ''}`,
    hint: deltaTxt || 'Potrdi (Enter) · povrnljivo (Ctrl+Z)',
    shortcut: 'Enter',
    category: 'Agentni ukaz (suhi tek · Ctrl+Z razveljavi)',
    isAgent: true,
    proposal: prop,
    action: () => executeProposal(prop),
  };
}

function render() {
  const list = el('pal-list');
  if (!list) return;
  const groups = buildResults();
  const agentCmd = buildAgentItem(query);
  if (agentCmd) {
    groups.unshift({ title: agentCmd.category, items: [{ cmd: agentCmd, score: 9999, marks: [] }] });
  }
  flat = [];
  if (!groups.length) {
    list.innerHTML = `<div class="pal-empty">Ni zadetkov za »${esc(query)}«.<br><span>Poskusite: <b>ograja 6 m z vrati na sredini, višina 1100</b>, <b>kosovnica</b>, <b>razrez</b> …</span></div>`;
    return;
  }
  list.innerHTML = groups.map(g => `
    <div class="pal-grp">${esc(g.title)}</div>
    ${g.items.map(s => {
      const idx = flat.length;
      flat.push(s.cmd);
      return `<div class="pal-row ${s.cmd.isAgent ? 'pal-agent' : ''} ${idx === cursor ? 'active' : ''}" role="option" id="pal-opt-${idx}" data-idx="${idx}">
        <span class="pal-ic">${s.cmd.icon || '▸'}</span>
        <span class="pal-label">${highlight(s.cmd.label, s.marks)}</span>
        ${s.cmd.hint ? `<span class="pal-hint">${esc(s.cmd.hint)}</span>` : ''}
        ${s.cmd.shortcut ? `<kbd class="pal-kbd">${esc(s.cmd.shortcut)}</kbd>` : ''}
      </div>`;
    }).join('')}`).join('');
  list.querySelectorAll('.pal-row').forEach(row => {
    row.addEventListener('mousemove', () => { const i = +row.dataset.idx; if (i !== cursor) { cursor = i; paintCursor(); } });
    row.addEventListener('click', () => execute(+row.dataset.idx));
  });
  paintCursor();
}
function paintCursor() {
  const list = el('pal-list');
  if (!list) return;
  list.querySelectorAll('.pal-row').forEach(r => r.classList.toggle('active', +r.dataset.idx === cursor));
  const act = list.querySelector('.pal-row.active');
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  const inp = el('pal-input');
  if (inp) inp.setAttribute('aria-activedescendant', 'pal-opt-' + cursor);
}

function execute(idx) {
  const cmd = flat[idx];
  if (!cmd) return;
  bus.emit('kpi', { name: 'paletteExec' });
  recents.unshift(cmd.id);
  while (recents.length > 8) recents.pop();
  bumpFrecency(cmd.id);
  close();
  try { cmd.action(); } catch (e) { console.error('ukaz', e); }
}

function isPublicGateBlocking() {
  const cp = el('customer-portal');
  if (cp && !cp.hidden) return true;
  const cv = el('customer-view');
  if (cv && !cv.hidden) return true;
  return false;
}

export function openPalette(initial = '') {
  if (isPublicGateBlocking()) return;
  const box = el('palette');
  if (!box) return;
  bus.emit('kpi', { name: 'paletteOpen' });
  open = true;
  query = initial;
  cursor = 0;
  box.classList.add('open');
  box.setAttribute('aria-hidden', 'false');
  const inp = el('pal-input');
  if (inp) { inp.value = query; setTimeout(() => inp.focus(), 10); }
  render();
}
export function close() {
  const box = el('palette');
  if (!box) return;
  open = false;
  box.classList.remove('open');
  box.setAttribute('aria-hidden', 'true');
}
export function isPaletteOpen() { return open; }

// ---- tipkovnica ----
function onKeydown(ev) {
  if (isPublicGateBlocking()) return;
  // globalni sprožilec: Ctrl+K / Cmd+K (ne v konfliktu z vnosi, ker je izrecen)
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
    ev.preventDefault();
    open ? close() : openPalette('');
    return;
  }
  if (!open) return;
  if (ev.key === 'Escape') { ev.preventDefault(); close(); }
  else if (ev.key === 'ArrowDown') { ev.preventDefault(); if (flat.length) { cursor = (cursor + 1) % flat.length; paintCursor(); } }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (flat.length) { cursor = (cursor - 1 + flat.length) % flat.length; paintCursor(); } }
  else if (ev.key === 'Enter') { ev.preventDefault(); execute(cursor); }
  else if (ev.key === 'Home') { ev.preventDefault(); cursor = 0; paintCursor(); }
  else if (ev.key === 'End') { ev.preventDefault(); cursor = Math.max(0, flat.length - 1); paintCursor(); }
}

// ---- vgrajeni ukazi (navigacija, orodja, pogledi) ----
function goTab(tab, sub = null, osel = null) {
  const btn = document.querySelector(`.tab-btn[data-tab="${tab}"]`) || document.querySelector(`.tab-btn[data-sub="${sub}"]`);
  if (btn) btn.click();
  if (tab === 'build' && sub) setTimeout(() => document.querySelector(`.bsub[data-b="${sub}"]`)?.click(), 20);
  if (osel) setTimeout(() => document.querySelector(`.osub[data-o="${osel}"]`)?.click(), 40);
}
const navCommands = () => [
  { id: 'nav:measure', label: 'Odpri: Meritve in geometrija', category: 'Navigacija', icon: '📏', shortcut: '', action: () => goTab('measure'), keywords: ['meritve', 'mere', 'laser', 'fotografija'] },
  { id: 'nav:draw', label: 'Odpri: 2D risalnik', category: 'Navigacija', icon: '✏️', action: () => goTab('draw'), keywords: ['risba', 'risalnik', 'cad', 'sketch'] },
  { id: 'nav:model', label: 'Odpri: 3D model', category: 'Navigacija', icon: '🧊', action: () => goTab('model'), keywords: ['3d', 'model', 'pogled'] },
  { id: 'nav:out', label: 'Odpri: Izhodi (risbe, kosovnica, razrez)', category: 'Navigacija', icon: '📄', action: () => goTab('out'), keywords: ['izhodi', 'risbe', 'kosovnica', 'razrez'] },
  { id: 'nav:office', label: 'Odpri: Roksal Pisarna', category: 'Navigacija', icon: '🏢', action: () => goTab('office'), keywords: ['pisarna', 'naročilo', 'ponudba', 'poslovni'] },
  { id: 'nav:fence', label: 'Modul: WPC ograje', category: 'Navigacija', icon: '④', action: () => goTab('build', 'fence'), keywords: ['ograja', 'ograja', 'fence', 'stebri', 'vrata'] },
  { id: 'nav:deck', label: 'Modul: Terase', category: 'Navigacija', icon: '②', action: () => goTab('build', 'deck'), keywords: ['terasa', 'terase', 'deck', 'deske', 'letev'] },
  { id: 'nav:stairs', label: 'Modul: Stopnice', category: 'Navigacija', icon: '①', action: () => goTab('build', 'stairs'), keywords: ['stopnice', 'stopenj', 'pohod', 'stopnišče'] },
  { id: 'nav:facade', label: 'Modul: Fasade', category: 'Navigacija', icon: '③', action: () => goTab('build', 'facade'), keywords: ['fasada', 'obloga', 'letve', 'sidranje'] },
  { id: 'out:bom', label: 'Prikaži: Kosovnica', category: 'Izhodi', icon: '📋', action: () => goTab('out', null, 'bom'), keywords: ['kosovnica', 'bom', 'materiali', 'količine'] },
  { id: 'out:cut', label: 'Prikaži: Razrez in optimizacija', category: 'Izhodi', icon: '🪚', action: () => goTab('out', null, 'cut'), keywords: ['razrez', 'palice', 'odpad', 'optimizacija'] },
  { id: 'out:sheets', label: 'Prikaži: Tehnične risbe', category: 'Izhodi', icon: '📐', action: () => goTab('out', null, 'sheets'), keywords: ['risbe', 'listi', 'tisk', 'pdf'] },
  { id: 'out:qc', label: 'Prikaži: Kontrola kakovosti', category: 'Izhodi', icon: '✅', action: () => goTab('out', null, 'qc'), keywords: ['kontrola', 'napake', 'preveri', 'qc'] },
  { id: 'out:doc', label: 'Prikaži: Dokumentacija projekta', category: 'Izhodi', icon: '🗂', action: () => goTab('out', null, 'doc'), keywords: ['dokumentacija', 'komplet', 'dokumenti'] },
  { id: 'out:assembly', label: 'Prikaži: Montaža in kalkulator časa montaže', category: 'Izhodi', icon: '⏱', action: () => goTab('out', null, 'assembly'), keywords: ['montaža', 'čas', 'kalkulator', 'koraki', 'ekipa'] },
  { id: 'out:ws', label: 'Prikaži: Delavnica (razrez, nalepke)', category: 'Izhodi', icon: '🏷', action: () => goTab('out', null, 'ws'), keywords: ['delavnica', 'nalepke', 'qr', 'skladišče'] },
  { id: 'out:var', label: 'Prikaži: Primerjava variant A/B', category: 'Izhodi', icon: '⚖', action: () => goTab('out', null, 'variants'), keywords: ['variante', 'primerjava', 'a/b', 'opcije'] },
  { id: 'cat:open', label: 'Odpri: Knjižnica materialov in cenik', category: 'Datoteka', icon: '💶', action: () => { import('./catalog.js').then(m => m.openCatalogModal()); }, keywords: ['cenik', 'cene', 'profili', 'materiali', 'knjižnica', 'csv'] },
  { id: 'act:add-meas', label: 'Dodaj meritev (hitri vnos)', category: 'Dejanja', icon: '➕', action: () => { goTab('measure'); setTimeout(() => { document.querySelector('.msub[data-m="manual"]')?.click(); (el('m-val') || el('m-name'))?.focus(); }, 40); }, keywords: ['dodaj meritev', 'nova meritev', 'izmeri', 'vnos mere'] },
  { id: 'act:gen-fence', label: 'Generiraj WPC ograjo v model', category: 'Dejanja', icon: '⚡', action: () => { goTab('build', 'fence'); setTimeout(() => el('wf-generate')?.click(), 50); }, keywords: ['generiraj ograjo', 'ustvari ograjo', 'izračunaj ograjo'] },
  { id: 'act:gen-deck', label: 'Generiraj WPC teraso v model', category: 'Dejanja', icon: '⚡', action: () => { goTab('build', 'deck'); setTimeout(() => el('d-generate')?.click(), 50); }, keywords: ['generiraj teraso', 'ustvari teraso', 'izračunaj teraso'] },
  { id: 'act:gen-stairs', label: 'Generiraj stopnice v model', category: 'Dejanja', icon: '⚡', action: () => { goTab('build', 'stairs'); setTimeout(() => el('s-generate')?.click(), 50); }, keywords: ['generiraj stopnice', 'ustvari stopnice'] },
  { id: 'act:gen-facade', label: 'Generiraj fasado v model', category: 'Dejanja', icon: '⚡', action: () => { goTab('build', 'facade'); setTimeout(() => el('fa-generate')?.click(), 50); }, keywords: ['generiraj fasado', 'ustvari fasado'] },
  { id: 'act:export-pdfa', label: 'Izvozi arhivski PDF/A dokumentacije', category: 'Dejanja', icon: '📑', action: () => { goTab('out', null, 'doc'); setTimeout(() => (el('doc-pdfa') || el('sheet-pdf'))?.click(), 80); }, keywords: ['izvozi pdf', 'pdf/a', 'arhivski pdf', 'tisk'] },
  { id: 'act:export-bom', label: 'Izvozi kosovnico v CSV', category: 'Dejanja', icon: '📊', action: () => { el('bom-export')?.click(); }, keywords: ['izvozi csv', 'kosovnica csv', 'tabela'] },
  { id: 'act:export-dxf', label: 'Izvozi 2D risbo v DXF (CAD)', category: 'Dejanja', icon: '📐', action: () => { goTab('out', null, 'ex'); setTimeout(() => el('ex-dxf')?.click(), 60); }, keywords: ['izvozi dxf', 'cad', 'autocad'] },
  { id: 'act:theme', label: 'Preklopi svetlo / temno temo', category: 'Dejanja', icon: '🌓', action: () => { el('btn-theme')?.click(); }, keywords: ['preklopi temo', 'temna tema', 'svetla tema', 'dark mode', 'nočni način'] },
  { id: 'act:field', label: 'Preklopi terenski način (velike kontrole)', category: 'Dejanja', icon: '🧤', action: () => { el('btn-field')?.click(); }, keywords: ['teren', 'terenski način', 'rokavice', 'sonce', 'tablica'] },
  { id: 'act:keys', label: 'Prikaži vse tipkovne bližnjice', category: 'Dejanja', icon: '⌨️', shortcut: 'Shift+?', action: () => { el('modal-keys')?.classList.add('open'); }, keywords: ['bližnjice', 'tipkovnica', 'ukazi', 'f3', 'f7', 'f8'] },
  { id: 'cmd:undo', label: 'Razveljavi zadnjo spremembo (Undo)', category: 'Urejanje', icon: '↩', shortcut: 'Ctrl+Z', action: () => bus.emit('cmd-undo'), keywords: ['undo', 'razveljavi', 'nazaj'] },
  { id: 'cmd:redo', label: 'Uveljavi razveljavljeno spremembo (Redo)', category: 'Urejanje', icon: '↪', shortcut: 'Ctrl+Y', action: () => bus.emit('cmd-redo'), keywords: ['redo', 'uveljavi', 'ponovi'] },
  { id: 'ai:copilot', label: 'Odpri: SOMA pomočnik (ukazi v naravnem jeziku)', category: 'Orodja', icon: '✦', action: () => { import('./copilot.js').then(m => m.openCopilot()); }, keywords: ['pomočnik', 'ai', 'soma', 'naravni jezik', 'asistent'] },
];
const toolCommands = () => {
  const tools = [
    ['select', 'Izberi', 'V'], ['line', 'Črta', 'L'], ['poly', 'Polilinija', 'P'], ['rect', 'Pravokotnik', 'R'],
    ['circle', 'Krog', 'C'], ['arc', 'Lok', 'A'], ['move', 'Premik', 'M'], ['copy', 'Kopiraj', 'X'],
    ['dim-h', 'Vodoravna kota', 'D'], ['dim-chain', 'Verižna kota', 'T'], ['dim-angle', 'Kotna kota', 'G'],
    ['dim-elev', 'Višinska kota', 'E'], ['label', 'Oznaka materiala', 'O'],
  ];
  return tools.map(([t, label, sc]) => ({
    id: 'tool:' + t,
    label: 'Orodje: ' + label,
    category: 'Orodja',
    icon: '🛠',
    shortcut: sc,
    keywords: ['orodje', 'risanje', label.toLowerCase()],
    action: () => {
      goTab('draw');
      setTimeout(() => document.querySelector(`.tool[data-tool="${t}"]`)?.click(), 40);
    },
  }));
};
const viewCommands = () => {
  try {
    return state.views.map(v => ({
      id: 'view:' + v.id,
      label: 'Pogled: ' + v.name,
      category: 'Pogledi',
      icon: '🗺',
      hint: `${v.entities.length} el. · ${v.dims.length} kot`,
      keywords: ['pogled', 'view', v.name.toLowerCase()],
      action: () => {
        goTab('draw');
        setTimeout(() => {
          const vs = el('view-select');
          if (vs && [...vs.options].some(o => o.value === v.id)) {
            vs.value = v.id;
            vs.dispatchEvent(new window.Event('change', { bubbles: true }));
          }
        }, 60);
      },
    }));
  } catch (e) { return []; }
};
const elementCommands = () => {
  const out = [];
  try {
    for (const m of Object.values(state.models || {})) {
      for (const e of m.elements.slice(0, 400)) {
        if (!e.name) continue;
        out.push({
          id: 'el:' + e.id,
          label: `Element: ${e.name} (${e.tag || ''})`,
          category: 'Elementi',
          icon: '▪',
          hint: e.genKey ? String(e.genKey) : '',
          keywords: ['element', e.tag || '', e.name.toLowerCase(), e.role || ''],
          action: () => {
            goTab('model');
            setTimeout(() => {
              const b = document.querySelector(`#m3-tree [data-pick="${e.id}"]`);
              if (b) b.click();
            }, 120);
          },
        });
      }
    }
  } catch (e) { /* tiho */ }
  return out;
};

// ---- zagon ----
export function initPalette() {
  if (typeof document === 'undefined') return;
  // HTML lupina (če je ni v index.html, jo ustvarimo)
  if (!el('palette')) {
    const div = document.createElement('div');
    div.id = 'palette';
    div.className = 'palette';
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-label', 'Ukazna paleta');
    div.setAttribute('aria-hidden', 'true');
    div.innerHTML = `
      <div class="pal-box">
        <div class="pal-search">
          <span class="pal-glass">🔍</span>
          <input id="pal-input" role="combobox" aria-expanded="true" aria-controls="pal-list"
                 aria-autocomplete="list" placeholder="Vnesi ukaz, modul, pogled ali element …" autocomplete="off">
          <kbd class="pal-kbd">Esc</kbd>
        </div>
        <div id="pal-list" class="pal-list" role="listbox" aria-label="Zadetki"></div>
        <div class="pal-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigacija</span>
          <span><kbd>Enter</kbd> izvedi</span>
          <span><kbd>Esc</kbd> zapri</span>
          <span class="pal-foot-hint">Fuzzy iskanje · pogosti ukazi se uvrstijo višje</span>
        </div>
      </div>`;
    document.body.appendChild(div);
    div.addEventListener('mousedown', (ev) => { if (ev.target === div) close(); });
    div.addEventListener('click', (ev) => { if (ev.target.classList.contains('pal-box')) return; });
    const backdrop = div;
    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) close(); });
  }
  const inp = el('pal-input');
  inp?.addEventListener('input', () => { query = inp.value; cursor = 0; render(); });
  document.addEventListener('keydown', onKeydown);
  // vidni sprožilec v glavi (kot v Figma/Linear – natisnjena bližnjica uči uporabnika)
  const btn = el('btn-palette');
  if (btn) {
    btn.addEventListener('click', () => openPalette(''));
    btn.innerHTML = `<svg class="ic" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg><span class="pal-text">Išči / ukazi</span> <kbd class="pal-kbd">Ctrl K</kbd>`;
  }
  registerCommands([...navCommands(), ...toolCommands()]);
  registerCommandProvider(viewCommands);
  registerCommandProvider(elementCommands);
}
