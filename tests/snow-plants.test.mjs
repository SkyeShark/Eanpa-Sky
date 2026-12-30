import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {dressPlant, layPillows} from '../engine/snow_on_plants.js';
import {snowShading} from '../engine/snow_shading.js';

/** A trunk, limbs with bent-down ends and leaf cards on them: like a small fir, made here. */
function plant({cards = true, centres = false, map = null} = {}) {
    const root = new T.Group(), at = [], normal = [], sway = [], index = [], middle = [];
    const tube = (from, to, r0, r1, weight) => {
        const way = to.clone().sub(from).normalize(), side = new T.Vector3().crossVectors(way, Math.abs(way.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize(), up = new T.Vector3().crossVectors(side, way), base = at.length / 3;
        for (const [p, r, w] of [[from, r0, weight[0]], [to, r1, weight[1]]]) for (let i = 0; i < 6; i++) {
            const n = side.clone().multiplyScalar(Math.cos(i / 6 * Math.PI * 2)).addScaledVector(up, Math.sin(i / 6 * Math.PI * 2));
            normal.push(...n); at.push(...p.clone().addScaledVector(n, r)); sway.push(w); middle.push(...p);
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
    if (centres) g.setAttribute('aStemCenter', new T.Float32BufferAttribute(middle, 3));
    const bark = new T.MeshStandardNodeMaterial(); bark.positionNode = T.positionLocal.add(T.vec3(T.sin(T.time).mul(T.attribute('sway', 'float')).mul(0.05), 0, 0));
    root.add(new T.Mesh(g, bark));
    if (cards) {
        const leaves = new T.InstancedMesh(new T.PlaneGeometry(1, 1).translate(0, 0.5, 0), new T.MeshStandardNodeMaterial({alphaTest:0.4, color:0x335522, map}), matrices.length);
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
    assert.ok(most > 0.04 && most < 0.2, `thickest ${most}`); assert.ok(up / position.count > 0.9, `only ${up / position.count} of the faces look up (their rims round under a little)`); assert.ok(rims > 20);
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

test('a plant that knows where snow rests on it gets its cushions there', () => {
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 3, 0], 3)).setAttribute('uv', new T.Float32BufferAttribute(6, 2));
    g.setAttribute('normal', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    const leaves = new T.Mesh(g, new T.MeshStandardNodeMaterial()), root = new T.Group(), seats = [];
    for (let x = -0.5; x <= 0.5; x += 0.04) for (let z = -0.5; z <= 0.5; z += 0.04) seats.push(x, 2, z);
    leaves.userData.snowSoft = true; leaves.position.set(3, 0.5, 0); root.add(leaves);
    for (const given of [Float32Array.from(seats), () => Float32Array.from(seats)]) {
        leaves.userData.snowSeats = given;
        const handle = dressPlant(T, root, {snow:snowOf(0.25), cell:0.08}), {position} = handle.meshes.find(m => m.name === 'snow bodies').geometry.attributes;
        for (let i = 0; i < position.count; i++) assert.ok(Math.abs(position.getY(i) - 2.5) < 0.2 && position.getX(i) > 2.3 && position.getX(i) < 3.7, 'on the places named, in the plant\'s own space');
        handle.dispose();
    }
});

test('the snow of one plant lies on all its copies, turned and sized with each of them', async () => {
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 3, 0], 3)).setAttribute('uv', new T.Float32BufferAttribute(6, 2)), seats = [];
    g.setAttribute('normal', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); for (let x = 0.4; x <= 1.4; x += 0.04) for (let z = -0.5; z <= 0.5; z += 0.04) seats.push(x, 2, z);
    const w = await makeWorld('earth'), model = new T.Group(), leaves = new T.Mesh(g, new T.MeshStandardNodeMaterial()), planting = new T.Group(); Object.assign(leaves.userData, {snowSoft:true, snowSeats:Float32Array.from(seats)}); model.add(leaves); w.scene.add(planting);
    const stands = (x, turn, size) => new T.Matrix4().compose(new T.Vector3(x, 0, 0), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), turn), new T.Vector3(size, size, size)), places = [stands(10, 0, 1), stands(20, 0.7, 1.5)];
    const handle = dressPlant(T, model, {snow:snowOf(0.25), cell:0.08, copies:40, into:planting}); handle.lay(0, places);
    assert.deepEqual(model.children, [leaves], 'the model itself gets nothing'); const shown = planting.children.filter(m => m.visible), [body] = shown; assert.equal(shown.length, 1); assert.ok(body.isInstancedMesh); assert.equal(body.count, 2);
    const m = new T.Matrix4(), {snowWay:way, snowTurn:turn} = body.geometry.attributes, v = new T.Vector3(); body.getMatrixAt(1, m); m.elements.forEach((e, i) => assert.ok(Math.abs(e - places[1].elements[i]) < 1e-6)); m.setPosition(0, 0, 0);
    const [c, up, s] = [turn.getX(1), turn.getY(1), turn.getZ(1)];
    for (let i = 0; i < way.count; i++) {        // (what the shader does with the three numbers is what the matrix does)
        v.fromBufferAttribute(way, i).add({x:0.02, y:0, z:-0.01}); const [x, y, z] = [v.x * c + v.z * s, v.y * up, v.z * c - v.x * s]; v.applyMatrix4(m); assert.ok(Math.hypot(v.x - x, v.y - y, v.z - z) < 1e-6);
    }
    const shader = shaderOf(w, body, {lit:true}); assert.deepEqual(faults({shader}), []); assert.match(shader.vertex, /snowTurn/);
    handle.lay(0, []); assert.equal(body.count, 0); handle.dispose(); assert.equal(planting.children.length, 0); w.dispose();
});

