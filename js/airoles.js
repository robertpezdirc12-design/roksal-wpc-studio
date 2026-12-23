// Vlogovno prilagojen AI za Roksal WPC Studio:
//  - Točka 2: Stranka (domača stran + konfigurator; uporabi vnesene mere; nikoli ne izmisli cene)
//  - Točka 3: Pisarna (povzetek povpraševanja + izluščene mere + osnutek odgovora; spremni dopis ponudbe; nič se ne pošlje samodejno)
//  - Točka 4: Monter (preprosta razlaga risbe in korakov montaže + opozorila na nesmiselne mere; STROGO brez cen in brez €)

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const ROKSAL_CONTACTS = {
  deck: { label: 'Terase', phone: '064 123 020', tel: '+38664123020' },
  fence: { label: 'Ograje', phone: '064 123 030', tel: '+38664123030' },
  facade: { label: 'Fasade', phone: '064 120 969', tel: '+38664120969' },
  email: 'info@roksal.com',
};

function getInstallId() {
  try {
    if (typeof localStorage === 'undefined') return 'anon-' + Math.random().toString(36).slice(2, 12);
    let id = localStorage.getItem('roksal-install-id');
    if (!id || !/^[A-Za-z0-9_.-]{8,128}$/.test(id)) {
      id = 'rk_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('roksal-install-id', id);
    }
    return id;
  } catch (e) {
    return 'anon-' + Math.random().toString(36).slice(2, 12);
  }
}

function extractJsonLoose(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { /* nadaljuj */ }
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
  }
  return null;
}

function fmtAiErr(status, data) {
  const e = data && data.error;
  const prov = (e && e.provider) || '';
  const code = (e && e.upstream) || status || '';
  const msg = (typeof e === 'string' ? e : (e && e.message)) || '';
  const head = [prov, code].filter(Boolean).join(': ');
  if (head && msg) return msg.includes(prov) && msg.includes(String(code)) ? msg : `${head} – ${msg}`;
  return msg || (head ? `${head} – AI ni dosegljiv` : 'AI ni dosegljiv');
}

function providerDisplay(prov, model) {
  const names = { bytez: 'Bytez', crow: 'CrowLLM', kado: 'Kado', munito: 'Munito AI (EU)' };
  const p = prov && prov !== 'auto' ? (names[prov] || prov) : '';
  if (p && model && model !== 'auto') return `AI · ${p} · ${model}`;
  if (p) return `AI · ${p}`;
  return 'AI';
}

export async function callRoleAi(promptId, userText, { maxTokens = 700, budgetMs = 4900, wantJson = false, role = '' } = {}) {
  if (typeof fetch !== 'function') throw new Error('omrežje ni na voljo');
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), budgetMs) : null;
  try {
    const resp = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'auto',
        safety_id: getInstallId(),
        prompt_id: promptId,
        max_tokens: maxTokens,
        budget_ms: Math.max(1500, budgetMs - 300),
        ...(role ? { role } : {}),
        ...(wantJson ? { response_format: { type: 'json_object' } } : {}),
        messages: [{ role: 'user', content: String(userText || '').slice(0, 6000) }],
      }),
      signal: ctrl ? ctrl.signal : undefined,
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || data.error) {
      throw new Error(fmtAiErr(resp.status, data));
    }
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('prazen AI odgovor');
    return {
      text,
      json: wantJson ? extractJsonLoose(text) : null,
      source: providerDisplay(data._provider, data._model || data.model),
    };
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
      throw new Error(`timeout (>${Math.round(budgetMs / 100) / 10} s)`);
    }
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// =========================================================================
// STROGA ZAŠČITA ZA MONTERJA: brez cen, brez €, brez EUR, brez are/DDV/popusta
// =========================================================================
export function stripPricesForInstaller(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\b\d[\d.\s]*(?:,\d{1,2})?\s*(?:€|EUR\b|eur\b|evr\w*)(?:\/m[²2]|\/tm|\/kos)?/gi, '')
    .replace(/€/g, '')
    .replace(/\bEUR\b/gi, '')
    .replace(/\b(?:okvirn[ae]\s+)?(?:cena|vrednost|znesek|ara|ddv|popust|marža|rabat|ponudb[ae]|strošek|zneski)\b(?:\s+je|\s*[:=])?[^\n.;!?]*/gi, 'Cene ureja Pisarna')
    .replace(/Cene ureja Pisarna(?:[,\s]+Cene ureja Pisarna)+/g, 'Cene ureja Pisarna')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .trim();
}

