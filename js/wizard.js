// Vodeni koraki v generatorjih (po vzoru Trex/Chief Architect): ① Mere →
// ② Obloga → ③ Podkonstrukcija → ④ Detajli → ⑤ Generiranje.
// Napredno razkrivanje: naenkrat en korak, predogled in živa cena sta vedno vidna.
// Vsa polja ostanejo v DOM-u (skrita) – skripte in testi jih lahko nastavljajo neposredno.
const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

export const WIZ_STEPS = [
  { title: 'Mere in oblika', short: 'Mere' },
  { title: 'Obloga (deske)', short: 'Obloga' },
  { title: 'Podkonstrukcija in pritrditev', short: 'Podkonstrukcija' },
  { title: 'Detajli in zaključki', short: 'Detajli' },
  { title: 'Generiranje modela', short: 'Generiranje' },
];

export const PHOTO_CARDS = [
  {
    sub: 'fence', kind: 'wpcfence', title: 'WPC ograja',
    desc: 'Vrtne, dvoriščne in balkonske ograje z vrati',
    svg: `<svg viewBox="0 0 220 108" width="100%" height="88" aria-hidden="true">
      <defs><linearGradient id="skyF" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#dbeafe"/><stop offset="100%" stop-color="#eff6ff"/></linearGradient></defs>
      <rect width="220" height="78" fill="url(#skyF)"/><rect y="76" width="220" height="32" fill="#bbf7d0"/>
      <rect x="14" y="18" width="58" height="58" rx="2" fill="#f8fafc" stroke="#cbd5e1"/><polygon points="10,18 43,4 76,18" fill="#475569"/>
      <rect x="28" y="34" width="16" height="22" fill="#93c5fd"/>
      <g fill="#9a6338" stroke="#5c3a1e" stroke-width=".6">
        <rect x="26" y="46" width="54" height="5"/><rect x="26" y="53" width="54" height="5"/><rect x="26" y="60" width="54" height="5"/><rect x="26" y="67" width="54" height="5"/>
        <rect x="86" y="46" width="54" height="5"/><rect x="86" y="53" width="54" height="5"/><rect x="86" y="60" width="54" height="5"/><rect x="86" y="67" width="54" height="5"/>
        <rect x="146" y="46" width="50" height="5"/><rect x="146" y="53" width="50" height="5"/><rect x="146" y="60" width="50" height="5"/><rect x="146" y="67" width="50" height="5"/>
      </g>
      <g fill="#1e293b"><rect x="22" y="42" width="5" height="38"/><rect x="81" y="42" width="5" height="38"/><rect x="141" y="42" width="5" height="38"/><rect x="196" y="42" width="5" height="38"/></g>
      <g fill="#94a3b8"><rect x="19" y="79" width="11" height="5"/><rect x="78" y="79" width="11" height="5"/><rect x="138" y="79" width="11" height="5"/><rect x="193" y="79" width="11" height="5"/></g>
    </svg>`,
  },
  {
    sub: 'deck', kind: 'deck', title: 'WPC terasa',
    desc: 'Pohodne terase na podnožjih (pravokotne ali L-oblike)',
    svg: `<svg viewBox="0 0 220 108" width="100%" height="88" aria-hidden="true">
      <rect width="220" height="64" fill="#e0f2fe"/><rect y="64" width="220" height="44" fill="#dcfce7"/>
      <rect x="20" y="12" width="180" height="48" fill="#f1f5f9" stroke="#cbd5e1"/>
      <rect x="52" y="20" width="44" height="40" fill="#bae6fd" stroke="#64748b"/><line x1="74" y1="20" x2="74" y2="60" stroke="#64748b"/>
      <polygon points="16,60 204,60 214,94 6,94" fill="#9a6338" stroke="#5c3a1e" stroke-width="1"/>
      <g stroke="#5c3a1e" stroke-width=".9" opacity=".75">
        <line x1="14" y1="67" x2="206" y2="67"/><line x1="12" y1="74" x2="208" y2="74"/><line x1="9" y1="81" x2="211" y2="81"/><line x1="7" y1="88" x2="213" y2="88"/>
      </g>
      <rect x="6" y="94" width="208" height="5" fill="#334155"/>
    </svg>`,
  },
  {
    sub: 'stairs', kind: 'stairs', title: 'Zunanje stopnice',
    desc: 'Jeklene tetive, WPC nastopne ploskve in varnostni ročaj',
    svg: `<svg viewBox="0 0 220 108" width="100%" height="88" aria-hidden="true">
      <rect width="220" height="78" fill="#eff6ff"/><rect y="78" width="220" height="30" fill="#dcfce7"/>
      <rect x="18" y="32" width="54" height="48" fill="#e2e8f0" stroke="#94a3b8"/>
      <polygon points="72,34 176,80 176,86 72,42" fill="#334155"/>
      <g fill="#9a6338" stroke="#5c3a1e" stroke-width=".7">
        <rect x="72" y="32" width="24" height="5"/><rect x="92" y="41" width="24" height="5"/><rect x="112" y="50" width="24" height="5"/>
        <rect x="132" y="59" width="24" height="5"/><rect x="152" y="68" width="24" height="5"/><rect x="170" y="77" width="24" height="5"/>
      </g>
      <line x1="74" y1="14" x2="184" y2="62" stroke="#1e293b" stroke-width="3"/><line x1="76" y1="15" x2="76" y2="34" stroke="#475569" stroke-width="2"/><line x1="180" y1="60" x2="180" y2="78" stroke="#475569" stroke-width="2"/>
    </svg>`,
  },
  {
    sub: 'facade', kind: 'facade', title: 'Prezračevana fasada',
    desc: '4-slojna prezračevana WPC fasadna obloga z izrezi',
    svg: `<svg viewBox="0 0 220 108" width="100%" height="88" aria-hidden="true">
      <rect width="220" height="84" fill="#e0f2fe"/><rect y="84" width="220" height="24" fill="#cbd5e1"/>
      <rect x="30" y="14" width="160" height="72" rx="2" fill="#9a6338" stroke="#5c3a1e"/>
      <g stroke="#5c3a1e" stroke-width=".8" opacity=".65">
        <line x1="30" y1="24" x2="190" y2="24"/><line x1="30" y1="34" x2="190" y2="34"/><line x1="30" y1="44" x2="190" y2="44"/>
        <line x1="30" y1="54" x2="190" y2="54"/><line x1="30" y1="64" x2="190" y2="64"/><line x1="30" y1="74" x2="190" y2="74"/>
      </g>
      <rect x="56" y="30" width="42" height="34" fill="#bae6fd" stroke="#1e293b" stroke-width="2.5"/>
      <rect x="126" y="30" width="38" height="56" fill="#334155" stroke="#0f172a" stroke-width="2"/>
    </svg>`,
  },
];

