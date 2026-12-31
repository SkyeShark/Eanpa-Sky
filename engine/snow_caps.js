// Snow on top of what is built, as it is seen from farther off: a white band along every wall top, terrace
// and roof, as thick as the snow lies. Close to the viewer the sheet with thickness does this (snow_surface.js);
// beyond it snow is paint, and paint on a level top cannot be seen from below.
//
//   const caps = capBuilding(T, group, { snow });
//   caps.update();               // builds when snow lies, hides itself without
//   caps.stats, caps.dispose()
//
// Any group of meshes will do, instanced ones too. Of each its level tops are taken, patch by patch: a lid as high as
// the snow is deep, and a rounded rim along every edge below which it goes down. Tops under a roof carry none, nor do
// tops narrower than a hand. What stands as steps should be left out (userData.noSnowCap): a stair lies in the snow as
// one slope. The bodies are worked out once, in slices, when the first snow lies; its depth moves them in the vertex stage.
// What moves later (a gate, a lift, a drawbridge) takes its snow along, and what is hidden or taken away its snow with it.
const LEAST = 0.12;                 // metres: narrower tops wear none
const STEP = 1.1;                   // metres between two corners of a rim
const LEVEL = 0.62;                 // how far up a face looks for snow to lie on it
// How much stays on a slope (metres up for one along): the same as on the sheet around the viewer, see groundPass in snow_field.js.
const stays = (slope) => { const t = Math.min(1, Math.max(0, (Math.hypot(...slope) - 0.74) / 0.58)); return 1 - t * t * (3 - 2 * t); };
// The section of a rim: how much of the overhang and how much of the round part a row lies out, how high it lies, how far it faces out.
// The last row (its first number below nothing) lies farther in and is the border of the lid.
const ROWS = [[0, -0.05, 0, 0.6], [1, 0, 0.24, 1], [0.8, -0.10, 0.62, 0.86], [0, -0.50, 0.91, 0.42], [0, -1, 1, 0], [-1, 0, 1, 0]], LID = ROWS.length - 1;

/** Which places lie under something: a chart of all that is built, seen from above. */
function coverOf(size = 1) {
    // (numbers of all triangles in one row, ten each: a building may have a hundred thousand, and each place is asked against those of its square metre)
    const cells = new Map(), data = [], tops = [], none = [];
    /** what lies over a square metre, the highest first */
    const square = (i, j) => { const cell = cells.get(i * 65536 + j); if (!cell) return none; if (!cell.sorted) { cell.sort((p, q) => tops[q] - tops[p]); cell.sorted = true; } return cell; };
    return {
        add(a, b, c) {
            const area = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x); if (Math.abs(area) < 1e-6) return;
            const n = tops.push(Math.max(a.y, b.y, c.y)) - 1; data.push(a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z, area);
            for (let i = Math.floor(Math.min(a.x, b.x, c.x) / size); i <= Math.floor(Math.max(a.x, b.x, c.x) / size); i++) for (let j = Math.floor(Math.min(a.z, b.z, c.z) / size); j <= Math.floor(Math.max(a.z, b.z, c.z) / size); j++) { const k = i * 65536 + j, cell = cells.get(k); if (cell) cell.push(n); else cells.set(k, [n]); }
        },
        /** does anything lie more than a hand above this place? */
        over(x, y, z) {
            const cell = square(Math.floor(x / size), Math.floor(z / size));
            for (let i = 0; i < cell.length; i++) {
                const n = cell[i], o = n * 10; if (tops[n] <= y + 0.08) return false;          // (nor does anything after it reach higher)
                const dx = x - data[o], dz = z - data[o + 2], v = (dx * data[o + 8] - dz * data[o + 6]) / data[o + 9], w = (data[o + 3] * dz - data[o + 5] * dx) / data[o + 9];
                if (v >= -1e-4 && w >= -1e-4 && v + w <= 1.0002 && data[o + 1] + data[o + 4] * v + data[o + 7] * w > y + 0.08) return true;
            }
            return false;
        },
        /** does something go on there at the same height: the next piece of a wall or a floor? */
        level(x, y, z) { return this.over(x, y - 0.10, z) && !this.over(x, y - 0.06, z); },
        /** does anything reach more than a hand higher in the square metres around these corners? */
        any(at) { const x = at.map((v) => v.x), y = Math.min(...at.map((v) => v.y)) + 0.08, z = at.map((v) => v.z); for (let i = Math.floor(Math.min(...x) / size); i <= Math.floor(Math.max(...x) / size); i++) for (let j = Math.floor(Math.min(...z) / size); j <= Math.floor(Math.max(...z) / size); j++) if (tops[square(i, j)[0]] > y) return true; return false; },
    };
}

