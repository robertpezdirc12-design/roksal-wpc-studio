// PDF načrt (faza 1): 100 % lokalni pregledovalnik in bralnik mer brez AI.
// PDF.js (Apache-2.0) se naloži izključno na zahtevo ob odpiranju PDF-ja.
// Izvirne binarne datoteke PDF se shranjujejo v IndexedDB (ne v state / localStorage).
import { round, dist, uid } from './geometry.js';
import { state, addMeasurement, commit } from './state.js';
import { toast, renderMeasTable } from './measure.js';
import { loadImageIntoPhoto } from './photo.js';

export const MAX_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_SCAN_PAGES = 50;
export const PT_TO_MM = 25.4 / 72;

const PDFJS_MODULE_URL = '/js/pdfjs/pdf.min.mjs';
const PDFJS_WORKER_URL = '/js/pdfjs/pdf.worker.min.mjs';
const PDFJS_FONTS_URL = '/js/pdfjs/standard_fonts/';

const BP_DB_NAME = 'roksal-blueprints';
const BP_DB_STORE = 'pdfs';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function el(id) { return document.getElementById(id); }

// ================= ČISTE FUNKCIJE (testljive v Node brez DOM/PDF.js) =================

export function isPdfMagic(bytes) {
  if (!bytes || bytes.length < 5) return false;
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const limit = Math.min(view.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (
      view[i] === 0x25 && // %
      view[i + 1] === 0x50 && // P
      view[i + 2] === 0x44 && // D
      view[i + 3] === 0x46 && // F
      view[i + 4] === 0x2d // -
    ) return true;
  }
  return false;
}

export function parseEuNumber(raw, unitHint = '') {
  const s = String(raw ?? '').trim().replace(/\u00a0/g, ' ').replace(/\s+/g, '');
  if (!s) return NaN;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    // Zadnji ločilnik je decimalni (npr. 1.234,56 ali 1,234.56)
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    const norm = lastComma > lastDot
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(/,/g, '');
    return Number(norm);
  }
  if (hasComma) return Number(s.replace(',', '.'));
  if (hasDot) {
    // Evropski ločilnik tisočic: 4.500 mm ali 12.500 (tri števke za piko)
    if (/^[+-]?\d{1,3}(?:\.\d{3})+$/.test(s) && (!unitHint || unitHint === 'mm' || unitHint === 'cm')) {
      return Number(s.replace(/\./g, ''));
    }
    return Number(s);
  }
  return Number(s);
}

export function unitToMm(value, unit) {
  if (!Number.isFinite(value)) return NaN;
  if (unit === 'm') return value * 1000;
  if (unit === 'cm') return value * 10;
  return value;
}

export function detectScaleFromText(text) {
  const s = String(text ?? '');
  const re = /(?:(?:merilo|scale|m)\s*)?\b1\s*:\s*(\d{1,4})\b/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const full = m[0];
    const denom = Number(m[1]);
    const hasPrefix = /(?:merilo|scale|\bm\b)/i.test(full);
    const common = [1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 125, 150, 200, 250, 500, 1000, 2000];
    if (denom >= 1 && denom <= 2000 && (hasPrefix || common.includes(denom))) {
      return { denom, raw: full.trim(), mmPerPt: PT_TO_MM * denom };
    }
  }
  return null;
}

