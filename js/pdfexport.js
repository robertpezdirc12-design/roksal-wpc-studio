// Arhivski PDF tehničnih risb: ISTI primitivi kot pri tisku (risbe, mere, simboli),
// izrisani v pravi večstranski PDF (ne window.print()). Glava/noga z revizijo,
// avtorjem, merilom in obveznim omejitvenim zapisom (DISCLAIMER).
import { state, viewById } from './state.js';
import { entityPrimitives } from './draw.js';
import { dimPrimitives } from './dims.js';
import { PDFDoc, PDF_FORMATS, textWidth } from './pdf.js';
import { DISCLAIMER } from './norms.js';

const stdScales = [1, 2, 5, 10, 20, 50, 100];

function primsBBoxLocal(prims) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const take = (x, y) => {
    minx = Math.min(minx, x); maxx = Math.max(maxx, x);
    miny = Math.min(miny, y); maxy = Math.max(maxy, y);
  };
  for (const p of prims) {
    if (p.kind === 'line') { take(p.a.x, p.a.y); take(p.b.x, p.b.y); }
    else if (p.pts) p.pts.forEach(q => take(q.x, q.y));
    else if (p.kind === 'arc') { take(p.c.x - p.r, p.c.y - p.r); take(p.c.x + p.r, p.c.y + p.r); }
    else if (p.kind === 'dot' && p.p) take(p.p.x, p.p.y);
  }
  if (!isFinite(minx)) return null;
  return { minx, miny, maxx, maxy, w: maxx - minx, h: maxy - miny };
}

function viewPrims(view, scale) {
  const out = [];
  for (const e of view.entities) {
    out.push(...entityPrimitives(e, { color: '#111827', width: 0.25 * scale, textH: 3 * scale }));
  }
  for (const d of view.dims) {
    out.push(...dimPrimitives(d, { view, color: '#c41230', textH: 2.8 * scale, width: 0.22 * scale }));
  }
  return out;
}

// izris primitivov na PDF stran s transformacijo toPage (svet → mm na strani)
function paintPrims(page, prims, toPage, k) {
  for (const p of prims) {
    if (p.kind === 'line') {
      const a = toPage(p.a), b = toPage(p.b);
      page.setStroke(p.color || '#111827');
      page.setLineWidth(Math.max(0.12, (p.w || 1) * k));
      page.line(a.x, a.y, b.x, b.y);
    } else if (p.kind === 'poly' || p.kind === 'polylineRounded') {
      const pts = p.pts.map(toPage);
      page.polyline(pts, {
        stroke: p.color || '#111827',
        fill: p.fill || null,
        lineWidth: Math.max(0.12, (p.w || 1) * k),
        close: p.kind === 'poly',
      });
    } else if (p.kind === 'arc') {
      // krog/lok → poligon (24 odsekov)
      const seg = 24;
      const full = Math.abs(p.a1 - p.a0) >= Math.PI * 2 - 1e-6;
      const pts = [];
      for (let i = 0; i <= (full ? seg : seg); i++) {
        const t = full
          ? (i / seg) * Math.PI * 2
          : p.a0 + (p.a1 - p.a0) * (i / seg);
        pts.push(toPage({ x: p.c.x + Math.cos(t) * p.r, y: p.c.y + Math.sin(t) * p.r }));
      }
      page.polyline(pts, {
        stroke: p.color || '#111827',
        fill: p.fill || null,
        lineWidth: Math.max(0.12, (p.w || 1) * k),
        close: full,
      });
    } else if (p.kind === 'text') {
      const q = toPage(p.p);
      page.text(q.x, q.y + (p.size || 120) * k * 0.35, String(p.text || ''), {
        size: Math.max(1.6, (p.size || 120) * k),
        color: p.color || '#111827',
        align: p.anchor === 'start' ? 'left' : p.anchor === 'end' ? 'right' : 'center',
        bold: !!p.bold,
      });
    } else if (p.kind === 'dot') {
      const q = toPage(p.p);
      page.setFill(p.color || '#111827');
      page.polyline([
        { x: q.x + 0.5, y: q.y }, { x: q.x, y: q.y + 0.5 }, { x: q.x - 0.5, y: q.y }, { x: q.x, y: q.y - 0.5 },
      ], { fill: p.color || '#111827', stroke: null, close: true });
    }
  }
}

