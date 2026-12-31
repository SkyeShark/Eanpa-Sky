// Bodies of snow on whatever says where snow comes to rest on it: points (x y z after x y z, a few centimetres apart) on the upper side of
// boughs, among leaves, on top of a cactus. A body is closed: round above, round below, one with its neighbour wherever the two touch.
// So nothing of it can tear, and nobody looks into its hollow back from below.
//
//   const loaves = yield* loavesOf(points, { cell: 0.042, wall, open });       // on wood: they follow the bough. null without points
//   const lies = yield* lumpsOn(points, { open, held, wood });                // among leaves: where single lumps lie, blades between them
//   const clumps = yield* clumpsOf(lies, { cell: 0.042, least: 0 });           // and their body; least: only the larger ones, 0..1
//
// cell: metres between the corners of the body. wall(x, y, z): is wood there? Where it stands upright a loaf runs into it at full height and does not end.
// open(x, y, z): how much of the sky a place sees, 0..1. held(x, y, z): do blades stand there that could carry a lump? wood(x, y, z): is there
// wood within a hand's breadth? Then the loaf lies there, and no lump.
// over: how far a loaf hangs out over the edge of what carries it, 0 (it ends there) to 0.3 (about as far as `soft`).
// Both bodies are: rest (where a corner lies without snow), way (where it moves as the snow grows), normal, index, and
// lie = [thickness of the body there, 0 at its lowest border .. 1, how open to the sky, chance].
//
// How: the points of an upright column become layers, layers side by side become sheets. A loaf knows for each place how far inside of its sheet
// that is, from the sheet's own outline blurred over a hand's breadth: a smooth line, whatever the columns. That number says how high the snow
// stands: none at the border, steep behind it, level farther in. A clump is a lump somewhere on the sheet. Either fills a lattice, where two meet
// they melt into one, and the skin of what is filled is the body.
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export const scatter = (x, y, z) => {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1103515245); n = Math.imul(n ^ (n >>> 16), 2246822519);
    return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
};
export const lumps = (x, y, z) => {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = (v) => v * v * (3 - 2 * v);
    const u = s(x - i), v = s(y - j), w = s(z - k), mix = (a, b, t) => a + (b - a) * t;
    const at = (a, b, c) => scatter(i + a, j + b, k + c);
    return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
        mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
};
/** Normals of a body at full thickness. */
export function normalsOf(rest, way, index) {
    const N = new Float32Array(rest.length), P = new Float32Array(rest.length); for (let i = 0; i < P.length; i++) P[i] = rest[i] + way[i];
    for (let f = 0; f < index.length; f += 3) {
        const i = index[f] * 3, j = index[f + 1] * 3, k = index[f + 2] * 3, ax = P[j] - P[i], ay = P[j + 1] - P[i + 1], az = P[j + 2] - P[i + 2], bx = P[k] - P[i], by = P[k + 1] - P[i + 1], bz = P[k + 2] - P[i + 2];
        const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; for (const o of [i, j, k]) { N[o] += x; N[o + 1] += y; N[o + 2] += z; }
    }
    for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
    return N;
}

/** Below this share of `lie[1]` nothing of a loaf is made: whoever draws it must let its border end above. */
export const HIDDEN = 0.12;
const JOINT = 0.024;          // metres of thickness of what joins two lumps
/** So much of the way to where it is thickest a loaf begins farther in than it ends. */
export const INWARD = 0.8;

