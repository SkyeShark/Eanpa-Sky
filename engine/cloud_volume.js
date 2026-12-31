// The low clouds: their shape, their light and the walk along a view ray.
// Everything here is in metres.
//
// SHAPE. `dome` is the plain body: separate cumulus, one broad deck, or a storm
// that stands at a distance and comes closer. It answers with s, how many metres
// a point lies inside the cloud (negative: outside). `surface` then lets rounded
// lumps bulge out of it. A lump stands out by a share of its own
// size, so its slope stays near one: it bulges and never breaks off in crumbs.
//
// EDGES. Lumps too small for the pixel fade to their mean (`seen`), and the walk
// is led by s: long strides through clear air, shorter where the field is steep,
// the crossing solved between two samples, short strides behind it. Between two
// samples the density is summed up exactly, so nothing changes when one of them
// slips in or out. The picture is a continuous function of the view direction:
// there is no noise to hide and nothing is blended between frames.
//
// LIGHT. The walk toward the sun adds up all the cloud on the way. Light that was
// scattered once or a few times keeps a direction and dies out fast; light that
// was scattered often thins out slowly, which is what makes a storm's underside
// dark grey and not black. Sky from above and land from below fill the rest.
// A view ray needs that at a few places only: each lights an equal share of what
// the ray sees and lies in the middle of it, and none in a gap between two clouds.
//
// A TORNADO is part of the same walk (funnel.js): above the cloud base it is
// drawn with the clouds, below it by a pass in front of the land.
import { cloudShapeTextures } from './cloud_shapes.js';
import { makeFunnel, makeFunnelUniforms } from './funnel.js';
import { stormLine } from './rain_curtain.js';

const LUMP_TILE = 1400, FINE_TILE = 210;        // metres per repeat
const LUMPS = [350, 155, 74], FINE = [42, 19, 9];
const EXTINCTION = 0.25;                        // finalMul 0.24 = 0.06 per metre, a real cumulus
const FOUR_PI = Math.PI * 4;
const ENOUGH = 110;                             // optical depth at which hardly any sun is left
const EVEN = [14, 26];                          // optical depth from which a deck lies in even light
const DRAWN = 620;                              // depth of the cumulus layer the bodies were made for
const NOTES = 4;                                // light looks a view ray may put off until its walk is over
const NEAR = 3;                                 // so many of its shortest strides behind the surface a ray may be when it notices a cloud
const CRUMB = 0.001;                            // of the picture: too little for a look of its own
const SPREAD = 2.2;                             // times how widely spread it is what a light look stands for: finer lumps than that shade it by their mean
const DECK_SHARE = 0.5;                         // of the picture, for a look into a closed deck, whose light changes slowly (all of it where the light is even)

