import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inflateSync} from 'node:zlib';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {makeShatteredMoon, momentOf, pathOf, dustOf, beforeOf, turningOf, stoneOf, dotOf, seenOf, netOf, PACE, GRAIN} from '../engine/shattered_moon.js';
import {T as N, Vec, num} from './fixtures/shader-numbers.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

const data = JSON.parse(await readFile(new URL('../assets/moon/moon.json', import.meta.url)));
const picture = async (name, {srgb} = {}) => {
    const map = new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(140), 16, 16);
    Object.assign(map, {name, generateMipmaps:true, minFilter:T.LinearMipmapLinearFilter, magFilter:T.LinearFilter, needsUpdate:true});
    if (srgb) map.colorSpace = T.SRGBColorSpace;
    return map;
};
const make = () => makeShatteredMoon(T, {data, loadTexture:picture});

// ---- the pieces, as the engine lays them out: their paths, and how far each reaches from the middle it turns about
const numbers = name => new Float32Array(Uint8Array.from(atob(data[name]), c => c.charCodeAt(0)).buffer), {orbits, bend, across, over} = data.stream, TAU = 2 * Math.PI;
/** the corners of every kind, from its middle of mass, and where each lies in the pictures (pixels) */
const cornersOf = info => {
    const raw = new Int16Array(Uint8Array.from(atob(info.corners), c => c.charCodeAt(0)).buffer), n = raw.length / 5 / info.kinds.length, {unit, picture:[wide, high]} = info.layout;
    return info.kinds.map((_, k) => Array.from({length:n}, (_, i) => { const [x, y, z, u, v] = raw.subarray((k * n + i) * 5, (k * n + i + 1) * 5).values().map(q => q / 32767).toArray(); return {at:[x * unit, y * unit, z * unit], uv:[u * wide, v * high]}; }));
};
const corners = cornersOf(data), reach = corners.map(list => Math.max(...list.map(({at}) => Math.hypot(...at))));
const loose = Array.from({length:data.floating}, (_, i) => {
    const [kind, size, rank, q, u, v, length, done, laps, ...rest] = numbers('places').subarray(i * data.stride, (i + 1) * data.stride), swing = rest.slice(0, 4);
    const A = Math.hypot(swing[0], swing[1]), V = Math.hypot(swing[2], swing[3]);
    // (pace: no piece moves farther than that in one orbit)
    return {i, kind, size, rank, q, u, v, length, done, laps, swing, turned:rest.slice(4), r:reach[kind] * size, A, V, pace:1.06 * (Math.abs(length * laps) / orbits + TAU * 2 * A) + TAU * Math.hypot(A, V), ...turningOf(i, {turned:rest.slice(4), rank, size}, data.kinds[kind])};
});
/** the same sums as in the engine, on plain numbers: q, u, v and how large the piece is after so many orbits */
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const local = (p, gone) => {
    const o = TAU * gone, c = Math.cos(o), s = Math.sin(o), [a, b, d, e] = p.swing; let q = p.q, size = 1;
    if (p.laps) { let k = p.done + p.laps * gone / orbits; k -= Math.floor(k); q += p.length * k; size = smooth(0, 0.06, k) * (1 - smooth(0.9, 1, k)); }
    return [q - 2 * (b * c + a * s), p.u + a * c - b * s, p.v + d * c - e * s, size];
};
const placed = (p, gone, out = []) => {
    const [q, u, v, size] = local(p, gone), a = q / bend;
    out[0] = Math.sin(a) * bend; out[1] = (Math.cos(a) - 1) * bend + 0.05 * q + across[1] * u + over[1] * v; out[2] = 0.16 * q + 0.06 * (Math.sqrt(q * q + 0.25) - 0.5) + across[2] * u + over[2] * v; out[3] = size * p.r; return out;
};

// ---- the body: a net for its old surface and one for its break, seen along the rays of an eye that stands `eye` radii away
const {grid, eye} = data, row = grid + 1, places3 = numbers('bodies'), corner = (half, i, j) => { const o = ((half * row + j) * row + i) * 3; return [places3[o], places3[o + 1], places3[o + 2]]; };
const bytes = name => Uint8Array.from(atob(data[name]), c => c.charCodeAt(0)), cellBits = bytes('cells'), drawn = (half, i, j) => { const c = (half * grid + j) * grid + i; return i >= 0 && j >= 0 && i < grid && j < grid && !!(cellBits[c >> 3] >> (7 - c % 8) & 1); }, thick = bytes('thick');
/** where a place is seen in the picture of the break, in cells of its net */
const [left, right, low, high] = data.window, seenAt = ([x, y, z], far = eye) => { const k = far / (far - z); return [(x * k - left) / (right - left) * grid, (high - y * k) / (high - low) * grid]; };

test('the shader puts every piece where these numbers say', () => {
    for (let k = 0; k < 400; k++) {
        const p = loose[(k * 37) % loose.length], seconds = k * 977.3 % 40000, hours = (k * 1.37) % 24 - 12, now = new Vec(momentOf(seconds, hours, orbits));
        const {at, size} = pathOf(N, {way:new Vec([p.q, p.u, p.v, p.length]), drift:new Vec([p.done, p.laps]), swing:new Vec(p.swing)}, now, data.stream), [x, y, z, r] = placed(p, seconds / PACE.orbit + hours / PACE.orbitHours);
        assert.ok(Math.hypot(at.d[0] - x, at.d[1] - y, at.d[2] - z) < 1e-6 && Math.abs(num(size) * p.r - r) < 1e-6, `piece ${p.i} after ${seconds} s, ${hours} h`);
    }
});

test('every loose piece is in an orbit of its own: Hill\'s equations hold for each', () => {
    const h = 1e-3, step = h * TAU, wrong = []; let round = 0, swings = 0, drifts = 0;
    for (const p of loose) {
        assert.ok([p.q, p.u, p.v, p.length, ...p.swing, ...p.turned].every(Number.isFinite) && p.size > 0 && Number.isInteger(p.laps));
        // (away from the Earth: x = -u; the way the wreck itself goes: y = -q, for it goes to the left)
        let gone = 0.3; if (p.laps) { const k = p.done + p.laps * gone / orbits; if (k - Math.floor(k) < 0.02 || k - Math.floor(k) > 0.98) gone += 0.5; }
        const at = t => { const [q, u, v] = local(p, t); return [-u, -q, v]; }, a = at(gone - h), b = at(gone), c = at(gone + h), speed = b.map((_, i) => (c[i] - a[i]) / (2 * step)), pull = b.map((_, i) => (c[i] - 2 * b[i] + a[i]) / step ** 2);
        const still = p.laps ? 0 : -p.u, off = p.laps ? 0 : p.v;          // (what stays near the moon is held there)
        if (Math.abs(pull[0] - 2 * speed[1] - 3 * (b[0] - still)) > 1e-3 || Math.abs(pull[1] + 2 * speed[0]) > 1e-3 || Math.abs(pull[2] + b[2] - off) > 1e-3) wrong.push(p.i);
        if (p.laps) drifts++; else if (p.A > 1.1 && Math.abs(p.q) < 0.1) round++; else swings++;
        if (p.laps) assert.ok(p.u * p.laps < 0, 'the nearer to the Earth runs ahead, to the left, the farther falls behind');
    }
    assert.deepEqual(wrong, []);
    assert.ok(round > 20 && drifts > 600 && swings > 200, `${round} go round the body, ${drifts} drift, ${swings} swing in their places`);
});

