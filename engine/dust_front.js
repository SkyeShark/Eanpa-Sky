// The leading edge of a dust storm: a rolling wall a kilometre high that comes
// with the wind. Behind it the ground mist takes over (see ground_mist.js, whose
// `front` holds the same plane), so once the wall has passed, the viewer simply
// stands in the dust.
//
// SHAPE. A plain body comes first: a ramp with a round crest and a low nose at its
// foot, whose line bends and whose height changes over kilometres. It is known
// without any texture, so clear air costs a ray nothing. Lobes of nine sizes stand
// out of it, from 450 m down to 9, all from the clouds' lump volumes. The large ones
// are looked up at the nearest place on the plain body and not at the point itself:
// so they lean over and shade each other, but none can break off and float. Lobes too
// small for the pixel fade to their mean.
//
// WALK. Every sample says how far the dust is at least, and the ray goes that far.
// Where a stride crossed the surface it closes in on it, and walks on behind it
// until nothing more can be seen through. Thin dust hangs in front of the surface.
// It needs no looks of its own: how near the ray came is known. The picture is a
// continuous function of the view direction: there is no noise in it to hide, and
// nothing is blended between frames.
//
// LIGHT. Dust is thick, and light spreads some thirty metres in it before it comes
// out again. So small lobes are faint and shades have soft borders, the softer the
// further away what throws them. The light is looked up where a ray enters dust,
// once for every lobe that it meets, never at a distance in between.
//
// One upright card stands a little behind its foot. Land in front hides it, land behind
// is hidden by it, and in between the mist has closed over the land already: nothing shows
// where the two meet.
import { cloudShapeTextures } from './cloud_shapes.js';
import { FRONT_ARC as ARC, FRONT_LAND, frontLine } from './ground_mist.js';

// Metres per repeat of the three looks. (How far the rolls have turned starts again at
// 100 km, and every tile goes into that a whole number of times.)
const LARGE = 1e5 / 56, SMALL = 800, FINE = 200;
const MEAN = 0.27;                                  // of the square of a lump's own distance
const ROUND = 1.6;                                  // 1 a straight ramp .. 2 an upright quarter of an ellipse
const REACH = 215, OUT = REACH + 260;               // how far lobes stand out of the plain body, and the wall in front of its plane
const STEEP = 3;                                    // how fast the distance to the dust can change along a ray
const SKIN = 22, DENSE = 0.075;                     // metres until the dust is thick, and what it takes away there per metre
const AIRY = 13, THIN = 0.014;                      // the thin dust in front of it: metres over which it fades, and what it takes away at the surface
const NOTES = 2;                                    // places where a ray can look up the light
const BEHIND = 110;                                 // metres behind its foot at which the card stands

/** How far the line of the wall bends forward and back at a place along it (m): frontLine() of ground_mist.js, on plain numbers. */
const bends = (side) => {
    const broad = Math.sin(side / 1190 + Math.sin(side / 2310) * 1.4), wide = Math.sin(side / 437 + broad + 2.1);
    return Math.sin(side / 1530 + Math.sin(side / 710) * 0.8 + 1) * 150 + wide * 30;
};

/** The places of the strip of land in the order in which they are visited: blocks of 16 first, each by its middle, then what lies between them, and at last every place by itself. [across, along, size of the block] */
const visits = [];
const plan = () => {
    if (!visits.length) for (let b = 16; b >= 1; b >>= 1) for (let j = 0; j < FRONT_LAND.along; j += b) for (let i = 0; i < FRONT_LAND.across; i += b) if (b === 16 || b === 1 || i % (2 * b) || j % (2 * b)) visits.push([i, j, b]);
    return visits;
};

/**
 * The ground that driven dust runs over, from the heights of the strip of land. It climbs a gentle slope and flows round a cliff, so
 * this ground rises no more steeply than it can climb: `climb`, metres a metre. (Measured from the bare heights it stood on a mesa as high
 * as each fold of the rock said, somewhere between the plain below and the plateau above, in spikes.) It runs on over a gap that is
 * narrower than `bridge` metres: a canyon takes nothing from the plain beside it. Where a height is NaN the host has no land: there the
 * nearest goes on.
 */
