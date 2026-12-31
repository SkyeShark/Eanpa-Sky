// What snow looks like: one relief, one set of colours and one kind of light for the snow
// surface itself, for the paint on far ground and for what lies on plants.
//
//   const shade = snowShading(THREE);
//   shade.relief(xz, footprint, trampled, wind)   vec4: slope by x and by z, dip between clumps (as a slope), height in metres
//   shade.colour({ slope, depth, trampled, hollow, footprint })   vec3, the paint (linear)
//   shade.roughness, shade.metalness
//   shade.normal(slope)                           vec2 of slopes (dh/dx, dh/dz) -> normal in view space
//   shade.normal(slope, worldNormal)              the same relief on a surface that is not level
//   shade.toView(normal)                          a normal of the world in view space
//   shade.light(material, { share, sunlit, dip, footprint, glints })   light that goes astray in the snow, and glints
//
// footprint: size of a pixel on the ground in metres. Whatever is smaller is left out: nothing flickers.
// Nothing here needs a texture.
/** Shader functions have a name, and a name may stand in a shader once: whoever makes snow on this page gets the same ones. */
export const oncePerPage = (make, made = new WeakMap()) => (T) => made.get(T.Vector3) ?? made.set(T.Vector3, make(T)).get(T.Vector3);
export function snowShading(T, { glints = true } = {}) {
    const { Fn, If, float, vec2, vec3, vec4, uint, int, floor, fract, mix, smoothstep, clamp, max, min, normalize, dot, length, uniform } = T;
    const { scatter, noise, grain, shapes, between, crystals, stray, turned, seen, SIZES, shadedFar } = functions(T);
    const uniforms = {
        fresh: uniform(new T.Vector3(0.90, 0.92, 0.95)),        // light thrown back by new snow
        crushed: uniform(new T.Vector3(0.69, 0.725, 0.78)),     // trampled: larger grains, more light lost, a little ground in it
        deep: uniform(new T.Vector3(0.71, 0.765, 0.805)),       // a hollow: darker, and hardly tinted: under a blue sky its light is blue by itself, on a grey day it stays grey
        relief: uniform(1),
        ripple: uniform(new T.Vector2()),                        // the way the wind blew that laid ripples, as long as they are strong (0..1)
        astray: uniform(0.22),                                   // how far light creeps round a lump
        forward: uniform(0.55),                                  // toward a low sun snow is brighter than white paper
        glint: uniform(1),
    };

    // ---- noise that is the same everywhere, also ten kilometres from the origin
    /** x: 0..1, y z: its slope */

    // Every size is turned against the others, or the squares of the noise show.
    /** 1 while a pattern of this length in metres is larger than some pixels, 0 when it is lost between them */

    // Heaps, lumps, dimples, clumps, grains: the last ones only close by. In photographs new snow
    // is smooth: long soft waves, and only a breath of clumps and grain on them. Where
    // somebody trod it is pressed smoother still, and crumbs of the walls lie on it.
    //      metres, turned by, seed, height in metres, how far the size before pushes it aside
    // (A function that several materials share gets its uniforms handed in: three writes its text only once,
    // with the names they have in the first of them.)
    const relief = (xz, footprint, trampled = float(0), wind = float(0)) => shapes(xz, footprint, trampled, wind, uniforms.ripple, uniforms.relief);
    /** far off, where clumps are smaller than a pixel, the shade they throw on each other stays as a mean */
    /** What of the sun reaches a place that lies `dip` between its clumps. l: the way to the sun, in the world */

    /** The paint: what a level white sheet of this snow would throw back. */
    const colour = ({ slope = 0, depth = 0.2, trampled = 0, hollow = 0, footprint = 0 } = {}) => {
        // A thin cover lets the ground shine through, before it frays out.
        // (a depth that is a plain number is worked out here: some compilers refuse a smoothstep of nothing but fixed numbers)
        const part = Math.min(Math.max(depth / 0.035, 0), 1), thick = typeof depth === 'number' ? float(0.80 + 0.20 * part * part * (3 - 2 * part)) : mix(float(0.80), float(1), smoothstep(0.0, 0.035, float(depth)));
        const white = mix(uniforms.fresh, uniforms.crushed, clamp(float(trampled), 0, 1));
        return white.mul(mix(vec3(1), uniforms.deep, clamp(float(hollow), 0, 1))).mul(thick);
    };

    /** slope: how the height grows by x and by z. base: normal of the surface it lies on, in the world */
    const toView = (world) => T.cameraViewMatrix.mul(vec4(world, 0)).xyz.normalize();
    const normal = (slope, base = null) => toView(normalize((base ?? vec3(0, 1, 0)).sub(vec3(slope.x, 0, slope.y))));

    // ---- glints: single crystals that mirror the sun. They lie still in the world; each shows
    // for as long as the eye is in its narrow beam. Two sizes of cells are blended by distance.

    // How much of the light that comes from l goes astray in the snow and comes out toward v, and in which colour.

    // ---- light
    // Snow is not a painted surface: light goes a centimetre or two into it and comes out beside.
    // So a lump has no hard dark side, a low sun makes the snow in front of it glow, and what
    // comes round a corner is bluer.
    const lit = ({ share, sunlit, dip, mean, footprint, glints: sparkle }, data, usual) => {
            const light = data.lightColor, l = data.lightDirection, n = T.normalView, v = T.positionViewDirection;
            const far = data.lightNode?.light?.isDirectionalLight === true;
            const toWorld = way => T.cameraWorldMatrix.mul(vec4(way, 0)).xyz.normalize();
            const way = toWorld(l).toVar(), inside = [];
            if (far && sunlit) inside.push(typeof sunlit === 'function' && !sunlit.isNode ? sunlit(way) : sunlit);
            if (far && dip) inside.push(between(dip, footprint, way));
            if (far && mean) inside.push(shadedFar(way));
            const reaches = float(1).toVar(), snowed = share.greaterThan(0);
            if (inside.length) If(snowed, () => { reaches.assign(mix(float(1), inside.reduce((a, b) => a.mul(b)), share)); });
            usual({ ...data, lightColor: light.mul(reaches), snow: share });       // (whoever lights the ground below asks how much of the pixel is snow)
            If(snowed, () => { data.reflectedLight.directDiffuse.addAssign(light.mul(reaches).mul(T.diffuseContribution ?? T.diffuseColor.rgb).mul(stray(n, l, v, uniforms.astray, uniforms.forward)).mul(1 / Math.PI).mul(share)); });
            if (far && sparkle && glints) {
                const world = T.positionWorld.xz, half = toWorld(l.add(v));
                data.reflectedLight.directSpecular.addAssign(light.mul(reaches).mul(dot(n, l).mul(4).clamp())
                    .mul(crystals(world, half, footprint)).mul(uniforms.glint).mul(share).mul(2.2));
            }
    };
    /** Lights a standard node material as snow. share: how much of the pixel is snow (0..1).
     *  sunlit: what of the sun reaches the place inside the snow, for prints and tracks: a node,
     *  or a function that gets the way to the light in the world and returns a node. dip: relief().z; mean: the shade
     *  between the clumps only as it is on the whole, for paint */
    const light = (material, { share = float(1), sunlit = null, dip = null, mean = false, footprint = null, glints: sparkle = true } = {}) => {
        const what = { share: float(share), sunlit, dip, mean, footprint: footprint ?? pixel(), glints: sparkle };
        // (the plain material of a loaded model gets its light only once three has turned it into a node material)
        const own = material.setupLightingModel ?? (material.isMeshPhysicalMaterial ? T.MeshPhysicalNodeMaterial : T.MeshStandardNodeMaterial).prototype.setupLightingModel;
        let on = true;
        // (the material keeps its own model, with its clear coat or sheen; the snow is added to every direct light)
        material.setupLightingModel = function (builder) {
            const model = own.call(this, builder), direct = model.direct;
            if (!on) return model;
            model.direct = function (data, b) { lit(what, data, (changed) => direct.call(this, changed, b)); };
            return model;
        };
        // (who hooked in after this still calls it: taken away, it does nothing any more)
        return { off() { on = false; material.needsUpdate = true; } };
    };
    /** size of a pixel on the surface, in metres: its longest side; and the mean of both, for grain that is seen at a low angle (as snow_paint.js has it farther out) */
    const pixel = () => max(length(T.dFdx(T.positionWorld)), length(T.dFdy(T.positionWorld)));
    const pixelMean = () => T.sqrt(length(T.dFdx(T.positionWorld)).mul(length(T.dFdy(T.positionWorld))));
    /** 1 where one looks at the underside of something flat, 0 where at its upper side or its edge: told by how it really lies. (A leaf cut out of a picture has
     *  the normal of the whole crown, on both sides.) To be asked outside of every branch, for it compares neighbouring pixels. */
    const fromBelow = () => { const n = T.cross(T.dFdx(T.positionWorld), T.dFdy(T.positionWorld)).toVar(), to = T.cameraPosition.sub(T.positionWorld); return T.smoothstep(0.12, 0.55, n.y.mul(T.sign(T.dot(n, to))).negate().div(T.max(length(n), 1e-9))); };

    return { uniforms, noise, grain, scatter, sizes: SIZES, turned, relief, between, colour, normal, toView, light, pixel, pixelMean, fromBelow, seen, glint: crystals, roughness: float(0.92), metalness: float(0) };
}

