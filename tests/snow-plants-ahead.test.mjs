import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {diskLoader, loadPlants, makeVegetationScene, withDisk} from './fixtures/real-plants.mjs';

// What snow will need on plants is there before any falls: the numbers their leaves ask for, their shaders, and the light of the sky.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
const {makeSnow} = await import('../engine/snow.js');
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
/** what the renderer complains about while `work` runs */
const complaints = async work => { const said = [], {warn, error, log} = console; console.warn = console.error = (...a) => said.push(a.join(' ')); console.log = () => {}; try { await work(); } finally { Object.assign(console, {warn, error, log}); } return said; };

/** A stem with a bough, and blades around its end; `seats`: it names the places where snow rests. */
const tree = ({seats = false} = {}) => {
    const root = new T.Group(), wood = new T.Mesh(new T.CylinderGeometry(0.1, 0.1, 2, 10, 12).rotateZ(Math.PI / 2).translate(1, 2, 0), new T.MeshStandardNodeMaterial({name:'bark'})), at = [], up = [], uv = [], places = [];
    for (let i = 0; i < 160; i++) { const a = i * 2.4, r = 0.3, h = 2.05 + i % 7 / 30; at.push(2, 2, 0, 2 + Math.cos(a + 0.05) * r, h, Math.sin(a + 0.05) * r, 2 + Math.cos(a) * r, h, Math.sin(a) * r); up.push(0, 1, 0, 0, 1, 0, 0, 1, 0); uv.push(0, 0, 0, 1, 1, 1); }
    for (let x = 0.1; x < 1.7; x += 0.014) for (let z = -0.08; z < 0.08; z += 0.014) places.push(x, 2 + Math.sqrt(0.01 - z * z), z);
    for (let x = -0.25; x < 0.25; x += 0.014) for (let z = -0.25; z < 0.25; z += 0.014) if (Math.hypot(x, z) < 0.25) places.push(2 + x, 2.15 - x * x - z * z, z);
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(at, 3)).setAttribute('normal', new T.Float32BufferAttribute(up, 3)).setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    const leaves = new T.Mesh(g, new T.MeshStandardNodeMaterial({name:'blades', side:T.DoubleSide})); leaves.userData.snowSoft = true; if (seats) leaves.userData.snowSeats = Float32Array.from(places); root.add(wood, leaves); return root;
};

test('the first flake builds no shader for a plant that was dressed behind the loading screen', async () => {
    for (const seats of [true, false]) {
        const gpu = pretendGPU(), built = []; for (const k of ['createRenderPipeline', 'createRenderPipelineAsync']) { const make = gpu.device[k]; gpu.device[k] = d => { built.push(d.label); return make(d); }; }
        const renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 200), sun = new T.DirectionalLight(0xffffff, 3); renderer.shadowMap.enabled = true; sun.castShadow = true; sun.position.set(2, 6, 3);
        camera.position.set(1, 2, 5); camera.lookAt(1, 2, 0); camera.updateMatrixWorld(true); const plant = tree({seats}); scene.add(plant, sun, sun.target, new T.Mesh(new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()));
        const snow = makeSnow(T, {scene}), handle = snow.dressPlant(plant), ahead = snow.meshes(); assert.ok(ahead.length > 2, 'a stand-in for what will lie on the plant');
        for (const mesh of ahead) mesh.visible = true; renderer.render(scene, camera); for (const mesh of ahead) mesh.visible = false; await snow.warm(renderer, camera); renderer.render(scene, camera);
        const n = built.length; let frames = 0; assert.ok(n > 3);
        for (; frames < 900 && !handle.built; frames++) { snow.update(1 / 60, camera, {fall:1, limit:0.25}); await snow.prepare(renderer, camera); renderer.render(scene, camera); }
        snow.set(0.2); for (let i = 0; i < 3; i++) { snow.update(1 / 60, camera, {fall:1, limit:0.25}); await snow.prepare(renderer, camera); renderer.render(scene, camera); }
        assert.ok(handle.built && frames > 1); assert.ok(handle.meshes.some(m => m.visible)); assert.deepEqual(built.slice(n), [], seats ? 'a plant that names its places' : 'any plant'); snow.dispose();
    }
});

test('no leaf of the desert\'s plants is ever asked for a number that it does not have', async () => {
    const plants = await quietly(() => loadPlants(diskLoader())), w = await makeWorld('earth'), {snow} = w.weather, scene = await withDisk(() => makeVegetationScene(T, {terrain:{heightAt:() => 0}, plants, snowOf:() => snow})); w.scene.add(scene.group);
    const joshua = scene.diagnostics.individuals.find(p => p.name === 'joshua_tree_grown'), place = joshua.places[0]; w.camera.position.set(place.x + 4, 2, place.z); w.camera.updateMatrixWorld(true);
    await quietly(() => { w.weather.wrapScene({budget:Infinity}); }); scene.update(w.camera, 0, true);
    const all = () => scene.group.children.filter(m => !m.userData.farPicture && !/snow/.test(m.name) && /leaves|spines|fruit/.test(m.material.name)), look = () => complaints(() => { for (const mesh of all()) { mesh.count ||= 1; const {fragment} = shaderOf(w, mesh); assert.ok(mesh.geometry.attributes.snowOpen, mesh.name); assert.match(fragment, /snowNoise/); } });
    assert.ok(all().length >= 8); assert.deepEqual((await look()).filter(s => /not found/.test(s)), [], 'before any snow');
    const ready = all().map(m => m.material.version); snow.set(0.004); for (let t = 0.1, i = 0; i < 4; i++) scene.update(w.camera, t += 0.1); assert.deepEqual((await look()).filter(s => /not found/.test(s)), [], 'while it is being built');
    snow.set(0.2); for (let t = 1; t < 400 && scene.diagnostics.individuals.some(p => !p.snow.built); t += 0.1) scene.update(w.camera, t); assert.deepEqual(all().map(m => m.material.version), ready, 'no leaf is compiled anew'); const open = all().map(m => Math.max(...m.geometry.attributes.snowOpen.array)); assert.ok(open.every(v => v > 0.5), open.join());
    scene.dispose(); for (const mesh of all()) assert.ok(!mesh.geometry.attributes.snowOpen); w.dispose();
});

