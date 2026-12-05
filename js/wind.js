// Ocena vetrne obremenitve po SIST EN 1991-1-4:2005 in slovenskem nacionalnem dodatku
// A101:2008 (veter con 1/2/3 po nadmorski višini). Namenjeno projektni dokumentaciji
// ograj in fasad: informativna ocena z navedbo vseh vmesnih vrednosti in členov –
// KONČNO STATIČNO PREVERJANJE IZVEDA POOBLAŠČENI PROJEKTANT (glej DISCLAIMER).
//
// Viri koeficientov:
//   4.2  vb = cdir·cseason·vb,0          (SI NA: cdir = 1,0; cseason = 1,0)
//   4.3.2 kr = 0,19·(z0/0,05)^0,07 ; cr(z) = kr·ln(z/z0) ; vm(z) = cr·co·vb (co = 1)
//   4.4  Iv(z) = kI/(co·ln(z/z0))        (SI NA: kI = 1,0)
//   4.5  qp(z) = (1 + 7·Iv)·½·ρ·vm²     (ρ = 1,25 kg/m³)
//   7.4.1 proste stene: ze = h; cp,net po Tabeli 7.9 (φ = 1: l/h ≤ 3 / = 5 / ≥ 10
//         in vogalni povratki > h; φ = 0,8: 1,2 vse cone), linearna interpolacija
//         po φ med 0,8 in 1 ter po l/h med sidrišči (dovoljeno po standardu).
import { round } from './geometry.js';

export const WIND_ZONES = {
  1: { name: 'Cona 1 – večina Slovenije', alt: [[0, 800, 20], [800, 1600, 25], [1600, 2000, 30], [2000, Infinity, 40]] },
  2: { name: 'Cona 2 – Trnovski gozd, Notranjska, Karavanke', alt: [[0, 1600, 25], [1600, 2000, 30], [2000, Infinity, 40]] },
  3: { name: 'Cona 3 – Primorje, Kras, del Vipavske doline', alt: [[0, Infinity, 30]] },
};
export const TERRAIN = {
  I: { z0: 0.01, zmin: 1 }, II: { z0: 0.05, zmin: 2 }, III: { z0: 0.3, zmin: 5 }, IV: { z0: 1.0, zmin: 10 },
};
// Tabela 7.9 (EN 1991-1-4): cp,net za proste stene pri φ = 1
// (vrstice = razmerje l/h; ločena vrstica za vogalne povratke dolžine > h)
export const TABLE_79 = {
  lh: [
    { lh: 3, cp: { A: 2.3, B: 1.4, C: 1.2, D: 1.2 } },
    { lh: 5, cp: { A: 2.9, B: 1.8, C: 1.4, D: 1.2 } },
    { lh: 10, cp: { A: 3.4, B: 2.1, C: 1.7, D: 1.2 } },
  ],
  returnCornerOverH: { A: 2.1, B: 1.8, C: 1.4, D: 1.2 },
  phi08: { A: 1.2, B: 1.2, C: 1.2, D: 1.2 },
};

// osnovna hitrost vetra vb,0 iz cone in nadmorske višine (SI NA A101, slika 1)
export function vb0For(zone, altitude = 300) {
  const z = WIND_ZONES[zone] || WIND_ZONES[1];
  const row = z.alt.find(([lo, hi]) => altitude >= lo && altitude < hi) || z.alt[0];
  return row[2];
}

// cp,net po Tabeli 7.9 z interpolacijo po l/h in φ (ter po dolžini povratka 0..h);
// na sidriščih vrača NATANČNO tabelarne vrednosti (brez plavajočega računa)
export function cpNet(lh, phi, returnCornerRatio = 0) {
  const lhr = Math.min(10, Math.max(3, lh));
  const rows = TABLE_79.lh;
  const interp = (zone) => {
    let v;
    if (lhr <= rows[0].lh) v = rows[0].cp[zone];
    else if (lhr >= rows[rows.length - 1].lh) v = rows[rows.length - 1].cp[zone];
    else {
      for (let i = 0; i < rows.length - 1; i++) {
        if (lhr >= rows[i].lh && lhr <= rows[i + 1].lh) {
          const t = (lhr - rows[i].lh) / (rows[i + 1].lh - rows[i].lh);
          v = rows[i].cp[zone] + t * (rows[i + 1].cp[zone] - rows[i].cp[zone]);
          break;
        }
      }
    }
    // vogalni povratek: linearno med brez povratka in dolžino > h (0..1 = 0..h)
    const rr = Math.min(1, Math.max(0, returnCornerRatio));
    if (rr >= 1) v = TABLE_79.returnCornerOverH[zone];
    else if (rr > 0) v = v + rr * (TABLE_79.returnCornerOverH[zone] - v);
    // φ: linearno med 0,8 (1,2) in 1,0 – dovoljeno po standardu; na mejah natančno
    const ph = Math.min(1, Math.max(0.8, phi));
    if (ph >= 1) return v;
    if (ph <= 0.8) return TABLE_79.phi08[zone];
    return TABLE_79.phi08[zone] + (v - TABLE_79.phi08[zone]) * (ph - 0.8) / 0.2;
  };
  return { A: interp('A'), B: interp('B'), C: interp('C'), D: interp('D') };
}

