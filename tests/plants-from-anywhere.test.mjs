import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {strictGPU} from './fixtures/strict-gpu.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {dressPlant} from '../engine/snow_on_plants.js';
import {snowShading} from '../engine/snow_shading.js';

// Trees as hosts have them: one leaf card for all of them, clones, bark of the simplest material, models that lie on their side or are measured in centimetres.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {}; globalThis.scheduler ??= {yield:async () => {}};
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const leafy = (card, leaf, bark, many) => { const root = new T.Group(), leaves = new T.InstancedMesh(card, leaf, many), m = new T.Matrix4(), q = new T.Quaternion(); for (let i = 0; i < many; i++) { const a = i * 2.4, h = i / many, r = 1.4 * Math.sin(Math.PI * (0.15 + 0.8 * h)); leaves.setMatrixAt(i, m.compose(new T.Vector3(Math.cos(a) * r, 1.5 + 2.5 * h, Math.sin(a) * r), q.setFromEuler(new T.Euler(i, a, 0)), new T.Vector3(1, 1, 1))); } root.add(new T.Mesh(new T.CylinderGeometry(0.05, 0.12, 2.5, 8).translate(0, 1.25, 0), bark), leaves); return root; };

test('one leaf card for many trees, clones, a tree that is undressed and stays: no draw is refused, and the others keep their white', () => quietly(async () => {
    for (const [how, Bark] of [['fewer leaves dressed first', T.MeshStandardMaterial], ['a clone taken away', T.MeshStandardMaterial], ['undressed and still there', T.MeshLambertMaterial]]) {
        const gpu = strictGPU(), renderer = await gpu.renderer(T), w = await makeWorld('earth'), {scene, camera, weather, sky} = w, {snow} = weather, card = new T.PlaneGeometry(0.3, 0.3), leaf = new T.MeshStandardMaterial({name:'leaves', alphaTest:0.4, side:T.DoubleSide}), bark = new Bark({name:'bark'});
        camera.position.set(3, 2, 12); camera.lookAt(3, 2, 0); camera.updateMatrixWorld(true); const a = leafy(card, leaf, bark, how === 'fewer leaves dressed first' ? 60 : 90), b = how === 'fewer leaves dressed first' ? leafy(card, leaf, bark, 90) : a.clone(); b.position.x = 5; scene.add(a, b); scene.updateMatrixWorld(true);
        const handle = snow.dressPlant(a); if (how !== 'undressed and still there') snow.dressPlant(b); weather.wrapScene({budget:Infinity}); sky.wrapCloudShadows(scene); const draw = () => { for (let i = 0; i < 2; i++) renderer.render(scene, camera); return gpu.refused.filter(t => /leaves|bark/.test(t)); };
        assert.deepEqual(draw().slice(0, 2), [], `${how}: while they are dressed`); handle.dispose(); if (how === 'a clone taken away') a.removeFromParent(); assert.deepEqual(draw().slice(0, 2), [], `${how}, bark ${Bark.name}: afterwards`);
        if (how === 'a clone taken away') assert.ok(b.children[1].geometry.attributes.snowOpen, 'the leaves of the other one still know how open they lie'); w.weather.dispose(); w.sky.dispose();
    }
}));

