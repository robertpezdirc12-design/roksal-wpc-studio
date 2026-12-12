// TEST ROKSAL PISARNE: enoten sistem (naročilo → meritve → projekt → risbe → poslovni del),
// potrjeni rezultati se vračajo v Roksal, povezava naročila z revizijo risb.
import { round } from '../js/geometry.js';
import { state, newState, setState, hasProjectWork, applyGenerated, addMeasurement, profileById } from '../js/state.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { deckGeometry, buildDemo } from '../js/deck.js';
import { resetProjectForInquiry, shouldReuseWorkOrderId, slimWorkOrderState } from '../js/portals.js';
import { phaseStatus, computeOffer, computeProcurement, workOrderCustomerLocation, sortWorkOrdersForOffice } from '../js/pisarna.js';
import { titleBlockHTML, buildDocSet } from '../js/dokumentacija.js';
import { computeBOM } from '../js/output.js';

let failed = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.error('  ✗', m); failed++; } };
const near = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;

setState(newState());

// ================= 1. ENOTEN SISTEM: FAZE =================
console.log('1) Potek naročila (5 faz, samodejno zaznavanje)');
let phases = phaseStatus();
ok(phases.length === 5, '5 faz poteka');
ok(phases[0].title.includes('naročilo') && phases[4].title.includes('poslovni del'), 'faze po specifikaciji (naročilo … poslovni del)');
ok(phases[0].done === false, 'naročilo brez podatkov: nedokončano');
// izpolni naročilo
state.order.number = 'NR-2026-007';
state.order.customer = 'Janez Novak';
state.order.object = 'Hiša Novak';
state.order.productType = 'WPC ograja';
state.project.client = 'Janez Novak';
phases = phaseStatus();
ok(phases[0].done === true, 'naročilo izpolnjeno → dokončano');
ok(phases[1].done === false, 'brez meritev: faza meritev nedokončana');
addMeasurement({ name: 'Dolžina', type: 'dolzina', value: 8.4, unit: 'm', source: 'laser', confidence: 'measured' });
phases = phaseStatus();
ok(phases[1].done === true, 'meritve prisotne → faza meritev dokončana');
ok(phases[1].state.includes('1 merjenih'), 'faza meritev: stanje merjenih/ocenjenih');
applyGenerated(wpcFenceGeometry({ segments: [{ length: 6000 }], height: 1800, postSpacingMax: 2000 }));
phases = phaseStatus();
ok(phases[2].done === true, 'generirana zasnova → faza projektiranja dokončana');
ok(phases[2].state.includes('3D elementov'), 'faza projektiranja: število 3D elementov');
ok(phases[3].done === true, 'pogledi + kosovnica → faza risb dokončana');

// ================= 2. POTRJENI REZULTATI =================
console.log('2) Potrjeni rezultati se vrnejo v Roksal (z revizijo)');
state.project.rev = 'B';
state.order.confirmed = {};
state.order.confirmed.measurements = { rev: 'B', date: '2026-12-03' };
state.order.confirmed.docs = { rev: 'B', date: '2026-12-03' };
ok(state.order.confirmed.measurements.rev === 'B', 'potrjene meritve nosijo revizijo risb B');
const tb = titleBlockHTML(buildDocSet()[0]);
ok(tb.includes('NR-2026-007'), 'glava risbe vsebuje št. naročila (povezava naročilo ↔ risba)');
ok(tb.includes('>B<'), 'glava risbe vsebuje revizijo B');

// ================= 3. PONUDBA =================
console.log('3) Ponudba iz kosovnice (ročni izračun)');
const offer = computeOffer();
ok(offer.items.length === computeBOM().length, `ponudba: ${offer.items.length} pozicij = kosovnica`);
const handNet = offer.items.reduce((s, i) => s + i.total, 0);
ok(near(offer.net, handNet), `neto ${offer.net} € = seštevek postavk`);
ok(near(offer.ddv, offer.net * 0.22), `DDV ${offer.ddv} € = 22 %`);
ok(near(offer.total, offer.net * 1.22), `skupaj ${offer.total} € = neto + DDV`);
// ročni primer: stebri 6 × 2,2 m × 5,8 €/m
const fenceBom = computeBOM();
const postRow = fenceBom.find(r => r.name === 'Stebri ograje');
const postPrice = profileById('jeklo-60x60').cena;
ok(near(postPrice, 5.8), 'cena stebra 5,8 €/m v katalogu');
const postItem = offer.items.find(i => i.name === 'Stebri ograje');
const postExpected = postRow.qty * (postRow.pieceLen / 1000) * postPrice;
ok(postItem && near(postItem.total, postExpected, 0.5), `stebri: ${postItem ? postItem.total : '?'} € = ${postRow.qty} kos × ${round(postRow.pieceLen / 1000, 2)} m × ${postPrice} €/m = ${round(postExpected, 2)} €`);
// vse cene iz kataloga
ok(offer.items.every(i => i.cena > 0), 'vsaka pozicija ima ceno');