/** Of every triangle of every kind: its surface, how many pixels lie on a length, how much longer a pixel is one way than the other, which way round it lies in the picture */
const evenness = () => { const net = netOf(data.layout); return corners.map(list => { const out = [];
    for (let t = 0; t < net.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map(k => list[net[t + k]]), u = b.at.map((v, k) => v - a.at[k]), w = c.at.map((v, k) => v - a.at[k]), l = Math.hypot(...u), along = u.reduce((s, v, k) => s + v * w[k], 0) / l, up = Math.sqrt(Math.max(0, w.reduce((s, v) => s + v * v, 0) - along * along)), surface = l * up / 2; if (!(surface > 1e-6)) continue;
        const p = b.uv.map((v, k) => (v - a.uv[k]) / l), q = c.uv.map((v, k) => (v - a.uv[k] - p[k] * along) / up), E = p[0] ** 2 + p[1] ** 2, F = p[0] * q[0] + p[1] * q[1], G = q[0] ** 2 + q[1] ** 2, r = Math.sqrt((E - G) ** 2 / 4 + F * F), big = Math.sqrt((E + G) / 2 + r), small = Math.sqrt(Math.max((E + G) / 2 - r, 1e-12));
        out.push({surface, dense:Math.sqrt(big * small), long:big / small, turned:Math.sign(p[0] * q[1] - p[1] * q[0]), t});
    } return out; }); };

test('every piece is as fine as the body beside it, on every side: no pixel large, none stretched', () => {
    const kinds = evenness(), share = (list, good) => list.reduce((s, x) => s + (good(x) ? x.surface : 0), 0) / list.reduce((s, x) => s + x.surface, 0);
    // all large pieces together, each at its own size (450 pixels to a radius of the moon)
    const large = loose.filter(p => p.rank).flatMap(p => kinds[p.kind].map(x => ({...x, surface:x.surface * p.size ** 2, dense:x.dense / p.size}))), even = share(large, x => Math.abs(x.dense / 450 - 1) <= 0.25);
    assert.ok(even > 0.95, `${(even * 100).toFixed(1)} % of their surface lies within a quarter of 450`);
    // and the body's old surface comes near to that (where its net runs on below the break it does not count): its map gives every part of what we see of it the same share, up to 64 degrees from the middle
    const spot = (i, j) => corner(0, i, j), cell = 1024 / grid, seen = [];
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) for (const far of [10, 20, 30]) { const i = Math.round(a * far), j = Math.round(b * far), [x, y, z] = spot(grid / 2 + i, grid / 2 + j); if (Math.hypot(x, y, z) < 0.96) continue; seen.push(Math.hypot(i, j) * cell / Math.hypot(x, y)); }
    assert.ok(seen.length > 10 && Math.min(...seen) > 350 && Math.max(...seen) < 520, `the body has ${Math.min(...seen).toFixed(0)} to ${Math.max(...seen).toFixed(0)} pixels to a radius`);
    assert.ok(share(large, x => x.long <= 1.6) > 0.99, 'no pixel is much longer one way than the other');
    // the small ones may be finer, never coarser
    const small = loose.filter(p => !p.rank && p.size > 0.05).flatMap(p => kinds[p.kind].map(x => ({...x, surface:x.surface * p.size ** 2, dense:x.dense / p.size}))); assert.ok(share(small, x => x.dense > 337) > 0.995);
    // inside every kind alike, and no chart folded over itself
    const {rings, parts, rows, around} = data.layout, disc = rings.reduce((a, b) => a + b, 1), strip = rows * (around / parts + 1), net = netOf(data.layout), chart = t => net[t] < 2 * disc ? Math.floor(net[t] / disc) : 2 + Math.floor((net[t] - 2 * disc) / strip);
    for (const [k, list] of kinds.entries()) { const dense = list.map(x => x.dense).sort((a, b) => a - b), middle = dense[dense.length >> 1]; assert.ok(share(list, x => Math.abs(x.dense / middle - 1) <= 0.25) > 0.97, `kind ${k} is uneven`); for (let c = 0; c < 2 + parts; c++) { const own = list.filter(x => chart(x.t) === c && x.surface > 1e-5); assert.ok(own.every(x => x.turned === own[0].turned), `kind ${k}, chart ${c}: folded`); } }
    const [wide, high] = data.layout.picture; assert.ok(wide <= 2048 && high <= 2048 && netOf(data.layout).length / 3 <= 1152 && netOf(data.layout, true).length / 3 <= 128);
});

test('front, rim and back of a piece meet: the net is closed, and its charts keep apart in the picture', () => {
    const net = netOf(data.layout), coarse = netOf(data.layout, true), {picture:[wide, high]} = data.layout, name = ({at}) => at.map(v => v.toFixed(5)).join();
    for (const [k, list] of corners.entries()) for (const index of [net, coarse]) {
        // every edge is there once each way round: no hole, nothing inside out
        const edges = new Map(); for (let t = 0; t < index.length; t += 3) { const c = [0, 1, 2].map(i => name(list[index[t + i]])); if (new Set(c).size < 3) continue; for (let i = 0; i < 3; i++) { const e = c[i] + '|' + c[(i + 1) % 3]; edges.set(e, (edges.get(e) ?? 0) + 1); } }
        const open = [...edges].filter(([e, n]) => n !== 1 || edges.get(e.split('|').reverse().join('|')) !== 1).length; assert.ok(open <= (index === net ? 6 : 12), `kind ${k}: ${open} edges without a neighbour`);
        let volume = 0; for (let t = 0; t < index.length; t += 3) { const [a, b, c] = [0, 1, 2].map(i => list[index[t + i]].at); volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } assert.ok(volume > 0.015, `kind ${k} is turned inside out: ${volume}`);
    }
    // on a raster of four pixels: how near do two charts come? (each needs eight pixels of its own beyond its edge)
    const R = 4, w = Math.ceil(wide / R), h = Math.ceil(high / R), whose = new Int32Array(w * h).fill(-1), {rings, parts, rows, around} = data.layout, disc = rings.reduce((a, b) => a + b, 1), strip = rows * (around / parts + 1); let near = 0;
    for (const [k, list] of corners.entries()) for (let t = 0; t < net.length; t += 3) {
        const c = k * 6 + (net[t] < 2 * disc ? Math.floor(net[t] / disc) : 2 + Math.floor((net[t] - 2 * disc) / strip)), [a, b, d] = [0, 1, 2].map(i => list[net[t + i]].uv), area = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 0.02) continue;
        for (let j = Math.floor(Math.min(a[1], b[1], d[1]) / R); j <= Math.max(a[1], b[1], d[1]) / R; j++) for (let i = Math.floor(Math.min(a[0], b[0], d[0]) / R); i <= Math.max(a[0], b[0], d[0]) / R; i++) { const x = (i + 0.5) * R, y = (j + 0.5) * R, u = ((b[0] - x) * (d[1] - y) - (d[0] - x) * (b[1] - y)) / area, v = ((d[0] - x) * (a[1] - y) - (a[0] - x) * (d[1] - y)) / area; if (u >= 0 && v >= 0 && u + v <= 1) whose[j * w + i] = c; }
    }
    for (let j = 3; j < h - 3; j++) for (let i = 3; i < w - 3; i++) { const c = whose[j * w + i]; if (c >= 0) for (const [x, y] of [[3, 0], [0, 3], [2, 2], [-2, 2]]) { const d = whose[(j + y) * w + i + x]; if (d >= 0 && d !== c) near++; } }
    assert.equal(near, 0, 'charts lie at least twelve pixels apart');
});

