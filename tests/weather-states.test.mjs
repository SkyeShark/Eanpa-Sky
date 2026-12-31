import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';

// The whole sky and weather, built without a renderer: every state must apply,
// blend into every kind of neighbour and leave only finite numbers behind.
const THREE = globalThis.THREE = {...WebGPU, ...WebGPU.TSL};
globalThis.EANPA_NO_MRT = true;
await import('../engine/sky_system.js');
await import('../engine/weather_system.js');
const quiet = console.log; console.log = () => {};
const cirrus = new THREE.DataTexture(new Uint8Array(4), 1, 1);
async function world() {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1.6, .18, 60000);
    camera.position.set(0, 2, 0); camera.updateMatrixWorld(true);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshStandardNodeMaterial());
    scene.add(ground);
    const sky = await globalThis.makeSkySystem({scene, textures:{cirrus}, opts:{skySamples:32}});
    const weather = await globalThis.makeWeatherSystem({scene, sky, opts:{rainCount:200, splashCount:20, strikeHeightAt:()=>3}});
    weather.wrapScene({budget:Infinity});
    return {scene, camera, sky, weather, ground};
}
const values = uniforms => Object.entries(uniforms).flatMap(([name, node]) => {
    const v = node.value;
    if (typeof v === 'number') return [[name, v]];
    if (v?.toArray && !v.isTexture) return v.toArray().map((n, i) => [`${name}[${i}]`, n]);
    return [];
});
const check = (w, where) => {
    for (const [group, uniforms] of [['sky', w.sky.uniforms], ['weather', w.weather.uniforms], ['mist', w.weather.mist.uniforms]])
        for (const [name, n] of values(uniforms)) assert.ok(Number.isFinite(n), `${where}: ${group}.${name} is ${n}`);
};

test('every weather applies, and every change between two of them stays finite', async () => {
    const w = await world(), names = Object.keys(w.weather.WEATHER);
    assert.ok(names.length >= 13);
    let t = 0;
    for (const [i, name] of names.entries()) {
        w.sky.setTime((i * 5) % 24);
        w.weather.transitionTo(name, 1, 4);
        for (let k = 0; k < 24; k++) { t += .2; w.sky.update(t, w.camera); w.weather.update(t, w.camera); check(w, `to ${name}`); }
        assert.equal(w.weather.state.name, name);
        const settled = values(w.sky.uniforms).filter(([n]) => ['cellK','largeT','cloudHeight','foldK','edge','relief','cloudSunK'].includes(n));
        w.weather.setWeather(name, 1);
        const direct = values(w.sky.uniforms).filter(([n]) => ['cellK','largeT','cloudHeight','foldK','edge','relief','cloudSunK'].includes(n));
        settled.forEach(([n, v], j) => assert.ok(Math.abs(v - direct[j][1]) < 1e-9, `${name}: ${n} did not finish its change`));
    }
    w.weather.dispose(); w.sky.dispose();
});

test('mist follows the weather and leaves with it', async () => {
    const w = await world();
    w.weather.setWeather('fog', 1); w.sky.update(1, w.camera); w.weather.update(1, w.camera);
    assert.ok(Math.abs(w.weather.mist.visibility - w.weather.WEATHER.fog.visibility) < 1);
    w.weather.setWeather('clear', 1); w.weather.update(2, w.camera);
    assert.equal(w.weather.mist.visibility, Infinity);
    w.weather.setWeather('rain', .5); w.weather.update(3, w.camera);
    assert.ok(w.weather.mist.visibility > 3200, 'half the rain hides less');
    w.weather.dispose(); assert.equal(w.weather.mist.visibility, Infinity); w.sky.dispose();
});

