# Roksal WPC Studio

**Profesionalni parametrični sistem za projektiranje, ponudbe, dokumentacijo in proizvodnjo WPC konstrukcij** — ograje, terase, stopnice in fasade.

Od terenskih meritev in slikovne izbire tipa konstrukcije → prek parametrične zasnove → do tehničnih risb, 3D modela, usklajene kosovnice, optimiziranega razreza, kontrole kakovosti ter deljive prodajne ponudbe z **lastnoročnim e-podpisom stranke in plačilom arabe (UPN QR / Stripe)**.

> **Živi predogled:** [https://roksal-wpc-studio.vercel.app](https://roksal-wpc-studio.vercel.app)  
> **Licenca:** Lastniška programska oprema podjetja **Roksal** (`UNLICENSED` – glejte [`LICENSE`](./LICENSE); vse pravice pridržane).  
> **Omejitev odgovornosti:** programska oprema preverja geometrijo in pripravi dokumentacijo. Konstrukcijsko nosilnost in varnost izključno potrdi pooblaščeni statik/inženir.

---

## Ključne prednosti

- **3 strogo ločeni portali + hibridni Google OAuth 2.0 PKCE (`Pisarna` · `Monter` · `Stranka`)** — strežniška avtentikacija brez zunanjih skript (`api/access.js` + `server.py` z `HttpOnly; SameSite=Lax` sejo in pametnim prepoznavanjem vlog): **Pisarna** (Google SSO `GOOGLE_OFFICE_EMAILS` z osebno revizijsko sledjo + rezervno geslo `OFFICE_PASSWORD`), **Monter** (osebni Google račun na telefonu ali 4-mestni PIN `INSTALLER_PINS` / `#nalog=DN-...` v delavnici — zaklenjena vloga in **strogo 0 € vidnih cen**) ter **Stranka** (`?portal=stranka` brez obvezne prijave + 1-klik Google vnos podatkov, zavihek *Moji projekti* in kriptografsko potrjen e-podpis ponudbe `#share=...`).
- **Sistem Roksal `WoodCore®` in 15-letna garancijska kontrola** — 14 originalnih `WoodCore®` profilov (`KLASIK` / `RUSTIC` s samodejnim mešanim razrezom palic `4,0 m + 2,2 m`, `ROMB 67×26` in `KUBO 80×42` z notranjo ALU cevjo, `POLNA-100` pokončno/napušč, `POLNA-128`), način **menjave desk na obstoječih stebričkih stranke** s samodejno vmesno kovinsko ojačitvijo in avtomatska kontrola 15-letnih garancijskih pogojev.
- **En izračun = en vir resnice** — vsaka sprememba mere samodejno posodobi 2D poglede, 3D model, ovrednoteno kosovnico (BOM), razrez in prodajno ponudbo (neto + DDV ujemata do centa), skupaj s časovnico vpliva sprememb na ceno (`Δ €`).
- **Slikovni vstop in pregledna 5-koračna pot** — vstopne arhitekturne kartice (*WPC Ograja*, *WPC Terasa*, *Stopnice*, *WPC Fasada*), klikljiva 5-koračna drobtinica (`1 › 2 › 3 › 4 › 5`) z vnaprej vidnim naslednjim korakom in stranskim povzetkom za takojšen skok.
- **Ponudba kot povezava (`#share=` / `/api/store?share=`)** — kupec na telefonu ali računalniku pregleda konstrukcijo po **5 montažnih plasteh** (`Temelji → Stebri → Nosilci → Letve/deske → Pokrovi`) s povečavo, se lastnoročno podpiše na zaslon in poravna arabo prek **slovenskega UPN QR naloga (ZBS 19 vrstic)** ali izbirne **Stripe** povezave.
- **Prodajni cevovod v Roksal Pisarni** — sledenje stanju vsake ponudbe (**Poslano → Ogledano → Podpisano → Araba plačana**) s sliko podpisa stranke in časovnimi žigi.
- **Delavnica pripravljena** — 1D razrez z optimizacijo (FFD/BFD, mešane dolžine palic, skladišče ostankov), QR nalepke kosov, Excel (`.xlsx`) in strojni seznam za žage (`.csv` s pozicijami reza in kerfom).
- **AI pomočnik SOMA + AI vizija skic** — branje ročnih skic/fotografij (`800 px` JPEG prek večmodalnega modela), ukazi v naravnem jeziku, strokovni pregled projekta z **24-urnim predpomnilnikom**, pojasnila kontrol in besedila za stranko; brez ključev deluje deterministični **lokalni razlagalnik**.

---

## Zmogljivosti po sklopih

| Področje | Dejanska izvedba v repozitoriju |
|---|---|
| **Meritve** | ročni vnos (`mm`/`cm`/`m`), laserski merilnik, fotografija s perspektivno kalibracijo (vedno označeno *»ocenjeno«*), verižno merjenje, koordinate, nakloni, površine, enoklikni prenos v generator |
| **2D risalnik** | črte, polilinije, pravokotniki, krogi, loki, izrezi, kopiranje, zrcaljenje, uvoz DXF, snap, sloji, asociativne kote |
| **Generatorji** | lomljene ograje (vogali brez dvojnega štetja, vrata), terase (pravokotne/L/U/poligonske, ovire, nagib), stopnice (enokrake/L, normativna opozorila), fasade (4 sloji: podlaga → sidranje → podkonstrukcija → obloga) |
| **3D model in fotopogled** | lastni **WebGL** izrisovalnik (`js/webgl3d.js`: z-buffer, Lambert senčenje, AA) s samodejno rezervo na **Canvas 2D** (`js/model3d.js`); interaktivno postavljanje silhuete na fotografijo objekta (`js/photoview.js`) |
| **Izhodi in BIM** | tehnične risbe (PDF, SVG, DXF), strežniški arhivski **PDF/A-2b s podpisnim poljem** (`api/pdfa.js`), ovrednotena kosovnica (XLSX), razrez (CSV), 3D/AR (**GLB** v metrih + **USDZ** poravnan na 64 B), BIM (**IFC4** + **BCF 2.1** na istih `IfcGuid`) |
| **Kontrola in obtežbe** | kontrola kakovosti z enokliknimi ukrepi (`js/kontrola.js`), informativni izračun vetra (**SIST EN 1991-1-4 + SI NA A101**) in snega (**SIST EN 1991-1-3 + SI NA A101**) z navedbo členov |
| **Poslovni in prodajni del** | naročilo, ponudba, e-podpis stranke, ZBS `UPNQR` za arabo, Stripe povezava, prodajni tok `sent → viewed → signed → paid`, nabava, skladišče, revizije, primerjava variant, KPI |
| **Hramba podatkov** | lokalno-prvo shranjevanje v **IndexedDB** z varnostno kopijo v `localStorage` (`schemaVersion = 2` z migracijami) ter izbirna strežniška hramba v **Postgresu** (`api/store.js`, `docs/postgres-schema.sql`) |
| **Jezik in oblikovanje** | primarni uporabniški vmesnik v **slovenščini** (`sl`), z `Intl` oblikovanjem števil/datumov in slovarjem osnovnih oznak (`sl`/`en`/`hr`/`de`) v `js/i18n.js` |

---

## Arhitektura repozitorija

```text
index.html + css/app.css     uporabniški vmesnik (svetla/temna tema, @container, WCAG 2.2 AA)
js/                          55 izvornih ES modulov (esbuild jih združi v app.bundle.js + chunks/)
  geometry.js                čista 2D/homografska geometrija v mm
  state.js                   stanje projekta (schemaVersion 2), undo/redo, IndexedDB + varnostne kopije
  wpcfence|deck|stairs|facade.js   parametrični generatorji (en izračun → 2D + 3D + BOM + razrez)
  model3d.js + webgl3d.js    3D modelirnik (WebGL z-buffer + Canvas 2D rezerva, brez zunanjih knjižnic)
  photoview.js + photo.js    fotovizualizacija na sliki objekta in perspektivne meritve
  wizard.js + welcome.js     slikovne kartice konstrukcij, 5-koračna drobtinica in stranski povzetek
  output.js + cutplan.js     tehnične risbe, ovrednotena kosovnica, optimizacija razreza, XLSX/CSV
  export.js + bcf.js + pdfexport.js   DXF, STL, 3MF, STEP, GLB, USDZ, IFC4, BCF 2.1, ZIP, PDF
  share.js + pisarna.js      5-fazni sestav po plasteh, e-podpis, ZBS UPN QR araba, prodajni tok
  kontrola.js + wind.js + snow.js     kontrola kakovosti in informativne obtežbe vetra/snega
  copilot.js + aiextras.js   SOMA AI pomočnik, branje skic (vizija), 24h predpomnilnik pregleda
  settings.js + versions.js  tema/zvok/gibanje, dnevni proračun AI klicev, zgodovina sprememb (Δ €)
api/                         5 Vercel serverless funkcij (CommonJS)
  ai/chat.js                 AI posrednik (Origin zaščita, allowlist, večmodalna vizija, KV/PG kvote)
  ai/models.js + health.js   seznam dovoljenih modelov in varno preverjanje stanja
  pdfa.js                    strežniška izdelava arhivskega PDF/A-2b s podpisnim poljem
  store.js                   hramba projektov, deljivih ponudb (#share) in prodajnega toka
server.py                    lokalni razvojni strežnik + Python dvojnik AI posrednika (bere .env)
benchmark/                   meritve kakovosti in hitrosti AI modelov (ai-benchmark.py + rezultati)
deploy/vercel-deploy.py      avtomatizirana priprava in objava na Vercel
docs/                        Postgres shema (postgres-schema.sql), PWA ikone in slikovno gradivo
test/                        26 samodejnih testnih paketov (.mjs) + vizualne primerjave
```

---

## Hitri zagon (lokalno)

```bash
# 1. (izbirno) Nastavite ključe v .env po predlogi .env.example (datoteka .env je v .gitignore)
cp .env.example .env

# 2. Zaženite lokalni strežnik (streže aplikacijo + /api/ai/* posrednik)
python3 server.py          # http://localhost:8000
```

Za produkcijsko gradnjo paketa (`js/app.bundle.js`, `js/chunks/` in `public/`):

```bash
npm install
npm run build
```

Brez nastavljenih AI ključev aplikacija v celoti deluje z vgrajenim **lokalnim razlagalnikom**.

---

## AI arhitektura, usmerjanje po meritvah in varnost

`benchmark/ai-benchmark.py` izmeri modele na domenskih nalogah (`intent`, `explain`, `review`). Usmerjanje (`TASK_ROUTES` v `js/copilot.js`) in strežniški `MODEL_ALLOWLIST` sta usklajena na preverjene modele:

| Naloga | Primarni model | Rezerva | Opomba |
|---|---|---|---|
| **Ukaz → parametri (`intent`)** | `crow:nemotron-3.5-bolt-e4b:free` (0,95 · 2,1 s) | `kado:kado-overflow` → `kado:kado` → lokalni razlagalnik | strukturiran JSON v mm |
| **Strokovni pregled (`review`)** | `crow:nemotron-3.5-bolt-e4b:free` (0,90 · 3,5 s) | `kado:kado-overflow` → `kado:kado` | do `1800` tokenov + **24h predpomnilnik** po odtisu projekta |
| **Pojasnilo kontrole (`explain`)** | `kado:kado-overflow` (0,95 · 2,6 s) | `crow:nemotron-3.5-bolt-e4b:free` → `kado:kado` | jedrnato pojasnilo v slovenščini |
| **Sporočilo stranki (`customer`)** | `kado:kado-overflow` | `crow:nemotron-3.5-bolt-e4b:free` → `kado:kado` | brez osebnih podatkov v zahtevku |
| **Skica / fotografija → mere (`vision`)** | `crow:nemotron-3.5-super-vl:free` | ročni / glasovni vnos | pomanjšava na `800 px` JPEG (`0,60`), večmodalni seznam `[text, image_url]` |

**Varnostne varovalke posrednika (`api/ai/chat.js`):**
- API ključa (`KADO_API_KEY`, `CROW_API_KEY`) sta izključno na strežniku; `CSP connect-src 'self'` preprečuje neposredne klice iz brskalnika.
- Obvezna glava `Origin` na `POST /api/ai/chat` + zavrnitev `Sec-Fetch-Site: cross-site` (prepreči zlorabo s `curl` brez izvora).
- Vizualni model `super-vl` je na strežniku zaklenjen izključno na `prompt_id: 'vision'` in se pri besedilnih nalogah nikoli ne uporabi.
- Kriptografsko izpeljan `safety_identifier` (`rk_<HMAC-SHA256>`), odstranjevanje oglasnih blokov (`<kado_ad_context>`), trajne dnevne kvote prek **Vercel KV** ali **Postgresa** ter pregleden **števec in dnevni proračun klicev v Nastavitvah**.

---

## Testiranje (26 testnih paketov · 2.900+ kontrol)

```bash
npm install
npm run check                        # gradnja + 25 Node/jsdom testnih paketov
BASE=http://127.0.0.1:8000 node test/e2e.mjs   # 26. paket: 101 kontrola v pravem Chromiumu
```

Testna baterija preverja:
- natančnost geometrije, meritev, razponov ter obtežb vetra in snega (`tocnost`, `meritve`, `razponi`, `veter`, `sneg`),
- vse štiri generatorje, 3D model, fotopogled, delavnico, razrez s skladiščem ostankov in strojni CSV (`smoke`, `model3d`, `robno`, `robno3d`, `razrez`, `robno-razrez`, `strojnjica`, `montazer`),
- pisarno, usklajenost kosovnice in ponudbe, revizije ter arhivsko dokumentacijo (`pisarna`, `robno-pisarna`, `razlicice`, `dokumentacija`),
- izvozne zapise DXF/GLB/USDZ/IFC4/BCF/PDF-A (`izvoz`, `interoperabilnost` — strukturne kontrole STEP referenc, `IfcGloballyUniqueId`, 64-bajtne poravnave USDZ in metrov v glTF 2.0, navzkrižno preverjene z IfcOpenShell, Pixar `usd-core` in `pygltflib`),
- vztrajnost v IndexedDB ob polnem `localStorage` (`vztrajnost`), varnost AI posrednika, prodajni tok `api/store.js` in kontrolno vsoto ZBS `UPNQR` (`varnost`),
- dostopnost WCAG 2.2 AA (cilji ≥ 24×24 px, kontrast, `inert`, programske oznake, hierarhija `≤ 1 .btn.primary`) ter celoten prodajni tok s podpisom v Chromiumu (`boot`, `interact`, `uiux`, `e2e`).

---

Razvito za podjetje **Roksal** · vse pravice pridržane.
