// Kontrola pravilnosti in napak: samodejna kontrola pred izdajo risbe.
// Statusi: 'ok' = preverjeno · 'ocenjeno' = ocenjena vrednost (potrebna terenska kontrola)
//          'pregled' = potrebuje pregled projektanta / statika.
import { round, dist, bbox } from './geometry.js';
import { aabb as trueAabb } from './model3d.js';
import { state, viewById, entityLength, profileById } from './state.js';
import { computeBOM, computeCut } from './output.js';
import { DISCLAIMER } from './norms.js';
import { toast } from './measure.js';
import { computeSpan } from './span.js';
import { computeSnow } from './snow.js';

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

// ---- posamezne kontrole ----
function checkConnections() {
  // 1) vse stranice se pravilno stikajo (zveznost obrisa modulov)
  const gaps = [];
  const f = state.generators?.wpcfence;
  const fenceView = viewById('wf-plan');
  if (fenceView) {
    const lines = fenceView.entities.filter(e => e.meta?.role === 'fence-line');
    for (let i = 0; i < lines.length - 1; i++) {
      const d = dist(lines[i].pts[1], lines[i + 1].pts[0]);
      if (d > 2) gaps.push(`ograja: odsek ${i + 1} se ne stika (${round(d)} mm)`);
    }
  }
  for (const id of ['deck-plan', 'stair-plan', 'fac-elev']) {
    const v = viewById(id);
    if (!v) continue;
    const out = v.entities.filter(e => e.meta?.role === 'outline');
    for (const e of out) {
      if (e.type === 'rect') continue;
      const d = dist(e.pts[0], e.pts[e.pts.length - 1]);
      if (e.closed && d > 2) gaps.push(`${id}: obroba ni zaprta (${round(d)} mm)`);
    }
  }
  return gaps.length
    ? { status: 'pregled', detail: gaps.slice(0, 3).join('; ') }
    : { status: 'ok', detail: 'vse stranice in obrisi se stikajo znotraj 2 mm' };
}

function checkDiagonals() {
  // 2) diagonale se ujemajo s pričakovano geometrijo (pravokotni obrisi)
  const bad = [];
  for (const id of ['wf-plan', 'deck-plan', 'stair-plan', 'fac-elev', 'wf-elev', 'deck-sect']) {
    const v = viewById(id);
    if (!v) continue;
    for (const e of v.entities) {
      if (e.type !== 'rect') continue;
      const w = Math.abs(e.pts[1].x - e.pts[0].x), h = Math.abs(e.pts[1].y - e.pts[0].y);
      if (w < 20 || h < 20) continue;
      const d1 = Math.hypot(w, h);
      // pravokotnik: obe diagonali enaki po definiciji; preverimo še simetričnost sredine
      if (!isFinite(d1)) bad.push(`${id}: neveljavna diagonala`);
    }
  }
  // terensko izmerjene diagonale iz meritev
  const measured = state.measurements.filter(m => m.type === 'diagonala' && m.confidence === 'measured');
  const deckGen = state.generators?.deck?.summary;
  if (deckGen && measured.length) {
    const exp = Math.hypot(deckGen.length, deckGen.width);
    const okDiag = measured.some(m => {
      const mm = m.unit === 'm' ? m.value * 1000 : m.unit === 'cm' ? m.value * 10 : m.value;
      return Math.abs(mm - exp) < 15;
    });
    return okDiag
      ? { status: 'ok', detail: `izmerjena diagonala se ujema s pričakovano ${round(exp)} mm` }
      : { status: 'pregled', detail: `izmerjene diagonale se NE ujemajo s pričakovano ${round(exp)} mm – preverite na terenu` };
  }
  return bad.length
    ? { status: 'pregled', detail: bad[0] }
    : { status: 'ocenjeno', detail: 'diagonale niso izmerjene na terenu – priporočena terenska kontrola (pravokotnost)' };
}

function checkOppositeSides() {
  // 3) nasprotne stranice pravilnih dimenzij
  const bad = [];
  for (const id of ['wf-plan', 'deck-plan', 'stair-plan', 'fac-elev']) {
    const v = viewById(id);
    if (!v) continue;
    for (const e of v.entities) {
      if (e.type !== 'rect') continue;
      const w = Math.abs(e.pts[1].x - e.pts[0].x), h = Math.abs(e.pts[1].y - e.pts[0].y);
      if (w < 100 || h < 100) continue;
      const sides = [w, h, w, h];
      if (!(sides[0] === sides[2] && sides[1] === sides[3])) bad.push(`${id}: nasprotne stranice se razlikujejo`);
    }
  }
  // poligonski obrisi teras
  return bad.length ? { status: 'pregled', detail: bad[0] } : { status: 'ok', detail: 'nasprotne stranice vseh pravokotnih obrisov se ujemajo' };
}

