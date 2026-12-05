// BCF 2.1 (BIM Collaboration Format, buildingSMART): ugotovitve kontrole kakovosti
// → teme z vidiki (kamera + komponente), ki v BIM orodjih (BIMcollab, Solibri, Revit)
// razrešijo elemente prek ENAKIH IfcGuid kot naš IFC4 izvoz. ZIP: bcf.version,
// extensions.xml in mapa {guid}/ z markup.bcf, {vp}.bcfv in snapshot.png.
import { state } from './state.js';
import { zipStore, ifcGuidRaw } from './export.js';
import { runChecks } from './kontrola.js';

const xesc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// determinističen UUID (oblika v4: 8-4-4-4-12) – BCF tip Guid zahteva UUID zapis
function uuidFromSeed(seed) {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = (Math.imul(h2 + c * (i + 11), 2654435761) ^ (h1 >>> 5)) >>> 0;
  }
  let hex = '', h = h1;
  for (let i = 0; i < 32; i++) {
    h = (Math.imul(h ^ (h2 >>> (i % 24)), 1664525) + h2 + 1013904223) >>> 0;
    hex += ((h >>> 8) & 15).toString(16);
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function allElements() {
  const els = [];
  for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));
  return els;
}

// kamera: pogled proti središču ohišja elementov (mm, Z-up – koordinate IFC)
function cameraFor(els) {
  let minx = Infinity, miny = Infinity, minz = Infinity, maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
  const use = els.length ? els : allElements();
  for (const e of use) {
    minx = Math.min(minx, e.pos.x - e.L / 2); maxx = Math.max(maxx, e.pos.x + e.L / 2);
    miny = Math.min(miny, e.pos.y - e.W / 2); maxy = Math.max(maxy, e.pos.y + e.W / 2);
    minz = Math.min(minz, e.pos.z - e.H / 2); maxz = Math.max(maxz, e.pos.z + e.H / 2);
  }
  if (!isFinite(minx)) { minx = miny = minz = 0; maxx = maxy = maxz = 1000; }
  const c = { x: (minx + maxx) / 2, y: (miny + maxy) / 2, z: (minz + maxz) / 2 };
  const d = Math.max(500, Math.hypot(maxx - minx, maxy - miny, maxz - minz));
  const k = d * 0.75 + 500;
  const p = { x: c.x + k * 0.72, y: c.y - k * 0.66, z: c.z + k * 0.5 };
  const dir = { x: c.x - p.x, y: c.y - p.y, z: c.z - p.z };
  const dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
  return { p, dir: { x: dir.x / dl, y: dir.y / dl, z: dir.z / dl }, up: { x: 0, y: 0, z: 1 } };
}

const pxml = (tag, p) => `<${tag}><X>${p.x}</X><Y>${p.y}</Y><Z>${p.z}</Z></${tag}>`;

