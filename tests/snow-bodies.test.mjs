import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {diskLoader, loadPlants} from './fixtures/real-plants.mjs';
import {clumpsOf, HIDDEN, loavesOf, lumpsOn} from '../engine/snow_bodies.js';
import {dressPlant} from '../engine/snow_on_plants.js';
import {snowShading} from '../engine/snow_shading.js';
import {makeLaidSnow, modelOf} from '../src/laid_snow.js';

const all = work => { let r; do r = work.next(); while (!r.done); return r.value; };
const corner = (b, i) => [0, 1, 2].map(c => b.rest[i * 3 + c] + b.way[i * 3 + c]);
/** Edges that do not lie between two faces, above the border that frays out on the bark: somebody could look in there. */
const holes = ({index, lie, rest, way}) => {
    // (corners in one place are one: what joins two lumps has some of its own)
    const places = new Map(), one = i => { const key = [0, 1, 2].map(c => Math.round((rest[i * 3 + c] + way[i * 3 + c]) * 1e5)).join(); if (!places.has(key)) places.set(key, i); return places.get(key); };
    const faces = new Map(); for (let f = 0; f < index.length; f += 3) for (let k = 0; k < 3; k++) { const a = one(index[f + k]), b = one(index[f + (k + 1) % 3]), key = Math.min(a, b) * 1e6 + Math.max(a, b); faces.set(key, (faces.get(key) ?? 0) + 1); }
    let n = 0; for (const [key, many] of faces) if (many % 2 && Math.min(lie[Math.floor(key / 1e6) * 4 + 1], lie[key % 1e6 * 4 + 1]) > HIDDEN) n++; return n;
};
/** The upper side of round boughs, as points: each from a to b, r thick. */
const boughs = list => {
    const out = [], up = new T.Vector3(0, 1, 0); for (const [from, to, r] of list) {
        const a = new T.Vector3(...from), b = new T.Vector3(...to), way = b.clone().sub(a), long = way.length(), side = new T.Vector3().crossVectors(way, up).normalize(), top = new T.Vector3().crossVectors(side, way).normalize();
        for (let s = 0; s <= long; s += 0.014) for (let t = -1.15; t <= 1.15; t += 0.014 / r) out.push(...a.clone().addScaledVector(way, s / long).addScaledVector(side, Math.sin(t) * r).addScaledVector(top, Math.cos(t) * r));
    } return Float32Array.from(out);
};

test('a loaf follows its bough: closed, as wide as what carries it, half as high as wide, level and up a slope', () => {
    for (const rise of [0, 0.5, 1]) {
        const r = 0.11, points = boughs([[[-1, 2 - rise, 0], [1, 2 + rise, 0], r]]), b = all(loavesOf(points)); assert.equal(holes(b), 0, `rise ${rise}`);
        let left = 0, right = 0, high = 0, n = 0; const tops = new Map();
        for (let i = 0; i < b.rest.length / 3; i++) { const [x, y, z] = corner(b, i); if (Math.abs(x) > 0.7) continue; left = Math.min(left, z); right = Math.max(right, z); if (Math.abs(z) < 0.03) { const h = y - (2 + x * rise) - r * Math.hypot(1, rise); high += h; n++; const k = Math.round(x / 0.1); tops.set(k, Math.max(tops.get(k) ?? 0, h)); } }
        const wide = right - left; high = [...tops.values()].reduce((s, h) => s + h, 0) / tops.size;
        assert.ok(wide > r * 1.5 && wide < r * 2.7, `${wide.toFixed(3)} m wide on a bough of ${r * 2} (rise ${rise})`); assert.ok(high / wide > 0.3 && high / wide < 0.75, `${(high / wide).toFixed(2)} of its width high (rise ${rise})`);
        for (const [k, h] of tops) assert.ok(h > high * 0.6 && h < high * 1.5, `even: ${h.toFixed(3)} at ${k / 10}, ${high.toFixed(3)} on the mean`);
    }
});

