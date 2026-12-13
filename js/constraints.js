// RESEVALNIK OMEJITEV (P1-1) — parametricne zaklepke
//
// Lastna implementacija, brez zunanjih knjiznic:
//   - Gauss-Newton z Levenberg-Marquardt dusenjem
//   - gosta Cholesky faktorizacija (A = L·Lᵀ) za korak (JᵀJ + λI)·δ = −Jᵀr
//   - numericni Jacobian (centralna diferenca) — brez symbolicnega odvajanja
//   - porocanje DOF / konfliktov / redundantnih omejitev po vzoru PlaneGCS
//
// Zakaj lastna implementacija: plan (docs/raziskava-cad-nadgradnja-2026.md,
// P1-1) izrecno zahteva lastno implementacijo po vzoru PlaneGCS (DogLeg/LM),
// NE kopije PlaneGCS (ta je LGPL). Glej docs/cad-reference-index.md.
//
// Enote: mm, koti v stopinjah na vhodu.

// ============================================================
// 1. LINEARNI ALGEBRA
// ============================================================

// Cholesky: A (n×n, simetricna pozitivno definitna) -> spodnja trikotna L
// Vrne null, ce matrika ni pozitivno definitna (potem se doda regularizacija).
export function cholesky(A) {
  const n = A.length;
  const L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (sum <= 1e-14) return null;  // ni pozitivno definitna
        L[i][j] = Math.sqrt(sum);
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }
  return L;
}

// Resi L·Lᵀ·x = b z naprej/nazaj zamenjavo
export function choleskySolve(L, b) {
  const n = L.length;
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[i][k] * y[k];
    y[i] = sum / L[i][i];
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= L[k][i] * x[k];
    x[i] = sum / L[i][i];
  }
  return x;
}

// Resi (JᵀJ + λ·diag)·δ = −Jᵀr prek Cholesky.
// Ce Cholesky odpove, se λ poveca (standardni LM pristop).
function lmStep(J, r, lambda) {
  const m = J.length, n = J[0].length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const g = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < m; k++) g[i] -= J[k][i] * r[k];
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = 0; k < m; k++) s += J[k][i] * J[k][j];
      A[i][j] = s;
      A[j][i] = s;
    }
  }
  // dusenje: λ na diagonalo
  let lam = lambda;
  for (let attempt = 0; attempt < 12; attempt++) {
    const Ad = A.map((row, i) => row.map((v, j) => (i === j ? v + lam : v)));
    const L = cholesky(Ad);
    if (L) return { delta: choleskySolve(L, g), lambda: lam };
    lam *= 10;
  }
  return { delta: new Array(n).fill(0), lambda: lam, failed: true };
}

// ============================================================
// 2. JACOBIAN IN NORMA
// ============================================================

// Numericni Jacobian z centralno diferenco. Korak je relativno majhen,
// a omejen navzdol (sicer izgubimo natancnost pri velikih merah).
function numericalJacobian(f, x, nRes) {
  const n = x.length;
  const J = Array.from({ length: nRes }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    const h = Math.max(1e-6, Math.abs(x[j]) * 1e-8);
    const xp = x.slice(); xp[j] += h;
    const xm = x.slice(); xm[j] -= h;
    const rp = f(xp), rm = f(xm);
    for (let i = 0; i < nRes; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h);
  }
  return J;
}

const norm2 = (r) => { let s = 0; for (const v of r) s += v * v; return s; };
const maxAbs = (r) => { let s = 0; for (const v of r) s = Math.max(s, Math.abs(v)); return s; };