/** a stem with four boughs and a level crown of cards above it */
const parts = () => {
    const at = [], up = [], pieces = [new T.CylinderGeometry(0.12, 0.16, 4, 16, 8).translate(0, 2, 0)]; for (let i = 0; i < 4; i++) pieces.push(new T.CylinderGeometry(0.06, 0.09, 1.8, 16, 8).translate(0, 0.9, 0).rotateZ(-Math.PI / 2 + 0.05).rotateY(i * Math.PI / 2 + 0.4).translate(0, 1.4 + i * 0.3, 0)); for (const p of pieces) { const g = p.toNonIndexed(); at.push(...g.attributes.position.array); up.push(...g.attributes.normal.array); }
    const wood = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(at, 3)).setAttribute('normal', new T.Float32BufferAttribute(up, 3)), c = [], uv = [], n = [];
    for (let i = 0; i < 500; i++) { const a = i * 2.4, r = 1.5 * Math.sqrt(i / 500), x = Math.cos(a) * r, z = Math.sin(a) * r, y = 2.7 + 0.3 * Math.sin(x * 2.3) * Math.cos(z * 2.1) + (i % 7) * 0.02, s = 0.11; for (const [u, v] of [[-1, -1], [1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]]) { c.push(x + u * s, y, z + v * s); uv.push(u / 2 + 0.5, v / 2 + 0.5); n.push(0, 1, 0); } }
    return [wood, new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(c, 3)).setAttribute('normal', new T.Float32BufferAttribute(n, 3)).setAttribute('uv', new T.Float32BufferAttribute(uv, 2))];
};
const snowOn = root => dressPlant(T, root, {snow:{uniforms:{depth:T.uniform(0.25)}, shading:snowShading(T)}});

test('however a model was turned and measured, its snow lies on the upper side of the wood, a hand high, and on top of the crown', () => {
    const found = {};
    for (const [name, nodeTurned, nodeScale, turned, scale] of [['upright, in metres', 0, 1, 0, 1], ['an inner node turned', 1, 1, 0, 1], ['an inner node enlarged 100 times', 0, 100, 0, 1], ['itself 0.01', 0, 1, 0, 0.01], ['itself turned', 0, 1, 1, 1], ['itself turned, in centimetres', 0, 1, 1, 0.01]]) {
        const root = new T.Group(), node = new T.Group(), all = scale * nodeScale, [wood, crown] = parts().map(g => { g.scale(1 / all, 1 / all, 1 / all); if (nodeTurned || turned) g.rotateX(Math.PI / 2); return g; }); if (nodeTurned) node.rotation.x = -Math.PI / 2; if (turned) root.rotation.x = -Math.PI / 2; node.scale.setScalar(nodeScale); root.scale.setScalar(scale); root.add(node);
        node.add(new T.Mesh(wood, new T.MeshStandardNodeMaterial({name:'bark'})), new T.Mesh(crown, new T.MeshStandardNodeMaterial({name:'leaves', alphaTest:0.4, side:T.DoubleSide}))); root.updateMatrixWorld(true); const handle = snowOn(root); root.updateMatrixWorld(true);
        const camera = new T.PerspectiveCamera(), cpu = Object.assign(new Cpu(), {camera}); camera.position.set(0, 3, 12); camera.lookAt(0, 3, 0); camera.updateMatrixWorld(true); const back = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert(), of = {};
        for (const kind of ['snow ridges', 'snow bodies']) { const v = new T.Vector4(), rest = new T.Vector3(), N = new T.Vector3(), far = []; let up = 0; for (const mesh of handle.meshes.filter(m => m.name === kind)) { const c = cpu.corners(mesh, camera), {position:p, normal} = mesh.geometry.attributes, o = c.at.builtinClipSpace[0], used = [...new Set(mesh.geometry.index.array)];
            for (let q = 0; q < used.length; q += 5) { const i = used[q]; v.set(...[0, 1, 2, 3].map(k => c.all[i * c.width + o + k])).applyMatrix4(back); rest.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld); far.push(Math.hypot(v.x / v.w - rest.x, v.y / v.w - rest.y, v.z / v.w - rest.z)); if (N.fromBufferAttribute(normal, i).transformDirection(mesh.matrixWorld).y > 0.5) up++; } }
            far.sort((a, b) => a - b); of[kind] = {many:far.length, up:up / Math.max(1, far.length), high:far[far.length >> 1]}; }
        found[name] = of; handle.dispose();
    }
    const right = found['upright, in metres']; assert.ok(right['snow ridges'].many > 50 && right['snow bodies'].many > 200, JSON.stringify(right));
    for (const [name, of] of Object.entries(found)) for (const kind of ['snow ridges', 'snow bodies']) { const a = of[kind], b = right[kind]; assert.ok(a.many > b.many * 0.6, `${name}, ${kind}: ${a.many} corners instead of ${b.many}`); assert.ok(Math.abs(a.up - b.up) < 0.12, `${name}, ${kind}: ${(a.up * 100).toFixed(0)} % look up instead of ${(b.up * 100).toFixed(0)}`); assert.ok(Math.abs(a.high / b.high - 1) < 0.25, `${name}, ${kind}: ${(a.high * 100).toFixed(1)} cm high instead of ${(b.high * 100).toFixed(1)}`); }
});

