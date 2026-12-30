import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, quad, faults} from './fixtures/real-shaders.mjs';
import {makeSnowField} from '../engine/snow_field.js';

/** Draws nothing and remembers what it was asked to draw, and into what. */
const pretend = () => ({drawn:[], shadowMap:{enabled:true}, coordinateSystem:T.WebGPUCoordinateSystem, contextNode:null, target:null, autoClear:true, toneMapping:0, toneMappingExposure:1,
    outputColorSpace:'srgb', getRenderTarget() { return this.target; }, getActiveCubeFace:() => 0, getActiveMipmapLevel:() => 0, getRenderObjectFunction:() => null, getPixelRatio:() => 1, getMRT:() => null, getScissorTest:() => false,
    getClearColor:c => c, getClearAlpha:() => 1, setClearColor() {}, setRenderTarget(t) { this.target = t; }, setMRT() {}, setRenderObjectFunction() {}, setPixelRatio() {}, setScissorTest() {},
    render(what) { this.drawn.push({what:what.material?.name || what.type, into:this.target?.texture?.name, instances:what.geometry?.instanceCount, part:this.target?.viewport.toArray(), wiped:this.autoClear}); }});
const place = () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 500); camera.position.set(0, 1.7, 0); camera.updateMatrixWorld(true);
    const ground = new T.Mesh(new T.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()); scene.add(ground); scene.updateMatrixWorld(true);
    return {scene, camera, ground, field:makeSnowField(T, {scene, resolution:256})};
};

test('every shader of the snow field builds and reads nothing before it is written', () => {
    const {scene, camera, field} = place(), world = {scene, camera, lights:[]}, shaders = {};
    for (const material of field.materials) shaders[material.name] = shaderOf(world, [field.markMesh, field.stripMesh].find(m => m.material === material) ?? quad(material), {target:field.pictures.cover});
    const reader = new T.MeshBasicNodeMaterial();
    reader.positionNode = T.positionLocal.add(T.vec3(0, field.height(T.positionWorld.xz), 0));
    reader.fragmentNode = field.lying(T.positionWorld.xz).add(field.support(T.positionWorld.xz)).add(field.seen(T.positionWorld, T.uniform(0.05), T.uniform(1), T.uniform(0.01), T.vec2(0)).w);
    shaders.reader = shaderOf(world, quad(reader));
    assert.deepEqual(faults(shaders), []);
    assert.ok(shaders.reader.fragment.match(/textureSampleLevel/g)?.length >= 2, 'the cover is read with a filter from the first shader on');
    for (const [name, {fragment}] of Object.entries(shaders)) assert.ok(fragment.length > 200, name);
    // On a wall that stands on round numbers the distance to its edge is exactly nothing in a whole row of cells: sign() of
    // that is no side at all, and the wall had no outline.
    assert.doesNotMatch(shaders['Snow: outlines'].fragment, /\bsign\s*\(/);
    if (process.env.SNOW_SHADERS) for (const [name, {vertex, fragment}] of Object.entries(shaders)) console.log(`---- ${name}\n${vertex}\n${fragment}`);
    field.dispose();
});

test('nothing is drawn while no snow lies, and prints are kept in a list', async () => {
    const {camera, field} = place(), renderer = pretend();
    assert.equal(await field.prepare(renderer, camera, 0), false);
    assert.equal(renderer.drawn.length, 0);
    await field.prepare(renderer, camera, 1, {growing:0.01});
    assert.ok(renderer.drawn.some(d => d.into?.startsWith('snow-heights')) && renderer.drawn.some(d => d.into === 'snow-cover'));
    assert.ok(Math.abs(field.uniforms.depth.value - 0.01) < 1e-9);
    field.step({x:0, z:0, heading:0, side:'left'}); renderer.drawn.length = 0;
    await field.prepare(renderer, camera, 1.01, {});
    assert.deepEqual(renderer.drawn.map(d => d.what), ['Snow: marks', 'Snow: the cover', 'Snow: marks', 'Snow: marks', 'Snow: for the paint']);
    assert.equal(renderer.drawn[0].instances, 1);
    camera.position.x = 200; camera.updateMatrixWorld(true); await field.prepare(renderer, camera, 2, {});
    camera.position.x = 0; camera.updateMatrixWorld(true); renderer.drawn.length = 0;
    await field.prepare(renderer, camera, 3, {});
    assert.ok(renderer.drawn.some(d => d.what === 'Snow: marks' && d.instances === 1), 'the print is there again when the window comes back');
    field.dispose();
});

test('the scene is drawn from above again only when something in it has moved', async () => {
    const {scene, camera, field} = place(), renderer = pretend(), pictures = () => renderer.drawn.filter(d => d.into?.startsWith('snow-heights')).length;
    const crate = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardNodeMaterial()); crate.position.set(3, 0.5, 0); scene.add(crate); scene.updateMatrixWorld(true);
    field.set(0.2); await field.prepare(renderer, camera, 0);
    assert.equal(pictures(), 1);
    for (let i = 1; i < 60; i++) { camera.position.x = i * 0.015; camera.updateMatrixWorld(true); await field.prepare(renderer, camera, i / 30); }
    assert.equal(pictures(), 1, 'standing things are drawn once');
    crate.position.x = 4; crate.updateMatrixWorld(true); await field.prepare(renderer, camera, 3);
    assert.equal(pictures(), 2);
    const far = new T.Mesh(crate.geometry, crate.material); far.position.set(300, 0, 0); scene.add(far); scene.updateMatrixWorld(true); await field.prepare(renderer, camera, 4);
    assert.equal(pictures(), 2, 'what is far outside of the window does not matter');
    field.dispose();
});

