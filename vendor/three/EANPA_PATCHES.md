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
  on is compared: which meshes are shown, with which matrix, geometry, number and list of instances, every property of
  their materials, their pictures, the values that a host sets itself, and what is bound. A set of which something has
  changed is drawn as always, in the same frame, and recorded anew once it has been still for two. So what changes
  together belongs into one set. Values that change from frame to frame belong into `renderGroup` or `frameGroup`
  (`uniform( 0 ).setGroup( renderGroup )`): a set that owns one is never recorded. What `onObjectUpdate()` works out
  for a mesh cannot be seen from outside: whoever changes it raises the mesh's `standingVersion`. Meshes of a set are
  not culled. Transparent, skinned, morphing and batched ones, those with several materials, a `renderOrder` or a
  stencil are drawn as always. Who looks is no part of a recording: the six sides of a cube have one together, and a
  host that draws several cubes with one camera names the one it draws in `camera.standingView`. After some hundred
  pictures a set is recorded anew, since something else may be near by then. `standing.last` names sets that are drawn
  after the others. `standing.enabled = false` switches all of it off, `standing.stats` counts. Covered by
  `tests/standing-sets.test.mjs`, which compares every draw with and without it.
- `VelocityNode` keeps the camera's view of the frame before in the render group, like the projection beside it. It
  was written into the buffer of every object, in every frame.
- A render target with `keepsDepth = true` is not given an empty depth when a picture is drawn into it: it begins with what
  stands there (`Background.update()`). three's own `autoClearDepth` of the renderer or of a pass holds for everything
  that is drawn meanwhile, shadow maps too. And every vertex shader says `@invariant` of its position, so two passes
  that work it out with the same words put a corner at the very same place. With both, the main picture begins with the
  depth of the pass before it, and what something in front covers is turned away before it is shaded
  (`src/native_reflection_pipeline.js`).
- Values that all objects share (`renderGroup`, `frameGroup`) stand in the group of every material. Each is compared
  once a render, and the groups ask only for its version (`UniformsGroup.updateShared()`); before, a scene of fifty
  materials compared the same sun, wind and fog fifty times in every pass. And a value is asked once what kind it is,
  not in every update (`uniform.kind`).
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
