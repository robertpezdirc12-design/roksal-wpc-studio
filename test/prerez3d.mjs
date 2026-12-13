// TEST PREREZ PROFILA V 3D (P1-2, minimalna različica)
//
// Ozadje: Roksal je vsak element izvažal kot ENOTNO KOCKO, skalirano na
// L × W × H. Profil z dejanskim prerezom (ročaj z utorom 53×30) se v 3D
// ni videl - utor je izginil.
//
// Ta test preverja:
//   1) prerez -> pravokotniki (ploščina se ujema s sectionArea)
//   2) prerez -> 3D mreža (volumen = ploščina × dolžina)
//   3) GLB je VELJAVEN po glTF specifikaciji (struktura, če validator ni na voljo)
//   4) elementi BREZ prereza ostanejo kocka (39 od 40 profilov nima podatkov)
//
// Pomembno: prerez je NEOBVEZEN. Podatkov ne izmišljujemo.
import assert from 'node:assert/strict';
import { sectionToRects, prismMesh, prismVolume, sectionForElement, prismMeshFromSection } from '../js/prism3d.js';
import { sectionArea, state, applyCatalogData } from '../js/state.js';
import { buildGLTF } from '../js/export.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

applyCatalogData(null, true);

// ============ 1. PREREZ -> PRAVOKOTNIKI ============
console.log('1) Prerez -> pravokotniki (ploščina se ujema)');
{
  // Ročaj 92 × 45 z utorom 53 × 30, odprt navzdol
  const rocaj = { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] };
  const rects = sectionToRects(rocaj);
  ok(Array.isArray(rects) && rects.length === 3, `ročaj: 3 pravokotniki (${rects.length})`);
  const ploscina = rects.reduce((s, r) => s + (r.y1 - r.y0) * (r.z1 - r.z0), 0);
  ok(near(ploscina, sectionArea(rocaj), 0.5), `ploščina ${ploscina} = sectionArea ${sectionArea(rocaj)}`);
  ok(near(ploscina, 92 * 45 - 53 * 30, 0.5), `ploščina = 4140 - 1590 = 2550 (${ploscina})`);

  // Poln prerez brez lukenj -> 1 pravokotnik
  const poln = { w: 140, h: 21, holes: [] };
  const r2 = sectionToRects(poln);
  ok(r2.length === 1, `poln prerez: 1 pravokotnik (${r2.length})`);
  ok(near((r2[0].y1 - r2[0].y0) * (r2[0].z1 - r2[0].z0), 2940), 'poln prerez: 2940 mm²');

  // Brez prereza -> null (kocka)
  ok(sectionToRects(null) === null, 'null -> null');
  ok(sectionToRects({}) === null, '{} -> null');
  ok(sectionToRects({ w: 0, h: 10 }) === null, 'nična širina -> null');

  // Luknja, ki se dotika roba: spodnji trak izpade, a ploščina ostane pravilna
  const odprt = { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] };
  const r3 = sectionToRects(odprt);
  ok(near(r3.reduce((s, r) => s + (r.y1 - r.y0) * (r.z1 - r.z0), 0), sectionArea(odprt), 0.5),
    'utor odprt na rob: ploščina pravilna');
}

// ============ 2. PREREZ -> 3D MREŽA ============
console.log('2) Prerez -> 3D mreža (volumen = ploščina × dolžina)');
{
  const rocaj = { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] };
  const L = 3000;
  const m = prismMesh(rocaj, L);
  ok(m !== null, 'mreža se zgradi');
  ok(m.positions.length === m.normals.length, `vrhovi in normale se ujemajo (${m.positions.length})`);
  ok(m.positions.length % 3 === 0, 'vrhovi so v trojicah');
  ok(m.indices.length % 6 === 0, `indeksi so v šestih (${m.indices.length})`);
  ok(m.positions.length === 72 * 3, `3 pravokotniki × 24 vrhov = 72 (${m.positions.length / 3})`);

  const pricakovano = sectionArea(rocaj) * L;
  ok(near(m.volume, pricakovano, pricakovano * 1e-6), `volumen ${m.volume} = ploščina × L ${pricakovano}`);

  // Vsi indeksi so v mejah
  const najvecji = Math.max(...m.indices);
  ok(najvecji < m.positions.length / 3, `indeksi v mejah (${najvecji} < ${m.positions.length / 3})`);

  // Geometrija je znotraj pričakovanega obsega
  let maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < m.positions.length; i += 3) {
    maxX = Math.max(maxX, m.positions[i]);
    minY = Math.min(minY, m.positions[i + 1]);
    maxY = Math.max(maxY, m.positions[i + 1]);
  }
  ok(near(maxX, L / 2, 0.01), `dolžina po X = L/2 (${maxX})`);
  ok(near(maxY - minY, 92, 0.01), `širina prereza 92 (${maxY - minY})`);

  // Brez prereza ni mreže
  ok(prismMesh(null, 1000) === null, 'brez prereza -> null');
  ok(prismMesh(rocaj, 0) === null, 'ničelna dolžina -> null');
  ok(prismVolume(rocaj, 0) === 0, 'volumen pri ničelni dolžini = 0');
}

