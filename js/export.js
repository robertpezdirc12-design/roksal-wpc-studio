// Izvoz in uvoz: PDF (tisk), SVG, DXF, STEP (površinski FACETED), STL, 3MF.
// Uvoz: DXF (LINE, CIRCLE, ARC, TEXT, LWPOLYLINE), STEP (POLY_LOOP površine).
// Geometrija je v MM (glavna proizvodna enota).
import { uid, round } from './geometry.js';
import { state, activeView, addEntities, commit, normalizeSection } from './state.js';
import { MATERIALS } from './model3d.js';
import { prismMeshFromSection } from './prism3d.js';
import { cutContoursForElements, groupContours, buildCutDXF, buildCutSVG, cutSummary } from './cutcontour.js';
import { computeBOM, computeCut } from './output.js';
import { computeOffer } from './pisarna.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const dl = (name, content, mime = 'text/plain') => {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return; // brezglavo okolje
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

// ================= DXF (izvoz 2D) =================
// Izvoz je skladen z DXF R2000 (AC1015) in preverjen z zunanjim bralnikom
// (ezdxf, MIT): biti mora berljiv v CAD-u, ki ni Roksal.
// Kljucno: vsaka entiteta mora imeti subclass markerje (100). Brez njih
// bralniki zavrnejo datoteko z "missing 'AcDbPolyline' subclass".
function dxfPair(code, value) { return `${code}\n${value}\n`; }

// Roksalovi sloji: interni 'l-stebri' -> DXF 'L-STEBRI'.
const DXF_LAYER_NAMES = {
  'l-stebri': 'L-STEBRI', 'l-deske': 'L-DESKE', 'l-letve': 'L-LETVE',
  'l-konstr': 'L-KONSTR', 'l-podkon': 'L-PODKON', 'l-izrezi': 'L-IZREZI',
  'l-pritrditev': 'L-PRITRDITEV', 'l-kote': 'L-KOTE', 'l-oznake': 'L-OZNAKE',
  'l-objekt': 'L-OBJEKT', 'l-tla': 'L-TLA', 'l-foto': 'L-FOTO',
};
function dxfLayer(name) {
  const key = String(name || '').toLowerCase();
  if (DXF_LAYER_NAMES[key]) return DXF_LAYER_NAMES[key];
  return (String(name || '0').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().slice(0, 31)) || '0';
}

// DXF R2000 je enobajtni format. Ce vanj zapisemo UTF-8, bralniki (ki privzeto
// berejo cp1252) prikazejo 'Å¡' namesto 's'. Zato sumnike preslikamo v ASCII:
// risba je delovni dokument in mora biti berljiva v vsakem CAD-u in CNC.
const DXF_ASCII = { 'č': 'c', 'Č': 'C', 'š': 's', 'Š': 'S', 'ž': 'z', 'Ž': 'Z',
  'ć': 'c', 'Ć': 'C', 'đ': 'd', 'Đ': 'D', '·': '-', '—': '-', '–': '-',
  '≥': '>=', '≤': '<=', '±': '+/-', '×': 'x', '°': 'deg', '≈': '~' };
function dxfText(s) {
  return String(s ?? '').replace(/[^\x20-\x7E]/g, (ch) => (DXF_ASCII[ch] !== undefined ? DXF_ASCII[ch] : '?'));
}

function dxfHeader(extMin, extMax) {
  const num = (v) => (Number.isFinite(v) ? round(v, 4) : 0);
  return dxfPair(0, 'SECTION') + dxfPair(2, 'HEADER')
    + dxfPair(9, '$ACADVER') + dxfPair(1, 'AC1015')      // R2000: LWPOLYLINE je vgrajen
    + dxfPair(9, '$INSUNITS') + dxfPair(70, 4)            // 4 = milimetri
    + dxfPair(9, '$MEASUREMENT') + dxfPair(70, 1)         // 1 = metrično
    + dxfPair(9, '$LUNITS') + dxfPair(70, 2)              // decimalno
    + dxfPair(9, '$LUPREC') + dxfPair(70, 2)
    + dxfPair(9, '$DWGCODEPAGE') + dxfPair(3, 'ANSI_1252')   // vsebina je ASCII, zato varno
    + dxfPair(9, '$EXTMIN') + dxfPair(10, num(extMin.x)) + dxfPair(20, num(extMin.y)) + dxfPair(30, 0)
    + dxfPair(9, '$EXTMAX') + dxfPair(10, num(extMax.x)) + dxfPair(20, num(extMax.y)) + dxfPair(30, 0)
    + dxfPair(0, 'ENDSEC');
}

function dxfTables(handseed, layerNames) {
  // LTYPE: CONTINUOUS mora obstajati, ker se LAYER nanj sklicuje.
  let t = dxfPair(0, 'SECTION') + dxfPair(2, 'TABLES');
  t += dxfPair(0, 'TABLE') + dxfPair(2, 'LTYPE') + dxfPair(5, 5) + dxfPair(100, 'AcDbSymbolTable')
    + dxfPair(70, 1)
    + dxfPair(0, 'LTYPE') + dxfPair(5, 14) + dxfPair(100, 'AcDbSymbolTableRecord')
    + dxfPair(100, 'AcDbLinetypeTableRecord') + dxfPair(2, 'CONTINUOUS') + dxfPair(70, 0)
    + dxfPair(3, 'Solid line') + dxfPair(72, 65) + dxfPair(73, 0) + dxfPair(40, 0.0)
    + dxfPair(0, 'ENDTAB');
  // LAYER: sloji, ki jih entitete res uporabljajo (+ sloj 0).
  const names = ['0', ...layerNames];
  t += dxfPair(0, 'TABLE') + dxfPair(2, 'LAYER') + dxfPair(5, 2) + dxfPair(100, 'AcDbSymbolTable')
    + dxfPair(70, names.length);
  for (const name of names) {
    t += dxfPair(0, 'LAYER') + dxfPair(5, handseed())
      + dxfPair(100, 'AcDbSymbolTableRecord') + dxfPair(100, 'AcDbLayerTableRecord')
      + dxfPair(2, name) + dxfPair(70, 0) + dxfPair(62, 7) + dxfPair(6, 'CONTINUOUS');
  }
  t += dxfPair(0, 'ENDTAB');
  // STYLE: obvezen za TEXT entitete.
  t += dxfPair(0, 'TABLE') + dxfPair(2, 'STYLE') + dxfPair(5, 3) + dxfPair(100, 'AcDbSymbolTable')
    + dxfPair(70, 1)
    + dxfPair(0, 'STYLE') + dxfPair(5, 11) + dxfPair(100, 'AcDbSymbolTableRecord')
    + dxfPair(100, 'AcDbTextStyleTableRecord') + dxfPair(2, 'STANDARD') + dxfPair(70, 0)
    + dxfPair(40, 0.0) + dxfPair(41, 1.0) + dxfPair(50, 0.0) + dxfPair(71, 0) + dxfPair(42, 2.5)
    + dxfPair(3, 'txt') + dxfPair(4, '')
    + dxfPair(0, 'ENDTAB');
  return t + dxfPair(0, 'ENDSEC');
}

// BLOCKS s *Model_Space in *Paper_Space (DXF jih pricakuje).
function dxfBlocks(handseed) {
  let b = dxfPair(0, 'SECTION') + dxfPair(2, 'BLOCKS');
  for (const [name, isPaper] of [['*Model_Space', false], ['*Paper_Space', true]]) {
    b += dxfPair(0, 'BLOCK') + dxfPair(5, handseed())
      + dxfPair(100, 'AcDbEntity') + (isPaper ? dxfPair(67, 1) : '')
      + dxfPair(8, '0') + dxfPair(100, 'AcDbBlockBegin')
      + dxfPair(2, name) + dxfPair(70, 0)
      + dxfPair(10, 0.0) + dxfPair(20, 0.0) + dxfPair(30, 0.0)
      + dxfPair(3, name) + dxfPair(1, '')
      + dxfPair(0, 'ENDBLK') + dxfPair(5, handseed())
      + dxfPair(100, 'AcDbEntity') + (isPaper ? dxfPair(67, 1) : '')
      + dxfPair(8, '0') + dxfPair(100, 'AcDbBlockEnd');
  }
  return b + dxfPair(0, 'ENDSEC');
}

export function exportDXF(viewId = null, download = true) {
  const views = viewId ? [state.views.find(v => v.id === viewId)] : state.views;

  // 1. prehod: zberi sloje in obseg risbe (za $EXTMIN/$EXTMAX)
  const layerSet = new Set();
  const ext = { minx: Infinity, miny: Infinity, maxx: -Infinity, maxy: -Infinity };
  const see = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < ext.minx) ext.minx = x; if (x > ext.maxx) ext.maxx = x;
    if (y < ext.miny) ext.miny = y; if (y > ext.maxy) ext.maxy = y;
  };
  for (const v of views) {
    if (!v) continue;
    for (const e of v.entities) {
      layerSet.add(dxfLayer(e.layer));
      if (e.type === 'line') { see(-e.pts[0].y === 0 ? e.pts[0].x : e.pts[0].x, -e.pts[0].y); see(e.pts[1].x, -e.pts[1].y); }
      else if (e.type === 'circle' || e.type === 'text') { see(e.pts[0].x, -e.pts[0].y); }
      else if (e.type === 'arc') { see(e.pts[0].x, -e.pts[0].y); see(e.pts[1].x, -e.pts[1].y); }
      else if (e.type === 'poly' || e.type === 'rect') { for (const p of e.pts) see(p.x, -p.y); }
    }
  }
  const extMin = Number.isFinite(ext.minx) ? { x: ext.minx, y: ext.miny } : { x: 0, y: 0 };
  const extMax = Number.isFinite(ext.maxx) ? { x: ext.maxx, y: ext.maxy } : { x: 0, y: 0 };

  // 2. prehod: entitete
  const layerNames = [...layerSet].filter(n => n !== '0');
  // En sam, monotono narascajoc stevec. Podvojeni handleji so napaka v DXF.
  let handle = 0x100;
  const handseed = (fixed) => {
    if (fixed !== undefined) { handle = Math.max(handle, fixed + 1); return fixed.toString(16).toUpperCase(); }
    return (handle++).toString(16).toUpperCase();
  };

  let out = dxfHeader(extMin, extMax) + dxfTables(handseed, layerNames) + dxfBlocks(handseed);
  out += dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES');

  for (const v of views) {
    if (!v) continue;
    for (const e of v.entities) {
      const layer = dxfLayer(e.layer);
      const ent = () => dxfPair(5, handseed()) + dxfPair(100, 'AcDbEntity') + dxfPair(8, layer);
      if (e.type === 'line') {
        out += dxfPair(0, 'LINE') + ent() + dxfPair(100, 'AcDbLine')
          + dxfPair(10, e.pts[0].x) + dxfPair(20, -e.pts[0].y) + dxfPair(30, 0.0)
          + dxfPair(11, e.pts[1].x) + dxfPair(21, -e.pts[1].y) + dxfPair(31, 0.0);
      } else if (e.type === 'circle') {
        out += dxfPair(0, 'CIRCLE') + ent() + dxfPair(100, 'AcDbCircle')
          + dxfPair(10, e.pts[0].x) + dxfPair(20, -e.pts[0].y) + dxfPair(30, 0.0)
          + dxfPair(40, e.r);
      } else if (e.type === 'arc') {
        const g = circleFrom3(e.pts);
        if (g) {
          out += dxfPair(0, 'ARC') + ent() + dxfPair(100, 'AcDbCircle')
            + dxfPair(10, g.c.x) + dxfPair(20, -g.c.y) + dxfPair(30, 0.0) + dxfPair(40, g.r)
            + dxfPair(100, 'AcDbArc') + dxfPair(50, g.a0) + dxfPair(51, g.a1);
        }
      } else if (e.type === 'text') {
        out += dxfPair(0, 'TEXT') + ent() + dxfPair(100, 'AcDbText')
          + dxfPair(10, e.pts[0].x) + dxfPair(20, -e.pts[0].y) + dxfPair(30, 0.0)
          + dxfPair(40, e.height || 150) + dxfPair(1, dxfText(e.text))
          + dxfPair(7, 'STANDARD')
          + dxfPair(100, 'AcDbText');
      } else if (e.type === 'poly' || e.type === 'rect') {
        const pts = e.type === 'rect'
          ? [e.pts[0], { x: e.pts[1].x, y: e.pts[0].y }, e.pts[1], { x: e.pts[0].x, y: e.pts[1].y }]
          : e.pts;
        out += dxfPair(0, 'LWPOLYLINE') + ent() + dxfPair(100, 'AcDbPolyline')
          + dxfPair(90, pts.length) + dxfPair(70, e.closed || e.type === 'rect' ? 1 : 0)
          + dxfPair(43, 0.0);
        for (const p of pts) out += dxfPair(10, p.x) + dxfPair(20, -p.y);
      }
    }
  }
  out += dxfPair(0, 'ENDSEC') + dxfPair(0, 'EOF');
  if (download) dl(`risbe-${state.project.number || 'projekt'}.dxf`, out, 'application/dxf');
  return out;
}

