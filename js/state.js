// Stanje projekta: model (pogledi), meritve, komponente (kosovnica), montaža, undo/redo, shranjevanje.
import { uid, clone, dist, polyLen, round, parseLen, bbox, bboxUnion, arcFrom3, mid } from './geometry.js';

// ---- Dogodki (event bus) ----
const listeners = {};
export const bus = {
  on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
  emit(ev, data) { (listeners[ev] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(ev, e); } }); },
};

// ---- Barvni odtenki WoodCore® (60 % bambusova vlakna + 30 % recikliran HDPE + 10 % aditivi) ----
// Uradna barvna lestvica Roksal: 5 x KLASIK + 2 x RUSTIK za terase, ograje in fasade
// + White, ki je na voljo samo za pokončno POLNO DESKO-100 (roksal.com/woodcore-wpc-deske/barvni-odtenki)
// Fotografija White prikazuje POLNO desko (brez komor), ker te barve za terasni profil ni — alt besedilo to pove.
// profiles = seznam profilov (id iz PROFILES), za katere je odtenek na voljo (roksal.com barvni odtenki)
export const WOODCORE_COLORS = [
  { id: 'amazon-wood', name: 'Amazon wood', family: 'KLASIK', hex: '#4d4a47', grain: '#383533', photo: '/docs/photos/odtenki/amazon-wood.webp', tex: '/docs/photos/tex/amazon-wood.webp', note: 'Grafitno siva – terase, Romb, Kubo', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-kubo-80x42'] },
  { id: 'ash-wood', name: 'Ash wood', family: 'KLASIK', hex: '#9aa0a3', grain: '#7b8184', photo: '/docs/photos/odtenki/ash-wood.webp', tex: '/docs/photos/tex/ash-wood.webp', note: 'Svetlo siva – terase, ograje, fasade', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-polna-100', 'wc-polna-128', 'wc-kubo-80x42'] },
  { id: 'golden-teak', name: 'Golden teak', family: 'KLASIK', hex: '#b06a33', grain: '#8a4f24', photo: '/docs/photos/odtenki/golden-teak.webp', tex: '/docs/photos/tex/golden-teak.webp', note: 'Topla zlato-oranžna – terase, Romb, Polna', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-polna-100', 'wc-polna-128'] },
  { id: 'burma-teak', name: 'Burma teak', family: 'KLASIK', hex: '#8d5a44', grain: '#6a4030', photo: '/docs/photos/odtenki/burma-teak.webp', tex: '/docs/photos/tex/burma-teak.webp', note: 'Prigušena rdečkasto-rjava – terase, Polna-100', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-polna-100'] },
  { id: 'oak', name: 'Oak wood', family: 'KLASIK', hex: '#b68952', grain: '#8e6738', photo: '/docs/photos/odtenki/oak-wood.webp', tex: '/docs/photos/tex/oak-wood.webp', note: 'Svetel meden hrast – terase, ograje, napušči', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-polna-100', 'wc-polna-128', 'wc-kubo-80x42'] },
  { id: 'rustic-oak', name: 'Rustic oak', family: 'RUSTIK', hex: '#9a6a41', grain: '#6f4a2c', photo: '/docs/photos/odtenki/rustic-oak.webp', tex: '/docs/photos/tex/rustic-oak.webp', note: 'Staran les, dvotonsko zrno – gladka / rebrasta stran', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-polna-100', 'wc-polna-128'] },
  { id: 'rustic-walnut', name: 'Rustic walnut', family: 'RUSTIK', hex: '#5c3c28', grain: '#42291a', photo: '/docs/photos/odtenki/rustic-walnut.webp', tex: '/docs/photos/tex/rustic-walnut.webp', note: 'Temni oreh – gladka / rebrasta stran', profiles: ['wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-romb-67x26', 'wc-polna-100', 'wc-polna-128', 'wc-kubo-80x42'] },
  { id: 'white', name: 'White', family: 'KLASIK', hex: '#c4c4c2', grain: '#a3a3a1', photo: '/docs/photos/odtenki/white.webp', tex: '/docs/photos/tex/white.webp', note: 'Svetlo srebrna – samo pokončna POLNA DESKA-100', fenceOnly: true, profiles: ['wc-polna-100'] },
];

export function woodcoreColorsForProfile(profileId) {
  if (!profileId) return WOODCORE_COLORS.slice();
  return WOODCORE_COLORS.filter((c) => Array.isArray(c.profiles) && c.profiles.includes(profileId));
}

export function woodcoreColorAvailable(profileId, colorId) {
  return woodcoreColorsForProfile(profileId).some((c) => c.id === colorId);
}
export function woodcoreColorById(id) {
  return WOODCORE_COLORS.find(c => c.id === id) || WOODCORE_COLORS[0];
}

// ---- Katalog profilov / materialov (code = koda profila, kgPerM = masa na meter, kgPerPc = masa kosa) ----
export const PROFILES = [
  { id: 'wpc-deska-21x140', name: 'WPC deska 21×140', spec: '21×140', stock: 5800, unit: 'kos', kind: 'board', code: 'WPC-D21-140', kgPerM: 3.38, note: 'WPC kompozit, rebrasta' , cena: 6.9},
  { id: 'wpc-deska-21x146', name: 'WPC deska 21×146 (click)', spec: '21×146', stock: 5800, unit: 'kos', kind: 'board', code: 'WPC-D21-146', kgPerM: 3.53 , cena: 7.4},
  // Pravi Roksal WoodCore® profili (15-letna garancija, Savska Loka 21, Kranj)
  { id: 'wc-klasik-4000', name: 'WoodCore KLASIK 150×25 (4,0/2,2 m)', spec: '25×150', boardWidth: 150, boardThick: 25, altStocks: [4000, 2200], stock: 4000, unit: 'kos', kind: 'board', code: 'WC-KLA-150', kgPerM: 3.45, note: 'WoodCore terasa obojestranski utori (kombinacija 4,0 m + 2,2 m)', cena: 8.9 },
  { id: 'wc-klasik-2200', name: 'WoodCore KLASIK 150×25 (palica 2,2 m)', spec: '25×150', boardWidth: 150, boardThick: 25, stock: 2200, unit: 'kos', kind: 'board', code: 'WC-KLA-220', kgPerM: 3.45, note: 'WoodCore terasa 2,2 m za optimalen razrez brez odpada', cena: 8.9 },
  { id: 'wc-rustic-4000', name: 'WoodCore RUSTIC 150×25 (4,0/2,2 m)', spec: '25×150', boardWidth: 150, boardThick: 25, altStocks: [4000, 2200], stock: 4000, unit: 'kos', kind: 'board', code: 'WC-RUS-150', kgPerM: 3.50, note: 'WoodCore terasa gladka / ozki utor (kombinacija 4,0 m + 2,2 m)', cena: 9.4 },
  { id: 'wc-romb-67x26', name: 'WoodCore ROMB 67×26 (z ALU cevjo)', spec: '26×67', boardWidth: 67, boardThick: 26, hasAluCore: true, stock: 5800, unit: 'kos', kind: 'board', code: 'WC-ROMB-67', kgPerM: 1.95, note: 'Prečna ograja / fasada – obvezna notranja ALU ojačitev vključena', cena: 7.8 },
  { id: 'wc-polna-100', name: 'WoodCore POLNA DESKA-100 (100×12)', spec: '12×100', boardWidth: 100, boardThick: 12, verticalOnlyFence: true, stock: 5800, unit: 'kos', kind: 'board', code: 'WC-POL-100', kgPerM: 1.56, note: 'SAMO pokončne ograje, fasade in napušči (ni za vodoravne ograje)', cena: 5.6 },
  { id: 'wc-polna-128', name: 'WoodCore POLNA DESKA-128 (128×16)', spec: '16×128', boardWidth: 128, boardThick: 16, stock: 2200, unit: 'kos', kind: 'board', code: 'WC-POL-128', kgPerM: 2.52, note: 'Masivna polna deska za vodoravne ali pokončne ograje (2,2 m)', cena: 7.9 },
  { id: 'wc-kubo-80x42', name: 'WoodCore KUBO 80×42 (z ALU jedrom)', spec: '42×80', boardWidth: 80, boardThick: 42, hasAluCore: true, stock: 5800, unit: 'kos', kind: 'board', code: 'WC-KUBO-80', kgPerM: 2.65, note: '3D fasadni in pregradni profil z notranjo ALU cevjo (5,8 m / 5,0 m)', cena: 11.8 },
  { id: 'wc-podlozna-40x30', name: 'WoodCore WPC podložna letev 40×30', spec: '40×30', stock: 2200, unit: 'kos', kind: 'rail', code: 'WC-POD-4030', kgPerM: 1.48, note: 'Podkonstrukcija terase (skupna višina 55 ali 65 mm)', cena: 3.9 },
  { id: 'wc-alu-cev-6000', name: 'Alu podložna cev 40×20 (nizka terasa 45 mm)', spec: '40×20×2', stock: 6000, unit: 'kos', kind: 'rail', code: 'WC-ALU-T20', kgPerM: 0.62, note: 'Za nizko vgradno višino terase min. 45 mm', cena: 5.4 },
  { id: 'wc-zakljucna-45x55', name: 'WoodCore zaključna letev 45×55', spec: '45×55', altStocks: [4000, 2200], stock: 4000, unit: 'kos', kind: 'trim', code: 'WC-ZAK-4555', kgPerM: 1.15, note: 'Kotna obrobna letev terase WoodCore', cena: 4.6 },
  { id: 'wc-rocaj-92x45', name: 'WoodCore ročaj ograje 92×45', spec: '92×45', stock: 5800, unit: 'kos', kind: 'rail', code: 'WC-ROC-92', kgPerM: 2.35, note: 'Zgornji pokrivni ročaj ograje (notranji utor 53×30 mm)', cena: 9.8,
    // Prerez je znan iz kataloga: zunanji 92x45, spodaj odprt utor 53x30.
    // Zato je prerez 2550 mm2 (namesto 4140 pri polni skatli). Maso se vedno
    // racuna iz kgPerM, ta prerez pa sluzi za 3D in za kontrolo smiselnosti.
    section: { w: 92, h: 45, holes: [{ x: (92 - 53) / 2, y: 0, w: 53, h: 30 }], note: 'utor 53x30, odprt navzdol (stran 92 mm)' } },
  { id: 'wc-alu-steber-60', name: 'Alu steber prašno barvan 60×60', spec: '60×60×2', stock: 6000, unit: 'kos', kind: 'post', code: 'WC-STE-A60', kgPerM: 1.28, note: 'Prašno barvan ALU steber s prirobnico ali za vbetoniranje', cena: 14.5 },
  { id: 'wc-ojacitev-vmesna', name: 'Kovinska vmesna vertikalna ojačitev', spec: '30×15×2', stock: 6000, unit: 'kos', kind: 'rail', code: 'WC-OJA-V', kgPerM: 1.12, note: 'Proti upogibu desk pri večjem razmiku obstoječih stebrov', cena: 4.8 },
  { id: 'wc-macesen-40x60', name: 'Macesnov nosilec (moral) 40×60 (fasada / napušč)', spec: '40×60', stock: 4000, unit: 'kos', kind: 'rail', code: 'WC-MAC-4060', kgPerM: 1.35, note: 'Lesena podkonstrukcija za WoodCore Romb / Polna-100', cena: 3.4 },
  { id: 'wpc-letev-40x60', name: 'WPC letev 40×60', spec: '40×60', stock: 5800, unit: 'kos', kind: 'rail', code: 'WPC-L40-60', kgPerM: 2.76 , cena: 4.2},
  { id: 'wpc-profil-50x50', name: 'WPC profil 50×50', spec: '50×50', stock: 5800, unit: 'kos', kind: 'post', code: 'WPC-P50-50', kgPerM: 2.88 , cena: 4.5},
  { id: 'wpc-konec-21x140', name: 'WPC zaključna letev 10×60', spec: '10×60', stock: 3000, unit: 'kos', kind: 'trim', code: 'WPC-K10-60', kgPerM: 0.69 , cena: 2.2},
  { id: 'jeklo-60x60', name: 'Jekleni steber 60×60 (cinkan)', spec: '60×60×2', stock: 6000, unit: 'kos', kind: 'post', code: 'JEK-S60-60', kgPerM: 3.77 , cena: 5.8},
  { id: 'jeklo-80x80', name: 'Jekleni steber 80×80 (cinkan)', spec: '80×80×3', stock: 6000, unit: 'kos', kind: 'post', code: 'JEK-S80-80', kgPerM: 7.54 , cena: 9.4},
  { id: 'jeklo-40x40', name: 'Jekleni nosilec 40×40', spec: '40×40×2', stock: 6000, unit: 'kos', kind: 'rail', code: 'JEK-N40-40', kgPerM: 2.51 , cena: 3.6},
  { id: 'jeklo-50x200', name: 'Jekleni nosilec 50×200', spec: '50×200', stock: 6000, unit: 'kos', kind: 'rail', code: 'JEK-N50-200', kgPerM: 7.85 , cena: 12.5},
  { id: 'al-40x40', name: 'Aluminijasti profil 40×40', spec: '40×40', stock: 6000, unit: 'kos', kind: 'rail', code: 'ALU-P40-40', kgPerM: 0.65 , cena: 5.2},
  { id: 'podnozje-nastavljivo', name: 'Nastavljivo podnožje', spec: '60–100 mm', stock: 0, unit: 'kos', kind: 'support', code: 'POD-N60', kgPerPc: 0.35 , cena: 4.5},
  { id: 'vijak-5x60', name: 'Vijak 5×60 (nerjavni)', spec: '5×60', stock: 0, unit: 'kos', kind: 'screw', code: 'VIJ-5x60', kgPerPc: 0.012 , cena: 0.08},
  { id: 'vijak-4.2x50', name: 'Vijak 4,2×50 (nerjavni)', spec: '4,2×50', stock: 0, unit: 'kos', kind: 'screw', code: 'VIJ-42x50', kgPerPc: 0.009 , cena: 0.06},
  { id: 'vijak-4x35', name: 'Vijak 4×35 (montažni)', spec: '4×35', stock: 0, unit: 'kos', kind: 'screw', code: 'VIJ-4x35', kgPerPc: 0.006 , cena: 0.04},
  { id: 'zlepek-8x80', name: 'Zidni vložek + vijak 8×80', spec: '8×80', stock: 0, unit: 'kos', kind: 'anchor', code: 'SID-8x80', kgPerPc: 0.02 , cena: 0.35},
  { id: 'vijak-les-6x80', name: 'Lesni vijak 6×80 (sidranje)', spec: '6×80', stock: 0, unit: 'kos', kind: 'anchor', code: 'VIJ-6x80', kgPerPc: 0.018 , cena: 0.25},
  { id: 'sidro-panel', name: 'Sidro za votle/sandwich podlage', spec: 'M8 kavelj', stock: 0, unit: 'kos', kind: 'anchor', code: 'SID-M8', kgPerPc: 0.03 , cena: 1.8},
  { id: 'zacetni-profil', name: 'Začetni profil 30×25', spec: '30×25', stock: 3000, unit: 'kos', kind: 'profile', code: 'PRO-Z30', kgPerM: 0.45 , cena: 2.8},
  { id: 'vogalni-profil', name: 'Vogalni profil 50×50', spec: '50×50', stock: 3000, unit: 'kos', kind: 'profile', code: 'PRO-V50', kgPerM: 0.5, kgPerPc: 0.15 , cena: 3.2},
  { id: 'obroba-okno', name: 'Kaplja / obroba oken in vrat', spec: 'aluminij', stock: 3000, unit: 'kos', kind: 'profile', code: 'PRO-KAP', kgPerM: 0.4 , cena: 6.5},
  { id: 'mrezica', name: 'Mrežica proti žuželkam', spec: 'aluminijasta', stock: 10000, unit: 'm', kind: 'profile', code: 'MRZ-A', kgPerM: 0.1 , cena: 1.9},
  { id: 'klipsa', name: 'Montažna sponka (clip)', spec: 'univerzalna', stock: 0, unit: 'kos', kind: 'clip', code: 'KLP-U', kgPerPc: 0.005 , cena: 0.15},
  { id: 'kapica-60', name: 'Zaključna kapica 60×60', spec: '60×60', stock: 0, unit: 'kos', kind: 'cap', code: 'KAP-60', kgPerPc: 0.03 , cena: 0.9},
  { id: 'tecaj', name: 'Tečaj za vrata (par)', spec: 'nastavljiv', stock: 0, unit: 'par', kind: 'hinge', code: 'TEC-P', kgPerPc: 0.25 , cena: 6.5},
  { id: 'kljukavn', name: 'Ključavnica / ročaj', spec: 'vrtna', stock: 0, unit: 'kos', kind: 'lock', code: 'KLU-V', kgPerPc: 0.4 , cena: 22},
  { id: 'beton-c25', name: 'Beton C25/30 (temelj)', spec: 'volumen', stock: 0, unit: 'm³', kind: 'concrete', code: 'BET-C25', kgPerPc: 2400 , cena: 120},
];

export function profileById(id) { return PROFILES.find(p => p.id === id) || null; }

// ---- Uredljiva knjižnica profilov in cenik (lokalni popravki cen + lastni profili) ----
export const DEFAULT_PROFILES = PROFILES.map(p => ({ ...p }));
const CAT_LS_KEY = 'roksal-catalog-v1';

export function loadCatalogOverrides() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CAT_LS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
// ---- PREREZ PROFILA ----
// Zunanji obris (w x h) + luknje, v MM. Prerez NI vir mase (masa je vedno kgPerM),
// sluzi pa za: 3D geometrijo, izracun dejanske ploscine in KONTROLO SMISELNOSTI.
// Kontrola je bistvena: ce vpisani prerez ni skladen z maso, je eden od podatkov napacen.
// Gostota WPC je priblizno 1,4 kg/dm3 (obmocje 1,25-1,55).
const WPC_DENSITY = { min: 1.25, typ: 1.40, max: 1.55 };

export function normalizeSection(sec) {
  if (!sec || typeof sec !== 'object') return null;
  const w = +sec.w, h = +sec.h;
  if (!(w > 0) || !(h > 0)) return null;
  // POZOR: luknje morajo lezati znotraj obrobe. Prej je bil pogoj napacen
  // (x + o.w <= w, kjer je 'w' senca luknje namesto sirine obrobe), zato so
  // luknje izpadle in prerez je bil preracunan kot polna skatla.
  const holes = Array.isArray(sec.holes) ? sec.holes
    .map(o => ({ x: +o.x || 0, y: +o.y || 0, w: +o.w || 0, h: +o.h || 0 }))
    .filter(o => o.w > 0 && o.h > 0 && o.x >= -0.001 && o.y >= -0.001
      && o.x + o.w <= w + 0.01 && o.y + o.h <= h + 0.01)
    : [];
  return { w: round(w, 2), h: round(h, 2), holes, note: sec.note ? String(sec.note) : undefined };
}

// Dejanska ploscina prereza (mm2) = obroba minus luknje.
export function sectionArea(sec) {
  const s = normalizeSection(sec);
  if (!s) return null;
  const outer = s.w * s.h;
  const holes = s.holes.reduce((a, o) => a + o.w * o.h, 0);
  return round(Math.max(0, outer - holes), 1);
}

// Kontrola: ali je prerez skladen z maso na meter?
// Vrne { ok, area, boxArea, fillPct, density, expectedDensity, message }
export function sectionCheck(profile) {
  const sec = normalizeSection(profile && profile.section);
  const kgM = +(profile && profile.kgPerM);
  if (!sec) return null;
  const area = sectionArea(sec);
  const boxArea = round(sec.w * sec.h, 1);
  const fillPct = boxArea > 0 ? round(100 * area / boxArea, 0) : 0;
  if (!(kgM > 0)) return { ok: null, area, boxArea, fillPct, density: null, message: 'Masa (kg/m) ni vpisana, zato prereza ni mogoce preveriti.' };
  // Volumen 1 m dolzine = A mm2 x 1000 mm = A x 1000 mm3 = A cm3 / 1000 ... v cm3 je to A * 1000 / 1000 = A cm3? NE:
  // 1 cm3 = 1000 mm3, zato je V[cm3] = A[mm2] * 1000[mm] / 1000 = A ... toda A je v mm2, 1000 mm = 100 cm.
  // Pravilno: V = A mm2 * 1000 mm = A*1000 mm3 ; /1000 = A cm3 ... preverjeno z roko:
  // 2550 mm2 * 1000 mm = 2 550 000 mm3 = 2550 cm3. Gostota = 2,35 kg / 2,55 dm3 = 0,92 kg/dm3.
  const volumeCm3 = (area * 1000) / 1000;              // cm3 na meter
  const density = round((kgM * 1000) / volumeCm3, 2);  // kg -> g, deljeno z cm3 = g/cm3
  const ok = density >= WPC_DENSITY.min && density <= WPC_DENSITY.max;
  let message;
  if (ok) {
    message = `Prerez ${area} mm2 in masa ${kgM} kg/m se ujemata (gostota ${density} kg/dm3).`;
  } else if (density > WPC_DENSITY.max) {
    message = `Prerez ${area} mm2 je premajhen za maso ${kgM} kg/m: izpade gostota ${density} kg/dm3 (WPC je ~${WPC_DENSITY.typ}). Manjka luknja ali je obroba premajhna.`;
  } else {
    message = `Prerez ${area} mm2 je prevelik za maso ${kgM} kg/m: izpade gostota ${density} kg/dm3 (WPC je ~${WPC_DENSITY.typ}). Obroba je premajhna ali luknja prevelika.`;
  }
  return { ok, area, boxArea, fillPct, density, expectedDensity: WPC_DENSITY.typ, message };
}

export const sectionDensityRange = WPC_DENSITY;

export function applyCatalogData(data, persist = true) {
  // najprej povrnemo tovarniške profile v PROFILES (ohranimo referenco polja)
  PROFILES.length = 0;
  for (const d of DEFAULT_PROFILES) PROFILES.push({ ...d });
  const overrides = (data && data.overrides) || {};
  const custom = Array.isArray(data && data.custom) ? data.custom : [];
  for (const p of PROFILES) {
    const ov = overrides[p.id];
    if (ov && typeof ov === 'object') {
      if (isFinite(+ov.cena) && +ov.cena >= 0) p.cena = +ov.cena;
      if (isFinite(+ov.stock) && +ov.stock >= 0) p.stock = +ov.stock;
      if (ov.name) p.name = String(ov.name);
      if (ov.code) p.code = String(ov.code);
      // kgPerM: null pomeni "masa ni znana" – ne sme postati 0, sicer bi kontrola
      // prereza javila gostoto 0 namesto "ni mase".
      if (ov.kgPerM === null) delete p.kgPerM;
      else if (isFinite(+ov.kgPerM) && +ov.kgPerM >= 0) p.kgPerM = +ov.kgPerM;
      if (isFinite(+ov.kgPerPc) && +ov.kgPerPc >= 0) p.kgPerPc = +ov.kgPerPc;
      // Prerez profila (obroba + luknje) lahko uporabnik vpise rocno.
      // section: null pomeni "ni podatka" – lastnost mora ostati (ne delete), ker se
      // profil gradi iz DEFAULT_PROFILES s {...d} in bi izbrisana lastnost spet oživela.
      if (ov.section && typeof ov.section === 'object') p.section = normalizeSection(ov.section);
      else if (ov.section === null) p.section = null;
    }
  }
  for (const cp of custom) {
    if (!cp || !cp.id || !cp.name) continue;
    const idx = PROFILES.findIndex(x => x.id === cp.id);
    const clean = {
      id: String(cp.id),
      name: String(cp.name),
      spec: String(cp.spec || ''),
      stock: isFinite(+cp.stock) ? +cp.stock : 5800,
      unit: String(cp.unit || 'kos'),
      kind: String(cp.kind || 'board'),
      code: String(cp.code || cp.id.toUpperCase()),
      cena: isFinite(+cp.cena) ? +cp.cena : 0,
      custom: true,
    };
    if (isFinite(+cp.kgPerM) && +cp.kgPerM > 0) clean.kgPerM = +cp.kgPerM;
    if (isFinite(+cp.kgPerPc) && +cp.kgPerPc > 0) clean.kgPerPc = +cp.kgPerPc;
    if (cp.section && typeof cp.section === 'object') clean.section = normalizeSection(cp.section);
    if (cp.note) clean.note = String(cp.note);
    if (idx >= 0) PROFILES[idx] = clean;
    else PROFILES.push(clean);
  }
  if (persist && typeof localStorage !== 'undefined') {
    try { localStorage.setItem(CAT_LS_KEY, JSON.stringify({ overrides, custom, updatedAt: new Date().toISOString() })); } catch (e) { /* tiho */ }
  }
  bus.emit('catalog-change');
  bus.emit('change');
}
export function resetCatalog() {
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(CAT_LS_KEY); } catch (e) { /* tiho */ }
  applyCatalogData({ overrides: {}, custom: [] }, false);
}
// samodejno naloži morebitni shranjeni cenik ob zagonu
(() => { const saved = loadCatalogOverrides(); if (saved) applyCatalogData(saved, false); })();

// ---- Privzeti sloji ----
const DEFAULT_LAYERS = [
  { id: 'l-objekt', name: 'Objekt / rob', color: '#8a8f98', visible: true, locked: false, width: 1.6 },
  { id: 'l-stebri', name: 'Stebri in nosilci', color: '#2563eb', visible: true, locked: false, width: 2.2 },
  { id: 'l-podkon', name: 'Podkonstrukcija', color: '#0891b2', visible: true, locked: false, width: 1.6 },
  { id: 'l-deske', name: 'WPC deske', color: '#16a34a', visible: true, locked: false, width: 1.8 },
  { id: 'l-letve', name: 'Letve in profili', color: '#0d9488', visible: true, locked: false, width: 1.6 },
  { id: 'l-pritrditev', name: 'Pritrditev / vijaki', color: '#dc2626', visible: true, locked: false, width: 1.1 },
  { id: 'l-izrezi', name: 'Robovi, izrezi in odprtine', color: '#9333ea', visible: true, locked: false, width: 1.6 },
  { id: 'l-konstr', name: 'Konstrukcijske črte', color: '#9ca3af', visible: true, locked: false, width: 0.8, dash: true },
  { id: 'l-kote', name: 'Kote', color: '#e11d48', visible: true, locked: false, width: 1.1 },
  { id: 'l-oznake', name: 'Oznake in besedilo', color: '#111827', visible: true, locked: false, width: 1.1 },
  { id: 'l-foto', name: 'Meritve iz fotografije (ocenjeno)', color: '#f59e0b', visible: true, locked: false, width: 1.4 },
];

export function newState() {
  return {
    schemaVersion: 2, // različica sheme stanja – migracije ob nalaganju/uvozu
    project: {
      name: 'Nov projekt', client: '', objekt: '', author: 'Roksal', date: new Date().toISOString().slice(0, 10),
      rev: 'A', units: 'mm', precision: 1,
      number: 'RS-' + new Date().getFullYear() + '-001',
      material: 'WPC kompozit / jeklo vroče cinkano / aluminij',
      finish: 'WPC: naravno · jeklo: cinkano · aluminij: eloksirano',
      tolerance: 'linearne ±1 mm · kotne ±0,5° · razrez ±0,5 mm · montaža ±2 mm',
      toleranceMM: 1,
        checks: {},
    },
    order: {
      number: 'NR-' + new Date().getFullYear() + '-001', customer: '', object: '', productType: 'WPC ograja',
      date: new Date().toISOString().slice(0, 10), status: 'v pripravi',
      confirmed: {}, offer: { status: 'ni izdelana', date: '' }, procurement: { status: 'ni izdelan', date: '' },
      workshop: 'ni začeto', assembly: 'ni začeta',
    },
    stock: [], // skladišče: [{ id, profileId, name, len, qty, note }]
    user: { role: 'upravitelj' },
    versions: [],
    layers: clone(DEFAULT_LAYERS),
    views: [
      { id: 'plan', name: 'Tloris', entities: [], dims: [] },
      { id: 'elev', name: 'Pogled / fasada', entities: [], dims: [] },
      { id: 'sect', name: 'Prerez', entities: [], dims: [] },
      { id: 'detail', name: 'Detajl', entities: [], dims: [] },
    ],
    activeView: 'plan',
    measurements: [],   // seznam meritev
    blueprintMeta: null, // lahki metapodatki zadnjega PDF-načrta (binarni PDF živi v IndexedDB)
    points: [],         // koordinatne točke (x,y,z)
    components: [],     // kosovnica – komponente
    assembly: [],       // koraki montaže
    cut: { kerf: 3, includeEstimated: false, offcuts: [], minOffcut: 300, strategy: 'ffd', useOffcuts: true },
    generators: { fence: null, deck: null, stairs: null },
    variants: [],   // shranjene variante za primerjavo A/B
    reports: {},
    models: {},   // 3D model: { [genKey]: { name, elements: [...] } }
  };
}

export let state = newState();
// Ali je v stanju resnično delo (tudi če risba še nima entitet)?
// Prenesen projekt iz povpraševanja ima generator in vezavo na POV, zato
// ga ob zagonu ne sme prepisati demo projekt.
export function hasProjectWork(s = state) {
  if (!s) return false;
  if (s.order?.sourceInquiryId) return true;
  if (Object.values(s.generators || {}).some(g => g && g.params)) return true;
  if (Object.values(s.models || {}).some(m => (m?.elements || []).length > 0)) return true;
  if ((s.components || []).length > 0) return true;
  if ((s.views || []).some(v => (v.entities || []).length > 0)) return true;
  return !!(s.project?.name && s.project.name !== 'Nov projekt' && (s.project.client || s.order?.customer));
}
export function setState(s) { state = s; bus.emit('change'); }

export function activeView() { return state.views.find(v => v.id === state.activeView) || state.views[0]; }
export function viewById(id) { return state.views.find(v => v.id === id) || null; }

// Dinamični pogledi risb (generatorski detajli, prerezi …)
export function ensureView(id, name = null, group = '') {
  let v = state.views.find(x => x.id === id);
  if (!v) {
    v = { id, name: name || id, group, entities: [], dims: [] };
    state.views.push(v);
  } else if (name) {
    v.name = name;
  }
  if (group) v.group = group;
  return v;
}
export function layerById(id) { return state.layers.find(l => l.id === id) || null; }
export function layerVisible(id) { const l = layerById(id); return !l || l.visible; }
export function layerLocked(id) { const l = layerById(id); return !!(l && l.locked); }

export function findEntity(id, viewId = null) {
  const views = viewId ? [viewById(viewId)] : state.views;
  for (const v of views) {
    const e = v && v.entities.find(e => e.id === id);
    if (e) return e;
  }
  return null;
}
export function findDim(id) {
  for (const v of state.views) {
    const d = v.dims.find(d => d.id === id);
    if (d) return d;
  }
  return null;
}

// ---- Undo / redo + časovni trak sprememb (#1, #8) ----
const undoStack = [];
const redoStack = [];
const changeHistory = [];
const MAX_UNDO = 30;
function snapshot() {
  return JSON.stringify({
    views: state.views, measurements: state.measurements, points: state.points,
    components: state.components, assembly: state.assembly, project: state.project,
    models: state.models, reports: state.reports, generators: state.generators, cut: state.cut,
    variants: state.variants || [],
  });
}
function fmtClock() {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}
let _lastKnownEur = null;
export function pushUndo(label = 'Sprememba projekta') {
  const entry = { snap: snapshot(), label: String(label || 'Sprememba projekta'), at: fmtClock(), ts: Date.now() };
  undoStack.push(entry);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
  changeHistory.unshift({ label: entry.label, at: entry.at, ts: entry.ts, beforeEur: _lastKnownEur, afterEur: null, deltaEur: null });
  if (changeHistory.length > 60) changeHistory.length = 60;
  bus.emit('history-change');
}
export function annotateLatestChangePrice(totalEur) {
  const val = Math.round((+totalEur || 0) * 100) / 100;
  if (changeHistory.length && changeHistory[0].afterEur == null && Date.now() - changeHistory[0].ts < 5000) {
    const prev = changeHistory[0].beforeEur ?? _lastKnownEur;
    changeHistory[0].afterEur = val;
    if (prev != null) changeHistory[0].deltaEur = Math.round((val - prev) * 100) / 100;
  }
  _lastKnownEur = val;
}
export function undo() {
  if (!undoStack.length) return false;
  const popped = undoStack.pop();
  redoStack.push({ snap: snapshot(), label: popped.label, at: fmtClock(), ts: Date.now() });
  const s = JSON.parse(popped.snap);
  Object.assign(state, s);
  saveLocal();
  bus.emit('undo-redo', { dir: 'undo', label: popped.label });
  bus.emit('history-change');
  bus.emit('change');
  return true;
}
export function redo() {
  if (!redoStack.length) return false;
  const popped = redoStack.pop();
  undoStack.push({ snap: snapshot(), label: popped.label, at: fmtClock(), ts: Date.now() });
  const s = JSON.parse(popped.snap);
  Object.assign(state, s);
  saveLocal();
  bus.emit('undo-redo', { dir: 'redo', label: popped.label });
  bus.emit('history-change');
  bus.emit('change');
  return true;
}
export function undoCount() { return undoStack.length; }
export function redoCount() { return redoStack.length; }
export function peekUndoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; }
export function peekRedoLabel() { return redoStack.length ? redoStack[redoStack.length - 1].label : ''; }
export function getChangeHistory() { return changeHistory.slice(); }
export function logChangeEvent(label) {
  changeHistory.unshift({ label: String(label || 'Sprememba'), at: fmtClock(), ts: Date.now(), beforeEur: _lastKnownEur, afterEur: null, deltaEur: null });
  if (changeHistory.length > 60) changeHistory.length = 60;
  bus.emit('history-change');
}

// ---- Shranjevanje ----
const LS_KEY = 'roksal-wpc-studio-v1';
let saveTimer = null;
let diskFullNotified = false;
// models so regenerabilni iz generators[kind].params (en vir resnice) –
// pri shranjevanju jih izpustimo (~57 % manjši zapis), ob nalaganju obnovimo.
function slimState(s) {
  const out = { ...s, models: { ...(s.models || {}) } };
  for (const [kind, g] of Object.entries(s.generators || {})) {
    if (g && g.params && out.models[kind]) delete out.models[kind];
  }
  return out;
}
// obnova 3D modelov iz parametrov (po nalaganju/uvozu vitkega zapisa)
export function restoreModels() {
  const missing = Object.entries(state.generators || {})
    .filter(([kind, g]) => g && g.params && !(state.models || {})[kind]);
  if (!missing.length) return Promise.resolve();
  return import('./model3d.js').then(({ regenerate }) =>
    Promise.all(missing.map(([kind, g]) => regenerate(kind, g.params, { quiet: true })))
  ).catch(e => console.warn('Obnova modelov ni uspela', e));
}
export function saveLocal() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 400);
}
// Takojšen zapis (localStorage je sinhron) – pred prehodom na drugo pot
// (/pisarna → /portal), da se prenesen projekt ne izgubi v 400 ms zamiku.
export function flushLocalSave() {
  clearTimeout(saveTimer);
  persistNow();
}
// primarna shramba: IndexedDB (velika kvota), zrcalo v localStorage (združljivost)
function openMainDB() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open('roksal-wpc', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
async function idbSet(key, val) {
  const db = await openMainDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ k: key, v: val });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) { resolve(false); }
  });
}
async function idbGet(key) {
  const db = await openMainDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.v : null);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
