#!/usr/bin/env node
// Lokalni razvojni in predogledni strežnik za Roksal WPC Studio.
// Brez podvajanja zaledne logike: vsi klici /api/* gredo neposredno skozi produkcijske Vercel funkcije v api/*.js.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = __dirname;

// Naloži .env in izbirne lokalne ključe server/*_key.txt (če še niso v okolju)
function loadLocalEnv() {
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const s = line.trim();
      if (!s || s.startsWith('#') || !s.includes('=')) continue;
      const idx = s.indexOf('=');
      const k = s.slice(0, idx).trim();
      const v = s.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (k && !(k in process.env)) process.env[k] = v;
    }
  }
  for (const [envKey, fileName] of [['KADO_API_KEY', 'kado_key.txt'], ['CROW_API_KEY', 'crow_key.txt']]) {
    if (!process.env[envKey]) {
      const fp = path.join(ROOT, 'server', fileName);
      if (fs.existsSync(fp)) {
        try { process.env[envKey] = fs.readFileSync(fp, 'utf8').trim(); } catch (e) { /* tiho */ }
      }
    }
  }
}
loadLocalEnv();

// Če sveženj js/app.bundle.js še ni zgrajen (ker ni več v gitu), ga samodejno zgradi ob zagonu
if (!fs.existsSync(path.join(ROOT, 'js', 'app.bundle.js'))) {
  try {
    execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
  } catch (e) {
    console.error('Opozorilo: samodejna gradnja svežnja ni uspela:', e && e.message);
  }
}

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '127.0.0.1';

const accessHandler = require('./api/access.js');
const storeHandler = require('./api/store.js');
const pdfaHandler = require('./api/pdfa.js');
const aiChatHandler = require('./api/ai/chat.js');
const aiModelsHandler = require('./api/ai/models.js').handler;
const aiHealthHandler = require('./api/ai/health.js');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
};

