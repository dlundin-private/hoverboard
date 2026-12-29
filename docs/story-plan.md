# Story game: plan

Decided 2026-12-29: once the riding feels right, a second, story-driven game branches off from Hoverklipp, with a purpose and a goal and a world that is not locked to a fixed grid. The inspiration is the feeling of games like Sword of the Sea (flow, a world that wakes up where you have been). The world, characters, story, look and music are our own, not a copy.

Mechanics come first. Nothing below starts before gate 0 is passed.

## Gate 0: the mechanics
Daniel decides, by riding. Checklist:
- [ ] Pumping: pressing down and letting go feels natural on keyboard and phone, and you feel the speed it gives.
- [ ] Landings: you can tell before touching down whether it will be soft.
- [ ] Camera: calm at 90 km/h, no jerks at crests, on ramps or beside houses.
- [ ] Jump on release: no one feels the jump comes late.
- [ ] Kick-off, carving and tricks look and feel right.
- [ ] No unfair falls in 30 minutes of riding on Åreskutan, Kläppen and Berguvsgatan.
- [ ] 60 fps on Daniel's phone (`?perf=1`).

## What it is (proposal, to decide together)
- **Theme (decided 2026-12-29): biodiversity.** The land is a monoculture of grass and riding brings variety back. First playable version: `biodiversity.md`.
- **Purpose:** the grass is the core, so let it be the story: a silent, overgrown or withered land where riding with flow brings life back. Flow already leaves flowers, seeds and butterflies; in the story game that change is permanent and is the progress.
- **Structure:** a journey through 4-6 regions, 2-3 hours, told through the world rather than text. Each region has one new thing to do with the board, one larger place to wake, and an open way on.
- **Goal you can see:** a landmark on the horizon from the first minute.
- **No failure screens, no timer.** Hoverklipp keeps the times and leaderboards.

## The technical core: a world without a fixed size
Today one map is built at once with a set size, and these parts depend on it:

| Part | Today | Needed |
|---|---|---|
| Terrain mesh and `hAt` | one height array for the map | chunks around the player, coarser further out, seams hidden |
| Physics ground | one Rapier heightfield | one heightfield per near chunk, ready before the board gets there |
| Grass (`grassfield.js`) | one mask texture for the map (0.5 m cells) | a mask window that scrolls with the player (wraps around), changes saved per chunk |
| Obstacles | one list, colliders already made only near the board | lists per chunk |
| Coordinates | origin in the middle of the map | origin moves with the player (floats lose precision after some km) |
| Map edge | spring at the border | none; the landscape itself leads the way |
| Saving | track times | which places are awake, the player's position |

Already independent of map size: the blades (generated around the camera), the wake, life in the wake, music, rider, board physics, collider activation.

**Approach:** a `World` interface that the rest of the game talks to (`heightAt`, `normalAt`, `grass`, `obstaclesNear`, `update(position)`). Hoverklipp's fixed map becomes one implementation, the streamed world another, so both games share the same board, rider, grass and sound.

**Terrain for riding:** drawn by hand in large strokes (valleys, ridges, a line through) and filled in by generation, with rolling hills whose lengths suit pumping: 60-200 m from crest to crest works best in the measurements.

## Steps
1. **Split `game.js`** into shared modules and introduce the `World` interface. No visible change; Hoverklipp keeps passing its tests.
2. **Streaming prototype:** endless generated hills with grass, nothing else. Test: ride 10 km in a straight line at 120 km/h without a hitch over 25 ms, memory flat, same feel as today.
3. **Decide where it lives:** own repo sharing the modules, or a second entry in this one.
4. **One region, start to finish** (10-15 minutes): one landmark, one place to wake, its music. Play it with the family before building more.
5. **The rest**, region by region.

Step 2 is the risky one and comes before any story work.

## Open questions for Daniel
- Own repo and name, or a mode in Hoverklipp?
- Who is the rider, and why do they ride?
- Phone first or desktop first? It decides how far you can see.
