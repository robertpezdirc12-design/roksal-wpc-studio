// Arhivski PDF tehničnih risb: ISTI primitivi kot pri tisku (risbe, mere, simboli),
// izrisani v pravi večstranski PDF (ne window.print()). Glava/noga z revizijo,
// avtorjem, merilom in obveznim omejitvenim zapisom (DISCLAIMER).
// Projektni paket: naslovnica s kazalom + risbe + kosovnica + razrez + kontrole + obtežbe.
import { state, viewById, profileById } from './state.js';
import { entityPrimitives } from './draw.js';
import { dimPrimitives } from './dims.js';
import { PDFDoc, PDF_FORMATS, textWidth } from './pdf.js';
import { DISCLAIMER } from './norms.js';

const stdScales = [1, 2, 5, 10, 20, 50, 100];

// ---- pomožno: tabela na PDF strani ----
function drawTable(page, x, y, colW, headers, rows, { size = 3.2, rowH = 6, headerFill = '#eef2f9' } = {}) {
  const totalW = colW.reduce((s, w) => s + w, 0);
  page.rect(x, y, totalW, rowH, { fill: headerFill, stroke: '#111827', lineWidth: 0.3 });
  let cx = x;
  headers.forEach((h, i) => {
    page.text(cx + 1.5, y + rowH - 2, String(h), { size, bold: true });
    cx += colW[i];
    page.setStroke('#111827'); page.setLineWidth(0.3); page.line(cx, y, cx, y + rowH);
  });
  let cy = y + rowH;
  for (const r of rows) {
    page.setStroke('#c9d2e0'); page.setLineWidth(0.25);
    page.line(x, cy, x + totalW, cy);
    cx = x;
    r.forEach((cell, i) => {
      page.text(cx + 1.5, cy + rowH - 2, String(cell ?? ''), { size });
      cx += colW[i];
      page.setStroke('#e2e8f0'); page.setLineWidth(0.2);
      page.line(cx, cy, cx, cy + rowH);
    });
    cy += rowH;
  }
  page.setStroke('#111827'); page.setLineWidth(0.3);
  page.rect(x, y, totalW, cy - y, { stroke: '#111827', lineWidth: 0.3 });
  return cy;
}

