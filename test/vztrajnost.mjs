// TEST VZTRAJNOSTI: vitko shranjevanje (models regenerabilni), obnova po nalaganju,
// obvestilo ob polnem pomnilniku brskalnika. localStorage je v testu simuliran.
const store = new Map();
let quotaFull = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (quotaFull) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    store.set(k, String(v));
  },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

import { state, newState, setState, applyGenerated, saveLocal, loadLocal, restoreModels, importJSON, exportJSON, bus } from '../js/state.js';
import { buildDemo } from '../js/deck.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ================= 1. vitko shranjevanje =================
console.log('1) Vitko shranjevanje: regenerabilni models izpuščeni, podatki ohranjeni');
setState(newState());
buildDemo();
saveLocal();
await sleep(550); // debounce 400 ms
const raw = store.get('roksal-wpc-studio-v1');
ok(!!raw, 'shranjeno stanje obstaja');
const saved = JSON.parse(raw);
ok(Object.keys(saved.models || {}).length === 0, 'vitko: regenerabilni models izpuščeni iz zapisa');
ok((saved.views || []).length > 0 && saved.views.some(v => (v.entities || []).length > 0), 'vitko: risbe (views) ohranjene');
ok(saved.generators && ['wpcfence', 'deck', 'stairs', 'facade'].every(k => saved.generators[k] && saved.generators[k].params), 'vitko: parametri vseh 4 modulov ohranjeni');
const slimKB = (raw.length / 1024).toFixed(0);
ok(raw.length < 400 * 1024, `vitko: zapis ${slimKB} KB < 400 KB (brez modelov)`);

// ================= 2. obnova po nalaganju =================
console.log('2) Obnova: loadLocal + restoreModels povrne 3D modele iz parametrov');
setState(newState()); // pogojno "osveži" – models prazni
const loaded = loadLocal();
ok(loaded === true, 'loadLocal: stanje naloženo');
await restoreModels();
for (const k of ['wpcfence', 'deck', 'stairs', 'facade']) {
  ok(state.models && state.models[k] && state.models[k].elements.length > 0, `obnova: model ${k} povrnjen iz parametrov`);
}
// povrnjeni modeli so enaki izvirnim (en vir resnice) – preverimo števce
ok(state.generators.deck.summary.boardPieces === state.models.deck.elements.filter(e => e.role === 'board').length, 'obnova: števci desk usklajeni (povzetek = model)');
ok(state.generators.facade.summary.anchorQty === state.models.facade.elements.filter(e => e.role === 'anchor').length, 'obnova: števci sidrer usklajeni');

// ================= 3. uvoz vitkega JSON =================
console.log('3) Uvoz: vitki JSON (brez modelov) se dopolni z modeli');
const slimJSON = JSON.stringify(JSON.parse(exportJSON()));
const slimObj = JSON.parse(slimJSON);
slimObj.models = {};
importJSON(JSON.stringify(slimObj));
await restoreModels();
ok(state.models && state.models.deck && state.models.deck.elements.length > 0, 'uvoz: modeli obnovljeni po uvozu vitkega zapisa');

// ================= 4. modeli brez parametrov se NE izpustijo =================
console.log('4) Varnost: model brez parametrov ostane v zapisu (brez izgube podatkov)');
setState(newState());
const orphan = { genKey: 'deck', kind: 'deck', name: 'Terasa (ročno)', views: {}, components: [], assembly: [], model: [{ id: 'e1', name: 'Deska', role: 'board', pos: { x: 0, y: 0, z: 0 } }] };
applyGenerated(orphan); // gen.params = null
saveLocal();
await sleep(550);
const saved2 = JSON.parse(store.get('roksal-wpc-studio-v1'));
ok(saved2.models && saved2.models.deck && saved2.models.deck.elements.length === 1, 'varnost: model brez parametrov ostane shranjen');

// ================= 5. poln pomnilnik: jasno obvestilo (na koncu – enkratno) =================
console.log('5) Poln pomnilnik: dogodek storage-full se sproži enkrat');
let fullEvents = 0;
bus.on('storage-full', () => { fullEvents++; });
quotaFull = true;
saveLocal();
saveLocal();
await sleep(550);
ok(fullEvents === 1, `poln pomnilnik: en obvestilni dogodek (dobil ${fullEvents})`);
ok((state.views || []).length > 0, 'poln pomnilnik: delo ostane v tekoči seji (state nedotaknjen)');

