// Minimalni PDF pisatelj (PDF 1.4) – brez zunanjih knjižnic, kot GLB/IFC/XLSX v tem projektu.
// Podpira: strani, vektor (črte, pravokotniki, polilinije), besedilo (Helvetica s
// WinAnsi + Differences za č/š/ž – nadomestni glifi po Adobe Standard Latin),
// barve, poravnavo. Namen: ARHIVSKI izvoz tehničnih risb (ne tisk prek brskalnika).
//
// Koordinate: sistem zgoraj-levo (y navzdol), pisatelj jih pretvori v PDF (y navzgor).

// širine črk Helvetica (AFM) – za preračun dolžine besedila
const HELV = {
  ' ': 278, '!': 278, '"': 355, '#': 556, '$': 556, '%': 889, '&': 667, "'": 191, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  '{': 334, '|': 260, '}': 334, '~': 584, '°': 400, '±': 584, '×': 584, '·': 278, '–': 556, '—': 1000, '„': 333, '“': 333, '€': 556, 'č': 500, 'š': 500, 'ž': 500, 'Č': 722, 'Š': 667, 'Ž': 611, 'ć': 500, 'đ': 556,
};
const DEFAULT_W = 556;
// WinAnsi (CP1252) kode za znake, ki jih ima; č/š/ž/ć/đ gredo prek Differences
const WINANSI = { '°': 0xB0, '±': 0xB1, '×': 0xD7, '·': 0xB7, '–': 0x96, '—': 0x97, '„': 0x84, '“': 0x93, '€': 0x80, 'Š': 0x8A, 'š': 0x9A, 'Ž': 0x8E, 'ž': 0x9E };
const SPECIAL = { 'Č': 224, 'č': 225, 'ć': 226, 'đ': 227, 'Ć': 228, 'Đ': 229 }; // Differences kode (E0–E5 → U+010C…)
const SPECIAL_NAMES = { 224: '/Ccaron', 225: '/ccaron', 226: '/cacute', 227: '/dcroat', 228: '/Cacute', 229: '/Dcroat' };

function textBytes(str) {
  // niz → bajti znotraj PDF niza (octal escape za ne-ASCII)
  let out = '';
  for (const ch of String(str)) {
    const code = SPECIAL[ch] ?? WINANSI[ch] ?? ch.charCodeAt(0);
    if (code >= 32 && code <= 126 && !SPECIAL[ch]) {
      out += ch === '(' || ch === ')' || ch === '\\' ? '\\' + ch : ch;
    } else {
      out += '\\' + code.toString(8).padStart(3, '0');
    }
  }
  return out;
}
export function textWidth(str, size) {
  let w = 0;
  for (const ch of String(str)) w += HELV[ch] ?? (ch.charCodeAt(0) > 127 ? 556 : DEFAULT_W);
  return (w / 1000) * size;
}
const fmt = (n) => (Math.round(n * 100) / 100).toString();
// PDF uporablja TOČKE (1 pt = 1/72"); mi delamo v milimetrih → pretvorba
const MM = 72 / 25.4;