test('a loaf is round: hardly two of its faces above the border meet in a sharp edge, wherever the lattice falls', () => {
    const turns = []; for (const by of [0, 0.01, 0.02, 0.03]) {
        const b = all(loavesOf(boughs([[[-1 + by, 2, by], [1 + by, 2.6, 0.2 + by], 0.11]]))), of = new Map(), normal = f => { const [p, q, r] = [0, 1, 2].map(k => new T.Vector3(...corner(b, b.index[f + k]))); return q.sub(p).cross(r.sub(p)).normalize(); };
        for (let f = 0; f < b.index.length; f += 3) for (let k = 0; k < 3; k++) { const i = b.index[f + k], j = b.index[f + (k + 1) % 3], key = Math.min(i, j) * 1e6 + Math.max(i, j); (of.get(key) ?? of.set(key, []).get(key)).push(f); }
        for (const [key, pair] of of) if (pair.length === 2 && Math.min(b.lie[Math.floor(key / 1e6) * 4 + 1], b.lie[key % 1e6 * 4 + 1]) >= 0.8) turns.push(normal(pair[0]).angleTo(normal(pair[1])) * 180 / Math.PI);
    }
    turns.sort((p, q) => p - q); assert.ok(turns.length > 4000); assert.ok(turns[Math.floor(turns.length * 0.95)] < 34, `19 of 20 edges turn less than ${turns[Math.floor(turns.length * 0.95)].toFixed(0)} degrees`);
    assert.ok(turns.filter(v => v > 50).length < turns.length * 0.01, `${turns.filter(v => v > 50).length} of ${turns.length} turn by more than 50 degrees`); assert.ok(turns[turns.length - 1] < 80, `${turns[turns.length - 1].toFixed(0)} degrees`);
});

test('a twig three centimetres thick carries a loaf too, wherever the lattice falls, and a lower one than a bough does', () => {
    for (const [z, turn] of [[0, 0.2], [0.02, 0.2], [0.01, 1.2]]) {
        const of = r => { const b = all(loavesOf(boughs([[[-1, 2, z], [1, 2.3, z + turn], r]]))), along = new Set(); let high = 0; for (const i of new Set(b?.index)) { const [x, y] = corner(b, i); along.add(Math.round(x / 0.05)); high = Math.max(high, y - 2.15 - x * 0.15 - r); } return [along.size * 0.05, high]; }, [twig, low] = of(0.015), [bough, high] = of(0.1);
        assert.ok(twig > 1.4, `${twig.toFixed(2)} m of 2 m`); assert.ok(low > 0.03 && low < high * 0.75, `${low.toFixed(3)} m high, on a bough ${high.toFixed(3)}`); assert.ok(bough > 1.9);
    }
});

test('in a fork nothing looks out below the loaf: no tongue down the flank, where the band of one limb begins under that of the other', () => {
    // the second limb begins inside of the first, 20 cm below its back and a little to its side
    const points = boughs([[[0.05, 2.05, 0], [1.2, 2.65, 0], 0.14], [[0.35, 1.98, -0.1], [-0.7, 2.6, -0.1], 0.12]]), b = all(loavesOf(points)); assert.equal(holes(b), 0); let low = 0;
    for (const i of new Set(b.index)) { if (b.lie[i * 4 + 1] < 0.5) continue; const [x, y, z] = corner(b, i); for (let k = 0; k < points.length; k += 3) if (Math.hypot(points[k] - x, points[k + 2] - z) < 0.025) low = Math.max(low, points[k + 1] - y); }
    assert.ok(low < 0.2, `snow ${(low * 100).toFixed(0)} cm below the back of a bough`);
});

