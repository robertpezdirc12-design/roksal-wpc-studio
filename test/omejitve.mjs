// TEST RESEVALNIKA OMEJITEV (P1-1)
//
// Ozadje: Roksal ni imel omejitev - generatorji so preracunali vse in
// uporabnik ni mogel zakleniti mere. Ta modul doda parametricne zaklepke.
//
// Implementacija je LASTNA (plan P1-1 to izrecno zahteva): Gauss-Newton z
// Levenberg-Marquardt dusenjem, gosta Cholesky faktorizacija, numericni
// Jacobian. Brez zunanjih knjiznic, brez kopiranja PlaneGCS (LGPL).
//
// Preverjanje po planu: "znani primeri (trikotnik s tremi stranicami -> 0 DOF;
// protislovje -> konflikt)". Tu so ti primeri, plus stevilni drugi.
import assert from 'node:assert/strict';
import { createSketch, cholesky, choleskySolve, matrixRank, solveRectLength } from '../js/constraints.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  ✗', m); };
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;

const razdalja = (p1, p2) => Math.hypot(p1.x - p2.x, p1.y - p2.y);

// ============ 1. CHOLESKY (linearna algebra) ============
console.log('1) Cholesky faktorizacija');
{
  // Znana matrika 3x3
  const A = [[4, 12, -16], [12, 37, -43], [-16, -43, 98]];
  const L = cholesky(A);
  ok(L !== null, 'faktorizacija uspe');
  // L mora biti spodnje trikotna
  ok(L[0][1] === 0 && L[0][2] === 0 && L[1][2] === 0, 'L je spodnje trikotna');
  // L·Lᵀ = A
  let ujemanje = true;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += L[i][k] * L[j][k];
    if (Math.abs(s - A[i][j]) > 1e-9) ujemanje = false;
  }
  ok(ujemanje, 'L·Lᵀ = A');

  // Resevanje
  const b = [1, 2, 3];
  const x = choleskySolve(L, b);
  let resid = 0;
  for (let i = 0; i < 3; i++) {
    let s = 0;
    for (let j = 0; j < 3; j++) s += A[i][j] * x[j];
    resid = Math.max(resid, Math.abs(s - b[i]));
  }
  ok(resid < 1e-9, `A·x = b (rezidual ${resid.toExponential(2)})`);

  // Ni pozitivno definitna -> null
  ok(cholesky([[1, 2], [2, 1]]) === null, 'indefinitna matrika -> null');
  ok(cholesky([[0, 0], [0, 0]]) === null, 'nicelna matrika -> null');
}

// ============ 2. RANG MATRIKE ============
console.log('2) Rang matrike (za DOF)');
{
  ok(matrixRank([[1, 0], [0, 1]]) === 2, 'identiteta 2x2 -> rang 2');
  ok(matrixRank([[1, 2], [2, 4]]) === 1, 'linearno odvisni vrstici -> rang 1');
  ok(matrixRank([[1, 2, 3], [4, 5, 6]]) === 2, '2x3 -> rang 2');
  ok(matrixRank([[0, 0], [0, 0]]) === 0, 'nicelna -> rang 0');
  ok(matrixRank([]) === 0, 'prazna -> rang 0');
  ok(matrixRank([[1, 2, 3], [2, 4, 6], [3, 6, 9]]) === 1, '3x3 rang 1');
}

// ============ 3. TRIKOTNIK S TREMI STRANICAMI (plan) ============
console.log('3) Trikotnik s tremi stranicami (primer iz plana)');
{
  // Brez zaklepa: 6 spremenljivk, 3 omejitve -> 3 DOF (premik + vrtenje + zrcaljenje)
  const s = createSketch();
  const A = s.point('A', 0, 0);
  const B = s.point('B', 3, 0);
  const C = s.point('C', 1, 2);
  s.distance(A, B, 3000);
  s.distance(B, C, 3000);
  s.distance(A, C, 3000);
  const r = s.solve();
  ok(r.converged, 'enakostranicni trikotnik konvergira');
  ok(r.dof === 3, `3 DOF brez zaklepa (${r.dof})`);
  ok(r.status === 'podomejen', `status podomejen (${r.status})`);
  ok(near(razdalja(r.points.A, r.points.B), 3000, 1), `stranica AB = 3000 (${razdalja(r.points.A, r.points.B).toFixed(1)})`);
}

