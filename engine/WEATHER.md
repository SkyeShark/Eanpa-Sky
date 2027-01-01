# Clouds and weather

How the sky's clouds are made, what each weather is, and how to change them or
add your own.

## Use

```js
globalThis.THREE = { ...WEBGPU, ...TSL };      // from 'three/webgpu' and 'three/tsl': the engine takes Three from here
globalThis.EANPA_NO_MRT = true;                // unless your scene pass has normal and metalrough targets
await import('./engine/sky_system.js');
await import('./engine/weather_system.js');

const sky = await makeSkySystem({ scene, textures: { stars, moon } });
const weather = await makeWeatherSystem({ scene, sky, opts: { strikeHeightAt } });
weather.wrapScene();                        // wetness, puddles and snow on your materials

weather.setWeather('storm');                // at once
weather.transitionTo('snow', 1, 45);        // a 45-second change; every value blends

// Your haze and the weather's mist in one fog (create it before the first render):
import { sharedGroundMist } from './engine/ground_mist.js';
scene.fogNode = sharedGroundMist(THREE).fogNode({ color, density });

// Every frame, in this order:
sky.update(seconds, camera);
weather.update(seconds, camera);
sky.applyToLights({ sun, hemi, fog: scene.fog });
sun.intensity *= weather.sunDim();             // or the land under a storm stays sunlit
hemi.intensity *= weather.hemiDim();
scene.fog.color.multiplyScalar(weather.hemiDim());
weather.snowLight({ sun, hemi });
await weather.prepareFrame(renderer, camera);
await sky.prepareCloudShadows(renderer, camera);
renderer.toneMappingExposure = sky.exposure;   // if you like: a camera set for the sky of the moment (ACES), and for snow in the sun
```

`strikeHeightAt(x, z)` returns the height of your ground. Lightning, tornadoes
and the dust wall stand on it, and the dust that a storm drives ahead of it follows it over hills and
through hollows. Without it they use y = 0. While a tornado, a dust devil or a dust wall is there it is asked about twice in every frame: look the height up in a map rather than cast a ray.

Wetness, snow, mist and cloud shadow add six pictures to a material (`material.userData.noPuddles` and
`noSnow` save one each). A browser gives a page 16 a shader unless it asks for more, and rich bark or
skin goes past that. So ask when you make the renderer:

```js
const adapter = await navigator.gpu.requestAdapter();
const renderer = new THREE.WebGPURenderer({ requiredLimits: {
    maxSampledTexturesPerShaderStage: Math.min(32, adapter.limits.maxSampledTexturesPerShaderStage) } });
```

On a card that has no more than 16, set `mesh.userData.noWet = true` before `wrapScene()`: that mesh keeps
its material as it is.

`stars` is a map of the whole sky with right ascension 0 in its middle, growing to the left, north
above; `moon` a map of its face. Load them like any other picture. The stars turn with
`sky.setTime(hours)` as on a night in late December. A host that knows its place and date says so:
`sky.setStars({ pole, sidereal })`, with the direction of the north pole of the sky and the local
sidereal time in hours.

## The weathers

| Name | What it is | See about |
|---|---|---|
| `clear` | open sky | everything |
| `fair` | fair-weather cumulus: flat grey bases, round tops | everything |
| `sunshower` | tall sunlit cumulus; showers fall from the largest. A rainbow stands opposite the sun while the sun is lower than 42° | 40 km |
| `overcast` | a closed, folded grey deck | 20 km |
| `fog` | drifting banks, thickest on the ground; tops of trees stand out of it, the sun a pale patch | 130 m on the ground, 400 m above |
| `rain` | low deck, steady rain | 4 km |
| `storm` | deep dark deck, heavy rain, lightning | 10 km |
| `stormfront` | a storm on the horizon that comes closer, passes over with a gust and a wall of rain, and becomes `storm` | everything in front of it |
| `tornado` | one dark storm base with an end, a turning wall cloud and a clear slot under it, a funnel with its debris against the open sky beyond | 26 km |
| `cyclone` | racing low cloud, rain nearly sideways | 2 km |
| `darkstorm` | a sealed, almost black sky lit by lightning | 2.4 km |
| `lightsnow` | a few slow flakes from a bright deck; a thin cover through which the grass shows | 3.5 km |
| `snow` | slow flakes; snow settles on open, level surfaces | 400 m on the ground, 650 m above |
| `blizzard` | driven snow, streaming low over the ground | 70 m |
| `sandstorm` | arrives as a wall of dust from where the viewer is looking; sand streams over the ground | 80 m |