// ena stran PDF: risba + glava/noga (številka risbe, revizija, merilo, omejitev)
function drawSheetPage(page, view, opts) {
  const fmt = PDF_FORMATS[opts.format] || PDF_FORMATS.A3;
  const margin = 8;
  const titleH = 26;
  const prims = viewPrims(view, opts.scale);
  const bb = primsBBoxLocal(prims);
  // glava
  page.setStroke('#111827');
  page.setLineWidth(0.6);
  page.rect(margin, margin, fmt.w - 2 * margin, fmt.h - 2 * margin, { stroke: '#111827', lineWidth: 0.6 });
  page.rect(margin, fmt.h - margin - 18, fmt.w - 2 * margin, 18, { stroke: '#111827', lineWidth: 0.6 });
  const p = state.project || {};
  page.text(margin + 3, fmt.h - margin - 12, `${p.name || 'WPC projekt'} – ${view.name}`, { size: 5, bold: true });
  page.text(fmt.w - margin - 3, fmt.h - margin - 12, `Št. ${p.number || '—'} · rev. ${p.rev || 'A'} · ${new Date().toLocaleDateString('sl-SI')}`, { size: 3.4, align: 'right' });
  if (!bb || !bb.w) {
    page.text(fmt.w / 2, fmt.h / 2, 'Pogled je prazen.', { size: 5, align: 'center' });
    return;
  }
  // prileganje risbe v telo strani
  const availW = fmt.w - 2 * margin - 8;
  const availH = fmt.h - 2 * margin - titleH - 8;
  const k = Math.min(availW / bb.w, availH / bb.h);
  const drawW = bb.w * k, drawH = bb.h * k;
  const x0 = margin + (fmt.w - 2 * margin - drawW) / 2;
  const y0 = margin + titleH + (availH - drawH) / 2;
  const toPage = (q) => ({ x: x0 + (q.x - bb.minx) * k, y: y0 + (bb.maxy - q.y) * k });
  paintPrims(page, prims, toPage, k);
  // noga: merilo + avtor + omejitev
  const scaleLabel = (() => {
    const inv = 1 / k;
    const near = stdScales.reduce((m, s) => (Math.abs(s - inv) < Math.abs(m - inv) ? s : m), stdScales[0]);
    return Math.abs(near - inv) / inv < 0.08 ? `M 1:${near}` : `M 1:${Math.round(inv)}`;
  })();
  page.rect(margin, margin, fmt.w - 2 * margin, titleH, { stroke: '#111827', lineWidth: 0.4 });
  page.text(margin + 3, margin + 6, `${view.name} · ${scaleLabel} · mere v mm`, { size: 3.6, bold: true });
  page.text(margin + 3, margin + 12, `Avtor: ${p.author || 'Roksal'} · material: ${String(p.material || 'WPC').slice(0, 60)}`, { size: 3 });
  page.text(margin + 3, margin + 18, `Tolerance: ${String(p.tolerance || 'linearne ±1 mm').slice(0, 70)}`, { size: 2.8 });
  page.text(fmt.w - margin - 3, margin + 6, 'Roksal WPC Studio', { size: 3, align: 'right' });
  page.text(fmt.w - margin - 3, margin + 12, 'INFORMATIVNO – nosilnost potrdi pooblaščeni statik', { size: 2.8, align: 'right' });
  page.text(fmt.w - margin - 3, margin + 18, String(DISCLAIMER || '').slice(0, 90), { size: 2.4, align: 'right' });
}

export function buildRisbePDF({ format = 'A3', only = 'all' } = {}) {
  const fmt = PDF_FORMATS[format] || PDF_FORMATS.A3;
  const doc = new PDFDoc(`Tehnične risbe – ${state.project?.name || 'projekt'}`);
  const views = (only === 'all' ? state.views : [viewById(only)].filter(Boolean))
    .filter(v => v && (v.entities.length > 0 || v.dims.length > 0));
  for (const v of views) {
    const page = doc.addPage(fmt.w, fmt.h);
    drawSheetPage(page, v, { format, scale: 10 });
  }
  return { bytes: doc.toBytes(), pages: views.length };
}

export function initPdfExport() {
  if (typeof document === 'undefined') return;
  document.getElementById('sheet-pdf')?.addEventListener('click', () => {
    try {
      const format = document.getElementById('sheet-format')?.value === 'A4' ? 'A4' : 'A3';
      const only = document.getElementById('sheet-view')?.value || 'all';
      const { bytes, pages } = buildRisbePDF({ format, only });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `risbe-${state.project?.number || 'projekt'}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const t = document.getElementById('toast');
      if (t) { t.textContent = `PDF izvožen: ${pages} strani (arhivski zapis z glavo, revizijo in tolerancami)`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3800); }
    } catch (e) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Izvoz PDF ni uspel: ' + String(e).slice(0, 80); t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3800); }
    }
  });
}
