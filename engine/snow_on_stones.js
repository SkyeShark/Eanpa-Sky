// Snow on a stone: one closed cap with a round rim, made from the stone's own shape. The snow on the ground is a net of cells over a picture from above, with strips
// along its edges and paint below: right for land, roofs and cars. On the flank of a boulder those three cut through each other, and one saw triangles, teeth and seams.
// A cap has a smooth border line that is found first, and a height that follows from how far inside of that line a place lies. The light is worked out in every pixel
// from that distance and from the smoothed stone below, never from the triangles: none of them can show, however coarse they are.
//
//   const handle = dressStone(T, stone, { snow });                                  // a mesh, a group or a LOD that stands in the scene
//   const handle = dressStone(T, model, { snow, copies: 700, into: group });       // a model that nobody draws; its copies stand in instanced meshes of the host
//   handle.lay(level, matrices);  handle.update(dt, camera);  handle.dispose();    // as dressPlant has it
//
// A stone in the scene that wears a cap is no ground for the sheet any more: its meshes get userData.snowCapped = true. Whoever draws copies marks his own meshes.
// Then no paint lies on them (snow_paint.js, `capped`): the cap comes with the first flakes, in crumbs that grow together.
//
// Copies lean with the land they lie on. One cap for all of a kind is right for those that are far away; each one that is shown at the finest level and close gets
// its own, measured as it really lies, a few milliseconds a frame, the nearest first.
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const scatter = (x, z) => { let n = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const lumps = (x, z) => { const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j); return (scatter(i, j) * (1 - u) + scatter(i + 1, j) * u) * (1 - v) + (scatter(i, j + 1) * (1 - u) + scatter(i + 1, j + 1) * u) * v; };

/** Up to this slope (rise on a run of one) snow holds on a stone; some 49 degrees. */
const STEEP = 1.15;
/** The rim in angles of its quarter round: at 0 it stands out farthest, below that it runs back to the stone and into it. */
const SKIRT = [-0.42, -0.86, -1.42];
/** The last of these rows ends inside the stone, so many metres behind the line. */
const ROOT = 0.07;
/** The line where the cap touches the stone lies so far inside of where its rim stands out farthest, in radii of the rim. */
const TUCK = 0.23;

/** A bell over `s` cells, along both axes. */
function* blurred(from, nx, nz, s) {
    const r = Math.max(1, Math.ceil(s * 2.5)), w = new Float32Array(r + 1), long = new Float32Array(Math.max(nx, nz) + 2 * r), mid = new Float32Array(from.length), to = new Float32Array(from.length); let sum = 0;
    for (let k = 0; k <= r; k++) { w[k] = Math.exp(-k * k / (2 * s * s)); sum += k ? 2 * w[k] : w[k]; } for (let k = 0; k <= r; k++) w[k] /= sum;
    // (one line at a time, its ends drawn out, so that the sum need not ask where it is)
    const along = (read, write, n, first, step) => { for (let i = 0; i < n; i++) long[i + r] = read[first + i * step]; for (let k = 0; k < r; k++) { long[k] = long[r]; long[n + r + k] = long[n + r - 1]; } for (let i = 0; i < n; i++) { const o = i + r; let v = w[0] * long[o]; for (let k = 1; k <= r; k++) v += w[k] * (long[o - k] + long[o + k]); write[first + i * step] = v; } };
    for (let j = 0; j < nz; j++) along(from, mid, nx, j * nx, 1); yield;
    for (let i = 0; i < nx; i++) along(mid, to, nz, i, nx); yield;
    return to;
}
/** The largest within `r` cells. */
function widest(from, nx, nz, r) {
    const mid = new Float32Array(from.length), to = new Float32Array(from.length);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let v = -Infinity; for (let k = Math.max(0, i - r); k <= Math.min(nx - 1, i + r); k++) v = Math.max(v, from[j * nx + k]); mid[j * nx + i] = v; }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let v = -Infinity; for (let k = Math.max(0, j - r); k <= Math.min(nz - 1, j + r); k++) v = Math.max(v, mid[k * nx + i]); to[j * nx + i] = v; }
    return to;
}

/**
 * What a stone looks like from above, on a lattice, and where snow holds on it. solids: [{ position, index, matrix }], all levels of detail of it; matrix: to
 * upright and metres. cell: between the corners of the lattice. Returns null for a stone on which nothing holds.
 */
