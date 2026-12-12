// Skupna karta parametrov generatorjev ↔ obrazci.
// Uporabljajo jo predloge, variante in vodeni koraki – en vir za polnjenje
// in branje obrazcev, da 3D, risbe in kosovnica ostanejo usklajeni.
import { paramsFromForm as readFence } from './wpcfence.js';
import { deckParamsFromForm as readDeck } from './deck.js';
import { stairsParamsFromForm as readStairs } from './stairs.js';
import { facadeParamsFromForm as readFacade } from './facade.js';

export const GEN_FORMS = {
  wpcfence: {
    title: 'WPC ograja', sub: 'fence', btn: 'wf-generate', icon: '④',
    read: readFence,
    fields: {
      name: { id: 'wf-name' },
      segments: { id: 'wf-segments', type: 'segments' },
      height: { id: 'wf-height' },
      baseHeight: { id: 'wf-base-height' },
      postSpacingMax: { id: 'wf-post-spacing' },
      existingPosts: { id: 'wf-existing-posts', type: 'check' },
      postProfile: { id: 'wf-post-profile' },
      mount: { id: 'wf-mount' },
      substrate: { id: 'wf-substrate' },
      boardDir: { id: 'wf-dir' },
      boardProfile: { id: 'wf-board' },
      wpcColor: { id: 'wf-color' },
      gap: { id: 'wf-gap' },
      carriers: { id: 'wf-carriers', type: 'check' },
      carrierCount: { id: 'wf-carrier-count' },
      handrail: { id: 'wf-handrail', type: 'check' },
      handrailHeight: { id: 'wf-handrail-height' },
      handrailPos: { id: 'wf-handrail-pos' },
      handrailProfile: { id: 'wf-handrail-profile' },
      gates: { id: 'wf-gates', type: 'gates' },
      branches: { id: 'wf-branches', type: 'branches' },
      finishProfiles: { id: 'wf-finish', type: 'check' },
      cornerElements: { id: 'wf-corner-el', type: 'check' },
    },
  },
  deck: {
    title: 'Terasa', sub: 'deck', btn: 'd-generate', icon: '②',
    read: readDeck,
    fields: {
      name: { id: 'd-name' },
      length: { id: 'd-l' },
      width: { id: 'd-w' },
      boardDir: { id: 'd-board-dir' },
      boardProfile: { id: 'd-board-profile' },
      wpcColor: { id: 'd-color' },
      gap: { id: 'd-gap' },
      stock: { id: 'd-stock' },
      wallGap: { id: 'd-wallgap' },
      joistProfile: { id: 'd-joist-profile' },
      joistSpacing: { id: 'd-joist-spacing' },
      supportSpacing: { id: 'd-support-spacing' },
      height: { id: 'd-height' },
      heightMax: { id: 'd-hmax' },
      fascia: { id: 'd-fascia', type: 'check' },
      slopePct: { id: 'd-slope' },
      slopeDir: { id: 'd-slope-dir' },
      mode: { id: 'd-shape' },
      poly: { id: 'd-poly', type: 'poly' },
      obstacles: { id: 'd-obstacles', type: 'obstacles' },
    },
  },
  stairs: {
    title: 'Stopnice', sub: 'stairs', btn: 's-generate', icon: '①',
    read: readStairs,
    fields: {
      name: { id: 's-name' },
      totalHeight: { id: 's-h' },
      availableLength: { id: 's-len' },
      width: { id: 's-w' },
      turn: { id: 's-turn' },
      landing: { id: 's-landing', type: 'check' },
      slope: { id: 's-slope' },
      openingL: { id: 's-opening' },
      floorThickness: { id: 's-floor' },
      wallOffset: { id: 's-wall' },
      startX: { id: 's-startx' },
      startY: { id: 's-starty' },
      handrail: { id: 's-rail', type: 'check' },
      handrailSides: { id: 's-rail-sides' },
      treadMode: { id: 's-tread' },
      boardProfile: { id: 's-board' },
      gap: { id: 's-gap' },
      overhang: { id: 's-overhang' },
    },
  },
  facade: {
    title: 'Fasada', sub: 'facade', btn: 'fa-generate', icon: '③',
    read: readFacade,
    fields: {
      name: { id: 'fa-name' },
      length: { id: 'fa-len' },
      height: { id: 'fa-h' },
      zoneWidth: { id: 'fa-zone' },
      boardDir: { id: 'fa-dir' },
      boardProfile: { id: 'fa-board' },
      wpcColor: { id: 'fa-color' },
      gap: { id: 'fa-gap' },
      battenProfile: { id: 'fa-batten' },
      battenSpacing: { id: 'fa-batten-spacing' },
      counter: { id: 'fa-counter', type: 'check' },
      counterProfile: { id: 'fa-counter-profile' },
      counterSpacing: { id: 'fa-counter-spacing' },
      vent: { id: 'fa-vent' },
      substrate: { id: 'fa-substrate' },
      anchorSpacing: { id: 'fa-anchor-spacing' },
      corner: { id: 'fa-corner', type: 'check' },
      cornerReturn: { id: 'fa-corner-return' },
      starter: { id: 'fa-starter', type: 'check' },
      finish: { id: 'fa-finish', type: 'check' },
      mesh: { id: 'fa-mesh', type: 'check' },
      openings: { id: 'fa-openings', type: 'boxesType' },
      obstacles: { id: 'fa-obstacles', type: 'boxes' },
    },
  },
};