// glavni izračun – vrača VSE vmesne vrednosti s členi standarda (za preglednost)
export function computeWind(opts = {}) {
  const zone = opts.zone || 1;
  const altitude = opts.altitude ?? 300;
  const cat = opts.terrain || 'II';
  const t = TERRAIN[cat] || TERRAIN.II;
  const h = Math.max(200, opts.h || 1800);          // mm
  const length = Math.max(200, opts.length || 6000); // mm
  const phi = Math.min(1, Math.max(0.4, opts.phi ?? 1));
  const returnCornerRatio = opts.returnCorner ?? 0;  // 0..1 (dolžina povratka / h)
  const csCd = opts.csCd ?? 1.0;
  const rho = 1.25, kI = 1.0, cdir = 1.0, cseason = 1.0;

  const vb0 = vb0For(zone, altitude);                 // m/s
  const vb = cdir * cseason * vb0;
  const z = Math.max(t.zmin, h / 1000);               // ze = h (7.4.1), v metrih
  const kr = 0.19 * Math.pow(t.z0 / 0.05, 0.07);
  const cr = kr * Math.log(z / t.z0);
  const vm = cr * vb;
  const Iv = kI / Math.log(z / t.z0);
  const qp = (1 + 7 * Iv) * 0.5 * rho * vm * vm;      // Pa (N/m²)
  const lh = length / h;
  const cp = cpNet(lh, phi, returnCornerRatio);
  const w = {};
  for (const zn of ['A', 'B', 'C', 'D']) w[zn] = qp * cp[zn]; // Pa
  // skupna sila na ograjo in moment v podnožju stebra (enakomerna obtežba)
  const Aref = (h / 1000) * (length / 1000);          // m² (bruto površina)
  const Fw = cp.A * qp * Aref;                        // N (konzervativno: cona A)
  const bay = opts.bay || 2000;                       // mm – razpon stebrov
  const Fpost = w.A * (bay / 1000) * (h / 1000);      // N na steber (pas cona A × razpon)
  const Mpost = Fpost * (h / 1000) / 2;               // Nm – moment v podnožju (enakomerna porazdelitev)

  return {
    inputs: { zone, altitude, cat, h, length, phi, returnCornerRatio, csCd, bay },
    vb0, vb, z0: t.z0, zmin: t.zmin, z, kr, cr, vm, Iv, qp,
    cp, w, Aref, Fw, Fpost, Mpost, csCd,
    steps: [
      { label: 'Osnovna hitrost vetra vb,0', value: `${vb0} m/s`, ref: `SI NA A101 slika 1 (cona ${zone}, ${altitude} m)` },
      { label: 'vb = cdir·cseason·vb,0', value: `${round(vb, 2)} m/s`, ref: '4.2 (cdir = cseason = 1,0)' },
      { label: 'kr = 0,19·(z0/0,05)^0,07', value: round(kr, 4), ref: `4.3.2 (z0 = ${t.z0} m, kategorija ${cat})` },
      { label: 'cr(z) = kr·ln(z/z0)', value: round(cr, 4), ref: `4.3.2 (z = ${round(z, 2)} m = max(zmin; h))` },
      { label: 'vm(z) = cr·co·vb', value: `${round(vm, 2)} m/s`, ref: '4.3.2–4.3.3 (co = 1 brez hribovitosti)' },
      { label: 'Iv(z) = kI/ln(z/z0)', value: round(Iv, 4), ref: '4.4 (kI = 1,0)' },
      { label: 'qp(z) = (1+7·Iv)·½·ρ·vm²', value: `${round(qp, 0)} Pa`, ref: `4.5 (ρ = 1,25 kg/m³)` },
      { label: 'cp,net (cone A–D)', value: `A ${round(cp.A, 2)} · B ${round(cp.B, 2)} · C ${round(cp.C, 2)} · D ${round(cp.D, 2)}`, ref: `7.4.1 Tabela 7.9 (l/h = ${round(lh, 2)}, φ = ${round(phi, 3)})` },
      { label: 'w = qp·cp,net (cona A)', value: `${round(w.A, 0)} Pa = ${round(w.A / 1000, 2)} kN/m²`, ref: '5.2' },
      { label: 'Fw = cp,A·qp·Aref', value: `${round(Fw, 0)} N = ${round(Fw / 1000, 2)} kN`, ref: `Aref = ${round(Aref, 2)} m² (bruto)` },
      { label: 'Moment v podnožju stebra', value: `${round(Mpost, 0)} Nm (razpon ${bay} mm)`, ref: 'enakomerno porazdeljena obtežba, M = F·h/2' },
    ],
  };
}

// φ (razmerje polnosti) iz profila deske in reže – za WPC ograje/deske
export function solidityRatio(boardWidth, gap) {
  const b = Math.max(1, boardWidth), g = Math.max(0, gap);
  return b / (b + g);
}

export const WIND_DISCLAIMER =
  'Ocena vetrne obremenitve je informativna (SIST EN 1991-1-4 + A101). Ne vključuje dinamičnih učinkov (cs·cd), ' +
  'interakcije tal, lokalnih sesajev na pritrdilnih elementih niti preveritve nosilnosti stebrov in temeljenja. ' +
  'Končno statično preverjanje mora izvesti pooblaščeni projektant.';
