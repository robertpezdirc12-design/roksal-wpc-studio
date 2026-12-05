// Izvoz in uvoz: PDF (tisk), SVG, DXF, STEP (površinski FACETED), STL, 3MF.
// Uvoz: DXF (LINE, CIRCLE, ARC, TEXT, LWPOLYLINE), STEP (POLY_LOOP površine).
// Geometrija je v MM (glavna proizvodna enota).
import { uid, round } from './geometry.js';
import { state, activeView, addEntities, commit } from './state.js';
import { MATERIALS } from './model3d.js';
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
function dxfPair(code, value) { return `${code}\n${value}\n`; }
export function exportDXF(viewId = null) {
  const views = viewId ? [state.views.find(v => v.id === viewId)] : state.views;
  let out = dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES');
  for (const v of views) {
    if (!v) continue;
    for (const e of v.entities) {
      const layer = (e.layer || '0').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().slice(0, 31) || '0';
      if (e.type === 'line') {
        out += dxfPair(0, 'LINE') + dxfPair(8, layer)
          + dxfPair(10, e.pts[0].x) + dxfPair(20, -e.pts[0].y)
          + dxfPair(11, e.pts[1].x) + dxfPair(21, -e.pts[1].y);
      } else if (e.type === 'circle') {
        out += dxfPair(0, 'CIRCLE') + dxfPair(8, layer)
          + dxfPair(10, e.pts[0].x) + dxfPair(20, -e.pts[0].y) + dxfPair(40, e.r);
      } else if (e.type === 'arc') {
        const g = circleFrom3(e.pts);
        if (g) {
          out += dxfPair(0, 'ARC') + dxfPair(8, layer)
            + dxfPair(10, g.c.x) + dxfPair(20, -g.c.y) + dxfPair(40, g.r)
            + dxfPair(50, g.a0) + dxfPair(51, g.a1);
        }
      } else if (e.type === 'text') {
        out += dxfPair(0, 'TEXT') + dxfPair(8, layer)
          + dxfPair(10, e.pts[0].x) + dxfPair(20, -e.pts[0].y)
          + dxfPair(40, e.height || 150) + dxfPair(1, e.text || '');
      } else if (e.type === 'poly' || e.type === 'rect') {
        const pts = e.type === 'rect'
          ? [e.pts[0], { x: e.pts[1].x, y: e.pts[0].y }, e.pts[1], { x: e.pts[0].x, y: e.pts[1].y }]
          : e.pts;
        out += dxfPair(0, 'LWPOLYLINE') + dxfPair(8, layer) + dxfPair(90, pts.length)
          + dxfPair(70, e.closed || e.type === 'rect' ? 1 : 0);
        for (const p of pts) out += dxfPair(10, p.x) + dxfPair(20, -p.y);
      }
    }
  }
  out += dxfPair(0, 'ENDSEC') + dxfPair(0, 'EOF');
  dl(`risbe-${state.project.number || 'projekt'}.dxf`, out, 'application/dxf');
  return out;
}

