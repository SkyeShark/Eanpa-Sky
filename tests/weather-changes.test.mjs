import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';

// What may not happen while one weather turns into another: no number leaps from
// one frame to the next, nothing starts twice, and nothing stays behind.
const THREE = globalThis.THREE = {...WebGPU, ...WebGPU.TSL};
globalThis.EANPA_NO_MRT = true;
globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
const log = console.log; console.log = () => {};
await import('../engine/sky_system.js');
await import('../engine/weather_system.js');
const {makeSpatialCloudPass} = await import('../src/cloudspatial.js');
const cirrus = new THREE.DataTexture(new Uint8Array(4), 1, 1);
async function world({sky: skyOpts = {}, weather: weatherOpts = {}, fps = 60, start = 0} = {}) {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1.6, .18, 60000);
    camera.position.set(0, 2, 0); camera.updateMatrixWorld(true);
    const sky = await globalThis.makeSkySystem({scene, textures:{cirrus}, opts:{skySamples:32, ...skyOpts}});
    const weather = await globalThis.makeWeatherSystem({scene, sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:()=>0, ...weatherOpts}});
    const w = {scene, camera, sky, weather, t:start, u:sky.uniforms, x:weather.uniforms, front:weather.stormFront,
        step(dt = 1 / fps) { w.t += dt; sky.update(w.t, camera); weather.update(w.t, camera); },
        run(seconds, each) { for (let k = 0; k < seconds * fps; k++) { w.step(); each?.(); } },
        end() { weather.dispose(); sky.dispose(); }};
    sky.setTime(14);
    return w;
}
/** what the viewer notices, each in steps of its own size: 1 = from nothing to all of it */
const felt = w => ({rain:w.x.rainK.value, wet:w.x.wetTarget.value, sun:w.weather.sunDim(), light:w.weather.hemiDim(), wind:w.x.windVec.value.length() / 15,
    shade:w.u.cloudDim.value, disc:w.u.celestialVisibility.value, storm:w.u.front.value.w, calm:w.u.frontCalm.value, gloom:w.weather.mist.uniforms.gloom.value.z,
    // how much of a hill 500 m away the mist hides, seen by somebody the wall of dust has not reached
    mist:w.weather.mist.uniforms.front.value.w ? 0 : 1 - Math.exp(-w.weather.mist.uniforms.thickness.value * 500)});
const steady = (w, seconds, where, most = .02) => {
    let last = felt(w);
    w.run(seconds, () => { const now = felt(w);
        for (const key of Object.keys(now)) assert.ok(Math.abs(now[key] - last[key]) < most, `${where}: ${key} leaps from ${last[key].toFixed(3)} to ${now[key].toFixed(3)}`);
        last = now; });
};

test('a storm that comes up during a change starts once and only grows', async () => {
    for (const fps of [30, 60, 144]) {
        const w = await world({fps}); let turned = 0, live = false, last = 0;
        w.weather.setWeather('fair', 1); w.run(1); w.weather.transitionTo('stormfront', 1, 45);
        w.run(50, () => { if (w.sky.needsLiveClouds !== live) { turned++; live = !live; } assert.ok(w.u.front.value.w >= last, 'it never fades on its way in'); last = w.u.front.value.w; });
        assert.equal(turned, 1); assert.equal(last, 1); w.end();
    }
});

test('called off, a storm fades by itself, however short the change is', async () => {
    const w = await world();
    for (const [to, seconds] of [['fair', 5], ['fair', 45], ['storm', 26], ['snow', 12]]) {
        w.weather.setWeather('stormfront', 1); w.step(); w.front.distance = 1500; w.run(2);
        w.weather.transitionTo(to, 1, seconds); steady(w, seconds + 25, `stormfront to ${to} in ${seconds} s`, seconds < 20 ? .05 : .02);
        assert.equal(w.front.active, false); assert.equal(w.weather.state.name, to);
        const rain = w.weather.WEATHER[to].rain; assert.ok(Math.abs(w.x.rainK.value - rain) < 1e-9, `${to} is left as if no storm had been there`);
    }
    w.end();
});

