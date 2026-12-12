import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));

test('ROKSAL help system: manifest, articles, contextual ids, wiring', () => {
  // Manifest exists and is valid
  const manifest = JSON.parse(read('docs/help/sl/manifest.json'));
  assert.equal(manifest.language, 'sl');
  assert.ok(Array.isArray(manifest.categories) && manifest.categories.length >= 17, `expected all 17 required help categories, got ${manifest.categories.length}`);
  assert.ok(Array.isArray(manifest.articles) && manifest.articles.length >= 10);

  const ids = new Set();
  for (const a of manifest.articles) {
    assert.ok(a.id, 'article id missing');
    assert.ok(!ids.has(a.id), `duplicate article id ${a.id}`);
    ids.add(a.id);
    assert.ok(a.title, `missing title ${a.id}`);
    assert.ok(a.summary, `missing summary ${a.id}`);
    assert.ok(a.category, `missing category ${a.id}`);
    assert.ok(manifest.categories.find(c => c.id === a.category), `unknown category ${a.category} for ${a.id}`);
    assert.ok(['available','planned','changed'].includes(a.status), `bad status ${a.status} for ${a.id}`);
    const articlePath = `docs/help/sl/articles/${a.id}.json`;
    assert.ok(exists(articlePath), `missing article file ${articlePath}`);
    const art = JSON.parse(read(articlePath));
    assert.equal(art.id, a.id);
    assert.equal(art.title, a.title);
    assert.ok(Array.isArray(art.sections) && art.sections.length > 0, `no sections ${a.id}`);
    // no invented-feature claims: status available only (we keep this as policy marker)
    assert.equal(art.status, 'available');
  }

  // Media referenced by articles exists
  for (const file of fs.readdirSync(path.join(root, 'docs/help/sl/articles'))) {
    const art = JSON.parse(read(`docs/help/sl/articles/${file}`));
    for (const sec of (art.sections || [])) {
      if (sec.image) {
        const imgPath = sec.image.replace(/^\//, '');
        assert.ok(exists(imgPath) || exists(path.join('public', imgPath)), `missing image ${sec.image} in ${file}`);
      }
    }
    for (const rel of (art.related || [])) {
      assert.ok(ids.has(rel), `related id ${rel} missing in ${file}`);
    }
  }

  // Key media exist
  for (const img of ['docs/help/sl/media/merjenje-visina.svg','docs/help/sl/media/razmik-stebrov.svg','docs/help/sl/media/pritrditev.svg','docs/help/sl/media/mera-notranja-zunanja.svg','docs/help/sl/media/pritrditev-tla-stran.svg','docs/help/sl/media/oblika-lu.svg','docs/help/sl/media/kot-stopinje.svg','docs/help/sl/media/naklon-raven.svg','docs/help/sl/media/vrata-odprtina.svg']) {
    assert.ok(exists(img), `missing ${img}`);
  }

  // Contextual help ids in source resolve to manifest
  const sourceFiles = ['index.html','js/portals.js','js/pisarna.js','js/main.js','js/entry.js'];
  const used = new Set();
  const re = /data-help-id="([^"]+)"/g;
  for (const sf of sourceFiles) {
    if (!exists(sf)) continue;
    const txt = read(sf);
    let m;
    while ((m = re.exec(txt))) used.add(m[1]);
  }
  assert.ok(used.size >= 18, `expected >=18 contextual help ids, got ${used.size}: ${[...used].join(',')}`);
  for (const id of used) {
    assert.ok(ids.has(id), `data-help-id "${id}" does not exist in manifest`);
  }
  // Key contexts must remain covered (regression guard)
  for (const required of [
    'measure-basics','measure-height-slope','config-fence','config-terrace','config-stairs-facade',
    'drawing-2d-3d','output-pdf-share','output-bom-cut','portals-overview','portals-office','portals-installer',
    'settings-language-units','trouble-preview'
  ]) {
    assert.ok(used.has(required), `missing required contextual help coverage for ${required}`);
  }

  // Wiring exists
  const index = read('index.html');
  assert.match(index, /id="modal-help"/);
  assert.match(index, /id="help-search"/);
  assert.match(index, /id="help-nav"/);
  assert.match(index, /id="help-list"/);
  assert.match(index, /id="help-detail"/);

  const main = read('js/main.js');
  assert.match(main, /openHelpCenter/);
  assert.match(main, /initHelp/);

  const entry = read('js/entry.js');
  assert.match(entry, /initHelp/);

  const help = read('js/help.js');
  assert.match(help, /loadManifest/);
  assert.match(help, /data-help-id/);
  assert.match(help, /openHelpCenter/);

  const sw = read('sw.js');
  assert.match(sw, /docs\/help\/sl\/manifest\.json/);
  assert.match(sw, /docs\/help\/sl\/tutorials\.json/);
  assert.match(sw, /roksal-wpc-v214/);
  // all help articles should be precached for offline
  for (const a of manifest.articles) {
    assert.match(sw, new RegExp(`docs/help/sl/articles/${a.id}\\.json`), `SW missing precache for ${a.id}`);
  }

  const build = read('scripts/build.mjs');
  assert.match(build, /'help'/);

  // Tutorials (H3)
  assert.ok(exists('docs/help/sl/tutorials.json'), 'missing tutorials.json');
  const tutorials = JSON.parse(read('docs/help/sl/tutorials.json'));
  assert.ok(Array.isArray(tutorials.tutorials) && tutorials.tutorials.length >= 3, 'expected >=3 tutorials');
  const tutIds = new Set();
  for (const t of tutorials.tutorials) {
    assert.ok(t.id, 'tutorial missing id');
    assert.ok(!tutIds.has(t.id), `duplicate tutorial ${t.id}`);
    tutIds.add(t.id);
    assert.ok(t.title && t.summary, `tutorial ${t.id} missing title/summary`);
    assert.ok(Array.isArray(t.steps) && t.steps.length >= 3, `tutorial ${t.id} needs >=3 steps`);
    for (const step of t.steps) {
      assert.ok(step.title && step.body, `tutorial ${t.id} step missing title/body`);
      assert.ok(step.selector, `tutorial ${t.id} step missing selector`);
    }
  }
  // First-fence walkthrough must point to real, statically rendered studio controls.
  const firstFence = tutorials.tutorials.find(t => t.id === 't-first-fence');
  assert.ok(firstFence, 'missing t-first-fence');
  const studioHtml = read('index.html');
  for (const selector of ['#wf-shape-presets', '#wf-segments', '#wf-height', '#wf-mount', '#wf-generate']) {
    assert.ok(studioHtml.includes(selector.slice(1)), `tutorial selector missing from studio HTML: ${selector}`);
  }
  for (const step of firstFence.steps) assert.ok(step.selector, `t-first-fence step ${step.id} missing selector`);

  const tutSrc = read('js/tutorials.js');
  assert.match(tutSrc, /startTutorial/);
  assert.match(tutSrc, /__ROKSAL_START_TUTORIAL__/);
  assert.match(tutSrc, /tutorials\.json/);
  const mainSrc = read('js/main.js');
  assert.match(mainSrc, /initTutorials/);
  const entrySrc = read('js/entry.js');
  assert.match(entrySrc, /initTutorials/);

  // Public build contains help (after build)
  assert.ok(exists('public/docs/help/sl/manifest.json'), 'public help manifest missing');
  assert.ok(exists('public/docs/help/sl/media/merjenje-visina.svg'), 'public help media missing');
  for (const img of ['mera-notranja-zunanja.svg','pritrditev-tla-stran.svg','oblika-lu.svg','kot-stopinje.svg','naklon-raven.svg','vrata-odprtina.svg']) {
    assert.ok(exists(`public/docs/help/sl/media/${img}`), `public help media ${img} missing`);
  }
  assert.ok(exists('public/docs/help/sl/tutorials.json'), 'public tutorials.json missing');

  // Help modal layout: wide box must beat .modal-box.wide (640px) and list items must not shrink
  const css = read('css/app.css');
  assert.match(css, /\.modal-box\.wide\.help-modal-box\{[^}]*width:min\(1180px,96vw\)/, 'help modal width must override .modal-box.wide');
  assert.match(css, /\.help-article-item\{[^}]*flex:0 0 auto/, 'help list items must not shrink (overlapping rows)');
  assert.match(css, /\.help-layout\{[^}]*min-width:0/, 'help layout must allow columns to shrink');
});