// ============================================================
// 3. RANG MATRIKE (za DOF) — Gauss-Jordan s stolpicnim pivotiranjem
// ============================================================
// Vrne rang Jakobija. DOF = stevilo spremenljivk − rang.
export function matrixRank(M, tol = 1e-7) {
  if (!M.length) return 0;
  const A = M.map(row => row.slice());
  const rows = A.length, cols = A[0].length;
  // normaliziraj glede na najvecji element (relativna toleranca)
  let maxEl = 0;
  for (const row of A) for (const v of row) maxEl = Math.max(maxEl, Math.abs(v));
  if (maxEl === 0) return 0;
  const eps = tol * maxEl;
  let rank = 0;
  for (let col = 0; col < cols && rank < rows; col++) {
    let piv = -1, best = 0;
    for (let r = rank; r < rows; r++) {
      if (Math.abs(A[r][col]) > best) { best = Math.abs(A[r][col]); piv = r; }
    }
    if (best <= eps) continue;
    [A[rank], A[piv]] = [A[piv], A[rank]];
    const pv = A[rank][col];
    for (let c = col; c < cols; c++) A[rank][c] /= pv;
    for (let r = 0; r < rows; r++) {
      if (r === rank) continue;
      const f = A[r][col];
      if (f === 0) continue;
      for (let c = col; c < cols; c++) A[r][c] -= f * A[rank][c];
    }
    rank++;
  }
  return rank;
}

// ============================================================
// 4. SKICA (sketch) — vmesnik za uporabo
// ============================================================

export class Sketch {
  constructor() {
    this.vars = [];        // { name, value, fixed }
    this.constraints = []; // { kind, idx[], target, label }
    this.points = [];      // { name, ix, iy }
    this._nextId = 0;
  }

  // ---- spremenljivke ----
  _var(name, value, fixed = false) {
    this.vars.push({ name, value, fixed });
    return this.vars.length - 1;
  }

  // Tocka: 2 spremenljivki (x, y)
  point(name, x, y) {
    const ix = this._var(name + '.x', x);
    const iy = this._var(name + '.y', y);
    const p = { name, ix, iy, isPoint: true };
    this.points.push(p);
    return p;
  }

  // Dolzina kot samostojna spremenljivka (za "dolzina X" omejitve)
  lengthVar(name, value) {
    return this._var(name, value);
  }

  // ---- omejitve ----
  // Vsaka omejitev vrne seznam residualov. Cilj resevalnika: vsi = 0.

  _addConstraint(kind, label, fn) {
    this.constraints.push({ kind, label, fn, id: this._nextId++ });
    return this;
  }

  // Razdalja med dvema tockama = d (ali = spremenljivka)
  distance(p1, p2, d) {
    const target = typeof d === 'number' ? d : null;
    const varIdx = typeof d === 'number' ? -1 : d;
    const lab = `razdalja ${p1.name}–${p2.name}`;
    this._addConstraint('distance', lab, (x) => {
      const dx = x[p1.ix] - x[p2.ix], dy = x[p1.iy] - x[p2.iy];
      const t = target != null ? target : x[varIdx];
      return [Math.hypot(dx, dy) - t];
    });
    return this;
  }

  // Vodoravno: y1 = y2
  horizontal(p1, p2) {
    const lab = `vodoravno ${p1.name}–${p2.name}`;
    this._addConstraint('horizontal', lab, (x) => [x[p1.iy] - x[p2.iy]]);
    return this;
  }

  // Navpicno: x1 = x2
  vertical(p1, p2) {
    const lab = `navpično ${p1.name}–${p2.name}`;
    this._addConstraint('vertical', lab, (x) => [x[p1.ix] - x[p2.ix]]);
    return this;
  }

  // Sovpadanje tock
  coincident(p1, p2) {
    const lab = `sovpada ${p1.name}=${p2.name}`;
    this._addConstraint('coincident', lab, (x) => [x[p1.ix] - x[p2.ix], x[p1.iy] - x[p2.iy]]);
    return this;
  }

  // Zaklep tocke na koordinato
  fixPoint(p, x0, y0) {
    const lab = `zaklep ${p.name}`;
    this._addConstraint('fix', lab, (x) => [x[p.ix] - (x0 ?? x[p.ix]), x[p.iy] - (y0 ?? x[p.iy])]);
    return this;
  }
  fixX(p, v) {
    const lab = `zaklep ${p.name}.x`;
    this._addConstraint('fixX', lab, (x) => [x[p.ix] - v]);
    return this;
  }
  fixY(p, v) {
    const lab = `zaklep ${p.name}.y`;
    this._addConstraint('fixY', lab, (x) => [x[p.iy] - v]);
    return this;
  }