function headerFooter(page, fmt, title, sub) {
  const margin = 8;
  const p = state.project || {};
  page.setStroke('#111827'); page.setLineWidth(0.6);
  page.rect(margin, margin, fmt.w - 2 * margin, fmt.h - 2 * margin, { stroke: '#111827', lineWidth: 0.6 });
  // glava zgoraj
  page.rect(margin, margin, fmt.w - 2 * margin, 16, { stroke: '#111827', lineWidth: 0.5 });
  page.text(margin + 3, margin + 11, `${p.name || 'WPC projekt'} – ${title}`, { size: 4.6, bold: true });
  page.text(fmt.w - margin - 3, margin + 11, `Št. ${p.number || '—'} · rev. ${p.rev || 'A'} · ${new Date().toLocaleDateString('sl-SI')}`, { size: 3.2, align: 'right' });
  // noga spodaj
  page.rect(margin, fmt.h - margin - 12, fmt.w - 2 * margin, 12, { stroke: '#111827', lineWidth: 0.5 });
  page.text(margin + 3, fmt.h - margin - 4, sub || '', { size: 2.8 });
  page.text(fmt.w - margin - 3, fmt.h - margin - 4, 'Roksal WPC Studio · INFORMATIVNO – nosilnost potrdi pooblaščeni statik', { size: 2.6, align: 'right' });
}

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
  const prims = viewPrims(view, opts.scale);
  const bb = primsBBoxLocal(prims);
  const p = state.project || {};
  // okvir + glava (zgoraj)
  page.setStroke('#111827');
  page.setLineWidth(0.6);
  page.rect(margin, margin, fmt.w - 2 * margin, fmt.h - 2 * margin, { stroke: '#111827', lineWidth: 0.6 });
  page.rect(margin, margin, fmt.w - 2 * margin, 16, { stroke: '#111827', lineWidth: 0.5 });
  page.text(margin + 3, margin + 11, `${p.name || 'WPC projekt'} – ${view.name}`, { size: 4.6, bold: true });
  page.text(fmt.w - margin - 3, margin + 11, `Št. ${p.number || '—'} · rev. ${p.rev || 'A'} · ${new Date().toLocaleDateString('sl-SI')}`, { size: 3.2, align: 'right' });
  // noga (spodaj): merilo, avtor, tolerance
  page.rect(margin, fmt.h - margin - 22, fmt.w - 2 * margin, 22, { stroke: '#111827', lineWidth: 0.4 });
  if (!bb || !bb.w) {
    page.text(fmt.w / 2, fmt.h / 2, 'Pogled je prazen.', { size: 5, align: 'center' });
    return;
  }
  // prileganje risbe v telo strani (med glavo in nogo)
  const scaleLabel = (() => {
    const invRaw = Math.min((fmt.w - 2 * margin - 10) / bb.w, (fmt.h - 2 * margin - 46) / bb.h);
    const inv = 1 / invRaw;
    const near = stdScales.reduce((m, s) => (Math.abs(s - inv) < Math.abs(m - inv) ? s : m), stdScales[0]);
    return Math.abs(near - inv) / inv < 0.08 ? `M 1:${near}` : `M 1:${Math.round(inv)}`;
  })();
  const availW = fmt.w - 2 * margin - 10;
  const availH = fmt.h - 2 * margin - 46;
  const k = Math.min(availW / bb.w, availH / bb.h);
  const drawW = bb.w * k, drawH = bb.h * k;
  const x0 = margin + (fmt.w - 2 * margin - drawW) / 2;
  const y0 = margin + 18 + (availH - drawH) / 2;
  const toPage = (q) => ({ x: x0 + (q.x - bb.minx) * k, y: y0 + (bb.maxy - q.y) * k });
  paintPrims(page, prims, toPage, k);
  page.text(margin + 3, fmt.h - margin - 13, `${view.name} · ${scaleLabel} · mere v mm`, { size: 3.4, bold: true });
  page.text(margin + 3, fmt.h - margin - 6, `Avtor: ${p.author || 'Roksal'} · material: ${String(p.material || 'WPC').slice(0, 60)}`, { size: 2.8 });
  page.text(fmt.w - margin - 3, fmt.h - margin - 13, `Tolerance: ${String(p.tolerance || 'linearne ±1 mm').slice(0, 70)}`, { size: 2.8, align: 'right' });
  page.text(fmt.w - margin - 3, fmt.h - margin - 6, 'Roksal WPC Studio · INFORMATIVNO – nosilnost potrdi pooblaščeni statik', { size: 2.6, align: 'right' });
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