export function checkImplausibleDims(gens = {}) {
  const warns = [];
  const f = gens.wpcfence?.params || gens.fence?.params;
  if (f) {
    const h = Number(f.height);
    if (h > 0 && h < 400) warns.push(`Višina ograje (${h} mm) je nenavadno majhna.`);
    if (h > 2500) warns.push(`Višina ograje (${h} mm) presega 2500 mm — preveri vetrno obremenitev in sidranje pri statiku.`);
    const ps = Number(f.postSpacingMax);
    if (ps > 2200) warns.push(`Razmik stebrov (${ps} mm) je prevelik — priporočeno do 2000 mm.`);
    const gap = Number(f.gap);
    if (gap < 0 || gap > 120) warns.push(`Reža med deskami ograje (${gap} mm) deluje nenavadno — preveri načrt.`);
    const segs = Array.isArray(f.segments) ? f.segments : [];
    for (const s of segs) {
      if (Number(s?.length) > 50000) warns.push(`Odsek ograje (${s.length} mm) je daljši od 50 m — preveri vnos enote (m/mm).`);
    }
  }
  const d = gens.deck?.params;
  if (d) {
    const L = Number(d.length), W = Number(d.width);
    if ((L > 0 && L < 500) || (W > 0 && W < 500)) warns.push(`Mera terase (${L} × ${W} mm) je zelo majhna — preveri enoto (mm).`);
    if (L > 50000 || W > 50000) warns.push(`Mera terase (${L} × ${W} mm) presega 50 m — preveri vnos enote (m/mm).`);
    const js = Number(d.joistSpacing);
    if (js > 500) warns.push(`Razmik podkonstrukcijskih letev (${js} mm) je prevelik — priporočeno največ 400 mm (WPC Klasik).`);
    const wg = Number(d.wallGap);
    if (Number.isFinite(wg) && wg >= 0 && wg < 8) warns.push(`Dilatacijska reža ob steni (${wg} mm) je premajhna — priporočeno vsaj 10 mm.`);
    const sp = Number(d.slopePct);
    if (Number.isFinite(sp) && sp >= 0 && sp < 1) warns.push(`Naklon terase (${sp} %) je zelo majhen — preveri odvodnjavanje (priporočeno 1–2 %).`);
  }
  const fa = gens.facade?.params;
  if (fa) {
    const vent = Number(fa.vent);
    if (Number.isFinite(vent) && vent >= 0 && vent < 20) warns.push(`Prezračevalni sloj fasade (${vent} mm) je premajhen — priporočeno vsaj 20–30 mm.`);
    const bs = Number(fa.battenSpacing);
    if (bs > 650) warns.push(`Razmik letev fasade (${bs} mm) je prevelik — preveri nosilnost pri statiku.`);
    const L = Number(fa.length), H = Number(fa.height);
    if (L > 50000 || H > 30000) warns.push(`Mera fasade (${L} × ${H} mm) deluje ekstremna — preveri enote.`);
  }
  const st = gens.stairs?.params;
  if (st) {
    const th = Number(st.totalHeight);
    if (th > 0 && th < 150) warns.push(`Skupna višina stopnic (${th} mm) je manjša od ene običajne stopnice.`);
    if (th > 6000) warns.push(`Skupna višina stopnic (${th} mm) je nad 6 m — preveri podest in nosilnost.`);
  }
  return warns;
}

export function buildMonterContextNoPrices(stateObj = {}) {
  const gens = stateObj.generators || {};
  const lines = [];
  const p = stateObj.project || {};
  const o = stateObj.order || {};
  if (p.name) lines.push(`Projekt: ${p.name}`);
  if (o.workOrderId) lines.push(`Delovni nalog: ${o.workOrderId}`);
  for (const [k, label] of [['wpcfence', 'WPC ograja'], ['fence', 'WPC ograja'], ['deck', 'WPC terasa'], ['facade', 'WPC fasada'], ['stairs', 'WPC stopnice']]) {
    const g = gens[k];
    if (!g || !g.params) continue;
    const pr = g.params;
    const safePairs = [];
    for (const [pk, pv] of Object.entries(pr)) {
      if (/price|cena|cost|eur|araba|ddv|margin|discount|total|value/i.test(pk)) continue;
      if (pv == null || pv === '') continue;
      if (Array.isArray(pv)) safePairs.push(`${pk}: ${pv.length} el.`);
      else if (typeof pv !== 'object') safePairs.push(`${pk}: ${pv}`);
    }
    if (safePairs.length) lines.push(`${label}: ${safePairs.slice(0, 14).join(', ')}`);
  }
  const dimWarns = checkImplausibleDims(gens);
  if (dimWarns.length) lines.push('Opozorila na mere: ' + dimWarns.join(' | '));
  return stripPricesForInstaller(lines.join('\n') || 'Aktivni načrt brez vnesenih dimenzij generatorja.');
}

