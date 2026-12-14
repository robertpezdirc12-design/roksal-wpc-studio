// Skupni pomozni modul za teste, ki rabijo tekoč streznik.
//
// Tezava, ki jo resuje: testi so imeli privzeti naslov http://127.0.0.1:8016,
// kar je delovalo lokalno, v CI pa je port prazen -> test pade. E2E si je
// streznik zagnal sam; ostali testi ne. Tu je ista logika na enem mestu.
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';


// Ce test vrže izjemo (npr. streznik se ne zazene, brskalnik se ne odpre),
// jo izpisi kot ::error anotacijo - sicer v CI ni vidna, ker dnevnikov ni.
function anotiraj(vrsta, e) {
  const sp = (e && (e.stack || e.message)) ? String(e.stack || e.message) : String(e);
  console.error(`::error::${vrsta}: ${sp.replace(/\n/g, ' ').slice(0, 900)}`);
}
process.on('uncaughtException', (e) => { anotiraj('Neulovljena izjema', e); process.exit(1); });
process.on('unhandledRejection', (e) => { anotiraj('Zavrnjen promise', e); process.exit(1); });

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Preverjamo /api/ai/health, ne strani: health odgovori takoj, ko streznik
// poslusa, medtem ko /izris/terasa lahko se caka na gradnjo sveznja. E2E
// uporablja isto pot - zato je preverjanje enako.
async function ziv(base) {
  try { const r = await fetch(base + '/api/ai/health'); return r.ok; }
  catch (e) { return false; }
}

// Preveri, kaj streznik vrne za stran - za diagnostiko v CI.
export async function pregledStrani(base, pot = '/izris/terasa') {
  try {
    const r = await fetch(base + pot, { redirect: 'manual' });
    const t = await r.text();
    return { status: r.status, dolzina: t.length, zacetek: t.replace(/\s+/g, ' ').slice(0, 300) };
  } catch (e) { return { napaka: String(e).slice(0, 200) }; }
}

// Vrne { base, ustavi }. Ce streznik ze tece, ga ne zazene in ga tudi ne ustavi.
//
// Vsak test dobi SVOJ port (spremenljivka okolja TEST_PORT ali privzeto po
// imenu testa). Zakaj: vsi testi so prej ciljali isti port 8016; v CI se je
// zgodilo, da je prejsnji streznik ob koncu teste se ni sprostil in je
// naslednji test nasel "zivec" streznik v polomljenem stanju - zato je
// vedno padel tocno PRVI test za E2E, ne glede na to, kateri je bil.
// Loceni porti to odpravijo: nobene odvisnosti med testi.
export async function zagotoviStreznik(podan) {
  const privzet = 'http://127.0.0.1:' + (process.env.TEST_PORT || '8016');
  const base = (podan || privzet).replace(/\/$/, '');
  if (await ziv(base)) return { base, ustavi: () => {} };
  const port = new URL(base).port || '8016';
  console.log(`Strežnik ne teče na ${base} – zaganjam server.cjs na portu ${port} …`);
  const proc = spawn(process.execPath, ['server.cjs'], {
    cwd: projectRoot, stdio: 'ignore',
    env: { ...process.env, PORT: port, NODE_ENV: 'test' },
  });
  for (let i = 0; i < 240; i++) {
    if (await ziv(base)) return { base, ustavi: () => { try { proc.kill(); } catch (e) { /* tiho */ } } };
    await sleep(250);
  }
  try { proc.kill(); } catch (e) { /* tiho */ }
  throw new Error(`Strežnik se ni zagnal na ${base}`);
}

// Odpri stran in POCAKAJ na konfigurator, namesto fiksnega sleepa.
//
// Zakaj: testi so imeli fiksni setTimeout(2400) za "stran se je nalozila".
// Lokalno zadostuje, v pocasnem CI pa ne - ce se JS se ni izvedel, .cp-stepper-btn
// ne obstaja, klik ne naredi nic in vse nadaljnje kontrole padejo z undefined.
// Cakanje na element je pravilno: hitrejse lokalno, zanesljivo v CI.
export async function odpriKonfigurator(page, base, pot = '/izris/terasa') {
  await page.goto(base + pot, { waitUntil: 'domcontentloaded', timeout: 90000 });
  try {
    await page.waitForSelector('.cp-stepper-btn', { timeout: 90000 });
  } catch (e) {
    // Diagnostika: povej, KAJ je stran dejansko prikazala, ne le da je cakanje
    // poteklo. Brez tega je napaka v CI nevidna (dnevniki niso dostopni).
    const stanje = await page.evaluate(() => ({
      naslov: document.title,
      telo: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400),
      imaApp: !!document.querySelector('#app, .cp-shell, .cp-header'),
      stepper: document.querySelectorAll('.cp-stepper-btn').length,
      napake: window.__napake || null,
    })).catch(() => ({}));
    console.error('DIAGNOSTIKA odprtja:', JSON.stringify(stanje));
    throw e;
  }
  // Pocakaj, da se izrise prvi zavihek (stepper se izrise pred vsebino).
  await page.waitForFunction(
    () => document.querySelectorAll('.cp-stepper-btn').length >= 3,
    { timeout: 90000 },
  );
  return true;
}

// Klikni zavihek po imenu in pocakaj, da postane aktiven.
export async function klikniZavihek(page, vzorec) {
  const ok = await page.evaluate((vz) => {
    const re = new RegExp(vz);
    const b = [...document.querySelectorAll('.cp-stepper-btn')].find((x) => re.test(x.textContent));
    if (!b) return false;
    b.click();
    return true;
  }, vzorec);
  await new Promise((r) => setTimeout(r, 600));
  return ok;
}