  // Kot pri tocki v2 med v1–v2 in v3–v2 (v stopinjah)
  angle(p1, v, p3, deg) {
    const rad = deg * Math.PI / 180;
    const lab = `kot ${p1.name}${v.name}${p3.name} = ${deg}°`;
    this._addConstraint('angle', lab, (x) => {
      const a1 = Math.atan2(x[p1.iy] - x[v.iy], x[p1.ix] - x[v.ix]);
      const a2 = Math.atan2(x[p3.iy] - x[v.iy], x[p3.ix] - x[v.ix]);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      return [diff - rad];
    });
    return this;
  }

  // Vzporednost dveh daljic (p1–p2 in p3–p4): navzkrizni produkt smeri = 0
  parallel(p1, p2, p3, p4) {
    const lab = `vzporedno ${p1.name}${p2.name} ∥ ${p3.name}${p4.name}`;
    this._addConstraint('parallel', lab, (x) => {
      const ax = x[p2.ix] - x[p1.ix], ay = x[p2.iy] - x[p1.iy];
      const bx = x[p4.ix] - x[p3.ix], by = x[p4.iy] - x[p3.iy];
      // normalizirano, da je residual v mm in ne v mm²
      const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
      return [(ax * by - ay * bx) / (la * lb) * Math.min(la, lb)];
    });
    return this;
  }

  // Pravokotnost dveh daljic: skalarni produkt smeri = 0
  perpendicular(p1, p2, p3, p4) {
    const lab = `pravokotno ${p1.name}${p2.name} ⟂ ${p3.name}${p4.name}`;
    this._addConstraint('perpendicular', lab, (x) => {
      const ax = x[p2.ix] - x[p1.ix], ay = x[p2.iy] - x[p1.iy];
      const bx = x[p4.ix] - x[p3.ix], by = x[p4.iy] - x[p3.iy];
      const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
      return [(ax * bx + ay * by) / (la * lb) * Math.min(la, lb)];
    });
    return this;
  }

  // Enaki dolzini dveh daljic
  equalLength(p1, p2, p3, p4) {
    const lab = `enaki dolžini ${p1.name}${p2.name} = ${p3.name}${p4.name}`;
    this._addConstraint('equalLength', lab, (x) => {
      const a = Math.hypot(x[p2.ix] - x[p1.ix], x[p2.iy] - x[p1.iy]);
      const b = Math.hypot(x[p4.ix] - x[p3.ix], x[p4.iy] - x[p3.iy]);
      return [a - b];
    });
    return this;
  }

  // Splosna omejitev: uporabnik poda funkcijo residualov.
  // Uporabno za domenske omejitve (npr. povrsina = sirina x dolzina).
  custom(label, fn) {
    this._addConstraint('custom', label, fn);
    return this;
  }

