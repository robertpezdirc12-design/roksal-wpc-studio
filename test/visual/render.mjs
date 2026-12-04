// Vizualni test: izriše prave risalne liste (isti SVG pipeline kot za tisk) v PNG
// in uredniško platno (isti primitivi kot v aplikaciji) za vizualni pregled.
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { mkdirSync, writeFileSync, readFileSync } from 'fs';
import { state, newState, setState, allBBox, layerById } from '../../js/state.js';
import { wpcFenceGeometry } from '../../js/wpcfence.js';
import { deckGeometry } from '../../js/deck.js';
import { stairsGeometry } from '../../js/stairs.js';
import { facadeGeometry } from '../../js/facade.js';
import { sheetSVG } from '../../js/output.js';
import { entityPrimitives, drawPrims, primsToSVG, mapPrims } from '../../js/draw.js';
import { dimPrimitives } from '../../js/dims.js';
import { bboxPad, niceGrid, round } from '../../js/geometry.js';

const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

setState(newState());
const fence = wpcFenceGeometry({
  name: 'WPC ograja', segments: [{ length: 5000, angle: 90, slope: 0 }, { length: 4000, angle: 0, slope: 1.5 }],
  height: 1800, postProfile: 'jeklo-60x60', postSpacingMax: 2000,
  boardProfile: 'wpc-deska-21x140', gap: 5, boardDir: 'horizontal',
  handrail: true, handrailHeight: 900, carriers: true, carrierCount: 2,
  mount: 'ground', substrate: 'beton', gates: [{ segment: 0, pos: 2000, width: 1000 }],
  cornerElements: true, finishProfiles: true,
});
const deck = deckGeometry({
  name: 'Terasa L', mode: 'poly',
  poly: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2500 }, { x: 3500, y: 2500 }, { x: 3500, y: 4000 }, { x: 0, y: 4000 }],
  boardDir: 'length', boardProfile: 'wpc-deska-21x140', gap: 5, stock: 5800,
  joistSpacing: 350, supportSpacing: 500, height: 150, heightMax: 190, fascia: true,
  slopePct: 1.5, slopeDir: 'x+', wallGap: 10,
  obstacles: [{ x: 4200, y: 2600, w: 1200, h: 1000, label: 'drevo' }],
});
const stairs = stairsGeometry({ name: 'Stopnice', totalHeight: 2800, width: 1000, availableLength: 4500, openingL: 2600, handrail: true, handrailSides: 2 });
const facade = facadeGeometry({
  name: 'Fasada', length: 8000, height: 6000, boardDir: 'horizontal',
  boardProfile: 'wpc-deska-21x140', gap: 5, battenSpacing: 500, counter: true,
  counterSpacing: 600, vent: 30, substrate: 'beton', anchorSpacing: 500, zoneWidth: 4500,
  openings: [
    { x: 1200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' },
    { x: 5200, y: 900, w: 1200, h: 1200, type: 'okno', label: 'okno' },
    { x: 3400, y: 0, w: 1000, h: 2100, type: 'vrata', label: 'vrata' },
  ],
  obstacles: [{ x: 200, y: 0, w: 150, h: 6000, label: 'žleb' }],
  corner: true, cornerReturn: 300, starter: true, finish: true, mesh: true,
});

// zapiši v model (enako kot klik na "Generiraj")
const { applyGenerated } = await import('../../js/state.js');
applyGenerated(fence);
applyGenerated(deck);
applyGenerated(stairs);
applyGenerated(facade);

// ---- 1) risalni listi -> PNG (isti pipeline kot tisk) ----
async function renderSheet(viewId, scale = 20, name = viewId) {
  let svg = sheetSVG(viewId, scale);
  if (!svg.includes('<svg')) { console.log('  (prazno)', viewId); return null; }
  const vb = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/);
  const w = parseFloat(vb[3]), h = parseFloat(vb[4]);
  const pxW = 1700;
  const pxH = Math.round(pxW * h / w);
  svg = svg.replace(/<svg([^>]*)>/, (m, attrs) =>
    '<svg' + attrs.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '') + ` width="${pxW}" height="${pxH}">`);
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  writeFileSync(OUT + name + '.png', buf);
  console.log('  ✓', name + '.png', pxH + 'px');
  return OUT + name + '.png';
}

console.log('Risalni listi:');
const files = {};
for (const v of state.views) {
  if (!v.entities.length) continue;
  files[v.id] = await renderSheet(v.id, 20, v.id);
}

