// Modul za WPC ograje: lomljena ograja (več odsekov s spremembami smeri), vrata/prehodi,
// nakloni in višinske razlike, trije načini pritrditve (v tla / ob rob / v steno).
// KLJUČNO: razpored stebrov po lomljeni ograji BREZ dvojnega štetja vogalov – vsak vogal
// ima EN steber in EN vogalni element.
import { round, clamp, DEG, dist, uid, bbox } from './geometry.js';
import { state, profileById, undo, applyGenerated, commit } from './state.js';
import { genPreviewSVG } from './draw.js';
import { DISCLAIMER, proofHTML } from './norms.js';
import { symbolEntities } from './symbols.js';
import { elBox, finalizeModel } from './model3d.js';
import { estimateGenPrice } from './output.js';

let idc = 0;
const nid = (p) => `${p}-${Date.now().toString(36)}-${(idc++).toString(36)}`;
const P = (x, y) => ({ p: { x, y } });
const dn = (v, d = 0) => String(d ? Number(v).toFixed(d) : Math.round(v)).replace('.', ',');
const num = (v, dd) => (v != null && v !== '' && isFinite(+v) ? +v : dd);
function L(a, b, layer, compId, role, genKey, extra = {}) {
  return Object.assign({ id: nid('e'), type: 'line', layer, pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], componentId: compId || null, meta: { genKey, role, confidence: 'measured' } }, extra);
}
function R(x1, y1, x2, y2, layer, compId, role, genKey, extra = {}) {
  return Object.assign({ id: nid('e'), type: 'rect', layer, pts: [{ x: Math.min(x1, x2), y: Math.min(y1, y2) }, { x: Math.max(x1, x2), y: Math.max(y1, y2) }], componentId: compId || null, meta: { genKey, role, confidence: 'measured' } }, extra);
}
function dim(type, refs, opts = {}) {
  return Object.assign({ id: nid('d'), type, refs, layer: 'l-kote', off: 400, side: 1 }, opts);
}
function T(p, text, height = 130, layer = 'l-oznake', genKey = 'wpcfence') {
  return { id: nid('e'), type: 'text', layer, pts: [{ x: p.x, y: p.y }], text, height, meta: { genKey, role: 'label' } };
}

// ---- geometrija lomljene črte ----
export function polylineFromSegments(segments) {
  let dir = 0;
  const pts = [{ x: 0, y: 0 }];
  const dirs = [];
  const lens = [];
  for (const s of segments) {
    dirs.push(dir);
    const len = Math.max(200, num(s.length, 5000));
    lens.push(len);
    const last = pts[pts.length - 1];
    pts.push({ x: last.x + Math.cos(dir) * len, y: last.y + Math.sin(dir) * len });
    dir += (num(s.angle, 0) * DEG);
  }
  return { pts, dirs, lens };
}

// ---- razpored stebrov BREZ dvojnega štetja (ključni algoritem) ----
// Vrne: posts (globalne točke, vrste), bays (odseki med stebri za deske), gates (veljavna vrata).
export function layoutFencePosts(segments, spacingMax, gates = []) {
  const { pts, dirs, lens } = polylineFromSegments(segments);
  const raw = [];   // {x, y, seg, t, kind}
  const bays = [];
  const effGates = [];
  const gateIssues = [];
  for (const g of gates) {
    const seg = (+g.segment || 0);
    if (seg < 0 || seg >= segments.length) {
      gateIssues.push({
        segment: seg + 1,
        pos: Math.round(+g.pos || 0),
        width: Math.round(+g.width || 0),
        reason: `odsek ${seg + 1} ne obstaja (na voljo 1–${segments.length})`,
      });
    } else if (!(+g.width > 200) || !isFinite(+g.width)) {
      gateIssues.push({
        segment: seg + 1,
        pos: Math.round(+g.pos || 0),
        width: Math.round(+g.width || 0),
        reason: 'širina vrat mora biti večja od 200 mm',
      });
    }
  }
  for (let i = 0; i < segments.length; i++) {
    const len = lens[i];
    const segSpacingMax = clamp(+segments[i]?.postSpacingMax || +segments[i]?.spacingMax || +spacingMax || 1800, 400, 5000);
    const segGatesRaw = gates.filter(g => (+g.segment || 0) === i && +g.width > 200);
    const segGates = segGatesRaw
      .map(g => ({
        pos: clamp(+g.pos || 0, 0, len),
        rawPos: +g.pos || 0,
        width: +g.width,
        type: g.type || 'walk',
      }))
      .filter(g => {
        const ok = g.pos + g.width < len - 100 && g.pos > 100;
        if (!ok) {
          gateIssues.push({
            segment: i + 1,
            pos: Math.round(g.rawPos),
            width: Math.round(g.width),
            reason: g.pos <= 100
              ? 'položaj je preblizu začetka odseka (min 100 mm)'
              : (g.pos + g.width >= len - 100 ? 'vrata segajo preblizu konca odseka (min 100 mm roba)' : 'neveljavna lega'),
          });
        }
        return ok;
      })
      .sort((a, b) => a.pos - b.pos);
    // ENAKOMERNA POLJA CEZ CELOTEN ODSEK: vrata stojijo na mejah polj.
    // Tako so vsa polja enaka in se verige kotov zapirajo natanko do skupne kote
    // (npr. 8400 − 1000 vrat = 4 × 1850; 5200 = 3 × 1733,33 -> 1733 + 1733 + 1734).
    const gateTotal = segGates.reduce((s, g) => s + g.width, 0);
    const usable = Math.max(1, len - gateTotal);
    const requestedBayCount = Number.isFinite(+segments[i]?.bayCount) && +segments[i].bayCount >= 1 ? Math.round(+segments[i].bayCount) : null;
    const customWidths = Array.isArray(segments[i]?.bayWidths) ? segments[i].bayWidths.map(v => Math.max(100, +v || 0)).filter(v => v > 0) : null;
    let n;
    let fieldWidths;
    if (customWidths && customWidths.length >= 1) {
      n = clamp(customWidths.length, 1, 60);
      const slice = customWidths.slice(0, n).map(w => Math.max(100, w));
      const fixed = slice.slice(0, -1).reduce((a, b) => a + b, 0);
      const last = usable - fixed;
      if (last >= 100 || slice.length === 1) {
        fieldWidths = slice.length === 1 ? [usable] : [...slice.slice(0, -1), last];
      } else {
        const sum = slice.reduce((a, b) => a + b, 0) || 1;
        fieldWidths = slice.map(w => (w / sum) * usable);
        fieldWidths[fieldWidths.length - 1] += (usable - fieldWidths.reduce((a, b) => a + b, 0));
      }
    } else {
      n = requestedBayCount ? clamp(requestedBayCount, 1, 60) : Math.max(1, Math.ceil(usable / segSpacingMax));
      const uniform = usable / n;
      fieldWidths = Array.from({ length: n }, () => uniform);
    }
    // kumulativne meje polj (v prostoru brez vrat)
    const boundaries = [0];
    for (let k = 0; k < n; k++) boundaries.push(boundaries[k] + fieldWidths[k]);
    // vsaka vrata na svojo najbližjo mejo polja (vsaj eno polje ob vsaki strani)
    const taken = new Set();
    const placed = segGates.map(g => {
      let bestK = 0; let bestDist = Infinity;
      for (let k = 0; k <= n; k++) {
        const d = Math.abs(g.pos - boundaries[k]);
        if (d < bestDist) { bestDist = d; bestK = k; }
      }
      let k = bestK;
      const lo = n > 1 ? 1 : 0, hi = n > 1 ? n - 1 : 0;
      k = clamp(k, lo, hi);
      while (taken.has(k) && k < hi) k++;
      while (taken.has(k) && k > lo) k--;
      taken.add(k);
      return { ...g, k };
    }).sort((a, b) => a.k - b.k);
    const pushPost = (t, kind) => {
      const px = pts[i].x + Math.cos(dirs[i]) * t;
      const py = pts[i].y + Math.sin(dirs[i]) * t;
      raw.push({ x: px, y: py, seg: i, t, kind });
    };
    let cur = 0, gi = 0;
    for (let f = 0; f <= n; f++) {
      while (gi < placed.length && placed[gi].k === f) {
        const g = placed[gi];
        pushPost(cur, 'gate');
        cur += g.width;
        pushPost(cur, 'gate');
        effGates.push({ segment: i, pos: cur - g.width, width: g.width, type: g.type || 'walk' });
        gi++;
      }
      if (f === n) break;
      const fw = fieldWidths[f];
      const from = cur;
      bays.push({ seg: i, from, to: from + fw, len: fw });
      pushPost(from, from < 1 ? 'end' : 'mid');
      pushPost(from + fw, Math.abs(from + fw - len) < 1 ? 'end' : 'mid');
      cur = from + fw;
    }
  }
  // deduplikacija: vogalni stebri so skupni dvema odsekoma -> štejejo se ENKRAT
  const posts = [];
  for (const p of raw) {
    const found = posts.find(q => dist(q, p) < 2);
    if (found) {
      found.kind = found.kind === 'end' && p.kind === 'end' ? 'corner' : (found.kind === 'corner' ? 'corner' : p.kind);
    } else {
      posts.push({ ...p });
    }
  }
  // vogali = notranja vozlišča lomljene črte
  const corners = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const v = pts[i];
    const post = posts.find(q => dist(q, v) < 2);
    if (post) { post.kind = 'corner'; corners.push({ x: v.x, y: v.y, post, angle: num(segments[i - 1].angle, 0), segIndex: i }); }
  }
  return { posts, bays, corners, pts, dirs, lens, gates: effGates, gateIssues };
}

