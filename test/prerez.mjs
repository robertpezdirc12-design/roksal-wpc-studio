// TEST PREREZOV: rocni vnos oblike prereza + kontrola smiselnosti glede na maso.
//
// Ozadje: Roksal NI imel pravih prerezov profilov (le sirina x debelina kot
// skatla). Namesto da bi jih izmislili, je dodan mehanizem za rocni vnos in
// kontrola, ki pove, ali se vpisani prerez ujema z maso (kg/m).
//
// Gostota WPC je ~1,4 kg/dm3. Ce se prerez in masa ne ujemata, je eden od
// podatkov napacen - in to je natanko tisto, kar mora orodje pokazati.
import {
  profileById, sectionCheck, sectionArea, normalizeSection, sectionDensityRange,
  PROFILES, newState, setState, applyCatalogData,
} from '../js/state.js';
import { parseSectionText, sectionToText, sectionAudit, sectionGaps, sectionConflicts } from '../js/prerez.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

setState(newState());

// ================= 1. formalni zapis prereza =================
console.log('1) Oblika prereza: branje in pisanje');
{
  const a = parseSectionText('92x45');
  ok(a && a.w === 92 && a.h === 45, 'preberi "92x45" -> 92 x 45');
  ok(a && a.holes.length === 0, 'brez lukenj -> polna skatla');

  const b = parseSectionText('92x45; 53x30 @ 19.5,0');
  ok(b && b.w === 92 && b.h === 45, 'preberi obrobo z luknjo');
  ok(b && b.holes.length === 1, 'ena luknja');
  ok(b && near(b.holes[0].w, 53) && near(b.holes[0].h, 30), 'luknja 53 x 30');
  ok(b && near(b.holes[0].x, 19.5) && near(b.holes[0].y, 0), 'luknja na (19,5; 0)');

  // brez koordinat -> luknja se centrira
  const c = parseSectionText('92x45; 53x30');
  ok(c && near(c.holes[0].x, (92 - 53) / 2), 'brez koordinat se luknja centrira');

  // locilo je lahko x, × ali *
  for (const t of ['92x45', '92×45', '92*45']) {
    const p = parseSectionText(t);
    ok(p && p.w === 92 && p.h === 45, `locilo "${t.slice(2, 3)}" je prebrano`);
  }

  // napacni vnosi vrnejo null, ne izmislijo si stevilke
  for (const bad of ['', 'abc', '92', 'x45', '92x0', '-5x10']) {
    ok(parseSectionText(bad) === null, `napacen vnos ${JSON.stringify(bad)} -> null`);
  }

  // pisanje nazaj v enak zapis
  ok(sectionToText(parseSectionText('92x45; 53x30 @ 19.5,0')) === '92x45; 53x30 @ 19.5,0',
    'zapis -> branje -> zapis je enak');
}

// ================= 2. ploscina prereza =================
console.log('2) Ploscina prereza (mm2)');
{
  ok(near(sectionArea({ w: 92, h: 45, holes: [] }), 4140), 'polna 92x45 = 4140 mm2');
  ok(near(sectionArea({ w: 92, h: 45, holes: [{ x: 19.5, y: 0, w: 53, h: 30 }] }), 2550),
    '92x45 z utorom 53x30 = 2550 mm2 (4140 - 1590)');
  ok(near(sectionArea({ w: 100, h: 12, holes: [] }), 1200), 'POLNA-100 = 1200 mm2');
  // luknja zunaj obrobe se zavrne (ne sme tiho povecati ploscine)
  const out = normalizeSection({ w: 50, h: 50, holes: [{ x: 40, y: 40, w: 30, h: 30 }] });
  ok(out && out.holes.length === 0, 'luknja zunaj obrobe se zavrne');
  ok(sectionArea(null) === null, 'brez prereza -> null (ne 0)');
}