test('a tornado forms under its weather, travels, and ropes out when the weather leaves', async () => {
    const w = await world(); let t = 0;
    const run = seconds => { for (let k = 0; k < seconds * 10; k++) { t += .1; w.sky.update(t, w.camera); w.weather.update(t, w.camera); } };
    w.weather.setWeather('tornado', 1); run(1);
    const first = {...w.weather.tornado.position}; assert.ok(first.strength < .1, 'it does not pop into being');
    run(40);
    const later = w.weather.tornado.position;
    assert.ok(later.strength > .9); const f = w.sky.cloudVolume.funnel.uniforms; assert.ok(f.wall.value > .9 && f.drop.value > 150, 'the cloud base hangs over it');
    assert.ok(w.sky.uniforms.cloudFloor.value < f.foot.value.y + f.height.value - 100, 'the sky draws the funnel from below the cloud base on');
    const moved = Math.hypot(later.x - first.x, later.z - first.z);
    assert.ok(moved > 150 && moved < 600, `it moved ${moved} m in 40 s`);
    assert.ok(Math.hypot(later.x, later.z) > 300, 'it does not run over the viewer');
    assert.equal(w.weather.tornado.active, true); assert.equal(w.scene.getObjectByName('weather_tornado').visible, true);
    w.weather.setWeather('clear', 1); run(30);
    assert.equal(w.weather.tornado.active, false); assert.equal(f.wall.value, 0); assert.equal(f.strength.value, 0);
    w.weather.dispose(); w.sky.dispose();
});

test('a storm rolls in from the horizon, brings its rain after its wind, and becomes the storm', async () => {
    const w = await world(), u = w.sky.uniforms, x = w.weather.uniforms; let t = 0;
    const run = seconds => { for (let k = 0; k < seconds * 10; k++) { t += .1; w.sky.update(t, w.camera); w.weather.update(t, w.camera); check(w, `${w.weather.stormFront.distance | 0} m before the line`); } };
    w.weather.setWeather('stormfront', 1); run(1);
    const front = w.weather.stormFront;
    assert.ok(front.active && front.distance > 15000 && u.front.value.w === 1); assert.ok(x.rainK.value === 0 && x.wetTarget.value === 0);
    let last = front.distance, gustAt = null, rainAt = null, seconds = 0;
    while (w.weather.state.name === 'stormfront' && seconds++ < 600) {
        run(1);
        if (w.weather.state.name !== 'stormfront') break;
        assert.ok(front.distance < last, 'it only comes closer'); assert.ok(last - front.distance < 420, 'and never leaps'); last = front.distance;
        if (gustAt === null && x.windVec.value.length() > 8) gustAt = front.distance;
        if (rainAt === null && x.rainK.value > .05) rainAt = front.distance;
    }
    assert.ok(seconds > 120 && seconds < 420, `it takes ${seconds} s`);
    assert.ok(gustAt > 300 && gustAt < 3000, `gust front at ${gustAt} m`); assert.ok(rainAt < 0 && rainAt > -1500, `rain at ${rainAt} m`);
    assert.equal(w.weather.state.name, 'storm'); run(60);
    assert.equal(front.active, false); assert.equal(u.front.value.w, 0); assert.equal(u.frontCalm.value, 0);
    assert.ok(Math.abs(x.rainK.value - w.weather.WEATHER.storm.rain) < 1e-6);
    // called off half way, it fades and leaves nothing behind
    w.weather.setWeather('stormfront', 1); run(20); w.weather.transitionTo('fair', 1, 10); run(50);
    assert.equal(front.active, false); assert.equal(u.front.value.w, 0); assert.equal(x.rainK.value, 0);
    w.weather.dispose(); w.sky.dispose();
});

