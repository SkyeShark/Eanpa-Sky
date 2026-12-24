// Snow on trees and bushes: pillows with body along the boughs, ridges on bare
// branches, a dusting on the leaves that see the sky.
//
//   const handle = dressPlant(T, plant, { snow });
//   handle.update();          // now and then: builds when the first snow lies, hides without snow
//   handle.shake(0.6);        // throws that share of it off
//   handle.stats, handle.dispose()
//
// Any plant will do: leaves are the meshes whose material cuts by alpha (or carries
// userData.snowSoft), instanced or merged; the rest is wood. A LOD gets snow for every level.
//
// How the pillows come about: the leaves are sampled as points. In every upright column the
// falling snow meets a bough, leaves most of its load there and the rest falls through to the
// next one. Places that lie side by side at about the same height grow together into sheets,
// which become thick in the middle and round off at their rims. The sheet stores where it
// rests and how thick it may become; the depth of the snow moves it up in the vertex stage.
const FULL = 0.25;                       // depth on open ground at which a pillow has its stored thickness
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const scatter = (x, y, z) => {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1103515245); n = Math.imul(n ^ (n >>> 16), 2246822519);
    return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
};
const lumps = (x, y, z) => {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = (v) => v * v * (3 - 2 * v);
    const u = s(x - i), v = s(y - j), w = s(z - k), mix = (a, b, t) => a + (b - a) * t;
    const at = (a, b, c) => scatter(i + a, j + b, k + c);
    return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
        mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
};

const materialOf = (mesh) => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);
const isSoft = (mesh) => {
    const m = materialOf(mesh);
    return mesh.userData.snowSoft === true || m?.userData?.snowSoft === true || m?.alphaTest > 0 || !!m?.alphaTestNode || !!m?.alphaMap;
};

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
function leafPoints(T, mesh, toPlant, wanted) {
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
    }
    return { points, middles };
}

/**
 * Where snow rests on a cloud of leaf points, as sheets.
 * cell: distance of the sheet's vertices; bough: how much height one bough takes; full: thickness of a good pillow.
 * Returns typed arrays (rest, normal, lie = [thickness, 0 at the rim .. 1, how open to the sky, chance]) and `openAt(x, y, z)`.
 */
