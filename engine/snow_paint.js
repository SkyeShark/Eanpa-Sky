// Snow as paint: projected from above on every surface the sky can see, whatever its shape. It needs
// no mesh. It is there from the first flakes on, lies on steep, narrow and small things that carry no
// cushion, and goes on below the sheet with thickness (snow_surface.js) and beyond its reach. Both have
// the same lumps in the same places, the same colour and the same light, so one passes into the other
// without a line.
//
//   const paint = makeSnowPaint(THREE, { shading, cover, pixelWorldScale, echo });
//   const lies = paint.lies({ seen, gate, beyond, above });    // vec4: x y slope of the snow, z what it covers, w how much
//   material.colorNode = mix(colour, paint.colour(lies), lies.w);
//   material.normalNode = normalize(mix(normal, paint.normal(lies), lies.w));
//   paint.light(material, lies); paint.fills(material, lies);
//   paint.coat(material, { open });                     // all of it at once, for a standard node material
//
// shading: snow_shading.js. cover: uniform, how far the snow has closed (0..1). deep: uniform, metres of it.
// open: how much of the sky a place sees, a function that gets `beyond` and returns a node; or
// seen: a function that gets `beyond` and the size of a pixel on the ground and returns what snow.seen() says.
// gate: 0 where a mesh wants none. above: metres from the ground before a steep face up to this place: what is
// lower than the snow is deep lies in it, whatever its shape (steps, stones, the foot of a wall).
// lies.z: from 0 to 1 how deep in a track, from 0 to -1 how far something steep is buried.
//
// It goes into the material of every other thing in the scene, so it has to be small: one texture at
// most (what `open` reads), no more than six looks at the noise, and a text that adds less than thirteen
// thousand signs to a shader (tests/snow-paint.test.mjs holds it to that).
import { snowShading, oncePerPage } from './snow_shading.js';

export function makeSnowPaint(T, { shading = snowShading(T), cover, deep = null, pixelWorldScale, echo = 1, wind = null } = {}) {
    const { Fn, If, float, vec2, vec3, vec4, mix, clamp, smoothstep, step, sqrt, abs, max, dot, length, normalize, positionWorld, cameraPosition, normalWorldGeometry } = T;
    const { noise, sizes, turned, seen } = shading;
    // Metres of ground that one pixel covers, longer where it is seen at a low angle.
    const footprint = () => {
        const away = positionWorld.sub(cameraPosition).toVar(), far = length(away).toVar();
        return far.mul(pixelWorldScale).div(sqrt(clamp(abs(dot(away, normalWorldGeometry)).div(max(far, 0.01)), 0.02, 1)));
    };
    const windy = wind ? clamp(length(wind).div(9), 0, 1) : float(0);

    /** One size of lumps, turned by (c, s) against the others: x how high (0..1), y z its slope in lumps a metre. */
    // The snow fills the hollows first, while tufts and stones stand out of it. The steeper a surface, the less
    // holds on to it: at 45 degrees it is closed, at 60 it lies in patches and streaks where the rest has slid off,
    // near 75 only a dusting is left. The same four sizes of lumps give the pattern and the relief: three always,
    // the fourth close by a crumb and farther off a clump, as large as a pixel can still show.
    // (One function for all materials: whatever it needs is handed in.)
    const laid = paintOf(T);

    // Without snow all this costs nothing.
    const lies = ({ open = null, seen = null, gate = float(1), beyond = null, above = null } = {}) => Fn(() => {
        // (what others use as well is worked out before the branch, or it would exist in the branch alone)
        const out = vec4(0).toVar(), n = normalWorldGeometry.toVar(), rest = beyond ? float(beyond).toVar() : null, rises = above && deep ? float(above).div(max(deep, 0.01)).toVar() : null;
        If(cover.greaterThan(0.002).and(rises ? n.y.greaterThan(0.08).or(rises.lessThan(1.12)) : n.y.greaterThan(0.08)), () => {
            const foot = footprint().toVar();
            out.assign(laid(positionWorld, n, foot, cover, windy));
            If(out.w.greaterThan(0.002), () => {
                if (seen) { const s = seen(rest, foot).toVar(); out.assign(vec4(out.xy.add(s.xy), s.z, out.w.mul(s.w))); } else if (open) out.w.mulAssign(open(rest));
            });
            if (rises) {
                const lost = smoothstep(0.92, 1.12, rises).oneMinus().mul(smoothstep(-2, -1, rises)).mul(smoothstep(0.55, 0.80, abs(n.y)).oneMinus()).mul(smoothstep(0.03, 0.08, deep)).mul(rest ?? 1).toVar();
                out.assign(vec4(out.xy, mix(out.z, -1, lost), max(out.w, lost)));
            }
            out.w.mulAssign(gate);
        });
        return out;
    })().toVar();
    /** Fresh snow; in a track it is pressed, and deep between its walls (as the sheet has it, snow_surface.js). */
    const colour = (l = null) => (l ? mix(shading.uniforms.fresh, shading.uniforms.crushed.mul(shading.uniforms.deep), max(l.z, 0)) : shading.uniforms.fresh).mul(echo);
    /** in view space; what is buried has the slope of the snow over it */
    const normal = (l) => shading.normal(l.xy, mix(normalWorldGeometry, vec3(normalWorldGeometry.x.mul(0.6), 1, normalWorldGeometry.z.mul(0.6)), max(l.z.negate(), 0)));
    /** The cap that a smooth, rounded thing wears where the sheet does not reach (a cactus, a statue, a round post): whatever faces
     *  up is lifted by most of the snow's depth, for the material's positionNode. near: 1 where the sheet lays a cap of its own, a
     *  function of x and z. Only for shapes whose faces agree about the normal at every seam; others would tear open there. */
    const capped = (position, { near = () => float(0), gate = float(1) } = {}) => Fn(() => {
        const p = vec3(position ?? T.positionLocal).toVar(), up = normalize(T.modelNormalMatrix.mul(T.normalLocal)).y;
        const lift = float(deep ?? 0).mul(0.85).mul(smoothstep(0.15, 0.85, up)).mul(near(T.modelWorldMatrix.mul(vec4(p, 1)).xz).oneMinus()).mul(gate);
        return p.add(T.modelWorldMatrixInverse.mul(vec4(0, lift, 0, 0)).xyz);
    })();
    // (its lumps shade each other only on the mean, and no single crystal glints: that is for the sheet, close by)
    const light = (material, l) => shading.light(material, { share: l.w, mean: true, glints: false });
    /** Snow fills the cracks of the ground, and with them goes the shade that was baked for them. */
    const fills = (material, l) => {
        const own = material.aoNode ?? (material.aoMap ? T.materialAO : null);
        if (own) material.aoNode = mix(float(own), float(1), l.w);
    };
    const coat = (material, options = {}) => {
        const l = lies(options), snow = l.w, base = vec4(material.colorNode ?? T.materialColor);
        const rough = material.roughnessNode ?? T.materialRoughness, metal = material.metalnessNode ?? T.materialMetalness, facing = material.normalNode ?? T.materialNormal;
        material.colorNode = vec4(mix(base.rgb, colour(l), snow), base.a);
        material.roughnessNode = mix(rough, shading.roughness, snow);
        material.metalnessNode = mix(metal, shading.metalness, snow);
        material.normalNode = normalize(mix(facing, normal(l), snow));
        fills(material, l); light(material, l);
        material.needsUpdate = true;
        return l;
    };
    return { lies, colour, normal, capped, light, fills, roughness: shading.roughness, coat };
}

