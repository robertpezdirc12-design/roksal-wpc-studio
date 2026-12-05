// Razponske tabele (nosilnost in deformacija desk na leteh) – prehod v orodje za
// projektiranje. Račun po ANALOGIJI z EN 1995-1-1 (lesni evrokod): WPC ni les,
// zato so mehanske lastnosti (E, fm,k, kdef) VHOD PROJEKTANTA iz ETA/poročila
// proizvajalca – privzete vrednosti so primerjalne in označene kot take.
//
// Formule (navadna nosilna deska na dveh oporah – leteh):
//   qL = qA · t          [N/mm]  – črtna obtežba (t = širina nosilnega pasu = deska + reža)
//   I = b·t³/12, W = b·t²/6       – vzmetni in uporovni moment profila deske (b širina, t debelina)
//   fm,d = fm,k · kmod / γM        – projektna upogibna trdnost (EN 1995-1-1 2.4.2, 3.2)
//   ULS:  qULS = 1,35·g + 1,5·Q + 1,5·ψ0·S   (EN 1990 6.4.3.2)
//   s_trd = √(8·fm,d·W/qL)         – največji razpon po trdnosti (M = qL·s²/8)
//   SLS:  qSLS = g + Q + S         (karakteristična – najmanj ugodna za deformacijo)
//   wfin = 5·qL·s⁴·(1+kdef·ψ2)/(384·E·I) ≤ s/300  (EN 1995-1-1 7.2, meja L/300)
//   s_def = ∛(384·E·I/(5·qL·(1+kdef·ψ2)·300))      – razpon po deformaciji (L/300)
//   s_max = min(s_trd, s_def)
import { round } from './geometry.js';

// privzete mehanske lastnosti WPC – PRIMERJALNE, obvezno zamenjati z vrednostmi iz ETA
export const WPC_DEFAULTS = {
  E: 4000,      // MPa (elastični modul)
  fmk: 20,      // MPa (upogibna trdnost, značilna)
  kdef: 0.9,    // koeficient plazenja (les SC2 analogija; WPC preveri ETA)
  psi2: 0.3,    // kombinacijski koeficient (psi2 za bivanjsko obtežbo)
  gammaM: 1.3,  // delovni faktor (SI EN 1995-1-1)
  kmod: 0.8,    // faktor trajanja obtežbe – srednje trajanje (EN 1995-1-1 tabela 3.1)
};

