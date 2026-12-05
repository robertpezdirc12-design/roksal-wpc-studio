# Changelog – Roksal WPC Studio

Vse pomembnejše spremembe. Format po [Keep a Changelog](https://keepachangelog.com/sl/1.1.0/),
verzije po [SemVer](https://semver.org/lang/sl/).

## [1.0.0] – 2026-12-05

### Dodano
- Parametrično jedro: ograje, terase, stopnice, fasade (2D risbe, 3D, kosovnica, razrez)
- Tehnične risbe z glavo, tolerancami (ISO 129-1), simboli (ISO 2553/1302), arhivski PDF
- Izvozi: DXF, SVG, STL, 3MF, STEP, GLB (glTF 2.0, metri), USDZ (AR Quick Look), IFC4 (BIM),
  BCF 2.1 (opombe kontrole ↔ IFC), XLSX, ZIP, QR, strojni seznam razreza (CSV)
- Obtežbe: veter (SIST EN 1991-1-4 + A101) in sneg (SIST EN 1991-1-3 + A101) s poročili
- Kontrola kakovosti (12 preverjanj), SOV/obračun (AIA G703 slog), revizije, KPI
- AI asistent SOMA (Kado + CrowLLM) z izvajanjem ukazov v vmesniku po potrditvi
- Fotovizualizacija: postavitev konstrukcije na fotografijo, kalibrirano v pravem merilu
- Pozdravni zaslon, voden ogled, predloge, ukazna paleta (Ctrl+K), glasovni vnos, PWA
- Varnost: stroga CSP, dovoljeni izvori AI posrednika, allowlist modelov, hitrostne in
  dnevne omejitve, sanitizacija uvoza (XSS), schemaVersion z migracijami
- CI (GitHub Actions), lastniška licenca, robots/sitemap/meta

### Znano
- Nosilnost se NE računa (ocene vetra/snega so informativne; potrjuje pooblaščeni statik)
- Shramba: localStorage (IndexedDB/strežniška hramba v načrtu)