export function dustFloor(heights, climb = 0.2, bridge = 250) {
    const { across, along, wide, long } = FRONT_LAND, x = wide / across * climb, z = long / along * climb, both = Math.hypot(x, z), floor = Float32Array.from(heights);
    const nextTo = (k, other) => { if (Number.isNaN(floor[k])) floor[k] = floor[other]; };
    for (let k = 0; k < floor.length; k++) { if (k % across) nextTo(k, k - 1); if (k >= across) nextTo(k, k - across); }
    for (let k = floor.length - 1; k >= 0; k--) { if ((k + 1) % across) nextTo(k, k + 1); if (k < floor.length - across) nextTo(k, k + across); if (Number.isNaN(floor[k])) floor[k] = 0; }
    // (level from rim to rim, along the strip or across it, if the gap is steeper than it could climb out of; beside a mesa there is always a way that
    // leads away from it, and nothing is raised)
    const ground = Float32Array.from(floor), over = (count, lines, step, next, rise, far) => {
        const line = new Float32Array(count), rims = new Float32Array(count);
        for (let n = 0; n < lines; n++) {
            for (let i = 0; i < count; i++) line[i] = ground[n * next + i * step];
            for (let i = 0; i < count; i++) { let high = -Infinity; for (let d = Math.max(0, i - far); d <= Math.min(count - 1, i + far); d++) if (line[d] > high) high = line[d]; rims[i] = high; }
            for (let i = 0; i < count; i++) { let low = Infinity; for (let d = Math.max(0, i - far); d <= Math.min(count - 1, i + far); d++) if (rims[d] < low) low = rims[d];
                if (low <= line[i]) continue; let d = 1; while (!(line[i - d] >= low || line[i + d] >= low)) d++;          // (so many places to the nearer rim)
                const k = n * next + i * step; if (low - line[i] > rise * d && low > floor[k]) floor[k] = low;
            }
        }
    };
    over(across, along, 1, across, x, Math.round(bridge / 2 * across / wide)); over(along, across, across, 1, z, Math.round(bridge / 2 * along / long));
    const reach = (i, j, di, dj, rise) => { if (i + di >= 0 && i + di < across && j + dj >= 0 && j + dj < along) { const k = j * across + i, other = floor[(j + dj) * across + i + di] + rise; if (other < floor[k]) floor[k] = other; } };
    for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) { reach(i, j, -1, 0, x); reach(i, j, 0, -1, z); reach(i, j, -1, -1, both); reach(i, j, 1, -1, both); }
    for (let j = along - 1; j >= 0; j--) for (let i = across - 1; i >= 0; i--) { reach(i, j, 1, 0, x); reach(i, j, 0, 1, z); reach(i, j, 1, 1, both); reach(i, j, -1, 1, both); }
    return floor;
}

/**
 * `steps`: how many looks into the lump volumes a ray may spend on its way to and into the dust.
 * Up to 25 more go into its light.
 */
