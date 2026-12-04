// Glasovni vnos in branje na glas (Web Speech API) – po vzoru terenskih aplikacij
// 2026: živ prepis med govorom, jasni popravki, vedno tudi tekstovni vnos.
// Zaznavanje zmogljivosti: kjer prepoznavanje ne deluje (npr. Firefox), gumb
// skrijemo; branje na glas ostane na voljo, kjer je sinteza podprta.
const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

// SVG ikone (namesto čustvenih znakov, ki se v nekaterih brskalnikih ne izrišejo)
export const SVG_ICONS = {
  mic: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="21"/></svg>',
  speaker: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9a4 4 0 0 1 0 6"/></svg>',
  camera: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

function getRecognition() {
  if (typeof window === 'undefined') return null;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  return SR ? new SR() : null;
}
export function voiceSupported() { return getRecognition() !== null; }
export function speechSupported() { return typeof window !== 'undefined' && !!window.speechSynthesis; }

// prijazna sporočila o napakah (vir: pogoste kode Web Speech API)
const ERRORS = {
  'not-allowed': 'Dovoljenje za mikrofon je zavrnjeno – dovolite ga v nastavitvah brskalnika.',
  'no-speech': 'Nisem zaslišal govora – poskusite znova in govorite jasneje.',
  'network': 'Prepoznavanje govora potrebuje povezavo – poskusite znova ali vnesite ročno.',
  'audio-capture': 'Mikrofon ni na voljo – preverite napravo.',
  'service-not-allowed': 'Storitev prepoznavanja ni na voljo v tem brskalniku.',
};

let active = null;

/**
 * Začne glasovni vnos v ciljno polje.
 * onInterim(sestavljenoBesedilo) – živi prepis; onFinal(besedilo) – končno.
 */
export function startVoice(target, { onInterim, onFinal, lang = 'sl-SI' } = {}) {
  const rec = getRecognition();
  if (!rec) return null;
  stopVoice();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  const base = (target && target.value) ? String(target.value).trim() : '';
  rec.onresult = (ev) => {
    let interim = '', final = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) final += r[0].transcript;
      else interim += r[0].transcript;
    }
    const text = (base ? base + ' ' : '') + (final || interim);
    if (target) target.value = text.trim();
    if (final) { onFinal && onFinal(text.trim()); }
    else { onInterim && onInterim(text.trim()); }
  };
  rec.onerror = (ev) => {
    const msg = ERRORS[ev.error] || ('Napaka prepoznavanja govora: ' + ev.error);
    onFinal && onFinal(null, msg);
  };
  rec.onend = () => { active = null; onInterim && onInterim(null, true); };
  rec.start();
  active = rec;
  return rec;
}
export function stopVoice() {
  if (active) { try { active.stop(); } catch (e) { /* tiho */ } active = null; }
}

// branje besedila na glas (varnostno: najprej prekličemo morebitne zaostanke)
export function speak(text, lang = 'sl-SI') {
  if (!speechSupported() || !text) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new window.SpeechSynthesisUtterance(String(text).replace(/<[^>]*>/g, ''));
    u.lang = lang;
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
    return true;
  } catch (e) { return false; }
}

// ---- UI: gumbi 🎤 ob poljih in 🔊 ob besedilih ----
function buildMicButton(targetId) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'voice-btn';
  btn.setAttribute('aria-label', 'Glasovni vnos – začnite govoriti');
  btn.title = 'Glasovni vnos (govorite namesto tipkanja)';
  btn.innerHTML = SVG_ICONS.mic;
  btn.addEventListener('click', () => {
    const target = el(targetId) || document.getElementById(targetId);
    if (!target) return;
    if (btn.classList.contains('listening')) {
      stopVoice();
      btn.classList.remove('listening');
      return;
    }
    btn.classList.add('listening');
    target.focus();
    const ok = startVoice(target, {
      onInterim: (text, ended) => {
        if (ended) btn.classList.remove('listening');
      },
      onFinal: (text, err) => {
        btn.classList.remove('listening');
        if (err) {
          const t = el('toast');
          if (t) { t.textContent = err; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3600); }
        } else {
          target.dispatchEvent(new window.Event('input', { bubbles: true }));
          target.dispatchEvent(new window.Event('change', { bubbles: true }));
        }
      },
    });
    if (!ok) btn.classList.remove('listening');
  });
  return btn;
}

export function initVoice() {
  if (typeof document === 'undefined') return;
  // 1) glasovni vnos: vnosna vrstica SOMA in polje mere
  for (const id of ['soma-text', 'meas-value', 'meas-name']) {
    const target = el(id);
    if (!target || !voiceSupported()) continue;
    if (target.dataset.voice) continue;
    target.dataset.voice = '1';
    const btn = buildMicButton(id);
    target.insertAdjacentElement('afterend', btn);
    btn.style.marginLeft = '6px';
  }
  // 2) branje na glas: gumbi 🔊 ob besedilih (delegirano – deluje tudi dinamično)
  if (speechSupported()) {
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-speak]');
      if (b) speak(b.dataset.speak);
    });
    // dodaj gumb 🔊 vsaki kartici odgovora SOMA
    const decorate = () => {
      document.querySelectorAll('.soma-card .soma-answer:not([data-spoken])').forEach(node => {
        node.dataset.spoken = '1';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'voice-btn small';
        b.setAttribute('aria-label', 'Preberi odgovor na glas');
        b.title = 'Preberi na glas';
        b.innerHTML = SVG_ICONS.speaker;
        b.dataset.speak = node.textContent;
        node.insertAdjacentElement('beforebegin', b);
      });
    };
    if (typeof window !== 'undefined') {
      setInterval(() => { if (document.getElementById('soma-panel')?.classList.contains('open')) decorate(); }, 800);
    }
  }
}