function applyMat(m, x, y) {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

function itemToViewportBox(item, pageHeightPt, viewportTransform) {
  const tr = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : [1, 0, 0, 1, 0, 0];
  const a = Number(tr[0]) || 0;
  const b = Number(tr[1]) || 0;
  const tx = Number(tr[4]) || 0;
  const ty = Number(tr[5]) || 0;
  const mag = Math.hypot(a, b) || 1;
  const ux = a / mag;
  const uy = b / mag;
  const vx = -uy;
  const vy = ux;
  const fontH = Math.max(Math.abs(Number(item.height) || 0), mag, 1);
  const w = Math.abs(Number(item.width) || 0) || Math.max(fontH * 0.5 * String(item.str || '').length, 2);

  // 4 vogali v PDF koordinatnem sistemu (izhodišče spodaj levo)
  const pdfCorners = [
    { x: tx, y: ty },
    { x: tx + ux * w, y: ty + uy * w },
    { x: tx + ux * w + vx * fontH, y: ty + uy * w + vy * fontH },
    { x: tx + vx * fontH, y: ty + vy * fontH },
  ];
  const vt = Array.isArray(viewportTransform) && viewportTransform.length >= 6
    ? viewportTransform
    : [1, 0, 0, -1, 0, pageHeightPt];
  const vpCorners = pdfCorners.map((p) => applyMat(vt, p.x, p.y));
  const xs = vpCorners.map((p) => p.x);
  const ys = vpCorners.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  // Kot besedila v viewport koordinatah (os y navzdol)
  const p0 = vpCorners[0];
  const p1 = vpCorners[1];
  const angleDeg = Math.round((Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI);
  return {
    bbox: { x: round(minX, 2), y: round(minY, 2), w: round(Math.max(maxX - minX, 2), 2), h: round(Math.max(maxY - minY, 2), 2) },
    fontH: round(fontH, 2),
    angleDeg,
  };
}

function normalizeAngleGroup(angleDeg) {
  let a = ((angleDeg % 360) + 360) % 360;
  if (a > 180) a -= 360;
  if (Math.abs(a) <= 15) return 'h';
  if (Math.abs(a - 90) <= 15 || Math.abs(a + 90) <= 15) return 'v';
  return 'o';
}

function unionBBox(a, b) {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxX = Math.max(a.x + a.w, b.x + b.w);
  const maxY = Math.max(a.y + a.h, b.y + b.h);
  return { x: round(minX, 2), y: round(minY, 2), w: round(maxX - minX, 2), h: round(maxY - minY, 2) };
}

export function mergeTextItems(items, pageHeightPt = 595, viewportTransform = null) {
  const mapped = [];
  for (const it of items || []) {
    const str = String(it?.str ?? '').replace(/\s+/g, ' ');
    if (!str.trim()) continue;
    const { bbox, fontH, angleDeg } = itemToViewportBox(it, pageHeightPt, viewportTransform);
    mapped.push({
      str: str.trim(),
      bbox,
      fontH,
      angleDeg,
      orient: normalizeAngleGroup(angleDeg),
      hasEOL: !!it.hasEOL,
    });
  }

  // Združi sosednje delčke iste vrstice / stolpca (npr. "4", ",", "5", "m" ali "M 1", ":", "50")
  const clusters = [];
  for (const cur of mapped) {
    const prev = clusters[clusters.length - 1];
    if (prev && !prev.hasEOL && prev.orient === cur.orient) {
      const tolY = Math.max(prev.fontH, cur.fontH) * 0.65;
      const gapMax = Math.max(prev.fontH, cur.fontH) * 1.45;
      if (cur.orient === 'h') {
        const sameRow = Math.abs((prev.bbox.y + prev.bbox.h / 2) - (cur.bbox.y + cur.bbox.h / 2)) <= tolY;
        const gap = cur.bbox.x - (prev.bbox.x + prev.bbox.w);
        if (sameRow && gap >= -Math.max(prev.fontH, cur.fontH) * 0.4 && gap <= gapMax) {
          const needsSpace = gap > Math.max(prev.fontH, cur.fontH) * 0.16 && !/[,.:/×xX+-]$/.test(prev.str) && !/^[,.:/°%xX×]/.test(cur.str);
          prev.str = needsSpace ? `${prev.str} ${cur.str}` : `${prev.str}${cur.str}`;
          prev.bbox = unionBBox(prev.bbox, cur.bbox);
          prev.fontH = Math.max(prev.fontH, cur.fontH);
          prev.hasEOL = cur.hasEOL;
          continue;
        }
      } else if (cur.orient === 'v') {
        const sameCol = Math.abs((prev.bbox.x + prev.bbox.w / 2) - (cur.bbox.x + cur.bbox.w / 2)) <= tolY;
        const gapUp = prev.bbox.y - (cur.bbox.y + cur.bbox.h);
        const gapDown = cur.bbox.y - (prev.bbox.y + prev.bbox.h);
        if (sameCol && ((gapUp >= -2 && gapUp <= gapMax) || (gapDown >= -2 && gapDown <= gapMax))) {
          prev.str = `${prev.str} ${cur.str}`;
          prev.bbox = unionBBox(prev.bbox, cur.bbox);
          prev.fontH = Math.max(prev.fontH, cur.fontH);
          prev.hasEOL = cur.hasEOL;
          continue;
        }
      }
    }
    clusters.push({ ...cur });
  }
  for (const cl of clusters) {
    // PDF.js včasih pri CAD-besedilu vstavi presledek pred decimalno vejico ("4 ,5 m" → "4,5 m")
    cl.str = cl.str.replace(/(?<=\d)\s+(?=,\d)/g, '');
  }
  return clusters;
}

function inferLabelAndType(text, matchStart, fallbackType = 'dolzina') {
  const before = String(text || '').slice(0, matchStart).toLowerCase();
  const whole = String(text || '').toLowerCase();
  let type = fallbackType;
  let obj = '';
  if (/ograja|ograj|panel|lamel/.test(whole)) obj = 'Ograja';
  else if (/terasa|podest|plato/.test(whole)) obj = 'Terasa';
  else if (/stopnic|stopniš/.test(whole)) obj = 'Stopnice';
  else if (/fasad|oblog/.test(whole)) obj = 'Fasada';
  else if (/vrata|vhod/.test(whole)) obj = 'Vrata';
  else if (/steber|stebr/.test(whole)) obj = 'Steber';

  let role = '';
  if (/(?:višin[ae]?|\bh\s*=|\bv\s*=)$/.test(before.trim()) || /\b(?:višin[ae]?|h\s*=)/.test(before.slice(-18))) {
    type = 'visina'; role = 'višina';
  } else if (/(?:širin[ae]?|\bb\s*=|\bw\s*=)$/.test(before.trim()) || /\b(?:širin[ae]?|b\s*=|w\s*=)/.test(before.slice(-18))) {
    type = 'sirina'; role = 'širina';
  } else if (/(?:dolžin[ae]?|\bl\s*=)$/.test(before.trim()) || /\b(?:dolžin[ae]?|l\s*=)/.test(before.slice(-18))) {
    type = 'dolzina'; role = 'dolžina';
  } else if (/\b(?:globin[ae]?|t\s*=)/.test(before.slice(-18))) {
    type = 'globina'; role = 'globina';
  } else if (/\b(?:diagon|diag\.?)/.test(before.slice(-18))) {
    type = 'diagonala'; role = 'diagonala';
  } else if (/\b(?:razmik|osni|odmik)/.test(before.slice(-18))) {
    type = 'razdalja'; role = 'razmik';
  } else if (/\bnaklon/.test(before.slice(-18))) {
    type = 'naklon'; role = 'naklon';
  } else if (/\bkot\b/.test(before.slice(-14))) {
    type = 'kot'; role = 'kot';
  }
  const label = [obj, role].filter(Boolean).join(' – ');
  return { type, suggestedLabel: label };
}

function isFalsePositiveContext(fullText, start, end, matched, hasExplicitUnit) {
  const before = fullText.slice(Math.max(0, start - 16), start);
  const after = fullText.slice(end, Math.min(fullText.length, end + 10));
  // Razmerja / merila (1:50)
  if (/:$/.test(before.trimEnd()) || /^:\d/.test(after)) return true;
  // Datumi (13.12.2026) ali ure (14:30)
  if (/\d\.\d{1,2}\.$/.test(before) || /^\.\d{1,2}\.\d{2,4}/.test(after)) return true;
  // Tolerance (±1)
  if (!hasExplicitUnit && /±\s*$/.test(before) && Number(matched.replace(',', '.')) <= 5) return true;
  // Del telefonske / šifre / norme
  if (!hasExplicitUnit) {
    if (/(?:iso|en|din|sist|ec|tel|gsm|fax|zip|pošta|str\.|list|rev\.?|nr[-–]?|id[-–]?|pov[-–]?|c|s|b)\s*[-/]?\s*$/i.test(before)) return true;
    if (/^\s*\/\s*\d/.test(after) || /\d\s*\/\s*$/.test(before)) return true;
    if (/\+\s*386/.test(before) || /0[34567]\d$/.test(before.replace(/\s+/g, ''))) return true;
    const num = parseEuNumber(matched);
    // Samostojna letnica (1990–2039) brez oznake dimenzije
    if (Number.isInteger(num) && num >= 1990 && num <= 2039 && !/(?:[lhbw]\s*=|mm|cm|m|dolž|šir|viš|razm|diag)/i.test(before)) return true;
  }
  return false;
}

function spansOverlap(spans, s, e) {
  return spans.some((sp) => s < sp.e && e > sp.s);
}

export function recalcCandidateUnit(cand, defaultUnit = 'mm') {
  if (!cand || cand.explicitUnit) return cand;
  if (cand.subtype === 'angle' || cand.subtype === 'slope') return cand;
  if (cand.subtype === 'elevation_decimal') {
    const mm = unitToMm(cand.rawValue, 'm');
    return { ...cand, value: round(cand.rawValue, 3), unit: 'm', valueMm: round(mm, 1) };
  }
  if (cand.subtype === 'linear_decimal') {
    // Decimalne številke brez enote na arh. načrtih (npr. 4,50) so praviloma metri, razen če uporabnik izbere mm/cm
    const effUnit = defaultUnit === 'cm' ? 'cm' : 'm';
    const mm = unitToMm(cand.rawValue, effUnit);
    return { ...cand, value: round(cand.rawValue, 3), unit: effUnit, valueMm: round(mm, 1) };
  }
  const mm = unitToMm(cand.rawValue, defaultUnit);
  return { ...cand, value: round(cand.rawValue, defaultUnit === 'm' ? 3 : 1), unit: defaultUnit, valueMm: round(mm, 1) };
}

export function extractDimensionsFromTextItems(items, opts = {}) {
  const {
    page = 1,
    pageWidthPt = 842,
    pageHeightPt = 595,
    viewportTransform = null,
    defaultUnit = 'mm',
  } = opts;

  const clusters = mergeTextItems(items, pageHeightPt, viewportTransform);
  const candidates = [];
  const scaleHints = [];
  let seq = 1;

  for (const cl of clusters) {
    const text = cl.str;
    const scaleHint = detectScaleFromText(text);
    if (scaleHint) scaleHints.push({ ...scaleHint, page, bbox: cl.bbox });

    const usedSpans = [];

    // 1) Par dimenzij: "4000 x 3000 mm", "6,0 × 4,0 m", "450 x 210 cm", "4000×1800"
    const pairRe = /(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(mm|cm|m)?\s*[×xX]\s*(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(mm|cm|m)?(?![\dA-Za-z])/g;
    let m;
    while ((m = pairRe.exec(text)) !== null) {
      const s = m.index, e = m.index + m[0].length;
      if (isFalsePositiveContext(text, s, e, m[0], !!(m[2] || m[4]))) continue;
      const uRaw = (m[4] || m[2] || '').toLowerCase();
      const explicitUnit = !!uRaw;
      const unitA = (m[2] || uRaw || defaultUnit).toLowerCase();
      const unitB = (m[4] || uRaw || defaultUnit).toLowerCase();
      const vA = parseEuNumber(m[1], unitA);
      const vB = parseEuNumber(m[3], unitB);
      if (!(vA > 0 && vB > 0)) continue;
      const mmA = unitToMm(vA, explicitUnit ? unitA : (m[1].includes(',') ? 'm' : defaultUnit));
      const mmB = unitToMm(vB, explicitUnit ? unitB : (m[3].includes(',') ? 'm' : defaultUnit));
      if (mmA < 10 || mmA > 100000 || mmB < 10 || mmB > 100000) continue;
      usedSpans.push({ s, e });
      const ctx = inferLabelAndType(text, s, 'dolzina');
      const baseLabel = ctx.suggestedLabel ? ctx.suggestedLabel.replace(/\s*–\s*(?:dolžina|širina|višina)$/i, '') : `Str. ${page}`;
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: m[0].trim(), contextText: text,
        rawValue: vA, value: round(vA, 3), unit: explicitUnit ? unitA : (m[1].includes(',') ? 'm' : defaultUnit),
        valueMm: round(mmA, 1),
        type: 'dolzina', subtype: explicitUnit ? 'pair' : (m[1].includes(',') ? 'linear_decimal' : 'linear_unitless'),
        confidence: 'plan_read', explicitUnit,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: `${baseLabel} – dolžina`,
        selected: false, ignored: false, imported: false,
      });
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: m[0].trim(), contextText: text,
        rawValue: vB, value: round(vB, 3), unit: explicitUnit ? unitB : (m[3].includes(',') ? 'm' : defaultUnit),
        valueMm: round(mmB, 1),
        type: 'sirina', subtype: explicitUnit ? 'pair' : (m[3].includes(',') ? 'linear_decimal' : 'linear_unitless'),
        confidence: 'plan_read', explicitUnit,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: `${baseLabel} – širina`,
        selected: false, ignored: false, imported: false,
      });
    }

    // 2) Linearna mera z izrecno enoto: "4500 mm", "4.500 mm", "450 cm", "4,5 m"
    const unitRe = /(?<![A-Za-z0-9.,])(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(mm|cm|m)(?![A-Za-z²³])/gi;
    while ((m = unitRe.exec(text)) !== null) {
      const s = m.index, e = m.index + m[0].length;
      if (spansOverlap(usedSpans, s, e)) continue;
      if (isFalsePositiveContext(text, s, e, m[0], true)) continue;
      const unit = m[2].toLowerCase();
      const rawVal = parseEuNumber(m[1], unit);
      const mm = unitToMm(rawVal, unit);
      if (!(mm >= 1 && mm <= 100000)) continue;
      usedSpans.push({ s, e });
      const ctx = inferLabelAndType(text, s, 'dolzina');
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: m[0].trim(), contextText: text,
        rawValue: rawVal, value: round(rawVal, 3), unit, valueMm: round(mm, 1),
        type: ctx.type, subtype: 'linear_explicit',
        confidence: 'plan_read', explicitUnit: true,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: ctx.suggestedLabel || `Mera str. ${page} (${m[0].trim()})`,
        selected: false, ignored: false, imported: false,
      });
    }

    // 3) Koti: "90°", "45,5°", "30 deg"
    const angRe = /(?<![A-Za-z0-9.,])(\d{1,3}(?:[.,]\d+)?)\s*(?:°|deg\b)/gi;
    while ((m = angRe.exec(text)) !== null) {
      const s = m.index, e = m.index + m[0].length;
      if (spansOverlap(usedSpans, s, e)) continue;
      const val = parseEuNumber(m[1]);
      if (!(val > 0 && val <= 360)) continue;
      usedSpans.push({ s, e });
      const ctx = inferLabelAndType(text, s, 'kot');
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: m[0].trim(), contextText: text,
        rawValue: val, value: round(val, 2), unit: '°', valueMm: null,
        type: 'kot', subtype: 'angle',
        confidence: 'plan_read', explicitUnit: true,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: ctx.suggestedLabel || `Kot str. ${page} (${m[0].trim()})`,
        selected: false, ignored: false, imported: false,
      });
    }

    // 4) Nakloni: "2 %", "2,5%"
    const slopeRe = /(?<![A-Za-z0-9.,])(\d{1,2}(?:[.,]\d+)?)\s*%/g;
    while ((m = slopeRe.exec(text)) !== null) {
      const s = m.index, e = m.index + m[0].length;
      if (spansOverlap(usedSpans, s, e)) continue;
      const val = parseEuNumber(m[1]);
      if (!(val > 0 && val <= 100)) continue;
      usedSpans.push({ s, e });
      const ctx = inferLabelAndType(text, s, 'naklon');
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: m[0].trim(), contextText: text,
        rawValue: val, value: round(val, 2), unit: '%', valueMm: null,
        type: 'naklon', subtype: 'slope',
        confidence: 'plan_read', explicitUnit: true,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: ctx.suggestedLabel || `Naklon str. ${page} (${m[0].trim()})`,
        selected: false, ignored: false, imported: false,
      });
    }

    // 5) Višinske kote: "+2,45", "-0,30", "±0,00"
    const elevRe = /(?:^|\s)([+±-]\s*\d{1,4}(?:[.,]\d{1,3})?)(?!\s*[A-Za-z°%])/g;
    while ((m = elevRe.exec(text)) !== null) {
      const token = m[1].replace(/\s+/g, '');
      const s = m.index + m[0].indexOf(m[1]);
      const e = s + m[1].length;
      if (spansOverlap(usedSpans, s, e)) continue;
      if (isFalsePositiveContext(text, s, e, token, false)) continue;
      // Prezri mednarodne telefonske predpone (npr. "Tel: +386 41 234 567", "+43 1 555 888")
      const before20 = text.slice(Math.max(0, s - 20), s);
      const fromS = text.slice(s);
      if (/(?:tel|gsm|fax|mob|phone|telefon|kontakt)\b/i.test(before20)) continue;
      if (/^\+\d{1,3}\s+\d{1,3}\s+\d{3}/.test(fromS)) continue;
      const isPm = token.startsWith('±');
      const numStr = isPm ? token.slice(1) : token;
      const val = isPm ? 0 : parseEuNumber(numStr);
      if (!Number.isFinite(val)) continue;
      const hasDec = /[.,]/.test(numStr);
      if (!hasDec && Math.abs(val) < 50) continue; // prezri "+2", "-1"
      usedSpans.push({ s, e });
      const effUnit = hasDec ? 'm' : defaultUnit;
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: token, contextText: text,
        rawValue: val, value: round(val, hasDec ? 3 : 1), unit: effUnit,
        valueMm: round(unitToMm(val, effUnit), 1),
        type: 'visinska-razlika', subtype: hasDec ? 'elevation_decimal' : 'linear_unitless',
        confidence: 'plan_read', explicitUnit: false,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: `Višinska kota str. ${page} (${token})`,
        selected: false, ignored: false, imported: false,
      });
    }

    // 6) Gole CAD številke brez enote (npr. "1800", "4500", "4,50")
    // Preskoči, če je cel niz samo merilo (npr. "M 1:50")
    if (scaleHint && text.replace(scaleHint.raw, '').trim() === '') continue;
    const bareRe = /(?<![A-Za-z0-9.,:+-])(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d{1,2})?)(?![A-Za-z0-9°%:.,])/g;
    while ((m = bareRe.exec(text)) !== null) {
      const s = m.index, e = m.index + m[0].length;
      if (spansOverlap(usedSpans, s, e)) continue;
      if (isFalsePositiveContext(text, s, e, m[1], false)) continue;
      const rawToken = m[1].trim();
      const hasDec = /[.,]/.test(rawToken) && !/^\d{1,3}(?:\.\d{3})+$/.test(rawToken.replace(/\s/g, ''));
      const val = parseEuNumber(rawToken, hasDec ? 'm' : defaultUnit);
      if (!Number.isFinite(val)) continue;
      // Gola cela števila: zajemimo tipične gradbene mere >= 100 in <= 100000 (npr. 150, 1200, 4500)
      // Gole decimalke (npr. 4,50): >= 0.2 in <= 200 m
      if (hasDec) {
        if (val < 0.2 || val > 200) continue;
      } else {
        if (val < 100 || val > 100000) continue;
      }
      const effUnit = hasDec ? (defaultUnit === 'cm' ? 'cm' : 'm') : defaultUnit;
      const mm = unitToMm(val, effUnit);
      if (mm < 10 || mm > 100000) continue;
      usedSpans.push({ s, e });
      const ctx = inferLabelAndType(text, s, 'dolzina');
      candidates.push({
        id: `bp-${page}-${seq++}`,
        page, rawText: rawToken, contextText: text,
        rawValue: val, value: round(val, hasDec ? 3 : 1), unit: effUnit, valueMm: round(mm, 1),
        type: ctx.type, subtype: hasDec ? 'linear_decimal' : 'linear_unitless',
        confidence: 'plan_read', explicitUnit: false,
        bbox: cl.bbox, angleDeg: cl.angleDeg,
        suggestedLabel: ctx.suggestedLabel || `Mera str. ${page} (${rawToken})`,
        selected: false, ignored: false, imported: false,
      });
    }
  }

  return {
    page,
    pageWidthPt,
    pageHeightPt,
    textCount: clusters.length,
    hasTextLayer: clusters.length > 0,
    scaleHints,
    candidates,
  };
}

