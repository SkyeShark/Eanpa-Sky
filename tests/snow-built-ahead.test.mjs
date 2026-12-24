import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, quad, shaderOf} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

// A scene that compiles its shaders behind a loading screen builds those of the snow while none lies.
// Whatever two readers hold in common at that moment they share for good: three makes one binding of it.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
const {makeSnow} = await import('../engine/snow.js');

test('snow whose shaders were built before any lay reads every one of its pictures', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 200);
    camera.position.set(0, 1.8, 0); camera.lookAt(0, 0, -4); camera.updateMatrixWorld(true);
    scene.add(new T.Mesh(new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()));
    const snow = makeSnow(T, {scene}), meshes = snow.meshes(), drawnSnow = () => gpu.draws.filter(d => /snow/i.test(d.pipeline) && !/^snow-/.test(d.target));
    assert.ok(meshes.length);
    for (const mesh of meshes) mesh.visible = true;
    renderer.render(scene, camera);
    for (const mesh of meshes) mesh.visible = false;
    snow.set(0.2); snow.step({x:0, z:-2}); snow.roll({from:{x:1, z:4}, to:{x:1, z:-12}, width:0.2});
    snow.update(0.1, camera, {}); await snow.prepare(renderer, camera); snow.update(0.1, camera, {});
    // Two windows hold the marks, a fine one of 16 metres and one of 48. Each is stamped to its own scale.
    const near = gpu.draws.filter(d => d.target === 'snow-near-marks' && /marks/.test(d.pipeline)), wide = gpu.draws.filter(d => d.target === 'snow-cover' && /marks/.test(d.pipeline));
    assert.ok(near.length && wide.length);
    for (const d of near) assert.ok(d.buffers.some(b => b.includes(16)) && !d.buffers.some(b => b.includes(48)), 'the fine window');
    for (const d of wide) assert.ok(d.buffers.some(b => b.includes(48)) && !d.buffers.some(b => b.includes(16)), 'the wide window');
    gpu.draws.length = 0; renderer.render(scene, camera);
    const bound = new Set(drawnSnow().flatMap(d => d.textures));
    for (const name of ['snow-cover', 'snow-near-marks', 'snow-ground', 'snow-outline', 'snow-beside']) assert.ok(bound.has(name), `${name} is not read: ${[...bound]}`);
    snow.dispose();
});

test('all weather together takes two samplers of a material, and one of a leaf', async () => {
    // Sixteen is all a card has for one shader, and a rich material brings a dozen of its own.
    const w = await makeWorld('earth'), samplers = fragment => (fragment.match(/_sampler\s*:\s*sampler/g) ?? []).length;
    const count = (dressed, userData = {}) => {
        const material = Object.assign(new T.MeshStandardNodeMaterial(), {userData}), mesh = quad(material), log = console.log;
        w.scene.add(mesh); console.log = () => {};
        try { if (dressed) { w.weather.wrapMaterial(material, mesh); w.sky.wrapCloudShadows(mesh); } return samplers(shaderOf(w, mesh, {lit:true}).fragment); } finally { console.log = log; }
    };
    const bare = count(false);
    assert.ok(count(true) - bare <= 2, `${count(true) - bare} samplers`);
    assert.ok(count(true, {noPuddles:true}) - bare <= 1, `${count(true, {noPuddles:true}) - bare} samplers on a leaf`);
    w.dispose();
});
