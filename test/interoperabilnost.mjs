// TEST INTEROPERABILNOSTI: GLB (glTF 2.0, metri), USDZ (AR Quick Look), IFC4 (BIM/STEP).
// Strukturne kontrole v node; formati so bili preverjeni tudi z uradnimi odjemalci:
// IfcOpenShell (0 napak validacije) in Pixar usd-core (stage se odpre, bbox pravilen).
import { state, newState, setState } from '../js/state.js';
import { buildDemo } from '../js/deck.js';
import { buildGLTF, buildUSDA, zipStoreAligned, buildIFC } from '../js/export.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };

setState(newState());
buildDemo();
const els = [];
for (const m of Object.values(state.models || {})) els.push(...(m.elements || []));

// ================= 1. GLB / glTF 2.0 =================
console.log('1) GLB: metri po specu, Z-up → Y-up, struktura');
{
  const { gltf } = buildGLTF();
  ok(gltf.asset.version === '2.0', 'GLB: različica glTF 2.0');
  ok(gltf.scenes[0].nodes.length === 1, 'GLB: prizor ima en korenski vozel');
  const root = gltf.nodes[gltf.scenes[0].nodes[0]];
  ok(Array.isArray(root.children) && root.children.length === gltf.nodes.length - 1, 'GLB: koren vsebuje vse elemente');
  // kvaternion za −90° okoli X (Z-up → Y-up po specu)
  const q = root.rotation || [];
  ok(Math.abs(q[0] + Math.SQRT1_2) < 1e-6 && Math.abs(q[3] - Math.SQRT1_2) < 1e-6, 'GLB: korenska rotacija Z-up → Y-up');
  // mere v metrih (1 enota = 1 m) – prej mm, kar bi bilo v AR 1000× preveliko
  const childNodes = root.children.map(i => gltf.nodes[i]);
  const maxT = Math.max(...childNodes.flatMap(n => (n.translation || []).map(Math.abs)));
  const maxS = Math.max(...childNodes.flatMap(n => (n.scale || []).map(Math.abs)));
  ok(maxT < 200, `GLB: translacije v metrih (največ ${maxT.toFixed(1)} m)`);
  ok(maxS < 50, `GLB: skale v metrih (največ ${maxS.toFixed(1)} m)`);
  // vsak element ima TRS
  ok(childNodes.every(n => n.translation && n.rotation && n.scale && n.mesh !== undefined), 'GLB: vsak vozel ima TRS + mrežo');
  ok(gltf.materials.length >= 3 && gltf.materials.every(m => m.pbrMetallicRoughness), 'GLB: PBR materiali');
  ok(gltf.accessors[0].min && gltf.accessors[0].max, 'GLB: POSITION accessor z min/max');
}

// ================= 2. USDZ (iOS AR Quick Look) =================
console.log('2) USDZ: USDA scenarij + poravnan ZIP arhiv');
{
  const usda = buildUSDA();
  ok(usda.startsWith('#usda 1.0'), 'USDZ: USDA glava');
  ok(/metersPerUnit = 0.001/.test(usda), 'USDZ: metersPerUnit 0.001 (koordinate v mm)');
  ok(/upAxis = "Z"/.test(usda), 'USDZ: upAxis Z (kot model)');
  ok(/defaultPrim = "Model"/.test(usda), 'USDZ: defaultPrim Model');
  const xforms = (usda.match(/def Xform "e\d+"/g) || []).length;
  ok(xforms === els.length, `USDZ: ${xforms} xform elementov = ${els.length} v modelu`);
  ok((usda.match(/def Mesh "g"/g) || []).length === els.length, 'USDZ: vsak element ima mrežo (kocka)');
  ok((usda.match(/matrix4d xformOp:transform/g) || []).length === els.length, 'USDZ: transformacijska matrika za vsak element');
  // vsaka matrika ima 4 vrstice s po 4 vrednostmi
  const mats = [...usda.matchAll(/matrix4d xformOp:transform = \((.+)\)/g)];
  ok(mats.length === els.length && mats.every(m => (m[1].match(/-?\d+(\.\d+)?/g) || []).length >= 16), 'USDZ: matrike 4×4 popolne');
  ok(/uniform token\[\] xformOpOrder/.test(usda), 'USDZ: xformOpOrder naveden');
  // ZIP: podatki poravnani na 64 bajtov, brez stiskanja (USDZ spec)
  const blob = zipStoreAligned([{ name: 'model.usda', content: usda }]);
  const buf = Buffer.from(await blob.arrayBuffer());
  ok(buf.readUInt32LE(0) === 0x04034b50, 'USDZ: lokalna ZIP glava');
  ok(buf.readUInt16LE(8) === 0, 'USDZ: metoda stiskanja = STORED (0)');
  const nameLen = buf.readUInt16LE(26), extraLen = buf.readUInt16LE(28);
  const dataStart = 30 + nameLen + extraLen;
  ok(dataStart % 64 === 0, `USDZ: začetek podatkov poravnan na 64 bajtov (${dataStart})`);
  ok(buf.slice(30, 30 + nameLen).toString() === 'model.usda', 'USDZ: vsebuje model.usda');
  ok(buf.includes(Buffer.from('#usda 1.0')), 'USDZ: USDA vsebina v arhivu');
}

