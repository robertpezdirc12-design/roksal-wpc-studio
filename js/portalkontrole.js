// TEHNICNE KONTROLE V KONFIGURATORJU STRANKE
//
// Namen: stranka mora že med izrisom videti, ali so njene mere tehnično
// smiselne – ne šele ko jo pokliče svetovalec. Prej je konfigurator kazal
// samo povrsino in število desk, nobene kontrole.
//
// POMEMBNO: meje tu NISO izmisljene. Prepisane so iz obstoječe kode:
//   - terase:  js/norms.js (DECK_NORMS) in js/deck.js
//   - ograje:  js/wpcfence.js (opozorila o razmiku stebrov, visini, rezi)
// Če se meja v generatorju spremeni, jo je treba spremeniti tudi tu - zato
// so vse meje zbrane na enem mestu (MEJE), ne raztresene po funkcijah.
//
// MEJA ODGOVORNOSTI: to so geometrijske in izkušenjske kontrole, NE statika.
// Nosilnost mora potrditi pooblaščeni inženir. To je v besedilu tudi
// izrecno napisano, da stranka ne sklepa, da je izračun potrdil statiko.

export const MEJE = {
  deck: {
    joistSpacingMax: 400,   // norms.js: DECK_NORMS.joistSpacingMax
    joistSpacingBest: 350,  // norms.js: DECK_NORMS.joistSpacingBest
    supportSpacingMax: 500, // norms.js: DECK_NORMS.supportSpacingMax
    gapMin: 4, gapMax: 6,   // norms.js: DECK_NORMS.gapMin / gapMax
    wallGapMin: 10,         // norms.js: DECK_NORMS.wallGapMin
    heightMin: 80,          // norms.js: DECK_NORMS.heightMin
    slopeMin: 1, slopeMax: 2, // norms.js: DECK_NORMS.slopeMin / slopeMax
  },
  fence: {
    postSpacingMax: 2400,   // wpcfence.js: "priporočeno najvec 2400 mm"
    heightSoftMax: 2000,    // wpcfence.js: nad 2000 mm vetrna obremenitev
    gapMin: 3, gapMax: 5,   // wpcfence.js: "priporočeno 3-5 mm"
  },
};

// Vrednosti za teraso. Vzete iz generatorja, da so enake kot v kosovnici.
// Portal nima polj za razmik letev in podpor (privzete vrednosti generatorja),
// zato jih tu nastavimo enako kot deckParamsFromForm().
export const DECK_PRIVZETO = {
  joistSpacing: 350,
  supportSpacing: 500,
  gap: 5,
  height: 150,
  slopePct: 1.5,
  wallGap: 10,
  boardThickness: 25, // WoodCore KLASIK/RUSTIC 150x25
};

const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
const fmt = (v, d = 0) => (Math.round(v * 10) / 10).toFixed(d).replace('.', ',');

// Ena kontrola: kaj smo izmerili, kakšna je priporočena meja in ali je v redu.
function k(oznaka, vrednost, meja, enota, opis) {
  // Stevila izpisujemo po slovensko (decimalna vejica) - v besedilu "1,5 %"
  // je za stranko berljivo, "1.5 %" pa je videti kot napaka.
  const prikaz = enota === 'kos' || enota === 'kg'
    ? String(Math.round(vrednost))
    : String(Math.round(vrednost * 10) / 10).replace('.', ',');
  return { oznaka, vrednost, prikaz, meja, enota, opis, ok: vrednost >= meja.lo && vrednost <= meja.hi };
}
// Kontrola, ki temelji na PRIVZETI vrednosti, ne na vnosu stranke, mora biti
// tako tudi oznacena. Sicer stranka misli, da je potrdila razpon letev, ki ga
// nikoli ni vnesla - in "vse v mejah" postane zavajajoce.
function kp(oznaka, vrednost, meja, enota, opis) {
  return { ...k(oznaka, vrednost, meja, enota, opis), privzeto: true };
}