export function* readStone(T, solids, cell) {
    const v = new T.Vector3(), box = new T.Box3(), placed = solids.map(({ position, index, matrix }) => { const at = new Float32Array(position.count * 3); for (let i = 0; i < position.count; i++) { v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(at, i * 3); box.expandByPoint(v); } return { at, index }; });
    const size = box.getSize(new T.Vector3()), wide = Math.max(size.x, size.z), EDGE = 6; if (!(wide > 0)) return null; cell = typeof cell === 'function' ? cell(wide) : cell;
    const nx = Math.ceil(size.x / cell) + 2 * EDGE, nz = Math.ceil(size.z / cell) + 2 * EDGE, x0 = (box.min.x + box.max.x) / 2 - (nx - 1) / 2 * cell, z0 = (box.min.z + box.max.z) / 2 - (nz - 1) / 2 * cell, n = nx * nz, high = new Float32Array(n).fill(-Infinity);
    for (const { at, index } of placed) {
        const count = index ? index.count : at.length / 3, of = (k) => (index ? index.getX(k) : k) * 3;
        for (let f = 0; f < count; f += 3) {
            const a = of(f), b = of(f + 1), c = of(f + 2), ax = (at[a] - x0) / cell, az = (at[a + 2] - z0) / cell, bx = (at[b] - x0) / cell, bz = (at[b + 2] - z0) / cell, cx = (at[c] - x0) / cell, cz = (at[c + 2] - z0) / cell, area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
            if (Math.abs(area) < 1e-9) continue;
            for (let j = Math.ceil(Math.min(az, bz, cz)), j1 = Math.floor(Math.max(az, bz, cz)); j <= j1; j++) for (let i = Math.ceil(Math.min(ax, bx, cx)), i1 = Math.floor(Math.max(ax, bx, cx)); i <= i1; i++) {
                const u = ((bx - i) * (cz - j) - (bz - j) * (cx - i)) / area, w = ((cx - i) * (az - j) - (cz - j) * (ax - i)) / area, t = 1 - u - w; if (u < -1e-6 || w < -1e-6 || t < -1e-6) continue;
                const y = u * at[a + 1] + w * at[b + 1] + t * at[c + 1], o = j * nx + i; if (y > high[o]) high[o] = y;
            }
            if (f % 1500 === 1497) yield;
        }
    }
    // Beyond its outline the stone goes on as it was there, for whoever averages; nothing holds there.
    const there = Uint8Array.from(high, (y) => (y > -Infinity ? 1 : 0)), ground = Float32Array.from(high);
    const beside = [1, -1, nx, -nx, nx + 1, nx - 1, 1 - nx, -1 - nx], inner = (o) => o % nx > 0 && o % nx < nx - 1 && o >= nx && o < n - nx; let next = []; yield;
    for (let o = 0; o < n; o++) if (!there[o] && inner(o)) for (const k of beside) if (there[o + k]) { next.push(o); break; }
    for (let ring = 0; ring < 2 * EDGE && next.length; ring++) {
        const values = next.map((o) => { let sum = 0, many = 0; for (const k of beside) if (ground[o + k] > -Infinity) { sum += ground[o + k]; many++; } return sum / many; }), after = new Set(); next.forEach((o, i) => { ground[o] = values[i]; });
        for (const o of next) for (const k of beside) if (ground[o + k] === -Infinity && inner(o + k)) after.add(o + k); next = [...after];
    }
    for (let o = 0; o < n; o++) if (ground[o] === -Infinity) ground[o] = box.min.y;
    yield;
    const per = wide / cell, slopes = (f) => { const x = new Float32Array(n), z = new Float32Array(n); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const o = j * nx + i, l = Math.max(0, i - 1), r = Math.min(nx - 1, i + 1), d = Math.max(0, j - 1), u = Math.min(nz - 1, j + 1); x[o] = (f[j * nx + r] - f[j * nx + l]) / ((r - l) * cell); z[o] = (f[u * nx + i] - f[d * nx + i]) / ((u - d) * cell); } return [x, z]; };
    // Where it holds: by the slope of the stone as a whole, not of its dents. What is narrow goes, what is a small gap closes, and the line between is smooth.
    const [sx, sz] = slopes(yield* blurred(ground, nx, nz, Math.max(1, per * 0.034))), slope = new Float32Array(n); for (let o = 0; o < n; o++) slope[o] = Math.hypot(sx[o], sz[o]);
    // (and it keeps off the brink: there a step of the lattice to the side is a hand's breadth down, and the line would run in teeth)
    const brink = widest(Float32Array.from(there, (t) => 1 - t), nx, nz, Math.max(1, Math.round(per * 0.012))); let holds = new Float32Array(n); for (let o = 0; o < n; o++) holds[o] = (1 - brink[o]) * Math.max(0, Math.min(1, (STEEP - slope[o]) / 0.5 + 0.5)); holds = yield* blurred(holds, nx, nz, Math.max(1, per * 0.036)); yield;
    const seen = new Uint8Array(n), all = holds.reduce((s, h) => s + (h > 0.5 ? 1 : 0), 0), stack = []; if (all < 12) return null;
    for (let o = 0; o < n; o++) if (!seen[o]) {
        const inside = holds[o] > 0.5, part = []; let border = false; stack.push(o); seen[o] = 1;
        while (stack.length) { const p = stack.pop(), i = p % nx, j = (p - i) / nx; part.push(p); if (!i || !j || i === nx - 1 || j === nz - 1) border = true; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = i + a, l = j + b, q = l * nx + k; if (k >= 0 && l >= 0 && k < nx && l < nz && !seen[q] && holds[q] > 0.5 === inside) { seen[q] = 1; stack.push(q); } } }
        if (inside ? part.length < Math.max(12, all * 0.02) : !border && part.length < all * 0.06) for (const p of part) holds[p] = inside ? Math.min(holds[p], 0.42) : Math.max(holds[p], 0.58);
    }
    yield;
    // How far inside of that line a place lies (outside: less than nothing), from the pieces of the line in the cells around, handed on from cell to cell.
    const lines = [], nearest = new Int32Array(n).fill(-1), away = new Float32Array(n).fill(Infinity), cross = (o, p) => (holds[o] - 0.5) / (holds[o] - holds[p]);
    const test = (o, l) => { if (l < 0) return; const i = o % nx, j = (o - i) / nx, [ax, az, bx, bz] = lines[l], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((i - ax) * ex + (j - az) * ez) / (ex * ex + ez * ez || 1))), d = Math.hypot(i - ax - ex * t, j - az - ez * t); if (d < away[o]) { away[o] = d; nearest[o] = l; } };
    for (let j = 0; j + 1 < nz; j++) for (let i = 0; i + 1 < nx; i++) {
        const o = j * nx + i, c = [o, o + nx, o + nx + 1, o + 1], at = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]], cuts = [];
        for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4]; if (holds[p] > 0.5 !== holds[q] > 0.5) { const t = cross(p, q), [x1, y1] = at[k], [x2, y2] = at[(k + 1) % 4]; cuts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]); } }
        for (let k = 0; k + 1 < cuts.length; k += 2) { lines.push([...cuts[k], ...cuts[k + 1]]); for (const p of c) test(p, lines.length - 1); }
    }
    for (let round = 0; round < 2; round++) for (const way of [1, -1]) for (let s = 0; s < n; s++) { const o = way > 0 ? s : n - 1 - s, i = o % nx, j = (o - i) / nx; for (const [a, b] of [[-1, 0], [0, -1], [-1, -1], [1, -1]]) { const k = i + a * way, l = j + b * way; if (k >= 0 && l >= 0 && k < nx && l < nz) test(o, nearest[l * nx + k]); } if (s % 4000 === 3999) yield; }
    yield;
    const exact = new Float32Array(n); for (let o = 0; o < n; o++) exact[o] = (holds[o] > 0.5 ? 1 : -1) * away[o] * cell;
    // (along the middle of a narrow cap both sides meet in a crease: rounded there, exact at the line)
    const rounded = yield* blurred(exact, nx, nz, Math.max(1, per * 0.018)), inside = new Float32Array(n); for (let o = 0; o < n; o++) inside[o] = exact[o] + (rounded[o] - exact[o]) * smooth(0, wide * 0.05, exact[o]);
    // What the snow lies on: the stone without its dents, lifted until nothing of it looks out; toward the line it follows the stone closer.
    const top = widest(ground, nx, nz, 1), lifted = function* (s, r) { const soft = yield* blurred(ground, nx, nz, s), over = new Float32Array(n); for (let o = 0; o < n; o++) over[o] = there[o] ? Math.max(0, top[o] - soft[o]) : 0; yield; const lift = yield* blurred(widest(over, nx, nz, r), nx, nz, 1.6); for (let o = 0; o < n; o++) soft[o] += lift[o]; yield; return soft; };
    const far = yield* lifted(Math.max(1.2, per * 0.026), 2), close = yield* lifted(Math.max(1, per * 0.011), 1), bed = new Float32Array(n); for (let o = 0; o < n; o++) bed[o] = close[o] + (far[o] - close[o]) * smooth(0, wide * 0.055, exact[o]);
    yield;
    // On a slope lies less than on the level, and nowhere exactly as much as beside it.
    let full = new Float32Array(n); for (let o = 0; o < n; o++) full[o] = 1 - 0.5 * smooth(0.35, 1.1, slope[o]); full = yield* blurred(full, nx, nz, Math.max(1, per * 0.03));
    for (let o = 0; o < n; o++) { const i = o % nx, j = (o - i) / nx, x = (i * cell) / wide, z = (j * cell) / wide; full[o] *= 1 + (lumps(x * 5.3, z * 5.3) - 0.5) * 0.18 + (lumps(x * 13.7 + 9, z * 13.7) - 0.5) * 0.08; }
    const [bx, bz] = slopes(bed), [dx, dz] = slopes(inside), [hx, hz] = slopes(holds);
    return { nx, nz, x0, z0, cell, wide, holds, inside, bed, full, bx, bz, dx, dz, hx, hz, ground, there, slope };
}

