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

/** The page's one mist, shared by the sky, the weather and the host's fog. */
export function sharedGroundMist(T) {
    const store = globalThis.__eanpaGroundMist ??= new WeakMap();
    if (!store.has(T.Vector3)) store.set(T.Vector3, makeGroundMist(T));
    return store.get(T.Vector3);
}

export function makeGroundMist(T) {
    const { uniform, Fn, vec3, vec4, float, exp, max, min, mix, pow, dot, abs, clamp, select, smoothstep } = T;
    const shared = (value) => { const node = uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    const u = {
        thickness: shared(0),                       // extinction per metre at the ground
        top: shared(400),                           // height over which it thins to 1/e (m)
        ground: shared(0),                          // height of the ground it lies on (m)
        color: shared(new T.Vector3(0.6, 0.65, 0.7)),
        glow: shared(new T.Vector3(0, 0, 0)),       // extra light looking toward the sun or moon
        glowDir: shared(new T.Vector3(0, 1, 0)),
        lift: shared(0.25),                         // how much brighter it is overhead than along the ground
        banks: shared(0),                           // 0 even .. 1 in drifting banks
        drift: shared(new T.Vector2(0, 0)),         // how far the banks have moved (m)
        shade: shared(0),                           // metres of air around the viewer that stand under a dark deck
        shadeLight: shared(1),                      // light in that air, as a share of the horizon's
        flash: shared(new T.Vector3(0, 0, 0)),      // light a lightning channel throws into the rain
        flashWay: shared(new T.Vector2(1, 0)),      // unit direction to it, x z
        gloom: shared(new T.Vector3(1, 0, 0)),      // x, y: unit direction to a coming storm (x z), z: how dark the air below it is
        // The host's haze has the colour of the sky behind it, which differs all around:
        // share = even + turn * c + bend * c * c, c the cosine of the angle from the sun's side.
        sunSide: shared(new T.Vector2(1, 0)), even: shared(new T.Vector3(1, 1, 1)), turn: shared(new T.Vector3(0, 0, 0)), bend: shared(new T.Vector3(0, 0, 0)),
        // A front: mist only behind an upright plane that moves with the wind.
        // x, z: unit direction it moves in, y: its place along that, w: 1 = on
        front: shared(new T.Vector4(1, 0, 0, 0)),
    };
    /** the part of a segment that lies behind the front, 0..1 */
    const behind = (origin, dir, distance) => {
        const a = origin.x.mul(u.front.x).add(origin.z.mul(u.front.z)).sub(u.front.y);   // metres ahead of it
        const b = dir.x.mul(u.front.x).add(dir.z.mul(u.front.z));
        const safe = select(abs(b).lessThan(1e-4), float(1e-4), b), crossing = a.negate().div(safe);
        const enters = select(b.lessThan(-1e-4), max(distance.sub(crossing), 0), float(0));
        const leaves = select(b.greaterThan(1e-4), min(crossing, distance), distance);
        const inside = select(a.greaterThan(0), enters, leaves).div(max(distance, 1e-3));
        return mix(float(1), clamp(inside, 0, 1), u.front.w);
    };
    // Slow banks from a few folded waves: no texture, because every material
    // of the scene evaluates this and many have none to spare.
    const bank = (origin, dir, distance) => {
        const p = origin.xz.add(dir.xz.mul(min(distance, 95))).sub(u.drift).toVar();
        const a = T.sin(p.x.div(41).add(T.sin(p.y.div(57)).mul(1.9))), b = T.sin(p.y.div(47).add(T.sin(p.x.div(73).add(1.3)).mul(2.1)));
        const c = T.sin(p.x.add(p.y).div(19).add(a.mul(1.2)));
        return float(1).add(a.mul(b).mul(0.45).add(c.mul(0.13)).mul(u.banks));
    };

    /** Optical depth from `origin` along `dir` over `distance` metres. */
    const depth = (origin, dir, distance) => {
        const start = exp(max(origin.y.sub(u.ground), -40).div(u.top).negate());
        const x = distance.mul(dir.y).div(u.top).toVar();
        // (1 - e^-x) / x, with its series near level rays
        const mean = select(abs(x).lessThan(1e-3), float(1).sub(x.mul(0.5)),
            float(1).sub(exp(clamp(x, -30, 60).negate())).div(select(abs(x).lessThan(1e-3), float(1), x)));
        return u.thickness.mul(start).mul(distance).mul(mean).mul(bank(origin, dir, distance)).mul(behind(origin, dir, distance));
    };
    /** ... to the end of the sky */
    const skyDepth = (origin, dir) => {
        const start = exp(max(origin.y.sub(u.ground), -40).div(u.top).negate());
        return u.thickness.mul(start).mul(u.top).div(max(dir.y, 0.0015)).mul(bank(origin, dir, float(95)))
            // seen from outside, a front's own wall is drawn by dust_front.js
            .mul(mix(float(1), smoothstep(-60, 20, origin.x.mul(u.front.x).add(origin.z.mul(u.front.z)).sub(u.front.y)).oneMinus(), u.front.w));
    };
    /** Colour of the mist itself in a direction. */
    /** the air under a coming storm lies in its shade: 1 in the open .. 0.4 below it */
    const shaded = (dir) => smoothstep(-0.25, 0.85, dot(dir.xz, u.gloom.xy).div(max(dir.xz.length(), 1e-3))).mul(u.gloom.z).mul(-0.6).add(1);
    const around = (dir) => { const c = dot(dir.xz, u.sunSide).div(max(dir.xz.length(), 1e-3)); return u.even.add(u.turn.mul(c)).add(u.bend.mul(c).mul(c)).max(0); };
    const light = (dir) => {
        const toward = max(dot(dir, u.glowDir), 0);
        // Rain and mist round a line of light: (pi - a) / sin a, with a the angle beside it.
        const flat = max(dir.xz.length(), 1e-3), a = T.acos(clamp(dot(dir.xz, u.flashWay).div(flat), -1, 1)), s = T.sin(a);
        const halo = float(Math.PI).sub(a).div(T.sqrt(s.mul(s).add(0.0081))).mul(max(dir.y, 0).mul(-0.9).add(1).max(0.1));
        return u.color.mul(shaded(dir)).mul(max(dir.y, 0).mul(u.lift).add(1)).add(u.glow.mul(pow(toward, 9).mul(0.55).add(pow(toward, 90).mul(0.9)))).add(u.flash.mul(halo));
    };
    /** Coverage of the mist and the light it sends, for `all` of optical depth of which `near` lies in the shade. */
    const lit = (dir, near, all) => {
        const first = exp(min(near, all).negate()).toVar(), cover = float(1).sub(exp(all.negate())).toVar();
        return vec4(light(dir).mul(first.oneMinus().mul(u.shadeLight).add(cover.sub(first.oneMinus()))), cover);
    };
    /** Mist in front of something at a distance: premultiplied colour and coverage. */
    const veil = (origin, dir, distance) => lit(dir, depth(origin, dir, min(distance, u.shade)), depth(origin, dir, distance));
    /** Mist over the sky: premultiplied colour and coverage, for a ray that never lands. */
    const overSky = (origin, dir) => {
        return lit(dir, depth(origin, dir, u.shade.div(max(dir.xz.length(), 0.05))), skyDepth(origin, dir)).mul(smoothstep(-0.02, 0.0, dir.y));
    };
    /**
     * Fog for ordinary materials: a host's own exponential-squared haze (colour
     * and density nodes or values) with the mist in front of and behind it.
     */
    const fogNode = ({ color = vec3(0.7, 0.68, 0.6), density = float(0) } = {}) => {
        const amount = Fn(() => {
            const to = T.positionWorld.sub(T.cameraPosition).toVar();
            const distance = max(to.length(), 1e-3).toVar(), dir = to.div(distance).toVar();
            const haze = distance.mul(density);
            const throughHaze = exp(haze.mul(haze).negate()).toVar();
            const veil = lit(dir, depth(T.cameraPosition, dir, min(distance, u.shade)), depth(T.cameraPosition, dir, distance)).toVar();
            const throughMist = veil.a.oneMinus().toVar();
            const both = throughHaze.mul(throughMist);
            // The mist lies on the ground around the viewer, so it hides the haze
            // of the distance behind it, not the other way round.
            const far = throughHaze.oneMinus().mul(throughMist), near = throughMist.oneMinus();
            const tint = vec3(color).mul(around(dir)).mul(shaded(dir)).mul(far).add(veil.rgb), weight = far.add(near);
            return vec4(tint.div(max(weight, 1e-4)), both.oneMinus());
        })().toVar();
        return T.fog(amount.rgb, amount.a);
    };
    return {
        uniforms: u, depth, skyDepth, light, veil, overSky, fogNode,
        /** visibility in metres (Infinity = none), top in metres, colour as [r, g, b] */
        set({ visibility, top, ground, color, glow, direction, lift, banks, drift, shade, shadeLight, flash, flashWay, gloom, around } = {}) {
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
            if (flash) u.flash.value.set(...flash);
            if (flashWay) u.flashWay.value.set(...flashWay);
            if (gloom) u.gloom.value.set(...gloom);
            if (around) {        // [toward, beside, away] the sun, each as a share of the haze's own colour
                const [to, side, from] = around.shares;
                u.sunSide.value.set(...around.way); u.even.value.set(...side);
                u.turn.value.set(...to.map((v, i) => (v - from[i]) / 2)); u.bend.value.set(...to.map((v, i) => (v + from[i]) / 2 - side[i]));
            }
        },
        get visibility() { return u.thickness.value > 1e-9 ? 3.912 / u.thickness.value : Infinity; },
    };
}
