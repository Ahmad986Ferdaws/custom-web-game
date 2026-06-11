# Voxelcraft

A Minecraft Classic-style voxel game that runs entirely in the browser.
No build step, no npm — Three.js comes from a CDN, everything else is
vanilla JS modules. Every texture and sound is generated procedurally at
startup (original assets, nothing copied).

## Run it

```sh
python3 -m http.server 8741
```

Then open <http://localhost:8741>. (A server is needed because ES modules
don't load over `file://`.)

## Features

- **128×128×64 world** with four biomes (plains, forest, desert, snowy
  mountains), caves, ore veins (coal/iron/gold/diamond), lakes, beaches,
  trees, cacti, flowers and tall grass — all from one seed
- **Real voxel lighting**: flood-fill sky + block light, smooth per-vertex
  lighting with ambient occlusion, torches that glow, pitch-black caves,
  all driven by a custom GLSL shader
- **Day/night cycle** (10 min): sun, moon, stars, drifting clouds, and fog
  that always matches the horizon
- **Swimming** with buoyancy, underwater fog and tint; **sprint** with FOV
  kick; view bobbing; a held-block viewmodel with swing animation
- **Synthesized audio** — footsteps per material, break/place, splashes,
  day birds / night crickets, wind — 100% WebAudio, no samples
- **Particles** for block breaks (colored from the block's own texture)
  and splashes
- **World saving** — autosaves to localStorage every 20 s, Continue/New
  World flow with optional text seeds
- **Full UI** — title screen, pause menu, settings (sensitivity, FOV,
  render distance, volume, view bob), an `E` inventory of every block,
  and an `F3` debug panel

## Controls

| Input | Action |
| --- | --- |
| WASD / arrows | Move |
| Mouse | Look |
| Space | Jump / swim up (fly up when flying) |
| Ctrl | Sprint |
| F | Toggle fly (Shift to fly down) |
| Left / right / middle click | Break / place / pick block |
| 1–9 / scroll wheel | Select hotbar slot |
| E | Inventory |
| F3 | Debug panel |
| T | Skip time forward |
| Esc | Pause / release mouse |

## What's inside (the learning map)

- [js/noise.js](js/noise.js) — seeded 2D/3D value noise (mulberry32 + fractal octaves)
- [js/blocks.js](js/blocks.js) — block registry and the procedural 16px texture atlas
- [js/world.js](js/world.js) — voxel storage, biome terrain generation, per-chunk
  culled meshing with baked AO + smooth light, custom chunk shaders
- [js/light.js](js/light.js) — flood-fill lighting engine (sky + block light,
  localized incremental relighting on edits)
- [js/player.js](js/player.js) — first-person controller: AABB collision,
  swimming, sprint, view bob, gameplay events
- [js/sky.js](js/sky.js) — day/night cycle, sun/moon/stars/clouds
- [js/raycast.js](js/raycast.js) — Amanatides & Woo voxel DDA for block targeting
- [js/viewmodel.js](js/viewmodel.js) — held-block cube with swing animation
- [js/audio.js](js/audio.js) — WebAudio-synthesized sound effects and ambience
- [js/particles.js](js/particles.js) — pooled particle system
- [js/save.js](js/save.js) — RLE + base64 world persistence in localStorage
- [js/ui.js](js/ui.js) — screen state machine: title, pause, settings, inventory, debug
- [js/main.js](js/main.js) — wiring and the game loop
