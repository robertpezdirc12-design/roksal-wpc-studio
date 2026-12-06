# Roksal WPC Studio

**Profesionalni parametrični sistem za projektiranje, dokumentacijo in proizvodnjo WPC konstrukcij** — ograje, terase, stopnice, fasade. Meritve → parametrična zasnova → tehnične risbe, 3D model, kosovnica in optimiziran razrez → kontrola kakovosti → ponudba in montažna dokumentacija.

> **Omejitev odgovornosti:** programska oprema preverja geometrijo in pripravi dokumentacijo. Konstrukcijsko nosilnost in varnost izključno potrdi pooblaščeni statik/inženir.

---

## Zakaj Roksal WPC Studio?

- **Eno geometrijsko jedro** — sprememba mere samodejno posodobi risbe, 3D model, kosovnico, razrez in ceno. Nikoli ročnega usklajevanja.
- **Štirje moduli z lastnimi pravili** (ograje, terase, stopnice, fasade) na skupnem sistemu meritev.
- **Delavnica pripravljena** — razrez z optimizacijo (FFD/BFD, mešane dolžine palic, skladišče ostankov), QR nalepke kosov, Excel izvoz, **strojni seznam za žage** (CSV s pozicijami reza in kerfom) in izvoz za zunanje optimizatorje.
- **Pogled na fotografiji** — silhueto ograje/terase/stopenj/fasade postavite na fotografijo objekta (vleci, velikost, nagib) in izvozite PNG za stranko.
- **Kontrola pred izdajo** — 12 samodejnih kontrol s statusi *preverjeno / ocenjeno / pregled projektanta* in izvedljivimi ukrepi z enim klikom.
- **AI svetovalec** (Kado / CrowLLM) — razumevanje naravnega jezika, strokovni pregled projekta, pojasnila kontrol, besedila za stranko; vedno s človeško potrditvijo.

## Zmogljivosti

| Področje | Vsebina |
|---|---|
| **Meritve** | ročni vnos (mm/cm/m), laserski merilnik, fotografija s perspektivno kalibracijo (vedno označeno »ocenjeno«), verižno merjenje, koordinate, kote, nakloni, površine |
| **2D risalnik** | črte, polilinije, pravokotniki, krogi, loki, izrezi, kopiranje, zrcaljenje, snap, sloji, asociativne kote (sprememba kote premakne geometrijo) |
| **Generatorji** | lomljene ograje (vogali brez dvojnega štetja, vrata), terase (L/U/nepravilne, ovire, nagib), stopnice (enokrake/L, normativna opozorila), fasade (4 sloji: podlaga → sidranje → podkonstrukcija → obloga) |
| **3D model** | parametrični model iz istih podatkov kot risbe, eksplozijski pogled, navigacijska kocka, merjenje, izolacija, povezave elementov |
| **Izhodi** | tehnične risbe (PDF/SVG/DXF), kosovnica, razrez, dokumentacija s QR, 3D/AR (GLB + USDZ), BIM (IFC4 + BCF 2.1), **PDF/A-2b arhivsko s podpisnim poljem** |
| **Kontrola** | 12 kontrol z ukrepi, prikaz napak v kontekstu, sledljivost količine → vir v risbi |
| **Poslovni del** | naročilo, ponudba, nabava, skladišče, revizije, primerjava variant, KPI nadzorna plošča |
| **AI (izbirno)** | SOMA pomočnik (klepet z izbiro modela), AI pregled projekta, pojasnila, besedila za stranko — veriga nadomestil Kado → CrowLLM → lokalni razlagalnik |

## Hitri zagon

```bash
# 1. Zaženi strežnik (streži aplikacijo + AI posrednik)
python3 server.py          # http://localhost:8000

# 2. (izbirno) AI – ključi naj ostanejo izven repozitorija
export KADO_API_KEY=...    # ali server/kado_key.txt (gitignorano)
export CROW_API_KEY=...    # ali server/crow_key.txt (gitignorano)
```

Brez ključev aplikacija deluje v celoti z **lokalnim razlagalnikom** naravnega jezika.

## Namestitev na Vercel

```bash
export VERCEL_TOKEN=vcp_...       # osebni žeton (nikoli v repo!)
export KADO_API_KEY=...           # izbirno
export CROW_API_KEY=...           # izbirno
python3 deploy/vercel-deploy.py   # objavi v projekt »roksal-wpc-studio«
```

Skripta zbere aplikacijo + `api/` funkcije, objavi deployment, počaka na pripravljenost in nastavi AI ključe kot zaščitene okoljske spremenljivke projekta. Deluje enako kot lokalni `server.py` (isti `/api/ai/*` klici).

## Izbira AI modelov (merjeno, ne ugibano)

`benchmark/ai-benchmark.py` izmeri vsak model na treh resničnih nalogah (strukturiran predlog, pojasnilo v slovenščini, strokovni pregled). Rezultati (4. 12. 2026):

| Model | Povprečje | Hitrost | Opomba |
|---|---|---|---|
| `crow/nemotron-3.5-bolt-e4b:free` | **0,93** | 2–3 s | najbolj dosleden JSON |
| `kado/kado-overflow` | 0,92 | 3–6 s | stabilen |
| `kado/kado` | 0,88 | 3–6 s | stabilen |
| `crow/nemotron-3-ultra-550b-a55b:free` | 0,88 | 7–40 s | močan, a počasen |
| `crow/nemotron-3.5-super-vl:free` | 0,32 | 5–10 s | včasih pušča razmislek v besedilu |