Rain, snow and lightning belong to places in the world, not to the camera, and you
can walk out of a shower. Under separate cumulus it rains exactly where the sky draws
their showers, under a deck where the weather map is dense.

```js
sky.weatherAt(x, z);            // cloud over a place: 0 none .. 2 a thick one
sky.showerAt(x, z, y);          // 0..1: do the showers of the drawn cumulus fall there?
sky.sunCoverageDim(x, z);       // sunlight that comes through, 1 = all of it
```

`cirrus` as a cloud type shows a 22° halo around the sun, with sun dogs beside a
low one.

### A storm that rolls in

`setWeather('stormfront')` puts a storm on the horizon where the viewer looks, a
little to one side: a wall of towers that spreads into an anvil, with a flat dark
base and a shelf cloud at its foot. With `transitionTo` it grows there within nine
seconds, tower by tower. From its base a slate curtain of rain hangs down to the land, in shafts
with gaps between them, and hills behind its line fade into it. It comes closer, the shelf passes overhead with
a gust, the first drops fall under the line and the curtain a few hundred metres behind it, and after about five minutes
(three on a ring) the weather is `storm`. With the sun behind the viewer its towers are lit; against
the sun it is a dark mass with a bright rim.

```js
weather.stormFront.distance;             // metres to its line, negative once it has passed
weather.stormFront.distance = 6000;      // put it somewhere yourself
weather.stormFront.pace = 2;             // twice as fast
```

Another weather calls it off: halfway through the change the new clouds have grown, and the
storm fades within about 20 seconds, faster in a change shorter than 26 seconds; toward a clear
sky it is always gone when the change ends. `stormfront`
can be chosen again at any time. A storm that is still to come goes on from where it is; one
whose rain has already reached the viewer leaves, and a new one comes from the horizon.
`setWeather` with any other weather takes it away at once.

### The wind

One wind drives rain, snow, sand, clouds, the storms that roll in, and whatever a host moves with it. Each
weather brings its strength. Its direction is a westerly unless you ask for another:

```js
weather.wind.from = 90;      // it comes from the east: degrees of the compass, north is -z and east +x, as the sun goes
weather.wind.from = null;    // as each weather has it again
weather.wind.way;            // now, at the ground: unit vector [x, z] it blows to ...
weather.wind.speed;          // ... and m/s, for your own grass, flags and smoke
```

At the ground it turns there within some five seconds, aloft it takes fifteen: a sky must not swing round like a
flag. The next `stormfront` and the next `sandstorm` come from there, instead of from where the viewer looks; one
that is on its way keeps its course. A tornado goes with the wind, but passes the viewer at a distance. The trails of
the high ice keep their direction while they can be seen. To begin with a wind, give the weather `opts.windFrom`.

### Tornado

`setWeather('tornado')` lets one form 1 to 1.5 km ahead of the viewer. A block of
the storm's base sinks and turns, the funnel grows down out of it in about half a
minute, crosses the view, and after three to five minutes thins to a rope and lifts.
A change with `transitionTo` ends it the same way, and first of all: its storm stays closed above it until it is gone,
whatever clouds the new weather brings. `setWeather` takes it away at once.

No two are alike: chance makes it a `rope`, a `trunk`, a `pipe`, a `cone` or a
`wedge`. The viewer stands under its storm: the base runs across the whole view, and beyond
the funnel the open sky is a bright band below it. On one side a clear slot runs out to the
rim, on the other the rain falls. The funnel is pale on
the side that faces the light and dark on the other, and a sun lower than the rim of
the storm lights it from below. Give the weather your ground's colour
(`opts.groundColor`, linear) and the debris takes it.

```js
weather.tornado.spawn({ x, z, radius: 20, heading: 0, speed: 9, life: 240, kind: 'cone' });
weather.tornado.position;    // { x, z, radius, strength } or null
weather.tornado.dismiss();
```

One that you place with `spawn` lives its life in any weather. It hangs from the low
clouds, so it needs some: `storm`, `darkstorm` and `rain` suit it, among the cumulus of `fair` it brings a dark base of its
own, under `clear` nothing shows.

It is a picture and a position: it does not move your objects. `position` is
there for a game to act on.

### Dust storm

With `transitionTo('sandstorm')` it comes as a wall from where the viewer looks, a little to one side, or from where the wind
comes if you have asked for one, and reaches the viewer after about three quarters of the change. Dust is torn off the ground before it and runs ahead in low surges, up to some
500 m, a few metres high far out and tens of metres at the wall. They lie on your land (`strikeHeightAt`) and take in
whatever stands there by its distance and its height: the foot of a tree before its top. So the wall has no lower edge. The
haze of the land before it turns from the blue of the sky to dust, the nearer the storm the more, a wall that
hides the sun throws its shade on the viewer, and the head of the storm is its darkest part. All of this is one formula with the
mist: every material whose fog is the mist's (`scene.fogNode` above) has it, without a further picture in its pixels.
`setWeather('sandstorm')` puts the viewer into the dust at once.

