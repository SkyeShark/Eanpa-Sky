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
// the crossing solved between two samples, short strides behind it. The picture
// is a continuous function of the view direction, so there is no noise to hide
// and nothing is blended between frames.
//
// LIGHT. The walk toward the sun adds up all the cloud on the way. Light that was
// scattered once or a few times keeps a direction and dies out fast; light that
// was scattered often thins out slowly, which is what makes a storm's underside
// dark grey and not black. Sky from above and land from below fill the rest.
//
// A TORNADO is part of the same walk (funnel.js): above the cloud base it is
// drawn with the clouds, below it by a pass in front of the land.
import { cloudShapeTextures } from './cloud_shapes.js';
import { makeFunnel, makeFunnelUniforms } from './funnel.js';

const LUMP_TILE = 1400, FINE_TILE = 210;        // metres per repeat
const LUMPS = [350, 155, 74], FINE = [42, 19, 9];
const EXTINCTION = 0.25;                        // finalMul 0.24 = 0.06 per metre, a real cumulus
const FOUR_PI = Math.PI * 4;
const ENOUGH = 110;                             // optical depth at which hardly any sun is left
const DRAWN = 620;                              // depth of the cumulus layer the bodies were made for

export function makeCloudVolume(T, {
    u, weatherMap, altitude, thickness, shear, containment, soften = 0,
    unit = 1,       // size of the clouds against those of the Earth: a low, thin deck needs small ones
}) {
    const { vec2, vec3, vec4, float, If, Loop, Break, clamp, smoothstep, mix, min, max, abs, exp, dot, pow, length, sin, sqrt } = T;
    const shapes = cloudShapeTextures(T);
    const cellMap = T.texture(shapes.cells), bodyMap = T.texture3D(shapes.bodies), lumpMap = T.texture3D(shapes.billows), fineMap = T.texture3D(shapes.detail);
    const funnel = makeFunnel(T, { f: makeFunnelUniforms(T), billows: lumpMap, detail: fineMap }), f = funnel.uniforms;
    const lumpsAt = (at) => lumpMap.sample(at).level(0);
    const drift3 = (x, y, z) => lumpsAt(vec3(x, y, z)).a.sub(0.5);

    // Weather-map coordinates. weatherAt() on the CPU and the rain gate use the same.
    const mapUV = (p, lean) => vec2(p.z.add(lean), p.x).mul(-0.00005).mul(u.wScale);
    const drifted = (pIn) => pIn.mul(u.stretch).sub(vec3(u.cloudDisplacement.x, 0, u.cloudDisplacement.z));
    // The ring's deck is thinner than its numbers say. Heights shrink by `squash`, and
    // the cloud is denser by as much, so it is as dark as the same weather on Earth.
    // (Written as functions: a shared node would be computed in the first branch that
    // needs it and read as zero in all others. See qa/shader-assignments.mjs.)
    const thin = thickness !== u.cloudHeight;
    const squash = () => thin ? thickness.div(u.cloudHeight) : float(1);
    const density = () => thin ? float(EXTINCTION).div(squash()) : float(EXTINCTION);
    const stormy = () => u.front.w.greaterThan(0.001), turning = () => f.wall.greaterThan(0.001), twisting = () => f.strength.greaterThan(0.001);

    /**
     * The storm line: metres from a point to it, along the way it moves.
     * front: x and z the way it moves, y where the line is along that, w strength
     */
    const lineAhead = (p) => {
        const across = p.x.mul(u.front.z).sub(p.z.mul(u.front.x));
        const bent = sin(across.div(5400)).mul(420).add(sin(across.div(2300).add(1.7)).mul(190)).add(sin(across.div(11900).add(4.1)).mul(560));
        return p.x.mul(u.front.x).add(p.z.mul(u.front.z)).sub(u.front.y).add(bent);
    };

    // Cumulus are stored for one size; `tall` and `size` say how much bigger these are.
    const tall = () => thickness.div(DRAWN), size = () => min(tall(), float(unit).div(u.wScale.mul(u.cellScale)));
    /** place in the cumulus maps; the clouds lean a little with the wind aloft */
    const cellAt = (uv, up) => uv.add(vec2(u.skyWind.z, u.skyWind.x).mul(max(up, 0)).mul(0.012 * 0.00005).mul(u.wScale)).mul(u.cellScale).div(unit).add(vec2(0.37, 0.11));
    /** metres inside the nearest cumulus, `shrink` metres smaller all around */
    const heap = (uv, up, shrink) => {
        const { ceiling, range, beyond } = shapes.cumulus, stored = bodyMap.sample(vec3(cellAt(uv, up), up.div(tall().mul(ceiling)))).level(0).r.toVar();
        const metres = stored.lessThan(0.25).select(stored.mul(4 * (beyond - range)).sub(beyond), stored.sub(0.625).mul(range / 0.375));
        return min(metres.sub(shrink).mul(size()), tall().mul(ceiling).sub(up));
    };

    /**
     * The storm: a ceiling that comes down from a thin, high anvil far ahead of its
     * line to a smooth shelf at the line itself, dark and ragged behind it.
     * Returns s and the heights that go with it, for `dome` to merge.
     */
    const storm = (pIn, h, aheadReal, macro) => {
        // in the metres of the Earth's storm
        const alt = u.cloudStart.add(h.div(unit)).toVar(), ahead = aheadReal.div(unit).toVar();
        const across = pIn.x.mul(u.front.z).sub(pIn.z.mul(u.front.x)).div(unit).toVar();
        const wide = lumpsAt(vec3(across.div(21000), float(0.37), ahead.div(26000))).a.sub(0.5).toVar();
        const far = clamp(ahead.div(14000), 0, 1.6).toVar();
        // ceiling: low behind the line, rising steeply at it, then ever flatter
        const low = u.frontBase.add(macro.g.sub(0.5).mul(150)).toVar();
        const ceiling = low.add(pow(far.max(1e-5), 0.62).mul(u.frontTop.mul(0.72))).add(wide.mul(1500).mul(smoothstep(0, 0.35, far))).toVar();
        const top = u.frontTop.mul(wide.mul(0.35).add(1)).toVar();
        const edge = wide.mul(9000).add(12500).sub(ahead);                 // the anvil ends in broad fingers
        // (thin at its rim: gently rising inside, but the true way to it from outside)
        const main = min(min(alt.sub(ceiling).mul(0.62), top.sub(alt)), min(edge.mul(0.20), edge.mul(0.85))).toVar();
        // shelf: a flat tongue that runs ahead of the rain, in smooth layers
        const nose = sin(across.div(1700)).mul(130).add(sin(across.div(730).add(2.3)).mul(70)).add(1500).toVar();
        const tongue = ahead.div(nose).toVar(), middle = low.add(310).add(tongue.mul(260)).toVar();
        const layers = float(0).toVar();
        If(ahead.lessThan(2600).and(abs(alt.sub(middle)).lessThan(700)), () => { layers.assign(lumpsAt(vec3(across.div(9000), alt.div(900), ahead.div(6500))).a.sub(0.5).mul(230)); });
        const shelf = min(clamp(tongue.mul(tongue).mul(-0.80).add(1), 0, 1).mul(290).add(layers).sub(abs(alt.sub(middle))), min(nose.sub(ahead).add(layers).mul(0.40), nose.sub(ahead).add(layers).mul(0.90))).mul(0.8).toVar();
        // The open sky ahead lights the front of the shelf, its upper side most, and the
        // ceiling the nearer it is to the anvil's end.
        const isShelf = smoothstep(-60, 60, shelf.sub(main)).toVar();
        const face = exp(nose.sub(ahead).max(0).div(-520)).mul(smoothstep(-220, 160, alt.sub(middle)).mul(0.80).add(0.20));
        const open = mix(exp(edge.max(0).div(-4200)).mul(0.7), face, isShelf).toVar();
        return { s: max(main, shelf).sub(u.front.w.oneMinus().mul(3000)).mul(unit), up: alt.sub(min(ceiling, middle.sub(300))).mul(unit), above: max(top.sub(alt), 0).mul(unit), thin: smoothstep(0.25, 1.0, far), open, layered: isShelf };
    };

    /**
     * s: metres inside the plain body, above: metres of cloud overhead, up: height
     * over its base, deep: how tall the cloud is here, age: 0 fresh .. 1 dissolving,
     * hang: 0..1 how far the base hangs in shreds, soft: 0..1 smooth instead of lumpy,
     * thin: 0..1 ice instead of water, gloom: 1 inside the storm, open: 0..1 how much
     * of the open sky ahead it sees, layered: 1 where it lies in smooth flat layers
     * The height and age of separate clouds are only filled in by `known`: clear
     * air has no use for them.
     */
    const dome = (pIn) => {
        const p = drifted(pIn).toVar(), alt = altitude(pIn).toVar();
        const h = alt.sub(u.cloudStart).mul(squash()).toVar();              // metres over the layer's mean base
        const uv = mapUV(p, shear(pIn, clamp(h.div(thickness), 0, 1))).toVar();
        const macro = weatherMap.sample(uv).level(0).toVar();
        const cover = clamp(macro.r.sub(u.largeT).mul(u.largeA), 0, 1.25).toVar();
        const region = clamp(macro.b.sub(u.largeT).mul(u.largeA), 0, 1).toVar();
        const sag = macro.g.sub(0.5).mul(u.relief).mul(unit).toVar();
        const hang = u.scudK.toVar(), ahead = float(1e6).toVar(), soft = u.foldK.toVar(), thin = float(0).toVar(), gloom = float(0).toVar(), open = float(0).toVar(), layered = float(0).toVar();
        If(stormy(), () => {
            ahead.assign(lineAhead(pIn));
            // air sinks in front of a storm: the small clouds there die out
            const calm = mix(float(1), smoothstep(1500 * unit, 9000 * unit, ahead), u.frontCalm).toVar();
            cover.mulAssign(calm);
            region.mulAssign(calm);
        });
        If(turning(), () => {
            // Over a tornado the base hangs low, turns, and never tears open.
            const to = pIn.xz.sub(funnel.shape.axis(float(1))).toVar(), r = length(to).toVar();
            const wall = exp(r.div(620).pow(2).negate()).mul(f.wall).toVar(), ring = exp(r.div(2300).pow(2).negate()).mul(f.wall).toVar();
            const turn = T.atan(to.y, to.x).div(Math.PI * 2).add(u.time.mul(0.0026)).add(r.div(3400));
            const wound = drift3(turn.mul(2), r.div(3300), float(0.37)).mul(260 * unit).mul(smoothstep(260, 1250, r));
            sag.addAssign(wound.mul(ring).sub(f.drop.mul(wall)));
            cover.assign(max(cover, ring.mul(1.3)));
            hang.assign(max(hang, min(wall.mul(1.6), 1)));
        });
        const up = h.sub(sag).toVar();
        // ---- one broad deck
        const inside = thickness.mul(cover).mul(macro.g.mul(1.1).add(0.55).sub(u.weatherT.mul(0.9))).toVar();
        const s = inside.sub(max(up, 0)).toVar(), deep = max(inside, 0).toVar(), above = max(s, 0).toVar();
        const age = float(0.35).toVar(), shrink = float(0).toVar();
        // ---- or separate cumulus
        If(u.cellK.greaterThan(0.001), () => {
            // Clouds of a thinning field shrink before they vanish, and all of them
            // slowly swell and settle, each region at its own time (ten minutes).
            const swell = sin(u.time.mul(0.011).add(p.x.mul(0.0023)).add(p.z.mul(0.0017))).mul(12);
            shrink.assign(smoothstep(0, 0.8, region).oneMinus().mul(280).sub(swell));
            s.assign(mix(s, heap(uv, up, shrink), u.cellK));
        });
        s.assign(min(s, up.mul(1.5)));
        If(stormy(), () => {
            // nothing of the storm reaches further than this ahead of its line
            s.assign(max(s, float(17000 * unit).sub(ahead).mul(0.8).min(-400 * unit)));
            If(ahead.lessThan(17500 * unit), () => {
                const it = storm(pIn, h, ahead, macro);
                If(it.s.greaterThan(s), () => {
                    s.assign(it.s);
                    up.assign(it.up);
                    above.assign(it.above);
                    deep.assign(it.above.add(max(it.up, 0)));
                    thin.assign(it.thin);
                    hang.assign(float(0.85).mul(smoothstep(-200 * unit, 900 * unit, ahead).oneMinus()));
                    soft.assign(1);
                    gloom.assign(1);
                    open.assign(it.open);
                    layered.assign(it.layered);
                });
            });
        });
        return { s, above, up, deep, age, hang, soft, thin, gloom, open, layered, p, uv, sag, inside, shrink };
    };
    /** Fills in how tall and how old the cloud at this place is. */
    const known = (body) => {
        If(u.cellK.greaterThan(0.001).and(body.gloom.lessThan(0.5)), () => {
            const cell = cellMap.sample(cellAt(body.uv, body.up)).level(0).toVar();
            const head = cell.r.mul(shapes.cumulus.ceiling).sub(body.shrink).mul(tall()).toVar();
            body.deep.assign(mix(body.deep, max(head, 0), u.cellK));
            body.above.assign(mix(body.above, max(head.sub(body.up), 0), u.cellK));
            body.age.assign(mix(body.age, cell.b, u.cellK));
        });
        return body;
    };

    // 1 while a lump covers several pixels, 0 once it could only flicker between them
    const seen = (size, pixel) => smoothstep(1.8, 4.6, float(size).div(pixel.max(1e-3)));
    const faded = (texel, sizes, means, pixel) => ['r', 'g', 'b'].map((c, i) => mix(float(means[i]), texel[c], seen(sizes[i], pixel)).toVar());

    /** How far lumps can push the surface out of the plain body (m). */
    const reachOf = (body) => mix(float(190).sub(u.cellK.mul(60)), float(300), body.soft).mul(max(u.lumpK, 1)).add(25).mul(unit);

    /** s with its lumps, the crease between them (0 on a lump, 1 between) and how far they stand out. */
    const surface = (body, pixelReal, fine) => {
        const at = body.p.sub(vec3(0, u.time.mul(1.4), 0)).mul(u.dScale).div(unit).toVar(), pixel = pixelReal.div(unit), high = body.up.div(unit).toVar();
        const texel = lumpsAt(at.div(LUMP_TILE)).toVar();
        const [a, b, c] = faded(texel, LUMPS, shapes.billow.means, pixel);
        // small clouds carry small lumps, and one that has thinned away leaves none
        const grow = clamp(body.deep.div(330 * unit), mix(float(0.75), float(0.05), u.cellK), 1).toVar();
        const push = float(0.45).sub(a).mul(u.cellK.mul(-0.40).add(0.66).mul(350)).add(float(0.47).sub(b).mul(155 * 0.60)).add(float(0.5).sub(c).mul(74 * 0.46)).toVar();
        const crease = a.mul(0.42).add(b.mul(0.36)).add(c.mul(0.22)).toVar();
        If(body.soft.greaterThan(0.01), () => {        // broad decks fold in long soft waves
            // the small lumps push the folds about, so no fold ends in a smooth line
            const torn = vec3(b, c, a).sub(0.5).mul(body.layered.mul(-0.8).add(1)).mul(330).toVar();
            const wide = drift3(at.x.add(torn.x).div(5200), at.y.add(torn.y.mul(0.5)).div(mix(float(5200), float(760), body.layered)).add(0.2), at.z.add(torn.z).div(5200)).toVar(), near = texel.a.sub(0.5).mul(body.layered.mul(-0.75).add(1)).toVar();
            const folds = wide.mul(body.layered.mul(-230).add(420)).add(near.mul(190)).add(float(0.49).sub(b).mul(155 * 0.46).add(float(0.5).sub(c).mul(74 * 0.52)).mul(body.layered.mul(-0.8).add(1)));
            push.assign(mix(push, folds, body.soft));
            crease.assign(mix(crease, float(0.5).sub(wide.mul(0.9)).sub(near.mul(0.5)), body.soft));
        });
        const low = smoothstep(0, 260, high).oneMinus().toVar();
        push.mulAssign(u.lumpK.mul(grow));
        const s = body.s.div(unit).add(push.mul(low.mul(body.hang.oneMinus()).mul(-0.45).add(1))).toVar();
        // Below: nearly flat under fair clouds, hanging in shreds under storms.
        const shreds = texel.a.sub(0.5).mul(230).add(float(0.5).sub(a).mul(120)).add(float(0.5).sub(b).mul(78)).add(float(0.5).sub(c).mul(44));
        s.assign(min(s, high.mul(mix(float(1.5), float(1.15), body.hang)).add(mix(float(0.5).sub(c).mul(20), shreds, body.hang))));
        if (fine) If(abs(s).lessThan(70).and(pixel.lessThan(FINE[0] / 1.8)), () => {
            const [d, e, g] = faded(fineMap.sample(at.div(FINE_TILE)).level(0).toVar(), FINE, shapes.fine.means, pixel);
            const small = float(0.5).sub(d).mul(42 * 0.46).add(float(0.5).sub(e).mul(19 * 0.44)).add(float(0.5).sub(g).mul(9 * 0.40));
            // round above, frayed below; old clouds dissolve into shreds all around
            const frayed = max(low, smoothstep(0.55, 0.95, body.age).mul(0.8)).toVar();
            s.addAssign(small.mul(frayed.mul(-1.8).add(1)).mul(u.fineK).mul(body.soft.mul(body.layered.oneMinus()).mul(0.9).add(1)));
        });
        s.mulAssign(unit);
        return { s, crease, push: push.mul(unit) };
    };

    /** extinction per metre */
    const extinction = (pIn, s, body, pixel) => {
        const edge = u.edge.mul(unit).mul(body.age.mul(body.age).mul(1.2).add(0.8)).add(pixel.mul(0.8));
        const x = clamp(s.div(edge), 0, 1);
        return x.mul(x.mul(0.5).add(0.5)).mul(mix(float(0.55), float(1), smoothstep(0, 320 * unit, body.up)))
            .mul(max(u.finalMul, u.front.w.mul(0.20))).mul(body.thin.mul(-0.90).add(1)).mul(density()).mul(containment(pIn));
    };

    /** The body a few hundred metres from one that is known: the weather there is the same. */
    const beside = (q, body) => {
        const up = altitude(q).sub(u.cloudStart).mul(squash()).sub(body.sag).toVar(), p = drifted(q).toVar();
        const s = body.inside.sub(max(up, 0)).toVar();
        If(u.cellK.greaterThan(0.001), () => { s.assign(mix(s, heap(mapUV(p, float(0)), up, body.shrink), u.cellK)); });
        s.assign(min(s, up.mul(1.5)));
        return { ...body, s, up, p };
    };

    /**
     * Optical depth from a point to the light. Close by, with every lump that throws
     * a shade; further on, only the bodies of the clouds; and out of a closed deck
     * by its thickness alone. `push`: how far the lumps stand out at p.
     */
    const depthToLight = (p, body, push, pixel) => {
        const depth = float(0).toVar(), rise = max(u.cloudLightDir.y, 0.06).toVar(), L = u.cloudLightDir;
        If(body.gloom.greaterThan(0.5), () => {
            const along = float(0).toVar(), stride = float(45 * unit).toVar();
            Loop({ start: 0, end: 10, type: 'int' }, () => {
                const q = p.add(L.mul(along.add(stride.mul(0.5)))).toVar();
                If(depth.greaterThan(ENOUGH).or(altitude(q).greaterThan(u.cloudTop)), () => { Break(); });
                const there = dome(q);
                If(there.s.add(reachOf(there)).greaterThan(0), () => {
                    const s = surface(there, max(pixel, stride.mul(0.5)), false).s.add(stride.mul(0.08)).toVar();
                    If(s.greaterThan(0), () => { depth.addAssign(extinction(q, s, there, max(pixel, stride.mul(0.45))).mul(stride)); });
                });
                along.addAssign(stride);
                stride.mulAssign(1.55);
            });
            // the same number whichever stride went past it, or contour lines would show
            depth.assign(min(depth, ENOUGH));
        }).Else(() => {
            // a point below the clouds begins at their lowest shreds
            const hangs = u.relief.mul(0.5).add(60).add(max(u.scudK, f.wall).mul(160)).mul(unit).add(f.drop.mul(f.wall));
            const under = max(altitude(p).sub(u.cloudStart).mul(squash()).negate().sub(hangs), 0).div(rise);
            const along = under.toVar(), stride = max(float(13 * unit), pixel.mul(0.7)).toVar(), last = float(0).toVar();
            Loop({ start: 0, end: 4, type: 'int' }, () => {
                const q = p.add(L.mul(along.add(stride.mul(0.5)))).toVar(), there = beside(q, body);
                const s = surface(there, max(pixel, stride.mul(0.6)), false).s.add(stride.mul(0.08)).toVar();
                If(s.greaterThan(0), () => { depth.addAssign(extinction(q, s, there, max(pixel, stride.mul(0.16))).mul(stride)); });
                last.assign(there.up);
                along.addAssign(stride);
                stride.mulAssign(1.6);
            });
            If(u.cellK.greaterThan(0.001), () => {
                const far = float(0).toVar();
                Loop({ start: 0, end: 5, type: 'int' }, () => {
                    const q = p.add(L.mul(along.add(stride.mul(0.5)))).toVar(), there = beside(q, body);
                    If(there.up.greaterThan(tall().mul(shapes.cumulus.ceiling)), () => { Break(); });
                    far.addAssign(extinction(q, there.s.add(stride.mul(0.12)), there, stride.mul(0.30)).mul(stride));
                    along.addAssign(stride);
                    stride.mulAssign(1.6);
                });
                depth.addAssign(far.mul(u.cellK));
            });
            If(u.cellK.lessThan(0.999), () => {
                // the folds that hang here also make the deck thicker or thinner above
                const left = max(body.inside.add(push).sub(max(last, 0)), 0).div(rise);
                depth.addAssign(left.mul(u.finalMul).mul(density()).mul(0.92).mul(containment(p)).mul(u.cellK.oneMinus()));
            });
        });
        return depth;
    };

    const lobe = (g, mu) => float(1 - g * g).div(pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5).mul(FOUR_PI));
    const phase = (spread, mu) => {
        const sharp = mix(lobe(0.80 * spread, mu), lobe(-0.25 * spread, mu), 0.26);
        return soften > 0 ? mix(sharp, float(1 / FOUR_PI), soften) : sharp;
    };
    /** Sunlight scattered toward the viewer behind `depth`: once, a few times, very often. */
    const scattered = (depth, mu) => phase(1, mu).mul(exp(depth.negate()))
        .add(phase(0.58, mu).mul(0.60).mul(exp(depth.mul(-0.34))))
        .add(float(0.95 / FOUR_PI).div(depth.mul(0.13).add(1)).mul(max(u.cloudLightDir.y, 0).mul(0.65).add(0.35))).mul(0.86);
    const sunOn = (p, body, push, mu, pixel) => u.cloudLightColor.mul(scattered(depthToLight(p, body, push, pixel), mu)).mul(u.cloudSunK);

    /** What a point of cloud sends to the viewer, per unit of opacity. `sun`: sunOn(p). */
    const lightAt = (p, body, crease, sun, flash) => {
        const column = max(u.finalMul, u.front.w.mul(0.20)).mul(body.thin.mul(-0.90).add(1)).mul(density()).mul(0.62).mul(body.above).toVar();
        // Light finds other ways around the deepest part of a storm, so its base is
        // slate and not black.
        column.assign(column.div(column.div(110).add(1)));
        const between = smoothstep(0.40, 0.78, crease).toVar();
        const sky = u.cloudAmbSky.div(column.mul(0.13).add(1)).add(u.horizon.mul(body.gloom.mul(0.040).add(body.open.mul(0.17))));
        const land = u.cloudAmbGround.mul(clamp(u.celestialVisibility, 0, 1).mul(0.8).add(0.2)).div(u.finalMul.mul(density()).mul(0.06).mul(max(body.up, 0)).add(1))
            .mul(mix(float(0.30), float(1), float(1).div(column.mul(0.05).add(1))));
        const ambient = sky.add(land).mul(between.mul(-0.55).add(1)).toVar();
        // Under a closed wet deck colour is mixed out, but the star or moon keeps its tint.
        const tint = u.cloudLightColor.div(max(max(u.cloudLightColor.x, u.cloudLightColor.y), u.cloudLightColor.z).max(1e-4));
        const grey = vec3(dot(ambient, vec3(0.2126, 0.7152, 0.0722))).mul(tint);
        // Lightning: a line of light from the ground into the cloud. Its light falls as
        // 1/d - 1/sqrt(d^2 + H^2), so a few hundred metres off the storm is dark again,
        // with a wide faint glow from inside the cloud.
        const strike = u.lightningStrike, burst = clamp(strike.w, 0, 1.15).mul(flash).toVar(), lit = float(0).toVar();
        If(burst.greaterThan(0.002), () => {
            const d = length(p.xz.sub(strike.xz)).toVar(), q = d.mul(d).add(3600).toVar();
            const line = float(1).div(sqrt(q)).sub(float(1).div(sqrt(q.add(strike.y.mul(strike.y)))));
            lit.assign(line.mul(46).add(exp(d.mul(-0.0008)).mul(0.13)).mul(between.mul(-0.55).add(1.1)).mul(float(1).div(column.mul(0.006).add(1))).mul(burst));
        });
        const bolt = u.lightningFlashColor.mul(lit);
        return mix(ambient, grey, max(u.cloudWeatherGrey.mul(0.6), body.gloom.mul(0.45))).add(sun.mul(between.mul(-0.32).add(1)))
            .mul(u.cloudRadiance).mul(u.cloudRadianceScale).add(bolt);
    };

    /** What the funnel sends. `cloud` is the light of the cloud it grows from. */
    const funnelLight = (at, sun, cloud) => mix(u.horizon.mul(0.27).mul(smoothstep(0.10, 1.0, at.y).mul(-0.80).add(1)).add(u.cloudAmbGround.mul(0.25)).add(sun.mul(0.55))
        .mul(at.z.mul(0.70).add(0.62)), cloud, smoothstep(0.50, 0.90, at.y));
    const debrisLight = (sun, lumps) => f.dustColor.mul(0.56).mul(u.horizon.add(u.cloudAmbGround.mul(0.6)).add(sun.mul(0.5))).mul(lumps.mul(-1.1).add(1.6));

    /**
     * Walks a view ray from t0 to t1; `pixel` is the angle of one pixel.
     * part: 'sky' the clouds, with a funnel's upper part; 'ground' only the funnel
     * below the cloud base and its debris; 'all' everything, for captures.
     * Returns { radiance (premultiplied), transmittance, distance and gloom (both
     * weighted by opacity; gloom: how much of it belongs to a coming storm) }.
     */
    const march = ({ dir, org, t0, t1, pixel, steps, mu, flash = float(1), part = 'sky' }) => {
        const clouds = part !== 'ground', land = part !== 'sky';
        const radiance = vec3(0).toVar(), through = float(1).toVar(), distance = float(0).toVar(), gloom = float(0).toVar(), dark = float(0).toVar();
        const t = float(t0).toVar(), before = float(t0).toVar(), source = vec3(0).toVar();
        const sBefore = float(-1).toVar(), extBefore = float(0).toVar(), run = float(0).toVar();
        const steep = float(1.25).toVar(), beyond = float(-1).toVar(), tries = float(0).toVar(), sLast = float(0).toVar(), tLast = float(-1).toVar();
        const hurry = float(0).toVar();
        const add = (mean, span, at) => {
            const left = exp(mean.mul(span).negate()).toVar(), gain = through.mul(left.oneMinus()).toVar();
            radiance.addAssign(source.mul(gain));
            distance.addAssign(gain.mul(at));
            gloom.addAssign(gain.mul(dark));
            through.mulAssign(left);
        };
        Loop({ start: 0, end: steps, type: 'int' }, ({ i }) => {
            If(t.greaterThanEqual(t1).or(through.lessThan(0.005)), () => { Break(); });
            const p = org.add(dir.mul(t)).toVar(), px = max(t.mul(pixel), hurry.mul(0.30)).toVar();
            const s = float(-1e4).toVar(), ext = float(0).toVar(), crease = float(0.5).toVar(), slack = float(0).toVar(), close = float(0).toVar(), cut = float(0).toVar(), stands = float(0).toVar();
            const body = clouds ? dome(p) : null;
            if (clouds) {
                slack.assign(reachOf(body));
                s.assign(body.s);
                close.assign(T.step(0, s.add(slack)));
                If(close.greaterThan(0.5), () => {
                    const it = surface(known(body), px, true);
                    s.assign(it.s);
                    crease.assign(it.crease);
                    stands.assign(it.push);
                    If(s.greaterThan(0), () => { ext.assign(extinction(p, s, body, px)); });
                    // A ray that skims the clouds until its steps run out ends in them;
                    // the bright sky behind would shine through as a dot.
                    If(float(i).greaterThan(steps - 1.5), () => {
                        s.assign(max(s, 1));
                        ext.assign(1e3);
                        cut.assign(1);
                        before.assign(min(before, t.sub(1)));
                        tries.assign(100);
                    });
                });
                // how steep the field really is here decides how far it can be trusted
                If(tLast.greaterThanEqual(0).and(t.greaterThan(tLast.add(0.5))), () => {
                    steep.assign(max(max(steep.mul(0.75), min(abs(s.sub(sLast)).div(t.sub(tLast)).mul(1.35), 5)), 1.25));
                });
                sLast.assign(s);
                tLast.assign(t);
            }
            const tube = float(0).toVar(), debris = float(0).toVar(), limit = float(1e6).toVar();
            const at = vec4(0, 0, 0.5, 1).toVar(), lumps = float(0.5).toVar();
            If(twisting().and(p.y.lessThan(f.foot.y.add(f.height.mul(1.7)))), () => {
                const d = funnel.distance(p).toVar(), y = p.y.sub(f.foot.y).toVar();
                const share = clouds && land ? float(1) : clouds ? funnel.shape.share(y) : funnel.shape.share(y).oneMinus();
                If(d.lessThan(funnel.shape.radius(y.div(f.height)).mul(0.9)).and(share.greaterThan(0.001)), () => {
                    at.assign(funnel.body(p));
                    tube.assign(funnel.extinction(at, px).mul(share));
                });
                if (land) If(f.dust.greaterThan(0.001).and(y.lessThan(f.dustHeight.mul(1.8))), () => {
                    const it = funnel.debris(p, px).toVar();
                    debris.assign(it.x);
                    lumps.assign(it.y);
                });
                limit.assign(funnel.stride(p, d, px));
            });
            const whole = ext.add(tube).add(debris).toVar(), fine = clamp(px.mul(1.8), 5 * unit, 90).toVar(), next = float(0).toVar();
            If(whole.greaterThan(1e-6), () => {
                // A stride went over the surface. Close in on it from both sides until it
                // is known to a pixel, then start again just behind it: every ray looks at
                // the same depths below the surface, so neighbours never disagree.
                const seek = sBefore.lessThanEqual(0).and(tries.lessThan(50)).and(tube.add(debris).lessThan(1e-6));
                If(seek, () => {
                    const entry = mix(before, t, clamp(sBefore.negate().div(s.sub(sBefore).max(1e-5)), 0, 1)).toVar();
                    If(t.sub(before).greaterThan(fine.mul(0.5)).and(tries.lessThan(6)), () => {
                        beyond.assign(t);
                        tries.addAssign(1);
                        next.assign(mix(before, t, clamp(entry.sub(before).div(t.sub(before)), 0.2, 0.8)));
                    }).Else(() => {
                        beyond.assign(-1);
                        tries.assign(100);
                        before.assign(entry);
                        next.assign(entry.add(fine.mul(0.6)));
                    });
                }).Else(() => {
                    beyond.assign(-1);
                    tries.assign(0);
                    // The light changes slowly. It is looked up at the surface and ever more
                    // seldom behind it, for every ray at the same steps: a rule that depended
                    // on the depth so far would draw contour lines.
                    const due = run.equal(0).or(through.greaterThan(0.06).and(run.equal(2).or(run.equal(4)).or(run.equal(7)).or(run.equal(12)).or(run.equal(20)).or(run.equal(32))));
                    If(due, () => {
                        // a tornado's foot stands in the storm's shade: no need to look
                        const sun = clouds ? sunOn(p, body, stands, mu, px).mul(cut.oneMinus()).toVar() : u.cloudLightColor.mul(scattered(float(45), mu)).mul(u.cloudSunK).toVar();
                        const lit = vec3(0).toVar();
                        if (clouds) lit.assign(lightAt(p, body, crease, sun, flash));
                        If(tube.add(debris).greaterThan(1e-6), () => {
                            if (!clouds) lit.assign(lightAt(p, known(dome(p)), crease, sun, flash));
                            lit.assign(lit.mul(ext).add(funnelLight(at, sun, lit).mul(tube)).add(debrisLight(sun, lumps).mul(debris)).div(whole));
                        });
                        source.assign(lit);
                        if (clouds) dark.assign(body.gloom);
                    });
                    add(extBefore.add(whole).mul(0.5), min(max(t.sub(before), 0), max(limit.mul(1.25), fine)), t);
                    run.addAssign(1);
                    next.assign(t.add(min(fine.mul(run.mul(run.mul(0.12).add(0.26)).add(1)), limit)));
                    // What is still to come lies in the same dark inside: it counts as cloud.
                    If(through.lessThan(0.035).and(s.greaterThan(fine.mul(3))), () => {
                        radiance.addAssign(source.mul(through));
                        distance.addAssign(through.mul(t));
                        gloom.addAssign(through.mul(dark));
                        through.assign(0);
                    });
                    before.assign(t);
                    sBefore.assign(max(s, 1e-3));
                    extBefore.assign(whole);
                });
            }).Else(() => {
                If(extBefore.greaterThan(0), () => {
                    const exit = mix(before, t, clamp(sBefore.div(sBefore.sub(s).max(1e-5)), 0, 1));
                    add(extBefore.mul(0.5), min(max(exit.sub(before), 0), max(limit, fine)), before);
                });
                run.assign(0);
                // With its lumps known, s itself is the way that is free; without them,
                // lumps may begin `slack` metres sooner. (They hardly ever reach that far: a
                // third of it is safe, and keeps a ray that skims past from creeping.)
                const go = clouds ? close.greaterThan(0.5).select(s.negate().div(steep), s.negate().sub(slack).mul(0.8).add(slack.mul(0.3))) : limit;
                // hurry only when the steps run out: hurrying earlier jumps over thin edges
                hurry.assign(t1.sub(t).div(float(steps).sub(float(i)).max(1)).mul(smoothstep(float(steps).mul(0.45), float(steps).mul(0.90), float(i))));
                next.assign(t.add(min(max(max(go, hurry), fine), limit)));
                If(beyond.greaterThan(t), () => { next.assign(min(next, mix(t, beyond, 0.5))); }).Else(() => { tries.assign(0); });
                before.assign(t);
                sBefore.assign(min(s, -1e-4));
                extBefore.assign(0);
            });
            t.assign(next);
        });
        return { radiance, transmittance: through, distance, gloom };
    };

    /** Optical depth of the clouds along a straight line (their shadows on the ground). */
    const column = (origin, direction, enter, span, samples, pixel) => {
        const depth = float(0).toVar(), t = enter.toVar(), end = enter.add(span), stride = clamp(span.div(samples), 14 * unit, 60 * unit);
        Loop({ start: 0, end: samples, type: 'int' }, ({ i }) => {
            If(t.greaterThanEqual(end).or(depth.greaterThan(9)), () => { Break(); });
            const q = origin.add(direction.mul(t.add(stride.mul(0.5)))).toVar(), body = dome(q), slack = reachOf(body).toVar();
            const go = stride.toVar();
            If(body.s.add(slack).greaterThan(0), () => {
                const s = surface(known(body), pixel, false).s.toVar();
                If(s.greaterThan(0), () => { depth.addAssign(extinction(q, s, body, pixel).mul(stride)); });
            }).Else(() => {
                const left = end.sub(t).div(float(samples).sub(float(i)).max(1));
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
            const uv = mapUV(drifted(vec3(xz.x, 0, xz.y)), float(0)).toVar(), region = clamp(weatherMap.sample(uv).level(0).b.sub(u.largeT).mul(u.largeA), 0, 1);
            const cell = cellMap.sample(uv.mul(u.cellScale).div(unit).add(vec2(0.37, 0.11))).level(0).toVar();
            const wide = blur.div(2600).min(0.35), from = cell.a.sub(smoothstep(0, 0.8, region).oneMinus());
            // two of three large clouds have a shower under them
            falls.assign(mix(float(1), smoothstep(float(0.50).sub(wide), float(0.86).add(wide), from).mul(smoothstep(0.30, 0.36, cell.b)), u.cellK));
        });
        return falls;
    };
    /** Sunlight that reaches a point below the clouds, 0..1: soft, for rain. `up`: metres along the light to the middle of the clouds. */
    const lightBelow = (p, up) => {
        const under = p.add(u.cloudLightDir.mul(up)), uv = mapUV(drifted(vec3(under.x, 0, under.z)), float(0)).toVar();
        const region = clamp(weatherMap.sample(uv).level(0).b.sub(u.largeT).mul(u.largeA), 0, 1);
        const core = cellMap.sample(uv.mul(u.cellScale).div(unit).add(vec2(0.37, 0.11))).level(0).a.sub(smoothstep(0, 0.8, region).oneMinus());
        return mix(float(0.04), smoothstep(0.05, 0.65, core).oneMinus().mul(0.95).add(0.05), u.cellK);
    };
    /**
     * Rain behind the line of a coming storm: optical depth along a ray up to `end`, and
     * how far away it is. A formula and no steps, so nothing can show as slices.
     */
    const rainBehind = (org, dir, end) => {
        const slope = dot(dir.xz, u.front.xz).toVar(), steady = slope.lessThan(0).select(min(slope, -0.02), max(slope, 0.02)).toVar();
        // where the ray crosses the place a little behind the line; the line is bent, so look twice
        const first = lineAhead(org).add(300 * unit).toVar(), guess = clamp(first.negate().div(steady), 0, end).toVar();
        const crossing = clamp(guess.sub(lineAhead(org.add(dir.mul(guess))).add(300 * unit).div(steady)), 0, end).toVar();
        const from = slope.lessThan(0).select(first.lessThan(0).select(float(0), crossing), float(0)).toVar();
        const to = slope.lessThan(0).select(end, first.lessThan(0).select(crossing, float(0))).toVar();
        const way = max(to.sub(from), 0).toVar(), soft = 1500 * unit;
        // it sets in over the first kilometre and a half
        const length_ = way.lessThan(soft).select(way.mul(way).div(2 * soft), way.sub(soft / 2));
        const patch = (k) => { const at = org.add(dir.mul(from.add(way.mul(k)))); return drift3(at.x.div(6400 * unit), float(0.4), at.z.div(6400 * unit)); };
        const patches = patch(0.12).add(patch(0.40)).add(patch(0.75)).mul(0.73);
        return { depth: length_.mul(patches.add(0.9).max(0.25)).mul(6.0e-4 / unit).mul(u.front.w), distance: from.add(min(way.mul(0.5), 2500 * unit)) };
    };

    /** light a falling drop sends on: nearly all of it straight ahead */
    const dropPhase = (mu) => lobe(0.85, mu).mul(0.92).add(lobe(-0.10, mu).mul(0.08));

    return { dome, surface, march, column, dropPhase, roughDepth, rainUnder, rainBehind, lightBelow, drift: drift3, scattered, lineAhead, funnel, shapes, extinctionScale: EXTINCTION };
}
