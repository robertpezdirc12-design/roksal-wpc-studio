# Uvoz PDF-načrtov v Roksal WPC Studio (faze 1–4)

Ta vodnik povzema arhitekturo, varnostna pravila in operativne ukaze za obdelavo gradbenih PDF-načrtov.

## Pregled faz
1. **Faza 1 — lokalni uvoz brez AI (`pdfjs-dist`, Apache-2.0):**
   - `js/blueprint.js` leno naloži `/js/pdfjs/pdf.min.mjs` (ni v `app.bundle.js` niti v `sw.js SHELL`).
   - Izvirni PDF se hrani izključno v brskalniku (`IndexedDB`: `roksal-blueprints`), nikoli v `state` ali `localStorage`.
   - 4-stopenjski model zanesljivosti meritev: `measured` (potrjeno na terenu), `plan_read` (vektorski PDF), `plan_calibrated` (2-točkovna kalibracija), `estimated` (fotografija, AI Vision ROI ali lokalni OCR).
   - Mere iz načrta in ocene **nikoli** ne gredo samodejno v privzeti razrez (`includeEstimated: false`).

2. **Faza 2 — opcijski AI Vision ROI izrez + benchmark + Munito AI (EU):**
   - V `Meritve → PDF načrt` način **AI izrez (ROI)** pošlje izključno označen izrez (`≤ 390.000` znakov JPEG data URL, najdaljša stranica `1280 px`) po izrecni potrditvi `#bp-roi-consent`.
   - `api/ai/chat.js` (`prompt_id: 'blueprint_roi'`) omeji zahtevek na največ 1 sliko (`≤ 420.000` znakov), `MAX_VISION_BODY_CHARS = 480000`, `MAX_TOKENS_CAP = 1200`, dnevne/minutne kvote, HMAC `safety_identifier` in samo vizualne modele.
   - Vsi AI rezultati so strogo zaklenjeni na `confidence: 'estimated'` (`origin: 'ai_roi'`) in se navzkrižno preverijo proti vektorskim `plan_read` meram (`match` / `conflict`).

3. **Faza 3 — glava načrta, kalibracija po straneh, most v gradnike in varnost `server.cjs`:**
   - `extractTitleBlockMeta` prepozna SI/DE/EN/HR glave (`Projekt / Bauvorhaben / Project`, `List / Sheet`, `Revizija`, `Merilo`, `Datum`, `Projektant`).
   - Kalibracija merila se shranjuje ločeno za vsako stran (`state.blueprintMeta.pageCalibrations`, brez binarnih podatkov).
   - `suggestGeneratorFromMeasurements` pripravi ne-destruktiven osnutek za `wpcfence`, `deck`, `stairs` ali `facade` (`applyParamsToForm` + `pushUndo`, prioriteta `measured > plan_calibrated > plan_read > estimated`, brez tihega prepisa modela).
   - `auditBlueprintReadiness` določa `readyForCut` (zahteva `0` nepotrjenih mer in `0` konfliktov); `formatBlueprintAuditCsv` ščiti celice pred injekcijo formul (`=`, `+`, `-`, `@`, `\t`, `\r`, ločilo `;`).
   - `server.cjs` blokira `%2e%2e`, `..`, `\` in `%00` pred normalizacijo URL ter dovoljuje samo javne statične poti.

4. **Faza 4 — kalibrirana PDF podloga v 2D risalniku in lokalni OCR uvoz:**
   - `↗ Podloga v 2D` (`sendPageToCadUnderlay`) prenese trenutno stran v `js/editor.js` kot zaklenjeno, polprosojno ozadje pod vsemi WPC sloji v realnih mm (prosojnost, vidnost, zamik X/Y; samo v pomnilniku seje).
   - **Lokalni OCR uvoz (`parseOcrTextToCandidates`):** 100 % lokalno razčlenjevanje prilepljenega OCR besedila brez oblaka (vsi vnosi strogo `confidence: 'estimated'`, `origin: 'ocr_local'`).
   - Zaradi strogega CSP (`connect-src 'self'; script-src 'self'`) zunanji CDN prenosi Tesseract podatkov niso dovoljeni. Za popolnoma lokalni Tesseract WASM namestite `slv.traineddata.gz` v `public/js/tessdata/slv.traineddata.gz` (gumb *Preveri lokalni Tesseract* preveri razpoložljivost).

## AI ponudniki in dovoljeni modeli (`api/ai/models.js`)
| Ponudnik | Modeli | Okoljska spremenljivka | Privzeti gostitelj |
| --- | --- | --- | --- |
| Munito AI (EU) | `deepseek-ai/deepseek-v4.1-flash-1214` (privzeti), `deepseek-ai/deepseek-v4.1-flash-1017` (zastarel 2027-01-05) | `MUNITO_API_KEY` | `https://api.eu.munito.ai/inference/v1` (opcijsko `MUNITO_BASE_URL` na `api.munito.ai`) |
| Bytez | `Qwen/Qwen3-4B`, `Qwen/Qwen2.5-VL-7B-Instruct` | `BYTEZ_API_KEY` | `https://api.bytez.com/models/v2` |
| CrowLLM | `nemotron-3.5-bolt-e4b:free`, `nemotron-3.5-super-vl:free` | `CROW_API_KEY` | `https://crowllm.com/v1` |
| Kado | `kado`, `kado-overflow` | `KADO_API_KEY` | `https://api.kado.so/v1` |

> **Varnost:** API ključev nikoli ne zapisujte v Git ali odjemalsko kodo. Po 2027-01-05 odstranite zastareli ID `deepseek-ai/deepseek-v4.1-flash-1017` iz `api/ai/models.js`.

## Benchmark AI Vision ROI
```bash
# Deterministični samopreizkus (brez omrežja, 6 sintetičnih primerov):
node benchmark/vision-roi-benchmark.mjs --self-test

# Živi preizkus (zahteva nastavljen vsaj en ključ: MUNITO_API_KEY / BYTEZ_API_KEY / CROW_API_KEY):
node benchmark/vision-roi-benchmark.mjs --live
```