test('bark and leaves as two materials of one mesh, in whatever order: a soft crown, and no whole leaf cards of snow', () => {
    for (const barkFirst of [true, false]) {
        const [wood, crown] = parts(), both = new T.BufferGeometry(), one = barkFirst ? [wood, crown] : [crown, wood], uv = g => g.attributes.uv?.array ?? new Float32Array(g.attributes.position.count * 2), join = pick => Float32Array.from([...pick(one[0]), ...pick(one[1])]);
        both.setAttribute('position', new T.BufferAttribute(join(g => g.attributes.position.array), 3)).setAttribute('normal', new T.BufferAttribute(join(g => g.attributes.normal.array), 3)).setAttribute('uv', new T.BufferAttribute(join(uv), 2)); const n = one[0].attributes.position.count; both.addGroup(0, n, 0); both.addGroup(n, one[1].attributes.position.count, 1);
        const bark = new T.MeshStandardNodeMaterial({name:'bark'}), leaves = new T.MeshStandardNodeMaterial({name:'leaves', alphaTest:0.4, side:T.DoubleSide}), root = new T.Group(); root.add(new T.Mesh(both, barkFirst ? [bark, leaves] : [leaves, bark])); root.updateMatrixWorld(true); const handle = snowOn(root), many = kind => handle.meshes.filter(m => m.name === kind).reduce((s, m) => s + m.geometry.index.count / 3, 0);
        assert.ok(many('snow bodies') > 1000, `${many('snow bodies')} triangles on the crown`); assert.ok(many('snow ridges') < 300, `${many('snow ridges')} triangles of raised faces: the cards themselves`); handle.dispose();
    }
});

test('a stone that was mirrored wears its cushion on top as well', () => {
    const rough = () => { const g = new T.IcosahedronGeometry(0.9, 5), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)], k = 1 + 0.12 * Math.sin(x * 3.1 + 1) * Math.cos(z * 2.7) + 0.08 * Math.sin(y * 4.3); p.setXYZ(i, x * k, y * k * 0.9, z * k); } g.computeVertexNormals(); return g; };
    const reach = scale => { const root = new T.Group(); root.add(new T.Mesh(rough(), new T.MeshStandardNodeMaterial())); root.scale.x = scale; root.updateMatrixWorld(true); const handle = dressPlant(T, root, {snow:{uniforms:{depth:T.uniform(0.25)}, shading:snowShading(T)}, rock:true}), box = new T.Box3(); root.updateMatrixWorld(true); assert.equal(handle.meshes.length, 1); for (const m of handle.meshes) { assert.ok(m.matrixWorld.determinant() > 0, 'its front stays its front'); const p = m.geometry.attributes.position, v = new T.Vector3(); for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)); } handle.dispose(); return [box.min.y, box.max.y]; };
    const plain = reach(1), mirrored = reach(-1); assert.ok(plain[0] > -0.1 && plain[1] > 0.75, `${plain}`); for (const i of [0, 1]) assert.ok(Math.abs(plain[i] - mirrored[i]) < 0.06, `from ${mirrored.map(v => v.toFixed(2))} instead of ${plain.map(v => v.toFixed(2))}`);
});