export function computeTwoPointScale(p1, p2, knownMm) {
  const mm = Number(knownMm);
  if (!p1 || !p2 || !Number.isFinite(mm) || mm <= 0) return null;
  const distPt = dist(p1, p2);
  if (!Number.isFinite(distPt) || distPt < 1) return null;
  const mmPerPt = mm / distPt;
  return {
    mmPerPt,
    distPt: round(distPt, 2),
    knownMm: round(mm, 1),
    impliedScaleDenom: round(mmPerPt / PT_TO_MM, 1),
  };
}

export function measureDistanceMm(p1, p2, mmPerPt) {
  if (!p1 || !p2 || !Number.isFinite(mmPerPt) || mmPerPt <= 0) return null;
  return round(dist(p1, p2) * mmPerPt, 1);
}

// ================= INDEXEDDB SHRAMBA BINARNEGA PDF-JA =================

function openBpDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB ni na voljo'));
    const req = indexedDB.open(BP_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BP_DB_STORE)) db.createObjectStore(BP_DB_STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Napaka IndexedDB'));
  });
}

export async function savePdfBlob(id, { blob, filename, savedAt }) {
  try {
    const db = await openBpDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(BP_DB_STORE, 'readwrite');
      tx.objectStore(BP_DB_STORE).put({ id, blob, filename, savedAt: savedAt || new Date().toISOString() });
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
    });
  } catch (e) { return false; }
}

