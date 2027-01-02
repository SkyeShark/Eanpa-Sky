// Every pass of a picture is a job for the card, and they are handed over together (JobQueue, vendor/three/EANPA_PATCHES.md). Each must find everything as it was when
// it was written: the pretended card notes that down for every job, and says so if anything has changed by the time it gets it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';
import {wholePage} from './fixtures/whole-page.mjs';

const T = {...WebGPU, ...WebGPU.TSL}, rest = () => new Promise(done => setTimeout(done, 5));
globalThis.self ??= globalThis; globalThis.requestAnimationFrame ??= f => setTimeout(f, 0).unref(); globalThis.cancelAnimationFrame ??= () => {};
const box = () => new T.BoxGeometry(2, 2, 2), plain = (name, more = {}) => Object.assign(new T.MeshBasicNodeMaterial(), {name}, more);
async function world() {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 100), {jobs} = renderer.backend; camera.position.z = 9; camera.updateMatrixWorld(true);
    const into = name => { const t = new T.RenderTarget(64, 64, {type:T.HalfFloatType}); t.texture.name = name; return t; }, look = (target, what = scene) => { renderer.setRenderTarget(target); renderer.render(what, camera); renderer.setRenderTarget(null); }, seen = value => gpu.draws.map(d => d.buffers.some(b => [...b].includes(value)) ? 1 : 0).join('');
    await rest(); gpu.draws.length = 0; return {gpu, renderer, scene, camera, jobs, into, look, seen};
}

test('passes go together, and one goes before a value that it still needs is written', async () => {
    const {gpu, scene, jobs, into, look, seen} = await world(), tint = T.uniform(0), other = T.uniform(0), one = new T.Scene(), two = new T.Scene(), [a, b, c] = ['a', 'b', 'c'].map(into);
    one.add(new T.Mesh(box(), plain('tinted', {colorNode:tint.toVec3()}))); two.add(new T.Mesh(box(), plain('other', {colorNode:other.toVec3().add(0.125)}))); for (let i = 0; i < 2; i++) { look(a, one); look(b, two); } jobs.handOver(); gpu.draws.length = 0; const before = {...jobs.stats};
    tint.value = 0.25; look(a, one); other.value = 0.5; look(b, two); assert.equal(jobs.waiting.length, 2, 'both wait'); tint.value = 0.75; look(c, one); assert.equal(jobs.waiting.length, 1, 'the first two went before their value was written'); assert.equal(jobs.stats.handedOver - before.handedOver, 1);
    assert.equal(seen(0.25), '100'); assert.equal(seen(0.5), '010'); assert.equal(seen(0.75), '001'); assert.deepEqual(gpu.faults, []); assert.equal(scene.children.length, 0);
});

test('a shadow that is drawn in the middle of a picture does not make it forget what the picture has used', async () => {
    const {gpu, renderer, scene, jobs, into, look} = await world(), tint = T.uniform(1), view = into('view'); renderer.shadowMap.enabled = true; const sun = new T.DirectionalLight(0xffffff, 2); sun.position.set(3, 8, 4); sun.castShadow = true; sun.shadow.mapSize.set(32, 32); scene.add(sun, sun.target);
    const first = new T.Mesh(box(), plain('first', {colorNode:tint.toVec3()})), second = new T.Mesh(box(), Object.assign(new T.MeshStandardNodeMaterial(), {name:'lit'})); first.position.z = 3; second.castShadow = second.receiveShadow = true; scene.add(first, second);
    const again = into('again'); for (let i = 0; i < 6; i++) { renderer._nodes.nodeFrame.update(); tint.value = i / 8; look(view); tint.value = i / 8 + 1 / 16; look(again); } assert.ok(gpu.draws.filter(d => d.target === 'ShadowMap').length >= 6); assert.ok(jobs.stats.jobs >= 18); assert.deepEqual(gpu.faults, []);
});

test('what the browser shows after the task, what is read back and what is thrown away does not wait', async () => {
    const {gpu, renderer, scene, camera, jobs, into, look} = await world(), a = into('a'); scene.add(new T.Mesh(box(), plain('box')));
    look(a); assert.ok(jobs.waiting.length > 0); await rest(); assert.equal(jobs.waiting.length, 0, 'at the end of the task all have gone');
    look(a); renderer.render(scene, camera); assert.equal(jobs.waiting.length, 0, 'the picture on the screen takes the others along');
    const shown = new T.Scene(), sign = new T.Mesh(box(), plain('sign', {colorNode:T.texture(a.texture, T.uv())})); shown.add(sign); const b = into('b'); look(b, shown); assert.ok(jobs.waiting.length > 0); a.dispose(); assert.equal(jobs.waiting.length, 0, 'before the picture that they show goes');
    look(b, shown); const {device} = renderer.backend; await device.queue.onSubmittedWorkDone(); assert.equal(jobs.waiting.length, 0); look(b, shown); const buffer = device.createBuffer({size:16, usage:GPUBufferUsage.MAP_READ}); buffer.mapAsync(1); assert.equal(jobs.waiting.length, 0, 'who waits for the card waits for all');
    look(b, shown); sign.geometry.attributes.position.needsUpdate = true; look(b, shown); assert.deepEqual(gpu.faults, []);
    jobs.together = false; look(b, shown); assert.equal(jobs.waiting.length, 0, 'switched off, each goes by itself');
});

