import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {diskLoader, loadPlants, makeVegetationScene, withDisk} from './fixtures/real-plants.mjs';

// The planting of the desert with its real files: who stands where, which level shows, what the snow does, and the shaders.
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const plants = await quietly(() => loadPlants(diskLoader()));
const terrain = {heightAt:(x, z) => 3 + x * 0.01 + z * 0.002};
const grow = (more = {}) => withDisk(() => makeVegetationScene(T, {terrain, plants, snowOf:() => null, ...more}));
const shown = (scene, name) => scene.group.children.filter(m => m.name.startsWith(name));

test('every place has one plant at one level, near ones in full, far ones as a picture', async () => {
    const scene = await grow(), eye = new T.PerspectiveCamera(); eye.position.set(0, 5, 96); scene.update(eye, 0, true);
    const {individuals} = scene.diagnostics; assert.deepEqual(individuals.map(p => p.name), ['saguaro_grown', 'saguaro_young', 'joshua_tree_grown', 'joshua_tree_young']);
    assert.equal(individuals.slice(0, 2).reduce((n, p) => n + p.places.length, 0), 760); assert.equal(individuals.slice(2).reduce((n, p) => n + p.places.length, 0), 430);
    for (const plant of individuals) {
        assert.equal(plant.levels.length, 4); assert.deepEqual(plant.levels.map(l => l.meshes.length > 0), [true, true, true, true]);
        const near = plant.places.filter(p => p.currentLod !== null); assert.equal(plant.counts.reduce((a, b) => a + b), near.length);
        for (const p of near) { const far = p.currentDistance / p.scale, {from} = plant.levels[p.currentLod], next = plant.levels[p.currentLod + 1]?.from ?? Infinity; assert.ok(far >= from && far < next, `${plant.name} at ${far.toFixed(0)} m shows level ${p.currentLod}`); }
        plant.levels.forEach((l, i) => l.meshes.forEach(m => assert.equal(m.count, plant.counts[i])));
        assert.ok(plant.places.every(p => Math.abs(p.y - terrain.heightAt(p.x, p.z)) < 0.35), 'they stand on the ground');
    }
    // grown ones as tall as the layout wants them, young ones in their own size
    const tall = name => individuals.find(p => p.name === name).places.map(p => p.scale); assert.ok(Math.max(...tall('saguaro_grown')) * 8.02 < 11.6 && Math.min(...tall('saguaro_grown')) * 8.02 > 6); assert.ok(tall('saguaro_young').every(s => s >= 0.8 && s <= 1.2));
    // (walking changes the levels, standing still uploads nothing)
    const [first] = individuals, mesh = first.levels[0].meshes[0], place = first.places[0]; eye.position.set(place.x + 3, place.y + 2, place.z); scene.update(eye, 1); assert.equal(place.currentLod, 0);
    const {version} = mesh.instanceMatrix; scene.update(eye, 2); assert.equal(mesh.instanceMatrix.version, version); scene.dispose(); assert.equal(scene.group.children.length, 0);
});

test('near plants wear caps of snow in their own turn and size, far ones are white, and another sky brings another snow', async () => {
    const w = await makeWorld('earth'); let snow = w.weather.snow; const scene = await grow({snowOf:() => snow}), eye = new T.PerspectiveCamera(), [saguaro, , joshua] = scene.diagnostics.individuals;
    const place = joshua.places[0]; eye.position.set(place.x + 4, place.y + 2, place.z); eye.updateMatrixWorld(true); scene.update(eye, 0, true); assert.ok(!shown(scene, 'snow').some(m => m.visible), 'without snow nothing is made');
    snow.set(0.2); scene.update(eye, 0.1); const caps = shown(scene, 'snow').filter(m => m.visible); assert.ok(caps.length >= 4, `${caps.length} bodies of snow`); assert.ok(caps.every(m => m.isInstancedMesh));
    assert.ok(caps.some(m => m.count === joshua.counts[0] && m.count > 0), 'as many as there are trees near by');
    const triangles = caps.reduce((n, m) => n + m.count * m.geometry.index.count / 3, 0); assert.ok(triangles > 500 && triangles < 1.5e6, `${triangles} triangles of snow are drawn`);
    snow = null; scene.update(eye, 0.2); assert.equal(shown(scene, 'snow').length, 0); assert.ok(saguaro.snow === null); scene.dispose(); w.dispose();
});

test('no shader of a plant reads what is not written, and none needs more pictures than a browser allows', async () => {
    const w = await makeWorld('earth'), scene = await grow(), eye = w.camera; w.scene.add(scene.group); scene.update(eye, 0, true);
    await quietly(() => { w.sky.wrapCloudShadows(w.scene); w.weather.wrapScene({budget:Infinity}); });
    const shaders = {}; for (const mesh of scene.group.children) if (/grown/.test(mesh.name)) { mesh.count ||= 1; shaders[mesh.name] = shaderOf(w, mesh, {lit:true}); }
    assert.ok(Object.keys(shaders).length >= 20); assert.deepEqual(faults(shaders), []);
    for (const [name, {textures}] of Object.entries(shaders)) assert.ok(new Set(textures).size <= 16, `${name} reads ${new Set(textures).size} pictures: ${[...new Set(textures)].join(', ')}`);
    scene.dispose(); w.dispose();
});