### Dust devils

A turning column of dust, 15 to 40 m high, that lifts off hot, dry ground, wanders with the breeze for half a minute or so and
falls apart. They belong to dry, flat, open land, so your scene says once whether it is one, and then there is a switch,
off at first:

```js
const weather = await makeWeatherSystem({ scene, sky, opts: { strikeHeightAt, dustDevils: true } });    // builds what draws them
weather.dustDevils.enabled = true;     // the first one rises within a few seconds, in view; later ones every minute or two
weather.dustDevils.enabled = false;    // one that stands falls apart as it always does
weather.dustDevils.missing;            // null, or what the day lacks for one:
```

`'sun'` (it is lower than 25°), `'snow'` (it lies on the ground), `'dry'` (it rains, or the ground is wet), `'calm'` (too much
wind, or a storm is coming), `'clear'` (the sky is grey). Where things are built, say so:
`dustDevils: { clearAt: (x, z) => true or false }`; none rises there or walks into it. `weather.dustDevils.spawn(camera, { x, z })`
sets one yourself, also while the switch is off, if the day allows it. `opts.dustColor` is the colour of the dust, also in a dust storm: of its wall and of the air inside. In the sample
scene the box "Dust devils (hot, dry days)" is the switch, or `&dust-devils=1` in the address.

### Snow with thickness

Snow is painted first: projected from above, like the puddles, on everything the sky can see,
also on narrow and small things (a sill, a rail, the flank of a stone). The first flakes lie apart
as fine as salt, gather into clumps and close within half a minute. From a face steeper than some fifty
degrees it slides as a whole: up to there it is closed, from there on it is bare. (Around the viewer single faces of up to 66 degrees are
white where the ground as a whole holds snow.) A thin thing whose material shows
both its sides (a tin roof, a blade) is white above and stays bare below. Out of that
paint grows a sheet with real depth wherever there is room for
it: ground, roofs, walls, cars. No surface has to be named. At eaves, on wall tops and along a
car's roof it ends in a round rim; toward steep places it dives back into the paint. What is
hardly higher than the snow is deep is swallowed: stones become mounds, steps become waves.
Under a roof the ground stays bare, and around the stem of a dressed tree lies a shallow well. `lightsnow` lays about 1 cm, `snow` 25 cm, `blizzard` 45 cm.
Afterwards it melts, in three minutes to a quarter of an hour.
```js
const { snow } = weather;
snow.depth;                                    // metres on open, level ground now
snow.limit = 0.4;                              // your own limit; null: each weather's
snow.rate = 2;                                 // twice as fast
snow.thaw = 0;                                 // it stays, also under a clear sky; 1 melts it
snow.set(0.2);                                 // lay it at once, in any weather
snow.step({ x, z, heading, side: 'left' });    // a boot print; heading like rotation.y, 0 looks along -z
snow.roll({ from: { x, z }, to: { x, z }, width: 0.22, tread: 'tyre' });
snow.addPresser(mesh);                         // whatever this touches is pressed down
await snow.warm(renderer, camera);             // behind your loading screen: builds its shaders, or the first flake stops the picture
snow.depthAt(x, z, y); snow.standAt(x, z, 1, y);    // how deep it lies, how high a boot stands in it. y: the height of the feet, for somebody who may stand under a roof
snow.dressPlant(tree); snow.shake(tree);       // snow on boughs, and off again
snow.capBuilding(house, { except });           // wall tops, terraces and roofs show their snow from afar as well
```

