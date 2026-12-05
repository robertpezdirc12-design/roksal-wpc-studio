// TEST STROJNICE: strojni seznam razreza (CSV s pozicijami) + BCF 2.1 (BIM opombe).
// BCF komponente morajo uporabljati ENAKE IfcGuid kot IFC4 izvoz (povezava BIM ↔ model).
import { state, newState, setState } from '../js/state.js';
import { buildDemo } from '../js/deck.js';
import { computeCut, cutMachineRows, cutImportRows } from '../js/output.js';
import { buildBCF } from '../js/bcf.js';
import { buildIFC, zipStore } from '../js/export.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };

setState(newState());
buildDemo();

// ================= 1. Strojni seznam razreza =================
console.log('1) Strojni CSV: pozicije, vrstni red, kosi na palicah');
{
  const res = computeCut();
  const rows = cutMachineRows(res);
  const head = rows[0];
  ok(head.includes('pozicija_mm') && head.includes('vrstni_red') && head.includes('palica_st'), 'strojni CSV: stolpci za žago (pozicija, red, palica)');
  const body = rows.slice(1);
  const totalPieces = res.groups.reduce((s, g) => s + g.bars.reduce((t, b) => t + b.cuts.length, 0), 0);
  ok(body.length === totalPieces, `strojni CSV: ${body.length} vrstic = ${totalPieces} kosov na palicah`);
  const iPos = head.indexOf('pozicija_mm'), iLen = head.indexOf('dolzina_mm'), iBar = head.indexOf('palica_st'), iRed = head.indexOf('vrstni_red'), iEnd = head.indexOf('od_konca_mm'), iBarLen = head.indexOf('palica_dolzina_mm');
  // po palicah: pozicije naraščajoče, vrstni red 1..n, kos se izide v palico
  const byBar = new Map();
  for (const r of body) {
    const key = r[head.indexOf('profil')] + '|' + r[iBar] + '|' + r[head.indexOf('palica_vir')];
    if (!byBar.has(key)) byBar.set(key, []);
    byBar.get(key).push(r);
  }
  let posOK = true, seqOK = true, fitOK = true, stepOK = true;
  for (const rs of byBar.values()) {
    rs.forEach((r, i) => {
      if (i > 0 && r[iPos] <= rs[i - 1][iPos]) posOK = false;
      if (r[iRed] !== i + 1) seqOK = false;
      if (r[iPos] + r[iLen] > r[iBarLen] + 0.51) fitOK = false;
    });
    // korak med zaporednima kosoma = dolžina + žagin list (kerf)
    for (let i = 1; i < rs.length; i++) {
      const kerf = rs[i][head.indexOf('kerf_mm')];
      const expect = rs[i - 1][iPos] + rs[i - 1][iLen] + kerf;
      if (Math.abs(rs[i][iPos] - expect) > 0.51) stepOK = false;
    }
  }
  ok(posOK, 'strojni CSV: pozicije naraščajoče po palicah');
  ok(seqOK, 'strojni CSV: vrstni red reza 1..n');
  ok(fitOK, 'strojni CSV: vsak kos se izide v dolžino palice');
  ok(stepOK, 'strojni CSV: korak = dolžina + kerf (žagin list)');
  ok(body.every(r => r[iEnd] >= -0.51), 'strojni CSV: odmik od konca palice ≥ 0');
  ok(body.every(r => r[head.indexOf('oznaka')]), 'strojni CSV: vsak kos ima oznako');
}

// ================= 2. Uvozni CSV za optimizatorje =================
console.log('2) Uvozni CSV: kos, dolžina, količina (CutOptim/10015 slog)');
{
  const res = computeCut();
  const rows = cutImportRows(res);
  ok(rows[0].join(',') === 'piece_label,length,qty,profile', 'uvozni CSV: glava po konvenciji optimizatorjev');
  const data = rows.slice(1).filter(r => r.length && String(r[0])[0] !== '#');
  const qtySum = data.reduce((s, r) => s + (+r[2] || 0), 0);
  const totalCuts = res.groups.reduce((s, g) => s + g.cuts.length, 0);
  ok(qtySum === totalCuts, `uvozni CSV: seštevek količin ${qtySum} = kosov v razrezu ${totalCuts}`);
  ok(rows.some(r => String(r[0] || '').startsWith('# nastavitve') && r[1] === 'kerf'), 'uvozni CSV: nastavitev kerf vključena');
}

