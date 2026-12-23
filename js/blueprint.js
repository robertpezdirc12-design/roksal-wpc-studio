// PDF načrt (faza 1): 100 % lokalni pregledovalnik in bralnik mer brez AI.
// PDF.js (Apache-2.0) se naloži izključno na zahtevo ob odpiranju PDF-ja.
// Izvirne binarne datoteke PDF se shranjujejo v IndexedDB (ne v state / localStorage).
import { round, dist, uid } from './geometry.js';
import { state, addMeasurement, commit, pushUndo } from './state.js';
import { toast, renderMeasTable } from './measure.js';
import { loadImageIntoPhoto } from './photo.js';
import { canUseAiCall, recordAiCall } from './settings.js';
import { GEN_FORMS, applyParamsToForm } from './formmap.js';
import { setBlueprintUnderlay, fitView } from './editor.js';

export const MAX_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_SCAN_PAGES = 50;
export const PT_TO_MM = 25.4 / 72;

// Faza 2: AI Vision ROI izrez (meja pod strežniško omejitvijo 420.000 znakov v api/ai/chat.js)
export const MAX_ROI_DATA_URL_CHARS = 390000;
export const MAX_ROI_DIM = 1280;
export const ALLOWED_ROI_UNITS = ['mm', 'cm', 'm', '°', '%'];
export const ALLOWED_ROI_TYPES = ['dolzina', 'visina', 'sirina', 'globina', 'razdalja', 'diagonala', 'kot', 'naklon', 'visinska-razlika', 'drugo'];
export const ROI_VISION_MODELS = [
  { provider: 'munito', model: 'deepseek-ai/deepseek-v4.1-flash-1214', label: 'DeepSeek-V4.1-Flash-1214 (EU)' },
  { provider: 'bytez', model: 'Qwen/Qwen2.5-VL-7B-Instruct', label: 'Qwen2.5-VL-7B' },
  { provider: 'crow', model: 'nemotron-3.5-super-vl:free', label: 'Nemotron-3.5-VL' },
];
const ROI_INSTALL_KEY = 'roksal-install-id';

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

// ================= FAZA 2: AI VISION ROI SHEMA, NORMALIZACIJA IN NAVZKRIŽNO PREVERJANJE =================

export function extractBlueprintJson(text) {
  if (!text) return null;
  if (typeof text === 'object') return text;
  const cleaned = String(text).replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch (e) { /* nadaljuj z iskanjem uravnoteženega objekta */ }
  const start = cleaned.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, escape = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\' && inStr) { escape = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(cleaned.slice(start, i + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

export function normalizeRoiBox(p1, p2, pageWidthPt, pageHeightPt, minSizePt = 12) {
  if (!p1 || !p2) return null;
  const maxW = Math.max(1, Number(pageWidthPt) || 1);
  const maxH = Math.max(1, Number(pageHeightPt) || 1);
  const x1 = Math.max(0, Math.min(maxW, Number(p1.x)));
  const y1 = Math.max(0, Math.min(maxH, Number(p1.y)));
  const x2 = Math.max(0, Math.min(maxW, Number(p2.x)));
  const y2 = Math.max(0, Math.min(maxH, Number(p2.y)));
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < minSizePt || h < minSizePt) return null;
  return { x: round(x, 2), y: round(y, 2), w: round(w, 2), h: round(h, 2) };
}

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function normalizeRoiUnit(rawUnit, type) {
  const u = String(rawUnit || '').trim().toLowerCase();
  if (u === 'mm' || u === 'milimetri' || u === 'milimeter') return 'mm';
  if (u === 'cm' || u === 'centimetri' || u === 'centimeter') return 'cm';
  if (u === 'm' || u === 'metri' || u === 'meter') return 'm';
  if (u === '°' || u === 'deg' || u === 'stopinj' || u === 'stopinje' || type === 'kot') return '°';
  if (u === '%' || u === 'pct' || type === 'naklon') return '%';
  return null;
}

function crossCheckAgainstPlan(cand, existingCandidates, page, roiBbox) {
  const planPool = (existingCandidates || []).filter((p) => (
    p && p.page === page && p.origin !== 'ai_roi' && !p.ignored && (!roiBbox || boxesOverlap(p.bbox, roiBbox))
  ));
  if (!planPool.length) return { status: 'new', matchedPlanId: null, planValueMm: null };
  // Najprej preveri ujemanje znotraj ±2 % ali ±5 mm
  for (const p of planPool) {
    if (cand.valueMm != null && p.valueMm != null) {
      const tol = Math.max(5, Math.abs(p.valueMm) * 0.02);
      if (Math.abs(cand.valueMm - p.valueMm) <= tol) {
        return { status: 'match', matchedPlanId: p.id, planValueMm: p.valueMm };
      }
    } else if (cand.unit === p.unit && Math.abs(cand.value - p.value) <= 0.5) {
      return { status: 'match', matchedPlanId: p.id, planValueMm: p.valueMm };
    }
  }
  // Če obstaja vektorski napis istega tipa z drugačno vrednostjo, označi kot možno neskladje
  const sameType = planPool.find((p) => p.type === cand.type && p.valueMm != null && cand.valueMm != null);
  if (sameType) {
    return { status: 'conflict', matchedPlanId: sameType.id, planValueMm: sameType.valueMm };
  }
  return { status: 'new', matchedPlanId: null, planValueMm: null };
}

export function parseBlueprintRoiResponse(rawTextOrObj, opts = {}) {
  const {
    page = 1,
    roiBbox = { x: 0, y: 0, w: 100, h: 100 },
    model = '',
    existingCandidates = [],
  } = opts;

  const parsed = extractBlueprintJson(rawTextOrObj);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, scale: null, candidates: [], unreadable: [], notes: '', rejected: [], error: 'Odgovor AI ni veljaven JSON objekt.' };
  }
  const dims = Array.isArray(parsed.dimensions) ? parsed.dimensions : [];
  const candidates = [];
  const rejected = [];
  let seq = 1;

  for (const d of dims.slice(0, 60)) {
    if (!d || typeof d !== 'object') { rejected.push({ reason: 'ni objekt', item: d }); continue; }
    const rawType = String(d.type || 'dolzina').trim().toLowerCase();
    const type = ALLOWED_ROI_TYPES.includes(rawType) ? rawType : 'drugo';
    const unit = normalizeRoiUnit(d.unit, type);
    if (!unit || !ALLOWED_ROI_UNITS.includes(unit)) {
      rejected.push({ reason: 'nedovoljena enota', item: d });
      continue;
    }
    const rawVal = typeof d.value === 'number' ? d.value : parseEuNumber(String(d.value ?? ''), unit);
    if (!Number.isFinite(rawVal)) { rejected.push({ reason: 'ni število', item: d }); continue; }

    let valueMm = null;
    if (unit === '°') {
      if (rawVal <= 0 || rawVal > 360) { rejected.push({ reason: 'kot izven 0–360°', item: d }); continue; }
    } else if (unit === '%') {
      if (rawVal < 0 || rawVal > 100) { rejected.push({ reason: 'naklon izven 0–100%', item: d }); continue; }
    } else {
      valueMm = unitToMm(rawVal, unit);
      if (type !== 'visinska-razlika' && valueMm <= 0) { rejected.push({ reason: 'vrednost ≤ 0', item: d }); continue; }
      if (Math.abs(valueMm) > 100000 || (type !== 'visinska-razlika' && valueMm < 1)) {
        rejected.push({ reason: 'mera izven 1–100.000 mm', item: d });
        continue;
      }
    }

    const clarity = ['high', 'medium', 'low'].includes(String(d.clarity || '').toLowerCase())
      ? String(d.clarity).toLowerCase()
      : 'medium';
    const rawText = String(d.rawText ?? `${rawVal} ${unit}`).trim().slice(0, 80);
    const label = String(d.label || `AI ocena str. ${page} (${rawText})`).trim().slice(0, 100);
    const note = String(d.note || '').trim().slice(0, 160);

    const cand = {
      id: `bproi-${page}-${Date.now().toString(36)}-${seq++}`,
      page,
      origin: 'ai_roi',
      rawText,
      contextText: note || 'AI Vision ROI',
      rawValue: rawVal,
      value: round(rawVal, unit === 'm' ? 3 : 2),
      unit,
      valueMm: valueMm != null ? round(valueMm, 1) : null,
      type,
      subtype: 'ai_roi',
      // STROGO: AI Vision izhod NIKOLI ne sme dobiti 'measured', 'plan_read' ali 'plan_calibrated'!
      confidence: 'estimated',
      explicitUnit: true,
      clarity,
      aiModel: String(model || '').slice(0, 80),
      bbox: roiBbox ? { ...roiBbox } : { x: 0, y: 0, w: 0, h: 0 },
      angleDeg: 0,
      suggestedLabel: label,
      selected: false,
      ignored: false,
      imported: false,
    };
    const cc = crossCheckAgainstPlan(cand, existingCandidates, page, roiBbox);
    cand.crossCheck = cc.status;
    cand.matchedPlanId = cc.matchedPlanId;
    cand.planValueMm = cc.planValueMm;
    candidates.push(cand);
  }

  const unreadable = Array.isArray(parsed.unreadable)
    ? parsed.unreadable.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 12)
    : [];
  const rawScale = parsed.scale != null ? String(parsed.scale).trim() : '';
  const scaleObj = rawScale ? detectScaleFromText(rawScale) : null;
  const notes = String(parsed.notes || '').trim().slice(0, 400);

  return {
    ok: true,
    scale: scaleObj ? scaleObj.raw : (rawScale && rawScale.toLowerCase() !== 'null' ? rawScale.slice(0, 32) : null),
    candidates,
    unreadable,
    notes,
    rejected,
    error: null,
  };
}