// ================= WPC OGRAJA =================
export function wpcFenceGeometry(o) {
  const genKey = 'wpcfence';
  // varnostne meje: ekstremni vnosi (pomota enot, AI) ne smejo zamrzniti izračuna
  const clampNotes = [];
  let segments = (o.segments || []).map(s => {
    let len = num(s.length, 5000);
    if (len > 200000) { clampNotes.push(`Dolžina odseka ${round(len)} mm je omejena na 200000 mm (200 m).`); len = 200000; }
    const mode = s.mode === 'step' ? 'step' : 'follow';
    const out = { length: len, angle: num(s.angle, 0), slope: num(s.slope, 0), mode };
    if (Number.isFinite(+s.height) && +s.height >= 400) out.height = clamp(+s.height, 400, 4000);
    if (Number.isFinite(+s.bayCount) && +s.bayCount >= 1) out.bayCount = Math.max(1, Math.min(60, Math.round(+s.bayCount)));
    if (Number.isFinite(+s.postSpacingMax) && +s.postSpacingMax >= 400) out.postSpacingMax = clamp(+s.postSpacingMax, 400, 5000);
    if (Array.isArray(s.bayWidths) && s.bayWidths.length) out.bayWidths = s.bayWidths.map(v => Math.max(100, +v || 0)).filter(v => v > 0).slice(0, 60);
    return out;
  }).filter(s => s.length > 200);
  if (segments.length > 100) { clampNotes.push(`Upoštevanih prvih 100 odsekov (skupno podanih ${segments.length}).`); segments = segments.slice(0, 100); }
  if (!segments.length) segments = [{ length: clamp(num(o.length, 8000), 300, 200000), angle: 0, slope: 0 }];
  const HH = clamp(num(o.height, 1800), 400, 4000);
  const baseH = clamp(num(o.baseHeight, 0), 0, Math.max(0, HH - 200));
  const postProfile = o.postProfile || 'jeklo-60x60';
  const postW = postProfile === 'jeklo-80x80' ? 80 : postProfile === 'wpc-profil-50x50' ? 50 : 60;
  const spacingMax = clamp(num(o.postSpacingMax, 2000), 600, 3000);
  const boardProfile = o.boardProfile || 'wpc-deska-21x140';
  const boardProfObj = profileById(boardProfile) || {};
  const boardW = boardProfObj.boardWidth || (boardProfile === 'wpc-deska-21x146' ? 146 : 140);
  const boardThick = boardProfObj.boardThick || 21;
  const existingPosts = !!o.existingPosts;
  const wpcColor = o.wpcColor || 'amazon-wood';
  const gap = num(o.gap, 5);
  const vertical = o.boardDir === 'vertical';
  const handrail = o.handrail !== false;
  const handrailH = clamp(num(o.handrailHeight, 900), 400, HH);
  const handrailPos = o.handrailPos === 'spredaj' ? 'spredaj' : 'zgoraj';
  const handrailProfile = o.handrailProfile || 'al-40x40';
  const carriers = o.carriers !== false;
  const carrierCount = clamp(num(o.carrierCount, HH > 1800 ? 3 : 2), 1, 4);
  const mount = o.mount || 'ground';      // ground = v tla, slab = ob rob, wall = v steno
  const substrate = o.substrate || 'beton';
  const finishProfiles = o.finishProfiles !== false;
  const cornerElements = o.cornerElements !== false;
  const gates = (o.gates || []).filter(g => +g.width > 200);
  const branches = (Array.isArray(o.branches) ? o.branches : []).map(b => ({
    atSegment: clamp(Math.floor(+b.atSegment || 1), 1, 999),
    atPos: Math.max(0, +b.atPos || 0),
    length: clamp(+b.length || 0, 0, 200000),
    angle: clamp(Number.isFinite(+b.angle) ? +b.angle : 90, -179, 179),
    slope: clamp(+b.slope || 0, -30, 30),
    mode: b.mode === 'step' ? 'step' : 'follow',
  })).filter(b => b.length > 200).slice(0, 20);

  const layout = layoutFencePosts(segments, spacingMax, gates);
  const { posts, bays, corners, pts, dirs, lens } = layout;
  const effGates = layout.gates;          // samo VRATA, ki dejansko obstojijo v razporedu
  const gateIssues = layout.gateIssues || [];
  const totalLen = lens.reduce((s, l) => s + l, 0);
  const gateCount = effGates.length;
  const cornerCount = corners.length;

  // Kumulativni padec terena po segmentih (pozitivna vrednost = navzdol)
  const segStartDrop = [0];
  for (let i = 0; i < segments.length; i++) {
    const sDrop = (num(segments[i].slope, 0) / 100) * lens[i];
    segStartDrop.push(segStartDrop[i] + sDrop);
  }
  const bayBoundsBySeg = segments.map((_, i) => {
    const bounds = [0, ...bays.filter(b => b.seg === i).flatMap(b => [b.from, b.to]), ...effGates.filter(g => g.segment === i).flatMap(g => [g.pos, g.pos + g.width]), lens[i]]
      .map(v => clamp(v, 0, lens[i]))
      .sort((a, b) => a - b);
    return [...new Set(bounds.map(v => Math.round(v * 1000) / 1000))];
  });
  function groundDropAt(segIndex, t) {
    const i = clamp(+segIndex || 0, 0, segments.length - 1);
    const len = lens[i] || 1;
    const tt = clamp(+t || 0, 0, len);
    const segObj = segments[i] || {};
    const slope = num(segObj.slope, 0);
    if (!slope) return segStartDrop[i] || 0;
    if ((segObj.mode || 'follow') === 'step') {
      const bounds = bayBoundsBySeg[i] || [0, len];
      // stopničasto: višina se spremeni na mejah polj/vrat (level paneli)
      let chosen = 0;
      for (let k = 0; k < bounds.length; k++) {
        if (bounds[k] <= tt + 0.5) chosen = bounds[k];
      }
      const q = clamp(chosen, 0, len);
      return (segStartDrop[i] || 0) + (slope / 100) * q;
    }
    return (segStartDrop[i] || 0) + (slope / 100) * tt;
  }
  function zAt(seg, t, zLocal) {
    return zLocal - groundDropAt(seg, t);
  }
  const edge = 40;
  const fillH = Math.max(0, HH - baseH - 2 * edge);
  const rows = vertical ? 0 : Math.max(1, Math.floor(fillH / (boardW + gap)));
  const segHH = (i) => clamp(num(segments[i]?.height, HH), 400, 4000);
  const segFillH = (i) => Math.max(0, segHH(i) - baseH - 2 * edge);
  const segRows = (i) => vertical ? 0 : Math.max(1, Math.floor(segFillH(i) / (boardW + gap)));
  const stiffenerLimit = boardProfile === 'wc-polna-128' ? 1200 : 1500;
  const wideBays = existingPosts && !vertical ? bays.filter(b => b.len > stiffenerLimit).length : 0;

  // ---- normativna preverjanja ----
  const warnings = [];
  warnings.push(...clampNotes);
  if (baseH > 0) warnings.push(`Sokl/podzidek: ${dn(baseH)} mm – deske se začnejo na višini sokla, polje polnitve ${dn(fillH)} mm.`);
  const maxStep = bays.reduce((m, b) => Math.max(m, b.len), 0);
  if (boardProfObj.verticalOnlyFence && !vertical) {
    warnings.push('GARANCIJA WOODCORE: POLNA DESKA-100 (100×12 mm) je dovoljena SAMO za pokončne ograje! Preklopite smer desk na »Navpične deske« ali izberite ROMB 67×26 z ALU cevjo / POLNA-128.');
  }
  if (boardProfObj.hasAluCore) {
    warnings.push('WoodCore sistem z notranjo ALU cevjo: montaža profila brez vstavljene aluminijaste ojačitve ni dovoljena (vključena v profil). Predvrtajte WPC Ø 4,2–4,5 mm za RF vijak 3,9 mm; ne montirajte pod +5 °C.');
  }
  if (existingPosts) {
    warnings.push(`Menjava desk na obstoječih stebričkih stranke: novi stebri in betonski temelji niso obračunani v kosovnici.${wideBays ? ` Zaradi razpona > ${stiffenerLimit} mm je v ${wideBays} poljih dodana vmesna kovinska vertikalna ojačitev.` : ''}`);
  }
  if (maxStep > 2400) warnings.push(`Največji razmik stebrov ${round(maxStep)} mm – priporočeno največ 2400 mm za višino ${HH} mm.`);
  if (HH > 2000) warnings.push(`Višina ograje ${HH} mm – preverite vetrno obremenitev in globino sidranja (statično preverjanje je obvezno).`);
  if (gap < 3) warnings.push(`Odmik med deskami ${round(gap)} mm – priporočeno 3–5 mm zaradi raztezanja WPC.`);
  if (!existingPosts && mount === 'ground') warnings.push('Pritrditev v tla: steber vkopajte najmanj 400 mm in betonirajte C25/30 (ali uporabite talno sidro).');
  if (!existingPosts && mount === 'slab') warnings.push('Pritrditev ob rob: preverite debelino plošče in uporabite kemična sidra (2 na podnožno ploščo).');
  if (!existingPosts && mount === 'wall') warnings.push(`Pritrditev v steno: za podlago »${substrate}« uporabite ustrezne vložke; preverite nosilnost zidu.`);
  if (segments.some(s => s.slope)) {
    const modes = [...new Set(segments.filter(s => s.slope).map(s => s.mode || 'follow'))];
    const modeLabel = modes.includes('step') ? 'stopničasto/sledi terenu' : 'sledi terenu';
    warnings.push(`Naklon ograje (${modeLabel}): preverite višinske razlike, vodoravnost ročaja in enakomernost vrzeli. Pri "step" načinu preverite višino stopnice na vsaki spremembi.`);
  }
  if (gateIssues.length) {
    const shown = gateIssues.slice(0, 4).map(g => `odsek ${g.segment}, pos ${g.pos} mm, širina ${g.width} mm (${g.reason})`);
    warnings.push(`Vrata izpuščena/neumeščena (${gateIssues.length}): ${shown.join(' | ')}${gateIssues.length > 4 ? ' | …' : ''}. Popravite vnos vrat.`);
  }
  if (gateCount) {
    const types = [...new Set(effGates.map(g => g.type === 'drive' ? 'vozna/dvokrilna' : 'peš/enokrilna'))];
    warnings.push(`Vrata/prehodi (${gateCount}, ${types.join(', ')}): preverite zračnost, tečaje, padajoči profil in usklajenost s stebri.`);
  }
  if (cornerCount) warnings.push(`Lomljena ograja: ${slCount(cornerCount, 'vogal', 'vogala', 'vogali', 'vogalov')} – vsak vogalni steber se šteje ENKRAT (brez dvojnega štetja).`);
  warnings.push(DISCLAIMER);

  // ---- komponente (po slojih sistema) ----
  const mk = (key, profId, name, mode, group, extra = {}) => ({
    id: nid('c'), name, profileId: profId, profileName: (profileById(profId) || {}).name || name,
    spec: extra.spec || '', mode: extra.mode || mode, unit: extra.unit || ((extra.mode || mode) === 'm' ? 'm' : 'kos'),
    stockLen: extra.stockLen || (profileById(profId) || {}).stock || 6000,
    note: extra.note || '', group, genKey, gen: 'wpcfence',
    ...(extra.qty != null ? { qty: extra.qty } : {}),
    ...(extra.formula ? { formula: extra.formula } : {}),
    ...(extra.pieceLen != null ? { pieceLen: extra.pieceLen } : {}),
  });
  const buried = existingPosts ? 0 : (mount === 'ground' ? 400 : 0);
  const postComp = mk('posts', postProfile, existingPosts ? 'Obstoječi stebri stranke (brez dobave)' : 'Stebri ograje', 'fixed', 'podkonstrukcija', {
    qty: existingPosts ? 0 : posts.length, pieceLen: HH + buried, spec: `${postW}×${postW}×${HH + buried}`,
    note: existingPosts ? `obstoječi stebri (${posts.length} mest – ni v dobavi)` : `razpored: ${posts.length} stebrov (vogali šteti enkrat)`,
  });
  const stiffenerComp = wideBays > 0 ? mk('stiffener', 'wc-ojacitev-vmesna', 'Vmesna kovinska vertikalna ojačitev', 'fixed', 'podkonstrukcija', {
    qty: wideBays, pieceLen: Math.max(300, HH - 80), stockLen: 6000, spec: `30×15×${Math.max(300, HH - 80)}`,
    note: `proti upogibu desk na obstoječih razponih > ${stiffenerLimit} mm`,
  }) : null;
  const boardComp = mk('boards', boardProfile, 'WPC deske ograje', 'kos', 'obloga', { spec: `${boardThick}×${boardW}`, note: boardProfile.startsWith('wc-') ? `odtenek: ${wpcColor}` : '' });
  const railComp = carriers ? mk('rails', 'al-40x40', 'Aluminijasti nosilci', 'kos', 'podkonstrukcija', { spec: '40×40' }) : null;
  const handrailSpec = (profileById(handrailProfile) || {}).spec || '40×40';
  const handrailStock = (profileById(handrailProfile) || {}).stock || 6000;
  const handrailComp = handrail ? mk('handrail', handrailProfile, 'Ročaj ograje', 'm', 'profili', { stockLen: handrailStock, spec: handrailSpec }) : null;
  const finishComp = finishProfiles ? mk('finish', 'zacetni-profil', 'Zaključni profili', 'm', 'profili', { stockLen: 3000 }) : null;
  const cornerComp = cornerElements && cornerCount ? mk('corner', 'vogalni-profil', 'Vogalni elementi', 'fixed', 'profili', { qty: cornerCount, pieceLen: 150, stockLen: 3000, note: '1 element na vogal (150 mm)' }) : null;
  const baseComp = baseH > 0 ? mk('base', 'sokl-beton', 'Sokl/podzidek (gradbeni, ločeno od WPC)', 'fixed', 'podlaga', {
    qty: Math.round((totalLen / 1000) * 100) / 100,
    unit: 'm',
    spec: `višina ${dn(baseH)} mm`,
    note: 'linearni metri sokla/podzidka – gradbeno delo/material (ni v WoodCore dobavi desk)',
  }) : null;
  const anchorProf = substrate === 'les' ? 'vijak-les-6x80' : 'zlepek-8x80';
  const anchorComp = existingPosts
    ? mk('anchor', 'vijak-5x60', 'Pritrdilni RF vijaki v obstoječe stebre', 'fixed', 'sidranje', {
        qty: posts.length * 4, unit: 'kos', note: 'pritrditev nosilcev na obstoječe stebričke',
      })
    : mk('anchor', mount === 'ground' ? 'beton-c25' : anchorProf, mount === 'ground' ? 'Beton za temelje stebrov' : 'Sidra / vložki', 'fixed', 'sidranje', {
        qty: mount === 'ground' ? round(posts.length * 0.09, 2) : posts.length * 2,
        unit: mount === 'ground' ? 'm³' : 'kos',
      });
  const screwComp = mk('screw', 'vijak-5x60', 'Vijaki 5×60 (deske)', 'fixed', 'pritrditev', { formula: { compId: boardComp.id, factor: 2 } });
  const clipComp = mk('clip', 'klipsa', 'Sponke in kotniki', 'fixed', 'pritrditev', { qty: posts.length * (mount === 'wall' ? 2 : 4) });
  const gateComps = gateCount ? [
    mk('gate', 'jeklo-40x40', 'Okvir vrat', 'fixed', 'podkonstrukcija', { qty: gateCount, pieceLen: 2100, stockLen: 6000 }),
    mk('hinge', 'tecaj', 'Tečaji za vrata', 'fixed', 'pritrditev', { qty: gateCount * 2, unit: 'par' }),
    mk('lock', 'kljukavn', 'Ključavnica / ročaj', 'fixed', 'pritrditev', { qty: gateCount }),
  ] : [];

  // ---- risbe ----
  const elev = { name: 'Čelni pogled ograje', entities: [], dims: [] };
  const plan = { name: 'Tloris ograje', entities: [], dims: [] };
  const side = { name: 'Stranski pogled', entities: [], dims: [] };
  const sect = { name: 'Prerez skozi steber', entities: [], dims: [] };
  const dFix = { name: 'Detajl spodnje pritrditve', entities: [], dims: [] };
  const dRail = { name: 'Detajl ročaja', entities: [], dims: [] };
  const dJoint = { name: 'Detajl spoja dveh desk', entities: [], dims: [] };
  const dCorner = { name: 'Detajl vogala', entities: [], dims: [] };
  const dAnchor = { name: 'Detajl sidranja v podlago', entities: [], dims: [] };

  const boardPieces = [];
  const model = []; // 3D model – isti podatki kot risbe
  const fixText = existingPosts ? 'obstoječi steber na objektu (brez dobave)' : (mount === 'ground' ? `betoniranje ${buried} mm (C25/30)` : mount === 'slab' ? 'podnožna plošča, 2 kemični sidri' : `kotnik + sidra (${substrate})`);
  posts.forEach((p, i) => {
    const d = groundDropAt(p.seg ?? 0, p.t ?? 0);
    model.push(elBox({
      genKey, compId: existingPosts ? null : postComp.id, name: `${existingPosts ? 'Obstoječi steber' : 'Steber'} ${i + 1}${p.kind === 'corner' ? ' (vogalni)' : ''}`,
      profileId: postProfile, profile: `${postW}×${postW}×${HH + buried}`,
      L: postW, W: postW, H: HH + buried,
      pos: { x: p.x, y: p.y, z: (HH - buried) / 2 - d },
      fixing: fixText, role: 'post',
    }));
  });
  effGates.forEach(g => {
    const i = g.segment;
    const gt = g.pos + g.width / 2;
    const a = { x: pts[i].x + Math.cos(dirs[i]) * g.pos, y: pts[i].y + Math.sin(dirs[i]) * g.pos };
    const b = { x: pts[i].x + Math.cos(dirs[i]) * (g.pos + g.width), y: pts[i].y + Math.sin(dirs[i]) * (g.pos + g.width) };
    plan.dims.push(dim('aligned', [P(a.x, a.y), P(b.x, b.y)], { off: -800, side: -1, genKey, text: String(Math.round(g.width)) }));
  });
  corners.forEach((c, i) => {
    const dCornerDrop = segStartDrop[c.segIndex] ?? 0;
    model.push(elBox({
      genKey, compId: cornerComp ? cornerComp.id : null, name: `Vogalni element ${i + 1}`,
      profileId: 'vogalni-profil', profile: '50×50',
      L: 50, W: 50, H: 150,
      pos: { x: c.x, y: c.y, z: HH - 100 - dCornerDrop },
      fixing: 'vijak 5×60 na vogalnem stebro', role: 'corner',
    }));
  });

  // ---- čelni pogled: vsak odsek kot svoj pas (niz odsekov) ----
  let x0 = 0;
  segments.forEach((s, i) => {
    const segLen = lens[i];
    const segPosts = posts.filter(p => p.seg === i || (i > 0 && p.kind === 'corner' && dist(p, pts[i]) < 2));
    const segBays = bays.filter(b => b.seg === i);
    // sokl/podzidek – označba v čelnem pogledu
    if (baseH > 0) {
      elev.entities.push(R(x0, 0, x0 + segLen, baseH, 'l-tla', null, 'base', genKey));
      elev.entities.push(L({ x: x0, y: baseH }, { x: x0 + segLen, y: baseH }, 'l-oznake', null, 'base', genKey));
      elev.entities.push(T({ x: x0 + 40, y: Math.max(40, baseH / 2) }, `SOKL ${dn(baseH)} mm`, 90));
    }
    // stebri
    const tvals = [...new Set(segBays.flatMap(b => [b.from, b.to]))].sort((a, b) => a - b);
    for (const t of tvals) {
      elev.entities.push(R(x0 + t - postW / 2, 0, x0 + t + postW / 2, segHH(i), 'l-stebri', null, 'post', genKey));
    }
    // deske po razponih
    for (const b of segBays) {
      const tMid = (b.from + b.to) / 2;
      const gx = pts[i].x + Math.cos(dirs[i]) * tMid;
      const gy = pts[i].y + Math.sin(dirs[i]) * tMid;
      const rotZ = dirs[i] * 180 / Math.PI;
        const dBay = groundDropAt(i, tMid);
        // sokl/podzidek (3D vizual) – prikaz podzidka, ne šteje se v kosovnici desk
        if (baseH > 0) {
          model.push(elBox({
            genKey, compId: baseComp ? baseComp.id : null, name: `Sokl/podzidek (odsek ${i + 1})`, profileId: null,
            profile: `sokl ${dn(baseH)} mm`, L: b.len, W: Math.max(120, postW), H: baseH,
            pos: { x: gx, y: gy, z: baseH / 2 - dBay },
            rot: { z: rotZ }, role: 'base', material: 'beton', note: 'sokl/podzidek (gradbeni element)',
          }));
        }
        if (vertical) {
          const nBoards = Math.max(1, Math.floor((b.len - 2 * edge) / (boardW + gap)));
          const stepW = (b.len - 2 * edge) / nBoards;
          for (let k = 0; k < nBoards; k++) {
            const _sFillH = segFillH(i);
            elev.entities.push(R(x0 + b.from + edge + k * stepW, baseH + edge, x0 + b.from + edge + k * stepW + stepW - gap, segHH(i) - edge, 'l-deske', boardComp.id, 'board', genKey));
            boardPieces.push(stepW - gap);
            const tBoard = b.from + edge + k * stepW + (stepW - gap) / 2;
            const tOff = tBoard - tMid;
            const dBoard = groundDropAt(i, tBoard);
            model.push(elBox({
              genKey, compId: boardComp.id, name: 'WPC deska (navpična)', profileId: boardProfile,
              profile: `21×${boardW}×${round(_sFillH)}`, L: stepW - gap, W: 21, H: _sFillH,
              pieceLen: _sFillH,
              pos: { x: gx + Math.cos(dirs[i]) * tOff, y: gy + Math.sin(dirs[i]) * tOff, z: baseH + edge + _sFillH / 2 - dBoard },
              rot: { z: rotZ }, fixing: 'vijak 5×60 v nosilec', role: 'board',
            }));
          }
        } else {
          const _sRows = segRows(i);
          for (let r = 0; r < _sRows; r++) {
            const y0 = baseH + edge + r * (boardW + gap);
            elev.entities.push(R(x0 + b.from, y0, x0 + b.to, y0 + boardW, 'l-deske', boardComp.id, 'board', genKey));
            boardPieces.push(b.len);
            model.push(elBox({
              genKey, compId: boardComp.id, name: `WPC deska (vrsta ${r + 1})`, profileId: boardProfile,
              profile: `21×${boardW}×${round(b.len)}`, L: b.len, W: 21, H: boardW,
              pieceLen: b.len,
              pos: { x: gx, y: gy, z: y0 + boardW / 2 - dBay },
              rot: { z: rotZ }, fixing: 'vijak 5×60 skozi desko v alu nosilec', role: 'board',
            }));
          }
        }
        if (carriers) {
          const _sFillHc = segFillH(i);
          for (let c = 0; c < carrierCount; c++) {
            const cz = baseH + edge + _sFillHc * ((c + 0.5) / carrierCount);
            model.push(elBox({
              genKey, compId: railComp ? railComp.id : null, name: `Alu nosilec ${c + 1}`, profileId: 'al-40x40',
              profile: `40×40×${round(b.len)}`, L: b.len, W: 40, H: 40,
              pos: { x: gx, y: gy, z: cz - dBay }, rot: { z: rotZ },
              fixing: 'vijak 5×60 skozi nosilec v steber', role: 'carrier',
            }));
          }
        }
    }
    // ročaj (čelni pogled + 3D)
    const dHandMid = groundDropAt(i, segLen / 2);
    if (handrail && handrailPos === 'zgoraj') {
      const _sHHh = segHH(i);
      elev.entities.push(R(x0, _sHHh - 60, x0 + segLen, _sHHh, 'l-letve', handrailComp ? handrailComp.id : null, 'handrail', genKey));
      model.push(elBox({
        genKey, compId: handrailComp ? handrailComp.id : null, name: `Ročaj (odsek ${i + 1})`, profileId: handrailProfile,
        profile: `40×40×${Math.round(segLen)}`, L: segLen, W: 40, H: 60,
        pos: { x: pts[i].x + Math.cos(dirs[i]) * segLen / 2, y: pts[i].y + Math.sin(dirs[i]) * segLen / 2, z: _sHHh - 30 - dHandMid },
        rot: { z: dirs[i] * 180 / Math.PI }, fixing: 'vijak 5×60 skozi ročaj v stebro', role: 'handrail',
      }));
    } else if (handrail) {
      elev.entities.push(R(x0, handrailH - 30, x0 + segLen, handrailH + 30, 'l-letve', handrailComp ? handrailComp.id : null, 'handrail', genKey));
      model.push(elBox({
        genKey, compId: handrailComp ? handrailComp.id : null, name: `Ročaj (odsek ${i + 1})`, profileId: handrailProfile,
        profile: `40×40×${Math.round(segLen)}`, L: segLen, W: 40, H: 60,
        pos: { x: pts[i].x + Math.cos(dirs[i]) * segLen / 2, y: pts[i].y + Math.sin(dirs[i]) * segLen / 2, z: handrailH - dHandMid },
        rot: { z: dirs[i] * 180 / Math.PI }, fixing: 'kotnik + vijak 5×60 v stebro', role: 'handrail',
      }));
    }
    // vrata
    for (const g of effGates.filter(g => g.segment === i)) {
      const gx = x0 + clamp(+g.pos || 0, 0, segLen);
      const gateTypeLabel = g.type === 'drive' ? 'DVOKRILNA/VOZNA' : 'ENOKRILNA/PEŠ';
      const _gHH = segHH(i);
      elev.entities.push(R(gx, 20, gx + (+g.width), _gHH - 40, 'l-stebri', gateComps[0] ? gateComps[0].id : null, 'gate', genKey));
      // shematsko krilo vrata (diagonalna opora)
      elev.entities.push(L({ x: gx + 40, y: 60 }, { x: gx + (+g.width) - 40, y: _gHH - 80 }, 'l-stebri', null, 'gate-leaf', genKey));
      elev.entities.push(L({ x: gx + 40, y: _gHH - 80 }, { x: gx + (+g.width) - 40, y: 60 }, 'l-stebri', null, 'gate-leaf', genKey));
      elev.entities.push(T({ x: gx + 60, y: _gHH + 150 }, `VRATA ${Math.round(+g.width)} mm · ${gateTypeLabel}`, 120));
      elev.entities.push(L({ x: gx + 55, y: _gHH + 120 }, { x: gx + (+g.width) / 2, y: _gHH - 40 }, 'l-oznake', null, 'leader', genKey));
      elev.dims.push(dim('h', [P(gx, -500), P(gx + (+g.width), -500)], { off: 0, side: -1, genKey, text: String(Math.round(+g.width)) }));
      const gt = g.pos + g.width / 2;
      const dGate = groundDropAt(i, gt);
      const dGatePost = groundDropAt(i, g.pos);
      const hingeLeft = g.hinge !== 'right';
      const openDeg = (Number.isFinite(+g.openDeg) ? Math.max(0, Math.min(110, +g.openDeg)) : 28);
      const openRad = openDeg * Math.PI / 180;
      const hingeT = hingeLeft ? g.pos : (g.pos + g.width);
      // swing gate leaf outward from hinge; hingeLeft => leaf extends +t, swings to one side
      const swingAng = hingeLeft ? (dirs[i] + openRad) : (dirs[i] + Math.PI - openRad);
      const leafL = +g.width;
      const leafH = segHH(i) - 60;
      const leafCx = pts[i].x + Math.cos(dirs[i]) * hingeT + Math.cos(swingAng) * (leafL / 2);
      const leafCy = pts[i].y + Math.sin(dirs[i]) * hingeT + Math.sin(swingAng) * (leafL / 2);
      const leafCz = (leafH / 2) + 20 - dGate;
      // gate leaf frame (outer)
      model.push(elBox({
        genKey, compId: gateComps[0] ? gateComps[0].id : null, name: `Vrata – krilo (${g.type === 'drive' ? 'vozna' : 'peš'}, ${hingeLeft ? 'levo' : 'desno'})`, profileId: 'jeklo-40x40',
        profile: `40×40×${Math.round(g.width)}`, L: leafL, W: 40, H: leafH,
        pos: { x: leafCx, y: leafCy, z: leafCz },
        rot: { z: swingAng * 180 / Math.PI }, fixing: 'tečaji 2× par, ključavnica', role: 'gate',
      }));
      // inner infill panel (visual leaf) - uses selected board profile for color
      const infillL = Math.max(100, leafL - 120);
      const infillH = Math.max(100, leafH - 120);
      const infillCx = pts[i].x + Math.cos(dirs[i]) * hingeT + Math.cos(swingAng) * (leafL / 2);
      const infillCy = pts[i].y + Math.sin(dirs[i]) * hingeT + Math.sin(swingAng) * (leafL / 2);
      model.push(elBox({
        genKey, compId: gateComps[0] ? gateComps[0].id : null, name: `Vrata – polnilo`, profileId: boardProfile,
        profile: `polnilo ${Math.round(infillL)}×${Math.round(infillH)}`, L: infillL, W: 18, H: infillH,
        pos: { x: infillCx, y: infillCy, z: leafCz },
        rot: { z: swingAng * 180 / Math.PI }, fixing: '', role: 'gate',
      }));
      // hinge side marker (post at hinge) - hinges
      for (const [hz, hn] of [[segHH(i) * 0.75, 'Tečaj zgornji'], [segHH(i) * 0.25, 'Tečaj spodnji']]) {
        model.push(elBox({
          genKey, compId: gateComps[1] ? gateComps[1].id : null, name: hn, profileId: 'tecaj',
          profile: 'nastavljiv', L: 80, W: 40, H: 80,
          pos: { x: pts[i].x + Math.cos(dirs[i]) * hingeT, y: pts[i].y + Math.sin(dirs[i]) * hingeT, z: hz - dGatePost },
          rot: { z: dirs[i] * 180 / Math.PI }, fixing: 'vijak M8 v steber', role: 'gate',
        }));
      }
    }
    // kote odseka
    const modeTxt = s.slope ? ` · ${s.mode === 'step' ? 'stopnica' : 'sledi terenu'}` : '';
    const _sHHe = segHH(i);
    elev.entities.push(T({ x: x0 + 60, y: _sHHe + 500 }, `ODSEK ${i + 1} · ${Math.round(segLen)} mm${s.slope ? ` · naklon ${dn(s.slope, 1)} %${modeTxt}` : ''}${_sHHe !== HH ? ` · H ${Math.round(_sHHe)} mm` : ''}`, 160));
    const dHseg = (segStartDrop[i + 1] || 0) - (segStartDrop[i] || 0);
    const parts = [];
    if (s.slope || Math.abs(dHseg) > 0.1) parts.push(`ΔH odsek ${dn(dHseg, 1)} mm`);
    if (s.slope || Math.abs(dHseg) > 0.1) parts.push(`H konec ${dn(_sHHe - (segStartDrop[i + 1] || 0), 1)} mm`);
    if (baseH > 0) parts.push(`sokl ${dn(baseH)} mm`);
    if (parts.length) elev.entities.push(T({ x: x0 + 60, y: _sHHe + 320 }, parts.join(' · '), 110));
    elev.dims.push(dim('chain', tvals.map(t => P(x0 + t, _sHHe + 1600)), { off: 0, side: 1, genKey, showTotal: true }));
    elev.dims.push(dim('h', [P(x0, -1100), P(x0 + segLen, -1100)], { off: 0, side: -1, genKey, tol: true }));
    x0 += segLen + 800;
  });
  elev.dims.push(dim('v', [P(-700, 0), P(-700, HH)], { off: 0, side: -1, genKey, text: String(HH), tol: true }));
  if (handrail) elev.dims.push(dim('v', [P(-1300, 0), P(-1300, handrailH)], { off: 0, side: -1, genKey, text: String(handrailH) }));
  const endDrop = segStartDrop[segments.length] || 0;
  if (Math.abs(endDrop) > 0.1) {
    const totalW = segments.reduce((s, seg) => s + seg.length, 0) + Math.max(0, segments.length - 1) * 800;
    elev.dims.push(dim('v', [P(totalW + 300, -endDrop), P(totalW + 300, HH - endDrop)], { off: 0, side: 1, genKey, text: String(Math.round(HH - endDrop)) }));
  }
  elev.entities.push(T({ x: 0, y: -1800 }, `Stebrov: ${posts.length} (vogali šteti enkrat) · razponov: ${bays.length + effGates.length} · vrst desk: ${rows || 'navpične'} · pritrditev: ${mount === 'ground' ? 'v tla' : mount === 'slab' ? 'ob rob' : 'v steno'}`, 150));

  // ---- tloris: lomljena ograja z globalnimi koordinatami ----
  for (let i = 0; i < pts.length - 1; i++) {
    plan.entities.push(L(pts[i], pts[i + 1], 'l-objekt', null, 'fence-line', genKey));
    const m = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
    plan.entities.push(T({ x: m.x - 250, y: m.y + 250 }, `odsek ${i + 1}: ${Math.round(lens[i])} mm`, 130));
    plan.dims.push(dim('aligned', [P(pts[i].x, pts[i].y), P(pts[i + 1].x, pts[i + 1].y)], { off: -500, side: -1, genKey }));
  }
  for (const p of posts) {
    const isCorner = p.kind === 'corner';
    plan.entities.push(R(p.x - postW / 2, p.y - postW / 2, p.x + postW / 2, p.y + postW / 2, isCorner ? 'l-izrezi' : 'l-stebri', null, 'post', genKey, isCorner ? { fill: 'rgba(147,51,234,0.25)' } : {}));
    if (isCorner) plan.entities.push(T({ x: p.x + 120, y: p.y + 120 }, 'VOGAL', 120));
  }
  // oznaka »vrata« ENKRAT na sredini vsake odprtine (ne ob vsakem vratašu)
  for (const g of effGates) {
    const t = g.pos + g.width / 2;
    const gx = pts[g.segment].x + Math.cos(dirs[g.segment]) * t;
    const gy = pts[g.segment].y + Math.sin(dirs[g.segment]) * t;
    const gateLabel = g.type === 'drive' ? 'vozna vrata' : 'vrata';
    plan.entities.push(T({ x: gx + 120, y: gy - 350 }, gateLabel, 110));
    plan.entities.push(L({ x: gx + 115, y: gy - 320 }, { x: gx, y: gy }, 'l-oznake', null, 'leader', genKey));
    // shematski prikaz krila (tloris): črta krila + lok odpiranja
    const hingeT = g.pos;
    const endT = g.pos + (+g.width);
    const hx = pts[g.segment].x + Math.cos(dirs[g.segment]) * hingeT;
    const hy = pts[g.segment].y + Math.sin(dirs[g.segment]) * hingeT;
    const ex = pts[g.segment].x + Math.cos(dirs[g.segment]) * endT;
    const ey = pts[g.segment].y + Math.sin(dirs[g.segment]) * endT;
    const ang = dirs[g.segment];
    const nx = -Math.sin(ang);
    const ny = Math.cos(ang);
    const leafW = (+g.width);
    // leaf line (open 90deg)
    const lx = hx + nx * leafW;
    const ly = hy + ny * leafW;
    plan.entities.push(L({ x: hx, y: hy }, { x: lx, y: ly }, 'l-stebri', null, 'gate-leaf', genKey, { dash: true }));
    // swing arc as polyline
    const arcPts = [];
    for (let a = 0; a <= 90; a += 15) {
      const rad = (a * Math.PI) / 180;
      arcPts.push({ x: hx + Math.cos(ang) * Math.cos(rad) * leafW + nx * Math.sin(rad) * leafW, y: hy + Math.sin(ang) * Math.cos(rad) * leafW + ny * Math.sin(rad) * leafW });
    }
    for (let i = 1; i < arcPts.length; i++) {
      plan.entities.push(L(arcPts[i - 1], arcPts[i], 'l-oznake', null, 'gate-swing', genKey, { dash: true }));
    }
    // gate post markers at opening ends
    plan.entities.push(R(hx - 35, hy - 35, hx + 35, hy + 35, 'l-stebri', null, 'gate-post', genKey));
    plan.entities.push(R(ex - 35, ey - 35, ex + 35, ey + 35, 'l-stebri', null, 'gate-post', genKey));
  }
  corners.forEach((c, i) => {
    plan.dims.push(dim('angle', [P(pts[i].x, pts[i].y), P(pts[i + 1].x, pts[i + 1].y), P(pts[i + 2].x, pts[i + 2].y)], { off: 1100, genKey, text: `${Math.abs(c.angle)}°` }));
  });
  plan.entities.push(T({ x: pts[0].x, y: pts[0].y - 900 }, `Lomljena ograja – odseki: ${segments.length} · vogali: ${cornerCount} · vogalni steber = 1 kos (brez dvojnega štetja)`, 150));

  // ---- stranski pogled (prvi odsek) ----
  const slope = num(segments[0].slope, 0);
  const drop = slope / 100 * lens[0];
  const sideMode = segments[0].mode || 'follow';
  const sideDropAt = (t) => {
    if (sideMode === 'step') {
      const bounds = (bayBoundsBySeg[0] || [0, lens[0]]).filter(v => v <= t + 0.5);
      const q = bounds.length ? bounds[bounds.length - 1] : 0;
      return (slope / 100) * q;
    }
    return (slope / 100) * t;
  };
  if (sideMode === 'step' && slope) {
    const bounds = bayBoundsBySeg[0] || [0, lens[0]];
    let prevX = -300;
    let prevY = 0;
    for (let bi = 0; bi < bounds.length - 1; bi++) {
      const xA = bounds[bi], xB = bounds[bi + 1];
      const yA = - (slope / 100) * xA;
      // horizontal ground then step
      side.entities.push(L({ x: prevX, y: prevY }, { x: xA, y: yA }, 'l-objekt', null, 'ground', genKey, { dash: true }));
      side.entities.push(L({ x: xA, y: prevY }, { x: xA, y: yA }, 'l-objekt', null, 'ground-step', genKey, { dash: true }));
      side.entities.push(L({ x: xA, y: yA }, { x: xB, y: yA }, 'l-objekt', null, 'ground', genKey, { dash: true }));
      prevX = xB; prevY = yA;
    }
    side.entities.push(L({ x: prevX, y: prevY }, { x: lens[0] + 300, y: -drop }, 'l-objekt', null, 'ground', genKey, { dash: true }));
  } else {
    side.entities.push(L({ x: -300, y: 0 }, { x: lens[0] + 300, y: -drop }, 'l-objekt', null, 'ground', genKey, { dash: true }));
  }
  for (const t of [...new Set(bays.filter(b => b.seg === 0).flatMap(b => [b.from, b.to]))].sort((a, b) => a - b)) {
    const d = sideDropAt(t);
    const yTop = HH - d;
    side.entities.push(R(t - postW / 2, -d, t + postW / 2, yTop, 'l-stebri', null, 'post', genKey));
  }
  for (const b of bays.filter(b => b.seg === 0)) {
    const dA = sideDropAt(b.from);
    const dB = sideDropAt(b.to);
    const dMid = sideMode === 'step' ? dA : (dA + dB) / 2;
    if (baseH > 0) {
      // sokl/podzidek
      if (sideMode === 'step') {
        side.entities.push(R(b.from, -dA, b.to, baseH - dA, 'l-objekt', null, 'base', genKey, { fill: 'rgba(148,163,184,0.18)' }));
      } else {
        // poševni sokl pri follow načinu
        side.entities.push(L({ x: b.from, y: -dA }, { x: b.to, y: -dB }, 'l-objekt', null, 'base', genKey, { width: 2 }));
        side.entities.push(L({ x: b.from, y: baseH - dA }, { x: b.to, y: baseH - dB }, 'l-objekt', null, 'base', genKey, { width: 2 }));
      }
    }
    for (let r = 0; r < rows; r++) {
      const y0 = baseH + edge + r * (boardW + gap);
      if (sideMode === 'step') {
        side.entities.push(L({ x: b.from, y: y0 - dA }, { x: b.to, y: y0 - dA }, 'l-deske', null, 'board', genKey, { width: boardW }));
      } else {
        side.entities.push(L({ x: b.from, y: y0 - dA }, { x: b.to, y: y0 - dB }, 'l-deske', null, 'board', genKey, { width: boardW }));
      }
    }
    if (handrail) {
      const hy = handrailPos === 'zgoraj' ? HH - 30 : handrailH;
      if (sideMode === 'step') {
        side.entities.push(L({ x: b.from, y: hy - dA }, { x: b.to, y: hy - dA }, 'l-letve', null, 'handrail', genKey, { width: 5 }));
      } else {
        side.entities.push(L({ x: b.from, y: hy - dA }, { x: b.to, y: hy - dB }, 'l-letve', null, 'handrail', genKey, { width: 5 }));
      }
    }
  }
  if (handrail) {
    const hyLabel = handrailPos === 'zgoraj' ? HH : handrailH;
    side.dims.push(dim('v', [P(lens[0] + 500, -drop), P(lens[0] + 500, hyLabel - drop)], { off: 0, side: 1, genKey, text: String(hyLabel) }));
  }
  side.dims.push(dim('v', [P(-500, 0), P(-500, HH)], { off: 0, side: -1, genKey, text: String(HH) }));
  side.dims.push(dim('h', [P(0, -700), P(lens[0], -700)], { off: 0, side: -1, genKey }));
  side.entities.push(T({ x: 0, y: HH + 400 }, `STRANSKI POGLED – odsek 1${slope ? `, naklon ${dn(slope, 1)} % (${sideMode === 'step' ? 'stopničasto' : 'sledi terenu'})` : ''}`, 150));

  // ---- prerez skozi steber ----
  sect.entities.push(R(-postW / 2, -100, postW / 2, HH, 'l-stebri', null, 'post', genKey, { fill: 'rgba(37,99,235,0.10)' }));
  if (baseH > 0) {
    sect.entities.push(R(-postW / 2 - 30, 0, postW / 2 + 30, baseH, 'l-objekt', null, 'base', genKey, { fill: 'rgba(148,163,184,0.18)' }));
    sect.entities.push(T({ x: postW / 2 + 80, y: baseH / 2 }, `sokl ${dn(baseH)} mm`, 80));
  }
  for (const sgn of [-1, 1]) {
    for (let r = 0; r < rows; r++) {
      const y0 = baseH + edge + r * (boardW + gap);
      sect.entities.push(R(sgn * (postW / 2), y0, sgn * (postW / 2 + 21), y0 + boardW, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.10)' }));
    }
    if (carriers) {
      for (let c = 0; c < carrierCount; c++) {
        const cy = baseH + edge + fillH * ((c + 0.5) / carrierCount);
        sect.entities.push(R(sgn * (postW / 2 + 21), cy - 20, sgn * (postW / 2 + 41), cy + 20, 'l-podkon', null, 'carrier', genKey, { fill: 'rgba(8,145,178,0.15)' }));
      }
    }
  }
  if (handrail) sect.entities.push(R(-postW / 2 - 30, HH, postW / 2 + 30, HH + 60, 'l-letve', null, 'handrail', genKey, { fill: 'rgba(13,148,136,0.18)' }));
  sect.dims.push(dim('h', [P(-postW / 2 - 41, -350), P(postW / 2 + 41, -350)], { off: 0, side: -1, genKey, text: `${postW}+2×62` }));
  sect.dims.push(dim('v', [P(-postW / 2 - 420, 0), P(-postW / 2 - 420, HH)], { off: 0, side: -1, genKey, text: String(HH) }));
  if (buried > 0) sect.dims.push(dim('v', [P(-postW / 2 - 420, -buried), P(-postW / 2 - 420, 0)], { off: 0, side: -1, genKey, text: String(buried) }));
  sect.dims.push(dim('h', [P(postW / 2, HH + 350), P(postW / 2 + 21, HH + 350)], { off: 0, side: 1, genKey, text: '21' }));
  sect.entities.push(T({ x: -260, y: HH + 700 }, `PREREZ SKOZI STEBER ${postW}×${postW}${carriers ? ` · alu nosilci ×${carrierCount}` : ''}`, 130));

  // ---- detajl spodnje pritrditve ----
  if (mount === 'ground') {
    dFix.entities.push(R(-90, -buried - 80, 90, HH * 0.25, 'l-stebri', null, 'post', genKey, { fill: 'rgba(37,99,235,0.10)' }));
    dFix.entities.push(R(-180, -buried - 80, 180, 0, 'l-objekt', anchorComp.id, 'footing', genKey, { fill: 'rgba(120,120,120,0.18)' }));
    dFix.entities.push(L({ x: -350, y: 0 }, { x: 350, y: 0 }, 'l-objekt', null, 'ground', genKey, { dash: true }));
    dFix.entities.push(T({ x: 260, y: -buried / 2 }, 'beton C25/30', 90));
    dFix.dims.push(dim('v', [P(320, -buried - 80), P(320, 0)], { off: 0, side: 1, genKey, text: String(buried + 80) }));
  } else if (mount === 'slab') {
    dFix.entities.push(R(-70, 20, 70, HH * 0.25, 'l-stebri', null, 'post', genKey, { fill: 'rgba(37,99,235,0.10)' }));
    dFix.entities.push(R(-160, -20, 160, 20, 'l-stebri', null, 'base-plate', genKey, { fill: 'rgba(120,120,120,0.20)' }));
    dFix.entities.push(R(-350, -140, 350, -20, 'l-objekt', null, 'slab', genKey, { fill: 'rgba(120,120,120,0.15)' }));
    for (const x of [-110, 110]) dFix.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x, y: -70 }], r: 12, componentId: anchorComp.id, meta: { genKey, role: 'anchor' } });
    dFix.dims.push(dim('h', [P(-160, 120), P(160, 120)], { off: 0, side: 1, genKey, text: '320' }));
    dFix.entities.push(T({ x: 260, y: -80 }, 'kemična sidra', 90));
  } else {
    dFix.entities.push(R(-350, -250, -120, HH * 0.25, 'l-objekt', null, 'wall', genKey, { fill: 'rgba(120,120,120,0.18)' }));
    dFix.entities.push(R(-120, 60, -20, 120, 'l-stebri', null, 'bracket', genKey, { fill: 'rgba(147,51,234,0.20)' }));
    dFix.entities.push(R(-70, 20, 70, HH * 0.25, 'l-stebri', null, 'post', genKey, { fill: 'rgba(37,99,235,0.10)' }));
    for (const y of [75, 105]) dFix.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: -70, y }], r: 10, componentId: anchorComp.id, meta: { genKey, role: 'anchor' } });
    dFix.entities.push(T({ x: -350, y: 350 }, `kotnik + sidra (${substrate})`, 90));
    dFix.dims.push(dim('h', [P(-350, -350), P(70, -350)], { off: 0, side: -1, genKey }));
  }
  dFix.entities.push(T({ x: -350, y: HH * 0.25 + 450 }, `DETAJL SPODNJE PRITRDITVE – ${mount === 'ground' ? 'v tla (betoniranje)' : mount === 'slab' ? 'ob rob (podnožna plošča)' : 'v steno (kotnik)'}`, 110));

  // ---- detajl ročaja ----
  dRail.entities.push(R(-40, -250, 40, 250, 'l-stebri', null, 'post', genKey, { fill: 'rgba(37,99,235,0.10)' }));
  dRail.entities.push(R(-90, 250, 90, 320, 'l-letve', null, 'handrail', genKey, { fill: 'rgba(13,148,136,0.20)' }));
  dRail.entities.push(R(-55, 180, 55, 250, 'l-stebri', null, 'bracket', genKey, { fill: 'rgba(147,51,234,0.18)' }));
  dRail.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: -20, y: 215 }], r: 9, componentId: screwComp.id, meta: { genKey, role: 'screw' } });
  dRail.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: 20, y: 215 }], r: 9, componentId: null, meta: { genKey, role: 'screw' } });
  dRail.entities.push(T({ x: 250, y: -450 }, `Višina namestitve ročaja: ${handrailPos === 'zgoraj' ? String(HH) + ' mm (vrh stebra)' : dn(handrailH) + ' mm'}`, 60));
  dRail.dims.push(dim('h', [P(-40, 480), P(40, 480)], { off: 0, side: 1, genKey, text: '80' }));
  dRail.entities.push(T({ x: -350, y: 620 }, `DETAJL ROČAJA – profil 40×40, višina ${handrailPos === 'zgoraj' ? 'na vrhu stebra' : dn(handrailH) + ' mm'}`, 110));

  // ---- detajl spoja dveh desk ----
  dJoint.entities.push(R(-120, -60, 120, 60, 'l-podkon', null, 'carrier', genKey, { fill: 'rgba(8,145,178,0.15)' }));
  dJoint.entities.push(R(-420, -21, -gap / 2, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dJoint.entities.push(R(gap / 2, -21, 420, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  for (const x of [-80, -150, 80, 150]) dJoint.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x, y: 0 }], r: 8, componentId: screwComp.id, meta: { genKey, role: 'screw' } });
  dJoint.dims.push(dim('h', [P(-gap / 2, 220), P(gap / 2, 220)], { off: 0, side: 1, genKey, text: String(gap) }));
  // standardni simbol varjenja na stiku deske z nosilcem (ISO 2553)
  {
    const sym = symbolEntities('weld-fillet', -250, -140, { genKey, size: '4' });
    dJoint.entities.push(...sym.map(({ meta, ...rest }) => ({ ...rest, meta: { ...meta, role: 'symbol' } })));
  }
  dJoint.dims.push(dim('h', [P(-120, -320), P(120, -320)], { off: 0, side: -1, genKey, text: '240' }));
  dJoint.entities.push(T({ x: -420, y: 380 }, `DETAJL SPOJA DVEH DESK – spoj nad nosilcem, reža ${gap} mm, vijaki 5×60`, 110));

  // ---- detajl vogala ----
  dCorner.entities.push(R(-220, -220, 20, 20, 'l-objekt', null, 'wall-a', genKey, { fill: 'rgba(120,120,120,0.15)' }));
  dCorner.entities.push(R(-20, -220, 20, 320, 'l-objekt', null, 'wall-b', genKey, { fill: 'rgba(120,120,120,0.10)' }));
  dCorner.entities.push(R(-60, -60, 60, 60, 'l-stebri', null, 'post', genKey, { fill: 'rgba(37,99,235,0.15)' }));
  dCorner.entities.push(R(60, -21, 360, 21, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dCorner.entities.push(R(-21, 60, 21, 360, 'l-deske', null, 'board', genKey, { fill: 'rgba(22,163,74,0.12)' }));
  dCorner.entities.push(R(45, 45, 105, 105, 'l-letve', null, 'corner-profile', genKey, { fill: 'rgba(147,51,234,0.25)' }));
  dCorner.entities.push(T({ x: 140, y: 160 }, 'vogalni element', 80));
  dCorner.entities.push(T({ x: -220, y: 460 }, 'DETAJL VOGALA – 1 vogalni steber = 1 vogalni element (brez dvojnega štetja)', 110));
  dCorner.dims.push(dim('angle', [P(360, 0), P(0, 0), P(0, 360)], { off: 520, genKey, text: '90°' }));

  // ---- detajl sidranja v podlago (tri možnosti) ----
  const anchorSchemes = [
    { x: 0, label: 'BETON', prof: 'zlepek-8x80' },
    { x: 1100, label: 'OPEKA', prof: 'zlepek-8x80' },
    { x: 2200, label: 'LES', prof: 'vijak-les-6x80' },
  ];
  anchorSchemes.forEach((a, i) => {
    dAnchor.entities.push(R(a.x - 200, -160, a.x + 200, 0, 'l-objekt', null, 'substrate', genKey, { fill: i === 2 ? 'rgba(180,120,60,0.15)' : 'rgba(120,120,120,0.15)' }));
    dAnchor.entities.push(R(a.x - 35, 0, a.x + 35, 180, 'l-stebri', i === 0 ? anchorComp.id : null, 'post', genKey, { fill: 'rgba(37,99,235,0.10)' }));
    dAnchor.entities.push({ id: nid('e'), type: 'circle', layer: 'l-pritrditev', pts: [{ x: a.x, y: -80 }], r: 14, componentId: null, meta: { genKey, role: 'anchor' } });
    dAnchor.entities.push(T({ x: a.x - 200, y: 280 }, a.label, 110));
  });
  dAnchor.dims.push(dim('h', [P(-40, -280), P(40, -280)], { off: 0, side: -1, genKey, text: '80' }));
  dAnchor.entities.push(T({ x: -200, y: -520 }, 'beton: vložek + vijak 8×80 (betoniranje) · opeka: kemični vložek 10×80 · les: lesni vijak 6×80', 75));
  dAnchor.entities.push(T({ x: -200, y: 520 }, `DETAJL SIDRANJA V PODLAGO – izbrano: ${mount === 'ground' ? 'beton (v tla)' : substrate}`, 110));

  // ---- terenski profil (vsi odseki) ----
  const profile = { name: 'Terenski profil ograje', entities: [], dims: [] };
  {
    let cx = 0;
    let prevDrop = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const len = lens[i];
      const d0 = segStartDrop[i];
      const d1 = segStartDrop[i + 1];
      const mode = s.mode || 'follow';
      // tla
      if (mode === 'step' && s.slope) {
        const bounds = (bayBoundsBySeg[i] || [0, len]);
        for (let bi = 0; bi < bounds.length - 1; bi++) {
          const a = bounds[bi], b = bounds[bi + 1];
          const da = (num(s.slope, 0) / 100) * a;
          const db = (num(s.slope, 0) / 100) * b;
          // raven odsek
          profile.entities.push(L({ x: cx + a, y: -d0 - da }, { x: cx + b, y: -d0 - da }, 'l-objekt', null, 'ground', genKey, { dash: true }));
          if (baseH > 0) profile.entities.push(L({ x: cx + a, y: baseH - d0 - da }, { x: cx + b, y: baseH - d0 - da }, 'l-oznake', null, 'base', genKey, { dash: true }));
          // stopnica navzdol/navzgor
          if (Math.abs(db - da) > 0.01) {
            profile.entities.push(L({ x: cx + b, y: -d0 - da }, { x: cx + b, y: -d0 - db }, 'l-objekt', null, 'ground-step', genKey, { dash: true }));
            if (baseH > 0) profile.entities.push(L({ x: cx + b, y: baseH - d0 - da }, { x: cx + b, y: baseH - d0 - db }, 'l-oznake', null, 'base-step', genKey, { dash: true }));
          }
        }
      } else {
        profile.entities.push(L({ x: cx, y: -d0 }, { x: cx + len, y: -d1 }, 'l-objekt', null, 'ground', genKey, { dash: true }));
        if (baseH > 0) profile.entities.push(L({ x: cx, y: baseH - d0 }, { x: cx + len, y: baseH - d1 }, 'l-oznake', null, 'base', genKey, { dash: true }));
      }
      // vrh ograje
      if (mode === 'step' && s.slope) {
        const bounds = (bayBoundsBySeg[i] || [0, len]);
        for (let bi = 0; bi < bounds.length - 1; bi++) {
          const a = bounds[bi], b = bounds[bi + 1];
          const da = (num(s.slope, 0) / 100) * a;
          profile.entities.push(L({ x: cx + a, y: HH - d0 - da }, { x: cx + b, y: HH - d0 - da }, 'l-deske', null, 'fence-top', genKey, { width: 3 }));
        }
      } else {
        profile.entities.push(L({ x: cx, y: HH - d0 }, { x: cx + len, y: HH - d1 }, 'l-deske', null, 'fence-top', genKey, { width: 3 }));
      }
      // stebri na mejah razponov
      const tvals = [...new Set(bays.filter(b => b.seg === i).flatMap(b => [b.from, b.to]))].sort((a, b) => a - b);
      for (const t of tvals) {
        const d = groundDropAt(i, t);
        profile.entities.push(R(cx + t - postW / 2, -d, cx + t + postW / 2, HH - d, 'l-stebri', null, 'post', genKey));
      }
      // oznaka odseka
      profile.entities.push(T({ x: cx + 60, y: HH - d0 + 350 }, `ODSEK ${i + 1} · ${Math.round(len)} mm${s.slope ? ` · ${dn(s.slope, 1)}% ${mode === 'step' ? 'step' : 'follow'}` : ''}`, 130));
      // dim dolžina
      profile.dims.push(dim('h', [P(cx, -Math.max(d0, d1) - 500), P(cx + len, -Math.max(d0, d1) - 500)], { off: 0, side: -1, genKey, text: String(Math.round(len)) }));
      // višinska razlika odseka
      if (Math.abs(d1 - d0) > 0.1) {
        profile.dims.push(dim('v', [P(cx + len + 120, -d1), P(cx + len + 120, -d0)], { off: 0, side: 1, genKey, text: dn(d1 - d0, 1) }));
      }
      // meja med segmenti
      if (i < segments.length - 1) {
        profile.entities.push(L({ x: cx + len, y: -Math.max(d0, d1) - 200 }, { x: cx + len, y: HH - Math.min(d0, d1) + 200 }, 'l-kote', null, 'segment-boundary', genKey, { dash: true }));
      }
      prevDrop = d1;
      cx += len;
    }
    // skupna kota
    profile.dims.push(dim('h', [P(0, -Math.max(...segStartDrop) - 1100), P(totalLen, -Math.max(...segStartDrop) - 1100)], { off: 0, side: -1, genKey, text: `Skupaj ${Math.round(totalLen)}` }));
    // začetna višina
    profile.dims.push(dim('v', [P(-400, 0), P(-400, HH)], { off: 0, side: -1, genKey, text: String(HH) }));
    if (Math.abs(segStartDrop[segments.length]) > 0.1) {
      profile.entities.push(T({ x: 0, y: HH + 700 }, `TERENSKI PROFIL – skupni padec: ${dn(segStartDrop[segments.length], 1)} mm`, 140));
    } else {
      profile.entities.push(T({ x: 0, y: HH + 700 }, 'TERENSKI PROFIL – brez višinske razlike', 140));
    }
  }

  // ---- količine ----
  let railPieces = bays.length * (carriers ? carrierCount : 0);
  if (railComp) { railComp.qty = railPieces; railComp.pieceLen = 0; }
  const compsOut = [
    ...(existingPosts ? [] : [postComp]),
    ...(stiffenerComp ? [stiffenerComp] : []),
    boardComp,
    ...(railComp ? [railComp] : []),
    ...(handrailComp ? [handrailComp] : []),
    ...(finishComp ? [finishComp] : []),
    ...(cornerComp ? [cornerComp] : []),
    ...(baseComp ? [baseComp] : []),
    anchorComp,
    screwComp,
    clipComp,
    ...gateComps,
  ];
  let handrailLen = handrail ? totalLen : 0;

  // ---- odcepi/kraki (T/X) – enosegmentni priključki na glavno verigo ----
  const branchInfos = [];
  let extraBranchRailPieces = 0;
  let extraBranchHandrailLen = 0;
  for (let bi = 0; bi < branches.length; bi++) {
    const b = branches[bi];
    const si = Math.min(Math.max(0, b.atSegment - 1), Math.max(0, segments.length - 1));
    const at = clamp(b.atPos, 0, lens[si] || 0);
    const basePt = { x: pts[si].x + Math.cos(dirs[si]) * at, y: pts[si].y + Math.sin(dirs[si]) * at };
    const bDir = dirs[si] + (b.angle * Math.PI / 180);
    const bLen = b.length;
    // posts along branch
    const bMaxStep = spacingMax;
    const bSpans = Math.max(1, Math.ceil(bLen / bMaxStep));
    const bStep = bLen / bSpans;
    const bPosts = [];
    for (let k = 0; k <= bSpans; k++) {
      const t = Math.min(k * bStep, bLen);
      bPosts.push({ x: basePt.x + Math.cos(bDir) * t, y: basePt.y + Math.sin(bDir) * t, t, kind: (k === 0 ? 'junction' : (k === bSpans ? 'end' : 'line')) });
    }
    // plan lines
    plan.entities.push(L(basePt, { x: basePt.x + Math.cos(bDir) * bLen, y: basePt.y + Math.sin(bDir) * bLen }, 'l-objekt', null, 'branch-line', genKey));
    plan.entities.push(T({ x: basePt.x + Math.cos(bDir) * bLen * 0.5 + 120, y: basePt.y + Math.sin(bDir) * bLen * 0.5 + 120 }, `krak ${bi + 1}: ${Math.round(bLen)} mm`, 120));
    for (const p of bPosts) {
      if (p.kind === 'junction') continue; // avoid duplicate at attachment
      plan.entities.push(R(p.x - postW / 2, p.y - postW / 2, p.x + postW / 2, p.y + postW / 2, 'l-stebri', null, 'post', genKey, {}));
    }
    // bays / 3D
    const bBoardPieces = [];
    const bDrop = (num(b.slope, 0) / 100) * bLen;
    for (let k = 0; k < bPosts.length - 1; k++) {
      const p0 = bPosts[k], p1 = bPosts[k + 1];
      const bayLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midx = (p0.x + p1.x) / 2;
      const midy = (p0.y + p1.y) / 2;
      const rotZ = bDir * 180 / Math.PI;
      const d0 = (b.slope / 100) * p0.t;
      const d1 = (b.slope / 100) * p1.t;
      const dMid = (d0 + d1) / 2;
      // rails
      if (carriers) {
        const nR = carrierCount;
        for (let r = 0; r < nR; r++) {
          const z = baseH + (nR === 1 ? (HH - baseH) / 2 : (HH - baseH) * (r / (nR - 1)));
          model.push(elBox({
            genKey, compId: railComp ? railComp.id : null, name: `Nosilec (krak ${bi + 1})`, profileId: 'al-40x20', profile: `40×20×${Math.round(bayLen)}`, L: bayLen, W: 20, H: 40,
            pos: { x: midx, y: midy, z: z - dMid }, rot: { z: rotZ }, fixing: 'vijak v steber', role: 'carrier'
          }));
          extraBranchRailPieces += 1;
        }
      }
      // boards
      const usableH = Math.max(0, HH - baseH);
      const bRows = vertical ? 0 : Math.max(1, Math.floor((usableH + gap) / (boardW + gap)));
      if (!vertical) {
        for (let r = 0; r < bRows; r++) {
          const z0 = baseH + r * (boardW + gap);
          model.push(elBox({
            genKey, compId: boardComp ? boardComp.id : null, name: `WPC deska (krak ${bi + 1})`, profileId: boardProfile, profile: `${boardThick}×${boardW}×${Math.round(bayLen)}`,
            L: bayLen, W: boardThick, H: boardW, pos: { x: midx, y: midy, z: z0 + boardW / 2 - dMid }, rot: { z: rotZ }, fixing: 'sponka/vijak na nosilec', role: 'board'
          }));
          bBoardPieces.push({ len: bayLen });
        }
      } else {
        const bCount = Math.max(1, Math.floor((bayLen + gap) / (boardW + gap)));
        for (let r = 0; r < bCount; r++) {
          const tMid = Math.min(r * (boardW + gap) + boardW / 2, bayLen);
          model.push(elBox({
            genKey, compId: boardComp ? boardComp.id : null, name: `WPC deska navp. (krak ${bi + 1})`, profileId: boardProfile, profile: `${boardThick}×${boardW}×${Math.round(usableH)}`,
            L: boardThick, W: boardW, H: usableH, pos: { x: basePt.x + Math.cos(bDir) * tMid, y: basePt.y + Math.sin(bDir) * tMid, z: baseH + usableH / 2 - (b.slope / 100) * tMid }, rot: { z: rotZ }, fixing: 'vijak na nosilec', role: 'board'
          }));
          bBoardPieces.push({ len: usableH });
        }
      }
      // base/sokl
      if (baseH > 0) {
        model.push(elBox({
          genKey, compId: baseComp ? baseComp.id : null, name: `Sokl/podzidek (krak ${bi + 1})`, profileId: null,
          profile: `sokl ${dn(baseH)} mm`, L: bayLen, W: Math.max(120, postW), H: baseH,
          pos: { x: midx, y: midy, z: baseH / 2 - dMid }, rot: { z: rotZ }, role: 'base', material: 'beton', note: 'sokl/podzidek (gradbeni element)'
        }));
      }
      // handrail
      if (handrail) {
        const hy = handrailPos === 'zgoraj' ? (HH - 30) : handrailH;
        const hH = 60;
        model.push(elBox({
          genKey, compId: handrailComp ? handrailComp.id : null, name: `Ročaj (krak ${bi + 1})`, profileId: handrailProfile,
          profile: `${(profileById(handrailProfile) || {}).spec || '40×40'}×${Math.round(bayLen)}`, L: bayLen, W: 40, H: hH,
          pos: { x: midx, y: midy, z: hy - dMid }, rot: { z: rotZ }, fixing: handrailPos === 'zgoraj' ? 'vijak 5×60 skozi ročaj v stebro' : 'kotnik + vijak 5×60 v stebro', role: 'handrail'
        }));
        extraBranchHandrailLen += bayLen;
      }
    }
    // posts 3D (skip junction)
    for (const p of bPosts) {
      if (p.kind === 'junction') continue;
      const dP = (b.slope / 100) * p.t;
      model.push(elBox({
        genKey, compId: postComp ? postComp.id : null, name: `Steber (krak ${bi + 1})`, profileId: postProfile, profile: `${postW}×${postW}×${HH + buried}`,
        L: postW, W: postW, H: HH + buried, pos: { x: p.x, y: p.y, z: (HH - buried) / 2 - dP }, rot: { z: bDir * 180 / Math.PI }, fixing: mount, role: 'post'
      }));
    }
    // simple elevation marker
    elev.entities.push(T({ x: x0 + 60, y: HH + 900 }, `KRAK ${bi + 1} (odsek ${si + 1} @ ${Math.round(at)} mm): ${Math.round(bLen)} mm · kot ${dn(b.angle, 0)}°`, 140));
    branchInfos.push({ index: bi + 1, atSegment: si + 1, atPos: at, length: bLen, angle: b.angle, slope: b.slope, mode: b.mode, posts: Math.max(0, bPosts.length - 1), boardPieces: bBoardPieces.length });
  }
  if (branchInfos.length) {
    warnings.push(`Kraki/odcepi (T/X): ${branchInfos.length} – geometrija/BOM sta informativna; preveri priključke in vogale na mestu.`);
    for (const bi2 of branchInfos) {
      const segGates = (effGates || []).filter(g => g.segment === (bi2.atSegment - 1));
      for (const g of segGates) {
        const gFrom = g.pos, gTo = g.pos + g.width;
        if (bi2.atPos >= gFrom - 50 && bi2.atPos <= gTo + 50) {
          warnings.push(`Krak ${bi2.index} je postavljen na/ob vratih (odsek ${bi2.atSegment}) – preveri konflikt priključka in vrat.`);
        }
      }
    }
  }

  const extraBranchPosts = branchInfos.reduce((s,b)=>s+b.posts,0);
  const extraBranchBoards = branchInfos.reduce((s,b)=>s+b.boardPieces,0);
  const extraBranchLen = branchInfos.reduce((s,b)=>s+b.length,0);
  // posodobi fiksne količine komponent za krake (BOM konsistentnost)
  if (extraBranchPosts > 0) {
    if (!existingPosts) postComp.qty = (postComp.qty || 0) + extraBranchPosts;
    clipComp.qty = (clipComp.qty || 0) + extraBranchPosts * (mount === 'wall' ? 2 : 4);
    if (existingPosts) {
      anchorComp.qty = (anchorComp.qty || 0) + extraBranchPosts * 4;
    } else if (mount === 'ground') {
      anchorComp.qty = round((anchorComp.qty || 0) + extraBranchPosts * 0.09, 2);
    } else {
      anchorComp.qty = (anchorComp.qty || 0) + extraBranchPosts * 2;
    }
  }
  if (extraBranchLen > 0 && baseComp) {
    baseComp.qty = round((baseComp.qty || 0) + (extraBranchLen / 1000), 2);
  }
  // rail/handrail/finish/board BOM consistency for branches
  if (extraBranchRailPieces > 0 && railComp) {
    railPieces += extraBranchRailPieces;
    railComp.qty = railPieces;
  }
  if (extraBranchHandrailLen > 0) {
    handrailLen += extraBranchHandrailLen;
  }
  if (handrailComp) {
    // m-mode BOM counts 2D entities; keep explicit qty as fallback/consistency
    handrailComp.qty = round(handrailLen / 1000, 3);
  }
  if (finishComp) {
    // no 2D entities for finish profiles; keep explicit meter qty (main + branches)
    finishComp.qty = round((totalLen + extraBranchLen) / 1000, 3);
    finishComp.mode = 'fixed';
    finishComp.unit = 'm';
  }
  // board qty consistency (BOM counts entities, but set explicit qty too)
  boardComp.qty = (boardPieces.length || 0) + extraBranchBoards;
  // screw formula counts board entities automatically; keep explicit fallback
  if (screwComp && screwComp.formula) {
    screwComp.formula = { ...screwComp.formula, add: (screwComp.formula.add || 0) };
  }
  // schematske 2D entitete za deske/ročaj krakov (da BOM šteje tudi krake)
  if (extraBranchBoards > 0 || (handrail && extraBranchHandrailLen > 0)) {
    let bx = x0 + totalLen + 1200;
    for (const bi2 of branchInfos) {
      const bLen2 = bi2.length;
      const bH = HH;
      // okvir kraka v elevaciji
      elev.entities.push(R(bx, 0, bx + Math.min(bLen2, 2500), bH, 'l-objekt', null, 'branch-elev', genKey));
      elev.entities.push(T({ x: bx, y: bH + 200 }, `KRAK ${bi2.index} (shematski)`, 120));
      if (handrail && handrailComp) {
        const hy2 = handrailPos === 'zgoraj' ? (HH - 60) : (handrailH - 30);
        const hy2b = handrailPos === 'zgoraj' ? HH : (handrailH + 30);
        // use actual branch length (not clamped drawing width) so BOM m-length is correct
        elev.entities.push(R(bx + 10, hy2, bx + 10 + bLen2, hy2b, 'l-letve', handrailComp.id, 'handrail', genKey, { branch: bi2.index }));
      }
      // dodaj board entitete (štetje za BOM/vijake)
      const usableH = Math.max(0, HH - baseH);
      const bRows = vertical ? 0 : Math.max(1, Math.floor((usableH + gap) / (boardW + gap)));
      if (!vertical) {
        const bSpans2 = Math.max(1, Math.ceil(bLen2 / Math.max(600, (spacingMax || 2000))));
        const bStep2 = bLen2 / bSpans2;
        for (let k = 0; k < bSpans2; k++) {
          const bayLen2 = Math.min(bStep2, bLen2 - k * bStep2);
          for (let r = 0; r < bRows; r++) {
            const y0 = baseH + edge + r * (boardW + gap);
            elev.entities.push(R(bx + 10 + (r % 3) * 5, y0, bx + 10 + (r % 3) * 5 + Math.min(bayLen2, 2400), y0 + boardW, 'l-deske', boardComp.id, 'board', genKey, { branch: bi2.index }));
          }
        }
      } else {
        const bCount = Math.max(1, Math.floor((bLen2 + gap) / (boardW + gap)));
        const drawLen = Math.min(bLen2, 2500);
        for (let r = 0; r < bCount; r++) {
          const x = bx + 10 + r * Math.min(boardW + gap, 80);
          elev.entities.push(R(x, baseH, x + Math.min(boardW, 60), HH, 'l-deske', boardComp.id, 'board', genKey, { branch: bi2.index }));
        }
      }
      bx += Math.min(bLen2, 2500) + 800;
    }
  }

  const totalBoardPieces = boardPieces.length + extraBranchBoards;
  const totalLenAll = totalLen + extraBranchLen;
  const totalPosts = posts.length + extraBranchPosts;
  const assembly = [
    { genKey, n: 1, title: 'Izmera in lomljena ograja', desc: `Označite ${segments.length} odsekov${branchInfos.length ? ` + ${branchInfos.length} krak(ov)` : ''} (skupaj ${Math.round(totalLenAll)} mm), ${cornerCount} vogalov in ${gateCount} vratnih mest. Preverite diagonale in višinske razlike.`, items: [], tools: ['meter', 'laserski merilnik', 'vrvica'], time: 45 },
    { genKey, n: 2, title: 'Razpored stebrov', desc: `Postavite ${totalPosts} stebrov (razmik do ${round(maxStep)} mm). Vsak vogalni steber se postavi ENKRAT in služi obema odsekoma.`, items: [{ name: 'Stebri', qty: `${totalPosts} kos` }], tools: ['vrtalnik', 'libela', 'kotnik'], time: 90 },
    { genKey, n: 3, title: mount === 'ground' ? 'Sidranje v tla' : mount === 'slab' ? 'Pritrditev ob rob' : 'Pritrditev v steno', desc: mount === 'ground' ? `Betonski temelji: vkop ${buried} mm, beton C25/30.` : `Sidranje v podlago (${substrate}) – ${(posts.length + extraBranchPosts) * 2} sidernih mest.`, items: [{ name: anchorComp.name, qty: `${anchorComp.qty} ${anchorComp.unit}` }], tools: ['vrtalnik'], time: 120 },
    { genKey, n: 4, title: 'Aluminijasti nosilci', desc: carriers ? `Montirajte ${railPieces} nosilcev (${carrierCount} na razpon${extraBranchRailPieces ? `, vklj. ${extraBranchRailPieces} za krake` : ''}) in preverite vodoravnost.` : 'Nosilci niso predvideni.', items: carriers ? [{ name: 'Alu nosilci', qty: `${railPieces} kos` }] : [], tools: ['vijačnik', 'libela'], time: 90 },
    { genKey, n: 5, title: 'WPC deske', desc: `Montirajte ${totalBoardPieces} kosov desk (vrste: ${rows || 'navpične'}, reža ${gap} mm). Spoji so nad nosilci – glejte detajl spoja.`, items: [{ name: 'WPC deske', qty: `${totalBoardPieces} kos` }, { name: 'Vijaki 5×60', qty: `${totalBoardPieces * 2} kos` }], tools: ['vijačnik', 'dist. klinčki'], time: 240 },
    ...(gateCount ? [{ genKey, n: 6, title: 'Vrata', desc: `Namestite ${gateCount} vratni par: okvir, tečaji, ključavnica.`, items: [{ name: 'Okvir vrat', qty: `${gateCount} kos` }, { name: 'Tečaji', qty: `${gateCount * 2} par` }], tools: ['vijačnik', 'libela'], time: 60 }] : []),
    { genKey, n: gateCount ? 7 : 6, title: 'Ročaj in zaključki', desc: `${handrail ? `Ročaj na višini ${handrailPos === 'zgoraj' ? 'vrha' : dn(handrailH) + ' mm'}${extraBranchHandrailLen ? ` (vklj. krake)` : ''}` : 'Ročaj ni predviden'}${finishProfiles ? ', zaključni profili na začetku in koncu' : ''}${cornerCount ? `, ${cornerCount} vogalnih elementov` : ''}.`, items: finishProfiles ? [{ name: 'Zaključni profili', qty: `${Math.ceil(totalLenAll / 3000)} kos` }] : [], tools: ['vijačnik'], time: 90 },
    { genKey, n: gateCount ? 8 : 7, title: 'Kontrola', desc: 'Preverite stabilnost, reže, višino ročaja in vse pritrditve. Geometrija NE nadomesti statičnega preverjanja.', items: [], tools: [], time: 20 },
  ];

  return {
    genKey, kind: 'wpcfence', name: o.name || 'WPC ograja',
    params: o,
    views: {
      'wf-elev': { ...elev }, 'wf-plan': { ...plan }, 'wf-side': { ...side }, 'wf-profile': { ...profile }, 'wf-sect': { ...sect },
      'wf-fix': { ...dFix }, 'wf-rail': { ...dRail }, 'wf-joint': { ...dJoint },
      'wf-corner': { ...dCorner }, 'wf-anchor': { ...dAnchor },
    },
    model: finalizeModel(model),
    components: compsOut,
    assembly,
    warnings,
    summary: {
      segments: segments.length, length: round(totalLen + extraBranchLen), height: HH, baseHeight: baseH, fillHeight: round(fillH),
      posts: posts.length + extraBranchPosts, existingPosts, stiffeners: wideBays, wpcColor, corners: cornerCount, gates: gateCount,
      bays: bays.length + effGates.length, boardPieces: boardPieces.length + extraBranchBoards, rows,
      spacingMax: round(maxStep), handrailHeight: handrailH, mount, substrate,
      totalDrop: round(segStartDrop[segments.length] || 0, 1),
      modes: [...new Set(segments.map(s => s.mode || 'follow'))],
      branchCount: branchInfos.length,
      gateIssues: gateIssues.length,
    },
    reports: {
      fastening: `Sistem ograje: stebri ${postW}×${postW} (${totalPosts} kos, vogali šteti enkrat) → ${carriers ? `alu nosilci ${railPieces} kos (${carrierCount}/razpon) → ` : ''}WPC obloga ${totalBoardPieces} kos, vijaki 5×60 + sponke/kotniki. Ročaj: ${handrail ? dn(handrailH) + ' mm' : 'ni predviden'}.`,
      joints: bays.map((b, i) => ({ row: i + 1, pieces: [Math.round(b.len)], joints: [] })).slice(0, 60),
      notes: [
        `Lomljena ograja: ${slCount(segments.length, 'odsek', 'odseka', 'odseki', 'odsekov')}${branchInfos.length ? ` + ${slCount(branchInfos.length, 'krak', 'kraka', 'kraki', 'krakov')}` : ''}, ${slCount(cornerCount, 'vogal', 'vogala', 'vogali', 'vogalov')} – vogalni stebri in vogalni elementi se štejejo ENKRAT (brez dvojnega štetja).`,
        `Skupna dolžina ${Math.round(totalLenAll)} mm · stebri ${totalPosts} · razponi ${bays.length + effGates.length} (glavna) · deske ${totalBoardPieces} kosov${branchInfos.length ? ` (vklj. krake)` : ''}.`,
        `Pritrditev: ${mount === 'ground' ? 'v tla (betoniranje)' : mount === 'slab' ? 'ob rob (podnožna plošča)' : `v steno (${substrate})`}.`,
        `Spaji dveh desk so vedno nad nosilcem (glejte detajl spoja), reže ${gap} mm.`,
        ...(segStartDrop[segments.length] ? [`Teren: skupni padec ${dn(segStartDrop[segments.length], 1)} mm; načini segmentov: ${segments.map((s,i)=>`${i+1}:${s.mode || 'follow'}${s.slope ? `(${dn(s.slope,1)}%)` : ''}`).join(', ')}.`] : []),
        ...(gateIssues.length ? [`Pozor – neumeščena vrata (${gateIssues.length}): ${gateIssues.map(g=>`odsek ${g.segment} @${g.pos}mm/${g.width}mm – ${g.reason}`).join('; ')}.`] : []),
        DISCLAIMER,
      ],
    },
  };
}

