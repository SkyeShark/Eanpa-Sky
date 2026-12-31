import test from 'node:test';
import assert from 'node:assert/strict';
import {wholePage} from './fixtures/whole-page.mjs';
import {plainSteps} from './fixtures/real-shaders.mjs';

// A browser gives a shader sixteen textures unless the page asks for more. A plain material keeps to that with everything on: rain,
// snow, cloud shadow, sun shadow, contact shadow, reflections. (Whoever brings maps of his own asks for more, see engine/WEATHER.md.)
for (const sky of ['earth', 'ringworld', 'shieldworld']) test(`${sky}: a plain material needs no more textures than every browser gives`, async () => {
    const page = await wholePage(sky), stone = page.pictures('stone'), names = stone.map(p => p.name).join(', ');
    assert.ok(stone.length > 10, `the scene is drawn with everything on (${stone.length} textures: ${names})`);
    assert.ok(stone.length <= 16, `${stone.length} textures: ${names}`);
    assert.ok(page.pictures('chrome').length <= 16); assert.deepEqual(page.said.filter(s => s.startsWith('error')), []);
    // Every world lights the land with the same lights: one more would be other text in every shader of the land, and all of it compiled anew for another world.
    const lights = []; page.scene.traverse(o => { if (o.isLight) lights.push(o.type); }); assert.deepEqual(lights.sort(), ['DirectionalLight', 'HemisphereLight', 'PointLight', 'SpotLight'], sky);
    // What the mirror ball and the probe around the viewer take is drawn with the shaders of the viewer's own picture: the stone has one, and no second one for them.
    assert.ok(page.pipeline.localProbe.stats.faces > 1); assert.equal([...page.renderer._pipelines.programs.fragment.values()].filter(p => p.name === 'stone').length, 1, `${sky}: shaders of the stone`);
    // and none of its shaders holds what Firefox refuses
    const {vertex, fragment} = page.renderer._pipelines.programs, texts = [...vertex.keys(), ...fragment.keys()]; assert.ok(texts.length > 30, `${texts.length} shaders`); assert.deepEqual(texts.flatMap(plainSteps), []);
});