test('its numbers do not leap when it takes over, comes back, or passes during a change', async () => {
    const w = await world();
    w.weather.setWeather('stormfront', 1); w.step(); w.front.distance = 1200; w.run(1);
    steady(w, 30, 'the storm passes');
    w.weather.transitionTo('fair', 1, 45); steady(w, 12, 'called off');
    w.weather.transitionTo('stormfront', 1, 45); steady(w, 60, 'asked for again while it is overhead');
    assert.ok(w.x.rainK.value > .99);
    w.weather.transitionTo('stormfront', 1, 20); steady(w, 25, 'asked for twice');
    while (w.weather.state.name === 'stormfront') w.step(); steady(w, 40, 'it becomes the storm');
    assert.equal(w.front.active, false); w.end();
});

test('asked for again once it has passed, a storm makes room and a new one comes from the horizon', async () => {
    for (const [where, far, unit, opts] of [['Earth', 22000, 1, {}], ['ring', 4700, .45, {sky:{ringCurve:5000, noonAzimuth:Math.PI / 2}, weather:{frontAlong:[0, 0, 1]}}]]) {
        const w = await world({fps:30, ...opts});
        const again = when => { w.weather.transitionTo('stormfront', 1, 45); steady(w, 45, `${where}, asked for again ${when}`, .04);
            assert.equal(w.weather.state.name, 'stormfront'); assert.ok(w.front.distance > far * .3 && w.front.distance < far, `${where}, ${when}: the line is ${w.front.distance | 0} m away`); };
        for (const seconds of [5, 25]) {
            w.weather.setWeather('stormfront', 1); w.step(); w.front.distance = -6150 * unit; while (w.weather.state.name === 'stormfront') w.step();
            w.run(seconds); again(`${seconds} s after it became the storm`);
        }
        for (const seconds of [12, 40]) {
            w.weather.setWeather('fair', 1); w.weather.setWeather('stormfront', 1); w.step(); assert.ok(w.front.distance > far * .9); w.front.distance = -3000 * unit; w.run(1);
            w.weather.transitionTo('fair', 1, 45); w.run(seconds); again(`${seconds} s after it was called off`);
        }
        // One that is still to come goes on from where it is.
        w.front.distance = 2500 * unit; w.weather.transitionTo('fair', 1, 45); w.run(12); const there = w.front.distance;
        w.weather.transitionTo('stormfront', 1, 45); w.step(); assert.ok(Math.abs(w.front.distance - there) < 10); w.end();
    }
});

test('a cut counts, also when a change begins in the same frame', async () => {
    const w = await world();
    w.weather.setWeather('stormfront', 1); w.step(); w.front.distance = -3000; w.run(1); assert.ok(w.x.rainK.value > .99);
    w.weather.setWeather('fair', 1); w.weather.transitionTo('stormfront', 1, 45); w.step();
    assert.ok(w.x.rainK.value < 1e-6 && w.weather.sunDim() > .85 && w.u.front.value.w === 0, 'nothing of the old storm is left');
    steady(w, 46, 'cut and change'); assert.ok(w.front.distance > 9000, 'and a new one comes');
    w.weather.setWeather('stormfront', 1); w.weather.setWeather('clear', 1); assert.equal(w.front.active, false);
    w.weather.setWeather('stormfront', 1); w.weather.transitionTo('storm', 1, 26); w.step(); assert.equal(w.u.front.value.w, 1, 'a storm that was set at once stands there at once'); assert.ok(w.front.distance > 21000);
    // A distance that nobody used is forgotten with the weather it was meant for.
    w.weather.setWeather('stormfront', 1); w.front.distance = 3000; w.weather.setWeather('fair', 1); w.run(1);
    w.weather.transitionTo('stormfront', 1, 45); w.front.distance = 3000; w.weather.transitionTo('fair', 1, 45); w.run(1);
    w.weather.transitionTo('stormfront', 1, 45); w.run(6); assert.ok(w.front.distance > 20000); w.end();
});

