import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {makeShatteredMoon} from '../engine/shattered_moon.js';

const data = JSON.parse(await readFile(new URL('../assets/moon/moon.json', import.meta.url)));
const picture = async (name, {srgb} = {}) => {
    const map = new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(140), 16, 16);
    Object.assign(map, {name, generateMipmaps:true, minFilter:T.LinearMipmapLinearFilter, magFilter:T.LinearFilter, needsUpdate:true});
    if (srgb) map.colorSpace = T.SRGBColorSpace;
    return map;
};
const make = () => makeShatteredMoon(T, {data, loadTexture:picture});

test('the pieces hang free: none in the body, none of the large ones in each other', async () => {
    const at = name => new Float32Array(Uint8Array.from(atob(data[name]), c => c.charCodeAt(0)).buffer), places = at('places'), spokes = at('spokes'), row = (data.pieceGrid + 1) ** 2;
    const far = Array.from({length:data.pieces}, (_, k) => Math.max(...spokes.subarray(k * row, (k + 1) * row))), large = [];
    assert.equal(places.length, data.floating * data.stride);
    for (let i = 0; i < data.floating; i++) {
        const [kind, x, y, z, size, ...rest] = places.subarray(i * data.stride, (i + 1) * data.stride), along = x * data.breakTo[0] + y * data.breakTo[1] + z * data.breakTo[2];
        assert.ok([kind, x, y, z, size, ...rest].every(Number.isFinite)); assert.ok(kind >= 0 && kind < data.pieces && size > 0);
        assert.ok(Math.hypot(x, y, z) > 0.75 || along > 0.3, `piece ${i} lies in the body`);
        if (size > 0.24 && !rest[4]) large.push([x, y, z, far[kind] * size]);
    }
    for (const [i, a] of large.entries()) for (const b of large.slice(i + 1)) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > (a[3] + b[3]) * 0.6, 'two boulders in one place');
});

test('it is light: few triangles, five draws, and its shaders read nothing before it is written', async () => {
    const w = await makeWorld('shieldworld'), moon = await make();
    assert.ok(moon.stats.triangles < 90000, `${moon.stats.triangles} triangles`); assert.ok(moon.stats.draws <= 5);
    w.scene.add(moon.group); moon.group.scale.setScalar(3500); moon.group.position.set(0, 24000, -12000); moon.update(12, w.camera, 1080);
    for (const mesh of moon.group.children) {
        const shader = shaderOf(w, mesh);
        assert.deepEqual(faults({[mesh.name]:shader}), []);
        assert.ok(shader.fragment.length < 9000, `${mesh.name}: ${shader.fragment.length}`);
    }
    moon.disposeTextures(); w.sky.dispose();
});

test('it faces the viewer, stands upright, and knows from where its star shines', async () => {
    const moon = await make(), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 60000); camera.position.set(40, 2, -7); camera.updateMatrixWorld(true);
    moon.group.scale.setScalar(3500); moon.group.position.set(18000, 15000, -12000); moon.uniforms.sunDir.value.set(-0.3, -0.9, 0.2).normalize();
    moon.update(3, camera, 1080);
    const z = new T.Vector3(0, 0, 1).applyQuaternion(moon.group.quaternion), y = new T.Vector3(0, 1, 0).applyQuaternion(moon.group.quaternion), to = camera.position.clone().sub(moon.group.position).normalize();
    assert.ok(z.dot(to) > 0.9999); assert.ok(y.y > 0.3 && Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(moon.group.quaternion).y) < 1e-6, 'upright');
    const px = moon.uniforms.pixel.value; assert.ok(px > 0.004 && px < 0.03, `a pixel covers ${px} of its radius`);
});
