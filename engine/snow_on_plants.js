// Snow on trees and bushes: pillows with body along the boughs, ridges on bare
// branches, a dusting on the leaves that see the sky.
//
//   const handle = dressPlant(T, plant, { snow });
//   handle.update();          // builds when snow lies, hides it without snow
//   handle.update(dt, camera) // every frame: the first flakes build it in slices, one plant at a time, the nearest first
//   handle.shake(0.6);        // throws that share of it off
//   handle.stats, handle.dispose()
//
//   const wood = dressPlant(T, oneOfThem, { snow, copies: 500, into: group });
//   wood.lay(0, matrices);     // a planting of many copies: the snow of level 0 lies on those that stand here now
//   dressPlant(T, stone, { snow, copies: 700, into: group, rock: true });      // the same for rocks: a cushion on the upper side of each
//
// Any plant will do: leaves are the meshes whose material cuts by alpha (or carries
// userData.snowSoft), instanced or merged; the rest is wood. A LOD gets snow for every level.
//
// How the snow on leaves comes about: they are sampled as points. In every upright column the
// falling snow meets a bough, leaves most of its load there and the rest falls through to the
// next one. Where enough of it stays the places become closed bodies, round above and below
// (snow_bodies.js), in lumps with gaps between them. A body stores where it rests and how
// thick it may become; the depth of the snow moves it up in the vertex stage.
// Long sprays carry cushions along their upper side instead, and every branch a loaf that rides on it.
// What is no plant works too: a fence, a railing, a bench. Every level top narrower than a hand's length
// carries a ridge about as high as it is wide. (The snow on the ground knows no such narrow things.)
//
// The wood of a dressed plant counts as crown for the snow on the ground (userData.snowSoft):
// a twig overhead shelters the ground a little, it is no floor of its own.
import { clumpsOf, HIDDEN, INWARD, loavesOf, lumps, lumpsOn, normalsOf, scatter } from './snow_bodies.js';

const FULL = 0.25;                       // depth on open ground at which a pillow has its stored thickness
const SHELL = 0.62;                      // how far up a face of plain wood has to look for snow to lie on it (some 50 degrees steep)
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const WOOD = 'wood';
const finish = (work) => { let r; do r = work.next(); while (!r.done); return r.value; };
const cuts = (m) => m?.userData?.snowSoft === true || m?.alphaTest > 0 || !!m?.alphaTestNode || !!m?.alphaMap;
// (of the materials of one mesh, bark and leaves together, the one of the leaves counts)
const materialOf = (mesh) => (Array.isArray(mesh.material) ? mesh.material.find(cuts) ?? mesh.material[0] : mesh.material);
const isSoft = (mesh) => mesh.userData.snowSoft !== WOOD && (mesh.userData.snowSoft === true || cuts(materialOf(mesh)));

/** How much of a leaf picture is there at (u, v); null when its pixels cannot be read. */
function pictureAlpha(material) {
    const map = material.alphaMap ?? material.map;
    if (!map) return null;
    let data = null, width = 0, height = 0;
    const small = (map.mipmaps ?? []).find((l) => l?.data && l.width <= 96);
    if (small) ({ data, width, height } = small);
    else if (map.image?.data) ({ data, width, height } = map.image);
    else if (map.image?.width && globalThis.document?.createElement) {
        try {
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
            const g = canvas.getContext('2d', { willReadFrequently: true });
            g.drawImage(map.image, 0, 0, 64, 64);
            data = g.getImageData(0, 0, 64, 64).data; width = height = 64;
        } catch { return null; }
    }
    if (!data || width * height < 16 || data.length < width * height * 4) return null;
    const channel = material.alphaMap ? 1 : 3, full = data instanceof Float32Array ? 1 : 255;
    return (u, v) => {
        const x = Math.min(width - 1, Math.floor((u - Math.floor(u)) * width)), y = Math.min(height - 1, Math.floor((v - Math.floor(v)) * height));
        return data[((map.flipY ? height - 1 - y : y) * width + x) * 4 + channel] / full;
    };
}

/** Points on the leaves of a mesh in the plant's own space, and for instances the middle of each. */
function* leafPoints(T, mesh, toPlant, wanted) {
    // A plant may know itself where snow rests on it: x y z after x y z in the mesh's space.
    const seats = typeof mesh.userData.snowSeats === 'function' ? mesh.userData.snowSeats() : mesh.userData.snowSeats;
    if (seats) {
        const points = new Float32Array(seats.length), v = new T.Vector3();
        for (let i = 0; i + 2 < seats.length; i += 3) v.fromArray(seats, i).applyMatrix4(toPlant).toArray(points, i);
        return { points, middles: null };
    }
    const g = mesh.geometry, p = g.attributes.position, uv = g.attributes.uv, index = g.index?.array ?? null;
    const triangles = (index ? index.length : p.count) / 3, instances = mesh.isInstancedMesh ? mesh.count : 1;
    const alpha = uv ? pictureAlpha(materialOf(mesh)) : null, each = Math.max(1, Math.min(48, Math.round(wanted / (instances * triangles) * (alpha ? 2.2 : 1))));
    const local = [];
    for (let t = 0; t < triangles; t++) {
        const [a, b, c] = [0, 1, 2].map((k) => (index ? index[t * 3 + k] : t * 3 + k));
        for (let k = 0; k < each; k++) {
            let r = (0.5 + (k + t * 7) * 0.7548776662) % 1, s = (0.5 + (k + t * 7) * 0.5698402910) % 1;
            if (r + s > 1) { r = 1 - r; s = 1 - s; }
            const q = 1 - r - s;
            if (alpha && alpha(uv.getX(a) * q + uv.getX(b) * r + uv.getX(c) * s, uv.getY(a) * q + uv.getY(b) * r + uv.getY(c) * s) < 0.35) continue;
            local.push(p.getX(a) * q + p.getX(b) * r + p.getX(c) * s, p.getY(a) * q + p.getY(b) * r + p.getY(c) * s, p.getZ(a) * q + p.getZ(b) * r + p.getZ(c) * s);
        }
    }
    const n = local.length / 3, points = new Float32Array(n * instances * 3), middles = mesh.isInstancedMesh ? new Float32Array(instances * 3) : null;
    const m = new T.Matrix4(), own = new T.Matrix4();
    for (let i = 0; i < instances; i++) {
        m.copy(toPlant); if (mesh.isInstancedMesh) { mesh.getMatrixAt(i, own); m.multiply(own); }
        const e = m.elements; let sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < n; k++) {
            const x = local[k * 3], y = local[k * 3 + 1], z = local[k * 3 + 2], o = (i * n + k) * 3;
            const X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13], Z = e[2] * x + e[6] * y + e[10] * z + e[14];
            points[o] = X; points[o + 1] = Y; points[o + 2] = Z; sx += X; sy += Y; sz += Z;
        }
        if (middles && n) middles.set([sx / n, sy / n, sz / n], i * 3);
        if (i % 400 === 399) yield;
    }
    return { points, middles };
}

/** Points all over the upper side of what is solid, `apart` metres from one another, in the plant's own space. */
function* upperSide(T, meshes, toPlant, apart) {
    const out = [], a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), n = new T.Vector3(), e = new T.Vector3(); let owed = 0;
    for (const mesh of meshes) {
        const p = mesh.geometry.attributes.position, index = mesh.geometry.index?.array, many = index ? index.length : p.count, m = toPlant(mesh), turned = m.determinant() < 0 ? -1 : 1;          // (mirrored, its faces run the other way round)
        for (let t = 0; t + 2 < many; t += 3) {
            [a, b, c].forEach((v, k) => v.fromBufferAttribute(p, index ? index[t + k] : t + k).applyMatrix4(m)); n.subVectors(b, a).cross(e.subVectors(c, a)); const l = n.length(); if (l < 1e-12 || n.y * turned / l < 0.5) continue;
            // (as many as its area holds; what is left over goes to the next face)
            owed += l / 2 / (apart * apart); for (let k = 0; owed >= 1; k++, owed--) { let r = (0.5 + (k + t) * 0.7548776662) % 1, s = (0.5 + (k + t) * 0.5698402910) % 1; if (r + s > 1) { r = 1 - r; s = 1 - s; } out.push(a.x + (b.x - a.x) * r + (c.x - a.x) * s, a.y + (b.y - a.y) * r + (c.y - a.y) * s, a.z + (b.z - a.z) * r + (c.z - a.z) * s); }
            if (t % 6000 === 5997) yield;
        }
    }
    return Float32Array.from(out);
}

/**
 * Where snow rests on a cloud of leaf points. cell: metres between two places it looks at; bough: how much height one bough takes.
 * tops: places on top of the leaves where it stays, in lumps with gaps between them (x y z after x y z, for loavesOf in snow_bodies.js; only if asked for);
 * openAt(x, y, z): how much of the falling snow comes there, 0..1.
 */
