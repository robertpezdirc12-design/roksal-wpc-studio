// Knjižnica materialov, profilov in cenik (#9, #24):
// - urejanje cen (€/enoto), standardnih dolžin palic in mase vseh profilov,
// - dodajanje lastnih profilov (deske, stebri, nosilci, pritrditev) s samodejno osvežitvijo izbirnikov,
// - uvoz/izvoz cenika (CSV ali JSON) ter posodobitev iz spletnega URL-ja cenika.
import { PROFILES, DEFAULT_PROFILES, loadCatalogOverrides, applyCatalogData, resetCatalog, logChangeEvent, bus, sectionCheck, sectionArea, normalizeSection, profileById } from './state.js';
import { parseSectionText, sectionToText } from './prerez.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const KIND_LABELS = {
  board: 'WPC / obložna deska',
  post: 'Steber',
  rail: 'Nosilec / podkonstrukcijska letev',
  trim: 'Zaključna letev',
  profile: 'Profil / obroba',
  support: 'Podnožje',
  screw: 'Vijak',
  anchor: 'Sidro / vložek',
  clip: 'Montažna sponka',
  cap: 'Kapica',
  hinge: 'Tečaj',
  lock: 'Ključavnica',
  concrete: 'Beton / temelj',
};

const SELECT_TARGETS = {
  board: ['wf-board', 'd-board-profile', 's-board', 'fa-board'],
  post: ['wf-post-profile'],
  rail: ['wf-handrail-profile', 'd-joist-profile', 'fa-batten', 'fa-counter-profile'],
};

let filterQ = '';
let filterKind = 'all';

function currentStore() {
  const saved = loadCatalogOverrides() || {};
  return {
    overrides: saved.overrides ? { ...saved.overrides } : {},
    custom: Array.isArray(saved.custom) ? saved.custom.map(c => ({ ...c })) : [],
  };
}

export function syncProfileSelects() {
  if (typeof document === 'undefined') return;
  for (const [kind, ids] of Object.entries(SELECT_TARGETS)) {
    const matching = PROFILES.filter(p => p.kind === kind);
    for (const sid of ids) {
      const sel = document.getElementById(sid);
      if (!sel) continue;
      const prev = sel.value;
      const existing = new Set([...sel.options].map(o => o.value));
      for (const p of matching) {
        if (!existing.has(p.id)) {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `${p.name} (${String(p.cena ?? 0).replace('.', ',')} €)`;
          opt.dataset.customOpt = '1';
          sel.appendChild(opt);
        }
      }
      // odstrani izbrisane lastne profile
      for (const opt of [...sel.querySelectorAll('option[data-custom-opt="1"]')]) {
        if (!matching.some(p => p.id === opt.value)) opt.remove();
      }
      if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
    }
  }
}

export function updateProfilePrice(id, patch) {
  const store = currentStore();
  const cIdx = store.custom.findIndex(c => c.id === id);
  if (cIdx >= 0) {
    Object.assign(store.custom[cIdx], patch);
  } else {
    store.overrides[id] = Object.assign({}, store.overrides[id] || {}, patch);
  }
  applyCatalogData(store, true);
  syncProfileSelects();
  logChangeEvent(`Posodobljen cenik profila ${id}`);
}

