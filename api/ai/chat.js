// Vercel serverless funkcija: poenoten AI posrednik (Munito EU + Bytez + Kado + CrowLLM).
// Ključi so izključno v okoljskih spremenljivkah (MUNITO_API_KEY, BYTEZ_API_KEY, KADO_API_KEY, CROW_API_KEY)
// in se nikoli ne vrnejo odjemalcu. Vsi odgovori so sanitizirani.
const crypto = require('crypto');

const ALLOWED_MUNITO_BASES = new Set([
  'https://api.eu.munito.ai/inference/v1',
  'https://api.munito.ai/inference/v1',
]);
function resolveMunitoBase() {
  const raw = String(process.env.MUNITO_BASE_URL || '').trim().replace(/\/+$/, '');
  return ALLOWED_MUNITO_BASES.has(raw) ? raw : 'https://api.eu.munito.ai/inference/v1';
}

const PROVIDERS = {
  munito: {
    base: resolveMunitoBase(),
    key: process.env.MUNITO_API_KEY || '',
    needsSid: false,
    defaultModel: 'deepseek-ai/deepseek-v4.1-flash-1214',
  },
  bytez: {
    base: 'https://api.bytez.com/models/v2',
    key: process.env.BYTEZ_API_KEY || '',
    needsSid: false,
    defaultModel: 'Qwen/Qwen3-4B',
  },
  kado: {
    base: 'https://api.kado.so/v1',
    key: process.env.KADO_API_KEY || '',
    needsSid: true,
    defaultModel: 'kado',
  },
  crow: {
    base: 'https://crowllm.com/v1',
    key: process.env.CROW_API_KEY || '',
    needsSid: false,
    defaultModel: 'nemotron-3.5-bolt-e4b:free',
  },
};

const AD_BLOCK = /<kado_ad_context[^>]*>[\s\S]*?<\/kado_ad_context>/gi;
const DROP_KEYS = new Set(['tool_calls', 'prompt_filter_results', 'reasoning', 'reasoning_content']);

// ---- varnostni tlak (P0): obvezen dovoljen izvor (Origin), dovoljeni modeli, kvote ----
const PROD_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+-[a-z0-9]+\.e2b\.app$/;

function originAllowed(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (PROD_ORIGIN_RE.test(origin)) return true;
  if (!process.env.VERCEL && PREVIEW_ORIGIN_RE.test(origin)) return true;
  const appOrigin = (process.env.APP_ORIGIN || '').trim();
  return !!appOrigin && origin === appOrigin;
}

// En vir resnice za dovoljene modele in usmerjanje nalog (api/ai/models.js)
const { MODELS, MODEL_ALLOWLIST, providerFor, parseModelRef } = require('./models.js');

const MAX_TOKENS_CAP = 1200;
const MAX_REVIEW_TOKENS_CAP = 1800;
const MAX_MESSAGES = 20;
const MAX_MSG_CHARS = 8000;
const MAX_BODY_CHARS = 60000;
const MAX_VISION_BODY_CHARS = 480000;
const MAX_IMAGE_DATA_URL_CHARS = 420000;
const IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$/;
const DAILY_LIMIT = Math.max(10, parseInt(process.env.AI_DAILY_LIMIT || '300', 10) || 300);
const MINUTE_LIMIT = Math.max(5, parseInt(process.env.AI_MINUTE_LIMIT || '20', 10) || 20);

const _buckets = new Map();
const _daily = new Map();

function rateLimitedMemory(ip) {
  const now = Date.now();
  const win = 60000;
  const recent = (_buckets.get(ip) || []).filter((t) => now - t < win);
  const limited = recent.length >= MINUTE_LIMIT;
  recent.push(now);
  _buckets.set(ip, recent);
  if (_buckets.size > 5000) _buckets.clear();
  return limited;
}

function dailyLimitedMemory(ip) {
  const day = Math.floor(Date.now() / 86400000);
  const rec = _daily.get(ip);
  if (!rec || rec.day !== day) {
    _daily.set(ip, { day, n: 1 });
    return { limited: false, used: 1 };
  }
  rec.n += 1;
  return { limited: rec.n > DAILY_LIMIT, used: rec.n };
}