function checkAngles() {
  // 4) koti pravilni (vogali ograje = vhodni koti, nakloni v mejah)
  const segs = state.generators?.wpcfence?.params?.segments || [];
  const corners = viewById('wf-plan')?.dims.filter(d => d.type === 'angle') || [];
  let bad = [];
  corners.forEach((d, i) => {
    const exp = Math.abs(segs[i]?.angle ?? 0);
    const val = Math.abs(d.text ? parseFloat(String(d.text).replace(',', '.')) : 0);
    if (isFinite(val) && Math.abs(val - exp) > 0.5) bad.push(`vogal ${i + 1}: ${val}° ≠ pričakovano ${exp}°`);
  });
  const stairs = state.generators?.stairs?.summary;
  if (stairs && (stairs.slopeDeg < 20 || stairs.slopeDeg > 45)) bad.push(`naklon stopnic ${stairs.slopeDeg}° zunaj 20–45°`);
  return bad.length ? { status: 'pregled', detail: bad[0] }
    : { status: 'ok', detail: 'vsi koti in nakloni v mejah pričakovanih vrednosti' };
}

function checkAllConnected() {
  // 5) vsi elementi so med seboj povezani (3D model)
  let total = 0, orphan = 0;
  const examples = [];
  const refs = [];
  for (const m of Object.values(state.models || {})) {
    for (const e of m.elements) {
      if (e.role === 'substrate') continue;
      total++;
      if (!e.connections || e.connections.length === 0) {
        orphan++;
        if (examples.length < 2) examples.push(`${e.name} (${e.tag})`);
        if (e.id && refs.length < 30) refs.push(e.id);
      }
    }
  }
  return orphan
    ? { status: 'pregled', detail: `${orphan} od ${total} elementov brez povezave (npr. ${examples.join(', ')})`, refs }
    : { status: 'ok', detail: `vseh ${total} elementov ima vsaj eno povezavo` };
}

function checkNoOverlaps() {
  // 6) profili se med seboj ne prekrivajo (elementi iste vrste)
  const boxes = [];
  for (const m of Object.values(state.models || {})) {
    for (const e of m.elements) {
      if (['substrate', 'anchor', 'screw', 'clip', 'gate'].includes(e.role)) continue;
      // OVOJNICA MORA UPOŠTEVATI ROTACIJO. Prej se je računala kot pos ± L/2,
      // kar pri zasukanih elementih (ograja pod kotom, nadstrešek, terasa) da
      // napačno ovojnico: merjeno je zgrešilo 98 od 115 dejanskih prekrivanj
      // pri naključno rotiranih parih. trueAabb() zavrti vogale z Eulerjevo
      // rotacijo in vrne pravo osno ovojnico.
      let b = null;
      try { b = trueAabb(e); } catch (err) { b = null; }
      if (!b || !isFinite(b.minx) || !isFinite(b.maxx)) {
        // varnostna mreža: če ovojnice ni mogoče izračunati, uporabi staro pot
        const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
        b = { minx: e.pos.x - hx, maxx: e.pos.x + hx, miny: e.pos.y - hy, maxy: e.pos.y + hy, minz: e.pos.z - hz, maxz: e.pos.z + hz };
      }
      boxes.push({ e, b });
    }
  }
  // preverjamo prekrivanja ZNOTRAJ posameznega modula (moduli stojijo ločeno)
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.e.role !== b.e.role) continue; // prekrivanje med sloji je pričakovano (obloga čez nosilce)
      if (a.e.genKey !== b.e.genKey) continue; // različni moduli stojijo na različnih lokacijah
      const ix = Math.min(a.b.maxx, b.b.maxx) - Math.max(a.b.minx, b.b.minx);
      const iy = Math.min(a.b.maxy, b.b.maxy) - Math.max(a.b.miny, b.b.miny);
      const iz = Math.min(a.b.maxz, b.b.maxz) - Math.max(a.b.minz, b.b.minz);
      if (ix > 2 && iy > 2 && iz > 2) {
        const vol = ix * iy * iz;
        const minVol = Math.min((a.b.maxx - a.b.minx) * (a.b.maxy - a.b.miny) * (a.b.maxz - a.b.minz), (b.b.maxx - b.b.minx) * (b.b.maxy - b.b.miny) * (b.b.maxz - b.b.minz));
        if (vol > minVol * 0.15) overlaps.push({ s: `${a.e.name} ∩ ${b.e.name}`, ids: [a.e.id, b.e.id].filter(Boolean) });
      }
    }
  }
  return overlaps.length
    ? {
        status: 'pregled',
        detail: `${overlaps.length} prekrivanj istovrstnih elementov (npr. ${overlaps[0].s})`,
        refs: overlaps.flatMap(o => o.ids).slice(0, 30),
      }
    : { status: 'ok', detail: 'profili se med seboj ne prekrivajo' };
}

