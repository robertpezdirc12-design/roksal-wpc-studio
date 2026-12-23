# Roksal WPC Studio

Parametrična spletna aplikacija za načrtovanje WPC teras, ograj, stopnic, fasad in drugih konstrukcij WoodCore®. Projekt združuje 2D-risanje, 3D-predogled, konfiguratorje, kosovnice, razrez, tehnične izvoze in prodajne/portalne tokove.

- **Javni predogled:** <https://roksal-wpc-studio.vercel.app>
- **Tehnologije:** JavaScript ES-moduli, Node.js, esbuild, Vercel Functions, po izbiri PostgreSQL in zunanji AI-ponudniki.
- **Licenca:** zasebna programska oprema (`UNLICENSED`); glejte `LICENSE`.

> **Pomembno:** geometrijski izračuni, opozorila in izvozi so pomoč pri načrtovanju. Sami po sebi ne potrjujejo konstrukcijske ustreznosti ali varnosti. Za končno presojo nosilnosti, temeljenja, pritrditev in skladnosti je odgovoren ustrezno usposobljen projektant oziroma pooblaščeni strokovnjak.

## Kaj aplikacija vsebuje

### Projektiranje

- Parametrične konfiguratorje za terase, ograje, stopnice in fasade; v javnem portalu so na voljo tudi konfiguracije za nadstreške, napušče in pregrade.
- Javni WPC konfigurator (`/izris`): oblika I/L/U, mere po segmentih (dolžina/višina/število polj), ročni vnos širine posameznega polja in **povleci-za-spremembo** (drag) notranjih mej polj v SVG predogledu, vrata (walk/drive, levo/desno odpiranje, pozicija na polju/segmentu), montaža/teren/razmik stebrov, 2D + realni 3D predogled.
- WPC ograje v Studiu: lomljeni odseki, vrata/prehodi, naklon terena po segmentih z načinom `follow` (sledi terenu) ali `step` (stopničasto), vnos višinskih točk (H0/H konec → samodejni naklon), preračun padca v 2D/3D/profilnem prikazu in opozorila.
- 2D-risalnik z osnovnimi geometrijskimi orodji, sloji, snapom, kotiranjem in uvozom DXF.
- 3D-predogled konstrukcije ter prikaz postavitve na fotografiji; slikovne meritve in vizualizacije so informativne.
- Urejanje mer, profilov, odtenkov in izbranih konstrukcijskih možnosti z izračunom količin.

### Dokumentacija in delavnica

- Kosovnice, tehnične risbe, izračun razreza ter priprava delavniških izpisov.
- En gumb **“Generiraj + ponudbeni paket (PDF)”** pri ograji, terasi, stopnicah in fasadi (generiranje + tisk/PDF tehničnih risb).
- Izvozi, ki jih podpirajo posamezni moduli, vključujejo PDF/SVG/DXF, preglednice in CSV ter izbrane 3D/BIM formate. Podrobnosti in obseg posameznega izvoza preverite v vmesniku in testih; ne vsak format je na voljo za vsak tip projekta.
- Kontrolni seznami za izbrane WoodCore® garancijske pogoje ter informativna orodja za veter in sneg. Ti pregledi niso nadomestilo za projektantski izračun.

### Portali in ponudbe

Aplikacija vključuje tokove za **Pisarno**, **Monterja** in **Stranko**. Strežniške funkcije v `api/` obravnavajo dostop, deljenje ponudb, povpraševanja, delovne naloge, naročnine na e-novice, AI-zahtevke in izbrane izvoze. Razpoložljivost funkcij je odvisna od nastavitev okolja in centralne hrambe.