export function buildMonterLocalGuide(question, stateObj = {}) {
  const q = String(question || '').trim();
  const gens = stateObj.generators || {};
  const warnings = checkImplausibleDims(gens);
  if (/cen[aeo]|stane|euro|evr|€|kolik.*plač|ponudb/i.test(q)) {
    return {
      title: 'Cene ureja Pisarna',
      answer: 'V portalu za monterja cene in zneski niso prikazani. Za vprašanja glede naročila ali vrednosti se obrnite na Pisarno. Spodaj vam lahko razložim risbo, mere ali korake montaže.',
      warnings,
      source: 'lokalno',
    };
  }
  const steps = [];
  if (gens.wpcfence?.params || gens.fence?.params) {
    steps.push(
      '1. Označi linijo ograje in položaj vseh stebrov (upoštevaj odprtino za vrata).',
      '2. Preveri nosilno podlago, izkoplji/izvrtaj luknje in postavi stebre v ravnino ter vertikalo.',
      '3. Po utrditvi sidranja vstavi WPC deske z enotnim razmikom in zaključi z ročajem/kapami.',
      '4. Preveri delovanje vrat, zategnjenost vijakov in počisti opilke.'
    );
  } else if (gens.deck?.params) {
    steps.push(
      '1. Preveri podlago, višine in naklon za odtekanje vode (priporočeno 1–2 % stran od objekta).',
      '2. Položi in poravnaj podkonstrukcijske letve (upoštevaj največji dopustni razmik letev).',
      '3. Pusti dilatacijsko režo ob steni (vsaj 10 mm) in med stiki desk.',
      '4. Pritrjuj deske s sponkami v skladu s shemo ter zaključi z robnimi letvami.'
    );
  } else if (gens.facade?.params) {
    steps.push(
      '1. Preveri ravnost stene, položaj odprtin (okna/vrata) in paroprepustno zaščito.',
      '2. Namesti nosilno podkonstrukcijo s prezračevalnim slojem (20–30 mm) in sidranjem po risbi.',
      '3. Obdelaj robove okoli oken/vrat in namesti profil proti žuželkam na spodnjem robu.',
      '4. Polagaj WPC oblogo s predvidenimi dilatacijskimi režami in preveri odvodnjavanje.'
    );
  } else if (gens.stairs?.params) {
    steps.push(
      '1. Izmeri dejansko skupno višino in razpoložljivo dolžino teka na terenu.',
      '2. Postavi in zasidraj nosilne stranice ter preveri, da so vse stopnice enake višine.',
      '3. Namesti nastopne deske z enakim previsom in protizdrsnim orientiranjem.',
      '4. Po potrebi namesti ograjo/ročaj in preveri stabilnost pred predajo.'
    );
  } else {
    steps.push(
      '1. Odpri risbo in najprej preveri zunanje mere ter referenčno točko na terenu.',
      '2. Preveri podlago, naklon in vse ovire (odtoki, stene, vrata).',
      '3. Sledi zaporedju montaže na listu razreza: nosilni elementi → podkonstrukcija → obloga → zaključki.',
      '4. Pred zaključkom naredi kontrolo ravnosti, rež in trdnosti pritrditve.'
    );
  }
  const warnText = warnings.length
    ? `\n⚠ Opozorila na mere:\n• ${warnings.join('\n• ')}`
    : '\n✓ Vnesene mere ne kažejo očitnih odstopanj (vseeno jih preveri na terenu).';
  const raw = `Preprosta razlaga risbe in korakov montaže:\n${steps.join('\n')}${warnText}\nOpomba: mere vedno preveri na terenu; nosilnost potrdi pooblaščeni statik.`;
  return {
    title: 'Razlaga risbe in montaže (brez cen)',
    answer: stripPricesForInstaller(raw),
    warnings,
    source: 'lokalno',
  };
}

export async function askMonterAi(question, stateObj = {}) {
  const q = stripPricesForInstaller(String(question || 'Razloži risbo in korake montaže.'));
  const ctx = buildMonterContextNoPrices(stateObj);
  const warnings = checkImplausibleDims(stateObj.generators || {});
  try {
    const r = await callRoleAi('installer_help', `Podatki načrta (brez cen):\n${ctx}\n\nVprašanje monterja: ${q}`, {
      maxTokens: 650,
      budgetMs: 4500,
      role: 'monter',
    });
    const clean = stripPricesForInstaller(r.text);
    const full = warnings.length && !/opozor/i.test(clean)
      ? `${clean}\n\n⚠ Opozorila na mere:\n• ${warnings.join('\n• ')}`
      : clean;
    return { title: 'AI razlaga risbe (brez cen)', answer: stripPricesForInstaller(full), warnings, source: r.source, aiError: null };
  } catch (e) {
    const loc = buildMonterLocalGuide(question, stateObj);
    return { ...loc, aiError: String((e && e.message) || 'AI ni dosegljiv') };
  }
}