Sistem **usmerja naloge na najboljše modele** (`TASK_ROUTES` v `js/copilot.js`) in ob napaki preide na naslednjega — na koncu ostane lokalni razlagalnik.

## Testi

```bash
npm install        # le testne odvisnosti (jsdom, sharp, ...)
npm run check      # 21 testnih paketov · 2.800+ kontrol
```

Sklopi pokrivajo: geometrijo, merilni sistem, normative (SIST/EN), kosovnico, razrez (vključno z mešanimi dolžinami palic in skladiščem ostankov), 3D, izvoz/uvoz (DXF/STEP/STL/3MF/GLB/USDZ/IFC4/XLSX/ZIP), revizije, pravice, dokumentacijo, kontrolo kakovosti, UI/UX (ukazna paleta, kontekstualni meni, predloge, variante, AI verigo). IFC4 izvoz je validiran z IfcOpenShell (0 napak), USDZ s Pixar usd-core, GLB pa z pygltflib (metri po specu glTF). Ugotovitve kontrole kakovosti se izvozijo kot **BCF 2.1** (buildingSMART) s komponentami na ENAKIH IfcGuid kot IFC4 – tema se v BIM orodjih (BIMcollab, Solibri, Revit) odpre z kamero in izpostavljenimi elementi. **Ocena vetrne obremenitve** (SIST EN 1991-1-4 + SI NA A101: cone 1/2/3 po nadmorski višini) izračuna qp, cp,net po Tabeli 7.9 (interpolacije po l/h in φ) ter sile in momente na stebre – vsak korak z navedbo člena, informativno (potrjuje pooblaščeni statik). **Ocena sneg obtežbe** (SIST EN 1991-1-3 + A101: 5 klimatskih regij s formulo sk = c·[1+(A/d)²]) izračuna strešno obtežbo s = μi·Ce·Ct·sk, sile na teraso in obtežbo letev – prav tako z navedbo členov in obveznim potrjevanjem statika.

## Arhitektura

```
index.html + css/            vmesnik (vanilla JS, brez ogrodja)
js/
  geometry.js                čista geometrija (mm) – vektorji, presečišča, koti, homografija
  state.js                   stanje projekta, undo/redo, shranjevanje, kosovnica
  wpcfence|deck|stairs|facade.js   generatorji (en izračun → 2D + 3D + BOM + razrez)
  model3d.js                 programski 3D izrisovalnik (Canvas 2D)
  output.js                  kosovnica, razrez, tehnične risbe, Excel
  kontrola.js                12 kontrol pravilnosti z ukrepi
  copilot.js / aiextras.js   AI plast (veriga ponudnikov, validacija, sanitizacija)
  palette|quickactions|contextmenu|wizard|variants|templates ...  UX plast
server.py                    lokalni strežnik + AI posrednik (ključi na strežniški strani)
api/ai/*.js                  enaka funkcija za Vercel (serverless)
test/                        21 testnih paketov + vizualni izpisi
```

Načelo: **en izračun = en vir resnice**. Generator izračuna geometrijo in jo zapiše v poglede (2D), model (3D), komponente (kosovnica) in razrez — zato so izhodi vedno usklajeni.

## AI integracija (varnostni model)

- Ključa sta izključno na strežniški strani (`server/*.txt` ali okoljske spremenljivke) — nikoli v odjemalski kodi.
- Vsi odgovori so sanitizirani (oglasni bloki, sledi razmisleka, neznane oznake).
- Izhodi AI so **predlogi**: vsak predlog ima predogled razlike in gumb za potrditev; geometrija se spremeni šele po potrditvi in prek determiniranega jedra.
- V zahteve ne gredo podatki strank (le geometrija in količine).
- Veriga nadomestil: izbrani model → drugi ponudnik → **lokalni razlagalnik** (deluje tudi brez povezave).

## Struktura dokumentov v sistemu

Vsak projekt ohrani povezavo z **naročilom** in **revizijo risb** — obe sta v glavi vsake risbe in dokumentacije. Na voljo so: situacijski načrt, tlorisi, pogledi, prerezi, detajli, montažni načrt, kosovnica, razrezna lista, pritrdilni načrt in kontrolni list.

---

Razvito za podjetje **Roksal** · slovenski vmesnik · mere v milimetrih.

### Infrastruktura (večuporabniškost, 3D, i18n)
- **3D: WebGL** (globinska slika, senčenje, AA) z Canvas 2D rezervo – brez zunanjih knjižnic
- **PDF/A-2b strežniški** (`api/pdfa.js`): vgrajene pisave, sRGB OutputIntent, XMP, podpisno polje za digitalni podpis
- **Postgres shema** (`docs/postgres-schema.sql`) + `api/store.js` (projekti, revizije, audit log, ceniki) – vklop z DATABASE_URL
- **i18n** (sl/en): `js/i18n.js` z Intl oblikovanjem in jezikovnim izbirnikom
- **Zmogljivost**: združen paket (1 JS zahteva), omejitev prikazanih vrstic tabel
