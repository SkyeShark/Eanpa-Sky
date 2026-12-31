import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, parts, faults} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {makeSnow} from '../engine/snow.js';
import {makeSnowSteps} from '../src/snow_steps.js';

/** Parts that only remember what they were asked to do. */
const pretendParts = () => {
    const calls = [];
    return {calls, parts:{
        snowShading:() => ({}),
        makeSnowField:() => ({stats:{}, set(d) { calls.push(['set', d]); }, clear() { calls.push(['clear']); }, step(m) { calls.push(['step', m]); }, roll(m) { calls.push(['roll', m]); },
            addPresser() {}, removePresser() {}, depthAt:() => 0.2, dispose() { calls.push(['dispose']); }, async prepare(r, c, t, w) { calls.push(['prepare', w, t]); return true; }}),
        makeSnowSurface:() => ({mesh:new T.Mesh(), stats:{}, update() { calls.push(['update']); }, dispose() {}}),
        dressPlant:() => ({update() {}, settle(k) { calls.push(['settle', k]); }, shake(k) { calls.push(['shake', k]); }, dispose() {}}),
    }};
};
const named = (calls, name) => calls.filter(c => c[0] === name);

test('without snow nothing is drawn and nothing is prepared', async () => {
    const {calls, parts} = pretendParts(), scene = new T.Scene(), snow = makeSnow(T, {scene, parts}), camera = new T.PerspectiveCamera();
    for (let i = 0; i < 10; i++) { snow.update(0.1, camera, {fall:0}); assert.equal(await snow.prepare({}, camera, i), false); }
    assert.equal(snow.meshes()[0].visible, false);
    assert.deepEqual(calls, []);
    assert.equal(snow.step({x:0, z:0}), false, 'no prints on bare ground');
    snow.dispose();
    assert.equal(scene.children.length, 0);
});

test('a steady fall covers the ground in half a minute and stops at the limit of its weather', async () => {
    const {calls, parts} = pretendParts(), snow = makeSnow(T, {scene:new T.Scene(), parts}), camera = new T.PerspectiveCamera(), after = {};
    snow.dressPlant({});
    for (let s = 1; s <= 1500; s++) {
        snow.update(1, camera, {fall:0.8, limit:0.25}); await snow.prepare({}, camera, s); after[s] = snow.depth;
    }
    assert.ok(after[30] > 0.015 && after[30] < 0.04, `after half a minute: ${after[30]} m`);
    assert.ok(after[300] > 0.18 && after[300] < 0.25, `after five minutes: ${after[300]} m`);
    assert.ok(after[1500] > 0.24 && after[1500] <= 0.25, `in the end: ${after[1500]} m`);
    assert.ok(snow.meshes()[0].visible && named(calls, 'settle').length > 100);
    // the host's own limit wins; what lies deeper than a weather lays it stays
    snow.limit = 0.1; const deep = snow.depth; snow.update(1, camera, {fall:1, limit:0.45});
    assert.ok(snow.depth <= deep && snow.depth > deep - 0.001);
    // and then it melts
    let s = 0; while (snow.depth > 0 && s++ < 2000) snow.update(1, camera, {fall:0});
    assert.ok(s > 200 && s < 600, `gone after ${s} s`);
    assert.equal(snow.meshes()[0].visible, false);
    snow.dispose();
});

