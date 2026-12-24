# Weather fields

`cirrus_ice_trails.png` is a linear, periodic picture of high ice clouds made by
`qa/bake-cirrus.py` (its JSON file names seed and size). Red holds the fall trails, green the
thin veil that has drifted out of them, both as the share of light they stop looking straight
up. There is no source photograph or third-party texture. It is a model of the shape, not a
simulation.

The sky advects the 18 km tile with its wind and samples this same field for
visible cirrus and celestial-light attenuation. Mip filtering resolves distant
fibers without adding a per-pixel procedural plume loop. A host may supply
another linear, repeat-wrapped texture with both channels through `textures.cirrus`.

Morphology reference: the [WMO description of cirrus](https://cloudatlas.wmo.int/en/explanatory-remarks-and-special-clouds-cirrus.html)
distinguishes fine fibers, tufts, and curved or hooked trails.
