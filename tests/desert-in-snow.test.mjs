import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {THREE as T, makeWorld, shaderOf} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import './fixtures/real-plants.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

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

test('the snow on a bush sways and leans with it, in a breeze and in a blizzard', () => planted(async dressing => {
    const w = await makeWorld('earth'), {snow} = w.weather, camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 4000), {group} = dressing, bodies = () => group.children.filter(o => o.name === 'snow bodies'); camera.position.set(60, 2, 90); camera.lookAt(60, 1, 60); camera.updateMatrixWorld(true);
    const blow = (t, speed) => { const wind = {way:[1, 0], speed}; dressing.update(camera, t, true, wind); dressing.updateSnow(snow, wind); snow.update(0.016, camera, {}); }; snow.set(0.25); for (let i = 0; i < 400 && bodies().length < 9; i++) blow(1, 0);
    const back = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert(), cpus = new Map(), v = new T.Vector4(), m = new T.Matrix4();
    /** how far the upper part of the first copy stands to the side, on the mean, seen by the vertex shader of its own mesh */
    const aside = mesh => { const many = mesh.count; mesh.count = 1; if (!cpus.has(mesh)) cpus.set(mesh, Object.assign(new Cpu(), {camera})); const c = cpus.get(mesh).corners(mesh, camera), o = c.at.builtinClipSpace[0]; mesh.count = many; const at = Array.from({length:c.n}, (_, i) => { v.set(...[0, 1, 2, 3].map(k => c.all[i * c.width + o + k])).applyMatrix4(back); return [v.x / v.w, v.y / v.w]; }), top = Math.max(...at.map(q => q[1])), low = Math.min(...at.map(q => q[1])), up = at.filter(q => q[1] > low + (top - low) * 0.6); return up.reduce((s, q) => s + q[0], 0) / up.length; };
    let compared = 0; for (const name of ['blackbrush', 'creosote', 'sagebrush']) {
        const leaves = group.children.find(o => o.name === `mojave_${name}`), {aPosRot, aScaleVar, aPhase} = leaves.geometry.attributes; let k = -1; const body = bodies().find(b => { if (!b.count) return false; b.getMatrixAt(0, m); k = Array.from({length:leaves.count}, (_, i) => i).findIndex(i => Math.hypot(aPosRot.getX(i) - m.elements[12], aPosRot.getZ(i) - m.elements[14]) < 1e-3); return k >= 0; }); if (!body) continue;
        const swap = () => { for (const a of [aPosRot, aScaleVar, aPhase]) for (let j = 0; j < a.itemSize; j++) [a.array[j], a.array[k * a.itemSize + j]] = [a.array[k * a.itemSize + j], a.array[j]]; }, both = (t, speed) => { blow(t, speed); swap(); const l = aside(leaves); swap(); return [l, aside(body)]; };
        for (const speed of [4, 17.6]) { const calm = both(9, 0), rows = [10, 11.3, 12.9].map(t => both(t, speed).map((q, i) => q - calm[i])), far = Math.max(...rows.map(([l]) => Math.abs(l))); assert.ok(far > (speed > 10 ? 0.15 : 0.01), `${name} at ${speed} m/s moves ${(far * 100).toFixed(0)} cm`); for (const [l, s] of rows) assert.ok(Math.abs(l - s) < 0.05 + Math.abs(l) * 0.35, `${name} at ${speed} m/s: leaves ${(l * 100).toFixed(0)} cm aside, their snow ${(s * 100).toFixed(0)}`); compared++; }
    }
    assert.ok(compared >= 4, `${compared} comparisons`); w.dispose(); dressing.dispose();
}));

test('the three kinds of bush share one leaf shader and one for their wood', () => planted(async dressing => {
    const w = await makeWorld('earth'); w.scene.add(dressing.group); w.weather.wrapScene({budget:Infinity}); w.sky.wrapCloudShadows(dressing.group); const texts = kind => new Set(dressing.group.children.filter(o => new RegExp(`^mojave_(blackbrush|creosote|sagebrush)${kind}$`).test(o.name)).map(o => shaderOf(w, o, {lit:true}).fragment));
    texts(''); texts('_wood');      // (the very first shader of a renderer has its shared functions in another order)
    assert.equal(texts('').size, 1, 'a number in the text gives every kind a shader of its own'); assert.equal(texts('_wood').size, 1); w.dispose(); dressing.dispose();
}));

test('as long as nothing changes, no list of plants or of snow goes to the card again, however many passes draw them', () => planted(async dressing => {
    globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {}; const gpu = pretendGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'), {snow} = w.weather, camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 4000), {queue} = gpu.device, write = queue.writeBuffer; let sent = 0;
    const lists = [], own = renderer.backend.updateAttribute; renderer.backend.updateAttribute = function (a) { lists.push(a); return own.call(this, a); };
    queue.writeBuffer = (b, o, d, s = 0, n) => { const unit = ArrayBuffer.isView(d) ? d.BYTES_PER_ELEMENT ?? 1 : 1, size = n === undefined ? d.byteLength - s * unit : n * unit; sent += size; return write?.(b, o, d, s, n); };
    camera.position.set(60, 2, 90); camera.lookAt(60, 1, 60); camera.updateMatrixWorld(true); w.scene.add(dressing.group); const bodies = () => dressing.group.children.filter(o => o.name === 'snow bodies'); snow.set(0.25);
    let t = 1; const frame = () => { t += 0.02; dressing.update(camera, t, false, {way:[1, 0], speed:2}); dressing.updateSnow(snow); snow.update(0.02, camera, {}); for (let pass = 0; pass < 3; pass++) renderer.render(w.scene, camera); };
    for (let i = 0; i < 400 && bodies().length < 9; i++) { dressing.update(camera, 1, true, {way:[1, 0], speed:0}); dressing.updateSnow(snow); snow.update(0.016, camera, {}); } w.weather.wrapScene({budget:Infinity}); for (let i = 0; i < 3; i++) frame();
    sent = lists.length = 0; frame(); assert.equal(lists.length, 0, `${lists.length} lists were sent again`); assert.ok(sent < 60000, `${(sent / 1024).toFixed(0)} kB in a frame in which nothing has changed`);
    // and what has changed arrives, once
    camera.position.set(-40, 2, -60); camera.lookAt(-40, 1, -100); camera.updateMatrixWorld(true); lists.length = 0; for (let i = 0; i < 40; i++) frame(); const all = lists.length, once = new Set(lists.map(a => `${a.id ?? a.data?.uuid}:${a.version}`)).size; assert.ok(all > 3, 'other bushes are near now'); lists.length = 0; frame(); assert.equal(lists.length, 0, `${once} lists in ${all} deliveries, and still more`);
}));