export function crownOf(points, options) { return finish(crown(points, options)); }
function* crown(points, { cell = 0.09, bough = 0.24, slope = 2.4, layers = 5, tops = true } = {}) {
    const n = points.length / 3, low = [Infinity, Infinity], high = [-Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let a = 0; a < 2; a++) { const v = points[i * 3 + a * 2]; if (v < low[a]) low[a] = v; if (v > high[a]) high[a] = v; }
    if (!n) return null;
    const x0 = low[0] - cell * 2, z0 = low[1] - cell * 2, nx = Math.ceil((high[0] - x0) / cell) + 3, nz = Math.ceil((high[1] - z0) / cell) + 3, columns = nx * nz;
    const columnOf = (x, z) => Math.floor((z - z0) / cell) * nx + Math.floor((x - x0) / cell);
    // points by column, heights in order
    const begin = new Int32Array(columns + 1), heights = new Float32Array(n);
    for (let i = 0; i < n; i++) begin[columnOf(points[i * 3], points[i * 3 + 2]) + 1]++;
    for (let c = 0; c < columns; c++) begin[c + 1] += begin[c];
    const next = begin.slice(0, columns);
    for (let i = 0; i < n; i++) heights[next[columnOf(points[i * 3], points[i * 3 + 2])]++] = points[i * 3 + 1];

    yield;
    let Y = [], W = [], C = [], first = new Int32Array(columns + 1);
    for (let c = 0; c < columns; c++) {
        first[c] = Y.length;
        const from = begin[c], column = heights.subarray(from, begin[c + 1]).sort();
        for (let i = column.length - 1, layer = 0; i >= 0 && layer < layers; layer++) {
            // One bough reaches down as long as its needles follow each other without a gap: hanging twigs are no new floor.
            const top = column[i]; let j = i, sum = 0, k = 0;
            while (j >= 0 && (j === i || column[j + 1] - column[j] < bough * 0.6)) { if (column[j] > top - bough * 0.25) { sum += column[j]; k++; } j--; }
            Y.push(sum / k); W.push(Math.min(9, i - j)); C.push(c); i = j;
        }
        if (c % 1500 === 1499) yield;
    }
    first[columns] = Y.length;
    const usual = W.reduce((a, b) => a + b, 0) / Math.max(1, W.length);
    const limit = slope * cell;
    // The place in a neighbouring column that belongs to the same bough: each must be the other's nearest.
    const nearest = (y, c) => { let best = -1, d = limit; for (let i = first[c]; i < first[c + 1]; i++) { const e = Math.abs(Y[i] - y); if (e < d) { d = e; best = i; } } return best; };
    const link = (step) => {
        const to = new Int32Array(Y.length).fill(-1), back = new Int32Array(Y.length).fill(-1);
        for (let a = 0; a < Y.length; a++) { const c = C[a] + step; if (c < 0 || c >= columns) continue; const b = nearest(Y[a], c); if (b >= 0 && nearest(Y[b], C[a]) === a) { to[a] = b; back[b] = a; } }
        return [to, back];
    };
    let R, L, U, D; const join = () => { [R, L] = link(1); [U, D] = link(nx); };
    join();
    // A single missing place between two that belong together is closed.
    const extra = [];
    for (let a = 0; a < Y.length; a++) for (const [to, step] of [[R, 1], [U, nx]]) {
        if (to[a] >= 0 || C[a] + step * 2 >= columns) continue;
        const keep = limit; let b = -1, d = keep * 1.4;
        for (let i = first[C[a] + step * 2]; i < first[C[a] + step * 2 + 1]; i++) { const e = Math.abs(Y[i] - Y[a]); if (e < d) { d = e; b = i; } }
        if (b >= 0) extra.push([C[a] + step, (Y[a] + Y[b]) / 2, Math.min(W[a], W[b]) * 0.8]);
    }
    if (extra.length) {
        const rows = Array.from(Y, (y, i) => [C[i], y, W[i]]);
        for (const e of extra) { let near = false; for (let i = first[e[0]]; i < first[e[0] + 1]; i++) if (Math.abs(Y[i] - e[1]) < bough * 0.6) near = true; if (!near) rows.push(e); }
        rows.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
        Y = []; W = []; C = []; first = new Int32Array(columns + 1);
        for (const [c, y, w] of rows) { if (Y.length && C[C.length - 1] === c && Y[Y.length - 1] - y < bough * 0.5) continue; first[c + 1]++; C.push(c); Y.push(y); W.push(w); }
        for (let c = 0; c < columns; c++) first[c + 1] += first[c];
        join();
    }
    const count = Y.length, open = new Float32Array(count);
    for (let c = 0; c < columns; c++) { let sky = 1; for (let i = first[c]; i < first[c + 1]; i++) { open[i] = sky; sky *= 1 - 0.66 * Math.min(1, W[i] / usual); } }
    yield;
    // Even out: a sheet does not follow every needle.
    let y = Float32Array.from(Y), w = Float32Array.from(W), sky = open;
    const sides = [R, L, U, D];
    for (let round = 0; round < 4; round++) {
        const y2 = new Float32Array(count), w2 = new Float32Array(count), o2 = new Float32Array(count);
        for (let a = 0; a < count; a++) {
            let sum = y[a] * 1.5, k = 1.5, load = w[a] * 2, o = sky[a] * 2, m = 2;
            for (const to of sides) { const b = to[a]; if (b >= 0) { sum += y[b]; k++; load += w[b]; o += sky[b]; m++; } }
            y2[a] = sum / k; w2[a] = load / 6; o2[a] = o / m;
        }
        // never below the needles that carry it, or they would show through
        for (let a = 0; a < count; a++) y[a] = Math.max(y2[a], Y[a] - bough * 0.12);
        if (round < 2) { w = w2; sky = o2; }
        yield;
    }
    /** how much of the falling snow reaches this place among the leaves, 0..1 */
    const openAt = (x, h, z) => {
        const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
        if (i < 0 || j < 0 || i >= nx || j >= nz) return 1;
        const c = j * nx + i; let best = 0;
        for (let k = first[c]; k < first[c + 1]; k++) if (h > y[k] - bough) best = Math.max(best, sky[k] * (1 - 0.75 * smooth(0.03, bough, y[k] - h)));
        return best;
    };
    if (!tops) return { openAt };
    // It slides off what is steep: full up to some 40 degrees, gone at 68.
    const holds = new Float32Array(count), lean = (a, p, q) => (p >= 0 && q >= 0 ? (y[p] - y[q]) / 2 : p >= 0 ? y[p] - y[a] : q >= 0 ? y[a] - y[q] : 0) / cell;
    for (let a = 0; a < count; a++) holds[a] = 1 - smooth(0.8, 2.5, Math.hypot(lean(a, R[a], L[a]), lean(a, U[a], D[a])));
    // Snow stays where enough needles carry it; it lies in lumps, with gaps between them.
    const list = [];
    for (let a = 0; a < count; a++) {
        const x = x0 + (C[a] % nx + 0.5) * cell, z = z0 + (((C[a] / nx) | 0) + 0.5) * cell;
        let lump = lumps(x / 0.46, y[a] / 0.5, z / 0.46) * 0.62 + lumps(x / 0.19 + 9, y[a] / 0.25, z / 0.19) * 0.38;
        // (Fine ones lie lumpy and lopsided, or a head of spikes would wear a bathing cap.)
        if (cell < 0.06) lump = Math.max(0, Math.min(1.15, 0.5 + (lump - 0.5) * 2.1 + (lumps(x / 0.10 + 4, y[a] / 0.11, z / 0.10) - 0.5) * 1.1));
        if (Math.min(1.1, w[a] / usual) * 0.7 + (lump - 0.5) * 1.1 + holds[a] * 0.35 <= 0.6 || holds[a] <= 0.06 || sky[a] <= 0.13) continue;
        // (four points in every such place, on its slope: whatever columns somebody else cuts, none stays empty)
        const dx = lean(a, R[a], L[a]) * cell / 4, dz = lean(a, U[a], D[a]) * cell / 4; for (const u of [-1, 1]) for (const v of [-1, 1]) list.push(x + u * cell / 4, y[a] + u * dx + v * dz, z + v * cell / 4);
        if (a % 4000 === 3999) yield;
    }
    return { tops: Float32Array.from(list), openAt };
}

/** Is this a mesh of long sprays, each with its foot at its own origin? */
const isSprays = (T, mesh) => {
    if (!mesh.isInstancedMesh) return false;
    const g = mesh.geometry; g.computeBoundingBox();
    const size = g.boundingBox.getSize(new T.Vector3()), most = Math.max(size.x, size.y, size.z), m = new T.Matrix4();
    if (!mesh.count || g.boundingBox.getCenter(new T.Vector3()).length() < 0.2 * most) return false;
    let long = 0; const some = Math.min(40, mesh.count);
    for (let i = 0; i < some; i++) { mesh.getMatrixAt(Math.floor(i * mesh.count / some), m); long += most * m.getMaxScaleOnAxis() / some; }
    return long > 0.2;
};

// A cushion across: rim, shoulder, top, shoulder, rim. It is `stations` such lines long and closed at both ends.
const ACROSS = [[-1, 0, 0], [-0.64, 0.78, 0.75], [0, 1, 1], [0.64, 0.78, 0.75], [1, 0, 0]];
const cushion = (stations) => {
    const f = [], tip = stations * 5, foot = tip + 1;                // (the foot comes last: takeAlong asks the wood beside it)
    for (let k = 0; k < 4; k++) {
        f.push(foot, k + 1, k, tip, tip - 5 + k, tip - 4 + k);
        for (let s = 0; s < stations - 1; s++) { const a = s * 5 + k; f.push(a, a + 1, a + 6, a, a + 6, a + 5); }
    }
    return f;
};

/**
 * Snow on sprays: on those that see the sky a cushion that runs from the bough towards the tip, round across,
 * wavy in breadth and height, closed and drooping at its end. Where sprays lie side by side their cushions melt
 * into one. Arrays: rest, way (where a vertex moves), normal, index, and lie = [thickness, 0 at the rim .. 1, how open to the sky, chance].
 */