/** The layers of points in upright columns, and which lie side by side. */
function* sheetsOf(points, { cell, gap = 0.07, slope = 2.4, layers = 5 }) {
    const n = points.length / 3, low = [Infinity, Infinity], top = [-Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let a = 0; a < 2; a++) { const v = points[i * 3 + a * 2]; if (v < low[a]) low[a] = v; if (v > top[a]) top[a] = v; }
    // (whole cells from the plant's own middle, so that a farther level cuts the same places)
    const i0 = Math.floor(low[0] / cell / 2) * 2 - 4, j0 = Math.floor(low[1] / cell / 2) * 2 - 4, nx = Math.ceil(top[0] / cell) - i0 + 5, nz = Math.ceil(top[1] / cell) - j0 + 5, columns = nx * nz, limit = slope * cell;
    const columnOf = (x, z) => (Math.floor(z / cell) - j0) * nx + Math.floor(x / cell) - i0, X = (c) => (c % nx + i0 + 0.5) * cell, Z = (c) => (Math.floor(c / nx) + j0 + 0.5) * cell;
    const begin = new Int32Array(columns + 1), heights = new Float32Array(n);
    for (let i = 0; i < n; i++) begin[columnOf(points[i * 3], points[i * 3 + 2]) + 1]++;
    for (let c = 0; c < columns; c++) begin[c + 1] += begin[c];
    const next = begin.slice(0, columns);
    for (let i = 0; i < n; i++) heights[next[columnOf(points[i * 3], points[i * 3 + 2])]++] = points[i * 3 + 1];
    yield;
    const Y = [], C = [], W = [], spans = [], at = new Map(), put = (c, y, w, span = 0) => { const a = Y.length; Y.push(y); C.push(c); W.push(w); spans.push(span); const l = at.get(c); if (l) l.push(a); else at.set(c, [a]); return a; };
    for (let c = 0; c < columns; c++) {
        const from = begin[c]; if (begin[c + 1] === from) continue; const column = heights.subarray(from, begin[c + 1]).sort();
        for (let i = column.length - 1, layer = 0; i >= 0 && layer < layers; layer++) {
            const first = column[i]; let j = i, sum = 0, k = 0; while (j >= 0 && (j === i || column[j + 1] - column[j] < gap)) j--;
            const whole = first - column[j + 1] < limit * 1.3; for (let q = i; q > j && (whole || column[q] > first - cell); q--) { sum += column[q]; k++; }
            put(c, sum / k, i - j, first - column[j + 1]); i = j;
        }
        if (c % 3000 === 2999) yield;
    }
    const real = Y.length, nearest = (c, y) => { let best = -1, d = limit; const l = at.get(c); if (l) for (const b of l) { const e = Math.abs(Y[b] - y); if (e < d) { d = e; best = b; } } return best; };
    const steps = [1, -1, nx, -nx], to = [[], [], [], []];
    for (let a = 0; a < real; a++) { for (let s = 0; s < 4; s++) to[s].push(nearest(C[a] + steps[s], Y[a])); if (a % 2500 === 2499) yield; }
    // Even, but a slope stays a slope: a place is drawn only to the middle between two that face each other.
    for (let round = 0; round < 3; round++) {
        const y2 = Y.slice(); for (let a = 0; a < real; a++) { let sum = 0, k = 0; for (const s of [0, 2]) if (to[s][a] >= 0 && to[s + 1][a] >= 0) { sum += (Y[to[s][a]] + Y[to[s + 1][a]]) / 2; k++; } if (k) y2[a] = Y[a] * 0.4 + sum / k * 0.6; }
        for (let a = 0; a < real; a++) Y[a] = y2[a];
    }
    const lean = (a, s) => { const p = to[s][a], q = to[s + 1][a]; return (p >= 0 && q >= 0 ? (Y[p] - Y[q]) / 2 : p >= 0 ? Y[p] - Y[a] : q >= 0 ? Y[a] - Y[q] : 0) / cell; };
    yield;
    return { i0, j0, nx, nz, cell, limit, real, Y, C, W, spans, at, put, to, steps, nearest, lean, X, Z };
}