export function encodeCanvasRoiToJpeg(srcCanvas, { maxChars = MAX_ROI_DATA_URL_CHARS } = {}) {
  const qualities = [0.86, 0.74, 0.62, 0.50, 0.40];
  for (const q of qualities) {
    const url = srcCanvas.toDataURL('image/jpeg', q);
    if (url.length <= maxChars) return { dataUrl: url, width: srcCanvas.width, height: srcCanvas.height, quality: q, approxKb: Math.round((url.length * 0.75) / 1024) };
  }
  // Če je slika še vedno prevelika, jo zmanjšamo na 72 % in ponovimo
  if (typeof document !== 'undefined' && srcCanvas.width > 320 && srcCanvas.height > 200) {
    const scaled = document.createElement('canvas');
    scaled.width = Math.max(160, Math.round(srcCanvas.width * 0.72));
    scaled.height = Math.max(120, Math.round(srcCanvas.height * 0.72));
    const ctx = scaled.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, scaled.width, scaled.height);
    ctx.drawImage(srcCanvas, 0, 0, scaled.width, scaled.height);
    return encodeCanvasRoiToJpeg(scaled, { maxChars });
  }
  const fallback = srcCanvas.toDataURL('image/jpeg', 0.35);
  return { dataUrl: fallback, width: srcCanvas.width, height: srcCanvas.height, quality: 0.35, approxKb: Math.round((fallback.length * 0.75) / 1024) };
}

function getRoiInstallId() {
  try {
    if (typeof localStorage === 'undefined') return 'bp-' + Math.random().toString(36).slice(2, 14);
    let id = localStorage.getItem(ROI_INSTALL_KEY);
    if (!id) {
      id = Array.from({ length: 24 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
      localStorage.setItem(ROI_INSTALL_KEY, id);
    }
    return id;
  } catch (e) { return 'bp-' + Math.random().toString(36).slice(2, 14); }
}

export async function requestBlueprintRoiAnalysis(dataUrl, opts = {}) {
  const {
    hint = '',
    fetchFn = (typeof fetch === 'function' ? fetch : null),
    models = ROI_VISION_MODELS,
    checkQuota = true,
    installId = null,
    timeoutMs = 45000,
  } = opts;
  if (!fetchFn) throw new Error('Omrežni klic fetch ni na voljo.');
  if (!dataUrl || typeof dataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/i.test(dataUrl)) {
    throw new Error('Neveljaven slikovni izrez.');
  }
  if (dataUrl.length > MAX_ROI_DATA_URL_CHARS) {
    throw new Error(`Izrez je prevelik (${Math.round(dataUrl.length / 1024)} KB) – zmanjšajte označeno območje.`);
  }
  if (checkQuota && !canUseAiCall()) {
    throw new Error('Dosežena je dnevna omejitev AI klicev.');
  }
  const sid = installId || getRoiInstallId();
  const promptText = [
    'Preberi vse jasno vidne mere v tem izrezu gradbenega PDF-načrta in vrni SAMO zahtevani JSON.',
    hint ? `Kontekst uporabnika: ${String(hint).trim().slice(0, 240)}` : '',
  ].filter(Boolean).join('\n');

  let lastErr = null;
  for (const step of models) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const resp = await fetchFn('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: step.provider,
          model: step.model,
          safety_id: sid,
          max_tokens: 1200,
          prompt_id: 'blueprint_roi',
          response_format: { type: 'json_object' },
          ...(step.provider === 'munito' ? { reasoning_effort: 'low' } : {}),
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          }],
        }),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.error) {
        const msg = json?.error?.message || json?.error || `HTTP ${resp.status}`;
        lastErr = new Error(String(msg));
        continue;
      }
      if (checkQuota) recordAiCall('blueprint_roi');
      const rawContent = json?.choices?.[0]?.message?.content || '';
      return {
        rawContent,
        provider: json?._provider || step.provider,
        model: json?._model || json?.model || step.model,
        label: step.label || step.model,
      };
    } catch (e) {
      lastErr = e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Noben vizualni AI model ni dosegljiv.');
}

// ================= FAZA 3: GLAVA NAČRTA, REVIZIJA PRIPRAVLJENOSTI IN OSNUTEK GRADNIKA =================

const CONF_PRIORITY = { measured: 4, plan_calibrated: 3, plan_read: 2, estimated: 1 };
const MODULE_LABELS = {
  wpcfence: 'WPC ograja',
  deck: 'Terasa',
  stairs: 'Stopnice',
  facade: 'Fasada',
};

export function extractTitleBlockMeta(items = []) {
  const lines = [];
  for (const it of items || []) {
    const s = String(it?.str ?? '').replace(/\s+/g, ' ').trim();
    if (s) lines.push(s);
  }
  const joined = lines.join('\n');
  const pickAfter = (re) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (m) {
        const inline = String(m[1] || '').trim().replace(/^[:;\-–]\s*/, '');
        if (inline) return inline.slice(0, 120);
        const next = String(lines[i + 1] || '').trim();
        if (next && next.length <= 120) return next;
      }
    }
    return null;
  };
  const scaleObj = detectScaleFromText(joined);
  const projectName = pickAfter(/^(?:projekt|objekt|bauvorhaben|project|naziv)\s*[:\-–]?\s*(.*)$/i);
  const sheet = pickAfter(/^(?:list|stran|sheet|blatt|risba\s*št\.?|drawing\s*no\.?)\s*[:\-–]?\s*(.*)$/i);
  const revision = pickAfter(/^(?:revizija|rev\.?|index|verzija)\s*[:\-–]?\s*(.*)$/i);
  const author = pickAfter(/^(?:projektant|izdelal|autor|author|zeichner|avtor)\s*[:\-–]?\s*(.*)$/i);
  const dateMatch = joined.match(/\b(\d{1,2}\.\s*\d{1,2}\.\s*20\d{2}|20\d{2}-\d{2}-\d{2})\b/);
  return {
    scale: scaleObj ? scaleObj.raw : null,
    scaleDenom: scaleObj ? scaleObj.denom : null,
    projectName,
    sheet,
    revision,
    date: dateMatch ? dateMatch[1].replace(/\s+/g, '') : null,
    author,
    rawCount: lines.length,
  };
}

