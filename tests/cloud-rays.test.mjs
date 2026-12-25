import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorld} from './fixtures/real-shaders.mjs';
import {T, Vec, Num} from './fixtures/shader-numbers.mjs';

// View rays of the real sky, walked as plain numbers. A ray that runs out of steps ends as a flat patch with
// a hard rim; one that stands still in the shreds of a torn cloud does so wherever it stands.
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const picture = () => Object.assign(new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(90), 16, 16), {wrapS:T.RepeatWrapping, wrapT:T.RepeatWrapping, needsUpdate:true});
const STEPS = 160;

/** the sky of a weather, in numbers: the real systems say what every uniform holds */
const skyOf = (weatherName, prepare = () => {}) => quietly(async () => {
    const w = await makeWorld('earth', {hours:14}), {sky:real, weather, camera} = w; camera.position.set(0, 1.7, 0); camera.updateMatrixWorld(true);
    weather.setWeather(weatherName, 1); prepare(weather); for (let i = 0; i < 6; i++) { real.update(40 + i / 30, camera); weather.update(40 + i / 30, camera); }
    const kept = globalThis.THREE; globalThis.THREE = T; await import(`../engine/sky_system.js?in-numbers=${weatherName}`);        // (a copy of its own: it takes THREE as it finds it)
    try {
        const sky = await globalThis.makeSkySystem({scene:new T.Scene(), textures:{cirrus:picture(), stars:picture(), moon:picture()}, opts:{hours:14, skySamples:STEPS}});
        const copy = (to, from) => { for (const [k, u] of Object.entries(from)) { const v = u?.value; if (v === undefined || v?.isTexture || to[k]?.value === undefined) continue; to[k].value = v?.clone ? v.clone() : v; } };
        copy(sky.uniforms, real.uniforms); copy(sky.cloudVolume.funnel.uniforms, real.cloudVolume.funnel.uniforms); return sky;
    } finally { globalThis.THREE = kept; w.dispose(); }
});
/** steps of every ray in a small picture of the sky; yaw and pitch in degrees */
const walk = (sky, yaw, pitch, fov = 56, across = 26, down = 15) => {
    const u = sky.uniforms, tan = Math.tan(fov * Math.PI / 360), a = yaw * Math.PI / 180, b = pitch * Math.PI / 180, out = [];
    for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
        const x = (2 * (i + 0.5) / across - 1) * tan * 16 / 9, y = (1 - 2 * (j + 0.5) / down) * tan, l = Math.hypot(x, y, 1), up = (y * Math.cos(b) + Math.sin(b)) / l, ahead = (Math.cos(b) - y * Math.sin(b)) / l; if (up < 0.01) continue;
        const dir = new Vec([Math.cos(a) * ahead - Math.sin(a) * x / l, up, Math.sin(a) * ahead + Math.cos(a) * x / l]), start = Math.max(0, (u.cloudStart.value - 700) / up), end = Math.min(u.fadeDist.value, 7000 / up);
        out.push(sky.cloudVolume.march({dir, org:new Vec([0, 1.7, 0]), t0:new Num(start), t1:new Num(end), pixel:new Num(2 * tan / 540), steps:STEPS, mu:u.cloudLightDir.dot(dir)}).taken.v);
    }
    return out;
};

test('no ray stands still under the torn rim of a tornado\'s storm', async () => {
    const sky = await skyOf('tornado', weather => weather.tornado.spawn({x:810, z:1262, radius:24, heading:2.6, age:70}));
    assert.ok(sky.cloudVolume.funnel.uniforms.ragged.value > 0.3);
    for (const yaw of [57, 102, 192, 327]) { const steps = walk(sky, yaw, 14); assert.ok(Math.max(...steps) < STEPS - 20, `${Math.max(...steps)} steps toward ${yaw}`); }
});

test('in a fair sky every ray comes through with steps to spare', async () => {
    const sky = await skyOf('fair'), steps = [...walk(sky, 57, 36), ...walk(sky, 200, 14)], mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    assert.ok(Math.max(...steps) < STEPS - 10, `${Math.max(...steps)} steps`); assert.ok(mean < 42, `${mean.toFixed(1)} steps on the mean`);
});
