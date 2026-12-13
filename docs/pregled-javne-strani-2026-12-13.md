# Pregled javne strani na Vercelu — meritve in popravki

**Datum:** 2026-12-13
**Povod:** zunanji pregled `roksal-wpc-studio.vercel.app` na namizju (1440×900) in telefonu (390×844), 4 sklopi ugotovitev (A–D).

**Načelo tega dokumenta:** vsaka trditev iz poročila je bila najprej **izmerjena** v pravem brskalniku (Chromium prek Puppeteer, lokalni `server.cjs`). Kar ni bilo izmerjeno, ni popravljeno. Nekatere trditve so se izkazale za **napačne** — tistih nisem "popravljal", ker bi s tem pokvaril delujočo rešitev.

---

## 1. Kaj je bilo izmerjeno

Metoda: `page.setViewport({width: 390, height: 844})`, nato `page.evaluate()` z `getBoundingClientRect()`, `getComputedStyle()`, `document.querySelectorAll('*')` in `page.accessibility.snapshot()`.

| Trditev iz poročila | Meritve | Sodba |
|---|---|---|
| 1.734 skritih elementov od 2.232 | **94** z `display:none`; **1.754** z `offsetParent === null`; skupaj 2.236 | ⚠️ merjeno z napačnim merilom |
| Bralniki zaslona vidijo interne CAD menije | V drevesu dostopnosti **0** zadetkov za "Profil pravic", "Upravitelj", "Generiraj ograjo" | ❌ **ne drži** |
| Mobilna glava odrezana pri 390 px | "Moji projekti" `right = 485 px`, "? Pomoč" `right = 573 px` | ✅ drži, a glej §3 |
| Pisave 10–11 px | **47** elementov pod 12 px, najmanj 10 px | ✅ drži |
| Predogled pred naslovom na telefonu | predogled `top = 142`, naslov `top = 474`, korak 1 `top = 690` | ✅ drži, a glej §3 |
| Podvojen spustni seznam profila | `#cp-profile` je znotraj `.sr-only` (širina **1 px**) | ❌ **ne drži** |
| Prazno stanje brez privzetih mer | privzete mere so `''` | ✅ drži |
| Samo 2D predogled | 3D obstaja, a **samo za ograje** | ⚠️ delno |
| 064 120 969 manjka | 0 pojavitev v kodi | ✅ drži (potrjeno na roksal.com) |
| Presledek "Terase:064" | `<span>` ima `display:flex` → presledek se odreže | ✅ drži |
| Prazen zaslon na /ponudba | potrjeno | ✅ drži |
| Neuporabljen preload | `index.html:19` brez pogoja | ✅ drži |

### 1.1 Zakaj je "1.734 skritih" napačno merilo

`offsetParent === null` **ni** enako "skrito uporabniku". Vrne `null` tudi za elemente znotraj vsebnika s `position: fixed` — javni portal pa je natanko to:

```css
.customer-portal { position: fixed; inset: 0; z-index: 210; ... }
```

Izmerjeno: od **498** elementov javnega portala jih ima **23** `offsetParent === null` in le **2** `display:none`. Torej je številka 1.754 v veliki meri posledica `position:fixed`, ne skrivanja.

### 1.2 Zakaj bralniki zaslona ne vidijo CAD-a

`#main-content` ima v stanju `body.portal-stranka`:
- CSS: `display: none !important`
- atribut `inert`

Oboje izloči poddrevo iz drevesa dostopnosti. Izmerjeno prek `page.accessibility.snapshot({interestingOnly:true})`: **362 vozlišč, 0 zadetkov** za interna CAD imena.

**Torej trditev A o "bralniki vidijo interne menije" ne drži.** Kar drži: 1.276 elementov CAD-a ostaja v DOM-u in se parsira. To je resnična stroškovna, ne dostopnostna težava — a rešitev (ločen HTML za portal) je arhitekturna sprememba, ne popravek, in bi zahtevala ločeno fazo.

### 1.3 Zakaj spustni seznam profila ni viden

```html
<div class="sr-only"><label for="cp-profile">WoodCore® profil<select id="cp-profile">…</select></label></div>
```

`.sr-only` je `position:absolute; width:1px; height:1px; clip:rect(0 0 0 0)`. Izmerjena širina roditelja: **1 px**. Uporabnik vidi **samo** slikovni kartici KLASIK/RUSTIC. Spustni seznam obstaja izključno za bralnike zaslona in avtomatske teste — to je **namenoma**, ne podvajanje.

---

## 2. Kaj je bilo popravljeno

### 2.1 Presledek pri kontaktih (`css/app.css`)

**Vzrok:** `.cp-contact-strip span { display: inline-flex }`. V flex postavitvi besedilo postane flex element, zato se presledek na koncu (`"Terase: "`) odreže. Izmerjeno: `textContent` je bil `"Terase: 064 123 020"`, vidno pa `Terase:064 123 020`.

**Popravek:** span je navaden `inline`, razmik da `margin-left: 4px` na povezavi; `<a>` ohrani `inline-flex` + `min-height: 24px` (WCAG 2.2 SC 2.5.8).

### 2.2 Pogojni preload hero slike (`index.html`)

**Vzrok:** vsi SPA naslovi (`/izris`, `/izris/terasa`, `/ponudba` …) strežejo **isti** `index.html` (`server.cjs:167`), zato se je `<link rel="preload" href="/docs/photos/hero-sunrose7.webp">` izvedel tudi tam, kjer se slika ne uporabi.

**Popravek:** preload se vstavi skriptno le, če je `location.pathname` enak `/` ali `/index.html`.