const _FRAME_ANCESTORS = process.env.E2B_SANDBOX ? '' : " frame-ancestors 'none';";
const SEC_HEADERS = {
  'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self'; object-src 'none';${_FRAME_ANCESTORS} base-uri 'self'; form-action 'self'`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function wrapVercelRes(res) {
  res.status = function status(code) {
    res.statusCode = code;
    return res;
  };
  res.json = function json(obj) {
    if (!res.headersSent) {
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
    }
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = function send(payload) {
    if (Buffer.isBuffer(payload) || typeof payload === 'string') {
      res.end(payload);
    } else {
      res.json(payload);
    }
    return res;
  };
  return res;
}

function readRawBody(req, maxBytes = 600000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload Too Large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function resolveApiHandler(pathname) {
  if (pathname === '/api/access' || pathname.startsWith('/api/access/')) return accessHandler;
  if (pathname === '/api/store' || pathname.startsWith('/api/store/')) return storeHandler;
  if (pathname === '/api/pdfa') return pdfaHandler;
  if (pathname === '/api/ai/chat' || pathname === '/api/kado/chat/completions') return aiChatHandler;
  if (pathname === '/api/ai/models') return aiModelsHandler;
  if (pathname === '/api/ai/health' || pathname === '/api/kado/health') return aiHealthHandler;
  return null;
}

const STATIC_ROOT_FILES = new Set([
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'robots.txt',
  'sitemap.xml',
  'favicon.ico',
]);
const STATIC_ROOT_DIRS = new Set(['css', 'js', 'docs', 'assets', 'icons']);

const server = http.createServer(async (req, res) => {
  try {
    const rawUrl = String(req.url || '/');
    const rawPathPart = rawUrl.split('?')[0];
    // Preden new URL() zloži ".." segmente, zavrni null bajte in kodirano/surovo potovanje po imenikih
    if (
      rawUrl.includes('\0') ||
      /%00/i.test(rawPathPart) ||
      /(^|\/|\\)(%2e){2}(\/|\\|$|%2f|%5c)/i.test(rawPathPart) ||
      /(^|\/|\\)\.\.(\/|\\|$)/.test(rawPathPart) ||
      rawPathPart.includes('\\')
    ) {
      res.statusCode = 404;
      return res.end('Not Found');
    }
    const parsed = new URL(rawUrl, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsed.pathname);
    if (pathname.includes('\0') || pathname.includes('\\')) {
      res.statusCode = 404;
      return res.end('Not Found');
    }

    const apiFn = resolveApiHandler(pathname);
    if (apiFn) {
      req.query = Object.fromEntries(parsed.searchParams.entries());
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
        try {
          req.body = await readRawBody(req, 1000000);
        } catch (err) {
          res.statusCode = err.statusCode || 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          return res.end(JSON.stringify({ error: 'telo zahteve preveliko ali neveljavno' }));
        }
      }
      wrapVercelRes(res);
      return await apiFn(req, res);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      return res.end('Method Not Allowed');
    }

    const cleanRoute = pathname.replace(/\/+$/, '') || '/';
    const isNoIndexRoute = cleanRoute === '/portal' || cleanRoute === '/osebje' || cleanRoute === '/monter' || cleanRoute.startsWith('/monter/') || cleanRoute === '/pisarna' || cleanRoute.startsWith('/pisarna/') || cleanRoute === '/stranka' || cleanRoute === '/ponudba' || cleanRoute.startsWith('/ponudba/');
    if (isNoIndexRoute) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    const SPA_ROUTES = new Set(['/', '/portal', '/osebje', '/monter', '/pisarna', '/stranka', '/izris', '/salon', '/ponudba', '/projekti', '/metodologija']);
    const isPonudbaSubroute = /^\/ponudba\/[A-Za-z0-9_.-]+$/.test(cleanRoute);
    const isIzrisSubroute = /^\/izris\/[A-Za-z0-9_-]+$/.test(cleanRoute);
    const isStaffSubroute = /^\/(pisarna|monter)\/[a-z0-9-]+$/.test(cleanRoute);
    const relPath = (SPA_ROUTES.has(cleanRoute) || isPonudbaSubroute || isIzrisSubroute || isStaffSubroute) ? 'index.html' : pathname.replace(/^\/+/, '');
    const segments = relPath.split('/');
    // Strogo dovoli samo javne statične datoteke/mape – nikoli api/, server/, package.json, test/, .env, .git
    const allowedStatic = (segments.length === 1 && STATIC_ROOT_FILES.has(segments[0]))
      || (segments.length >= 2 && STATIC_ROOT_DIRS.has(segments[0]));
    if (
      !allowedStatic ||
      segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))
    ) {
      res.statusCode = 404;
      return res.end('Not Found');
    }

    const isPdfjs = segments[0] === 'js' && segments[1] === 'pdfjs';
    const baseRoot = isPdfjs ? path.join(ROOT, 'public') : ROOT;
    const fullPath = path.resolve(baseRoot, relPath);
    if (!fullPath.startsWith(baseRoot + path.sep)) {
      res.statusCode = 403;
      return res.end('Forbidden');
    }

    let stat = null;
    try { stat = fs.statSync(fullPath); } catch (e) { stat = null; }
    let fileToServe = fullPath;
    if (stat && stat.isDirectory()) {
      const idxFile = path.join(fullPath, 'index.html');
      if (fs.existsSync(idxFile)) {
        fileToServe = idxFile;
        stat = fs.statSync(idxFile);
      } else {
        stat = null;
      }
    }
    if (!stat || !stat.isFile()) {
      res.statusCode = 404;
      return res.end('Not Found');
    }

    const ext = path.extname(fileToServe).toLowerCase();
    for (const [hk, hv] of Object.entries(SEC_HEADERS)) res.setHeader(hk, hv);
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('Content-Length', stat.size);
    if (req.method === 'HEAD') {
      res.statusCode = 200;
      return res.end();
    }
    fs.createReadStream(fileToServe).pipe(res);
  } catch (e) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify({ error: 'napaka strežnika' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Roksal WPC Studio strežnik teče na http://${HOST}:${PORT} (enoten zaledni pogon api/*.js)`);
});
