// RED GIANT + PLANETARY SHIELD — a sky-element SYSTEM (no scene geometry).
// A living red giant that rides the sky's sun through the day cycle (celestial
// hook → visible sky, metal/puddle reflections, and the light map from ONE
// function), plus a hex-cell radiation shield above the clouds: a calendar of
// eruptions on the star, and radiation hits arriving on the shield as expanding
// rings of whole-hexagon activations — more and harder hits while an arc peaks.
//
// The star. Its light is one number per point, the heat, turned into colour the way
// a glowing gas does it: red first, then gold, blue last (`glow`). The heat comes
// from two or three looks into the noise volumes that also shape the clouds: a few huge
// cells with bright middles and dark lanes, smaller ones inside them, granules
// inside those, every lane frayed by the next smaller size. All of it is a point on
// a slowly turning ball, so what drifts toward the limb is foreshortened there.
// Spots comb the surface around them; arcs of fire stand on the limb and over the
// spots. What does not depend on the pixel (turning, boiling, which arcs stand and
// how high) is worked out once a frame in update().
//
// Usage (three phases — load this browser engine module first; the celestial
// must exist BEFORE the sky):
//   const rg = await globalThis.makeRedGiant({ opts: { shield: true } });
//   const sky = await globalThis.makeSkySystem({ scene, textures, opts: {
//       celestial: rg.celestial, paletteTint: rg.paletteTint, ... } });
//   rg.attach({ scene, sky });
//   // per frame, after sky.update(t):
//   rg.update(t);
// opts: angularRadius (rad, default 0.28 ≈ 32° disc), granScale (52: larger = smaller granules),
//       plasmaSpeed (0.5), shield (true), hexScale (22), shieldRadius (21000), flares (slot array)
import { cloudShapeTextures } from './cloud_shapes.js';

