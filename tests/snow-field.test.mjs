import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, shaderOf, quad, faults} from './fixtures/real-shaders.mjs';
import {makeSnowField} from '../engine/snow_field.js';

/** Draws nothing and remembers what it was asked to draw, and into what. */
const pretend = () => ({drawn:[], shadowMap:{enabled:true}, coordinateSystem:T.WebGPUCoordinateSystem, contextNode:null, target:null, autoClear:true, toneMapping:0, toneMappingExposure:1,
    outputColorSpace:'srgb', getRenderTarget() { return this.target; }, getActiveCubeFace:() => 0, getActiveMipmapLevel:() => 0, getRenderObjectFunction:() => null, getPixelRatio:() => 1, getMRT:() => null, getScissorTest:() => false,
    getClearColor:c => c, getClearAlpha:() => 1, setClearColor() {}, setRenderTarget(t) { this.target = t; }, setMRT() {}, setRenderObjectFunction() {}, setPixelRatio() {}, setScissorTest() {},
    render(what) { this.drawn.push({what:what.material?.name || what.type, into:this.target?.texture?.name, instances:what.geometry?.instanceCount}); }});
const place = () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 500); camera.position.set(0, 1.7, 0); camera.updateMatrixWorld(true);
    const ground = new T.Mesh(new T.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()); scene.add(ground); scene.updateMatrixWorld(true);
    return {scene, camera, ground, field:makeSnowField(T, {scene, resolution:256})};
};

test('every shader of the snow field builds and reads nothing before it is written', () => {
    const {scene, camera, field} = place(), world = {scene, camera, lights:[]}, shaders = {};
    for (const material of field.materials) shaders[material.name] = shaderOf(world, material === field.markMesh.material ? field.markMesh : quad(material), {target:field.pictures.cover});
    const reader = new T.MeshBasicNodeMaterial();
    reader.positionNode = T.positionLocal.add(T.vec3(0, field.height(T.positionWorld.xz), 0));
    reader.fragmentNode = field.lying(T.positionWorld.xz).add(field.support(T.positionWorld.xz)).add(field.trodden(T.positionWorld.xz));
    shaders.reader = shaderOf(world, quad(reader));
    assert.deepEqual(faults(shaders), []);
    for (const [name, {fragment}] of Object.entries(shaders)) assert.ok(fragment.length > 200, name);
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
    assert.deepEqual(renderer.drawn.map(d => d.what), ['Snow: marks', 'Snow: the cover', 'Snow: marks', 'Snow: trodden to the ground']);
    assert.equal(renderer.drawn[0].instances, 1);
    camera.position.x = 200; camera.updateMatrixWorld(true); await field.prepare(renderer, camera, 2, {});
    camera.position.x = 0; camera.updateMatrixWorld(true); renderer.drawn.length = 0;
    await field.prepare(renderer, camera, 3, {});
    assert.ok(renderer.drawn.some(d => d.what === 'Snow: marks' && d.instances === 1), 'the print is there again when the window comes back');
    field.dispose();
});
