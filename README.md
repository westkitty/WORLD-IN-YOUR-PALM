# THE WORLD IN YOUR PALM

A living miniature world: a small island diorama suspended in a warm, hazy sky.
It has a lake that fills and falls, a river that spills off its rim as a
waterfall, forests that leaf out and drop, snow that gathers on the peaks,
wildlife that arrives and leaves, and weather that changes all of it. Nothing in
the scene is decoration — every visual is driven by the same small ecosystem
model.

Open `index.html` over HTTP (any static server) and leave it running.

```bash
node tools/serve.mjs        # http://localhost:8099
```

No build step, no network access at runtime: three.js and its helpers are
vendored in `vendor/`.

---

## What to do with it

| Action | Result |
| --- | --- |
| Drag | Orbit the island |
| Scroll / pinch | Zoom in on individual animals, blossoms, lily pads, fish |
| Tap the ground | Inspect that spot: what lives there and what condition it is in |
| **Overview / Lake / Peaks / Falls / Canopy** | Camera presets, gentle glide |
| **Watch a transformation** | A ~2½ minute guided tour of the model's most dramatic behaviour |
| **How this world works** | The ecological rules, in six short cards |
| Time slider | 500× (a day in ~3 s) down to paused |
| Rainfall / Temperature / Wind | Shift the climate and watch the system respond |
| Storm / Drought / Wildfire | Disturbances, with consequences that persist |
| Reset | Restore the island to its calm starting state |

If you leave it alone it keeps going: it auto-orbits, notices things, and
narrates what it finds. It is designed to be left running on a tablet.

---

## The ecological model

Everything below runs from one state object updated once per frame
(`js/world.js`, class `WorldState`). The visual layers only read it.

**Water.** Rain feeds the lake at a rate set by rainfall intensity and the lake
surface area; the lake drains through the spillway notch in the rim and
evaporates faster when it is warm, dry and windy. Water level rises and falls,
and a breadth-first flood fill over the height field decides which cells are
actually wet. The lake shader draws exactly that mask — so a long drought
exposes the cracked bed and a flood climbs the shore, and the visible water is
the same water the plants and animals are reacting to.

**Soil → plants.** Soil moisture relaxes toward rainfall with a lag, so soil
stays wet for a while after the rain stops. Growth follows soil moisture and
temperature. Leaves, grass density, flower blooms and reed height all scale with
growth: when growth collapses the canopies collapse to bare branches, and the
flowers retract entirely. Because soil lags rain, a downpour keeps the island
green for a while after the sky clears, and a dry spell does not bite
immediately.

**Temperature → season.** Temperature is not just the season's cause in the
model, it *is* the seasonal appearance: the island is winter when cold, spring
when warming, summer when warm and autumn when cooling. Ground colour, canopy
colour and leaf coverage are driven by it, snow settles on flat high ground, and
the lake grows an ice sheet when it is cold enough.

**Wind.** Wind bends the grass and canopy, drives cloud drift, roughens the lake
surface (including its specular highlights), quickens evaporation, and makes a
wildfire spread faster.

**Wildlife.** Populations are computed from conditions, not scripted: birds
shelter in storms, fish rise in calm warm water, deer graze at dawn and dusk,
fireflies only appear on warm nights, butterflies only in spring and summer, and
a lone heron wades the shallows when the lake is calm and stocked. Each species
appears and disappears accordingly.

**Disturbance memory.** Fire leaves a char scar on the ground that fades only
over a long time, kills foliage where it burns, and the scar is still visible
after the flames are out. Floods erode the shore and darken the water. Drought
cracks and dries the lake bed. The `Reset` button clears all of it.

**Health / recovery.** A single health index combines water, soil, foliage and
wildlife, and the recovery behaviour follows from the rest of the model: when
the rain returns, soil wets, growth returns and the greens come back — no
special-case "recovery animation".

---

## Implementation notes

Bounded and intentionally cheap, because it should stay smooth while idle:

- One height field (120×120) generated once from seeded value noise, with a
  designed polar profile for the lake basin, the shore bench and the outer wall.
  The wall is analytic rather than sampled, so it stays smooth instead of
  stair-stepping.
- Everything on the island is instanced or merged: ~230 trees, ~2 600 blossom
  quads, grass, reeds, rocks and stones are a handful of draw calls, and their
  seasonal variation is done in shaders with uniforms rather than rebuilding
  matrices.
- The water is a single polar grid clipped to the flood mask; the waterfall is
  one ribbon; the underside of the island is one sheet.
- `adaptiveQuality()` drops pixel ratio and bloom resolution if the frame rate
  falls, and restores it when it recovers.
- The only per-frame CPU work is the ecosystem state update plus a few small
  instance matrices for animals.

### Files

| File | Contents |
| --- | --- |
| `index.html` | Markup, HUD, panels, modal |
| `css/style.css` | Brass-and-paper museum palette, layout, responsive rules |
| `js/world.js` | Terrain generation, height sampling, the ecosystem state |
| `js/terrain.js` | Island surface, outer wall, underside, water, waterfall |
| `js/vegetation.js` | Trees, blossom, grass, reeds, rocks — instanced |
| `js/wildlife.js` | Birds, fish, deer, fireflies, butterflies, heron, lily pads |
| `js/weather.js` | Rain, snow, clouds, mist, embers, scorch decals |
| `js/sky.js` | Sky dome shader, sun/moon, palette through the day |
| `js/audio.js` | Procedural wind / rain / water beds and bird calls |
| `js/discovery.js` | Ambient discoveries and the inspect tooltips |
| `js/main.js` | Renderer, camera, controls, tour, HUD, quality scaling |
| `tools/serve.mjs` | Tiny static server for local use |
| `tools/shot.mjs` | Headless screenshot helper used while building |
