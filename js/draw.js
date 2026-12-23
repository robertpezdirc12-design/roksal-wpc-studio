// Skupni izris: entitete -> primitivi -> canvas / SVG (za tisk in risbe).
import { arcFrom3, add, mul, norm, perp, sub, dist, mid, ang, round } from './geometry.js';
import { dimPrimitives } from './dims.js';

const DASH = [120, 60, 30, 60];

export function entityPrimitives(e, ctx = {}) {
  const out = [];
  const color = ctx.color || '#111827';
  const w = ctx.width || 1.4;
  const dash = ctx.dash ? DASH : null;
  const th = ctx.textH || 120;
  const line = (a, b, c = color, ww = w, d = dash) => out.push({ kind: 'line', a, b, color: c, w: ww, dash: d });

  switch (e.type) {
    case 'line':
      line(e.pts[0], e.pts[1]);
      break;
    case 'poly': {
      const polyPrim = { kind: 'poly', pts: e.pts, closed: !!e.closed, stroke: color, w, dash, fill: e.fill || null };
      if (e.closed || e.fill) out.push(polyPrim);
      else {
        for (let i = 0; i < e.pts.length - 1; i++) line(e.pts[i], e.pts[i + 1]);
      }
      break;
    }
    case 'rect': {
      const a = e.pts[0], b = e.pts[1];
      const r = e.cornerR || 0;
      const c1 = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
      const c2 = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) };
      if (r > 0) {
        const rr = Math.min(r, (c2.x - c1.x) / 2, (c2.y - c1.y) / 2);
        out.push({ kind: 'polylineRounded', pts: [c1, { x: c2.x, y: c1.y }, c2, { x: c1.x, y: c2.y }], r: rr, closed: true, color, w, dash });
      } else {
        out.push({ kind: 'poly', pts: [c1, { x: c2.x, y: c1.y }, c2, { x: c1.x, y: c2.y }], closed: true, stroke: color, w, dash, fill: e.fill || null });
      }
      break;
    }
    case 'circle':
      out.push({ kind: 'arc', c: e.pts[0], r: e.r, a0: 0, a1: Math.PI * 2, ccw: true, color, w, dash, fill: e.fill || null });
      break;
    case 'arc': {
      const g = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
      if (g) out.push({ kind: 'arc', c: g.c, r: g.r, a0: g.a0, a1: g.a1, ccw: g.ccw, color, w, dash });
      else line(e.pts[0], e.pts[2]);
      break;
    }
    case 'text':
      out.push({ kind: 'text', p: e.pts[0], text: e.text || '', size: e.height || th, rot: e.rot || 0, color, anchor: e.anchor || 'start' });
      break;
    case 'point':
      out.push({ kind: 'dot', p: e.pts[0], color });
      if (e.name) out.push({ kind: 'text', p: add(e.pts[0], { x: 120, y: 120 }), text: e.name, size: th * 0.85, color, anchor: 'start' });
      break;
    case 'cut': {
      const a = e.pts[0], b = e.pts[1];
      const c1 = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
      const c2 = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) };
      out.push({ kind: 'poly', pts: [c1, { x: c2.x, y: c1.y }, c2, { x: c1.x, y: c2.y }], closed: true, stroke: '#9333ea', w, dash: [60, 40], fill: 'rgba(147,51,234,0.12)' });
      break;
    }
    default: break;
  }
  return out;
}