export function openMonterAiDrawer(stateObj = {}) {
  if (typeof document === 'undefined') return;
  let dlg = document.getElementById('monter-ai-modal');
  const runExplain = async (text) => {
    const out = dlg?.querySelector('#monter-ai-out');
    if (!out) return;
    try {
      out.innerHTML = '<div role="status" aria-live="polite">Pripravljam razlago risbe in korakov montaže (največ 5 s) …</div>';
      const r = await askMonterAi(text, stateObj);
      out.innerHTML = `${r.aiError ? `<div role="alert" style="margin-bottom:8px;padding:6px 8px;border:1px solid #d97706;border-radius:6px;background:#fef3c7;color:#78350f;font-size:12px">⚠ AI ni dosegljiv (${esc(r.aiError)}) — prikazan je lokalni tehnični vodnik iz risbe.</div>` : ''}`
        + `<div style="white-space:pre-wrap">${esc(stripPricesForInstaller(r.answer))}</div>`
        + `<div style="margin-top:8px;font-size:11.5px;color:#475569">Vir: <b>${esc(r.source)}</b> · strogo brez cen</div>`;
    } catch (e) {
      const loc = buildMonterLocalGuide(text, stateObj);
      out.innerHTML = `<div role="alert" style="margin-bottom:8px;padding:6px 8px;border:1px solid #d97706;border-radius:6px;background:#fef3c7;color:#78350f;font-size:12px">⚠ Napaka pri pripravi razlage (${esc(e?.message || 'neznano')}) — prikazan je lokalni tehnični vodnik.</div>`
        + `<div style="white-space:pre-wrap">${esc(stripPricesForInstaller(loc.answer))}</div>`
        + `<div style="margin-top:8px;font-size:11.5px;color:#475569">Vir: <b>lokalno</b> · strogo brez cen</div>`;
    }
  };
  if (!dlg) {
    dlg = document.createElement('div');
    dlg.id = 'monter-ai-modal';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-label', 'AI razlaga risbe za monterja');
    dlg.style.cssText = 'position:fixed;inset:0;z-index:2500;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:16px';
    dlg.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:12px;max-width:560px;width:100%;max-height:86vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35)">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #e2e8f0">
          <b>🔧 AI pomočnik za monterja · brez cen</b>
          <button type="button" class="btn small" id="monter-ai-close" aria-label="Zapri">×</button>
        </div>
        <div id="monter-ai-body" style="padding:14px 16px;overflow:auto;display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="chip" data-monter-q="Razloži risbo in korake montaže v preprosti slovenščini.">Razloži risbo in korake</button>
            <button type="button" class="chip" data-monter-q="Preveri, ali je katera mera nenavadna ali tvegana.">Preveri nenavadne mere</button>
          </div>
          <div id="monter-ai-out" role="status" aria-live="polite" style="font-size:13.5px;line-height:1.5;white-space:pre-wrap;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px">Pripravljam razlago risbe …</div>
        </div>
        <form id="monter-ai-form" style="display:flex;gap:8px;padding:12px 16px;border-top:1px solid #e2e8f0">
          <input id="monter-ai-inp" placeholder="Vprašanje o risbi, merah ali montaži …" style="flex:1;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px">
          <button type="submit" class="btn primary small">Vprašaj</button>
        </form>
      </div>`;
    document.body.appendChild(dlg);
    const close = () => {
      document.removeEventListener('keydown', onEsc);
      dlg.remove();
    };
    const onEsc = (ev) => { if (ev.key === 'Escape') close(); };
    document.addEventListener('keydown', onEsc);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) close(); });
    dlg.querySelector('#monter-ai-close')?.addEventListener('click', close);
    dlg.querySelectorAll('[data-monter-q]').forEach((b) => b.addEventListener('click', () => runExplain(b.dataset.monterQ)));
    dlg.querySelector('#monter-ai-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inp = dlg.querySelector('#monter-ai-inp');
      if (inp && inp.value.trim()) { runExplain(inp.value.trim()); inp.value = ''; }
    });
  } else {
    dlg.hidden = false;
    dlg.removeAttribute('inert');
    dlg.style.display = 'flex';
  }
  runExplain('Razloži risbo in korake montaže v preprosti slovenščini.');
}

// =========================================================================
// TOČKA 2: AI za STRANKO (domača stran + konfigurator; brez izmišljenih cen)
// =========================================================================
function parseDimensionNumber(raw, unit) {
  const n = parseFloat(String(raw).replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = String(unit || '').toLowerCase();
  if (u === 'mm') return Math.round(n);
  if (u === 'cm') return Math.round(n * 10);
  if (u === 'm') return Math.round(n * 1000);
  // brez enote: <= 40 obravnavamo kot metre (npr. "5 x 3,5"), sicer mm
  return n <= 40 ? Math.round(n * 1000) : Math.round(n);
}

export function extractCustomerDims(text) {
  const t = String(text || '').toLowerCase();
  let category = null;
  if (/teras|deck|balkon/.test(t)) category = 'deck';
  else if (/ograj|fence|plot/.test(t)) category = 'fence';
  else if (/fasad|oblog|napušč|strop/.test(t)) category = 'facade';
  else if (/stopnic/.test(t)) category = 'stairs';

  let lengthMm = null, widthOrHeightMm = null, gateWidthMm = null;
  // vzorec "5 x 3,5 m" ali "5000 x 3500 mm"
  const pair = t.match(/(\d+(?:[.,]\d+)?)\s*(mm|cm|m)?\s*(?:x|×|krat|\*)\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)?/i);
  if (pair) {
    const unitHint = pair[4] || pair[2] || '';
    lengthMm = parseDimensionNumber(pair[1], pair[2] || unitHint);
    widthOrHeightMm = parseDimensionNumber(pair[3], pair[4] || unitHint);
  }
  const lenM = t.match(/(?:dolžin\w*|dolg\w*|ograja|ograjo|fasada|fasado)\s*(?:je|:)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\b/i);
  if (!lengthMm && lenM) lengthMm = parseDimensionNumber(lenM[1], lenM[2]);
  const widM = t.match(/(?:širin\w*|širok\w*|globin\w*)\s*(?:je|:)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\b/i);
  if (!widthOrHeightMm && widM) widthOrHeightMm = parseDimensionNumber(widM[1], widM[2]);
  const heiM = t.match(/(?:višin\w*|visok\w*|visoka)\s*(?:je|:)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\b/i);
  if (!widthOrHeightMm && heiM) widthOrHeightMm = parseDimensionNumber(heiM[1], heiM[2]);
  const gateM = t.match(/(?:vrat\w*|prehod\w*)\s*(?:širin\w*\s*)?(?:je|:)?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\b/i);
  if (gateM) gateWidthMm = parseDimensionNumber(gateM[1], gateM[2]);
  if (!lengthMm && !pair) {
    const single = t.match(/\b(\d+(?:[.,]\d+)?)\s*(m)\b/i);
    if (single && (!gateM || single.index !== gateM.index) && (!heiM || single.index !== heiM.index)) {
      lengthMm = parseDimensionNumber(single[1], single[2]);
    }
  }
  return { category, lengthMm, widthOrHeightMm, gateWidthMm };
}

export function computeCustomerBoardEstimate({ category = 'deck', lengthMm = 0, widthOrHeightMm = 0 } = {}) {
  const L = Math.min(100000, Math.max(0, Number(lengthMm) || 0));
  const W = Math.min(100000, Math.max(0, Number(widthOrHeightMm) || 0));
  if (L < 300) return null;
  if (category === 'fence' || category === 'fence-horiz' || category === 'fence-vert') {
    const H = W >= 300 ? W : 1800;
    const bays = Math.max(1, Math.ceil(L / 2000));
    const posts = bays + 1;
    const isVert = category === 'fence-vert';
    const boards = isVert ? Math.ceil(L / 105) : Math.ceil(H / 145) * bays;
    const areaM2 = ((L / 1000) * (H / 1000)).toFixed(1).replace('.', ',');
    return { category: 'fence', lengthMm: L, widthOrHeightMm: H, areaM2, posts, bays, boards, note: `${posts} ALU stebrov (razmik ≤ 2000 mm)` };
  }
  if (category === 'facade' || category === 'soffit') {
    if (W < 300) return null;
    const rows = Math.max(1, Math.ceil(W / 85));
    const perRow = Math.max(1, Math.ceil(L / 5800));
    const areaM2 = ((L / 1000) * (W / 1000)).toFixed(1).replace('.', ',');
    return { category: 'facade', lengthMm: L, widthOrHeightMm: W, areaM2, rows, boards: rows * perRow, stockMm: 5800, note: 'profil KUBO 80 × 42 (palice 5,8 m, 5 mm fuga)' };
  }
  if (category === 'stairs') return { category: 'stairs', lengthMm: L, widthOrHeightMm: W, note: 'Za stopnice vnesite skupno višino in število stopnic v konfiguratorju.' };
  // privzeto: terasa (deck) — Klasik 150 mm + 5 mm fuga, standardna dolžina 4,0 m
  if (W < 300) return null;
  const rows = Math.max(1, Math.ceil(W / 155));
  const perRow = Math.max(1, Math.ceil(L / 4000));
  const boards = rows * perRow;
  const tm = Math.round(((L / 1000) * rows) * 10) / 10;
  const areaM2 = ((L / 1000) * (W / 1000)).toFixed(1).replace('.', ',');
  return { category: 'deck', lengthMm: L, widthOrHeightMm: W, areaM2, rows, perRow, boards, tm, stockMm: 4000, note: 'WoodCore® Klasik 150 × 25 mm (5 mm fuga, palice 4,0 m)' };
}

function guardCustomerPriceReply(text) {
  // Če model kljub navodilom izmisli konkretno ceno v € (ni v našem determinističnem kontekstu), jo odstranimo.
  if (!/€|\bEUR\b|\bevr\w*/i.test(text)) return text;
  const cleaned = String(text)
    .replace(/\b\d[\d.\s]*(?:,\d{1,2})?\s*(?:€|EUR\b|eur\b|evr\w*)(?:\/m[²2]|\/tm|\/kos)?/gi, '(cena po ponudbi)')
    .replace(/€/g, '');
  return `${cleaned}\n\nNatančno ceno pripravimo v ponudbi po vaših merah in izbiri profila — oddajte povpraševanje ali pokličite 064 123 020 (terase) / 064 123 030 (ograje) / 064 120 969 (fasade).`;
}

export function buildCustomerLocalAnswer(question, cfgState = {}) {
  const q = String(question || '').trim();
  const ql = q.toLowerCase();
  const parsed = extractCustomerDims(q);
  const cat = parsed.category || cfgState.category || 'deck';
  const L = parsed.lengthMm || (Number(cfgState.lengthMm) >= 300 ? Number(cfgState.lengthMm) : 0);
  const W = parsed.widthOrHeightMm || (Number(cfgState.widthOrHeightMm) >= 300 ? Number(cfgState.widthOrHeightMm) : 0);
  const est = computeCustomerBoardEstimate({ category: cat, lengthMm: L, widthOrHeightMm: W });
  const parts = [];

  if (est && est.category === 'deck') {
    parts.push(`Za teraso ${(est.lengthMm / 1000).toFixed(1).replace('.', ',')} × ${(est.widthOrHeightMm / 1000).toFixed(1).replace('.', ',')} m (${est.areaM2} m²) orientacijsko potrebujete ${est.rows} vrst desk oz. približno ${est.boards} kosov palic dolžine 4,0 m (${est.note}; skupaj cca ${String(est.tm).replace('.', ',')} tm desk). Z optimizacijo ostankov je končno število lahko nižje.`);
  } else if (est && est.category === 'fence') {
    parts.push(`Za ograjo dolžine ${(est.lengthMm / 1000).toFixed(1).replace('.', ',')} m in višine ${(est.widthOrHeightMm / 1000).toFixed(2).replace('.', ',')} m (${est.areaM2} m²) orientacijsko potrebujete ${est.boards} desk in ${est.posts} ALU stebrov (${est.note}).`);
  } else if (est && est.category === 'facade') {
    parts.push(`Za fasado ${(est.lengthMm / 1000).toFixed(1).replace('.', ',')} × ${(est.widthOrHeightMm / 1000).toFixed(1).replace('.', ',')} m (${est.areaM2} m²) orientacijsko potrebujete ${est.boards} kosov (${est.note}).`);
  } else if (/vzdrž|čist|oljen|barvan|garanc|material|woodcore/.test(ql)) {
    parts.push('WoodCore® je lesni kompozit z aluminijastim jedrom (pri ograjnih in fasadnih sistemih): ne potrebuje barvanja ali oljenja, čisti se z vodo in blagim detergentom (brez agresivnih topil) ter ima 15 let pisne garancije ob pravilni montaži.');
  }
  if (/cen|stane|kolik.*€|ponudb|evr/.test(ql) || !parts.length) {
    parts.push('Cene ne ugibam, ker je končni znesek odvisen od izbranega profila, podkonstrukcije, vrste montaže in terena. Pošljite brezplačno povpraševanje v konfiguratorju (ponudba v 1–2 delovnih dneh) ali pokličite: Terase 064 123 020 · Ograje 064 123 030 · Fasade 064 120 969 (info@roksal.com).');
  }
  parts.push('Končne količine, razrez in nosilnost potrdi Roksal oz. statik po pregledu mer na terenu.');
  return { answer: parts.join(' '), estimate: est, source: 'lokalno' };
}

export async function askCustomerAssistant(question, cfgState = {}) {
  const q = String(question || '').trim();
  const parsed = extractCustomerDims(q);
  const cat = parsed.category || cfgState.category || 'deck';
  const L = parsed.lengthMm || (Number(cfgState.lengthMm) >= 300 ? Number(cfgState.lengthMm) : 0);
  const W = parsed.widthOrHeightMm || (Number(cfgState.widthOrHeightMm) >= 300 ? Number(cfgState.widthOrHeightMm) : 0);
  const est = computeCustomerBoardEstimate({ category: cat, lengthMm: L, widthOrHeightMm: W });
  const ctxLines = [`Kategorija: ${cat}`];
  if (L >= 300) ctxLines.push(`Dolžina: ${L} mm`);
  if (W >= 300) ctxLines.push(`${cat === 'fence' ? 'Višina' : 'Širina'}: ${W} mm`);
  if (cfgState.wpcColor) ctxLines.push(`Barva v konfiguratorju: ${cfgState.wpcColor}`);
  if (cfgState.profileId) ctxLines.push(`Profil v konfiguratorju: ${cfgState.profileId}`);
  if (est && est.boards) ctxLines.push(`Deterministična orientacijska ocena: ${est.areaM2} m², ~${est.boards} kosov (${est.note})`);
  ctxLines.push('Uradna cena v € NI v kontekstu — NE izmišljuj si cen ali številk v €; usmeri na povpraševanje ali telefon: Terase 064 123 020, Ograje 064 123 030, Fasade 064 120 969, info@roksal.com.');

  try {
    const r = await callRoleAi('customer_chat', `${ctxLines.join('\n')}\n\nVprašanje stranke: ${q}`, {
      maxTokens: 550,
      budgetMs: 4500,
    });
    return {
      answer: guardCustomerPriceReply(r.text),
      estimate: est,
      source: r.source,
      aiError: null,
    };
  } catch (e) {
    const loc = buildCustomerLocalAnswer(q, cfgState);
    return {
      ...loc,
      aiError: String((e && e.message) || 'AI ni dosegljiv'),
    };
  }
}

export function mountCustomerChat(getCfgState) {
  if (typeof document === 'undefined') return;
  if (!document.getElementById('cp-ai-fab')) {
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'cp-ai-fab';
    fab.className = 'btn primary';
    fab.setAttribute('aria-label', 'Odpri AI svetovalca Roksal');
    fab.style.cssText = 'position:fixed;right:16px;bottom:76px;z-index:960;border-radius:999px;padding:10px 15px;box-shadow:0 8px 24px rgba(15,23,42,.22);font-weight:600';
    fab.textContent = '✦ AI svetovalec';
    document.body.appendChild(fab);
    fab.addEventListener('click', () => {
      const box = document.getElementById('cp-ai-panel');
      if (box) { box.hidden = !box.hidden; if (!box.hidden) box.querySelector('#cp-ai-inp')?.focus(); }
    });
  }
  if (!document.getElementById('cp-ai-panel')) {
    const panel = document.createElement('aside');
    panel.id = 'cp-ai-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'AI svetovalec za stranke');
    panel.style.cssText = 'position:fixed;right:16px;bottom:128px;z-index:961;width:min(380px,calc(100vw - 24px));max-height:min(70vh,520px);display:flex;flex-direction:column;background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 18px 48px rgba(15,23,42,.28);overflow:hidden';
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc">
        <div><b>✦ AI svetovalec WoodCore®</b><div style="font-size:11px;color:#475569">Mere · material · vzdrževanje · brez izmišljenih cen</div></div>
        <button type="button" class="btn small" id="cp-ai-close" aria-label="Zapri AI svetovalca">×</button>
      </div>
      <div id="cp-ai-log" style="padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:8px;font-size:13px;line-height:1.45;flex:1">
        <div style="background:#f1f5f9;border-radius:10px;padding:9px 11px">Pozdravljeni! Vprašajte glede mer, števila desk/stebrov, materiala ali vzdrževanja. Če ste že vnesli mere v konfiguratorju, jih samodejno upoštevam.</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="chip" data-cp-ai-q="Koliko desk za teraso 5 x 3,5 m in kakšna cena?">Terasa 5 × 3,5 m &amp; cena?</button>
          <button type="button" class="chip" data-cp-ai-q="Kateri material priporočate in kako ga vzdrževati?">Material &amp; vzdrževanje</button>
          <button type="button" class="chip" data-cp-ai-q="Koliko stebrov za ograjo 12 m visoko 1,8 m?">Ograja 12 m × 1,8 m</button>
        </div>
      </div>
      <form id="cp-ai-form" style="display:flex;gap:6px;padding:10px 12px;border-top:1px solid #e2e8f0;background:#fff">
        <input id="cp-ai-inp" placeholder="Vprašanje v slovenščini …" aria-label="Vprašanje za AI svetovalca" style="flex:1;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px">
        <button type="submit" class="btn primary small">Pošlji</button>
      </form>`;
    document.body.appendChild(panel);
    panel.querySelector('#cp-ai-close')?.addEventListener('click', () => { panel.hidden = true; });
    const ask = async (q) => {
      const log = panel.querySelector('#cp-ai-log');
      if (!log) return;
      const uDiv = document.createElement('div');
      uDiv.style.cssText = 'align-self:flex-end;background:#1e3a5f;color:#fff;border-radius:10px;padding:7px 10px;max-width:90%';
      uDiv.textContent = q;
      log.appendChild(uDiv);
      const pending = document.createElement('div');
      pending.style.cssText = 'background:#f1f5f9;border-radius:10px;padding:8px 10px;font-size:12.5px;color:#475569';
      pending.textContent = 'Razmišljam (največ 5 s) …';
      log.appendChild(pending);
      log.scrollTop = log.scrollHeight;
      const cfg = typeof getCfgState === 'function' ? (getCfgState() || {}) : {};
      const r = await askCustomerAssistant(q, cfg);
      pending.style.color = '#0f172a';
      pending.innerHTML = `${r.aiError ? `<div style="margin-bottom:6px;padding:6px 8px;border:1px solid #d97706;border-radius:6px;background:#fef3c7;font-size:11.5px"><b>AI trenutno ni dosegljiv</b> (${esc(r.aiError)}). Oddajte povpraševanje ali nas pokličite — spodaj je orientacijski lokalni izračun.</div>` : ''}`
        + `<div>${esc(r.answer)}</div>`
        + `<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">`
        + `<a class="btn small primary" href="/izris">Oddaj povpraševanje →</a>`
        + `<a class="btn small" href="tel:+38664123020">📞 064 123 020</a>`
        + `<span style="margin-left:auto;font-size:11px;color:#475569">Vir: <b>${esc(r.source)}</b></span></div>`;
      log.scrollTop = log.scrollHeight;
    };
    panel.querySelectorAll('[data-cp-ai-q]').forEach((b) => b.addEventListener('click', () => ask(b.dataset.cpAiQ)));
    panel.querySelector('#cp-ai-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inp = panel.querySelector('#cp-ai-inp');
      if (inp && inp.value.trim()) { ask(inp.value.trim()); inp.value = ''; }
    });
  }
}

