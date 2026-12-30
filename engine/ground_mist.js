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
        // A front: mist only behind an upright plane that moves with the wind.
        // x, z: unit direction it moves in, y: its place along that, w: 1 = on
        front: shared(new T.Vector4(1, 0, 0, 0)),
        // The rain of a storm that is on its way (rain_curtain.js): its line as in `front`, how bright the horizon is that
        // lights it, the light of the shaded air before it, over how many metres that air turns pale, and the size of clouds here.
        curtain: shared(new T.Vector4(1, 0, 0, 0)), curtainGrey: shared(0.5), curtainAir: shared(new T.Vector3(0.2, 0.2, 0.2)), curtainHaze: shared(34000), curtainUnit: shared(1), curtainTime: shared(0),
    };
    const curtain = makeRainCurtain(T, { front: u.curtain, unit: u.curtainUnit, time: u.curtainTime });
    /** The rain of a coming storm before something at a distance: how much it covers, and its colour as it is seen through the air in front of it. */
    const rainBefore = (origin, dir, distance) => {
        const it = curtain.along(origin, dir, distance), clear = exp(vec3(0.62, 0.86, 1.40).mul(it.distance.div(u.curtainHaze)).negate()).toVar();
        return { ...it, cover: exp(it.depth.negate()).oneMinus().toVar(), color: curtain.light(it.dense, dir.y, u.curtainGrey, it.inside).mul(clear).add(u.curtainAir.mul(clear.oneMinus())).toVar() };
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
    // (1 - e^-x) / x: the mean of what thins with height along a sloping ray, with its series near level ones
    const thinning = (x) => select(abs(x).lessThan(1e-3), float(1).sub(x.mul(0.5)),
        float(1).sub(exp(clamp(x, -80, 60).negate())).div(select(abs(x).lessThan(1e-3), float(1), x)));

    /** Optical depth from `origin` along `dir` over `distance` metres. */
    const depth = (origin, dir, distance) => {
        const start = exp(max(origin.y.sub(u.ground), -40).div(u.top).negate());
        const x = distance.mul(dir.y).div(u.top).toVar();
        return u.thickness.mul(start).mul(thinning(x)).mul(bank(origin, dir, distance)).add(lowBank(origin, dir, distance).mul(lowMean(origin, dir, distance)))
            .mul(distance).mul(behind(origin, dir, distance));
    };
    /** What share of it lies within the `first` metres. (The banks are left out: they would double the work for one soft border.) */
    const nearShare = (dir, distance, first) => {
        const x = distance.mul(dir.y).div(u.top), k = first.div(distance).toVar();
        return k.mul(thinning(x.mul(k))).div(max(thinning(x), 1e-4)).min(1);
    };
    /** ... to the end of the sky */
    const skyDepth = (origin, dir) => {
        const start = exp(max(origin.y.sub(u.ground), -40).div(u.top).negate());
        const rise = max(dir.y, 0.0015);
        return u.thickness.mul(start).mul(u.top).div(rise).mul(bank(origin, dir, min(u.top.div(rise), 400))).add(lowBank(origin, dir, min(float(LOW).div(rise), 400)).mul(lowAt(origin.y.sub(u.ground))).mul(float(LOW).div(rise)))
            // seen from outside, a front's own wall is drawn by dust_front.js
            .mul(mix(float(1), smoothstep(-60, 20, origin.x.mul(u.front.x).add(origin.z.mul(u.front.z)).sub(u.front.y)).oneMinus(), u.front.w));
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
            // (in clear air there is nothing to work out, and most days are clear)
            const veil = vec4(0).toVar();
            T.If(u.thickness.greaterThan(1e-9), () => {
                const all = depth(T.cameraPosition, dir, distance).toVar();
                veil.assign(lit(dir, all.mul(nearShare(dir, distance, min(distance, u.shade))), all));
            });
            const throughMist = veil.a.oneMinus().toVar();
            const both = throughHaze.mul(throughMist);
            // The mist lies on the ground around the viewer, so it hides the haze
            // of the distance behind it, not the other way round.
            const far = throughHaze.oneMinus().mul(throughMist);
            const tint = vec3(color).mul(around(dir)).mul(shaded(dir)).mul(far).add(veil.rgb).toVar(), left = both.toVar();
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
        uniforms: u, depth, skyDepth, light, veil, overSky, fogNode, rainBefore,
        /** visibility in metres (Infinity = none), top in metres, colour as [r, g, b] */
        set({ visibility, top, ground, color, glow, disc, direction, lift, banks, drift, shade, shadeLight, flash, flashWay, gloom, around } = {}) {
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
            u.thickness.value = u.banks.value = u.shade.value = u.front.value.w = u.curtain.value.w = 0;
            u.shadeLight.value = 1;
            u.glow.value.set(0, 0, 0);
            u.flash.value.set(0, 0, 0);
            u.gloom.value.set(1, 0, 0);
        },
    };
}
