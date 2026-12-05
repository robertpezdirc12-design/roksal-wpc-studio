// TEST VETRA: SIST EN 1991-1-4 + SI NA A101 – veriga izračuna proti ročnim vrednostim,
// interpolacija Tabele 7.9, cone po nadmorski višini, integracija z ograjo.
// Ročni referenčni izračun (Cona 3, kategorija III, h = 2500 mm):
//   vb0 = 30 m/s; z = max(zmin=5; 2,5) = 5 m
//   kr = 0,19·(0,3/0,05)^0,07 = 0,19·6^0,07 = 0,19·1,13363 = 0,215388
//   cr = kr·ln(5/0,3) = 0,215388·ln(16,6667) = 0,215388·2,8134107 = 0,605979
//   vm = cr·vb = 0,605979·30 = 18,17936
//   Iv = 1,0/ln(16,6667) = 0,3554412
//   qp = (1 + 7·0,3554412)·0,5·1,25·18,17936² = 3,4880885·0,625·330,489 = 720,49 Pa
import { computeWind, cpNet, vb0For, solidityRatio, TABLE_79, WIND_DISCLAIMER } from '../js/wind.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ================= 1. Veriga izračuna (ročne vrednosti) =================
console.log('1) Veriga: vb0 → kr → cr → vm → Iv → qp (ročni kontrolni izračun)');
{
  const r = computeWind({ zone: 3, altitude: 500, terrain: 'III', h: 2500, length: 8000, phi: 1, bay: 2000 });
  ok(r.vb0 === 30, `Cona 3: vb0 = 30 m/s (dobimo ${r.vb0})`);
  ok(near(r.z, 5, 0.001), `z = max(zmin=5; h=2,5) = 5 m (dobimo ${r.z})`);
  ok(near(r.kr, 0.215388, 1e-5), `kr = 0,215388 (dobimo ${r.kr.toFixed(7)})`);
  ok(near(r.cr, 0.605979, 1e-5), `cr = 0,605979 (dobimo ${r.cr.toFixed(7)})`);
  ok(near(r.vm, 18.17936, 1e-4), `vm = 18,1794 m/s (dobimo ${r.vm.toFixed(5)})`);
  ok(near(r.Iv, 0.3554412, 1e-5), `Iv = 0,355441 (dobimo ${r.Iv.toFixed(7)})`);
  ok(near(r.qp, 720.49, 0.3), `qp = 720,5 Pa (dobimo ${r.qp.toFixed(2)})`);
  // qp sorazmeren kvadratu hitrosti: vb0 30 → 25 pomeni (30/25)²
  const r25 = computeWind({ zone: 2, altitude: 300, terrain: 'III', h: 2500, length: 8000, phi: 1 });
  ok(r25.vb0 === 25 && near(r.qp / r25.qp, (30 / 25) ** 2, 0.001), `qp sorazmeren vb0² (${(r.qp / r25.qp).toFixed(4)} ≈ 1,44)`);
}

// ================= 2. Cone in kategorije terena =================
console.log('2) SI NA A101: cone 1/2/3 po nadmorski višini, terenske kategorije');
{
  ok(vb0For(1, 300) === 20 && vb0For(1, 799) === 20, 'Cona 1 pod 800 m: 20 m/s');
  ok(vb0For(1, 800) === 25 && vb0For(1, 1500) === 25, 'Cona 1 800–1600 m: 25 m/s');
  ok(vb0For(1, 1700) === 30, 'Cona 1 1600–2000 m: 30 m/s');
  ok(vb0For(1, 2100) === 40, 'Cona 1 nad 2000 m: 40 m/s');
  ok(vb0For(2, 300) === 25 && vb0For(2, 1700) === 30 && vb0For(2, 2200) === 40, 'Cona 2: 25/30/40 po višini');
  ok(vb0For(3, 100) === 30 && vb0For(3, 900) === 30, 'Cona 3: 30 m/s ne glede na višino');
  const cI = computeWind({ zone: 1, altitude: 300, terrain: 'I', h: 1800, length: 6000, phi: 1 });
  const cIV = computeWind({ zone: 1, altitude: 300, terrain: 'IV', h: 1800, length: 6000, phi: 1 });
  ok(cI.z0 === 0.01 && cIV.z0 === 1.0, 'z0 po kategoriji terena (I: 0,01 · IV: 1,0)');
  ok(cI.qp > cIV.qp, `bolj grob teren → manjši tlak (I ${cI.qp.toFixed(0)} > IV ${cIV.qp.toFixed(0)} Pa)`);
  ok(cI.z === 1.8 && cIV.z === 10, 'z = max(zmin; h) (I: 1,8 m · IV: 10 m)');
}

