// Roksal Pisarna – poslovni del sistema: naročilo in stranka, povezava meritev,
// projektiranja (SOMA / projektantski modul), risb in poslovnega dela
// (ponudba, nabava, skladišče, delavnica, montaža). Roksal ostaja glavni sistem;
// projektantski modul se odpre znotraj njega in vanj vrača potrjene rezultate.
import { round } from './geometry.js';
import { runOfficeInquiryAi, runOfficeOfferAi } from './airoles.js';
import { state, profileById, commit, bus, importJSON } from './state.js';
import { initSectionTools, renderSectionCheck } from './prerez.js';
import { computeBOM, computeCut, estimateGenPrice, bomRowPrice } from './output.js';
export { estimateGenPrice };
import { downloadCSV, toast } from './measure.js';
import { DISCLAIMER } from './norms.js';
import { mountOfficeWorkspace, updateOfficeWorkspaceCounts, OFFICE_VIEW_SLUGS, officeViewFromPath, officeViewTitle } from './office-workspace.js';
import { GEN_FN } from './templates.js';
import { kontrolaHTML, runChecks } from './kontrola.js';
import { getArabaConfig, getQuoteFlow, copyShareLink, buildShareSnapshot, markQuotePaid, revokeShareLink, syncQuoteFlowFromServer, normalizeIban, validUpnReference } from './share.js';
import {
  ROKSAL_INSTALLERS, issueInstallerWorkOrder, listOfficeInquiries,
  loadInquiryIntoStudio, fetchWorkOrdersForInstaller, updateOfficeInquiryStatus,
  hasStaffPortalSession, isLockedInstallerSession, listOfficeOrders, listOfficeQuotes, saveOfficeOrder, listOfficeProjects, fetchOfficeProject, saveOfficeQuoteDraft,
  getPortalFetchMeta,
} from './portals.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Stranka in lokacija za delovni nalog: najprej naročilo/projekt (po prenosu
// povpraševanja), sicer neposredno iz izbranega povpraševanja. Pogled
// »Monterji in nalogi« je ločen od pogleda »Naročilo«, zato teh dveh podatkov
// tam ni bilo mogoče niti videti niti vnesti in izdaja naloga je padla.
export function workOrderCustomerLocation({ order = {}, project = {}, inquiry = null } = {}) {
  const pick = (...vals) => {
    for (const v of vals) { const t = String(v ?? '').trim(); if (t) return t; }
    return '';
  };
  return {
    customer: pick(order.customer, project.client, inquiry?.customerName),
    location: pick(order.object, project.objekt, project.location, inquiry?.location),
    sourceInquiryId: pick(order.sourceInquiryId, inquiry?.id),
    phone: pick(order.phone, inquiry?.phone),
  };
}

// ---- faze poteka (samodejno zaznavanje) ----
export function phaseStatus() {
  const o = state.order || {};
  const measured = state.measurements.filter(m => m.confidence === 'measured').length;
  const plan = state.measurements.filter(m => m.confidence === 'plan_read' || m.confidence === 'plan_calibrated').length;
  const estimated = state.measurements.filter(m => m.confidence === 'estimated').length;
  const models = Object.values(state.models || {});
  const views = state.views.filter(v => v.entities.length > 0).length;
  const bom = computeBOM();
  const planPart = plan ? ` / ${plan} iz načrta` : '';
  return [
    {
      key: 'order', n: 1, title: 'Roksal – naročilo in stranka', desc: 'Podatki objekta, naročilo, vrsta izdelka',
      done: !!(o.number && (o.customer || state.project.client) && (o.object || state.project.objekt)),
      state: o.status || 'v pripravi',
    },
    {
      key: 'measurements', n: 2, title: 'Meritve', desc: 'PDF načrti, fotografije, laserske mere, višine, koti, skice',
      done: state.measurements.length > 0,
      state: measured || plan || estimated ? `${measured} merjenih${planPart} / ${estimated} ocenjenih` : 'ni podatkov',
    },
    {
      key: 'design', n: 3, title: 'Projektiranje in 3D CAD', desc: 'Stopnice, terasa, fasada ali ograja',
      done: models.length > 0,
      state: models.length ? `${models.length} modulov, ${models.reduce((s, m) => s + m.elements.length, 0)} 3D elementov` : 'ni zasnove',
    },
    {
      key: 'docs', n: 4, title: 'Tehnične risbe in kosovnica', desc: 'Tlorisi, prerezi, detajli, materiali in razrez',
      done: views > 0 && bom.length > 0,
      state: `${views} zapolnjenih pogledov, ${bom.length} pozicij kosovnice`,
    },
    {
      key: 'business', n: 5, title: 'Roksal – poslovni del', desc: 'Ponudba, nabava, skladišče, delavnica in montaža',
      done: o.offer?.status === 'izdelana' && o.procurement?.status === 'izdelan',
      state: `ponudba: ${o.offer?.status || '—'} · nabava: ${o.procurement?.status || '—'} · delavnica: ${o.workshop || '—'} · montaža: ${o.assembly || '—'}`,
    },
  ];
}

// ---- ponudba ----
export function computeOffer() {
  const rows = computeBOM();
  const items = rows.map(r => {
    const prof = profileById(state.components.find(c => c.id === r.compId)?.profileId) || {};
    const cena = prof.cena || 0;
    const qty = r.unit === 'm' || r.unit === 'm³' ? round(r.qty, 2) : Math.ceil(r.qty);
    // linearni materiali (profili, deske) se obračunajo po tekočih metrih,
    // kosi brez dolžine (vijaki, sponke) po kosih (isti izračun kot bomRowPrice)
    const linear = r.unit === 'm' || (r.pieces && r.pieces.length > 0) || (r.pieceLen || 0) > 50;
    const total = bomRowPrice(r);
    const cenaUnit = linear ? '€/m' : (r.unit === 'm³' ? '€/m³' : r.unit === 'm²' ? '€/m²' : '€/kos');
    return { pos: r.pos, code: r.code, name: r.name, spec: r.spec, qty, unit: r.unit, cena, cenaUnit, total };
  });
  const net = items.reduce((s, i) => s + i.total, 0);
  return { items, net: round(net, 2), ddv: round(net * 0.22, 2), total: round(net * 1.22, 2) };
}

// ---- nabava: potrebno minus skladišče ----
export function computeProcurement() {
  const cut = computeCut();
  const stock = state.stock || [];
  const rows = [];
  for (const g of cut.groups) {
    const need = round(g.totalCut / 1000, 2); // v tekočih metrih
    const inStock = stock.filter(s => (s.profile || s.name) === g.profile || s.profileId === g.profile)
      .reduce((s, x) => s + (x.qty || 1) * (x.len / 1000), 0);
    const order = Math.max(0, round(need - inStock, 2));
    rows.push({ profile: g.profile, code: g.code, need, inStock: round(inStock, 2), order, bars: g.barsCount });
  }
  return rows;
}

// ---- prikaz ----
// ---- Schedule of Values (AIA G703 slog): obračunska lista pogodbene vrednosti ----
export function renderSOV() {
  const host = el('sov-container');
  if (!host) return;
  let offer = null;
  try { offer = computeOffer(); } catch (e) { /* tiho */ }
  if (!offer || !offer.items.length) {
    host.innerHTML = '<div class="empty-box">Za pripravo obračunske liste (SOV) najprej generirajte konstrukcijo.</div>';
    return;
  }
  const titles = { wpcfence: 'WPC ograja – priprava in material', deck: 'Terasa – priprava in material', stairs: 'Stopnice – priprava in material', facade: 'Fasada – priprava in material' };
  const rows = [];
  for (const [kind, title] of Object.entries(titles)) {
    const key = kind === 'wpcfence' ? 'wpcfence' : kind;
    const g = state.generators?.[key] || state.generators?.[kind];
    if (!g || !g.params) continue;
    let net = 0;
    try { net = (estimateGenPrice(GEN_FN[kind].fn(g.params)) || {}).net || 0; } catch (e) { net = 0; }
    if (net > 0) rows.push({ title, net });
  }
  if (!rows.length) { host.innerHTML = '<div class="empty-box">Ni podatkov za SOV.</div>'; return; }
  // vrstica za ves preostali material (temeljenje, pritrditev, priprava) –
  // pravilo AIA: vrstice se morajo natančno sešteti v pogodbeno vsoto
  {
    const offerNet = Math.round(((offer && offer.net) || 0) * 100) / 100;
    const modSum = Math.round(rows.reduce((s, r) => s + r.net, 0) * 100) / 100;
    const rest = Math.round((offerNet - modSum) * 100) / 100;
    if (rest > 0.009) rows.push({ title: 'Priprava, temeljenje in pritrditev – material', net: rest });
    else if (rest < -0.009) rows.push({ title: 'Uskladitev vrednosti (popust/okrožitev)', net: rest });
  }
  // pravilo AIA: vsota vrstic se mora natančno ujemati s pogodbeno vsoto
  const total = Math.round(offer.net * 100) / 100;
  const raw = rows.map(r => r.net);
  const floors = raw.map(v => Math.floor(v * 100) / 100);
  let rest = Math.round((total - floors.reduce((s, v) => s + v, 0)) * 100);
  const order = raw.map((v, i) => ({ i, f: v * 100 - Math.floor(v * 100) })).sort((a, b) => (b.f - a.f) || (b.i - a.i));
  const vals = floors.slice();
  for (const { i } of order) { if (rest <= 0) break; vals[i] = Math.round((vals[i] + 0.01) * 100) / 100; rest--; }
  const ret = parseFloat(state.order?.sov?.retention ?? 10);
  const money = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
  host.innerHTML = `
    <h4>Obračunska lista – Schedule of Values (AIA G703 slog)</h4>
    <div class="row" style="margin-bottom:8px">
      <label class="grow">Obračunsko obdobje <input id="sov-period" value="${esc(state.order?.sov?.period || '')}" placeholder="npr. 12/2026"></label>
      <label>Zadržana garancija (%) <input id="sov-ret" value="${ret}" size="5"></label>
      <button class="btn small" id="sov-print">Natisni SOV</button>
      <button class="btn small" id="sov-csv">Izvozi CSV</button>
    </div>
    <table class="data"><thead><tr>
      <th>Zap.</th><th>Opis del</th><th>Pogodbena vrednost</th><th>Opravljeno prej</th><th>To obdobje</th><th>Skupaj</th><th>%</th><th>Stanje</th><th>Zadržana garancija</th>
    </tr></thead><tbody>
      ${rows.map((r, i) => `<tr>
        <td>${i + 1}</td><td>${esc(r.title)}</td>
        <td class="num" data-sov-val="${i}">${money(vals[i])}</td>
        <td class="num">0,00</td>
        <td class="num"><input data-sov-cur="${i}" aria-label="Opravljeno v tem obdobju: ${esc(r.title)}" value="0,00" size="8"></td>
        <td class="num" data-sov-sum="${i}">0,00</td>
        <td class="num" data-sov-pct="${i}">0 %</td>
        <td class="num" data-sov-bal="${i}">${money(vals[i])}</td>
        <td class="num" data-sov-ret="${i}">0,00</td>
      </tr>`).join('')}
    </tbody><tfoot><tr>
      <th colspan="2">SKUPAJ (mora biti enako pogodbeni vsoti)</th>
      <th class="num" id="sov-total">${money(total)}</th>
      <th class="num">—</th><th class="num" id="sov-cur-total">0,00</th>
      <th class="num" id="sov-sum-total">0,00</th><th class="num" id="sov-pct-total">0 %</th>
      <th class="num" id="sov-bal-total">${money(total)}</th><th class="num" id="sov-ret-total">0,00</th>
    </tr></tfoot></table>
    <p class="hint">Pogodbena vrednost = neto vrednost materiala (DDV se obračuna ločeno). Vrstice se seštejejo <b>natančno</b> v pogodbeno vsoto (pravilo AIA: total should equal the original Contract Sum). Zadržana garancija velja za opravljeno delo. <b>${DISCLAIMER}</b></p>`;
  const recalc = () => {
    let tc = 0, ts = 0, tr = 0;
    rows.forEach((r, i) => {
      const val = vals[i];
      const cur = parseFloat(String(host.querySelector(`[data-sov-cur="${i}"]`)?.value ?? '0').replace(',', '.')) || 0;
      const sum = cur;
      const pct = val ? sum / val * 100 : 0;
      const retA = Math.round(sum * ret) / 100;
      host.querySelector(`[data-sov-sum="${i}"]`).textContent = money(sum);
      host.querySelector(`[data-sov-pct="${i}"]`).textContent = String(Math.round(pct)) + ' %';
      host.querySelector(`[data-sov-bal="${i}"]`).textContent = money(val - sum);
      host.querySelector(`[data-sov-ret="${i}"]`).textContent = money(retA);
      tc += cur; ts += sum; tr += retA;
    });
    el('sov-cur-total').textContent = money(tc);
    el('sov-sum-total').textContent = money(ts);
    el('sov-pct-total').textContent = total ? String(Math.round(ts / total * 100)) + ' %' : '0 %';
    el('sov-bal-total').textContent = money(total - ts);
    el('sov-ret-total').textContent = money(tr);
    state.order.sov = state.order.sov || {};
    state.order.sov.retention = ret;
    state.order.sov.period = el('sov-period')?.value || '';
    state.order.sov.current = rows.map((r, i) => host.querySelector(`[data-sov-cur="${i}"]`)?.value || '0');
  };
  host.addEventListener('input', recalc);
  el('sov-ret')?.addEventListener('change', () => {
    state.order.sov = state.order.sov || {};
    state.order.sov.retention = parseFloat(el('sov-ret').value) || 10;
    renderSOV();
  });
  el('sov-print')?.addEventListener('click', () => {
    import('./output.js').then(({ printElement }) => printElement(host, 'Obračunska lista (SOV) – ' + (state.project?.name || '')));
  });
  el('sov-csv')?.addEventListener('click', () => {
    const lines = [['Zap.', 'Opis del', 'Pogodbena vrednost', 'To obdobje', 'Skupaj', 'Odstotek', 'Stanje', 'Zadrzana garancija']];
    rows.forEach((r, i) => {
      const val = vals[i];
      const cur = parseFloat(String(host.querySelector(`[data-sov-cur="${i}"]`)?.value ?? '0').replace(',', '.')) || 0;
      lines.push([i + 1, r.title, money(val), money(cur), money(cur), Math.round(cur / val * 100) + ' %', money(val - cur), money(Math.round(cur * ret) / 100)]);
    });
    downloadCSV(lines.map(r => r.join(';')).join('\n'), 'schedule-of-values.csv');
  });
  recalc();
}