export function computeSpan(o = {}) {
  const numOr = (v, d) => (v === undefined || v === null || isNaN(+v) ? d : +v);
  const b = Math.max(10, numOr(o.boardWidth, 140));        // mm – širina deske
  const t = Math.max(5, numOr(o.thickness, 21));           // mm – debelina deske
  const trib = Math.max(10, numOr(o.tributary, b + 5));    // mm – nosilni pas (deska + reža)
  const E = numOr(o.E, WPC_DEFAULTS.E);
  const fmk = numOr(o.fmk, WPC_DEFAULTS.fmk);
  const kdef = numOr(o.kdef, WPC_DEFAULTS.kdef);
  const psi2 = numOr(o.psi2, WPC_DEFAULTS.psi2);
  const gammaM = numOr(o.gammaM, WPC_DEFAULTS.gammaM);
  const kmod = numOr(o.kmod, WPC_DEFAULTS.kmod);
  const g = numOr(o.g, 0.3);      // kN/m² – lastna teža + podlaga
  const Q = numOr(o.Q, 1.5);      // kN/m² – koristna obtežba terase (EN 1991-1-1 kat. H)
  const S = numOr(o.S, 0);        // kN/m² – sneg (iz modula sneg)
  const Ldiv = numOr(o.Ldiv, 300); // meja deformacije L/Ldiv
  const current = numOr(o.currentSpacing, 0); // mm – dejanski razmik letev

  const I = b * t ** 3 / 12;                 // mm⁴
  const W = b * t ** 2 / 6;                  // mm³
  const fmd = fmk * kmod / gammaM;           // MPa
  const qU = 1.35 * g + 1.5 * Q + 1.5 * 0.5 * S;  // kN/m² ULS (psi0 = 0,5 – SI NA A.1)
  const qS = g + Q + S;                       // kN/m² SLS (karakteristična)
  const qLU = qU * trib / 1000;               // N/mm
  const qLS = qS * trib / 1000;               // N/mm
  const sStr = Math.sqrt((8 * fmd * W) / qLU);                    // mm
  const sDef = Math.cbrt((384 * E * I) / (5 * qLS * (1 + kdef * psi2) * Ldiv)); // mm (wfin ≤ s/Ldiv)
  const sMax = Math.min(sStr, sDef);
  // preverjanje trenutnega razmika
  const sigma = current ? (qLU * current ** 2) / (8 * W) : 0;      // MPa
  const wfin = current ? (5 * qLS * current ** 4 * (1 + kdef * psi2)) / (384 * E * I) : 0; // mm
  const wLim = current ? current / Ldiv : 0;

  return {
    inputs: { b, t, trib, E, fmk, kdef, psi2, gammaM, kmod, g, Q, S, Ldiv, current },
    I, W, fmd, qU, qS, qLU, qLS, sStr, sDef, sMax,
    sigma, wfin, wLim,
    utilStr: fmd ? sigma / fmd : 0,
    utilDef: wLim ? wfin / wLim : 0,
    defaultProps: !o.E && !o.fmk,
    steps: [
      { label: 'Profil deske b×t', value: `${round(b)} × ${round(t)} mm`, ref: 'geometrija profila' },
      { label: 'I = b·t³/12 · W = b·t²/6', value: `${round(I)} mm⁴ · ${round(W)} mm³`, ref: 'EN 1995-1-1 (analogija)' },
      { label: 'fm,d = fm,k·kmod/γM', value: `${round(fmd, 2)} MPa`, ref: `EN 1995-1-1 2.4.2 (fm,k = ${round(fmk)} MPa, kmod = ${round(kmod, 2)}, γM = ${round(gammaM, 1)})` },
      { label: 'Obtežbe g / Q / S', value: `${round(g, 2)} / ${round(Q, 2)} / ${round(S, 2)} kN/m²`, ref: 'EN 1991-1-1 kat. H (Q = 1,5) · sneg iz modula' },
      { label: `qULS = 1,35g + 1,5Q + 1,5ψ0S`, value: `${round(qU, 2)} kN/m² → ${round(qLU, 3)} N/mm`, ref: 'EN 1990 6.4.3.2 (ψ0 = 0,5 – SI NA A.1)' },
      { label: 'qSLS = g + Q + S', value: `${round(qS, 2)} kN/m² → ${round(qLS, 3)} N/mm`, ref: 'karakteristična (najmanj ugodna za deformacijo)' },
      { label: 's (trdnost) = √(8·fm,d·W/qL)', value: `${round(sStr)} mm`, ref: 'M = qL·s²/8' },
      { label: `s (deformacija L/${Ldiv})`, value: `${round(sDef)} mm`, ref: `wfin = winst·(1+kdef·ψ2) ≤ s/${Ldiv} · kdef = ${round(kdef, 2)}` },
      { label: 'Dopustni razmik letev s = min(...)', value: `${round(sMax)} mm`, ref: 'konzervativno: kriterij z manjšim razponom' },
      ...(current ? [
        { label: `Preverjanje pri razmiku ${round(current)} mm`, value: `σ = ${round(sigma, 2)} / ${round(fmd, 2)} MPa (${round((sigma / fmd) * 100, 0)} %) · wfin = ${round(wfin, 2)} / ${round(wLim, 2)} mm (${round((wfin / (wLim || 1)) * 100, 0)} %)`, ref: 'izkoriščenost po trdnosti in deformaciji' },
      ] : []),
    ],
  };
}

// razponska tabela po scenarijih (območja obtežb) – za dokumentacijo
export function spanTable(base = {}) {
  const scenarios = [
    { name: 'Balkon/terasa (Q = 1,5)', g: 0.3, Q: 1.5, S: 0 },
    { name: 'Terasa + sneg 0,5 kN/m²', g: 0.3, Q: 1.5, S: 0.5 },
    { name: 'Terasa + sneg 1,0 kN/m²', g: 0.3, Q: 1.5, S: 1.0 },
    { name: 'Terasa + sneg 1,5 kN/m²', g: 0.3, Q: 1.5, S: 1.5 },
    { name: 'Terasa + sneg 2,5 kN/m²', g: 0.3, Q: 1.5, S: 2.5 },
  ];
  return scenarios.map((sc) => {
    const r = computeSpan({ ...base, ...sc });
    return { name: sc.name, g: sc.g, Q: sc.Q, S: sc.S, sMax: r.sMax, sStr: r.sStr, sDef: r.sDef };
  });
}

export const SPAN_DISCLAIMER =
  'Razponske tabele so informativne in izračunane po ANALOGIJI z EN 1995-1-1 (WPC ni les). ' +
  'Mehanske lastnosti (E, fm,k, kdef) obvezno zamenjajte z vrednostmi iz ETA/poročila proizvajalca; ' +
  'privzete vrednosti so primerjalne. Končno statično preverjanje (nosilnost desk, letev, stebrov in ' +
  'pritrditev) mora izvesti pooblaščeni projektant.';