// montaža detajlov v eno sliko
async function montage(names, outName) {
  const imgs = names.filter(n => files[n]);
  if (!imgs.length) return;
  const metas = await Promise.all(imgs.map(n => sharp(files[n]).metadata()));
  const w = 900;
  const resized = await Promise.all(imgs.map((n, i) => sharp(files[n]).resize({ width: w }).toBuffer()));
  const heights = metas.map((m, i) => Math.round(m.height * (w / m.width)));
  const totalH = Math.max(...heights);
  writeFileSync(OUT + outName, await sharp({
    create: { width: w * imgs.length, height: totalH, channels: 3, background: '#ffffff' },
  }).composite(resized.map((b, i) => ({ input: b, left: i * w, top: 0 }))).png().toBuffer());
  console.log('  ✓', outName);
}
await montage(['deck-facade', 'deck-corner', 'deck-edge', 'deck-stair', 'deck-drain'], 'montage-deck-detalji.png');
await montage(['stair-fix', 'stair-stringer', 'stair-term'], 'montage-stair-detalji.png');
await montage(['fac-corner', 'fac-window', 'fac-door', 'fac-term', 'fac-fix'], 'montage-facade-detalji.png');
await montage(['wf-fix', 'wf-rail', 'wf-joint', 'wf-corner', 'wf-anchor'], 'montage-ograja-detalji.png');

// ---- 2) uredniško platno (isti primitivi kot aplikacija) ----
console.log('Uredniško platno:');
function renderEditor(viewId, name, showGrid = true) {
  const view = state.views.find(v => v.id === viewId);
  const bb = bboxPad(allBBox(viewId), 1400);
  const scale = 1600 / Math.max(bb.w, bb.h * 1.6);
  const W = 1600, H = Math.round(Math.max(bb.h * 1.6, bb.w / 1.6) * scale);
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fdfdfc';
  g.fillRect(0, 0, W, H);
  const toScreen = (p) => ({ x: (p.x - bb.minx) * scale + 30, y: H - (p.y - bb.miny) * scale - 30 });
  if (showGrid) {
    const sp = niceGrid(scale);
    g.strokeStyle = '#ecece8';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = Math.floor(bb.minx / sp) * sp; x <= bb.maxx; x += sp) {
      const s = toScreen({ x, y: 0 }); g.moveTo(s.x, 0); g.lineTo(s.x, H);
    }
    for (let y = Math.floor(bb.miny / sp) * sp; y <= bb.maxy; y += sp) {
      const s = toScreen({ x: 0, y }); g.moveTo(0, s.y); g.lineTo(W, s.y);
    }
    g.stroke();
  }
  for (const e of view.entities) {
    const layer = layerById(e.layer);
    if (layer && !layer.visible) continue;
    const est = e.meta && e.meta.confidence === 'estimated';
    drawPrims(g, entityPrimitives(e, { color: (layer && layer.color) || '#111', width: (layer && layer.width) || 1.4, dash: !!(layer && layer.dash) || est, textH: 11 / scale }), toScreen, { scale });
  }
  for (const d of view.dims) {
    const layer = layerById(d.layer);
    if (layer && !layer.visible) continue;
    drawPrims(g, dimPrimitives(d, { view, color: (layer && layer.color) || '#e11d48', textH: 11 / scale, width: 1 }), toScreen, { scale });
  }
  writeFileSync(OUT + name + '.png', canvas.toBuffer('image/png'));
  console.log('  ✓', name + '.png');
}
renderEditor('wf-elev', 'editor-pogled-ograde');
renderEditor('deck-boards', 'editor-razpored-desk');
renderEditor('stair-side', 'editor-stranski-pogled-stopenj');

