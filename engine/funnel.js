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
        wall: shared(0),                            // 0..1: the storm's base has come down over it and turns
        drop: shared(0),                            // how far down, in metres
        strength: shared(0),                        // 0 no funnel .. 1 full
        foot: shared(new T.Vector3(0, 0, -2000)),   // where the axis meets the ground
        height: shared(700),                        // ground to the hanging cloud base
        lean: shared(new T.Vector2(220, 60)),       // how far the top stands from above the foot
        sway: shared(new T.Vector2(0, 0)),          // slow bend of the middle
        rGround: shared(16), rTop: shared(78),      // radius at the ground and at the cloud base
        tip: shared(0),                             // lowest point it has reached, 0 = ground, 1 = cloud base
        spin: shared(0),                            // angle turned so far
        time: shared(0),
        handover: shared(110),                      // depth over which one pass gives way to the other
        dust: shared(0), dustRadius: shared(140), dustHeight: shared(190),
        column: shared(0),                          // 0 debris in a bowl round a tornado's foot, 1 a dust devil that widens upward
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
            const up = rise(h).toVar(), bend = sin(clamp(up, 0, 1).mul(Math.PI));
            return f.foot.xz.add(f.lean.mul(pow(max(up, 1e-4), 1.35))).add(f.sway.mul(bend));
        },
        /** a slim cone that widens without a flare; the cloud takes over before it ends */
        radius: (h) => {
            const up = rise(h);
            return mix(f.rGround, f.rTop, clamp(pow(max(up, 1e-4), 1.45), 0, 1)).add(f.rTop.mul(max(up.sub(1), 0)).mul(1.4));
        },
        /** the part of the density that belongs to the sky pass at this height (m above the foot) */
        share: (y) => smoothstep(f.height.sub(f.handover), f.height, y),
        /** 0 below the tip while the funnel is still coming down */
        reached: (h) => smoothstep(f.tip.sub(0.06), f.tip.add(0.10), h),
    };
}

