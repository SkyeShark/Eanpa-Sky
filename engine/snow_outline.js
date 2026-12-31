// The outline of everything that stands out of the ground, as short pieces of a smooth line.
//
//   const { data, count } = traceOutlines({ picture, size, stride, cell, left, top, base, deep, viewer, reach });
//
// picture: four half floats a texel, as snow_field.js draws them. x: metres to the border of a cushion
// (positive on it), y: metres to the border of the ground beside things (positive on it), z: how deep
// it falls there, negative where that side is too steep for snow, w: how high the middle of that drop lies, above `base`. The first two are smooth, so the line where
// one of them is zero is known to a few millimetres, though a texel measures centimetres. What is left of the texels, a
// slow wave of some millimetres, is smoothed away along the line, but a corner stays a corner: no point leaves its place by
// more than a third of a texel, or strips along the line would read their ground from the wrong side of it. For the same reason a
// line ends where its own ground jumps: there it has slipped from one edge onto another. Along it snow_surface.js builds
// the round end of the snow. deep: metres of snow, for a short edge that is hardly deeper than that is none.
//
// data: 18 numbers a piece, two ends each:
//   x z of both ends | the way toward the higher side, x z of both | drop of both, how round the rim
//   may be of both (metres to the middle of a narrow thing) | room of both, 1 a cushion's rim or -1 the
//   ground's, 1 for a piece that runs on beyond the end of an edge, 2 (3) for one that runs into something
//   higher: the snow there is as it is at its first (second) end; and an eighth more where the open snow goes on over its first end, a quarter
//   where it does over the second | height of its own
//   ground at both, in the world, good to a few centimetres
// On the ground's side "round" is half the width of the thing it runs up to. Room: how far a strip may
// go on over the ground of its side until something else begins.
// All pieces run so that strips laid from the line into their own ground look upward.
export const PIECE = 18;

let table = null;
const halves = () => {
    if (table) return table;
    table = new Float32Array(65536);
    for (let h = 0; h < 65536; h++) {
        const e = (h >> 10) & 31, f = h & 1023, v = e === 0 ? f * 2 ** -24 : e === 31 ? 65504 : 2 ** (e - 15) * (1 + f / 1024);
        table[h] = h & 32768 ? -v : v;
    }
    return table;
};

// (Math.hypot takes many times as long as this.)
const length = (x, z) => Math.sqrt(x * x + z * z);

// what is kept of a point: x z in the world, way toward the higher side, drop, round, room, height of its own ground, 1 if no snow holds there
const POINT = 9;

/** All of it at once. */
export function traceOutlines(options) { const work = tracing(options); for (;;) { const { done, value } = work.next(); if (done) return value; } }