const OFFICE_VIEW_STORAGE_KEY = 'roksal-office-workspace-view-v1';
function syncOfficeUrlAndTitle(view) {
  if (typeof document === 'undefined' || !el('tab-office')?.classList.contains('active')) return;
  if (isLockedInstallerSession()) return;
  if (!document.body.classList.contains('portal-pisarna') && (document.body.classList.contains('role-monter') || document.body.classList.contains('portal-monter'))) return;
  document.title = officeViewTitle(view);
  const slug = OFFICE_VIEW_SLUGS[view] || 'pregled';
  if (typeof history !== 'undefined' && history.replaceState && typeof location !== 'undefined') {
    const target = `/pisarna/${slug}`;
    if (location.pathname !== target) {
      try { history.replaceState(null, '', target + (location.search || '') + (location.hash || '')); } catch { /* tiho */ }
    }
  }
}
let activeOfficeView = (() => {
  try {
    const fromUrl = typeof location !== 'undefined' ? officeViewFromPath(location.pathname) : '';
    if (fromUrl) return fromUrl;
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(OFFICE_VIEW_STORAGE_KEY) || 'overview' : 'overview';
  } catch { return 'overview'; }
})();

function officeWorkspaceData() {
  const inquiries = _cachedInquiries || [];
  const workorders = _cachedWorkorders || [];
  const pendingInquiries = inquiries.filter((item) => !item.status || item.status === 'novo');
  const activeWorkorders = workorders.filter((item) => item.status !== 'zaključeno');
  const customerMap = new Map();
  const mergeCustomer = (record, source) => {
    const name = String(record.name || record.customerName || record.customer || record.client || '').trim();
    const email = String(record.email || record.customerEmail || record.clientEmail || '').trim();
    const phone = String(record.phone || record.customerPhone || '').trim();
    const location = String(record.location || record.object || record.objekt || '').trim();
    const emailKey = email.toLowerCase();
    const phoneKey = phone.replace(/[^+0-9]/g, '');
    let entry = (emailKey && customerMap.get('email:' + emailKey)) || (phoneKey && customerMap.get('phone:' + phoneKey));
    if (!entry && name) entry = [...customerMap.values()].find((candidate) => candidate.name.trim().toLocaleLowerCase('sl') === name.toLocaleLowerCase('sl'));
    if (!entry) entry = { name: name || 'Neimenovana stranka', phone, email, location, requests: 0, orders: 0, quotes: 0 };
    if (!entry.phone && phone) entry.phone = phone;
    if (!entry.email && email) entry.email = email;
    if (!entry.location && location) entry.location = location;
    if (source === 'request') entry.requests += 1;
    if (source === 'order') entry.orders += 1;
    if (source === 'quote') entry.quotes += 1;
    if (emailKey) customerMap.set('email:' + emailKey, entry);
    if (phoneKey) customerMap.set('phone:' + phoneKey, entry);
    if (!emailKey && !phoneKey) customerMap.set('name:' + entry.name.toLocaleLowerCase('sl'), entry);
  };
  for (const item of inquiries) mergeCustomer(item, 'request');
  for (const item of _cachedOfficeOrders) mergeCustomer(item, 'order');
  for (const item of _cachedOfficeQuotes) mergeCustomer(item.project || {}, 'quote');
  const priorities = [
    ...pendingInquiries.map((item) => ({
      title: `Novo povpraševanje · ${item.customerName || item.id}`,
      detail: `${item.categoryLabel || item.category || 'Projekt'}${(item.constructionsCount || 1) > 1 ? ` + ${item.constructionsCount - 1} konstrukcija/e` : ''}${item.location ? ` · ${item.location}` : ''}`,
      view: 'requests', viewLabel: 'Preglej',
    })),
    ...activeWorkorders.map((item) => ({
      title: `Delovni nalog · ${item.installer || 'Monter'}`,
      detail: `${item.customer || item.projectName || item.id}${item.plannedDate ? ` · rok ${item.plannedDate}` : ''}`,
      view: 'installers', viewLabel: 'Odpri teren',
    })),
  ];
  const offer = computeOffer();
  let localProjects = [];
  try { localProjects = JSON.parse(localStorage.getItem('roksal-projects-v1') || '[]'); } catch { localProjects = []; }
  const projectCount = new Set([...localProjects, ..._cachedCloudProjects].map((project) => project?.id).filter(Boolean)).size;
  const customerRecords = [...new Set(customerMap.values())].sort((a, b) => a.name.localeCompare(b.name, 'sl'));
  return {
    counts: { requests: pendingInquiries.length, quotes: _cachedOfficeQuotes.length || (state.order?.offer?.status === 'izdelana' ? 1 : 0), projects: projectCount, order: _cachedOfficeOrders.length, installers: activeWorkorders.length, customers: customerRecords.length },
    customerRecords,
    priorities,
    reportMetrics: {
      'Nova povpraševanja': pendingInquiries.length,
      'Aktivni delovni nalogi': activeWorkorders.length,
      'Shranjena naročila': _cachedOfficeOrders.length,
      'Izdane ponudbe': _cachedOfficeQuotes.length,
      'Stranke iz evidenc Pisarne': customerRecords.length,
      'Okvirna vrednost trenutnega projekta': `${offer.total.toLocaleString('sl-SI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`,
    },
  };
}

let _lastOfferAi = null;
const _lastInqAiById = new Map();
let _officeAiDelegated = false;

function offerAiCardHtml(res) {
  if (!res) return '';
  if (res.loading) return '<div class="empty-box" role="status" aria-live="polite">Pripravljam spremni dopis in razlago cene (največ 5 s) …</div>';
  return `
      <div class="office-portal-card" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc">
        ${res.aiError ? `<div class="warn-box" role="alert" style="margin-bottom:6px;font-size:12px">⚠ AI ni dosegljiv (${esc(res.aiError)}) — pripravljen je lokalni osnutek iz izračunane ponudbe.</div>` : ''}
        <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
          <b>✦ Osnutek spremnega dopisa (ni poslano)</b>
          <span class="muted" style="font-size:11.5px">Vir: <b>${esc(res.source || 'lokalno')}</b></span>
        </div>
        <textarea id="office-offer-cover-text" rows="5" style="width:100%">${esc(res.coverText || '')}</textarea>
        <div style="margin-top:6px;font-size:12.5px"><b>Razlaga cene:</b> ${esc(res.priceExplanation || '')}</div>
        ${(res.warnings || []).length ? `<div class="muted" style="margin-top:4px;font-size:12px">⚠ ${res.warnings.map(esc).join(' · ')}</div>` : ''}
        <div class="row" style="margin-top:8px;gap:8px;align-items:center">
          <button type="button" class="btn small" id="office-offer-copy">Kopiraj dopis</button>
          <span class="muted" style="font-size:11.5px">Pred pošiljanjem vedno preverite vsebino — nič se ne pošlje samodejno.</span>
        </div>
      </div>`;
}

function inqAiCardHtml(res) {
  if (!res) return '';
  if (res.loading) return '<div class="empty-box" role="status" aria-live="polite">Analiziram povpraševanje in luščim mere (največ 5 s) …</div>';
  const ex = res.extracted || {};
  return `
            <div class="office-portal-card" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc">
              ${res.aiError ? `<div class="warn-box" role="alert" style="margin-bottom:6px;font-size:12px">⚠ AI ni dosegljiv (${esc(res.aiError)}) — prikazan je lokalni povzetek in osnutek.</div>` : ''}
              <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:4px">
                <b>✦ Povzetek &amp; izluščene mere</b>
                <span class="muted" style="font-size:11.5px">Vir: <b>${esc(res.source || 'lokalno')}</b></span>
              </div>
              <div style="font-size:12.5px;margin-bottom:6px">${esc(res.summary || '')}</div>
              <div class="row" style="gap:8px;flex-wrap:wrap;font-size:12px;margin-bottom:6px">
                <span>Kategorija: <b>${esc(ex.category || '—')}</b></span>
                <span>Dolžina: <b>${ex.lengthMm ? `${ex.lengthMm} mm` : '—'}</b></span>
                <span>Širina / višina: <b>${ex.widthOrHeightMm ? `${ex.widthOrHeightMm} mm` : '—'}</b></span>
                ${ex.gateWidthMm ? `<span>Vrata: <b>${ex.gateWidthMm} mm</b></span>` : ''}
              </div>
              ${(res.missingInfo || []).length ? `<div class="muted" style="font-size:11.5px;margin-bottom:6px">Manjka še: ${res.missingInfo.map(esc).join(', ')}</div>` : ''}
              <label style="display:block;font-size:12px"><b>Osnutek odgovora stranki (NI poslano samodejno)</b>
                <textarea id="office-inq-draft-reply" rows="5" style="width:100%;margin-top:4px">${esc(res.draftReply || '')}</textarea>
              </label>
              <div class="row" style="margin-top:6px;gap:8px;align-items:center">
                <button type="button" class="btn small" id="office-inq-copy-draft">Kopiraj osnutek</button>
                <span class="muted" style="font-size:11.5px">Nič se ne pošlje samodejno — pred pošiljanjem preverite.</span>
              </div>
            </div>`;
}