// ================= 4. NABAVA IN SKLADIŠČE =================
console.log('4) Nabava = potrebno − skladišče');
state.stock = [];
let proc = computeProcurement();
ok(proc.length > 0, `nabavni seznam: ${proc.length} profilov`);
const anyNeed = proc.find(p => p.need > 0);
ok(anyNeed && anyNeed.order === anyNeed.need, 'prazno skladišče: za naročilo = potrebno');
ok(proc.every(p => p.order >= 0), 'ni negativnih naročil');
// napolni skladišče
state.stock = [{ id: 's1', profileId: 'wpc-deska-21x140', name: 'WPC deska 21×140', profile: 'WPC deska 21×140', len: 5800, qty: 6, note: '' }];
proc = computeProcurement();
const letev = proc.find(p => p.profile.includes('deska 21×140'));
ok(letev && letev.inStock > 0 && letev.order < letev.need, `skladišče zmanjša naročilo (potrebno ${letev.need} m, za naročilo ${letev.order} m)`);
// faza poslovnega dela po izdelavi ponudbe in nabave
state.order.offer = { status: 'izdelana', date: '2026-12-03' };
state.order.procurement = { status: 'izdelan', date: '2026-12-03' };
phases = phaseStatus();
ok(phases[4].done === true, 'ponudba + nabava → poslovni del dokončan');

// ================= 5. POVEZAVA NAROČILA IN REVIZIJE =================
console.log('5) Projekt ohrani povezavo z naročilom in revizijo');
ok(state.order.number === 'NR-2026-007', 'št. naročila shranjeno v projektu');
ok(state.project.rev === 'B', 'revizija risb shranjena');
ok(titleBlockHTML(buildDocSet()[0]).includes('NR-2026-007'), 'naročilo v vsaki glavi risbe');
ok(titleBlockHTML(buildDocSet()[0]).includes('RS-'), 'št. projekta v glavi risbe');
// izvoz ponudbe vsebuje povezavo
const off2 = computeOffer();
ok(off2.total > 0 && state.order.number, 'ponudba povezana z naročilom');

// ================= 6. CENOVNA OCENA GENERATORJA (live cena) =================
console.log('6) Cenovna ocena generatorja (live cena v obrazcih)');
const { estimateGenPrice } = await import('../js/output.js');
const genF = wpcFenceGeometry({ segments: [{ length: 6000 }], height: 1800, postSpacingMax: 2000 });
const est1 = estimateGenPrice(genF);
ok(est1 && est1.net > 0, 'ocena cene ograje: neto > 0 (' + est1?.net + ' €)');
ok(near(est1.total, est1.net * 1.22, 0.01), 'DDV 22 % upoštevan: ' + est1.net + ' → ' + est1.total);
// daljša ograja → višja cena
const genG = wpcFenceGeometry({ segments: [{ length: 12000 }], height: 1800, postSpacingMax: 2000 });
const est2 = estimateGenPrice(genG);
ok(est2.net > est1.net * 1.5, `daljša ograja dražja (${est1.net} → ${est2.net} €)`);
// ocena ustreza kosovnici (isti vir podatkov)
applyGenerated(genF);
const { PROFILES } = await import('../js/state.js');
const priceOf = (code) => (PROFILES.find(p => p.code === code) || {}).cena || 0;
const bomNet = computeBOM().reduce((s, r) => {
  const cena = priceOf(r.code);
  let net = 0;
  if (r.mode === 'fixed') {
    const meters = r.pieceLen > 50 ? r.qty * r.pieceLen / 1000 : 0;
    net = meters ? meters * cena : r.qty * cena;
  } else {
    net = (r.totalLen / 1000) * cena;
  }
  return s + net;
}, 0);
ok(bomNet > 0, 'kosovnica ima vrednost materiala (' + round(bomNet, 2) + ' €)');
ok(Math.abs(est1.net - bomNet) < Math.max(30, bomNet * 0.12), `ocena (${est1.net} €) v mejah kosovnice (${round(bomNet, 2)} €)`);
ok(estimateGenPrice(null) === null, 'brez modela ni ocene');