function* layCushions(T, mesh, toPlant, bed, { most = 1500, stations = 4 } = {}) {
    const box = mesh.geometry.boundingBox, middle = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
    const m = new T.Matrix4(), own = new T.Matrix4(), foot = new T.Vector3(), d = new T.Vector3(), found = [];
    let tall = 0.1; for (let i = 0; i < mesh.count; i += 7) { mesh.getMatrixAt(i, own); tall = Math.max(tall, foot.setFromMatrixPosition(own).applyMatrix4(toPlant).y); }
    for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, own); m.copy(toPlant).multiply(own);
        foot.setFromMatrixPosition(m); d.copy(middle).multiplyScalar(2).applyMatrix4(m).sub(foot);
        const long = d.length(); if (long < 0.12) continue;
        d.divideScalar(long);
        const e = m.elements, wide = Math.max(Math.hypot(e[0], e[1], e[2]) * size.x, Math.hypot(e[8], e[9], e[10]) * size.z), r = (k) => scatter(i, k, 17);
        // Fresh snow clings to a hanging spray too, but only near its foot, where the bough holds it.
        const hold = 1 - 0.75 * smooth(0.66, 0.98, Math.abs(d.y)), from = 0.02 + 0.10 * r(1), to = from + (0.62 + 0.26 * r(2)) * (0.45 + 0.55 * hold);
        const at = foot.clone().addScaledVector(d, long * (from + to) / 2), open = bed.openAt(at.x, at.y + 0.05, at.z), lump = lumps(at.x / 0.5, at.y / 0.5, at.z / 0.5);
        if (open < 0.12 || lump < 0.14) continue;
        // Neighbours are alike in size: the big ones melt into bunches, small ones lie alone. The lower boughs carry most.
        const grown = 0.66 + 0.95 * smooth(0.3, 0.72, lumps(at.x / 0.8 + 7, at.y / 0.7, at.z / 0.8)) * (1.15 - 0.55 * at.y / tall);
        const l = long * (to - from), w = Math.min(l * 0.36, grown * Math.max(0.03, Math.min(0.105, wide * 0.175)) * (0.8 + 0.45 * r(3)));
        found.push({ foot: foot.clone().addScaledVector(d, long * from), at, d: d.clone(), l, w, open, seed: i, high: (0.066 + 0.062 * lump) * Math.min(1, 0.45 + open) * (0.45 + 0.55 * hold) * Math.min(1.3, w / 0.06), rank: Math.min(open, 0.7) * 0.7 + lump * 0.4 + r(4) * 0.5 + l * w * 7 + hold * 0.3 });
        if (i % 300 === 299) yield;
    }
    found.sort((a, b) => b.rank - a.rank); found.length = Math.min(found.length, most);
    const FACES = cushion(stations), each = stations * 5 + 2, count = found.length * each, rest = new Float32Array(count * 3), way = new Float32Array(count * 3), lie = new Float32Array(count * 4), index = new Uint32Array(found.length * FACES.length);
    const n = new T.Vector3(), side = new T.Vector3(), p = new T.Vector3(), rise = new T.Vector3(), core = new T.Vector3(), up = new T.Vector3(0, 1, 0);
    found.forEach((f, e) => {
        // the upper side of the spray; on one that hangs, its outer side
        n.set(f.at.x, 0, f.at.z).normalize().multiplyScalar(0.3); n.y = 1; n.addScaledVector(f.d, -n.dot(f.d)).normalize(); side.crossVectors(f.d, n);
        rise.copy(n).multiplyScalar(0.6).addScaledVector(up, 0.4).normalize();
        const base = e * each, chance = scatter(Math.floor(f.at.x / 0.6), Math.floor(f.at.y / 0.4), Math.floor(f.at.z / 0.6));
        for (let k = 0; k < each; k++) {
            const end = k >= stations * 5 ? k - stations * 5 : -1, s = Math.floor(k / 5), [z, top, edge] = end < 0 ? ACROSS[k % 5] : [0, 0.34, 0.4];
            const u = end === 0 ? 1 : end === 1 ? 0 : 0.10 + 0.80 * (s + 0.36 * (scatter(f.seed, s, 7) - 0.5)) / (stations - 1), r = scatter(f.seed, k, 6);
            // broad in the middle, round at the tip; each side has a line of its own
            const across = z * f.w * (0.80 + 0.28 * Math.sin(Math.PI * u)) * (z && Math.abs(z) === 1 ? 0.55 + 0.85 * r : 0.9 + 0.2 * r), along = u * f.l;
            const q = lumps((f.at.x + f.d.x * along) / 0.13 + 3, f.at.y / 0.13 + u * 4, (f.at.z + f.d.z * along) / 0.13), h = f.high * top * (0.62 + 0.76 * q) * (0.74 + 0.26 * Math.sin(Math.PI * u));
            // its sides bend down over the needles, and the end that points outward bends most
            const sinks = 0.012 - (edge ? 0 : f.high * 0.42) - z * z * f.w * 0.3 - u * u * f.l * 0.06;
            p.copy(f.foot).addScaledVector(f.d, along).addScaledVector(side, across).addScaledVector(n, sinks);
            // Light snow makes slim cushions: they grow in breadth as well as in height.
            const o = base + k, c = core.copy(f.foot).addScaledVector(f.d, f.l * (0.12 + 0.76 * u)).addScaledVector(side, across * 0.4).addScaledVector(n, 0.014);
            c.toArray(rest, o * 3); way.set([p.x + rise.x * h - c.x, p.y + rise.y * h - c.y, p.z + rise.z * h - c.z], o * 3); lie.set([h, edge, f.open, chance], o * 4);
        }
        for (let k = 0; k < FACES.length; k++) index[e * FACES.length + k] = base + FACES[k];
    });
    yield;
    return { rest, way, normal: normalsOf(rest, way, index), lie, index, each };
}

/** The level tops of a mesh that are narrower than `widest`, as strips: middle, direction, length and width (m), in the plant's space. */
function ledgesOf(T, mesh, toPlant, widest = 0.22) {
    const p = mesh.geometry.attributes.position, index = mesh.geometry.index?.array, count = (index ? index.length : p.count) / 3, found = [];
    if (mesh.isInstancedMesh || mesh.isSkinnedMesh) return found;
    const v = [0, 1, 2].map(() => new T.Vector3()), a = new T.Vector3(), b = new T.Vector3(), of = new Map(), parent = [], faces = [];
    const root = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let t = 0; t < count; t++) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, index ? index[t * 3 + k] : t * 3 + k).applyMatrix4(toPlant);
        const n = a.subVectors(v[1], v[0]).cross(b.subVectors(v[2], v[0])), area = n.length() / 2;
        if (area < 1e-7 || n.y / (area * 2) < 0.8) continue;
        // (corners that lie in one place belong together)
        const ids = v.map((q) => { const key = [q.x, q.y, q.z].map((x) => Math.round(x * 500)).join(); if (!of.has(key)) { of.set(key, parent.length); parent.push(parent.length); } return of.get(key); });
        parent[root(ids[1])] = root(ids[0]); parent[root(ids[2])] = root(ids[0]); faces.push([ids[0], area, v.map((q) => q.clone())]);
    }
    const tops = new Map();
    for (const [id, area, corners] of faces) { const r = root(id); if (!tops.has(r)) tops.set(r, { area: 0, at: [] }); const top = tops.get(r); top.area += area; top.at.push(...corners); }
    for (const { area, at } of tops.values()) {
        // along the longest line in it
        let long = 0; const way = new T.Vector3(); for (let i = 0; i < at.length; i += 3) for (let k = 0; k < 3; k++) { a.subVectors(at[i + (k + 1) % 3], at[i + k]); const flat = Math.hypot(a.x, a.z); if (flat > long) { long = flat; way.copy(a); } }
        // (a rectangle's longest line is its diagonal: turn it until the strip is narrowest)
        let best = null; const start = Math.atan2(way.z, way.x);
        for (let turn = -90; turn < 90; turn += 1.5) {
            const c = Math.cos(start + turn * Math.PI / 180), s = Math.sin(start + turn * Math.PI / 180); let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
            for (const q of at) { const u = q.x * c + q.z * s, w = q.z * c - q.x * s; if (u < u0) u0 = u; if (u > u1) u1 = u; if (w < w0) w0 = w; if (w > w1) w1 = w; }
            if (!best || w1 - w0 < best.wide - 1e-5) best = { c, s, u0, u1, w0, wide: w1 - w0 };
        }
        const { c, s, u0, u1, w0, wide } = best, length = u1 - u0;
        if (wide < 0.012 || wide > widest || area < 0.62 * length * wide || length < 0.02) continue;
        // how high its ends lie
        const high = (u) => { let y = 0, k = 0; for (const q of at) { const d = Math.exp(-(((q.x * c + q.z * s - u) / Math.max(length * 0.1, 0.01)) ** 2)); y += q.y * d; k += d; } return y / Math.max(k, 1e-9); }, y0 = high(u0), y1 = high(u1), w = w0 + wide / 2, u = (u0 + u1) / 2;
        found.push({ at: new T.Vector3(u * c - w * s, (y0 + y1) / 2, u * s + w * c), way: new T.Vector3(c * length, y1 - y0, s * length).normalize(), length: Math.hypot(length, y1 - y0), wide });
    }
    return found;
}
/** Ridges of snow on such strips, in one body. Same arrays as layCushions. */
function layLedges(T, ledges) {
    const rest = [], way = [], lie = [], index = [], side = new T.Vector3(), up = new T.Vector3(0, 1, 0), p = new T.Vector3();
    for (const [e, { at, way: d, length, wide }] of ledges.entries()) {
        const stations = Math.max(2, Math.min(48, Math.round(length / Math.max(wide * 0.9, 0.10)) + 1)), base = rest.length / 3; side.crossVectors(d, up).normalize();
        for (let k = 0; k < stations * 5 + 2; k++) {
            const end = k >= stations * 5 ? k - stations * 5 : -1, s = Math.floor(k / 5), [z, top, edge] = end < 0 ? ACROSS[k % 5] : [0, 0.12, 0.2], u = end === 0 ? 0.5 : end === 1 ? -0.5 : (s / (stations - 1) - 0.5) * Math.max(0, 1 - wide * 0.55 / length);
            p.copy(at).addScaledVector(d, u * (length + wide * 0.10)); const q = lumps(p.x / 0.17 + e, p.y / 0.3, p.z / 0.17), r = scatter(e, k, 23);
            // It hangs a little over both edges, here more, there less; now and then a piece has fallen off.
            const gone = smooth(0.13, 0.22, lumps(p.x / 0.31 + 7, e, p.z / 0.31)), h = Math.min(0.20, wide * 0.95) * top * (0.66 + 0.62 * q) * (0.25 + 0.75 * gone);
            p.addScaledVector(side, z * wide * 0.5 * (1.04 + 0.16 * r) * (0.75 + 0.25 * gone)); p.y += 0.002 - (edge ? 0 : Math.min(0.012, wide * 0.12));
            rest.push(p.x, p.y, p.z); way.push(0, h, 0); lie.push(h, edge, 1, scatter(Math.floor(p.x / 0.4), e, Math.floor(p.z / 0.4)));
        }
        for (const i of cushion(stations)) index.push(base + i);
    }
    const out = { rest: Float32Array.from(rest), way: Float32Array.from(way), lie: Float32Array.from(lie), index: Uint32Array.from(index), each: 1 };
    out.normal = normalsOf(out.rest, out.way, out.index);
    return out;
}

/**
 * Snow on wood whose vertices know the middle of their branch (aStemCenter): a loaf rides on every branch.
 * On a twig it is several times as thick as the twig and wider, the twig shows as a dark line below it;
 * a limb wears it on its back. Steep wood carries none. A knob sits on every free end.
 */
