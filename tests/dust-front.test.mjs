import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {makeDustFront} from '../engine/dust_front.js';
import {makeGroundMist} from '../engine/ground_mist.js';
import * as numbers from './fixtures/shader-numbers.mjs';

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

// The low dust that runs ahead of the wall, on plain numbers. The viewer stands in the middle and the wall comes toward him;
// turn: 0 toward it .. 180 away from it, up: above the horizon, both in degrees.
const {Vec, Num, screen} = numbers, mist = makeGroundMist(numbers.T), {front, lead, foot, rise, thickness, shade, shadeLight} = mist.uniforms, [thick, length, height, torn] = lead.value.toArray(), EYE = 1.7, SKY = 2e4;
thickness.value = 3.912 / 190;
const way3 = (turn, up) => { const a = turn * Math.PI / 180, b = up * Math.PI / 180; return [-Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)]; };
const dust = (ahead, turn, up, distance) => { front.value.set(1, -ahead, 0, 1); return mist.lead(new Vec([0, EYE, 0]), new Vec(way3(turn, up)), new Num(distance)).v; };
const hides = depth => 1 - Math.exp(-depth), range = (from, to, step) => Array.from({length:Math.round((to - from) / step) + 1}, (_, i) => from + i * step);

test('the low dust before the wall is as much as small steps along the ray find, whichever way one looks', () => {
    lead.value.w = 0;                                                   // (an even edge, or the steps would have to know its tongues)
    for (const ahead of [900, 300, 60, 0, -80]) for (const turn of [0, 60, 90, 120, 180]) for (const up of [0, 5, 70]) for (const distance of [30, 2000]) {
        const [x, y] = way3(turn, up), n = 4000; let sum = 0;
        for (let i = 0; i < n; i++) { const s = (i + .5) / n * distance, before = ahead + x * s - 60; sum += Math.exp(-Math.max(before, -2 * before) / length - (EYE + y * s) / height); }
        const steps = hides(sum * distance / n * thickness.value * thick), known = hides(dust(ahead, turn, up, distance));
        assert.ok(Math.abs(known - steps) < .002, `wall ${ahead} m, ${turn} deg, ${up} deg up, ${distance} m: ${known} and ${steps}`);
    }
    lead.value.w = torn;
});

test('nothing jumps in it: while one turns round, while the wall comes and passes, and from far land to the sky', () => {
    const gently = (what, list, most) => list.reduce((last, now) => { assert.ok(Math.abs(now - last) < most, `${what}: ${last} to ${now}`); return now; });
    for (const up of [0, 3, 40]) for (const distance of [100, SKY]) {
        for (const ahead of [500, 120, 20, -30]) gently(`turning, wall ${ahead} m, ${up} deg up, ${distance} m`, range(0, 360, .1).map(turn => hides(dust(ahead, turn, up, distance))), .01);
        for (const turn of [0, 45, 90, 180]) gently(`coming, ${turn} deg, ${up} deg up, ${distance} m`, range(2400, -200, -1).map(ahead => hides(dust(ahead, turn, up, distance))), .01);
    }
    for (const ahead of [900, 500, 120, 20]) for (const turn of range(0, 180, 10)) gently(`land to sky, wall ${ahead} m, ${turn} deg`, [hides(dust(ahead, turn, 0, 6000)), hides(dust(ahead, turn, .01, SKY))], .02);
});

test('looking up one sees less and less of it: its tongues leave no level stripes in the sky', () => {
    for (const ahead of [1500, 900, 500, 250, 120]) for (const turn of [0, 45, 80, 90, 100, 135, 180]) range(0, 90, .25).map(up => hides(dust(ahead, turn, up, SKY)))
        .reduce((least, now, i) => { assert.ok(now < least + .005, `wall ${ahead} m, ${turn} deg, ${i / 4} deg up: ${now} above ${least}`); return Math.min(least, now); });
});

test('land, a tornado or dust devil on it and the sky behind them lie in the same dust, also while a storm that leaves still shades the air', () => {
    const land = (turn, distance) => {
        screen.eye.d = [0, EYE, 0]; screen.at.d = way3(turn, 0).map((x, i) => x * distance + screen.eye.d[i]);
        const {c, a} = mist.fogNode(); return [...c.mul(a).d, a.v];
    };
    front.value.set(1, -500, 0, 1); shade.value = 400; shadeLight.value = .4;
    for (const turn of [90, 120, 150, 180]) {
        const eye = new Vec([0, EYE, 0]), sky = mist.overSky(eye, new Vec(way3(turn, .01))).d, column = mist.veil(eye, new Vec(way3(turn, 0)), new Num(6000)).d;
        assert.ok(sky[3] > .5, `${turn} deg: there is dust`);
        [land(turn, 6000), column].forEach((what, n) => what.forEach((x, i) => assert.ok(Math.abs(x - sky[i]) < .01, `${turn} deg, ${n ? 'column' : 'land'}: ${what} before ${sky}`)));
    }
    shade.value = 0; shadeLight.value = 1;
});

test('the wall draws it before itself: its foot has the colour of the dust, its crest its own', () => {
    // one pixel for every wall that is made, `strength` being the first of its uniforms
    const {uniform} = numbers, colour = (...rgb) => uniform(new T.Vector3(...rgb)), sky = {uniforms:{celestialVisibility:uniform(1), solarSkyVisibility:uniform(1), hazeDist:uniform(38000), tanHalfFov:uniform(.6),
        cloudLightDir:colour(.5, .7, .5), cloudLightColor:colour(20, 19, 17), horizon:colour(.55, .62, .7), zenith:colour(.2, .35, .6)}};
    const off = (ahead, up) => {
        let n = 0; screen.eye.d = [0, EYE, 0]; screen.at.d = way3(0, up).map((x, i) => x * 1000 + screen.eye.d[i]); front.value.set(1, -ahead, 0, 1);
        const w = makeDustFront({...numbers.T, uniform:value => uniform(n++ ? value : 1)}, {sky, mist}), red = w.material.colorNode.d[0]; w.dispose(); return Math.abs(red / mist.light(new Vec(way3(0, up))).d[0] - 1);
    };
    for (const ahead of [900, 500, 250]) assert.ok(off(ahead, .5) < .02, `${ahead} m: ${off(ahead, .5)}`);
    assert.ok(off(500, 30) > .05); lead.value.x = 0; assert.ok(off(500, .5) > .3, 'and without it the foot is as dark as before'); lead.value.x = thick;
});

test('it hides the foot of the wall until the mist takes over, lies on the land, and is gone without a wall', () => {
    for (const ahead of [2300, 900, 500, 250, 120, 60]) assert.ok(hides(dust(ahead, 0, 0, ahead)) > .7, `${ahead} m`);
    const low = dust(500, 0, 2, 500); foot.value = 800; assert.ok(Math.abs(mist.lead(new Vec([0, 800 + EYE, 0]), new Vec(way3(0, 2)), new Num(500)).v - low) < 1e-9); foot.value = 0;
    rise.value = 0; assert.equal(dust(500, 0, 0, 500), 0, 'nor is it there yet when the wall appears'); rise.value = 1;
    front.value.w = 0; assert.equal(mist.lead(new Vec([0, EYE, 0]), new Vec(way3(0, 0)), new Num(500)).v, 0);
});
