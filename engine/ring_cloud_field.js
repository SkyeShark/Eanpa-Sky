// The weather of the ring's far side, drawn a few times a second into one picture that is laid around the ring:
// the sheet of far clouds and the shadows on land and sea read it, and the swell of the sea travels in its spare channels.
//
//   r  veils of high ice cloud, 0..1                 g  how deep the clouds are: below 0 none, 0.4 thick (their billows are added where it is read)
//   b  how far the swell is behind that of open water, in radians        a  how much of it arrives (see makeRingSwell)
//
// The ring has its own weather, whatever hangs over the viewer: lows that turn, some with an eye, each with a front that trails
// from it across the band, streets of small cumulus, veils, and dry countries where little of it is left. It all drifts around
// the ring. Only next to the viewer it takes the cover of the volumetric clouds, so that the two meet.

const whole = (x) => x - Math.floor(x), ramp = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const dice = (a, b) => whole(Math.sin(a * 127.1 + b * 311.7 + 11.3) * 43758.5453);
/** How many lows the ring has at a time, and how fast its weather drifts, in metres a second. */
export const RING_LOWS = 5, RING_DRIFT = 26;

/**
 * The lows of the ring at a time in seconds. They drift with the air, a fifth of the ring apart; each lives for some twenty minutes, then another takes its place.
 * around, across: its centre in turns of the sheet and shares of its width; size: metres; strong: 0..1; spin: how far it has turned
 * (radians); eye: 0..1; tail: where its front begins, as an angle; sense: which way it turns. (The viewer stands `start` turns before
 * the picture's edge: a low that comes over the viewer's own country dissolves and forms again beyond it.)
 */
export function ringLowsAt(t, around = 29657, start = -.25) {
    return Array.from({ length: RING_LOWS }, (_, i) => {
        const lives = 1150 + 300 * dice(i, 3), clock = t / lives + 0.42 + i * 0.13, life = Math.floor(clock), age = clock - life, own = (n) => dice(i + 1, life * 13 + n);
        const size = 205 + 95 * own(1), across = 0.36 + 0.28 * own(3) + 0.035 * Math.sin(t / 210 + i * 2), sense = i % 2 ? 1 : -1;
        const at = whole(i / RING_LOWS + 0.07 + (own(4) - 0.5) * 0.06 + 0.012 * Math.sin(t / 400 + i * 2.1) + RING_DRIFT * t / around), beside = Math.abs(whole(at - start + 0.5) - 0.5);
        return { around: at, across, size, strong: ramp(0, 0.14, age) * ramp(1, 0.84, age) * ramp(0.10, 0.19, beside), spin: 9.5 * t / size,
            eye: i % 2 ? 0 : 1, tail: (across < 0.5 ? 1 : -1) * (2.0 + 0.5 * own(5)), sense };
    });
}

/**
 * Lightning in those lows: for a moment one of their towers glows from inside. { around, across, size, strong }, strong = 0 most of the time.
 * Two or three strokes follow one another within a second, then it is dark for some seconds.
 */
export function ringLightningAt(t, lows, around = 29657, across = 940) {
    let best = { around: 0, across: 0.5, size: 100, strong: 0 };
    lows.forEach((low, i) => {
        const clock = t / 1.35 + i * 0.41, slot = Math.floor(clock), since = (clock - slot) * 1.35; if (dice(slot, i * 7 + 31) > 0.13) return;
        let light = 0; for (let k = 0; k < 3; k++) { const at = k * (0.09 + 0.16 * dice(slot, i + k * 5)); if (since >= at) light += Math.exp(-(since - at) / 0.075) * (k ? 0.55 : 1); }
        light *= low.strong * (0.5 + 0.5 * dice(slot, i + 90)); if (light <= best.strong) return;
        const angle = low.tail * low.sense + (dice(slot, i + 50) - 0.5) * 2.4, away = low.size * (0.35 + 0.95 * dice(slot, i + 60));
        best = { around: low.around + Math.cos(angle) * away / around, across: low.across + Math.sin(angle) * away / across, size: 45 + 65 * dice(slot, i + 70), strong: light };
    });
    return best;
}

