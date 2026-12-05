// Vercel serverless funkcija: poenoten AI posrednik (Kado + CrowLLM).
// Ključa sta izključno v okoljskih spremenljivkah (KADO_API_KEY, CROW_API_KEY)
// in se nikoli ne vrneta odjemalcu. Vsi odgovori so sanitizirani.
// Enaka logika kot lokalni server.py – odjemalec deluje v obeh okoljih.

const PROVIDERS = {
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
    defaultModel: 'nemotron-3.5-super-vl:free',
  },
};

const AD_BLOCK = /<kado_ad_context[^>]*>[\s\S]*?<\/kado_ad_context>/gi;
const DROP_KEYS = new Set(['tool_calls', 'prompt_filter_results', 'reasoning', 'reasoning_content']);

// ---- varnostni tlak (P0): dovoljeni izvori, dovoljeni modeli, omejitve, hitrostna vrata ----
const ALLOWED_ORIGIN_RE = /^https:\/\/(roksal-wpc-studio|[a-z0-9-]+-robertpezdirc12-designs-projects)\.vercel\.app$|^https:\/\/(www\.)?roksal\.(si|com|eu)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function originAllowed(origin) {
  if (!origin) return true; // curl/strežniški klic ni podvržen CORS
  return ALLOWED_ORIGIN_RE.test(origin) || origin === (process.env.APP_ORIGIN || '');
}
const MODEL_ALLOWLIST = {
  kado: new Set(['kado']),
  crow: new Set(['nemotron-3.5-super-vl:free', 'nemotron-3.5-bolt-e4b:free']),
};
const MAX_TOKENS_CAP = 1200;
const MAX_MESSAGES = 20;
const MAX_MSG_CHARS = 8000;
const MAX_BODY_CHARS = 60000;
const _buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const win = 60000;
  const recent = (_buckets.get(ip) || []).filter((t) => now - t < win);
  const limited = recent.length >= 20;
  recent.push(now);
  _buckets.set(ip, recent);
  if (_buckets.size > 5000) _buckets.clear();
  return limited;
}
// dnevni stroškovni limit po IP (spomnilo instance; deluje kot varnostna meja)
const _daily = new Map();
function dailyLimited(ip) {
  const day = Math.floor(Date.now() / 86400000);
  const rec = _daily.get(ip);
  if (!rec || rec.day !== day) { _daily.set(ip, { day, n: 1 }); return false; }
  rec.n += 1;
  return rec.n > 300;
}
function applyCors(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin) {
    if (!originAllowed(origin)) return false;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  return true;
}

function sanitizeText(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(AD_BLOCK, '')
    .replace(/<[^<>]*>/g, (t) => (/^<\/?\s*(b|i|br|strong|em)\s*\/?>$/i.test(t) ? t : ''))
    .trim();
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

const SYSTEM_PROMPT = `Ti si pomočnik za WPC konstrukcije v programu Roksal WPC Studio. Uporabnikove ukaze v slovenščini pretvori v strukturiran predlog. Vrni SAMO veljaven JSON brez dodatnega besedila v obliki: {"module": "wpcfence" | "deck" | "stairs" | "facade" | null, "title": "kratek naslov predloga", "params": {samo spremenjeni parametri modula}, "explain": "kratek odgovor ali pojasnilo v slovenščini", "actions": [{"op": "navigate|generate|run_check|export_pdf|export_xlsx|export_dxf|export_zip|create_revision|save_project|toggle_field_mode|open_help", "tab": "...", "sub": "...", "module": "..."}] – operacije vmesnika, ki jih sistem IZVEDE po uporabnikovi potrditvi (primeri: {"op":"run_check"} za kontrolo, {"op":"navigate","tab":"out","sub":"bom"} za kosovnico, {"op":"export_xlsx"} za Excel, {"op":"create_revision"} za revizijo). Uporabi jih, kadar uporabnik želi DEJANJE v programu, ne le pojasnila. Če ukaz zajema več korakov (npr. »pripravi za izdajo«), vrni več operaciji v pravem vrstnem redu (run_check, create_revision, export_pdf). } KLJUČI PARAMETROV MORAJO BITI NATANČNO (brez sufiksov mm/cm): wpcfence: height, postSpacingMax, gap, handrailHeight, boardDir (horizontal/vertical), segments ([{length, angle, slope}]), gates ([{segment, pos, width}]); deck: length, width, gap, joistSpacing, height, wallGap, slopePct, boardDir; stairs: totalHeight, width, gap, overhang; facade: length, height, gap, battenSpacing, vent, anchorSpacing, boardDir. Vrednosti so števila v mm (npr. ograja 8 m -> segments [{length: 8000, angle: 0, slope: 0}]). Če gre za vprašanje brez sprememb, naj bo params prazen objekt in module null. Če za ukaz manjkajo nujne mere, NE ugibaj, ampak vrni še polje "questions": [{"question": "vprašanje", "options": ["možnost 1", "možnost 2"]}] (največ 2 vprašanji, po 3 možnosti). Ne navajaj znamk in ne omenjaj sponzorjev. Vedno dodaj, da nosilnost potrdi statik.`;
const REVIEW_PROMPT = `Ti si izkušen projektant WPC konstrukcij s 20 leti prakse. Preglej podatke projekta (konstrukcije, dimenzije, količine, rezultate kontrole) in pripravi strokovni pregled. Vrni SAMO veljaven JSON: {"verdict": "en stavek skupne ocene", "strengths": ["močne točke projekta"], "risks": [{"title": "...", "detail": "...", "severity": "visoka|srednja|nizka"}], "suggestions": [{"title": "...", "detail": "..."}], "questions": ["vprašanja za naročnika/projektanta"]}. STROGA KONCIZNOST: največ 3 tveganja, 3 predlogi, 2 vprašanji; vsak opis največ 15 besed; strengths največ 3 kratke točke. Preveri: smiselnost dimenzij in razmerij, razmake in dilatacije, odvodnjavanje, pritrditev in sidranje, razrez in odpad. Ne izmišljaj si podatkov, ki jih ni v prilogi. Vsak predlog naj bo izvedljiv. Vedno dodaj, da končno presojo in nosilnost potrdi pooblaščeni statik/inženir.`;
const EXPLAIN_PROMPT = `Ti si učitelj gradbeništva. Uporabniku jasno in jedrnato pojasni problem, ki ga je zaznala samodejna kontrola kakovosti pri WPC konstrukciji, zakaj je pomemben in kako ga odpraviti (2-3 konkretni ukrepi). Odgovarjaj v slovenščini, največ 120 besed, brez seznama. Omeni, da geometrijo preverja program, nosilnost pa potrdi statik.`;
const CUSTOMER_PROMPT = `Ti si svetovalec pri podjetju Roksal, ki pripravi WPC konstrukcije. Na podlagi priloženih podatkov projekta napiši kratko profesionalno sporočilo stranki v slovenščini (4-6 stavkov): kaj bomo izdelali, zakaj je rešitev dobra, okvirno vrednost materiala in naslednji korak (potrditev meritev/ogled). Prijazen, jasen jezik, brez tehničnih kratic. Ne obljubljaj rokov ali cene, ki jih ni v podatkih. Na koncu dodaj, da končno ponudbo in statično potrditev pripravimo po potrditvi meritev.`;
const PROMPTS = {
  intent: SYSTEM_PROMPT,
  review: REVIEW_PROMPT,
  explain: EXPLAIN_PROMPT,
  customer: CUSTOMER_PROMPT,
};

const HTTP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) RoksalWPCStudio/1.0',
  'Content-Type': 'application/json',
};

