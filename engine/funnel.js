// The body of a tornado, as a field in the world: how far a point lies inside
// the condensation funnel, and how much debris is in the air there.
//
// The funnel is a piece of the storm cloud that reaches the ground, so it is
// drawn by the clouds' own walk and light (cloud_volume.js) and has no outline
// of its own. Two passes see it:
//   the sky pass      everything above the cloud base, together with the cloud
//   the ground pass   everything below it, in front of the hills (column_pass.js)
// `share` splits the same density smoothly between the two. Along a rising ray
// the lower part always comes first, and optical depths add up, so the two
// passes together give exactly the undivided funnel. There is no edge to see.

/** Numbers that describe one tornado. Metres, radians, seconds. */
export function makeFunnelUniforms(T) {
    const shared = (value) => { const node = T.uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    return {
        wall: shared(0),                            // 0..1: a block of the storm's base has come down over it and turns
        drop: shared(0),                            // how far down, in metres
        storm: shared(new T.Vector4(0, 0, 5400, 0)),    // the storm that carries it: x z of its middle, radius (m, Earth's measure), 0..1 how far it stands alone under the open sky
        side: shared(new T.Vector2(1, 0)),          // unit direction (x z) to the storm's open side
        slot: shared(new T.Vector2(0.88, 0.48)),    // unit direction (x z) in which the clear slot runs out to the rim
        core: shared(new T.Vector2(0, 0)),          // where its rain falls (x z)
        glow: shared(new T.Vector2(1, 0)),          // unit direction (x z) the light below the cloud comes from
        ragged: shared(0.55),                       // 0..1 how far the storm's rim and what is left in its clear slot are torn to shreds
        sunlit: shared(-1e4),                       // height above the foot (m) up to which the sun shines in below the cloud
        strength: shared(0),                        // 0 no funnel .. 1 full
        foot: shared(new T.Vector3(0, 0, -2000)),   // where the axis meets the ground
        height: shared(700),                        // ground to the hanging cloud base
        tilt: shared(new T.Vector2(0, 0)),          // slope of the land it stands on: metres up for each metre along x and along z
        lean: shared(new T.Vector2(220, 60)),       // how far the top stands from above the foot
        hook: shared(1.35),                         // 1 leans evenly .. 2.5 stands upright and turns away below the cloud
        sway: shared(new T.Vector2(0, 0)),          // slow bend of the middle
        bend: shared(new T.Vector2(0, 0)),          // a second, contrary one: a rope winds like an S
        rGround: shared(16), rTop: shared(78),      // radius at the ground and at the cloud base
        curve: shared(1.45),                        // 1 a straight cone .. 2.5 slender until just below the cloud
        ragged: shared(1),                          // how torn its surface is
        tip: shared(0),                             // lowest point it has reached, 0 = ground, 1 = cloud base
        spin: shared(0),                            // angle turned so far
        time: shared(0),
        handover: shared(110),                      // depth over which one pass gives way to the other
        dust: shared(0), dustRadius: shared(140), dustHeight: shared(190),
        bush: shared(0.5),                          // its debris: 0 a plume, widest on the ground .. 1 thrown outward into a bush
        dustColor: shared(new T.Vector3(0.27, 0.23, 0.19)),
    };
}

/**
 * Shape alone, without textures. `T` needs only pow, max, min, sin, clamp,
 * smoothstep, mix and vec2, so the tests can run it on plain numbers.
 */
export function funnelShape(T, f) {
    const { pow, max, sin, clamp, mix, smoothstep } = T;
    const rise = (h) => clamp(h, 0, 1.7);
    return {
        /** the axis above a height fraction: leaning, bent in the middle, steeper near the ground */
        axis: (h) => {
            const up = rise(h).toVar(), turn = clamp(up, 0, 1).mul(Math.PI).toVar();
            return f.foot.xz.add(f.lean.mul(pow(max(up, 1e-4), f.hook))).add(f.sway.mul(sin(turn))).add(f.bend.mul(sin(turn.mul(2))));
        },
        /** a slim cone that widens without a flare; the cloud takes over before it ends */
        radius: (h) => {
            // (its end is pointed while it hangs in the air)
            const up = rise(h), point = smoothstep(f.tip.sub(0.08), f.tip.add(0.34), h).mul(0.72).add(0.28);
            return mix(f.rGround, f.rTop, clamp(pow(max(up, 1e-4), f.curve), 0, 1)).add(f.rTop.mul(max(up.sub(1), 0)).mul(1.4)).mul(point);
        },
        /** the part of the density that belongs to the sky pass at this height (m above the foot) */
        share: (y) => smoothstep(f.height.sub(f.handover), f.height, y),
        /** 0 below the tip while the funnel is still coming down */
        reached: (h) => smoothstep(f.tip.sub(0.06), f.tip.add(0.10), h),
    };
}

export function makeFunnel(T, { f, billows, detail }) {
    const { Fn, If, vec2, vec3, vec4, float, clamp, smoothstep, mix, max, min, sqrt, dot, exp, length, sin, cos } = T;
    const TAU = Math.PI * 2, shape = funnelShape(T, f);

    /** height above the land around the foot, taken as a plane with its slope. (Measured from the foot alone, the dust of a tornado on a hillside ended in a flat line and hung in front of the hill.) */
    const overLand = (p) => p.y.sub(f.foot.y).sub(dot(f.tilt, p.xz.sub(f.foot.xz)));

    /** upright cylinder that holds everything: middle and radius */
    const around = () => {
        const middle = f.foot.xz.add(f.lean.mul(0.45));
        const wide = max(length(f.lean).mul(0.62).add(length(f.sway)).add(length(f.bend)).add(f.rTop.mul(1.9)).add(40), f.dustRadius.mul(1.7).add(length(f.lean).mul(0.45)));
        return { middle, wide };
    };
    /** entry and exit of a ray through that cylinder; exit <= entry when it misses */
    const span = Fn(([org, dir]) => {
        const { middle, wide } = around();
        const flat = max(length(dir.xz), 1e-3).toVar(), way = dir.xz.div(flat).toVar(), rel = org.xz.sub(middle).toVar();
        const b = dot(rel, way), disc = b.mul(b).sub(dot(rel, rel)).add(wide.mul(wide)).toVar();
        const root = sqrt(max(disc, 0));
        return disc.greaterThan(0).select(vec2(max(b.negate().sub(root), 0), b.negate().add(root)).div(flat), vec2(0, -1));
    });

    /** metres from the smooth tube, negative inside. Cheap: it leads the strides. */
    const distance = (p) => {
        const h = p.y.sub(f.foot.y).div(f.height);
        return length(p.xz.sub(shape.axis(h))).sub(shape.radius(h));
    };

    // 1 while a lump covers several pixels, 0 once it could only flicker between them
    const seen = (size, pixel) => smoothstep(1.8, 4.6, float(size).div(pixel.max(1e-3)));

    /**
     * x: metres inside the torn surface (negative outside), y: height fraction,
     * z: 0 in a crease .. 1 on a strand, w: the tube's own radius there.
     */
    const body = (p, pixel) => {
        const y = p.y.sub(f.foot.y).toVar(), h = y.div(f.height).toVar();
        const from = p.xz.sub(shape.axis(h)).toVar(), R = shape.radius(h).toVar(), r = length(from).toVar();
        // Strands climb around the tube. Whole turns along x keep them seamless.
        const turn = T.atan(from.y, from.x).add(f.spin).div(TAU).toVar();
        const climb = y.div(620);
        const wound = billows.sample(vec3(turn.add(climb.mul(1.7)), climb.mul(0.55).sub(f.time.mul(0.035)), r.div(R).mul(0.16).add(0.31))).level(0).toVar();
        // Shreds that turn with it, in metres, finer than the strands and drawn out along the flow.
        const c = cos(f.spin), s = sin(f.spin);
        const turned = vec3(from.x.mul(c).sub(from.y.mul(s)), y.mul(0.62).sub(f.time.mul(230 * 172 / 3600)), from.x.mul(s).add(from.y.mul(c))).toVar();       // (the clock starts again every hour: a whole number of tiles)
        const shreds = detail.sample(turned.div(230)).level(0).toVar();
        const strand = wound.r.mul(0.45).add(wound.g.mul(0.33)).add(wound.b.mul(0.22)).oneMinus().toVar();
        // Tight in the middle; frayed where it leaves the cloud and at the foot.
        const upper = smoothstep(0.50, 1.0, h).toVar(), lower = smoothstep(0.02, 0.26, h).oneMinus().toVar();
        const fray = upper.mul(0.46).add(lower.mul(0.34)).add(0.24).mul(f.ragged).toVar();
        const torn = strand.sub(0.5).mul(0.9).add(shreds.r.oneMinus().sub(0.5).mul(0.62)).add(shreds.g.oneMinus().sub(0.5).mul(0.42).mul(seen(21, pixel))).add(shreds.b.oneMinus().sub(0.5).mul(0.22).mul(seen(10, pixel)));
        const inside = R.sub(r).add(torn.mul(fray).mul(R.min(90)).mul(1.25)).toVar();
        // Around it fly loose wisps: air that has just grown moist enough, torn off again at once.
        const out = r.sub(R).div(R.mul(0.42).add(16)).toVar();
        If(out.greaterThan(-0.4), () => {
            const slow = f.spin.mul(0.62), k = cos(slow), l = sin(slow), size = R.mul(3.2).add(120);
            // (time is added after the division: `size` grows with the height, and an hour's climb
            // divided by it would tear the wisps to splinters)
            const web = billows.sample(vec3(from.x.mul(k).sub(from.y.mul(l)), y.mul(0.55), from.x.mul(l).add(from.y.mul(k))).div(size).sub(vec3(0, f.time.mul(100 / 3600), 0))).level(0).toVar();
            const loose = web.a.sub(0.5).mul(1.15).add(web.r.sub(0.45).mul(0.30)).add(web.g.sub(0.47).mul(0.42)).add(web.b.sub(0.5).mul(0.26)).add(shreds.g.sub(0.47).mul(0.22));
            inside.assign(max(inside, loose.sub(out.max(0).mul(0.50)).sub(mix(float(0.30), float(0.12), max(upper, lower.mul(0.7)))).mul(R.mul(0.5).add(16)).mul(f.ragged)));
        });
        return vec4(inside, h, clamp(strand.mul(1.5).sub(0.25).add(shreds.g.oneMinus().sub(0.5).mul(0.5)), 0, 1), R);
    };

    /** extinction per metre of the whole funnel at a point; multiply by share() or its rest */
    const extinction = (at, pixel) => {
        const R = at.w;
        // Thin and see-through at the foot, solid cloud at the top. An edge is never sharper than a pixel.
        const edge = R.min(120).mul(mix(float(0.52), float(0.30), smoothstep(0.1, 0.7, at.y))).add(3).add(pixel.mul(1.2));
        const solid = mix(float(1.9), float(4.8), smoothstep(0.0, 0.6, at.y));
        return smoothstep(0, 1, at.x.div(edge)).mul(solid).div(R.clamp(4, 90)).mul(shape.reached(at.y)).mul(f.strength);
    };

    /**
     * How much of a level light reaches a point of the tube: 1 on the side it comes
     * from .. 0.1 on the far side. `way` points to the light (x z).
     */
    const lee = (p, h, R, way) => {
        const from = p.xz.sub(shape.axis(h)).toVar(), along = dot(from, way).toVar();
        const through = sqrt(max(R.mul(R).sub(dot(from, from)).add(along.mul(along)), 0)).sub(along);
        return exp(max(through, 0).div(R).mul(-1.15));
    };

    /** debris in the air, per metre: a skirt on the ground, thrown up in ragged, turning columns around the foot */
    const debris = (p, pixel) => {
        const tall = p.y.sub(f.foot.y).toVar(), y = overLand(p).toVar(), up = y.div(f.dustHeight).toVar();
        // the bush stands on the ground and leans only a little after the funnel, whose lower end sways
        const along = p.xz.sub(shape.axis(tall.div(f.height))).toVar(), size = f.dustRadius;
        const from = mix(p.xz.sub(f.foot.xz), along, smoothstep(0, 1.7, up)).toVar();
        // it climbs in a spiral, so its lumps lean
        const slow = f.spin.mul(0.42).add(y.div(size).mul(0.9)).toVar(), c = cos(slow), s = sin(slow);
        const turned = vec3(from.x.mul(c).sub(from.y.mul(s)), y.mul(0.7), from.x.mul(s).add(from.y.mul(c))).toVar();
        // (its climb is added after the division, or it would race up and down whenever the column breathes)
        const climbs = (tiles) => vec3(0, f.time.mul(tiles / 3600), 0);
        const large = billows.sample(turned.div(size.mul(3.1)).sub(climbs(174))).level(0).toVar(), small = detail.sample(turned.div(size.mul(1.3)).sub(climbs(415))).level(0).toVar();
        // wide on the ground, ragged above it, a narrow sheath around the funnel at the top
        const plume = exp(up.max(0).mul(-2.4)).mul(0.66).add(0.40), thrown = mix(float(0.72), float(0.96), smoothstep(-0.05, 0.35, up)).sub(smoothstep(0.40, 1.35, up).mul(0.50));
        const wide = size.mul(mix(plume, thrown, f.bush)).toVar();
        const lumps = large.a.mul(0.45).add(large.r.oneMinus().mul(0.33)).add(small.r.oneMinus().mul(0.22)).toVar();
        const crumbs = small.g.oneMinus().sub(0.5).mul(0.34).add(small.b.oneMinus().sub(0.5).mul(0.20));
        const near = float(1).sub(length(from).div(wide));
        const bush = smoothstep(0, 0.80, near.add(lumps.sub(0.56).mul(2.5)).add(crumbs))
            .mul(smoothstep(0.55, 1.55, up.add(lumps.sub(0.5).mul(1.1))).oneMinus());
        // and it winds up along the funnel itself, in torn puffs that grow rarer with height
        const wrap = float(1).sub(length(along).div(shape.radius(tall.div(f.height)).mul(1.15).add(size.mul(0.15))));
        const sheath = smoothstep(0, 0.75, wrap.add(lumps.sub(0.56).mul(2.2)).add(crumbs).sub(up.max(0).mul(0.22))).mul(smoothstep(1.1, 2.5, up.add(lumps.sub(0.5).mul(1.8))).oneMinus());
        // (all of it ends below the cloud base, where the pass in front of the land ends)
        const amount = max(bush, sheath).mul(smoothstep(0.66, 0.97, tall.div(f.height)).oneMinus());
        // (it is thickest near the ground, where it is torn loose)
        const across = size.mul(up.clamp(0, 1.2).mul(0.95).add(0.36));
        return vec2(amount.mul(f.dust).mul(1.9).div(max(across, 1)).mul(smoothstep(-0.12, 0.0, up)), clamp(lumps.add(crumbs.mul(0.35)), 0, 1));
    };

    /**
     * A dust devil. Thin threads wind up around a clearer middle, each half a turn or so before it frays out, and where it
     * tears the dust off the ground it stands in a ragged skirt, denser than anything above it.
     * x: what it takes away per metre, y: 0 in a crease .. 1 on a thread, z: how far to the side of the light the place lies, -1 .. 1.
     */
    const whirl = (p, pixel) => {
        const y = overLand(p).toVar(), size = f.dustRadius, up = y.div(f.dustHeight).toVar(), climb = y.div(size).toVar();
        const from = p.xz.sub(shape.axis(y.div(f.height))).toVar(), r = length(from).toVar(), slow = f.spin.mul(0.42).toVar(), c = cos(slow), s = sin(slow);
        // Shreds that turn with it, in metres. (Their climb is added after the division, or it would race up and down whenever the column breathes.)
        const k = size.mul(1.25).toVar(), b = detail.sample(vec3(from.x.mul(c).sub(from.y.mul(s)).div(k), y.div(k.mul(1.6)).sub(f.time.mul(1558 / 3600)), from.x.mul(s).add(from.y.mul(c)).div(k))).level(0).oneMinus().sub(0.5).toVar();
        const shred = b.r.mul(0.55).add(b.g.mul(0.30).mul(seen(size.mul(0.11), pixel))).add(b.b.mul(0.15).mul(seen(size.mul(0.054), pixel))).toVar();
        // Threads: whole turns along x, so that they close around it, and drawn out along their way.
        const wide = size.mul(smoothstep(0, 1.25, up).mul(0.52).add(0.40)).toVar();
        const a = billows.sample(vec3(T.atan(from.y, from.x).add(slow).div(TAU).add(climb.mul(0.13)), climb.mul(0.075).sub(f.time.mul(576 / 3600)), r.div(wide).mul(0.20).add(0.31))).level(0).toVar();
        const strand = a.g.oneMinus().mul(0.62).add(a.b.oneMinus().mul(0.38)).toVar();
        const out = r.div(wide).sub(shred.mul(0.8)).sub(strand.sub(0.5).mul(0.45)).toVar();
        const tube = smoothstep(0.55, 1.30, out).oneMinus().mul(smoothstep(0.10, 0.80, out).mul(0.58).add(0.42));
        const column = tube.mul(clamp(strand.sub(0.56).mul(1.9).add(0.55), 0.12, 1.8)).mul(smoothstep(0.50, 1.50, up.add(shred.mul(0.9))).oneMinus()).mul(up.clamp(0, 1).mul(-0.55).add(1));
        const low = climb.max(0).div(0.9).toVar(), torn = smoothstep(-0.25, 1.30, r.div(size.mul(1.15)).mul(low.mul(0.35).add(1)).sub(shred.mul(1.1)).add(a.a.sub(0.5).mul(0.9))).oneMinus().toVar();
        const skirt = torn.mul(torn).mul(exp(low.mul(low.mul(0.5).add(0.8)).negate()));
        return vec3(column.mul(1.9).add(skirt.mul(2.6)).mul(f.dust).div(size).mul(smoothstep(-0.10, 0.02, up)), clamp(strand.mul(0.6).add(shred.mul(0.4)).add(0.2), 0, 1), clamp(dot(from, f.glow).div(wide), -1, 1));
    };
    /**
     * The stretch of a ray that can meet a dust devil, begin and end; end < begin where it passes by. It lies evenly about the
     * place where the ray comes closest to the leaning axis, so however few looks are taken along it, none of them steps over
     * the narrow foot and neighbouring rays look at the same places. (Cut out of all the air around, the foot was a stack of plates.)
     */
    const whirlSpan = Fn(([org, dir]) => {
        const flat = max(dot(dir.xz, dir.xz), 1e-5).toVar(), rise = org.y.sub(f.foot.y).toVar(), steep = T.select(T.abs(dir.y).lessThan(1e-4), float(1e-4), dir.y);
        const low = f.dustHeight.mul(-0.12).sub(rise).div(steep), high = f.dustHeight.mul(1.8).sub(rise).div(steep), first = max(min(low, high), 0).toVar(), last = max(low, high).toVar();
        const y = f.dustHeight.mul(0.5).toVar(), t = float(0).toVar(), beside = vec2(0).toVar();
        T.Loop({ start: 0, end: 4, type: 'int' }, () => {
            beside.assign(shape.axis(y.div(f.height)).sub(org.xz));
            t.assign(clamp(dot(beside, dir.xz).div(flat), first, last));
            y.assign(rise.add(dir.y.mul(t)));
        });
        const off = shape.axis(y.div(f.height)).sub(org.xz).sub(dir.xz.mul(t)), left = f.dustRadius.mul(1.9).pow(2).sub(dot(off, off)).toVar(), half = sqrt(max(left, 0).div(flat)).mul(1.1);
        return left.greaterThan(0).select(vec2(max(t.sub(half), first), min(t.add(half), last)), vec2(0, -1));
    });

    /** How far a ray gets before it is `below` metres under the land around the foot; very far for one that never is. */
    const toLand = (org, dir, below = 0) => {
        const falls = dot(f.tilt, dir.xz).sub(dir.y);
        return falls.greaterThan(1e-4).select(max(overLand(org).add(below), 0).div(max(falls, 1e-4)), float(1e6));
    };

    /** a stride that cannot step over the tube or over the debris */
    const stride = (p, d, pixel) => {
        const h = p.y.sub(f.foot.y).div(f.height);
        // the loose wisps reach 1.2 of its radius and a little out
        const R = shape.radius(h), inside = max(R.mul(0.13).min(11), pixel.mul(1.5)).max(1.2);
        const toTube = max(d.sub(R.mul(0.95).add(24)).mul(0.72), inside);
        // the debris reaches 1.6 of its radius out and 1.7 of its height up
        const above = overLand(p).sub(f.dustHeight.mul(1.7)), beside = d.add(R).sub(f.dustRadius.mul(1.6));
        const toDust = max(max(above, beside).mul(0.9), f.dustRadius.mul(0.11));
        return min(toTube, f.dust.greaterThan(0.001).select(toDust, float(1e5)));
    };

    return { uniforms: f, shape, overLand, around, span, distance, body, extinction, lee, debris, stride, whirl, whirlSpan, toLand };
}