/** The same in slices: whoever runs it may do something else at every `yield`. None of them takes much longer than a millisecond. */
export function* tracing({ picture, size, stride = size * 4, cell, left, top, base = 0, deep = 0.1, viewer = null, reach = Infinity, most = 12000, far = 1, smoothing = 9, coarse = () => 0.05 }) {
    // (over one cell a distance changes by one cell at most; more is a jump, past the middle between two things)
    const value = halves(), last = size - 1.001, jump = cell * 1.3; yield;
    /** the picture between its texels; x and z in texels, channel 0 or 1 */
    const at = (c, x, z) => {
        x = Math.min(last, Math.max(0, x)); z = Math.min(last, Math.max(0, z));
        const i = x | 0, j = z | 0, u = x - i, v = z - j, k = j * stride + i * 4 + c;
        return (value[picture[k]] * (1 - u) + value[picture[k + 4]] * u) * (1 - v) + (value[picture[k + stride]] * (1 - u) + value[picture[k + stride + 4]] * u) * v;
    };
    const slope = (c, x, z, dx, dz) => {
        const own = at(c, x, z), a = at(c, x + dx, z + dz) - own, b = own - at(c, x - dx, z - dz);
        // (where the distance jumps, that side says nothing)
        return Math.abs(a) > jump ? (Math.abs(b) > jump ? 0 : b) : Math.abs(b) > jump ? a : (a + b) / 2;
    };
    /** How far the ground goes on from (x, z) along (dx, dz), in metres; negative if it ends at a border like this one. */
    const walk = (c, x, z, dx, dz) => {
        let before = 0, highest = 0;
        for (let d = 0.5; d * cell < far; d += 0.5) {
            const v = at(c, x + dx * d, z + dz * d);
            if (v < before - cell * 0.75) return d * cell + Math.max(0, Math.abs(v));      // something higher stands there
            if (v < highest - cell * 0.2 && (highest < 0.39 || v < 0.2)) return -d * cell - Math.max(0, v);
            before = v; if (v > highest) highest = v;
        }
        return far;
    };
    /** Metres to the far side of the thing itself, from its border inward. */
    const across = (x, z, dx, dz) => {
        let highest = 0;
        for (let d = 0.5; d * cell < 0.9; d += 0.5) {
            const v = -at(1, x + dx * d, z + dz * d); if (v > highest) highest = v; if (v >= highest - cell * 0.2) continue;
            // (0.4 m is as far as the picture measures: farther in it says that no edge is near. Then the thing goes on.)
            return highest > 0.4 - cell * 1.6 && at(1, x + dx * (d + 1.5), z + dz * (d + 1.5)) > 0.39 ? 0.9 : Math.max(0.02, d * cell + Math.max(0, v));
        }
        return 0.9;
    };
    /** How wide it is there: at its corner one look leaves it sideways after a hand's breadth, so the widest of three counts. */
    const width = (x, z, dx, dz) => { const s = Math.SQRT1_2; let w = across(x, z, dx, dz); for (const t of [s, -s]) if (w < 0.9) w = Math.max(w, across(x, z, dx * s - dz * t, dx * t + dz * s)); return Math.min(w, 0.9); };
    let points = new Float64Array(POINT * 4096), links = new Int32Array(8192).fill(-1), n = 0;
    const pieces = [], sideOf = [];
    const grow = () => {
        if ((n + 1) * POINT <= points.length) return;
        const more = new Float64Array(points.length * 2), join = new Int32Array(links.length * 2).fill(-1); more.set(points); join.set(links); points = more; links = join;
    };
    /** One end of a piece: on the line between two neighbouring texels, `along` 0 by x or 1 by z. */
    const end = (c, i, j, along) => {
        const k = j * stride + i * 4 + c, next = along ? stride : 4, a = value[picture[k]], b = value[picture[k + next]], t = a === b ? 0.5 : a / (a - b);
        const x = i + (along ? 0 : t), z = j + (along ? t : 0);
        // (which way it rises between the two texels is certain)
        let gx = slope(c, x, z, 1, 0), gz = slope(c, x, z, 0, 1); if (along && gz * (b - a) < 0) gz = 0; if (!along && gx * (b - a) < 0) gx = 0;
        const l = length(gx, gz); if (l < cell * 0.2) { gx = along ? 0 : Math.sign(b - a); gz = along ? Math.sign(b - a) : 0; } else { gx /= l; gz /= l; }
        grow();
        // for the ground the distance grows away from the thing: turn it round, so that it always points to the higher side
        const s = c ? -1 : 1, q = n * POINT;
        points[q] = left + (x + 0.5) * cell; points[q + 1] = top + (z + 0.5) * cell; points[q + 2] = gx * s; points[q + 3] = gz * s;
        points[q + 4] = Math.max(Math.abs(value[picture[k + 2 - c]]), Math.abs(value[picture[k + next + 2 - c]]));
        // (told by the texel on its own side)
        const own = k - c + (picture[k] >> 15 ? next : 0); points[q + 7] = base + value[picture[own + 3]]; points[q + 8] = value[picture[own + 2]] < 0 ? 1 : 0;
        sideOf.push(c); return n++;
    };
    // Which side every texel lies on: a bit for each, thirty-two in a number, for both lines. Where two neighbours differ is asked of all thirty-two at once,
    // and only those places are looked at. (The page asks for this once in some seconds, so it runs as code that the browser has not warmed up: the fewer turns the better.)
    const words = Math.ceil(size / 32), bits = [new Int32Array((size + 1) * (words + 1)), new Int32Array((size + 1) * (words + 1))], both = new Uint32Array(picture.buffer, picture.byteOffset, picture.length >> 1);
    const pack = (j0, j1) => {
        const [first, second] = bits;
        for (let j = j0; j < j1; j++) for (let w = 0, k = j * stride >> 1, o = j * (words + 1); w < words; w++, o++) {
            let x = 0, y = 0; const many = Math.min(32, size - w * 32);
            for (let t = 0; t < many; t++, k += 2) { const v = both[k]; x |= (v >>> 15 & 1) << t; y |= (v >>> 31) << t; }
            first[o] = x; second[o] = y;
        }
    };
    for (let j = 0; j < size; j += 32) { pack(j, Math.min(size, j + 32)); yield; }
    /** of 32 places from word o on: where the neighbour to the right, the one below, and any of the four of a cell lies on the other side */
    const right = (l, o) => l[o] ^ (l[o] >>> 1 | l[o + 1] << 31), under = (l, o) => l[o] ^ l[o + words + 1], cellOf = (l, o) => { const x = under(l, o); return right(l, o) | x | x >>> 1 | under(l, o + 1) << 31; };
    /** (the last column and the last row have no cell of their own) */
    const inside = (w) => { const many = size - 1 - w * 32; return many >= 32 ? -1 : many > 0 ? (1 << many) - 1 : 0; };
    // (halfway between two things the sign changes as well, but there both are far from any line)
    const near = (p, q) => { const a = Math.abs(value[picture[p]]), b = Math.abs(value[picture[q]]); return Math.min(a, b) < cell * 1.75 && a + b < cell * 3.4; };
    // Only what lies within reach is wanted, and only so many pieces, the nearest first: in thin snow every step of a staircase is an edge.
    // So the ends that can carry a strip are counted by their distance, and nothing is followed that lies three metres beyond the last one that can count.
    let outer = Infinity;
    if (viewer) {
        const rings = new Int32Array(Math.ceil(size * cell * 2.9)), vx = (viewer.x - left) / cell - 0.5, vz = (viewer.z - top) / cell - 0.5; let sum = 0, r = 0;
        const holds = (k, c, next) => (near(k + c, k + next + c) && !(value[picture[k + (picture[k + c] >> 15 ? next : 0) + 2]] < 0) ? 1 : 0);
        const count = (j0, j1) => { for (let j = j0; j < j1; j++) for (let w = 0, o = j * (words + 1); w < words; w++, o++) for (let c = 0; c < 2; c++) for (const next of [4, stride]) {
            let m = (next === 4 ? right(bits[c], o) : under(bits[c], o)) & inside(w);
            for (; m; m &= m - 1) { const i = w * 32 + 31 - Math.clz32(m & -m); rings[Math.min(rings.length - 1, length(i - vx, j - vz) * cell * 2 | 0)] += holds(j * stride + i * 4, c, next); }
        } };
        for (let j = 0; j < size - 1; j += 24) { count(j, Math.min(size - 1, j + 24)); yield; }
        while (r < rings.length && sum < most * 1.35) sum += rings[r++];
        outer = Math.min(reach, r < rings.length ? r / 2 : Infinity) + 3;
    }
    const found = [0, 0, 0, 0];
    // Two cells beside each other share an end, and so do two that lie one below the other: the last of each is remembered, with the cell it belongs to.
    const below = new Int32Array(size * 2), belowIn = new Int32Array(size * 2).fill(-1), beside = [0, 0], besideIn = [-1, -1];
    /** the line c through one cell */
    const through = (c, i, j) => {
        const k = j * stride + i * 4 + c, a = picture[k] >> 15, b = picture[k + 4] >> 15, d = picture[k + stride] >> 15, e = picture[k + stride + 4] >> 15, m = j * size + i, u = c * size + i, left1 = besideIn[c] === m ? beside[c] : -1; let f = 0;
        if (a !== b && near(k, k + 4)) found[f++] = belowIn[u] === j ? below[u] : end(c, i, j, 0);
        if (b !== e && near(k + 4, k + stride + 4)) { found[f++] = beside[c] = end(c, i + 1, j, 1); besideIn[c] = m + 1; }          // (the right end of this cell is the left one of the next)
        if (d !== e && near(k + stride, k + stride + 4)) { found[f++] = below[u] = end(c, i, j + 1, 0); belowIn[u] = j + 1; }
        if (a !== d && near(k, k + stride)) found[f++] = left1 >= 0 ? left1 : end(c, i, j, 1);
        for (let g = 0; g + 1 < f; g += 2) {
            const p = found[g], q = found[g + 1], a1 = p * POINT, b1 = q * POINT, long = length(points[a1] - points[b1], points[a1 + 1] - points[b1 + 1]);
            // Its own ground lies on one level (as steep as snow holds at most, and over a step that the snow buries it runs on), and one side of it is the higher one.
            if (Math.abs(points[a1 + 7] - points[b1 + 7]) > Math.max(0.07, deep * 0.9) + 1.3 * long + Math.abs(points[a1 + 7] - base) / 600 || points[a1 + 2] * points[b1 + 2] + points[a1 + 3] * points[b1 + 3] < -0.3) continue;
            pieces.push(p, q, c);
            links[links[p * 2] < 0 ? p * 2 : p * 2 + 1] = q; links[links[q * 2] < 0 ? q * 2 : q * 2 + 1] = p;
        }
    };
    /** all cells of a row, from i0 to before i1 */
    const row = (j, i0, i1) => {
        for (let w = i0 >> 5, o = j * (words + 1) + w; w * 32 < i1; w++, o++) {
            const one = cellOf(bits[0], o) & inside(w), two = cellOf(bits[1], o) & inside(w);
            for (let m = one | two; m; m &= m - 1) { const bit = m & -m, i = w * 32 + 31 - Math.clz32(bit); if (i < i0 || i >= i1) continue; if (one & bit) through(0, i, j); if (two & bit) through(1, i, j); }
        }
    };
    for (let j = 0, before = 0; j < size - 1; j++) {
        let i0 = 0, i1 = size - 1;
        if (outer < Infinity) { const dz = top + (j + 0.5) * cell - viewer.z, half = outer * outer - dz * dz; if (half <= 0) continue; const w = Math.sqrt(half) / cell, m = (viewer.x - left) / cell - 0.5; i0 = Math.max(0, Math.floor(m - w)); i1 = Math.min(size - 1, Math.ceil(m + w)); }
        row(j, i0, i1); if (n - before > 250) { before = n; yield; }
    }
    yield;
    // Every point moves toward the middle of its two neighbours, some times over; what belongs to it goes along.
    const drawn = points.slice(0, n * POINT);          // (as the picture has them)
    let from = points, to = points.slice(); const leash = cell * 0.3;
    const relax = (from, to, p0, p1) => {
        for (let p = p0; p < p1; p++) {
            const b = links[p * 2 + 1] * POINT, a = links[p * 2] * POINT, q = p * POINT; if (b < 0) continue;
            to[q] = from[q] * 0.5 + (from[a] + from[b]) * 0.25; to[q + 1] = from[q + 1] * 0.5 + (from[a + 1] + from[b + 1]) * 0.25; to[q + 2] = from[q + 2] * 0.5 + (from[a + 2] + from[b + 2]) * 0.25;
            to[q + 3] = from[q + 3] * 0.5 + (from[a + 3] + from[b + 3]) * 0.25; to[q + 4] = from[q + 4] * 0.5 + (from[a + 4] + from[b + 4]) * 0.25; to[q + 7] = from[q + 7] * 0.5 + (from[a + 7] + from[b + 7]) * 0.25; to[q + 8] = from[q + 8] * 0.5 + (from[a + 8] + from[b + 8]) * 0.25;
            const dx = to[q] - drawn[q], dz = to[q + 1] - drawn[q + 1], l2 = dx * dx + dz * dz; if (l2 > leash * leash) { const l = Math.sqrt(l2); to[q] = drawn[q] + dx * leash / l; to[q + 1] = drawn[q + 1] + dz * leash / l; }
        }
    };
    for (let t = 0; t < smoothing; t++) { for (let p = 0; p < n; p += 2000) { relax(from, to, p, Math.min(n, p + 2000)); yield; } [from, to] = [to, from]; }
    points = from;
    // The way toward the higher side stands square on the line as it runs now.
    const square = new Float64Array(n * 2);
    for (let p = 0; p < n; p++) {
        if (p % 1000 === 999) yield;
        const a = links[p * 2] < 0 ? p : links[p * 2], b = links[p * 2 + 1] < 0 ? p : links[p * 2 + 1], q = p * POINT, tx = points[b * POINT] - points[a * POINT], tz = points[b * POINT + 1] - points[a * POINT + 1], l = length(tx, tz);
        if (l > 1e-4) { const s = tx * points[q + 3] - tz * points[q + 2] < 0 ? -1 : 1; square[p * 2] = -tz / l * s; square[p * 2 + 1] = tx / l * s; }
        else { const m = length(points[q + 2], points[q + 3]) || 1; square[p * 2] = points[q + 2] / m; square[p * 2 + 1] = points[q + 3] / m; }
    }
    for (let p = 0; p < n; p++) {
        if (p % 1000 === 999) yield;
        const a = links[p * 2] < 0 ? p : links[p * 2], b = links[p * 2 + 1] < 0 ? p : links[p * 2 + 1], x = square[p * 2] * 2 + square[a * 2] + square[b * 2], z = square[p * 2 + 1] * 2 + square[a * 2 + 1] + square[b * 2 + 1], l = length(x, z);
        points[p * POINT + 2] = l > 0.5 ? x / l : square[p * 2]; points[p * POINT + 3] = l > 0.5 ? z / l : square[p * 2 + 1];
    }
    yield;
    // Where a side holds no snow for more than half a metre to both ways no strip will ever lie: nobody asks for more about such a point.
    const wanted = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (!(points[p * POINT + 8] > 0.7)) {
        if (p % 2000 === 1999) yield;
        wanted[p] = 1;
        for (let way = 0; way < 2; way++) for (let before = p, on = links[p * 2 + way], long = 0; on >= 0 && points[on * POINT + 8] > 0.7 && long < 0.62;) {
            long += length(points[on * POINT] - points[before * POINT], points[on * POINT + 1] - points[before * POINT + 1]); wanted[on] = 1;
            const next = links[on * 2] === before ? links[on * 2 + 1] : links[on * 2]; before = on; on = next;
        }
    }
    yield;
    // How much room there is on either side, seen from the line as it runs now.
    for (let p = 0, done = 0; p < n; p++) {
        if (!wanted[p]) continue; if (++done % 300 === 0) yield;
        const q = p * POINT, c = sideOf[p], s = c ? -1 : 1, x = (points[q] - left) / cell - 0.5, z = (points[q + 1] - top) / cell - 0.5, gx = points[q + 2] * s, gz = points[q + 3] * s;
        const way = walk(c, x, z, gx, gz), room = Math.abs(way), narrow = way < 0;
        points[q + 5] = c ? width(x, z, -gx, -gz) / 2 : narrow ? room / 2 : room; points[q + 6] = narrow ? room * 0.54 : room * 0.97;
    }
    // (evened out along the line, or neighbouring strips would differ in width)
    const was5 = new Float64Array(n), was6 = new Float64Array(n);
    for (let t = 0; t < 2; t++) {
        for (let p = 0, q = 0; p < n; p++, q += POINT) { was5[p] = points[q + 5]; was6[p] = points[q + 6]; }
        yield;
        for (let p = 0, q = 0; p < n; p++, q += POINT) { if (p % 3000 === 2999) yield; const a = links[p * 2], b = links[p * 2 + 1]; if (b < 0 || !wanted[p]) continue; points[q + 5] = was5[p] * 0.5 + (was5[a] + was5[b]) * 0.25; points[q + 6] = was6[p] * 0.5 + (was6[a] + was6[b]) * 0.25; }
        yield;
    }
    // A line with two loose ends that is hardly longer than a hand is no edge, only two of them disagreeing. Nor is one shorter
    // than a metre where it falls hardly deeper than the snow: a steep place in the flank of a stone, which the net covers.
    const stray = new Uint8Array(n);
    for (let p = 0, done = 0; p < n; p++) if (links[p * 2] >= 0 && links[p * 2 + 1] < 0) {
        if (++done % 150 === 0) yield;
        const way = [p]; let last = p, on = links[p * 2], long = 0, falls = points[p * POINT + 4];
        while (on >= 0 && long < 1) {
            long += length(points[on * POINT] - points[last * POINT], points[on * POINT + 1] - points[last * POINT + 1]); way.push(on); falls = Math.max(falls, points[on * POINT + 4]);
            const next = links[on * 2] === last ? links[on * 2 + 1] : links[on * 2]; last = on; on = next;
        }
        if (on < 0 && (long < 0.18 || (long < 1 && falls < deep * 2.6))) for (const q of way) stray[q] = 1;
    }
    // Loose ends. Where a line stops short of another edge (the side of a tread before the next riser) it runs on up to
    // that. Where an edge only fades out, it runs on for a hand's breadth without any drop: a strip along it lies flat on
    // the snow and covers the cells of the net that are left out for the last piece. Not where another line goes on.
    const traced = n, runsOn = new Set(), runsInto = new Set(), silent = new Set();
    // (all points by squares of 0.4 m, laid out when the first end asks: the first of each square, and after each point the next one)
    let heads = null, nexts = null; const SQUARE = 0.4, many = Math.ceil(size * cell / SQUARE) + 2, squareOf = (v, from) => Math.min(many - 2, Math.max(1, Math.floor((v - from) / SQUARE) + 1));
    const pointsNear = (x, z) => {
        if (!heads) { heads = new Int32Array(many * many).fill(-1); nexts = new Int32Array(traced); for (let q = traced - 1; q >= 0; q--) { const at = squareOf(points[q * POINT], left) * many + squareOf(points[q * POINT + 1], top); nexts[q] = heads[at]; heads[at] = q; } }
        const all = [], x0 = squareOf(x, left), z0 = squareOf(z, top); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let q = heads[(x0 + i) * many + z0 + j]; q >= 0; q = nexts[q]) all.push(q); return all;
    };
    yield;
    for (let p = 0, done = 0; p < traced; p++) {
        if (links[p * 2 + 1] >= 0 || links[p * 2] < 0 || stray[p] || !wanted[p]) continue;
        if (++done % 12 === 0) yield;
        // the line from this end backward: its points and their ways from the end
        const c = sideOf[p], back = [p], far1 = [0]; let last = -1;
        for (let q = p; far1[far1.length - 1] < 0.45;) {
            const next = links[q * 2] === last ? links[q * 2 + 1] : links[q * 2]; if (next < 0 || next === p) break;
            far1.push(far1[far1.length - 1] + length(points[next * POINT] - points[q * POINT], points[next * POINT + 1] - points[q * POINT + 1])); back.push(next); last = q; q = next;
        }
        const get = (i, k) => points[back[i] * POINT + k], put = (i, k, v) => { points[back[i] * POINT + k] = v; };
        // Its course: the picture's own at the very end, if the line comes from about there. But where two edges meet they
        // bend each other: the last stretch of a hand and a half that runs straight tells better, if there is one before
        // the next corner.
        const before1 = Math.min(1, back.length - 1), own = Math.atan2(get(before1, 3), get(before1, 2)); let turn = Math.atan2(drawn[p * POINT + 3], drawn[p * POINT + 2]) - own;
        turn = own + Math.max(-0.2, Math.min(0.2, Math.atan2(Math.sin(turn), Math.cos(turn))));
        /** bend: how far that stretch may turn away from the very end (cosine) */
        const runs = (bend) => {
            let begin = 0, wx = Math.cos(turn), wz = Math.sin(turn), sx = get(0, 0), sz = get(0, 1);
            for (let i = 0; i < back.length && far1[i] < 0.24; i++) {
                let k = i, mx = 0, mz = 0, px = 0, pz = 0, straight = true;
                for (; k < back.length && far1[k] - far1[i] < 0.13; k++) { mx += get(k, 2); mz += get(k, 3); px += get(k, 0); pz += get(k, 1); }
                if (k >= back.length || k - i < 3) break;
                const l = length(mx, mz); mx /= l; mz /= l; for (let m = i; m < k; m++) if (get(m, 2) * mx + get(m, 3) * mz < 0.995) straight = false;
                if (mx * wx + mz * wz < bend) break;
                if (straight) { begin = i; wx = mx; wz = mz; sx = px / (k - i); sz = pz / (k - i); break; }
            }
            const tail = Math.min(back.length - 1, begin + 1), on = (get(0, 0) - get(tail, 0)) * -wz + (get(0, 1) - get(tail, 1)) * wx < 0 ? -1 : 1, dx = -wz * on, dz = wx * on;
            const along = (i) => (get(i, 0) - sx) * dx + (get(i, 1) - sz) * dz;
            const x = sx + dx * along(0), z = sz + dz * along(0);
            // Around the outside of the same edge the ground's line may run through where the cushion's stops: then it leads.
            const course = [[x, z, wx, wz, 0]];
            if (!c) {
                let twin = -1, nearest = 0.065;
                for (const q of pointsNear(x, z)) if (sideOf[q]) { const away = length(points[q * POINT] - x, points[q * POINT + 1] - z); if (away < nearest && points[q * POINT + 2] * wx + points[q * POINT + 3] * wz > 0.45) { nearest = away; twin = q; } }
                if (twin >= 0) {
                    const ox = x - points[twin * POINT], oz = z - points[twin * POINT + 1], lean = (q) => (points[q * POINT] - points[twin * POINT]) * dx + (points[q * POINT + 1] - points[twin * POINT + 1]) * dz;
                    let last = twin, q = links[twin * 2], other = links[twin * 2 + 1]; if (other >= 0 && (q < 0 || lean(other) > lean(q))) q = other;
                    for (let long = 0; q >= 0 && q < traced && lean(q) > 0 && long < cell * 5;) {
                        const o = q * POINT, [px, pz] = course[course.length - 1], keep = Math.max(0, 1 - long / 0.1), step = length(points[o] + ox * keep - px, points[o + 1] + oz * keep - pz);
                        // (it goes round the thing itself; where it turns off to the other side, something else stands ahead, and the rim runs straight into that)
                        if ((points[o] + ox * keep - x) * wx + (points[o + 1] + oz * keep - z) * wz < -0.012 || points[o + 2] * dx + points[o + 3] * dz > 0.03) break;
                        if (step > 0.01 && (points[o] + ox * keep - px) * dx + (points[o + 1] + oz * keep - pz) * dz > 0) { long += step; course.push([points[o] + ox * keep, points[o + 1] + oz * keep, points[o + 2], points[o + 3], long]); }
                        const next = links[q * 2] === last ? links[q * 2 + 1] : links[q * 2]; last = q; q = next;
                    }
                }
            }
            /** The place so many metres on along the course: x, z, way. */
            const on1 = (d) => {
                let k = 1; while (k < course.length - 1 && course[k][4] < d) k++;
                if (course.length < 2) return [x + dx * d, z + dz * d, wx, wz];
                const a = course[k - 1], b = course[k], t = (d - a[4]) / (b[4] - a[4]), r = Math.min(1, t), vx = a[2] + (b[2] - a[2]) * r, vz = a[3] + (b[3] - a[3]) * r, l = length(vx, vz) || 1; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, vx / l, vz / l];
            };
            // (seen from a step inside: free, then beside the other edge, then beyond it)
            const ahead = (d) => { const [ax, az, vx, vz] = on1(d), k = c ? -0.8 : 0.8; return at(c, (ax - left) / cell - 0.5 + vx * k, (az - top) / cell - 0.5 + vz * k); };
            /** Metres to the far side of an edge that lies across this course, or -1. */
            const meets = () => { let d = 0; while (d < cell * 2.5 && ahead(d) >= 0) d += cell * 0.1; if (d >= cell * 2.5) return -1; while (d < cell * 4.8 && ahead(d) < 0) d += cell * 0.1; return d < cell * 4.8 ? d : -1; };
            return { begin, wx, wz, sx, sz, dx, dz, x, z, along, on1, meets };
        };
        // It fades if it falls hardly deeper there than the snow is thick, or than what counts as an edge at all.
        const drop = Math.max(get(0, 4), get(Math.min(2, back.length - 1), 4)), deeper = drop > Math.max(deep * 1.3, 0.13);
        // Where an edge is hardly deeper than the snow it ends in a wave, and the line of its other side may have ended sooner: the net goes on over the
        // last two hands of it, and over as much as one of its cells is wide there (coarse: that width so many metres from the viewer), or a cell across the end would be missing.
        const wave = drop < deep * 1.9 ? Math.max(0.19, 1.3 * coarse(viewer ? length(get(0, 0) - viewer.x, get(0, 1) - viewer.z) + 2 : 0)) : 0;
        let run = runs(0.96), d = deeper ? run.meets() : -1;
        // (Where the ground runs up to a wall beside a brink the two may bend the line's last hand right round: then what lies before that bend says where it goes, if it meets the brink.)
        if (deeper && d < 0 && c) { const other = runs(-0.2), far2 = other.begin > run.begin ? other.meets() : -1; if (far2 >= 0) { run = other; d = far2; } }
        const { begin, wx, wz, sx, sz, dx, dz, x, z, along, on1 } = run;
        if (deeper) {
            if (d >= 0) {
                for (let i = 0; i < begin; i++) { const s = along(i); put(i, 0, sx + dx * s); put(i, 1, sz + dz * s); put(i, 2, wx); put(i, 3, wz); }
                // so close to the other edge nobody can tell how wide the thing is, nor how much room there is before it: as much as a little earlier
                for (const k of [5, 6]) { let most = 0; for (let i = 0; i < back.length && far1[i] < 0.26; i++) most = Math.max(most, get(i, k)); for (let i = 0; i < back.length && far1[i] < 0.14; i++) put(i, k, most); }
                // (what is read of the ground ends a hand before the other edge, or it would climb it or fall over it; a
                // cushion's rim goes on into the thing that stands there)
                const short = d - cell * 1.6;
                for (let k = short < 0.02 ? 3 : 1, before = p; k <= (c ? 2 : 3); k++) {
                    const to = k < 3 ? short * k / 2 : d + 0.015; if (k === 3) runsInto.add(n);
                    grow(); const m = n * POINT; for (let i = 0; i < POINT; i++) points[m + i] = points[p * POINT + i];
                    for (const [i, v] of on1(to).entries()) points[m + i] = v; pieces.push(before, n, c); if (wave) silent.add(n); before = n++;
                }
                for (let i = 0; i < back.length && far1[i] < wave - d; i++) silent.add(back[i]); if (wave) silent.add(p);
                continue;
            }
        }
        // Toward such an end the edge grows shallow, so that a rim flattens out instead of ending open.
        // (Over its very last hand only: before that the wall below it stands open as far as it really does.)
        for (let i = 0; i < back.length && far1[i] < 0.10; i++) put(i, 4, Math.min(get(i, 4), deep * (0.95 + 0.7 * far1[i] / 0.10)));
        // (An end no deeper than two treads the net goes over as well, though the snow be thin. Beside a deeper one, on a boulder, it would hang down the flank in a splinter.)
        const over = Math.max(wave, drop < Math.max(deep * 1.9, 0.36) ? 0.10 + 1.3 * coarse(viewer ? length(get(0, 0) - viewer.x, get(0, 1) - viewer.z) + 2 : 0) : 0);
        for (let i = 0; i < back.length && far1[i] < over; i++) silent.add(back[i]);
        // (straight ahead the sign changes from texel to texel, for there is no side any more: the farthest of four counts)
        let free = true;
        for (let k = 1; k <= 2; k++) {
            const i = Math.min(size - 2, Math.max(0, Math.floor((x + dx * 0.085 * k - left) / cell - 0.5))), j = Math.min(size - 2, Math.max(0, Math.floor((z + dz * 0.085 * k - top) / cell - 0.5))), m = j * stride + i * 4 + c;
            if (Math.max(Math.abs(value[picture[m]]), Math.abs(value[picture[m + 4]]), Math.abs(value[picture[m + stride]]), Math.abs(value[picture[m + stride + 4]])) < 0.045 * k) free = false;
        }
        if (free) for (const q of pointsNear(x, z)) if (q !== p && sideOf[q] === c) { const u = (points[q * POINT] - x) * dx + (points[q * POINT + 1] - z) * dz; if (u > 0.01 && u < 0.25 && length(points[q * POINT] - x - dx * u, points[q * POINT + 1] - z - dz * u) < 0.12) free = false; }
        if (!free) continue;
        for (let k = 1, before = p; k <= 2; k++) {
            grow(); runsOn.add(n); silent.add(n); const q = n * POINT;
            for (let i = 0; i < POINT; i++) points[q + i] = points[p * POINT + i];
            points[q] = x + dx * 0.085 * k; points[q + 1] = z + dz * 0.085 * k; points[q + 2] = wx; points[q + 3] = wz; points[q + 4] *= Math.max(0, 1 - k / 2);
            pieces.push(before, n, c); before = n++;
        }
    }
    // Where a side holds no snow there are no strips. That is decided for a foot and a half of line at a time: a shorter stretch of holding
    // ground between bare faces, the side of a rib, gets no rim, for its ends would gape; and a short bare one does not part a rim.
    yield;
    const bare = new Uint8Array(n), runOf = new Int32Array(n).fill(-1), runs = [];
    for (let p = 0; p < n; p++) bare[p] = points[p * POINT + 8] > 0.7 ? 1 : 0;
    for (let p = 0, done = 0; p < n; p++) if (runOf[p] < 0) {
        if (++done % 150 === 0) yield;
        const run = { bare: bare[p], long: 0, beside: [] }, id = runs.push(run) - 1; runOf[p] = id;
        for (const way of [0, 1]) for (let before = p, on = links[p * 2 + way] ?? -1; ;) {
            if (on === undefined || on < 0) { run.beside.push(-1); break; }
            if (runOf[on] === id) break;                    // (once around)
            if (bare[on] !== run.bare) { run.beside.push(on); break; }
            run.long += length(points[on * POINT] - points[before * POINT], points[on * POINT + 1] - points[before * POINT + 1]); runOf[on] = id;
            const next = links[on * 2] === before ? links[on * 2 + 1] : links[on * 2]; before = on; on = next;
        }
    }
    yield;
    for (const run of runs) {
        const others = run.beside.filter(q => q >= 0).map(q => runs[runOf[q]].long);
        run.turns = run.beside.length === 2 && others.length > (run.bare ? 1 : 0) && run.long < (run.bare ? 0.3 : 0.45) && others.every(l => l >= run.long);
    }
    for (let p = 0; p < n; p++) if (runs[runOf[p]].turns) bare[p] ^= 1;
    /** Does a line fall steeper there than snow can lie? Asked over a foot and a half, as snow_field.js asks what holds it. */
    const steep = (a, b) => {
        let long = length(points[a * POINT] - points[b * POINT], points[a * POINT + 1] - points[b * POINT + 1]);
        const go = (from, before) => {
            for (let way = 0; way < 0.2;) {
                const next = links[from * 2] === before ? links[from * 2 + 1] : links[from * 2]; if (next === undefined || next < 0 || next === a || next === b) break;
                const l = length(points[from * POINT] - points[next * POINT], points[from * POINT + 1] - points[next * POINT + 1]); way += l; long += l; before = from; from = next;
            }
            return points[from * POINT + 7];
        };
        return Math.abs(go(a, b) - go(b, a)) > 1.2 * long + Math.max(0.02, deep * 0.35);
    };
    yield;
    // Of more than `most` the nearest stay.
    const chosen = [], away = []; let limit = reach;
    for (let i = 0, done = 0; i < pieces.length; i += 3) {
        const p = pieces[i], q = pieces[i + 1]; if (stray[p] || (bare[p] && bare[q])) continue;
        const a = p * POINT, b = q * POINT, far = viewer ? length((points[a] + points[b]) / 2 - viewer.x, (points[a + 1] + points[b + 1]) / 2 - viewer.z) : 0; if (!(far < reach)) continue;
        if (++done % 700 === 0) yield;
        // (along a line that falls steeper than snow can lie there is none: a strip would hang down it like a tongue)
        if (!steep(p, q)) { chosen.push(i); away.push(far); }
    }
    if (chosen.length > most) limit = Float64Array.from(away).sort()[most];
    yield;
    const data = new Float32Array(Math.min(most, chosen.length) * PIECE); let count = 0;
    for (let i = 0; i < chosen.length && count < most; i++) {
        if (i % 700 === 699) yield;
        if (chosen.length > most && !(away[i] < limit)) continue;
        const from = chosen[i], p0 = pieces[from], q0 = pieces[from + 1], c = pieces[from + 2], p = points; let a = p0 * POINT, b = q0 * POINT, on = runsOn.has(q0) ? 1 : runsInto.has(q0) ? 2 : 0;
        const side = (p[b] - p[a]) * (p[a + 3] + p[b + 3]) - (p[b + 1] - p[a + 1]) * (p[a + 2] + p[b + 2]); if (side < 0 !== (c === 1)) { [a, b] = [b, a]; if (on >= 2) on += 1; }
        if (silent.has(a / POINT)) on += 0.125; if (silent.has(b / POINT)) on += 0.25;
        const o = count++ * PIECE;
        data[o] = p[a]; data[o + 1] = p[a + 1]; data[o + 2] = p[b]; data[o + 3] = p[b + 1]; data[o + 4] = p[a + 2]; data[o + 5] = p[a + 3]; data[o + 6] = p[b + 2]; data[o + 7] = p[b + 3];
        data[o + 8] = p[a + 4]; data[o + 9] = p[b + 4]; data[o + 10] = p[a + 5]; data[o + 11] = p[b + 5]; data[o + 12] = p[a + 6]; data[o + 13] = p[b + 6]; data[o + 14] = c ? -1 : 1; data[o + 15] = on; data[o + 16] = p[a + 7]; data[o + 17] = p[b + 7];
    }
    return { data, count };
}