// prvo polje vsake vrstice določi korak celotne vrstice
const FIRST_FIELD_STEP = {
  wpcfence: {
    'wf-name': 1, 'wf-segments': 1, 'wf-height': 1,
    'wf-dir': 2,
    'wf-post-profile': 3, 'wf-carriers': 3,
    'wf-handrail': 4, 'wf-gates': 4, 'wf-finish': 4,
    'wf-generate': 5, 'wf-warnings': 5,
  },
  deck: {
    'd-name': 1, 'd-l': 1, 'd-w': 1, 'd-shape': 1, 'd-poly': 1, 'd-obstacles': 1,
    'd-board-dir': 2, 'd-gap': 2,
    'd-joist-profile': 3, 'd-support-spacing': 3,
    'd-slope': 4,
    'd-generate': 5, 'd-warnings': 5,
  },
  stairs: {
    's-name': 1, 's-h': 1, 's-len': 1, 's-w': 1,
    's-tread': 2, 's-gap': 2,
    's-turn': 3, 's-opening': 3, 's-wall': 3,
    's-rail': 4,
    's-generate': 5, 's-warnings': 5,
  },
  facade: {
    'fa-name': 1, 'fa-len': 1, 'fa-h': 1,
    'fa-dir': 2,
    'fa-batten': 3, 'fa-counter': 3, 'fa-vent': 3,
    'fa-corner': 4, 'fa-openings': 4, 'fa-obstacles': 4,
    'fa-generate': 5, 'fa-warnings': 5,
  },
};