export function makeCloudVolume(T, {
    u, weatherMap, altitude, thickness, shear, soften = 0,
    containment,            // 0..1, thins the clouds out toward the ends of a ring
    within = null,          // metres inside the region where that leaves anything
    unit = 1,       // size of the clouds against those of the Earth: a low, thin deck needs small ones
}) {
    const { vec2, vec3, vec4, float, If, Loop, Break, clamp, smoothstep, mix, min, max, abs, exp, dot, pow, length, sin, sqrt } = T;
    const shapes = cloudShapeTextures(T);
    const cellMap = T.texture(shapes.cells), bodyMap = T.texture3D(shapes.bodies), lumpMap = T.texture3D(shapes.billows), fineMap = T.texture3D(shapes.detail);
    const funnel = makeFunnel(T, { f: makeFunnelUniforms(T), billows: lumpMap, detail: fineMap }), f = funnel.uniforms;
    const lumpsAt = (at) => lumpMap.sample(at).level(0);
    const drift3 = (x, y, z) => lumpsAt(vec3(x, y, z)).a.sub(0.5);

    // Weather-map coordinates. weatherAt() on the CPU and the rain gate use the same.
    const mapUV = (p, lean) => vec2(p.z.add(lean), p.x).mul(-0.00005).mul(u.wScale).add(u.mapShift);       // (the shifts: see cloud_motion.js)
    const drifted = (pIn) => pIn.mul(u.stretch).sub(vec3(u.cloudDisplacement.x, 0, u.cloudDisplacement.z));
    // The ring's deck is thinner than its numbers say. Heights shrink by `squash`, and
    // the cloud is denser by as much, so it is as dark as the same weather on Earth.
    // (Written as functions: a shared node would be computed in the first branch that
    // needs it and read as zero in all others. See qa/shader-assignments.mjs.)
    const always = typeof thickness === 'number' ? thickness : null; if (always !== null) thickness = float(always);          // (on a ring it never changes)
    const thin = thickness !== u.cloudHeight;
    const squash = () => thin ? thickness.div(u.cloudHeight) : float(1);
    const density = () => thin ? float(EXTINCTION).div(squash()) : float(EXTINCTION);
    const stormy = () => u.front.w.greaterThan(0.001), turning = () => max(f.storm.w, f.wall).greaterThan(0.001), twisting = () => f.strength.greaterThan(0.001);

    /**
     * The storm line: metres from a point to it, along the way it moves.
     * front: x and z the way it moves, y where the line is along that, w strength
     */
    const lineAt = stormLine(T, u.front), lineAhead = (p) => lineAt(p.x, p.z);

    // Cumulus are stored for one size; `tall` and `size` say how much bigger these are. (Not by the depth of the layer alone: while a storm many
    // times as deep forms or breaks up around them, they were drawn out to spires. sky_system.js says how tall they get.)
    const tall = () => always === null && u.heapTall ? u.heapTall : thickness.div(DRAWN), size = () => min(tall(), float(unit).div(u.wScale.mul(u.cellScale)));
    // A coming storm grows as clouds do: its flat base is there first, and from it climbs tower beside
    // tower. A leaving one breaks up into holes and shreds from the height it had reached.
    const grown = () => max(max(u.frontGrown, u.front.w), 0.001);
    /** steepness of a broad deck's sides */
    const sides = () => sqrt(max(thickness.mul(u.largeA).div(DRAWN * unit), 1));
    /**
     * 0..1: how well cumulus grow in a region. The change from one region to the next is
     * slow: between full fields and clear sky lies a wide belt of small clouds. On a ring
     * there are fewer, so the ring itself is seen.
     */
    const REGION = { lift: 0.19 - (1 - unit) * 0.13, gain: 0.62 };       // (showerAt and weatherAt count with the same numbers)
    const regionOf = (b) => clamp(b.sub(u.largeT).add(REGION.lift).mul(u.largeA).mul(REGION.gain), 0, 1);
    /** place in the cumulus maps; the clouds lean a little with the wind aloft */
    const cellAt = (uv, up) => uv.add(vec2(u.skyWind.z, u.skyWind.x).mul(max(up, 0)).mul(0.012 * 0.00005).mul(u.wScale)).mul(u.cellScale).div(unit).add(u.cellShift);
    /** metres inside the nearest cumulus, `shrink` metres smaller all around */
    const heap = (uv, up, shrink) => {
        const { ceiling, range, beyond } = shapes.cumulus, stored = bodyMap.sample(vec3(cellAt(uv, up), up.div(tall().mul(ceiling)))).level(0).r.toVar();
        const metres = stored.lessThan(0.25).select(stored.mul(4 * (beyond - range)).sub(beyond), stored.sub(0.625).mul(range / 0.375));
        return min(metres.sub(shrink).mul(size()), tall().mul(ceiling).sub(up));
    };

    /** `s` cut off flat at the base. The sides of a cumulus bend into it: an edge would part white from grey like two plates. */
    const seated = (s, up, cells) => {
        const flat = up.mul(1.5).toVar(), bend = max(float(90 * unit).sub(abs(s.sub(flat))), 0).div(90 * unit).toVar();
        return min(s, flat).sub(bend.mul(bend).mul(22 * unit).mul(cells));
    };

    /**
     * The storm: a wall of towers with a flat dark base, that spreads into an anvil at
     * its top, and a smooth shelf in front of its foot. One curve draws the front of
     * wall and anvil: `reach`, how far ahead of the line the cloud stands at a height.
     * Toward its rim the anvil thins to ice that the wind aloft combs into streaks;
     * in places its underside hangs in pouches.
     * Returns s and what goes with it, for `dome` to merge.
     */
    const storm = (pIn, h, aheadReal, macro) => {
        // in the metres of the Earth's storm
        const alt = u.cloudStart.add(h.div(unit)).toVar(), ahead = aheadReal.div(unit).toVar();
        const across = pIn.x.mul(u.front.z).sub(pIn.z.mul(u.front.x)).div(unit).toVar();
        const broad = lumpsAt(vec3(across.div(21000), alt.div(30000).add(0.37), ahead.div(26000))).toVar(), wide = broad.a.sub(0.5).toVar();
        const low = u.frontBase.add(macro.g.sub(0.5).mul(150)).toVar(), top = u.frontTop.mul(wide.mul(0.30).add(1)).toVar();
        // metres that are gone all around of a leaving one, here more and there less (its core is 4400 m deep)
        const left = u.front.w.div(grown()).oneMinus().toVar();
        const gone = left.mul(broad.r.add(broad.g).mul(0.75).add(broad.b.mul(0.55)).add(0.03)).mul(4800).add(pow(left.max(1e-5), 4).mul(3000)).toVar();
        const foot = wide.mul(2600).add(1500).toVar(), rise = top.mul(0.48), under = alt.sub(low).sub(gone).toVar();
        const lean = clamp(alt.sub(top.mul(0.52)).div(rise), 0, 1).toVar();
        const reach = foot.add(pow(lean.max(1e-5), 1.7).mul(5600)), slope = pow(lean.max(1e-5), 0.7).mul(1.7 * 5600).div(rise);
        const front = reach.sub(ahead).toVar(), hollow = float(0).toVar(), streak = float(0).toVar();
        // how much of its height a growing one still lacks, and how uneven its towers stand (behind their first row it is lower)
        const young = grown().oneMinus().toVar(), unequal = young.mul(young.oneMinus()).mul(4.2).toVar(), crest = float(-1500).toVar();
        If(lean.greaterThan(0.3).and(abs(front).lessThan(3500)), () => {
            // (streaks of every width in one look: of one width alone the rim would be a saw)
            const comb = lumpsAt(vec3(across.div(7800).add(ahead.div(60000)), alt.div(30000).add(0.71), ahead.div(30000))).toVar();
            streak.assign(comb.a.sub(0.5).add(float(0.45).sub(comb.r).mul(0.50)).add(float(0.47).sub(comb.g).mul(0.30)).add(float(0.5).sub(comb.b).mul(0.16)).mul(smoothstep(0.3, 1.0, lean)));
            front.addAssign(streak.mul(1500));
        });
        // towers: great swellings of the whole wall, and on them the lumps of every cloud, four
        // times as large and as round as those, slowly climbing.
        If(abs(front).lessThan(3200), () => {
            const big = lumpsAt(vec3(across.div(5600), alt.sub(u.time.mul(4)).div(5600), ahead.div(5600))).toVar();
            const great = float(0.47).sub(broad.r).mul(1020).add(float(0.48).sub(broad.g).mul(900));
            const bulge = great.add(float(0.45).sub(big.r).mul(1050)).add(float(0.47).sub(big.g).mul(430)).add(float(0.5).sub(big.b).mul(160)).toVar();
            // (behind the shelf no lump may stand out far, or it would push through the shelf's belly)
            bulge.assign(mix(bulge.min(150), bulge, smoothstep(300, 1100, under)));
            const k = mix(float(1), float(0.16), smoothstep(0.1, 0.7, lean)).toVar();
            crest.assign(mix(bulge, float(-1500), smoothstep(1300, 3200, abs(front))));
            const pouches = smoothstep(0.02, 0.22, big.a.sub(0.5).add(wide.mul(0.5))).mul(smoothstep(0.12, 0.45, lean)).mul(smoothstep(0.75, 0.98, lean).oneMinus());
            // (A lump far out in front would float there by itself, with nothing between it and the wall.)
            const held = smoothstep(-900, -150, front).toVar();
            front.addAssign(bulge.mul(k).mul(mix(float(1), held, smoothstep(0, 80, bulge))).add(float(0.62).sub(big.g).max(0).mul(620).mul(pouches)));
            hollow.assign(float(260).sub(bulge).max(0).mul(k));
        });
        const face = front.div(sqrt(slope.mul(slope).add(1))).sub(gone).toVar();
        const crown = top.sub(alt).sub(top.sub(low).mul(young)).add(crest.mul(unequal)).sub(gone).toVar();
        // (it ends some ten kilometres behind its line, and under its base one sees the light land beyond)
        const rear = ahead.add(wide.mul(7000)).add(u.frontDepth).sub(gone).mul(0.8);
        const main = min(min(min(under, crown), face), rear).toVar();
        // shelf: a flat tongue that runs ahead of the foot, in smooth layers
        const run = ahead.sub(foot).add(700).toVar(), nose = sin(across.div(1700)).mul(130).add(sin(across.div(730).add(2.3)).mul(70)).add(1500).toVar();
        const tongue = run.div(nose).toVar(), middle = low.add(310).add(tongue.mul(260)).toVar();
        const layers = float(0).toVar();
        If(run.lessThan(2600).and(abs(alt.sub(middle)).lessThan(700)), () => { layers.assign(lumpsAt(vec3(across.div(9000), alt.div(900), ahead.div(6500))).a.sub(0.5).mul(230)); });
        const shelf = min(clamp(tongue.mul(tongue).mul(-0.80).add(1), 0, 1).mul(290).add(layers).sub(abs(alt.sub(middle))), min(nose.sub(run).add(layers).mul(0.40), nose.sub(run).add(layers).mul(0.90))).mul(0.8).toVar();
        const isShelf = smoothstep(-160, 160, shelf.sub(main)).toVar();
        // which side of the storm is this? its face bulges, its base hangs, its anvil is smooth
        const isFace = smoothstep(-300, 500, under.sub(face)).toVar(), high = smoothstep(0.15, 0.7, lean).toVar();
        // The open sky ahead lights the face, the rim of the base and the front of the shelf.
        const shelfOpen = exp(nose.sub(run).max(0).div(-520)).mul(smoothstep(-220, 160, alt.sub(middle)).mul(0.80).add(0.20));
        // (the foot of the wall stands in the shade of its shelf)
        const open = mix(exp(max(face, 0).div(-750)).mul(high.mul(-0.35).add(0.9)).mul(smoothstep(200, 750, under).mul(0.78).add(0.22)), shelfOpen, isShelf).toVar();
        return {
            // (the shelf runs ahead of a grown storm only, and its first scraps appear one by one)
            s: max(main, shelf.sub(young.mul(1200)).sub(gone)).sub(smoothstep(0.88, 1.0, young).mul(450)).mul(left.mul(-0.4).add(1)).mul(unit), up: mix(under, alt.sub(middle).add(300), isShelf).mul(unit),
            // the anvil and the towers beside it take half of the sky from a wall, most of it from its foot and hollows
            above: min(crown.max(0), mix(max(face, 0).mul(1.5).add(hollow.mul(1.8)).add(crown.max(0).mul(0.16)).add(150), mix(float(5200), float(900), shelfOpen), isShelf)).mul(unit), deep: float(4000 * unit),
            // (what is left of a leaving one is rough, thin and full of light)
            thin: max(clamp(smoothstep(0.45, 0.95, lean).mul(0.86).sub(streak.mul(0.30)), 0, 1), smoothstep(0.35, 0.85, left).mul(0.92)), open, gloom: open.mul(isShelf.mul(-0.5).add(1)).mul(-0.75).add(1).mul(smoothstep(0.2, 0.7, left).oneMinus()),
            soft: max(isFace.oneMinus(), max(high.mul(0.9), isShelf)).mul(smoothstep(0.1, 0.5, left).oneMinus()), layered: max(isShelf, high.mul(0.3)),
            // smooth where the shelf begins, torn below everything behind it
            hang: smoothstep(-900, -100, run.sub(nose)).oneMinus().mul(0.85), torn: smoothstep(0.10, 0.60, left),
        };
    };

    /**
     * s: metres inside the plain body, above: metres of cloud overhead, up: height
     * over its base, deep: how tall the cloud is here, age: 0 fresh .. 1 dissolving,
     * hang: 0..1 how far the base hangs in shreds, soft: 0..1 smooth instead of lumpy,
     * torn: 0..1 how far dry air has torn it to shreds, thin: 0..1 ice instead of water,
     * coming: 1 a part of the coming storm, gloom: 0..1 how dark it stands there, open: 0..1
     * how much of the open sky ahead it sees, layered: 1 where it lies in smooth flat layers,
     * shaded: 0..1 how dark the land below it is, and how much of all light the storm around
     * it takes away (filled in by `facing`)
     * bulk: metres of cloud beside it that keep the sun out where it is thin itself
     * The height and age of separate clouds are only filled in by `known`: clear
     * air has no use for them.
     */
    const dome = (pIn) => {
        const p = drifted(pIn).toVar(), alt = altitude(pIn).toVar();
        const h = alt.sub(u.cloudStart).mul(squash()).toVar();              // metres over the layer's mean base
        const uv = mapUV(p, shear(pIn, clamp(h.div(thickness), 0, 1))).toVar();
        const macro = weatherMap.sample(uv).level(0).toVar();
        // The gaps in a deep deck are broad: its sides cannot follow every small cell of the map.
        // A deck of rolls opens over whole regions, and there along its seams.
        // (some compilers refuse a smoothstep of nothing but plain numbers: worked out here)
        const rise = (v) => { const k = Math.min(Math.max((v / unit - 900) / 1700, 0), 1); return k * k * (3 - 2 * k); };
        const deepens = max(always === null ? smoothstep(900 * unit, 2600 * unit, thickness).mul(0.6) : float(rise(always) * 0.6), u.rollK);
        const cover = clamp(mix(macro.r, macro.b, deepens).sub(u.largeT).mul(u.largeA), 0, 1.25).toVar();
        const region = regionOf(macro.b).toVar();
        // a deck's rolls hang low in their middle, and light comes through the seams between them
        const rolls = macro.a.sub(0.7).mul(u.rollK).toVar();
        const sag = macro.g.sub(0.5).mul(u.rollK.mul(-0.25).add(1)).sub(rolls.mul(0.9)).mul(u.relief).mul(unit).toVar();
        const dying = float(0).toVar(), hang = u.scudK.toVar(), ahead = float(1e6).toVar(), soft = u.foldK.toVar(), thin = float(0).toVar(), coming = float(0).toVar(), gloom = float(0).toVar(), open = float(0).toVar(), layered = float(0).toVar(), shaded = vec2(0).toVar();
        // metres inside the rim of a tornado's storm and outside its clear slot, and how flat its base is
        // cells: 1 where separate cumulus stand, 0 under one closed deck (a tornado's storm is closed, whatever the weather around it)
        const cells = u.cellK.toVar(), rim = float(1e5).toVar(), slot = float(1e5).toVar(), level = float(1).toVar(), bulk = float(0).toVar(), lowest = float(-1e5).toVar(), veil = float(0).toVar(), ragged = float(0).toVar();
        If(stormy(), () => {
            ahead.assign(lineAhead(pIn));
            // air sinks in front of a storm: the small clouds there die out
            const calm = mix(float(1), smoothstep(5000 * unit, 15000 * unit, ahead), u.frontCalm).toVar();
            cover.mulAssign(calm);
            region.mulAssign(calm);
            dying.assign(calm.oneMinus());
        });
        If(turning(), () => {
            // The storm that carries a tornado, in the metres of the Earth's. Its base is closed
            // and dark and it ends: beyond it the open sky stands bright behind the funnel.
            const to = pIn.xz.sub(funnel.shape.axis(float(1))).div(unit).toVar(), r = length(to).toVar();
            const turn = T.atan(to.y, to.x).div(Math.PI * 2).add(u.time.mul(0.0026)).add(r.div(3400)), bands = drift3(turn.mul(2), r.div(3300), float(0.37)).toVar();
            // (its rim winds in broad bays: the fine channels of the map would tear it to splinters)
            const inner = f.storm.z.sub(length(pIn.xz.sub(f.storm.xy)).div(unit)).add(bands.mul(1300)).add(macro.b.sub(0.5).mul(1500)).toVar();
            const here = max(f.storm.w, f.wall).toVar(), own = smoothstep(-200, 1500, inner).mul(here).toVar();
            rim.assign(inner.add(f.storm.w.oneMinus().mul(40000)).mul(unit));      // (it draws in from the horizon)
            cover.assign(max(cover, own.mul(1.15)));
            cells.mulAssign(smoothstep(-500, 700, inner).mul(here).oneMinus());
            // its base winds slowly around the tornado
            const wound = bands.mul(260 * unit).mul(smoothstep(260, 1250, r)).mul(exp(r.div(2300).pow(2).negate()));
            // The wall cloud: a ragged block that has sunk out of the base beside the funnel and turns once in six minutes.
            const wide = f.rTop.div(unit).add(210).toVar(), q = to.add(f.side.mul(110)).toVar(), c = T.cos(u.time.mul(-0.0163)), s = sin(u.time.mul(-0.0163));
            const rag = lumpsAt(vec3(q.x.mul(c).sub(q.y.mul(s)).div(2100), float(0.37), q.x.mul(s).add(q.y.mul(c)).div(2100))).toVar();
            // (longer on the storm's side, where moist air feeds it: its tail)
            const rough = rag.a.sub(0.5).mul(340).add(rag.r.sub(0.45).mul(150)).toVar(), off = length(q).sub(max(dot(q, f.side).negate(), 0).mul(0.38)).add(rough).toVar();
            const t = clamp(off.sub(wide).div(230), 0, 1).toVar(), wall = t.mul(t).mul(t.mul(-2).add(3)).oneMinus().mul(f.wall).toVar();
            const drop = f.drop.mul(rag.a.sub(0.5).mul(0.7).add(1).min(1.1)).toVar(), side = t.mul(t.oneMinus()).mul(4).mul(f.wall).toVar();
            sag.addAssign(wound.mul(f.wall));
            // beside the block the way to it is what is free, not the way up to the base
            lowest.assign(max(max(off.sub(wide), 0).mul(0.55 * unit), sag.sub(drop.mul(f.wall)).sub(h).mul(0.85)).negate());
            sag.subAssign(drop.mul(wall));
            const slope = side.mul(drop).mul(2.1 / (230 * unit)).toVar();
            level.assign(float(1).div(sqrt(slope.mul(slope).add(1))));
            // Beside it the clear slot: dry air has come down there and cut a lane through the base, out to the rim.
            const lane = clamp(dot(to, f.slot), 1000, 9000).toVar(), dry = length(to.sub(f.slot.mul(lane))).add(rough.mul(0.8)).sub(lane.mul(0.10).add(330));
            slot.assign(max(wide.add(290).sub(off), dry).add(f.wall.oneMinus().mul(1300)).mul(unit));
            // (what remains in it is thin torn cloud, pale against the base, with only a few gaps right through)
            const fine = float(0.47).sub(rag.g).add(float(0.5).sub(rag.b).mul(0.55)).toVar();       // its smaller lumps: thin cloud is streaked by them, and they catch the level light
            veil.assign(smoothstep(0.26, 0.60, rag.r).mul(430).add(rag.a.sub(0.42).mul(500)).add(fine.mul(420)).max(0).mul(here).mul(unit));
            // Dry air eats into both from outside: the rim's bays are broad, their edges hang in rags.
            ragged.assign(max(smoothstep(-600, -60, inner).mul(smoothstep(240, 850, inner).oneMinus()), smoothstep(-80 * unit, 280 * unit, slot).oneMinus()).mul(here).mul(f.ragged));
            // The light comes in level from the sky around: it reaches the rim and the wall cloud's sides.
            const facing = dot(q, f.glow).div(length(q).max(1)).mul(0.5).add(0.5);
            open.assign(max(exp(max(inner, 0).div(-900)).mul(0.6), side.mul(facing.mul(0.9).add(0.15)).mul(unit < 1 ? 0.5 : 1)).mul(clamp(fine.mul(2.4).add(0.95), 0.35, 1.7)).mul(own));
            gloom.assign(own.mul(0.85));
            // (its rim too lies in the shade of a storm that stands far higher than what is drawn of it)
            bulk.assign(smoothstep(200, 1700, inner).mul(460).add(170).mul(smoothstep(-300 * unit, 900 * unit, slot).mul(0.55).add(0.45)).mul(here).mul(unit));
            soft.mulAssign(wall.mul(unit < 1 ? -0.25 : -0.6).add(1));      // torn, not folded (on a ring, whose clouds are small, the lumps would hang there like dough)
        });
        const up = max(h.sub(sag).mul(level), lowest).toVar();
        // ---- one broad deck
        // How much of its thickness goes by its rolls. In a deep one light comes through the thinner cells of the map
        // instead; on a shallow one those would stand on top as spikes.
        const shallow = min(float(900 * unit).div(thickness), 1).toVar(), uneven = mix(macro.g.mul(1.1).add(0.55), macro.g.mul(0.35).add(0.92), u.rollK.mul(shallow));
        // (thin at a rim, and open like a crater over a clear slot, so light falls in)
        // (a roll is some hundred metres thicker than the seam beside it, however deep the deck:
        // a seam cut right through a deep one would be a shaft of light)
        // (a ring's decks are all shallow: its dark storm would not be sealed)
        const carved = rolls.add(u.rollK.mul(-0.28)).mul(shallow).mul(unit < 1 ? u.stormCanopy.mul(-0.85).add(1) : float(1));
        const depth = min(thickness.mul(cover).mul(uneven.sub(u.weatherT.mul(0.9))).mul(carved.add(1)), max(slot.mul(sides()).mul(0.9), veil)).toVar(), inside = min(depth, rim.mul(2)).toVar();
        // (A deep deck has steep sides. Counted straight up they would stay smooth walls:
        // the lumps stand out sideways too.)
        const over = inside.sub(max(up, 0)).toVar(), s = min(depth.sub(max(up, 0)).div(sides()), rim.mul(2).sub(max(up, 0)).mul(0.447)).toVar(), deep = max(inside, 0).toVar(), above = max(over, 0).toVar();
        const age = float(0.35).toVar(), shrink = float(0).toVar(), torn = ragged.toVar();
        // ---- or separate cumulus
        // (none are left near a storm's line, once the sinking air there has done its work)
        If(cells.greaterThan(0.001).and(ahead.greaterThan(1400 * unit).or(u.frontCalm.lessThan(0.98))), () => {
            // Clouds of a thinning field shrink before they vanish, and all of them
            // slowly swell and settle, each region at its own time (ten minutes).
            const swell = sin(u.time.mul(0.011).add(p.x.mul(0.0023)).add(p.z.mul(0.0017))).mul(12);
            shrink.assign(smoothstep(0, 0.8, region).oneMinus().mul(280).add(dying.mul(660)).sub(swell));
            // (in front of a storm they are shrunk away for kilometres: nothing to look up there)
            If(shrink.lessThan(580).or(cells.lessThan(1)), () => { s.assign(mix(s, heap(uv, up, shrink), cells)); }).Else(() => { s.assign(-1e4); });
        }).Else(() => { s.assign(mix(s, float(-300 * unit), cells)); });
        s.assign(min(seated(s, up, cells), rim.mul(0.9)));
        If(stormy(), () => {
            // nothing of the storm reaches further than this ahead of its line
            s.assign(max(s, float(10500 * unit).sub(ahead).mul(0.8).min(-400 * unit)));
            If(ahead.lessThan(11000 * unit), () => {
                const it = storm(pIn, h, ahead, macro);
                If(it.s.greaterThan(s), () => {
                    s.assign(it.s);
                    up.assign(it.up);
                    above.assign(it.above);
                    deep.assign(it.deep);
                    thin.assign(it.thin);
                    hang.assign(it.hang);
                    soft.assign(it.soft);
                    coming.assign(1);
                    gloom.assign(it.gloom);
                    open.assign(it.open);
                    layered.assign(it.layered);
                    torn.assign(it.torn);
                    age.assign(it.torn.mul(0.6).add(0.35));
                });
            });
        });
        // Where a ring has no air there must be no shape either: a ray would creep through
        // a cloud that cannot be seen until its steps run out.
        if (within) s.assign(min(s, within(pIn)));
        // under some stretches the deck is even and smooth, in a storm hardly anywhere
        const even = smoothstep(0.50, 0.80, macro.b).mul(u.rollK).mul(smoothstep(0.55, 0.90, u.scudK).mul(-0.75).add(1)).toVar();
        hang.mulAssign(even.mul(-0.7).add(1));
        return { s, above, up, deep, age, torn, hang, soft, thin, coming, gloom, open, layered, shaded, even, p, uv, sag, inside, shrink, bulk, cells };
    };
    /** Fills in how tall and how old the cloud at this place is. */
    const known = (body) => {
        If(body.cells.greaterThan(0.001).and(body.coming.lessThan(0.5)), () => {
            const cell = cellMap.sample(cellAt(body.uv, body.up)).level(0).toVar();
            const head = cell.r.mul(shapes.cumulus.ceiling).sub(body.shrink).mul(tall()).toVar();
            body.deep.assign(mix(body.deep, max(head, 0), body.cells));
            body.above.assign(mix(body.above, max(head.sub(body.up), 0), body.cells));
            body.age.assign(mix(body.age, cell.b, body.cells));
            // Small cumulus, old ones and the thin rims of large ones have no strength to
            // bulge: dry air tears them.
            // (Beside a tornado's storm they take over from its rags bit by bit. Put in their place at once, the rags would end as if cut with scissors.)
            body.torn.assign(mix(body.torn, max(smoothstep(60 * unit, 430 * unit, body.deep).oneMinus(), smoothstep(0.45, 0.95, body.age)), body.cells));
        });
        return body;
    };

    /** 1 where a place belongs to a cumulus, 0 in a deck or in the coming storm */
    const heaped = (body) => body.cells.mul(body.coming.oneMinus());

    /** How much faster than usual s changes at a place: in a cumulus, whole or torn, in a coming storm, and beside and over a deck, for rays that look into a hole. */
    const haste = (body) => max(max(heaped(body).mul(0.2), body.coming), smoothstep(-20 * unit, 60 * unit, body.up).mul(body.cells.oneMinus()).mul(body.coming.oneMinus()).mul(1.4)).add(1);

    // 1 while a lump covers several pixels, 0 once it could only flicker between them
    const seen = (size, pixel) => smoothstep(1.8, 4.6, float(size).div(pixel.max(1e-3)));
    const faded = (texel, sizes, means, pixel) => ['r', 'g', 'b'].map((c, i) => mix(float(means[i]), texel[c], seen(sizes[i], pixel)).toVar());

    /** How far lumps can push the surface out of the plain body (m). */
    const reachOf = (body) => mix(float(190).sub(body.cells.mul(75)), float(300), body.soft).mul(max(u.lumpK, 1)).add(25).mul(unit);

    /** s with its lumps, the crease between them (0 on a lump, 1 between) and how far they stand out.
     *  `waves`: the long folds, where they are known from close by. `slant`: how many times shorter a level
     *  patch looks from here than it is. */
    const surface = (body, pixelReal, fine, waves = null, slant = null) => {
        const at = body.p.mul(u.dScale).div(unit).add(u.lumpShift).toVar(), pixel = pixelReal.div(unit), high = body.up.div(unit).toVar();
        const texel = lumpsAt(at.div(LUMP_TILE)).toVar();
        const [a, b, c] = faded(texel, LUMPS, shapes.billow.means, pixel);
        // A cloud carries no lumps larger than itself.
        const tallness = body.deep.div(unit).toVar(), room = (size) => clamp(tallness.div(size), mix(float(0.75), float(0.05), body.cells), 1);
        const push = float(0.45).sub(a).mul(body.cells.mul(-0.45).add(0.66).mul(350)).mul(room(330)).add(float(0.47).sub(b).mul(body.cells.mul(0.08).add(0.60).mul(155)).mul(room(160))).add(float(0.5).sub(c).mul(body.cells.mul(0.10).add(0.46).mul(74)).mul(room(80))).toVar();
        const crease = a.mul(0.42).add(b.mul(0.36)).add(c.mul(0.22)).toVar(), long = float(0).toVar();
        // No heap is a round dome: a slow swell bends it out of shape.
        push.addAssign(texel.a.sub(0.44).mul(90).mul(room(330)).mul(heaped(body)));
        // Where a cloud is torn it drifts apart in rags. (Lumps stand out of them as well: the
        // seams between lumps are arcs, and would show as hooks.)
        // The dry air comes from one side: there it eats into the cloud, on the other the cloud
        // still stands firm. What it has eaten into is thick and thin side by side.
        const torn = float(0).toVar(), eaten = float(0).toVar();
        If(body.torn.greaterThan(0.01), () => {
            torn.assign(clamp(body.torn.sub(texel.a.sub(0.44).mul(2.2).mul(min(body.torn.mul(3), 1))), 0, 1));
            const web = texel.a.sub(0.44).mul(300).add(float(0.47).sub(b).mul(80)).add(float(0.5).sub(c).mul(50));
            push.assign(mix(push, web, torn));
            crease.assign(mix(crease, float(0.45), torn.mul(0.8)));      // shreds stand in the open: no shade between them
            eaten.assign(float(0.46).sub(texel.a).mul(420).add(b.sub(0.42).mul(110)).add(c.sub(0.45).mul(50)).max(0).mul(torn));
        });
        // Nothing stands out much further than a hundred metres: rays count on that (see `reachOf`).
        push.subAssign(push.sub(45).max(0).mul(0.65).mul(heaped(body)));
        If(body.soft.greaterThan(0.01), () => {        // broad decks fold in long soft waves
            // the small lumps push the folds about, so no fold ends in a smooth line
            const torn = vec3(b, c, a).sub(0.5).mul(body.layered.mul(-0.8).add(1)).mul(330).toVar();
            // (the climb of the lumps comes after the division: `layered` differs from place to place, and
            // what was climbed in an hour would be stretched by it until the shape falls to pieces)
            const wide = waves ?? drift3(at.x.add(torn.x).div(5200), at.y.sub(u.lumpShift.y).add(torn.y.mul(0.5)).div(mix(float(5200), float(760), body.layered)).add(u.lumpShift.y.div(5200)).add(0.2), at.z.add(torn.z).div(5200)).toVar();
            long.assign(wide);
            const near = texel.a.sub(0.5).mul(body.layered.mul(-0.75).add(1)).toVar();
            // (a calm deck shows its rolls; under a storm folds of every size hang between them, each with its shade)
            const calm = u.rollK.mul(smoothstep(0.35, 0.85, body.hang).oneMinus()).toVar(), rough = u.rollK.sub(calm).toVar();
            const folds = wide.mul(body.layered.mul(-230).add(420).sub(calm.mul(120))).add(near.mul(body.even.mul(-95).add(190)))
                .add(float(0.49).sub(b).mul(155 * 0.46).add(float(0.5).sub(c).mul(74 * 0.52)).mul(max(body.layered.mul(0.8), body.even.mul(0.75)).oneMinus())).toVar();
            // fine ripples run across the rolls, clearest where the deck is even
            const ripple = float(0).toVar();
            If(u.rollK.greaterThan(0.01).and(pixel.lessThan(60)), () => {
                ripple.assign(sin(at.x.mul(0.94).add(at.z.mul(0.34)).div(240 / (2 * Math.PI)).add(wide.mul(14)).add(near.mul(6))).mul(body.even.mul(0.75).add(u.rollK.mul(0.25))).mul(seen(110, pixel)));
                folds.addAssign(ripple.mul(30));
            });
            push.assign(mix(push, folds, body.soft));
            crease.assign(mix(crease, float(0.5).sub(wide.mul(calm.mul(-0.65).add(rough.mul(0.20)).add(0.9))).sub(near.mul(calm.mul(-0.2).add(rough.mul(0.35)).add(0.5)))
                .add(b.sub(0.47).mul(0.16).add(c.sub(0.5).mul(0.08)).mul(rough)).sub(ripple.mul(0.07)), body.soft));
        });
        crease.assign(mix(crease, float(0.45), body.coming.mul(max(body.hang.mul(0.45), body.layered.mul(0.60)).negate().add(0.75))));       // a storm has its large hollows instead, and its shelf streaks
        // (a cumulus is frayed only just over its base: higher up it buds)
        const low = smoothstep(0, mix(float(260), float(110), heaped(body)), high).oneMinus().toVar();
        push.mulAssign(u.lumpK);
        const s = body.s.div(unit).add(push.mul(low.mul(body.hang.oneMinus()).mul(-0.45).add(1))).toVar();
        // (1 below a cloud, where its level base is nearer than any of its sides)
        const level = slant ? low.mul(smoothstep(0, 70, s.sub(high.mul(1.5)))).toVar() : null;
        // Below: nearly flat under fair clouds, hanging in shreds under storms.
        const shreds = texel.a.sub(0.5).mul(230).add(float(0.5).sub(a).mul(120)).add(float(0.5).sub(b).mul(78)).add(float(0.5).sub(c).mul(44));
        // (Softly: cut with an edge every round lump would leave a ring on the base, and moonlight shining through draws it.)
        const bottom = high.mul(mix(float(1.5), float(1.15), body.hang)).add(mix(float(0.5).sub(c).mul(20), shreds, body.hang)).toVar();
        const joint = max(float(28).sub(abs(s.sub(bottom))), 0).div(28).toVar();
        s.assign(min(s, bottom).sub(joint.mul(joint).mul(7).mul(heaped(body))));
        const lace = eaten.negate().toVar();
        if (fine) If(abs(s).lessThan(body.cells.mul(40).add(70)).and(pixel.lessThan(FINE[0] / 1.8)), () => {
            // (the larger lumps stir the small ones, so their pattern never shows)
            // Lumps bend it into rings around themselves, which suits a deck; the threads of a
            // cumulus are shifted by the slow drift instead.
            const stir = mix(vec3(b, c, a).mul(46), vec3(b, c, a).mul(14).add(vec3(1, 0.6, -0.8).mul(texel.a.mul(130))), heaped(body));
            const grain = fineMap.sample(at.add(stir).div(FINE_TILE)).level(0).toVar();
            // A base is level, and at a slant it lies foreshortened: what is fine on it would turn into level threads.
            const flat = slant ? pixel.mul(mix(float(1), slant, level)).toVar() : pixel;
            const [d, e, g] = faded(grain, FINE, shapes.fine.means, flat);
            const small = float(0.5).sub(d).mul(42 * 0.46).add(float(0.5).sub(e).mul(19 * 0.44)).add(float(0.5).sub(g).mul(9 * 0.40));
            // round above, frayed below; old clouds dissolve into shreds all around
            const frayed = max(low, torn).toVar();
            s.addAssign(small.mul(frayed.mul(heaped(body).mul(0.8).sub(1.8)).add(1)).mul(u.fineK).mul(body.soft.mul(body.layered.oneMinus()).mul(0.9).add(1)));
            // Of a cumulus the frayed parts only grow thinner in places and keep their shape: a
            // shape as rugged as this could not be walked.
            const threads = float(0.163).sub(abs(grain.a.sub(0.5))).mul(84).mul(seen(26, flat)).mul(max(torn, low.mul(0.5)));
            // (the shape is a little wider than the cloud, so that loose scraps can lie outside its rim)
            // (it ends softly, near and far: a step in the shape shows as crumbs)
            const halo = frayed.mul(heaped(body)).mul(14).mul(seen(26, flat)).mul(smoothstep(70, 105, abs(s)).oneMinus()).toVar();
            s.addAssign(halo);
            lace.addAssign(threads.sub(small.mul(frayed).mul(0.72)).mul(heaped(body)).sub(halo));
            crease.addAssign(d.mul(0.45).add(e.mul(0.35)).add(g.mul(0.20)).sub(0.51).mul(0.5).mul(frayed.mul(-0.45).add(1)).mul(heaped(body)));
        });
        s.mulAssign(unit);
        return { s, crease, push: push.mul(unit), waves: long, lace: lace.mul(unit), torn };
    };

    /**
     * Water at a place, 1 = the heart of a fair-weather cumulus. It condenses while the
     * air rises: there is little of it just over the base, so a base is soft and a low
     * scrap thin. Dry air that tears a cloud thins it out as well.
     */
    const water = (body, torn) => mix(mix(float(0.55), float(1), smoothstep(0, 320 * unit, body.up)),
        pow(clamp(body.up.div(240 * unit), 0.03, 1.5), 0.66).mul(torn.mul(torn).mul(-0.65).add(1)), heaped(body));

    /** Metres over which a cloud thickens behind its surface. (Ice thins out over hundreds of metres: an anvil has a soft rim that glows.) */
    const softness = (body, pixel, torn) => u.edge.mul(unit).mul(body.age.mul(body.age).mul(1.2).add(0.8)).mul(torn.mul(1.5).add(body.thin.mul(6)).add(1)).add(pixel.mul(0.8));
    /** Density `z` soft edges behind the surface, 0..1; the same summed up from the surface to there; and that summed up once more. */
    const filled = (z) => { const x = clamp(z, 0, 1).toVar(); return x.mul(x.mul(0.5).add(0.5)); };
    const upTo = (z) => { const x = clamp(z, 0, 1).toVar(); return x.mul(x).mul(x.div(6).add(0.25)).add(max(z.sub(1), 0)); };
    const upToTwice = (z) => { const x = clamp(z, 0, 1).toVar(), y = max(z.sub(1), 0).toVar(); return x.mul(x).mul(x).mul(x.div(24).add(1 / 12)).add(y.mul(y.mul(0.5).add(5 / 12))); };
    /** Two depths in soft edges: where the way from one to the other begins and ends, and how long it is (with its sign, and never nothing). */
    const way = (from, to, edge) => {
        const a = min(from.div(edge), 40).toVar(), b = min(to.div(edge), 40).toVar(), step = b.sub(a).toVar();
        const wide = max(abs(step), 0.3).mul(step.lessThan(0).select(float(-1), float(1))).toVar(), begin = a.add(b).sub(wide).mul(0.5).toVar();
        return [begin, begin.add(wide).toVar(), wide];
    };
    /**
     * Mean density between two places `from` and `to` metres inside, if the way from one to the other leads evenly
     * deeper into the cloud or out of it. (Summed up exactly. A mean of the two ends alone changes when one of them
     * slips out of the cloud, and rays side by side, whose strides end a little before or behind the far side,
     * would show that as lines, like the heights on a map.)
     */
    const meanBetween = (from, to, edge) => { const [a, b, wide] = way(from, to, edge); return upTo(b).sub(upTo(a)).div(wide); };
    /** the same in x, and in y where the middle of it lies, 0 at the first place .. 1 at the second */
    const between = (from, to, edge) => {
        const [a, b, wide] = way(from, to, edge), end = upTo(b).toVar(), mean = end.sub(upTo(a)).div(wide).toVar();
        return vec2(mean, mean.greaterThan(1e-4).select(clamp(end.sub(upToTwice(b).sub(upToTwice(a)).div(wide)).div(wide.mul(mean.max(1e-4))), 0, 1), float(0.5)));
    };
    /** Looks toward the sun that are far apart meet only the plain bodies, and those hold less than the lumps that stand on them. */
    const BARE = 1.8;
    /** Extinction per metre where a cloud is full. */
    const richness = (pIn, body, torn) => water(body, torn).mul(max(u.finalMul, u.front.w.mul(0.20))).mul(body.thin.mul(-0.90).add(1)).mul(density()).mul(containment(pIn));


    /** The body a few hundred metres from one that is known: the weather there is the same. */
    const beside = (q, body) => {
        const up = altitude(q).sub(u.cloudStart).mul(squash()).sub(body.sag).toVar(), p = drifted(q).toVar();
        const s = body.inside.sub(max(up, 0)).div(sides()).toVar();
        If(body.cells.greaterThan(0.001), () => { s.assign(mix(s, heap(mapUV(p, float(0)), up, body.shrink), body.cells)); });
        s.assign(seated(s, up, body.cells));
        return { ...body, s, up, p };
    };

    /**
     * Optical depth from a point to the light. Close by, with every lump that throws
     * a shade; further on, only the bodies of the clouds; and out of a closed deck
     * by its thickness alone. `push`: how far the lumps stand out at p, `s`: metres inside.
     * Also returns `facing`: how squarely the surface there looks at the light, 1 .. 0 aside .. -1.
     * `spread`: metres over which the answer is to hold; lumps finer than that shade it by their mean.
     */
    const depthToLight = (p, s, body, push, waves, pixel, spread) => {
        const depth = float(0).toVar(), facing = float(0).toVar(), rise = max(u.cloudLightDir.y, 0.06).toVar(), L = u.cloudLightDir;
        const lit = smoothstep(0.12, 0.35, body.open).toVar();
        // under the storm's ceiling, far from its rim, no sun arrives: no need to look
        If(body.coming.greaterThan(0.5).and(lit.lessThan(0.001)), () => { depth.assign(ENOUGH); }).ElseIf(body.coming.greaterThan(0.5), () => {
            const along = float(0).toVar(), stride = float(45 * unit).toVar(), from = float(0).toVar(), sFrom = float(s).toVar();
            Loop({ start: 0, end: 10, type: 'int' }, () => {
                const at = along.add(stride.mul(0.5)).toVar(), q = p.add(L.mul(at)).toVar();
                If(depth.greaterThan(ENOUGH).or(altitude(q).greaterThan(u.cloudTop)), () => { Break(); });
                const there = dome(q), sThere = there.s.toVar();
                If(sThere.add(reachOf(there)).greaterThan(0), () => { sThere.assign(surface(there, max(pixel, stride.mul(0.5)), false).s); });
                If(max(sFrom, sThere).greaterThan(0), () => { depth.addAssign(meanBetween(sFrom, sThere, softness(there, max(pixel, stride.mul(0.45)), there.torn)).mul(richness(q, there, there.torn)).mul(at.sub(from))); });
                from.assign(at); sFrom.assign(sThere);
                along.addAssign(stride);
                stride.mulAssign(1.55);
            });
            // the same number whichever stride went past it, or contour lines would show
            depth.assign(mix(float(ENOUGH), min(depth.mul(BARE), ENOUGH), lit));
        }).Else(() => {
            // Under a deep closed deck its thickness alone decides: the shades that lumps
            // throw on one another are lost in so little light.
            const matter = u.finalMul.mul(density()).mul(0.92).mul(containment(p)).mul(body.cells.oneMinus()).toVar();
            const overhead = max(body.inside.add(push).sub(max(body.up, 0)), 0).add(body.bulk).div(rise).mul(matter).toVar(), even = smoothstep(EVEN[0], EVEN[1], overhead).toVar();
            If(even.lessThan(0.999), () => {
                // a point below the clouds begins at their lowest shreds
                const hangs = u.relief.mul(u.rollK.mul(0.3).add(0.5)).add(60).add(max(u.scudK, f.wall).mul(160)).mul(unit).add(f.drop.mul(f.wall));
                const under = max(altitude(p).sub(u.cloudStart).mul(squash()).negate().sub(hangs), 0).div(rise);
                // Between one look and the next the way leads evenly in or out: so it counts by the part that lies in the cloud.
                const along = under.toVar(), stride = max(float(13 * unit), pixel.mul(0.7)).toVar(), last = float(0).toVar(), from = under.toVar(), sFrom = float(s).toVar(), heeded = float(0).toVar();
                Loop({ start: 0, end: 4, type: 'int' }, () => {
                    const at = along.add(stride.mul(0.5)).toVar(), q = p.add(L.mul(at)).toVar(), there = beside(q, body);
                    const it = surface(there, max(spread, stride.mul(0.6)), false, waves), sThere = it.s.toVar(), inside = sThere.add(it.lace).toVar();
                    If(max(sFrom, inside).greaterThan(0), () => { depth.addAssign(meanBetween(sFrom, inside, softness(there, max(pixel, stride.mul(0.16)), it.torn)).mul(richness(q, there, it.torn)).mul(at.sub(from))); });
                    // (four looks at four distances: small lumps and large ones both turn the surface. Over less than the spread a slope is chance)
                    const heed = clamp(at.sub(under).div(spread.mul(0.6)), 0.05, 1).toVar();
                    facing.addAssign(clamp(s.sub(sThere).div(at), -1, 1.2).mul(heed)); heeded.addAssign(heed);
                    last.assign(there.up);
                    from.assign(at); sFrom.assign(inside);
                    along.addAssign(stride);
                    stride.mulAssign(1.6);
                });
                facing.divAssign(heeded);
                If(body.cells.greaterThan(0.001), () => {
                    const far = float(0).toVar();
                    Loop({ start: 0, end: 5, type: 'int' }, () => {
                        const at = along.add(stride.mul(0.5)).toVar(), q = p.add(L.mul(at)).toVar(), there = beside(q, body);
                        If(max(sFrom, there.s).greaterThan(0), () => { far.addAssign(meanBetween(sFrom, there.s, softness(there, stride.mul(0.30), there.torn)).mul(richness(q, there, there.torn)).mul(at.sub(from))); });
                        If(there.up.greaterThan(tall().mul(shapes.cumulus.ceiling)), () => { Break(); });
                        from.assign(at); sFrom.assign(there.s);
                        along.addAssign(stride);
                        stride.mulAssign(1.6);
                    });
                    depth.assign(depth.mul(body.cells.mul(-0.15).add(1)).add(far.mul(body.cells).mul(BARE)));
                });
                If(body.cells.lessThan(0.999), () => {
                    // the folds that hang here also make the deck thicker or thinner above
                    const left = max(body.inside.add(push).sub(max(last, 0)), 0).div(rise);
                    depth.addAssign(left.mul(matter));
                });
            });
            depth.assign(mix(depth, overhead, even));
        });
        return { depth, facing };
    };

    const lobe = (g, mu) => float(1 - g * g).div(pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5).mul(FOUR_PI));
    const phase = (spread, mu) => {
        const sharp = mix(lobe(0.80 * spread, mu), lobe(-0.25 * spread, mu), 0.26);
        return soften > 0 ? mix(sharp, float(1 / FOUR_PI), soften) : sharp;
    };
    /** Sunlight scattered toward the viewer behind `depth`: once, a few times, very often. */
    // (`wall`: 1 where the cloud stands upright: a low sun strokes along a deck, but shines squarely on a coming storm)
    const scattered = (depth, mu, wall = float(0)) => phase(1, mu).mul(exp(depth.negate()))
        .add(phase(0.58, mu).mul(0.60).mul(exp(depth.mul(-0.34))))
        .add(float(0.95 / FOUR_PI).div(depth.mul(0.13).add(1)).mul(mix(max(u.cloudLightDir.y, 0).mul(0.65).add(0.35), float(0.90), smoothstep(0.15, 0.55, u.cloudLightDir.y).oneMinus().mul(wall)))).mul(0.86);
    /** 0 with the sun behind the viewer .. 1 looking toward it (droplets throw little light straight back) */
    const backlit = (mu) => smoothstep(-0.2, 0.6, mu);
    /**
     * The same for cumulus. A thick cloud sends back what falls on it, and on a slope less
     * falls: that alone models a cloud that is lit from the front. `facing`: see depthToLight.
     * Deep inside, the light has come through the cloud, and no slope matters any more.
     */
    const scatteredBack = (depth, mu, facing) => {
        // (most of a cloud in photographs lies well under its brightest heads: only those meet the light squarely)
        const square = smoothstep(-0.25, 1.0, facing), fell = square.mul(square).mul(1.19).add(0.06).toVar(), near = exp(depth.mul(-0.12)).toVar();
        const behind = backlit(mu).toVar();
        // Toward the sun only the rims that are turned to it shine: under a base the way there leads through the cloud.
        const rim = mix(float(1), smoothstep(-0.6, 0.45, facing).mul(0.85).add(0.15), behind).toVar();
        return phase(1, mu).mul(exp(depth.negate())).mul(mix(float(0.45), rim, behind))
            .add(phase(0.58, mu).mul(0.60).mul(exp(depth.mul(-0.34))).mul(mix(mix(float(0.25), float(0.80), min(fell, 1)), rim, behind)))
            // (a low sun is weakened once, in updateCloudKey: not here as well)
            .add(float(1 / FOUR_PI).mul(0.75).mul(mix(float(0.75), fell, near)).div(depth.mul(0.13).add(1))).mul(0.86);
    };
    /** sunlight at a height: the tops of deep clouds see a low sun through less air */
    const keyAt = (up) => mix(u.cloudLightColor, u.cloudLightHigh, clamp(u.cloudStart.add(up.div(unit)).sub(1600).div(7400), 0, 1));
    const sunOn = (p, s, body, push, waves, mu, pixel, spread) => {
        const { depth, facing } = depthToLight(p, s, body, push, waves, pixel, spread);
        // (scraps are lit all through, whichever way they are turned)
        const turned = mix(facing, float(0.6), body.torn.mul(body.torn).mul(0.4));
        return keyAt(body.up).mul(mix(scattered(depth, mu, body.coming), scatteredBack(depth, mu, turned), heaped(body)))
            .add(u.cloudGlow.mul(pow(max(mu, 0.001), 18)).mul(exp(depth.mul(-0.5)))).mul(u.cloudSunK);
    };

    /**
     * How much of the sky a place on the coming storm sees. The way out is looked up a
     * little and a long way off, upward and ahead of the storm: shoulders lie open,
     * hollows and overhangs do not. This is what shows its towers where no sun arrives.
     * Under its base light comes only from the open side: what hangs there is bright
     * in front and dark behind. `s`: metres inside the cloud with its lumps.
     * Returns 0..1, how open the place lies: hollows also get less of the sunlight that
     * one part of the wall throws on another.
     * `sunny`: 0..1, how much of the sun reaches the place. In the deep shade below the anvil light has been thrown about so often that it
     * comes from everywhere: there the wide look counts most. Light and dark pass into each other broadly, as on photographs of such
     * walls, and no small shoulder stands out pale and sharp before the next.
     */
    const facing = (p, body, s, pixel, sunny) => {
        const sky = float(0).toVar(), ahead = lineAhead(p).div(unit).toVar(), out = vec3(u.front.x, 0, u.front.z).toVar();
        const under = body.hang.mul(smoothstep(300 * unit, 900 * unit, body.up).oneMinus()).toVar(), plain = max(body.s, 0).toVar(), near = mix(float(0.15), float(0.6), sunny).toVar();
        // two looks up and ahead, and below the base one straight ahead (one loop: the shader stays small)
        Loop({ start: 0, end: 3, type: 'int' }, ({ i }) => {
            const last = i.greaterThan(1).toVar(), far = float(i).toVar();
            If(last.and(under.lessThan(0.02)), () => { Break(); });
            const metres = last.select(float(240 * unit), mix(float(350 * unit), float(1500 * unit), far)).toVar();
            const there = dome(p.add(last.select(out.sub(vec3(0, 0.12, 0)), out.mul(0.5).add(vec3(0, 0.85, 0))).mul(metres)));
            If(last, () => {
                const change = surface(there, max(pixel, 30 * unit), false).s.sub(s).div(metres);
                body.open.addAssign(pow(smoothstep(-0.45, 0.5, change).oneMinus().max(1e-4), 1.5).mul(under).mul(exp(min(ahead.sub(1500), 0).div(3600))).mul(body.layered.mul(-0.5).add(1)).mul(2.6));
            }).Else(() => {
                // (gently: the nearer look is from -1.2 on a tower's crown to 0.6 beneath its shoulders. Ending long before that, it
                // knew only light and dark, and the towers stood before each other like cut paper.)
                // (and so far down in the shade a place counts as shut in sooner)
                const shut = far.mul(sunny.oneMinus()).toVar();
                sky.addAssign(smoothstep(mix(float(-1.30), float(-0.35), far).sub(shut.mul(0.30)), shut.mul(-0.17).add(0.45), there.s.sub(plain).div(metres)).oneMinus().mul(mix(near, near.oneMinus(), far)));
                If(far.greaterThan(0.5), () => { body.open.mulAssign(sky.mul(0.53).add(0.72)); });
            });
        });
        // (the belly of a shelf is dark by its own thickness: a look up and ahead leaves it too soon)
        body.above.assign(mix(mix(float(1500 * unit), float(60 * unit), sky), body.above, body.layered.mul(smoothstep(150 * unit, 450 * unit, body.up).oneMinus()).mul(0.7)));
        // the land below lies in the storm's shade, and what stands around a hollow hides the rest
        body.shaded.assign(vec2(smoothstep(-800, 3000, ahead).oneMinus().mul(0.55), mix(mix(float(0.02), float(0.42), under.div(0.85).min(1)), float(0), smoothstep(0, 0.9, sky))));
        return sky;
    };

    /** What a point of cloud sends to the viewer, per unit of opacity. `sun`: sunOn(p), `against`: 1 looking toward the sun. */
    const lightAt = (p, body, crease, sun, flash, against = float(0)) => {
        const column = max(u.finalMul, u.front.w.mul(0.20)).mul(body.thin.mul(-0.90).add(1)).mul(density()).mul(0.62).mul(body.above).toVar();
        // Light finds other ways around the deepest part of a storm, so its base is
        // slate and not black.
        column.assign(column.div(column.div(110).add(1)));
        const own = heaped(body), between = smoothstep(own.mul(-0.04).add(0.40), own.mul(-0.05).add(0.78), crease).toVar();
        const sky = u.cloudAmbSky.div(column.mul(0.13).add(1)).add(u.horizon.mul(body.gloom.mul(0.040).add(body.open.mul(0.17))));
        const land = u.cloudAmbGround.mul(clamp(u.celestialVisibility, 0, 1).mul(0.8).add(0.2)).div(u.finalMul.mul(density()).mul(0.06).mul(max(body.up, 0)).add(1))
            .mul(mix(float(0.30), float(1), float(1).div(column.mul(0.05).add(1)))).mul(body.shaded.x.oneMinus());
        // (what the land sends up under a storm has crossed rain and scud: it is nearly grey)
        const below = mix(land, vec3(dot(land, vec3(0.2126, 0.7152, 0.0722))), body.coming.mul(0.6));
        // The light in a cumulus is soft: only the sun draws its creases, and not from behind.
        // Toward the base it is ever greyer: what bulges above takes the light from it.
        const lower = clamp(body.up.div(max(body.deep.mul(0.62), 80 * unit)), 0, 1).oneMinus().toVar(), fall = lower.mul(own).mul(body.torn.mul(-0.7).add(1)).mul(-0.24).add(1).toVar();
        // (and the thin mist just over the base gets little of the sun: it would shine as a white line below a dark cloud)
        const mist = smoothstep(-30 * unit, 110 * unit, body.up).oneMinus().mul(own).mul(-0.65).add(1);
        // (High on a storm's wall light comes in from all of the sky ahead and fills the creases between its small lumps: dark, they
        // would lie over the towers like a net. Its layers and what hangs below keep theirs.)
        const wall = body.coming.mul(max(body.layered, smoothstep(300 * unit, 900 * unit, body.up).oneMinus()).oneMinus());
        const ambient = sky.add(below).mul(between.mul(own.mul(0.27).sub(0.55)).mul(wall.mul(-0.65).add(1)).add(1)).mul(body.shaded.y.oneMinus()).toVar();
        // Under a closed wet deck colour is mixed out, but the star or moon keeps its tint.
        const grey = vec3(dot(ambient, vec3(0.2126, 0.7152, 0.0722))).mul(u.coverTint);
        // Lightning: a line of light from the ground into the cloud. Its light falls as
        // 1/d - 1/sqrt(d^2 + H^2), so a few hundred metres off the storm is dark again,
        // with a wide faint glow from inside the cloud.
        const strike = u.lightningStrike, burst = clamp(strike.w, 0, 1.15).mul(flash).toVar(), lit = float(0).toVar();
        If(burst.greaterThan(0.002), () => {
            const d = length(p.xz.sub(strike.xz)).toVar(), q = d.mul(d).add(3600).toVar();
            const line = float(1).div(sqrt(q)).sub(float(1).div(sqrt(q.add(strike.y.mul(strike.y)))));
            lit.assign(line.mul(46).add(exp(d.mul(-0.0008)).mul(0.13)).mul(between.mul(-0.55).add(1.1)).mul(float(1).div(column.mul(0.006).add(1))).mul(burst));
            // A coming storm glows from inside, around a place high up behind its towers;
            // its hollows are nearer to that light than what stands out.
            If(body.coming.greaterThan(0.5), () => {
                const high = altitude(p).sub(u.cloudStart).mul(squash()).div(unit).add(u.cloudStart).sub(3000);
                const from = vec3(p.x.sub(strike.x).div(unit).sub(u.front.x.mul(1500)), high.mul(0.8), p.z.sub(strike.z).div(unit).sub(u.front.z.mul(1500)));
                lit.addAssign(exp(length(from).div(-1300)).mul(1.3).mul(min(body.above.div(1500 * unit), 1).mul(0.65).add(0.35)).mul(between.mul(-0.55).add(1.1)).mul(burst));
            });
        });
        const bolt = u.lightningFlashColor.mul(lit);
        return mix(ambient, grey, max(u.cloudWeatherGrey.mul(0.6), body.gloom.mul(body.coming.mul(-0.25).add(0.55)))).add(sun.mul(between.mul(own.mul(against.mul(0.40).sub(0.24)).sub(0.32)).add(1)).mul(mist)).mul(fall)
            .mul(u.cloudRadiance).mul(u.cloudRadianceScale).mul(mix(float(1), u.coverOpen, u.cloudWeatherGrey)).add(bolt);
    };

    /**
     * Light on a tornado. It stands in the shade of its storm, so its light comes in level from the
     * bright sky beyond the storm's rim: pale on the side that faces it, dark on the other and
     * high up under the base. A low sun shines in below the cloud and lights its lower part.
     */
    const levelLight = (p, y, facing) => u.horizon.mul(facing.mul(facing).mul(0.36).add(0.075))
        .add(u.cloudLightColor.mul(u.cloudSunK).mul(smoothstep(-90, 90, f.sunlit.sub(y))).mul(facing).mul(0.075));
    /** What the funnel sends. `cloud` is the light of the cloud it grows from. */
    // (It passes into that light evenly: darker than both in between, it would show a seam below the cloud.)
    const funnelLight = (p, at, sun, cloud) => mix(levelLight(p, p.y.sub(f.foot.y), funnel.lee(p, at.y, at.w, f.glow)).add(u.cloudAmbGround.mul(0.18)).add(sun.mul(0.4))
        .mul(at.z.mul(0.44).add(0.74)), cloud, smoothstep(0.15, 0.93, at.y));
    const debrisLight = (p, sun, lumps) => {
        const y = p.y.sub(f.foot.y), facing = funnel.lee(p, y.div(f.height), f.dustRadius.mul(0.8), f.glow);
        return f.dustColor.mul(levelLight(p, y, facing.mul(0.75).add(0.25)).mul(1.35).add(u.cloudAmbGround.mul(0.35)).add(sun.mul(0.3))).mul(lumps.mul(-1.25).add(1.65));
    };

    /**
     * A stride that leaps over nothing of a funnel, for a ray that rises `climb` metres on every metre of its way. Where a pass draws
     * nothing of the funnel it holds no ray up: the sky's part begins below the cloud base, the ground's ends at it. (Rays past its
     * foot would creep by in strides of eleven metres and have none left for the clouds behind.)
     */
    const besideFunnel = (p, d, px, climb, part) => {
        const y = p.y.sub(f.foot.y), stride = funnel.stride(p, d, px);
        if (part === 'all') return stride;
        return max(stride, part === 'sky' ? f.height.sub(f.handover).sub(y).div(max(climb, 1e-3)) : y.sub(f.height).div(max(climb.negate(), 1e-3)));
    };

    /**
     * Walks a view ray from t0 to t1; `pixel` is the angle of one pixel.
     * part: 'sky' the clouds, with a funnel's upper part; 'ground' only the funnel
     * below the cloud base and its debris; 'all' everything, for captures.
     * Returns { radiance (premultiplied), transmittance, distance and gloom (both
     * weighted by opacity; gloom: how much of it belongs to a coming storm), taken: steps it took }.
     * start: where to begin, if it is known that nothing comes before (see clearWay).
     * care: 1, or how many times finer to walk than usual: not for pictures, but as the measure of what the usual walk misses.
     *
     * The way to the sun costs more than everything else, and a graphics card runs
     * neighbouring rays in step: while one of them looks up its light, all others wait.
     * So the walk only notes where it needs light and how much of the picture each of
     * these looks will light. The looks follow after it, all rays together.
     */
    const march = ({ dir, org, t0, t1, pixel: angle, steps, mu, flash = float(1), part = 'sky', start = null, care = 1 }) => {
        const clouds = part !== 'ground', land = part !== 'sky', pixel = float(angle).toVar();      // (above the loops: the walk and the looks after it both need it)
        const radiance = vec3(0).toVar(), through = float(1).toVar(), distance = float(0).toVar(), gloom = float(0).toVar(), dark = float(0).toVar();
        const t = float(start ?? t0).toVar(), before = t.toVar();
        const sBefore = float(-1).toVar(), extBefore = float(0).toVar(), run = float(0).toVar(), deeper = float(0).toVar(), tread = float(0).toVar();      // (tread: the stride it takes inside)
        // of the sample before: metres inside the part that holds water, its soft edge, extinction where it is full, and what a funnel adds
        const wetBefore = float(-1).toVar(), softBefore = float(1).toVar(), richBefore = float(0).toVar(), strangeBefore = float(0).toVar();
        const steep = float(1.25).toVar(), beyond = float(-1).toVar(), sBeyond = float(0).toVar(), tries = float(0).toVar(), sLast = float(0).toVar(), tLast = float(-1).toVar();
        const hurry = float(0).toVar();
        const taken = float(0).toVar();                     // steps so far
        const slant = float(1).div(abs(dir.y).max(0.125)).toVar();
        // free: metres that were surely clear around the last sample; leap: how far the ray went on from there
        const free = float(0).toVar(), leap = float(0).toVar();
        // One note per light look. where: distance, how far the lumps stand out, long folds, crease
        // between lumps; what: how widely it is spread along the ray (standard deviation in metres; negative: no sun), shares of funnel and
        // debris, metres inside the cloud; weight: how much opacity it lights. Every note may light an equal share of the picture and
        // lies in the middle of what it lights; a stretch of cloud that reaches from one share into the next is
        // parted between two. So nothing jumps from one ray to the next, and a ray through one cloud never needs more
        // notes than these. (One through many shreds may: it looks up what it has and walks on.)
        const notes = Array.from({ length: clouds ? NOTES : 0 }, () => ({ where: vec4(0).toVar(), what: vec4(0).toVar(), weight: float(0).toVar() }));
        const noted = float(0).toVar(), full = float(0).toVar();
        const portion = float(1 / NOTES).toVar();           // the share of a note
        const calm = float(0).toVar();                      // 1 where so much of a deck lies above that its light is even (as in depthToLight)
        const room = float(0).toVar(), held = float(0).toVar();     // how much more the latest note may light (less than nothing: it took more than its share), and how much it does
        // the latest note: where it stands (m along the ray), the densest it has met, and how many metres of hardly anything lie behind that
        const post = float(0).toVar(), densest = float(0).toVar(), hollow = float(0).toVar(), until = float(0).toVar();     // (until: where the last stretch of cloud ended)
        const whereBefore = vec4(0).toVar(), whatBefore = vec4(0).toVar();      // both for the sample before
        const source = vec3(0).toVar(), earlier = vec3(0).toVar();              // (below the clouds: the light at this sample and at the one before)
        /** the latest note */
        const latest = (change) => notes.forEach((note, k) => If(noted.equal(k + 1), () => { change(note); }));
        const begin = (where, what, gain) => {
            noted.addAssign(1);
            // (what the note before took too much is missing here, or every note after it would stand farther back, and a line show where that begins)
            room.assign(portion.sub(gain).add(min(room, 0)));
            held.assign(gain);
            post.assign(where.x);
            densest.assign(0); hollow.assign(0);
            latest((note) => { note.weight.assign(gain); note.where.assign(where); note.what.assign(what); });
        };
        /** How much of a stretch the latest note can take, 0..1: what it has room for, and nothing from beyond a hollow. There the sun may shine
         *  ten times as bright as in the cloud on both sides of it, and a note for both would stand in the hollow.
         *  (A stretch may hold more than a whole share. An empty note takes all of it, and the fuller it is, the less: cut off where the
         *  note is full, one ray would light it by one look and its neighbour, with a crumb in its note already, by two, and a line show.) */
        const settled = () => smoothstep(CRUMB * 2, CRUMB * 6, held);
        const fitting = (gain) => clamp(room.div(min(gain, portion).max(1e-9)), 0, 1).mul(smoothstep(1, 3, hollow).mul(settled()).oneMinus());
        /** ... and if it cannot take enough and none is left: this same step again after the looks */
        const outOfNotes = (gain) => { If(noted.greaterThan(NOTES - 0.5).and(gain.mul(fitting(gain).oneMinus()).greaterThan(0.05)), () => { full.assign(1); Break(); }); };
        /** Light for a stretch from the sample before to `where`, `what`. `gain`: how much of the picture it covers, `middle`: where in it that lies, 0..1. */
        const light = (gain, middle, where, what) => If(gain.greaterThan(1e-5), () => {
            // (a stretch of even matter is as wide as 0.29 of its length)
            const wide = max(where.x.sub(whereBefore.x).mul(0.29), abs(what.x)).toVar();
            const at = (k) => [mix(whereBefore, where, k).toVar(), vec4(wide.mul(T.step(0, what.x).mul(2).sub(1)), mix(whatBefore.yzw, what.yzw, k)).toVar()];
            const fits = fitting(gain).toVar(), half = min(middle, middle.oneMinus()).toVar();
            // (a crumb is not worth a note: it shines in the light of the latest one and leaves it where it is)
            const crumb = smoothstep(CRUMB * 0.5, CRUMB * 1.5, gain.mul(fits.oneMinus())).oneMinus();
            const share = noted.greaterThan(NOTES - 0.5).select(float(1), noted.greaterThan(0).select(mix(fits, float(1), crumb), float(0))).toVar();
            If(share.greaterThan(0), () => {
                const [w, h] = at(middle.sub(half.mul(fits.oneMinus())));
                // (one that holds hardly anything yet leaps over a hollow and does not glide there; then the hollow lies behind it and is forgotten)
                const leaps = smoothstep(0.5, 1.5, hollow).mul(settled().oneMinus()).toVar();
                const to = gain.mul(fits).div(held.mul(leaps.oneMinus()).add(gain.mul(fits)).max(1e-9)).toVar();
                hollow.mulAssign(leaps.oneMinus()); densest.mulAssign(leaps.oneMinus());
                const way = w.x.sub(post).toVar(), apart = to.mul(to.oneMinus()).mul(way).mul(way).toVar();
                post.assign(mix(post, w.x, to));
                room.subAssign(gain.mul(share)); held.addAssign(gain.mul(share));
                latest((note) => {
                    note.weight.addAssign(gain.mul(share));
                    note.where.assign(mix(note.where, w, to)); note.what.assign(vec4(T.sqrt(mix(note.what.x.mul(note.what.x), h.x.mul(h.x), to).add(apart)).mul(T.step(0, h.x).mul(2).sub(1)), mix(note.what.yzw, h.yzw, to)));
                });
            });
            If(share.lessThan(1), () => { begin(...at(middle.add(half.mul(fits))), gain.mul(share.oneMinus())); });
        });
        /** Where in a stretch (0..1) the light comes from that is seen of it, if its matter lies around `middle`: the denser it is, the more its
         *  far part hides behind its near part. (1/d - 1/(e^d - 1) of the way for even matter of depth d.) */
        const seenAt = (middle, depth) => middle.sub(min(middle, middle.oneMinus()).mul(float(1).div(depth.mul(depth.mul(0.0305).add(1 / 6)).add(1)).oneMinus())).toVar();
        /** adds a stretch of cloud and returns how much of the picture it covers */
        const add = (mean, span, at) => {
            const left = exp(mean.mul(span).negate()).toVar(), gain = through.mul(left.oneMinus()).toVar();
            distance.addAssign(gain.mul(at));
            gloom.addAssign(gain.mul(dark));
            through.mulAssign(left);
            return gain;
        };
        const walk = () => {
            If(t.greaterThanEqual(t1).or(through.lessThan(0.005)), () => { Break(); });
            If(taken.greaterThanEqual(steps), () => { Break(); });
            const p = org.add(dir.mul(t)).toVar(), px = max(t.mul(pixel), hurry.mul(0.30)).toVar();
            // What is much finer than a stride would be hit by one ray and missed by the next, and draw bands: it fades to its mean.
            const grain = max(px, tread.mul(0.50)).toVar();
            const rate = float(1).toVar();
            const grade = float(1).toVar();
            const s = float(-1e4).toVar(), ext = float(0).toVar(), crease = float(0.5).toVar(), slack = float(0).toVar(), close = float(0).toVar(), cut = float(0).toVar(), stands = float(0).toVar(), waves = float(0).toVar(), tatters = float(0).toVar();
            const wet = float(-1e4).toVar(), soft = float(1).toVar(), rich = float(0).toVar();
            // A closed deck is soft for tens of metres below its base. A ray that rises into it may stride by a good part of that: a fold it
            // leaps over hardly holds water, and through a soft edge the sum is exact however far apart the samples lie. (dare: those metres.
            // None along the horizon, where the deck's far rims are thin, none in heaps, in a coming storm and in rags, and none in the
            // storm of a tornado, whose light comes in from the side and changes on every hundred metres.)
            const bold = float(0).toVar(), dare = float(0).toVar();
            const body = clouds ? dome(p) : null;
            if (clouds) {
                slack.assign(reachOf(body));
                if (care === 1) bold.assign(smoothstep(0.05, 0.12, dir.y).mul(max(body.cells, body.coming).oneMinus()).mul(max(f.storm.w, f.wall).clamp(0, 1).oneMinus()));
                s.assign(body.s);
                wet.assign(s);
                close.assign(T.step(0, s.add(slack)));
                If(close.greaterThan(0.5), () => {
                    const it = surface(known(body), grain, true, null, slant);
                    s.assign(it.s);
                    crease.assign(it.crease);
                    stands.assign(it.push);
                    waves.assign(it.waves);
                    tatters.assign(it.torn);
                    wet.assign(s.add(it.lace));
                    soft.assign(softness(body, grain, it.torn));
                    bold.mulAssign(it.torn.mul(6).min(1).oneMinus());       // (where a deck begins to tear, its edges are as thin as any)
                    dare.assign(soft.mul(bold));
                    rich.assign(richness(p, body, it.torn));
                    grade.assign(haste(body));
                    // (never quite nothing: a shape without density would hold the ray up)
                    If(s.greaterThan(0), () => { ext.assign(max(filled(wet.div(soft)).mul(rich), heaped(body).mul(2e-5))); });
                    // A ray that skims the clouds until its steps run out ends in them;
                    // the bright sky behind would shine through as a dot. (One that is still
                    // well away from them, or where a ring's clouds thin out, does not. How far that
                    // is counts in real pixels: `px` has been stretched for a ray in a hurry.)
                    const brink = max(t.mul(pixel).mul(8), 30 * unit).toVar();
                    If(taken.greaterThan(steps - 1.5).and(s.greaterThan(brink.negate())), () => {
                        before.assign(min(before, t.sub(1)));
                        // (evenly: what lies at the brink is seen through, what touches the cloud is closed)
                        const closed = smoothstep(-1, -0.2, s.div(brink)).mul(containment(p).pow(2));
                        ext.assign(max(ext, T.log(closed.mul(-0.999).add(1)).mul(-2).div(t.sub(before))));
                        s.assign(max(s, 1));
                        cut.assign(1);
                        tries.assign(100);
                    });
                });
                // how steep the field really is here decides how far it can be trusted
                If(tLast.greaterThanEqual(0).and(t.greaterThan(tLast.add(0.5))), () => {
                    rate.assign(s.sub(sLast).div(t.sub(tLast)));
                    // (The low one only near the deck: from hundreds of metres below it a ray would leap over a whole hanging fold and come out in the hollow behind.)
                    steep.assign(max(max(steep.mul(0.75), min(abs(rate).mul(1.35), 5)), mix(float(1.25), float(0.6), bold.mul(smoothstep(-200 * unit, -80 * unit, s)))));
                });
                sLast.assign(s);
                tLast.assign(t);
            }
            const tube = float(0).toVar(), debris = float(0).toVar(), limit = float(1e6).toVar();
            const at = vec4(0, 0, 0.5, 1).toVar(), lumps = float(0.5).toVar();
            If(twisting().and(p.y.lessThan(f.foot.y.add(f.height.mul(1.7)))), () => {
                const d = funnel.distance(p).toVar(), y = p.y.sub(f.foot.y).toVar();
                const share = clouds && land ? float(1) : clouds ? funnel.shape.share(y) : funnel.shape.share(y).oneMinus();
                If(d.lessThan(funnel.shape.radius(y.div(f.height)).mul(0.95).add(24)).and(share.greaterThan(0.001)), () => {
                    at.assign(funnel.body(p, px));
                    tube.assign(funnel.extinction(at, px).mul(share));
                });
                if (land) If(f.dust.greaterThan(0.001).and(funnel.overLand(p).lessThan(f.dustHeight.mul(2.7))), () => {
                    const it = funnel.debris(p, px).toVar();
                    debris.assign(it.x);
                    lumps.assign(it.y);
                });
                limit.assign(besideFunnel(p, d, px, dir.y, part));
            });
            const strange = tube.add(debris).toVar(), whole = ext.add(strange).toVar(), fine = clamp(px.mul(1.8), 5 * unit, 90).toVar(), next = float(0).toVar();
            If(whole.greaterThan(1e-6), () => {
                // A stride went over the surface. If it was long, close in on it from both sides. The surface lies on the
                // line between a sample before it and one behind it, and from there on the cloud is summed up.
                const seek = sBefore.lessThanEqual(0).and(tries.lessThan(50)).and(tube.add(debris).lessThan(1e-6)).toVar();
                const entry = mix(before, t, clamp(sBefore.negate().div(s.sub(sBefore).max(1e-5)), 0, 1)).toVar();
                If(seek.and(leap.greaterThan(free.add(s.div(steep)).add(fine))), () => {
                    // something may stand in between: from the last sample again, no further than is safe
                    next.assign(before.add(max(free, fine)));
                    leap.assign(0);
                }).ElseIf(seek.and(t.sub(entry).greaterThan(fine.mul(NEAR))).and(tries.lessThan(6)), () => {
                    leap.assign(0);
                    beyond.assign(t);
                    sBeyond.assign(s);
                    tries.addAssign(1);
                    next.assign(mix(before, t, clamp(entry.sub(before).div(t.sub(before)), 0.2, 0.8)));
                }).Else(() => {
                    If(seek, () => { before.assign(entry); wetBefore.assign(wet.sub(s)); });
                    const span = min(max(t.sub(before), 0), max(limit.mul(1.25), fine)).toVar(), deck = clouds ? max(heaped(body), body.coming).oneMinus().toVar() : null;
                    if (clouds) {
                        // (a funnel below the cloud is no crease of it: it would come out dark up here and light in the pass below)
                        const fold = strange.greaterThan(1e-6).select(mix(float(0.5), crease, smoothstep(0, 12 * unit, s)), crease);
                        const where = vec4(t, stands, waves, fold).toVar(), what = vec4(max(px.sub(t.mul(pixel)).mul(1 / SPREAD), 0.01).mul(cut.mul(T.step(heaped(body), float(0.5))).mul(-2).add(1)), tube.div(whole), debris.div(whole), s).toVar();
                        If(run.equal(0), () => {
                            softBefore.assign(soft); richBefore.assign(rich);
                            whereBefore.assign(vec4(before, where.yzw)); whatBefore.assign(vec4(what.xyz, 0));
                        });
                        const part = between(wetBefore, wet, softBefore.add(soft).mul(0.5)).toVar(), water = mix(richBefore, rich, part.y).toVar(), cloud = part.x.mul(water).toVar();
                        // (what closes a ray whose steps run out counts as it is)
                        const other = cut.greaterThan(0.5).select(ext.mul(0.5), strangeBefore.add(strange).mul(0.5)).toVar(), mean = max(cloud.add(other), 1e-6).toVar();
                        const middle = seenAt(cloud.mul(part.y).mul(rich).div(water.max(1e-9)).add(cut.greaterThan(0.5).select(other, strange.mul(0.5))).div(mean).clamp(0, 1).toVar(), mean.mul(span));
                        // Less than half as dense as before is a hollow, clear air is one altogether. (Counted in strides; in a closed deck the light changes slowly.)
                        const sparse = clamp(mean.div(densest.mul(0.5).max(1e-6)), 0, 1).oneMinus().mul(span).add(max(before.sub(until), 0).mul(run.equal(0).select(1, 0))).div(max(fine, 12 * unit).mul(deck.mul(3).add(1))).toVar();
                        calm.assign(smoothstep(EVEN[0], EVEN[1], max(body.inside.sub(max(body.up, 0)), 0).add(body.bulk).div(max(u.cloudLightDir.y, 0.06)).mul(u.finalMul).mul(density()).mul(0.92)).mul(deck));
                        portion.assign(mix(float(1 / NOTES), calm.mul(1 - DECK_SHARE).add(DECK_SHARE), deck));
                        // (a look that began under thick cloud ends where the deck grows thin: there, most of all at the rim of a gap, the light changes fast)
                        room.assign(min(room, portion.sub(held)));
                        hollow.addAssign(noted.greaterThan(0).select(sparse, float(0)));
                        outOfNotes(through.mul(exp(mean.mul(span).negate()).oneMinus()).toVar());
                        beyond.assign(-1);
                        tries.assign(0);
                        leap.assign(0);
                        dark.assign(max(body.gloom, body.coming.mul(0.82)));
                        light(add(mean, span, before.add(span.mul(middle))), middle, where, what);
                        densest.assign(max(densest, mean)); until.assign(t);
                        whereBefore.assign(where); whatBefore.assign(what);
                        wetBefore.assign(wet); softBefore.assign(soft); richBefore.assign(rich); strangeBefore.assign(strange);
                    } else {
                        beyond.assign(-1);
                        tries.assign(0);
                        leap.assign(0);
                        // A tornado's foot stands in the shade of the deck above it, and no
                        // walk is needed to know how deep that is.
                        const fold = mix(float(0.5), crease, smoothstep(0, 12 * unit, s));
                        const here = known(dome(p)), deck = max(here.inside, 0).add(here.bulk).div(max(u.cloudLightDir.y, 0.06)).mul(u.finalMul).mul(density()).mul(0.92);
                        const sun = u.cloudLightColor.mul(scattered(deck, mu)).mul(u.cloudSunK).toVar(), lit = lightAt(p, here, fold, sun, flash).toVar();
                        source.assign(funnelLight(p, at, sun, lit).mul(tube).add(debrisLight(p, sun, lumps).mul(debris)).div(whole));
                        // Between two samples shines the matter at both of them.
                        radiance.addAssign(mix(earlier, source, whole.div(extBefore.add(whole))).mul(add(extBefore.add(whole).mul(0.5), span, t)));
                        earlier.assign(source);
                    }
                    run.addAssign(1);
                    // Strides grow the deeper a ray is in a cloud. Around a torn one lies a wide rim with hardly any water, and
                    // shreds a few steps thick follow. Long strides would leap over those, one ray meet a shred and its
                    // neighbour miss it, and the edge look cut out: there they hardly grow.
                    deeper.addAssign(smoothstep(0.1, 0.4, tatters).mul(-0.8).add(1));
                    // (A deck is even inside: twice as long. And close under the skin of a heap they are short again: from a thin rim
                    // the ray may just be coming into the next bulge.)
                    tread.assign(fine.mul(deeper.mul(deeper.mul(0.12).add(0.26)).add(1)));
                    if (clouds) tread.assign(max(min(tread.mul(deck.add(1)), fine.mul(1.5).add(max(s, 0).mul(1.2)).add(heaped(body).oneMinus().mul(1e4))), dare.mul(0.7)));
                    tread.assign(min(tread, limit));
                    next.assign(t.add(tread));
                    // What is still to come lies in the same dark inside: it counts as cloud, and lies where one more step would have
                    // found it. (Counted at the step before, it would shine brighter or darker than for the ray beside this one, which takes that step.)
                    If(through.lessThan(calm.mul(0.038).add(0.012)).and(s.greaterThan(fine.mul(3))), () => {
                        const rest = add(float(1e3), float(1), t);
                        if (clouds) {
                            const ahead = rate.lessThan(0).select(min(tread, s.div(rate.negate().max(1e-3))), tread).toVar();      // (no farther than to where the cloud ends)
                            light(rest, seenAt(float(0.5), ext.mul(ahead)), vec4(t.add(ahead), whereBefore.yzw).toVar(), vec4(whatBefore.xyz, max(s.add(rate.mul(ahead)), 0)).toVar());
                        } else radiance.addAssign(source.mul(rest));
                        through.assign(0);
                    });
                    before.assign(t);
                    sBefore.assign(max(s, 1e-3));
                    extBefore.assign(whole);
                });
            }).Else(() => {
                If(extBefore.greaterThan(0), () => {
                    const exit = mix(before, t, clamp(sBefore.div(sBefore.sub(s).max(1e-5)), 0, 1));
                    if (!clouds) radiance.addAssign(source.mul(add(extBefore.mul(0.5), min(max(exit.sub(before), 0), max(limit, fine)), before)));
                    else {
                        // The last stretch, to where the cloud ends between the two samples.
                        const span = min(max(t.sub(before), 0), max(limit.mul(1.25), fine)).max(1e-3).toVar(), part = between(wetBefore, wet, softBefore).toVar();
                        const mean = part.x.mul(richBefore).add(strangeBefore.mul(0.5).mul(clamp(exit.sub(before).div(span), 0, 1))).toVar();
                        const middle = seenAt(part.y, mean.mul(span));
                        until.assign(min(exit, t));
                        light(add(mean, span, before.add(span.mul(middle))), middle, vec4(t, mix(whereBefore.yzw, vec3(stands, waves, crease), close)).toVar(), vec4(whatBefore.xyz, max(s, sBefore.negate())).toVar());
                    }
                });
                run.assign(0);
                deeper.assign(0);
                tread.assign(0);
                // With its lumps known, s itself is the way that is free; without them,
                // lumps may begin `slack` metres sooner. (They hardly ever reach that far: a
                // third of it is safe, and keeps a ray that skims past from creeping.)
                // (Never less than nothing: in the shreds of a torn cloud a ray may stand inside the shape where no cloud is
                // left. Sent back from there it would come again, until its steps run out.)
                // Where dry air has eaten deep into a deck, the shape is near and the water far: there the water counts. It comes back
                // by no more than 3.4 m on a metre of the way.
                const dry = () => wet.negate().div(3.4).mul(tatters).mul(heaped(body).oneMinus());
                const go = max(clouds ? close.greaterThan(0.5).select(max(s.negate().div(steep.mul(grade)), dry()), s.negate().sub(slack).mul(0.8).add(slack.mul(0.3))) : limit, 0).toVar();
                if (care > 1) go.divAssign(care);
                If(leap.greaterThan(free.add(go).add(fine).add(dare.mul(0.7))), () => {
                    // The last stride was longer than what is clear at both of its ends: go
                    // back and take only what is safe.
                    next.assign(before.add(max(free, fine)));
                    leap.assign(0);
                }).Else(() => {
                    // Clear here and clear there: where the two stretches meet, a stride may be
                    // as long as both. How long that will be follows from how s changes on the way.
                    const pace = clamp(rate.div(clouds ? close.greaterThan(0.5).select(steep.mul(grade), float(1.25)) : float(1.25)), -0.5, 1);
                    const far = go.mul(pace.oneMinus().div(pace.add(1)).mul(0.9).add(1)).toVar();
                    // What stands out of a deck by a pixel is longer than four of them on a ray that
                    // grazes it. A storm's wall has fringes: there it must be half of that. Heaps and rags have them
                    // everywhere, as thin as they are wide: no more than a pixel, or one ray meets them and the next does not.
                    const fringed = clouds ? max(heaped(body), tatters) : float(0);
                    const least = max(clamp(px.mul(max(u.cellK, tatters).mul(-2).add(4).sub(fringed)), fringed.mul(-2).add(4).mul(unit), 120), dare.mul(0.6)).toVar();
                    // (In the storm of a tornado the ragged rims of the deck stand before a bright sky, and what a ray strides over shows there as a crumb: no more than a pixel.)
                    if (clouds) least.assign(mix(least, min(least, max(px, unit)), max(f.storm.w, f.wall).clamp(0, 1)));
                    if (care > 1) least.assign(clamp(px.mul(2 / care), unit, 120));
                    // Hurry only when the steps run out: hurrying earlier jumps over thin edges. The strides that are left grow with the
                    // distance, so that each is as long in the picture as the next. (All of one length, they would leap over whole clouds close by.)
                    If(taken.greaterThan(steps * 0.45), () => { hurry.assign(t.mul(T.log(t1.div(t.max(1)).max(1))).div(float(steps).sub(taken).max(1)).mul(smoothstep(float(steps).mul(0.45), float(steps).mul(0.90), taken))); });
                    leap.assign(far.greaterThan(max(hurry, least)).select(min(far, limit), float(0)));
                    free.assign(max(go, 0));
                    next.assign(t.add(min(max(max(far, hurry), least), limit)));
                    // A stride that is longer than what is surely clear must not leave the layer
                    // unseen: look once more at its end.
                    next.assign(min(next, max(t.add(max(go, least)), t1.sub(1))));
                    before.assign(t);
                    sBefore.assign(min(s, -1e-4));
                    extBefore.assign(0);
                    if (clouds) { wetBefore.assign(wet); strangeBefore.assign(0); }
                    // Closing in from outside: halve the gap. Once it is small, the surface lies on
                    // the line between its two ends, and the ray goes on just behind it.
                    If(beyond.greaterThan(t), () => {
                        leap.assign(0);
                        If(beyond.sub(t).greaterThan(fine.mul(0.5)).and(s.lessThan(u.edge.mul(-0.04 * unit))), () => { next.assign(min(next, mix(t, beyond, 0.5))); }).Else(() => {
                            before.assign(mix(t, beyond, sBefore.negate().div(sBeyond.sub(sBefore).max(1e-5))));
                            if (clouds) wetBefore.assign(wet.sub(s));
                            next.assign(before.add(fine.mul(0.6)));
                            beyond.assign(-1);
                            tries.assign(100);
                        });
                    }).Else(() => { tries.assign(0); });
                });
            });
            t.assign(next);
            taken.addAssign(1);
        };
        if (!clouds) Loop({ start: 0, end: steps, type: 'int' }, walk);
        else Loop({ start: 0, end: steps, type: 'int' }, () => {
            full.assign(0);
            Loop({ start: 0, end: steps, type: 'int' }, walk);
            Loop({ start: 0, end: NOTES, type: 'int' }, ({ i }) => {
                const k = float(i).toVar();
                If(k.greaterThanEqual(noted), () => { Break(); });
                const where = vec4(0).toVar(), what = vec4(0).toVar(), weight = float(0).toVar();
                notes.forEach((note, n) => { If(k.equal(n), () => { where.assign(note.where); what.assign(note.what); weight.assign(note.weight); }); });
                const p = org.add(dir.mul(where.x)).toVar(), body = known(dome(p)), px = where.x.mul(pixel).toVar();
                const sun = sunOn(p, what.w, body, where.y, where.z, mu, px, max(px, abs(what.x).mul(SPREAD))).mul(T.step(0, what.x)).toVar();
                If(body.coming.greaterThan(0.5), () => { sun.mulAssign(facing(p, body, what.w, px, smoothstep(0.018, 0.060, sun.g.div(max(u.cloudLightColor.y, 1e-4)))).mul(0.52).add(0.48)); });
                const lit = lightAt(p, body, where.w, sun, flash, backlit(mu)).toVar();
                const strange = what.y.add(what.z).toVar();
                If(strange.greaterThan(1e-6), () => {
                    const mixed = lit.mul(strange.oneMinus()).add(funnelLight(p, funnel.body(p, px), sun, lit).mul(what.y)).toVar();
                    if (land) If(what.z.greaterThan(0), () => { mixed.addAssign(debrisLight(p, sun, funnel.debris(p, px).y).mul(what.z)); });
                    lit.assign(mixed);
                });
                radiance.addAssign(lit.mul(weight));
            });
            If(full.lessThan(0.5), () => { Break(); });
            noted.assign(0);
            room.assign(0);
        });
        return { radiance, transmittance: through, distance, gloom, taken };
    };

    /**
     * How far a whole bundle of rays of the sky runs through clear air. `spread`: half its angle,
     * `pixel`: the angle of one of its rays. A small picture of this is drawn first, a
     * texel for a block of pixels, and every ray of the block starts from there.
     */
    const clearWay = ({ dir, org, t0, t1, spread, pixel, steps }) => {
        const t = float(t0).toVar();
        Loop({ start: 0, end: steps, type: 'int' }, () => {
            If(t.greaterThanEqual(t1), () => { Break(); });
            const p = org.add(dir.mul(t)).toVar(), wide = t.mul(spread).toVar(), body = dome(p), slack = reachOf(body).toVar(), room = float(0).toVar();
            If(body.s.add(slack).greaterThan(0), () => {
                // s falls by no more than 1.5 for every metre sideways or onward (2.1 in a deck), faster at some places
                room.assign(surface(known(body), max(t.mul(pixel), 1), true).s.negate().div(haste(body).mul(body.cells.mul(-0.6).add(2.1))).sub(wide));
            }).Else(() => { room.assign(body.s.negate().sub(slack).mul(0.8).add(slack.mul(0.3)).sub(wide.mul(1.2))); });
            If(twisting().and(p.y.lessThan(f.foot.y.add(f.height.mul(1.7)))), () => { room.assign(min(room, besideFunnel(p, funnel.distance(p), t.mul(pixel), dir.y.add(spread), 'sky').sub(wide.mul(1.2)))); });
            // where the bundle comes close to a cloud its rays go on by themselves
            If(room.lessThan(wide.mul(0.5).add(2 * unit)), () => { Break(); });
            t.addAssign(room);
        });
        return t;
    };

    /** Optical depth of the clouds along a straight line (their shadows on the ground). */
    const column = (origin, direction, enter, span, samples, pixel) => {
        const depth = float(0).toVar(), t = enter.toVar(), end = enter.add(span), stride = clamp(span.div(samples), 14 * unit, 60 * unit);
        Loop({ start: 0, end: samples, type: 'int' }, ({ i }) => {
            If(t.greaterThanEqual(end).or(depth.greaterThan(9)), () => { Break(); });
            // Under a deck a low sun's line runs along the hollows of its base for kilometres: the
            // samples are spread over what is left. (Separate clouds would slip through between them.)
            const left = end.sub(t).div(float(samples).sub(float(i)).max(1)).toVar(), go = max(stride, left.mul(u.cellK.oneMinus())).toVar();
            const q = origin.add(direction.mul(t.add(go.mul(0.5)))).toVar(), body = dome(q), slack = reachOf(body).toVar();
            If(body.s.add(slack).greaterThan(0), () => {
                const it = surface(known(body), pixel, false), s = it.s.add(it.lace).toVar();
                If(s.greaterThan(0), () => { depth.addAssign(filled(s.div(softness(body, pixel, it.torn))).mul(richness(q, body, it.torn)).mul(go)); });
            }).Else(() => {
                go.assign(max(max(body.s.negate().sub(slack).mul(0.8).add(slack.mul(0.3)), left), stride));
            });
            t.addAssign(go);
        });
        return depth;
    };

    /** The same from the plain body alone: one look, for light shafts and rain. */
    const roughDepth = (q, slant) => known(dome(q)).above.mul(u.finalMul).mul(density()).mul(0.6).mul(slant).mul(containment(q));

    /**
     * Does rain fall here? 0..1. Showers hang under the large cumulus, decks rain all
     * over. `blur`: the length of the step that asks; no edge is sharper than that.
     */
    const rainUnder = (xz, blur) => {
        const falls = float(1).toVar();
        If(u.cellK.greaterThan(0.02), () => {
            const uv = mapUV(drifted(vec3(xz.x, 0, xz.y)), float(0)).toVar(), region = regionOf(weatherMap.sample(uv).level(0).b);
            const cell = cellMap.sample(uv.mul(u.cellScale).div(unit).add(u.cellShift)).level(0).toVar();
            const wide = blur.div(2600).min(0.35), from = cell.a.sub(smoothstep(0, 0.8, region).oneMinus());
            // two of three large clouds have a shower under them
            falls.assign(mix(float(1), smoothstep(float(0.34).sub(wide), float(0.70).add(wide), from).mul(smoothstep(0.30, 0.36, cell.b)), u.cellK));
        });
        return falls;
    };
    /**
     * Rain of the storm that carries a tornado, per metre: one core beyond the funnel and to
     * one side of it, across from the clear slot. Below the rest of its base the air is dry.
     */
    const rainCore = (xz) => {
        const from = xz.sub(f.core).div(unit), across = drift3(xz.x.div(5200 * unit), float(0.21), xz.y.div(5200 * unit));
        return smoothstep(-700, 700, float(1300).sub(length(from)).add(across.mul(1500))).mul(f.storm.w).mul(5.5e-4 / unit);
    };
    /** Sunlight that reaches a point below the clouds, 0..1: soft, for rain. `up`: metres along the light to the middle of the clouds. */
    const lightBelow = (p, up) => {
        const under = p.add(u.cloudLightDir.mul(up)), uv = mapUV(drifted(vec3(under.x, 0, under.z)), float(0)).toVar();
        const region = regionOf(weatherMap.sample(uv).level(0).b);
        const core = cellMap.sample(uv.mul(u.cellScale).div(unit).add(u.cellShift)).level(0).a.sub(smoothstep(0, 0.8, region).oneMinus());
        return mix(float(0.04), smoothstep(0.05, 0.65, core).oneMinus().mul(0.95).add(0.05), u.cellK);
    };
    /** light a falling drop sends on: nearly all of it straight ahead */
    const dropPhase = (mu) => lobe(0.85, mu).mul(0.92).add(lobe(-0.10, mu).mul(0.08));

    return { dome, known, surface, march, clearWay, column, dropPhase, roughDepth, rainUnder, rainCore, lightBelow, drift: drift3, scattered, lineAhead, funnel, shapes, region: REGION, extinctionScale: EXTINCTION };
}
