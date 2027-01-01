<img src="assets/brand/eanpa_wordmark.png" alt="Eanpa Engine" width="520">

# Eanpa Sky Engine: the `WIP-improvements` branch

> **Work in progress.** This branch holds new skies and new weather that are in no release yet. Much of it already works, and some
> of it has faults you will see. They are [listed below](#still-to-fix). Once it is finished, this branch will replace `main`.
> The released version is [v0.2.1 on `main`](https://github.com/SkyeShark/Eanpa-Sky/tree/main), with its own [live demo](https://skyeshark.github.io/Eanpa-Sky/).

**[▶ Play this branch in the browser](https://skyeshark.github.io/eanpa-sky-wip/)** (WebGPU required: Chrome or Edge. The first start takes one to two minutes.)

A real-time volumetric **sky and weather engine** for Three.js WebGPU (TSL),
demonstrated inside a full interactive first-person desert world. The world
exists to prove the point: authored volumetric skies, live weather fronts,
lightning with surface impact, day/night, and three different skyboxes,
running at high frame rates with a complete playable scene underneath.

## New on this branch

- **A storm that rolls in** from the horizon, with towers, an anvil, a shelf cloud and curtains of rain, and turns into a thunderstorm overhead
- **A tornado** in five kinds of funnel, each grown out of its own storm cloud
- **A dust storm** that arrives as a wall and drives dust ahead of it over the land; dust devils on hot days, if you want them
- **One wind** for clouds, rain, snow, dust, storms and grass, with a slider for where it comes from
- **Voices of storms**: wind that howls in gusts, sand that hisses, a tornado's rumble from where it stands, steps that crunch in snow
- **Snow with thickness**: light snow, snow and blizzard lay it on ground, roofs and plants; it takes footprints and tyre tracks and melts again
- **Fog**, and a rainbow in sunshowers
- **New clouds, light and night sky** in every weather, without blending between frames
- **Ringworld** as a land with coasts, a moving sea and weather of its own; **Shieldworld** under a living red star, with the Earth's own moon torn apart
- **Mirrors** that show the land around them
- **New saguaros and Joshua trees** from [SeedThree](https://github.com/SkyeShark/SeedThree) in the sample scene

Details are in the [release notes](CHANGELOG.md) and the [weather guide](engine/WEATHER.md).

## Still to fix

**Snow, clouds and dust**
- [ ] The rocks at the foot of the distant cliffs, some 660 m from the start, still wear the older snow: from close by its triangles show.
- [ ] The ragged rims of a tornado's storm still show a little grain from close by.
- [ ] For about a second before a dust storm reaches the viewer, its haze can stand in upright stripes before the sky (seen on Ringworld).

**Ringworld**
- [ ] Weather on the far side of the ring shows only from about 17° above the horizon.
- [ ] Around islands the swell can show fine arcs in the glare of noon.
- [ ] Rain seen from afar shows on the ring only below a storm that rolls in, and the rainbow is missing there.

**Speed and compatibility**
- [ ] Three closed skies cost more graphics time than on `main`: overcast, cyclone and dark storm 1.6 to 2 times as much, about 2.1 ms a frame at 1080p on the test machine. Rain, storm and fair skies cost the same, a sunshower a tenth less, and the High setting up to 55 % less. The Performance setting costs 1.5 to 1.8 times as much (0.45 to 0.7 ms).
- [ ] The first start compiles many shaders. It takes about 20 seconds on a fast desktop once the files are there, longer elsewhere. Another quality, or a change between Earth and Shieldworld, compiles only the shaders of the sky and the weather again, no longer those of the land. (Ringworld's own shadow falls on the land, so there the land is compiled too.)

**Repaired** (the playable page above shows this state)
- [x] In a browser on Linux that has only just started, the land no longer stays black.
- [x] Clouds drift with the wind at the pace of a fresh day, and there is one setting for where the wind comes from: clouds, rain, snow, dust, storms and grass follow it.
- [x] No straight lines run together overhead any more, in any weather.
- [x] In the Performance setting the clouds no longer tear into slivers and hooks at soft edges as they drift.
- [x] The storm that rolls in brings its rain, and seen from afar its towers are round and softly lit. The tornado keeps its cloud as long as it can be seen.
- [x] Dust runs ahead of the dust storm's wall over the land. Dust devils rise only where they are switched on, and show no level stripes.
- [x] Snow no longer stands on walls in spikes, and no ring surrounds the player. On stairs it becomes one slope, which melts into the terraces beside it without a gap; under a cornice it lies up to the wall; on boughs it lies in closed loaves, its first patches are as fine as salt, and in full sun it is no blank sheet. Walls, terraces, roofs of any pitch and rocks wear their snow from afar too, and bushes carry clumps of it.
- [x] Snow on a boulder is one closed cap with a round rim: no triangles, folds, seams or holes. At the foot of a ribbed wall the black slits are gone but for a few hairlines.
- [x] Rocks throw shadows, every shadow is twice as sharp, and far from the camp there are shadows too.
- [x] Against a low sun the desert's bushes and grass no longer burn white, and dry ground no longer shines as if it were wet.
- [x] The pieces of the broken moon orbit, tumble and wobble as the night goes on. Their pictures are equally sharp on every piece and every side of it, and as sharp as the body beside them, whose broken face is solid rock now, with its layers, slabs and rubble.

Older limits that also hold here are in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Running

Serve the folder with any static file server and open it in a
WebGPU-capable browser (Chrome/Edge), e.g.:

```sh
python qa/dev-server.py 8378
```

Open http://127.0.0.1:8378/. The included server binds to loopback and supplies
JavaScript/WASM content types explicitly. If the review server is already
running, reuse it. The first load warms the WebGPU pipelines before revealing
the world.

The v0.2 release includes the sky, reflection, weather and surface-water overhaul.
The 0.2.1 patch reduces shader preparation delays and shows each startup stage.
See [the release notes](CHANGELOG.md) for its changes and remaining limits.
Implementation details and retained measurements are in
[OVERHAUL_REVIEW.md](OVERHAUL_REVIEW.md). The selected capture gallery is at
[qa/review/index.html](qa/review/index.html), with the latest red giant and rain
corrections in [the September 10 report](REVIEW_2026-09-10.md).

## What to try

- **Skybox**: Earth / Orbital Halo (with displaced, eroded terrain, eclipse and
  band lighting) / Shieldworld with its red giant and shattered moon
- **Weather**: fair skies, sunshowers with a rainbow, fog, rain, storms, a storm
  that rolls in from the horizon, a tornado, a cyclone, light and heavy snow, a blizzard, and a
  sandstorm that arrives as a wall.
  In a weather with lightning the ⚡ button calls a strike close by; it leaves a scorch mark.
  Every weather and how to change it: [engine/WEATHER.md](engine/WEATHER.md)
- **Time of day** slider and day/night cycle; the moon is NASA LROC imagery
- **Walk** the desert: eroded mountain terrain, Mojave flora with wind and
  touch response, a climbable ziggurat temple

Controls are on-screen. Quality tiers in the panel; Balanced targets 60+ FPS.
Performance draws the volumetric clouds into a moving panorama, a few rows per
frame, to reduce GPU work. Cloud shadows, local reflections, lighting and weather
effects remain active. Balanced and High render the cloud volume every frame.
See [the quality tradeoffs](docs/SKY_SYSTEM_INTEGRATION.md#performance-cloud-display).

Cloud shadows work on scene PBR geometry without a terrain callback; see
[the integration guide](docs/SKY_SYSTEM_INTEGRATION.md). Rain shelter, impacts,
wetness and puddles use nearby surface geometry; see [engine/RAIN.md](engine/RAIN.md).

## State of the project

This is an early 0.2 release — see [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Credits & licenses

- Code: MIT (see LICENSE)
- Three.js (vendored, r186 / 0.186.0): MIT; [local renderer patches](vendor/three/EANPA_PATCHES.md)
- Audio: see `assets/audio/README.md` — mostly CC0; four desert-bird
  recordings are CC BY-NC-SA (xeno-canto) and are **not** CC0
- PBR surfaces: Poly Haven / ambientCG (CC0); moon: NASA CGI Moon Kit;
  starmap: Tycho
- Wind/grass techniques derived in part from CK42BB's
  procedural-grass-threejs (MIT)
