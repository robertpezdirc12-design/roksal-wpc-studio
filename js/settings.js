// Nastavitve izkušnje: tema (sistemsko/svetlo/temno), zvočni znaki, gibanje.
// Vzorci 2026: zvok je droben znak povratne informacije (privzeto IZKLOPLJEN,
// vedno z vizualnim dvojnikom); tema sledi sistemu, uporabnik lahko preklopi;
// gibanje je mogoče zmanjšati neodvisno od sistema.
const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const KEY = 'roksal-settings-v1';

const DEFAULTS = { theme: 'system', sound: false, motion: 'system' };
let settings = { ...DEFAULTS };
try {
  if (typeof localStorage !== 'undefined') {
    settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  }
} catch (e) { settings = { ...DEFAULTS }; }

function save() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* tiho */ }
}
export function getSettings() { return { ...settings }; }
export function setSetting(key, value) {
  settings[key] = value;
  save();
  applyAll();
}

function applyTheme() {
  if (typeof document === 'undefined') return;
  const dark = settings.theme === 'dark'
    || (settings.theme === 'system' && typeof window !== 'undefined'
      && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.body.classList.toggle('theme-dark', !!dark);
  document.body.classList.toggle('theme-light', settings.theme === 'light');
}
function applyMotion() {
  if (typeof document === 'undefined') return;
  document.body.classList.toggle('motion-reduced', settings.motion === 'reduced');
}
function applyAll() { applyTheme(); applyMotion(); }

// drobni zvočni znaki (sintetizirani – brez datotek); delujejo le vklopljeni
let audioCtx = null;
export function playSound(kind = 'tap') {
  if (!settings.sound || typeof window === 'undefined') return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.type = 'sine';
    const f = kind === 'ok' ? 660 : 440;
    osc.frequency.setValueAtTime(f, now);
    if (kind === 'ok') osc.frequency.setValueAtTime(f * 1.33, now + 0.07);
    gain.gain.setValueAtTime(0.0, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'ok' ? 0.18 : 0.08));
    osc.start(now);
    osc.stop(now + (kind === 'ok' ? 0.2 : 0.1));
  } catch (e) { /* okolje brez zvoka */ }
}

function labelFor(k) { return { system: 'Sistemsko', light: 'Svetlo', dark: 'Temno' }[k] || k; }

function renderPanel() {
  const host = el('settings-body');
  if (!host) return;
  host.innerHTML = `
    <div class="form">
      <label>Tema
        <select id="set-theme">
          <option value="system" ${settings.theme === 'system' ? 'selected' : ''}>Sistemsko (sledi napravi)</option>
          <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Svetla</option>
          <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Temna</option>
        </select>
      </label>
      <label class="chk-inline"><input type="checkbox" id="set-sound" ${settings.sound ? 'checked' : ''}> Zvočni znaki ob potrditvah (tihi »klik«)</label>
      <label>Gibanje
        <select id="set-motion">
          <option value="system" ${settings.motion === 'system' ? 'selected' : ''}>Sistemsko</option>
          <option value="reduced" ${settings.motion === 'reduced' ? 'selected' : ''}>Zmanjšano (brez animacij)</option>
        </select>
      </label>
      <p class="hint">Nastavitve veljajo za ta brskalnik. Zvok ima vedno tudi vizualni dvojnik; zmanjšano gibanje ugasne animacije.</p>
    </div>`;
  el('set-theme')?.addEventListener('change', (ev) => {
    setSetting('theme', ev.target.value);
    if (typeof window !== 'undefined') {
      const t = el('toast');
      if (t) { t.textContent = 'Tema: ' + labelFor(ev.target.value); t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2400); }
    }
  });
  el('set-sound')?.addEventListener('change', (ev) => {
    setSetting('sound', ev.target.checked);
    playSound('ok'); // takojšnji predogled zvoka
  });
  el('set-motion')?.addEventListener('change', (ev) => setSetting('motion', ev.target.value));
}

export function cycleTheme() {
  const sysDark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const order = sysDark ? ['system', 'light', 'dark'] : ['system', 'dark', 'light'];
  const next = order[(order.indexOf(settings.theme) + 1) % order.length];
  setSetting('theme', next);
  return next;
}

export function initSettings() {
  if (typeof document === 'undefined') return;
  applyAll();
  // tema sledi sistemu, ko je izbrana sistemska
  if (typeof window !== 'undefined' && window.matchMedia) {
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
        if (settings.theme === 'system') applyTheme();
      });
    } catch (e) { /* starejši brskalniki */ }
  }
  el('btn-settings')?.addEventListener('click', () => {
    renderPanel();
    el('modal-settings')?.classList.add('open');
  });
  el('set-close')?.addEventListener('click', () => el('modal-settings')?.classList.remove('open'));
  el('modal-settings')?.addEventListener('click', (ev) => {
    if (ev.target === el('modal-settings')) el('modal-settings')?.classList.remove('open');
  });
}
