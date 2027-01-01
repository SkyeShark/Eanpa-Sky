import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {diskLoader} from './fixtures/real-plants.mjs';
import {capOf, readStone} from '../engine/snow_on_stones.js';
import {dressPlant} from '../engine/snow_on_plants.js';
import {makeSnow} from '../engine/snow.js';
import {makeSnowPaint} from '../engine/snow_paint.js';
import {snowShading} from '../engine/snow_shading.js';
import {makeLaidSnow, modelOf} from '../src/laid_snow.js';

// The desert's own stones, as they come from their file: twelve pieces at three levels of detail.
const all = work => { let r; do r = work.next(); while (!r.done); return r.value; };
let pieces = null; const stones = async () => { if (!pieces) { const {scene} = await diskLoader().loadAsync('assets/terrain/Desert_rock_chunks_12_pieces_runtime_2k_lods.glb'); pieces = []; scene.updateMatrixWorld(true); scene.traverse(o => { const m = /^DesertRockPiece(\d\d)_LOD(\d)$/.exec(o.name); if (m) (pieces[+m[1]] ??= [])[+m[2]] = o.geometry.clone().applyMatrix4(o.matrixWorld); }); } return pieces; };
/** so many metres wide, leaning by so many degrees */
const placed = (levels, wide, lean = 12, turn = 1, at = [0, 0, 0]) => { levels[0].computeBoundingBox(); const b = levels[0].boundingBox.getSize(new T.Vector3()), k = wide / Math.max(b.x, b.z); return new T.Matrix4().compose(new T.Vector3(...at), new T.Quaternion().setFromEuler(new T.Euler(lean * Math.PI / 180, turn, 0)), new T.Vector3(k, k, k)); };
const read = (levels, matrix, cell = w => Math.max(0.035, w / 110)) => all(readStone(T, levels.map(g => ({position:g.attributes.position, index:g.index, matrix})), cell));
/** the closed lines along which a cap ends, as lists of corners */
const borders = cap => { const edges = new Map(), many = cap.place.length / 3, lines = []; for (let f = 0; f < cap.index.length; f += 3) { const face = cap.index.slice(f, f + 3); if (face.some(c => cap.shape[c * 4 + 2])) continue; for (let k = 0; k < 3; k++) edges.set(face[k] * many + face[(k + 1) % 3], [face[k], face[(k + 1) % 3]]); } const of = new Map(); for (const [a, b] of edges.values()) if (!edges.has(b * many + a)) of.set(a, b); while (of.size) { const [start] = of.keys(), line = []; for (let c = start; of.has(c);) { line.push(c); const to = of.get(c); of.delete(c); c = to; } lines.push(line); } return lines; };