function persistNow() {
  // Časovni žig: ob nalaganju zmaga novejši zapis (localStorage ali IndexedDB).
  // Brez tega je star umazan projekt v localStorage prepisal čist projekt,
  // ki se je zaradi polne kvote shranil samo v IndexedDB.
  const data = JSON.stringify({ ...slimState(state), _savedAt: Date.now() });
  let lsOk = true;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_KEY, data);
  } catch (e) {
    lsOk = false;
    // Zastarel zapis odstranimo, da ob naslednjem zagonu ne povozi novejšega iz IndexedDB.
    try { localStorage.removeItem(LS_KEY); } catch (e2) { /* tiho */ }
  }
  idbSet(LS_KEY, data).then((idbOk) => {
    if (!lsOk && !idbOk && !diskFullNotified) {
      diskFullNotified = true;
      console.warn('Shranjevanje ni uspelo (localStorage in IndexedDB) – pripravljena je varnostna kopija.');
      bus.emit('storage-full');
      import('./backup.js').then(({ backupOnQuotaFailure }) => backupOnQuotaFailure()).catch(() => { /* tiho */ });
    }
    if (lsOk || idbOk) diskFullNotified = false;
  }).catch(() => { /* tiho */ });
}
// migracije sheme: starejša stanja nadgradimo, novejših ne poskušamo odpreti z zastarelo kodo
export function migrateState(s) {
  if (!s || typeof s !== 'object') return null;
  const v = s.schemaVersion || 1;
  if (v > 2) return null; // prenova: shema je novejša od te različice programa
  if (v < 2) {
    s.schemaVersion = 2;
    s.models = s.models || {};
    s.generators = s.generators || {};
    s.components = s.components || [];
    s.reports = s.reports || {};
  }
  return s;
}
function applyRaw(raw) {
  try {
    const s = migrateState(JSON.parse(raw));
    if (!s || !Array.isArray(s.views)) return false;
    delete s._savedAt;
    state = s;
    bus.emit('change');
    restoreModels();
    return true;
  } catch (e) { return false; }
}
function savedAtOf(raw) {
  try { return Number(JSON.parse(raw)?._savedAt) || 0; } catch (e) { return 0; }
}
export function clearPersistedMonterRole() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.user?.role === 'monter') {
          parsed.user = { role: 'upravitelj', name: 'Projektant' };
          parsed._savedAt = Date.now();
          const next = JSON.stringify(parsed);
          localStorage.setItem(LS_KEY, next);
          idbSet(LS_KEY, next).catch(() => {});
        }
      }
    }
  } catch { /* tiho */ }
  idbGet(LS_KEY).then((raw) => {
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.user?.role === 'monter') {
      parsed.user = { role: 'upravitelj', name: 'Projektant' };
      parsed._savedAt = Date.now();
      idbSet(LS_KEY, JSON.stringify(parsed)).catch(() => {});
    }
  }).catch(() => {});
}

