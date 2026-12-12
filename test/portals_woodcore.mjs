// Preizkus sistema WoodCore® (profili, barve, mešane dolžine 4,0+2,2 m, obstoječi stebrički,
// 15-letna garancijska pravila, predloge) in 3 ločenih portalov (Pisarna / Monter / Stranka).

const store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
global.sessionStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};

let passed = 0, failed = 0;
function ok(cond, msg, details = '') {
  if (cond) { passed++; console.log('  ✓', msg); }
  else { failed++; console.error('  ✗ NAPAKA:', msg, details ? JSON.stringify(details) : ''); }
}

const { state, WOODCORE_COLORS, woodcoreColorsForProfile, profileById, newState, setState, applyGenerated, exportJSON } = await import('../js/state.js');
const { wpcFenceGeometry } = await import('../js/wpcfence.js');
const { deckGeometry } = await import('../js/deck.js');
const { facadeGeometry } = await import('../js/facade.js');
const { computeCut, computeBOM } = await import('../js/output.js');
const { runChecks, runWoodCoreChecks, FIX_ACTIONS } = await import('../js/kontrola.js');
const { listTemplates } = await import('../js/templates.js');
const { resolvePortalIntent } = await import('../js/portals.js');
const { readFileSync } = await import('fs');
const { createRequire } = await import('module');
const storeHandler = createRequire(import.meta.url)('../api/store.js');

console.log('0) Neposredno usmerjanje portalov in varno deljenje ponudb');
{
  const routeCases = [
    ['/monter', '', '', 'monter'], ['/pisarna/', '', '', 'pisarna'], ['/stranka', '', '', 'stranka'],
    ['/portal', '?vloga=monter', '', 'monter'], ['/', '?vloga=pisarna', '', 'pisarna'],
    ['/', '?pogled=stranka', '', 'stranka'], ['/', '', '#portal=monter', 'monter'],
    ['/', '', '#pogled=stranka', 'stranka'],
  ];
  for (const [path, search, hash, expected] of routeCases) {
    ok(resolvePortalIntent(path, search, hash) === expected, `vloga se pravilno usmeri: ${path}${search}${hash}`);
  }
  const routeRules = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).rewrites;
  const routes = routeRules.map((rule) => rule.source);
  ok(['/monter', '/pisarna', '/stranka'].every((path) => routes.includes(path)), 'Vercel rewrites: vse tri neposredne poti vrnejo aplikacijski shell');
  ok(['/izris', '/izris/:slug', '/ponudba', '/ponudba/:code', '/projekti'].every((path) => routes.includes(path)), 'Vercel rewrites: javni konfigurator, ponudba po kodi in projekti stranke so usmerjeni v aplikacijo');
  const sourceFor = (path) => routeRules.find((rule) => rule.source === path)?.destination;
  ok(sourceFor('/monter') === '/index.html', 'Vercel /monter odpre aplikacijski shell za obstoječi monterjev prijavni tok');
}

console.log('1) Katalog WoodCore® profilov in barvnih odtenkov');
{
  const wcIds = [
    'wc-klasik-4000', 'wc-klasik-2200', 'wc-rustic-4000', 'wc-podlozna-40x30',
    'wc-alu-cev-6000', 'wc-zakljucna-45x55', 'wc-romb-67x26', 'wc-polna-100',
    'wc-polna-128', 'wc-rocaj-92x45', 'wc-kubo-80x42', 'wc-macesen-40x60',
    'wc-alu-steber-60', 'wc-ojacitev-vmesna',
  ];
  ok(wcIds.every((id) => !!profileById(id)), `vseh ${wcIds.length} WoodCore® profilov registriranih v PROFILES`);
  const publicShades = WOODCORE_COLORS.filter((color) => !color.fenceOnly);
  ok(publicShades.length === 7 && publicShades.some((color) => color.id === 'ash-wood') && publicShades.some((color) => color.id === 'burma-teak'), 'javna WoodCore® paleta vsebuje 7 marketinških odtenkov z dejanskimi ID-ji');
  ok(woodcoreColorsForProfile('wc-polna-100').some((color) => color.id === 'white') && !woodcoreColorsForProfile('wc-klasik-4000').some((color) => color.id === 'white'), 'White je na voljo samo profilu POLNA-100, skladno z omejitvijo izdelka');
  const polna100 = profileById('wc-polna-100');
  ok(polna100.verticalOnlyFence === true && polna100.stock === 5800, 'POLNA DESKA-100 ima oznako verticalOnlyFence in palico 5800 mm');
  const romb = profileById('wc-romb-67x26');
  ok(romb.hasAluCore === true && romb.stock === 5800, 'ROMB 67×26 zahteva notranjo ALU cev (hasAluCore) in palico 5800 mm');
}