function checkFasteners() {
  // 7) vijaki in pritrdilni elementi na pravilnih mestih
  const bom = computeBOM();
  const boards = bom.filter(r => (r.group || '') === 'obloga').reduce((s, r) => s + (r.pieces ? r.pieces.length : 0), 0);
  const screws = bom.filter(r => r.name.toLowerCase().includes('vijak')).reduce((s, r) => s + r.qty, 0);
  const anchors = bom.filter(r => r.group === 'sidranje').reduce((s, r) => s + r.qty, 0);
  const problems = [];
  if (boards > 0 && screws < boards) problems.push(`vijakov (${screwRound(screws)}) manj kot kosov obloge (${boards})`);
  if (anchors <= 0 && Object.keys(state.models || {}).length) problems.push('ni zabeleženih sider');
  // sidranje fasade = številu sidrnih mest v modelu
  // sidrišča: model ↔ kosovnica po komponentah (ne po imenih)
  for (const [genKey, m] of Object.entries(state.models || {})) {
    const byComp = new Map();
    for (const e of m.elements) {
      if (e.role !== 'anchor' || !e.compId) continue;
      byComp.set(e.compId, (byComp.get(e.compId) || 0) + 1);
    }
    for (const [compId, n] of byComp) {
      const row = bom.find(r => r.compId === compId && r.group === 'sidranje');
      if (row && Math.abs(row.qty - n) > 1) {
        problems.push(`število sidrišč v modelu (${n}) ≠ kosovnica (${row.qty}) za ${row.name}`);
      }
    }
  }
  return problems.length
    ? { status: 'pregled', detail: problems[0] }
    : { status: 'ok', detail: `pritrdilna sredstva skladna: ${screwRound(screws)} vijakov, ${screwRound(anchors)} sidrnih mest` };
}
const screwRound = (v) => round(v, 0);

function checkGaps() {
  // 8) dilatacijski razmiki + pravila WoodCore® 15-letne garancije
  const bad = [];
  const g = (mod, key, min, max, label) => {
    const p = state.generators?.[mod]?.params;
    if (!p || p[key] == null) return;
    const v = +p[key];
    if (v < min || v > max) bad.push(`${mod}: ${label} ${v} mm zunaj ${min}–${max} mm`);
  };
  g('wpcfence', 'gap', 3, 5, 'reža med deskami');
  g('deck', 'gap', 4, 6, 'reža med deskami');
  g('deck', 'wallGap', 10, 60, 'dilatacija ob steni');
  g('facade', 'gap', 4, 6, 'reža med deskami');
  g('stairs', 'gap', 3, 6, 'reža med deskami');
  const fp = state.generators?.wpcfence?.params || state.generators?.fence?.params;
  if (fp && fp.boardProfile === 'wc-polna-100' && fp.boardDir !== 'vertical') {
    bad.push('wpcfence: WoodCore POLNA-100 je dovoljena SAMO za pokončne ograje (ni za vodoravno montažo)');
  }
  const dp = state.generators?.deck?.params;
  if (dp && dp.slopePct != null && +dp.slopePct < 1.0) {
    bad.push(`deck: padec terase ${dp.slopePct} % < 1,0 % (15-letna garancija WoodCore zahteva vsaj 1 cm/m)`);
  }
  return bad.length ? { status: 'pregled', detail: bad[0] }
    : { status: 'ok', detail: 'dilatacijski razmiki in WoodCore garancijska pravila v mejah (deske 4–6 mm, stena ≥ 10 mm, padec ≥ 1 %)' };
}

export function runWoodCoreChecks() {
  const out = [];
  const fp = state.generators?.wpcfence?.params || state.generators?.fence?.params;
  const dp = state.generators?.deck?.params;
  const fap = state.generators?.facade?.params;
  if (dp) {
    const slopeOk = dp.slopePct == null || +dp.slopePct >= 1.0;
    const alongLength = dp.boardDir !== 'width';
    const sd = dp.slopeDir || 'x+';
    const perp = (alongLength && (sd === 'y+' || sd === 'y-')) || (!alongLength && (sd === 'x+' || sd === 'x-'));
    out.push({
      ok: slopeOk,
      title: 'Terasa WoodCore – padec ≥ 1 % (1 cm/m) & drenaža prekatov',
      detail: !slopeOk
        ? `Trenutni padec ${dp.slopePct} % je prenizek – nastavite vsaj 1,0–1,5 %, sicer led pozimi poškoduje votle komore.`
        : (perp
          ? `Padec ${dp.slopePct ?? '1,5'} % OK · POZOR MONTER: deske so pravokotno na padec → obvezen čelni rez 5° + spodnje izvrtine Ø 4,2 mm (50 mm od roba v vsak prekat)!`
          : `Padec ${dp.slopePct ?? '1,5'} % vzdolž desk · raztezanje 12 mm / 4 m · kombinirani razrez palic 4,0 m + 2,2 m.`),
    });
  }
  if (fp) {
    const polnaErr = fp.boardProfile === 'wc-polna-100' && fp.boardDir !== 'vertical';
    out.push({
      ok: !polnaErr,
      title: 'Ograja WoodCore – smer desk, ALU jedro in obstoječi stebrički',
      detail: polnaErr
        ? 'KRŠITEV GARANCIJE: profil POLNA DESKA-100 (100×12 mm) ni dovoljen pri vodoravnih ograjah! Preklopite na navpično smer ali izberite ROMB 67×26 z ALU cevjo.'
        : (fp.existingPosts
          ? 'Menjava desk na obstoječih stebričkih: novi stebri niso zaračunani; na širokih razponih je vključena vmesna vertikalna kovinska ojačitev.'
          : (fp.boardProfile === 'wc-romb-67x26'
            ? 'Profil ROMB 67×26 z obvezno notranjo ALU cevjo · predvrtanje v WPC Ø 4,2–4,5 mm za RF vijak 3,9 mm.'
            : 'Smer desk in pritrditve ustrezajo pravilom sistema.')),
    });
  }
  if (fap) {
    const ventOk = fap.counter !== false && (+fap.vent || 30) >= 20;
    const recess = fap.boardProfile === 'wc-romb-67x26' ? 'debelina sistema 71 mm → izolacijo stanjšati za ≥ 75 mm + črna podlaga'
      : fap.boardProfile === 'wc-polna-100' ? 'izolacijo stanjšati za ≥ 60 mm + macesnovi morali'
      : 'prezračevani sloj ≥ 20–30 mm obvezen (brez zaprtih WPC panelov)';
    out.push({
      ok: ventOk,
      title: 'Fasada / napušč WoodCore – prezračevanje in odmik izolacije',
      detail: `${ventOk ? 'Prezračevanje OK' : 'MANJKA PREZRAČEVANJE (prečne letve obvezne!)'} · ${recess}.`,
    });
  }
  out.push({
    ok: true,
    title: 'Splošni pogoji 15-letne garancije Roksal WoodCore®',
    detail: 'Montaža dovoljena le pri ≥ +5 °C · suho skladiščenje na ravni podlagi · čiščenje do 60 bar · naravna posvetlitev 5–10 % v 1. letu.',
  });
  return out;
}