/**
 * The cap as a mesh, `stride` cells of the lattice to one of its own. place: x y z. shape: metres inside of the line, how full it lies there, the angle of the rim for the
 * rows below it (0: that follows from the distance), metres from the bed down to the stone itself. slope: how the bed rises by x and z, and the way inward by x and z.
 */
export function capOf(stone, stride = 1) {
    const { nx, nz, x0, z0, cell, holds, inside, bed, full, bx, bz, dx, dz, hx, hz, ground } = stone, place = [], shape = [], slope = [], index = [], corners = new Map(), below = new Map(), rim = [];
    const put = (x, y, z, d, f, row, gap, sx, sz, ix, iz) => { place.push(x, y, z); shape.push(d, f, row, gap); slope.push(sx, sz, ix, iz); return place.length / 3 - 1; };
    const node = (o) => { let c = corners.get(o); if (c === undefined) { const i = o % nx, j = (o - i) / nx, l = Math.max(1, Math.hypot(dx[o], dz[o])); corners.set(o, c = put(x0 + i * cell, bed[o], z0 + j * cell, Math.max(inside[o], 0), full[o], 0, 0, bx[o], bz[o], dx[o] / l, dz[o] / l)); } return c; };
    const between = (o, p) => {
        const key = -1 - (Math.min(o, p) * 4 + (Math.abs(o - p) === stride ? 0 : 1)); let c = corners.get(key); if (c !== undefined) return c;
        const t = Math.max(0.06, Math.min(0.94, (holds[o] - 0.5) / (holds[o] - holds[p]))), mix = (f) => f[o] + (f[p] - f[o]) * t, i = o % nx, j = (o - i) / nx, k = p % nx, m = (p - k) / nx, gx = mix(hx), gz = mix(hz), l = Math.hypot(gx, gz) || 1;
        corners.set(key, c = put(x0 + (i + (k - i) * t) * cell, mix(bed), z0 + (j + (m - j) * t) * cell, 0, mix(full), 0, Math.max(0, mix(bed) - mix(ground)), mix(bx), mix(bz), gx / l, gz / l)); return c;
    };
    for (let j = 0; j + stride < nz; j += stride) for (let i = 0; i + stride < nx; i += stride) {
        const o = j * nx + i, c = [o, o + stride * nx, o + stride * nx + stride, o + stride], ring = [], cut = [];
        for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4], a = holds[p] > 0.5; if (a) { ring.push(node(p)); cut.push(false); } if (a !== holds[q] > 0.5) { ring.push(between(p, q)); cut.push(true); } }
        for (let k = 1; k + 1 < ring.length; k++) index.push(ring[0], ring[k], ring[k + 1]);
        for (let k = 0; k < ring.length; k++) { const l = (k + 1) % ring.length; if (cut[k] && cut[l] && ring.length > 2) rim.push(ring[k], ring[l]); }
    }
    const row = (c, r) => { if (!r) return c; const key = c * 4 + r; let q = below.get(key); if (q === undefined) below.set(key, q = put(...place.slice(c * 3, c * 3 + 3), 0, shape[c * 4 + 1], SKIRT[r - 1], shape[c * 4 + 3], ...slope.slice(c * 4, c * 4 + 4))); return q; };
    for (let k = 0; k < rim.length; k += 2) for (let r = 0; r < SKIRT.length; r++) { const a = row(rim[k], r), b = row(rim[k + 1], r), c = row(rim[k], r + 1), d = row(rim[k + 1], r + 1); index.push(b, a, c, b, c, d); }
    return { place, shape, slope, index };
}