// ================= 3. Tabela 7.9 in interpolacije =================
console.log('3) Tabela 7.9: sidrišča točna, interpolacije linearno');
{
  const r3 = cpNet(3, 1, 0), r5 = cpNet(5, 1, 0), r10 = cpNet(10, 1, 0);
  ok(r3.A === 2.3 && r3.B === 1.4 && r3.C === 1.2 && r3.D === 1.2, 'l/h = 3, φ = 1: 2,3/1,4/1,2/1,2');
  ok(r5.A === 2.9 && r5.B === 1.8 && r5.C === 1.4 && r5.D === 1.2, 'l/h = 5, φ = 1: 2,9/1,8/1,4/1,2');
  ok(r10.A === 3.4 && r10.B === 2.1 && r10.C === 1.7 && r10.D === 1.2, 'l/h ≥ 10, φ = 1: 3,4/2,1/1,7/1,2');
  const p08 = cpNet(5, 0.8, 0);
  ok(Object.values(p08).every(v => v === 1.2), 'φ = 0,8: 1,2 vse cone');
  ok(near(cpNet(4, 1, 0).A, 2.6, 1e-9), 'interpolacija l/h (3→5): A = 2,6 pri l/h = 4');
  ok(near(cpNet(3, 0.9, 0).A, 1.75, 1e-9), 'interpolacija φ (0,8→1): A = 1,75 pri φ = 0,9');
  const rc = cpNet(3, 1, 1);
  ok(rc.A === 2.1 && rc.B === 1.8 && rc.C === 1.4 && rc.D === 1.2, 'vogalni povratek > h: 2,1/1,8/1,4/1,2');
  ok(near(cpNet(3, 1, 0.5).A, (2.3 + 2.1) / 2, 1e-9), 'interpolacija povratka (0→h): A = 2,2 pri 0,5·h');
  // urejenost con: A ≥ B ≥ C ≥ D
  for (const lh of [3, 4.7, 8]) {
    const c = cpNet(lh, 0.95, 0.3);
    ok(c.A >= c.B && c.B >= c.C && c.C >= c.D, `cone urejene pri l/h = ${lh}`);
  }
  // tabela ima 3 sidrišča l/h in vrstici za povratek/φ
  ok(TABLE_79.lh.length === 3 && TABLE_79.phi08.A === 1.2 && TABLE_79.returnCornerOverH.A === 2.1, 'Tabela 7.9 struktura');
}

// ================= 4. Integracija z ograjo =================
console.log('4) Ograja: φ iz profila, sile in momenti skladni');
{
  ok(near(solidityRatio(140, 5), 140 / 145, 1e-9), `φ (deska 140, reža 5) = ${(140 / 145).toFixed(4)}`);
  ok(near(solidityRatio(140, 0), 1, 1e-9), 'φ brez reže = 1');
  const r = computeWind({ zone: 2, altitude: 300, terrain: 'II', h: 1800, length: 8400, phi: solidityRatio(140, 5), bay: 1850 });
  ok(near(r.qp, 556.02, 0.2), `qp = 556,0 Pa (dobimo ${r.qp.toFixed(2)}) – Cona 2, kat. II, h = 1800`);
  ok(near(r.Mpost, r.Fpost * (r.inputs.h / 1000) / 2, 0.5), 'moment = sila·h/2 (enakomerna obtežba)');
  ok(near(r.Fw, r.cp.A * r.qp * r.Aref, 0.5), 'Fw = cp,A·qp·Aref (konzervativno cona A)');
  ok(r.Fpost > 0 && r.Mpost > 0 && r.w.A > r.w.D, 'sile pozitivne, cona A najbolj obremenjena');
  // koraki poročila nosijo člene standarda
  ok(r.steps.length >= 10 && r.steps.every(s => s.ref && s.label), 'poročilo: vsak korak z navedbo člena');
  ok(typeof WIND_DISCLAIMER === 'string' && WIND_DISCLAIMER.includes('pooblaščeni projektant'), 'disclaimer: obvezno potrjuje projektant');
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST VETRA: vseh ${checks} kontrol uspešnih (SIST EN 1991-1-4 + SI NA A101)`);
process.exit(failed ? 1 : 0);