test('nothing ever runs through anything: all pieces, as whole balls, through all the time there is', () => {
    // After `orbits` orbits everything is where it was, so that much time is all time. A table holds where everything is at many moments of it;
    // two pieces that are far apart cannot meet for as many moments as their greatest speeds need, and where they are near the time between is looked at closely.
    const each = 128, moments = orbits * each, n = loose.length, at = new Float32Array(n * (moments + 1) * 4), p4 = [0, 0, 0, 0], a = [0, 0, 0, 0], b = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) for (let m = 0; m <= moments; m++) at.set(placed(loose[i], m / each, p4), (i * (moments + 1) + m) * 4);
    /** the moment at which what drifts next begins its way anew: there, and only there, it is somewhere else at once */
    const anew = (p, m) => { if (!p.laps) return Infinity; const k = p.done + p.laps * m / moments, left = p.laps > 0 ? 1 - k + Math.floor(k) : k - Math.floor(k); return m + Math.max(left, 1e-9) / Math.abs(p.laps) * moments; };
    const common = (a, b) => { while (b) [a, b] = [b, a % b]; return a || orbits; };          // (two pieces find themselves as they were after so many orbits less)
    let nearest = 9, looks = 0; const touching = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const p = loose[i], q = loose[j], oi = i * (moments + 1) * 4, oj = j * (moments + 1) * 4, [e, f, g, h] = p.swing.map((v, k) => v - q.swing[k]), far = Math.hypot(e, f);
        // (no two of them change their distance faster than that between two moments; the last part: the path is bent)
        const pace = (1.06 * (Math.abs(p.length * p.laps - q.length * q.laps) / orbits + TAU * 2 * far) + TAU * Math.hypot(far, Math.hypot(g, h)) + 0.12 * (p.pace + q.pace)) / each;
        let wi = anew(p, 0), wj = anew(q, 0), m = 0; const end = moments / common(Math.abs(p.laps), Math.abs(q.laps)), free = m => { const x = oi + m * 4, y = oj + m * 4; return Math.sqrt((at[x] - at[y]) ** 2 + (at[x + 1] - at[y + 1]) ** 2 + (at[x + 2] - at[y + 2]) ** 2) - p.r - q.r; };
        while (m < end) {
            const room = free(m), soon = Math.min(wi, wj);
            if (room > pace) {
                if (soon > m + 1) { m = Math.min(m + Math.floor(room / pace), Math.floor(soon), end); continue; }
                if (free(m + 1) > pace) { m++; if (m >= wi) wi = anew(p, m); if (m >= wj) wj = anew(q, m); continue; }
            }
            looks++;
            for (let t = m; t < m + 1;) {
                placed(p, t / each, a); placed(q, t / each, b); const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - a[3] - b[3]; if (Math.min(a[3], b[3]) > 0) nearest = Math.min(nearest, d);
                if (d < 0) { touching.push(`${i} and ${j} at ${(t / each).toFixed(3)}`); m = end; break; }
                let to = t + Math.max(d / pace, 1e-3); if (wi > t && wi < to) to = wi + 1e-6; if (wj > t && wj < to) to = wj + 1e-6; t = to; if (t >= wi) wi = anew(p, t); if (t >= wj) wj = anew(q, t);
            }
            m++;
        }
    }
    assert.deepEqual(touching, []); assert.ok(looks > 1000 && nearest > 0, `${looks} looks closer, the nearest two pass ${nearest.toFixed(4)} radii apart`);
});

/** how far from the middle of the old surface's picture, 0 to 1, lies what is so far round: evenly as we see it up to 64 degrees, evenly on the surface beyond */
const onRound = a => { const even = 1.117, rim = Math.sin(even), k = Math.cos(even); return (a < even ? Math.sin(a) : rim + (a - even) * k) / (rim + k * (data.round - even)); };
/** > 0: beyond the edge of the great bite, where the old surface stands whole */
const gone = ([x, y, z]) => 0.5175 * Math.hypot(x, y, z) - (0.8988 * x + 0.2197 * y + 0.3795 * z);

test('and nothing runs through the body', () => {
    // solid is what lies under the old surface, and behind the rock that the eye sees in the break
    const tap = (half, x, y, of) => { x = Math.max(0, Math.min(grid - 1e-6, x)); y = Math.max(0, Math.min(grid - 1e-6, y)); const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, at = (i, j) => of(corner(half, i, j)); return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; };
    const solid = p => { const l = Math.hypot(...p); if (l > 1.12) return false; if (l < 0.1) return true; const across_ = Math.hypot(p[0], p[1]), round = Math.atan2(across_, p[2]) / data.round, k = across_ > 1e-9 ? onRound(round * data.round) / across_ : 0, [u, v] = seenAt(p), broke = drawn(1, Math.floor(u), Math.floor(v));
        // (below the break's picture the net of the old surface goes on a little lower than it is: there the ball counts)
        if (l > Math.max(round < 1 ? tap(0, (p[0] * k * 0.5 + 0.5) * grid, (p[1] * k * 0.5 + 0.5) * grid, q => Math.hypot(...q)) : 1, broke ? 1.01 : 0)) return false;
        return broke ? p[2] < tap(1, u, v, q => q[2]) : gone(p) > 0; };
    assert.ok(solid([0, 0, 0.5]) && solid([-0.9, 0, 0]) && !solid([0.9, 0.2, 0.3]) && !solid([0, 0, 1.2]), 'the break is open');
    const rays = Array.from({length:240}, (_, k) => { const z = 1 - (k + 0.5) / 120, r = Math.sqrt(1 - z * z), w = k * 2.39996; return [r * Math.cos(w), r * Math.sin(w), z]; }), wrong = []; let near = 0;
    for (const p of loose) for (let m = 0, end = (p.laps ? orbits / Math.abs(p.laps) : 1) * 200; m < end; m++) {
        const [x, y, z, r] = placed(p, m / 200); if (Math.hypot(x, y, z) > 1.12 + r || !r) continue;
        near++; for (let k = 0; k < 240; k += p.rank ? 1 : 12) { const [a, b, c] = rays[k]; if (solid([x + a * r, y + b * r, z + c * r])) { wrong.push(p.i); break; } }
    }
    assert.deepEqual([...new Set(wrong)], []); assert.ok(near > 1000);
});