test('a leaf that shares its material with a dressed plant and is not dressed itself is white where it looks up, and nobody complains', async () => {
    const w = await makeWorld('earth'), plant = tree({seats:true}), [, blades] = plant.children, other = new T.Mesh(blades.geometry.clone(), blades.material); w.scene.add(plant, other); w.weather.snow.set(0.2); const handle = w.weather.snow.dressPlant(plant); handle.update();
    assert.ok(!other.geometry.attributes.snowOpen); const said = await complaints(() => { const {fragment, vertex} = shaderOf(w, other); assert.doesNotMatch(vertex + fragment, /snowOpen/); assert.match(shaderOf(w, blades).vertex, /snowOpen/); assert.deepEqual(faults({other:shaderOf(w, other)}), []); });
    assert.deepEqual(said.filter(s => /not found/.test(s)), []); w.dispose();
});

test('who shakes one tree leaves the snow on another that wears the same leaves', async () => {
    const w = await makeWorld('earth'), {snow} = w.weather, [a, b] = [tree(), tree()]; b.children[1].material = a.children[1].material; w.scene.add(a, b); w.scene.updateMatrixWorld(true); snow.set(0.2); for (const one of [a, b]) snow.dressPlant(one).update();
    const side = 48, sky = new T.HemisphereLight(0xffffff, 0xffffff, 3), camera = new T.PerspectiveCamera(20, 1, 0.1, 50), white = ({children:[, blades]}) => {        // from above, how light the blades are
        const cpu = new Cpu(), into = {d:new Float32Array(side * side * 4), w:side, h:side, c:4, type:T.FloatType}; sky.updateMatrixWorld(true); camera.position.set(2, 5, 0.01); camera.lookAt(2, 2, 0); camera.updateMatrixWorld(true); camera.updateProjectionMatrix(); cpu.camera = camera; cpu.wide = cpu.tall = side;
        blades.material.color.set(0x102008); cpu.mesh(blades, camera, into, {world:{lit:true, lights:[sky], scene:new T.Scene(), camera}}); let sum = 0, n = 0; for (let i = 0; i < side * side; i++) if (into.d[i * 4 + 3]) { sum += into.d[i * 4]; n++; } assert.ok(n > 100); return sum / n;
    };
    const before = [white(a), white(b)]; assert.ok(before[0] > 0.1 && before[1] > 0.1, `${before}`); snow.shake(a); assert.ok(white(a) < before[0] * 0.4, `${white(a)} after ${before[0]}`); assert.equal(white(b), before[1]);
    snow.shake(b); assert.ok(white(b) < before[1] * 0.4); w.dispose();
});

test('the snow on plants has the light of the sky, whether it is handed out before or after they are dressed', () => {
    const scene = new T.Scene(), plant = tree({seats:true}), late = tree({seats:true}); scene.add(plant, late); const snow = makeSnow(T, {scene}), handle = snow.dressPlant(plant), sky = new T.Texture(), of = h => h.meshes.map(m => m.material);
    // a host that gives it to every material that is in the scene when it starts
    const found = new Set(); scene.traverse(o => { if (o.isMesh) found.add(o.material); }); snow.set(0.2); handle.update(); assert.ok(of(handle).length >= 2 && of(handle).every(m => found.has(m)), 'what lies on the plant wears something that the host has met');
    // and one that gives it to the snow on the ground alone
    snow.surface.material.envMap = sky; handle.update(); assert.ok(of(handle).every(m => m.envMap === sky)); const other = snow.dressPlant(late); other.update(); assert.ok(of(other).every(m => m.envMap === sky && of(handle).includes(m)), 'all plants wear the same');
    handle.shake(1); assert.equal(handle.meshes[0].userData.snowThrown.value, 1); assert.equal(other.meshes[0].userData.snowThrown.value, 0, 'but each throws off its own'); snow.dispose(); let left = 0; scene.traverse(o => { if (/snow/.test(o.name)) left++; }); assert.equal(left, 0);
});

test('the scene dresses its plants and its buildings after the weather is there and before light and shaders are handed out', () => {
    const text = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n'), at = s => { const i = text.indexOf(s); assert.ok(i > 0, s); return i; }, ready = at('await active.preloadWeather()');
    for (const dressed of [at('vegetation.update(camera, t, true);'), at('snow?.capBuilding?.(temple.group')]) { assert.ok(ready < dressed); for (const s of ['wrapCloudShadows?.(scene)', 'reflectionPipeline = makeReflectionPipeline(']) assert.ok(dressed < at(s), s); }
});