// ================= DXF (uvoz) =================
export function parseDXF(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);
  const ents = [];
  const KNOWN = ['LINE', 'CIRCLE', 'ARC', 'TEXT', 'LWPOLYLINE', 'POLYLINE'];
  let cur = null;
  let section = null;        // 'ENTITIES' | 'BLOCKS' | 'HEADER' | ...
  let wantSectionName = false;
  for (const [codeS, value] of pairs) {
    const code = parseInt(codeS, 10);
    if (code === 0) {
      const t = value.trim().toUpperCase();
      if (cur) { ents.push(cur); cur = null; }
      if (t === 'SECTION') { wantSectionName = true; continue; }
      if (t === 'ENDSEC') { section = null; continue; }
      if (t === 'EOF') break;
      // Entitete beremo SAMO iz sekcije ENTITIES. Vsebina BLOCKS so definicije
      // blokov (puscice, simboli) velikosti ~1 enote, ne risba. Ce datoteka nima
      // nobene sekcije (rocno sestavljen DXF), ostane section === null in beremo.
      const inEntities = section === 'ENTITIES' || section === null;
      cur = (inEntities && KNOWN.includes(t)) ? { type: t, data: {} } : null;
    } else if (wantSectionName && code === 2) {
      section = value.trim().toUpperCase();
      wantSectionName = false;
    } else if (cur) {
      if (!cur.data[code]) cur.data[code] = [];
      cur.data[code].push(value);
    }
  }
  if (cur) ents.push(cur);
  const out = [];
  const num = (d, c, i = 0) => parseFloat((d[c] || [])[i]);
  for (const e of ents) {
    const d = e.data;
    const layer = ((d[8] || [])[0] || 'l-objekt');
    if (e.type === 'LINE') {
      out.push({ type: 'line', pts: [{ x: num(d, 10), y: -num(d, 20) }, { x: num(d, 11), y: -num(d, 21) }], layer });
    } else if (e.type === 'CIRCLE') {
      out.push({ type: 'circle', pts: [{ x: num(d, 10), y: -num(d, 20) }], r: num(d, 40), layer });
    } else if (e.type === 'ARC') {
      const cx = num(d, 10), cy = -num(d, 20), r = num(d, 40);
      const a0 = num(d, 50) * Math.PI / 180, a1 = num(d, 51) * Math.PI / 180;
      const am = (a0 + a1) / 2;
      out.push({
        type: 'arc', layer,
        pts: [
          { x: cx + r * Math.cos(a0), y: cy + r * Math.sin(a0) },
          { x: cx + r * Math.cos(am), y: cy + r * Math.sin(am) },
          { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1) },
        ],
      });
    } else if (e.type === 'TEXT') {
      out.push({ type: 'text', pts: [{ x: num(d, 10), y: -num(d, 20) }], text: (d[1] || [''])[0], height: num(d, 40) || 150, layer });
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      const xs = d[10] || [], ys = d[20] || [];
      const pts = xs.map((x, i) => ({ x: parseFloat(x), y: -parseFloat(ys[i]) })).filter(p => isFinite(p.x) && isFinite(p.y));
      if (pts.length >= 2) out.push({ type: 'poly', pts, closed: ((d[70] || ['0'])[0] & 1) === 1, layer });
    }
  }
  return out;
}
export function importDXFText(text, viewId = null) {
  const ents = parseDXF(text).map(e => ({ ...e, meta: { source: 'import', confidence: 'measured' } }));
  addEntities(ents, viewId);
  return ents.length;
}

// ================= STL (ASCII, 3D) =================
function applyRot(p, rot, pos) {
  const rx = (rot?.x || 0) * Math.PI / 180, ry = (rot?.y || 0) * Math.PI / 180, rz = (rot?.z || 0) * Math.PI / 180;
  let [x, y, z] = Array.isArray(p) ? p : [p.x, p.y, p.z];
  let c = Math.cos(rz), s = Math.sin(rz);
  [x, y] = [x * c - y * s, x * s + y * c];
  c = Math.cos(ry); s = Math.sin(ry);
  [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(rx); s = Math.sin(rx);
  [y, z] = [y * c - z * s, y * s + z * c];
  return [x + pos.x, y + pos.y, z + pos.z];
}
const BOX_FACES = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
function boxTriangles(e) {
  const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
  const local = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  return BOX_FACES.map(f => f.map(i => applyRot(local[i], e.rot, e.pos)));
}
export function allElements3D() {
  return Object.values(state.models || {}).flatMap(m => m.elements).filter(e => e.role !== 'substrate');
}
function triNormal(t) {
  const u = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]];
  const v = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}
export function exportSTL(download = true) {
  const els = allElements3D();
  let out = `solid roksal_${state.project.number || 'model'}\n`;
  for (const e of els) {
    for (const tri of boxTriangles(e)) {
      const n = triNormal(tri);
      out += `facet normal ${n[0]} ${n[1]} ${n[2]}\n outer loop\n`;
      for (const v of tri) out += `  vertex ${round(v[0], 2)} ${round(v[1], 2)} ${round(v[2], 2)}\n`;
      out += ` endloop\nendfacet\n`;
    }
  }
  out += `endsolid roksal\n`;
  if (download) dl(`model-${state.project.number || '3d'}.stl`, out, 'model/stl');
  return out;
}

