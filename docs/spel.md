# Spelregler, konstanter och dataformat (från prototypen)

## Rörelse (Rapier-fysiken, från 2026-12-19)
- Bräda + åkare 85 kg, buren av fyra svävfjädrar (3,2 Hz, dämpning 0,55). Svävhöjd 0,42 m, skärhöjd för gräs 0,40 m.
- Gravitation 9,81 m/s². Luftmotstånd F = 2,5·v², svävfriktion 0,25/s (dubbelt utan gas).
- Dragkraften är satt så att toppfarten blir 24 m/s (86 km/h) + brädans bonus, och med boost + kantens extra toppfart. I början ca 17 m/s².
- Broms 28 m/s², back 9 m/s² (max 8 m/s). Sidogrepp 5/s ger lite drift. I luften 15 % dragkraft och 60 % styrning.
- Hopp: 5,6 m/s uppåt, topp ca 1,6 m. Man kan hoppa över häckar och staket.
- Under skärgränsen står hindret kvar och brädan studsar (restitution 0,35). Fallande träd krockar inte med brädan förrän 2,2 s efter fällning.
- Prototypens värden: gravitation 24, hopp 8,6 m/s, fart direkt styrd.
- Boost laddas av allt man skär.

## Kanter
| | Rakblad | Laser |
|---|---|---|
| Högt gräs | 9 m/s (32 km/h) | 9 m/s |
| Buskar | 15 m/s | 14 m/s |
| Häckar | 18 m/s | 16 m/s |
| Staket | aldrig | 18 m/s |
| Små träd | 22 m/s | 19,5 m/s |
| Stora träd | 28 m/s (kräver boost) | 23 m/s |
| Boost, extra acceleration | 24 m/s² | 11 m/s² |
| Boost, extra toppfart | +10 m/s | +4 m/s |

Fartförlust per genomskärning: buske 7 %, häck 6 %, staket 8 %, litet träd 14 %, stort träd 22 %. Under tröskeln studsar man. Hus och murar håller alltid. Under 32 km/h bromsar högt gräs.

## Brädor
| Form | Klippbredd (halv) | Halv längd | Toppfart | Sväng |
|---|---|---|---|---|
| Pil | 0,64 | 1,18 | +1 | 1,15 |
| Klassisk | 0,60 | 1,17 | 0 | 1,0 |
| Skiva | 0,84 | 0,98 | −1 | 0,85 |
| Katana | 0,46 | 1,38 | +3 | 0,92 |

Anpassning: form, däckfärg, mönster (ren, rand, flammor, tiger, rutor, kolfiber), färg på klingor och glöd, dräkt.

## Världar
- Genererat kvarter: deterministiskt från ett namn (seedad slump). Gator 10 m breda, kvarter 36, 80 eller 124 m. Ca 370 × 400 m.
- Riktig plats: kompakt JSON byggd från OSM (se nedan), högst ca 1 300 × 1 300 m.

### Kompakt världsformat (v1, v2 = v1 + ter)
Koordinater i meter, x österut, z söderut, origo i områdets mitt, avrundat till 0,1 m.
```json
{
  "v": 1, "name": "Platsens namn", "lat0": 55.70, "lon0": 13.06,
  "b": [minX, maxX, minZ, maxZ],
  "roads": [["r" | "p", bredd, x0, z0, x1, z1, ...]],
  "areas": [["grass" | "wood" | "scrub" | "water" | "pitch" | "paved" | "flower", x0, z0, ...]],
  "bld":   [[höjd, x0, z0, x1, z1, ...]],
  "hedge": [[x0, z0, x1, z1, ...]],
  "fence": [[...]], "wall": [[...]],
  "trees": [x0, z0, x1, z1, ...],
  "rows":  [[...]],
  "ter":   {"s": 5, "x0": minX, "z0": minZ, "nx": 0, "nz": 0, "o": mittens höjd över havet i dm, "h": [höjd i dm relativt mitten, radvis i z]}
}
```

## Banor och tider
```json
// bana
{ "name": "...", "world": "mitt kvarter" | "osm:<världs-id>", "worldLabel": "...",
  "start": {"x": 0, "z": 0, "h": 1.57}, "rings": [{"x": 0, "z": 0}],
  "splits": [2, 5], "segNames": ["...", "...", "..."], "author": "<användar-id>", "created": 0, "len": 2100 }
// tider, ett dokument per person
{ "t": { "<bana-id>": { "rakblad": {"total": 92.4, "shape": "arrow", "at": 0, "segs": [21.3, 30.1, 41.0]},
                        "laser":   { ... } } } }
```
Segment `k` slutar vid ring `splits[k]` (sista segmentet vid sista ringen) och börjar vid föregående gräns eller starten. Bästa segmenttid sparas oberoende av bästa totaltid.
