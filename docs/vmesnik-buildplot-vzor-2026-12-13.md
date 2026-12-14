# Vmesnik po vzoru BuildPlot3D — načrt izvedbe

**Datum:** 2026-12-13
**Zahteva:** *»cele vmesnike naredi po tem projektu«* (BuildPlot3D, posnetki zaslona)

---

## 0. Pravna meja — preberite najprej

**Kaj se sme prevzeti:** vzorec, postopek, razporeditev informacij. Avtorsko pravo ščiti *izraz* (koda, besedila, slike, logotipi), ne *idej in metod* (Bernska konvencija čl. 2; EU Direktiva 2009/24/ES čl. 1(2); v ZDA 17 U.S.C. §102(b)).

**Kaj se NE sme:** kopirati kode, HTML/CSS, besedil, ikon, logotipa, barvne palete kot celote.

**Zato bo:** vsa koda napisana na novo v tem repozitoriju, besedila v slovenščini in po Roksalovem glasu, barve iz obstoječe Roksalove palete (`--v2-*`, `#8b5a34` cedra), ikone pa tiste, ki jih Roksal že uporablja.

**Dodatno pravilo tega projekta** (`docs/cad-reference-index.md` §5): beri samo MIT/BSD/Apache/ISC/BSL kodo. BuildPlot3D ni odprtokoden — zato se od njega bere **le zunanje vedenje**, ne koda.

---

## 1. Kaj je na posnetkih (analiza vzorcev)

| Element | Vzorec | Vrednost za stranko |
|---|---|---|
| **Leva navigacija** | Ikona + ime orodja, skupine »DRAW« / »YOUR WORK« / »ACCOUNT«, aktivno stanje z bledo oranžno | Stranka vidi, kje je in kam gre |
| **Osrednje platno** | 3D prikaz, zgoraj preklop `3D · Plan · Front · Side · Frame` | Isti model, več pogledov |
| **Preklop kamere** | `Spin · Midday` | Model se vrti sam / osvetlitev |
| **Desna plošča** | Zavihki `Size · Build · Materials & pack · Prices` | Loči **vnos**, **konstrukcijo**, **material** in **ceno** |
| **Številčeni sklopi** | `1 Size and shape`, `2 Style and extras` | Vodi po korakih |
| **Drsniki** | `↑↓ 50 mm · shift ×10` pod vsakim poljem | Hitro prilagajanje |
| **Spodnja vrstica** | `LIVE 4,9 × 3,7 m · 18,1 m² · Composite` | Povzetek vedno viden |
| **Hitri začetki** | »Popular in United Kingdom« + kartice + CUSTOM | Ni praznega začetka |

---

## 2. Kaj Roksal že ima (ne podvajati!)

| Zmogljivost | Kje | Stanje |
|---|---|---|
| 3D predogled | `js/portals.js:4343 renderCp3D` | ✅ (samo ograje) |
| Razrez FFD/BFD + ostanki | `js/cutplan.js` | ✅ **naprednejše od BuildPlot3D** |
| Več dolžin palic | `js/cutplan.js:12 stockLens` | ✅ |
| Odstotek odpadka | `js/cutplan.js:111 wastePct` | ✅ |
| Razponske tabele z virom | `js/dokumentacija.js:551` | ✅ **bolj pošteno** (opozorilo ETA) |
| Kosovnica | `js/output.js` | ✅ |
| Kontrola kolizij | `js/kolizije.js` | ✅ |

**Sklep:** ne gradimo znova. **Prerazporedimo** obstoječe v nov okvir.

---

## 3. Načrt po fazah

Vsaka faza je samostojen commit + testi + PR. Faze se ne mešajo.

### FAZA V1 — Tristolpčni okvir (temelj)
- `cp-shell` dobi postavitev `leva navigacija | platno | desna plošča`
- Leva navigacija: Roksalova orodja (Terasa, Ograja prečna, Ograja pokončna, Fasada, Napušč, Nadstrešek, Pregrada, Stopnice) z ikonami
- Skupine: **IZRIS** / **MOJE DELO** / **RAČUN**
- Pod 1024 px se leva navigacija zloži v ikonski trak; pod 860 px v zgornjo drsno vrstico (obstoječe vedenje)
- **Tveganje:** veliko. Zato: najprej samo okvir, vsebina ostane enaka, vidi se razlika.

