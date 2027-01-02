# Biodiversity: the grass field

Decided 2026-12-29: the theme of the game is biodiversity. The world is a monoculture: grass everywhere, no trees, no variation. In free riding the player turns it into a living landscape.

**The purpose is to bring nature into balance:** mowing takes away the uniformity, sowing adds the variety. The first playable version is the world "Gräsfältet" (key `falt`, code in `src/eco/`). The other worlds and the races are unchanged.

## The landscape
Hills, lake and grass come from seeded noise (`src/render/noise.js`). The seed is saved (`hk-falt-seed`, 1 by default) and stays with the landscape; "Börja om från gräs" draws a new one. All hollows below the lake's level hold water, about 3-8 % of the field and never at the start. The board rides on the surface. Nothing grows in the water, and plots that are mostly water do not count toward the balance.

## The loop
1. **Load.** Nothing is chosen while riding. Stop, so the rider takes the board in the hand, and press E (or the button) to load a seed capsule under the board. Only then the choice of species comes up. Riding off closes it. On a phone the button "Välj frö" also works at speed while no capsule is loaded: the board brakes to a stop by itself and the choice opens. Braking to a standstill ends with stepping off the board (elsewhere it starts to back up); let go of the brake and press again to back up.
2. **Mow and sow in one go.** The board always mows, exactly as wide as the board. With sowing on it also sows behind itself. E (or the button) turns sowing on and off; there is no mode to switch between. Seeds only take on mown ground. Small plants land in the strip; bushes and trees land beside it, so the track stays open.
3. **It grows** in 5-9 s (flowers), 12-16 s (bushes) or 26-40 s (trees). A grown tree is solid and can be felled at speed like any other tree. The blades cut what is sown too: flowers and saplings under the board, and bushes at bush speed. What disappears no longer counts, so ride beside a strip you want to keep.
4. **It spreads.** Where three or more species are established, plants seed themselves nearby, also into tall grass, but only into plots the player has begun. Bushes and trees never seed themselves next to a mown track.
5. **New species** open as the points rise.

## Points
The map is divided into 36 x 36 m plots. A species is established in a plot with 6 grown flowers, 2 bushes or 1 tree. A plot with n species is worth n(n+1)/2 points, so mixing pays and a new monoculture does not. Felling a tree can lower the points, but an unlocked species stays unlocked.

**Balance** (shown while riding) is the goal, 0-100 %: the average over all plots, where a plot is in balance with five established species.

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
