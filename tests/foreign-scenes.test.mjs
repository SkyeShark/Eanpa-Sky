import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, quad, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

// Weather in scenes that were made elsewhere: loaded models, trees with levels of detail, copies packed
// by view, land that comes and goes, and a weather that is taken away and replaced.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
const {makeSnow} = await import('../engine/snow.js');

const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const twice = text => { const names = [...text.matchAll(/^\s*fn (\w+)/gm)].map(m => m[1]); return names.filter((n, i) => names.indexOf(n) !== i); };
const ofWeather = text => [...new Set([...text.matchAll(/^\s*fn ((?:snow|weather)\w+)/gm)].map(m => m[1]))];
const look = (w, mesh) => quietly(() => shaderOf(w, mesh, {lit:true}));
const land = () => new T.Mesh(new T.PlaneGeometry(800, 800).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial({name:'ground'}));
const nextWeather = w => quietly(() => globalThis.makeWeatherSystem({scene:w.scene, sky:w.sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:() => 0}}));
const run = (w, weather, from, frames) => { for (let i = 0; i < frames; i++) weather.update(from + i * 0.016, w.camera); };

test('a plain material, as a model loader makes it, takes wetness and snow in whatever order it is wrapped', async () => {
    const orders = {
        'behind a loading screen': (w) => w.weather.wrapScene({budget:Infinity}),
        'a model that comes later': (w, mesh) => w.weather.wrapMaterial(mesh.material, mesh),
        'clouds first': (w) => { w.sky.wrapCloudShadows(w.scene); w.weather.wrapScene({budget:Infinity}); },
        'without cloud shadows': (w, mesh) => { mesh.material.userData.noCloudShadow = true; w.weather.wrapScene({budget:Infinity}); },
    };
    for (const make of [() => new T.MeshStandardMaterial(), () => new T.MeshPhysicalMaterial({clearcoat:1})]) for (const [how, wrap] of Object.entries(orders)) {
        const w = await makeWorld('earth'), mesh = quad(make()); w.scene.add(mesh); await quietly(() => wrap(w, mesh));
        const shader = await look(w, mesh);
        assert.ok(ofWeather(shader.fragment).includes('snowLaid'), `${mesh.material.type}, ${how}: no snow`); assert.deepEqual(faults({shader}), [], how); w.dispose();
    }
});

test('a weather that is taken away leaves nothing in the materials, and the next one finds them clean', async () => {
    for (const wrap of [(w, weather) => weather.wrapScene({budget:Infinity}), (w, weather) => { weather.wrapScene(); run(w, weather, 2, 40); }, (w, weather, mesh) => { weather.wrapMaterial(mesh.material, mesh); weather.wrapScene({budget:Infinity}); }]) {
        const w = await makeWorld('earth'), mesh = quad(new T.MeshStandardNodeMaterial()); w.scene.add(mesh);
        const bare = await look(w, mesh); await quietly(() => wrap(w, w.weather, mesh)); const first = await look(w, mesh);
        assert.deepEqual(twice(first.fragment), []); w.weather.dispose();
        assert.deepEqual(ofWeather((await look(w, mesh)).fragment), [], 'nothing stays');
        const second = await nextWeather(w); await quietly(() => wrap(w, second, mesh)); const next = await look(w, mesh);
        // (a function that stands in a shader twice is no shader: the thing would not be drawn at all)
        assert.deepEqual(twice(next.fragment), []); assert.ok(Math.abs(next.fragment.length - first.fragment.length) < 60, `the second weather costs what the first did: ${bare.fragment.length}, ${first.fragment.length}, ${next.fragment.length}`);
        second.dispose(); w.sky.dispose(); assert.equal((await look(w, mesh)).fragment.length, bare.fragment.length);
    }
});

