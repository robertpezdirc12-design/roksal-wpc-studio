// Preverjanje prerezov profilov (rocni vnos + kontrola smiselnosti).
// Namen: Roksal ne ve pravih prerezov profilov (dobavitelj jih ni poslal),
// zato jih ne izmisljujemo. Namesto tega damo orodje, ki:
//   1) pokaze, kateri profili imajo prerez in kateri ne,
//   2) za vpisani prerez izracuna ploscino in gostoto,
//   3) pove, ali se prerez in masa (kg/m) ujemata.
// Kontrola je bistvena: ce se ne ujemata, je eden od podatkov napacen in
// tega ni mogoce ugotoviti brez pravega prereza.
import {
  PROFILES, profileById, sectionCheck, sectionArea, normalizeSection, sectionDensityRange,
  loadCatalogOverrides, applyCatalogData, bus,
} from '../js/state.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function toast(msg) {
  const t = el('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3600);
}

// Shrani prerez v cenik enako kot cenik sam (isti zapis v localStorage + applyCatalogData),
// le da ne uvvazamo catalog.js -> prerez.js ostane brez krozne odvisnosti.
function saveSection(pid, section) {
  const store = loadCatalogOverrides() || { overrides: {}, custom: [] };
  if (!store.overrides) store.overrides = {};
  if (!Array.isArray(store.custom)) store.custom = [];
  const cIdx = store.custom.findIndex(c => c.id === pid);
  const patch = { section: section || null };
  if (cIdx >= 0) Object.assign(store.custom[cIdx], patch);
  else store.overrides[pid] = Object.assign({}, store.overrides[pid] || {}, patch);
  applyCatalogData(store, true);
  if (typeof bus !== 'undefined' && bus?.emit) bus.emit('catalog-change');
}

export function sectionAudit() {
  const rows = [];
  for (const p of PROFILES) {
    if (!p.boardWidth && !p.boardThick && !p.section) continue;
    const chk = sectionCheck(p);
    const boxArea = (p.boardWidth || 0) * (p.boardThick || 0) || null;
    rows.push({
      id: p.id,
      name: p.name,
      spec: p.spec || '',
      kgPerM: p.kgPerM ?? null,
      boxArea,
      hasSection: !!normalizeSection(p.section),
      sectionArea: chk ? chk.area : null,
      fillPct: chk ? chk.fillPct : null,
      density: chk ? chk.density : null,
      ok: chk ? chk.ok : null,
      message: chk ? chk.message : null,
      // ce prereza ni: koliksna bi bila gostota, ce bi bil profil POLN?
      solidDensity: (p.kgPerM && boxArea) ? Math.round((p.kgPerM / (boxArea / 1000)) * 100) / 100 : null,
    });
  }
  return rows;
}

export function sectionGaps() {
  return sectionAudit().filter(r => !r.hasSection);
}

export function sectionConflicts() {
  return sectionAudit().filter(r => r.hasSection && r.ok === false);
}

// ---- rocni vnos prereza ----
// "92x45; 53x30 @ 19.5,0"  ->  { w:92, h:45, holes:[{x:19.5,y:0,w:53,h:30}] }
// Podprto: "92x45" (poln), "92x45; 53x30 @ 19.5,0; 20x20 @ 60,10" (luknje)
export function parseSectionText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const parts = raw.split(';').map(s => s.trim()).filter(Boolean);
  const dim = (s) => {
    const m = s.match(/^(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)$/i);
    if (!m) return null;
    return { w: parseFloat(m[1].replace(',', '.')), h: parseFloat(m[2].replace(',', '.')) };
  };
  const outer = dim(parts[0] || '');
  if (!outer) return null;
  const holes = [];
  for (const part of parts.slice(1)) {
    const at = part.split('@');
    const d = dim((at[0] || '').trim());
    if (!d) continue;
    let x = 0, y = 0;
    if (at[1]) {
      const xy = at[1].split(',').map(v => parseFloat(v.trim().replace(',', '.')));
      if (xy.length >= 2 && isFinite(xy[0]) && isFinite(xy[1])) { x = xy[0]; y = xy[1]; }
      else x = (outer.w - d.w) / 2;   // brez koordinat = centrirano
    } else {
      x = (outer.w - d.w) / 2;
    }
    holes.push({ x, y, w: d.w, h: d.h });
  }
  return normalizeSection({ w: outer.w, h: outer.h, holes });
}

export function sectionToText(sec) {
  const s = normalizeSection(sec);
  if (!s) return '';
  const head = `${s.w}x${s.h}`;
  if (!s.holes.length) return head;
  return [head, ...s.holes.map(o => `${o.w}x${o.h} @ ${o.x},${o.y}`)].join('; ');
}