// ================= 3MF (ZIP z XML) =================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
export function zipStore(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = enc.encode(f.name);
    const data = typeof f.content === 'string' ? enc.encode(f.content) : f.content;
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBuf.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBuf.length, true);
    local.set(nameBuf, 30);
    chunks.push(local, data);
    const cen = new Uint8Array(46 + nameBuf.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBuf.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBuf, 46);
    central.push(cen);
    offset += local.length + data.length;
  }
  let cenSize = 0;
  for (const c of central) cenSize += c.length;
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true); ev.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end], { type: 'application/vnd.ms-3mfdocument' });
}
export function export3MF() {
  const els = allElements3D();
  const verts = [], tris = [];
  for (const e of els) {
    const base = verts.length;
    const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
    for (const p of [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]]) {
      const q = applyRot(p, e.rot, e.pos);
      verts.push([round(q[0], 2), round(q[1], 2), round(q[2], 2)]);
    }
    for (const f of BOX_FACES) tris.push([base + f[0], base + f[1], base + f[2]]);
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="sl-SI" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">Roksal ${state.project.number || ''}</metadata>
<resources><object id="1" type="model"><mesh>
<vertices>${verts.map(v => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices>
<triangles>${tris.map(t => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles>
</mesh></object></resources>
<build><item objectid="1"/></build>
</model>`;
  const zip = zipStore([
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-3mfdocument.model+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>' },
    { name: '3D/3dmodel.model', content: model },
  ]);
  dl(`model-${state.project.number || '3d'}.3mf`, zip);
  return model;
}

// ================= STEP (površinski FACETED – POLY_LOOP) =================
export function exportSTEP(download = true) {
  const els = allElements3D();
  let id = 100;
  const lines = [];
  for (const e of els) {
    const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
    const v = [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]]
      .map(p => applyRot(p, e.rot, e.pos));
    const vpIds = v.map(q => {
      const pid = id++;
      lines.push(`#${pid} = CARTESIAN_POINT('',(${round(q[0], 2)},${round(q[1], 2)},${round(q[2], 2)}));`);
      const vid = id++;
      lines.push(`#${vid} = VERTEX_POINT('',#${pid});`);
      return vid;
    });
    for (const f of BOX_FACES) {
      const loopId = id++;
      lines.push(`#${loopId} = POLY_LOOP('',(#${vpIds[f[0]]},#${vpIds[f[1]]},#${vpIds[f[2]]}));`);
      const boundId = id++;
      lines.push(`#${boundId} = FACE_OUTER_BOUND('',#${loopId},.T.);`);
      const faceId = id++;
      lines.push(`#${faceId} = FACE('',(#${boundId}));`);
    }
  }
  const faceIds = lines.filter(l => l.includes('= FACE(')).map(l => l.split(' ')[0]);
  const shellId = id++;
  lines.push(`#${shellId} = OPEN_SHELL('',(${faceIds.join(',')}));`);
  const modelId = id++;
  lines.push(`#${modelId} = SHELL_BASED_SURFACE_MODEL('',(#${shellId}));`);
  const content = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Roksal WPC Studio - povrsinski model (mm)'),'2;1');
FILE_NAME('${state.project.number || 'model'}.step','${new Date().toISOString().slice(0, 10)}',('Roksal'),('Roksal'),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
${lines.join('\n')}
ENDSEC;
END-ISO-10303-21;`;
  if (download) dl(`model-${state.project.number || '3d'}.step`, content, 'application/step');
  return content;
}

// ================= STEP (pravi B-Rep: ADVANCED_BREP) =================
// P2-2: za razliko od povrsinskega FACETED izvoza (OPEN_SHELL + POLY_LOOP)
// ta izvoz naredi ZAPRT, MANIFOLDEN trden model:
//   MANIFOLD_SOLID_BREP -> CLOSED_SHELL -> ADVANCED_FACE
// Vsaka ploskev je ravna (PLANE) in omejena z EDGE_LOOP iz ORIENTED_EDGE.
//
// ZAKAJ TO NI PREPROSTO: prejsnja mreza je gradila ploskve z LOCENIMI
// vrhovi (za GLB je to pravilno). B-Rep pa zahteva deljene vrhove in
// robove, sicer model ni manifolden in CAD ga zavrne.
//
// Zato ta izvoz dela po PRIZMAH: vsak element je prizma s pravokotnim
// prerezom (L x W x H). Prizma ima 6 ploskev, 12 robov in 8 vrhov - tocno
// znana topologija, brez iskanja po mrezi.
//
// Kaj ta razlicica NE podpira (zavestno, dokumentirano):
//   - prerez z luknjami: B-Rep luknjo potrebuje kot INNER_BOUND; to je
//     naslednji korak (P2-2 nadaljevanje), ne tiha napaka.
//   - poljubni obris (romb, krog): prizma s poligonalno osnovo.
// V takih primerih element pade na kocko z opozorilom v povzetku.

const STEP_EPS = 1e-9;

// pretvori lokalne vogale kocke v svetovne koordinate
function brepBoxCorners(e) {
  const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
  const local = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  return local.map(p => applyRot(p, e.rot, e.pos));
}

// ================= 2D obris prereza za B-Rep =================
// B-Rep potrebuje ZUNANJI obris telesa kot sklenjeno zanko. Prerez, ki ima
// "luknjo" na robu (utor, odprt navzdol), NI luknja ampak VBOCITEV obrisa:
// ce bi ga zapisali kot INNER_BOUND, bi bilo telo neveljavno (luknja zunaj
// ploskve), ce bi ga ignorirali, bi bil volumen napacen (izmerjeno: rocaj
// 16 560 000 namesto 10 200 000 mm3 - 62 % prevec materiala).
//
// Zato obris zgradimo tako, da "luknje, ki se dotikajo roba" vpiseemo kot
// vboctive v zunanjo zanko. Vrne seznam { x, y } v lokalnih koordinatah
// prereza (0..w, 0..h). Polni pravokotnik vrne 4 tocke.
export function sectionOutline(section) {
  const sec = normalizeSection(section);
  if (!sec) return null;
  const { w, h, holes } = sec;

  // robovi, na katere se luknja naslanja
  const TOUCH = 0.01;
  const zunanje = [];   // luknje, ki se dotikajo roba -> vboctive
  const notranje = [];  // prave luknje -> INNER_BOUND (se ne podpira)
  for (const o of holes) {
    const x0 = o.x, x1 = o.x + o.w, y0 = o.y, y1 = o.y + o.h;
    const dSpodaj = y0 <= TOUCH, dZgoraj = y1 >= h - TOUCH;
    const dLevo = x0 <= TOUCH, dDesno = x1 >= w - TOUCH;
    const stik = [dSpodaj, dZgoraj, dLevo, dDesno].filter(Boolean).length;
    if (stik === 1 && !(dLevo || dDesno)) {
      // utor, odprt na spodnji ali zgornji rob (najpogostejsi primer)
      zunanje.push({ x0, x1, y0, y1, stran: dSpodaj ? 'spodaj' : 'zgoraj' });
    } else if (stik === 1) {
      // utor, odprt na levi/desni rob -> prerez je v drugi ravnini
      zunanje.push({ x0, x1, y0, y1, stran: dLevo ? 'levo' : 'desno' });
    } else if (stik === 0) {
      notranje.push({ x0, x1, y0, y1 });
    } else {
      // pokriva vogal ali vec robov -> ne znamo poenostaviti
      notranje.push({ x0, x1, y0, y1 });
    }
  }

  // zunanji obris CCW (v lokalnih koordinatah 0..w, 0..h)
  const zanka = [];
  const push = (x, y) => {
    const p = zanka[zanka.length - 1];
    if (p && Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9) return;
    zanka.push({ x, y });
  };

  const spodaj = zunanje.filter(o => o.stran === 'spodaj').sort((a, b) => a.x0 - b.x0);
  const zgoraj = zunanje.filter(o => o.stran === 'zgoraj').sort((a, b) => a.x0 - b.x0);

  // spodnji rob: levo -> desno, z vboctvami navzgor
  push(0, 0);
  for (const o of spodaj) {
    push(o.x0, 0);
    push(o.x0, o.y1);
    push(o.x1, o.y1);
    push(o.x1, 0);
  }
  push(w, 0);
  push(w, h);
  // zgornji rob: desno -> levo, z vboctvami navzdol
  for (const o of [...zgoraj].sort((a, b) => b.x0 - a.x0)) {
    push(o.x1, h);
    push(o.x1, o.y0);
    push(o.x0, o.y0);
    push(o.x0, h);
  }
  push(0, h);

  // ploscino preverimo s shoelace; mora biti w*h - (vse vboctive)
  let ploscina = 0;
  for (let i = 0; i < zanka.length; i++) {
    const a = zanka[i], b = zanka[(i + 1) % zanka.length];
    ploscina += a.x * b.y - b.x * a.y;
  }
  ploscina = Math.abs(ploscina) / 2;
  const pricakovana = w * h - zunanje.reduce((a, o) => a + (o.x1 - o.x0) * (o.y1 - o.y0), 0);
  return {
    tocke: zanka,
    w, h,
    ploscina,
    pricakovana,
    napaka: Math.abs(ploscina - pricakovana),
    notranjeLuknje: notranje,
  };
}

// ploskve kocke: [vogali v CCW gledano od zunaj, normala]
const BREP_BOX_FACES = [
  { v: [0, 3, 2, 1], n: [0, 0, -1] },   // -Z
  { v: [4, 5, 6, 7], n: [0, 0, 1] },    // +Z
  { v: [0, 1, 5, 4], n: [0, -1, 0] },   // -Y
  { v: [2, 3, 7, 6], n: [0, 1, 0] },    // +Y
  { v: [1, 2, 6, 5], n: [1, 0, 0] },    // +X
  { v: [0, 4, 7, 3], n: [-1, 0, 0] },   // -X
];

export function buildSTEPBRep() {
  const els = allElements3D();
  const lines = [];
  let id = 100;
  const next = () => id++;

  // ---- skupni kontekst (obvezen za veljaven STEP) ----
  // 1 enota = 1 mm; brez tega CAD ne ve, ali je 1000 mm ali 1000 m.
  const appCtxId = next();
  lines.push(`#${appCtxId} = APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies');`);
  const prodCtxId = next();
  lines.push(`#${prodCtxId} = PRODUCT_CONTEXT('',#${appCtxId},'mechanical');`);
  const unitMm = next();
  lines.push(`#${unitMm} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );`);
  const unitRad = next();
  lines.push(`#${unitRad} = ( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );`);
  const unitSr = next();
  lines.push(`#${unitSr} = ( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() );`);
  const uncId = next();
  lines.push(`#${uncId} = UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#${unitMm},'distance_accuracy_value','confusion accuracy');`);
  const geomCtx = next();
  lines.push(`#${geomCtx} = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncId})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${unitMm},#${unitRad},#${unitSr})) REPRESENTATION_CONTEXT('Context','3D') );`);

  // ---- PRODUCT / PRODUCT_DEFINITION ----
  // BREZ TEGA JE DATOTEKA NEUPORABNA. Prva razlicica je imela samo
  // MANIFOLD_SOLID_BREP; OpenCASCADE (in verjetno drugi CAD) je prebral
  // datoteko, a nasel 0 korenov za prenos -> 0 teles. Telo mora biti
  // povezano s produktom prek PRODUCT_DEFINITION -> SHAPE_DEFINITION_
  // REPRESENTATION -> ADVANCED_BREP_SHAPE_REPRESENTATION.
  const productId = next();
  lines.push(`#${productId} = PRODUCT('${(state.project.number || 'Roksal').replace(/'/g, "''")}','${(state.project.number || 'Roksal').replace(/'/g, "''")}','',(#${prodCtxId}));`);
  const pdfId = next();
  lines.push(`#${pdfId} = PRODUCT_DEFINITION_FORMATION('','',#${productId});`);
  const pdCtxId = next();
  lines.push(`#${pdCtxId} = PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtxId},'design');`);
  const pdId = next();
  lines.push(`#${pdId} = PRODUCT_DEFINITION('design','',#${pdfId},#${pdCtxId});`);
  const pdShapeId = next();
  lines.push(`#${pdShapeId} = PRODUCT_DEFINITION_SHAPE('','',#${pdId});`);

  const solidIds = [];
  const skipped = [];
  let totalFaces = 0;

  // vsak element = prizma iz 2D obrisa prereza, ekstrudirana po dolzini L
  for (const e of els) {
    // Obris prereza. Ce prerez ni znan, je to pravokotnik W x H (kot doslej).
    // Ce je znan, znamo tudi vboctive (utor, odprt navzdol) - to je natanko
    // rocaj 92x45 z utorom 53x30, kjer je prerez 2550 in ne 4140 mm2.
    const obris = e.section ? sectionOutline(e.section) : null;
    if (e.section && obris && obris.notranjeLuknje.length) {
      // PRAVA luknja (ne dotika se roba) potrebuje INNER_BOUND, ki ga se ne
      // podpiramo. Tega NE izvozimo tiho narobe - prijavimo.
      skipped.push({
        name: e.name,
        reason: `${obris.notranjeLuknje.length} notranjih lukenj (B-Rep INNER_BOUND ni podprt)`,
      });
      continue;
    }
    const tocke = obris ? obris.tocke : [
      { x: 0, y: 0 }, { x: e.W, y: 0 }, { x: e.W, y: e.H }, { x: 0, y: e.H },
    ];
    const wPrerez = obris ? obris.w : e.W;
    const hPrerez = obris ? obris.h : e.H;
    const L = e.L;
    const nT = tocke.length;

    // 2n vrhov: spredaj (x = -L/2) in zadaj (x = +L/2).
    // POZOR: konvencija aplikacije (enaka kot prismMeshFromPolygon) je
    // L po osi X, prerez pa v ravnini (y, z). Prerez je (x: 0..w, y: 0..h)
    // -> centriramo ga v y/z. Ce bi L dali po Z, bi bil model obrnjen
    // glede na 3D prikaz in GLB (test je to ujel: sirina/visina zamenjani).
    const corners = [];
    for (const x of [-L / 2, L / 2]) {
      for (const t of tocke) {
        corners.push(applyRot([x, t.x - wPrerez / 2, t.y - hPrerez / 2], e.rot, e.pos));
      }
    }
    const vpIds = corners.map(c => {
      const pid = next();
      lines.push(`#${pid} = CARTESIAN_POINT('',(${round(c[0], 3)},${round(c[1], 3)},${round(c[2], 3)}));`);
      const vid = next();
      lines.push(`#${vid} = VERTEX_POINT('',#${pid});`);
      return vid;
    });

    // robovi: deljeni prek kljuca "min-max", da nastane manifolden model
    const edgeCache = new Map();
    const edgeId = (a, b) => {
      if (a === b) return null;
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (edgeCache.has(k)) return edgeCache.get(k);
      const pa = corners[a], pb = corners[b];
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1], dz = pb[2] - pa[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const dirId = next();
      lines.push(`#${dirId} = DIRECTION('',(${round(dx / len, 9)},${round(dy / len, 9)},${round(dz / len, 9)}));`);
      const vecId = next();
      lines.push(`#${vecId} = VECTOR('',#${dirId},${round(len, 3)});`);
      const cpA = next();
      lines.push(`#${cpA} = CARTESIAN_POINT('',(${round(pa[0], 3)},${round(pa[1], 3)},${round(pa[2], 3)}));`);
      const lineId = next();
      lines.push(`#${lineId} = LINE('',#${cpA},#${vecId});`);
      const curveId = next();
      lines.push(`#${curveId} = EDGE_CURVE('',#${vpIds[a]},#${vpIds[b]},#${lineId},.T.);`);
      edgeCache.set(k, curveId);
      return curveId;
    };

    // ploskev iz zanke vrhov (indeksi v corners); normala po Newellu
    const ploskev = (idx) => {
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < idx.length; i++) {
        const p1 = corners[idx[i]], p2 = corners[idx[(i + 1) % idx.length]];
        nx += (p1[1] - p2[1]) * (p1[2] + p2[2]);
        ny += (p1[2] - p2[2]) * (p1[0] + p2[0]);
        nz += (p1[0] - p2[0]) * (p1[1] + p2[1]);
      }
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-12) return null;   // degenerirana ploskev
      nx /= nl; ny /= nl; nz /= nl;
      const pa = corners[idx[0]];
      const cpId = next();
      lines.push(`#${cpId} = CARTESIAN_POINT('',(${round(pa[0], 3)},${round(pa[1], 3)},${round(pa[2], 3)}));`);
      const dirId = next();
      lines.push(`#${dirId} = DIRECTION('',(${round(nx, 9)},${round(ny, 9)},${round(nz, 9)}));`);
      const refX = Math.abs(nz) > 0.9 ? [0, 1, 0] : [0, 0, 1];
      const refId = next();
      lines.push(`#${refId} = DIRECTION('',(${refX[0]},${refX[1]},${refX[2]}));`);
      const placementId = next();
      lines.push(`#${placementId} = AXIS2_PLACEMENT_3D('',#${cpId},#${dirId},#${refId});`);
      const planeId = next();
      // PLANE ima v STEP natanko EN argument (AXIS2_PLACEMENT_3D).
      lines.push(`#${planeId} = PLANE('',#${placementId});`);

      const oriented = [];
      for (let i = 0; i < idx.length; i++) {
        const a = idx[i], b = idx[(i + 1) % idx.length];
        const curve = edgeId(a, b);
        if (!curve) continue;
        const oeId = next();
        lines.push(`#${oeId} = ORIENTED_EDGE('',*,*,#${curve},${a < b ? '.T.' : '.F.'});`);
        oriented.push(oeId);
      }
      if (oriented.length < 3) return null;
      const loopId = next();
      lines.push(`#${loopId} = EDGE_LOOP('',(${oriented.map(x => '#' + x).join(',')}));`);
      const boundId = next();
      lines.push(`#${boundId} = FACE_BOUND('',#${loopId},.T.);`);
      const faceId = next();
      lines.push(`#${faceId} = ADVANCED_FACE('',(#${boundId}),#${planeId},.T.);`);
      return faceId;
    };

    const faceIds = [];
    // dva pokrova (spredaj z = -L/2 v obratnem vrstnem redu, zadaj z = +L/2)
    const pokrovSpredaj = [];
    for (let i = nT - 1; i >= 0; i--) pokrovSpredaj.push(i);
    const pokrovZadaj = [];
    for (let i = 0; i < nT; i++) pokrovZadaj.push(nT + i);
    const f1 = ploskev(pokrovSpredaj); if (f1) faceIds.push(f1);
    const f2 = ploskev(pokrovZadaj); if (f2) faceIds.push(f2);
    // stranske ploskve: vsak rob obrisa -> stirikotnik med sprednjo in zadnjo
    for (let i = 0; i < nT; i++) {
      const j = (i + 1) % nT;
      const f = ploskev([i, j, nT + j, nT + i]);
      if (f) faceIds.push(f);
    }

    const shellId = next();
    lines.push(`#${shellId} = CLOSED_SHELL('',(${faceIds.map(x => '#' + x).join(',')}));`);
    const solidId = next();
    lines.push(`#${solidId} = MANIFOLD_SOLID_BREP('${(e.name || 'element').replace(/'/g, "''").slice(0, 60)}',#${shellId});`);
    solidIds.push(solidId);
    totalFaces += faceIds.length;
  }

  // ---- reprezentacija, ki poveze telesa s produktom ----
  // POZOR: reprezentacija mora vsebovati AXIS2_PLACEMENT_3D (referencni
  // okvir) kot PRVI element. Brez njega OpenCASCADE prebere lupine
  // (2 lupini), a ne sestavi nobenega telesa (0 teles) - geometrija
  // namrec ni postavljena v prostor. Preverjeno z OCP/OpenCASCADE.
  const originPt = next();
  lines.push(`#${originPt} = CARTESIAN_POINT('',(0.,0.,0.));`);
  const axisZ = next();
  lines.push(`#${axisZ} = DIRECTION('',(0.,0.,1.));`);
  const axisX = next();
  lines.push(`#${axisX} = DIRECTION('',(1.,0.,0.));`);
  const frameId = next();
  lines.push(`#${frameId} = AXIS2_PLACEMENT_3D('',#${originPt},#${axisZ},#${axisX});`);
  const repId = next();
  lines.push(`#${repId} = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${frameId},${solidIds.map(x => '#' + x).join(',')}),#${geomCtx});`);
  const sdrId = next();
  lines.push(`#${sdrId} = SHAPE_DEFINITION_REPRESENTATION(#${pdShapeId},#${repId});`);

  const content = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Roksal WPC Studio - trdni model (mm)'),'2;1');
FILE_NAME('${state.project.number || 'model'}.step','${new Date().toISOString().slice(0, 10)}',('Roksal'),('Roksal'),'Roksal WPC Studio','Roksal WPC Studio','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
${lines.join('\n')}
ENDSEC;
END-ISO-10303-21;`;
  return { content, solids: solidIds.length, faces: totalFaces, skipped };
}

export function exportSTEPBRep(download = true) {
  const r = buildSTEPBRep();
  if (download) dl(`model-trdni-${state.project.number || '3d'}.step`, r.content, 'application/step');
  return r;
}

// ================= STEP (uvoz POLY_LOOP) =================
export function parseSTEP(text) {
  const points = new Map();
  for (const m of text.matchAll(/#(\d+)\s*=\s*CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(([^)]+)\)\s*\)/g)) {
    const [x, y, z] = m[2].split(',').map(v => parseFloat(v));
    points.set(m[1], { x, y, z });
  }
  const vertex = new Map();
  for (const m of text.matchAll(/#(\d+)\s*=\s*VERTEX_POINT\s*\(\s*'[^']*'\s*,\s*#(\d+)\s*\)/g)) {
    vertex.set(m[1], points.get(m[2]));
  }
  const boxes = [];
  for (const m of text.matchAll(/#(\d+)\s*=\s*POLY_LOOP\s*\(\s*'[^']*'\s*,\s*\(([^)]+)\)\s*\)/g)) {
    const ids = m[2].split(',').map(s => s.trim().replace('#', ''));
    const vs = ids.map(i => vertex.get(i)).filter(Boolean);
    if (vs.length >= 3) boxes.push(vs);
  }
  return boxes;
}
// ================= UVOZ B-Rep (MANIFOLD_SOLID_BREP) =================
// Prej je uvoz znal brati SAMO POLY_LOOP (povrsinski model). Zato aplikacija
// ni mogla uvoziti lastnega B-Rep izvoza - izvoz je bil enosmeren. Tu beremo
// MANIFOLD_SOLID_BREP -> CLOSED_SHELL -> ADVANCED_FACE -> EDGE_LOOP ->
// ORIENTED_EDGE -> EDGE_CURVE -> VERTEX_POINT -> CARTESIAN_POINT.
// Vrnemo seznam teles; vsako telo = { tocke:[{x,y,z}], ime }.
export function parseSTEPBRep(text) {
  // 1) vse CARTESIAN_POINT
  const tocka = new Map();
  for (const m of text.matchAll(/#(\d+)\s*=\s*CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(([^)]+)\)\s*\)/g)) {
    const [x, y, z] = m[2].split(',').map(v => parseFloat(v));
    if ([x, y, z].every(Number.isFinite)) tocka.set(m[1], { x, y, z });
  }
  // 2) VERTEX_POINT -> CARTESIAN_POINT
  const vrh = new Map();
  for (const m of text.matchAll(/#(\d+)\s*=\s*VERTEX_POINT\s*\(\s*'[^']*'\s*,\s*#(\d+)\s*\)/g)) {
    const t = tocka.get(m[2]);
    if (t) vrh.set(m[1], t);
  }
  // 3) MANIFOLD_SOLID_BREP -> CLOSED_SHELL
  const telesa = [];
  for (const m of text.matchAll(/#(\d+)\s*=\s*MANIFOLD_SOLID_BREP\s*\(\s*'((?:[^']|'')*)'\s*,\s*#(\d+)\s*\)/g)) {
    const ime = m[2].replace(/''/g, "'");
    const shellId = m[3];
    const shell = text.match(new RegExp(`#${shellId}\\s*=\\s*CLOSED_SHELL\\s*\\(\\s*'[^']*'\\s*,\\s*\\(([^)]*)\\)\\s*\\)`));
    if (!shell) continue;
    const faceIds = shell[1].split(',').map(s => s.trim().replace('#', '')).filter(Boolean);
    // vse EDGE_CURVE v teh ploskvah -> vrhovi
    const vrhovi = new Map();
    for (const fid of faceIds) {
      const face = text.match(new RegExp(`#${fid}\\s*=\\s*ADVANCED_FACE\\s*\\(\\s*'[^']*'\\s*,\\s*\\(([^)]*)\\)`));
      if (!face) continue;
      // cez FACE_BOUND -> EDGE_LOOP -> ORIENTED_EDGE -> EDGE_CURVE
      for (const bid of face[1].split(',').map(s => s.trim().replace('#', '')).filter(Boolean)) {
        const bound = text.match(new RegExp(`#${bid}\\s*=\\s*FACE_(?:OUTER_)?BOUND\\s*\\(\\s*'[^']*'\\s*,\\s*#(\\d+)`));
        if (!bound) continue;
        const loop = text.match(new RegExp(`#${bound[1]}\\s*=\\s*EDGE_LOOP\\s*\\(\\s*'[^']*'\\s*,\\s*\\(([^)]*)\\)\\s*\\)`));
        if (!loop) continue;
        for (const oid of loop[1].split(',').map(s => s.trim().replace('#', '')).filter(Boolean)) {
          const oe = text.match(new RegExp(`#${oid}\\s*=\\s*ORIENTED_EDGE\\s*\\([^)]*#(\\d+)\\s*,[^)]*\\)`));
          if (!oe) continue;
          const ec = text.match(new RegExp(`#${oe[1]}\\s*=\\s*EDGE_CURVE\\s*\\(\\s*'[^']*'\\s*,\\s*#(\\d+)\\s*,\\s*#(\\d+)`));
          if (!ec) continue;
          for (const vid of [ec[1], ec[2]]) {
            const p = vrh.get(vid);
            if (p) vrhovi.set(`${vid}`, p);
          }
        }
      }
    }
    const tocke = [...vrhovi.values()];
    if (tocke.length >= 4) telesa.push({ ime, tocke });
  }
  return telesa;
}

