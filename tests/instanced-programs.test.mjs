import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

// Rocks, plants, wall segments: instanced meshes of one material must share one program, however many
// instances each has, and whether they were warmed up or drawn. A large material is 150 000 characters of
// shader; the sample scene compiled some of them sixteen times over, twice.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
globalThis.scheduler ??= {yield:async () => {}};        // (the renderer pauses while it compiles, so that a page can draw)
const group = (material, count, geometry = new T.BoxGeometry()) => {
    const mesh = new T.InstancedMesh(geometry, material, count), m = new T.Matrix4();
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, m.makeTranslation(i, 0, 0));
    return mesh;
};

test('instanced meshes of one material have one text, whatever their number', async () => {
    const w = await makeWorld('earth'), stone = new T.MeshStandardNodeMaterial(), meshes = [3, 57, 900, 57].map(n => group(stone, n));
    w.scene.add(...meshes); w.weather.wrapMaterial(stone, meshes[0]); w.sky.wrapCloudShadows(meshes[0]);
    shaderOf(w, meshes[0], {lit:true});         // (the first shader of a page writes the functions that all others share, and numbers its own variables after them)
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

test('a scene that was prepared behind the loading screen is not written again when it is first drawn', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 100), stone = new T.MeshStandardNodeMaterial(), box = new T.BoxGeometry(), written = [];
    const {backend} = renderer, make = backend.createNodeBuilder; backend.createNodeBuilder = function (object, ...more) { written.push(object.name || object.type); return make.call(this, object, ...more); };
    const rocks = [3, 40, 1200].map((n, i) => Object.assign(group(stone, n, box), {name:'rocks ' + i, frustumCulled:false})), wall = Object.assign(new T.Mesh(box, stone), {name:'wall', frustumCulled:false});
    scene.add(...rocks, wall, new T.DirectionalLight()); camera.position.z = 9; camera.updateMatrixWorld(true);
    const pass = T.pass(scene, camera), pipeline = new T.RenderPipeline(renderer); pipeline.outputNode = pass;
    await pass.compileAsync(renderer); assert.deepEqual(written, ['rocks 0', 'wall'], 'one text for all rocks, one for the wall');
    written.length = 0; gpu.draws.length = 0; pipeline.render();
    assert.deepEqual(written.filter(name => /rocks|wall/.test(name)), [], 'and none of them twice'); assert.deepEqual(gpu.draws.map(d => d.instances).filter(n => n > 1), [3, 40, 1200]);
    renderer.dispose();
});

test('meshes that share a shader keep their own places and colours', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 100), stone = new T.MeshBasicNodeMaterial(), box = new T.BoxGeometry(), m = new T.Matrix4();
    const meshes = [101.5, 202.5, 303.5].map((x, i) => { const mesh = group(stone, 2 + i, box); mesh.setMatrixAt(1, m.makeTranslation(x, 0, 0)); mesh.setColorAt(0, new T.Color(x / 1000, 0, 0)); mesh.setColorAt(1, new T.Color(0, 0, 0)); mesh.frustumCulled = false; scene.add(mesh); return mesh; });
    camera.position.z = 9; const own = () => { gpu.draws.length = 0; renderer.render(scene, camera); return gpu.draws.filter(d => d.instances > 1); };
    const holds = (draw, value) => draw.vertices.some(data => data.some(v => Math.abs(v - value) < 1e-4));
    for (let frame = 0; frame < 2; frame++) own().forEach((draw, i) => { for (const [k, x] of [101.5, 202.5, 303.5].entries()) { assert.equal(holds(draw, x), k === i, `group ${i} at ${x}`); assert.equal(holds(draw, x / 1000), k === i, `the colour of group ${i}`); } });
    // one of them moves, another takes a new colour: only these
    meshes[1].setMatrixAt(0, m.makeTranslation(77.5, 0, 0)); meshes[1].instanceMatrix.needsUpdate = true; meshes[2].setColorAt(1, new T.Color(0.625, 0, 0)); meshes[2].instanceColor.needsUpdate = true;
    const now = own(); assert.deepEqual(now.map(d => holds(d, 77.5)), [false, true, false]); assert.deepEqual(now.map(d => holds(d, 0.625)), [false, false, true]);
    renderer.dispose();
});