test('the field hears of as many metres as the weather lays, however long a picture takes', async () => {
    const {calls, parts} = pretendParts(), snow = makeSnow(T, {scene:new T.Scene(), parts}), camera = new T.PerspectiveCamera();
    // what a field makes of it: metres a second times the seconds since the last call
    let depth = 0, last = null;
    const field = parts.makeSnowField(), told = async () => {
        const n = calls.length; await snow.prepare({}, camera);
        for (const [name, how, time] of calls.slice(n)) if (name === 'prepare') { const dt = last === null ? 0 : time - last; last = time; depth = Math.max(0, depth + (how.growing - how.melting) * dt); }
    };
    const near = why => assert.ok(Math.abs(depth - snow.depth) < 2e-4, `${why}: the field has ${depth} m, the weather ${snow.depth} m`);
    for (let i = 0; i < 400; i++) { for (let k = 0; k <= i % 4; k++) snow.update(0.03 + 0.07 * (i % 3), camera, {fall:0.8, limit:0.25}); await told(); }
    assert.ok(snow.depth > 0.04); near('while it falls');
    let s = 0; while (snow.depth > 0 && s++ < 9000) { snow.update(0.1, camera, {fall:0}); await told(); }
    near('when it has melted');
    // a long dry time, then the next fall: nothing is made up for
    for (let i = 0; i < 9000; i++) { snow.update(0.1, camera, {fall:0}); await told(); }
    last = last ?? 0; for (let i = 0; i < 100; i++) { snow.update(0.1, camera, {fall:0.8, limit:0.25}); await told(); }
    assert.ok(snow.depth < 0.02); near('at the next fall');
    field.dispose(); snow.dispose();
});

test('snow stays under a clear sky if the host wants it so', () => {
    const {parts} = pretendParts(), snow = makeSnow(T, {scene:new T.Scene(), parts, quality:{thaw:0}}), camera = new T.PerspectiveCamera();
    snow.set(0.2); for (let i = 0; i < 1000; i++) snow.update(1, camera, {fall:0});
    assert.equal(snow.depth, 0.2);
    snow.thaw = 1; for (let i = 0; i < 100; i++) snow.update(1, camera, {fall:0});
    const slow = 0.2 - snow.depth; snow.set(0.2); for (let i = 0; i < 100; i++) snow.update(1, camera, {fall:0, thaw:3});
    assert.ok(slow > 0.05 && 0.2 - snow.depth > slow * 2, 'rain eats it faster');
    snow.dispose();
});

test('the first snow dresses one tree a frame, the nearest first', () => {
    const {parts} = pretendParts(), asked = [], camera = new T.PerspectiveCamera();
    parts.dressPlant = (_, object) => ({update() { asked.push(object.name); }, dispose() {}});
    const snow = makeSnow(T, {scene:new T.Scene(), parts});
    for (const [name, x] of [['far', 40], ['near', 3], ['middle', 12]]) { const tree = new T.Object3D(); tree.name = name; tree.position.x = x; tree.updateMatrixWorld(true); snow.dressPlant(tree); }
    camera.updateMatrixWorld(true); snow.update(0.1, camera, {fall:0});
    assert.deepEqual(asked, [], 'nothing to do without snow');
    snow.set(0.2);
    const frame = () => { asked.length = 0; snow.update(0.1, camera, {fall:0}); return [...asked]; };
    assert.deepEqual(frame(), ['near']); assert.deepEqual(frame(), ['near', 'middle']); assert.equal(frame().length, 3);
    snow.dispose();
});

test('nothing in the shaders of a snowy weather is read before it is written, and they stay within 16 textures', async () => {
    const w = await makeWorld('earth'), {snow} = w.weather;
    assert.ok(w.weather.pipelineWarmupObjects().includes(snow.meshes()[0]), 'the sheet is compiled ahead');
    const shaders = {ground:await parts['your material'](w), sheet:shaderOf(w, snow.meshes()[0], {lit:true})};
    assert.deepEqual(faults(shaders), []);
    for (const [name, {textures}] of Object.entries(shaders)) assert.ok(new Set(textures).size <= 16, `${name} reads ${textures.length} textures`);
    w.dispose();
});

test('each snowy weather has a depth of its own', async () => {
    const w = await makeWorld('earth'), {WEATHER, snow} = w.weather, light = WEATHER.lightsnow.snowLimit, steady = WEATHER.snow.snowLimit, storm = WEATHER.blizzard.snowLimit;
    assert.ok(light > 0.01 && light < 0.06 && steady >= 0.2 && storm > steady, `${light}, ${steady}, ${storm}`);
    w.weather.setWeather('snow', 1);
    for (let i = 0; i < 3000; i++) w.weather.update(2 + i * 0.1, w.camera);
    assert.ok(snow.depth > 0.15 && snow.depth <= steady && w.weather.uniforms.snowCover.value > 0.9, `${snow.depth}, ${w.weather.uniforms.snowCover.value}`);
    w.weather.setWeather('fair', 1);
    for (let i = 0; i < 600; i++) w.weather.update(302 + i * 0.1, w.camera);
    assert.ok(snow.depth > 0.05 && w.weather.uniforms.snowCover.value > 0.9, 'it lies on after the fall, and the paint around it too');
    w.dispose();
});