export function addCustomProfile(spec) {
  const name = String(spec.name || '').trim();
  if (!name) throw new Error('Vnesite naziv novega profila.');
  const slug = String(spec.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || ('lastni-' + Date.now()));
  const id = PROFILES.some(p => p.id === slug && !p.custom) ? slug + '-lastni' : slug;
  const cena = parseFloat(String(spec.cena ?? '0').replace(',', '.'));
  const stock = parseFloat(String(spec.stock ?? '5800').replace(',', '.'));
  const mass = parseFloat(String(spec.mass ?? '2.5').replace(',', '.'));
  const kind = spec.kind || 'board';
  const unit = spec.unit || (stock > 0 ? 'kos' : 'kos');
  const item = {
    id,
    name,
    code: String(spec.code || id.toUpperCase().slice(0, 14)).trim(),
    spec: String(spec.spec || 'po meri').trim(),
    kind,
    unit,
    stock: isFinite(stock) && stock >= 0 ? stock : 0,
    cena: isFinite(cena) && cena >= 0 ? cena : 0,
    custom: true,
  };
  if (item.stock > 0) item.kgPerM = isFinite(mass) && mass >= 0 ? mass : 1;
  else item.kgPerPc = isFinite(mass) && mass >= 0 ? mass : 0.05;
  const sec = normalizeSection(spec.section && typeof spec.section === 'string' ? parseSectionText(spec.section) : spec.section);
  if (sec) item.section = sec;
  const store = currentStore();
  const idx = store.custom.findIndex(c => c.id === id);
  if (idx >= 0) store.custom[idx] = item;
  else store.custom.push(item);
  applyCatalogData(store, true);
  syncProfileSelects();
  logChangeEvent(`Dodan lastni profil: ${name} (${item.code})`);
  return item;
}

export function deleteCustomProfile(id) {
  const store = currentStore();
  const next = store.custom.filter(c => c.id !== id);
  if (next.length === store.custom.length) return false;
  store.custom = next;
  applyCatalogData(store, true);
  syncProfileSelects();
  logChangeEvent(`Odstranjen lastni profil: ${id}`);
  return true;
}

export function exportCatalogCSV() {
  const head = 'id;koda;naziv;prerez;vrsta;enota;dolzina_palice_mm;masa_kg;cena_eur;lastni';
  const lines = PROFILES.map(p => [
    p.id, p.code || '', `"${String(p.name || '').replace(/"/g, '""')}"`, `"${String(p.spec || '').replace(/"/g, '""')}"`,
    p.kind || 'board', p.unit || 'kos', p.stock || 0,
    p.kgPerM ?? p.kgPerPc ?? 0, p.cena ?? 0, p.custom ? '1' : '0',
  ].join(';'));
  return '\ufeff' + [head, ...lines].join('\r\n');
}

