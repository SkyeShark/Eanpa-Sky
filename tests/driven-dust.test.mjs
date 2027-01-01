import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {T as Numbers, Vec, Num, num, screen} from './fixtures/shader-numbers.mjs';
import {FRONT_LAND, makeGroundMist} from '../engine/ground_mist.js';
import {dustFloor} from '../engine/dust_front.js';

// The foot of a dust storm: what lies between the viewer and its wall. The real weather brings the wall, then the engine's
// own shader code says, on plain numbers, how much dust hides a place.
const THREE = globalThis.THREE = {...WebGPU, ...WebGPU.TSL}; globalThis.EANPA_NO_MRT = true;
const log = console.log; console.log = () => {}; await import('../engine/sky_system.js'); await import('../engine/weather_system.js');
const cirrus = new THREE.DataTexture(new Uint8Array(4), 1, 1);

async function storm({land = () => 0, frontAlong = null, hours = 14, toward = null} = {}) {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1.6, .18, 60000); camera.position.set(0, land(0, 0) + 1.7, 0); camera.updateMatrixWorld(true);
    const sky = await globalThis.makeSkySystem({scene, textures:{cirrus}, opts:{skySamples:32}}), weather = await globalThis.makeWeatherSystem({scene, sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:land, ...(frontAlong && {frontAlong})}});
    const real = weather.mist.uniforms; let t = 1; sky.setTime(hours);
    const step = (dt = .1) => { t += dt; sky.update(t, camera); weather.update(t, camera); }; weather.setWeather('fair', 1); step();
    if (toward) { const sun = sky.uniforms.cloudLightDir.value; camera.rotation.y = Math.atan2(-sun.x * toward, -sun.z * toward); camera.updateMatrixWorld(true); step(); }       // (1: he looks to the sun's side, -1: away from it)
 weather.transitionTo('sandstorm', 1, 45); step();
    const w = {weather, sky, camera, step, real, wall:() => weather.dustFront.mesh, ahead:() => real.front.value.w ? -real.front.value.y : 2600,
        /** goes on until the wall is so many metres away, and gives the mist of that moment in numbers */
        until(metres) {
            while (w.ahead() > metres) step(Math.min(.1, Math.max(.004, (w.ahead() - metres) / 900)));
            const mist = makeGroundMist(Numbers), u = mist.uniforms; for (const [name, node] of Object.entries(real)) if (node.value?.copy) u[name].value.copy(node.value); else u[name].value = node.value;
            mist.land.image.data.set(weather.mist.land.image.data); const {x, z} = real.front.value;
            /** a place, \`d\` metres out toward the storm, \`side\` metres beside that line and \`up\` metres above the land */
            const place = (d, side = 0, up = 0) => { const px = -x * d - z * side, pz = -z * d + x * side; return [px, land(px, pz) + up, pz]; };
            /** what the mist does before it: [red, green, blue, cover], for an eye so many metres above the viewer's ground */
            const veil = (at, eye = 1.7) => { const o = [0, land(0, 0) + eye, 0], d = at.map((v, i) => v - o[i]), l = Math.hypot(...d); return mist.veil(new Vec(o), new Vec(d.map(v => v / l)), new Num(l), new Num(land(at[0], at[2]))).d; };
            return {mist, place, veil, cover:(at, eye) => veil(at, eye)[3]};
        },
        end() { weather.dispose(); sky.dispose(); }};
    return w;
}
const mean = list => list.reduce((a, b) => a + b, 0) / list.length, sides = [-190, -120, -70, -20, 40, 90, 150, 210];

