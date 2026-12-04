// Roksal Pisarna – poslovni del sistema: naročilo in stranka, povezava meritev,
// projektiranja (SOMA / projektantski modul), risb in poslovnega dela
// (ponudba, nabava, skladišče, delavnica, montaža). Roksal ostaja glavni sistem;
// projektantski modul se odpre znotraj njega in vanj vrača potrjene rezultate.
import { round } from './geometry.js';
import { state, profileById, commit, bus } from './state.js';
import { computeBOM, computeCut, estimateGenPrice } from './output.js';
export { estimateGenPrice };
import { downloadCSV, toast } from './measure.js';
import { kontrolaHTML, runChecks } from './kontrola.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---- faze poteka (samodejno zaznavanje) ----
export function phaseStatus() {
  const o = state.order || {};
  const measured = state.measurements.filter(m => m.confidence === 'measured').length;
  const estimated = state.measurements.filter(m => m.confidence === 'estimated').length;
  const models = Object.values(state.models || {});
  const views = state.views.filter(v => v.entities.length > 0).length;
  const bom = computeBOM();
  return [
    {
      key: 'order', n: 1, title: 'Roksal – naročilo in stranka', desc: 'Podatki objekta, naročilo, vrsta izdelka',
      done: !!(o.number && (o.customer || state.project.client) && (o.object || state.project.objekt)),
      state: o.status || 'v pripravi',
    },
    {
      key: 'measurements', n: 2, title: 'Meritve', desc: 'Fotografije, laserske mere, višine, koti, skice',
      done: state.measurements.length > 0,
      state: measured || estimated ? `${measured} merjenih / ${estimated} ocenjenih` : 'ni podatkov',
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
    // kosi brez dolžine (vijaki, sponke) po kosih
    const linear = r.unit === 'm' || (r.pieces && r.pieces.length > 0) || (r.pieceLen || 0) > 50;
    const meters = linear ? (r.totalLen / 1000 || (r.qty * (r.pieceLen || 0)) / 1000) : 0;
    const total = linear ? meters * cena : qty * cena;
    const cenaUnit = linear ? '€/m' : (r.unit === 'm³' ? '€/m³' : r.unit === 'm²' ? '€/m²' : '€/kos');
    return { pos: r.pos, code: r.code, name: r.name, spec: r.spec, qty, unit: r.unit, cena, cenaUnit, total: round(total, 2) };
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
function renderPisarna() {
  const host = el('office-container');
  if (!host) return;
  const o = state.order || {};
  const phases = phaseStatus();
  const offer = computeOffer();
  const proc = computeProcurement();
  const p = state.project;

  host.innerHTML = `
  <h4>1–5 · Potek naročila (enoten sistem Roksal)</h4>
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
          <button class="btn small ${f.done ? 'primary' : ''}" data-confirm="${f.key}">Potrdi rezultat</button>
        </div>
      </div>`).join('')}
  </div>
  <div class="grid-2" style="margin-top:12px">
    <div>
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
    </div>
    <div>
      <h4>Ponudba (samodejno iz kosovnice)</h4>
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
    <div>
      <h4>Nabava (potrebno − skladišče)</h4>
      <table class="data"><thead><tr><th>Profil</th><th>Potrebno (m)</th><th>V skladišču (m)</th><th>Za naročilo (m)</th><th>Palic</th></tr></thead>
        <tbody>${proc.map(r => `<tr><td>${esc(r.profile)}</td><td class="num">${String(r.need).replace('.', ',')}</td>
          <td class="num">${String(r.inStock).replace('.', ',')}</td>
          <td class="num"><b>${String(r.order).replace('.', ',')}</b></td><td class="num">${r.bars}</td></tr>`).join('')}</tbody></table>
      <button class="btn primary small" id="ord-make-proc">Izdelaj nabavni seznam</button>
    </div>
    <div>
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
  <div style="margin-top:12px">
    <h4>Kontrola pravilnosti pred izdajo (samodejno)</h4>
    <div id="office-qc">${kontrolaHTML()}</div>
  </div>`;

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
    state.order.customer = el('ord-customer')?.value || '';
    state.order.object = el('ord-object')?.value || '';
    state.order.productType = el('ord-product')?.value || '';
    state.order.status = el('ord-status')?.value || '';
    if (state.order.customer) state.project.client = state.order.customer;
    if (state.order.object) state.project.objekt = state.order.object;
    commit();
  };
  for (const id of ['ord-number', 'ord-date', 'ord-customer', 'ord-object', 'ord-product', 'ord-status']) {
    el(id)?.addEventListener('change', saveOrder);
  }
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
}

function PROFILES_SEL() {
  return PROFILES.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
}

export function refreshPisarna() { renderPisarna(); }

export function initPisarna() {
  if (!state.order) {
    state.order = { number: 'NR-' + new Date().getFullYear() + '-001', customer: '', object: '', productType: 'WPC ograja', date: new Date().toISOString().slice(0, 10), status: 'v pripravi', confirmed: {}, offer: { status: 'ni izdelana' }, procurement: { status: 'ni izdelan' }, workshop: 'ni začeto', assembly: 'ni začeta' };
  }
  renderPisarna();
  let offTimer = null;
  bus.on('change', () => {
    const host = el('office-container');
    if (!el('tab-office')?.classList.contains('active') && host && host.children.length) return;
    clearTimeout(offTimer);
    offTimer = setTimeout(renderPisarna, 80);
  });
}

import { PROFILES } from './state.js';
