// Preskus faze 3: glava načrta, most mer → osnutek gradnika, revizija pripravljenosti,
// CSV zaščita pred injekcijo formul, UI/RBAC pogodba in varnostno zaklepanje server.cjs.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import {
  extractTitleBlockMeta,
  auditBlueprintReadiness,
  csvSafeCell,
  formatBlueprintAuditCsv,
  suggestGeneratorFromMeasurements,
} from '../js/blueprint.js';

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ✓', msg); }
  else { failed++; console.error('  ✗', msg); }
}

console.log('A) Branje glave načrta (SI/DE/EN/HR)');
const tbSi = extractTitleBlockMeta([
  { str: 'Projekt: WPC ograja Kranj – Novak' },
  { str: 'List: A-102' },
  { str: 'Rev.: B' },
  { str: 'Merilo: M 1:50' },
  { str: 'Datum: 23.12.2026' },
  { str: 'Projektant: Studio K' },
]);
ok(tbSi.projectName === 'WPC ograja Kranj – Novak', 'izvleče ime projekta (SI)');
ok(tbSi.sheet === 'A-102' && tbSi.revision === 'B' && tbSi.date === '23.12.2026', 'izvleče list, revizijo in datum');
ok(tbSi.scaleDenom === 50 && tbSi.author === 'Studio K', 'izvleče merilo 1:50 in projektanta');

const tbDe = extractTitleBlockMeta([
  { str: 'Bauvorhaben' },
  { str: 'Terrasse Süd' },
  { str: 'Maßstab 1:25' },
  { str: 'Sheet: S-03' },
  { str: '2026-12-20' },
]);
ok(tbDe.projectName === 'Terrasse Süd' && tbDe.sheet === 'S-03' && tbDe.date === '2026-12-20', 'izvleče večvrstično glavo DE/EN');

const tbEmpty = extractTitleBlockMeta([{ str: 'naključno besedilo brez oznak' }]);
ok(tbEmpty.projectName === null && tbEmpty.scale === null && tbEmpty.date === null, 'ne izmisli podatkov glave pri praznem načrtu');

console.log('B) Revizija pripravljenosti in CSV zaščita pred injekcijo formul');
const mix = [
  { id: 'm1', name: 'Dolžina terase', type: 'dolzina', value: 6.0, unit: 'm', source: 'manual', confidence: 'measured' },
  { id: 'm2', name: 'Širina terase', type: 'sirina', value: 4.0, unit: 'm', source: 'pdf', confidence: 'plan_read', meta: { page: 1, filename: 't.pdf' } },
  { id: 'm3', name: 'Naklon', type: 'naklon', value: 2.5, unit: '%', source: 'pdf', confidence: 'estimated' },
  { id: 'm4', name: '=CMD|calc', type: 'dolzina', value: 1200, unit: 'mm', source: 'pdf', confidence: 'plan_calibrated' },
];
const audPending = auditBlueprintReadiness(mix, [{ ignored: false, crossCheck: 'conflict' }]);
ok(audPending.total === 4 && audPending.measured === 1 && audPending.planRead === 1 && audPending.planCalibrated === 1 && audPending.estimated === 1, 'točno prešteje vse 4 stopnje zanesljivosti');
ok(audPending.conflicts === 1 && audPending.readyForCut === false, 'blokira readyForCut ob nepotrjenih merah ali konfliktu');

const audOk = auditBlueprintReadiness([
  { id: 'm1', name: 'Dolžina', type: 'dolzina', value: 6000, unit: 'mm', source: 'laser', confidence: 'measured' },
], []);
ok(audOk.readyForCut === true && audOk.pendingCount === 0, 'readyForCut=true samo ko so vse mere terensko potrjene brez konfliktov');
ok(auditBlueprintReadiness([], []).readyForCut === false, 'prazen seznam mer ni pripravljen za razrez');

ok(csvSafeCell('=SUM(A1:A2)') === "'=SUM(A1:A2)", 'csvSafeCell prepreči CSV injekcijo z "="');
ok(csvSafeCell('+123') === "'+123" && csvSafeCell('@cmd') === "'@cmd", 'csvSafeCell prepreči "+" in "@" formule');
const csv = formatBlueprintAuditCsv(audPending);
ok(csv.includes("'=CMD|calc") && csv.includes('DA – izmeriti na terenu') && csv.includes(';'), 'revizijski CSV vsebuje zaščitene celice in SI podpičje');

console.log('C) Most mer → osnutek gradnika (prioriteta zanesljivosti, 4 moduli)');
const fenceDraft = suggestGeneratorFromMeasurements([
  { id: 'ai1', name: 'Ograja dolžina', type: 'dolzina', value: 9000, unit: 'mm', confidence: 'estimated' },
  { id: 'm1', name: 'Ograja dolžina', type: 'dolzina', value: 8.0, unit: 'm', confidence: 'measured' },
  { id: 'p1', name: 'Ograja višina', type: 'visina', value: 180, unit: 'cm', confidence: 'plan_read' },
  { id: 'p2', name: 'Vrata širina', type: 'sirina', value: 1000, unit: 'mm', confidence: 'plan_calibrated' },
  { id: 'p3', name: 'Naklon', type: 'naklon', value: 2, unit: '%', confidence: 'plan_read' },
]);
ok(fenceDraft.module === 'wpcfence', 'samodejno prepozna modul wpcfence');
ok(fenceDraft.params.segments?.[0]?.length === 8000, 'terenska meritev (8000 mm) povozi AI oceno (9000 mm)');
ok(fenceDraft.params.height === 1800 && fenceDraft.params.gates?.[0]?.width === 1000, 'pravilno preslika višino in vrata v mm');
ok(fenceDraft.hasNonField === true && fenceDraft.warnings.some((w) => /terenu/i.test(w)), 'opozori na nepotrjene mere iz načrta');

