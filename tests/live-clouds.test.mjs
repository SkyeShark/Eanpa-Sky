import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {makeSpatialCloudPass} from '../src/cloudspatial.js';

// Performance shows a panorama that is seconds old, and the clouds themselves while a storm
// line or a tornado is near. A renderer that draws nothing writes down what it is asked for.
const tick = () => new Promise(done => setImmediate(done));
function world({divisor = 2, capture = {width:64, height:32, bands:4, refreshSeconds:9, blendSeconds:9}} = {}) {
    globalThis.innerWidth = 800; globalThis.innerHeight = 450;
    const drawn = [], building = [];
    const renderer = {target:null, mrt:null, xr:{enabled:false}, autoClear:true, backend:{device:{queue:{async onSubmittedWorkDone() {}}}},
        getRenderTarget() { return this.target; }, setRenderTarget(v) { this.target = v; }, getMRT() { return this.mrt; }, setMRT(v) { this.mrt = v; },
        getClearColor() {}, getClearAlpha:() => 1, setClearColor() {}, setRenderObjectFunction() {}, setScissorTest() {}, initRenderTarget() {},
        render() { drawn.push(this.target.texture.name); }, async renderAsync() { this.render(); },
        compileAsync() { const name = this.target?.texture.name; return new Promise((done, fail) => building.push({name, done, fail})); }};
    const T = {...WebGPU, ...WebGPU.TSL,
        QuadMesh:class { constructor(material) { this.material = material; this.camera = {}; } render(r) { r.render(this); } },
        RendererUtils:{saveRendererState:r => ({target:r.target, mrt:r.mrt}), restoreRendererState:(r, s) => Object.assign(r, s)}};
    const names = {time:0, cloudDisplacement:[0,0,0], cloudLightColor:[1,1,1], lightK:1, cloudAmbSky:[0,0,0], cloudAmbGround:[0,0,0], cloudRadiance:1,
        cloudRadianceScale:1, cloudLightDir:[0,1,0], finalMul:.2, wispOn:0, stormCanopy:0, cloudWeatherGrey:0, wispOpacity:0, stretch:[1,1,1],
        cloudStart:1000, cloudHeight:1000, fadeDist:40000, solarSkyVisibility:1, lightningFlashColor:[1,1,1], iceInDome:1};
    const uniforms = Object.fromEntries(Object.entries(names).map(([name, v]) => [name, T.uniform(Array.isArray(v) ? new T.Vector3(...v) : v)]));
    uniforms.lightningStrike = T.uniform(new T.Vector4());
    const material = () => new T.MeshBasicNodeMaterial(), scene = new T.Scene(), camera = new T.PerspectiveCamera();
    const sky = {uniforms, domes:[material(), material()].map(m => new T.Mesh(new T.SphereGeometry(10, 8, 4), m)), needsLiveClouds:false, cloudCaptureOptions:capture, cachedCloudDisplay:null,
        setCachedCloudDisplay(display) { this.cachedCloudDisplay = display; }, tslUnderMist:rgba => rgba, clearWay:{BLOCK:8, given:null, use(texture) { this.given = texture; }, createMaterial:material},
        createCloudCaptureMaterial:() => ({material:material(), snapshot:{capture() {}, dispose() {}}})};
    sky.domes.forEach(dome => scene.add(dome));
    const pass = makeSpatialCloudPass(T, renderer, camera, {div:divisor});
    assert.equal(pass.attach(scene, sky), true);
    /** builds whatever waits, or lets it fail */
    const finish = async error => { while (building.length) { const job = building.shift(); if (error) job.fail(error); else job.done(); await tick(); } };
    /** draws frames and tells what went into which picture */
    const go = async (frames, dt = .1, behind = null) => {
        drawn.length = 0;
        for (let i = 0; i < frames; i++) { uniforms.time.value += dt; await pass.render(behind); }
        const count = name => drawn.filter(n => n.startsWith(name)).length;
        return {live:count('eanpa_current_spatial_clouds'), clear:count('eanpa_clear_way'), bands:count('eanpa-cloud-panorama'), order:[...drawn]};
    };
    return {sky, pass, go, finish, building, uniforms, start:async () => { const ready = pass.compileAsync(); await tick(); while (building.length) { await finish(); await tick(); } await ready; }};
}