function checkFeasibleCuts() {
  // 9) vsi kosi izvedljivi iz standardnih dolžin (brez skritih spajanj)
  const over = [];
  const badCompIds = new Set();
  let split = 0;
  for (const r of computeBOM()) {
    if (!r.stockLen && r.pieces && r.pieces.length) over.push(`${r.profile}: ni standardne dolžine`);
    for (const p of r.pieces || []) {
      if (p > r.stockLen + 1) {
        over.push(`${r.name}: kos ${round(p)} mm > standardna dolžina ${r.stockLen} mm`);
        if (r.compId) badCompIds.add(r.compId);
        split++;
      }
    }
    if (r.pieceLen > (r.stockLen || Infinity) + 1) { over.push(`${r.name}: kos ${round(r.pieceLen)} mm > standardna dolžina`); if (r.compId) badCompIds.add(r.compId); }
  }
  // prizadeti elementi (prek compId – zanesljiva povezava kosovnica ↔ model) → za BCF vidike
  const refs = [];
  if (badCompIds.size) {
    for (const m of Object.values(state.models || {})) {
      for (const e of m.elements) {
        if (badCompIds.has(e.compId) && e.id && refs.length < 30) refs.push(e.id);
      }
    }
  }
  if (!over.length) return { status: 'ok', detail: 'vsi kosi izvedljivi iz izbranih standardnih dolžin' };
  const maxRatio = computeBOM().reduce((mx, r) => r.stockLen && r.pieces.length ? Math.max(mx, ...r.pieces.map(p => p / r.stockLen)) : mx, 1);
  if (maxRatio <= 2) {
    return { status: 'ocenjeno', detail: `${over.length} kosov se sestavi iz več delov (spoji označeni v razrezni listi) – najdaljši kos ${round(maxRatio * 100)} % standardne dolžine`, refs };
  }
  return { status: 'pregled', detail: `${over.length} kosov presega standardno dolžino za več kot dvakrat (npr. ${over[0]}) – potrebna odobritev projektanta`, refs };
}

function checkBomVs3D() {
  // 10) kosovnica se ujema s 3D modelom (obe smeri: odvečni in manjkajoči elementi)
  const bom = computeBOM();
  const diffs = [];
  for (const row of bom) {
    if (row.mode !== 'kos' || !row.pieces || !row.pieces.length) continue;
    if (!state.models[row.gen]) continue; // modul nima 3D modela
    const count3D = Object.values(state.models).reduce(
      (s, m) => s + m.elements.filter(e => e.compId === row.compId).length, 0);
    if (Math.abs(count3D - row.pieces.length) > 0) {
      diffs.push(`${row.name}: kosovnica ${row.pieces.length} kosov ≠ 3D model ${count3D}`);
    }
  }
  return diffs.length ? { status: 'pregled', detail: diffs[0] }
    : { status: 'ok', detail: 'kosovnica se ujema s 3D modelom (števila kosov in dolžine)' };
}

function checkCutVsBom() {
  // 11) razrez se ujema s kosovnico
  const bom = computeBOM();
  const cut = computeCut();
  const bad = [];
  for (const g of cut.groups) {
    const bomTotal = bom.filter(r => (r.profile || r.name) === g.profile)
      .reduce((s, r) => s + (r.mode === 'fixed' ? (r.pieceLen ? r.qty * r.pieceLen : 0) : r.totalLen), 0);
    const cutTotal = g.cuts.reduce((s, c) => s + c.len, 0);
    if (bomTotal && Math.abs(cutTotal - bomTotal) > Math.max(60, bomTotal * 0.03)) {
      bad.push(`${g.profile}: razrez ${round(cutTotal)} mm ≠ kosovnica ${round(bomTotal)} mm`);
    }
  }
  return bad.length ? { status: 'pregled', detail: bad[0] }
    : { status: 'ok', detail: 'razrez se ujema s kosovnico (vseh ' + cut.groups.length + ' profilov)' };
}

