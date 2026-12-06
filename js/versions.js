// Zanesljivo shranjevanje, revizije/različice, samodejno shranjevanje, varnostne kopije,
// uporabniške pravice in terenski način (telefon).
import { state, setState, exportJSON, importJSON, commit, bus, profileById, getChangeHistory, undo, undoCount } from './state.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const BK_KEY = 'roksal-backups-v1';

// ---- revizije / različice ----
export function createRevision(note = '') {
  state.versions = state.versions || [];
  const snap = JSON.stringify({
    views: state.views, measurements: state.measurements, points: state.points,
    components: state.components, assembly: state.assembly, models: state.models,
    reports: state.reports, generators: state.generators, project: state.project, order: state.order,
  });
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const rev = letters[state.versions.length % 26] || 'A' + state.versions.length;
  state.versions.push({
    rev, date: new Date().toISOString().slice(0, 16).replace('T', ' '),
    author: state.project.author || '', note, snapshot: snap,
    summary: `${state.views.reduce((s, v) => s + v.entities.length, 0)} elementov, ${state.components.length} komponent`,
  });
  state.project.rev = rev;
  commit();
  return rev;
}
export function restoreRevision(idx) {
  const v = (state.versions || [])[idx];
  if (!v) return false;
  const snap = JSON.parse(v.snapshot);
  Object.assign(state, snap);
  state.project.rev = v.rev;
  commit();
  return true;
}

// ---- primerjava revizije s trenutnim stanjem (stabilnost posodobitev) ----
export function compareRevisionToCurrent(idx) {
  const v = (state.versions || [])[idx];
  if (!v) return null;
  let snap;
  try { snap = JSON.parse(v.snapshot); } catch (e) { return null; }
  const count = (s) => {
    let val = 0;
    const entsByComp = new Map();
    for (const vw of (s.views || [])) {
      for (const e of (vw.entities || [])) {
        if (e.componentId) entsByComp.set(e.componentId, (entsByComp.get(e.componentId) || 0) + 1);
      }
    }
    for (const c of (s.components || [])) {
      const p = profileById(c.profile || '') || {};
      const cena = +p.cena || 0;
      if (!cena) continue;
      const qty = c.mode === 'fixed' ? (+c.qty || 0) : (entsByComp.get(c.id) || 0);
      val += qty * cena;
    }
    return {
      ents: (s.views || []).reduce((a, x) => a + (x.entities || []).length, 0),
      dims: (s.views || []).reduce((a, x) => a + (x.dims || []).length, 0),
      comps: (s.components || []).length,
      meas: (s.measurements || []).length,
      els3d: Object.values(s.models || {}).reduce((a, m) => a + (m.elements || []).length, 0),
      val: Math.round(val * 100) / 100,
    };
  };
  const a = count(snap), b = count(state);
  const rows = [
    ['Elementov v risbah', a.ents, b.ents],
    ['Kot in oznak', a.dims, b.dims],
    ['Komponent kosovnice', a.comps, b.comps],
    ['3D elementov', a.els3d, b.els3d],
    ['Meritev', a.meas, b.meas],
    ['Okvirni material (€)', a.val, b.val],
  ];
  // razlike parametrov generatorjev
  const paramDiffs = [];
  for (const [key, g] of Object.entries(state.generators || {})) {
    const oldG = (snap.generators || {})[key];
    const now = g?.params || {}, before = oldG?.params || {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(now)])) {
      const fa = JSON.stringify(before[k]), fb = JSON.stringify(now[k]);
      if (fa !== fb) {
        const fmt = (x) => Array.isArray(x) ? `${x.length} vnosov` : x == null ? '—' : String(x).replace('.', ',');
        paramDiffs.push({ module: key, param: k, from: fmt(before[k]), to: fmt(now[k]) });
      }
    }
  }
  return { rev: v.rev, date: v.date, rows, paramDiffs };
}

