# Kako izboljšati lastni CAD v ROKSAL WPC STUDIO s pomočjo drugih CAD-programov

**Vrsta dokumenta:** raziskovalno poročilo + **izvedbeni dnevnik**
**Datum:** 13. 12. 2026 (zapiski izvedbe do 2026-12-12)
**Obseg pregleda:** celoten `js/` (34.406 vrstic v 62 modulih), `test/` (36 testnih datotek), `package.json`, `LICENSE`, ter javna dokumentacija in licence petih CAD-sistemov + JS-ekosistema

> **OPOMBA O STANJU (2026-12-12):** dokument je bil prvotno **samo raziskava brez sprememb kode**. Zdaj je **izvedbeni dnevnik**: vsaka točka, ki je bila izvedena, je zapisana v istem poglavju z **izmerjenimi** številkami. Točke, ki ostajajo odprte, so označene izrecno — z razlogom, ne z molkom.

**Oznake dokazov v tem dokumentu:**
- **DEJSTVO** — neposredno preverjeno v kodi ali uradnem viru (navedena datoteka/vrstica ali URL)
- **UGOTOVITEV** — rezultat moje analize nad dejstvi
- **PREDLOG** — priporočilo
- **DOMNEVA** — ni dokazano, potrebno preveriti
- **NEPREVERJENO** — ni bilo mogoče potrditi

> **Pomembno (posodobljeno 2026-12-12):** prvotno v tem okolju **ni bilo nobenega CAD-programa**. Med izvedbo je bilo nameščeno **pravo CAD jedro — OpenCASCADE (OCP/OCCT)** — skupaj z **ezdxf 1.4.5**, **steputils** in **cadquery-ocp**. Zato trditve o **B-Rep STEP** in **DXF** niso več le iz dokumentacije, ampak **izmerjene na pravem jedru** (npr. kocka 1000×100×50 → 1 telo, 6 ploskev, volumen natanko 5 000 000 mm³, `BRepCheck` VELJAVEN). Trditve o FreeCADu, LibreCADu, QCAD-u in SolveSpaceu ostajajo **iz dokumentacije**, ker teh programov v okolju ni — in to je izrecno označeno.

---

## 0. POVZETEK V ENEM ODSTAVKU

Roksalov CAD **ni** poenostavljena risalna aplikacija — je zrel, dobro testiran parametrični generator s korektno numeriko v ključnih mestih (zaokroževanje verig, enakomerna polja) in nadpovprečno izvozno podporo (GLB, USDZ, IFC, STEP – zdaj tudi pravi B-Rep s trdnimi telesi). Njegova **prava meja ni 2D risanje, ampak odsotnost pravega 3D telesa**: vsak element je `<škatla L×W×H + pozicija + Euler rotacija>`, profili pa so pravokotniki `boardWidth × boardThick`, ne dejanski prerezi. Iz tega izhaja, da Roksal **ne more** računati poševnih rezov, izrezov, spojev in kolizij — vse to so posledice, ki jih 3D telo omogoča samo po sebi. Priporočena pot ni prehod na zunanji CAD, temveč **tri neodvisne, samostojne implementacije**: (1) pravi 2D prerez profila + robustne boolean operacije (Clipper2, BSL-1.0 → implementacija lastne), (2) ekstruzija prereza po poti za 3D telo, (3) reševalnik omejitev po vzoru PlaneGCS (BSD-3 lastna implementacija, ne LGPL kopija). Zunanji CAD ostane **samo referenca in testni laboratorij**, nikoli produkcijska odvisnost.

**STANJE IZVEDBE (2026-12-12).** Vse tri samostojne implementacije so **narejene in izmerjene**: (1) pravi 2D prerez + robustne boolean operacije (`@flatten-js`, MIT), (2) prizmatično 3D telo z vbočitvami (utor ročaja), (3) reševalnik omejitev po vzoru PlaneGCS (lastna LM implementacija, brez LGPL). Poleg tega: **pravi B-Rep STEP** (`MANIFOLD_SOLID_BREP`, preverjen v OpenCASCADE), **CNC konture razreza** (DXF/SVG, preverjene z ezdxf) in **FAZA 7 — analitično preverjanje** (71 kontrol, 0 odstopanj), ki je med izvajanjem ujelo **resnično napako: obrnjene trikotnike** (8 od 12 pri kocki), zdaj odpravljeno.

**Licenčna disciplina je od 2026-12-13 strojno preverjena** (`test/licence.mjs`, 39 kontrol v `npm run check`): prebere `package.json` in `node_modules/*/package.json` vsake odvisnosti. V produkcijo sme le permisivna licenca, v razvoju je dovoljen tudi šibki copyleft (MPL-2.0 pri `@axe-core/puppeteer`, ki ni v bundlu in ni v CI), GPL/LGPL/AGPL pa nikjer. Preverjeno, da test res pade (simulirana GPL-3.0 v produkciji in LGPL-2.1 v razvoju sta bili ujeti).

**Kaj ostaja odprto — pošteno:** (a) **G-koda**, ker zahteva podatke o stroju (format, premer orodja, tolerance) — brez njih bi bili parametri izmišljeni; (b) **katalog prerezov** za vseh 40 profilov — a to **ni ovira**, ker ročni vnos prereza obstaja in deluje (Pisarna → Cenik → »Oblika prereza«); (c) **MOŽNOST D** (AI-agent + FreeCAD), označena kot prihodnja nadgradnja in **nepreverjena**. Zunanji CAD ostane **samo referenca**, nikoli produkcijska odvisnost.

---

## 1. FAZA 1 — DEJANSKO STANJE ROKSALOVEGA CAD-a

### 1.1 Arhitektura

**DEJSTVO** — `package.json`: `"type": "module"`, `"private": true`, `"license": "UNLICENSED"`. Odvisnosti: `esbuild 0.28.2`, `pg ^8.23.1`. Dev: puppeteer, jsdom, sharp, axe-core. **Ni nobene CAD/CAM knjižnice.**

**DEJSTVO** — Velikosti modulov (`wc -l js/*.js`):

| Modul | Vrstic | Vloga |
|---|---|---|
| `portals.js` | 6.227 | portal stranke + konfigurator |
| `main.js` | 2.547 | aplikacijsko ogrodje |
| `wpcfence.js` | 1.979 | geometrija ograj |
| `copilot.js` | 1.390 | AI pomočnik |
| `deck.js` | 1.076 | geometrija teras |
| `pisarna.js` | 1.047 | poslovni portal |
| `export.js` | 1.007 | DXF/STEP/STL/3MF/GLB/USDZ/IFC/XLSX |
| `model3d.js` | 989 | 3D model in izris |
| `facade.js` | 751 | fasade in napušči |
| `stairs.js` | 534 | stopnice |
| `geometry.js` | **248** | **geometrijsko jedro** |

**UGOTOVITEV** — Geometrijsko jedro je samo **248 vrstic**. To ni pomanjkljivost samo po sebi (jedro je lahko kompaktno), a pomeni, da v njem **ni** prostora za B-Rep, triangulacijo, reševanje omejitev ali robustne booleane. Vse zahtevnejše operacije so implementirane ad-hoc v generatorjih.

---

### 1.2 A. Geometrijsko jedro (`js/geometry.js`)

**DEJSTVO** — Izvožene funkcije (vrstice 2–245): vektorske operacije (`V, add, sub, mul, dot, cross, len, dist, mid, norm, perp, lerp`), `rot`, `ang`, `normalizeAngle`, `segDist`, `segIntersect`, `lineIntersect`, `polyArea`, `polyLen`, `bbox`, `bboxUnion`, `bboxPad`, `arcFrom3`, `niceGrid`, `toUnit`, `fromUnit`, `fmtLen`, `fmtNum`, `parseLen`, `parseCoord`, `slopeInfo`, `internalAngle`, `gaussianSolve`, `homographyFrom4`, `applyH`, `similarityFrom2`, `applySim`.

**Vse je 2D** (razen `gaussianSolve` in homografije za kalibracijo fotografij). **Ni nobene 3D vektorske matematike, ni matrik 4×4, ni kvaternionov** v jedru.

#### 1.2.1 Numerične tolerance — konkretna ranljivost

**DEJSTVO** — `js/geometry.js:43` in `:54`:
```js
export function segIntersect(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;   // ← absolutna toleranca
```
in `:46`:
```js
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
```

**UGOTOVITEV (pomembna):** `den = cross(r, s)` je **produkt dveh dolžin** — torej ima enoto mm². Pri WPC koordinatah (do ~50.000 mm, npr. 12 m ograja) je `den` reda 10⁶–10⁸ za skoraj vzporedne odseke in reda 10⁰ za skoraj pravokotne. Prag `1e-9` je torej:
- pri **skoraj vzporednih** odsekih **premajhen** → lahko vrne `null` še takrat, ko bi presečišče obstajalo znotraj razumne tolerance;
- hkrati je **neodvisen od merila** → enaka geometrija, pomanjšana za faktor 1000, se obnaša drugače.

To je klasična napaka absolutnega epsilon-praga. Profesionalna jedra (OCCT, Clipper2) tega ne rešujejo z "boljšim epsilon", ampak z **eksaktno aritmetiko** (glej §2.2 in §3.1).

**DEJSTVO** — `js/geometry.js:96` (`arcFrom3`): enak vzorec, `if (Math.abs(d) < 1e-9) return null;` za kolinearnost treh točk.

**DEJSTVO — popravek: pivotiranje JE implementirano.** `js/geometry.js:205–207`:
```js
let piv = col;
for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
if (Math.abs(M[piv][col]) < 1e-12) return null;
```

**UGOTOVITEV:** `gaussianSolve` **ima** pivotiranje po največji absolutni vrednosti (partial pivoting) — to je korektno in stabilno. **Moja prva opomba, da pivotiranja ni, je bila napačna in jo umikam.** Absolutni prag `1e-12` je tu **bistveno manj problematičen** kot pri `segIntersect`, ker gre za matriko koeficientov (brez enote mm²) in ne za produkt dolžin.

~~**NEPREVERJENO** — ali te tolerance v praksi povzročajo vidne napake.~~ **→ IZMERJENO (2026-12-12), glej §7 test 9b.** Test `test/faza7.mjs` izvede **1000 parov odsekov** z naključnimi koti 0–1° in dolžinami 100–12 000 mm (deterministični generator, ponovljivo) ter **200 parov pri koordinatah do 10⁶ mm**. Izid: **0 izgubljenih presečišč**, relativna napaka **≤ 1e-9**, torej **znotraj merila ±0,5 mm**. Absolutne tolerance v praksi **ne povzročajo vidnih napak** — domneva je ovržena. Skupaj z meritvami iz P0-3 (`test/tolerance.mjs`, 22 kontrol, relativna napaka homografije ~1e-16 pri merilih 100 … 10⁷) je vprašanje iz §1.2.1 **zaključeno: poseg ni potreben**, testi pa so zaščita, če bi se stanje poslabšalo.

#### 1.2.2 Kar je v jedru **korektno** (ne popravljati)

**DEJSTVO** — `js/dims.js:70–82`, `roundChain()`:
```js
const total = Math.round(values.reduce((s, v) => s + v, 0));
const floors = values.map(v => Math.max(0, Math.floor(v)));
const res = floors.slice();
let rest = total - floors.reduce((s, v) => s + v, 0);
const order = values.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => (b.f - a.f) || (b.i - a.i));
for (const { i } of order) { if (rest <= 0) break; res[i] += 1; rest--; }
```

**UGOTOVITEV** — to je **metoda največjih ostankov** (largest remainder / Hare quota) z determinističnim razbijalcem enakosti. Rezultat se **natanko** sešteje v zaokroženo vsoto. To je pravilen pristop in ga imajo tudi profesionalni sistemi. **Ne spreminjati.**

**DEJSTVO** — `js/wpcfence.js:98–105` komentar v kodi:
```
// ENAKOMERNA POLJA CEZ CELOTEN ODSEK: vrata stojijo na mejah polj.
// Tako so vsa polja enaka in se verige kotov zapirajo natanko do skupne kote
// (npr. 8400 − 1000 vrat = 4 × 1850; 5200 = 3 × 1733,33 -> 1733 + 1733 + 1734).
```
**UGOTOVITEV** — to je pravilna konstrukcijska odločitev: polja se delijo enakomerno, ostanek se porazdeli. Isti problem kot pri `roundChain`. **Ne spreminjati.**

**DEJSTVO** — `test/tocnost.mjs` (36 testnih datotek skupaj) vsebuje "avdicijo točnosti" s pravili: (1) verige kot se zaprejo, (2) vsaka izpisana vrednost = zaokrožena dejanska razdalja ±1 mm, (3) vsote razponov = dolžini odsekov.

**UGOTOVITEV** — Roksal ima **že zgrajeno** osnovo za empirično preverjanje geometrije. To je redko in dragoceno; pomeni, da je nadgradnja merljiva, ne ugibanje.

---

### 1.3 B. 2D CAD

**DEJSTVO** — `js/editor.js:62`:
```js
const snapSettings = { end: true, mid: true, center: true, inter: true, perp: true, grid: true, nearest: false };
```
Snap ima: končne točke, sredine, središča, **presečišča**, pravokotnice, mrežo, najbližjo točko (privzeto izklopljena).

**UGOTOVITEV** — Snap je **funkcionalno popoln za 2D risanje**. Tu ni velike vrzeli. Presečišča se izračunajo z `segIntersect` (glej §1.2.1 — deduje tolerančno ranljivost).

**DEJSTVO** — `js/dims.js:10–54`: tipi kot `h`, `v`, `aligned`, `angle`, `radius`, `diameter`, `elev`, `chain`, `section`, `detail`. Torej: vodoravne, navpične, poravnane, kotne, premerne, višinske, **verižne** kote, ter oznake prereza in detajla.

**UGOTOVITEV** — Tipologija kot je **bogata in ustrezna** gradbeništvu. Manjka le **samodejno razporejanje mer** (izogibanje prekrivanju) — to je optimizacijski problem, ne geometrijski.

#### 1.3.1 DXF izvoz — **ni skladen s specifikacijo** (najresnejša ugotovitev v 2D)

**DEJSTVO** — `js/export.js:23–62`:
```js
export function exportDXF(viewId = null, download = true) {
  const views = viewId ? [state.views.find(v => v.id === viewId)] : state.views;
  let out = dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES');
  ...
  out += dxfPair(0, 'ENDSEC') + dxfPair(0, 'EOF');
```

**UGOTOVITEV** — Izvoz vsebuje **samo** `SECTION/ENTITIES`. Manjka:
1. **`HEADER` sekcija z `$ACADVER`** — brez nje je verzija DXF nedoločena; večina odjemalcev privzeto domneva najstarejšo (R12) ali zavrne datoteko.
2. **`TABLES` sekcija** — brez `LTYPE`, `LAYER`, `STYLE`. Entitete se sklicujejo na sloje (`code 8`), ki v tabeli **ne obstajajo**.
3. **`BLOCKS` sekcija** — prazna, a običajno obvezna.
4. **Enota risbe** — brez `$INSUNITS` ni jasno, ali so koordinate mm ali m.

**DEJSTVO** — Entitete uporabljajo `LWPOLYLINE` (code 90/70/10/20), ki je **R14+ entiteta**. Če odjemalec domneva R12 (ker ni `$ACADVER`), `LWPOLYLINE` **ne bo prebran**.

**UGOTOVITEV** — To pomeni, da Roksalov DXF **lahko odpove v poljubnem CAD-programu**, čeprav vsebina obstaja. To je hkrati **najcenejša in najbolj opazna izboljšava v celotnem poročilu**: dodati `HEADER` (`$ACADVER = AC1015`, `$INSUNITS = 4`), `TABLES` z LTYPE/LAYER in `BLOCKS`. Zahtevnost: **nizka**. Korist: DXF odpre vsak CAD.

**DEJSTVO (še resneje, kot sem sprva domneval)** — `test/izvoz.mjs:21–36`:
```js
const dxf = exportDXF('wf-plan');
ok(dxf.startsWith('0\nSECTION') && dxf.trim().endsWith('EOF'), 'DXF: veljavna struktura');
const ents = parseDXF(dxf);           // ← Roksalov LASTNI parser
...
const imported = importDXFText(dxf);  // ← spet Roksalov parser
```

**UGOTOVITEV (bistvena):** Test preverja DXF **izključno z Roksalovim lastnim parserjem** — krožno (izvoz → lastni uvoz). Test **nikoli ne odpre datoteke v tujem CAD-u**. Zato test **uspe** tudi, če datoteka ni skladna s specifikacijo, ker njen lastni parser ne potrebuje `HEADER`/`TABLES`. To je past "test sebe samega": Roksalov parser bere natanko to, kar Roksalov pisalec napiše.

**POSLEDICA:** Trditev "DXF je veljaven" v `test/izvoz.mjs` je **nedokazana**. DXF lahko odpove v FreeCAD/LibreCAD/AutoCAD, vsi testi pa bodo še naprej zeleni.

---

### 1.3.1a IZMERJENO (13. 12. 2026) — Roksalovega DXF-a ne odpre noben pravi CAD

**Metoda:** z zunanjim orodjem **ezdxf 1.4.5** (MIT), ki ni povezan z Roksalom, sem poskusil prebrati `exportDXF()` izhod.

