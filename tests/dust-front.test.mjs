import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {makeDustFront} from '../engine/dust_front.js';
import {makeGroundMist} from '../engine/ground_mist.js';

// Where the wall of a sandstorm stands, worked out without a renderer.
const T = {...WebGPU, ...WebGPU.TSL}, way = new T.Vector3(-.8, 0, -.6);
const wall = () => makeDustFront(T, {sky:{uniforms:{}}, mist:makeGroundMist(T)});
const viewer = (x, z) => ({position:new T.Vector3(x, 1.7, z)});

test('the wall is a thing of the world: whoever walks along it does not take it with him', () => {
    const w = wall(), middle = () => w.uniforms.middle.value.toArray();
    w.place(viewer(40, -300), way, 2600, 0); w.mesh.visible = true;
    const there = middle(); assert.equal(there[0], -300 * way.x - 40 * way.z);
    w.place(viewer(900, 700), way, 1200, 0); assert.deepEqual(middle(), there);
    w.mesh.visible = false; w.place(viewer(900, 700), way, 2600, 0); assert.notDeepEqual(middle(), there, 'the next one comes toward the place where he stands then');
    w.dispose();
});

test('the card stands before the dust, holds its crest, and hides nothing within sixty metres', () => {
    const w = wall(), {height} = w.uniforms, eye = viewer(5, 9), ground = 12;
    for (const ahead of [5000, 2600, 900, 331, 200, 90, 30, 0, -19]) {
        w.place(eye, way, ahead, ground);
        const away = eye.position.clone().sub(w.mesh.position).dot(way), {y} = w.mesh.position, half = w.mesh.scale.y / 2;
        assert.ok(away > 60 - 1e-6 && away < Math.max(ahead, 60) + 1e-6, `${ahead} m: the card is ${away | 0} m away`);
        // seen from the ground the crest, which stands behind the card, must not look over it
        assert.ok(y - half < ground && y + half > ground + height.value * 1.4);
    }
    w.dispose();
});