globalThis.makeRedGiant = async function ({ opts = {} } = {}) {
    const T3 = THREE;
    const {
        vec2, vec3, vec4, float, uniform, mix, smoothstep, dot, pow, cross, If, Loop,
        max: tmax, fract, floor, sin, exp, abs, length, normalize, sqrt, step,
    } = T3;

    // ---- star state (JS-driven; update() makes the giant ride the sun) ----
    const uStarDir = uniform(new T3.Vector3(0, 0.42, -0.86).normalize());
    const uStarRight = uniform(new T3.Vector3(1, 0, 0));
    const uStarUp = uniform(new T3.Vector3(0, 1, 0));
    const uStarT = uniform(0);
    const uBurstK = uniform(0);          // live max flare envelope
    const STAR_R = opts.angularRadius ?? 0.28;
    const SIN_R = Math.sin(STAR_R);
    const SMALL = 1.25 * (opts.granScale ?? 52) / 52;            // small cells: repeats of their volume over a radius
    const SPEED = (opts.plasmaSpeed ?? 0.5) / 0.5;

    // Eruptions. Every slot has a calendar of its own: `rate` cycles a second, about half of them
    // empty. Without `center` its arcs stand on the limb at the angle `th`; with one they stand
    // over a group of spots that starts there and is carried along by the turning star.
    // JS-authored constants, so the SAME deterministic schedule drives the arcs and the shield.
    const FLARES = opts.flares ?? [
        { th: 0.7, rate: 0.030, ph0: 0.13, wide: 0.17, high: 0.28 },
        { th: 2.3, rate: 0.041, ph0: 0.55, wide: 0.12, high: 0.20 },
        { th: 3.5, rate: 0.026, ph0: 0.82, wide: 0.23, high: 0.19 },
        { th: 4.6, rate: 0.037, ph0: 0.30, wide: 0.14, high: 0.33 },
        { th: 5.7, rate: 0.033, ph0: 0.68, wide: 0.11, high: 0.16 },
        { th: 1.0, rate: 0.014, ph0: 0.32, center: [.36, .30] },
        { th: 2.1, rate: 0.019, ph0: 0.66, center: [-.42, .04] },
        { th: 0.3, rate: 0.012, ph0: 0.10, center: [.10, -.50] },
    ];
    const flareEnv = (f, t) => {
        const ph = (t * f.rate + f.ph0) % 1;
        const cyc = Math.floor(t * f.rate + f.ph0);
        const act = ((Math.sin(cyc * 12.9898 + f.th * 78.233) * 43758.5453) % 1 + 1) % 1 > 0.45 ? 1 : 0;
        return Math.pow(Math.sin(Math.PI * Math.min(ph * 1.3, 1)), 2) * act;
    };
    const ramp = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
    const chance = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

    // ---- what moves on the star, once a frame for all pixels ----
    const uTurn = uniform(new T3.Matrix3());                     // from the face as it is seen to the star's own frame
    const uBoil = uniform(new T3.Vector4());                     // how far large cells, small ones, corona and fringe have moved through their noise (0..1)
    const uSway = uniform(new T3.Vector2());                     // two slow angles that bend the whole pattern
    const uTanHalfFov = uniform(0.6);
    const vectors = (n) => Array.from({ length: n }, () => new T3.Vector4());
    // an arc: (foot of its axis x, y, half width, height), (across, up as rows of a matrix), (strength, 1 on the limb, lean, seed)
    const arcData = vectors(Math.max(1, FLARES.length) * 3), uArcs = T3.uniformArray(arcData, 'vec4'), uArcCount = uniform(0, 'int');
    // a spot: (x, y on the face, radius, strength)
    const GROUP = [[-1.2, 0, 1], [1.2, 0.35, 0.55]];             // a large one and a smaller one that follows it
    const spotData = vectors(Math.max(1, FLARES.length * GROUP.length)), uSpots = T3.uniformArray(spotData, 'vec4'), uSpotCount = uniform(0, 'int');
    const TILT = 0.35, TURN = 0.002;                             // lean of the star's axis, its turning (radians a second)
    const axis = new T3.Vector3(Math.sin(TILT), Math.cos(TILT), 0), turning = new T3.Matrix4();
    /** Where a group of spots stands on the face at a time and how strong it is. Each lives some ten minutes, then the next one comes up elsewhere. */
    const groupAt = (f, t) => {
        const life = 640, age = t / life + f.ph0, n = Math.floor(age), k = age - n;
        const x = f.center[0] + (chance(n, f.ph0 + 1) - 0.5) * (n ? 0.4 : 0), y = f.center[1] + (chance(n, f.ph0 + 2) - 0.5) * (n ? 0.3 : 0);
        const place = new T3.Vector3(x, y, Math.sqrt(Math.max(0.05, 1 - x * x - y * y))).normalize();
        place.applyMatrix4(turning.makeRotationAxis(axis, -(k - f.ph0) * life * TURN));
        const rise = Math.min(1, k / 0.12) * Math.min(1, (1 - k) / 0.2);
        return { place, strength: rise * rise * (3 - 2 * rise) };
    };
    const across = new T3.Vector3(), beside = new T3.Vector3();
    const moveStar = (t) => {
        turning.makeRotationAxis(axis, t * TURN); uTurn.value.setFromMatrix4(turning);
        const part = (v) => v - Math.floor(v);
        uBoil.value.set(part(t * 0.0016 * SPEED), part(t * 0.008 * SPEED), part(t * 0.006 * SPEED), part(t * 0.03 * SPEED));
        uSway.value.set(t * 0.031 * SPEED % (Math.PI * 2), t * 0.027 * SPEED % (Math.PI * 2));
        let arcs = 0, spots = 0, most = 0;
        const boost = Number(opts.flareBoost ?? 0);              // lookdev: hold the first arc at its peak
        FLARES.forEach((f, i) => {
            const group = f.center ? groupAt(f, t) : null, cycle = Math.floor(t * f.rate + f.ph0), own = (k) => chance(cycle + i * 17, k);
            const force = flareEnv(f, t), env = Math.max(force, i === 0 ? boost : 0) * (group ? group.strength * ramp(0.1, 0.3, group.place.z) : 1);
            most = Math.max(most, force);
            if (group && group.place.z > 0.05 && group.strength > 0.01) for (const [along, off, size] of GROUP) {
                const turn = f.th + 0.4, r = 0.085 * (0.8 + 0.4 * chance(i, 5)), x = group.place.x + (Math.cos(turn) * along - Math.sin(turn) * off) * r, y = group.place.y + (Math.sin(turn) * along + Math.cos(turn) * off) * r;
                if (x * x + y * y < 0.98) spotData[spots++].set(x, y, r * size, group.strength);
            }
            if (env < 5e-4) return;
            // no two eruptions of one place are alike
            const wide = (f.wide ?? 0.14) * (0.8 + 0.4 * own(2)) * (0.75 + 0.25 * env), high = (f.high ?? 0.20) * (0.75 + 0.5 * own(3)) * (0.25 + 0.75 * env);
            const [a, b, c] = [0, 1, 2].map((k) => arcData[arcs * 3 + k]);
            if (group) {
                // the plane of the arcs stands on the ball and leans over, so from above they are seen open
                across.set(0, 1, 0).cross(group.place).normalize(); beside.copy(group.place).cross(across);
                const turn = f.th + 0.4, w = across.clone().multiplyScalar(Math.cos(turn)).addScaledVector(beside, Math.sin(turn)), up = group.place.clone().addScaledVector(group.place.clone().cross(w), own(4) < 0.5 ? -0.8 : 0.8);
                const det = w.x * up.y - w.y * up.x || 1e-3;
                a.set(group.place.x, group.place.y, wide, high); b.set(up.y / det, -up.x / det, -w.y / det, w.x / det); c.set(Math.sqrt(env), 0, 0, own(5));
            } else {
                const th = f.th + (own(1) - 0.5) * 0.5, x = Math.cos(th), y = Math.sin(th);
                a.set(x * 0.985, y * 0.985, wide, high); b.set(-y, x, x, y); c.set(Math.sqrt(env), 1, (own(4) - 0.5) * 0.6, own(5));
            }
            arcs++;
        });
        uArcCount.value = arcs; uSpotCount.value = spots; uBurstK.value = most;
    };

    // ---- the star's light ----
    const shapes = cloudShapeTextures(T3), broad = T3.texture3D(shapes.billows), small = T3.texture3D(shapes.detail);
    const pixelOf = () => uTanHalfFov.mul(2 / SIN_R).div(T3.screenSize.y);          // one pixel in radii of the star
    /** 1 where something of this size (in radii) can be seen, 0 where it falls below a pixel */
    const seen = (size, pixel) => smoothstep(1.2, 3.2, float(size).div(pixel));
    /** heat to colour: 0.25 deep ember, 0.7 orange, 1 gold, 1.5 white gold */
    const glow = (heat) => { const h = tmax(heat, 1e-3).toVar(); return vec3(2.5, 0.60, 0.075).mul(vec3(pow(h, 1.5), pow(h, 2.5), pow(h, 4.2))); };
    const bell = (x) => exp(x.mul(x).negate());
    const lane = (from, to, v, depth) => float(1).sub(smoothstep(from, to, v).mul(depth));

    /** The heat of the surface at a place of the face; mu: cosine of the slant it is seen at. */
    const surface = (face, mu, pixel) => {
        const at = vec3(face, mu).toVar(), q = vec3(at).toVar(), depth = float(-9).toVar(), plage = float(0).toVar();
        // Around a spot everything is combed: the streaks of a ring beside it run in to its middle, turned a little.
        Loop({ start: 0, end: uSpotCount, type: 'int' }, ({ i }) => {
            const s = uSpots.element(i).toVar(), r = s.z, k = s.w, middle = vec3(s.xy, sqrt(tmax(dot(s.xy, s.xy).oneMinus(), 0))).toVar(), way = at.sub(middle).toVar(), d = length(way).toVar();
            If(d.lessThan(r.mul(5)), () => {
                const ring = r.mul(1.6), out = pow(d.mul(d).mul(d).add(ring.mul(ring).mul(ring)), 1 / 3).div(tmax(d, r.mul(0.02))).sub(1);
                q.addAssign(way.mul(out).add(cross(way, middle).mul(0.6).mul(bell(d.div(r.mul(1.9))))).mul(k));
                depth.assign(tmax(depth, d.div(r).oneMinus().sub(k.oneMinus().mul(0.5))));
                plage.assign(tmax(plage, bell(d.sub(r.mul(2.1)).div(r.mul(1.1))).mul(k)));
            });
        });
        const p = uTurn.mul(q).toVar();
        p.addAssign(sin(vec3(p.y.mul(3.1).add(p.z.mul(2.3)).add(uSway.x), p.z.mul(2.7).add(p.x.mul(3.3)).sub(uSway.y).add(1.7), p.x.mul(2.9).add(p.y.mul(2.1)).add(4.1)))
            .add(sin(vec3(p.z.mul(6.7).sub(p.x.mul(5.1)).add(1.3), p.x.mul(6.1).add(p.y.mul(5.3)).add(0.4), p.y.mul(7.1).sub(p.z.mul(4.7)).add(2.2))).mul(0.5)).mul(0.07));
        const A = broad.sample(p.mul(0.45).add(vec3(0.33, 0.71, uBoil.x.add(0.17)))).level(0).toVar();
        const pushed = vec3(A.r.add(A.g).sub(1), A.b.sub(A.r), A.a.sub(0.5)).mul(0.06);
        const C = small.sample(p.mul(SMALL).add(pushed).add(vec3(0.3, 0.1, uBoil.y))).level(0).toVar();
        // (distances to the nearest of many points: 0 in the middle of a cell, 1 in the creases between; below a pixel only their mean is left)
        const clear = vec3(seen(0.2 / SMALL, pixel), seen(0.09 / SMALL, pixel), seen(0.043 / SMALL, pixel)), low = vec3(0.5).sub(C.rgb).mul(clear).toVar();
        const a = A.r, b = A.g.sub(0.5), c = A.b.sub(0.5), e = low.x.negate(), g = low.y.negate(), h = low.z.negate();
        const L0 = a.add(b.mul(0.34)).add(c.mul(0.20)).add(e.mul(0.12)).add(g.mul(0.08)).add(A.a.sub(0.5).mul(0.25)).toVar();
        const L1 = A.g.add(c.mul(0.34)).add(e.mul(0.22)).add(g.mul(0.12)).add(C.a.sub(0.5).mul(0.25)).toVar();
        const L2 = A.b.add(e.mul(0.32)).add(g.mul(0.22)).add(h.mul(0.12)).toVar();
        const heat = float(1.10).mul(L0.mul(-0.46).add(1.12)).mul(L1.mul(-0.18).add(1.08)).mul(L2.mul(-0.14).add(1.06))
            .mul(lane(0.51, 0.82, L0, 0.58)).mul(lane(0.60, 0.95, L1, 0.38)).mul(lane(0.60, 0.95, L2, 0.28))
            .mul(low.x.mul(0.34).add(1)).mul(low.y.mul(0.34).add(1)).mul(low.z.mul(0.28).add(1))
            .mul(smoothstep(0.12, 0.42, L0).oneMinus().mul(0.30).add(1)).toVar();
        // Where there are pixels for it, one size of granules more. It lives in the bright cells and dies out in the lanes.
        const grain = seen(0.018 / SMALL, pixel).toVar();
        If(grain.greaterThan(0), () => {
            const F = small.sample(p.mul(SMALL * 2.9).add(C.rgb.sub(0.5).mul(0.1)).add(vec3(0.7, 0.2, uBoil.y.mul(3)))).level(0).toVar();
            heat.mulAssign(float(0.5).sub(F.g).mul(0.40).add(float(0.5).sub(F.b).mul(0.34)).sub(smoothstep(0.6, 0.9, F.g).mul(0.10)).mul(grain).mul(smoothstep(0.25, 0.8, heat)).add(1));
        });
        // spots: the streaks grow darker toward a frayed, dark middle; beyond them stand bright threads
        If(depth.greaterThan(-0.9), () => {
            const streak = low.z.mul(0.50).add(low.y.mul(0.60)).add(low.x.mul(0.35)).toVar();
            const half = smoothstep(-0.30, 0.42, depth.sub(streak.mul(0.5))), core = smoothstep(0.34, 0.60, depth.sub(streak.mul(0.75)).add(b.mul(0.4)));
            heat.mulAssign(mix(float(1), streak.mul(0.75).add(0.62), half));
            heat.assign(mix(heat, streak.mul(0.16).add(0.24), core));
        });
        heat.mulAssign(smoothstep(0.25, 0.62, C.g.mul(0.6).add(C.b.mul(0.4))).oneMinus().mul(smoothstep(-0.25, 0.05, depth).oneMinus()).mul(plage).mul(0.45).add(1));
        // (where lane crosses lane it still glows)
        heat.assign(sqrt(heat.mul(heat).add(0.02)));
        // Toward the limb one looks into higher, cooler, evener layers: darker, redder, without lanes.
        return mix(float(0.80), heat, smoothstep(0, 0.55, mu)).mul(pow(mu, 0.7).mul(0.58).add(0.42));
    };

    /** a row of random heights along a line, smoothly joined */
    const h11 = (n) => { const v = fract(n.mul(0.1031)).toVar(); v.mulAssign(v.add(33.33)); v.mulAssign(v.add(v)); return fract(v); };
    const row = (x) => { const i = floor(x).toVar(), f = fract(x).toVar(); return mix(h11(i), h11(i.add(1)), f.mul(f).mul(f.mul(-2).add(3))); };
    // Three fans of threads share their feet and lean apart: [width, height, lean, shift, share, threads].
    // One strong arc carries each fan, finer threads lie inside it.
    const FANS = [[1.0, 1.0, -0.10, 0, 1.0, 9], [0.74, 0.72, 0.36, 0.10, 0.9, 7], [0.60, 0.88, -0.42, -0.10, 0.85, 7]];
    const TALLEST = 1 + 1.75 * Math.max(0.2, ...FLARES.map((f) => f.high ?? 0.2));       // no arc reaches farther from the middle of the star
    /** Arcs of fire near a place: x their threads, y the glow around them, z the heat of their feet. Far from all of them this costs a few lines. */
    const arcsAt = (face, rho, pixel) => {
        const sum = vec3(0).toVar();
        Loop({ start: 0, end: uArcCount, type: 'int' }, ({ i }) => {
            const a = uArcs.element(i.mul(3)).toVar(), b = uArcs.element(i.mul(3).add(1)).toVar(), c = uArcs.element(i.mul(3).add(2)).toVar();
            const p = face.sub(a.xy).toVar(), v = mix(dot(p, b.zw), rho.sub(0.985), c.y).toVar(), rise = tmax(v, 0).toVar(), u = dot(p, b.xy).sub(c.z.mul(rise)).toVar(), W = a.z, H = a.w;
            If(abs(u).lessThan(W.mul(1.7)).and(v.greaterThan(-0.1)).and(v.lessThan(H.mul(1.4))).and(dot(p, p).lessThan(1)), () => {
                const n = small.sample(vec3(u.mul(1.1).add(c.w), v.mul(1.1).add(0.3), c.w.add(uBoil.y))).level(0).toVar(), bend = smoothstep(0, 0.15, rise).mul(0.05).toVar();
                const x = u.add(n.r.sub(0.5).mul(bend)).toVar(), y = rise.add(n.a.sub(0.5).mul(bend)).toVar(), threads = float(0).toVar();
                for (const [wide, high, lean, shift, share, many] of FANS) {
                    const span = W.mul(wide).toVar(), U = x.sub(y.mul(lean)).sub(W.mul(shift)).div(span), V = y.div(H.mul(high)).toVar(), e = length(vec2(U, V)).toVar(), way = V.div(tmax(e, 1e-3)).oneMinus().toVar();      // 0 at the top, 1 at the feet
                    const s = e.mul(many).add(c.w.mul(50)).add(shift * 9).toVar(), thread = mix(float(0.5), row(s), seen(span.div(many), pixel)).mul(0.55).add(mix(float(0.5), row(s.mul(2.7).add(11)), seen(span.div(many * 2.7), pixel)).mul(0.45)).toVar();
                    const fine = smoothstep(0.22, 0.85, thread).toVar(), flow = row(way.mul(4).sub(uStarT.mul(0.35)).add(floor(s).mul(3.7))).mul(0.9).add(0.55);      // (matter runs down both legs)
                    const thick = tmax(pixel.div(span).mul(0.9), 0.085).toVar(), main = bell(e.sub(0.97).div(thick)).mul(0.085).div(thick), inner = smoothstep(0.35, 0.85, e).mul(smoothstep(0.95, 1.12, e).oneMinus());
                    threads.addAssign(main.mul(thread.mul(0.75).add(0.45)).add(inner.mul(fine.mul(fine).mul(flow).mul(0.95).add(0.07))).mul(way.mul(way).mul(1.15).add(0.36)).mul(share));
                }
                const foot = (side) => bell(u.sub(W.mul(side)).div(W.mul(0.30))).mul(bell(v.div(0.035)));
                sum.addAssign(vec3(threads.mul(smoothstep(-0.02, 0.015, v)), smoothstep(0.3, 1.35, length(vec2(x.div(W), y.div(H)))).oneMinus().mul(smoothstep(-0.02, 0.05, v)), foot(-0.8).add(foot(0.8)).mul(c.y.mul(0.8).add(0.2))).mul(c.x));      // (over spots they stand in the dark)
            });
        });
        return sum;
    };

    /** light of thin, hot gas: orange where there is little of it, gold where there is much */
    const fire = (x) => { const v = tmax(x, 1e-3).toVar(); return vec3(2.5, 0.75, 0.10).mul(vec3(pow(v, 1.2), pow(v, 1.7), pow(v, 2.6))); };
    /** what the air leaves of light from low down: less of all, least of the blue */
    const throughAir = (dir) => exp(vec3(0.045, 0.125, 0.25).mul(float(1).div(tmax(dir.y, 0).add(0.09)).sub(1).max(0)).negate());

    /**
     * The sky with the star in it. dir: any direction, col: the light of the sky there without
     * the star. That light is air in front of the star, so it stays; its blue does not, for this
     * air is lit by the star itself.
     */
    const shadeStar = (dir, col) => {
        const face = vec2(dot(dir, uStarRight), dot(dir, uStarUp)).div(SIN_R).toVar(), rho = length(face).toVar(), round = face.div(tmax(rho, 1e-3)).toVar(), pixel = pixelOf().toVar();
        const arcs = vec3(0).toVar(), beam = vec4(0.5).toVar(), light = vec3(0).toVar(), edge = smoothstep(0.984, 1.004, rho).oneMinus().toVar();
        If(rho.lessThan(TALLEST), () => { arcs.assign(arcsAt(face, rho, pixel)); });
        // (rays of the corona: farther out they are lost in its glow)
        If(rho.lessThan(2.6), () => { beam.assign(broad.sample(vec3(round.mul(1.45).add(vec2(0.2, 0.6)), rho.mul(0.16).sub(uBoil.z))).level(0)); });
        const base = beam.r.mul(-0.45).add(1).toVar();
        If(edge.greaterThan(0), () => {
            const mu = sqrt(tmax(dot(face, face).oneMinus(), 1e-5)).toVar(), heat = surface(face, mu, pixel).add(arcs.z.mul(0.5));
            const rim = exp(tmax(rho.oneMinus(), 0).div(-0.020)).mul(base);
            light.addAssign(glow(heat).add(vec3(1.0, 0.20, 0.012).mul(rim)).add(fire(arcs.x.min(1.4)).mul(0.6)).mul(edge));
        });
        If(edge.lessThan(1), () => {
            // Small flames stand all around the limb; beyond them the corona: rays, and a wide glow that lights the air.
            const far = tmax(rho.sub(1), 0).toVar(), spike = float(0.5).toVar();
            If(far.lessThan(0.10), () => {
                const flames = small.sample(vec3(round.mul(3.6).add(vec2(far.mul(0.5).add(0.4), 0.7)), rho.mul(0.7).sub(uBoil.w))).level(0).toVar();
                spike.addAssign(float(0.5).sub(flames.g).mul(0.6).mul(seen(0.025, pixel)).add(float(0.5).sub(flames.b).mul(0.4).mul(seen(0.012, pixel))));
            });
            const rays = dot(vec3(0.5).sub(beam.rgb), vec3(0.9, 0.8, 0.6)).add(1).toVar(), tall = mix(float(0.007), float(0.030), smoothstep(0.35, 0.72, spike)).mul(beam.r.mul(-0.7).add(1.3));
            const flame = exp(far.div(tall).negate()).mul(base), near = exp(far.div(-0.085)).mul(tmax(rays, 0.1)), wide = exp(far.div(-0.30)).mul(tmax(rays.mul(0.4).add(0.6), 0.1)), all = pow(far.mul(2).add(1), -3);
            light.addAssign(vec3(1.55, 0.36, 0.030).mul(flame).add(vec3(0.60, 0.165, 0.020).mul(near)).add(vec3(0.25, 0.072, 0.012).mul(wide)).add(vec3(0.14, 0.045, 0.012).mul(all)).add(vec3(0.13, 0.026, 0.002).mul(arcs.y))
                .add(fire(arcs.x.min(1.6))).mul(edge.oneMinus()));
        });
        // (under the horizon lies the planet: by night no light map may hold a star below the ground)
        const above = smoothstep(-0.12, -0.01, dir.y).toVar();
        return col.mul(mix(vec3(1), vec3(0.36, 0.22, 0.11), edge.mul(above))).add(light.mul(uStarTint).mul(throughAir(dir)).mul(above));
    };

    const REACH = Math.cos(Math.min(1.45, STAR_R * 3.5));
    // ---- the celestial node: pass to makeSkySystem opts.celestial ----
    const celestial = (dir, col) => T3.Fn((builder) => {
        const result = vec3(col).toVar();
        // Nothing of the star reaches the rest of the sky.
        If(dot(dir, uStarDir).greaterThan(REACH), () => { result.assign(shadeStar(dir, vec3(result).toVar())); });
        // The shield that is seen is a mesh of its own, before the moon. In mirrors and in the light on
        // the land it is this: its glow and its waves, without cells, which a mirror would only blur.
        if (shield && builder.material !== sys._sky?.domes?.[0]?.material)
            If(dir.y.greaterThan(0.015).and(uShown.greaterThan(0)), () => { result.addAssign(shieldLight(dir, sys._uShieldColor, false)); });
        return result;
    })();

    // Warm giant illumination. A cool photosphere still has a broad visible
    // spectrum; retain green/blue energy so materials remain readable beneath
    // the red-orange sky rather than collapsing to a single red channel.
    // channel ceiling 1.0 (same hue ratios as the original 1.30/1.22-red
    // bands): tints >1 pushed sun-facing cloud radiance past white before
    // tone mapping — the whole forward-scatter lobe cored to a white flood
    // under the giant (a third of the sky). ACES now rolls those clouds
    // into peach/orange with white only at thin silver-lining edges.
    const paletteTint = opts.paletteTint
        ?? { zen: [0.72, 0.32, 0.20], hor: [1.00, 0.42, 0.22], sun: [1.00, 0.62, 0.35] };

    // ---- shield (built in attach — needs the scene) ----
    // gnomonic-plane scale: this many cells to the unit, so a cell is 2.6 degrees wide
    // overhead; much finer and the grid collapses into noise
    const HEXSCALE = opts.hexScale ?? 22;
    const HITS = 6, hitData = vectors(HITS * 2), uHits = T3.uniformArray(hitData, 'vec4'), uHitCount = uniform(0, 'int');   // (x, z on the plane, age in seconds, strength), (how far its ring runs, how much of its afterglow is left)
    const uPress = uniform(new T3.Vector4(0, 0, 1, 1));          // where the star presses on the shield (x, z), how much of it does, strength of the whole lattice
    const uShown = uniform(1);                                   // 0 where the weather leaves nothing of the sky: then the shield costs nothing
    const SHELL = 1.05;                                          // radius of the shield in radii of the planet: how long it still sees the star after nightfall
    let shield = null;
    // Live tint over the star's authored ember ramp. [1,1,1] = the dialed-in
    // red giant; this multiplies all of the star's light so granulation,
    // convection cells, arcs and limb darkening all keep their
    // relative structure and only the hue/level shifts.
    const uStarTint = uniform(new T3.Vector3(
        ...(opts.starColor ?? [1, 1, 1])));

    /**
     * The light of the shield along a direction, to be added to the sky behind it.
     *
     * Hexagons on a VIRTUAL FLAT CEILING (gnomonic map): a planetary shield is a dome so vast
     * that it must read FLAT from the ground, as the atmosphere does. Constant-size cells
     * overhead, honest perspective toward the horizon. Every line is as wide as a pixel at the
     * least and as much dimmer as it is wider than it should be; where a pixel covers a good
     * part of a cell, only the mean of the pattern is left, an even film, and no cell is looked at.
     * cells: false for the film alone everywhere.
     */
    const shieldLight = (dir, colour, cells = true) => {
        const up = tmax(dir.y, 0.05).toVar(), p = dir.xz.mul(float(HEXSCALE).div(up)).toVar();
        // how many cells one pixel covers, across the view and along it
        const pixel = uTanHalfFov.mul(2 * HEXSCALE).div(T3.screenSize.y.mul(up)).toVar(), most = pixel.div(up).toVar(), even = cells ? smoothstep(0.2, 0.7, most).toVar() : float(0.4);

        // Weather of the field: broad patches, and waves that run outward from where the star presses.
        const n = broad.sample(vec3(p.mul(0.0105).add(vec2(0.3, 0.7)), uBoil.z)).level(0).toVar(), dist = length(p.sub(uPress.xy)).toVar(), patch = smoothstep(0.30, 0.85, n.a).toVar();
        const crest = sin(dist.mul(0.28).sub(uStarT.mul(0.9)).add(n.a.mul(10))).mul(0.5).add(0.5).toVar(), wave = crest.mul(crest).mul(crest).toVar();
        const press = exp(dist.mul(-0.05)).mul(uPress.z).toVar(), fine = even.mul(-0.9).add(1).toVar();
        const calm = patch.mul(0.95).add(wave.mul(wave).mul(press.mul(1.9).add(0.85))).sub(0.40).mul(fine).add(press.mul(0.75)).add(0.55);

        // High as it hangs, the shield still sees the star long after it has set down here.
        const mu = dot(dir, uStarDir).toVar(), way = sqrt(dir.y.mul(dir.y).add(SHELL * SHELL - 1)).sub(dir.y), lit = smoothstep(-0.55, -0.03, way.mul(mu).add(uStarDir.y).div(SHELL)).toVar();
        const apart = sqrt(mu.mul(-2).add(2).max(0)).toVar(), toward = exp(apart.mul(-1.6)).mul(lit).toVar();

        // what the cells add to the film: the light of the lattice, of panes in the star's light, of hits, and how white these are
        const lattice = float(0.086).toVar(), pane = toward.mul(0.012).mul(uPress.w).toVar(), struck = float(0).toVar(), white = float(0).toVar();
        if (cells) If(even.lessThan(1), () => {
            const r = vec2(1, 1.7320508), hh = r.mul(0.5), a = T3.mod(p, r).sub(hh).toVar(), b = T3.mod(p.sub(hh), r).sub(hh).toVar();
            const cell = mix(b, a, step(dot(a, a), dot(b, b))).toVar(), id = floor(p.sub(cell).mul(vec2(2, 2 / 1.7320508)).add(0.5)).toVar(), middle = id.mul(vec2(0.5, 1.7320508 / 2)).toVar();
            const half = abs(cell).toVar(), slant = dot(half, vec2(0.5, 0.8660254)).toVar();
            const x = float(0.5).sub(tmax(slant, half.x)).toVar(), y = float(0.5).sub(tmax(slant.min(half.x), abs(slant.sub(half.x)))).toVar();      // how far the nearest line is and the next one: 0 on them, both 0 where three meet
            const across = mix(vec2(1, 0), vec2(0.5, 0.8660254), step(half.x, slant)).mul(T3.sign(cell)).toVar(), steep = dot(across, p).div(HEXSCALE).toVar();
            // Lines that run toward the viewer stay sharp longest, and one is stronger than the next: far out
            // that alone would be left, rows of bright dashes. So there all become alike before they are lost.
            const alike = smoothstep(0.05, 0.22, most).toVar();
            const LINE = 0.014, SOFT = 0.06, NODE = 0.05, foot2 = mix(steep.mul(steep).add(1).mul(pixel.mul(pixel)), most.mul(most), alike).toVar(), foot = sqrt(foot2).toVar();      // what the pixel covers across the line, and its square
            const wide2 = foot2.mul(0.6).add(LINE * LINE).toVar(), softer = float(1).div(foot.mul(0.8).add(SOFT)).toVar(), knot = float(NODE).div(most.mul(0.6).add(NODE)).toVar();
            const core = exp(x.mul(x).div(wide2).negate()).mul(LINE).div(sqrt(wide2)).toVar(), soft = exp(x.mul(softer).negate()).mul(softer).mul(SOFT).toVar(), node = bell(x.add(y).mul(knot).div(NODE)).mul(knot).mul(knot).toVar();
            // Every line has a strength of its own, and now and then a pulse runs through it. Toward its ends
            // that fades into what all lines have in common, so three of them meet without a seam.
            const alive = float(0.95).toVar();
            If(alike.lessThan(1), () => {
                const side = floor(middle.add(across.mul(0.5)).mul(vec2(4, 4 / 1.7320508)).add(0.5)), force = h11(side.x.add(side.y.mul(57)).add(4111)).toVar();
                const beat = tmax(sin(uStarT.mul(fract(force.mul(91.7)).mul(0.8).add(0.5)).add(force.mul(70))), 0).toVar(), hard = beat.mul(beat).toVar();
                alive.addAssign(force.mul(force).mul(0.75).sub(0.40).add(hard.mul(hard).mul(hard).mul(hard).mul(hard).mul(patch.mul(1.5).add(0.38))).mul(y.sub(x).mul(9).min(1)).mul(alike.oneMinus()));
            });
            lattice.assign(mix(soft.mul(0.20).add(core).mul(alive).add(patch.add(0.4).mul(0.55).mul(node)), lattice, even));

            // Every cell is a pane with a slant of its own: some catch the star, near it many, far from it few,
            // in the evening many, by day the best of them alone. What belongs to one cell ends softly at its line.
            const own = h11(id.x.add(id.y.mul(57)).add(1013)).toVar(), other = fract(own.mul(57.31)).toVar(), within = x.div(foot).min(1).toVar();
            const off = apart.sub(own.mul(own).mul(1.1)).sub(0.15).toVar();
            If(abs(off).mul(lit.oneMinus().mul(9).add(1)).lessThan(0.28).and(alike.lessThan(1)), () => {
                const turn = own.mul(Math.PI * 2).toVar(), sways = sin(uStarT.mul(other.mul(0.3).add(0.2)).add(own.mul(40))).mul(0.06);
                const face = smoothstep(-0.5, 0.5, cell.x.mul(T3.cos(turn)).add(cell.y.mul(sin(turn)))).mul(1.1).add(0.35);
                pane.assign(mix(bell(off.sub(sways).div(0.09)).mul(lit).mul(pow(other, uPress.w.oneMinus().mul(11).add(2))).mul(1.75).mul(face).mul(soft.mul(0.16).add(core.mul(0.60)).add(0.09)).mul(within), pane, alike));
            });

            // Hits: a front of whole cells runs outward and slows down; what it has passed glows on for a while.
            const front = float(0).toVar(), after = float(0).toVar();
            Loop({ start: 0, end: uHitCount, type: 'int' }, ({ i }) => {
                const h = uHits.element(i.mul(2)).toVar(), k = uHits.element(i.mul(2).add(1)).toVar(), far = length(middle.sub(h.xy)).div(k.x).toVar();
                If(far.lessThan(0.985), () => {
                    const since = T3.log(far.oneMinus()).mul(1.7).add(h.z).sub(own.mul(0.12)).toVar();
                    If(since.greaterThan(0), () => {
                        const less = pow(far.oneMinus(), 0.7).mul(h.w).toVar();
                        front.addAssign(less.mul(exp(since.mul(-4.5))).mul(own.mul(0.9).add(0.55)));
                        after.addAssign(less.mul(k.y).mul(exp(since.mul(-0.67))).mul(smoothstep(-0.6, 0.8, sin(uStarT.mul(other.mul(4).add(2)).add(own.mul(60)))).mul(0.75).add(0.25)));
                    });
                });
            });
            If(front.add(after).greaterThan(0), () => {
                struck.assign(front.mul(soft.mul(1.05).add(0.085).mul(within).add(core.mul(1.5))).add(after.mul(soft.mul(0.30).add(0.03).mul(within).add(core.mul(0.75)).add(node.mul(0.4)))));
                white.assign(front.mul(0.5).min(0.5));
            });
        });

        const air = smoothstep(0.01, 0.42, dir.y), film = n.r.sub(0.5).mul(0.002).mul(fine).add(0.0028).div(tmax(dir.y, 0.12)).mul(toward.mul(2.2).add(1));
        const open = smoothstep(Math.cos(STAR_R * 1.04), Math.cos(STAR_R * 0.96), mu).mul(-0.25).add(0.55);          // (before the star itself the lattice steps back)
        const hue = mix(colour, colour.mul(vec3(1.9, 0.62, 1.05)), smoothstep(0.45, 0.9, n.g).mul(0.6)), gold = vec3(1.25, 0.57, 0.20).mul(uStarTint).toVar();
        return mix(hue, gold, toward.mul(0.8).min(0.6)).mul(lattice.mul(calm).mul(open).add(film)).mul(uPress.w).add(gold.mul(pane).mul(1.3))
            .add(mix(colour, vec3(1.15), white).mul(struck).mul(uPress.w.add(0.47))).mul(air);
    };

    /**
     * Radiation hits, from slots of their own length each: the same moment always holds the same hits. By day they
     * cluster toward the star's place on the shield, and a live eruption raises the strength of those born
     * during it (the storm ARRIVES). The planet is the best shield: once the star has set only
     * a cosmic patter is left, spread over the whole sky.
     */
    const slots = Array.from({ length: HITS }, () => ({ cycle: NaN }));
    const strike = (t) => {
        const s = uStarDir.value, day = ramp(-0.10, 0.20, s.y), high = Math.max(s.y, 0.15), sx = s.x / high * HEXSCALE, sz = s.z / high * HEXSCALE, near = Math.min(1, 1.5 * HEXSCALE / Math.max(1e-3, Math.hypot(sx, sz)));
        uPress.value.set(sx * near, sz * near, ramp(-0.45, 0.05, s.y), 1 - 0.76 * ramp(-0.10, 0.45, s.y));      // (by day a hint, by night a wonder)
        let hits = 0, flash = 0;
        for (let i = 0; i < HITS; i++) {
            const life = 5.2 + i * 1.1, at = t / life + i * 0.37, cycle = Math.floor(at), age = (at - cycle) * life, own = slots[i];
            if (own.cycle !== cycle) {                           // (what a hit is made of is settled as it is born)
                own.cycle = cycle; own.chance = chance(cycle, i * 7 + 3); own.turn = chance(cycle, i * 7 + 1) * Math.PI * 2; own.share = Math.sqrt(chance(cycle, i * 7 + 2)); own.force = 0.45 + 0.55 * chance(cycle, i * 7 + 4);
                own.burst = FLARES.reduce((most, f) => Math.max(most, flareEnv(f, (cycle - i * 0.37) * life)), 0);
            }
            if (own.chance < 0.62 - 0.35 * own.burst * day - 0.12 * day) continue;
            const away = own.share * HEXSCALE * (1.25 - 0.55 * day), strength = own.force * (0.70 + 0.9 * own.burst * day) * (1 - 0.35 * own.share * day);
            hitData[hits * 2].set(sx * near * day + Math.cos(own.turn) * away, sz * near * day + Math.sin(own.turn) * away, age, strength);
            hitData[hits * 2 + 1].set(HEXSCALE * (0.22 + 0.42 * Math.min(1.2, strength)), 1 - ramp(0.55, 1, age / life), 0, 0);
            flash += strength * Math.exp(-age / 0.35);
            hits++;
        }
        uHitCount.value = hits; sys.flash = flash;
    };

    const sys = {
        celestial, paletteTint, flares: FLARES, flareEnv,
        angularRadius: STAR_R,         // half its width in the sky, in radians: how soft its shadows are
        uniforms: { starDir: uStarDir, starT: uStarT, burstK: uBurstK, hits: uHits, hitCount: uHitCount, arcs: uArcs, arcCount: uArcCount, spots: uSpots, spotCount: uSpotCount, press: uPress },
        shield: null,
        direction: null,               // a host's vector to the middle of the star, if it gives the sky a sun at another height (`lightHeight`)
        flash: 0,                      // how bright the hits of this moment flash: 0, or about 1 while one lands
        // Recolour the hex shield live. [r,g,b] in linear HDR — values above 1
        // are intentional (the lattice is emissive). Default [0.38, 0.95, 1.3]
        // is the authored cyan. No-op if the scene built with shield:false.
        setShieldColor(rgb) {
            if (!sys._uShieldColor || !Array.isArray(rgb) || rgb.length !== 3) return sys;
            sys._uShieldColor.value.set(+rgb[0], +rgb[1], +rgb[2]);
            return sys;
        },
        // Recolour the STAR itself: [r,g,b] multiplier over the authored
        // ember ramp (deep red -> orange -> hot yellow-white). [1,1,1] is the
        // dialed-in red giant; push blue for a hotter star, red for cooler.
        setStarColor(rgb) {
            if (!Array.isArray(rgb) || rgb.length !== 3) return sys;
            uStarTint.value.set(+rgb[0], +rgb[1], +rgb[2]);
            return sys;
        },
        attach({ scene, sky }) {
            sys._sky = sky;
            // Register with the sky so sky.setColors({ shield, star }) can
            // reach this module without the scene passing it in by hand.
            if (sky) sky._celestialModule = sys;
            if (opts.shield === false) return sys;
            // live shield tint — authored cyan by default, see setShieldColor
            const sc = opts.shieldColor ?? [0.38, 0.95, 1.3];
            const uShieldColor = uniform(new T3.Vector3(sc[0], sc[1], sc[2]));
            sys._uShieldColor = uShieldColor;
            // Light, not paint: it is added to the sky and takes nothing away.
            const shieldMat = new T3.MeshBasicNodeMaterial({
                transparent: true, depthWrite: false, side: T3.BackSide, fog: false, premultipliedAlpha: false,
                blending: T3.CustomBlending, blendEquation: T3.AddEquation, blendSrc: T3.OneFactor, blendDst: T3.OneFactor,
                blendEquationAlpha: T3.AddEquation, blendSrcAlpha: T3.ZeroFactor, blendDstAlpha: T3.OneFactor,
            });
            if (T3.mrt && !globalThis.EANPA_NO_MRT) shieldMat.mrtNode = T3.mrt({ normal: vec4(0), metalrough: vec4(0) });   // EANPA: forward path — mrt stamps compile to empty structs in Chrome
            // Clouds read in front of the lattice: they are drawn after it and
            // hide it by their own opacity, exactly where they stand. (Their
            // shadow map must not be used here. It follows the sun and not the
            // eye, so it would leave dark patches beside the clouds.)
            shieldMat.colorNode = T3.Fn(() => {
                const dir = normalize(T3.positionLocal).toVar(), light = vec3(0).toVar();         // (its middle is the eye, see update)
                If(dir.y.greaterThan(0.015).and(uShown.greaterThan(0)), () => { light.assign(shieldLight(dir, uShieldColor).mul(uShown)); });
                return light;
            })();
            shieldMat.opacityNode = float(1);
            shield = new T3.Mesh(new T3.SphereGeometry(opts.shieldRadius ?? 21000, 64, 16, 0, Math.PI * 2, 0, Math.PI / 2), shieldMat);      // (nothing of it is seen under the horizon)
            shield.name = 'planet_shield';
            shield.renderOrder = -99;   // Order: the shield is
            // the outermost skin — which on screen means BOTH cloud layers
            // (volumetric dome at -98 and weather overlays at 0) render IN
            // FRONT of the lattice and occlude it, since the viewer stands
            // under the clouds. Hexes/impacts are angular; radius is fiction.
            shield.frustumCulled = false; shield.userData.noSupportCheck = true; shield.userData.noWet = true;
            scene.add(shield);
            sys.shield = shield;
            return sys;
        },
        /**
         * How high the star's light stands when its middle stands `up` above the horizon (radians).
         * A star 32 degrees wide lights the land as long as any of it is to be seen, and from the
         * middle of that part: half set, it shines like a small sun at 7 degrees. Once all of it is
         * down the light follows its upper rim. A host may give the sky a sun at this height.
         */
        lightHeight(up) {
            const x = up / STAR_R;
            if (x >= 1) return up;
            if (x <= -1) return up + STAR_R;
            const side = Math.sqrt(1 - x * x);
            return STAR_R * (x + 2 / 3 * side ** 3 / Math.max(1e-9, Math.acos(-x) + x * side));
        },
        update(t) {
            uStarT.value = t;
            const sky = sys._sky;
            if (sky) {
                // the giant IS the sun: ride the sky's TOD sun (day cycle,
                // palette, and lighting all track one body) and keep the
                // default disc + forward-scatter glow lobes OFF (the weather
                // system rewrites sunDiscI per state; the glow lobes read as
                // a phantom white core dead-center in the giant)
                uStarDir.value.copy(sys.direction ?? sky.sunDir).normalize();
                const up0 = Math.abs(uStarDir.value.y) > 0.93 ? new T3.Vector3(1, 0, 0) : new T3.Vector3(0, 1, 0);
                uStarRight.value.crossVectors(up0, uStarDir.value).normalize();
                uStarUp.value.crossVectors(uStarDir.value, uStarRight.value).normalize();
                sky.uniforms.sunDiscI.value = 0;
                if (sky.uniforms.sunGlowI) sky.uniforms.sunGlowI.value = 0;
                if (sky.uniforms.tanHalfFov) uTanHalfFov.value = sky.uniforms.tanHalfFov.value;
                uShown.value = Math.min(1, (sky.uniforms.celestialVisibility?.value ?? 1) / 0.06);
            }
            moveStar(t);
            if (shield) {
                // far above everything: whoever walks below it stays under the same cells
                if (sky?.uniforms.camWorld) shield.position.setFromMatrixPosition(sky.uniforms.camWorld.value);
                strike(t);
            }
        },
    };
    return sys;
};