/** The triangles of a mesh in the space of `into`, copy by copy: calls each(a, b, c, up), up 1 .. -1. */
function* triangles(T, mesh, into, each) {
    const g = mesh.geometry, p = g.attributes.position, index = g.index?.array, count = index ? index.length : p.count, m = new T.Matrix4(), own = new T.Matrix4(), n = new T.Vector3(), e = new T.Vector3();
    for (let copy = 0; copy < (mesh.isInstancedMesh ? mesh.count : 1); copy++) {
        m.multiplyMatrices(into, mesh.matrixWorld); if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, own); m.multiply(own); }
        const at = Array.from({ length: p.count }, (_, i) => new T.Vector3().fromBufferAttribute(p, i).applyMatrix4(m)), turned = m.determinant() < 0;
        for (let t = 0; t + 2 < count; t += 3) {
            const a = at[index ? index[t] : t], b = at[index ? index[t + (turned ? 2 : 1)] : t + (turned ? 2 : 1)], c = at[index ? index[t + (turned ? 1 : 2)] : t + (turned ? 1 : 2)];
            n.subVectors(b, a).cross(e.subVectors(c, a)); const l = n.length(); if (l > 1e-9) each(a, b, c, n.y / l, l / 2, copy);
            if (t % 9000 === 8997) yield;
        }
        yield;
    }
}

