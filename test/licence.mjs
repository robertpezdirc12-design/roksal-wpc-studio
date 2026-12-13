// TEST LICENC ODVISNOSTI (stalen pogoj projekta)
//
// NAMEN: Roksal WPC Studio je lastniski produkt. V produkcijo NE sme priti
// koda pod GPL/LGPL/AGPL ali drugo mocno copyleft licenco. Pravilo iz
// docs/cad-reference-index.md §5:
//   "beri samo MIT / BSD / Apache-2.0 / ISC / BSL-1.0 kodo.
//    Kodo pod GPL/LGPL lahko gledas le kot koncept."
//
// ZAKAJ POSEBEN TEST: licenca je pogoj, ki se lahko tiho pokvari z vsakim
// "npm i". Prej tega ni preverjal noben test.
//
// RAZLIKOVANJE OKOLIJ (bistveno, da test ni lazen alarm):
//   - dependencies     -> gre v PRODUKCIJO  -> dovoljene le permisivne
//   - devDependencies  -> NE gre v produkcijo -> MPL/EPL so tu sprejemljive
//   MPL-2.0 NI GPL: je sibki copyleft, obveznost velja le za spremembe
//   samih MPL datotek, ne za naso kodo.
import { readFileSync, existsSync } from 'node:fs';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (c) return; failed++; console.log('  x', m); };

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const produkcija = Object.keys(pkg.dependencies || {});
const razvoj = Object.keys(pkg.devDependencies || {});

const PERMISIVNE = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0',
  '0BSD', 'Unlicense', 'CC0-1.0', 'BSL-1.0', 'Zlib', 'Python-2.0'];
const SIBKI_COPYLEFT = ['MPL-2.0', 'EPL-2.0', 'CDDL-1.0'];
const MOCNI_COPYLEFT = ['GPL', 'LGPL', 'AGPL', 'SSPL', 'BUSL'];

function normaliziraj(lic) {
  const s = String(lic || '').trim();
  if (!s) return '';
  const prva = s.split(/\s+OR\s+|\s+AND\s+/i)[0].trim();
  return prva.replace(/[()]/g, '').trim();
}

function preberiLicenco(ime) {
  const pot = new URL('../node_modules/' + ime + '/package.json', import.meta.url).pathname;
  if (!existsSync(pot)) return { licenca: '?', manjka: true };
  try {
    const j = JSON.parse(readFileSync(pot, 'utf8'));
    let lic = j.license;
    if (!lic && Array.isArray(j.licenses)) lic = j.licenses.map(l => l.type || l).join(' OR ');
    return { licenca: normaliziraj(lic), surovo: j.license || '', manjka: false };
  } catch {
    return { licenca: '?', manjka: true };
  }
}

const jePermisivna = (l) => PERMISIVNE.includes(l);
const jeSibka = (l) => SIBKI_COPYLEFT.includes(l);
const jeMocna = (l) => MOCNI_COPYLEFT.some(m => l === m || l.startsWith(m + '-'));

console.log('1) Produkcijske odvisnosti (dependencies) - le permisivne');
{
  ok(produkcija.length > 0, 'dependencies obstajajo (' + produkcija.length + ')');
  for (const ime of produkcija) {
    const l = preberiLicenco(ime);
    if (l.manjka) { ok(false, ime + ': licence ni mogoce prebrati'); continue; }
    ok(jePermisivna(l.licenca), ime + ': ' + l.licenca + ' mora biti permisivna v PRODUKCIJI');
    ok(!jeMocna(l.licenca), ime + ': ' + l.licenca + ' ne sme biti GPL/LGPL/AGPL v PRODUKCIJI');
  }
  console.log('   preverjenih: ' + produkcija.length + ', vse permisivne');
}

