// Minimalni QR kodirnik (byte način, različice 1–10, nivoji L/M/Q) – za nalepke kosov v delavnici.
// Implementacija po specifikaciji ISO/IEC 18004; brez zunanjih odvisnosti.
// Izhod: boolean matrika; pomočnik qrSVG za izpis.

// ---- GF(256) ----
const EXP = new Array(512), LOG = new Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];

function rsGenerator(n) {
  let poly = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], 1);
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    // množenje s (x + α^i):  poly*x  XOR  poly*α^i
    poly = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < next.length; j++) poly[j] = next[j];
  }
  return poly;
}
function rsEncode(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Array(data.length + ecLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], factor);
  }
  return res.slice(data.length);
}

// ---- tabele (različice 1–15; privzeto 1–10 za delavniške nalepke, 15 za ZBS UPN QR) ----
// [ec na blok, g1 bloki, g1 podatki, g2 bloki, g2 podatki]
const EC_TABLE = {
  L: [
    [7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0], [20, 2, 78, 0, 0], [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69],
    [20, 4, 81, 0, 0], [24, 2, 92, 2, 93], [26, 4, 107, 0, 0], [30, 3, 115, 1, 116], [22, 5, 87, 1, 88],
  ],
  M: [
    [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44],
    [30, 1, 50, 4, 51], [22, 6, 36, 2, 37], [22, 8, 37, 1, 38], [24, 4, 40, 5, 41], [24, 5, 41, 5, 42],
  ],
  Q: [
    [13, 1, 13, 0, 0], [22, 1, 22, 0, 0], [18, 2, 17, 0, 0], [26, 2, 24, 0, 0], [18, 2, 15, 2, 16],
    [24, 4, 19, 0, 0], [18, 2, 14, 4, 15], [22, 4, 18, 2, 19], [20, 4, 16, 4, 17], [24, 6, 19, 2, 20],
    [28, 4, 22, 4, 23], [26, 4, 20, 6, 21], [24, 8, 20, 4, 21], [20, 11, 16, 5, 17], [30, 5, 24, 7, 25],
  ],
};
const ALIGN = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
];
const LEVEL_BITS = { L: 1, M: 0, Q: 3 };

function dataCodewords(v, level) {
  const [ec, g1, d1, g2, d2] = EC_TABLE[level][v - 1];
  return g1 * d1 + g2 * d2;
}

function eciHeaderBits(eci) {
  if (eci === null || eci === undefined) return 0;
  if (eci >= 0 && eci < 128) return 12; // 4 bita način (0111) + 8 bitov ECI vrednost
  if (eci < 16384) return 20;
  return 28;
}

// ---- kodiranje podatkov ----
function encodeData(bytes, v, level, eci = null) {
  const bits = [];
  const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  if (eci !== null && eci !== undefined) {
    push(0b0111, 4); // ISO/IEC 18004 ECI segment
    if (eci >= 0 && eci < 128) {
      push(eci & 0x7F, 8);
    } else if (eci < 16384) {
      push(0b10000000 | ((eci >> 8) & 0x3F), 8);
      push(eci & 0xFF, 8);
    } else {
      push(0b11000000 | ((eci >> 16) & 0x1F), 8);
      push((eci >> 8) & 0xFF, 8);
      push(eci & 0xFF, 8);
    }
  }
  push(0b0100, 4); // byte način
  const ccBits = v >= 10 ? 16 : 8;
  push(bytes.length, ccBits);
  for (const b of bytes) push(b, 8);
  const capacity = dataCodewords(v, level) * 8;
  for (let i = 0; i < 4 && bits.length < capacity; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    cw.push(b);
  }
  const pads = [0xEC, 0x11];
  let pi = 0;
  while (cw.length < dataCodewords(v, level)) cw.push(pads[pi++ % 2]);
  return cw;
}

