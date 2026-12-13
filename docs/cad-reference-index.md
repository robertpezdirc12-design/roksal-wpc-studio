# Reference za izboljšavo Roksalovega CAD-a

**Namen:** seznam konkretnih virov, ki jih lahko uporabiš pri razvoju. Vsaka licenca je preverjena v uradnem repozitoriju/PyPI/npm, ne v blogu.

**Ključno pravilo za lastniški produkt:** beri **samo MIT / BSD / Apache-2.0 / ISC / BSL-1.0** kodo. Kodo pod GPL/LGPL **lahko gledaš le kot koncept**, nikoli prepisuješ — glej §5.

**To pravilo je od 2026-12-13 tudi strojno preverjeno:** `test/licence.mjs` (39 kontrol, v `npm run check`) prebere vsako odvisnost iz `package.json` in preveri licenco iz `node_modules/*/package.json`. Pravilo razlikuje okolji — **v produkcijo (`dependencies`) sme le permisivna licenca**, v razvoju (`devDependencies`) je dovoljen tudi šibki copyleft (MPL-2.0/EPL), **mocni copyleft (GPL/LGPL/AGPL) pa nikjer**. Test je bilo preverjeno, da res pade: simuliran paket z `GPL-3.0` v produkciji in `LGPL-2.1` v razvoju sta bila oba ujeta s pravim sporočilom.

---

## 1. Kaj dejansko potrebuješ (4 knjižnice)

| # | Knjižnica | Licenca | Reši v Roksalu | Vgradnja |
|---|---|---|---|---|
| 1 | **Clipper2** (oz. `clipper2-js`) | **BSL-1.0** | 2D boolean, offset, poševni rezi | `npm` / port |
| 2 | **flatten-js** | **MIT** | 2D boolean **z loki**, nastavljiva toleranca | `npm i @flatten-js/core` |
| 3 | **Manifold** (`manifold-3d`) | **Apache-2.0** | 3D boolean na prizmah, garantiran manifold | `npm i manifold-3d` (WASM) |
| 4 | **earcut** | **ISC** | triangulacija poligonov z luknjami | `npm i earcut` |

Vse štiri so **združljive z lastniškim produktom**. Nobena ne zahteva objave Roksalove kode.

---

## 2. 2D geometrija — najbolj neposreden donos

### 2.1 `flatten-js` — MIT — **najboljša izbira za Roksal**

- **Repo:** https://github.com/alexbol99/flatten-js
- **npm:** `@flatten-js/core` (MIT, preverjeno v `package.json`)
- **Boolean:** `@flatten-js/boolean-op` (MIT) — Weiler–Atherton

**Zakaj natanko ta za Roksal — tri stvari, ki jih druge nimajo:**

1. **Podpira loke v boolean operacijah.** `unify/subtract/intersect` delujejo na `Segment` **in `Arc`**. Roksal ima loke povsod (`arcFrom3` v `js/geometry.js:93`, `ARC` entitete v DXF izvozu). Martinez/Clipper2 so **samo poligoni** — loke bi morali najprej pretvoriti v odseke in izgubili natančnost.
2. **Nastavljiva toleranca.** `setTolerance()` / `getTolerance()`, privzeto `DP_TOL = 1e-6`. To je natanko tisto, kar Roksalu manjka pri `geometry.js:43` (absolutni `1e-9` na produktu dolžin). Knjižnica ti **pokaže vzorec**, kako se toleranca vodi kot parameter, ne kot konstanta v kodi.
3. **DE-9IM predikati** (`inside`, `contain`, `touch`, `relate`). Roksal jih potrebuje za preverjanje, ali je element znotraj obrisa (npr. odprtina v deski).

**Kaj brati v kodi (MIT — varno brati in se učiti):**
- `src/classes/polygon.js` — kako se poligon z luknjami predstavi (`Face[]` z orientacijo)
- `src/algorithms/boolean-op.js` — Weiler–Atherton pipeline
- `src/classes/arc.js` — lok kot prvorazredni tip (Roksal ga ima, a brez boolean podpore)