test('leaves with snow on them get their own colour back, and two scenes may share a material', async () => {
    const w = await makeWorld('earth'), tree = new T.Group(), leaves = new T.InstancedMesh(new T.PlaneGeometry(0.4, 0.4).rotateX(-1.2), new T.MeshStandardNodeMaterial({alphaTest:0.4}), 200);
    for (let i = 0; i < 200; i++) leaves.setMatrixAt(i, new T.Matrix4().makeRotationY(i * 2.4).setPosition(Math.cos(i * 2.4) * (0.3 + i % 30 / 20), 1.2 + i % 13 / 5, Math.sin(i * 2.4) * (0.3 + i % 30 / 20)));
    tree.add(new T.Mesh(new T.CylinderGeometry(0.1, 0.12, 4, 8, 8).translate(0, 2, 0), new T.MeshStandardNodeMaterial()), leaves); w.scene.add(tree); tree.updateMatrixWorld(true);
    const own = leaves.material.colorNode;
    await quietly(() => { w.weather.wrapScene(); run(w, w.weather, 2, 40); }); const wrapped = leaves.material.colorNode;
    await quietly(() => { w.weather.snow.dressPlant(tree); w.weather.snow.set(0.2); w.weather.setWeather('snow', 1); run(w, w.weather, 4, 5); });
    assert.notEqual(leaves.material.colorNode, wrapped, 'they are dusted'); w.weather.dispose();
    assert.equal(leaves.material.colorNode, own); assert.deepEqual(ofWeather((await look(w, leaves)).fragment), []); w.sky.dispose();
    const one = await makeWorld('earth'), two = await makeWorld('earth'), shared = new T.MeshStandardNodeMaterial(), here = quad(shared), there = quad(shared); one.scene.add(here); two.scene.add(there);
    await quietly(() => { one.weather.wrapScene({budget:Infinity}); two.weather.wrapScene({budget:Infinity}); });
    assert.deepEqual(twice((await look(two, there)).fragment), []); one.dispose(); two.dispose();
});

test('the shadow of a wrapped thing does not work out its colours', async () => {
    const w = await makeWorld('earth'), gpu = pretendGPU(), make = gpu.device.createShaderModule, texts = [];
    gpu.device.createShaderModule = d => { texts.push(d.code); return make(d); };
    const renderer = await gpu.renderer(T); renderer.shadowMap.enabled = true;
    const shadowOf = async (material, wrap) => {
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(50, 1, 0.1, 100), sun = new T.DirectionalLight(0xffffff, 3), mesh = new T.Mesh(new T.BoxGeometry(), material);
        camera.position.set(0, 2, 6); camera.lookAt(0, 0, 0); sun.position.set(3, 8, 2); sun.castShadow = mesh.castShadow = mesh.receiveShadow = true; scene.add(sun, sun.target, mesh);
        if (wrap) await quietly(() => w.weather.wrapMaterial(material, mesh)); texts.length = 0; await quietly(() => renderer.render(scene, camera));
        return texts.filter(t => /@fragment/.test(t) && !/lightDirection|directDiffuse/i.test(t)).sort((a, b) => b.length - a.length)[0];
    };
    const bare = await shadowOf(new T.MeshStandardNodeMaterial(), false), wall = await shadowOf(new T.MeshStandardNodeMaterial(), true), leaf = await shadowOf(new T.MeshStandardNodeMaterial({alphaTest:0.5}), true);
    assert.ok(bare && wall && leaf); assert.ok(wall.length < bare.length + 400, `${wall.length} signs instead of ${bare.length}`);
    assert.deepEqual(ofWeather(wall), []); assert.deepEqual(ofWeather(leaf), []); assert.match(leaf, /discard/, 'a leaf keeps its outline'); w.dispose();
});

test('whatever falls is drawn once, and not at all where there is nothing to see', async () => {
    const w = await makeWorld('earth'), gpu = pretendGPU(), renderer = await quietly(() => gpu.renderer(T)), scene = new T.Scene(); scene.add(w.weather.rain, w.weather.splashes); let t = 2;
    const drawn = {};
    for (const name of ['clear', 'rain', 'storm', 'lightsnow', 'snow', 'blizzard', 'cyclone']) {
        w.weather.setWeather(name, 1); await quietly(() => w.weather.update(t += 1, w.camera)); gpu.draws.length = 0; await quietly(() => renderer.render(scene, w.camera));
        drawn[name] = gpu.draws.filter(d => d.instances > 1).length;
    }
    // strokes and splashes; flakes alone; flakes and the ribbons that a gale drives over the ground; all three
    // (three draws a transparent thing with two sides twice unless it is told not to)
    assert.deepEqual(drawn, {clear:0, rain:2, storm:2, lightsnow:1, snow:1, blizzard:2, cyclone:3}); w.dispose();
});

