# Changelog – Roksal WPC Studio

Vse pomembnejše spremembe projekta. Format sledi [Keep a Changelog](https://keepachangelog.com/sl/1.1.0/),
številčenje izdaj pa [SemVer](https://semver.org/lang/sl/).

## [Unreleased]

### Stopnice: živ preračun, stranski prerez in popravki iz pregleda PR #47
- **Pametni preračun in 2D stranski prerez na `/izris/stopnice` (`js/portals.js`, `css/app.css`):**
  - Ob vpisu širine, števila stopnic in skupne višine se sproti izračuna **višina posamezne stopnice** (`h = skupna višina ÷ število stopnic`, mm) in obarva glede na ergonomski razpon **150–200 mm** (zeleno v razponu, oranžno opozorilo pod 150 / nad 200 mm).
  - Prikaže se **priporočena globina nastopne ploskve** glede na izbran profil: **2 × širina deske + 5 mm fuga** (Polna deska 128 → 261 mm, Polna deska 100 → 205 mm, Klasik 150 → 305 mm).
  - Ob vnosu se sproti izriše **čist SVG stranski prerez stopnic** s kotami (`h`, `g`, skupna višina), v barvi izbranega odtenka.
  - Izračunani podatki (višina stopnice, priporočena globina) se zapišejo tudi v **opombo oddanega povpraševanja `POV-...`**, da jih svetovalec v Pisarni vidi takoj.
  - Vnos stopniškega obrazca se sproti zapiše v `stairsDraft` in preživi morebitno prekreslitev; usklajen je privzeti profil (`wc-polna-128`) med izrisom in oddajo.
- **Popravki iz pregleda PR #47 (`js/portals.js`, `css/app.css`):**
  - Oznake polj stopniškega obrazca uporabljajo tematsko barvo `var(--v2-ink-2)` namesto trde `#334155` (berljivost v temnem načinu).
  - Pred preklopom pogleda (Tloris/3D/Čelo/Stran) in ob gumbu „Nazaj na 2D“ se vrednosti vseh merilnih polj in drsnikov (posebej **Stranica C**) zapišejo v stanje in osnutek, zato vrednost ob kliku ne skoči več nazaj.
  - `estimateCustomerPreview()` uporablja zgornjo mejo dimenzij **100000 mm** (usklajeno z obrazcem, prej 50000 mm); preprosti query parametri `?l=`/`?w=`/`?vrata=` sprejmejo samo končna števila v dovoljeni meji (prepreči `Infinity` in neskončne zanke).
  - Na telefonu (≤480 px) 2D SVG predogled zapolni celotno širino kartice (`width: 100%; height: auto`) brez praznega desnega roba.
- **Testi:** novi preverjanji v `test/uiux.mjs`, `test/popravki.mjs`, `test/pogledi.mjs` in `test/terasa3d.mjs` pokrijejo drsnik Stranica C ob preklopu pogleda, tematsko barvo stopniških oznak, živ preračun/SVG prerez z vsebino opombe POV ter polno širino mobilnega 2D SVG-ja.

### Omejevanje zahtevkov in preklic sej tudi brez KV (PostgreSQL)
- **Strežniško omejevanje zahtevkov (`api/access.js`, `api/store.js`, `docs/postgres-schema.sql`):** ko `KV_REST_API_URL`/`KV_REST_API_TOKEN` nista nastavljena, se skupni števec vodi v centralnem PostgreSQL (`portal_rate_limits`, atomski `INSERT … ON CONFLICT … RETURNING hits`). S tem produkcijski API ni več zaprt s `503` samo zato, ker KV ni povezan, omejevanje pa ostaja trajno in skupno med instancami.
- **Preklic sej prek PostgreSQL (`api/access.js`, `docs/postgres-schema.sql`):** odjava in razveljavitev ukradenega žetona se zapišeta v `portal_revoked_sessions` (shranjuje se samo SHA-256 odtis žetona). KV ostaja primarna, hitrejša pot; ob izpadu KV se preklic preveri v bazi. Brez KV **in** brez baze ostane vedenje fail-closed.
- **Nov test `test/rate-limit-postgres.mjs`** (vključen v `npm run check`) pokriva omejevanje in preklic prek PostgreSQL ter fail-closed vedenje brez obeh shramb; README in `docs/production-readiness.md` usklajena z novo zahtevo po shrambi.

- Usklajena javna WoodCore paleta s katalogom v aplikaciji; konfiguratorji zdaj prikazujejo prave profile/odtenke, vključno z omejitvijo White samo za pokončni POLNA-100.
- Odstranjeni zastareli datumi akcij/kolektivnega dopusta; trditve o obsegu zaokrožene za manj hitro zastaranje.
- Izboljšani oznaki enot in višine izravnave ter pojasnjen naziv macesnovega nosilca.

## [1.7.0] – 2026-12-06

### Fotografija objekta → 1-klik Fotomontaža, 4-stopenjski sledilnik `POV-...` (0 €) in odprema vzorcev v Pisarni
- **Priloga fotografije objekta / obstoječih stebričkov z avtomatsko fotomontažo (`js/portals.js`, `js/photoview.js`, `js/pisarna.js`, `api/store.js`):**
  - Stranka lahko v 4. koraku konfiguratorja priloži fotografijo dvorišča, terase ali obstoječih stebričkov (`#cp-site-photo`), ki se na odjemalcu stisne na `≤ 720 px` JPEG (s samodejnim odstranjevanjem GPS/EXIF metapodatkov prek `<canvas>`) in na strežniku strogo preveri (`^data:image\/(jpeg|png|webp);base64,`).
  - V **Pisarni Kranj** nabiralnik povpraševanj prikaže sličico objekta, oznako `📷 FOTO` in gumb **`🖼 Fotomontaža`**, ki z enim klikom prenese izris stranke v CAD model in takoj odpre fotomontažo nad resnično fotografijo objekta.
- **Javno, GDPR-varno sledenje statusu povpraševanja `POV-...` brez cen (`api/store.js`, `js/portals.js`, `js/share.js`):**
  - Stranka lahko v zavihku `📄 Moja ponudba` vpiše kodo povpraševanja `POV-...` (ali klikne `🔍 Spremljaj status` takoj po oddaji) in vidi 4-stopenjski potek (*1. Prejeto* → *2. Tehnična obdelava* → *3. Ponudba pripravljena* → *4. Izvedba / montaža*) ter stanje pošiljanja brezplačnega vzorca — brez razkritja osebnih podatkov, brez cen (`0 €`) in brez razkritja tajnega žetona ponudbe (`shareId`).
  - Strežnik samodejno usklajuje faze povpraševanja ob prevzemu v Pisarni (`v obdelavi`), izdaji ponudbe `#share=...` (`ponudba pripravljena`), izdaji delovnega naloga (`v izvedbi`) in podpisu primopredaje monterja (`zaključeno`).
- **Hitri filtri, 1-klik odprema vzorcev, tehnični list za stranko in navigacija monterja (`js/pisarna.js`, `js/portals.js`):**
  - V Pisarni dodani hitri filtri povpraševanj (*Vsa*, *Nova*, *📦 Vzorci*, *📷 S sliko*) in 1-klik potrditev odposlanega vzorca (`✓ VZOREC POSLAN`).
  - Stranka lahko natisne ali shrani **tehnični list izrisa brez cen** (`🖨 Tehnični list izrisa`) z garancijskimi zahtevami za pripravo podlage.
  - V terenskem portalu monterja je lokacija delovnega naloga klikljiva za neposredno navigacijo (`📍 Zemljevid`).

## [1.6.0] – 2026-12-06

### Javna promocijska vstopna stran na `/` in strogo zaklenjen CAD Studio do prijave
- **Promocijska vstopna stran Roksal `WoodCore®` na osnovnem naslovu `/` (`js/portals.js`, `css/app.css`):**
  - Obiskovalec na `/` ne pade več v surovi inženirski CAD generator ali demo cene, temveč najprej vidi predstavitveno stran **Roksal `WoodCore®` Kranj** z arhitekturnim prikazom terase/ograje/fasade, 4 klikljivimi programskimi karticami (*Terase*, *Prečne L/U ograje*, *Pokončne ograje*, *Prezračevane fasade & nadstreški*), 7 standardnih odtenkov (5 KLASIK + 2 RUSTIK) ter White, omejen na pokončni profil POLNA-100, mnenji naročnikov in 3 ločenimi vstopnimi karticami (**Stranka** · **Monter** · **Lastnik / Pisarna Kranj**).
- **Stroga zaklenjenost CAD Studia za neprijavljene (`js/portals.js`, `js/main.js`, `js/palette.js`, `css/app.css`):**
  - Dokler uporabnik ne opravi veljavne strežniške prijave kot **Lastnik / Pisarna** (`geslo` ali pooblaščen `Google SSO`) oz. **Monter** (`PIN` ali `Google SSO`), sta `.topbar` in `main` zaklenjena tako z `inert` kot s CSS `visibility: hidden; pointer-events: none`, globalne bližnjice (`Ctrl+K`, `Ctrl+S`, `Ctrl+P`, `?`) so blokirane, v ozadju pa se ne nalagajo demo kalkulacije cen (`0 €`).
  - Klik na **»Odjava«** v katerikoli vlogi počisti sejo in piškotek ter takoj znova zaklene CAD Studio nazaj na javno promocijsko stran.

## [1.5.0] – 2026-12-06

### Komercialni portal za stranke (PP ZÄUNE model brez javnih cen), oblike I/L/U in brezplačni vzorci
- **Javni konfigurator za stranke strogo brez javnih cen (`js/portals.js`, `css/app.css`):**
  - Po prodajnem vzoru **PP ZÄUNE** javni Portal za stranko (`?portal=stranka` / `#portal=stranka`) ne prikazuje več pavšalnih spletnih € ocen (`0 €` v celem javnem konfiguratorju), temveč natančne inženirske količine (`m²`, število `WoodCore®` desk, število ALU stebrov oz. kombinacijo palic `4,0 + 2,2 m` / `5,8 m`). Točna cena z optimalnim razrezom se izda izključno v uradni ponudbi Pisarne (`#share=...`).
  - Neposredno URL usmerjanje iz `roksal.com` podpira predizbiro kategorije (`?portal=stranka&cat=deck|fence-horiz|fence-vert|carport|soffit|facade`).
- **Vizualna izbira oblike `Ravna (I) · L-oblika · U-oblika` + prehodna vrata (`js/portals.js`, `index.html`, `js/wpcfence.js`):**
  - V Portalu za stranko kupec s klikom izbere `Ravna (I)`, `L-oblika (2 stranici)` ali `U-oblika (3 stranice)` ter po želji vključi **prehodna vrata** z izbrano širino — brez ročnega vpisovanja kotov; Pisarna ob kliku **»Prenesi v model →«** samodejno prejme večodsečni CAD model ograje z vrati.
  - V CAD generatorju ograje (`index.html`, `js/wpcfence.js`) dodana vrstica hitrih oblik **`#wf-shape-presets` (`Ravna · L-oblika · U-oblika · 4 strani`)** nad `#wf-segments`.
- **Vizualne kartice prerezov `WoodCore®`, lesna tekstura barv, naročilo brezplačnega vzorca in zaupanje Roksal (`js/portals.js`, `api/store.js`, `js/pisarna.js`, `js/main.js`, `js/welcome.js`):**
  - Dodane SVG kartice prerezov in površin profilov (`KLASIK 150×25`, `RUSTIC 150×25`, `ROMB 67×26 z ALU ojačitvijo`, `POLNA 100/128×20`, `KUBO 80×42`), označeni barvni vzorci z lesno strukturo ter možnost **»📦 Želim brezplačen vzorec izbrane barve po pošti«** z naslovom za dostavo in značko **`📦 VZOREC`** v nabiralniku Pisarne.
  - Vključen blok preverjenih referenc Roksal (`15 let garancije`, `443+ zadovoljnih strank`, `19.960+ desk`, `Salon Savska Loka 21, Kranj` ter mnenja naročnikov *Sunrose 7*, *Pizzeria Olivia*, *Družina Novak*), zaključni kontaktni blok v `#customer-view` in poudarjen vstop za stranke na uvodnem oknu.

## [1.4.1] – 2026-12-06

### Varnost, življenjski cikel ponudb in PDF/A-2b
- **Življenjski cikel deljivih ponudb (`api/store.js`, `js/share.js`, `js/pisarna.js`):**
  - Vsaka izdana ponudba (`share.save`) dobi samodejni datum poteka **`expiresAt` (privzeto 30 dni)**; potekle ali preklicane ponudbe kupcu vrnejo **`410 Gone`** (tako pri `GET ?share=` kot pri `share.viewed` / `share.sign` / `share.feedback`).
  - Dodana pisarniška akcija **`share.revoke`** in gumb **»🚫 Prekliči povezavo«** v Roksal Pisarni za takojšen preklic izdane povezave.
  - V produkciji (`VERCEL_ENV` / `NODE_ENV === 'production'`) brez nastavljene trajne hrambe (`DATABASE_URL` ali `KV_REST_API_URL`) `share.save` zavrne izdajo s **`503`**, da se e-podpis stranke nikoli ne zapiše le v začasni pomnilnik instance.
- **Zgoščena gesla/PIN-i, zaščita imen zaposlenih in sanacija napak (`api/access.js`, `api/store.js`, `api/pdfa.js`, `js/portals.js`):**
  - `verifySecretCandidate` podpira kriptografsko zgoščene vrednosti `sha256$<64hex>` in `scrypt$<saltHex>$<hashHex>` za `OFFICE_PASSWORD` in `INSTALLER_PINS`; v produkciji zahteva tudi nastavljen `ACCESS_SECRET` (`503`).
  - Javni `GET /api/access` brez seje Pisarne ne vrača več imen monterjev (`installers: []`), namigi s testnimi PIN-i in imeni pa so odstranjeni iz prijavnega modala.
  - Iz vseh odgovorov `500` v `api/store.js` in `api/pdfa.js` je odstranjeno razkrivanje internega `e.message`, v `project.list` pa je dodan strogi filter `AND org_id = $1`.
- **PDF/A-2b po ISO 32000-1 / ISO 19005-2 (`js/pdfa.cjs`) in HSTS (`vercel.json`, `package.json`, `deploy/vercel-deploy.py`):**
  - Glava dvignjena na `%PDF-1.7` z binarnim komentarjem, `OutputIntent` opremljen z obveznim `/S /GTS_PDFA1` in pripet v `/Catalog` (`/OutputIntents`), s korenskega vozlišča `/Type /Pages` odstranjen prepovedani ključ `/Parent`, XMP metapodatki pa usklajeni s `pdf:Producer` in `xmp:CreatorTool`.
  - V `vercel.json` dodana glava `Strict-Transport-Security`, v `package.json` pripeta točna različica `esbuild` (`0.28.2`) in odstranjeno nestandardno polje `allowScripts`, v `deploy/vercel-deploy.py` pa poenotena gradnja prek `npm run build`.

---

## [1.4.0] – 2026-12-06

### Varnost in dostop (P0)
- **Stroga RBAC avtorizacija in CSRF/`Origin` zaščita v `api/store.js`, `api/access.js` in `api/pdfa.js`:**
  - Vsa administrativna in pisarniška dejanja (`inquiry.list`, `inquiry.status`, `workorder.save`, `share.save`, `share.paid`, `project.upsert`, `project.list`, goli `GET /api/store`) zahtevajo preverjeno strežniško sejo Pisarne (`HttpOnly` piškotek ali `Bearer` HMAC žeton) — nepooblaščeni klici vrnejo `401`/`403`.
  - Pri `workorder.list` vloga `monter` vidi izključno svoje dodeljene naloge (`stripFinancials`), nikoli nalogov drugih monterjev ali cen.
  - Vsi `POST` klici na `/api/access`, `/api/store` in `/api/pdfa` zahtevajo veljavno glavo `Origin` (prazna ali tuja glava `Origin` je zavrnjena s `403`).
  - Ločena potrditev arabe: obvestilo stranke (`share.paid_notice`, označeno z `byCustomer: true`) in dokončna pisarniška potrditev prejema plačila (`share.paid`, zahteva sejo `pisarna`).
- **Fail-closed avtentikacija brez privzetih produkcijskih skrivnosti (`api/access.js`, `js/portals.js`, `js/sync.js`):**
  - Odstranjene vse trdo kodirane rezervne HMAC skrivnosti iz izvorne kode ter vsi lokalni `catch` obhodi gesla/PIN-a na odjemalcu; v produkciji (`VERCEL_ENV === 'production'` ali `NODE_ENV === 'production'`) se prijava z geslom ali PIN-om ob nenastavljenih `OFFICE_PASSWORD` / `INSTALLER_PINS` varno zaklene (`503`).
  - Strežniško omejevanje hitrosti (`rateLimited`) nadgrajeno z deljeno hrambo v **Vercel KV / Upstash REST** (`INCR` + `PEXPIRE`) z varno pomnilniško rezervo.
  - Ob vstopu v portal **Monter** (`scrubRuntimeMonterPrices`) se v pomnilniku brskalnika (`state.catalog`) vse cene profilov in storitev takoj postavijo na `0`.
  - Nepredvidljivi 128-bitni CSPRNG identifikatorji (`sh-<24hex>`, `DN-<16hex>`, `POV-<12hex>`) in strežniško HMAC podpisani žetoni deljivih ponudb (`#share=<b64>.<sig>`), ki preprečujejo ponarejanje cen ali pogojev v URL-ju.

### Standardi, trajna hramba in enotni strežnik (P1)
- **100 % skladnost ZBS UPN QR (`js/qr.js`, `js/share.js`):**
  - Razširjen lastni ISO/IEC 18004 QR kodirnik na **različice 1–15** z izbirnim **ECI segmentom (`0100` + `000004` = `ISO-8859-2`)** in surovim bajtnim vhodom; ohranjena privzeta meja `maxVersion = 10` za delavniške nalepke.
  - ZBS UPN QR nalog sedaj natančno sledi tehničnemu standardu Združenja bank Slovenije: **19 podatkovnih polj** (vključno s poljem 19 *Kraj prejemnika*: `4000 Kranj`) + **20. vrstica** s 3-mestno kontrolno vsoto dolžin vseh 19 polj z znakom `\n`, kodirano v `ISO-8859-2` (`Č`/`Š`/`Ž`), **QR Version 15 (`77×77`)**, korekcijska stopnja **M** (neodvisno preverjeno z dekodirnikom `jsQR`).
- **3-stopenjska trajna hramba in popravljena Postgres shema (`api/store.js`, `docs/postgres-schema.sql`):**
  - Usklajen tuji ključ `projects.org_id` s privzeto organizacijo `default` v `docs/postgres-schema.sql` ter dodana tabela `portal_records (kind, id, payload, updated_at)`.
  - Prehod z enkratnega `new Client()` na deljeni `pg.Pool` ter dodana 3-stopenjska trajna hramba (**Postgres Pool → Vercel KV REST → pomnilnik**) za ponudbe (`share`), povpraševanja (`inquiry`) in delovne naloge (`workorder`).
- **Enotni lokalni/E2E strežnik (`server.cjs`, `server.py`):** odpravljeno podvajanje med Python in Node kodo — `server.cjs` neposredno izvaja produkcijske `api/*.js` funkcije, `server.py` pa deluje kot tanek zagonski ovoj.

### Gradnja, CI/CD in higiena repozitorija (P1/P2)
- **Popravljena GitHub Actions objava in Vercel gradnja (`.github/workflows/ci.yml`, `vercel.json`, `package.json`):** `VERCEL_TOKEN` in AI ključi premaknjeni na nivo opravila (`job env:`), `esbuild` uvrščen v `dependencies` za hitro in svežo gradnjo `npm run build` ob vsaki objavi na Vercel.
- ** Čiščenje repozitorija in optimizacija pomnilnika (`.gitignore`, `js/state.js`, `sw.js`):** iz sledenja Gita odstranjenih 200+ generiranih `js/chunks/*` datotek, posnetkov zaslona `test/visual/*/` in referenčnih slik `image-search/`; `MAX_UNDO` zmanjšan z `80` na `30`, predpomnilnik Service Workerja posodobljen na `roksal-wpc-v11`.

---

## [1.3.0] – 2026-12-06

### Dodano
- **Hibridna strežniška prijava Google OAuth 2.0 + PKCE (`S256`) + `HttpOnly` sejni piškotek (`api/access.js`, `api/store.js`, `server.py`, `js/portals.js`):**
  - **Pametna samodejna prepoznava vloge (`target=auto`):** en gumb *Prijava z Googlom* na strežniku preveri `email_verified === true` in samodejno usmeri uporabnika v **Pisarno** (`GOOGLE_OFFICE_EMAILS`, z osebno revizijsko sledjo), v zaklenjeni portal **Monterja** (`GOOGLE_INSTALLER_EMAILS`, strogo `0 €` vidnih cen + 30-dnevna seja na telefonu) ali v **Portal za stranko**.
  - **Dvojni dostop za delavnico in nujne primere:** ohranjen hitri 4-mestni **PIN monterja** (`INSTALLER_PINS`) in povezava `#nalog=DN-...` za skupno tablico pri žagi ter rezervno pisarniško geslo (`OFFICE_PASSWORD`).
  - **Ničelno trenje za stranke + 1-klik Google izpolnjevanje in preverjen e-podpis:** konfigurator `?portal=stranka` in ponudba `#share=...` ostaneta takoj dostopna brez obvezne prijave; ob želji stranka z 1 klikom predizpolni ime in preverjen e-naslov, strežnik ob podpisu ponudbe (`share.sign`) kriptografsko pripne `verifiedEmail` + `verifiedSub` iz `HttpOnly` seje, zavihek **»📁 Moji projekti«** (`customer.my_items`) pa stranki prikaže izključno njena povpraševanja in ponudbe.
  - **Brez oslabitve `CSP` v `vercel.json`:** celoten OAuth tok teče strežniško prek `302` preusmeritve z dvojno CSRF zaščito (HMAC `state` + `roksal_oauth_tx` piškotek), brez zunanjih `<script>` sledilnikov.

---

## [1.2.0] – 2026-12-06

### Dodano
- **3 ločeni portali dostopa (`js/portals.js`, `api/access.js`, `api/store.js`, `server.py`):**
  - **Pisarna Kranj (`?portal=pisarna` / geslo `OFFICE_PASSWORD`):** strežniško preverjanje z varno primerjavo v konstantnem času (`crypto.timingSafeEqual`) in HMAC-SHA256 žetoni, nabiralnik spletnih povpraševanj strank z 1-kliknim prenosom v CAD model ter izdaja delovnih nalogov monterjem (`#nalog=DN-...`).
  - **Monter (`?portal=monter` / osebni PIN `INSTALLER_PINS` ali povezava `#nalog=...`):** zaklenjena vloga in **strogo odstranjene vse cene, marže, ponudbe in TRR podatki** tako na strežniku (`stripFinancials`) kot v DOM/CSS; prikaz dodeljenega naloga, terenskih meritev, kosovnice količin, razreza z QR nalepkami, WoodCore kontrolnega lista ter oddaja podpisanega primopredajnega zapisnika in fotografije nazaj v Pisarno.
  - **Stranka (`?portal=stranka` / `#share=...`):** samostojen javni WoodCore® konfigurator za hitro povpraševanje (terasa, vodoravna/pokončna ograja, pregradna stena nadstreška, fasada, napušč; izbira profila, barvnega odtenka in možnosti *obstoječih stebričkov*) ter vstop v osebno ponudbo s podpisom in UPN QR / Stripe plačilom arabe, popolnoma ločen od pisarniškega CAD vmesnika.
- **Sistem Roksal `WoodCore®` in 15-letna garancijska pravila:**
  - Katalog 14 realnih `WoodCore®` profilov (`KLASIK 150×25` in `RUSTIC 150×25` v kombinaciji `4000 + 2200 mm`, WPC podložna letev `40×30×2200`, Alu podložna cev `40×20×6000` za nizke terase `45 mm`, zaključna letev `45×55`, `ROMB 67×26×5800` z obvezno notranjo ALU cevjo, `POLNA DESKA-100 100×12×5800` samo pokončno, `POLNA DESKA-128 128×16×2200`, ročaj `92×45×5800`, `KUBO 80×42×5800` z ALU jedrom, macesnov nosilec (moral) `40×60`, vmesna kovinska ojačitev) ter 7 standardnih WoodCore odtenkov (*Amazon wood*, *Ash wood*, *Golden teak*, *Burma teak*, *Oak wood*, *Rustic oak*, *Rustic walnut*) in poseben *White* odtenek samo za pokončni `POLNA-100`.
  - Način ograje **»Obstoječi stebrički stranke (samo menjava desk)«** brez obračuna novih stebrov/temeljev in s samodejno vertikalno kovinsko ojačitvijo pri širokih poljih (`> 1500 mm`), mešana optimizacija razreza `4,0 m + 2,2 m` ter 5 novih vgrajenih `WoodCore®` predlog (vključno s pregradno steno nadstreška in napuščem).
  - Garancijska kontrola `runWoodCoreChecks()` v `js/kontrola.js` (prepoved vodoravne vgradnje `POLNA-100` na ograjah, padec terase `≥ 1 %`, čelni rez `5°` in drenažne luknje `Ø 4,2 mm` `50 mm` od roba, predvrtanje `Ø 4,2–4,5 mm` in vgradna globina fasade `71 / 75 mm`).

---

## [1.1.0] – 2026-12-06

### Dodano
- **Ponudba kot prodajna povezava (`#share=` / `/api/store?share=`):** lastnoročni elektronski podpis stranke na zaslonu (`#cv-sig-canvas`), samodejni izračun arabe, **slovenski UPN QR nalog po standardu ZBS** (19 vrstic + 3-mestna kontrolna vsota + ISO QR SVG brez zunanjih knjižnic) in izbirni **Stripe** plačilni gumb.
- **Prodajni cevovod v Roksal Pisarni (`#office-sales-box`):** 4-stopenjsko sledenje ponudbi (`Poslano → Ogledano → Podpisano → Araba plačana`) s prikazom slike podpisa stranke, časovnega žiga in potrjenega zneska arabe (`api/store.js`: `share.save`, `share.viewed`, `share.sign`, `share.paid`).
- **Interaktivno sestavljanje konstrukcije po plasteh:** 5-fazni prikaz na obstoječih SVG pogledih (`1 Temelji → 2 Stebri → 3 Nosilci → 4 Letve/deske → 5 Pokrovi`) z animacijo grajenja, povečavo (`＋ / － / ⟲`) in premikanjem.
- **Slikovne vstopne kartice in klikljiva 5-koračna pot:** vizualni izbirnik tipa konstrukcije (*Kaj želite načrtovati?*), klikljiva 5-koračna drobtinica (`1 › 2 › 3 › 4 › 5`) z napovedjo naslednjega koraka in stranski povzetek s skokom na poljuben korak.
- **Zgodovina sprememb in vpliv na ceno (`Δ €`):** klik na uro shranjevanja v glavi odpre časovnico sprememb s preračunano razliko vrednosti projekta.
- **AI pregled z 24-urnim predpomnilnikom in merilnik porabe:** predpomnjenje `aiReview` po FNV-1a odtisu podatkov projekta ter prikaz dnevne porabe in nastavitev dnevnega proračuna AI klicev v Nastavitvah (`#set-ai-meter`, `#set-ai-limit`).
- **Primarna hramba v IndexedDB in `.env.example`:** samodejno shranjevanje v IndexedDB z varnostno kopijo v `localStorage`, rotacijo varnostnih kopij ter podpora za lokalno `.env` datoteko v `server.py`.

### Popravljeno
- **AI vizija (`api/ai/chat.js`, `server.py`, `js/copilot.js`):** ohranjen večmodalni seznam `[text, image_url]` za `prompt_id: 'vision'` (do `480 kB`), pomanjšava skice na `800 px` / JPEG `0,60` na odjemalcu in usmerjanje vizije izključno na večmodalni model.
- **Usmerjanje AI modelov in allowlist:** dodan `kado-overflow` v `MODEL_ALLOWLIST`, privzeti model za CrowLLM spremenjen na `nemotron-3.5-bolt-e4b:free`, `super-vl` izločen iz vseh besedilnih verig, zgornja meja za `review` dvignjena na `1800` tokenov.
- **Varnost AI posrednika:** obvezen dovoljen `Origin` na `POST /api/ai/chat` (zavrnitev klicev brez `Origin` s `403`), varen `JSON.parse` (`400`), odstranjen `Access-Control-Allow-Origin: *` na `/api/ai/health`, kriptografsko izpeljan `safety_identifier` (`rk_<HMAC>`) ter podpora za trajne kvote prek Vercel KV in Postgresa.
- **Usklajenost cen kosovnice in ponudbe:** postavke kosovnice (BOM) in skupna vrednost ponudbe sta popolnoma usklajeni (neto in z DDV).
- **UI, dostopnost in odzivnost:** vidni gumbi `↩`, `↪`, `🌓` in ura shranjevanja na namizju (`1280+ px`), berljivost uvodnega okna v temni temi (`15,19:1`), omejitev 3D platna ob odprtem drevesu elementov, vlečenje silhuete s `PointerEvent` v fotopogledu in stroga hierarhija `≤ 1 .btn.primary` na vseh pogledih.

---

## [1.0.0] – 2026-12-05

### Dodano
- Parametrično jedro: ograje, terase, stopnice, fasade (2D risbe, 3D model z WebGL + Canvas 2D rezervo, kosovnica, razrez).
- Tehnične risbe z glavo, tolerancami (ISO 129-1), simboli (ISO 2553/1302) in strežniškim arhivskim PDF/A-2b (`api/pdfa.js`).
- Izvozi: DXF, SVG, STL, 3MF, STEP, GLB (glTF 2.0, metri), USDZ (AR Quick Look), IFC4 (BIM), BCF 2.1, XLSX, ZIP, QR nalepke in strojni CSV za žage.
- Informativne ocene obtežb: veter (SIST EN 1991-1-4 + A101) in sneg (SIST EN 1991-1-3 + A101) s poročili.
- Kontrola kakovosti z ukrepi, SOV/obračun (AIA G703 slog), revizije, primerjava variant in KPI nadzorna plošča.
- SOMA pomočnik (Kado + CrowLLM + lokalni razlagalnik), ukazna paleta (`Ctrl+K`), glasovni vnos in PWA podpora.
- CI (GitHub Actions), lastniška licenca (`LICENSE`), varnostne glave CSP in shema z migracijami (`schemaVersion`).
