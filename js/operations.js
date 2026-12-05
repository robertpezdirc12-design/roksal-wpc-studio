// Operacije vmesnika: tipiziran register dejanj, ki jih lahko izvede AI (po
// potrditvi uporabnika) ali uporabnik sam. Vzorec iz raziskave: agent izvaja
// dovoljene operacije prek enotnega registra – vsaka operacija je označena,
// ima jasen rezultat in je povrnljiva (undo), kjer je to smiselno.
import { state, commit, pushUndo, saveLocal, bus } from './state.js';
import { createRevision } from './versions.js';
import { applyTemplate, listTemplates } from './templates.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const click = (sel) => {
  const n = typeof sel === 'string' ? document.querySelector(sel) : sel;
  if (!n) return false;
  n.click();
  return true;
};

// register operacij: run(args) -> { ok, msg }
export const OPERATIONS = {
  navigate: {
    label: 'Odpri zaslon',
    run: ({ tab, sub }) => {
      const map = { izris: 'draw', risalnik: 'draw', model3d: 'model', '3d': 'model', izhodi: 'out', meritve: 'measure', pisarna: 'office', konstrukcija: 'build' };
      const t = map[tab] || tab;
      click(`.tab-btn[data-tab="${t}"]`);
      if (sub) setTimeout(() => click(`.osub[data-o="${sub}"], .bsub[data-b="${sub}"]`), 60);
      return { ok: true, msg: `Odprt zaslon ${t}${sub ? ' › ' + sub : ''}` };
    },
  },
  generate: {
    label: 'Generiraj konstrukcijo',
    run: ({ module }) => {
      const key = String(module || '').trim().toLowerCase();
      const btn = {
        wpcfence: 'wf-generate', fence: 'wf-generate', ograja: 'wf-generate', ograda: 'wf-generate', 'wpc ograja': 'wf-generate',
        deck: 'd-generate', terasa: 'd-generate', terrase: 'd-generate', balkon: 'd-generate',
        stairs: 's-generate', stopnice: 's-generate', stopnisce: 's-generate', 'stopnišče': 's-generate',
        facade: 'fa-generate', fasada: 'fa-generate', obloga: 'fa-generate',
      }[key];
      if (!btn) return { ok: false, msg: 'Neznan modul: ' + module };
      const ok = click('#' + btn);
      return { ok, msg: ok ? `Modul ${key} generiran (2D + 3D + kosovnica)` : 'Gumb generiranja ni najden' };
    },
  },
  run_check: {
    label: 'Zaženi kontrolo kakovosti',
    run: () => {
      click('.tab-btn[data-tab="out"]');
      setTimeout(() => click('.osub[data-o="qc"]'), 40);
      setTimeout(() => click('#qc-run'), 90);
      return { ok: true, msg: 'Kontrola kakovosti zagnana (13 preverjanj)' };
    },
  },
  export_pdf: {
    label: 'Natisni / PDF',
    run: () => ({ ok: click('#sheet-print') || click('#btn-print'), msg: 'Odprto tiskanje tehničnih risb (PDF)' }),
  },
  export_xlsx: {
    label: 'Izvozi Excel',
    run: () => ({ ok: click('#ex-xlsx'), msg: 'Excel (XLSX) izvožen: povzetek, kosovnica, razrez' }),
  },
  export_dxf: {
    label: 'Izvozi DXF',
    run: () => ({ ok: click('#ex-dxf'), msg: 'DXF izvožen (2D, mm)' }),
  },
  export_zip: {
    label: 'Paket za naročilo (ZIP)',
    run: () => ({ ok: click('#ex-zip'), msg: 'Paket ZIP pripravljen (projekt, risbe, kosovnica)' }),
  },
  create_revision: {
    label: 'Ustvari revizijo',
    run: ({ note }) => {
      const rev = createRevision(note || 'Sprememba prek AI pomočnika');
      return { ok: !!rev, msg: `Revizija ${rev} ustvarjena (risbe in podatki ohranjeni)` };
    },
  },
  save_project: {
    label: 'Shrani projekt',
    run: () => {
      pushUndo();
      saveLocal();
      return { ok: true, msg: 'Projekt shranjen (samodejno + lokalno)' };
    },
  },
  open_template: {
    label: 'Uporabi predlogo',
    run: ({ id, name }) => {
      const list = listTemplates();
      const t = list.find(x => x.id === id) || list.find(x => x.name && x.name.toLowerCase().includes(String(name || '').toLowerCase()));
      if (!t) return { ok: false, msg: 'Predloga ni najdena' };
      applyTemplate(t);
      return { ok: true, msg: `Predloga »${t.name}« uporabljena` };
    },
  },
  toggle_field_mode: {
    label: 'Preklopi terenski način',
    run: () => ({ ok: click('#btn-field'), msg: 'Terenski način preklopljen' }),
  },
  set_theme: {
    label: 'Nastavi temo',
    run: ({ theme }) => {
      click('#btn-theme'); // kroži sistemsko → svetlo → temno
      return { ok: true, msg: 'Tema preklopljena (cikel: sistemsko/svetlo/temno)' };
    },
  },
  open_help: {
    label: 'Odpri pomoč',
    run: () => ({ ok: click('#btn-help'), msg: 'Pomoč odprta' }),
  },
};