export function makeFunnel(T, { f, billows, detail }) {
    const { Fn, vec2, vec3, vec4, float, clamp, smoothstep, mix, max, min, sqrt, dot, length, sin, cos } = T;
    const TAU = Math.PI * 2, shape = funnelShape(T, f);

    /** upright cylinder that holds everything: middle and radius */
    const around = () => {
        const middle = f.foot.xz.add(f.lean.mul(0.45));
        const wide = max(length(f.lean).mul(0.62).add(length(f.sway)).add(f.rTop.mul(1.9)), f.dustRadius.mul(1.7).add(length(f.lean).mul(0.45)));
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

    /**
     * x: metres inside the torn surface (negative outside), y: height fraction,
     * z: 0 in a crease .. 1 on a strand, w: the tube's own radius there.
     */
    const body = (p) => {
        const y = p.y.sub(f.foot.y), h = y.div(f.height).toVar();
        const from = p.xz.sub(shape.axis(h)).toVar(), R = shape.radius(h).toVar(), r = length(from).toVar();
        // Strands climb around the tube. Whole turns along x keep them seamless.
        const turn = T.atan(from.y, from.x).add(f.spin).div(TAU).toVar();
        const climb = y.div(620);
        const wound = billows.sample(vec3(turn.add(climb.mul(1.7)), climb.mul(0.55).sub(f.time.mul(0.035)), r.div(R).mul(0.16).add(0.31))).level(0).toVar();
        // Shreds that turn with it, in metres, finer than the strands.
        const c = cos(f.spin), s = sin(f.spin);
        const turned = vec3(from.x.mul(c).sub(from.y.mul(s)), y.sub(f.time.mul(16)), from.x.mul(s).add(from.y.mul(c))).toVar();
        const shreds = detail.sample(turned.div(230)).level(0).toVar();
        const strand = wound.r.mul(0.45).add(wound.g.mul(0.33)).add(wound.b.mul(0.22)).oneMinus().toVar();
        // Smooth and tight in the middle; frayed where it leaves the cloud and at the foot.
        const fray = mix(float(0.16), float(0.62), smoothstep(0.55, 1.05, h)).add(smoothstep(0.02, 0.20, h).oneMinus().mul(0.30));
        const torn = strand.sub(0.5).add(shreds.r.oneMinus().sub(0.5).mul(0.7)).add(shreds.g.oneMinus().sub(0.5).mul(0.35));
        return vec4(R.sub(r).add(torn.mul(fray).mul(R).mul(1.25)), h, clamp(strand.mul(1.5).sub(0.25), 0, 1), R);
    };

    /** extinction per metre of the whole funnel at a point; multiply by share() or its rest */
    const extinction = (at, pixel) => {
        const R = at.w;
        // Thin and see-through at the foot, solid cloud at the top. An edge is never sharper than a pixel.
        const edge = R.mul(mix(float(0.60), float(0.34), smoothstep(0.1, 0.8, at.y))).add(pixel.mul(1.2));
        const solid = mix(float(1.5), float(3.4), smoothstep(0.0, 0.7, at.y));
        return smoothstep(0, 1, at.x.div(edge)).mul(solid).div(max(R, 4)).mul(shape.reached(at.y)).mul(f.strength);
    };

    /** debris in the air, per metre: widest a little above the ground, thin and ragged outside */
    const debris = (p, pixel) => {
        const y = p.y.sub(f.foot.y).toVar(), up = y.div(f.dustHeight).toVar();
        const from = p.xz.sub(shape.axis(y.div(f.height))).toVar(), slow = f.spin.mul(0.42);
        const c = cos(slow), s = sin(slow), size = f.dustRadius;
        const turned = vec3(from.x.mul(c).sub(from.y.mul(s)), y.sub(f.time.mul(9)), from.x.mul(s).add(from.y.mul(c))).toVar();
        const large = billows.sample(turned.div(size.mul(3.1))).level(0).toVar(), small = detail.sample(turned.div(size.mul(1.3))).level(0).toVar();
        const bowl = mix(float(0.55), float(1), smoothstep(-0.05, 0.30, up)).sub(smoothstep(0.45, 1.5, up).mul(0.35));
        const wide = size.mul(mix(bowl, smoothstep(0, 1.3, up).mul(0.66).add(0.34), f.column)).toVar();
        const lumps = large.a.mul(0.45).add(large.r.oneMinus().mul(0.33)).add(small.r.oneMinus().mul(0.22)).toVar();
        const near = float(1).sub(length(from).div(wide));
        const amount = smoothstep(0.08, 0.72, near.add(lumps.sub(0.56).mul(mix(float(2.5), float(1.5), f.column))))
            .mul(smoothstep(0.55, 1.55, up.add(lumps.sub(0.5).mul(mix(float(1.1), float(0.5), f.column)))).oneMinus());
        // a dust devil is densest where it lifts the dust, and thins out as it widens
        // (a tornado's debris is thickest near the ground too, where it is torn loose)
        const across = mix(size.mul(up.clamp(0, 1.2).mul(0.85).add(0.42)), wide.mul(up.clamp(0, 1).mul(0.9).add(0.75)), f.column);
        return vec2(amount.mul(f.dust).mul(2.1).div(max(across, 1)).mul(smoothstep(-0.12, 0.0, up)), lumps);
    };

    /** a stride that cannot step over the tube or over the debris */
    const stride = (p, d, pixel) => {
        const y = p.y.sub(f.foot.y), h = y.div(f.height);
        const R = shape.radius(h), inside = max(R.mul(0.14), pixel.mul(1.5)).max(1.2);
        const toTube = max(d.sub(R.mul(0.9)).mul(0.72), inside);
        // the debris reaches 1.6 of its radius out and 1.7 of its height up
        const above = y.sub(f.dustHeight.mul(1.7)), beside = d.add(R).sub(f.dustRadius.mul(1.6));
        const toDust = max(max(above, beside).mul(0.9), f.dustRadius.mul(0.11));
        return min(toTube, f.dust.greaterThan(0.001).select(toDust, float(1e5)));
    };

    return { uniforms: f, shape, around, span, distance, body, extinction, debris, stride };
}