// ============ 4. DOLOCEN TRIKOTNIK (0 DOF) ============
console.log('4) Popolnoma dolocen trikotnik 3-4-5 -> 0 DOF');
{
  // 6 spremenljivk, 6 omejitev: 3 razdalje + zaklep A.xy + zaklep B.y
  const s = createSketch();
  const A = s.point('A', 0, 0);
  const B = s.point('B', 3000, 100);
  const C = s.point('C', 0, 4000);
  s.fixPoint(A, 0, 0);
  s.fixY(B, 0);
  s.distance(A, B, 3000);
  s.distance(B, C, 5000);
  s.distance(A, C, 4000);
  const r = s.solve();
  ok(r.converged, 'konvergira');
  ok(r.dof === 0, `0 DOF (${r.dof})`);
  ok(r.status === 'določen', `status določen (${r.status})`);
  ok(near(razdalja(r.points.A, r.points.B), 3000, 1), 'AB = 3000');
  ok(near(razdalja(r.points.B, r.points.C), 5000, 1), 'BC = 5000');
  ok(near(razdalja(r.points.A, r.points.C), 4000, 1), 'AC = 4000');
  ok(near(r.points.A.x, 0, 0.01) && near(r.points.A.y, 0, 0.01), 'A je na (0,0)');
  ok(near(r.points.B.y, 0, 0.01), 'B je na y = 0');
  ok(r.maxResidual < 1e-6, `rezidual < 1e-6 (${r.maxResidual.toExponential(2)})`);
}

// ============ 5. KONFLIKT (primer iz plana) ============
console.log('5) Protislovje -> konflikt (primer iz plana)');
{
  const s = createSketch();
  const A = s.point('A', 0, 0);
  const B = s.point('B', 1500, 0);
  s.fixPoint(A, 0, 0);
  s.distance(A, B, 1000);
  s.distance(A, B, 2000);   // protislovje
  const r = s.solve();
  ok(!r.converged, 'ne konvergira');
  ok(r.status === 'konflikt', `status konflikt (${r.status})`);
  ok(r.conflicts.length === 2, `2 konflikta (${r.conflicts.length})`);
  ok(r.conflicts.every(c => near(c.residual, 500, 5)), `rezidual ~500 = kompromis (${r.conflicts.map(c => c.residual.toFixed(1))})`);
  ok(r.maxResidual > 100, 'rezidual je velik');
}

// ============ 6. PRAVOKOTNIK (vodoravno/navpicno) ============
console.log('6) Pravokotnik: vodoravno + navpicno + razdalji');
{
  const s = createSketch();
  const A = s.point('A', 0, 0);
  const B = s.point('B', 5, 0);
  const C = s.point('C', 5, 3);
  const D = s.point('D', 0, 3);
  s.fixPoint(A, 0, 0);
  s.horizontal(A, B);
  s.vertical(B, C);
  s.horizontal(D, C);
  s.vertical(A, D);
  s.distance(A, B, 5000);
  s.distance(B, C, 3000);
  const r = s.solve();
  ok(r.converged, 'pravokotnik konvergira');
  ok(r.dof === 0, `0 DOF (${r.dof})`);
  ok(near(razdalja(r.points.A, r.points.B), 5000, 1), 'AB = 5000');
  ok(near(razdalja(r.points.B, r.points.C), 3000, 1), 'BC = 3000');
  ok(near(r.points.A.y, r.points.B.y, 0.01), 'AB vodoravno');
  ok(near(r.points.B.x, r.points.C.x, 0.01), 'BC navpicno');
  // zaprta zanka: D mora priti nazaj na A po x
  ok(near(r.points.D.x, r.points.A.x, 1), 'D poravnan z A po x');
}

