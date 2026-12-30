import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {traceOutlines, tracing, PIECE} from '../engine/snow_outline.js';

const SIZE = 160, CELL = 0.0625, LEFT = -5, TOP = -5;
/** A picture as the field draws it: metres to the border of a cushion, metres to the border of the ground, how deep it falls, and how
 *  high the ground of this place itself lies (the upper side stands at nought unless told otherwise). */
const picture = distance => {
    const data = new Uint16Array(SIZE * SIZE * 4), half = T.DataUtils.toHalfFloat;
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
        const [cushion, ground = -cushion, falls = 0.9, own = 1 / cushion > 0 ? 0 : -falls] = distance(LEFT + (i + 0.5) * CELL, TOP + (j + 0.5) * CELL), k = (j * SIZE + i) * 4, near = v => Math.max(-0.4, Math.min(0.4, v));
        data[k] = half(near(cushion)); data[k + 1] = half(near(ground)); data[k + 2] = half(falls); data[k + 3] = half(own);
    }
    return data;
};
/** Metres to the border of a box turned by an angle, positive inside. */
const box = (cx, cz, w, d, turn) => (x, z) => {
    const c = Math.cos(turn), s = Math.sin(turn), a = Math.abs((x - cx) * c + (z - cz) * s) - w / 2, b = Math.abs(-(x - cx) * s + (z - cz) * c) - d / 2;
    return -(Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0));
};
const pieces = ({data, count}) => Array.from({length:count}, (_, i) => { const p = data.subarray(i * PIECE, (i + 1) * PIECE); return {a:[p[0], p[1]], b:[p[2], p[3]], way:[p[4], p[5]], next:[p[6], p[7]], drop:p[8], round:p[10], room:p[12], side:p[14]}; });
const trace = distance => pieces(traceOutlines({picture:picture(distance), size:SIZE, cell:CELL, left:LEFT, top:TOP}));

test('the outline of a slanted plank is one closed, smooth line, from both sides', () => {
    const plank = box(0.3, -0.2, 2.6, 0.42, 0.43), all = trace((x, z) => [plank(x, z)]);
    for (const side of [1, -1]) {
        const line = all.filter(p => p.side === side), ends = new Map();
        assert.ok(line.length > 60 && line.length < 200, `${line.length} pieces for six metres`);
        for (const {a, b} of line) for (const e of [a, b]) { const key = e.map(v => v.toFixed(4)).join(); ends.set(key, (ends.get(key) ?? 0) + 1); }
        assert.ok([...ends.values()].every(n => n === 2), 'every end belongs to two pieces: no gap, no loose end');
        for (const {a, way, drop} of line) {
            const off = Math.abs(plank(...a)), l = Math.hypot(...way);
            assert.ok(off < 0.06, `${off} m from the edge`);         // (corners are round)
            assert.ok(Math.abs(l - 1) < 1e-3 && plank(a[0] + way[0] * 0.1, a[1] + way[1] * 0.1) > 0.04, 'the way points to the higher side');
            assert.ok(Math.abs(drop - 0.9) < 0.01);
        }
        const straight = line.map(({a}) => { const x = a[0] - 0.3, z = a[1] + 0.2, c = Math.cos(0.43), s = Math.sin(0.43); return [x * c + z * s, Math.abs(-x * s + z * c)]; }).filter(([u]) => Math.abs(u) < 0.9);
        for (const [, v] of straight) assert.ok(Math.abs(v - 0.21) < 0.004, `along the plank it runs straight: ${v}`);
    }
    const rim = all.filter(p => p.side === 1 && Math.hypot(p.a[0] - 0.3, p.a[1] + 0.2) < 1);
    assert.ok(rim.length > 40 && rim.every(p => p.round > 0.1 && p.round < 0.26 && p.room < 0.29), 'on something narrow the rim ends in the middle');
});

test('strips laid from the line look upward on both sides', () => {
    const block = box(0, 0, 3, 2, 0.2);
    for (const {a, b, way, side} of trace((x, z) => [block(x, z)])) {
        const along = [b[0] - a[0], b[1] - a[1]], into = [way[0] * side, way[1] * side];
        assert.ok(into[1] * along[0] - into[0] * along[1] >= -1e-6, 'row by row from the line inward, the faces look up');
    }
});