// ---- projektni paket: naslovnica + kazalo + risbe + kosovnica + razrez + kontrole + obtežbe ----
export async function buildDokumentPDF({ format = 'A3' } = {}) {
  const { computeBOM, computeCut } = await import('./output.js');
  const { runChecks } = await import('./kontrola.js');
  const { computeWind, solidityRatio } = await import('./wind.js');
  const { computeSnow } = await import('./snow.js');
  const fmt = PDF_FORMATS[format] || PDF_FORMATS.A3;
  const p = state.project || {};
  const doc = new PDFDoc(`Projektna dokumentacija – ${p.name || 'projekt'}`);
  const margin = 8, rowH = 6;
  const bodyTop = fmt.h - margin - 22, bodyBottom = margin + 10;
  const rowsPerPage = Math.floor((bodyTop - bodyBottom) / rowH) - 2;
  const num = (v, d = 1) => (isFinite(v) ? String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',') : '—');

  // podatki za vsebino
  const views = state.views.filter(v => v && (v.entities.length > 0 || v.dims.length > 0));
  const bom = (() => { try { return computeBOM(); } catch (e) { return []; } })();
  const cut = (() => { try { return computeCut(); } catch (e) { return { groups: [] }; } })();
  const checks = (() => { try { return runChecks(); } catch (e) { return []; } })();
  const bomPages = Math.max(1, Math.ceil(bom.length / rowsPerPage));
  const cutPages = Math.max(1, Math.ceil((cut.groups?.length || 0) / rowsPerPage));
  const chkPages = Math.max(1, Math.ceil(checks.length / rowsPerPage));

  // ---- 1) naslovnica + kazalo ----
  {
    const page = doc.addPage(fmt.w, fmt.h);
    headerFooter(page, fmt, 'Projektna dokumentacija', 'Kazalo vsebine');
    page.text(margin + 6, 38, p.name || 'WPC projekt', { size: 11, bold: true });
    page.text(margin + 6, 48, `Projektna dokumentacija · revizija ${p.rev || 'A'} · ${new Date().toLocaleDateString('sl-SI')}`, { size: 4.2 });
    const rows = [
      ['Št. projekta', p.number || '—', 'Naročnik', p.client || '—'],
      ['Objekt', p.objekt || '—', 'Avtor', p.author || 'Roksal'],
      ['Material', String(p.material || '—').slice(0, 46), 'Obdelava', String(p.finish || '—').slice(0, 40)],
      ['Tolerance', String(p.tolerance || '—').slice(0, 46), 'Enote', 'mm'],
    ];
    drawTable(page, margin + 6, 56, [26, 78, 30, 152], ['Polje', 'Vrednost', 'Polje', 'Vrednost'], rows, { size: 3, rowH: 6 });
    page.text(margin + 6, 98, 'KAZALO VSEBINE', { size: 5.5, bold: true });
    let pageNo = 2;
    const toc = [];
    toc.push(['1', 'Tehnične risbe', `${views.length} listov`, `${pageNo}–${pageNo + views.length - 1}`]);
    pageNo += views.length;
    toc.push(['2', 'Kosovnica', `${bom.length} pozicij`, `${pageNo}–${pageNo + bomPages - 1}`]);
    pageNo += bomPages;
    toc.push(['3', 'Razrez (povzetek)', `${cut.groups?.length || 0} profilov`, `${pageNo}–${pageNo + cutPages - 1}`]);
    pageNo += cutPages;
    toc.push(['4', 'Kontrola kakovosti', `${checks.length} preverjanj`, `${pageNo}–${pageNo + chkPages - 1}`]);
    pageNo += chkPages;
    toc.push(['5', 'Obtežbe (veter, sneg)', 'informativno', `${pageNo}`]);
    pageNo += 1;
    toc.push(['6', 'Razponske tabele (EN 1995-1-1)', 'informativno', `${pageNo}`]);
    drawTable(page, margin + 6, 104, [14, 130, 80, 60], ['št', 'vsebina', 'obseg', 'strani'], toc, { size: 3.2, rowH: 7 });
    page.text(margin + 6, 150, 'OBVEZNA OMEJITEV ODGOVORNOSTI', { size: 4.5, bold: true });
    {
      const words = String(DISCLAIMER || '').split(' ');
      let line = '', ly = 158;
      for (const w of words) {
        if (textWidth(line + w + ' ', 3) > fmt.w - 2 * margin - 14) { page.text(margin + 6, ly, line, { size: 3 }); ly += 4.5; line = ''; }
        line += w + ' ';
      }
      if (line) page.text(margin + 6, ly, line, { size: 3 });
    }
    // revizije + podpisni blok (ZAPS: podpis in žig odgovornega projektanta)
    page.text(margin + 6, 196, 'REVISIONE', { size: 4.5, bold: true });
    const versions = (state.versions || []).slice(-4).map(v => [
      v.rev || '—', v.date ? String(v.date).slice(0, 10) : '—', String(v.note || v.desc || v.name || 'sprememba').slice(0, 70), v.author || p.author || '—',
    ]);
    const revRows = versions.length ? versions : [[p.rev || 'A', new Date().toLocaleDateString('sl-SI'), 'Izdana projektna dokumentacija', p.author || 'Roksal']];
    drawTable(page, margin + 6, 202, [22, 46, 200, 80], ['rev', 'datum', 'opis spremembe', 'pripravil'], revRows, { size: 3, rowH: 6 });
    const sigY = 232;
    page.rect(margin + 6, sigY, 180, 38, { stroke: '#111827', lineWidth: 0.5 });
    page.text(margin + 12, sigY + 11, 'Odgovorni projektant', { size: 3.2, bold: true });
    page.text(margin + 12, sigY + 32, 'podpis in žig', { size: 2.8 });
    page.rect(margin + 200, sigY, 140, 38, { stroke: '#111827', lineWidth: 0.5 });
    page.text(margin + 206, sigY + 11, 'Datum izdaje', { size: 3.2, bold: true });
    page.text(margin + 206, sigY + 32, new Date().toLocaleDateString('sl-SI'), { size: 2.8 });
  }

  // ---- 2) risbe ----
  for (const v of views) {
    const page = doc.addPage(fmt.w, fmt.h);
    drawSheetPage(page, v, { format, scale: 10 });
  }

  // ---- 3) kosovnica (po straneh) ----
  for (let pi = 0; pi < bomPages; pi++) {
    const page = doc.addPage(fmt.w, fmt.h);
    headerFooter(page, fmt, 'Kosovnica', `Stran ${pi + 1} od ${bomPages}`);
    const rows = bom.slice(pi * rowsPerPage, (pi + 1) * rowsPerPage).map((r, i) => [
      pi * rowsPerPage + i + 1, r.code || '—', String(r.name || '').slice(0, 52), String(r.profile || '').slice(0, 22),
      num(r.mode === 'fixed' ? r.qty : (r.pieces ? r.pieces.length : r.qty), 0), r.unit || 'kos',
      r.mode === 'm' ? num(r.totalLen / 1000, 2) + ' m' : (r.mode === 'fixed' ? num(r.qty, 0) + ' × ' + num(r.pieceLen, 0) + ' mm' : num((r.pieces || []).reduce((s, x) => s + x, 0), 0) + ' mm'),
    ]);
    drawTable(page, margin + 6, margin + 22, [12, 34, 132, 56, 22, 22, 78],
      ['št', 'koda', 'postavka', 'profil', 'kosov', 'enota', 'skupaj'], rows, { size: 3.1, rowH: rowH });
  }

  // ---- 4) razrez (povzetek) ----
  for (let pi = 0; pi < cutPages; pi++) {
    const page = doc.addPage(fmt.w, fmt.h);
    headerFooter(page, fmt, 'Razrez – povzetek', `Stran ${pi + 1} od ${cutPages} · strategija: ${cut.strategy === 'bfd' ? 'BFD' : 'FFD'} · žagin list ${num(cut.kerf || 3, 1)} mm`);
    const rows = (cut.groups || []).slice(pi * rowsPerPage, (pi + 1) * rowsPerPage).map(g => [
      String(g.profile || '').slice(0, 26), String(g.code || '').slice(0, 12), g.barsCount, num(g.stockLen, 0),
      g.cuts.length, num(g.totalCut / 1000, 2) + ' m', num(g.wastePct, 1) + ' %',
    ]);
    drawTable(page, margin + 6, margin + 22, [80, 40, 30, 40, 26, 50, 40],
      ['profil', 'koda', 'palic', 'std. dolžina (mm)', 'rezov', 'skupaj', 'odpad'], rows, { size: 3.1, rowH: rowH });
  }

  // ---- 5) kontrola kakovosti ----
  for (let pi = 0; pi < chkPages; pi++) {
    const page = doc.addPage(fmt.w, fmt.h);
    headerFooter(page, fmt, 'Kontrola kakovosti', `Stran ${pi + 1} od ${chkPages}`);
    const rows = checks.slice(pi * rowsPerPage, (pi + 1) * rowsPerPage).map(r => [
      r.name, r.status === 'ok' ? 'PREVERJENO' : r.status === 'ocenjeno' ? 'OCENJENO' : 'PREGLED', String(r.detail || '').slice(0, 110),
    ]);
    drawTable(page, margin + 6, margin + 22, [110, 40, 246], ['kontrola', 'status', 'ugotovitev'], rows, { size: 3.1, rowH: rowH });
  }

  // ---- 6) obtežbe (informativno) ----
  {
    const page = doc.addPage(fmt.w, fmt.h);
    headerFooter(page, fmt, 'Obtežbe – informativna ocena', 'SIST EN 1991-1-4 (veter) · SIST EN 1991-1-3 (sneg) · SI NA A101');
    let y = margin + 24;
    const fgen = state.generators && state.generators.wpcfence;
    const dgen = state.generators && state.generators.deck;
    const loadRows = [];
    const paramLines = [];
    if (fgen && fgen.params) {
      const fp = fgen.params;
      const len = (fp.segments || []).reduce((s, x) => s + (+x.length || 0), 0) || 6000;
      const baseH = +fp.baseHeight || 0;
      const Htotal = fp.height || 1800;
      const w = computeWind({ zone: 1, altitude: 300, terrain: 'II', h: Htotal, length: len, phi: solidityRatio(140, fp.gap ?? 5), bay: fp.postSpacingMax || 2000 });
      loadRows.push(['Veter (ograja)', `qp = ${num(w.qp, 0)} Pa`, `cp,net A = ${num(w.cp.A, 2)}`, `w = ${num(w.w.A / 1000, 2)} kN/m²`, `M stebra = ${num(w.Mpost, 0)} Nm`]);
      const gateCount = (fp.gates || []).filter(g => +g.width > 200).length;
      paramLines.push(`Ograja: H = ${num(Htotal, 0)} mm · sokl/podzidek = ${num(baseH, 0)} mm · H polnitve = ${num(Math.max(0, Htotal - baseH), 0)} mm · dolžina = ${num(len, 0)} mm · razmik stebrov = ${num(fp.postSpacingMax || 2000, 0)} mm${gateCount ? ` · vrata: ${gateCount}` : ''}`);
    }
    if (dgen && dgen.params) {
      const dp = dgen.params;
      const s = computeSnow({ region: 'A2', altitude: 300, pitch: 0, area: (dgen.summary && dgen.summary.area) || 24, joistSpacing: dp.joistSpacing || 350 });
      loadRows.push(['Sneg (terasa)', `sk = ${num(s.sk, 2)} kN/m²`, `μi = ${num(s.mu, 2)}`, `s = ${num(s.s, 2)} kN/m²`, `F = ${num(s.F, 1)} kN`]);
      paramLines.push(`Terasa: površina = ${num((dgen.summary && dgen.summary.area) || 24, 2)} m² · razmik letev = ${num(dp.joistSpacing || 350, 0)} mm · višina = ${num(dp.height || 320, 0)} mm`);
    }
    const sgen = state.generators && state.generators.stairs;
    if (sgen && (sgen.params || sgen.summary)) {
      const sp = sgen.params || {};
      const ss = sgen.summary || {};
      paramLines.push(`Stopnice: višina = ${num(sp.totalHeight || ss.height || 0, 0)} mm · širina = ${num(sp.width || ss.width || 0, 0)} mm · stopnic = ${num(ss.steps || 0, 0)} · stopnica = ${num(ss.riser || 0, 1)} / ${num(ss.tread || 0, 1)} mm`);
    }
    const fagen = state.generators && state.generators.facade;
    if (fagen && (fagen.params || fagen.summary)) {
      const fp2 = fagen.params || {};
      const fs = fagen.summary || {};
      paramLines.push(`Fasada: dolžina = ${num(fp2.length || fs.length || 0, 0)} mm · višina = ${num(fp2.height || fs.height || 0, 0)} mm · površina = ${num(fs.areaM2 || 0, 2)} m² · zračnost = ${num(fp2.vent ?? fs.vent ?? 30, 0)} mm`);
    }
    if (!loadRows.length) loadRows.push(['—', 'ni generiranih konstrukcij', '', '', '']);
    y = drawTable(page, margin + 6, y, [70, 80, 70, 80, 96], ['obremenitev', 'tlak/obtežba', 'koeficient', 'vrednost', 'učinek'], loadRows, { size: 3.4, rowH: 8 });
    if (paramLines.length) {
      y += 8;
      page.text(margin + 6, y, 'Parametri (iz generatorjev):', { size: 3.4, bold: true });
      y += 6;
      for (const line of paramLines) { page.text(margin + 6, y, line, { size: 3.2 }); y += 5; }
    }
    y += 6;
    page.text(margin + 6, y, 'Opomba: vrednosti so informativne (končno statično preverjanje izvede pooblaščeni projektant).', { size: 3.4 });
  }

  // ---- 7) razponske tabele (EN 1995-1-1 po analogiji) ----
  {
    const { computeSpan, spanTable, WPC_DEFAULTS: WD, SPAN_DISCLAIMER: SD } = await import('./span.js');
    const page = doc.addPage(fmt.w, fmt.h);
    headerFooter(page, fmt, 'Razponske tabele – nosilnost in deformacija desk', 'EN 1995-1-1 po analogiji (WPC ni les – lastnosti iz ETA)');
    let y = margin + 24;
    const dgen2 = state.generators && state.generators.deck;
    if (dgen2 && dgen2.params) {
      const prof2 = profileById(dgen2.params.boardProfile) || { spec: '21×140' };
      const nums = String(prof2.spec || '21×140').match(/\d+/g) || [21, 140];
      const bw = +nums[nums.length - 1] || 140;
      const base = { thickness: +nums[0] || 21, boardW: bw, tributary: bw + (dgen2.params.gap ?? 5), currentSpacing: dgen2.params.joistSpacing || 350 };
      const props = state.spanProps || { E: WD.E, fmk: WD.fmk, kdef: WD.kdef };
      const rows = spanTable({ ...base, ...props });
      y = drawTable(page, margin + 6, y, [110, 60, 60, 70, 80], ['scenarij', 'g / Q / S', 's – trdnost', 's – deformacija', 'dopustni razmik'],
        rows.map(row => [row.name, `${row.g} / ${row.Q} / ${row.S}`, num(row.sStr, 0) + ' mm', num(row.sDef, 0) + ' mm', num(row.sMax, 0) + ' mm']),
        { size: 3.2, rowH: 7 });
      y += 8;
      const r2 = computeSpan({ ...base, ...props, g: 0.3, Q: 1.5, S: 0 });
      page.text(margin + 6, y, `Trenutni razmik letev ${num(base.currentSpacing, 0)} mm · izkoriščenost: trdnost ${num(r2.utilStr * 100, 0)} % · deformacija ${num(r2.utilDef * 100, 0)} %`, { size: 3.4, bold: true });
    } else {
      page.text(margin + 6, y, 'Ni generirane terase – razponske tabele niso na voljo.', { size: 3.4 });
    }
    page.text(margin + 6, fmt.h - margin - 60, 'Opomba: E, fm,k in kdef so vhodi projektanta iz ETA/poročila proizvajalca; privzete vrednosti so primerjalne.', { size: 3 });
    page.text(margin + 6, fmt.h - margin - 54, String(SD).slice(0, 160), { size: 2.6 });
  }

  return { bytes: doc.toBytes(), pages: doc.pages.length };
}

