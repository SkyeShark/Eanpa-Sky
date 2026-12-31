import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {makeDustFront} from '../engine/dust_front.js';
import {FRONT_LAND, makeGroundMist} from '../engine/ground_mist.js';
import {THREE, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

// Where the wall of a sandstorm stands, worked out without a renderer, and how it looks, by its own shader on plain numbers.
const T = {...WebGPU, ...WebGPU.TSL}, way = new T.Vector3(-.8, 0, -.6);
const wall = (mist = makeGroundMist(T)) => makeDustFront(T, {sky:{uniforms:{}}, mist});
const viewer = (x, z) => ({position:new T.Vector3(x, 1.7, z)});

test('the wall looks like dust and not like stone: broad light and shade on its billows, no small dark specks', async () => {
    const log = console.log; console.log = () => {}; const w = await makeWorld('earth', {hours:10.5}).finally(() => { console.log = log; }), {sky, weather} = w, W = 96, H = 40, FOV = 20, camera = new THREE.PerspectiveCamera(FOV, W / H, .1, 60000); camera.position.set(0, 2, 96); camera.updateMatrixWorld(true);
    let t = 40; const step = () => { t += .05; sky.update(t, camera); weather.update(t, camera); }; weather.setWeather('fair', 1); step(); weather.transitionTo('sandstorm', 1, 45);
    const {mesh} = weather.dustFront, plane = sky.mist.uniforms.front.value, away = () => mesh.visible ? camera.position.x * plane.x + camera.position.z * plane.z - plane.y : Infinity; for (let i = 0; i < 3000 && away() > 900; i++) step(); assert.ok(away() < 901 && away() > 850, `${away()} m`);
    camera.rotation.set(13 * Math.PI / 180, Math.atan2(plane.x, plane.z), 0, 'YXZ'); camera.updateMatrixWorld(true); sky.uniforms.tanHalfFov.value = Math.tan(FOV * Math.PI / 360) * H / 490;
    const light = new Float32Array(W * H), whole = new Float32Array(W * H); new Cpu().mesh(mesh, camera, {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:THREE.FloatType}, {world:{lit:false, lights:[], scene:new THREE.Scene(), camera}, keep:(i, c) => { light[i] = c[0] * .2126 + c[1] * .7152 + c[2] * .0722; whole[i] = c[3]; return false; }});
    assert.ok(whole.every(a => a > .97), 'dust all over'); let specks = 0, n = 0; for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i, around = (light[k - 1] + light[k + 1] + light[k - W] + light[k + W]) / 4; specks += Math.abs(light[k] - around) / around; n++; }
    const sorted = [...light].sort((a, b) => a - b), at = p => sorted[Math.floor(p * (sorted.length - 1))]; w.dispose();
    assert.ok(specks / n < .027, `each place differs by ${(100 * specks / n).toFixed(1)} % from those around it`); assert.ok(at(.95) > at(.05) * 1.6, `lit ${(at(.95) / at(.05)).toFixed(2)} times as bright as shaded`);
});

test('the wall is a thing of the world: whoever walks along it does not take it with him', () => {
    const w = wall(), middle = () => w.uniforms.middle.value.toArray();
    w.place(viewer(40, -300), way, 2600, 0); w.mesh.visible = true;
    const there = middle(); assert.equal(there[0], -300 * way.x - 40 * way.z);
    w.place(viewer(900, 700), way, 1200, 0); assert.deepEqual(middle(), there);
    w.mesh.visible = false; w.place(viewer(900, 700), way, 2600, 0); assert.notDeepEqual(middle(), there, 'the next one comes toward the place where he stands then');
    w.dispose();
});

// (what stands in front of that lies in the mist's own dust: driven-dust.test.mjs)
test('the card stands behind the foot of the dust, holds its crest, and hides nothing within sixty metres', () => {
    const w = wall(), {height} = w.uniforms, eye = viewer(5, 9), ground = 12;
    for (const ahead of [5000, 2600, 900, 331, 200, 90, 30, 0, -19]) {
        w.place(eye, way, ahead, ground);
        const away = eye.position.clone().sub(w.mesh.position).dot(way), {y} = w.mesh.position, half = w.mesh.scale.y / 2;
        assert.ok(away > 60 - 1e-6 && away > ahead + 60 && away < ahead + 400, `${ahead} m: the card is ${away | 0} m away`);
        // seen from the ground the crest must not look over it, nor the lobes that hang out over the viewer
        assert.ok(y - half < ground && y + half > ground + away * height.value * 1.35 / Math.max(ahead - 215, away / 11));
    }
    w.dispose();
});

test('it learns the land over which it comes, broadly at once and finely by and by, and asks a slow host little', () => {
    const mist = makeGroundMist(T), w = wall(mist), eye = viewer(40, -300), high = (x, z) => 40 * Math.sin(x / 190) * Math.cos(z / 230) + z * .02; let asked = 0;
    const slow = (x, z) => { asked++; const until = performance.now() + .4; while (performance.now() < until); return high(x, z); };
    const f = mist.uniforms.landFrame.value, {across, along, wide, behind, long} = FRONT_LAND, off = () => { let sum = 0, n = 0;
        for (let j = 0; j < along; j += 5) for (let i = 0; i < across; i += 3) { const side = f.z + ((i + .5) / across - .5) * wide, p = f.w + behind - (j + .5) / along * long; sum += Math.abs(T.DataUtils.fromHalfFloat(mist.land.image.data[j * across + i]) - high(f.x * p - f.y * side, f.y * p + f.x * side)); n++; } return sum / n; };
    w.place(eye, way, 2600, high(40, -300)); w.mesh.visible = true; w.feel(slow, eye); assert.ok(asked <= 3, `${asked} rays in one frame`);
    const flat = off(); for (let i = 0; i < 420; i++) w.feel(slow, eye); assert.ok(off() < flat * .5, `${off().toFixed(1)} m off after seven seconds of a slow host, ${flat.toFixed(1)} at first`);
    for (let i = 0; i < 400; i++) w.feel(high, eye); assert.ok(off() < .1, `${off().toFixed(2)} m off in the end`); w.dispose();
});