**DEJSTVO — meritev:**
```
$ python3 -c "import ezdxf; ezdxf.readfile('/tmp/roksal.dxf')"
NAPAKA TIPA: DXFStructureError
missing 'AcDbPolyline' subclass in LWPOLYLINE(#None)
```

**DEJSTVO (vzrok):** ezdxf za `LWPOLYLINE` zahteva **subclass marker** `100 AcDbEntity` + `100 AcDbPolyline`. Roksal piše samo:
```
LWPOLYLINE
  8
L-STEBRI
 90
4
 70
1
 10 ...
```
Brez `100` markerjev. To ni stvar okusa — struktura entitete **ni veljavna po specifikaciji**.

**UGOTOVITEV — popravek prejšnje ocene:** v tem poročilu sem trdil, da je glavna težava *odsotnost* sekcij `HEADER`/`TABLES`/`BLOCKS`. To je res, a **ni prva ovira**. Prva ovira je, da je **vsaka posamezna entiteta** sama po sebi neveljavna. Tudi če bi dodali vse sekcije, datoteka ne bi bila berljiva.

**Nadaljnji DEJSTVI:**
- `$ACADVER` v Roksalovem izhodu: **0 pojavitev**
- Sekcije v Roksalovem izhodu: **1** (`ENTITIES`); v veljavnem R2010 DXF jih je **5** (`HEADER`, `CLASSES`, `TABLES`, `BLOCKS`, `ENTITIES`)

**Obratna smer — kar Roksal **zna** (DEJSTVO):** pravi DXF, ki ga je zapisal ezdxf, Roksalov `parseDXF` **prebere pravilno** (4 točke, `closed`, sloj, ploščina 6.000.000 mm²). Bralec je torej **boljši od pisalca** — kar je pomembno, ker pomeni, da popravek izvoza ne potrebuje popravka uvoza.

**Razkrita druga napaka (DEJSTVO):** `parseDXF` je bral entitete **iz sekcije `BLOCKS`** enako kot iz `ENTITIES`. V pravem DXF so v `BLOCKS` definicije simbolov velikosti ~1 enote (`_ARCHTICK`, `_CLOSEDFILLED`). Roksal jih je uvozil kot risbo: namesto **1** prave entitete je prebral **3**, z oglišči kot `{x:-0,5, y:0,5}`.

**Popravljeno in preverjeno (13. 12. 2026):**
1. `js/export.js` — `parseDXF` zdaj sledi sekcijam in bere **samo iz `ENTITIES`** (datoteke brez sekcij še vedno bere, zaradi združljivosti s starejšimi izvozi).
2. `test/izvoz.mjs` — dodan razdelek **8b "TUJ DXF"** s pritrditvenimi datotekami, ki jih Roksal ni zapisal (`test/fixtures/tuj-dxf.dxf`, `tuj-dxf-z-bloki.dxf`, zapisani z ezdxf 1.4.5).
3. Test je **pred popravkom padel** (3 entitete namesto 1), **po popravku** je 55/55 zelenih; celoten `npm run check` brez napak.

**P0-1 REŠENO (13. 12. 2026) — DXF izvoz je zdaj veljaven in preverjen z zunanjim bralnikom.**

Novi pisalec (`js/export.js`, `exportDXF`) piše 4 sekcije namesto 1:

| Element | Prej | Zdaj |
|---|---|---|
| Sekcije | 1 (`ENTITIES`) | **4** (`HEADER`, `TABLES`, `BLOCKS`, `ENTITIES`) |
| `$ACADVER` | — | `AC1015` (R2000) |
| `$INSUNITS` | — | `4` (mm) |
| `$EXTMIN` / `$EXTMAX` | — | obseg risbe |
| Subclass `100` | — | `AcDbLine`, `AcDbPolyline`, `AcDbCircle`, `AcDbArc`, `AcDbText` |
| `LTYPE` / `LAYER` / `STYLE` | — | `CONTINUOUS`, vsi sloji, `STANDARD` |
| `BLOCKS` | — | `*Model_Space`, `*Paper_Space` |
| Handleji (`5`) | — | enolični, monotono naraščajoči |

**Meritev z ezdxf 1.4.5 (MIT):**
```
ezdxf.readfile('roksal-dxf.dxf')
  dxfversion: AC1015      INSUNITS: 4
  audit: 0 errors, 0 fixes
  Counter({'LWPOLYLINE': 79, 'LINE': 33, 'TEXT': 21, 'CIRCLE': 9})
```

**Tri napake, odkrite med popravkom (vse so bile resnične, ne teoretične):**

1. **Podvojeni handleji.** Prva različica je števec resetirala pri vsaki tabeli, zato je ezdxf javil 7 × `non-unique entity handle #10` in audit je moral 7 napak **popravljati**. Popravljeno z enim monotonim števcem.
2. **Šumniki v besedilu.** Roksal piše `č/š/ž`, DXF R2000 pa je **enobajtni** format. UTF-8 vsebino bralnik (privzeto cp1252) prikaže kot `Å¡`. **Izmerjeno:** `'ODSEK 1 Â· 5000 mm'`. Popravljeno: besedilo se pred izpisom preslika v ASCII (`c/s/z`, `·`→`-`). Zdaj: `'ODSEK 1 - 5000 mm'`, 0 od 21 besedil z ne-ASCII znaki.
3. **Moj lastni test je bil trikrat napačen** (regex s presledki `  5`, pričakovanih 5 sekcij namesto 4, napačna pričakovana širina). Popravljen test, ne koda — kar je pomembno, ker kaže, da je treba testu verjeti šele, ko pade iz pravega razloga.

**Test:** `test/izvoz.mjs` narasel s 55 na **75 kontrol**; pritrditvena datoteka `test/fixtures/roksal-dxf.dxf` zamrzne trenutno strukturo, da vsako poslabšanje pade. Celoten `npm run check` brez napak.

**Kar ostaja odprto pri DXF:** `HEADER` ne vsebuje `$EXTMIN/$EXTMAX` za **vse poglede hkrati** (samo za izbrani obseg) — to je kozmetično, ker bralniki obseg preračunajo sami. Prav tako ni podpore za `INSERT`/bloke pri **izvozu** (uvoz jih bere od R2000 naprej po tem popravku).

#### 1.3.2 Ostali formati

**DEJSTVO** — `js/export.js` izvaža: DXF, STL (`:150`), 3MF (`:220`), **STEP** (`:251`), SVG (`:361`), **GLB / glTF 2.0** (`:482`, `:561`), **USDZ** (`:690`), **IFC4** (`:746`), XLSX (`:916`).

**DEJSTVO** — `js/export.js:250` komentar: `// ================= STEP (površinski FACETED – POLY_LOOP) =================`, vrstica `:268`:
```js
lines.push(`#${loopId} = POLY_LOOP('',(#${vpIds[f[0]]},#${vpIds[f[1]]},#${vpIds[f[2]]}));`);
```

**UGOTOVITEV (ključna):** Roksalov STEP **ni B-Rep**. `POLY_LOOP` je **triangularna ploskev**, torej je to v resnici triangulirana mreža, zapakirana v STEP ovojnico. Posledice:
- **Ne more** se uporabiti za prave boolean operacije v FreeCAD/OCCT (izgubi se topologija).
- **Ne nosi** informacije o prerezu profila.
- Je uporaben za ogled in 3D tisk, **ne** za CAD izmenjavo.

**DEJSTVO** — `test/interoperabilnost.mjs:1–3` komentar:
```js
// TEST INTEROPERABILNOSTI: GLB (glTF 2.0, metri), USDZ (AR Quick Look), IFC4 (BIM/STEP).
// Strukturne kontrole v node; formati so bili preverjeni tudi z uradnimi odjemalci:
// IfcOpenShell (0 napak validacije) in Pixar usd-core (stage se odpre, bbox pravilen).
```

**UGOTOVITEV** — GLB, USDZ in IFC so bili preverjeni z **uradnimi** odjemalci. To je močan dokaz kakovosti. STEP med njimi **ni naveden** — skladno z ugotovitvijo, da je facetiran.

---

### 1.4 C. 3D CAD — **največja vrzel**

**DEJSTVO** — `js/model3d.js:41–61`, `elBox()`:
```js
export function elBox(o) {
  return {
    ...
    L: round(o.L || 1, 1), W: round(o.W || 1, 1), H: round(o.H || 1, 1),
    pos: { x: round(o.pos.x, 1), y: round(o.pos.y, 1), z: round(o.pos.z, 1) },
    rot: { x: round(o.rot?.x || 0, 2), y: round(o.rot?.y || 0, 2), z: round(o.rot?.z || 0, 2) },
    ...
  };
}
```

**UGOTOVITEV (osrednja):** Vsak 3D element je **oriented bounding box** — tri dimenzije, pozicija, Eulerjevi koti. **Ni** geometrije prereza, **ni** topologije, **ni** teles.

**DEJSTVO** — `js/state.js:48`:
```js
{ id: 'wc-polna-100', name: 'WoodCore POLNA DESKA-100 (100×12)', spec: '12×100',
  boardWidth: 100, boardThick: 12, verticalOnlyFence: true, ... }