export function* loavesOf(points, { cell = 0.042, stride = 1, high = 0.13, dip = 0.04, soft = 0.048, over = 0, wall = null, open = () => 1 } = {}) {
    if (!points.length) return null;
    const sheets = yield* sheetsOf(points, { cell, gap: Math.max(0.07, cell * 0.9) }), { real, Y, C, W, spans, at, put, to, steps, nearest, lean, X, Z } = sheets, usual = W.slice().sort((a, b) => a - b)[real >> 1];
    // It slides off what is steep: full up to some 48 degrees, gone at 66. (Steeper still, neighbours lose sight of each other: there the height
    // that one column spans tells it.)
    const holds = []; for (let a = 0; a < real; a++) holds.push((1 - smooth(1.1, 2.25, Math.hypot(lean(a, 0), lean(a, 2)))) * (1 - smooth(2.6, 3.4, spans[a] / cell)));
    // Around every sheet two rows of places without snow, or its border would have nothing to end in.
    for (let ring = 0, from = 0; ring < 2; ring++) {
        const until = Y.length;
        for (let a = from; a < until; a++) {
            for (let s = 0; s < 4; s++) {
                if (to[s][a] >= 0) continue;
                const back = to[s ^ 1][a], y = Y[a] + (back >= 0 ? Math.max(-1.3 * cell, Math.min(1.3 * cell, Y[a] - Y[back])) : 0), c = C[a] + steps[s]; let b = nearest(c, y);
                if (b < 0) { b = put(c, y, 0); holds.push(holds[a]); for (let k = 0; k < 4; k++) to[k].push(nearest(c + steps[k], y)); }
                to[s][a] = b;
            }
            if (a % 2500 === 2499) yield;
        }
        for (let a = until; a < Y.length; a++) for (let s = 0; s < 4; s++) if (to[s][a] < 0) to[s][a] = nearest(C[a] + steps[s], Y[a]);
        from = until; yield;
    }
    // ---- how far inside of its sheet a place lies: 0 on the outline, 1 a hand's breadth and more within, below 0 outside
    const count = Y.length; let inside = new Float32Array(count), near = new Float32Array(count);
    // (in a fork the band of one limb begins below that of the other and looks out of its flank: nothing falls there)
    const covered = (a) => { for (const b of at.get(C[a])) if (b < real && Y[b] > Y[a] + 0.04 && Y[b] < Y[a] + 0.3) return true; return false; };
    for (let a = 0; a < count; a++) {
        if (covered(a)) continue;
        // (upright wood is still there higher up; the flank of a bough is not)
        const solid = wall && (a >= real || W[a] < usual) && wall(X(C[a]), Y[a] + 0.05, Z(C[a])) && wall(X(C[a]), Y[a] + 0.14, Z(C[a])); if (solid) near[a] = 1;
        // (it reaches a little farther down than what was named, over the flank of the bough)
        inside[a] = solid ? smooth(0.1, 0.6, holds[a]) : (a < real ? Math.min(1, W[a] / Math.max(1, usual * 0.9)) : 0.2) * smooth(0.02, 0.3, holds[a]);
        if (a % 2500 === 2499) yield;
    }
    const blur = (v) => { const out = new Float32Array(count); for (let a = 0; a < count; a++) { let sum = v[a] * 4; for (let s = 0; s < 4; s++) { const b = to[s][a]; if (b >= 0) sum += v[b]; } out[a] = sum / 8; } return out; };
    for (let round = Math.max(1, Math.round(4 * (soft / cell) ** 2)); round > 0; round--) { inside = blur(inside); near = blur(near); }
    yield;
    // (Out over the edge hangs only what is broad enough to hold it: on a narrow ledge that would be a pointed scrap.)
    let broad = null; if (over) { broad = inside.slice(); for (let round = 0; round < 4; round++) { const next = broad.slice(); for (let a = 0; a < count; a++) for (let s = 0; s < 4; s++) if (to[s][a] >= 0) next[a] = Math.max(next[a], broad[to[s][a]]); broad = next; } yield; }
    const under = Math.max(dip, cell * stride * 0.8), p = { middle: new Float32Array(count), up: new Float32Array(count), down: new Float32Array(count), floor: Y, inside, thick: new Float32Array(count), sky: new Float32Array(count) };
    for (let a = 0; a < count; a++) {
        const x = X(C[a]), y = Y[a], z = Z(C[a]), o = p.sky[a] = open(x, y, z), wave = lumps(x / 0.27, y / 0.3, z / 0.27) * 0.65 + lumps(x / 0.11 + 9, y / 0.13, z / 0.11) * 0.35;
        inside[a] = Math.min(1, (inside[a] - 0.5 + (broad ? over * smooth(0.75, 0.97, broad[a]) : 0)) * 2); const tall = Math.max(0.012, high * (0.80 + 0.40 * wave) * (0.22 + 0.78 * holds[a]) * Math.sqrt(Math.max(0.1, o)) * (1 + 0.5 * near[a]));
        p.middle[a] = y + tall * 0.22; p.up[a] = tall * 0.78; p.down[a] = tall * 0.22 + under; p.thick[a] = tall * Math.sqrt(Math.max(0, inside[a]));
        if (a % 2500 === 2499) yield;
    }
    for (let round = 0; round < 3; round++) for (let a = 0; a < count; a++) for (let s = 0; s < 4; s++) if (to[s][a] >= 0) p.thick[a] = Math.max(p.thick[a], p.thick[to[s][a]] * 0.97);
    yield;
    // In thin snow a loaf is no sheet as wide as in deep snow (that looks like torn paper): it begins as a narrow back where it will be thickest and grows to
    // all sides from there. So every place knows the way to it, two hands' breadths at most, and neighbours go about the same way.
    p.inward = [0, 1, 2].map(() => new Float32Array(count)); const steps1 = Math.max(1, Math.round(0.18 / cell));
    for (let a = 0; a < count; a++) {
        let b = a; for (let step = 0; step < steps1; step++) { let best = b; for (let s = 0; s < 4; s++) { const q = to[s][b]; if (q >= 0 && inside[q] > inside[best] + 1e-3 && Math.abs(Y[q] - Y[b]) < 0.6 * cell) best = q; } if (best === b) break; b = best; }
        p.inward[0][a] = X(C[b]) - X(C[a]); p.inward[1][a] = Y[b] - Y[a]; p.inward[2][a] = Z(C[b]) - Z(C[a]); if (a % 2500 === 2499) yield;
    }
    const evened = (v) => { const out = new Float32Array(count); for (let a = 0; a < count; a++) { let sum = v[a] * 2, k = 2; for (let s = 0; s < 4; s++) { const b = to[s][a]; if (b >= 0) { sum += v[b]; k++; } } out[a] = sum / k; } return out; };
    for (let round = Math.round(2 * (0.042 / cell) ** 2); round > 0; round--) p.inward = p.inward.map(evened); yield;
    // (a loaf ends ragged on the bark, a little below where it rests)
    return yield* skinOf(sheets, p, { stride, melts: 0.1, edge: (h, a) => smooth(-0.55 * dip, 0.40 * (p.middle[a] + p.up[a] - Y[a]), h) });
}

