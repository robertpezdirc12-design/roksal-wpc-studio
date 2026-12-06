// i18n plast (sl / en): slovar kromatskih besedil vmesnika + Intl oblikovanje.
// Globoka vsebina (opisi kontrol, poročila) ostaja v slovenščini s povratnim
// prevodom; jezik se shranji in uporabi tudi v <html lang>.
const DICT = {
  sl: {
    'app.name': 'Roksal WPC Studio',
    'menu.view': 'Prikaz', 'menu.flow': 'Naročilo', 'menu.content': 'Vsebina', 'menu.file': 'Datoteka',
    'btn.search': 'Išči / ukazi', 'btn.print': 'Natisni / PDF', 'btn.pdf': 'PDF (arhivski)',
    'btn.pdfa': 'PDF/A (arhivsko)', 'btn.export': 'Izvozi', 'btn.close': 'Zapri', 'btn.skip': 'Preskoči in razišči sam',
    'btn.next': 'Naprej', 'btn.prev': 'Nazaj', 'btn.generate': 'Generiraj model', 'btn.templates': 'Predloge projektov',
    'btn.photoview': 'Pogled na fotografiji', 'btn.library': 'Projektna knjižnica', 'btn.help': 'Pomoč / voden ogled',
    'welcome.title': 'Projektiranje WPC konstrukcij – od meritev do ponudbe',
    'welcome.cta': 'Hitri začetek', 'welcome.continue': 'Nadaljuj delo', 'welcome.demo': 'Demo projekt',
    'welcome.alt': 'ali raziščite sami',
    'label.project': 'Projekt', 'label.material': 'Material tega modula', 'label.control': 'Kontrola',
    'label.saved': 'Shranjeno', 'label.saving': 'Shranjevanje …', 'label.step': 'korak',
    'lang.label': 'Jezik / Language',
  },
  en: {
    'app.name': 'Roksal WPC Studio',
    'menu.view': 'View', 'menu.flow': 'Order', 'menu.content': 'Content', 'menu.file': 'File',
    'btn.search': 'Search / commands', 'btn.print': 'Print / PDF', 'btn.pdf': 'PDF (archive)',
    'btn.pdfa': 'PDF/A (archival)', 'btn.export': 'Export', 'btn.close': 'Close', 'btn.skip': 'Skip and explore',
    'btn.next': 'Next', 'btn.prev': 'Back', 'btn.generate': 'Generate model', 'btn.templates': 'Project templates',
    'btn.photoview': 'View on photo', 'btn.library': 'Project library', 'btn.help': 'Help / guided tour',
    'welcome.title': 'WPC construction design – from measurements to quote',
    'welcome.cta': 'Quick start', 'welcome.continue': 'Continue work', 'welcome.demo': 'Demo project',
    'welcome.alt': 'or explore on your own',
    'label.project': 'Project', 'label.material': 'Module material', 'label.control': 'QC',
    'label.saved': 'Saved', 'label.saving': 'Saving…', 'label.step': 'step',
    'lang.label': 'Language / Jezik',
  },
};

let lang = 'sl';
export function getLang() { return lang; }
export function setLang(l) {
  lang = l === 'en' ? 'en' : 'sl';
  try { if (typeof localStorage !== 'undefined') localStorage.setItem('roksal-lang', lang); } catch (e) { /* tiho */ }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}
export function t(key) {
  return (DICT[lang] && DICT[lang][key]) || DICT.sl[key] || key;
}
export function fmtNum(v, d = 2) {
  try { return new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'sl-SI', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v); } catch (e) { return String(v); }
}
export function fmtDate(dt = new Date()) {
  try { return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'sl-SI').format(dt); } catch (e) { return String(dt); }
}

// uporaba jezika na ključnih elementih (data-i18n="ključ" -> textContent)
export function applyI18n() {
  if (typeof document === 'undefined') return;
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('roksal-lang') : null;
    if (saved) lang = saved === 'en' ? 'en' : 'sl';
  } catch (e) { /* tiho */ }
  document.documentElement.lang = lang;
  for (const n of document.querySelectorAll('[data-i18n]')) {
    n.textContent = t(n.getAttribute('data-i18n'));
  }
}