export function importSTEPText(text) {
  // B-Rep telo ima prednost: ce datoteka vsebuje MANIFOLD_SOLID_BREP, jo
  // beremo kot B-Rep (tudi lasten izvoz). Drugace pademo na POLY_LOOP.
  const brep = parseSTEPBRep(text);
  if (brep.length) {
    const group = { name: 'Uvoz STEP (B-Rep)', elements: [] };
    for (const t of brep) {
      const xs = t.tocke.map(p => p.x), ys = t.tocke.map(p => p.y), zs = t.tocke.map(p => p.z);
      const minx = Math.min(...xs), maxx = Math.max(...xs);
      const miny = Math.min(...ys), maxy = Math.max(...ys);
      const minz = Math.min(...zs), maxz = Math.max(...zs);
      group.elements.push({
        id: uid('m3'), genKey: 'import', compId: null,
        name: t.ime ? `Uvoženo: ${t.ime}` : 'Uvoženo telo (B-Rep)',
        material: 'drugo', profileId: null, profile: 'STEP B-Rep',
        L: round(maxx - minx, 1) || 1, W: round(maxy - miny, 1) || 1, H: round(maxz - minz, 1) || 1,
        pieceLen: null, qty: 1,
        pos: { x: round((minx + maxx) / 2, 1), y: round((miny + maxy) / 2, 1), z: round((minz + maxz) / 2, 1) },
        rot: { x: 0, y: 0, z: 0 }, fixing: 'uvoženo (STEP B-Rep)', connections: [], tag: 'IMP', pieceNo: 0, role: 'import', region: 0,
      });
    }
    if (group.elements.length) {
      state.models.import = group;
      commit();
    }
    return group.elements.length;
  }
  const loops = parseSTEP(text);
  // gručenje obrazov v telesa: skupna oglišča (dotik ni dovolj)
  const boxes = loops.map(vs => {
    const xs = vs.map(p => p.x), ys = vs.map(p => p.y), zs = vs.map(p => p.z);
    return { minx: Math.min(...xs), maxx: Math.max(...xs), miny: Math.min(...ys), maxy: Math.max(...ys), minz: Math.min(...zs), maxz: Math.max(...zs) };
  });
  const parent = boxes.map((_, i) => i);
  const find = (i) => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const byVertex = new Map();
  loops.forEach((vs, i) => {
    for (const p of vs) {
      const key = `${Math.round(p.x * 100)},${Math.round(p.y * 100)},${Math.round(p.z * 100)}`;
      if (!byVertex.has(key)) byVertex.set(key, []);
      byVertex.get(key).push(i);
    }
  });
  for (const faces of byVertex.values()) {
    for (let k = 1; k < faces.length; k++) parent[find(faces[0])] = find(faces[k]);
  }
  const clusters = new Map();
  boxes.forEach((b, i) => {
    const root = find(i);
    const c = clusters.get(root) || { minx: Infinity, maxx: -Infinity, miny: Infinity, maxy: -Infinity, minz: Infinity, maxz: -Infinity, faces: 0 };
    c.minx = Math.min(c.minx, b.minx); c.maxx = Math.max(c.maxx, b.maxx);
    c.miny = Math.min(c.miny, b.miny); c.maxy = Math.max(c.maxy, b.maxy);
    c.minz = Math.min(c.minz, b.minz); c.maxz = Math.max(c.maxz, b.maxz);
    c.faces++;
    clusters.set(root, c);
  });
  const group = { name: 'Uvoz STEP', elements: [] };
  for (const c of clusters.values()) {
    group.elements.push({
      id: uid('m3'), genKey: 'import', compId: null, name: `Uvoženo telo (${c.faces} obrazi)`, material: 'drugo',
      profileId: null, profile: 'STEP uvoz', L: round(c.maxx - c.minx, 1) || 1, W: round(c.maxy - c.miny, 1) || 1, H: round(c.maxz - c.minz, 1) || 1,
      pieceLen: null, qty: 1,
      pos: { x: round((c.minx + c.maxx) / 2, 1), y: round((c.miny + c.maxy) / 2, 1), z: round((c.minz + c.maxz) / 2, 1) },
      rot: { x: 0, y: 0, z: 0 }, fixing: 'uvoženo (STEP)', connections: [], tag: 'IMP', pieceNo: 0, role: 'import', region: 0,
    });
  }
  if (group.elements.length) {
    state.models.import = group;
    commit();
  }
  return group.elements.length;
}

