import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import './fixtures/real-plants.mjs';

// The sample scene's own planting of bushes and grass, run here as the page runs it, with small pictures of leaves in place of the real ones.
const leaf = () => { const n = 64, d = new Uint8Array(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) d.set([90, 110, 70, (x * 7 + y * 3) % 11 < 6 ? 255 : 0], (y * n + x) * 4); return Object.assign(new T.DataTexture(d, n, n), {needsUpdate:true}); };
const planted = async work => {
    const before = [globalThis.loadImageTexture, globalThis.fetch, console.log]; globalThis.loadImageTexture = async () => leaf(); console.log = () => {};
    globalThis.fetch = async url => ({ok:true, json:async () => JSON.parse(readFileSync(new URL('../' + String(url).replace(/^.*?assets\//, 'assets/'), import.meta.url), 'utf8'))});
    try { const {makeDesertDressing} = await import('../src/desert_dressing.js'); return await work(await makeDesertDressing(T, {terrain:{heightAt:(x, z) => Math.sin(x / 40) * 2 + Math.cos(z / 55) * 1.5}})); } finally { [globalThis.loadImageTexture, globalThis.fetch, console.log] = before; }
};

test('the bushes of the desert carry clumps of snow where they stand, the near ones finer, and none without snow', () => planted(async dressing => {
    const w = await makeWorld('earth'), {snow} = w.weather, camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 4000), {group} = dressing, own = group.children.length, bodies = () => group.children.filter(o => o.name === 'snow bodies');
    const look = (x, z, t) => { camera.position.set(x, 2, z); camera.updateMatrixWorld(true); dressing.update(camera, t, true, null); dressing.updateSnow(snow); };
    look(0, 20, 1); assert.equal(bodies().length, 0, 'nothing is built while no snow lies'); assert.ok(snow.meshes().some(m => m.name === 'snow to come'), 'but what is to come is there for the compiler');
    snow.set(0.25); dressing.updateSnow(snow); for (let i = 0; i < 400 && bodies().length < 9; i++) snow.update(0.016, camera, {}); assert.equal(bodies().length, 9, 'three kinds of bushes, three levels of detail each');
    const seen = () => { const all = bodies(); return [0, 1, 2].map(level => all.filter((_, i) => i % 3 === level)); }, far = [28, 70, 150], v = new T.Vector3(), m = new T.Matrix4(); let laid = 0;
    look(60, 90, 2); for (const [level, meshes] of seen().entries()) for (const mesh of meshes) for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); const away = v.setFromMatrixPosition(m).distanceTo(camera.position); assert.ok(away < far[level] && away >= (far[level - 1] ?? 0), `${away} m away at level ${level}`); laid++; }
    assert.ok(laid > 10 && laid < 200, `${laid} bushes`); const [near, , last] = seen(); for (const [i, mesh] of near.entries()) assert.ok(last[i].geometry.index.count < mesh.geometry.index.count * 0.4, 'fewer triangles far away');
    // a clump stands in its bush: the vertex stage turns, leans and sizes the leaves by numbers of their own, and the matrix says the same
    const mesh = [...near, ...last].find(o => o.count > 0); mesh.getMatrixAt(0, m); v.setFromMatrixPosition(m); const leaves = group.children.filter(o => /^mojave_(creosote|sagebrush|blackbrush)$/.test(o.name)); let found = false;
    for (const o of leaves) { const {aPosRot, aScaleVar, aPhase} = o.geometry.attributes; for (let i = 0; i < o.count; i++) if (Math.hypot(aPosRot.getX(i) - v.x, aPosRot.getZ(i) - v.z) < 1e-3) {
        const p = new T.Vector3(0.3, 0.8, -0.2), q = p.clone().applyMatrix4(m), [yaw, tx, tz] = [aPosRot.getW(i), aPhase.getY(i), aPhase.getZ(i)]; p.set(p.x * aScaleVar.getX(i), p.y * aScaleVar.getY(i), p.z * aScaleVar.getX(i));
        p.set(p.x * Math.cos(yaw) - p.z * Math.sin(yaw), p.y, p.x * Math.sin(yaw) + p.z * Math.cos(yaw)); p.set(p.x, p.y * Math.cos(tx) - p.z * Math.sin(tx), p.y * Math.sin(tx) + p.z * Math.cos(tx)); p.set(p.x * Math.cos(tz) - p.y * Math.sin(tz), p.x * Math.sin(tz) + p.y * Math.cos(tz), p.z);
        p.add(new T.Vector3(aPosRot.getX(i), aPosRot.getY(i), aPosRot.getZ(i))); assert.ok(p.distanceTo(q) < 2e-3, `${p.distanceTo(q)} m beside its bush`); found = true;
    } }
    look(60, 90, 3); snow.update(0.016, camera, {}); assert.ok(bodies().every(o => o.visible === o.count > 0), 'what lies on no bush now is not drawn'); look(4000, 4000, 4); snow.update(0.016, camera, {}); assert.ok(bodies().every(o => !o.visible), 'far from all of them nothing is'); look(60, 90, 5); snow.update(0.016, camera, {}); assert.ok(bodies().some(o => o.visible));
    assert.ok(found, 'its bush is there'); snow.set(0); snow.update(0.016, camera, {}); assert.ok(bodies().every(o => !o.visible)); dressing.updateSnow(null); assert.equal(group.children.length, own); dressing.dispose(); w.dispose();
}));
