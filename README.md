<img src="assets/brand/eanpa_wordmark.png" alt="Eanpa Engine" width="520">

# Eanpa Sky Engine — v0.3.0

**[▶ Live demo](https://skyeshark.github.io/Eanpa-Sky/)** (WebGPU required — Chrome or Edge. The first start takes one to two minutes.)

**[▶ Watch the film](https://github.com/SkyeShark/Eanpa-Sky/releases/tag/v0.3.0)** (the new skies and weather in two minutes, for any browser)

A real-time volumetric **sky and weather engine** for Three.js WebGPU (TSL),
demonstrated inside a full interactive first-person desert world. The world
exists to prove the point: authored volumetric skies, live weather fronts,
lightning with surface impact, day/night, and three different skyboxes,
running at high frame rates with a complete playable scene underneath.

## New in v0.3

- **A storm that rolls in** from the horizon, with towers, an anvil, a shelf cloud and curtains of rain, and turns into a thunderstorm overhead
- **A tornado** in five kinds of funnel, each grown out of its own storm cloud
- **A dust storm** that arrives as a wall and drives dust ahead of it over the land; dust devils on hot days, if you want them
- **One wind** for clouds, rain, snow, dust, storms and grass, with a slider for where it comes from
- **Voices of storms**: wind that howls in gusts, sand that hisses, a tornado's rumble from where it stands, steps that crunch in snow
- **Snow with thickness**: light snow, snow and blizzard lay it on ground, roofs and plants; it takes footprints and tyre tracks and melts again. Every loose rock wears a cap made from its own shape
- **Fog**, and a rainbow in sunshowers
- **New clouds, light and night sky** in every weather, without blending between frames
- **Ringworld** as a land with coasts, a moving sea and weather of its own; **Shieldworld** under a living red star, with the Earth's own moon torn apart
- **Mirrors** that show the land around them, and sharper shadows that go along with the viewer
- **New saguaros and Joshua trees** from [SeedThree](https://github.com/SkyeShark/SeedThree) in the sample scene

Details are in the [release notes](CHANGELOG.md) and the [weather guide](engine/WEATHER.md).

## Known limits

**Snow, clouds and dust**
- The rocks at the foot of the distant cliffs still wear the older snow. They stand 250 m beyond the edge of the area one can walk in, so they are only ever seen from afar.
- The ragged rims of a tornado's storm still show a little grain from close by.

**Ringworld**
- Weather on the far side of the ring shows only from about 17° above the horizon.
- Around islands the swell can show fine arcs in the glare of noon.
- Rain seen from afar shows on the ring only below a storm that rolls in, and the rainbow is missing there.

**Speed and compatibility**
- The sample scene keeps up about 90 frames a second in High, 150 in Balanced and 170 in Performance on the test machine (laptop, RTX 5090, 1707 x 960); in Balanced 95 with 25 cm of snow, 125 in a storm, 133 on Ringworld and Shieldworld. In High the graphics card sets the pace, in the other two the processor. The settings change only the sky, so where the processor is slow or busy, Balanced and Performance come out alike.
- Three closed skies cost more graphics time than in v0.2.1: overcast, cyclone and dark storm 1.6 to 2 times as much, about 2.1 ms a frame at 1080p on the test machine. Rain, storm and fair skies cost the same, a sunshower a tenth less, and the High setting up to 55 % less. The Performance setting costs 1.5 to 1.8 times as much (0.45 to 0.7 ms).
- The first start compiles many shaders. It takes about 20 seconds on a fast desktop once the files are there, longer elsewhere. Another quality, or a change between Earth and Shieldworld, compiles only the shaders of the sky and the weather again, no longer those of the land. (Ringworld's own shadow falls on the land, so there the land is compiled too.)

Older limits are in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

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

The v0.3 release brings new clouds, weather, light and night skies. What a host of
0.2.1 has to change is at the end of its [release notes](CHANGELOG.md).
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

This is an early 0.3 release — see [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Credits & licenses

- Code: MIT (see LICENSE)
- Three.js (vendored, r186 / 0.186.0): MIT; [local renderer patches](vendor/three/EANPA_PATCHES.md)
- Audio: see `assets/audio/README.md` — mostly CC0; four desert-bird
  recordings are CC BY-NC-SA (xeno-canto) and are **not** CC0
- PBR surfaces: Poly Haven / ambientCG (CC0); moon: NASA CGI Moon Kit;
  starmap: Tycho
- Wind/grass techniques derived in part from CK42BB's
  procedural-grass-threejs (MIT)