test('where the card of the wall cuts the land, the dust has closed over it: no line shows there', async () => {
    // (on a ring it can only come along the land)
    for (const frontAlong of [null, [0, 0, 1]]) { const w = await storm({frontAlong}); if (frontAlong) assert.equal(Math.abs(w.weather.dustFront.mesh.position.x), 0);
    for (const metres of frontAlong ? [500] : [1500, 500, 200, 70]) {
        const s = w.until(metres), {x, z} = w.real.front.value, card = -(w.wall().position.x * x + w.wall().position.z * z);
        for (const eye of [1.7, 24, 80]) { const least = Math.min(...sides.map(side => s.cover(s.place(card, side), eye))); assert.ok(least > .95, `${metres} m, seen from ${eye} m up: ${(100 - least * 100).toFixed(1)} % of the land is left there`); }
    }
    w.end(); }
});
test('dust runs ahead of the wall, thicker toward it, and leaves the land before that alone', async () => {
    const w = await storm(), s = w.until(900), at = ahead => mean(sides.map(side => s.cover(s.place(900 - ahead, side)))), steps = [760, 420, 300, 200, 120, 60].map(at);
    assert.ok(steps[0] < .02, `${steps[0]} at 760 m`); assert.ok(steps[2] > .15 && steps[2] < .85, `${steps[2]} at 300 m`); assert.ok(steps.every((v, i) => !i || v > steps[i - 1]), steps.map(v => v.toFixed(2)).join(' '));
    // ragged: not the same all along
    const line = sides.map(side => s.cover(s.place(900 - 300, side))); assert.ok(Math.max(...line) - Math.min(...line) > .15, line.map(v => v.toFixed(2)).join(' ')); w.end();
});
test('it takes in what stands in it: the foot before the top, the near before the far, and it lies on hills', async () => {
    const hill = (x, z) => 60 * Math.exp(-((x + Math.sin(.3) * -640) ** 2 + (z + Math.cos(.3) * 640) ** 2) / 260 ** 2);        // (640 m out, where the storm comes from)
    const w = await storm({land:hill}), s = w.until(800), {x, z} = w.real.front.value; assert.ok(hill(-x * 640, -z * 640) > 50, 'the hill stands before the wall');
    const post = up => mean(sides.map(side => s.cover(s.place(560, side, up)))); assert.ok(post(0) > post(15) + .1 && post(15) > post(40) + .1, [0, 15, 40].map(u => post(u).toFixed(2)).join(' '));
    const near = mean(sides.map(side => s.cover(s.place(420, side)))), far = mean(sides.map(side => s.cover(s.place(640, side)))); assert.ok(far > near + .3 && far > .8, `${near} ${far} (the crest of the hill)`); w.end();
});
test('dust climbs a gentle slope and flows round a cliff', () => {
    const {across, along, wide, long} = FRONT_LAND, at = f => Float32Array.from({length:across * along}, (_, k) => f((k % across - across / 2) * wide / across, (Math.floor(k / across) - along / 2) * long / along)), middle = along / 2 * across + across / 2;
    const gentle = at((x, z) => 5 + 50 * Math.exp(-(x * x + z * z) / 420 ** 2)); dustFloor(gentle).forEach((v, k) => assert.ok(Math.abs(v - gentle[k]) < .01, `${v} of ${gentle[k]} m`));
    const mesa = dustFloor(at((x, z) => Math.abs(x) < 160 && Math.abs(z) < 120 ? 90 : 0)); assert.ok(mesa[middle] > 15 && mesa[middle] < 45, `the middle of the plateau counts for ${mesa[middle].toFixed(0)} m of 90`);
    // (from one place to the next it may rise by a fifth)
    for (let j = 0; j < along; j++) for (let i = 1; i < across; i++) assert.ok(Math.abs(mesa[j * across + i] - mesa[j * across + i - 1]) <= .2 * wide / across + 1e-3);
});
test('a canyon takes nothing from the plain beside it, and where the land ends the nearest goes on', () => {
    const {across, along, wide, long} = FRONT_LAND, at = f => Float32Array.from({length:across * along}, (_, k) => f((k % across + .5) / across * wide - wide / 2, (Math.floor(k / across) + .5) / along * long)), rim = 1400;
    for (const turned of [false, true]) { const gap = (x, z) => turned ? Math.abs(x) < 90 : Math.abs(z - rim) < 70, floor = dustFloor(at((x, z) => gap(x, z) ? -80 : 0)); floor.forEach((v, k) => { const x = (k % across + .5) / across * wide - wide / 2, z = (Math.floor(k / across) + .5) / along * long; if (!gap(x, z)) assert.ok(Math.abs(v) < .01, `${v} m at ${x} ${z}`); else assert.ok(v > -30, `over the canyon it lies ${v} m deep`); }); }
    const island = dustFloor(at((x, z) => Math.hypot(x, z - rim) < 700 ? 300 : NaN)); assert.ok(island.every(v => Math.abs(v - 300) < .01), `${Math.min(...island)} .. ${Math.max(...island)}`);
    assert.ok(dustFloor(at(() => NaN)).every(v => v === 0), 'no land at all');
});