test('a sandstorm arrives behind a moving front and stands evenly afterwards', async () => {
    const w = await world(), front = () => w.weather.mist.uniforms.front.value; let t = 0;
    w.weather.transitionTo('sandstorm', 1, 45);
    const ahead = [];
    for (let k = 0; k < 480; k++) {
        t += .1; w.sky.update(t, w.camera); w.weather.update(t, w.camera);
        if (front().w > 0) ahead.push(-front().y);
    }
    assert.ok(ahead[0] > 2000); assert.ok(ahead.every((v, i) => !i || v <= ahead[i-1] + 1e-6), 'the wall only comes closer');
    assert.ok(ahead.at(-1) < 0, 'it passes the viewer'); assert.equal(front().w, 0, 'then the dust stands everywhere');
    assert.ok(w.weather.mist.visibility < w.weather.WEATHER.sandstorm.visibility + 1); assert.equal(w.weather.dustFront.mesh.visible, false);
    w.weather.dispose(); w.sky.dispose();
});

test('snow gathers while it falls and melts later than it came', async () => {
    const w = await world(); let t = 0;
    const run = seconds => { for (let k = 0; k < seconds * 10; k++) { t += .1; w.sky.update(t, w.camera); w.weather.update(t, w.camera); } };
    w.weather.setWeather('snow', 1); run(60);
    const deep = w.weather.uniforms.snowCover.value; assert.ok(deep > .7);
    const lies = w.weather.snow.depth; assert.ok(lies > .02 && lies < .08, `${lies} m after a minute`);
    w.weather.setWeather('clear', 1); run(20); const left = w.weather.uniforms.snowCover.value;
    assert.ok(left > .4 && left <= deep && w.weather.snow.depth < lies);
    run(260); assert.ok(w.weather.uniforms.snowCover.value < .2 && w.weather.snow.depth === 0, 'and in the end it is gone'); w.weather.dispose(); w.sky.dispose();
});
test('dust devils rise only on hot dry days, wander, and fall apart', async () => {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(); camera.position.set(0, 2, 0); camera.updateMatrixWorld(true);
    const sky = await globalThis.makeSkySystem({scene, textures:{cirrus}, opts:{skySamples:32}});
    const weather = await globalThis.makeWeatherSystem({scene, sky, opts:{rainCount:20, splashCount:2, dustDevils:true}});
    let t = 0, seen = 0, apart = 0, was = false;
    const run = seconds => { for (let k = 0; k < seconds * 10; k++) { t += .1; sky.update(t, camera); weather.update(t, camera);
        const now = weather.dustDevils.active; if (now) seen++; if (was && !now) apart++; was = now; } };
    sky.setTime(12); weather.setWeather('clear', 1); run(120); assert.equal(seen, 0, 'nobody has asked for one'); weather.dustDevils.enabled = true; run(240);
    assert.ok(seen > 200 && apart >= 1, `${seen} steps with one, ${apart} fell apart`);
    weather.setWeather('rain', 1); run(9); seen = 0; run(150); assert.equal(seen, 0, 'none in the rain'); assert.equal(weather.dustDevils.missing, 'dry');
    for (const [name, hours, lacks] of [['clear', 6, 'sun'], ['sandstorm', 12, 'calm'], ['snow', 12, 'snow']]) { sky.setTime(hours); weather.setWeather(name, 1); weather.uniforms.wetness.value = 0; run(name === 'snow' ? 20 : 1); assert.equal(weather.dustDevils.missing, lacks, name); }
    weather.dispose(); sky.dispose();
});
// Changing the weather changes the wind, and some weathers bring theirs from a side of their
// own. The clouds may then turn, but never jump, and never run against the wind that drives them.
test('through every change of weather the clouds follow their wind without a jump', async () => {
    const w = await world(), {sky, weather, camera} = w, {cloudDisplacement:{value:place}, skyWind} = sky.uniforms;
    let t = 1;
    camera.rotation.y = 2.4; camera.updateMatrixWorld(true);
    for (const name of Object.keys(weather.WEATHER)) {
        const before = place.clone(); weather.transitionTo(name, 1, 45);
        assert.equal(before.distanceTo(place), 0, `${name}: nothing moves in the moment of the change`);
        const last = place.clone(), wind = skyWind.value.clone();
        for (let i = 0; i < 92; i++) {
            t += .5; sky.update(t, camera); weather.update(t, camera);
            const step = place.clone().sub(last), blew = wind.add(skyWind.value).multiplyScalar(.5);
            assert.ok(step.dot(blew) >= -1e-6, `${name}: against the wind after ${i / 2} s`);
            assert.ok(step.length() <= Math.max(blew.length(), skyWind.value.length()) * .5 + 1.5, `${name}: a jump of ${step.length().toFixed(1)} m after ${i / 2} s`);
            last.copy(place); wind.copy(skyWind.value);
        }
        assert.equal(weather.diagnostics.transition.active, false, `${name}: the change ends in time`);
    }
    weather.dispose(); sky.dispose();
});
test.after(() => { console.log = quiet; });