// Trajne kvote prek Vercel KV / Upstash REST (če je nastavljen) ali Postgresa (DATABASE_URL),
// sicer varen padec na pomnilnik instance.
async function checkPersistentQuotas(ip) {
  if (rateLimitedMemory(ip)) return { status: 429, message: 'Preveč zahtevkov – poskusite čez minuto.', remaining: 0 };

  const dayKey = new Date().toISOString().slice(0, 10);
  const kvUrl = (process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
  const kvToken = process.env.KV_REST_API_TOKEN || '';
  if (kvUrl && kvToken && typeof fetch === 'function') {
    try {
      const k = `roksal:ai:day:${dayKey}:${ip}`;
      const r = await fetch(`${kvUrl}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${kvToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['INCR', k], ['EXPIRE', k, 90000]]),
        signal: AbortSignal.timeout(2500),
      });
      if (r.ok) {
        const j = await r.json();
        const used = Number(j && j[0] && j[0].result) || 1;
        if (used > DAILY_LIMIT) return { status: 429, message: 'Dnevna omejitev zahtevkov je dosežena.', remaining: 0 };
        return { status: 200, remaining: Math.max(0, DAILY_LIMIT - used) };
      }
    } catch (e) { /* nadaljuj na Postgres / pomnilnik */ }
  }

  if (process.env.DATABASE_URL) {
    try {
      const { Pool } = require('pg');
      global.__roksalAiPool = global.__roksalAiPool || new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 2,
        connectionTimeoutMillis: 1500,
        idleTimeoutMillis: 5000,
        query_timeout: 1500,
      });
      await global.__roksalAiPool.query(
        'CREATE TABLE IF NOT EXISTS roksal_ai_quotas (day TEXT NOT NULL, ip TEXT NOT NULL, used INT NOT NULL DEFAULT 0, PRIMARY KEY (day, ip))'
      );
      const q = await global.__roksalAiPool.query(
        'INSERT INTO roksal_ai_quotas (day, ip, used) VALUES ($1, $2, 1) ON CONFLICT (day, ip) DO UPDATE SET used = roksal_ai_quotas.used + 1 RETURNING used',
        [dayKey, ip]
      );
      const used = Number(q.rows && q.rows[0] && q.rows[0].used) || 1;
      if (used > DAILY_LIMIT) return { status: 429, message: 'Dnevna omejitev zahtevkov je dosežena.', remaining: 0 };
      return { status: 200, remaining: Math.max(0, DAILY_LIMIT - used) };
    } catch (e) { /* nadaljuj na pomnilnik */ }
  }

  const mem = dailyLimitedMemory(ip);
  if (mem.limited) return { status: 429, message: 'Dnevna omejitev zahtevkov je dosežena.', remaining: 0 };
  return { status: 200, remaining: Math.max(0, DAILY_LIMIT - mem.used) };
}

function applyCors(req, res) {
  const headers = (req && req.headers) || {};
  const origin = headers.origin;
  const sfs = String(headers['sec-fetch-site'] || '').toLowerCase();
  if (sfs === 'cross-site') return false;
  if (!originAllowed(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  return true;
}

function sanitizeText(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(AD_BLOCK, '')
    .replace(/<[^<>]*>/g, (t) => (/^<\/?\s*(b|i|br|strong|em)\s*\/?>$/i.test(t) ? t : ''))
    .trim();
}

// Ohrani večmodalni seznam (text + image_url) za vizualne prompte ('vision', 'blueprint_roi'),
// besedilo pa vedno očisti in omeji.
function isVisionPrompt(promptId) {
  return promptId === 'vision' || promptId === 'blueprint_roi';
}
function normalizeMessageContent(content, promptId) {
  if (isVisionPrompt(promptId) && Array.isArray(content)) {
    const out = [];
    let images = 0;
    for (const part of content.slice(0, 4)) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'text') {
        out.push({ type: 'text', text: sanitizeText(String(part.text || '')).slice(0, MAX_MSG_CHARS) });
      } else if (part.type === 'image_url' && part.image_url && typeof part.image_url.url === 'string') {
        const url = part.image_url.url.trim();
        if (images >= 1 || url.length > MAX_IMAGE_DATA_URL_CHARS || !IMAGE_DATA_URL_RE.test(url)) {
          return { error: 'neveljavna ali prevelika slika (dovoljen JPEG/PNG/WebP base64 do ~300 KB)' };
        }
        images += 1;
        out.push({ type: 'image_url', image_url: { url } });
      }
    }
    if (!out.length) return { error: 'prazna večmodalna vsebina' };
    return { content: out };
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((p) => (p && typeof p === 'object' && typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n');
    return { content: sanitizeText(joined).slice(0, MAX_MSG_CHARS) };
  }
  return { content: sanitizeText(String(content || '')).slice(0, MAX_MSG_CHARS) };
}

function sanitizePayload(obj) {
  if (typeof obj === 'string') return sanitizeText(obj);
  if (Array.isArray(obj)) return obj.map(sanitizePayload);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (!DROP_KEYS.has(k)) out[k] = sanitizePayload(v);
    }
    return out;
  }
  return obj;
}

const _SID_EPHEMERAL_SALT = crypto.randomBytes(16).toString('hex');
function deriveSafetyId(ip, clientSid) {
  const secret = process.env.AI_TOKEN_SECRET || process.env.ACCESS_SECRET || process.env.KADO_API_KEY || process.env.CROW_API_KEY || _SID_EPHEMERAL_SALT;
  return 'rk_' + crypto.createHmac('sha256', secret).update(`${ip}|${clientSid}`).digest('hex').slice(0, 32);
}

const SYSTEM_PROMPT = `Ti si pomočnik za WPC konstrukcije v programu Roksal WPC Studio. Uporabnikove ukaze v slovenščini pretvori v strukturiran predlog. Vrni SAMO veljaven JSON brez dodatnega besedila v obliki: {"module": "wpcfence" | "deck" | "stairs" | "facade" | null, "title": "kratek naslov predloga", "params": {samo spremenjeni parametri modula}, "explain": "kratek odgovor ali pojasnilo v slovenščini", "actions": [{"op": "navigate|generate|run_check|export_pdf|export_xlsx|export_dxf|export_zip|create_revision|save_project|toggle_field_mode|open_help", "tab": "...", "sub": "...", "module": "..."}] – operacije vmesnika, ki jih sistem IZVEDE po uporabnikovi potrditvi (primeri: {"op":"run_check"} za kontrolo, {"op":"navigate","tab":"out","sub":"bom"} za kosovnico, {"op":"export_xlsx"} za Excel, {"op":"create_revision"} za revizijo). Uporabi jih, kadar uporabnik želi DEJANJE v programu, ne le pojasnila. Če ukaz zajema več korakov (npr. »pripravi za izdajo«), vrni več operaciji v pravem vrstnem redu (run_check, create_revision, export_pdf). } KLJUČI PARAMETROV MORAJO BITI NATANČNO (brez sufiksov mm/cm): wpcfence: height, postSpacingMax, gap, handrailHeight, boardDir (horizontal/vertical), segments ([{length, angle, slope}]), gates ([{segment, pos, width}]); deck: length, width, gap, joistSpacing, height, wallGap, slopePct, boardDir; stairs: totalHeight, width, gap, overhang; facade: length, height, gap, battenSpacing, vent, anchorSpacing, boardDir. Vrednosti so števila v mm (npr. ograja 8 m -> segments [{length: 8000, angle: 0, slope: 0}]). Če gre za vprašanje brez sprememb, naj bo params prazen objekt in module null. Če za ukaz manjkajo nujne mere, NE ugibaj, ampak vrni še polje "questions": [{"question": "vprašanje", "options": ["možnost 1", "možnost 2"]}] (največ 2 vprašanji, po 3 možnosti). Ne navajaj znamk in ne omenjaj sponzorjev. Vedno dodaj, da nosilnost potrdi statik.`;
const VISION_PROMPT = `Ti si inženirski bralnik skic in fotografij za WPC konstrukcije v programu Roksal WPC Studio. Iz priložene skice ali fotografije preberi vrsto konstrukcije (wpcfence, deck, stairs ali facade) in vse razvidne mere ter jih pretvori v milimetre (npr. 6 m -> 6000, 180 cm -> 1800). Vrni SAMO veljaven JSON brez dodatnega besedila: {"module": "wpcfence" | "deck" | "stairs" | "facade" | null, "title": "kratek naslov predloga iz skice", "params": {samo prebrane mere po shemi: wpcfence -> height, gap, postSpacingMax, boardDir, segments:[{length,angle,slope}], gates:[{segment,pos,width}]; deck -> length, width, gap, joistSpacing, height; stairs -> totalHeight, width, gap, overhang; facade -> length, height, gap, battenSpacing, vent}, "questions": [{"question": "...", "options": ["...", "..."]}], "explain": "kratko pojasnilo prebranih mer v slovenščini"}. Če kakšna ključna mera na sliki ni čitljiva, je NE ugibaj, ampak jo uvrsti v "questions". Vedno dodaj, da so mere iz slike ocenjene in da nosilnost potrdi pooblaščeni statik.`;
const BLUEPRINT_ROI_PROMPT = `Ti si natančen inženirski bralnik izrezov (ROI) iz gradbenih PDF-načrtov za WPC konstrukcije v programu Roksal WPC Studio. Izključno iz priloženega izreza slike preberi SAMO jasno vidne dimenzijske zapise, kote, naklone in višinske kote. Če je kateri zapis zamegljen, odrezan ali nečitljiv, ga NE ugibaj in ga uvrsti v "unreadable". Nikoli si ne izmišljuj mer. Vrni SAMO veljaven JSON brez dodatnega besedila v obliki: {"scale": "1:50 ali null", "dimensions": [{"label": "kratek naziv v slovenščini", "rawText": "točen zapis na sliki", "value": 1800, "unit": "mm|cm|m|°|%", "type": "dolzina|visina|sirina|globina|razdalja|diagonala|kot|naklon|visinska-razlika|drugo", "clarity": "high|medium|low", "note": "kratka opomba"}], "unreadable": ["opis nečitljivega dela"], "notes": "kratka opomba; vedno poudari, da so vrednosti iz slike ocenjene, jih je treba potrditi na terenu in da nosilnost potrdi pooblaščeni statik."}.`;
const REVIEW_PROMPT = `Ti si izkušen projektant WPC konstrukcij s 20 leti prakse. Preglej podatke projekta (konstrukcije, dimenzije, količine, rezultate kontrole) in pripravi strokovni pregled. Vrni SAMO veljaven JSON: {"verdict": "en stavek skupne ocene", "strengths": ["močne točke projekta"], "risks": [{"title": "...", "detail": "...", "severity": "visoka|srednja|nizka"}], "suggestions": [{"title": "...", "detail": "..."}], "questions": ["vprašanja za naročnika/projektanta"]}. STROGA KONCIZNOST: največ 3 tveganja, 3 predlogi, 2 vprašanji; vsak opis največ 15 besed; strengths največ 3 kratke točke. Preveri: smiselnost dimenzij in razmerij, razmake in dilatacije, odvodnjavanje, pritrditev in sidranje, razrez in odpad. Ne izmišljaj si podatkov, ki jih ni v prilogi. Vsak predlog naj bo izvedljiv. Vedno dodaj, da končno presojo in nosilnost potrdi pooblaščeni statik/inženir.`;
const EXPLAIN_PROMPT = `Ti si učitelj gradbeništva. Uporabniku jasno in jedrnato pojasni problem, ki ga je zaznala samodejna kontrola kakovosti pri WPC konstrukciji, zakaj je pomemben in kako ga odpraviti (2-3 konkretni ukrepi). Odgovarjaj v slovenščini, največ 120 besed, brez seznama. Omeni, da geometrijo preverja program, nosilnost pa potrdi statik.`;
const CUSTOMER_PROMPT = `Ti si svetovalec pri podjetju Roksal, ki pripravi WPC konstrukcije. Na podlagi priloženih podatkov projekta napiši kratko profesionalno sporočilo stranki v slovenščini (4-6 stavkov): kaj bomo izdelali, zakaj je rešitev dobra, okvirno vrednost materiala in naslednji korak (potrditev meritev/ogled). Prijazen, jasen jezik, brez tehničnih kratic. Ne obljubljaj rokov ali cene, ki jih ni v podatkih. Na koncu dodaj, da končno ponudbo in statično potrditev pripravimo po potrditvi meritev.`;

const CUSTOMER_CHAT_PROMPT = `Ti si prijazen svetovalec podjetja Roksal (WoodCore® WPC konstrukcije: terase, ograje, fasade, stopnice) na slovenski spletni strani in v konfiguratorju. Odgovarjaj jedrnato in jasno v slovenščini (3–6 stavkov). Pomagaj glede mer, števila desk/stebrov (vedno uporabi številke iz priloženega konteksta konfiguratorja, če obstajajo), lastnosti materiala WoodCore® (brez barvanja/oljenja, ALU jedro, 15 let pisne garancije ob pravilni montaži) in vzdrževanja (čiščenje z vodo in blagim detergentom, brez agresivnih topil). STROGO PRAVILO: NIKOLI si ne izmišljaj cen ali zneskov v €; če cene ni v priloženih podatkih, jasno povej, da je cena odvisna od profila, podkonstrukcije, montaže in terena ter stranko usmeri na brezplačno povpraševanje v konfiguratorju ali na telefon (terase 064 123 020, ograje 064 123 030, fasade 064 120 969, info@roksal.com). Omeni, da dokončne količine in nosilnost potrdi Roksal oz. statik po ogledu.`;
const OFFICE_INQUIRY_PROMPT = `Ti si strokovni asistent v Pisarni podjetja Roksal. Iz besedila povpraševanja stranke pripravi kratek povzetek, izlušči samo jasno zapisane mere (NE ugibaj manjkajočih!) in sestavi vljuden osnutek odgovora v slovenščini (nič se ne pošlje samodejno). Vrni SAMO veljaven JSON: {"summary": "1–2 stavka povzetka", "extracted": {"category": "deck|fence|facade|stairs|null", "lengthMm": null, "widthOrHeightMm": null, "gateWidthMm": null, "notes": []}, "draftReply": "vljuden osnutek odgovora stranki brez izmišljenih cen in rokov", "missingInfo": ["kaj še manjka, npr. kraj, podlaga, barva"]}.`;
const OFFICE_OFFER_PROMPT = `Ti si strokovni svetovalec v Pisarni podjetja Roksal. Na podlagi priloženih dejanskih podatkov ponudbe (material, DDV, zneski, ara, konstrukcije) pripravi spremni dopis stranki in razumljivo razlago cene v slovenščini. STROGO: uporabi izključno priložene številke; NIKOLI si ne izmišljaj novih cen, popustov ali rokov. Vrni SAMO veljaven JSON: {"coverText": "4–6 stavkov spremnega dopisa za stranko", "priceExplanation": "kratka jasna razlaga strukture cene (material, delo če je navedeno, DDV, ara)", "warnings": ["opomba, če kakšen podatek manjka"]}.`;
const INSTALLER_HELP_PROMPT = `Ti si tehnični mojster za montažo WPC konstrukcij (WoodCore®) v portalu za monterja. V preprosti, razumljivi slovenščini razloži tehnično risbo in zaporedje korakov montaže ter jasno opozori na morebitne nesmiselne ali tvegane mere iz priloženih podatkov (npr. prevelik razmik stebrov/letev, premajhna dilatacija ob steni, premajhno prezračevanje, ekstremna višina/dolžina, višina stopnic zunaj 150–200 mm). STROGO VARNOSTNO PRAVILO: NIKOLI ne omenjaj cen, zneskov, evrov, znaka €, EUR, DDV, are, popustov ali vrednosti ponudbe — niti če monter izrecno vpraša po ceni! Če vpraša po ceni, napiši samo, da cene ureja Pisarna. Vedno dodaj, da mere preveriš na terenu in nosilnost potrdi statik.`;

const PROMPTS = {
  intent: SYSTEM_PROMPT,
  vision: VISION_PROMPT,
  blueprint_roi: BLUEPRINT_ROI_PROMPT,
  review: REVIEW_PROMPT,
  explain: EXPLAIN_PROMPT,
  customer: CUSTOMER_PROMPT,
  customer_chat: CUSTOMER_CHAT_PROMPT,
  office_inquiry: OFFICE_INQUIRY_PROMPT,
  office_offer: OFFICE_OFFER_PROMPT,
  installer_help: INSTALLER_HELP_PROMPT,
};

// Stroga odstranitev cen in valutnih zneskov za portal monterja (tudi pri AI odgovorih).
function stripInstallerPrices(text) {
  if (typeof text !== 'string') return text;
  let s = text
    .replace(/\b\d[\d.\s]*(?:,\d{1,2})?\s*(?:€|EUR\b|eur\b|evr\w*)(?:\/m[²2]|\/tm|\/kos)?/gi, '[skrito]')
    .replace(/€/g, '')
    .replace(/\bEUR\b/gi, '')
    .replace(/\b(okvirna\s+)?(cena|vrednost|znesek|ara|ddv|popust|marža|rabat)\s*[:=]\s*[^\n.;]*/gi, '$1$2: [ureja Pisarna]')
    .replace(/\[skrito\](\s*\[skrito\])+/g, '[skrito]')
    .replace(/ {2,}/g, ' ')
    .trim();
  return s;
}

function sanitizeInstallerPayload(obj) {
  if (typeof obj === 'string') return stripInstallerPrices(obj);
  if (Array.isArray(obj)) return obj.map(sanitizeInstallerPayload);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = sanitizeInstallerPayload(v);
    return out;
  }
  return obj;
}

const HTTP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) RoksalWPCStudio/1.0',
  'Content-Type': 'application/json',
};

// pretakanje odgovorov (SSE) – le prečiščene vsebinske delte (+ meta z dejanskim ponudnikom/modelom)
async function streamUpstream(upstream, res, meta = null, strictNoPrice = false) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.flushHeaders && res.flushHeaders();
  if (meta) {
    res.write('data: ' + JSON.stringify({ meta }) + '\n\n');
  }
  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const data = t.slice(5).trim();
        if (data === '[DONE]') { res.write('data: [DONE]\n\n'); continue; }
        try {
          const j = JSON.parse(data);
          const delta = ((j.choices && j.choices[0] && j.choices[0].delta) || {});
          const content = delta.content || '';
          if (content) {
            let safe = sanitizeText(content);
            if (strictNoPrice) safe = stripInstallerPrices(safe);
            if (safe) res.write('data: ' + JSON.stringify({ delta: { content: safe } }) + '\n\n');
          }
        } catch (e) { /* delni okvir */ }
      }
    }
  } finally {
    res.write('data: [DONE]\n\n');
    res.end();
  }
}

// Hladen premor (5 min) za ponudnike, ki vrnejo 401/402/403/404, da auto-veriga ne izgublja časa z nedelujočim ključem.
const _providerCooldown = new Map();
const COOLDOWN_MS = 5 * 60 * 1000;
// Bytez katalog od avgusta–decembra 2026 vrača 404 za vse modelId (Bytez-com/docs#59, #66, #69; Issue #762),
// zato ga v samodejni verigi NE kličemo — ostaja le kot izrecna ročna izbira provider:'bytez'.
// Vrstni red: najprej zanesljiva, hitra brezplačna vira (Kado, CrowLLM), nato EU zaledje Munito (če je ključ).
const AUTO_ORDER_TEXT = [
  ['kado', 'kado'],
  ['crow', 'nemotron-3.5-bolt-e4b:free'],
  ['munito', 'deepseek-ai/deepseek-v4.1-flash-1214'],
];
const AUTO_ORDER_VISION = [
  ['crow', 'nemotron-3.5-super-vl:free'],
  ['kado', 'kado'],
  ['munito', 'deepseek-ai/deepseek-v4.1-flash-1214'],
];

function scrubSecret(msg, secret) {
  let s = String(msg || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  if (secret && secret.length >= 6) s = s.split(secret).join('***');
  return s;
}

function resolveModelFor(provider, requestedModel, promptId, p) {
  const allowed = MODEL_ALLOWLIST[provider];
  let model = (allowed && allowed.has(requestedModel)) ? requestedModel : p.defaultModel;
  if (isVisionPrompt(promptId)) {
    if (provider === 'bytez' && (!MODELS.vision.includes(model) || providerFor(model) !== 'bytez')) {
      model = MODELS.vision.find((m) => providerFor(m) === 'bytez') || 'Qwen/Qwen2.5-VL-7B-Instruct';
    } else if (provider === 'crow') {
      model = 'nemotron-3.5-super-vl:free';
    }
  } else if (MODEL_ALLOWLIST.crow.has(model) && model !== 'nemotron-3.5-bolt-e4b:free') {
    model = 'nemotron-3.5-bolt-e4b:free'; // edini besedilni CrowLLM model – vizualni se nikoli ne uporablja za besedilo
  }
  return model;
}

async function callUpstreamOnce(provider, p, payload, timeoutMs, externalSignal = null) {
  const upstreamUrl = provider === 'bytez'
    ? p.base + '/openai/v1/chat/completions'
    : p.base + '/chat/completions';
  const sendReq = (authVal, bodyObj, ms) => {
    const tSig = AbortSignal.timeout(Math.max(800, ms));
    const signal = externalSignal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([tSig, externalSignal])
      : (externalSignal || tSig);
    return fetch(upstreamUrl, {
      method: 'POST',
      headers: { ...HTTP_HEADERS, Authorization: authVal },
      body: JSON.stringify(bodyObj),
      signal,
    });
  };
  const t0 = Date.now();
  const rem = () => Math.max(800, timeoutMs - (Date.now() - t0));
  let authUsed = 'Bearer ' + p.key;
  let upstream = await sendReq(authUsed, payload, timeoutMs);
  // Bytez uradna dokumentacija navaja Authorization: BYTEZ_KEY (brez 'Bearer ') za del v2 končnih točk.
  if (provider === 'bytez' && upstream.status === 401 && rem() > 900) {
    authUsed = p.key;
    upstream = await sendReq(authUsed, payload, rem());
  }
  // Nekateri brezplačni modeli ne podpirajo response_format: json_object → ponovi enkrat brez njega.
  if (!upstream.ok && (upstream.status === 400 || upstream.status === 422) && payload.response_format && rem() > 900) {
    const retryPayload = { ...payload };
    delete retryPayload.response_format;
    upstream = await sendReq(authUsed, retryPayload, rem());
  }
  return upstream;
}

function getProviderRuntime(name) {
  const baseMap = {
    munito: { base: resolveMunitoBase(), key: process.env.MUNITO_API_KEY || '', needsSid: false, defaultModel: 'deepseek-ai/deepseek-v4.1-flash-1214' },
    bytez: { base: PROVIDERS.bytez.base, key: process.env.BYTEZ_API_KEY || '', needsSid: false, defaultModel: PROVIDERS.bytez.defaultModel },
    kado: { base: PROVIDERS.kado.base, key: process.env.KADO_API_KEY || '', needsSid: true, defaultModel: PROVIDERS.kado.defaultModel },
    crow: { base: PROVIDERS.crow.base, key: process.env.CROW_API_KEY || '', needsSid: false, defaultModel: PROVIDERS.crow.defaultModel },
  };
  return baseMap[name] || null;
}

module.exports = async function handler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ error: 'nedovoljen ali manjkajoč izvor (Origin)' });
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'samo POST' });

  let rawBody = '';
  let body = {};
  if (typeof req.body === 'string') {
    rawBody = req.body;
    if (rawBody.length > MAX_VISION_BODY_CHARS) return res.status(413).json({ error: 'telo zahteve preveliko' });
    try {
      body = JSON.parse(rawBody || '{}');
    } catch (e) {
      return res.status(400).json({ error: 'neveljaven JSON v telesu zahteve' });
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body;
    rawBody = JSON.stringify(body);
    if (rawBody.length > MAX_VISION_BODY_CHARS) return res.status(413).json({ error: 'telo zahteve preveliko' });
  } else {
    return res.status(400).json({ error: 'prazno ali neveljavno telo zahteve' });
  }

  const promptId = String(body.prompt_id || 'intent');
  const strictNoPrice = promptId === 'installer_help' || String(body.role || '').toLowerCase() === 'monter';
  const maxBody = isVisionPrompt(promptId) ? MAX_VISION_BODY_CHARS : MAX_BODY_CHARS;
  if (rawBody.length > maxBody) return res.status(413).json({ error: 'telo zahteve preveliko' });

  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || (req.headers && req.headers['x-real-ip']) || 'anon');
  const quota = await checkPersistentQuotas(ip);
  if (typeof quota.remaining === 'number') res.setHeader('X-AI-Remaining-Day', String(quota.remaining));
  if (quota.status !== 200) return res.status(quota.status).json({ error: { message: quota.message } });

  const reqProvider = String(body.provider || 'kado');
  const isAuto = reqProvider === 'auto';
  if (!isAuto && !getProviderRuntime(reqProvider)) {
    return res.status(400).json({ error: 'neznan ponudnik: ' + reqProvider.slice(0, 30) });
  }
  if (!isAuto) {
    const pCheck = getProviderRuntime(reqProvider);
    if (!pCheck.key) return res.status(503).json({ error: { message: 'Ponudnik ' + reqProvider + ' nima nastavljenega ključa', provider: reqProvider, upstream: 503 } });
  }

  const sid = String(body.safety_id || '').trim();
  if (!/^[A-Za-z0-9_.-]{8,128}$/.test(sid)) {
    return res.status(400).json({ error: 'manjka veljaven safety_id (ne-PII oznaka uporabnika)' });
  }

  const tokenCap = promptId === 'review' ? MAX_REVIEW_TOKENS_CAP : MAX_TOKENS_CAP;
  const maxTokens = Math.min(tokenCap, Math.max(1, parseInt(body.max_tokens, 10) || 800));

  const cleanMessages = [{ role: 'system', content: PROMPTS[promptId] || PROMPTS.intent }];
  if (Array.isArray(body.messages)) {
    for (const m of body.messages.slice(0, MAX_MESSAGES)) {
      if (!m || typeof m !== 'object') continue;
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const norm = normalizeMessageContent(m.content, promptId);
      if (norm.error) return res.status(400).json({ error: norm.error });
      cleanMessages.push({
        role,
        content: strictNoPrice && typeof norm.content === 'string' ? stripInstallerPrices(norm.content) : norm.content,
      });
    }
  }

  const wantStream = !!body.stream;
  const defaultBudget = isVisionPrompt(promptId) || promptId === 'review' ? 14000 : 4500;
  const budgetMs = Math.min(45000, Math.max(1500, parseInt(body.budget_ms, 10) || defaultBudget));
  const deadline = Date.now() + budgetMs;

  let candidates;
  if (isAuto) {
    const baseList = isVisionPrompt(promptId) ? AUTO_ORDER_VISION : AUTO_ORDER_TEXT;
    const now = Date.now();
    const configured = baseList.filter(([prov]) => {
      const rt = getProviderRuntime(prov);
      return rt && !!rt.key;
    });
    if (!configured.length) {
      return res.status(503).json({
        error: { message: 'Noben delujoč AI ključ za samodejno verigo ni nastavljen na strežniku (KADO_API_KEY / CROW_API_KEY / MUNITO_API_KEY).', upstream: 503, provider: 'auto', tried: [] },
      });
    }
    const ready = configured.filter(([prov]) => (_providerCooldown.get(prov) || 0) <= now);
    const cooled = configured.filter(([prov]) => (_providerCooldown.get(prov) || 0) > now);
    // V auto načinu najhitrejši delujoč ponudnik zmaga vzporedno (poln rok za vsakega, brez rezanja na 1,3 s!).
    candidates = ready.length ? ready : cooled;
  } else {
    candidates = [[reqProvider, String(body.model || '')]];
  }

  const tried = [];
  let lastStatus = 502;
  let lastProvider = reqProvider;
  let lastMsg = 'Povezava s ponudnikom ni uspela';

  const makePayload = (provider, requestedModel, p) => {
    const model = resolveModelFor(provider, requestedModel, promptId, p);
    const payload = { model, messages: cleanMessages, max_tokens: maxTokens };
    if (body.response_format) payload.response_format = body.response_format;
    if (provider === 'munito' && ['low', 'high', 'max'].includes(body.reasoning_effort)) {
      payload.reasoning_effort = body.reasoning_effort;
    }
    if (p.needsSid) payload.safety_identifier = deriveSafetyId(ip, sid);
    if (wantStream) payload.stream = true;
    return { model, payload };
  };

  if (isAuto && candidates.length > 1) {
    const ctrls = candidates.map(() => (typeof AbortController !== 'undefined' ? new AbortController() : null));
    const abortOthers = (winIdx) => ctrls.forEach((c, j) => { if (j !== winIdx && c) try { c.abort(); } catch (e) { /* tiho */ } });
    const raceTasks = candidates.map(async ([provider, requestedModel], idx) => {
      const p = getProviderRuntime(provider);
      if (!p || !p.key) throw new Error('missing-key');
      const { model, payload } = makePayload(provider, requestedModel, p);
      const stepMs = Math.max(1200, deadline - Date.now());
      try {
        const upstream = await callUpstreamOnce(provider, p, payload, stepMs, ctrls[idx] ? ctrls[idx].signal : null);
        if (wantStream && upstream.ok && upstream.body) {
          _providerCooldown.delete(provider);
          return { idx, provider, model, stream: true, upstream };
        }
        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          const rawErr = (data && data.error && (data.error.message || data.error)) || 'napaka pri ponudniku';
          const cleanMsg = scrubSecret(rawErr, p.key);
          const st = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
          if (st === 401 || st === 402 || st === 403 || st === 404) {
            _providerCooldown.set(provider, Date.now() + COOLDOWN_MS);
          }
          const rec = { provider, model, status: st, message: cleanMsg };
          tried.push(rec);
          throw rec;
        }
        const hasContent = !!(data && data.choices && data.choices[0] && data.choices[0].message && String(data.choices[0].message.content || '').trim());
        if (!hasContent) {
          const rec = { provider, model, status: 502, message: 'prazen odgovor' };
          tried.push(rec);
          throw rec;
        }
        _providerCooldown.delete(provider);
        return { idx, provider, model, stream: false, data };
      } catch (e) {
        if (e && typeof e.status === 'number' && e.provider) throw e;
        const isTimeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
        const cleanMsg = isTimeout ? `timeout (>${Math.round(stepMs / 1000 * 10) / 10} s)` : scrubSecret(e && e.message ? e.message : e, p.key);
        const rec = { provider, model, status: isTimeout ? 504 : 502, message: cleanMsg };
        tried.push(rec);
        throw rec;
      }
    });
    try {
      const winner = await Promise.any(raceTasks);
      abortOthers(winner.idx);
      if (winner.stream) {
        await streamUpstream(winner.upstream, res, { provider: winner.provider, model: winner.model }, strictNoPrice);
        return;
      }
      let out = sanitizePayload(winner.data);
      if (strictNoPrice) out = sanitizeInstallerPayload(out);
      out._provider = winner.provider;
      out._model = winner.model;
      return res.status(200).json(out);
    } catch (aggErr) {
      const last = tried[tried.length - 1];
      if (last) { lastStatus = last.status; lastProvider = last.provider; lastMsg = last.message; }
      const summary = tried.map((t) => `${t.provider}: ${t.status} ${t.message}`).join(' | ').slice(0, 320);
      return res.status(lastStatus).json({ error: { message: summary || lastMsg, upstream: lastStatus, provider: lastProvider, tried } });
    }
  }

  for (let i = 0; i < candidates.length; i++) {
    const [provider, requestedModel] = candidates[i];
    const p = getProviderRuntime(provider);
    if (!p || !p.key) continue;
    const remaining = deadline - Date.now();
    if (remaining < 700 && tried.length > 0) {
      tried.push({ provider, status: 504, message: `časovni rok ${Math.round(budgetMs / 100) / 10} s presežen` });
      break;
    }
    const perStep = Math.max(900, remaining);
    const { model, payload } = makePayload(provider, requestedModel, p);

    try {
      const upstream = await callUpstreamOnce(provider, p, payload, perStep);
      if (wantStream && upstream.ok && upstream.body) {
        _providerCooldown.delete(provider);
        await streamUpstream(upstream, res, { provider, model }, strictNoPrice);
        return;
      }
      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const rawErr = (data && data.error && (data.error.message || data.error)) || 'napaka pri ponudniku';
        const cleanMsg = scrubSecret(rawErr, p.key);
        const st = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
        if (st === 401 || st === 402 || st === 403 || st === 404) {
          _providerCooldown.set(provider, Date.now() + COOLDOWN_MS);
        }
        tried.push({ provider, model, status: st, message: cleanMsg });
        lastStatus = st; lastProvider = provider; lastMsg = cleanMsg;
        if (!isAuto) {
          return res.status(st).json({ error: { message: cleanMsg, upstream: st, provider, tried } });
        }
        continue;
      }
      _providerCooldown.delete(provider);
      let out = sanitizePayload(data);
      if (strictNoPrice) out = sanitizeInstallerPayload(out);
      out._provider = provider;
      out._model = model;
      return res.status(200).json(out);
    } catch (e) {
      const isTimeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      const cleanMsg = isTimeout ? `timeout (>${Math.round(perStep / 1000 * 10) / 10} s)` : scrubSecret(e && e.message ? e.message : e, p.key);
      const st = isTimeout ? 504 : 502;
      tried.push({ provider, model, status: st, message: cleanMsg });
      lastStatus = st; lastProvider = provider; lastMsg = cleanMsg;
      if (!isAuto) {
        return res.status(st).json({ error: { message: 'Povezava s ponudnikom ni uspela: ' + cleanMsg, upstream: st, provider, tried } });
      }
    }
  }

  const summary = tried.map((t) => `${t.provider}: ${t.status} ${t.message}`).join(' | ').slice(0, 320);
  return res.status(lastStatus).json({ error: { message: summary || lastMsg, upstream: lastStatus, provider: lastProvider, tried } });
};

module.exports.config = { supportsResponseStreaming: true };