test('seen from above every leaf, print and strip is drawn once', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 200), crown = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial({name:'leaf', alphaTest:0.5}));
    crown.position.set(3, 4, -3); camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true); scene.add(land(), crown); scene.updateMatrixWorld(true);
    const snow = makeSnow(T, {scene}); snow.set(0.2); snow.step({x:0, z:-2}); snow.update(0.1, camera, {}); await snow.prepare(renderer, camera); const count = name => gpu.draws.filter(d => name.test(d.pipeline)).length;
    assert.equal(count(/snow-crowns:leaf/), 1); assert.equal(count(/Snow: marks/), 3, 'one for each window: at the feet, around the viewer, far out'); snow.dispose();
});

test('a tree with levels of detail shows the snow and the rain the level that the visitor sees', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'), {scene, camera, weather, sky} = w, own = new Set();
    const level = name => { const g = new T.Group(); g.add(new T.Mesh(new T.CylinderGeometry(0.2, 0.2, 4, 8).translate(0, 2, 0), new T.MeshStandardNodeMaterial({name:`wood of ${name}`}))); return g; };
    const tree = new T.LOD(); tree.addLevel(level('near'), 0); tree.addLevel(level('far'), 60); tree.position.set(0, 0, -4); scene.add(land(), tree);
    camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true); weather.setWeather('clear', 1); weather.snow.thaw = 0; weather.snow.set(0.2); let t = 10;
    // (the sun's shadow is drawn every other frame, by a camera far away, and leaves the level that it chose)
    const lamp = camera.clone(); lamp.position.set(0, 4000, 0); lamp.updateMatrixWorld(true);
    const frames = async n => { for (let i = 0; i < n; i++) { t += 1 / 60; await quietly(() => { sky.update(t, camera); weather.update(t, camera); }); gpu.draws.length = 0; await weather.prepareFrame(renderer, camera); for (const d of gpu.draws) if (/wood of/.test(d.pipeline) && !(/snow-|rain-/.test(d.pipeline) && /of near/.test(d.pipeline))) own.add(`${d.pipeline} -> ${d.target}`); tree.update(i % 2 ? lamp : camera); } };
    await frames(40); const before = weather.snow.field.stats.heightPictures; await frames(120);
    assert.deepEqual([...own], [], 'no other level is seen, and none in its own material'); assert.equal(weather.snow.field.stats.heightPictures, before, 'nothing moved, nothing is drawn again');
    assert.equal(tree.autoUpdate, true); w.dispose();
});

test('copies that a host packs anew for every view do not make the snow look again; one that moves does', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(62, 16 / 9, 0.2, 6000), batch = new T.InstancedMesh(new T.IcosahedronGeometry(0.8, 1), new T.MeshStandardNodeMaterial(), 64);
    const at = Array.from({length:64}, (_, i) => new T.Matrix4().setPosition(Math.cos(i / 64 * Math.PI * 2) * (i % 2 ? 60 : 8), 0.2, Math.sin(i / 64 * Math.PI * 2) * (i % 2 ? 60 : 8))); batch.frustumCulled = false; scene.add(land(), batch);
    // all that stand near, in another order each time, and those far off only while they are in view
    const pack = turn => { batch.count = 0; for (let i = 0; i < 64; i++) { const k = (i + turn * 7) % 64; if (k % 2 === 0 || (k + turn) % 5 < 2) batch.setMatrixAt(batch.count++, at[k]); } batch.instanceMatrix.needsUpdate = true; };
    camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true); pack(0); scene.updateMatrixWorld(true);
    const snow = makeSnow(T, {scene}); snow.thaw = 0; snow.set(0.2);
    const frames = async n => { const before = snow.field.stats.heightPictures; for (let i = 0; i < n; i++) { pack(i); snow.update(1 / 60, camera, {fall:0}); await snow.prepare(renderer, camera); } return snow.field.stats.heightPictures - before; };
    assert.equal(await frames(1), 1); assert.equal(await frames(120), 0);
    at[4].setPosition(6, 0.2, 5); assert.equal(await frames(60), 1, 'a stone that rolled');
    // (also if every copy has a colour of its own)
    batch.geometry.setAttribute('tint', new T.InstancedBufferAttribute(new Float32Array(64 * 3), 3)); await frames(60); at[6].setPosition(-6, 0.2, 5); assert.equal(await frames(60), 1); snow.dispose();
});