// ================= 7. PONUDBA IZ ISTEGA POVPRAŠEVANJA =================
console.log('7) Prenos povpraševanja: ponudba samo iz tega povpraševanja (brez demo modulov)');
setState(newState());
state.order.arabaCfg = { pct: 30, recipient: 'Roksal d.o.o.', iban: 'SI56 0201 0000 0000 000' };
buildDemo(); // Pisarna ob prijavi naloži demo: ograja + terasa + stopnice + fasada
const demoOffer = computeOffer();
ok(Object.keys(state.models).length > 1 && demoOffer.total > 0, `demo projekt ima več modulov (${Object.keys(state.models).length}), ponudba ${demoOffer.total} €`);
resetProjectForInquiry({
  id: 'POV-B2CACE4E', category: 'fence-vert', categoryLabel: 'Pokončna ograja',
  customerName: 'Test Stranka', phone: '040 000 000', email: 'test@example.com',
  location: 'Ljubljana', note: 'TEST', lengthMm: 6000, widthOrHeightMm: 1000,
  wpcColor: 'golden-teak', profileId: 'wc-polna-100', postSpacingMm: 1800,
});
ok(state.components.length === 0 && Object.keys(state.models).length === 0, 'po prenosu ni demo komponent/modelov');
ok(Object.values(state.generators).every(g => !g), 'po prenosu ni demo generatorjev');
ok(state.order.sourceInquiryId === 'POV-B2CACE4E' && state.order.number === 'NAR-B2CACE4E', 'ponudba je vezana na povpraševanje POV-B2CACE4E');
ok(state.order.arabaCfg?.iban === 'SI56 0201 0000 0000 000', 'nastavitve plačila (IBAN) se ohranijo');
applyGenerated(wpcFenceGeometry({
  name: 'Pokončna ograja – Test Stranka', segments: [{ length: 6000, angle: 0, slope: 0, mode: 'follow' }],
  height: 1000, postSpacingMax: 1800, postProfile: 'wc-alu-steber-60',
  boardProfile: 'wc-polna-100', wpcColor: 'golden-teak', boardDir: 'vertical', gap: 5,
  handrail: true, handrailProfile: 'wc-rocaj-92x45', mount: 'ground',
}));
const inqBom = computeBOM();
ok(inqBom.length > 0 && inqBom.every(r => r.gen === 'wpcfence'), 'kosovnica vsebuje samo ograjo iz povpraševanja');
const boardRow = inqBom.find(r => r.name === 'WPC deske ograje');
// Studio šteje deske po poljih (4 × 13 med stebri = 52); strankarska ocena
// v konfiguratorju je groba (~58 = ceil(6000/105)) in ni kosovnica ponudbe.
ok(boardRow && boardRow.qty === 52, `deske: ${boardRow?.qty} kos (pričakovano 52 = 4 polja × 13)`);
const inqPostRow = inqBom.find(r => r.name === 'Stebri ograje');
ok(inqPostRow && inqPostRow.qty === 5, `stebri: ${inqPostRow?.qty} kos (pričakovano 5)`);
const inqOffer = computeOffer();
ok(inqOffer.total > 0 && inqOffer.total < demoOffer.total, `ponudba ograje ${inqOffer.total} € < demo ponudba ${demoOffer.total} €`);

// ================= 8. DODELITEV MONTERJA IZ POVPRAŠEVANJA =================
console.log('8) Delovni nalog: stranka in lokacija iz povpraševanja');
const woFromInquiry = workOrderCustomerLocation({
  order: {}, project: {},
  inquiry: { id: 'POV-B2CACE4E', customerName: 'Test Stranka', location: 'Ljubljana', phone: '040 000 000' },
});
ok(woFromInquiry.customer === 'Test Stranka' && woFromInquiry.location === 'Ljubljana',
  'brez prenosa v projekt: stranka in lokacija prideta iz povpraševanja');
ok(woFromInquiry.sourceInquiryId === 'POV-B2CACE4E' && woFromInquiry.phone === '040 000 000',
  'delovni nalog ohrani vezavo na povpraševanje in telefon');
const woFromOrder = workOrderCustomerLocation({
  order: { customer: 'Druga Stranka', object: 'Kranj', sourceInquiryId: 'POV-B2CACE4E' },
  project: { client: 'Test Stranka', objekt: 'Ljubljana' },
  inquiry: { id: 'POV-B2CACE4E', customerName: 'Test Stranka', location: 'Ljubljana' },
});
ok(woFromOrder.customer === 'Druga Stranka' && woFromOrder.location === 'Kranj',
  'vneseno naročilo ima prednost pred povpraševanjem');
const woEmpty = workOrderCustomerLocation({ order: { customer: '  ' }, project: {}, inquiry: null });
ok(woEmpty.customer === '' && woEmpty.location === '', 'brez podatkov ostaneta polji prazni (izdaja opozori na manjkajoče polje)');

