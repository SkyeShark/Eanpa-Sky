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
// sheet: this material shows both sides of thin things (a tin roof, a blade of grass): snow lies on the upper one, seen from below they
// stay bare. (Not for leaves cut out of a picture: their normals are those of the whole crown, on both sides.)
// card: such leaves. Which side of them one sees is told by how they really lie: from below they stay as good as bare. And snow lies on them in flecks,
// some leaves white and others not, never as an even veil.
// slopes: how the land slopes there by x and by z, steps that lie in the snow as the slope they make: treads and risers are
// both shaded as that. Without it a buried face is shaded as a gentle slope.
// capped: 1 on a stone that wears a body of snow of its own (snow_on_stones.js), from the first flakes on: no paint lies on it. (On a coarse stone single faces were white
// bars with straight ends. What lies before a face of it is mostly the stone itself: nothing of it counts as the foot of a wall that stands in the snow.)
// steps: { rise, run, toward: [x, z] } for a thing that is a flight of steps wherever `above` is known (toward: where it goes down to),
// there: where its steps are, if the same material has walls as well. From so far off that a pixel
// is taller than half a step, treads and risers show the same: how much of both is white on the mean. Pixel by pixel it would be chance, and one saw white curves.
// lies.z: from 0 to 1 how deep in a track, from 0 to -1 how far something steep is buried.
// Around the viewer the ground over two feet says whether a slope holds snow (seen's z below 0), as for the sheet. Where it does, single faces of up to 66 degrees
// are white too: a triangle of a rock that is steep by itself would stay bare in the middle of the snow.
//
// It goes into the material of every other thing in the scene, so it has to be small: one texture at
// most (what `open` reads), four looks at the noise and four more only while the ground is not yet white, and a text
// that adds less than 15 300 signs to a shader (tests/snow-paint.test.mjs holds it to that).
import { snowShading, oncePerPage } from './snow_shading.js';

