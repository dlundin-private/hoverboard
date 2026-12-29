# Biodiversity: the grass field

Decided 2026-12-29: the theme of the game is biodiversity. The world is a monoculture: grass everywhere, no trees, no variation. In free riding the player turns it into a living landscape. The first playable version is the world "Gräsfältet" (key `falt`, code in `src/eco/`). The other worlds and the races are unchanged.

## The loop
1. **Mow.** On the grass field the board mows a 3.4 m strip (wider than elsewhere, so it can be found again).
2. **Sow.** Switch from mowing to a seed (E, Q, 1-9, or the seed buttons on a phone) and ride back over the strip. Seeds only take on mown ground. Small plants land in the strip; bushes and trees land beside it, so the track stays open.
3. **It grows** in 5-9 s (flowers), 12-16 s (bushes) or 26-40 s (trees). A grown tree is solid and can be felled at speed like any other tree; mowing cuts bushes; flowers survive.
4. **It spreads.** Where three or more species are established, plants seed themselves nearby, also into tall grass, but only into plots the player has begun. Bushes and trees never seed themselves next to a mown track.
5. **New species** open as the points rise.

## Points
The map is divided into 36 x 36 m plots. A species is established in a plot with 6 grown flowers, 2 bushes or 1 tree. A plot with n species is worth n(n+1)/2 points, so mixing pays and a new monoculture does not. Felling a tree can lower the points, but an unlocked species stays unlocked.

## Species
All are wild Swedish plants; `src/eco/species.js` has models, colours, growth times and the points needed. From the start: white clover, oxeye daisy, cornflower. Then poppy 10, fern 25, dog rose 45, birch 75, fireweed 110, bilberry 160, rowan 220, heather 300, hazel 390, pine 500, mullein 640, spruce 800, oak 1000.

New species go last in the list: saved landscapes store the index.

## Technical
- Small plants: one tuft geometry per species, drawn near the player (80 m, phones 55 m), growing on the GPU from a birth time. Limits in `Eco`: 30 000 plants (phones 16 000), 400 of each bush and tree species (phones 220). When it is full, new seeds replace plants where they stand densest.
- Further away the ground takes the plants' colour, through the A channel of the grass mask.
- Saved in the browser (`localStorage`, `hk-eco1`) when leaving the ride or hiding the page: plants 5 bytes each, mown ground as run lengths.

## Not decided or not built
- Whether wrong places matter (heather on dry hilltops, fern in shade) and whether species help each other.
- Animals beyond butterflies: bumblebees, birds, as signs of a rich plot.
- Whether unmown strips grow back.
- Sharing a landscape, and how this becomes the story game (`story-plan.md`).
