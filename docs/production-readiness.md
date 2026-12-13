# Produkcijska pripravljenost

Ta kontrolni seznam je namenjen objavi Roksal Studio v produkcijo. Status uspešne gradnje sam po sebi ne dokazuje, da so prijave, trajna hramba ali poslovni tokovi pravilno nastavljeni.

## Okolja in objava

- [ ] Produkcija se objavlja samo iz zaščitene veje `main`; razvojne veje uporabljajo Vercel Preview.
- [ ] Pred objavo zabeležiti commit SHA, rezultat CI in Vercel deployment ID; po objavi preveriti, da produkcijski deployment kaže isti SHA.
- [ ] Ročni predogled lokalno (npr. `localhost:8000`) jasno ločiti od Vercel Preview in produkcije.
- [ ] Po objavi opraviti smoke test za `/`, `/izris`, `/osebje`, `/ponudba` in `/projekti` ter preveriti prijavo glede na vlogo.

## Skrivnosti in dostop

- [ ] V Vercel Production nastaviti močno, naključno `ACCESS_SECRET` in produkcijske prijavne skrivnosti (`OFFICE_PASSWORD` oziroma Google OAuth allowliste in `INSTALLER_PINS`).
- [ ] Za porazdeljeno omejevanje prijav/zahtevkov in preklic sej zadostuje že nastavljen centralni PostgreSQL (`DATABASE_URL`): tabeli `portal_rate_limits` in `portal_revoked_sessions` ustvari aplikacija sama ob prvem klicu. `KV_REST_API_URL` + `KV_REST_API_TOKEN` sta priporočena pospeševalna pot (manj obremenitve baze), nista pa več pogoj za delovanje portalov. Brez KV **in** brez PostgreSQL se produkcijski API namerno zapre (503) oziroma seje ne veljajo (fail-closed).
- [ ] Po izpostavitvi ali deljenju PIN-a/gesla ga zamenjati; lokalni razvojni privzeti PIN/geslo ni produkcijska poverilnica.
- [x] Preveriti, da se monterjeve API-pravice preverjajo na strežniku in da odgovori ne vsebujejo cenovnih polj. **Preverjeno s testi:** `test/varnost.mjs` (§8: `stripFinancials`, allowliste, `timingSafeEqual`, brez skrivnosti v `js/portals.js`) in `test/strojnjica.mjs` (27 kontrol, delovni nalog monterja brez cen). `api/store.js` odstranjuje `price`, `stripeUrl`, `iban`, `sov`, `quoteFlow`, `priceDelta`.
- [ ] Vrednosti skrivnosti ne zapisovati v repozitorij, dnevnike, issue-je ali poročila.

## Trajna hramba in obnovitev

- [ ] Za produkcijo nastaviti in preveriti `DATABASE_URL` (priporočena možnost). Trenutna registracija podizvajalca zahteva Postgres.
- [x] `ALLOW_EPHEMERAL_SHARES` ne sme biti razlog za dovoljevanje ponudb brez trajne hrambe; aplikacija mora poslovne zapise v produkciji zavrniti ob manjkajočem ali nedosegljivem backend-u. **Preverjeno s testom** `test/persistence-production.mjs` (teče v `npm run check`): povpraševanja, ponudbe, projekti, naročila in delovni nalogi vrnejo **503** brez centralnega PostgreSQL — tudi ko sta `ALLOW_EPHEMERAL_SHARES=1` in KV nastavljena. `test/varnost.mjs` pokriva še preklic sej in omejevanje prijav (fail-closed).
- [ ] Povpraševanja in druga poslovna oddaja se v produkciji ne smejo potrditi, če ni trajne hrambe ali zapis v trajno hrambo spodleti.
- [ ] Preveriti backup baze in izvesti preizkus obnove; samo uspešen zapis ni dokaz, da je backup obnovljiv.
- [ ] Pred produkcijsko uporabo preveriti politike hrambe, dostop do osebnih podatkov in roke izbrisa.

## Preverjanje po objavi

- [ ] Izvesti celoten tok: konfiguracija → povpraševanje → obdelava v Pisarni → ponudba → podpis → delovni nalog.
- [ ] Preveriti uporabnika Monterja z vsaj enim testnim nalogom in potrditi odsotnost cen v omrežnih odgovorih.
- [x] Preveriti obnašanje ob nedosegljivi bazi in zagotoviti, da uporabnik dobi razumljivo napako, ne lažne potrditve uspeha. **Preverjeno s testom** `test/persistence-production.mjs`: brez centralnega PostgreSQL vrne **503** (ne lažne potrditve) za povpraševanja, ponudbe, projekte, naročila in delovne naloge.
- [ ] Preveriti mobilni prikaz in dostopnost sporočil validacije.

## Omejitve, ki jih je treba upoštevati

- V API-kodi obstaja rezervni pomnilnik procesa za lokalni razvoj; ni trajna hramba in ni primeren za produkcijske zapise.
- KV shramba se uporablja za večino portalnih zapisov kot sekundarna možnost, vendar je trenutno registracija podizvajalca implementirana samo prek Postgresa.
- Pred vsakim posegom v produkcijske Vercel nastavitve je treba pregledati okoljski obseg (Production/Preview/Development); ta dokument sam ne potrjuje, da so spremenljivke nastavljene.

## Kaj od tega lahko preveri agent in kaj mora človek

**Preverjeno s testi v repozitoriju (ne zahteva dostopa do Vercela):** fail-closed ob manjkajoči bazi, `ALLOW_EPHEMERAL_SHARES` ne obide PostgreSQL, monter brez cen na strežniku, `ACCESS_SECRET` obvezen v produkciji, preklic sej in omejevanje prijav.

**Zahteva človeka z dostopom do Vercela (agent tega ne more preveriti):** dejansko nastavljene vrednosti `DATABASE_URL`, `ACCESS_SECRET`, `OFFICE_PASSWORD`, `INSTALLER_PINS` in Google allowlist v produkcijskem obsegu; zaščita veje `main`; preizkus obnove iz backupa; politike hrambe osebnih podatkov; končni smoke test po objavi na živem naslovu z vsemi tremi vlogami.

**Pravilo:** odkljukano je lahko samo tisto, kar dokaže test ali dejanski pregled. Nastavitev v Vercelu se ne odkljuka na podlagi tega, da je koda pripravljena.
