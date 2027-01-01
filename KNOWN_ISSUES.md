# Known limitations and review targets

The v0.2 standalone overhaul and its measured evidence are documented in
[OVERHAUL_REVIEW.md](OVERHAUL_REVIEW.md). The latest motion, lighting and
sky-only benchmark pass is in [REVIEW_2026-09-09.md](REVIEW_2026-09-09.md).
The final red giant and rain-arrival corrections are in
[REVIEW_2026-09-10.md](REVIEW_2026-09-10.md).

- **Startup and sky/quality replacement are expensive.** Shader compilation and
  environment preparation can take tens of seconds behind the loading screen.
  Version 0.2.1 reduces serialized compilation and redundant pass variants;
  [startup validation](STARTUP_REVIEW.md) separates this cost from downloads.
  A fresh default demo visit transfers several hundred megabytes of runtime
  assets (about 345 MB when 0.2.1 was measured).
  These costs are separate from steady-state frame rates. Final rain capture
  variants now warm after all material wrapping, before the scene is revealed.
- **Reflection visibility is approximate.** Native PBR receives screen-space,
  local-probe, and sky radiance, but screen space cannot see hidden geometry and
  the probe updates over time. Newly revealed surfaces can briefly use the
  fallback. This is not multi-bounce ray tracing.
- **Cloud shadows are coarse far away.** Beyond 3 km a field with steps of 64 m
  takes over (32 m on a ring); beyond 12 km (6 km on a ring) the same country is
  laid on once more, mirrored. Receivers
  inside the cloud deck use a height-weighted column approximation. Standard and
  Physical materials participate through scene registration; custom lighting
  shaders must apply the supplied attenuation to their celestial direct light.
- **Snow has thickness near the viewer, and on what a host names.** From 8 to 19 m the sheet sinks into paint on the
  materials, which has no rim. Farther out only buildings handed to `snow.capBuilding()` wear a lid with a rim, on tops
  of 12 cm and more, and rocks dressed with `dressPlant(…, { copies, rock: true })` a cushion. Tracks go on in the paint for another 40 m. Things and ledges narrower than about 15 cm carry
  paint only. Trees are dressed one by one; a forest in one instanced mesh gets the paint
  only. The snow on things is laid after a picture from above that is renewed four times a
  second: what drives about with snow on it should take none (`userData.noSnow`).
- **Some weather is simpler on a ring.** Rain seen from afar, except below a storm that rolls in, and the rainbow
  are left out there.
- **Surface water is a shading model.** The local rain field resolves the first
  exposed surface along the rain direction. It does not simulate runoff, trapped
  water volumes, per-object moisture history, or a separate refractive water layer.
- **Constrained performance remains demanding.** The recorded CPU-plus-GPU stress
  runs are much slower than unrestricted runs. They retain the 5090 Laptop GPU's
  architecture and memory and do not stand in for a named lower-power device.
  The High sky tier and detailed terrain also carry substantial GPU/memory costs.
  Benchmark files record unrelated CPU/GPU activity. Contended runs must not
  be used to rank quality tiers against quiet runs or to claim a speedup.
- **The ring is loaded as a whole.** Its land, relief, planet and rim panels come to
  about 9.7 MB; nothing of it is streamed. The land repeats three times around the
  ring. Climates that change hide it, but a long lens could find the same coast again.
- **Player collision coverage is bounded.** The actual temple stair flight,
  authored convex rock landing, and impact behavior have passed checks. Decorative
  stair trim, unusual corners, and every possible hand-authored cliff placement
  have not all been exhaustively traversed. Cliff placement remains authored.
- **Audio still needs a listening review.** Decode, gain/peak, loop seam, and shelter
  behavior were checked numerically. Those checks cannot establish subjective mix
  quality or spatial impression through the user's speakers or headphones.

The earlier gold-orb reflection stripes, terrain slope mapping, missing roof
cloud shadows, missing arbitrary-geometry rain response, rock support, and
intersecting solid moon fragments have specific fixes and retained checks in the
review report. The interactive review remains the place to report any missed
view, motion, material, or collision case.
