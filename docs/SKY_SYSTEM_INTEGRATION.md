# Fitting the sky into a scene

What each weather is and how to change one: [WEATHER.md](../engine/WEATHER.md). This page
covers cloud shadows, fog, eclipses and the Performance tier.

## Cloud shadows on scene geometry

Cloud shadows do not need a terrain object, terrain name, height callback, or
Eanpa temple. They attenuate the celestial direct light on PBR materials in the
scene supplied by the host. Below a separate cumulus the light of the sky loses
about a quarter as well, because the cloud also covers the bright glow around the
sun. Emissive materials and local lamps keep their own lighting response.

```js
const sky = await makeSkySystem({scene, textures, opts});
sky.applyToLights({sun, hemi, fog: scene.fog});
sky.wrapCloudShadows(scene);

// In the host's serialized frame, before any scene or reflection captures:
sky.update(timeSeconds, camera);
sky.applyToLights({sun, hemi, fog: scene.fog});
await sky.prepareCloudShadows(renderer, camera);
renderer.render(scene, camera);

// Register later-loaded buildings, props, or terrain once after adding them:
sky.wrapCloudShadows(loadedObject);
```

Standard and Physical materials retain their native lighting, maps, and alpha
tests. Meshes may share materials. `object.userData.noCloudShadow = true` opts a
receiver out; celestial meshes use this because clouds already occlude their
view rays. Custom lighting shaders can use `sky.tslCloudShadow(positionWorld)`
to multiply their celestial direct light.

The expensive density integration is shared in a camera-centred 6,144-metre
map, refreshed at 10 Hz. Receivers project their actual world position along
the light direction onto its reference plane. That plane is a coordinate
system, not a terrain proxy: a roof 200 metres up samples a different cloud
column from the ground directly below it. Each material then uses one filtered
texture lookup, and a second while a new map fades in over the old one. Another, coarser field of 24,576 metres (12,288 on a ring) in the
same texture takes over beyond the first one's border, so the hills on the horizon
lie under the shadows of the clouds above them. It is refreshed every two seconds,
in a frame in which the first one rests, and mirrored beyond its own border.
Above the cloud deck, attenuation fades out. Within-cloud receivers use a
height-weighted column approximation.

Dispose the sky when replacing it. This releases its shadow target/material
and restores the material lighting hooks it owns. Call wrapping before shader
warmup, and call preparation in the same serialized frame as other GPU passes.

The standalone ring also has a distant cloud sheet on the curved band. Its
coverage is evaluated into a mipmapped cylindrical atlas at 5 Hz and shared by
the visible sheet and the band's celestial-light attenuation. The ring owner
calls `await ring.prepareFrame(renderer)` before rendering. Local buildings and
props still use the ordinary world-space shadow map above; the band's near
section receives that local field too.

`opts.cloudShadowResolution`, `opts.cloudShadowExtent`, `opts.cloudShadowFarExtent`
(0 leaves the distant field out) and `opts.cloudShadowRefreshSeconds` configure the
shared map. A capture failure
restores renderer state and retains the last complete map. No scene-wide
material scan or cloud march runs for each receiver on each frame.

Cloud visibility and the map use the same wind, extinction, celestial light
direction, weather transition, and high-cloud field. Cirrus uses a periodic
texture from `assets/weather/cirrus_ice_trails.png`: how much light the trails (red)
and the thin veil between them (green) stop, looking straight up. Supply
`textures.cirrus` to override it, with both channels; a grey picture would count
twice. A supplied texture remains host-owned.

## Fog

The weather has its own mist: rain haze, fog, snow and dust. The sky draws it, and
your objects need the same one, or hills stand out against the grey behind them.

```js
import { sharedGroundMist } from './engine/ground_mist.js';

const shared = (value) => THREE.uniform(value).setGroup(THREE.renderGroup);      // (one for all objects, not one for each)
const color = shared(scene.fog.color), density = shared(scene.fog.density);
scene.fogNode = sharedGroundMist(THREE).fogNode({ color, density });
```

Your own haze stays: `density` is that of an exponential-squared fog measured from
the viewer. Create the node before the first render. The mist adds no texture to
your materials. Transparent materials that blend premultiplied colour should set
`fog = false`, as Three's fog does not fit them.

The page has one mist. With two skies at a time, give each its own, or the fog of one
scene stands in the other: `makeSkySystem({ scene, opts: { mist: makeGroundMist(THREE) } })`,
and build that scene's fog from `sky.mist`.

## Ring eclipses on local surfaces

