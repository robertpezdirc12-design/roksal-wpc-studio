// Vodeni koraki v generatorjih (po vzoru Trex/Chief Architect): ① Mere →
// ② Obloga → ③ Podkonstrukcija → ④ Detajli → ⑤ Generiranje.
// Napredno razkrivanje: naenkrat en korak, predogled in živa cena sta vedno vidna.
// Vsa polja ostanejo v DOM-u (skrita) – skripte in testi jih lahko nastavljajo neposredno.
const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

export const WIZ_STEPS = [
  { title: 'Mere in oblika' },
  { title: 'Obloga (deske)' },
  { title: 'Podkonstrukcija in pritrditev' },
  { title: 'Detajli in zaključki' },
  { title: 'Generiranje modela' },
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
  rail.className = 'gen-steps';
  rail.setAttribute('role', 'tablist');
  rail.setAttribute('aria-label', 'Koraki nastavitve konstrukcije');
  rail.innerHTML = used.map((s) => `
    <div class="gen-step" data-step="${s}" role="tab" tabindex="0" aria-selected="false">
      <span class="gs-num">${s}</span>${WIZ_STEPS[s - 1].title}
    </div>`).join('');

  const nav = document.createElement('div');
  nav.className = 'gs-nav';
  nav.innerHTML = `<button type="button" class="btn small" data-gs="prev">← Nazaj</button>
    <span class="muted gs-where"></span>
    <span class="gs-layout-tools">
      <button type="button" class="mini" data-gs="expand" title="Prikaži vsa polja na eni strani (napredni način)">Vsa polja</button>
      <button type="button" class="mini" data-gs="preview" title="Skrij ali prikaži desni stolpec s predogledom">Predogled</button>
    </span>
    <button type="button" class="btn small primary" data-gs="next">Naprej →</button>`;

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

  const setStep = (s) => {
    activeStep[kind] = s;
    for (const [st, wrap] of Object.entries(wrappers)) {
      wrap.classList.toggle('active', +st === s);
    }
    rail.querySelectorAll('.gen-step').forEach(n => {
      const on = +n.dataset.step === s;
      n.classList.toggle('active', on);
      n.classList.toggle('done', +n.dataset.step < s);
      n.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.gs-where').forEach(w => {
      w.textContent = `Korak ${used.indexOf(s) + 1} od ${used.length}: ${WIZ_STEPS[s - 1].title}`;
    });
    [nav, nav2].forEach(n => {
      n.querySelector('[data-gs="prev"]')?.toggleAttribute('disabled', s === used[0]);
      const nextBtn = n.querySelector('[data-gs="next"]');
      if (nextBtn) nextBtn.textContent = s === used[used.length - 1] ? '✓ Generiraj model' : 'Naprej →';
    });
  };
  const go = (dir) => {
    const i = used.indexOf(activeStep[kind]);
    const target = used[Math.min(used.length - 1, Math.max(0, i + dir))];
    if (dir > 0 && target === used[used.length - 1] && activeStep[kind] === target) {
      // zadnji korak: gumb generira model
      const specBtn = formEl.querySelector('button.primary.big, button[id$="-generate"]');
      if (specBtn) specBtn.click();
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
      });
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

export function initWizard() {
  if (typeof document === 'undefined') return;
  for (const [sub, kind] of Object.entries(KIND_BY_SUB)) {
    const page = document.querySelector(`.bsub-page[data-b="${sub}"] .form`);
    if (page) buildWizard(kind, page);
  }
}