export function* lumpsOn(points, { open = () => 1, held = () => true, wood = () => false } = {}) {
    const lies = []; if (!points.length) return lies;
    const { real, Y, C, lean, X, Z } = yield* sheetsOf(points, { cell: 0.055 }), wide = 0.135, best = new Map();
    // What there is to lie on around a place: how many of 36 squares of 2.75 cm hold a point at that height, and their middle.
    const g = 0.0275, name = (i, h, k) => ((i + 4096) * 8192 + k + 4096) * 1024 + h + 512, there = new Set(); for (let i = 0; i < points.length; i += 3) { there.add(name(Math.floor(points[i] / g), Math.floor(points[i + 1] / 0.07), Math.floor(points[i + 2] / g))); if (i % 18000 === 17997) yield; }
    const around = (x, y, z) => { const i = Math.round(x / g), k = Math.round(z / g), h = Math.floor(y / 0.07), m = { n: 0, x: 0, z: 0 }; for (let p = i - 3; p < i + 3; p++) for (let q = k - 3; q < k + 3; q++) if (there.has(name(p, h, q)) || there.has(name(p, h - 1, q)) || there.has(name(p, h + 1, q))) { m.n++; m.x += p; m.z += q; } return { n: m.n, x: (m.x / m.n + 0.5) * g, z: (m.z / m.n + 0.5) * g }; };
    yield;
    // One in every square of a hand's breadth, somewhere in it, many small ones and few large.
    for (let a = 0; a < real; a++) {
        const x = X(C[a]) / wide, z = Z(C[a]) / wide, i = Math.floor(x), j = Math.floor(Y[a] / 0.34), k = Math.floor(z), key = ((i + 512) * 1024 + j + 512) * 1024 + k + 512, d = Math.hypot(x - i - 0.15 - 0.7 * scatter(i, j, k), z - k - 0.15 - 0.7 * scatter(i, j + 57, k)), was = best.get(key);
        if (!was || d < was.d) best.set(key, { a, d, i, j, k });
    }
    yield; let done = 0;
    for (const { a, i, j, k } of best.values()) {
        if (++done % 60 === 59) yield;
        const chance = (n) => scatter(i * 3 + n, j * 5 - n, k * 7 + 11), sky = open(X(C[a]), Y[a], Z(C[a])), size = chance(1); if (sky < 0.2 || chance(2) > 0.05 + 0.85 * sky) continue;
        // (what carries it has to be about as wide as itself: on the tip of a fruit it would hang in the air)
        const under = around(X(C[a]), Y[a], Z(C[a])); if (!under.n || around(under.x, Y[a], under.z).n < 12 || wood(X(C[a]), Y[a], Z(C[a]))) continue;
        // It lies along the blades that hold it, down the slope of what was named, and higher than that, if they reach up there.
        const dx = lean(a, 0), dz = lean(a, 2), steep = Math.hypot(dx, dz), turn = steep > 0.12 ? Math.atan2(-dz, -dx) + (chance(3) - 0.5) * 1.1 : chance(3) * 6.283, R = (0.038 + 0.036 * size * size) * (0.75 + 0.25 * sky), tall = R * (0.68 + 0.30 * chance(6)); let x = X(C[a]) + (chance(7) - 0.5) * 0.05, z = Z(C[a]) + (chance(9) - 0.5) * 0.05, y = Y[a] + 0.055 + 0.05 * chance(8);
        // (on something solid, a flower, it sits in the middle of what is there)
        if (!held(x, y, z)) { ({ x, z } = under); y = Y[a] + tall * 0.3; }
        lies.push({ x, y, z, c: Math.cos(turn), s: Math.sin(turn), falls: Math.min(0.9, steep) * 0.8, R, long: R * (1.1 + 0.6 * chance(4)), broad: R * (0.85 + 0.30 * chance(5)), tall, sky, size });
    }
    return lies;
}