/** Who has something to measure: one of them at a time, the nearest first, or ten kinds of stones would each take their milliseconds from the same frame. */
const waiting = new Set();
const nextOne = () => { const now = performance.now(); let best = null; for (const w of waiting) if (now - w.seen > 1000) waiting.delete(w); else if (!best || w.far < best.far) best = w; return best; };

const nothing = { noRainOcclusion: true, noSupportCheck: true, noWet: true, noStrike: true, snowSoft: true, snowOnPlant: true };

/** What all caps of a snow wear. */
function capMaterial(T, snow, depth) {
    const { float, vec2, vec3, vec4, attribute, varying, mix, min, sin, cos, exp, select, smoothstep, normalize } = T, shade = snow.shading ?? null;
    const material = new T.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.92, side: T.DoubleSide }); material.name = 'snow on stones';          // (where the rim bends sharply a tiny face may lie the wrong way round: it is lit like the rest, and no slit)
    const shape = attribute('snowShape', 'vec4'), lies = attribute('snowSlope', 'vec4'), x = attribute('snowStandX', 'vec4'), z = attribute('snowStandZ', 'vec4'), size = x.w, wide = z.w, y = T.cross(z.xyz, x.xyz);
    // As thick as on the ground, only that a small stone cannot carry a tower. The rim is as round as it is high, and on a small stone narrower.
    const most = wide.mul(0.35), deep = most.mul(exp(depth.div(most).negate()).oneMinus()).mul(shape.y), round = min(depth.mul(0.85).add(0.01), wide.mul(0.10)).mul(shape.y), reach = round.mul(1 - TUCK), d = shape.x.mul(size), below = shape.z.lessThan(-0.01);
    const angle = select(below, shape.z, min(d.div(reach), 1).mul(Math.PI / 2)), last = shape.z.lessThan(-1.2), to = select(last, T.max(round, min(wide.mul(0.05), ROOT)), round.mul(float(1 - TUCK).sub(cos(angle))));          // (so many metres inside of the line a corner belongs)
    material.positionNode = T.Fn(() => {
        const move = select(below, to, select(d.lessThan(reach), to.sub(d), 0)).toVar(), rises = select(last, float(-0.01), deep.mul(sin(angle).mul(0.6).add(0.4))).sub(select(below, shape.w.mul(size).mul(shape.z.div(-0.8).clamp()).mul(smoothstep(0.004, 0.014, depth)), 0));
        return T.positionLocal.add(x.xyz.mul(lies.z).add(z.xyz.mul(lies.w)).add(y.mul(select(last, 0, lies.x.mul(lies.z).add(lies.y.mul(lies.w))))).mul(move)).add(T.modelWorldMatrixInverse.mul(vec4(0, rises, 0, 0)).xyz);
    })();
    const inWorld = (v) => T.modelWorldMatrix.mul(vec4(v, 0)).xyz, bed = varying(vec4(inWorld(y.sub(x.xyz.mul(lies.x)).sub(z.xyz.mul(lies.y))), angle)), out = varying(vec4(inWorld(x.xyz.mul(lies.z).add(z.xyz.mul(lies.w))).negate(), deep.mul(0.6).div(round))), thick = varying(deep);
    const turn = bed.w, rise = sin(turn).toVar(), facing = normalize(bed.xyz.mul(rise).add(out.xyz.mul(out.w).mul(cos(turn)))).toVar();
    // Its relief is that of the snow on the ground, in the same places; round the rim it is bent along.
    const grain = shade?.pixelMean().toVar(), relief = shade ? shade.relief(T.positionWorld.xz.add(out.xz.mul(T.positionWorld.y.mul(0.7)).mul(rise.max(0).oneMinus())), grain, float(0), float(0)).toVar() : null, body = smoothstep(0.004, 0.05, thick);
    const bent = relief ? normalize(facing.sub(vec3(relief.x, 0, relief.y).mul(body.mul(0.8).add(0.2)).mul(rise.max(0.35)))) : facing, dip = relief ? relief.z.mul(body).toVar() : float(0), hollow = dip.mul(0.4).clamp();
    material.normalNode = shade ? shade.toView(bent) : T.cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize();
    const fresh = shade ? shade.colour({ hollow, footprint: grain }) : vec3(0.90, 0.92, 0.95);
    // (below its rim less light comes in, and that through snow: bluer, but never a black line)
    material.colorNode = vec4((snow.echo ? fresh.mul(snow.echo) : fresh).mul(mix(vec3(0.70, 0.75, 0.82), vec3(1), smoothstep(-0.9, 0.05, rise))), 1);
    // The first snow comes in crumbs that grow together; from so far off that none of them can be seen, in patches. At eight millimetres it is closed.
    // (The rim comes last and grows down from there: in crumbs it would hang on the stone in dashes.)
    const speck = (metres, seed) => shade.noise(T.positionWorld.xz.div(metres), float(seed)).x, crumbs = shade ? mix(speck(0.31, 22), speck(0.045, 21).mul(0.6).add(speck(0.014, 23).mul(0.4)), shade.seen(0.045, shade.pixel())) : float(0.5);
    material.maskNode = depth.greaterThan(mix(float(0.0006), float(0.008), T.max(crumbs, smoothstep(-0.1, 0.75, rise).oneMinus().mul(0.8))));
    shade?.light(material, { dip, footprint: grain });
    return material;
}

