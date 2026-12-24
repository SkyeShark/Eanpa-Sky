import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {THREE, makeWorld} from './fixtures/real-shaders.mjs';
import {makeSpatialCloudPass} from '../src/cloudspatial.js';

// The checks of the look page (qa/*-contract.js) judge pictures, so they need a graphics card.
// Here they run against the real sky, weather and cloud display and a renderer that draws
// nothing: their answers mean nothing, but every name they use and every step they take does.
const root = new URL('../', import.meta.url);
globalThis.requestAnimationFrame ??= done => setImmediate(done);

class Quad { constructor(material) { this.material = material; this.isQuadMesh = true; this.camera = {}; } render(r) { r.render(this); } async renderAsync(r) { r.render(this); } }
const T = {...THREE, QuadMesh:Quad, RendererUtils:{saveRendererState:() => ({}), restoreRendererState() {}}};
const blank = () => ({domElement:{width:32, height:18}, shadowMap:{enabled:true}, xr:{enabled:false}, contextNode:null, target:null, async init() {}, backend:{device:{queue:{async onSubmittedWorkDone() {}}}},
    getRenderTarget() { return this.target; }, setRenderTarget(v) { this.target = v; }, getMRT:() => null, setMRT() {}, getClearColor() {}, getClearAlpha:() => 1, setClearColor() {},
    setRenderObjectFunction() {}, setScissorTest() {}, initRenderTarget() {}, render() {}, async renderAsync() {}, async compileAsync() {},
    // a soft slope, so that no picture is the same everywhere
    async readRenderTargetPixelsAsync(target, x, y, w, h) { const half = target.texture.type === THREE.HalfFloatType; const data = new (half ? Uint16Array : Float32Array)(w * h * 4); for (let i = 0; i < data.length; i++) { const v = .2 + .6 * (i % (w * 4)) / (w * 4); data[i] = half ? THREE.DataUtils.toHalfFloat(v) : v; } return data; }});

async function lookPage(kind, performance = false) {
    const w = await makeWorld(kind, performance ? {cloudDisplayCapture:{width:64, height:32, bands:4, refreshSeconds:9, blendSeconds:9}} : {}), {scene, camera, sky, weather} = w, renderer = blank();
    if (kind === 'shieldworld') (await globalThis.makeRedGiant({opts:{shield:true}})).attach({scene, sky});
    const spatial = makeSpatialCloudPass(T, renderer, camera, {div:2}); spatial.attach(scene, sky); await spatial.compileAsync();
    let time = 40;
    const frame = async t => { time = t; sky.update(t, camera); weather.update(t, camera); await spatial.render(); };
    const same = {mean:0, most:0, thousandth:0, different:0};
    return {T, renderer, scene, camera, sky, weather, spatial, errors:[], kind, tier:performance ? 'performance' : 'balanced', lean:true, get time() { return time; },
        async apply({weather:name = 'none', clouds, tod = 11} = {}) { sky.setTime(tod); weather.setWeather(name === 'none' ? 'clear' : name, 1); if (clouds) sky.setClouds(clouds); await frame(40); await frame(time + .1); },
        async step(dt = 1 / 30, n = 1) { for (let i = 0; i < n; i++) await frame(time + dt); return time; },
        pictures:() => ({grab:async step => { await frame(time + step); return new Uint8ClampedArray(32 * 18 * 4).fill(90); }}),
        clearWayCheck:async () => same, historyCheck:async () => ({sameMoment:same, next:same}), shaderCheck:async () => ({clouds:'fine'}),
        fallCheck:async () => ({falling:weather.rain.visible, changedPixels:'1 %', meanChange:9}),
        shadowCheck:async () => ({points:1, lightThroughShadowMap:.5, lightThroughVisibleClouds:.5, agreement:1, meanDifference:0, clearlyWrong:0}),
        dispose() { spatial.dispose(); w.dispose(); }};
}
const run = async name => {
    const source = (await readFile(new URL(`qa/${name}-contract.js`, root), 'utf8'))
        // the filter for reflections draws by itself: its result is not looked at here
        .replace("await import('/src/reflection_environment.js')", '({makeReflectionEnvironment:() => ({update:map => map, dispose() {}})})')
        .replace(/import\('\/(qa|src|engine)\//g, `import('${root.href}$1/`);
    return (0, eval)(source);
};

for (const [kind, performance, names] of [
    ['earth', false, ['clear-way', 'cloud-shadow', 'frame-history', 'falling', 'mist', 'reflected-sky', 'every-weather', 'shader-reads']],
    ['earth', true, ['cached-cloud-live', 'live-clouds']], ['shieldworld', false, ['shield']], ['ringworld', false, ['clear-way', 'cloud-shadow']],
]) test(`the checks for ${performance ? 'Performance on ' : ''}${kind} run to their end`, async () => {
    globalThis.look = await lookPage(kind, performance); globalThis.THREE = T;
    try {
        for (const name of names) {
            const answer = await run(name).catch(error => assert.fail(`${name}: ${error.stack}`));
            assert.equal(typeof answer.pass, 'boolean', name); assert.ok(answer.checks.length > 0 && answer.checks.every(c => typeof c.name === 'string' && typeof c.pass === 'boolean'), `${name} names its parts`);
            // What does not depend on a picture has to be right even here.
            if (name === 'live-clouds') for (const c of answer.checks) if (!/display is|sky of now/.test(c.name)) assert.ok(c.pass, `${c.name}: ${JSON.stringify(c)}`);
        }
        assert.deepEqual(globalThis.look.errors, []);
    } finally { globalThis.look.dispose(); delete globalThis.look; globalThis.THREE = THREE; }
});

test('the check of the fixture that asks every weather for late shaders notices one', async () => {
    const w = await makeWorld('earth'), {sky, weather, camera} = w, saved = globalThis.GPUDevice;
    globalThis.GPUDevice = class { createRenderPipeline() {} createRenderPipelineAsync() {} createComputePipeline() {} createComputePipelineAsync() {} };
    const device = new globalThis.GPUDevice();
    const fixture = globalThis.__skyFixture = {weather, sky, camera, renderer:{backend:{device}}, errors:[], impacts:[], time:40, nextEnvironmentAt:56, late:'',
        async frame(t) { this.time = t; sky.update(t, camera); weather.update(t, camera); if (weather.state.name === this.late) { this.late = ''; device.createRenderPipeline({label:'too late'}); } if (weather.state.name === 'darkstorm' && !this.impacts.length) this.impacts.push(1); }};
    try {
        const well = await run('weather-warmup'); assert.equal(well.pass, true, JSON.stringify(well.checks.filter(c => !c.pass)));
        assert.ok(well.checks.length >= Object.keys(weather.WEATHER).length + 4); assert.equal(fixture.nextEnvironmentAt, 56);
        fixture.late = 'snow'; const found = await run('weather-warmup'); assert.equal(found.pass, false); assert.deepEqual(found.checks.filter(c => !c.pass).map(c => c.name), ['snow']);
    } finally { delete globalThis.__skyFixture; if (saved) globalThis.GPUDevice = saved; else delete globalThis.GPUDevice; w.dispose(); }
});