export async function loadPdfBlob(id) {
  try {
    const db = await openBpDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(BP_DB_STORE, 'readonly');
      const req = tx.objectStore(BP_DB_STORE).get(id);
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); resolve(null); };
    });
  } catch (e) { return null; }
}

// ================= NALAGANJE PDF.JS =================

let _pdfjsPromise = null;
async function getPdfjs() {
  if (!_pdfjsPromise) {
    _pdfjsPromise = import(PDFJS_MODULE_URL).then((mod) => {
      if (mod?.GlobalWorkerOptions && !mod.GlobalWorkerOptions.workerSrc) {
        mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      }
      return mod;
    }).catch((err) => {
      _pdfjsPromise = null;
      throw err;
    });
  }
  return _pdfjsPromise;
}

export async function extractDimensionsFromPdfBytes(bytes, opts = {}) {
  const {
    pdfjsModule = null,
    defaultUnit = 'mm',
    maxPages = MAX_SCAN_PAGES,
    onProgress = null,
    disableFontFace = false,
  } = opts;
  const pdfjs = pdfjsModule || await getPdfjs();
  const data = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
  const openOpts = {
    data,
    enableXfa: false,
    useSystemFonts: true,
    disableFontFace,
    ...(disableFontFace ? {} : { standardFontDataUrl: PDFJS_FONTS_URL }),
  };
  const loading = pdfjs.getDocument(openOpts);
  const pdf = await loading.promise;
  const pages = [];
  const totalToScan = Math.min(pdf.numPages, maxPages);
  try {
    for (let i = 1; i <= totalToScan; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const res = extractDimensionsFromTextItems(tc.items, {
        page: i,
        pageWidthPt: vp.width,
        pageHeightPt: vp.height,
        viewportTransform: vp.transform,
        defaultUnit,
      });
      pages.push(res);
      if (onProgress) onProgress(i, totalToScan);
    }
    return {
      pageCount: pdf.numPages,
      scannedPages: totalToScan,
      truncated: pdf.numPages > totalToScan,
      pages,
      candidates: pages.flatMap((p) => p.candidates),
      scaleHints: pages.flatMap((p) => p.scaleHints),
      hasTextLayer: pages.some((p) => p.hasTextLayer),
    };
  } finally {
    await loading.destroy();
  }
}

// ================= UPORABNIŠKI VMESNIK (pregledovalnik + oznake + kalibracija) =================

const bp = {
  docId: null,
  filename: '',
  loadingTask: null,
  pdf: null,
  pageCount: 0,
  currentPage: 1,
  pageWidthPt: 842,
  pageHeightPt: 595,
  zoom: 1,
  ox: 0,
  oy: 0,
  defaultUnit: 'mm',
  showOverlay: true,
  allPages: false,
  search: '',
  mode: 'inspect', // 'inspect' | 'calib' | 'measure'
  candidates: [],
  scaleHints: [],
  hasTextLayer: false,
  pageStats: [],
  activeCandId: null,
  hoveredCandId: null,
  // Kalibracija in merjenje na trenutni strani
  calibPts: [],      // v PDF viewport točkah (scale=1)
  scaleMmPerPt: null,
  impliedScale: null,
  measurePts: [],    // v PDF viewport točkah
  calibratedMeasures: [], // [{ id, page, p1, p2, mm, saved }]
  // Medpomnilnik izrisane strani (da je zoom/pan gladek)
  pageCanvas: null,
  renderedPage: 0,
  renderedScale: 0,
  renderTask: null,
  // Premik z miško
  panning: false,
  dragStart: null,
  dragMoved: 0,
  // Elementi DOM
  canvas: null,
  overlay: null,
  stage: null,
};

function setBpError(msg = '') {
  const box = el('bp-error');
  if (box) { box.textContent = msg; box.hidden = !msg; }
  if (msg) toast(msg);
}

function setStatusBadge(msg = '') {
  const b = el('bp-status-badge');
  if (!b) return;
  b.textContent = msg;
  b.hidden = !msg;
}

function syncToolbar() {
  const prev = el('bp-prev'), next = el('bp-next'), info = el('bp-page-info'), zi = el('bp-zoom-info');
  const sendPhoto = el('bp-send-photo');
  if (info) info.textContent = `Stran ${bp.pdf ? bp.currentPage : 0} / ${bp.pageCount}`;
  if (prev) prev.disabled = !bp.pdf || bp.currentPage <= 1;
  if (next) next.disabled = !bp.pdf || bp.currentPage >= bp.pageCount;
  if (zi) zi.textContent = `${Math.round(bp.zoom * 100)} %`;
  if (sendPhoto) sendPhoto.disabled = !bp.pdf;

  const reopen = el('bp-reopen');
  if (reopen) {
    const hasSaved = !!state.blueprintMeta?.docId && !bp.pdf;
    reopen.hidden = !hasSaved;
    if (hasSaved) reopen.textContent = `Ponovno odpri (${state.blueprintMeta.filename || 'načrt'})`;
  }

  document.querySelectorAll('.bp-mode').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bpMode === bp.mode);
  });
  if (bp.overlay) {
    bp.overlay.classList.toggle('mode-calib', bp.mode === 'calib');
    bp.overlay.classList.toggle('mode-measure', bp.mode === 'measure');
  }
}

function syncCalibUI() {
  const badge = el('bp-calib-badge');
  const info = el('bp-calib-info');
  const saveBtn = el('bp-save-calib');
  const list = el('bp-calib-list');
  const hintScale = bp.scaleHints.find((h) => h.page === bp.currentPage) || bp.scaleHints[0];

  if (badge) {
    badge.textContent = bp.scaleMmPerPt
      ? `(kalibrirano · ~1:${round(bp.impliedScale, 0)})`
      : '(ni kalibrirano)';
  }
  if (info) {
    if (bp.mode === 'calib' && bp.calibPts.length < 2) {
      info.textContent = `Kliknite točko K${bp.calibPts.length + 1} na načrtu za znano razdaljo.`;
    } else if (bp.scaleMmPerPt) {
      const cmp = hintScale ? ` · napisano merilo ${hintScale.raw} (nominalno ${round(hintScale.mmPerPt, 3)} mm/pt)` : '';
      info.textContent = `Merilo aktivno: ${round(bp.scaleMmPerPt, 4)} mm/pt (~1:${round(bp.impliedScale, 0)})${cmp}. Zdaj lahko uporabite »Meri razdaljo«.`
    } else if (hintScale) {
      info.textContent = `Zaznan napis merila ${hintScale.raw} (nominalno – ni preverjeno!). Za merjenje razdalj izvedite 2-točkovno kalibracijo.`;
    } else {
      info.textContent = 'Kliknite »Kalibriraj 2 točki« in na načrtu označite dve točki znane razdalje.';
    }
  }
  const pageMeas = bp.calibratedMeasures.filter((x) => !x.saved);
  if (saveBtn) saveBtn.disabled = pageMeas.length === 0;
  if (list) {
    list.innerHTML = bp.calibratedMeasures.map((m, idx) => `
      <div class="bp-calib-row">
        <span>#${idx + 1} (str. ${m.page}): <b>${round(m.mm, 0)} mm</b>${m.saved ? ' ✓' : ''}</span>
        <button type="button" class="mini danger" data-bp-del-cal="${esc(m.id)}" aria-label="Odstrani kalibrirano mero">×</button>
      </div>`).join('');
    list.querySelectorAll('[data-bp-del-cal]').forEach((b) => b.addEventListener('click', () => {
      bp.calibratedMeasures = bp.calibratedMeasures.filter((x) => x.id !== b.dataset.bpDelCal);
      syncCalibUI();
      drawOverlay();
    }));
  }
}

function syncMeta() {
  const meta = el('bp-doc-meta');
  if (!meta) return;
  if (!bp.pdf) {
    meta.textContent = state.blueprintMeta?.docId
      ? `Zadnji shranjen načrt v brskalniku: ${state.blueprintMeta.filename} (${state.blueprintMeta.pageCount} str.).`
      : 'Noben PDF-načrt še ni naložen.';
    return;
  }
  const ps = bp.pageStats.find((p) => p.page === bp.currentPage);
  const hint = bp.scaleHints.find((h) => h.page === bp.currentPage) || bp.scaleHints[0];
  const layerText = ps?.hasTextLayer
    ? `Vektorsko besedilo (${ps.textCount} sklopov na str. ${bp.currentPage})`
    : 'Skeniran PDF / brez besedilnega sloja – uporabite 2-točkovno kalibracijo ali Foto-kalibracijo';
  const scaleText = hint ? ` · zaznano merilo <b>${esc(hint.raw)}</b> (nominalno)` : '';
  meta.innerHTML = `<b>${esc(bp.filename)}</b> · ${bp.pageCount} str. · ${layerText}${scaleText}`;
}

