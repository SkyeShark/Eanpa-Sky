// The snow itself: one sheet around the viewer that lies on whatever is topmost there.
//
//   const surface = makeSnowSurface(THREE, { field, shading, quality: { cell: 0.04, side: 12, levels: 4 } });
//   scene.add(surface.mesh);
//   surface.update(camera);       // every frame, processor only
//
// It has two parts.
// The net covers open places. Squares of 16 x 16 cells stand in rings; each ring has cells twice as
// large as the one inside it. The whole pattern moves in steps of its largest cell, so a corner of the
// net always stands on the same places of the world and nothing swims. Toward the edge of its ring
// every second corner slides onto its neighbour: rings meet without a gap or a jump. Cells that would
// come close to an edge of the ground are left out as a whole.
// The hems fill what the net leaves out: strips along the smooth outline of everything that stands out
// of the ground (snow_outline.js). On the upper side of an edge the snow ends in a round rim that
// leans out a little; on the lower side it runs up to the thing and a little below it, and ends there.
// Where net and hem overlap they are the same surface and look the same, so no seam shows.
//
// Below both lies the paint of snow_paint.js. Where the cover grows thin the sheet dives into it.
import { PIECE } from './snow_outline.js';

const SQUARE = 16;

// The rows of a hem, from the border inward: which part, where on it, how much light reaches it.
const quarter = (n, k) => k / n * Math.PI / 2;
const RIM = [
    [0, quarter(2, 2), 0.30], [0, quarter(2, 1), 0.46],                                         // the lip, from its hidden end to the bulge
    ...[0.68, 0.78, 0.88, 0.96, 1].map((light, k) => [1, quarter(4, k), light]),                // the round face
    [2, 1 / 3, 1], [2, 2 / 3, 1], [2, 1, 1],                                                    // and on, below the net
];
const FOOT = [
    [0, quarter(4, 4), 0.24], [0, quarter(4, 3), 0.32], [0, quarter(4, 2), 0.44], [0, quarter(4, 1), 0.60],       // below the thing, rounded down
    [1, 0, 0.78], [1, 0.16, 0.86], [1, 0.34, 0.93], [1, 0.56, 1], [1, 0.78, 1], [1, 1, 1],                        // up to it from outside
];