export function loadLocal() {
  let applied = false;
  let lsSavedAt = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) { lsSavedAt = savedAtOf(raw); applied = applyRaw(raw); }
    }
  } catch (e) { /* tiho */ }
  // IndexedDB vedno preverimo: če je zapis tam novejši (localStorage je bil
  // poln in je ostal star projekt), novejši čist projekt povozi starega.
  idbGet(LS_KEY).then((raw) => {
    if (!raw) return;
    if (savedAtOf(raw) > lsSavedAt) applyRaw(raw);
    else if (!applied && !hasProjectWork(state)) applyRaw(raw);
  }).catch(() => { /* tiho */ });
  return applied;
}
export function exportJSON() { return JSON.stringify(state, null, 2); }
export function importJSON(text) {
  const s = migrateState(JSON.parse(text));
  if (!s || !Array.isArray(s.views)) throw new Error('Neveljavna ali prenova datoteka projekta');
  pushUndo('Uvoz projekta JSON');
  state = s;
  bus.emit('change');
  restoreModels();
}

// ---- Mutacije modela ----
export function addEntity(ent, viewId = null, withUndo = true) {
  if (withUndo) pushUndo('Dodan element v risbi (' + (ent.type || 'element') + ')');
  const v = viewById(viewId) || activeView();
  ent.id = ent.id || uid('e');
  v.entities.push(ent);
  commit();
  return ent;
}
export function addEntities(ents, viewId = null) {
  pushUndo(`Dodanih ${ents.length} elementov v risbi`);
  const v = viewById(viewId) || activeView();
  for (const e of ents) { e.id = e.id || uid('e'); v.entities.push(e); }
  commit();
  return ents;
}
export function removeEntities(ids, viewId = null) {
  pushUndo(`Izbrisanih ${ids.length} elementov`);
  const idSet = new Set(ids);
  const views = viewId ? [viewById(viewId)] : state.views;
  for (const v of views) if (v) v.entities = v.entities.filter(e => !idSet.has(e.id));
  // odstrani tudi kote, ki se sklicujejo na izbrisane elemente
  for (const v of state.views) v.dims = v.dims.filter(d => !(d.refs || []).some(r => r && r.e && idSet.has(r.e)));
  commit();
}
export function updateEntity(id, patch, viewId = null) {
  const e = findEntity(id, viewId);
  if (!e) return null;
  pushUndo('Urejen element v risbi');
  Object.assign(e, patch);
  commit();
  return e;
}
export function addDim(dim, viewId = null) {
  pushUndo('Dodana kota (' + (dim.type || 'kota') + ')');
  const v = viewById(viewId) || activeView();
  dim.id = dim.id || uid('d');
  dim.layer = dim.layer || 'l-kote';
  v.dims.push(dim);
  commit();
  return dim;
}
export function removeDims(ids) {
  pushUndo('Odstranjena kota');
  const s = new Set(ids);
  for (const v of state.views) v.dims = v.dims.filter(d => !s.has(d.id));
  commit();
}
export function commit() { saveLocal(); bus.emit('change'); }

