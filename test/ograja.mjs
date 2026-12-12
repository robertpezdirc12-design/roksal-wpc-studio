// Testi za WPC ograjo: teren (follow/step), tip vrat, neumeščena vrata.
import { wpcFenceGeometry, layoutFencePosts, validateFenceForm } from '../js/wpcfence.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } else { console.log('  ✓', m); } };
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

console.log('1) Načini terena (follow/step) in padec');
{
  const follow = wpcFenceGeometry({
    name: 'Naklon follow',
    segments: [{ length: 5000, angle: 0, slope: 5, mode: 'follow' }],
    height: 1800,
    postSpacingMax: 2000,
    gates: [],
  });
  ok(near(follow.summary.totalDrop, 250, 0.1), `follow: skupni padec 250 mm (dobimo ${follow.summary.totalDrop})`);
  ok(follow.summary.modes.includes('follow'), 'follow: način v povzetku');
  ok(follow.warnings.some(w => w.includes('sledi terenu')), 'follow: opozorilo omenja sledenje terenu');

  const step = wpcFenceGeometry({
    name: 'Naklon step',
    segments: [{ length: 5000, angle: 0, slope: 5, mode: 'step' }],
    height: 1800,
    postSpacingMax: 2000,
    gates: [],
  });
  ok(near(step.summary.totalDrop, 250, 0.1), `step: skupni padec 250 mm (dobimo ${step.summary.totalDrop})`);
  ok(step.summary.modes.includes('step'), 'step: način v povzetku');
  ok(step.warnings.some(w => w.toLowerCase().includes('stopnič')), 'step: opozorilo omenja stopničasti način');

  // step mora dati ravne deske po razponih (vsaka deska je en kos = en Z)
  const stepBoards = step.model.filter(m => m.role === 'board');
  ok(stepBoards.length > 0, 'step: deske v 3D modelu obstajajo');
  // vsak board element ima svojo višino (H) in en Z center – raven kos; preverimo da Z ni NaN
  ok(stepBoards.every(b => Number.isFinite(b.pos.z) && Number.isFinite(b.H) && b.H > 0), 'step: deske imajo veljaven Z/H');
  // različni razponi imajo lahko različen Z (stopnica) – to je pričakovano
  const uniqueZ = new Set(stepBoards.map(b => Math.round(b.pos.z * 100) / 100));
  ok(uniqueZ.size >= 1, 'step: Z vrednosti desk so izračunane');

  // stranski pogled mora vsebovati oznako stopničasto
  const sideText = (step.views['wf-side']?.entities || []).filter(e => e.type === 'text').map(e => e.text).join(' | ');
  ok(sideText.includes('stopničasto'), `step: stranski pogled označi stopničasto (${sideText})`);

  // terenski profil mora obstajati in vsebovati oznake odsekov
  ok(step.views['wf-profile'] && step.views['wf-profile'].entities.length > 0, 'step: terenski profil pogled obstaja');
  const profText = (step.views['wf-profile']?.entities || []).filter(e => e.type === 'text').map(e => e.text).join(' | ');
  ok(profText.includes('TERENSKI PROFIL'), `step: terenski profil ima naslov (${profText.slice(0, 60)}...)`);
  ok(profText.includes('ODSEK 1'), 'step: terenski profil označi odsek');
}

console.log('2) Tip vrat (walk/drive) se ohrani');
{
  const gen = wpcFenceGeometry({
    name: 'Vrata tip',
    segments: [{ length: 7000, angle: 0, slope: 0, mode: 'follow' }],
    height: 1800,
    postSpacingMax: 2000,
    gates: [
      { segment: 0, pos: 1000, width: 1000, type: 'walk' },
      { segment: 0, pos: 4000, width: 1500, type: 'drive' },
    ],
  });
  ok(gen.summary.gates === 2, `vrata: umeščeni 2 (dobimo ${gen.summary.gates})`);
  ok(gen.summary.gateIssues === 0, 'vrata: brez težav pri umestitvi');
  const gateModels = gen.model.filter(m => m.role === 'gate' && m.name.includes('Vrata – krilo'));
  ok(gateModels.some(m => m.name.includes('peš')), 'vrata: tip walk/peš v 3D modelu');
  ok(gateModels.some(m => m.name.includes('vozna')), 'vrata: tip drive/vozna v 3D modelu');
  ok(gen.warnings.some(w => w.includes('vozna/dvokrilna') || w.includes('peš/enokrilna')), 'vrata: opozorilo vsebuje tip');
}

