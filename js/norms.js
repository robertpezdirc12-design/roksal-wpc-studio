// Normativna preverjanja (priporočene vrednosti gradbene prakse) in obvezno obvestilo.
// POZOR: modul preverja LE geometrijo. Statične nosilnosti in skladnosti z gradbenimi
// predpisi programska oprema NE potrjuje.

// Dokazni panel (vzorec »measured checks«): izmerjene vrednosti proti priporočenim
// mejam – uporabnik takoj vidi, kaj je bilo izračunano in preverjeno.
export function proofHTML(kind, s = {}) {
  const rows = [];
  const add = (label, val, lo, hi, unit = 'mm') => {
    if (val == null || !isFinite(val)) return;
    const okv = (lo == null || val >= lo) && (hi == null || val <= hi);
    const range = lo != null && hi != null ? `${lo}–${hi}` : lo != null ? `≥ ${lo}` : `≤ ${hi}`;
    rows.push({ label, val: `${Math.round(val * 10) / 10} ${unit}`, range, ok: okv });
  };
  if (kind === 'stairs') {
    add('Višina stopnice', s.riser, 150, 200);
    add('Globina pohoda', s.tread, 260, 400);
    add('Naklon', s.slopeDeg, 20, 45, '°');
  } else if (kind === 'deck') {
    add('Reža med deskami', s.gap, 4, 6);
    add('Razmik letev', s.joistSpacing, null, 600);
    add('Nagib', s.slopePct ?? s.slope, null, 2.5, '%');
  } else if (kind === 'wpcfence') {
    add('Reža med deskami', s.gap, 3, 5);
    add('Razmik stebrov', s.postSpacingMax ?? s.postSpacing, null, 2500);
    add('Višina ograje', s.height, null, 2100);
  } else if (kind === 'facade') {
    add('Prezračevalni prostor', s.vent, 20, 60);
    add('Razmik letev', s.battenSpacing, null, 900);
    add('Dilatacijska reža', s.gap, 4, 6);
  }
  if (!rows.length) return '';
  return `<div class="gen-proof"><b>✓ Izmerjeno in preverjeno</b>${rows.map(r =>
    `<span class="gp ${r.ok ? 'ok' : 'warn'}" title="Priporočeno: ${r.range}">${r.ok ? '✓' : '⚠'} ${r.label}: <b>${r.val}</b> <i>(${r.range})</i></span>`).join('')}</div>`;
}

export const DISCLAIMER =
  'OPOZORILO: Programska oprema preverja izključno geometrijo in skladnost dimenzij s priporočenimi ' +
  'vrednostmi gradbene prakse. Statične nosilnosti, stabilnosti in skladnosti z veljavnimi gradbenimi ' +
  'predpisi NE potrjuje. Konstrukcijsko zasnovo, nosilne elemente in pritrditve mora potrditi ' +
  'pooblaščeni inženir (statik / projektant) v okviru projekta za izvedbo.';

export const DISCL_SHORT = 'Geometrijska preveritev – nosilnost potrdi pooblaščeni inženir.';

// ---- Stopnice: priporočene vrednosti ----
export const STAIR_NORMS = {
  riserMin: 120, riserMax: 175, riserBest: [150, 170],
  treadMin: 250, treadBest: [270, 300],
  comfortMin: 600, comfortMax: 650,      // 2h + g
  slopeMin: 20, slopeMax: 45, slopeBest: [30, 35],
  widthMin: 800, widthEscape: 900,
  headroomMin: 2000, headroomBest: 2100,
  handrailHeight: 900, handrailHeightChild: 650,
  stepsPerFlightMax: 17, stepsPerFlightMin: 3,
  guardHeightMin: 900,
};

export function checkStairs({ h, g, slopeDeg, width, headroomAvailable, stepsPerFlight, hasGuardNeed }) {
  const w = [];
  const N = STAIR_NORMS;
  if (h < N.riserMin || h > N.riserMax) {
    w.push(`Višina stopnice ${round1(h)} mm je zunaj priporočenega območja ${N.riserMin}–${N.riserMax} mm (optimalno ${N.riserBest[0]}–${N.riserBest[1]} mm).`);
  }
  if (g < N.treadMin) {
    w.push(`Globina pohoda ${round1(g)} mm je manjša od priporočenih najmanj ${N.treadMin} mm (optimalno ${N.treadBest[0]}–${N.treadBest[1]} mm).`);
  }
  const comfort = 2 * h + g;
  if (comfort < N.comfortMin || comfort > N.comfortMax) {
    w.push(`Preveritev udobja (2h+g = ${round1(comfort)} mm) je zunaj območja ${N.comfortMin}–${N.comfortMax} mm – hoja bo neudobna.`);
  }
  if (slopeDeg < N.slopeMin || slopeDeg > N.slopeMax) {
    w.push(`Naklon ${round1(slopeDeg)}° je zunaj priporočenega območja ${N.slopeMin}–${N.slopeMax}° (optimalno ${N.slopeBest[0]}–${N.slopeBest[1]}°).`);
  }
  if (width < N.widthMin) {
    w.push(`Širina stopnišča ${round1(width)} mm je manjša od priporočenih ${N.widthMin} mm (za evakuacijske poti ${N.widthEscape} mm).`);
  }
  if (headroomAvailable != null && headroomAvailable < N.headroomMin) {
    w.push(`Svetla višina ${round1(headroomAvailable)} mm je manjša od zahtevanih ${N.headroomMin} mm (priporočeno ${N.headroomBest} mm).`);
  }
  if (stepsPerFlight > N.stepsPerFlightMax) {
    w.push(`V enem letu je ${stepsPerFlight} stopnic – priporočeno največ ${N.stepsPerFlightMax}, vmesni podest je zaželen.`);
  }
  if (stepsPerFlight < N.stepsPerFlightMin) {
    w.push(`V enem letu je samo ${stepsPerFlight} stopnic – priporočeno najmanj ${N.stepsPerFlightMin}.`);
  }
  return w;
}