The sheet stands at its full depth for some 8 m around the viewer and sinks slowly to the paint until 19 m;
beyond it only the paint lies on your
materials (`wrapScene`), where it takes one texture. The two have the same lumps, colour and
light. Tracks and prints go on in the paint for another 40 m, and what is lower than the snow is
deep lies in it there too: steps turn into a slope and are lit as one, small stones vanish, a wall stands in the snow
and not on it (as far as the rain's picture from above reaches, some 70 m). A material with
`userData.snowCaps = true` wears caps out there as well: for smooth, rounded things (a cactus, a
statue), whose faces agree about their normals at every seam. Beyond the picture from above
`userData.snowFloor = (positionWorld) => height` says what lies below a place, for a great staircase
that is to turn into a slope from afar as well, and `userData.snowSteps = { rise: 0.2, run: 0.3, toward: [0, 1] }`
how large its steps are and where it goes down to (x, z): farther off than a pixel can show them, thin snow lies on them evenly. `snow.capBuilding(group)` puts snow with thickness on
what is built, for every distance: a lid on each level top of 12 cm and more, with a round rim where it goes down beyond it. It is worked out
once, from the group as it stands when the first snow lies; hand it over before your shaders are compiled, and mark with `userData.noSnowCap` (or name in
`except`) what shall wear none, above all stairs. Things that move need a word: give them to `addPresser` if they plough through the snow, or `userData.noSnow` if they
should take no part in it. `dressPlant` is for single trees (a trunk and instanced leaf cards), for example
those of [SeedThree](https://github.com/SkyeShark/SeedThree). A planting of instanced copies has bodies
of snow too: `const wood = snow.dressPlant(model, { copies: 500, into: group })` for a model that nobody
draws, then `wood.lay(level, matrices)` whenever other copies show that level. Far ones get the paint. Rocks go the same way with
`rock: true`: each wears one closed cap with a round rim, made from its own shape (`engine/snow_on_stones.js`), as thick on a large copy as on a small one; those close by are measured one by one, as they
really lie. It works for a single stone in the scene as well. Whoever draws copies marks his meshes with `userData.snowCapped = true`: then they are no ground for the sheet, and their paint goes as the cap comes
(`src/laid_snow.js` and `src/terrain_real.js` do it for the sample scene's rocks). A crown of leaf cards from anywhere wears closed, rounded bodies of snow on top of its boughs, with gaps between them; its
leaves are white above and keep their colour from below. Leaves whose own shape says little about where snow rests (a head of single
spikes) can name the places: `leaves.userData.snowSeats`, x y z after x y z in the mesh's space, or a
function that gives them; one to three centimetres apart is right. Such a plant wears closed bodies of snow there and nothing anywhere else, so name
the places on its wood too: within a hand's breadth of wood they become loaves along the boughs, which run into each other in the forks,
elsewhere single lumps between the blades. (`engine/snow_bodies.js` makes both from the points alone.) On a trunk an empty list means that nothing
rests on it (a ribbed cactus, whose snow lies on its spines). It takes a fence, a railing or a bench as well: every level top narrower than
22 cm gets a ridge about as high as it is wide, which the snow on the ground would leave out. Without snow
it draws nothing.

Dress plants before you compile shaders and before you hand out light. At that moment their leaves get the shader that can turn white, and
`snow.meshes()` holds a stand-in, one tiny hidden face, for every kind of body to come. A host that walks through its scene once, to give every material an
`envMap` or the shadows of the clouds, meets the snow on plants there; all plants wear the same material. (A plant dressed later takes its
`envMap` from the snow on the ground.) (SeedThree asks three for a class that
r186 no longer exports: `qa/three-for-trees.mjs` shows the import map that helps.)
`opts.snow` sets its size (`engine/quality_presets.js`), `limit`, `rate` and `thaw`;
`opts.snow.enabled = false` leaves only the paint.

## How the clouds work

- **Shape** (`engine/cloud_shapes.js`): cumulus are heaps of bulbs, stored as the
  distance to their surface in a small volume; two more volumes hold rounded
  lumps for the relief. All are baked once per page. Broad decks and the coming
  storm are formulas on top of the same lumps; the rolls and cells of a deck are baked into
  the weather map (`engine/deck_pattern.js`). Where a cumulus is small, old or thin
  it holds less water, drifts apart in rags and is frayed by fine threads.
- **Density, light and the walk along a ray** (`engine/cloud_volume.js`). The ray
  strides by the distance that is known to be free, closes in on the surface from
  both sides, and then looks at the same depths behind it as every other ray. The density between
  two looks is summed up exactly, and the light is looked up at a few places, each in the middle of an
  equal share of what the ray sees.
  A small pass before it finds how far the air is clear for each block of 8 × 8
  pixels, and the rays of the block start there.
  Lumps smaller than a pixel fade to their average. Edges are therefore smooth
  without dither, and no frame holds anything of the frames before it.
- **Tornado** (`engine/funnel.js`, `engine/column_pass.js`): the funnel is a part of
  the cloud. Above the cloud base it is drawn with the clouds, below it by a pass
  in front of the land; both share one density, so there is no edge between them.
- **Ground mist** (`engine/ground_mist.js`): one formula for the sky and for your
  objects, so a hill fades into the grey that stands behind it. Its banks are plane
  waves with a known mean along a ray: no steps, no noise. The rain of a coming storm
  (`engine/rain_curtain.js`) goes the same way, through your `scene.fogNode`. The dust that a storm drives ahead of it belongs to the same
  formula: five surges, one behind the other, whose share of a ray is known exactly. How high the land lies under a thing is
  looked up at its corners, in a small map that is filled while the wall grows.
- **Rain and snow** are one mesh of soft strokes, each as long as a drop travels while
  a shutter is open; close ones are out of focus. `engine/ground_drift.js` adds what
  a gale drives along the ground.
- **Performance tier** (`engine/cached_cloud_display.js`): the same clouds, drawn
  into a panorama of the upper sky a few rows per frame. A tornado or a coming
  storm moves too fast for that, so the clouds are drawn live while one is near.
- **Ringworld**: the deck follows the ring and hangs lower, so its clouds, lumps and
  storms are smaller by the same measure (`sky.cloudUnit`). Rain shafts seen from afar and the
  rainbow are left out there; its rain falls around the viewer.

### Cloud settings

A cloud preset or a weather's `over` may set:

| Setting | Meaning |
|---|---|
| `largeT`, `largeA` | threshold and gain on the weather map. A lower `largeT` covers more sky |
| `start`, `height` | base above the ground and depth of the layer, in metres. Separate cumulus never stand much taller than they are wide: above some 840 m (at `cellScale` 1) only a smaller `cellScale` makes them taller |
| `cellK` | 1 = separate cumulus, 0 = one broad deck |
| `cellScale` | above 1 = smaller clouds, closer together |
| `relief` | metres between the highest and the lowest part of the underside |
| `lumpK`, `fineK` | how far large and fine lumps stand out, 1 = as in nature |
| `edge` | metres from clear air to solid cloud |
| `foldK` | 1 = long soft folds, as on a deck, instead of round lumps |
| `scudK` | 1 = the underside hangs in shreds; from 0.55 on hardly any stretch of it is even |
| `rollK` | 1 = a deck breaks into long rolls and round cells, thin and bright along the seams between them (`deck_pattern.js`) |
| `finalMul` | density. 0.24 is a real fair-weather cumulus |
| `wispOn`, `wispStrength`, `wispOpacity` | ice trails high above (the clouds `cirrus`): 0 without them, and how much light they stop |

### Weather settings

`visibility` (metres), `mistTop` (height over which mist thins), `mistTint`,
`mistBanks` (0 even, 1 in banks with a thick layer on the ground), `hazeDist` (how far clouds stay clear), `rain`,
`snow`, `sand` (what falls), `wet`, `windK`, `lightning`, `tornado`, `front`, `sunDim`,
`cloudSun` (sunlight that reaches the clouds), `grey`, `dark` and `horMul` (how the sky's
colours change), `under` (light in the air below a closed deck, as a share of the horizon's:
a far deck fades into its own grey and not into bright sky), `far` (light of the haze before far
land, as a share of a clear day's) and `farFall` (how fast that haze darkens the higher the land
stands, for a storm whose sky is pale at its foot alone), `virga` (rain that dries up on
its way down and hangs from the cloud in streaks).

## Look at a weather

`qa/weather-look.html` shows the engine's sky over open ground with a road, poles
and a barn for scale. Open it through the local server:

```
http://127.0.0.1:8378/qa/weather-look.html?weather=storm&tod=16
```

`qa/snow-look.html` is a small page of its own for snow: a shed, a wall, steps, a car, prints
and tyre tracks under a plain sun, without the sky (`--page qa/snow-look.html` below).

`qa/weather-look-run.mjs` renders a list of views to pictures or clips in a hidden
browser and measures each pass on the GPU:

```sh
node qa/weather-look-run.mjs views.json out-folder
```

```json
[
  { "name": "storm_noon", "weather": "storm", "tod": 12, "yaw": 75, "gpu": 40 },
  { "name": "fair_drift", "weather": "fair", "tod": 15, "clip": { "seconds": 6, "fps": 30 } }
]
```

`--soft` draws on the processor instead of a graphics card, for a quick look at small
pictures (add `"query": "&lean=1"` to a view). The full demo (`"page": "demo"` in a view) can be
drawn that way too, with every material: it needs minutes to start and seconds for a frame, so
its views say `"frames": 6`, whole frames to draw, instead of seconds to wait. In the page's console,
`look.shadowCheck()` compares the shadows on the ground with the clouds above them, and
`look.historyCheck()` proves that a frame holds nothing of the frames before it, and
`look.clearWayCheck()` that the pass which looks ahead changes nothing in the picture.

Compare a weather with photographs of the real one, taken from the same kind of
place at the same time of day, and look at it from three sides: toward the sun,
away from it and across.