export function layPillows(points, { cell = 0.09, bough = 0.24, full = 0.135, slope = 2.4, layers = 5 } = {}) {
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
    }
    // It slides off what is steep: full up to some 40 degrees, gone at 68.
    const holds = new Float32Array(count);
    for (let a = 0; a < count; a++) {
        const along = (p, q) => (p >= 0 && q >= 0 ? (y[p] - y[q]) / 2 : p >= 0 ? y[p] - y[a] : q >= 0 ? y[a] - y[q] : 0) / cell;
        holds[a] = 1 - smooth(0.8, 2.5, Math.hypot(along(R[a], L[a]), along(U[a], D[a])));
    }
    // Snow stays where enough needles carry it; it lies in lumps, with gaps between them.
    const px = new Float32Array(count), pz = new Float32Array(count), lump = new Float32Array(count), kept = new Uint8Array(count);
    for (let a = 0; a < count; a++) {
        const i = C[a] % nx, j = (C[a] / nx) | 0;
        px[a] = x0 + (i + 0.5 + (scatter(i, j, 3) - 0.5) * 0.5) * cell; pz[a] = z0 + (j + 0.5 + (scatter(i, j, 5) - 0.5) * 0.5) * cell;
        lump[a] = lumps(px[a] / 0.46, y[a] / 0.5, pz[a] / 0.46) * 0.62 + lumps(px[a] / 0.19 + 9, y[a] / 0.25, pz[a] / 0.19) * 0.38;
        kept[a] = Math.min(1.1, w[a] / usual) * 0.7 + (lump[a] - 0.5) * 1.1 + holds[a] * 0.35 > 0.6 && holds[a] > 0.06 && sky[a] > 0.13 ? 1 : 0;
    }
    const inner = new Float32Array(count).fill(9);
    for (let a = 0; a < count; a++) { if (!kept[a]) inner[a] = 0; else for (const to of sides) if (to[a] < 0 || !kept[to[a]]) { inner[a] = 0; break; } }
    for (let round = 0; round < 5; round++) for (let a = 0; a < count; a++) if (inner[a] > 0) for (const to of sides) inner[a] = Math.min(inner[a], inner[to[a]] + 1);
    let thick = new Float32Array(count); const rim = new Float32Array(count);
    for (let a = 0; a < count; a++) {
        if (!kept[a]) continue;
        const good = full * Math.pow(sky[a], 0.55) * (0.5 + 1.0 * lump[a]) * Math.min(1.1, 0.5 + 0.55 * w[a] / usual) * (0.4 + 0.6 * holds[a]);
        const t = Math.min(1, inner[a] * cell / Math.max(cell * 0.95, good * 0.8));
        rim[a] = t; thick[a] = good * Math.sqrt(1 - (1 - t) * (1 - t));
    }
    for (let round = 0; round < 1; round++) {
        const t2 = thick.slice();
        for (let a = 0; a < count; a++) if (inner[a] > 0) t2[a] = thick[a] * 0.5 + (thick[R[a]] + thick[L[a]] + thick[U[a]] + thick[D[a]]) * 0.125;
        thick = t2;
    }
    // Rims: smooth outlines instead of the grid's steps, hanging a little over the edge.
    for (let round = 0; round < 3; round++) for (let a = 0; a < count; a++) if (kept[a] && inner[a] === 0) {
        let sx = 0, sz = 0, k = 0;
        for (const to of sides) if (to[a] >= 0 && kept[to[a]] && inner[to[a]] === 0) { sx += px[to[a]]; sz += pz[to[a]]; k++; }
        if (k > 1) { px[a] += (sx / k - px[a]) * 0.5; pz[a] += (sz / k - pz[a]) * 0.5; }
    }
    const rest = y.slice();
    for (let a = 0; a < count; a++) if (kept[a] && inner[a] === 0) { let h = 0; for (const to of sides) if (to[a] >= 0) h = Math.max(h, thick[to[a]]); rest[a] = y[a] - 0.006 - h * 0.4;
        // and a little beyond it: the edge of a pillow is a full round, nearly upright
        let ox = 0, oz = 0; for (const to of sides) if (to[a] >= 0 && inner[to[a]] > 0) { ox += px[a] - px[to[a]]; oz += pz[a] - pz[to[a]]; }
        const l = Math.hypot(ox, oz); if (l > 0) { px[a] += ox / l * Math.min(cell * 0.3, h * 0.3); pz[a] += oz / l * Math.min(cell * 0.3, h * 0.3); }
    }

    const faces = [], triangle = (a, b, c) => { if (kept[a] && kept[b] && kept[c] && thick[a] + thick[b] + thick[c] > 0) faces.push(a, b, c); };
    for (let a = 0; a < count; a++) {
        const r = R[a], u = U[a], ru = r >= 0 ? U[r] : -1, ur = u >= 0 ? R[u] : -1;
        if (r >= 0 && u >= 0) {
            if (ru >= 0 && ru === ur) {
                if (Math.abs(y[a] + thick[a] - y[ru] - thick[ru]) <= Math.abs(y[r] + thick[r] - y[u] - thick[u])) { triangle(a, u, ru); triangle(a, ru, r); }
                else { triangle(a, u, r); triangle(u, ru, r); }
            } else triangle(a, u, r);
        } else if (r >= 0 && ru >= 0) triangle(a, ru, r);
        else if (u >= 0 && ur >= 0) triangle(a, u, ur);
    }
    // only the places that are used
    const id = new Int32Array(count).fill(-1); let used = 0;
    for (const a of faces) if (id[a] < 0) id[a] = used++;
    const out = { rest: new Float32Array(used * 3), normal: null, lie: new Float32Array(used * 4), index: (used > 65535 ? Uint32Array : Uint16Array).from(faces, (a) => id[a]) };
    for (let a = 0; a < count; a++) if (id[a] >= 0) {
        out.rest.set([px[a], rest[a], pz[a]], id[a] * 3);
        out.lie.set([thick[a], rim[a], sky[a], scatter(Math.floor(px[a] / 0.55 + lump[a]), Math.floor(y[a] / 0.4), Math.floor(pz[a] / 0.55 + lump[a]))], id[a] * 4);
    }
    out.way = new Float32Array(used * 3); for (let i = 0; i < used; i++) out.way[i * 3 + 1] = out.lie[i * 4];
    out.normal = normalsOf(out.rest, out.way, out.index);
    /** how much of the falling snow reaches this place among the leaves, 0..1 */
    out.openAt = (x, h, z) => {
        const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
        if (i < 0 || j < 0 || i >= nx || j >= nz) return 1;
        const c = j * nx + i; let best = 0;
        for (let k = first[c]; k < first[c + 1]; k++) if (h > y[k] - bough) best = Math.max(best, sky[k] * (1 - 0.75 * smooth(0.03, bough, y[k] - h)));
        return best;
    };
    return out;
}