/**
 * uniforms: displacement (how far the weather has drifted, in turns around and shares across), cover and dens (of the clouds over the
 * viewer). climates: { at, reach, dry, cold } as in ringworld.js, `at` in turns from the viewer; the picture begins `start` turns
 * from there. swell, repeat: see above. around, across: metres that the picture covers.
 */
export function makeRingCloudField(T, uniforms, time, { width = 2048, height = 64, refreshSeconds = .2, swell = null, repeat = 3, climates = [], start = -.25, around = 29657, across = 940 } = {}) {
    const { vec2, vec3, vec4, float, fract, floor, mix, smoothstep, uniform, max, abs, exp, log, cos, sin, length } = T;
    const target = new T.RenderTarget(width, height, { depthBuffer: false, generateMipmaps: true, type: T.HalfFloatType, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter });
    target.texture.name = 'ring-cloud-coverage'; target.texture.wrapS = T.RepeatWrapping;
    const ready = uniform(0).setGroup(T.renderGroup), captured = uniform(new T.Vector2()).setGroup(T.renderGroup);
    const place = Array.from({ length: RING_LOWS }, () => new T.Vector4(0, .5, 200, 0)), turning = Array.from({ length: RING_LOWS }, () => new T.Vector4(0, 0, 2, 1));
    const uPlace = T.uniformArray(place), uTurning = T.uniformArray(turning), TURN = Math.PI * 2;

    const hash = (p) => { const a = fract(vec3(p.x, p.y, p.x).mul(.1031)), b = a.add(T.dot(a, vec3(a.y, a.z, a.x).add(33.33))); return fract(b.x.add(b.y).mul(b.z)); };
    /** smooth noise, 0..1, that repeats after `turns` cells around the ring */
    const noise = (p, turns) => {
        const i = floor(p).toVar(), f = fract(p), s = f.mul(f).mul(float(3).sub(f.mul(2))).toVar(), at = (x, y) => hash(vec2(T.mod(i.x.add(x), turns), i.y.add(y)));
        return mix(mix(at(0, 0), at(1, 0), s.x), mix(at(0, 1), at(1, 1), s.x), s.y);
    };
    const square = (x) => x.mul(x);

    /** The weather at a place of the picture: x veils, y depth of the clouds. */
    const weather = (at) => {
        const air = at.sub(uniforms.displacement).toVar(), turn = at.x.sub(start), beside = abs(fract(turn.add(.5)).sub(.5)).toVar();
        // cells: n around the ring and as wide as long; push: metres that they are pushed aside
        const cells = (n, off = 0, push = null) => { let p = air.mul(vec2(n, n * across / around)).add(vec2(0, off)); if (push) p = p.add(push.mul(n / around)); return noise(p, n); };
        const push = vec2(cells(46, 3.7), cells(46, 9.1)).sub(.5).mul(320).toVar();
        const broad = cells(9, 1.3).mul(.55).add(cells(23, 5.9, push).mul(.45)).toVar();
        // (The sizes slide past each other, a metre or three in a second: so the shapes change while they drift.)
        const fine = cells(64, time.mul(.003).add(2.1), push).mul(.40).add(cells(133, time.mul(-.011).add(7.7), push).mul(.28)).add(cells(278, time.mul(.027), push).mul(.19)).add(cells(560, time.mul(-.06).add(4.4), push).mul(.13)).toVar();
        // Countries: over dry ones the air sinks and few clouds form.
        let damp = float(0);
        for (const c of climates) { const off = fract(turn.sub(c.at).add(.5)).sub(.5); damp = damp.add(exp(square(off.div(c.reach * 1.2)).negate()).mul(Math.max(0, c.cold) * .08 - c.dry * .20)); }
        const moist = broad.sub(.5).mul(1.45).add(damp).sub(.16).toVar();
        // (No deck closes for long: the thicker it gets, the more it breaks up into cells.)
        const open = moist.sub(max(moist.sub(.02), 0).mul(.62)).add(fine.sub(.5).mul(smoothstep(-.05, .25, moist).mul(.75).add(1.05))).toVar();
        // Streets: small cumulus in rows along the wind, where the air is neither dry nor closed.
        const rows = sin(air.y.mul(TURN * across / 112).add(push.y.mul(.021)).add(air.x.mul(TURN * 9)));
        const depth = open.add(rows.mul(.11).mul(smoothstep(-.34, -.12, open)).mul(smoothstep(-.02, .14, open).oneMinus())).toVar();
        // Veils: strands of ice that the wind aloft combs, in some countries of the air and not in others.
        const strand = noise(vec2(air.x.mul(84), air.y.mul(12).add(push.y.mul(.014)).add(sin(air.x.mul(TURN * 11)).mul(1.1))), 84).mul(.62).add(noise(vec2(air.x.mul(230), air.y.mul(41).add(push.y.mul(.05)).add(sin(air.x.mul(TURN * 11)).mul(3.8))), 230).mul(.38));
        const ice = smoothstep(.46, .78, strand).mul(smoothstep(.50, .68, cells(19, 8.3, push))).mul(fine.mul(.9).add(.15)).mul(.62).toVar();

        // The nearest low: q, metres from its centre.
        const near = float(9).toVar(), q = vec2(1, 0).toVar(), how = vec4(0, 0, 2, 1).toVar(), what = vec4(0, .5, 200, 0).toVar();
        for (let i = 0; i < RING_LOWS; i++) {
            const low = uPlace.element(i), off = vec2(fract(at.x.sub(low.x).add(.5)).sub(.5).mul(around), at.y.sub(low.y).mul(across)).toVar(), away = length(off).div(max(low.z, 1)).toVar();
            T.If(away.lessThan(near).and(low.w.greaterThan(0)), () => { near.assign(away); q.assign(off); how.assign(uTurning.element(i)); what.assign(low); });
        }
        T.If(near.lessThan(7), () => {
            // (its picture is turned over where it turns the other way)
            const angle = T.atan(q.y.mul(how.w), q.x).toVar(), wound = log(near.add(.14)).mul(2.5).toVar(), arm = angle.add(wound).sub(how.x).toVar(), i = what.z.mul(.37);
            const streaks = noise(vec2(arm.mul(9 / TURN), log(near.add(.05)).mul(2.4).add(i)), 9).mul(.62).add(noise(vec2(arm.mul(22 / TURN), log(near.add(.05)).mul(8).add(i.mul(1.7))), 22).mul(.38)).toVar();
            const arms = cos(arm.mul(2)).mul(.5).add(.5).toVar(), inner = smoothstep(.25, 1.15, near).oneMinus().toVar(), outer = smoothstep(.25, .80, near);
            const eye = smoothstep(.10, .20, near.add(streaks.sub(.5).mul(.05))).oneMinus().mul(how.y).toVar();
            const low = inner.mul(.80).add(arms.sub(.40).mul(outer.mul(.80).add(.08))).add(streaks.sub(.5).mul(.66)).add(fine.sub(.5).mul(outer.mul(.55).add(.45))).sub(.25).sub(eye.mul(1.6));
            depth.assign(mix(depth, low, smoothstep(1.2, 2.2, near).oneMinus().mul(what.w)));
            // Its front trails behind it, a long bow of towers across the band: a sharp edge ahead, ragged behind. beyond: metres before it.
            const bow = angle.sub(how.z).add(log(near.add(.14)).mul(.80)), beyond = fract(bow.div(TURN).add(.5)).sub(.5).mul(TURN).mul(near).mul(what.z).add(push.y.mul(.15)).toVar();
            const front = smoothstep(-210, -20, beyond).mul(smoothstep(14, 60, beyond).oneMinus()).mul(smoothstep(.55, 1.05, near)).mul(smoothstep(3.4, 6.6, near).oneMinus()).mul(what.w);
            depth.assign(mix(depth, max(depth, fine.sub(.5).mul(1.7).add(.24)), front));
            // Behind it the air is clear, and ahead of it ice clouds stream out.
            const wide = smoothstep(.8, 1.4, near).mul(smoothstep(3, 6, near).oneMinus()).mul(what.w).toVar();
            depth.subAssign(smoothstep(-520, -190, beyond).mul(smoothstep(-190, -90, beyond).oneMinus()).mul(wide).mul(.13));
            ice.assign(max(ice, smoothstep(.9, 2.3, near).oneMinus().mul(smoothstep(.30, .72, streaks)).mul(.62).mul(what.w).mul(eye.oneMinus())));
            ice.assign(max(ice, smoothstep(20, 70, beyond).mul(smoothstep(120, 280, beyond).oneMinus()).mul(smoothstep(.35, .75, fine)).mul(wide).mul(.55)));
        });
        // Beside the viewer the cover is that of the clouds overhead. (No straight line across the band: the border runs in and out.)
        const same = smoothstep(.078, .130, beside.add(broad.sub(.5).mul(.075)).add(fine.sub(.5).mul(.05))).oneMinus().toVar(), here = broad.mul(.62).add(fine.mul(.56)).add(uniforms.cover.mul(.85)).add(uniforms.dens.min(1).mul(.10)).sub(1.41);
        return vec2(ice.mul(same.oneMinus()), mix(depth, here, same));
    };

    const material = new T.MeshBasicNodeMaterial({ toneMapped: false, fog: false });
    material.fragmentNode = T.Fn(() => {
        const at = T.uv(), sky = weather(at).toVar(), sea = swell ? T.texture(swell, at.mul(vec2(repeat, 1))).level(0) : vec4(0, 1, 0, 1);
        return vec4(sky.x, sky.y, sea.x, sea.y);
    })();
    const quad = new T.QuadMesh(material), context = T.context({}), stats = { width, height, refreshSeconds, captures: 0, lastTime: null };
    let disposed = false, last = -Infinity;
    const field = {
        stats, target, material, weather, lows: [],
        /** The far weather at a place of the sheet, carried on with the wind since it was drawn: x veils, y depth. */
        sample(uv) { return T.texture(target.texture, uv.sub(uniforms.displacement.sub(captured))).rg.mul(ready).sub(vec2(0, ready.oneMinus())); },
        /** The swell at a place of the band, turns from the viewer and across: how far it is behind (radians), how much of it arrives. */
        swell: (uv) => T.texture(target.texture, uv).level(0).ba,
        /** Where the lows are at a time, in seconds. (Drawing the picture asks for it by itself.) */
        update(t) {
            field.lows = ringLowsAt(t, around, start);
            field.lows.forEach((low, i) => { place[i].set(low.around, low.across, low.size, low.strong); turning[i].set(low.spin % TURN, low.eye, low.tail * low.sense, low.sense); });
        },
        async prepare(renderer, t, force = false) {
            if (disposed || (!force && t >= last && t - last < refreshSeconds)) return false;
            const state = T.RendererUtils.saveRendererState(renderer), previousContext = renderer.contextNode; field.update(t);
            try {
                renderer.contextNode = context; renderer.setMRT(null); renderer.setRenderTarget(target);
                await quad.renderAsync(renderer); captured.value.copy(uniforms.displacement.value);
                ready.value = 1; last = t; stats.lastTime = t; stats.captures++;
            } finally { renderer.contextNode = previousContext; T.RendererUtils.restoreRendererState(renderer, state); }
            return true;
        },
        dispose() { if (disposed) return; disposed = true; ready.value = 0; material.dispose(); target.dispose(); },
    };
    return field;
}