console.log('2) Mešana optimizacija palic WoodCore® 4000 mm + 2200 mm');
{
  setState(newState());
  applyGenerated(deckGeometry({
    shape: 'rect',
    length: 2100,
    width: 3000,
    boardDir: 'length',
    boardProfile: 'wc-klasik-4000',
    joistProfile: 'wc-podlozna-40x30',
    joistSpacing: 400,
    slopePct: 1.5,
    gap: 5,
    stock: 4000,
    wpcColor: 'amazon-wood',
  }));
  const cuts = computeCut();
  const klasikCut = cuts.groups.find((c) => c.code === 'WC-KLA-150' || String(c.profile).includes('KLASIK'));
  ok(!!klasikCut, 'razrez najde profil WoodCore KLASIK 150×25');
  ok(klasikCut.bars.every((b) => (b.stockLen || b.len || b.stock) === 2200), 'za deske dolžine ~2100 mm optimizator samodejno izbere palice 2200 mm namesto potratnih 4000 mm');
  ok(klasikCut.wastePct < 10, `odpad pri 2,1 m terasi iz 2,2 m palic je minimalen (${klasikCut.wastePct.toFixed(1)} % < 10 %)`);
}

console.log('3) Ograja na obstoječe stebričke stranke + vmesna kovinska ojačitev + ROMB ALU jedro');
{
  setState(newState());
  const geo = wpcFenceGeometry({
    segmentsText: '4000,0,0',
    height: 1600,
    postSpacing: 2000,
    existingPosts: true,
    boardProfile: 'wc-romb-67x26',
    boardDir: 'horizontal',
    gap: 8,
    wpcColor: 'rustic-walnut',
  });
  ok(geo.params?.existingPosts === true, 'geometrija prepozna način existingPosts');
  ok(!geo.components.some((c) => c.name.includes('Steber ograje')), 'pri obstoječih stebričkih se novi stebri NE obračunajo v kosovnici');
  ok(!geo.components.some((c) => c.name.includes('Temelj stebra')), 'pri obstoječih stebričkih se temelji NE obračunajo v kosovnici');
  ok(geo.components.some((c) => c.profileId === 'wc-ojacitev-vmesna'), 'pri razponu 2000 mm (> 1500 mm) se samodejno doda vertikalna kovinska ojačitev desk');
  ok(geo.warnings.some((w) => w.includes('ALU cevjo')), 'profil ROMB 67×26 vključi garancijsko zahtevo za notranjo aluminijasto cev');
}