test('a clock that jumps back does not undo a change', async () => {
    const w = await world();
    for (const [from, to] of [['fair', 'rain'], ['fair', 'sandstorm'], ['stormfront', 'fair'], ['fair', 'stormfront']]) {
        w.t = 1000; w.weather.setWeather(from, 1); w.step(); if (from === 'stormfront') w.front.distance = 500; w.run(1);
        w.weather.transitionTo(to, 1, 20); w.run(10); const last = felt(w); w.t = 5; w.step(); const now = felt(w);
        for (const key of Object.keys(now)) assert.ok(Math.abs(now[key] - last[key]) < .02, `${from} to ${to}: ${key}`);
        w.run(10.1); assert.equal(w.weather._trans, null, `${from} to ${to} ends in time`);
    }
    w.t = 1000; w.weather.setWeather('clear', 1); w.sky.setClouds('cumulus'); w.step(); w.sky.transitionClouds('stratus', 20); w.run(10); w.t = 5; w.run(10.1);
    assert.equal(w.sky.state.preset, 'stratus'); w.end();
});

test('in a short change the storm leaves with its light', async () => {
    const w = await world();
    for (const seconds of [5, 12]) {
        w.weather.setWeather('stormfront', 1); w.step(); w.front.distance = -1500; w.run(2); w.weather.transitionTo('fair', 1, seconds); let apart = 0;
        w.run(30, () => { if (w.u.front.value.w > .5 && w.weather.sunDim() > .6) apart += 1 / 60; });
        assert.ok(apart < seconds / 2, `${seconds} s: ${apart.toFixed(1)} s of sunshine below a storm`);
    }
    w.end();
});

test('half a storm comes once, passes and becomes half of the storm', async () => {
    const w = await world({fps:10});
    w.weather.setWeather('stormfront', .5); let last = Infinity, back = 0;
    w.run(400, () => { if (w.front.active && w.front.distance > last + 1) back++; last = w.front.distance; });
    assert.equal(back, 0, 'it does not start again from the horizon');
    assert.equal(w.weather.state.name, 'storm'); assert.equal(w.weather.state.k, .5); assert.ok(Math.abs(w.x.rainK.value - .5) < 1e-9);
    w.end();
});

test('a storm line stands where it is put, also before the first frame', async () => {
    const w = await world();
    w.weather.setWeather('stormfront', 1); w.front.distance = 6000; assert.equal(w.front.distance, 6000);
    w.step(); assert.ok(Math.abs(w.front.distance - 6000) < 10);
    w.front.distance = 3000; w.step(); assert.ok(Math.abs(w.front.distance - 3000) < 10);
    w.end();
});

test('dust stays behind its wall when the sandstorm is called off, and older mist does not vanish', async () => {
    const w = await world(), mist = w.weather.mist.uniforms;
    for (const seconds of [3, 12, 26]) {
        w.weather.setWeather('fair', 1); w.step(); w.weather.transitionTo('sandstorm', 1, 45); w.run(seconds);
        const ahead = -mist.front.value.y; assert.ok(ahead > 400, `the wall is ${ahead | 0} m away`);
        w.weather.transitionTo('fair', 1, 45); steady(w, 40, `called off after ${seconds} s`);
        assert.equal(w.weather.mist.visibility, Infinity); assert.equal(w.weather.dustFront.mesh.visible, false); assert.equal(mist.front.value.w, 0);
        w.run(10);
    }
    for (const before of ['fog', 'rain', 'blizzard']) { w.weather.setWeather(before, 1); w.step(); w.weather.transitionTo('sandstorm', 1, 45); steady(w, 20, `${before} to sandstorm`); }
    // asked for twice, the wall goes on from where it is
    w.weather.setWeather('fair', 1); w.step(); w.weather.transitionTo('sandstorm', 1, 45); w.run(26);
    const there = -mist.front.value.y; w.weather.transitionTo('sandstorm', 1, 45); w.step();
    assert.ok(Math.abs(-mist.front.value.y - there) < 10 && mist.front.value.w === 1); w.run(50);
    assert.ok(w.weather.mist.visibility < w.weather.WEATHER.sandstorm.visibility * 1.05 && mist.front.value.w === 0, 'in the end the dust is everywhere');
    // a host's own dust weather comes with its own dust, and at its own strength
    w.weather.WEATHER.ash = {...w.weather.WEATHER.sandstorm, visibility:200, mistTint:[.9, .9, 1]};
    w.weather.setWeather('fair', 1); w.step(); w.weather.transitionTo('ash', .5, 20); w.run(10);
    assert.ok(mist.front.value.w === 1 && w.weather.mist.visibility > 200, 'behind its wall'); w.run(9.9);
    const [thick, blue] = [mist.thickness.value, mist.color.value.z]; w.run(1); assert.ok(Math.abs(w.weather.mist.visibility - 400) < 1);
    assert.ok(Math.abs(mist.thickness.value / thick - 1) < .05 && Math.abs(mist.color.value.z / blue - 1) < .05, 'the end of the change is no step'); w.end();
});