test('the break is worked out along the rays of the eye: nothing in it is ever drawn out over a cliff', () => {
    // every corner of its net lies on the ray that its place in the picture stands for; and there are more pixels than the largest picture of it needs
    let cells = 0; const fine = [1024 / (right - left), 1024 / (high - low)]; assert.ok(Math.min(...fine) > 450, `${fine.map(Math.round)} pixels to a radius`);
    for (let j = 0; j <= grid; j++) for (let i = 0; i <= grid; i++) { const [u, v] = seenAt(corner(1, i, j)); assert.ok(Math.hypot(u - i, v - j) < 1e-3, `corner ${i}, ${j} lies at ${u.toFixed(3)}, ${v.toFixed(3)}`); }
    // it is seen from 8.9 to 11.5 radii away: how much longer than from the eye's own place is any cell of it then? (Over a cliff a net drawn from another side would be longer without end)
    const long = []; for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) { if (!drawn(1, i, j)) continue; cells++; for (const far of [8.9, 11.5]) { const [a, b, c, d] = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => seenAt(corner(1, i + x, j + y), far)), size = Math.max(...[[a, b, 0], [c, d, 0], [a, c, 1], [b, d, 1]].map(([p, q, k]) => q[k] - p[k])); long.push(size); } }
    long.sort((a, b) => a - b); assert.ok(cells > 2500 && long[Math.floor(long.length * 0.999)] < 1.6 && long[Math.floor(long.length * 0.99)] < 1.25, `the longest ${long.at(-1).toFixed(2)}, 99 of 100 under ${long[Math.floor(long.length * 0.99)].toFixed(2)}`);
});

test('what stands in the break is thick: no leaf anywhere, and no narrow strip before the depth', () => {
    const rock = []; for (let j = 0; j <= grid; j++) for (let i = 0; i <= grid; i++) if ([[0, 0], [-1, 0], [0, -1], [-1, -1]].every(([x, y]) => drawn(1, i + x, j + y)) && thick[j * row + i]) rock.push([i, j]);
    // (thick: the largest ball that fits into the rock within 0.03 of the place, its width in thousandths of a radius. At the edge of a block that is still a thick one, in a leaf never more than the leaf. What is thinner are tips of blocks and ridges between two cracks)
    const thin = rock.filter(([i, j]) => thick[j * row + i] < 30).length / rock.length; assert.ok(rock.length > 2500 && thin < 0.03, `${(thin * 100).toFixed(1)} % of it is thinner than 3 % of the moon's radius`);
    // across: a strip with an edge on both sides, behind which it goes down at once. (The leaves that stood here before: 6.3 % too thin, 2.8 % on such strips)
    const z = (i, j) => corner(1, i, j)[2], wide = [(right - left) / grid, (high - low) / grid], drop = 0.07; let narrow = 0;
    for (const [i, j] of rock) if ([[1, 0], [0, 1], [1, 1], [1, -1]].some(([x, y]) => { let sum = 0; for (const side of [1, -1]) { let a = i, b = j, k = 0; for (; k < 6; k++) { const c = a + x * side, d = b + y * side; if (c < 0 || d < 0 || c > grid || d > grid) return false; const step = z(a, b) - z(c, d); if (step > drop) break; if (step < -drop) return false; a = c; b = d; } if (k === 6) return false; sum += k + 0.5; } return sum * Math.hypot(x * wide[0], y * wide[1]) < 0.03; })) narrow++;
    assert.ok(narrow / rock.length < 0.015, `${(narrow / rock.length * 100).toFixed(1)} % of it stands free and is narrower than 3 %`);
});

test('no open edge of the body can be seen: where a net ends its picture no longer counts, and the two take over from each other', async () => {
    const p = pixelsOf(await readFile(new URL('../assets/moon/body_horizons.png', import.meta.url))), high_ = p.high / 3, counts = (half, u, v) => { const x = Math.min(p.wide - 1, Math.floor((half + u / grid) / 2 * p.wide)), y = Math.min(high_ - 1, Math.floor(v / grid * high_)); return p.at(x, 2 * high_ + y, 2); };
    for (const half of [0, 1]) { let edges = 0, seen = 0;
        for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) if (drawn(half, i, j)) for (const [x, y, from, to] of [[-1, 0, [0, 0], [0, 1]], [1, 0, [1, 0], [1, 1]], [0, -1, [0, 0], [1, 0]], [0, 1, [0, 1], [1, 1]]]) { if (drawn(half, i + x, j + y)) continue; edges++; const inward = [i + 0.5 + x * 0.48, j + 0.5 + y * 0.48]; for (let k = 1; k < 4; k++) { const u = inward[0] + (from[0] + (to[0] - from[0]) * k / 4 - 0.5) * (x ? 0 : 1), v = inward[1] + (from[1] + (to[1] - from[1]) * k / 4 - 0.5) * (y ? 0 : 1); if (counts(half, u, v) > 0.5) { seen++; break; } } }
        // (the old surface ends beyond the limb: there nobody sees it either)
        assert.ok(edges > 100); if (half) assert.equal(seen, 0, `${seen} of ${edges} open edges of the break show`); }
    // along the line where the two meet at least one of them counts everywhere: no gap
    let line = 0, gap = 0; for (let j = 0; j < grid; j += 0.25) for (let i = 0; i < grid; i += 0.25) {
        const a = Math.floor(i), b = Math.floor(j); if (!drawn(1, a, b)) continue; const s = i - a, t = j - b, m = [0, 1, 2].map(k => { const f = (x, y) => corner(1, a + x, b + y)[k]; return (f(0, 0) * (1 - s) + f(1, 0) * s) * (1 - t) + (f(0, 1) * (1 - s) + f(1, 1) * s) * t; }), l = Math.hypot(...m), across_ = Math.hypot(m[0], m[1]); if (Math.abs(l - 1) > 0.02 || m[2] < 0.3) continue;
        const r = onRound(Math.atan2(across_, m[2])), other = counts(0, (m[0] / across_ * r * 0.5 + 0.5) * grid, (m[1] / across_ * r * 0.5 + 0.5) * grid); if (Math.abs(other - 0.5) < 0.15) { line++; if (other < 0.47 && counts(1, i, j) < 0.47) gap++; } }
    assert.ok(line > 60 && gap === 0, `${gap} of ${line} places along the line belong to neither`);
});