function measToMm(m) {
  const v = Number(m?.value);
  if (!Number.isFinite(v)) return NaN;
  const u = String(m?.unit || 'm').toLowerCase();
  return unitToMm(v, u);
}

function normConf(c) {
  if (c === 'measured' || c === 'plan_calibrated' || c === 'plan_read' || c === 'estimated') return c;
  return 'estimated';
}

export function auditBlueprintReadiness(measurements = [], candidates = []) {
  const list = Array.isArray(measurements) ? measurements : [];
  let measured = 0;
  let planCalibrated = 0;
  let planRead = 0;
  let estimated = 0;
  const items = list.map((m) => {
    const conf = normConf(m?.confidence);
    if (conf === 'measured') measured++;
    else if (conf === 'plan_calibrated') planCalibrated++;
    else if (conf === 'plan_read') planRead++;
    else estimated++;
    return {
      id: String(m?.id || ''),
      name: String(m?.name || 'Meritev'),
      type: String(m?.type || 'drugo'),
      value: Number(m?.value),
      unit: String(m?.unit || 'm'),
      valueMm: (m?.type === 'kot' || m?.type === 'naklon' || m?.type === 'povrsina') ? null : round(measToMm(m), 1),
      source: String(m?.source || 'manual'),
      confidence: conf,
      needsFieldCheck: conf !== 'measured',
      page: m?.meta?.page ?? null,
      filename: m?.meta?.filename ?? '',
    };
  });
  const conflicts = (Array.isArray(candidates) ? candidates : []).filter((c) => c && !c.ignored && c.crossCheck === 'conflict').length;
  const total = items.length;
  const pendingCount = planCalibrated + planRead + estimated;
  return {
    total,
    measured,
    planCalibrated,
    planRead,
    estimated,
    pendingCount,
    conflicts,
    readyForCut: total > 0 && pendingCount === 0 && conflicts === 0,
    items,
  };
}