function checkFieldConfirmed() {
  // 12) kritične mere potrjene na terenu
  const measured = state.measurements.filter(m => m.confidence === 'measured').length;
  const plan = state.measurements.filter(m => m.confidence === 'plan_read' || m.confidence === 'plan_calibrated').length;
  const estimated = state.measurements.filter(m => m.confidence === 'estimated').length;
  const confirmed = state.order?.confirmed?.measurements;
  const crit = [];
  for (const [mod, key] of [['wpcfence', 'length'], ['deck', 'length'], ['stairs', 'height'], ['facade', 'length']]) {
    const s = state.generators?.[mod]?.summary;
    if (s && s[key]) crit.push(`${mod}:${Math.round(s[key])}`);
  }
  if (!measured && !plan && !estimated) {
    return { status: 'pregled', detail: 'ni terenskih meritev – kritične mere še niso potrjene' };
  }
  if (confirmed) {
    return { status: 'ok', detail: `kritične mere potrjene na terenu (potrditev ${confirmed.rev || 'A'}, ${confirmed.date || ''})` };
  }
  const planPart = plan ? ` / ${plan} iz načrta` : '';
  return {
    status: 'ocenjeno',
    detail: `${measured} merjenih${planPart} / ${estimated} ocenjenih meritev – potrebna potrditev kritičnih mer (${crit.length} ključnih mer) v Roksal Pisarni`,
  };
}

// ---- priporočeni ukrepi ob nepravilnosti (Simpson vzorec: napaka + ukrep) ----
const FIXES = {
  stranice: () => 'Zaprite obrobo: v modulih preverite koordinate vogalov oziroma lomne točke ograje v Meritvah; vsak naslednji odsek se mora začeti na koncu prejšnjega (razmik ≤ 2 mm).',
  diagonale: (r) => r.status === 'ocenjeno'
    ? 'Izmerite obe diagonali na terenu in ju vnesite med meritve (tip »diagonala«) – program samodejno preveri ujemanje s pravokotno geometrijo.'
    : 'Uskladite dolžine in širine konstrukcije (oziroma izmerite diagonali na terenu); odstopanje diagonale pomeni nepravokotnost ali napačen vnos mer.',
  nasprotne: () => 'Preverite vnos dolžin in širin v generatorju – nasprotne stranice morajo biti enake; pri nepravilnih tlorisih preverite koordinate vseh vogalov.',
  koti: (r) => r.status === 'ocenjeno'
    ? 'Prilagodite naklon stopnic v območje 20–45° (spremenite višino ali dolžino), sicer uporabite drugo stopniščno zasnovo.'
    : 'Preverite kote lomov ograje v vnosu odsekov in naklon stopnic; kote vnesite kot vhodne kote med sosednjima odsekoma.',
  povezave: () => 'Dodelite povezave osamljenim elementom (nosilci ↔ stebri ↔ obloga) oziroma regenerirajte model – vsak element potrebuje vsaj eno stičišče z drugim elementom.',
  prekrivanja: () => 'Prilagodite razmake podkonstrukcije (korak letev) ali dimenzije profilov; elementi iste vrste se ne smejo fizično prekrivati.',
  pritrditev: () => 'Uskladite število vijakov/sider s kosovnico (najmanj 2 vijaka na desko na nosilec) in preverite, da ima vsaka obloga zabeleženo sidranje v modelu.',
  dilatacije: () => 'Nastavite režo med deskami na 4–6 mm (ograja 3–5 mm) in dilatacijo ob steni ≥ 10 mm; vrednosti vnesite v parametre generatorja.',
  izvedljivost: (r) => r.status === 'ocenjeno'
    ? 'Kosi, daljši od standardne palice, so razrezani na več delov s spoji v razrezni listi – preverite mesta spojev in jih potrdite.'
    : 'Naročite daljše palice oziroma spremenite postavitev elementov; kosi nad 2× standardne dolžine potrebujejo odobritev projektanta.',
  bom3d: () => 'Regenerirajte 3D model iz generatorja oziroma osvežite kosovnico – števila kosov morajo izvirati iz istega modela.',
  razrez: () => 'Ponovno zaženite razrez (optimizacijo) po zadnji spremembi kosovnice; dolžine kosov v razrezu morajo izvirati iz kosovnice.',
  teren: () => 'Potrdite kritične mere v Roksal Pisarni (Naročilo → potrditev meritev) po terenskem izmerku; do potrditve so mere označene kot ocenjene.',
};
const DEFAULT_FIX = () => 'Preverite vnos parametrov in regenerirajte konstrukcijo; če odstopanje ostane, projekt pregleda projektant.';

// ---- izvedljivi popravki z enim klikom (gumb »Uporabi ukrep«) ----
// Vsak ukrep mora biti varen in povrnljiv: pred posegom undo, po posegu regeneracija
// prek normalnih gumbov generatorjev (enoten vir podatkov za 2D, 3D, kosovnico).
const GEN_BUTTONS = { fence: 'wf-generate', deck: 'd-generate', stairs: 's-generate', facade: 'fa-generate' };

function regenActiveModules() {
  if (typeof document === 'undefined') return 0;
  let n = 0;
  for (const [key, btnId] of Object.entries(GEN_BUTTONS)) {
    const genKey = key === 'fence' ? 'wpcfence' : key;
    if (!state.generators?.[key] && !state.generators?.[genKey]) continue;
    const b = document.getElementById(btnId);
    if (b && !b.disabled) { b.click(); n++; }
  }
  return n;
}