async function handleOfficeOfferAiClick() {
  const box = el('office-offer-ai-box');
  if (!box) { toast('Okvir za spremni dopis ni najden — odprite Ponudbe v Pisarni.'); return; }
  const btn = el('btn-office-offer-ai');
  _lastOfferAi = { loading: true };
  box.innerHTML = offerAiCardHtml(_lastOfferAi);
  if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  if (btn) btn.setAttribute('aria-busy', 'true');
  try {
    const off = computeOffer();
    const res = await runOfficeOfferAi(
      { ...off, arabaPct: Number(el('ord-araba-pct')?.value || 30) },
      state.order || {},
      state.project || {}
    );
    _lastOfferAi = res;
    const liveBox = el('office-offer-ai-box');
    if (liveBox) {
      liveBox.innerHTML = offerAiCardHtml(res);
      if (liveBox.scrollIntoView) liveBox.scrollIntoView({ block: 'nearest' });
    }
  } catch (e) {
    const errRes = {
      coverText: `Spoštovani,\n\npri pripravi AI spremnega dopisa je prišlo do napake (${e?.message || 'neznano'}). Zneske preverite neposredno v tabeli ponudbe.\n\nLep pozdrav,\nRoksal d.o.o.`,
      priceExplanation: 'Napaka pri klicu AI — odprite tabelo ponudbe ali poskusite znova.',
      warnings: [],
      source: 'lokalno',
      aiError: String(e?.message || 'neznana napaka'),
    };
    _lastOfferAi = errRes;
    const liveBox = el('office-offer-ai-box');
    if (liveBox) liveBox.innerHTML = offerAiCardHtml(errRes);
    toast('Napaka pri pripravi dopisa: ' + errRes.aiError);
  } finally {
    el('btn-office-offer-ai')?.removeAttribute('aria-busy');
  }
}

async function handleOfficeInquiryAiClick(inqId) {
  const hit = (_cachedInquiries || []).find((x) => x.id === inqId);
  const box = el('office-inq-ai-box');
  if (!box) { toast('Okvir za AI povzetek ni najden.'); return; }
  if (!hit) {
    box.innerHTML = '<div class="warn-box" role="alert">Povpraševanja ni v trenutnem seznamu — kliknite <b>Osveži nabiralnik</b> in poskusite znova.</div>';
    return;
  }
  _lastInqAiById.set(inqId, { loading: true });
  box.innerHTML = inqAiCardHtml({ loading: true });
  if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  const btn = document.querySelector(`[data-ai-inq="${CSS?.escape ? CSS.escape(inqId) : inqId}"]`);
  if (btn) btn.setAttribute('aria-busy', 'true');
  try {
    const res = await runOfficeInquiryAi(hit, '');
    _lastInqAiById.set(inqId, res);
    const liveBox = el('office-inq-ai-box');
    if (liveBox && _selectedInquiryId === inqId) {
      liveBox.innerHTML = inqAiCardHtml(res);
      if (liveBox.scrollIntoView) liveBox.scrollIntoView({ block: 'nearest' });
    }
  } catch (e) {
    const errRes = {
      summary: `Povpraševanje ${hit.id} (${hit.customerName || 'stranka'}): ${hit.note || hit.categoryLabel || 'brez opombe'}.`,
      extracted: { category: hit.category || null, lengthMm: +hit.lengthMm || null, widthOrHeightMm: +hit.widthOrHeightMm || null, gateWidthMm: +hit.gateWidthMm || null },
      missingInfo: [],
      draftReply: `Spoštovani ${hit.customerName || ''},\n\nhvala za vaše povpraševanje. Ponudbo bomo pregledali in vam odgovorili.\n\nLep pozdrav,\nRoksal d.o.o.`,
      source: 'lokalno',
      aiError: String(e?.message || 'neznana napaka'),
    };
    _lastInqAiById.set(inqId, errRes);
    const liveBox = el('office-inq-ai-box');
    if (liveBox && _selectedInquiryId === inqId) liveBox.innerHTML = inqAiCardHtml(errRes);
    toast('Napaka pri analizi povpraševanja: ' + errRes.aiError);
  } finally {
    document.querySelector(`[data-ai-inq="${CSS?.escape ? CSS.escape(inqId) : inqId}"]`)?.removeAttribute('aria-busy');
  }
}

function renderPisarnaError(host, err) {
  if (!host) return;
  host.innerHTML = `<div class="warn-box" role="alert"><b>Napaka pri izrisu Pisarne:</b> ${esc(err?.message || 'neznana napaka')} <button type="button" class="btn small" id="office-retry-render">Poskusi znova</button></div>`;
  el('office-retry-render')?.addEventListener('click', () => renderPisarna());
}

function renderPisarna() {
  const host = el('office-container');
  if (!host) {
    // Zavihek Pisarna se gradi ob nalaganju; ko je pripravljen, ga izrišemo (tudi pri neposredni povezavi /osebje).
    if (typeof setTimeout !== 'undefined' && !renderPisarna._pending) {
      renderPisarna._pending = true;
      setTimeout(() => { renderPisarna._pending = false; renderPisarna(); }, 50);
    }
    return;
  }
  const restrictedPortal = isLockedInstallerSession()
    || (typeof document !== 'undefined' && document.body?.classList.contains('portal-stranka') && !document.body?.classList.contains('portal-pisarna'));
  if (restrictedPortal) {
    host.replaceChildren();
    return;
  }
  try {
    renderPisarnaInner(host);
  } catch (e) {
    renderPisarnaError(host, e);
  }
}