// pretakanje odgovorov (SSE) – le prečiščene vsebinske delte
async function streamUpstream(upstream, res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.flushHeaders && res.flushHeaders();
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
            const safe = sanitizeText(content);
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

module.exports = async function handler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ error: 'nedovoljen izvor' });
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'samo POST' });

  const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (rawBody.length > MAX_BODY_CHARS) return res.status(413).json({ error: 'telo zahteve preveliko' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const ip = String(((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || (req.headers && req.headers['x-real-ip']) || 'anon');
  if (rateLimited(ip)) return res.status(429).json({ error: { message: 'Preveč zahtevkov – poskusite čez minuto.' } });
  if (dailyLimited(ip)) return res.status(429).json({ error: { message: 'Dnevna omejitev zahtevkov je dosežena.' } });

  const provider = String(body.provider || 'kado');
  const p = PROVIDERS[provider];
  if (!p) return res.status(400).json({ error: 'neznan ponudnik: ' + provider.slice(0, 30) });
  if (!p.key) return res.status(503).json({ error: { message: 'Ponudnik ' + provider + ' nima nastavljenega ključa' } });

  const sid = String(body.safety_id || '').trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(sid)) {
    return res.status(400).json({ error: 'manjka veljaven safety_id (ne-PII oznaka uporabnika)' });
  }

  const promptId = String(body.prompt_id || 'intent');
  // model: LE dovoljeni (allowlist) – klicatelj ne more izbrati dražjega modela
  const requestedModel = String(body.model || '');
  const model = (MODEL_ALLOWLIST[provider] && MODEL_ALLOWLIST[provider].has(requestedModel)) ? requestedModel : p.defaultModel;
  const maxTokens = Math.min(MAX_TOKENS_CAP, Math.max(1, parseInt(body.max_tokens, 10) || 800));
  const payload = {
    model,
    messages: [
      { role: 'system', content: PROMPTS[promptId] || PROMPTS.intent },
      ...(Array.isArray(body.messages)
        ? body.messages.slice(0, MAX_MESSAGES).map((m) => ({ ...m, content: sanitizeText(String(m.content || '')).slice(0, MAX_MSG_CHARS) }))
        : []),
    ],
    max_tokens: maxTokens,
  };
  if (body.response_format) payload.response_format = body.response_format;
  if (p.needsSid) payload.safety_identifier = sid;

  const wantStream = !!body.stream;
  if (wantStream) payload.stream = true;
  try {
    const upstream = await fetch(p.base + '/chat/completions', {
      method: 'POST',
      headers: { ...HTTP_HEADERS, Authorization: 'Bearer ' + p.key },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
    });
    if (wantStream && upstream.ok && upstream.body) {
      await streamUpstream(upstream, res);
      return;
    }
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502)
        .json({ error: { message: String((data && data.error && data.error.message) || 'napaka pri ponudniku').slice(0, 300), upstream: upstream.status, provider } });
    }
    const out = sanitizePayload(data);
    out._provider = provider;
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: { message: 'Povezava s ponudnikom ni uspela: ' + String(e).slice(0, 200), provider } });
  }
};

module.exports.config = { supportsResponseStreaming: true };