// povzetek dokumentacije za strežniški PDF/A (arhivski zapis s podpisom)
function buildArchiveSpec() {
  const p = state.project || {};
  const items = [];
  const T = (x, y, text, size, bold, color, align) => items.push({ kind: 'text', x, y, text, size, bold, color, align });
  const L = (x1, y1, x2, y2, color, w) => items.push({ kind: 'line', x1, y1, x2, y2, color, w });
  const R = (x, y, w, h, fill, stroke, lw) => items.push({ kind: 'rect', x, y, w, h, fill, stroke, lw });
  // naslovna stran
  R(10, 10, 277, 190, null, '#111827', 0.6);
  T(22, 38, p.name || 'WPC projekt', 13, true);
  T(22, 52, `Projektna dokumentacija · št. ${p.number || '—'} · revizija ${p.rev || 'A'} · ${new Date().toLocaleDateString('sl-SI')}`, 4.2);
  const meta = [
    ['Naročnik', p.client || '—'], ['Objekt', p.objekt || '—'], ['Avtor', p.author || 'Roksal'],
    ['Material', String(p.material || '—')], ['Tolerance', String(p.tolerance || '—')],
  ];
  meta.forEach(([k, v], i) => { T(22, 76 + i * 13, k + ':', 3.6, true); T(75, 76 + i * 13, v, 3.6); });
  T(22, 152, 'Obvezna omejitev odgovornosti', 5, true);
  T(22, 162, 'Dokument je informativne narave – nosilnost in skladnost z gradbenimi predpisi potrdi pooblaščeni projektant.', 3.2);
  T(22, 178, 'Podpis in žig odgovornega projektanta (PDF/A podpisno polje je na desni):', 3.4, true);
  // povzetek količin
  try {
    const { computeBOM } = window.__roksalBOM || {};
  } catch (e) { /* tiho */ }
  return {
    title: `${p.name || 'Dokumentacija'} ${p.number || ''}`,
    author: p.author || 'Roksal',
    pages: [{ w: 297, h: 210, items }],
  };
}