// ================= DXF (uvoz) =================
export function parseDXF(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);
  const ents = [];
  let cur = null;
  for (const [codeS, value] of pairs) {
    const code = parseInt(codeS, 10);
    if (code === 0) {
      if (cur) ents.push(cur);
      const t = value.trim().toUpperCase();
      cur = ['LINE', 'CIRCLE', 'ARC', 'TEXT', 'LWPOLYLINE', 'POLYLINE'].includes(t) ? { type: t, data: {} } : null;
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
export function exportSTL() {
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
  dl(`model-${state.project.number || '3d'}.stl`, out, 'model/stl');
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
    const data = enc.encode(f.content);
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
export function exportSTEP() {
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
FILE_NAME('${state.project.number || 'model'}.step','${new Date().toISOString().slice(0, 10)}',['Roksal'],['Roksal'],'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
${lines.join('\n')}
ENDSEC;
END-ISO-10303-21;`;
  dl(`model-${state.project.number || '3d'}.step`, content, 'application/step');
  return content;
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
export function importSTEPText(text) {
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
  const readme = [
    `PAKET ZA NAROČILO – ${p.name} (${p.number || ''})`,
    `Naročilo: ${state.order?.number || '—'} · revizija: ${p.rev || 'A'} · datum: ${new Date().toISOString().slice(0, 10)}`,
    '',
    'Vsebine: projekt.json (celoten model), kosovnica.csv, razrez.csv, risbe.dxf (2D), model.stl / model.step (3D).',
    'Mere so v milimetrih (MM).',
    '',
    'OPOZORILO: programska oprema preverja geometrijo; statično zasnovo potrdi pooblaščeni inženir.',
  ].join('\n');
  const zip = zipStore([
    { name: 'projekt.json', content: exportJSONSafe() },
    { name: 'kosovnica.csv', content: bomCSV },
    { name: 'razrez.csv', content: cutCSV },
    { name: 'risbe.dxf', content: exportDXF() },
    { name: 'model.stl', content: exportSTL() },
    { name: 'model.step', content: exportSTEP() },
    { name: 'PREBERI-ME.txt', content: readme },
  ]);
  dl(`paket-${p.number || 'projekt'}-${p.rev || 'A'}.zip`, zip);
  return { files: 7, bom: bom.length, cuts: cut.groups.reduce((s, g) => s + g.cuts.length, 0) };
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
  const nodes = els.map((e, i) => {
    const q = eulerQuatZYX(e.rot);
    return {
      name: e.name || ('element-' + i),
      mesh: matOf(e.material),
      translation: [e.pos.x, e.pos.y, e.pos.z],
      rotation: q,
      scale: [e.L, e.W, e.H],
    };
  });
  const binParts = [];
  const push = (arr, Type) => { const b = new Uint8Array(new Type(arr).buffer); binParts.push(b); return b; };
  const posB = push(V, Float32Array);
  const nrmB = push(N, Float32Array);
  const idxB = push(I, Uint16Array);
  const acc = (buf, type, count, extra) => ({ bufferView: buf, componentType: type, count, ...extra });
  const gltf = {
    asset: { version: '2.0', generator: 'Roksal WPC Studio' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: mats.map((col, mi) => ({
      name: 'material-' + mi,
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: mi }],
    })),
    materials: mats.map((col, mi) => ({
      name: 'mat-' + mi,
      pbrMetallicRoughness: { baseColorFactor: col, metallicFactor: 0.1, roughnessFactor: 0.8 },
    })),
    accessors: [
      { ...acc(0, 5126, 24), type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: I.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posB.length, target: 34962 },
      { buffer: 0, byteOffset: posB.length, byteLength: nrmB.length, target: 34962 },
      { buffer: 0, byteOffset: posB.length + nrmB.length, byteLength: idxB.length, target: 34963 },
    ],
    buffers: [{ byteLength: posB.length + nrmB.length + idxB.length }],
  };
  return { gltf, bin: new Blob(binParts) };
}

export function exportGLB() {
  const { gltf, bin } = buildGLTF();
  const enc = new TextEncoder();
  let json = enc.encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.length % 4)) % 4;
  if (jsonPad) json = new Uint8Array([...json, ...new Array(jsonPad).fill(32)]);
  return bin.arrayBuffer().then((buf) => {
    const binPad = (4 - (buf.byteLength % 4)) % 4;
    const binChunk = new Uint8Array(buf.byteLength + binPad);
    binChunk.set(new Uint8Array(buf), 0);
    const total = 12 + 8 + json.length + 8 + binChunk.length;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(16, json.length, true); dv.setUint32(20, 0x4E4F534A, true);
    out.set(json, 24);
    const bOff = 24 + json.length;
    dv.setUint32(bOff, binChunk.length, true); dv.setUint32(bOff + 4, 0x004E4942, true);
    out.set(binChunk, bOff + 8);
    dl(`model-${state.project.number || 'projekt'}.glb`, out, 'model/gltf-binary');
    return gltf.nodes.length;
  });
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
  dl(`kosovnica-${state.project.number || 'projekt'}.xlsx`, zipStore(buildXLSX()));
  return true;
}

// ================= gumbi v vmesniku =================
export function initExport() {
  const acts = {
    'ex-dxf': () => { exportDXF(); toast('DXF izvožen (mm)'); },
    'ex-svg': () => { exportSVG(); toast('SVG izvožen'); },
    'ex-stl': () => { exportSTL(); toast('STL izvožen (3D tisk)'); },
    'ex-3mf': () => { export3MF(); toast('3MF izvožen'); },
    'ex-step': () => { exportSTEP(); toast('STEP izvožen (površinski model)'); },
    'ex-pdf': () => { window.print(); },
  };
  for (const [id, fn] of Object.entries(acts)) el(id)?.addEventListener('click', fn);
  el('ex-glb')?.addEventListener('click', () => {
    exportGLB().then((n) => {
      const t = el('toast');
      if (t) { t.textContent = `GLB izvožen: ${n} elementov (odpri v brskalniku, Blender, model-viewer)`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3400); }
    }).catch(() => {
      const t = el('toast');
      if (t) { t.textContent = 'Izvoz GLB ni uspel'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3000); }
    });
  });
  el('ex-xlsx')?.addEventListener('click', () => {
    exportXLSX();
    const t = el('toast');
    if (t) { t.textContent = 'Excel datoteka pripravljena (Povzetek, Kosovnica, Razrez)'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3200); }
  });
  el('ex-zip')?.addEventListener('click', () => {
    const info = exportPackage();
    toast(`Paket pripravljen: ${info.files} datotek (${info.bom} pozicij kosovnice, ${info.cuts} kosov razreza)`);
  });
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
      toast(n ? `STEP uvožen: ${n} teles v 3D model` : 'STEP ne vsebuje prepoznanih površin (POLY_LOOP)');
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