test('each turns as a free body does: grains in less than a minute, plates in some minutes, and those show every side', () => {
    const times = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
    const about = (v, turns) => { const s = Math.sin(Math.PI * turns); return [v[0] * s, v[1] * s, v[2] * s, Math.cos(Math.PI * turns)]; }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const turn = (q, v) => { const a = cross(q, v).map((x, k) => x + v[k] * q[3]), b = cross(q, a); return v.map((x, k) => x + 2 * b[k]); };
    /** how it lies after so many seconds, as in the shader */
    const lies = (p, seconds) => { const w = momentOf(seconds, 0, orbits)[3]; return times(times(about(p.fixed, p.swings * w), p.turned), about(p.own, p.rolls * w)); };
    let plates = 0, wheels = 0;
    for (const p of loose) {
        const {slim, wide, pole} = data.kinds[p.kind], wheel = p.rank > 2, round = PACE.again / Math.abs(p.swings + p.rolls);
        assert.ok(p.rank > 1 ? round > 150 && round < 300 : p.rank ? round > 40 && round < 170 : round > 14 && round < 100, `piece ${p.i} takes ${round.toFixed(0)} s`);
        // its own axis goes round a fixed direction and keeps its distance from it; how fast it rolls beside that follows from its shape
        const lean = [0, 40, 170].map(t => dot(turn(lies(p, t), p.own), p.fixed)); assert.ok(Math.max(...lean) - Math.min(...lean) < 1e-6 && lean[0] > 0.5 && lean[0] < 0.96); assert.ok(Math.abs(p.rolls - p.swings * (wheel ? wide : slim) * lean[0]) < 1.6);
        if (p.rank < 2) continue;
        const seen = Array.from({length:121}, (_, k) => turn(lies(p, k * 5), pole)[2]); plates++;          // (1: its old surface straight before us, -1: its back)
        // (one lies before the ragged rim of the break and keeps it covered: it turns in its plane)
        if (wheel) { wheels++; assert.ok(Math.min(...seen) > 0.8); const at = Array.from({length:60}, (_, k) => placed(p, k / 60)); assert.ok(at.every(([x, y, z]) => Math.hypot(x - 0.6, y + 0.54) < 0.2 && z > 1)); continue; }
        assert.ok(Math.max(...seen) > 0.85 && Math.min(...seen) < -0.7, `plate ${p.i} shows from ${Math.min(...seen).toFixed(2)} to ${Math.max(...seen).toFixed(2)}`);
    }
    assert.ok(plates >= 9 && wheels === 1);
});

test('it goes on with the clock and with the hours, without a jump, and however long the page is open', () => {
    const near = (a, b) => Math.abs(a - b - Math.round(a - b)), gone = m => Math.atan2(m[1], m[0]) / TAU;
    for (const start of [0, 3600, 360000]) { const a = momentOf(start, 1, orbits), b = momentOf(start + 1 / 60, 1, orbits); assert.ok(a.every(v => Math.abs(v) <= 1)); assert.ok(Math.abs(near(b[3], a[3]) * PACE.again - 1 / 60) < 1e-6 && Math.abs(near(gone(b), gone(a)) * PACE.orbit - 1 / 60) < 1e-6 && Math.abs(near(b[2], a[2]) * orbits * PACE.orbit - 1 / 60) < 1e-6); }
    // while it stands in the sky, six hours, plates turn by a good part of a circle and nothing makes more than one orbit
    const from = momentOf(0, -3.1, orbits), to = momentOf(0, 3.1, orbits), turned = near(to[3], from[3]);
    for (const p of loose) if (p.rank > 1) { const circles = Math.abs(p.swings + p.rolls) * turned; assert.ok(circles > 0.45 && circles < 1.3, `plate ${p.i}: ${circles.toFixed(2)} of a circle`); }
    assert.ok(6.2 / PACE.orbitHours > 0.6 && 6.2 / PACE.orbitHours < 1);
    // and in a minute of standing still for an eye every large piece has moved and turned enough to be seen
    const a = [], b = []; for (const p of loose) if (p.rank) { placed(p, 0.1, a); placed(p, 0.1 + 60 / PACE.orbit, b); const way = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), circles = 60 * Math.abs(p.swings + p.rolls) / PACE.again; assert.ok(circles > 0.18 && way + circles > 0.25, `piece ${p.i}: ${way.toFixed(2)} radii, ${circles.toFixed(2)} of a circle`); }
});

test('a grain neither blinks nor crawls as it moves over the pixels, whatever its size', () => {
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], turn = (q, v) => { const a = cross(q, v).map((x, k) => x + v[k] * q[3]), b = cross(q, a); return v.map((x, k) => x + 2 * b[k]); };
    /** all the light of a grain so many pixels large, lying at a place between pixels */
    const light = (R, k, dx, dy) => {
        const q = [Math.sin(k * 1.7), Math.cos(k * 2.3), Math.sin(k * 0.9 + 1), Math.cos(k * 1.1 + 2)], l = Math.hypot(...q), back = [-q[0] / l, -q[1] / l, -q[2] / l, q[3] / l], size = dotOf(N, N.float(R)), wide = Math.max(size.d[1] * R, R + 1), along = new Vec(turn(back, [0, 0, 1])); let sum = 0;
        const thick = (x, y) => num(stoneOf(N, new Vec(turn(back, [x / R, y / R, 0])), along).thick);
        for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) { const x = i + dx, y = j + dy; if (Math.max(Math.abs(x), Math.abs(y)) > wide) continue; const t = thick(x, y); sum += num(seenOf(N, new Vec([x / R, y / R]), N.float(t), N.float(Math.abs(thick(x + 1, y) - t) + Math.abs(thick(x, y + 1) - t)), size).cover); }
        return sum;
    };
    let last = 0;
    for (const R of [0.4, 0.8, 1.2, 1.6, 2.2, 2.8, 3.4, 4, 5.5]) {
        let all = 0;
        for (let k = 0; k < 6; k++) { const sums = Array.from({length:16}, (_, s) => light(R, k, s % 4 / 4, Math.floor(s / 4) / 4)), mean = sums.reduce((a, b) => a + b) / 16; all += mean / 6; assert.ok((Math.max(...sums) - Math.min(...sums)) / mean < (R < 3 ? 0.14 : 0.22), `${R} pixels: from ${Math.min(...sums).toFixed(2)} to ${Math.max(...sums).toFixed(2)}`); }
        assert.ok(all > last && all > 1.0 * R * R && all < 2.2 * R * R, `${R} pixels: ${all.toFixed(2)}`); last = all;
    }
    // and it is never drawn beyond the ball in which it keeps clear of all others, but for the soft rim
    assert.ok(loose.every(p => p.size > 0.05 || GRAIN * p.size < p.r + 0.003));
});