function renderPisarnaInner(host) {
  const pathView = typeof location !== 'undefined' ? officeViewFromPath(location.pathname) : '';
  if (pathView && pathView !== activeOfficeView) activeOfficeView = pathView;
  renderSOV();
  const o = state.order || {};
  // Predviden termin montaže: uporabi shranjenega ali predlagaj 3 dni naprej (urejevalno polje).
  const woDateDefault = o.plannedDate || new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const phases = phaseStatus();
  const offer = computeOffer();
  const proc = computeProcurement();
  const p = state.project;
  const qf = getQuoteFlow();
  const arabaCfg = getArabaConfig();
  const arabaEur = round((offer.total || 0) * (arabaCfg.pct || 30) / 100, 2);
  const stRank = { draft: 0, sent: 1, viewed: 2, signed: 3, paid: 4 }[qf.status || 'draft'] ?? 0;
  const fmtIso = (iso) => iso ? new Date(iso).toLocaleString('sl-SI', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

  host.innerHTML = `
  <div class="office-sales-box" id="office-sales-box" data-office-block="quotes">
    <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
      <h4 style="margin:0">Prodajni tok ponudbe (Poslano → Ogledano → Podpisano → Ara plačana)</h4>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin:0">
        <button type="button" class="btn small primary" id="ord-send-share">📤 Pošlji ponudbo</button>
        <details class="office-more-actions">
          <summary class="btn small" aria-label="Več dejanj ponudbe">Več dejanj ▾</summary>
          <div class="office-more-actions-body">
            <button type="button" class="btn small" id="ord-save-quote-draft">💾 Shrani osnutek</button>
            <button type="button" class="btn small" id="ord-preview-cv">👁 Odpri pogled kupca</button>
            <button type="button" class="btn small" id="ord-sync-share">🔄 Osveži stanje</button>
            <button type="button" class="btn small" id="ord-mark-paid">💶 Označi aro kot plačano</button>
            ${state.project?.shareId ? `<button type="button" class="btn small" id="ord-revoke-share">🚫 Prekliči povezavo</button>` : ''}
          </div>
        </details>
      </div>
    </div>
    <div class="cv-pipeline" style="margin-bottom:10px">
      <div class="cv-pipe-step ${stRank >= 1 ? 'done' : ''} ${stRank === 1 ? 'current' : ''}" data-sale-stage="sent">
        <b>1. Poslano</b><span>${fmtIso(qf.sentAt)}</span>
      </div>
      <span class="cv-pipe-sep" aria-hidden="true">→</span>
      <div class="cv-pipe-step ${stRank >= 2 ? 'done' : ''} ${stRank === 2 ? 'current' : ''}" data-sale-stage="viewed">
        <b>2. Ogledano ${qf.viewedCount ? `(${qf.viewedCount}×)` : ''}</b><span>${fmtIso(qf.lastViewedAt || qf.firstViewedAt)}</span>
      </div>
      <span class="cv-pipe-sep" aria-hidden="true">→</span>
      <div class="cv-pipe-step ${stRank >= 3 ? 'done' : ''} ${stRank === 3 ? 'current' : ''}" data-sale-stage="signed">
        <b>3. Podpisano</b><span>${qf.signature?.signerName ? `${esc(qf.signature.signerName)} · ${fmtIso(qf.signedAt)}` : fmtIso(qf.signedAt)}</span>
      </div>
      <span class="cv-pipe-sep" aria-hidden="true">→</span>
      <div class="cv-pipe-step ${stRank >= 4 ? 'done' : ''} ${stRank === 4 ? 'current' : ''}" data-sale-stage="paid">
        <b>4. Ara plačana</b><span>${qf.paidAt ? `${fmtIso(qf.paidAt)} (${String(arabaEur).replace('.', ',')} €)` : 'čaka nakazilo'}</span>
      </div>
    </div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <label style="width:110px">Ara (%) <input id="ord-araba-pct" type="number" min="5" max="100" value="${esc(arabaCfg.pct)}"></label>
      <label class="grow">Prejemnik (UPN) <input id="ord-recipient" value="${esc(arabaCfg.recipient)}"></label>
      <label class="grow">TRR / IBAN za UPN QR <input id="ord-iban" value="${esc(arabaCfg.iban)}" aria-describedby="ord-iban-error"><small id="ord-iban-error" class="field-error" role="status" style="display:block;color:#b91c1c"${normalizeIban(arabaCfg.iban) && validUpnReference(arabaCfg.reference) ? ' hidden' : ''}>${!normalizeIban(arabaCfg.iban) ? 'Vnesite veljaven IBAN (mod-97), da omogočite izdajo ponudbe.' : 'Referenca UPN mora biti SI00 + 12 števk.'}</small></label>
      <label class="grow">Stripe plačilna povezava (izbirno) <input id="ord-stripe-url" value="${esc(arabaCfg.stripeUrl)}" placeholder="https://buy.stripe.com/..."></label>
    </div>
    ${qf.signature ? `<div class="office-sig-receipt" id="office-sig-receipt">
      <div>
        <b>✓ Elektronsko podpisana ponudba: ${esc(qf.signature.signerName)}</b>
        ${qf.signature.verifiedEmail ? ` <span class="google-verified-pill">✓ Google preverjen: ${esc(qf.signature.verifiedEmail)}</span>` : ''}
        <div class="muted">Čas podpisa: ${fmtIso(qf.signature.signedAt)} · Potrjena ara (${qf.signature.arabaPct}%): <b>${String(qf.signature.arabaEur || arabaEur).replace('.', ',')} €</b> (${qf.signature.arabaMethod === 'stripe' ? 'Stripe' : 'UPN QR'})</div>
        ${qf.signature.comment ? `<div style="margin-top:3px">Opomba kupca: <i>${esc(qf.signature.comment)}</i></div>` : ''}
      </div>
      ${qf.signature.sigData ? `<img src="${esc(qf.signature.sigData)}" alt="Podpis naročnika" class="office-sig-img">` : ''}
    </div>` : `<div class="muted" style="font-size:12px;margin-top:6px">Ara ob potrditvi (${arabaCfg.pct} %): <b>${String(arabaEur).replace('.', ',')} € z DDV</b> · Pošljite povezavo stranki za ogled po plasteh, e-podpis in UPN QR / Stripe plačilo.</div>`}
    <div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button type="button" class="btn small" id="btn-office-offer-ai" title="Pripravi osnutek spremnega dopisa in razlago cene iz dejanskih postavk (nič se ne pošlje samodejno)">✦ AI spremni dopis &amp; razlaga cene</button>
      <span class="muted" style="font-size:11.5px">Osnutek — nič se ne pošlje samodejno.</span>
    </div>
    <div id="office-offer-ai-box" aria-live="polite" style="margin-top:8px">${offerAiCardHtml(_lastOfferAi)}</div>
  </div>

  <div class="grid-2" style="margin-bottom:12px">
    <div class="office-portal-card" id="office-inquiries-box" data-office-block="requests">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
        <h4 style="margin:0">🏠 Povpraševanja strank (WoodCore portal) <button type="button" class="help-q" data-help-id="portals-office" aria-label="Pomoč: povpraševanja" title="Pomoč">?</button></h4>
        <button type="button" class="btn small" id="ord-refresh-inquiries">🔄 Osveži nabiralnik</button>
      </div>
      <div id="office-inquiries-list" class="muted">Nalagam povpraševanja strank …</div>
    </div>
    <div class="office-portal-card" id="office-workorders-box" data-office-block="installers">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
        <h4 style="margin:0">🔧 Monterji & delovni nalogi (strogo brez cen) <button type="button" class="help-q" data-help-id="portals-installer" aria-label="Pomoč: delovni nalogi" title="Pomoč">?</button></h4>
        <button type="button" class="btn small" id="ord-refresh-wo">🔄 Osveži teren</button>
      </div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <label class="grow">Stranka <input id="ord-wo-customer" value="${esc(workOrderCustomerLocation({ order: o, project: p, inquiry: _cachedInquiries.find((q) => q.id === (o.sourceInquiryId || _selectedInquiryId)) }).customer)}" placeholder="Ime stranke"></label>
        <label class="grow">Lokacija objekta <input id="ord-wo-location" value="${esc(workOrderCustomerLocation({ order: o, project: p, inquiry: _cachedInquiries.find((q) => q.id === (o.sourceInquiryId || _selectedInquiryId)) }).location)}" placeholder="Kraj / naslov objekta"></label>
      </div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <label class="grow">Monter
          <select id="ord-wo-installer">
            ${(ROKSAL_INSTALLERS.length ? ROKSAL_INSTALLERS : [o.installer || 'Monter']).map((nm) => `<option value="${esc(nm)}" ${(o.installer || '') === nm ? 'selected' : ''}>${esc(nm)}</option>`).join('')}
          </select>
        </label>
        <label>Termin montaže <input id="ord-wo-date" type="date" value="${esc(woDateDefault)}"></label>
      </div>
      <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap;align-items:flex-end">
        <label class="grow">Navodilo monterju (brez cen)
          <input id="ord-wo-note" value="${esc(o.woNote || '')}" placeholder="npr. Ključ pri sosedu, deske pravokotno na padec – čelni rez 5°!">
        </label>
        <button type="button" class="btn small" id="ord-issue-wo">📤 Izdaj nalog monterju</button>
      </div>
      <div id="office-wo-list" class="muted" style="margin-top:8px">Preverjam aktivne delovne naloge …</div>
    </div>
  </div>

  <div data-office-block="order"><h4>1–5 · Potek naročila (enoten sistem Roksal) <button type="button" class="help-q" data-help-id="portals-office" aria-label="Pomoč: potek naročila" title="Pomoč">?</button></h4>
  <div class="office-flow">
    ${phases.map(f => `
      <div class="office-phase ${f.done ? 'done' : ''}">
        <div class="office-n">${f.n}</div>
        <div class="office-body">
          <b>${f.title}</b>
          <div class="muted">${f.desc}</div>
          <div class="office-state">${f.state}</div>
        </div>
        <div class="office-actions">
          ${f.key === 'design' ? '<button class="btn small" data-open-soma>Odpri SOMA</button>' : ''}
          ${f.key === 'measurements' ? '<button class="btn small" data-open-meas>Meritve</button>' : ''}
          ${f.key === 'docs' ? '<button class="btn small" data-open-docs>Risbe</button>' : ''}
          <button class="btn small" data-confirm="${f.key}">Potrdi rezultat</button>
        </div>
      </div>`).join('')}
  </div>
  <div class="grid-2" style="margin-top:12px">
    <div data-office-block="order">
      <h4>Naročilo in stranka (glavni sistem Roksal)</h4>
      <div class="row">
        <label class="grow">Št. naročila <input id="ord-number" value="${esc(o.number)}"></label>
        <label class="grow">Datum <input id="ord-date" value="${esc(o.date)}"></label>
      </div>
      <div class="row">
        <label class="grow">Stranka <input id="ord-customer" value="${esc(o.customer || p.client)}"></label>
        <label class="grow">Objekt <input id="ord-object" value="${esc(o.object || p.objekt)}"></label>
      </div>
      <div class="row">
        <label class="grow">Vrsta izdelka
          <select id="ord-product">
            ${['WPC ograja', 'WPC terasa', 'WPC fasada', 'WPC stopnice', 'Komplet'].map(v => `<option ${o.productType === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </label>
        <label class="grow">Status <input id="ord-status" value="${esc(o.status)}"></label>
      </div>
      <p class="hint">Projekt <b>${esc(p.number)}</b> · revizija risb <b>${esc(p.rev)}</b> — povezava naročila z revizijo risb se ohrani v celotni dokumentaciji.</p>
      <div class="row"><button type="button" class="btn small" id="ord-save-register">Shrani naročilo v evidenco</button><span class="muted" id="ord-save-state" role="status"></span></div>
    </div>
    <div data-office-block="quotes">
      <h4>Ponudba (samodejno iz kosovnice) <button type="button" class="help-q" data-help-id="output-pdf-share" aria-label="Pomoč: ponudba" title="Pomoč">?</button></h4>
      <table class="data"><thead><tr><th>Št</th><th>Koda</th><th>Naziv</th><th>Kol.</th><th>En.</th><th>Cena</th><th>Vrednost</th></tr></thead>
        <tbody>${offer.items.slice(0, 12).map(i => `<tr><td>${i.pos}</td><td><code>${esc(i.code)}</code></td><td>${esc(i.name)}</td>
          <td class="num">${String(i.qty).replace('.', ',')}</td><td>${i.unit}</td>
          <td class="num">${String(i.cena).replace('.', ',')} ${i.cenaUnit}</td><td class="num">${String(i.total).replace('.', ',')} €</td></tr>`).join('')}
          ${offer.items.length > 12 ? `<tr><td colspan="7" class="muted">… in še ${offer.items.length - 12} pozicij</td></tr>` : ''}
        </tbody></table>
      <div class="big-stat">Neto: <b>${String(offer.net).replace('.', ',')} €</b> · DDV: ${String(offer.ddv).replace('.', ',')} € · <b>Skupaj: ${String(offer.total).replace('.', ',')} €</b></div>
      <div class="row">
        <button class="btn primary small" id="ord-make-offer">Izdelaj ponudbo</button>
        <button class="btn small" id="ord-export-offer">Izvozi ponudbo (CSV)</button>
      </div>
    </div>
  </div>
  <div class="grid-2" style="margin-top:12px">
    <div data-office-block="procurement">
      <h4>Nabava (potrebno − skladišče)</h4>
      <table class="data"><thead><tr><th>Profil</th><th>Potrebno (m)</th><th>V skladišču (m)</th><th>Za naročilo (m)</th><th>Palic</th></tr></thead>
        <tbody>${proc.map(r => `<tr><td>${esc(r.profile)}</td><td class="num">${String(r.need).replace('.', ',')}</td>
          <td class="num">${String(r.inStock).replace('.', ',')}</td>
          <td class="num"><b>${String(r.order).replace('.', ',')}</b></td><td class="num">${r.bars}</td></tr>`).join('')}</tbody></table>
      <button class="btn small" id="ord-make-proc">Izdelaj nabavni seznam</button>
    </div>
    <div data-office-block="procurement">
      <h4>Skladišče</h4>
      <div class="row">
        <label class="grow">Profil <select id="stk-profile">${PROFILES_SEL()}</select></label>
        <label class="grow">Dolžina (mm) <input id="stk-len" placeholder="5800"></label>
        <label class="grow">Kol. <input id="stk-qty" value="1"></label>
        <button class="btn small" id="stk-add">Dodaj</button>
      </div>
      <table class="data"><thead><tr><th>Profil</th><th>Dolžina</th><th>Kol.</th><th>Opomba</th><th></th></tr></thead>
        <tbody>${(state.stock || []).map(s => `<tr><td>${esc(s.name)}</td><td class="num">${round(s.len)}</td><td class="num">${s.qty || 1}</td>
          <td class="muted">${esc(s.note || '')}</td><td><button class="mini danger" data-stk="${s.id}">×</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Skladišče je prazno</td></tr>'}</tbody></table>
      <div class="row" style="margin-top:8px">
        <label class="grow">Delavnica <select id="ord-workshop">${['ni začeto', 'v delu', 'končano'].map(v => `<option ${o.workshop === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="grow">Montaža <select id="ord-assembly">${['ni začeta', 'v teku', 'končana'].map(v => `<option ${o.assembly === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      </div>
    </div>
  </div>
  <div data-office-block="checks" style="margin-top:12px">
    <h4>Kontrola pravilnosti pred izdajo (samodejno) <button type="button" class="help-q" data-help-id="trouble-preview" aria-label="Pomoč: kontrola" title="Pomoč">?</button></h4>
    <div id="office-qc">${kontrolaHTML()}</div>
  </div>`;

  host.querySelectorAll('.office-more-actions').forEach((details) => {
    details.addEventListener('click', (ev) => {
      if (ev.target.closest('.office-more-actions-body .btn')) details.open = false;
    });
  });
  const workspaceData = (() => {
    try { return officeWorkspaceData(); }
    catch (e) {
      host.innerHTML = `<div class="warn-box" role="alert"><b>Napaka pri pripravi podatkov Pisarne:</b> ${esc(e?.message || 'neznana napaka')} <button type="button" class="btn small" id="office-retry-render">Poskusi znova</button></div>`;
      el('office-retry-render')?.addEventListener('click', () => renderPisarna());
      return null;
    }
  })();
  if (!workspaceData) return;
  const currentFetchErrors = officeFetchErrors();
  mountOfficeWorkspace(host, {
    activeView: activeOfficeView,
    counts: workspaceData.counts,
    customerRecords: workspaceData.customerRecords,
    reportMetrics: workspaceData.reportMetrics,
    fetchErrors: currentFetchErrors,
    onRetryPortal: () => renderOfficePortalBoxes(true),
    projectSummary: {
      name: state.project?.name || 'Aktivni projekt',
      number: state.project?.number || '',
      client: state.project?.client || '',
      revision: state.project?.rev || '',
      stats: {
        'Meritve': state.measurements?.length || 0,
        'Pogledi risb': state.views?.filter((view) => view.entities?.length).length || 0,
        '3D elementi': Object.values(state.models || {}).reduce((sum, model) => sum + (model.elements?.length || 0), 0),
        'Postavke kosovnice': computeBOM().length,
      },
    },
    orderSummary: {
      number: state.order?.number || '', customer: state.order?.customer || state.project?.client || '',
      object: state.order?.object || state.project?.objekt || '', date: state.order?.date || '', status: state.order?.status || '',
    },
    savedProjects: (() => {
      let local = [];
      try { local = JSON.parse(localStorage.getItem('roksal-projects-v1') || '[]'); } catch { local = []; }
      const seen = new Set(local.map((project) => project.id));
      const seenNames = new Set(local.map((project) => String(project.name || '').trim().toLowerCase()).filter(Boolean));
      const cloud = _cachedCloudProjects.filter((project) => project?.id && !seen.has(project.id) && !seenNames.has(String(project.name || '').trim().toLowerCase())).map((project) => ({
        id: project.id, name: project.name, updated: project.updated_at || '', remote: true,
        meta: { number: project.number || '', client: '', rev: '' },
      }));
      return [...local, ...cloud];
    })(),
    orderRecords: _cachedOfficeOrders,
    quoteRecords: _cachedOfficeQuotes,
    onOrderOpen: (record) => {
      const savedOrder = record?.order && typeof record.order === 'object' ? record.order : record;
      if (!savedOrder || !savedOrder.number) { toast('Zapis naročila nima veljavnih podatkov.'); return; }
      state.order = { ...state.order, ...savedOrder };
      state.order.id = savedOrder.id || record.id;
      commit();
      renderPisarna();
    },
    onProjectOpen: async (projectId, remote = false) => {
      if (remote) {
        const cloud = await fetchOfficeProject(projectId);
        if (!cloud?.state) { toast('Projekt ni dosegljiv v strežniški hrambi.'); return; }
        const stateJson = typeof cloud.state === 'string' ? cloud.state : JSON.stringify(cloud.state);
        try {
          importJSON(stateJson);
          state.project.cloudId = cloud.id || projectId;
          commit();
          bus.emit('cloud-project-loaded', { id: cloud.id || projectId, updatedAt: cloud.updated_at });
          toast(`Odprt projekt iz oblaka: ${cloud.name || cloud.number || projectId}`);
          renderPisarna();
        } catch (error) { toast('Odprtje projekta iz oblaka ni uspelo: ' + (error?.message || 'neveljaven zapis')); }
        return;
      }
      el('btn-projects')?.click();
      queueMicrotask(() => {
        const openButton = [...(el('prj-gallery')?.querySelectorAll('[data-prj-open]') || [])]
          .find((button) => button.dataset.prjOpen === String(projectId));
        openButton?.click();
      });
    },
    onViewChange: (view) => {
      activeOfficeView = view;
      try { sessionStorage.setItem(OFFICE_VIEW_STORAGE_KEY, view); } catch { /* session storage optional */ }
      syncOfficeUrlAndTitle(view);
    },
  });
  syncOfficeUrlAndTitle(activeOfficeView);
  updateOfficeWorkspaceCounts(host, workspaceData.counts, { ...workspaceData, fetchErrors: currentFetchErrors, onRetryPortal: () => renderOfficePortalBoxes(true) });

  // povezave
  host.querySelectorAll('[data-confirm]').forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.confirm;
    state.order.confirmed = state.order.confirmed || {};
    state.order.confirmed[key] = { rev: state.project.rev || 'A', date: new Date().toISOString().slice(0, 10) };
    if (key === 'measurements') toast('Meritve potrjene in vrnjene v Roksal (revizija ' + state.project.rev + ')');
    else if (key === 'docs') toast('Risbe in kosovnica potrjeni – revizija ' + state.project.rev);
    else toast('Rezultat potrjen in vrnjen v Roksal');
    commit();
    renderPisarna();
  }));
  host.querySelector('[data-open-soma]')?.addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="draw"]')?.click();
    toast('Projektantski modul (SOMA) odprt znotraj Roksala');
  });
  host.querySelector('[data-open-meas]')?.addEventListener('click', () => document.querySelector('.tab-btn[data-tab="measure"]')?.click());
  host.querySelector('[data-open-docs]')?.addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    document.querySelector('.osub[data-o="doc"]')?.click();
  });
  const saveOrder = () => {
    state.order.number = el('ord-number')?.value || state.order.number;
    state.order.date = el('ord-date')?.value || state.order.date;
    state.order.customer = el('ord-wo-customer')?.value?.trim() || el('ord-customer')?.value?.trim() || state.order.customer || '';
    state.order.object = el('ord-wo-location')?.value?.trim() || el('ord-object')?.value?.trim() || state.order.object || '';
    state.order.productType = el('ord-product')?.value || '';
    state.order.status = el('ord-status')?.value || '';
    if (state.order.customer) state.project.client = state.order.customer;
    if (state.order.object) state.project.objekt = state.order.object;
    commit();
  };
  for (const id of ['ord-number', 'ord-date', 'ord-customer', 'ord-object', 'ord-product', 'ord-status']) {
    el(id)?.addEventListener('change', saveOrder);
  }
  el('ord-save-register')?.addEventListener('click', async () => {
    saveOrder();
    const status = el('ord-save-state');
    if (status) status.textContent = 'Shranjujem …';
    const id = String(state.order.id || state.order.number || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
    const result = await saveOfficeOrder({ ...state.order, id, projectNumber: state.project?.number || '', revision: state.project?.rev || 'A' });
    if (!result.ok) { if (status) status.textContent = result.error || 'Shranjevanje ni uspelo.'; return; }
    state.order.id = id;
    _cachedOfficeOrders = await listOfficeOrders();
    _portalOrdersErr = getPortalFetchMeta().orders.ok ? '' : getPortalFetchMeta().orders.error;
    if (status) status.textContent = 'Shranjeno v strežniško evidenco.';
    toast('Naročilo je shranjeno v strežniško evidenco.');
    renderPisarna();
  });
  const validatePayment = () => {
    const ibanOk = !!normalizeIban(el('ord-iban')?.value || '');
    const referenceOk = validUpnReference(getArabaConfig().reference);
    const error = el('ord-iban-error');
    if (error) { error.hidden = ibanOk && referenceOk; error.textContent = !ibanOk ? 'IBAN ni veljaven (mod-97). Ponudbe ni mogoče izdati.' : (!referenceOk ? 'Referenca UPN ni v obliki SI00 + 12 števk.' : ''); }
    el('ord-send-share')?.toggleAttribute('aria-invalid', !(ibanOk && referenceOk));
    return ibanOk && referenceOk;
  };
  const saveArabaCfg = () => {
    state.order.arabaCfg = {
      pct: Math.min(100, Math.max(5, parseFloat(el('ord-araba-pct')?.value || '30') || 30)),
      recipient: el('ord-recipient')?.value?.trim() || 'Roksal d.o.o.',
      iban: el('ord-iban')?.value?.trim() || '',
      stripeUrl: el('ord-stripe-url')?.value?.trim() || '',
    };
    commit();
    validatePayment();
    renderPisarna();
  };
  for (const id of ['ord-araba-pct', 'ord-recipient', 'ord-iban', 'ord-stripe-url']) {
    el(id)?.addEventListener('change', saveArabaCfg);
  }
  el('ord-save-quote-draft')?.addEventListener('click', async () => {
    saveOrder();
    const snapshot = buildShareSnapshot();
    const draftId = state.order.quoteDraftId || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    state.order.quoteDraftId = draftId;
    state.order.quoteFlow = { ...(state.order.quoteFlow || {}), status: 'draft' };
    state.project.shareId = draftId;
    snapshot.shareId = draftId;
    snapshot.quoteFlow = { ...(snapshot.quoteFlow || {}), status: 'draft' };
    commit();
    const result = await saveOfficeQuoteDraft(snapshot);
    if (!result.ok) { toast(result.error || 'Osnutka ni bilo mogoče shraniti.'); return; }
    _cachedOfficeQuotes = await listOfficeQuotes();
    _portalQuotesErr = getPortalFetchMeta().quotes.ok ? '' : getPortalFetchMeta().quotes.error;
    toast('Osnutek ponudbe je shranjen. Povezava stranki še ni bila izdana.');
    renderPisarna();
  });
  el('ord-send-share')?.addEventListener('click', async () => {
    if (!validatePayment()) { toast('Ponudba ni izdana. Popravite IBAN in preverite referenco UPN.'); el('ord-iban')?.focus(); return; }
    saveOrder();
    await copyShareLink();
    _cachedOfficeQuotes = await listOfficeQuotes();
    _portalQuotesErr = getPortalFetchMeta().quotes.ok ? '' : getPortalFetchMeta().quotes.error;
    renderPisarna();
  });
  el('ord-preview-cv')?.addEventListener('click', () => {
    el('btn-customer')?.click();
  });
  el('ord-sync-share')?.addEventListener('click', async () => {
    const synced = await syncQuoteFlowFromServer();
    renderPisarna();
    toast(synced ? `Stanje ponudbe osveženo (${synced.status})` : 'Prikazano je zadnje lokalno zabeleženo stanje ponudbe');
  });
  el('ord-mark-paid')?.addEventListener('click', async () => {
    const result = await markQuotePaid('Potrjeno v Roksal Pisarni');
    if (!result.ok) { toast(result.error || 'Plačila ni bilo mogoče potrditi v centralni bazi.'); return; }
    renderPisarna();
    toast('Ara potrjena v centralni bazi – naročilo pripravljeno za delavnico.');
  });
  el('ord-revoke-share')?.addEventListener('click', async () => {
    await revokeShareLink();
    renderPisarna();
  });
  el('ord-make-offer')?.addEventListener('click', () => {
    saveOrder();
    state.order.offer = { status: 'izdelana', date: new Date().toISOString().slice(0, 10) };
    commit();
    toast(`Ponudba izdelana: ${computeOffer().total} € (št. ${state.order.number})`);
    renderPisarna();
  });
  el('ord-export-offer')?.addEventListener('click', () => {
    const off = computeOffer();
    downloadCSV(`ponudba-${state.order.number}.csv`, [
      ['št_narocila', state.order.number], ['stranka', state.order.customer || state.project.client], ['projekt', state.project.number], ['revizija', state.project.rev], [],
      ['št', 'koda', 'naziv', 'količina', 'enota', 'cena_EUR', 'vrednost_EUR'],
      ...off.items.map(i => [i.pos, i.code, i.name, String(i.qty).replace('.', ','), i.unit, String(i.cena).replace('.', ','), String(i.total).replace('.', ',')]),
      [], ['neto', String(off.net).replace('.', ',')], ['ddv', String(off.ddv).replace('.', ',')], ['skupaj', String(off.total).replace('.', ',')],
    ]);
  });
  el('ord-make-proc')?.addEventListener('click', () => {
    state.order.procurement = { status: 'izdelan', date: new Date().toISOString().slice(0, 10) };
    commit();
    toast('Nabavni seznam izdelan (razlika med potrebami in skladiščem)');
    renderPisarna();
  });
  el('stk-add')?.addEventListener('click', () => {
    const pid = el('stk-profile')?.value;
    const len = parseFloat(el('stk-len')?.value);
    const qty = parseInt(el('stk-qty')?.value || '1', 10);
    if (!pid || !isFinite(len) || len < 100) { toast('Izberite profil in dolžino'); return; }
    const prof = profileById(pid);
    state.stock = state.stock || [];
    state.stock.push({ id: 'st' + Date.now().toString(36), profileId: pid, profile: prof?.name || pid, name: prof?.name || pid, len, qty, note: 'ročni vnos' });
    commit();
    renderPisarna();
  });
  host.querySelectorAll('[data-stk]').forEach(b => b.addEventListener('click', () => {
    state.stock = (state.stock || []).filter(s => s.id !== b.dataset.stk);
    commit();
    renderPisarna();
  }));
  el('ord-workshop')?.addEventListener('change', (ev) => { state.order.workshop = ev.target.value; commit(); });
  el('ord-assembly')?.addEventListener('change', (ev) => { state.order.assembly = ev.target.value; commit(); });

  // Klik na #btn-office-offer-ai in #office-offer-copy obravnava delegiran poslušalec v initPisarna()
  // (tako deluje tudi po ponovnem izrisu Pisarne in ne izgubi odgovora med čakanjem).

  el('ord-issue-wo')?.addEventListener('click', async () => {
    saveOrder();
    const installer = el('ord-wo-installer')?.value || ROKSAL_INSTALLERS[0];
    const plannedDate = el('ord-wo-date')?.value || '';
    const note = el('ord-wo-note')?.value || '';
    // Če projekt še ni bil prenesen iz povpraševanja, stranko in lokacijo
    // vzamemo iz izbranega povpraševanja, namesto da izdaja pade brez polj.
    const inquiry = _cachedInquiries.find((q) => q.id === (state.order.sourceInquiryId || _selectedInquiryId)) || null;
    const filled = workOrderCustomerLocation({ order: state.order, project: state.project, inquiry });
    const customer = filled.customer;
    const location = filled.location;
    if (customer && !state.order.customer) state.order.customer = customer;
    if (location && !state.order.object) state.order.object = location;
    if (filled.sourceInquiryId && !state.order.sourceInquiryId) state.order.sourceInquiryId = filled.sourceInquiryId;
    if (filled.phone && !state.order.phone) state.order.phone = filled.phone;
    if (customer) state.project.client = customer;
    if (location) { state.project.objekt = location; state.project.location = location; }
    const missing = !customer ? ['ord-wo-customer', 'stranko']
      : !location ? ['ord-wo-location', 'lokacijo objekta']
      : !plannedDate ? ['ord-wo-date', 'termin montaže']
      : !String(installer || '').trim() ? ['ord-wo-installer', 'monterja'] : null;
    if (missing) {
      toast(`Za izdajo naloga vnesite ${missing[1]}.`);
      el(missing[0])?.focus();
      return;
    }
    state.order.plannedDate = plannedDate;
    state.order.woNote = note;
    const orderId = String(state.order.id || state.order.number || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
    const orderSave = await saveOfficeOrder({ ...state.order, id: orderId, projectNumber: state.project?.number || '', revision: state.project?.rev || 'A' });
    if (!orderSave.ok) { toast(orderSave.error || 'Naročila ni mogoče izdati brez potrditve centralne hrambe.'); return; }
    state.order.id = orderId;
    const wo = await issueInstallerWorkOrder({ installer, plannedDate, note });
    if (!wo) return;
    const base = typeof window !== 'undefined' && window.location ? window.location.href.split('#')[0].split('?')[0] : '';
    const link = `${base}#nalog=${encodeURIComponent(wo.id)}`;
    try { await navigator.clipboard?.writeText(link); } catch (e) { /* tiho */ }
    toast(`Izdani delovni nalog ${wo.id} za monterja ${wo.installer} (brez cen) – povezava kopirana!`);
    // Nov nalog mora biti viden takoj, tudi če strežniški seznam še ni osvežen.
    _cachedWorkorders = [wo, ..._cachedWorkorders.filter((w) => w.id !== wo.id)];
    paintOfficePortalDom(_cachedInquiries, _cachedWorkorders);
    renderOfficePortalBoxes(true);
  });
  el('ord-refresh-inquiries')?.addEventListener('click', () => renderOfficePortalBoxes(true));
  el('ord-refresh-wo')?.addEventListener('click', () => renderOfficePortalBoxes(true));
  if (_suppressAutoPortalFetch) paintOfficePortalDom(_cachedInquiries, _cachedWorkorders);
  else renderOfficePortalBoxes(false);
}

let _cachedInquiries = [];
let _cachedWorkorders = [];
let _cachedOfficeOrders = [];
let _cachedOfficeQuotes = [];
let _cachedCloudProjects = [];
let _lastPortalFetchAt = 0;
let _suppressAutoPortalFetch = false;
let _inqFilter = 'all'; // 'all' | 'new' | 'sample' | 'photo'
let _selectedInquiryId = '';
let _inqShowAll = false;
let _woShowAll = false;

export function sortWorkOrdersForOffice(workorders = []) {
  return [...workorders].sort((a, b) => {
    const closed = (w) => (w.status === 'zaključeno' ? 1 : 0);
    return closed(a) - closed(b)
      || String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
  });
}
// Pisarna: povpraševanje lahko vsebuje več konstrukcij (združeni konfigurator).
// Vračamo varen seznam; starejša povpraševanja nimajo polja constructions.
function inqConstructionList(q) {
  const list = Array.isArray(q?.constructions) ? q.constructions.filter((c) => c && typeof c === 'object') : [];
  if (list.length) return list;
  return [{ category: q?.category, categoryLabel: q?.categoryLabel, shape: q?.shape, lengthMm: q?.lengthMm, sideBMm: q?.sideBMm, sideCMm: q?.sideCMm, widthOrHeightMm: q?.widthOrHeightMm, hasGate: q?.hasGate, gateWidthMm: q?.gateWidthMm, wpcColor: q?.wpcColor, surface: q?.surface }];
}
function inqConstructionLine(c) {
  const shape = String(c?.shape || 'I');
  const dims = shape !== 'I'
    ? `${Math.round(+c.lengthMm || 0)}+${Math.round(+c.sideBMm || 0)}${shape === 'U' ? '+' + Math.round(+c.sideCMm || 0) : ''} mm`
    : `${Math.round(+c.lengthMm || 0)}×${Math.round(+c.widthOrHeightMm || 0)} mm`;
  return `${esc(c?.categoryLabel || c?.category || 'Konstrukcija')}${shape !== 'I' ? ` · <b>${esc(shape)}-oblika</b> (${dims})` : ` · ${dims}`}${c?.hasGate ? ` · 🚪 vrata ${Math.round(+c.gateWidthMm || 1000)} mm` : ''} · odtenek: <b>${esc(c?.wpcColor || '—')}</b>${c?.surface ? ` · površina: <b>${esc(c.surface)}</b>` : ''}`;
}

let _portalFetchState = 'idle'; // 'idle' | 'loading' | 'loaded' | 'error' | 'auth'
let _portalInqErr = '';
let _portalWoErr = '';
let _portalOrdersErr = '';
let _portalQuotesErr = '';
let _portalProjectsErr = '';
let _portalFetchSeq = 0;
let _portalGuardTimer = null;

function officeFetchErrors() {
  const unique = (list) => [...new Set(list.filter(Boolean))].join(' · ');
  return {
    requests: _portalInqErr,
    installers: _portalWoErr,
    order: _portalOrdersErr,
    quotes: _portalQuotesErr,
    projects: _portalProjectsErr,
    customers: unique([_portalInqErr, _portalOrdersErr, _portalQuotesErr]),
    reports: unique([_portalInqErr, _portalWoErr, _portalOrdersErr, _portalQuotesErr, _portalProjectsErr]),
  };
}

function updateOfficePriorities() {
  const prio = document.querySelector('[data-office-priorities]');
  if (!prio) return;
  if (_portalFetchState === 'auth') {
    prio.textContent = 'Za prikaz današnjih povpraševanj in nalogov se prijavite v Pisarno.';
    return;
  }
  if (_portalFetchState === 'loading') {
    prio.textContent = 'Nalagam današnje povpraševanje in terenske naloge …';
    return;
  }
  const allErr = officeFetchErrors().reports;
  const openInq = _cachedInquiries.filter((q) => !q.status || q.status === 'novo').length;
  const openWo = _cachedWorkorders.filter((w) => w.status !== 'zaključeno').length;
  if (allErr) {
    const suffix = (_cachedInquiries.length || _cachedWorkorders.length)
      ? ` · Zadnji naloženi podatki: ${openInq} povpraševanj, ${openWo} nalogov.`
      : '';
    prio.innerHTML = `<span class="warn-txt">⚠ ${esc(allErr)}${esc(suffix)}</span> <button type="button" class="btn small" data-retry-portal>Poskusi znova</button>`;
    prio.querySelector('[data-retry-portal]')?.addEventListener('click', () => renderOfficePortalBoxes(true));
    return;
  }
  prio.textContent = `Odprta povpraševanja: ${openInq} · Aktivni delovni nalogi: ${openWo}.`;
}

function paintOfficePortalDom(inquiries, workorders) {
  const inqHost = el('office-inquiries-list');
  const woHost = el('office-wo-list');
  updateOfficePriorities();
  if (inqHost) {
    if (_portalFetchState === 'auth') {
      inqHost.innerHTML = '<div class="muted" style="font-size:12.5px">Prijavite se v Pisarno za prikaz povpraševanj strank.</div>';
    } else if (_portalInqErr && !inquiries.length) {
      inqHost.innerHTML = `<div class="warn-box" role="alert"><b>Napaka pri nalaganju povpraševanj:</b> ${esc(_portalInqErr)} <button type="button" class="btn small" data-retry-portal="inq" style="margin-left:6px">Poskusi znova</button></div>`;
      inqHost.querySelector('[data-retry-portal]')?.addEventListener('click', () => renderOfficePortalBoxes(true));
    } else if (_portalFetchState === 'loading' && !inquiries.length) {
      inqHost.innerHTML = '<div class="muted">Nalagam povpraševanja strank …</div>';
    } else if (!inquiries.length) {
      inqHost.innerHTML = '<div class="muted" style="font-size:12.5px">Ni še novih spletnih povpraševanj. Ko stranka odda izris v <b>Portalu za stranko</b>, se takoj pojavi tukaj.</div>';
    } else {
      const cntNew = inquiries.filter((q) => !q.status || q.status === 'novo').length;
      const cntSample = inquiries.filter((q) => q.wantSample && !q.sampleSentAt).length;
      const cntPhoto = inquiries.filter((q) => !!(q.sitePhotoDataUrl || q.hasSitePhoto)).length;
      const filtered = inquiries.filter((q) => {
        if (_inqFilter === 'new') return !q.status || q.status === 'novo';
        if (_inqFilter === 'sample') return !!q.wantSample && !q.sampleSentAt;
        if (_inqFilter === 'photo') return !!(q.sitePhotoDataUrl || q.hasSitePhoto);
        return true;
      });
      const filterBar = `<div class="office-inq-filters" role="group" aria-label="Filter povpraševanj">
        <button type="button" class="btn small ${_inqFilter === 'all' ? 'active' : ''}" data-inq-filter="all">Vsa (${inquiries.length})</button>
        <button type="button" class="btn small ${_inqFilter === 'new' ? 'active' : ''}" data-inq-filter="new">Nova (${cntNew})</button>
        <button type="button" class="btn small ${_inqFilter === 'sample' ? 'active' : ''}" data-inq-filter="sample">📦 Vzorci (${cntSample})</button>
        <button type="button" class="btn small ${_inqFilter === 'photo' ? 'active' : ''}" data-inq-filter="photo">📷 S sliko (${cntPhoto})</button>
      </div>`;
      const visibleInquiries = filtered.slice(0, _inqShowAll ? filtered.length : 10);
      const inqMore = filtered.length > 10 ? `<button type="button" class="btn small office-load-more" data-inq-more>${_inqShowAll ? 'Prikaži manj' : `Prikaži vse (${filtered.length})`}</button>` : '';
      if (!visibleInquiries.some((q) => q.id === _selectedInquiryId)) _selectedInquiryId = visibleInquiries[0]?.id || '';
      const selectedInquiry = visibleInquiries.find((q) => q.id === _selectedInquiryId);
      const rowsHtml = visibleInquiries.length ? visibleInquiries.map((q) => {
        const hasValidPhoto = typeof q.sitePhotoDataUrl === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(q.sitePhotoDataUrl);
        return `
        <div class="office-inq-row ${_selectedInquiryId === q.id ? 'selected' : ''}" data-inq-select="${esc(q.id)}" tabindex="0" aria-current="${_selectedInquiryId === q.id ? 'true' : 'false'}">
          <div style="display:flex;gap:10px;align-items:flex-start">
            ${hasValidPhoto ? `<img class="office-inq-thumb" src="${esc(q.sitePhotoDataUrl)}" alt="Fotografija objekta ${esc(q.customerName)}">` : ''}
            <div>
              <b>${esc(q.customerName)}</b> · <code>${esc(q.id)}</code> · <span class="wc-status-pill ${q.status === 'novo' ? 'warn' : 'ok'}">${esc(q.status || 'novo')}</span>
              ${q.wantSample ? `<span class="wc-status-pill ${q.sampleSentAt ? 'ok' : 'warn'}" title="Brezplačen vzorec po pošti">${q.sampleSentAt ? '✓ VZOREC POSLAN' : '📦 VZOREC'}</span>` : ''}
              ${hasValidPhoto ? `<span class="wc-status-pill ok" title="Stranka je priložila fotografijo lokacije">📷 FOTO</span>` : ''}
              ${q.verifiedEmail ? `<span class="google-verified-pill">✓ Google: ${esc(q.verifiedEmail)}</span>` : ''}
              <div class="muted">${inqConstructionList(q).map((c) => inqConstructionLine(c)).join('<br>')}${q.existingPosts ? ' · obstoječi stebrički' : ''}${q.delivery ? ` · ${q.delivery === 'pickup' ? '🏪 osebni prevzem' : '🚚 dostava'}` : ''}${(q.constructionsCount || inqConstructionList(q).length) > 1 ? ` <span class="wc-status-pill ok" title="V ponudbi je več konstrukcij">${q.constructionsCount || inqConstructionList(q).length} KONSTRUKCIJE</span>` : ''}</div>
              <div class="muted">📞 ${esc(q.phone)} ${q.email && !q.verifiedEmail ? `· ✉ ${esc(q.email)} ` : ''}${q.location ? `· 📍 ${esc(q.location)}` : ''}${q.wantSample && q.sampleAddress ? ` · 📦 vzorec na: <b>${esc(q.sampleAddress)}</b>` : ''} ${q.note ? `· »${esc(q.note)}«` : ''}</div>
            </div>
          </div>
          <div class="row" style="gap:6px;flex-wrap:wrap;justify-content:flex-end">
            ${q.wantSample ? `<button type="button" class="btn small" data-sample-inq="${esc(q.id)}" title="${q.sampleSentAt ? 'Vzorec je že označen kot poslan' : 'Označi, da je brezplačni vzorec odposlan stranki'}">${q.sampleSentAt ? '✓ Poslano' : '📦 Odpošlji vzorec'}</button>` : ''}
            ${hasValidPhoto ? `<button type="button" class="btn small" data-photoview-inq="${esc(q.id)}" title="Prenesi izris in takoj odpri Fotomontažo na fotografiji stranke">🖼 Fotomontaža</button>` : ''}
            <button type="button" class="btn small" data-load-inq="${esc(q.id)}">Prenesi v model →</button>
          </div>
        </div>
      `;
      }).join('') : '<div class="muted" style="font-size:12.5px;padding:6px 0">V izbranem filtru ni povpraševanj.</div>';
      const selectedHasPhoto = typeof selectedInquiry?.sitePhotoDataUrl === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(selectedInquiry.sitePhotoDataUrl);
      const detailHtml = selectedInquiry ? `
        <div class="office-inquiry-detail-head">
          <div><span class="office-detail-eyebrow">POVPRAŠEVANJE · ${esc(selectedInquiry.id)}</span><h3>${esc(selectedInquiry.customerName || 'Neimenovana stranka')}</h3></div>
          <span class="wc-status-pill ${selectedInquiry.status === 'novo' ? 'warn' : 'ok'}">${esc(selectedInquiry.status || 'novo')}</span>
        </div>
        ${selectedHasPhoto ? `<img class="office-inquiry-detail-photo" src="${esc(selectedInquiry.sitePhotoDataUrl)}" alt="Fotografija objekta ${esc(selectedInquiry.customerName)}">` : ''}
        <dl class="office-inquiry-detail-facts">
          <div><dt>Izdelek</dt><dd>${inqConstructionList(selectedInquiry).map((c) => esc(c.categoryLabel || c.category || '—')).join('<br>')}</dd></div>
          <div><dt>Mere</dt><dd>${inqConstructionList(selectedInquiry).map((c) => {
            const shape = c.shape || 'I';
            const sides = shape === 'L' || shape === 'U'
              ? `${Math.round(+c.lengthMm || 0)} + ${Math.round(+c.sideBMm || 0)}${shape === 'U' ? ` + ${Math.round(+c.sideCMm || 0)}` : ''} mm · ${esc(shape)} oblika`
              : `${Math.round(+c.lengthMm || 0)} × ${Math.round(+c.widthOrHeightMm || 0)} mm`;
            return `${sides}${c.hasGate ? ` · 🚪 ${Math.round(+c.gateWidthMm || 1000)} mm` : ''}`;
          }).join('<br>')}</dd></div>
          <div><dt>Odtenek / površina</dt><dd>${inqConstructionList(selectedInquiry).map((c) => `${esc(c.wpcColor || '—')}${c.surface ? ` · ${esc(c.surface)}` : ''}`).join('<br>')}</dd></div>
          ${inqConstructionList(selectedInquiry).length > 1 ? `<div><dt>Konstrukcije</dt><dd>${inqConstructionList(selectedInquiry).length} v eni ponudbi</dd></div>` : ''}
          <div><dt>Kontakt</dt><dd>${esc(selectedInquiry.phone || '—')}${selectedInquiry.email ? ` · ${esc(selectedInquiry.email)}` : ''}</dd></div>
          <div><dt>Lokacija</dt><dd>${esc(selectedInquiry.location || 'Ni navedena')}</dd></div>
          ${selectedInquiry.wantSample ? `<div><dt>Vzorec</dt><dd>${selectedInquiry.sampleSentAt ? 'Označen kot odposlan' : 'Zahtevan'}${selectedInquiry.sampleAddress ? ` · ${esc(selectedInquiry.sampleAddress)}` : ''}</dd></div>` : ''}
        </dl>
        ${selectedInquiry.note ? `<p class="office-inquiry-detail-note"><b>Opomba stranke</b><br>${esc(selectedInquiry.note)}</p>` : ''}
        <div class="office-inquiry-detail-actions">
          ${selectedHasPhoto ? `<button type="button" class="btn small" data-photoview-inq="${esc(selectedInquiry.id)}">Odpri fotomontažo</button>` : ''}
          <a class="btn small" href="${selectedInquiry.category === 'stairs' ? '/izris/stopnice' : `/izris?cat=${encodeURIComponent(selectedInquiry.category || 'fence')}&l=${Math.round(+selectedInquiry.lengthMm||0)}&w=${Math.round(+selectedInquiry.widthOrHeightMm||0)}&barva=${encodeURIComponent(selectedInquiry.wpcColor || 'amazon-wood')}&oblika=${encodeURIComponent(selectedInquiry.shape || 'I')}${selectedInquiry.hasGate ? `&vrata=${Math.round(+selectedInquiry.gateWidthMm||1000)}` : ''}`}" target="_blank" rel="noopener" title="Odpri strankarski konfigurator s parametri tega povpraševanja">Odpri v konfiguratorju</a>
          ${selectedInquiry.category === 'stairs'
            ? `<span class="muted" style="font-size:12px;align-self:center">Stopnice: uvoz v 3D studio še ni podprt (pripravi ponudbo ročno).</span>`
            : `<button type="button" class="btn primary small" data-load-inq="${esc(selectedInquiry.id)}">Prenesi v projekt</button>`}
          <button type="button" class="btn small" data-assign-inq="${esc(selectedInquiry.id)}" title="Stranko in lokacijo iz tega povpraševanja prenesi v delovni nalog">🔧 Dodeli monterja</button>
          <label>Status
            <select data-inq-status="${esc(selectedInquiry.id)}" aria-label="Status povpraševanja">
              ${['novo', 'v obdelavi', 'ponudba pripravljena', 'v izvedbi', 'zaključeno'].map((st) => `<option value="${st}" ${(selectedInquiry.status || 'novo') === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </label>
          <button type="button" class="btn small" data-ai-inq="${esc(selectedInquiry.id)}" title="AI povzame povpraševanje, izlušči mere in pripravi osnutek odgovora (nič se ne pošlje samodejno)">✦ AI povzetek, mere &amp; osnutek</button>
        </div>
        <div id="office-inq-ai-box" aria-live="polite" style="margin-top:8px">${inqAiCardHtml(_lastInqAiById.get(selectedInquiry.id))}</div>
      ` : '<p class="muted">Izberi povpraševanje za podrobnosti.</p>';
      const inqErrBanner = _portalInqErr
        ? `<div class="warn-box" role="alert" style="margin-bottom:8px"><b>Napaka pri osveževanju povpraševanj:</b> ${esc(_portalInqErr)} <button type="button" class="btn small" data-retry-portal="inq" style="margin-left:6px">Poskusi znova</button></div>`
        : '';
      inqHost.innerHTML = inqErrBanner + filterBar + `<div class="office-inquiries-layout"><div class="office-inquiries-list">${rowsHtml}${inqMore}</div><aside class="office-inquiry-detail" aria-label="Podrobnosti izbranega povpraševanja">${detailHtml}</aside></div>`;
      inqHost.querySelector('[data-retry-portal]')?.addEventListener('click', () => renderOfficePortalBoxes(true));
      inqHost.querySelector('[data-inq-more]')?.addEventListener('click', () => { _inqShowAll = !_inqShowAll; paintOfficePortalDom(inquiries, workorders); });
      inqHost.querySelectorAll('[data-inq-select]').forEach((row) => {
        const selectRow = () => { _selectedInquiryId = row.dataset.inqSelect; paintOfficePortalDom(inquiries, workorders); };
        row.addEventListener('click', (ev) => { if (!ev.target.closest('button,a,input,select')) selectRow(); });
        row.addEventListener('keydown', (ev) => {
          if ((ev.key === 'Enter' || ev.key === ' ') && !ev.target.closest('button,a,input,select')) { ev.preventDefault(); selectRow(); }
        });
      });
      inqHost.querySelectorAll('[data-inq-filter]').forEach((b) => {
        b.addEventListener('click', () => {
          _inqFilter = b.dataset.inqFilter || 'all';
          paintOfficePortalDom(inquiries, workorders);
        });
      });
      inqHost.querySelectorAll('[data-sample-inq]').forEach((b) => {
        b.addEventListener('click', async () => {
          const hit = inquiries.find((x) => x.id === b.dataset.sampleInq);
          if (!hit) return;
          const nextSent = !hit.sampleSentAt;
          hit.sampleSentAt = nextSent ? new Date().toISOString() : null;
          paintOfficePortalDom(inquiries, workorders);
          await updateOfficeInquiryStatus(hit.id, { sampleSent: nextSent });
          toast(nextSent ? `📦 Vzorec za ${hit.customerName} (${hit.id}) označen kot odposlan!` : `Oznaka vzorca za ${hit.id} ponastavljena.`);
        });
      });
      inqHost.querySelectorAll('[data-photoview-inq]').forEach((b) => {
        b.addEventListener('click', () => {
          const hit = inquiries.find((x) => x.id === b.dataset.photoviewInq);
          if (!hit) return;
          if (hit.category === 'stairs') { toast('Stopnice: uvoz v 3D studio še ni podprt (pripravi ponudbo ročno).'); return; }
          loadInquiryIntoStudio(hit, { openPhotoview: true });
        });
      });
      inqHost.querySelectorAll('[data-inq-status]').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const hit = inquiries.find((x) => x.id === sel.dataset.inqStatus);
          if (!hit) return;
          const previous = hit.status || 'novo';
          const next = sel.value;
          sel.disabled = true;
          const ok = await updateOfficeInquiryStatus(hit.id, { status: next });
          if (ok) {
            hit.status = next;
            toast(`Status povpraševanja ${hit.id}: ${next}`);
          } else {
            toast(`Statusa povpraševanja ${hit.id} ni bilo mogoče spremeniti. Poskusi znova.`);
          }
          paintOfficePortalDom(inquiries, workorders);
          if (!ok) { const s2 = inqHost.querySelector('[data-inq-status]'); if (s2) s2.value = previous; }
        });
      });
      // Klik na [data-ai-inq] in #office-inq-copy-draft obravnava delegiran poslušalec v initPisarna().
      inqHost.querySelectorAll('[data-load-inq]').forEach((b) => {
        b.addEventListener('click', () => {
          const hit = inquiries.find((x) => x.id === b.dataset.loadInq);
          if (!hit) return;
          if (hit.category === 'stairs') { toast('Stopnice: uvoz v 3D studio še ni podprt (pripravi ponudbo ročno).'); return; }
          loadInquiryIntoStudio(hit);
        });
      });
      inqHost.querySelectorAll('[data-assign-inq]').forEach((b) => {
        b.addEventListener('click', () => {
          const hit = inquiries.find((x) => x.id === b.dataset.assignInq);
          if (!hit) return;
          const filled = workOrderCustomerLocation({ inquiry: hit });
          state.order = state.order || {};
          state.order.customer = filled.customer;
          state.order.object = filled.location;
          state.order.sourceInquiryId = filled.sourceInquiryId;
          if (filled.phone) state.order.phone = filled.phone;
          if (filled.customer) state.project.client = filled.customer;
          if (filled.location) { state.project.objekt = filled.location; state.project.location = filled.location; }
          commit();
          const custInput = el('ord-wo-customer');
          const locInput = el('ord-wo-location');
          if (custInput) custInput.value = filled.customer;
          if (locInput) locInput.value = filled.location;
          document.querySelector('[data-office-view="installers"]')?.click();
          toast(`Stranka in lokacija iz povpraševanja ${hit.id} sta v delovnem nalogu. Izberi monterja in termin.`);
          el('ord-wo-date')?.focus();
        });
      });
    }
  }
  if (woHost) {
    if (_portalFetchState === 'auth') {
      woHost.innerHTML = '<div class="muted" style="font-size:12.5px">Prijavite se v Pisarno za prikaz aktivnih delovnih nalogov.</div>';
    } else if (_portalWoErr && !workorders.length) {
      woHost.innerHTML = `<div class="warn-box" role="alert"><b>Napaka pri nalaganju delovnih nalogov:</b> ${esc(_portalWoErr)} <button type="button" class="btn small" data-retry-portal="wo" style="margin-left:6px">Poskusi znova</button></div>`;
      woHost.querySelector('[data-retry-portal]')?.addEventListener('click', () => renderOfficePortalBoxes(true));
    } else if (_portalFetchState === 'loading' && !workorders.length) {
      woHost.innerHTML = '<div class="muted">Preverjam aktivne delovne naloge …</div>';
    } else if (!workorders.length) {
      woHost.innerHTML = '<div class="muted" style="font-size:12.5px">Ni aktivnih delovnih nalogov. Izberite monterja in kliknite <b>Izdaj nalog monterju</b>.</div>';
    } else {
      const sortedWo = sortWorkOrdersForOffice(workorders);
      const shownWo = sortedWo.slice(0, _woShowAll ? sortedWo.length : 10);
      const woMore = sortedWo.length > 10 ? `<button type="button" class="btn small office-load-more" data-wo-more>${_woShowAll ? 'Prikaži manj' : `Prikaži vse (${sortedWo.length})`}</button>` : '';
      const woErrBanner = _portalWoErr
        ? `<div class="warn-box" role="alert" style="margin-bottom:8px"><b>Napaka pri osveževanju delovnih nalogov:</b> ${esc(_portalWoErr)} <button type="button" class="btn small" data-retry-portal="wo" style="margin-left:6px">Poskusi znova</button></div>`
        : '';
      woHost.innerHTML = woErrBanner + shownWo.map((w) => `
        <div class="office-inq-row">
          <div>
            <b><code class="wo-code-id">${esc(w.id)}</code> · ${esc(w.installer)}</b> · <span class="wc-status-pill ${w.status === 'zaključeno' ? 'ok' : 'warn'}">${esc(w.status || 'dodeljen')}</span>
            <div class="muted">${esc(w.customer || w.projectName || 'Projekt')} ${w.location ? `· ${esc(w.location)}` : ''} ${w.plannedDate ? `· rok: ${esc(w.plannedDate)}` : ''}</div>
            ${w.handover ? `<div class="${w.handover.sigData ? 'ok-txt' : 'warn-txt'}" style="font-size:12px;margin-top:2px">${w.handover.sigData ? '✓ Primopredaja podpisana' : '⚠ Ime prevzemnika – podpis manjka'}: <b>${esc(w.handover.signerName || '—')}</b> (${esc((w.handover.checklist || []).length)}/5 garancijskih točk)${w.handover.note ? ` · »${esc(w.handover.note)}«` : ''}</div>` : ''}
          </div>
          <button type="button" class="btn small" data-copy-wo="${esc(w.id)}" title="Kopiraj povezavo za monterja (#nalog=...)">🔗 Povezava</button>
        </div>
      `).join('') + woMore;
      woHost.querySelector('[data-retry-portal]')?.addEventListener('click', () => renderOfficePortalBoxes(true));
      woHost.querySelector('[data-wo-more]')?.addEventListener('click', () => { _woShowAll = !_woShowAll; paintOfficePortalDom(inquiries, workorders); });
      woHost.querySelectorAll('[data-copy-wo]').forEach((b) => {
        b.addEventListener('click', async () => {
          const base = typeof location !== 'undefined' ? location.href.split('#')[0].split('?')[0] : '';
          const url = `${base}#nalog=${encodeURIComponent(b.dataset.copyWo)}`;
          try { await navigator.clipboard?.writeText(url); } catch (e) { /* tiho */ }
          toast(`Povezava za monterja kopirana: ${url}`);
        });
      });
    }
  }
}

