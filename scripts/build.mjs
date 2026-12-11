// Prenosljiv build (Windows + Linux/macOS): prej je skripta uporabljala `rm -rf` in `cp -r`,
// ki na Windows padeta. Zdaj vse opravi Node + esbuild JS API (brez .cmd shimov).
import { rmSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const p = (...s) => join(root, ...s);

rmSync(p('js/chunks'), { recursive: true, force: true });

await build({
  entryPoints: [p('js/entry.js')],
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  charset: 'utf8',
  outdir: p('js'),
  entryNames: 'app.bundle',
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'info',
});

mkdirSync(p('public/docs'), { recursive: true });
cpSync(p('css'), p('public/css'), { recursive: true });
cpSync(p('js'), p('public/js'), { recursive: true });
for (const dir of ['icons', 'photos', 'help']) {
  if (existsSync(p('docs', dir))) cpSync(p('docs', dir), p('public/docs', dir), { recursive: true });
}
for (const file of ['index.html', 'manifest.webmanifest', 'sw.js', 'robots.txt', 'sitemap.xml']) {
  if (existsSync(p(file))) cpSync(p(file), p('public', file));
}

console.log('Build končan: public/ je osvežen.');