// =========================================================================
// TOČKA 3: AI za PISARNO (povpraševanja + ponudbe; nič se ne pošlje samodejno)
// =========================================================================
export function extractInquiryDimensions(text) {
  return extractCustomerDims(text);
}

export function buildOfficeInquiryLocal(inq = {}, rawText = '') {
  const txt = [rawText, inq.note, inq.categoryLabel, inq.location].filter(Boolean).join(' · ');
  const ext = extractInquiryDimensions(txt);
  const category = ext.category || inq.category || null;
  const lengthMm = ext.lengthMm || (Number(inq.lengthMm) > 0 ? Math.round(Number(inq.lengthMm)) : null);
  const widthOrHeightMm = ext.widthOrHeightMm || (Number(inq.widthOrHeightMm) > 0 ? Math.round(Number(inq.widthOrHeightMm)) : null);
  const gateWidthMm = ext.gateWidthMm || (Number(inq.gateWidthMm) > 0 ? Math.round(Number(inq.gateWidthMm)) : null);
  const missing = [];
  if (!lengthMm) missing.push('dolžina');
  if (!widthOrHeightMm && category !== 'stairs') missing.push(category === 'fence' ? 'višina' : 'širina');
  if (!inq.location) missing.push('lokacija objekta');
  if (!inq.wpcColor) missing.push('odtenek WoodCore®');
  const catNames = { deck: 'WPC terasa', fence: 'WPC ograja', facade: 'WPC fasada', stairs: 'WPC stopnice' };
  const dimStr = lengthMm && widthOrHeightMm
    ? `${(lengthMm / 1000).toFixed(2).replace('.', ',')} × ${(widthOrHeightMm / 1000).toFixed(2).replace('.', ',')} m`
    : (lengthMm ? `${(lengthMm / 1000).toFixed(2).replace('.', ',')} m` : 'mere še niso v celoti podane');
  const name = inq.customerName ? `Spoštovani ${inq.customerName}` : 'Spoštovani';
  return {
    summary: `${catNames[category] || 'WPC konstrukcija'} · ${dimStr}${gateWidthMm ? ` · vrata ${gateWidthMm} mm` : ''}.`,
    extracted: { category, lengthMm, widthOrHeightMm, gateWidthMm, notes: [] },
    missingInfo: missing,
    draftReply: `${name},\n\nhvala za vaše povpraševanje (${catNames[category] || 'WoodCore® konstrukcija'}, ${dimStr}).${missing.length ? ` Za natančno ponudbo nam prosim sporočite še: ${missing.join(', ')}.` : ' Vsi osnovni podatki so zbrani.'}\nPonudbo pripravimo po preverbi detajlov in vam jo pošljemo v potrditev.\n\nLep pozdrav,\nPisarna Roksal d.o.o.`,
    source: 'lokalno',
  };
}

