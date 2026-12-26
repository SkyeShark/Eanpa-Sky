import test from 'node:test';
import assert from 'node:assert/strict';
import {wholePage} from './fixtures/whole-page.mjs';

// A browser gives a shader sixteen textures unless the page asks for more. A plain material keeps to that with everything on: rain,
// snow, cloud shadow, sun shadow, contact shadow, reflections. (Whoever brings maps of his own asks for more, see engine/WEATHER.md.)
for (const sky of ['earth', 'ringworld', 'shieldworld']) test(`${sky}: a plain material needs no more textures than every browser gives`, async () => {
    const page = await wholePage(sky), stone = page.pictures('stone'), names = stone.map(p => p.name).join(', ');
    assert.ok(stone.length > 10, `the scene is drawn with everything on (${stone.length} textures: ${names})`);
    assert.ok(stone.length <= 16, `${stone.length} textures: ${names}`);
    assert.ok(page.pictures('chrome').length <= 16); assert.deepEqual(page.said.filter(s => s.startsWith('error')), []);
});