test('what presses the snow is seen from below and is no ground for it', async () => {
    const {scene, camera, field} = place(), renderer = pretend(); let seen = {};
    const ball = new T.Mesh(new T.SphereGeometry(0.4), new T.MeshStandardNodeMaterial()); ball.position.set(1, 0.3, 0); scene.add(ball); scene.updateMatrixWorld(true);
    renderer.render = function (what, eye) { const into = this.target?.texture?.name; if (what.isScene && into === 'snow-seen') { const from = eye.up.z < 0 ? 'above' : 'below'; seen[from] = []; what.traverseVisible(o => o.isMesh && seen[from].push(o)); } this.drawn.push({what:what.material?.name || what.type, into}); };
    field.addPresser(ball); field.set(0.2); await field.prepare(renderer, camera, 0);
    assert.ok(!seen.above.includes(ball) && seen.below.includes(ball) && seen.below.length === 1);
    assert.ok(renderer.drawn.some(d => d.what === 'Snow: pressed by objects'));
    assert.equal(ball.visible, true); assert.equal(ball.material.isMeshStandardNodeMaterial, true, 'the scene has its own materials back');
    renderer.drawn.length = 0; await field.prepare(renderer, camera, 0.05); assert.equal(renderer.drawn.length, 0, 'at rest it costs nothing');
    ball.position.x = 1.1; ball.updateMatrixWorld(true); seen = {}; await field.prepare(renderer, camera, 0.1);
    assert.ok(seen.below?.includes(ball) && !seen.above);
    ball.visible = false; renderer.drawn.length = 0; await field.prepare(renderer, camera, 0.2);
    assert.ok(!renderer.drawn.some(d => d.what === 'Snow: pressed by objects'), 'what is not there leaves no imprint');
    field.dispose();
});

test('the window moves by whole texels, and everything is given back', async () => {
    const {camera, field} = place(), renderer = pretend(), u = field.uniforms; let released = 0;
    for (const p of Object.values(field.pictures).flat()) p.addEventListener('dispose', () => released++);
    field.set(0.1); camera.position.set(123.456, 2, -77.7); camera.updateMatrixWorld(true); await field.prepare(renderer, camera, 0);
    for (const v of [u.center.value.x, u.center.value.y]) assert.ok(Math.abs(v / field.texel - Math.round(v / field.texel)) < 1e-6);
    assert.ok(Math.hypot(u.center.value.x - 123.456, u.center.value.y + 77.7) < field.texel * 8);
    const all = Object.values(field.pictures).flat().length;
    field.clear(); assert.equal(u.ready.value, 0); assert.equal(released, all, 'after a thaw the memory is free again');
    renderer.drawn.length = 0; await field.prepare(renderer, camera, 1); assert.equal(renderer.drawn.length, 0);
    field.clear(); assert.equal(released, all, 'and is not given back twice');
    field.set(0.1); await field.prepare(renderer, camera, 2);
    for (const into of ['snow-heights', 'snow-bed', 'snow-state', 'snow-cover', 'snow-near-marks']) assert.ok(renderer.drawn.some(d => d.into?.startsWith(into)), `the next snowfall draws ${into} anew`);
    field.dispose(); field.dispose(); assert.equal(released, all * 2);
});

test('tracks go on as paint where the sheet ends, in a half of its own of the picture that every material reads anyway', async () => {
    const {camera, field} = place(), renderer = pretend(), size = field.stats.resolution, far = () => renderer.drawn.filter(d => d.into === 'snow-paint' && d.part[1] === size);
    field.set(0.2); field.roll({from:{x:0, z:-40}, to:{x:0, z:-40.6}}); await field.prepare(renderer, camera, 0);
    assert.ok(!renderer.drawn.some(d => d.what === 'Snow: marks' && d.into !== 'snow-paint' && d.instances), 'forty metres off is beyond both windows of the sheet');
    assert.deepEqual(far().map(d => d.what), ['Snow: no marks far out', 'Snow: marks']); assert.equal(far()[1].instances, 1);
    assert.ok(renderer.drawn.filter(d => d.into === 'snow-paint').every(d => !d.wiped), 'neither half is wiped when the other is drawn');
    renderer.drawn.length = 0; field.step({x:0, z:-1}); await field.prepare(renderer, camera, 0.01);
    assert.deepEqual(far().map(d => [d.what, d.instances]), [['Snow: marks', 1]], 'a new print is only added');
    renderer.drawn.length = 0; camera.position.x = 12; camera.updateMatrixWorld(true); await field.prepare(renderer, camera, 0.02);
    assert.deepEqual(far().map(d => d.instances), [undefined, 2], 'who has walked on sees all of them drawn again');
    field.dispose();
});

test('what is lower than the snow is deep lies in it, whatever its shape', async () => {
    const w = await makeWorld('earth'), wall = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardNodeMaterial()); w.scene.add(wall); w.weather.wrapMaterial(wall.material, wall);
    const {fragment, textures} = shaderOf(w, wall, {lit:true}), snow = textures.filter(name => /^snow/.test(name));
    // a steep face is asked for a step before it, and lost up to the depth of the snow
    assert.match(fragment, /smoothstep\( 0\.92, 1\.12, nodeVar\d+ \)/); assert.match(fragment, /mix\( nodeVar\d+\.z, -1\.0, nodeVar\d+ \)/);
    assert.ok(snow.length <= 1, snow.join()); assert.deepEqual(faults({wall:shaderOf(w, wall, {lit:true})}), []);
    w.weather.dispose(); w.sky.dispose?.();
});