test('snow in a fork is one body and runs into the limb that stands upright there', () => {
    const points = boughs([[[0, 2, 0], [1.2, 2.5, 0], 0.1], [[0, 2, 0], [-0.9, 2.7, 0.3], 0.1]]), wall = (x, y, z) => Math.hypot(x, z) < 0.1 && y > 2, b = all(loavesOf(points, {wall})); assert.equal(holes(b), 0);
    // everything hangs together
    const of = Array.from({length:b.rest.length / 3}, (_, i) => i), root = i => { while (of[i] !== i) i = of[i] = of[of[i]]; return i; }; for (let f = 0; f < b.index.length; f += 3) { of[root(b.index[f + 1])] = root(b.index[f]); of[root(b.index[f + 2])] = root(b.index[f]); }
    const sizes = new Map(); for (const i of b.index) sizes.set(root(i), (sizes.get(root(i)) ?? 0) + 1); assert.ok(Math.max(...sizes.values()) > b.index.length * 0.98, 'one body');
    let middle = 0; for (let i = 0; i < b.rest.length / 3; i++) { const [x, y, z] = corner(b, i); if (Math.hypot(x, z) < 0.06) middle = Math.max(middle, y); } assert.ok(middle > 2.16, `${middle.toFixed(2)} m in the fork`);
});

test('in thin snow a loaf is a narrow back that grows to all sides, no flat sheet as wide as in deep snow, and nothing in it tears', () => {
    // a cushion of leaves, half a metre long and a quarter wide, with a bay in its side
    const points = []; for (let x = -0.25; x <= 0.25; x += 0.02) for (let z = -0.125; z <= 0.125; z += 0.02) if (Math.hypot(x - 0.05, z - 0.14) > 0.07) points.push(x, 1 + 0.03 * Math.cos(x * 5), z);
    const {rest, way, lie, index} = all(loavesOf(Float32Array.from(points))), area = laid => { const cells = new Set(), at = i => [rest[i * 3] + way[i * 3] * laid, rest[i * 3 + 2] + way[i * 3 + 2] * laid]; let long = 0; for (let t = 0; t < index.length; t += 3) { const v = [index[t], index[t + 1], index[t + 2]]; if (Math.max(...v.map(i => lie[i * 4])) * laid < 0.01) continue; const q = v.map(at); for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) long = Math.max(long, Math.hypot(q[i][0] - q[j][0], q[i][1] - q[j][1])); for (let i = 0; i <= 6; i++) for (let j = 0; i + j <= 6; j++) cells.add([0, 1].map(k => Math.round((q[0][k] * (1 - (i + j) / 6) + q[1][k] * i / 6 + q[2][k] * j / 6) / 0.012)).join()); } return {size:cells.size, long}; };
    const deep = area(1), few = area((0.03 / 0.25) ** 0.7), some = area((0.10 / 0.25) ** 0.7); assert.ok(few.size < deep.size * 0.72, `3 cm of snow cover ${(few.size / deep.size * 100).toFixed(0)} % of what 25 cm do`); assert.ok(some.size > few.size && some.size < deep.size, 'and it grows evenly'); assert.ok(few.long < deep.long + 0.05, `a face ${(few.long * 100).toFixed(0)} cm long`);
});

test('nothing lies on steep wood, and a loaf ends there without a step', () => {
    const b = all(loavesOf(boughs([[[0, 1, 0], [0.5, 1.5, 0], 0.1], [[0.5, 1.5, 0], [0.75, 2.6, 0], 0.1]]))); assert.equal(holes(b), 0); let high = 0; for (const i of b.index) high = Math.max(high, corner(b, i)[1]); assert.ok(high > 1.55 && high < 2.1, `up to ${high.toFixed(2)} m`);
    assert.equal(all(loavesOf(new Float32Array(0))), null);
});

