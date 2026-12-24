import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {snowShading} from '../engine/snow_shading.js';
import {makeSnowPaint} from '../engine/snow_paint.js';

test('the paint goes on any lit material and keeps its own way of throwing light back', async () => {
    const w = await makeWorld('earth'), paint = makeSnowPaint(T, {shading:snowShading(T), cover:T.uniform(1), pixelWorldScale:T.uniform(0.001)});
    const plain = new T.MeshStandardNodeMaterial(), lacquer = new T.MeshPhysicalNodeMaterial({clearcoat:1, clearcoatRoughness:0.1}), shaders = {};
    for (const [name, material] of Object.entries({plain, lacquer})) {
        const mesh = new T.Mesh(new T.BoxGeometry(), material); w.scene.add(mesh);
        paint.coat(material, {open:() => T.smoothstep(0, 1, T.positionWorld.y)});
        shaders[name] = shaderOf(w, mesh, {lit:true});
    }
    assert.deepEqual(faults(shaders), []);
    assert.ok(/clearcoat/i.test(shaders.lacquer.fragment) && !/clearcoatSpecularDirect/i.test(shaders.plain.fragment), 'a car keeps its clear coat below the snow');
    assert.deepEqual(shaders.plain.textures.filter(name => !/DFG/i.test(name) && name !== 'without a name'), [], 'it needs no picture of its own');
    for (const {fragment} of Object.values(shaders)) assert.ok(fragment.includes('snowRelief'), 'the same relief as the sheet');
    w.dispose();
});
