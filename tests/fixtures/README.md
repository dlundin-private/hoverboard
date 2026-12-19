# Benchmark places

Saved world data for the performance test (`tests/perf.spec.ts`), so it runs without network:

- `berguvsgatan.json`: Berguvsgatan, Lomma (suburb: many hedges, fences and gardens)
- `klappen.json`: Kläppen, Sälen (ski resort: dense forest, about 12 000 trees, terrain)
- `gamla-stan.json`: Gamla stan, Stockholm (old town: dense buildings, water)

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).
Elevation from the Terrarium tiles on AWS (Mapzen, see the game's credits).

To refresh one, run the dev server and in the browser console:
`await __hkTour('Berguvsgatan, Lomma'); await fetch('/__fixture/berguvsgatan', {method: 'POST', body: JSON.stringify(__lastD)})`
