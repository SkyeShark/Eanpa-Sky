import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {dressPlant, layPillows} from '../engine/snow_on_plants.js';
import {snowShading} from '../engine/snow_shading.js';

/** A trunk, limbs with bent-down ends and leaf cards on them: like a small fir, made here. */
function plant({cards = true} = {}) {
    const root = new T.Group(), at = [], normal = [], sway = [], index = [];
    const tube = (from, to, r0, r1, weight) => {
        const way = to.clone().sub(from).normalize(), side = new T.Vector3().crossVectors(way, Math.abs(way.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize(), up = new T.Vector3().crossVectors(side, way), base = at.length / 3;
        for (const [p, r, w] of [[from, r0, weight[0]], [to, r1, weight[1]]]) for (let i = 0; i < 6; i++) {
            const n = side.clone().multiplyScalar(Math.cos(i / 6 * Math.PI * 2)).addScaledVector(up, Math.sin(i / 6 * Math.PI * 2));
            normal.push(...n); at.push(...p.clone().addScaledVector(n, r)); sway.push(w);
        }
        for (let i = 0; i < 6; i++) { const a = base + i, b = base + (i + 1) % 6; index.push(a, a + 6, b, b, a + 6, b + 6); }
    };
    tube(new T.Vector3(0, 0, 0), new T.Vector3(0, 5, 0), 0.12, 0.02, [0, 0.4]);
    const matrices = [];
    for (let i = 0; i < 24; i++) {
        const a = i * 2.4, y = 0.9 + i * 0.16, long = 1.7 - i * 0.055, tip = new T.Vector3(Math.cos(a) * long, y - long * 0.25, Math.sin(a) * long), foot = new T.Vector3(0, y, 0);
        tube(foot, tip, 0.02, 0.006, [0.1, 1]);
        for (let k = 0; k < 14; k++) for (const s of [-1, 1]) {
            const q = new T.Quaternion().setFromEuler(new T.Euler(1.35, -a + Math.PI / 2 + s * 0.8, s * 0.25, 'YXZ'));
            matrices.push(new T.Matrix4().compose(foot.clone().lerp(tip, 0.12 + k / 16), q, new T.Vector3(0.3, 0.3, 0.3)));
        }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(at, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3)); g.setAttribute('sway', new T.Float32BufferAttribute(sway, 1)); g.setIndex(index);
    const bark = new T.MeshStandardNodeMaterial(); bark.positionNode = T.positionLocal.add(T.vec3(T.sin(T.time).mul(T.attribute('sway', 'float')).mul(0.05), 0, 0));
    root.add(new T.Mesh(g, bark));
    if (cards) {
        const leaves = new T.InstancedMesh(new T.PlaneGeometry(1, 1).translate(0, 0.5, 0), new T.MeshStandardNodeMaterial({alphaTest:0.4, color:0x335522}), matrices.length);
        matrices.forEach((m, i) => leaves.setMatrixAt(i, m)); root.add(leaves);
    }
    return root;
}
const snowOf = depth => ({uniforms:{depth:T.uniform(depth)}, shading:snowShading(T)});

test('snow lies on the boughs in sheets: thick within, nothing at the rim, little under the crown', () => {
    const root = plant(), snow = snowOf(0.25), handle = dressPlant(T, root, {snow}), pillows = handle.meshes.find(m => m.name === 'snow pillows');
    assert.ok(pillows, 'no pillows'); const {snowLie, normal, position, sway} = pillows.geometry.attributes;
    assert.ok(sway, 'the snow sways with the wood beside it');
    let most = 0, up = 0, rims = 0;
    for (let i = 0; i < position.count; i++) {
        for (const a of [snowLie, normal, position]) for (let c = 0; c < a.itemSize; c++) assert.ok(Number.isFinite(a.getComponent(i, c)));
        most = Math.max(most, snowLie.getX(i)); up += normal.getY(i) > 0 ? 1 : 0; if (snowLie.getY(i) === 0) { rims++; assert.equal(snowLie.getX(i), 0, 'a rim has no thickness'); }
    }
    assert.ok(most > 0.04 && most < 0.2, `thickest ${most}`); assert.ok(up / position.count > 0.97, 'faces look up'); assert.ok(rims > 20);
    assert.ok(handle.stats.triangles < 34000, `${handle.stats.triangles} triangles`);
    handle.dispose(); assert.equal(root.children.length, 2); assert.ok(!root.children[1].geometry.attributes.snowOpen);
});

test('the upper bough takes the snow from the one below it', () => {
    const points = [];
    for (const y of [2, 1]) for (let x = -0.6; x <= 0.6; x += 0.02) for (let z = -0.6; z <= 0.6; z += 0.02) if (y === 2 ? x < 0 : true) points.push(x, y, z);
    const bed = layPillows(Float32Array.from(points), {cell:0.06});
    assert.ok(bed.openAt(-0.3, 2, 0) > 0.8); assert.ok(bed.openAt(0.3, 1, 0) > 0.8);
    assert.ok(bed.openAt(-0.3, 1, 0) < 0.6 * bed.openAt(0.3, 1, 0), 'under the roof of the other bough');
});

test('without snow nothing is built or drawn, and it comes with the first flakes', () => {
    const root = plant(), snow = snowOf(0), handle = dressPlant(T, root, {snow});
    assert.equal(handle.meshes.length, 0); assert.equal(root.children.length, 2);
    snow.uniforms.depth.value = 0.03; handle.update(); assert.ok(handle.meshes.length >= 2 && handle.meshes.every(m => m.visible));
    snow.uniforms.depth.value = 0; handle.update(); assert.ok(handle.meshes.every(m => !m.visible));
    handle.dispose();
});

test('a bare tree gets ridges on its wood, and the shaders read nothing before it is written', async () => {
    const w = await makeWorld('earth');
    for (const cards of [false, true]) {
        const root = plant({cards}), snow = snowOf(0.2), handle = dressPlant(T, root, {snow}), shaders = {};
        w.scene.add(root); root.updateMatrixWorld(true);
        assert.ok(handle.meshes.some(m => m.name === 'snow ridges'));
        root.traverse(o => { if (o.isMesh) shaders[o.name || o.type + o.id] = shaderOf(w, o, {lit:true}); });
        assert.deepEqual(faults(shaders), []);
        for (const [name, s] of Object.entries(shaders)) if (name.startsWith('snow')) { assert.deepEqual(s.textures.filter(t => t !== 'DFG_LUT' && t !== 'without a name'), [], name); assert.match(s.fragment, /discard/); }
        handle.dispose(); root.removeFromParent();
    }
    w.dispose();
});
