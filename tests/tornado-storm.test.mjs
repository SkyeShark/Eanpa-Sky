import test from 'node:test';
import assert from 'node:assert/strict';
import {numberSky, Vec, Num} from './fixtures/number-sky.mjs';

// A funnel hangs from its storm. Whatever weather comes or goes, there is closed cloud above it as long as it can be seen.
/** 0..1: how much of a disc of 700 m around its top is closed */
const roof = ({number, sky, copy}) => {
    copy(); const {dome, funnel} = number.cloudVolume, top = funnel.shape.axis(new Num(1)), z = top.d[2] ?? top.d[1], base = sky.cloudBaseAt(top.d[0], z); let shut = 0, n = 0;
    for (const r of [0, 250, 500, 700]) for (let k = 0; k < (r ? 8 : 1); k++) { const a = k / 4 * Math.PI; n++; shut += [60, 160, 300].some(up => dome(new Vec([top.d[0] + Math.cos(a) * r, base + up, z + Math.sin(a) * r])).s.v > 0); }
    return shut / n;
};
const strength = w => w.sky.cloudVolume.funnel.uniforms.strength.value;
const watch = (w, seconds, every = 2) => { let least = 1, gone = null; for (let s = 0; s < seconds; s += every) { w.step(0.1, every * 10); if (strength(w) > 0.02) { least = Math.min(least, roof(w)); gone = null; } else gone ??= s; } return {least, gone}; };

test('when its weather leaves, the funnel goes first and its storm after it', async () => {
    const w = await numberSky(({weather, step}) => { weather.setWeather('tornado', 1); step(0.1, 500); });
    for (const next of ['fair', 'clear', 'stormfront', 'sandstorm']) {
        w.weather.setWeather('tornado', 1); w.step(0.1, 500); assert.ok(strength(w) > 0.9);
        w.weather.transitionTo(next, 1, 45); const {least, gone} = watch(w, 70);
        assert.ok(least > 0.85, `to ${next}: only ${(least * 100).toFixed(0)} % of the sky above it is closed`); assert.ok(gone !== null && gone < 40, `to ${next}: gone after ${gone} s`);
        assert.equal(w.weather.tornado.active, false); assert.equal(w.sky.cloudVolume.funnel.uniforms.storm.value.w, 0, 'and nothing of its storm stays');
    }
    w.dispose();
});

test('when it comes, its storm has closed before it; and one placed by hand among fair clouds brings its own', async () => {
    const w = await numberSky(({weather}) => weather.setWeather('stormfront', 1));
    w.weather.transitionTo('tornado', 1, 45); assert.ok(watch(w, 80).least > 0.85);
    w.weather.setWeather('fair', 1); w.step(); w.weather.tornado.spawn({x:900, z:700, life:90}); const {least} = watch(w, 80); assert.ok(least > 0.85, `${(least * 100).toFixed(0)} %`); w.dispose();
});

test('chosen again while it leaves, the same one comes back, without a leap', async () => {
    const w = await numberSky(({weather, step}) => { weather.setWeather('tornado', 1); step(0.1, 500); }); const {radius} = w.weather.tornado.position;
    w.weather.transitionTo('fair', 1, 45); w.step(0.1, 150); const left = strength(w); assert.ok(left < 0.999, 'it has begun to leave');
    w.weather.transitionTo('tornado', 1, 45); let last = strength(w), most = 0; for (let i = 0; i < 250; i++) { w.step(0.1); most = Math.max(most, Math.abs(strength(w) - last)); last = strength(w); assert.ok(w.weather.tornado.active, `gone after ${i / 10} s`); }
    assert.ok(last > 0.99, `strength ${last.toFixed(2)}`); assert.ok(most < 0.06, `leaps by ${most.toFixed(2)}`); assert.ok(Math.abs(w.weather.tornado.position.radius / radius - 1) < 0.3); assert.ok(roof(w) > 0.85); w.dispose();
});

test('in a short change it hurries, and a cut takes it at once', async () => {
    const w = await numberSky(({weather, step}) => { weather.setWeather('tornado', 1); step(0.1, 500); }); w.weather.transitionTo('fair', 1, 8); assert.ok(watch(w, 14, 1).gone < 8);
    w.weather.setWeather('tornado', 1); w.step(0.1, 500); w.weather.setWeather('fair', 1); w.step(); assert.equal(strength(w), 0); w.dispose();
});
