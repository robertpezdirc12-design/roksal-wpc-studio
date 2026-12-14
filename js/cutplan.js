// Optimizacija razreza materiala za delavnico: standardne palice, žaginega lista,
// strategije razreza (FFD/BFD ± uporaba ostankov iz skladišča), oznake kosov,
// shranjevanje uporabnih ostankov, izračun odpadka in primerjava rešitev.
import { round, uid } from './geometry.js';

// kos: { len, label?, name?, est?, comp? }
// opts: { stockLen, kerf, minOffcut, offcuts: [{ id, len, qty }], useOffcuts, strategy }
export function planCuts(pieces, opts = {}) {
  const stockLen = Math.max(200, opts.stockLen || 5800);
  // več standardnih dolžin: če so podane, algoritem izbira najkrajšo palico,
  // ki kos še sprejme – manj odpada, več možnih kombinacij (mešani razrez)
  const stockLens = (opts.stockLens && opts.stockLens.length)
    ? [...new Set([stockLen, ...opts.stockLens.map(l => Math.max(200, l))])].sort((a, b) => b - a)
    : null;
  const kerf = Math.max(0, opts.kerf ?? 3);
  const minOffcut = Math.max(0, opts.minOffcut ?? 300);
  const strategy = opts.strategy || 'ffd';      // 'ffd' | 'bfd'
  const useOffcuts = opts.useOffcuts !== false;

  // 1) razdeli predolge kose na več delov (spoj na mestu stika)
  const maxStock = stockLens ? Math.max(...stockLens) : stockLen;
  const cuts = [];
  let splitCount = 0;
  for (const p of pieces) {
    if (p.len <= maxStock) { cuts.push({ ...p }); continue; }
    const n = Math.ceil(p.len / maxStock);
    splitCount += n - 1;
    for (let i = 0; i < n; i++) {
      cuts.push({ ...p, len: round(p.len / n, 1), label: p.label ? `${p.label}/${i + 1}` : undefined, split: true });
    }
  }
  cuts.sort((a, b) => b.len - a.len);

  // 2) skladišče ostankov (razpoložljivi kosi)
  const warehouse = [];
  for (const o of opts.offcuts || []) {
    for (let q = 0; q < (o.qty || 1); q++) warehouse.push({ id: o.id || uid('oc'), len: o.len, source: 'skladišče', cuts: [], remaining: o.len });
  }
  warehouse.sort((a, b) => b.len - a.len);
  const usedOffcuts = [];
  const bars = []; // nove palice

  const fits = (container, cut) => {
    const need = container.cuts.length ? cut.len + kerf : cut.len;
    return container.remaining >= need;
  };
  const place = (container, cut) => {
    const need = container.cuts.length ? cut.len + kerf : cut.len;
    container.remaining -= need;
    container.cuts.push(cut);
    container.used = (container.used || 0) + need;
  };

  for (const cut of cuts) {
    let target = null;
    // najprej ostanki iz skladišča – najtesnejši, ki še ustreza (manjši ostanki naj ostanejo za manjše kose)
    if (useOffcuts) {
      let bestFit = Infinity;
      for (const oc of warehouse) {
        if (fits(oc, cut) && oc.remaining < bestFit) { bestFit = oc.remaining; target = oc; }
      }
    }
    if (!target) {
      if (strategy === 'bfd') {
        // najtesnejši prostor
        let bestGap = Infinity;
        for (const b of bars) {
          if (fits(b, cut)) {
            const gap = b.remaining - cut.len;
            if (gap < bestGap) { bestGap = gap; target = b; }
          }
        }
      } else {
        target = bars.find(b => fits(b, cut));
      }
      if (!target) {
        // izbira palice: pri več dolžinah najkrajša, ki še sprejme kos
        let newLen = stockLen;
        if (stockLens) {
          newLen = stockLens.filter(l => l >= cut.len).pop() || maxStock;
        }
        target = { id: uid('bar'), stockLen: newLen, remaining: newLen, cuts: [], source: 'nova palica', used: 0 };
        bars.push(target);
      }
    }
    place(target, cut);
    if (target.source === 'skladišče' && !usedOffcuts.includes(target)) usedOffcuts.push(target);
  }

  // 3) uporabni ostanki (shranimo za skladišče) – definirani spodaj
  //     (neuporabljeni skladiščni kosi tam že so – ne shranimo jih ponovno)
  const savedOffcuts = [];
  for (const b of [...bars, ...usedOffcuts]) {
    if (b.remaining >= minOffcut && b.remaining > 0) {
      savedOffcuts.push({ len: round(b.remaining, 1), from: b.source, originalStock: b.stockLen || b.len });
    }
  }

  // 4) statistika
  const totalCut = cuts.reduce((s, c) => s + c.len, 0);
  const totalStock = bars.reduce((s, b) => s + b.stockLen, 0) + usedOffcuts.reduce((s, o) => s + o.len, 0);
  const wasteLen = Math.max(0, totalStock - totalCut - kerf * Math.max(0, cuts.length - bars.length - usedOffcuts.length));
  return {
    bars, warehouse, usedOffcuts, savedOffcuts, cuts,
    splitCount,
    barsCount: bars.length,
    offcutsUsed: usedOffcuts.length,
    totalCut: round(totalCut),
    totalStock: round(totalStock),
    wasteLen: round(wasteLen),
    wastePct: totalStock ? round((totalStock - totalCut) / totalStock * 100, 1) : 0,
    kerf, stockLen, stockLens: stockLens || [stockLen], minOffcut, strategy, useOffcuts,
  };
}