test('among leaves lie single round lumps, the same ones at every distance, on a flower as on blades', () => {
    const dome = []; for (let x = -0.28; x <= 0.28; x += 0.014) for (let z = -0.28; z <= 0.28; z += 0.014) if (Math.hypot(x, z) < 0.28) dome.push(x, 3 - 1.4 * (x * x + z * z), z);
    const points = Float32Array.from(dome), lies = all(lumpsOn(points)), low = all(lumpsOn(points, {held:() => false})); assert.ok(lies.length > 6 && lies.length < 26, `${lies.length} lumps on a head`); assert.equal(low.length, lies.length);
    lies.forEach((o, i) => assert.ok(o.y > low[i].y + 0.02, 'blades carry it higher than a flower does')); for (const o of low) assert.ok(o.y - o.tall < 3, 'it touches what it lies on');
    for (const [cell, least, most] of [[0.042, 0, 3200], [0.07, 0.2, 1400], [0.082, 0.5, 900]]) { const b = all(clumpsOf(lies, {cell, least})); assert.equal(holes(b), 0); assert.ok(b.index.length / 3 < most, `${b.index.length / 3} triangles`); for (let i = 1; i < b.lie.length; i += 4) assert.ok(b.lie[i] > 0.6, 'whole below as well'); }
    // with little snow every lump is a small one in its own place, and nothing spans from one to the next
    const b = all(clumpsOf(lies)), thin = (i) => [0, 1, 2].map(c => b.rest[i * 3 + c] + b.way[i * 3 + c] * 0.15); let joints = 0;
    for (let f = 0; f < b.index.length; f += 3) { const p = [0, 1, 2].map(k => thin(b.index[f + k])), long = Math.max(...[0, 1, 2].map(k => Math.hypot(...p[k].map((v, c) => v - p[(k + 1) % 3][c])))); if (long < 0.02) continue; joints++; for (let k = 0; k < 3; k++) assert.ok(b.lie[b.index[f + k] * 4] * 0.15 < 0.004, 'what spans is not drawn'); } assert.ok(joints > 0);
});

test('no lump hangs in the air: what carries it is about as wide as itself, and beside wood there is only the loaf', () => {
    // flat things of different width, sixteen of each, wherever the lattice falls
    const lumpsUpon = (wide, more = {}) => { let n = 0; for (let i = 0; i < 16; i++) { const out = [], x0 = i * 1.37, z0 = i * 0.73; for (let x = -wide / 2; x <= wide / 2 + 1e-6; x += 0.012) for (let z = -wide / 2; z <= wide / 2 + 1e-6; z += 0.012) out.push(x0 + x, 2, z0 + z); n += all(lumpsOn(Float32Array.from(out), more)).length; } return n; };
    assert.equal(lumpsUpon(0.02), 0, 'on the tip of a fruit'); assert.equal(lumpsUpon(0.05), 0, 'on a bud'); assert.ok(lumpsUpon(0.16) > 10, `${lumpsUpon(0.16)} on sixteen flower heads`); assert.ok(lumpsUpon(0.5) > 60); assert.equal(lumpsUpon(0.5, {wood:() => true}), 0);
});