export function importCatalogText(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('Datoteka cenika je prazna.');
  const store = currentStore();
  let updated = 0, added = 0;
  if (raw.startsWith('{') || raw.startsWith('[')) {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.profiles) ? parsed.profiles : null);
    if (arr) {
      for (const row of arr) {
        const match = PROFILES.find(p => p.id === row.id || (row.code && p.code === row.code));
        const cena = parseFloat(String(row.cena ?? row.price ?? '').replace(',', '.'));
        const stock = parseFloat(String(row.stock ?? '').replace(',', '.'));
        if (match && !match.custom) {
          store.overrides[match.id] = Object.assign({}, store.overrides[match.id] || {},
            isFinite(cena) ? { cena } : {}, isFinite(stock) ? { stock } : {});
          updated++;
        } else if (row.name) {
          store.custom = store.custom.filter(c => c.id !== (row.id || row.code));
          store.custom.push({
            id: String(row.id || row.code || ('p-' + Date.now() + added)),
            code: String(row.code || row.id || 'PROF'),
            name: String(row.name),
            spec: String(row.spec || ''),
            kind: String(row.kind || 'board'),
            unit: String(row.unit || 'kos'),
            stock: isFinite(stock) ? stock : 5800,
            cena: isFinite(cena) ? cena : 0,
            kgPerM: isFinite(+row.kgPerM) ? +row.kgPerM : undefined,
            kgPerPc: isFinite(+row.kgPerPc) ? +row.kgPerPc : undefined,
            custom: true,
          });
          added++;
        }
      }
    } else if (parsed.overrides || parsed.custom) {
      Object.assign(store.overrides, parsed.overrides || {});
      if (Array.isArray(parsed.custom)) store.custom = parsed.custom;
      updated = Object.keys(store.overrides).length;
      added = store.custom.length;
    }
  } else {
    // CSV (podpira ; ali ,)
    const lines = raw.replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean);
    const sep = (lines[0] || '').includes(';') ? ';' : ',';
    const splitRow = (ln) => ln.split(sep).map(c => c.trim().replace(/^"|"$/g, '').replace(/""/g, '"'));
    const hdr = splitRow(lines[0]).map(h => h.toLowerCase());
    const idxId = hdr.findIndex(h => h === 'id');
    const idxCode = hdr.findIndex(h => h.includes('koda') || h === 'code');
    const idxName = hdr.findIndex(h => h.includes('naziv') || h === 'name');
    const idxSpec = hdr.findIndex(h => h.includes('prerez') || h === 'spec');
    const idxKind = hdr.findIndex(h => h.includes('vrsta') || h === 'kind');
    const idxUnit = hdr.findIndex(h => h.includes('enota') || h === 'unit');
    const idxStock = hdr.findIndex(h => h.includes('dolzina') || h === 'stock');
    const idxMass = hdr.findIndex(h => h.includes('masa') || h === 'mass');
    const idxPrice = hdr.findIndex(h => h.includes('cena') || h === 'price');
    for (let i = 1; i < lines.length; i++) {
      const cols = splitRow(lines[i]);
      const id = idxId >= 0 ? cols[idxId] : '';
      const code = idxCode >= 0 ? cols[idxCode] : '';
      const cena = idxPrice >= 0 ? parseFloat(String(cols[idxPrice] || '').replace(',', '.')) : NaN;
      const stock = idxStock >= 0 ? parseFloat(String(cols[idxStock] || '').replace(',', '.')) : NaN;
      const mass = idxMass >= 0 ? parseFloat(String(cols[idxMass] || '').replace(',', '.')) : NaN;
      const existing = PROFILES.find(p => (id && p.id === id) || (code && p.code === code));
      if (existing && !existing.custom) {
        const ov = Object.assign({}, store.overrides[existing.id] || {});
        if (isFinite(cena) && cena >= 0) ov.cena = cena;
        if (isFinite(stock) && stock >= 0) ov.stock = stock;
        if (isFinite(mass) && mass >= 0) {
          if (existing.stock > 0) ov.kgPerM = mass; else ov.kgPerPc = mass;
        }
        store.overrides[existing.id] = ov;
        updated++;
      } else if (idxName >= 0 && cols[idxName]) {
        const nid = id || code.toLowerCase() || ('csv-' + i);
        store.custom = store.custom.filter(c => c.id !== nid);
        const st = isFinite(stock) ? stock : 5800;
        store.custom.push({
          id: nid,
          code: code || nid.toUpperCase(),
          name: cols[idxName],
          spec: idxSpec >= 0 ? cols[idxSpec] : '',
          kind: idxKind >= 0 && cols[idxKind] ? cols[idxKind] : 'board',
          unit: idxUnit >= 0 && cols[idxUnit] ? cols[idxUnit] : 'kos',
          stock: st,
          cena: isFinite(cena) ? cena : 0,
          ...(st > 0 ? { kgPerM: isFinite(mass) ? mass : 2.5 } : { kgPerPc: isFinite(mass) ? mass : 0.05 }),
          custom: true,
        });
        added++;
      }
    }
  }
  applyCatalogData(store, true);
  syncProfileSelects();
  logChangeEvent(`Uvožen cenik (${updated} posodobljenih, ${added} dodanih)`);
  return { updated, added };
}