export async function runOfficeInquiryAi(inq = {}, rawText = '') {
  const payload = [
    inq.id ? `Koda: ${inq.id}` : '',
    inq.customerName ? `Stranka: ${inq.customerName}` : '',
    inq.category ? `Kategorija: ${inq.category}` : '',
    inq.location ? `Lokacija: ${inq.location}` : '',
    inq.wpcColor ? `Barva: ${inq.wpcColor}` : '',
    inq.note ? `Opomba stranke: ${inq.note}` : '',
    rawText ? `Dodatno besedilo stranke: ${rawText}` : '',
  ].filter(Boolean).join('\n');
  try {
    const r = await callRoleAi('office_inquiry', payload, { maxTokens: 700, budgetMs: 4500, wantJson: true });
    const j = r.json;
    if (!j || typeof j !== 'object') throw new Error('neveljaven JSON iz AI');
    const localExt = extractInquiryDimensions([rawText, inq.note].filter(Boolean).join(' '));
    const ext = j.extracted || {};
    return {
      summary: String(j.summary || '').trim() || buildOfficeInquiryLocal(inq, rawText).summary,
      extracted: {
        category: ext.category || localExt.category || inq.category || null,
        lengthMm: Number(ext.lengthMm) || localExt.lengthMm || (Number(inq.lengthMm) || null),
        widthOrHeightMm: Number(ext.widthOrHeightMm) || localExt.widthOrHeightMm || (Number(inq.widthOrHeightMm) || null),
        gateWidthMm: Number(ext.gateWidthMm) || localExt.gateWidthMm || (Number(inq.gateWidthMm) || null),
      },
      missingInfo: Array.isArray(j.missingInfo) ? j.missingInfo.map(String) : [],
      draftReply: String(j.draftReply || '').trim() || buildOfficeInquiryLocal(inq, rawText).draftReply,
      source: r.source,
      aiError: null,
    };
  } catch (e) {
    const loc = buildOfficeInquiryLocal(inq, rawText);
    return { ...loc, aiError: String((e && e.message) || 'AI ni dosegljiv') };
  }
}