// ---- UI ----
export function renderSectionCheck(hostId = 'pregled-prerezov') {
  const host = el(hostId);
  if (!host) return;
  const rows = sectionAudit();
  const gaps = rows.filter(r => !r.hasSection);
  const conflicts = rows.filter(r => r.hasSection && r.ok === false);
  const good = rows.filter(r => r.hasSection && r.ok === true);

  let html = `<div class="section-check">
  <p class="hint">Prerez ni vir mase — masa je vedno <code>kg/m</code> iz cenika. Prerez sluzi za 3D
  in za <b>kontrolo smiselnosti</b>: ce ploscina prereza in masa nista skladni, je eden od podatkov napacen.
  WPC ima gostoto priblizno ${sectionDensityRange.typ} kg/dm3 (obmocje ${sectionDensityRange.min}–${sectionDensityRange.max}).</p>
  <p><b>${good.length}</b> profilov ima skladen prerez · <b>${gaps.length}</b> brez prereza · <b>${conflicts.length}</b> s prerezom, ki se ne ujema z maso.</p>
  <table class="tbl"><thead><tr>
    <th>Profil</th><th>Prerez</th><th>Masa</th><th>A obrobe</th><th>A prereza</th><th>Zapolnitev</th><th>Gostota</th><th>Stanje</th>
  </tr></thead><tbody>`;

  for (const r of rows) {
    const state = r.hasSection
      ? (r.ok === true ? '<span class="pill ok">ujema se</span>'
        : r.ok === false ? '<span class="pill bad">ne ujema</span>'
          : '<span class="pill">ni mase</span>')
      : (r.solidDensity != null
        ? `<span class="pill warn">brez prereza</span> <span class="muted">(polna = ${r.solidDensity} kg/dm3)</span>`
        : '<span class="pill warn">brez prereza</span>');
    html += `<tr>
      <td>${esc(r.name)}<div class="muted"><code>${esc(r.id)}</code></div></td>
      <td><input type="text" class="sec-input" data-pid="${esc(r.id)}" value="${esc(sectionToText(profileById(r.id)?.section))}"
        placeholder="npr. 92x45; 53x30 @ 19.5,0" aria-label="Oblika prereza ${esc(r.name)}"
        title="obroba SxV ; luknje SxV @ x,y – prazno = ni podatka" style="width:150px;box-sizing:border-box;font-size:11px;padding:2px 4px"></td>
      <td>${r.kgPerM != null ? r.kgPerM + ' kg/m' : '—'}</td>
      <td>${r.boxArea ? r.boxArea + ' mm²' : '—'}</td>
      <td>${r.sectionArea != null ? r.sectionArea + ' mm²' : '—'}</td>
      <td>${r.fillPct != null ? r.fillPct + ' %' : '—'}</td>
      <td>${r.density != null ? r.density + ' kg/dm³' : '—'}</td>
      <td>${state}</td>
    </tr>`;
  }
  html += `</tbody></table>`;

  if (conflicts.length) {
    html += `<div class="warn-box"><b>Prerezi, ki se ne ujemajo z maso:</b><ul>`;
    for (const c of conflicts) html += `<li><b>${esc(c.name)}</b> — ${esc(c.message)}</li>`;
    html += `</ul></div>`;
  }
  if (gaps.length) {
    html += `<div class="hint-box"><b>Profili brez vpisanega prereza (${gaps.length}):</b>
    <p>Za te profile Roksal nima podatka o obliki prereza. 3D jih prikaze kot skatlo, kar je
    <b>priblizek</b>, ne meritve. Ce zelis, vpisi prerez rocno spodaj — kontrola takoj pove, ali je smiseln.</p></div>`;
  }
  html += `<p class="muted">Ta pregled ne spremeni nobenega podatka. Vpis prereza je viden v
  <a href="#knjiznica">Knjiznici materialov</a>.</p></div>`;
  host.innerHTML = html;
}

export function initSectionTools(hostId = 'pregled-prerezov') {
  const host = el(hostId);
  if (!host) return;
  renderSectionCheck(hostId);
  // Rocni vnos: vsak profil brez podatka dobi svoje polje. Prazen vnos zbrisе prerez,
  // neveljaven vnos javi napako in pusti obstojece stanje – nikoli ne ugiba.
  if (host.dataset.secWired === '1') return;
  host.dataset.secWired = '1';
  host.addEventListener('change', (ev) => {
    const input = ev.target.closest('.sec-input');
    if (!input) return;
    const pid = input.dataset.pid;
    const raw = String(input.value || '').trim();
    let section = null;
    if (raw) {
      section = parseSectionText(raw);
      if (!section) {
        toast(`Zapis ni razumljiv: "${raw}". Uporabite npr. 92x45; 53x30 @ 19.5,0`);
        renderSectionCheck(hostId);
        return;
      }
    }
    saveSection(pid, section);
    const chk = sectionCheck(profileById(pid));
    if (!raw) toast('Prerez odstranjen – profil se prikaze kot skatla (priblizek).');
    else if (chk?.ok === true) toast(`Prerez shranjen – ujema se z maso (${chk.density} kg/dm3).`);
    else if (chk?.ok === false) toast(`Prerez shranjen – NE ujema se z maso: ${chk.message}`);
    else toast('Prerez shranjen. Masa ni znana, zato kontrole ni mogoce narediti.');
    renderSectionCheck(hostId);
  });
}