test('dust that thins out stays the colour of dust to the end: no grey fog on the way to a clear day', async () => {
    for (const to of ['clear', 'fair', 'rain']) {
        const w = await world(), {mist} = w.weather, warm = () => mist.uniforms.color.value.x / mist.uniforms.color.value.z; w.weather.setWeather('sandstorm', 1); w.run(1); const dust = warm(); assert.ok(dust > 1.2, `dust: red ${dust.toFixed(2)} times as strong as blue`);
        w.weather.transitionTo(to, 1, 45); let looked = 0;
        w.run(45, () => { if (mist.visibility > 1100) return; looked++; assert.ok(warm() > 1.12, `on the way to ${to}, ${mist.visibility | 0} m to be seen: red ${warm().toFixed(2)} times as strong as blue`); });
        assert.ok(looked > 600, `${looked} moments of thin dust`); w.run(2); assert.ok(warm() < 1.05, 'and then it is gone'); w.end();
    }
});

test('a scene with a mist of its own keeps its fog to itself, and a clear sky shows its haze', async () => {
    const {makeGroundMist} = await import('../engine/ground_mist.js');
    const a = await world({sky:{mist:makeGroundMist(THREE)}}), b = await world();
    a.weather.setWeather('fog', 1); a.step(); b.weather.setWeather('clear', 1); b.step();
    assert.notEqual(a.weather.mist, b.weather.mist); assert.ok(Math.abs(a.weather.mist.visibility - a.weather.WEATHER.fog.visibility) < 1); assert.equal(b.weather.mist.visibility, Infinity);
    assert.equal(b.sky.domes[1].visible, false, 'nothing to draw'); b.weather.WEATHER.haze = {...b.weather.WEATHER.clear, visibility:800};
    b.weather.setWeather('haze', 1); b.step(); assert.equal(b.sky.domes[1].visible, true, 'the dome draws the mist into the sky'); a.end(); b.end();
});

test('the layer that is walked fits the storm from the first frame on', async () => {
    const w = await world(); w.weather.setWeather('fair', 1); w.step(); const low = w.u.cloudTop.value;
    w.weather.setWeather('stormfront', 1); w.step(); assert.ok(w.u.cloudTop.value > 9000 && low < 3000 && w.u.cloudFloor.value < 700); w.end();
});

test('a tornado placed by hand lives its life in any weather and by its own clock', async () => {
    const w = await world({fps:10, start:600}), f = w.sky.cloudVolume.funnel.uniforms;
    w.weather.setWeather('storm', 1); w.weather.tornado.spawn({x:0, z:-900, life:80});
    w.run(40); assert.equal(f.strength.value, 1); assert.ok(f.tip.value <= .2, 'it hangs down to the ground, or nearly'); assert.ok(f.dust.value > .9);
    w.t = 5; w.run(20); assert.equal(f.strength.value, 1, 'the clock may jump back'); w.t = 9000; w.run(10); assert.equal(f.strength.value, 1, 'or on');
    w.weather.transitionTo('rain', 1, 5); w.run(8); assert.equal(f.strength.value, 1, 'and the weather may change');
    w.run(30); assert.equal(w.weather.tornado.active, false, 'after its life it is gone');
    // the weather's own one leaves with it: at once in a cut, and before the clouds do in a change
    w.weather.setWeather('tornado', 1); w.run(45); assert.ok(f.strength.value > .9); w.weather.setWeather('clear', 1); w.step(); assert.equal(w.weather.tornado.active, false);
    w.weather.setWeather('tornado', 1); w.run(45); w.weather.transitionTo('clear', 1, 20); let last = f.strength.value;
    w.run(20.5, () => { assert.ok(last - f.strength.value < .05, 'it thins out with the clouds'); last = f.strength.value; }); assert.equal(last, 0); w.end();
});

