# Pritrditvene datoteke (fixtures) — tuji DXF

## Zakaj te datoteke obstajajo

Roksalov test izvoza (`test/izvoz.mjs`, razdelek 8b) do zdaj DXF preverja **samo sam s seboj**:
`exportDXF()` → `parseDXF()` → primerjava. Tak test ne more pasti, tudi če datoteke ne odpre
noben drug program na svetu — ker Roksalov bralec bere natanko to, kar Roksalov pisalec napiše.

Te datoteke so **zapisane z zunanjim orodjem**, ki ni Roksal. Roksalov bralec jih ni nikoli
videl nastajati, zato so neodvisen dokaz.

## Datoteke

| Datoteka | Vsebina | Kaj preverja |
|---|---|---|
| `tuj-dxf.dxf` | R2010, ena zaprta `LWPOLYLINE` 5000 × 1200 mm, brez definicij blokov | bralec prebere pravi DXF s `HEADER`/`TABLES`/`ENTITIES` |
| `tuj-dxf-z-bloki.dxf` | isto + `BLOCKS` z definicijami (`_ARCHTICK`, `_CLOSEDFILLED`, `_CLOSEDBLANK`) | bralec **ne** prebere vsebine `BLOCKS` (definicije niso risba) |

Končni rezultat, ki ga test pričakuje: **natanko ena polilinija s ploščino 6.000.000 mm²**.

## Kako sta bili ustvarjeni

Orodje: **ezdxf 1.4.5** (MIT licenca, https://github.com/mozman/ezdxf), Python 3.11.

```python
import ezdxf

# tuj-dxf.dxf — brez definicij blokov
doc = ezdxf.new('R2010', setup=False)
doc.modelspace().add_lwpolyline([(0, 0), (5000, 0), (5000, 1200), (0, 1200)], close=True)
doc.saveas('tuj-dxf.dxf')

# tuj-dxf-z-bloki.dxf — z definicijami blokov
doc = ezdxf.new('R2010', setup=True)
doc.modelspace().add_lwpolyline([(0, 0), (5000, 0), (5000, 1200), (0, 1200)], close=True)
doc.saveas('tuj-dxf-z-bloki.dxf')
```

## Konvencija osi Y

DXF ima **Y navzgor**, Roksal interno **Y navzdol** (konvencija SVG). Zato `parseDXF`
ravnino obrne: `y = -y`. Test zato preveri:

- širina (X) = 5000 mm nespremenjena,
- višina = `max(-y) - min(-y)` = 1200 mm,
- ploščina = 5000 × 1200 = 6.000.000 mm² (predznak je odvisen od orientacije, zato `Math.abs`).

## Zakaj se ne generirata v testu

Ker bi to zahtevalo `ezdxf` kot odvisnost. Roksal je lastniški produkt in v `package.json`
ne sme dobiti Python orodja za testiranje. Datoteki sta zato **zamrznjeni pritrditveni
datoteki** — kar je tudi pravilneje: če se `ezdxf` kdaj spremeni, se test ne sme spremeniti.

## Če ju je treba obnoviti

Poženi zgornji Python odlomek z `ezdxf==1.4.5`. Datoteki nista veliki (~15 kB oz. ~35 kB) in
sta berljivi z navadnim urejevalnikom besedila (ASCII DXF).
