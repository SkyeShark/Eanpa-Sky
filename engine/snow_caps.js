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
const LEVEL = 0.72;                 // how far up a face looks for snow to lie on it
// The section of a rim: how much of the overhang and how much of the round part a row lies out, how high it lies, how far it faces out.
// The last row (its first number below nothing) lies farther in and is the border of the lid.
const ROWS = [[0, -0.05, 0, 0.6], [1, 0, 0.24, 1], [0.8, -0.10, 0.62, 0.86], [0, -0.50, 0.91, 0.42], [0, -1, 1, 0], [-1, 0, 1, 0]], LID = ROWS.length - 1;

/** Which places lie under something: a chart of all that is built, seen from above. */
function coverOf(size = 1) {
    const cells = new Map(), list = [];
    return {
        add(a, b, c) {
            const area = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x); if (Math.abs(area) < 1e-6) return;
            const n = list.push([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, area]) - 1;
            for (let i = Math.floor(Math.min(a.x, b.x, c.x) / size); i <= Math.floor(Math.max(a.x, b.x, c.x) / size); i++) for (let j = Math.floor(Math.min(a.z, b.z, c.z) / size); j <= Math.floor(Math.max(a.z, b.z, c.z) / size); j++) { const k = i * 65536 + j, cell = cells.get(k); if (cell) cell.push(n); else cells.set(k, [n]); }
        },
        /** does anything lie more than a hand above this place? */
        over(x, y, z) {
            for (const n of cells.get(Math.floor(x / size) * 65536 + Math.floor(z / size)) ?? []) {
                const [ax, ay, az, bx, by, bz, cx, cy, cz, area] = list[n], v = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / area, w = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / area;
                if (v >= -1e-4 && w >= -1e-4 && v + w <= 1.0002 && ay + (by - ay) * v + (cy - ay) * w > y + 0.08) return true;
            }
            return false;
        },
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

/** All that lies on one mesh, added to `out` ({ position, side, row, index }). */
export function* capsOn(T, mesh, into, cover, out) {
    const byCopy = new Map();
    yield* triangles(T, mesh, into, (a, b, c, up, area, copy) => { if (up >= LEVEL) { if (!byCopy.has(copy)) byCopy.set(copy, []); byCopy.get(copy).push({ v: [a, b, c], up, area }); } });
    for (const faces of byCopy.values()) {
        // corners that lie in the same place are one; faces that share an edge and lean alike are one patch
        const spots = new Map(), idOf = (v) => { const k = `${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`; let q = spots.get(k); if (!q) spots.set(k, q = { v, edges: [] }); return q; };
        const edges = new Map(), names = new Map(), nameOf = (q) => { if (!names.has(q)) names.set(q, names.size); return names.get(q); };
        for (const f of faces) {
            f.at = f.v.map(idOf); f.group = f;
            for (let i = 0; i < 3; i++) { const q = f.at[i], r = f.at[(i + 1) % 3], a = nameOf(q), b = nameOf(r), k = a < b ? a * 1e6 + b : b * 1e6 + a, e = edges.get(k); if (e) e.faces.push(f); else edges.set(k, { from: q, to: r, faces: [f] }); }
        }
        const top = (f) => { while (f.group !== f) f = f.group = f.group.group; return f; };
        for (const { faces: [f, g] } of edges.values()) if (g && Math.abs(Math.acos(Math.min(1, f.up)) - Math.acos(Math.min(1, g.up))) < 0.4) top(f).group = top(g);
        const patches = new Map(); for (const f of faces) { const t = top(f); if (!patches.has(t)) patches.set(t, { faces: [], border: [] }); patches.get(t).faces.push(f); }
        for (const e of edges.values()) if (e.faces.length === 1 || top(e.faces[0]) !== top(e.faces[1])) for (const f of new Set(e.faces)) patches.get(top(f)).border.push(e);
        for (const { faces: own, border } of patches.values()) {
            const long = border.reduce((sum, e) => sum + e.from.v.distanceTo(e.to.v), 0), area = own.reduce((sum, f) => sum + f.area, 0), width = 2 * area / Math.max(long, 1e-6);
            if (width < LEAST) continue;
            // Which edges are free? The sky sees the place, and it goes down beyond it. Where a wall rises there the snow lies against it.
            const seat = new Map(); let free = 0;
            for (const e of border) {
                const f = own.find((q) => q.at.includes(e.from) && q.at.includes(e.to)); if (!f) continue;
                const i = f.at.indexOf(e.from), ahead = f.at[(i + 1) % 3] === e.to ? 1 : -1, x = (e.to.v.x - e.from.v.x) * ahead, z = (e.to.v.z - e.from.v.z) * ahead, l = Math.hypot(x, z); if (l < 1e-4) continue;
                const n = [-z / l, x / l], mx = (e.from.v.x + e.to.v.x) / 2, my = (e.from.v.y + e.to.v.y) / 2, mz = (e.from.v.z + e.to.v.z) / 2;
                const inside = cover.over(mx - n[0] * 0.03, my, mz - n[1] * 0.03), beyond = cover.over(mx + n[0] * 0.06, my, mz + n[1] * 0.06), rim = !inside && !beyond ? 1 : 0;
                if (rim) free++; for (const q of [e.from, e.to]) { if (!seat.has(q)) seat.set(q, []); seat.get(q).push({ n, rim }); } if (rim) { (own.rims ??= []).push({ from: ahead > 0 ? e.from : e.to, to: ahead > 0 ? e.to : e.from, n }); }
            }
            if (!free) continue;
            // how far a corner of the lid draws in: as far as both of its edges ask
            const drawn = new Map(); for (const [q, list] of seat) {
                const [a, b] = [list[0], list[1] ?? list[0]], det = a.n[0] * b.n[1] - a.n[1] * b.n[0]; let m;
                if (Math.abs(det) < 0.2) { const w = (a.rim + b.rim) / 2, x = a.n[0] + b.n[0], z = a.n[1] + b.n[1], l = Math.hypot(x, z) || 1; m = [x / l * w, z / l * w]; }
                else m = [(a.rim * b.n[1] - b.rim * a.n[1]) / det, (b.rim * a.n[0] - a.rim * b.n[0]) / det];
                const l = Math.hypot(...m); if (l > 2.2) m = m.map((v) => v / l * 2.2); drawn.set(q, m);
            }
            // A rounded or bevelled top has corners close behind its edge. They draw in with it, as far as the rim reaches, or the lid
            // would stick out over the round rim as a flat plate with a dark slit below.
            const reach = Math.min(width * 0.42, 1.2), all = new Set(own.flatMap((f) => f.at)); let asked = 0;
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
            const wide = width * 0.42, most = width * 1.3, corner = (x, y, z, side, row) => { out.position.push(x, y, z); out.side.push(side[0], side[1], wide, most); out.row.push(...row); return out.position.length / 3 - 1; };
            const lid = new Map(); for (const f of own) {
                const spot = f.at.map((q) => q.v); if ([[1 / 3, 1 / 3], [0.98, 0.01], [0.01, 0.98], [0.01, 0.01]].every(([v, w]) => cover.over(spot[0].x + (spot[1].x - spot[0].x) * v + (spot[2].x - spot[0].x) * w, spot[0].y + (spot[1].y - spot[0].y) * v + (spot[2].y - spot[0].y) * w, spot[0].z + (spot[1].z - spot[0].z) * v + (spot[2].z - spot[0].z) * w))) continue;
                out.index.push(...f.at.map((q) => { if (!lid.has(q)) lid.set(q, corner(q.v.x, q.v.y, q.v.z, drawn.get(q) ?? [0, 0], ROWS[LID])); return lid.get(q); }));
            }
            for (const { from, to, n } of own.rims ?? []) {
                const l = from.v.distanceTo(to.v), parts = Math.max(1, Math.ceil(l / STEP)), first = out.position.length / 3, a = drawn.get(from), b = drawn.get(to);
                // (the inner border of the rim lies on the straight line between two corners of the lid, or a slit would open between them where only one part of an edge is free)
                for (let i = 0; i <= parts; i++) for (const row of ROWS) { const k = i / parts, between = row === ROWS[LID] ? [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] : n; corner(from.v.x + (to.v.x - from.v.x) * k, from.v.y + (to.v.y - from.v.y) * k, from.v.z + (to.v.z - from.v.z) * k, i === 0 ? a : i === parts ? b : between, row); }
                for (let i = 0; i < parts; i++) for (let r = 0; r < ROWS.length - 1; r++) { const q = first + i * ROWS.length + r, w = q + ROWS.length; out.index.push(q, w, w + 1, q, w + 1, q + 1); }
            }
        }
        yield;
    }
}

export function capBuilding(T, object, { snow, except = null } = {}) {
    const shade = snow?.shading ?? null, depth = snow?.uniforms?.depth ?? T.uniform(0), stats = { triangles: 0, corners: 0, milliseconds: 0 };
    const { float, vec3, vec4, attribute, varying, mix, min, normalize } = T;
    const skips = (o) => o.userData.noSnowCap || o.userData.noSnow || o.userData.snowSurface || except?.(o) || (Array.isArray(o.material) ? o.material[0] : o.material)?.userData?.noSnow;
    let mesh = null, work = null, built = false, gone = false, shown = false;
    // Which corners lie on which mesh, and where that one stood: { o, first, count, then, last, own }
    const parts = [], back = new T.Matrix4(), now = new T.Matrix4();

    const materialOf = () => {
        const material = new T.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.92, side: T.DoubleSide }); material.name = 'snow on what is built';
        const side = attribute('capSide', 'vec4'), row = attribute('capRow', 'vec4'), deep = varying(min(depth, side.w));
        material.positionNode = T.Fn(() => {
            const d = min(depth, side.w).toVar(), base = T.positionGeometry, world = T.modelWorldMatrix.mul(vec4(base, 1)).xz.toVar(), lid = row.x.lessThan(-0.5);
            // (a rim is no moulding: along the wall it swells and sinks, and draws back here and there. The lid's own border stays where it is, or a gap would open)
            const slow = shade ? shade.noise(world.div(2.7), float(42)).x.sub(0.5) : float(0), quick = shade ? shade.noise(world.div(0.83), float(41)).x.sub(0.5) : float(0);
            const round = row.x.mul(min(d.mul(0.20), 0.045)).add(row.y.mul(min(d.mul(0.70), side.z.mul(0.6)))).add(quick.mul(min(d.mul(0.22), 0.05))), reach = T.select(lid, min(side.z, 1.2).negate(), round);
            const high = row.z.mul(d).mul(T.select(lid, float(1), slow.mul(0.34).add(quick.mul(0.12)).add(1)));
            return base.add(vec3(side.x.mul(reach), T.select(row.z.lessThan(0.001), float(-0.012), high), side.y.mul(reach)));
        })();
        const out = varying(T.transformDirection(vec3(side.x, 0, side.y).add(vec3(0, 1e-4, 0)), T.modelWorldMatrix)), faces = varying(T.vec2(row.w, T.select(row.z.lessThan(0.001), float(-0.6), T.sqrt(float(1).sub(row.w.mul(row.w)).max(0)))));
        const flat = T.positionWorld.xz.add(out.xz.mul(T.positionWorld.y.mul(0.7))), relief = shade ? shade.relief(flat, shade.pixelMean(), float(0), float(0)).toVar() : null;
        const facing = normalize(vec3(out.x.mul(faces.x), faces.y, out.z.mul(faces.x)).add(vec3(0, 1e-3, 0))).toVar();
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
        object.updateMatrixWorld(true); const into = new T.Matrix4().copy(object.matrixWorld).invert(), meshes = [], cover = coverOf(), out = { position: [], side: [], row: [], index: [] };
        object.traverseVisible((o) => { if (o.isMesh && o.geometry?.attributes.position && !o.userData.snowSurface) meshes.push(o); });
        for (const o of meshes) yield* triangles(T, o, into, (a, b, c, up) => { if (Math.abs(up) > 0.05) cover.add(a, b, c); });
        for (const o of meshes) if (!skips(o)) {
            const first = out.index.length, last = o.matrixWorld.clone(); yield* capsOn(T, o, into, cover, out);
            if (out.index.length > first) parts.push({ o, first, count: out.index.length - first, then: new T.Matrix4().multiplyMatrices(into, last), last, here: true, own: null });
        }
        if (gone || !out.index.length) return;
        const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(out.position, 3)); g.setAttribute('capSide', new T.Float32BufferAttribute(out.side, 4)); g.setAttribute('capRow', new T.Float32BufferAttribute(out.row, 4));
        g.setIndex(out.position.length / 3 > 65535 ? new T.Uint32BufferAttribute(out.index, 1) : new T.Uint16BufferAttribute(out.index, 1)); g.computeBoundingSphere(); g.boundingSphere.radius += 1;
        mesh = new T.Mesh(g, early.material); mesh.name = 'snow caps'; mesh.castShadow = false; mesh.receiveShadow = true; mesh.visible = false;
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
                    const g = new T.BufferGeometry(), all = mesh.geometry.index; for (const name of ['position', 'capSide', 'capRow']) g.setAttribute(name, mesh.geometry.attributes[name]);
                    g.setIndex(new T.BufferAttribute(all.array.slice(p.first, p.first + p.count), 1)); g.boundingSphere = mesh.geometry.boundingSphere;
                    all.array.fill(all.array[p.first], p.first, p.first + p.count); all.needsUpdate = true;          // (triangles without area)
                    p.own = new T.Mesh(g, early.material); p.own.name = 'snow caps on the move'; p.own.receiveShadow = true; p.own.matrixAutoUpdate = false; Object.assign(p.own.userData, nothing); object.add(p.own); p.back = p.then.clone().invert();
                }
                p.own.matrix.multiplyMatrices(now, p.back); p.own.matrixWorldNeedsUpdate = true;
            }
            if (p.own) p.own.visible = lies && p.here;
        }
    };
    const nothing = { snowSurface: true, noSnow: true, noRainOcclusion: true, noSupportCheck: true, noWet: true };
    // One corner of it stands ready from the start, so that its shader is compiled with all the others and not in the first snow.
    const early = (() => { const g = new T.BufferGeometry(); for (const [name, size] of [['position', 3], ['capSide', 4], ['capRow', 4]]) g.setAttribute(name, new T.Float32BufferAttribute(new Float32Array(size * 3), size)); g.setIndex(new T.Uint16BufferAttribute([0, 1, 2], 1)); const m = new T.Mesh(g, materialOf()); m.receiveShadow = true; m.visible = false; m.frustumCulled = false; Object.assign(m.userData, nothing); object.add(m); return m; })();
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
        dispose() { gone = true; for (const m of [mesh, early, ...parts.map((p) => p.own)]) { m?.removeFromParent(); m?.geometry.dispose(); } early.material.dispose(); mesh = null; parts.length = 0; },
    };
}