// ================= SVG =================
export function exportSVG(viewId = null) {
  const id = viewId || activeView().id;
  import('./output.js').then(({ sheetSVG }) => {
    const svg = sheetSVG(id, 20);
    if (svg.includes('<svg')) dl(`risba-${id}.svg`, svg, 'image/svg+xml');
  });
  return id;
}

// ================= skupinski paket za naročilo =================
export function exportPackage() {
  const bom = computeBOM();
  const cut = computeCut();
  const p = state.project;
  const bomCSV = ['št;koda;naziv;prerez;sloj;dolžina_kosa;količina;enota;skupna_dolžina_mm;masa_kg',
    ...bom.map(r => [r.pos, r.code, r.name, r.spec, r.group, r.pieceLenText, String(r.qty).replace('.', ','), r.unit, r.totalLen, r.mass].join(';'))].join('\n');
  const cutCSV = ['oznaka;profil;koda;dolžina_mm;palica;vrstni_red',
    ...cut.groups.flatMap(g => g.bars.flatMap((b, bi) => b.cuts.map((c, ci) => [c.label, g.profile, g.code, round(c.len, 1), (b.source === 'skladišče' ? 'O' : 'P') + (bi + 1), ci + 1].join(';'))))].join('\n');
  const fgen = state.generators?.wpcfence;
  const dgen = state.generators?.deck;
  const paramLines = [];
  if (fgen?.params) {
    const baseH = +fgen.params.baseHeight || 0;
    const len = (fgen.params.segments || []).reduce((s, x) => s + (+x.length || 0), 0);
    const gateCount = (fgen.params.gates || []).filter(g => +g.width > 200).length;
    paramLines.push(`Ograja: H=${Math.round(+fgen.params.height || 1800)} mm, sokl=${Math.round(baseH)} mm, dolžina=${Math.round(len)} mm${gateCount ? `, vrata=${gateCount}` : ''}.`);
  }
  if (dgen?.params) {
    paramLines.push(`Terasa: površina=${Number((dgen.summary && dgen.summary.area) || 0).toFixed(2)} m², višina=${Math.round(+dgen.params.height || 320)} mm, razmik letev=${Math.round(+dgen.params.joistSpacing || 350)} mm.`);
  }
  const sgen = state.generators?.stairs;
  if (sgen?.params || sgen?.summary) {
    const sp = sgen.params || {};
    const ss = sgen.summary || {};
    paramLines.push(`Stopnice: višina=${Math.round(+sp.totalHeight || +ss.height || 0)} mm, širina=${Math.round(+sp.width || +ss.width || 0)} mm, stopnic=${Math.round(+ss.steps || 0)}, stopnica=${Number(ss.riser || 0).toFixed(1)}/${Number(ss.tread || 0).toFixed(1)} mm.`);
  }
  const fagen = state.generators?.facade;
  if (fagen?.params || fagen?.summary) {
    const fp2 = fagen.params || {};
    const fs = fagen.summary || {};
    paramLines.push(`Fasada: dolžina=${Math.round(+fp2.length || +fs.length || 0)} mm, višina=${Math.round(+fp2.height || +fs.height || 0)} mm, površina=${Number(fs.areaM2 || 0).toFixed(2)} m², zračnost=${Math.round(Number(fp2.vent ?? fs.vent ?? 30))} mm.`);
  }
  const readme = [
    `PAKET ZA NAROČILO – ${p.name} (${p.number || ''})`,
    `Naročilo: ${state.order?.number || '—'} · revizija: ${p.rev || 'A'} · datum: ${new Date().toISOString().slice(0, 10)}`,
    '',
    ...paramLines,
    paramLines.length ? '' : null,
    'Vsebine: projekt.json (celoten model), kosovnica.csv, razrez.csv, risbe.dxf (2D), model.stl / model.step (3D).',
    'Mere so v milimetrih (MM).',
    '',
    'OPOZORILO: programska oprema preverja geometrijo; statično zasnovo potrdi pooblaščeni inženir.',
  ].filter(v => v !== null).join('\n');
  // konture razreza: dodajo se samo ce je vsaj en element s prerezom,
  // sicer bi bila v paketu prazna datoteka brez pojasnila
  const kc = cutContourElements();
  const cutFiles = kc.contours.length ? [
    { name: 'konture-razreza.dxf', content: buildCutDXF(kc.contours).text },
    { name: 'konture-razreza.svg', content: buildCutSVG(kc.contours).text },
  ] : [];
  const zip = zipStore([
    { name: 'projekt.json', content: exportJSONSafe() },
    { name: 'kosovnica.csv', content: bomCSV },
    { name: 'razrez.csv', content: cutCSV },
    { name: 'risbe.dxf', content: exportDXF(null, false) },
    { name: 'model.stl', content: exportSTL(false) },
    { name: 'model.step', content: exportSTEP(false) },
    ...cutFiles,
    { name: 'PREBERI-ME.txt', content: readme },
  ]);
  dl(`paket-${p.number || 'projekt'}-${p.rev || 'A'}.zip`, zip);
  return { files: 7 + cutFiles.length, bom: bom.length, cuts: cut.groups.reduce((s, g) => s + g.cuts.length, 0), contours: kc.contours.length };
}
function exportJSONSafe() {
  try {
    // dinamičen uvoz ni potreben – state že vsebuje vse
    return JSON.stringify({
      views: state.views, measurements: state.measurements, points: state.points,
      components: state.components, assembly: state.assembly, models: state.models,
      reports: state.reports, generators: state.generators, project: state.project,
      order: state.order, stock: state.stock, versions: state.versions, user: state.user,
    }, null, 1);
  } catch (e) { return '{}'; }
}