// ---- Geometrija entitet ----
export function entityPoints(e) {
  switch (e.type) {
    case 'circle': return [{ x: e.pts[0].x, y: e.pts[0].y }];
    case 'arc': return e.pts.slice();
    case 'text': return e.pts.slice();
    default: return e.pts.slice();
  }
}
export function entityLength(e) {
  switch (e.type) {
    case 'line': return dist(e.pts[0], e.pts[1]);
    case 'poly': return polyLen(e.pts, !!e.closed);
    case 'rect': return Math.max(Math.abs(e.pts[1].x - e.pts[0].x), Math.abs(e.pts[1].y - e.pts[0].y));
    case 'circle': return TAUc(e.r);
    case 'arc': {
      const g = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
      if (!g) return dist(e.pts[0], e.pts[2]);
      let sweep = g.a1 - g.a0;
      if (g.ccw && sweep < 0) sweep += Math.PI * 2;
      if (!g.ccw && sweep > 0) sweep -= Math.PI * 2;
      return Math.abs(sweep) * g.r;
    }
    default: return 0;
  }
}
const TAUc = (r) => 2 * Math.PI * r;

export function entityBBox(e) {
  switch (e.type) {
    case 'circle': return bbox([{ x: e.pts[0].x - e.r, y: e.pts[0].y - e.r }, { x: e.pts[0].x + e.r, y: e.pts[0].y + e.r }]);
    case 'arc': {
      const g = arcFrom3(e.pts[0], e.pts[1], e.pts[2]);
      if (!g) return bbox(e.pts);
      return bbox([{ x: g.c.x - g.r, y: g.c.y - g.r }, { x: g.c.x + g.r, y: g.c.y + g.r }]);
    }
    default: return bbox(e.pts);
  }
}
export function allBBox(viewId = null) {
  let bb = null;
  const views = viewId ? [viewById(viewId)] : state.views;
  for (const v of views) {
    if (!v) continue;
    for (const e of v.entities) {
      if (!layerVisible(e.layer)) continue;
      bb = bboxUnion(bb, entityBBox(e));
    }
    for (const d of v.dims) {
      for (const r of d.refs || []) {
        const p = resolveAnchor(r);
        if (p) bb = bboxUnion(bb, bbox([p]));
      }
    }
  }
  return bb;
}