const deckDraft = suggestGeneratorFromMeasurements([
  { id: 'd1', name: 'Terasa dolžina', type: 'dolzina', value: 6.0, unit: 'm', confidence: 'measured' },
  { id: 'd2', name: 'Terasa širina', type: 'sirina', value: 4.0, unit: 'm', confidence: 'measured' },
  { id: 'd3', name: 'Naklon terase', type: 'naklon', value: 2.5, unit: '%', confidence: 'measured' },
]);
ok(deckDraft.module === 'deck' && deckDraft.params.length === 6000 && deckDraft.params.width === 4000 && deckDraft.params.slopePct === 2.5 && !deckDraft.hasNonField, 'terasa: točna preslikava brez opozoril o nepotrjenih merah');

const stairsDraft = suggestGeneratorFromMeasurements([
  { id: 's1', name: 'Skupna višina stopnic', type: 'visina', value: 2800, unit: 'mm', confidence: 'plan_read' },
  { id: 's2', name: 'Širina stopnic', type: 'sirina', value: 1200, unit: 'mm', confidence: 'plan_read' },
]);
ok(stairsDraft.module === 'stairs' && stairsDraft.params.totalHeight === 2800 && stairsDraft.params.width === 1200, 'stopnice: preslikava skupne višine in širine');

const facadeDraft = suggestGeneratorFromMeasurements([
  { id: 'f1', name: 'Fasada dolžina', type: 'dolzina', value: 8000, unit: 'mm', confidence: 'plan_read' },
  { id: 'f2', name: 'Fasada višina', type: 'visina', value: 99000, unit: 'mm', confidence: 'estimated' },
], { module: 'facade' });
ok(facadeDraft.module === 'facade' && facadeDraft.params.length === 8000 && facadeDraft.missing.includes('Višina fasade'), 'fasada: zavrne vrednost izven varnega razpona (99 m > 30 m) v missing[]');

console.log('D) UI pogodba (faza 3) in RBAC');
const html = fs.readFileSync('index.html', 'utf8');
const pdfTabMatch = html.match(/<div class="msub-page" data-m="pdf">([\s\S]*?)<!-- Fotografija -->/);
ok(!!pdfTabMatch && pdfTabMatch[1].includes('id="bp-bridge-box"') && pdfTabMatch[1].includes('id="bp-bridge-apply"') && pdfTabMatch[1].includes('id="bp-audit-csv"'), 'index.html vsebuje panel osnutka gradnika in revizijski izvoz');
const primaryBtns = (pdfTabMatch?.[1].match(/btn primary/g) || []).length;
ok(primaryBtns <= 1, `podpanel PDF načrt še vedno ohranja ≤ 1 .btn.primary (${primaryBtns})`);
const versionsSrc = fs.readFileSync('js/versions.js', 'utf8');
ok(versionsSrc.includes('#bp-bridge-apply'), 'MEAS_BTS ščiti #bp-bridge-apply pred vlogo ogled');

console.log('E) Varnostno zaklepanje statičnih poti v server.cjs (path traversal + allowlist)');
const port = 8897;
const srv = spawn(process.execPath, ['server.cjs'], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
  stdio: 'ignore',
});
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/ai/health`);
      if (r.ok) { ready = true; break; }
    } catch (e) { /* čaka */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  ok(ready, 'server.cjs se zažene za varnostni preizkus');
  const httpGetRaw = async (rawPath) => {
    const net = await import('node:net');
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
        sock.write(`GET ${rawPath} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
      });
      let data = '';
      sock.on('data', (d) => { data += d.toString(); if (data.length > 200) sock.destroy(); });
      sock.on('close', () => {
        const m = data.match(/^HTTP\/1\.[01]\s+(\d{3})/);
        resolve(m ? Number(m[1]) : 0);
      });
      sock.on('error', () => resolve(0));
    });
  };
  ok(await httpGetRaw('/js/pdfjs/%2e%2e/%2e%2e/package.json') === 404, 'blokira %2e%2e kodirano potovanje (404)');
  ok(await httpGetRaw('/js/pdfjs/..%2F..%2Fserver.cjs') === 404, 'blokira ..%2F potovanje (404)');
  ok(await httpGetRaw('/package.json') === 404, 'blokira neposreden dostop do /package.json (404)');
  ok(await httpGetRaw('/server.cjs') === 404, 'blokira neposreden dostop do /server.cjs (404)');
  ok(await httpGetRaw('/api/access.js') === 404, 'blokira dostop do izvorne /api/access.js (404)');
  ok(await httpGetRaw('/js/pdfjs/pdf.min.mjs%00.png') === 404, 'blokira null byte %00 (404)');
  ok(await httpGetRaw('/index.html') === 200, 'dovoli javni /index.html (200)');
  ok(await httpGetRaw('/js/pdfjs/pdf.min.mjs') === 200, 'dovoli /js/pdfjs/pdf.min.mjs (200)');
  ok(await httpGetRaw('/docs/icons/icon-192.png') === 200, 'dovoli /docs/icons/icon-192.png (200)');
} finally {
  srv.kill('SIGTERM');
}

console.log(failed ? `\nNAPAKE: ${failed} / ${passed + failed} kontrol` : `\nBLUEPRINT FAZA 3: vseh ${passed} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
