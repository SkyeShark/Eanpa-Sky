import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

// The panorama of the sky that lights the land and stands in every puddle: how it is drawn, and what it knows of the land.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const luminance = ([r, g, b]) => r * .2126 + g * .7152 + b * .0722;

test('a panorama drawn in strips is whole after the last one, and no strip wipes out another', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'), rows = new Uint8Array(512), draw = renderer.renderAsync.bind(renderer);
    renderer.renderAsync = (scene, camera) => {
        const {scissor, scissorTest, width} = renderer.getRenderTarget(); assert.ok(scissorTest); assert.equal(renderer.autoClear, false); assert.deepEqual([scissor.x, scissor.z, width], [0, 1024, 1024]);
        for (let y = scissor.y; y < scissor.y + scissor.w; y++) rows[y]++; return draw(scene, camera);
    };
    const textures = new Set(); for (let i = 0; i < 4; i++) textures.add(await quietly(() => w.sky.bakeEnv(renderer, {width:1024, height:512, strip:[i, 4]})));
    assert.ok(rows.every(n => n === 1), 'every row once'); assert.equal(textures.size, 1); assert.equal(renderer.autoClear, true);
    renderer.renderAsync = (scene, camera) => { assert.equal(renderer.getRenderTarget().scissorTest, false); assert.equal(renderer.autoClear, true); return draw(scene, camera); };
    await quietly(() => w.sky.bakeEnv(renderer, {width:1024, height:512})); w.dispose();
});

test('the sky can be drawn through a camera, as one side of a cube, with the pipeline of the panorama', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'), side = new T.RenderTarget(256, 256, {type:T.HalfFloatType, depthBuffer:false}), camera = new T.PerspectiveCamera(90, 1, .1, 100);
    side.texture.name = 'side'; camera.up.set(0, -1, 0); camera.lookAt(.6, 0, -.8); camera.updateMatrixWorld(true);
    assert.equal(w.sky.bakeView(renderer, side, camera), false, 'not before there is a panorama');
    await quietly(() => w.sky.bakeEnv(renderer)); const panorama = gpu.draws.at(-1).pipeline, target = renderer.getRenderTarget(); gpu.draws.length = 0;
    assert.equal(w.sky.bakeView(renderer, side, camera), true); assert.equal(renderer.getRenderTarget(), target);
    const [draw] = gpu.draws; assert.equal(gpu.draws.length, 1); assert.equal(draw.target, 'side'); assert.equal(draw.pipeline, panorama, 'nothing is compiled for it');
    // the axes of the picture stand in its numbers: ahead (and that this is a picture, not a panorama), to the right, up
    const holds = (draw, ...v) => draw.buffers.some(b => { for (let i = 0; i + v.length <= b.length; i++) if (v.every((x, k) => Math.abs(b[i + k] - x) < 1e-5)) return true; return false; });
    assert.ok(holds(draw, .6, 0, -.8, 1), 'ahead'); assert.ok(holds(draw, 0, -1, 0), 'up is down here, as the sides of a cube want it'); assert.ok(holds(draw, -.8, 0, -.6), 'right');
    gpu.draws.length = 0; await quietly(() => w.sky.bakeEnv(renderer)); assert.ok(holds(gpu.draws.at(-1), .6, 0, -.8, 0), 'the next panorama is one again'); side.dispose(); w.dispose();
});

test('the land sends up what falls on it: sun and sky by its own colour, little under a storm, much from snow', async () => {
    const w = await makeWorld('earth', {hours:12}), {sky, weather, sun} = w, hemi = w.lights?.hemi ?? w.hemi ?? new T.HemisphereLight(), glow = sky.uniforms.landGlow, red = [.33, .11, .05];
    const at = (name, snow = 0) => { weather.setWeather(name, 1); weather.update(40, w.camera); weather.uniforms.snowCover.value = snow; sky.applyToLights({sun, hemi}); sun.intensity *= weather.sunDim(); hemi.intensity *= weather.hemiDim(); weather.snowLight({sun, hemi}); return glow.value.toArray().slice(0, 3); };
    sky.land.color = red; sky.setTime(12); const day = at('clear'), high = sun.position.clone().normalize().y;
    const lit = red.map((c, i) => c * (hemi.color.toArray()[i] * hemi.intensity + sun.color.toArray()[i] * sun.intensity * high) / Math.PI);
    lit.forEach((v, i) => assert.ok(Math.abs(day[i] - v) < v * .02, `${day} instead of ${lit}: under a clear sky it is as bright as the land in the picture`));
    assert.ok(day[0] > 4 * day[2], 'red land shines red');
    const storm = at('darkstorm'); assert.ok(luminance(storm) < luminance(day) * .12, `${storm}`);
    const white = at('clear', 1); assert.ok(luminance(white) > luminance(day) * 3 && white[2] > white[0] * .7, `${white}`); w.dispose();
});