test('halfway between two things the sign of the distance changes, but no line runs there', () => {
    // a flight of treads 0.3 m deep, open at x = 1.2: beside a riser a tread counts as outside of the next step, then as
    // nobody's, then as its own, up to its front and its open side
    const treads = (x, z) => {
        if (Math.abs(z) > 0.9 || x > 1.2) return [Math.abs(z) > 0.9 ? -0.4 : -Math.max(0.004, x - 1.2), -0.4, 0.17];
        const u = z / 0.3 - Math.floor(z / 0.3), riser = (1 - u) * 0.3, edge = Math.min(u * 0.3, 1.2 - x);
        return [riser < CELL * 1.05 ? -riser : riser < CELL * 2.1 ? -0.4 : edge, -0.4, 0.17];
    };
    const line = trace(treads).filter(p => p.side === 1 && p.a[0] > -4 && Math.max(Math.abs(p.a[1]), Math.abs(p.b[1])) < 0.62);
    assert.ok(line.length > 80);
    let sides = 0;
    for (const {a, b} of line) for (const [x, z] of [a, b]) {
        const front = Math.abs(z / 0.3 - Math.round(z / 0.3)) * 0.3, side = Math.abs(x - 1.2);
        assert.ok(front < 0.05 || side < 0.05 || Math.hypot(front, side) < 0.11, `${[x, z]} lies on the front or on the open side of a tread`); if (side < 0.04) sides++;
    }
    assert.ok(sides > 10, 'the open side has its line too');
});

test('a wall on round numbers, whose border runs exactly through the middle of the cells, has a whole outline', () => {
    const wall = box(0, 0, 2.0625, 1.0625, 0), all = trace((x, z) => [wall(x, z), -wall(x, z)]);
    for (const side of [1, -1]) {
        const line = all.filter(p => p.side === side), ends = new Map(); assert.ok(line.length > 60, `${line.length} pieces`);
        for (const p of line) for (const v of [...p.a, ...p.b, ...p.way, ...p.next, p.drop, p.round, p.room]) assert.ok(Number.isFinite(v));
        for (const {a, b} of line) for (const e of [a, b]) { const key = e.map(v => v.toFixed(4)).join(); ends.set(key, (ends.get(key) ?? 0) + 1); assert.ok(Math.abs(wall(...e)) < 0.07, `${e} is off the wall`); }
        assert.ok([...ends.values()].every(n => n === 2), 'closed');
    }
});

test('at any angle, also along the axes, every piece of a flight of stairs faces the higher side', () => {
    // treads 0.31 m deep and 1.7 m wide, each 0.17 m above the last: beside a riser a tread counts as outside, then as nobody's, then as its own
    const DEEP = 0.31, HALF = 0.85, steps = (x, z) => {
        const k = Math.floor(z / DEEP), u = z - k * DEEP, side = HALF - Math.abs(x); if (side < 0 || k < -2 || k > 2) return [Math.max(side, -0.4) < 0 ? Math.max(side, -0.4) : -0.4, Math.min(-side, 0.4), 0.5];
        const riser = k < 2 ? DEEP - u : 9, own = Math.min(u, side); return [riser < CELL * 1.38 ? -riser : riser < CELL * 2.35 ? -0.4 : own, u < CELL * 1.38 || side < CELL * 1.38 ? -own : riser < 0.39 ? riser : -own, 0.17];
    };
    for (const angle of [0.2, 5, 43, 86, 122, 177, 233, 269, 304]) {
        const turn = angle / 180 * Math.PI, c = Math.cos(turn), s = Math.sin(turn), own = (x, z) => [x * c - z * s, x * s + z * c], line = trace((x, z) => steps(...own(x, z))).filter(p => p.side === 1);
        assert.ok(line.length > 120, `${line.length} pieces at ${angle} degrees`); let wrong = 0, sides = 0;
        for (const {a, b, way, next} of line) for (const [[x, z], w] of [[a, way], [b, next]]) {
            const [u, v] = own(x, z), [wu, wv] = own(...w), front = Math.min(...[-2, -1, 0, 1, 2].map(k => Math.abs(v - k * DEEP))), side = HALF - Math.abs(u);
            if (front < 0.02 && side > 0.25 && wv < 0.97) wrong++;                    // a front looks up the stairs
            if (Math.abs(side) < 0.02 && front > 0.2 && wu * -Math.sign(u) < 0.9) wrong++;      // a side looks inward
            if (Math.abs(side) < 0.03) sides++;
        }
        assert.equal(wrong, 0, `${wrong} ends face the wrong way at ${angle} degrees`); assert.ok(sides > 20, `the sides are missing at ${angle} degrees`);
    }
});