test('nothing lies on a trunk that names its places and has none', () => {
    const root = plant({centres:true}), trunk = root.children[0], of = () => { const handle = dressPlant(T, root, {snow:snowOf(0.25)}), n = handle.meshes.filter(m => m.name === 'snow ridges').length; handle.dispose(); return n; };
    assert.ok(of() > 0);
    trunk.userData.snowSeats = () => new Float32Array(0); assert.equal(of(), 0);
});

test('a fence wears a ridge on every rail and a cap on every post, and a wide table none', () => {
    const fence = new T.Group(), wood = new T.MeshStandardNodeMaterial(), put = (g, x, y, z, turn = 0) => { const m = new T.Mesh(g, wood); m.position.set(x, y, z); m.rotation.set(0.05, turn, 0, 'YXZ'); fence.add(m); };
    for (const x of [0, 2]) put(new T.CylinderGeometry(0.055, 0.065, 1.4, 10), x, 0.7, 0);
    put(new T.BoxGeometry(0.045, 0.1, 2.1), 1, 0.9, 0, Math.PI / 2);
    const wide = new T.Mesh(new T.BoxGeometry(1.2, 0.05, 1.2), wood); wide.position.set(6, 0.7, 0); fence.add(wide);
    const handle = dressPlant(T, fence, {snow:snowOf(0.25)}), ridges = handle.meshes.filter(m => m.name === 'snow ridges'), {position, snowWay, snowLie} = ridges[0].geometry.attributes;
    assert.equal(ridges.length, 1, 'one body for all'); let rail = 0, post = 0;
    for (let i = 0; i < position.count; i++) {
        const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)], h = snowWay.getY(i); assert.ok([x, y, z, h].every(Number.isFinite) && h >= 0);
        assert.ok(x < 2.2, 'the table is the business of the snow on the ground');
        if (y < 1.1) { rail = Math.max(rail, h); assert.ok(Math.abs(z) < 0.045, 'on the rail'); } else post = Math.max(post, h);
        if (snowLie.getY(i) === 0) assert.equal(h, 0);
    }
    assert.ok(rail > 0.02 && rail < 0.07, `the rail's ridge is ${rail} high`); assert.ok(post > 0.05 && post < 0.15, `a post's cap is ${post} high`);
    handle.dispose(); assert.equal(fence.children.length, 4);
});

test('without snow nothing is built or drawn, and it comes with the first flakes', () => {
    const root = plant(), snow = snowOf(0), handle = dressPlant(T, root, {snow});
    assert.equal(handle.meshes.length, 0); assert.equal(root.children.filter(m => m.visible).length, 2);
    snow.uniforms.depth.value = 0.03; handle.update(); assert.ok(handle.meshes.length >= 2 && handle.meshes.every(m => m.visible));
    snow.uniforms.depth.value = 0; handle.update(); assert.ok(handle.meshes.every(m => !m.visible));
    handle.dispose();
});