function saveBlueprintMeta() {
  if (!bp.docId) return;
  state.blueprintMeta = {
    docId: bp.docId,
    filename: bp.filename,
    pageCount: bp.pageCount,
    currentPage: bp.currentPage,
    scaleMmPerPt: bp.scaleMmPerPt,
    impliedScale: bp.impliedScale,
    extractedCount: bp.candidates.length,
    savedAt: new Date().toISOString(),
  };
  commit();
}

function visibleCandidates() {
  const q = bp.search.trim().toLowerCase();
  return bp.candidates.filter((c) => {
    if (!bp.allPages && c.page !== bp.currentPage) return false;
    if (q && !`${c.rawText} ${c.suggestedLabel} ${c.value} ${c.unit} ${c.contextText}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderList() {
  const list = el('bp-list');
  const countEl = el('bp-count');
  const importBtn = el('bp-import-selected');
  if (!list) return;

  const vis = visibleCandidates();
  const selCount = bp.candidates.filter((c) => c.selected && !c.ignored).length;
  if (countEl) countEl.textContent = `(${vis.length} / ${bp.candidates.length})`;
  if (importBtn) {
    importBtn.disabled = selCount === 0;
    importBtn.textContent = selCount > 0 ? `Prenesi izbrane v meritve (${selCount})` : 'Prenesi izbrane v meritve';
  }

  if (!bp.pdf) {
    list.innerHTML = '<div class="muted" style="font-size:12px">Najprej naložite PDF-načrt.</div>';
    return;
  }
  if (!vis.length) {
    list.innerHTML = `<div class="muted" style="font-size:12px">${bp.hasTextLayer ? 'Ni zadetkov za trenutni filter / stran.' : 'Ta stran nima besedilnega sloja. Kalibrirajte merilo z dvema točkama ali pošljite stran v Foto-kalibracijo.'}</div>`;
    return;
  }

  list.innerHTML = vis.map((c) => {
    const cls = [
      'bp-item',
      c.id === bp.activeCandId ? 'active' : '',
      c.imported ? 'imported' : '',
      c.ignored ? 'ignored' : '',
    ].filter(Boolean).join(' ');
    const mmTxt = c.valueMm != null ? ` (${round(c.valueMm, 0)} mm)` : '';
    const unitBadge = c.explicitUnit ? '' : ' <span class="muted" title="Številka brez enote – uporabi privzeto enoto">*</span>';
    return `<div class="${cls}" role="listitem" data-bp-id="${esc(c.id)}">
      <div class="bp-item-top">
        <input type="checkbox" data-bp-chk="${esc(c.id)}" ${c.selected ? 'checked' : ''} ${c.ignored ? 'disabled' : ''} aria-label="Izberi mero ${esc(c.rawText)}">
        <span class="bp-item-val grow">${esc(c.value)} ${esc(c.unit)}${mmTxt}${unitBadge}</span>
        <span class="badge plan" title="Prebrano iz PDF besedila">str. ${c.page}</span>
        <button type="button" class="mini" data-bp-ign="${esc(c.id)}" title="${c.ignored ? 'Prikaži mero' : 'Prezri mero'}" aria-label="${c.ignored ? 'Prikaži mero' : 'Prezri mero'}">${c.ignored ? '↺' : '×'}</button>
      </div>
      <div class="bp-item-raw">Izpis v PDF: »${esc(c.rawText)}«${c.imported ? ' · <b>preneseno</b>' : ''}</div>
      <div class="bp-item-edit">
        <input type="text" data-bp-lbl="${esc(c.id)}" value="${esc(c.suggestedLabel)}" aria-label="Oznaka mere">
        <input type="text" data-bp-val="${esc(c.id)}" value="${esc(c.value)}" aria-label="Vrednost mere (${esc(c.unit)})">
      </div>
    </div>`;
  }).join('');

  list.querySelectorAll('.bp-item').forEach((row) => {
    row.addEventListener('click', (ev) => {
      if (ev.target.closest('input, button')) return;
      const id = row.dataset.bpId;
      focusCandidate(id);
    });
  });
  list.querySelectorAll('[data-bp-chk]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const c = bp.candidates.find((x) => x.id === chk.dataset.bpChk);
      if (c) { c.selected = chk.checked; renderList(); drawOverlay(); }
    });
  });
  list.querySelectorAll('[data-bp-ign]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = bp.candidates.find((x) => x.id === btn.dataset.bpIgn);
      if (c) {
        c.ignored = !c.ignored;
        if (c.ignored) c.selected = false;
        renderList();
        drawOverlay();
      }
    });
  });
  list.querySelectorAll('[data-bp-lbl]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const c = bp.candidates.find((x) => x.id === inp.dataset.bpLbl);
      if (c) c.suggestedLabel = inp.value;
    });
  });
  list.querySelectorAll('[data-bp-val]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const c = bp.candidates.find((x) => x.id === inp.dataset.bpVal);
      if (!c) return;
      const n = parseEuNumber(inp.value, c.unit);
      if (!Number.isFinite(n) || (c.type !== 'visinska-razlika' && n <= 0)) {
        toast('Neveljavna vrednost mere.');
        inp.value = String(c.value);
        return;
      }
      c.value = n;
      c.valueMm = ['mm', 'cm', 'm'].includes(c.unit) ? round(unitToMm(n, c.unit), 1) : null;
      c.selected = true;
      renderList();
      drawOverlay();
    });
  });
}

async function focusCandidate(id) {
  const c = bp.candidates.find((x) => x.id === id);
  if (!c) return;
  bp.activeCandId = c.id;
  if (c.page !== bp.currentPage) {
    await goToPage(c.page);
  }
  // Centriraj pogled na bbox, če ni viden
  if (bp.stage) {
    const sw = bp.stage.clientWidth || 600;
    const sh = bp.stage.clientHeight || 480;
    const cx = (c.bbox.x + c.bbox.w / 2) * bp.zoom + bp.ox;
    const cy = (c.bbox.y + c.bbox.h / 2) * bp.zoom + bp.oy;
    if (cx < 30 || cx > sw - 30 || cy < 30 || cy > sh - 30) {
      bp.ox = sw / 2 - (c.bbox.x + c.bbox.w / 2) * bp.zoom;
      bp.oy = sh / 2 - (c.bbox.y + c.bbox.h / 2) * bp.zoom;
      drawCanvas();
    }
  }
  renderList();
  drawOverlay();
  const row = el('bp-list')?.querySelector(`[data-bp-id="${CSS.escape(c.id)}"]`);
  row?.scrollIntoView?.({ block: 'nearest' });
}

function resizeCanvases() {
  if (!bp.stage || !bp.canvas || !bp.overlay) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(bp.stage.clientWidth));
  const h = Math.max(1, Math.round(bp.stage.clientHeight));
  if (bp.canvas.width !== Math.round(w * dpr) || bp.canvas.height !== Math.round(h * dpr)) {
    bp.canvas.width = Math.round(w * dpr);
    bp.canvas.height = Math.round(h * dpr);
    bp.overlay.width = Math.round(w * dpr);
    bp.overlay.height = Math.round(h * dpr);
  }
}

function fitPage() {
  if (!bp.stage || !bp.pdf) return;
  resizeCanvases();
  const sw = bp.stage.clientWidth || 640;
  const sh = bp.stage.clientHeight || 480;
  const s = Math.min((sw - 32) / bp.pageWidthPt, (sh - 32) / bp.pageHeightPt);
  bp.zoom = Math.max(0.15, Math.min(4, s));
  bp.ox = (sw - bp.pageWidthPt * bp.zoom) / 2;
  bp.oy = (sh - bp.pageHeightPt * bp.zoom) / 2;
  syncToolbar();
}

function screenToPage(x, y) {
  return { x: (x - bp.ox) / bp.zoom, y: (y - bp.oy) / bp.zoom };
}

function pageToScreen(x, y) {
  return { x: x * bp.zoom + bp.ox, y: y * bp.zoom + bp.oy };
}

let _zoomRenderTimer = null;
function scheduleRasterRefresh() {
  if (_zoomRenderTimer) clearTimeout(_zoomRenderTimer);
  _zoomRenderTimer = setTimeout(() => {
    if (!bp.pdf) return;
    const dpr = window.devicePixelRatio || 1;
    const want = Math.min(3, Math.max(0.75, bp.zoom * dpr));
    if (bp.renderedPage !== bp.currentPage || Math.abs(bp.renderedScale - want) / (bp.renderedScale || 1) > 0.18) {
      renderCurrentPageRaster();
    }
  }, 160);
}

async function renderCurrentPageRaster() {
  if (!bp.pdf) return;
  if (bp.renderTask) {
    try { bp.renderTask.cancel(); } catch (e) { /* tiho */ }
    bp.renderTask = null;
  }
  const pageNum = bp.currentPage;
  const page = await bp.pdf.getPage(pageNum);
  const vp1 = page.getViewport({ scale: 1 });
  bp.pageWidthPt = vp1.width;
  bp.pageHeightPt = vp1.height;

  const dpr = window.devicePixelRatio || 1;
  const rawScale = Math.max(0.75, Math.min(3, bp.zoom * dpr));
  const maxDim = 3200;
  const capScale = Math.min(rawScale, maxDim / Math.max(vp1.width, vp1.height));
  const vp = page.getViewport({ scale: capScale });

  const off = document.createElement('canvas');
  off.width = Math.max(1, Math.floor(vp.width));
  off.height = Math.max(1, Math.floor(vp.height));
  const ctx = off.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, off.width, off.height);

  const task = page.render({ canvasContext: ctx, canvas: off, viewport: vp });
  bp.renderTask = task;
  try {
    await task.promise;
    if (bp.currentPage !== pageNum) return;
    bp.pageCanvas = off;
    bp.renderedPage = pageNum;
    bp.renderedScale = capScale;
    bp.renderTask = null;
    drawCanvas();
    drawOverlay();
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') {
      setBpError(`Napaka pri izrisu strani ${pageNum}: ${err?.message || err}`);
    }
  }
}

function drawCanvas() {
  if (!bp.canvas) return;
  resizeCanvases();
  const dpr = window.devicePixelRatio || 1;
  const g = bp.canvas.getContext('2d');
  const w = bp.canvas.clientWidth;
  const h = bp.canvas.clientHeight;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#1e242c';
  g.fillRect(0, 0, w, h);
  if (!bp.pdf) return;

  const pw = bp.pageWidthPt * bp.zoom;
  const ph = bp.pageHeightPt * bp.zoom;
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.fillRect(bp.ox + 4, bp.oy + 6, pw, ph);
  g.fillStyle = '#ffffff';
  g.fillRect(bp.ox, bp.oy, pw, ph);
  if (bp.pageCanvas && bp.renderedPage === bp.currentPage) {
    g.drawImage(bp.pageCanvas, bp.ox, bp.oy, pw, ph);
  }
}

function drawOverlay() {
  if (!bp.overlay) return;
  resizeCanvases();
  const dpr = window.devicePixelRatio || 1;
  const g = bp.overlay.getContext('2d');
  const w = bp.overlay.clientWidth;
  const h = bp.overlay.clientHeight;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!bp.pdf) return;

  // 1) Označeni okvirji (bbox) prebranih mer
  if (bp.showOverlay) {
    for (const c of bp.candidates) {
      if (c.page !== bp.currentPage || c.ignored) continue;
      const p = pageToScreen(c.bbox.x, c.bbox.y);
      const bw = Math.max(c.bbox.w * bp.zoom, 6);
      const bh = Math.max(c.bbox.h * bp.zoom, 6);
      const isAct = c.id === bp.activeCandId;
      const isHov = c.id === bp.hoveredCandId;
      let fill = 'rgba(37, 99, 235, 0.14)';
      let stroke = 'rgba(37, 99, 235, 0.65)';
      if (c.imported) { fill = 'rgba(22, 163, 74, 0.18)'; stroke = '#16a34a'; }
      else if (c.selected) { fill = 'rgba(245, 158, 11, 0.24)'; stroke = '#d97706'; }
      if (isAct || isHov) { fill = 'rgba(37, 99, 235, 0.28)'; stroke = '#1d4ed8'; }

      g.fillStyle = fill;
      g.strokeStyle = stroke;
      g.lineWidth = isAct ? 2.5 : isHov ? 2 : 1.25;
      g.fillRect(p.x - 2, p.y - 2, bw + 4, bh + 4);
      g.strokeRect(p.x - 2, p.y - 2, bw + 4, bh + 4);
    }
  }

  // 2) Kalibracijski točki K1–K2
  if (bp.calibPts.length) {
    const pts = bp.calibPts.map((pt) => pageToScreen(pt.x, pt.y));
    if (pts.length === 2) {
      g.strokeStyle = '#ef4444';
      g.lineWidth = 2;
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(pts[0].x, pts[0].y);
      g.lineTo(pts[1].x, pts[1].y);
      g.stroke();
      g.setLineDash([]);
    }
    pts.forEach((s, i) => {
      g.fillStyle = '#ef4444';
      g.beginPath(); g.arc(s.x, s.y, 5, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#991b1b';
      g.font = 'bold 12px sans-serif';
      g.fillText(`K${i + 1}`, s.x + 8, s.y - 6);
    });
  }

  // 3) Kalibrirane izmerjene razdalje na tej strani
  for (const cm of bp.calibratedMeasures) {
    if (cm.page !== bp.currentPage) continue;
    const s1 = pageToScreen(cm.p1.x, cm.p1.y);
    const s2 = pageToScreen(cm.p2.x, cm.p2.y);
    g.strokeStyle = '#0f766e';
    g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(s1.x, s1.y); g.lineTo(s2.x, s2.y); g.stroke();
    [s1, s2].forEach((s) => {
      g.fillStyle = '#0f766e';
      g.beginPath(); g.arc(s.x, s.y, 4, 0, Math.PI * 2); g.fill();
    });
    const mx = (s1.x + s2.x) / 2, my = (s1.y + s2.y) / 2;
    const lbl = `${round(cm.mm, 0)} mm`;
    g.font = 'bold 12px sans-serif';
    const tw = g.measureText(lbl).width + 8;
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.fillRect(mx - tw / 2, my - 18, tw, 17);
    g.fillStyle = '#0f766e';
    g.fillText(lbl, mx - tw / 2 + 4, my - 5);
  }

  // Aktivna prva merilna točka
  if (bp.measurePts.length === 1) {
    const s = pageToScreen(bp.measurePts[0].x, bp.measurePts[0].y);
    g.fillStyle = '#0f766e';
    g.beginPath(); g.arc(s.x, s.y, 5, 0, Math.PI * 2); g.fill();
  }
}

async function goToPage(num) {
  if (!bp.pdf) return;
  const clamped = Math.max(1, Math.min(bp.pageCount, num));
  bp.currentPage = clamped;
  bp.calibPts = [];
  bp.measurePts = [];
  const page = await bp.pdf.getPage(clamped);
  const vp = page.getViewport({ scale: 1 });
  bp.pageWidthPt = vp.width;
  bp.pageHeightPt = vp.height;
  fitPage();
  syncMeta();
  syncCalibUI();
  renderList();
  drawCanvas();
  drawOverlay();
  await renderCurrentPageRaster();
  saveBlueprintMeta();
}

async function openPdfBytes(bytes, filename, { docId = null, persist = true } = {}) {
  setBpError('');
  if (!isPdfMagic(bytes)) {
    setBpError('Datoteka ni veljaven PDF dokument (manjka podpis %PDF-).');
    return;
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    setBpError('PDF je prevelik. Največja dovoljena velikost je 50 MB.');
    return;
  }
  setStatusBadge('Nalagam PDF.js in berem strani …');
  try {
    const pdfjs = await getPdfjs();
    if (bp.loadingTask) {
      try { await bp.loadingTask.destroy(); } catch (e) { /* tiho */ }
      bp.loadingTask = null;
      bp.pdf = null;
    }

    const loadingTask = pdfjs.getDocument({
      data: bytes.slice(),
      enableXfa: false,
      useSystemFonts: true,
      standardFontDataUrl: PDFJS_FONTS_URL,
    });
    const pdf = await loadingTask.promise;

    bp.loadingTask = loadingTask;
    bp.pdf = pdf;
    bp.docId = docId || uid('bp');
    bp.filename = filename || 'načrt.pdf';
    bp.pageCount = pdf.numPages;
    bp.currentPage = 1;
    bp.calibPts = [];
    bp.measurePts = [];
    bp.calibratedMeasures = [];
    bp.scaleMmPerPt = null;
    bp.impliedScale = null;
    bp.activeCandId = null;
    bp.hoveredCandId = null;
    bp.candidates = [];
    bp.scaleHints = [];
    bp.pageStats = [];

    const totalScan = Math.min(pdf.numPages, MAX_SCAN_PAGES);
    for (let i = 1; i <= totalScan; i++) {
      setStatusBadge(`Berem besedilo načrta (${i} / ${totalScan}) …`);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const extracted = extractDimensionsFromTextItems(tc.items, {
        page: i,
        pageWidthPt: vp.width,
        pageHeightPt: vp.height,
        viewportTransform: vp.transform,
        defaultUnit: bp.defaultUnit,
      });
      bp.pageStats.push({ page: i, hasTextLayer: extracted.hasTextLayer, textCount: extracted.textCount });
      bp.candidates.push(...extracted.candidates);
      bp.scaleHints.push(...extracted.scaleHints);
    }
    bp.hasTextLayer = bp.pageStats.some((p) => p.hasTextLayer);

    if (persist) {
      await savePdfBlob(bp.docId, {
        blob: new Blob([bytes], { type: 'application/pdf' }),
        filename: bp.filename,
        savedAt: new Date().toISOString(),
      });
    }

    const empty = el('bp-empty');
    if (empty) empty.hidden = true;
    await goToPage(1);
    setStatusBadge(
      bp.hasTextLayer
        ? `Najdenih ${bp.candidates.length} kandidatov · ni terensko potrjeno`
        : 'Skeniran PDF brez besedila – uporabite kalibracijo',
    );
    if (pdf.numPages > totalScan) {
      toast(`PDF ima ${pdf.numPages} strani; pregledanih prvih ${totalScan} strani.`);
    } else {
      toast(`PDF naložen: ${bp.filename} (${bp.pageCount} str., ${bp.candidates.length} najdenih mer).`);
    }
  } catch (err) {
    setStatusBadge('');
    setBpError(`PDF-ja ni bilo mogoče odpreti: ${err?.message || err}`);
  }
}

async function handlePdfFile(file) {
  if (!file) return;
  const okType = !file.type || file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!okType) {
    setBpError('Izberite datoteko PDF (.pdf).');
    return;
  }
  if (file.size > MAX_PDF_BYTES) {
    setBpError('PDF je prevelik. Največja dovoljena velikost je 50 MB.');
    return;
  }
  try {
    const ab = await file.arrayBuffer();
    await openPdfBytes(new Uint8Array(ab), file.name);
  } catch (err) {
    setBpError(`Napaka pri branju datoteke: ${err?.message || err}`);
  }
}

async function reopenSavedPdf() {
  const meta = state.blueprintMeta;
  if (!meta?.docId) return;
  const rec = await loadPdfBlob(meta.docId);
  if (!rec?.blob) {
    setBpError('Shranjen PDF v tem brskalniku ni več na voljo – naložite ga znova.');
    return;
  }
  const ab = await rec.blob.arrayBuffer();
  await openPdfBytes(new Uint8Array(ab), rec.filename || meta.filename || 'načrt.pdf', { docId: meta.docId, persist: false });
}

function hitTestCandidate(pagePt, cycleFromId = null) {
  const matches = bp.candidates.filter((c) => {
    if (c.page !== bp.currentPage || c.ignored) return false;
    const pad = 4 / bp.zoom;
    return pagePt.x >= c.bbox.x - pad && pagePt.x <= c.bbox.x + c.bbox.w + pad
      && pagePt.y >= c.bbox.y - pad && pagePt.y <= c.bbox.y + c.bbox.h + pad;
  });
  if (!matches.length) return null;
  matches.sort((a, b) => (a.bbox.w * a.bbox.h) - (b.bbox.w * b.bbox.h));
  if (cycleFromId && matches.length > 1) {
    const idx = matches.findIndex((c) => c.id === cycleFromId);
    if (idx >= 0) return matches[(idx + 1) % matches.length];
  }
  return matches[0];
}

function finishCalibIfReady() {
  if (bp.calibPts.length < 2) return;
  const raw = (el('bp-calib-known')?.value || '').trim();
  const knownMm = parseEuNumber(raw, 'mm');
  const res = computeTwoPointScale(bp.calibPts[0], bp.calibPts[1], knownMm);
  if (!res) {
    el('bp-calib-box')?.setAttribute('open', '');
    el('bp-calib-known')?.focus();
    toast('Vnesite znano razdaljo med K1 in K2 (v mm), nato kliknite drugo točko ali ponovite.');
    return;
  }
  bp.scaleMmPerPt = res.mmPerPt;
  bp.impliedScale = res.impliedScaleDenom;
  bp.mode = 'measure';
  saveBlueprintMeta();
  syncToolbar();
  syncCalibUI();
  drawOverlay();
  toast(`Kalibracija uspešna: ${round(res.mmPerPt, 4)} mm/pt (~1:${round(res.impliedScaleDenom, 0)}). Zdaj klikajte merilne točke.`);
}

async function sendPageToPhotoCalibration() {
  if (!bp.pdf) return;
  try {
    setStatusBadge('Pripravljam stran za Foto-kalibracijo …');
    const page = await bp.pdf.getPage(bp.currentPage);
    const vp1 = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.2, 1800 / Math.max(vp1.width, vp1.height));
    const vp = page.getViewport({ scale: targetScale });
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.floor(vp.width));
    off.height = Math.max(1, Math.floor(vp.height));
    const ctx = off.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, off.width, off.height);
    await page.render({ canvasContext: ctx, canvas: off, viewport: vp }).promise;
    const dataUrl = off.toDataURL('image/png');
    await loadImageIntoPhoto(dataUrl, {
      source: 'pdf',
      docId: bp.docId,
      filename: bp.filename,
      page: bp.currentPage,
    });
    setStatusBadge(`Stran ${bp.currentPage} poslana v Foto-kalibracijo`);
    document.querySelector('.msub[data-m="photo"]')?.click();
    toast(`Stran ${bp.currentPage} je prenesena v Foto-kalibracijo (vir: PDF načrt).`);
  } catch (err) {
    setBpError(`Prenos strani v Foto-kalibracijo ni uspel: ${err?.message || err}`);
  }
}

function importSelectedCandidates() {
  const chosen = bp.candidates.filter((c) => c.selected && !c.ignored);
  if (!chosen.length) { toast('Izberite vsaj eno mero z načrta.'); return; }
  for (const c of chosen) {
    addMeasurement({
      name: (c.suggestedLabel || `PDF str. ${c.page}`).trim(),
      type: c.type || 'dolzina',
      value: round(c.value, c.unit === 'm' ? 3 : 2),
      unit: c.unit,
      source: 'pdf',
      confidence: 'plan_read',
      note: `PDF ${bp.filename}, str. ${c.page} (izpis: »${c.rawText}«) – ni terensko potrjeno`,
      meta: {
        docId: bp.docId,
        filename: bp.filename,
        page: c.page,
        bbox: { ...c.bbox },
        rawText: c.rawText,
        scaleMmPerPt: bp.scaleMmPerPt,
        verified: false,
      },
    });
    c.imported = true;
    c.selected = false;
  }
  renderMeasTable();
  renderList();
  drawOverlay();
  toast(`Prenesenih ${chosen.length} mer kot »prebrano iz načrta« (izključene iz razreza do terenske potrditve).`);
}

function saveCalibratedMeasurements() {
  const unsaved = bp.calibratedMeasures.filter((x) => !x.saved);
  if (!unsaved.length) return;
  for (let i = 0; i < unsaved.length; i++) {
    const cm = unsaved[i];
    addMeasurement({
      name: `PDF kalibr. mera str. ${cm.page} #${i + 1}`,
      type: 'dolzina',
      value: round(cm.mm / 1000, 4),
      unit: 'm',
      source: 'pdf',
      confidence: 'plan_calibrated',
      note: `2-točkovna kalibracija PDF (${bp.filename}, str. ${cm.page}, ~1:${round(bp.impliedScale, 0)}) – ni terensko potrjeno`,
      meta: {
        docId: bp.docId,
        filename: bp.filename,
        page: cm.page,
        p1: cm.p1,
        p2: cm.p2,
        scaleMmPerPt: bp.scaleMmPerPt,
        verified: false,
      },
    });
    cm.saved = true;
  }
  renderMeasTable();
  syncCalibUI();
  toast(`Shranjenih ${unsaved.length} kalibriranih mer iz PDF-načrta.`);
}