test('the visitor leaves four prints a turn of the walk, left and right, and two where a jump lands', () => {
    const made = [], snow = {depth:0.2, step:m => made.push(m), standAt:() => 0.08}, boots = makeSnowSteps();
    let phase = 0, z = 0, lift = 0;
    for (let i = 0; i < 103; i++) { phase += Math.PI * 2 / 100; z -= 0.032; lift = boots.update({snow, x:0, z, heading:0, phase, walking:true, grounded:true, dt:1 / 60}); }
    assert.equal(made.length, 4);
    assert.deepEqual(made.map(m => m.side), ['left', 'right', 'left', 'right']);
    assert.ok(made.every(m => m.side === 'right' ? m.x > 0.05 : m.x < -0.05), 'the right boot is on the right of someone who looks along -z');
    assert.ok(lift > 0.07 && lift <= 0.08);
    boots.update({snow, x:0, z, phase, walking:false, grounded:false, dt:1 / 60});
    boots.update({snow, x:0, z, phase, walking:false, grounded:true, dt:1 / 60});
    assert.equal(made.length, 6);
    snow.depth = 0; for (let i = 0; i < 200; i++) lift = boots.update({snow, x:0, z, phase:phase += 0.2, walking:true, dt:1 / 60});
    assert.equal(made.length, 6); assert.equal(lift, 0);
});

test('somebody in a house hears of its floor, not of the snow on its roof, and leaves no prints up there', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), cpu = new Cpu(), stone = new T.MeshStandardNodeMaterial(), high = 137, box = (w, h, d, x, y, z) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), stone); m.position.set(x, y + high, z); scene.add(m); };
    const land = new T.Mesh(new T.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), stone); land.position.y = high; scene.add(land); box(8, 0.3, 8, 0, 3.15, 0); box(8, 3, 0.3, 0, 1.5, -3.85); box(0.3, 3, 8, -3.85, 1.5, 0); box(0.3, 3, 8, 3.85, 1.5, 0);
    camera.position.set(0, high + 1.8, 0); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true); const snow = makeSnow(T, {scene, quality:{thaw:0, field:{radius:12, resolution:256, nearResolution:128}}}); cpu.floorY = () => snow.field.uniforms.floorY.value; snow.set(0.25);
    for (let i = 0; i < 90; i++) { snow.update(1 / 60, camera, {fall:0}); snow.depthAt(0, 0); if (i % 30 === 0) { await snow.prepare(cpu, camera); await new Promise(go => setTimeout(go, 0)); } }
    for (const [where, x, z, y, deep] of [['on the floor', 0, 0, 0, 0], ['on the roof', 0, 0, 3.3, 0.25], ['before the house', 0, 7, 0, 0.25]]) {
        const steps = makeSnowSteps(), step = snow.step; let stand = 0, prints = 0; snow.step = what => { prints++; return step(what); }; for (let i = 0; i < 120; i++) stand = steps.update({snow, x, z, y:y + high, walking:true, phase:i * 0.12, grounded:true, dt:1 / 60}); snow.step = step;
        assert.ok(Math.abs(snow.depthAt(x, z, y + high) - deep) < 0.03, `${where}: ${snow.depthAt(x, z, y + high)} m`); assert.equal(snow.standAt(x, z, 1, y + high) > 0.05, deep > 0, where); assert.equal(stand > 0.05, deep > 0, `${where} he stands ${stand} m higher`); assert.equal(prints > 0, deep > 0, `${where}: ${prints} prints`);
    }
    assert.ok(snow.depthAt(0, 0) > 0.2, 'who names no height hears of what the sky sees'); snow.dispose();
});