// ================= GLB (glTF 2.0 binarno) =================
// Spletni standard za 3D (»JPEG 3D«, ISO/IEC 12113): ena datoteka za
// ogled v brskalniku (model-viewer), Blender, Unity itd. Vsak element modela
// postane vozel z lastno mrežo in barvo materiala (PBR).
function eulerQuatZYX(rot) {
  const rx = ((rot && rot.x) || 0) * Math.PI / 180;
  const ry = ((rot && rot.y) || 0) * Math.PI / 180;
  const rz = ((rot && rot.z) || 0) * Math.PI / 180;
  const cx = Math.cos(rx / 2), sx = Math.sin(rx / 2);
  const cy = Math.cos(ry / 2), sy = Math.sin(ry / 2);
  const cz = Math.cos(rz / 2), sz = Math.sin(rz / 2);
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}
function hexRGB(hex) {
  const h = String(hex || '#94a3b8').replace('#', '');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).concat([1]);
}

// rotacijska matrika iz kvaterniona (isti zapis kot za glTF – stolpci R so lokalne osi)
function quatMat3(q) {
  const [x, y, z, w] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}
// zapis števila brez odvečnih ničel (za STEP/USDA)
function num(n) {
  if (!isFinite(n)) return '0';
  const r = Math.round(n * 1e4) / 1e4;
  return String(Object.is(r, -0) ? 0 : r);
}
// EXPRESS real mora imeti decimalno piko
function real(n) {
  const s = num(n);
  return /[.Ee]/.test(s) ? s : s + '.';
}

export function buildGLTF() {
  const els = [];
  for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));
  // enotna kocka (24 oglišč z normalami), vsak element = vozel s skalo/rotacijo
  const V = [];
  const N = [];
  const I = [];
  const faces = [
    [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [0, 0, 1]],
    [[-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5], [0, 0, -1]],
    [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5], [0, -1, 0]],
    [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [0, 1, 0]],
    [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [1, 0, 0]],
    [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-1, 0, 0]],
  ];
  for (const f of faces) {
    const n = f[4];
    const base = V.length / 3;
    for (let i = 0; i < 4; i++) { V.push(...f[i]); N.push(...n); }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // materiali po barvi
  const mats = [];
  const matIdx = new Map();
  const matOf = (mat) => {
    const col = hexRGB((MATERIALS[mat] || MATERIALS.drugo || {}).color);
    const key = col.join(',');
    if (!matIdx.has(key)) { matIdx.set(key, mats.length); mats.push(col); }
    return matIdx.get(key);
  };
  // Elementi z ZNANIM prerezom dobijo lastno mrezo (prizma z utori), ostali
  // ostanejo pri enotni kocki. Prerez je neobvezen podatek - 39 od 40
  // profilov ga nima, zato je kocka privzeto in pravilno.
  const extraMeshes = [];
  const extraBinParts = [];
  const nodeOf = (e, i) => {
    const q = eulerQuatZYX(e.rot);
    const base = {
      name: e.name || ('element-' + i),
      // glTF spec: 1 enota = 1 meter → naš model je v mm (× 0.001);
      // model je Z-up, spec pa Y-up → korenski vozel zasuka −90° okoli X
      translation: [e.pos.x * 0.001, e.pos.y * 0.001, e.pos.z * 0.001],
      rotation: q,
    };
    const pm = e.section ? prismMeshFromSection(e.section, e.L) : null;
    if (!pm) {
      return { ...base, mesh: matOf(e.material), scale: [e.L * 0.001, e.W * 0.001, e.H * 0.001] };
    }
    // lastna mreza: geometrija je v mm, zato skala 0.001 (brez skale L/W/H)
    const posF = new Float32Array(pm.positions.length);
    for (let k = 0; k < pm.positions.length; k++) posF[k] = pm.positions[k] * 0.001;
    const nrmF = new Float32Array(pm.normals);
    const idxF = new Uint32Array(pm.indices);
    const posB = new Uint8Array(posF.buffer);
    const nrmB = new Uint8Array(nrmF.buffer);
    const idxB = new Uint8Array(idxF.buffer);
    // poravnaj na 4 bajte (glTF zahteva)
    const pad = (b) => (b.length % 4 ? b.slice(0, b.length) : b);
    const baseOff = extraBinParts.reduce((s2, b) => s2 + b.length, 0);
    extraBinParts.push(...[pad(posB), pad(nrmB), pad(idxB)]);
    const mi = extraMeshes.length;
    // glTF ZAHTEVA min/max za POSITION accessor (validator: MESH_PRIMITIVE_
    // POSITION_ACCESSOR_WITHOUT_BOUNDS). Izracunamo iz geometrije.
    const minB = [Infinity, Infinity, Infinity], maxB = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < posF.length; k += 3) {
      for (let c2 = 0; c2 < 3; c2++) {
        const v = posF[k + c2];
        if (v < minB[c2]) minB[c2] = v;
        if (v > maxB[c2]) maxB[c2] = v;
      }
    }
    extraMeshes.push({
      name: (e.name || 'prism') + '-mesh',
      material: matOf(e.material),
      posOff: baseOff, nrmOff: baseOff + posB.length, idxOff: baseOff + posB.length + nrmB.length,
      vcount: pm.positions.length / 3, icount: pm.indices.length,
      min: minB, max: maxB,
    });
    return { ...base, mesh: null, prismMeshIdx: mi, scale: [1, 1, 1] };
  };
  const nodes = els.map((e, i) => nodeOf(e, i));
  const childIdx = nodes.map((_, i) => i);
  nodes.push({ name: 'root-z-up-to-y-up', rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], children: childIdx });
  const rootIdx = nodes.length - 1;
  const binParts = [];
  const push = (arr, Type) => { const b = new Uint8Array(new Type(arr).buffer); binParts.push(b); return b; };
  const posB = push(V, Float32Array);
  const nrmB = push(N, Float32Array);
  const idxB = push(I, Uint16Array);
  const acc = (buf, type, count, extra) => ({ bufferView: buf, componentType: type, count, ...extra });
  // Osnovna kocka: bufferView 0/1/2, accessors 0/1/2. Vsaka prizma doda 3 bufferView in 3 accessor.
  const bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: posB.length, target: 34962 },
    { buffer: 0, byteOffset: posB.length, byteLength: nrmB.length, target: 34962 },
    { buffer: 0, byteOffset: posB.length + nrmB.length, byteLength: idxB.length, target: 34963 },
  ];
  const accessors = [
    { ...acc(0, 5126, 24), type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
    { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
    { bufferView: 2, componentType: 5123, count: I.length, type: 'SCALAR' },
  ];
  const meshes = mats.map((col, mi) => ({
    name: 'material-' + mi,
    primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: mi }],
  }));
  // Prizme: vsaka dobi svoj mesh + 3 bufferView/accessor
  let binOffset = posB.length + nrmB.length + idxB.length;
  for (const pm of extraMeshes) {
    const pv = bufferViews.length;
    bufferViews.push(
      { buffer: 0, byteOffset: binOffset, byteLength: pm.vcount * 12, target: 34962 },
      { buffer: 0, byteOffset: binOffset + pm.vcount * 12, byteLength: pm.vcount * 12, target: 34962 },
      { buffer: 0, byteOffset: binOffset + pm.vcount * 24, byteLength: pm.icount * 4, target: 34963 },
    );
    const av = accessors.length;
    accessors.push(
      { bufferView: pv, componentType: 5126, count: pm.vcount, type: 'VEC3', min: pm.min, max: pm.max },
      { bufferView: pv + 1, componentType: 5126, count: pm.vcount, type: 'VEC3' },
      { bufferView: pv + 2, componentType: 5125, count: pm.icount, type: 'SCALAR' },
    );
    meshes.push({
      name: pm.name,
      primitives: [{ attributes: { POSITION: av, NORMAL: av + 1 }, indices: av + 2, material: pm.material }],
    });
    binOffset += pm.vcount * 24 + pm.icount * 4;
  }
  // vozli s prizmo dobijo indeks mesha
  for (const n of nodes) {
    if (n.prismMeshIdx != null) { n.mesh = meshes.length - extraMeshes.length + n.prismMeshIdx; delete n.prismMeshIdx; }
  }
  const allBin = [...binParts, ...extraBinParts];
  const gltf = {
    asset: { version: '2.0', generator: 'Roksal WPC Studio' },
    scene: 0,
    scenes: [{ nodes: [rootIdx] }],
    nodes,
    meshes,
    materials: mats.map((col, mi) => ({
      name: 'mat-' + mi,
      pbrMetallicRoughness: { baseColorFactor: col, metallicFactor: 0.1, roughnessFactor: 0.8 },
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };
  return { gltf, bin: (() => { const t = new Uint8Array(allBin.reduce((s, b) => s + b.length, 0)); let o = 0; for (const b of allBin) { t.set(b, o); o += b.length; } return t; })() };
}

export function exportGLB() {
  const { bytes, count } = buildGLBBytes();
  dl(`model-${state.project.number || 'projekt'}.glb`, bytes, 'model/gltf-binary');
  return count;
}
// bajtna sestava GLB (potrebna tudi za vgradnjo v skupne strani)
export function buildGLBBytes() {
  const { gltf, bin } = buildGLTF();
  const enc = new TextEncoder();
  let json = enc.encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.length % 4)) % 4;
  if (jsonPad) json = new Uint8Array([...json, ...new Array(jsonPad).fill(32)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binChunk = new Uint8Array(bin.length + binPad);
  binChunk.set(bin, 0);
  const total = 12 + 8 + json.length + 8 + binChunk.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  // GLB spec: 0-11 glava, 12-15 dolžina JSON kosa, 16-19 tip, 20+ podatki
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true); dv.setUint32(16, 0x4E4F534A, true);
  out.set(json, 20);
  const bOff = 20 + json.length;
  dv.setUint32(bOff, binChunk.length, true); dv.setUint32(bOff + 4, 0x004E4942, true);
  out.set(binChunk, bOff + 8);
  return { bytes: out, count: gltf.nodes.length - 1 };
}

// ================= USDZ (iOS AR Quick Look) =================
// USDA besedilo (mm + metersPerUnit 0.001, Z-up) v ZIP arhivu brez stiskanja,
// poravnanem na 64 bajtov (zahteva formata USDZ).
export function buildUSDA() {
  const els = [];
  for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));
  const usdEsc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const box = `            def Mesh "g" {
                int[] faceVertexCounts = [4, 4, 4, 4, 4, 4]
                int[] faceVertexIndices = [0, 3, 2, 1, 4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7]
                point3f[] points = [(-0.5, -0.5, -0.5), (0.5, -0.5, -0.5), (0.5, 0.5, -0.5), (-0.5, 0.5, -0.5), (-0.5, -0.5, 0.5), (0.5, -0.5, 0.5), (0.5, 0.5, 0.5), (-0.5, 0.5, 0.5)]
                uniform token subdivisionScheme = "none"
            }`;
  const blocks = els.map((e, i) => {
    const R = quatMat3(eulerQuatZYX(e.rot));
    const s = [e.L, e.W, e.H];
    const row = (j) => `(${num(R[0][j] * s[j])}, ${num(R[1][j] * s[j])}, ${num(R[2][j] * s[j])}, 0)`;
    const mat = `(${row(0)}, ${row(1)}, ${row(2)}, (${num(e.pos.x)}, ${num(e.pos.y)}, ${num(e.pos.z)}, 1))`;
    return `        def Xform "e${i}" (
            customData = {
                string name = "${usdEsc(e.name || 'element')}"
                string role = "${usdEsc(e.role || '')}"
            }
        )
        {
            matrix4d xformOp:transform = ${mat}
            uniform token[] xformOpOrder = ["xformOp:transform"]
${box}
        }`;
  }).join('\n');
  return `#usda 1.0
(
    defaultPrim = "Model"
    metersPerUnit = 0.001
    upAxis = "Z"
)

def Xform "Model" (
    doc = "Roksal WPC Studio – koordinate v mm (metersPerUnit 0.001)"
)
{
${blocks}
}
`;
}

