import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorld} from './fixtures/real-shaders.mjs';
import {T, Vec, Num} from './fixtures/shader-numbers.mjs';

// View rays of the real sky, walked as plain numbers. A ray that runs out of steps ends as a flat patch with
// a hard rim; one that stands still in the shreds of a torn cloud does so wherever it stands.
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const picture = () => Object.assign(new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(90), 16, 16), {wrapS:T.RepeatWrapping, wrapT:T.RepeatWrapping, needsUpdate:true});
const STEPS = 160;

/** the sky of a weather, in numbers: the real systems say what every uniform holds. `eye`: where the viewer stands; `change`: `seconds` into a change `to` another weather that takes 45; `front`: a storm line comes, {distance, heading}; `at`: seconds that the wind has blown */
const skyOf = (weatherName, prepare = () => {}, {eye = [0, 1.7, 0], change = null, front = null, at = 40} = {}) => quietly(async () => {
    const w = await makeWorld('earth', {hours:14}), {sky:real, weather, camera} = w; camera.position.set(...eye); camera.updateMatrixWorld(true);
    weather.setWeather(weatherName, 1); prepare(weather); let now = 40; const pass = (steps, dt) => { for (let i = 0; i < steps; i++) { now += dt; real.update(now, camera); weather.update(now, camera); } }; pass(6, 1 / 30); pass(at - 40, 1);
    if (front) { weather.stormFront.clear(); weather.stormFront.start(camera, front); weather.stormFront.pace = 0; pass(120, 1 / 10); }
    if (change) { pass(60, 1 / 20); weather.transitionTo(change.to, 1, 45); pass(change.seconds * 20, 1 / 20); }
    const kept = globalThis.THREE; globalThis.THREE = T; await import(`../engine/sky_system.js?in-numbers=${weatherName}${change?.to ?? ''}${front?.distance ?? ''}`);        // (a copy of its own: it takes THREE as it finds it)
    try {
        const sky = await globalThis.makeSkySystem({scene:new T.Scene(), textures:{cirrus:picture(), stars:picture(), moon:picture()}, opts:{hours:14, skySamples:STEPS}});
        const copy = (to, from) => { for (const [k, u] of Object.entries(from)) { const v = u?.value; if (v === undefined || v?.isTexture || to[k]?.value === undefined) continue; to[k].value = v?.clone ? v.clone() : v; } };
        copy(sky.uniforms, real.uniforms); copy(sky.cloudVolume.funnel.uniforms, real.cloudVolume.funnel.uniforms); return sky;
    } finally { globalThis.THREE = kept; w.dispose(); }
});
/** what every ray of a small picture of the sky says, by default its steps; yaw and pitch in degrees. `part`: only these pixels, [x, y, height of the whole picture] */
const walk = (sky, yaw, pitch, fov = 56, across = 26, down = 15, part = null, say = ray => ray.taken.v, eye = [0, 1.7, 0]) => {
    const u = sky.uniforms, tan = Math.tan(fov * Math.PI / 360), a = yaw * Math.PI / 180, b = pitch * Math.PI / 180, out = [];
    for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
        const x = part ? (2 * (part[0] + i + 0.5) / part[2] - 16 / 9) * tan : (2 * (i + 0.5) / across - 1) * tan * 16 / 9, y = (1 - 2 * ((part?.[1] ?? 0) + j + 0.5) / (part?.[2] ?? down)) * tan, l = Math.hypot(x, y, 1), up = (y * Math.cos(b) + Math.sin(b)) / l, ahead = (Math.cos(b) - y * Math.sin(b)) / l; if (up < 0.01) continue;
        const dir = new Vec([Math.cos(a) * ahead - Math.sin(a) * x / l, up, Math.sin(a) * ahead + Math.cos(a) * x / l]), start = Math.max(0, (u.cloudStart.value - 700) / up), end = Math.min(u.fadeDist.value, 7000 / up);
        out.push(say(sky.cloudVolume.march({dir, org:new Vec(eye), t0:new Num(start), t1:new Num(end), pixel:new Num(2 * tan / (part?.[2] ?? 540)), steps:STEPS, mu:u.cloudLightDir.dot(dir)})));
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

test('rays side by side agree about a torn cloud: no lines run through it like the heights on a map', async () => {
    // (a stride that just leaves the cloud, or a light that is looked up a step later, would show as a line from ray to ray)
    // (the clouds stand where they stood when this piece of the sky was chosen, whatever the wind is like)
    const W = 44, H = 40, sky = await skyOf('fair'); sky.uniforms.cloudDisplacement.value.set(88.504, 0, 329.668); sky.uniforms.lumpShift.value.set(0, -54.833, 0);
    const rays = walk(sky, 57.3, 36, 50, W, H, [1640, 128, 1080], ray => { const cover = 1 - ray.transmittance.v; return [cover, ray.radiance.d[1] / Math.max(cover, 1e-3)]; });
    let sum = 0, n = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const at = y * W + x, light = k => rays[k][1]; if (rays[at][0] < 0.6) continue;
        sum += Math.abs(4 * light(at) - light(at - 1) - light(at + 1) - light(at - W) - light(at + W)) / light(at); n++;
    }
    assert.ok(n > 600, `${n} pixels of cloud`); assert.ok(sum / n < 0.012, `the light changes by ${(sum / n * 1000).toFixed(1)} thousandths where it should be smooth`);
});