**Omejitev (pošteno):** zahteva, da vhodni poligoni niso self-intersecting in da so luknje pravilno orientirane. Roksalovi generatorji to izpolnjujejo, ker gradijo iz pravilnih desk.

---

### 2.2 Clipper2 — BSL-1.0

- **Repo:** https://github.com/AngusJohnson/Clipper2
- **JS port:** `clipper2-js` (preveri licenco porta — BSL se prenaša)

**Kaj ima, česar flatten-js nima:**

| Funkcija | Roksal jo potrebuje za |
|---|---|
| **Offset / inset** (`InflatePaths`) | odmik desk, razmik 5 mm med deskami, robovi |
| **Integer aritmetika** (`Point64`) | popolna odprava tolerance (`geometry.js:43`) |
| **Miter/Round/Square joins** | pravilni vogali pri L/U postavitvah |
| **`SimplifyPaths`** | čiščenje self-intersecting vhodov |
| **Triangulacija** | izrez z luknjami |

**Pomembno opozorilo:** repozitorij je bil **arhiviran 28. 10. 2026** (preverjeno v README). Zato:
- **beri ga kot referenco** (BSL-1.0, lahko),
- **ne zanašaj se** na `clipper2-js` kot vzdrževano odvisnost.

**Kaj brati:** `CPP/Clipper2Lib/src/clipper.engine.cpp` (sweep-line), `clipper.offset.cpp` (offsetting). Koda je izjemno berljiva in dobro komentirana — to je najboljši učni vir za 2D boolean, kar jih odprtokodni svet ima.

---

### 2.3 `martinez-polygon-clipping` — MIT

- **npm:** `martinez-polygon-clipping` (MIT)
- **Repo:** https://github.com/w8r/martinez
- **Algoritem:** Martínez–Rueda–Feito (2009)

**Kdaj:** če hočeš **majhno, čisto JS** odvisnost brez WASM in brez lokov. ~30 kB.
**Kdaj ne:** če rabiš loke (uporabi flatten-js) ali offset (uporabi Clipper2).

---

### 2.4 `polystrata` — MIT — za robustnost

- **Repo:** https://github.com/pboyer/polystrata

**Zakaj omenjam:** poroča **100 % uspeh na 1000+ degeneriranih parov** (self-intersecting bowties, kolinearne stene, T-stiki, prečkanja pod 0,08°) proti neodvisnemu eksaktnemu oracle.

**Uporabi kot merilo kakovosti**, ne nujno kot odvisnost: to je **testna metodologija**, ki jo Roksal lahko posnema v `test/`. Če tvoja implementacija pade na istih 1000 primerih, veš, da ni dovolj robustna.

---

## 3. 3D — za poševne reze in spoje

### 3.1 `Manifold` — Apache-2.0 — **najpomembnejša 3D referenca**

- **Repo:** https://github.com/elalish/manifold
- **npm:** `manifold-3d` (Apache-2.0, preverjeno v npm registry — `"license":"Apache-2.0"`)
- **Avtor:** Emmett Lalish (Wētā FX; bivši Google, 20 % projekt pri `<model-viewer>`)
- **Odvisnosti:** **nobene obvezne**
- **Velikost WASM:** ~670 kB – 1 MB (bistveno manj od OCCT ~4,5 MB)

**Zakaj je to boljše od OCCT za Roksal:**

| | Manifold | OCCT |
|---|---|---|
| Licenca | **Apache-2.0** ✅ | LGPL-2.1 ⚠️ |
| Velikost | ~0,7–1 MB | ~4,5 MB |
| Tip | manifold **mesh** | poln **B-Rep** |
| Boolean | **garantiran manifold izhod** | "fuzzy" boolean |
| Spline/NURBS | ne | da |
| Za WPC | **dovolj** | preveč |