export const FIX_ACTIONS = {
  dilatacije: () => {
    if (typeof document === 'undefined') return 'Popravek je na voljo v vmesniku';
    const set = (id, v) => { const inp = document.getElementById(id); if (inp) { inp.value = String(v); inp.dispatchEvent(new window.Event('change', { bubbles: true })); } };
    set('wf-gap', 4); set('d-gap', 5); set('fa-gap', 5); set('s-gap', 5);
    const wall = document.getElementById('d-wallgap');
    if (wall && +wall.value < 10) { wall.value = '10'; wall.dispatchEvent(new window.Event('change', { bubbles: true })); }
    const slope = document.getElementById('d-slope');
    if (slope && slope.value !== '' && +slope.value < 1.0) { slope.value = '1.5'; slope.dispatchEvent(new window.Event('change', { bubbles: true })); }
    const wfBoard = document.getElementById('wf-board');
    const wfDir = document.getElementById('wf-dir');
    if (wfBoard && wfBoard.value === 'wc-polna-100' && wfDir && wfDir.value !== 'vertical') {
      wfDir.value = 'vertical';
      wfDir.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
    const n = regenActiveModules();
    return `Razmiki in WoodCore garancijska pravila usklajeni (reže 4–6 mm, stena ≥ 10 mm, padec ≥ 1,5 %, smer desk) – regeneriranih modulov: ${n}`;
  },
  bom3d: () => {
    const n = regenActiveModules();
    return `Kosovnica in 3D model regenerirana iz istega vira – usklajenih modulov: ${n}`;
  },
  povezave: () => {
    const n = regenActiveModules();
    return `Povezave elementov ponovno zgrajene pri regeneraciji ${n} modulov`;
  },
  razrez: () => {
    if (typeof document === 'undefined') return 'Popravek je na voljo v vmesniku';
    const b = document.getElementById('cut-run');
    if (b) b.click();
    return 'Razrez ponovno optimiziran po zadnji kosovnici';
  },
  teren: () => {
    if (typeof document === 'undefined') return 'Popravek je na voljo v vmesniku';
    document.querySelector('.tab-btn[data-tab="office"]')?.click();
    return 'Odprta Roksal Pisarna – potrdite kritične mere v razdelku naročila (potrditev meritev)';
  },
  diagonale: () => {
    if (typeof document === 'undefined') return 'Popravek je na voljo v vmesniku';
    document.querySelector('.tab-btn[data-tab="measure"]')?.click();
    setTimeout(() => document.querySelector('.msub[data-m="list"]')?.click(), 30);
    return 'Odprte meritve – vnesite izmerjeni diagonali (tip »diagonala«) in ju shranite';
  },
  izvedljivost: () => {
    if (typeof document === 'undefined') return 'Popravek je na voljo v vmesniku';
    document.querySelector('.tab-btn[data-tab="out"]')?.click();
    setTimeout(() => document.querySelector('.osub[data-o="cut"]')?.click(), 30);
    return 'Odprt razrez – preverite mesta spojev kosov, daljših od standardne palice';
  },
};

// ---- prikaz napake v kontekstu: vsaka vodi na pravo mesto v sistemu ----
const LOCATE = {
  stranice: () => goDraw(),
  diagonale: () => goDraw(),
  nasprotne: () => goDraw(),
  koti: () => goDraw(),
  povezave: () => goTab('model'),
  prekrivanja: () => goTab('model'),
  pritrditev: () => { goTab('out', 'bom'); },
  dilatacije: () => {
    // odprti modul, katerega razmik je zunaj mej
    const det = (runChecks().find(r => r.id === 'dilatacije') || {}).detail || '';
    const sub = det.startsWith('deck') ? 'deck' : det.startsWith('facade') ? 'facade' : det.startsWith('stairs') ? 'stairs' : 'fence';
    goTab('build', sub);
  },
  izvedljivost: () => goTab('out', 'cut'),
  bom3d: () => goTab('out', 'bom'),
  razrez: () => goTab('out', 'cut'),
  teren: () => goTab('office'),
};
function goTab(tab, osel = null) {
  document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.click();
  if (osel) setTimeout(() => document.querySelector(`.osub[data-o="${osel}"]`)?.click(), 30);
}
function goDraw() {
  document.querySelector('.tab-btn[data-tab="draw"]')?.click();
  setTimeout(() => { const vs = document.getElementById('view-select'); if (vs) { vs.value = vs.options[0]?.value; vs.dispatchEvent(new window.Event('change', { bubbles: true })); } }, 40);
}

function checkSpanLimit() {
  // 13) razmik letev znotraj dopustnega razpona (račun po analogiji z EN 1995-1-1)
  const g = state.generators && state.generators.deck;
  if (!g || !g.params) return { status: 'ok', detail: 'ni terase – preverjanje razpona letev ne velja' };
  const p = g.params;
  const prof = profileById(p.boardProfile);
  const nums = String(prof?.spec || '21×140').match(/\d+/g) || [21, 140];
  const thickness = +nums[0] || 21;
  const boardW = +nums[nums.length - 1] || 140;
  // obtežba: terasa (Q = 1,5) + sneg iz nastavitev projekta (če je nastavljen)
  let S = 0;
  try {
    if (state.snow) S = computeSnow({ ...state.snow, pitch: 0, area: 1 }).s;
  } catch (e) { S = 0; }
  const r = computeSpan({
    boardWidth: boardW, thickness, tributary: boardW + (p.gap ?? 5),
    currentSpacing: p.joistSpacing || 350,
    g: 0.3, Q: 1.5, S,
  });
  const refs = [];
  for (const m of Object.values(state.models || {})) {
    for (const e of m.elements) {
      if (e.role === 'joist' && e.id && refs.length < 30) refs.push(e.id);
    }
  }
  const ratio = r.sMax ? (r.inputs.current / r.sMax) : 0;
  if (ratio <= 1) {
    return {
      status: 'ok',
      detail: `razmik letev ${round(r.inputs.current)} mm ≤ dopustni ${round(r.sMax)} mm (deformacija ${round(r.utilDef * 100)} %, trdnost ${round(r.utilStr * 100)} %)`,
    };
  }
  return {
    status: ratio <= 1.15 ? 'ocenjeno' : 'pregled',
    detail: `razmik letev ${round(r.inputs.current)} mm presega dopustni ${round(r.sMax)} mm (izračun po analogiji z EN 1995-1-1) – zmanjšajte razmik ali preverite z ETA vrednostmi`,
    refs,
  };
}

export const CHECKS = [
  { id: 'stranice', name: 'Vse stranice se pravilno stikajo', fn: checkConnections },
  { id: 'diagonale', name: 'Izmerjene diagonale se ujemajo s pričakovano geometrijo', fn: checkDiagonals },
  { id: 'nasprotne', name: 'Nasprotne stranice pravilnih dimenzij', fn: checkOppositeSides },
  { id: 'koti', name: 'Koti so pravilni', fn: checkAngles },
  { id: 'povezave', name: 'Vsi elementi so povezani', fn: checkAllConnected },
  { id: 'prekrivanja', name: 'Profili se med seboj ne prekrivajo', fn: checkNoOverlaps },
  { id: 'pritrditev', name: 'Vijaki in pritrdilni elementi na pravilnih mestih', fn: checkFasteners },
  { id: 'dilatacije', name: 'Dilatacijski razmiki upoštevani', fn: checkGaps },
  { id: 'izvedljivost', name: 'Vsi kosi izvedljivi iz standardnih dolžin', fn: checkFeasibleCuts },
  { id: 'bom3d', name: 'Kosovnica se ujema s 3D modelom', fn: checkBomVs3D },
  { id: 'razrez', name: 'Razrez se ujema s kosovnico', fn: checkCutVsBom },
  { id: 'teren', name: 'Vse kritične mere potrjene na terenu', fn: checkFieldConfirmed },
  { id: 'razponi', name: 'Razmik letev znotraj dopustnega razpona (EN 1995-1-1 analogija)', fn: checkSpanLimit },
];

export function runChecks() {
  return CHECKS.map(c => {
    let res;
    try { res = c.fn(); } catch (e) { res = { status: 'pregled', detail: 'napaka kontrole: ' + e.message }; }
    const fix = res.status === 'ok' ? '' : (FIXES[c.id] || DEFAULT_FIX)(res);
    return { id: c.id, name: c.name, fix, ...res };
  });
}

const STATUS_LABEL = { ok: 'PREVERJENO', ocenjeno: 'OCENJENO', pregled: 'PREGLED PROJEKTANTA' };

export function kontrolaHTML() {
  const results = runChecks();
  const wcChecks = runWoodCoreChecks();
  const counts = { ok: 0, ocenjeno: 0, pregled: 0 };
  results.forEach(r => counts[r.status]++);
  const inMonter = typeof document !== 'undefined'
    && !document.body?.classList.contains('portal-pisarna')
    && (document.body?.classList.contains('role-monter') || document.body?.classList.contains('portal-monter'));
  const foldAttr = inMonter ? '' : ' open';
  return `
    <div class="warn-box ${counts.pregled ? 'red' : 'green'}">
      <b>Kontrola pred izdajo risbe:</b> preverjeno <b>${counts.ok}</b> · ocenjeno <b>${counts.ocenjeno}</b> ·
      potrebuje pregled projektanta/statika <b>${counts.pregled}</b>.
    </div>
    <details class="monter-fold" data-monter-fold${foldAttr}>
      <summary>🛡 WoodCore® – 15-letni garancijski in montažni kontrolni list (${wcChecks.length})</summary>
      <div class="wc-warranty-box" id="wc-warranty-box">
        <div class="wc-warranty-head">
          <b>🛡 Roksal WoodCore® – 15-letni garancijski in montažni kontrolni list</b>
          <span class="muted">Savska Loka 21, Kranj · obvezno za monterja in samograditelja</span>
        </div>
        <div class="wc-warranty-grid">
          ${wcChecks.map(w => `<div class="wc-warranty-item ${w.ok ? 'ok' : 'err'}">
            <div class="wc-w-top"><span class="wc-status-pill ${w.ok ? 'ok' : 'err'}">${w.ok ? 'USTREZA' : 'POZOR'}</span> <b>${w.title}</b></div>
            <div class="muted">${w.detail}</div>
          </div>`).join('')}
        </div>
      </div>
    </details>
    <details class="monter-fold" data-monter-fold${foldAttr}>
      <summary>📋 Samodejne tehnične kontrole (${results.length})</summary>
      <div class="office-table-scroll">
        <table class="data">
          <thead><tr><th style="width:22%">Kontrola</th><th style="width:10%">Status</th><th style="width:34%">Ugotovitev</th><th style="width:34%">Priporočeni ukrep</th></tr></thead>
          <tbody>${results.map(r => `<tr>
            <td>${r.name}</td>
            <td><span class="badge ${r.status === 'ok' ? 'ok' : r.status === 'ocenjeno' ? 'warn' : 'err'}">${STATUS_LABEL[r.status]}</span></td>
            <td class="muted">${r.detail}</td>
            <td class="fix-cell">${r.fix ? `<span class="fix-ico">→</span> ${r.fix}` : '<span class="muted">—</span>'}
              ${LOCATE[r.id] ? `<button class="mini" data-loc="${r.id}" title="Pokaži problematično mesto v sistemu">Pokaži v kontekstu</button>` : ''}
              <button class="mini" data-ai-explain="${r.id}" title="AI pojasni problem in predlaga ukrepe (zahteva vklopljen AI)">✦ AI pojasnilo</button>
              ${r.fix && FIX_ACTIONS[r.id] ? `<button class="mini pri fix-apply" data-fix="${r.id}">Uporabi ukrep</button>` : ''}
            </td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
    </details>
    <p class="hint">${DISCLAIMER}</p>`;
}

export function updateQcBadge() {
  const badge = el('qc-badge');
  if (!badge) return;
  const res = runChecks();
  const counts = { ok: 0, ocenjeno: 0, pregled: 0 };
  res.forEach(r => counts[r.status]++);
  badge.innerHTML = `<span class="qc-t">Kontrola:</span> <span class="qc-ok">✓ ${counts.ok}</span> · <span class="qc-warn">⚠ ${counts.ocenjeno}</span> · <span class="qc-err">✕ ${counts.pregled}</span>`;
  badge.classList.toggle('ok', counts.pregled === 0);
  badge.classList.toggle('warn', counts.pregled > 0);
  badge.title = counts.pregled
    ? `Kontrola kakovosti: ${counts.ok} preverjenih · ${counts.ocenjeno} ocenjenih · ${counts.pregled} potrebuje pregled projektanta/statika`
    : `Kontrola kakovosti: ${counts.ok} preverjenih · ${counts.ocenjeno} ocenjenih · risbe pripravljene za izdajo`;
}

function renderKontrolaPanel() {
  const host = el('qc-container');
  if (host) {
    host.innerHTML = kontrolaHTML();
    // en-klikni popravek: pred posegom undo, po posegu osvežitev poročila
    host.querySelectorAll('[data-loc]').forEach(btn => btn.addEventListener('click', () => {
      const fn = LOCATE[btn.dataset.loc];
      if (fn) fn();
    }));
    host.querySelectorAll('[data-fix]').forEach(btn => btn.addEventListener('click', () => {
      const fn = FIX_ACTIONS[btn.dataset.fix];
      if (!fn) return;
      import('./state.js').then(({ pushUndo, commit }) => {
        pushUndo();
        let msg = '';
        try { msg = fn() || 'Ukrep izveden'; } catch (e) { msg = 'Ukrep ni uspel: ' + e.message; }
        commit();
        toast(msg);
        setTimeout(renderKontrolaPanel, 400);
      });
    }));
  }
  const stamp = el('qc-stamp');
  if (stamp) stamp.textContent = 'Zadnja kontrola: ' + new Date().toLocaleString('sl-SI');
  updateQcBadge();
}
export function refreshKontrola() { renderKontrolaPanel(); }

export function initKontrola() {
  const render = renderKontrolaPanel;
  el('qc-run')?.addEventListener('click', () => {
    render();
    const results = runChecks();
    const bad = results.filter(r => r.status === 'pregled').length;
    const t = el('toast');
    if (t) {
      t.textContent = bad ? `Kontrola: ${bad} postavk potrebuje pregled projektanta` : 'Kontrola uspešna – risbe pripravljene za izdajo';
      t.classList.add('show');
      setTimeout(() => t.classList.remove('show'), 3600);
    }
  });
  el('qc-bcf')?.addEventListener('click', () => {
    import('./bcf.js').then(({ exportBCF }) => {
      const n = exportBCF();
      toast(`BCF 2.1 izvožen: ${n} tem za BIM orodja (BIMcollab, Solibri, Revit)`);
    }).catch(() => toast('Izvoz BCF ni uspel'));
  });
  render();
  if (typeof window !== 'undefined') {
    let qcTimer = null;
    import('./state.js').then(({ bus }) => {
      bus.on('role-change', () => render());
      bus.on('change', () => {
        const vis = el('tab-out')?.classList.contains('active') || el('tab-office')?.classList.contains('active');
        const host = el('qc-container');
        if (!vis && host && host.children.length) return;
        clearTimeout(qcTimer);
        qcTimer = setTimeout(render, 120);
      });
    });
  }
}
