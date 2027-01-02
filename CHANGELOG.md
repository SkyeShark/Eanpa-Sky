# Release notes

## Unreleased: faster frames

The three settings of the sample scene ran at nearly the same speed in 0.3.0: 70 frames a second in High, 72 in Balanced, 64 in
Performance (laptop with an RTX 5090, 1707 x 960). Now they run at 92, 151 and 169, and the picture is the same.

**What stands still is drawn from recordings.** In the sample scene the processor set the pace, whatever the quality of the
sky: for the shadows, the reflections and the picture itself three.js prepared some two hundred and fifty draws anew in every
frame, and nearly none of them had changed. Now land, camp, plants, bushes, rocks and the snow on them are recorded once for each pass
and replayed with one call (`object.standing`, `src/standing.js`; how a host does the same is in
[docs/SKY_SYSTEM_INTEGRATION.md](docs/SKY_SYSTEM_INTEGRATION.md#what-stands-still)). Whatever changes is noticed in the same
frame, and the picture is the same, draw by draw; what cannot be recorded, glass or a mesh with a callback of its own, is drawn as
always. Values that all materials share are no longer compared part by part in each of them, the places of all things are worked
out once a frame and not in every pass, and wet ground no longer makes the whole scene be bound anew four times a second.

**All passes of a frame go to the card together.** A frame has thirty-one passes, and each was handed to the browser's graphics
process by itself, which took nearly half of that process's time. They go in three parts now: each waits for the others as
long as nothing comes too early or too late by that (`JobQueue`, described in
[vendor/three/EANPA_PATCHES.md](vendor/three/EANPA_PATCHES.md)).

**The start takes no longer than before.** There is more to prepare now, and writing shaders takes up half of the start. Much of that
was housekeeping: most nodes looked themselves up in a list in which only they could stand, and the notes on them were a burden for
whoever clears the memory. Without it the start takes as long as in 0.3.0, and every program is the same to the letter.

**No clouds behind walls.** Where land, houses and trees cover the sky, its clouds are no longer worked out: where
everything stands is drawn first and handed to the cloud pass (`reflectionPipeline.look()`, `behind` in
[docs/SKY_SYSTEM_INTEGRATION.md](docs/SKY_SYSTEM_INTEGRATION.md#performance-cloud-display)). What is seen of the sky is the
same to the last digit. (The cork of old cacti has holes that only the picture itself knew of: its soft shade was that of a
solid piece.)

**Reflections leap over empty air.** A traced reflection looked at up to 128 points along its ray, in every setting, and over
open land nearly all of them hang in the air: that was nearly half of the card's work in the sample scene. How near
the nearest thing stands is now known for every block of 8 x 8 pixels (`src/nearest_blocks.js`), and a ray leaps over
blocks in which nothing stands as near as it runs. In Full HD about 40 looks are left of 120, and every ray finds the same as
before. And a ray is sent only if what it finds could change one of the 255 steps in which the picture is kept: dry ground
mirrors three or four hundredths of the light around it, and it is so rough that hardly a tenth of a ray's word is believed there.
Two thirds of all rays were of that kind. A little above that limit a ray counts by degrees, so nothing shows where it lies.

**No stripes before a dust storm.** The dust that runs ahead of its wall passes over the viewer evenly on all sides: for a
moment its haze stood before the sky in upright stripes. Seen from the land before it, as nearly everybody sees it, it is a
soft haze that thins out upward: it hung there in upright folds like a curtain, with a rim as of glass. And before a
mesa it rises from the foot of the rock. It was measured from a height between the plain and the plateau, another one
in each fold of the face. It runs on over a canyon, and past the end of a land whose height function gives nothing there.

## 0.3.0 clouds and weather — 2027-01-01

**Clouds.** Cumulus are solid bodies now, heaps of bulbs with flat bases, and every
view ray knows the distance to their surface. Small ones, old ones and thin rims are
torn into shreds by dry air. Edges are clean without dither, and no frame holds
anything of the frames before it. Where a ray passes from one bulge into the next, each has its
own light, and what lies between two samples is summed up exactly, so no lines run through a cloud like the
heights on a map. Light passes through all of the
cloud on its way, so bases are dark, rims glow toward a low sun, and a closed deck
is lit from above instead of being one grey tone. The clear sky is deeper blue
overhead and air takes contrast, blue first, from the first metre on.

**A storm that rolls in.** The new weather `stormfront` stands on the horizon, comes
closer and becomes `storm`: a wall of towers under an anvil, a shelf cloud at its
foot, then a gust and the rain. It grows tower by tower out of a flat base, and one that
is called off breaks up into bright shreds. Its rain comes along: a slate curtain with shafts and gaps, into which the
land behind it fades (`engine/rain_curtain.js`). `sky.stormOver(x, z)` says how much of it stands
over a place and how high its base hangs.

**One wind.** `weather.wind.from` says where it comes from, in degrees of the compass, and clouds, rain, snow, dust,
storms and the desert's grass turn there; in the sample scene a slider in the panel does. Clouds move at the pace of a
fresh wind now, and their lumps climb faster. Grass and bushes keep their length as they sway, and lie over with the wind in a storm.

**Tornado.** The funnel is part of the storm cloud: it grows out of a lowered,
turning base and is drawn by the same walk and light. When the weather changes it leaves first, and its storm after it; called back, the same one grows down again. Rays that pass beside it have as many steps left for the clouds
behind as any other, so that those show no grain there. The part in front of the
land shares its density, so nothing shows where one ends and the other begins.

**Other weather.** Fog, light snow, snow, blizzard and sandstorm are new. Showers fall from the
largest clouds only and dim what stands behind them. A rainbow stands opposite a
low sun. Flakes are loose, soft clumps, lit from below as well where the land is white.
Lightning is a branching channel whose light reaches a few hundred metres
instead of bleaching the sky. Ice clouds have fall trails, glow near the sun and
show a halo. Rain, haze and mist take their light from the sky around them.

**Sound.** Storms have voices, made from noise and not from recordings (`src/storm_sounds.js`): wind that rushes and howls in gusts,
sand that hisses past, and the rumble of a tornado, which comes from where the funnel stands. Boots crunch in snow, the duller the
deeper it is. Under a roof all of it is softer.

**Snow with thickness.** Snow lies in real depth on whatever the sky can see, ends in round
rims at eaves, wall tops and on cars, swallows stones and steps, takes
footprints and tyre tracks, lies on boughs, fills up while it snows and melts afterwards,
or stays under a clear sky if you want it so (`snow.thaw = 0`; in the sample scene the menu
"Snow on the ground" also lays it at once). Farther out tracks go on as paint, and whatever is lower than the snow is deep
lies in it: from a distance, too, steps become a slope and a wall stands in the snow. Under a cornice or eaves it has drifted in up to the wall. The edges of all that carries snow are traced
anew as the viewer walks, in slices of a few milliseconds, so the picture does not hitch. Open snow has the grain of calm new snow
in photographs, and `sky.exposure` closes by two thirds of a stop over snow in full sun, as a photographer does, so that it shows.
`snow.capBuilding()` gives wall tops, terraces and roofs a lid with a round rim that is seen from any distance: from below,
paint on a level top cannot be. It follows a pitched or hipped roof and thins out where the roof sheds it, lies as one even cover on walls and
floors made of pieces, leaves rooms, halls and porches bare, and goes down with a gate that sinks. A model in centimetres, or one that lies on
its side, will do as well; light, glass and leaves carry none. A stone wears one closed cap with a round rim, made from its own shape and lit in every pixel, so no triangle shows (`engine/snow_on_stones.js`). The first snow comes as crisp crumbs, down to a centimetre. The desert's loose rocks wear theirs at every distance, and its bushes carry clumps, which sway with them and begin as narrow backs while
the snow is thin. `snow.dressPlant()` lays cushions along the twigs of a fir, soft loaves along the boughs of a Joshua tree and lumps between the blades of its
heads, and ridges on what is built narrow: a fence, a railing, a bench. A leafy tree from anywhere wears soft, closed snow on its boughs, and leaves, cut out of a picture or not, are white above, in flecks, and keep their colour from below. They are in the light of the sky like all else, and the first flake
builds no shader for them. Around a stem lies a shallow well. A plant can say itself where snow rests on it
(`userData.snowSeats`), a smooth cactus wears caps from afar (`userData.snowCaps`), and a staircase that knows its
steps becomes a slope from any distance (`userData.snowFloor`); if it also says how large they are (`userData.snowSteps`), thin snow lies
evenly on it where a pixel is taller than a step. `snow.depthAt(x, z, y)` takes the height of the feet: in a house no snow lies on the floor.

**The desert's plants.** The sample scene's saguaros and Joshua trees are SeedThree's new ones (0.2.0-alpha): a grown one in
bloom and a young one of each, with three levels of detail and a far picture taken from every side, for about a tenth of the
triangles. They wear loaves, lumps and caps of snow. SeedThree is pinned to one commit (`vendor/seedthree/UPSTREAM.json`), and
`node qa/update-seedthree.mjs` takes a newer one. Against a low sun light comes through the leaves of the bushes in the leaves' own colour,
as much as was measured on such leaves, and burns no white into them; in a dark storm they do not glow; and dry ground no longer
shines toward the sun like wet mud (`src/low_sun_glare.js`). Each bush throws a shadow in the shape of its crown (`src/bush_shade.js`), and so
do all rocks (`src/rock_shade.js`). The sun's shadow map goes along with the viewer (`src/shadow_window.js`) and is twice as fine, except in the
Performance setting: before, nothing farther than 190 m from the camp threw a shadow.

**All three skies.** Ringworld's low, bent deck has clouds and storms to its own
scale. Shieldworld keeps its order of shield, clouds and planet; the clouds' sun
shadow no longer falls on the shield as dark patches beside them.

**The other worlds.** Ringworld is a land now, not a pattern: coasts with shallow water, rivers, mountains,
climates that change around the ring, and towns that light up on its night side while it is noon overhead. Swell runs over
its sea, bends around the islands and breaks on open coasts, while gusts and slicks wander across it. And the ring has
weather of its own, whatever hangs over the viewer: lows with an eye, fronts, broken decks and streets of cumulus drift
around it and throw their shadows, and at night lightning flickers in them. Its planet has a soft terminator and air at its rim.

Over Shieldworld stands a living star, with spots, lanes and arcs of fire above its edge. The shield above the
clouds is a honeycomb one looks up into: its walls catch the light, packets of it run along the main lines, a thin
film shimmers in the cells, and far out it turns into curtains like an aurora (`engine/energy_shield.js`; any sky
can have one: `makeEnergyShield()`). This is the Earth in a far future, and its moon has been torn apart in earnest:
two thirds of the near side we know still stand, seas and all, plates of its crust drift off in a stream of rubble
and dust, each with its piece of the map, it throws its shadow through that dust, and in the depth of the break the
core still glows (`engine/shattered_moon.js`; relief and colours are the real moon's). The break itself is solid rock: a
crust as thick as one can see at its edge, slabs and blocks split along their joints, with the layers of the rock running
through them, rubble where the ground is level, and hollows that are dark because they are deep. It costs less than the old
moon, which marched forty steps through a cloud for every pixel. Nothing in it stands still: every loose piece is in an
orbit of its own, so what is nearer to the Earth runs ahead and what is farther falls behind, they swing, overtake each
other, some go round the body, and each turns and wobbles as a body of its shape does. It lives while one looks at it and
goes on with the hours of the day, forward and back; the paths repeat themselves after twelve orbits, and a test proves
for all that time that nothing touches anything (`moon.update(seconds, camera, height, hours)`). Every piece is as finely
drawn as the body beside it, on its old face, its rims and its broken back alike; it stands solid before the dust it floats
in front of, and fades into the dust it lies in. While it is up, pieces of it burn up on the shield:
a trail, a flash, a front of cells that runs outward, and a wound that closes cell by cell.

For hosts: `makeRingworld()` takes `settlementLights` (0 turns the towns off, also later), `climates` and `footVeil`, and no
longer `glbBytes`, `rainWall`, `litBand`, `parallax` or the shore and night tints. The red giant tells where its light comes
from as it sets (`rg.direction`, `rg.lightHeight(up)`) and how bright the hits on the shield flash (`rg.flash`).

**Work saved.** A ray crosses clear air in as many metres as are known to be free.
A small pass finds that distance first for blocks of pixels, so rays start close to
their cloud. Skies without low clouds skip the volume. A reflection refresh is spread over
several frames. Performance still shows a panorama, and draws the clouds live only
while a tornado or a storm line is near. The panorama moves with the wind by a smooth map of how far the clouds are, so
that nothing in it tears at soft edges. Far rain takes as many steps as a ray is long. In
clear air no material works out any mist, and a material marked `noPuddles` gets a shader
without puddles. What falls is drawn once instead of twice, and the sun's shadow no longer works
out the colour of wet ground. Under a closed deck, where the light is even, one look at it answers for a whole ray, and a ray
that rises into it strides by the depth of its soft base: a quarter fewer steps for the same picture. What that saves pays for finer edges:
around heaps and rags no stride leaps over more than a pixel, so far clouds keep their smallest fringes. The lists of plants, rocks and snow go to
the graphics card only when they have changed: in the sample scene 8 to 30 kB a frame, where sending them all would be 2.6 to 3.5 MB.

**A shorter start.** Groups of rocks and plants that share a material share its shader now: each group used to
write and compile its own. And what the loading screen has prepared is no longer written a second time for the
first frame. The sample scene compiles 9 million characters of shader; without all this it would be some 32 million.

It no longer waits in turns either. The graphics driver is asked for one shader after the other while the next is
being written, up to sixteen at a time (`renderer.overlapCompilations()`, a small addition to the vendored three), and
materials are built with the still empty picture of the sky, which is drawn once its own large shader is ready
(`sky.prepareBake()`). Plants and metals that differed only by a number in their shader's text share one now. Together
this takes another third off the start: 19.5 seconds instead of 28.8 on the test machine.

And what a mirror or the reflection of the near land shows is drawn with the shaders of the viewer's own picture (`src/scene_capture.js`):
they had shaders of their own, for the same land. That is another fifth off the start, and a change to Ringworld takes three fifths of the time.

**Another quality without compiling the land again.** Sky and weather are still built anew for another quality or world, but the
shaders of rocks, walls and plants come out letter for letter the same in all three qualities, and under Shieldworld's star as on
the Earth, and the finished ones are kept until the new sky stands (`hold()` in `src/rebuild_resource_cache.js`, `src/first_shader.js`).
What a quality changes about snow and rain is a number they are given, not one written into them.

**The light of a day.** The clear sky is computed from what air is made of, for every height
of the sun: deep blue at noon, gold beside a low sun, after sunset the planet's shadow with a
rose belt above it, moonlit air at night. Clouds lose the sun from their feet upward. Far land
fades into the sky behind it, in every weather. `sky.exposure` is what a camera would be set
to: closed on a bright day, farther still over snow in the sun, open in rain and snowfall, widest under the darkest storms (`opts.lensUnderGrey` for a world with a dimmer star). The brightest stars of the map are
points instead of discs. The maps of stars and moon stand upright (they were turned over in every
host), the stars wheel about the pole with the hour and fade in the thick air above the horizon,
and the moon has a sharp rim and outshines the clouds it lights. `sky.setStars({ pole, south, sidereal })`
is for hosts that know their place and date.

**The land.** Cloud shadows reach the hills on the horizon and have soft rims. Puddles stand at
a level and shrink as they dry; snow lights walls from below. Reflections flow into a new state
instead of jumping. A gale drives sand, loose snow and spray along the ground.
Dust devils are for dry, flat land only: `opts.dustDevils` says that a scene has it, and
`weather.dustDevils.enabled` is their switch, off at first (in the sample scene a box in the panel). They are dust down to the ground now, with a ragged
skirt at their foot and threads that wind up around them.

**The dust storm has a foot.** Its wall does not end in a line on the land: dust runs ahead of it in low surges that follow
the ground and take in what stands there by distance and height, the haze before it is brown and not blue, a wall before the sun throws
its shade ahead, and its head is its darkest part.

**Mirrors.** A mirror ball shows the land around it from any distance, with the clouds as crisp as they are in the sky,
and without the noise of rays traced on the screen. Each has a picture of its own, renewed one side a frame
(`src/mirror_probes.js`, for whatever is marked with `userData.ssrConvexGroup`), and at once when it comes into view with an old one or the weather has
changed. In rough metal the image of what stands beside it fades out softly instead of ending in a torn edge. `sky.bakeView(renderer, target, camera)`
draws the sky for such a side of a cube.

**Linux.** A browser that has only just started can answer once that it has no graphics card. The sample scene asked only once and then
built its land for 16 textures a shader, and most of it stayed black: now it asks again. And on a processor with few threads a shader
that fails no longer stops the group after its own.

**For hosts of 0.2.1.** Give `scene.fogNode` the weather's mist, or land stands out of fog and
rain. Multiply `scene.fog.color` by `weather.hemiDim()` in every frame, or far land shines under a
dark storm. Take `skySamples` from `skyQualityPresets()`: 160 to 200, where 44 to 64 were right
before. `textures.cirrus` needs two channels. `sky.createCloudCaptureMaterial()` draws the
upper half of the sky (`engine/cloud_panorama_map.js`). Gone: `sky.prepareOptimizedCaches()`,
`sky.invalidateOptimizedCaches()`, `sky.stormCanopyInfo`, `engine/sky_noise.js`,
`src/cloudgraph.js` and the uniforms `wallCloud`, `frameJit`, `lightCacheDirect`, `wispColor`,
`wispTint`, `wispStretch`, `wispScale`, `wispThreshold` and `wispFloor`. Without effect: the sky's
options `lightSamples`, `stormSamples`, `cloudPasses`, `densityCache`, `lightCache`, `blueNoise`,
`worldRayDir`, `stableCloudPhase`, `dirJitter`, `texSliceNoise`, `cloudMultiScatterFloor` and
`ringWispCurveHalf`, and the weather's `textures`.

See [engine/WEATHER.md](engine/WEATHER.md).

## 0.2.1 Three.js r186 update — 2026-09-12

Fix black/flickering normal-mapped faces on rotated instances by transforming
their tangents with the instance matrix. Preserve the original metal materials
and normal maps. Replace the native pipeline's whole-image ambient-occlusion
multiply with Three's material-level indirect-light occlusion, and correct the
denoiser's zero-visibility discontinuity. Share visibility with the existing
reflection geometry binding to retain the 24-texture limit.

Update the vendored Three.js runtime, TSL exports, loaders, postprocessing addons
and Basis transcoder from r184 to the stable 0.186.0 release. Use r186's soft PCF
filter and current normal-packing names. Preserve Eanpa's shared shadow uniforms,
bounded shader preparation, pass context, texture sampling and sleeping-light
attachment fixes; retire patches now supplied upstream.

The optional legacy reflection compositor now shares Eanpa's continuous-depth
tracer: r186's stock SSR stores ray distance in alpha, while this compositor
requires hit coverage for exclusive local/sky reflection ownership.

Fix the offscreen lighting diagnostic's underlying shadow-resize error: finish
resizing during the receiver pass that sees the new dimensions, so subsequent
static draws do not retain a destroyed depth-texture binding.

See [vendor provenance and migration notes](vendor/three/EANPA_PATCHES.md) and
[visual review, GPU checks and resource-stress limits](qa/review/three-r186/README.md).
The [fence reflection comparison](qa/review/fence-reflections/index.html) includes
the subsequent tangent and ambient-occlusion fixes with moving-camera validation.

## 0.2.1 CPU follow-up — 2026-09-11

Reuse native shadow-filter parameter nodes across receiving materials so the
renderer can share equivalent lighting buffers. The default Earth/Balanced
comparison performs about 65% fewer buffer-upload calls and 58% fewer uniform
comparisons, without changing visual quality or demonstration assets.

See [CPU measurements, resource-stress results and validation limits](https://github.com/SkyeShark/Eanpa-Sky/blob/main/qa/review/cpu-optimization-20260910/README.md).

## 0.2.1 follow-up — 2026-09-10

Correct the eclipse cylinder's center to match the displaced band. Keep valid
short shadow rays at the local solar tangent, removing the remaining water-only
lighting cutoff on the arc facing away from the temple. Smooth the existing
twilight handoff to the authored night illumination. Give the existing celestial
depth pass a suitable near plane to prevent distant land and water from producing
stripes. Local PBR
surfaces now receive the same moving eclipse shadow as the ring.

See [the Ringworld validation and visual comparison](RING_REVIEW_2026-09-10.md).

## 0.2.1 — 2026-09-10

Startup prepares independent GPU pipelines in bounded groups instead of waiting
for each one individually. Offscreen targets and native PBR now precompile with
the same attachment settings and pass context used by the first render.

The sky's 20-by-6 light-shaft/rain march uses GPU loops instead of duplicated
shader code. Reusable analytic noise functions keep the existing arithmetic;
32,768 GPU comparisons matched the original noise and FBM exactly. Cloud sample
counts, materials, weather options and the default Earth scene remain intact.

The loading screen reports the active preparation stage. See
[startup validation](STARTUP_REVIEW.md) for timings, cache conditions and the
remaining download/compilation costs.

## 0.2.0 — 2026-09-10

The standalone sky and weather overhaul, including the subsequent visual-review
corrections, is available in the [live demo](https://skyeshark.github.io/Eanpa-Sky/).

- Native PBR reflections combine screen-space geometry, a local probe and the
  sky environment. Motion/depth validation and skinned-mesh history address
  reflection stripes and jitter while preserving chrome and material response.
- Shared cloud shadows cover ordinary scene geometry. Cloud motion, weather
  transitions, sunset projection and shadow publication remain continuous.
- Cirrus and distant Ringworld clouds have revised structure and motion.
  Ringworld terrain uses eroded relief, corrected material projection and level
  seas; the daytime eclipse follows the observer and lights the band consistently.
- Rain uses local cloud coverage and arbitrary surface exposure. Sloped impacts,
  shelter-aware audio, wetness and puddles share the surface system. Moisture
  accumulates after local rain arrives and persists as the cloud moves away.
- The red giant retains animated plasma, finer surface detail and sunspots, with
  radiant flares on its limb and front. Moon fragments keep bounded clearance.
- Weather warmup, renderer resource ownership and shared sky caches reduce
  avoidable stalls and repeated work. Lighting, lightning and player contact
  fixes are included alongside the retained regression checks.
- GitHub Pages now deploys a checked runtime package through Actions. Editor and
  source duplicates stay in GitHub without consuming the hosted site's budget.

Validation includes 70 Node tests, numerical GPU contracts, visual captures and
normal-speed motion recordings. Shared sky/effects benchmarks include native
5090 runs and explicit CPU/GPU stress conditions; those simulations do not
represent a named lower-end device. Quality labels are workload targets, not
frame-rate caps. Startup compilation can still be expensive.

See [known limitations](KNOWN_ISSUES.md), the
[overhaul report](OVERHAUL_REVIEW.md), and the September
[8](REVIEW_2026-09-08.md), [9](REVIEW_2026-09-09.md) and
[10](REVIEW_2026-09-10.md) follow-up reports for evidence and scope.