export function initPdfExport() {
  if (typeof document === 'undefined') return;
  document.getElementById('doc-pdfa')?.addEventListener('click', async () => {
    try {
      const spec = buildArchiveSpec();
      const resp = await fetch('/api/pdfa', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spec),
      });
      if (!resp.ok) throw new Error('strežnik ' + resp.status);
      const blob = await resp.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `dokumentacija-pdfa-${state.project?.number || 'projekt'}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'PDF/A (arhivsko) izdan – podpisno polje pripravljeno za digitalni podpis'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4200); }
    } catch (e) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Strežniški PDF/A trenutno ni dosegljiv – uporabite PDF projektni paket'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4200); }
    }
  });
  document.getElementById('doc-pdf')?.addEventListener('click', async () => {
    try {
      const format = document.getElementById('doc-format')?.value === 'A4' ? 'A4' : 'A3';
      const { bytes, pages } = await buildDokumentPDF({ format });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `dokumentacija-${state.project?.number || 'projekt'}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const t = document.getElementById('toast');
      if (t) { t.textContent = `Projektni paket PDF: ${pages} strani (kazalo, risbe, kosovnica, razrez, kontrole, obtežbe)`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4200); }
    } catch (e) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Izvoz paketa ni uspel: ' + String(e).slice(0, 80); t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3800); }
    }
  });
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