test('the first flake, the first step and the first thing that moves build no shader that could have been built behind the loading screen', async () => {
    const gpu = pretendGPU(), built = []; for (const k of ['createRenderPipeline', 'createRenderPipelineAsync']) { const make = gpu.device[k]; gpu.device[k] = d => { built.push(d.label); return make(d); }; }
    const renderer = await gpu.renderer(T), w = await makeWorld('earth'), {scene, camera, weather, sky} = w, cart = new T.Mesh(new T.BoxGeometry(2, 1, 1), new T.MeshStandardNodeMaterial()); cart.position.set(3, 0.5, 0); scene.add(land(), cart); let t = 10;
    camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true); await quietly(() => weather.wrapScene({budget:Infinity})); weather.setWeather('clear', 1);
    const frame = async (more = {}) => { t += 1 / 60; await quietly(() => { sky.update(t, camera); weather.update(t, camera); }); const n = built.length; await weather.prepareFrame(renderer, camera, more); return built.slice(n).filter(name => !/rain|receiver|accumulation/i.test(name)); };
    await frame({force:true}); const n = built.length; await weather.snow.warm(renderer, camera); assert.ok(built.length > n + 10); assert.equal(weather.snow.depth, 0); assert.equal(weather.snow.field.stats.active, false, 'none lies, and its pictures take no memory');
    weather.setWeather('snow', 1); for (let i = 0; i < 5; i++) assert.deepEqual(await frame(), [], `frame ${i + 1} of the snowfall`);
    weather.snow.set(0.2); await frame(); weather.snow.step({x:0, z:-1}); weather.snow.depthAt(0, 0); for (let i = 0; i < 3; i++) assert.deepEqual(await frame(), [], 'the first step');
    cart.position.x = 5; cart.updateMatrixWorld(true); const looks = weather.snow.field.stats.heightPictures; for (let i = 0; i < 60; i++) assert.deepEqual(await frame(), [], 'a cart that rolls on'); assert.ok(weather.snow.field.stats.heightPictures > looks); w.dispose();
});

test('while snow only lies the scene is not drawn over and over to see what the sky sees', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'), {scene, camera, weather, sky} = w; scene.add(land()); let t = 10;
    camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true); weather.snow.thaw = 0; weather.snow.set(0.2);
    const seconds = async n => { const before = weather.surfaceField.stats.updates; for (let i = 0; i < n * 60; i++) { t += 1 / 60; await quietly(() => { sky.update(t, camera); weather.update(t, camera); }); await weather.prepareFrame(renderer, camera); } return weather.surfaceField.stats.updates - before; };
    weather.setWeather('clear', 1); await seconds(1); const idle = await seconds(6); assert.ok(idle >= 2 && idle <= 5, `${idle} pictures in six seconds`);
    const car = new T.Mesh(new T.BoxGeometry(2, 1, 4), new T.MeshStandardNodeMaterial()); scene.add(car); car.position.set(0, 1, -30); let before = weather.surfaceField.stats.updates;
    for (let i = 0; i < 120; i++) { car.position.x += 0.1; car.updateMatrixWorld(true); t += 1 / 60; await quietly(() => { sky.update(t, camera); weather.update(t, camera); }); await weather.prepareFrame(renderer, camera); }
    assert.ok(weather.surfaceField.stats.updates - before >= 10, 'something moves: the bare patch below it goes with it');
    weather.setWeather('snow', 1); const busy = await seconds(2); assert.ok(busy >= 10, `${busy} in two seconds of snowfall`); w.dispose();
});