// ================= 6. Varnostne kopije (IndexedDB + localStorage rezerva) =================
console.log('6) Varnostne kopije: ustvari, naštej, obnovi, rotacija');
{
  quotaFull = false; // prejšnji test kvote ne sme onemogočiti shranjevanja rezerv
  const B = await import('../js/backup.js');
  setState(newState());
  state.project.name = 'IZVIRNI PROJEKT';
  const rec = await B.saveBackup('ročno');
  ok(rec && rec.ts && rec.data.includes('IZVIRNI PROJEKT'), 'kopija: ustvarjena z vsebino projekta');
  const all = await B.listBackups();
  ok(all.length >= 1 && all[0].ts >= rec.ts, 'kopija: naštetih vsaj ena (najnovejša prva)');
  // obnova povrne prejšnje stanje
  state.project.name = 'SPREMENJENO';
  const okR = await B.restoreBackup(rec.ts);
  ok(okR === true && state.project.name === 'IZVIRNI PROJEKT', 'obnova: ime projekta povrnjeno');
  // pred obnovjo je shranjena kopija trenutnega stanja
  const all2 = await B.listBackups();
  ok(all2.length >= 2, 'obnova: stanje pred obnovjo shranjeno kot kopija');
  // rotacija: največ 5 kopij
  for (let i = 0; i < 7; i++) await B.saveBackup('test ' + i);
  const all3 = await B.listBackups();
  ok(all3.length <= 5, `rotacija: največ 5 kopij (imamo ${all3.length})`);
  ok(typeof B.backupOnQuotaFailure === 'function' && typeof B.initBackup === 'function', 'kopiji: zanka ob kvoti + periodično shranjevanje');
}

// ================= 7. IndexedDB primarna shramba (odpornost na kvoto) =================
console.log('7) IndexedDB primarno: shranjevanje preživi polno kvoto localStorage');
{
  // minimalni IndexedDB stub (node ga nima)
  const idbData = new Map();
  globalThis.indexedDB = {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          transaction() {
            const tx = {
              objectStore: () => ({
                put: (rec) => { idbData.set(rec.k, rec.v); },
                get: (k) => {
                  const r = {};
                  queueMicrotask(() => { r.result = idbData.has(k) ? { k, v: idbData.get(k) } : null; r.onsuccess && r.onsuccess(); });
                  return r;
                },
                delete: (k) => { idbData.delete(k); },
                getAll: () => {
                  const r = {};
                  queueMicrotask(() => { r.result = [...idbData.entries()].map(([k, v]) => ({ k, v })); r.onsuccess && r.onsuccess(); });
                  return r;
                },
              }),
            };
            queueMicrotask(() => tx.oncomplete && tx.oncomplete());
            return tx;
          },
        };
        req.onupgradeneeded && req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      });
      return req;
    },
  };
  quotaFull = true; // localStorage zapis ZAVRNJEN (kvota polna)
  setState(newState());
  state.project.name = 'IDB PROJEKT';
  saveLocal();
  await sleep(550);
  const key = 'roksal-wpc-studio-v1';
  ok(idbData.has(key) && String(idbData.get(key)).includes('IDB PROJEKT'), 'IDB primarno: stanje shranjeno tudi ob polni kvoti localStorage');
  // obnova: localStorage prazen (star zapis izbrisan) → asinhrona vrnitev iz IndexedDB
  store.delete(key);
  setState(newState());
  const applied = loadLocal();
  ok(applied === false, 'obnova: brez localStorage vrne false (asinhrono nato obnovi)');
  await sleep(150);
  ok(state.project.name === 'IDB PROJEKT', 'obnova: stanje povrnjeno iz IndexedDB');
  quotaFull = false;
}

// ================= 8. Novejši zapis zmaga (star LS ne povozi čistega IDB) =================
console.log('8) Novejši zapis zmaga: čist projekt iz IndexedDB povozi star localStorage');
{
  const key = 'roksal-wpc-studio-v1';
  const oldDirty = newState(); oldDirty.project.name = 'STAR DEMO PROJEKT';
  store.set(key, JSON.stringify(oldDirty)); // brez časovnega žiga (star zapis)
  const clean = newState(); clean.project.name = 'ČIST PROJEKT POV-8737C236';
  clean._savedAt = Date.now() + 10000;
  // idbData iz razdelka 7 ni v dosegu; zapišemo prek saveLocal v IDB in LS nato povozimo s starim.
  setState(newState()); state.project.name = 'ČIST PROJEKT POV-8737C236';
  quotaFull = false; saveLocal(); await sleep(550);
  store.set(key, JSON.stringify(oldDirty)); // LS obdrži star umazan projekt (kvota)
  setState(newState());
  loadLocal();
  await sleep(200);
  ok(state.project.name === 'ČIST PROJEKT POV-8737C236',
    `novejši čist projekt iz IndexedDB povozi star localStorage (dobil: ${state.project.name})`);
  // Ob polni kvoti se zastarel LS zapis odstrani, da ne povozi novejšega.
  quotaFull = true;
  state.project.name = 'NOV ČIST PROJEKT';
  saveLocal(); await sleep(550);
  ok(!store.has(key), 'polna kvota: zastarel localStorage zapis odstranjen');
  quotaFull = false;
}

console.log(failed ? `NAPAKE: ${failed} / ${checks}` : `TEST VZTRAJNOSTI: vseh ${checks} kontrol uspešnih (shranjevanje + kopije + IndexedDB)`);
process.exit(failed ? 1 : 0);