function* layLoaves(T, wood, { finest = 0, piece = 0.12, openAt = null, toPlant } = {}) {
    const g = wood.geometry, P = g.attributes.position, Q = g.attributes.normal, C = g.attributes.aStemCenter, index = g.index?.array, count = P.count;
    if (!index) return null;
    const own = ownOf(g);
    const ringOf = new Int32Array(count).fill(-1), rings = [];
    for (let i = 0; i < count; i++) {
        const x = C.getX(i), y = C.getY(i), z = C.getZ(i), dx = P.getX(i) - x, dy = P.getY(i) - y, dz = P.getZ(i) - z, r = Math.hypot(dx, dy, dz);
        if (r < 1e-5 || Math.abs(dx * Q.getX(i) + dy * Q.getY(i) + dz * Q.getZ(i)) < r * 0.5) continue;       // the lid on a cut end
        const last = rings[rings.length - 1];
        if (last && last.at[0] === x && last.at[1] === y && last.at[2] === z && last.first + last.many === i) { last.r = Math.max(last.r, r); last.many++; }
        else rings.push({ at: [x, y, z], r, first: i, many: 1, next: -1, before: -1 });
        ringOf[i] = rings.length - 1;
    }
    for (let f = 0; f < index.length; f += 3) for (let k = 0; k < 3; k++) {
        const a = ringOf[index[f + k]], b = ringOf[index[f + (k + 1) % 3]];
        if (a >= 0 && b === a + 1 && rings[a].many === rings[b].many) { rings[a].next = b; rings[b].before = a; }
    }
    yield;
    const rest = [], way = [], normal = [], lie = [], faces = [], extra = own.map(() => []), v = new T.Vector3(), mix = (a, b, t) => a + (b - a) * t;
    const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (const [i, ring] of rings.entries()) {
        if (i % 500 === 499) yield;
        if (ring.before >= 0 || ring.next < 0) continue;
        // Stations along the branch: its rings, and on twigs some between them, because snow lies there in lumps.
        const way0 = [{ a: ring, b: ring, f: 0 }];
        for (let a = ring; a.next >= 0; a = rings[a.next]) {
            const b = rings[a.next], n = a.r + b.r < 0.032 && a.r > finest ? Math.max(1, Math.min(8, Math.round(length(a.at, b.at) / piece))) : 1;
            for (let k = 1; k <= n; k++) way0.push({ a, b, f: k / n });
        }
        for (const e of way0) { e.at = [0, 1, 2].map((k) => mix(e.a.at[k], e.b.at[k], e.f)); e.r = mix(e.a.r, e.b.r, e.f); }
        let line = null;
        way0.forEach((e, o) => {
            const p = way0[Math.max(0, o - 1)].at, q = way0[Math.min(way0.length - 1, o + 1)].at, l = length(p, q) || 1, t = [0, 1, 2].map((k) => (q[k] - p[k]) / l), flat = Math.hypot(t[0], t[2]) || 1e-6;
            const up = [-t[1] * t[0] / flat, flat, -t[1] * t[2] / flat], side = [-t[2] / flat, 0, t[0] / flat], [x, y, z] = e.at, d = e.r * 2, last = o === way0.length - 1, end = last && d < 0.03;
            const bump = scatter(Math.round(x * 97), Math.round(y * 89), Math.round(z * 83)) * 0.6 + lumps(x / 0.2, y / 0.2, z / 0.2) * 0.4, gap = lumps(x / 0.16 + 40, y / 0.16, z / 0.16);
            const open = openAt ? openAt(...v.set(x, y, z).applyMatrix4(toPlant)) : 1;
            const hold = (1 - smooth(0.74, 0.865, Math.abs(t[1]))) * (e.r < finest ? 0 : 1) * (d < 0.04 && gap < 0.13 ? 0 : 1) * Math.min(1, 0.25 + open);
            // some three centimetres on any twig, several times its own thickness; on a limb a third of it
            const high = (0.034 * -Math.expm1(-d / 0.003) + 0.014 * smooth(0.008, 0.03, d) + 0.24 * Math.max(0, d - 0.03)) * mix(0.66 + 0.68 * bump, 0.8 + 0.4 * bump, smooth(0.03, 0.06, d)) * (end ? 1.35 : 1) * hold;
            const half = Math.max(e.r * 1.1, high * 0.47) * (end ? 1.2 : 1), limb = smooth(0.032, 0.055, d), b = Math.max(1e-4, high / 2), many = e.a.many, base = rest.length / 3, us = [];
            const thick = high > 0.002 ? 0.036 * Math.min(1, hold * 1.2) : 0, chance = scatter(Math.floor(x / 0.5), Math.floor(y / 0.4), Math.floor(z / 0.5));
            for (let j = 0; j < many; j++) {
                const A = e.a.first + j, B = e.b.first + j, at = [mix(P.getX(A), P.getX(B), e.f), mix(P.getY(A), P.getY(B), e.f), mix(P.getZ(A), P.getZ(B), e.f)], n = [mix(Q.getX(A), Q.getX(B), e.f), mix(Q.getY(A), Q.getY(B), e.f), mix(Q.getZ(A), Q.getZ(B), e.f)];
                const u = n[0] * up[0] + n[1] * up[1] + n[2] * up[2], c = n[0] * side[0] + n[2] * side[2], back = Math.sqrt(Math.max(0, Math.min(1, (u - 0.22) / 0.4))) * high; us.push(u);
                // On a twig: a round loaf whose foot sits on it. On a limb: its own back, raised, steep at the flanks.
                const m = [0, 1, 2].map((k) => side[k] * c * b * 1.2 * (1 - 0.1 * limb) / Math.max(1e-4, half) + up[k] * mix(u, Math.max(0.1, u), limb)), ml = Math.hypot(...m) || 1;
                for (let k = 0; k < 3; k++) {
                    rest.push(at[k]); normal.push(m[k] / ml);
                    way.push(mix(e.at[k] + side[k] * c * half + up[k] * (e.r * 0.35 + b + u * b), at[k] + (up[k] * 0.8 + n[k] * 0.2) * back, limb) - at[k]);
                }
                lie.push(thick, smooth(-0.7 + limb * 0.9, 0.35 + limb * 0.3, u), open, chance);
                own.forEach(([, a], w) => { for (let k = 0; k < a.itemSize; k++) extra[w].push(mix(a.getComponent(A, k), a.getComponent(B, k), e.f)); });
            }
            if (line && (line.high > 0.002 || high > 0.002)) for (let j = 0; j + 1 < many; j++) {
                const a = line.base + j, c = base + j, low = (i, w, f) => i[w] < -0.4 + f * 0.62;
                // what lies below the twig, or on the flanks of a limb, carries nothing
                if (!(low(line.us, j, line.limb) && low(line.us, j + 1, line.limb) && low(us, j, limb))) faces.push(a, c, a + 1);
                if (!(low(line.us, j + 1, line.limb) && low(us, j, limb) && low(us, j + 1, limb))) faces.push(a + 1, c, c + 1);
            }
            if (end && high > 0.004) {
                const tip = rest.length / 3;
                for (let k = 0; k < 3; k++) { rest.push(e.at[k]); normal.push(t[k]); way.push(t[k] * half * 0.95 + up[k] * (e.r * 0.35 + high * 0.52)); }
                lie.push(thick, 0.8, open, chance); extra.forEach((to) => { const w = to.length / tip; for (let k = 0; k < w; k++) to.push(to[base * w + k]); });
                for (let j = 0; j + 1 < many; j++) faces.push(base + j, tip, base + j + 1);
            }
            line = { base, us, limb, high };
        });
    }
    yield;
    // only the places that are used
    const id = new Int32Array(rest.length / 3).fill(-1); let used = 0;
    for (const i of faces) if (id[i] < 0) id[i] = used++;
    const pack = (from, size) => { const to = new Float32Array(used * size); id.forEach((o, i) => { if (o >= 0) for (let k = 0; k < size; k++) to[o * size + k] = from[i * size + k]; }); return to; };
    return { rest: pack(rest, 3), way: pack(way, 3), normal: pack(normal, 3), lie: pack(lie, 4), index: (used > 65535 ? Uint32Array : Uint16Array).from(faces, (i) => id[i]),
        extra: Object.fromEntries(own.map(([name, a], w) => [name, new T.BufferAttribute(pack(extra[w], a.itemSize), a.itemSize)])) };
}

/** Points all over the wood, three centimetres apart, and how far a place is from the nearest of them: `near(x, y, z)`, at most REACH. */
function* woodOf(T, wood, toPlant) {
    const REACH = 0.12, cells = new Map(), v = [0, 1, 2].map(() => new T.Vector3()), e = new T.Vector3(), g = new T.Vector3(), key = (x, y, z) => ((Math.floor(x / REACH) + 1024) * 2048 + Math.floor(y / REACH) + 1024) * 2048 + Math.floor(z / REACH) + 1024; let n = 0;
    for (const mesh of wood) {
        const p = mesh.geometry.attributes.position, index = mesh.geometry.index?.array, count = (index ? index.length : p.count) / 3, m = toPlant(mesh); if (mesh.isInstancedMesh || mesh.isSkinnedMesh) continue;
        for (let t = 0; t < count; t++) {
            for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, index ? index[t * 3 + k] : t * 3 + k).applyMatrix4(m);
            const area = e.subVectors(v[1], v[0]).cross(g.subVectors(v[2], v[0])).length() / 2, each = Math.max(1, Math.min(64, Math.round(area / 0.0009)));
            for (let k = 0; k < each; k++) {
                let r = (0.5 + (k + t) * 0.7548776662) % 1, s = (0.5 + (k + t) * 0.5698402910) % 1; if (r + s > 1) { r = 1 - r; s = 1 - s; }
                const q = 1 - r - s, x = v[0].x * q + v[1].x * r + v[2].x * s, y = v[0].y * q + v[1].y * r + v[2].y * s, z = v[0].z * q + v[1].z * r + v[2].z * s, c = key(x, y, z), list = cells.get(c); if (list) list.push(x, y, z); else cells.set(c, [x, y, z]);
            }
            if (++n % 3000 === 0) yield;
        }
    }
    return (x, y, z) => {
        let best = REACH * REACH;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const list = cells.get(key(x + a * REACH, y + b * REACH, z + c * REACH)); if (list) for (let i = 0; i < list.length; i += 3) { const d = (list[i] - x) ** 2 + (list[i + 1] - y) ** 2 + (list[i + 2] - z) ** 2; if (d < best) best = d; } }
        return Math.sqrt(best);
    };
}