test('where an edge begins the line runs on flat for a hand, but not into another line', () => {
    // a bank that begins at x = 0 and falls deeper and deeper
    const bank = trace((x, z) => (x < 0 ? [0.4, 0.4, 0] : [z, -z, x < 0.4 ? 0.12 : 0.9])).filter(p => p.side === 1), beyond = bank.filter(p => Math.min(p.a[0], p.b[0]) < -0.05);
    assert.ok(beyond.length >= 1 && beyond.every(p => Math.abs(p.a[1]) < 0.02 && p.drop < 0.5), `${beyond.length} pieces beyond the end`);
    assert.ok(Math.min(...bank.map(p => Math.min(p.a[0], p.b[0]))) > -0.5);
    // the same bank cut in two: each half finds the other going on
    const gap = trace((x, z) => (Math.abs(x) < 0.1 ? [0.4, 0.4, 0] : [z, -z, 0.12])).filter(p => p.side === 1);
    assert.ok(gap.every(p => Math.abs(p.a[0]) > 0.05 || Math.abs(p.b[0]) > 0.05), 'nothing is laid across');
});

test('a short steep place hardly deeper than the snow is no edge, a deep one is', () => {
    const place = falls => (x, z) => (Math.abs(x) > 0.3 ? [0.4, 0.4, 0] : [z, -z, falls]), count = (falls, deep) => traceOutlines({picture:picture(place(falls)), size:SIZE, cell:CELL, left:LEFT, top:TOP, deep}).count;
    assert.equal(count(0.3, 0.2), 0); assert.ok(count(0.9, 0.2) > 10); assert.ok(count(0.3, 0.05) > 10, 'under thin snow it shows');
});

test('what is far from the viewer is left out, the nearest first', () => {
    const block = box(0, 0, 3, 2, 0.2), all = {picture:picture((x, z) => [block(x, z)]), size:SIZE, cell:CELL, left:LEFT, top:TOP, viewer:{x:-3, z:0}};
    assert.ok(traceOutlines({...all, reach:2}).count < traceOutlines(all).count);
    const few = pieces(traceOutlines({...all, most:10}));
    assert.equal(few.length, 10); assert.ok(few.every(p => p.a[0] < -1), 'on the near side');
    assert.equal(traceOutlines({...all, picture:picture(() => [0.4, 0.4, 0])}).count, 0, 'open ground has no outline');
});

test('a corner stays a corner: along a wall with ribs no point leaves the true edge, or strips would read their ground from the wrong side', () => {
    // half a metre of rib, a third of a metre deep, and as much wall between them
    const rib = (x, z) => { const u = ((x % 0.96) + 0.96) % 0.96, out = u < 0.48 ? 0.33 : 0, side = Math.min(u, 0.48 - u), front = out - z; if (u < 0.48) return z < 0 ? Math.min(front, Math.hypot(Math.max(0, -z), Math.max(0, 0)) + side) : Math.min(front, side); const near = Math.min(u - 0.48, 0.96 - u); return z < 0 ? -z : -Math.min(z, z < 0.33 ? near : Math.hypot(near, z - 0.33)); };
    const edge = (x, z) => { const u = ((x % 0.96) + 0.96) % 0.96, d = [u < 0.48 ? Math.abs(z - 0.33) : 9, u >= 0.48 ? Math.abs(z) : 9]; for (const c of [0, 0.48, 0.96]) d.push(Math.hypot(u - c, Math.max(0, -z, z - 0.33))); return Math.min(...d); };
    const all = trace((x, z) => [rib(x, z)]).filter(p => Math.max(...[p.a, p.b].map(e => Math.abs(e[0]))) < 4); assert.ok(all.length > 150, `${all.length} pieces`);
    const off = all.flatMap(p => [edge(...p.a), edge(...p.b)]); assert.ok(Math.max(...off) < 0.036, `${Math.max(...off).toFixed(3)} m off the edge`);
});

test('a line ends where its own ground jumps to another level, and every piece says how high its ground lies', () => {
    // the edge of a roof, five metres up on the left, one metre up on the right; the land below rises gently
    const land = x => 0.2 * x, picture5 = (x, z) => { const top = x < 0 ? 5 : 1; return [z, -z, top - land(x), z > 0 ? top : land(x)]; };
    const {data, count} = traceOutlines({picture:picture(picture5), size:SIZE, cell:CELL, left:LEFT, top:TOP, base:100}); assert.ok(count > 200);
    for (let i = 0; i < count; i++) { const p = data.subarray(i * PIECE, (i + 1) * PIECE), upper = p[14] > 0; assert.ok(Math.abs(p[16] - p[17]) < 0.2, `one piece from ${p[16]} to ${p[17]}`);
        for (const [x, own] of [[p[0], p[16]], [p[2], p[17]]]) if (Math.abs(x) > 0.7) assert.ok(Math.abs(own - 100 - (upper ? (x < 0 ? 5 : 1) : land(x))) < 0.05, `${own} at ${x}`); }
});

