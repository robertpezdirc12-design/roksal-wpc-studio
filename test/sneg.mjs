// TEST SNEGA: SIST EN 1991-1-3 + SI NA A101 – obtežba snega na tleh po klimatskih
// regijah, oblični koeficient μi, strešna obtežba s, aplikacija na teraso.
// Ročni referenčni izračuni:
//   A2, 300 m (Ljubljana – preverjen primer iz literature): sk = 1,293·[1+(300/728)²]
//     = 1,293·1,1698165 = 1,5126 kN/m² (literatura zaokroži na 1,50)
//   A1, 300 m: 0,651·1,1698165 = 0,7616 → spodnja meja 1,2 kN/m²
//   M1, 100 m: 0,289·[1+(100/452)²] = 0,289·1,0489323 = 0,3031 kN/m²
//   A4, 500 m: 2,898·[1+(500/728)²] = 2,898·1,4717124 = 4,2650 kN/m²
import { computeSnow, skFor, mu1, pitchFromSlope, SNOW_REGIONS, SNOW_DISCLAIMER } from '../js/snow.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ================= 1. Obtežba na tleh (SI NA A101) =================
console.log('1) sk po klimatskih regijah (ročni kontrolni izračun)');
{
  ok(near(skFor('A2', 300), 1.5126, 1e-3), `A2 300 m: sk = 1,5126 (dobimo ${skFor('A2', 300).toFixed(4)}) – preverjen primer Ljubljana`);
  ok(skFor('A1', 300) === 1.2, `A1 300 m: spodnja meja 1,2 (dobimo ${skFor('A1', 300)})`);
  ok(near(skFor('A1', 1600), 0.651 * (1 + (1600 / 728) ** 2), 1e-3), `A1 1600 m: nad mejo (${skFor('A1', 1600).toFixed(3)})`);
  ok(near(skFor('M1', 100), 0.3031, 1e-3), `M1 100 m: sk = 0,3031 (dobimo ${skFor('M1', 100).toFixed(4)})`);
  ok(near(skFor('A4', 500), 4.2650, 1e-3), `A4 500 m: sk = 4,2650 (dobimo ${skFor('A4', 500).toFixed(4)})`);
  ok(near(skFor('A3', 0), 1.935, 1e-9), 'A3 na 0 m: sk = 1,935 (c pri A = 0)');
  // monotonost z višino
  ok(skFor('A2', 800) > skFor('A2', 200) && skFor('A2', 1500) > skFor('A2', 800), 'sk narašča z nadmorsko višino');
  ok(Object.keys(SNOW_REGIONS).length === 5, '5 klimatskih regij (4 alpske + mediteranska)');
}

// ================= 2. Oblični koeficient μi (5.2(1)) =================
console.log('2) μi po nagibu strehe (tabela 5.2)');
{
  ok(mu1(0) === 0.8 && mu1(30) === 0.8, 'nagib 0–30°: μi = 0,8');
  ok(near(mu1(45), 0.4, 1e-9), 'nagib 45°: μi = 0,4 (0,8·(60−45)/30)');
  ok(near(mu1(37.5), 0.6, 1e-9), 'nagib 37,5°: μi = 0,6 (linearna interpolacija)');
  ok(mu1(60) === 0 && mu1(75) === 0, 'nagib ≥ 60°: μi = 0 (sneg zdrsi)');
  ok(near(pitchFromSlope(1.5), 0.8594, 0.001), `naklon 1,5 % → nagib 0,86° (dobimo ${pitchFromSlope(1.5).toFixed(4)})`);
  ok(near(pitchFromSlope(0), 0, 1e-9), 'naklon 0 % → nagib 0°');
}

// ================= 3. Strešna obtežba in aplikacija =================
console.log('3) s = μi·Ce·Ct·sk, terasa, izjemna obtežba');
{
  const r = computeSnow({ region: 'A2', altitude: 300, pitch: 0, area: 24, joistSpacing: 350 });
  ok(near(r.sk, 1.5126, 1e-3), 'sk v poročilu enak izračunu');
  ok(near(r.s, 0.8 * 1.5126, 1e-3), `s = μi·sk = 1,210 (dobimo ${r.s.toFixed(4)})`);
  ok(near(r.F, r.s * 24, 1e-6), `F = s·A = ${r.F.toFixed(2)} kN`);
  ok(near(r.qJoist, r.s * 0.35, 1e-6), `q na letev = s·0,35 = ${r.qJoist.toFixed(4)} kN/m`);
  ok(r.Ce === 1.0 && r.Ct === 1.0, 'Ce = Ct = 1,0 (SI NA priporočeno)');
  ok(r.psi0 === 0.5, 'ψ0 = 0,5 (SI NA: preglednica A.1, prvi stolpec)');
  ok(near(r.sAd, 2 * r.sk, 1e-9), 'sAd = Cesl·sk z Cesl = 2,0');
  ok(!r.exceptionalApplies, 'izjemna obtežba se NE uporablja pod 1500 m');
  ok(computeSnow({ region: 'A3', altitude: 1700 }).exceptionalApplies, 'izjemna obtežba se uporablja nad 1500 m');
  // koraki poročila nosijo člene standarda
  ok(r.steps.length >= 6 && r.steps.every(s => s.ref && s.label), 'poročilo: vsak korak z navedbo člena');
  ok(typeof SNOW_DISCLAIMER === 'string' && SNOW_DISCLAIMER.includes('pooblaščeni projektant'), 'disclaimer: obvezno potrjuje projektant');
  // višji nagib → manjša obtežba, a ne pod 0
  const flat = computeSnow({ region: 'A2', altitude: 300, pitch: 0 });
  const steep = computeSnow({ region: 'A2', altitude: 300, pitch: 50 });
  ok(steep.s < flat.s && steep.s > 0, `nagib 50° zmanjša obtežbo (${steep.s.toFixed(3)} < ${flat.s.toFixed(3)})`);
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST SNEGA: vseh ${checks} kontrol uspešnih (SIST EN 1991-1-3 + SI NA A101)`);
process.exit(failed ? 1 : 0);