test('nothing of a storm stays in the shared mist, and an eclipse darkens it like the sky', async () => {
    const w = await world(), mist = w.weather.mist.uniforms;
    w.weather.setWeather('rain', 1); w.step(); const open = mist.color.value.clone(), drops = w.x.rainLight.value;
    w.u.solarSkyVisibility.value = .16; w.step(); assert.ok(Math.abs(mist.color.value.x / open.x - .16) < 1e-3); assert.ok(Math.abs(w.x.rainLight.value / drops - .16) < 1e-3);
    w.weather.setWeather('stormfront', 1); w.front.distance = 5000; w.run(1); assert.ok(mist.gloom.value.z > .5);
    w.end(); assert.equal(mist.gloom.value.z, 0); assert.equal(w.weather.mist.visibility, Infinity); assert.equal(mist.shadeLight.value, 1);
});

test('showers fall under the cumulus that are drawn, on the processor too', async () => {
    const w = await world(); w.weather.setWeather('sunshower', 1); w.run(1);
    const base = w.sky.cloudBaseAt(0, 0); let wet = 0, under = 0, cloudy = 0, n = 0;
    for (let x = -9900; x < 10000; x += 300) for (let z = -9900; z < 10000; z += 300) { n++; const covered = w.sky.weatherAt(x, z) > .5; if (covered) cloudy++; if (w.sky.showerAt(x, z, base) > .5) { wet++; if (covered) under++; } }
    assert.ok(wet / n > .08 && wet / n < .25, `showers cover ${(wet / n * 100).toFixed(0)} % of the land`); assert.ok(under / wet > .9, 'each hangs from a cloud'); assert.ok(cloudy / n > wet / n && cloudy / n < .5);
    let bright = 0, dim = 0; for (let x = -9900; x < 10000; x += 700) for (let z = -9900; z < 10000; z += 700) w.sky.sunCoverageDim(x, z) > .9 ? bright++ : dim++;
    assert.ok(bright > dim && dim > 0, 'sun between the clouds, shade below them');
    w.weather.setWeather('rain', 1); assert.equal(w.sky.showerAt(120, -4000), 1, 'a deck rains everywhere'); w.end();
});

test('Performance draws live clouds while a storm is near, keeps its panorama fresh, and returns to it', async () => {
    const nodes = [], T = {...THREE, uniform(value) { const node = THREE.uniform(value); nodes.push(node); return node; },
        QuadMesh: class extends THREE.Mesh { constructor(m) { super(new THREE.BufferGeometry(), m); this.camera = {}; } render() {} },
        RendererUtils: {saveRendererState: r => ({target:r.target}), restoreRendererState: (r, s) => Object.assign(r, s)}};
    const renderer = {target:null, xr:{enabled:false}, getRenderTarget() { return this.target; }, setRenderTarget(v) { this.target = v; }, setMRT() {}, getClearColor(c) { return c; }, getClearAlpha() { return 1; },
        setClearColor() {}, setScissorTest() {}, setRenderObjectFunction() {}, initRenderTarget() {}, render() {}, async renderAsync() {}, async compileAsync() {}, backend:{device:{queue:{async onSubmittedWorkDone() {}}}}};
    const w = await world({fps:30, sky:{cloudDisplayCapture:{refreshSeconds:2, blendSeconds:2, bands:8}}}); assert.ok(w.sky.cloudCaptureOptions);
    const begin = nodes.length, pass = makeSpatialCloudPass(T, renderer, w.camera, {div:2}), live = nodes[begin + 2];
    pass.attach(w.scene, w.sky); await pass.compileAsync();
    const run = async (seconds, each) => { for (let k = 0; k < seconds * 30; k++) { w.step(); await pass.render(); each?.(); } };
    w.weather.setWeather('fair', 1); await run(5); assert.equal(live.value, 0);
    w.weather.setWeather('stormfront', 1); await run(20); assert.equal(live.value, 1);
    assert.ok(w.t - pass.captureStats.publishedTime < 7, 'reflections are made from the panorama: it may not grow old');
    w.weather.setWeather('fair', 1); await run(20); assert.equal(live.value, 0, 'the storm is over');
    pass.dispose(); w.end();
});
test.after(() => { console.log = log; });