// ---- enostavni vmesnik (nazaj združljiv) ----
export function fenceGeometry(o) {
  const L = num(o.length, 8000);
  const gates = [];
  const gateCount = clamp(+o.gateCount || 0, 0, 4);
  for (let i = 0; i < gateCount; i++) gates.push({ segment: 0, pos: L * 0.72 + i * ((+o.gateWidth || 1000) + 300), width: +o.gateWidth || 1000 });
  return wpcFenceGeometry({
    name: o.name, segments: [{ length: L, angle: 0, slope: 0 }], height: +o.height || 1800,
    postProfile: o.postProfile, postSpacingMax: +o.postSpacing || 2000,
    boardProfile: o.boardProfile, gap: o.gap, boardDir: o.boardDir,
    handrail: !!o.rail, handrailHeight: 900, handrailPos: 'zgoraj',
    carriers: true, mount: 'ground', gates,
    finishProfiles: true, cornerElements: false,
  });
}

function slCount(n, one, two, few, many) {
  const m = Math.abs(Math.round(+n || 0)) % 100;
  if (m === 1) return `${n} ${one}`;
  if (m === 2) return `${n} ${two}`;
  if (m === 3 || m === 4) return `${n} ${few}`;
  return `${n} ${many}`;
}
function val(id) { const e = document.getElementById(id); return e ? e.value : null; }
function chk(id) { const e = document.getElementById(id); return e ? e.checked : true; }