test('what presses the snow is measured against the snow, also right after the outline was made anew', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 200), car = new T.Mesh(new T.BoxGeometry(1.8, 1, 4), new T.MeshStandardNodeMaterial());
    camera.position.set(0, 1.8, 0); camera.lookAt(0, 0, -4); camera.updateMatrixWorld(true); car.position.set(3, 1.2, 0); scene.add(land(), car); scene.updateMatrixWorld(true);
    const snow = makeSnow(T, {scene}), against = new Set(); snow.addPresser(car); let presses = 0, holds = null;
    for (let i = 0; i < 60 * 40; i++) {
        car.position.z = Math.sin(i / 60) * 5; car.updateMatrixWorld(true); gpu.draws.length = 0; snow.update(1 / 60, camera, {fall:0.8, limit:0.25}); await snow.prepare(renderer, camera);
        for (const d of gpu.draws) { if (/pressed by objects/.test(d.pipeline)) { presses++; against.add(holds); } if (d.target === 'snow-cover') holds = d.pipeline.replace(/_\d+$/, ''); }
    }
    assert.ok(presses > 60); assert.ok([...against].every(name => /the cover|marks/.test(name)), [...against].join(', ')); snow.dispose();
});

test('reflections show the sky over the viewer, also far from the middle of the world', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'); w.weather.setWeather('stormfront', 1);
    w.camera.position.set(3217, 2, -611); w.camera.updateMatrixWorld(true); await quietly(() => { w.sky.update(2, w.camera); w.weather.update(2, w.camera); });
    gpu.draws.length = 0; await quietly(() => w.sky.bakeEnv(renderer));
    assert.ok(gpu.draws.some(d => d.buffers.some(b => b.includes(3217) && b.includes(-611))), 'the baked sky knows where he stands'); w.dispose();
});

test('a new sky brings its own shadow map into shaders that are already built, and an occluder comes later too', async () => {
    // (three keeps a shader as long as its key stays, and of a function that key holds only the text)
    const gpu = pretendGPU(), make = gpu.device.createShaderModule, texts = []; gpu.device.createShaderModule = d => { texts.push(d.code); return make(d); };
    const renderer = await gpu.renderer(T), w = await makeWorld('earth'), scene = new T.Scene(), eye = new T.PerspectiveCamera(50, 1, 0.1, 100), box = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardNodeMaterial()); eye.position.z = 5; w.weather.dispose();
    const draw = sky => quietly(async () => { w.scene.add(box); sky.wrapCloudShadows(w.scene); scene.add(box, w.sun, w.sun.target); gpu.draws.length = 0; texts.length = 0; renderer.render(scene, eye); return new Set(gpu.draws.flatMap(d => d.textures)); });
    w.sky.cloudShadowMap.target.texture.name = 'first'; assert.ok((await draw(w.sky)).has('first')); w.sky.dispose();
    const second = await quietly(() => globalThis.makeSkySystem({scene:w.scene, textures:{cirrus:new T.DataTexture(new Uint8Array(4), 1, 1)}, opts:{hours:11, skySamples:160}})); second.applyToLights({sun:w.sun, hemi:w.lights[1]}); second.update(1, w.camera); second.cloudShadowMap.target.texture.name = 'second';
    const bound = await draw(second); assert.ok(bound.has('second') && !bound.has('first'), [...bound].join(', '));
    second.setSolarOcclusion(place => place.x.mul(0.123456).clamp()); await draw(second); assert.ok(texts.some(t => t.includes('0.123456')), 'the occluder stands in the new shader'); second.dispose();
});