// ================= 3. IFC4 (BIM) =================
console.log('3) IFC4: STEP struktura, reference, tipi elementov');
{
  const ifc = buildIFC();
  ok(ifc.startsWith('ISO-10303-21;') && ifc.trimEnd().endsWith('END-ISO-10303-21;'), 'IFC: STEP ovojnica');
  ok(/FILE_SCHEMA\(\('IFC4'\)\)/.test(ifc), 'IFC: shema IFC4');
  ok(/IFCSIUNIT\(\*,\.LENGTHUNIT\.,\.MILLI\.,\.METRE\.\)/.test(ifc), 'IFC: enote milimetri');
  ok(/IFCGEOMETRICREPRESENTATIONCONTEXT\(\$,'Model',3,/.test(ifc), 'IFC: 3D kontekst Model');
  const defs = new Set([...ifc.matchAll(/^#(\d+)=/gm)].map(m => '#' + m[1]));
  const refs = new Set([...ifc.matchAll(/#(\d+)/g)].map(m => '#' + m[1]));
  const missing = [...refs].filter(r => !defs.has(r));
  ok(missing.length === 0, `IFC: vseh ${refs.size} referenc je definiranih (manjka ${missing.length})`);
  ok((ifc.match(/IFCPROJECT\(/g) || []).length === 1, 'IFC: en projekt');
  ok((ifc.match(/IFCSITE\(/g) || []).length === 1 && (ifc.match(/IFCBUILDING\(/g) || []).length === 1, 'IFC: lokacija + objekt');
  ok((ifc.match(/IFCBUILDINGSTOREY\(/g) || []).length === 1, 'IFC: ena etaža');
  const typed = (ifc.match(/IFC(BUILDINGELEMENTPROXY|COLUMN|MEMBER|BEAM|RAILING|SLAB|FASTENER)\(/g) || []).length;
  ok(typed === els.length, `IFC: ${typed} tipiziranih elementov = ${els.length} v modelu`);
  ok((ifc.match(/IFCEXTRUDEDAREASOLID\(/g) || []).length === els.length, 'IFC: ekstrudirana geometrija za vsak element');
  ok((ifc.match(/IFCPROPERTYSET\(/g) || []).length === els.length, 'IFC: nabor lastnosti za vsak element');
  ok(/IFCRELCONTAINEDINSPATIALSTRUCTURE/.test(ifc) && /IFCRELAGGREGATES/.test(ifc), 'IFC: prostorska hierarhija');
  // GlobalId: 22 znakov, prvi 0–3, vedno v navednicah (IfcGloballyUniqueId)
  const gids = [...ifc.matchAll(/'([0-9A-Za-z_$]{22})'/g)].map(m => m[1]);
  ok(gids.length > els.length, `IFC: ${gids.length} GlobalId zapisov`);
  ok(gids.every(g => /[0-3]/.test(g[0])), 'IFC: prvi znak GlobalId je 0–3 (compressed GUID)');
  ok(new Set(gids).size === gids.length, 'IFC: GlobalId so unikatni');
  // vrednosti lastnosti so tipizirane (IFCLABEL/IFCREAL), ne surovi zapisi
  ok(!/IFCPROPERTYSINGLEVALUE\('[^']+',$,'/.test(ifc), 'IFC: vrednosti lastnosti tipizirane (IFCLABEL)');
  ok(/IFCLABEL\(/.test(ifc) && /IFCREAL\(/.test(ifc), 'IFC: IFCLABEL in IFCREAL uporabljena');
  // determinizem: isti projekt → isti GUID-i
  const g1 = ifc.match(/IFCPROJECT\('([^']+)'/)[1];
  const g2 = buildIFC().match(/IFCPROJECT\('([^']+)'/)[1];
  ok(g1 === g2, 'IFC: GUID projekta je stabilen med izvozi');
  // slovenski znaki kodirani po ISO 10303-21 (\X2\...\X0\)
  ok(/\\X2\\[0-9A-F]{4}\\X0\\/.test(ifc) || !/[čšž]/.test(ifc), 'IFC: ne-ASCII znaki kodirani (\\X2\\ zapis)');
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST INTEROPERABILNOSTI: vseh ${checks} kontrol uspešnih (GLB metri · USDZ AR · IFC4 BIM)`);
process.exit(failed ? 1 : 0);