async function renderOfficePortalBoxes(forceFetch = false) {
  const inqHost = el('office-inquiries-list');
  const woHost = el('office-wo-list');
  if (!inqHost && !woHost) return;
  if (!hasStaffPortalSession() || isLockedInstallerSession()) {
    _portalFetchState = 'auth';
    paintOfficePortalDom(_cachedInquiries, _cachedWorkorders);
    return;
  }
  if (!forceFetch && _lastPortalFetchAt && (Date.now() - _lastPortalFetchAt < 4000)) {
    paintOfficePortalDom(_cachedInquiries, _cachedWorkorders);
    return;
  }
  const seq = ++_portalFetchSeq;
  if (_portalGuardTimer) { clearTimeout(_portalGuardTimer); _portalGuardTimer = null; }
  _lastPortalFetchAt = Date.now();
  _portalFetchState = 'loading';
  _portalInqErr = '';
  _portalWoErr = '';
  _portalOrdersErr = '';
  _portalQuotesErr = '';
  _portalProjectsErr = '';
  paintOfficePortalDom(_cachedInquiries, _cachedWorkorders);
  const renderWithoutRefetch = () => {
    _lastPortalFetchAt = Date.now();
    _suppressAutoPortalFetch = true;
    try { renderPisarna(); } finally { _suppressAutoPortalFetch = false; }
  };
  const guardTimer = setTimeout(() => {
    if (seq !== _portalFetchSeq || _portalFetchState !== 'loading') return;
    _portalFetchState = 'error';
    const timeoutMsg = 'Časovna omejitev (5 s) – poskusite znova.';
    _portalInqErr = _portalInqErr || timeoutMsg;
    _portalWoErr = _portalWoErr || timeoutMsg;
    _portalOrdersErr = _portalOrdersErr || timeoutMsg;
    _portalQuotesErr = _portalQuotesErr || timeoutMsg;
    _portalProjectsErr = _portalProjectsErr || timeoutMsg;
    renderWithoutRefetch();
  }, 5000);
  _portalGuardTimer = guardTimer;
  try {
    const [inquiries, workorders, orders, quotes, cloudProjects] = await Promise.all([
      listOfficeInquiries(),
      fetchWorkOrdersForInstaller('vsi'),
      listOfficeOrders(),
      listOfficeQuotes(),
      listOfficeProjects(),
    ]);
    if (seq !== _portalFetchSeq) return;
    const meta = getPortalFetchMeta();
    _cachedInquiries = inquiries;
    _cachedWorkorders = workorders;
    _cachedOfficeOrders = orders;
    _cachedOfficeQuotes = quotes;
    _cachedCloudProjects = cloudProjects;
    _portalInqErr = meta.inquiries.ok ? '' : meta.inquiries.error;
    _portalWoErr = meta.workorders.ok ? '' : meta.workorders.error;
    _portalOrdersErr = meta.orders.ok ? '' : meta.orders.error;
    _portalQuotesErr = meta.quotes.ok ? '' : meta.quotes.error;
    _portalProjectsErr = meta.projects.ok ? '' : meta.projects.error;
    const anyErr = !!(_portalInqErr || _portalWoErr || _portalOrdersErr || _portalQuotesErr || _portalProjectsErr);
    _portalFetchState = anyErr ? 'error' : 'loaded';
    renderWithoutRefetch();
  } catch (e) {
    if (seq !== _portalFetchSeq) return;
    const msg = e?.message || 'Nalaganje ni uspelo.';
    _portalFetchState = 'error';
    _portalInqErr = msg;
    _portalWoErr = msg;
    _portalOrdersErr = msg;
    _portalQuotesErr = msg;
    _portalProjectsErr = msg;
    renderWithoutRefetch();
  } finally {
    clearTimeout(guardTimer);
    if (_portalGuardTimer === guardTimer) _portalGuardTimer = null;
  }
}

