// The outline of everything that stands out of the ground, as short pieces of a smooth line.
//
//   const { data, count } = traceOutlines({ picture, size, stride, cell, left, top, viewer, reach });
//
// picture: four half floats a texel, as snow_field.js draws them. x: metres to the border of a cushion
// (positive on it), y: metres to the border of the ground beside things (positive on it), z: how deep
// it falls there. Both are smooth, so the line where one of them is zero is known to a few millimetres,
// though a texel measures centimetres. What is left of the texels, a slow wave of some millimetres, is
// smoothed away along the line. Along it snow_surface.js builds the round end of the snow.
//
// data: 16 numbers a piece, two ends each:
//   x z of both ends | the way toward the higher side, x z of both | drop of both, how round the rim
//   may be of both (metres to the middle of a narrow thing) | room of both, 1 a cushion's rim or -1 the
//   ground's, unused
// On the ground's side "round" is half the width of the thing it runs up to. Room: how far a strip may
// go on over the ground of its side until something else begins.
// All pieces run so that strips laid from the line into their own ground look upward.
export const PIECE = 16;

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

// what is kept of a point: x z in the world, way toward the higher side, drop, round, room
const POINT = 7;

export function traceOutlines({ picture, size, stride = size * 4, cell, left, top, viewer = null, reach = Infinity, most = 12000, far = 1, smoothing = 9 }) {
    // (a cell and a half in either direction the distance may jump, past the middle between two things)
    const value = halves(), last = size - 1.001, jump = cell * 2.3;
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
        const k = j * stride + i * 4 + c, next = along ? stride : 4, a = value[picture[k]], b = value[picture[k + next]], t = a / (a - b);
        const x = i + (along ? 0 : t), z = j + (along ? t : 0);
        let gx = slope(c, x, z, 1, 0), gz = slope(c, x, z, 0, 1); const l = Math.hypot(gx, gz);
        if (l < cell * 0.2) { gx = along ? 0 : Math.sign(b - a); gz = along ? Math.sign(b - a) : 0; } else { gx /= l; gz /= l; }
        const way = walk(c, x, z, gx, gz), room = Math.abs(way), narrow = way < 0;
        grow();
        // for the ground the distance grows away from the thing: turn it round, so that it always points to the higher side
        const s = c ? -1 : 1, q = n * POINT;
        points[q] = left + (x + 0.5) * cell; points[q + 1] = top + (z + 0.5) * cell; points[q + 2] = gx * s; points[q + 3] = gz * s;
        points[q + 4] = Math.max(value[picture[k + 2 - c]], value[picture[k + next + 2 - c]]);
        points[q + 5] = c ? across(x, z, -gx, -gz) / 2 : narrow ? room / 2 : room; points[q + 6] = narrow ? room * 0.54 : room * 0.97;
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
                const p = found[g], q = found[g + 1]; pieces.push(p, q, c);
                links[links[p * 2] < 0 ? p * 2 : p * 2 + 1] = q; links[links[q * 2] < 0 ? q * 2 : q * 2 + 1] = p;
            }
        }
    }
    // Every point moves toward the middle of its two neighbours, some times over; what belongs to it goes along.
    const first = points.slice(0, n * POINT);
    let from = points, to = points.slice();
    for (let t = 0; t < smoothing; t++) {
        for (let p = 0; p < n; p++) {
            const a = links[p * 2], b = links[p * 2 + 1]; if (b < 0) continue;
            for (let k = 0; k < POINT; k++) to[p * POINT + k] = from[p * POINT + k] * 0.5 + (from[a * POINT + k] + from[b * POINT + k]) * 0.25;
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
    // A line shorter than a foot with two loose ends is no edge, only two of them disagreeing.
    const stray = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (links[p * 2] >= 0 && links[p * 2 + 1] < 0) {
        const way = [p]; let last = p, on = links[p * 2], long = 0;
        while (on >= 0 && long < 0.32) {
            long += Math.hypot(points[on * POINT] - points[last * POINT], points[on * POINT + 1] - points[last * POINT + 1]); way.push(on);
            const next = links[on * 2] === last ? links[on * 2 + 1] : links[on * 2]; last = on; on = next;
        }
        if (long < 0.32) for (const q of way) stray[q] = 1;
    }
    // Loose ends. Where a line stops short of another edge (the side of a tread before the next riser) it runs on up to
    // that. Where an edge only begins, hardly deeper than the snow, it runs on for a foot without any drop: a strip along
    // it lies flat on the snow and covers what the net leaves out around the end. Not where another line goes on.
    const traced = n;
    for (let p = 0; p < traced; p++) {
        if (links[p * 2 + 1] >= 0 || links[p * 2] < 0 || stray[p]) continue;
        // (square on the way it had in the picture: the smoothing has bent the last pieces)
        const back = links[p * 2], x = points[p * POINT], z = points[p * POINT + 1], wx = first[p * POINT + 2], wz = first[p * POINT + 3], on = (x - points[back * POINT]) * -wz + (z - points[back * POINT + 1]) * wx < 0 ? -1 : 1, dx = -wz * on, dz = wx * on;
        const c = sideOf[p], ahead = (d) => at(c, (x + dx * d - left) / cell - 0.5, (z + dz * d - top) / cell - 0.5);
        let d = cell; while (d < cell * 3.5 && ahead(d) < -cell * 0.12) d += cell * 0.1;
        if (d > cell && d < cell * 3.5) {           // (it ends a little before the other edge, or it would climb it)
            d -= cell * 0.8;
            for (let k = 1, before = p; k <= 2; k++) {
                grow(); const q = n * POINT; for (let i = 0; i < POINT; i++) points[q + i] = points[p * POINT + i];
                points[q] = x + dx * d * k / 2; points[q + 1] = z + dz * d * k / 2; points[q + 2] = wx; points[q + 3] = wz; pieces.push(before, n, c); before = n++;
            }
            continue;
        }
        // (straight ahead the sign changes from texel to texel, for there is no side any more: the farthest of four counts)
        let free = true;
        for (let k = 1; k <= 4; k++) {
            const i = Math.min(size - 2, Math.max(0, Math.floor((x + dx * 0.085 * k - left) / cell - 0.5))), j = Math.min(size - 2, Math.max(0, Math.floor((z + dz * 0.085 * k - top) / cell - 0.5))), m = j * stride + i * 4 + c;
            if (Math.max(Math.abs(value[picture[m]]), Math.abs(value[picture[m + 4]]), Math.abs(value[picture[m + stride]]), Math.abs(value[picture[m + stride + 4]])) < 0.045 * k) free = false;
        }
        for (let q = 0; q < traced && free; q++) if (q !== p && sideOf[q] === c) { const u = (points[q * POINT] - x) * dx + (points[q * POINT + 1] - z) * dz; if (u > 0.01 && u < 0.4 && Math.hypot(points[q * POINT] - x - dx * u, points[q * POINT + 1] - z - dz * u) < 0.12) free = false; }
        if (!free) continue;
        for (let k = 1, before = p; k <= 4; k++) {
            grow(); const q = n * POINT;
            for (let i = 0; i < POINT; i++) points[q + i] = points[p * POINT + i];
            points[q] = x + dx * 0.085 * k; points[q + 1] = z + dz * 0.085 * k; points[q + 2] = wx; points[q + 3] = wz; points[q + 4] *= Math.max(0, 1 - k / 2);
            pieces.push(before, n, c); before = n++;
        }
    }
    let list = [];
    for (let i = 0; i < pieces.length; i += 3) {
        if (stray[pieces[i]]) continue;
        const a = pieces[i] * POINT, b = pieces[i + 1] * POINT, away = viewer ? Math.hypot((points[a] + points[b]) / 2 - viewer.x, (points[a + 1] + points[b + 1]) / 2 - viewer.z) : 0;
        if (away < reach) list.push([away, a, b, pieces[i + 2]]);
    }
    if (list.length > most) list = list.sort((p, q) => p[0] - q[0]).slice(0, most);
    const data = new Float32Array(list.length * PIECE);
    for (let i = 0; i < list.length; i++) {
        let [, a, b, c] = list[i];
        const p = points, side = (p[b] - p[a]) * (p[a + 3] + p[b + 3]) - (p[b + 1] - p[a + 1]) * (p[a + 2] + p[b + 2]); if (side < 0 !== (c === 1)) [a, b] = [b, a];
        const o = i * PIECE;
        data[o] = p[a]; data[o + 1] = p[a + 1]; data[o + 2] = p[b]; data[o + 3] = p[b + 1]; data[o + 4] = p[a + 2]; data[o + 5] = p[a + 3]; data[o + 6] = p[b + 2]; data[o + 7] = p[b + 3];
        data[o + 8] = p[a + 4]; data[o + 9] = p[b + 4]; data[o + 10] = p[a + 5]; data[o + 11] = p[b + 5]; data[o + 12] = p[a + 6]; data[o + 13] = p[b + 6]; data[o + 14] = c ? -1 : 1;
    }
    return { data, count: list.length };
}