```
in `:50`:
```js
{ id: 'wc-kubo-80x42', ... spec: '42×80', boardWidth: 80, boardThick: 42, hasAluCore: true, ... }
```

**UGOTOVITEV:** Profil je opisan z **dvema številoma** (širina × debelina). Dejanski prerez — notranja ALU cev, utor, komora, posneti robovi — **ni nikjer v podatkovnem modelu**. Obstaja le kot besedilo v `note` in kot logična zastavica `hasAluCore`.

**Najostrejši dokaz (DEJSTVO + DEJSTVO):**
- `js/state.js:54`: ročaj je `92×45`, v `note` pa piše **"notranji utor 53×30 mm"**.
- Iskanje `utor` po **vseh** generatorjih (`wpcfence.js`, `deck.js`, `facade.js`, `stairs.js`, `model3d.js`) vrne **nič**.

**UGOTOVITEV:** Ročaj ograje ima v katalogu **53×30 mm utor**, v geometriji pa je **polna škatla 92×45**. Torej model prikazuje in meri material, ki ga v resnici ni — razlika v prerezu je `53×30 = 1.590 mm²` od `92×45 = 4.140 mm²`, torej **38 % prereza**. Masa je sicer pravilna (ker je podana kot `kgPerM: 2.35`), toda **prostornina, prerez in vsak izrez so napačni**. To ni kozmetika — to je natanko tisto, kar bi prerez odpravil.

**POSLEDICA (UGOTOVITEV):** Iz tega nujno sledi, da Roksal **ne more**:
- izračunati **poševnega reza** profila (potreboval bi prerez × ravnina),
- izračunati **izreza odprtine** (potreboval bi boolean telo − telo),
- preveriti **dejanske kolizije** (uporablja AABB, glej spodaj),
- prikazati **spojev** (stik dveh profilov pod kotom),
- narediti **razstavnega pogleda** z logiko sestavljanja,
- pripraviti **CNC podatkov** (potreboval bi konture prereza).

To **ni seznam napak, ki bi jih bilo treba popravljati posamično** — vse izhaja iz **enega samega manjkajočega temelja**: odsotnosti prereza profila in telesa.

#### 1.4.1 "Kolizije" so AABB s toleranco 45 mm

**DEJSTVO** — `js/model3d.js:77–95`, `buildConnections(elements, tol = 45)`:
```js
export function buildConnections(elements, tol = 45) {
  const boxes = elements.map(e => aabb(e));
  for (let i = 0; i < elements.length; i++) {
    ...
    const a = boxes[i], b = boxes[j];
    if (a.minx - tol <= b.maxx && a.maxx + tol >= b.minx && ...) {
      found.push({ id: elements[j].id, d: dist(elements[i].pos, elements[j].pos) });
    }
```

**UGOTOVITEV:** To **ni preverjanje kolizij** — to je iskanje **sosedov** za prikaz povezav. Toleranca 45 mm namerno širi škatle. Dve deski, ki se dejansko prekrivata za 40 mm, bosta **označeni kot "povezani"**, ne kot trčeni. **Izraz "kolizije" v tem poročilu zato ne sme opisovati te funkcije** — v Roksalu preverjanja kolizij ni.

**DEJSTVO (popravek moje prve domneve — koda me je ovrgla)** — `js/model3d.js:96–113`:
```js
export function aabb(e) {
  // osno usmerjena ovojnica zavrtene škatle (natančna: vrhovi)
  const pts = boxCorners(e);
  ...
}
export function boxCorners(e) {
  const { x, y, z } = e.pos;
  const hx = e.L / 2, hy = e.W / 2, hz = e.H / 2;
  ...
  return local.map(p => {
    const r = applyEuler(p, e.rot);
    return { x: x + r.x, y: y + r.y, z: z + r.z };
  });
}
```

**UGOTOVITEV — AABB je pravilen.** `aabb()` ne vzame kar `L/W/H`, ampak **zavrti vseh 8 vogalov** z `applyEuler` in nato vzame min/max. To je **natančna** ovojnica zavrtene škatle, ne podcenjena. **Moja prva domneva, da rotacija ni upoštevana, je bila napačna in jo umikam.**

**Kaj pa ostaja res:** AABB škatle je **ovojnica**, ne telo. Rotiran profil (npr. ROMB pod 45°) zavzame ovojnico, ki je večja od profila — zato je AABB **prevelik** (ne premajhen), kadar je element poševno postavljen. Posledica: test sosedstva s toleranco 45 mm bo **povezal elemente, ki se v resnici ne dotikajo**. Napaka gre torej v **nasprotno smer**, kot sem sprva zapisal — a ostaja napaka, in jo odpravi šele pravo telo (§3.4).

---

### 1.5 D. Parametrično modeliranje

**DEJSTVO** — ni centralnega grafa odvisnosti. Vsaka geometrija se **izračuna na novo** iz parametrov:
- `wpcFenceGeometry(o)` — `js/wpcfence.js:190`
- `deckGeometry(o)` — `js/deck.js:94`
- `stairsGeometry(o)` — `js/stairs.js:27`
- `facadeGeometry(o)` — `js/facade.js:96`

**UGOTOVITEV:** To je **"regenerativna"** arhitektura, ne "parametrična" v CAD smislu. Prednost: **nič se ne more raziti** med odvisnostmi, ker odvisnosti ne obstajajo — vedno se preračuna celota. Slabost: **ni omejitev** (constraints), zato uporabnik ne more reči "ta odsek naj ostane 2,5 m, ostalo se prilagodi".

**UGOTOVITEV (pomembno, pozitivno):** Nevarnost, da se 2D in 3D **razideta**, je v Roksalu **strukturno majhna**, ker 3D nastane iz istih parametrov kot 2D. To je prednost pred klasičnimi CAD-i, kjer sinhronizacija risbe in modela je problem. **Tega ne rušiti.**

**DEJSTVO** — `test/tocnost.mjs` preverja skladnost kot/risb/števcev. To je pravzaprav **regresijski test skladnosti 2D↔podatki**.

---

### 1.6 E. Konstrukcijske in proizvodne funkcije

**DEJSTVO** — `js/cutplan.js` (154 vrstic), `planCuts(pieces, opts)`:
```js
const strategy = opts.strategy || 'ffd';      // 'ffd' | 'bfd'
```
Komentar v `:1–3`: *"optimizacija razreza materiala za delavnico: standardne palice, žaginega lista, strategije razreza (FFD/BFD ± uporaba ostankov iz skladišča), oznake kosov, shranjevanje uporabnih ostankov, izračun odpadka in primerjava rešitev."*

**UGOTOVITEV:** To je **1D bin packing** (First-Fit-Decreasing / Best-Fit-Decreasing) z več dolžinami palic in skladiščem ostankov. To je **ustrezno za WPC deske**, ki so palice. Tu **ni velike vrzeli** — 1D razrez je dobro rešen problem in FFD je blizu optimuma (~11/9 OPT + 6/9).

**DEJSTVO** — `js/cutplan.js:117` `compareStrategies()` — primerja rešitve. `:152` `qrContentForPiece()` — QR oznake kosov.

**UGOTOVITEV** — Proizvodna stran (kosovnice, številčenje, razrez, QR, PDF, XLSX) je **nadpovprečno pokrita**. Vrzel je **samo** tam, kjer bi bil potreben prerez: poševni rezi, izrezi, CNC konture.

**DEJSTVO** — `test/tocnost.mjs`, `test/razrez.mjs`, `test/robno-razrez.mjs`, `test/kontrola.mjs`, `test/razponi.mjs`, `test/veter.mjs`, `test/sneg.mjs` — obstaja 7 testov za proizvodno/konstrukcijsko logiko, vključno z **vertikalnimi obremenitvami (veter, sneg)**.

---

## 2. FAZA 2 — DRUGI CAD-SISTEMI (DEJSTVA IZ URADNIH VIROV)

> Vsi podatki spodaj so iz uradnih repozitorijev/dokumentacije, ne iz promocijskih besedil.

### 2.1 FreeCAD

| | |
|---|---|
| **Licenca** | **LGPL-2.1-or-later** — DEJSTVO: `github.com/FreeCAD/FreeCAD-documentation/blob/main/wiki/License.md` |
| **Jedro** | OCCT (B-Rep) + lasten `App/Part` |
| **Reševalnik omejitev** | **PlaneGCS** (`src/Mod/Sketcher/App/planegcs`) — DEJSTVO |
| **Pomembno** | PlanGCS je **izluščen v samostojno knjižnico** in obstaja kot **WASM**: `@salusoft89/planegcs` — DEJSTVO: `github.com/Salusoft89/planegcs` |

**DEJSTVO** — `@salusoft89/planegcs` README navaja: podprti algoritmi reševanja **DogLeg, Levenberg-Marquardt, BFGS, SQP**; privzeti `convergence_threshold` je `1e-10`; omogoča branje **stopnje prostosti (DOF)**, **konfliktnih** in **redundantnih** omejitev.

**DEJSTVO** — licenca paketa: **LGPL-2.1** (podedovana od FreeCAD).

**UGOTOVITEV** — To je za Roksal **najpomembnejše odkritje v celotni raziskavi**: reševalnik omejitev, ki poganja najbolj razširjen odprtokodni CAD, je **na voljo v brskalniku**. Vendar — glej §5: LGPL v brskalniku je **pravno zapletena**, zato **ne priporočam neposredne uporabe**, temveč samostojno implementacijo istega pristopa.

### 2.2 Open CASCADE (OCCT)

| | |
|---|---|
| **Licenca** | **LGPL-2.1-only z izjemo `OCCT-exception-1.0`** — DEJSTVO: `github.com/Open-Cascade-SAS/OCCT/OCCT_LGPL_EXCEPTION.txt`, SPDX `OCCT-exception-1.0` |
| **Tip** | **poln B-Rep** — `TopoDS_Vertex/Edge/Wire/Face/Shell/Solid`, DEJSTVO |
| **Algoritmi** | `BRepAlgoAPI_Fuse/Common/Cut`, `BRepFilletAPI_MakeFillet`, `BRepOffsetAPI_MakeOffsetShape`, `GeomAPI_IntCS/IntSS`, `BRepMesh` — DEJSTVO iz `dev.opencascade.org` dokumentacije |
| **Robustnost** | **"Fuzzy" boolean** z globalno toleranco (od 6.9.0, 2015) — DEJSTVO |

**DEJSTVO** — OCCT v WASM: `occt-wasm` (`github.com/andymai/occt-wasm`) — **~4,5 MB brotli**, zahteva WASM SIMD + tail calls + wasm exceptions; minimalne verzije Chrome 114, Safari 17.2, Firefox 121. Licenca **WASM izhoda: LGPL-2.1-only**; orodjarna MIT/Apache-2.0.

**DEJSTVO** — `replicad` (MIT) + `replicad-opencascadejs` (LGPL-2.1) — enako.

**UGOTOVITEV** — OCCT v brskalniku je **tehnično izvedljiv** in to je dokazano v produkciji. Toda za Roksal bi pomenil **9 MB (ali 4,5 MB) WASM** in — ključno — **odvisnost**. To je v neposrednem nasprotju z zahtevo, da mora biti končni Roksal samostojen. **Priporočilo: ne vključiti**, uporabiti le kot **referenco za preverjanje**.

### 2.3 LibreCAD

| | |
|---|---|
| **Licenca** | **GPL-2.0-only** (aplikacija) — DEJSTVO: `github.com/LibreCAD/LibreCAD/blob/master/LICENSE` |
| **DXF knjižnica** | **libdxfrw** — DEJSTVO: **GPL-2.0-or-later**, `github.com/LibreCAD/libdxfrw` |
| **Tip** | čisto 2D |

**DEJSTVO** — libdxfrw podpira branje/pisanje DXF verzij **R12 … R2018** (`AC1009`–`AC1032`), vključno z **binary DXF** in branjem DWG (poskusno).

**UGOTOVITEV** — **GPL-2.0 je za Roksal nedopustljiv.** Roksal je `UNLICENSED` lastniški produkt; GPL zahteva objavo izvorne kode celotnega dela. **LibreCAD in libdxfrw ne smeta priti v Roksalovo kodo** — niti delno, niti kot "referenca prepisana v JS", če bi bila prepisana **dovolj dobesedno**, da bi šlo za izpeljanko.

**Kaj pa *je* dovoljeno:** prebrati **javno DXF specifikacijo** (Autodesk jo objavlja) in po njej napisati svoj izvoz. Specifikacija formata **ni avtorsko zaščitena** — zaščitena je *implementacija*. To je bistvena pravna razlika (glej §5.4).

### 2.4 QCAD

| | |
|---|---|
| **Licenca** | **GPL-3.0-or-later z izjemami** — DEJSTVO: `github.com/qcad/qcad/blob/master/LICENSE.txt`, `qcad.org/en/license/` |
| **dxflib** | **GPL-2.0-or-later**, a **komercialna licenca je na voljo** — DEJSTVO: `forum.qcad.org/t/dxflib-commercial-licence/3361` |
| **Jezik** | C++/Qt, **skriptni vmesnik ECMAScript** |

**DEJSTVO** — QCAD Professional (DWG) je **lastniški** vtičnik na osnovi ODA Teigha.

**UGOTOVITEV** — QCAD je zanimiv **kot referenca za arhitekturo 2D CAD-a** (sloji, entitete, ukazi), ne kot vir kode. GPL-3.0 z izjemami je še strožji od GPL-2.0 glede združevanja. **Komercialna licenca dxflib** je možnost, a bi pomenila plačilo in odvisnost — v nasprotju s ciljem samostojnosti.

### 2.5 SolveSpace

| | |
|---|---|
| **Licenca** | **GPL-3.0-or-later** — DEJSTVO: `solvespace.com/library.pl`, `github.com/solvespace/solvespace` |
| **Reševalnik** | **SLVS** — nelinearna najmanjših kvadratov, **Gauss-Newton / modificirana Newtonova metoda** |
| **Meja** | največ **1.024–2.048 neznank** na skupino — DEJSTVO |
| **Knjižnica** | `exposed/` — C API, a **GPLv3** |

**DEJSTVO** — `solvespace.com/library.pl` dobesedno: *"SolveSpace is distributed under the GPLv3, which permits most use in free software but generally forbids linking the library with proprietary software."*

**UGOTOVITEV** — SolveSpace je **najboljša referenca za algoritem reševanja omejitev** (majhen, razumljiv, dobro dokumentiran), a **najslabša za prevzem kode** — GPLv3 eksplicitno prepoveduje povezovanje z lastniškim. **Samo kot učna referenca.**

### 2.6 Drugo — JS ekosistem (najbolj neposredno uporabno)

| Knjižnica | Licenca | Kaj rešuje | DEJSTVO |
|---|---|---|---|
| **Clipper2** (Angus Johnson) | **BSL-1.0** (Boost) | 2D boolean + offset + triangulacija, **i64 aritmetika** | `github.com/AngusJohnson/Clipper2` |
| **martinez-polygon-clipping** | **MIT** | Martinez-Rueda boolean, čist JS | `npmjs.com/package/martinez-polygon-clipping` |
| **polystrata** | **MIT** | Rust→WASM, robusten, 100 % na 1000+ degeneriranih parov | `github.com/pboyer/polystrata` |
| **polygon-clipping** (mfogel) | **MIT** | Martinez, uporablja TurfJS in OSM iD | `github.com/mfogel/polygon-clipping` |
| **occt-wasm** | WASM: LGPL-2.1 | OCCT v brskalniku | `github.com/andymai/occt-wasm` |
| **@salusoft89/planegcs** | LGPL-2.1 | FreeCAD reševalnik v WASM | `github.com/Salusoft89/planegcs` |

**DEJSTVO** — Clipper2 README: *"**Clipper2** is an **open source freeware** software library ... **numerically robust**, and is free to use in both freeware and commercial applications"*; interni tip `int64_t`, `PathD` pretvori v integerje **pred** izračunom.

**UGOTOVITEV (najpomembnejša licenčna ugotovitev):** **BSL-1.0 in MIT sta združljiva z lastniškim produktom** — dovoljujeta vključitev brez obveznosti objave Roksabove kode, le z ohranitvijo obvestila o avtorstvu. To sta **edini kategoriji**, ki ju za Roksal priporočam.

---

## 3. FAZA 3 — KAJ LAHKO ROKSAL KONKRETNO PREVZAME

### 3.1 Robusne 2D boolean operacije — **najvišja prioriteta (P0)**

**1. Kako to rešuje drugi CAD?**
**DEJSTVO** — Clipper2 uporablja **sweep-line** algoritem z **integer aritmetiko** (`Point64/int64_t`). `PathD` (double) se **pred** izračunom skalira v integerje z določeno decimalko natančnosti. S tem so vsa presečišča **eksaktna** — ni epsilon pragov, ni odvisnosti od merila.
**DEJSTVO** — polystrata poroča **100 % uspeh na 1000+ degeneriranih parih** (self-intersecting bowties, collinear walls, T-junctions, 0,08° crossings) proti neodvisnemu eksaktnemu oracle.

**2. Kako to trenutno rešuje Roksal?**
**DEJSTVO** — `js/geometry.js` ima **samo** `segIntersect`, `lineIntersect`, `polyArea`, `bbox`. **Ni nobene** funkcije za unijo, razliko, presečišče ali XOR poligonov.

**DEJSTVO (pošteno dopolnilo)** — edina operacija "odštevanja", ki v kodi obstaja, je `subtractSpans()` v `js/deck.js:61`, ki jo kliče `:242` in `:288`. To pa je **1D intervalna algebra** (odštevanje odsekov na eni osi za razporeditev desk), **ne 2D boolean poligonov**. Ne zamenjujte ju: 1D intervali ne poznajo lukenj v poligonih, self-intersekcij ali presečišč pod kotom.

**3. Kaj je konkretno boljše?**
Robustnost pri degeneriranih primerih, neodvisnost od merila, sposobnost dela s poligoni z luknjami in self-intersecting poligoni.

**4. Ali se da prenesti?**
**DA**, a ne z kopiranjem GPL kode. Obstajata dve poti:
- **(a) MIT/BSL JS implementacija** — `martinez-polygon-clipping` (MIT) ali lastna implementacija po objavljenem algoritmu Martínez-Rueda-Feito (2009). Avtorji algoritma so objavili **znanstveni članek**; matematični postopek **ni avtorsko zaščiten** (glej §5.4).
- **(b) Lastna implementacija po Clipper2 principu** — sweep-line + integer aritmetika.

**5. Ali je mogoče enak pristop v JavaScriptu?**
**DA.** `martinez-polygon-clipping` dokazuje, da je. Za integer aritmetiko v JS: `BigInt` je počasen, a za WPC obseg (desetine do stotine poligonov) **zadostuje**. Alternativa: skalirati v `Number` integerje z varnim razponom (< 2⁵³) — pri mm natančnosti do ±0,001 mm in koordinatah do 100 m to zanesljivo deluje.

**6. Javno dostopna koda?** DA — MIT (`mfogel/polygon-clipping`, `w8r/martinez`), BSL-1.0 (`Clipper2`).
**7. Licenca?** MIT / BSL-1.0 — **oba združljiva z lastniškim produktom**.
**8. Prilagoditve arhitekturi?** Nova datoteka `js/geom2d.js` (ali razširitev `geometry.js`). Vhod: `{x,y}[]` (Roksalov format). Izhod: Roksalov format. Brez sprememb obstoječih generatorjev.
**9. Kaj bi uporabnik opazil?** Odprtine v deskah (npr. za odtoke, kable), natančne površine nepravilnih oblik, izrezi pri prečkanju elementov, pravilne površine pri L/U oblikah z luknjami.

**Zahtevnost: NIZKA–SREDNJA** (~300–600 vrstic + testi).

---

### 3.2 Dejanski prerez profila — **temelj vsega (P0)**

**1. Kako drugi CAD?** **DEJSTVO** — OCCT hrani `TopoDS_Wire` (sklenjena kontura) in jo **ekstrudira/odvija** v ploskev/telo; prerez je **prvorazredni podatek**. FreeCAD `Sketch` je kontura z omejitvami, ki se ekstrudira.

**2. Kako Roksal?** **DEJSTVO** — `js/state.js:48–51`: profil = `boardWidth` + `boardThick` + `spec: "12×100"`. To je **pravokotnik**. Za KUBO je dodana le zastavica `hasAluCore: true`; za ROMB ni ničesar o rombični obliki.

**3. Kaj je boljše?** Prerez omogoča: dejansko maso, dejanski vztrajnostni moment, poševne reze, izreze, spoje, CNC.

**4. Prenosljivo?** **DA** — a ne kot koda, kot **podatkovni model**. Dovolj je, da se v `PROFILES` doda polje `section: {x,y}[]` (kontura prereza v mm).

**5. JavaScript?** DA — navaden seznam točk.
**6. Koda?** Ni potrebna; gre za podatke.
**7. Licenca?** Ni relevantna (lastni podatki o lastnih profilih).
**8. Prilagoditve?** `js/state.js` (dodati `section`), `js/model3d.js` (uporabiti pri `elBox`), `js/export.js` (konture v DXF/STEP), `js/output.js` (masa iz prereza).
**9. Kaj bi uporabnik opazil?** Pravilno maso (zdaj je približek iz `kgPerM`), možnost poševnih rezov, verodostojnejši 3D.

**Zahtevnost: SREDNJA** (podatek je enostaven, a vpliva na več modulov).

**OPOMBA:** `kgPerM` je **že** podan za vsak profil (`js/state.js:48–51`), torej je masa **že pravilna** na linearni ravni. Prerez bi prinesel **prostornino** in **vztrajnostni moment** — potreben za resno statiko.

---

### 3.3 Reševalnik omejitev — **največji skok v uporabniški izkušnji (P1)**

**1. Kako drugi CAD?** **DEJSTVO** — FreeCAD PlaneGCS: numerična optimizacija (DogLeg / LM / BFGS / SQP), poroča DOF, konflikte, redundance. SolveSpace SLVS: Gauss-Newton, najmanjših kvadratov, meja 1024–2048 neznank.

**2. Kako Roksal?** **DEJSTVO** — ni omejitev. Parametri so neodvisni; geometrija se preračuna v celoti (`wpcFenceGeometry` itd.). Uporabnik ne more reči "ta odsek ostane 2,5 m".

**3. Kaj je boljše?** Uporabnik lahko **zaklene** mere in pusti sistemu, da prilagodi ostalo — to je bistvo parametričnega CAD-a.

**4. Prenosljivo?** **DA, a ne z LGPL kodo.** Algoritem je **objavljen in standarden** (Gauss-Newton za najmanjše kvadrate, Levenberg-Marquardt). Roksal bi implementiral **lasten reševalnik** po istem matematičnem postopku — to je **dovoljeno** (§5.4).

**5. JavaScript?** **DA.** Za WPC obseg (10–50 neznank na konstrukcijo) zadošča gosta Cholesky/LU faktorizacija z `Float64Array`. **Ni potrebe po WASM.**

**6. Koda?** Referenca: SolveSpace `slvs/` (GPLv3 — **samo brati**), PlaneGCS (LGPL-2.1 — **samo brati**). Lastna implementacija po učbeniškem postopku.
**7. Licenca?** Lastna implementacija = **lastniška**, brez tujih obveznosti.
**8. Prilagoditve?** Nova datoteka `js/constraints.js`. Povezava na `wpcfence.js`/`deck.js` (parametri kot vektor neznank).
**9. Kaj bi uporabnik opazil?** "Zakleni 2,5 m" in sistem sam porazdeli ostalo; opozorilo ob protislovnih zahtevah.

**Zahtevnost: VISOKA** (najzahtevnejši predlog; potrebna skrbna validacija). **Priporočam šele po P0.**

---

### 3.4 Pravo 3D telo in poševni rezi (P1)

**1. Kako drugi CAD?** **DEJSTVO** — OCCT `BRepAlgoAPI_Cut/Fuse/Common` na `TopoDS_Solid`; `BRepFilletAPI_MakeFillet`. FreeCAD `Part::Cut`. SolveSpace NURBS boolean.

**2. Kako Roksal?** **DEJSTVO** — `js/model3d.js:41` `elBox()` = AABB + Euler. Brez teles, brez boolean.

**3. Kaj je boljše?** Prave operacije nad telesi.

**4. Prenosljivo?** **DELNO.** Poln B-Rep v JS je velik projekt. **Priporočam ožji pristop:** ker so WPC profili **prizmatični** (konstanten prerez po dolžini), **ni potreben poln B-Rep** — dovolj je:
- prerez (kontura) + dolžina + orientacija = **prizma**;
- poševni rez = **rez prizme z ravnino** = 2D operacija na prerezu + linearna interpolacija. **Rešljivo s Clipper2.**
- izrez odprtine = **2D boolean na prerezu** + ekstruzija.

**UGOTOVITEV (ključna poenostavitev):** Za WPC **ni treba** implementirati OCCT-ja. Zadošča **"prerez + pot"** (sweep) model. To je **red velikosti** manj dela in v celoti v JS.

**5. JavaScript?** DA — za prizmatična telesa.
**6. Koda?** Ni nujna; pristop je preprost.
**7. Licenca?** Lastna.
**8. Prilagoditve?** `js/model3d.js` (namesto AABB uporabi prerez), `js/export.js` (STEP iz kontur, ne `POLY_LOOP`).
**9. Opazno?** Verodostojni poševni rezi na stopnicah in naklonih, dejanske odprtine, pravi spoji.

**Zahtevnost: SREDNJA–VISOKA** (odvisna od 3.2).

---

### 3.5 Skladnost DXF s specifikacijo (P0 — **najcenejša zmaga**)

**1. Kako drugi CAD?** **DEJSTVO** — LibreCAD/libdxfrw piše **vse** sekcije: `HEADER` (z `$ACADVER`, `$INSUNITS`), `TABLES` (LTYPE, LAYER, STYLE), `BLOCKS`, `ENTITIES`. Podpira R12–R2018.

**2. Kako Roksal?** **DEJSTVO** — `js/export.js:25–61`: **samo** `SECTION/ENTITIES`. Brez `HEADER`, `TABLES`, `BLOCKS`.

**3. Kaj je boljše?** DXF se odpre v **vsakem** CAD-u; zdaj lahko odpove.

**4. Prenosljivo?** **DA** — gre za **javno specifikacijo formata**, ne za kodo.
**5. JavaScript?** DA — navadno pisanje besedila z group kodami.
**6. Koda?** Ni potrebna.
**7. Licenca?** Javna specifikacija; **ni** GPL kode.
**8. Prilagoditve?** Samo `js/export.js` (+ test `test/izvoz.mjs`).
**9. Opazno?** DXF se odpre v FreeCAD, LibreCAD, QCAD, AutoCAD — **brez opozoril**.

**Zahtevnost: NIZKA** (~60–100 vrstic). **Najboljše razmerje korist/trud v celotnem poročilu.**

---

### 3.6 Korigiranje toleranc v jedru (P0)

**1. Kako drugi CAD?** Eksaktna aritmetika (OCCT "fuzzy", Clipper2 integer).
**2. Kako Roksal?** Absolutni `1e-9` na produktu dolžin (§1.2.1).
**3. Boljše?** Relativna toleranca glede na merilo **ali** integer aritmetika.
**4. Prenosljivo?** DA — matematični princip.
**5. JavaScript?** DA.
**6. Koda?** Ni potrebna.
**7. Licenca?** Ni relevantna.
**8. Prilagoditve?** `js/geometry.js:43,46,54,96,206`.
**9. Opazno?** Manj "manjkajočih" presečišč pri skoraj vzporednih odsekih; stabilnejši snap.

**Zahtevnost: NIZKA.** A **najprej izmeriti**, ali napaka sploh nastopa (glej §7, test 9) — sicer je to popravek na slepo.

---

### 3.7 Triangulacija za izrez / poligon z luknjami (P2)

**DEJSTVO** — OCCT `BRepMesh` uporablja **Delabella** (MIT) kot eno od 2D triangulacijskih knjižnic — `dev.opencascade.org` dokumentacija.

**UGOTOVITEV** — za WPC je triangulacija potrebna le za izrez desk z luknjami (npr. odtoki). Clipper2 ima vgrajeno triangulacijo (BSL-1.0).

**Zahtevnost: SREDNJA.** Korist: omejena. **P2.**

---

## 4. FAZA 4 — NAČINI UPORABE DRUGEGA CAD-a

### MOŽNOST A — CAD kot referenčno razvojno orodje

**Opis:** Razvijalec/AI odpre FreeCAD, zmodelira enak element, primerja mere in ugotovi, kje Roksal odstopa. Popravek nato **samostojno** implementira.

| Kriterij | Ocena |
|---|---|
| **Izvedljivost** | **VISOKA** — FreeCAD je brezplačen, teče lokalno, ni odvisnosti |
| **Koristnost** | **VISOKA** za odkrivanje napak; **srednja** za nove funkcije |
| **Zahtevnost** | **NIZKA** — ni integracije |
| **Omejitve** | Ročno delo; ni avtomatske regresije |
| **Licenčno tveganje** | **NIČ** — orodje se ne distribuira |

**UGOTOVITEV: To je edina možnost brez pravnega tveganja in z takojšnjo koristjo. Priporočam jo kot privzeto.**

### MOŽNOST B — CAD kot geometrijski testni laboratorij

**Opis:** Referenčni modeli se izvozijo (STEP/DXF), Roksalovi izvozi se primerjajo.

| Kriterij | Ocena |
|---|---|
| **Izvedljivost** | **SREDNJA** — Roksalov STEP je facetiran (§1.3.2), zato **ni** neposredno primerljiv z B-Rep |
| **Koristnost** | **VISOKA** za numeriko, **nizka** za topologijo |
| **Zahtevnost** | **SREDNJA** |
| **Omejitve** | Primerjava mora biti **volumetrična** (voxel/presek), ne topološka |
| **Licenčno tveganje** | **NIČ** za orodje; **previdnost** pri vključitvi OCCT v Roksal |

**UGOTOVITEV — pomembno opozorilo:** Ker je Roksalov STEP `POLY_LOOP`, primerjava z FreeCAD B-Rep **ne more** biti neposredna. Predlagam primerjavo prek **DXF** (2D) in **STL** (volumen), kjer so formati enakovredni na obeh straneh.

### MOŽNOST C — Prenos algoritmov in programskih rešitev

| Kriterij | Ocena |
|---|---|
| **Izvedljivost** | **VISOKA** samo za MIT/BSL; **NIČ** za GPL |
| **Koristnost** | **VISOKA** (Clipper2 princip, Gauss-Newton) |
| **Zahtevnost** | **SREDNJA** |
| **Omejitve** | GPL/LGPL koda **ne sme** v lastniški produkt |
| **Licenčno tveganje** | **ODVISNO OD VI RA** — glej §5 |

**UGOTOVITEV:** Dovoljeno je **prevesti matematični postopek** v lastno kodo (algoritem ni avtorsko zaščiten), **prepovedano** je kopirati **izraz** (kodo). Meja je nejasna pri dobesednem prevajanju — zato priporočam **čisto implementacijo po članku**, ne po kodi.

### MOŽNOST D — AI-agent, povezan z drugim CAD-programom

**Opis:** AI-agent uporablja FreeCAD za analizo in pripravi predloge.

| Kriterij | Ocena |
|---|---|
| **Izvedljivost** | **SREDNJA** — FreeCAD ima Python API (`Part`, `Sketcher`), kar je primerno za avtomatizacijo |
| **Koristnost** | **VISOKA** za generiranje testnih primerov in regresij |
| **Zahtevnost** | **SREDNJA–VISOKA** |
| **Omejitve** | V **tem okolju FreeCAD ni nameščen** in ga ne smem namestiti. Izvedba bi zahtevala ločeno okolje. |
| **Licenčno tveganje** | **NIČ** za orodje |

**NEPREVERJENO** — ali bi AI-agent v praksi zanesljivo uporabljal FreeCAD Python API. Nisem mogel preizkusiti.

**UGOTOVITEV:** Smiselna je **kot prihodnja nadgradnja možnosti A/B**, ne kot prvi korak.

### Povzetek Faze 4

| Možnost | Izvedljivost | Korist | Zahtevnost | Licenčno tveganje | **Priporočilo** |
|---|---|---|---|---|---|
| **A** referenca | visoka | visoka | nizka | nič | **✓ takoj** |
| **B** laboratorij | srednja | visoka | srednja | nič | **✓ po P0** |
| **C** prevzem | visoka (MIT/BSL) | visoka | srednja | **odvisno** | **✓ omejeno** |
| **D** AI-agent | srednja | visoka | visoka | nič | ~ pozneje |

---

## 5. FAZA 5 — LICENCE IN ZDRUŽLJIVOST (obvezno)

### 5.1 Licence — povzetek iz uradnih virov

| Sistem | Licenca | Vir (DEJSTVO) | Združljivo z Roksalom? |
|---|---|---|---|
| **FreeCAD** | LGPL-2.1-or-later | `FreeCAD-documentation/wiki/License.md` | ⚠️ **pogojno** |
| **OCCT** | LGPL-2.1-only + `OCCT-exception-1.0` | `OCCT/OCCT_LGPL_EXCEPTION.txt` | ⚠️ **pogojno** |
| **LibreCAD** | **GPL-2.0-only** | `LibreCAD/LibreCAD/blob/master/LICENSE` | ❌ **NE** |
| **libdxfrw** | **GPL-2.0-or-later** | `LibreCAD/libdxfrw` | ❌ **NE** |
| **QCAD** | **GPL-3.0-or-later** + izjeme | `qcad/qcad/LICENSE.txt` | ❌ **NE** |
| **dxflib** | GPL-2.0+ **ali komercialna** | `forum.qcad.org/t/dxflib-commercial-licence/3361` | ⚠️ le s plačilom |
| **SolveSpace** | **GPL-3.0-or-later** | `solvespace.com/library.pl` | ❌ **NE** |
| **PlaneGCS / @salusoft89/planegcs** | **LGPL-2.1** | `Salusoft89/planegcs` | ⚠️ **pogojno** |
| **Clipper2** | **BSL-1.0** | `AngusJohnson/Clipper2` | ✅ **DA** |
| **martinez-polygon-clipping** | **MIT** | `npmjs.com/package/martinez-polygon-clipping` | ✅ **DA** |
| **polystrata** | **MIT** | `github.com/pboyer/polystrata` | ✅ **DA** |
| **occt-wasm** | WASM: **LGPL-2.1** | `andymai/occt-wasm` | ⚠️ **pogojno** |

### 5.2 Zakaj GPL ni možen za Roksal

**DEJSTVO** — Roksal `LICENSE`, vrstica 1: *"Roksal WPC Studio – Lastniška programska oprema (vse pravice pridržane)"*; `package.json`: `"license": "UNLICENSED"`.

**UGOTOVITEV:** GPL (v katerikoli verziji) zahteva, da **celotno delo** ("work based on the Program") ob distribuciji **objavi izvorno kodo** pod isto licenco. Če bi Roksal vključil GPL kodo:
- moral bi **objaviti celotno svojo kodo**;
- ali prenehati distribuirati.

To je **nesprejemljivo** za lastniški produkt. **GPL koda ne sme vstopiti v Roksal v nobeni obliki** — ne kot datoteka, ne kot "prevedena v JS", če je prevod dovolj dobeseden, da je izpeljanka.

### 5.3 Zakaj je tudi LGPL v brskalniku zapleten (ključna pravna ugotovitev)

**DEJSTVO** — OCCT dokumentacija (`dev.opencascade.org`, "Introduction") navaja zahtevo LGPL §6:
> *"Make the copy of OCCT sources used by the application available to its users, and if necessary provide instructions on how to build it in a way compatible with the application."*
> *"Ensure that the user actually can exercise the right to run your application with a modified version of OCCT."*

**DEJSTVO** — `occt-wasm` README navaja rešitev:
> *"The LGPL requires that end users can replace the LGPL component. For web applications, this is satisfied by loading the .wasm file from a URL (which users can override via `OcctKernel.init({ wasm: '...' })`)."*

**DEJSTVO** — FreeCAD dokumentacija opozarja:
> *"The LGPL license also stipulate your users must be able to swap your modified FreeCAD component with the original FreeCAD equivalent... However, this is often hard to achieve by today's requirements."*

**UGOTOVITEV (pomembna za Roksal):** LGPL v brskalniku **je** pravno izvedljiv, **če** je WASM naložen z URL-ja, ki ga uporabnik lahko zamenja, in če so objavljene izvorne kode knjižnice. **Toda** to za Roksal pomeni:
1. **novo distribucijsko obveznost** (gostiti izvorne kode OCCT/PlaneGCS),
2. **novo odvisnost** (WASM datoteka v produkciji),
3. **nasprotje z zahtevo po samostojnosti** ("končni Roksal ne sme potrebovati zunanjega CAD-programa").

**PREDLOG:** Za Roksal **ne** vključevati LGPL komponent v produkcijo. Uporabiti jih **samo v razvojnem okolju** (kjer LGPL ne velja, ker ni distribucije).

**NEPREVERJENO** — ali bi bilo "referenčno" gostovanje OCCT samo v razvojnem okolju pravno čisto. **Priporočam posvet s pravnikom pred vsakršno uporabo.**

### 5.4 Kaj pa **je** dovoljeno (bistvena razlika)

**UGOTOVITEV (pravna):** Avtorsko pravo ščiti **izraz** (konkretno kodo), ne **ideje, postopke, metode ali matematične principe**. To je splošno načelo (WIPO, Bernska konvencija čl. 2; v ZDA 17 U.S.C. §102(b); v EU Direktiva 2009/24/ES čl. 1(2) o računalniških programih, ki ščiti *"izraz"* programa, ne *"idej in načel"*).

**Zato je dovoljeno:**
- ✅ **Prebrati** Clipper2/SolveSpace/PlaneGCS kodo za razumevanje pristopa.
- ✅ **Implementirati** Gauss-Newton, sweep-line, Martínez-Rueda **po objavljenem članku** v **lastni kodi**.
- ✅ **Uporabiti** MIT/BSL knjižnico **neposredno** (z obvestilom o avtorstvu).
- ✅ **Bratti** javno DXF specifikacijo in po njej napisati svoj izvoz.

**Ni dovoljeno:**
- ❌ **Kopirati** vrstice GPL/LGPL kode v Roksal.
- ❌ **Prevesti** GPL kodo v JS vrstico-po-vrstico in jo razglasiti za lastno.
- ❌ **Povezati** GPL knjižnice (tudi WASM) v lastniški produkt.

**PREDLOG (previden):** Ko se implementira po referenci, **zapisati vir in datum** v komentar (npr. *"postopek po Martínez-Rueda-Feito (2009), implementiran neodvisno; referenca: Clipper2 README"*). To je dobra praksa in dokaz neodvisnosti.

### 5.5 Skladnost s trenutno arhitekturo Roksala

**DEJSTVO** — `package.json`: `"type": "module"`, `esbuild 0.28.2`, `scripts/build.mjs`, izhod v `public/` (70 chunkov, ~4,1 MB), `vercel.json` (Vercel Functions), `api/` mapa.

| Zahteva | Skladnost | Opomba |
|---|---|---|
| **ES moduli** | ✅ | Vse knjižnice so ESM |
| **Node.js** | ✅ | `martinez`/`polygon-clipping` delujejo v Node |
| **esbuild** | ✅ | Vse se da združiti |
| **Brskalnik** | ✅ | MIT/BSL JS deluje povsod |
| **Vercel Functions** | ✅ | Geometrija teče na klientu; funkcije se ne bi spremenile |
| **Trenutni način generiranja** | ✅ | Generatorji ostanejo; dodaja se nova plast |
| **WASM (OCCT)** | ⚠️ | +4,5 MB, zahteva Chrome 114+/Safari 17.2+ — **v nasprotju s samostojnostjo** |

**UGOTOVITEV:** MIT/BSL JS knjižnice se **brez trenja** vklopijo v obstoječo arhitekturo. WASM (OCCT) bi zahteval posege in povečal velikost za ~110 % (4,1 MB → ~8,6 MB).

---

## 6. FAZA 6 — KONKRETNE PRILOŽNOSTI ZA IZBOLJŠAVE

> Vsaka izboljšava: ime, trenutno stanje (DEJSTVO), pomanjkljivost, kdo ima bolje, metoda, prizadete datoteke, kako implementirati, kako preveriti, zahtevnost, korist.

### P0 — Največja korist (natančnost in zanesljivost)

#### P0-1 · Skladnost DXF s specifikacijo

- **Trenutno stanje (DEJSTVO):** `js/export.js:25` — samo `SECTION/ENTITIES`; brez `HEADER`, `TABLES`, `BLOCKS`.
- **Pomanjkljivost:** DXF lahko odpove v poljubnem CAD-u; `LWPOLYLINE` brez `$ACADVER` je nedoločen.
- **Kdo ima bolje (DEJSTVO):** LibreCAD/libdxfrw — vse sekcije, R12–R2018.
- **Metoda:** dopisati `HEADER` (`$ACADVER = AC1015`, `$INSUNITS = 4` za mm, `$EXTMIN/$EXTMAX`), `TABLES` (`LTYPE: CONTINUOUS`, `LAYER: 0 + Roksalovi sloji`, `STYLE`), `BLOCKS` (prazno).
- **Datoteke:** `js/export.js` (`exportDXF`, `:23`), `test/izvoz.mjs`.
- **Implementacija:** ~60–100 vrstic; zviti `dxfPair()` zaporedja; **brez tujih knjižnic**.
- **Preverjanje:** DXF odpreti v FreeCAD, LibreCAD, QCAD; round-trip z obstoječim `parseDXF` (`js/export.js:64`); test v `test/izvoz.mjs`.
- **Zahtevnost:** **NIZKA**.
- **Korist:** **visoka** — DXF postane zanesljiv izvozni format.

- **NAREJENO — a zapis je manjkal (ugotovljeno 2026-12-13).** Izvoz že piše `HEADER` (`$ACADVER = AC1015`, `$INSUNITS`, `$EXTMIN/$EXTMAX`), `TABLES` (`LTYPE: CONTINUOUS`, sloji), `BLOCKS` in `ENTITIES` (`js/export.js:55–71`). `test/izvoz.mjs` to preverja z 8 kontrolami (§8b.1: `$ACADVER`, obseg, vse 4 sekcije, `CONTINUOUS`, sloji v TABLES). **Ta vrstica je bila dodana šele naknadno — prej je dokument kazal, da je točko še treba narediti, čeprav je bila koda že združena.** Opomba za naprej: vsaka zaprta točka se zapiše v istem commit-u, v katerem je narejena.

#### P0-2 · Robusne 2D boolean operacije

- **Trenutno stanje (DEJSTVO):** `js/geometry.js` — **ni** union/difference/xor, samo `segIntersect`.
- **Pomanjkljivost:** ni izrezov v deskah, ni površin z luknjami, ni pravilnih prekrivanj.
- **Kdo ima bolje (DEJSTVO):** Clipper2 (BSL-1.0, i64 aritmetika), martinez-polygon-clipping (MIT).
- **Metoda:** **(a)** vključiti `martinez-polygon-clipping` (MIT, `npm i`) **ali** **(b)** lastna implementacija Martínez-Rueda-Feito po članku (2009).
- **Datoteke:** nova `js/geom2d.js`; uporaba v `js/model3d.js`, `js/facade.js`, `js/deck.js`.
- **Implementacija:** ~300–600 vrstic, vhod `{x,y}[]`.
- **Preverjanje:** površina unije = vsota − površina presečišča; 1000 degeneriranih parov (po vzoru polystrata); primerjava z FreeCAD/Inkscape (referenca).
- **Zahtevnost:** **NIZKA–SREDNJA**.
- **Korist:** **visoka** — odklene izreze, odprtine, pravilne površine.

- **REŠENO (2026-12-12):** `js/geom2d.js` + `test/geom2d.mjs` (49 kontrol).
  - **Knjižnica:** `@flatten-js/core` 1.7.1 + `@flatten-js/boolean-op` 1.1.4 — obe **MIT**, 28 KB (cjs), izbrani po `docs/cad-reference-index.md` §2.1 kot najboljša izbira za Roksal. *To je edina odvisnost, dodana v tem obsegu; pravilo "brez novih odvisnosti" je tu namenoma preklicano, ker lastna implementacija robustnega booleana ni realna v obsegu te točke.*
  - **API:** `ringArea`, `ringsArea`, `union`, `difference`, `intersection`, `xor`, `subtractObstacles`, `obstacleRect`, `pointInRings`, `describe`.
  - **Omejitve knjižnice (izmerjene):** vrže `Cannot read properties of null` kadar je rezultat prazen **ali** ko se operanda le dotikata v robu/točki. Zato: (a) vsak klic v `try/catch`, (b) rezultat se bere prek `poly.toJSON()` (ne `poly.faces` — to je `PlanarSet`), (c) ovire se **najprej unificirajo** in nato odštejejo enkrat (zaporedno odštevanje tiho izgubi poznejše ovire), (d) ovire in luknje se **vložijo za 1e-4 mm** v notranjost, da se rob ne dotika (`HOLE_EPS`).
  - **Ploščina:** lastna shoelace po obročih z orientacijo (zunanji CCW +, luknje CW −); `poly.area()` se **ne** uporablja, ker sešteva absolutne vrednosti in ne zna z luknjami.
  - **Izmerjeno:** L-oblika 21 m², 8/8 scenarijev (brez ovir 21e6; 1 notranja 20e6; čez rob 20,6e6; povsem zunaj 21e6; dve prekrivajoči 18e6; dve ločeni 20,5e6; steber na vogalu 20,75e6; pokritje vsega ~0). Unija/razlika/presečišče/XOR na 2×2 m in 1×1 m kvadratih: 7/3/1/6 m².
  - **Vgradnja v `js/deck.js`:** doda `summary.netArea` (neto za deske) in `summary.obstacleArea`; zunanja `summary.area` **ostane bruto** (ovire so odprtine, ki jih deske obidejo prek 1D intervalov — to je obstoječe, pravilno vedenje in test `test/deck.mjs` ga zaklepa). Opozorilo: *»Ovire (odprtine) zavzamejo X m² od Y m² – za polaganje desk ostane Z m².«*
  - **Preverjeno v brskalniku:** terasa 6000×4000 z oviro 1000×1000 → opozorilo vidno, brez napak konzole; `npm run check` `# fail 0`; build 71 chunkov / 4245 KB (+103 KB); UI audit 28/28.

#### P0-3 · Relativne tolerance v geometrijskem jedru

- **Trenutno stanje (DEJSTVO):** `js/geometry.js:43,46,54,96,206` — absolutni `1e-9`/`1e-12` na produktu dolžin.
- **Pomanjkljivost:** odvisnost od merila; skoraj vzporedni odseki lahko "izgubijo" presečišče.
- **Kdo ima bolje (DEJSTVO):** OCCT ("fuzzy" boolean, globalna toleranca), Clipper2 (integer).
- **Metoda:** norma par = `|a-b| ≤ ε_rel · max(|a|,|b|,1)`; za `segIntersect`: testirati `den` proti **dolžinam odsekov**, ne absolutno. Alternativa: skalirati koordinate v integerje (mm × 1000).
- **Datoteke:** `js/geometry.js`.
- **Implementacija:** ~30 vrstic.
- **Preverjanje:** **najprej izmeriti** obstoj napake (test 9, §7); nato primerjava rezultatov pred/po na 1000 naključnih parih.
- **Zahtevnost:** **NIZKA**.

- **ZAKLJUČENO (2026-12-12) — MERITEV POKAZALA, DA POSEG NI POTREBEN.** Plan sam predvideva to pot ("najprej izmeriti obstoj napake"). Meritve so zaklenjene v `test/tolerance.mjs` (22 kontrol); **če ta test pade, je treba P0-3 ponovno odpreti.**
  - **Presečišče odsekov, realne mere ≥ 100 mm** (75 kombinacij dolžin 100–20000 mm × kotov 1e-3–1e-9 × odmikov): **0 zgrešitev**.
  - **Velike koordinate** (do 10⁶ mm) + majhni odseki (50–200 mm): **0 zgrešitev**.
  - **Natančnost točke presečišča** v primerjavi z relativno referenčno implementacijo: razlika **< 1e-6 mm** na 300 naključnih parih.
  - **Homografija** (`gaussianSolve` pivot 1e-12): relativna napaka **~1e-16** pri merilih 100, 5 000, 10⁶ in 10⁷ — to je strojna meja, neodvisno od merila.
  - **Risanje lokov**: pri odmikih 1000 → 1e-4 mm se nobena točka loka ne oddalji od pričakovane; pravi lok (odmik 3000 mm) da r = 2541,67 mm.
  - **Zakaj poseg ne bi pomagal:** absolutna toleranca 1e-9 mm pri delovni meri 5000 mm pomeni **relativno natančnost 2e-13**, kar je **strožje** od predlagane relativne 1e-12. Predlog iz plana bi v Roksalovem obsegu toleranco **razrahljal**, ne zaostril.
  - **Zmana meja veljavnosti:** absolutna toleranca odpove šele pri odsekih **pod ~1 mm** (npr. L = 0,01 mm, kot 1e-5). Roksal dela v mm z merami 1000–50000 mm, zato te meje ne doseže. Meja je dokumentirana v testu, ne skrita.
  - **Posledica:** `js/geometry.js` ostaja **nespremenjen**. Tveganje regresije v 77 + 637 + 49 obstoječih testov je bilo realno, korist popravka pa nična.
- **Korist:** **srednja–visoka** (odvisno od meritve).

#### P0-4 · Dejanski prerez profila (podatkovni model)

- **Trenutno stanje (DEJSTVO):** `js/state.js:48–51` — samo `boardWidth`/`boardThick`/`spec`.
- **Pomanjkljivost:** ni romba, ni komor, ni ALU cevi kot geometrije; posledično ni poševnih rezov, izrezov, CNC.
- **Kdo ima bolje (DEJSTVO):** OCCT `TopoDS_Wire`, FreeCAD `Sketch`.
- **Metoda:** dodati `section: [{x,y},...]` v `PROFILES` (kontura v mm, sklenjena, CCW).
- **Datoteke:** `js/state.js`, `js/model3d.js`, `js/export.js`, `js/output.js`.
- **Implementacija:** podatek + uporaba; **~150–300 vrstic** skupaj.
- **Preverjanje:** površina prereza × dolžina ≈ masa/`kgPerM`; primerjava s katalogom proizvajalca.
- **Zahtevnost:** **SREDNJA**.
- **Korist:** **visoka** — temelj za P1-3 in P2.

- **DELNO NAREJENO — podatkovni model je, podatkov ni (stanje 2026-12-13).** `state.js` ima `normalizeSection()` in `sectionArea()`, `sectionCheck()` pa prerez **preveri proti masi** (gostota WPC 1,25–1,55 kg/dm³). `PROFILES` pozna `section: {w, h, holes[]}`.
  - **Dejstvo: od 40 profilov ima prerez samo 1** — `wc-rocaj-92x45` (92×45 z utorom 53×30). Vseh 39 ostalih je še vedno `{spec, boardWidth, boardThick}`.
  - **Zakaj se ne dopolni samodejno:** podatkov **ne izmišljujemo**. Preostalih 39 prerezov je treba prepisati iz proizvajalčevega kataloga (komore pri terasnih deskah, romb pri zaključnih letvah, ALU cevi). Dokler jih ni, izvoz ostane pri kocki — kar je pravilno, ne napaka.
  - **Kaj to odpre, ko bodo podatki:** 3D geometrija vseh profilov (P1-2 + P2-1 sta pripravljena, `prismMeshFromPolygon` jih sprejme takoj), prave komore v prerezu, utori.
  - **POJASNILO (2026-12-12) — točka NI blokirana za uporabnika.** Prejšnji zapis je lahko bralca zavedel, da je treba čakati na katalog. **Ročni vnos prereza že obstaja in deluje:**
    - **Kje:** Roksal Pisarna → Cenik in materiali → polje **»Oblika prereza«** (`#cat-new-section`) + gumb **»+ Dodaj profil«**.
    - **Sintaksa:** `obroba SxV ; luknja SxV @ x,y` — npr. `92x45; 53x30 @ 19.5,0`. Brez koordinat se luknja centrira: `92x45; 53x30`. Parser je `parseSectionText()` v `js/prerez.js` (podpira `x`, `×` in `*` kot ločilo, decimalno vejico in piko, vse število lukenj).
    - **Preverjeno prek UI (2026-12-12):** vnos `146x21` → toast *»Dodan profil Test deska 146x21 – na voljo v generatorjih«* → profil se **takoj pojavi v generatorju** (izmerjeno: 3 pojavitve v izbirnikih). Brez napak strani.
    - **Kontrola smiselnosti je vgrajena:** Pisarna → **»Pregled prerezov«** (`#pregled-prerezov`, `sectionAudit()`) primerja ploščino prereza z maso `kg/m` in gostoto WPC (1,2–1,55 kg/dm³). Če se ne ujemata, pokaže **opozorilo** — tako uporabnik takoj ve, ali je vnos smiseln.
    - **Kaj to pomeni:** 39 profilov brez prereza **ni ovira** — uporabnik jih vnese sam, ko mu je to potrebno. Katalog proizvajalca bi prihranil ročno delo, ni pa pogoj.
  - **Kar ostaja res odprto:** če želimo, da je **vseh 40 profilov** pravilnih *brez* ročnega dela, so potrebni podatki proizvajalca. To je vprašanje **udobja, ne zmožnosti**.

### P1 — Večja funkcionalnost

#### P1-1 · Reševalnik omejitev (parametrične zaklepke)

- **Trenutno (DEJSTVO):** ni omejitev; generatorji preračunajo vse.
- **Pomanjkljivost:** uporabnik ne more zakleniti mere.
- **Kdo ima bolje (DEJSTVO):** PlaneGCS (DogLeg/LM/BFGS/SQP), SolveSpace SLVS (Gauss-Newton).
- **Metoda:** **lastna implementacija** Gauss-Newton z Levenberg-Marquardt dušenjem, gosta Cholesky faktorizacija; poročanje DOF/konfliktov po vzoru PlaneGCS.
- **Datoteke:** nova `js/constraints.js`; povezava v `wpcfence.js`, `deck.js`.
- **Preverjanje:** znani primeri (trikotnik s tremi stranicami → 0 DOF; protislovje → konflikt); primerjava z rezultati v FreeCAD Sketcher (referenca).
- **Zahtevnost:** **VISOKA**.
- **Korist:** **visoka** (uporabniška izkušnja).

- **REŠENO (2026-12-12).** `js/constraints.js` — **lastna implementacija**, brez zunanjih knjižnic in brez kopiranja PlaneGCS (LGPL).
  - **Metoda:** Gauss-Newton z **Levenberg-Marquardt dušenjem** (λ se ob neuspehu ×4, ob uspehu ÷3), **gosta Cholesky faktorizacija** `A = L·Lᵀ` za korak `(JᵀJ + λI)·δ = −Jᵀr`, **numerični Jacobian** s centralno diferenco (korak `max(1e-6, |x|·1e-8)`). Če Cholesky odpove (matrika ni pozitivno definitna), se λ poveča — standardni LM pristop.
  - **DOF:** `DOF = št. spremenljivk − rang(J)`. Rang se računa z Gauss-Jordan s stolpičnim pivotiranjem in **relativno** toleranco (glede na največji element matrike), ne absolutno.
  - **Statusi:** `določen` (DOF 0), `podomejen` (DOF > 0), `konflikt` (rezidual omejitev ostane velik). Redundantne omejitve se zaznajo tako, da se vsaka omejitev odstrani in preveri, ali rang pade.
  - **Omejitve:** `distance`, `horizontal`, `vertical`, `coincident`, `fixPoint`/`fixX`/`fixY`, `angle`, `parallel`, `perpendicular`, `equalLength`, `custom` (uporabniška funkcija residualov).
  - **Izmerjeno:** trikotnik 3-4-5 z zaklepom A.xy in B.y → **DOF 0**, točke (0,0), (3000,0), (0,4000), rezidual **< 1e-6**; brez zaklepa smeri → **DOF 1** (zrcaljenje), kar je pravilno; pravokotnik 5000×3000 → DOF 0; protislovje (dve razdalji med istima točkama) → **konflikt z rezidualom točno 500** = kompromis med 1000 in 2000; reševanje pri merah 10 mm in 50 000 mm deluje.
  - **Praktična uporaba:** `solveRectLength(širina, površinaM2)` — naročnik poda želeno površino, reševalnik poišče dolžino. Izmerjeno: 4000 mm + 20 m² → **5000 mm**; 3000 mm + 18 m² → **6000 mm**.
  - **Popravljena napaka med delom:** brez omejitev je solver vračal DOF 0 (napačno — nič ni določeno); zdaj vrne `DOF = št. spremenljivk`.
  - **`test/omejitve.mjs`** (67 kontrol): Cholesky (L·Lᵀ = A, reševanje, indefinitna → null), rang matrike, trikotnik (podomejen in določen), konflikt, pravokotnik, koti, vzporednost, enake dolžine, sovpadanje, robustnost (mere 10 mm in 50 m, podvojene omejitve, redundantnost), praktični zaklep površine.
  - **VGRADNJA V UI (2026-12-12, dokončano):** obrazec terase dobi polje **»Zaklep površine (m²)«** in gumb **»Izračunaj dolžino«** (`index.html` + `js/deck.js`).
    - Uporabnik vnese želeno površino (npr. 20 m²) in širino; reševalnik izračuna dolžino tako, da velja `L × W = A`.
    - Rezultat se zapiše v polje dolžine in sproži ponovni izračun terase (`input` + `change`), tako da se predogled takoj posodobi.
    - Povratna informacija uporabniku: *»Dolžina 5000 mm pri širini 4000 mm → 20,00 m²«*.
    - Robustnost: vnos z decimalno vejico (`12,5`) se pretvori; neveljaven vnos → jasno opozorilo; pri poligonu zaklep ni smiseln in to pove (površino določajo vogalne točke).
    - **Izmerjeno v brskalniku:** 4000 mm + 20 m² → dolžina **5000** (predogled pokaže **20,00 m²**); 3000 mm + 18 m² → **6000** (**18,00 m²**); neveljaven vnos in poligon → pravilni opozorili; brez napak konzole. Polje ni prekoračeno (294 px = 294 px).
    - **`test/zaklep.mjs`** (28 kontrol): reševalnik za pravokotnik, ujemanje z dejansko generirano teraso (4 kombinacije), zaklep + ovire skupaj, robustnost vnosa, poligon.
    - **Končno stanje:** modul je zdaj **povezan z aplikacijo** in v bundlu (+7 KB). Prej je bil samostojen in ga bundler ni vključil.

#### P1-2 · Prizmatično 3D telo (prerez + pot)

- **Trenutno (DEJSTVO):** `elBox()` — AABB + Euler.
- **Pomanjkljivost:** poševni rezi, spoji, dejanske odprtine niso mogoči.
- **Kdo ima bolje (DEJSTVO):** OCCT `BRepOffsetAPI`, FreeCAD `Part::Extrude`.
- **Metoda:** **prizma** = prerez + dolžina + orientacija. Poševni rez = rez z ravnino (2D na prerezu). **Brez polnega B-Rep.**
- **Datoteke:** `js/model3d.js`, `js/export.js`.
- **Preverjanje:** volumen prizme = površina × dolžina; presek z ravnino pod 90° = pravokotnik; primerjava z FreeCAD `Part::Cut`.
- **Zahtevnost:** **SREDNJA–VISOKA**.
- **Korist:** **visoka** (verodostojnost, CNC).

- **REŠENO, MINIMALNA RAZLIČICA (2026-12-12).** `js/prism3d.js` + `js/export.js` + `js/model3d.js`.
  - **Dejanska napaka:** vsak element se je v GLB izvažal kot **enotna kocka**, skalirana na `L × W × H`. Profil z dejanskim prerezom (ročaj z utorom 53×30) se v 3D ni videl — utor je izginil.
  - **Pristop:** prerez (`{w, h, holes[]}`) → pravokotniki → prizma z ekstruzijo po dolžini. Zunanji obris minus luknja se razdeli na **do 4 trakove** (levo/desno/spodaj/zgoraj), kar je natanko pravilno in brez prekrivanj; če se luknja dotika roba, pripadajoči trak izpade.
  - **POMEMBNO — prerez je NEOBVEZEN:** v Roksalu ima **1 od 40 profilov** vpisan prerez (ročaj). Podatkov **ne izmišljujemo** — kjer prereza ni, izvoz ostane pri kocki. Novo polje `element.section` se prenese iz profila prek `elBox()`.
  - **Izmerjeno:** ročaj 92×45 z utorom 53×30 → ploščina iz pravokotnikov **2550 mm²** = `sectionArea()` natanko; volumen pri L = 3000 mm = **0,0076 dm³** = ploščina × L.
  - **Uradni `gltf-validator` (2.0.0-dev.3.10):** GLB z 0 napak in 0 opozoril v vseh scenarijih (samo kocke 1 744 B; ročaj + deska 4 584 B; tri prizme + rotacija 8 776 B; 200 elementov 302 176 B). Validator je bil nameščen **začasno** (`--no-save`) in **ni** odvisnost projekta.
  - **Napaka, ki jo je validator ujel:** `MESH_PRIMITIVE_POSITION_ACCESSOR_WITHOUT_BOUNDS` — POSITION accessor mora imeti `min`/`max`. Brez validacije bi to šlo v produkcijo.
  - **POMEMBNA ODKRITA NAPAKA IZ `main` (ne iz te točke):** gumb **GLB izvoz je bil ves čas pokvarjen** — koda je klicala `exportGLB().then(...)`, funkcija pa je sinhrona in vrne število, ne obljube → `Xn(...).then is not a function`. Popravljeno; po popravku izvoz vrne **99 KB / 760 elementov** brez napak. To je bilo prisotno že v commitu `1ed550a`.
  - **Omejitev (zavestna):** prerez je sestavljen iz **pravokotnikov**. Poljubni poligon (romb, krog) ta različica ne podpira — vrne kocko. Za Roksalove WPC profile to zadošča; nadgradnja je P2-1 (triangulacija z luknjami). **→ ODPRAVLJENO v P2-1 (2026-12-12):** `prismMeshFromPolygon` podpira poljuben obris in poljubno število lukenj; izvoz uporablja to pot. Glej P2-1 spodaj.
  - **Še ni narejeno:** poševni rezi (rez z ravnino), ekstruzija po krivi poti, STEP `ADVANCED_BREP`. To ostaja odprto za polno različico P1-2.
  - **`test/prerez3d.mjs`** (44 kontrol): prerez → pravokotniki, volumen, izbira prereza (1 mm toleranca), GLB struktura (bufferView poravnava, accessorji, min/max), elementi brez prereza ostanejo kocka.

#### P1-3 · Pravo preverjanje kolizij (ne AABB)

- **Trenutno (DEJSTVO):** `js/model3d.js:77` `buildConnections(tol=45)` — **ni** kolizij, je iskanje sosedov; AABB ne upošteva rotacije.
- **Pomanjkljivost:** prekrivanja niso zaznana; rotirani elementi napačno ocenjeni.
- **Kdo ima bolje (DEJSTVO):** OCCT `BRepExtrema_DistShapeShape`, `BRepAlgoAPI_Common`.
- **Metoda:** za prizmatična telesa: SAT (Separating Axis Theorem) za konveksne; za nekonveksne razdelitev na konveksne dele. Alternativa: 2D boolean na prerezih.
- **Datoteke:** `js/model3d.js`.
- **Preverjanje:** znani primeri (dve deski z znanim prekrivanjem); primerjava z FreeCAD `Part::Common` volumnom.
- **Zahtevnost:** **SREDNJA**.
- **Korist:** **visoka** (prepreči napačne ponudbe).

- **REŠENO (2026-12-12), delno — popravljena napačna ovojnica.** `js/kontrola.js` → `checkNoOverlaps()`.
  - **Dejanska napaka (izmerjena):** ovojnica se je računala kot `pos ± L/2`, torej **brez rotacije**. Pri zasukanih elementih (ograja z `rotZ`, nadstrešek z `dirs[i]·180/π`, terasa z `rot:{z:ang}`) to da napačno ovojnico.
  - **Izmerjeno pred popravkom:** pri 400 naključno rotiranih parih je metoda **zgrešila 98 od 115 dejanskih prekrivanj (85 %)**; lažnih alarmov 2.
  - **Popravek:** `checkNoOverlaps()` zdaj uporablja `trueAabb()` iz `js/model3d.js` (Eulerjeva rotacija vogalov → prava osna ovojnica) z varnostno mrežo (ob napaki se vrne na staro pot). **Nobene spremembe `model3d.js`** — funkcija `aabb()` je že obstajala in je bila pravilna; napačna je bila njena raba v `kontrola.js`.
  - **Izmerjeno po popravku:** prava ovojnica **0 zgrešitev**. Preverjeno tudi prek `runChecks()`: rotirano prekrivanje → `pregled`, ločena rotirana elementa → `ok`.
  - **`test/kolizije.mjs`** (23 kontrol): ovojnica upošteva rotacijo (90°, 45°, 0°, 360°, 180°), primerjava stara/prava metoda, degenerirani vhodi (`rot:null`, `rot:{}`, vse tri osi).
  - **Še odprto:** `buildConnections(tol=45)` še vedno uporablja AABB za iskanje **sosedov** (ne kolizij) — tam so lažni stiki dopustni in niso napaka. Prave kolizije so zdaj pokrite v `checkNoOverlaps()`.

### P2 — Napredni CAD

#### P2-1 · Triangulacija z luknjami (za izrez)

Clipper2 (BSL-1.0) ima triangulacijo; alternativa lastna ear-clipping + luknje. Zahtevnost **SREDNJA**, korist **srednja**.

- **NAREJENO (2026-12-12).** `js/triangulate.js` (nov modul) + `js/prism3d.js` (`prismMeshFromPolygon`, `prismMeshFromSection`) + `js/export.js` (izvoz uporablja novo pot).
  - **Odločitev: LASTNA implementacija.** `earcut` 3.2.4 je na voljo in je **ISC** (dovoljena licenca), a je ne potrebujemo — lastna koda ohrani **nič odvisnosti** in jo je mogoče prilagoditi roksalovim prerezom (utori, odprti na rob). Plan to izrecno dopušča kot alternativo Clipper2.
  - **Kaj podpira:** poljuben zunanji obris (romb, krog, U-oblika, L-oblika) + poljubno število lukenj, s katerim koli vrstnim redom oglišč (CCW/CW se normalizira).
  - **Algoritem:** luknje se združijo z zunanjim obrisom prek **mostov** (bridges) — najbolj desno oglišče luknje se poveže z najbližjim vidnim ogliščem obrisa, nato navaden **ear-clipping** O(n²) z varovalom `n²+100`.
  - **Tri prave napake, ki so se pokazale pri testiranju (in so popravljene):**
    1. **Most se ni zaključil nazaj na obris.** Po obhodu luknje je bilo zaporedje `P, M, h1..h3, M` in nato nadaljevanje obrisa — manjkalo je **vrnitev na P**. Posledica: rez čez poligon in izgubljena ploščina (6900 namesto 8400). Popravljeno z `[..., hRot, M, P, ...]`.
    2. **`orientation()` je vračala obrnjene vrednosti** (svoje znamenje je imela v nasprotju s `polygonArea`), zato se luknja ni obrnila v CW in most se je zvil. Zdaj je definirana prek `polygonArea` — enaka definicija na obeh mestih.
    3. **`pointInTriangle` je štel rob kot znotraj.** Most ustvari **podvojeni oglišči** P in M, ki ležita natanko na robu kandidatnih trikotnikov; če rob šteje kot znotraj, ni nikoli najdeno uho. Zdaj velja **strogo znotraj**, podvojena oglišča mostu pa se pri preverjanju izrecno preskočijo.
  - **Poseben problem — utor, odprt na rob (ročaj).** Luknja, ki se dotika zunanjega roba, **ni luknja** ampak vbočitev obrisa; triangulacija z mostovi tu ne more delovati. Zato `sectionToBands(sec)` prerez razdeli na **pravokotne pasove** po y: znotraj pasu je luknja strogo znotraj (veljavna luknja) ali pa gre za utor/prehod in se pas razdeli po x ter deli brez snovi izpadejo. Skupna ploščina pasov = ploščina prereza.
  - **Kaj to prinese (dejanske številke):**
    - Ročaj 92×45 z utorom 53×30 (utor se dotika spodnjega roba) → **2550 mm²** natanko, 3 pasovi, 6 trikotnikov.
    - Kvadrat 100×100 z luknjo 40×40 → **8400 mm²**, 8 trikotnikov, napaka **0**.
    - Dve luknji → 8700 mm²; tri luknje → 9150 mm²; krog 32 oglišč z luknjo → 48 trikotnikov, ploščina natanko.
    - ROMB 67×26 → 871 mm²; KROG R=1000 (32 oglišč) → 30 trikotnikov, 0,64 % pod analitično (posledica 32-ogliščnega približka, ne napake algoritma).
  - **VOLUMEN SPLOH:** prejšnja različica (`sectionToRects`) je z več kot **eno** luknjo vrnila **polno kocko** — torej napačen volumen. Primer: prerez 100×100 z dvema luknjama (400 + 900 mm²) je prej dal 10 000 000 mm³/m, zdaj **8 700 000 mm³/m** (pravilno). `prismVolume()` zato uporablja novo pot.
  - **Poljubni obrisi:** `prismMeshFromPolygon(outer, holes, L)` zgradi čela iz triangulacije + plašč iz vsakega roba obrisa in vsake luknje (normale računane na rob, vse enotske). Za ROMB in KROG to pomeni **pravo geometrijo namesto kocke**.
  - **Uradni `gltf-validator`:** **0 napak, 0 opozoril** v vseh scenarijih — ročaj z utorom (4 780 B), ročaj + deska + polna (6 368 B), rotacije (7 968 B), 200 elementov (330 896 B), terasa 4×3 m s 113 elementi in 21 deskami z ročajem (80 260 B, 23 mrež), ograja z ročajem (12 364 B). Validator je nameščen **začasno** (`--no-save`), ni odvisnost projekta.
  - **Zmogljivost:** terasa 6×5 m (278 elementov, 72 mrež) → geometrija 21 ms, GLB 7 ms, bin 168 KB. Mreža ročaja 4000 mm: **84 vrhov** (prej 72), **36 trikotnikov** (enako), **volumen identičen** (0,01020 dm³) — torej nižja cena geometrije ob pravilnem volumnu.
  - **`test/triangulacija.mjs`** (67 kontrol): orientacija/ploščina, poligoni brez lukenj (kvadrat, L, U, romb, krog, 50 m), luknje (1/2/3, romb z luknjo, krog z luknjo), prerez → pasovi (ročaj, poln prerez, luknja na sredini, dve luknji, utor na vrhu, luknja čez celo širino, utor + notranja luknja), 3D mreže (volumen, enotske normale, indeksi v mejah), robustnost (null, 2 točki, podvojene točke, luknja zunaj obrisa, 1 mm, 50 m).
  - **Omejitev (zavestna):** triangulacija je O(n²) in ni optimalna po številu trikotnikov — za Roksalove prereze (4–32 oglišč) je to neopazno. Poševni rezi in ekstruzija po krivi poti ostajajo odprti (P1-2 polna različica).
  - **STRANSKI POPRAVEK — E2E je padal že na `main` (PR #28–#32).** Vzrok ni bil v aplikaciji: `test/e2e.mjs` je klical `import('/js/copilot.js')` in `import('/js/welcome.js')`, a `scripts/build.mjs` v `public/` **namerno ne kopira izvornih modulov** (oddata se samo `app.bundle.js` + chunkovi z vsebinskim hashom). Ob prvem trku z golim uvozom `@flatten-js/core` (brskalnik nima uvozne mape) je uvoz padel z *Failed to resolve module specifier @flatten-js/core*. Popravljeno: test modul poišče med **že naloženimi viri strani** (`performance.getEntriesByType('resource')`) in ga uvozi iz dejanskega chunka; ker je `copilot-*.js` len (lazy), ga test najprej sproži prek UI (gumb `#btn-palette` → iskanje „soma“ → klik na `.pal-row`). **E2E: 102 uspelih, 0 padlih** (prej 99/3). Pravilo za naprej: v E2E nikoli ne uvažaj surovega `js/*.js`, vedno uporabi pot strani/UI.

#### P2-2 · Pravi B-Rep STEP izvoz — NAREJENO (2026-12-12)
Namesto `POLY_LOOP` (`js/export.js`) izvoziti `ADVANCED_BREP` iz prizem. Zahtevnost **VISOKA**, korist **srednja** (odvisna od P1-2).

- **STANJE: NAREJENO in MERJENO.** `js/export.js` ima `buildSTEPBRep()` / `exportSTEPBRep()`, gumb **»STEP (B-Rep, trdno)«** (`#ex-step-brep`) v Pisarni → Izvoz. Površinski izvoz (`#ex-step`) ostaja, ker je za hiter pregled še vedno uporaben.
- **Kaj je bilo narobe s starim izvozom:** površinski model (`SHELL_BASED_SURFACE_MODEL` + `OPEN_SHELL` + `POLY_LOOP`, 12 ploskev) **ni bil veljaven STEP** — v glavi je pisalo `FILE_NAME(...,['Roksal'],...)`, tj. seznam v **oglatih** oklepajih, kar STEP ne pozna. Bralnik `steputils` je zato vrgel `ParseError: Unexpected character [ in line 4`. Popravljeno na `('Roksal')`; po popravku bralnik prebere **54 entitet**. To je bil **pravi pokvarjen izvoz v produkciji**, ne le kozmetika.

**Pot do delujočega B-Repa (izmerjeno, ne uganjeno):**

| Korak | Izmerjeni izid (OCP/OpenCASCADE na `/tmp/*.step`) |
|---|---|
| `MANIFOLD_SOLID_BREP` sam | branje OK, a **korenov 0, teles 0** — OCC ne prenese nič |
| + `PRODUCT` veriga (`PRODUCT_DEFINITION` → `PRODUCT_DEFINITION_SHAPE` → `SHAPE_DEFINITION_REPRESENTATION` → `ADVANCED_BREP_SHAPE_REPRESENTATION`) | **korenov 1**, a še **teles 0**; explorer: **2 lupini, 0 ploskev** |
| + `AXIS2_PLACEMENT_3D` kot prvi element reprezentacije | še vedno **teles 0** |
| + `PLANE('',#axis)` z **enim** argumentom namesto treh | **1 telo, 6 ploskev, 24 robov, `BRepCheck` VELJAVEN**, volumen **5 000 000 mm³** |

- **PRAVI VZROK (to je bilo jedro težave).** `PLANE` je v STEP entiteta z **natanko enim** argumentom — `AXIS2_PLACEMENT_3D`. Prejšnja različica je pisala `PLANE('',#point,#dir,#dir)` s **treh argumenti**. Datoteko je bilo mogoče sintaktično prebrati, lupine so se ustvarile, a OCC je **vse ploskve zavrnil** in vrnil lupino z **0 ploskvami** — zato je bil volumen 0 in `BRepCheck` neveljaven. Koordinate, deljeni vrhovi in robovi so bili **že pravilni**; napaka je bila le v entiteti `PLANE`. Vredno si je zapomniti: **STEP bralnik ne javi napake, če je entiteta oblikovno napačna — telo preprosto ne nastane.** Zato je treba preverjati s pravim jedrom (OCP), ne le s sintaktičnim bralnikom.
- **Druga napaka, ki bi se sicer skrila: normala ploskve pri rotaciji.** Predloga `BREP_BOX_FACES` velja le za nerotirane elemente. Pri elementu, zavrtenem za 45°, je normala iz predloge ostala `(0,0,±1)`, čeprav je ravnina nagnjena — OCC je ploskev sprejel, a izračunal **2 733 337 mm³ namesto 1 600 000 mm³**. Popravljeno tako, da se normala izpelje iz **dejanskih vrhov ploskve** (Newellova metoda). Po popravku: 45° → **1 600 011 mm³** (odstopanje 11 mm³ = 0,0007 % zaradi zaokroževanja koordinat na 3 decimalke), 90° v vsaki osi → **natanko 6 000 000 mm³**, kombinirana 37°/53°/71° → **5 999 961 mm³** (0,0006 %).
- **Manjša razlika v zapisu:** OCC za enojno zanko uporablja `FACE_BOUND` (ne `FACE_OUTER_BOUND`); uporabljeno enako. `FACE_OUTER_BOUND` je sicer veljaven, a ker imamo eno zunanjo zanko brez notranjih, je `FACE_BOUND` bližje referenci.
- **Topologija je deljena:** 8 vrhov, 12 robov, 24 orientiranih robov na kvader (`edgeCache` s ključem `min-max`); pri obrisu z n oglišči je 2n vrhov, 3n robov in n+2 ploskev. To je pogoj za manifoldnost; če bi vsaka ploskev imela svoje vrhove, bi jih bilo 24 in 48 in model ne bi bil sklenjen.
- **NADGRADNJA (2026-12-12, isti PR): utor ročaja je zdaj pravi prerez.** Prej se je ročaj 92×45 z utorom 53×30 izvozil kot **polna škatla — 16 560 000 mm³ namesto 10 200 000 mm³ (62 % preveč materiala)**. To je bila resnična napaka izvoza, ne kozmetika: kupec bi v CAD videl 1,6-krat več materiala, kot ga je v kosu.
  - **Ključno spoznanje:** utor, ki se dotika roba prereza, **NI luknja (`INNER_BOUND`), ampak VBOČITEV zunanjega obrisa**. Zato `INNER_BOUND` sploh ni bil potreben. Nova funkcija `sectionOutline(section)` v `js/export.js` zgradi **zunanjo zanko z vbočitvami**: utor, odprt navzdol ali navzgor, vpne v obris. Ploščino preveri s shoelace in vrne `napaka`, da se tiho ne izvozi napačno.
  - **Izvoz je zdaj splošen prism iz obrisa:** 2 pokrova + n stranskih ploskev za n-ogliščni obris. Ročaj ima 8 oglišč → **10 ploskev, 16 vrhov, 24 robov**.
  - **Izmerjeno (OCP):** ročaj L=4000 → **10 200 000 mm³ natanko** (= 2550 × 4000), utor na zgornjem robu → **6 400 000 mm³ natanko** (= 3200 × 2000), utor združen z rotacijo 45° → 6 400 077 mm³ (0,001 % zaokroževanje), vse `BRepCheck` **VELJAVEN**.
  - **Kaj je še odprto:** samo **prava notranja luknja** (ne dotika se nobenega roba) potrebuje `INNER_BOUND`, ki ga **ne podpiramo** — tak element se **ne izvozi tiho napačno**, ampak v `skipped[]` in toastu. Enako velja za utor čez celo širino (razdeli kos). Noben od 40 profilov v katalogu ni tak; trenutno ima prerez 1 profil.
  - **Konvencija osi (pomembno za naprej):** aplikacija ima **dolžino po X**, prerez pa v ravnini **(y, z)** — enako kot `prismMeshFromPolygon`. Prva različica generalizacije je dala L po Z in je test to ujel (širina in višina sta se zamenjali glede na 3D prikaz). Tega ne spreminjati brez hkratne spremembe `prism3d.js` in GLB.
- **UVOZ B-Rep — krog je sklenjen (2026-12-12).** Prej je `parseSTEP` bral **samo `POLY_LOOP`** (površinski model), zato aplikacija **ni mogla uvoziti lastnega B-Rep izvoza** — izvoz je bil enosmeren. Dodan `parseSTEPBRep()`, ki bere `MANIFOLD_SOLID_BREP` → `CLOSED_SHELL` → `ADVANCED_FACE` → `FACE_BOUND` → `EDGE_LOOP` → `ORIENTED_EDGE` → `EDGE_CURVE` → `VERTEX_POINT`; `importSTEPText()` da B-Repu prednost, na `POLY_LOOP` pade le, če teles ni.
  - **Izmerjeno:** izvoz 2 teles (kocka 1000×100×50 pri (0,0,0), ročaj 4000×92×45 pri (3000,0,0)) → uvoz prebere **2 telesi z enakimi merami in pozicijami** (kocka 8 vrhov, ročaj 16 vrhov — vbočitev se ohrani).
  - Testi: `test/brep.mjs` **91/91** (dodano poglavje *»KROG: izvoz → uvoz«* in *»Uvoz površinskega modela še deluje«*).
- **Preverjanje:** `test/brep.mjs` (**60 kontrol**) — struktura (`MANIFOLD_SOLID_BREP`, `CLOSED_SHELL`, `ADVANCED_FACE` × 6, ni `OPEN_SHELL`/`POLY_LOOP`), deljeni vrhovi/robovi (8/12/24/6), `PLANE` z **enim** argumentom, produktna veriga, glava brez `[...]`, geometrija (1000 × 100 × 50 = 5 000 000 mm³), normale enotske tudi pri rotaciji, več teles, pošteno prijavljen prerez z luknjami, prazen model, čist Node brez DOM.
- **Merilo uspeha — doseženo:** kocka 1000 × 100 × 50 → **1 telo, 6 ploskev, volumen 5 000 000 mm³, `BRepCheck` VELJAVEN** v pravem CAD jedru (OpenCASCADE prek OCP), ne le po lastni trditvi.
- **Realna ocena koristi:** STEP je za Roksala manj pomemben kot CNC (P2-3), ker kupec prej potrebuje razrez kot B-Rep za CAD. Zato je bil P2-3 narejen prej.

#### P2-3 · CNC konture in G-koda
Iz prereza + reza generirati konture za razrez. Zahtevnost **VISOKA**, korist **visoka** za proizvodnjo, a **šele** po P0-4 + P1-2.

- **DELNO NAREJENO (stanje 2026-12-13).** Obstaja **strojni razrez CSV** (`test/strojnjica.mjs`, 27 kontrol) — seznam kosov; **konture razreza so zdaj narejene** (glej spodaj). **ODPRTO ostaja G-koda**, ker zahteva podatke o stroju.
- **Predpogoj P1-2 + P2-1 je izpolnjen:** `js/triangulate.js` da konturo, `sectionToBands` in `triangulate` pa pravilno ploščino z luknjami.
- **Kaj manjka do G-kode:** (1) kontura reza iz obrisa + lukenj v poti orodja, (2) izravnava na tolerance stroja, (3) vrstni red in `G0/G1` s pomiki, (4) vpenjanje/tab-i. To je ~400–700 vrstic in **zahteva podatke o stroju** (delovno območje, hitrosti, premer orodja) — brez njih bi bili parametri izmišljeni.
- **Kaj je treba dobiti od Roksala:** kateri stroj/format (G-koda, DXF, SVG, HPGL), premer orodja in tolerance.

- **VMESNI KORAK NAREJEN (2026-12-13).** `js/cutcontour.js` + gumba **»Konture razreza (DXF)«** in **»Konture razreza (SVG)«** v Pisarni → Izvoz.
  - **Kaj naredi:** iz prereza + dolžine kosa zgradi **2D konturo**: zunanji obris (L × višina prereza) in notranje luknje, raztegnjene po dolžini. Za CNC je to natanko to, kar potrebuje — ne seznam kosov, ampak geometrijo.
  - **Zakaj NE G-koda:** G-koda zahteva podatke o stroju (delovno območje, hitrosti, premer orodja, vpenjanje). Brez njih bi bili parametri **izmišljeni**. Kontura je geometrija, ki jo poznamo natanko, in jo sprejme vsak CAM.
  - **DXF:** `HEADER` (`$ACADVER AC1015`, `$INSUNITS = 4` = mm), `TABLES` (LTYPE + 3 sloji: `CUT_OUTER`, `CUT_HOLES`, `CUT_LABELS`), `BLOCKS`, `ENTITIES`. Vse polilinije zaprte.
  - **SVG:** enote **mm** v `width`/`height` in `viewBox`, ločene skupine `cut-outer` / `cut-holes` / `cut-labels`.
  - **Združevanje:** enaki kosi (enak prerez + enaka dolžina) se združijo — 20 enakih desk = **en program**, ne 20.
  - **Pravilo o luknjah:** luknja, ki se dotika roba prereza po **višini**, je vbočitev (utor) in je v konturi ni. Luknja, ki gre čez **celo širino** prereza, ni luknja ampak prerez na dva dela — tudi nje ni. Oba primera se uporabniku **izpišeta kot opozorilo**, ne tiho izpustita.
  - **Dve pravi napaki, ki jih je ujel šele zunanji validator (ezdxf 1.4.5):**
    1. `LWPOLYLINE` brez podrazreda `AcDbEntity` pred `AcDbPolyline` → ezdxf je datoteko **zavrnil** (`DXFStructureError`). Lastni test tega ni ujel, ker je preverjal le nize.
    2. Glave tabel (`TABLE`) brez ročice (5) in `AcDbSymbolTable` → ezdxf je poročal *Fixed invalid table head handle*.
    Po popravkih: **0 napak, 0 popravkov**, `AC1015`, `$INSUNITS = 4`.
  - **Preverjeno v brskalniku (prava pot prek UI):** ograja z izbranim profilom `wc-rocaj-92x45` → *»Konture razreza: 1 različnih kosov, 1 kosov (DXF, sloja CUT_OUTER/CUT_HOLES)«*; preneseni DXF 965 B, ezdxf: **0 napak / 0 popravkov**, obris zaprt, **5000 × 45 mm**; SVG 392 B, `5080 mm` širine.
  - **Pravilno obnašanje brez prereza:** če noben element nima prereza (npr. terasa, kjer so vsi profili deske brez `section`), izvoz **ne naredi prazne datoteke**, ampak sporoči *»Kontur razreza ni mogoče narediti: noben element nima prereza v katalogu. Podatkov ne izmišljujemo.«*
  - **V paketu ZIP:** `konture-razreza.dxf` + `konture-razreza.svg` se dodata samodejno, če je vsaj en element s prerezom.
  - **`test/konture.mjs`** (66 kontrol): ploščina = prerez × dolžina, notranje luknje, izločitev utora na robu in luknje čez celo širino, degenerirani vhodi, združevanje, DXF struktura (vključno z `AcDbEntity` pred podrazredom), SVG (mm, zaprte poti), povzetek.
  - **Kaj še manjka do prave G-kode:** kontura poti orodja z izravnavo na tolerance stroja, vrstni red `G0/G1`, vpenjanje/tab-i — in **podatki o stroju**.

---

## 7. FAZA 7 — NAČRT EMPIRIČNEGA PREVERJANJA

> **IZVEDENO (2026-12-12).** Vseh 11 testov (10 iz tabele + 9b) je zdaj izvršljivih:
> `test/faza7.mjs`, **71 kontrol**, vključeno v `npm run check`. Spodnja tabela je
> ostala nespremenjena, ker so pričakovanja v njej **ročni izračuni** — test jih
> dobesedno prepiše in primerja z izmerjenim.
>
> **Rezultat: 71/71 kontrol, 0 odstopanj od analitičnih vrednosti.**
>
> **POMEMBNO — test je med izvajanjem ujel tri napake v LASTNI testni kodi in eno v programu:**
> 1. **Resnična napaka v programu (`js/prism3d.js`): obrnjeni trikotniki plašča.**
>    Vrstni red vogalov kvada je bil `p(-X), p(+X), q(+X), q(-X)`, kar da geometrijsko
>    normalo **nasprotno** deklarirani `(0,nx,ny)`. Meritev: **8 od 12 trikotnikov kocke
>    obrnjenih**, predznačena vsota trikotnikov **−333 333** namesto **+1 000 000**.
>    Posledica v produkciji: **back-face culling** v brskalniku bi pokazal luknje v modelu
>    (GLB, STL, 3MF). **Zakaj tega ni ujel obstoječi test:** preverjal je le, da so normale
>    **enotske** (dolžina 1), ne pa ali so **skladne z usmerjenostjo trikotnikov**.
>    Popravljeno: pravilen vrstni red za zunanji obris (`p-,q-,q+,p+`) ločen od lukenj
>    (`p-,p+,q+,q-`, ker luknja že pride obrnjena). Po popravku: kocka **12/12 skladnih**,
>    divergenca natanko **1 000 000**; ročaj **28/28 skladnih**, **10 200 000**.
>    Zaščita: `test/triangulacija.mjs` zdaj preverja skladnost normal **in** volumen po
>    Gaussovi formuli (69 kontrol, +2).
> 2. **Napaka v testu:** formula za volumen iz mreže je za trikotnik v ravnini `x = hx`
>    pričakovala `ploščina × hx`, dejansko da `ploščina × hx / 3` (prostornina tetraedra).
>    Faktor 1/3 je **pravilen** — pričakovanje je bilo napačno.
> 3. **Napaka v testu:** luknja Ø50 (r = 25) v ploščo 146 × 21 **ne gre** (segla bi od
>    y = −14,5 do 35,5). Triangulacija je pravilno vrnila `ok: false`; za test z luknjo
>    je treba r = 8.
> 4. **Napaka v testu:** 64-kotnik ima **0,16 %** odstopanja od pravega kroga (matematično
>    pravilno). Za merilo ±0,1 % je treba **100 stranic** (0,066 %).
>
> **Zaključek:** vsa odstopanja so bila najprej videti kot napake programa, a so se ob
> analizi izkazala za napake v pričakovanjih — **razen prve**, ki je bila resnična in je
> zdaj odpravljena. To je natanko namen Faze 7: ločiti, kaj je napaka in kaj ni.

**Splošna merila:**
- **Dopustno odstopanje:** geometrija **±0,5 mm** (skladno z Roksalovo navedbo `razrez ±0,5 mm`, `js/state.js:171`); površina **±0,1 %**; volumen **±0,5 %**.
- **Kdo je pravilnejši:** kadar se rezultata razlikujeta, se za pravilnega šteje tisti, ki se ujema z **neodvisnim analitičnim izračunom** (ročno izračunana vrednost), ne z drugim CAD-om. **FreeCAD ni avtoriteta — je le drugi mnenje.**

| # | Test | Vhodni podatki | Pričakovana geometrija | Merilo | Kako ugotoviti pravilnejšega |
|---|---|---|---|---|---|
| **1** | WPC profil s prerezom | POLNA-100: 100 × 12 mm, dolžina 5800 | Pravokotnik 100×12; površina 1200 mm²; volumen 6.960.000 mm³ | ±0,5 mm; ±0,1 % površine | Ročni izračun: 100×12×5800 |
| **2** | Dva profila pod 90° | Dva POLNA-100, stik na vogalu | Kot 90,000°; stik brez preseganja | kot ±0,1°; preseganje 0 | Kotomer + ročni izračun |
| **3** | Poševni rez pod kotom | Profil 100×12, rez pod 30° | Rez 30,000°; dolžina reza 24 mm (12/sin30) | ±0,5 mm | Trigonometrija: 12/sin(30°) = 24 |
| **4** | Izrez odprtine | Deska 146×21, luknja Ø50 na sredini | Površina = 146×21 − π×25² = 3066 − 1963,5 = **1102,5 mm²** | ±0,1 % | Analitično (π r²) |
| **5** | Presek dveh teles | Dve prizmi, ki se prekrivata | Volumen presečišča = analitično | ±0,5 % | Ročni izračun za preprost primer |
| **6** | Sestav steber+letev+pritek | ALU steber 60×60, letev 40×60, vijak | Pravilni stiki; brez prekrivanja 0 | ±0,5 mm | 3D meritev v FreeCAD |
| **7** | Terasa z naklonom | 6,0 × 3,6 m, naklon 2 % | Višinska razlika 72 mm; površina 21,6 m² | ±0,5 mm; ±0,1 % | 6000 × 0,02 = 120 mm po dolžini |
| **8** | Stopnice z različnimi višinami | 12 stopnic, skupna višina 2000 mm, globina 280 mm | 12 × 166,67 → 166/167; **vsota natanko 2000** | vsota = 2000 **natanko** (ne ±) | `roundChain` (largest remainder) mora dati vsoto 2000; ročna kontrola seštevka |
| **9** | Nepravilna ograja, več segmentov | L-oblika z vrati (kot v tem poročilu) | Verige kot se zaprejo; polja enakomerna | vsota = skupna dolžina natanko | `test/tocnost.mjs` že to preverja |
| **10** | Kompleksna konstrukcija | 50+ elementov | Brez kolizij; BOM se ujema s štetjem | 0 kolizij; 0 razlik | Primerjava BOM z ročnim štetjem |

**Dodatni test (kritičen za P0-3):**
- **Test 9b — tolerance:** 1000 parov odsekov z naključnimi koti 0–1° in dolžinami 100–12.000 mm; preveriti, ali `segIntersect` vrne `null`, ko bi moral vrniti presečišče znotraj ±0,5 mm. **To je edini način, da ugotovimo, ali je §1.2.1 resnična napaka ali teoretična.**

**Metodologija primerjave (PREDLOG):**
1. Roksal izvozi **DXF** (2D) in **STL** (3D).
2. FreeCAD odpre DXF in izmeri; odpre STL in izmeri volumen.
3. Rezultati se zapišejo v tabelo s pričakovano analitično vrednostjo.
4. **Odstopanje od analitične vrednosti** je merilo kakovosti — ne odstopanje med CAD-i.

---

## 8. FAZA 8 — PRIMERJALNI TABELI

### Tabela A — CAD-orodja

| CAD-orodje | Največja prednost | Uporabnost za razvoj Roksala | Prenosljivost pristopov | Licenčno tveganje | Zahtevnost |
|---|---|---|---|---|---|
| **FreeCAD** | odprt, B-Rep + Sketcher + Python API | **visoka** (referenca, laboratorij) | visoka (kot *referenca*) | **nič** (le kot orodje) | nizka |
| **OCCT** | industrijska B-Rep robustnost | srednja (referenca) | srednja | **visoko** v produkciji (LGPL) | visoka |
| **LibreCAD** | DXF R12–R2018, libdxfrw | srednja (referenca formata) | srednja (specifikacija) | **zelo visoko** (GPL-2.0) | nizka |
| **QCAD** | zrel 2D, JS skripte | nizka–srednja | srednja | **zelo visoko** (GPL-3.0) | srednja |
| **SolveSpace** | najčistejši reševalnik omejitev | **visoka** (algoritem) | **visoka** (postopek) | **zelo visoko** (GPL-3.0) | srednja |
| **PlaneGCS (WASM)** | FreeCAD solver v brskalniku | visoka | srednja | **visoko** (LGPL) | srednja |
| **Clipper2** | 2D boolean, BSL-1.0, integer | **zelo visoka** | **zelo visoka** | **nič** | **nizka** |
| **martinez (MIT)** | 2D boolean, čist JS | **zelo visoka** | **zelo visoka** | **nič** | **nizka** |
| **polystrata (MIT)** | robusten WASM boolean | srednja | visoka | **nič** | srednja |
| **occt-wasm** | OCCT v brskalniku | srednja | nizka | **visoko** (LGPL) | visoka |

### Tabela B — Področja Roksala

| Področje Roksala | Trenutna rešitev (DEJSTVO) | Najboljši referenčni CAD | Predlagana izboljšava | Pričakovana korist |
|---|---|---|---|---|
| **Geometrijsko jedro** | 2D, abs. tolerance `1e-9` (`geometry.js:43`) | OCCT, Clipper2 | relativne tolerance / integer | stabilnejši snap |
| **2D boolean** | **ne obstaja** | Clipper2 / martinez | MIT/BSL knjižnica | izrezi, odprtine |
| **DXF izvoz** | samo `ENTITIES` (`export.js:25`) | libdxfrw (spec.) | `HEADER`+`TABLES`+`BLOCKS` | odpira se povsod |
| **DXF uvoz** | LINE/CIRCLE/ARC/TEXT/LWPOLY (`export.js:2`) | LibreCAD | razširiti na BLOCK/INSERT | uvažanje risb |
| **Snap** | end/mid/center/inter/perp/grid (`editor.js:62`) | QCAD | ohraniti + robustnost presečišč | stabilnejši |
| **Kotiranje** | h/v/aligned/angle/radius/diameter/elev/chain/section/detail (`dims.js:10–54`) | QCAD | samodejno razporejanje | manj prekrivanja |
| **3D telo** | **AABB + Euler** (`model3d.js:41`) | OCCT, FreeCAD | prizma (prerez + pot) | poševni rezi, spoji |
| **Prerez profila** | samo `boardWidth×boardThick`; utor ročaja 53×30 (`state.js:54`) **ni modeliran** | OCCT `TopoDS_Wire` | `section: {x,y}[]` | temelj za 3D/CNC |
| **Kolizije** | AABB tol. 45 mm – **ni kolizij** (`model3d.js:77`) | OCCT `BRepExtrema` | SAT na prizmah | prepreči napačne ponudbe |
| **Parametričnost** | regenerativna, brez omejitev | PlaneGCS / SLVS | lastni Gauss-Newton | zaklepke mer |
| **Razrez** | 1D FFD/BFD (`cutplan.js:8`) | **že ustrezno** | dopolniti le z rezi | mala |
| **Kosovnice** | `assignPieceNumbers` (`model3d.js:64`) | – | **že ustrezno** | – |
| **Izvoz GLB/USDZ/IFC** | preverjeno z uradnimi odjemalci (`test/interoperabilnost.mjs:1–3`) | – | **že ustrezno** | – |
| **STEP** | `POLY_LOOP` – facetiran (`export.js:268`) | OCCT | `ADVANCED_BREP` (P2) | prava izmenjava |

---

## 9. FAZA 9 — ODGOVORI NA KONČNA VPRAŠANJA

### 1. Ali je smiselno uporabiti drug CAD kot razvojno orodje?

**DA, a izključno kot referenco in laboratorij — nikoli kot produkcijsko odvisnost.**

**Utemeljitev (UGOTOVITEV):** Roksalove vrzeli **niso** v tem, da ne bi znal risati, ampak v **treh manjkajočih temeljih**: prerez, boolean, omejitve. Za vsakega od njih obstaja **zrela, licenčno čista rešitev v JS ekosistemu** (Clipper2/martinez za boolean; Gauss-Newton za omejitve). Zato zunanji CAD ni potreben za **izvedbo** — potreben je za **verifikacijo**.

### 2. Kateri CAD je najbolj primeren?

**FreeCAD** — ker je: (a) brezplačen in brez omejitev, (b) **LGPL-2.1**, kar omogoča uporabo kot orodje brez posledic za Roksalovo kodo, (c) ima **Python API** za avtomatizacijo, (d) uporablja **isti OCCT**, ki je referenca industrije, (e) ima **Sketcher z PlaneGCS** — neposredno referenco za omejitve.

**Drugi vir, enako pomemben:** **SolveSpace** — zaradi **berljivosti** reševalnika (majhna koda, jasen Gauss-Newton). Tu je FreeCAD manj pregleden.

### 3. En CAD ali kombinacija?

**Kombinacija, a strogo ločena po namenu:**
- **FreeCAD** → splošna geometrijska referenca + DXF/STEP primerjava.
- **SolveSpace** → učna referenca za **reševalnik omejitev** (koda je kratka in razumljiva).
- **Clipper2 / martinez** → **neposredna knjižnica** (MIT/BSL — edina, ki gre v produkcijo).
- **LibreCAD / QCAD** → **samo** kot referenca, **kako izgleda skladen DXF** (branje javne specifikacije, **ne** kode).

### 4. Kateri deli Roksala imajo največ možnosti?

Po padajočem razmerju korist/trud:
1. **DXF izvoz** (§3.5) — nizka zahtevnost, visoka korist.
2. **2D boolean** (§3.1) — nizka–srednja zahtevnost, odklene cel razred funkcij.
3. **Prerez profila** (§3.2) — srednja, temelj za vse 3D.
4. **Tolerance** (§3.6) — nizka, a najprej izmeriti.
5. **Omejitve** (§3.3) — visoka, največji skok v UX.

**Najmanj možnosti:** **razrez** (`cutplan.js` — FFD je blizu optimuma), **kosovnice**, **GLB/USDZ/IFC** (že preverjeno z uradnimi odjemalci).

### 5. Katere tehnologije prenesti / implementirati?

**Neposredno vključiti (MIT/BSL-1.0):**
- `martinez-polygon-clipping` (MIT) **ali** `polygon-clipping` (MIT) — 2D boolean.
- Opcijsko `polystrata` (MIT) — za zahtevnejše degradirane primere.

**Samostojno implementirati (po objavljenem postopku):**
- Sweep-line + integer aritmetika (princip Clipper2) — če se ne želi odvisnosti.
- Gauss-Newton + Levenberg-Marquardt z gostim Choleskyjem (princip PlaneGCS/SLVS).
- Prizmatično telo (prerez + pot) — ni potrebna zunanja koda.
- DXF `HEADER`/`TABLES`/`BLOCKS` po **javni specifikaciji**.

**Ne prenašati:** OCCT B-Rep, PlaneGCS koda, SLVS koda, libdxfrw.

### 6. Ali lahko Roksalov CAD postane bistveno zmogljivejši brez odvisnosti?

**DA — in to je najpomembnejši odgovor tega poročila.**

**Utemeljitev (UGOTOVITEV):** Vse tri manjkajoče temelje je mogoče zgraditi v **čistem JavaScriptu**:
- **Boolean:** dokazano izvedljiv v JS (`martinez`, MIT).
- **Omejitve:** za 10–50 neznank zadošča gosta faktorizacija v `Float64Array`; ni potrebe po WASM (PlaneGCS uporablja WASM, ker je splošen, Roksal potrebuje ozek obseg).
- **3D telo:** ker so WPC profili **prizmatični**, zadošča model **prerez + pot**, ne poln B-Rep. To je **red velikosti** manj dela od OCCT.

**Ključna omejitev, ki jo je treba priznati:** Roksal **ne bo** imel NURBS, prostih ploskev, zaokrožitev (fillets) in poljubnih boolean operacij. **To pa tudi ne potrebuje** — WPC konstrukcije so prizmatične.

### 7. Katere izboljšave imajo največ praktične vrednosti za WPC?

| Izdelek | Največja pridobitev |
|---|---|
| **Terase** | izrezi za odtoke, pravilne površine z luknjami, poševni zaključki z naklonom |
| **Ograje** | spoji pod kotom (L/U že delujejo), **izrezi za vrata kot geometrija** (zdaj so le odšteta dolžina) |
| **Stopnice** | **poševni rezi** stopnic (največja pridobitev), preverjanje kolizij stopnica-vzpon |
| **Fasade** | pravilne odprtine, preklopi pod kotom, natančnejše mase |

**UGOTOVITEV:** Največ pridobijo **stopnice** (poševni rezi) in **terase** (izrezi), ker pri njih zdaj geometrija ni izračunljiva.

### 8. Kaj razviti najprej, kaj pozneje, česa sploh ne?

**Najprej (P0, 2–3 tedna dela):**
1. DXF `HEADER`/`TABLES`/`BLOCKS` (§3.5) — 60–100 vrstic.
2. 2D boolean (MIT knjižnica) (§3.1).
3. Izmeriti in po potrebi popraviti tolerance (§3.6, test 9b).
4. Prerez profila kot podatek (§3.2).

**Pozneje (P1, 1–2 meseca):**
5. Prizmatično 3D telo (§3.4).
6. Preverjanje kolizij s SAT (§ P1-3).
7. Reševalnik omejitev (§3.3).

**Pozneje (P2):**
8. Triangulacija z luknjami.
9. Pravi B-Rep STEP.
10. CNC konture.

**Ni smiselno razvijati:**
- **Poln B-Rep / NURBS / fillets** — WPC ni prostih oblik; strošek je velik, korist nična.
- **2D risalnik na novo** — `editor.js` in `dims.js` sta dobra; potrebna je le robustnost presečišč.
- **Razrez z boljšim algoritmom** — FFD je blizu optimuma za 1D.
- **Lasten DWG uvoz** — DWG je zaprt format; `ezdxf`/libdxfrw so GPL; za WPC zadošča DXF.
- **Vključitev OCCT/PlaneGCS v produkcijo** — nasprotuje samostojnosti in prinaša LGPL obveznosti.

### 9. Priporočena dolgoročna arhitektura

```
┌─────────────────────────────────────────────────────────────┐
│  PREDSTAVITEV (obstoječe, ohraniti)                          │
│  portals.js · main.js · pisarna.js · editor.js               │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│  GENERATORJI (obstoječe, ohraniti)                          │
│  wpcfence.js · deck.js · stairs.js · facade.js               │
│  → iz parametrov zgradijo TOPOLOŠKI OPIS (ne več AABB)       │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌──────────── NOVO (P0–P1) ────────────────────────────────────┐
│  geom2d.js      boolean, offset, triangulacija (MIT/BSL)     │
│  section.js     prerezi profilov {x,y}[]                     │
│  solid.js       prizma: prerez + pot + rezi                  │
│  constraints.js Gauss-Newton, DOF, konflikti                 │
│  geometry.js    ← ROBSUTNE TOLERANCE (relativne/integer)     │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│  IZVOZ / PROIZVODNJA (obstoječe, nadgrajeno)                 │
│  export.js · output.js · cutplan.js · pdfexport.js           │
└─────────────────────────────────────────────────────────────┘

         ↘  RAZVOJNO OKOLJE (izven produkcije) ↙
            FreeCAD · SolveSpace — SAMO za verifikacijo
```

**Načela:**
1. **Enosmerna odvisnost navzdol** — generatorji ne vedo za izvoz.
2. **`geom2d.js` ne pozna WPC-ja** — čista geometrija, testabilna ločeno.
3. **Topološki opis, ne AABB** — element naj nosi referenco na prerez in pot.
4. **Zunanji CAD ni v `package.json`** — nikoli.
5. **Vsak nov modul ima svoj test** — po vzoru obstoječih 36.

---

## 10. KONČNO PRIPOROČILO

### Izbrana kombinacija

**Roksal naj svoj CAD nadgradi samostojno, z MIT/BSL-1.0 knjižnicami, in uporabi FreeCAD + SolveSpace izključno kot razvojno reference.**

| Vloga | Izbira | Utemeljitev |
|---|---|---|
| **Produkcijska knjižnica** | `martinez-polygon-clipping` (MIT) ali lastna implementacija po Martínez-Rueda-Feito | licenčno čisto, majhno, dokazano v JS |
| **Referenca za geometrijo** | **FreeCAD** | brezplačen, LGPL (kot orodje brez posledic), Python API, isti OCCT |
| **Referenca za omejitve** | **SolveSpace** | najberljivejši Gauss-Newton; samo branje |
| **Referenca za DXF** | javna DXF specifikacija (+ pogled na skladnost z LibreCAD) | specifikacija ni avtorsko zaščitena; **koda ne** |
| **Nikoli** | OCCT / PlaneGCS v produkciji, karkoli GPL | nasprotuje samostojnosti; GPL je nezdružljiv |

### Zakaj prav ta kombinacija

**UGOTOVITEV:** Roksal že ima **težji del** — 36 testnih datotek, preverjeno interoperabilnost z uradnimi odjemalci (IfcOpenShell, Pixar usd-core), korektno zaokroževanje in domišljeno delitev polj. Njegova šibkost je **ozka in dobro definirana**: trije manjkajoči temelji, ki jih je mogoče zgraditi v čistem JS.

Zato ne potrebuje **zamenjave jedra** (kot bi predlagal nekdo, ki bi videl samo "3D je škatla"), ampak **dopolnitev**. Zunanji CAD pri tem igra natanko dve vlogi: **dati pravilen odgovor, s katerim se primerjamo**, in **pokazati, kako se to dela** — nikoli **biti** tisti, ki dela.

### Vrstni red izvedbe (priporočilo)

| Faza | Delo | Trajanje (ocena) | Preverjanje |
|---|---|---|---|
| **0** | Izmeriti tolerance (test 9b); preveriti `test/izvoz.mjs` | 1–2 dni | rezultati v tabeli |
| **1** | DXF skladen izvoz | 2–3 dni | odpreti v 3 CAD-ih |
| **2** | 2D boolean (MIT knjižnica) | 1 teden | 1000 degeneriranih parov |
| **3** | Prerez profila | 1 teden | masa iz prereza ≈ `kgPerM` |
| **4** | Prizmatično telo + poševni rezi | 2–3 tedne | analitični testi 1–8 |
| **5** | Kolizije (SAT) | 1 teden | 0 lažnih pozitivov |
| **6** | Omejitve (Gauss-Newton) | 3–4 tedne | primeri z znanim DOF |

**Prvi korak, ki ga priporočam takoj:** **DXF skladen izvoz** (§3.5). Je najcenejši, najbolj opazen navzven in ne potrebuje nobene odvisnosti. Za njim **2D boolean** — ker odklene cel razred funkcij, ki jih zdaj ni mogoče niti opisati.

---

## 11. OMEJITVE TEGA POROČILA

Zavestno navajam, česa **nisem** mogel preveriti:

1. **Nisem izvedel nobenega testa.** V okolju ni nobenega CAD-programa; namestitev je prepovedana. Vse trditve o obnašanju FreeCAD/OCCT/SolveSpace so iz **dokumentacije in izvorne kode**, ne iz izvajanja.
2. **`test/izvoz.mjs`** — preverjeno: DXF se testira **samo krožno z lastnim parserjem** (§1.3.1), ne z zunanjim CAD-om. Preostalih delov te datoteke (STL/3MF/STEP/SVG) nisem bral v celoti.
3. **`aabb(e)`** — preverjeno in **popravljeno**: upošteva rotacijo (`model3d.js:96–113`, zavrti vseh 8 vogalov). Moja prva domneva je bila napačna, glej §1.4.1.
4. **Dejanski vpliv toleranc** (§1.2.1) je **teoretičen** — brez testa 9b ne morem trditi, da v praksi povzroča napake.
5. **Pravna vprašanja so moja razlaga**, ne pravni nasvet. Meja med "implementacijo postopka" in "izpeljanko kode" je dejansko sporna. **Pred prevzemom priporočam posvet s pravnikom.**
6. **Ocene trajanja** so **DOMNEVE** — niso izmerjene.
7. **`@salusoft89/planegcs`** — prebral sem README in licenco, **nisem** preizkusil delovanja.
8. **Clipper2** je bil **arhiviran 28. 10. 2026** (DEJSTVO: README). To pomeni, da ni več vzdrževan; priporočam `martinez`/`polygon-clipping` ali lastno implementacijo, ne odvisnosti od arhivirane knjižnice.

---

**Konec poročila.** Nobena datoteka repozitorija ni bila spremenjena; ustvarjeno je samo to poročilo v `docs/`. Noben commit, noben push, noben deployment.
