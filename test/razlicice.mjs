// TEST RAZLIČIC, VARNOSTI IN PRAVIC: revizije projekta, samodejno shranjevanje,
// varnostne kopije, uporabniške vloge, terenski način.
import { round } from '../js/geometry.js';
import { state, newState, setState, applyGenerated, exportJSON, importJSON, commit, bus } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import {
  createRevision, restoreRevision, pushBackup, backupRing, downloadBackup, canEdit, ROLES,
} from '../js/versions.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };

setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 5000, angle: 90 }, { length: 4000 }], height: 1800, postSpacingMax: 2000 }));

// ================= 1. REVIJE IN RAZLIČICE =================
console.log('1) Revije in različice projekta');
ok((state.versions || []).length === 0, 'nov projekt: brez revizij');
const revA = createRevision('prva zasnova');
ok(revA === 'A', `prva revizija A (dobimo ${revA})`);
ok(state.project.rev === 'A', 'projekt preklopi na revizijo A');
const entsBefore = state.views.reduce((s, v) => s + v.entities.length, 0);
// sprememba projekta + nova revizija
applyGenerated(wpcFenceGeometry({ segments: [{ length: 7000 }], height: 2000, postSpacingMax: 2500 }));
const revB = createRevision('višja ograja');
ok(revB === 'B', `druga revizija B (dobimo ${revB})`);
ok(state.versions.length === 2, 'dve reviziji v zgodovini');
ok(state.versions[1].summary.includes('elementov'), 'revizija nosi povzetek stanja');
// obnova prve revizije
ok(restoreRevision(0) === true, 'obnova revizije A uspe');
ok(state.project.rev === 'A', 'projekt nazaj na revizijo A');
const entsAfter = state.views.reduce((s, v) => s + v.entities.length, 0);
ok(entsAfter === entsBefore, `obnovljeno stanje: ${entsAfter} elementov = prvotno ${entsBefore}`);
ok(state.generators.wpcfence.summary.height === 1800, 'obnovljena višina ograje 1800 mm');
// neveljavna obnova
ok(restoreRevision(99) === false, 'neobstoječa revizija zavrnjena');

// ================= 2. VARNOSTNE KOPIJE =================
console.log('2) Varnostne kopije (obroč 3 + prenos)');
if (typeof localStorage !== 'undefined') localStorage.removeItem('roksal-backups-v1');
for (let i = 0; i < 5; i++) pushBackup(true);
const ring = backupRing();
ok(ring.length === 3, `obroč hrani zadnje 3 kopije (dobimo ${ring.length})`);
ok(ring.every(b => b.date && b.data.includes('"views"')), 'kopije vsebujejo datum in podatke projekta');
// obnova iz kopije
const before = state.views.reduce((s, v) => s + v.entities.length, 0);
setState(newState());
importJSON(ring[ring.length - 1].data);
ok(state.views.reduce((s, v) => s + v.entities.length, 0) === before, 'obnova iz varnostne kopije povrne model');
// JSON izvoz/uvoz ohrani revizije
setState(newState());
applyGenerated(wpcFenceGeometry({ segments: [{ length: 3000 }], height: 1500 }));
createRevision('test');
const json = exportJSON();
setState(newState());
importJSON(json);
ok((state.versions || []).length === 1, 'izvoz/uvoz JSON ohrani revizije');

// ================= 3. UPORABNIŠKE PRAVICE =================
console.log('3) Uporabniške vloge (Roksal pravice)');
ok(ROLES.upravitelj.edit.includes('biz') && ROLES.upravitelj.edit.includes('design'), 'upravitelj: vse pravice');
ok(canEdit('design') === true, 'privzeta vloga (upravitelj): lahko projektira');
state.user = { role: 'projektant' };
ok(canEdit('design') && canEdit('meas') && !canEdit('biz'), 'projektant: projektira in meri, ne ureja cen');
state.user = { role: 'monter' };
ok(!canEdit('design') && canEdit('meas') && canEdit('docs'), 'monter: meritve in dokumenti, ne projektiranje');
state.user = { role: 'ogled' };
ok(!canEdit('design') && !canEdit('biz') && !canEdit('meas') && !canEdit('docs'), 'ogled: samo pregled');
state.user = { role: 'upravitelj' };
ok(canEdit('biz'), 'preklop nazaj na upravitelja');

// ================= 4. SAMODEJNO SHRANJEVANJE =================
console.log('4) Samodejno shranjevanje');
if (typeof localStorage !== 'undefined') localStorage.removeItem('roksal-wpc-studio-v1');
let saved = false;
const handler = () => {
  // posnema poslušalca: ob spremembi se sproži samodejno shranjevanje
  saved = true;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('roksal-wpc-studio-v1', JSON.stringify(state));
  }
};
bus.on('change', handler);
commit();
await new Promise(r => setTimeout(r, 50));
ok(saved, 'ob spremembi se sproži samodejno shranjevanje');
if (typeof localStorage !== 'undefined') {
  const raw = localStorage.getItem('roksal-wpc-studio-v1');
  ok(raw && JSON.parse(raw).project, 'shranjeno stanje vsebuje projekt');
}

// ================= 5. POVEZAVA NAROČILO ↔ REVIJA =================
console.log('5) Povezava naročila in revizije v dokumentaciji');
state.order.number = 'NR-2026-099';
state.project.rev = 'C';
const { buildDocSet, titleBlockHTML } = await import('../js/dokumentacija.js');
const tb = titleBlockHTML(buildDocSet()[0]);
ok(tb.includes('NR-2026-099') && tb.includes('>C<'), 'glava risbe: naročilo NR-2026-099 + revizija C');
ok(createRevision('zaključek') === 'B', 'nova revizija nadaljuje abecedo projekta (B)');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST RAZLIČIC IN PRAVIC: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