export function makeSnowPaint(T, { shading = snowShading(T), cover, deep = null, pixelWorldScale, echo = 1, wind = null } = {}) {
    const { Fn, If, float, vec2, vec3, vec4, mix, clamp, smoothstep, step, sqrt, abs, max, min, dot, length, normalize, positionWorld, cameraPosition, normalWorldGeometry } = T;
    const { noise, sizes, turned, seen } = shading;
    // Metres of ground that one pixel covers, longer where it is seen at a low angle.
    const footprint = () => {
        const away = positionWorld.sub(cameraPosition).toVar(), far = length(away).toVar();
        return far.mul(pixelWorldScale).div(sqrt(clamp(abs(dot(away, normalWorldGeometry)).div(max(far, 0.01)), 0.02, 1)));
    };
    const windy = wind ? clamp(length(wind).div(9), 0, 1) : float(0);
    // Steps from afar. x: from where on single ones are no longer to be told apart (0..1), y: how much of what one sees there are treads, the rest is risers.
    const fromAfar = ({ rise, run, toward }) => { const away = cameraPosition.sub(positionWorld).toVar(), treads = max(away.y, 0).mul(run).toVar(); return vec2(smoothstep(rise * 0.2, rise * 0.5, length(away).mul(pixelWorldScale)), treads.div(max(max(dot(away.xz, vec2(...toward)), 0).mul(rise).add(treads), 0.001))); };

    // The first flakes lie apart, as fine as salt; they gather into crumbs and clumps, and those grow together. So how much of a place is
    // white is one smooth number (it grows fast at first and slowly toward the end: more and more flakes fall on white), and lumps of
    // all sizes, down to the grain, decide where the white is: as far as a pixel can show them, beyond that the number itself is seen. From a steep surface snow slides as a whole: up to 51 degrees
    // it is closed, beyond them bare, and that border is as sharp as a pixel and waves by a hand's breadth (not farther: patches on a smooth face look like a torn cloth. And as wide as so many
    // degrees it was a blur of another width on every triangle of a coarse rock). Its relief has four sizes of lumps: three always, the fourth close by a crumb and farther off a
    // clump. (One function for all materials: whatever it needs is handed in.)
    const laid = paintOf(T);

    // Without snow all this costs nothing.
    const lies = ({ open = null, seen = null, gate = float(1), beyond = null, above = null, slopes = null, sheet = false, card = false, steps = null, capped = null } = {}) => Fn((builder) => {
        // (what others use as well is worked out before the branch, or it would exist in the branch alone)
        const under = card ? shading.fromBelow().toVar() : null, foot = card ? footprint().toVar() : null, out = vec4(0).toVar(), n = (sheet ? normalWorldGeometry.mul(T.faceDirection) : normalWorldGeometry).toVar(), rest = beyond ? float(beyond).toVar() : null, rises = above && deep ? float(above).div(max(deep, 0.01)).toVar() : null, turns = T.fwidth(n.y).toVar();
        If(cover.greaterThan(0.002).and(rises ? n.y.greaterThan(0.08).or(rises.lessThan(1.12)) : n.y.greaterThan(0.08)), () => {
            const wide = foot ?? footprint().toVar();
            const s = seen?.(rest, wide).toVar(), up = s ? n.y.sub(min(s.z, 0).mul(0.23)) : n.y;
            out.assign(laid(positionWorld, capped ? up.sub(capped) : up, wide, cover, windy, turns));
            if (s) out.assign(vec4(out.xy.add(s.xy), max(s.z, 0), out.w.mul(s.w))); else if (open) If(out.w.greaterThan(0.002), () => { out.w.mulAssign(open(rest)); });
            if (rises) {
                // (not where the land before it, taken as a whole, is too steep for snow: a slanted plinth is no flight of steps. And nothing that looks down)
                const lost = smoothstep(0.92, 1.12, rises).oneMinus().mul(smoothstep(-0.4, -0.2, rises)).mul(smoothstep(0.55, 0.80, n.y).oneMinus()).mul(step(-0.35, n.y)).mul(smoothstep(0.03, 0.08, deep)).mul(rest ?? 1).mul(slopes ? smoothstep(1.1, 1.4, length(slopes)).oneMinus() : 1).mul(capped ? float(capped).oneMinus() : 1).toVar();
                // what is buried has the slope of the snow over it, and so have the treads between buried risers
                let over = n.xz.mul(lost.mul(-0.6));
                if (slopes) { const off = slopes.add(n.xz.div(max(n.y, 0.3))).toVar(); over = mix(off.mul(smoothstep(0.10, 0.25, length(off)).mul(smoothstep(0.6, 0.7, n.y)).mul(smoothstep(0.05, 0.10, deep))), slopes, lost); }
                out.assign(vec4(out.xy.add(over), mix(out.z, -1, lost), max(out.w, lost)));
            }
            out.w.mulAssign(under ? float(gate).mul(under.mul(-0.88).add(1)) : gate);
            if (card && builder.hasGeometryAttribute('uv')) {
                const fleck = mix(float(0.5), noise(T.uv().mul(23), 41).x.mul(0.6).add(noise(T.uv().mul(61), 43).x.mul(0.4)), smoothstep(0.004, 0.02, foot).oneMinus()).toVar();
                out.w.assign(smoothstep(fleck.sub(0.11), fleck.add(0.11), out.w.mul(0.74)));
            }
        });
        if (steps && rises) {
            const afar = fromAfar(steps).toVar(); const here = float(above).lessThan(900); If(cover.greaterThan(0.002).and(afar.x.greaterThan(0.002)).and(steps.there ? here.and(steps.there) : here), () => {
                const risers = clamp(deep.div(steps.rise), 0, 1).mul(smoothstep(0.03, 0.08, deep)).toVar(), treads = laid(positionWorld, float(1), float(9), cover, windy, float(0)).w;
                out.assign(mix(out, vec4(vec2(...steps.toward).mul(-steps.rise / steps.run).mul(risers), -1, mix(risers, treads, afar.y).mul(rest ?? 1).mul(gate)), afar.x));
            });
        }
        return out;
    })().toVar();
    /** Fresh snow; in a track it is pressed, and deep between its walls (as the sheet has it, snow_surface.js). */
    const colour = (l = null) => (l ? mix(shading.uniforms.fresh, shading.uniforms.crushed.mul(shading.uniforms.deep), max(l.z, 0)) : shading.uniforms.fresh).mul(echo);
    /** in view space; what is buried has the slope of the snow over it (in l.xy) */
    const normal = (l) => shading.normal(l.xy, mix(normalWorldGeometry, vec3(0, 1, 0), max(l.z.negate(), 0)));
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
    return { lies, colour, normal, capped, light, fills, roughness: shading.roughness, coat, pattern: laid };
}

