import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorld, shaderOf, parts, faults} from './fixtures/real-shaders.mjs';

// On the ring the clouds follow the band, which is another path through the same shaders.
test('no shader of the ring reads a value before it is written', async () => {
    const w = await makeWorld('ringworld'), shaders = {};
    for (const name of ['clouds', 'clear way', 'shadow map', 'your material']) shaders[name] = await parts[name](w);
    shaders.tornado = shaderOf(w, w.scene.getObjectByName('weather_tornado'));
    assert.deepEqual(faults(shaders), []);
    w.dispose();
});