function PROFILES_SEL() {
  return PROFILES.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
}

export function refreshPisarna() { renderPisarna(); }

export function initPisarna() {
  if (!state.order) {
    state.order = { number: 'NR-' + new Date().getFullYear() + '-001', customer: '', object: '', productType: 'WPC ograja', date: new Date().toISOString().slice(0, 10), status: 'v pripravi', confirmed: {}, offer: { status: 'ni izdelana' }, procurement: { status: 'ni izdelan' }, workshop: 'ni začeto', assembly: 'ni začeta' };
  }
  if (!_officeAiDelegated && typeof document !== 'undefined') {
    _officeAiDelegated = true;
    document.addEventListener('click', (ev) => {
      const target = ev.target && ev.target.closest ? ev.target : null;
      if (!target) return;
      if (target.closest('#btn-office-offer-ai')) {
        handleOfficeOfferAiClick();
        return;
      }
      if (target.closest('#office-offer-copy')) {
        const val = el('office-offer-cover-text')?.value || '';
        try { if (navigator.clipboard?.writeText) navigator.clipboard.writeText(val).catch(() => {}); } catch (e) { /* tiho */ }
        toast('Osnutek spremnega dopisa kopiran (ni poslan).');
        return;
      }
      const inqBtn = target.closest('[data-ai-inq]');
      if (inqBtn) {
        handleOfficeInquiryAiClick(inqBtn.dataset.aiInq);
        return;
      }
      if (target.closest('#office-inq-copy-draft')) {
        const val = el('office-inq-draft-reply')?.value || '';
        try { if (navigator.clipboard?.writeText) navigator.clipboard.writeText(val).catch(() => {}); } catch (e) { /* tiho */ }
        toast('Osnutek odgovora kopiran (ni poslan).');
      }
    });
  }
  renderPisarna();
  // Pregled prerezov: kateri profili imajo obliko prereza in ali se ujema z maso.
  // Profili brez podatka dobijo rocni vnos na mestu (isti cenik, brez drugega obrazca).
  initSectionTools('pregled-prerezov');
  bus.on('catalog-change', () => renderSectionCheck('pregled-prerezov'));
  // Ko je zavihek Pisarna odprt ob nalaganju (npr. /osebje), se vsebina izriše šele ob prikazu,
  // sicer ostane seznam delovnih nalogov prazen do naslednje spremembe.
  const officeTab = el('tab-office');
  const paintWhenVisible = () => {
    if (!officeTab || officeTab.classList.contains('active')) renderPisarna();
  };
  if (typeof MutationObserver !== 'undefined' && officeTab) {
    new MutationObserver(paintWhenVisible).observe(officeTab, { attributes: true, attributeFilter: ['class'] });
  }
  requestAnimationFrame(() => paintWhenVisible());
  bus.on('portal-logout', () => {
    _portalFetchSeq += 1;
    if (_portalGuardTimer) { clearTimeout(_portalGuardTimer); _portalGuardTimer = null; }
    _lastPortalFetchAt = 0;
    _portalFetchState = 'idle';
    _portalInqErr = '';
    _portalWoErr = '';
    _portalOrdersErr = '';
    _portalQuotesErr = '';
    _portalProjectsErr = '';
    _cachedInquiries = [];
    _cachedWorkorders = [];
    _cachedOfficeOrders = [];
    _cachedOfficeQuotes = [];
    _cachedCloudProjects = [];
    activeOfficeView = 'overview';
    try { sessionStorage.removeItem(OFFICE_VIEW_STORAGE_KEY); } catch { /* tiho */ }
  });
  bus.on('portal-data-change', () => renderOfficePortalBoxes(false));
  let offTimer = null;
  bus.on('change', () => {
    const host = el('office-container');
    if (!el('tab-office')?.classList.contains('active') && host && host.children.length) return;
    clearTimeout(offTimer);
    offTimer = setTimeout(renderPisarna, 80);
  });
}

import { PROFILES } from './state.js';