test('the camera closes for a bright day and opens for storms, low suns and nights', async () => {
    const w = await world(), at = (weather, tod) => { w.sky.setTime(tod); w.weather.setWeather(weather, 1); w.weather.update(1, w.camera); return w.sky.exposure; };
    assert.ok(Math.abs(at('fair', 12) - .7) < .02); assert.ok(at('overcast', 12) > .72 && at('overcast', 12) < .85); assert.ok(at('storm', 12) > 1.1 && at('snow', 12) > 1.1, 'rain and snow are not left in the dark');
    assert.equal(at('fair', 23), 1); assert.equal(at('storm', 23), 1); assert.ok(at('fair', 17.9) > .95, 'a sunset keeps its colours');
    for (const name of Object.keys(w.weather.WEATHER)) for (const tod of [0, 6, 9, 12, 18]) { const e = at(name, tod); assert.ok(e >= .69 && e <= 1.75, `${name} at ${tod}: ${e}`); }
    // a world with a dimmer star opens farther under a closed sky, and only there
    const [fair, dark] = [at('fair', 12), at('darkstorm', 12)]; w.sky.lensUnderGrey = 2; assert.ok(Math.abs(at('fair', 12) - fair) < .01); assert.ok(at('darkstorm', 12) > dark * 1.8); assert.equal(at('darkstorm', 0), 1);
    w.weather.dispose?.(); w.sky.dispose?.();
});

test('over snow in the sun the camera is closed farther, as a photographer does; not under cloud, at a low sun or at night', async () => {
    const w = await world(), at = (weather, tod, white) => { w.sky.setTime(tod); w.weather.setWeather(weather, 1); w.weather.uniforms.snowCover.value = white; w.weather.update(1, w.camera); w.weather.uniforms.snowCover.value = white; w.weather.update(1, w.camera); return w.sky.exposure; };
    const bare = at('fair', 12, 0), white = at('fair', 12, 1); assert.ok(white / bare > .58 && white / bare < .70, `${(Math.log2(white / bare)).toFixed(2)} stops`); const half = at('fair', 12, .5); assert.ok(half < bare && half > white, 'little by little');
    for (const name of ['overcast', 'snow', 'blizzard', 'storm', 'fog']) assert.ok(Math.abs(at(name, 12, 1) - at(name, 12, 0)) < .02, name);
    assert.ok(Math.abs(at('fair', 23, 1) - 1) < 1e-6); assert.ok(at('fair', 17.9, 1) > .9, 'a sunset over snow keeps its colours'); w.weather.dispose?.(); w.sky.dispose?.();
});