test('a storm is gone before a change to an empty sky ends, and one called off half grown never grows on', async () => {
    for (const seconds of [10, 20, 30]) {
        const w = await world(); w.weather.setWeather('stormfront', 1); w.run(1); w.front.distance = 6000; w.run(.1); w.weather.transitionTo('clear', 1, seconds);
        w.run(seconds - .1); assert.equal(w.u.front.value.w, 0, `${seconds} s`); w.end();
    }
    const w = await world(); w.weather.setWeather('fair', 1); w.run(1); w.weather.transitionTo('stormfront', 1, 45);
    while (w.u.front.value.w < .5) w.step();
    assert.equal(w.u.frontGrown.value, w.u.front.value.w); w.weather.transitionTo('fair', 1, 20); let tall = 0;
    w.run(20, () => { tall = Math.max(tall, w.u.frontGrown.value); }); assert.ok(tall < .56, `${tall}`); assert.equal(w.u.front.value.w, 0); w.end();
});

test('a sandstorm brings no rain from the clouds, neither far off nor while it comes', async () => {
    const w = await world(); w.weather.setWeather('fair', 1); w.run(1); w.weather.transitionTo('sandstorm', 1, 20);
    w.run(40, () => assert.ok(w.u.precipK.value < 1e-6, `${w.u.precipK.value}`)); assert.ok(w.x.rainK.value > .5, 'its sand flies');
    w.weather.setWeather('rain', 1); w.step(); const rain = w.u.precipK.value; assert.ok(rain > .3); let last = rain; w.weather.transitionTo('sandstorm', 1, 20);
    w.run(21, () => { assert.ok(w.u.precipK.value <= last + 1e-9, 'the rain only leaves'); last = w.u.precipK.value; }); assert.ok(last < 1e-6); w.end();
});

test('far rain keeps its height when a storm line comes up below it', async () => {
    const w = await world();
    for (const name of ['sunshower', 'overcast', 'lightsnow']) {
        w.weather.setWeather(name, 1); w.run(.2); const floor = w.u.cloudFloor.value; let last = w.u.rainTop.value; w.weather.transitionTo('stormfront', 1, 45);
        w.run(8, () => { assert.ok(Math.abs(w.u.rainTop.value - last) < 12, `${name}: from ${last} to ${w.u.rainTop.value} m`); last = w.u.rainTop.value; });
        assert.ok(w.u.cloudFloor.value < floor - 100, 'the layer reaches down to the storm at once');
    }
    // it ends where the layer begins, as long as nothing hangs below that; that of a tornado falls from the base of its storm
    for (const name of ['rain', 'storm', 'snow', 'darkstorm']) { w.weather.setWeather(name, 1); w.run(.2); assert.ok(Math.abs(w.u.rainTop.value - w.u.cloudFloor.value) < 1e-6, name); }
    w.weather.setWeather('tornado', 1); w.run(30); assert.ok(w.u.cloudFloor.value < w.u.cloudStart.value - 300 && w.u.rainTop.value > w.u.cloudStart.value - 40, `${w.u.rainTop.value} of ${w.u.cloudStart.value} m`);
    w.end();
});

