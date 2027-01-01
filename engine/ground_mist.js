// The air near the ground: mist, rain haze, fog, blowing snow and dust. One
// layer that thins with height, evaluated in closed form for any segment. The
// sky and the scene use the same function, so a hill fades into exactly the
// grey that stands on the horizon behind it.
//
//   const mist = makeGroundMist(THREE);
//   scene.fogNode = mist.fogNode({ color, density });   // your own haze + mist
//   mist.set({ visibility: 900, top: 400, color: [..] })  // metres
//
// `visibility` is the meteorological range: the distance at which a dark
// object keeps 2 % of its contrast. Infinity switches the mist off.

import { makeRainCurtain } from './rain_curtain.js';

/**
 * The page's one mist, shared by the sky, the weather and the host's fog. A page with
 * two skies at a time gives each its own: makeSkySystem({ opts: { mist: makeGroundMist(THREE) } }).
 */
export function sharedGroundMist(T) {
    const store = globalThis.__eanpaGroundMist ??= new WeakMap();
    if (!store.has(T.Vector3)) store.set(T.Vector3, makeGroundMist(T));
    return store.get(T.Vector3);
}

/**
 * The line along which a dust storm comes, seen from above: metres that it runs ahead at a place along it (the wall in
 * dust_front.js stands on it and the mist begins behind it). The whole front is an arc that runs ahead in its middle.
 */
export const FRONT_ARC = 30000;
export const frontLine = (T, side) => {
    const { sin } = T, broad = sin(side.div(1190).add(sin(side.div(2310)).mul(1.4))).toVar(), wide = sin(side.div(437).add(broad).add(2.1)).toVar();
    return { broad, wide, back: sin(side.div(1530).add(sin(side.div(710)).mul(0.8)).add(1)).mul(150).add(wide.mul(30)) };
};
/** The strip of land over which it comes, whose heights the driven dust knows: how many places across and along, and metres across it, behind the viewer and in all. */
export const FRONT_LAND = { across: 64, along: 96, wide: 3400, behind: 250, long: 2900 };

