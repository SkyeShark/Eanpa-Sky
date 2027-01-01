// Clouds that land and houses cover are not worked out (src/cloudspatial.js, `behind` in render()). Where anything of the sky shows, be it
// through a hole one pixel wide, the picture must be what it is without that: the engine's own shaders are run on numbers, both ways.
import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {makeSpatialCloudPass} from '../src/cloudspatial.js';
import {makeNearestBlocks} from '../src/nearest_blocks.js';

/** Draws what the cloud pass asks for: its quads, and the dome that stands in a scene of its own. (It knows no insides: a dome is drawn from both sides.) */
class Painter extends Cpu {
    mesh(mesh, ...rest) { const {side} = mesh.material; mesh.material.side = T.DoubleSide; try { return super.mesh(mesh, ...rest); } finally { mesh.material.side = side; } }
    render(what, camera) {
        if (!what.isScene) { super.render(what, camera); return; }
        const {target} = this, into = this.picture(target.texture, target); into.d.fill(0); this.camera = camera; this.drawn.push(target.texture.name);
        what.updateMatrixWorld(true); what.traverseVisible(o => { if (o.isMesh) this.mesh(o, camera, into, {}); });
    }
}

/** what the engine's pass says of a picture in which stands(x, y) tells where something is drawn: a picture with one texel for a block */
const blocksOf = (cpu, wide, tall, stands) => {
    const depth = new Float32Array(wide * tall); for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) depth[y * wide + x] = stands(x, y) ? 0.9 : 1;
    const map = Object.assign(new T.DataTexture(depth, wide, tall, T.RedFormat, T.FloatType), {needsUpdate:true}), blocks = makeNearestBlocks(T, cpu, {depthNode:T.texture(map), distanceOf:d => d.mul(10), into:new T.RenderTarget(wide >> 3, tall >> 3, {type:T.HalfFloatType, depthBuffer:false})});
    blocks.resize(wide, tall); blocks.render(); cpu.setRenderTarget(null); return blocks.skyIn;
};

test('a block shows the sky as soon as one of its pixels does', () => {
    const cpu = new Painter({width:96, height:64}), shows = (...holes) => { const p = cpu.picture(blocksOf(cpu, 96, 64, (x, y) => !holes.some(([a, b]) => a === x && b === y))), list = []; for (let i = 0; i < p.w * p.h; i++) if (p.d[i * 2 + 1] > 0) list.push(`${i % p.w} ${Math.floor(i / p.w)}`); return list; };
    assert.deepEqual(shows(), []); assert.deepEqual(shows([20, 20]), ['2 2'], 'one pixel in the middle of a block');
    assert.deepEqual(shows([16, 20]), ['1 2', '2 2'], 'and at its edge the one beside it as well'); assert.deepEqual(shows([0, 0]), ['0 0']); assert.deepEqual(shows([95, 63]), ['11 7']);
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
            // a house over most of the picture, with a hole of one pixel and a slit in it
            const right = Math.floor(wide * 0.8), stands = (x, y) => x < right && y > 6 && !(x === right - 20 && y > 30) && !(x === 20 && y === 21), behind = blocksOf(cpu, wide, tall, stands);
            const shown = async cover => {
                cpu.drawn.length = 0; await pass.render(cover); const into = {d:new Float32Array(wide * tall * 4), w:wide, h:tall, c:4, type:T.FloatType};
                pass.proxy.updateMatrixWorld(); cpu.mesh(pass.proxy, w.camera, into, {keep:(i, out) => { for (let k = 0; k < 4; k++) into.d[i * 4 + k] = out[k]; return false; }}); return into.d;
            };
            const all = await shown(null); assert.ok(all.length > 0);
            const some = await shown(behind);
            let seen = 0, clouds = 0, covered = 0, spared = 0;
            for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
                const i = (y * wide + x) * 4;
                if (stands(x, y)) { covered++; if (all[i + 3] - some[i + 3] > 0.05) spared++; continue; }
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