// ================= 3. BCF 2.1 (BIM opombe) =================
console.log('3) BCF 2.1: struktura, shema, GUID povezava z IFC');
{
  const ifc = buildIFC();
  const { files, count } = buildBCF();
  ok(files.some(f => f.name === 'bcf.version') && /VersionId="2.1"/.test(files.find(f => f.name === 'bcf.version').content), 'BCF: bcf.version 2.1');
  ok(files.some(f => f.name === 'extensions.xml' && /TopicStatus/.test(f.content)), 'BCF: extensions.xml s slovarji');
  const topics = new Set(files.filter(f => f.name.includes('/')).map(f => f.name.split('/')[0]));
  ok(topics.size === count && count >= 1, `BCF: ${count} tem (mape po ena na temo)`);
  ok(files.filter(f => f.name.endsWith('markup.bcf')).length === count, 'BCF: markup.bcf za vsako temo');
  ok(files.filter(f => f.name.endsWith('.bcfv')).length === count, 'BCF: vidik (bcfv) za vsako temo');
  ok(files.filter(f => f.name.endsWith('snapshot.png')).length === count, 'BCF: posnetek za vsako temo');
  const uuidRE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/;
  let markupOK = true, prioOK = true, orderOK = true, vpOK = true, camOK = true, unitOK = true;
  for (const f of files.filter(f => f.name.endsWith('markup.bcf'))) {
    const t = f.content.match(/<Topic Guid="([^"]+)"/);
    if (!t || !uuidRE.test(t[1])) markupOK = false;
    const iH = f.content.indexOf('<Header>'), iT = f.content.indexOf('<Topic '), iC = f.content.indexOf('<Comment '), iV = f.content.indexOf('<Viewpoints ');
    if (!(iH >= 0 && iH < iT && iT < iC && iC < iV)) orderOK = false; // vrstni red po shemi 2.1
    if (!/<CreationAuthor>/.test(f.content) || !/<CreationDate>/.test(f.content)) markupOK = false;
    if (/<Priority>High<\/Priority>/.test(f.content) && !/TopicStatus="Open"/.test(f.content)) prioOK = false;
  }
  for (const f of files.filter(f => f.name.endsWith('.bcfv'))) {
    const v = f.content.match(/<VisualizationInfo Guid="([^"]+)"/);
    if (!v || !uuidRE.test(v[1])) vpOK = false;
    if (!/<Visibility DefaultVisibility="true"\s*\/>/.test(f.content)) vpOK = false;
    const iC = f.content.indexOf('<Components'), iP = f.content.indexOf('<PerspectiveCamera>');
    if (!(iC >= 0 && iC < iP)) orderOK = false; // shema 2.1: komponente pred kamero
    const fov = f.content.match(/<FieldOfView>([\d.]+)<\/FieldOfView>/);
    if (!fov || +fov[1] < 45 || +fov[1] > 60) camOK = false; // xsd: 45–60
    const dir = [...f.content.matchAll(/<CameraDirection><X>(-?[\d.eE+]+)<\/X><Y>(-?[\d.eE+]+)<\/Y><Z>(-?[\d.eE+]+)<\/Z>/g)][0];
    if (dir) {
      const len = Math.hypot(+dir[1], +dir[2], +dir[3]);
      if (Math.abs(len - 1) > 1e-3) unitOK = false;
    } else camOK = false;
  }
  ok(markupOK, 'BCF: teme imajo UUID, datum, avtorja (markup.bcf)');
  ok(orderOK, 'BCF: vrstni red elementov po shemi 2.1 (Header→Topic→Comment→Viewpoints; Components→kamera)');
  ok(prioOK, 'BCF: prioritetna shema skladna');
  ok(vpOK, 'BCF: vidiki z Visibility in UUID');
  ok(camOK && unitOK, 'BCF: perspektivna kamera (FOV 45–60, smerna enota)');
  // KLJUČNO: IfcGuid komponent = GUID-i v IFC4 izvozu (isti hash!)
  let compTotal = 0, compMatched = 0;
  for (const f of files.filter(f => f.name.endsWith('.bcfv'))) {
    const guids = [...f.content.matchAll(/IfcGuid="([^"]+)"/g)].map(m => m[1]);
    compTotal += guids.length;
    compMatched += guids.filter(g => /^[0-3][0-9A-Za-z_$]{21}$/.test(g) && ifc.includes("'" + g + "'")).length;
  }
  ok(compTotal > 0, `BCF: ${compTotal} komponent v vidikih (ugotovitve s sklici)`);
  ok(compMatched === compTotal, `BCF: vseh ${compMatched} IfcGuid komponent obstaja v IFC4 izvozu`);
  // determinizem: enaka tema ob ponovnem izvozu
  const g1 = buildBCF().files.find(f => f.name.endsWith('markup.bcf')).name.split('/')[0];
  ok(g1 === [...topics][0] || topics.has(g1), 'BCF: GUID-i tem so stabilni med izvozi');
  // ZIP vsebuje vse datoteke (tudi binarni snapshot)
  const blob = zipStore(files);
  const buf = Buffer.from(await blob.arrayBuffer());
  ok(buf.readUInt32LE(0) === 0x04034b50, 'BCF: ZIP arhiv sestavljen');
  ok(buf.includes(Buffer.from('bcf.version')) && buf.includes(Buffer.from('markup.bcf')), 'BCF: datoteke prisotne v arhivu');
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST STROJNICE: vseh ${checks} kontrol uspešnih (strojni razrez CSV · BCF 2.1 ↔ IFC)`);
process.exit(failed ? 1 : 0);