function parseSegmentsText(text) {
  return (text || '').split(/\r?\n/).map(l => {
    const m = l.trim().split(/[,;\t]+/);
    if (!m.length || !m[0]) return null;
    const rawMode = (m[3] != null ? String(m[3]).trim().toLowerCase() : '');
    const mode = rawMode === 'step' || rawMode === 'stopnica' ? 'step' : 'follow';
    return {
      length: parseFloat(String(m[0]).replace(',', '.')),
      angle: m[1] != null ? parseFloat(String(m[1]).replace(',', '.')) || 0 : 0,
      slope: m[2] != null ? parseFloat(String(m[2]).replace(',', '.')) || 0 : 0,
      mode,
    };
  }).filter(s => s && isFinite(s.length) && s.length > 200);
}

// STROGA validacija obrazca – NIČ lažnega uspeha: neveljaven vnos pomeni
// rdeče polje + razlog in ZAVRNJEN generiranje (prej je program tiho uporabil
// privzete vrednosti in čestital za uspeh).
export function validateFenceForm() {
  const errs = [];
  const numeric = (raw) => {
    const text = String(raw ?? '').trim();
    if (!/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(text)) return null;
    const value = Number(text.replace(',', '.'));
    return Number.isFinite(value) ? value : null;
  };
  const segments = [];
  const segText = document.getElementById('wf-segments')?.value || '';
  const lines = segText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) errs.push({ id: 'wf-segments', msg: 'Vnesite vsaj en odsek v obliki dolžina,kot,naklon (npr. 5000,90,0).' });
  if (lines.length > 100) errs.push({ id: 'wf-segments', msg: `Vnesenih je ${lines.length} odsekov; generator podpira največ 100. Zmanjšajte število odsekov.` });
  lines.forEach((line, i) => {
    const parts = line.split(/[,;\t]/).map(part => part.trim());
    let lineValid = true;
    if (parts.length > 4 || parts.some(part => part === '' && parts.indexOf(part) === 0)) {
      errs.push({ id: 'wf-segments', msg: `Vrstica ${i + 1}: uporabite do štiri polja: dolžina,kot,naklon,način (follow/step).` });
      lineValid = false;
    }
    const len = numeric(parts[0]);
    if (len == null) {
      errs.push({ id: 'wf-segments', msg: `Vrstica ${i + 1}: dolžina mora biti zapisano samo kot število v mm (npr. 5000).` });
      lineValid = false;
    } else if (len <= 200) {
      errs.push({ id: 'wf-segments', msg: `Vrstica ${i + 1}: dolžina mora biti večja od 200 mm.` });
      lineValid = false;
    } else if (len > 200000) {
      errs.push({ id: 'wf-segments', msg: `Vrstica ${i + 1}: dolžina ${round(len)} mm presega največjo podprto dolžino 200 m.` });
      lineValid = false;
    }
    for (const j of [1, 2]) {
      if (parts[j] != null && parts[j] !== '') {
        if (numeric(parts[j]) == null) {
          errs.push({ id: 'wf-segments', msg: `Vrstica ${i + 1}: ${j === 1 ? 'kot' : 'naklon'} mora biti zapisano samo kot število${j === 1 ? ' stopinj' : ' v %'}.` });
          lineValid = false;
        }
      }
    }
    if (parts[3] != null && parts[3] !== '') {
      const rawMode = String(parts[3]).trim().toLowerCase();
      const ok = ['follow', 'step', 'stopnica', 'sledi', ''].includes(rawMode);
      if (!ok) {
        errs.push({ id: 'wf-segments', msg: `Vrstica ${i + 1}: način mora biti "follow" (sledi terenu) ali "step" (stopnica).` });
        lineValid = false;
      }
    }
    segments[i] = { length: len, valid: lineValid };
  });

  const positiveFields = [
    ['wf-height', 'višina'], ['wf-post-spacing', 'največji razmik stebrov'],
    ['wf-gap', 'reža med deskami'], ['wf-handrail-height', 'višina ročaja'],
  ];
  const fieldValues = {};
  for (const [id, label] of positiveFields) {
    const raw = document.getElementById(id)?.value ?? '';
    const value = numeric(raw);
    if (value == null) {
      errs.push({ id, msg: `${label}: vnesite veljavno število brez dodatnega besedila.` });
      continue;
    }
    fieldValues[id] = value;
    if (value <= 0) errs.push({ id, msg: `${label}: vrednost mora biti večja od 0.` });
  }
  // base height is optional (0 = no plinth)
  const baseRaw = document.getElementById('wf-base-height')?.value ?? '0';
  const baseHeight = numeric(baseRaw);
  if (baseHeight == null) {
    errs.push({ id: 'wf-base-height', msg: 'Višina sokla/podzidka: vnesite veljavno število (0 = brez sokla).' });
  } else {
    fieldValues['wf-base-height'] = baseHeight;
    if (baseHeight < 0) errs.push({ id: 'wf-base-height', msg: 'Višina sokla/podzidka ne sme biti negativna.' });
  }
  // Te meje so dejanski obseg, ki ga generator uporablja (clamp); zavrnemo
  // vnos izven njega, da rezultat ne bi tiho uporabljal drugačne vrednosti.
  const height = fieldValues['wf-height'];
  const spacing = fieldValues['wf-post-spacing'];
  const handrailHeight = fieldValues['wf-handrail-height'];
  if (height > 0 && (height < 400 || height > 4000)) errs.push({ id: 'wf-height', msg: 'Generator podpira višino od 400 do 4000 mm; vnesena vrednost bi bila sicer samodejno omejena.' });
  if (spacing > 0 && (spacing < 600 || spacing > 3000)) errs.push({ id: 'wf-post-spacing', msg: 'Generator podpira največji razmik od 600 do 3000 mm; vnesena vrednost bi bila sicer samodejno omejena.' });
  if (handrailHeight > 0 && handrailHeight < 400) errs.push({ id: 'wf-handrail-height', msg: 'Generator podpira višino ročaja od 400 mm naprej; vnesena vrednost bi bila sicer samodejno omejena.' });
  if (height > 0 && handrailHeight > height) errs.push({ id: 'wf-handrail-height', msg: 'Višina ročaja ne sme presegati višine ograje.' });
  if (baseHeight != null && height > 0 && baseHeight >= height - 100) errs.push({ id: 'wf-base-height', msg: 'Višina sokla/podzidka mora biti manjša od višine ograje (pustite vsaj 100 mm za deske).' });

  const gates = [];
  const gateText = document.getElementById('wf-gates')?.value || '';
  gateText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((line, i) => {
    const parts = line.split(/[,;\t]/).map(part => part.trim());
    const [segRaw, posRaw, widthRaw] = parts;
    const segNum = numeric(segRaw);
    const pos = numeric(posRaw);
    const width = numeric(widthRaw);
    const gateType = (parts[3] || '').trim().toLowerCase();
    let valid = true;
    if ((parts.length < 3 || parts.length > 4) || segNum == null || !Number.isInteger(segNum) || pos == null || width == null) {
      errs.push({ id: 'wf-gates', msg: `Vrata ${i + 1}: pričakujem polja odsek,pozicija,širina[,tip] (npr. 1,2000,1000,walk).` });
      return;
    }
    if (parts[3] != null && parts[3] !== '') {
      const ok = ['walk', 'drive', 'pedestrian', 'enokrilna', 'dvokrilna', 'vozna', 'car'].includes(gateType);
      if (!ok) {
        errs.push({ id: 'wf-gates', msg: `Vrata ${i + 1}: tip mora biti "walk" (enokrilna/peš) ali "drive" (dvokrilna/vozna).` });
        valid = false;
      }
    }
    const segIndex = segNum - 1;
    if (segIndex < 0 || segIndex >= lines.length) {
      errs.push({ id: 'wf-gates', msg: `Vrata ${i + 1}: odsek mora biti med 1 in ${lines.length}.` });
      valid = false;
    }
    if (pos <= 100) {
      errs.push({ id: 'wf-gates', msg: `Vrata ${i + 1}: položaj mora biti več kot 100 mm od začetka odseka.` });
      valid = false;
    }
    if (width <= 200) {
      errs.push({ id: 'wf-gates', msg: `Vrata ${i + 1}: širina mora biti večja od 200 mm.` });
      valid = false;
    }
    const segment = segments[segIndex];
    if (segment && segment.valid && pos + width >= segment.length - 100) {
      errs.push({ id: 'wf-gates', msg: `Vrata ${i + 1}: položaj in širina morata pustiti več kot 100 mm do konca odseka.` });
      valid = false;
    }
    if (valid) gates.push({ segment: segIndex, pos, end: pos + width, row: i + 1 });
  });
  gates.sort((a, b) => a.segment - b.segment || a.pos - b.pos);
  for (let i = 1; i < gates.length; i++) {
    const prev = gates[i - 1], gate = gates[i];
    if (prev.segment === gate.segment && gate.pos < prev.end) {
      errs.push({ id: 'wf-gates', msg: `Vrata ${gate.row} se prekrivajo z vrati ${prev.row} na istem odseku.` });
    }
  }
  return errs;
}
const touchedFields = new Set();
function showFenceErrors(errs, force = false) {
  if (typeof document === 'undefined') return;
  for (const id of ['wf-segments', 'wf-gates', 'wf-height', 'wf-base-height', 'wf-post-spacing', 'wf-gap', 'wf-handrail-height']) {
    const inp = document.getElementById(id);
    const box = document.getElementById(id + '-err');
    // napake se pokažejo šele ob dotiku polja ali oddaji (brez rdečih polj ob zagonu)
    const mine = errs.filter(e => e.id === id && (force || touchedFields.has(id)));
    if (inp) {
      inp.classList.toggle('invalid', mine.length > 0);
      inp.setAttribute('aria-invalid', mine.length ? 'true' : 'false');
      if (mine.length) inp.setAttribute('title', mine[0].msg); else inp.removeAttribute('title');
    }
    if (box) {
      box.style.display = mine.length ? 'block' : 'none';
      box.innerHTML = mine.map(e => esc(e.msg)).join('<br>');
    }
  }
}
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function markTouched(id) {
  touchedFields.add(id);
}
function parseGatesText(text) {
  return (text || '').split(/\r?\n/).map(l => {
    const m = l.trim().split(/[,;\t]+/);
    if (m.length < 3) return null;
    const rawType = (m[3] != null ? String(m[3]).trim().toLowerCase() : '');
    const type = rawType === 'drive' || rawType === 'dvokrilna' || rawType === 'vozna' ? 'drive'
      : rawType === 'pedestrian' || rawType === 'walk' || rawType === 'enokrilna' ? 'walk'
      : (rawType || 'walk');
    return {
      segment: parseInt(m[0], 10) - 1,
      pos: parseFloat(String(m[1]).replace(',', '.')),
      width: parseFloat(String(m[2]).replace(',', '.')),
      type,
    };
  }).filter(g => g && isFinite(g.width) && g.width > 200);
}