// ---- Risanje na canvas 2D ----
export function drawPrims(g, prims, toScreen, opts = {}) {
  const scale = opts.scale || 1;
  for (const p of prims) {
    g.save();
    if (p.kind === 'line') {
      const a = toScreen(p.a), b = toScreen(p.b);
      g.strokeStyle = p.color || '#000';
      g.lineWidth = Math.max(0.6, (p.w || 1) * (opts.widthScale ?? 1));
      g.setLineDash(p.dash ? p.dash.map(d => d * scale) : []);
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    } else if (p.kind === 'poly' || p.kind === 'polylineRounded') {
      const pts = p.pts.map(toScreen);
      g.beginPath();
      if (p.kind === 'polylineRounded') {
        const r = (p.r || 0) * scale;
        g.moveTo(mid(pts[0], pts[1]).x, mid(pts[0], pts[1]).y);
        for (let i = 1; i <= pts.length; i++) {
          const cur = pts[i % pts.length], next = pts[(i + 1) % pts.length];
          const m = mid(cur, next);
          if (r > 0.5) { g.arcTo(cur.x, cur.y, m.x, m.y, r); } else { g.lineTo(cur.x, cur.y); }
        }
        g.closePath();
      } else {
        pts.forEach((q, i) => i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y));
        if (p.closed) g.closePath();
      }
      if (p.fill) { g.fillStyle = p.fill; g.fill(); }
      if (p.stroke || p.color) {
        g.strokeStyle = p.stroke || p.color; g.lineWidth = Math.max(0.6, (p.w || 1) * (opts.widthScale ?? 1));
        g.setLineDash(p.dash ? p.dash.map(d => d * scale) : []);
        g.stroke();
      }
    } else if (p.kind === 'arc') {
      const c = toScreen(p.c);
      const r = p.r * scale;
      g.strokeStyle = p.color || '#000';
      g.lineWidth = Math.max(0.6, (p.w || 1) * (opts.widthScale ?? 1));
      g.setLineDash(p.dash ? p.dash.map(d => d * scale) : []);
      g.beginPath();
      if (p.a1 - p.a0 >= Math.PI * 2 - 1e-6) g.arc(c.x, c.y, r, 0, Math.PI * 2);
      else {
        // canvas riše nasprotno od sveta (y navzdol) -> obrni smer
        const s = -p.a1, e = -p.a0;
        g.arc(c.x, c.y, r, s, e, !p.ccw);
      }
      if (p.fill) { g.fillStyle = p.fill; g.fill(); }
      g.stroke();
    } else if (p.kind === 'text') {
      const q = toScreen(p.p);
      const size = Math.max(7, (p.size || 120) * scale);
      g.translate(q.x, q.y);
      g.rotate(-(p.rot || 0));
      g.fillStyle = p.color || '#000';
      g.font = `${p.bold ? '600 ' : ''}${size}px ui-sans-serif, system-ui, sans-serif`;
      g.textAlign = p.anchor === 'start' ? 'left' : p.anchor === 'end' ? 'right' : 'center';
      g.textBaseline = 'middle';
      g.fillText(p.text, 0, 0);
    } else if (p.kind === 'dot') {
      const q = toScreen(p.p);
      g.fillStyle = p.color || '#000';
      g.beginPath(); g.arc(q.x, q.y, Math.max(1.6, 3), 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }
}

// ---- Izvoz v SVG (tisk, tehnične risbe) ----
export function primsToSVG(prims) {
  const parts = [];
  const n = (v) => Math.round(v * 100) / 100;
  for (const p of prims) {
    if (p.kind === 'line') {
      parts.push(`<line x1="${n(p.a.x)}" y1="${n(p.a.y)}" x2="${n(p.b.x)}" y2="${n(p.b.y)}" stroke="${p.color || '#000'}" stroke-width="${n(p.w || 1)}"${dashAttr(p.dash)}/>`);
    } else if (p.kind === 'poly' || p.kind === 'polylineRounded') {
      const ptsStr = p.pts.map(q => `${n(q.x)},${n(q.y)}`).join(' ');
      parts.push(`<polygon points="${ptsStr}" fill="${p.fill || 'none'}" stroke="${p.stroke || p.color || 'none'}" stroke-width="${n(p.w || 1)}"${dashAttr(p.dash)}/>`);
    } else if (p.kind === 'arc') {
      if (p.a1 - p.a0 >= Math.PI * 2 - 1e-6) {
        parts.push(`<circle cx="${n(p.c.x)}" cy="${n(p.c.y)}" r="${n(p.r)}" fill="${p.fill || 'none'}" stroke="${p.color || '#000'}" stroke-width="${n(p.w || 1)}"${dashAttr(p.dash)}/>`);
      } else {
        let x0, y0, x1, y1;
        if (p.p0 && p.p1) { x0 = p.p0.x; y0 = p.p0.y; x1 = p.p1.x; y1 = p.p1.y; }
        else {
          x0 = p.c.x + p.r * Math.cos(p.a0); y0 = p.c.y + p.r * Math.sin(p.a0);
          x1 = p.c.x + p.r * Math.cos(p.a1); y1 = p.c.y + p.r * Math.sin(p.a1);
        }
        const large = Math.abs(p.a1 - p.a0) > Math.PI ? 1 : 0;
        const sweepFlag = p.ccw ? 1 : 0;
        parts.push(`<path d="M ${n(x0)} ${n(y0)} A ${n(p.r)} ${n(p.r)} 0 ${large} ${sweepFlag} ${n(x1)} ${n(y1)}" fill="${p.fill || 'none'}" stroke="${p.color || '#000'}" stroke-width="${n(p.w || 1)}"${dashAttr(p.dash)}/>`);
      }
    } else if (p.kind === 'text') {
      const rot = p.rot ? ` transform="rotate(${n(-p.rot * 180 / Math.PI)} ${n(p.p.x)} ${n(p.p.y)})"` : '';
      const anchor = p.anchor === 'start' ? 'start' : p.anchor === 'end' ? 'end' : 'middle';
      parts.push(`<text x="${n(p.p.x)}" y="${n(p.p.y)}" font-size="${n(p.size || 120)}" fill="${p.color || '#000'}" text-anchor="${anchor}" dominant-baseline="middle" font-family="sans-serif"${p.bold ? ' font-weight="600"' : ''}${rot}>${esc(p.text)}</text>`);
    } else if (p.kind === 'dot') {
      parts.push(`<circle cx="${n(p.p.x)}" cy="${n(p.p.y)}" r="14" fill="${p.color || '#000'}"/>`);
    }
  }
  return parts.join('\n');
}
function dashAttr(dash) {
  return dash && dash.length ? ` stroke-dasharray="${dash.join(' ')}"` : '';
}

// Predogled generiranega pogleda v SVG (konstrukcijski moduli)
export function genPreviewSVG(gen, which = 'plan', overlayViews = []) {
  const v = (gen.views && gen.views[which]) || null;
  if (!v || !v.entities.length) return '<div style="color:#999;font-size:12px">Pogled je prazen.</div>';
  const ents = [...v.entities];
  for (const ovKey of (overlayViews || [])) {
    const ov = gen.views && gen.views[ovKey];
    if (ov && Array.isArray(ov.entities)) {
      // iz dodatnega pogleda prenesemo deske/črte/letve, ne pa podvojenih napisov
      for (const e of ov.entities) {
        if (e.type !== 'text') ents.push(e);
      }
    }
  }
  const xs = [], ys = [];
  for (const e of ents) {
    for (const p of (e.pts || [])) { xs.push(p.x); ys.push(p.y); }
    if ((e.type === 'rect' || e.type === 'cut') && e.pts?.[1]) { xs.push(e.pts[1].x); ys.push(e.pts[1].y); }
    if (e.type === 'circle' && e.pts?.[0]) { xs.push(e.pts[0].x + e.r, e.pts[0].x - e.r); ys.push(e.pts[0].y + e.r, e.pts[0].y - e.r); }
  }
  const dims = Array.isArray(v.dims) ? v.dims : [];
  const rawW = xs.length ? (Math.max(...xs) - Math.min(...xs)) || 1 : 1;
  const rawH = ys.length ? (Math.max(...ys) - Math.min(...ys)) || 1 : 1;
  const dimTextH = Math.max(120, Math.round(Math.max(rawW, rawH) * 0.036));
  const dimPrims = [];
  for (const d of dims) {
    try {
      const ps = dimPrimitives(d, { view: { id: which, entities: ents, dims }, color: '#b91c1c', textH: dimTextH, width: 1.5 });
      for (const p of ps) {
        dimPrims.push(p);
        if (p.kind === 'line') { xs.push(p.a.x, p.b.x); ys.push(p.a.y, p.b.y); }
        else if (p.kind === 'poly') { for (const q of p.pts) { xs.push(q.x); ys.push(q.y); } }
        else if (p.kind === 'text') {
          const tw = String(p.text || '').length * p.size * 0.55;
          xs.push(p.p.x - tw * 0.6, p.p.x + tw * 0.6);
          ys.push(p.p.y - p.size, p.p.y + p.size);
        }
      }
    } catch (e) { /* tiho */ }
  }
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const w = maxx - minx || 1, h = maxy - miny || 1;
  const S = 420 / Math.max(w, h * 2.2);
  const body = [];
  for (const e of ents) {
    const col = { 'l-stebri': '#2563eb', 'l-deske': '#16a34a', 'l-letve': '#0d9488', 'l-podkon': '#0891b2', 'l-objekt': '#8a8f98', 'l-izrezi': '#9333ea', 'l-pritrditev': '#dc2626', 'l-oznake': '#334155' }[e.layer] || '#333';
    if (e.type === 'line') {
      const lw = (e.meta?.role === 'board' && e.width > 10) ? e.width : (e.width || 2) / S;
      const op = (e.meta?.role === 'board' && e.width > 10) ? ' stroke-opacity="0.55"' : '';
      body.push(`<line x1="${e.pts[0].x}" y1="${-e.pts[0].y}" x2="${e.pts[1].x}" y2="${-e.pts[1].y}" stroke="${col}" stroke-width="${lw}"${op}/>`);
    }
    else if (e.type === 'rect') body.push(`<rect x="${e.pts[0].x}" y="${-e.pts[1].y}" width="${e.pts[1].x - e.pts[0].x}" height="${e.pts[1].y - e.pts[0].y}" fill="${col}" fill-opacity="0.15" stroke="${col}" stroke-width="${2 / S}"/>`);
    else if (e.type === 'circle') body.push(`<circle cx="${e.pts[0].x}" cy="${-e.pts[0].y}" r="${e.r}" fill="${col}" fill-opacity="0.25" stroke="${col}" stroke-width="${2 / S}"/>`);
    else if (e.type === 'poly') {
      const pts = e.pts.map(p => `${p.x},${-p.y}`).join(' ');
      body.push(`<polygon points="${pts}" fill="${col}" fill-opacity="0.12" stroke="${col}" stroke-width="${2 / S}"/>`);
    }
    else if (e.type === 'text') body.push(`<text x="${e.pts[0].x}" y="${-e.pts[0].y}" font-size="${Math.max(e.height || 120, 220) * S}" fill="${col}" font-family="sans-serif">${String(e.text || '').replace(/</g, '&lt;')}</text>`);
    else if (e.type === 'arc') body.push(`<circle cx="${e.pts[1].x}" cy="${-e.pts[1].y}" r="140" fill="none" stroke="${col}" stroke-width="${2 / S}"/>`);
    else if (e.type === 'point') body.push(`<circle cx="${e.pts[0].x}" cy="${-e.pts[0].y}" r="${6 / S}" fill="${col}"/>`);
  }
  for (const p of dimPrims) {
    if (p.kind === 'line') body.push(`<line x1="${p.a.x}" y1="${-p.a.y}" x2="${p.b.x}" y2="${-p.b.y}" stroke="${p.color || '#b91c1c'}" stroke-width="${Math.max(1.2, (p.w || 1.2)) / S}"/>`);
    else if (p.kind === 'poly') body.push(`<polygon points="${p.pts.map(q => `${q.x},${-q.y}`).join(' ')}" fill="${p.fill || '#b91c1c'}"/>`);
    else if (p.kind === 'text') {
      const rot = p.rot ? ` transform="rotate(${-p.rot} ${p.p.x} ${-p.p.y})"` : '';
      body.push(`<text x="${p.p.x}" y="${-p.p.y}" font-size="${Math.max(p.size || dimTextH, 160)}" fill="${p.color || '#b91c1c'}" text-anchor="${p.anchor || 'middle'}" font-family="sans-serif" font-weight="600"${rot}>${String(p.text || '').replace(/</g, '&lt;')}</text>`);
    }
  }
  const padX = w * 0.08, padY = h * 0.14;
  return `<svg viewBox="${minx - padX} ${-maxy - padY} ${w + padX * 2} ${h + padY * 2}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg">${body.join('')}</svg>`;
}

// Preslikava primitivov (npr. svet y-navzgor -> SVG y-navzdol). flip=true obrne smer lokov in rotacije besedila.
export function mapPrims(prims, fn, flip = false) {
  return prims.map(p => {
    const q = { ...p };
    if (p.kind === 'line') { q.a = fn(p.a); q.b = fn(p.b); }
    else if (p.kind === 'poly' || p.kind === 'polylineRounded') q.pts = p.pts.map(fn);
    else if (p.kind === 'arc') {
      q.c = fn(p.c);
      const p0 = { x: p.c.x + p.r * Math.cos(p.a0), y: p.c.y + p.r * Math.sin(p.a0) };
      const p1 = { x: p.c.x + p.r * Math.cos(p.a1), y: p.c.y + p.r * Math.sin(p.a1) };
      q.p0 = fn(p0); q.p1 = fn(p1);
      if (flip) q.ccw = !p.ccw;
    }
    else if (p.kind === 'text') { q.p = fn(p.p); if (flip) q.rot = -(p.rot || 0); }
    else if (p.kind === 'dot') q.p = fn(p.p);
    return q;
  });
}
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Enostavna mreža za SVG
export function gridSVG(bb, spacing, color = '#e5e7eb') {
  const out = [];
  const x0 = Math.floor(bb.minx / spacing) * spacing;
  const y0 = Math.floor(bb.miny / spacing) * spacing;
  for (let x = x0; x <= bb.maxx; x += spacing) out.push(`<line x1="${x}" y1="${bb.miny}" x2="${x}" y2="${bb.maxy}" stroke="${color}" stroke-width="${spacing * 0.02}"/>`);
  for (let y = y0; y <= bb.maxy; y += spacing) out.push(`<line x1="${bb.minx}" y1="${y}" x2="${bb.maxx}" y2="${y}" stroke="${color}" stroke-width="${spacing * 0.02}"/>`);
  return out.join('\n');
}