test('every stone of the desert gets a closed cap that no part of the stone looks out of, with a smooth line for its border', async () => {
    for (const [i, levels] of (await stones()).entries()) for (const wide of [0.9, 2.6, 5.5]) {
        const matrix = placed(levels, wide, 15, i), stone = read(levels, matrix), name = `piece ${i}, ${wide} m`; if (i === 3 || i === 11) continue;          // (those two make up the faces of cliffs)
        const cap = capOf(stone), edges = new Map(), count = cap.place.length / 3; assert.ok([...cap.place, ...cap.shape, ...cap.slope].every(Number.isFinite), name);
        for (let f = 0; f < cap.index.length; f += 3) for (let k = 0; k < 3; k++) { const a = cap.index[f + k], b = cap.index[f + (k + 1) % 3]; edges.set(a * count + b, (edges.get(a * count + b) ?? 0) + 1); }
        // each edge has a face on either side, but for those of the last row, which ends inside the stone
        for (const [key, n] of edges) { const a = Math.floor(key / count), b = key % count; assert.equal(n, 1, `${name}: a face lies there twice`); if (!edges.has(b * count + a)) assert.ok(cap.shape[a * 4 + 2] < -1.2 && cap.shape[b * 4 + 2] < -1.2, `${name}: an open edge`); }
        const at = (f, x, z) => { const u = (x - stone.x0) / stone.cell, v = (z - stone.z0) / stone.cell, k = Math.floor(u), j = Math.floor(v), a = u - k, b = v - j, o = j * stone.nx + k; return (f[o] * (1 - a) + f[o + 1] * a) * (1 - b) + (f[o + stone.nx] * (1 - a) + f[o + stone.nx + 1] * a) * b; }, v = new T.Vector3(); let out = 0, asked = 0;
        for (const g of levels) for (let c = 0; c < g.attributes.position.count; c++) { v.fromBufferAttribute(g.attributes.position, c).applyMatrix4(matrix); if (at(stone.inside, v.x, v.z) < 0.02 || v.y < at(stone.ground, v.x, v.z) - 0.05) continue; asked++; if (v.y > at(stone.bed, v.x, v.z) + 0.012) out++; }
        assert.ok(asked > 150 && out / asked < 0.004, `${name}: ${out} of ${asked} corners of the stone look out`);
        const inside = stone.holds.filter(h => h > 0.5).length, seen = stone.there.reduce((a, b) => a + b, 0); assert.ok(inside / seen > 0.3 && inside / seen < 0.97, `${name}: it covers ${(inside / seen * 100).toFixed(0)} %`); assert.ok(cap.index.length / 3 < 20000, `${cap.index.length / 3} triangles`);
        // the line: neither teeth to the side nor up and down. (How far a corner lies beside the straight way between its two neighbours.)
        let side = 0, high = 0, n = 0; for (const line of borders(cap)) for (let k = 0; k < line.length; k++) { const [a, b, c] = [-1, 0, 1].map(d => line[(k + d + line.length) % line.length] * 3), p = cap.place; const dx = p[c] - p[a], dz = p[c + 2] - p[a + 2], l = Math.hypot(dx, dz), t = ((p[b] - p[a]) * dx + (p[b + 2] - p[a + 2]) * dz) / (l * l || 1); side += Math.abs((p[b] - p[a]) * dz - (p[b + 2] - p[a + 2]) * dx) / (l || 1); high += Math.abs(p[b + 1] - p[a + 1] - (p[c + 1] - p[a + 1]) * t); n++; }
                assert.ok(n > 20 && side / n < 0.09 * stone.cell && high / n < 0.09 * stone.cell, `${name}: its border runs in teeth, ${(side / n * 100).toFixed(2)} cm to the side and ${(high / n * 100).toFixed(2)} cm up and down`);
    }
});

/** a stone with its cap as the graphics card draws them, from `eye` toward its middle; what: which of both show in a pixel (1 stone, 2 cap), light: how bright it is */
const drawn = async (levels, {wide = 4.6, lean = 14, deep = 0.25, eye = [5, 2.6, 6], flat = false, W = 840, H = 520} = {}) => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(40, W / H, 0.1, 100), cpu = new Cpu(), stone = new T.Mesh(levels[0], new T.MeshStandardNodeMaterial({color:0x602010, side:T.DoubleSide, roughness:0.9})), depthOf = T.uniform(deep), snow = {uniforms:{depth:depthOf}, shading:snowShading(T, {glints:false}), depth:deep}, grain = snow.shading.uniforms.relief, was = grain.value; grain.value = 0;          // (without the grain of the snow: what is left is the shape)
    placed(levels, wide, lean).decompose(stone.position, stone.quaternion, stone.scale); scene.add(stone); scene.updateMatrixWorld(true); const box = new T.Box3().setFromObject(stone), middle = box.getCenter(new T.Vector3()); camera.position.set(...eye); camera.lookAt(middle); camera.updateMatrixWorld(true); camera.updateProjectionMatrix();
    const handle = dressPlant(T, stone, {snow, rock:true, into:scene}); handle.update(); scene.updateMatrixWorld(true); assert.equal(handle.meshes.length, 1); const [cap] = handle.meshes; if (flat) { const own = T.normalize(T.cross(T.dFdx(T.positionWorld), T.dFdy(T.positionWorld))); cap.material.normalNode = T.cameraViewMatrix.mul(T.vec4(own, 0)).xyz.normalize(); }
    const sky = new T.HemisphereLight(0xffffff, 0x8090a0, 1.6), sun = new T.DirectionalLight(0xffffff, 2.2); sky.position.set(0, 1, 0); sun.position.set(4, 5, 1); scene.add(sky, sun, sun.target); scene.updateMatrixWorld(true);
    const world = {lit:true, lights:[sky, sun], scene:new T.Scene(), camera}, into = {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:T.FloatType}, depth = new Float32Array(W * H).fill(1), what = new Uint8Array(W * H);
    cpu.mesh(stone, camera, into, {depth, world, keep:(k) => { what[k] = 1; }}); cpu.mesh(cap, camera, into, {depth, world, keep:(k) => { what[k] = 2; }}); const light = Float32Array.from({length:W * H}, (_, k) => into.d[k * 4 + 1]); handle.dispose(); grain.value = was; return {what, light, W, H, handle};
};
/** how many pixels of the snow lie at an edge: where the light breaks off or bends suddenly. (On a round shape it grows and fades evenly.) The round rim itself, a few pixels wide, is left out. */
const edgesIn = ({what, light, W, H}) => { let n = 0, sharp = 0; for (let j = 12; j < H - 12; j++) for (let i = 12; i < W - 12; i++) { const k = j * W + i, near = [1, -1, W, -W].flatMap(d => [4, 8, 12].map(s => k + d * s)); if (what[k] !== 2 || near.some(q => what[q] !== 2)) continue; n++; for (const d of [1, W]) if (Math.abs(light[k + 2 * d] + light[k - 2 * d] - 2 * light[k]) > 0.04 * light[k] + 1e-4) { sharp++; break; } } return {n, share:sharp / n}; };