export function resolveAnchor(ref, viewId = null) {
  if (!ref) return null;
  if (ref.p) return { x: ref.p.x, y: ref.p.y };
  const e = findEntity(ref.e, viewId || ref.v);
  if (!e) return null;
  if (e.type === 'circle') return { x: e.pts[0].x, y: e.pts[0].y };
  if (e.type === 'arc' && ref.mid) return { x: e.pts[1].x, y: e.pts[1].y };
  if (e.type === 'rect') {
    // kotne točke pravokotnika: 0=spodnja leva, 1=desna spodnja, 2=desna zgornja, 3=leva zgornja
    const a = e.pts[0], b = e.pts[1];
    const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    return { x: corners[ref.i % 4].x, y: corners[ref.i % 4].y };
  }
  const p = e.pts[ref.i] || e.pts[0];
  return { x: p.x, y: p.y };
}

// Premakne sidro (in vse entitete, ki se dotikajo te točke) – asociativne kote
export function moveAnchor(anchor, newPt, viewId = null) {
  if (!anchor || anchor.p) return false;
  const view = viewById(viewId || anchor.v) || activeView();
  const e = view.entities.find(x => x.id === anchor.e);
  if (!e) return false;
  const old = resolveAnchor(anchor, view.id);
  if (!old) return false;
  if (e.type === 'rect') {
    const i = anchor.i % 4;
    if (i === 0) { e.pts[0].x = newPt.x; e.pts[0].y = newPt.y; }
    else if (i === 1) { e.pts[1].x = newPt.x; e.pts[0].y = newPt.y; }
    else if (i === 2) { e.pts[1].x = newPt.x; e.pts[1].y = newPt.y; }
    else { e.pts[0].x = newPt.x; e.pts[1].y = newPt.y; }
  } else {
    const idx = e.type === 'circle' ? 0 : Math.min(anchor.i ?? 0, e.pts.length - 1);
    e.pts[idx] = { x: newPt.x, y: newPt.y };
  }
  // povezane točke drugih entitet (skupna vozlišča)
  for (const other of view.entities) {
    if (other.id === e.id) continue;
    for (let i = 0; i < other.pts.length; i++) {
      if (dist(other.pts[i], old) < 1.5) other.pts[i] = { x: newPt.x, y: newPt.y };
    }
  }
  return true;
}