// ============ 7. KOT IN PRAVOKOTNOST ============
console.log('7) Kotne omejitve');
{
  // Kot 90° pri B med A-B-C
  const s = createSketch();
  const A = s.point('A', 1000, 0);
  const B = s.point('B', 0, 0);
  const C = s.point('C', 100, 1000);
  s.fixPoint(B, 0, 0);
  s.fixX(A, 1000);
  s.fixY(A, 0);
  s.distance(B, C, 2000);
  s.angle(A, B, C, 90);
  const r = s.solve();
  ok(r.converged, 'kot 90° konvergira');
  const a1 = Math.atan2(r.points.A.y - r.points.B.y, r.points.A.x - r.points.B.x);
  const a2 = Math.atan2(r.points.C.y - r.points.B.y, r.points.C.x - r.points.B.x);
  let diff = (a2 - a1) * 180 / Math.PI;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  ok(near(Math.abs(diff), 90, 0.5), `kot = 90° (${Math.abs(diff).toFixed(2)})`);
  ok(near(razdalja(r.points.B, r.points.C), 2000, 1), 'BC = 2000');

  // Pravokotnost dveh daljic
  const s2 = createSketch();
  const P1 = s2.point('P1', 0, 0), P2 = s2.point('P2', 1000, 0);
  const P3 = s2.point('P3', 0, 0), P4 = s2.point('P4', 500, 400);
  s2.fixPoint(P1, 0, 0);
  s2.fixPoint(P3, 0, 0);
  s2.fixY(P2, 0);
  s2.distance(P1, P2, 1000);
  s2.distance(P3, P4, 500);
  s2.perpendicular(P1, P2, P3, P4);
  const r2 = s2.solve();
  ok(r2.converged, 'pravokotnost konvergira');
  const dot = (r2.points.P2.x - r2.points.P1.x) * (r2.points.P4.x - r2.points.P3.x)
            + (r2.points.P2.y - r2.points.P1.y) * (r2.points.P4.y - r2.points.P3.y);
  const lenProd = Math.hypot(r2.points.P2.x - r2.points.P1.x, r2.points.P2.y - r2.points.P1.y) * Math.hypot(r2.points.P4.x - r2.points.P3.x, r2.points.P4.y - r2.points.P3.y);
  ok(Math.abs(dot / lenProd) < 0.01, `pravokotno (cos = ${(dot / lenProd).toFixed(4)})`);
}

// ============ 8. VZPOREDNOST IN ENAKE DOLZINE ============
console.log('8) Vzporednost in enake dolzine');
{
  const s = createSketch();
  const A = s.point('A', 0, 0), B = s.point('B', 1000, 0);
  const C = s.point('C', 0, 500), D = s.point('D', 1000, 900);
  s.fixPoint(A, 0, 0); s.fixY(B, 0); s.distance(A, B, 1000);
  s.fixX(C, 0); s.fixY(C, 500); s.distance(C, D, 1000);
  s.parallel(A, B, C, D);
  const r = s.solve();
  ok(r.converged, 'vzporednost konvergira');
  const cross = (r.points.B.x - r.points.A.x) * (r.points.D.y - r.points.C.y) - (r.points.B.y - r.points.A.y) * (r.points.D.x - r.points.C.x);
  const denom = Math.hypot(r.points.B.x - r.points.A.x, r.points.B.y - r.points.A.y) * Math.hypot(r.points.D.x - r.points.C.x, r.points.D.y - r.points.C.y);
  ok(Math.abs(cross / denom) < 0.01, `vzporedno (sin = ${(cross / denom).toFixed(4)})`);

  // Enaki dolzini
  const s2 = createSketch();
  const P = s2.point('P', 0, 0), Q = s2.point('Q', 1000, 0);
  const R = s2.point('R', 0, 500), S = s2.point('S', 700, 500);
  s2.fixPoint(P, 0, 0); s2.fixY(Q, 0); s2.distance(P, Q, 1000);
  s2.fixPoint(R, 0, 500); s2.fixY(S, 500);
  s2.equalLength(P, Q, R, S);
  const r2 = s2.solve();
  ok(r2.converged, 'enake dolzine konvergirajo');
  ok(near(razdalja(r2.points.R, r2.points.S), 1000, 1), `RS = 1000 (${razdalja(r2.points.R, r2.points.S).toFixed(1)})`);
}

