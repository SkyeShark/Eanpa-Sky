// The energy shield of a planet, seen from below: light that is added to the sky.
//
// A honeycomb with depth. The view enters a cell at its lower rim and meets one of the walls behind it, or
// leaves through the top, so overhead one looks through it and toward the horizon the walls close to a
// curtain of light. Broad weather and waves wander through the field; the sides of the cells that lie along
// far larger hexagons are its main lines, and packets of light run through those. A thin film spans every
// cell and shimmers like oil on water. What strikes the shield sends a front of whole cells outward, blue
// ahead and warm behind, and filaments along their sides. Rock also leaves a wound: cells that are gone,
// glow, and come back one by one from its edge. Its way in points back to where it fell from.
//
//   const shield = makeEnergyShield(THREE, { noise });              // noise: a texture3D node with four channels of lumps
//   colorNode = shield.light(direction, colour);                    // direction: a unit vector up into the sky
//   shield.update(seconds, { star, burst, tanHalfFov, rock });      // rock: direction it falls from (unit vector), or null
//   shield.flash                                                    // how bright the hits of this moment flash: 0, or about 1
//
// It hangs on a flat ceiling, so high that only directions count: `cells` of them to its height. Every line is
// as wide as a pixel at the least and as much dimmer as it is wider than it should be; where a pixel covers a
// good part of a cell only the mean of the pattern is left, and no cell is looked at any more.
const S3 = Math.sqrt(3), HITS = 6;
const ramp = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const chance = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

/**
 * What strikes the shield at a time: the same moment always holds the same hits. By day they cluster toward
 * the star's place on the shield, and an eruption (`burst(seconds)`, 0..1) raises the strength of those born
 * during it. Once the star has set a patter is left, spread over the whole sky; where rock falls, half of it is that.
 * Each hit: { x, z (cells), age (seconds; below 0 it is still on its way), strength, reach (cells), left (1..0), rock, from }.
 */
export function shieldHits(t, { star, burst = () => 0, rock = null, cells = 22 }) {
    const day = ramp(-0.10, 0.20, star.y), high = Math.max(star.y, 0.15), hits = [], source = typeof rock === 'function' ? rock : () => rock;
    const near = Math.min(1, 1.5 * high / Math.max(1e-3, Math.hypot(star.x, star.z))), sx = star.x / high * cells * near, sz = star.z / high * cells * near;
    for (let i = 0; i < HITS; i++) {
        const life = 6.4 + i * 1.1, at = t / life + i * 0.37, cycle = Math.floor(at), own = (k) => chance(cycle, i * 7 + k), born = (cycle - i * 0.37) * life, eruption = burst(born);
        const from = source(i, cycle), falls = !!from && own(5) < 0.55 * (1 - day);
        if (own(3) < (falls ? 0.60 : 0.66 - 0.35 * eruption * day - 0.16 * day)) continue;      // (by night some hit every five seconds, somewhere)
        const share = Math.sqrt(own(2)), turn = own(1) * Math.PI * 2, away = share * cells * (1.25 - 0.55 * day), age = (at - cycle) * life - (falls ? 1 : 0), force = 0.45 + 0.55 * own(4);
        const strength = falls ? 0.35 + 0.75 * own(4) ** 2 : force * (0.70 + 0.9 * eruption * day) * (1 - 0.35 * share * day) * 0.8;
        hits.push({ x: sx * day + Math.cos(turn) * away, z: sz * day + Math.sin(turn) * away, age, strength, left: 1 - ramp(0.55, 1, (at - cycle)), rock: falls, seed: own(6),
            reach: cells * (falls ? 0.30 + 0.32 * strength : 0.22 + 0.42 * Math.min(1.2, strength)),
            from: falls ? [from.x + (own(7) - 0.5) * 0.16, from.y + (own(8) - 0.5) * 0.10, from.z + (own(9) - 0.5) * 0.16] : null });
    }
    return hits;
}

