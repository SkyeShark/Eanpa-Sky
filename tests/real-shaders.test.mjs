import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, parts, faults, pretend} from './fixtures/real-shaders.mjs';
import {makeSpatialCloudPass} from '../src/cloudspatial.js';

// The shaders that are really sent to the graphics card, read as text. A value that is
// computed in one branch and read in another is zero there: nothing fails, and something
// is missing from the picture. (qa/shader-assignments.mjs tells how that happens.)

test('no shader of the sky or the weather reads a value before it is written', async () => {
    const w = await makeWorld('earth'), shaders = {};
    for (const [name, make] of Object.entries(parts)) shaders[name] = await make(w);
    for (const [i, mesh] of w.weather.pipelineWarmupObjects().entries()) shaders[`${mesh.name || 'weather mesh'} ${i}`] = shaderOf(w, mesh);
    assert.ok(Object.keys(shaders).some(name => name.startsWith('weather_tornado')) && Object.keys(shaders).length > 15);
    assert.deepEqual(faults(shaders), []);
    // Every cloud picture must come from the same bodies, or they would disagree.
    for (const name of ['clouds', 'clear way', 'shadow map', 'panorama', 'reflection bake'])
        assert.ok(shaders[name].textures.includes('eanpa_cloud_bodies') && shaders[name].textures.includes('eanpa_cloud_billows'), `${name} draws its own clouds`);
    assert.ok(shaders['your material'].textures.includes('cloud-column-transmittance'), 'the ground takes the shadows of the clouds');
    for (const [name, {textures}] of Object.entries(shaders)) assert.ok(new Set(textures).size <= 16, `${name} reads ${textures.length} textures`);
    w.dispose();
});

test('nor do those of a host that does not ask for the noise texture', {todo:'five values of the high cloud sheet, which is to be removed'}, async () => {
    // Every tier passes `densityCache`; without it the high sheet computes its noise itself.
    const w = await makeWorld('earth', {densityCache:null});
    assert.deepEqual(faults({'shadow map':parts['shadow map'](w)}), []);
    w.dispose();
});

test('Performance shows two panoramas, the live clouds and the ice in one shader', async () => {
    const w = await makeWorld('earth', {cloudDisplayCapture:{width:1024, height:160, bands:40}});
    const pass = makeSpatialCloudPass(T, pretend(), w.camera, {div:2});
    assert.equal(pass.attach(w.scene, w.sky), true);
    const display = shaderOf(w, pass.proxy);
    assert.deepEqual(faults({display}), []);
    for (const name of ['eanpa-cloud-panorama-0', 'eanpa-cloud-panorama-1', 'eanpa-cloud-distance-0', 'eanpa-cloud-distance-1', 'eanpa_current_spatial_clouds'])
        assert.ok(display.textures.includes(name), `${name} is missing`);
    pass.dispose(); w.dispose();
});

test('the shield is not shaded by the map that belongs to the ground', async () => {
    // That map follows the sun and not the eye: on the shield it would leave dark patches beside the clouds.
    const w = await makeWorld('shieldworld');
    const {shield} = (await globalThis.makeRedGiant({opts:{shield:true}})).attach({scene:w.scene, sky:w.sky});
    const shader = shaderOf(w, shield);
    assert.deepEqual(shader.textures, []);
    assert.deepEqual(faults({shader}), []);
    w.dispose();
});