export function makeGroundMist(T) {
    const { uniform, Fn, If, vec2, vec3, vec4, float, exp, max, min, mix, pow, dot, abs, sin, cos, sqrt, clamp, select, smoothstep } = T;
    const shared = (value) => { const node = uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    const u = {
        thickness: shared(0),                       // extinction per metre at the ground
        top: shared(400),                           // height over which it thins to 1/e (m)
        ground: shared(0),                          // height of the ground it lies on (m)
        color: shared(new T.Vector3(0.6, 0.65, 0.7)),
        glow: shared(new T.Vector3(0, 0, 0)),       // extra light looking toward the sun or moon
        glowDir: shared(new T.Vector3(0, 1, 0)),
        lift: shared(0.25),                         // how much brighter it is overhead than along the ground
        banks: shared(0),                           // 0 even .. 1 in drifting banks, with a thick layer on the ground
        drift: shared(new T.Vector2(0, 0)),         // how far the banks have moved (m)
        shade: shared(0),                           // metres of air around the viewer that stand under a dark deck
        shadeLight: shared(1),                      // light in that air, as a share of the horizon's
        disc: shared(0),                            // half the width of the sun or star in the sky, in radians, where it is no point
        flash: shared(new T.Vector3(0, 0, 0)),      // light a lightning channel throws into the rain
        flashWay: shared(new T.Vector2(1, 0)),      // unit direction to it, x z
        gloom: shared(new T.Vector3(1, 0, 0)),      // x, y: unit direction to a coming storm (x z), z: how dark the air below it is
        // The host's haze has the colour of the sky behind it, which differs all around:
        // share = even + turn * c + bend * c * c, c the cosine of the angle from the sun's side.
        sunSide: shared(new T.Vector2(1, 0)), side: shared(new T.Vector3(1, 1, 1)), toward: shared(new T.Vector3(1, 1, 1)), away: shared(new T.Vector3(1, 1, 1)),
        fall: shared(0),                            // how fast it darkens the higher the land stands: the sky of a storm is pale at its foot alone
        // A front: mist only behind an upright plane that moves with the wind.
        // x, z: unit direction it moves in, y: its place along that, w: 1 = on
        front: shared(new T.Vector4(1, 0, 0, 0)),
        // The rain of a storm that is on its way (rain_curtain.js): its line as in `front`, the light of the horizon that
        // lights it, the light of the shaded air before it, over how many metres that air turns pale, and the size of clouds here.
        curtain: shared(new T.Vector4(1, 0, 0, 0)), curtainLight: shared(new T.Vector3(0.4, 0.52, 0.65)), curtainAir: shared(new T.Vector3(0.2, 0.2, 0.2)), curtainHaze: shared(34000), curtainUnit: shared(1), curtainTime: shared(0),
        line: shared(new T.Vector2(0, 0)),          // the front is no straight line (frontLine): where along it its middle lies, and how far it runs back there (m)
        // Dust that is driven ahead of it over the land, one surge behind the other. x: what a surge takes away per metre, y: metres
        // ahead of the front at which they are born, z: how high they are there, w: and how much higher when the front swallows them
        driven: shared(new T.Vector4(0, 560, 7, 40)),
        surge: shared(0),                           // how many of them the front has swallowed so far
        head: shared(0),                            // how much thicker the mist is in the first 150 m behind it, as a share
        dusk: shared(new T.Vector2(0, 900)),        // x: how far the haze before the front has turned to dust, y: height of the wall that stands there (m)
        landHere: shared(0),                        // height of the land under the viewer (m)
        pixel: shared(0.0011),                      // how wide a pixel is, in metres a metre away
        landFrame: shared(new T.Vector4(1, 0, 0, 0)),   // how the strip of FRONT_LAND lies. x, y: unit direction (x z) in which the front moves, z: its middle across that, w: where along it the viewer stood
    };
    const curtain = makeRainCurtain(T, { front: u.curtain, unit: u.curtainUnit, time: u.curtainTime });
    /** The rain of a coming storm before something at a distance: how much it covers, and its colour as it is seen through the air in front of it. */
    const rainBefore = (origin, dir, distance) => {
        const it = curtain.along(origin, dir, distance), clear = exp(vec3(0.62, 0.86, 1.40).mul(it.distance.div(u.curtainHaze)).negate()).toVar();
        return { ...it, cover: exp(it.depth.negate()).oneMinus().toVar(), color: curtain.light(it.dense, dir.y, u.curtainLight, it.inside).mul(clear).add(u.curtainAir.mul(clear.oneMinus())).toVar() };
    };
    const land = new T.DataTexture(new Uint16Array(FRONT_LAND.across * FRONT_LAND.along), FRONT_LAND.across, FRONT_LAND.along, T.RedFormat, T.HalfFloatType);
    Object.assign(land, { name: 'eanpa_front_land', minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, needsUpdate: true });
    const landMap = T.texture(land);
    landMap.updateMatrix = false;               // (it is asked by place, so no object has to carry a matrix for it)
    /** height of the land at a place of that strip (m) */
    const landAt = (xz) => {
        const side = xz.y.mul(u.landFrame.x).sub(xz.x.mul(u.landFrame.y)).sub(u.landFrame.z), along = u.landFrame.w.sub(dot(xz, u.landFrame.xy));
        return landMap.sample(vec2(side.div(FRONT_LAND.wide).add(0.5), along.add(FRONT_LAND.behind).div(FRONT_LAND.long))).level(0).r;
    };
    // (1 - e^-x) / x: the mean of what thins with height along a sloping ray, with its series near level ones
    const thinning = (x) => select(abs(x).lessThan(1e-3), float(1).sub(x.mul(0.5)),
        float(1).sub(exp(clamp(x, -80, 60).negate())).div(select(abs(x).lessThan(1e-3), float(1), x)));
    /** in the frame of the front: x metres along it from its middle, y metres ahead of it */
    const fromFront = (p) => {
        const side = p.z.mul(u.front.x).sub(p.x.mul(u.front.z)).toVar(), off = side.sub(u.line.x).toVar();
        return vec2(off, p.x.mul(u.front.x).add(p.z.mul(u.front.z)).sub(u.front.y).add(frontLine(T, side).back).sub(u.line.y).add(off.mul(off).div(2 * FRONT_ARC)));
    };
    /**
     * What a front makes of a segment. x: the share of it that lies behind the front (more than that, where it runs through the thick head of the storm), y: optical depth of the dust driven ahead
     * of it, z: metres that the segment's end lies ahead of the front, w: how bright that dust is, 1 = as the mist.
     * here, there: its two ends as metres along the front, ahead of it and above the land. sun: the way to the sun in the frame of the front.
     * (A function with a layout is written once for all materials of a page, with the names that uniforms have in the first of them: so it is handed all of them.)
     *
     * The driven dust is a train of surges. Each has an edge that bulges forward in lobes, a round nose and a lumpy back, is a
     * little higher and thicker than the one before it, and reaches from its edge to the front. What a ray meets of a surge is
     * known exactly (its height over the land runs evenly along the ray, and the dust ends softly at a height), so there are no
     * steps to see; the lumps are looked up where the ray comes through its back. So it lies in front of and behind things as it
     * should, whatever they are, and it costs a material no picture.
     *
     * A surge that passes over the viewer must do so for all directions alike. Its edge is looked up where a ray comes to it, and far to the side that is
     * another lobe every few degrees: some directions said "in the dust" and their neighbours "before it", and the haze stood in upright stripes.
     */
    const SURGES = 5, SOFT = 0.14, TOP = 0.66, HEAD = 150, HAZY = 0.34;
    const met = Fn(([here, there, long_, sun, driven, moment]) => {
        const a = here.xy, b = there.xy, change = a.y.sub(b.y).toVar(), distance = long_, surge = moment.x, thicker = moment.y, pixel = moment.z;
        const along = abs(b.x.sub(a.x)).toVar(), even = select(abs(change).lessThan(0.01), float(0.01), change).toVar(), crossing = clamp(a.y.div(even), 0, 1).toVar(), out = a.y.greaterThan(0).toVar(), ends = b.y.greaterThan(0).toVar();
        const behind = select(out, select(ends, float(0), crossing.oneMinus()), select(ends, crossing, float(1))).toVar(), through = float(1).toVar(), glow = float(0).toVar();
        If(behind.lessThan(0.999).and(min(a.y, b.y).lessThan(driven.y.mul(1.3))).and(driven.x.greaterThan(1e-6)), () => {
            const gone = surge.floor().toVar(), step = surge.sub(gone).toVar();
            T.Loop({ start: 0, end: SURGES, type: 'int' }, ({ i }) => {
                const age = float(i).add(step).div(SURGES).toVar(), own = float(i).sub(gone).toVar(), lead = pow(age.oneMinus(), 1.4).mul(driven.y).toVar();
                // Its edge bulges forward in lobes, with clefts between them: how far ahead of the front it lies at a place. (seen: how much shows of the large ones and of the small)
                const edgeAt = (side, seen) => {
                    const bulge = cos(vec2(side.div(61), side.div(23)).add(own.mul(vec2(1.9, 0.7))).add(sin(vec2(side.div(143), side.div(37)).add(own.mul(vec2(2.6, 1)))).mul(vec2(1.1, 0.9)))).toVar();
                    return lead.mul(dot(mix(vec2(0.67), sqrt(bulge.mul(bulge).add(0.05)), seen), vec2(0.65, 0.35)).mul(0.62).add(0.60)).toVar();
                };
                // Where a ray comes to it. (turn: metres that this place moves as one turns by a radian. One that runs along it passes many lobes within a few degrees, and no single one counts.)
                const side = mix(here.x, there.x, clamp(a.y.sub(lead).div(even), 0, 1)).toVar(), turn = along.mul(along).add(even.mul(even)).div(max(even.mul(even), 1)).mul(abs(a.y.sub(lead))).toVar();
                const shows = smoothstep(2, 14, turn.div(vec2(191, 72))).oneMinus().toVar(), comes = edgeAt(side, shows);
                // Whether the viewer stands in it is told by its edge where the viewer stands: then it lies at least a little behind in all directions, or a little before.
                const before = a.y.sub(edgeAt(here.x, vec2(1))).toVar(), one = mix(max(comes, a.y.sub(before.clamp(-15, 0))), min(comes, a.y.sub(before.clamp(0, 15))), smoothstep(-20, 20, before));
                // Along it a ray meets tips and clefts in turn: the dust begins at the tips, and is as thin there as few of them reach so far out.
                const clefts = lead.mul(0.78).toVar(), deep = lead.mul(0.46).add(1e-3).toVar(), edge = mix(clefts.add(deep), one, shows.x).toVar();
                const first = a.y.sub(edge).div(even), last = a.y.div(even), from = clamp(min(first, last), 0, 1).toVar(), to = clamp(max(first, last), 0, 1).toVar();
                If(to.greaterThan(from), () => {
                    const y1 = mix(here.z, there.z, from).toVar(), y2 = mix(here.z, there.z, to).toVar(), full = pow(age, 1.5).mul(driven.w).add(driven.z).toVar();
                    // Where the ray comes through its nose, 0, or its back. (For one that runs level with its top that place would leap
                    // from one end to the other between two pixels: a horizon full of fine lines.)
                    const fall = y1.sub(y2).toVar(), into = clamp(y1.sub(full.mul(TOP)).div(max(fall, full.mul(0.35))), 0, 1), dives = max(fall, 0).toVar();
                    const share = mix(from, to, into).toVar(), at = mix(here.xy, there.xy, share).toVar(), back = edge.sub(at.y).toVar();
                    // Seen from low down a pixel holds many metres of its back: lumps that it holds more than half of fade to their mean,
                    // and so do those of a back that the ray runs along instead of through.
                    const held = distance.mul(share).mul(pixel).mul(abs(change)).div(max(abs(here.z.sub(there.z)), distance.mul(0.002))).toVar(), seen = (metres) => smoothstep(0.14, 0.45, held.div(metres)).oneMinus();
                    const pierced = dives.mul(dives).div(dives.mul(dives).add(full.mul(full).mul(0.25))).toVar(), folds = mix(float(45).div(to.sub(from).mul(distance).add(45)), float(1), pierced).toVar();
                    // (Nor does a ray that runs along in it for hundreds of metres show one lump: it is thin, and they blur. The row along the edge was left standing alone for such a ray, in upright
                    // folds like a curtain. That is how everybody sees it who stands on the land before it.)
                    const shown = vec4(folds, seen(113).mul(pierced), folds, seen(41).mul(pierced)).toVar(), bent = vec4(shown.y, 1, shown.w, 1);
                    const way = vec4(at.x.div(47), back.div(36), at.x.div(17), back.div(13)).add(sin(vec4(back.div(58), at.x.div(66), back.div(21), at.x.div(25)).add(own.mul(vec4(1.3, 2.2, 0.6, 1.7)))).mul(bent).mul(1.1)).toVar();
                    const wave = cos(way).toVar(), round = sqrt(wave.mul(wave).add(0.06)).toVar(), sizes = vec4(0.32, 0.28, 0.22, 0.18), lump = dot(mix(vec4(0.67), round, shown), sizes).toVar();
                    // It is low over its nose: how far behind that the ray runs, on the whole, as long as it is in the dust. (One that rises is soon above it.)
                    const half = min(to.sub(from), full.div(max(there.z.sub(here.z), 1e-3))).mul(0.5), middle = mix(a.y, b.y, from.add(half)).toVar(), behindNose = edge.sub(middle).max(0).toVar(), filled = mix(middle.sub(clefts).div(deep).clamp(0, 1).oneMinus(), 1, shows.x);
                    const high = max(full.mul(lump.add(0.35)).mul(exp(behindNose.div(-38)).mul(-0.62).add(1)).mul(smoothstep(-4.5, 30, behindNose)), 0.05).toVar();
                    // its mean between two heights: whole below, nothing above, with a soft step between. (From the side the step is no rim of a lump but all of them one behind the
                    // other: it thins out upward. With a narrow step it stood before the rocks like a pane of glass.)
                    const soft = mix(float(HAZY), float(SOFT), pierced).toVar(), under = (y) => { const x = y.div(high).sub(TOP).div(soft); return y.sub(high.mul(soft).mul(T.log(exp(min(x, 30)).add(1)).add(max(x.sub(30), 0)))); };
                    const flat = abs(fall).lessThan(high.mul(0.03)).toVar(), mean = clamp(select(flat, exp(min(y1.add(y2).mul(0.5).div(high).sub(TOP).div(soft), 40)).add(1).reciprocal(), under(y1).sub(under(y2)).div(select(flat, float(1), fall))), 0, 1);
                    const long = to.sub(from).mul(distance).toVar();
                    const left = exp(driven.x.mul(long).mul(long.div(long.add(45))).mul(mean).mul(filled).mul(smoothstep(0, 0.22, age)).negate()).toVar(), gain = through.mul(left.oneMinus()).toVar();
                    // light from the sun's side on its lumps, less in the creases between them and at their feet
                    const slope = sin(way).mul(wave).div(round).mul(shown).mul(sizes).toVar(), lit = slope.x.add(slope.z).mul(sun.x).sub(slope.y.add(slope.w).mul(sun.y));
                    glow.addAssign(gain.mul(lump.mul(0.42).add(0.66).add(lit.mul(0.6)).add(clamp(mix(y1, y2, into).div(high), 0, 1).mul(0.10))));
                    through.mulAssign(left);
                });
            });
        });
        const enters = a.y.div(even), leaves = a.y.add(HEAD).div(even), head = clamp(max(enters, leaves), 0, 1).sub(clamp(min(enters, leaves), 0, 1)).mul(thicker);
        return vec4(behind.add(head), T.log(max(through, 1e-6)).negate(), b.y, select(through.lessThan(0.9995), glow.div(max(through.oneMinus(), 5e-4)), float(1)));
    }).setLayout({ name: 'eanpaFront', type: 'vec4', inputs: [{ name: 'here', type: 'vec3' }, { name: 'there', type: 'vec3' }, { name: 'long_', type: 'float' }, { name: 'sun', type: 'vec2' }, { name: 'driven', type: 'vec4' }, { name: 'moment', type: 'vec3' }] });
    /** the same, for free as long as there is no front */
    const ifAny = Fn(([origin, dir, distance, ground]) => {
        // (worked out before the branch: a value that is first needed inside one is zero everywhere else)
        const o = vec3(origin).toVar(), d = vec3(dir).toVar(), s = float(distance).toVar(), g = float(ground).toVar(), it = vec4(1, 0, 1e5, 1).toVar();
        If(u.front.w.greaterThan(0.001), () => {
            const here = vec3(fromFront(o), max(o.y.sub(u.landHere), 0)), there = vec3(fromFront(o.add(d.mul(s))), max(o.y.add(d.y.mul(s)).sub(g), 0));
            const sun = vec2(u.glowDir.z.mul(u.front.x).sub(u.glowDir.x.mul(u.front.z)), u.glowDir.x.mul(u.front.x).add(u.glowDir.z.mul(u.front.z)));
            it.assign(met(here, there, s, sun, u.driven, vec3(u.surge, u.head, u.pixel)));
        });
        return it;
    });
    const cut = (origin, dir, distance, ground = u.landHere) => ifAny(origin, dir, distance, ground).toVar();
    const noFront = vec4(1, 0, 1e5, 1);             // (for the part of the mist that lies in the shade of a deck, which has no front)
    // Banks that thin and thicken and drift with the wind. No texture, because every material
    // of the scene evaluates this and many have none to spare, and no steps along the ray:
    // they are plane waves, whose mean over a straight stretch is known exactly (the sine at
    // its middle, times sin x / x for half the phase it crosses). The mean goes into an
    // exponent, which makes clear gaps and thick banks of what would be even ripples.
    // A real bank ends after a few of its own widths. A plane wave does not: whoever looks along its crests sees it
    // undiminished, and every wave would draw one straight line through land and sky, all from one point overhead.
    const waves = (lengths, sizes, turn) => {
        const way = lengths.map((length, i) => [Math.cos(turn + i * 2.4) * 2 * Math.PI / length, Math.sin(turn + i * 2.4) * 2 * Math.PI / length]);
        const kx = T.vec4(...way.map((w) => w[0])), kz = T.vec4(...way.map((w) => w[1])), size = T.vec4(...sizes), phase = T.vec4(0.4, 2.7, 4.9, 1.6), across = T.vec4(...lengths.map((length) => 1 / (1.1 * length)));
        return (origin, dir, distance) => {
            const half = kx.mul(dir.x).add(kz.mul(dir.z)).mul(distance.mul(0.5)), wide = abs(half).add(1e-3);
            const middle = kx.mul(origin.x.sub(u.drift.x)).add(kz.mul(origin.z.sub(u.drift.y))).add(phase).add(half);
            const ends = across.mul(distance).toVar();
            return dot(T.sin(middle).mul(T.sin(wide).div(wide)).div(ends.mul(ends).add(1)), size);
        };
    };
    const broad = waves([330, 214, 139, 88], [0.62, 0.55, 0.50, 0.42], 0.3), patches = waves([83, 51, 34, 21], [0.66, 0.60, 0.50, 0.40], 1.1);
    const bank = (origin, dir, distance) => exp(broad(origin, dir, distance).mul(u.banks)).mul(u.banks.mul(-0.12).add(1));
    // Where there are banks, the thickest of the mist lies on the ground, no higher than a
    // man: the feet of things drown in it and their tops stand clear.
    const LOW = 2.4, SHARE = 4;
    const lowBank = (origin, dir, distance) => u.thickness.mul(u.banks).mul(SHARE).mul(exp(patches(origin, dir, distance).mul(1.25)));
    const lowAt = (height) => exp(max(height, 0).div(-LOW));
    // The mean of that layer between two heights, from its two ends: also right for a viewer
    // high above it, where "thin up here, times how much thicker below" leaves the numbers' range.
    const lowMean = (origin, dir, distance) => {
        const from = max(origin.y.sub(u.ground), 0), to = max(origin.y.add(distance.mul(dir.y)).sub(u.ground), 0), way = from.sub(to);
        const level = abs(way).lessThan(LOW * 2e-3);
        return select(level, lowAt(from), lowAt(to).sub(lowAt(from)).mul(LOW).div(select(level, float(1), way)));
    };
    /** Optical depth from `origin` along `dir` over `distance` metres. (`front`: what cut() says of it, if that is known already.) */
    const depth = (origin, dir, distance, front = cut(origin, dir, distance)) => {
        const start = exp(max(origin.y.sub(u.ground), -40).div(u.top).negate());
        const x = distance.mul(dir.y).div(u.top).toVar();
        return u.thickness.mul(start).mul(thinning(x)).mul(bank(origin, dir, distance)).add(lowBank(origin, dir, distance).mul(lowMean(origin, dir, distance)))
            .mul(distance).mul(front.x).add(front.y);
    };
    /** What share of it lies within the `first` metres. (The banks are left out: they would double the work for one soft border.) */
    const nearShare = (dir, distance, first) => {
        const x = distance.mul(dir.y).div(u.top), k = first.div(distance).toVar();
        return k.mul(thinning(x.mul(k))).div(max(thinning(x), 1e-4)).min(1);
    };
    /** ... to the end of the sky */
    const FAR = 7000;
    const skyDepth = (origin, dir, front = cut(origin, dir, float(FAR))) => {
        const start = exp(max(origin.y.sub(u.ground), -40).div(u.top).negate());
        const rise = max(dir.y, 0.0015);
        return u.thickness.mul(start).mul(u.top).div(rise).mul(bank(origin, dir, min(u.top.div(rise), 400))).add(lowBank(origin, dir, min(float(LOW).div(rise), 400)).mul(lowAt(origin.y.sub(u.ground))).mul(float(LOW).div(rise)))
            // (seen from outside, a front's own wall is drawn by dust_front.js; the dust driven ahead of it lies before the open sky beside it, too)
            .mul(mix(float(1), smoothstep(-60, 20, origin.x.mul(u.front.x).add(origin.z.mul(u.front.z)).sub(u.front.y)).oneMinus(), u.front.w))
            .add(front.y);
    };
    /** Colour of the mist itself in a direction. */
    /** the air under a coming storm lies in its shade: 1 in the open .. 0.4 below it */
    const shaded = (dir) => smoothstep(-0.25, 0.85, dot(dir.xz, u.gloom.xy).div(max(dir.xz.length(), 1e-3))).mul(u.gloom.z).mul(-0.6).add(1);
    /** The haze before far land has the colour of the sky's foot behind it. The gold of a low sun is a narrow lobe there, as
     *  haze scatters light forward; the slate opposite the sun is broad. */
    const around = (dir) => {
        const c = dot(dir.xz, u.sunSide).div(max(dir.xz.length(), 1e-3)), lobe = pow(float(0.0576).div(c.mul(-1.52).add(1.5776)), 1.5), back = max(c.negate(), 0);
        return u.side.add(u.away.sub(u.side).mul(back).mul(back)).add(u.toward.sub(u.side).mul(lobe)).max(0);
    };
    const light = (dir) => {
        const toward = max(dot(dir, u.glowDir), 0);
        // (through haze a sun is a bright spot, and a star many degrees wide a pale disc)
        const near = T.select(u.disc.greaterThan(0.03), smoothstep(T.cos(u.disc.mul(1.25)), T.cos(u.disc.mul(0.75)), toward).mul(0.42), pow(toward, 90).mul(0.9));
        // Rain and mist round a line of light: (pi - a) / sin a, with a the angle beside it.
        const flat = max(dir.xz.length(), 1e-3), a = T.acos(clamp(dot(dir.xz, u.flashWay).div(flat), -1, 1)), s = T.sin(a);
        const halo = float(Math.PI).sub(a).div(T.sqrt(s.mul(s).add(0.0081))).mul(max(dir.y, 0).mul(-0.9).add(1).max(0.1));
        return u.color.mul(shaded(dir)).mul(max(dir.y, 0).mul(u.lift).add(1)).add(u.glow.mul(pow(toward, 9).mul(0.55).add(near))).add(u.flash.mul(halo));
    };
    /** Coverage of the mist and the light it sends, for `all` of optical depth of which `near` lies in the shade. */
    /** ... with the lumps of the dust that is driven ahead of a front (what cut() says of it), which lies before everything else. */
    const relief = (front) => exp(front.y.negate()).oneMinus().mul(front.w.sub(1));
    const lit = (dir, near, all, own = light(dir)) => {
        const first = exp(min(near, all).negate()).toVar(), cover = float(1).sub(exp(all.negate())).toVar();
        return vec4(own.mul(first.oneMinus().mul(u.shadeLight).add(cover.sub(first.oneMinus()))), cover);
    };
    /** Mist in front of something at a distance: premultiplied colour and coverage. `ground`: height of the land under it, for the dust before a storm. */
    const veil = (origin, dir, distance, ground = u.landHere) => {
        const front = cut(origin, dir, distance, ground).toVar(), own = light(dir).toVar();
        return lit(dir, depth(origin, dir, min(distance, u.shade), noFront), depth(origin, dir, distance, front), own).add(vec4(own.mul(relief(front)), 0));
    };
    /** Mist over the sky: premultiplied colour and coverage, for a ray that never lands. */
    const overSky = (origin, dir) => {
        const front = cut(origin, dir, float(FAR)).toVar(), own = light(dir).toVar();
        return lit(dir, depth(origin, dir, u.shade.div(max(dir.xz.length(), 0.05)), noFront), skyDepth(origin, dir, front), own).add(vec4(own.mul(relief(front)), 0)).mul(smoothstep(-0.02, 0.0, dir.y));
    };
    /**
     * Fog for ordinary materials: a host's own exponential-squared haze (colour
     * and density nodes or values) with the mist in front of and behind it.
     */
    const fogNode = ({ color = vec3(0.7, 0.68, 0.6), density = float(0) } = {}) => {
        // The land under a thing is looked up where its corners are worked out: of the pictures that a browser gives to its pixels none is to spare.
        const ground = T.varying(Fn(() => {
            const high = float(0).toVar();
            If(u.front.w.greaterThan(0.001), () => { high.assign(landAt(T.positionWorld.xz)); });
            return high;
        })());
        const amount = Fn(() => {
            const to = T.positionWorld.sub(T.cameraPosition).toVar();
            const distance = max(to.length(), 1e-3).toVar(), dir = to.div(distance).toVar();
            const haze = distance.mul(density);
            const throughHaze = exp(haze.mul(haze).negate()).toVar();
            // (in clear air there is nothing to work out, and most days are clear)
            const veil = vec4(0).toVar(), air = vec3(color).mul(around(dir)).mul(shaded(dir)).div(max(dir.y, 0).mul(u.fall).add(1)).toVar();
            If(u.thickness.greaterThan(1e-9), () => {
                const front = cut(T.cameraPosition, dir, distance, ground).toVar(), all = depth(T.cameraPosition, dir, distance, front).toVar(), own = light(dir).toVar();
                veil.assign(lit(dir, all.mul(nearShare(dir, distance, min(distance, u.shade))), all, own).add(vec4(own.mul(relief(front)), 0)));
                // Before a wall of dust the haze has no blue sky behind it any more: it is lit by the wall, the more of the view that fills.
                const ahead = max(front.z, 0).div(u.dusk.y);
                air.assign(mix(air, own, u.dusk.x.div(ahead.mul(ahead).add(1))));
            });
            const throughMist = veil.a.oneMinus().toVar();
            const both = throughHaze.mul(throughMist);
            // The mist lies on the ground around the viewer, so it hides the haze
            // of the distance behind it, not the other way round.
            const far = throughHaze.oneMinus().mul(throughMist);
            const tint = air.mul(far).add(veil.rgb).toVar(), left = both.toVar();
            // (what lies behind the rain of a storm goes with its own haze)
            T.If(u.curtain.w.greaterThan(1e-3), () => {
                const it = rainBefore(T.cameraPosition, dir, distance);
                tint.assign(mix(tint, it.color, it.cover)); left.mulAssign(it.cover.oneMinus());
            });
            return vec4(tint.div(max(left.oneMinus(), 1e-4)), left.oneMinus());
        })().toVar();
        return T.fog(amount.rgb, amount.a);
    };
    return {
        uniforms: u, land, depth, skyDepth, light, veil, overSky, fogNode, rainBefore,
        /** The dust driven ahead of a front, alone. x: what comes through it, y: its brightness times what it hides, for the colour light() of the mist. */
        driven: (origin, dir, distance) => { const front = cut(origin, dir, distance, landAt(origin.xz.add(dir.xz.mul(distance)))), clear = exp(front.y.negate()).toVar(); return vec2(clear, clear.oneMinus().mul(front.w)).toVar(); },
        /** visibility in metres (Infinity = none), top in metres, colour as [r, g, b] */
        set({ visibility, top, ground, color, glow, disc, direction, lift, banks, drift, shade, shadeLight, flash, flashWay, gloom, around, fall } = {}) {
            if (visibility !== undefined) u.thickness.value = Number.isFinite(visibility) ? 3.912 / Math.max(1, visibility) : 0;
            if (top !== undefined) u.top.value = Math.max(1, top);
            if (ground !== undefined) u.ground.value = ground;
            if (color) u.color.value.set(...color);
            if (glow) u.glow.value.set(...glow);
            if (direction) u.glowDir.value.copy(direction);
            if (lift !== undefined) u.lift.value = lift;
            if (banks !== undefined) u.banks.value = banks;
            if (drift) u.drift.value.set(drift[0], drift[1]);
            if (shade !== undefined) u.shade.value = shade;
            if (shadeLight !== undefined) u.shadeLight.value = shadeLight;
            if (disc !== undefined) u.disc.value = disc;
            if (fall !== undefined) u.fall.value = fall;
            if (flash) u.flash.value.set(...flash);
            if (flashWay) u.flashWay.value.set(...flashWay);
            if (gloom) u.gloom.value.set(...gloom);
            if (around) {        // [toward, beside, away] the sun, each as a share of the haze's own colour
                const [to, side, from] = around.shares;
                u.sunSide.value.set(...around.way); u.side.value.set(...side); u.toward.value.set(...to); u.away.value.set(...from);
            }
        },
        get visibility() { return u.thickness.value > 1e-9 ? 3.912 / u.thickness.value : Infinity; },
        /** Clear air again. The host's own haze passes through here too, so no shade may stay behind. */
        reset() {
            u.thickness.value = u.banks.value = u.shade.value = u.front.value.w = u.curtain.value.w = u.driven.value.x = u.head.value = u.dusk.value.x = u.fall.value = 0;
            u.shadeLight.value = 1;
            u.glow.value.set(0, 0, 0);
            u.flash.value.set(0, 0, 0);
            u.gloom.value.set(1, 0, 0);
        },
    };
}
