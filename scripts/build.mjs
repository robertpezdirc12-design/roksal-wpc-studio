// Prenosljiv build (Windows + Linux/macOS): prej je skripta uporabljala `rm -rf` in `cp -r`,
// ki na Windows padeta. Zdaj vse opravi Node + esbuild JS API (brez .cmd shimov).
//
// Pomembno: `cpSync` v ciljno mapo samo doda datoteke, nikoli ne pobriše obstoječih.
// Ker so imena chunkov vsebinsko hashirana (`chunk-[hash]`), se ob vsakem buildu
// spremenijo — brez predhodnega brisanja so v `public/` ostajale stare generacije
// (nabralo se je 336 chunkov namesto 66). Zato je `public/` tu v celoti generiran:
// počistimo ga in sestavimo na novo.
import { rmSync, mkdirSync, cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const p = (...s) => join(root, ...s);

// Izprazni cilj in prekopiraj izvor (deterministično, brez sirot).
function syncDir(from, to) {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

// Velikost mape za izpis na koncu builda (v bajtih).
function dirSize(dir) {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(full) : statSync(full).size;
  }
  return total;
}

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

// public/ je v celoti rezultat builda (v .gitignore), zato ga sestavimo od nič.
rmSync(p('public'), { recursive: true, force: true });
mkdirSync(p('public'), { recursive: true });

// Oddajo se samo app.bundle.js in chunkovi, ki jih ta nalaga.
// Izvorni moduli iz js/ se NE kopirajo: index.html nalaga izključno /js/app.bundle.js
// in v kodi ni nobenega sklica na posamezen modul. Doslej se je tako prenasalo
// 60 izvornih datotek (1,6 MB), ki jih brskalnik nikoli ne zahteva.
mkdirSync(p('public/js'), { recursive: true });
cpSync(p('js/app.bundle.js'), p('public/js/app.bundle.js'));
cpSync(p('js/chunks'), p('public/js/chunks'), { recursive: true });

// PDF.js (Apache-2.0): kopira se ločeno od app.bundle.js in sw.js SHELL,
// da se naloži izključno na zahtevo ob odpiranju PDF-načrta.
const pdfjsSrc = p('node_modules/pdfjs-dist');
if (existsSync(p('node_modules/pdfjs-dist/build/pdf.min.mjs'))) {
  const pdfjsDst = p('public/js/pdfjs');
  mkdirSync(pdfjsDst, { recursive: true });
  cpSync(join(pdfjsSrc, 'build/pdf.min.mjs'), join(pdfjsDst, 'pdf.min.mjs'));
  cpSync(join(pdfjsSrc, 'build/pdf.worker.min.mjs'), join(pdfjsDst, 'pdf.worker.min.mjs'));
  if (existsSync(join(pdfjsSrc, 'LICENSE'))) cpSync(join(pdfjsSrc, 'LICENSE'), join(pdfjsDst, 'LICENSE'));
  if (existsSync(join(pdfjsSrc, 'standard_fonts'))) {
    cpSync(join(pdfjsSrc, 'standard_fonts'), join(pdfjsDst, 'standard_fonts'), { recursive: true });
  }
}

syncDir(p('css'), p('public/css'));

mkdirSync(p('public/docs'), { recursive: true });
for (const dir of ['icons', 'photos', 'help']) {
  if (existsSync(p('docs', dir))) cpSync(p('docs', dir), p('public/docs', dir), { recursive: true });
}
for (const file of ['index.html', 'manifest.webmanifest', 'sw.js', 'robots.txt', 'sitemap.xml']) {
  if (existsSync(p(file))) cpSync(p(file), p('public', file));
}

const sizeKb = Math.round(dirSize(p('public')) / 1024);
const chunks = readdirSync(p('js/chunks')).length;
console.log(`Build končan: public/ osvežen (${chunks} chunkov, ${sizeKb} KB skupaj).`);