// ZIP brez stiskanja, podatki poravnani na 64 bajtov (USDZ spec)
export function zipStoreAlignedBytes(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const padTo64 = (dataStart) => (64 - (dataStart % 64)) % 64;
  for (const f of files) {
    const nameBuf = enc.encode(f.name);
    const data = typeof f.content === 'string' ? enc.encode(f.content) : f.content;
    const crc = crc32(data);
    // dodatno polje poravna začetek podatkov na 64 bajtov (glava polja je vključena v pad)
    let pad = padTo64(offset + 30 + nameBuf.length);
    if (pad > 0 && pad < 4) pad += 64; // glava dodatnega polja potrebuje vsaj 4 bajte
    const extra = new Uint8Array(pad);
    const local = new Uint8Array(30 + nameBuf.length + pad);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBuf.length, true);
    dv.setUint16(28, pad, true);
    local.set(nameBuf, 30);
    if (pad >= 4) { dv.setUint16(30 + nameBuf.length, 0x7A7A, true); dv.setUint16(32 + nameBuf.length, pad - 4, true); }
    local.set(extra, 30 + nameBuf.length);
    chunks.push(local, data);
    const cen = new Uint8Array(46 + nameBuf.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBuf.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBuf, 46);
    central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true); ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of all) { out.set(c, o); o += c.length; }
  return out;
}
export function zipStoreAligned(files) {
  return new Blob([zipStoreAlignedBytes(files)], { type: 'model/vnd.usdz+zip' });
}

export function exportUSDZ() {
  const els = [];
  for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));
  const blob = zipStoreAligned([{ name: 'model.usda', content: buildUSDA() }]);
  dl(`model-${state.project.number || 'projekt'}.usdz`, blob, 'model/vnd.usdz+zip');
  return els.length;
}

// ================= IFC4 (BIM) =================
// ročno zapisan STEP (ISO 10303-21) z IFC4 shemo – brez zunanjih knjižnic.
// Enote: milimetri (IFCSIUNIT .MILLI. .METRE.), Z-up kot v modelu.
const IFC_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
const _guidUsed = new Set();
// čisti deterministični 22-mestni IFC GlobalId iz semena (brez stanja – uporabljata ga IFC in BCF!)
export function ifcGuidRaw(seed) {
  let h1 = 0x811c9dc5, h2 = 0x1000193;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = (Math.imul(h2 ^ (c + i * 131), 2654435761) + (h1 >>> 3)) >>> 0;
  }
  let out = '', h = h1;
  for (let i = 0; i < 22; i++) {
    h = (Math.imul(h ^ (h2 >>> (i % 28)), 1664525) + h2 + 1013904223) >>> 0;
    out += IFC_ALPHABET[(h >>> 8) & (i === 0 ? 3 : 63)]; // prvi znak: le 0–3 (IFC compressed GUID)
  }
  return out;
}
function ifcGuid(seed) {
  // unikatni GUID znotraj datoteke (ob trku dodamo sol) – vrne z navednicami
  for (let salt = 0; ; salt++) {
    const g = ifcGuidRaw(salt ? seed + '#' + salt : seed);
    if (!_guidUsed.has(g)) { _guidUsed.add(g); return "'" + g + "'"; }
  }
}
function ifcStr(s) {
  // ISO 10303-21: ne-ASCII znaki v \X2\...\X0\ (UTF-16 hex) zapisu
  let out = '';
  for (const ch of String(s ?? '')) {
    const c = ch.codePointAt(0);
    if (c === 0x27) out += "''";
    else if (c === 0x5C) out += '\\\\';
    else if (c >= 0x20 && c <= 0x7E) out += ch;
    else out += '\\X2\\' + c.toString(16).toUpperCase().padStart(4, '0') + '\\X0\\';
  }
  return "'" + out + "'";
}
const IFC_TYPE_BY_ROLE = {
  post: 'IfcColumn', steber: 'IfcColumn',
  handrail: 'IfcRailing', rocaj: 'IfcRailing', gate: 'IfcRailing',
  carrier: 'IfcBeam', nosilec: 'IfcBeam', stringer: 'IfcBeam',
  slab: 'IfcSlab',
  anchor: 'IfcFastener', screw: 'IfcFastener', clip: 'IfcFastener', pedestal: 'IfcFastener',
};