// ---- TERASE ----
export function kontroleTerase(st, izračun = {}) {
  const M = MEJE.deck;
  const P = DECK_PRIVZETO;
  const out = [];
  const L = Math.max(0, num(st.lengthMm));
  const W = Math.max(0, num(st.widthOrHeightMm));

  // Razpon letev - najpogostejša napaka: deska se povesi med letvama.
  const joist = num(izračun.joistSpacing, P.joistSpacing);
  out.push(kp('Razpon letev', joist,
    { lo: 150, hi: M.joistSpacingMax },
    'mm',
    joist > M.joistSpacingMax
      ? `Presega mejo ${M.joistSpacingMax} mm - deska se povesi. Zmanjšajte razmik.`
      : joist > M.joistSpacingBest
        ? `Nad priporočenih ${M.joistSpacingBest} mm; se dopustno, a deska bolj diha.`
        : `V priporočenih mejah (do ${M.joistSpacingBest} mm).`));

  // Razmik podpor (podnožij) - vpliva na stabilnost in število podnožij.
  const sup = num(izračun.supportSpacing, P.supportSpacing);
  out.push(kp('Razmik podpor', sup,
    { lo: 200, hi: M.supportSpacingMax },
    'mm',
    sup > M.supportSpacingMax
      ? `Presega priporočeno najvec ${M.supportSpacingMax} mm.`
      : 'V priporočenih mejah.'));

  // Reza med deskami - premajhna povzroči, da se terasa "dvigne" ob segrevanju.
  const gap = num(izračun.gap, P.gap);
  out.push(kp('Reža med deskami', gap,
    { lo: M.gapMin, hi: M.gapMax },
    'mm',
    gap < M.gapMin
      ? `Premajhna – WPC se ob segrevanju razširi in terasa se lahko dvigne. Najmanj ${M.gapMin} mm.`
      : gap > M.gapMax
        ? `Prevelika – v režo se lovi umazanija, deska se bolj premika.`
        : `V priporočenih mejah (${M.gapMin}-${M.gapMax} mm).`));

  // Višina konstrukcije - pod 80 mm ni prezračevanja, WPC pod deskami gnije.
  const h = num(izračun.height, P.height);
  out.push(kp('Višina nad tlemi', h,
    { lo: M.heightMin, hi: 1200 },
    'mm',
    h < M.heightMin
      ? `Pod ${M.heightMin} mm ni prezračevanja pod deskami.`
      : 'Zadostuje za prezračevanje podkonstrukcije.'));

  // Naklon - brez njega voda zastaja v utorih in pozimi zmrzne.
  const slope = num(izračun.slopePct, P.slopePct);
  out.push(kp('Nagib za odvodnjavanje', slope,
    { lo: M.slopeMin, hi: M.slopeMax },
    '%',
    slope < M.slopeMin
      ? `Manj kot ${M.slopeMin} % - voda zastaja, pozimi zmrzne v utorih (garancija WoodCore).`
      : slope > M.slopeMax
        ? `Več kot ${M.slopeMax} % - opazno pobočje, preverite uporabo.`
        : `V priporočenih mejah (${M.slopeMin}-${M.slopeMax} %).`));

  // Dilatacija ob fasadi - če je ni, terasa ob zvijanju pritisne na zid.
  out.push(kp('Dilatacija ob fasadi', num(izračun.wallGap, P.wallGap),
    { lo: M.wallGapMin, hi: 60 },
    'mm',
    num(izračun.wallGap, P.wallGap) < M.wallGapMin
      ? `Najmanj ${M.wallGapMin} mm, sicer terasa ob segrevanju pritisne na fasado.`
      : 'Zadostuje za raztezanje.'));

  // Teža - važen podatek za dostavo in za to, ali je podlaga sploh predvidena.
  // Računamo iz dolžine desk × kg/m profilov (podatki iz kataloga).
  const teža = num(izračun.tezaKg);
  if (teža > 0) {
    out.push({
      oznaka: 'Ocena teže materiala',
      vrednost: Math.round(teža),
      meja: { lo: 0, hi: Infinity },
      enota: 'kg',
      opis: 'Za dostavo in preveritev podlage. Ne vključuje orodja in obtežbe ljudi.',
      ok: true,
      informativno: true,
    });
  }

  const površina = (L / 1000) * (W / 1000);
  return { kontrole: out, površina, opozoril: out.filter((x) => !x.ok).length };
}