// ---- lastni tokovi (uporabniški makroji): shranjene verige operacij ----
const WF_KEY = 'roksal-workflows-v1';
const OPLOG_KEY = 'roksal-oplog-v1';

export const BUILTIN_WORKFLOWS = [
  { id: 'wf-izdaja', builtin: true, name: 'Priprava za izdajo', desc: 'kontrola → revizija → PDF',
    ops: [{ op: 'run_check' }, { op: 'create_revision', args: { note: 'Priprava za izdajo' } }, { op: 'export_pdf' }] },
  { id: 'wf-paket', builtin: true, name: 'Paket za naročilo', desc: 'kontrola → revizija → ZIP',
    ops: [{ op: 'run_check' }, { op: 'create_revision', args: { note: 'Paket za naročilo' } }, { op: 'export_zip' }] },
  { id: 'wf-ponudba', builtin: true, name: 'Priprava ponudbe', desc: 'shranjevanje → pisarna → Excel',
    ops: [{ op: 'save_project' }, { op: 'navigate', args: { tab: 'office' } }, { op: 'export_xlsx' }] },
];

function loadWorkflows() {
  try {
    if (typeof localStorage === 'undefined') return [];
    return JSON.parse(localStorage.getItem(WF_KEY) || '[]');
  } catch (e) { return []; }
}
export function listWorkflows() { return [...BUILTIN_WORKFLOWS, ...loadWorkflows()]; }
export function saveWorkflow(name, ops) {
  const wf = {
    id: 'wf-' + Math.random().toString(36).slice(2, 8),
    name: name || 'Moj tok',
    desc: (ops || []).map(o => OPERATIONS[o.op]?.label || o.op).join(' → '),
    ops: ops || [],
    created: new Date().toISOString().slice(0, 10),
  };
  const list = loadWorkflows();
  list.push(wf);
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(WF_KEY, JSON.stringify(list)); } catch (e) { /* tiho */ }
  return wf;
}
export function deleteWorkflow(id) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WF_KEY, JSON.stringify(loadWorkflows().filter(w => w.id !== id)));
  } catch (e) { /* tiho */ }
}

// ---- dnevnik operacij (sledljivost: kdo je kaj izvedel in kdaj) ----
function loadLog() {
  try {
    if (typeof localStorage === 'undefined') return [];
    return JSON.parse(localStorage.getItem(OPLOG_KEY) || '[]');
  } catch (e) { return []; }
}
export function listOpLog() { return loadLog(); }
export function clearOpLog() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(OPLOG_KEY, '[]'); } catch (e) { /* tiho */ }
}
function pushLog(msg, ok) {
  const log = loadLog();
  log.push({ t: new Date().toISOString().slice(0, 16).replace('T', ' '), msg, ok: !!ok });
  while (log.length > 60) log.shift();
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(OPLOG_KEY, JSON.stringify(log)); } catch (e) { /* tiho */ }
}

export function initOperations() {
  renderOpLog();
  bus.on('change', () => {
    if (typeof document !== 'undefined' && document.getElementById('tab-office')?.classList.contains('active')) {
      clearTimeout(initOperations._t);
      initOperations._t = setTimeout(renderOpLog, 250);
    }
  });
}

// izvede seznam operacij po vrsti in vrne poročilo (korak za korakom)
export function renderOpLog() {
  const host = typeof document !== 'undefined' ? document.getElementById('oplog-container') : null;
  if (!host) return;
  const log = loadLog().slice(-12).reverse();
  host.innerHTML = `
    <h4>Dnevnik operacij (sledljivost izvedb)</h4>
    ${log.length ? `<table class="data"><thead><tr><th>Čas</th><th>Operacija</th><th></th></tr></thead><tbody>
      ${log.map(e => `<tr><td class="muted">${e.t}</td><td>${String(e.msg).replace(/</g, '&lt;')}</td>
        <td>${e.ok ? '<span class="badge ok">✓</span>' : '<span class="badge err">✗</span>'}</td></tr>`).join('')}
    </tbody></table>` : '<div class="empty-box">Dnevnik je prazen – izvedene operacije bodo zabeležene tukaj.</div>'}
    ${log.length ? '<button class="btn small" id="oplog-clear">Počisti dnevnik</button>' : ''}`;
  document.getElementById('oplog-clear')?.addEventListener('click', () => {
    clearOpLog();
    renderOpLog();
  });
}

export function runOperations(ops) {
  const results = [];
  for (const op of ops || []) {
    const def = OPERATIONS[op.op];
    if (!def) {
      results.push({ ok: false, msg: `Neznana operacija: ${op.op}` });
      continue;
    }
    try {
      const r = def.run(op.args || op) || { ok: false, msg: 'brez rezultata' };
      const entry = { ok: !!r.ok, msg: `${def.label}: ${r.msg}` };
      results.push(entry);
      pushLog(entry.msg, entry.ok);
    } catch (e) {
      const entry = { ok: false, msg: `${def.label}: napaka (${String(e.message || e).slice(0, 60)})` };
      results.push(entry);
      pushLog(entry.msg, false);
    }
  }
  commit();
  renderOpLog();
  return results;
}
