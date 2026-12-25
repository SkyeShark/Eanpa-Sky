// RED GIANT + PLANETARY SHIELD — a sky-element SYSTEM (no scene geometry).
// A living red giant that rides the sky's sun through the day cycle (celestial
// hook → visible sky, metal/puddle reflections, and the light map from ONE
// function), plus a hex-cell radiation shield above the clouds: a calendar of
// eruptions on the star, and radiation hits arriving on the shield as expanding
// rings of whole-hexagon activations — more and harder hits while an arc peaks.
//
// The star. Its light is one number per point, the heat, turned into colour the way
// a glowing gas does it: red first, then gold, blue last (`glow`). The heat comes
// from two looks into the noise volumes that also shape the clouds: a few huge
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
        vec2, vec3, vec4, float, uniform, mix, clamp, smoothstep, dot, pow, cross, If, Loop,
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
    const chance = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

    // ---- what moves on the star, once a frame for all pixels ----
    const uTurn = uniform(new T3.Matrix3());                     // from the face as it is seen to the star's own frame
    const uBoil = uniform(new T3.Vector4());                     // how far large cells, small ones, corona and fringe have moved through their noise (0..1)
    const uSway = uniform(new T3.Vector2());                     // two slow angles that bend the whole pattern
    const uTanHalfFov = uniform(0.6);
    const vectors = (n) => Array.from({ length: n }, () => new T3.Vector4());
    // an arc: (foot of its axis x, y, half width, height), (across, up as rows of a matrix), (strength, 1 on the limb, lean, seed)
    const arcData = vectors(FLARES.length * 3), uArcs = T3.uniformArray(arcData, 'vec4'), uArcCount = uniform(0, 'int');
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
        uBoil.value.set(part(t * 0.0011 * SPEED), part(t * 0.004 * SPEED), part(t * 0.006 * SPEED), part(t * 0.02 * SPEED));
        uSway.value.set(t * 0.031 * SPEED % (Math.PI * 2), t * 0.027 * SPEED % (Math.PI * 2));
        let arcs = 0, spots = 0;
        const boost = Number(opts.flareBoost ?? 0);              // lookdev: hold the first arc at its peak
        FLARES.forEach((f, i) => {
            const env = i === 0 ? Math.max(flareEnv(f, t), boost) : flareEnv(f, t), cycle = Math.floor(t * f.rate + f.ph0), own = (k) => chance(cycle + i * 17, k);
            const group = f.center ? groupAt(f, t) : null;
            if (group && group.place.z > 0.05 && group.strength > 0.01) for (const [along, off, size] of GROUP) {
                const turn = f.th + 0.4, r = 0.085 * (0.8 + 0.4 * chance(i, 5)), x = group.place.x + (Math.cos(turn) * along - Math.sin(turn) * off) * r, y = group.place.y + (Math.sin(turn) * along + Math.cos(turn) * off) * r;
                if (x * x + y * y < 0.98) spotData[spots++].set(x, y, r * size, group.strength);
            }
            if (env < 0.01 || (group && group.place.z < 0.1)) return;
            // no two eruptions of one place are alike
            const wide = (f.wide ?? 0.14) * (0.8 + 0.4 * own(2)) * (0.75 + 0.25 * env), high = (f.high ?? 0.20) * (0.75 + 0.5 * own(3)) * (0.25 + 0.75 * env);
            const [a, b, c] = [0, 1, 2].map((k) => arcData[arcs * 3 + k]);
            if (group) {
                // the plane of the arcs stands on the ball and leans over, so from above they are seen open
                across.set(0, 1, 0).cross(group.place).normalize(); beside.copy(group.place).cross(across);
                const turn = f.th + 0.4, w = across.clone().multiplyScalar(Math.cos(turn)).addScaledVector(beside, Math.sin(turn)), up = group.place.clone().addScaledVector(group.place.clone().cross(w), own(4) < 0.5 ? -0.8 : 0.8);
                const det = w.x * up.y - w.y * up.x || 1e-3;
                a.set(group.place.x, group.place.y, wide, high); b.set(up.y / det, -up.x / det, -w.y / det, w.x / det); c.set(env, 0, 0, own(5));
            } else {
                const th = f.th + (own(1) - 0.5) * 0.5, x = Math.cos(th), y = Math.sin(th);
                a.set(x * 0.985, y * 0.985, wide, high); b.set(-y, x, x, y); c.set(env, 1, (own(4) - 0.5) * 0.6, own(5));
            }
            arcs++;
        });
        uArcCount.value = arcs; uSpotCount.value = spots;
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
                const ring = r.mul(1.45), out = pow(d.mul(d).mul(d).add(ring.mul(ring).mul(ring)), 1 / 3).div(tmax(d, r.mul(0.02))).sub(1);
                q.addAssign(way.mul(out).add(cross(way, middle).mul(0.55).mul(bell(d.div(r.mul(1.8))))).mul(k));
                depth.assign(tmax(depth, d.div(r).oneMinus().sub(k.oneMinus().mul(0.5))));
                plage.assign(tmax(plage, bell(d.sub(r.mul(1.9)).div(r)).mul(k)));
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
        const heat = float(1.06).mul(L0.mul(-0.46).add(1.12)).mul(L1.mul(-0.18).add(1.08)).mul(L2.mul(-0.14).add(1.06))
            .mul(lane(0.58, 0.92, L0, 0.50)).mul(lane(0.60, 0.95, L1, 0.38)).mul(lane(0.60, 0.95, L2, 0.28))
            .mul(low.x.mul(0.34).add(1)).mul(low.y.mul(0.34).add(1)).mul(low.z.mul(0.28).add(1))
            .mul(smoothstep(0.12, 0.42, L0).oneMinus().mul(0.22).add(1)).toVar();
        // spots: streaks around a dark, frayed middle; bright threads beyond them
        If(depth.greaterThan(-0.7), () => {
            const streak = low.z.mul(0.50).add(low.y.mul(0.55)).add(low.x.mul(0.35)).toVar();
            const half = smoothstep(-0.10, 0.12, depth.sub(streak.mul(0.45))), core = smoothstep(0.36, 0.62, depth.sub(streak.mul(0.55)).add(b.mul(0.35)));
            heat.assign(mix(heat, streak.mul(1.25).add(1).mul(smoothstep(0.05, 0.5, depth).oneMinus().mul(0.12).add(0.60)), half.mul(0.92)));
            heat.assign(mix(heat, streak.mul(0.12).add(0.25), core));
        });
        heat.mulAssign(smoothstep(0.25, 0.62, C.g.mul(0.6).add(C.b.mul(0.4))).oneMinus().mul(smoothstep(-0.25, 0.05, depth).oneMinus()).mul(plage).mul(0.40).add(1));
        // Toward the limb one looks into higher, cooler, evener layers: darker, redder, without lanes.
        return mix(float(0.80), heat, smoothstep(0, 0.55, mu)).mul(pow(mu, 0.7).mul(0.58).add(0.42));
    };

    /** a row of random heights along a line, smoothly joined */
    const h11 = (n) => { const v = fract(n.mul(0.1031)).toVar(); v.mulAssign(v.add(33.33)); v.mulAssign(v.add(v)); return fract(v); };
    const row = (x) => { const i = floor(x).toVar(), f = fract(x).toVar(); return mix(h11(i), h11(i.add(1)), f.mul(f).mul(f.mul(-2).add(3))); };
    // three fans of threads share their feet and lean apart: [width, height, lean, shift, share, threads]
    const FANS = [[1.0, 1.0, -0.10, 0, 1.0, 13], [0.72, 0.70, 0.38, 0.12, 0.9, 10], [0.62, 0.86, -0.42, -0.10, 0.8, 11]];
    /** Arcs of fire near a place: x their threads, y the glow around them, z the heat of their feet. Far from all of them this costs a few lines. */
    const arcsAt = (face, rho, pixel) => {
        const sum = vec3(0).toVar();
        Loop({ start: 0, end: uArcCount, type: 'int' }, ({ i }) => {
            const a = uArcs.element(i.mul(3)).toVar(), b = uArcs.element(i.mul(3).add(1)).toVar(), c = uArcs.element(i.mul(3).add(2)).toVar();
            const p = face.sub(a.xy).toVar(), v = mix(dot(p, b.zw), rho.sub(0.985), c.y).toVar(), rise = tmax(v, 0).toVar(), u = dot(p, b.xy).sub(c.z.mul(rise)).toVar(), W = a.z, H = a.w;
            If(abs(u).lessThan(W.mul(1.7)).and(v.greaterThan(-0.1)).and(v.lessThan(H.mul(1.35))).and(dot(p, p).lessThan(1)), () => {
                const n = small.sample(vec3(u.mul(1.1).add(c.w), v.mul(1.1).add(0.3), c.w.add(uBoil.y))).level(0).toVar(), bend = smoothstep(0, 0.15, rise).mul(0.05).toVar();
                const x = u.add(n.r.sub(0.5).mul(bend)).toVar(), y = rise.add(n.a.sub(0.5).mul(bend)).toVar(), threads = float(0).toVar();
                for (const [wide, high, lean, shift, share, many] of FANS) {
                    const U = x.sub(y.mul(lean)).sub(W.mul(shift)).div(W.mul(wide)), V = y.div(H.mul(high)).toVar(), e = length(vec2(U, V)).toVar(), way = V.div(tmax(e, 1e-3)).oneMinus().toVar();      // 0 at the top, 1 at the feet
                    const band = smoothstep(0.50, 0.86, e).mul(smoothstep(1.0, 1.20, e).oneMinus()), s = e.mul(many).add(c.w.mul(50)).add(shift * 9).toVar();
                    const thick = W.mul(wide).toVar(), fineK = seen(thick.div(many * 2.7), pixel), thread = mix(float(0.5), row(s), seen(thick.div(many), pixel)).mul(0.55).add(mix(float(0.5), row(s.mul(2.7).add(11)), fineK).mul(0.45));
                    const fine = smoothstep(0.30, 0.85, thread).toVar(), flow = row(way.mul(5).sub(uStarT.mul(0.35)).add(floor(s).mul(3.7))).mul(0.7).add(0.65);      // (matter runs down both legs)
                    threads.addAssign(band.mul(fine.mul(fine).mul(flow).mul(1.05).add(0.12)).mul(way.mul(way).mul(1.35).add(0.22)).mul(share));
                }
                const foot = (side) => bell(u.sub(W.mul(side)).div(W.mul(0.30))).mul(bell(v.div(0.035)));
                sum.addAssign(vec3(threads.mul(smoothstep(-0.02, 0.015, v)), smoothstep(0.4, 1.4, length(vec2(x.div(W), y.div(H)))).oneMinus().mul(smoothstep(-0.02, 0.05, v)), foot(-0.8).add(foot(0.8))).mul(c.x));
            });
        });
        return sum;
    };

    /**
     * The sky with the star in it. dir: any direction, col: the light of the sky there without
     * the star. That light is air in front of the star, so it stays; its blue does not, for this
     * air is lit by the star itself.
     */
    const shadeStar = (dir, col) => {
        const face = vec2(dot(dir, uStarRight), dot(dir, uStarUp)).div(SIN_R).toVar(), rho = length(face).toVar(), round = face.div(tmax(rho, 1e-3)).toVar(), pixel = pixelOf().toVar();
        const arcs = arcsAt(face, rho, pixel).toVar(), light = vec3(0).toVar(), edge = float(0).toVar();
        // the fringe: small flames all around the limb
        const beam = broad.sample(vec3(round.mul(1.45).add(vec2(0.2, 0.6)), rho.mul(0.16).sub(uBoil.z))).level(0).toVar(), fringe = float(0.5).sub(beam.b).mul(0.012).add(float(0.5).sub(beam.g).mul(0.008)).toVar();
        If(abs(rho.sub(1)).lessThan(0.06), () => {
            const flames = small.sample(vec3(round.mul(3.6).add(vec2(0.4, 0.7)), rho.mul(1.1).sub(uBoil.w))).level(0).toVar();
            fringe.addAssign(float(0.5).sub(flames.g).mul(0.014).mul(seen(0.025, pixel)).add(float(0.5).sub(flames.b).mul(0.016).mul(seen(0.012, pixel))));
        });
        const beyond = rho.sub(fringe).toVar();
        edge.assign(smoothstep(0.975, 1.012, beyond).oneMinus());
        If(edge.greaterThan(0), () => {
            const mu = sqrt(tmax(dot(face, face).oneMinus(), 1e-5)).toVar();
            const heat = surface(face, mu, pixel).add(arcs.z.mul(0.5));
            const rim = exp(tmax(beyond.oneMinus(), 0).div(-0.022)).mul(beam.r.mul(-0.5).add(0.9));
            light.addAssign(glow(heat).add(vec3(1.1, 0.16, 0.008).mul(rim)).add(glow(arcs.x.min(1.3)).mul(0.5)).mul(edge));
        });
        If(edge.lessThan(1), () => {
            // corona: a hot rim, rays, and a wide glow that lights the air
            const far = tmax(beyond.sub(1), 0).toVar(), ray = vec3(0.5).sub(beam.rgb), rays = dot(ray, vec3(0.9, 0.8, 0.6)).add(1).toVar();
            const rim = exp(far.div(-0.018)).mul(beam.r.mul(-0.5).add(0.9)), near = exp(far.div(-0.085)).mul(tmax(rays, 0.1)), wide = exp(far.div(-0.30)).mul(tmax(rays.mul(0.4).add(0.6), 0.1)), all = pow(far.mul(2).add(1), -3);
            const fire = arcs.x.min(1.6).toVar();
            light.addAssign(vec3(1.5, 0.22, 0.012).mul(rim).add(vec3(0.70, 0.11, 0.009).mul(near)).add(vec3(0.28, 0.055, 0.009).mul(wide)).add(vec3(0.14, 0.04, 0.012).mul(all)).add(vec3(0.20, 0.024, 0.002).mul(arcs.y))
                .add(vec3(2.4, 0.40, 0.03).mul(vec3(pow(tmax(fire, 1e-3), 1.1), fire.mul(fire), fire.mul(fire).mul(fire)))).mul(edge.oneMinus()));
        });
        return col.mul(mix(vec3(1), vec3(0.45, 0.30, 0.16), edge)).add(light.mul(uStarTint));
    };

    const REACH = Math.cos(Math.min(1.45, STAR_R * 3.5));
    const celestial=(dir,col)=>T3.Fn(()=>{
        const result=vec3(col).toVar();
        // Nothing of the star reaches the rest of the sky.
        T3.If(dot(dir,uStarDir).greaterThan(REACH),()=>{result.assign(shadeStar(dir,vec3(result).toVar()));});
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
    // sin-free Hoskins hash
    const h21 = (p) => {
        const a = fract(vec3(p.x, p.y, p.x).mul(0.1031));
        const d = dot(a, vec3(a.y, a.z, a.x).add(33.33));
        const b = a.add(d);
        return fract(b.x.add(b.y).mul(b.z));
    };
    // gnomonic-plane scale: cells this size read as HEXAGONS (~25 px at 720p
    // mid-sky); much finer and the grid collapses into noise/moiré
    const HEXSCALE = opts.hexScale ?? 22;
    const uImpP = [0, 1, 2, 3, 4].map(() => uniform(new T3.Vector3(0, 0, -99)));  // x,y = plane pos, z = birth time
    const uImpA = [0, 1, 2, 3, 4].map(() => uniform(0));
    let shield = null;
    // Live tint over the star's authored ember ramp. [1,1,1] = the dialed-in
    // red giant; this multiplies the final surface colour so granulation,
    // convection cells, the hot patch and limb darkening all keep their
    // relative structure and only the hue/level shifts.
    const uStarTint = uniform(new T3.Vector3(
        ...(opts.starColor ?? [1, 1, 1])));

    const sys = {
        celestial, paletteTint, flares: FLARES, flareEnv,
        angularRadius: STAR_R,         // half its width in the sky, in radians: how soft its shadows are
        uniforms: { starDir: uStarDir, starT: uStarT, burstK: uBurstK, impP: uImpP, impA: uImpA },
        shield: null,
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
            const shieldMat = new T3.MeshBasicNodeMaterial({
                transparent: true, depthWrite: false, side: T3.BackSide, fog: false,
            });
            if (T3.mrt && !globalThis.EANPA_NO_MRT) shieldMat.mrtNode = T3.mrt({ normal: vec4(0), metalrough: vec4(0) });   // EANPA: forward path — mrt stamps compile to empty structs in Chrome
            {
                const dir = normalize(T3.positionWorld);
                // hex tiling on a VIRTUAL FLAT CEILING (gnomonic map): a
                // planetary shield is a dome so vast it must read FLAT from
                // the ground — like the atmosphere, curvature only exists at
                // ships-out-to-sea scale. Constant-size cells overhead,
                // honest perspective convergence toward the horizon; the
                // dome GEOMETRY stays (the star never dips under the shield
                // at sunrise), only the pattern lives on the plane.
                const p = dir.xz.div(tmax(dir.y, float(0.05))).mul(HEXSCALE);
                const r = vec2(1, 1.7320508), hh = r.mul(0.5);
                const a2 = T3.mod(p, r).sub(hh);
                const b2 = T3.mod(p.sub(hh), r).sub(hh);
                const useA = step(length(a2), length(b2));
                const gv = mix(b2, a2, useA);
                const id = p.sub(gv);
                const ha = abs(gv);
                const hexD = tmax(dot(ha, vec2(0.5, 0.8660254)), ha.x);   // 0 center → 0.5 edge
                const edge = smoothstep(float(0.40), float(0.485), hexD);
                // faint per-cell shimmer (idle flux) — activity comes from hits
                const ch = h21(id.mul(0.37).add(7.7));
                const shim = sin(uStarT.mul(ch.mul(0.6).add(0.4)).add(ch.mul(31))).mul(0.5).add(0.5).mul(0.1);
                // impact ripples: BINARY rings of whole hexagons — distance
                // is measured to the CELL CENTER (id) and the band test is a
                // hard step, so each hex fully lights or stays dark; the
                // ring of lit cells expands from the hit (no gradients).
                let hits = float(0);
                for (let i = 0; i < 5; i++) {
                    const age = uStarT.sub(uImpP[i].z);
                    const d = length(id.sub(uImpP[i].xy));
                    const lit = step(abs(d.sub(age.mul(30))), float(1.4));
                    const ring = lit.mul(h21(id.add(i * 3.7)).mul(0.5).add(0.75))
                        .mul(exp(age.mul(-1.5))).mul(step(0, age)).mul(uImpA[i]);
                    hits = hits.add(ring);
                }
                const faceK = smoothstep(float(-0.2), float(0.7), dot(dir, uStarDir)).mul(0.7).add(0.3);
                // aerial perspective: the rim toward the horizon dissolves
                const horizon = smoothstep(float(0.03), float(0.38), dir.y);
                const cellGlow = hits.add(shim.mul(faceK));
                // Clouds read in front of the lattice: they are drawn after it and
                // hide it by their own opacity, exactly where they stand. (Their
                // shadow map must not be used here. It follows the sun and not the
                // eye, so it would leave dark patches beside the clouds.)
                // Base hex-lattice emissive, times a live tint uniform so the
                // shield can be recoloured without rebuilding the material.
                // The authored cyan stays the default; setShieldColor swaps it.
                shieldMat.colorNode = uShieldColor.mul(edge.add(cellGlow.mul(1.5)).add(0.15));
                shieldMat.opacityNode = edge.mul(faceK).mul(0.05)
                    .add(cellGlow.mul(edge.mul(0.5).add(0.5)).mul(0.45))
                    .mul(horizon);
            }
            shield = new T3.Mesh(new T3.SphereGeometry(opts.shieldRadius ?? 21000, 64, 32), shieldMat);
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
        update(t) {
            uStarT.value = t;
            moveStar(t);
            const sky = sys._sky;
            if (sky) {
                // the giant IS the sun: ride the sky's TOD sun (day cycle,
                // palette, and lighting all track one body) and keep the
                // default disc + forward-scatter glow lobes OFF (the weather
                // system rewrites sunDiscI per state; the glow lobes read as
                // a phantom white core dead-center in the giant)
                uStarDir.value.copy(sky.sunDir).normalize();
                const up0 = Math.abs(sky.sunDir.y) > 0.93 ? new T3.Vector3(1, 0, 0) : new T3.Vector3(0, 1, 0);
                uStarRight.value.crossVectors(up0, uStarDir.value).normalize();
                uStarUp.value.crossVectors(uStarDir.value, uStarRight.value).normalize();
                sky.uniforms.sunDiscI.value = 0;
                if (sky.uniforms.sunGlowI) sky.uniforms.sunGlowI.value = 0;
                if (sky.uniforms.tanHalfFov) uTanHalfFov.value = sky.uniforms.tanHalfFov.value;
            }
            let env = 0;
            for (const f of FLARES) env = Math.max(env, flareEnv(f, t));
            uBurstK.value = env;
            // radiation hits: 5 deterministic slots clustered toward the
            // star's gnomonic projection on the shield plane; a live flare
            // raises the amplitude of hits born during it (the storm ARRIVES)
            const sdd = uStarDir.value;
            const gy = Math.max(sdd.y, 0.15);
            const sx = sdd.x / gy * HEXSCALE, sz = sdd.z / gy * HEXSCALE;
            // the planet is the best shield: flux collapses to a residual
            // cosmic patter once the star sets (hits track the star's
            // projection all day, then nearly stop overnight)
            const dayK = 0.1 + 0.9 * Math.min(1, Math.max(0, (sdd.y + 0.05) / 0.25));
            const h1 = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
            for (let i = 0; i < 5; i++) {
                const per = 2.8 + i * 1.2;                       // unhurried cadence — a hit lands every couple of seconds, not rapid fire
                const tin = t / per + i * 0.37;
                const cyc = Math.floor(tin);
                const birth = (cyc - i * 0.37) * per;
                let envB = 0;
                for (const f of FLARES) envB = Math.max(envB, flareEnv(f, birth));
                const ang = h1(cyc, i * 7 + 1) * Math.PI * 2;
                const rad = (0.12 + h1(cyc, i * 7 + 2) * 0.55) * HEXSCALE;
                uImpP[i].value.set(sx + Math.cos(ang) * rad, sz + Math.sin(ang) * rad, birth);
                const on = h1(cyc, i * 7 + 3) > (0.45 - envB * 0.35) ? 1 : 0;
                // intensity: nearer the star = hotter hit, flares slam it,
                // night collapses it
                const nearK = 1 - 0.45 * (rad / (0.67 * HEXSCALE));
                uImpA[i].value = on * (0.35 + 0.65 * h1(cyc, i * 7 + 4)) * (0.55 + 1.6 * envB) * nearK * dayK;
            }
        },
    };
    return sys;
};