// 1×1 PNG (namizni testi nimajo platna) – veljaven PNG, če posnetka ni mogoče posneti
const PNG_1PX_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function b64bytes(b64) {
  const bin = (typeof atob !== 'undefined' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function snapshotPNG() {
  try {
    const canvas = typeof document !== 'undefined' ? document.getElementById('m3-canvas') : null;
    if (canvas && canvas.width > 0) {
      const maxSide = 1500;
      const sc = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
      const tmp = document.createElement('canvas');
      tmp.width = Math.max(1, Math.round(canvas.width * sc));
      tmp.height = Math.max(1, Math.round(canvas.height * sc));
      tmp.getContext('2d').drawImage(canvas, 0, 0, tmp.width, tmp.height);
      const dataUrl = tmp.toDataURL('image/png');
      return b64bytes(dataUrl.split(',')[1] || PNG_1PX_B64);
    }
  } catch (e) { /* platno ni na voljo */ }
  return b64bytes(PNG_1PX_B64);
}

export function buildBCF() {
  const p = state.project || {};
  const findings = runChecks().filter(f => f.status !== 'ok');
  const els = allElements();
  const byId = new Map(els.map((e, i) => [e.id, { e, i }]));
  const now = new Date().toISOString();
  const author = 'Roksal WPC Studio';
  const projG = ifcGuidRaw('project|' + (p.number || 'RS'));

  const files = [];
  files.push({
    name: 'bcf.version',
    content: `<?xml version="1.0" encoding="UTF-8"?>\n<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>`,
  });
  files.push({
    name: 'extensions.xml',
    content: `<?xml version="1.0" encoding="UTF-8"?>
<Extensions>
  <TopicType><Extension>Issue</Extension></TopicType>
  <TopicStatus><Extension>Open</Extension><Extension>Closed</Extension></TopicStatus>
  <Priority><Extension>High</Extension><Extension>Normal</Extension><Extension>Low</Extension></Priority>
  <TopicLabel><Extension>Kontrola kakovosti</Extension></TopicLabel>
  <Stage><Extension>Projektiranje</Extension><Extension>Izvedba</Extension><Extension>Montaža</Extension></Stage>
</Extensions>`,
  });

  const topics = findings.length ? findings : [{ id: 'povzetek', name: 'Kontrola kakovosti – povzetek', status: 'ok', detail: 'Vse kontrole so opravljene brez odprtih ugotovitev.', fix: '', refs: [] }];
  for (const f of topics) {
    const topicGuid = uuidFromSeed('bcf|' + f.id);
    const vpGuid = uuidFromSeed('bcfvp|' + f.id);
    const cGuid = uuidFromSeed('bcfc|' + f.id);
    // komponente: elementi iz ugotovitve (isti IfcGuid kot v IFC4 izvozu)
    const refEls = (f.refs || []).map(id => byId.get(id)).filter(Boolean).map(x => ({ ...x.e }));
    const cam = cameraFor(refEls.length ? refEls : []);
    const status = f.status === 'pregled' ? 'PREGLED PROJEKTANTA' : f.status === 'ocenjeno' ? 'OCENJENO' : 'PREVERJENO';
    const priority = f.status === 'pregled' ? 'High' : f.status === 'ocenjeno' ? 'Normal' : 'Low';

    files.push({
      name: `${topicGuid}/markup.bcf`,
      content: `<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Header>
    <File IfcProject="${projG}" IsExternal="true"><Filename>${xesc(p.number || 'projekt')}.ifc</Filename></File>
  </Header>
  <Topic Guid="${topicGuid}" TopicType="Issue" TopicStatus="Open">
    <Title>${xesc(f.name)}</Title>
    <Priority>${priority}</Priority>
    <CreationDate>${now}</CreationDate>
    <CreationAuthor>${author}</CreationAuthor>
    <Description>${xesc(f.detail)}${f.fix ? ' — Priporočeni ukrep: ' + xesc(f.fix) : ''}</Description>
    <Labels>Kontrola kakovosti</Labels>
    <Labels>${status}</Labels>
  </Topic>
  <Comment Guid="${cGuid}">
    <Date>${now}</Date>
    <Author>${author}</Author>
    <Comment>Ugotovitev kontrole kakovosti (${status}).${f.fix ? ' Ukrep: ' + xesc(f.fix) : ''}</Comment>
    <Viewpoint Guid="${vpGuid}"/>
  </Comment>
  <Viewpoints Guid="${vpGuid}">
    <Viewpoint>${vpGuid}.bcfv</Viewpoint>
    <Snapshot>snapshot.png</Snapshot>
    <Index>0</Index>
  </Viewpoints>
</Markup>`,
    });

    const comps = refEls.map((e, i) => {
      const g = ifcGuidRaw('el|' + (e.id || i));
      return `<Component IfcGuid="${g}"><OriginatingSystem>${author}</OriginatingSystem><AuthoringToolId>${xesc(e.id || '')}</AuthoringToolId></Component>`;
    }).join('');
    files.push({
      name: `${topicGuid}/${vpGuid}.bcfv`,
      content: `<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${vpGuid}">
  <Components>
    ${comps ? `<Selection>${comps}</Selection>` : ''}
    <Visibility DefaultVisibility="true"/>
  </Components>
  <PerspectiveCamera>
    ${pxml('CameraViewPoint', cam.p)}
    ${pxml('CameraDirection', cam.dir)}
    ${pxml('CameraUpVector', cam.up)}
    <FieldOfView>60</FieldOfView>
  </PerspectiveCamera>
</VisualizationInfo>`,
    });
    files.push({ name: `${topicGuid}/snapshot.png`, content: snapshotPNG() });
  }
  return { files, count: topics.length };
}

export function exportBCF() {
  const { files, count } = buildBCF();
  const blob = zipStore(files);
  const name = `opombe-${state.project?.number || 'projekt'}.bcfzip`;
  if (typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  return count;
}