test('a material that its host throws away gets its own look back and is let go', async () => {
    const w = await makeWorld('earth'), own = T.vec4(T.color(0x445566), 1), material = Object.assign(new T.MeshStandardNodeMaterial(), {colorNode:own}), light = material.setupLightingModel, box = new T.Mesh(new T.BoxGeometry(), material); w.scene.add(box);
    for (const wrap of [() => { w.sky.wrapCloudShadows(w.scene); w.weather.wrapMaterial(material, box); }, () => { w.weather.wrapMaterial(material, box); w.sky.wrapCloudShadows(w.scene); }]) {
        await quietly(wrap); assert.notEqual(material.colorNode, own); assert.ok(w.weather.getSurfaceNodes(material)); material.dispose();
        assert.equal(material.colorNode, own); assert.equal(w.weather.getSurfaceNodes(material), null); assert.deepEqual(ofWeather((await look(w, box)).fragment), []);
    }
    assert.equal(typeof light, 'function'); await quietly(() => w.weather.wrapMaterial(material, box)); assert.notEqual(material.colorNode, own, 'it can be wrapped again'); w.dispose();
});

test('a smooth, rounded thing wears a cap of snow far out, is no higher for it when seen from above, and loses it with the weather', async () => {
    const w = await makeWorld('earth'), own = T.positionLocal.add(T.vec3(0, 1, 0)), make = more => { const m = Object.assign(new T.MeshStandardNodeMaterial(), more); Object.assign(m.userData, {snowCaps:true}); return m; };
    const plain = make({}), moved = make({positionNode:own}), other = new T.MeshStandardNodeMaterial(), shaders = {};
    for (const [name, m] of Object.entries({plain, moved, other})) { const mesh = new T.Mesh(new T.SphereGeometry(), m); w.scene.add(mesh); w.weather.wrapMaterial(m, mesh); shaders[name] = shaderOf(w, mesh, {lit:true}); }
    assert.deepEqual(faults(shaders), []);
    const lifts = text => /smoothstep\( 0\.15, 0\.85/.test(text); assert.deepEqual(Object.values(shaders).map(s => lifts(s.vertex)), [true, true, false]);
    assert.equal(moved.userData.rainCapturePositionNode, own); assert.equal(other.positionNode, null);
    w.weather.dispose(); assert.equal(moved.positionNode, own); assert.equal(plain.positionNode, null); assert.deepEqual(plain.userData, {snowCaps:true}); w.sky.dispose();
});

test('a staircase can say how high its steps are, for the snow that lies beyond the picture from above', async () => {
    const w = await makeWorld('earth'), asked = [], stone = new T.MeshStandardNodeMaterial(), plain = new T.MeshStandardNodeMaterial();
    stone.userData.snowFloor = at => { asked.push(at); return at.y.sub(T.fract(at.y.div(0.2)).mul(0.2)); };
    const meshes = [stone, plain].map(m => new T.Mesh(new T.BoxGeometry(), m)); w.scene.add(...meshes);
    for (const m of meshes) w.weather.wrapMaterial(m.material, m);
    const [a, b] = meshes.map(m => shaderOf(w, m, {lit:true}));
    assert.ok(asked.length > 0, 'nobody asked'); assert.deepEqual(faults({stone:a, plain:b}), []);
    assert.match(a.fragment, /900/); assert.ok(a.fragment.length - b.fragment.length < 400, 'a few sums, no more');
    w.weather.dispose(); w.sky.dispose();
});

test('rain and snow see the gaps between leaves, also those of a plain material or of one that is cut by a mask', async () => {
    const gpu = pretendGPU(), make = gpu.device.createShaderModule, texts = {}, said = [], error = console.error; gpu.device.createShaderModule = d => { texts[d.label] = d.code; return make(d); };
    const renderer = await quietly(() => gpu.renderer(T)), w = await makeWorld('earth'), {scene, camera, weather, sky} = w, picture = new T.DataTexture(new Uint8Array(64).fill(128), 4, 4);
    const plain = new T.MeshStandardMaterial({name:'plain leaf', alphaTest:0.5, map:picture}), masked = new T.MeshStandardNodeMaterial({name:'masked leaf'}); masked.maskNode = T.uv().x.greaterThan(0.123); masked.userData.snowSoft = true;
    [plain, masked].forEach((material, i) => { const crown = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material); crown.position.set(i * 3, 4, -3); scene.add(crown); }); scene.add(land(), new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({name:'plain wood'})));
    camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true); weather.setWeather('rain', 1); weather.snow.set(0.2); console.error = text => said.push(String(text));
    try { for (let t = 10; t < 11; t += 1 / 30) { await quietly(() => { sky.update(t, camera); weather.update(t, camera); }); await weather.prepareFrame(renderer, camera); } } finally { console.error = error; }
    assert.deepEqual(said, []); for (const pass of ['rain-occluder', 'snow-crowns']) for (const leaf of ['plain leaf', 'masked leaf']) {
        const text = texts[`fragment_${pass}:${leaf}`]; assert.ok(text, `${pass} draws the ${leaf}`); assert.match(text, /discard/, `${pass} cuts the ${leaf} out`); if (/masked/.test(leaf)) assert.match(text, /0\.123/); else assert.doesNotMatch(text, /<= 0\.0 \)/);
    }
    w.dispose();
});