export function buildOfficeOfferLocal(offer = {}, order = {}, project = {}) {
  const net = Number(offer.net || 0);
  const vat = Number((offer.ddv != null ? offer.ddv : offer.vat) || 0);
  const total = Number(offer.total || 0);
  const items = Array.isArray(offer.items) ? offer.items : (Array.isArray(offer.rows) ? offer.rows : []);
  const arabaPct = Number(offer.arabaPct || 30);
  const arabaEur = Math.round(total * arabaPct) / 100;
  const f = (v) => v.toFixed(2).replace('.', ',') + ' €';
  const name = order.customer || project.client || 'stranka';
  const itemSummary = items.length ? ` (${items.length} postavk iz kosovnice)` : '';
  return {
    coverText: `Spoštovani ${name},\n\npošiljamo vam ponudbo za projekt ${project.name || 'WPC konstrukcija'} (naročilo ${order.number || '—'})${itemSummary}. Skupna vrednost znaša ${f(total)} z DDV (neto ${f(net)} + DDV ${f(vat)}). Za potrditev naročila in rezervacijo materiala velja ara ${arabaPct} % (${f(arabaEur)}).\n\nKončno izvedbo in nosilnost potrdimo po preverbi mer na terenu.\n\nLep pozdrav,\nRoksal d.o.o.`,
    priceExplanation: `Postavke iz kosovnice: ${items.length} · Neto osnova: ${f(net)} · DDV (22 %): ${f(vat)} · Skupaj z DDV: ${f(total)} · Ara (${arabaPct} %): ${f(arabaEur)}. Vsi zneski izhajajo iz izračunane kosovnice brez dodanih ocen.`,
    warnings: total <= 0 ? ['V ponudbi še ni izračunanih postavk (0,00 €).'] : [],
    source: 'lokalno',
  };
}