// ---- 3) 3D model (isti izrisovalnik kot v aplikaciji) ----
console.log('3D model:');
const m3 = await import('../../js/model3d.js');
function render3D(name, elements, opts = {}) {
  const W = 1500, H = 1000;
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');
  const center = m3.modelCenter(elements);
  const cam = m3.makeCamera({ az: opts.az ?? 32, el: opts.el ?? 26, dist: opts.dist ?? Math.max(9000, m3.modelBBox(elements).w * 2.6), target: opts.target || center });
  m3.renderModel(g, W, H, {
    elements, cam, hidden: new Set(opts.hidden || []), selected: opts.selected || null,
    highlight: opts.highlight || [], explode: opts.explode || 0, center, gridCenter: center,
    dimOthers: !!(opts.highlight && opts.highlight.length),
  });
  writeFileSync(OUT + name + '.png', canvas.toBuffer('image/png'));
  console.log('  ✓', name + '.png');
}
const fenceEls = fence.model;
render3D('3d-ograja', fenceEls);
render3D('3d-ograja-eksplozija', fenceEls, { explode: 2000, dist: 34000 });
render3D('3d-terasa', deck.model, { az: 38, el: 30 });
render3D('3d-stopnice', stairs.model, { az: 30, el: 22, dist: 14000 });
render3D('3d-fasada', facade.model, { az: 20, el: 18, dist: 32000 });
const boardEl = fenceEls.find(e => e.role === 'board');
render3D('3d-spoj', fenceEls, { selected: boardEl.id, highlight: boardEl.connections, dist: 9000, target: boardEl.pos, az: 25, el: 22 });
render3D('3d-eksplozija-terasa', deck.model, { explode: 1600, az: 35, el: 30, dist: 34000 });

// ---- 4) delavnica: QR nalepka in razrezni načrt ----
console.log('Delavnica:');
const { qrSVG } = await import('../../js/qr.js');
const { computeCut } = await import('../../js/output.js');
// QR nalepka kosa -> PNG
const resCut = computeCut();
const sampleCut = resCut.groups[0].bars[0].cuts[0];
const labelSvg = qrSVG([sampleCut.label, resCut.groups[0].code, String(Math.round(sampleCut.len)) + ' mm', 'Projekt', 'P1'].join('|'), 60);
writeFileSync(OUT + 'delavnica-qr.svg', labelSvg);
writeFileSync(OUT + 'delavnica-qr.png', await sharp(Buffer.from(labelSvg.replace(/mm/g, '').replace('width="60"', 'width="400"').replace('height="60"', 'height="400"'))).png().toBuffer());
console.log('  ✓ delavnica-qr.png');
// razrezni načrt -> PNG (isti prikaz kot v aplikaciji)
{
  const W = 1500; let y = 40;
  const rows = [];
  for (const g of resCut.groups.slice(0, 3)) rows.push({ g, bars: g.bars.slice(0, 6) });
  const H = 60 + rows.reduce((s, r) => s + 40 + r.bars.length * 34, 0);
  const canvas = createCanvas(W, H);
  const c2 = canvas.getContext('2d');
  c2.fillStyle = '#fff'; c2.fillRect(0, 0, W, H);
  c2.font = '13px sans-serif';
  for (const r of rows) {
    c2.fillStyle = '#111'; c2.fillText(`${r.g.code} ${r.g.profile} – ${r.g.barsCount} palic × ${r.g.stockLen} mm (odpad ${r.g.wastePct} %)`, 20, y); y += 22;
    r.bars.forEach((b, i) => {
      const base = b.source === 'skladišče' ? b.len : r.g.stockLen;
      let x = 20;
      c2.fillStyle = '#666'; c2.fillText(`${b.source === 'skladišče' ? 'Ostanek' : 'Palica'} ${i + 1}`, 20, y + 15);
      x = 120;
      const trackW = W - 200;
      c2.fillStyle = '#e7ebf1'; c2.fillRect(x, y, trackW, 22);
      let acc = 0;
      for (const cut of b.cuts) {
        const w = (cut.len / base) * trackW;
        c2.fillStyle = cut.est ? '#fcd34d' : '#93c5fd';
        c2.fillRect(x + acc, y, Math.max(1, w - 1), 22);
        c2.strokeStyle = '#2563eb'; c2.strokeRect(x + acc, y, Math.max(1, w - 1), 22);
        if (w > 55) {
          c2.fillStyle = '#1e3a8a'; c2.font = '9px sans-serif';
          c2.fillText(String(cut.label || ''), x + acc + 3, y + 9);
          c2.fillText(String(Math.round(cut.len)), x + acc + 3, y + 19);
          c2.font = '13px sans-serif';
        }
        acc += w;
      }
      y += 34;
    });
    y += 16;
  }
  writeFileSync(OUT + 'delavnica-razrez.png', canvas.toBuffer('image/png'));
  console.log('  ✓ delavnica-razrez.png');
}

