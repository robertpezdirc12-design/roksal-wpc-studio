// Nastavitve izkušnje: tema (sistemsko/svetlo/temno), zvočni znaki, gibanje in dnevni proračun AI.
// Vzorci 2026: zvok je droben znak povratne informacije (privzeto IZKLOPLJEN,
// vedno z vizualnim dvojnikom); tema sledi sistemu, uporabnik lahko preklopi;
// gibanje je mogoče zmanjšati neodvisno od sistema; poraba AI je pregledna in omejena.
const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const KEY = 'roksal-settings-v1';
const AI_USAGE_KEY = 'roksal-ai-usage-v1';

const DEFAULTS = { theme: 'system', sound: false, motion: 'system', aiDailyLimit: 50 };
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

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function getAiUsage() {
  const day = todayIso();
  const limit = Math.max(0, parseInt(settings.aiDailyLimit ?? 50, 10) || 0);
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = JSON.parse(localStorage.getItem(AI_USAGE_KEY) || '{}');
      if (raw && raw.day === day && typeof raw.calls === 'number') {
        return { day, calls: raw.calls, byTask: raw.byTask || {}, limit };
      }
    }
  } catch (e) { /* tiho */ }
  return { day, calls: 0, byTask: {}, limit };
}

export function canUseAiCall() {
  const u = getAiUsage();
  return !(u.limit > 0 && u.calls >= u.limit);
}

export function recordAiCall(promptId = 'intent') {
  const cur = getAiUsage();
  const next = {
    day: cur.day,
    calls: cur.calls + 1,
    byTask: { ...cur.byTask, [promptId]: (cur.byTask[promptId] || 0) + 1 },
  };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(AI_USAGE_KEY, JSON.stringify(next));
  } catch (e) { /* tiho */ }
  return { ...next, limit: cur.limit };
}

export function resetAiUsage() {
  const next = { day: todayIso(), calls: 0, byTask: {} };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(AI_USAGE_KEY, JSON.stringify(next));
  } catch (e) { /* tiho */ }
  return { ...next, limit: Math.max(0, parseInt(settings.aiDailyLimit ?? 50, 10) || 0) };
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
export function playHaptic(kind = 'tap') {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    if (kind === 'ok') navigator.vibrate([12, 30, 12]);
    else if (kind === 'error') navigator.vibrate([40, 40, 40]);
    else navigator.vibrate(10);
    return true;
  } catch (e) { return false; }
}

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
    const f = kind === 'ok' ? 660 : kind === 'error' ? 220 : kind === 'click' ? 520 : 440;
    osc.frequency.setValueAtTime(f, now);
    if (kind === 'ok') osc.frequency.setValueAtTime(f * 1.33, now + 0.07);
    if (kind === 'error') osc.frequency.setValueAtTime(f * 0.8, now + 0.06);
    gain.gain.setValueAtTime(0.0, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.012);
    const dur = kind === 'ok' ? 0.18 : kind === 'error' ? 0.22 : kind === 'click' ? 0.06 : 0.08;
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.start(now);
    osc.stop(now + (kind === 'ok' ? 0.2 : kind === 'error' ? 0.24 : kind === 'click' ? 0.07 : 0.1));
  } catch (e) { /* okolje brez zvoka */ }
}

function labelFor(k) { return { system: 'Sistemsko', light: 'Svetlo', dark: 'Temno' }[k] || k; }

function formatAiMeter(u) {
  return `AI: ${u.calls} klicev danes${u.limit > 0 ? ` (dnevni proračun: ${u.limit})` : ' (brez lokalne omejitve)'}`;
}

function renderPanel() {
  const host = el('settings-body');
  if (!host) return;
  const usage = getAiUsage();
  host.innerHTML = `
    <div class="form">
      <label for="set-theme">Tema
        <select id="set-theme">
          <option value="system" ${settings.theme === 'system' ? 'selected' : ''}>Sistemsko (sledi napravi)</option>
          <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Svetla</option>
          <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Temna</option>
        </select>
      </label>
      <label class="chk-inline" for="set-sound"><input type="checkbox" id="set-sound" ${settings.sound ? 'checked' : ''}> Zvočni znaki ob potrditvah (tihi »klik«)</label>
      <label for="set-motion">Gibanje
        <select id="set-motion">
          <option value="system" ${settings.motion === 'system' ? 'selected' : ''}>Sistemsko</option>
          <option value="reduced" ${settings.motion === 'reduced' ? 'selected' : ''}>Zmanjšano (brez animacij)</option>
        </select>
      </label>
      <div class="set-ai-box" id="set-ai-box" style="margin-top:8px;padding:10px 12px;border:1px solid var(--line,#cbd5e1);border-radius:8px;">
        <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <b id="set-ai-meter" style="font-size:13px">${formatAiMeter(usage)}</b>
          <button type="button" class="btn small" id="set-ai-reset">Ponastavi števec</button>
        </div>
        <label for="set-ai-limit" style="margin-top:8px">Dnevni proračun AI klicev (0 = neomejeno)
          <input type="number" id="set-ai-limit" min="0" max="1000" step="5" value="${usage.limit}">
        </label>
      </div>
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
    playSound('ok');
  });
  el('set-motion')?.addEventListener('change', (ev) => setSetting('motion', ev.target.value));
  el('set-ai-limit')?.addEventListener('change', (ev) => {
    const v = Math.max(0, Math.min(1000, parseInt(ev.target.value, 10) || 0));
    ev.target.value = String(v);
    setSetting('aiDailyLimit', v);
    const meter = el('set-ai-meter');
    if (meter) meter.textContent = formatAiMeter(getAiUsage());
  });
  el('set-ai-reset')?.addEventListener('click', () => {
    const u = resetAiUsage();
    const meter = el('set-ai-meter');
    if (meter) meter.textContent = formatAiMeter(u);
  });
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