test('before the face of a mesa it stands as on the plain, and not in spikes that follow the folds of the rock', async () => {
    const way = [-Math.sin(.3), -Math.cos(.3)], mesa = (x, z) => { const out = x * way[0] + z * way[1], side = x * -way[1] + z * way[0]; return out > 560 && out < 860 && Math.abs(side) < 130 ? 62 : 0; };
    const w = await storm({land:mesa}), s = w.until(640), eye = [0, 1.7, 0], covers = [];
    for (let side = -110; side <= 110; side += 4) {
        const out = 560 + 5 * Math.sin(side / 6) + 3 * Math.sin(side / 2.4 + 1), at = [way[0] * out - way[1] * side, 24, way[1] * out + way[0] * side], d = at.map((v, i) => v - eye[i]), far = Math.hypot(...d);
        covers.push(1 - s.mist.driven(new Vec(eye), new Vec(d.map(v => v / far)), new Num(far)).d[0]);
    }
    let kink = 0; for (let i = 1; i < covers.length - 1; i++) kink = Math.max(kink, Math.abs(covers[i - 1] - 2 * covers[i] + covers[i + 1]));
    assert.ok(Math.max(...covers) > .2, covers.map(v => v.toFixed(2)).join(' ')); assert.ok(kink < .12, `from one fold to the next ${kink.toFixed(2)}: ${covers.map(v => v.toFixed(2)).join(' ')}`); w.end();
});
test('whoever stands on the land before it sees a soft haze: no upright folds in it, and no rim', async () => {
    let fold = 0, rim = 0; for (const metres of [560, 500, 440]) {
        const w = await storm(), s = w.until(metres), eye = [0, 1.7, 0], look = (side, up) => { const at = s.place(620, side, up), d = at.map((v, i) => v - eye[i]), far = Math.hypot(...d); return s.mist.driven(new Vec(eye), new Vec(d.map(v => v / far)), new Num(far)).d; }, cover = (side, up) => 1 - look(side, up)[0];
        // along rows at several heights, place by place: how its light goes up and down within a few metres
        for (const up of [8, 20, 35]) { const row = []; for (let side = -150; side <= 150; side += 3) row.push(look(side, up)[1]); for (let i = 2; i < row.length - 2; i++) fold = Math.max(fold, Math.abs(row[i] - (row[i - 2] + row[i + 2]) / 2)); }
        // and upward: over how many metres it ends
        for (const side of [-90, -20, 40, 110]) { const up = []; for (let y = 0; y <= 130; y += 5) up.push(cover(side, y)); const most = Math.max(...up); if (most > .3) for (let i = 1; i < up.length; i++) rim = Math.max(rim, (up[i - 1] - up[i]) / most); } w.end();
    }
    if (process.env.SHOW) console.info(`fold ${fold.toFixed(3)}, rim ${rim.toFixed(3)}`);
    assert.ok(fold < 0.006, `within six metres to each side ${fold.toFixed(3)}`); assert.ok(rim < 0.15, `${(100 * rim).toFixed(0)} % of it ends within five metres`);
});
test('the haze before the wall is brown like the wall, and blue as ever on the other side', async () => {
    const w = await storm(), s = w.until(1000), {x, z} = w.real.front.value, blue = new Vec([.30, .38, .50]);
    const tint = d => { screen.eye.d = [0, 1.7, 0]; screen.at.d = [-x * d, 12, -z * d]; const {c, a} = s.mist.fogNode({color:blue, density:new Num(.00105)}); return [...c.d, num(a)]; };
    const toward = tint(800), away = tint(-800); assert.ok(toward[0] > toward[2] * 1.3, `toward the storm ${toward.map(v => v.toFixed(2))}`); assert.ok(away[2] > away[0] * 1.2, `behind the viewer ${away.map(v => v.toFixed(2))}`); w.end();
});
test('from far off until it has passed, and when it is called off, nothing about the dust jumps', async () => {
    // (called off while it comes, and just after its head has passed)
    for (const off of [null, 700, -20, -250]) {
        const w = await storm(), u = w.real, felt = () => [u.driven.value.x * 200, u.head.value, u.dusk.value.x, w.weather.sunDim(), w.weather.hemiDim(), ...u.color.value.toArray().map(v => v * 2), ...u.glow.value.toArray()]; let last = null, dark = 1, called = false;
        for (let k = 0; k < 2800; k++) {
            w.step(1 / 50); if (off && !called && w.ahead() < off) { called = true; w.weather.transitionTo('fair', 1, 45); }
            const now = u.front.value.w ? felt() : null; if (last && now) now.forEach((v, i) => assert.ok(Math.abs(v - last[i]) < .03, `number ${i} goes from ${last[i].toFixed(3)} to ${v.toFixed(3)}, the wall at ${w.ahead() | 0} m`)); last = now;
        }
        assert.equal(u.front.value.w, 0); for (const left of [u.driven, u.dusk]) assert.equal(left.value.x, 0); assert.equal(u.head.value, 0); w.end();
    }
});
test('the head of the storm is its darkest part, and the land before it lies in the shade of a wall that hides the sun', async () => {
    const w = await storm(), light = [], u = w.real; let far = null;
    for (const metres of [1500, 300, 20, -200, -520]) { while (w.ahead() > metres) w.step(.05); const c = u.color.value; light.push(c.x + c.y + c.z); far ??= w.weather.sunDim(); }
    assert.ok(light[2] < light[0] * .85 && light[2] < light[4] * .7, light.map(v => v.toFixed(2)).join(' ')); w.end();
    // the sun low behind the wall, or in front of it
    const dims = []; for (const toward of [1, -1]) { const s = await storm({hours:16.6, toward}); while (s.ahead() > 600) s.step(.1); dims.push(s.weather.sunDim()); s.end(); }
    assert.ok(dims[0] < dims[1] * .5, `behind the wall ${dims[0].toFixed(2)}, before it ${dims[1].toFixed(2)}`);
});