test('no triangle shows in the snow on a boulder: its light changes softly everywhere, and no stone looks through', async () => {
    const levels = (await stones())[4]; for (const view of [{}, {eye:[-6, 2.2, 4]}, {eye:[2, 5, -5], deep:0.08}]) {
        const picture = await drawn(levels, view), {n, share} = edgesIn(picture), {what, W, H} = picture; assert.ok(n > 9000, `${n} pixels of snow`); assert.ok(share < 0.07, `${(share * 100).toFixed(1)} % of them lie at an edge`);          // (the crest of its narrow parts)
        // (stone with snow close by on all four sides is a hole; a steep face of its own is larger)
        let holes = 0; for (let j = 12; j < H - 12; j++) for (let i = 12; i < W - 12; i++) { const k = j * W + i; if (what[k] === 1 && [1, -1, W, -W].every(d => { for (let s = 1; s <= 4; s++) if (what[k + d * s] === 2) return true; return false; })) holes++; } assert.ok(holes < 12, `${holes} pixels of stone in the middle of the snow`);
    }
    // (the same light worked out from the triangles: the test sees them)
    const coarse = edgesIn(await drawn(levels, {flat:true})); assert.ok(coarse.share > 0.25, `${(coarse.share * 100).toFixed(1)} %`);
});

test('copies share a cap by kind and level, a near one wears its own; without snow nothing is drawn, and nothing stays behind', async () => {
    const levels = await stones(), into = new T.Group(), shown = levels.map(p => p.map(() => [])), depth = T.uniform(0.25), snow = {uniforms:{depth}, shading:snowShading(T), depth:0.25, dressPlant:(object, options) => dressPlant(T, object, {snow, ...options})}, used = [0, 1, 2].map(i => i);
    const near = placed(levels[0], 3, 20, 0.4, [2, 0, 1]), other = placed(levels[0], 2, 5, 2, [30, 0, 0]), away = placed(levels[0], 4, 9, 1, [300, 0, 0]); shown[0][0].push(near, other, away); shown[0][2].push(placed(levels[0], 2, 3, 0, [500, 0, 0]));
    const laid = makeLaidSnow(T, {models:used.map(i => modelOf(T, levels[i], new T.MeshStandardNodeMaterial())), shown:used.map(i => shown[i]), copies:used.map(() => 6), into, options:{rock:true}}); laid.update(snow, 1); assert.ok(laid.handles.every(h => h.built || h.meshes.length === 0)); const [handle] = laid.handles, [fine, , far] = handle.meshes, camera = new T.PerspectiveCamera(); camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true);
    assert.equal(new Set(into.children.map(m => m.material)).size, 1, 'one shader for all of them'); assert.equal(fine.count, 3); assert.equal(far.count, 1); assert.ok(fine.geometry.index.count > far.geometry.index.count * 8);
    // (one kind at a time, a few milliseconds a frame: in no frame do two of them work)
    let most = 0; for (let i = 0; i < 900 && handle.stats.own < 2; i++) { const before = laid.handles.map(h => h.stats.milliseconds); for (const h of laid.handles) h.update(1 / 60, camera); most = Math.max(most, laid.handles.filter((h, k) => h.stats.milliseconds > before[k]).length); } assert.equal(most, 1); assert.equal(handle.stats.own, 2, 'the two that are near'); assert.equal(fine.count, 1, 'the shared one lies on the third alone'); const own = handle.meshes.slice(3); assert.ok(own.every(m => m.visible && m.count === 1)); const at = own.map(m => new T.Vector3().setFromMatrixPosition(new T.Matrix4().fromArray(m.instanceMatrix.array)).toArray().map(Math.round).join()).sort(); assert.deepEqual(at, ['2,0,1', '30,0,0']);
    // as thick on a large stone as on a small one: metres, and no sizes of the model
    const {snowStandX:x, snowStandZ:z} = fine.geometry.attributes; assert.ok(Math.abs(Math.hypot(x.getX(0), x.getY(0), x.getZ(0)) - 1) < 1e-5 && z.getW(0) > 3.5 && z.getW(0) < 4.6, `${z.getW(0)} m wide`);
    shown[0][0].splice(0, 3, other); laid.update(snow, 2); handle.update(1 / 60, camera); assert.equal(own.filter(m => m.visible).length, 1); assert.equal(fine.count, 0); depth.value = 0; for (const h of laid.handles) h.update(1 / 60, camera); assert.ok(into.children.every(m => !m.visible), 'no snow, nothing to draw');
    laid.dispose(); assert.equal(into.children.length, 0); assert.equal(snow.skins.size, 0);
});