### FAZA V2 — Desna plošča z zavihki
- Zavihki: **Mere · Konstrukcija · Material in razrez · Cena**
- Obstoječi `stepperHTML` (4 koraki) se preslika v zavihke
- Številčeni sklopi znotraj vsakega zavihka

### FAZA V3 — Drsniki z ↑↓ 50 mm / Shift ×10
- Pod vsakim merilnim poljem: drsnik + tipkovnični pospeški
- Korak 50 mm, Shift ×10 (500 mm)
- Veljavnost: `min` / `max` iz obstoječih omejitev

### FAZA V4 — Preklop pogledov (3D · Tloris · Čelo · Stran)
- Obstoječi 2D SVG in 3D `renderCp3D` se združita v en preklop
- 3D ostane omejen na ograje, dokler ni generatorke za druge tipe (ločena faza)

### FAZA V5 — Spodnja vrstica s povzetkom
- `LIVE 4,9 × 3,7 m · 18,1 m² · Composite` — vedno vidna
- Na telefonu nad lepljivo vrstico

### FAZA V6 — Primerjava dolžin palic z % odpadka
- Obstoječi `cutplan.js` že vrne `wastePct` po dolžini
- Prikaz: »3 m · 18 % odpadka / 3,6 m · 32 % / 4,2 m · 42 %« + gumb »Uporabi 3 m«

### FAZA V7 — Javna metodologija ✅ NAREJENO
- Stran `/metodologija` objavljena: 6 sekcij, 12 formul, 0 JS napak
- Formule prepisane iz kode (`cutplan.js`, `estimateCustomerPreview`), ne izmišljene
- **Center strani je §5 »Česa izračun NE zajema«** — statika, temeljenje, beton, elektrika, odmiki od meje
- Primer 6,00 × 3,60 m na strani se ujema z izračunom v portalu (24 vrst, 21,6 m²)
- Izmerjeno: **35 kontrol** (`test/metodologija.mjs`), tudi 390 px brez preliva
- Povezava v nogi portala (»Kako izračunamo«), canonical + `index, follow`
- Popravljena napaka: fasade so imele telefone združene z ograjami (030 namesto **064 120 969**)

---

## 4. Vrstni red in odvisnosti

```
V1 (okvir)  ──►  V2 (zavihki)  ──►  V6 (dolžine palic)
   │                  │
   └──►  V4 (pogledi) └──►  V3 (drsniki)
                              │
                              └──►  V5 (spodnja vrstica)
                                        │
                                        └──►  V7 (metodologija)
```

V1 je predpogoj za vse. V7 je neodvisna (lahko kadarkoli).

---

## 5. Merila uspeha

- **Mobilno 390 px:** noben element ne sega čez rob (izmerjeno)
- **Namizje 1440 px:** trije stolpci, platno ≥ 55 % širine
- **Dostopnost:** obstoječi a11y testi ostanejo zeleni; noben nov element brez oznake
- **Regresija:** `npm run check` `# fail 0`, E2E 102/0 po vsaki fazi
- **Brez podvajanja:** vsak prikaz uporabi obstoječo funkcijo, ne nove kopije

---

## 6. Kaj NE bomo prevzeli

| Vzorec | Zakaj ne |
|---|---|
| **Free / $8–9 paid pack** | Roksal **prodaja material** — zaračunavanje načrta bi bilo v nasprotju s poslom |
| **Državne norme UK/US/CA/IE** | Roksal dela po SIST/EN v Sloveniji |
| **Oranžna paleta in logotip** | Roksalova identiteta je cedra `#8b5a34` |
| **»No invented prices«** | Roksal ima **svoj cenik** (Pisarna) — to je prednost, ne pomanjkljivost |
| **Besedila in primeri** | Lastna, v slovenščini, po Roksalovem glasu |