// ================= 9. CELOTEN TOK POV-275A6FCE =================
console.log('9) Celoten tok: povpraševanje → ponudba samo ograja → viden delovni nalog');
// Prenesen projekt brez entitet v risbi (samo generator + vezava na POV)
// ob zagonu ne sme biti prepisan z demo projektom.
const transferred = newState();
transferred.order.sourceInquiryId = 'POV-275A6FCE';
transferred.generators = { wpcfence: { params: { segments: [{ length: 6000 }], height: 1000 } } };
ok(hasProjectWork(transferred), 'prenesen projekt iz povpraševanja je delo (demo ga ne prepiše)');
ok(!hasProjectWork(newState()), 'prazen Nov projekt ni delo (demo se lahko naloži)');
// Star delovni nalog iz drugega projekta ne sme požreti novega naloga.
ok(!shouldReuseWorkOrderId({ workOrderId: 'DN-0123456789abcdef', workOrderSourceInquiryId: '', sourceInquiryId: 'POV-275A6FCE' }),
  'star nalog brez vezave se za novo povpraševanje ne uporabi znova');
ok(shouldReuseWorkOrderId({ workOrderId: 'DN-0123456789abcdef', workOrderSourceInquiryId: 'POV-275A6FCE', sourceInquiryId: 'POV-275A6FCE' }),
  'isti nalog za isto povpraševanje se posodobi');
// Nov aktivni nalog je na seznamu pred starim zaključenim.
const sortedWo = sortWorkOrdersForOffice([
  { id: 'DN-OLD', status: 'zaključeno', customer: 'Nov projekt', updatedAt: '2026-12-12T20:00:00Z' },
  { id: 'DN-NEW', status: 'dodeljen', customer: 'Test Stranka 2', updatedAt: '2026-12-12T19:00:00Z' },
]);
ok(sortedWo[0].id === 'DN-NEW', 'nov aktivni delovni nalog je viden pred starim zaključenim');

// Čist projekt iz povpraševanja: enolična številka/cloud ID, brez ostankov demo stanja.
state.photoCalib = { img: 'data:image/jpeg;base64,AAAA' };
state.snow = { load: 1 };
resetProjectForInquiry({
  id: 'POV-8737C236', category: 'fence-vert', categoryLabel: 'Pokončna ograja',
  customerName: 'Test Stranka 3', phone: '040 000 000', email: 'test@example.com',
  location: 'Ljubljana', note: 'TEST', lengthMm: 6000, widthOrHeightMm: 1000,
});
ok(state.project.number.endsWith('-8737C236') && state.project.number !== 'RS-2026-001',
  `čist projekt ima enolično številko (${state.project.number}), ne demo RS-2026-001`);
ok(state.project.cloudId === 'POV-8737C236', 'čist projekt ima enoličen cloud ID iz povpraševanja');
ok(!('photoCalib' in state) && !('snow' in state), 'prenos izbriše vse dodatne ključe starega stanja');
ok(Object.values(state.generators).every(g => !g) && state.components.length === 0,
  'čist projekt: brez demo generatorjev in komponent');
// Vitek delovni nalog: brez verzij/fotografij/modelov, pod mejo 2 MB.
const dirty = JSON.parse(JSON.stringify(state));
dirty.generators = { wpcfence: { params: { segments: [{ length: 6000 }], height: 1000 } } };
dirty.models = { wpcfence: { elements: Array.from({ length: 5000 }, (_, i) => ({ id: i, blob: 'x'.repeat(500) })) } };
dirty.versions = [{ data: 'y'.repeat(1000000) }];
dirty.photoCalib = { img: 'data:image/jpeg;base64,' + 'A'.repeat(1000000) };
dirty.reports = { photo: 'data:image/png;base64,' + 'B'.repeat(500000) };
const slimWo = slimWorkOrderState(dirty);
const slimWoJson = JSON.stringify({ action: 'workorder.save', workorder: { projectState: slimWo } });
ok(slimWoJson.length < 1900000, `vitek delovni nalog ${slimWoJson.length} B < meja 2 MB`);
ok(!slimWoJson.includes('data:image'), 'vitek delovni nalog: brez fotografij v base64');
ok(!slimWo.versions && !slimWo.models.wpcfence, 'vitek delovni nalog: brez verzij in regenerabilnih modelov');
ok(slimWo.generators.wpcfence.params.segments[0].length === 6000, 'vitek delovni nalog ohrani parametre ograje (model se obnovi)');

console.log(checks === 0 ? 'ni kontrol!' : failed ? `\nNAPAKE: ${failed} / ${checks} kontrol` : `\nTEST ROKSAL PISARNE: vseh ${checks} kontrol uspešnih.`);
process.exit(failed ? 1 : 0);