export function initBlueprint() {
  bp.canvas = el('bp-canvas');
  bp.overlay = el('bp-overlay');
  bp.stage = el('bp-stage');
  if (!bp.canvas || !bp.overlay || !bp.stage) return;

  el('bp-file')?.addEventListener('change', (ev) => {
    handlePdfFile(ev.target.files?.[0]);
    ev.target.value = '';
  });
  el('bp-reopen')?.addEventListener('click', reopenSavedPdf);

  // Povleci in spusti PDF
  bp.stage.addEventListener('dragover', (ev) => { ev.preventDefault(); bp.stage.classList.add('drag-over'); });
  bp.stage.addEventListener('dragleave', (ev) => { if (!bp.stage.contains(ev.relatedTarget)) bp.stage.classList.remove('drag-over'); });
  bp.stage.addEventListener('drop', (ev) => {
    ev.preventDefault();
    bp.stage.classList.remove('drag-over');
    handlePdfFile(ev.dataTransfer?.files?.[0]);
  });

  // Navigacija po straneh in povečava
  el('bp-prev')?.addEventListener('click', () => goToPage(bp.currentPage - 1));
  el('bp-next')?.addEventListener('click', () => goToPage(bp.currentPage + 1));
  const zoomAtCenter = (factor) => {
    if (!bp.pdf) return;
    const sw = bp.stage.clientWidth / 2;
    const sh = bp.stage.clientHeight / 2;
    const pt = screenToPage(sw, sh);
    bp.zoom = Math.max(0.15, Math.min(5, bp.zoom * factor));
    bp.ox = sw - pt.x * bp.zoom;
    bp.oy = sh - pt.y * bp.zoom;
    syncToolbar();
    drawCanvas();
    drawOverlay();
    scheduleRasterRefresh();
  };
  el('bp-zoom-in')?.addEventListener('click', () => zoomAtCenter(1.25));
  el('bp-zoom-out')?.addEventListener('click', () => zoomAtCenter(0.8));
  el('bp-fit')?.addEventListener('click', () => { fitPage(); drawCanvas(); drawOverlay(); scheduleRasterRefresh(); });

  el('bp-show-overlay')?.addEventListener('change', (ev) => { bp.showOverlay = !!ev.target.checked; drawOverlay(); });
  el('bp-all-pages')?.addEventListener('change', (ev) => { bp.allPages = !!ev.target.checked; renderList(); });
  el('bp-search')?.addEventListener('input', (ev) => { bp.search = ev.target.value || ''; renderList(); });
  el('bp-default-unit')?.addEventListener('change', (ev) => {
    bp.defaultUnit = ev.target.value;
    bp.candidates = bp.candidates.map((c) => recalcCandidateUnit(c, bp.defaultUnit));
    renderList();
  });

  el('bp-select-all')?.addEventListener('click', () => {
    for (const c of visibleCandidates()) if (!c.ignored) c.selected = true;
    renderList(); drawOverlay();
  });
  el('bp-select-none')?.addEventListener('click', () => {
    for (const c of bp.candidates) c.selected = false;
    renderList(); drawOverlay();
  });
  el('bp-import-selected')?.addEventListener('click', importSelectedCandidates);
  el('bp-send-photo')?.addEventListener('click', sendPageToPhotoCalibration);
  el('bp-save-calib')?.addEventListener('click', saveCalibratedMeasurements);
  el('bp-calib-clear')?.addEventListener('click', () => {
    bp.calibPts = [];
    bp.measurePts = [];
    bp.scaleMmPerPt = null;
    bp.impliedScale = null;
    bp.calibratedMeasures = [];
    bp.mode = 'inspect';
    syncToolbar();
    syncCalibUI();
    drawOverlay();
  });
  el('bp-calib-known')?.addEventListener('change', () => {
    if (bp.calibPts.length === 2 && !bp.scaleMmPerPt) finishCalibIfReady();
  });

  document.querySelectorAll('.bp-mode').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.bpMode;
      if (m === 'measure' && !bp.scaleMmPerPt) {
        el('bp-calib-box')?.setAttribute('open', '');
        toast('Najprej opravite 2-točkovno kalibracijo merila.');
        bp.mode = 'calib';
      } else {
        bp.mode = m;
      }
      if (bp.mode === 'calib') {
        el('bp-calib-box')?.setAttribute('open', '');
        bp.calibPts = [];
      }
      bp.measurePts = [];
      syncToolbar();
      syncCalibUI();
      drawOverlay();
    });
  });

  // Miška / dotik na pregledovalniku
  bp.overlay.addEventListener('pointerdown', (ev) => {
    if (!bp.pdf) return;
    bp.dragStart = { x: ev.clientX, y: ev.clientY, ox: bp.ox, oy: bp.oy };
    bp.dragMoved = 0;
    if (bp.mode === 'inspect' || ev.button === 1 || ev.button === 2) {
      bp.panning = true;
      bp.overlay.classList.add('panning');
      bp.overlay.setPointerCapture?.(ev.pointerId);
    }
  });
  bp.overlay.addEventListener('pointermove', (ev) => {
    if (!bp.pdf) return;
    const r = bp.overlay.getBoundingClientRect();
    if (bp.panning && bp.dragStart) {
      const dx = ev.clientX - bp.dragStart.x;
      const dy = ev.clientY - bp.dragStart.y;
      bp.dragMoved = Math.hypot(dx, dy);
      bp.ox = bp.dragStart.ox + dx;
      bp.oy = bp.dragStart.oy + dy;
      drawCanvas();
      drawOverlay();
      return;
    }
    const pt = screenToPage(ev.clientX - r.left, ev.clientY - r.top);
    const hit = bp.showOverlay ? hitTestCandidate(pt) : null;
    const nextHover = hit ? hit.id : null;
    if (nextHover !== bp.hoveredCandId) {
      bp.hoveredCandId = nextHover;
      drawOverlay();
    }
  });
  bp.overlay.addEventListener('pointerup', (ev) => {
    if (!bp.pdf) return;
    const moved = bp.dragMoved;
    if (bp.panning) {
      bp.panning = false;
      bp.overlay.classList.remove('panning');
      bp.overlay.releasePointerCapture?.(ev.pointerId);
    }
    if (moved > 6) return;
    const r = bp.overlay.getBoundingClientRect();
    const pt = screenToPage(ev.clientX - r.left, ev.clientY - r.top);

    if (bp.mode === 'calib') {
      if (bp.calibPts.length >= 2) bp.calibPts = [];
      bp.calibPts.push(pt);
      syncCalibUI();
      drawOverlay();
      if (bp.calibPts.length === 2) finishCalibIfReady();
    } else if (bp.mode === 'measure' && bp.scaleMmPerPt) {
      bp.measurePts.push(pt);
      if (bp.measurePts.length === 2) {
        const mm = measureDistanceMm(bp.measurePts[0], bp.measurePts[1], bp.scaleMmPerPt);
        if (mm != null && mm > 0) {
          bp.calibratedMeasures.push({ id: uid('bcm'), page: bp.currentPage, p1: bp.measurePts[0], p2: bp.measurePts[1], mm, saved: false });
          toast(`Izmerjeno na načrtu: ${round(mm, 0)} mm (shranite z gumbom »Shrani izmerjene razdalje«).`);
        }
        bp.measurePts = [];
      }
      syncCalibUI();
      drawOverlay();
    } else if (bp.showOverlay) {
      const hit = hitTestCandidate(pt, bp.activeCandId);
      if (hit) focusCandidate(hit.id);
    }
  });
  bp.overlay.addEventListener('wheel', (ev) => {
    if (!bp.pdf) return;
    ev.preventDefault();
    const r = bp.overlay.getBoundingClientRect();
    const sx = ev.clientX - r.left;
    const sy = ev.clientY - r.top;
    const pt = screenToPage(sx, sy);
    const f = Math.exp(-ev.deltaY * 0.0012);
    bp.zoom = Math.max(0.15, Math.min(5, bp.zoom * f));
    bp.ox = sx - pt.x * bp.zoom;
    bp.oy = sy - pt.y * bp.zoom;
    syncToolbar();
    drawCanvas();
    drawOverlay();
    scheduleRasterRefresh();
  }, { passive: false });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (!bp.pdf) return;
      drawCanvas();
      drawOverlay();
    }).observe(bp.stage);
  }
  document.addEventListener('click', (ev) => {
    if (ev.target?.closest?.('[data-m]')?.dataset?.m === 'pdf') {
      requestAnimationFrame(() => {
        syncToolbar();
        syncMeta();
        if (bp.pdf) { fitPage(); drawCanvas(); drawOverlay(); scheduleRasterRefresh(); }
      });
    }
  }, true);

  syncToolbar();
  syncMeta();
  syncCalibUI();
  renderList();
}