// primerjava različnih razreznih rešitev
export function compareStrategies(pieces, opts = {}) {
  const variants = [
    { key: 'ffd', name: 'FFD (največji kosi prvi)', strategy: 'ffd', useOffcuts: false },
    { key: 'bfd', name: 'BFD (najtesnejši prostor)', strategy: 'bfd', useOffcuts: false },
    { key: 'ffd+oc', name: 'FFD + ostanki iz skladišča', strategy: 'ffd', useOffcuts: true },
    { key: 'bfd+oc', name: 'BFD + ostanki iz skladišča', strategy: 'bfd', useOffcuts: true },
  ];
  if (opts.stockLens && opts.stockLens.length > 1) {
    variants.push(
      { key: 'mixed', name: 'Mešane dolžine (FFD)', strategy: 'ffd', useOffcuts: false, stockLens: opts.stockLens },
      { key: 'mixed+oc', name: 'Mešane dolžine + ostanki', strategy: 'ffd', useOffcuts: true, stockLens: opts.stockLens },
    );
  }
  return variants.map(v => {
    const r = planCuts(pieces, { ...opts, strategy: v.strategy, useOffcuts: v.useOffcuts, ...(v.stockLens ? { stockLens: v.stockLens } : {}) });
    return {
      key: v.key, name: v.name, strategy: v.strategy, useOffcuts: v.useOffcuts,
      bars: r.barsCount, offcutsUsed: r.offcutsUsed, wastePct: r.wastePct, wasteLen: r.wasteLen,
      saved: r.savedOffcuts.length,
    };
  });
}

// PRIMERJAVA DOLZIN PALIC ZA EN PROFIL
//
// Vzorec (pregled BuildPlot3D): pri izbiri materiala se pokaze, koliko
// odpadka pusti posamezna dolzina palice, in gumb, da izberes boljso.
// Roksal te podatke ZE IMA (altStocks + planCuts), a jih ni kazal v enem
// pogledu - stranka je morala dolzino izbrati na pamet.
//
// Zakaj je to pomembno: pri deskah 4000/2200 je razlika med "vzamem 4 m"
// in "vzamem 2,2 m" lahko 15-20 odstotnih tock odpada. To je denar.
//
// Vraca: za vsako dolzino { stockLen, bars, wastePct, wasteLen, offcuts }
// urejeno po NATANCEM stevilu palic, nato po odpadku (najboljsa prva).
export function compareStockLengths(pieces, opts = {}) {
  if (!Array.isArray(pieces) || !pieces.length) return [];
  const dolzine = [...new Set([
    ...(opts.stockLens || []),
    Number(opts.stockLen) || 0,
  ].filter((l) => Number.isFinite(l) && l >= 200))].sort((a, b) => a - b);
  return dolzine.map((len) => {
    const r = planCuts(pieces, { ...opts, stockLen: len, stockLens: null });
    return {
      stockLen: len,
      bars: r.barsCount,
      wastePct: r.wastePct,
      wasteLen: r.wasteLen,
      totalStock: r.totalStock,
      offcuts: r.savedOffcuts.length,
      // Spajanje: koliko kosov se mora sestaviti iz vec palic. Vec palic
      // pomeni vec spojev - pri terasi so vidni in jih je treba utemeljiti.
      splits: r.splitCount || 0,
    };
  }).sort((a, b) => (a.wastePct - b.wastePct) || (a.bars - b.bars));
}

// oznaka kosov: profil + zaporedna številka (npr. D21-140-007)
export function labelPieces(pieces, code = 'KOS') {
  const clean = String(code).replace(/[^A-Za-z0-9-]/g, '') || 'KOS';
  let i = 0;
  for (const p of pieces) {
    i++;
    if (!p.label) p.label = `${clean}-${String(i).padStart(3, '0')}`;
  }
  return pieces;
}

// vsebina QR kode za kos
export function qrContentForPiece(p, project = '', pos = '') {
  return [p.label || '', p.profileCode || '', `${round(p.len, 1)}`, project, pos].join('|');
}
