// Delavnica: razrez za delavniško uporabo – nalepke s QR-kodo za vsak kos,
// palice z oznakami kosov, skladišče ostankov in primerjava razreznih rešitev.
import { round } from './geometry.js';
import { state, commit, bus } from './state.js';
import { computeCut, compareCutStrategies, printElement, GROUP_LABELS } from './output.js';
import { qrSVG, QRTooLong } from './qr.js';
import { downloadCSV, toast } from './measure.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
let wsRendered = false;
let labelShowAll = false; // razširitev nalepk (privzeto prvih 60 – DOM zmogljivost)

export function refreshWorkshop() { renderWorkshop(); }

export function initWorkshop() {
  el('ws-compare')?.addEventListener('click', () => {
    renderComparison();
    toast('Primerjava razreznih rešitev izračunana');
  });
  el('ws-oc-add')?.addEventListener('click', () => {
    const len = parseFloat(el('ws-oc-len')?.value);
    const qty = parseInt(el('ws-oc-qty')?.value || '1', 10);
    const note = el('ws-oc-note')?.value || '';
    if (!isFinite(len) || len < 100) { toast('Vnesite dolžino ostanka (≥ 100 mm)'); return; }
    state.cut.offcuts = state.cut.offcuts || [];
    const ex = state.cut.offcuts.find(o => Math.abs(o.len - len) < 1);
    if (ex) ex.qty = (ex.qty || 1) + qty;
    else state.cut.offcuts.push({ id: 'oc' + Date.now().toString(36), len: round(len, 1), qty, note });
    commit();
    renderWorkshop();
  });
  el('ws-print-labels')?.addEventListener('click', () => {
    labelShowAll = true; // za tisk morajo biti vse nalepke izrisane
    renderWorkshop();
    printElement(el('ws-labels'), 'Nalepke kosov');
  });
  el('ws-print-plan')?.addEventListener('click', () => printElement(el('ws-plan'), 'Razrezni načrt'));
  el('ws-export-pieces')?.addEventListener('click', () => {
    const res = computeCut();
    const rows = [['oznaka', 'profil', 'koda', 'dolzina_mm', 'palica', 'vrstni_red', 'ocenjeno']];
    for (const g of res.groups) {
      g.bars.forEach((b, bi) => b.cuts.forEach((c, ci) => {
        rows.push([c.label || '', g.profile, g.code || '', round(c.len, 1), (b.source === 'skladišče' ? 'O' : 'P') + (bi + 1), ci + 1, c.est ? 'DA' : 'NE']);
      }));
    }
    downloadCSV('razrez-kosi.csv', rows);
  });
  el('cut-strategy')?.addEventListener('change', (ev) => { state.cut.strategy = ev.target.value; commit(); });
  el('cut-use-offcuts')?.addEventListener('change', (ev) => { state.cut.useOffcuts = ev.target.checked; commit(); });
  el('cut-min-offcut')?.addEventListener('change', (ev) => { state.cut.minOffcut = parseFloat(ev.target.value) || 300; commit(); });
  let wsTimer = null;
  bus.on('change', () => {
    if (!el('tab-out')?.classList.contains('active') && wsRendered) return;
    clearTimeout(wsTimer);
    wsTimer = setTimeout(renderWorkshop, 60);
  });
  renderWorkshop();
}

function renderComparison() {
  const host = el('ws-comparison');
  if (!host) return;
  const result = compareCutStrategies();
  let html = '<h4>Primerjava razreznih rešitev</h4><table class="data"><thead><tr><th>Profil</th><th>Strategija</th><th>Palic</th><th>Ostanki uporabljeni</th><th>Odpad</th><th>Odpad (mm)</th><th>Shranjenih ostankov</th><th></th></tr></thead><tbody>';
  for (const [profile, variants] of result) {
    for (const v of variants) {
      html += `<tr>
        <td>${profile}</td><td>${v.name}</td>
        <td class="num"><b>${v.bars}</b></td><td class="num">${v.offcutsUsed}</td>
        <td class="num">${String(v.wastePct).replace('.', ',')} %</td><td class="num">${v.wasteLen}</td>
        <td class="num">${v.saved}</td>
        <td><button class="mini" data-strategy="${v.strategy}" data-use="${v.useOffcuts ? 1 : 0}">Uporabi</button></td>
      </tr>`;
    }
  }
  host.innerHTML = html + '</tbody></table><p class="hint">Priporočilo: izberite strategijo z najmanj palicami in odpadom; ostanki iz skladišča so zastonj material.</p>';
  host.querySelectorAll('[data-strategy]').forEach(b => b.addEventListener('click', () => {
    state.cut.strategy = b.dataset.strategy;
    state.cut.useOffcuts = b.dataset.use === '1';
    commit();
    toast('Strategija razreza uporabljena – razrez preračunan');
  }));
}