- Prijavljena strežniška seja Pisarne ali Monterja na javnem vstopu (`/`) ne vsili Studia; notranji portal se odpre le ob eksplicitnem namenu (npr. `/portal`, `/monter`, `?portal=...`, OAuth povratek) ali prek gumba na domači strani.
- Povpraševanje (POV) se lahko prenese v Studio (**Prenesi v projekt**) z ohranjenim kontekstom (ID/stranka/kategorija) in fokusom na ustrezen generator/parametre.
- Deljiva ponudba lahko vsebuje podpisni tok, stanje ponudbe in plačilne podatke; UPN QR se sestavi v `js/share.js`. Stripe je odvisen od konfigurirane povezave.
- Strežniški API uporablja preverjanje izvora, vloge/seje in omejevanje zahtevkov. To ne pomeni, da je vsak način elektronskega podpisa kvalificiran ali pravno enakovreden lastnoročnemu podpisu.
- Podatki v lokalnem brskalniku niso zamenjava za konfigurirano produkcijsko centralno hrambo.

### AI-funkcije

SOMA pomočnik in strežniški AI-posrednik nudita izbrane ukaze, pojasnila, pregled projekta in obdelavo slik/skic, če so nastavljeni ponudniki in ključi. Brez njih so na voljo lokalne funkcije, kjer jih implementacija podpira. AI-izhod je predlog, ki ga mora uporabnik preveriti; ni projektantska ali pravna potrditev.

## Tehnologije in struktura

```text
index.html, css/            aplikacijski vstop, slogi in osnovni metapodatki
js/                         izvorni ES-moduli za UI, geometrijo, konfiguratorje in izvoze
js/portals.js               portal za stranke, /izris konfigurator, handoff POV→Studio in SEO metapodatki
js/share.js                 deljive povezave, ponudbe in UPN QR
api/                        Vercel funkcije: dostop, hramba, AI, PDF/A in zdravje/modeli
server.cjs, server.py        lokalni strežnik za aplikacijo in API
scripts/build.mjs           priprava produkcijskega paketa v public/
sitemap.xml, robots.txt     iskalniški metapodatki
docs/                       shema PostgreSQL, pripravljenost za produkcijo in drugi dokumenti
test/                       avtomatizirani testi
```

Paket je zaseben in uporablja `type: module`; odvisnosti ter ukazi so določeni v `package.json`. Sestava uporablja esbuild. `public/` je rezultat gradnje, ne izvorna koda aplikacije.

## Lokalni razvoj

Zahteve: podprta različica Node.js in npm.

```bash
npm install
npm run build
npm start
```

Lokalni strežnik je privzeto dostopen na `http://localhost:8000` (vrata je mogoče nastaviti z `PORT`). Za razvoj API-funkcij preverite `server.cjs` in njihove okoljske zahteve. Po potrebi kopirajte vzorčno konfiguracijo:

```bash
cp .env.example .env
```

`.env` vsebuje skrivnosti in ne sme biti dodan v Git. V produkciji uporabite upravljalnik skrivnosti gostitelja.

## Konfiguracija storitev

Natančen seznam in obnašanje spremenljivk sta določena v `.env.example` ter ustreznih modulih `api/`.

- **Dostop:** produkcijska konfiguracija zahteva `ACCESS_SECRET` ter ustrezno nastavljeno prijavo (Google OAuth in/ali dostopne poverilnice za vloge). Dovoljene račune in monterje določajo spremenljivke `GOOGLE_*` oziroma `INSTALLER_PINS`.
- **Trajna hramba:** za produkcijsko delovanje poslovnih zapisov nastavite PostgreSQL (`DATABASE_URL` ali podprti enakovredni URL-ji); aplikacija mora vrniti napako, kadar zahtevane trajne hrambe ni mogoče uporabiti.
- **Omejevanje zahtevkov in preklic sej:** v produkciji je obvezna skupna trajna shramba — zadostuje že centralni PostgreSQL (`DATABASE_URL`, tabeli `portal_rate_limits` in `portal_revoked_sessions`); `KV_REST_API_URL` + `KV_REST_API_TOKEN` (Vercel/Upstash KV) sta priporočena pospeševalna pot. API ob manjkajoči ali nedosegljivi shrambi zaustavi zahteve z napako 503/429; procesni pomnilnik se uporablja le lokalno in nikoli ni produkcijski vir resnice. Pred objavo preverite ločeno konfiguracijo Preview/Production in izvajanje samo v testnem okolju.
- **AI:** `MUNITO_API_KEY`, `BYTEZ_API_KEY`, `KADO_API_KEY` in `CROW_API_KEY` so neobvezni. Besedilne naloge in SOMA vizija uporabljajo najprej brezplačne modele (`Bytez`: Qwen3-4B / Qwen2.5-VL-7B → `CrowLLM` → `Kado`) in nato opcijsko `Munito AI (EU)` (`deepseek-ai/deepseek-v4.1-flash-1214`, privzeto na EU gostitelju `api.eu.munito.ai`, ali prek izbire v `#soma-model`). Za **PDF načrt – AI izrez (ROI)** (faza 2) je `Munito AI (EU)` prvi v verigi (ob manjkajočem ključu samodejno pade na `Bytez` → `CrowLLM`). Ključe hranite izključno na strežniku. Benchmark vizije: `node benchmark/vision-roi-benchmark.mjs --self-test` oziroma `--live` (kadar so API ključi nastavljeni).
- **Izvor in omejitve:** `APP_ORIGIN`, `AI_DAILY_LIMIT`, `AI_MINUTE_LIMIT` ter `AI_TOKEN_SECRET` so opisani v `.env.example`.

