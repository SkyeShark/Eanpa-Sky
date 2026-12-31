import test from 'node:test';
import assert from 'node:assert/strict';
import {T, Vec, Num} from './fixtures/shader-numbers.mjs';
import {THREE} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';
import './fixtures/real-plants.mjs';          // (module names as the page has them)
const {tent, softShadow} = await import('../src/soft_shadow.js');

// A shadow map of 64 texels with one straight edge in it, and a look at it as the card does it: four texels compared, and mixed by how near they are.
const N = 64, look = lit => uv => { const x = uv.d[0] * N - 0.5, y = uv.d[1] * N - 0.5, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j; return new Num((lit(i, j) * (1 - u) + lit(i + 1, j) * u) * (1 - v) + (lit(i, j + 1) * (1 - u) + lit(i + 1, j + 1) * u) * v); };
const at = (x, y, lit) => tent(T, new Vec([x / N, y / N]), new Vec([N, N]), look(lit)).v;

test('the border of a shadow is an even ramp three texels wide, the same in every row, and lit and dark places stay what they are', () => {
    for (const [x, y] of [[20.13, 31.7], [40.5, 9.02], [33, 33]]) { assert.ok(Math.abs(at(x, y, () => 1) - 1) < 1e-6); assert.ok(Math.abs(at(x, y, () => 0)) < 1e-6); }
    const edge = i => (i >= 32 ? 1 : 0), row = Array.from({length:161}, (_, k) => at(30 + k * 0.025, 17.3, edge)); let steepest = 0;
    for (let k = 1; k < row.length; k++) { assert.ok(row[k] >= row[k - 1] - 1e-9, 'it never turns back'); steepest = Math.max(steepest, (row[k] - row[k - 1]) / 0.025); }
    assert.ok(row[0] === 0 && row.at(-1) > 0.9999, `from ${row[0]} to ${row.at(-1)}`); assert.ok(steepest < 0.55, `${steepest.toFixed(2)} a texel at most`); assert.ok(Math.abs(at(32, 17.3, edge) - 0.5) < 1e-6, 'and it lies where the edge is');
    for (const y of [3.1, 17.9, 50.47]) assert.ok(Math.abs(at(32.4, y, edge) - at(32.4, 17.3, edge)) < 1e-6, 'every row alike');
    // aslant it is no staircase: along the edge the light hardly changes
    const aslant = (i, j) => (i - 32 + (j - 32) * 0.5 >= 0 ? 1 : 0), along = Array.from({length:81}, (_, k) => at(32 - k * 0.05, 32 + k * 0.1, aslant)); assert.ok(Math.max(...along) - Math.min(...along) < 0.24, `${Math.min(...along)} to ${Math.max(...along)}`);
});

test('a lit material looks at the map four times, always at the same places, whatever kind of lamp throws the shadow', async () => {
    globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {};
    const texts = async soft => {
        const gpu = pretendGPU(), make = gpu.device.createShaderModule, all = []; gpu.device.createShaderModule = d => { all.push(d.code); return make(d); }; const renderer = await gpu.renderer(THREE); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100), sun = new THREE.DirectionalLight(0xffffff, 3), lamp = new THREE.SpotLight(0xffffff, 30, 40, 0.5), stone = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshStandardNodeMaterial()), post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2, 0.2), stone.material);
        sun.position.set(3, 5, 2); lamp.position.set(-3, 5, 1); for (const m of [stone, post]) m.castShadow = m.receiveShadow = true; for (const l of [sun, lamp]) { l.castShadow = true; if (soft) l.shadow.filterNode = softShadow(THREE, l.shadow); } scene.add(sun, sun.target, lamp, lamp.target, stone, post); camera.position.set(0, 3, 6); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true); scene.updateMatrixWorld(true);
        for (let i = 0; i < 2; i++) renderer.render(scene, camera); return all.filter(t => /textureSampleCompare/.test(t));
    }, looks = t => (t.match(/textureSampleCompare(?:Level)?\s*\(/g) ?? []).length, plain = await texts(false), now = await texts(true);
    assert.ok(plain.length > 0 && now.length > 0, 'the stone lies in the shadow of the post'); assert.equal(Math.max(...plain.map(looks)), 10, 'three looks five times for each of the two lights'); assert.equal(Math.max(...now.map(looks)), 8); assert.ok(now.every(t => !/52\.98/.test(t)) && plain.some(t => /52\.98/.test(t)), 'and turns its disc in every pixel; here nothing is turned');
});
