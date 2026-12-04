// Vercel serverless funkcija: agregirani seznami modelov obeh ponudnikov.
const PROVIDERS = {
  kado: { base: 'https://api.kado.so/v1', key: process.env.KADO_API_KEY || '', fallback: ['kado', 'kado-overflow'] },
  crow: { base: 'https://crowllm.com/v1', key: process.env.CROW_API_KEY || '', fallback: ['nemotron-3.5-super-vl:free'] },
};
const HTTP_HEADERS = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) RoksalWPCStudio/1.0' };
let cache = {};

async function fetchModels(name) {
  const p = PROVIDERS[name];
  const now = Date.now();
  if (cache[name] && now - cache[name].t < 300000) return cache[name].ids;
  let ids = [];
  if (p.key) {
    try {
      const resp = await fetch(p.base + '/models', { headers: { ...HTTP_HEADERS, Authorization: 'Bearer ' + p.key } });
      const data = await resp.json();
      ids = (data.data || []).map((m) => m.id).filter(Boolean);
    } catch (e) { ids = []; }
  }
  cache[name] = { t: now, ids: ids.length ? ids : p.fallback };
  return cache[name].ids;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=300');
  const [kado, crow] = await Promise.all([fetchModels('kado'), fetchModels('crow')]);
  res.status(200).json({ kado, crow });
};