test('a quiet sky rests on the panorama; the live clouds are neither drawn nor built', async () => {
    const w = world(); await w.start();
    const calm = await w.go(120);
    assert.equal(calm.live, 0); assert.equal(calm.clear, 0); assert.ok(calm.bands > 0);
    assert.equal(w.building.length, 0);
    w.pass.dispose();
});

test('a storm is drawn live once its shader is built, and the panorama goes on for the reflections', async () => {
    const w = world(); await w.start(); await w.go(5);
    w.sky.needsLiveClouds = true;
    const waiting = await w.go(30);
    assert.equal(waiting.live, 0, 'nothing is shown that is not built'); assert.deepEqual(w.building.map(b => b.name), ['eanpa_blocks_with_sky', 'eanpa_clear_way', 'eanpa_current_spatial_clouds', 'eanpa_even_clouds']);
    await w.finish();
    const fading = await w.go(16);
    assert.equal(fading.live, 16); assert.equal(fading.clear, 16);
    assert.ok(fading.order.indexOf('eanpa_clear_way') < fading.order.indexOf('eanpa_current_spatial_clouds'), 'the way is looked up before the clouds are drawn');
    const full = await w.go(200);
    assert.equal(full.live, 200); assert.ok(full.bands > 0, 'reflections are made from the panorama: it may not grow old');
    w.pass.dispose();
});

test('the panorama comes back only when one from after the storm is fully up', async () => {
    const w = world(); await w.start(); w.sky.needsLiveClouds = true; await w.go(2); await w.finish(); await w.go(60);
    w.sky.needsLiveClouds = false;
    const over = w.uniforms.time.value, stats = w.pass.captureStats;
    // While a fade runs the panorama holds two captures. Neither may be older than the storm's end.
    let seconds = 0, newer = stats.publishedTime, older = newer, live = 1;
    while (live && seconds < 60) {
        live = (await w.go(1)).live; seconds += .1;
        if (stats.publishedTime !== newer) { older = newer; newer = stats.publishedTime; }
        if ((stats.blend < 1 ? older : newer) < over) assert.equal(live, 1, 'the live clouds stay until then');
    }
    assert.ok(seconds < 40, 'and it does come back');
    const calm = await w.go(120); assert.equal(calm.live, 0); assert.ok(calm.bands > 0);
    // the second storm needs no building
    w.sky.needsLiveClouds = true; assert.equal((await w.go(5)).live, 5); assert.equal(w.building.length, 0);
    w.pass.dispose();
});

test('a weather chosen while the clock stands still is shown; otherwise a moment keeps its picture', async () => {
    const w = world(); await w.start(); await w.go(120); const s = w.pass.captureStats, before = [s.captures, s.blend, s.band];
    await w.go(100, 0); assert.deepEqual([s.captures, s.blend, s.band], before);
    w.uniforms.finalMul.value = .5; await w.go(400, 0);
    assert.ok(s.captures > before[0] && s.blend === 1, 'a new panorama is taken and faded in'); const taken = s.captures;
    await w.go(100, 0); assert.equal(s.captures, taken, 'one is enough');
    w.sky.needsLiveClouds = true; await w.go(2, 0); await w.finish(); assert.equal((await w.go(95, 0)).live, 95, 'and a storm comes up too');
    w.pass.dispose();
});

test('if the live clouds cannot be built the panorama goes on', async () => {
    const w = world(), error = console.error, said = []; await w.start();
    console.error = (...args) => said.push(args.join(' '));
    try {
        w.sky.needsLiveClouds = true; await w.go(1); await w.finish(new Error('no such shader'));
        const after = await w.go(150); assert.equal(after.live, 0); assert.ok(after.bands > 0); assert.equal(said.length, 1); assert.equal(w.sky.domes[1].visible, true);
    } finally { console.error = error; }
    w.pass.dispose(); assert.equal(w.sky.clearWay.given, null, 'the map of clear air is taken back');
});