test('the dust streams off with it, out of the break and along the old path', () => {
    const look = (x, y, seconds) => { const {one, two, share} = dustOf(N, new Vec([x, y]), new Vec(momentOf(seconds, 0, orbits)), data.stream); return {one:one.d, two:two.d, share:num(share)}; };
    let outward = 0, all = 0;
    for (let x = -3.5; x < 5.6; x += 0.13) for (let y = -2.4; y < 1.9; y += 0.17) {
        const far = Math.hypot(x, y); let before = null;
        for (let t = 0; t < 280; t += 2) {
            const now = look(x, y, t);
            for (const [a, b] of [now.one, now.two]) if (Math.hypot(a, b) > Math.min(0.22, 0.8 * Math.hypot(x - 0.25, y - 0.02) + 1e-9)) assert.fail(`the dust at ${x}, ${y} is carried ${Math.hypot(a, b)}`);          // (it comes out of the middle, and never from beyond it)
            // a picture goes back to where it began only while nothing is seen of it
            if (before && far > 1.8) { const way = (a, b) => (a[0] - b[0]) * x + (a[1] - b[1]) * y; for (const [k, seen] of [['one', 1 - now.share], ['two', now.share]]) if (way(now[k], before[k]) < 0) assert.ok(seen < 1e-6, `${k} jumps at ${t} s`); else { outward += seen; } all++; }
            before = now;
        }
    }
    assert.ok(outward / all > 0.9, 'it goes away from the moon');
});

/** the pixels of a plain picture (PNG, 8 bit, three colours) */
const pixelsOf = file => {
    const parts = []; let wide, high;
    for (let at = 8, n; at < file.length; at += n + 12) {
        n = file.readUInt32BE(at); const kind = file.toString('latin1', at + 4, at + 8);
        if (kind === 'IHDR') { wide = file.readUInt32BE(at + 8); high = file.readUInt32BE(at + 12); assert.deepEqual([file[at + 16], file[at + 17], file[at + 20]], [8, 2, 0]); } else if (kind === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + n));
    }
    const raw = inflateSync(Buffer.concat(parts)), row = wide * 3, out = new Uint8Array(row * high);
    for (let y = 0; y < high; y++) for (let x = 0, how = raw[y * (row + 1)]; x < row; x++) {
        const a = x > 2 ? out[y * row + x - 3] : 0, b = y ? out[(y - 1) * row + x] : 0, c = x > 2 && y ? out[(y - 1) * row + x - 3] : 0, p = a + b - c, [da, db, dc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        out[y * row + x] = raw[y * (row + 1) + 1 + x] + (how === 0 ? 0 : how === 1 ? a : how === 2 ? b : how === 3 ? (a + b) >> 1 : da <= db && da <= dc ? a : db <= dc ? b : c);
    }
    return {wide, high, at:(x, y, c) => out[(y * wide + x) * 3 + c] / 255};
};
/** How strongly the lumps of a picture stand in rows, in twelve directions; 1: as in all of them together. Lumps between 1/to and 1/from pixels, each against the mean round its place. */
const rowsOf = (value, [x0, x1], [y0, y1], from, to) => {
    const w = x1 - x0, h = y1 - y0, r = 24, W = w + 2 * r + 1, sum = new Float64Array(W * (h + 2 * r + 1)), q = new Float64Array(w * h), soft = (i, n) => 0.5 - 0.5 * Math.cos(TAU * (i + 0.5) / n);
    for (let y = 1; y < h + 2 * r + 1; y++) for (let x = 1; x < W; x++) sum[y * W + x] = value(x0 - r + x - 1, y0 - r + y - 1) + sum[(y - 1) * W + x] + sum[y * W + x - 1] - sum[(y - 1) * W + x - 1];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const mean = (sum[(y + 2 * r) * W + x + 2 * r] - sum[y * W + x + 2 * r] - sum[(y + 2 * r) * W + x] + sum[y * W + x]) / (4 * r * r); q[y * w + x] = (value(x0 + x, y0 + y) / (mean + 0.02) - 1) * soft(x, w) * soft(y, h); }
    const strong = Array.from({length:12}, (_, k) => {
        let all = 0;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) {
            const a = (k + (j + 0.5) / 4) * Math.PI / 12, f = TAU * (from + (to - from) * (i + 0.5) / 6), fy = f * Math.sin(a), cx = Math.cos(f * Math.cos(a)), sx = Math.sin(f * Math.cos(a)); let re = 0, im = 0;
            for (let y = 0; y < h; y++) for (let x = 0, c = Math.cos(fy * y), s = Math.sin(fy * y); x < w; x++) { const v = q[y * w + x], next = c * cx - s * sx; re += v * c; im += v * s; s = c * sx + s * cx; c = next; }
            all += re * re + im * im;
        }
        return all;
    }), mean = strong.reduce((a, b) => a + b) / 12;
    return strong.map(v => v / mean);
};

test('the dust is no cloth: its lumps stand in no rows, it ends before its picture does, and the picture knows what lies before what', async () => {
    const p = pixelsOf(await readFile(new URL('../assets/moon/dust.png', import.meta.url))), high = p.high / 4, [x0, x1] = data.dust.box, column = x => Math.round((x - x0) / (x1 - x0) * p.wide);
    assert.equal(high, p.wide / 2);
    // before the break. Along its path it is drawn out into lanes, those may show (directions 5 to 7)
    for (const [from, to] of [[0.04, 0.08], [0.08, 0.16]]) { const rows = rowsOf((x, y) => p.at(x, 2 * high + y, 0) ** 2, [column(0.9), column(3)], [60, 460], from, to).filter((_, k) => k < 5 || k > 7); assert.ok(Math.max(...rows) < 1.7, `rows of lumps: ${rows.map(v => v.toFixed(2)).join(' ')}`); }
    // its outermost rows are empty, and those are the ones a small mip level mixes with the next picture's
    for (let k = 0; k < 3; k++) for (let x = 0; x < p.wide; x++) for (const y of [0, 2, 5, high - 6, high - 3, high - 1]) for (let c = 0; c < (k === 2 ? 2 : 3); c++) assert.ok(p.at(x, k * high + y, c) < 0.02, `picture ${k}, ${x}, ${y}`);
    // the farther away a place is, the more of the dust lies before it; and there is some on both sides of the pieces
    let thick = 0, middle = 0; for (let y = 2; y < high; y += 5) for (let x = 2; x < p.wide; x += 5) { const [a, b, c] = [0, 1, 2].map(k => p.at(x, 3 * high + y, k)); assert.ok(a <= b + 0.005 && b <= c + 0.005); if (p.at(x, 2 * high + y, 0) > 0.3) { thick++; middle += b; } }
    assert.ok(middle / thick > 0.25 && middle / thick < 0.75, `${(middle / thick).toFixed(2)} of it lies before the middle`);
});

