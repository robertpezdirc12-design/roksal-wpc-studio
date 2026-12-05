// Knjižnica standardnih simbolov za tehnične risbe:
//   • varjenje – kotni/zvarni spoj (po ISO 2553: trikotnik pod referenčno črto = stran puščice)
//   • hrapavost površine (ISO 1302: kljukica z vrednostjo Ra)
//   • sidranje / vijak / naklon / opomba s kazalko
// Simboli so sestavljeni iz obstoječih primitivov (črta, poly, krog, besedilo),
// zato se pravilno izrišejo VSAKOD: risalnik, SVG, DXF, PDF – brez novih izpisov.
import { addEntities, activeView } from './state.js';
import { uid } from './geometry.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

export const SYMBOLS = [
  { id: 'weld-fillet', name: 'Varjenje – kotni spoj', desc: 'kotni var, ISO 2553' },
  { id: 'weld-butt', name: 'Varjenje – zvarni spoj', desc: 'zvarni spoj, ISO 2553' },
  { id: 'surface', name: 'Hrapavost površine', desc: 'Ra vrednost, ISO 1302' },
  { id: 'anchor', name: 'Sidro v podlago', desc: 'sidranje / temelj' },
  { id: 'bolt', name: 'Vijak / pritrditev', desc: 'pritrdilno sredstvo' },
  { id: 'slope', name: 'Naklon', desc: 'odstotek naklona' },
  { id: 'note', name: 'Opomba s kazalko', desc: 'besedilo z kazalko' },
];

const L = (a, b, layer, meta) => ({ type: 'line', pts: [a, b], layer, meta });
const T = (p, text, size, layer, meta) => ({ type: 'text', pts: [p], text, height: size, layer, meta });
const POLY = (pts, layer, meta, fill) => ({ type: 'poly', pts, layer, meta, fill });

