// What snow looks like: one relief, one set of colours and one kind of light for the snow
// surface itself, for the paint on far ground and for what lies on plants.
//
//   const shade = snowShading(THREE);
//   shade.relief(xz, footprint, trampled, wind)   vec4: slope by x and by z, hollow 0..1, height in metres
//   shade.colour({ slope, depth, trampled, hollow, footprint })   vec3, the paint (linear)
//   shade.roughness, shade.metalness
//   shade.normal(slope)                           vec2 of slopes (dh/dx, dh/dz) -> normal in view space
//   shade.normal(slope, worldNormal)              the same relief on a surface that is not level
//   shade.light(material, { share, sunlit, hollow, footprint, glints })   light that goes astray in the snow, and glints
//
// footprint: size of a pixel on the ground in metres. Whatever is smaller is left out: nothing flickers.
// Nothing here needs a texture.
export function snowShading(T, { glints = true } = {}) {
    const { Fn, float, vec2, vec3, vec4, uint, int, floor, fract, mix, smoothstep, clamp, max, min, normalize, dot, length, uniform } = T;
    const uniforms = {
        fresh: uniform(new T.Vector3(0.93, 0.935, 0.94)),        // light thrown back by new snow
        crushed: uniform(new T.Vector3(0.84, 0.86, 0.885)),      // trampled: larger grains, more light lost
        deep: uniform(new T.Vector3(0.60, 0.755, 0.90)),         // what comes out of a hollow has gone through snow: red is lost first
        relief: uniform(1),
        astray: uniform(0.22),                                   // how far light creeps round a lump
        forward: uniform(0.55),                                  // toward a low sun snow is brighter than white paper
        glint: uniform(1),
    };

    // ---- noise that is the same everywhere, also ten kilometres from the origin
    const scatter = Fn(([cell, seed]) => {
        const x = uint(int(cell.x)), y = uint(int(cell.y));
        const n = x.mul(uint(0x27d4eb2d)).bitXor(y.mul(uint(0x165667b1))).add(uint(int(seed)).mul(uint(0x9e3779b1))).toVar();
        n.assign(n.bitXor(n.shiftRight(uint(15))).mul(uint(0x85ebca6b)));
        n.assign(n.bitXor(n.shiftRight(uint(13))).mul(uint(0xc2b2ae35)));
        n.assign(n.bitXor(n.shiftRight(uint(16))));
        return vec2(float(n.bitAnd(uint(0xffff))), float(n.shiftRight(uint(16)))).div(65535);
    }).setLayout({ name: 'snowScatter', type: 'vec2', inputs: [{ name: 'cell', type: 'vec2' }, { name: 'seed', type: 'float' }] });
    /** x: 0..1, y z: its slope */
    const noise = Fn(([p, seed]) => {
        const i = floor(p).toVar(), f = fract(p).toVar();
        const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar();
        const d = f.mul(f).mul(30).mul(f.mul(f.sub(2)).add(1)).toVar();
        const a = scatter(i, seed).x.toVar(), b = scatter(i.add(vec2(1, 0)), seed).x.toVar();
        const c = scatter(i.add(vec2(0, 1)), seed).x.toVar(), e = scatter(i.add(vec2(1, 1)), seed).x.toVar();
        const kb = b.sub(a).toVar(), kc = c.sub(a).toVar(), ke = a.sub(b).sub(c).add(e).toVar();
        return vec3(a.add(kb.mul(u.x)).add(kc.mul(u.y)).add(ke.mul(u.x).mul(u.y)),
            d.x.mul(kb.add(ke.mul(u.y))), d.y.mul(kc.add(ke.mul(u.x))));
    }).setLayout({ name: 'snowNoise', type: 'vec3', inputs: [{ name: 'p', type: 'vec2' }, { name: 'seed', type: 'float' }] });

    // Every size is turned against the others, or the squares of the noise show.
    const turned = (v, c, s) => vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));
    /** 1 while a pattern of this length in metres is larger than some pixels, 0 when it is lost between them */
    const seen = (metres, footprint) => smoothstep(metres * 0.12, metres * 0.45, footprint).oneMinus();

    // Heaps, lumps, dimples, clumps, grains: the last ones only close by. New snow falls in clumps
    // of three to ten centimetres; under a low sun half of them stand in their own shade. Where
    // somebody trod it is pressed smooth, and crumbs of the walls lie on it.
    const relief = Fn(([xz, footprint, trampled, wind]) => {
        const slope = vec2(0).toVar(), high = float(0).toVar(), pressed = trampled.clamp().oneMinus().toVar();
        const size = (metres, c, s, seed, rise, warp = 0) => {
            const n = noise(turned(xz, c, s).div(metres).add(warp), float(seed)).toVar();
            const k = seen(metres, footprint).toVar(), h = float(rise).mul(k).toVar();
            slope.addAssign(turned(n.yz, c, -s).mul(h.div(metres)));
            high.addAssign(n.x.sub(0.5).mul(h));
            return n.x.sub(0.5).mul(k).toVar();
        };
        const heaps = size(2.7, 0.8, 0.6, 1, 0.15);
        const lumps = size(0.83, 0.96, -0.28, 2, wind.mul(0.03).add(0.045), heaps.mul(1.1));
        const dimples = size(0.23, 0.6, 0.8, 3, pressed.mul(0.014).add(0.004), lumps.mul(0.8));
        const clumps = size(0.071, 0.28, -0.96, 4, pressed.mul(0.0075).add(0.0022), dimples.mul(1.3));
        const grains = size(0.019, 0.72, 0.69, 5, pressed.mul(0.0026).add(0.0012), clumps.mul(1.6));
        size(0.0052, -0.35, 0.94, 6, 0.0010, grains);
        // crumbs: round grains of snow that broke off, a few on every palm of trodden ground
        const c = noise(xz.div(0.031), float(7)).toVar(), t = clamp(c.x.sub(0.64).div(0.16), 0, 1).toVar();
        const crumb = trampled.clamp().mul(seen(0.031, footprint)).mul(0.007).toVar();
        slope.addAssign(c.yz.mul(t.mul(t.oneMinus()).mul(6 / 0.16)).mul(crumb.div(0.031)));
        high.addAssign(t.mul(t).mul(t.mul(-2).add(3)).mul(crumb));
        const low = clamp(lumps.mul(-0.25).add(dimples.mul(-0.45)).add(clumps.mul(-0.75)).add(grains.mul(-0.45)), 0, 1);
        return vec4(slope.mul(uniforms.relief), low, high.mul(uniforms.relief));
    }).setLayout({ name: 'snowRelief', type: 'vec4', inputs: [{ name: 'xz', type: 'vec2' }, { name: 'footprint', type: 'float' }, { name: 'trampled', type: 'float' }, { name: 'wind', type: 'float' }] });

    /** The paint: what a level white sheet of this snow would throw back. */
    const colour = ({ slope = 0, depth = 0.2, trampled = 0, hollow = 0, footprint = 0 } = {}) => {
        // A thin cover lets the ground shine through, before it frays out.
        const thick = smoothstep(0.0, 0.035, float(depth));
        const white = mix(uniforms.fresh, uniforms.crushed, clamp(float(trampled), 0, 1));
        return white.mul(mix(vec3(1), uniforms.deep, clamp(float(hollow), 0, 1))).mul(mix(float(0.80), float(1), thick));
    };

    /** slope: how the height grows by x and by z. base: normal of the surface it lies on, in the world */
    const normal = (slope, base = null) => T.cameraViewMatrix.mul(vec4(normalize((base ?? vec3(0, 1, 0)).sub(vec3(slope.x, 0, slope.y))), 0)).xyz.normalize();

    // ---- glints: single crystals that mirror the sun. They lie still in the world; each shows
    // for as long as the eye is in its narrow beam. Two sizes of cells are blended by distance.
    const crystals = Fn(([xz, half, footprint]) => {
        const sum = float(0).toVar();
        const level = max(footprint.div(0.0022).log2(), 0).toVar(), first = floor(level).toVar();
        for (const next of [0, 1]) {
            const cell = T.exp2(first.add(next)).mul(0.0065).toVar(), at = xz.div(cell).toVar(), id = floor(at).toVar();
            const r = scatter(id, float(11 + next).add(first.mul(2))).toVar(), q = scatter(id, float(71 + next).add(first.mul(2))).toVar();
            // where in its cell, which way it lies
            const away = length(fract(at).sub(r.mul(0.6).add(0.2))).mul(cell).toVar();
            const lean = vec2(r.y.sub(0.5), q.x.sub(0.5)).mul(1.5).toVar();
            const facing = dot(normalize(vec3(lean.x, 1, lean.y)), half);
            const spot = smoothstep(footprint.mul(0.45), footprint.mul(1.25), away).oneMinus();
            sum.addAssign(spot.mul(smoothstep(0.9988, 0.9998, facing)).mul(q.y.mul(0.7).add(0.3))
                .mul(next ? level.sub(first) : level.sub(first).oneMinus()));
        }
        // Farther than some fifteen metres they melt into the general shine.
        return sum.mul(smoothstep(0.006, 0.018, footprint).oneMinus());
    }).setLayout({ name: 'snowCrystals', type: 'float', inputs: [{ name: 'xz', type: 'vec2' }, { name: 'half_', type: 'vec3' }, { name: 'footprint', type: 'float' }] });

    // ---- light
    // Snow is not a painted surface: light goes a centimetre or two into it and comes out beside.
    // So a lump has no hard dark side, a low sun makes the snow in front of it glow, and what
    // comes round a corner is bluer.
    class SnowLight extends T.PhysicalLightingModel {
        constructor(what) { super(); this.what = what; }
        direct(data, builder) {
            const { share, sunlit, footprint, glints: sparkle } = this.what;
            const light = data.lightColor, l = data.lightDirection, n = T.normalView, v = T.positionViewDirection;
            const far = data.lightNode?.light?.isDirectionalLight === true;
            const toWorld = way => T.cameraWorldMatrix.mul(vec4(way, 0)).xyz.normalize();
            const reaches = (far && sunlit ? mix(float(1), typeof sunlit === 'function' && !sunlit.isNode ? sunlit(toWorld(l)) : sunlit, share) : float(1)).toVar();
            super.direct({ ...data, lightColor: light.mul(reaches) }, builder);
            const facing = dot(n, l).toVar(), a = uniforms.astray;
            const round = facing.add(a).div(a.add(1)).clamp().toVar();
            const more = max(round.mul(round).mul(1.04).sub(facing.clamp()), 0).toVar();
            // Looking toward the light over a shallow slope: most of it is thrown forward.
            const toward = clamp(dot(v.negate(), l), 0, 1), graze = clamp(dot(n, v), 0, 1).oneMinus();
            const ahead = toward.mul(toward).mul(graze.mul(graze).mul(graze)).mul(facing.clamp().oneMinus().pow(2)).mul(uniforms.forward).toVar();
            const tint = mix(vec3(1), vec3(0.80, 0.92, 1.06), more.mul(3).clamp());
            data.reflectedLight.directDiffuse.addAssign(light.mul(reaches).mul(T.diffuseContribution ?? T.diffuseColor.rgb)
                .mul(tint.mul(more).add(ahead.mul(facing.add(0.12).clamp()))).mul(1 / Math.PI).mul(share));
            if (far && sparkle && glints) {
                const world = T.positionWorld.xz, half = toWorld(l.add(v));
                data.reflectedLight.directSpecular.addAssign(light.mul(reaches).mul(facing.mul(4).clamp())
                    .mul(crystals(world, half, footprint)).mul(uniforms.glint).mul(share).mul(2.2));
            }
        }
    }
    /** Lights a standard node material as snow. share: how much of the pixel is snow (0..1).
     *  sunlit: what of the sun reaches the place inside the snow, for prints and tracks: a node,
     *  or a function that gets the way to the light in the world and returns a node. */
    const light = (material, { share = float(1), sunlit = null, footprint = null, glints: sparkle = true } = {}) => {
        const size = footprint ?? pixel();
        material.setupLightingModel = () => new SnowLight({ share: float(share), sunlit, footprint: size, glints: sparkle });
        return material;
    };
    /** size of a pixel on the surface, in metres */
    const pixel = () => max(length(T.dFdx(T.positionWorld)), length(T.dFdy(T.positionWorld)));

    return { uniforms, noise, scatter, relief, colour, normal, light, pixel, seen, glint: crystals, roughness: float(0.92), metalness: float(0) };
}