The standalone ring registers `sky.setSolarOcclusion(position =>
ring.solarVisibilityNode(position))` before material warmup. This applies the
same analytic cylinder shadow to each PBR receiver and the visible band. It
adds no shadow texture, geometry search, or capture pass. The ring's geometry
center, rather than the imported group's pivot, defines the cylinder. A radial
roundoff tolerance retains zero-length surface exits at the local solar tangent;
discarding short rays here incorrectly lights sea-level water. The authored
night lighting remains in place, with its handoff blended over the last 0.05
of solar elevation sine (about 2.9 degrees) before the local observer's sunset.

With this hook installed, `applyToLights` leaves the daytime key at its normal
intensity; the material shadows each surface. `solarVisibility` still controls
the observer's sun disc, and `solarSkyVisibility` controls the surrounding sky
and ambient fill. Moonlight and local lamps retain their separate response.
`object.userData.noSolarShadow` opts out independently of cloud shadows. Use
`setSolarOcclusion(null)` to detach the occluder; adding/removing the hook
invalidates the registered shaders once.

The standalone celestial geometry layer uses its own camera/depth buffer. Its
Ringworld near plane is 20 metres, keeping metre-scale shoreline depth distinct
ten kilometres away. The first-person camera remains at 0.18 metres; framing,
zoom, and the local reflection depth convention are unchanged.

## Mirrors and the light of the sky

`await sky.bakeEnv(renderer, { width, height })` draws the whole sky with its clouds as a panorama, for the light on the
land. It is a few hundred pixels wide: right for rough things, too soft for a mirror. A mirror wants a cube of what stands
around it. `sky.bakeView(renderer, target, camera)` puts the sky into one side of it, sharp, for a camera of 90 degrees and
a square target of half floats without depth; copy that into the cube and draw the scene over it. `bakeEnv` must have run
once, its pipeline is used again. `src/mirror_probes.js` does all of this for a scene.

## What stands still

With a sky, shadows and reflections a scene is drawn several times a frame, and three.js prepares every mesh anew each
time. In the sample scene that was most of the processor's work, whatever the quality of the sky, for some two hundred
draws of which nearly none had changed. With the vendored three, tell it what stands still:

```js
import { standStill } from './src/standing.js';
standStill(temple, 'temple', (object) => object.name === 'gate');      // everything below it, except for what moves
standStill(rocks, 'rocks');                                            // a set of its own: this one changes as the viewer walks
```

The draws of a set are then recorded once for each pass and replayed with one call. Nothing has to be said when
something does change, a colour, a picture, the number of instances, a place: it is noticed, drawn as always and recorded
anew. What cannot be recorded, glass or a mesh with an `onBeforeRender()`, is drawn as always without a word. Put into one
set what changes together. Your own values that change in every frame belong into a shared group,
`uniform(0).setGroup(THREE.renderGroup)`, or their set is hardly ever recorded. The rules are in
[vendor/three/EANPA_PATCHES.md](../vendor/three/EANPA_PATCHES.md) under `object.standing`. Snow that lies on copies joins
their set: `snow.dressPlant(model, { copies, into, standing: 'rocks' })`.

The sets are drawn in the order in which the scene is gone through, and after those the ones that are named in
`renderer.standing.last`. Name there what all the rest stands on: land that is drawn first is shaded below every house and
tree, for nothing.

## Performance cloud display

The existing three presets remain. Performance uses a periodically captured
cloud panorama; Balanced and High retain the current-frame volumetric pass.
Only the displayed cloud layer, including its distant atmospheric shafts, is
captured. Sun, moon, star, ring, day/night authority, weather transitions,
lightning, rain particles, surface impacts, puddles and cloud-shadow maps keep
their independent live updates. Cloud-shadow receivers still use their world
positions; no terrain identification or demonstration assets are involved.

`skyQualityPresets().performance.cloudDisplayCapture` supplies a 4096 × 640
HDR panorama of the sky above the horizon, with more rows near the horizon, where
clouds are small and many. A filtered distance moment goes with it. It is drawn in
40 horizontal bands, one per host frame, refreshed every nine seconds and blended
continuously over nine. The capture uses the same clouds and the same walk along
the ray as the live modes; the panorama has about 11 pixels a degree, where a
1080p view 62° high has 17.
Significant weather, sun-direction or observer
changes shorten the cadence and remaining interpolation to about three seconds
without jumping the blend weight. The next capture can start as a fade finishes.
A capture freezes its uniforms until every band is
complete. It publishes only then; unfinished bands never appear on screen or
in an environment bake. The first full capture completes during shader warmup.