export class PDFPage {
  constructor(doc, w, h) {
    this.doc = doc;
    this.w = w; this.h = h; // mm
    this.ops = [];
  }
  _y(y) { return (this.h - y) * MM; }
  _x(x) { return x * MM; }
  setFill(hex) { this.ops.push(`${hexToRgb(hex)} rg`); }
  setStroke(hex) { this.ops.push(`${hexToRgb(hex)} RG`); }
  setLineWidth(w) { this.ops.push(`${fmt(w * MM)} w`); }
  line(x1, y1, x2, y2) {
    this.ops.push(`${fmt(this._x(x1))} ${fmt(this._y(y1))} m ${fmt(this._x(x2))} ${fmt(this._y(y2))} l S`);
  }
  rect(x, y, w, h, { fill = null, stroke = null, lineWidth = 0.5 } = {}) {
    const px = this._x(x), py = this._y(y + h), pw = w * MM, ph = h * MM;
    if (fill) { this.setFill(fill); this.ops.push(`${fmt(px)} ${fmt(py)} ${fmt(pw)} ${fmt(ph)} re f`); }
    if (stroke) { this.setStroke(stroke); this.ops.push(`${fmt(lineWidth * MM)} w ${fmt(px)} ${fmt(py)} ${fmt(pw)} ${fmt(ph)} re S`); }
  }
  polyline(pts, { stroke = '#000000', lineWidth = 0.5, fill = null, close = false } = {}) {
    if (pts.length < 2) return;
    // PDF sintaksa poti: koordinate PRED operatorjem (x y m / x y l / h)
    const d = pts.map((p, i) => `${fmt(this._x(p.x))} ${fmt(this._y(p.y))} ${i ? 'l' : 'm'}`).join(' ') + (close ? ' h' : '');
    if (fill) { this.setFill(fill); this.ops.push(`${d} f`); }
    if (stroke) { this.setStroke(stroke); this.ops.push(`${fmt(lineWidth * MM)} w ${d} S`); }
  }
  text(x, y, str, { size = 10, color = '#000000', align = 'left', bold = false } = {}) {
    const w = textWidth(str, size);
    let tx = x;
    if (align === 'center') tx = x - w / 2;
    else if (align === 'right') tx = x - w;
    this.setFill(color);
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${fmt(size * MM)} Tf ${fmt(this._x(tx))} ${fmt(this._y(y))} Td (${textBytes(str)}) Tj ET`);
  }
  content() { return this.ops.join('\n'); }
}

function hexToRgb(col) {
  const s = String(col || '#000000').trim();
  // rgb()/rgba() – prosojnost v PDF polnilu zanemarimo (približek: svetlo polnilo)
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return [1, 2, 3].map((i) => Math.round(Math.min(255, Math.max(0, +m[i])) / 255 * 1000) / 1000).join(' ');
  const h = s.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(h)) return '1 1 1';
  return [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2) || '00', 16) / 255 * 1000) / 1000).join(' ');
}

export class PDFDoc {
  constructor(title = '') {
    this.pages = [];
    this.title = title;
  }
  addPage(w, h) {
    const p = new PDFPage(this, w, h);
    this.pages.push(p);
    return p;
  }
  toBytes() {
    const enc = new TextEncoder();
    const objects = []; // { id, body: string|Uint8Array }
    const addObj = (body) => { objects.push(body); return objects.length; };
    // 1: katalog, 2: strani, 3: F1, 4: F2, nato strani + vsebine
    const catId = addObj(null);
    const pagesId = addObj(null);
    // ToUnicode CMap: iskalno/izvlečno besedilo s pravilnimi č/š/ž
    const cmapBody = `/CIDInit /ProcSet findresource begin
12 begincmap
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<00> <FF>
endcodespacerange
1 beginbfrange
<20> <7E> <0020>
endbfrange
20 beginbfchar
<E0> <010C>
<E1> <010D>
<E2> <0107>
<E3> <0111>
<E4> <0106>
<E5> <0110>
<B0> <00B0>
<B1> <00B1>
<D7> <00D7>
<B7> <00B7>
<84> <201E>
<93> <201C>
<96> <2013>
<97> <2014>
<80> <20AC>
<8A> <0160>
<8E> <017D>
<9A> <0161>
<9E> <017E>
<2D> <002D>
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end`;
    const cmapId = addObj(`<< /Length ${cmapBody.length} >>\nstream\n${cmapBody}\nendstream`);
    const fontEnc = `/Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [224 /Ccaron 225 /ccaron 226 /cacute 227 /dcroat 228 /Cacute 229 /Dcroat] >> /ToUnicode ${cmapId} 0 R`;
    const f1Id = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${fontEnc} >>`);
    const f2Id = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold ${fontEnc} >>`);
    const pageIds = [];
    for (const p of this.pages) {
      const content = p.content();
      const cid = addObj(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      const pid = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(p.w * MM)} ${fmt(p.h * MM)}] /Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R >> >> /Contents ${cid} 0 R >>`);
      pageIds.push(pid);
    }
    objects[catId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => i + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`;
    // sestava datoteke
    const chunks = [];
    const push = (s) => chunks.push(typeof s === 'string' ? enc.encode(s) : s);
    let offset = 0;
    const offsets = [];
    push(`%PDF-1.4\n`);
    offset = chunks.reduce((s, c) => s + c.length, 0);
    objects.forEach((body, i) => {
      offsets.push(offset);
      const s = `${i + 1} 0 obj\n${body}\nendobj\n`;
      push(s);
      offset = chunks.reduce((s2, c) => s2 + c.length, 0);
    });
    const xrefPos = offset;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
    // naslov v Info kot UTF-16BE (BOM) – pravilen prikaz č/š/ž v metapodatkih
    const titleHex = '<FEFF' + Array.from(String(this.title)).map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('') + '>';
    xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catId} 0 R /Info << /Title ${titleHex} /Producer (Roksal WPC Studio) >> >>\nstartxref\n${xrefPos}\n%%EOF`;
    push(xref);
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(total);
    let o2 = 0;
    for (const c of chunks) { out.set(c, o2); o2 += c.length; }
    return out;
  }
}

// formati strani (mm)
export const PDF_FORMATS = { A3: { w: 420, h: 297 }, A4: { w: 297, h: 210 } };