function renderWorkshop() {
  const hostPlan = el('ws-plan');
  const hostLabels = el('ws-labels');
  const hostOc = el('ws-offcuts');
  if (!hostPlan) return;
  const res = computeCut();

  // palice z oznakami kosov
  let planHtml = '<h4>Razrezni načrt po palicah (oznake kosov za delavnico)</h4>';
  for (const g of res.groups) {
    planHtml += `<div class="cut-group"><h4><code>${esc(g.code || '')}</code> ${esc(g.profile)} · ${g.barsCount} palic × ${g.stockLen} mm</h4>`;
    g.bars.forEach((b, i) => {
      const base = b.source === 'skladišče' ? b.len : g.stockLen;
      let x = 0;
      const segs = b.cuts.map(c => {
        const w = (c.len / base) * 100;
        const s = `<div class="cut-seg${c.est ? ' est' : ''}" style="left:${x}%;width:${Math.max(0.5, w)}%" title="${c.label || ''} · ${round(c.len, 1)} mm">${w > 5 ? (c.label || '') : ''}</div>`;
        x += w;
        return s;
      }).join('');
      const rest = round(b.remaining ?? 0);
      planHtml += `<div class="cut-bar"><span class="cut-label">${b.source === 'skladišče' ? 'Ostanek' : 'Palica'} ${i + 1}</span><div class="cut-track">${segs}</div><span class="cut-rest">${rest > 0 ? 'ost. ' + rest : ''}</span></div>`;
    });
    planHtml += '</div>';
  }
  hostPlan.innerHTML = planHtml;

  // nalepke s QR-kodo
  const allCuts = [];
  for (const g of res.groups) {
    g.bars.forEach((b, bi) => b.cuts.forEach((c, ci) => {
      allCuts.push({ ...c, code: g.code, profile: g.profile, spec: g.spec, bar: (b.source === 'skladišče' ? 'O' : 'P') + (bi + 1), idx: ci + 1 });
    }));
  }
  const CAP = labelShowAll ? 250 : 60;
  const shown = allCuts.slice(0, CAP);
  let labHtml = `<h4>Nalepke kosov s QR-kodo (${allCuts.length} kosov${allCuts.length > shown.length ? `, prikazanih prvih ${shown.length}` : ''})</h4><div class="label-grid">`;
  for (const c of shown) {
    let qr = '';
    try {
      qr = qrSVG([c.label || '', c.code || '', String(round(c.len, 1)), state.project.name || '', c.bar].join('|'), 22);
    } catch (e) {
      qr = e instanceof QRTooLong ? '<div class="muted">QR predolg</div>' : '<div class="muted">QR</div>';
    }
    labHtml += `<div class="label-card">
      ${qr}
      <div class="label-text">
        <b>${esc(c.label || '')}</b>
        <span>${esc(c.code || '')} ${esc(c.spec || '')}</span>
        <span>${round(c.len, 1)} mm ${c.est ? '≈' : ''}</span>
        <span class="muted">${esc(state.project.name || '')} · ${c.bar}</span>
      </div>
    </div>`;
  }
  hostLabels.innerHTML = labHtml + '</div>'
    + (allCuts.length > shown.length ? `<button class="btn small" id="ws-labels-more" style="margin-top:10px">Prikaži vseh ${Math.min(250, allCuts.length)} nalepk</button>` : '');
  el('ws-labels-more')?.addEventListener('click', () => {
    labelShowAll = true;
    renderWorkshop();
    toast(`Prikazane vse nalepke (${Math.min(250, allCuts.length)})`);
  });
  wsRendered = allCuts.length > 0;

  // skladišče ostankov
  if (hostOc) {
    const oc = state.cut.offcuts || [];
    hostOc.innerHTML = `<h4>Skladišče ostankov (${oc.length} zapisov)</h4>
      <table class="data"><thead><tr><th>Dolžina (mm)</th><th>Kol.</th><th>Opomba</th><th></th></tr></thead><tbody>
      ${oc.map(o => `<tr><td class="num">${round(o.len)}</td><td class="num">${o.qty || 1}</td><td class="muted">${esc(o.note || '')}</td>
        <td><button class="mini danger" data-oc="${o.id}">×</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Skladišče je prazno</td></tr>'}
      </tbody></table>`;
    hostOc.querySelectorAll('[data-oc]').forEach(b => b.addEventListener('click', () => {
      state.cut.offcuts = (state.cut.offcuts || []).filter(o => o.id !== b.dataset.oc);
      commit();
    }));
  }
}

function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