// ---- OGRAJE ----
export function kontroleOgraje(st, izračun = {}) {
  const M = MEJE.fence;
  const out = [];
  const višina = Math.max(0, num(st.widthOrHeightMm));

  const razmik = num(izračun.postSpacingMm, 1800);
  out.push(k('Razmik stebrov', razmik,
    { lo: 600, hi: M.postSpacingMax },
    'mm',
    razmik > M.postSpacingMax
      ? `Presega priporočeno najvec ${M.postSpacingMax} mm. Deska se med stebri povesi.`
      : razmik > 2000
        ? 'Blizu zgornje meje – pri višjih ograjah razmislite o gostejših stebrih.'
        : 'V priporočenih mejah.'));

  out.push(k('Višina ograje', višina,
    { lo: 300, hi: M.heightSoftMax },
    'mm',
    višina > M.heightSoftMax
      ? `Nad ${M.heightSoftMax} mm je potreben izračun vetrne obremenitve in globine sidranja.`
      : 'V običajnih mejah za ograjo.'));

  const reza = num(izračun.gap, 5);
  out.push(k('Reža med deskami', reza,
    { lo: M.gapMin, hi: M.gapMax },
    'mm',
    reza < M.gapMin
      ? `Premajhna – najmanj ${M.gapMin} mm zaradi raztezanja WPC.`
      : reza > M.gapMax
        ? 'Prevelika – vidne so vrzeli, vidi se skozi ograjo.'
        : `V priporočenih mejah (${M.gapMin}-${M.gapMax} mm).`));

  // Stebri: število polj + 1. Stranka to vidi v kosovnici, a ne ve, zakaj.
  const stebri = num(izračun.stebri);
  if (stebri > 0) {
    out.push({
      oznaka: 'Število stebrov', vrednost: stebri,
      meja: { lo: 0, hi: Infinity }, enota: 'kos',
      opis: 'Polja + 1 (vsako polje ima steber na obeh koncih).',
      ok: true, informativno: true,
    });
  }

  const teža = num(izračun.tezaKg);
  if (teža > 0) {
    out.push({
      oznaka: 'Ocena teže materiala', vrednost: Math.round(teža),
      meja: { lo: 0, hi: Infinity }, enota: 'kg',
      opis: 'Za dostavo in dvig na teren.', ok: true, informativno: true,
    });
  }

  return { kontrole: out, opozoril: out.filter((x) => !x.ok).length };
}

// TEZA MATERIALA iz kataloga.
//
// Stranka vprasa "koliko to skupaj tehta" - za dostavo in za to, ali bo
// podlaga zdrzala. Računamo iz dolžinskih metrov in kg/m iz kataloga profilov.
// Če profil nima mase, ga preskočimo – raje manj natančno kot izmišljeno.
export function tezaMateriala(vrstice = []) {
  let kg = 0, znanih = 0, neznanih = 0;
  for (const v of vrstice) {
    const m = Number(v.masaKg);
    if (Number.isFinite(m) && m > 0) { kg += m; znanih++; }
    else neznanih++;
  }
  return { kg: Math.round(kg), znanih, neznanih };
}

