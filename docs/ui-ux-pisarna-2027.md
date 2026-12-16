# Roksal Pisarna – UI/UX reference 2027

Datum pregleda: 16. 12. 2026

## Najbolj podobni programi

| Program | Zakaj je podoben | Ključne funkcije za Pisarno |
| --- | --- | --- |
| [FenceTracer](https://fencetracer.com/) | Ograje in terase: risanje, ponudba, posadka, delovni nalog in račun v enem zapisu | Studio + Worker, en zapis od ponudbe do računa, čakajoči računi |
| [MotionOps](https://www.motionops.com/blog/best-fence-company-software) | Ograje in terase z več dnevi montaže | Cenik z maržami, arabe, spremembe naročila, več ekip |
| [FieldFuze](https://www.contractorsoftwarehub.com/best-deck-fence-software-2026) | Ograje in terase: ponudbe po postavkah, razpored, material, slike, računi | Sledenje materialu, razporejanje ekip, fotografije |
| [Fence Cloud](https://fence.cloud/pricing) | Samo ocenjevanje ograj s katalogi dobaviteljev | Hitre ponudbe iz kataloga |
| [ArcSite](https://arcsite.com/industries/fencing) | Risanje in merjenje na terenu s telefonom | Merjenje na terenu, ponudba pred odhodom s parcele |
| [Jobber](https://www.getjobber.com/industries/fence-software) | Cel tok: povpraševanje, ponudba, razpored, račun, plačilo | Sledenje ponudbam, samodejni opomniki, odobritev ponudbe s strani stranke, AI pomočnik |
| [Buildertrend](https://www.buildertrend.com/) | Večtedenske gradnje in montaže | Dnevnik gradnje, spremembe naročila, portal za stranko |

## Primerjava s Pisarno

| Funkcija | FenceTracer / MotionOps / Jobber | Roksal Pisarna danes | Stanje po popravku 2027 |
| --- | --- | --- | --- |
| En zapis od povpraševanja do naročila | Da | Da | Da |
| Ponudba in e-podpis | Da | Da (UPN QR, Stripe, Google preverjen podpis) | Da |
| Razpored in delovni nalog za monterja | Da | Da (povezava `#nalog=...`) | Da |
| Cenik in marže | Da | Delno (cene profilov) | Ostaja za naslednjo fazo |
| Sledenje ponudbam | Da | Da (Poslano → Ogledano → Podpisano → Araba plačana) | Da |
| Iskanje po pogledih | Da | Da | Da, bolj natančno |
| Seznam brez skrivanja | Da | Ne (samo prvih 10) | Popravljeno: gumb »Prikaži vse (N)« |
| Temna tema brez napak | Da | Ne (faze naročila bele) | Popravljeno |
| Lepljiva navigacija pod topbarom | Da | Ne (skrita pod topbarom) | Popravljeno |
| Tabele z drsenjem brez loma stolpcev | Da | Ne (`display:block`) | Popravljeno (ovitek `.office-table-scroll`) |
| Aktivni filter je jasno viden | Da | Ne (samo obroba) | Popravljeno (polno modro ozadje) |
| Meni »Več dejanj« se zapre po kliku | Da | Ne | Popravljeno |
| Iskalnik skrije podrobnosti | Da | Ne | Popravljeno |
| Prazen prostor na telefonu | Ne | Da (`min-height:640px`) | Popravljeno |
| Hover ni enak aktivnemu elementu | Da | Ne | Popravljeno |

## Kaj je izboljšano za 2027

1. **Temna tema** – faze naročila in številke faz imajo zdaj temne barve, berljivost je enaka svetli temi.
2. **Lepljiva stranska vrstica in podrobnosti povpraševanja** – ostaneta pod topbarom in zavihki, ne skrijeta se.
3. **Seznami povpraševanj in delovnih nalogov** – dodan gumb »Prikaži vse (N)« in »Prikaži manj«. Uporabnik vidi vse zapise.
4. **Aktivni filter** – polno modro ozadje in belo besedilo.
5. **Meni »Več dejanj«** – se zapre po kliku na dejanje.
6. **Iskalnik** – skrije tudi podrobnosti izbranega povpraševanja, če ne ustrezajo iskanju.
7. **Tabele** – drsijo znotraj svojega okvira, stolpci pa ostanejo poravnani tudi na namizju.
8. **Telefon** – ni več praznega prostora pod kratko vsebino.
9. **Hover in fokus** – hover ni več podoben aktivnemu elementu; gumbi v stranski vrstici imajo vidno obrobo fokusa.
10. **Vrstica povpraševanja** – se prelomi na ozkih zaslonih, gumbi se ne stisnejo.

## Viri

- MotionOps, *Best Fence Company Software in 2026*: https://www.motionops.com/blog/best-fence-company-software
- ContractorSoftwareHub, *Best Deck and Fence Software for Contractors in 2026*: https://www.contractorsoftwarehub.com/best-deck-fence-software-2026
- FenceTracer: https://fencetracer.com/
- Fence Cloud (cene): https://fence.cloud/pricing
- ArcSite (ograje): https://arcsite.com/industries/fencing
- Jobber (ograje): https://www.getjobber.com/industries/fence-software
- Cysoro, *10 Best Apps for Contractors in 2026*: https://www.cysoro.com/blog/best-app-for-contractors
- Means & Methods Lab, *Buildertrend vs Jobber*: https://meansandmethodslab.com/compare/buildertrend-vs-jobber