export function makeDustFront(T, { sky, mist, name = 'dust front', steps = 65 }) {
    const { uniform, Fn, vec2, vec3, vec4, float, If, Loop, Break, mix, smoothstep, clamp, select, min, max, exp, pow, sqrt, abs, sin, dot, normalize } = T;
    const shapes = cloudShapeTextures(T), billows = T.texture3D(shapes.billows), detail = T.texture3D(shapes.detail);
    const shared = (value) => { const node = uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    const u = {
        strength: shared(0), height: shared(900), depth: shared(600), ground: shared(0),      // depth: from the foot of the wall to its crest
        roll: shared(0),                               // how far the rolls have turned (m)
        color: shared(new T.Vector3(0.62, 0.43, 0.27)),
        middle: shared(new T.Vector2(0, 0)),           // where along the wall the viewer stood when it appeared, and how far its line bends there
    };
    const su = sky.uniforms, plane = mist.uniforms.front;   // x, z: the way it moves, y: where along that, w: on

    // A wall that comes up rises from the ground, and one that is called off sinks back into it. (Written as
    // functions: a shared node would be worked out in the first branch that needs it and read as zero in all others.)
    const grown = () => u.strength.mul(0.65).add(0.35), tall = () => u.height.mul(grown()), deep = () => u.depth.mul(grown());
    // 1 while lobes of these sizes cover several pixels, 0 once they could only flicker between them
    const seen = (sizes, px) => smoothstep(1.6, 4.2, sizes.div(max(px, 1e-3)));
    const squares = (lumps, sizes, px) => mix(vec3(MEAN), lumps.mul(lumps), seen(sizes, px));

    /**
     * The plain body at a place `side` metres along the wall, y above the ground and `inside`
     * metres behind the plane. s: metres inside the dust, negative in front of it; y, inside:
     * the nearest place on its surface; own: the place itself; up: its height as a share of the crest's.
     */
    const body = (side, y, inside) => {
        const { broad, wide, back: bent } = frontLine(T, side), line = bent.sub(u.middle.y);
        const top = tall().mul(broad.mul(0.13).add(wide.mul(0.05)).add(0.95)).toVar(), up = max(y, 0).div(top).toVar(), off = side.sub(u.middle.x).toVar(), face = deep().toVar();
        const nose = smoothstep(0, 0.26, up).oneMinus().mul(sin(side.div(171).add(wide.mul(1.3))).mul(36).add(44));
        const back = max(face.add(line).sub(nose).add(off.mul(off).div(2 * ARC)).sub(inside), 0).toVar(), lean = max(back.div(face), 1e-6).toVar(), rise = max(up, 1e-6).toVar();
        const r = pow(pow(lean, ROUND).add(pow(rise, ROUND)), 1 / ROUND).add(1e-3).toVar();
        const rate = vec2(pow(lean.div(r), ROUND - 1).div(face), pow(rise.div(r), ROUND - 1).div(top)).length().add(1e-5);
        const pull = float(1).div(max(r, 0.55)).sub(1).toVar();
        return { s: min(r.oneMinus().div(rate), 400).toVar(), y: y.add(max(y, 0).mul(pull)).toVar(), inside: inside.sub(back.mul(pull)).toVar(), own: vec2(y, inside).toVar(), up };
    };

    /**
     * Lets the lobes stand out of a plain body (adds to its s). Large ones first, looked up at the
     * nearest place on it. The smaller ones follow only where they can matter, and they are looked
     * up at the place itself: on the flank of a large lobe the other would drag them out to streaks.
     * `most`: looks it may take, `spent` counts them. `settled`: true for samples behind the first one
     * in the dust, where small lobes change nothing any more once it is deep.
     * Returns how deep in a crease the place lies, 0 on a lobe .. 1.
     */
    const lobes = (at, side, px, most, spent, settled = null) => {
        const { s } = at, near = (from, to) => settled ? s.greaterThan(from).and(s.lessThan(to).or(settled.not())) : s.greaterThan(from);
        // ribs that wind and lean this way and that, drawn out down the face; at its foot the lobes are round
        const along = side.add(sin(at.y.div(230).add(sin(side.div(433)).mul(1.7))).mul(70)).add(at.y.add(at.inside).mul(sin(side.div(1370).add(0.6))).mul(0.15)).toVar();
        const high = (y) => y.add(exp(max(y, -40).div(-160)).oneMinus().mul(60));
        const a = billows.sample(vec3(along, high(at.y).mul(0.65).add(sin(side.div(260).add(1)).mul(35)).add(u.roll.mul(0.5)), at.inside.mul(0.65).add(u.roll)).div(LARGE)).level(0).toVar();
        const f = squares(a.rgb, vec3(450, 200, 95), px).toVar(), rough = a.a.sub(0.5).mul(0.8).add(1).toVar();      // stronger here and weaker there
        const hollow = dot(f, vec3(0.30, 0.28, 0.12)).add(0.30 * MEAN).toVar();
        s.addAssign(a.a.sub(0.5).mul(90).add(dot(vec3(MEAN).sub(f), vec3(240, rough.mul(100), rough.mul(38)))));
        spent.addAssign(1);
        If(most.greaterThan(1.5).and(near(-48, 60)), () => {
            // the large lobes drag the small ones along, so that no pattern shows
            const stir = a.a.sub(0.5).mul(110).toVar();
            const small = vec3(along.add(stir).add(f.y.sub(MEAN).mul(40)), high(at.own.x).mul(0.85).add(stir.mul(0.6)).add(f.x.sub(MEAN).mul(40)), at.own.y.mul(0.85).sub(stir.mul(0.8))).toVar();
            const b = detail.sample(small.add(vec3(0, u.roll.mul(0.64), u.roll)).div(SMALL)).level(0).toVar(), g = squares(b.rgb, vec3(160, 73, 35), px).toVar();
            s.addAssign(b.a.sub(0.5).mul(60).mul(seen(float(95), px)).add(dot(vec3(MEAN).sub(g), vec3(60, 31, 13)).mul(rough)));
            hollow.addAssign(dot(g.sub(MEAN), vec3(0.224, 0.085, 0.02)));
            spent.addAssign(1);
            If(most.greaterThan(2.5).and(near(-8, 12)).and(px.lessThan(14)), () => {
                const more = b.a.sub(0.5).mul(60).toVar();
                const c = detail.sample(vec3(small.x.add(more), small.y.div(0.85).sub(more.mul(0.7)).add(u.roll.mul(0.64)), small.z.div(0.85).add(more.mul(0.5)).add(u.roll)).div(FINE).add(0.37)).level(0).toVar();
                const e = squares(c.rgb, vec3(40, 18, 8.7), px).toVar();
                s.addAssign(c.a.sub(0.5).mul(16).mul(seen(float(24), px)).add(dot(vec3(MEAN).sub(e), vec3(9, 4.5, 1.6)).mul(rough)));
                hollow.addAssign(e.x.sub(MEAN).mul(0.02));
                spent.addAssign(1);
            });
        });
        return hollow;
    };

    /** the mean of the thin dust in front of the surface, where s runs evenly from a to b */
    const thin = (a, b) => {
        const d = b.sub(a).div(AIRY).toVar(), flat = abs(d).lessThan(1e-3);
        return exp(a.div(AIRY)).mul(select(flat, float(1), exp(d).sub(1).div(select(flat, float(1), d))));
    };

    const color = Fn(() => {
        const org = T.cameraPosition, dir = normalize(T.positionWorld.sub(org)).toVar();
        const way = vec3(plane.x, 0, plane.z).toVar(), across = vec3(plane.z.negate(), 0, plane.x).toVar();
        // distance ahead of the wall, shrinking along the ray at `speed`
        const ahead = dot(org, way).sub(plane.y).toVar(), speed = dot(dir, way).negate().toVar();
        const from = dot(org, across).toVar(), sideward = dot(dir, across).toVar(), eye = org.y.sub(u.ground).toVar();
        const pixel = su.tanHalfFov.mul(2).div(T.screenSize.y).toVar();
        // The wall's line is an arc: a ray can meet it on one stretch only. (A viewer who has walked along it no longer
        // stands before its middle, but before a part that lies further back and turns away.)
        const beside = from.sub(u.middle.x).toVar(), apart = ahead.add(beside.mul(beside).div(2 * ARC)).toVar(), toward = speed.sub(beside.mul(sideward).div(ARC)).toVar();
        const curl = sideward.mul(sideward).div(2 * ARC).toVar(), room = toward.mul(toward).sub(curl.mul(4).mul(apart.sub(OUT))).toVar();
        const L = su.cloudLightDir, toLight = vec3(dot(L, across), L.y, dot(L, way)).toVar();      // along the wall, up, out of the wall
        // (what arrives from the sky has come through dusty air: it is warmer than the sky itself)
        const shine = su.cloudLightColor.mul(clamp(su.celestialVisibility, 0, 1)).mul(0.05).toVar(), skylight = mix(su.horizon, su.zenith, 0.4).mul(vec3(1.045, 0.893, 0.722)).toVar();
        // dust throws light on, most of it forward: seen toward the sun its thin rims glow
        const mu = dot(dir, L).toVar(), forward = float((1 - 0.62 * 0.62) * 0.20).div(pow(float(1 + 0.62 * 0.62).sub(mu.mul(2 * 0.62)), 1.5)).toVar();
        const out = vec4(0).toVar();
        If(speed.greaterThan(0).and(ahead.greaterThan(-20)).and(apart.lessThan(OUT).or(room.greaterThan(0).and(toward.greaterThan(0)))), () => {
            const root = sqrt(max(room, 0)).toVar(), both = max(toward.add(root), 1e-6).toVar(), t = max(apart.sub(OUT).mul(2).div(both), 0).toVar();
            const end = min(both.div(max(curl.mul(2), 1e-9)), t.add(9000)).toVar();
            // (a ray that rises leaves over the crest, one that sinks ends in the land)
            end.assign(min(end, select(dir.y.greaterThan(0), tall().mul(1.13).add(REACH).sub(eye), eye.add(30)).div(max(abs(dir.y), 1e-4))));
            const through = float(1).toVar(), veil = float(0).toVar(), looks = float(0).toVar();
            const before = t.toVar(), sBefore = float(-1e4).toVar(), thickBefore = float(0).toVar();
            const within = float(0).toVar(), run = float(0).toVar(), free = float(0).toVar(), leap = float(0).toVar(), s = float(-1e4).toVar(), hollow = float(0.3).toVar();
            // One note per lobe that is met. x: distance, y: metres inside the dust there, z: how deep in a crease, w: how much of the picture it lights.
            const notes = Array.from({ length: NOTES }, () => vec4(0).toVar()), last = float(-1).toVar();
            const note = (write) => notes.forEach((one, k) => If(last.equal(k), () => { write(one); }));
            // (a note on which hardly any of the picture hangs yet moves on with the ray)
            const hung = float(1).toVar(), next = () => select(hung.greaterThan(0.05), min(last.add(1), NOTES - 1), last);
            const place = (at) => body(from.add(sideward.mul(at)), eye.add(dir.y.mul(at)), speed.mul(at).sub(ahead));
            // The smaller of the two, with a soft change from one to the other: the wall does not reach the viewer before its plane does.
            const held = (value, at) => { const limit = speed.mul(at).sub(ahead).add(35).add(at.mul(0.6)).toVar(), more = value.sub(limit); return value.add(limit).sub(sqrt(more.mul(more).add(1600))).mul(0.5); };
            const go = float(0).toVar(), turned = float(0).toVar(), level = float(3).toVar();
            Loop({ start: 0, end: 64, type: 'int' }, ({ i }) => {
                If(t.greaterThanEqual(end).or(through.lessThan(0.02)).or(looks.greaterThanEqual(steps)), () => { Break(); });
                const px = t.mul(pixel).toVar(), spent = max(looks.div(steps), float(i).div(64)).toVar(), at = place(t);
                at.s.assign(held(at.s, t));
                hollow.assign(0.3);
                const known = at.s.greaterThan(-REACH).toVar();
                const settled = within.greaterThan(0.5).and(run.greaterThan(0.5)).toVar();
                // The closer a ray comes to the end of its looks, the fewer sizes of lobes it follows: so it always
                // arrives somewhere. (Once it is in the dust the surface must not change any more.)
                If(within.lessThan(0.5), () => { level.assign(select(spent.lessThan(0.65), float(3), select(spent.lessThan(0.85), float(2), float(1)))); });
                If(known, () => { hollow.assign(lobes(at, from.add(sideward.mul(t)), px, level, looks, settled)); });
                s.assign(at.s);
                const fine = max(px.mul(1.5), 3).toVar(), skin = smoothstep(0.45, 1.05, at.up).mul(14).add(SKIN).toVar();
                // What stands out by half a pixel is much longer than that along a ray. Only when the looks run out do strides grow beyond it.
                const least = max(sqrt(max(px, 0.1)).mul(20), t.mul(0.05).mul(smoothstep(0.5, 0.95, spent))).toVar();
                If(s.greaterThan(0).and(within.lessThan(0.5)), () => {
                    // The surface lies between the last sample and this one. Close in on it, then start just
                    // behind it: every ray looks at the same depths, so neighbours never disagree.
                    If(t.sub(before).greaterThan(fine.mul(1.5)).and(sBefore.lessThan(0)), () => {
                        const far = t.toVar(), sFar = s.toVar(), near = before.toVar(), sNear = max(sBefore, -200).toVar();
                        Loop({ start: 0, end: 2, type: 'int' }, () => {
                            const x = mix(near, far, clamp(sNear.div(sNear.sub(sFar)), 0.1, 0.9)).toVar(), there = place(x);
                            there.s.assign(held(there.s, x));
                            hollow.assign(lobes(there, from.add(sideward.mul(x)), x.mul(pixel), level, looks));
                            If(there.s.greaterThan(0), () => { far.assign(x); sFar.assign(there.s); }).Else(() => { near.assign(x); sNear.assign(there.s); });
                            If(far.sub(near).lessThan(fine).or(abs(there.s).lessThan(1.5)), () => { Break(); });
                        });
                        const entry = mix(near, far, clamp(sNear.div(sNear.sub(sFar)), 0, 1)).toVar();
                        // (the thin dust up to there, by way of the last sample in front of it)
                        veil.addAssign(through.mul(thin(max(sBefore, -900).toVar(), sNear).mul(near.sub(before)).add(thin(sNear, float(0)).mul(entry.sub(near)))));
                        t.assign(entry);
                        s.assign(0.01);
                    });
                    within.assign(1);
                    run.assign(0);
                    note((one) => { hung.assign(one.w); });
                    last.assign(next());
                    note((one) => { one.xyz.assign(vec3(t, s, hollow)); });
                    before.assign(t); sBefore.assign(s); thickBefore.assign(0);
                    t.addAssign(max(skin.mul(0.6), px));
                }).ElseIf(s.greaterThan(0), () => {
                    const x = clamp(s.div(skin.add(px)), 0, 1), thick = x.mul(x.mul(0.5).add(0.5)).mul(DENSE).toVar();
                    const left = exp(thick.add(thickBefore).mul(-0.5).mul(t.sub(before))).toVar(), gain = through.mul(left.oneMinus()).toVar();
                    through.mulAssign(left);
                    // deep inside and going deeper: nothing behind this is ever seen
                    If(run.greaterThan(0.5).and(s.greaterThan(skin.mul(0.9))).and(s.greaterThan(sBefore)), () => { gain.addAssign(through); through.assign(0); });
                    note((one) => { one.w.addAssign(gain); If(run.lessThan(0.5), () => { one.xy.assign(vec2(t, min(s, 9))); }); });
                    before.assign(t); sBefore.assign(s); thickBefore.assign(thick);
                    run.addAssign(1);
                    // (where it stays thin the samples stay close together, or they would step over the gap before the next lobe)
                    t.addAssign(max(skin.mul(0.6), px).mul(run.mul(0.45).mul(smoothstep(4, 14, s)).add(1)));
                }).Else(() => {
                    go.assign(select(known, s.negate().div(smoothstep(-60, -15, s).mul(0.8).add(STEEP - 0.8)), max(s.negate().sub(REACH), 0).div(1.3).add(45)));
                    turned.assign(0);
                    If(within.greaterThan(0.5), () => {
                        const x = clamp(sBefore.div(sBefore.sub(s)), 0, 1), left = exp(thickBefore.mul(-0.5).mul(t.sub(before)).mul(x)).toVar(), gain = through.mul(left.oneMinus()).toVar();
                        note((one) => { one.w.addAssign(gain); });
                        through.mulAssign(left);
                        within.assign(0);
                        leap.assign(0);
                    }).ElseIf(leap.greaterThan(free.add(go).add(least)), () => {
                        // The last stride was longer than what is clear at both of its ends: go
                        // back and take only what is safe.
                        t.assign(before.add(max(free, least)));
                        leap.assign(0);
                        turned.assign(1);
                    });
                    If(turned.lessThan(0.5), () => {
                        // thin dust in front of the surface (not before the stride is accepted, or it would count twice)
                        If(t.greaterThan(before).and(s.greaterThan(-8 * AIRY)), () => { veil.addAssign(through.mul(thin(clamp(sBefore, -900, 0).toVar(), s)).mul(t.sub(before))); });
                        // Clear here and clear there: a stride may be as long as both. How long that
                        // will be follows from how the distance changes on the way.
                        const pace = select(sBefore.greaterThan(-1e3).and(t.greaterThan(before)), clamp(s.sub(sBefore).div(max(t.sub(before), 1e-3)).div(STEEP), -0.5, 1), float(1)).toVar();
                        leap.assign(max(go.mul(pace.oneMinus().div(pace.add(1)).mul(0.9).add(1)), least));
                        free.assign(go);
                        before.assign(t); sBefore.assign(s);
                        t.addAssign(leap);
                    });
                });
            });
            // A ray that skims the wall until its looks run out ends in it: the bright sky behind would shine through as a dot.
            // (If it has just found a surface, that is where it ends.)
            const skims = through.greaterThan(0.02).and(looks.greaterThanEqual(steps)).and(s.greaterThan(-40)).and(t.lessThan(end)).toVar();
            If(skims.and(within.lessThan(0.5)), () => {
                note((one) => { hung.assign(one.w); });
                last.assign(next());
                note((one) => { one.xyz.assign(vec3(before, s, hollow)); });
            });
            If(last.greaterThan(-0.5).and(skims.or(through.lessThan(0.06))), () => { note((one) => { one.w.addAssign(through); }); through.assign(0); });

            // sunny: how much sun comes through to the front, 1 where there is only thin dust before the sky
            const radiance = vec3(0).toVar(), distance = float(0).toVar(), cover = through.oneMinus().toVar(), sunny = through.toVar();
            Loop({ start: 0, end: NOTES, type: 'int' }, ({ i }) => {
                const k = float(i).toVar(), one = vec4(0).toVar();
                If(k.greaterThan(last), () => { Break(); });
                notes.forEach((each, n) => If(k.equal(n), () => { one.assign(each); }));
                If(one.w.greaterThan(0.004), () => {
                    const side = from.add(sideward.mul(one.x)).toVar(), y = eye.add(dir.y.mul(one.x)).toVar(), inside = speed.mul(one.x).sub(ahead).toVar(), px = one.x.mul(pixel).toVar(), unused = float(0).toVar();
                    // How clear the way to the light is at four distances: up to a few metres every lobe counts, far off only the large ones.
                    // (The further off, the more it counts: a shade that a small lobe throws beside itself drowns in the light within the dust.
                    // With all four alike the wall looked like stone.)
                    const d = float(9).toVar(), past = float(0).toVar(), depth = float(0).toVar(), mean = float(0).toVar(), narrowest = float(1).toVar();
                    Loop({ start: 0, end: 4, type: 'int' }, ({ i: n }) => {
                        const j = float(n).toVar(), beside = side.add(toLight.x.mul(d)).toVar(), there = body(beside, y.add(toLight.y.mul(d)), inside.sub(toLight.z.mul(d)));
                        If(there.s.greaterThan(-170), () => { lobes(there, beside, max(px, d.mul(0.22)), select(j.lessThan(0.5), float(3), select(j.lessThan(2.5), float(2), float(1))).toVar(), unused); });
                        const clear = clamp(one.y.sub(there.s).div(d), -1, 1.1).toVar(), until = d.mul(1.6).toVar();
                        mean.addAssign(clear.mul(j.mul(0.4).add(0.35)));
                        If(j.greaterThan(1.5), () => { narrowest.assign(min(narrowest, clear)); });
                        depth.addAssign(clamp(there.s.add(d.mul(0.15)).div(d.mul(0.5).add(SKIN)), 0, 1).mul(DENSE).mul(until.sub(past)));
                        past.assign(until);
                        d.mulAssign(2.8);
                    });
                    // how much of the sky it sees: up and out, close by and further off
                    const open = float(0).toVar();
                    Loop({ start: 0, end: 2, type: 'int' }, ({ i: n }) => {
                        const close = float(n).lessThan(0.5).toVar(), reach = select(close, float(45), float(160)).toVar(), there = body(side, y.add(reach.mul(0.8)), inside.sub(reach.mul(0.6)));
                        If(there.s.greaterThan(-170), () => { lobes(there, side, max(px, reach.mul(0.25)), select(close, float(2), float(1)).toVar(), unused); });
                        open.addAssign(clamp(one.y.sub(there.s).div(reach), -0.2, 1).mul(0.5));
                    });
                    const rise = clamp(y.div(tall()), 0, 1).toVar(), crease = smoothstep(0.12, 0.62, one.z).mul(-0.62).add(1).toVar(), foot = smoothstep(-0.03, 0.42, rise).mul(0.62).add(0.38).toVar(), comes = exp(depth.mul(-0.55)).toVar();
                    const lit = smoothstep(-0.5, 1, mean.div(3.8)).mul(smoothstep(-0.55, 0.25, narrowest).mul(0.6).add(0.4)).toVar();
                    // (the foot is dark: the dust is thickest there, and the wall itself takes away half of its sky)
                    const light = shine.mul(lit.mul(crease).add(forward.mul(comes))).mul(foot.mul(0.8).add(0.2)).add(skylight.mul(max(open, 0).mul(0.65).add(0.35)).mul(crease).mul(foot)).toVar();
                    // Dust throws light on dust, so no hollow is black. What lies deep is lit by dust alone and is redder.
                    light.addAssign(shine.add(su.horizon).mul(0.11));
                    const dull = crease.mul(lit.mul(0.7).add(0.3)).oneMinus().mul(0.2).toVar();
                    const air = exp(pow(one.x.div(su.hazeDist), 1.5).negate());
                    radiance.addAssign(mix(su.horizon, u.color.mul(light).mul(vec3(1, dull.mul(-0.20).add(1), dull.mul(-0.42).add(1))), air).mul(one.w));
                    distance.addAssign(one.x.mul(one.w));
                    sunny.addAssign(comes.mul(one.w));
                });
            });
            // The thin dust in front lies in the open light, but glows only where the sun comes through to it.
            const haze = exp(veil.mul(-THIN)).oneMinus().mul(mix(float(0.5), float(1), cover)).toVar(), away = select(cover.greaterThan(0.1), distance.div(max(cover, 0.1)), t).toVar();
            const front = u.color.mul(skylight.mul(0.80).add(shine.mul(clamp(toLight.z.mul(0.5).add(0.5), 0, 1).mul(0.60).add(0.24).add(forward.mul(0.5).mul(sunny)))));
            radiance.assign(mix(radiance, mix(su.horizon, front, exp(pow(away.div(su.hazeDist), 1.5).negate())), haze));
            cover.assign(through.mul(haze.oneMinus()).oneMinus());
            // Dust driven ahead over the land lies before its foot, the same layer that every material of the scene stands in: so
            // the wall has no lower edge. And the mist takes over as it reaches the viewer: dust that is near lies in the
            // mist's own light by then, and the wall goes only when the mist has closed over the sky behind it.
            const own = mist.light(dir).toVar(), driven = mist.driven(org, dir, away);
            radiance.assign(mix(own.mul(cover), radiance.mul(su.solarSkyVisibility), smoothstep(10, 220, away)).mul(driven.x).add(own.mul(driven.y).mul(cover)));
            out.assign(vec4(radiance, cover).mul(smoothstep(-20, 8, ahead)).mul(smoothstep(0, 0.6, u.strength)));
        });
        return out;
    });

    const material = new T.MeshBasicNodeMaterial({
        transparent: true, depthWrite: false, depthTest: true, fog: false, side: T.DoubleSide, forceSinglePass: true, premultipliedAlpha: false,
        blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
        blendEquationAlpha: T.AddEquation, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor,
    });
    material.name = name;
    {
        const rgba = color().toVar();
        material.colorNode = rgba.rgb;
        material.opacityNode = rgba.a;
    }
    const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material);
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = false;
    mesh.renderOrder = -11;
    let known = 0;
    const heights = new Float32Array(FRONT_LAND.across * FRONT_LAND.along); let felt = 0;      // (the land as it was felt so far)
    Object.assign(mesh.userData, { noWet: true, noSupportCheck: true, noCloudShadow: true, noSSR: true, noSSRSource: true });
    return {
        uniforms: u, mesh, material,
        /** stands the card on the wall; `way` is the unit wind direction, `ahead` metres from the viewer to the wall */
        place(camera, way, ahead, ground) {
            u.ground.value = ground;
            // The wall is a thing of the world: its middle is where the viewer stood when it appeared.
            // (Once it has passed it is not drawn any more, but it is the same wall still.)
            if (!mesh.visible && ahead > -20) {
                const side = camera.position.z * way.x - camera.position.x * way.z; u.middle.value.set(side, bends(side)); known = felt = 0;
                mist.uniforms.landFrame.value.set(way.x, way.z, side, camera.position.x * way.x + camera.position.z * way.z); mist.uniforms.landHere.value = ground;
            }
            mist.uniforms.line.value.copy(u.middle.value);
            // Behind the plane, where the mist has swallowed the land. (In front of it the card would cut off the
            // land in a line.) What stands within 60 m of the viewer is never hidden. It is as high as its crest and
            // the lobes that lean out of it stand before the sky, and no higher.
            const near = Math.max(ahead + BEHIND, 60), x = camera.position.x - way.x * near, z = camera.position.z - way.z * near, high = near * (u.height.value * 1.4 + 60) / Math.max(ahead - REACH, near / 12);
            mesh.position.set(x, ground + high / 2 - 30, z);
            mesh.rotation.set(0, Math.atan2(way.x, way.z), 0);
            mesh.scale.set(Math.max(9000, ahead * 9), high, 1);
            mesh.updateMatrixWorld();
        },
        /**
         * Learns how high the land lies over which it comes, for the dust that is driven ahead of it: a little in every frame
         * while the wall grows, first broadly and then finely, for a height may cost its host a ray. `share`: milliseconds a frame.
         * groundAt(x, z): metres, NaN where there is no land.
         */
        feel(groundAt, camera, share = 0.25) {
            const m = mist.uniforms, { across, along, wide, behind, long } = FRONT_LAND, { image } = mist.land, f = m.landFrame.value;
            const here = groundAt(camera.position.x, camera.position.z); if (!Number.isNaN(here)) m.landHere.value += (here - m.landHere.value) * 0.2;
            const all = plan();
            if (known >= all.length) return;
            const until = performance.now() + share;
            do {
                const [i, j, block] = all[known++], side = f.z + ((i + block / 2) / across - 0.5) * wide, p = f.w + behind - (j + block / 2) / along * long;
                const high = Math.max(-6e4, Math.min(6e4, groundAt(f.x * p - f.y * side, f.y * p + f.x * side)));
                for (let y = j; y < j + block; y++) heights.fill(high, y * across + i, y * across + i + block);
            } while (known < all.length && performance.now() < until);
            if (felt++ % 6 && known < all.length) return;          // (the whole strip is gone through for it)
            dustFloor(heights).forEach((high, k) => { image.data[k] = T.DataUtils.toHalfFloat(high); });
            mist.land.needsUpdate = true;
        },
        dispose() { mesh.parent?.remove(mesh); mesh.geometry.dispose(); material.dispose(); },
    };
}