function interleave(data, v, level) {
  const [ec, g1, d1, g2, d2] = EC_TABLE[level][v - 1];
  const blocks = [];
  let pos = 0;
  for (let i = 0; i < g1; i++) { blocks.push({ d: data.slice(pos, pos + d1), ec: [] }); pos += d1; }
  for (let i = 0; i < g2; i++) { blocks.push({ d: data.slice(pos, pos + d2), ec: [] }); pos += d2; }
  for (const b of blocks) b.ec = rsEncode(b.d, ec);
  const out = [];
  const maxD = Math.max(d1, d2 || 0);
  for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

// ---- matrica ----
function buildMatrix(v, level, codewords, maskSel = null) {
  const size = 17 + 4 * v;
  const m = Array.from({ length: size }, () => new Array(size).fill(null)); // null = prosto
  const setF = (x, y, val) => { if (x >= 0 && y >= 0 && x < size && y < size) m[y][x] = val ? 2 : 3; }; // 2/3 = funkcija (temno/svetlo)

  // iskalni vzorci
  const finder = (ox, oy) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const x = ox + dx, y = oy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const inRing = (dx >= 0 && dx <= 6 && (dy === 0 || dy === 6)) || (dy >= 0 && dy <= 6 && (dx === 0 || dx === 6));
      const inCore = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
      setF(x, y, inRing || inCore);
    }
  };
  finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
  // poravnalni vzorci
  const al = ALIGN[v - 1];
  for (const ax of al) for (const ay of al) {
    if ((ax <= 8 && ay <= 8) || (ax >= size - 9 && ay <= 8) || (ax <= 8 && ay >= size - 9)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      setF(ax + dx, ay + dy, ring !== 1);
    }
  }
  // časovni vzorci
  for (let i = 8; i < size - 8; i++) { setF(i, 6, i % 2 === 0); setF(6, i, i % 2 === 0); }
  // rezerviraj formatna polja + temni modul
  for (let i = 0; i <= 8; i++) { setF(8, i, false); setF(i, 8, false); }
  for (let i = 0; i < 8; i++) { setF(size - 1 - i, 8, false); setF(8, size - 1 - i, false); }
  setF(8, size - 8, true);
  // rezerviraj različična polja
  if (v >= 7) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      setF(size - 11 + j, i, false); setF(i, size - 11 + j, false);
    }
  }

  // postavitev podatkov v cikcaku
  const isFn = (x, y) => m[y][x] !== null;
  const bitsArr = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) bitsArr.push((cw >> i) & 1);
  let bi = 0, up = true;
  for (let x = size - 1; x >= 0; x -= 2) {
    if (x === 6) x--; // časovni stolpec
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k;
      for (const cx of [x, x - 1]) {
        if (cx < 0 || isFn(cx, y)) continue;
        m[y][cx] = bi < bitsArr.length ? bitsArr[bi++] + 10 : 10; // 10/11 = podatki 0/1
      }
    }
    up = !up;
  }

  // maske in format
  const maskFn = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => (x * y) % 2 + (x * y) % 3 === 0, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
    (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
  ];
  const applyMask = (mat, k) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (mat[y][x] >= 10 && maskFn[k](x, y)) mat[y][x] = mat[y][x] === 10 ? 11 : 10;
    }
  };
  const penalty = (mat) => {
    let p = 0;
    const dark = (val) => val === 1 || val === 2 || val === 11;
    // pravilo 1: vrstice/stolpci enakih
    for (let y = 0; y < size; y++) {
      let run = 1;
      for (let x = 1; x < size; x++) {
        if (dark(mat[y][x]) === dark(mat[y][x - 1])) { run++; } else { if (run >= 5) p += 3 + run - 5; run = 1; }
      }
      if (run >= 5) p += 3 + run - 5;
    }
    for (let x = 0; x < size; x++) {
      let run = 1;
      for (let y = 1; y < size; y++) {
        if (dark(mat[y][x]) === dark(mat[y - 1][x])) { run++; } else { if (run >= 5) p += 3 + run - 5; run = 1; }
      }
      if (run >= 5) p += 3 + run - 5;
    }
    // pravilo 2: bloki 2×2
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const a = dark(mat[y][x]), b = dark(mat[y][x + 1]), c = dark(mat[y + 1][x]), d = dark(mat[y + 1][x + 1]);
      if (a === b && b === c && c === d) p += 3;
    }
    // pravilo 3: vzorci
    const pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    const seq = (arr) => {
      let s = 0;
      for (let i = 0; i + 11 <= arr.length; i++) {
        let ok1 = true, ok2 = true;
        for (let j = 0; j < 11; j++) {
          if ((dark(arr[i + j]) ? 1 : 0) !== pat1[j]) ok1 = false;
          if ((dark(arr[i + j]) ? 1 : 0) !== pat2[j]) ok2 = false;
        }
        if (ok1) s += 40;
        if (ok2) s += 40;
      }
      return s;
    };
    for (let y = 0; y < size; y++) p += seq(mat[y]);
    for (let x = 0; x < size; x++) p += seq(mat.map(r => r[x]));
    // pravilo 4: delež temnih
    let darkCount = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (dark(mat[y][x])) darkCount++;
    const ratio = darkCount / (size * size);
    p += Math.floor(Math.abs(ratio * 100 - 50) / 5) * 10;
    return p;
  };

  const formatBits = (mask) => {
    const data = (LEVEL_BITS[level] << 3) | mask;
    let rem = data << 10;
    for (let i = 4; i >= 0; i--) if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
    return ((data << 10) | rem) ^ 0x5412;
  };
  const setFormat = (mat, mask) => {
    const f = formatBits(mask);
    const bit = (i) => ((f >> i) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      const v2 = bit(i) ? 2 : 3;
      // okoli zgornjega levega
      if (i < 6) mat[i][8] = v2;
      else if (i === 6) mat[7][8] = v2;
      else if (i === 7) mat[8][8] = v2;
      else if (i === 8) mat[8][7] = v2;
      else mat[8][14 - i] = v2;
      // zrcalno
      if (i < 8) mat[8][size - 1 - i] = v2;
      else mat[size - 15 + i][8] = v2;
    }
    mat[size - 8][8] = 2;
  };
  const setVersion = (mat) => {
    if (v < 7) return;
    let rem = v << 12;
    for (let i = 5; i >= 0; i--) if (rem & (1 << (i + 12))) rem ^= 0x1F25 << i;
    const bits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const b = ((bits >> i) & 1) === 1 ? 2 : 3;
      const a = Math.floor(i / 3), c2 = i % 3;
      mat[size - 11 + c2][a] = b;
      mat[a][size - 11 + c2] = b;
    }
  };

  let best = null;
  for (let k = 0; k < 8; k++) {
    const mat = m.map(r => r.slice());
    applyMask(mat, k);
    setFormat(mat, k);
    setVersion(mat);
    const p = penalty(mat);
    if (!best || p < best.p) best = { p, mat: mat.map(r => r.slice()), k }; // SHRANI KOPIJO!
  }
  return best.mat.map(row => row.map(v2 => v2 === 1 || v2 === 2 || v2 === 11));
}