console.log('3) Neumeščena vrata → opozorilo (brez tihega izpusta)');
{
  const gen = wpcFenceGeometry({
    name: 'Slaba vrata',
    segments: [{ length: 3000, angle: 0, slope: 0, mode: 'follow' }],
    height: 1800,
    postSpacingMax: 2000,
    gates: [
      { segment: 0, pos: 50, width: 1000, type: 'walk' }, // preblizu začetka
      { segment: 2, pos: 500, width: 1000, type: 'drive' }, // neobstoječ odsek
    ],
  });
  ok(gen.summary.gates === 0, `slaba vrata: umeščeno 0 (dobimo ${gen.summary.gates})`);
  ok(gen.summary.gateIssues === 2, `slaba vrata: 2 težavi (dobimo ${gen.summary.gateIssues})`);
  ok(gen.warnings.some(w => w.includes('Vrata izpuščena/neumeščena')), 'slaba vrata: opozorilo prisotno');
  ok(gen.reports.notes.some(n => n.includes('neumeščena vrata')), 'slaba vrata: opomba v poročilu prisotna');
}

console.log('4) layoutFencePosts vrne gateIssues');
{
  const layout = layoutFencePosts(
    [{ length: 2000, angle: 0, slope: 0, mode: 'follow' }],
    2000,
    [{ segment: 0, pos: 100, width: 1900, type: 'walk' }]
  );
  ok(layout.gates.length === 0, 'layout: prevelika vrata niso umeščena');
  ok(Array.isArray(layout.gateIssues) && layout.gateIssues.length === 1, 'layout: gateIssues vrne razlog');
}

console.log('5) Sokl/podzidek (baseHeight) zmanjša polnilo in dvigne deske');
{
  const base = { name: 'Sokl', segments: [{ length: 5000, angle: 0, slope: 0, mode: 'follow' }], height: 1800, postSpacingMax: 2000 };
  const noBase = wpcFenceGeometry({ ...base, baseHeight: 0 });
  const withBase = wpcFenceGeometry({ ...base, baseHeight: 400 });
  ok(noBase.summary.baseHeight === 0, 'base 0: summary baseHeight=0');
  ok(withBase.summary.baseHeight === 400, 'base 400: summary baseHeight=400');
  ok(withBase.summary.fillHeight < noBase.summary.fillHeight, 'base 400: fillHeight manjša');
  ok(withBase.summary.rows < noBase.summary.rows || withBase.summary.boardPieces < noBase.summary.boardPieces, 'base 400: manj desk/vrst');
  ok(withBase.warnings.some(w => w.includes('Sokl/podzidek')), 'base 400: opozorilo o soklu');
  // nobena deska ne sme biti pod soklom (z >= baseH)
  const boardEls = withBase.model.filter(m => m.role === 'board');
  ok(boardEls.length > 0, 'base 400: deske obstajajo');
  const minZ = Math.min(...boardEls.map(m => (m.pos?.z || 0) - ((m.H || 0) / 2)));
  ok(minZ >= 399, `base 400: najnižja deska >= sokl (dobimo ${minZ.toFixed(1)} mm)`);
  // 2D elevacija: noben board rect ne seže pod soklom
  const elevBoards = (withBase.views['wf-elev']?.entities || []).filter(e => e?.meta?.role === 'board' && e.type === 'rect');
  ok(elevBoards.length > 0, 'base 400: 2D deske obstajajo');
  const minY = Math.min(...elevBoards.map(e => Math.min(e.pts?.[0]?.y ?? 9999, e.pts?.[1]?.y ?? 9999)));
  ok(minY >= 439, `base 400: 2D deske >= baseH+edge (dobimo ${minY})`);
  // 2D elevacija: sokl označen
  const elevBase = (withBase.views['wf-elev']?.entities || []).filter(e => e?.meta?.role === 'base');
  ok(elevBase.length > 0, 'base 400: 2D sokl označen');
  // BOM: sokl komponenta prisotna (informativno)
  const baseComp = (withBase.components || []).find(c => c.name?.toLowerCase().includes('sokl'));
  ok(!!baseComp, 'base 400: sokl komponenta v kosovnici');
  ok(baseComp?.qty === 5, `base 400: sokl količina 5 m (dobimo ${baseComp?.qty})`);
  // 3D: sokl element prisoten
  const base3d = withBase.model.filter(m => m.role === 'base');
  ok(base3d.length > 0, 'base 400: 3D sokl element prisoten');
  // brez sokla: ni sokl komponente
  const noBaseComp = (noBase.components || []).find(c => c.name?.toLowerCase().includes('sokl'));
  ok(!noBaseComp, 'base 0: brez sokl komponente');
}