Pred produkcijsko objavo preglejte [`docs/production-readiness.md`](docs/production-readiness.md) ter `api/` in `vercel.json`. Ne uporabljajte razvojnih privzetih poverilnic v produkciji.

## Gradnja in testi

```bash
npm run build           # pripravi public/ in paket aplikacije
npm run check:js        # preveri sintakso izvornih datotek js/*.js
npm run test:ui-browser # brskalniški UI audit (zahteva nameščeno okolje Chromium)
npm test                # celoten nabor preverjanj iz package.json
```

`npm test` izvede gradnjo in zaporedje geometrijskih, izvoznih, portalnih, varnostnih, vztrajnostnih, dostopnostnih ter UI/UX testov. Nekateri testi zahtevajo sistemske knjižnice za Chromium ali zunanja razvojna orodja. Če se okolje ne zažene, je treba rezultat označiti kot **neizveden**, ne kot uspešen.

Za samostojni E2E test lahko zaženete lokalni strežnik in nato:

```bash
BASE=http://127.0.0.1:8000 node test/e2e.mjs
```

Ročni Playwright smoke (ni del `npm test`) preveri ključne CAD tokove (ograja s soklom, terasa T/O/krog, stopnice, fasada) na zgrajenem `public/`:

```bash
npm run build
PLAYWRIGHT_BROWSERS_PATH=/path/to/playwright-browsers node scripts/e2e-smoke.mjs
# ali: BASE_URL=http://127.0.0.1:8765 E2E_OUT_DIR=./.e2e-out node scripts/e2e-smoke.mjs
# realni portal UI (deploy/route z backend prijavo): E2E_REAL_PORTAL=1 E2E_PORTAL_PASSWORD=... BASE_URL=https://... node scripts/e2e-smoke.mjs
```

## SEO in javne poti

Javni metapodatki za indeksabilne konfiguracijske poti se nastavljajo v `syncPublicSeo()` v `js/portals.js`; seznam prijavljenih javnih URL-jev je v `sitemap.xml`. Osebne poti ponudb/projektov niso vključene v sitemap in so označene kot neindeksabilne. `/salon` je trenutno navigacijska bližnjica do vsebine domače strani, ne samostojna stran, zato ni v sitemapu.

Ključne poti: `/` (domača), `/izris` (konfigurator izrisa/ponudbe), `/portal`, `/stranka`, `/pisarna`, `/monter` (portalni tokovi; delno za prijavljene uporabnike).

## Prispevanje in varnost

To je zaseben, lastniški repozitorij. Pred spremembami zaženite ustrezne teste ter `git diff --check`. V poročilih o ranljivostih ne objavljajte osebnih podatkov, poverilnic, deljivih povezav ali produkcijskih zapisov; prijavite jih skrbniku repozitorija po dogovorjenem zasebnem kanalu.