function parseBranchesText(text) {
  return (text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const m = line.split(/[,;\t]+/).map(s => s.trim());
    const mode = (m[5] ?? 'follow').toLowerCase() === 'step' || (m[5] ?? '').toLowerCase() === 'stopnica' ? 'step' : 'follow';
    const angle = parseFloat(String(m[3] ?? '90').replace(',', '.'));
    return {
      atSegment: parseInt(m[0], 10) || 1,
      atPos: parseFloat(String(m[1] ?? '0').replace(',', '.')) || 0,
      length: parseFloat(String(m[2] ?? '0').replace(',', '.')) || 0,
      angle: Number.isFinite(angle) ? angle : 90,
      slope: parseFloat(String(m[4] ?? '0').replace(',', '.')) || 0,
      mode,
    };
  }).filter(b => b && isFinite(b.length) && b.length > 200);
}

export function paramsFromForm() {
  return {
    name: val('wf-name') || 'WPC ograja',
    segments: parseSegmentsText(val('wf-segments') || ''),
    height: parseFloat(val('wf-height')) || 1800,
    baseHeight: parseFloat(val('wf-base-height')) || 0,
    postProfile: val('wf-post-profile') || 'jeklo-60x60',
    postSpacingMax: parseFloat(val('wf-post-spacing')) || 2000,
    existingPosts: chkFalse('wf-existing-posts'),
    boardProfile: val('wf-board') || 'wpc-deska-21x140',
    wpcColor: val('wf-color') || 'amazon-wood',
    gap: parseFloat(val('wf-gap')) || 5,
    boardDir: val('wf-dir') || 'horizontal',
    handrail: chk('wf-handrail'),
    handrailHeight: parseFloat(val('wf-handrail-height')) || 900,
    handrailPos: val('wf-handrail-pos') || 'zgoraj',
    handrailProfile: val('wf-handrail-profile') || 'al-40x40',
    carriers: chk('wf-carriers'),
    carrierCount: parseInt(val('wf-carrier-count') || '2', 10),
    mount: val('wf-mount') || 'ground',
    substrate: val('wf-substrate') || 'beton',
    gates: parseGatesText(val('wf-gates') || ''),
    branches: parseBranchesText(val('wf-branches') || ''),
    finishProfiles: chk('wf-finish'),
    cornerElements: chk('wf-corner-el'),
  };
}
function chkFalse(id) { const e = document.getElementById(id); return e ? !!e.checked : false; }

