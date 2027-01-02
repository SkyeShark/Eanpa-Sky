# Three.js r186 and local renderer changes

The standalone vendors stable **three@0.186.0 (r186)**, verified against npm's
`latest` tag on September 12, 2026. Core, WebGPU, TSL, addons and the Basis
JavaScript/WASM transcoder come from the same integrity-checked package.
[UPSTREAM.json](UPSTREAM.json) records provenance and upstream file hashes.
The [MIT license](LICENSE) belongs to the Three.js authors.

Migration references: [r186 release](https://github.com/mrdoob/three.js/releases/tag/r186)
and [r184 → r186 migration guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide#184--185).
The previous reviewed Eanpa renderer is preserved at commit `c8a3571`.

## Retained patches

- Instancing transforms `tangentLocal` with the forward instance matrix,
  alongside the inverse-transpose normal transform. The vendored r184/r186
  paths omitted this step. A rotated instance could make its normal and
  unrotated tangent parallel, producing NaNs in the normal-map basis and
  solid-black PBR faces that changed with the camera. This retains authored
  normal maps and instancing. `qa/instanced-tangent-contract.js` compares native
  normal-mapped lighting against ordinary meshes across 15 rotation/scale and
  uniform-buffer/static-attribute/dynamic-attribute cases.
- Instance matrices go to the shader as vertex data as long as the geometry
  leaves room for them (eight buffers, sixteen attributes), they are brought up
  to date before every object instead of once a frame (a host may pack them anew
  for each view), and uniform arrays are named by their order in the shader
  instead of a running id. Before, the text of every instanced mesh
  was its own: a scene compiled the same large programs once for each group of
  rocks or plants, and once more when they were drawn after a warm-up. Covered by
  `tests/instanced-programs.test.mjs`.
- Such instanced meshes also share the finished shader itself (`instancesShareShader`,
  `ofObject`): it is written once for a material and a layout of geometry, and the
  matrices and colors of the mesh at hand are asked for as it is drawn.
- A shader is remembered by the format of its target and its outputs
  (`RenderContext.shaderKey`), not by the context's id. The id also counts how deep
  the renderer is nested, so everything that `compileAsync()` had written for a pass
  was written again when a pipeline first drew that pass.
- `TextureNode.clone()` preserves the explicit `updateMatrix` policy. Screen
  buffers and PMREM samples must not regain per-object UV matrices through
  sample/LOD chains. Covered by `tests/texture-node-policy.test.mjs`.
- PCF and point-shadow filters share map-size/radius references per `LightShadow`.
  This retains the CPU submission optimization while using r186's own filtering
  equations and samples. References stay live across resize and replacement;
  separate lights remain independent. Covered by `tests/shadow-filter-uniforms.test.mjs`.
- `ShadowNode` initializes its shadow target before depth views are bound, so
  waking a zero-intensity light cannot replace an already-bound attachment.
  A map resize also bypasses the once-per-frame shadow guard: deferring the
  resize after a second receiver pass records its dimensions can leave static
  receivers sampling a destroyed depth view on the next frame. The unchanged
  size retains the normal update cadence. Covered by the shadow-filter unit
  test and `qa/shadow-uniform-validation.mjs` GPU readbacks.
- `Renderer.compileAsync()` builds node graphs sequentially and prepares four to
  sixteen driver pipelines concurrently (half of the processor's threads), in a queue
  that slides: one slow shader does not hold up the others. It drains outstanding work on success or
  failure, restores precompile flags across exceptions, yields cached work on an
  8 ms CPU budget, and visits visible objects outside the current frustum.
  Offscreen depth/stencil settings match the actual target. The r186 progress
  callback is retained.
- `Renderer.overlapCompilations()` is new: until the function it returns is called,
  `compileAsync()` comes back as soon as the driver has been asked for its last
  pipeline, so one pass is written while the driver works on the ones before. That
  function waits for all of them and reports a failure. `compilationsOverlap` says
  whether one is open. Covered by `tests/async-compilation.test.mjs`.
- `object.standing` is new (`StandingSets`, `renderer.standing`): meshes that carry the same name there are a set
  that stands still. The draws of a set are recorded once per pass, in a render bundle, and replayed with one call;
  before, three prepared each of them anew in every pass of every frame. Before a replay all that a recording depends
  on is looked at. What is known is compared: which meshes are shown, with which matrix, geometry, number and list of
  instances, every property of their materials, their pictures and how they lie, the light around the scene, the values
  that a host sets itself, what is bound, and what another view has written there since. What a node works out for each
  mesh (`onObjectUpdate()`, `reference()`) is asked as three asks it, and compared as well; one that says `inTurn = true`,
  for marks that hardly ever change, is asked for one mesh in eight a picture. Another `standingVersion` of a
  mesh has its set recorded anew, for whatever reason. A set of which something has changed is drawn as always, in the
  same frame, and recorded anew once it has been still for two; the longer it does not come to rest, the longer it is left
  alone. So what changes together belongs into one set, and values that change from frame to frame into `renderGroup` or
  `frameGroup` (`uniform( 0 ).setGroup( renderGroup )`).
  What cannot be known beforehand is never recorded, but drawn as always: meshes that are transparent, skinned, morphing
  or batched, have several materials, a `renderOrder`, a stencil or a callback of their own (`onBeforeRender()` ..),
  materials that read what is drawn already or whose look depends on the order of drawing, and passes with a function of
  the host's (`setRenderObjectFunction()`), unless that says with `standing = true` (or a function that answers for a
  material) that it goes by the mesh and its material alone. If anything else in a pass depends on the order, a sky that asks for no
  depth, say, all of it is sorted and drawn as three does.
  Meshes of a set are not culled. Who looks is no part of a recording: the six sides of a cube have one together, and a
  host that draws several cubes with one camera names the one it draws in `camera.standingView`. A view that nobody has
  looked through for a minute is forgotten. After some hundred pictures a set is recorded anew, since something else may be
  near by then. `standing.last` names sets that are drawn after the others; the scene's background comes before all of
  them. `standing.enabled = false` switches all of it off, `standing.stats` counts. Covered by
  `tests/standing-sets.test.mjs`, which compares every draw with and without it, and `tests/standing-hosts.test.mjs`,
  which does so for some thirty habits of hosts.
- `Renderer.leavesOutPixels( material )` is new: whether the finished shader of a material leaves out pixels, wherever that
  comes from (`alphaTest`, a mask, a `Discard()` in one of its nodes), or `undefined` as long as nothing was drawn with it.
- `VelocityNode` keeps the camera's view of the frame before in the render group, like the projection beside it. It
  was written into the buffer of every object, in every frame.
- Values that all objects share (`renderGroup`, `frameGroup`) stand in the group of every material. What was seen of one
  last is kept with the value itself, and a group only asks whether it has that (`UniformsGroup.updateShared()`); before,
  a scene of fifty materials asked what kind each is, and compared it part by part with its own list, fifty times in every
  pass. And a value is asked once what kind it is, not in every update (`uniform.kind`).
- Jobs for the card are handed over together (`JobQueue`, `renderer.backend.jobs`). Every pass is a job of its own, and each
  that is handed over by itself costs the browser and the driver a fixed amount of work, however little there is in it. They
  wait for each other until a value is written that one of them still needs, until something is uploaded, read back or thrown
  away, the picture on the screen or in a headset is drawn, or a host uses the device himself (his calls are caught), and at
  the latest until the task ends; never more than sixty-four. A pass that replays a `BundleGroup`, or uses what three.js has
  not made (an `ExternalTexture`, a frame of a film), does not wait at all. The card refuses everything that is handed over
  with a faulty job: after the first fault each goes by itself, and the console says so. Only a host who kept a copy of
  `queue.submit` from before the renderer was made has to call `jobs.handOver()` before he uses it. In the sample scene
  thirty-one jobs a picture go in three parts. `jobs.together = false` hands over each by itself, `jobs.stats` counts. Covered by
  `tests/jobs-together.test.mjs`, and by `tests/jobs-hosts.test.mjs`, which runs forty programs of hosts both ways on a
  card that takes the rules of WebGPU seriously.
- Numbers of one buffer that lie at most 64 apart are written in one go, in the groups that three.js packs itself.
- `BloomNode` has materials for each direction of its blur. One for both had its direction written ten times a picture.
- The builder writes the same shaders with less housekeeping: a node that is known by nothing but its own number no longer
  looks itself up (`Node.getShared()`), notes on nodes are kept in a `Map` that goes with the builder instead of a `WeakMap`,
  and children are listed without a description of each (`Node._listChildren()`). The start of the sample scene needs a
  quarter less of the processor, and its programs are the same to the letter. Covered by `tests/shader-builder.test.mjs`.
- `PassNode.compileAsync()` uses the rendering context, target format, layers,
  override material and lighting system of its actual draw. State restores on
  failure as well as success.
- WebGPU render-pipeline validation scopes close before awaiting driver work,
  preserving error ownership across overlapping compilations. The r186 shared
  descriptor reset and shader diagnostics are retained. Compiler/pass cases are
  covered by `tests/async-compilation.test.mjs`.
- `textureCubeUV` remains exposed through TSL for Eanpa's box-projected local
  probes. The implementation is r186's own PMREM sampler; only the export is
  retained. This avoids per-material PMREM wrappers and preserves shared probe
  texture bindings, explicit world directions and atomic probe publication.

## Superseded patches and application migration

r186 provides the MRT `blendModes` repair, restoration of light lists after
shadow renders, precompile shadow suppression, and shared skeletal history.
Their r184 backports are removed. The skinning regression test now exercises
r186's TSL callback instead of the removed `SkinningNode` class.

The application selects `PCFShadowMap`, since r186 removed `PCFSoftShadowMap` and
made PCF soft. Normal MRT writers use `packNormalToRGB` / `unpackRGBToNormal`.
Native PBR, PMREM filtering and the other upstream r186 improvements remain in
use; application quality presets and scene assets are not reduced.

The vendored SSR addon is stock r186. The optional `legacy_reflections` diagnostic
compositor needs radiance plus hit coverage, whereas r186 SSR outputs ray
distance in alpha. That compositor now uses `src/screen_space_trace.js`, sharing
the continuous crossing and receiver rejection with the default native PBR path.
It no longer depends on the old SSR addon patches or its positional arguments.
The optional path is exercised with `qa/legacy-reflection-contract.js` and
`qa/sky-fixture.html?legacy_reflections=1`. Runtime validation and captures
are recorded in [the upgrade review](../../qa/review/three-r186/README.md).

Resource retirement, shadow-material variants and environment ownership remain
in Eanpa adapters. They depend on pinned renderer interfaces and must be reviewed
alongside vendor updates. Host integrations using another Three build must
carry the applicable patches; importing sky/weather modules alone does not
apply the native renderer fixes. These are local changes, not an upstream release.
