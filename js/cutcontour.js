// KONTURE RAZREZA (P2-3, vmesni korak)
//
// NAMEN: iz prereza profila + dolžine kosa narediti 2D KONTURO, ki jo CNC
// ali vodni rezalnik dejansko potrebuje. Strojni razrez CSV (js/output.js)
// je seznam kosov (dolžina, kosov, material) — to ni kontura in stroj iz
// njega ne more rezati.
//
// ZAKAJ TO NI G-KODA: G-koda potrebuje podatke o stroju (delovno območje,
// hitrosti, premer orodja, vpenjanje). Brez njih bi bili parametri
// IZMIŠLJENI. Kontura pa je geometrija, ki jo poznamo natanko — in jo vsak
// CAM/CNC sprejme kot DXF ali SVG. To je pošten vmesni korak.
//
// KAJ JE KONTURA KOSA:
//   Kos je prizma: prerez (v ravnini y-z) × dolžina L (po x).
//   Za razrez je zanimiv Tloris kosa v ravnini razreza:
//     - zunanji obris = kontura prereza, raztegnjena po dolžini
//     - luknje = luknje prereza, prav tako raztegnjene
//   Tako dobi žaga/rezkar pot, ki loči kos od palice.
//
// POENOSTAVITEV, KI JE PRAVILNA: za prizmatične kose je kontura razreza
// pravokotnik L × (širina prereza) z luknjami, ki so prav tako pravokotniki
// L × (širina luknje) na svoji višini. Če je prerez poljuben (romb, krog),
// se obris razreza vzame kot ovojnica prereza po celotni dolžini — za
// rezalnik to pomeni, da reže po največjem obsegu, kar je varno (nikoli
// ne odreže premalo).
//
// Omejitev, ki jo je treba povedati uporabniku: to je kontura za 2D razrez
// po dolžini, NE 3D obdelava (utori po dolžini so v prerezu, ne v tlorisu).
import { normalizeSection } from './state.js';
import { polygonArea, orientation } from './triangulate.js';

const EPS = 1e-6;

// ---- prerez -> tlorisna kontura kosa ----
// Vrne { outer: [{x,y}], holes: [[{x,y}]], length, width, area, warnings[] }
// Koordinate so v mm, izhodišče v spodnjem levem kotu kosa.
//
// sections: [{ section, qty, label }] — vsak prerez dobi svojo konturo.
export function cutContour(section, L) {
  const s = normalizeSection(section);
  if (!s) return null;
  if (!(L > 0)) return null;

  const warnings = [];
  const { w, h, holes } = s;

  // Zunanji obris: pravokotnik L × h. Prerez je podan kot (w × h), kjer je
  // w širina po y in h višina po z; pri razrezu po dolžini je pomembna
  // višina prereza h (debelina) in dolžina L.
  const outer = [
    { x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: h }, { x: 0, y: h },
  ];

  // Luknje: vsaka luknja prereza je pravokotnik, raztegnjen po celotni
  // dolžini kosa. x je 0..L, y je višina luknje v prerezu.
  const outHoles = [];
  for (const o of holes) {
    // o.x/o.y sta v koordinatah prereza (0,0 = spodaj levo), o.w/o.h dimenziji
    outHoles.push([
      { x: 0, y: o.y },
      { x: L, y: o.y },
      { x: L, y: o.y + o.h },
      { x: 0, y: o.y + o.h },
    ]);
  }

  // Preverjanje: luknja, ki se dotika roba, ni luknja ampak vbočitev.
  // Preveriti je treba OBE osi:
  //   y (višina) -> utor, odprt na zgornji/spodnji rob
  //   x (širina) -> luknja čez CELO širino prereza razdeli kos na dva dela;
  //                 taka luknja ni luknja in je v konturi ne sme biti, sicer
  //                 bi rezalnik odrezal kos na dvoje.
  // (Prva različica je preverjala samo y - test je to ujel.)
  const notranje = [];
  for (let i = 0; i < outHoles.length; i++) {
    const hl = outHoles[i];
    const y0 = Math.min(hl[0].y, hl[2].y), y1 = Math.max(hl[0].y, hl[2].y);
    const prostY = y0 > EPS && y1 < h - EPS;
    if (!prostY) {
      warnings.push(`Luknja ${i + 1} (y ${y0}–${y1} mm) se dotika roba prereza – pri razrezu je to vbočitev, ne luknja. V konturi je ni.`);
      continue;
    }
    // luknja, ki gre po celi širini prereza, razdeli kos - to ni luknja
    const src = s.holes[i];
    if (src && src.w >= s.w - EPS) {
      warnings.push(`Luknja ${i + 1} (širina ${src.w} mm) gre čez celo širino prereza (${s.w} mm) – to ni luknja, ampak prerez na dva dela. V konturi je ni.`);
      continue;
    }
    notranje.push(hl);
  }

  const bruto = L * h;
  const odvzeto = notranje.reduce((a, hl) => a + Math.abs(polygonArea(hl)), 0);

  return {
    outer: orientation(outer) === 1 ? outer : outer.slice().reverse(),
    holes: notranje.map(hl => (orientation(hl) === -1 ? hl : hl.slice().reverse())),
    length: L,
    height: h,
    width: w,
    area: bruto - odvzeto,
    grossArea: bruto,
    warnings,
    section: s,
  };
}

