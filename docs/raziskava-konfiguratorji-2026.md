# Raziskava: svetovni konfiguratorji WPC konstrukcij

Datum: 2026-12-10 · Namen: ugotoviti, katere funkcije vodilnih javnih konfiguratorjev Roksal WPC Studio še nima, in določiti prednostni vrstni red.

## Meje raziskave

Analizirano je samo **javno dostopno delovanje**: kako se uporabnik vodi, kaj orodje izračuna, kaj izdela na koncu. Koda, zasebni strežniški sistemi, ceniki in notranja logika se **ne prenašajo**. Vzorec, ki ga je treba posnemati, je vedenje izdelka, ne njegova implementacija. To je tudi edina zakonita pot: avtorsko pravo ščiti izvorno kodo, ne pa ideje o poteku korakov.

## Benchmark

| Orodje | Trg | Vstop | Izračun | Rezultat | Naprave |
|---|---|---|---|---|---|
| **Braun Terrassenplaner** | CH/DE | 6 standardnih oblik (pravokotnik, L, T, U, O, krog), ročno risanje, uvoz tlorisa (JPG/PNG/WebP) z AI, nalaganje shranjene konfiguracije | podkonstrukcija, polaganje, pritrditev, odvodnjavanje, obrobe, obloge, stopnice, dodatki | seznam materiala, zahtevek za ponudbo, **planirna dokumentacija po e-pošti**, AR predogled | brskalnik |
| **TimberTech Deck Designer** | ZDA | iz galerije, iz predloge, od nič; drag & drop desk | količine desk, pritrdil, ograjnih segmentov, dodatkov | seznam materiala za prevzem pri trgovcu, **deljiva povezava**, **primerjava dveh zasnov** | namizje + tablica (telefon **ni** podprt) |
| **Trex Deck Designer** | ZDA | podobno TimberTech | količine | načrt za trgovca | namizje (telefon ni podprt) |
| **Stair-Tech** | globalno | 10 tipov stopnic, brez registracije | vzpon, tek, **2R+G**, prehodna višina, materiali | PDF načrti (tloris, bok), **DXF za CNC**, GLB | brskalnik, 11 jezikov |
| **Liveconfigurator** | VB | izdelek → mere → konfiguracija | kosi, CAD risbe, 3D render | **paket ponudbe v nekaj minutah** (kosi + CAD + 3D), referenca za naročilo | brskalnik, B2B |
| **SaleSqueze** | EU | produktni konfigurator | cena v živo | takojšnja cena | brskalnik |

Skupni vzorec treh stvari, ki jih uporabnik pričakuje: **vstop v enem koraku**, **izračun, ki mu je mogoče slediti**, in **dokument, ki ga lahko nese naprej** (PDF, povezava, DXF).

## Kaj Roksal že ima

Preverjeno v kodi, ne po opisih:

| Funkcija | Kje | Ocena proti benchmarku |
|---|---|---|
| Voden potek | `js/wizard.js` — Mere in oblika → Obloga → Podkonstrukcija in pritrditev → Detajli → Generiranje | enako Braunu |
| Predloge projektov | `js/templates.js` — ograja 6 m, lomljena ograja z vrati, terasa 24 m², terasa L 20 m² | ožje od Brauna (4 oblike proti 6) |
| Stopnice: ergonomija | `js/stairs.js` — `2h+g` proti 600–650 mm, prehodna višina, podest | **enako ali bolje** od Stair-Techa |
| 3D in AR | `js/webgl3d.js`, `js/share.js` — `<model-viewer>` z `webxr scene-viewer quick-look`, GLB + USDZ | **bolje** od Trexa in TimberTecha, ki AR nimata |
| Izvozi | `js/export.js`, `js/pdfexport.js`, `js/cutplan.js` — PDF, SVG, DXF, razrez | enako Liveconfiguratorju |
| Ponudba in kosovnica | `js/pisarna.js`, `js/output.js`, `js/dokumentacija.js` | enako ali bolje (B2B portali) |
| Primerjava variant | `js/variants.js` | enako TimberTechu |
| Deljiva povezava | `js/share.js` | enako TimberTechu |
| Mobilno | portali Pisarna/Monter/Stranka | **bolje** — konkurenca telefonov ne podpira |
| Večjezičnost | `js/i18n.js` | **šibkeje** — slovar pokriva samo ogrodje vmesnika (sl/en/de/hr), vsebina ostaja slovenska |

## Vrzeli po prioriteti

| # | Vrzel | Vrednost | Obseg | Utemeljitev |
|---|---|---|---|---|
| 1 | **Globoka večjezičnost** (opisi, dokumenti, ponudbe — ne le gumbi) | visoka | velik | Nemški trg je že nakazan z `de`; Stair-Tech ima 11 jezikov. Brez tega je izvoz omejen. |
| 2 | **Uvoz tlorisa kot podlage** + kalibracija merila | visoka | srednji | Braunov vstopni adut. Roksal ima `js/photo.js` za fotografijo, ne za načrt. |
| 3 | **Dodatne standardne oblike** (T, U, O, krog) | srednja | majhen | Braun ponuja 6, Roksal 2 (pravokotnik, L). Poceni zaprtje vrzeli. |
| 4 | **Javna cena v konfiguratorju** | strateška odločitev | srednji | Roksal v javnem portalu namenoma ne prikazuje cen (`p.cena = 0`). To ni napaka, ampak B2B model — odločiti se je treba zavestno. |

## Česa ne kopirati

- **Cenikov in marž** konkurence — nedostopno in nedovoljeno.
- **Njihove kode** — tudi če je minificirana in javno prenosljiva, ostaja avtorsko delo.
- **Zasnove, ki so slabše od obstoječe:** Trex in TimberTech ne podpirata telefona; Roksalov monter dela na terenu. Tega ne posnemati.

## Predlog izvedbe

1. **Oblike T, U, O, krog** v `js/templates.js` + geometrija v `js/deck.js`, z validacijo v `js/generator-validation.js` in testom v `test/`. Majhen, merljiv korak.
2. **Uvoz tlorisa** v `js/photo.js`: slika kot podlaga, kalibracija z dvema znanima merama, nato obstoječe risanje po njej.
3. **Večjezičnost** kot ločen projekt: izvoz besedil v slovar, prevod vsebine, preverjanje, da `lang` atribut in dokumenti sledijo izbiri.

Vsak korak se zaključi s testom v `test/` in preverjenim `npm run check`.