**UGOTOVITEV:** Za WPC so profili **prizmatični** (konstanten prerez). Manifold zadošča v celoti, OCCT pa prinaša LGPL obveznosti in 4× večjo velikost za zmogljivost, ki je ne potrebuješ.

**Kaj brati (Apache-2.0 — varno):**
- `src/boolean3.cpp` — jedro mesh booleana
- `src/collider.cpp` — broad-phase (O(n log n) namesto O(n²))
- `src/cross_section.cpp` — **2D prerez** — natanko to, kar Roksal potrebuje za `state.js:48` (`section: {x,y}[]`)
- Wiki: https://github.com/elalish/manifold/wiki/Manifold-Library — najboljša razlaga "zakaj je mesh boolean težak" na spletu

**Ključni koncept, ki ga Roksal lahko posnema:** `CrossSection` (2D kontura) → `Extrude` (prizma) → boolean. To je **natanko** arhitektura, ki jo Roksal potrebuje: prerez + pot.

---

### 3.2 `@jscad/modeling` — MIT

- **npm:** `@jscad/modeling` (MIT)
- **Repo:** https://github.com/jscad/OpenJSCAD.org

**Zakaj:** CSG prek **BSP dreves** — algoritem, ki ga je **najlažje razumeti in implementirati sam**. Koda je kratka in berljiva.

**Kdaj:** če hočeš razumeti boolean **brez** branja 10.000 vrstic C++. Za produkcijo je Manifold boljši (BSP ne garantira manifoldnosti).

---

### 3.3 OCCT — LGPL-2.1 + `OCCT-exception-1.0` — **samo referenca**

- **Repo:** https://github.com/Open-Cascade-SAS/OCCT
- **Izjema:** `OCCT_LGPL_EXCEPTION.txt` (SPDX: `OCCT-exception-1.0`)

**Uporabi za:** preverjanje pravilnosti (odpri model, poglej, ali se ujema). **Ne vgrajuj** — glej §5.

---

## 4. Parametrične omejitve — najtežji del

Tukaj **ni** zrele MIT knjižnice. Stanje je naslednje:

| Projekt | Licenca | Uporabno? |
|---|---|---|
| **PlaneGCS** (FreeCAD solver) | LGPL-2.1 | **samo brati** kot koncept |
| `@salusoft89/planegcs` (WASM) | LGPL-2.1 | **ne vgrajujevat** |
| **SolveSpace** SLVS | GPL-3.0 | **samo brati** koncept |
| **JSketcher** solver | ⚠️ omejevalna | **ne** — glej opombo |
| `arael-sketch-solver` | MIT (Rust) | vzorec, a Rust/WASM |

**⚠️ JSketcher opozorilo:** čeprav je "MIT-like", licenca zahteva, da **vse tvoje spremembe izročiš Autodrop3d LLC** z nepreklicno dodelitvijo avtorskih pravic. Za lastniški produkt je to **nesprejemljivo**. Ne uporabljaj.

**PREDLOG:** implementiraj **lasten** Gauss-Newton + Levenberg–Marquardt.
Najboljša vira za **algoritem** (ne kodo):
- Učbenik: Madsen, Nielsen, Tingleff — *"Methods for Non-Linear Least Squares Problems"* (Tehnična univerza Danske, prosto dostopno) — to je **natanko** postopek, ki ga uporablja PlaneGCS.
- Članek o numeričnem reševanju omejitev: Bettig & Hoffmann, *"Geometric Constraint Solving in Parametric CAD"*.

**Za Roksal zadošča gosta Cholesky faktorizacija** pri 10–50 neznankah. `Float64Array` + ~300 vrstic. Brez WASM.

**Vzorec za branje (MIT, a Rust):** `arael-sketch-solver` — dobro dokumentiran pristop k DOF analizi, zaznavanju konfliktov in "blocker" diagnostiki. Bereš **koncepte**, ne prevajaš.

---

## 5. Programska oprema za preverjanje (ne koda)