// ---- serializacija kompleksnih polj v besedilo obrazca ----
export function serializeField(type, v) {
  if (v == null) return '';
  switch (type) {
    case 'segments': return (v || []).map(s => [s.length, s.angle ?? 0, s.slope ?? 0, s.mode || 'follow'].join(',')).join('\n');
    case 'gates': return (v || []).map(g => [(g.segment ?? 0) + 1, g.pos, g.width, g.type || 'walk'].join(',')).join('\n');
    case 'branches': return (v || []).map(b => [b.atSegment ?? b.segment ?? 1, b.atPos ?? b.pos ?? 0, b.length ?? 0, b.angle ?? 90, b.slope ?? 0, b.mode || 'follow'].join(',')).join('\n');
    case 'poly': return (v || []).map(p => `${p.x},${p.y}`).join('\n');
    case 'obstacles': return (v || []).map(o => [o.x, o.y, o.w, o.h, o.label || ''].join(',')).join('\n');
    case 'boxesType': return (v || []).map(o => [o.x, o.y, o.w, o.h, o.type || o.label || 'okno'].join(',')).join('\n');
    case 'boxes': return (v || []).map(o => [o.x, o.y, o.w, o.h, o.label || ''].join(',')).join('\n');
    default: return String(v);
  }
}

// ---- polnjenje obrazca iz parametrov (sproži osvežitev predogleda) ----
export function applyParamsToForm(kind, params) {
  const spec = GEN_FORMS[kind];
  if (!spec || !params) return false;
  const ev = () => new window.Event('change', { bubbles: true });
  for (const [key, f] of Object.entries(spec.fields)) {
    if (params[key] === undefined) continue;
    const inp = typeof document !== 'undefined' ? document.getElementById(f.id) : null;
    if (!inp) continue;
    if (f.type === 'check') {
      inp.checked = !!params[key];
    } else {
      inp.value = serializeField(f.type, params[key]);
    }
    try { inp.dispatchEvent(ev()); } catch (e) { /* v headless okolju brez window */ }
  }
  return true;
}

// ---- branje parametrov iz obrazca (prek izvoženih funkcij generatorjev) ----
export function readFormParams(kind) {
  const spec = GEN_FORMS[kind];
  return spec && spec.read ? spec.read() : null;
}

// ---- regenerator prek obrazca (enoten tok: obrazec → generator → model) ----
export function generateFromForm(kind) {
  const spec = GEN_FORMS[kind];
  if (!spec || typeof document === 'undefined') return false;
  document.getElementById(spec.btn)?.click();
  return true;
}