console.log('4) 15-letna garancijska pravila WoodCore® v kontroli kakovosti');
{
  setState(newState());
  applyGenerated(wpcFenceGeometry({
    segmentsText: '4000,0,0',
    height: 1500,
    postSpacing: 1500,
    boardProfile: 'wc-polna-100',
    boardDir: 'horizontal',
    gap: 5,
  }));
  const qcMain = runChecks();
  const wc1 = runWoodCoreChecks();
  ok(qcMain.length === 13, 'število glavnih kontrolnih značk ostane natanko 13');
  ok(qcMain.some((c) => c.status === 'pregled' && String(c.detail).includes('POLNA')), 'vodoravna vgradnja POLNA-100 sproži status PREGLED v glavni kontroli');
  ok(wc1.some((w) => !w.ok && w.detail.includes('POLNA DESKA-100')), 'WoodCore garancijski kontrolni list označi kršitev za vodoravno POLNA-100');

  setState(newState());
  applyGenerated(wpcFenceGeometry({
    segmentsText: '4000,0,0',
    height: 1500,
    postSpacing: 1500,
    boardProfile: 'wc-polna-100',
    boardDir: 'vertical',
    gap: 5,
  }));
  const wc2 = runWoodCoreChecks();
  ok(wc2.every((w) => w.ok), 'pokončna vgradnja POLNA-100 ustreza vsem WoodCore garancijskim pogojem');

  // Terasa z 0 % padcem + pravokotno na padec
  setState(newState());
  applyGenerated(deckGeometry({
    shape: 'rect',
    length: 4000,
    width: 3000,
    boardDir: 'length',
    slopeDir: 'y+',
    boardProfile: 'wc-klasik-4000',
    joistProfile: 'wc-podlozna-40x30',
    joistSpacing: 400,
    slopePct: 0,
    gap: 5,
  }));
  const wcDeck0 = runWoodCoreChecks();
  ok(wcDeck0.some((w) => !w.ok && w.detail.includes('led')), 'terasa brez padca (0 %) opozori na nevarnost ledu v votlih komorah');

  setState(newState());
  applyGenerated(deckGeometry({
    shape: 'rect',
    length: 4000,
    width: 3000,
    boardDir: 'length',
    slopeDir: 'y+',
    boardProfile: 'wc-klasik-4000',
    joistProfile: 'wc-podlozna-40x30',
    joistSpacing: 400,
    slopePct: 1.5,
    gap: 5,
  }));
  const wcDeckPerp = runWoodCoreChecks();
  ok(wcDeckPerp.some((w) => w.ok && w.detail.includes('5°') && w.detail.includes('4,2 mm')), 'terasa pravokotno na padec izpiše obvezen čelni rez 5° in luknje Ø 4,2 mm (50 mm od roba)');

  // Fasada ROMB brez prezračevanja + podatek o 71 mm / 75 mm
  setState(newState());
  applyGenerated(facadeGeometry({
    length: 5000,
    height: 2600,
    boardProfile: 'wc-romb-67x26',
    battenProfile: 'wc-macesen-40x60',
    counter: false,
    vent: 10,
    gap: 8,
  }));
  const wcFac = runWoodCoreChecks();
  ok(wcFac.some((w) => !w.ok && w.detail.includes('71 mm') && w.detail.includes('75 mm')), 'fasada ROMB brez zračnega sloja opozori na prezračevanje in debelino sistema 71 mm / 75 mm');
}

console.log('5) Predloge WoodCore® (terasa, Romb obstoječi stebrički, Polna-100, pregradna stena / nadstrešek, napušč)');
{
  const tpls = listTemplates();
  ok(tpls.some((t) => t.id === 'tpl-wc-carport'), 'predloga Pregradna stena / zapiranje nadstreška (KUBO) prisotna');
  ok(tpls.some((t) => t.id === 'tpl-wc-soffit'), 'predloga WPC napušč / strop (POLNA-100) prisotna');
  ok(tpls.some((t) => t.id === 'tpl-wc-fence-existing'), 'predloga Menjava desk na obstoječih stebričkih (ROMB) prisotna');
  ok(tpls.some((t) => t.id === 'tpl-fence-6'), 'izvorna predloga tpl-fence-6 ohranjena za povratno združljivost');
}