// ============ 9. SOVPADANJE TOCK ============
console.log('9) Sovpadanje tock (zaprtje zanke)');
{
  const s = createSketch();
  const A = s.point('A', 0, 0);
  const B = s.point('B', 1000, 0);
  const C = s.point('C', 1000, 1000);
  const D = s.point('D', 50, 50);
  s.fixPoint(A, 0, 0);
  s.distance(A, B, 1000);
  s.distance(B, C, 1000);
  s.distance(C, D, 1000);
  s.coincident(D, A);
  const r = s.solve();
  ok(r.converged, 'zaprtje zanke konvergira');
  ok(near(r.points.D.x, r.points.A.x, 1) && near(r.points.D.y, r.points.A.y, 1),
    `D sovpada z A (${r.points.D.x.toFixed(1)}, ${r.points.D.y.toFixed(1)})`);
}

// ============ 10. ROBUSTNOST ============
console.log('10) Robustnost in degenerirani vhodi');
{
  // Brez omejitev
  const s0 = createSketch();
  s0.point('A', 1, 2);
  const r0 = s0.solve();
  ok(r0.converged && r0.dof === 2, `brez omejitev: 2 DOF (${r0.dof})`);

  // Prevec omejitev (preomejen)
  const s1 = createSketch();
  const A1 = s1.point('A', 0, 0);
  const B1 = s1.point('B', 1000, 0);
  s1.fixPoint(A1, 0, 0);
  s1.fixPoint(B1, 1000, 0);
  s1.fixPoint(B1, 1000, 0);   // podvojeno
  const r1 = s1.solve();
  ok(r1.converged, 'podvojena omejitev ne zlomi resevalnika');
  ok(r1.redundant.length > 0, `redundantna omejitev zaznana (${r1.redundant.length})`);

  // Zelo velike mere (mm, 50 m)
  const s2 = createSketch();
  const P2 = s2.point('P', 0, 0);
  const Q2 = s2.point('Q', 50000, 0);
  s2.fixPoint(P2, 0, 0);
  s2.fixY(Q2, 0);
  s2.distance(P2, Q2, 50000);
  const r2 = s2.solve();
  ok(r2.converged, 'mere 50 m konvergirajo');
  ok(near(razdalja(r2.points.P, r2.points.Q), 50000, 1), `razdalja 50000 (${razdalja(r2.points.P, r2.points.Q).toFixed(1)})`);

  // Majhne mere
  const s3 = createSketch();
  const P3 = s3.point('P', 0, 0);
  const Q3 = s3.point('Q', 5, 0);
  s3.fixPoint(P3, 0, 0);
  s3.fixY(Q3, 0);
  s3.distance(P3, Q3, 10);
  const r3 = s3.solve();
  ok(r3.converged, 'majhne mere konvergirajo');
  ok(near(razdalja(r3.points.P, r3.points.Q), 10, 0.1), `razdalja 10 (${razdalja(r3.points.P, r3.points.Q).toFixed(2)})`);

  // Rezultat vsebuje vse potrebne informacije
  const r4 = s3.solve();
  ok(typeof r4.status === 'string', 'status je niz');
  ok(typeof r4.dof === 'number', 'dof je stevilo');
  ok(Array.isArray(r4.conflicts), 'conflicts je seznam');
  ok(Array.isArray(r4.redundant), 'redundant je seznam');
  ok(typeof r4.vars === 'object' && typeof r4.points === 'object', 'vars in points sta objekta');
}

// ============ 11. PRAKTIČNA UPORABA: ZAKLEP POVRŠINE TERASE ============
console.log('11) Zaklep površine terase (praktična uporaba)');
{
  ok(solveRectLength(4000, 20) === 5000, `širina 4000 + 20 m² -> dolžina 5000 (${solveRectLength(4000, 20)})`);
  ok(solveRectLength(3000, 18) === 6000, `širina 3000 + 18 m² -> dolžina 6000 (${solveRectLength(3000, 18)})`);
  ok(solveRectLength(2500, 10) === 4000, `širina 2500 + 10 m² -> dolžina 4000 (${solveRectLength(2500, 10)})`);
  ok(solveRectLength(0, 20) === null, 'ničelna širina -> null');
  ok(solveRectLength(4000, 0) === null, 'ničelna površina -> null');
  ok(solveRectLength(-1000, 20) === null, 'negativna širina -> null');
  ok(solveRectLength('4000', '20') === 5000, 'nizovi se pretvorijo');
}

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST OMEJITEV: vseh ${checks} kontrol uspesnih.`);
process.exit(failed ? 1 : 0);