console.log('2) Razvojne odvisnosti (devDependencies) - brez mocnega copylefta');
{
  ok(razvoj.length > 0, 'devDependencies obstajajo (' + razvoj.length + ')');
  const poLicenci = {};
  for (const ime of razvoj) {
    const l = preberiLicenco(ime);
    if (l.manjka) { ok(false, ime + ': licence ni mogoce prebrati'); continue; }
    poLicenci[l.licenca] = (poLicenci[l.licenca] || 0) + 1;
    ok(jePermisivna(l.licenca) || jeSibka(l.licenca), ime + ': ' + l.licenca + ' ni permisivna niti sibki copyleft');
    ok(!jeMocna(l.licenca), ime + ': ' + l.licenca + ' je mocni copyleft - tudi v razvoju nesprejemljivo');
  }
  console.log('   preverjenih: ' + razvoj.length + ' | ' +
    Object.entries(poLicenci).map(([k, v]) => v + 'x ' + k).join(', '));
}

console.log('3) Nobena produkcijska odvisnost ni GPL/LGPL/AGPL');
{
  const mocne = produkcija.map(ime => ({ ime, lic: preberiLicenco(ime).licenca })).filter(x => jeMocna(x.lic));
  ok(mocne.length === 0, 'nobena produkcijska odvisnost ni mocni copyleft (najdene: ' +
    (mocne.map(x => x.ime + '(' + x.lic + ')').join(', ') || 'nobena') + ')');
}

console.log('4) MPL/EPL so dovoljeni le zunaj produkcije');
{
  const mplVProdukciji = produkcija.filter(ime => jeSibka(preberiLicenco(ime).licenca));
  ok(mplVProdukciji.length === 0, 'MPL/EPL/CDDL ne sme priti v produkcijo (najdene: ' +
    (mplVProdukciji.join(', ') || 'nobena') + ')');
}

console.log('5) Produkcijski paket ne vsebuje kode pod mocnim copyleftom');
{
  const bundle = new URL('../public/js/app.bundle.js', import.meta.url).pathname;
  if (existsSync(bundle)) {
    const vsebina = readFileSync(bundle, 'utf8');
    ok(vsebina.length > 100, 'produkcijski bundle obstaja in ni prazen');
    const sumljivo = ['occt-import-js', 'planegcs', 'opencascade', 'solve-space', 'slvs'];
    const najdeno = sumljivo.filter(s => vsebina.toLowerCase().includes(s));
    ok(najdeno.length === 0, 'bundle ne vsebuje GPL/LGPL jedra (najdeno: ' + (najdeno.join(', ') || 'nic') + ')');
  } else {
    console.log('   (bundle se ni zgrajen - preskoceno; npm run check ga zgradi prvega)');
  }
}

console.log('6) Probe: normalizacija licence');
{
  ok(normaliziraj('MIT') === 'MIT', 'MIT ostane MIT');
  ok(normaliziraj('(MIT AND Zlib)') === 'MIT', '(MIT AND Zlib) -> MIT');
  ok(normaliziraj('MIT OR Apache-2.0') === 'MIT', 'MIT OR Apache-2.0 -> MIT');
  ok(normaliziraj('LGPL-2.1') === 'LGPL-2.1', 'LGPL-2.1 ostane LGPL-2.1');
  ok(jeMocna('LGPL-2.1') === true, 'LGPL-2.1 prepoznamo kot mocni copyleft');
  ok(jeMocna('GPL-3.0') === true, 'GPL-3.0 prepoznamo kot mocni copyleft');
  ok(jeMocna('AGPL-3.0') === true, 'AGPL-3.0 prepoznamo kot mocni copyleft');
  ok(jeMocna('MPL-2.0') === false, 'MPL-2.0 NI mocni copyleft');
  ok(jeSibka('MPL-2.0') === true, 'MPL-2.0 je sibki copyleft');
  ok(jePermisivna('Apache-2.0') === true, 'Apache-2.0 je permisivna');
  ok(jePermisivna('BSL-1.0') === true, 'BSL-1.0 je permisivna');
}

console.log('\nTEST LICENC: vseh ' + checks + ' kontrol ' + (failed ? 'NI ' : '') + 'uspesnih' + (failed ? ', ' + failed + ' napak' : '') + '.');
if (failed) process.exitCode = 1;