// ---- varnostne kopije (obroč v localStorage + pomnilniško nadomestilo) ----
let memRing = [];
export function backupRing() {
  if (typeof localStorage === 'undefined') return memRing;
  try { return JSON.parse(localStorage.getItem(BK_KEY) || '[]'); } catch (e) { return memRing; }
}
let lastBackupAt = 0;
export function pushBackup(force = false) {
  // samodejne kopije: največ ena na 30 s (varčevanje s prostorom); force = ročna kopija
  if (!force && Date.now() - lastBackupAt < 30000 && backupRing().length > 0) return;
  lastBackupAt = Date.now();
  const ring = backupRing();
  ring.push({ date: new Date().toISOString().slice(0, 16).replace('T', ' '), data: exportJSON() });
  while (ring.length > 3) ring.shift();
  if (typeof localStorage === 'undefined') { memRing = ring; return; }
  try { localStorage.setItem(BK_KEY, JSON.stringify(ring)); } catch (e) { /* poln pomnilnik */ }
}
export function downloadBackup() {
  const blob = new Blob([exportJSON()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `varnostna-kopija-${state.project.number || 'projekt'}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---- uporabniške pravice ----
export const ROLES = {
  upravitelj: { label: 'Upravitelj', edit: ['design', 'biz', 'meas', 'docs'] },
  projektant: { label: 'Projektant', edit: ['design', 'meas', 'docs'] },
  monter: { label: 'Monter', edit: ['meas', 'docs'] },
  ogled: { label: 'Ogled (samo pregled)', edit: [] },
};
export function canEdit(kind) {
  const role = ROLES[state.user?.role || 'upravitelj'] || ROLES.upravitelj;
  return role.edit.includes(kind);
}
const DESIGN_BTS = '#wf-generate, #d-generate, #s-generate, #fa-generate, #m3-apply-params, .tool';
const BIZ_BTS = '#ord-make-offer, #ord-make-proc, #stk-add, #ws-oc-add, #cut-save-offcuts';
const MEAS_BTS = '#meas-add, #chain-add, #chain-send, #coord-add, #laser-record, #laser-parse, #photo-finish, #photo-send';
export function applyPermissions() {
  const set = (sel, allowed) => document.querySelectorAll(sel).forEach(b => {
    b.disabled = !allowed;
    b.title = allowed ? '' : 'Vaša vloga nima pravice urejanja (Roksal pravice)';
  });
  set(DESIGN_BTS, canEdit('design'));
  set(BIZ_BTS, canEdit('biz'));
  set(MEAS_BTS, canEdit('meas'));
}

// ---- terenski način (telefon) ----
export function toggleFieldMode() {
  const on = !document.body.classList.contains('field-mode');
  document.body.classList.toggle('field-mode', on);
  if (on) {
    document.querySelector('.tab-btn[data-tab="measure"]')?.click();
    toast(on ? 'Terenski način: meritve, fotografije in laser v ospredju' : 'Terenski način izklopljen');
  }
  return on;
}

// ---- prikaz revij v Pisarni ----
export function renderVersions() {
  const host = el('versions-container');
  if (!host) return;
  const versions = state.versions || [];
  const ring = backupRing();
  host.innerHTML = `
    <h4>Revizije in različice projekta</h4>
    <div class="row">
      <label class="grow">Opomba revizije <input id="ver-note" placeholder="npr. spremenjena višina ograje"></label>
      <button class="btn primary small" id="ver-create">Ustvari revizijo</button>
      <button class="btn small" id="bk-download">Varnostna kopija (prenos)</button>
      <label class="btn small file-btn">Obnovi iz kopije<input type="file" id="bk-restore" accept=".json" hidden></label>
    </div>
    <table class="data"><thead><tr><th>Rev.</th><th>Datum</th><th>Avtor</th><th>Opomba</th><th>Povzetek</th><th></th></tr></thead>
      <tbody>${versions.slice().reverse().map((v, ri2) => {
        const idx = versions.length - 1 - ri2;
        return `<tr><td><b>${esc(v.rev)}</b></td><td>${esc(v.date)}</td><td>${esc(v.author)}</td>
          <td>${esc(v.note || '—')}</td><td class="muted">${esc(v.summary || '')}</td>
          <td><button class="mini" data-cmp="${idx}">Primerjaj</button>
              <button class="mini" data-restore="${idx}">Obnovi</button></td></tr>`;
      }).join('') || '<tr><td colspan="6" class="muted">Ni revizij – ustvarite prvo</td></tr>'}</tbody></table>
    <div id="ver-diff"></div>
    <h4 style="margin-top:14px">Zgodovina sprememb v seji (${getChangeHistory().length}) ${undoCount() ? `<button type="button" class="mini" id="ver-undo-last">↩ Razveljavi zadnjo (${undoCount()})</button>` : ''}</h4>
    <div class="change-timeline">${getChangeHistory().slice(0, 12).map(h =>
      `<div class="tl-row"><code class="tl-time">${esc(h.at)}</code> <span>${esc(h.label)}</span></div>`
    ).join('') || '<div class="muted">V tej seji še ni bilo zabeleženih sprememb.</div>'}</div>
    <p class="hint">Samodejno shranjevanje poteka sproti v brskalniku; varnostne kopije (zadnje 3) se hranijo ločeno.
    Trenutna revizija risb: <b>${esc(state.project.rev || 'A')}</b> · št. naročila: <b>${esc(state.order?.number || '—')}</b>.</p>`;
  el('ver-undo-last')?.addEventListener('click', () => {
    if (undo()) { toast('Zadnja sprememba razveljavljena'); renderVersions(); }
  });
  el('ver-create')?.addEventListener('click', () => {
    const rev = createRevision(el('ver-note')?.value || '');
    toast(`Revizija ${rev} ustvarjena`);
    renderVersions();
  });
  el('bk-download')?.addEventListener('click', () => { downloadBackup(); toast('Varnostna kopija prenesena'); });
  el('bk-restore')?.addEventListener('change', (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        importJSON(String(rd.result));
        toast('Projekt obnovljen iz varnostne kopije');
        renderVersions();
      } catch (e) { toast('Neveljavna varnostna kopija'); }
    };
    rd.readAsText(f);
    ev.target.value = '';
  });
  host.querySelectorAll('[data-cmp]').forEach(b => b.addEventListener('click', () => {
    const cmp = compareRevisionToCurrent(+b.dataset.cmp);
    const diffHost = el('ver-diff');
    if (!cmp || !diffHost) return;
    const changed = cmp.rows.filter(r => r[1] !== r[2]);
    diffHost.innerHTML = `
      <h4>Primerjava revizije ${esc(cmp.rev)} (${esc(cmp.date)}) s trenutnim stanjem</h4>
      <table class="data"><thead><tr><th>Merilo</th><th>Rev. ${esc(cmp.rev)}</th><th>Trenutno</th><th>Sprememba</th></tr></thead>
        <tbody>
          ${cmp.rows.map(([label, from, to]) => `<tr${from !== to ? ' style="background:#fffbeb"' : ''}>
            <td>${label}</td><td class="num">${from}</td><td class="num">${to}</td>
            <td class="num">${from === to ? '—' : (to - from > 0 ? '+' : '') + (to - from)}</td></tr>`).join('')}
        </tbody></table>
      ${cmp.paramDiffs.length ? `<h4>Spremenjeni parametri (${cmp.paramDiffs.length})</h4>
        <table class="data"><thead><tr><th>Modul</th><th>Parameter</th><th>Rev. ${esc(cmp.rev)}</th><th>Trenutno</th></tr></thead>
          <tbody>${cmp.paramDiffs.slice(0, 20).map(p => `<tr>
            <td>${esc(p.module)}</td><td>${esc(p.param)}</td><td>${esc(p.from)}</td><td><b>${esc(p.to)}</b></td></tr>`).join('')}</tbody></table>`
        : '<p class="hint">Parametri generatorjev se od revizije ne razlikujejo.</p>'}
      <p class="hint">Primerjava je informativna; obnova revizije povrne celotno stanje (2D, 3D, kosovnico in parametre).</p>`;
  }));
  host.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', () => {
    if (restoreRevision(+b.dataset.restore)) {
      toast('Revizija obnovljena – risbe, 3D in kosovnica usklajeni');
      renderVersions();
    }
  }));
}
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function toast(m) {
  const t = el('toast');
  if (!t) return;
  t.textContent = m;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}

// ---- zagon ----
export function initVersions() {
  if (!state.user) state.user = { role: 'upravitelj' };
  if (!state.versions) state.versions = [];
  // samodejno shranjevanje + obvestilo + varnostni obroč
  let first = true;
  bus.on('change', () => {
    const stamp = el('save-indicator');
    if (stamp) stamp.textContent = 'Samodejno shranjeno · ' + new Date().toLocaleTimeString('sl-SI');
    if (!first) pushBackup();
    first = false;
    if (el('tab-office')?.classList.contains('active')) renderVersions();
    applyPermissions();
  });
  renderVersions();
  applyPermissions();
  const rs = el('role-select');
  if (rs) {
    rs.value = state.user.role;
    rs.addEventListener('change', () => {
      state.user.role = rs.value;
      commit();
      applyPermissions();
      toast(`Vloga: ${ROLES[state.user.role].label}`);
    });
  }
  el('btn-field')?.addEventListener('click', toggleFieldMode);
}