// TEZA IZ GENERATORJA (terase).
//
// Najbolj zanesljiv vir: generator sam ve, koliko kosov katerega profila gre
// v teraso. Zato mase ne ugibamo iz imen vrstic, ampak vzamemo njegov summary
// in pomnozimo s kg/m iz kataloga. Če kakšen profil nima mase, ga preskočimo
// in to povemo - raje manj natancno kot izmisljeno število.
export function tezaTerase(summary = {}, profileById) {
  const p = (id) => { try { return (typeof profileById === 'function' ? profileById(id) : null) || {}; } catch (e) { return {}; } };
  const deske = p('wc-klasik-4000');
  const letve = p('wc-podlozna-40x30');
  const podnožja = p('wc-zakljucna-45x55');
  let kg = 0, manjka = 0;
  const dodaj = (n, dolzinaM, prof) => {
    const n2 = Number(n) || 0;
    if (n2 <= 0) return;
    const kgm = Number(prof.kgPerM);
    if (!(kgm > 0)) { manjka++; return; }
    kg += n2 * (Number(dolzinaM) || 0) * kgm;
  };
  // Deske: dolžina palice iz kataloga (4,0 m) – enako kot v kosovnici.
  dodaj(summary.boardPieces, (Number(deske.stock) || 4000) / 1000, deske);
  // Letve: dolžina = globina terase (letve tečejo po širini).
  dodaj(summary.joistPieces, (Number(summary.width) || 0) / 1000, letve);
  // Podnožja: kosovna masa ni v katalogu – ocenimo 0,12 kg/kos (plastično
  // nastavljivo podnožje). To je ocena in je tako tudi označeno.
  const pod = Number(summary.pedestalQty) || 0;
  if (pod > 0) kg += pod * 0.12;
  return { kg: Math.round(kg), manjka, ocenaPodnozij: pod > 0 };
}

// TEZA IZ KOSOVNICE (ograje in ostalo).
//
// Pri ograjah kosovnica navaja število kosov, ne dolzinskih metrov. Zato
// vzamemo skupno dolžino materiala in jo pomnožimo s kg/m nosilnega profila.
export function tezaOgraje(st, profileById, skupnaDolzinaMm) {
  let prof = {};
  try { prof = (typeof profileById === 'function' ? profileById(st.profileId) : null) || {}; } catch (e) { prof = {}; }
  const kgm = Number(prof.kgPerM);
  const m = (Number(skupnaDolzinaMm) || 0) / 1000;
  const visinaM = (Number(st.widthOrHeightMm) || 0) / 1000;
  if (!(kgm > 0) || m <= 0) return { kg: 0, manjka: 1 };
  // Deske: dolžina x višina / širina deske (priblizno število metrov deske).
  const boardW = (Number(prof.boardWidth) || 150) / 1000;
  const vrst = Math.max(1, Math.ceil((Number(st.widthOrHeightMm) || 0) / ((Number(prof.boardWidth) || 150) + 5)));
  const dolzM = m * vrst;
  let kg = dolzM * kgm;
  // Stebri: ALU 60×60, 1,28 kg/m, višina = višina ograje + 0,4 m v tla.
  const stebri = Math.max(1, Math.round((Number(st.postSpacingMm) || 1800) > 0 ? m * 1000 / (Number(st.postSpacingMm) || 1800) : 1) + 1);
  kg += stebri * (visinaM + 0.4) * 1.28;
  return { kg: Math.round(kg), manjka: 0, stebri };
}

// Skupni vhod: izbere pravi sklop glede na kategorijo.
export function kontroleZaKategorijo(kategorija, st, izračun = {}) {
  const kat = String(kategorija || '');
  if (kat === 'deck') return { ...kontroleTerase(st, izračun), vrsta: 'deck' };
  if (kat.startsWith('fence') || kat === 'partition' || kat === 'carport') {
    return { ...kontroleOgraje(st, izračun), vrsta: 'fence' };
  }
  return { kontrole: [], opozoril: 0, vrsta: 'drugo' };
}