| Program | Licenca | Za kaj ga odpri |
|---|---|---|
| **FreeCAD** | LGPL-2.1+ | Odpri Roksalov DXF/STL. Preveri mere. Njegov `Sketcher` pokaže, kako izgleda prava parametrična risba. |
| **LibreCAD** | GPL-2.0 | **Samo za primerjavo DXF** — odpri svoj izvoz in poglej, ali javi napake. |
| **Inkscape** | GPL-2.0 | Hitra vizualna kontrola DXF/SVG. |
| **SolveSpace** | GPL-3.0 | Najmanjši pravi CAD — dober za razumevanje, kaj pomeni "0 DOF". |

**⚠️ NE BERI kode:** LibreCAD, libdxfrw, QCAD, SolveSpace, OCCT. Vse so GPL/LGPL. Za lastniški produkt je branje GPL kode pravno tvegano (lahko se šteje za izpeljanko).

---

## 6. DXF — najcenejša zmaga

### 6.1 `ezdxf` — MIT — **beri to, ne libdxfrw**

- **Repo:** https://github.com/mozman/ezdxf
- **Licenca:** **MIT** (preverjeno v `LICENSE`)
- **Podpira:** pisanje in branje **R12, R2000, R2004, R2007, R2010, R2013, R2018**, ASCII in binarno

**Zakaj je to zlata referenca:** to je **MIT implementacija** točno tistega, kar Roksalu manjka (`export.js:25` piše samo `SECTION/ENTITIES`).

**Kaj brati:**
- `src/ezdxf/layouts/base.py` — kako se piše `HEADER`, `TABLES`, `BLOCKS`
- `src/ezdxf/tools/r12writer.py` — **poučen kontrast:** ta pisalec piše *samo* ENTITIES (kot Roksal), in dokumentacija eksplicitno pravi, da ni `HEADER`, `TABLES` ali `BLOCKS`. To je **natanko Roksalova situacija** — a ezdxf ima tudi polni pisalec, ki pokaže, kaj vse manjka.

**Kaj mora Roksal dodati** (DEJSTVO: `export.js:25`):
```
HEADER   → $ACADVER = AC1015, $INSUNITS = 4 (mm), $EXTMIN/$EXTMAX
TABLES   → LTYPE (CONTINUOUS), LAYER (0 + Roksalovi), STYLE
BLOCKS   → (lahko prazno)
```

### 6.2 `dxf-writer` — MIT

- **npm:** `dxf-writer` (MIT, preverjeno)

**Uporabi kot:** minimalni vzorec, kako se piše `HEADER` + `TABLES` v JS. Majhna koda (~1.500 vrstic), hitro berljiva. Podpira `setUnits()` in `addLayer()` — dve stvari, ki jih Roksal **nima**.

**Omejitev:** zadnja objava pred 3 leti. Beri kot vzorec, ne vgrajuj.

### 6.3 `earcut` — ISC — za luknje v deskah

- **npm:** `earcut` (ISC, preverjeno v `LICENSE`)
- **Repo:** https://github.com/mapbox/earcut

**Zakaj:** triangulacija poligona **z luknjami** v ~500 vrsticah. Za izrez odprtin (npr. odtok v terasi, kabel v deski). Poganja Mapbox GL in three.js — preizkušeno v produkciji.

**Podpis:** `earcut(vertices, holeIndices, dim)` → `[i0,i1,i2, ...]`

---

## 7. Razrez in nesting — če boš kdaj potreboval 2D

**DEJSTVO:** Roksalov `cutplan.js:8` je **1D** FFD/BFD in je **dober**. 2D nesting je drugačen problem in ga **ne potrebuješ**, dokler delaš samo z deskami.

Če se pojavi potreba (izrez kontur iz plošč):

| Projekt | Licenca | Opomba |
|---|---|---|
| **SVGnest** | **MIT** | NFP + genetski algoritem. Berljiv, ~2.800 vrstic. Zadnji commit 2019. |
| **Deepnest** | MIT (C++) | Hitrejši, a zapletenejši |