test('the stars wheel with the hour about a pole of their own, the way the moon goes', async () => {
    const {sky} = await world(), {starX, starY, starZ} = sky.uniforms, map = (d) => [d.dot(starX.value), d.dot(starY.value), d.dot(starZ.value)];
    const frame = () => [starX, starY, starZ].map((n) => n.value.clone());
    for (const hours of [0, 5.5, 13, 23.9]) {
        sky.setTime(hours); const [x, y, z] = frame();
        for (const [a, b, want] of [[x, x, 1], [y, y, 1], [z, z, 1], [x, y, 0], [y, z, 0], [x, z, 0]]) assert.ok(Math.abs(a.dot(b) - want) < 1e-6, 'three axes at right angles');
        assert.ok(x.clone().cross(y).dot(z) > .999, 'not a mirror image'); assert.ok(y.y > .5 && y.y < .9, 'the pole stands in the sky');
    }
    // a star that stands beside the moon goes the same way, fifteen degrees an hour, and is back after a day
    sky.setTime(23); const moon = sky.moonDir.clone(), at = map(moon); sky.setTime(24);
    const [x, y, z] = frame(), star = x.multiplyScalar(at[0]).addScaledVector(y, at[1]).addScaledVector(z, at[2]), went = sky.moonDir.clone().sub(moon);
    assert.ok(star.clone().sub(moon).normalize().dot(went.normalize()) > .95); assert.ok(Math.abs(star.angleTo(moon) - Math.PI / 12 * Math.sqrt(1 - at[1] ** 2)) < .01);
    sky.setTime(0); const midnight = frame(); sky.setTime(24); frame().forEach((v, i) => assert.ok(v.distanceTo(midnight[i]) < 1e-6));
    // a host that knows its place: Polaris over the north, right ascension 0 on the meridian at sidereal time 0
    sky.setStars({pole:{x:0, y:Math.SQRT1_2, z:-Math.SQRT1_2}, sidereal:0}); sky.setTime(3); assert.ok(starY.value.z < -.7 && starX.value.z > .7, 'the hour moves them no more'); assert.ok(starZ.value.x < -.99, 'west is on the right of one who looks south');
    sky.setStars(); assert.ok(starY.value.distanceTo(midnight[1]) < 1e-6);
});

test('after hours of wind a change of weather still moves the clouds at the speed of the wind', async () => {
    const w = await world(), {sky, weather, camera} = w, u = sky.uniforms, TILE = .00005; let t = 0;
    const run = (seconds, dt, each) => { for (let k = 0; k < seconds / dt; k++) { t += dt; sky.update(t, camera); weather.update(t, camera); each?.(); } };
    // where the pattern above the origin stands on the tile of the map, of the cumulus and of the lumps, and how many metres a tile has now
    const read = () => {
        const {x, z} = u.cloudDisplacement.value, m = TILE * u.wScale.value, c = u.cellScale.value, d = u.dScale.value;
        const map = [z * m + u.mapShift.value.x, x * m + u.mapShift.value.y];
        return {map: [map, 1 / m], cell: [map.map((v, i) => v * c + u.cellShift.value.getComponent(i)), 1 / m / c], lump: [[-x * d + u.lumpShift.value.x, -z * d + u.lumpShift.value.z], 1 / d]};
    };
    for (const [from, to] of [['fair', 'overcast'], ['fair', 'sunshower'], ['storm', 'fair']]) {
        weather.setWeather(from, 1); run(7200, 20);
        weather.transitionTo(to, 1, 45); let last = null, worst = {};
        run(45, .1, () => {
            const now = read(), wind = Math.hypot(u.skyWind.value.x, u.skyWind.value.z);
            if (last) for (const [name, [place, metres]] of Object.entries(now)) {
                // (the tile of the cumulus repeats after 1: its shift is wrapped)
                const step = place.map((v, i) => { const way = Math.abs(v - last[name][0][i]); return (name === 'cell' ? Math.min(way, Math.abs(1 - way)) : way) * metres; });
                worst[name] = Math.max(worst[name] ?? 0, Math.hypot(...step) / .1 - wind);
            }
            last = now;
        });
        // (farther from the origin the change of scale adds its own slow zoom)
        for (const [name, more] of Object.entries(worst)) assert.ok(more < 1, `${from} to ${to}: the ${name} pattern runs ${more.toFixed(0)} m/s faster than the wind`);
    }
    weather.dispose(); sky.dispose();
});