const functions = oncePerPage((T) => {
    const { Fn, If, float, vec2, vec3, vec4, uint, int, floor, fract, mix, smoothstep, clamp, max, normalize, dot, length } = T;
    const turned = (v, c, s) => vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));
    const seen = (metres, footprint) => smoothstep(metres * 0.12, metres * 0.45, footprint).oneMinus();
    const SIZES = [[2.7, 0.8, 0.6, 1, 0.13, 0], [0.83, 0.96, -0.28, 2, 0.052, 1.1], [0.23, 0.6, 0.8, 3, 0.0075, 0.8], [0.095, 0.28, -0.96, 4, 0.0046, 1.0],
        [0.041, -0.5, 0.87, 8, 0.0031, 1.2], [0.0165, 0.72, 0.69, 5, 0.0023, 1.4], [0.0061, -0.35, 0.94, 6, 0.0013, 1.2]];
    const shadedFar = l => T.exp(max(l.y.div(max(length(l.xz), 0.02)), 0).mul(-7)).mul(-0.25).add(1);
    const scatter = Fn(([cell, seed]) => {
        const x = uint(int(cell.x)), y = uint(int(cell.y));
        const n = x.mul(uint(0x27d4eb2d)).bitXor(y.mul(uint(0x165667b1))).add(uint(int(seed)).mul(uint(0x9e3779b1))).toVar();
        n.assign(n.bitXor(n.shiftRight(uint(15))).mul(uint(0x85ebca6b)));
        n.assign(n.bitXor(n.shiftRight(uint(13))).mul(uint(0xc2b2ae35)));
        n.assign(n.bitXor(n.shiftRight(uint(16))));
        return vec2(float(n.bitAnd(uint(0xffff))), float(n.shiftRight(uint(16)))).div(65535);
    }).setLayout({ name: 'snowScatter', type: 'vec2', inputs: [{ name: 'cell', type: 'vec2' }, { name: 'seed', type: 'float' }] });
    const noise = Fn(([p, seed]) => {
        const i = floor(p).toVar(), f = fract(p).toVar();
        const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar();
        const d = f.mul(f).mul(30).mul(f.mul(f.sub(2)).add(1)).toVar();
        // (both rows at once: their left ends, how far each rises to the right, and where they stand in between)
        const at = (x, y) => scatter(i.add(vec2(x, y)), seed).x, a = vec2(at(0, 0), at(0, 1)).toVar(), b = vec2(at(1, 0), at(1, 1)).sub(a).toVar(), row = a.add(b.mul(u.x)).toVar();
        return vec3(mix(row.x, row.y, u.y), d.x.mul(mix(b.x, b.y, u.y)), d.y.mul(row.y.sub(row.x)));
    }).setLayout({ name: 'snowNoise', type: 'vec3', inputs: [{ name: 'p', type: 'vec2' }, { name: 'seed', type: 'float' }] });
    // Two smooth numbers about zero (most of them within a quarter) on a net of triangles. It has neither rows nor columns: a lump three pixels wide does not look like
    // a square, as it does with the noise above.
    const grain = Fn(([p, seed]) => {
        const i = floor(p.add(dot(p, vec2(0.366)))).toVar(), a = p.sub(i).add(dot(i, vec2(0.21132))).toVar(), side = T.step(a.yx, a).toVar(), b = a.sub(side).add(0.21132).toVar(), c = a.sub(0.57735).toVar();
        const w = max(float(0.5).sub(vec3(dot(a, a), dot(b, b), dot(c, c))), 0).toVar(); w.mulAssign(w.mul(w));
        return scatter(i, seed).mul(w.x).add(scatter(i.add(side), seed).mul(w.y)).add(scatter(i.add(1), seed).mul(w.z)).div(dot(w, vec3(1))).sub(0.5).mul(1.2);
    }).setLayout({ name: 'snowGrain', type: 'vec2', inputs: [{ name: 'p', type: 'vec2' }, { name: 'seed', type: 'float' }] });
    const shapes = Fn(([xz, footprint, trampled, wind, ripple, high0]) => {
        const slope = vec2(0).toVar(), high = float(0).toVar(), low = float(0).toVar(), last = float(0).toVar();
        const pressed = trampled.clamp().toVar(), soft = pressed.mul(-0.72).add(1).toVar();
        const add = ([metres, c, s, seed, rise, push], keep) => {
            const n = noise(turned(xz, c, s).div(metres).add(last.mul(push)), float(seed)).toVar();
            const k = seen(metres, footprint).mul(keep).toVar();
            slope.addAssign(turned(n.yz, c, -s).mul(k.mul(rise / metres)));
            last.assign(n.x.sub(0.5).mul(k));
            high.addAssign(last.mul(rise)); low.subAssign(last.mul(4 * rise / metres));
        };
        add(SIZES[0], float(1));
        const patch = smoothstep(-0.16, 0.12, high.div(0.13)).toVar();
        add(SIZES[1], wind.mul(0.5).add(1));
        // Ripples: long low waves across the way of the wind, in patches; their crests bend and end.
        const strong = length(ripple).toVar();
        If(strong.greaterThan(0.01).and(footprint.lessThan(0.09)), () => {
            const along = ripple.div(strong).toVar(), across = vec2(along.y.negate(), along.x).toVar();
            const n = noise(vec2(dot(xz, along).div(0.165).add(last.mul(2.6)), dot(xz, across).div(0.72).add(last)), float(9)).toVar();
            const k = seen(0.165, footprint).mul(strong).mul(soft).mul(patch).mul(0.013).toVar();
            slope.addAssign(along.mul(n.y.div(0.165)).add(across.mul(n.z.div(0.72))).mul(n.x.mul(2)).mul(k));
            high.addAssign(n.x.mul(n.x).sub(0.33).mul(k)); low.addAssign(n.x.oneMinus().sub(0.5).mul(k.mul(4 / 0.165)));
        });
        If(footprint.lessThan(0.10), () => { add(SIZES[2], soft); add(SIZES[3], soft); });
        If(footprint.lessThan(0.0185), () => { add(SIZES[4], soft); add(SIZES[5], soft); add(SIZES[6], float(1)); });
        // crumbs: round grains of snow that broke off, a few on every palm of trodden ground. (Without flat
        // tops: of a plateau only the outline shows, and a floor full of them looks like a map.)
        If(pressed.greaterThan(0.02).and(footprint.lessThan(0.014)), () => {
            const c = noise(xz.div(0.031), float(7)).toVar(), t = max(c.x.sub(0.60), 0).div(0.40).toVar();
            const crumb = pressed.mul(seen(0.031, footprint)).mul(0.007).toVar();
            slope.addAssign(c.yz.mul(t.mul(2 / 0.40)).mul(crumb.div(0.031)));
            high.addAssign(t.mul(t).mul(crumb));
        });
        return vec4(slope, max(low, 0), high).mul(high0);
    }).setLayout({ name: 'snowRelief', type: 'vec4', inputs: [{ name: 'xz', type: 'vec2' }, { name: 'footprint', type: 'float' }, { name: 'trampled', type: 'float' }, { name: 'wind', type: 'float' }, { name: 'ripple', type: 'vec2' }, { name: 'high0', type: 'float' }] });
    const between = Fn(([dip, footprint, l]) => {
        const rise = l.y.div(max(length(l.xz), 0.02)).toVar();
        // (snow lets light through: a dimple is soft and never black)
        const near = smoothstep(rise.sub(0.05), rise.add(0.55), dip).mul(-0.55).add(1);
        return mix(near, shadedFar(l), smoothstep(0.012, 0.045, footprint));
    }).setLayout({ name: 'snowBetween', type: 'float', inputs: [{ name: 'dip', type: 'float' }, { name: 'footprint', type: 'float' }, { name: 'l', type: 'vec3' }] });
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
    const stray = Fn(([n, l, v, a, forward]) => {
        const facing = dot(n, l).toVar(), round = facing.add(a).div(a.add(1)).clamp().toVar();
        const more = max(round.mul(round).mul(1.04).sub(facing.clamp()), 0).toVar();
        // Looking toward the light over a shallow slope: most of it is thrown forward.
        const toward = clamp(dot(v.negate(), l), 0, 1), graze = clamp(dot(n, v), 0, 1).oneMinus();
        const ahead = toward.mul(toward).mul(graze.mul(graze).mul(graze)).mul(facing.clamp().oneMinus().pow(2)).mul(forward);
        return mix(vec3(1), vec3(0.80, 0.92, 1.06), more.mul(3).clamp()).mul(more).add(ahead.mul(facing.add(0.12).clamp()));
    }).setLayout({ name: 'snowStray', type: 'vec3', inputs: [{ name: 'n', type: 'vec3' }, { name: 'l', type: 'vec3' }, { name: 'v', type: 'vec3' }, { name: 'a', type: 'float' }, { name: 'ahead_', type: 'float' }] });
    return { scatter, noise, grain, shapes, between, crystals, stray, turned, seen, SIZES, shadedFar };
});
