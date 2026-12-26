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

- **A storm that rolls in** from the horizon, with towers, an anvil and a shelf cloud, and turns into a thunderstorm overhead
- **A tornado** in five kinds of funnel, each grown out of its own storm cloud
- **A dust storm** that arrives as a wall
- **Snow with thickness**: light snow, snow and blizzard lay it on ground, roofs and plants; it takes footprints and tyre tracks and melts again
- **Fog**, and a rainbow in sunshowers
- **New clouds, light and night sky** in every weather, without blending between frames
- **Ringworld** as a land with coasts, a moving sea and weather of its own; **Shieldworld** under a living red star, with the Earth's own moon torn apart
- **Mirrors** that show the land around them
- **New saguaros and Joshua trees** from [SeedThree](https://github.com/SkyeShark/SeedThree) in the sample scene

Details are in the [release notes](CHANGELOG.md) and the [weather guide](engine/WEATHER.md).

## Still to fix

**Clouds and sky**
- [ ] Clouds stand still. They should drift with the wind.
- [ ] Straight lines run together in a point overhead, with a short seam below it. They show in several weathers, most of all in Dark Storm.
- [ ] There is no option for the direction of the wind. Clouds, rain, snow, dust, storms and plants should all follow it.

**Storms and dust**
- [ ] The storm that rolls in brings no rain under its clouds.
- [ ] Some changes of weather leave the tornado without the cloud above it, and it ends in the open sky.
- [ ] The wall of the dust storm meets the ground in a hard line. No dust runs ahead of it over the land, and the land in front keeps the blue haze of clear air.
- [ ] Dust devils show level stripes near the ground. In the sample scene they appear without being asked for; they need a setting of their own, off unless a scene has the ground for them.

**Snow**
- [ ] On walls and narrow ledges snow tears into spikes and ragged triangles.
- [ ] On stairs the thick snow ends in a saw-tooth edge.
- [ ] On branches it can lie as a flat slab with torn edges. Snow in the shade is too dark there, and a hard cone stands around the foot of some trunks.
- [ ] The first patches of a new snowfall look coarse.
- [ ] A thin ring shows in the snow at a fixed distance around the player.

**Ringworld and Shieldworld**
- [ ] The pieces of the broken moon hardly move against each other. They should orbit, tumble and wobble as the night goes on.
- [ ] Weather on the far side of the ring shows only from about 17° above the horizon.
- [ ] Around islands the swell can show fine arcs in the glare of noon.
- [ ] When a passing storm clears, the clouds over the ring brighten too suddenly.
- [ ] Rain seen from afar and the rainbow are missing on the ring.

**Speed and compatibility**
- [ ] A scene that combines reflections, contact shadows and weather needs 17 textures in one material. A browser allows 16 unless more are requested, so a host that does not ask for more may fail to start. (The sample scene asks.)
- [ ] Overcast, rain and storm cost more graphics time than on `main`, and so does the Performance setting. Fair skies and the High setting cost less.
- [ ] The first start compiles many shaders and takes one to two minutes.

**Checks and housekeeping**
- [ ] 22 of the 29 checks that run in a browser (`qa/run-contracts.mjs`) fail. 15 share one page that does not start, for the reason above; at least one other is out of date and sees no rain where rain is falling; the rest are still to be looked into. The tests that run without a browser (`node --test tests/*.test.mjs`) pass.
- [ ] The tornado, the dust storm and snow have no sounds of their own.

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
