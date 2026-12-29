# Roadmap

## Done
- **Project and build:** Vite, three.js r187 and Rapier from npm, the prototype moved in. Published to GitHub Pages on every push to `main`.
- **Physics:** Rapier board on hover springs, real drag and gliding, kick start, carve-limited turning, free spin in the air, cutting by contact, loose bodies for felled trees and cut pieces.
- **Real places:** search (Nominatim), fetch via Overpass with mirrors and retries, terrain from AWS Terrarium tiles, sidewalks from OSM tags, generated gardens (plots, hedges, fences, bushes, trees, tall grass).
- **Look:** colour management and tone mapping, sun shadows that follow the player, sky, houses with roofs/windows/doors, picket fences, stone walls, lumpy hedges, grass made of blades with wind and two levels of detail.
- **Playground:** 900 × 900 m of dense grass with two-way ramps.
- **Rider:** sideways stance with an IK skeleton, kick, weight shift, carve lean and hand-in-grass.

## Next
- **Mechanics first** (2026-12-29): pumping, soft landings, camera, living grass and music are in; tune them by riding until they feel right (checklist in `docs/story-plan.md`).
- **Story game** after that: a spin-off with a purpose and a world without a fixed size, planned in `docs/story-plan.md`.
- **Split `src/game.js`** into modules (`world/`, `board/`, `fx/`, `audio/`, `input/`, `ui/`, `net/`). Natural boundaries are the `// ----------` sections.
- **Mobile:** measure on real phones; the biggest costs are the grass (up to ~250 000 clumps in 32 m chunks) and the shadow pass. Consider merging static geometry per chunk and pooling particles.
- **Better Swedish elevation:** Lantmäteriet's elevation model needs a login, so it needs our own server or a preprocessing step. Decide together with the backend.
- **OSM details:** courtyards (inner rings) are ignored; bridges and levels are not handled.

## Backend (decided: Supabase free plan)
Done: shared tracks per area (lat/lon), three generated tracks per real place, track picker sorted by plays in 21 days, runs, per-track leaderboards, globally most played tracks.
Done too: track editor on the map, and a GPS mode (walk the real place, drop the start and rings where you stand).
Next: a camera-based AR view (WebXR is not available in Safari on iPhone), captcha for anonymous sign-ins, moderation UI for admins.

## Original backend notes
The prototype stored shared data in claude.ai's built-in database; outside claude.ai the game runs in local mode (localStorage), which already works.

Needs:
- Simple, family-friendly sign-in
- Tracks: readable by everyone, writable by the author, moderated by the owner
- Times: everyone reads, each person writes only their own
- Worlds: compact JSON, 0.2–2 MB per place

Candidates: Supabase, Firebase, a small server of our own. No Cloudflare. Ask before choosing.

## Strava part, for real
- Store tracks in latitude/longitude, not local metres, so two people on the same street race in the same world.
- Standalone segments matched automatically against every run that passes them, whatever track was ridden.
- Leaderboards per track, per segment and per edge (Rakblad/Laser).