function showGen(gen, previewId, warnId, notesId) {
  const pv = document.getElementById(previewId);
  if (pv) pv.innerHTML = genPreviewSVG(gen, 'wf-elev') + genPreviewSVG(gen, 'wf-plan') + genPreviewSVG(gen, 'wf-profile');
  const w = document.getElementById(warnId);
  // Ne podvajamo informativne vrstice o vogalih v opozorilnih karticah, saj je že v povzetku na desni (#wf-notes)
  const uiWarnings = (gen.warnings || []).filter(x => !x.startsWith('Lomljena ograja:'));
  if (w) w.innerHTML = uiWarnings.map(x => `<div class="warn-box">${x.replace(/</g, '&lt;')}</div>`).join('');
  const n = document.getElementById(notesId);
  if (n) {
    const s = gen.summary;
    const dropTxt = s.totalDrop ? ` · padec terena: <b>${dn(s.totalDrop, 1)} mm</b>` : '';
    const modesTxt = (s.modes || []).includes('step') ? ` · način: <b>${(s.modes || []).join('/')}</b>` : '';
    const gateIssueTxt = s.gateIssues ? ` · <span class="warn-inline">⚠ neumeščena vrata: <b>${s.gateIssues}</b></span>` : '';
    const baseTxt = s.baseHeight ? ` · sokl: <b>${dn(s.baseHeight)} mm</b>` : '';
    const branchTxt = s.branchCount ? ` · kraki T/X: <b>${s.branchCount}</b>` : '';
    n.innerHTML = `Odsekov: <b>${s.segments}</b> (lomljena ograja) · dolžina: <b>${dn(s.length)} mm</b>${dropTxt}${modesTxt}${baseTxt}${branchTxt} · stebri: <b>${s.posts}</b> (vogali šteti enkrat) · vogali: <b>${s.corners}</b> · razponi: <b>${s.bays}</b> · deske: <b>${s.boardPieces} kosov</b> · vrata: <b>${s.gates}</b>${gateIssueTxt}${(function(){ const est = estimateGenPrice(gen); return est ? ` · <span class='live-price'>material tega modula: <b>${String(est.total).replace('.', ',')} €</b> z DDV</span>` : ''; })()}` + proofHTML('wpcfence', s);
  }
}