test('a piece is veiled by the dust before it and by none behind it', () => {
    const {depths} = data.dust, before = new Vec([0.2, 0.5, 0.8]), share = z => num(beforeOf(N, before, N.float(z), depths)); assert.ok(depths.every((z, i) => !i || z < depths[i - 1]));
    assert.equal(share(depths[0]), 0); assert.equal(share(3), 0); assert.ok(Math.abs(share(depths.at(-1)) - 1) < 1e-9 && Math.abs(share(-3) - 1) < 1e-9);
    [0.2, 0.5, 0.8].forEach((s, i) => assert.ok(Math.abs(share(depths[i + 1]) - s) < 1e-9));
    for (let z = 2, last = 0; z > -2; z -= 0.01) { const now = share(z); assert.ok(now >= last - 1e-9 && now - last < 0.02, `at ${z.toFixed(2)}`); last = now; }
});

test('drawn by its own shaders, a piece hides the dust behind it and wears what floats before it', async () => {
    // The pieces are black here: all that is seen of them is the light of the dust on the way to them. It is set against that of all the dust at the same place of the picture.
    const file = pixelsOf(await readFile(new URL('../assets/moon/dust.png', import.meta.url))), w = file.wide / 4, h = file.high / 4, dusty = new Float32Array(w * h * 4).fill(1);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) dusty[(y * w + x) * 4 + c] = file.at(x * 4 + 2, (h - 1 - y) * 4 + 2, c);          // (the lowest row comes first)
    const plain = (d, w, h) => Object.assign(new T.DataTexture(d, w, h, T.RGBAFormat, T.FloatType), {minFilter:T.LinearFilter, magFilter:T.LinearFilter, needsUpdate:true});
    const moon = await makeShatteredMoon(T, {data, loadTexture:async (name, options) => name.endsWith('dust.png') ? plain(dusty, w, h) : name.endsWith('pieces_color.jpg') ? plain(new Float32Array(16), 2, 2) : picture(name, options)});
    const W = 480, H = 270, scale = 70, away = 12.3, [near, end] = [1, 40], scene = new T.Scene(), camera = new T.PerspectiveCamera(Math.atan(H / 2 / scale / away) * 360 / Math.PI, W / H, near, end); scene.add(moon.group);
    camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.position.set(0, 0, away); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); moon.uniforms.sunDir.value.set(-0.2, -0.88, 0.35).normalize();
    const cpu = Object.assign(new Cpu({width:W, height:H}), {camera, scene, target:new T.RenderTarget(W, H, {type:T.HalfFloatType})}), by = name => moon.group.children.find(m => m.name === name), seen = {before:0, behind:0, among:[]}, [x0, x1, y0, y1] = data.dust.box; let drawn = 0, told = 0;
    for (const seconds of [40, 100, 220]) {
        moon.update(seconds, camera, H); scene.updateMatrixWorld(true);
        const all = new Float32Array(W * H * 4), own = new Float32Array(W * H * 4), depth = new Float32Array(W * H).fill(1), into = d => ({d, w:W, h:H, c:4, type:T.FloatType});
        cpu.mesh(by('dust'), camera, into(all), {}); cpu.mesh(by('plates and boulders'), camera, into(own), {depth});
        for (let i = 0; i < W * H; i++) {
            const u = ((i % W + 0.5 - W / 2) / scale - x0) / (x1 - x0), v = (y1 - (H / 2 - Math.floor(i / W) - 0.5) / scale) / (y1 - y0); drawn += all[i * 4 + 3]; if (u > 0 && u < 1 && v > 0 && v < 1) told += file.at(Math.floor(u * file.wide), Math.floor((2 + v) * file.high / 4), 0) ** 2;
            const light = all[i * 4] + all[i * 4 + 1]; if (depth[i] === 1 || all[i * 4 + 3] < 0.06 || light < 1e-3) continue;
            const z = away - end * near / (end - depth[i] * (end - near)), part = (own[i * 4] + own[i * 4 + 1]) / light;
            if (z > data.dust.depths[0]) { seen.before++; assert.ok(part < 1e-6, `at ${z.toFixed(2)} no dust lies before it, and yet ${part.toFixed(3)} of its light`); }
            else if (z < data.dust.depths.at(-1)) { seen.behind++; assert.ok(Math.abs(part - 1) < 0.02, `at ${z.toFixed(2)} all of the dust lies before it, not ${part.toFixed(3)}`); }
            else { assert.ok(part > -1e-6 && part < 1.0001); seen.among.push([z, part]); }
        }
    }
    const mean = (from, to) => { const list = seen.among.filter(([z]) => z >= from && z < to); assert.ok(list.length > 100, `${list.length} places between ${from} and ${to}`); return list.reduce((s, [, p]) => s + p, 0) / list.length; }, steps = [mean(0.9, 1.5), mean(0.4, 0.9), mean(-0.1, 0.4), mean(-0.9, -0.1)];
    assert.ok(Math.abs(drawn / told - 1) < 0.05, `the dust covers ${(drawn / told).toFixed(2)} times what its picture says`);
    assert.ok(seen.before > 100, `${seen.before} places before all of it`); assert.ok(steps.every((s, i) => !i || s > steps[i - 1]) && steps[0] < 0.35 && steps[3] > 0.7, steps.map(s => s.toFixed(2)).join(' ')); moon.disposeTextures();
});

test('in the lit dust no side of a stone is black: the dust throws light on it from all around, and empty space does not', async () => {
    const file = pixelsOf(await readFile(new URL('../assets/moon/dust.png', import.meta.url))), w = file.wide / 4, h = file.high / 4, dusty = new Float32Array(w * h * 4).fill(1); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) dusty[(y * w + x) * 4 + c] = file.at(x * 4 + 2, (h - 1 - y) * 4 + 2, c);
    const plain = (d, w, h) => Object.assign(new T.DataTexture(d, w, h, T.RGBAFormat, T.FloatType), {minFilter:T.LinearFilter, magFilter:T.LinearFilter, needsUpdate:true});
    const moon = await makeShatteredMoon(T, {data, loadTexture:async (name, options) => name.endsWith('dust.png') ? plain(dusty, w, h) : name.endsWith('pieces_color.jpg') ? plain(new Float32Array(16).fill(1), 2, 2) : picture(name, options)}), W = 480, H = 270, scale = 70, away = 12.3, scene = new T.Scene(), camera = new T.PerspectiveCamera(Math.atan(H / 2 / scale / away) * 360 / Math.PI, W / H, 1, 40);
    scene.add(moon.group); camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.position.set(0, 0, away); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); moon.uniforms.shield.value.set(0, 0, 0); const cpu = Object.assign(new Cpu({width:W, height:H}), {camera, scene, target:new T.RenderTarget(W, H, {type:T.HalfFloatType})}), by = name => moon.group.children.find(m => m.name === name), darkest = {bright:[], empty:[]};
    // (the star stands behind the moon: most of what we see of its pieces lies in their own shade)
    moon.uniforms.sunDir.value.set(-0.3, -0.35, -0.89).normalize(); moon.update(100, camera, H); scene.updateMatrixWorld(true); const all = new Float32Array(W * H * 4), own = new Float32Array(W * H * 4), depth = new Float32Array(W * H).fill(1), into = d => ({d, w:W, h:H, c:4, type:T.FloatType}); cpu.mesh(by('dust'), camera, into(all), {}); cpu.mesh(by('plates and boulders'), camera, into(own), {depth});
    for (let i = 0; i < W * H; i++) if (depth[i] < 1) { const dust = all[i * 4], it = own[i * 4]; if (dust > 0.25) darkest.bright.push(it / dust); else if (all[i * 4 + 3] < 1e-3) darkest.empty.push(it); }
    const low = (list) => list.sort((a, b) => a - b)[Math.floor(list.length * 0.02)]; assert.ok(darkest.bright.length > 500, `${darkest.bright.length} places before bright dust`); assert.ok(low(darkest.bright) > 0.12, `the darkest: ${low(darkest.bright).toFixed(3)} of the dust beside them`);
    if (darkest.empty.length > 50) assert.ok(low(darkest.empty) < 0.01, `${low(darkest.empty).toFixed(3)} in empty space`); moon.disposeTextures();
});