/**
 * What is said leaf by leaf stands on a copy of the leaf card that is this mesh's own: one card is shared by trees with more leaves and with fewer. The copy is
 * kept for the next snow and goes with the mesh or the card. (Not before: with a geometry three throws the matrices of its instances away.) Returns the way back.
 */
const cards = new WeakMap();
const ownCard = (T, mesh) => {
    const g = mesh.geometry; let own = cards.get(mesh);
    if (own?.of !== g) {
        own = { of: g, card: new T.BufferGeometry().copy(g) }; cards.set(mesh, own); const { card } = own;
        const gone = () => { g.removeEventListener('dispose', gone); mesh.removeEventListener('dispose', gone); card.dispose(); }; g.addEventListener('dispose', gone); mesh.addEventListener('dispose', gone);
    }
    mesh.geometry = own.card; return () => { if (mesh.geometry === own.card) mesh.geometry = g; };
};
// (of leaves: how much was thrown off the plant they belong to. Several plants may wear one material)
const shaken = new WeakMap();
/** What wood carries at its vertices for the host's own shader. */
const ownOf = (g) => Object.entries(g.attributes).filter(([name, a]) => !['position', 'normal', 'tangent', 'snowOpen'].includes(name) && !a.isInstancedBufferAttribute);

/** What the wood carries at its vertices for its movement (sway weights and the like), for the snow beside it; `each` vertices move as one piece. */
function takeAlong(T, wood, toPlant, rest, each = 1, names = null) {
    const own = ownOf(wood.geometry).filter(([name]) => !names || names.includes(name)); if (!own.length) return {};
    const p = wood.geometry.attributes.position, size = names ? 0.12 : 0.5, cells = new Map(), v = new T.Vector3(), q = new Float32Array(p.count * 3);
    const key = (x, y, z) => (Math.floor(x / size) + 512) * 1048576 + (Math.floor(y / size) + 512) * 1024 + Math.floor(z / size) + 512;
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(toPlant).toArray(q, i * 3);
        const k = key(v.x, v.y, v.z); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(i);
    }
    const n = rest.length / 3, out = own.map(([name, a]) => [name, a, new Float32Array(n * a.itemSize)]);
    for (let i = 0; i < n; i++) {
        if (i % each) { for (const [, a, to] of out) to.copyWithin(i * a.itemSize, (i - 1) * a.itemSize, i * a.itemSize); continue; }
        const o = i + each - 1, x = rest[o * 3], y = rest[o * 3 + 1], z = rest[o * 3 + 2]; let best = 0, d = Infinity;
        for (let reach = 1; reach < 4 && d === Infinity; reach++) for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (let c = -reach; c <= reach; c++)
            for (const k of cells.get(key(x + a * size, y + b * size, z + c * size)) ?? []) { const e = (q[k * 3] - x) ** 2 + (q[k * 3 + 1] - y) ** 2 + (q[k * 3 + 2] - z) ** 2; if (e < d) { d = e; best = k; } }
        for (const [, a, to] of out) for (let c = 0; c < a.itemSize; c++) to[i * a.itemSize + c] = a.getComponent(best, c);
    }
    return Object.fromEntries(out.map(([name, a, to]) => [name, new T.BufferAttribute(to, a.itemSize)]));
}

const nothing = { noRainOcclusion: true, noSupportCheck: true, noWet: true, noStrike: true, snowSoft: true, snowOnPlant: true };

let bending = 0;      // (every way to bend has a skin of its own)
/** Plants whose snow is still being built; one of them at a time. */
const waiting = new Set();
const nextOne = () => { const now = performance.now(); let best = null; for (const w of waiting) if (now - w.seen > 1000) waiting.delete(w); else if (!best || w.far < best.far) best = w; return best; };

/**
 * copies: the plant stands many times over in instanced meshes of the host, and `object` is a model of it at the origin, a
 * group or a LOD, that nobody draws. Its snow is made once and lies on all of them: tell the handle with lay(level, matrices)
 * where they stand whenever that changes (a foot, a turn about the upright, one size). into: the group its meshes go to.
 * rock: it is no plant but a stone. A cushion lies on its upper side, as thick on a large copy as on a small one, and gives way to the snow on the
 * ground where that has thickness itself, around the viewer: for that a stone is ground.
 * bends: how wind moves a place on a copy, { reads: names of what the leaves carry at their corners for it, offset: (place, root, phase) => metres, as nodes }.
 * root: where the copy stands, phase: a number of its own (matrix.phase). Then its snow goes with it.
 * cell: metres between the corners of the snow on leaves, thick: how thick it can lie there (both follow the size of the crown, if nothing is said).
 */