// ---- Zapis generiranega modela v stanje (uporabljajo generatorji) ----
export function applyGenerated(gen) {
  const kindLabel = gen.kind === 'deck' ? 'Terasa' : gen.kind === 'stairs' ? 'Stopnice' : gen.kind === 'facade' ? 'Fasada' : 'WPC ograja';
  pushUndo(`Generirano: ${gen.name || kindLabel}`);
  removeComponentsByGen(gen.genKey);
  const nextViewIds = new Set(Object.keys(gen.views || {}));
  // Odstrani vse prejšnje entitete/kote istega generatorja iz VSEH pogledov (tudi neobveznih, ki jih nova generacija ne vsebuje)
  for (const view of state.views) {
    view.entities = view.entities.filter(e => !(e.meta && e.meta.genKey === gen.genKey));
    view.dims = view.dims.filter(d => d.genKey !== gen.genKey);
  }
  const genPrefix = gen.genKey === 'wpcfence' ? 'wf-' : gen.genKey === 'deck' ? 'deck-' : gen.genKey === 'facade' ? 'fac-' : gen.genKey === 'stairs' ? 'stair-' : '';
  for (const [viewId, v] of Object.entries(gen.views)) {
    const view = ensureView(viewId, v.name || viewId, gen.kind || '');
    // Počisti tudi stare neoznačene samodejne napise iz prejšnjih različic (brez genKey, role==='label', ne ročni)
    view.entities = view.entities.filter(e => !(e.meta && !e.meta.genKey && e.meta.role === 'label' && !e.meta.manual && (!genPrefix || viewId.startsWith(genPrefix))));
    view.entities.push(...v.entities);
    view.dims.push(...v.dims);
  }
  if (genPrefix) {
    state.views = state.views.filter(v => !v.id.startsWith(genPrefix) || nextViewIds.has(v.id) || v.entities.length > 0 || v.dims.length > 0);
  }
  for (const c of gen.components) state.components.push(c);
  state.assembly = state.assembly.filter(a => a.genKey !== gen.genKey).concat(gen.assembly || []);
  state.assembly.sort((a, b) => (a.genKey || '').localeCompare(b.genKey || '') || a.n - b.n);
  if (gen.reports) {
    state.reports = Object.assign({}, state.reports, { [gen.genKey]: gen.reports });
  }
  if (gen.model) {
    state.models = Object.assign({}, state.models, { [gen.genKey]: { name: gen.name, elements: gen.model } });
  }
  state.generators[gen.kind] = { params: gen.params || null, summary: gen.summary, name: gen.name };
  commit();
}