// vrne entitete simbola; (x, y) je sidrišče (puščica/kazalka)
export function symbolEntities(id, x, y, opts = {}) {
  const layer = opts.layer || 'l-oznake';
  const meta = { role: 'symbol', sym: id, ...(opts.genKey ? { genKey: opts.genKey } : {}) };
  const mkId = () => uid('e');
  const withIds = (list) => list.map(e => ({ ...e, id: mkId(), meta: { ...meta, ...(e.meta || {}) } }));
  switch (id) {
    case 'weld-fillet': {
      // referenčna črta + puščica + poln trikotnik pod črto (stran puščice)
      return withIds([
        L({ x, y }, { x: x + 230, y }, layer, {}),
        L({ x: x - 110, y: y - 75 }, { x, y }, layer, {}),
        L({ x: x - 110, y: y - 75 }, { x: x - 85, y: y - 55 }, layer, {}),
        L({ x: x - 110, y: y - 75 }, { x: x - 88, y: y - 78 }, layer, {}),
        POLY([{ x: x + 130, y }, { x: x + 185, y }, { x: x + 130, y: y + 55 }], layer, {}, '#111827'),
        T({ x: x + 108, y: y + 42 }, opts.size || '5', 95, layer, {}),
      ]);
    }
    case 'weld-butt': {
      return withIds([
        L({ x, y }, { x: x + 230, y }, layer, {}),
        L({ x: x - 110, y: y - 75 }, { x, y }, layer, {}),
        L({ x: x + 115, y }, { x: x + 145, y: y + 48 }, layer, {}),
        L({ x: x + 145, y: y + 48 }, { x: x + 175, y }, layer, {}),
        T({ x: x + 92, y: y + 42 }, opts.size || '8', 95, layer, {}),
      ]);
    }
    case 'surface': {
      return withIds([
        L({ x, y: y + 55 }, { x: x + 18, y: y + 30 }, layer, {}),
        L({ x: x + 18, y: y + 30 }, { x: x + 62, y: y - 55 }, layer, {}),
        L({ x: x + 62, y: y - 55 }, { x: x + 200, y: y - 55 }, layer, {}),
        T({ x: x + 70, y: y - 85 }, opts.size || 'Ra 3,2', 95, layer, {}),
      ]);
    }
    case 'anchor': {
      return withIds([
        L({ x, y }, { x, y: y - 150 }, layer, {}),
        POLY([{ x: x - 65, y }, { x: x + 65, y }, { x: x + 65, y: y + 14 }, { x: x - 65, y: y + 14 }], layer, {}, '#111827'),
        L({ x, y: y - 150 }, { x: x + 55, y: y - 125 }, layer, {}),
        T({ x: x + 78, y: y - 60 }, opts.size || 'sidro M8', 95, layer, {}),
      ]);
    }
    case 'bolt': {
      return withIds([
        { type: 'circle', pts: [{ x, y: y - 55 }], r: 30, layer, meta: {} },
        L({ x, y: y - 25 }, { x, y: y + 55 }, layer, {}),
        POLY([{ x: x - 26, y: y + 55 }, { x: x + 26, y: y + 55 }, { x: x + 26, y: y + 72 }, { x: x - 26, y: y + 72 }], layer, {}, '#111827'),
        T({ x: x + 40, y: y - 45 }, opts.size || 'M8', 95, layer, {}),
      ]);
    }
    case 'slope': {
      return withIds([
        L({ x, y }, { x: x + 175, y }, layer, {}),
        L({ x: x + 175, y }, { x: x + 175, y: y - 95 }, layer, {}),
        L({ x, y }, { x: x + 175, y: y - 95 }, layer, {}),
        T({ x: x + 12, y: y - 38 }, opts.size || 'i = 1,5 %', 95, layer, {}),
      ]);
    }
    default: {
      // opomba s kazalko (kazalka pod kotom > 30°, pika znotraj)
      return withIds([
        T({ x: x + 20, y: y - 130 }, opts.size || 'opomba', 110, layer, {}),
        L({ x: x + 12, y: y - 110 }, { x: x - 75, y: y + 55 }, layer, {}),
        { type: 'circle', pts: [{ x: x - 75, y: y + 55 }], r: 9, layer, meta: {}, fill: '#111827' },
      ]);
    }
  }
}

// postavitev simbola v aktivni pogled (izbirnik v risalniku)
let pending = null;
export function initSymbols() {
  const host = el('sym-list');
  if (!host) return;
  host.innerHTML = SYMBOLS.map(s =>
    `<button class="btn small sym-btn" data-sym="${s.id}" title="${s.desc} – kliknite nato na risbo">${s.name}</button>`).join('')
    + '<p class="hint">Kliknite simbol, nato kliknite na mesto v risbi. Simboli so standardni (ISO 2553 varjenje, ISO 1302 hrapavost) in se izpišejo tudi v PDF/DXF.</p>';
  host.querySelectorAll('[data-sym]').forEach(b => b.addEventListener('click', () => {
    pending = b.dataset.sym;
    host.querySelectorAll('.sym-btn').forEach(x => x.classList.toggle('active', x === b));
    const hint = el('st-hint');
    if (hint) hint.textContent = 'Simbol: kliknite na risbo za postavitev (Esc za preklic)';
  }));
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { pending = null; host.querySelectorAll('.sym-btn').forEach(x => x.classList.remove('active')); }
  });
  el('cad-canvas')?.addEventListener('click', (ev) => {
    if (!pending) return;
    import('./editor.js').then(({ screenToWorld }) => {
      const rect = ev.target.getBoundingClientRect();
      const w = screenToWorld({ x: ev.clientX - rect.left, y: ev.clientY - rect.top });
      const ents = symbolEntities(pending, w.x, w.y);
      addEntities(ents, null);
      const hint = el('st-hint');
      if (hint) hint.textContent = 'Simbol postavljen – postavite še enega ali izberite orodje';
      pending = null;
      host.querySelectorAll('.sym-btn').forEach(x => x.classList.remove('active'));
    });
  });
}