test('a crown of leaves from anywhere wears closed bodies too, on its boughs and with gaps between them, and leaves nothing else', () => {
    // (three boughs, each a cloud of merged leaf cards two hands high; no foot of a leaf at its own origin, so these are no sprays)
    const at = [], uv = [], index = []; let n = 0; const rnd = k => { const s = Math.sin(k * 127.1 + 11.3) * 43758.5453; return s - Math.floor(s); };
    for (const [turn, y] of [[0, 1.6], [2.1, 2], [4.2, 2.4]]) for (let i = 0; i < 260; i++) {
        const far = 0.3 + 1.3 * rnd(n), side = (rnd(n + 0.31) - 0.5) * 0.7, middle = new T.Vector3(far, y + 0.2 * far + (rnd(n + 0.57) - 0.5) * 0.18, side).applyAxisAngle(new T.Vector3(0, 1, 0), turn), q = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2 + (rnd(n + 0.71) - 0.5) * 1.2, rnd(n + 0.83) * 6.28, 0, 'YXZ')), base = at.length / 3;
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { at.push(...new T.Vector3(u * 0.07, v * 0.09, 0).applyQuaternion(q).add(middle)); uv.push((u + 1) / 2, (v + 1) / 2); } index.push(base, base + 1, base + 2, base, base + 2, base + 3); n++;
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(at, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(at.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(index);
    const root = new T.Group(); root.add(new T.Mesh(g, new T.MeshStandardNodeMaterial({alphaTest:0.4, side:T.DoubleSide}))); const handle = dressPlant(T, root, {snow:{uniforms:{depth:T.uniform(0.25)}, shading:snowShading(T)}}); handle.update();
    assert.deepEqual(handle.meshes.map(m => m.name), ['snow bodies']); const own = handle.meshes[0].geometry, of = name => own.attributes[name].array, body = {rest:of('position'), way:of('snowWay'), lie:of('snowLie'), index:own.index.array}, normal = of('normal');
    assert.equal(holes(body), 0); let below = 0, high = 0; for (let i = 0; i < normal.length; i += 3) { if (normal[i + 1] < -0.3) below++; high = Math.max(high, body.way[i + 1]); assert.ok(body.rest[i + 1] > 1.4 && body.rest[i + 1] < 3.1, `${body.rest[i + 1]} m up`); }
    assert.ok(below / (normal.length / 3) > 0.1, 'it is round below as well'); assert.ok(high > 0.05 && high < 0.3, `${high} m thick`);
    // (seen from above: how much of the boughs it covers)
    const cells = list => { const s = new Set(); for (let i = 0; i < list.length; i += 3) s.add(Math.floor(list[i] / 0.1) + ',' + Math.floor(list[i + 2] / 0.1)); return s.size; }, share = cells(body.rest) / cells(at);
    assert.ok(share > 0.4 && share < 1.05, `${share.toFixed(2)} of the crown`); assert.ok(own.index.count / 3 < 16000, `${own.index.count / 3} triangles`); handle.dispose(); assert.equal(root.children.length, 1);
});

test('a stone wears a closed cushion on its upper side, as thick on a large copy as on a small one, and it lies on the copies that are shown', async () => {
    const {scene} = await diskLoader().loadAsync('assets/terrain/Desert_rock_chunks_12_pieces_runtime_2k_lods.glb'); scene.updateMatrixWorld(true); const pieces = []; scene.traverse(o => { const m = /^DesertRockPiece(\d\d)_LOD(\d)$/.exec(o.name); if (m) (pieces[+m[1]] ??= [])[+m[2]] = o.geometry.clone().applyMatrix4(o.matrixWorld); });
    const into = new T.Group(), shown = pieces.map(p => p.map(() => [])), snow = {uniforms:{depth:T.uniform(0.25)}, shading:snowShading(T), depth:0.25, near:() => T.float(0), dressPlant:(object, options) => dressPlant(T, object, {snow, ...options})};
    const at = (x, size) => new T.Matrix4().compose(new T.Vector3(x, 0, 0), new T.Quaternion().setFromEuler(new T.Euler(0.1, x, 0)), new T.Vector3(size, size, size)); shown[0][0].push(at(0, 2), at(5, 6)); shown[0][2].push(at(9, 3));
    const copies = pieces.map((_, i) => (i === 3 || i === 11 ? 0 : 4)), cushions = makeLaidSnow(T, {models:pieces.map(p => modelOf(T, p, new T.MeshStandardNodeMaterial())), shown, copies, into, options:{rock:true}}); cushions.update(snow, 1); assert.deepEqual(cushions.handles.map(h => !!h), copies.map(n => n > 0)); const most = [2500, 1100, 320];
    for (const [i, handle] of cushions.handles.entries()) if (handle) { handle.update(); assert.equal(handle.meshes.length, 3, `piece ${i}`); handle.meshes.forEach((mesh, level) => {
        const g = mesh.geometry, of = name => g.attributes[name].array, body = {rest:of('position'), way:of('snowWay'), lie:of('snowLie'), index:g.index.array}, top = pieces[i][0].boundingBox ?? (pieces[i][0].computeBoundingBox(), pieces[i][0].boundingBox); assert.equal(holes(body), 0, `piece ${i}, level ${level}`);
        let high = 0; for (let k = 1; k < body.way.length; k += 3) { high = Math.max(high, body.way[k]); assert.ok(body.rest[k] < top.max.y + 0.02 && body.rest[k] > top.min.y - 0.02); } assert.ok(high > 0.11 && high < 0.32, `piece ${i}: ${high.toFixed(2)} m thick`); assert.ok(body.index.length / 3 < most[level], `piece ${i}, level ${level}: ${body.index.length / 3} triangles`);
    }); }
    // what the numbers of a copy say: how it is turned, and one divided by its size, for the snow on it is no thicker than on the ground
    const [near, , far] = cushions.handles[0].meshes, turns = near.geometry.attributes.snowTurn; assert.equal(near.count, 2); assert.equal(far.count, 1); assert.ok(Math.abs(turns.getY(0) - 1 / 2) < 1e-5 && Math.abs(turns.getY(1) - 1 / 6) < 1e-5); assert.ok(Math.abs(Math.hypot(turns.getX(1), turns.getZ(1)) - 1) < 0.02);
    // other copies are laid only when it is said that others are shown; without snow, or with another sky's, nothing of it stays
    shown[0][0].pop(); cushions.update(snow, 1); assert.equal(near.count, 2); cushions.update(snow, 2); assert.equal(near.count, 1); cushions.update(null, 3); assert.equal(cushions.handles.length, 0); assert.equal(into.children.length, 0); cushions.dispose();
});

test('the desert\'s own plants: no hole in any body at any distance, none on the foot of a stem, and not too many triangles', async () => {
    const kinds = await loadPlants(diskLoader()), snow = {uniforms:{depth:T.uniform(0.25)}, shading:snowShading(T)};
    for (const [kind, name, most] of [['joshua', 'joshua_tree_grown', [44000, 19000, 9500]], ['joshua', 'joshua_tree_young', [13000, 5500, 3000]], ['saguaro', 'saguaro_grown', [6500, 2800, 1000]], ['saguaro', 'saguaro_young', [1000, 400, 120]]]) {
        const from = kinds[kind].getObjectByName(name), lod = new T.LOD(); let levels = null; from.updateWorldMatrix(true, true); from.traverse(o => { if (o.isLOD) levels ??= o.levels; });
        levels.slice(0, 3).forEach(({object, distance}) => { const group = new T.Group(); object.traverse(o => { if (!o.isMesh) return; const m = new T.Mesh(o.geometry, o.material); Object.assign(m.userData, o.userData); group.add(m); }); lod.addLevel(group, distance); });
        const handle = dressPlant(T, lod, {snow}), triangles = [0, 0, 0]; assert.ok(handle.meshes.length >= 3, name);
        for (const mesh of handle.meshes) {
            const level = lod.levels.findIndex(l => l.object === mesh.parent), g = mesh.geometry, b = {index:g.index.array, lie:g.attributes.snowLie.array, rest:g.attributes.position.array, way:g.attributes.snowWay.array}; triangles[level] += b.index.length / 3;
            assert.equal(holes(b), 0, `${name}, level ${level}`); for (const v of [...b.rest, ...b.way, ...b.lie, ...g.attributes.normal.array]) assert.ok(Number.isFinite(v));
            for (const i of b.index) assert.ok(corner(b, i)[1] > 1, `${name}, level ${level}: snow at ${corner(b, i).map(v => v.toFixed(2))}, on the flare of the stem`);
        }
        triangles.forEach((n, i) => assert.ok(n > 0 && n < most[i], `${name}, level ${i}: ${n} triangles`)); handle.dispose();
    }
});