// ---- konture za vse elemente modela ----
// Vrne [{ elementId, name, profile, contour }] — samo elementi s prerezom.
// Elementi brez prereza (kocke) se preskočijo z razlogom, ne tiho.
export function cutContoursForElements(elements) {
  const out = [];
  const skipped = [];
  for (const e of (elements || [])) {
    if (!e) continue;
    const c = cutContour(e.section, e.L);
    if (c) {
      out.push({
        elementId: e.id || null,
        tag: e.tag || '',
        name: e.name || 'Element',
        profileId: e.profileId || null,
        pieceNo: e.pieceNo || 0,
        L: e.L,
        contour: c,
      });
    } else {
      skipped.push({ name: e.name || 'Element', reason: e.section ? 'neveljaven prerez ali dolžina' : 'brez prereza' });
    }
  }
  return { contours: out, skipped };
}

// ---- združi enake konture (enak prerez + enaka dolžina) v eno postavko ----
// Za CNC je to bistveno: 20 enakih desk = en program, ne 20.
export function groupContours(contours) {
  const map = new Map();
  for (const c of contours) {
    const sec = c.contour.section;
    const holeKey = (sec.holes || []).map(o => `${o.x},${o.y},${o.w},${o.h}`).join(';');
    const key = `${c.L}|${sec.w}|${sec.h}|${holeKey}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        L: c.L,
        section: sec,
        contour: c.contour,
        qty: 0,
        names: new Set(),
        elements: [],
      });
    }
    const g = map.get(key);
    g.qty += 1;
    g.names.add(c.name);
    g.elements.push(c);
  }
  return [...map.values()].map(g => ({ ...g, names: [...g.names] }));
}

// ================= IZVOZ: DXF =================
// Ločena sloja: CUT_OUTER (zunanji obris) in CUT_HOLES (luknje).
// Tako CAM ve, kaj je obris in kaj izrez.
function dxfPair(code, value) {
  return `${code}\n${value}\n`;
}

// rocica entitete (DXF skupina 5) - mora biti edinstvena v datoteki
let _seed = 0x100;
function handseed() {
  _seed += 1;
  return _seed.toString(16).toUpperCase();
}

// zaokrozi na 4 decimalke - manj sumenja, datoteka manjsa
function round4(v) {
  return Math.round(v * 10000) / 10000;
}

export function buildCutDXF(contours, opts = {}) {
  const { title = 'Razrez', offsetY = 50, offsetX = 0 } = opts;
  const now = new Date().toISOString().slice(0, 10);
  let out = '';
  out += dxfPair(0, 'SECTION') + dxfPair(2, 'HEADER');
  out += dxfPair(9, '$ACADVER') + dxfPair(1, 'AC1015');
  out += dxfPair(9, '$INSUNITS') + dxfPair(4, '4');   // 4 = milimetri
  out += dxfPair(9, '$EXTMIN') + dxfPair(10, 0.0) + dxfPair(20, 0.0) + dxfPair(30, 0.0);
  out += dxfPair(9, '$EXTMAX') + dxfPair(10, 50000.0) + dxfPair(20, 50000.0) + dxfPair(30, 0.0);
  out += dxfPair(0, 'ENDSEC');

  // Tabele morajo imeti rocico (5) in podrazred AcDbSymbolTable, sicer
  // ezdxf poroca "Fixed invalid table head handle". Preverjeno z ezdxf 1.4.5.
  out += dxfPair(0, 'SECTION') + dxfPair(2, 'TABLES');
  out += dxfPair(0, 'TABLE') + dxfPair(2, 'LTYPE') + dxfPair(5, '5')
    + dxfPair(100, 'AcDbSymbolTable') + dxfPair(70, 1);
  out += dxfPair(0, 'LTYPE') + dxfPair(5, '14') + dxfPair(100, 'AcDbSymbolTableRecord')
    + dxfPair(100, 'AcDbLinetypeTableRecord')
    + dxfPair(2, 'CONTINUOUS') + dxfPair(70, 0)
    + dxfPair(3, 'Solid line') + dxfPair(72, 65) + dxfPair(73, 0) + dxfPair(40, 0.0);
  out += dxfPair(0, 'ENDTAB');
  out += dxfPair(0, 'TABLE') + dxfPair(2, 'LAYER') + dxfPair(5, '2')
    + dxfPair(100, 'AcDbSymbolTable') + dxfPair(70, 3);
  const layer = (name, color, handle) => dxfPair(0, 'LAYER') + dxfPair(5, handle)
    + dxfPair(100, 'AcDbSymbolTableRecord') + dxfPair(100, 'AcDbLayerTableRecord')
    + dxfPair(2, name) + dxfPair(70, 0) + dxfPair(62, color) + dxfPair(6, 'CONTINUOUS');
  out += layer('CUT_OUTER', 7, '30') + layer('CUT_HOLES', 1, '31') + layer('CUT_LABELS', 2, '32');
  out += dxfPair(0, 'ENDTAB') + dxfPair(0, 'ENDSEC');

  out += dxfPair(0, 'SECTION') + dxfPair(2, 'BLOCKS');
  out += dxfPair(0, 'ENDSEC');
  out += dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES');

  let y = offsetY;
  let maxH = 0;
  for (const c of contours) {
    const ct = c.contour;
    maxH = Math.max(maxH, ct.height);
    // POZOR: DXF entiteta mora imeti podrazred AcDbEntity PRED AcDbPolyline.
    // Brez tega ezdxf (in verjetno tudi drugi CAD) zavrne datoteko z
    // "missing 'AcDbPolyline' subclass in LWPOLYLINE". Preverjeno z ezdxf 1.4.5.
    const poly = (pts, layer, closed = true) => {
      let s = dxfPair(0, 'LWPOLYLINE') + dxfPair(5, handseed()) + dxfPair(100, 'AcDbEntity')
        + dxfPair(8, layer) + dxfPair(100, 'AcDbPolyline')
        + dxfPair(90, pts.length) + dxfPair(70, closed ? 1 : 0) + dxfPair(43, 0.0);
      for (const p of pts) s += dxfPair(10, round4(offsetX + p.x)) + dxfPair(20, round4(y + p.y));
      return s;
    };
    out += poly(ct.outer, 'CUT_OUTER');
    for (const hl of ct.holes) out += poly(hl, 'CUT_HOLES');
    // oznaka kosa nad konturo
    const lbl = `${c.tag || ''} ${c.name || ''}`.trim() || 'kos';
    out += dxfPair(0, 'TEXT') + dxfPair(5, handseed()) + dxfPair(100, 'AcDbEntity')
      + dxfPair(8, 'CUT_LABELS') + dxfPair(100, 'AcDbText')
      + dxfPair(10, round4(offsetX)) + dxfPair(20, round4(y + ct.height + 30)) + dxfPair(30, 0.0)
      + dxfPair(40, Math.min(80, Math.max(20, ct.height * 0.35)))
      + dxfPair(1, lbl.replace(/[\r\n]/g, ' ').slice(0, 200));
    y += ct.height + 120;
  }

  out += dxfPair(0, 'ENDSEC') + dxfPair(0, 'EOF');
  return { text: out, count: contours.length, totalHeight: y, title, date: now };
}

// ================= IZVOZ: SVG =================
// Za vodni rezalnik in za predogled v brskalniku. Ločeni sloji (<g>) za
// obris in luknje, mm enote, viewBox v mm.
export function buildCutSVG(contours, opts = {}) {
  const { gap = 120, pad = 40, label = true } = opts;
  if (!contours.length) {
    return { text: '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm" viewBox="0 0 10 10"></svg>', width: 10, height: 10, count: 0 };
  }
  // postavitev: ena vrsta, kosi drug pod drugim (kot v DXF)
  let y = 0;
  const placed = [];
  let maxW = 0;
  for (const c of contours) {
    placed.push({ c, y });
    maxW = Math.max(maxW, c.contour.length);
    y += c.contour.height + gap;
  }
  const width = maxW + 2 * pad;
  const height = y - gap + 2 * pad;
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const path = (pts, dy) => pts.map((p, i) => `${i ? 'L' : 'M'}${round2(p.x + pad)},${round2(p.y + dy + pad)}`).join(' ') + ' Z';
  const round2 = (v) => Math.round(v * 100) / 100;

  let body = '';
  for (const { c, y: dy } of placed) {
    const ct = c.contour;
    body += `<g id="cut-outer"><path d="${path(ct.outer, dy)}" fill="none" stroke="#111" stroke-width="0.6"/></g>\n`;
    for (const hl of ct.holes) {
      body += `<g id="cut-holes"><path d="${path(hl, dy)}" fill="none" stroke="#c00" stroke-width="0.6"/></g>\n`;
    }
    if (label) {
      const txt = `${c.tag || ''} ${c.name || ''} ${ct.length}×${ct.height}`.trim();
      body += `<g id="cut-labels"><text x="${round2(pad)}" y="${round2(dy + ct.height + pad + 12)}" font-size="10" fill="#555">${esc(txt)}</text></g>\n`;
    }
  }
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${round2(width)}mm" height="${round2(height)}mm" viewBox="0 0 ${round2(width)} ${round2(height)}">\n<title>Razrez</title>\n<rect width="100%" height="100%" fill="#fff"/>\n${body}</svg>`;
  return { text, width, height, count: contours.length };
}

// ================= POVZETEK ZA UPORABNIKA =================
// Pove natanko, kaj je v izvozu in česa NI — brez tihega preskakovanja.
export function cutSummary(groups, skipped = []) {
  const lines = [];
  const kosov = groups.reduce((a, g) => a + g.qty, 0);
  lines.push(`Konture razreza: ${groups.length} različnih kosov, skupaj ${kosov} kosov.`);
  for (const g of groups) {
    const sec = g.section;
    const luknje = (sec.holes || []).length;
    lines.push(`  ${g.qty}× ${g.names[0] || 'kos'}: ${g.L}×${sec.h} mm` +
      (luknje ? `, ${luknje} luknja(e)` : '') +
      `, površina ${Math.round(g.contour.area)} mm²`);
  }
  if (skipped.length) {
    lines.push(`Brez konture (${skipped.length}): ${skipped.slice(0, 5).map(s => `${s.name} (${s.reason})`).join(', ')}${skipped.length > 5 ? ' …' : ''}`);
    lines.push('Ti elementi nimajo prereza v katalogu, zato zanje kontura razreza ni mogoča. Podatkov ne izmišljujemo.');
  }
  return lines.join('\n');
}