/**
 * Snow on hanging sprays: a long lump on the upper side of every spray that sees the sky, so that a
 * drooping bough wears fingers of snow down to its tips. Same arrays as layPillows; `way` is where a vertex moves.
 */
function layFingers(T, mesh, toPlant, bed, { most = 900, full = 0.1 } = {}) {
    const g = mesh.geometry; g.computeBoundingBox();
    const box = g.boundingBox, middle = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
    const m = new T.Matrix4(), own = new T.Matrix4(), foot = new T.Vector3(), d = new T.Vector3(), n = new T.Vector3(), side = new T.Vector3(), p = new T.Vector3(), found = [];
    if (middle.length() < 0.2 * Math.max(size.x, size.y, size.z)) return null;                 // no foot, no direction
    for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, own); m.copy(toPlant).multiply(own);
        foot.setFromMatrixPosition(m); d.copy(middle).multiplyScalar(2).applyMatrix4(m).sub(foot);
        const long = d.length(); if (long < 0.2) continue;
        const tip = foot.clone().addScaledVector(d, 0.55), open = bed.openAt(tip.x, tip.y + 0.05, tip.z), lump = lumps(tip.x / 0.55, tip.y / 0.55, tip.z / 0.55);
        if (open < 0.13 || lump < 0.22) continue;
        found.push({ foot: foot.clone(), d: d.clone().divideScalar(long), long, wide: long * Math.min(size.x, size.y) / Math.max(size.x, size.y), open, lump, rank: open * 0.7 + lump * 0.8 + scatter(i, 7, 1) * 0.3 });
    }
    found.sort((a, b) => b.rank - a.rank); found.length = Math.min(found.length, most);
    const along = [0, 0.2, 0.5, 0.8, 1], broad = [0.5, 0.95, 1, 0.78, 0.3], tall = [0, 0.85, 1, 0.8, 0], across = [-1, -0.62, 0, 0.62, 1], round = [0, 0.8, 1, 0.8, 0];
    const rest = [], way = [], lie = [], index = [];
    for (const f of found) {
        n.set(f.foot.x + f.d.x * f.long, 0, f.foot.z + f.d.z * f.long).normalize().multiplyScalar(0.3); n.y = 1; n.addScaledVector(f.d, -n.dot(f.d)).normalize(); side.crossVectors(f.d, n);
        const base = rest.length / 3, chance = scatter(Math.floor(f.foot.x / 0.6), Math.floor(f.foot.y / 0.4), Math.floor(f.foot.z / 0.6)), H = full * (0.55 + 0.75 * f.lump) * Math.min(1, 0.35 + f.open), W = f.wide * (0.22 + 0.16 * f.lump), reach = 0.62 + 0.3 * scatter(base, 3, 9);
        along.forEach((t, a) => across.forEach((c, b) => {
            const bump = 0.62 + 0.76 * scatter(a + base, b, 11), half = W * broad[a] * (0.7 + 0.6 * scatter(a + base, c < 0 ? 1 : 2, 5));
            p.copy(f.foot).addScaledVector(f.d, (0.05 + reach * t) * f.long).addScaledVector(side, c * half).addScaledVector(n, f.wide * 0.13 - Math.abs(c) * half * 0.45);
            const h = H * tall[a] * round[b] * bump;
            rest.push(p.x, p.y, p.z); way.push(n.x * h, n.y * h, n.z * h); lie.push(h, h > 0 ? Math.min(1, tall[a] * round[b]) : 0, f.open, chance);
            if (a && b) { const q = base + a * 5 + b; index.push(q - 6, q - 5, q - 1, q - 5, q, q - 1); }
        }));
    }
    return { rest, way, lie, index };
}