export function* clumpsOf(all, { cell = 0.042, least = 0 } = {}) {
    // (none smaller than the lattice can hold)
    const lies = all.filter((o) => o.size >= least).map((o) => { const more = Math.max(1, cell * 0.95 / Math.min(o.broad, o.R)); return { ...o, long: o.long * more, broad: o.broad * more, tall: Math.max(cell * 0.8, o.tall), reach: Math.max(o.long, o.broad) * more * 1.35 + cell }; }); if (!lies.length) return null;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const o of lies) { x0 = Math.min(x0, o.x - o.reach); x1 = Math.max(x1, o.x + o.reach); z0 = Math.min(z0, o.z - o.reach); z1 = Math.max(z1, o.z + o.reach); }
    // Each lump fills the columns it stands in.
    const i0 = Math.floor(x0 / cell) - 1, j0 = Math.floor(z0 / cell) - 1, nx = Math.ceil(x1 / cell) - i0 + 2, nz = Math.ceil(z1 / cell) - j0 + 2, at = new Map(), p = { middle: [], up: [], down: [], floor: [], inside: [], thick: [], sky: [], from: [] }; let done = 0;
    for (const [n, o] of lies.entries()) {
        const i1 = Math.floor((o.x - o.reach) / cell - 0.5), i2 = Math.ceil((o.x + o.reach) / cell - 0.5), j1 = Math.floor((o.z - o.reach) / cell - 0.5), j2 = Math.ceil((o.z + o.reach) / cell - 0.5);
        for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) {
            const x = (i + 0.5) * cell - o.x, z = (j + 0.5) * cell - o.z, u = x * o.c + z * o.s, v = z * o.c - x * o.s, bump = 0.85 + 0.45 * lumps((o.x + x) * 17, o.y * 17, (o.z + z) * 17), q = 1 - ((u / o.long) ** 2 + (v / o.broad) ** 2) / (bump * bump); if (q < -1.4) continue;
            const a = p.middle.length, c = (j - j0) * nx + i - i0, tall = o.tall * bump, l = at.get(c); if (l) l.push(a); else at.set(c, [a]);
            p.middle.push(o.y - u * o.falls); p.up.push(tall); p.down.push(tall * 0.8); p.floor.push(o.y - o.tall * 0.6); p.inside.push(Math.max(-0.99, q)); p.thick.push(o.tall * 1.6); p.sky.push(o.sky); p.from.push(n);
        }
        if (++done % 60 === 59) yield;
    }
    // (whole below as well, one looks up at it; every lump grows out of a point, and what joins two of them comes last)
    return yield* skinOf({ i0, j0, nx, nz, cell, limit: 0.05, at }, p, { stride: 1, melts: 0.2, edge: (h, a) => 0.68 + 0.32 * smooth(0, 1.4 * p.up[a], h), core: (a) => lies[p.from[a]] });
}