export function dressPlant(T, object, { snow = {}, cell = null, pillows = true, ridges = true, dust = true, copies = 0, into = object, rock = false, thick = null, bends = null } = {}) {
    const { float, vec3, vec4, mix, smoothstep, attribute, varying } = T;
    const shade = snow.shading ?? null, depth = snow.uniforms?.depth ?? T.uniform(typeof snow.depth === 'number' ? snow.depth : 0);
    const thrown = T.uniform(0), stats = { triangles: 0, meshes: 0, bytes: 0, milliseconds: 0, levels: [] }, made = [], undo = [], marked = [];
    // Twice as much snow on the ground is not twice as much on a bough: it slides and drops.
    const laid = depth.div(FULL).max(0).pow(0.7).min(1.45);
    // (as bright as the snow on the ground: under a closed cover light goes to and fro between white land and cloud)
    const white = (d) => { const own = shade?.colour({ depth: d }) ?? vec3(0.93, 0.935, 0.94); return snow.echo ? own.mul(snow.echo) : own; };

    /** All kinds of bodies: `lies` metres of snow at a pixel, `edge` 0 at the rim .. 1. whole: a closed body, whose lower border frays out on the bark */
    const snowMaterial = ({ lies, edge, open, position, whole = false, shape = T.positionGeometry }) => {
        // (only the side turned away from the light throws the shadow: the lit one would throw it on itself, as a pattern of dots)
        const material = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, shadowSide: T.BackSide, metalness: 0, roughness: 0.92 });
        // Its relief is read off the full shape of the body, whatever has grown of it so far, and from three sides: off the place where it rests, or from
        // above alone, a steep flank shows folds like a cloth.
        const metres = T.uniform(1).onObjectUpdate(({ object }) => object.geometry.userData.metres ?? 1), at = varying(shape.mul(metres)), along = (x, z) => at.xz.add(at.y.mul(T.vec2(x, z))), xz = along(0.71, 0.37), faces = varying(T.normalGeometry);
        // Clumps and grains from the noise alone. shade.relief is one shader function for all materials and reads uniforms by
        // the numbers of the first material that was built with it: in a second one these are other values, or do not compile.
        const relief = () => T.Fn(() => {
            const size = shade.pixel().toVar(), three = faces.mul(faces).div(T.max(T.dot(faces, faces), 1e-4)).toVar(), slope = vec3(0).toVar();
            for (const [metres, high, seed] of [[0.062, 0.011, 51], [0.024, 0.0045, 52], [0.009, 0.0016, 53]]) {
                const from = (p) => shade.noise(p.div(metres), float(seed)).yz, top = from(at.xz).mul(three.y).toVar(), front = from(at.xy).mul(three.z).toVar(), side = from(at.zy).mul(three.x).toVar();
                slope.addAssign(vec3(top.x.add(front.x), front.y.add(side.y), top.y.add(side.x)).mul(high / metres).mul(shade.seen(metres, size)));
            }
            return slope;
        })();
        const crumbs = shade ? shade.noise(xz.div(0.045), float(21)).x.mul(0.6).add(shade.noise(along(-0.62, 0.74).div(0.014), float(23)).x.mul(0.4)) : float(0.5);
        // The rim frays out between the needles instead of ending in a line.
        const there = lies.greaterThan(mix(float(0.004), float(0.016), crumbs)), lobes = whole && shade ? shade.noise(xz.div(0.075), float(25)).x : null;
        const shown = lobes ? there.and(edge.greaterThan(lobes.mul(0.30).add(crumbs.mul(0.22)).add(HIDDEN))) : there;
        material.maskNode = rock && snow.near ? shown.and(snow.near(T.positionWorld.xz).lessThan(0.985)) : shown;
        // (little snow lies flatter than much, though it is narrower as well, and so does a cushion on a stone that stands there larger than its model: wider, and no thicker)
        const low1 = (whole ? laid.div(laid.min(1).mul(INWARD).add(1 - INWARD)) : laid).clamp(0.25, 1), flat = rock && copies ? low1.mul(varying(attribute('snowTurn', 'vec3').y)) : low1, up = whole ? T.normalize(T.normalWorldGeometry.mul(vec3(flat, 1, flat))) : T.normalWorldGeometry, soft = T.normalize(up.add(vec3(0, whole ? 0.08 : 0.18, 0)));
        material.normalNode = (shade ? shade.toView(soft.sub(relief())) : T.normalView).mul(T.faceDirection);
        // Below and at the rim light comes through snow or from under the bough: a little less of it, and bluer. Never grey: what one flake does
        // not send to the eye it sends to the next. (What stands around takes its light away in the scene's own ambient occlusion.)
        const low = smoothstep(0, 0.75, edge).mul(0.55).add(open.mul(0.45)).clamp();
        material.colorNode = vec4(white(0.05).mul(mix(vec3(0.84, 0.90, 0.97), vec3(1), low)), 1);
        material.positionNode = position;
        shade?.light(material, { glints: false });
        return material;
    };
    // Copies: for every level where they stand, and how each turns and sizes what rises from its rest (x z about the upright, y its size; of stones one divided by it).
    const sets = [], setOf = (level) => {
        const listed = (each) => new T.InstancedBufferAttribute(new Float32Array(copies * each), each).setUsage(T.DynamicDrawUsage);
        return sets[level] ??= { matrices: listed(16), turns: listed(3), roots: bends && listed(4), count: 0, meshes: [] };
    };
    let here = 0;
    const turned = (way) => { if (!copies) return way; const t = attribute('snowTurn', 'vec3'); return vec3(way.x.mul(t.x).add(way.z.mul(t.z)), rock ? way.y : way.y.mul(t.y), way.z.mul(t.x).sub(way.x.mul(t.z))); };
    const add = (parent, geometry, material, name, shadow = true) => {
        const set = copies ? setOf(here) : null, mesh = set ? new T.InstancedMesh(geometry, material, copies) : new T.Mesh(geometry, material);
        mesh.name = name; mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.visible = false; Object.assign(mesh.userData, nothing, { snowThrown: thrown });
        if (set) { mesh.instanceMatrix = set.matrices; geometry.setAttribute('snowTurn', set.turns); if (bends) geometry.setAttribute('snowRoot', set.roots); mesh.count = set.count; mesh.frustumCulled = false; set.meshes.push(mesh); }
        (set ? into : parent).add(mesh); made.push(mesh);
        const triangles = geometry.index.count / 3;
        stats.triangles += triangles; stats.meshes++;
        for (const a of Object.values(geometry.attributes)) stats.bytes += a.array.byteLength;
        stats.bytes += geometry.index.array.byteLength;
        return mesh;
    };

    /** to: from the foot of the plant, upright and in metres, to the space of what draws the body */
    const geometryOf = ({ rest, normal, lie, way, index }, extra, to = null) => {
        const unit = to?.getMaxScaleOnAxis() ?? 1;
        if (to?.elements.some((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) > 1e-6)) {
            const v = new T.Vector3(), turn = new T.Matrix3().setFromMatrix4(to), each = (list, work) => { for (let i = 0; i < list.length; i += 3) work(v.fromArray(list, i)).toArray(list, i); };
            each(rest, (q) => q.applyMatrix4(to)); each(way, (q) => q.applyMatrix3(turn)); each(normal, (q) => q.applyMatrix3(turn).normalize());
            if (to.determinant() < 0) for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];      // (a mirrored plant)
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.BufferAttribute(rest, 3)); g.setAttribute('normal', new T.BufferAttribute(normal, 3));
        g.setAttribute('snowLie', new T.BufferAttribute(lie, 4)); g.setAttribute('snowWay', new T.BufferAttribute(way, 3)); g.setIndex(new T.BufferAttribute(index, 1));
        for (const [name, a] of Object.entries(extra)) g.setAttribute(name, a);
        g.computeBoundingSphere(); g.boundingSphere.radius += 0.5 * unit; g.userData.metres = 1 / unit;
        return g;
    };
    /**
     * What a body wears whose vertices know where they rest and how they rise; it sways as `place` says. All plants of a snow wear the same one, and it is
     * there from the moment a plant is dressed: whoever hands out the light of the sky, cloud shadows and shaders before the picture runs finds it.
     */
    const skins = snow.skins ??= new Map(), worn = new Set(), kindOf = (what, place) => `${rock ? 'rock ' : ''}${copies ? 'copies ' : ''}${bends ? `bending ${bends.id ??= ++bending} ` : ''}${what}${place === T.positionLocal ? '' : place.id}`;
    const skinOf = (key, make) => {
        let skin = skins.get(key); if (!skin) skins.set(key, skin = { plants: 0, material: make(T.uniform(0).onObjectUpdate(({ object }) => object.userData.snowThrown?.value ?? 0)) });
        if (!worn.has(key)) { worn.add(key); skin.plants++; undo.push(() => { if (--skin.plants === 0) { skin.material.dispose(); skins.delete(key); } }); }
        return skin.material;
    };
    const bent = (at) => (!bends ? at : T.Fn(() => { const p = at.toVar(), root = attribute('snowRoot', 'vec4'); return p.add(bends.offset(p, root.xyz, root.w)); })());
    const bodyMaterial = (place, whole = false) => skinOf(kindOf(whole ? 'whole ' : '', place), (off) => {
        const lie = attribute('snowLie', 'vec4'), stays = smoothstep(off.sub(0.02), off.add(0.02), lie.w);
        return Object.assign(snowMaterial({ lies: lie.x.mul(laid).mul(stays).toVarying('snowRise'), edge: varying(lie.y), open: varying(lie.z), position: bent(place.add(turned(attribute('snowWay', 'vec3').mul(laid).mul(stays)))), whole, shape: rock ? place.add(turned(attribute('snowWay', 'vec3'))) : T.positionGeometry.add(attribute('snowWay', 'vec3')) }), { name: whole ? 'snow on boughs' : 'snow on leaves' });
    });
    /** Wood that does not know its branches wears its own upper side, raised. (Of a round bough that is the back; not a stem that widens toward the ground:
     *  that would wear a hood all around.) */
    const shellMaterial = (place) => skinOf(kindOf('shell ', place), (off) => {
        // (up: the plant's upright as the mesh has it, metres: how long one of the mesh's own units is)
        const up = T.uniform(new T.Vector3(0, 1, 0)).onObjectUpdate(({ object }, node) => node.value.copy(object.geometry.userData.up ?? object.up)), metres = T.uniform(1).onObjectUpdate(({ object }) => object.geometry.userData.metres ?? 1);
        const at = T.positionGeometry.mul(metres), n = T.normalGeometry, clump = shade ? shade.noise(at.xz.add(at.y.mul(0.6)).div(0.17), float(33)).x : float(0.6);
        const top = smoothstep(SHELL, 0.85, T.dot(n, up)), height = laid.mul(0.067).mul(clump.mul(0.6).add(0.7)).mul(top).mul(smoothstep(off.sub(0.02), off.add(0.02), clump));
        return Object.assign(snowMaterial({ lies: varying(height), edge: varying(top), open: float(1), position: place.add(turned(T.normalize(n.add(up.mul(0.45))).mul(height.div(metres)))) }), { name: 'snow on wood' });
    });
    // (Its corners are copies: three throws the buffers of all its attributes away with a geometry, and shared ones would be the wood's.)
    const shellOf = (g, faces) => {
        const place = new Int32Array(g.attributes.position.count).fill(-1), used = []; for (const i of faces) if (place[i] < 0) place[i] = used.push(i) - 1;
        const shell = new T.BufferGeometry(); for (const [name, a] of Object.entries(g.attributes)) if (name !== 'tangent') { const n = a.itemSize, own = new Float32Array(used.length * n); used.forEach((i, o) => { for (let k = 0; k < n; k++) own[o * n + k] = a.getComponent(i, k); }); shell.setAttribute(name, new T.BufferAttribute(own, n)); }
        shell.setIndex(new T.BufferAttribute((used.length > 65535 ? Uint32Array : Uint16Array).from(faces, (i) => place[i]), 1)); shell.boundingSphere = (g.boundingSphere ?? (g.computeBoundingSphere(), g.boundingSphere)).clone(); shell.boundingSphere.radius += 0.3; return shell;
    };
    /** A mesh of one tiny face that nobody sees, dressed like what is to come. */
    const early = [], foresee = (geometry, material) => { const mesh = add(object, geometry, material, 'snow to come'); made.pop(); stats.triangles--; stats.meshes--; if (copies) { setOf(here).meshes.pop(); mesh.count = 1; } early.push(mesh); };
    /** ... of a body: `extra` are the names and sizes of what it takes along from the wood. */
    const bodyToCome = (place, whole, extra = {}) => {
        const three = (each, v = 0) => new Float32Array(3 * each).fill(v);
        foresee(geometryOf({ rest: Float32Array.from([0, 0, 0, 1e-3, 0, 0, 0, 0, 1e-3]), normal: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]), lie: three(4, 1), way: three(3), index: new Uint16Array([0, 2, 1]) }, Object.fromEntries(Object.entries(extra).map(([name, each]) => [name, new T.BufferAttribute(three(each), each)]))), bodyMaterial(place, whole));
    };

    /**
     * What a plant says about where snow comes to rest on it, sorted: on its wood, or among its leaves, and there the lumps that lie on it. All levels
     * of detail say the same, as a rule: then it is worked out once, on the nearest, and the snow does not change as one walks up.
     */
    let said = null, wide = 0;
    /** metres between the corners of the cushion on a stone */
    const finest = () => { wide ||= new T.Box3().setFromObject(levels[0]).getSize(new T.Vector3()).length() / 1.6; return cell ?? Math.max(0.012, wide / 18); };
    function* placesOf(leaves, wood, toPlant) {
        if (rock && said) return said;          // (as the nearest level has them)
        const parts = rock ? [yield* upperSide(T, wood, toPlant, finest() * 0.6)] : []; for (const o of [...leaves, ...wood]) if (o.userData.snowSeats) parts.push((yield* leafPoints(T, o, toPlant(o), 0)).points);
        const points = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { points.set(p, o); o += p.length; }
        if (said?.points.length === points.length && said.points.every((v, i) => Math.abs(v - points[i]) < 1e-4)) return said;
        said = { points }; if (!points.length) return said;
        const covered = new Set(); for (let i = 0; i < points.length; i += 3) covered.add((Math.floor(points[i] / 0.1) + 4096) * 8192 + Math.floor(points[i + 2] / 0.1));
        const key = (x, y, z) => ((Math.floor(x / 0.06) + 1024) * 2048 + Math.floor(y / 0.06) + 1024) * 2048 + Math.floor(z / 0.06) + 1024, near = yield* woodOf(T, wood, toPlant), shade = yield* crown(points, { cell: 0.07, bough: 0.24, tops: false });
        const onWood = [], onLeaves = [], sides = new Map(), open = (x, y, z) => shade.openAt(x, y + 0.02, z), blades = new Set(), v = new T.Vector3();
        for (let i = 0; i < points.length; i += 3) {
            const [x, y, z] = [points[i], points[i + 1], points[i + 2]], k = key(x, y, z); let far = sides.get(k); if (far === undefined) sides.set(k, far = near(x, y, z));
            (far < 0.095 ? onWood : onLeaves).push(x, y, z); if (i % 6000 === 5997) yield;
        }
        if (onLeaves.length) for (const mesh of leaves) {
            const p = mesh.geometry.attributes.position, m = toPlant(mesh); if (mesh.isInstancedMesh || materialOf(mesh).side !== T.DoubleSide) continue;
            for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); blades.add(key(v.x, v.y, v.z)); if (i % 6000 === 5999) yield; }
        }
        // (a lump rests higher than what was named if there are blades on two sides of it)
        const held = (x, y, z) => { let n = 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (blades.has(key(x + a * 0.06, y, z + b * 0.06)) || blades.has(key(x + a * 0.06, y + 0.06, z + b * 0.06))) n++; return n > 1; };
        return Object.assign(said, { onWood, onLeaves, near, open, openAt: shade.openAt, step: Math.max(0.042, Math.min(0.13, Math.sqrt(covered.size * 0.01 / 5600))), lies: yield* lumpsOn(onLeaves, { open, held, wood: (x, y, z) => near(x, y, z) < 0.119 }) });
    }

    /** Puts a closed body that is being made on a level; it sways with the wood beside it. Returns its triangles. */
    function* wearing(level, make, { leaves, trunk }, toPlant, shadow) {
        const made2 = yield* make; if (!made2?.index.length) return 0;
        const body = { index: (made2.rest.length / 3 > 65535 ? Uint32Array : Uint16Array).from(made2.index) }; for (const k of ['rest', 'way', 'normal', 'lie']) body[k] = Float32Array.from(made2[k]); yield;
        const by = !copies && trunk?.material.positionNode ? trunk : level, moved = by !== level ? takeAlong(T, trunk, toPlant(trunk), body.rest) : bends ? takeAlong(T, leaves[0], toPlant(leaves[0]), body.rest, 1, bends.reads) : {};
        add(by, geometryOf(body, moved, spaceOf(by)), bodyMaterial(by !== level ? trunk.material.positionNode : T.positionLocal, true), 'snow bodies', shadow); yield;
        return body.index.length / 3;
    }

    const foot = new T.Matrix4(), spaceOf = (o) => o.matrixWorld.clone().invert().multiply(foot);
    /** Snow for one level of detail: `coarse` 1 near, more for farther ones */
    function* dressLevel(level, coarse) {
        level.updateWorldMatrix(true, true);
        // (All is worked out upright and in metres, from the foot of the plant. A file may bring it lying down or in centimetres, and the host set it up.)
        const m = level.matrixWorld.elements; foot.makeRotationY(Math.atan2(-m[2], m[0])).setPosition(m[12], m[13], m[14]);
        const home = foot.clone().invert(), { leaves, wood, trunk } = sorted(level);
        const toPlant = (mesh) => home.clone().multiply(mesh.matrixWorld);
        const report = { name: level.userData.lodName ?? level.name, pillows: 0, ridges: 0 };
        let bed = null;
        // A plant that names the places where snow comes to rest on it wears it there and nowhere else.
        const said = yield* placesOf(leaves, wood, toPlant);
        if (said.points.length && pillows) {
            const step = rock ? finest() : cell ?? said.step, { near, open } = said;
            const bodies = [loavesOf(said.onWood, { ...(rock ? { high: 0.2, dip: step, soft: step * 1.8, over: 0.15 } : {}), cell: step * (coarse > 1 ? 1.6 : 1), stride: coarse > 2 ? 2 : 1, wall: (x, y, z) => near(x, y, z) < 0.045, open }), clumpsOf(said.lies, coarse > 2 ? { cell: 0.082, least: 0.5 } : coarse > 1 ? { cell: 0.07, least: 0.2 } : {})];
            for (const make of bodies) report.pillows += yield* wearing(level, make, { leaves, trunk }, toPlant, coarse < 3 && !rock);
        }
        if (said.points.length) { if (dust) for (const mesh of leaves) yield* powder(mesh, null, said, toPlant(mesh)); } else if (leaves.length) {
            const box = new T.Box3(); for (const o of leaves) { o.isInstancedMesh ? o.computeBoundingBox() : o.geometry.computeBoundingBox(); box.union((o.boundingBox ?? o.geometry.boundingBox).clone().applyMatrix4(toPlant(o))); }
            const size = box.getSize(new T.Vector3()), area = Math.max(0.01, size.x * size.z);
            const step = (cell ?? Math.max(0.02, Math.min(0.13, Math.sqrt(area / 9000)))) * coarse, parts = [];
            for (const o of leaves) { parts.push(yield* leafPoints(T, o, toPlant(o), Math.min(420000, area / (step * step) * 14) / leaves.length)); yield; }
            const all = new Float32Array(parts.reduce((s, p) => s + p.points.length, 0)); let o = 0;
            for (const p of parts) { all.set(p.points, o); o += p.points.length; }
            const tall = Math.min(0.24, Math.max(step * 1.6, size.y * 0.06)), sprays = leaves.filter((mesh) => isSprays(T, mesh));
            bed = yield* crown(all, { cell: step, bough: tall, tops: pillows && !sprays.length });
            yield;
            // (a long spray carries its snow as a cushion: whitened as well, it would look like a white fern)
            if (dust && bed) for (const [i, mesh] of leaves.entries()) yield* powder(mesh, parts[i].middles, bed, toPlant(mesh));
            if (pillows && bed) {
                if (bed.tops?.length) report.pillows += yield* wearing(level, loavesOf(bed.tops, { cell: step * 1.2, high: thick ?? Math.min(0.135, tall * 0.62), soft: step * 1.3, open: (x, y, z) => bed.openAt(x, y + 0.02, z) }), { leaves, trunk }, toPlant, coarse < 3);
                const bodies = []; for (const mesh of sprays) { const more = yield* layCushions(T, mesh, toPlant(mesh), bed, { most: Math.round(1500 / (coarse * coarse) / sprays.length), stations: coarse > 1 ? 3 : 4 }); if (more.index.length) bodies.push(more); yield; }
                for (const body of bodies) {
                    // The needles below cast nearly the same shadow already.
                    const by = !copies && trunk?.material.positionNode ? trunk : level, moved = by !== level ? takeAlong(T, trunk, toPlant(trunk), body.rest, body.each) : {};
                    add(by, geometryOf(body, moved, spaceOf(by)), bodyMaterial(by !== level ? trunk.material.positionNode : T.positionLocal), 'snow pillows', false);
                    report.pillows += body.index.length / 3; yield;
                }
            }
        }
        // Something built, of a few plain parts: ridges on its narrow tops, all in one body. (Its wide ones belong to
        // the snow on the ground, and lifted off a box a face would leave the box open.)
        if (said.points.length) { /* (it has all its snow) */ } else if (ridges && isBuilt({ leaves, wood })) {
            const body = layLedges(T, wood.flatMap((mesh) => ledgesOf(T, mesh, toPlant(mesh))));
            if (body.index.length) { add(level, geometryOf(body, {}, spaceOf(level)), bodyMaterial(T.positionLocal), 'snow ridges'); report.ridges += body.index.length / 3; yield; }
        } else if (ridges) for (const mesh of wood) {
            if (mesh.userData.snowSeats) continue;      // (this plant names the places itself: nothing else lies on it)
            const g = mesh.geometry, p = g.attributes.position, normal = g.attributes.normal, least = (leaves.length ? 0.012 : 0.0012) * coarse;
            if (!normal || mesh.isInstancedMesh || mesh.isSkinnedMesh) continue;
            const beside = (body) => { body.position.copy(mesh.position); body.quaternion.copy(mesh.quaternion); body.scale.copy(mesh.scale); };
            if (g.attributes.aStemCenter && g.index) {
                const loaves = yield* layLoaves(T, mesh, { finest: least, piece: coarse > 1 ? 9 : 0.12, openAt: bed?.openAt, toPlant: toPlant(mesh) });
                if (!loaves?.index.length) continue;
                beside(add(mesh.parent, geometryOf(loaves, loaves.extra), bodyMaterial((!copies && mesh.material.positionNode) || T.positionLocal), 'snow ridges'));
                report.ridges += loaves.index.length / 3; yield;
                continue;
            }
            // Wood that does not know its branches: its own upper side, raised.
            const index = g.index?.array ?? Uint32Array.from({ length: p.count }, (_, i) => i), faces = [], inMesh = spaceOf(mesh), up = new T.Vector3(0, 1, 0).transformDirection(inMesh), rises = (i) => normal.getX(i) * up.x + normal.getY(i) * up.y + normal.getZ(i) * up.z;
            for (let f = 0; f < index.length; f += 3) if (Math.max(rises(index[f]), rises(index[f + 1]), rises(index[f + 2])) > SHELL) faces.push(index[f], index[f + 1], index[f + 2]);
            if (!faces.length) continue;
            const shell = shellOf(g, faces), unit = inMesh.getMaxScaleOnAxis(); shell.boundingSphere.radius += 0.3 * (unit - 1); Object.assign(shell.userData, { up, metres: 1 / unit });
            beside(add(mesh.parent, shell, shellMaterial((!copies && mesh.material.positionNode) || T.positionLocal), 'snow ridges'));
            report.ridges += faces.length / 3; yield;
        }
        stats.levels.push(report);
    }

    /**
     * White on the leaves themselves: flecks where they see the sky, most of them near the middle and the foot, never a coat. A material is shared, by the
     * levels of a plant, by plants, by copies of the host: so all of them get the numbers it asks for, and the shader that asks, when the plant is dressed.
     */
    const dustable = (mesh, most) => {
        const m = materialOf(mesh); if (!m) return; shaken.set(mesh, thrown); undo.push(() => shaken.delete(mesh)); if (mesh.isInstancedMesh && !copies) undo.push(ownCard(T, mesh));
        const g = mesh.geometry; if (!g.attributes.snowOpen) { g.setAttribute('snowOpen', Object.assign(mesh.isInstancedMesh ? new T.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count), 1) : new T.BufferAttribute(new Float32Array(g.attributes.position.count), 1), { users: 0 })); stats.bytes += g.attributes.snowOpen.array.byteLength; }
        const open = g.attributes.snowOpen; open.users++; undo.push(() => { if (--open.users === 0) g.deleteAttribute('snowOpen'); });
        const leave = () => { if (--m.userData.snowDusted.users === 0) m.userData.snowDusted.restore(); m.needsUpdate = true; };
        if (m.userData.snowDusted) { m.userData.snowDusted.users++; undo.push(leave); return; }
        const before = m.colorNode, base = vec4(before ?? T.materialColor), stays = T.uniform(1), bare = T.uniform(0).onObjectUpdate(({ object }) => (shaken.get(object) ?? thrown).value);
        // The picture of the leaf cuts it out: its alpha must get through.
        const alpha = before ? base.a : m.map ? T.texture(m.map).a : float(1);
        // (Leaves that are geometry share one picture among many: neither a leaf's middle nor its grain can be read off that.)
        const solid = !mesh.isInstancedMesh && mesh.userData.snowSoft === true;
        const flecks = T.Fn((builder) => {
            // (somebody else's mesh may wear this material and not be dressed: it lies open to the sky)
            const white = float(0).toVar(), n = T.normalWorldGeometry.toVar(), at = T.positionGeometry, pixel = float(shade?.pixel() ?? 0.01).toVar(), open = float(builder.hasGeometryAttribute('snowOpen') ? attribute('snowOpen', 'float') : 1).toVar();
            // (a blade that is geometry has an upper side and a lower one: snow rests on the upper, seen from below it stays green. Which side of a card one sees is told by how it lies)
            const upper = solid ? smoothstep(0.1, 0.7, n.y.mul(T.faceDirection)).mul(1.15).toVar() : shade ? shade.fromBelow().mul(-0.88).add(1).toVar() : float(1);
            T.If(laid.greaterThan(0.001), () => {
                const uv = solid ? at.xz.add(at.y.mul(T.vec2(0.71, 0.37))) : T.uv(), speck = (size, seed) => mix(float(0.5), shade.noise(uv.div(size), float(seed)).x, shade.seen(size, pixel));
                const grain = !shade ? float(0.5) : solid ? speck(0.034, 41).mul(0.6).add(speck(0.012, 43).mul(0.4)) : shade.noise(uv.mul(23), float(41)).x.mul(0.6).add(shade.noise(uv.mul(61), float(43)).x.mul(0.4));
                // (one number for the whole picture would draw its outline in white)
                const inside = solid ? float(1) : smoothstep(0.12, 0.42, uv.x.sub(0.5).abs()).mul(0.62).add(uv.y.clamp().mul(0.30)).oneMinus();
                const share = open.mul(laid.min(1).mul(most)).mul(inside).mul(bare.oneMinus()).mul(stays).mul(upper);
                white.assign(smoothstep(grain.sub(0.1), grain.add(0.1), share).mul(0.85));
            });
            return white;
        })();
        const mine = vec4(mix(base.rgb, white(0.03), flecks), alpha);
        m.colorNode = mine; m.needsUpdate = true;
        if (solid) m.userData.snowPaint = 0;
        // Somebody may have wrapped the leaf anew since then: then the snow on it is only switched off.
        m.userData.snowDusted = { users: 1, restore: () => { stays.value = 0; delete m.userData.snowPaint; if (m.colorNode === mine) { m.colorNode = before; m.needsUpdate = true; } delete m.userData.snowDusted; } };
        undo.push(leave);
    };
    function* powder(mesh, middles, bed, toPlant) {
        const g = mesh.geometry, to = g.attributes.snowOpen, v = new T.Vector3(), m = new T.Matrix4(), p = g.attributes.position, many = mesh.isInstancedMesh ? mesh.count : to?.count ?? 0;
        for (let i = 0; i < many; i++) {
            if (middles) v.fromArray(middles, i * 3); else (mesh.isInstancedMesh ? (mesh.getMatrixAt(i, m), v.setFromMatrixPosition(m)) : v.fromBufferAttribute(p, i)).applyMatrix4(toPlant);
            to.array[i] = bed.openAt(v.x, v.y, v.z); if (i % 6000 === 5999) yield;
        }
        if (many) to.needsUpdate = true;
    }

    /** The levels of the plant that carry snow: not its pictures for far away. */
    const levels = object.isLOD ? object.levels.map((l) => l.object).filter((l) => !l.userData.isBillboard && !l.userData.isImpostor) : [object];
    const sorted = (level) => { const leaves = [], wood = []; level.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position && !o.userData.snowOnPlant) (isSoft(o) ? leaves : wood).push(o); }); return { leaves, wood, trunk: wood.reduce((a, b) => (!a || b.geometry.attributes.position.count > a.geometry.attributes.position.count ? b : a), null) }; };
    const isBuilt = ({ leaves, wood }) => !leaves.length && wood.length > 0 && wood.every(({ geometry: g }) => !g.attributes.aStemCenter && (g.index?.count ?? g.attributes.position.count) / 3 <= 600);
    const isNamed = ({ leaves, wood }) => rock || [...leaves, ...wood].some((o) => o.userData.snowSeats), plainOf = (g) => Object.fromEntries(ownOf(g).map(([name, a]) => [name, a.itemSize]));
    /** Before anything is drawn: the leaves are made ready, and of every kind of body one stand-in is put up. */
    const prepare = () => {
        if (dust) for (const level of levels) { const all = sorted(level), named = isNamed(all); for (const mesh of all.leaves) dustable(mesh, isSprays(T, mesh) ? 0.30 : named ? 0.72 : 0.50); }
        if (!levels.length) return; const near = sorted(levels[0]), { leaves, wood, trunk } = near, sways = (!copies && trunk?.material.positionNode) || null;
        const extra = sways ? plainOf(trunk.geometry) : bends && leaves.length ? Object.fromEntries(bends.reads.map((name) => [name, leaves[0].geometry.attributes[name].itemSize])) : {}, named = isNamed(near), swaysOf = (mesh) => (!copies && mesh.material.positionNode) || T.positionLocal;
        if (pillows && (named || leaves.length)) bodyToCome(sways ?? T.positionLocal, named || !leaves.some((mesh) => isSprays(T, mesh)), extra);
        if (!ridges || named) return; if (isBuilt(near)) { bodyToCome(T.positionLocal, false); return; }
        const stem = wood.find((mesh) => mesh.geometry.attributes.aStemCenter), bare = wood.find((mesh) => !mesh.geometry.attributes.aStemCenter && mesh.geometry.attributes.normal && !mesh.isInstancedMesh && !mesh.isSkinnedMesh);
        if (stem) bodyToCome(swaysOf(stem), false, plainOf(stem.geometry)); if (bare) foresee(shellOf(bare.geometry, [0, 1, 2]), shellMaterial(swaysOf(bare)));
    };

    let built = false, work = null;
    const me = { far: 0, seen: 0 };
    function* build() {
        for (const [i, level] of levels.entries()) { here = i; yield* dressLevel(level, [1, 1.9, 3.2][Math.min(i, 2)]); }
    }
    /** Goes on building for that many milliseconds; true when done. */
    const goOn = (milliseconds) => {
        const began = performance.now(); let done = false;
        work ??= build();
        do done = work.next().done; while (!done && performance.now() - began < milliseconds);
        const spent = performance.now() - began; stats.milliseconds += Math.round(spent); stats.longest = Math.max(stats.longest ?? 0, Math.round(spent));
        if (done) { built = true; waiting.delete(me); }
        return done;
    };
    // For the snow on the ground the wood is crown, not floor.
    object.traverse((o) => { if (o.isMesh && !isSoft(o) && o.userData.snowSoft === undefined) { o.userData.snowSoft = WOOD; marked.push(o); } });
    const handle = {
        stats, get meshes() { return made; }, get built() { return built; },
        /** Stand-ins of the bodies to come, for compiling ahead. */
        get early() { return early; },
        /**
         * Without snow nothing is drawn. Called without arguments, or when snow lies all at once, everything is built
         * now; with the first flakes of a snowfall in slices of a few milliseconds, one plant at a time, the nearest first.
         */
        update(dt, camera) {
            const lies = depth.value > 0.002;
            if (lies && !built) {
                if (dt === undefined || (!work && depth.value > 0.02)) goOn(Infinity);
                else {
                    me.seen = performance.now(); waiting.add(me); work ??= build();
                    if (camera) { const e = camera.matrixWorld.elements, f = object.matrixWorld.elements; me.far = Math.hypot(e[12] - f[12], e[14] - f[14]); }
                    if (nextOne() === me) goOn(4);
                }
            }
            // (what lies on no copy now is not drawn at all: a draw of nothing costs as much as one of something)
            for (const mesh of made) mesh.visible = lies && built && (!copies || mesh.count > 0);
            // (Whoever gave the snow on the ground the light of the sky may not have met this one.)
            const ground = snow.surface?.material; if (ground?.envMap && lies) for (const key of worn) { const { material } = skins.get(key); if (!material.envMap) { material.envMap = ground.envMap; material.envMapIntensity = ground.envMapIntensity; material.needsUpdate = true; } }
        },
        /** Copies: where those that show this level stand now, as a list of matrices. */
        lay(level, matrices) {
            if (!copies) return;
            const set = setOf(level), count = set.count = Math.min(copies, matrices.length);
            for (let i = 0; i < count; i++) { const e = matrices[i].elements, size = rock ? Math.hypot(e[0], e[4], e[8]) || 1 : 1; matrices[i].toArray(set.matrices.array, i * 16); set.turns.setXYZ(i, e[0] / size, rock ? 1 / size : e[5], e[8] / size); set.roots?.setXYZW(i, e[12], e[13], e[14], matrices[i].phase ?? 0); }
            if (count) for (const a of [set.matrices, set.turns, set.roots]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, count * a.itemSize); a.needsUpdate = true; }
            for (const mesh of set.meshes) { mesh.count = count; mesh.visible = depth.value > 0.002 && built && count > 0; }
        },
        /** Throws off that share of what lies there (0..1); new snow fills it up again. */
        shake(strength = 1) { thrown.value = Math.max(thrown.value, Math.min(1.05, strength)); },
        settle(share) { thrown.value = Math.max(0, thrown.value - share); },
        dispose() {
            waiting.delete(me); built = true;
            for (const mesh of [...made.splice(0), ...early.splice(0)]) { mesh.removeFromParent(); mesh.geometry.dispose(); if (![...skins.values()].some((skin) => skin.material === mesh.material)) mesh.material.dispose(); }
            for (const back of undo.splice(0)) back();
            for (const mesh of marked.splice(0)) if (mesh.userData.snowSoft === WOOD) delete mesh.userData.snowSoft;
        },
    };
    prepare(); handle.update();
    return handle;
}