/** Normals of sheets at full thickness */
function normalsOf(rest, way, index) {
    const N = new Float32Array(rest.length), at = (i) => [0, 1, 2].map((c) => rest[i * 3 + c] + way[i * 3 + c]);
    for (let f = 0; f < index.length; f += 3) {
        const [i, j, k] = [index[f], index[f + 1], index[f + 2]], a = at(i), b = at(j), c = at(k);
        const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], g = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const v = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
        for (const o of [i, j, k]) { N[o * 3] += v[0]; N[o * 3 + 1] += v[1]; N[o * 3 + 2] += v[2]; }
    }
    for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
    return N;
}

/** What the wood carries at its vertices for its movement (sway weights and the like), for the snow beside it. */
function takeAlong(T, wood, toPlant, rest) {
    const own = Object.entries(wood.geometry.attributes).filter(([name, a]) => !['position', 'normal', 'uv', 'uv1', 'uv2', 'tangent', 'color'].includes(name) && !a.isInstancedBufferAttribute);
    if (!own.length) return {};
    const p = wood.geometry.attributes.position, size = 0.5, cells = new Map(), v = new T.Vector3(), q = new Float32Array(p.count * 3);
    const key = (x, y, z) => (Math.floor(x / size) + 512) * 1048576 + (Math.floor(y / size) + 512) * 1024 + Math.floor(z / size) + 512;
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(toPlant).toArray(q, i * 3);
        const k = key(v.x, v.y, v.z); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(i);
    }
    const n = rest.length / 3, out = own.map(([name, a]) => [name, a, new Float32Array(n * a.itemSize)]);
    for (let i = 0; i < n; i++) {
        const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2]; let best = 0, d = Infinity;
        for (let reach = 1; reach < 4 && d === Infinity; reach++) for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (let c = -reach; c <= reach; c++)
            for (const k of cells.get(key(x + a * size, y + b * size, z + c * size)) ?? []) { const e = (q[k * 3] - x) ** 2 + (q[k * 3 + 1] - y) ** 2 + (q[k * 3 + 2] - z) ** 2; if (e < d) { d = e; best = k; } }
        for (const [, a, to] of out) for (let c = 0; c < a.itemSize; c++) to[i * a.itemSize + c] = a.getComponent(best, c);
    }
    return Object.fromEntries(out.map(([name, a, to]) => [name, new T.BufferAttribute(to, a.itemSize)]));
}

const nothing = { noRainOcclusion: true, noSupportCheck: true, noWet: true, noStrike: true, snowSoft: true, snowOnPlant: true };