const KIND_BY_SUB = { fence: 'wpcfence', deck: 'deck', stairs: 'stairs', facade: 'facade' };
const activeStep = { wpcfence: 1, deck: 1, stairs: 1, facade: 1 };

function stepOfChild(child, map) {
  const fields = child.querySelectorAll ? child.querySelectorAll('input,select,textarea,button') : [];
  for (const f of fields) {
    if (f.id && map[f.id]) return map[f.id];
  }
  if (child.id && map[child.id]) return map[child.id];
  return null; // nepovezana vsebina (opombe, razlage) ostane vedno vidna
}

function buildWizard(kind, formEl) {
  const map = FIRST_FIELD_STEP[kind];
  if (!map || !formEl || formEl.dataset.wizard) return;
  formEl.dataset.wizard = '1';

  // razvrstitev obstoječih otrok forme v korake
  const groups = [[], [], [], [], [], []]; // 1..5
  const extras = [];
  for (const child of [...formEl.children]) {
    const s = stepOfChild(child, map);
    if (s) groups[s].push(child);
    else extras.push(child);
  }

  // prazni koraki se ne prikažejo
  const used = [1, 2, 3, 4, 5].filter(i => groups[i].length);
  if (used.length <= 2) return; // prekratka forma ne potrebuje čarovnika

  const rail = document.createElement('div');
  rail.className = 'gen-steps is-breadcrumb';
  rail.setAttribute('role', 'tablist');
  rail.setAttribute('aria-label', 'Celotna pot korakov konfiguracije');
  rail.innerHTML = used.map((s, idx) => `
    <div class="gen-step" data-step="${s}" role="tab" tabindex="0" aria-selected="false" title="Skok na korak ${idx + 1}: ${WIZ_STEPS[s - 1].title}">
      <span class="gs-num" data-n="${idx + 1}">${idx + 1}</span>
      <span class="gs-lbl">${WIZ_STEPS[s - 1].title}</span>
    </div>${idx < used.length - 1 ? '<span class="gs-bc-sep" aria-hidden="true">›</span>' : ''}`).join('');

  const nav = document.createElement('div');
  nav.className = 'gs-nav';
  nav.innerHTML = `<button type="button" class="btn small" data-gs="prev">← Nazaj</button>
    <span class="muted gs-where"></span>
    <span class="gs-layout-tools">
      <button type="button" class="mini" data-gs="expand" title="Prikaži vsa polja na eni strani (napredni način)">Vsa polja</button>
      <button type="button" class="mini" data-gs="preview" title="Skrij ali prikaži desni stolpec s predogledom" aria-label="Predogled – skrij ali prikaži desni stolpec">Predogled</button>
    </span>
    <button type="button" class="btn small" data-gs="next">Naprej →</button>`;

  formEl.insertBefore(rail, formEl.firstChild);
  const nav2 = nav.cloneNode(true);
  formEl.appendChild(nav2);

  // ovojnica za vsak korak (fragment ohrani pravi vrstni red)
  const wrappers = {};
  const frag = formEl.ownerDocument.createDocumentFragment();
  for (const s of used) {
    const wrap = formEl.ownerDocument.createElement('div');
    wrap.className = 'gs-fields';
    wrap.dataset.step = s;
    for (const child of groups[s]) wrap.appendChild(child);
    frag.appendChild(wrap);
    wrappers[s] = wrap;
  }
  formEl.insertBefore(frag, rail.nextSibling);
  // nepovezana vsebina (opombe ipd.) ostane na dnu, vedno vidna
  for (const child of extras) formEl.appendChild(child);

  // Stranski interaktivni povzetek vsebine po korakih (benz24 vzorec: seznam vsebine ob strani s klikom nazaj na korak)
  const buildWrap = formEl.closest('.build-wrap, .grid-2');
  const rightPanel = buildWrap && buildWrap.children.length > 1 ? buildWrap.children[1] : null;
  let sideChecklist = null;
  if (rightPanel && !rightPanel.querySelector('.wiz-side-summary')) {
    sideChecklist = formEl.ownerDocument.createElement('div');
    sideChecklist.className = 'wiz-side-summary';
    sideChecklist.setAttribute('aria-label', 'Povzetek korakov in vsebine');
    rightPanel.insertBefore(sideChecklist, rightPanel.firstChild);
  }

  const summarizeStepValue = (stepNum) => {
    const w = wrappers[stepNum];
    if (!w) return '';
    if (kind === 'wpcfence' && stepNum === 1) {
      const segTxt = w.querySelector('#wf-segments')?.value || '';
      const segLens = segTxt.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        .map(l => Math.round(+l.split(/[,;\t]+/)[0] || 0)).filter(v => v > 0);
      const totalL = segLens.reduce((s, v) => s + v, 0);
      const h = Math.round(+(w.querySelector('#wf-height')?.value || 0));
      if (totalL > 0 && h > 0) return `${segLens.length > 1 ? segLens.join('+') : totalL} × ${h} mm`;
      if (h > 0) return `višina ${h} mm`;
    }
    const vals = [];
    for (const inp of w.querySelectorAll('input:not([type="checkbox"]):not([type="range"]), select, textarea')) {
      if (inp.id === 'wf-h0' || inp.id === 'wf-hend-total') continue;
      if (inp.tagName === 'SELECT') {
        const opt = inp.options[inp.selectedIndex];
        if (opt && opt.text) vals.push(opt.text.split('·')[0].trim().slice(0, 24));
      } else if (inp.tagName === 'TEXTAREA') {
        const lines = (inp.value || '').trim().split(/\r?\n/).filter(Boolean);
        if (lines.length) vals.push(`${lines.length} vrst.`);
      } else if ((inp.value || '').trim()) {
        vals.push(inp.value.trim().slice(0, 18));
      }
      if (vals.length >= 2) break;
    }
    return vals.join(' · ') || 'privzeto';
  };

  const refreshSideChecklist = (curStep) => {
    if (!sideChecklist) return;
    sideChecklist.innerHTML = `<div class="wiz-ss-title">Celotna pot konfiguracije (klik za vrnitev na korak)</div>
      <div class="wiz-ss-items">${used.map((st, idx) => {
        const isCur = st === curStep;
        const isDone = st < curStep;
        const info = st < 5 ? summarizeStepValue(st) : 'izračun 2D + 3D + BOM';
        return `<button type="button" class="wiz-ss-row ${isCur ? 'cur' : ''} ${isDone ? 'done' : ''}" data-jump-step="${st}">
          <span class="wiz-ss-dot">${isDone ? '✓' : idx + 1}</span>
          <span class="wiz-ss-name">${WIZ_STEPS[st - 1].short}</span>
          <span class="wiz-ss-val">${info.replace(/</g, '&lt;')}</span>
        </button>`;
      }).join('')}</div>`;
    sideChecklist.querySelectorAll('[data-jump-step]').forEach(b => {
      b.addEventListener('click', () => setStep(+b.dataset.jumpStep));
    });
  };

  const setStep = (s) => {
    activeStep[kind] = s;
    for (const [st, wrap] of Object.entries(wrappers)) {
      wrap.classList.toggle('active', +st === s);
    }
    rail.querySelectorAll('.gen-step').forEach((n, idx) => {
      const stNum = +n.dataset.step;
      const on = stNum === s;
      const done = stNum < s;
      n.classList.toggle('active', on);
      n.classList.toggle('done', done);
      n.setAttribute('aria-selected', on ? 'true' : 'false');
      const numEl = n.querySelector('.gs-num');
      if (numEl) numEl.textContent = done ? '✓' : String(idx + 1);
    });
    const curIdx = used.indexOf(s);
    const nextStepNum = curIdx >= 0 && curIdx < used.length - 1 ? used[curIdx + 1] : null;
    const whereTxt = nextStepNum
      ? `Korak ${curIdx + 1}/${used.length}: ${WIZ_STEPS[s - 1].title} › naslednji: ${WIZ_STEPS[nextStepNum - 1].short}`
      : `Korak ${curIdx + 1}/${used.length}: ${WIZ_STEPS[s - 1].title} (zadnji korak)`;
    [nav, nav2].forEach(n => {
      const w = n.querySelector('.gs-where');
      if (w) w.textContent = whereTxt;
      n.querySelector('[data-gs="prev"]')?.toggleAttribute('disabled', s === used[0]);
      const nextBtn = n.querySelector('[data-gs="next"]');
      if (nextBtn) nextBtn.textContent = s === used[used.length - 1] ? '✓ Generiraj model' : `Naprej: ${WIZ_STEPS[nextStepNum - 1].short} →`;
    });
    refreshSideChecklist(s);
  };
  formEl.addEventListener('change', () => refreshSideChecklist(activeStep[kind]));
  const lastStepWrap = wrappers[used[used.length - 1]];
  let genOkBanner = null;
  if (lastStepWrap) {
    genOkBanner = formEl.ownerDocument.createElement('div');
    genOkBanner.className = 'gs-gen-ok';
    genOkBanner.hidden = true;
    genOkBanner.setAttribute('role', 'status');
    genOkBanner.setAttribute('aria-live', 'polite');
    lastStepWrap.insertBefore(genOkBanner, lastStepWrap.firstChild);
  }

  const go = (dir) => {
    const i = used.indexOf(activeStep[kind]);
    const target = used[Math.min(used.length - 1, Math.max(0, i + dir))];
    if (dir > 0 && target === used[used.length - 1] && activeStep[kind] === target) {
      // zadnji korak: gumb generira model + prikaže jasno povratno informacijo
      const specBtn = formEl.querySelector('button.primary.big, button[id$="-generate"]');
      if (specBtn) {
        specBtn.click();
        const hasErr = !!formEl.querySelector('.invalid');
        if (!hasErr) {
          const stamp = new Date().toLocaleTimeString('sl-SI');
          if (genOkBanner) {
            genOkBanner.hidden = false;
            genOkBanner.innerHTML = `<span>✓ Model generiran in posodobljen (${stamp}) — 2D risbe, 3D pogled in kosovnica so osveženi.</span>
              <span style="display:inline-flex;gap:6px">
                <button type="button" class="mini" data-go-3d>Odpri 3D pogled →</button>
                <button type="button" class="mini" data-go-sheets>Tehnične risbe →</button>
              </span>`;
            genOkBanner.querySelector('[data-go-3d]')?.addEventListener('click', () => {
              document.querySelector('.tab-btn[data-tab="model"]')?.click();
            });
            genOkBanner.querySelector('[data-go-sheets]')?.addEventListener('click', () => {
              document.querySelector('.tab-btn[data-tab="out"]')?.click();
              setTimeout(() => document.querySelector('.osub[data-o="sheets"]')?.click(), 30);
            });
          }
          [nav, nav2].forEach(n => {
            const nb = n.querySelector('[data-gs="next"]');
            if (nb) {
              nb.textContent = '✓ Model generiran!';
              setTimeout(() => { if (activeStep[kind] === used[used.length - 1]) nb.textContent = '✓ Generiraj model'; }, 2400);
            }
          });
        }
      }
      return;
    }
    setStep(target);
  };
  rail.querySelectorAll('.gen-step').forEach(n => {
    const jump = () => setStep(+n.dataset.step);
    n.addEventListener('click', jump);
    n.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); jump(); } });
  });
  [nav, nav2].forEach(n => {
    n.querySelector('[data-gs="prev"]')?.addEventListener('click', () => go(-1));
    n.querySelector('[data-gs="next"]')?.addEventListener('click', () => go(1));
    n.querySelector('[data-gs="expand"]')?.addEventListener('click', () => {
      const allOpen = formEl.classList.toggle('wiz-all-open');
      [nav, nav2].forEach(x => {
        const b = x.querySelector('[data-gs="expand"]');
        if (b) b.textContent = allOpen ? 'Po korakih' : 'Vsa polja';
        const nb = x.querySelector('[data-gs="next"]');
        if (nb && allOpen) nb.textContent = '✓ Generiraj model';
      });
      if (!allOpen) setStep(activeStep[kind] in wrappers ? activeStep[kind] : used[0]);
    });
    n.querySelector('[data-gs="preview"]')?.addEventListener('click', () => {
      const grid = formEl.closest('.grid-2');
      if (!grid) return;
      const hidden = grid.classList.toggle('hide-preview');
      [nav, nav2].forEach(x => {
        const b = x.querySelector('[data-gs="preview"]');
        if (b) b.textContent = hidden ? 'Pokaži predogled' : 'Predogled';
      });
    });
  });

  setStep(activeStep[kind] in wrappers ? activeStep[kind] : used[0]);
}

