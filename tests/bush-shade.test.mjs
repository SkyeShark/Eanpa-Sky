import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {THREE as T} from './fixtures/real-shaders.mjs';
import './fixtures/real-plants.mjs';

// Every bush of the sample scene throws a shadow: a plain body in the shape of its crown, which the sun's shadow camera alone sees.
const leaf = () => { const n = 32, d = new Uint8Array(n * n * 4).fill(200); return Object.assign(new T.DataTexture(d, n, n), {needsUpdate:true}); };
const planted = async work => {
    const before = [globalThis.loadImageTexture, globalThis.fetch, console.log]; globalThis.loadImageTexture = async () => leaf(); console.log = () => {};
    globalThis.fetch = async url => ({ok:true, json:async () => JSON.parse(readFileSync(new URL('../' + String(url).replace(/^.*?assets\//, 'assets/'), import.meta.url), 'utf8'))});
    try { const {makeDesertDressing} = await import('../src/desert_dressing.js'); return await work(await makeDesertDressing(T, {terrain:{heightAt:(x, z) => Math.sin(x / 40) * 2 + Math.cos(z / 55) * 1.5}})); } finally { [globalThis.loadImageTexture, globalThis.fetch, console.log] = before; }
};
/** which squares of the ground, five centimetres wide, lie in the shadow of these triangles */
const shadow = (geometry, high) => {
    const p = geometry.attributes.position, index = geometry.index?.array, n = index?.length ?? p.count, lean = 1 / Math.tan(high * Math.PI / 180), cells = new Set(), at = i => { const k = index ? index[i] : i; return [p.getX(k) + p.getY(k) * lean, p.getZ(k)]; };
    for (let t = 0; t < n; t += 3) { const [a, b, c] = [at(t), at(t + 1), at(t + 2)], area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (Math.abs(area) < 1e-9) continue;
        for (let i = Math.floor(Math.min(a[0], b[0], c[0]) * 20); i <= Math.max(a[0], b[0], c[0]) * 20; i++) for (let j = Math.floor(Math.min(a[1], b[1], c[1]) * 20); j <= Math.max(a[1], b[1], c[1]) * 20; j++) { const x = (i + 0.5) / 20, z = (j + 0.5) / 20, v = ((x - a[0]) * (c[1] - a[1]) - (z - a[1]) * (c[0] - a[0])) / area, w = ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])) / area; if (v >= 0 && w >= 0 && v + w <= 1) cells.add(`${i},${j}`); } }
    return cells;
};

test('every bush has a shadow in the shape of its crown, seen by the sun alone and cheap', () => planted(async ({group, dispose}) => {
    const shades = group.children.filter(o => /, shadow$/.test(o.name)); assert.deepEqual(shades.map(m => m.name.split(',')[0]), ['yucca', 'creosote', 'sagebrush', 'blackbrush']);
    const viewer = new T.PerspectiveCamera(), sun = new T.OrthographicCamera(); sun.layers.enable(3); let triangles = 0;
    for (const mesh of shades) {
        assert.ok(mesh.castShadow && !mesh.receiveShadow && !mesh.layers.test(viewer.layers) && mesh.layers.test(sun.layers), mesh.name); assert.ok(mesh.userData.noRainOcclusion && mesh.userData.noSnow, 'rain and snow fall through it');
        const kind = mesh.name.split(',')[0], leaves = group.children.find(o => o.name === `mojave_${kind}`); triangles += mesh.count * mesh.geometry.attributes.position.count / 3;
        const low = Math.min(...Array.from({length:mesh.geometry.attributes.position.count}, (_, i) => mesh.geometry.attributes.position.getY(i))); assert.ok(low > 0.15, `${kind} ends ${low.toFixed(2)} m above the ground, or its foot would stand in the light`);
        for (const high of [30, 60]) {
            const own = shadow(mesh.geometry, high), whole = shadow(leaves.geometry, high); let both = 0; for (const c of own) if (whole.has(c)) both++;
            assert.ok(both / whole.size > 0.45 && both / whole.size < 0.95, `${kind}, sun at ${high}: ${(both / whole.size * 100).toFixed(0)} % of what its leaves cover`); assert.ok((own.size - both) / own.size < 0.3, `${kind}, sun at ${high}: ${((own.size - both) / own.size * 100).toFixed(0)} % of the shadow falls beside`);
        }
        // it stands where its bush stands
        const {aPosRot} = leaves.geometry.attributes, m = new T.Matrix4(), v = new T.Vector3(), places = new Set(Array.from({length:leaves.count}, (_, i) => `${aPosRot.getX(i).toFixed(2)},${aPosRot.getZ(i).toFixed(2)}`)); let found = 0;
        for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); v.setFromMatrixPosition(m); if (places.has(`${v.x.toFixed(2)},${v.z.toFixed(2)}`)) found++; } assert.ok(found > leaves.count * 0.95, `${kind}: ${found} of ${leaves.count}`);
    }
    assert.ok(triangles > 5000 && triangles < 150000, `${triangles} triangles`); assert.equal(new Set(shades.map(m => m.material)).size, 1, 'one shader for all of them');
    dispose(); assert.equal(group.children.length, 0);
}));
