import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorld} from './fixtures/real-shaders.mjs';
import {makeWind, blowsTo} from '../engine/wind.js';

// One wind for everything: whoever turns it finds rain, clouds, storms and dust coming from there.
const near = (a, b, most, what) => assert.ok(Math.abs(a - b) < most, `${what}: ${a.toFixed(3)} instead of ${b.toFixed(3)}`);
const along = (v, [x, z]) => (v.x * x + v.z * z) / Math.hypot(v.x, v.z);
const world = async (kind = 'earth') => { const w = await makeWorld(kind); let t = 1; w.step = (dt = 1 / 30, n = 1, each) => { for (let i = 0; i < n; i++) { t += dt; w.sky.update(t, w.camera); w.weather.update(t, w.camera); each?.(); } }; return w; };

test('the compass: a wind from the east blows west, and the sun rises where it comes from', async () => {
    const [x, z] = blowsTo(90); near(x, -1, 1e-9, 'x'); near(z, 0, 1e-9, 'z'); near(blowsTo(180)[1], -1, 1e-9, 'from the south it blows north');
    const w = await world(); w.sky.setTime(7); assert.ok(w.sky.sunDir.x > 0.5); w.dispose();
});

test('asked to come from somewhere, everything turns there within some seconds and nothing jumps', async () => {
    const w = await world(), {weather, sky} = w, u = weather.uniforms; weather.setWeather('rain', 1); w.step(1 / 30, 30);
    assert.ok(along(u.windVec.value, blowsTo(282.4)) > 0.999, 'from the west as long as nobody asks'); const speed = u.windVec.value.length();
    for (const from of [90, 200, 10, 355]) {
        weather.wind.from = from; let last = u.windVec.value.clone(), high = sky.uniforms.skyWind.value.clone();
        w.step(1 / 30, 30 * 22, () => { assert.ok(u.windVec.value.distanceTo(last) < speed * 0.035, 'the wind at the ground jumps'); assert.ok(sky.uniforms.skyWind.value.distanceTo(high) < high.length() * 0.012, 'the wind aloft jumps'); last = u.windVec.value.clone(); high = sky.uniforms.skyWind.value.clone(); });
        assert.ok(along(u.windVec.value, blowsTo(from)) > 0.999, `the ground, from ${from}`); assert.ok(along(sky.uniforms.skyWind.value, blowsTo(from + 25)) > 0.99, `the clouds, from ${from}`); near(u.windVec.value.length(), speed, 1e-3, 'its strength is the weather\'s');
    }
    // also through a change of weather, and back to the weather's own
    weather.transitionTo('storm', 1, 10); w.step(1 / 30, 150); assert.ok(along(u.windVec.value, blowsTo(355)) > 0.999); w.step(1 / 30, 200); assert.ok(along(u.windVec.value, blowsTo(355)) > 0.999); assert.ok(u.windVec.value.length() > speed * 1.8);
    weather.wind.from = null; w.step(1 / 30, 30 * 14); assert.ok(along(u.windVec.value, blowsTo(282.4)) > 0.999); assert.equal(weather.wind.from, null); w.dispose();
});

test('clouds drift with it at the pace of a real wind', async () => {
    const w = await world(), {weather, sky} = w; weather.setWeather('fair', 1); weather.wind.from = 180; w.step(1 / 30, 30 * 20);
    const from = sky.uniforms.cloudDisplacement.value.clone(); w.step(1 / 30, 300); const way = sky.uniforms.cloudDisplacement.value.clone().sub(from).divideScalar(10);
    assert.ok(way.length() > 10 && way.length() < 16, `${way.length().toFixed(1)} m/s`); assert.ok(along(way, blowsTo(205)) > 0.99); w.dispose();
});