test('while a tornado\'s storm breaks up, rays side by side agree about its rags, and none creeps past the funnel', async () => {
    const eye = [0, 1.8, 96], sky = await skyOf('tornado', weather => weather.tornado.spawn({x:380, z:-1010, radius:26, heading:3.6, age:80}), {eye, change:{to:'fair', seconds:10}});
    // (a gap in the storm behind the funnel: rays that have used up their steps beside it leap through the clouds in the gap)
    const W = 40, H = 26, seen = walk(sky, -81.3, 22.2, 60, W, H, [492, 275, 576], ray => [ray.transmittance.v, ray.taken.v], eye), clear = seen.map(v => v[0]), steps = seen.map(v => v[1]); assert.equal(seen.length, W * H);
    let grain = 0, n = 0; for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i; grain += Math.abs(clear[k] - (clear[k - 1] + clear[k + 1] + clear[k - W] + clear[k + W]) / 4); n++; } grain /= n;
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length; assert.ok(Math.min(...clear) < 0.1 && Math.max(...clear) > 0.9, 'cloud and open sky');
    assert.ok(grain < 0.025, `they differ by ${(grain * 100).toFixed(1)} % from the mean of their neighbours`); assert.ok(mean < 88, `${mean.toFixed(0)} steps on the mean`);
});

test('the rags of a tornado\'s storm pass into the fair clouds around it without a cut', async () => {
    const sky = await skyOf('tornado', weather => weather.tornado.spawn({x:380, z:-1010, radius:26, heading:3.6, age:80}), {change:{to:'fair', seconds:10}}), {dome, known} = sky.cloudVolume, base = sky.uniforms.cloudStart.value;
    let worst = 0, rags = 0; for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; let last = null; for (let r = 600; r < 9000; r += 6) { const torn = known(dome(new Vec([380 + Math.cos(a) * r, base + 260, -1010 + Math.sin(a) * r]))).torn.v; if (last !== null) worst = Math.max(worst, Math.abs(torn - last)); if (torn > 0.6) rags++; last = torn; } }
    assert.ok(rags > 2000, `${rags} places in rags`); assert.ok(worst < 0.25, `within six metres they change by ${worst.toFixed(2)}`);
});

