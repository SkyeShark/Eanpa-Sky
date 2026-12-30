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
//   higher: the snow there is as it is at its first (second) end; and a quarter more where the open snow goes on over the piece | height of its own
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

// what is kept of a point: x z in the world, way toward the higher side, drop, round, room, height of its own ground, 1 if no snow holds there
const POINT = 9;

export function traceOutlines({ picture, size, stride = size * 4, cell, left, top, base = 0, deep = 0.1, viewer = null, reach = Infinity, most = 12000, far = 1, smoothing = 9, coarse = () => 0.05 }) {
    // (over one cell a distance changes by one cell at most; more is a jump, past the middle between two things)
    const value = halves(), last = size - 1.001, jump = cell * 1.3;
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
            const v = -at(1, x + dx * d, z + dz * d); if (v < highest - cell * 0.2) return Math.max(0.02, d * cell + Math.max(0, v)); if (v > highest) highest = v;
        }
        return 0.9;
    };
    let points = new Float64Array(POINT * 4096), links = new Int32Array(8192).fill(-1), n = 0;
    const known = new Map(), pieces = [], sideOf = [];
    const grow = () => {
        if ((n + 1) * POINT <= points.length) return;
        const more = new Float64Array(points.length * 2), join = new Int32Array(links.length * 2).fill(-1); more.set(points); join.set(links); points = more; links = join;
    };
    /** One end of a piece: on the line between two neighbouring texels, `along` 0 by x or 1 by z. */
    const end = (c, i, j, along) => {
        const key = ((j * size + i) * 2 + along) * 2 + c, there = known.get(key);
        if (there !== undefined) return there;
        const k = j * stride + i * 4 + c, next = along ? stride : 4, a = value[picture[k]], b = value[picture[k + next]], t = a === b ? 0.5 : a / (a - b);
        const x = i + (along ? 0 : t), z = j + (along ? t : 0);
        // (which way it rises between the two texels is certain)
        let gx = slope(c, x, z, 1, 0), gz = slope(c, x, z, 0, 1); if (along && gz * (b - a) < 0) gz = 0; if (!along && gx * (b - a) < 0) gx = 0;
        const l = Math.hypot(gx, gz); if (l < cell * 0.2) { gx = along ? 0 : Math.sign(b - a); gz = along ? Math.sign(b - a) : 0; } else { gx /= l; gz /= l; }
        grow();
        // for the ground the distance grows away from the thing: turn it round, so that it always points to the higher side
        const s = c ? -1 : 1, q = n * POINT;
        points[q] = left + (x + 0.5) * cell; points[q + 1] = top + (z + 0.5) * cell; points[q + 2] = gx * s; points[q + 3] = gz * s;
        points[q + 4] = Math.max(Math.abs(value[picture[k + 2 - c]]), Math.abs(value[picture[k + next + 2 - c]]));
        // (told by the texel on its own side)
        const own = k - c + (picture[k] >> 15 ? next : 0); points[q + 7] = base + value[picture[own + 3]]; points[q + 8] = value[picture[own + 2]] < 0 ? 1 : 0;
        known.set(key, n); sideOf.push(c); return n++;
    };
    // Which side every texel lies on, for both lines at once: nearly all cells are done with one look at that.
    const sides = new Uint8Array(size * size);
    for (let j = 0, m = 0; j < size; j++) for (let i = 0, k = j * stride; i < size; i++, k += 4, m++) sides[m] = (picture[k] >> 15) | ((picture[k + 1] >> 15) << 1);
    // (halfway between two things the sign changes as well, but there both are far from any line)
    const near = (p, q) => { const a = Math.abs(value[picture[p]]), b = Math.abs(value[picture[q]]); return Math.min(a, b) < cell * 1.75 && a + b < cell * 3.4; }, found = [0, 0, 0, 0];
    for (let j = 0, m = 0; j < size - 1; j++, m++) for (let i = 0; i < size - 1; i++, m++) {
        const a = sides[m], b = sides[m + 1], d = sides[m + size], e = sides[m + size + 1], changes = (a ^ b) | (a ^ d) | (a ^ e);
        if (changes) for (let c = 0; c < 2; c++) if (changes & (1 << c)) {
            const k = j * stride + i * 4 + c, bit = 1 << c; let f = 0;
            if ((a ^ b) & bit && near(k, k + 4)) found[f++] = end(c, i, j, 0);
            if ((b ^ e) & bit && near(k + 4, k + stride + 4)) found[f++] = end(c, i + 1, j, 1);
            if ((d ^ e) & bit && near(k + stride, k + stride + 4)) found[f++] = end(c, i, j + 1, 0);
            if ((a ^ d) & bit && near(k, k + stride)) found[f++] = end(c, i, j, 1);
            for (let g = 0; g + 1 < f; g += 2) {
                const p = found[g], q = found[g + 1], a1 = p * POINT, b1 = q * POINT, long = Math.hypot(points[a1] - points[b1], points[a1 + 1] - points[b1 + 1]);
                // Its own ground lies on one level (as steep as snow holds at most, and over a step that the snow buries it runs on), and one side of it is the higher one.
                if (Math.abs(points[a1 + 7] - points[b1 + 7]) > Math.max(0.07, deep * 0.9) + 1.3 * long + Math.abs(points[a1 + 7] - base) / 600 || points[a1 + 2] * points[b1 + 2] + points[a1 + 3] * points[b1 + 3] < -0.3) continue;
                pieces.push(p, q, c);
                links[links[p * 2] < 0 ? p * 2 : p * 2 + 1] = q; links[links[q * 2] < 0 ? q * 2 : q * 2 + 1] = p;
            }
        }
    }
    // Every point moves toward the middle of its two neighbours, some times over; what belongs to it goes along.
    const drawn = points.slice(0, n * POINT);          // (as the picture has them)
    let from = points, to = points.slice(); const leash = cell * 0.3;
    for (let t = 0; t < smoothing; t++) {
        for (let p = 0; p < n; p++) {
            const a = links[p * 2], b = links[p * 2 + 1], q = p * POINT; if (b < 0) continue;
            for (let k = 0; k < POINT; k++) to[q + k] = from[q + k] * 0.5 + (from[a * POINT + k] + from[b * POINT + k]) * 0.25;
            const dx = to[q] - drawn[q], dz = to[q + 1] - drawn[q + 1], l = Math.hypot(dx, dz); if (l > leash) { to[q] = drawn[q] + dx * leash / l; to[q + 1] = drawn[q + 1] + dz * leash / l; }
        }
        [from, to] = [to, from];
    }
    points = from;
    // The way toward the higher side stands square on the line as it runs now.
    const square = new Float64Array(n * 2);
    for (let p = 0; p < n; p++) {
        const a = links[p * 2] < 0 ? p : links[p * 2], b = links[p * 2 + 1] < 0 ? p : links[p * 2 + 1], q = p * POINT, tx = points[b * POINT] - points[a * POINT], tz = points[b * POINT + 1] - points[a * POINT + 1], l = Math.hypot(tx, tz);
        if (l > 1e-4) { const s = tx * points[q + 3] - tz * points[q + 2] < 0 ? -1 : 1; square[p * 2] = -tz / l * s; square[p * 2 + 1] = tx / l * s; }
        else { const m = Math.hypot(points[q + 2], points[q + 3]) || 1; square[p * 2] = points[q + 2] / m; square[p * 2 + 1] = points[q + 3] / m; }
    }
    for (let p = 0; p < n; p++) {
        const a = links[p * 2] < 0 ? p : links[p * 2], b = links[p * 2 + 1] < 0 ? p : links[p * 2 + 1], x = square[p * 2] * 2 + square[a * 2] + square[b * 2], z = square[p * 2 + 1] * 2 + square[a * 2 + 1] + square[b * 2 + 1], l = Math.hypot(x, z);
        points[p * POINT + 2] = l > 0.5 ? x / l : square[p * 2]; points[p * POINT + 3] = l > 0.5 ? z / l : square[p * 2 + 1];
    }
    // How much room there is on either side, seen from the line as it runs now.
    const first = points.slice(0, n * POINT);
    for (let p = 0; p < n; p++) {
        const q = p * POINT, c = sideOf[p], s = c ? -1 : 1, x = (points[q] - left) / cell - 0.5, z = (points[q + 1] - top) / cell - 0.5, gx = points[q + 2] * s, gz = points[q + 3] * s;
        const way = walk(c, x, z, gx, gz), room = Math.abs(way), narrow = way < 0;
        points[q + 5] = c ? across(x, z, -gx, -gz) / 2 : narrow ? room / 2 : room; points[q + 6] = narrow ? room * 0.54 : room * 0.97;
    }
    // (evened out along the line, or neighbouring strips would differ in width)
    for (let t = 0; t < 2; t++) {
        first.set(points.subarray(0, n * POINT));
        for (let p = 0; p < n; p++) { const a = links[p * 2], b = links[p * 2 + 1]; if (b >= 0) for (const k of [5, 6]) points[p * POINT + k] = first[p * POINT + k] * 0.5 + (first[a * POINT + k] + first[b * POINT + k]) * 0.25; }
    }
    // A line with two loose ends that is hardly longer than a hand is no edge, only two of them disagreeing. Nor is one shorter
    // than a metre where it falls hardly deeper than the snow: a steep place in the flank of a stone, which the net covers.
    const stray = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (links[p * 2] >= 0 && links[p * 2 + 1] < 0) {
        const way = [p]; let last = p, on = links[p * 2], long = 0, falls = points[p * POINT + 4];
        while (on >= 0 && long < 1) {
            long += Math.hypot(points[on * POINT] - points[last * POINT], points[on * POINT + 1] - points[last * POINT + 1]); way.push(on); falls = Math.max(falls, points[on * POINT + 4]);
            const next = links[on * 2] === last ? links[on * 2 + 1] : links[on * 2]; last = on; on = next;
        }
        if (on < 0 && (long < 0.18 || (long < 1 && falls < deep * 2.6))) for (const q of way) stray[q] = 1;
    }
    // Loose ends. Where a line stops short of another edge (the side of a tread before the next riser) it runs on up to
    // that. Where an edge only fades out, it runs on for a hand's breadth without any drop: a strip along it lies flat on
    // the snow and covers the cells of the net that are left out for the last piece. Not where another line goes on.
    const traced = n, runsOn = new Set(), runsInto = new Set(), silent = new Set();
    // (all points by squares of 0.4 m, laid out when the first end asks: nobody runs through all of them)
    let squares = null; const SQUARE = 0.4, squareOf = (x, z) => Math.floor((x - left) / SQUARE) * 8192 + Math.floor((z - top) / SQUARE);
    const pointsNear = (x, z) => {
        if (!squares) { squares = new Map(); for (let q = 0; q < traced; q++) { const key = squareOf(points[q * POINT], points[q * POINT + 1]), list = squares.get(key); if (list) list.push(q); else squares.set(key, [q]); } }
        const all = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const list = squares.get(squareOf(x + i * SQUARE, z + j * SQUARE)); if (list) all.push(...list); } return all;
    };
    for (let p = 0; p < traced; p++) {
        if (links[p * 2 + 1] >= 0 || links[p * 2] < 0 || stray[p]) continue;
        // the line from this end backward: its points and their ways from the end
        const c = sideOf[p], back = [p], far1 = [0]; let last = -1;
        for (let q = p; far1[far1.length - 1] < 0.45;) {
            const next = links[q * 2] === last ? links[q * 2 + 1] : links[q * 2]; if (next < 0 || next === p) break;
            far1.push(far1[far1.length - 1] + Math.hypot(points[next * POINT] - points[q * POINT], points[next * POINT + 1] - points[q * POINT + 1])); back.push(next); last = q; q = next;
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
                const l = Math.hypot(mx, mz); mx /= l; mz /= l; for (let m = i; m < k; m++) if (get(m, 2) * mx + get(m, 3) * mz < 0.995) straight = false;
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
                for (const q of pointsNear(x, z)) if (sideOf[q]) { const away = Math.hypot(points[q * POINT] - x, points[q * POINT + 1] - z); if (away < nearest && points[q * POINT + 2] * wx + points[q * POINT + 3] * wz > 0.45) { nearest = away; twin = q; } }
                if (twin >= 0) {
                    const ox = x - points[twin * POINT], oz = z - points[twin * POINT + 1], lean = (q) => (points[q * POINT] - points[twin * POINT]) * dx + (points[q * POINT + 1] - points[twin * POINT + 1]) * dz;
                    let last = twin, q = links[twin * 2], other = links[twin * 2 + 1]; if (other >= 0 && (q < 0 || lean(other) > lean(q))) q = other;
                    for (let long = 0; q >= 0 && q < traced && lean(q) > 0 && long < cell * 5;) {
                        const o = q * POINT, [px, pz] = course[course.length - 1], keep = Math.max(0, 1 - long / 0.1), step = Math.hypot(points[o] + ox * keep - px, points[o + 1] + oz * keep - pz);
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
                const a = course[k - 1], b = course[k], t = (d - a[4]) / (b[4] - a[4]), r = Math.min(1, t), vx = a[2] + (b[2] - a[2]) * r, vz = a[3] + (b[3] - a[3]) * r, l = Math.hypot(vx, vz) || 1; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, vx / l, vz / l];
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
        const wave = drop < deep * 1.9 ? Math.max(0.19, 1.3 * coarse(viewer ? Math.hypot(get(0, 0) - viewer.x, get(0, 1) - viewer.z) + 2 : 0)) : 0;
        let run = runs(0.96), d = deeper ? run.meets() : -1;
        // (Where the ground runs up to a wall beside a brink the two may bend the line's last hand right round: then what lies before that bend says where it goes, if it meets the brink.)
        if (deeper && d < 0 && c) { const other = runs(-0.2), far2 = other.begin > run.begin ? other.meets() : -1; if (far2 >= 0) { run = other; d = far2; } }
        const { begin, wx, wz, sx, sz, dx, dz, x, z, along, on1 } = run;
        if (deeper) {
            if (d >= 0) {
                for (let i = 0; i < begin; i++) { const s = along(i); put(i, 0, sx + dx * s); put(i, 1, sz + dz * s); put(i, 2, wx); put(i, 3, wz); }
                // so close to the other edge nobody can tell how much room there is: as much as a little earlier
                let most = 0; for (let i = 0; i < back.length && far1[i] < 0.26; i++) if (get(i, 6) > get(most, 6)) most = i;
                for (let i = 0; i < back.length && far1[i] < 0.14; i++) if (get(i, 6) < get(most, 6)) { put(i, 5, get(most, 5)); put(i, 6, get(most, 6)); }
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
        for (let i = 0; i < back.length && far1[i] < 0.30; i++) put(i, 4, Math.min(get(i, 4), deep * (0.95 + 0.7 * far1[i] / 0.30)));
        for (let i = 0; i < back.length && far1[i] < wave; i++) silent.add(back[i]);
        // (straight ahead the sign changes from texel to texel, for there is no side any more: the farthest of four counts)
        let free = true;
        for (let k = 1; k <= 2; k++) {
            const i = Math.min(size - 2, Math.max(0, Math.floor((x + dx * 0.085 * k - left) / cell - 0.5))), j = Math.min(size - 2, Math.max(0, Math.floor((z + dz * 0.085 * k - top) / cell - 0.5))), m = j * stride + i * 4 + c;
            if (Math.max(Math.abs(value[picture[m]]), Math.abs(value[picture[m + 4]]), Math.abs(value[picture[m + stride]]), Math.abs(value[picture[m + stride + 4]])) < 0.045 * k) free = false;
        }
        if (free) for (const q of pointsNear(x, z)) if (q !== p && sideOf[q] === c) { const u = (points[q * POINT] - x) * dx + (points[q * POINT + 1] - z) * dz; if (u > 0.01 && u < 0.25 && Math.hypot(points[q * POINT] - x - dx * u, points[q * POINT + 1] - z - dz * u) < 0.12) free = false; }
        if (!free) continue;
        for (let k = 1, before = p; k <= 2; k++) {
            grow(); runsOn.add(n); const q = n * POINT;
            for (let i = 0; i < POINT; i++) points[q + i] = points[p * POINT + i];
            points[q] = x + dx * 0.085 * k; points[q + 1] = z + dz * 0.085 * k; points[q + 2] = wx; points[q + 3] = wz; points[q + 4] *= Math.max(0, 1 - k / 2);
            pieces.push(before, n, c); before = n++;
        }
    }
    // Where a side holds no snow there are no strips. That is decided for a foot and a half of line at a time: a shorter stretch of holding
    // ground between bare faces, the side of a rib, gets no rim, for its ends would gape; and a short bare one does not part a rim.
    const bare = new Uint8Array(n), runOf = new Int32Array(n).fill(-1), runs = [];
    for (let p = 0; p < n; p++) bare[p] = points[p * POINT + 8] > 0.7 ? 1 : 0;
    for (let p = 0; p < n; p++) if (runOf[p] < 0) {
        const run = { bare: bare[p], long: 0, beside: [] }, id = runs.push(run) - 1; runOf[p] = id;
        for (const way of [0, 1]) for (let before = p, on = links[p * 2 + way] ?? -1; ;) {
            if (on === undefined || on < 0) { run.beside.push(-1); break; }
            if (runOf[on] === id) break;                    // (once around)
            if (bare[on] !== run.bare) { run.beside.push(on); break; }
            run.long += Math.hypot(points[on * POINT] - points[before * POINT], points[on * POINT + 1] - points[before * POINT + 1]); runOf[on] = id;
            const next = links[on * 2] === before ? links[on * 2 + 1] : links[on * 2]; before = on; on = next;
        }
    }
    for (const run of runs) {
        const others = run.beside.filter(q => q >= 0).map(q => runs[runOf[q]].long);
        run.turns = run.beside.length === 2 && others.length > (run.bare ? 1 : 0) && run.long < (run.bare ? 0.3 : 0.45) && others.every(l => l >= run.long);
    }
    for (let p = 0; p < n; p++) if (runs[runOf[p]].turns) bare[p] ^= 1;
    /** Does a line fall steeper there than snow can lie? Asked over a foot and a half, as snow_field.js asks what holds it. */
    const steep = (a, b) => {
        let long = Math.hypot(points[a * POINT] - points[b * POINT], points[a * POINT + 1] - points[b * POINT + 1]);
        const go = (from, before) => {
            for (let way = 0; way < 0.2;) {
                const next = links[from * 2] === before ? links[from * 2 + 1] : links[from * 2]; if (next === undefined || next < 0 || next === a || next === b) break;
                const l = Math.hypot(points[from * POINT] - points[next * POINT], points[from * POINT + 1] - points[next * POINT + 1]); way += l; long += l; before = from; from = next;
            }
            return points[from * POINT + 7];
        };
        return Math.abs(go(a, b) - go(b, a)) > 1.2 * long + 0.02;
    };
    let list = [];
    for (let i = 0; i < pieces.length; i += 3) {
        if (stray[pieces[i]]) continue;
        const a = pieces[i] * POINT, b = pieces[i + 1] * POINT;
        if (bare[pieces[i]] && bare[pieces[i + 1]]) continue;
        // (along a line that falls steeper than snow can lie there is none: a strip would hang down it like a tongue)
        if (steep(pieces[i], pieces[i + 1])) continue;
        const away = viewer ? Math.hypot((points[a] + points[b]) / 2 - viewer.x, (points[a + 1] + points[b + 1]) / 2 - viewer.z) : 0;
        if (away < reach) list.push([away, a, b, pieces[i + 2], (runsOn.has(pieces[i + 1]) ? 1 : runsInto.has(pieces[i + 1]) ? 2 : 0) + (silent.has(pieces[i]) && silent.has(pieces[i + 1]) ? 0.25 : 0)]);
    }
    if (list.length > most) list = list.sort((p, q) => p[0] - q[0]).slice(0, most);
    const data = new Float32Array(list.length * PIECE);
    for (let i = 0; i < list.length; i++) {
        let [, a, b, c, on] = list[i];
        const p = points, side = (p[b] - p[a]) * (p[a + 3] + p[b + 3]) - (p[b + 1] - p[a + 1]) * (p[a + 2] + p[b + 2]); if (side < 0 !== (c === 1)) { [a, b] = [b, a]; if (on >= 2) on += 1; }
        const o = i * PIECE;
        data[o] = p[a]; data[o + 1] = p[a + 1]; data[o + 2] = p[b]; data[o + 3] = p[b + 1]; data[o + 4] = p[a + 2]; data[o + 5] = p[a + 3]; data[o + 6] = p[b + 2]; data[o + 7] = p[b + 3];
        data[o + 8] = p[a + 4]; data[o + 9] = p[b + 4]; data[o + 10] = p[a + 5]; data[o + 11] = p[b + 5]; data[o + 12] = p[a + 6]; data[o + 13] = p[b + 6]; data[o + 14] = c ? -1 : 1; data[o + 15] = on; data[o + 16] = p[a + 7]; data[o + 17] = p[b + 7];
    }
    return { data, count: list.length };
}