// ================= 3. kontrola smiselnosti =================
console.log('3) Kontrola: ali se prerez ujema z maso?');
{
  // gostota = masa[kg] * 1000 / (A[mm2] * 1000 / 1000) = masa * 1000 / A
  const g = (kg, A) => Math.round((kg * 1000 / A) * 100) / 100;

  // rocaj: 2,35 kg/m in 2550 mm2 -> 0,92 kg/dm3 (pod spodnjo mejo 1,25)
  const roc = sectionCheck(profileById('wc-rocaj-92x45'));
  ok(roc && roc.area === 2550, 'rocaj: ploscina 2550 mm2');
  ok(roc && near(roc.density, g(2.35, 2550), 0.01), `rocaj: gostota ${roc.density} = masa/ploscina`);
  ok(roc && roc.ok === false, 'rocaj: kontrola pravi NE UJEMA (0,92 < 1,25)');
  ok(roc && /prevelik/.test(roc.message), 'rocaj: sporocilo pove, da je prerez prevelik');

  // ce bi bil rocaj POLN (4140), bi bila gostota se nizja -> prav tako ne ujema
  const poln = sectionCheck({ kgPerM: 2.35, section: { w: 92, h: 45, holes: [] } });
  ok(poln.ok === false && poln.density < roc.density,
    `polna skatla da nizjo gostoto (${poln.density}) kot z utorom (${roc.density})`);

  // profil, ki se ujema: masa 1,4 kg/m pri 1000 mm2 -> 1,40 kg/dm3
  const good = sectionCheck({ kgPerM: 1.4, section: { w: 40, h: 25, holes: [] } });
  ok(good.ok === true, `1000 mm2 in 1,4 kg/m se ujema (gostota ${good.density})`);
  ok(/ujemata/.test(good.message), 'sporocilo ob ujemanju je pritrdilno');

  // meje obmocja
  ok(sectionDensityRange.min === 1.25 && sectionDensityRange.max === 1.55, 'obmocje gostote 1,25-1,55');
  const low = sectionCheck({ kgPerM: 1.2, section: { w: 40, h: 25, holes: [] } });
  ok(low.ok === false, '1,20 kg/dm3 je pod mejo -> ne ujema');
  const high = sectionCheck({ kgPerM: 1.6, section: { w: 40, h: 25, holes: [] } });
  ok(high.ok === false, '1,60 kg/dm3 je nad mejo -> ne ujema');

  // brez mase -> ne trdi ne da ne
  const nom = sectionCheck({ section: { w: 92, h: 45, holes: [] } });
  ok(nom.ok === null, 'brez mase -> ok = null (ne ugiba)');
}

// ================= 4. prerez NE vpliva na maso =================
console.log('4) Prerez ne spremeni mase (masa ostaja kg/m)');
{
  setState(newState());
  const before = profileById('wc-rocaj-92x45').kgPerM;
  ok(before === 2.35, 'rocaj ima maso 2,35 kg/m iz cenika');
  const chk = sectionCheck(profileById('wc-rocaj-92x45'));
  ok(chk && chk.area === 2550, 'prerez je locen podatek in ne spreminja mase');
  ok(profileById('wc-rocaj-92x45').kgPerM === before, 'masa po kontroli nespremenjena');
}

// ================= 5. pregled: kje prerez manjka =================
console.log('5) Pregled: kateri profili nimajo prereza');
{
  setState(newState());
  const audit = sectionAudit();
  ok(audit.length >= 7, `pregled zajame ${audit.length} profilov z merami`);
  const gaps = sectionGaps();
  const conflicts = sectionConflicts();
  ok(gaps.length >= 6, `brez prereza: ${gaps.length} profilov (ROMB, KUBO, POLNA ...)`);
  ok(conflicts.length >= 1, `neujemanj: ${conflicts.length} (rocaj)`);

  // vsak profil z merami mora imeti izracunano "polno" gostoto, tudi brez prereza
  const romb = audit.find(r => r.id === 'wc-romb-67x26');
  ok(romb && romb.hasSection === false, 'ROMB: prerez ni vpisan');
  ok(romb && near(romb.solidDensity, 1.12, 0.01),
    `ROMB: polna skatla bi dala 1,12 kg/dm3 (${romb.solidDensity})`);

  const polna100 = audit.find(r => r.id === 'wc-polna-100');
  ok(polna100 && near(polna100.solidDensity, 1.3, 0.01),
    `POLNA-100: polna skatla 1,30 kg/dm3 – to je blizu prave gostote WPC (${polna100.solidDensity})`);
}

// ================= 6. rocni vnos besedila -> shranjen prerez =================
console.log('6) Rocni vnos: besedilo iz obrazca se shrani kot prerez');
{
  setState(newState());
  // obrazec posreduje BESEDILO; addCustomProfile ga mora pretvoriti v objekt
  const fromText = normalizeSection(parseSectionText('100x50; 60x20 @ 20,0'));
  ok(fromText && fromText.w === 100 && fromText.h === 50, 'besedilo -> objekt: 100x50');
  ok(fromText && fromText.holes.length === 1 && fromText.holes[0].w === 60, 'luknja 60x20 se ohrani');
  ok(sectionArea(fromText) === 5000 - 1200, `povrsina 3800 (${sectionArea(fromText)})`);

  // prazno polje / smeti ne smejo ustvariti prereza
  ok(normalizeSection(parseSectionText('')) === null, 'prazen vnos -> brez prereza');
  ok(normalizeSection(parseSectionText('to-ni-prerez')) === null, 'neveljaven vnos -> brez prereza');
  ok(normalizeSection(null) === null, 'null -> brez prereza');
}

