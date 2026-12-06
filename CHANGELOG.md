# Changelog – Roksal WPC Studio

Vse pomembnejše spremembe projekta. Format sledi [Keep a Changelog](https://keepachangelog.com/sl/1.1.0/),
številčenje izdaj pa [SemVer](https://semver.org/lang/sl/).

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