export function makeSnowSurface(T, { field, shading, quality = {} } = {}) {
    const { Fn, If, Loop, Break, float, vec2, vec3, vec4, uniform, max, min, abs, mix, clamp, smoothstep, fract, select, length, normalize, dot, sin, cos } = T;
    const cell = quality.cell ?? 0.04, levels = Math.max(2, quality.levels ?? 4);
    const side = Math.max(4, Math.round((quality.side ?? 12) / 4) * 4), largest = cell * 2 ** (levels - 1);
    // The field's snow fades out before the border of its window: farther out there is nothing to draw.
    const reach = quality.reach ?? (field.stats?.radius ?? 24) * 0.79 + largest;
    const shadowSteps = quality.shadowSteps ?? 8, raySteps = quality.raySteps ?? 14, mostHems = quality.hems ?? 12000;
    const texel = Math.max(0.02, field.texel ?? quality.texel ?? 0.032), fineTexel = Math.min(texel, field.stats?.nearTexel ?? texel), fineRadius = field.stats?.nearRadius ?? 8;
    const eye = uniform(new T.Vector2()).setGroup(T.renderGroup), middle = uniform(new T.Vector2()).setGroup(T.renderGroup), low = float(field.uniforms.depth ?? 0).mul(2);      // (low: a step that the net may hang over)

    field.cellAt = away => cell * 2 ** Math.min(levels - 1, Math.max(0, Math.ceil(Math.log2((away + largest) / (cell * SQUARE * side / 2 * 0.7)))));

    // ---- the net
    const geometry = new T.InstancedBufferGeometry(), corners = [], order = [];
    for (let j = 0; j <= SQUARE; j++) for (let i = 0; i <= SQUARE; i++) corners.push(i, 0, j);
    for (let j = 0; j < SQUARE; j++) for (let i = 0; i < SQUARE; i++) {
        const a = j * (SQUARE + 1) + i, b = a + 1, c = a + SQUARE + 1, d = c + 1;
        order.push(a, c, d, a, d, b);
    }
    const upright = (n) => new T.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3);
    geometry.setAttribute('position', new T.Float32BufferAttribute(corners, 3));
    geometry.setAttribute('normal', upright(corners.length / 3));
    geometry.setIndex(order);
    const squares = [];
    for (let level = 0; level < levels; level++) {
        const size = cell * 2 ** level, half = side / 2;
        for (let j = -half; j < half; j++) for (let i = -half; i < half; i++) {
            const inner = level > 0 && i >= -half / 2 && i < half / 2 && j >= -half / 2 && j < half / 2;
            const x = i * SQUARE * size, z = j * SQUARE * size, wide = SQUARE * size;
            const near = Math.hypot(Math.max(0, x, -x - wide), Math.max(0, z, -z - wide));
            if (!inner && near < reach + largest) squares.push({ x, z, wide, size, level });
        }
    }
    const rings = new Float32Array(squares.length * 4), ringAttribute = new T.InstancedBufferAttribute(rings, 4);
    geometry.setAttribute('snowRing', ringAttribute);
    geometry.instanceCount = 0;

    // ---- the hems: each piece of the outline carries a strip, one piece long and as many rows deep
    const hems = new T.InstancedBufferGeometry(), rows = RIM.length, strip = [], turn = [];
    for (let k = 0; k < rows; k++) for (const end of [0, 1]) {
        strip.push(end, k, 0);
        if (k + 1 < rows && !end) { const a = k * 2, b = a + 1, c = a + 2, d = a + 3; turn.push(a, c, b, b, c, d); }
    }
    hems.setAttribute('position', new T.Float32BufferAttribute(strip, 3));
    hems.setAttribute('normal', upright(strip.length / 3));
    hems.setAttribute('hemRim', new T.Float32BufferAttribute(RIM.flatMap((r) => [...r, ...r]), 3));
    hems.setAttribute('hemFoot', new T.Float32BufferAttribute(FOOT.flatMap((r) => [...r, ...r]), 3));
    hems.setIndex(turn);
    const pieces = new T.InstancedInterleavedBuffer(new Float32Array(mostHems * PIECE), PIECE);
    ['hemEnds', 'hemWays', 'hemShape', 'hemRoom', 'hemOwn'].forEach((name, i) => hems.setAttribute(name, new T.InterleavedBufferAttribute(pieces, Math.min(4, PIECE - i * 4), i * 4)));
    hems.instanceCount = 0;

    // ---- what both hand to their pixels
    const pass = (type, name) => T.varyingProperty(type, name);
    const vDeep = pass('float', 'vSnowDeep');       // thickness of the snow nobody touched
    const vSlope = pass('vec2', 'vSnowSlope');      // slope of its top
    const vSunk = pass('float', 'vSnowSunk');       // how far this corner was lowered into a print
    const vRim = pass('vec3', 'vSnowRim');          // on a rim: how far its face looks outward, upward, and the light that reaches it
    const vOut = pass('vec2', 'vSnowOut');          // which way outward is
    const vFlat = pass('vec2', 'vSnowFlat');        // the place on the snow, its round faces rolled out flat
    const vWhole = pass('float', 'vSnowWhole');     // 1 at a corner that counts, far below zero at one that does not: so no pixel of a cell with such a corner is drawn, not even on its far edge
    const vNet = pass('vec2', 'vSnowNet');          // the top of the snow nobody touched; of the net the size of a cell, of a strip how far it has left its own level
    /** 1 where the eye follows its ray down into prints, 0 where they are only shaded */
    const closeBy = (xz) => (raySteps > 0 ? smoothstep(13, 17, length(xz.sub(eye))).oneMinus() : float(0));
    /** Is it an edge for snow of this thickness? 0: it falls no deeper than the snow is thick, only a wave; 1: a rim. */
    const rimOf = (drop, deep) => smoothstep(0.95, 1.6, drop.div(max(deep, 0.01)));
    /** How round the end of a cushion of this thickness is, in metres. */
    const roundOf = (deep) => clamp(deep.mul(0.95), 0.012, 0.32);
    // Where the cover is thinner than a finger the sheet goes below what it lies on: there the paint is the snow.
    const dive = (deep) => smoothstep(0.004, 0.034, deep).oneMinus().mul(0.016);

    const ring = T.attribute('snowRing', 'vec4');       // corner by x and z, size of a cell
    const netPlace = Fn(() => {
        // Counted in whole cells of the smallest size, so that squares and rings which share a corner
        // get the very same numbers for it: a difference in the last digit shows as a row of dots.
        const size = ring.z.toVar(), whole = T.round(ring.xy.add(T.positionGeometry.xz.mul(size)).div(cell)).toVar(), flat = whole.mul(cell).toVar();
        const away = max(abs(flat.x.sub(eye.x)), abs(flat.y.sub(eye.y)));
        const end = size.mul(side * SQUARE / 2).sub(largest / 2).toVar();
        const slide = clamp(away.sub(end.mul(0.7)).div(end.mul(0.3)), 0, 1).mul(size.lessThan(largest * 0.75).select(1, 0)).toVar();
        flat.assign(whole.sub(fract(T.positionGeometry.xz.mul(0.5)).mul(2).mul(T.round(size.div(cell))).mul(slide)).mul(cell));

        const edge = field.edge(flat).toVar(), lies = field.top(flat).toVar();
        // No cell may reach over an edge, and none into the round end of a cushion: hems lie there. Only there: where
        // no hem runs, the net stays whole.
        const apart = size.mul(slide.add(1)).mul(0.75).add(0.03).toVar();
        const left = max(apart, select(edge.x.greaterThan(0), roundOf(lies.y).mul(1.25).mul(rimOf(edge.z, lies.y)), float(0)));
        vWhole.assign(select(field.away(flat).greaterThan(left), float(1), float(-20000)));
        // Over a print the net stays as high as the snow nobody touched, but for places where everything
        // around is pressed as well. The eye's ray goes down from there: the walls stand as steep as the
        // field has them, and no cell of the net shows in them.
        const print = field.lying(flat).toVar(), pressed = print.y.toVar(), d = vec2(1, 0).toVar();
        If(pressed.greaterThan(0.002), () => {
            // (as far as the next corners stand here, where one ring passes into the next up to two cells)
            const next = size.mul(slide.mul(1.05).add(1.02)).toVar();
            Loop(8, () => {
                pressed.assign(min(pressed, field.lying(flat.add(d.mul(next))).y));
                d.assign(clamp(vec2(d.x.sub(d.y), d.x.add(d.y)), -1, 1));
            });
        });
        const sunk = max(pressed, 0).mul(print.w).toVar();
        vDeep.assign(lies.y); vSunk.assign(sunk); vSlope.assign(field.slope(flat, clamp(size.mul(0.5), 0.05, 0.16)));
        // Where a low edge fades out it has no strip any more, and is still a step of a hand or two: only there the net may hang over it. (Said by
        // the length of vOut, which means nothing else on the net.)
        const alone = min(abs(edge.x), abs(edge.y)).lessThan(size.mul(slide.add(1)).mul(1.5)).and(edge.z.greaterThan(0)).and(edge.z.lessThan(low));
        vRim.assign(vec3(0, 1, 1)); vOut.assign(vec2(select(alone, 3, 1), 0)); vFlat.assign(flat);
        vNet.assign(vec2(lies.x, size.mul(slide.add(1))));
        return vec3(flat.x, lies.x.sub(sunk).sub(dive(lies.y)).add(size.mul(slide.add(1)).mul(0.006)), flat.y);
    });

    const hemPlace = Fn(() => {
        const ends = T.attribute('hemEnds', 'vec4'), ways = T.attribute('hemWays', 'vec4'), shape = T.attribute('hemShape', 'vec4'), rooms = T.attribute('hemRoom', 'vec4'), owns = T.attribute('hemOwn', 'vec2');
        const here = T.positionGeometry.x, upper = rooms.z.greaterThan(0).toVar();
        const p = mix(ends.xy, ends.zw, here).toVar(), n = normalize(mix(ways.xy, ways.zw, here)).toVar();
        const drop = mix(shape.x, shape.y, here).toVar(), round = mix(shape.z, shape.w, here).toVar(), room = mix(rooms.x, rooms.y, here).toVar();
        const into = select(upper, n, n.negate()).toVar();          // from the border into the ground that this side belongs to
        // (where the line runs into something higher, the snow there is as it was just before)
        const from = select(rooms.w.greaterThan(2.5), ends.zw, select(rooms.w.greaterThan(1.5), ends.xy, p)).toVar();
        const row = select(upper, T.attribute('hemRim', 'vec3'), T.attribute('hemFoot', 'vec3')).toVar(), part = row.x, a = row.y;
        // Beside the edge the ground is read a little way in, on its own side, and goes on straight from there.
        // (On the lower side farther away: a wheel or a sill may look out from under the edge.)
        const free = select(upper, round, room).toVar(), clear = select(upper, float(texel * 2.2), float(texel * 3.2)).toVar();
        const near1 = min(clear, free.mul(0.5)).toVar(), near2 = min(near1.add(texel * 2.5), free.mul(0.95).add(0.01)).toVar();
        const g1 = field.support(from.add(into.mul(near1))).toVar(), g2 = field.support(from.add(into.mul(near2))).toVar();
        // The outline knows on which level the ground of this side lies. Whatever the pictures say farther along, a strip never
        // leaves it: 1 and more is where the ground at so many metres from the edge belongs to something else.
        const own = mix(owns.x, owns.y, here).toVar(), strays = (h, level, d) => abs(h.sub(level)).div(max(min(drop.mul(0.5), d.mul(0.8).add(0.12)), 0.09));
        // Beside a riser the picture climbs, beside a brink it falls: 1 where a place of this side is free of both.
        const open = (xz) => { const e = field.edge(xz).toVar(); return smoothstep(0, 0.03, select(upper, e.x, e.y)); };
        const lost1 = strays(g1, own, near1).greaterThan(1).toVar(), lost2 = strays(g2, own, near2).greaterThan(1).toVar();
        g1.assign(select(lost1, select(lost2, own, g2), g1)); g2.assign(select(lost2, g1, g2));
        // Where the snow fills a hollow (the bend between a car's rear window and its boot) its open side goes down to what really stands there,
        // or one would look in below it.
        const hollow = (field.bare ? select(upper.and(lost1.not()), clamp(g1.sub(field.bare(from.add(into.mul(near1)))).sub(0.01), 0, 0.45), 0) : float(0)).toVar();
        const lean = clamp(g2.sub(g1).div(max(near2.sub(near1), 0.01)), -0.9, 0.9).toVar();
        // Farther in it goes on as the ground does there. (An edge is rounded, as a rule: carried on for a metre, the slope of its first two hands
        // would lift the strip into the air.)
        const near3 = min(near2.add(0.3), free.mul(0.95).add(0.01)).toVar(), g3 = field.support(from.add(into.mul(near3))).toVar();
        const bend = select(near3.sub(near2).lessThan(0.08).or(strays(g3, own, near3).greaterThan(1)), min(lean, 0), clamp(g3.sub(g2).div(max(near3.sub(near2), 0.01)), -0.9, 0.9)).toVar();
        const rises = (to) => lean.mul(min(to, near2)).add(bend.mul(max(to.sub(near2), 0)));
        // What it runs into may be no riser but a slope, a car's rear window: then the ground has risen partway already.
        const climbs = float(0).toVar();
        If(rooms.w.greaterThan(1.5), () => { const long = length(p.sub(from)).toVar(); climbs.assign(clamp(field.support(mix(from, p, 0.4).add(into.mul(near1))).sub(g1).mul(2.5), long.mul(-1.8), long.mul(1.8))); });
        const swell = shading.noise(p.div(0.74), float(31)).x.sub(0.5).mul(1.5).add(shading.noise(p.div(0.27), float(32)).x.sub(0.5).mul(0.5)).toVar();
        // On something narrow the snow lies as a loaf, hardly higher than it is wide.
        // (And no thicker than close to the edge: what shed its snow there has no rim, though farther in it may lie deep.)
        const well = min(near1.add(0.10), free.mul(0.9)).toVar(), within = field.top(from.add(into.mul(well))).toVar(), beside = field.top(from.add(into.mul(near1))).y.toVar();
        const lies = select(strays(within.x.sub(within.y), own, well).greaterThan(1), beside, min(within.y, beside.mul(1.35))).toVar();
        const slim = select(upper, min(round.mul(2.2).div(max(lies, 0.01)), 1), float(1)).toVar(), deep = lies.mul(slim).toVar();
        // Where it falls less deep than the snow is thick there is no rim, only a wave.
        const rim = rimOf(drop, deep).toVar();
        const wide = min(roundOf(deep).mul(swell.mul(0.16).add(1)), round.mul(0.92)).toVar(), out = min(deep.mul(0.20), 0.045).mul(swell.mul(0.35).add(1)).toVar();
        // Below something wide that stands out over the ground snow has drifted in. Close above the ground (a car) it runs out there as flat
        // as snow lies; under what is high up (a cornice, eaves) it lies nearly as deep up to the wall. Without that a bare trench would run
        // along every wall that carries a cornice.
        const belly = deep.mul(0.24).toVar(), shelter = smoothstep(0.24, 0.40, round).toVar(), airy = smoothstep(0.6, 1.6, drop).toVar(), below = mix(round.mul(1.12), max(clamp(deep.mul(1.6), 0.08, 0.45), airy.mul(0.38)), shelter).toVar();
        // It goes on below the net: that begins at latest one and a half of its cells beyond the first corner that counts.
        const far = max(abs(p.x.sub(middle.x)), abs(p.y.sub(middle.y))).add(largest).toVar();
        const cells = float(cell).mul(T.exp2(clamp(T.ceil(T.log2(far.div(cell * SQUARE * side / 2 * 0.7))), 0, levels - 1))).toVar();
        // (which keeps away as far as the snow is round where it lies deepest near here, though it may be thinner right at the edge)
        const last = min(max(cells.mul(0.75).add(0.03), select(upper, max(wide, roundOf(within.y)).mul(1.35), float(0))).add(cells.mul(1.6)).add(0.05), room).toVar();
        const s = sin(a).toVar(), c = cos(a).toVar(), arc = wide.add(out).add(deep).sub(belly).mul(0.5).toVar();
        const x = float(0).toVar(), cut = float(0).toVar(), face = vec2(0, 1).toVar(), rolled = float(0).toVar();
        If(upper, () => {
            If(part.lessThan(0.5), () => {          // the lip: from the bulge in and down
                const lip = belly.add(0.035).add(hollow).toVar();
                x.assign(out.add(0.025).mul(c.oneMinus()).sub(out)); cut.assign(deep.sub(belly).add(lip.mul(s)));
                face.assign(vec2(c.mul(lip), s.negate().mul(out.add(0.025)))); rolled.assign(wide.sub(arc.mul(Math.PI / 2)).sub(belly.add(0.03).mul(a)));
            }).ElseIf(part.lessThan(1.5), () => {   // the round face: a quarter of an ellipse
                x.assign(wide.add(out).mul(c.oneMinus()).sub(out)); cut.assign(deep.sub(belly).mul(s.oneMinus()));
                face.assign(vec2(c.mul(deep.sub(belly)), s.mul(wide.add(out)))); rolled.assign(wide.sub(arc.mul(a.negate().add(Math.PI / 2))));
            }).Else(() => { x.assign(mix(wide, max(last, wide), a)); rolled.assign(x); });
        }).Else(() => {
            If(part.lessThan(0.5), () => {          // below the thing: rounded down to the ground; below something narrow only thinner
                const thin = smoothstep(0, 1, s).mul(0.45).toVar();
                x.assign(below.mul(mix(s, a.mul(2 / Math.PI), shelter.mul(airy.oneMinus()))).negate()); cut.assign(deep.mul(mix(thin, c.oneMinus(), shelter)).add(select(c.lessThan(0.01), float(0.03), float(0)).mul(shelter)));
                face.assign(mix(vec2(deep.mul(s.mul(s.oneMinus())).mul(2.7), below), mix(vec2(s.mul(deep).mul(Math.PI / 2), below), vec2(s.mul(deep), c.mul(below)), airy), shelter)); rolled.assign(x);
            }).Else(() => { x.assign(last.mul(a)); rolled.assign(x); });
        });
        // The face is no moulding: it is lumpy, and here and there a palm of the lower edge has broken off. (Of the lower third: all the way up it looked like a fold in cloth.)
        const bumpy = select(upper.and(part.lessThan(1.5)), rim.mul(smoothstep(0.02, 0.12, deep)), float(0)).toVar();
        If(bumpy.greaterThan(0.01), () => {
            const lump = shading.noise(p.add(into.mul(rolled)).div(0.17), float(33)).x.sub(0.5).add(shading.noise(p.add(into.mul(rolled)).div(0.075), float(34)).x.sub(0.5).mul(0.45)).mul(sin(select(part.lessThan(0.5), float(Math.PI / 2), a.negate().add(Math.PI / 2)))).mul(0.034).toVar();
            const bite = smoothstep(0.60, 0.82, shading.noise(p.div(0.23).add(7.3), float(35)).x).mul(min(deep.mul(0.22), 0.040)).mul(select(part.lessThan(0.5), float(1), c.mul(c).mul(c))).toVar();
            x.addAssign(bite.sub(lump).mul(bumpy)); rolled.addAssign(bite.sub(lump).mul(bumpy).mul(0.5));
        });
        x.assign(select(x.lessThan(0), x.mul(rim), x)); face.assign(normalize(mix(vec2(0, 1), normalize(face.add(vec2(0, 1e-5))), rim)));
        // The height of the untouched snow: some way in as the net has it, close to the edge from the ground of its own side
        // (and level below the thing, however the ground may rise toward it).
        // Toward the end of an edge the net goes on over it, down to the other side. There the strip lies close below the net, whatever the height of
        // its own side is: else it looks out of it in scraps. (And where the net has a gap there, it still closes it.) (Said for each end of a piece, so that it goes over from one to the other.)
        const said = fract(rooms.w).toVar(), quiet = mix(select(said.greaterThan(0.3).or(said.greaterThan(0.06).and(said.lessThan(0.19))), float(1), float(0)), select(said.greaterThan(0.19), float(1), float(0)), here).mul(smoothstep(1.9, 2.4, drop.div(max(deep, 0.01))).oneMinus()).toVar();          // (it never hangs over a high one)
        If(quiet.greaterThan(0.01), () => { quiet.mulAssign(smoothstep(0.35, 0.7, field.top(p.sub(into.mul(texel * 3.4))).y.div(max(deep, 0.01)))); });          // (nor down to a side that carries no snow)
        const inside = mix(float(1), smoothstep(clear.sub(texel * 0.7), clear.add(texel), x), rim).toVar(), spot = p.add(into.mul(x)).toVar(), top = field.top(from.add(into.mul(max(x, 0)))).toVar();
        // (All of it softly: two strips that share an end must not decide differently about it.)
        const there = top.x.sub(top.y).toVar(), here1 = own.add(rises(max(x, 0))).toVar(), past = strays(there, here1, max(x, 0)).toVar(), wrong = smoothstep(0.8, 1.2, past).toVar();
        quiet.mulAssign(wrong.oneMinus());          // (nor where the ground falls away at the end of the edge)
        // What rises suddenly above the level of this side is the ramp of a texel at the next thing. (On the upper side the ground may well rise,
        // on a roof or a rock; but a rail that runs in below a cornice does not climb up to it.)
        const level = g1.add(rises(select(upper, x, max(x, 0)))).sub(lean.mul(near1)).add(deep).toVar(), snowed = top.x.sub(top.y.mul(slim.oneMinus())).toVar();
        wrong.assign(max(wrong, smoothstep(select(upper, 0.06, 0.03), select(upper, 0.14, 0.07), snowed.sub(level).sub(max(x.sub(clear), 0).mul(select(upper, 0.5, 0.35))))));
        inside.mulAssign(min(wrong.oneMinus(), mix(float(1), open(from.add(into.mul(max(x, 0)))), smoothstep(0.05, 0.25, rim).mul(smoothstep(0, texel, x)))));
        // (Over the brink itself a cell of the net runs straight from one level to the other, and is halfway down there on the mean.)
        const lower = min(deep.mul(0.2), 0.03).add(select(upper, drop.mul(0.55).mul(smoothstep(0, cells.mul(1.6), max(x, 0)).oneMinus()), float(0)));
        const full = mix(mix(level, snowed, inside), clamp(snowed, level.sub(deep.mul(0.75)), level.add(deep.mul(0.75))).sub(lower), quiet).add(climbs).toVar();
        const look = from.add(into.mul(min(max(x, near1.add(0.09)), max(room.sub(0.05), 0.02)))).toVar();
        vDeep.assign(mix(deep, top.y.mul(slim), inside)); vSunk.assign(float(0)); vSlope.assign(mix(into.mul(lean), clamp(field.slope(look, float(0.055)), -1.4, 1.4), open(look)));
        vRim.assign(vec3(face, mix(float(1), mix(row.z, float(1), select(upper, smoothstep(0.02, 0.12, hollow).mul(0.6), airy.mul(0.55))), rim))); vOut.assign(into.negate()); vFlat.assign(p.add(into.mul(rolled)));
        // Nothing is drawn where no snow lies on this side (there the paint is the snow), nor where the land falls away below the strip
        // (into something higher it runs on at its own level, and is hidden there); and whatever may still climb like a curtain a pixel throws away.
        vWhole.assign(select(deep.greaterThan(0.012).and(past.lessThan(1.2).or(x.lessThan(clear.add(texel))).or(there.greaterThan(here1))), float(1), float(-20000))); vNet.assign(vec2(full, full.sub(level)));
        // (what carries no cushion is hidden well below the paint, for its edge may be rounder than the outline; where an edge
        // fades out, what went on below the thing goes under the snow; and the last row dives below the net)
        const under = clamp(x.negate(), 0, 0.06).mul(select(upper, float(0), rim.oneMinus())), last1 = select(select(upper, part.greaterThan(1.5), part.greaterThan(0.5)).and(a.greaterThan(0.99)), 0.010, 0);
        return vec3(spot.x, full.sub(cut.mul(rim)).sub(dive(deep).mul(4)).sub(under).sub(last1), spot.y);
    });

    // ---- what a pixel sees
    const windy = clamp(length(field.uniforms.wind ?? vec2(0)).div(9), 0, 1);
    const quarterTurn = (d) => d.assign(vec2(d.y.negate(), d.x));
    const dress = (name, place, sheet) => {
        const material = new T.MeshStandardNodeMaterial({ side: T.DoubleSide });
        material.name = name; material.positionNode = place();
        const footprint = shading.pixel(), grain = shading.pixelMean().toVar(), root = T.positionWorld.xz;
        /** How far it is pressed there, as deep as the sheet stands up (its shading knows the whole depth, as the paint does farther out). */
        const pressed = (xz) => { const l = field.lying(xz).toVar(); return l.y.mul(l.w); };
        /** x: how much lower than around here the place lies on the mean, y: how much has been pressed or pushed up near here */
        const around = Fn(() => {
            const own = field.lying(root).toVar(), mean = float(0).toVar(), marked = max(abs(own.y), own.z.mul(0.1)).toVar(), d = vec2(0.10, 0.045).toVar();
            Loop(4, () => { const l = field.lying(root.add(d)).toVar(); marked.assign(max(marked, abs(l.y))); mean.addAssign(l.y); quarterTurn(d); });
            return vec2(mean.mul(0.25), marked);
        })().toVar();
        // The net is coarser than a print. Beside one the eye's ray goes on, from a little above the
        // net down to where it really meets the snow, and there it is shaded.
        const seat = Fn(() => {
            const at = root.toVar();
            if (raySteps > 0) {
                const near = closeBy(root).toVar();
                If(around.y.greaterThan(0.003).and(near.greaterThan(0)), () => {
                    const ray = T.positionWorld.sub(T.cameraPosition).normalize().toVar();
                    const falls = dot(vSlope, ray.xz).sub(ray.y).toVar();            // how fast the ray nears the ground
                    const way = ray.xz.div(max(falls, 0.14)).toVar();                // how far it goes while it sinks a metre
                    // from a little above, for rims stand up, to the deepest that was pressed near here
                    const step = around.y.add(0.035).div(raySteps).toVar(), sunk = float(-0.025).toVar(), before = float(-0.025).toVar();
                    const over = float(0.025).toVar();
                    Loop(raySteps + 1, () => {
                        over.assign(pressed(root.add(way.mul(sunk))).sub(sunk).sub(vSunk));
                        If(over.lessThan(0), () => { Break(); });
                        before.assign(sunk); sunk.addAssign(step);
                    });
                    // a wall stands between two of these steps: halve the way to it, or it shows as stairs
                    const hit = before.toVar();
                    If(over.lessThan(0), () => {
                        Loop(5, () => {
                            hit.assign(before.add(sunk).mul(0.5));
                            If(pressed(root.add(way.mul(hit))).sub(hit).sub(vSunk).lessThan(0), () => { sunk.assign(hit); }).Else(() => { before.assign(hit); });
                        });
                    });
                    at.assign(root.add(way.mul(hit).mul(near).mul(smoothstep(0.02, 0.09, falls))));
                });
            }
            return at;
        })().toVar();
        /** x: how thick the sheet is there, y: how deep the place lies between its surroundings, z: trampled, w: how deep the snow is that it
         *  stands for. (Toward its end the sheet grows thin, not the snow: shaded as thin snow, through which the ground shines, it ended
         *  in a dark line all around the viewer. And the net's corners stand too far apart to say where a cover thins out: there the
         *  picture does, or its end would be a saw of cells.) */
        const here = Fn(() => {
            const l = field.lying(seat).toVar(), left = max((sheet ? min(vDeep, l.x.add(l.y).mul(l.w)) : vDeep).sub(l.y.mul(l.w)), 0).toVar();
            return vec4(left, smoothstep(0.03, 0.95, max(l.y.sub(around.x), 0).div(0.11)), l.z, left.div(max(l.w, 0.02)));
        })().toVar();
        /** x y: slope that prints give the sheet, z: size of a pixel in metres */
        const shape = Fn(() => {
            const pixel = footprint.toVar(), distance = length(T.positionWorld.xz.sub(eye));
            const e = max(pixel.mul(0.8), mix(float(fineTexel), float(texel), smoothstep(fineRadius * 0.72, fineRadius * 0.94, distance))).toVar();
            const sum = vec2(0).toVar(), d = vec2(1, 0).toVar();
            If(around.y.greaterThan(0.001), () => {
                Loop(4, () => { sum.subAssign(d.mul(field.lying(seat.add(d.mul(e))).y)); quarterTurn(d); });
            });
            return vec3(clamp(sum.div(e.mul(2)), -4, 4), pixel);
        })().toVar();
        // Between two levels a cell would hang like a curtain. How steep it climbs here follows from what neighbouring pixels see of
        // the same cell. Where the net is steep every pixel of it has to lie on the snow of its own place, as the picture has it: so
        // it ends along the edge below and not along its cells. A strip reaches over its edge and cannot ask that: it is cut where it
        // climbs away from its own level, steeper than any slope that snow thins out on.
        const right = T.dFdx(T.positionWorld).toVar(), down = T.dFdy(T.positionWorld).toVar(), climb = vec2(T.dFdx(vNet.x), T.dFdy(vNet.x)).toVar(), turned = right.x.mul(down.z).sub(right.z.mul(down.x)).toVar();
        const steep = length(vec2(climb.x.mul(down.z).sub(climb.y.mul(right.z)), climb.y.mul(right.x).sub(climb.x.mul(down.x)))).div(max(abs(turned), 1e-9)).toVar();
        const hangs = Fn(() => {
            const out = float(0).toVar();
            if (!sheet) out.assign(select(steep.greaterThan(1.9).and(abs(vNet.y).greaterThan(0.12)), 1, 0));
            else If(steep.greaterThan(1.2).and(vOut.x.lessThan(2).or(steep.mul(vNet.y).greaterThan(low))), () => { const l = field.lying(root).toVar(); out.assign(select(abs(field.support(root).add(l.x.add(l.y).mul(l.w)).sub(vNet.x)).greaterThan(vNet.y.mul(smoothstep(2, 3, steep).oneMinus()).mul(0.5).add(0.04)), 1, 0)); });
            return out;
        })().toVar();
        const outward = normalize(vOut).toVar(), rim = normalize(vRim.xy).toVar(), flat = vFlat.add(seat.sub(root)).toVar();
        const relief = shading.relief(flat, grain, here.z, windy).toVar();
        // Thin snow is soft on bumps of the ground below it and has little of its own shape.
        const body = smoothstep(0.004, 0.05, here.w).toVar(), own = relief.xy.mul(body.mul(0.8).add(0.2)).toVar();
        const slope = vSlope.add(shape.xy).toVar(), dip = relief.z.mul(body).toVar(), hollow = clamp(here.y.add(dip.mul(0.4)), 0, 1).toVar();
        // The face of a rim looks outward: the sheet bent over the edge, and its relief bent with it.
        const facing = Fn(() => {
            const n = vec3(outward.x.mul(rim.x), rim.y, outward.y.mul(rim.x)).sub(vec3(slope.x, 0, slope.y).mul(max(rim.y, 0))).toVar();
            const across = vec2(outward.y, outward.x.negate()), climbs = vec3(outward.x.mul(rim.y).negate(), rim.x, outward.y.mul(rim.y).negate());
            return normalize(n.sub(vec3(across.x, 0, across.y).mul(dot(own, across))).add(climbs.mul(dot(own, outward))));
        })().toVar();
        const light = vRim.z;
        // (As white where it is thin as where it is thick: under its holes lies the paint, which shows bare ground by itself. Darker, a thin
        // sheet lay on that paint in flecks, as camouflage does.)
        // From below, the underside of a cover that hangs over the eaves: a dark, blue line.
        const under = mix(vec3(0.36, 0.40, 0.45), vec3(1), smoothstep(-0.45, -0.05, rim.y)), shade = mix(vec3(0.52, 0.55, 0.60), vec3(1), smoothstep(0.25, 0.70, light));
        material.colorNode = vec4(shading.colour({ slope: slope.add(own), trampled: here.z, hollow, footprint: shape.z }).mul(under).mul(shade), 1);
        material.roughnessNode = shading.roughness;
        material.metalnessNode = shading.metalness;
        material.normalNode = shading.toView(facing);
        // A hollow sees less of the sky, but white walls throw most of it back.
        material.aoNode = mix(float(1), float(0.76), hollow).mul(light);
        // Where the cover gets thin, tufts and stones stand out of it: in snow that is thin everywhere. In deep snow a thin place is the round
        // end of a cushion, on a wall or before a steep face, and that is a smooth line: with holes in it, it hung before the sky like torn
        // paper. (Cells that reach over an edge have a corner that counts as none: such a cell is left out as a whole.)
        material.maskNode = Fn(() => {
            const thin = here.x.lessThan(0.026).toVar(), grain = float(0.5).toVar(), young = (field.uniforms.depth ? smoothstep(0.035, 0.08, field.uniforms.depth).oneMinus() : float(1)).toVar();
            If(thin.and(shape.z.lessThan(0.04)).and(young.greaterThan(0)), () => {
                const tuft = shading.noise(seat.mul(13), float(21)).x.mul(0.6).add(shading.noise(seat.mul(41), float(22)).x.mul(0.4));
                grain.assign(mix(tuft, float(0.5), smoothstep(0.01, 0.04, shape.z).max(young.oneMinus())));
            });
            return vWhole.greaterThan(0).and(hangs.lessThan(0.5)).and(here.x.greaterThan(grain.mul(mix(0.006, 0.022, young)).add(0.002)));
        })();
        // Prints, tracks and heaps throw their own shadow: a short walk toward the sun over the
        // snow. Walls and roofs are left to the shadow map.
        const sunlit = (toward) => Fn(([l]) => {
            const lit = float(1).toVar();
            If(around.y.greaterThan(0.003).and(shape.z.lessThan(0.03)).and(l.y.greaterThan(0.005)), () => {
                const flatWay = max(length(l.xz), 1e-3).toVar(), way = l.xz.div(flatWay).toVar(), over = float(0).toVar(), d = float(0.013).toVar();
                // how fast the light rises above the slope that the snow lies on
                const rise = l.y.div(flatWay).sub(dot(vSlope, way)).toVar(), low = field.lying(seat).y.toVar();
                Loop(shadowSteps, () => {
                    const wall = low.sub(field.lying(seat.add(way.mul(d))).y).sub(rise.mul(d));
                    over.assign(max(over, wall.div(d.mul(0.07).add(0.004))));
                    d.mulAssign(1.58);
                });
                lit.assign(mix(smoothstep(0, 1, over).oneMinus(), float(1), smoothstep(0.018, 0.03, shape.z)));
            });
            return lit;
        })(toward);
        shading.light(material, { sunlit: shadowSteps > 0 ? sunlit : null, dip, footprint: shape.z });
        return material;
    };
    const material = dress('snow with thickness', netPlace, true), hemMaterial = dress('snow along edges', hemPlace, false);

    const mesh = new T.Mesh(geometry, material), hem = new T.Mesh(hems, hemMaterial);
    mesh.name = 'snow'; hem.name = 'snow along edges'; mesh.add(hem);
    for (const m of [mesh, hem]) Object.assign(m, { frustumCulled: false, renderOrder: -5, receiveShadow: true, castShadow: false });
    hem.visible = false;
    const stats = { triangles: 0, squares: 0, allSquares: squares.length, hems: 0, hemTriangles: 0, cell, largest, reach };
    const frustum = new T.Frustum(), view = new T.Matrix4(), box = new T.Box3(), stand = new T.Vector3();
    let disposed = false, traced = -1;
    // Ripples are laid by the wind that blows while snow comes down. They keep their direction and
    // their places: a wind that turns later only wears them away.
    const ripple = shading.uniforms?.ripple?.value ?? new T.Vector2(), air = new T.Vector2(1, 0);
    let strength = 0, counted = 0, lay = false;
    const ripples = () => {
        const { wind, fallen, depth } = field.uniforms, speed = wind?.value.length() ?? 0, now = fallen?.value ?? 0, t = Math.max(0, Math.min(1, (speed - 4) / 6));
        const lies = (depth?.value ?? 0) > 0.004, wanted = t * t * (3 - 2 * t);
        if (strength < 0.02 && speed > 0.5) air.copy(wind.value).divideScalar(speed);
        if (!lies) strength = 0;
        else if (!lay) strength = wanted;
        else strength += (wanted - strength) * (1 - Math.exp(-Math.max(0, now - counted) / 0.03));
        lay = lies; counted = now; ripple.copy(air).multiplyScalar(strength);
    };
    // The pieces of the outline by tiles of three metres. The buffer is filled anew only when a new outline has
    // been traced or other tiles come into view.
    const TILE = 3, tiles = new Map(); let shown = '';
    const follow = () => {
        const { data, count = 0, version = 0 } = field.hems ?? {}, fresh = version !== traced;
        if (fresh) {
            traced = version; tiles.clear();
            for (let i = 0; i < Math.min(count, mostHems); i++) {
                const o = i * PIECE, x = Math.floor(data[o] / TILE), z = Math.floor(data[o + 1] / TILE), key = x + ' ' + z;
                if (!tiles.has(key)) tiles.set(key, { x: x * TILE, z: z * TILE, list: [] });
                tiles.get(key).list.push(o);
            }
        }
        let seen = ''; const inView = [];
        for (const [key, tile] of tiles) {          // (a strip reaches up to a metre from its line)
            box.min.set(tile.x - 1, stand.y - 40, tile.z - 1); box.max.set(tile.x + TILE + 1, stand.y + 25, tile.z + TILE + 1);
            if (frustum.intersectsBox(box)) { inView.push(tile); seen += key + ','; }
        }
        if (!fresh && seen === shown) return;
        shown = seen; let n = 0;
        for (const { list } of inView) for (const o of list) { for (let k = 0; k < PIECE; k++) pieces.array[n + k] = data[o + k]; n += PIECE; }
        if (n) { pieces.clearUpdateRanges(); pieces.addUpdateRange(0, n); pieces.needsUpdate = true; }
        n /= PIECE; hems.instanceCount = n; hem.visible = n > 0; stats.hems = n; stats.hemTriangles = n * (rows - 1) * 2;
    };
    return {
        mesh, hem, material, materials: [material, hemMaterial], stats,
        update(camera) {
            if (disposed) return;
            ripples();
            camera.updateWorldMatrix(true, false);
            stand.setFromMatrixPosition(camera.matrixWorld);
            eye.value.set(stand.x, stand.z);
            view.copy(camera.matrixWorld).invert().premultiply(camera.projectionMatrix);
            frustum.setFromProjectionMatrix(view, camera.coordinateSystem, camera.reversedDepth);
            follow();
            const cx = Math.round(stand.x / largest) * largest, cz = Math.round(stand.z / largest) * largest;
            middle.value.set(cx, cz);
            let n = 0;
            for (const s of squares) {
                const x = cx + s.x, z = cz + s.z;
                box.min.set(x, stand.y - 40, z); box.max.set(x + s.wide, stand.y + 25, z + s.wide);
                if (!frustum.intersectsBox(box)) continue;
                rings[n * 4] = x; rings[n * 4 + 1] = z; rings[n * 4 + 2] = s.size; n++;
            }
            ringAttribute.clearUpdateRanges(); ringAttribute.addUpdateRange(0, n * 4); ringAttribute.needsUpdate = true;
            geometry.instanceCount = n;
            stats.squares = n; stats.triangles = n * SQUARE * SQUARE * 2 + stats.hemTriangles;
        },
        dispose() { if (disposed) return; disposed = true; geometry.dispose(); hems.dispose(); material.dispose(); hemMaterial.dispose(); },
    };
}