// ================= 7. pregled v Pisarni: vsak profil dobi rocni vnos =================
console.log('7) Pregled: profili brez podatka dobijo rocni vnos in shranijo v cenik');
{
  setState(newState());
  const rows = sectionAudit();
  // vsaka vrstica pregleda mora imeti profil, na katerega se vnos veze
  for (const r of rows) {
    ok(!!profileById(r.id), `pregled: profil ${r.id} obstaja (vnos se ima kam vezati)`);
  }
  // profili brez prereza so natanko tisti, ki potrebujejo rocni vnos
  const gaps = rows.filter(r => !r.hasSection);
  ok(gaps.length >= 6, `brez podatka: ${gaps.length} profilov dobi prazno polje`);
  for (const g of gaps) {
    ok(g.hasSection === false && g.boxArea > 0,
      `${g.id}: brez prereza, a ima mere skatle (${g.boxArea} mm2) – vnos je smiseln`);
  }

  // rocni vnos spremeni samo prerez, mase in mer ne
  const romb = profileById('wc-romb-67x26');
  const kgBefore = romb.kgPerM;
  const wBefore = romb.boardWidth, hBefore = romb.boardThick;
  applyCatalogData({ overrides: { 'wc-romb-67x26': { section: parseSectionText('67x26; 50x18 @ 8.5,0') } }, custom: [] }, false);
  const after = profileById('wc-romb-67x26');
  ok(after.section && after.section.holes.length === 1, 'vnos: prerez se shrani z luknjo');
  ok(sectionArea(after.section) === 67 * 26 - 50 * 18, `vnos: ploscina ${sectionArea(after.section)}`);
  ok(after.kgPerM === kgBefore, 'vnos: masa ostane nespremenjena');
  ok(after.boardWidth === wBefore && after.boardThick === hBefore, 'vnos: mere skatle ostanejo nespremenjene');

  // prazen vnos zbrisе prerez in profil se vrne na "skatlo"
  applyCatalogData({ overrides: { 'wc-romb-67x26': { section: null } }, custom: [] }, false);
  ok(profileById('wc-romb-67x26').section === null, 'prazen vnos zbrisе prerez');
  setState(newState());
}

// ================= 8. masa je vhod, ne izmisljena vrednost =================
console.log('8) Masa: ce ni znana, ostane prazna (ne postane 0)');
{
  setState(newState());
  // prazen vnos mase -> "ni mase", kontrola se ne izvede
  applyCatalogData({ overrides: { 'wc-kubo-80x42': { kgPerM: null } }, custom: [] }, false);
  const brez = profileById('wc-kubo-80x42');
  ok(brez.kgPerM == null, 'prazna masa ostane prazna (ni 0)');
  ok(sectionCheck(brez) === null, 'brez mase -> kontrole ni (ne gostota 0)');

  // vpisana masa omogoci kontrolo
  applyCatalogData({ overrides: { 'wc-kubo-80x42': { kgPerM: 2.65 } }, custom: [] }, false);
  const z = profileById('wc-kubo-80x42');
  ok(z.kgPerM === 2.65, 'vpisana masa se shrani');
  // brez prereza kontrole ni, tudi ce masa je
  ok(sectionCheck(z) === null, 'masa brez prereza -> kontrole ni');

  // masa + prerez skupaj omogocita sodbo
  applyCatalogData({
    overrides: { 'wc-kubo-80x42': { kgPerM: 2.65, section: parseSectionText('80x42; 20x20 @ 30,11') } },
    custom: [],
  }, false);
  const oba = profileById('wc-kubo-80x42');
  const chk = sectionCheck(oba);
  ok(chk && chk.ok === false, `masa + prerez -> sodba (${chk?.density} kg/dm3)`);
  ok(chk && near(chk.area, 80 * 42 - 20 * 20, 0.01), `ploscina ${chk?.area}`);

  // masa je vhodna: sprememba mase spremeni sodbo.
  // Pomembno: applyCatalogData zamenja celoten nabor overrides, zato je treba
  // poslati CEL zapis (v aplikaciji updateProfilePrice zdruzi star + nov zapis).
  applyCatalogData({
    overrides: { 'wc-kubo-80x42': { kgPerM: 4.2, section: oba.section } },
    custom: [],
  }, false);
  const visja = sectionCheck(profileById('wc-kubo-80x42'));
  ok(visja?.ok === true, `visja masa (4.2 kg/m) -> prerez zdaj ustreza (${visja?.density} kg/dm3)`);

  // in ce masa manjka, ista ploscina ne da sodbe
  applyCatalogData({ overrides: { 'wc-kubo-80x42': { kgPerM: null, section: oba.section } }, custom: [] }, false);
  const brezMase = sectionCheck(profileById('wc-kubo-80x42'));
  ok(brezMase && brezMase.ok === null && brezMase.density === null,
    `ista ploscina brez mase -> spet brez sodbe (${brezMase?.message?.slice(0, 40)}…)`);
  setState(newState());
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST PREREZOV: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