**Meritev po popravku:**

| Pot | Zahteve za hero | Opozorila brskalnika |
|---|---|---|
| `/` | 1 (uporabljena) | 0 |
| `/izris/terasa` | **0** | 0 |
| `/ponudba` | **0** | 0 |

### 2.3 Prazno stanje na `/ponudba` (`js/portals.js`, `css/app.css`)

Pod poljem za kodo je ostal skoraj cel zaslon prazen. Dodano: postopek v 3 korakih, primer oblike kode `sh-8f3a2c14`, gumb **Vpiši primer**.

Gumb namenoma **ne** kliče `openQuoteByCodeOrToken` — sicer bi poslal zahtevo za neobstoječo kodo in prikazal napako, čeprav je uporabnik hotel le primer. Izmerjeno: klik vpiše kodo, `#cp-quote-err` ostane skrit, 0 JS napak.

### 2.4 Telefon za fasade (`js/portals.js`)

**Vir:** roksal.com/o-nas (preverjeno 2026-12-13) navaja **tri** številke:

> 064 – 123 – 020 (terase) · 064 – 123 – 030 (ograje) · **064 – 120 – 969 (fasade)**

Koda je fasade vodila na 030 z oznako *"Ograje in fasade"*. Stranka s fasado je torej klicala svetovalca za ograje.

**Popravek:** `CP_PHONE_FACADE = { number: '064 120 969', tel: '+38664120969' }`, `cpPhoneForCategory('facade') → 969`, oznaka 030 skrajšana na "Ograje". Posodobljeno na 7 mestih (noga, Moji projekti, CTA, salon, poklicni gumbi).

### 2.5 Odkritljivost drsenja v mobilni glavi

**Izmerjeno:** `.cp-nav` ima **551 px** vsebine v **346 px** okvirju, `scrollLeft` 0 → 205. Navigacija ni odrezana — je namerno drsna (`overflow-x: auto`, `scroll-snap`). A uporabnik ne ve, da se drsa.

**Popravek:** senca na desnem robu (`is-scrollable`), ki izgine, ko uporabnik pride do konca (`at-end`). Izmerjeno: začetek → senca vidna; konec (`scrollLeft = 205`) → `box-shadow: none`.

### 2.6 Berljivost pisav na telefonu

Oznake kartic izdelkov in družine odtenkov: **10 px → 11,5 px** pod 620 px. Namizna postavitev ostane nespremenjena (izmerjeno: 11,5 px samo znotraj media query).

---

## 3. Kaj NI bilo popravljeno in zakaj

### 3.1 Vrstni red predogleda na telefonu — namerna odločitev

Poročilo predlaga, da naj bo obrazec pred predogledom. **Koda vsebuje zapisan premislek, ki pravi nasprotno:**

`.cp-grid .cp-preview-card { order: -1; }` (css/app.css, pod 860 px), z obrazložitvijo v komentarju:

> *"Pod 860 px se cp-grid zlomi v en stolpec, zato je predogled pristal POD obrazcem: izmerjeno korak 1 = 1674 px (2 zaslona), korak 3 = 795 px. Stranka je vnasala mere, ne da bi videla izris."*

Torej je bil `order: -1` **izmerjeno** boljši: stranka vnaša mere in hkrati vidi izris. Predlog v poročilu bi to razveljavil. **Nisem spreminjal** — o tem naj odloči lastnik, ker gre za produktno, ne tehnično vprašanje.

### 3.2 Mobilna glava — ni odrezana, je drsna

Glej §2.5. Popravljena je **odkritljivost**, ne pa postavitev: pet zavihkov v eni vrstici pri 390 px fizično ne gre. Prejšnja rešitev (mreža 2×2) je naredila glavo visoko 189 px — zato je bila opuščena.

### 3.3 3D predogled za terase

3D obstaja (`js/portals.js:4343 renderCp3D`), a je omejen na ograje, ker uporablja `wpcFenceGeometry`. Za terase bi bila potrebna **nova generatorka geometrije** — to je nova faza (primerljiva po obsegu s FAZO 7), ne popravek. Ločeno od tega poročila.

### 3.4 Ločitev javnega portala od CAD-a (točka A)

Resnična težava je **1.276 elementov CAD-a v DOM-u** (parse + pomnilnik), ne dostopnost. Rešitev je arhitekturna: ločen vstopni HTML ali dinamično nalaganje CAD modulov šele ob prijavi. Zahteva ločeno fazo z lastnimi meritvami (prej/potem na Lighthouse).

### 3.5 Privzete mere ("takojšen izračun")

Predlog: vnaprej vnesene mere, da stranka takoj vidi izračun. To je **produktna odločitev** — privzete mere bi lahko ustvarile napačno ponudbo, če jih stranka spregleda. Za razmislek lastniku; nisem spreminjal.

---

## 4. Preverjanje

| Preveritev | Rezultat |
|---|---|
| `npm run check` | **`# fail 0`** |
| `test/uiux.mjs` | **657 kontrol** (bilo 637; +20 novih, +5 posodobljenih telefonskih) |
| E2E (pravi brskalnik) | **102 uspelih, 0 padlih** |
| Presledek | `margin-left: 4px`, span `inline`, 24 px ohranjeno |
| Preload na podstraneh | **0 zahtev** (bilo 1) |
| Prazno stanje /ponudba | 289 px vsebine; gumb ne sproži napake |
| Senca navigacije | vidna na začetku, `none` na koncu |
| Pisave | 11,5 px pod 620 px, namizje nespremenjeno |