test('the towers of a storm far off stand there round, in soft light, with no net of dark creases over them', async () => {
    const sky = await skyOf('fair', () => {}, {front:{distance:14000, heading:1}});
    // (its wall, in the shade of its anvil, at two in the afternoon)
    const W = 44, H = 22, seen = walk(sky, 57, 16, 60, W, H, [512 - 22, 288 - 11, 576], ray => [ray.transmittance.v, ray.radiance.d[0] * 0.2126 + ray.radiance.d[1] * 0.7152 + ray.radiance.d[2] * 0.0722]); assert.equal(seen.length, W * H);
    assert.ok(seen.every(([clear]) => clear < 0.05), 'cloud all over'); const light = seen.map(([clear, v]) => v / (1 - clear)); let net = 0, n = 0;
    for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i, around = (light[k - 1] + light[k + 1] + light[k - W] + light[k + W]) / 4; net += Math.abs(light[k] - around) / around; n++; }
    const sorted = [...light].sort((a, b) => a - b), at = p => sorted[Math.floor(p * (sorted.length - 1))];
    assert.ok(net / n < 0.0105, `each place differs by ${(100 * net / n).toFixed(2)} % from those around it`); assert.ok(at(.95) > at(.05) * 1.35, `and yet they have a lit and a dark side: ${(at(.95) / at(.05)).toFixed(2)} times as bright`);
});

test('a closed deck is walked in few strides by the rays that rise into it, and they lose nothing', async () => {
    const sky = await skyOf('darkstorm'), rays = walk(sky, 40, 36, 50, 20, 12, null, ray => [ray.taken.v, ray.transmittance.v]), mean = rays.reduce((a, [steps]) => a + steps, 0) / rays.length;
    assert.ok(rays.every(([, clear]) => clear < 0.02), 'no hole in it'); assert.ok(mean < 14.5, `${mean.toFixed(1)} steps on the mean`); assert.ok(Math.max(...rays.map(r => r[0])) < 36, `${Math.max(...rays.map(r => r[0]))} steps at most`);
});

/** what lines of sight all around miss of a sky, against a walk three times as careful with all the steps it wants: [from, to] degrees up; `around`: only that way, [from, to] in degrees; `wide`: the angle of a pixel; the difference in what is seen, 0..1, and the steps */
const missed = (sky, count, [low, high], {around = null, wide = 2 * Math.tan(Math.PI / 6) / 1080} = {}) => {
    const u = sky.uniforms, off = []; let steps = 0; for (let k = 0; k < count; k++) {
        const a = around ? (around[0] + (around[1] - around[0]) * ((k * 0.754878) % 1)) * Math.PI / 180 : k * 2.399963, up = Math.sin((low + (high - low) * ((k * 0.618034) % 1)) * Math.PI / 180), ahead = Math.sqrt(1 - up * up), dir = new Vec([Math.cos(a) * ahead, up, Math.sin(a) * ahead]);
        const see = (care, steps) => sky.cloudVolume.march({dir, org:new Vec([0, 1.7, 0]), t0:new Num(Math.max(0, (u.cloudStart.value - 700) / up)), t1:new Num(Math.min(u.fadeDist.value, 7000 / up)), pixel:new Num(wide), steps, mu:u.cloudLightDir.dot(dir), care});
        const usual = see(1, STEPS), careful = see(3, 2500), light = ray => ray.radiance.d[0] * 0.2126 + ray.radiance.d[1] * 0.7152 + ray.radiance.d[2] * 0.0722; steps += usual.taken.v / count; off.push(Math.max(Math.abs(usual.transmittance.v - careful.transmittance.v), Math.abs(light(usual) - light(careful)) / Math.max(light(careful), 0.15)));
    }
    off.sort((a, b) => a - b); return {mean:off.reduce((a, b) => a + b, 0) / count, bad:off.filter(v => v > 0.06).length / count, worst:off.at(-1), steps};
};

