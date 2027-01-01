// The dust that a storm drives ahead of its wall passes over the viewer in surges. Seen from within it has to be even all around: its edge was looked up
// where a ray comes to it, far to the side that is another lobe every few degrees, and the haze stood before the sky in upright stripes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

const W = 360, world = await makeWorld('earth'), {mist} = world.sky, u = mist.uniforms, camera = new T.PerspectiveCamera(60, 1, .1, 1e4); camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true);
/** how much dust lies before the sky, all around (the wall comes from the middle), with the wall `ahead` metres away */
const around = (up, {far = 7000} = {}) => {
    const e = up * Math.PI / 180, phi = T.screenCoordinate.x.div(W).sub(.5).mul(2 * Math.PI), dir = T.vec3(T.cos(phi).mul(-Math.cos(e)), Math.sin(e), T.sin(phi).mul(Math.cos(e))), material = new T.MeshBasicNodeMaterial({depthTest:false, depthWrite:false});
    material.vertexNode = T.vec4(T.positionLocal.xy, 0, 1); material.fragmentNode = T.Fn(() => T.vec4(mist.driven(T.vec3(0, 1.8, 0), dir.normalize(), T.float(far)).x.oneMinus(), 0, 0, 1))(); const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material);
    return ahead => { u.front.value.set(1, -ahead, 0, 1); u.driven.value.set(3.912 / 190 * .42, 560, 14, 60); u.surge.value = (3000 - ahead) / 112; u.head.value = 1.2; const d = new Float32Array(W * 4); new Cpu().mesh(quad, camera, {d, w:W, h:1, c:4, type:T.FloatType}, {world:{lit:false, lights:[], scene:new T.Scene(), camera}}); return Array.from({length:W}, (_, i) => d[i * 4]); };
};
u.landHere.value = 0; mist.land.image.data.fill(0); u.landFrame.value.set(1, 0, 0, 0); u.line.value.set(0, 0);

test('no stripe stands in the haze while the dust before the wall passes over', () => {
    for (const up of [12, 30]) {
        const look = around(up); let most = 0, kink = 0, dust = 0, n = 0;
        for (let ahead = 600; ahead >= 20; ahead -= 20, n++) { const a = look(ahead); let ragged = 0; for (let i = 1; i < W - 1; i++) { const bend = Math.abs(a[i - 1] - 2 * a[i] + a[i + 1]); ragged += bend; kink = Math.max(kink, bend); } most = Math.max(most, ragged); dust += a.reduce((s, v) => s + v, 0) / W; }
        assert.ok(kink < .3, `${up} degrees up: from one degree to the next ${kink.toFixed(2)} (it was ${up < 20 ? '0.9' : '0.5'})`); assert.ok(most < 4, `${up} degrees up: raggedness ${most.toFixed(1)} (it was ${up < 20 ? 25 : 11})`); assert.ok(dust / n > .08, `and there is dust: ${(dust / n).toFixed(2)}`);
    }
});
test('it comes over the viewer softly, in every direction', () => {
    const look = around(20); let last = null, jump = 0; for (let ahead = 420; ahead >= 120; ahead -= 3) { const a = look(ahead); if (last) jump = Math.max(jump, ...a.map((v, i) => Math.abs(v - last[i]))); last = a; } assert.ok(jump < .15, `three metres on, ${jump.toFixed(3)} more or less`);
});