const paintOf = oncePerPage((T) => {
    const { Fn, If, float, vec2, vec3, vec4, mix, smoothstep, step, max, dot, length } = T, { noise, grain, sizes, turned } = snowShading(T);
    const lump = Fn(([xz, metres, c, s, seed, push]) => {
        const v = noise(turned(xz, c, s).div(metres).add(push), seed).toVar();
        return vec3(v.x, turned(v.yz, c, s.negate()).div(metres));
    }).setLayout({ name: 'snowLump', type: 'vec3', inputs: ['xz', 'metres', 'c', 's', 'seed', 'push'].map((name, i) => ({ name, type: i ? 'float' : 'vec2' })) });
    // up: how level the face lies (its normal's y). turns: how much that changes from this pixel to the next
    const laid = Fn(([at, up, foot, cover, windy, turns]) => {
        const xz = at.xz, [first, second, clump, third, crumb] = sizes, gone = ([metres], a = 0.12, b = 0.45) => smoothstep(metres * a, metres * b, foot);
        const near = step(foot, 0.012).toVar(), of = mix(vec4(...clump.slice(0, 4)), vec4(...crumb.slice(0, 4)), near).toVar(), rest = mix(vec2(...clump.slice(4)), vec2(...crumb.slice(4)), near).toVar();
        const a = lump(xz, first[0], first[1], first[2], first[3], 0).toVar(), k1 = gone(second).oneMinus().toVar(), k2 = gone(third).oneMinus().toVar();
        const b = lump(xz, second[0], second[1], second[2], second[3], a.x.sub(0.5).mul(second[5])).toVar(), c = lump(xz, third[0], third[1], third[2], third[3], b.x.sub(0.5).mul(third[5])).toVar();
        const k3 = mix(gone(clump).oneMinus().mul(smoothstep(0.012, 0.018, foot)), gone(crumb).oneMinus().mul(smoothstep(0.008, 0.012, foot).oneMinus()), near).toVar();
        const d = lump(xz, of.x, of.y, of.z, of.w, mix(b.x, c.x, near).sub(0.5).mul(rest.y)).toVar();
        const soft1 = turns.mul(1.2).clamp(0.003, 0.04).toVar(), waves = turns.div(max(foot, 1e-4)).mul(0.16).min(0.08), holds = smoothstep(soft1.negate(), soft1, up.sub(0.628).add(b.x.add(a.x).mul(0.5).sub(0.5).mul(waves))), much = cover.mul(float(2).sub(cover)).mul(2).sub(1).toVar(), covers = float(1).toVar(), flat = smoothstep(0.55, 0.80, up);
        If(much.lessThan(0.97), () => {
            // Which places are white first, the lumps by their share: hands, clods, crumbs and grains, each size pushed aside by one before it. A size
            // is seen until two pixels are as wide as one of its lumps; whoever lets go of it sooner paints the ground a few steps off as a blur. And how soft
            // the border between white and bare is: sharp where all of them can be seen, as wide as what is too small to be seen farther off.
            // (metres: 0.21, 0.063, 0.024, 0.0095; shares: 0.18, 0.24, 0.27, 0.30, and 0.14 for the lumps of the relief)
            const sharp = vec4(0.0966, 0.029, 0.011, 0.0044).sub(foot).mul(vec4(19, 63.5, 167, 421)).clamp().toVar(), of = (metres, by, seed) => grain(xz.div(metres).add(by), seed);
            const e = of(0.21, b.yz.mul(0.25), 44).toVar(), f = of(0.063, e.yx.mul(0.55), 45).toVar(), g = of(0.024, f.yx.mul(0.55), 46).toVar(), shares = vec4(0.18, 0.24, 0.27, 0.30);
            const last = dot(vec4(e.x, f.x, g.x, of(0.0095, g.yx.mul(0.55), 47).x), sharp.mul(shares)).add(b.x.sub(0.5).mul(k1).add(a.x).mul(0.14)).sub(0.07), soft = length(vec2(length(shares.mul(T.sqrt(sharp.mul(sharp).oneMinus()))), k1.oneMinus().mul(0.14))).mul(0.47).add(0.045);
            covers.assign(smoothstep(-1, 1, much.mul(T.abs(much).mul(0.6).add(0.4)).mul(smoothstep(0.6, 1, much).mul(0.35).add(0.42)).sub(last).div(soft)).mul(cover.mul(30).min(1)));
        });
        covers.mulAssign(holds);
        const slope = a.yz.mul(gone(first).oneMinus().mul(first[4])).add(b.yz.mul(k1.mul(windy.mul(0.5).add(1)).mul(second[4]))).add(c.yz.mul(k2.mul(third[4]))).add(d.yz.mul(k3.mul(rest.x)));
        return vec4(slope.mul(flat.mul(0.8).add(0.2)).mul(smoothstep(0.5, 1, covers.mul(cover)).mul(0.8).add(0.2)), 0, covers);
    }).setLayout({ name: 'snowLaid', type: 'vec4', inputs: [{ name: 'at', type: 'vec3' }, { name: 'up', type: 'float' }, { name: 'foot', type: 'float' }, { name: 'cover_', type: 'float' }, { name: 'windy', type: 'float' }, { name: 'turns', type: 'float' }] });
    return laid;
});
