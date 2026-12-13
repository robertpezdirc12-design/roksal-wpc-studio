// Nadzorna plošča uporabnosti (KPI): meri uspešnost vmesnika po merilih iz
// UI/UX raziskave – uporaba ukazne palete, sprejetost predlogov SOMA pomočnika,
// uporaba kontrolnih popravkov, izvozi in voden ogled. Vse lokalno in pregledno.
import { state, bus } from './state.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const KPI_KEY = 'roksal-kpis-v1';
const COP_KEY = 'roksal-copilot-stats';
const TOUR_KEY = 'roksal-tour-v1';

function loadKpis() {
  try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(KPI_KEY)) || '{}') || {}; } catch (e) { return {}; }
}
function saveKpis(s) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KPI_KEY, JSON.stringify(s)); } catch (e) { /* tiho */ }
}
export function bumpKpi(name, n = 1) {
  const s = loadKpis();
  s[name] = (s[name] || 0) + n;
  saveKpis(s);
  if (typeof document !== 'undefined' && el('tab-office')?.classList.contains('active')) renderKpis();
}
export function kpiSnapshot() {
  const s = loadKpis();
  const cop = (() => {
    try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(COP_KEY)) || '{}') || {}; } catch (e) { return {}; }
  })();
  const tourDone = (() => {
    try { return typeof localStorage !== 'undefined' && !!localStorage.getItem(TOUR_KEY); } catch (e) { return false; }
  })();
  const copTotal = (cop.applied || 0) + (cop.dismissed || 0);
  return {
    paletteOpen: s.paletteOpen || 0,
    paletteExec: s.paletteExec || 0,
    qcRun: s.qcRun || 0,
    qcFix: s.qcFix || 0,
    exports: s.exports || 0,
    saves: s.saves || 0,
    copShown: cop.shown || 0,
    copApplied: cop.applied || 0,
    copRate: copTotal ? Math.round((cop.applied || 0) / copTotal * 100) : null,
    tourDone,
  };
}

function card(label, value, note, ok = null) {
  const color = ok === true ? '#16a34a' : ok === false ? '#8a4b08' : '#1d4ed8';
  return `<div class="kpi-k"><b style="color:${color}">${value}</b><span><b>${label}</b><br>${note}</span></div>`;
}

export function renderKpis() {
  const host = el('kpis-container');
  if (!host) return;
  const k = kpiSnapshot();
  host.innerHTML = `
    <h4>Uporabnost sistema (KPI)</h4>
    <div class="kpi">
      ${card('Ukazna paleta', `${k.paletteExec} / ${k.paletteOpen}`, 'izvedenih ukazov / odprtih palete · cilj: ≥ 30 % ukazov prek palete')}
      ${card('SOMA pomočnik', k.copRate != null ? `${k.copRate} %` : '—', `sprejetost predlogov (${k.copApplied} od ${k.copShown + k.copApplied}) · cilj: > 50 %`, k.copRate != null ? k.copRate >= 50 : null)}
      ${card('Kontrola kakovosti', `${k.qcFix} / ${k.qcRun}`, 'izvedenih popravkov z enim klikom / zagonov kontrole')}
      ${card('Izvozi in shranjevanja', `${k.exports} / ${k.saves}`, 'izvozov dokumentov / shranjevanj projekta')}
      ${card('Voden ogled', k.tourDone ? 'opravljen' : 'ni opravljen', 'uvajanje v sistem', k.tourDone)}
    </div>
    <p class="hint">Merila so določena v UI/UX raziskavi (december 2026): sprejetost predlogov nad 50 % pomeni, da je pomočnik res uporaben;
    nad 70 % se ukrep splača avtomatizirati. Podatki se zbirajo lokalno v brskalniku.</p>`;
}

export function initKpis() {
  if (typeof document === 'undefined') return;
  bus.on('kpi', ({ name, n }) => bumpKpi(name, n));
  bus.on('change', () => {
    if (el('tab-office')?.classList.contains('active')) {
      clearTimeout(initKpis._t);
      initKpis._t = setTimeout(renderKpis, 250);
    }
  });
  // odčitavanje obstoječih gumbov (brez posega v ostale module)
  el('qc-run')?.addEventListener('click', () => bumpKpi('qcRun'));
  // popravki z enim klikom v kontroli (delegirano – deluje tudi po ponovnem izrisu)
  document.addEventListener('click', (ev) => {
    if (ev.target.closest && ev.target.closest('[data-fix]')) bumpKpi('qcFix');
  });
  el('btn-save')?.addEventListener('click', () => bumpKpi('saves'));
  for (const id of ['ex-pdf', 'ex-svg', 'ex-dxf', 'ex-stl', 'ex-3mf', 'ex-step', 'ex-step-brep', 'ex-zip', 'ex-share']) {
    el(id)?.addEventListener('click', () => bumpKpi('exports'));
  }
  renderKpis();
}