test('a stone with a cap is no ground for the sheet, and no paint lies on it', async () => {
    const levels = (await stones())[1], scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), cpu = new Cpu(), land = new T.Mesh(new T.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()), stone = new T.Mesh(levels[0], new T.MeshStandardNodeMaterial()); placed(levels, 3).decompose(stone.position, stone.quaternion, stone.scale); scene.add(land, stone); camera.position.set(0, 1.8, 6); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const snow = makeSnow(T, {scene, quality:{field:{radius:12, resolution:384, nearResolution:64}}}), {field, shading} = snow; cpu.floorY = () => field.uniforms.floorY.value; snow.set(0.25); const handle = snow.dressPlant(stone, {rock:true, into:scene}); assert.equal(stone.userData.snowCapped, true); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; }
    const p = cpu.picture(field.pictures.heights.texture), {center, span} = field.uniforms, high = (x, z) => p.d[(Math.floor(((z - center.value.y) / span.value + 0.5) * p.w) * p.w + Math.floor(((x - center.value.x) / span.value + 0.5) * p.w)) * p.c]; assert.ok(Math.abs(high(0, 0) - high(8, 0)) < 0.02, 'the sheet lies on the land below it');
    handle.dispose(); assert.equal(stone.userData.snowCapped, undefined);
    // a level face: bare beside the cap, from the first dusting on. And a stone without a cap is painted as ever
    const deep = T.uniform(0.015), capped = T.uniform(1), above = T.uniform(1000), up = T.uniform(1), material = new T.MeshBasicNodeMaterial({toneMapped:false, fog:false}), quad = new T.QuadMesh(material), target = new T.RenderTarget(1, 1, {type:T.FloatType, depthBuffer:false}), face = T.vec3(T.sqrt(up.mul(up).oneMinus()), up, 0);
    const paint = makeSnowPaint({...T, normalWorldGeometry:face, positionWorld:T.vec3(0.3, 0, 0.2), cameraPosition:T.vec3(0, 2, 3)}, {shading, cover:T.uniform(1), deep, pixelWorldScale:T.uniform(0.001)}); material.fragmentNode = T.Fn(() => T.vec4(paint.lies({capped, above, beyond:T.float(1)}).w, 0, 0, 1))();
    const white = (values) => { Object.assign(deep, {value:values.deep}); capped.value = values.capped; above.value = values.above ?? 1000; up.value = values.up ?? 1; cpu.setRenderTarget(target); cpu.render(quad, camera); return cpu.picture(target.texture).d[0]; };
    assert.ok(white({deep:0.015, capped:0}) > 0.99); assert.ok(white({deep:0.015, capped:1}) < 0.01); assert.ok(white({deep:0.2, capped:1}) < 0.01); assert.ok(white({deep:0.2, capped:0}) > 0.99); for (const up of [0.1, 0.62]) { assert.ok(white({deep:0.2, capped:0, up, above:0.05}) > 0.6); assert.ok(white({deep:0.2, capped:1, up, above:0.05}) < 0.01, 'the stone before it is no snow'); }
    // what looks down is not buried, though the snow reaches up to it: folds of a coarse stone that one sees from behind were white bars
    for (const on of [0, 1]) assert.ok(white({deep:0.2, capped:on, up:-0.85, above:0}) < 0.01); snow.field.clear();
});
