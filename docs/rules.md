# Game rules, constants and data formats

## Movement (Rapier physics, since 2026-12-19)
- Board + rider weigh 85 kg, carried by four stiff hover springs (5.5 Hz, damping ratio 1.05). Standing still the board sinks to 0.16 m ready to step onto; it rises to the riding height 0.42 m by about 20 km/h. The springs' rays start 0.6 m above the board and the front ones look ahead with speed, so the board rides up ramps.
- Gravity 9.81 m/s². Air drag F = 0.45·v² (a rider's ½·ρ·CdA), hover friction 0.04/s. Without throttle the board glides: from 87 km/h it drops to about 50 km/h in 4 s.
- If the board lies on its side, or is stuck against an obstacle while you throttle, it is put back on the last safe spot after about a second.
- Below 1.2 m/s the board does not pull: the rider runs with it and jumps on (see "Getting going"). Above that the motor works: acceleration 17 m/s² from rest, fading linearly to zero at top speed 24 m/s (86 km/h) + the board's bonus. Uphill the motor carries 70 % of the slope's pull while throttling.
- Boost: extra acceleration and top speed per edge (table below), charged by everything you cut.
- Brake 28 m/s², reverse 9 m/s² (max 8 m/s). Side grip 5/s gives a little drift.
- Turning is limited by carve grip: yaw rate ≤ 17 m/s² / speed (× the board's turn factor, max 2.6 rad/s). At 25 m/s a 90° turn takes about 2.3 s; a jump lets you spin the board freely (3.2 rad/s) while the velocity keeps its direction.
- The board and rider lean into turns by tan φ = v·ω / g. Bumps do not tilt the board.
- Jump: 5.6 m/s upward, peak about 1.6 m. You can jump over hedges and fences.
- Cutting is decided by contact: when the board touches a cuttable obstacle fast enough, the obstacle is removed and the pre-impact speed is restored minus the cut loss. Too slow and Rapier bounces you off (hedges and bushes are soft: no restitution). Falling trees do not collide with the board until 2.2 s after being felled.
- Prototype values (for reference): gravity 24, jump 8.6 m/s, speed controlled directly.

## Grass
- The grass lives in a mask over the whole world (0.5 m cells: height, cut direction, burnt). Blades are generated on the GPU around the camera in two layers; the ground beyond is tinted from the same mask.
- Cutting leaves a 7 cm lawn, shaded in stripes by the direction it was cut. The edges cut whatever they pass fast enough, also when skimming in the air. Slow riding through tall grass drags the board, in proportion to how much of it is in the grass (about 0.7/s at most), so you can always reach cutting speed.

## Tricks
- In the air A/D spin the board; after releasing the throttle once, W does a front flip and S a back flip.
- Spins count in 180s, flips in full turns. A clean landing (upright, riding along the board, or backwards after an odd number of 180s = switch) gives points (180 per half spin, 500 per flip, plus airtime) and boost. A crooked landing costs 40 % of your speed.

## Bails
- You fall off (Tony Hawk style) only on really bad landings (board over about 60° off or upside down), half-finished flips (more than about 100° short), or crashes into something solid with a speed change over 9 m/s. The rider tumbles with the momentum, the board slides on, and after 2.3 s you are back on the last safe spot. A bail costs 30 % boost.
- Landing a bit crooked only costs 40 % of your speed.

## Edges
| | Rakblad | Laser |
|---|---|---|
| Tall grass | 9 m/s (32 km/h) | 9 m/s |
| Bushes | 15 m/s | 14 m/s |
| Hedges | 18 m/s | 16 m/s |
| Fences | never | 18 m/s |
| Small trees | 22 m/s | 19.5 m/s |
| Big trees | 28 m/s (needs boost) | 23 m/s |
| Boost, extra acceleration | 24 m/s² | 11 m/s² |
| Boost, extra top speed | +10 m/s | +4 m/s |

Speed lost per cut: bush 7 %, hedge 6 %, fence 8 %, small tree 14 %, big tree 22 %. Below the threshold you bounce. Houses and walls always hold. Below 32 km/h tall grass slows you down.

## Boards
| Shape | Cutting half-width | Half length | Top speed | Turn |
|---|---|---|---|---|
| Arrow (Pil) | 0.64 | 1.18 | +1 | 1.15 |
| Classic (Klassisk) | 0.60 | 1.17 | 0 | 1.0 |
| Disc (Skiva) | 0.84 | 0.98 | −1 | 0.85 |
| Katana | 0.46 | 1.38 | +3 | 0.92 |

Customisation: shape, deck colour, pattern (plain, stripe, flames, tiger, checks, carbon), blade and glow colour, suit.

## Climate, forests and seasons
- Climate zone from latitude, known dry regions and land cover: desert, dry (Mediterranean-type), tropic, temperate, north (55°+), arctic (66°+). It sets the ground colour, tree species, house styles and grass colour (straw in dry places).
- Tree line from latitude (about 900 m at 60°, 2100 m at 45°); above it fell, then rock, then snow.
- Forests: about one tree per 28 m² of OSM forest, species by zone and leaf_type, up to 12 000 trees per place; no tall grass under the canopy. Open land far from houses and car roads becomes woodland in forest climates (north, arctic, tropic, temperate mountains above 700 m).
- Water: multipolygon rings are joined from their parts, inner rings (islands) are land, and areas reaching far outside the place (big lakes, forests) are clipped to it. The sea comes only from coastlines: flood-filled from them (water on the right-hand side) inside the fetched area and flattened to sea level. Without a coastline nothing is sea, so places below sea level (Death Valley) stay land.
- Elevation north of 60° comes from ArcticDEM, a surface model that counts forest canopy as ground; a grey-scale opening over about 150 m removes those bumps.
- Dense cities (buildings cover over 22 % of the area) get paved ground, no wild grass fields or woodland, and no villa-style houses; buildings may be up to 420 m tall. East Asian town houses get dark tiled roofs.
- Iceland and the Faroes have no wild forest, mossy ground and black sand; mapped sand counts as desert only south of 45°.
- City walls (barrier=city_wall) are 9 m high and 2.4 m thick.
- In winter, broadleaf trees and birches in temperate and northern zones are bare (own species meshes). Places with snow get a clearly blue sky and haze so white mountains stand out.
- Map edge: no invisible wall. A shimmering curtain shows the edge as you get close, and past it a soft spring pushes the board back in. Hard walls stand 70 m further out as a last resort. If the board ends up under the ground or more than 60 m outside the map, it is put back on the last safe spot (logged in the console).
- Winter (December-March in the north, June-September in the south, or chosen in the menu): snow above a snow line from latitude (everywhere north of 64°, above about 900 m at 45-55°). Snow hides the grass, whitens trees and roofs, and the board throws powder.

## Labels
- Street names are painted discreetly on the road (in a lane, every 90 m); house numbers sit on a plaque beside the door. Real places take them from OpenStreetMap (named highways, addr:housenumber on buildings and address nodes); places fetched before 2026-12-19 have none until fetched again. The generated block gets Swedish street names and numbers along each street (odd on one side, even on the other).

## Worlds
- Generated block: deterministic from a name (seeded random). Streets 10 m wide, blocks 36, 80 or 124 m. About 370 × 400 m.
- Playground (Lekplats): 900 × 900 m of dense tall grass with two-way ramps (hills, spines, tables, waves) along a 160 m ring.
- Real place: compact JSON built from OSM (below), at most about 1,300 × 1,300 m, with terrain. Gardens, plot boundaries, hedges, fences and extra grass are generated at build time from the seed, not stored.

### Compact world format (v1; v2 = v1 + ter)
Coordinates in metres, x east, z south, origin at the centre of the area, rounded to 0.1 m.
```json
{
  "v": 2, "name": "Place name", "lat0": 55.70, "lon0": 13.06,
  "b": [minX, maxX, minZ, maxZ],
  "roads": [[class, width, x0, z0, x1, z1, ...]],
  "areas": [["grass" | "wood" | "scrub" | "water" | "pitch" | "paved" | "flower", x0, z0, ...]],
  "bld":   [[height, x0, z0, x1, z1, ...]],
  "hedge": [[x0, z0, x1, z1, ...]],
  "fence": [[...]], "wall": [[...]],
  "trees": [x0, z0, x1, z1, ...],
  "rows":  [[...]],
  "ter":   {"s": 5, "x0": minX, "z0": minZ, "nx": 0, "nz": 0, "o": centre height above sea level in dm, "h": [height in dm relative to the centre, row by row in z]}
}
```
Road classes: `"r"` road, `"rb"` / `"rl"` / `"rr"` road with sidewalks on both / left / right side, `"s"` separately mapped sidewalk (`footway=sidewalk`), `"p"` path.

## Tracks and times
```json
// track
{ "name": "...", "world": "mitt kvarter" | "lekplats" | "osm:<world-id>", "worldLabel": "...",
  "start": {"x": 0, "z": 0, "h": 1.57}, "rings": [{"x": 0, "z": 0}],
  "splits": [2, 5], "segNames": ["...", "...", "..."], "author": "<user-id>", "created": 0, "len": 2100 }
// times, one document per person
{ "t": { "<track-id>": { "rakblad": {"total": 92.4, "shape": "arrow", "at": 0, "segs": [21.3, 30.1, 41.0]},
                         "laser":   { ... } } } }
```
Segment `k` ends at ring `splits[k]` (the last segment at the last ring) and starts at the previous boundary or the start. The best segment time is kept independently of the best total time.

## Sound and rider balance
- Sound is recorded CC0 audio (Kenney packs and Freesound, list in public/sfx/CREDITS.txt) played with howler.js (audio/sfx.js). Loops follow the ride, Tron style: a clean buzzing synth core rendered with ffmpeg (detuned saws and a sub-octave, low-passed, flanger; whole cycles so it loops seamlessly) glides up in pitch with speed (rate 0.62-1.8), with a deep electric rumble under it and a thin digital shimmer on top, wind with the square of the speed, a laser hum when the laser edge is chosen. One-shots get +-6 % random pitch: grass cuts as six swish-and-chop mixes with a light bit-crush, bush rustles, stick snaps and wood hits for trees (a falling-tree crash for big ones), planks for fences, thumps for landings, a punch and a body fall for bails, Kenney interface chimes for rings, countdown and the finish. Files are AAC .m4a (iOS Safari plays them), loudness-normalised, loops cross-faded to be seamless, and precached for offline play.
- The rider balances by physics: the feet push with m(a - g), so the centre of mass leans along that line. The board's real acceleration plus gravity, in the board's frame, sets how far the hips and upper body move toward the nose or tail; the controls add a little anticipation. Arms spread when the weight or the lean changes fast.
- Hover rays look through hedges, bushes and fences the board can cut at its current speed, so the board sinks into them and slices them instead of floating on top.
- Bails use a Rapier ragdoll: 12 capsule bodies (pelvis, belly, chest, head, upper and lower arms and legs) joined with ball joints and limited hinges for elbows and knees. It flies off with the board's momentum, collides with the world but not with itself or the board, and the bones copy the bodies every frame. The bail ends once the body has come to rest (at least 2.2 s, at most 4 s).

## Look
| | Computer | Phone |
|---|---|---|
| Noise (hills, grass height, colour, gusts, clouds) | yes | yes |
| Roughness maps on ground, roads, walls, roofs, leaves | yes, mirror the sky | yes, sun only; board and helmet mirror the sky |
| Ambient occlusion | baked + screen space (N8AO) | baked |
| HDR sky with moving clouds | yes | yes |
| Soft shadows, wider further from what casts them | 16 + 4 samples | 5 + 3 samples |
| Reflection in the lake | planar: the scene drawn once more, half size | each water pixel follows its mirrored ray over a height map of the hills, then the sky; no second drawing (it cost up to half the frame rate), so trees and the rider are not mirrored |
| Light through leaves, petals and blades | yes | yes |
| Particles in the air, spray on water | 600 | 150 |
| Light in the air | haze toward the sun + light shafts | haze toward the sun |
| Motion blur (from about 30 km/h, off with reduced motion) | yes | no |
| Colour grade (inside the tone mapping) | yes | yes |

Phones have no post-processing: switching it on froze iOS for seconds.

## Performance
- Every build is tested against `perf-budget.json` (`npm run test:perf`, Playwright; CI runs it before publishing and stops on a breach). The test builds three saved places (`tests/fixtures`: Berguvsgatan, Kläppen, Gamla stan) with fixed settings, counts draw calls and triangles from two fixed views, counts shadow casters and colliders, times 480 fixed physics steps on autopilot, and records the longest main-thread block while building. `tests/perf-baseline.json` is the state before optimising (2026-12-19).
- Counts are exact and get about 10 % headroom; times depend on the machine (CI renders in software) and get about 3x. Lower a limit when an optimisation lands; raise one only on purpose and say why in the commit.
- On a real GPU, `HK_RIDE_SEC=8 npm run test:perf` also rides 8 s in real time and records frame, physics and render times. In the game, `?perf=1` shows the same numbers on screen (also on a phone).
- Level of detail: trees, bushes, hedges and fences have full shape and cast shadows only within 85 m of the shadow box centre (around the player, 22 m ahead); further out they are a few triangles without shadow. The near set is refreshed after 6 m of movement or when something is cut.
- The terrain is drawn as 8×8 tiles so those outside the view are skipped; the view distance ahead is unchanged (fog at 360 m, about 14 s ahead at 90 km/h).
- Building a world yields to the browser between stages (the frame loop pauses) and compiles shaders in the background, so the page never locks up for long. Polygons are filled row by row, not cell by cell.
- Searches, OSM data, elevation tiles and shared worlds are cached in IndexedDB (30 days, a year, for good; 120 MB cap).
- Physics: obstacles get a Rapier collider only within 70 m of the board (released beyond 95 m, refreshed every 8 m, and at once when the board is placed). Cut obstacles never come back until the world restarts. Berguvsgatan: 17 902 colliders -> about 600, physics step 3.4 ms -> 0.23 ms.
- Bails from knocks: losing more than 11 m/s of speed in one step throws you off; knocks against soft things only (hedges, bushes) count a third. Hover rays look through cuttable vegetation only with a 12 % margin over the cutting speed, so a borderline cut does not leave the board stuck inside a hedge.
- The rider is one SkinnedMesh: each body part is rigidly bound to the group it hangs in (the groups are the bones), one draw call per material (five) for the picture and the shadow, instead of about 30 each. Animation, IK and ragdoll move the groups as before.
- GPU time per frame is measured with stats-gl (WebGL timer queries) in the overlay and the realtime ride; it is null where the browser lacks timer queries (Safari/iOS without a feature flag, CI in software), so it is reported but not budgeted.
- Post-processing (render/post.js): N8AO ambient occlusion (radius 3 m, intensity 5, half resolution) and SMAA, with ACES tone mapping in the effect pass. On at start on desktops; on phones only when the adaptive quality has room (it is the first thing turned off and the last turned on, at most one switch per 8 s). The benchmark measures without it.
- Chase camera: a ray from the rider's head to the camera is tested against the houses (BVH, three-mesh-bvh); a house in between pulls the camera in front of it. The camera also stays 0.6 m above the ground.
- Tuning: ?tune=1 opens a lil-gui panel with the board's feel (springs, hover height, acceleration, brake, uphill help, drag, glide friction, kick speed, carve force, grip, jump) and the bail limits. Values are kept in that browser; "Kopiera värdena" copies them as JSON.
- The rider's body is the CC0 Universal Base Characters male by Quaternius (public/models/rider.gltf, no textures, suit material from the garage, helmet and visor on the head bone). The game's own skeleton still does the animation, IK and ragdoll; after loading, each model bone is turned to point like its game bone and keeps that rotation offset, and the pelvis follows the hips. The box rider stays as the invisible skeleton (and shows until the model has loaded).
- One sun: `SUN_DIR` in `src/game.js` is the only direction for the disc in the sky, the light, the shadows and the glow through grass. The shadow map covers 80 x 80 m and moves in whole texels as seen from the sun, fades out at its edge, and the adaptive quality lowers its resolution but never switches shadows off.
- Phones (coarse pointer): pixel ratio starts at 1.5 (at most 2, at least 1.1) with hardware antialiasing, full-detail and shadow radius 60 m, shadow map 1024 (1536 when there is room), grass quality at most 1, no post-processing (switching it on compiles shaders, a freeze of seconds on iOS). Quality that was raised and followed by a lower frame rate within 15 s is taken back, and the next raise waits three times as long, so it does not seesaw. No shader may be compiled during a ride: everything is compiled at the start. If the WebGL context is lost (iOS under memory pressure) the game says so and reloads. While a map is built the picture pauses and a message says so.
- Throttle while gliding backwards pushes forward (60 % of the brake force, plus uphill help when facing uphill); the run starts from the forward speed, so it also works after a backward glide.
- Speed kept after each cut: bush 0.97, hedge piece 0.985, fence 0.96, small tree 0.94, big tree 0.89 (was 0.93/0.94/0.92/0.86/0.78); the loss can be scaled in the tuning panel (Klippning, fartförlust).

## Generated tracks
- Generated tracks (quick race and the three automatic tracks per area) follow the streets like a GPS route (world/routes.js): the OSM roads and paths form a graph; each leg picks a destination 120-320 m ahead (no U-turns, relaxing step by step if nothing fits) and takes the shortest way (A*), with used roads costing 6x so the route does not double back; detours over 1.9x the straight line are skipped; the best of up to 8 attempts by length is kept.
- Wilderness legs: a 10 m terrain grid (houses, walls, water and grades over 0.75 blocked; dense forest costs up to 1.8x, roads 0.8x, steep slopes more). Where the streets are thin (under 0.006 m of road per m²: 60 % of legs; under 0.012: 30 %) legs go across country on purpose; elsewhere only when a road leg finds nothing.
- Rings: wherever the route leaves the straight line from the previous ring (5 m on roads, 14 m in the wild) and every 75 m on straights (110 m in the wild), never closer than 12 m. In the wild the rider can take the road round or cut through the trees.

## Run checks (shared times)
- At "KÖR!" the game asks the database for a start ticket (start_run). A run is saved only with an unused ticket of the same player and track; a trigger checks that the claimed time matches the database clock between ticket and save (at most 4 s shorter or 2 s longer, for network delay), that it is no faster than 45 m/s along the track, and that the segment times add up. At most 30 tickets a minute per player. Without a ticket (no connection at the start) the time is kept on the device only.
- Race time is real time (wall clock), so a low frame rate gives no advantage.
- SQL: supabase/2026-12-25-run-checks.sql (also appended to schema.sql).
- All sound goes through a gentle high shelf (-6 dB above about 5 kHz), a low-pass at 11 kHz and a soft compressor (threshold -20 dB, ratio 3) so nothing is harsh on the ears.
- The blade grid is split into tiles of 10 x 10 blades; only tiles in view are drawn, nearest first, and blades are indexed so no corner is computed twice. On a portrait phone that is about 150,000 triangles instead of 940,000.
- On the grass field cuts have soft edges: the mask holds the distance to the edge of a cut, so a strip is as straight as the board although a cell is 0.5 m. The laser leaves no burn marks there.
- Grass is drawn in three layers that follow the camera: near (to about 22 m, four-segment blades), mid (to about 62 m) and far (to about 110-140 m by quality, one triangle per blade, thinning out at the end). The layers overlap and change place blade by blade, always at full height; shrinking a whole layer at its edge left a dip that followed the player like a wave. Blades vary by clumps (about 4 m), tufts (about 1 m) and low patches, lean together in tufts, come in blue-green, yellow-green and olive fields with dry tips here and there, and about 6 % are tall seed stalks with golden heads. The tallest grass is capped at about 2 m so it never forms a wall at camera height. The ground under grass carries the same kind of patchy colour.
- Fog while riding: desktops 150-560 m, phones 90-360 m.
- Bushes are sensors: below cutting speed the board ploughs through them and slows down (about 2.2/s exponential drag), at cutting speed it cuts them. They never throw you off.
- Hitting a ramp counts only the speed really lost, not the change of direction, so riding into a ramp lifts you instead of counting as a knock.
- Flips: 7.5 rad/s with input; a flip under way keeps turning at least 5 rad/s when released until the board is nearly upright. The tipped-over check only counts near the ground, and an upside-down board never reads as landed. A landing throws you off only if the board is more than about 78° off upright.

## Flow (2026-12-29)
- Jump button (Space, or Hopp on touch): hold to press down, let go to jump. A quick tap is a plain jump; holding for 0.6 s gives up to 30 % more.
- Pumping: while pressing on the ground, slopes pull harder: 1.5 x gravity along the slope downhill (fading out from 34 to 42 m/s), 2.5 times that against you uphill. Measured over regular waves (2-10 m high, 60-200 m long) with full throttle: right timing gives 11-14 % higher average speed, holding all the time loses, wrong timing loses most. In the air, pressing dives (9 m/s² extra).
- Speed above the motor's top is kept longer: the motor still holds against part of the air drag, down to nothing 14 m/s above its top speed.
- Landings: softness = 1 - (speed straight into the ground / fall speed). After at least 0.35 s in the air and a fall over 2.5 m/s, softness over 0.4 gives up to 3.5 m/s back, a ring that runs out through the grass and flow. Flat ground gives nothing.
- Flow (0-1) grows with pumping, soft landings, tricks, rings and mowing, fades by 0.045 a second (0.3 below 5 m/s), drops with knocks and hard landings and is lost in a bail. It never changes the physics; it drives the music, the life in the wake and 3° of field of view.
- Camera (third person): distance, height and look direction ease after speed, slope, air time and pressing. It rolls 10 % of the lean, not when the system asks for reduced motion.
- Grass: the board's wake bends the grass in a V behind it (two uniforms, no texture writes). With flow over 0.25, mowing leaves patches of flowers (at most 900, 360 on phones; the oldest are reused), drifting seeds and now and then a butterfly (world/life.js). No flowers on snow or in dry places. The backs of blades are lit like the fronts; before, they turned black.
- Music (audio/music.js) is our own, synthesised in the browser: pad always, bass with speed, arpeggio with flow over 0.15, beat with flow over 0.45; in the air it darkens to the pad. The sound button steps through sound and music, sound only, silent.
- Times: runs before TIMES_SINCE (net/config.js) are not shown or compared, and local times use new keys (hk-best2, hk-runs2), because the physics changed. Nothing was deleted.
- In the air: a short hop over a bump still counts as riding. The nose follows the direction of travel, the board turns to lie flat on the slope it is coming down on (looked up 0.25 s ahead, level when high up), and it is pulled a little toward the ground (9 m/s² below 0.9 m). Trick air starts with a jump or above 2.2 m: only there can you flip, and spin with 3.2 rad/s. Without a jump a spin also needs a fresh turn of the stick, so a held carve never spins you off a crest. Measured on bumpy 30 % slopes while turning: median 86° off the direction of travel in the air before, 1° after.
- The hover height changes at a steady pace (up 0.35 m/s, down 1.2 m/s). A sudden step from the low standing height to riding height used to throw the board about a metre into the air right after the start.
- Flips turn around one level axis across the way the board pointed when the flip began (steering turns that axis for combined tricks), so a take-off from a side slope or a carve no longer tips the flip sideways. While the board is upside down its heading counts as neither a turn (the rider's shoulders stay straight) nor a camera direction (in the air the camera looks along the flight).
- Boost: once empty it stays off until you let go and have 15 %, or keep holding until it is half full (the bar is dim meanwhile). Its strength fades in over 0.25 s and out over 0.7 s, and motor, field of view, speed lines and sound follow the same curve. Before, holding an empty boost switched it on and off about 7 times a second.
- Cutting reach: while riding, the edges reach down into any grass from 0.12 m, whatever the slope, so low fell grass and climbs are cut too. In a real jump only grass that reaches up to the board is cut.
- Camera: the field of view glides to its target (critically damped, at most 9 degrees a second; boost adds 4 degrees, flow nothing). The camera and its look target share one smoothed height, so bumps move the board in the picture instead of the picture. Only real jumps (above 1.6 m) move the camera out.

## Getting going (2026-12-29)

Skimboard style, in `src/board/mount.js` (sequence), `rider.js`/`riderModel.js` (poses) and `poseMount` in `game.js` (board and rider placement). It replaces the kick-off.

- hold: standing still (0.5 s below 0.6 m/s without input, at the start, and after a crash) the rider is on foot with the board on edge at the right hip. The board does not slide away, also on slopes.
- run: throttle makes the rider run up to 5 m/s in about 0.8 s, the same uphill and with a light touch on the stick. Running does not need the motor.
- drop (0.3 s): the board shoots forward out of the hand, swings down flat and skims ahead. The hum and the laser start here.
- leap (0.36 s): the rider jumps, turns a quarter to the sideways stance and lands on the deck; then the motor takes over. The whole start takes about 1.4 s, like the kick-off did.
- Reverse, jump or pressing down while standing also jumps on. Letting go of the throttle early stops the run; late, it completes the jump.
- The physics body is the board all along; the run only pushes it, and what you see in the hand is placed from the sequence (at 84 % size in the hand).
- The run follows the Sprint_Loop clip of Quaternius' Universal Animation Library (CC0): the file holds the right leg, the left is its mirror image half a cycle later, and the body is set down on its lowest foot.