function initFenceStructuredEditors(refresh) {
  let syncing = false;

  function parseSegRows(text) {
    return (text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
      const m = line.split(/[,;\t]+/).map(s => s.trim());
      return {
        length: m[0] ?? '',
        angle: m[1] ?? '0',
        slope: m[2] ?? '0',
        mode: (m[3] ?? 'follow').toLowerCase() === 'step' || (m[3] ?? '').toLowerCase() === 'stopnica' ? 'step' : 'follow',
      };
    });
  }
  function parseGateRows(text) {
    return (text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
      const m = line.split(/[,;\t]+/).map(s => s.trim());
      const rawType = (m[3] ?? 'walk').toLowerCase();
      const type = (rawType === 'drive' || rawType === 'dvokrilna' || rawType === 'vozna') ? 'drive' : 'walk';
      return { segment: m[0] ?? '1', pos: m[1] ?? '', width: m[2] ?? '', type };
    });
  }

  function parseBranchRows(text) {
    return (text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
      const m = line.split(/[,;\t]+/).map(s => s.trim());
      const mode = (m[5] ?? 'follow').toLowerCase() === 'step' || (m[5] ?? '').toLowerCase() === 'stopnica' ? 'step' : 'follow';
      return {
        segment: m[0] ?? '1',
        pos: m[1] ?? '0',
        length: m[2] ?? '',
        angle: m[3] ?? '90',
        slope: m[4] ?? '0',
        mode,
      };
    });
  }

  function renderSegRows() {
    const tbody = document.getElementById('wf-segments-rows');
    const ta = document.getElementById('wf-segments');
    if (!tbody || !ta) return;
    let rows = parseSegRows(ta.value);
    if (!rows.length) {
      rows = [{ length: '5000', angle: '0', slope: '0', mode: 'follow' }];
      if (!ta.value.trim()) { syncing = true; ta.value = '5000,0,0,follow'; syncing = false; }
    }
    const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
    const h0 = num(document.getElementById('wf-h0')?.value);
    const h0v = Number.isFinite(h0) ? h0 : 0;
    let cum = 0;
    tbody.innerHTML = rows.map((r, i) => {
      const len = Number.isFinite(num(r.length)) ? num(r.length) : 0;
      const slope = Number.isFinite(num(r.slope)) ? num(r.slope) : 0;
      const delta = len * (slope / 100);
      const hStart = h0v + cum;
      cum += delta;
      const hEnd = h0v + cum;
      const deltaTxt = (len > 0 && slope !== 0) ? `${delta > 0 ? '+' : ''}${dn(delta, 1)}` : '0';
      const cumTxt = `${cum > 0 ? '+' : ''}${dn(cum, 1)}`;
      const slopeWarn = Math.abs(slope) > 15 ? ' style="color:#b45309;font-weight:600"' : '';
      const hEndTxt = (len > 0 || slope !== 0 || i === 0) ? String(Math.round(hEnd * 10) / 10).replace(/\.0$/, '') : '';
      return `
      <tr>
        <td class="wf-row-num">${i + 1}</td>
        <td><input data-seg="${i}" data-k="length" inputmode="decimal" value="${esc(r.length)}" placeholder="5000"></td>
        <td><input data-seg="${i}" data-k="angle" inputmode="decimal" value="${esc(r.angle)}" placeholder="0"></td>
        <td><input data-seg="${i}" data-k="slope" inputmode="decimal" value="${esc(r.slope)}" placeholder="0"></td>
        <td><input data-seg="${i}" data-k="hend" inputmode="decimal" value="${esc(hEndTxt)}" placeholder="${esc(String(Math.round(hStart)))}" title="Končna višina terena na koncu tega odseka (mm). Sprememba samodejno preračuna naklon %."></td>
        <td><select data-seg="${i}" data-k="mode"><option value="follow"${r.mode==='follow'?' selected':''}>follow (sledi)</option><option value="step"${r.mode==='step'?' selected':''}>step (stopnica)</option></select></td>
        <td${slopeWarn}>${deltaTxt}</td>
        <td${slopeWarn}>${cumTxt}</td>
        <td class="wf-del"><button type="button" class="btn small icon" data-seg-del="${i}" title="Odstrani odsek" aria-label="Odstrani odsek">✕</button></td>
      </tr>`;
    }).join('');
    // keep gate/branch hints/validation in sync with segment lengths
    renderGateRows();
    renderBranchRows();
  }

  function renderGateRows() {
    const tbody = document.getElementById('wf-gates-rows');
    const ta = document.getElementById('wf-gates');
    const segTa = document.getElementById('wf-segments');
    if (!tbody || !ta) return;
    const rows = parseGateRows(ta.value);
    const segRows = parseSegRows(segTa?.value || '');
    tbody.innerHTML = rows.map((r, i) => {
      const segIdx = Math.max(1, parseInt(r.segment, 10) || 1);
      const segLen = +(segRows[segIdx - 1]?.length) || 0;
      const segHint = segLen > 0 ? `Odsek ${segIdx}: ${Math.round(segLen)} mm` : `Odsek ${segIdx}: (ni dolžine)`;
      const pos = +r.pos || 0;
      const w = +r.width || 0;
      const over = segLen > 0 && (pos < 0 || pos + w > segLen + 1);
      const warn = over ? ' title="Vrata presegajo dolžino odseka – preveri pozicijo/širino."' : '';
      const style = over ? ' style="background:#fff7ed"' : '';
      return `
      <tr${style}${warn}>
        <td class="wf-row-num">${i + 1}</td>
        <td><input data-gate="${i}" data-k="segment" inputmode="numeric" value="${esc(r.segment)}" placeholder="1" title="${esc(segHint)}"></td>
        <td><input data-gate="${i}" data-k="pos" inputmode="decimal" value="${esc(r.pos)}" placeholder="2000" title="${esc(segHint)} · pozicija od začetka odseka"></td>
        <td><input data-gate="${i}" data-k="width" inputmode="decimal" value="${esc(r.width)}" placeholder="1000" title="Širina vrat (mm)"></td>
        <td><select data-gate="${i}" data-k="type"><option value="walk"${r.type==='walk'?' selected':''}>walk (peš)</option><option value="drive"${r.type==='drive'?' selected':''}>drive (vozna)</option></select></td>
        <td class="wf-del"><button type="button" class="btn small icon" data-gate-del="${i}" title="Odstrani vrata" aria-label="Odstrani vrata">✕</button></td>
      </tr>`;
    }).join('');
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="padding:10px;color:#64748b">Ni vrat/prehodov. Dodaj jih po potrebi.</td></tr>`;
    }
  }

  function segRowsToText() {
    const tbody = document.getElementById('wf-segments-rows');
    if (!tbody) return '';
    return [...tbody.querySelectorAll('tr')].map(tr => {
      const get = (k) => tr.querySelector(`[data-k="${k}"]`)?.value?.trim() ?? '';
      const len = get('length'); const ang = get('angle') || '0'; const slope = get('slope') || '0'; const mode = get('mode') || 'follow';
      if (!len && !ang && !slope) return null;
      return `${len},${ang},${slope},${mode}`;
    }).filter(Boolean).join('\n');
  }
  function gateRowsToText() {
    const tbody = document.getElementById('wf-gates-rows');
    if (!tbody) return '';
    return [...tbody.querySelectorAll('tr')].map(tr => {
      const get = (k) => tr.querySelector(`[data-k="${k}"]`)?.value?.trim() ?? '';
      const seg = get('segment'); const pos = get('pos'); const width = get('width'); const type = get('type') || 'walk';
      if (!seg && !pos && !width) return null;
      return `${seg},${pos},${width},${type}`;
    }).filter(Boolean).join('\n');
  }

  function syncTextFromSegRows() {
    const ta = document.getElementById('wf-segments');
    if (!ta) return;
    syncing = true;
    ta.value = segRowsToText();
    syncing = false;
    markTouched('wf-segments');
    renderGateRows();
    refresh();
  }
  function syncTextFromGateRows() {
    const ta = document.getElementById('wf-gates');
    if (!ta) return;
    syncing = true;
    ta.value = gateRowsToText();
    syncing = false;
    markTouched('wf-gates');
    refresh();
  }

  function addSegRow() {
    const ta = document.getElementById('wf-segments');
    if (!ta) return;
    const rows = parseSegRows(ta.value);
    rows.push({ length: '4000', angle: '0', slope: '0', mode: 'follow' });
    ta.value = rows.map(r => `${r.length},${r.angle},${r.slope},${r.mode}`).join('\n');
    renderSegRows();
    renderGateRows();
    markTouched('wf-segments');
    refresh();
  }
  function addGateRow(type = 'walk') {
    const ta = document.getElementById('wf-gates');
    if (!ta) return;
    const segTa = document.getElementById('wf-segments');
    const segRows = parseSegRows(segTa?.value || '');
    const rows = parseGateRows(ta.value);
    const segIdx = rows.length ? Math.min(rows[rows.length - 1].segment || 1, Math.max(1, segRows.length)) : 1;
    const segLen = Math.max(1000, +(segRows[(segIdx - 1)]?.length) || 5000);
    const widthWanted = type === 'drive' ? 3000 : 1000;
    const width = Math.round(Math.min(widthWanted, Math.max(800, segLen - 200)));
    const maxPos = Math.max(0, segLen - width - 100);
    const pos = Math.round(Math.max(50, Math.min(maxPos, (segLen - width) / 2)));
    rows.push({ segment: String(segIdx), pos: String(pos), width: String(width), type });
    ta.value = rows.map(r => `${r.segment},${r.pos},${r.width},${r.type}`).join('\n');
    renderGateRows();
    markTouched('wf-gates');
    refresh();
  }

  function renderBranchRows() {
    const tbody = document.getElementById('wf-branches-rows');
    const ta = document.getElementById('wf-branches');
    const segTa = document.getElementById('wf-segments');
    if (!tbody || !ta) return;
    const rows = parseBranchRows(ta.value);
    const segRows = parseSegRows(segTa?.value || '');
    tbody.innerHTML = rows.map((r, i) => {
      const segIdx = Math.max(1, parseInt(r.segment, 10) || 1);
      const segLen = +(segRows[segIdx - 1]?.length) || 0;
      const segHint = segLen > 0 ? `Odsek ${segIdx}: ${Math.round(segLen)} mm` : `Odsek ${segIdx}: (ni dolžine)`;
      const modeSel = (r.mode === 'step') ? 'step' : 'follow';
      return `
      <tr>
        <td class="wf-row-num">${i + 1}</td>
        <td><input data-branch="${i}" data-k="segment" inputmode="numeric" value="${esc(r.segment)}" placeholder="1" title="${esc(segHint)}"></td>
        <td><input data-branch="${i}" data-k="pos" inputmode="decimal" value="${esc(r.pos)}" placeholder="2000" title="Pozicija od začetka odseka (mm)"></td>
        <td><input data-branch="${i}" data-k="length" inputmode="decimal" value="${esc(r.length)}" placeholder="3000" title="Dolžina kraka (mm)"></td>
        <td><input data-branch="${i}" data-k="angle" inputmode="decimal" value="${esc(r.angle)}" placeholder="90" title="Kot odcepa (°): 90 desno, -90 levo"></td>
        <td><input data-branch="${i}" data-k="slope" inputmode="decimal" value="${esc(r.slope)}" placeholder="0" title="Naklon terena (%)"></td>
        <td><select data-branch="${i}" data-k="mode"><option value="follow"${modeSel==='follow'?' selected':''}>follow</option><option value="step"${modeSel==='step'?' selected':''}>step</option></select></td>
        <td class="wf-del"><button type="button" class="btn small icon" data-branch-del="${i}" title="Odstrani krak" aria-label="Odstrani krak">✕</button></td>
      </tr>`;
    }).join('');
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="muted" style="padding:10px;color:#64748b">Ni odcepov/krakov. Dodaj T/X krak po potrebi.</td></tr>`;
    }
  }

  function branchRowsToText() {
    const tbody = document.getElementById('wf-branches-rows');
    if (!tbody) return '';
    return [...tbody.querySelectorAll('tr')].map(tr => {
      const get = (k) => tr.querySelector(`[data-k="${k}"]`)?.value?.trim() ?? '';
      const seg = get('segment'); const pos = get('pos'); const len = get('length');
      const angle = get('angle'); const slope = get('slope') || '0'; const mode = get('mode') || 'follow';
      if (!seg && !pos && !len) return null;
      return `${seg},${pos},${len},${angle},${slope},${mode}`;
    }).filter(Boolean).join('\n');
  }

  function syncTextFromBranchRows() {
    const ta = document.getElementById('wf-branches');
    if (!ta) return;
    syncing = true;
    ta.value = branchRowsToText();
    syncing = false;
    markTouched('wf-branches');
    refresh();
  }

  function addBranchRow() {
    const ta = document.getElementById('wf-branches');
    if (!ta) return;
    const segTa = document.getElementById('wf-segments');
    const segRows = parseSegRows(segTa?.value || '');
    const rows = parseBranchRows(ta.value);
    const segIdx = rows.length ? Math.min(parseInt(rows[rows.length - 1].segment, 10) || 1, Math.max(1, segRows.length)) : 1;
    const segLen = Math.max(1000, +(segRows[(segIdx - 1)]?.length) || 5000);
    const pos = Math.round(segLen / 2);
    rows.push({ segment: String(segIdx), pos: String(pos), length: '3000', angle: '90', slope: '0', mode: 'follow' });
    ta.value = rows.map(r => `${r.segment},${r.pos},${r.length},${r.angle},${r.slope},${r.mode}`).join('\n');
    renderBranchRows();
    markTouched('wf-branches');
    refresh();
  }

  // initial render
  renderSegRows();
  renderGateRows();
  renderBranchRows();

  const applyHeightEndEdit = (target) => {
    if (!target || target.getAttribute('data-k') !== 'hend') return false;
    const tr = target.closest('tr');
    const tbody = tr?.parentElement;
    if (!tr || !tbody) return false;
    const rows = [...tbody.querySelectorAll('tr')];
    const idx = rows.indexOf(tr);
    if (idx < 0) return false;
    const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
    const h0 = num(document.getElementById('wf-h0')?.value);
    let hStart = Number.isFinite(h0) ? h0 : 0;
    // compute H_start for this row from previous rows' slopes
    for (let i = 0; i < idx; i++) {
      const get = (k) => rows[i].querySelector(`[data-k="${k}"]`)?.value ?? '';
      const len = num(get('length')); const slope = num(get('slope'));
      if (Number.isFinite(len) && Number.isFinite(slope)) hStart += len * (slope / 100);
    }
    const len = num(tr.querySelector('[data-k="length"]')?.value);
    const hEnd = num(target.value);
    if (!Number.isFinite(len) || len <= 0 || !Number.isFinite(hEnd)) return false;
    const slope = ((hEnd - hStart) / len) * 100;
    const slopeInp = tr.querySelector('[data-k="slope"]');
    if (slopeInp) slopeInp.value = String(Math.round(slope * 1000) / 1000).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
    return true;
  };

  // table events
  document.getElementById('wf-segments-rows')?.addEventListener('input', (e) => {
    const t = e.target?.closest('[data-seg]');
    if (!t) return;
    if (t.getAttribute('data-k') === 'hend') { applyHeightEndEdit(t); }
    syncTextFromSegRows();
  });
  document.getElementById('wf-segments-rows')?.addEventListener('change', (e) => {
    const t = e.target?.closest('[data-seg]');
    if (!t) return;
    if (t.getAttribute('data-k') === 'hend') { applyHeightEndEdit(t); }
    syncTextFromSegRows();
    // po potrditvi vnosa osveži izračunane stolpce (H konec/ΔH/kum.) brez motenja med tipkanjem
    renderSegRows();
  });
  document.getElementById('wf-segments-rows')?.addEventListener('click', (e) => {
    const btn = e.target?.closest('[data-seg-del]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-seg-del'));
    const ta = document.getElementById('wf-segments');
    const rows = parseSegRows(ta?.value || '');
    rows.splice(idx, 1);
    ta.value = rows.map(r => `${r.length},${r.angle},${r.slope},${r.mode}`).join('\n');
    renderSegRows(); markTouched('wf-segments'); refresh();
  });

  document.getElementById('wf-gates-rows')?.addEventListener('input', (e) => {
    if (e.target?.closest('[data-gate]')) syncTextFromGateRows();
  });
  document.getElementById('wf-gates-rows')?.addEventListener('change', (e) => {
    if (e.target?.closest('[data-gate]')) { syncTextFromGateRows(); renderGateRows(); }
  });
  document.getElementById('wf-gates-rows')?.addEventListener('click', (e) => {
    const btn = e.target?.closest('[data-gate-del]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-gate-del'));
    const ta = document.getElementById('wf-gates');
    const rows = parseGateRows(ta?.value || '');
    rows.splice(idx, 1);
    ta.value = rows.map(r => `${r.segment},${r.pos},${r.width},${r.type}`).join('\n');
    renderGateRows(); markTouched('wf-gates'); refresh();
  });

  document.getElementById('wf-seg-add')?.addEventListener('click', addSegRow);
  document.getElementById('wf-gate-add')?.addEventListener('click', () => addGateRow('walk'));
  document.getElementById('wf-gate-add-drive')?.addEventListener('click', () => addGateRow('drive'));

  document.getElementById('wf-branches-rows')?.addEventListener('input', (e) => {
    if (e.target?.closest('[data-branch]')) syncTextFromBranchRows();
  });
  document.getElementById('wf-branches-rows')?.addEventListener('change', (e) => {
    if (e.target?.closest('[data-branch]')) { syncTextFromBranchRows(); renderBranchRows(); }
  });
  document.getElementById('wf-branches-rows')?.addEventListener('click', (e) => {
    const btn = e.target?.closest('[data-branch-del]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-branch-del'));
    const ta = document.getElementById('wf-branches');
    const rows = parseBranchRows(ta?.value || '');
    rows.splice(idx, 1);
    ta.value = rows.map(r => `${r.segment},${r.pos},${r.length},${r.angle},${r.slope},${r.mode}`).join('\n');
    renderBranchRows(); markTouched('wf-branches'); refresh();
  });
  document.getElementById('wf-branch-add')?.addEventListener('click', addBranchRow);
  document.getElementById('wf-seg-from-chain')?.addEventListener('click', () => {
    const chainBtn = document.getElementById('chain-to-gen');
    if (chainBtn) chainBtn.click();
    else {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Odpri modul Meritve in najprej zgradi verigo.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    }
  });

  // textarea -> table sync (manual/raw mode)
  document.getElementById('wf-segments')?.addEventListener('input', () => { if (!syncing) { renderSegRows(); renderGateRows(); renderBranchRows(); } });
  document.getElementById('wf-segments')?.addEventListener('change', () => { if (!syncing) { renderSegRows(); renderGateRows(); renderBranchRows(); } });
  document.getElementById('wf-gates')?.addEventListener('input', () => { if (!syncing) renderGateRows(); });
  document.getElementById('wf-gates')?.addEventListener('change', () => { if (!syncing) renderGateRows(); });
  document.getElementById('wf-branches')?.addEventListener('input', () => { if (!syncing) renderBranchRows(); });
  document.getElementById('wf-branches')?.addEventListener('change', () => { if (!syncing) renderBranchRows(); });

  // višinski način: sprememba H0 samo prerenderira H-konec (naklon ostane vir resnice)
  document.getElementById('wf-h0')?.addEventListener('input', () => { renderSegRows(); refresh(); });
  document.getElementById('wf-h0')?.addEventListener('change', () => { renderSegRows(); refresh(); });

  document.getElementById('wf-distribute-slope')?.addEventListener('click', () => {
    const ta = document.getElementById('wf-segments');
    if (!ta) return;
    const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
    const h0 = num(document.getElementById('wf-h0')?.value);
    const hk = num(document.getElementById('wf-hend-total')?.value);
    if (!Number.isFinite(h0) || !Number.isFinite(hk)) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Vnesi veljavni H0 in Hk (mm) za linearno porazdelitev padca.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4200); }
      return;
    }
    const rows = parseSegRows(ta.value);
    if (!rows.length) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Najprej dodaj vsaj en odsek ograje.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
      return;
    }
    const totalLen = rows.reduce((sum, r) => { const L = num(r.length); return sum + (Number.isFinite(L) && L > 0 ? L : 0); }, 0);
    if (totalLen <= 0) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Skupna dolžina odsekov mora biti večja od 0.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
      return;
    }
    const slopePct = ((hk - h0) / totalLen) * 100;
    const slopeTxt = String(Math.round(slopePct * 1000) / 1000).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
    const next = rows.map(r => ({ ...r, slope: slopeTxt }));
    syncing = true;
    ta.value = next.map(r => `${r.length},${r.angle},${r.slope},${r.mode}`).join('\n');
    syncing = false;
    renderSegRows();
    markTouched('wf-segments');
    refresh();
    const t = document.getElementById('toast');
    if (t) { t.textContent = `Padec porazdeljen linearno: naklon ${slopeTxt} % (ΔH ${(hk-h0) > 0 ? '+' : ''}${dn(hk-h0, 1)} mm / ${dn(totalLen, 0)} mm).`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4500); }
  });

  return { renderSegRows, renderGateRows, renderBranchRows };
}