// ---- Kosovnica: agregacija komponent ----
export function entitiesOfComponent(compId) {
  const out = [];
  for (const v of state.views) for (const e of v.entities) if (e.componentId === compId) out.push(e);
  return out;
}
export function bomRows() {
  const rows = [];
  for (const c of state.components) {
    const ents = entitiesOfComponent(c.id);
    let modelPieces = [];
    if (!ents.length) {
      // kosi, ki živijo le v 3D modelu (npr. nosilci), se štejejo iz modela
      for (const m of Object.values(state.models || {})) {
        for (const e of m.elements) {
          if (e.compId === c.id) modelPieces.push(e.pieceLen ?? Math.max(e.L, e.W, e.H));
        }
      }
    }
    let qty = 0, totalLen = 0, pieces = [];
    if (c.mode === 'fixed') {
      qty = c.qty || 0;
      if (c.formula) {
        const target = c.formula.compId ? entitiesOfComponent(c.formula.compId) : [];
        qty = Math.round(target.length * (c.formula.factor || 1) * (c.formula.perEntity || 1));
        if (c.formula.add) qty += c.formula.add;
      }
    } else if (c.mode === 'm') {
      totalLen = ents.reduce((s, e) => s + entityLength(e), 0);
      qty = totalLen / 1000;
      const stock = c.stockLen || 5800;
      pieces = splitLength(totalLen, stock);
    } else { // kos
      pieces = (ents.length ? ents.map(e => entityLength(e)) : modelPieces).filter(l => l > 0.5);
      qty = pieces.length;
      totalLen = pieces.reduce((s, l) => s + l, 0);
      if (c.fixedQtyPerEntity) qty = pieces.length * c.fixedQtyPerEntity;
    }
    rows.push({ comp: c, qty, totalLen, pieces, unit: c.unit || (c.mode === 'm' ? 'm' : 'kos'), ents, est: ents.some(e => e.meta && isNonFieldConfidence(e.meta.confidence)) });
  }
  return rows;
}
function splitLength(total, stock) {
  const out = [];
  let rest = total;
  while (rest > 0.5) {
    const l = Math.min(rest, stock);
    out.push(l);
    rest -= l;
  }
  return out;
}

