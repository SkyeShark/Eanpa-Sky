import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

// Falling snow, drawn by its own shader: every flake asked at places of its quad, as the graphics card asks it.
const flakes = async (many = 500) => {
    const w = await makeWorld('earth'), {weather, scene, camera} = w, log = console.log; console.log = () => {}; weather.setWeather('snow', 1); weather.uniforms.snowCover.value = 1; camera.fov = 52; camera.aspect = 16 / 9; camera.position.set(0, 1.8, 0); camera.lookAt(0, 2.4, -5); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    for (let i = 0; i < 3; i++) weather.update(200 + i / 60, camera); console.log = log; weather.uniforms.pixelWorldScale.value = 2 * Math.tan(26 * Math.PI / 180) / 1080;
    let rain = null; scene.traverse(o => { if (o.isMesh && o.count > 0 && !o.isInstancedMesh && o.geometry.type === 'PlaneGeometry' && o.material?.isMeshBasicNodeMaterial) rain ??= o; }); assert.ok(rain, 'the mesh that falls');
    Object.assign(rain.geometry, {isInstancedBufferGeometry:true, instanceCount:many}); const cpu = Object.assign(new Cpu(), {scene, camera}), c = cpu.corners(rain, camera), f = c.program.fragment, W = c.width, plain = f.inputs.filter(i => !i.builtin), place = c.at.builtinClipSpace[0];
    // (all that a flake hands on is one number for its four corners, but for the place on its quad)
    const own = plain.map(i => ({at:c.at[i.name][0], n:i.n})), on = own.findIndex(({at, n}) => n === 2 && [0, 1].some(k => Math.abs(c.all[at + k] - c.all[3 * W + at + k]) > 0.5)); assert.ok(on >= 0, 'the place on the quad');
    return Array.from({length:c.many}, (_, i) => { const o = i * c.n * W, px = k => [c.all[o + k * W + place] / c.all[o + k * W + place + 3] * 960, c.all[o + k * W + place + 1] / c.all[o + k * W + place + 3] * 540], [a, b, d] = [px(0), px(1), px(2)];
        return {ahead:c.all[o + place + 3], wide:Math.hypot(a[0] - b[0], a[1] - b[1]), long:Math.hypot(a[0] - d[0], a[1] - d[1]), covers(u, v) { const args = []; own.forEach(({at, n}, k) => { for (let j = 0; j < n; j++) args.push(k === on ? [u, v][j] : c.all[o + at + j]); }); f.main(...args); return f.out[3]; }}; }).filter(q => q.ahead > 0.3);
};
const STEPS = Array.from({length:41}, (_, i) => i / 40);

test('a flake is a loose clump that ends inside its quad, soft all round: no square, no shard cut off along a line', async () => {
    const near = (await flakes()).filter(q => q.wide > 6 && Math.max(...STEPS.map(s => q.covers(s, 0.5))) > 0.15); assert.ok(near.length > 20, `${near.length} flakes that one can make out`);
    let round = 0, uneven = 0;
    for (const q of near) {
        const most = Math.max(...STEPS.flatMap(u => STEPS.map(v => q.covers(u, v)))), border = Math.max(...STEPS.flatMap(s => [q.covers(s, 0.001), q.covers(s, 0.999), q.covers(0.001, s), q.covers(0.999, s)]));
        assert.ok(border < most * 0.02, `it is cut off: ${(border / most * 100).toFixed(0)} % of its middle still stands at the border of the quad`); assert.ok(most <= 0.96);
        // how far out it reaches half as strong as in the middle, looked at in sixteen directions
        const outs = Array.from({length:16}, (_, k) => { const a = k * Math.PI / 8; let r = 0; while (r < 0.5 && q.covers(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r) > most / 2) r += 0.01; return r; }), mean = outs.reduce((s, r) => s + r, 0) / 16;
        round += mean; uneven += Math.max(...outs) / Math.max(Math.min(...outs), 0.02);
        // soft: from nine tenths to one tenth of its strength it takes a good part of its width, in every direction
        for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; let first = null, last = null; for (let r = 0; r < 0.72; r += 0.005) { const u = 0.5 + Math.cos(a) * r, v = 0.5 + Math.sin(a) * r, s = u < 0 || u > 1 || v < 0 || v > 1 ? 0 : q.covers(u, v); if (s > most * 0.6) first = r; if (s > most * 0.1) last = r; } assert.ok(last - (first ?? 0) > 0.04, `a hard edge: ${(last - (first ?? 0)).toFixed(3)} of its width`); }
    }
    assert.ok(round / near.length > 0.16, `${(round / near.length).toFixed(2)} of the quad is snow`); assert.ok(uneven / near.length > 1.15, `every flake is a perfect disc (${(uneven / near.length).toFixed(2)})`);
});