// ============ 3. IZBIRA: KDAJ UPORABI PREREZ ============
console.log('3) Kdaj uporabi prerez (ne izmišljuj podatkov)');
{
  const s92 = { w: 92, h: 45, holes: [] };
  ok(sectionForElement({ section: s92, W: 92, H: 45, L: 1000 }) !== null, 'ujemanje W/H -> prerez se uporabi');
  ok(sectionForElement({ section: s92, W: 140, H: 45, L: 1000 }) === null, 'neujemanje širine -> kocka');
  ok(sectionForElement({ section: s92, W: 92, H: 21, L: 1000 }) === null, 'neujemanje višine -> kocka');
  ok(sectionForElement({ section: null, W: 92, H: 45, L: 1000 }) === null, 'brez prereza -> kocka');
  ok(sectionForElement({ section: s92, W: 92, H: 45, L: 0 }) === null, 'ničelna dolžina -> kocka');
  ok(sectionForElement(null) === null, 'null element -> null');

  // 1 mm tolerance
  ok(sectionForElement({ section: s92, W: 92.5, H: 45.4, L: 1000 }) !== null, '1 mm odstopanje je dopuščeno');
  ok(sectionForElement({ section: s92, W: 94, H: 45, L: 1000 }) === null, '2 mm odstopanje ni dopuščeno');
}

// ============ 4. GLB STRUKTURA JE VELJAVNA ============
console.log('4) GLB struktura (prerezi + kocke skupaj)');
{
  state.models = {
    t: {
      genKey: 'deck', elements: [
        { id: 'r1', role: 'board', genKey: 'deck', name: 'Ročaj', material: 'wpc', pos: { x: 0, y: 0, z: 0 }, L: 3000, W: 92, H: 45, rot: { x: 0, y: 0, z: 0 }, section: { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] } },
        { id: 'd1', role: 'board', genKey: 'deck', name: 'Deska', material: 'wpc', pos: { x: 1000, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 }, section: null },
      ],
    },
  };
  const { gltf, bin } = buildGLTF();
  const N = gltf.nodes.length, M = gltf.meshes.length, A = gltf.accessors.length, BV = gltf.bufferViews.length;

  ok(N === 3, `3 vozli (2 elementa + koren) (${N})`);
  ok(M === 2, `2 mesha (kocka + prizma) (${M})`);
  ok(A === 6, `6 accessorjev (3 kocka + 3 prizma) (${A})`);
  ok(BV === 6, `6 bufferView (${BV})`);
  ok(bin.length === gltf.buffers[0].byteLength, `bin ${bin.length} = buffers.byteLength ${gltf.buffers[0].byteLength}`);

  // Vsak bufferView znotraj buffera in poravnan na 4
  let bvOk = true, poravnava = true;
  for (const bv of gltf.bufferViews) {
    if (bv.byteOffset + bv.byteLength > gltf.buffers[0].byteLength) bvOk = false;
    if (bv.byteOffset % 4 !== 0) poravnava = false;
  }
  ok(bvOk, 'vsi bufferView znotraj buffera');
  ok(poravnava, 'vsi bufferView poravnani na 4 bajte');

  // Vsak accessor ustreza svojemu bufferView
  let accOk = true;
  for (const a of gltf.accessors) {
    const bv = gltf.bufferViews[a.bufferView];
    if (!bv) { accOk = false; continue; }
    const bVel = a.componentType === 5126 ? 4 : a.componentType === 5123 ? 2 : 4;
    const mult = a.type === 'VEC3' ? 3 : 1;
    if (a.count * bVel * mult > bv.byteLength) accOk = false;
  }
  ok(accOk, 'vsi accessorji ustrezajo bufferView');

  // POSITION accessorji imajo min/max (glTF zahteva!)
  let minMaxOk = true;
  for (const mesh of gltf.meshes) {
    const p = gltf.accessors[mesh.primitives[0].attributes.POSITION];
    if (!p.min || !p.max || p.min.length !== 3 || p.max.length !== 3) minMaxOk = false;
  }
  ok(minMaxOk, 'POSITION accessorji imajo min/max (glTF zahteva)');

  // Vsak vozel kaže na obstoječ mesh
  let nOk = true;
  for (const n of gltf.nodes) if (n.mesh != null && !gltf.meshes[n.mesh]) nOk = false;
  ok(nOk, 'vsi vozli kažejo na obstoječe meshe');

  // Vozel s prizmo ima skalo 1 (geometrija je že v metrih), kocka ima L/W/H
  const rocajVozel = gltf.nodes.find(n => n.name === 'Ročaj');
  const deskaVozel = gltf.nodes.find(n => n.name === 'Deska');
  ok(rocajVozel && rocajVozel.scale[0] === 1 && rocajVozel.scale[1] === 1, 'prizma: skala 1 (geometrija v metrih)');
  ok(deskaVozel && near(deskaVozel.scale[0], 2, 0.01), `kocka: skala L/1000 = 2 (${deskaVozel?.scale[0]})`);

  state.models = {};
}