/** All that lies on one mesh, added to `out` ({ position, side, row, lean, index }). */
export function* capsOn(T, mesh, into, cover, out) {
    const byCopy = new Map(); let done = 0;          // (one mesh may have a hundred thousand faces: the page goes on in between)
    yield* triangles(T, mesh, into, (a, b, c, up, area, copy) => { if (up >= LEVEL) { if (!byCopy.has(copy)) byCopy.set(copy, []); byCopy.get(copy).push({ v: [a, b, c], up, area }); } });
    for (const faces of byCopy.values()) {
        // corners that lie in the same place are one; faces that share an edge and lean alike are one patch
        const spots = new Map(), idOf = (v) => { const k = `${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`; let q = spots.get(k); if (!q) spots.set(k, q = { v, edges: [] }); return q; };
        const edges = new Map(), names = new Map(), nameOf = (q) => { if (!names.has(q)) names.set(q, names.size); return names.get(q); };
        for (const f of faces) {
            if (++done % 400 === 0) yield;
            f.at = f.v.map(idOf); f.group = f;
            for (let i = 0; i < 3; i++) { const q = f.at[i], r = f.at[(i + 1) % 3], a = nameOf(q), b = nameOf(r), k = a < b ? a * 1e6 + b : b * 1e6 + a, e = edges.get(k); if (e) e.faces.push(f); else edges.set(k, { from: q, to: r, faces: [f] }); }
        }
        const top = (f) => { while (f.group !== f) f = f.group = f.group.group; return f; };
        for (const { faces: [f, g] } of edges.values()) { if (++done % 2000 === 0) yield; if (g && Math.abs(Math.acos(Math.min(1, f.up)) - Math.acos(Math.min(1, g.up))) < 0.4) top(f).group = top(g); }
        const patches = new Map(); for (const f of faces) { if (++done % 4000 === 0) yield; const t = top(f); if (!patches.has(t)) patches.set(t, { faces: [], border: [] }); patches.get(t).faces.push(f); }
        for (const e of edges.values()) { if (++done % 4000 === 0) yield; if (e.faces.length === 1 || top(e.faces[0]) !== top(e.faces[1])) for (const f of new Set(e.faces)) patches.get(top(f)).border.push({ ...e, face: f }); }
        for (const { faces: own, border } of patches.values()) {
            const long = border.reduce((sum, e) => sum + e.from.v.distanceTo(e.to.v), 0), area = own.reduce((sum, f) => sum + f.area, 0), width = 2 * area / Math.max(long, 1e-6);
            if (width < LEAST) continue;
            // Which edges are free? The sky sees the place, and it goes down beyond it. Where a wall rises there the snow lies against it. Asked along the whole edge:
            // where a pillar stands on it, or a porch begins, the edge is cut, and its face with it.
            const seat = new Map(); let free = 0;
            // How it slopes, in metres up for one along x and along z: each face, and each corner on the mean of its faces. What draws in from an edge goes up or down with it.
            const sums = new Map(), slopes = new Map(); for (const f of own) {
                const u = new T.Vector3().subVectors(f.v[1], f.v[0]).cross(new T.Vector3().subVectors(f.v[2], f.v[0])); f.slope = [-u.x / u.y, -u.z / u.y];
                for (const q of f.at) { const sum = sums.get(q); if (sum) sum.add(u); else sums.set(q, u.clone()); } if (++done % 2000 === 0) yield;
            }
            for (const [q, u] of sums) slopes.set(q, [-u.x / u.y, -u.z / u.y]);
            for (const { from, to, face: f } of border) {
                if (++done % 40 === 0) yield;
                const [a, b] = f.at[(f.at.indexOf(from) + 1) % 3] === to ? [from, to] : [to, from], x = b.v.x - a.v.x, z = b.v.z - a.v.z, l = Math.hypot(x, z); if (l < 1e-4) continue;
                const n = [-z / l, x / l], rise = (f.slope[0] * n[0] + f.slope[1] * n[1]) * 0.06;
                // 0: something stands over it or rises beyond it, 1: the next piece goes on there at the same height, 2: free
                const ask = (k) => { const px = a.v.x + x * k, py = a.v.y + (b.v.y - a.v.y) * k, pz = a.v.z + z * k, ox = px + n[0] * 0.06, oz = pz + n[1] * 0.06; return cover.over(px - n[0] * 0.03, py, pz - n[1] * 0.03) || cover.over(ox, py, oz) ? 0 : cover.level(ox, py + rise, oz) ? 1 : 2; };
                const parts = Math.max(1, Math.ceil(l / STEP)), runs = [{ k: 0, kind: ask(0.5 / parts) }], soft = 0.3 / l;
                for (let i = 1; i < parts; i++) {
                    const was = runs.at(-1).kind, kind = ask((i + 0.5) / parts); if (kind === was) continue;
                    let lo = (i - 0.5) / parts, hi = (i + 0.5) / parts; for (let t = 0; t < 6; t++) { const k = (lo + hi) / 2; if (ask(k) === was) lo = k; else hi = k; }
                    // (over its last foot a rim flattens out against what stands there)
                    if (was === 2 && lo - runs.at(-1).k > soft * 1.5) runs.push({ k: lo - soft, kind: was }); runs.push({ k: lo, kind }); if (kind === 2 && 1 - lo > soft * 1.5) runs.push({ k: lo + soft, kind });
                }
                const at = [a, ...runs.slice(1).map(({ k }) => { const q = { v: a.v.clone().lerp(b.v, k), cut: true }; slopes.set(q, f.slope); return q; }), b]; if (runs.length > 1) (f.cuts ??= [[], [], []])[f.at.indexOf(a)] = at.slice(1, -1);
                runs.forEach(({ kind }, i) => { if (kind) free++; for (const q of [at[i], at[i + 1]]) { if (!seat.has(q)) seat.set(q, []); seat.get(q).push({ n, rim: kind === 2 ? 1 : 0 }); } if (kind === 2) (own.rims ??= []).push({ from: at[i], to: at[i + 1], n, slope: f.slope }); });
            }
            if (!free) continue;
            // how far a corner of the lid draws in: as far as both of its edges ask
            const drawn = new Map(); for (const [q, list] of seat) {
                const [a, b] = [list[0], list[1] ?? list[0]], det = a.n[0] * b.n[1] - a.n[1] * b.n[0]; let m;
                if (Math.abs(det) < 0.2) { const w = q.cut ? Math.min(a.rim, b.rim) : (a.rim + b.rim) / 2, x = a.n[0] + b.n[0], z = a.n[1] + b.n[1], l = Math.hypot(x, z) || 1; m = [x / l * w, z / l * w]; }
                else m = [(a.rim * b.n[1] - b.rim * a.n[1]) / det, (b.rim * a.n[0] - a.rim * b.n[0]) / det];
                const l = Math.hypot(...m); if (l > 2.2) m = m.map((v) => v / l * 2.2); drawn.set(q, m);
            }
            // A rounded or bevelled top has corners close behind its edge. They draw in with it, as far as the rim reaches, or the lid
            // would stick out over the round rim as a flat plate with a dark slit below.
            // (Where a roof bends, over a hip or a ridge, the lid draws in less: its border runs straight from corner to corner, and the roof between them does not.)
            const bends = own.some((f) => Math.hypot(f.slope[0] - own[0].slope[0], f.slope[1] - own[0].slope[1]) > 0.1), wide = Math.min(width * 0.42, bends ? 0.5 : Infinity), most = width * 1.3;
            const reach = Math.min(wide, 1.2), all = new Set(own.flatMap((f) => f.at)); let asked = 0;
            for (const q of all) {
                const near = []; for (const { from, to, n } of own.rims ?? []) {
                    const ax = from.v.x, az = from.v.z, ex = to.v.x - ax, ez = to.v.z - az, l = Math.hypot(ex, ez), x = q.v.x - ax, z = q.v.z - az, d = -(x * n[0] + z * n[1]), on = (x * ex + z * ez) / l;
                    if (d > -1e-3 && d < reach && on > -reach * 0.5 && on < l + reach * 0.5) near.push({ n, w: 1 - Math.max(d, 0) / reach });
                }
                asked += own.rims?.length ?? 0; if (asked > 20000) { asked = 0; yield; }
                if (!near.length) continue;
                const m = [...(drawn.get(q) ?? [0, 0])], held = seat.get(q) ?? [];
                for (let k = 0; k < 24; k++) {
                    let moved = 0; for (const { n, w } of near) { const short = w - (n[0] * m[0] + n[1] * m[1]); if (short > 1e-3) { m[0] += n[0] * short; m[1] += n[1] * short; moved = Math.max(moved, short); } }
                    // (where a wall rises it stays against the wall)
                    for (const { n, rim } of held) if (!rim) { const off = n[0] * m[0] + n[1] * m[1]; if (Math.abs(off) > 1e-3) { m[0] -= n[0] * off; m[1] -= n[1] * off; moved = Math.max(moved, Math.abs(off)); } }
                    if (moved < 2e-3) break;
                }
                const l = Math.hypot(...m); drawn.set(q, l > 2.2 ? m.map((v) => v / l * 2.2) : m);
            }
            const corner = (x, y, z, side, row, look, lean, keeps) => { out.position.push(x, y, z); out.side.push(side[0], side[1], wide, most); out.row.push(...row); out.lean.push(look[0], look[1], lean, keeps); return out.position.length / 3 - 1; };
            // The lid, face by face. A face that something stands over is halved down to two metres, and cut where the roof begins. (Asked where the shader puts it, for it draws in from its border.)
            // (And never lower than the face itself goes there, or the roof would seem to stand over its own snow.)
            const place = (q, f) => { const [sx, sz] = sideOf(q), [o] = f.v, x = q.v.x - sx * reach, z = q.v.z - sz * reach; return { x, y: Math.max(q.v.y - leanOf(q) * reach, o.y + f.slope[0] * (x - o.x) + f.slope[1] * (z - o.z)), z }; };
            // (lean: how much higher or lower the roof is one metre out along `side`. Lid and rim take it from the same corners, or a slit would open between them.)
            const mix = (a, b, k) => a + (b - a) * k, both = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k)], sideOf = (q) => q.side ?? drawn.get(q) ?? [0, 0], leanOf = (q) => q.lean ?? slopes.get(q)[0] * sideOf(q)[0] + slopes.get(q)[1] * sideOf(q)[1], keepsOf = (q) => q.keeps ?? stays(slopes.get(q));
            // Over a ridge or a hip each side keeps a light of its own, a gentle bend is smooth.
            const lookOf = (q, f) => { if (q.look) return q.look; const all = slopes.get(q); return Math.hypot(all[0] - f.slope[0], all[1] - f.slope[1]) > 0.25 ? f.slope : all; };
            const lid = new Map(), put = (f, ...at) => out.index.push(...at.map((q) => { const look = lookOf(q, f), sharp = look === f.slope; let of = lid.get(q); if (!of) lid.set(q, of = {}); const name = sharp ? look.map((v) => Math.round(v * 50)).join() : 'even'; return of[name] ??= corner(q.v.x, q.v.y, q.v.z, sideOf(q), ROWS[LID], look, leanOf(q), keepsOf(q)); }));
            const between = (p, q, k, f) => ({ v: p.v.clone().lerp(q.v, k), side: both(sideOf(p), sideOf(q), k), lean: mix(leanOf(p), leanOf(q), k), keeps: mix(keepsOf(p), keepsOf(q), k), look: both(lookOf(p, f), lookOf(q, f), k) });
            const fan = (a, b, c, ab, bc, ca) => { if (!ab.length) return bc.length ? fan(b, c, a, bc, ca, ab) : ca.length ? fan(c, a, b, ca, ab, bc) : [[a, b, c]]; const at = [a, ...ab, b]; return at.slice(1).flatMap((q, i) => fan(at[i], q, c, [], i === ab.length ? bc : [], i ? [] : ca)); };
            for (const f of own) for (const todo = f.cuts ? fan(...f.at, ...f.cuts) : [f.at]; todo.length;) {
                if (++done % 100 === 0) yield;
                const at = todo.pop(), spot = at.map((q) => place(q, f)), m = { x: (spot[0].x + spot[1].x + spot[2].x) / 3, y: (spot[0].y + spot[1].y + spot[2].y) / 3, z: (spot[0].z + spot[1].z + spot[2].z) / 3 }, hid = (v, k = 0.02) => cover.over(v.x + (m.x - v.x) * k, v.y + (m.y - v.y) * k, v.z + (m.z - v.z) * k);
                if (!cover.any(spot)) { put(f, ...at); continue; }
                const gone = spot.map((v) => hid(v)), mids = spot.map((v, i) => { const w = spot[(i + 1) % 3]; return hid({ x: (v.x + w.x) / 2, y: (v.y + w.y) / 2, z: (v.z + w.z) / 2 }); }), some = [...gone, ...mids, hid(m)]; if (some.every(Boolean)) continue;
                const long = at.map((q, i) => q.v.distanceTo(at[(i + 1) % 3].v)), i = long.indexOf(Math.max(...long)), [p, q, r] = [at[i], at[(i + 1) % 3], at[(i + 2) % 3]];
                if (long[i] > (some.includes(true) ? 2 : 4)) { const h = between(p, q, 0.5, f); todo.push([p, h, r], [h, q, r]); continue; }
                const cut = (p, q) => { let lo = 0, hi = 1; for (let t = 0; t < 7; t++) { const k = (lo + hi) / 2; if (hid(place(between(p, q, k, f), f))) hi = k; else lo = k; } return between(p, q, lo, f); };          // (p lies in the open, q does not)
                const ring = at.flatMap((q, i) => { const j = (i + 1) % 3; return [...(gone[i] ? [] : [q]), ...(gone[i] === gone[j] ? [] : [gone[i] ? cut(at[j], q) : cut(q, at[j])])]; });
                for (let i = 1; i + 1 < ring.length; i++) put(f, ring[0], ring[i], ring[i + 1]);
            }
            for (const { from, to, n, slope } of own.rims ?? []) {
                const l = from.v.distanceTo(to.v), parts = Math.max(1, Math.ceil(l / STEP)), first = out.position.length / 3, a = drawn.get(from), b = drawn.get(to), out1 = slope[0] * n[0] + slope[1] * n[1];
                // (the inner border of the rim lies on the straight line between two corners of the lid, or a slit would open between them where only one part of an edge is free)
                for (let i = 0; i <= parts; i++) for (const row of ROWS) { const k = i / parts, inner = row === ROWS[LID] || i === 0 || i === parts; corner(mix(from.v.x, to.v.x, k), mix(from.v.y, to.v.y, k), mix(from.v.z, to.v.z, k), inner ? both(a, b, k) : n, row, slope, inner ? mix(leanOf(from), leanOf(to), k) : out1, mix(keepsOf(from), keepsOf(to), k)); }
                for (let i = 0; i < parts; i++) for (let r = 0; r < ROWS.length - 1; r++) { const q = first + i * ROWS.length + r, w = q + ROWS.length; out.index.push(q, w, w + 1, q, w + 1, q + 1); }
            }
        }
        yield;
    }
}