export function makeEnergyShield(T, { noise, cells = 22, depth = 0.55, shell = 1.05, rainbow = 0.024 }) {
    const { vec2, vec3, vec4, float, uniform, mix, smoothstep, dot, exp, sin, cos, abs, floor, fract, length, sqrt, min, max, step, sign, mod, If, Loop, log, atan, acos, cross, normalize, pow } = T;
    const data = Array.from({ length: HITS * 3 }, () => new T.Vector4()), uHits = T.uniformArray(data, 'vec4');      // (x, z, age, strength), (reach, left, 1 for rock, seed), (where it falls from, -)
    const u = {
        star: uniform(new T.Vector3(0, 1, 0)), press: uniform(new T.Vector4(0, 0, 1, 1)),      // where the star presses on the shield (x, z), how much of it does, strength of the whole lattice
        time: uniform(0), clock: uniform(new T.Vector4()), tanHalfFov: uniform(0.6), count: uniform(0, 'int'),
        hits: uHits, starTint: uniform(new T.Vector3(1, 1, 1)), clear: uniform(-2),               // clear: cosine of the star's rim: before the star itself the lattice steps back
    };
    const hash = (n) => { const v = fract(n.mul(0.1031)).toVar(); v.mulAssign(v.add(33.33)); v.mulAssign(v.add(v)); return fract(v); };
    const bell = (x) => exp(x.mul(x).negate());
    const side = vec2(0.5, S3 / 2);
    /** from the middle of the hexagon a place lies in (inner radius a half) to the place */
    const hexagon = (p) => {
        const r = vec2(1, S3), h = r.mul(0.5), a = mod(p, r).sub(h).toVar(), b = mod(p.sub(h), r).sub(h).toVar();
        return mix(b, a, step(dot(a, a), dot(b, b))).toVar();
    };
    /** the nearest of its sides: how far it is, how far the next one is, and the way to it */
    const nearest = (c) => {
        const half = abs(c).toVar(), slant = dot(half, side).toVar(), far = max(slant, half.x).toVar();
        return { x: float(0.5).sub(far).toVar(), y: float(0.5).sub(max(min(slant, half.x), abs(slant.sub(half.x)))).toVar(), way: mix(vec2(1, 0), side, step(half.x, slant)).mul(sign(c)).toVar() };
    };

    /**
     * The light of the shield along a direction.
     * fine: false for the film alone, without any cell: for mirrors and small pictures of the sky.
     */
    const light = (dir, colour, fine = true) => {
        const up = max(dir.y, 0.05).toVar(), p = dir.xz.mul(float(cells).div(up)).toVar();
        // how many cells one pixel covers, across the view and along it
        const pixel = u.tanHalfFov.mul(2).div(T.screenSize.y).toVar(), most = pixel.mul(cells).div(up.mul(up)).toVar(), even = fine ? smoothstep(0.22, 0.75, most).toVar() : float(1);

        // Weather of the field: broad patches, and waves that run outward from where the star presses.
        const n = noise.sample(vec3(p.mul(0.0105).add(vec2(0.3, 0.7)), u.clock.x)).level(0).toVar(), m = noise.sample(vec3(p.mul(0.0043).add(vec2(0.8, 0.1)), u.clock.y)).level(0).toVar();
        const dist = length(p.sub(u.press.xy)).toVar(), patch = smoothstep(0.36, 0.80, n.a.mul(0.6).add(n.g.mul(0.25)).add(m.b.mul(0.15))).toVar(), press = exp(dist.mul(-0.05)).mul(u.press.z).toVar();
        const crest = sin(dist.mul(0.24).sub(u.time.mul(0.8)).add(n.a.mul(13))).mul(0.5).add(0.5).toVar(), wave = crest.mul(crest).mul(crest).toVar();
        const calm = patch.mul(patch).mul(0.75).add(wave.mul(wave).mul(patch.add(0.35)).mul(press.mul(1.4).add(0.65))).add(press.mul(0.35)).add(0.10).toVar();

        // High as it hangs, the shield still sees the star long after it has set down here.
        const mu = dot(dir, u.star).toVar(), path = sqrt(dir.y.mul(dir.y).add(shell * shell - 1)).sub(dir.y), lit = smoothstep(-0.55, -0.03, path.mul(mu).add(u.star.y).div(shell)).toVar();
        const apart = sqrt(mu.mul(-2).add(2).max(0)).toVar(), toward = exp(apart.mul(-1.6)).mul(lit).toVar(), gold = vec3(1.25, 0.57, 0.20).mul(u.starTint).toVar();
        const violet = colour.mul(vec3(2.4, 0.62, 1.10)).toVar(), dense = smoothstep(0.42, 0.78, n.g.mul(0.65).add(m.g.mul(0.35))).mul(0.6).toVar();
        const hue = mix(mix(colour, violet, dense), gold, toward.mul(0.8).min(0.6)).toVar();

        const body = calm.mul(0.052).add(0.012).toVar(), extra = vec3(0).toVar(), sheen = float(1).toVar();             // light of the field in its own colour, and what has another
        if (fine) If(even.lessThan(1), () => {
            const c = hexagon(p), middle = p.sub(c).toVar(), id = floor(middle.mul(vec2(2, 2 / S3)).add(0.5)).toVar(), own = hash(id.x.add(id.y.mul(57)).add(1013)).toVar(), other = fract(own.mul(57.31)).toVar();
            const near = nearest(c), edge = middle.add(near.way.mul(0.5)).toVar(), close = smoothstep(0.06, 0.26, most).oneMinus().toVar();                       // (edge: the middle of that side; close: one can still tell one side from the next)
            const foot = most.mul(0.8).toVar(), wide = sqrt(foot.mul(foot).mul(0.6).add(0.016 * 0.016)).toVar(), softer = foot.mul(0.8).add(0.055).toVar(), knot = most.mul(0.6).add(0.055).toVar();
            const core = bell(near.x.div(wide)).mul(0.016).div(wide).toVar(), soft = exp(near.x.div(softer).negate()).mul(0.055).div(softer).toVar(), node = bell(near.x.add(near.y).div(knot)).mul(0.055 * 0.055).div(knot.mul(knot)).toVar();

            // Main lines, and the packets that run through some of them: a small head and a long tail.
            const main = float(0).toVar(), packet = float(0).toVar(), force = float(0.58).toVar();
            If(close.greaterThan(0), () => {
                const K = 7, C = hexagon(edge.div(K)), far = nearest(C), at = edge.div(K).sub(C).add(far.way.mul(0.5)).toVar(), which = hash(floor(at.x.mul(4).add(0.5)).add(floor(at.y.mul(4 / S3).add(0.5)).mul(57)).add(701)).toVar();
                main.assign(smoothstep(0.30, 0.62, far.x.mul(K)).oneMinus().mul(close));
                const along = dot(C, vec2(far.way.y.negate(), far.way.x)).mul(sign(far.way.x)).mul(K / 14);
                const z = float(0.78).sub(fract(which.mul(7).add(u.clock.z.mul(floor(which.mul(37).mod(3)).add(2))).sub(along))).mul(14).toVar();
                packet.assign(exp(mix(z.mul(z).mul(-8), z.mul(-0.38), step(0, z))).mul(smoothstep(0.66, 0.74, fract(which.mul(31.7).add(u.clock.w)))).mul(main));
                const line = hash(floor(edge.x.mul(4).add(0.5)).add(floor(edge.y.mul(4 / S3).add(0.5)).mul(57)).add(4111)).toVar();
                force.assign(mix(force, line.mul(line).mul(0.65).add(0.35), close));
            });

            // The wall behind the lower rim: which one the view meets, how high, and how far from its corner.
            const s = dir.xz.mul(float(depth).div(up)).toVar(), three = (v) => vec3(v.x, dot(v, side), dot(v, vec2(0.5, -S3 / 2)));
            const speed = three(s).toVar(), height = sign(speed).mul(three(c)).negate().add(0.5).div(max(abs(speed), 1e-4)).toVar(), q = min(height.x, min(height.y, height.z)).toVar(), one = step(height, vec3(q)).toVar();
            const steep = dot(abs(speed), one).max(1e-3).toVar(), hit = c.add(s.mul(q)).toVar(), beside = abs(dot(vec3(hit.y, hit.y.mul(0.5).sub(hit.x.mul(S3 / 2)), hit.y.mul(0.5).add(hit.x.mul(S3 / 2))), one)).toVar();
            const blur = foot.div(steep).toVar(), thin = blur.add(0.05).toVar(), post = foot.mul(0.7).add(0.022).toVar();
            const inside = smoothstep(blur.oneMinus(), blur.add(1), q).oneMinus().mul(smoothstep(0, 0.10, steep)).toVar(), fade = exp(q.mul(-1.67)).toVar();
            const deep = inside.mul(fade.mul(fade).mul(0.124).add(0.020).add(exp(max(float(0.2887).sub(beside), 0).div(post).negate()).mul(0.022).div(post).mul(fade).mul(0.55)))
                .add(exp(abs(q.sub(1)).div(thin).negate()).mul(0.05).div(thin).mul(smoothstep(0.02, 0.12, steep)).mul(0.35)).toVar();

            // ---- what strikes it
            const front = vec3(0).toVar(), after = float(0).toVar(), gone = float(0).toVar(), mend = float(0).toVar(), heat = float(0).toVar(), bolt = float(0).toVar();
            Loop({ start: 0, end: u.count, type: 'int' }, ({ i }) => {
                const h = uHits.element(i.mul(3)).toVar(), k = uHits.element(i.mul(3).add(1)).toVar(), age = h.z, force = h.w, reach = k.x, far = length(middle.sub(h.xy)).toVar(), fall = far.div(reach).oneMinus().toVar();
                If(age.greaterThan(0).and(fall.greaterThan(0)), () => {
                    const run = exp(age.mul(-1.15)).oneMinus().mul(reach).mul(1.15).toVar(), lead = run.sub(far).sub(own.sub(0.5).mul(1.1)).sub(n.b.sub(0.5).mul(2.4).mul(min(far.mul(0.3), 1))).toVar();
                    const parts = vec3(lead).sub(vec3(0.75, 0.25, -0.15)).div(age.mul(0.35).add(0.55)).toVar(), here = force.mul(sqrt(fall)).mul(exp(age.mul(-0.60))).mul(own.mul(own).mul(1.3).add(0.35)).toVar();
                    front.addAssign(exp(parts.mul(parts).negate()).mul(here));
                    If(lead.greaterThan(0), () => { after.addAssign(force.mul(fall).mul(sqrt(fall)).mul(k.y).mul(exp(lead.mul(-0.20).sub(age.mul(0.42)))).mul(smoothstep(-0.2, 0.8, sin(u.time.mul(other.mul(4).add(2)).add(own.mul(60)))).mul(0.75).add(0.25))); });
                    // filaments run ahead of it, along whole sides
                    If(age.lessThan(2), () => {
                        const way = edge.sub(h.xy).toVar(), off = length(way).add(1e-4).toVar(), turn = atan(way.y, way.x).mul(1.75).add(noise.sample(vec3(edge.mul(0.037), k.w)).level(0).b.sub(0.5).mul(4).mul(min(off.mul(0.22), 1))).add(0.5).toVar();
                        const ridge = abs(fract(turn).sub(0.5)).mul(off).div(1.75);
                        bolt.addAssign(force.mul(smoothstep(0.30, 0.62, ridge).oneMinus()).mul(smoothstep(reach.mul(0.10), reach.mul(0.95), off).oneMinus()).mul(exp(age.mul(-2.3))).mul(sin(u.time.mul(47).add(floor(turn).mul(9))).mul(0.35).add(0.65)).mul(smoothstep(-0.3, 0.3, run.mul(2.2).add(1.5).sub(off))));
                    });
                    // the wound of a rock and its heat: white, then gold, then ember
                    If(k.z.greaterThan(0), () => {
                        const wound = smoothstep(0.8, 6, age).oneMinus().mul(force).mul(2.5).toVar(), rank = far.add(other.sub(0.5).mul(1.5)).toVar();
                        gone.assign(max(gone, step(rank, wound)));
                        mend.addAssign(bell(rank.sub(wound).sub(0.12).div(0.16)).mul(force).mul(step(0.8, age)).mul(step(0.05, wound)));
                        heat.addAssign(force.mul(own.mul(0.75).add(0.55)).mul(bell(far.div(force.mul(0.75).add(0.55))).mul(exp(age.mul(-5))).mul(1.9).add(bell(far.div(force.mul(1.4).add(0.4))).mul(exp(age.mul(-0.75))).mul(1.05))));
                    });
                });
            });
            const keep = gone.oneMinus().toVar(), part = even.oneMinus().toVar();

            const lamp = calm.mul(force).add(main.mul(calm.mul(0.40).add(0.13))).add(packet.mul(1.7)).toVar();
            const field = core.add(soft.mul(0.16)).mul(lamp).add(node.mul(calm.mul(0.30).add(main.mul(0.7)))).add(deep.mul(calm.mul(own.mul(0.5).add(0.5)).add(0.10).add(packet.mul(0.7))));
            body.assign(mix(field.mul(keep), body, even)); sheen.assign(keep);
            extra.addAssign(vec3(1, 0.9, 0.7).mul(packet.mul(core).mul(0.7).mul(keep)));

            // Every cell is a pane with a slant of its own: some catch the star, near it many, far from it few;
            // in the evening many, by day the best of them alone. A pane ends softly at its line.
            const off = apart.sub(own.mul(own).mul(1.1)).sub(0.15).toVar();
            If(abs(off).lessThan(0.28).and(lit.greaterThan(0.004)).and(close.greaterThan(0)), () => {
                const turn = own.mul(Math.PI * 2).toVar(), sways = sin(u.time.mul(other.mul(0.3).add(0.2)).add(own.mul(40))).mul(0.06), face = smoothstep(-0.5, 0.5, c.x.mul(cos(turn)).add(c.y.mul(sin(turn)))).mul(1.1).add(0.35);
                extra.addAssign(gold.mul(bell(off.sub(sways).div(0.09)).mul(lit).mul(pow(other, u.press.w.oneMinus().mul(11).add(2))).mul(face).mul(soft.mul(0.16).add(core.mul(0.60)).add(deep.mul(0.5)).add(0.09)).mul(near.x.div(foot).min(1)).mul(close).mul(keep).mul(2.3)).div(u.press.w));
            });

            // Light of the hits. It is their own: the day does not dim it as much as the lattice.
            If(front.y.add(after).add(bolt).add(mend).add(heat).greaterThan(1e-4), () => {
                const glass = core.mul(1.9).add(soft.mul(0.75)).add(deep.mul(3.2)).add(0.045), left = keep.mul(0.92).add(0.08), hot = heat.mul(core.mul(1.25).add(soft.mul(0.75)).add(0.16).add(deep.mul(2.5).mul(keep))).toVar();
                const cool = after.mul(core.mul(0.75).add(soft.mul(0.30)).add(node.mul(0.5)).add(deep.mul(1.2)).add(0.012)).add(bolt.mul(core.mul(7).add(soft.mul(1.3)).add(node.mul(1.5)))).mul(left).add(mend.mul(core.mul(2.4).add(soft).add(0.10)).mul(0.8));
                const shine = front.mul(vec3(0.80, 0.95, 1.25)).mul(glass).mul(left).add(colour.mul(cool).mul(0.95)).add(vec3(cool.mul(0.12))).add(vec3(1.45, 0.36, 0.07).mul(hot)).add(vec3(0.60, 0.85, 0).mul(hot.mul(hot))).add(vec3(0, 0, 0.5).mul(hot.mul(hot).mul(hot)));
                extra.addAssign(shine.mul(part).mul(u.press.w.mul(0.75).add(0.25)).div(u.press.w));
            });
        });

        // The film: colours of a thin layer whose thickness wanders, brighter at a flat angle.
        const flat = dir.y.oneMinus(), thick = n.a.mul(1.5).add(m.g.mul(0.9)).add(n.b.mul(0.25)).add(1.1).mul(Math.PI * 2);
        const oil = cos(thick.mul(vec3(1, 1.22, 1.50)).add(vec3(0, 0.4, 0.9))).mul(0.5).add(0.5).toVar(), film = oil.mul(oil).mul(vec3(1, 0.85, 1.05)).mul(flat.mul(flat).mul(1.6).add(0.25)).mul(patch.add(wave.mul(0.6)).add(0.25)).mul(rainbow).mul(sheen);
        const open = u.clear.lessThan(-1).select(float(1), smoothstep(u.clear, u.clear.add(0.006), mu).mul(-0.45).add(1));
        return hue.mul(body.mul(open).mul(0.85)).add(film).add(extra).mul(u.press.w).mul(smoothstep(0.012, 0.40, dir.y));
    };

    /** Rock on its way down, and the trail it leaves: from below all of these point back to where it fell from. */
    const fall = (dir) => {
        const sum = vec3(0).toVar(), pixel = u.tanHalfFov.mul(2).div(T.screenSize.y);
        Loop({ start: 0, end: u.count, type: 'int' }, ({ i }) => {
            const h = uHits.element(i.mul(3)).toVar(), k = uHits.element(i.mul(3).add(1)).toVar();
            If(k.z.greaterThan(0).and(h.z.lessThan(2)), () => {
                const place = vec3(h.x, cells, h.y).div(cells).toVar(), far = length(place).toVar(), X = place.div(far).toVar(), M = uHits.element(i.mul(3).add(2)).xyz.toVar(), c = dot(X, M).toVar(), U = normalize(M.sub(X.mul(c))).toVar();
                const beside = dot(dir, cross(X, U)).toVar(), a = atan(dot(dir, U), dot(dir, X)).toVar(), full = acos(c).toVar();
                If(abs(beside).lessThan(0.06).and(a.greaterThan(-0.02)).and(a.lessThan(full.sub(0.02))), () => {
                    // (how far out along its way, in heights of the shield; and how far its head still has to go)
                    const out = far.mul(sin(max(a, 0))).div(sin(full.sub(a))).toVar(), head = max(h.z.negate(), 0).mul(3.4).toVar(), back = out.sub(head).toVar(), since = max(h.z, 0).toVar(), seen = smoothstep(1.4, 2.8, out).oneMinus();
                    const wide = pixel.mul(0.9).add(since.mul(3).add(1).mul(0.0011).mul(h.w).div(out.mul(1.2).add(1))).toVar(), drift = sin(out.mul(9).add(k.w.mul(40)).add(since.mul(1.5))).add(sin(out.mul(23).add(k.w.mul(90)))).mul(since).mul(0.0022), line = beside.add(drift).toVar();
                    const lumps = sin(out.mul(61).add(k.w.mul(50))).mul(sin(out.mul(27).add(k.w.mul(20)))).mul(0.35).add(0.85), trail = exp(mix(back.mul(160), back.div(h.w.mul(0.42).add(0.1)).negate(), step(0, back))).mul(exp(since.mul(-2.2))).mul(lumps);
                    const beam = bell(line.div(wide)).mul(0.008).mul(h.w).div(wide).add(exp(abs(line).div(h.w.mul(0.010).add(0.004)).negate()).mul(0.045));
                    const ball = step(h.z, 0).mul(bell(beside.div(0.0035))).mul(bell(a.sub(atan(head.mul(sin(full)), far.add(head.mul(c)))).div(0.0045))).mul(h.w).mul(5);
                    sum.addAssign(vec3(1.5, 0.78, 0.36).mul(trail.mul(beam)).add(vec3(1.3, 1.1, 0.85).mul(ball)).mul(seen));
                });
            });
        });
        return sum.mul(smoothstep(0.02, 0.12, dir.y));
    };

    const wrap = (x) => x - Math.floor(x), slots = [];
    const shield = {
        light, fall, uniforms: u, hits: [], flash: 0,
        /** star: unit vector to it; burst: strength of an eruption at a time; rock: unit vector to where rock falls from, or null */
        update(t, { star, burst, rock = null, tanHalfFov, clear } = {}) {
            const high = Math.max(star.y, 0.15), near = Math.min(1, 1.5 * high / Math.max(1e-3, Math.hypot(star.x, star.z)));
            u.star.value.copy(star); u.time.value = t % 7200; if (tanHalfFov) u.tanHalfFov.value = tanHalfFov; if (clear !== undefined) u.clear.value = clear;
            u.press.value.set(star.x / high * cells * near, star.z / high * cells * near, ramp(-0.45, 0.05, star.y), 1 - 0.76 * ramp(-0.10, 0.45, star.y));      // (by day a hint, by night a wonder)
            u.clock.value.set(wrap(t * 0.0008), wrap(t * 0.0005), wrap(t / 14), wrap(t * 0.03));
            // (whether rock falls is settled as a hit is born: a moon that sets takes none back that is on its way)
            const born = (i, cycle) => (slots[i]?.cycle === cycle ? slots[i] : (slots[i] = { cycle, rock: rock && { x: rock.x, y: rock.y, z: rock.z } })).rock;
            const hits = shield.hits = shieldHits(t, { star, burst, rock: born, cells }); let flash = 0;
            hits.forEach((h, i) => {
                data[i * 3].set(h.x, h.z, h.age, h.strength); data[i * 3 + 1].set(h.reach, h.left, h.rock ? 1 : 0, h.seed);
                if (h.from) { const l = Math.hypot(...h.from); data[i * 3 + 2].set(h.from[0] / l, h.from[1] / l, h.from[2] / l, 0); }
                if (h.age >= 0) flash += h.strength * Math.exp(-h.age / 0.35);
            });
            u.count.value = hits.length; shield.flash = flash;
        },
    };
    return shield;
}