// ---- 5) kosovnica in nalepke -> PNG ----
console.log('Kosovnica in nalepke:');
const { computeBOM, computeCut: computeCut2 } = await import('../../js/output.js');
const bomRows2 = computeBOM();
const cutRes2 = computeCut2();
const cutBy2 = new Map(cutRes2.groups.map(g => [g.profile, g]));
{
  const cols = [40, 130, 300, 120, 150, 130, 80, 60, 110, 70, 90, 80];
  const heads = ['Št', 'Koda', 'Naziv materiala', 'Prerez', 'Sloj', 'Dolžina kosa', 'Kosov', 'En.', 'Skupaj', 'Palic', 'Masa', 'Odpad'];
  const rowH = 26;
  const W = cols.reduce((s, c) => s + c, 0) + 40;
  const H = 70 + (bomRows2.length + 1) * rowH + 50;
  const canvas = createCanvas(W, H);
  const c2 = canvas.getContext('2d');
  c2.fillStyle = '#fff'; c2.fillRect(0, 0, W, H);
  c2.fillStyle = '#111'; c2.font = 'bold 17px sans-serif';
  c2.fillText(`KOSOVNICA – ${state.project.name || 'projekt'} (povzetek: ${bomRows2.length} pozicij)`, 20, 30);
  let x = 20, y = 55;
  c2.font = 'bold 12px sans-serif'; c2.fillStyle = '#eef2f7'; c2.fillRect(20, y - 18, W - 40, 24);
  c2.fillStyle = '#333';
  heads.forEach((h, i) => { c2.fillText(h, x + 4, y); x += cols[i]; });
  c2.font = '12px sans-serif';
  y += 12;
  let totM = 0;
  for (const r of bomRows2) {
    const g = cutBy2.get(r.profile || r.name);
    totM += r.mass || 0;
    x = 20;
    const vals = [
      String(r.pos), r.code || '', r.name.slice(0, 34), r.spec, r.group || '',
      String(r.pieceLenText).slice(0, 14), String(r.qty).replace('.', ','), r.unit,
      r.totalLen ? r.totalLen + ' mm' : '—', g ? String(g.barsCount) : '—',
      r.mass ? String(round(r.mass, 1)) + ' kg' : '—', g ? g.wastePct + ' %' : '—',
    ];
    vals.forEach((v, i) => {
      c2.fillStyle = i === 1 ? '#1d4ed8' : '#222';
      c2.fillText(String(v).slice(0, 26), x + 4, y + 14);
      x += cols[i];
    });
    c2.strokeStyle = '#e5e7eb'; c2.beginPath(); c2.moveTo(20, y + 20); c2.lineTo(W - 20, y + 20); c2.stroke();
    y += rowH;
    if (y > H - 80) break;
  }
  c2.fillStyle = '#111'; c2.font = 'bold 13px sans-serif';
  c2.fillText(`SKUPAJ: ${bomRows2.length} pozicij · masa ${round(totM, 1)} kg · palic ${cutRes2.groups.reduce((s, g) => s + g.barsCount, 0)}`, 20, y + 30);
  writeFileSync(OUT + 'kosovnica-pregled.png', canvas.toBuffer('image/png'));
  console.log('  ✓ kosovnica-pregled.png');
}
// stran nalepk: 6 nalepk v mreži (QR + besedilo)
{
  const labels = [];
  for (const g of cutRes2.groups) {
    for (const b of g.bars) for (const c of b.cuts) {
      labels.push({ ...c, code: g.code, spec: g.spec, profile: g.profile });
      if (labels.length >= 6) break;
    }
    if (labels.length >= 6) break;
  }
  const { qrMatrix } = await import('../../js/qr.js');
  const LW = 820, LH = 200;
  let body = '';
  labels.forEach((c, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const ox = 20 + col * (LW / 2), oy = 20 + row * (LH + 15);
    const m = qrMatrix([c.label, c.code, String(round(c.len, 1)), 'Projekt', 'P1'].join('|'));
    const n = m.length, quiet = 2, cell = 4.2;
    let rects = '';
    for (let yy = 0; yy < n; yy++) for (let xx = 0; xx < n; xx++) if (m[yy][xx]) rects += `<rect x="${xx + quiet}" y="${yy + quiet}" width="1" height="1"/>`;
    const qSize = (n + 2 * quiet) * cell;
    body += `<g transform="translate(${ox},${oy})">
      <rect x="-6" y="-6" width="${LW / 2 - 20}" height="${LH}" fill="#fff" stroke="#333" stroke-width="2" rx="8"/>
      <svg x="8" y="8" width="${qSize}" height="${qSize}" viewBox="0 0 ${n + 2 * quiet} ${n + 2 * quiet}"><rect width="${n + 2 * quiet}" height="${n + 2 * quiet}" fill="#fff"/><g fill="#000">${rects}</g></svg>
      <text x="${qSize + 28}" y="38" font-size="21" font-weight="bold" font-family="sans-serif">${c.label}</text>
      <text x="${qSize + 28}" y="72" font-size="15" font-family="sans-serif">${c.code} · ${c.spec || ''}</text>
      <text x="${qSize + 28}" y="106" font-size="15" font-family="sans-serif">${round(c.len, 1)} mm</text>
      <text x="${qSize + 28}" y="140" font-size="13" fill="#666" font-family="sans-serif">Projekt · ${c.profile ? String(c.profile).slice(0, 18) : ''}</text>
    </g>`;
  });
  const pageH = 20 + Math.ceil(labels.length / 2) * (LH + 15) + 20;
  writeFileSync(OUT + 'delavnica-nalepke.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${LW}" height="${pageH}" viewBox="0 0 ${LW} ${pageH}"><rect width="${LW}" height="${pageH}" fill="#f4f5f7"/>${body}</svg>`);
  writeFileSync(OUT + 'delavnica-nalepke.png', await sharp(Buffer.from(readFileSync(OUT + 'delavnica-nalepke.svg'))).png().toBuffer());
  console.log('  ✓ delavnica-nalepke.png');
}

// ---- 6) dokumentacija: situacijski načrt in glava risbe ----
console.log('Dokumentacija:');
const dok = await import('../../js/dokumentacija.js');
{
  const svg = dok.sitePlanSVG();
  writeFileSync(OUT + 'dok-situacija.svg', svg);
  writeFileSync(OUT + 'dok-situacija.png', await sharp(Buffer.from(svg.replace(/width="100%" height="100%"/, 'width="1400" height="950"'))).png().toBuffer());
  console.log('  ✓ dok-situacija.png');
}
{
  const docs = dok.buildDocSet();
  const d0 = docs.find(x => x.kind === 'view');
  const tb = dok.titleBlockHTML(d0);
  // izrišemo glavo risbe kot tabelo (isti HTML kot v aplikaciji)
  const rows = [...tb.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  const W = 1500, H = 330;
  const canvas = createCanvas(W, H);
  const c2 = canvas.getContext('2d');
  c2.fillStyle = '#fff'; c2.fillRect(0, 0, W, H);
  c2.strokeStyle = '#111'; c2.lineWidth = 2; c2.strokeRect(10, 10, W - 20, H - 20);
  c2.fillStyle = '#111'; c2.font = 'bold 15px sans-serif';
  c2.fillText('STANDARDNA GLAVA RISBE', 24, 40);
  const cols = [130, 330, 130, 330, 130, 330];
  let y = 70;
  for (let r = 0; r * 6 < rows.length; r++) {
    let x = 24;
    for (let c = 0; c < 6; c++) {
      const v = rows[r * 6 + c] || '';
      c2.fillStyle = c % 2 === 0 ? '#eef2f7' : '#fff';
      c2.fillRect(x, y - 16, cols[c], 34);
      c2.strokeStyle = '#888'; c2.lineWidth = 1; c2.strokeRect(x, y - 16, cols[c], 34);
      c2.fillStyle = c % 2 === 0 ? '#333' : '#111';
      c2.font = c % 2 === 0 ? 'bold 12px sans-serif' : '13px sans-serif';
      c2.fillText(String(v).slice(0, 40), x + 6, y + 5);
      x += cols[c];
    }
    y += 34;
  }
  writeFileSync(OUT + 'dok-glava-risbe.png', canvas.toBuffer('image/png'));
  console.log('  ✓ dok-glava-risbe.png');
}

// ---- 7) kontrola + ponudba -> PNG ----
console.log('Kontrola in ponudba:');
const { runChecks } = await import('../../js/kontrola.js');
const { computeOffer } = await import('../../js/pisarna.js');
{
  const res = runChecks();
  const W = 1700, rowH = 30, H = 110 + res.length * rowH + 40;
  const canvas = createCanvas(W, H);
  const c2 = canvas.getContext('2d');
  c2.fillStyle = '#fff'; c2.fillRect(0, 0, W, H);
  c2.fillStyle = '#111'; c2.font = 'bold 16px sans-serif';
  c2.fillText('KONTROLA PRAVILNOSTI PRED IZDAJO RISBE', 20, 34);
  const counts = { ok: 0, ocenjeno: 0, pregled: 0 };
  res.forEach(r => counts[r.status]++);
  c2.font = '13px sans-serif';
  c2.fillText(`preverjeno: ${counts.ok} · ocenjeno: ${counts.ocenjeno} · potrebuje pregled projektanta/statika: ${counts.pregled}`, 20, 58);
  c2.fillStyle = '#666'; c2.font = 'bold 11px sans-serif';
  c2.fillText('KONTROLA', 42, 82); c2.fillText('STATUS', 500, 82);
  c2.fillText('UGOTOVITEV', 620, 82); c2.fillText('PRIPOROČENI UKREP', 1130, 82);
  let y = 104;
  for (const r of res) {
    const col = r.status === 'ok' ? '#16a34a' : r.status === 'ocenjeno' ? '#d97706' : '#dc2626';
    const lbl = r.status === 'ok' ? 'PREVERJENO' : r.status === 'ocenjeno' ? 'OCENJENO' : 'PREGLED';
    c2.fillStyle = '#f8fafc'; c2.fillRect(20, y - 16, W - 40, 26);
    c2.fillStyle = col; c2.fillRect(24, y - 13, 10, 20);
    c2.fillStyle = '#111'; c2.font = 'bold 12px sans-serif';
    c2.fillText(r.name.slice(0, 55), 42, y + 2);
    c2.fillStyle = col; c2.font = 'bold 11px sans-serif';
    c2.fillText(lbl, 500, y + 2);
    c2.fillStyle = '#555'; c2.font = '11px sans-serif';
    c2.fillText(r.detail.slice(0, 62), 620, y + 2);
    c2.fillStyle = r.fix ? '#1d4ed8' : '#aaa'; c2.font = '11px sans-serif';
    c2.fillText((r.fix ? '→ ' + r.fix : '—').slice(0, 68), 1130, y + 2);
    y += rowH;
  }
  writeFileSync(OUT + 'kontrola-porocilo.png', canvas.toBuffer('image/png'));
  console.log('  ✓ kontrola-porocilo.png');
}
{
  const off = computeOffer();
  const rows = off.items.slice(0, 16);
  const W = 1300, rowH = 28, H = 110 + rows.length * rowH + 60;
  const canvas = createCanvas(W, H);
  const c2 = canvas.getContext('2d');
  c2.fillStyle = '#fff'; c2.fillRect(0, 0, W, H);
  c2.fillStyle = '#111'; c2.font = 'bold 15px sans-serif';
  c2.fillText(`PONUDBA – naročilo ${state.order?.number || ''} · ${state.order?.customer || ''}`, 20, 32);
  const heads = ['Št', 'Koda', 'Naziv', 'Kol.', 'En.', 'Cena', 'Vrednost'];
  const cols = [40, 120, 480, 90, 60, 120, 130];
  let x = 20, y = 62;
  c2.font = 'bold 11px sans-serif'; c2.fillStyle = '#eef2f7'; c2.fillRect(20, y - 16, W - 40, 24);
  c2.fillStyle = '#333';
  heads.forEach((h, i) => { c2.fillText(h, x + 4, y); x += cols[i]; });
  y += 12;
  c2.font = '12px sans-serif';
  for (const r of rows) {
    x = 20;
    const vals = [r.pos, r.code, r.name.slice(0, 40), String(r.qty).replace('.', ','), r.unit, String(r.cena).replace('.', ',') + ' ' + r.cenaUnit, String(r.total).replace('.', ',')];
    vals.forEach((v, i) => {
      c2.fillStyle = i === 1 ? '#1d4ed8' : '#222';
      c2.fillText(String(v).slice(0, 42), x + 4, y + 14);
      x += cols[i];
    });
    c2.strokeStyle = '#e5e7eb'; c2.beginPath(); c2.moveTo(20, y + 20); c2.lineTo(W - 20, y + 20); c2.stroke();
    y += rowH;
  }
  c2.fillStyle = '#111'; c2.font = 'bold 13px sans-serif';
  c2.fillText(`NETO ${String(off.net).replace('.', ',')} € · DDV ${String(off.ddv).replace('.', ',')} € · SKUPAJ ${String(off.total).replace('.', ',')} €`, 20, y + 34);
  writeFileSync(OUT + 'ponudba-pregled.png', canvas.toBuffer('image/png'));
  console.log('  ✓ ponudba-pregled.png');
}

console.log('Konec. Izhodi v', OUT);