export function findComponent(id) { return state.components.find(c => c.id === id) || null; }
export function addComponent(c) {
  c.id = c.id || uid('c');
  state.components.push(c);
  return c;
}
export function removeComponentsByGen(genKey) {
  const ids = new Set(state.components.filter(c => c.genKey === genKey).map(c => c.id));
  state.components = state.components.filter(c => c.genKey !== genKey);
  for (const v of state.views) v.entities = v.entities.filter(e => !e.componentId || !ids.has(e.componentId));
}

// ---- Stopnje zanesljivosti meritev (4-stopenjski model) ----
export const CONFIDENCE_LEVELS = {
  measured:        { id: 'measured',        label: '✓ merjeno',               short: 'merjeno',       badge: 'ok',   fieldConfirmed: true,  cutAllowed: true  },
  plan_read:       { id: 'plan_read',       label: '📄 prebrano iz načrta',    short: 'iz načrta',     badge: 'plan', fieldConfirmed: false, cutAllowed: false },
  plan_calibrated: { id: 'plan_calibrated', label: '📐 kalibrirano iz načrta', short: 'kalibr. načrt', badge: 'plan', fieldConfirmed: false, cutAllowed: false },
  estimated:       { id: 'estimated',       label: '≈ ocenjeno',              short: 'ocenjeno',      badge: 'warn', fieldConfirmed: false, cutAllowed: false },
};
export function normalizeConfidence(conf) {
  return Object.prototype.hasOwnProperty.call(CONFIDENCE_LEVELS, conf) ? conf : 'measured';
}
export function isPlanConfidence(conf) {
  return conf === 'plan_read' || conf === 'plan_calibrated';
}
export function isNonFieldConfidence(conf) {
  return conf === 'estimated' || conf === 'plan_read' || conf === 'plan_calibrated';
}
export function confidenceMeta(conf) {
  return CONFIDENCE_LEVELS[normalizeConfidence(conf)];
}
export function isFieldMeasured(m) {
  return normalizeConfidence(m?.confidence) === 'measured';
}

// ---- Meritve ----
export function addMeasurement(m) {
  pushUndo('Dodana meritev: ' + (m.label || m.name || m.type || 'mera'));
  m.id = m.id || uid('m');
  m.confidence = normalizeConfidence(m.confidence);
  m.created = m.created || new Date().toISOString().slice(0, 16).replace('T', ' ');
  state.measurements.push(m);
  commit();
  return m;
}
export function updateMeasurement(id, patch) {
  const m = state.measurements.find(m => m.id === id);
  if (!m) return null;
  pushUndo('Posodobljena meritev: ' + (m.label || id));
  Object.assign(m, patch);
  commit();
  return m;
}
export function removeMeasurement(id) {
  const m = state.measurements.find(x => x.id === id);
  pushUndo('Izbrisana meritev: ' + (m?.label || id));
  state.measurements = state.measurements.filter(x => x.id !== id);
  commit();
}

// ---- Formatiranje po enotah projekta ----
export function unitLabel() { return state.project.units || 'mm'; }
export function fmtM(mm, dec = null) {
  const u = unitLabel();
  const p = state.project.precision ?? 1;
  const v = u === 'cm' ? mm / 10 : u === 'm' ? mm / 1000 : mm;
  let d = dec;
  if (d === null) d = u === 'm' ? 3 : u === 'cm' ? 1 : (p ?? 0);
  return v.toFixed(d).replace('.', ',') + ' ' + u;
}
export function fmtMshort(mm) {
  const u = unitLabel();
  const v = u === 'cm' ? mm / 10 : u === 'm' ? mm / 1000 : mm;
  const d = u === 'm' ? 3 : u === 'cm' ? 1 : 0;
  return v.toFixed(d).replace('.', ',');
}