test('drawn by its own shaders, from the nearest place and from the farthest, the body has no hole, least of all where its two pictures meet', async () => {
    const file = pixelsOf(await readFile(new URL('../assets/moon/body_horizons.png', import.meta.url))), {wide:w, high:h} = file, marks = new Float32Array(w * h * 4).fill(1); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) marks[(y * w + x) * 4 + c] = file.at(x, h - 1 - y, c);          // (the lowest row comes first)
    const moon = await makeShatteredMoon(T, {data, loadTexture:async (name, options) => name.endsWith('body_horizons.png') ? Object.assign(new T.DataTexture(marks, w, h, T.RGBAFormat, T.FloatType), {minFilter:T.LinearFilter, magFilter:T.LinearFilter, needsUpdate:true}) : picture(name, options)}), body = moon.group.children.find(m => m.name === 'broken moon');
    const W = 420, H = 420, scale = 190, [near, end] = [1, 40]; let covers = 0;
    for (const away of [8.9, 11.5]) {
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(Math.atan(H / 2 / scale / away) * 360 / Math.PI, W / H, near, end); scene.add(moon.group); camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.position.set(0, 0, away); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); moon.uniforms.sunDir.value.set(0.6, -0.5, 0.6).normalize(); moon.update(0, camera, H); scene.updateMatrixWorld(true);
        const cpu = Object.assign(new Cpu({width:W, height:H}), {camera, scene, target:new T.RenderTarget(W, H, {type:T.HalfFloatType})}), depth = new Float32Array(W * H).fill(1); cpu.mesh(body, camera, {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:T.FloatType}, {depth});
        // what of the sky cannot be reached from the edge of the picture is a hole
        const open = new Uint8Array(W * H), way = [0]; open[0] = 1; while (way.length) { const i = way.pop(), x = i % W; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !open[j] && depth[j] === 1) { open[j] = 1; way.push(j); } }
        // (between two blocks at the far rim one may look out, that is no fault as long as it is rare; but the old surface and the line where it ends have no gap)
        let gaps = 0, windows = 0; for (let i = 0; i < W * H; i++) {
            if (depth[i] < 1) { covers++; continue; } if (open[i]) continue;
            const X = (i % W + 0.5 - W / 2) / scale, Y = (H / 2 - Math.floor(i / W) - 0.5) / scale, q = X * X + Y * Y, a = 1 + q / away ** 2, z = (q / away + Math.sqrt(Math.max(0, q * q / away ** 2 - a * (q - 1)))) / a, k = 1 - z / away, l = Math.hypot(X * k, Y * k), r = onRound(Math.atan2(l, z));          // (where this ray meets the ball)
            if (file.at(Math.floor((X * k / l * r * 0.5 + 0.5) * w / 2), 2 * h / 3 + Math.floor((Y * k / l * r * 0.5 + 0.5) * h / 3), 2) > 0.35) gaps++; else windows++;
        }
        assert.equal(gaps, 0, `${gaps} pixels of sky show through the old surface from ${away} radii away`); assert.ok(windows < 0.002 * covers, `${windows} pixels of sky show through the break`);
    }
    assert.ok(covers / 2 / scale ** 2 > 2.6 && covers / 2 / scale ** 2 < 3.1, `it covers ${(covers / 2 / scale ** 2).toFixed(2)} radii squared`); moon.disposeTextures();
});

test('it is light: few triangles, five draws, and its shaders read nothing before it is written', async () => {
    const w = await makeWorld('shieldworld'), moon = await make();
    assert.ok(moon.stats.triangles < 75000, `${moon.stats.triangles} triangles`); assert.ok(moon.stats.draws <= 5);
    w.scene.add(moon.group); moon.group.scale.setScalar(3500); moon.group.position.set(0, 24000, -12000); moon.update(12, w.camera, 1080);
    for (const mesh of moon.group.children) {
        const shader = shaderOf(w, mesh);
        assert.deepEqual(faults({[mesh.name]:shader}), []);
        // what a pixel costs is how often it looks into a picture
        const looks = shader.fragment.match(/textureSample\w*\s*\(/g)?.length ?? 0, most = {'broken moon':14, 'plates and boulders':10, rubble:10, grains:8, dust:6}[mesh.name]; assert.ok(looks <= most, `${mesh.name}: ${looks} looks`);
    }
    // the dust hangs behind every piece, at every time, or it would be drawn over some of them; and it is drawn once, not once for each of its sides
    const dust = moon.group.children.find(m => m.name === 'dust'); assert.ok(dust.material.depthTest && !dust.material.depthWrite && dust.material.forceSinglePass);
    for (const p of loose) for (let k = 0; k < orbits * 24; k++) { const [, , z, r] = placed(p, k / 24); if (z - r <= dust.position.z) assert.fail(`piece ${p.i} is at ${z} then`); }
    moon.disposeTextures(); w.sky.dispose();
});

test('it faces the viewer, stands upright, and knows from where its star shines', async () => {
    const moon = await make(), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 60000); camera.position.set(40, 2, -7); camera.updateMatrixWorld(true);
    moon.group.scale.setScalar(3500); moon.group.position.set(18000, 15000, -12000); moon.uniforms.sunDir.value.set(-0.3, -0.9, 0.2).normalize();
    moon.update(3, camera, 1080);
    const z = new T.Vector3(0, 0, 1).applyQuaternion(moon.group.quaternion), y = new T.Vector3(0, 1, 0).applyQuaternion(moon.group.quaternion), to = camera.position.clone().sub(moon.group.position).normalize();
    assert.ok(z.dot(to) > 0.9999); assert.ok(y.y > 0.3 && Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(moon.group.quaternion).y) < 1e-6, 'upright');
    const px = moon.uniforms.pixel.value; assert.ok(px > 0.004 && px < 0.03, `a pixel covers ${px} of its radius`);
});
