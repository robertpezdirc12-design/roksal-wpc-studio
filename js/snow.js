// Ocena sneg obtežbe po SIST EN 1991-1-3:2004 in slovenskem nacionalnem dodatku
// A101:2008. Tlačna obtežba snega na tleh sk po klimatskih regijah in nadmorski
// višini (formula iz SI NA A101, preverjen tudi na številčnem primeru: Ljubljana,
// regija A2, 300 m → sk = 1,293·[1+(300/728)²] = 1,51 kN/m²). Strešna obtežba
// s = μi·Ce·Ct·sk (5.2(1)); SI NA: Ce = 1,0, Ct = 1,0, ψ0 = 0,5 (preglednica A.1,
// v SI le prvi stolpec), izjemna obtežba sAd = Cesl·sk s Cesl = 2,0 le nad 1500 m.
// Namen: informativna ocena za terase in nizko naklonske površine – KONČNO
// STATIČNO PREVERJANJE IZVEDA POOBLAŠČENI PROJEKTANT (glej SNOW_DISCLAIMER).
import { round } from './geometry.js';

// klimatske regije SI NA A101 (slika 1): sk = c·[1 + (A/d)²]  [kN/m²]
export const SNOW_REGIONS = {
  A1: { name: 'Alpska regija 1 (nižji predeli)', c: 0.651, d: 728, min: 1.2, note: 'v tej regiji najmanj 1,2 kN/m² (SI NA A101)' },
  A2: { name: 'Alpska regija 2 (npr. Ljubljana z okolico)', c: 1.293, d: 728 },
  A3: { name: 'Alpska regija 3 (višji predeli)', c: 1.935, d: 728 },
  A4: { name: 'Alpska regija 4 (najvišji alpski predeli)', c: 2.898, d: 728 },
  M1: { name: 'Mediteranska regija 1 (Primorje, Kras, Vipavska dolina, Brda)', c: 0.289, d: 452 },
};

// karakteristična obtežba snega na tleh sk [kN/m²] (SI NA A101)
export function skFor(region, altitude = 300) {
  const r = SNOW_REGIONS[region] || SNOW_REGIONS.A2;
  const A = Math.max(0, altitude);
  const sk = r.c * (1 + (A / r.d) * (A / r.d));
  return r.min ? Math.max(r.min, sk) : sk;
}

// oblični koeficient μi za enokapno/dvokapno streho (5.2(1), tabela 5.2):
// α ≤ 30° → 0,8 · 30° < α < 60° → 0,8·(60−α)/30 · α ≥ 60° → 0
export function mu1(pitchDeg) {
  const a = Math.min(60, Math.max(0, pitchDeg || 0));
  if (a <= 30) return 0.8;
  if (a >= 60) return 0;
  return 0.8 * (60 - a) / 30;
}

export function computeSnow(opts = {}) {
  const region = opts.region || 'A2';
  const altitude = opts.altitude ?? 300;
  const pitch = opts.pitch ?? 0;          // nagib v stopinjah (terasa ≈ 0)
  const Ce = 1.0, Ct = 1.0;               // SI NA: priporočeni vrednosti
  const psi0 = 0.5;                       // SI NA: preglednica A.1, prvi stolpec
  const cesl = 2.0;                       // izjemna obtežba (le nad 1500 m)

  const sk = skFor(region, altitude);
  const mu = mu1(pitch);
  const s = mu * Ce * Ct * sk;
  const sAd = cesl * sk;                  // izjemna obtežba na tleh
  const exceptionalApplies = altitude > 1500;

  // aplikacija na površino (terasa): skupna sila in linearna obtežba na letev
  const area = Math.max(0, opts.area || 0);       // m² (vodoravna projekcija)
  const joistSpacing = Math.max(0, opts.joistSpacing || 0); // mm
  const F = s * area;                      // kN (na vodoravno projekcijo)
  const qJoist = joistSpacing ? s * (joistSpacing / 1000) : 0; // kN/m na letev

  return {
    inputs: { region, altitude, pitch, area, joistSpacing },
    regionInfo: SNOW_REGIONS[region] || SNOW_REGIONS.A2,
    sk, mu, Ce, Ct, s, sAd, exceptionalApplies, psi0, F, qJoist,
    steps: [
      { label: 'Obtežba snega na tleh sk = c·[1+(A/d)²]', value: `${round(sk, 3)} kN/m²`, ref: `SI NA A101 (regija ${region}: c = ${round((SNOW_REGIONS[region] || SNOW_REGIONS.A2).c, 3)}, d = ${(SNOW_REGIONS[region] || SNOW_REGIONS.A2).d} m, A = ${round(altitude)} m)` },
      ...((SNOW_REGIONS[region] || SNOW_REGIONS.A2).min ? [{ label: 'Najmanjša vrednost v regiji', value: `${round(Math.max((SNOW_REGIONS[region] || SNOW_REGIONS.A2).min, sk), 3)} kN/m²`, ref: 'SI NA A101: v alpski regiji 1 najmanj 1,2 kN/m²' }] : []),
      { label: 'Oblični koeficient μi', value: round(mu, 3), ref: `5.2(1) tabela 5.2 (nagib ${round(pitch, 1)}°)` },
      { label: 'Izpostavljenost Ce · toplota Ct', value: `${round(Ce, 1)} · ${round(Ct, 1)}`, ref: 'SI NA: priporočeni vrednosti 1,0' },
      { label: 'Strešna obtežba s = μi·Ce·Ct·sk', value: `${round(s, 3)} kN/m²`, ref: '5.2(1) – na vodoravno projekcijo' },
      { label: 'Kombinacijski koeficient ψ0', value: round(psi0, 2), ref: 'SI NA: preglednica A.1 – v Sloveniji le prvi stolpec' },
      { label: 'Izjemna obtežba sAd = Cesl·sk', value: exceptionalApplies ? `${round(sAd, 3)} kN/m² (Cesl = 2,0)` : `${round(sAd, 3)} kN/m² – ne uporablja se pod 1500 m`, ref: `4.3(1) SI NA: izjemna obtežba le nad 1500 m (Cesl = 2,0)` },
      ...(area ? [{ label: `Skupna sila na površino ${round(area, 1)} m²`, value: `${round(F, 2)} kN`, ref: 'F = s·A (vodoravna projekcija)' }] : []),
      ...(joistSpacing ? [{ label: `Linearna obtežba na letev (razmik ${round(joistSpacing)} mm)`, value: `${round(qJoist, 3)} kN/m`, ref: 'q = s·razmik letev' }] : []),
    ],
  };
}

// nagib v stopinjah iz naklona v % (terase: 1,5 % → 0,86°)
export function pitchFromSlope(slopePct) {
  return Math.atan((slopePct || 0) / 100) * 180 / Math.PI;
}

export const SNOW_DISCLAIMER =
  'Ocena sneg obtežbe je informativna (SIST EN 1991-1-3 + A101). Ne vključuje zasipov ob zidovih, snežnih previsov, ' +
  'lokalnih učinkov (6. poglavje), kombinacij z drugimi obtežbami niti preveritve nosilnosti podkonstrukcije. ' +
  'Regijo je treba določiti po karti SI NA A101 (slika 1). Končno statično preverjanje mora izvesti pooblaščeni projektant.';