function toast(msg) {
  const t = el('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

// Celica "Oblika prereza": vnos + takojsnja kontrola smiselnosti.
// Prazno = prerez ni znan (3D prikaze skatlo, kar je priblizek).
function sectionCell(p) {
  const sec = normalizeSection(p.section);
  const chk = sectionCheck(p);
  let badge = '<span class="badge" title="Prerez ni vpisan">ni podatka</span>';
  let note = '';
  if (sec) {
    if (chk && chk.ok === true) badge = `<span class="badge ok" title="${esc(chk.message)}">ujema se</span>`;
    else if (chk && chk.ok === false) badge = `<span class="badge bad" title="${esc(chk.message)}">ne ujema</span>`;
    else badge = '<span class="badge warn">ni mase</span>';
    if (chk && chk.area != null) {
      note = `<div class="muted" style="font-size:11px">${chk.area} mm²${chk.density != null ? ` · ${chk.density} kg/dm³` : ''}</div>`;
    }
  }
  return `<input type="text" class="cat-section" data-pid="${esc(p.id)}"
      style="width:150px;box-sizing:border-box;font-size:11px;padding:2px 4px"
      value="${esc(sectionToText(sec))}" placeholder="npr. 92x45; 53x30"
      aria-label="Oblika prereza ${esc(p.name)}" title="obroba SxV ; luknje SxV @ x,y">
    <div style="margin-top:3px">${badge}</div>${note}`;
}

export function renderCatalogModal() {
  const body = el('catalog-tbody');
  if (!body) return;
  const q = filterQ.trim().toLowerCase();
  const rows = PROFILES.filter(p => {
    if (filterKind !== 'all') {
      if (filterKind === 'wpc' && !p.id.startsWith('wpc') && !(p.name || '').toLowerCase().includes('wpc')) return false;
      if (filterKind === 'metal' && !p.id.startsWith('jeklo') && !p.id.startsWith('al-')) return false;
      if (filterKind === 'fastener' && !['screw', 'anchor', 'clip', 'cap', 'hinge', 'lock', 'support'].includes(p.kind)) return false;
      if (filterKind === 'custom' && !p.custom) return false;
    }
    if (!q) return true;
    return `${p.code} ${p.name} ${p.spec} ${p.id}`.toLowerCase().includes(q);
  });
  const defById = new Map(DEFAULT_PROFILES.map(d => [d.id, d]));
  body.innerHTML = rows.map(p => {
    const def = defById.get(p.id);
    const modified = def && (def.cena !== p.cena || def.stock !== p.stock);
    const unitHint = p.stock > 0 ? '€/m' : `€/${p.unit || 'kos'}`;
    return `<tr data-pid="${esc(p.id)}">
      <td><code>${esc(p.code || p.id)}</code>${p.custom ? ' <span class="badge ok">lastni</span>' : modified ? ' <span class="badge warn">spremenjeno</span>' : ''}</td>
      <td><b>${esc(p.name)}</b><div class="muted" style="font-size:11px">${esc(KIND_LABELS[p.kind] || p.kind)} · ${esc(p.spec || '—')}</div></td>
      <td>${sectionCell(p)}</td>
      <td class="num"><input type="number" step="10" min="0" class="cat-stock" value="${p.stock || 0}" style="width:72px" aria-label="Dolžina palice ${esc(p.name)}"></td>
      <td class="num"><input type="number" step="0.01" min="0" class="cat-mass" value="${p.kgPerM != null ? p.kgPerM : (p.kgPerPc != null ? p.kgPerPc : '')}" style="width:74px;box-sizing:border-box" aria-label="Masa ${esc(p.name)}" placeholder="?"> <span class="muted" style="font-size:11px">${p.stock > 0 ? 'kg/m' : `kg/${esc(p.unit || 'kos')}`}</span></td>
      <td class="num"><input type="number" step="0.01" min="0" class="cat-price" value="${p.cena ?? 0}" style="width:70px" aria-label="Cena ${esc(p.name)}"> <span class="muted" style="font-size:11px">${esc(unitHint)}</span></td>
      <td>${p.custom ? `<button type="button" class="mini" data-cat-del="${esc(p.id)}">Izbriši</button>` : (modified ? `<button type="button" class="mini" data-cat-reset="${esc(p.id)}">Privzeto</button>` : '')}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="muted">Ni ujemajočih se profilov za izbrani filter.</td></tr>';

  const stat = el('catalog-stat');
  if (stat) {
    const customCnt = PROFILES.filter(p => p.custom).length;
    const modCnt = PROFILES.filter(p => { const d = defById.get(p.id); return d && (d.cena !== p.cena || d.stock !== p.stock); }).length;
    stat.textContent = `Skupaj ${PROFILES.length} profilov (${customCnt} lastnih, ${modCnt} spremenjenih cen) · spremembe cen takoj preračunajo kosovnico in ponudbo.`;
  }

  body.querySelectorAll('tr[data-pid]').forEach(tr => {
    const pid = tr.dataset.pid;
    tr.querySelector('.cat-price')?.addEventListener('change', (ev) => {
      const v = parseFloat(String(ev.target.value).replace(',', '.'));
      if (isFinite(v) && v >= 0) { updateProfilePrice(pid, { cena: v }); renderCatalogModal(); toast('Cena posodobljena – kosovnica preračunana'); }
    });
    tr.querySelector('.cat-stock')?.addEventListener('change', (ev) => {
      const v = parseFloat(String(ev.target.value).replace(',', '.'));
      if (isFinite(v) && v >= 0) { updateProfilePrice(pid, { stock: v }); renderCatalogModal(); toast('Dolžina palice posodobljena'); }
    });
    tr.querySelector('.cat-section')?.addEventListener('change', (ev) => {
      const typed = String(ev.target.value || '').trim();
      if (!typed) { updateProfilePrice(pid, { section: null }); renderCatalogModal(); toast('Prerez odstranjen'); return; }
      const parsed = parseSectionText(typed);
      if (!parsed) { toast('Oblike prereza ni bilo mogoce prebrati. Primer: 92x45; 53x30 @ 19.5,0'); renderCatalogModal(); return; }
      updateProfilePrice(pid, { section: parsed });
      const chk = sectionCheck({ ...(PROFILES.find(x => x.id === pid) || {}), section: parsed });
      renderCatalogModal();
      toast(chk && chk.ok === false ? chk.message : `Prerez vpisan (${sectionArea(parsed)} mm2)`);
    });
  });
  body.querySelectorAll('[data-cat-del]').forEach(btn => btn.addEventListener('click', () => {
    deleteCustomProfile(btn.dataset.catDel);
    renderCatalogModal();
    toast('Lastni profil odstranjen');
  }));
  body.querySelectorAll('[data-cat-reset]').forEach(btn => btn.addEventListener('click', () => {
    const pid = btn.dataset.catReset;
    const store = currentStore();
    delete store.overrides[pid];
    applyCatalogData(store, true);
    renderCatalogModal();
    toast('Povrnjena tovarniška cena profila');
  }));
}

export function openCatalogModal() {
  const m = el('modal-catalog');
  if (!m) return;
  renderCatalogModal();
  m.classList.add('open');
}

export function initCatalog() {
  if (typeof document === 'undefined') return;
  syncProfileSelects();
  bus.on('catalog-change', syncProfileSelects);

  el('btn-catalog')?.addEventListener('click', () => {
    el('tb-menu')?.removeAttribute('open');
    openCatalogModal();
  });
  el('bom-catalog-btn')?.addEventListener('click', openCatalogModal);
  el('cat-close')?.addEventListener('click', () => el('modal-catalog')?.classList.remove('open'));
  // Masa je vhod za kontrolo prereza: ce ni znana, je ne ugibamo – uporabnik jo vpise.
  el('catalog-tbody')?.addEventListener('change', (ev) => {
    const input = ev.target.closest('.cat-mass');
    if (!input) return;
    const pid = input.closest('tr')?.dataset.pid;
    if (!pid) return;
    const raw = String(input.value || '').trim().replace(',', '.');
    const p = PROFILES.find(x => x.id === pid);
    const usePerM = !p || p.stock > 0;
    let val = parseFloat(raw);
    if (raw === '' || !isFinite(val) || val < 0) val = null;
    updateProfilePrice(pid, usePerM ? { kgPerM: val } : { kgPerPc: val });
    const chk = sectionCheck(profileById(pid));
    if (val == null) toast('Masa odstranjena – kontrole prereza ni mogoce narediti.');
    else if (chk?.ok === true) toast(`Masa shranjena – ujema se s prerezom (${chk.density} kg/dm3).`);
    else if (chk?.ok === false) toast(`Masa shranjena – NE ujema se s prerezom: ${chk.message}`);
    else toast(`Masa shranjena (${val} ${usePerM ? 'kg/m' : 'kg/kos'}).`);
    renderCatalogModal();
  });

  el('cat-search')?.addEventListener('input', (ev) => { filterQ = ev.target.value; renderCatalogModal(); });
  el('cat-kind-filter')?.addEventListener('change', (ev) => { filterKind = ev.target.value; renderCatalogModal(); });

  el('cat-add-btn')?.addEventListener('click', () => {
    try {
      const item = addCustomProfile({
        name: el('cat-new-name')?.value,
        code: el('cat-new-code')?.value,
        spec: el('cat-new-spec')?.value,
        kind: el('cat-new-kind')?.value || 'board',
        stock: el('cat-new-stock')?.value || 5800,
        mass: el('cat-new-mass')?.value || 2.8,
        cena: el('cat-new-price')?.value || 6.5,
        section: el('cat-new-section')?.value,
      });
      if (el('cat-new-name')) el('cat-new-name').value = '';
      if (el('cat-new-code')) el('cat-new-code').value = '';
      if (el('cat-new-section')) el('cat-new-section').value = '';
      renderCatalogModal();
      toast(`Dodan profil ${item.name} – na voljo v generatorjih`);
    } catch (e) {
      toast(e.message || 'Napaka pri dodajanju profila');
    }
  });

  el('cat-export-csv')?.addEventListener('click', () => {
    const blob = new Blob([exportCatalogCSV()], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cenik-profilov-roksal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Cenik izvožen v CSV');
  });

  el('cat-import-file')?.addEventListener('change', async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const res = importCatalogText(txt);
      renderCatalogModal();
      toast(`Cenik uvožen: ${res.updated} posodobljenih, ${res.added} dodanih profilov`);
    } catch (e) {
      toast('Uvoz cenika ni uspel: ' + (e.message || e));
    }
    ev.target.value = '';
  });

  el('cat-sync-url-btn')?.addEventListener('click', async () => {
    const url = (el('cat-sync-url')?.value || '').trim();
    if (!/^https:\/\//i.test(url)) {
      toast('Vnesite varen naslov https:// do datoteke cenika (CSV ali JSON).');
      return;
    }
    const btn = el('cat-sync-url-btn');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json,text/csv,text/plain' } });
      if (!r.ok) throw new Error('Strežnik je vrnil HTTP ' + r.status);
      const txt = await r.text();
      const res = importCatalogText(txt);
      try { localStorage.setItem('roksal-catalog-url', url); } catch (e) { /* tiho */ }
      renderCatalogModal();
      toast(`Cenik sinhroniziran (${res.updated} posodobljenih, ${res.added} dodanih)`);
    } catch (e) {
      toast('Sinhronizacija cenika ni uspela: ' + (e.message || e));
    } finally {
      if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    }
  });

  el('cat-reset-all')?.addEventListener('click', () => {
    if (typeof confirm === 'function' && !confirm('Ponastavim vse cene in odstranim lastne profile na tovarniške vrednosti?')) return;
    resetCatalog();
    syncProfileSelects();
    renderCatalogModal();
    toast('Povrnjen tovarniški cenik profilov');
  });

  try {
    const savedUrl = typeof localStorage !== 'undefined' ? localStorage.getItem('roksal-catalog-url') : '';
    if (savedUrl && el('cat-sync-url')) el('cat-sync-url').value = savedUrl;
  } catch (e) { /* tiho */ }
}