test('a host says what colour its land is, and the wall and the air inside the storm take it on', async () => {
    const dust = [.62, .355, .21], hue = async own => {
        const w = await makeWorld('earth'); w.weather.dispose(); const weather = await globalThis.makeWeatherSystem({scene:w.scene, sky:w.sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:() => 0, ...(own && {dustColor:own})}});
        weather.setWeather('sandstorm', 1); for (let t = 2; t < 4; t += .1) { w.sky.update(t, w.camera); weather.update(t, w.camera); } const [r, g, b] = weather.mist.uniforms.color.value.toArray(), wall = weather.dustFront.uniforms.color.value.toArray(); weather.dispose(); w.sky.dispose();
        return {air:[g / r, b / r], light:r * .2126 + g * .7152 + b * .0722, wall};
    };
    const usual = await hue(null), own = await hue(dust);
    assert.deepEqual(own.wall.map(v => +v.toFixed(3)), dust); assert.ok(own.air[0] < usual.air[0] - .08 && own.air[1] < usual.air[1] - .1, `green ${usual.air[0].toFixed(2)} -> ${own.air[0].toFixed(2)} of its red, blue ${usual.air[1].toFixed(2)} -> ${own.air[1].toFixed(2)}`);
    // (photographs from inside such storms: tan to orange, green 0.6 to 0.75 of the red, blue 0.25 to 0.5)
    assert.ok(own.air[0] > .55 && own.air[0] < .75 && own.air[1] > .25 && own.air[1] < .5, `${own.air.map(v => v.toFixed(2))}`); assert.ok(Math.abs(own.light / usual.light - 1) < .08, 'and it is as bright as before');
});

test('a dust storm that rolls in as a wall has the colour of the land behind it as well, and nothing leaps when it has arrived', async () => {
    const w = await makeWorld('earth'); w.weather.dispose(); const weather = await globalThis.makeWeatherSystem({scene:w.scene, sky:w.sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:() => 0, dustColor:[.62, .355, .21]}}); let t = 2; const step = dt => { t += dt; w.sky.update(t, w.camera); weather.update(t, w.camera); };
    weather.setWeather('fair', 1); for (let i = 0; i < 10; i++) step(.1); weather.transitionTo('sandstorm', 1, 45); const seen = [], colour = () => weather.mist.uniforms.color.value.toArray(); let most = 0, before = null;
    for (let i = 0; i < 480; i++) { step(.1); const c = colour(); if (i > 330 && before) most = Math.max(most, ...c.map((v, k) => Math.abs(v - before[k]) / Math.max(before[k], .02))); before = c; if (i > 400) seen.push(c[1] / c[0]); }
    assert.ok(most < .02, `the colour of the air leaps by ${(most * 100).toFixed(0)} % in one frame`); assert.ok(Math.max(...seen) < .75, `green is ${Math.max(...seen).toFixed(2)} of its red: khaki and not the land's tan`); weather.dispose(); w.sky.dispose();
});
