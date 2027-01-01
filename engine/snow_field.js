// Where snow lies, how deep it is, and what has stepped into it.
//
// 1. heights  the scene seen strictly from above: the height of whatever is topmost. Any
//             opaque mesh counts, instanced and skinned ones too; no surface has to be named.
//             Raised things too narrow to carry a cover (twigs, wires, rails) are taken out
//             again, or they would cut trenches into the snow on the ground below them.
//    hold     where the bare land is too steep for snow to stay.
// 2. air      coarse: where the wind lays drifts and where it scours, and how much of the sky
//             the crowns above a place let through (leaves are no ground for this snow), and where a stem
//             comes out of the ground: around it lies a shallow well.
//    ground   the same as the snow sees it: what is hardly higher than the snow is thick is swallowed,
//             the ground swells over it. Stones become domes, steps become waves.
// 3. outline  a smooth line around everything that stands out of the ground: from pieces of its
//             edges, each laid through a hand's breadth of texels, comes the distance to the next
//             edge. The line itself is traced on the processor (snow_outline.js) whenever the
//             heights have changed; along it snow_surface.js builds the round end of a cushion.
//    beside   and back again: the way to the traced line, wherever a strip can be laid along it.
// 4. bed      how much of the falling snow stays at a place: soft, never a border.
// 5. state    the history, in a window that follows the viewer by whole texels: fresh snow,
//             and what objects have pressed: how far, how trampled, the rim beside it.
// 6. cover    state and marks put together: the one picture that everybody samples.
//    near     the marks once more, four times as fine, around the viewer.
// 7. paint    all that a foreign material may ask, in one look: does the sky see this place, and does snow still
//             lie there. (Such a material has few textures to spare: snow takes one, never more.)
//             The lower half of this picture holds the marks once more, coarser and farther out: where the
//             sheet ends, tracks and prints go on as paint.
//
// Marks (boots, tyres) come from a list and are drawn as small rectangles, so they are still
// there when the window comes back. While no snow lies nothing is drawn or even allocated.
import { tracing, PIECE } from './snow_outline.js';

/** Lets the page go on with something else, a frame first of all, and comes back. */
const pause = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise(go => setTimeout(go, 0)));