**Beri:** `svgnest.js` — funkcija `polygonOffset` pokaže, kako se uporablja Clipper za offset (natanko to bi Roksal potreboval za razmik med deskami).

---

## 8. Vrstni red branja (priporočilo)

**1. teden — 2D boolean**
1. `flatten-js` → `src/classes/polygon.js` (poligon z luknjami)
2. `flatten-js` → `src/algorithms/boolean-op.js` (Weiler–Atherton)
3. `Clipper2` → `clipper.offset.cpp` (offset, ki ga rabiš za razmike)

**2. teden — DXF**
4. `ezdxf` → `r12writer.py` (kaj Roksal **je**) → polni pisalec (kaj Roksal **mora biti**)
5. `dxf-writer` → `src/dxf.js` (minimalni JS vzorec)

**3. teden — prerez in 3D**
6. `Manifold` wiki → "Manifold Library"
7. `Manifold` → `cross_section.cpp` (2D kontura)
8. `@jscad/modeling` → booleans (najlažji za razumevanje)

**4.+ teden — omejitve (šele ko je prejšnje trdno)**
9. Madsen–Nielsen–Tingleff (učbenik)
10. `arael-sketch-solver` (koncepti DOF/konflikt)

---

## 9. Povzetek — kaj vgraditi, kaj brati, česa ne

### ✅ Vgradi (licenca dovoljuje)
- `@flatten-js/core` + `@flatten-js/boolean-op` — **MIT**
- `earcut` — **ISC**
- `manifold-3d` — **Apache-2.0** (WASM, ~1 MB)
- `martinez-polygon-clipping` — **MIT** (alternativa flatten-js, brez lokov)

### 📖 Beri (MIT/Apache — varno)
- `ezdxf` (DXF referenca)
- `Clipper2` (2D boolean/offset — najboljša učna koda)
- `Manifold` (3D + prerez)
- `@jscad/modeling` (CSG za razumevanje)
- `SVGnest` (offset v praksi)
- Madsen–Nielsen–Tingleff (numerika omejitev)

### 🚫 Ne beri kode (GPL/LGPL)
- LibreCAD, libdxfrw, QCAD, SolveSpace, OCCT, FreeCAD, PlaneGCS
- **Lahko jih uporabiš kot program** (odpreš DXF/STL) — to ni kršitev.

### ⚠️ Previdno
- `JSketcher` — licenca zahteva izročitev sprememb podjetju. **Ne uporabljaj.**
- `clipper2-js` — Clipper2 je arhiviran (28. 10. 2026). Beri, ne odvisi.

---

## 10. Kaj od tega reši katero Roksalovo vrzel

| Roksalova vrzel (DEJSTVO) | Referenca |
|---|---|
| `geometry.js:43` absolutni `1e-9` | `flatten-js` `setTolerance()`; Clipper2 integer |
| ni boolean operacij | `flatten-js/boolean-op`, `martinez`, `Clipper2` |
| `export.js:25` DXF brez HEADER/TABLES | `ezdxf`, `dxf-writer` |
| `state.js:48` profil = 2 števili | `Manifold` `CrossSection` |
| `model3d.js:41` AABB namesto telesa | `Manifold` (prizma + boolean) |
| `model3d.js:77` "kolizije" = toleranca 45 mm | `Manifold` `Boolean` (volumen presečišča) |
| ni reševalnika omejitev | Madsen–Nielsen–Tingleff; `arael-sketch` koncepti |
| ni triangulacije za izrez | `earcut` |
| `cutplan.js:8` samo 1D | `SVGnest` (samo če boš kdaj rabil 2D) |

---

**Opomba o virih:** vse licence preverjene v uradnih repozitorijih (GitHub `LICENSE`, npm registry JSON, PyPI) dne 13. 12. 2026. Nobene od teh knjižnic nisem namestil ali preizkusil — ocene velikosti in zmogljivosti so iz dokumentacije.