export function csvSafeCell(v) {
  let s = String(v ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[;"\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function formatBlueprintAuditCsv(audit) {
  const header = ['Naziv', 'Tip', 'Vrednost', 'Enota', 'Vrednost [mm]', 'Vir', 'Zanesljivost', 'Terenska potrditev', 'Stran', 'Datoteka'];
  const rows = [header.map(csvSafeCell).join(';')];
  for (const it of (audit?.items || [])) {
    rows.push([
      it.name,
      it.type,
      Number.isFinite(it.value) ? String(it.value).replace('.', ',') : '',
      it.unit,
      it.valueMm != null && Number.isFinite(it.valueMm) ? String(it.valueMm).replace('.', ',') : '',
      it.source,
      it.confidence,
      it.needsFieldCheck ? 'DA – izmeriti na terenu' : 'Potrjeno',
      it.page ?? '',
      it.filename || '',
    ].map(csvSafeCell).join(';'));
  }
  return rows.join('\n');
}

function clampVal(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function detectModuleFromMeasurements(list) {
  const blob = list.map((m) => `${m?.name || ''} ${m?.note || ''}`).join(' ').toLowerCase();
  if (/stopnic|pohod|nastop|stopniš/.test(blob)) return 'stairs';
  if (/fasad|oblog|letv|prezrač|sidr/.test(blob)) return 'facade';
  if (/teras|podest|plato|dilatacij/.test(blob)) return 'deck';
  if (/ograj|lamel|steber|stebr|vrat|ročaj/.test(blob)) return 'wpcfence';
  return 'deck';
}

export function suggestGeneratorFromMeasurements(measurements = [], opts = {}) {
  const list = (Array.isArray(measurements) ? measurements : []).filter((m) => m && Number.isFinite(Number(m.value)));
  const requested = opts.module && opts.module !== 'auto' ? opts.module : null;
  const module = (requested && MODULE_LABELS[requested]) ? requested : detectModuleFromMeasurements(list);
  const byConf = (a, b) => (CONF_PRIORITY[normConf(b.confidence)] || 0) - (CONF_PRIORITY[normConf(a.confidence)] || 0);
  const sorted = [...list].sort(byConf);

  const pick = (predicate, { min = 1, max = 100000, isLinear = true } = {}) => {
    for (const m of sorted) {
      const txt = `${m.name || ''} ${m.note || ''}`.toLowerCase();
      if (!predicate(m, txt)) continue;
      const val = isLinear ? measToMm(m) : Number(m.value);
      if (!Number.isFinite(val) || val < min || val > max) continue;
      return { value: round(isLinear ? val : val, isLinear ? 0 : 2), raw: m, confidence: normConf(m.confidence) };
    }
    return null;
  };

  const params = {};
  const mapped = [];
  const missing = [];
  const record = (key, label, hit, unitLabel = 'mm', transform = null) => {
    if (!hit) { missing.push(label); return null; }
    params[key] = transform ? transform(hit.value) : clampVal(hit.value, -100, 100000);
    mapped.push({
      key,
      label,
      value: hit.value,
      unit: unitLabel,
      sourceId: hit.raw.id || '',
      sourceName: hit.raw.name || label,
      confidence: hit.confidence,
    });
    return hit;
  };

  if (module === 'wpcfence') {
    const lenHit = pick((m, t) => !/vrat|razmik|višin/.test(t) && (m.type === 'dolzina' || /dolž|segment|ograj/.test(t)), { min: 300, max: 100000 });
    const hHit = pick((m, t) => !/vrat|ročaj/.test(t) && (m.type === 'visina' || /višin|\bh\s*=/.test(t)), { min: 300, max: 4000 });
    const slopeHit = pick((m, t) => m.type === 'naklon' || /naklon/.test(t), { min: -30, max: 30, isLinear: false });
    const postHit = pick((m, t) => /razmik.*stebr|osni/.test(t), { min: 500, max: 3000 });
    const gapHit = pick((m, t) => /rež|razmik.*lamel|razmik.*desk/.test(t), { min: 0, max: 120 });
    const gateHit = pick((m, t) => /vrat|vhod/.test(t) && (m.type === 'sirina' || m.type === 'dolzina' || /širin|vrat/.test(t)), { min: 600, max: 6000 });
    if (lenHit) {
      params.segments = [{ length: lenHit.value, angle: 0, slope: slopeHit ? slopeHit.value : 0, mode: 'follow' }];
      mapped.push({ key: 'segments', label: 'Dolžina ograje', value: lenHit.value, unit: 'mm', sourceId: lenHit.raw.id || '', sourceName: lenHit.raw.name || 'Dolžina', confidence: lenHit.confidence });
    } else missing.push('Dolžina ograje');
    record('height', 'Višina ograje', hHit, 'mm', (v) => clampVal(v, 300, 3500));
    if (slopeHit) mapped.push({ key: 'slope', label: 'Naklon', value: slopeHit.value, unit: '%', sourceId: slopeHit.raw.id || '', sourceName: slopeHit.raw.name || 'Naklon', confidence: slopeHit.confidence });
    if (postHit) record('postSpacingMax', 'Razmik stebrov', postHit, 'mm', (v) => clampVal(v, 500, 2500));
    if (gapHit) record('gap', 'Razmik lamel', gapHit, 'mm', (v) => clampVal(v, 0, 120));
    if (gateHit) {
      const segLen = lenHit ? lenHit.value : 4000;
      params.gates = [{ segment: 0, pos: Math.max(200, Math.round((segLen - gateHit.value) / 2)), width: gateHit.value, type: 'walk' }];
      mapped.push({ key: 'gates', label: 'Širina vrat', value: gateHit.value, unit: 'mm', sourceId: gateHit.raw.id || '', sourceName: gateHit.raw.name || 'Vrata', confidence: gateHit.confidence });
    }
  } else if (module === 'deck') {
    const lenHit = pick((m, t) => m.type === 'dolzina' || /dolž/.test(t), { min: 500, max: 100000 });
    const wHit = pick((m, t) => m.type === 'sirina' || /širin/.test(t), { min: 500, max: 100000 });
    const hHit = pick((m, t) => m.type === 'visina' || /višin|kota/.test(t), { min: 30, max: 5000 });
    const slopeHit = pick((m, t) => m.type === 'naklon' || /naklon/.test(t), { min: 0, max: 15, isLinear: false });
    const joistHit = pick((m, t) => /razmik.*letv|osni/.test(t), { min: 200, max: 800 });
    const gapHit = pick((m, t) => /rež|fug/.test(t), { min: 2, max: 20 });
    record('length', 'Dolžina terase', lenHit, 'mm', (v) => clampVal(v, 500, 100000));
    record('width', 'Širina terase', wHit, 'mm', (v) => clampVal(v, 500, 100000));
    if (hHit) record('height', 'Višina podkonstrukcije', hHit, 'mm', (v) => clampVal(v, 30, 5000));
    if (slopeHit) record('slopePct', 'Naklon odvodnjavanja', slopeHit, '%', (v) => clampVal(v, 0, 15));
    if (joistHit) record('joistSpacing', 'Razmik nosilnih letev', joistHit, 'mm', (v) => clampVal(v, 200, 800));
    if (gapHit) record('gap', 'Reža med deskami', gapHit, 'mm', (v) => clampVal(v, 2, 20));
  } else if (module === 'stairs') {
    const hHit = pick((m, t) => !/stopnice\b/.test(t) && (m.type === 'visina' || /skupn.*višin|višin/.test(t)), { min: 150, max: 10000 });
    const wHit = pick((m, t) => m.type === 'sirina' || /širin/.test(t), { min: 600, max: 5000 });
    const lenHit = pick((m, t) => m.type === 'dolzina' || /dolž|razpoložljiv/.test(t), { min: 500, max: 20000 });
    const gapHit = pick((m, t) => /rež|fug/.test(t), { min: 0, max: 20 });
    record('totalHeight', 'Skupna višina stopnic', hHit, 'mm', (v) => clampVal(v, 150, 10000));
    record('width', 'Širina stopnic', wHit, 'mm', (v) => clampVal(v, 600, 5000));
    if (lenHit) record('availableLength', 'Razpoložljiva dolžina', lenHit, 'mm', (v) => clampVal(v, 500, 20000));
    if (gapHit) record('gap', 'Reža med deskami', gapHit, 'mm', (v) => clampVal(v, 0, 20));
  } else if (module === 'facade') {
    const lenHit = pick((m, t) => m.type === 'dolzina' || m.type === 'sirina' || /dolž|širin/.test(t), { min: 500, max: 100000 });
    const hHit = pick((m, t) => m.type === 'visina' || /višin/.test(t), { min: 500, max: 30000 });
    const battenHit = pick((m, t) => /razmik.*letv|osni/.test(t), { min: 250, max: 1200 });
    const ventHit = pick((m, t) => /prezrač|odmik/.test(t), { min: 15, max: 200 });
    const gapHit = pick((m, t) => /rež|fug/.test(t), { min: 0, max: 30 });
    record('length', 'Dolžina fasade', lenHit, 'mm', (v) => clampVal(v, 500, 100000));
    record('height', 'Višina fasade', hHit, 'mm', (v) => clampVal(v, 500, 30000));
    if (battenHit) record('battenSpacing', 'Razmik letev', battenHit, 'mm', (v) => clampVal(v, 250, 1200));
    if (ventHit) record('vent', 'Prezračevalni prostor', ventHit, 'mm', (v) => clampVal(v, 15, 200));
    if (gapHit) record('gap', 'Reža med deskami', gapHit, 'mm', (v) => clampVal(v, 0, 30));
  }

  const confidenceSummary = { measured: 0, plan_calibrated: 0, plan_read: 0, estimated: 0 };
  for (const x of mapped) confidenceSummary[x.confidence] = (confidenceSummary[x.confidence] || 0) + 1;
  const hasNonField = (confidenceSummary.plan_calibrated + confidenceSummary.plan_read + confidenceSummary.estimated) > 0;
  const warnings = [];
  if (hasNonField) warnings.push('Osnutek vsebuje nepotrjene mere iz načrta ali AI ocene – pred razrezom jih izmerite na terenu.');
  if (confidenceSummary.estimated > 0) warnings.push(`Vključenih ${confidenceSummary.estimated} ocenjenih (AI) mer – obvezno preverite na PDF-načrtu in objektu.`);
  if (missing.length) warnings.push(`Manjkajoče mere: ${missing.join(', ')}.`);
  warnings.push('Geometrijo pripravi program; nosilnost in sidranje potrdi pooblaščeni statik.');

  return {
    module,
    moduleLabel: MODULE_LABELS[module] || module,
    params,
    mapped,
    missing,
    confidenceSummary,
    hasNonField,
    warnings,
  };
}

// ================= FAZA 4: PODLOGA V 2D RISBI IN LOKALNI OCR UVOZ =================

export function computeUnderlayDimensions(pageWidthPt, pageHeightPt, scaleMmPerPt = null, nominalScaleDenom = null) {
  const pw = Number(pageWidthPt);
  const ph = Number(pageHeightPt);
  if (!Number.isFinite(pw) || !Number.isFinite(ph) || pw <= 0 || ph <= 0) return null;
  if (Number.isFinite(Number(scaleMmPerPt)) && Number(scaleMmPerPt) > 0) {
    const mpp = Number(scaleMmPerPt);
    return {
      widthMm: round(pw * mpp, 1),
      heightMm: round(ph * mpp, 1),
      mmPerPt: mpp,
      calibrated: true,
      impliedScaleDenom: round(mpp / PT_TO_MM, 1),
    };
  }
  const denom = (Number.isFinite(Number(nominalScaleDenom)) && Number(nominalScaleDenom) > 0)
    ? Number(nominalScaleDenom)
    : 50;
  const mpp = PT_TO_MM * denom;
  return {
    widthMm: round(pw * mpp, 1),
    heightMm: round(ph * mpp, 1),
    mmPerPt: mpp,
    calibrated: false,
    impliedScaleDenom: denom,
  };
}

export function parseOcrTextToCandidates(ocrText, opts = {}) {
  const { page = 1, defaultUnit = 'mm' } = opts;
  const lines = String(ocrText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const items = lines.map((str, i) => ({
    str,
    transform: [10, 0, 0, 10, 40, Math.max(40, 560 - i * 18)],
    width: Math.max(20, str.length * 6),
    height: 10,
    hasEOL: true,
  }));
  const extracted = extractDimensionsFromTextItems(items, {
    page,
    pageWidthPt: 842,
    pageHeightPt: 595,
    viewportTransform: null,
    defaultUnit,
  });
  return extracted.candidates.map((c, idx) => ({
    ...c,
    id: `ocr-${page}-${idx + 1}-${uid('o')}`,
    origin: 'ocr_local',
    // STROGO: lokalni OCR na skeniranih dokumentih je vedno samo 'estimated'!
    confidence: 'estimated',
    selected: false,
    ignored: false,
    imported: false,
  }));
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
  mode: 'inspect', // 'inspect' | 'calib' | 'measure' | 'roi'
  candidates: [],
  scaleHints: [],
  hasTextLayer: false,
  pageStats: [],
  activeCandId: null,
  hoveredCandId: null,
  // AI Vision ROI izrez (faza 2)
  roiStart: null,
  roiDraft: null,   // { x, y, w, h } med vlečenjem
  roiBox: null,     // zaključeni { x, y, w, h } v PDF točkah
  roiDataUrl: null, // JPEG data URL izreza (nikoli ne gre v state/localStorage!)
  roiInfo: null,    // { width, height, approxKb, quality }
  roiBusy: false,
  // Kalibracija in merjenje na trenutni strani (faza 3: shranjeno po posamezni strani)
  calibPts: [],      // v PDF viewport točkah (scale=1)
  scaleMmPerPt: null,
  impliedScale: null,
  pageCalibrations: {}, // { [page]: { mmPerPt, impliedScaleDenom, knownMm, savedAt } }
  titleBlock: null,
  bridgeDraft: null,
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
  const sendUnderlay = el('bp-send-underlay');
  if (info) info.textContent = `Stran ${bp.pdf ? bp.currentPage : 0} / ${bp.pageCount}`;
  if (prev) prev.disabled = !bp.pdf || bp.currentPage <= 1;
  if (next) next.disabled = !bp.pdf || bp.currentPage >= bp.pageCount;
  if (zi) zi.textContent = `${Math.round(bp.zoom * 100)} %`;
  if (sendPhoto) sendPhoto.disabled = !bp.pdf;
  if (sendUnderlay) sendUnderlay.disabled = !bp.pdf;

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
    bp.overlay.classList.toggle('mode-roi', bp.mode === 'roi');
  }
  syncRoiUI();
}

function canMutateMeas() {
  const r = state.user?.role || state.role || 'upravitelj';
  return r !== 'ogled';
}

function syncRoiUI() {
  const wrap = el('bp-roi-preview-wrap');
  const img = el('bp-roi-preview');
  const meta = el('bp-roi-meta');
  const badge = el('bp-roi-badge');
  const btn = el('bp-roi-analyze');
  const consent = !!el('bp-roi-consent')?.checked;
  const hasCrop = !!(bp.roiBox && bp.roiDataUrl);
  if (wrap) wrap.hidden = !hasCrop;
  if (img && hasCrop) img.src = bp.roiDataUrl;
  if (meta && hasCrop && bp.roiInfo) {
    meta.textContent = `Izrez: ${bp.roiInfo.width} × ${bp.roiInfo.height} px · ~${bp.roiInfo.approxKb} KB JPEG (str. ${bp.currentPage})`;
  }
  if (badge) {
    badge.textContent = bp.roiBusy ? '(analiziram …)' : hasCrop ? `(str. ${bp.currentPage} pripravljena)` : '(opcijsko)';
  }
  if (btn) {
    btn.disabled = !hasCrop || !consent || bp.roiBusy || !canMutateMeas();
    btn.textContent = bp.roiBusy ? 'Berem z AI …' : 'Preberi izrez z AI';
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
  const tbParts = [];
  if (bp.titleBlock?.projectName) tbParts.push(`Projekt: ${esc(bp.titleBlock.projectName)}`);
  if (bp.titleBlock?.sheet) tbParts.push(`List: ${esc(bp.titleBlock.sheet)}`);
  if (bp.titleBlock?.revision) tbParts.push(`Rev.: ${esc(bp.titleBlock.revision)}`);
  if (bp.titleBlock?.date) tbParts.push(`Datum: ${esc(bp.titleBlock.date)}`);
  const tbHtml = tbParts.length ? `<div class="muted" style="font-size:11px;margin-top:2px">${tbParts.join(' · ')}</div>` : '';
  meta.innerHTML = `<b>${esc(bp.filename)}</b> · ${bp.pageCount} str. · ${layerText}${scaleText}${tbHtml}`;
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
    pageCalibrations: bp.pageCalibrations,
    titleBlock: bp.titleBlock,
    extractedCount: bp.candidates.length,
    savedAt: new Date().toISOString(),
  };
  commit();
}

function downloadAuditFile(content, filename, mime) {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !document.body) return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function syncBridgeUI() {
  const badge = el('bp-ready-badge');
  const sum = el('bp-ready-summary');
  const applyBtn = el('bp-bridge-apply');
  const audit = auditBlueprintReadiness(state.measurements || [], bp.candidates || []);
  if (badge) {
    badge.textContent = !audit.total
      ? '(brez mer)'
      : audit.readyForCut
        ? '(pripravljeno)'
        : `(${audit.pendingCount + audit.conflicts} za potrditev)`;
  }
  if (sum) {
    sum.className = `bp-ready-summary ${audit.readyForCut ? 'ready' : audit.total ? 'pending' : 'muted'}`;
    if (!audit.total) {
      sum.textContent = 'Dodajte ali prenesite mere iz načrta za pregled pripravljenosti za razrez.';
    } else {
      const status = audit.readyForCut
        ? 'Pripravljeno za razrez: vse mere so terensko potrjene.'
        : 'NI pripravljeno za razrez: pred izdelavo potrdite nepotrjene mere na terenu.';
      sum.textContent = `${status} (potrjeno: ${audit.measured}, kalibr. PDF: ${audit.planCalibrated}, prebrano PDF: ${audit.planRead}, ocenjeno AI: ${audit.estimated}${audit.conflicts ? `, konflikti: ${audit.conflicts}` : ''})`;
    }
  }
  if (applyBtn) {
    applyBtn.disabled = !(bp.bridgeDraft && bp.bridgeDraft.mapped.length > 0 && canMutateMeas());
  }
}

function renderBridgePreview() {
  const out = el('bp-bridge-out');
  const modSel = el('bp-bridge-module')?.value || 'auto';
  const draft = suggestGeneratorFromMeasurements(state.measurements || [], { module: modSel });
  bp.bridgeDraft = draft;
  if (out) {
    if (!draft.mapped.length) {
      out.innerHTML = `<div class="muted">Za modul <b>${esc(draft.moduleLabel)}</b> v tabeli meritev še ni ustreznih dimenzij. Najprej prenesite mere z načrta ali jih dodajte ročno.</div>`;
    } else {
      const confBadge = (c) => {
        if (c === 'measured') return '<span class="badge ok">✓ izmerjeno</span>';
        if (c === 'plan_calibrated') return '<span class="badge plan">📐 kalibr. PDF</span>';
        if (c === 'plan_read') return '<span class="badge plan">📄 iz načrta</span>';
        return '<span class="badge warn">≈ ocenjeno</span>';
      };
      const rows = draft.mapped.map((m) => `
        <div class="bp-bridge-row">
          <span><b>${esc(m.label)}:</b> ${esc(m.value)} ${esc(m.unit)} <small class="muted">(${esc(m.sourceName)})</small></span>
          ${confBadge(m.confidence)}
        </div>
      `).join('');
      const warnHtml = draft.warnings.map((w) => `<div class="bp-bridge-warn">⚠ ${esc(w)}</div>`).join('');
      out.innerHTML = `<div><b>Predlog: ${esc(draft.moduleLabel)}</b> (${draft.mapped.length} preslikanih polj)</div>${rows}${warnHtml}`;
    }
  }
  syncBridgeUI();
}

function applyBridgeDraft() {
  if (!canMutateMeas()) { toast('Vaša vloga nima pravice urejanja.'); return; }
  if (!bp.bridgeDraft || !bp.bridgeDraft.mapped.length) {
    renderBridgePreview();
  }
  const draft = bp.bridgeDraft;
  if (!draft || !draft.mapped.length) {
    toast('Ni zadostnih mer za prenos v gradnik.');
    return;
  }
  const spec = GEN_FORMS[draft.module];
  if (!spec) return;
  pushUndo(`Osnutek iz PDF-načrta (${draft.moduleLabel})`);
  applyParamsToForm(draft.module, draft.params);
  document.querySelector('.tab-btn[data-tab="build"]')?.click();
  setTimeout(() => document.querySelector(`.bsub[data-b="${spec.sub}"]`)?.click(), 30);
  toast(`Osnutek za ${draft.moduleLabel} je izpolnjen – preglejte vrednosti in nato kliknite Generiraj.`);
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

  if (!bp.pdf && !bp.candidates.length) {
    list.innerHTML = '<div class="muted" style="font-size:12px">Najprej naložite PDF-načrt (ali prilepite lokalno OCR besedilo).</div>';
    return;
  }
  if (!vis.length) {
    list.innerHTML = `<div class="muted" style="font-size:12px">${bp.hasTextLayer ? 'Ni zadetkov za trenutni filter / stran.' : 'Ta stran nima besedilnega sloja. Kalibrirajte merilo z dvema točkama ali pošljite stran v Foto-kalibracijo.'}</div>`;
    return;
  }

  list.innerHTML = vis.map((c) => {
    const isAi = c.origin === 'ai_roi';
    const cls = [
      'bp-item',
      isAi ? 'ai-roi' : '',
      c.id === bp.activeCandId ? 'active' : '',
      c.imported ? 'imported' : '',
      c.ignored ? 'ignored' : '',
    ].filter(Boolean).join(' ');
    const mmTxt = c.valueMm != null ? ` (${round(c.valueMm, 0)} mm)` : '';
    const unitBadge = c.explicitUnit ? '' : ' <span class="muted" title="Številka brez enote – uporabi privzeto enoto">*</span>';
    const originBadge = isAi
      ? `<span class="badge warn" title="AI Vision ocena iz izreza (${esc(c.aiModel || 'VL')}) – ni terensko potrjeno">≈ AI · str. ${c.page}</span>`
      : `<span class="badge plan" title="Prebrano iz PDF besedila">str. ${c.page}</span>`;
    const checkHtml = isAi && c.crossCheck === 'match'
      ? `<div class="bp-item-check match">✓ ujema se z vektorskim besedilom (${round(c.planValueMm, 0)} mm)</div>`
      : isAi && c.crossCheck === 'conflict'
        ? `<div class="bp-item-check conflict">⚠ razlikuje se od vektorskega besedila (${round(c.planValueMm, 0)} mm)</div>`
        : '';
    const rawLine = isAi
      ? `AI Vision (${esc(c.clarity || 'medium')}): »${esc(c.rawText)}«${c.imported ? ' · <b>preneseno</b>' : ''}`
      : `Izpis v PDF: »${esc(c.rawText)}«${c.imported ? ' · <b>preneseno</b>' : ''}`;
    return `<div class="${cls}" role="listitem" data-bp-id="${esc(c.id)}">
      <div class="bp-item-top">
        <input type="checkbox" data-bp-chk="${esc(c.id)}" ${c.selected ? 'checked' : ''} ${c.ignored ? 'disabled' : ''} aria-label="Izberi mero ${esc(c.rawText)}">
        <span class="bp-item-val grow">${esc(c.value)} ${esc(c.unit)}${mmTxt}${unitBadge}</span>
        ${originBadge}
        <button type="button" class="mini" data-bp-ign="${esc(c.id)}" title="${c.ignored ? 'Prikaži mero' : 'Prezri mero'}" aria-label="${c.ignored ? 'Prikaži mero' : 'Prezri mero'}">${c.ignored ? '↺' : '×'}</button>
      </div>
      <div class="bp-item-raw">${rawLine}</div>
      ${checkHtml}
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
      if (c.origin === 'ai_roi') { fill = 'rgba(245, 158, 11, 0.14)'; stroke = 'rgba(217, 119, 6, 0.85)'; }
      if (c.imported) { fill = 'rgba(22, 163, 74, 0.18)'; stroke = '#16a34a'; }
      else if (c.selected) { fill = 'rgba(245, 158, 11, 0.24)'; stroke = '#d97706'; }
      if (isAct || isHov) { fill = 'rgba(37, 99, 235, 0.28)'; stroke = '#1d4ed8'; }

      g.fillStyle = fill;
      g.strokeStyle = stroke;
      g.lineWidth = isAct ? 2.5 : isHov ? 2 : 1.25;
      if (c.origin === 'ai_roi') g.setLineDash([4, 3]);
      g.fillRect(p.x - 2, p.y - 2, bw + 4, bh + 4);
      g.strokeRect(p.x - 2, p.y - 2, bw + 4, bh + 4);
      if (c.origin === 'ai_roi') g.setLineDash([]);
    }
  }

  // 1b) Aktivni AI Vision ROI okvir
  const activeRoi = bp.roiDraft || bp.roiBox;
  if (activeRoi) {
    const p = pageToScreen(activeRoi.x, activeRoi.y);
    const rw = activeRoi.w * bp.zoom;
    const rh = activeRoi.h * bp.zoom;
    g.fillStyle = 'rgba(124, 58, 237, 0.12)';
    g.strokeStyle = '#7c3aed';
    g.lineWidth = 2;
    g.setLineDash([7, 5]);
    g.fillRect(p.x, p.y, rw, rh);
    g.strokeRect(p.x, p.y, rw, rh);
    g.setLineDash([]);
    g.fillStyle = '#5b21b6';
    g.font = 'bold 11px sans-serif';
    g.fillText('AI ROI izrez', p.x + 4, Math.max(12, p.y - 5));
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
  bp.roiStart = null;
  bp.roiDraft = null;
  bp.roiBox = null;
  bp.roiDataUrl = null;
  bp.roiInfo = null;
  const savedCal = bp.pageCalibrations?.[clamped] || null;
  bp.scaleMmPerPt = savedCal ? savedCal.mmPerPt : null;
  bp.impliedScale = savedCal ? savedCal.impliedScaleDenom : null;
  const page = await bp.pdf.getPage(clamped);
  const vp = page.getViewport({ scale: 1 });
  bp.pageWidthPt = vp.width;
  bp.pageHeightPt = vp.height;
  fitPage();
  syncMeta();
  syncCalibUI();
  syncBridgeUI();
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
    const prevMeta = (state.blueprintMeta && state.blueprintMeta.docId === bp.docId) ? state.blueprintMeta : null;
    bp.pageCalibrations = (prevMeta && prevMeta.pageCalibrations && typeof prevMeta.pageCalibrations === 'object')
      ? { ...prevMeta.pageCalibrations }
      : {};
    const p1Cal = bp.pageCalibrations[1] || null;
    bp.scaleMmPerPt = p1Cal ? p1Cal.mmPerPt : null;
    bp.impliedScale = p1Cal ? p1Cal.impliedScaleDenom : null;
    bp.titleBlock = null;
    bp.bridgeDraft = null;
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
      if (i === 1) bp.titleBlock = extractTitleBlockMeta(tc.items);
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
  bp.pageCalibrations = {
    ...(bp.pageCalibrations || {}),
    [bp.currentPage]: {
      mmPerPt: res.mmPerPt,
      impliedScaleDenom: res.impliedScaleDenom,
      knownMm,
      savedAt: new Date().toISOString(),
    },
  };
  bp.mode = 'measure';
  saveBlueprintMeta();
  syncToolbar();
  syncCalibUI();
  drawOverlay();
  toast(`Kalibracija str. ${bp.currentPage} uspešna: ${round(res.mmPerPt, 4)} mm/pt (~1:${round(res.impliedScaleDenom, 0)}). Zdaj klikajte merilne točke.`);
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

async function sendPageToCadUnderlay() {
  if (!bp.pdf) return;
  try {
    setStatusBadge('Pripravljam kalibrirano podlogo za 2D risalnik …');
    const page = await bp.pdf.getPage(bp.currentPage);
    const vp1 = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.4, 2400 / Math.max(vp1.width, vp1.height));
    const vp = page.getViewport({ scale: targetScale });
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.floor(vp.width));
    off.height = Math.max(1, Math.floor(vp.height));
    const ctx = off.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, off.width, off.height);
    await page.render({ canvasContext: ctx, canvas: off, viewport: vp }).promise;

    const hint = bp.scaleHints.find((h) => h.page === bp.currentPage) || bp.scaleHints[0] || null;
    const dims = computeUnderlayDimensions(vp1.width, vp1.height, bp.scaleMmPerPt, hint?.denom || null);
    if (!dims) throw new Error('Neveljavne dimenzije PDF strani.');
    setBlueprintUnderlay({
      image: off,
      widthMm: dims.widthMm,
      heightMm: dims.heightMm,
      offsetX: 0,
      offsetY: 0,
      opacity: 0.38,
      visible: true,
      page: bp.currentPage,
      filename: bp.filename,
      calibrated: dims.calibrated,
      impliedScaleDenom: dims.impliedScaleDenom,
    });
    setStatusBadge(`Stran ${bp.currentPage} nastavljena kot 2D podloga (~1:${Math.round(dims.impliedScaleDenom)})`);
    document.querySelector('.tab-btn[data-tab="draw"]')?.click();
    setTimeout(() => fitView({ minx: 0, miny: 0, maxx: dims.widthMm, maxy: dims.heightMm }), 40);
    toast(dims.calibrated
      ? `PDF podloga str. ${bp.currentPage} je v 2D risbi (${round(dims.widthMm / 1000, 2)} × ${round(dims.heightMm / 1000, 2)} m, kalibrirano).`
      : `PDF podloga str. ${bp.currentPage} je v 2D risbi z nominalnim merilom 1:${Math.round(dims.impliedScaleDenom)} – priporočamo 2-točkovno kalibracijo!`);
  } catch (err) {
    setBpError(`Prenos PDF podloge v 2D risbo ni uspel: ${err?.message || err}`);
  }
}

async function checkLocalTessdataAvailability() {
  const st = el('bp-ocr-status');
  if (st) st.textContent = 'Preverjam lokalni jezikovni paket /js/tessdata/slv.traineddata.gz …';
  try {
    const r = await fetch('/js/tessdata/slv.traineddata.gz', { method: 'HEAD' });
    if (r.ok) {
      if (st) st.textContent = 'Lokalni paket slv.traineddata.gz je na voljo v /js/tessdata/.';
    } else {
      if (st) st.textContent = 'Lokalni paket /js/tessdata/slv.traineddata.gz še ni nameščen (zaradi strogega CSP brez zunanjih CDN klicev). Uporabite prilepljeno OCR besedilo, 2-točkovno kalibracijo ali AI izrez (ROI).';
    }
  } catch (e) {
    if (st) st.textContent = 'Preverjanje lokalnega paketa ni uspelo – uporabite prilepljeno OCR besedilo ali AI izrez (ROI).';
  }
}

function importSelectedCandidates() {
  const chosen = bp.candidates.filter((c) => c.selected && !c.ignored);
  if (!chosen.length) { toast('Izberite vsaj eno mero z načrta.'); return; }
  let planCount = 0;
  let aiCount = 0;
  for (const c of chosen) {
    const isAi = c.origin === 'ai_roi';
    const isOcr = c.origin === 'ocr_local';
    const isEst = isAi || isOcr;
    const conf = isEst ? 'estimated' : 'plan_read';
    if (isEst) aiCount++; else planCount++;
    addMeasurement({
      name: (c.suggestedLabel || `PDF str. ${c.page}`).trim(),
      type: c.type || 'dolzina',
      value: round(c.value, c.unit === 'm' ? 3 : 2),
      unit: c.unit,
      source: 'pdf',
      confidence: conf,
      note: isAi
        ? `AI Vision ROI iz PDF ${bp.filename}, str. ${c.page} (${c.aiModel || 'VL'}, »${c.rawText}«) – OCENJENO, ni terensko potrjeno`
        : isOcr
          ? `Lokalni OCR iz PDF ${bp.filename || 'načrta'}, str. ${c.page} (»${c.rawText}«) – OCENJENO, ni terensko potrjeno`
          : `PDF ${bp.filename}, str. ${c.page} (izpis: »${c.rawText}«) – ni terensko potrjeno`,
      meta: {
        docId: bp.docId,
        filename: bp.filename,
        page: c.page,
        bbox: { ...c.bbox },
        rawText: c.rawText,
        scaleMmPerPt: bp.scaleMmPerPt,
        verified: false,
        ...(isAi ? { aiModel: c.aiModel, clarity: c.clarity, crossCheck: c.crossCheck } : {}),
        ...(isOcr ? { origin: 'ocr_local' } : {}),
      },
    });
    c.imported = true;
    c.selected = false;
  }
  renderMeasTable();
  renderList();
  drawOverlay();
  syncBridgeUI();
  if (aiCount > 0 && planCount > 0) {
    toast(`Prenesenih ${chosen.length} mer (${planCount} iz načrta, ${aiCount} ocenjenih z AI) – izključene iz razreza do potrditve.`);
  } else if (aiCount > 0) {
    toast(`Prenesenih ${aiCount} AI-ocenjenih mer (vir: PDF načrt) – izključene iz razreza do potrditve.`);
  } else {
    toast(`Prenesenih ${planCount} mer kot »prebrano iz načrta« (izključene iz razreza do terenske potrditve).`);
  }
}

async function captureRoiCrop(roiBox) {
  if (!bp.pdf || !roiBox) return;
  try {
    const page = await bp.pdf.getPage(bp.currentPage);
    const vp1 = page.getViewport({ scale: 1 });
    // Visoka ločljivost za izrez (do 1280 px na daljši stranici izreza, omejena na max 4× skalo)
    const rawScale = Math.min(4, Math.max(1.5, MAX_ROI_DIM / Math.max(roiBox.w, roiBox.h)));
    const scale = Math.min(rawScale, 3600 / Math.max(vp1.width, vp1.height));
    const vp = page.getViewport({ scale });

    const full = document.createElement('canvas');
    full.width = Math.max(1, Math.floor(vp.width));
    full.height = Math.max(1, Math.floor(vp.height));
    const fctx = full.getContext('2d');
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, full.width, full.height);
    await page.render({ canvasContext: fctx, canvas: full, viewport: vp }).promise;

    const sx = Math.max(0, Math.floor(roiBox.x * scale));
    const sy = Math.max(0, Math.floor(roiBox.y * scale));
    const sw = Math.max(16, Math.min(full.width - sx, Math.ceil(roiBox.w * scale)));
    const sh = Math.max(16, Math.min(full.height - sy, Math.ceil(roiBox.h * scale)));

    const crop = document.createElement('canvas');
    crop.width = sw;
    crop.height = sh;
    const cctx = crop.getContext('2d');
    cctx.fillStyle = '#ffffff';
    cctx.fillRect(0, 0, sw, sh);
    cctx.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);

    const enc = encodeCanvasRoiToJpeg(crop);
    bp.roiBox = roiBox;
    bp.roiDataUrl = enc.dataUrl;
    bp.roiInfo = { width: enc.width, height: enc.height, approxKb: enc.approxKb, quality: enc.quality };
    el('bp-roi-box')?.setAttribute('open', '');
    const status = el('bp-roi-status');
    if (status) status.textContent = `Izrez pripravljen (~${enc.approxKb} KB JPEG). Označite soglasje in kliknite »Preberi izrez z AI«.`;
    syncRoiUI();
    drawOverlay();
  } catch (err) {
    setBpError(`Priprava izreza ni uspela: ${err?.message || err}`);
  }
}

async function runRoiAnalysis() {
  if (!canMutateMeas()) { toast('Vaša vloga nima pravice urejanja meritev.'); return; }
  if (!bp.roiBox || !bp.roiDataUrl) { toast('Najprej povlecite izrez na načrtu.'); return; }
  if (!el('bp-roi-consent')?.checked) { toast('Za pošiljanje izreza označite potrditveno polje soglasja.'); return; }
  bp.roiBusy = true;
  const status = el('bp-roi-status');
  if (status) status.textContent = 'Pošiljam samo označeni izrez na AI Vision model …';
  syncRoiUI();
  try {
    const hint = (el('bp-roi-hint')?.value || '').trim();
    const res = await requestBlueprintRoiAnalysis(bp.roiDataUrl, { hint });
    const parsed = parseBlueprintRoiResponse(res.rawContent, {
      page: bp.currentPage,
      roiBbox: bp.roiBox,
      model: res.label || res.model,
      existingCandidates: bp.candidates,
    });
    if (!parsed.ok) {
      if (status) status.textContent = `AI ni vrnil veljavnega JSON: ${parsed.error}`;
      toast('AI odgovor ni bil veljaven JSON – poskusite z ožjim izrezom.');
      return;
    }
    bp.candidates.push(...parsed.candidates);
    const parts = [`Najdenih ${parsed.candidates.length} ocenjenih mer (${res.label}).`];
    if (parsed.scale) parts.push(`Merilo v izrezu: ${parsed.scale}.`);
    if (parsed.unreadable.length) parts.push(`Nečitljivo: ${parsed.unreadable.join('; ')}.`);
    if (parsed.rejected.length) parts.push(`Zavrnjenih neveljavnih vnosov: ${parsed.rejected.length}.`);
    if (status) status.textContent = parts.join(' ');
    toast(`AI Vision ROI: ${parsed.candidates.length} ocenjenih mer dodanih na seznam (ne gredo v razrez do potrditve).`);
    renderList();
    drawOverlay();
    syncBridgeUI();
  } catch (err) {
    const msg = err?.message || String(err);
    if (status) status.textContent = `Analiza izreza ni uspela: ${msg}`;
    toast(`AI Vision napaka: ${msg}`);
  } finally {
    bp.roiBusy = false;
    syncRoiUI();
  }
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
  syncBridgeUI();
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
  el('bp-send-underlay')?.addEventListener('click', sendPageToCadUnderlay);
  el('bp-ocr-parse')?.addEventListener('click', () => {
    const txt = el('bp-ocr-text')?.value || '';
    const found = parseOcrTextToCandidates(txt, { page: bp.currentPage || 1, defaultUnit: bp.defaultUnit });
    const st = el('bp-ocr-status');
    if (!found.length) {
      if (st) st.textContent = 'V prilepljenem OCR besedilu ni bilo prepoznanih veljavnih mer.';
      return;
    }
    bp.candidates.push(...found);
    if (st) st.textContent = `Dodanih ${found.length} ocenjenih OCR mer (vedno označene kot ≈ ocenjeno).`;
    renderList();
    drawOverlay();
    syncBridgeUI();
    toast(`Lokalni OCR: ${found.length} ocenjenih mer dodanih na seznam.`);
  });
  el('bp-ocr-check')?.addEventListener('click', checkLocalTessdataAvailability);
  el('bp-save-calib')?.addEventListener('click', saveCalibratedMeasurements);
  el('bp-calib-clear')?.addEventListener('click', () => {
    bp.calibPts = [];
    bp.measurePts = [];
    bp.scaleMmPerPt = null;
    bp.impliedScale = null;
    if (bp.pageCalibrations && bp.currentPage in bp.pageCalibrations) {
      delete bp.pageCalibrations[bp.currentPage];
      saveBlueprintMeta();
    }
    bp.calibratedMeasures = bp.calibratedMeasures.filter((x) => x.page !== bp.currentPage || x.saved);
    bp.mode = 'inspect';
    syncToolbar();
    syncCalibUI();
    drawOverlay();
  });
  el('bp-bridge-preview')?.addEventListener('click', renderBridgePreview);
  el('bp-bridge-module')?.addEventListener('change', renderBridgePreview);
  el('bp-bridge-apply')?.addEventListener('click', applyBridgeDraft);
  el('bp-audit-csv')?.addEventListener('click', () => {
    const audit = auditBlueprintReadiness(state.measurements || [], bp.candidates || []);
    if (!audit.total) { toast('Ni meritev za izvoz revizijskega CSV.'); return; }
    downloadAuditFile(formatBlueprintAuditCsv(audit), 'roksal-nacrt-revizija.csv', 'text/csv;charset=utf-8');
    toast(`Izvožen revizijski CSV (${audit.total} meritev).`);
  });
  el('bp-audit-json')?.addEventListener('click', () => {
    const audit = auditBlueprintReadiness(state.measurements || [], bp.candidates || []);
    if (!audit.total && !bp.titleBlock) { toast('Ni podatkov za izvoz revizijskega JSON.'); return; }
    const payload = {
      exportedAt: new Date().toISOString(),
      blueprint: bp.docId ? { filename: bp.filename, pageCount: bp.pageCount, titleBlock: bp.titleBlock, pageCalibrations: bp.pageCalibrations } : null,
      readiness: audit,
    };
    downloadAuditFile(JSON.stringify(payload, null, 2), 'roksal-nacrt-revizija.json', 'application/json;charset=utf-8');
    toast(`Izvožen revizijski JSON (${audit.total} meritev).`);
  });
  el('bp-calib-known')?.addEventListener('change', () => {
    if (bp.calibPts.length === 2 && !bp.scaleMmPerPt) finishCalibIfReady();
  });
  el('bp-roi-consent')?.addEventListener('change', syncRoiUI);
  el('bp-roi-analyze')?.addEventListener('click', runRoiAnalysis);
  el('bp-roi-clear')?.addEventListener('click', () => {
    bp.roiStart = null;
    bp.roiDraft = null;
    bp.roiBox = null;
    bp.roiDataUrl = null;
    bp.roiInfo = null;
    const st = el('bp-roi-status');
    if (st) st.textContent = '';
    syncRoiUI();
    drawOverlay();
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
      if (bp.mode === 'roi') {
        el('bp-roi-box')?.setAttribute('open', '');
        toast('Povlecite pravokotnik okoli območja mer (brez glave načrta).');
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
    if (bp.mode === 'roi' && ev.button === 0) {
      const r = bp.overlay.getBoundingClientRect();
      bp.roiStart = screenToPage(ev.clientX - r.left, ev.clientY - r.top);
      bp.roiDraft = null;
      bp.overlay.setPointerCapture?.(ev.pointerId);
      return;
    }
    if (bp.mode === 'inspect' || ev.button === 1 || ev.button === 2) {
      bp.panning = true;
      bp.overlay.classList.add('panning');
      bp.overlay.setPointerCapture?.(ev.pointerId);
    }
  });
  bp.overlay.addEventListener('pointermove', (ev) => {
    if (!bp.pdf) return;
    const r = bp.overlay.getBoundingClientRect();
    if (bp.mode === 'roi' && bp.roiStart) {
      const cur = screenToPage(ev.clientX - r.left, ev.clientY - r.top);
      bp.roiDraft = normalizeRoiBox(bp.roiStart, cur, bp.pageWidthPt, bp.pageHeightPt, 2);
      drawOverlay();
      return;
    }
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
    if (bp.mode === 'roi' && bp.roiStart) {
      const r = bp.overlay.getBoundingClientRect();
      const endPt = screenToPage(ev.clientX - r.left, ev.clientY - r.top);
      const box = normalizeRoiBox(bp.roiStart, endPt, bp.pageWidthPt, bp.pageHeightPt, 12);
      bp.roiStart = null;
      bp.roiDraft = null;
      bp.overlay.releasePointerCapture?.(ev.pointerId);
      if (!box) {
        toast('Označeni izrez je premajhen – povlecite večji pravokotnik okoli mer.');
        drawOverlay();
        return;
      }
      captureRoiCrop(box);
      return;
    }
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
        syncBridgeUI();
        if (bp.pdf) { fitPage(); drawCanvas(); drawOverlay(); scheduleRasterRefresh(); }
      });
    }
  }, true);

  syncToolbar();
  syncMeta();
  syncCalibUI();
  syncBridgeUI();
  renderList();
}
