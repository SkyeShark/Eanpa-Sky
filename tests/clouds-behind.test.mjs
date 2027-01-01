// Clouds that land and houses cover are not worked out (src/cloudspatial.js, `behind` in render()). Where anything of the sky shows, be it
// through a hole one pixel wide, the picture must be what it is without that: the engine's own shaders are run on numbers, both ways.
import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {Vec, T as N, num} from './fixtures/shader-numbers.mjs';
import {makeSpatialCloudPass, showsSky} from '../src/cloudspatial.js';

/** Draws what the cloud pass asks for: its quads, and the dome that stands in a scene of its own. (It knows no insides: a dome is drawn from both sides.) */
class Painter extends Cpu {
    mesh(mesh, ...rest) { const {side} = mesh.material; mesh.material.side = T.DoubleSide; try { return super.mesh(mesh, ...rest); } finally { mesh.material.side = side; } }
    render(what, camera) {
        if (!what.isScene) { super.render(what, camera); return; }
        const {target} = this, into = this.picture(target.texture, target); into.d.fill(0); this.camera = camera; this.drawn.push(target.texture.name);
        what.updateMatrixWorld(true); what.traverseVisible(o => { if (o.isMesh) this.mesh(o, camera, into, {}); });
    }
}

test('a block shows the sky as soon as one of its pixels does', () => {
    const shows = (holes, from, to) => showsSky(N, (x, y) => N.float(holes.some(([a, b]) => num(x) === a && num(y) === b) ? 0 : 7), new Vec(from), new Vec(to)).v;
    assert.equal(shows([], [16, 32], [32, 48]), 0);
    for (const hole of [[16, 32], [31, 47], [16, 47], [31, 32], [20, 40]]) assert.equal(shows([hole], [16, 32], [32, 48]), 1, `a hole at ${hole}`);
    for (const hole of [[15, 32], [32, 40], [20, 31], [20, 48]]) assert.equal(shows([hole], [16, 32], [32, 48]), 0, `a hole at ${hole}, in the block beside it`);
});

test('what stands in front of clouds takes none of those that are seen', async () => {
    const was = [globalThis.innerWidth, globalThis.innerHeight], w = await makeWorld('earth');
    try {
        w.camera.rotation.set(0.35, 0.4, 0); w.camera.updateMatrixWorld(true); w.weather.setWeather('storm', 1);
        for (let i = 0; i < 3; i++) { w.sky.update(1 + i * 0.1, w.camera); w.weather.update(1 + i * 0.1, w.camera); }
        // (the second window is no multiple of a block, and its screen has more pixels than it says)
        for (const [width, height, ratio] of [[192, 108, 1], [150, 93, 1.25]]) {
            globalThis.innerWidth = width; globalThis.innerHeight = height; w.camera.aspect = width / height; w.camera.updateProjectionMatrix(); w.sky.update(1, w.camera);
            const [wide, tall] = [width, height].map(n => Math.floor(n * ratio)), cpu = new Painter({width:wide, height:tall}), pass = makeSpatialCloudPass(T, cpu, w.camera, {div:2});
            assert.equal(pass.attach(w.scene, w.sky), true);
            // a house over most of the picture, with a hole of one pixel, a slit, and a pane of glass in it
            const holes = [[20, 21]], right = Math.floor(wide * 0.8), stands = new Float32Array(wide * tall * 4), at = (x, y) => stands[(y * wide + x) * 4 + 3];
            for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
                const house = x < right && y > 6, glass = x > 3 && x < 9 && y > tall - 14 && y < tall - 9, slit = x === right - 20 && y > 30;
                stands[(y * wide + x) * 4 + 3] = !house || slit || holes.some(([a, b]) => a === x && b === y) ? 1 : glass ? -4 : 3;          // (1: what a renderer empties it with, tests/depth-first.test.mjs)
            }
            const behind = Object.assign(new T.DataTexture(stands, wide, tall, T.RGBAFormat, T.FloatType), {name:'what stands there', needsUpdate:true});
            const shown = async cover => {
                cpu.drawn.length = 0; await pass.render(cover); const into = {d:new Float32Array(wide * tall * 4), w:wide, h:tall, c:4, type:T.FloatType};
                pass.proxy.updateMatrixWorld(); cpu.mesh(pass.proxy, w.camera, into, {keep:(i, out) => { for (let k = 0; k < 4; k++) into.d[i * 4 + k] = out[k]; return false; }}); return into.d;
            };
            const all = await shown(null); assert.ok(!cpu.drawn.some(name => /show some of the sky/.test(name)), 'without it nothing is asked');
            const some = await shown(behind); assert.ok(cpu.drawn.some(name => /show some of the sky/.test(name)));
            let seen = 0, clouds = 0, covered = 0, spared = 0;
            for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
                const i = (y * wide + x) * 4;
                if (at(x, y) > 1) { covered++; if (all[i + 3] - some[i + 3] > 0.05) spared++; continue; }
                seen++; if (all[i + 3] > 0.05) clouds++;
                for (let k = 0; k < 4; k++) assert.equal(some[i + k], all[i + k], `${width} x ${height}: pixel ${x} ${y}, number ${k}`);
            }
            assert.ok(clouds > seen * 0.2, `there are clouds to be seen: ${clouds} of ${seen} pixels`);
            assert.ok(spared > covered * 0.12, `and clouds that are not worked out: ${spared} of ${covered} covered pixels`);
            const again = await shown(null); assert.deepEqual(again, all, 'the next picture without it has all of them again');
            pass.dispose();
        }
    } finally { [globalThis.innerWidth, globalThis.innerHeight] = was; w.dispose(); }
});