export function makeSnowField(T, { scene, radius = 24, resolution = 1536, getMaterialRoots, refreshHz = 4,
    above = 400, below = 300, marksLimit = 4096,
    nearRadius = 8, nearResolution = Math.min(2048, Math.round(resolution * 4 / 3)) } = {}) {
    const { Fn, If, Loop, Break, float, vec2, vec3, vec4, ivec2, texture, select, max, min, abs, exp, sqrt, floor, fract,
        mix, smoothstep, step, clamp, dot, length, normalize } = T;
    const size = Math.max(128, Math.round(resolution)), span = radius * 2, texel = span / size;
    const farRadius = radius * 2.6, farTexel = farRadius * 2 / size;
    const shared = value => T.uniform(value).setGroup(T.renderGroup);
    const u = {
        center: shared(new T.Vector2()), span: shared(span), ready: shared(0), depth: shared(0), wind: shared(new T.Vector2()),
        viewer: shared(new T.Vector2()), floorY: shared(0), fallen: shared(0), nearCenter: shared(new T.Vector2()), farCenter: shared(new T.Vector2()),
        // (what a quality changes, for the materials of others: written into their shaders, each quality would have to compile all of them anew)
        texels: shared(size), farSpan: shared(farRadius * 2), farTexel: shared(farTexel),
    };
    // ---------------- pictures ----------------
    const paper = (name, options, wide = size, tall = wide) => {
        const target = new T.RenderTarget(wide, tall, { depthBuffer: false, generateMipmaps: false, samples: 0,
            minFilter: T.NearestFilter, magFilter: T.NearestFilter, type: T.HalfFloatType, ...options });
        target.texture.name = name; target.texture.colorSpace = T.NoColorSpace;
        return target;
    };
    // (what the camera from above or from below has just seen; the heights are made from it)
    const seenNow = paper('snow-seen', { format: T.RedFormat, type: T.FloatType, depthBuffer: true });
    const heights = paper('snow-heights', { format: T.RedFormat, type: T.FloatType }), ground = paper('snow-ground', { format: T.RedFormat, type: T.FloatType });
    // The outline and the bed are smooth: cells of some 6 to 8 cm are enough for them.
    const CELL = texel < 0.05 ? 2 : 1, lines = Math.max(64, Math.round(size / CELL / 32) * 32), wide = span / lines;
    const soft2 = { minFilter: T.LinearFilter, magFilter: T.LinearFilter };
    const edges = paper('snow-edges', soft2, lines), outline = paper('snow-outline', soft2, lines), hold = paper('snow-hold', { ...soft2, format: T.RedFormat, type: T.UnsignedByteType }, lines), bed = paper('snow-bed', { ...soft2, format: T.RGFormat }, lines), beside = paper('snow-beside', { ...soft2, format: T.RedFormat, type: T.UnsignedByteType }, lines);
    // The history holds the depth alone until there is something that presses the snow.
    const history1 = i => paper(`snow-state-${i}`, { format: pressers.size ? T.RGBAFormat : T.RedFormat }), pressers = new Set();
    const states = [history1(0), history1(1)];
    const cover = paper('snow-cover', soft2), near = paper('snow-near-marks', soft2, nearResolution);
    const COARSE = 8, coarse = Math.ceil(size / COARSE);
    const air = paper('snow-air', { ...soft2, format: T.RGFormat }, coarse), crown = paper('snow-crowns', { ...soft2, type: T.UnsignedByteType }, coarse * 2);
    const probe = paper('snow-probe', {}, 96);
    // (Materials of others read this one. A filtered picture would cost each of them a sampler, and a card has
    // sixteen for a shader: a cactus with two skins had none left. So it is filtered by hand.)
    const paint = paper('snow-paint', {}, size, size * 2);
    // Until snow lies the readers hold a single texel, and the pictures are never made. It has the format and
    // the filters of the picture that replaces it: shaders are built after what is bound at first. And each
    // reader has one of its own: two that hold the same picture while a shader is built are one for good.
    const nothing = (format, type) => { const t = new T.DataTexture(type === T.FloatType ? new Float32Array(1) : type === T.HalfFloatType ? new Uint16Array(format === T.RGFormat ? 2 : 4) : new Uint8Array(1), 1, 1, format, type); if (type === T.HalfFloatType) t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t; };
    const blanks = new Map(), waits = (format, type) => { const blank = nothing(format, type), map = texture(blank); blanks.set(map, blank); return map; };
    const blank = () => { for (const [map, own] of blanks) map.value = own; cell.value = 0; };
    const heightMap = waits(T.RedFormat, T.FloatType), groundMap = waits(T.RedFormat, T.FloatType), coverMap = waits(T.RGBAFormat, T.HalfFloatType), nearMap = waits(T.RGBAFormat, T.HalfFloatType);
    const paintMap = waits(T.RGBAFormat, T.HalfFloatType), besideMap = waits(T.RedFormat, T.UnsignedByteType);
    { const far = blanks.get(besideMap), bare = blanks.get(paintMap); far.image.data[0] = 255; far.minFilter = far.magFilter = T.LinearFilter; bare.minFilter = bare.magFilter = T.NearestFilter; }
    const ownGround = texture(ground.texture), history = texture(states[0].texture), seenMap = texture(seenNow.texture), airMap = texture(air.texture), crownMap = texture(crown.texture);
    const movedMap = texture(paint.texture);
    const ownHeights = texture(heights.texture), edgeMap = texture(edges.texture), outlineMap = texture(outline.texture), bedMap = texture(bed.texture), holdMap = texture(hold.texture), ownCover = texture(cover.texture);
    for (const map of [paintMap, besideMap, movedMap, heightMap, groundMap, ownGround, coverMap, nearMap, seenMap, airMap, crownMap, history, ownHeights, ownCover, edgeMap, outlineMap, bedMap, holdMap]) map.updateMatrix = false;
    const cell = T.uniform(1).setGroup(T.renderGroup);          // texels of the height picture that is bound, less one

    // ---------------- what others read ----------------
    // The four texels around a place. At a jump only those of one side count, so that a roof's edge
    // stays an edge; a slope is smooth. Which side: the one with the greater share. This cuts the
    // corners of the texels, and an edge that runs aslant is a line instead of a stair.
    const jump = Math.max(0.05, texel * 2.6);
    const support = Fn(([xz]) => {
        const p = clamp(xz.sub(u.center).div(u.span).add(0.5).mul(cell.add(1)).sub(0.5), 0, cell).toVar();
        const i = floor(p).toVar(), f = fract(p).toVar();
        const at = (x, z) => T.textureLoad(groundMap, ivec2(min(i.add(vec2(x, z)), cell))).level(0).r;
        const h = vec4(at(0, 0), at(1, 0), at(0, 1), at(1, 1)).toVar();
        const g = f.oneMinus(), k = vec4(g.x.mul(g.y), f.x.mul(g.y), g.x.mul(f.y), f.x.mul(f.y)).add(1e-3).toVar();
        const highest = v => max(max(v.x, v.y), max(v.z, v.w));
        const upper = step(vec4(highest(h)).sub(h), vec4(jump)).toVar(), below = h.mul(upper.oneMinus()).toVar();
        const lower = step(abs(h.sub(highest(below))), vec4(jump)).mul(upper.oneMinus());
        k.mulAssign(select(dot(k, upper).greaterThan(0.502), upper, lower));
        return dot(h, k).div(max(dot(k, vec4(1)), 1e-4)).add(u.floorY);
    });
    /** How high things really stand there, without what the snow fills up (the ground of the snow bridges hollows). */
    const bare = Fn(([xz]) => {
        const p = clamp(xz.sub(u.center).div(u.span).add(0.5).mul(cell.add(1)).sub(0.5), 0, cell).toVar(), i = floor(p).toVar(), f = fract(p).toVar();
        const at = (x, z) => T.textureLoad(heightMap, ivec2(min(i.add(vec2(x, z)), cell))).level(0).r;          // (one texel alone would make steps of a slanted stone)
        return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y).add(u.floorY);
    });
    // What the pressed snow leaves: in deep snow a load sinks in part of the way, in thin
    // snow it reaches the ground but for a trodden film.
    // x fresh depth, y how deep a load would sink in deep snow, z how trampled, w the rim beside a
    // print and, inside it, what the pattern of the sole leaves standing.
    const settle = Fn(([raw]) => {
        const most = max(raw.x.mul(0.94), 1e-4), down = most.mul(exp(raw.y.div(most).negate()).oneMinus()).toVar();
        const stands = mix(raw.w.mul(smoothstep(0.012, 0.07, raw.x)), min(raw.w, down.mul(0.80)), smoothstep(0.002, 0.015, down)).toVar();
        return vec3(max(raw.x.sub(down).add(stands), 0), down.sub(stands), min(raw.z, 1).mul(smoothstep(0.001, 0.008, raw.x)));
    });
    /** 1 where the fine picture of the marks counts, 0 where the coarse one does. */
    const nearby = Fn(([xz]) => { const d = abs(xz.sub(u.nearCenter)).div(nearRadius); return smoothstep(0.80, 0.97, max(d.x, d.y)).oneMinus(); });
    // The window ends softly around the viewer, not around its own middle: nothing pops when it moves. The snow sinks to the painted
    // ground over many metres, flatter than any ray of the eye falls there: over two metres it had a brow, a ring that went along.
    const share = Fn(([xz]) => smoothstep(u.span.mul(0.165), u.span.mul(0.395), length(xz.sub(u.viewer))).oneMinus().mul(u.ready));
    const lying = Fn(([xz]) => {
        const raw = coverMap.sample(xz.sub(u.center).div(u.span).add(0.5)).level(0);
        const fine = nearMap.sample(xz.sub(u.nearCenter).div(nearRadius * 2).add(0.5)).level(0).mul(nearby(xz));
        return vec4(settle(vec4(raw.x, raw.yzw.add(fine.yzw))), share(xz));          // (w: how much of all that the sheet still stands up)
    });
    /** Metres to the border of a cushion (positive on it), to the border of the ground beside things
     *  (positive on it), how deep it falls at the next edge, and how high the middle of that drop lies (for the outline alone). */
    const edge = Fn(([xz]) => outlineMap.sample(xz.sub(u.center).div(u.span).add(0.5)).level(0));
    /** Metres to the traced outline, as far as strips can be laid along it; half a metre: none is near. */
    const HALF = 0.5, away = Fn(([xz]) => besideMap.sample(xz.sub(u.center).div(u.span).add(0.5)).level(0).r.mul(HALF));
    const lineAt = z => z.sub(step(0.5, z));          // (one more than the distance marks a piece at a corner)
    /** For materials of others, all in one look.
     *  w: 1 where snow may lie: where the sky sees a place that lies at this height, allowing so many metres of slack, and nobody has
     *  trodden the snow there down to the ground. What stands as high as everything within a texel is open; what lies lower is open
     *  if the outline runs past it on the outside. `beyond` says it for the rest of the world.
     *  x y: how tracks and prints slope the snow, z: how deep in one the place lies (0..1). Both from where the sheet ends: up to
     *  there it has them itself. (z below 0: up to there, how surely the ground holds snow here although the place itself may be steep, 0..-1.) foot: metres that a pixel covers; what is much smaller would only flicker. ahead: from this
     *  place on the ground to where the eye's ray would meet snow that lies there in full depth, x and z in metres. The sheet sinks
     *  toward its end, and a track on it lies as low as the sheet: so the paint begins just there, and beyond it lies on the ground. */
    const seen = Fn(([world, slack, beyond, foot, ahead]) => {
        const out = vec4(0, 0, 0, beyond).toVar(), close = share(world.xz).toVar(), here = step(0.12, close).toVar();
        const q = mix(world.xz.add(ahead.mul(close)).sub(u.farCenter).div(u.farSpan), world.xz.sub(u.center).div(u.span), here), p = clamp(q.add(0.5).mul(u.texels).sub(0.5), 0, u.texels.sub(1.001)).toVar();
        // A smooth surface through nine texels: a rut far out is hardly wider than two of them, and from four its slope would
        // change at every texel's border, so that a rut which crosses them looks like a saw. (x y: slope, z w: the two numbers)
        const all = vec4(0).toVar();
        Loop(3, 3, ({ i, j }) => {
            const one = floor(p.add(0.5)).add(vec2(float(i), float(j))).sub(1).toVar(), v = p.sub(one).toVar(), a = abs(v).sub(1.5).toVar(), b = min(a.add(1), 0).toVar();
            const w = a.mul(a).sub(b.mul(b).mul(3)).mul(0.5).toVar(), slope = T.sign(v).mul(a.sub(b.mul(3))).mul(w.yx);
            const both = vec2(w.x.mul(w.y)).toVar();          // (around the viewer the third number is itself asked for, and not its slope)
            all.addAssign(vec4(mix(slope, both, here), both).mul(T.textureLoad(paintMap, ivec2(max(one, 0).add(vec2(0, here.oneMinus().mul(u.texels))))).level(0).bbgr));
        });
        If(here.greaterThan(0.5), () => {
            const over = all.w.add(below).add(u.floorY).sub(world.y).toVar(), inside = smoothstep(-0.02, 0.02, all.z).toVar(), open = max(smoothstep(slack, slack.add(0.10), over).oneMinus(), inside.oneMinus());
            out.w.assign(mix(beyond, open, close));
            // (Not for what stands above the ground there, a leaf or a rail: x is what the ground holds. And not beyond the outline: below a rim the stone would be white once more.)
            out.z.assign(smoothstep(0.25, 0.45, all.x).negate().mul(smoothstep(0.12, 0.4, close)).mul(step(-0.06, over.add(u.depth))).mul(inside));
        }).Else(() => {
            // (z: how deep, in metres, w: trodden down to the ground)
            const sinks = all.xyz.mul(smoothstep(0.16, 0.55, foot).oneMinus()).toVar();
            out.assign(vec4(sinks.xy.div(u.farTexel.negate()), smoothstep(0.004, 0.10, sinks.z), beyond.mul(all.w.oneMinus())));
        });
        return out;
    });
    const height = Fn(([xz]) => support(xz).add(lying(xz).x));
    /** The ground and the snow on it, both from the same four texels, so that what the cover fills up and what stands below it cancel out: smooth. */
    const layers = Fn(([xz]) => {
        const p = clamp(xz.sub(u.center).div(u.span).add(0.5).mul(cell.add(1)).sub(0.5), 0, cell).toVar();
        const i = floor(p).toVar(), f = fract(p).toVar();
        const at = (x, z) => { const q = ivec2(min(i.add(vec2(x, z)), cell)); return vec2(T.textureLoad(groundMap, q).level(0).r, T.textureLoad(coverMap, q).level(0).r); };
        return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
    });
    /** x: how high the snow nobody has touched reaches, y: how thick it lies there. */
    const top = Fn(([xz]) => { const both = layers(xz).toVar(), deep = both.y.mul(share(xz)).toVar(); return vec2(both.x.add(deep).add(u.floorY), deep); });
    /** How it slopes there, between places `d` metres to either side. (That the whole sheet sinks toward its end is no slope of the
     *  snow: shaded as one it would stand out against the paint that it passes into.) */
    const slope = Fn(([xz, d]) => {
        const whole = share(xz).toVar(), at = (x, z) => { const both = layers(xz.add(vec2(x, z).mul(d))).toVar(); return both.x.add(both.y.mul(whole)); };
        return vec2(at(1, 0).sub(at(-1, 0)), at(0, 1).sub(at(0, -1))).div(float(d).mul(2));
    });
    // ---------------- passes ----------------
    const here = () => floor(T.screenUV.mul(size)), inUpper = () => floor(T.screenCoordinate.xy);          // (the picture for the paint has two halves)
    const load = (map, p) => T.textureLoad(map, ivec2(clamp(p, 0, size - 1))).level(0);
    const pass = (name, node) => { const m = new T.MeshBasicNodeMaterial({ toneMapped: false, fog: false, depthTest: false, depthWrite: false }); m.name = name; m.fragmentNode = node; return m; };
    // Narrow raised things go: first every place takes the lowest height around it, then the highest
    // of those. What is wider than the circle comes back as it was, slopes too; the rest is ground.
    const NARROW = Math.max(1, Math.round(0.065 / texel)), circle = [];
    for (let x = -NARROW; x <= NARROW; x++) for (let z = -NARROW; z <= NARROW; z++) if (NARROW < 2 || Math.abs(x) + Math.abs(z) < NARROW * 2) circle.push([x, z]);
    const lowPass = pass('Snow: the lowest around', Fn(() => {
        const p = here().toVar(), low = float(1e6).toVar();
        for (const [x, z] of circle) { const r = load(seenMap, p.add(vec2(x, z))).r.toVar(); low.assign(min(low, select(r.lessThan(1e-3), 1e6, r))); }
        low.assign(select(low.greaterThan(1e5), 0, low));
        return vec4(floor(low), fract(low), 0, 1);          // (a half float alone is too coarse for some hundred metres)
    })());
    const solidPass = pass('Snow: solid ground', Fn(() => {
        const p = here().toVar(), h = load(seenMap, p).r.toVar(), high = float(0).toVar();
        const land = float(0).toVar();
        for (const [x, z] of circle) { const q = p.add(vec2(x, z)), low = load(ownCover, q); high.assign(max(high, low.r.add(low.g))); land.addAssign(step(1e-3, load(seenMap, q).r)); }
        // (Nothing seen at a place that has land all around is a crack between two pieces of it: snow lies over that, or it would fall into the depths there.)
        If(h.lessThan(1e-3).and(land.greaterThan(circle.length * 0.55)), () => { h.assign(high); });
        If(h.sub(high).greaterThan(0.1), () => {
            // the ground as it is seen beside the thing
            const sum = float(0).toVar(), n = float(0).toVar();
            for (const [x, z] of circle) { const b = load(seenMap, p.add(vec2(x, z))).r.toVar(), k = step(abs(b.sub(high)), 0.1).toVar(); sum.addAssign(b.sub(high).mul(k)); n.addAssign(k); }
            h.assign(high.add(sum.div(max(n, 1))));
        });
        return vec4(h, 0, 0, 1);
    })());
    const worldOf = p => p.add(0.5).div(size).sub(0.5).mul(u.span).add(u.center);
    // The wind: behind whatever stands higher the snow comes to rest, close before it the air is
    // squeezed and scours. Seen over a few directions, for wind is never quite steady.
    const airPass = pass('Snow: drifts and crowns', Fn(() => {
        const p = T.screenUV.mul(size).toVar(), h = load(ownHeights, floor(p)).r.toVar(), speed = length(u.wind).toVar(), blow = smoothstep(1, 9, speed).toVar();
        const way = u.wind.div(max(speed, 1e-3)).toVar(), lee = float(0).toVar(), scour = float(0).toVar();
        If(blow.greaterThan(0.01), () => {
            for (const turn of [-0.5, -0.25, 0, 0.25, 0.5]) {
                const c = Math.cos(turn), z = Math.sin(turn), d = vec2(way.x.mul(c).sub(way.y.mul(z)), way.x.mul(z).add(way.y.mul(c))).div(texel);
                const calm = float(0).toVar(), rough = float(0).toVar();
                for (const far of [0.35, 0.7, 1.2, 1.9, 2.9, 4.2, 6]) {
                    const up = load(ownHeights, floor(p.sub(d.mul(far)))).r.sub(h), ahead = load(ownHeights, floor(p.add(d.mul(far)))).r.sub(h);
                    calm.assign(max(calm, smoothstep(0.10, 0.55, up.div(far)).mul(smoothstep(0.12, 0.5, up))));
                    rough.assign(max(rough, smoothstep(0.5, 1.5, ahead.div(far)).mul(smoothstep(0.2, 0.7, ahead))));
                }
                lee.addAssign(calm.mul(0.2)); scour.addAssign(rough.mul(0.2));
            }
        });
        const open = float(0).toVar();
        for (const [x, z] of [[0, 0], [1, 0.4], [-1, -0.4], [0.4, -1], [-0.4, 1]]) open.addAssign(crownMap.sample(T.screenUV.add(vec2(x, z).mul(0.35 / span))).level(0).r.mul(0.2));
        // (its warmth and the light it throws back eat the snow beside it, and it catches what would fall there)
        const stem = float(0).toVar();
        for (const [r, k] of [[0.16, 0.6], [0.34, 0.4]]) for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) stem.addAssign(crownMap.sample(T.screenUV.add(vec2(x, z).mul(r / span))).level(0).g.oneMinus().mul(k / 4));
        open.mulAssign(stem.mul(1.5).min(1).mul(-0.6).add(1));
        return vec4(blow.mul(lee.mul(0.95).sub(scour.mul(0.7))).add(1), open, 0, 1);
    })());
    // Beside something that is not much higher than the snow is thick the ground rises to it in an arch, as high as
    // the thing and as wide as the snow lets it. (A wheel that looks out from under a car, or a sill below a window,
    // is no low thing: what stands right beside something much higher does not count. Nor does what sheds its own snow: a
    // steep face would fill itself up toward its upper end, and scraps of snow would hang in the air before it.)
    const drawn = shared(0), thick = max(drawn, 0.004);           // drawn: depth of snow the ground was made for
    const alonePass = pass('Snow: low things that stand alone', Fn(() => {
        const p = here().toVar(), h = load(ownHeights, p).r.toVar(), high = h.toVar();
        for (const r of [0.05, 0.10]) for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) high.assign(max(high, load(ownHeights, p.add(vec2(Math.round(x * r / texel), Math.round(z * r / texel)))).r));
        // (what holds it was asked at one texel of a cell: beside an edge the others may be of another level)
        const cell2 = floor(p.div(CELL)).toVar(), asked = load(ownHeights, floor(cell2.add(0.5).mul(CELL))).r;
        return vec4(floor(h), fract(h), step(high.sub(h), thick.mul(1.7)).mul(step(0.3, T.textureLoad(holdMap, ivec2(cell2)).level(0).r)).mul(step(abs(h.sub(asked)), 0.2)), 1);          // height in two parts, and whether it counts
    })());
    // The highest arch over a place, exactly: first every place notes what rises beside it most, along x and along z: how
    // much, and how far away. Then it looks along both ways again, over what has been noted. (Around either corner, for one
    // of them may lie on something higher, which passes nothing on.) The flank of an arch is never as steep as what counts
    // as an edge below. The notes stand in the picture of the near marks, which is drawn anew afterwards.
    const ARCH = 1.35, STEPS = 12, wideArch = thick.mul(Math.sqrt(1.76 * ARCH) / texel), stride = max(T.ceil(wideArch.div(STEPS)), 1);
    // (stands: how much higher the place itself lies than the ground around it.)
    const arch = (rise, far2, stands) => rise.mul(smoothstep(thick, thick.mul(2.5), rise.add(stands)).oneMinus()).sub(far2.mul(texel * texel / ARCH).div(thick)), heightOf = v => v.r.add(v.g);
    // Whether something beside stairs is low enough for an arch is not asked of the single tread but of the slope they have in common: from one
    // tread to the next the arch would begin at its full height, with a hollow face in front that nothing covers. Level ground and hillsides stand 0.
    const TREAD = [0.05, 0.10, 0.15].map(r => Math.max(1, Math.round(r / texel)));
    const standing = (p, h) => {
        const most = float(0).toVar(), out = float(0).toVar();
        for (const [x, z] of [[1, 0], [0, 1]]) {
            const sum = float(0).toVar(), n = float(1).toVar(), uneven = float(0).toVar();
            for (const r of TREAD) for (const s of [r, -r]) { const d = load(ownHeights, p.add(vec2(x * s, z * s))).r.sub(h).toVar(), k = step(abs(d), 0.26).toVar(); sum.addAssign(d.mul(k)); uneven.addAssign(abs(d).mul(k)); n.addAssign(k); }
            If(uneven.greaterThan(most), () => { most.assign(uneven); out.assign(sum.div(n).negate()); });
        }
        return out;
    };
    /** Looks along one way, `look` says how high the arch is from there; what is best goes to `best`, its distance to `at`. */
    const search = (look, best, at = float(0).toVar()) => {
        const by = stride.toVar(), one = d => { const high = look(d).toVar(); If(high.greaterThan(best), () => { best.assign(high); at.assign(d); }); };
        Loop({ start: -STEPS, end: STEPS, type: 'int', condition: '<=', name: 's' }, ({ s }) => { one(float(s).mul(by).toVar()); });
        If(by.greaterThan(1.5), () => { const d = at.toVar(); one(d.sub(1).toVar()); one(d.add(1).toVar()); });
        return at;
    };
    const notes = nearResolution >= size ? near : paper('snow-notes'), notesMap = texture(notes.texture); notesMap.updateMatrix = false;
    const notesPass = pass('Snow: what rises beside', Fn(() => {
        const p = floor(T.screenUV.mul(notes.width)).toVar(), out = vec4(-100, 0, -100, 0).toVar();
        If(max(p.x, p.y).lessThan(size), () => {
            const h = heightOf(load(ownCover, p)).toVar(), stands = standing(p, h);
            const note = way => {
                const rises = d => { const v = load(ownCover, p.add(way.mul(d))).toVar(); return mix(float(-100), heightOf(v).sub(h), v.b); }, best = float(0).toVar();
                const at = search(d => arch(rises(d).toVar(), d.mul(d), stands), best); return vec2(select(best.greaterThan(0), rises(at), -100), at);
            };
            out.assign(vec4(note(vec2(1, 0)), note(vec2(0, 1))));
        });
        return out;
    })());
    const groundPass = pass('Snow: the ground swells', Fn(() => {
        const p = here().toVar(), h = load(ownHeights, p).r.toVar(), best = float(0).toVar(), stands = standing(p, h);
        const along = (way, noted) => search(d => {
            const q = p.add(way.mul(d)).toVar(), v = load(ownCover, q).toVar(), n = noted(load(notesMap, q)).toVar(), rise = heightOf(v).sub(h).toVar(), far2 = d.mul(d).toVar();
            return max(arch(mix(float(-100), rise, v.b).toVar(), far2, stands), arch(rise.add(n.x).toVar(), far2.add(n.y.mul(n.y)), stands));
        }, best);
        along(vec2(0, 1), n => n.xy); along(vec2(1, 0), n => n.zw);
        return vec4(h.add(best), 0, 0, 1);
    })());
    // An edge is where two neighbouring texels lie far apart in height. The picture knows it only in steps
    // of a texel; the share of the texels around that lie on the higher side tells where it runs in between.
    const STEEP = Math.max(0.09, texel * 2.6), DISC = Math.max(0.14, texel * 2.6), around = Math.ceil(DISC / texel);
    const cellHere = () => floor(T.screenUV.mul(lines)), atCell = (map, p) => T.textureLoad(map, ivec2(clamp(p, 0, lines - 1))).level(0);
    // The slope over some two feet: a roof or a bank sheds its snow, a stone or a car is too short for that. What lies beyond an edge
    // says nothing: the land is felt for in steps of two texels, and where it jumps that side ends. (Not "where an edge is near":
    // beside its edge a slanted face would count as level and carry a loaf.)
    const holdPass = pass('Snow: what holds it', Fn(() => {
        const at = floor(cellHere().add(0.5).mul(CELL)).toVar(), h = load(ownHeights, at).r.toVar();
        const reach = Math.max(2, Math.round(0.25 / texel)), slant = Math.max(1, Math.round(0.18 / texel));
        const lean = (x, z) => {
            const long = Math.hypot(x, z), d = long * texel, n = Math.max(2, Math.round(long / 2)), leap = Math.max(STEEP * 1.25, 2.4 * d / n);
            const feel = s => {
                const before = h.toVar(), whole = float(1).toVar(), beside = load(ownHeights, at.add(vec2(Math.sign(x), Math.sign(z)).mul(s))).r.sub(h).mul(s / Math.hypot(Math.sign(x), Math.sign(z)) / texel).toVar();
                for (let k = 1; k <= n; k++) {
                    const next = load(ownHeights, at.add(vec2(Math.round(x * k / n) * s, Math.round(z * k / n) * s))).r.toVar();
                    whole.mulAssign(step(abs(next.sub(before)), leap)); before.assign(next);
                }
                return { way: before.sub(h).mul(s / d).toVar(), whole, beside };
            };
            const a = feel(1), b = feel(-1), p = mix(b.way, a.way, a.whole).toVar(), q = mix(a.way, b.way, b.whole).toVar();
            // (jumps on both sides: a narrow ledge, level toward one of its neighbours, or the flank of a cliff, which is steep toward both)
            return mix(clamp(select(abs(a.beside).lessThan(abs(b.beside)), a.beside, b.beside), -3, 3), mix(p.add(q).mul(0.5), select(abs(p).lessThan(abs(q)), p, q), smoothstep(1.2, 2.2, abs(p.sub(q)))), max(a.whole, b.whole));
        };
        const s1 = lean(slant, slant).toVar(), s2 = lean(slant, -slant).toVar();
        const slope = vec2(lean(reach, 0), lean(0, reach)).add(vec2(s1.add(s2), s1.sub(s2)).mul(Math.SQRT1_2)).mul(0.5);
        return vec4(smoothstep(0.74, 1.32, length(slope)).oneMinus(), 0, 0, 1);
    })());
    const edgesPass = pass('Snow: edges', Fn(() => {
        const at = cellHere().add(0.5).mul(CELL).toVar(), drop = float(0).toVar(), mid = float(0).toVar(), out = vec4(0).toVar();
        for (const [ax, az] of [[1, 0], [0, 1]]) for (const side of [-0.5, 0.5]) {
            const row = [-1.5, -0.5, 0.5, 1.5].map(s => load(ownGround, floor(at.add(vec2(ax * s + az * side, az * s + ax * side)))).r.toVar());
            for (const [i, less] of [[1, 0], [0, 0.02], [2, 0.02]]) {
                const d = abs(row[i].sub(row[i + 1])).toVar(), more = d.greaterThan(STEEP).and(d.sub(less).greaterThan(drop)).toVar();
                mid.assign(select(more, row[i].add(row[i + 1]).mul(0.5), mid)); drop.assign(select(more, d.sub(less), drop));
            }
        }
        If(drop.greaterThan(0), () => {
            const all = float(0).toVar(), up = vec2(0).toVar(), low = float(0).toVar(), way = vec2(0).toVar(), first = floor(at).toVar();
            // for both sides: weight, height, its square, height by place; place, place squared
            const sides = [0, 1].map(() => ({ a: vec4(0).toVar(), h: vec2(0).toVar(), d: vec4(0).toVar(), xz: float(0).toVar() }));
            Loop(around * 2 + 1, around * 2 + 1, ({ i, j }) => {
                const q = first.add(vec2(float(i), float(j))).sub(around).toVar(), d = q.add(0.5).sub(at).mul(texel / DISC).toVar(), w = max(dot(d, d).oneMinus(), 0).toVar();
                w.mulAssign(w); const h = load(ownGround, q).r.toVar(), above = w.mul(step(mid, h)).toVar();
                all.addAssign(w); up.addAssign(vec2(1, h.sub(mid)).mul(above)); low.addAssign(h.sub(mid).mul(w.sub(above))); way.addAssign(d.mul(above));
                const e = h.sub(mid).toVar();
                for (const [s, k] of [[sides[0], above], [sides[1], w.sub(above).toVar()]]) { s.a.addAssign(vec4(1, e, e.mul(e), 0).mul(k)); s.h.addAssign(d.mul(e).mul(k)); s.d.addAssign(vec4(d, d.mul(d)).mul(k)); s.xz.addAssign(d.x.mul(d.y).mul(k)); }
            });
            const part = up.x.div(all).toVar();
            If(part.greaterThan(0.02).and(part.lessThan(0.98)), () => {
                // from that share the distance of the line from the middle of the disc (a fit, right to a hundredth of its radius)
                const s = part.mul(2).sub(1).toVar(), s2 = s.mul(s).toVar(), s6 = s2.mul(s2).mul(s2).toVar();
                const off = s.mul(s2.mul(0.1175).add(s6.mul(0.0645)).add(s6.mul(s6).mul(s2).mul(0.1275)).add(0.4899)).mul(DISC);
                const above = up.y.div(up.x).toVar(), under = low.div(max(all.sub(up.x), 1e-4)).toVar();
                // Where three levels meet, at the corner of a tread, way and heights are only a mixture: one is added to the distance
                // as a mark. It shows in what the heights of a side still scatter when its slope is taken out (a gable, a window).
                const scatter = ({ a, h, d, xz }) => {
                    const n = max(a.x, 1e-4), m = d.xy.div(n).toVar(), e = a.y.div(n).toVar(), c = h.div(n).sub(m.mul(e)).toVar(), s = d.zw.div(n).sub(m.mul(m)).toVar(), k = xz.div(n).sub(m.x.mul(m.y)).toVar();
                    return a.z.div(n).sub(e.mul(e)).sub(c.x.mul(c.x).mul(s.y).add(c.y.mul(c.y).mul(s.x)).sub(c.x.mul(c.y).mul(k).mul(2)).div(max(s.x.mul(s.y).sub(k.mul(k)), 1e-6)));
                };
                const falls = max(above.sub(under), 0.01).toVar(), uneven = sqrt(max(max(scatter(sides[0]), scatter(sides[1])), 0));
                out.assign(vec4(normalize(way.add(vec2(1e-9, 0))).mul(falls), off.add(step(max(falls.mul(0.08), 0.022), uneven)), mid.sub(below).add(above.add(under).mul(0.5))));
            });
        });
        return out;
    })());
    // A low edge that runs close above another one is a fold in the flank of something, not its end: snow lies
    // over it. (The treads of stairs are wider than that. The pieces come from the picture of the outline: they
    // are drawn there first, and it is made after them.)
    const FOLD = Math.round(0.28 / wide);
    const foldsPass = pass('Snow: edges without folds', Fn(() => {
        const p = cellHere().toVar(), own = atCell(outlineMap, p).toVar(), falls = length(own.xy).toVar();
        // (and what is lower than the snow is deep is swallowed: steps become waves)
        const out = select(falls.lessThan(drawn.mul(0.95)), vec4(0), own).toVar();
        If(falls.greaterThan(1e-3).and(falls.lessThan(0.26)), () => {
            const n = own.xy.div(falls).toVar();
            Loop(FOLD * 2 + 1, FOLD * 2 + 1, ({ i, j }) => {
                const d = vec2(float(i), float(j)).sub(FOLD).toVar(), other = atCell(outlineMap, p.add(d)).toVar(), deeper = length(other.xy).toVar();
                // where the line of the other piece passes, seen from this one: on its lower side, the same way round
                const down = dot(n, d.mul(wide)).sub(dot(n, other.xy.div(max(deeper, 1e-3))).mul(lineAt(other.z))).add(lineAt(own.z)).toVar();
                If(deeper.greaterThan(falls.mul(0.9)).and(dot(n, other.xy).greaterThan(deeper.mul(0.5))).and(down.lessThan(-0.02)).and(down.greaterThan(-0.24)).and(own.w.greaterThan(other.w)), () => { out.assign(vec4(0)); });
            });
        });
        return out;
    })());
    // The way to the next edge, from its higher side and from its lower one. The nearest pieces of edges
    // speak together, so the lines of equal distance are as smooth as a drawn curve.
    const NEAR = Math.round(0.40 / wide), LEDGE = Math.max(0.17, wide * 2.8);
    const outlinePass = pass('Snow: outlines', Fn(() => {
        const p = cellHere().toVar(), at = p.add(0.5).mul(CELL).toVar();
        const speak = (d, say) => {
            const e = atCell(edgeMap, p.add(d)).toVar(), falls = length(e.xy).toVar();
            If(falls.greaterThan(1e-3), () => {
                const n = e.xy.div(falls).toVar(), v = d.mul(-wide).toVar(), s = dot(n, v).add(lineAt(e.z)).toVar();
                const along = abs(n.x.mul(v.y).sub(n.y.mul(v.x))).toVar();
                say({ n, s, along, far: length(vec2(s, max(along.sub(wide * 1.5), 0))).toVar(), falls, mid: e.w, mixed: step(0.5, e.z) });
            });
        };
        // Close to an edge the texel below the place may still be one of the other side: step away from the line first.
        // (The line of the piece that lies closest beside; one at a corner hardly knows where it runs. And always to one of the
        // sides: a wall on round numbers runs exactly through the middle of the cells.)
        const best = float(1e6).toVar(), away = vec2(0).toVar();
        Loop(5, 5, ({ i, j }) => { speak(vec2(float(i), float(j)).sub(2).toVar(), ({ n, s, along, mixed }) => {
            const far = abs(s).add(along.mul(0.35)).add(mixed.mul(0.12)).toVar();
            If(far.lessThan(best), () => { best.assign(far); away.assign(n.mul(select(s.greaterThan(0), 1, -1)).mul(max(float(1.5 * texel).sub(abs(s)), 0))); });
        }); });
        const own = load(ownGround, floor(at.add(away.div(texel)))).r.sub(below).toVar();
        // summed up: way, distance, weight; then how deep it falls and how high the middle of the drop lies, with a weight. Both
        // for what rises beside the place and for what falls: a ledge has one of each, and their mean would be neither.
        const rise = vec4(0).toVar(), fall = vec4(0).toVar(), risen = vec3(0).toVar(), fallen = vec3(0).toVar();
        Loop(NEAR * 2 + 1, NEAR * 2 + 1, ({ i, j }) => {
            const d = vec2(float(i), float(j)).sub(NEAR).toVar();
            If(dot(d, d).lessThan((NEAR + 0.3) ** 2), () => { speak(d, ({ n, s, along, far, falls, mid, mixed }) => {
                // An edge whose line and whose height disagree about this place belongs to something else. (Halfway up,
                // on a ramp that leans against the thing, the line alone decides; but only beside the piece itself, for
                // farther along the thing may have turned a corner: there the height must say so clearly, and a piece that is
                // only a mixture says nothing.)
                const high = s.greaterThan(0).toVar(), t = along.div(wide * 1.5), over = own.sub(mid).div(falls).toVar();
                const sure = smoothstep(wide, wide * 2, along).mul(mix(0.5, 9, mixed)).sub(0.35).toVar();
                If(select(high, over, over.negate()).greaterThan(sure), () => {
                    const w = exp(far.div(-0.02).sub(t.mul(t))).toVar(), says = vec4(n, far, 1).mul(w).toVar(), lies = vec3(falls, mid, 1).mul(w).mul(mixed.mul(-0.95).add(1)).toVar();
                    fall.addAssign(select(high, says, vec4(0))); rise.addAssign(select(high, vec4(0), says)); fallen.addAssign(select(high, lies, vec3(0))); risen.addAssign(select(high, vec3(0), lies));
                });
            }); });
        });
        const up = select(rise.w.greaterThan(1e-13), min(rise.z.div(max(rise.w, 1e-13)), 0.4), 0.4).toVar(), down = select(fall.w.greaterThan(1e-13), min(fall.z.div(max(fall.w, 1e-13)), 0.4), 0.4).toVar();
        // A ledge narrower than a hand and a half carries paint, no cushion: for what stands above it, it is
        // outside; for the ground beside, it is part of the thing.
        const along = dot(rise.xy, fall.xy).div(max(length(rise.xy).mul(length(fall.xy)), 1e-30)).toVar();
        // (softly, so that the outline crosses over where a ledge widens into something that carries snow)
        const ledge = smoothstep(LEDGE, LEDGE + 0.07, up.add(down)).oneMinus().mul(smoothstep(0.35, 0.7, along)).toVar();
        // Otherwise a place counts as beside the higher thing (or above the lower one) within a good cell of that edge
        // (less, and the line would slip through between two cells), or
        // where there is no other near: a tread belongs to its own front edge nearly up to the next riser. Where two
        // edges cross, a cell lies between that is far from either, so that no line runs from one meaning into the other.
        const beside = (a, b) => select(a.lessThan(wide * 1.38).or(a.lessThan(b).and(b.greaterThan(0.39))), a.negate(), select(a.lessThan(wide * 2.35).and(along.lessThan(0.5)), float(-0.4), b));
        // (never far outside, or the line would tear where the ledge ends)
        const cushion = mix(beside(up, down), clamp(up, 0.004, wide).negate(), ledge), ground = mix(beside(down, up), clamp(down, 0.004, wide).negate(), ledge);
        const edge = select(up.lessThan(down), risen, fallen);
        // (the drop is negative where this side is too steep for snow: along its edges no strips are needed)
        return vec4(cushion, ground, edge.x.div(max(edge.z, 1e-15)).mul(select(atCell(holdMap, p).r.lessThan(0.1), -1, 1)), own);
    })());
    // How much stays. Nothing here is a border: toward a steep place, a wall or a crown the cover grows
    // thinner over a hand's breadth or two and dives into the paint below it.
    const SHOULDER = 0.17, rays = [0, 1, 2, 3, 4, 5, 6, 7].map(k => [0.085, 0.165, 0.245, 0.33].map(r => [Math.round(Math.cos(k * Math.PI / 4) * r / wide), Math.round(Math.sin(k * Math.PI / 4) * r / wide)]).filter(([x, z], i, all) => (x || z) && !all.slice(0, i).some(o => o[0] === x && o[1] === z)));
    const bedPass = pass('Snow: how much stays', Fn(() => {
        const bareAt = q => load(ownHeights, floor(q.add(0.5).mul(CELL))).r;
        const p = cellHere().toVar(), h = bareAt(p).toVar(), near = atCell(outlineMap, p).toVar(), xz = p.add(0.5).div(lines).sub(0.5).mul(u.span).add(u.center).toVar();
        // Before a face that falls away too steep for snow the cover thins out, to a round shoulder, and ends in the paint. (Else it would end in
        // the air, a hand above that edge, and one could look in below it. Where the ground jumps there is a rim, and no shoulder; and a steep
        // place shorter than two steps of this search the snow bridges, unless a cliff follows that one may look up at.)
        // (All of it softly: with hard limits one cell of a round flank thinned out and the next one did not, and the rim along it hung in folds like a curtain.)
        const thins = float(1).toVar();
        for (const ray of rays) {
            let before = h, gone = 0, last = null; const goesOn = float(1).toVar();
            for (const [x, z] of ray) {
                const far = Math.hypot(x, z) * wide, q = p.add(vec2(x, z)), next = bareAt(q).toVar(), falls = h.sub(next).toVar(), holds = atCell(holdMap, q).r.toVar();
                const drops = before.sub(next).toVar(), on = smoothstep(2.7 * (far - gone) + 0.04, 3.5 * (far - gone) + 0.06, drops).oneMinus().toVar();
                if (last) {
                    const left = max(last.holds, select(drops.greaterThan(1), 0, mix(1, holds, on))).add(max(float(gone).sub(last.falls.mul(0.5)), 0).div(SHOULDER)).min(1);
                    thins.assign(min(thins, mix(1, left, smoothstep(gone * 0.2, gone * 0.42, last.falls.mul(goesOn)))));
                }
                goesOn.mulAssign(on); before = next; gone = far; last = { falls, holds };
            }
        }
        // around a trunk or along a wall lies a shallow well
        const well = smoothstep(0, 0.32, near.x.negate()).oneMinus().mul(step(near.x, 0)).mul(smoothstep(0.35, 0.8, near.z)).mul(0.26).oneMinus();
        // A ledge narrower than a hand and a half (it lies outside of both, see the outline) wears paint alone: no strip runs along it, and
        // a cushion without its round end would hang over a lamp or a sill like a handle, open below.
        const narrow = max(near.x, near.y).lessThan(0).and(min(near.x, near.y).greaterThan(-wide * 1.2));
        const blown = airMap.sample(T.screenUV).level(0).toVar();
        const uneven = T.mx_noise_float(xz.mul(0.34)).mul(0.11).add(T.mx_noise_float(xz.mul(1.25)).mul(0.05)).add(1);
        return vec4(atCell(holdMap, p).r.mul(thins).mul(step(1e-3, h)).mul(blown.r).mul(mix(0.25, 1, blown.g)).mul(uneven).mul(well).mul(select(narrow, 0, 1)), h.sub(below), 0, 1);
    })());
    /** The same for a texel: from those of the nine cells around it that lie on its own level, or the ground's snow would creep up a wall's last row. (By an even bell of
     *  weights: what holds snow on a round flank jumps from cell to cell, and mixed by four alone that stood as sharp folds in every rim.) */
    const staysAt = p => {
        const i = floor(p.add(0.5).div(CELL)).toVar(), f = p.add(0.5).div(CELL).sub(i).sub(0.5).toVar(), h = load(ownHeights, p).r.sub(below).toVar(), own = vec2(0).toVar(), all = float(0).toVar();
        const bell = (v, k) => (k ? v.mul(k).add(0.5).mul(v.mul(k).add(0.5)).mul(0.5) : float(0.75).sub(v.mul(v)));
        for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
            const c = atCell(bedMap, i.add(vec2(x, z))).toVar(), w = bell(f.x, x).mul(bell(f.y, z)).add(1e-3).toVar();
            own.addAssign(vec2(c.r, 1).mul(w).mul(smoothstep(0.14, 0.24, abs(c.g.sub(h))).oneMinus())); all.addAssign(c.r.mul(w));
        }
        return select(own.y.greaterThan(1e-3), own.x.div(max(own.y, 1e-4)), all).toVar();
    };
    // Every piece of the traced line lays down the strip of land it can carry: its ends and the ways at its ends
    // are those of the strips of snow, so what is marked here is what they cover. (Pieces beyond the end of an
    // edge mark nothing, nor does one that has no snow on its side: its strip is not drawn, and the net has to go on there.)
    const strips = new T.InstancedBufferGeometry(), stripData = new T.InstancedInterleavedBuffer(new Float32Array(12000 * PIECE), PIECE);
    // (Never marked as dynamic, here and wherever lists change: three sends such a one to the card again in every pass of every frame, changed or not.)
    strips.setAttribute('position', new T.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]), 3)); strips.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5]);
    ['pieceEnds', 'pieceWays', 'pieceShape', 'pieceRoom'].forEach((name, i) => strips.setAttribute(name, new T.InterleavedBufferAttribute(stripData, 4, i * 4)));
    strips.instanceCount = 0;
    const besidePass = pass('Snow: beside the outline', null);
    {
        const ends = T.attribute('pieceEnds', 'vec4'), ways = T.attribute('pieceWays', 'vec4'), rooms = T.attribute('pieceRoom', 'vec4'), shape = T.attribute('pieceShape', 'vec4'), side = T.positionGeometry.y;
        // (at the end that runs into something the mark stops a cell of the net sooner than the strip, or a cell across that end would be missing)
        const less = min(float(0.07).div(max(length(ends.zw.sub(ends.xy)), 0.01)), 0.6), here1 = clamp(T.positionGeometry.x, select(rooms.w.greaterThan(2.5), less, 0), select(rooms.w.greaterThan(1.5).and(rooms.w.lessThan(2.5)), less.oneMinus(), 1));
        const p = mix(ends.xy, ends.zw, here1), way = normalize(mix(ways.xy, ways.zw, here1)), upper = rooms.z.greaterThan(0), into = way.mul(rooms.z), free = select(upper, mix(shape.z, shape.w, here1), mix(rooms.x, rooms.y, here1));
        const stays = d => bedMap.sample(p.add(into.mul(d)).sub(u.center).div(u.span).add(0.5)).level(0).r, near1 = min(select(upper, texel * 2.2, texel * 3.2), free.mul(0.5));
        const lies = min(stays(near1).mul(1.35), stays(min(near1.add(0.10), free.mul(0.9)))).mul(u.depth);          // (as snow_surface.js has it)
        const xz = p.add(way.mul(side.mul(HALF)).mul(select(abs(rooms.w.sub(1)).lessThan(0.5).or(fract(rooms.w).greaterThan(0.3)).or(lies.lessThan(0.012)), 0, 1))), ndc = xz.sub(u.center).div(u.span).mul(2);
        besidePass.vertexNode = vec4(ndc.x, ndc.y.negate(), 0.5, 1); besidePass.fragmentNode = vec4(abs(T.varying(side)), 0, 0, 1);
        Object.assign(besidePass, { side: T.DoubleSide, forceSinglePass: true, transparent: true, blending: T.CustomBlending, blendEquation: T.MinEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendEquationAlpha: T.MinEquation, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor });
    }
    const stripMesh = new T.Mesh(strips, besidePass); stripMesh.frustumCulled = false;
    const whole = shared(0), remembered = p => load(history, p).mul(vec4(1, vec3(whole)));        // whole: 0 while it holds the depth alone
    const shift = shared(new T.Vector2()), grown = shared(0), melted = shared(0), keep = shared(0), rose = shared(0), compare = shared(0);
    const statePass = pass('Snow: the history', Fn(() => {
        const p = here().toVar(), from = p.add(shift).toVar(), stays = staysAt(p);
        const s = vec4(u.depth.mul(stays), 0, 0, 0).toVar();
        const inside = from.x.greaterThanEqual(0).and(from.y.greaterThanEqual(0)).and(from.x.lessThan(size)).and(from.y.lessThan(size));
        If(keep.greaterThan(0).and(inside), () => {
            const old = remembered(from).toVar();
            // new snow falls into the prints, and what stood sharp grows round
            const fill = grown.mul(stays).toVar();
            s.assign(vec4(max(old.x.add(fill).sub(melted.mul(old.z.mul(0.6).add(1))), 0),
                max(old.y.sub(fill.mul(0.7)), 0), old.z.mul(exp(fill.mul(-70))), old.w.mul(exp(fill.mul(-20)).mul(exp(melted.mul(-12))))));
            // Something has moved in: it brings no snow along. Something has gone: its place looks like the land around.
            If(compare.greaterThan(0), () => {
                const step = load(movedMap, p).r.toVar();
                s.assign(select(step.greaterThan(0.5), vec4(0), select(step.lessThan(-0.5), vec4(u.depth.mul(stays), 0, 0, 0), s)));
            });
        });
        return s;
    })());
    // The new heights first go into the picture of the ground: beside the old ones it shows what has moved in (1) or gone (-1).
    // The note stands in the picture for the paint, which is drawn anew afterwards. Then the new ones take the old ones' place.
    const movedPass = pass('Snow: what has moved', Fn(() => {
        const p = inUpper().toVar(), from = p.add(shift).toVar(), step1 = load(ownGround, p).r.add(rose).sub(load(ownHeights, from).r).toVar();
        return vec4(select(step1.greaterThan(0.12), 1, select(step1.lessThan(-0.12), -1, 0)), 0, 0, 1);
    })());
    const keepPass = pass('Snow: the new heights', Fn(() => vec4(load(ownGround, here()).r, 0, 0, 1))());
    const coverPass = pass('Snow: the cover', Fn(() => {
        const p = here().toVar(), s = remembered(p).toVar(), h = load(ownGround, p).r.toVar();
        // A cover is smoother than what it lies on: forms narrower than it is thick are filled up or
        // rounded off (a ridge, a stone, the lines of a car, steps lower than the snow is deep). Both
        // sides together, so that a plane stays a plane; what falls deeper than the snow is an edge.
        const even = float(0).toVar(), reach = min(s.x.mul(1.15), 0.34).div(texel).toVar(), step2 = s.x.mul(1.15).toVar();
        If(s.x.greaterThan(0.012), () => {
            for (const [r, k] of [[0.3, 0.124], [0.62, 0.082], [1, 0.044]]) for (const [x, z] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]]) {
                const d = floor(vec2(x, z).mul(reach.mul(r)).add(0.5)).toVar();
                const a = load(ownGround, p.add(d)).r.sub(h).toVar(), b = load(ownGround, p.sub(d)).r.sub(h).toVar();
                const most = max(length(d).mul(texel * 0.75).add(jump * 0.4), step2);
                even.addAssign(a.add(b).mul(k / 2).mul(smoothstep(0.85, 1.2, max(abs(a), abs(b)).div(most)).oneMinus()));
            }
        });
        return vec4(s.x.add(clamp(even, s.x.mul(-0.6), s.x.mul(0.6))), max(s.yzw, 0));
    })());
    // Objects seen from below: snow that stands higher than their underside is pressed down to it.
    const beneath = p => load(seenMap, vec2(p.x, float(size - 1).sub(p.y))).r;
    const pressPass = pass('Snow: pressed by objects', Fn(() => {
        const p = here().toVar(), h = load(ownHeights, p).r.toVar(), deep = load(ownCover, p).r.toVar(), b = beneath(p).toVar();
        const sunk = b0 => select(b0.greaterThan(1e-3).and(b0.greaterThan(h.sub(0.5))), clamp(h.add(deep).sub(b0), 0, deep), 0);
        const down = sunk(b).toVar(), beside = float(0).toVar(), most = max(deep.mul(0.94), 1e-4).toVar();
        for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) beside.assign(max(beside, sunk(beneath(p.add(floor(vec2(x, z).mul(0.06 / texel).add(0.5)))))));
        const broken = T.mx_noise_float(worldOf(p).mul(19)).mul(0.5).add(0.5);
        // as deep as a load in deep snow would have to sink for this
        const press = most.mul(T.log(clamp(down.div(most), 0, 0.985).oneMinus())).negate();
        return vec4(-1000, press, smoothstep(0.002, 0.01, down), select(down.greaterThan(0.002), 0, min(beside.mul(0.25), 0.035).mul(broken)));
    })());
    // x: the height below which the sky no longer sees a place, y: metres to the outline, positive on what stands out.
    // Things lower than the snow is deep hide nothing. Where a load has reached the ground both say no: the place counts as
    // lying a hand's breadth below what the sky sees, and as covered. Both change over a texel or two, so the border is a line.
    // z: how well the ground holds snow, felt over two feet.
    const paintPass = pass('Snow: for the paint', Fn(() => {
        const p = inUpper().toVar(), high = float(-1000).toVar(), holds = float(0).toVar(), l = lying(worldOf(p)).toVar(), texels = [-1, 0, 1].flatMap(x => [-1, 0, 1].map(z => p.add(vec2(x, z))));
        for (const q of texels) high.assign(max(high, load(ownHeights, q).r));
        // (what holds snow: up there, not on the land below a brink that runs through these texels)
        for (const q of texels) holds.assign(max(holds, holdMap.sample(q.add(0.5).div(size)).level(0).r.mul(step(high.sub(0.2), load(ownHeights, q).r))));
        const trodden = smoothstep(0.002, 0.007, l.x).oneMinus().mul(smoothstep(0.004, 0.012, l.y)).toVar();
        // (Where the land as a whole is too steep for snow there is no paint either, as if something lay above it: single level faces on such a flank wore scraps.)
        const sheds = smoothstep(0, 0.05, holds).oneMinus().toVar();          // (only there: below a thinning sheet the paint is what shows in its gaps)
        return vec4(high.sub(below).sub(drawn.mul(0.95)).add(trodden.mul(0.27)).add(sheds.mul(0.6)), max(outlineMap.sample(p.add(0.5).div(size)).level(0).x, max(trodden, sheds).sub(0.5).mul(0.1)), holds, 1);
    })());
    const wipePass = pass('Snow: no marks far out', vec4(0));
    const probePass = pass('Snow: for the host', Fn(() => { const xz = T.screenUV.sub(0.5).mul(u.span).add(u.center).toVar(); return vec4(lying(xz).x, support(xz).sub(u.floorY).sub(below), 0, 1); })());          // how deep, and how high that lies
    const highest = { transparent: true, blending: T.CustomBlending, blendEquation: T.MaxEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor,
        blendEquationAlpha: T.MaxEquation, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor };
    Object.assign(pressPass, highest);
    const quad = new T.QuadMesh(statePass);

    const stats = { resolution: size, radius, texel, heightPictures: 0, statePasses: 0, marks: 0, solidMeshes: 0,
        nearResolution, nearTexel: nearRadius * 2 / nearResolution, readBacks: 0, active: false, farRadius, farTexel, farPictures: 0,
        get bytes() { return made ? size * size * (5 * 4 + 4 + 16 + (pressers.size ? 16 : 4)) + lines * lines * 22 + nearResolution * nearResolution * 8 + coarse * coarse * 20 : 0; } };

    // ---------------- marks ----------------
    // x z cos sin | half length, half width, how deep in deep snow, kind | snow fallen when it was made, seed, metres along the track, side
    const KINDS = { boot: 0, tyre: 1, sledge: 2, none: 3 };
    const marks = [], waiting = [];
    const data = ['markPlace', 'markShape', 'markMore'].map(() => new T.InstancedBufferAttribute(new Float32Array(marksLimit * 4), 4));
    const markGeometry = new T.InstancedBufferGeometry();
    markGeometry.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    markGeometry.setIndex([0, 1, 2, 0, 2, 3]);
    ['markPlace', 'markShape', 'markMore'].forEach((name, i) => { markGeometry.setAttribute(name, data[i]); });
    markGeometry.instanceCount = 0;
    const MARGIN = 0.30;          // metres beside a mark for what was pushed out of it
    const markMaterial = pass('Snow: marks', null);
    const into = { center: shared(new T.Vector2()), span: shared(1), texel: shared(texel), coarse: shared(1), far: shared(0) };
    {
        const place = T.attribute('markPlace', 'vec4'), shape = T.attribute('markShape', 'vec4'), more = T.attribute('markMore', 'vec4');
        const local = T.positionGeometry.xy.mul(shape.xy.add(MARGIN)), ahead = place.zw, right = vec2(place.w.negate(), place.z);
        const xz = place.xy.add(ahead.mul(local.x)).add(right.mul(local.y));
        const ndc = xz.sub(into.center).div(into.span).mul(2);
        markMaterial.vertexNode = vec4(ndc.x, ndc.y.negate(), 0.5, 1);
        const at = T.varying(local), where = T.varying(xz), s = T.varying(shape), m = T.varying(more);
        // two circles and what lies between them
        const capsule = (q, a, b, r1, r2) => {
            const axis = b.sub(a), l = length(axis), y = dot(q.sub(a), axis.div(l)), x = abs(dot(q.sub(a), vec2(axis.y.negate(), axis.x).div(l)));
            const k = r1.sub(r2).div(l), c = sqrt(max(k.mul(k).oneMinus(), 0)), side = y.mul(c).sub(x.mul(k)).toVar();
            return select(side.lessThan(0), length(vec2(x, y)).sub(r1), select(side.greaterThan(c.mul(l)), length(vec2(x, y.sub(l))).sub(r2), x.mul(c).add(y.mul(k)).sub(r1)));
        };
        // a bar every `RIB` metres; without edges finer than a texel, which would swim
        const RIB = Math.max(0.026, stats.nearTexel * 2.9), wave = v => T.cos(v.mul(Math.PI * 2 / RIB)).mul(-0.5).add(0.5);
        markMaterial.fragmentNode = Fn(() => {
            const q = at.toVar(), hl = s.x.toVar(), hw = s.y.toVar(), fell = max(u.fallen.sub(m.x), 0).toVar(), fine = into.coarse.oneMinus();
            const d = float(0).toVar(), stands = float(0).toVar(), ends = float(1).toVar(), pushed = float(0).toVar(), harder = float(1).toVar();
            const noise = (scale, shift) => T.mx_noise_float(vec3(where.mul(scale), m.y.add(shift)));
            const broken = noise(17, 0).mul(0.5).add(0.5).toVar(), crumbs = noise(43, 0).toVar();
            // Clods of broken snow: flat rounded chunks, longer than wide, many small ones and few large. Each lies in
            // a square of its own, there or not there by chance; the squares are turned against the track and against
            // each other, or the clods would stand in rows. (Counted round in a ring of 1024: chance knows no numbers
            // below zero, and all clods west or north of the origin would be the same.)
            const lumps = (square, largest, often, seed, turn) => {
                const c = Math.cos(turn), n = Math.sin(turn), on = vec2(where.x.mul(c).sub(where.y.mul(n)), where.x.mul(n).add(where.y.mul(c))).div(square).add(turn).toVar(), id = T.mod(floor(on), 1024).toVar();
                const chance = (a, b, k) => T.hash(id.x.mul(a).add(id.y.mul(b)).add(seed + k));
                const r = vec4(chance(127, 311, 0), chance(269, 183, 3), chance(113, 271, 7), chance(419, 71, 11)).toVar(), way = chance(53, 197, 17).toVar(), a = way.mul(Math.PI * 2).toVar();
                const wide = r.z.mul(r.z).mul(0.75).add(0.25).mul(largest).toVar(), away = fract(on).sub(r.xy.mul(0.44).add(0.28)).mul(square).toVar();
                const lies = vec2(away.x.mul(T.cos(a)).sub(away.y.mul(T.sin(a))), away.x.mul(T.sin(a)).add(away.y.mul(T.cos(a))).mul(1.45)).toVar();
                const q = clamp(dot(lies, lies).div(wide.mul(wide)).add(crumbs.mul(0.55)), 0, 1).oneMinus();
                return smoothstep(0, 0.62, q).mul(wide).mul(way.mul(0.30).add(0.38)).mul(step(r.w, often));
            };
            If(s.w.lessThan(0.5), () => {
                // The sole, seen from above, outer side toward +y, drawn for a boot of 30 x 11 cm:
                // a heel cut straight in front, a waist, the ball, round toes.
                const k = hl.div(0.15).toVar(), c = vec2(q.x.div(k), q.y.mul(m.w).mul(0.055).div(hw)).toVar();
                const part = (ax, ay, bx, by, r1, r2) => capsule(c, vec2(ax, ay), vec2(bx, by), float(r1), float(r2));
                const heel = max(part(-0.108, 0, -0.030, 0, 0.040, 0.041), c.x.add(0.046));
                const ball = max(min(part(-0.010, 0.002, 0.045, 0.003, 0.043, 0.053), part(0.045, 0.003, 0.104, -0.006, 0.053, 0.044)), c.x.add(0.013).negate());
                const waist = max(abs(c.y.add(0.002)).sub(0.036), abs(c.x.add(0.0295)).sub(0.022));
                d.assign(min(min(heel, ball), waist).mul(k));
                // the bar before the heel stays standing, and ribs between the lugs
                const bar = smoothstep(-0.050, -0.041, c.x).mul(smoothstep(-0.018, -0.009, c.x).oneMinus());
                stands.assign(max(wave(c.x.add(abs(c.y).mul(0.30))).mul(smoothstep(-0.016, -0.006, d).oneMinus()).mul(fine).mul(0.007), bar.mul(0.034)));
                harder.assign(smoothstep(-0.05, -0.03, c.x).oneMinus().mul(0.15).add(smoothstep(0.07, 0.13, c.x).mul(0.10)).add(1));
                // pushed up at the toes and on the outer side, and only here and there
                const front = smoothstep(-0.015, 0.135, c.x).mul(0.55).add(smoothstep(-0.01, 0.04, c.y).mul(0.30));
                pushed.assign(smoothstep(0, 0.010, d).mul(smoothstep(0.012, 0.042, d).oneMinus()).mul(smoothstep(0.45, 0.80, front.add(broken.sub(0.5).mul(1.1))))
                    .mul(min(s.z.mul(0.09), 0.015)).mul(clamp(crumbs, -0.4, 0.6).mul(0.9).add(0.55)));
            }).Else(() => {
                const across = abs(q.y).toVar(), a = across.div(hw).toVar(), tyre = step(s.w, 1.5).mul(fine).toVar();
                // straight bars across each half, shifted against each other, and what the groove in the middle leaves
                const bars = wave(m.z.add(q.x).add(across.mul(0.14)).add(select(q.y.greaterThan(0), RIB / 2, 0))).toVar(), worn = smoothstep(0.30, 0.55, noise(5, 3).mul(0.5).add(0.5)).mul(0.55).add(0.45);
                // (the bars hardly touch the edge: more, and the whole wall would be fluted like a hose)
                d.assign(across.sub(hw).add(bars.sub(0.5).mul(0.0006).mul(tyre)).add(noise(9, 5).mul(0.009))); ends.assign(step(abs(q.x), hl.add(0.02)));
                stands.assign(max(bars.mul(smoothstep(0.90, 1, a).oneMinus()).mul(worn).mul(0.0095), smoothstep(0.05, 0.15, a).oneMinus().mul(0.013)).mul(tyre));
                // They fell off the wall: thick at its edge, single ones farther out, a belt about as wide as the rut, in
                // heaps with gaps between them, and none beside shallow tracks.
                const heaps = smoothstep(0.38, 0.72, noise(1.9, 21).mul(0.5).add(0.5)).mul(1.7).add(0.12);
                const often = clamp(exp(max(d, 0).div(-0.085)).mul(0.55).mul(heaps).add(0.012), 0, 1).toVar();
                pushed.assign(max(max(lumps(0.121, 0.040, often.mul(0.75), 0, 0.41), lumps(0.083, 0.021, often, 40, 1.13)), lumps(0.047, 0.0105, often.mul(1.25), 80, 2.02))
                    .mul(smoothstep(0.002, 0.014, d)).mul(smoothstep(0.19, 0.29, d).oneMinus()).mul(smoothstep(0.05, 0.16, u.depth)));
            });
            // the wall stands crisp on some sides and has crumbled on others
            // (Two texels wide where there is room: one alone would lie across the picture's grid in even steps, and the
            // rut look like a ribbed hose.)
            const loose = smoothstep(0.52, 0.9, noise(8, 9).mul(0.5).add(0.5)).toVar(), wall = max(max(into.texel.mul(0.9), min(into.texel.mul(2.1), hw.mul(0.55))), 0.006).add(loose.mul(0.026)).toVar();
            const inside = smoothstep(wall.negate(), wall.mul(0.6), d.add(crumbs.mul(loose.mul(0.010).add(0.002)))).oneMinus().mul(ends).toVar();
            const press = max(s.z.mul(harder).mul(inside).sub(fell.mul(0.7)), 0);
            const rim = max(pushed.mul(ends), stands.mul(inside)).mul(exp(fell.mul(-30)));
            // the coarse picture leaves out what the fine one shows
            const counts = mix(1, nearby(where).oneMinus(), into.coarse).mul(step(max(abs(q.x).sub(hl), abs(q.y).sub(hw)), MARGIN * 0.98));
            // For the paint far out: how deep it really is there, so that no material has to work it out. It ends softly at the border.
            const most = max(u.depth.mul(0.94), 1e-4), ends2 = abs(where.sub(into.center)).div(into.span).toVar();
            const deep = most.mul(exp(press.div(most).negate()).oneMinus()).mul(smoothstep(0.43, 0.49, max(ends2.x, ends2.y)).oneMinus()).toVar();
            const bare = smoothstep(0.002, 0.007, u.depth.sub(deep)).oneMinus().mul(smoothstep(0.004, 0.012, deep));
            return mix(vec4(-1000, press.mul(counts), inside.mul(exp(fell.mul(-70))).mul(counts), rim.mul(counts)), vec4(bare, deep, deep, 0), into.far);
        })();
        Object.assign(markMaterial, highest, { side: T.DoubleSide, forceSinglePass: true });
    }
    const markMesh = new T.Mesh(markGeometry, markMaterial); markMesh.frustumCulled = false;
    const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const write = list => {
        list.forEach((m, i) => { data[0].array.set(m.place, i * 4); data[1].array.set(m.shape, i * 4); data[2].array.set(m.more, i * 4); });
        for (const a of data) { a.clearUpdateRanges?.(); a.addUpdateRange?.(0, list.length * 4); a.needsUpdate = true; }
        markGeometry.instanceCount = list.length;
    };
    const remember = mark => { marks.push(mark); waiting.push(mark); if (marks.length > marksLimit) marks.splice(0, marks.length - marksLimit); return mark; };
    let seed = 0;

    // ---------------- the scene from above ----------------
    const eye = new T.OrthographicCamera(-radius, radius, radius, -radius, 0, above + below);
    eye.up.set(0, 0, -1);
    const mole = eye.clone(); mole.up.set(0, 0, 1);            // looks up from below; its picture is upside down
    const solids = new Map(), swapped = [], levels = [];
    // A LOD changes its level for every camera that draws it, also for the sun's. What the snow sees is the level of the visitor's own.
    let visitor = null;
    const chosen = object => { if (!object.isLOD || !object.autoUpdate) return false; if (visitor) object.update(visitor); return true; };
    const hidden = new T.MeshBasicNodeMaterial({ visible: false });
    const rises = T.positionWorld.y.sub(u.floorY);
    const soft = (material, object) => !!(material.alphaTest > 0 || material.alphaTestNode || material.userData?.snowSoft || object.userData.snowSoft);
    // (three's plain materials know no nodes: what a source does not have keeps its default)
    const take = (material, source, ...keys) => { for (const key of keys) if (source[key] !== undefined) material[key] = source[key]; };
    const solid = (source, object) => {
        if (!source || source.visible === false || soft(source, object) || (source.transparent && source.userData?.rainOccluder !== true)) return null;
        const known = solids.get(source);
        if (known?.version === source.version) return known.material;
        known?.release();
        const material = new T.MeshBasicNodeMaterial({ side: T.DoubleSide, fog: false, toneMapped: false });
        material.name = `snow-heights:${source.name || source.type}`;
        material.fragmentNode = vec4(rises, 0, 0, 1);
        material.positionNode = source.userData?.rainCapturePositionNode ?? source.positionNode ?? null;
        material.vertexNode = source.vertexNode ?? null;
        take(material, source, 'displacementMap', 'displacementScale', 'displacementBias');
        const release = () => { material.dispose(); solids.delete(source); source.removeEventListener('dispose', release); };
        solids.set(source, { material, version: source.version, release });
        source.addEventListener('dispose', release);
        return material;
    };
    // Leaves let part of the snow through. Every layer that is crossed takes its share.
    const leaves = [new Map(), new Map()];      // (leaves and wood may wear the same material: each has its own)
    const leaf = (source, stem = false) => {
        const kept = leaves[stem ? 1 : 0], known = kept.get(source);
        if (known?.version === source.version) return known.material;
        known?.release();
        const roots = getMaterialRoots?.(source) ?? source, material = new T.MeshBasicNodeMaterial({ side: T.DoubleSide, fog: false, toneMapped: false, depthTest: false, depthWrite: false });
        material.name = `snow-crowns:${source.name || source.type}`;
        take(material, source, 'map', 'alphaMap', 'alphaTest', 'alphaTestNode', 'maskNode', 'displacementMap', 'displacementScale', 'displacementBias');
        material.positionNode = source.userData?.rainCapturePositionNode ?? source.positionNode ?? null; material.vertexNode = source.vertexNode ?? null;
        material.opacityNode = roots.opacityNode ?? (roots.colorNode ? vec4(roots.colorNode).a : null);
        // grass and low bushes stand in the snow; only what is well above the ground shelters it
        // (x: the light it lets through, y: 0 where wood comes out of the ground)
        const above = T.positionWorld.y.sub(support(T.positionWorld.xz)), over = smoothstep(0.7, 1.3, above);
        material.colorNode = vec3(mix(1, 0.62, over), stem ? smoothstep(0.35, 0.8, above) : 1, 1);
        // (in one pass: three would draw every leaf twice, once for each of its sides)
        Object.assign(material, { transparent: true, forceSinglePass: true, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.ZeroFactor, blendDst: T.SrcColorFactor });
        const release = () => { material.dispose(); kept.delete(source); source.removeEventListener('dispose', release); };
        kept.set(source, { material, version: source.version, release }); source.addEventListener('dispose', release);
        return material;
    };
    const excluded = object => {
        for (let p = object; p && p !== scene; p = p.parent)
            if (p.isCamera || p.userData.noSnow || p.userData.snowOnPlant || p.userData.snowCapped || p.userData.noRainOcclusion || p.userData.firstPersonViewmodel || p.userData.noSupportCheck || p.renderOrder < -90 || pressers.has(p)) return true;
        return false;
    };
    const rendererState = {}, sceneState = {}, context = T.context({});
    // The scene drawn once with other materials: `dress` gives a mesh's material, or null to leave it out.
    // Without any such mesh nothing is drawn, unless `empty` says how bright the picture is then.
    const drawScene = (renderer, camera, target, dress, empty = null) => {
        T.RendererUtils.saveSceneState(scene, sceneState);
        const shadows = renderer.shadowMap.enabled; let drawn = 0;
        try {
            scene.traverseVisible(object => {
                if (chosen(object)) { object.autoUpdate = false; levels.push(object); }
                if (!object.isMesh && !object.isLine && !object.isPoints && !object.isSprite) return;
                const original = object.material;
                swapped.push([object, original, object.visible]);
                const other = !object.isMesh ? null : Array.isArray(original) ? original.map(m => dress(m, object)) : dress(original, object);
                // (an invisible mesh would take its children along)
                if (!other || (Array.isArray(other) && other.every(m => !m))) { if (object.children.length) object.material = hidden; else object.visible = false; }
                else { object.material = Array.isArray(other) ? other.map(m => m ?? hidden) : other; drawn++; }
            });
            if (!drawn && empty === null) return 0;
            scene.background = scene.backgroundNode = scene.overrideMaterial = null;
            renderer.shadowMap.enabled = false;
            camera.coordinateSystem = renderer.coordinateSystem; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
            renderer.setRenderTarget(target); renderer.setClearColor(empty ? 0xffffff : 0x000000, empty ? 1 : 0); renderer.autoClear = true;
            renderer.render(scene, camera);
        } finally {
            for (const [object, material, visible] of swapped) { object.material = material; object.visible = visible; }
            for (const lod of levels) lod.autoUpdate = true;
            swapped.length = levels.length = 0; renderer.shadowMap.enabled = shadows; T.RendererUtils.restoreSceneState(scene, sceneState);
        }
        return drawn;
    };
    const isPresser = object => { for (let p = object; p; p = p.parent) if (pressers.has(p)) return true; return false; };
    // What could change the picture from above, as one number: which meshes, and where they are.
    const reachOf = new T.Sphere(), batches = new WeakMap();
    /** What of a batch stands in the window, as one number whatever its order; null: nothing does. (A host may pack its
     *  copies anew for every view, only those in the picture, or thin them out far away.) */
    const copies = (object, g) => {
        const { array: m, version } = object.instanceMatrix, { count } = object, w = object.matrixWorld.elements, { x: cx, y: cz } = u.center.value;
        const key = [version, count, cx, cz, w[0], w[2], w[5], w[8], w[10], w[12], w[13], w[14]], known = batches.get(object);
        if (known && key.every((v, i) => v === known.key[i])) return known.sum;
        if (!g.boundingSphere) g.computeBoundingSphere?.();
        const size = ((g.boundingSphere?.radius ?? 1) + (g.boundingSphere?.center.length() ?? 0)) * object.matrixWorld.getMaxScaleOnAxis(); let sum = null, apart = count < 2;
        for (let i = 0, k = 0; i < count; i++, k += 16) {
            const a = m[k + 12], b = m[k + 13], c = m[k + 14], x = w[0] * a + w[4] * b + w[8] * c + w[12], z = w[2] * a + w[6] * b + w[10] * c + w[14];
            const reach = radius + size * Math.max(Math.hypot(m[k], m[k + 1], m[k + 2]), Math.hypot(m[k + 4], m[k + 5], m[k + 6]), Math.hypot(m[k + 8], m[k + 9], m[k + 10]));
            apart ||= a !== m[12] || b !== m[13] || c !== m[14];
            if (Math.abs(x - cx) > reach || Math.abs(z - cz) > reach) continue;
            let n = 0; for (const v of [a, b, c, m[k], m[k + 2], m[k + 5], m[k + 8]]) n = (Math.imul(n ^ Math.round(v * 512), 16777619) + 40503) | 0;
            sum = ((sum ?? 0) + n) | 0;
        }
        if (!apart) sum = 1;          // (all in one place: the host's own shader sets them out, and their matrices say nothing)
        batches.set(object, { key, sum });
        return sum;
    };
    const signature = (root, solidOnly) => {
        let n = 0;
        const add = v => { n = (Math.imul(n ^ Math.round(v * 512), 16777619) + 40503) | 0; };
        root.traverseVisible(object => {
            chosen(object);
            if (!object.isMesh || !object.geometry) return;
            if (solidOnly && excluded(object)) return;
            const g = object.geometry, e = object.matrixWorld.elements;
            if (!g.boundingSphere) g.computeBoundingSphere?.();
            if (!object.isInstancedMesh && !object.isSkinnedMesh && g.boundingSphere && !g.isInstancedBufferGeometry) {
                reachOf.copy(g.boundingSphere).applyMatrix4(object.matrixWorld);
                if (Math.abs(reachOf.center.x - u.center.value.x) > radius + reachOf.radius || Math.abs(reachOf.center.z - u.center.value.y) > radius + reachOf.radius) return;
            }
            if (object.isInstancedMesh) { const here = copies(object, g); if (here === null) return; add(here); }
            add(object.id); add(g.id); add(g.attributes.position?.version ?? 0);
            for (const k of [0, 2, 4, 5, 6, 8, 10, 12, 13, 14]) add(e[k]);
            if (object.isSkinnedMesh) for (const bone of object.skeleton.bones) { const b = bone.matrixWorld.elements; add(b[12]); add(b[13]); add(b[14]); }
        });
        return n;
    };

    // ---------------- time ----------------
    const at = new T.Vector3();
    const blowing = new T.Vector2();
    let lastAir = -Infinity, farFallen = 0, farDeep = 0, current = 0, lastTime = null, lastHeights = -Infinity, lastState = -Infinity, disposed = false, most = 0, grow = 0, melt = 0, renew = true, listed = true;
    const pictures = { seenNow, heights, ground, air, crown, edges, outline, hold, bed, beside, states, cover, near, paint, probe, ...(notes === near ? {} : { notes }) };
    let made = false;          // the pictures take memory
    let looked = null, pressed = null, asked = -Infinity, reading = false, lastRead = -Infinity, sample = null;
    const draw = (renderer, material, target) => { quad.material = material; renderer.setRenderTarget(target); quad.render(renderer); };
    /** One half of the picture for the paint (0: what the sky sees around the viewer, 1: marks far out); the other stays as it is. */
    const drawHalf = (renderer, half, material) => { paint.viewport.set(0, half * size, size, size); renderer.autoClear = false; draw(renderer, material, paint); renderer.autoClear = true; };
    // The outline of a wall with many ribs takes some twenty milliseconds, and it is asked for again and again while somebody walks: so it is traced in
    // slices, and the page goes on in between. One after the other; one that has begun is finished, or on a slow machine none would ever be.
    let traces = 0, laid = 0, cleared = 0, working = Promise.resolve(); const SLICE = 1.5;
    const trace = renderer => {
        const run = ++traces, left = u.center.value.x - radius, up = u.center.value.y - radius, viewer = { x: at.x, z: at.z }, deep = u.depth.value, base = u.floorY.value + below;
        const asked = renderer.readRenderTargetPixelsAsync?.(outline, 0, 0, lines, lines);
        if (!asked) return;
        api.traced = working = Promise.all([asked, working]).then(async ([picture]) => {
            if (run !== traces || disposed) return;
            const work = tracing({ picture, size: lines, stride: Math.ceil(lines * 8 / 256) * 128, cell: wide, left, top: up, base, deep, viewer, reach: radius * 1.1, coarse: away => api.cellAt(away) });
            let busy = 0, longest = 0, step;
            for (let began = performance.now(); ;) {
                step = work.next(); const spent = performance.now() - began; if (!step.done && spent < SLICE) continue;
                busy += spent; longest = Math.max(longest, spent); if (step.done) break;
                await pause(); if (run < cleared || disposed) return; began = performance.now();
            }
            api.hems = { ...step.value, version: run }; Object.assign(stats, { outlines: step.value.count, traceMs: busy, traceSlice: longest });
        }).catch(error => { stats.traceError = String(error); });
    };

    const api = {
        uniforms: u, support, bare, seen, lying, height, share, top, slope, edge, away, stats, texel,
        /** The outline of raised things, traced anew whenever the heights have changed: { data, count, version }. */
        hems: { data: new Float32Array(0), count: 0, version: 0 },
        /** How wide a cell of the net over the open snow is, so many metres from the viewer (snow_surface.js says it). */
        cellAt: () => 0.05,
        /** Resolves when the outline fits what was last seen from above. */
        traced: Promise.resolve(),
        pictures, materials: [lowPass, solidPass, movedPass, keepPass, alonePass, notesPass, groundPass, edgesPass, foldsPass, outlinePass, holdPass, bedPass, airPass, statePass, coverPass, pressPass, paintPass, wipePass, probePass, markMaterial, besidePass], markMesh, stripMesh,
        /** Metres of snow there now, prints included; from a small picture that is at most a second old. y: how high somebody stands there. What lies more
         *  than half a metre above him, on a roof or a bridge, is none of his. */
        depthAt(x, z, y = null) {
            asked = lastTime ?? 0;
            if (!sample) return u.depth.value;
            const n = 96, f = v => Math.min(n - 1.001, Math.max(0, v)), a = f(((x - sample.x) / span + 0.5) * n - 0.5), b = f(((z - sample.z) / span + 0.5) * n - 0.5), i = Math.floor(a), j = Math.floor(b);
            if (Math.abs(x - sample.x) > radius || Math.abs(z - sample.z) > radius) return u.depth.value;
            const h = (p, q) => sample.high[q * n + p]; if (y !== null && Math.min(h(i, j), h(i + 1, j), h(i, j + 1), h(i + 1, j + 1)) > y + 0.5) return 0;
            const v = (p, q) => sample.data[q * n + p], s = a - i, t = b - j;
            return (v(i, j) * (1 - s) + v(i + 1, j) * s) * (1 - t) + (v(i, j + 1) * (1 - s) + v(i + 1, j + 1) * s) * t;
        },
        /** A boot print. heading in radians like rotation.y of an object that looks along -z. */
        step({ x, z, heading = 0, ahead = null, side = 'left', length: l = 0.30, width = 0.11, weight = 1 }) {
            if (ahead) heading = Math.atan2(-ahead.x, -ahead.z);
            return remember({ x, z, reach: l / 2 + MARGIN, place: [x, z, -Math.sin(heading), -Math.cos(heading)], shape: [l / 2, width / 2, 0.17 * Math.sqrt(Math.max(0, weight)), KINDS.boot],
                more: [u.fallen.value, (++seed * 0.618) % 1 * 40, 0, side === 'left' ? -1 : 1] });
        },
        /** A piece of a track. Pieces that follow each other join without a seam. */
        roll({ from, to, width = 0.22, weight = 3, tread = 'tyre' }) {
            const dx = to.x - from.x, dz = to.z - from.z, l = Math.hypot(dx, dz);
            if (l < 1e-4) return null;
            const last = marks[marks.length - 1], joined = last?.end && Math.hypot(last.end.x - from.x, last.end.z - from.z) < 0.02;
            const run = (joined ? last.run : 0) + l / 2;
            return remember({ x: (from.x + to.x) / 2, z: (from.z + to.z) / 2, reach: l / 2 + width + MARGIN, end: { x: to.x, z: to.z }, run: run + l / 2,
                place: [(from.x + to.x) / 2, (from.z + to.z) / 2, dx / l, dz / l], shape: [l / 2, width / 2, 0.11 * Math.sqrt(Math.max(0, weight)), KINDS[tread] ?? KINDS.none],
                more: [u.fallen.value, (++seed * 0.618) % 1 * 40, run, 1] });
        },
        addPresser(object) { pressers.add(object); looked = pressed = null; },
        removePresser(object) { pressers.delete(object); looked = pressed = null; },
        /** The land is looked at from above once more with the next picture, as if something on it had moved. */
        lookAgain() { looked = null; lastHeights = -Infinity; },
        /** An even cover of so many metres, at once. Prints stay as long as there is snow. */
        set(metres) {
            u.depth.value = Math.max(0, metres); most = u.depth.value * 2; grow = melt = 0; renew = listed = true;
            if (!u.depth.value) api.clear();
        },
        /** No snow, no marks; the memory of the pictures is given back. */
        clear() {
            u.depth.value = u.fallen.value = farFallen = farDeep = most = grow = melt = 0; marks.length = waiting.length = 0; renew = listed = true; u.ready.value = 0; stats.active = false;
            blank(); sample = looked = pressed = null;
            cleared = ++traces; api.hems = { data: new Float32Array(0), count: 0, version: traces };
            if (made) { for (const target of Object.values(pictures).flat()) target.dispose(); made = false; }
        },
        /** Every frame while snow lies, before the scene is drawn. growing, melting: metres a second since the last call. */
        async prepare(renderer, camera, time = 0, { active = true, growing = 0, melting = 0, wind = null } = {}) {
            if (disposed || !camera) return false;
            const dt = lastTime === null ? 0 : Math.max(0, time - lastTime); lastTime = time;
            const up = growing * dt, down = melting * dt;
            u.depth.value = Math.max(0, u.depth.value + up - down); u.fallen.value += up;
            grow += up; melt += down; most = Math.max(0, most + up * 2 - down);
            if (wind) u.wind.value.set(wind.x, wind.z ?? wind.y);
            if (most <= 0 || !active) { if (most <= 0 && u.ready.value) api.clear(); return false; }
            camera.getWorldPosition(at); u.viewer.value.set(at.x, at.z); visitor = camera;
            const moved = !u.ready.value || renew || Math.hypot(at.x - u.center.value.x, at.z - u.center.value.y) > radius * 0.18;
            const nearMoved = !u.ready.value || renew || Math.hypot(at.x - u.nearCenter.value.x, at.z - u.nearCenter.value.y) > nearRadius * 0.14;
            let look = moved;
            if (!moved && (time - lastHeights > 1 / refreshHz || time < lastHeights)) { lastHeights = time; const s = signature(scene, true); look = s !== looked; }
            // gusts come and go; drifts follow the wind once it has really changed
            const turned = !look && grow > 0 && time - lastAir > 2 && u.wind.value.distanceTo(blowing) > 1.5;
            const widen = pressers.size > 0 && states[current].texture.format !== T.RGBAFormat;
            const age = moved || look || widen || (grow + melt > 0 && (time - lastState > 0.2 || time < lastState));
            // (what rests presses only the snow that has just been laid under it; what is out of the window nothing)
            let push = false;
            if (pressers.size) {
                let s = 0, here = false;
                for (const o of pressers) { const one = signature(o, false); here ||= one !== 0; s = (Math.imul(s, 31) + one) | 0; }
                push = s !== pressed || (here && grow > 0 && age); pressed = s;
            }
            // As the snow grows it swallows more: the outline is made anew with every tenth of its depth.
            let stale = !look && u.ready.value > 0 && Math.abs(u.depth.value - drawn.value) > Math.max(0.01, drawn.value * 0.1);
            const newLines = api.hems.version !== laid;
            const read = time - asked < 5 && !reading && Math.abs(time - lastRead) > 0.8;
            if (!look && !turned && !stale && !newLines && !age && !push && !nearMoved && !waiting.length && !read) return false;
            const oldContext = renderer.contextNode;
            T.RendererUtils.saveRendererState(renderer, rendererState); made = true;
            try {
                renderer.contextNode = context; renderer.setMRT(null); renderer.setRenderObjectFunction(null); renderer.setScissorTest(false);
                shift.value.set(0, 0);
                if (moved) {
                    const grid = texel * COARSE, x = Math.round(at.x / grid) * grid, z = Math.round(at.z / grid) * grid;
                    shift.value.set(Math.round((x - u.center.value.x) / texel), Math.round((z - u.center.value.y) / texel));
                    u.center.value.set(x, z);
                }
                if (nearMoved) { const grid = stats.nearTexel; u.nearCenter.value.set(Math.round(at.x / grid) * grid, Math.round(at.z / grid) * grid); }
                if (look) {
                    const y = Math.round(at.y / 16) * 16; rose.value = y - below - u.floorY.value; u.floorY.value = y - below;
                    eye.position.set(u.center.value.x, y + above, u.center.value.y); eye.lookAt(eye.position.x, y, eye.position.z);
                    compare.value = u.ready.value && !renew ? 1 : 0;
                    stats.solidMeshes = drawScene(renderer, eye, seenNow, (m, o) => (excluded(o) ? null : solid(m, o)), 0); stats.heightPictures++;
                    draw(renderer, lowPass, cover); draw(renderer, solidPass, ground);
                    if (compare.value) drawHalf(renderer, 0, movedPass); draw(renderer, keepPass, heights);
                    heightMap.value = heights.texture; groundMap.value = ground.texture; cell.value = size - 1;
                    stats.leafMeshes = drawScene(renderer, eye, crown, (m, o) => (m && m.visible !== false && !excluded(o) && soft(m, o) ? leaf(m, o.userData.snowSoft === 'wood') : null), 1);
                    draw(renderer, holdPass, hold); stale = true;
                    lastHeights = time; looked = signature(scene, true);
                }
                if (stale) { drawn.value = u.depth.value; draw(renderer, alonePass, cover); draw(renderer, notesPass, notes); draw(renderer, groundPass, ground); groundMap.value = ground.texture; draw(renderer, edgesPass, outline); draw(renderer, foldsPass, edges); draw(renderer, outlinePass, outline); trace(renderer); }
                if (look || turned || stale) { draw(renderer, airPass, air); draw(renderer, bedPass, bed); blowing.copy(u.wind.value); lastAir = time; }
                if (newLines || moved) {
                    const { data, count, version } = api.hems, n = Math.min(count, 12000);
                    if (newLines) { stripData.array.set(data.length === n * PIECE ? data : data.subarray(0, n * PIECE)); stripData.clearUpdateRanges(); stripData.addUpdateRange(0, Math.max(1, n) * PIECE); stripData.needsUpdate = true; strips.instanceCount = n; laid = version; }
                    renderer.setRenderTarget(beside); renderer.autoClear = true; renderer.setClearColor(0xffffff, 1); renderer.render(stripMesh, flat); besideMap.value = beside.texture;
                }
                if (age) {
                    keep.value = u.ready.value && !renew ? 1 : 0; grown.value = grow; melted.value = melt; grow = melt = 0;
                    const last = current; current = 1 - current; history.value = states[last].texture; whole.value = states[last].texture.format === T.RGBAFormat ? 1 : 0;
                    if (widen) { states[current].dispose(); states[current] = history1(current); }
                    draw(renderer, statePass, states[current]); stats.statePasses++; lastState = time; compare.value = 0;
                    if (widen) { history.value = states[current].texture; states[last].dispose(); states[last] = history1(last); }
                }
                history.value = states[current].texture; whole.value = states[current].texture.format === T.RGBAFormat ? 1 : 0;
                if (push) {
                    if (age || stale) draw(renderer, coverPass, cover);          // (the outline used it as scratch paper)
                    const y = u.floorY.value; mole.position.set(u.center.value.x, y, u.center.value.y); mole.lookAt(mole.position.x, y + 1, mole.position.z);
                    if (drawScene(renderer, mole, seenNow, (m, o) => (m && isPresser(o) ? solid(m, o) : null))) { renderer.autoClear = false; draw(renderer, pressPass, states[current]); renderer.autoClear = true; }
                }
                const inWindow = (list, c, r) => list.filter(m => Math.abs(m.x - c.x) < r + m.reach && Math.abs(m.z - c.y) < r + m.reach);
                const stamp = (target, list, clear, center, reach, fineness, coarseOne) => {
                    renderer.setRenderTarget(target); renderer.autoClear = clear; renderer.setClearColor(0x000000, 0);
                    into.center.value.copy(center); into.span.value = reach * 2; into.texel.value = fineness; into.coarse.value = coarseOne; into.far.value = target === paint ? 1 : 0;
                    write(list); if (list.length || clear) renderer.render(markMesh, flat); renderer.autoClear = true;
                };
                while (marks.length && u.fallen.value - marks[0].more[0] > 0.6) marks.shift();
                const all = nearMoved || age || listed || stale, added = waiting.length > 0;
                stamp(near, inWindow(all ? marks : waiting, u.nearCenter.value, nearRadius), all, u.nearCenter.value, nearRadius, stats.nearTexel, 0);
                if (all || push || waiting.length) { draw(renderer, coverPass, cover); stamp(cover, inWindow(marks, u.center.value, radius), false, u.center.value, radius, texel, 1); }
                // Far out new marks are only added. All are drawn again when the viewer has gone some eight metres, when a centimetre has
                // fallen into them, or when the snow has got a tenth deeper or thinner.
                const farMoved = !u.ready.value || renew || Math.hypot(at.x - u.farCenter.value.x, at.z - u.farCenter.value.y) > farRadius * 0.12;
                const anew = farMoved || listed || Math.abs(u.fallen.value - farFallen) > 0.01 || Math.abs(u.depth.value - farDeep) > Math.max(0.002, farDeep * 0.1);
                if (farMoved) u.farCenter.value.set(Math.round(at.x / farTexel) * farTexel, Math.round(at.z / farTexel) * farTexel);
                if (anew) { drawHalf(renderer, 1, wipePass); farFallen = u.fallen.value; farDeep = u.depth.value; stats.farPictures++; }
                if (anew || waiting.length) { paint.viewport.set(0, size, size, size); stamp(paint, inWindow(anew ? marks : waiting, u.farCenter.value, farRadius), false, u.farCenter.value, farRadius, farTexel, 0); }
                stats.marks = marks.length; waiting.length = 0; listed = false; renew = false;
                coverMap.value = cover.texture; nearMap.value = near.texture; u.ready.value = 1; stats.active = true;
                if (all || push || added || look) { drawHalf(renderer, 0, paintPass); paintMap.value = paint.texture; }
                if (read) {
                    draw(renderer, probePass, probe); reading = true; lastRead = time; const x = u.center.value.x, z = u.center.value.y, base = u.floorY.value + below;
                    renderer.readRenderTargetPixelsAsync?.(probe, 0, 0, 96, 96).then(half => {
                        const data = new Float32Array(96 * 96), high = new Float32Array(96 * 96); for (let i = 0; i < data.length; i++) { data[i] = T.DataUtils.fromHalfFloat(half[i * 4]); high[i] = T.DataUtils.fromHalfFloat(half[i * 4 + 1]) + base; }
                        sample = { data, high, x, z }; stats.readBacks++;
                    }).catch(() => {}).finally(() => { reading = false; });
                }
            } finally { renderer.contextNode = oldContext; T.RendererUtils.restoreRendererState(renderer, rendererState); }
            return true;
        },
        dispose() {
            if (disposed) return; disposed = true; u.ready.value = 0; blank();
            for (const { release } of [solids, ...leaves].flatMap((kept) => [...kept.values()])) release();
            for (const t of [...Object.values(pictures).flat(), ...blanks.values()]) t.dispose();
            for (const m of [...api.materials, hidden]) m.dispose();
            markGeometry.dispose(); strips.dispose(); marks.length = waiting.length = 0; pressers.clear();
        },
    };
    return api;
}