/** See the head of this file. object: with `copies` a model at the origin that nobody draws, a group or a LOD; without, a stone in the scene. near: metres up to which a copy gets a cap of its own, own: so many at most. */
export function dressStone(T, object, { snow = {}, copies = 0, into = object, near = 70, own = 40, standing = null } = {}) {
    const depth = snow.uniforms?.depth ?? T.uniform(typeof snow.depth === 'number' ? snow.depth : 0), stats = { triangles: 0, meshes: 0, bytes: 0, milliseconds: 0, levels: [], own: 0 }, made = [], early = [], marked = [];
    const skins = snow.skins ??= new Map(), skin = skins.get('stone') ?? { plants: 0, material: capMaterial(T, snow, depth) }; skins.set('stone', skin); skin.plants++;
    const levels = object.isLOD ? object.levels.map((l) => l.object) : [object], meshesOf = (level) => { const found = []; level.updateWorldMatrix(true, true); level.traverse((o) => { if (o.isMesh && o.geometry?.attributes.position && !o.userData.snowOnPlant) found.push(o); }); return found; };
    const listed = (many, each) => new T.InstancedBufferAttribute(new Float32Array(many * each), each), v = new T.Vector3(), e = new T.Matrix4();
    /** many: how many copies it can lie on */
    const wear = (body, many, wide, name = 'snow on stones') => {
        const g = new T.BufferGeometry(); for (const [key, list, each] of [['position', body.place, 3], ['snowShape', body.shape, 4], ['snowSlope', body.slope, 4]]) g.setAttribute(key, new T.BufferAttribute(Float32Array.from(list), each));
        g.setIndex(new T.BufferAttribute((body.place.length / 3 > 65535 ? Uint32Array : Uint16Array).from(body.index), 1)); g.setAttribute('snowStandX', listed(many, 4)); g.setAttribute('snowStandZ', listed(many, 4));
        const mesh = new T.InstancedMesh(g, skin.material, many); mesh.name = name; mesh.castShadow = false; mesh.receiveShadow = true; mesh.visible = false; mesh.frustumCulled = false; mesh.count = 0; if (standing) mesh.standing = standing; Object.assign(mesh.userData, nothing, { wide }); into.add(mesh); return mesh;
    };
    const stand = (mesh, i, m) => {
        const q = m.elements, size = Math.hypot(q[0], q[1], q[2]) || 1, { snowStandX: a, snowStandZ: b } = mesh.geometry.attributes; mesh.setMatrixAt(i, m);
        a.setXYZW(i, q[0] / size, q[1] / size, q[2] / size, size); b.setXYZW(i, q[8] / size, q[9] / size, q[10] / size, size * mesh.userData.wide);
    };
    const sent = (mesh) => { const { snowStandX: a, snowStandZ: b } = mesh.geometry.attributes; for (const list of [mesh.instanceMatrix, a, b]) { list.clearUpdateRanges(); list.addUpdateRange(0, mesh.count * list.itemSize); list.needsUpdate = true; } };
    const tell = (mesh) => { const g = mesh.geometry; stats.triangles += g.index.count / 3; stats.meshes++; for (const a of [...Object.values(g.attributes), g.index]) stats.bytes += a.array.byteLength; };
    const solidsOf = (matrix) => levels.flatMap((level) => meshesOf(level).map((o) => ({ position: o.geometry.attributes.position, index: o.geometry.index, matrix: matrix(o) })));

    // ---------------- what is built once: one cap for all copies of a level, or the one of a single stone ----------------
    const shared = [], foot = new T.Matrix4(); let built = false, work = null;
    function* build() {
        if (copies) {
            const stone = yield* readStone(T, solidsOf((o) => o.matrixWorld), (wide) => wide / 84);
            for (let level = 0; stone && level < levels.length; level++) { const mesh = shared[level] = wear(capOf(stone, [1, 2, 5][Math.min(level, 2)]), copies, stone.wide); made.push(mesh); tell(mesh); stats.levels.push({ name: levels[level].name, pillows: mesh.geometry.index.count / 3, ridges: 0 }); if (laid[level]) show(level); yield; }
        } else {
            // (upright and in metres, from where it stands, however the host has turned, sized or mirrored it; and it goes along when he moves it)
            object.updateWorldMatrix(true, true); foot.makeTranslation(v.setFromMatrixPosition(object.matrixWorld)); const home = foot.clone().invert(), stone = yield* readStone(T, solidsOf((o) => home.clone().multiply(o.matrixWorld)), (wide) => Math.max(0.03, wide / 110));
            if (stone) { const mesh = wear(capOf(stone), 1, stone.wide); into.updateWorldMatrix(true, false); mesh.matrixAutoUpdate = false; mesh.matrix.copy(into.matrixWorld).invert().multiply(foot); mesh.updateMatrixWorld(true); stand(mesh, 0, e.identity()); mesh.count = 1; sent(mesh); made.push(mesh); tell(mesh); stats.levels.push({ name: object.name, pillows: mesh.geometry.index.count / 3, ridges: 0 }); }
        }
    }
    // ---------------- caps of their own for copies that are close ----------------
    const laid = [], mine = new Map(), turned = new T.Matrix4(), eye = new T.Vector3(0, 1e9, 0); let now = null, clock = 0;
    const far = (m) => Math.hypot(m.elements[12] - eye.x, m.elements[13] - eye.y, m.elements[14] - eye.z);
    /** Lays a level: on those copies that have no cap of their own. */
    const show = (level) => {
        const mesh = shared[level]; if (!mesh) return; let count = 0; for (const m of laid[level] ?? []) { const cap = level === 0 ? mine.get(m) : null; if (cap?.mesh) { cap.used = clock; continue; } if (count < copies) stand(mesh, count++, m); }
        mesh.count = count; if (count) sent(mesh); mesh.visible = depth.value > 0.002 && count > 0;
    };
    function* measure(m) {
        // (as it lies there: only where it stands is left out)
        turned.copy(m).setPosition(0, 0, 0); const at = turned.clone(), stone = yield* readStone(T, solidsOf((o) => at.clone().multiply(o.matrixWorld)), (wide) => Math.max(0.035, wide / 110)); if (!stone) return { mesh: null };
        const mesh = wear(capOf(stone), 1, stone.wide); stand(mesh, 0, e.makeTranslation(m.elements[12], m.elements[13], m.elements[14])); mesh.count = 1; sent(mesh); return { mesh };
    }
    const release = (m) => { const cap = mine.get(m); mine.delete(m); if (cap?.mesh) { cap.mesh.removeFromParent(); cap.mesh.geometry.dispose(); cap.mesh.dispose(); stats.own--; } };
    const wanted = () => { let best = null, d = near; for (const m of laid[0] ?? []) { if (mine.has(m)) continue; const f = far(m); if (f < d) { d = f; best = m; } } return best; };
    /** Goes on with the nearest one that has none yet. True: nothing is left to do. */
    const goNear = (until) => {
        for (;;) {
            if (!now) { const m = wanted(); if (!m) return true; now = { m, steps: measure(m) }; }
            const { done, value } = now.steps.next();
            if (done) {
                mine.set(now.m, { ...value, used: clock }); if (value.mesh) stats.own++; now = null;
                if (mine.size > own) { const shown = new Set(laid[0]), old = [...mine].filter(([m]) => !shown.has(m)).sort((a, b) => a[1].used - b[1].used)[0]; if (old) release(old[0]); }
                show(0);
            }
            if (performance.now() >= until) return false;
        }
    };
    const me = { far: 0, seen: 0 }, myTurn = (distance) => { me.far = distance; me.seen = performance.now(); waiting.add(me); return nextOne() === me; };
    const mark = () => { if (!copies) object.traverse((o) => { if (o.isMesh && !o.userData.snowCapped && !o.userData.snowOnPlant) { o.userData.snowCapped = true; marked.push(o); } }); };
    const handle = {
        stats, get meshes() { return [...made, ...[...mine.values()].map((cap) => cap.mesh).filter(Boolean)]; }, get built() { return built; }, get early() { return early; },
        /** Without snow nothing is drawn. Called without arguments everything is built now; else a few milliseconds a frame, some more when snow lies all at once. */
        update(dt, camera) {
            const lies = depth.value > 0.002; clock++; if (camera) eye.setFromMatrixPosition(camera.matrixWorld);
            if (lies && !built) {
                // (the shared caps come before any stone's own)
                const began = performance.now(), until = dt === undefined ? Infinity : began + (depth.value > 0.05 ? 16 : 4);
                if (dt === undefined || myTurn(-1)) { work ??= build(); do built = work.next().done; while (!built && performance.now() < until); if (built) waiting.delete(me); stats.milliseconds += performance.now() - began; }
            } else if (lies && copies && (dt === undefined || camera)) {
                const began = performance.now(); if (dt === undefined) eye.set(...(laid[0]?.[0] ?? e.identity()).elements.slice(12, 15)); const next = now?.m ?? wanted();
                if (next && (dt === undefined || myTurn(far(next)))) { if (goNear(dt === undefined ? Infinity : began + 3)) waiting.delete(me); stats.milliseconds += performance.now() - began; }
            }
            for (const mesh of made) mesh.visible = lies && mesh.count > 0;
            const shown = mine.size ? new Set(laid[0]) : null; for (const [m, cap] of mine) if (cap.mesh) { cap.mesh.visible = lies && shown.has(m); if (cap.mesh.visible) cap.used = clock; }
            // (Whoever gave the snow on the ground the light of the sky may not have met this one.)
            const { material } = skin, ground = snow.surface?.material; if (lies && ground?.envMap && !material.envMap) { material.envMap = ground.envMap; material.envMapIntensity = ground.envMapIntensity; material.needsUpdate = true; }
        },
        /** Copies: where those that show this level stand now, as a list of matrices. One copy is known by its matrix: the same object every time. */
        lay(level, matrices) { if (!copies) return; laid[level] = matrices.slice(); if (built) show(level); },
        shake() {}, settle() {},
        dispose() {
            waiting.delete(me); built = true; work = now = null; for (const m of [...mine.keys()]) release(m);
            for (const mesh of [...made.splice(0), ...early.splice(0)]) { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.dispose(); }
            if (--skin.plants === 0) { skin.material.dispose(); skins.delete('stone'); } for (const o of marked.splice(0)) delete o.userData.snowCapped;
        },
    };
    // (a mesh of one tiny face that nobody sees, for whoever compiles ahead or hands out the light of the sky before the first flake)
    early.push(wear({ place: [0, 0, 0, 0, 0, 1e-3, 1e-3, 0, 0], shape: [1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0], slope: new Array(12).fill(0), index: [0, 1, 2] }, 1, 1, 'snow to come')); stand(early[0], 0, e.identity()); early[0].count = 1;
    mark(); handle.update();
    return handle;
}