// ============ 5. ELEMENTI BREZ PREREZA OSTAJO KOCKA ============
console.log('5) Elementi brez prereza ostanejo kocka');
{
  state.models = {
    t: {
      genKey: 'deck', elements: [
        { id: 'a', role: 'board', genKey: 'deck', name: 'Brez', material: 'wpc', pos: { x: 0, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 0 }, section: null },
        { id: 'b', role: 'board', genKey: 'deck', name: 'Tudi brez', material: 'wpc', pos: { x: 500, y: 0, z: 0 }, L: 2000, W: 140, H: 21, rot: { x: 0, y: 0, z: 90 }, section: null },
      ],
    },
  };
  const { gltf } = buildGLTF();
  ok(gltf.meshes.length === 1, `samo 1 mesh (kocka) (${gltf.meshes.length})`);
  ok(gltf.accessors.length === 3, `samo 3 accessorji (${gltf.accessors.length})`);
  ok(gltf.nodes.filter(n => n.mesh != null).every(n => n.scale && n.scale[0] !== 1), 'vsi vozli so skalirane kocke');
  state.models = {};
}

// ============ 8. P2-1: NOVA POT SE UJEMA S STARO ============
// Stara pot (sectionToRects) in nova (triangulacija) morata za primere, ki
// jih stara pot podpira, vrniti ENAK volumen. Ce se razlikujeta, je ena od
// poti napacna.
console.log('8) P2-1: triangulacija se ujema s pravokotniki');
{
  const L = 3000;
  const primeri = [
    { w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] },   // rocaj
    { w: 140, h: 21, holes: [] },                                  // polna deska
    { w: 100, h: 100, holes: [{ x: 30, y: 30, w: 40, h: 40 }] },    // ena notranja luknja
  ];
  for (const sec of primeri) {
    const star = prismMesh(sec, L);
    const nov = prismMeshFromSection(sec, L);
    ok(!!nov, `nova pot vrne mrežo (${sec.w}×${sec.h}, ${sec.holes.length} lukenj)`);
    if (star && nov) {
      ok(Math.abs(star.volume - nov.volume) < 1, `volumen se ujema: ${star.volume} vs ${nov.volume}`);
    }
  }
  // Pri DVEH luknjah je stara pot vrnila polno kocko -> nova mora biti pravilna
  const dve = { w: 100, h: 100, holes: [{ x: 10, y: 10, w: 20, h: 20 }, { x: 60, y: 60, w: 30, h: 30 }] };
  const staraDve = prismMesh(dve, L);
  const novaDve = prismMeshFromSection(dve, L);
  ok(novaDve && Math.abs(novaDve.volume - 8700 * L) < 1, `dve luknji: pravilen volumen (${novaDve && novaDve.volume})`);
  ok(staraDve && staraDve.volume !== novaDve.volume, 'dve luknji: stara pot se od nove RAZLIKUJE (popravljena napaka)');
  // prismVolume mora uporabljati novo pot
  ok(Math.abs(prismVolume(dve, L) - 8700 * L) < 1, 'prismVolume uporablja pravilno pot');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST PREREZA 3D: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