export function buildIFC() {
  const els = [];
  for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));
  _guidUsed.clear(); // isti projekt → isti GUID-i v vsakem izvozu
  const p = state.project || {};
  const n = [];
  const add = (line) => { n.push('#' + (n.length + 1) + '=' + line + ';'); return '#' + n.length; };

  const person = add(`IFCPERSON($,$,${ifcStr(p.author || 'Roksal')},$,$,$,$,$)`);
  const org = add(`IFCORGANIZATION($,${ifcStr('Roksal WPC Studio')},${ifcStr('WPC konstrukcije')},$,$)`);
  const pao = add(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = add(`IFCAPPLICATION(${org},'1.0','Roksal WPC Studio','ROKSAL-WPC')`);
  const oh = add(`IFCOWNERHISTORY(${pao},${app},$,.ADDED.,$,$,$,${Math.floor(Date.now() / 1000)})`);
  const uLen = add(`IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)`);
  const uAng = add(`IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)`);
  const units = add(`IFCUNITASSIGNMENT((${uLen},${uAng}))`);
  const origin = add(`IFCCARTESIANPOINT((0.,0.,0.))`);
  const dirZ = add(`IFCDIRECTION((0.,0.,1.))`);
  const dirX = add(`IFCDIRECTION((1.,0.,0.))`);
  const wcs = add(`IFCAXIS2PLACEMENT3D(${origin},${dirZ},${dirX})`);
  const place0 = add(`IFCLOCALPLACEMENT($,${wcs})`);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},$)`);
  const proj = add(`IFCPROJECT(${ifcGuid('project|' + (p.number || 'RS'))},${oh},${ifcStr(p.name || 'WPC projekt')},$,$,$,$,(${ctx}),${units})`);
  const site = add(`IFCSITE(${ifcGuid('site|' + (p.number || 'RS'))},${oh},${ifcStr('Lokacija')},$,$,${place0},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bld = add(`IFCBUILDING(${ifcGuid('building|' + (p.number || 'RS'))},${oh},${ifcStr('Objekt')},$,$,${place0},$,$,.ELEMENT.,$,$,$)`);
  const storey = add(`IFCBUILDINGSTOREY(${ifcGuid('storey|' + (p.number || 'RS'))},${oh},${ifcStr('Etaža 0')},$,$,${place0},$,$,.ELEMENT.,0.)`);
  add(`IFCRELAGGREGATES(${ifcGuid('agg-p')},${oh},$,$,${proj},(${site}))`);
  add(`IFCRELAGGREGATES(${ifcGuid('agg-s')},${oh},$,$,${site},(${bld}))`);
  add(`IFCRELAGGREGATES(${ifcGuid('agg-b')},${oh},$,$,${bld},(${storey}))`);

  const elemRefs = [];
  const propSets = [];
  els.forEach((e, i) => {
    const q = eulerQuatZYX(e.rot);
    const R = quatMat3(q);
    const L = e.L, W = e.W, H = e.H;
    // postavitev: sredina ohišja (0,0,H/2) se odšteje v lokalnem okvirju
    const ox = e.pos.x - R[0][2] * H / 2, oy = e.pos.y - R[1][2] * H / 2, oz = e.pos.z - R[2][2] * H / 2;
    const pt = add(`IFCCARTESIANPOINT((${real(ox)},${real(oy)},${real(oz)}))`);
    const ax = add(`IFCDIRECTION((${real(R[0][2])},${real(R[1][2])},${real(R[2][2])}))`);
    const rf = add(`IFCDIRECTION((${real(R[0][0])},${real(R[1][0])},${real(R[2][0])}))`);
    const a2p3 = add(`IFCAXIS2PLACEMENT3D(${pt},${ax},${rf})`);
    const place = add(`IFCLOCALPLACEMENT(${place0},${a2p3})`);
    const pt2 = add(`IFCCARTESIANPOINT((0.,0.))`);
    const a2p2 = add(`IFCAXIS2PLACEMENT2D(${pt2},$)`);
    const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,'R',${a2p2},${real(L)},${real(W)}))`);
    const dirE = add(`IFCDIRECTION((0.,0.,1.))`);
    const solid = add(`IFCEXTRUDEDAREASOLID(${prof},${wcs},${dirE},${real(H)})`);
    const rep = add(`IFCSHAPEREPRESENTATION(${ctx},'Body','SweptSolid',(${solid}))`);
    const shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
    const type = IFC_TYPE_BY_ROLE[e.role] || 'IfcBuildingElementProxy';
    const name = (e.name || 'element') + ' ' + (e.profile || '');
    const eref = add(`${type.toUpperCase()}(${ifcGuid('el|' + (e.id || i))},${oh},${ifcStr(name.trim())},$,$,${place},${shape},$,$)`);
    elemRefs.push(eref);
    const pv = [];
    if (e.role) pv.push(add(`IFCPROPERTYSINGLEVALUE('Rola',$,IFCLABEL(${ifcStr(e.role)}),$)`));
    if (e.profile) pv.push(add(`IFCPROPERTYSINGLEVALUE('Profil',$,IFCLABEL(${ifcStr(e.profile)}),$)`));
    if (e.genKey) pv.push(add(`IFCPROPERTYSINGLEVALUE('Modul',$,IFCLABEL(${ifcStr(e.genKey)}),$)`));
    pv.push(add(`IFCPROPERTYSINGLEVALUE('Dolzina_mm',$,IFCREAL(${real(L)}),$)`));
    pv.push(add(`IFCPROPERTYSINGLEVALUE('Sirina_mm',$,IFCREAL(${real(W)}),$)`));
    pv.push(add(`IFCPROPERTYSINGLEVALUE('Visina_mm',$,IFCREAL(${real(H)}),$)`));
    const pset = add(`IFCPROPERTYSET(${ifcGuid('ps|' + (e.id || i))},${oh},'Roksal:Podatki',$,(${pv.join(',')}))`);
    propSets.push([eref, pset]);
  });
  if (elemRefs.length) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${ifcGuid('rel-c')},${oh},$,$,(${elemRefs.join(',')}),${storey})`);
  for (const [eref, pset] of propSets) {
    add(`IFCRELDEFINESBYPROPERTIES(${ifcGuid('rel-p|' + eref)},${oh},$,$,(${eref}),${pset})`);
  }

  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('${(p.number || 'RS')}.ifc','${new Date().toISOString().slice(0, 19)}',(${ifcStr(p.author || 'Roksal')}),(${ifcStr('Roksal WPC Studio')}),'Roksal WPC Studio 1.0','Roksal WPC Studio','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${n.join('\n')}
ENDSEC;
END-ISO-10303-21;
`;
}

export function exportIFC() {
  const els = [];
  for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));
  dl(`model-${state.project.number || 'projekt'}.ifc`, buildIFC(), 'application/x-step');
  return els.length;
}

// ================= EXCEL (XLSX) =================
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colLetter = (n) => {
  let s = '';
  while (n >= 0) { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; }
  return s;
};
function sheetXML(rows) {
  const body = rows.map((row, ri) => {
    const cells = row.map((v, ci) => {
      const ref = `${colLetter(ci)}${ri + 1}`;
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
      const t = xmlEsc(v);
      return t ? `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>` : '';
    }).join('');
    return `<row r="${ri + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

export function buildXLSXSheetData() {
  const bom = computeBOM();
  const cut = computeCut();
  const off = (() => { try { return computeOffer(); } catch (e) { return null; } })();
  const sum = [
    ['Projekt', state.project?.name || ''],
    ['Št. projekta', state.project?.number || ''],
    ['Naročilo', state.order?.number || ''],
    ['Naročnik', state.project?.client || state.order?.customer || ''],
    ['Objekt', state.project?.objekt || state.order?.object || ''],
    ['Revizija', state.project?.rev || 'A'],
    ['Datum', new Date().toISOString().slice(0, 10)],
    [],
    ['Postavk kosovnice', bom.length],
    ['Potrebnih palic', cut.groups.reduce((s, g) => s + g.barsCount, 0)],
    ['Skupna masa (kg)', round(bom.reduce((s, r) => s + (r.mass || 0), 0), 1)],
  ];
  if (off) sum.push([], ['Neto (€)', off.net], ['DDV 22 % (€)', off.ddv], ['Skupaj z DDV (€)', off.total]);
  sum.push([], ['Opomba', 'Programska geometrija – nosilnost potrdi pooblaščeni inženir (statik).']);
  const kos = [['Št', 'Koda', 'Naziv', 'Prerez', 'Sloj', 'Dolžina kosa (mm)', 'Kosov', 'Enota', 'Skupna dolžina (mm)', 'Palic', 'Masa (kg)', 'Odpad (%)', 'Opomba']];
  const cutBy = new Map(cut.groups.map(g => [g.profile, g]));
  for (const r of bom) {
    const g = cutBy.get(r.profile || r.name);
    kos.push([r.pos, r.code, r.name, r.spec, r.group || '', r.pieceLenText, r.qty, r.unit, r.totalLen || '', g ? g.barsCount : '', r.mass || '', g ? g.wastePct : '', r.note || '']);
  }
  const raz = [['Profil', 'Palica', 'Standardna dolžina (mm)', 'Kosi (mm)', 'Porabljeno (mm)', 'Ostanek (mm)']];
  for (const g of cut.groups) {
    g.bars.forEach((b, i) => {
      const used = b.cuts.reduce((s, c) => s + c.len, 0) + Math.max(0, b.cuts.length - 1) * (cut.kerf || 0);
      raz.push([g.profile, i + 1, b.stockLen, b.cuts.map(c => `${c.label || ''} ${round(c.len)}`).join(' · '), round(used), round(b.remaining)]);
    });
    for (const oc of g.usedOffcuts || []) {
      raz.push([g.profile, 'skladišče', oc.len, oc.cuts.map(c => `${c.label || ''} ${round(c.len)}`).join(' · '), round(oc.len - oc.remaining), round(oc.remaining)]);
    }
  }
  return [['Povzetek', sum], ['Kosovnica', kos], ['Razrez', raz]];
}
// nabor datotek XLSX (za preizkuse in pakiranje)
export function buildXLSXFiles(sheets) {
  const files = [
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(([n], i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    },
    ...sheets.map(([, rows], i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: sheetXML(rows) })),
  ];
  return files;
}
export function buildXLSX() {
  return zipStore(buildXLSXFiles(buildXLSXSheetData()));
}
export function exportXLSX() {
  dl(`kosovnica-${state.project.number || 'projekt'}.xlsx`, buildXLSX());
  return true;
}

// ================= KONTURE RAZREZA (P2-3) =================
// Strojni razrez CSV je seznam kosov; kontura je geometrija, ki jo CNC
// dejansko potrebuje. G-kode NE izvazamo, ker bi potrebovali podatke o
// stroju (delovno območje, hitrosti, premer orodja) - brez njih bi bili
// parametri izmisljeni. Kontura je natancna in jo sprejme vsak CAM.
export function cutContourElements() {
  const els = allElements3D();
  const { contours, skipped } = cutContoursForElements(els);
  return { contours, skipped, groups: groupContours(contours) };
}

export function exportCutDXF(download = true) {
  const { contours, skipped, groups } = cutContourElements();
  const { text } = buildCutDXF(contours.map(c => ({ ...c, contour: c.contour })));
  if (download) dl(`konture-razreza-${state.project.number || 'projekt'}.dxf`, text, 'application/dxf');
  return { count: contours.length, groups: groups.length, skipped, text, summary: cutSummary(groups, skipped) };
}

export function exportCutSVG(download = true) {
  const { contours, skipped, groups } = cutContourElements();
  const { text } = buildCutSVG(contours);
  if (download) dl(`konture-razreza-${state.project.number || 'projekt'}.svg`, text, 'image/svg+xml');
  return { count: contours.length, groups: groups.length, skipped, text, summary: cutSummary(groups, skipped) };
}

// ================= gumbi v vmesniku =================
export function initExport() {
  const acts = {
    'ex-dxf': () => { exportDXF(); toast('DXF izvožen (mm)'); },
    'ex-svg': () => { exportSVG(); toast('SVG izvožen'); },
    'ex-stl': () => { exportSTL(); toast('STL izvožen (3D tisk)'); },
    'ex-3mf': () => { export3MF(); toast('3MF izvožen'); },
    'ex-step': () => { exportSTEP(); toast('STEP izvožen (površinski model)'); },
    'ex-step-brep': () => {
      const r = exportSTEPBRep();
      let msg = `STEP B-Rep izvožen: ${r.solids} trdnih teles, ${r.faces} ploskev`;
      if (r.skipped.length) msg += ` · ${r.skipped.length} elementov brez B-Rep (notranje luknje – INNER_BOUND ni podprt)`;
      toast(msg);
    },
    'ex-usdz': () => { const n = exportUSDZ(); toast(`USDZ izvožen: ${n} elementov (AR Quick Look na iPhone/iPad)`); },
    'ex-ifc': () => { const n = exportIFC(); toast(`IFC4 izvožen: ${n} elementov (BIM – Revit, Archicad, Blender)`); },
    'ex-cut-dxf': () => {
      const r = exportCutDXF();
      if (!r.count) { toast('Kontur razreza ni mogoče narediti: noben element nima prereza v katalogu. Podatkov ne izmišljujemo.'); return; }
      toast(`Konture razreza: ${r.groups} različnih kosov, ${r.count} kosov (DXF, sloja CUT_OUTER/CUT_HOLES)`);
    },
    'ex-cut-svg': () => {
      const r = exportCutSVG();
      if (!r.count) { toast('Kontur razreza ni mogoče narediti: noben element nima prereza v katalogu.'); return; }
      toast(`Konture razreza: ${r.groups} različnih kosov, ${r.count} kosov (SVG, mm)`);
    },
    'ex-pdf': () => { window.print(); },
  };
  for (const [id, fn] of Object.entries(acts)) el(id)?.addEventListener('click', fn);
  el('ex-glb')?.addEventListener('click', () => {
    // POZOR: exportGLB() je SINHRONA in vrne stevilo elementov, ne obljube.
    // Prej je klic uporabljal .then(), kar je vrglo "Xn(...).then is not a
    // function" in gumb GLB ni nikoli izvozil (napaka je bila prisotna ze
    // v main, najdena pri preverjanju prereza v 3D).
    try {
      const n = exportGLB();
      const t = el('toast');
      if (t) { t.textContent = `GLB izvožen: ${n} elementov (odpri v brskalniku, Blender, model-viewer)`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3400); }
    } catch (e) {
      const t = el('toast');
      if (t) { t.textContent = 'Izvoz GLB ni uspel'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3000); }
    }
  });
  el('ex-xlsx')?.addEventListener('click', () => {
    exportXLSX();
    const t = el('toast');
    if (t) { t.textContent = 'Excel datoteka pripravljena (Povzetek, Kosovnica, Razrez)'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
  });
  const runOfferPack = async () => {
    const docBtn = document.getElementById('doc-pdf');
    if (docBtn) docBtn.click();
    await new Promise(r => setTimeout(r, 900));
    const info = exportPackage();
    toast(`Paket za ponudbo pripravljen: PDF + ZIP (${info.files} datotek, ${info.bom} pozicij kosovnice)`);
  };
  el('ex-zip')?.addEventListener('click', () => {
    const info = exportPackage();
    toast(`Paket pripravljen: ${info.files} datotek (${info.bom} pozicij kosovnice, ${info.cuts} kosov razreza)`);
  });
  el('ex-offer-pack')?.addEventListener('click', runOfferPack);
  el('doc-offer-pack')?.addEventListener('click', runOfferPack);
  el('ex-preview')?.addEventListener('click', () => {
    document.querySelector('.osub[data-o="doc"]')?.click();
    toast('Tiskalni predogled: strani dokumentacije so pripravljene za tiskanje (PDF)');
  });
  el('im-dxf')?.addEventListener('change', (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const n = importDXFText(String(rd.result));
      toast(`DXF uvožen: ${n} elementov v aktivni pogled`);
    };
    rd.readAsText(f);
    ev.target.value = '';
  });
  el('im-step')?.addEventListener('change', (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const n = importSTEPText(String(rd.result));
      toast(n ? `STEP uvožen: ${n} teles v 3D model` : 'STEP ne vsebuje prepoznanih teles (B-Rep) ali površin (POLY_LOOP)');
    };
    rd.readAsText(f);
    ev.target.value = '';
  });
}
function circleFrom3(p) {
  const [a, b, c] = p;
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const ux = ((a.x * a.x + a.y * a.y) * (b.y - c.y) + (b.x * b.x + b.y * b.y) * (c.y - a.y) + (c.x * c.x + c.y * c.y) * (a.y - b.y)) / d;
  const uy = ((a.x * a.x + a.y * a.y) * (c.x - b.x) + (b.x * b.x + b.y * b.y) * (a.x - c.x) + (c.x * c.x + c.y * c.y) * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy);
  const deg = (v) => ((v * 180 / Math.PI) % 360 + 360) % 360;
  return { c: { x: ux, y: uy }, r, a0: deg(Math.atan2(a.y - uy, a.x - ux)), a1: deg(Math.atan2(c.y - uy, c.x - ux)) };
}
function toast(m) {
  const t = el('toast');
  if (!t) return;
  t.textContent = m;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}