  // ---- resevalnik ----
  // Vrne { ok, converged, iterations, dof, rank, residuals, conflicts, maxResidual, vars }
  solve(opts = {}) {
    const tolAbs = opts.tolAbs ?? 1e-7;      // mm
    const maxIter = opts.maxIter ?? 200;
    const lambda0 = opts.lambda ?? 1e-3;

    const nVars = this.vars.length;
    const cons = this.constraints;
    if (!cons.length) {
      // Brez omejitev so VSE spremenljivke proste -> DOF = nVars.
      // (Prej je vrnilo DOF 0, kar je napacno: nic ni doloceno.)
      return this._report(true, 0, [], [], nVars, nVars, [], 0);
    }

    // zacetni vektor
    let x = this.vars.map(v => v.value);
    const f = (xx) => {
      const out = [];
      for (const c of cons) {
        const r = c.fn(xx);
        for (const v of r) out.push(v);
      }
      return out;
    };

    // stevilo residualov (fiksno, ker omejitve ne spreminjajo dolzine)
    let r = f(x);
    const nRes = r.length;
    let lambda = lambda0;
    let iterations = 0;
    let converged = false;

    for (let it = 0; it < maxIter; it++) {
      iterations = it + 1;
      if (maxAbs(r) < tolAbs) { converged = true; break; }
      const cost = norm2(r);
      const J = numericalJacobian(f, x, nRes);
      const step = lmStep(J, r, lambda);
      if (step.failed) break;
      const xn = x.map((v, i) => v + step.delta[i]);
      const rn = f(xn);
      const costN = norm2(rn);
      if (costN < cost) {
        // uspeh: sprejmi, zmanjsaj dusenje
        x = xn; r = rn;
        lambda = Math.max(lambda / 3, 1e-12);
      } else {
        // neuspeh: povecaj dusenje, ostani
        lambda = Math.min(lambda * 4, 1e12);
        if (lambda >= 1e12) break;
      }
    }
    if (maxAbs(r) < tolAbs) converged = true;

    // rang Jakobija pri resitvi -> DOF
    const Jf = numericalJacobian(f, x, nRes);
    const rank = matrixRank(Jf);
    const dof = Math.max(0, nVars - rank);

    // konflikti: omejitve z velikim residualom
    const conflicts = [];
    let off = 0;
    for (const c of cons) {
      const rc = c.fn(x);
      const mr = maxAbs(rc);
      if (mr > Math.max(tolAbs * 100, 1e-4)) conflicts.push({ id: c.id, label: c.label, kind: c.kind, residual: mr });
      off += rc.length;
    }

    // redundantne: omejitve, katerih odstranitev ne zmanjsa ranga
    const redundant = [];
    const baseRank = rank;
    for (let k = 0; k < cons.length; k++) {
      const fMinus = (xx) => {
        const out = [];
        for (let i2 = 0; i2 < cons.length; i2++) {
          if (i2 === k) continue;
          for (const v of cons[i2].fn(xx)) out.push(v);
        }
        return out;
      };
      const rMinus = fMinus(x);
      if (!rMinus.length) continue;
      const Jm = numericalJacobian(fMinus, x, rMinus.length);
      const rankMinus = matrixRank(Jm);
      if (rankMinus < baseRank) continue; // ni redundantna
      redundant.push({ id: cons[k].id, label: cons[k].label, kind: cons[k].kind });
    }

    // zapisi resitev nazaj
    if (converged) for (let i = 0; i < nVars; i++) this.vars[i].value = x[i];

    return this._report(converged, iterations, r, conflicts, dof, nVars, redundant, rank);
  }

  _report(converged, iterations, residuals, conflicts, dof, nVars, redundant, rank) {
    const vars = {};
    for (const v of this.vars) vars[v.name] = v.value;
    const points = {};
    for (const p of this.points) points[p.name] = { x: this.vars[p.ix].value, y: this.vars[p.iy].value };
    return {
      ok: converged && !conflicts.length,
      converged,
      iterations,
      dof,
      varsCount: nVars,
      rank: rank ?? (nVars - dof),
      maxResidual: maxAbs(residuals),
      conflicts,
      redundant,
      vars,
      points,
      // diagnosticna razlaga za uporabnika
      status: conflicts.length ? 'konflikt' : dof === 0 ? 'določen' : dof > 0 ? 'podomejen' : 'preomejen',
    };
  }
}

export const createSketch = () => new Sketch();

// ============================================================
// 5. PRIMER UPORABE: zaklep povrsine terase
// ============================================================
// Naročnik želi natanko A m², širina W je podana (npr. ob fasadi).
// Reševalnik poišče dolžino L, da velja L × W = A.
// 2 spremenljivki, 2 omejitvi -> DOF 0.
export function solveRectLength(widthMm, areaM2) {
  const w = +widthMm, a = +areaM2 * 1e6;
  if (!(w > 0) || !(a > 0)) return null;
  const s = createSketch();
  const L = s.lengthVar('L', Math.max(1000, a / Math.max(w, 1)));
  const W = s.lengthVar('W', w);
  s.custom('površina = širina × dolžina', (x) => [x[W] * x[L] - a, x[W] - w]);
  const r = s.solve();
  if (!r.converged) return null;
  return Math.round(r.vars.L);
}