export function initFence() {
  const refresh = () => {
    showFenceErrors(validateFenceForm(), false); // napake le za dotaknjena polja
    showGen(wpcFenceGeometry(paramsFromForm()), 'wf-preview', 'wf-warnings', 'wf-notes');
  };
  const editors = initFenceStructuredEditors(refresh);
  // polje postane "dotaknjeno" ob izgubi fokusa ali spremembi
  for (const id of ['wf-segments', 'wf-gates', 'wf-height', 'wf-base-height', 'wf-post-spacing', 'wf-gap', 'wf-handrail-height']) {
    const inp = document.getElementById(id);
    if (inp) {
      inp.addEventListener('blur', () => { markTouched(id); refresh(); });
      inp.addEventListener('change', () => { markTouched(id); });
    }
  }
  for (const id of ['wf-name', 'wf-segments', 'wf-height', 'wf-base-height', 'wf-post-profile', 'wf-post-spacing', 'wf-existing-posts', 'wf-board', 'wf-color', 'wf-gap', 'wf-dir', 'wf-handrail', 'wf-handrail-height', 'wf-handrail-pos', 'wf-handrail-profile', 'wf-carriers', 'wf-carrier-count', 'wf-mount', 'wf-substrate', 'wf-gates', 'wf-branches', 'wf-finish', 'wf-corner-el']) {
    document.getElementById(id)?.addEventListener('input', refresh);
    document.getElementById(id)?.addEventListener('change', refresh);
  }
  document.querySelectorAll('#wf-shape-presets [data-wf-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const segInp = document.getElementById('wf-segments');
      if (!segInp) return;
      const firstLen = Math.max(1000, parseInt((segInp.value || '').split(/[,\n]/)[0], 10) || 5000);
      const sideB = Math.max(1000, Math.round(firstLen * 0.7 / 100) * 100 || 3600);
      const p = btn.dataset.wfPreset;
      if (p === 'L') segInp.value = `${firstLen},90,0,follow\n${sideB},0,0,follow`;
      else if (p === 'U') segInp.value = `${firstLen},90,0,follow\n${sideB},90,0,follow\n${firstLen},0,0,follow`;
      else if (p === 'O') segInp.value = `${firstLen},90,0,follow\n${sideB},90,0,follow\n${firstLen},90,0,follow\n${sideB},0,0,follow`;
      else segInp.value = `${firstLen},0,0,follow`;
      document.querySelectorAll('#wf-shape-presets [data-wf-preset]').forEach((b) => b.classList.toggle('active', b === btn));
      editors.renderSegRows();
      editors.renderGateRows();
      refresh();
    });
  });
  const generateFenceNow = ({ printAfter = false } = {}) => {
    // NIČ lažnega uspeha: neveljaven vnos ustavi generiranje z razlogom
    const errs = validateFenceForm();
    showFenceErrors(errs, true);
    if (errs.length) {
      const t = document.getElementById('toast');
      if (t) {
        t.textContent = `Generiranje ustavljeno – ${errs[0].msg}`;
        t.classList.add('show');
        setTimeout(() => t.classList.remove('show'), 5200);
      }
      document.getElementById(errs[0].id)?.focus?.();
      return false;
    }
    const p = paramsFromForm();
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const gen = wpcFenceGeometry(p);
    setTimeout(() => window.setCalcStatus && window.setCalcStatus((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, (gen.model || []).length), 0);
    gen.params = p;
    applyGenerated(gen);
    try { window.dispatchEvent(new CustomEvent('roksal-fit', { detail: { view: 'wf-elev' } })); } catch (e) { /* tiho */ }
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = printAfter
        ? `Ograja generirana – pripravljam ponudbeni paket (PDF)...`
        : `Ograja generirana: ${gen.summary.segments} odsekov, ${gen.summary.posts} stebrov (vogali brez dvojnega štetja), ${gen.summary.boardPieces} kosov desk`;
      const ub = document.createElement('button');
      ub.textContent = 'Razveljavi';
      ub.addEventListener('click', () => { undo(); t.classList.remove('show'); });
      t.appendChild(ub);
      t.classList.add('show');
      setTimeout(() => t.classList.remove('show'), 6000);
    }
    if (printAfter) {
      try { window.dispatchEvent(new Event('roksal-doc-refresh')); } catch (e) { /* tiho */ }
      setTimeout(() => {
        // ponudbeni paket: prednost ima ponudba za stranko (glava + povzetek + BOM + cene)
        const offerBtn = document.getElementById('ex-share-print');
        if (offerBtn) { offerBtn.click(); return; }
        try { document.getElementById('sheet-rebuild')?.click(); } catch (e) { /* tiho */ }
        const printBtn = document.getElementById('btn-print') || document.getElementById('sheet-print') || document.getElementById('doc-print');
        if (printBtn) printBtn.click();
        else window.print();
      }, 350);
    }
    return true;
  };

  document.getElementById('wf-generate')?.addEventListener('click', () => generateFenceNow());
  document.getElementById('wf-quote-pack')?.addEventListener('click', () => generateFenceNow({ printAfter: true }));
  document.getElementById('wf-copy-summary')?.addEventListener('click', async () => {
    const errs = validateFenceForm();
    showFenceErrors(errs, true);
    if (errs.length) {
      const t = document.getElementById('toast');
      if (t) { t.textContent = `Povzetek ni na voljo – ${errs[0].msg}`; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4500); }
      return;
    }
    const p = paramsFromForm();
    const gen = wpcFenceGeometry(p);
    const s = gen.summary || {};
    const dropTxt = s.totalDrop ? `, padec ${dn(s.totalDrop, 1)} mm` : '';
    const gateTxt = s.gates ? `, vrata ${s.gates}` : '';
    const issueTxt = s.gateIssues ? `\n⚠ Neumeščena vrata: ${s.gateIssues}` : '';
    const price = (typeof estimateGenPrice === 'function') ? estimateGenPrice({ ...gen, params: p }) : null;
    const priceTxt = price && price.total ? `\nOcena materiala: ${String(price.total).replace('.', ',')} € z DDV` : '';
    const lines = [
      `Povzetek ponudbe – WPC ograja`,
      `Projekt: ${p.name || 'WPC ograja'}`,
      `Odseki: ${s.segments || 0}, dolžina: ${dn(s.length || 0)} mm${dropTxt}`,
      `Višina: ${dn(p.height || 0)} mm${p.baseHeight ? `, sokl: ${dn(p.baseHeight)} mm` : ''}, deske: ${p.boardProfile || ''}, stebri: ${s.posts || 0}${gateTxt}`,
      `Kosi desk: ${s.boardPieces || 0}, razponi: ${s.bays || 0}, vogali: ${s.corners || 0}${issueTxt}${priceTxt}`,
      `Opomba: informativni izračun; končno ponudbo potrdi Roksal.`,
    ];
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Povzetek ponudbe kopiran (pripravljeno za WhatsApp/e-mail).'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (_) { /* tiho */ }
      document.body.removeChild(ta);
      const t = document.getElementById('toast');
      if (t) { t.textContent = 'Povzetek ponudbe kopiran.'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
    }
  });
  refresh();
}