// ---- Terasa: priporočene vrednosti ----
export const DECK_NORMS = {
  joistSpacingMax: 400, joistSpacingBest: 350,
  supportSpacingMax: 500,
  gapMin: 4, gapMax: 6,
  wallGapMin: 10,
  heightMin: 80,
  slopeMin: 1, slopeMax: 2,
};

export function checkDeck({ joistSpacing, supportSpacing, gap, height, slopePct, boardThickness = 21 }) {
  const w = [];
  const N = DECK_NORMS;
  if (joistSpacing > N.joistSpacingBest && boardThickness <= 21) {
    w.push(`Razmik letev ${round1(joistSpacing)} mm – pri ${boardThickness} mm debelih deskah priporočamo največ ${N.joistSpacingBest} mm (meja ${N.joistSpacingMax} mm).`);
  }
  if (joistSpacing > N.joistSpacingMax) w.push(`Razmik letev ${round1(joistSpacing)} mm presega mejo ${N.joistSpacingMax} mm – tveganje upogiba desk.`);
  if (supportSpacing > N.supportSpacingMax) w.push(`Razmik podpor ${round1(supportSpacing)} mm – priporočeno največ ${N.supportSpacingMax} mm.`);
  if (gap < N.gapMin) w.push(`Reža med deskami ${round1(gap)} mm – zaradi raztezanja WPC upoštevajte ${N.gapMin}–${N.gapMax} mm.`);
  if (gap > N.gapMax) w.push(`Reža med deskami ${round1(gap)} mm je večja od priporočenih ${N.gapMax} mm.`);
  if (height < N.heightMin) w.push(`Višina konstrukcije ${round1(height)} mm – za prezračevanje priporočamo najmanj ${N.heightMin} mm.`);
  if (slopePct != null && (slopePct < N.slopeMin || slopePct > N.slopeMax)) {
    w.push(`Nagib ${round1(slopePct)} % – za odvodnjavanje priporočamo ${N.slopeMin}–${N.slopeMax} % v smeri odvodnjavanja.`);
  }
  return w;
}

function round1(v) { return Math.round(v * 10) / 10; }

// ---- Fasade: priporočene vrednosti ----
export const FACADE_NORMS = {
  ventGapMin: 20, ventGapBest: [25, 40],
  battenSpacingMax: 600, battenSpacingBest: [400, 500],
  anchorSpacingMax: 800, anchorSpacingBest: [400, 600],
  gapMin: 4, gapMax: 6,
  zoneWidthMax: 8000, zoneGap: 10,
  openingGap: 8,
};

export function checkFacade({ battenSpacing, anchorSpacing, gap, vent, zoneWidth, substrate, openings = 0, height = 0 }) {
  const w = [];
  const N = FACADE_NORMS;
  if (vent != null && vent < N.ventGapMin) {
    w.push(`Prezračevalni prostor ${round1(vent)} mm – priporočamo najmanj ${N.ventGapMin} mm (optimalno ${N.ventGapBest[0]}–${N.ventGapBest[1]} mm) za odvod pare in hlajenje obloge.`);
  }
  if (battenSpacing > N.battenSpacingMax) {
    w.push(`Razmik nosilnih letev ${round1(battenSpacing)} mm presega priporočenih ${N.battenSpacingMax} mm za 21 mm debele deske (optimalno ${N.battenSpacingBest[0]}–${N.battenSpacingBest[1]} mm).`);
  }
  if (anchorSpacing > N.anchorSpacingMax) {
    w.push(`Razmik pritrdilnih elementov (sidranje) ${round1(anchorSpacing)} mm presega priporočenih ${N.anchorSpacingMax} mm.`);
  }
  if (gap < N.gapMin || gap > N.gapMax) {
    w.push(`Dilatacijska reža med deskami ${round1(gap)} mm – priporočeno ${N.gapMin}–${N.gapMax} mm zaradi raztezanja WPC.`);
  }
  if (zoneWidth > N.zoneWidthMax) {
    w.push(`Delovna površina ${round1(zoneWidth)} mm – priporočeno največ ${N.zoneWidthMax} mm med dilatacijskimi stiki (razdelite fasado na več delovnih površin).`);
  }
  if (openings > 0) w.push(`Okoli ${openings} odprtin obvezno izvedite obrobe (kapljo) z odmikom ${N.openingGap} mm – preprečitev vstopa vode.`);
  if (substrate === 'panel') w.push('Podlaga »panel/sandwich«: uporabite posebna sidra za tanke in votle obloge in preverite nosilnost pri proizvajalcu.');
  if (height > 8000) w.push(`Višina fasade ${round1(height)} mm – za višje objekte preverite vetrne obremenitve in statično zasnovo podkonstrukcije (potrditev statika je obvezna).`);
  return w;
}