/**
 * The skin of all places together. Of each: its column, how far inside it lies, the height of its middle, how far it reaches up and down from there where it
 * is widest, and the floor it rests on. melts: how much the hollow is filled where two of them meet.
 */
function* skinOf({ i0, j0, nx, nz, cell, limit, at }, { middle, up, down, floor, inside, thick, sky, inward = null }, { stride, melts, edge, core = null }) {
    const g = cell * stride, wide = Math.ceil(nx / stride) + 1, pieces = new Map(), rest = [], way = [], lie = [], index = [], of = [], none = []; let done = 0;
    // ---- the lattice: for every column that has places the heights from its lowest to its highest snow, in pieces
    for (const [c, list] of at) {
        const i = c % nx, j = Math.floor(c / nx); if (i % stride || j % stride) continue;
        const own = list.map((a) => [Math.floor((middle[a] - down[a]) / g) - 1, Math.ceil((middle[a] + up[a]) / g) + 1, a]).sort((p, q) => p[0] - q[0]), found = [];
        for (const [k0, k1, a] of own) { const last = found[found.length - 1]; if (last && k0 <= last.to + 1) { last.to = Math.max(last.to, k1); last.list.push(a); } else found.push({ from: k0, to: k1, list: [a] }); }
        for (const p of found) {
            const many = p.to - p.from + 1; p.v = new Float32Array(many).fill(-1); p.who = new Int32Array(many).fill(-1);
            for (const a of p.list) {
                const y = middle[a], u = 1 / up[a], d = 1 / down[a], q = inside[a];
                for (let k = Math.max(0, Math.floor((y - down[a]) / g) - 1 - p.from), end = Math.min(many, Math.ceil((y + up[a]) / g) + 2 - p.from); k < end; k++) {
                    const h = (p.from + k) * g - y, e = h > 0 ? h * u : h * d, one = Math.max(-1, q - e * e), was = p.v[k]; if (one > was) p.who[k] = a;
                    if (was > -1 && one > -1) { const t = Math.max(0, 1 - Math.abs(one - was) / 0.5); p.v[k] = Math.max(one, was) + t * t * melts; } else p.v[k] = Math.max(one, was);
                }
            }
        }
        pieces.set(Math.floor(j / stride) * wide + Math.floor(i / stride), found);
        if (++done % 400 === 399) yield;
    }
    // ---- one corner in every cell of the lattice that the border runs through, where the border crosses the cell's edges on the mean
    const skin = new Map(), CELLS = [0, 1, wide, wide + 1], A = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3], B = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7], v = new Float32Array(8), w8 = new Int32Array(8); let V = new Float32Array(1024), who = new Int32Array(1024);
    const wear = (c) => {
        let low = Infinity, high = -Infinity; const four = [none, none, none, none]; for (let q = 0; q < 4; q++) { const l = pieces.get(c + CELLS[q]); if (!l) continue; four[q] = l; for (const p of l) { if (p.from < low) low = p.from; if (p.to > high) high = p.to; } }
        const first = low - 1, many = high - first + 2; if (V.length < many * 4) { V = new Float32Array(many * 8); who = new Int32Array(many * 8); }
        V.fill(-1, 0, many * 4); for (let q = 0; q < 4; q++) for (const p of four[q]) { V.set(p.v, q * many + p.from - first); who.set(p.who, q * many + p.from - first); }
        const id = new Int32Array(many).fill(-1), i = c % wide, j = (c - i) / wide;
        for (let k = 0; k + 1 < many; k++) {
            let bits = 0; for (let q = 0; q < 4; q++) { if (V[q * many + k] > 0) bits |= 1 << q; if (V[q * many + k + 1] > 0) bits |= 16 << q; }
            if (bits === 0 || bits === 255) continue;
            let best = 0; for (let q = 0; q < 8; q++) { const o = (q & 3) * many + k + (q >> 2); v[q] = V[o]; w8[q] = V[o] > -1 ? who[o] : -1; if (v[q] > v[best]) best = q; }
            const main = w8[best]; let x = 0, y = 0, z = 0, n1 = 0;
            for (let e = 0; e < 12; e++) { const a = A[e], b = B[e], p = v[a], q = v[b]; if (p > 0 === q > 0) continue; const t = p / (p - q); x += (a & 1) + (e < 4 ? t : 0); z += (a >> 1 & 1) + (e > 3 && e < 8 ? t : 0); y += (a >> 2) + (e > 7 ? t : 0); n1++; }
            let low1 = 0, body = 0, o = 0, w = 0, dx = 0, dy = 0, dz = 0; const own = core?.(main);
            for (let q = 0; q < 8; q++) { const a = w8[q]; if (a < 0 || Math.abs(floor[a] - floor[main]) > limit * 1.5 * stride) continue; low1 += floor[a]; if (thick[a] > body) body = thick[a]; o += sky[a]; w++; if (inward) { dx += inward[0][a]; dy += inward[1][a]; dz += inward[2][a]; } }
            const px = ((i + x / n1) * stride + i0 + 0.5) * cell, py = (first + k + y / n1) * g, pz = ((j + z / n1) * stride + j0 + 0.5) * cell, h = py - low1 / w, lifts = Math.max(0, h);
            id[k] = rest.length / 3; if (core) { rest.push(own.x, own.y - own.tall * 0.4, own.z); way.push(px - own.x, py - own.y + own.tall * 0.4, pz - own.z); } else { const part = INWARD / w; dx *= part; dy *= part; dz *= part; rest.push(px + dx, py - lifts + dy, pz + dz); way.push(-dx, lifts - dy, -dz); }
            if (core) of.push(own); lie.push(body, edge(h, main), o / w, scatter(Math.floor(px / 0.5), Math.floor(py / 0.4), Math.floor(pz / 0.5)));
        }
        skin.set(c, { first, id });
    };
    for (const m of pieces.keys()) for (let q = 0; q < 4; q++) { const c = m - CELLS[q]; if (c < 0 || c % wide === wide - 1 || skin.has(c)) continue; wear(c); if (++done % 250 === 249) yield; }
    // ---- every edge of the lattice that the border crosses is the middle of one face, between the four cells around it
    const corner = (s, k) => { const o = s ? k - s.first : -1; return o >= 0 && o < s.id.length ? s.id[o] : -1; };
    const far = (a, b) => { let sum = 0; for (let c = 0; c < 3; c++) { const d = rest[a * 3 + c] + way[a * 3 + c] - rest[b * 3 + c] - way[b * 3 + c]; sum += d * d; } return sum; };
    const face = (p, q, r, t, turned) => {
        if (p < 0 || q < 0 || r < 0 || t < 0) return;
        if (Math.max(lie[p * 4 + 1], lie[q * 4 + 1], lie[r * 4 + 1], lie[t * 4 + 1]) < HIDDEN) return;          // (deep in the bark: the border frays out above it)
        const b = turned ? t : q, e = turned ? q : t;
        if (far(p, r) <= far(b, e)) index.push(p, b, r, p, r, e); else index.push(p, b, e, b, r, e);          // (cut along the shorter diagonal)
    };
    const has = (list, k) => { for (const p of list) if (k >= p.from && k <= p.to) return true; return false; }, full = (list, k) => { for (const p of list) if (k >= p.from && k <= p.to) return p.v[k - p.from] > 0; return false; };
    for (const [c, own] of pieces) {
        const right = pieces.get(c + 1) ?? none, ahead = pieces.get(c + wide) ?? none, left = pieces.get(c - 1) ?? none, behind = pieces.get(c - wide) ?? none;
        const s0 = skin.get(c), s1 = skin.get(c - 1), s2 = skin.get(c - wide), s3 = skin.get(c - 1 - wide);
        for (const p of own) for (let k = p.from; k <= p.to; k++) {
            const here = p.v[k - p.from] > 0;
            if ((k < p.to && p.v[k + 1 - p.from] > 0) !== here) face(corner(s3, k), corner(s2, k), corner(s0, k), corner(s1, k), here);
            if (full(right, k) !== here) face(corner(s2, k - 1), corner(s0, k - 1), corner(s0, k), corner(s2, k), here);
            if (full(ahead, k) !== here) face(corner(s1, k - 1), corner(s0, k - 1), corner(s0, k), corner(s1, k), !here);
            // (on a slope a neighbour's snow may stand higher than anything of that column: whoever has something at a height asks for both)
            if (here && !has(left, k)) face(corner(s3, k - 1), corner(s1, k - 1), corner(s1, k), corner(s3, k), false);
            if (here && !has(behind, k)) face(corner(s3, k - 1), corner(s2, k - 1), corner(s2, k), corner(s3, k), true);
        }
        if (++done % 250 === 249) yield;
    }
    const normal = Array.from(normalsOf(rest, way, index)); yield;
    // What joins two lumps gets corners of its own, with a thickness of its own: as long as little snow lies there is nothing between them.
    if (core) { const twins = new Map(), twin = (i) => { let t = twins.get(i); if (t === undefined) { twins.set(i, t = rest.length / 3); for (const [from, each] of [[rest, 3], [way, 3], [normal, 3], [lie, 4]]) for (let k = 0; k < each; k++) from.push(from[i * each + k]); lie[t * 4] = JOINT; } return t; };
        for (let f = 0; f < index.length; f += 3) { const [p, q, r] = [index[f], index[f + 1], index[f + 2]]; if (of[p] !== of[q] || of[p] !== of[r]) { index[f] = twin(p); index[f + 1] = twin(q); index[f + 2] = twin(r); } } }
    return { rest, way, normal, lie, index };
}