export function capBuilding(T, object, { snow, except = null } = {}) {
    const shade = snow?.shading ?? null, depth = snow?.uniforms?.depth ?? T.uniform(0), stats = { triangles: 0, corners: 0, milliseconds: 0 };
    const { float, vec3, vec4, attribute, varying, mix, min, normalize } = T;
    // (a mark counts for all that belongs to the thing, as RAIN.md says)
    const marked = (o, ...names) => { for (let p = o; p; p = p.parent) if (names.some((name) => p.userData[name])) return true; return false; };
    const skips = (o) => marked(o, 'noSnowCap') || except?.(o) || [o.material].flat()[0]?.userData?.noSnow;
    // Light, glass, leaves and what nobody sees carry no snow and are no roof: the sheet around the viewer goes by the same rule (solid in snow_field.js).
    const solid = (o) => !marked(o, 'noSnow', 'noRainOcclusion', 'snowOnPlant', 'snowSurface') && !o.userData.snowSoft && [o.material].flat().some((m) => m && m.visible !== false && !(m.alphaTest > 0 || m.alphaTestNode || m.userData?.snowSoft) && (!m.transparent || m.userData?.rainOccluder === true));
    let mesh = null, work = null, built = false, gone = false, shown = false;
    // Which corners lie on which mesh, and where that one stood: { o, first, count, then, last, own }
    const parts = [], back = new T.Matrix4(), now = new T.Matrix4();

    const materialOf = () => {
        const material = new T.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.92, side: T.DoubleSide }); material.name = 'snow on what is built';
        // capLean: how the roof slopes there (x y, for the light), how it rises along `side` (z), how much of the snow stays on such a slope (w)
        const side = attribute('capSide', 'vec4'), row = attribute('capRow', 'vec4'), lean = attribute('capLean', 'vec4'), deep = varying(min(depth, side.w).mul(lean.w));
        material.positionNode = T.Fn(() => {
            const d = min(depth, side.w).mul(lean.w).toVar(), base = T.positionGeometry, world = T.modelWorldMatrix.mul(vec4(base, 1)).xz.toVar(), lid = row.x.lessThan(-0.5);
            // (a rim is no moulding: along the wall it swells and sinks, and draws back here and there. The lid's own border stays where it is, or a gap would open)
            const slow = shade ? shade.noise(world.div(2.7), float(42)).x.sub(0.5) : float(0), quick = shade ? shade.noise(world.div(0.83), float(41)).x.sub(0.5) : float(0);
            const round = row.x.mul(min(d.mul(0.20), 0.045)).add(row.y.mul(min(d.mul(0.70), side.z.mul(0.6)))).add(quick.mul(min(d.mul(0.22), 0.05))), reach = T.select(lid, min(side.z, 1.2).negate(), round);
            const high = row.z.mul(d).mul(T.select(lid, float(1), slow.mul(0.34).add(quick.mul(0.12)).add(1)));
            return base.add(vec3(side.x.mul(reach), T.select(row.z.lessThan(0.001), float(-0.012), high).add(lean.z.mul(reach)), side.y.mul(reach)));
        })();
        const out = varying(T.transformDirection(vec3(side.x, 0, side.y).add(vec3(0, 1e-4, 0)), T.modelWorldMatrix)), faces = varying(T.vec2(row.w, T.select(row.z.lessThan(0.001), float(-0.6), T.sqrt(float(1).sub(row.w.mul(row.w)).max(0)))));
        const flat = T.positionWorld.xz.add(out.xz.mul(T.positionWorld.y.mul(0.7))), relief = shade ? shade.relief(flat, shade.pixelMean(), float(0), float(0)).toVar() : null;
        const up = varying(T.transformDirection(vec3(lean.x.negate(), 1, lean.y.negate()), T.modelWorldMatrix)), facing = normalize(vec3(out.x.mul(faces.x), 1e-3, out.z.mul(faces.x)).add(up.mul(faces.y))).toVar();
        // Tracks and prints that were left up here go on in the lid as they do in the paint. x y: how they slope the snow, z: how deep in one a place lies
        const marks = snow?.seen && shade ? T.Fn(() => { const m = vec3(0).toVar(), foot = shade.pixel().toVar(); T.If(faces.y.greaterThan(0.95), () => { m.assign(snow.seen(T.positionWorld, vec3(0, 1, 0), float(1), foot).xyz); }); return m; })().toVar() : null;
        const slope = relief ? (marks ? relief.xy.add(marks.xy) : relief.xy) : null, bent = slope ? normalize(facing.sub(vec3(slope.x, 0, slope.y).mul(faces.y.max(0.35)))) : facing;
        material.normalNode = (shade ? shade.toView(bent) : T.cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize());
        const fresh = shade ? shade.colour({ depth: deep }) : vec3(0.90, 0.92, 0.95), white = marks ? mix(fresh, shade.uniforms.crushed.mul(shade.uniforms.deep), marks.z.max(0)) : fresh;
        // (its underside, seen from below at the eaves, is a dark blue line, as on the sheet)
        material.colorNode = vec4((snow?.echo ? white.mul(snow.echo) : white).mul(mix(vec3(0.36, 0.40, 0.45), vec3(1), T.smoothstep(-0.45, -0.05, faces.y))), 1);
        // Around the viewer lies the sheet itself. What is too narrow for it wears its cap there as well.
        const sheet = snow?.near ? snow.near(T.positionWorld.xz) : float(0); material.maskNode = sheet.lessThan(0.985).or(varying(side.w).lessThan(0.24));
        shade?.light(material, { mean: true, glints: false });
        return material;
    };
    function* build() {
        object.updateMatrixWorld(true);
        // (worked out upright and in metres, also when the group itself is scaled or lies on its side: a model drawn in centimetres, or with z up)
        const from = object.matrixWorld.clone().invert(), plain = Math.abs(object.matrixWorld.elements[5] - 1) < 1e-4 && Math.abs(object.matrixWorld.determinant() - 1) < 1e-3;
        const home = plain ? object.matrixWorld.clone() : new T.Matrix4().setPosition(new T.Vector3().setFromMatrixPosition(object.matrixWorld)), into = home.clone().invert(), meshes = [], cover = coverOf(), out = { position: [], side: [], row: [], lean: [], index: [] };
        object.traverseVisible((o) => { if (o.isMesh && o.geometry?.attributes.position && solid(o)) meshes.push(o); });
        for (const o of meshes) yield* triangles(T, o, into, (a, b, c, up) => { if (Math.abs(up) > 0.05) cover.add(a, b, c); });
        for (const o of meshes) if (!skips(o)) {
            const first = out.index.length, last = o.matrixWorld.clone(); yield* capsOn(T, o, into, cover, out);
            if (out.index.length > first) parts.push({ o, first, count: out.index.length - first, then: new T.Matrix4().multiplyMatrices(from, last), last, here: true, own: null });
        }
        if (gone || !out.index.length) return;
        const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(out.position, 3)); g.setAttribute('capSide', new T.Float32BufferAttribute(out.side, 4)); g.setAttribute('capRow', new T.Float32BufferAttribute(out.row, 4)); g.setAttribute('capLean', new T.Float32BufferAttribute(out.lean, 4));
        g.setIndex(out.position.length / 3 > 65535 ? new T.Uint32BufferAttribute(out.index, 1) : new T.Uint16BufferAttribute(out.index, 1)); g.computeBoundingSphere(); g.boundingSphere.radius += 1;
        mesh = new T.Mesh(g, early.material); mesh.name = 'snow caps'; mesh.castShadow = false; mesh.receiveShadow = true; mesh.visible = false;
        mesh.matrixAutoUpdate = false; mesh.matrix.multiplyMatrices(from, home); mesh.matrixWorldNeedsUpdate = true;
        Object.assign(mesh.userData, nothing); object.add(mesh); Object.assign(stats, { triangles: out.index.length / 3, corners: out.position.length / 3 });
    }
    const stands = (o) => { for (let p = o; p; p = p.parent) { if (!p.visible) return false; if (p === object) return true; } return false; };
    const same = (a, b) => { for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > 2e-4) return false; return true; };
    /** The snow of what has moved or gone becomes a body of its own, which goes where that thing goes. Most frames nothing has moved. */
    const follow = (lies) => {
        back.identity(); let known = false;
        for (const p of parts) {
            const here = stands(p.o); if (here !== p.here || !p.o.matrixWorld.equals(p.last)) {
                if (!known) { back.copy(object.matrixWorld).invert(); known = true; }
                p.here = here; p.last.copy(p.o.matrixWorld); now.multiplyMatrices(back, p.last);          // (the whole house may move, that is no matter)
                if (!p.own && here && same(now, p.then)) continue;
                if (!p.own) {
                    const g = new T.BufferGeometry(), all = mesh.geometry.index; for (const name of ['position', 'capSide', 'capRow', 'capLean']) g.setAttribute(name, mesh.geometry.attributes[name]);
                    g.setIndex(new T.BufferAttribute(all.array.slice(p.first, p.first + p.count), 1)); g.boundingSphere = mesh.geometry.boundingSphere;
                    all.array.fill(all.array[p.first], p.first, p.first + p.count); all.needsUpdate = true;          // (triangles without area)
                    p.own = new T.Mesh(g, early.material); p.own.name = 'snow caps on the move'; p.own.receiveShadow = true; p.own.matrixAutoUpdate = false; Object.assign(p.own.userData, nothing); object.add(p.own); p.back = p.then.clone().invert().multiply(mesh.matrix);
                }
                p.own.matrix.multiplyMatrices(now, p.back); p.own.matrixWorldNeedsUpdate = true;
            }
            if (p.own) p.own.visible = lies && p.here;
        }
    };
    const nothing = { snowSurface: true, noSnow: true, noRainOcclusion: true, noSupportCheck: true, noWet: true };
    // (all buildings of a snow wear the same material, as all plants do: its shader is written once)
    const skin = snow?.capSkin ?? { worn: 0, material: materialOf() }; skin.worn++; if (snow) snow.capSkin = skin;
    // One corner of it stands ready from the start, so that its shader is compiled with all the others and not in the first snow.
    const early = (() => { const g = new T.BufferGeometry(); for (const [name, size] of [['position', 3], ['capSide', 4], ['capRow', 4], ['capLean', 4]]) g.setAttribute(name, new T.Float32BufferAttribute(new Float32Array(size * 3), size)); g.setIndex(new T.Uint16BufferAttribute([0, 1, 2], 1)); const m = new T.Mesh(g, skin.material); m.receiveShadow = true; m.visible = false; m.frustumCulled = false; Object.assign(m.userData, nothing); object.add(m); return m; })();
    return {
        stats, get early() { return mesh ? [] : [early]; }, get meshes() { return mesh ? [mesh, ...parts.flatMap((p) => p.own ?? [])] : []; }, get built() { return built; },
        /** With a time it goes on building for some milliseconds; without one, or when deep snow lies at once, to the end. */
        update(dt) {
            const lies = depth.value > 0.02; if (gone) return;
            if (lies && !built) {
                const began = performance.now(), whole = dt === undefined || (!work && depth.value > 0.05); let done; work ??= build();
                do done = work.next().done; while (!done && (whole || performance.now() - began < 3));
                stats.milliseconds += performance.now() - began; if (done) { built = true; early.removeFromParent(); }
            }
            if (mesh) mesh.visible = lies; if (mesh && built && (lies || shown)) follow(lies); shown = lies;
            // (whoever gave the snow on the ground the light of the sky may not have met this one)
            const { material } = early, ground = snow?.surface?.material; if (lies && ground?.envMap && !material.envMap) { material.envMap = ground.envMap; material.envMapIntensity = ground.envMapIntensity; material.needsUpdate = true; }
        },
        dispose() { gone = true; for (const m of [mesh, early, ...parts.map((p) => p.own)]) { m?.removeFromParent(); m?.geometry.dispose(); } if (--skin.worn === 0) { skin.material.dispose(); if (snow?.capSkin === skin) snow.capSkin = null; } mesh = null; parts.length = 0; },
    };
}