console.log('6) Strežniški krog: Stranka odda povpraševanje → Pisarna izda nalog → Monter zaključi primopredajo brez cen');
{
  const accessMod = createRequire(import.meta.url)('../api/access.js');
  const { randomUUID } = await import('node:crypto');
  const fixtureSuffix = randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
  const testWorkOrderId = `DN-TEST-${fixtureSuffix}`;
  const testPhotoWorkOrderId = `DN-FOTO-${fixtureSuffix}`;
  const testShareId = `sh-test-${fixtureSuffix}`;

  // Integration fixtures must never use developer/production persistence or send email/webhooks.
  // This test exercises the local in-process store; actual Postgres needs a dedicated test database.
  for (const key of [
    'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING',
    'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RESEND_API_KEY', 'INQUIRY_WEBHOOK_URL',
    'VERCEL_ENV', 'ACCESS_SECRET', 'OFFICE_PASSWORD', 'INSTALLER_PINS',
  ]) delete process.env[key];
  process.env.NODE_ENV = 'test';

  const officeToken = accessMod.signPortalToken({ role: 'pisarna', portal: 'pisarna', name: 'Irena Kranj', exp: Date.now() + 3600000 });
  const markoToken = accessMod.signPortalToken({ role: 'monter', portal: 'monter', name: 'Marko', exp: Date.now() + 3600000 });

  const callAccess = async (method, body = null) => {
    let code = 200, payload = null;
    const req = { method, headers: { host: 'localhost:8000', origin: 'http://localhost:8000', 'x-forwarded-for': '127.0.0.20' }, body, socket: { remoteAddress: '127.0.0.20' } };
    const res = {
      setHeader() {},
      getHeader() { return undefined; },
      status(c) { code = c; return this; },
      json(p) { payload = p; return this; },
      end() { return this; },
    };
    await accessHandler(req, res);
    return { code, payload };
  };
  const accessHandler = createRequire(import.meta.url)('../api/access.js');
  const installerLogin = await callAccess('POST', { action: 'login.installer', pin: '1010' });
  const authenticatedIgorToken = installerLogin.payload?.token || '';
  ok(installerLogin.code === 200 && installerLogin.payload?.session?.role === 'monter' && installerLogin.payload?.session?.name === 'Igor Lozar' && !!authenticatedIgorToken,
    'API prijava monterja izda podpisano sejo z vlogo in identiteto, ki ju preveri strežnik');

  const callStore = async (method, query = {}, body = null, token = '') => {
    let code = 200, payload = null;
    const headers = { host: 'localhost:8000', origin: 'http://localhost:8000' };
    if (token) headers.authorization = `Bearer ${token}`;
    const req = { method, query, body, headers };
    const res = {
      setHeader() {},
      getHeader() { return undefined; },
      status(c) { code = c; return this; },
      json(p) { payload = p; return this; },
      end() { return this; },
    };
    await storeHandler(req, res);
    return { code, payload };
  };

  // v2.0 P0: zavrni povpraševanje brez mer (brez tihih 5000 mm) in brez ZVOP-2/GDPR soglasja
  const rNoDims = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: { customerName: 'Brez Mer', phone: '041 111 222', consentPrivacy: true },
  });
  ok(rNoDims.code === 400, 'v2.0 P0: strežnik zavrne povpraševanje brez vpisanih mer s 400 (brez ugibanja 5000 mm)');

  const rNoConsent = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: { customerName: 'Brez Soglasja', phone: '041 111 222', lengthMm: 5000, widthOrHeightMm: 3000 },
  });
  ok(rNoConsent.code === 400, 'v2.0 P0: strežnik zavrne povpraševanje brez ZVOP-2/GDPR soglasja s 400');

  const rInq = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      id: 'POV-TEST-99',
      customerName: 'Maja Kovač',
      phone: '041 555 888',
      email: 'maja@example.si',
      location: 'Škofja Loka',
      category: 'fence-horiz',
      categoryLabel: 'Prečna ograja',
      profileId: 'wc-romb-67x26',
      wpcColor: 'amazon-wood',
      shape: 'L',
      lengthMm: 7500,
      sideBMm: 3400,
      widthOrHeightMm: 1600,
      hasGate: true,
      gateWidthMm: 1050,
      wantSample: true,
      sampleAddress: 'Mestni trg 8, 4220 Škofja Loka',
      existingPosts: true,
      consentPrivacy: true,
      note: 'Stebrički 60x60 so že zabetonirani',
    },
  });
  const assignedInqId = rInq.payload?.inquiry?.id || '';
  ok(
    rInq.code === 200 &&
    assignedInqId !== 'POV-TEST-99' &&
    /^POV-[0-9A-F]{8}$/.test(assignedInqId) &&
    rInq.payload?.inquiry?.shape === 'L' &&
    rInq.payload?.inquiry?.hasGate === true &&
    rInq.payload?.inquiry?.wantSample === true &&
    !!rInq.payload?.inquiry?.consentAt,
    'stranka odda WoodCore povpraševanje: strežnik sam dodeli kriptografsko oznako POV-XXXXXXXX in zabeleži ZVOP-2 soglasje'
  );

  // Združeni konfigurator: eno povpraševanje z več konstrukcijami (terasa + ograja)
  const rMulti = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      customerName: 'Peter Zupan',
      phone: '041 222 333',
      category: 'deck',
      categoryLabel: 'Terasa WoodCore®',
      profileId: 'wc-klasik-4000',
      wpcColor: 'oak',
      shape: 'I',
      lengthMm: 6000,
      widthOrHeightMm: 3600,
      consentPrivacy: true,
      constructions: [
        {
          category: 'deck', categoryLabel: 'Terasa WoodCore®', profileId: 'wc-klasik-4000', wpcColor: 'oak',
          shape: 'I', lengthMm: 6000, widthOrHeightMm: 3600,
        },
        {
          category: 'fence-horiz', categoryLabel: 'Prečna ograja', profileId: 'wc-romb-67x26', wpcColor: 'amazon-wood',
          shape: 'L', lengthMm: 8000, sideBMm: 3600, widthOrHeightMm: 1400, hasGate: true, gateWidthMm: 1000,
        },
      ],
    },
  });
  const multiInq = rMulti.payload?.inquiry || {};
  ok(
    rMulti.code === 200 &&
    Array.isArray(multiInq.constructions) && multiInq.constructions.length === 2 &&
    multiInq.constructionsCount === 2 &&
    multiInq.constructions[1].category === 'fence-horiz' &&
    multiInq.constructions[1].shape === 'L' &&
    multiInq.constructions[1].hasGate === true,
    'združeni konfigurator: strežnik shrani obe konstrukciji v eno povpraševanje'
  );

  const rMultiBad = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      customerName: 'Napačne Mere',
      phone: '041 222 444',
      category: 'deck', lengthMm: 6000, widthOrHeightMm: 3600, consentPrivacy: true,
      constructions: [
        { category: 'deck', lengthMm: 6000, widthOrHeightMm: 3600 },
        { category: 'fence-horiz', lengthMm: 10, widthOrHeightMm: 1400 },
      ],
    },
  });
  ok(rMultiBad.code === 400, 'združeni konfigurator: strežnik zavrne dodatno konstrukcijo z neveljavnimi merami');

  const rMultiMany = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      customerName: 'Preveč Konstrukcij',
      phone: '041 222 555',
      category: 'deck', lengthMm: 6000, widthOrHeightMm: 3600, consentPrivacy: true,
      constructions: Array.from({ length: 5 }, () => ({ category: 'deck', lengthMm: 6000, widthOrHeightMm: 3600 })),
    },
  });
  ok(rMultiMany.code === 400, 'združeni konfigurator: strežnik omeji ponudbo na največ 4 konstrukcije');

  // Poskus prepisa obstoječega povpraševanja z isto oznako NE SME prepisati zapisa prve stranke
  const rCollision = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      id: assignedInqId,
      customerName: 'Vsiljivec Prepis',
      phone: '040 000 999',
      lengthMm: 3000,
      widthOrHeightMm: 2000,
      consentPrivacy: true,
    },
  });
  ok(rCollision.code === 200 && rCollision.payload?.inquiry?.id !== assignedInqId, 'v2.0 P0: poskus podvojene kode POV-... nikoli ne prepiše povpraševanja druge stranke');

  const rInqUnauth = await callStore('POST', {}, { action: 'inquiry.list' });
  ok(rInqUnauth.code === 401, 'neavtenticiran klic inquiry.list je strogo zavrnjen s 401');

  const rInqList = await callStore('POST', {}, { action: 'inquiry.list' }, officeToken);
  const savedMaja = rInqList.payload?.inquiries?.find((x) => x.id === assignedInqId);
  ok(rInqList.code === 200 && savedMaja?.customerName === 'Maja Kovač' && savedMaja?.existingPosts === true, 'pisarna z veljavno sejo prebere nedotaknjeno povpraševanje v nabiralniku');

  // Uporabi resnično CAD-generirano stanje z dimenzijami, kosovnico in koraki montaže,
  // ne ročno izmišljenega payload-a za monterja.
  setState(newState());
  state.project.name = 'Izolirani monter test';
  state.project.number = `TEST-${fixtureSuffix}`;
  state.order.customer = 'Maja Kovač';
  const installerGeometry = wpcFenceGeometry({
    segmentsText: '4000,0,0', height: 1600, postSpacing: 1500,
    boardProfile: 'wc-romb-67x26', boardDir: 'horizontal', gap: 8, wpcColor: 'rustic-walnut',
  });
  applyGenerated(installerGeometry);
  const installerProjectSnapshot = JSON.parse(exportJSON());
  // The standard generator uses its default project number; tie this realistic CAD snapshot to the test job.
  installerProjectSnapshot.project.number = `TEST-${fixtureSuffix}`;
  const installerBom = computeBOM().map(({ code, name, qty, unit, pieceLenText }) => ({ code, name, qty, unit, pieceLenText }));
  const generatedDimensionCount = Object.values(installerGeometry.views).reduce((sum, view) => sum + (view.dims?.length || 0), 0);
  ok(generatedDimensionCount > 0 && installerProjectSnapshot.assembly.length > 0 && installerBom.length > 0,
    'terenski posnetek uporablja obstoječi generator CAD: kote, kosovnico in montažne korake');

  const rWoSave = await callStore('POST', {}, {
    action: 'workorder.save',
    workorder: {
      id: testWorkOrderId,
      installer: 'Igor Lozar',
      customer: 'Maja Kovač',
      location: 'Škofja Loka',
      phone: '041 555 888',
      projectState: installerProjectSnapshot,
      bomSummary: installerBom,
      cena: 9999,
      offer: { total: 4800 },
      bom: [{ pos: 1, code: 'WC-ROMB-67', name: 'WoodCore ROMB', qty: 30, cena: 7.8, total: 1200 }],
      cuts: [{ code: 'WC-ROMB-67', name: 'WoodCore ROMB', barsCount: 15, stock: 5800 }],
    },
  }, officeToken);
  ok(rWoSave.code === 200 && rWoSave.payload?.workorder?.cena === undefined && rWoSave.payload?.workorder?.offer === undefined, 'izdani delovni nalog ob shranjevanju odstrani vse finančne podatke');

  const originalCreatedAt = rWoSave.payload?.workorder?.createdAt;
  const rWoUpdate = await callStore('POST', {}, {
    action: 'workorder.save',
    workorder: { id: testWorkOrderId, installer: 'Igor Lozar', note: 'Posodobljeno navodilo pisarne' },
  }, officeToken);
  const rOfficeAssigned = await callStore('POST', {}, { action: 'workorder.list', installer: 'vsi' }, officeToken);
  const officeAssignedMatches = rOfficeAssigned.payload?.workorders?.filter((w) => w.id === testWorkOrderId) || [];
  ok(rWoUpdate.code === 200 && officeAssignedMatches.length === 1 && officeAssignedMatches[0].createdAt === originalCreatedAt && officeAssignedMatches[0].note === 'Posodobljeno navodilo pisarne',
    'ponovna izdaja istega ID-ja posodobi obstoječi nalog (brez podvojitve) in Pisarna vidi isti zapis');

  const rIgorList = await callStore('POST', {}, { action: 'workorder.list', installer: 'vsi' }, authenticatedIgorToken);
  const assignedOrder = rIgorList.payload?.workorders?.find((w) => w.id === testWorkOrderId);
  const assignedJson = JSON.stringify(assignedOrder || {});
  ok(rIgorList.code === 200 && !!assignedOrder && assignedOrder.customer === 'Maja Kovač' && assignedOrder.phone === '041 555 888'
    && !assignedJson.includes('"cena"') && !assignedJson.includes('"offer"') && !assignedJson.includes('"total"'),
  'prijavljeni dodeljeni monter vidi kontakt naročnika in svoj nalog, ne pa finančnih polj');

  const rUnauthWoList = await callStore('POST', {}, { action: 'workorder.list' });
  const rMonterCannotIssue = await callStore('POST', {}, {
    action: 'workorder.save', workorder: { id: testWorkOrderId, installer: 'Marko', customer: 'Nedovoljen prepis' },
  }, authenticatedIgorToken);
  ok(rUnauthWoList.code === 401 && rMonterCannotIssue.code === 403,
    'API brez seje zavrne seznam nalog, prijavljen monter pa ne more izdajati ali prepisovati nalogov');

  const rMarkoList = await callStore('POST', {}, { action: 'workorder.list', installer: 'vsi' }, markoToken);
  ok(rMarkoList.code === 200 && !rMarkoList.payload?.workorders?.some((w) => w.id === testWorkOrderId), 'monter Marko pri workorder.list NE vidi nalogov monterja Igorja Lozarja');

  const rWoAssignedGet = await callStore('GET', { nalog: testWorkOrderId }, null, authenticatedIgorToken);
  const assignedDetail = rWoAssignedGet.payload?.workorder || {};
  const projectSnapshot = assignedDetail.projectState;
  const projectViews = Array.isArray(projectSnapshot?.views) ? projectSnapshot.views : [];
  const projectAssembly = Array.isArray(projectSnapshot?.assembly) ? projectSnapshot.assembly : [];
  const installerBomRows = Array.isArray(assignedDetail.bomSummary) ? assignedDetail.bomSummary : [];
  const assignedSnapshotCheck = {
    code: rWoAssignedGet.code,
    customer: assignedDetail.customer,
    projectNumber: projectSnapshot?.project?.number,
    views: projectViews.map((v) => ({ id: v.id, dims: v.dims?.length || 0 })),
    assembly: projectAssembly.length,
    bom: installerBomRows.map((row) => ({ code: row.code, qty: row.qty })),
  };
  ok(rWoAssignedGet.code === 200 && assignedDetail.customer === 'Maja Kovač' && projectSnapshot?.project?.number === `TEST-${fixtureSuffix}`
    && projectViews.some((v) => (v.dims || []).length > 0) && projectAssembly.length > 0
    && installerBomRows.some((row) => row.qty > 0),
  'dodeljeni monter odpre isti CAD-posnetek, dimenzije, montažne korake in potrebno količino materiala', assignedSnapshotCheck);

  const rWoPublicGet = await callStore('GET', { nalog: testWorkOrderId }, null);
  const woJson = JSON.stringify(rWoPublicGet.payload);
  ok(rWoPublicGet.code === 200 && !woJson.includes('9999') && !woJson.includes('4800') && !woJson.includes('"cena"') && rWoPublicGet.payload.workorder.bom[0].qty === 30 && !('customer' in rWoPublicGet.payload.workorder) && !('phone' in rWoPublicGet.payload.workorder) && !('location' in rWoPublicGet.payload.workorder) && !('projectState' in rWoPublicGet.payload.workorder), 'javni GET ?nalog vrne tehnične količine brez cen, osebnih kontaktov ali celotnega projekta');

  const rWoIncomplete = await callStore('POST', {}, {
    action: 'workorder.complete', id: testWorkOrderId,
    report: { signerName: 'QA brez podpisa', checklist: [] },
  });
  ok(rWoIncomplete.code === 400, 'primopredaja brez PNG podpisa in petih garancijskih potrdil je zavrnjena');

  const rWoDone = await callStore('POST', {}, {
    action: 'workorder.complete',
    id: testWorkOrderId,
    handover: {
      signerName: 'Maja Kovač',
      installer: 'Igor Lozar',
      checklist: [
        'Padec terase ≥ 1 % (1 cm/m) in odvodnjavanje preverjeno',
        'Pri prečnem padcu: čelni rez 5° + spodnje izvrtine Ø 4,2 mm na 50 mm od roba',
        'Notranje ALU ojačitve vstavljene (Romb/Kubo) in predvrtanje Ø 4,2–4,5 mm',
        'Dilatacije upoštevane (reže 4–6 mm, stena ≥ 10 mm, temp. montaže ≥ +5 °C)',
        'Objekt očiščen in predan naročniku brez pripomb',
      ],
      note: 'Montaža zaključena brez pripomb',
      sigData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      photoData: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
    },
  }, authenticatedIgorToken);
  const handoverAudit = rWoDone.payload?.workorder?.handover?.audit;
  ok(rWoDone.code === 200 && rWoDone.payload?.workorder?.status === 'zaključeno' && rWoDone.payload?.workorder?.handover?.signerName === 'Maja Kovač', 'monter odda podpisan primopredajni zapisnik nazaj v Pisarno');
  const rOfficeCompleted = await callStore('POST', {}, { action: 'workorder.list', installer: 'vsi' }, officeToken);
  const officeCompleted = rOfficeCompleted.payload?.workorders?.filter((w) => w.id === testWorkOrderId) || [];
  const officeCompletionCheck = {
    code: rOfficeCompleted.code,
    count: officeCompleted.length,
    status: officeCompleted[0]?.status,
    photo: officeCompleted[0]?.handover?.photoData,
    projectNumber: officeCompleted[0]?.projectState?.project?.number,
  };
  ok(handoverAudit?.algorithm === 'SHA-256' && /^[a-f0-9]{64}$/.test(handoverAudit.documentHash) && Number.isFinite(Date.parse(handoverAudit.recordedAt))
    && officeCompleted.length === 1 && officeCompleted[0].status === 'zaključeno' && officeCompleted[0].handover?.photoData === 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/'
    && officeCompleted[0].projectState?.project?.number === `TEST-${fixtureSuffix}`,
  'Pisarni se po zaključku vrne isti nalog z dokaznim zapisnikom, fotografijo in izvornim projektom brez duplikata', officeCompletionCheck);

  // 7) v1.7.0 / v2.0.0: Fotografija objekta (sanitizacija), 4-stopenjski sledilnik POV-... (GDPR + 0 €) in samodejni prehod faz
  const validPhoto = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const rPhotoOk = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      customerName: 'Matej Novak',
      phone: '041 999 111',
      email: 'matej.skrito@example.si',
      lengthMm: 5200,
      widthOrHeightMm: 3400,
      wantSample: true,
      sampleAddress: 'Skrita ulica 77, 4000 Kranj',
      sitePhotoDataUrl: validPhoto,
      consentPrivacy: true,
    },
  });
  const fotoId = rPhotoOk.payload?.inquiry?.id || '';
  ok(rPhotoOk.code === 200 && /^POV-[0-9A-F]{8}$/.test(fotoId) && rPhotoOk.payload?.inquiry?.hasSitePhoto === true && rPhotoOk.payload?.inquiry?.sitePhotoDataUrl === validPhoto, 'v1.7: veljavna fotografija objekta (JPEG base64) se varno shrani ob povpraševanju');

  const rPhotoEvil = await callStore('POST', {}, {
    action: 'inquiry.submit',
    inquiry: {
      customerName: 'Test XSS',
      phone: '041 000 000',
      lengthMm: 4000,
      widthOrHeightMm: 3000,
      sitePhotoDataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      consentPrivacy: true,
    },
  });
  ok(rPhotoEvil.code === 200 && rPhotoEvil.payload?.inquiry?.sitePhotoDataUrl === '' && rPhotoEvil.payload?.inquiry?.hasSitePhoto === false, 'v1.7: nevarna SVG/XSS priponka v sitePhotoDataUrl je strogo zavrnjena in počiščena');

  await callStore('POST', {}, { action: 'inquiry.status', id: fotoId, status: 'v obdelavi', sampleSent: true }, officeToken);
  await callStore('POST', {}, {
    action: 'share.save',
    shareId: testShareId,
    snapshot: { sourceInquiryId: fotoId, project: { name: 'Terasa Novak' }, offer: { total: 3450 }, arabaCfg: { iban: 'SI11 0201 0000 0000 000', reference: 'SI00 000020260001' } },
  }, officeToken);

  const rTrack = await callStore('POST', {}, { action: 'inquiry.track', id: fotoId.toLowerCase() });
  const trackStr = JSON.stringify(rTrack.payload || {});
  ok(
    rTrack.code === 200 &&
    rTrack.payload?.tracking?.maskedCustomer === 'M. N.' &&
    rTrack.payload?.tracking?.status === 'ponudba pripravljena' &&
    rTrack.payload?.tracking?.hasQuoteReady === true &&
    !!rTrack.payload?.tracking?.sampleSentAt &&
    !trackStr.includes('041 999 111') &&
    !trackStr.includes('matej.skrito') &&
    !trackStr.includes('Skrita ulica') &&
    !trackStr.includes(testShareId) &&
    !trackStr.includes('3450'),
    'v1.7: javno sledenje POV-... vrne status in odpremo vzorca BREZ osebnih podatkov, BREZ cen in BREZ tajnega shareId'
  );

  await callStore('POST', {}, {
    action: 'workorder.save',
    workorder: { id: testPhotoWorkOrderId, sourceInquiryId: fotoId, installer: 'Igor Lozar', customer: 'Matej Novak' },
  }, officeToken);
  await callStore('POST', {}, {
    action: 'workorder.complete',
    id: testPhotoWorkOrderId,
    handover: {
      signerName: 'Matej Novak', installer: 'Igor Lozar',
      checklist: [
        'Padec terase ≥ 1 % (1 cm/m) in odvodnjavanje preverjeno',
        'Pri prečnem padcu: čelni rez 5° + spodnje izvrtine Ø 4,2 mm na 50 mm od roba',
        'Notranje ALU ojačitve vstavljene (Romb/Kubo) in predvrtanje Ø 4,2–4,5 mm',
        'Dilatacije upoštevane (reže 4–6 mm, stena ≥ 10 mm, temp. montaže ≥ +5 °C)',
        'Objekt očiščen in predan naročniku brez pripomb',
      ], sigData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
    },
  });
  const rTrackFinal = await callStore('POST', {}, { action: 'inquiry.track', id: fotoId });
  ok(
    rTrackFinal.code === 200 && rTrackFinal.payload?.tracking?.status === 'zaključeno' && rTrackFinal.payload?.tracking?.hasWorkOrder === true,
    'v1.7: izdaja naloga in podpis primopredaje samodejno posodobita povpraševanje v fazo zaključeno'
  );
}

console.log(`\nWOODCORE & 3-PORTALI: ${passed} uspelih, ${failed} padlih.`);
process.exit(failed ? 1 : 0);