test('a step that the snow buries does not cut the line, or a loaf on a car would gape where its roof passes into the window', () => {
    // an edge whose ground steps down by a hand and a half at x = 0
    const step = (x, z) => [z, -z, 0.9, (z > 0 ? 0 : -0.9) - (x > 0 ? 0.18 : 0)], loose = deep => {
        const ends = new Map(); for (const {a, b, side} of pieces(traceOutlines({picture:picture(step), size:SIZE, cell:CELL, left:LEFT, top:TOP, deep}))) if (side === 1) for (const e of [a, b]) { const key = e.map(v => v.toFixed(4)).join(); ends.set(key, (ends.get(key) ?? 0) + 1); }
        return [...ends].filter(([key, n]) => n === 1 && Math.abs(+key.split(',')[0]) < 1).length; };
    assert.equal(loose(0.25), 0, 'under deep snow it runs on'); assert.ok(loose(0.03) >= 1, 'under thin snow it ends there');
});

test('no strip is laid where its side is too steep for snow, nor down a line steeper than snow can lie', () => {
    const count1 = (falls, lie = () => 0) => pieces(traceOutlines({picture:picture((x, z) => [z, -z, falls(x, z), lie(x) - (z > 0 ? 0 : 0.9)]), size:SIZE, cell:CELL, left:LEFT, top:TOP}));
    const both = count1(() => 0.9), bare = count1((x, z) => (z > 0 ? -0.9 : 0.9)); assert.ok(both.some(p => p.side === 1) && both.some(p => p.side === -1));
    assert.ok(bare.every(p => p.side === -1), 'the upper side holds none'); assert.ok(Math.abs(bare.length - both.length / 2) < 4, 'the lower one is as it was');
    assert.equal(count1(() => 0.9, x => x * 1.9).length, 0); assert.ok(count1(() => 0.9, x => x * 0.6).length > 200);
});

test('the tracing can pause: in slices the same pieces come out, and none of them is a large share of the work', () => {
    // (a yard full of slanted slabs: as many edges as a camp wall has)
    const slabs = []; for (let i = -6; i < 6; i++) for (let j = -6; j < 6; j++) slabs.push(box(i * 0.8 + 0.4, j * 0.8 + 0.4, 0.34, 0.5, 0.3 + i * 0.13 + j * 0.07));
    const all = {picture:picture((x, z) => [Math.max(...slabs.map(f => f(x, z)))]), size:SIZE, cell:CELL, left:LEFT, top:TOP, viewer:{x:0, z:0}, reach:20}, whole = traceOutlines(all); assert.ok(whole.count > 2500, `${whole.count} pieces`);
    let least = null; for (let round = 0; round < 40; round++) {          // (the shortest time of each slice: a busy machine stretches some of them)
        const work = tracing(all), took = []; let step; do { const t = performance.now(); step = work.next(); took.push(performance.now() - t); } while (!step.done);
        assert.equal(step.value.count, whole.count); assert.deepEqual(step.value.data, whole.data); least = least ? least.map((v, i) => Math.min(v, took[i])) : took;
    }
    const sum = least.reduce((a, b) => a + b, 0); assert.ok(least.length >= 20, `${least.length} slices`); assert.ok(Math.max(...least) < sum * 0.35, `the longest of ${least.length} slices is ${(Math.max(...least) / sum * 100).toFixed(0)} % of the work`);
});

test('where there are more edges than strips can be laid, those near the viewer are the same as if all had been traced', () => {
    const slabs = []; for (let i = -6; i < 6; i++) for (let j = -6; j < 6; j++) slabs.push(box(i * 0.8 + 0.4, j * 0.8 + 0.4, 0.34, 0.5, 0.3 + i * 0.13 + j * 0.07));
    const all = {picture:picture((x, z) => [Math.max(...slabs.map(f => f(x, z)))]), size:SIZE, cell:CELL, left:LEFT, top:TOP, viewer:{x:-4.6, z:-4.6}}, name = p => [...p.a, ...p.b, p.side].map(v => v.toFixed(4)).join(), far = p => Math.hypot((p.a[0] + p.b[0]) / 2 + 4.6, (p.a[1] + p.b[1]) / 2 + 4.6);
    const every = pieces(traceOutlines(all)), few = pieces(traceOutlines({...all, most:300})), edge = Math.max(...few.map(far)), names = new Set(few.map(name)); assert.ok(few.length > 290 && few.length <= 300, `${few.length}`);
    assert.ok(edge < 4, `${edge} m`); assert.deepEqual(every.filter(p => far(p) < edge - 1e-4).filter(p => !names.has(name(p))), [], 'none is missing that lies nearer than the last one');
});
