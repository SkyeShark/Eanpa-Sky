import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

// Rocks, plants, wall segments: instanced meshes of one material must share one program, however many
// instances each has, and whether they were warmed up or drawn. A large material is 150 000 characters of
// shader; the sample scene compiled some of them sixteen times over, twice.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
const group = (material, count, geometry = new T.BoxGeometry()) => {
    const mesh = new T.InstancedMesh(geometry, material, count), m = new T.Matrix4();
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, m.makeTranslation(i, 0, 0));
    return mesh;
};

test('instanced meshes of one material have one text, whatever their number', async () => {
    const w = await makeWorld('earth'), stone = new T.MeshStandardNodeMaterial(), meshes = [3, 57, 900, 57].map(n => group(stone, n));
    w.scene.add(...meshes); w.weather.wrapMaterial(stone, meshes[0]); w.sky.wrapCloudShadows(meshes[0]);
    const texts = meshes.map(mesh => shaderOf(w, mesh, {lit:true}));
    for (const {vertex, fragment} of texts.slice(1)) { assert.equal(vertex, texts[0].vertex); assert.equal(fragment, texts[0].fragment); }
    const again = shaderOf(w, meshes[1], {lit:true}); assert.equal(again.vertex, texts[1].vertex, 'built anew it is still the same'); assert.equal(again.fragment, texts[1].fragment);
    w.weather.dispose(); w.sky.dispose();
});

test('a geometry that fills the vertex buffers keeps the array, and its name does not count up', async () => {
    const w = await makeWorld('earth'), stone = new T.MeshStandardNodeMaterial(), full = () => { const g = new T.BoxGeometry(); for (let i = 0; i < 5; i++) g.setAttribute('more' + i, new T.Float32BufferAttribute(24, 1)); return g; };
    const meshes = [40, 40].map(n => group(stone, n, full())); w.scene.add(...meshes);
    const [a, b] = meshes.map(mesh => shaderOf(w, mesh, {lit:true}));
    assert.match(a.vertex, /array<\s*mat4x4<f32>, 40\s*>/); assert.equal(a.vertex, b.vertex); assert.equal(a.fragment, b.fragment);
    w.weather.dispose(); w.sky.dispose();
});

test('instances that move are where they belong in the very next frame, and are sent only when they move', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 100), mesh = group(new T.MeshBasicNodeMaterial(), 4), m = new T.Matrix4();
    camera.position.z = 9; mesh.frustumCulled = false; scene.add(mesh);
    let sent = 0; const {queue} = gpu.device, write = queue.writeBuffer; queue.writeBuffer = (...a) => { if (a[2].byteLength === 4 * 64) sent++; return write.apply(queue, a); };
    const frame = () => { gpu.draws.length = 0; sent = 0; renderer.render(scene, camera); return gpu.draws.filter(d => d.instances === 4); };
    for (let i = 0; i < 3; i++) assert.equal(frame().length, 1); assert.equal(sent, 0, 'nothing moved, nothing is sent');
    for (const x of [123.5, 77.25]) {
        mesh.setMatrixAt(0, m.makeTranslation(x, 0, 0)); mesh.instanceMatrix.needsUpdate = true; const [draw] = frame();
        assert.ok(draw.vertices.some(data => data.includes(x)), `drawn at ${x} in the frame it went there`); assert.equal(sent, 1); frame(); assert.equal(sent, 0);
    }
    // two views in one frame, packed anew for the second
    const seen = []; for (const x of [5.5, 6.5]) { mesh.setMatrixAt(0, m.makeTranslation(x, 0, 0)); mesh.instanceMatrix.needsUpdate = true; seen.push(frame()[0].vertices.some(data => data.includes(x))); }
    assert.deepEqual(seen, [true, true]); renderer.dispose();
});