console.log('6) Kraki T/X (enosegmentni odcep) – 3D/BOM/povzetek');
{
  const base = { name: 'Krak', segments: [{ length: 5000, angle: 0, slope: 0, mode: 'follow' }], height: 1800, postSpacingMax: 2000, gates: [] };
  const no = wpcFenceGeometry({ ...base, branches: [] });
  const gen = wpcFenceGeometry({ ...base, branches: [{ atSegment: 1, atPos: 2500, length: 3000, angle: 90, slope: 0, mode: 'follow' }] });
  const defaultAngle = wpcFenceGeometry({ ...base, branches: [{ atSegment: 1, atPos: 2500, length: 3000 }] });
  const defaultBranchElements = defaultAngle.model.filter((item) => String(item.name || '').includes('krak'));
  ok(defaultAngle.summary.branchCount === 1 && defaultBranchElements.length > 0 && defaultBranchElements.every((item) =>
    [...Object.values(item.pos || {}), ...Object.values(item.rot || {})].every(Number.isFinite)),
  'krak: manjkajoč kot varno privzeto ustvari končne 3D koordinate');
  ok((gen.summary.branchCount || 0) === 1, `krak: branchCount=1 (dobimo ${gen.summary.branchCount})`);
  ok(gen.summary.length > no.summary.length, `krak: skupna dolžina večja (${gen.summary.length} > ${no.summary.length})`);
  ok(gen.summary.posts > no.summary.posts, `krak: več stebrov (${gen.summary.posts} > ${no.summary.posts})`);
  ok(gen.summary.boardPieces > no.summary.boardPieces, `krak: več desk (${gen.summary.boardPieces} > ${no.summary.boardPieces})`);
  // 3D: obstajajo elementi kraka
  const branchBoards = gen.model.filter(m => m.role === 'board' && String(m.name || '').includes('krak'));
  const branchPosts = gen.model.filter(m => m.role === 'post' && String(m.name || '').includes('krak'));
  ok(branchBoards.length > 0, `krak: 3D deske kraka obstajajo (${branchBoards.length})`);
  ok(branchPosts.length > 0, `krak: 3D stebri kraka obstajajo (${branchPosts.length})`);
  // 2D: plan vsebuje oznako kraka
  const planTexts = (gen.views['wf-plan']?.entities || []).filter(e => e.type === 'text').map(e => e.text).join(' | ');
  ok(planTexts.includes('krak 1'), `krak: plan označi krak (${planTexts.slice(0,80)}...)`);
  // 2D: elevacija vsebuje schematske deske kraka (za BOM štetje)
  const elevBranchBoards = (gen.views['wf-elev']?.entities || []).filter(e => e?.meta?.role === 'board' && (e?.meta?.branch === 1 || e?.branch === 1));
  ok(elevBranchBoards.length > 0, `krak: 2D elev shematske deske kraka (${elevBranchBoards.length})`);
  // BOM: fiksne količine stebrov/pritrditve se povečajo
  const postsNo = (no.components || []).find(c => /steber|stebr/i.test(c.name || ''));
  const postsYes = (gen.components || []).find(c => /steber|stebr/i.test(c.name || ''));
  ok((postsYes?.qty || 0) > (postsNo?.qty || 0), `krak: BOM stebri povečani (${postsNo?.qty} -> ${postsYes?.qty})`);
  // opozorilo
  ok(gen.warnings.some(w => w.includes('Kraki/odcepi')), 'krak: opozorilo prisotno');
  // BOM: nosilci/ročaj/zaključki se skalirajo za krake
  const railsNo = (no.components || []).find(c => /nosil/i.test(c.name || ''));
  const railsYes = (gen.components || []).find(c => /nosil/i.test(c.name || ''));
  ok((railsYes?.qty || 0) > (railsNo?.qty || 0), `krak: BOM nosilci povečani (${railsNo?.qty} -> ${railsYes?.qty})`);
  const handNo = (no.components || []).find(c => /ročaj/i.test(c.name || ''));
  const handYes = (gen.components || []).find(c => /ročaj/i.test(c.name || ''));
  const handNoLen = (no.model || []).filter(m => m.role === 'handrail').reduce((s,m)=>s+(+m.L||0),0);
  const handYesLen = (gen.model || []).filter(m => m.role === 'handrail').reduce((s,m)=>s+(+m.L||0),0);
  ok(handYesLen > handNoLen, `krak: 3D ročaj dolžina večja (${handNoLen} -> ${handYesLen})`);
  const elevHandNo = (no.views['wf-elev']?.entities || []).filter(e => e?.meta?.role === 'handrail' && e.componentId);
  const elevHandYes = (gen.views['wf-elev']?.entities || []).filter(e => e?.meta?.role === 'handrail' && e.componentId);
  ok(elevHandYes.length > elevHandNo.length, `krak: 2D ročaj entitete povečane (${elevHandNo.length} -> ${elevHandYes.length})`);
  const finishNo = (no.components || []).find(c => /zaključ/i.test(c.name || ''));
  const finishYes = (gen.components || []).find(c => /zaključ/i.test(c.name || ''));
  ok((finishYes?.qty || 0) > (finishNo?.qty || 0), `krak: BOM zaključki povečani (${finishNo?.qty} -> ${finishYes?.qty})`);
  ok((finishNo?.qty || 0) > 0, `krak: zaključki tudi brez krakov > 0 (${finishNo?.qty})`);
  // brez krakov: ni opozorila/številke
  ok((no.summary.branchCount || 0) === 0, 'brez krakov: branchCount=0');
}

console.log(`\nOgraja testi: ${checks - failed}/${checks} uspešnih`);
if (failed) process.exit(1);