test('things that turn with it are told a way that never leaps, also when it falls calm', async () => {
    const w = await makeWorld('earth'); w.weather.setWeather('rain', 1); let t = 1, last = null, most = 0; const step = n => { for (let i = 0; i < n; i++) { t += 1 / 30; w.sky.update(t, w.camera); w.weather.update(t, w.camera); const [x, z] = w.weather.wind.way; if (last) most = Math.max(most, Math.acos(Math.min(1, x * last[0] + z * last[1])) * 180 / Math.PI); last = [x, z]; } };
    step(60); w.weather.wind.from = 100; step(200); w.weather.setWeather('clear', 1); step(60); w.weather.wind.from = 280; step(260); assert.ok(most < 3, `${most.toFixed(1)} degrees in one frame`); assert.ok(Math.hypot(last[0] - Math.sin(100 * Math.PI / 180), last[1] + Math.cos(100 * Math.PI / 180)) < 0.1); w.weather.dispose(); w.sky.dispose();
});

test('a sky that begins with ice has it along the wind', async () => {
    const w = await makeWorld('earth', {clouds:'cirrus'}), u = w.sky.uniforms; w.weather.WEATHER.none = {...w.weather.WEATHER.clear, clouds:'cirrus', over:{}}; w.weather.setWeather('none', 1); for (let i = 1; i < 60; i++) { w.sky.update(1 + i / 30, w.camera); w.weather.update(1 + i / 30, w.camera); }
    const {x, z} = u.skyWind.value, along = (u.iceWay.value.x * x + u.iceWay.value.y * z) / Math.hypot(x, z); assert.ok(along > 0.97, `${(Math.acos(along) * 180 / Math.PI).toFixed(0)} degrees across it`); w.weather.dispose(); w.sky.dispose();
});

test('trails of ice keep their direction while they can be seen', async () => {
    const w = await world(), {weather, sky} = w, {iceWay, wispOn, wispOpacity} = sky.uniforms; weather.setWeather('clear', 1); sky.setClouds('cirrus'); w.step(1 / 30, 10); assert.ok(wispOn.value * wispOpacity.value > 0.1);
    const lies = iceWay.value.clone(); weather.wind.from = 90; w.step(1 / 30, 600); assert.ok(iceWay.value.distanceTo(lies) < 1e-9); w.dispose();
});

test('storms come from there: the line, the dust and the tornado, which passes at a distance', async () => {
    const w = await world(), {weather, camera} = w; weather.wind.from = 135; const [x, z] = blowsTo(135);
    weather.setWeather('stormfront', 1); w.step(1 / 30, 5); near(weather.stormFront.way.x, x, 1e-6, 'the storm line'); near(weather.stormFront.way.z, z, 1e-6, 'the storm line');
    weather.wind.from = 20; w.step(1 / 30, 60); near(weather.stormFront.way.x, x, 1e-6, 'one that is on its way keeps its course'); weather.setWeather('fair', 1); w.step();
    weather.wind.from = 135; w.step(1 / 30, 300); weather.transitionTo('sandstorm', 1, 30); w.step(1 / 30, 60); const front = weather.mist.uniforms.front.value; near(front.x, x, 1e-6, 'the dust storm'); near(front.z, z, 1e-6, 'the dust storm');
    for (const from of [0, 60, 120, 200, 290]) {
        weather.setWeather('clear', 1); w.step(); weather.wind.from = from; weather.setWeather('tornado', 1); let least = Infinity;
        w.step(0.1, 2600, () => { const at = weather.tornado.position; if (at) least = Math.min(least, Math.hypot(at.x - camera.position.x, at.z - camera.position.z)); }); assert.ok(least > 250, `with a wind from ${from} it comes as close as ${least.toFixed(0)} m`);
    }
    w.dispose();
});

test('a world that begins with a wind has it from the first frame', () => {
    const wind = makeWind({start:450}); assert.equal(wind.from, 90); near(wind.heading()[0], -1, 1e-9, 'heading'); wind.from = 'nonsense'; assert.equal(wind.from, null); assert.equal(makeWind({start:''}).from, null);
});