While a tornado or a coming storm is near (`sky.needsLiveClouds`), the clouds are drawn
live at the Balanced size and faded over to: those move too fast for a picture that is
seconds old. The panorama is kept up to date behind them, since reflections are made
from it, and takes over again 10 to 20 seconds after they have gone, once every
picture of it that still shows is a sky without them.

The display looks up a world ray, so camera rotation remains immediate. Between
captures, integrated wind, cloud stretch and observer
translation approximately reproject the image using its visible cloud distance.
The extra R16F channel stores a premultiplied distance moment so filtering at
clear edges does not collapse depth toward zero. The distances are spread over
some degrees in a small second picture, so a rim moves with its cloud. Current light colour and eclipse
visibility affect radiance immediately; lightning adds a transient spatial
flash. Reflection bakes sample the completed cloud images without that flash,
then use the existing native PMREM convolution and stable environment target.
Local screen-space reflections retain their normal per-frame geometry and PBR
response. The Performance environment refresh budget is 8 seconds,
with earlier refreshes for weather/time changes in the standalone host.

This trades fine angular detail, exact multilayer parallax and continuously
evolving cloud shape for less repeated ray marching. Fast travel, close cloud
fly-throughs and abrupt weather cuts suit the live modes better. Cloud shadows
use the true current density field, so their cadence remains 10 Hz; approximate
display reprojection can leave a spatial mismatch. One depth per ray cannot
reconstruct multiple intersecting layers, and fine erosion between captures is
interpolated rather than evaluated live. The three RGBA16F plus R16F captures
consume 75 MiB at the default size. Hosts can lower the capture size
through the option above at the cost of visibly softer clouds.

The standalone sky factories forward these options to `makeSkySystem`.
`makeSpatialCloudPass` owns the display and its targets:

```js
const display = makeSpatialCloudPass(THREE, renderer, camera, {
    div: quality.cloudDiv,
});
display.attach(scene, sky); // before the first sky.bakeEnv()
await display.compileAsync();

// In the host's serialized frame, after updating sky/weather uniforms:
await sky.prepareCloudShadows(renderer, camera);
const behind = await hostReflectionPipeline.look?.();
await display.render(behind);
await hostReflectionPipeline.render();

// Dispose the display before replacing its sky.
display.dispose();
sky.dispose();
```

`behind` is optional. It is a small picture over the whole screen, of this frame and
from the same camera, with one texel for a block of pixels (RG, 32-bit floats): green is
above zero where anything of the sky shows in that block. Clouds behind the others are
not worked out, and what is seen of the sky stays the same to the last digit. The
pipeline in `src/` draws where everything stands before all else and hands such a picture
out with `look()`, or null while something that can be seen through stands in view: a
`transparent` material that writes depth, glass with `transmission` or a `backdropNode`, or
one whose shader leaves out pixels by itself (a `Discard()`; `alphaTest`, `alphaHash` and
`maskNode` are cut there as well). A decal, pulled nearer by its `polygonOffset`, lies on
something and does not count. What is farther away than 12 km counts as sky: the clouds
stand in the picture on a shell of 30 km, and a planet behind them lies behind them.
Nothing may be moved between `look()` and `render()`.

Custom hosts can instead import `makeCachedCloudDisplay` from
`engine/cached_cloud_display.js`, register it with
`sky.setCachedCloudDisplay(display)`, await `display.ensureReady()`, call
`display.update()` once per frame, and composite
`display.sample(worldDirection, observerPosition)` as premultiplied cloud RGBA.
The panorama holds no mist: lay it over with
`sky.tslUnderMist(rgba, worldDirection, observerPosition)`, or fog, snow and dust
end at the horizon. While `sky.needsLiveClouds` is true, draw the cloud dome itself:
a tornado or a storm line in a panorama is seconds old. `display.stats.oldestTime`
says when the oldest picture that still shows was taken, so you know when to return.
Keep capture/render work serialized on the renderer. Detach with
`sky.setCachedCloudDisplay(null)` and dispose the display when changing paths.
The provider exposes capture counters through `stats`; the spatial adapter
exposes them through `captureStats`.

This implementation uses Eanpa's existing cloud shader rather than copied
third-party rendering code. The scheduling approach follows the general
separation of cloud display, shadows and time-sliced environment capture
described in [Epic's volumetric-cloud documentation](https://dev.epicgames.com/documentation/unreal-engine/volumetric-cloud-component-in-unreal-engine).