// ---- javni vmesnik ----
export function qrMatrix(text, level = 'M', opts = {}) {
  const bytes = Array.isArray(opts.bytes) || opts.bytes instanceof Uint8Array
    ? Array.from(opts.bytes)
    : Array.from(new TextEncoder().encode(String(text)));
  const minV = Math.max(1, Math.min(15, Number(opts.minVersion) || 1));
  const maxV = Math.max(minV, Math.min(15, Number(opts.maxVersion) || 10));
  const eci = opts.eci !== undefined ? opts.eci : null;
  const eciBits = eciHeaderBits(eci);
  let v = minV;
  while (v <= maxV) {
    const ccBits = v >= 10 ? 16 : 8;
    if (eciBits + 4 + ccBits + 8 * bytes.length <= dataCodewords(v, level) * 8) break;
    v++;
  }
  if (v > maxV) throw new QRTooLong();
  const data = encodeData(bytes, v, level, eci);
  const cw = interleave(data, v, level);
  return buildMatrix(v, level, cw);
}
export class QRTooLong extends Error { constructor() { super('Vsebina QR kode presega dovoljeno zmogljivost'); } }

export function qrSVG(text, sizeMm = 24, level = 'M', opts = {}) {
  const m = qrMatrix(text, level, opts);
  const n = m.length;
  const quiet = opts.quiet !== undefined ? Math.max(0, Number(opts.quiet) || 4) : 4;
  const total = n + 2 * quiet;
  // ENA pot namesto na tisoče pravokotnikov (zlitje zveznih modulov v vrstici) –
  // pri 250 nalepkah prihrani >100.000 vozlišč DOM
  let d = '';
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (m[y][x]) {
        let run = 1;
        while (x + run < n && m[y][x + run]) run++;
        d += `M${x + quiet} ${y + quiet}h${run}v1h-${run}z`;
        x += run;
      } else x++;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizeMm}mm" height="${sizeMm}mm" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