test('a frame of a film, and a screen in the middle of whose picture a shadow is drawn, are not kept beyond the task', async () => {
    const {gpu, renderer, scene, camera, jobs, into, look} = await world(), a = into('a'), {device} = renderer.backend; renderer.shadowMap.enabled = true; const sun = new T.DirectionalLight(0xffffff, 2); sun.position.set(3, 8, 4); sun.castShadow = true; sun.shadow.mapSize.set(32, 32); scene.add(sun, sun.target);
    const lit = new T.Mesh(box(), Object.assign(new T.MeshStandardNodeMaterial(), {name:'lit'})); lit.castShadow = lit.receiveShadow = true; scene.add(lit); let screens = 0; const {context} = renderer.backend, own = context.getCurrentTexture; context.getCurrentTexture = function () { screens++; return own.call(this); };
    for (let i = 0; i < 3; i++) { renderer._nodes.nodeFrame.update(); renderer.render(scene, camera); assert.equal(jobs.waiting.length, 0, 'whoever looks at the canvas now finds the picture'); } assert.ok(screens >= 3 && gpu.draws.some(d => d.target === 'ShadowMap'));
    const headset = into('headset'); look(headset); assert.ok(jobs.waiting.length > 0); renderer.backend.setXRRenderTargetTextures(headset, Object.assign(device.createTexture({label:'eyes', size:[64, 64, 1], format:'rgba16float', usage:16}), {format:'rgba16float'})); look(headset); assert.equal(jobs.waiting.length, 0, 'nor is the picture in a headset');
    look(a); await device.popErrorScope(); assert.equal(jobs.waiting.length, 0, 'whoever asks for faults hears of all that were written'); look(a); assert.ok(jobs.waiting.length > 0); let gone = false; setTimeout(() => { gone = true; }, 0); device.importExternalTexture({source:{}}); look(a); assert.equal(jobs.waiting.length, 0, 'the frame may be closed at any moment: the pass that shows it goes at once'); await null; look(a); assert.ok(jobs.waiting.length > 0, 'and afterwards they wait for each other again'); assert.equal(gone, false); assert.deepEqual(gpu.faults, []);
});

test('numbers that lie close together are written in one go', async () => {
    const {gpu, renderer, scene, into, look} = await world(), all = Array.from({length:12}, () => T.uniform(0)), target = into('a'); scene.add(new T.Mesh(box(), plain('many', {colorNode:all.reduce((sum, u) => sum.add(u), T.float(0)).toVec3()}))); look(target); const {queue} = renderer.backend.device, own = queue.writeBuffer; let writes = 0; queue.writeBuffer = (...a) => { writes++; return own(...a); };          // (whoever counts sees three's own calls as well)
    for (const k of [1, 4, 7, 10]) all[k].value = k / 16; look(target); assert.equal(writes, 1); gpu.draws.length = 0; look(target); const [list] = gpu.draws[0].buffers.map(b => [...b]).filter(b => b.includes(10 / 16)); for (const k of [1, 4, 7, 10]) assert.ok(list.includes(k / 16)); assert.equal(writes, 1, 'and nothing if nothing has changed');
});

test('the whole page: in every picture, with everything that moves, each job finds all as it was', async () => {
    const page = await wholePage('earth', {weather:'storm'}), {renderer, pipeline, camera} = page, {jobs} = renderer.backend, log = console.log; console.log = () => {}; const {gpu} = page, before = {...jobs.stats};
    try { for (let i = 0; i < 12; i++) { renderer._nodes.nodeFrame.update(); camera.position.x += 0.4; camera.rotation.y += 0.05; camera.updateMatrixWorld(true); page.step?.(1 / 30); const behind = await pipeline.look?.(); void behind; await pipeline.render(); } } finally { console.log = log; }
    const many = jobs.stats.jobs - before.jobs, times = jobs.stats.handedOver - before.handedOver; assert.ok(many > 60 && times < many / 2, `${many} jobs, handed over ${times} times`); assert.deepEqual(gpu.faults, []); assert.deepEqual(page.said.filter(s => s.startsWith('error')), []);
});