test('whoever asks finds the storm where it is drawn: its base, its shade, and its lightning inside it', async () => {
    for (const ring of [false, true]) {
        const w = await world(ring ? {sky:{ringCurve:5000}} : {}), {sky} = w, unit = sky.cloudUnit; w.weather.setWeather('stormfront', 1); w.run(.2);
        w.front.pace = 0; w.front.distance = 9000 * unit; w.run(.1); const f = w.u.front.value, behind = (metres) => [f.x * (f.y - metres * unit), f.z * (f.y - metres * unit)], base = sky.stormOver(...behind(3000)).base;
        assert.equal(sky.stormOver(...behind(3000)).share, 1); assert.equal(sky.stormOver(0, 0).share, 0); assert.ok(sky.weatherAt(...behind(3000)) >= 2);
        assert.ok(Math.abs(base - (ring ? sky.cloudBaseAt(...behind(3000)) - 216 : 720)) < 1, `${base}`);          // (on the ring everything climbs with the band)
        w.front.distance = -3000 * unit; w.run(.1); assert.ok(sky.sunCoverageDim(0, 0) < .35, 'the sun is behind it');
        // every channel begins inside the base (what is negative in it is the light around)
        w.front.distance = 9000 * unit; let id = null, seen = 0; const bolt = w.scene.children.find(o => o.geometry?.attributes?.boltEnergy);
        for (let k = 0; k < 60 * 240 && seen < 4; k++) {
            w.step(1 / 10); const strike = w.weather.state.strike; if (!strike || strike.id === id || strike.local) continue; id = strike.id; seen++;
            const {position:at, boltEnergy:power} = bolt.geometry.attributes, index = bolt.geometry.index.array; let top = -Infinity;
            for (let i = 0; i < bolt.geometry.drawRange.count; i++) if (power.getX(index[i]) > .5) top = Math.max(top, at.getY(index[i]));
            const over = sky.stormOver(strike.x, strike.z).base; assert.ok(top < over + 100 && top > over - 60, `${ring ? 'ring' : 'earth'}: a channel begins at ${top.toFixed(0)} m, the storm at ${over.toFixed(0)} m`);
        }
        assert.ok(seen); w.end();
    }
});

test('a strike asked for comes within a second, also if its weather has only just been chosen', async () => {
    for (const before of [0, .1, 30]) {
        const w = await world(); w.run(.1); w.weather.setWeather('darkstorm', 1); w.run(before);
        const {localImpact} = w.weather.diagnostics.lightning, had = localImpact.strikes; assert.equal(w.weather.debugForceLocalStrike(), true);
        let waited = 0; while (localImpact.strikes === had && waited < 12) { w.step(); waited += 1 / 60; }
        assert.ok(waited < 1, `${before} s after the weather was chosen it took ${waited.toFixed(1)} s`); w.end();
    }
});

test('single clouds keep their proportions while a storm many times as deep forms or breaks up around them', async () => {
    // (they are drawn for a layer of 620 m. Scaled with the depth of a forming storm they stood there as a forest of spires, four times as tall as they are)
    const w = await world({fps:10}), tall = () => w.u.heapTall.value, own = {};
    for (const name of ['clear', 'fair', 'sunshower', 'stormfront']) { w.weather.setWeather(name, 1); w.run(.5); own[name] = tall(); assert.ok(Math.abs(own[name] - w.u.cloudHeight.value / 620) < 1e-6, `${name}: as tall as their layer is deep`); }
    assert.ok(own.sunshower > 1.9, 'the clouds of a shower tower, and are as much wider');
    for (const [from, to] of [['clear', 'tornado'], ['fair', 'darkstorm'], ['fair', 'storm'], ['tornado', 'fair'], ['darkstorm', 'sunshower']]) {
        w.weather.setWeather(from, 1); w.run(1); w.weather.transitionTo(to, 1, 45); let last = tall(), deep = 0;
        w.run(50, () => { const now = tall(), wide = 1 / w.u.cellScale.value; assert.ok(now <= 1.35 * wide + 1e-6, `${from} to ${to}: ${(now / wide).toFixed(2)} times as tall as they are wide`); assert.ok(Math.abs(now - last) < .05, `${from} to ${to}: a leap`); last = now; if (w.u.cellK.value > .05) deep = Math.max(deep, w.u.cloudHeight.value / 620); });
        assert.ok(deep > 1.35, `${from} to ${to}: single clouds are still there while the layer is already ${deep.toFixed(1)} times as deep`);
    }
    w.end();
});