test('no ray strides over the fringes of far heaps, and none sees less of a closed deck', async () => {
    // (far heaps, small and close together, before the haze that lies over them; with strides of two pixels a fifth of the rays misses something)
    const say = r => `off by ${(r.mean * 100).toFixed(2)} % on the mean, ${(r.bad * 100).toFixed(1)} % of the rays by more than 6 %, worst ${(r.worst * 100).toFixed(0)} %, ${r.steps.toFixed(1)} steps`;
    const heaps = missed(await skyOf('fair'), 110, [1.6, 7]); assert.ok(heaps.mean < 0.036 && heaps.bad < 0.15, say(heaps));
    const deck = missed(await skyOf('darkstorm'), 60, [8, 50]); assert.ok(deck.mean < 0.002 && deck.worst < 0.02 && deck.steps < 15.5, say(deck));
});

test('from below a storm no ray leaps over a hanging fold of its deck into the hollow behind: no bright hole with torn edges', async () => {
    // (with nothing that looks ahead for it: the panorama of the Performance setting, a mirror, a host that shows the plain dome)
    const deck = missed(await skyOf('storm', () => {}, {at:2140}), 90, [27, 39], {around:[130, 144], wide:0.002}); assert.ok(deck.bad < 0.06 && deck.mean < 0.03, `${(deck.bad * 100).toFixed(0)} % of the rays are off by more than 6 %, ${(deck.mean * 100).toFixed(1)} % on the mean, worst ${(deck.worst * 100).toFixed(0)} %, ${deck.steps.toFixed(1)} steps`);
});

test('the ragged rims of a tornado\'s storm have no crumbs: no ray strides over the thin fringes that stand before the bright sky', async () => {
    // (as the sample scene draws them: 960 x 540 rays; over 62 degrees, a little wider than it opens its eye)
    const sky = await skyOf('tornado', () => {}, {at:60}), wide = 2 * Math.tan(31 * Math.PI / 180) / 540, rim = missed(sky, 40, [12, 20], {around:[0, 30], wide}), rest = missed(sky, 40, [12, 32], {around:[210, 330], wide}), say = r => `${(r.mean * 100).toFixed(2)} % on the mean, worst ${(r.worst * 100).toFixed(0)} %, ${r.steps.toFixed(1)} steps`;
    assert.ok(sky.cloudVolume.funnel.uniforms.storm.value.w > 0.9); assert.ok(rim.mean < 0.004 && rim.worst < 0.06, say(rim)); assert.ok(rest.mean < 0.004, say(rest)); assert.ok(rim.steps < 27 && rest.steps < 27, `${say(rim)}; ${say(rest)}`);
});

test('a picture of the sky knows how far off its ice is, so that a display which moves the picture does not let it drift like something near', async () => {
    const sky = await skyOf('clear', weather => weather.sky?.setClouds?.('cirrus')); sky.setClouds?.('cirrus'); const u = sky.uniforms, sheet = u.cloudStart.value + u.cloudHeight.value + 1000; let looked = 0;
    for (let k = 0; k < 60; k++) { const a = k * 2.399963, up = (15 + 60 * ((k * 0.618034) % 1)) * Math.PI / 180, dir = new Vec([Math.cos(a) * Math.cos(up), Math.sin(up), Math.sin(a) * Math.cos(up)]), far = new Num(0), c = sky.tslClouds(dir, new Vec([0, 1.7, 0]), {pixel:new Num(0.002), flash:new Num(0), captureDistance:far, withIce:new Num(1)}), cover = c.d[3];
        if (cover < 0.08) continue; looked++; const told = far.v * 1000 / cover, usual = sheet / Math.sin(up); assert.ok(Math.abs(told / usual - 1) < 0.25 || Math.abs(far.v / cover / usual - 1) < 0.25, `${(up * 180 / Math.PI).toFixed(0)} degrees up it is told ${told.toFixed(0)} m, the sheet is at ${usual.toFixed(0)}`); }
    assert.ok(looked > 6, `${looked} rays meet ice`);
});