const paintOf = oncePerPage((T) => {
    const { Fn, If, float, vec2, vec3, vec4, mix, smoothstep, step, max, dot } = T, { noise, sizes, turned } = snowShading(T);
    const lump = Fn(([xz, metres, c, s, seed, push]) => {
        const v = noise(turned(xz, c, s).div(metres).add(push), seed).toVar();
        return vec3(v.x, turned(v.yz, c, s.negate()).div(metres));
    }).setLayout({ name: 'snowLump', type: 'vec3', inputs: ['xz', 'metres', 'c', 's', 'seed', 'push'].map((name, i) => ({ name, type: i ? 'float' : 'vec2' })) });
    const laid = Fn(([at, n, foot, cover, windy]) => {
        const xz = at.xz, up = n.y, flat = smoothstep(0.55, 0.80, up).toVar(), [first, second, clump, third, crumb] = sizes, gone = ([metres], a = 0.12, b = 0.45) => smoothstep(metres * a, metres * b, foot);
        const near = step(foot, 0.012).toVar(), of = (i) => mix(float(clump[i]), float(crumb[i]), near);
        const a = lump(xz, first[0], first[1], first[2], first[3], 0).toVar(), k1 = gone(second).oneMinus().toVar(), k2 = gone(third).oneMinus().toVar();
        const b = lump(xz, second[0], second[1], second[2], second[3], a.x.sub(0.5).mul(second[5])).toVar(), c = lump(xz, third[0], third[1], third[2], third[3], b.x.sub(0.5).mul(third[5])).toVar();
        const k3 = mix(gone(clump).oneMinus().mul(smoothstep(0.012, 0.018, foot)), gone(crumb).oneMinus().mul(smoothstep(0.008, 0.012, foot).oneMinus()), near).toVar();
        const d = lump(xz, of(0), of(1), of(2), of(3), mix(b.x, c.x, near).sub(0.5).mul(of(5))).toVar();
        const rough = mix(float(0.5), c.x, k2).add(mix(float(0.5), d.x, k3)).toVar(), ground = a.x.mul(0.42).add(mix(float(0.5), b.x, k1).mul(0.33)).add(rough.mul(0.125)).toVar();
        If(flat.lessThan(0.999), () => {
            // On a steep face the pattern lies in the face, in patches a little longer than wide; what is seen from above runs
            // down it in streaks.
            const on = (v, seed) => noise(turned(vec2(v, at.y), 0.87, -0.5).mul(vec2(13, 7.5)).add(c.x), float(seed)).x;
            const patches = mix(on(at.x, 44), on(at.z, 45), n.x.mul(n.x).div(max(dot(n.xz, n.xz), 1e-4)));
            ground.assign(mix(mix(float(0.5), patches.mul(0.6).add(rough.mul(0.2)), k2), ground, flat));
        });
        const reaches = mix(float(-0.14), 1, cover.mul(mix(smoothstep(0.24, 0.72, up), 1, smoothstep(0.66, 0.74, up)))), covers = smoothstep(-1, 1, reaches.sub(ground).div(flat.mul(0.05).add(0.07))).toVar();
        const slope = a.yz.mul(gone(first).oneMinus().mul(first[4])).add(b.yz.mul(k1.mul(windy.mul(0.5).add(1)).mul(second[4]))).add(c.yz.mul(k2.mul(third[4]))).add(d.yz.mul(k3.mul(of(4))));
        return vec4(slope.mul(flat.mul(0.8).add(0.2)).mul(smoothstep(0.5, 1, covers.mul(cover)).mul(0.8).add(0.2)), 0, covers);
    }).setLayout({ name: 'snowLaid', type: 'vec4', inputs: [{ name: 'at', type: 'vec3' }, { name: 'n', type: 'vec3' }, { name: 'foot', type: 'float' }, { name: 'cover_', type: 'float' }, { name: 'windy', type: 'float' }] });
    return laid;
});