export async function runOfficeOfferAi(offer = {}, order = {}, project = {}) {
  const net = Number(offer.net || 0);
  const vat = Number((offer.ddv != null ? offer.ddv : offer.vat) || 0);
  const total = Number(offer.total || 0);
  const items = Array.isArray(offer.items) ? offer.items : (Array.isArray(offer.rows) ? offer.rows : []);
  const arabaPct = Number(offer.arabaPct || 30);
  const arabaEur = Math.round(total * arabaPct) / 100;
  const sampleItems = items.slice(0, 8).map((i) => `${i.name || i.code || 'postavka'}: ${i.qty ?? ''} ${i.unit || ''}`).join('; ');
  const payload = [
    `Projekt: ${project.name || 'WPC konstrukcija'}`,
    `Stranka: ${order.customer || project.client || '—'}`,
    `Naročilo: ${order.number || '—'}`,
    `Neto: ${net.toFixed(2)} €`,
    `DDV: ${vat.toFixed(2)} €`,
    `Skupaj z DDV: ${total.toFixed(2)} €`,
    `Ara (${arabaPct} %): ${arabaEur.toFixed(2)} €`,
    `Postavke: ${items.length}${sampleItems ? ` (${sampleItems})` : ''}`,
  ].join('\n');
  try {
    const r = await callRoleAi('office_offer', payload, { maxTokens: 700, budgetMs: 4900, wantJson: true });
    const j = r.json;
    if (!j || typeof j !== 'object') throw new Error('neveljaven JSON iz AI');
    return {
      coverText: String(j.coverText || '').trim() || buildOfficeOfferLocal(offer, order, project).coverText,
      priceExplanation: String(j.priceExplanation || '').trim() || buildOfficeOfferLocal(offer, order, project).priceExplanation,
      warnings: Array.isArray(j.warnings) ? j.warnings.map(String) : [],
      source: r.source,
      aiError: null,
    };
  } catch (e) {
    const loc = buildOfficeOfferLocal(offer, order, project);
    return { ...loc, aiError: String((e && e.message) || 'AI ni dosegljiv') };
  }
}