function initBuildPhotoCards() {
  const host = el('tab-build');
  if (!host || el('build-photo-picker')) return;
  const picker = host.ownerDocument.createElement('div');
  picker.id = 'build-photo-picker';
  picker.className = 'build-photo-picker';
  picker.setAttribute('role', 'region');
  picker.setAttribute('aria-label', 'Kaj želite načrtovati?');
  picker.innerHTML = `
    <div class="bpp-head">
      <div>
        <b class="bpp-title">Kaj želite načrtovati?</b>
        <span class="muted bpp-sub">Izberite konstrukcijo s sliko — vse mere, 3D model, kosovnica in ponudba s podpisom se posodabljajo samodejno.</span>
      </div>
      <button type="button" class="mini" id="bpp-toggle" aria-expanded="true">Skrij slikovne kartice</button>
    </div>
    <div class="bpp-grid" id="bpp-grid">
      ${PHOTO_CARDS.map(c => `<button type="button" class="photo-type-card ${c.sub === 'fence' ? 'active' : ''}" data-pick-sub="${c.sub}" aria-pressed="${c.sub === 'fence' ? 'true' : 'false'}" >
        <div class="ptc-art">${c.svg}<span class="ptc-badge">${c.sub === 'fence' ? '✓ Izbrano' : 'Izberi'}</span></div>
        <div class="ptc-body">
          <b>${c.title}</b>
          <span>${c.desc}</span>
        </div>
      </button>`).join('')}
    </div>`;
  host.insertBefore(picker, host.firstChild);

  const syncActiveCard = (subName) => {
    picker.querySelectorAll('.photo-type-card').forEach(btn => {
      const on = btn.dataset.pickSub === subName;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const b = btn.querySelector('.ptc-badge');
      if (b) b.textContent = on ? '✓ Izbrano' : 'Izberi';
      const visibleName = (btn.textContent || '').replace(/\\s+/g, ' ').trim();
      btn.setAttribute('aria-label', visibleName);
    });
  };

  picker.querySelectorAll('.photo-type-card').forEach(btn => {
    btn.addEventListener('click', () => {
      const sub = btn.dataset.pickSub;
      const tabBtn = document.querySelector(`.tab-btn[data-sub="${sub}"]`);
      if (tabBtn) tabBtn.click();
      else document.querySelector(`.bsub[data-b="${sub}"]`)?.click();
      syncActiveCard(sub);
    });
  });

  document.querySelectorAll('.tab-btn[data-sub], .bsub[data-b]').forEach(b => {
    b.addEventListener('click', () => {
      const sub = b.dataset.sub || b.dataset.b;
      if (sub) syncActiveCard(sub);
    });
  });

  el('bpp-toggle')?.addEventListener('click', () => {
    const collapsed = picker.classList.toggle('collapsed');
    const tb = el('bpp-toggle');
    if (tb) {
      tb.textContent = collapsed ? 'Pokaži slikovne kartice (4)' : 'Skrij slikovne kartice';
      tb.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    }
  });
}

export function initWizard() {
  if (typeof document === 'undefined') return;
  initBuildPhotoCards();
  for (const [sub, kind] of Object.entries(KIND_BY_SUB)) {
    const page = document.querySelector(`.bsub-page[data-b="${sub}"] .form`);
    if (page) buildWizard(kind, page);
  }
}
