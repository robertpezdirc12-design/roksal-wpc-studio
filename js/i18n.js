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
  hr: {
    'app.name': 'Roksal WPC Studio',
    'menu.view': 'Prikaz', 'menu.flow': 'Narudžba', 'menu.content': 'Sadržaj', 'menu.file': 'Datoteka',
    'btn.search': 'Traži / naredbe', 'btn.print': 'Ispis / PDF', 'btn.pdf': 'PDF (arhivski)',
    'btn.pdfa': 'PDF/A (arhivski)', 'btn.export': 'Izvoz', 'btn.close': 'Zatvori', 'btn.skip': 'Preskoči i istraži',
    'btn.next': 'Dalje', 'btn.prev': 'Natrag', 'btn.generate': 'Generiraj model', 'btn.templates': 'Predlošci projekata',
    'btn.photoview': 'Prikaz na fotografiji', 'btn.library': 'Knjižnica projekata', 'btn.help': 'Pomoć / vodič',
    'welcome.title': 'Projektiranje WPC konstrukcija – od izmjere do ponude',
    'welcome.cta': 'Brzi početak', 'welcome.continue': 'Nastavi rad', 'welcome.demo': 'Demo projekt',
    'welcome.alt': 'ili istražite sami',
    'label.project': 'Projekt', 'label.material': 'Materijal modula', 'label.control': 'Kontrola',
    'label.saved': 'Spremljeno', 'label.saving': 'Spremanje …', 'label.step': 'korak',
    'lang.label': 'Jezik / Language',
  },
  de: {
    'app.name': 'Roksal WPC Studio',
    'menu.view': 'Ansicht', 'menu.flow': 'Auftrag', 'menu.content': 'Inhalt', 'menu.file': 'Datei',
    'btn.search': 'Suche / Befehle', 'btn.print': 'Drucken / PDF', 'btn.pdf': 'PDF (Archiv)',
    'btn.pdfa': 'PDF/A (Archiv)', 'btn.export': 'Exportieren', 'btn.close': 'Schließen', 'btn.skip': 'Überspringen',
    'btn.next': 'Weiter', 'btn.prev': 'Zurück', 'btn.generate': 'Modell erzeugen', 'btn.templates': 'Projektvorlagen',
    'btn.photoview': 'Fotoansicht', 'btn.library': 'Projektbibliothek', 'btn.help': 'Hilfe / Rundgang',
    'welcome.title': 'WPC-Konstruktionsplanung – vom Aufmaß bis zum Angebot',
    'welcome.cta': 'Schnellstart', 'welcome.continue': 'Weiterarbeiten', 'welcome.demo': 'Demo-Projekt',
    'welcome.alt': 'oder selbst erkunden',
    'label.project': 'Projekt', 'label.material': 'Modulmaterial', 'label.control': 'Prüfung',
    'label.saved': 'Gespeichert', 'label.saving': 'Speichern …', 'label.step': 'Schritt',
    'lang.label': 'Sprache / Jezik',
  },
};

const SUPPORTED_LANGS = new Set(['sl', 'en', 'hr', 'de']);
const LOCALE_MAP = { sl: 'sl-SI', en: 'en-GB', hr: 'hr-HR', de: 'de-DE' };
let lang = 'sl';
export function getLang() { return lang; }
export function setLang(l) {
  lang = SUPPORTED_LANGS.has(l) ? l : 'sl';
  try { if (typeof localStorage !== 'undefined') localStorage.setItem('roksal-lang', lang); } catch (e) { /* tiho */ }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}
export function t(key) {
  return (DICT[lang] && DICT[lang][key]) || DICT.sl[key] || key;
}
export function fmtNum(v, d = 2) {
  try { return new Intl.NumberFormat(LOCALE_MAP[lang] || 'sl-SI', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v); } catch (e) { return String(v); }
}
export function fmtDate(dt = new Date()) {
  try { return new Intl.DateTimeFormat(LOCALE_MAP[lang] || 'sl-SI').format(dt); } catch (e) { return String(dt); }
}

// uporaba jezika na ključnih elementih (data-i18n="ključ" -> textContent)
export function applyI18n() {
  if (typeof document === 'undefined') return;
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('roksal-lang') : null;
    if (saved && SUPPORTED_LANGS.has(saved)) lang = saved;
  } catch (e) { /* tiho */ }
  document.documentElement.lang = lang;
  for (const n of document.querySelectorAll('[data-i18n]')) {
    n.textContent = t(n.getAttribute('data-i18n'));
  }
}