export function dressPlant(T, object, { snow = {}, cell = null, pillows = true, ridges = true, dust = true } = {}) {
    const { float, vec3, vec4, mix, smoothstep, attribute, varying } = T;
    const shade = snow.shading ?? null, depth = snow.uniforms?.depth ?? T.uniform(typeof snow.depth === 'number' ? snow.depth : 0);
    const thrown = T.uniform(0), stats = { triangles: 0, meshes: 0, bytes: 0, milliseconds: 0, levels: [] }, made = [], undo = [];
    // Twice as much snow on the ground is not twice as much on a bough: it slides and drops.
    const laid = depth.div(FULL).max(0).pow(0.7).min(1.45);
    const white = (d) => shade?.colour({ depth: d }) ?? vec3(0.93, 0.935, 0.94);

    /** Both kinds of bodies: `lies` metres of snow at a pixel, `edge` 0 at the rim .. 1 */
    const snowMaterial = ({ lies, edge, open, position }) => {
        const material = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, metalness: 0, roughness: 0.92 });
        const at = varying(T.positionGeometry), xz = at.xz.add(at.y.mul(vec3(0.71, 0, 0.37).xz)), size = shade ? shade.pixel() : float(0.01);
        const small = shade ? shade.relief(xz.mul(1.6), size.mul(1.6), float(0.4), float(0)) : vec4(0);
        const crumbs = shade ? shade.noise(xz.div(0.045), float(21)).x : float(0.5);
        // The rim frays out between the needles instead of ending in a line.
        material.maskNode = lies.greaterThan(mix(float(0.004), float(0.016), crumbs));
        const up = T.normalWorldGeometry, soft = T.normalize(up.add(vec3(0, 0.18, 0)));
        const slope = small.xy.mul(1.5);
        material.normalNode = (shade ? shade.normal(slope, soft) : T.normalView).mul(T.faceDirection);
        // Less light below and at the rim, where it comes through snow or from under the bough.
        const low = smoothstep(0, 0.75, edge).mul(0.6).add(open.mul(0.4)).clamp();
        const under = T.select(T.frontFacing, float(1), float(0.5));
        material.colorNode = vec4(white(float(0.05)).mul(mix(vec3(0.66, 0.77, 0.90), vec3(1), low)).mul(under), 1);
        material.positionNode = position;
        shade?.light(material, { glints: false });
        return material;
    };
    const add = (parent, geometry, material, name) => {
        const mesh = new T.Mesh(geometry, material);
        mesh.name = name; mesh.castShadow = mesh.receiveShadow = true; Object.assign(mesh.userData, nothing);
        parent.add(mesh); made.push(mesh);
        const triangles = geometry.index.count / 3;
        stats.triangles += triangles; stats.meshes++;
        for (const a of Object.values(geometry.attributes)) if (!a.sharedWithPlant) stats.bytes += a.array.byteLength;
        stats.bytes += geometry.index.array.byteLength;
        return mesh;
    };

    /** Snow for one level of detail: `coarse` 1 near, more for farther ones */
    const dressLevel = (level, coarse) => {
        level.updateWorldMatrix(true, true);
        const home = level.matrixWorld.clone().invert(), leaves = [], wood = [];
        level.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position && !o.userData.snowOnPlant) (isSoft(o) ? leaves : wood).push(o); });
        const toPlant = (mesh) => home.clone().multiply(mesh.matrixWorld);
        const trunk = wood.reduce((a, b) => (!a || b.geometry.attributes.position.count > a.geometry.attributes.position.count ? b : a), null);
        const report = { name: level.userData.lodName ?? level.name, pillows: 0, ridges: 0 };
        let bed = null;
        if (leaves.length) {
            const box = new T.Box3(); for (const o of leaves) { o.isInstancedMesh ? o.computeBoundingBox() : o.geometry.computeBoundingBox(); box.union((o.boundingBox ?? o.geometry.boundingBox).clone().applyMatrix4(toPlant(o))); }
            const size = box.getSize(new T.Vector3()), area = Math.max(0.01, size.x * size.z);
            const step = (cell ?? Math.max(0.02, Math.min(0.13, Math.sqrt(area / 9000)))) * coarse;
            const parts = leaves.map((o) => leafPoints(T, o, toPlant(o), Math.min(420000, area / (step * step) * 14) / leaves.length));
            const all = new Float32Array(parts.reduce((s, p) => s + p.points.length, 0)); let o = 0;
            for (const p of parts) { all.set(p.points, o); o += p.points.length; }
            const tall = Math.min(0.24, Math.max(step * 1.6, size.y * 0.06));
            bed = layPillows(all, { cell: step, bough: tall, full: Math.min(0.135, tall * 0.62) });
            if (dust && bed) leaves.forEach((mesh, i) => powder(mesh, parts[i].middles, bed));
            if (pillows && bed?.index.length) {
                // sheet and fingers are one mesh
                for (const mesh of leaves) {
                    const more = mesh.isInstancedMesh ? layFingers(T, mesh, toPlant(mesh), bed, { most: Math.round(1250 / (coarse * coarse)) }) : null;
                    if (!more?.index.length) continue;
                    const first = bed.rest.length / 3, both = (a, b) => { const c = new Float32Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
                    const index = new Uint32Array(bed.index.length + more.index.length); index.set(bed.index); index.set(more.index.map((i) => i + first), bed.index.length);
                    for (const key of ['rest', 'way', 'lie']) bed[key] = both(bed[key], more[key]);
                    bed.index = index; report.fingers = more.index.length / 3;
                    bed.normal = normalsOf(bed.rest, bed.way, bed.index);
                }
                const g = new T.BufferGeometry();
                g.setAttribute('position', new T.BufferAttribute(bed.rest, 3)); g.setAttribute('normal', new T.BufferAttribute(bed.normal, 3));
                g.setAttribute('snowLie', new T.BufferAttribute(bed.lie, 4)); g.setAttribute('snowWay', new T.BufferAttribute(bed.way, 3)); g.setIndex(new T.BufferAttribute(bed.index, 1));
                const moved = trunk?.material.positionNode ? takeAlong(T, trunk, toPlant(trunk), bed.rest) : {};
                for (const [name, a] of Object.entries(moved)) g.setAttribute(name, a);
                g.computeBoundingSphere(); g.boundingSphere.radius += 0.5;
                const lie = attribute('snowLie', 'vec4'), stays = smoothstep(thrown.sub(0.02), thrown.add(0.02), lie.w), rise = lie.x.mul(laid).mul(stays).toVarying('snowRise');
                const place = Object.keys(moved).length ? trunk.material.positionNode : T.positionLocal;
                add(level, g, snowMaterial({ lies: rise, edge: varying(lie.y), open: varying(lie.z), position: place.add(attribute('snowWay', 'vec3').mul(laid).mul(stays)) }), 'snow pillows');
                report.pillows = bed.index.length / 3;
            }
        }
        if (ridges) for (const mesh of wood) {
            const g = mesh.geometry, p = g.attributes.position, normal = g.attributes.normal;
            if (!normal || mesh.isInstancedMesh || mesh.isSkinnedMesh) continue;
            const center = g.attributes.aStemCenter ?? null, index = g.index?.array ?? Uint32Array.from({ length: p.count }, (_, i) => i), faces = [];
            const thin = (i) => center && Math.hypot(p.getX(i) - center.getX(i), p.getY(i) - center.getY(i), p.getZ(i) - center.getZ(i)) < (leaves.length ? 0.012 : 0.0012) * coarse;
            for (let f = 0; f < index.length; f += 3) {
                const [a, b, c] = [index[f], index[f + 1], index[f + 2]];
                if (Math.max(normal.getY(a), normal.getY(b), normal.getY(c)) > 0.2 && !(thin(a) && thin(b) && thin(c))) faces.push(a, b, c);
            }
            if (!faces.length) continue;
            const shell = new T.BufferGeometry();
            for (const [name, a] of Object.entries(g.attributes)) if (!['uv', 'uv1', 'tangent'].includes(name)) { a.sharedWithPlant = true; shell.setAttribute(name, a); }
            shell.setIndex(new T.BufferAttribute((p.count > 65535 ? Uint32Array : Uint16Array).from(faces), 1));
            shell.boundingSphere = (g.boundingSphere ?? (g.computeBoundingSphere(), g.boundingSphere)).clone(); shell.boundingSphere.radius += 0.3;
            const at = T.positionGeometry, n = T.normalGeometry, radius = center ? at.sub(attribute('aStemCenter', 'vec3')).length() : float(0.03);
            const clump = shade ? shade.noise(at.xz.add(at.y.mul(0.6)).div(0.17), float(33)).x : float(0.6);
            const top = smoothstep(0.14, 0.58, n.y), tall = radius.mul(1.3).add(0.028).min(0.15).mul(laid).mul(clump.mul(0.6).add(0.7));
            const height = tall.mul(top).mul(smoothstep(thrown.sub(0.02), thrown.add(0.02), clump));
            // It stands square on the branch, also on a steep one, and a little wider than the branch.
            const away = T.normalize(n.add(vec3(0, 0.45, 0))).mul(height), base = mesh.material.positionNode ?? T.positionLocal;
            const body = add(mesh.parent, shell, snowMaterial({ lies: varying(height), edge: varying(top), open: float(1), position: base.add(away) }), 'snow ridges');
            body.position.copy(mesh.position); body.quaternion.copy(mesh.quaternion); body.scale.copy(mesh.scale);
            report.ridges += faces.length / 3;
        }
        stats.levels.push(report);
    };

    /** White on the leaves themselves: flecks where they see the sky, never a coat. */
    const powder = (mesh, middles, bed) => {
        const g = mesh.geometry, m = materialOf(mesh);
        if (!middles || !m || g.attributes.snowOpen) return;
        const open = new Float32Array(mesh.instanceMatrix.count);
        for (let i = 0; i < mesh.count; i++) open[i] = bed.openAt(middles[i * 3], middles[i * 3 + 1], middles[i * 3 + 2]);
        g.setAttribute('snowOpen', new T.InstancedBufferAttribute(open, 1)); stats.bytes += open.byteLength;
        undo.push(() => g.deleteAttribute('snowOpen'));
        if (m.userData.snowDusted) { m.userData.snowDusted.users++; undo.push(() => { if (--m.userData.snowDusted.users === 0) m.userData.snowDusted.restore(); }); return; }
        const before = m.colorNode, base = before ?? T.materialColor;
        const uv = T.uv(), grain = shade ? shade.noise(uv.mul(23), float(41)).x.mul(0.6).add(shade.noise(uv.mul(61), float(43)).x.mul(0.4)) : float(0.5);
        const share = attribute('snowOpen', 'float').mul(laid.min(1).mul(0.62)).mul(thrown.oneMinus());
        const flecks = smoothstep(grain.sub(0.1), grain.add(0.1), share);
        m.colorNode = mix(base.rgb ?? base, white(float(0.03)), flecks.mul(0.85));
        m.needsUpdate = true;
        m.userData.snowDusted = { users: 1, restore: () => { m.colorNode = before; m.needsUpdate = true; delete m.userData.snowDusted; } };
        undo.push(() => { if (--m.userData.snowDusted.users === 0) m.userData.snowDusted.restore(); });
    };

    let built = false;
    const build = () => {
        built = true;
        const began = performance.now();
        const levels = object.isLOD ? object.levels.map((l) => l.object).filter((l) => !l.userData.isBillboard && !l.userData.isImpostor) : [object];
        levels.forEach((level, i) => dressLevel(level, [1, 1.9, 3.2][Math.min(i, 2)]));
        stats.milliseconds = Math.round(performance.now() - began);
    };
    const handle = {
        stats, get meshes() { return made; },
        /** Builds at the first snow; without snow nothing is drawn. */
        update() {
            const lies = depth.value > 0.002;
            if (lies && !built) build();
            for (const mesh of made) mesh.visible = lies;
        },
        /** Throws off that share of what lies there (0..1); new snow fills it up again. */
        shake(strength = 1) { thrown.value = Math.max(thrown.value, Math.min(1.05, strength)); },
        settle(share) { thrown.value = Math.max(0, thrown.value - share); },
        dispose() {
            for (const mesh of made.splice(0)) { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.material.dispose(); }
            for (const back of undo.splice(0)) back();
        },
    };
    handle.update();
    return handle;
}