test('Balanced looks up the clear way before every picture of the clouds, and never when they are hidden', async () => {
    const w = world({capture:null}); await w.start();
    const frames = await w.go(3);
    assert.deepEqual(frames.order, Array(3).fill(['eanpa_current_spatial_background', 'eanpa_clear_way', 'eanpa_current_spatial_clouds', 'eanpa_even_clouds']).flat());
    w.sky.domes[1].visible = false; assert.equal((await w.go(3)).clear, 0);
    w.pass.dispose();
});

test('which blocks show the sky is asked only when something says what stands there, and only where clouds are drawn', async () => {
    const stands = new WebGPU.DataTexture(new Float32Array(4), 1, 1, WebGPU.RGBAFormat, WebGPU.FloatType), asked = order => order.filter(name => name === 'eanpa_blocks_with_sky').length;
    const live = world({capture:null}); await live.start();
    assert.deepEqual((await live.go(2, .1, stands)).order, Array(2).fill(['eanpa_current_spatial_background', 'eanpa_blocks_with_sky', 'eanpa_clear_way', 'eanpa_current_spatial_clouds', 'eanpa_even_clouds']).flat());
    assert.equal(asked((await live.go(2)).order), 0); live.sky.domes[1].visible = false; assert.equal(asked((await live.go(2, .1, stands)).order), 0); live.pass.dispose();
    const resting = world(); await resting.start(); assert.equal(asked((await resting.go(20, .1, stands)).order), 0, 'a panorama holds the whole sky'); resting.pass.dispose();
});

test('a texel that no slope explains takes the light of its neighbours; slopes, edges, small lumps and every cover stay', async () => {
    const {T:N, Vec} = await import('./fixtures/shader-numbers.mjs'), {evenLight} = await import('../src/cloudspatial.js');
    // a small picture of light and cover, and what becomes of it
    const of = (light, cover = () => 1) => { const at = (x, y) => { const c = cover(x, y), l = light(x, y); return new Vec([l * c, l * c, l * c, c]); }; return (x, y) => { const o = evenLight(N, (i, j) => at(x + i, y + j)).d; return [o[0] / Math.max(o[3], 1e-6), o[3]]; }; };
    const flat = (x, y) => 0.5 + 0.004 * x, near = (a, b, d) => assert.ok(Math.abs(a - b) < d, `${a} instead of ${b}`);
    near(of((x, y) => flat(x, y) + (x === 0 && y === 0 ? 0.3 : 0))(0, 0)[0], 0.5, 0.05);                 // one texel
    near(of((x, y) => (x + y) % 2 ? 0.35 : 0.55)(0, 0)[0], 0.417, 0.03);                                 // a hatching: the four beside it are all of the other kind
    assert.ok(of((x, y) => flat(x, y) + (y === 0 ? 0.3 : 0))(0, 0)[0] < 0.5 + 0.3 * 0.55, 'a line one texel wide loses half of itself');
    for (const [name, shape] of Object.entries({slope:x => 0.3 + 0.06 * x, edge:x => x < 0 ? 0.2 : 0.9, lump:(x, y) => 0.4 + 0.5 * Math.exp(-(x * x + y * y) / 6)}))
        for (const [x, y] of [[-1, 0], [0, 0], [1, 0], [2, 1]]) near(of(shape)(x, y)[0], shape(x, y), 0.045 * (name === 'slope' ? 0.1 : 1));
    // at the rim: the sky beside it lends it nothing, and it is covered as before
    const rim = of(() => 0.8, (x) => Math.max(0, Math.min(1, 0.5 - 0.4 * x))); for (const x of [-1, 0, 1]) { near(rim(x, 0)[0], 0.8, 1e-6); near(rim(x, 0)[1], Math.max(0, Math.min(1, 0.5 - 0.4 * x)), 1e-9); }
});