test('a bare tree gets ridges on its wood, and the shaders read nothing before it is written', async () => {
    const w = await makeWorld('earth');
    for (const kind of [{cards:false, centres:true}, {cards:true}]) {
        const root = plant(kind), snow = snowOf(0.2), handle = dressPlant(T, root, {snow}), shaders = {};
        w.scene.add(root); root.updateMatrixWorld(true);
        assert.ok(handle.meshes.some(m => m.name === 'snow ridges'));
        root.traverse(o => { if (o.isMesh) shaders[o.name || o.type + o.id] = shaderOf(w, o, {lit:true}); });
        assert.deepEqual(faults(shaders), []);
        for (const [name, s] of Object.entries(shaders)) if (name.startsWith('snow')) { assert.deepEqual(s.textures.filter(t => t !== 'DFG_LUT' && t !== 'without a name'), [], name); assert.match(s.fragment, /discard/); }
        handle.dispose(); root.removeFromParent();
    }
    w.dispose();
});

test('a loaf rides on every branch: thicker than a twig, on its upper side, a knob at the end, nothing on steep wood', () => {
    const root = plant({cards:false, centres:true}), handle = dressPlant(T, root, {snow:snowOf(0.25)}), ridges = handle.meshes.find(m => m.name === 'snow ridges');
    const {position, snowWay, normal, snowLie, aStemCenter, sway} = ridges.geometry.attributes; assert.ok(sway && aStemCenter && snowLie);
    let most = 0, above = 0, trunk = 0;
    for (let i = 0; i < position.count; i++) {
        const way = [snowWay.getX(i), snowWay.getY(i), snowWay.getZ(i)]; for (const v of [...way, normal.getX(i), normal.getY(i), normal.getZ(i)]) assert.ok(Number.isFinite(v));
        const height = position.getY(i) + way[1] - aStemCenter.getY(i); most = Math.max(most, height); if (height > 0) above++;
        if (Math.hypot(aStemCenter.getX(i), aStemCenter.getZ(i)) < 1e-6 && aStemCenter.getY(i) < 0.5) trunk = Math.max(trunk, Math.hypot(...way));
    }
    assert.ok(most > 0.03 && most < 0.12, `${most} m over the middle of the branch`); assert.ok(above / position.count > 0.7); assert.ok(trunk < 0.002, 'the upright trunk carries none');
    for (const i of ridges.geometry.index.array) assert.ok(i < position.count);
    handle.dispose();
});

test('the wood of a dressed plant is no floor for the snow on the ground, and its leaves keep their outline', () => {
    const map = new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(200), 16, 16), root = plant({map}), [wood, leaves] = root.children, before = leaves.material.colorNode;
    const handle = dressPlant(T, root, {snow:snowOf(0.1)});
    assert.ok(wood.userData.snowSoft, 'crown, not floor'); assert.ok(!leaves.userData.snowSoft);
    assert.notEqual(leaves.material.colorNode, before); assert.equal(leaves.material.colorNode.nodeType ?? 'vec4', 'vec4', 'the alpha of the picture gets through');
    handle.dispose(); assert.equal(wood.userData.snowSoft, undefined); assert.equal(leaves.material.colorNode, before);
});

test('with the first flakes plants are built one at a time, the nearest first, in slices', () => {
    const snow = snowOf(0), camera = new T.PerspectiveCamera(), near = plant(), far = plant(); near.position.x = 3; far.position.x = 30; for (const o of [near, far, camera]) o.updateMatrixWorld(true);
    const handles = [far, near].map(o => dressPlant(T, o, {snow})); snow.uniforms.depth.value = 0.004;
    let frames = 0; while (!handles[1].built && frames++ < 3000) for (const h of handles) h.update(1 / 60, camera);
    assert.ok(handles[1].built && !handles[0].built, 'the nearer one is ready first'); assert.ok(frames > 1, 'not in one frame'); assert.ok(handles[1].meshes.every(m => m.visible) && handles[0].meshes.every(m => !m.visible));
    while (!handles[0].built && frames++ < 6000) for (const h of handles) h.update(1 / 60, camera);
    assert.ok(handles[0].built); for (const h of handles) h.dispose();
});
