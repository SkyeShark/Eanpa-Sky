import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {makeSnowField} from '../engine/snow_field.js';
import {dressPlant} from '../engine/snow_on_plants.js';
import {snowShading} from '../engine/snow_shading.js';

// Around a stem the snow lies a little lower than beside it: a shallow well, never a hood.
const DEEP = 0.25, all = [];
/** A stem that widens toward the ground, as many do: 0.45 m at its foot, 0.17 m at 40 cm. */
const stem = () => {
    const line = [[0.45, -0.02], [0.42, 0.05], [0.27, 0.15], [0.22, 0.25], [0.17, 0.4], [0.15, 1.2], [0.13, 3], [0.001, 3.01]], g = new T.LatheGeometry(line.map(([x, y]) => new T.Vector2(x, y)), 56);
    const mesh = new T.Mesh(g, new T.MeshStandardNodeMaterial({name:'bark'})), tree = new T.Group(); tree.add(mesh); return tree;
};
const after = async (things, prepare = () => {}) => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 200), cpu = new Cpu(); scene.add(new T.Mesh(new T.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()), ...things); prepare(things);
    camera.position.set(2, 1.8, 2); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true); const field = makeSnowField(T, {scene, radius:8, resolution:512, nearResolution:256}); cpu.floorY = () => field.uniforms.floorY.value;
    field.set(DEEP); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; } all.push(field);
    return (x, z) => { const p = cpu.picture(field.pictures.cover.texture), {center, span} = field.uniforms, i = Math.floor(((x - center.value.x) / span.value + 0.5) * p.w), j = Math.floor(((z - center.value.y) / span.value + 0.5) * p.w); return p.d[(j * p.w + i) * p.c]; };
};
const round = (at, r) => { let sum = 0; for (let i = 0; i < 16; i++) sum += at(Math.cos(i * 0.3927) * r, Math.sin(i * 0.3927) * r); return sum / 16; };

test('around a stem lies a shallow well, and farther off nothing has changed', async () => {
    const snow = {uniforms:{depth:T.uniform(DEEP)}, shading:snowShading(T)}, open = await after([]), beside = await after([stem()], ([tree]) => dressPlant(T, tree, {snow})), part = r => round(beside, r) / round(open, r);
    assert.ok(part(0.5) < 0.8 && part(0.5) > 0.35, `${part(0.5).toFixed(2)} of the snow at its bark`); assert.ok(Math.abs(part(2) - 1) < 0.02, `${part(2).toFixed(2)} two metres off`);
    let last = 0; for (let r = 0.45; r <= 1.6; r += 0.05) { const now = part(r); assert.ok(now > last - 0.03, 'it only rises outward'); last = now; }
});

test('leaves that wear the material of a stem and are drawn before it do not take its well away', async () => {
    const tree = stem(), [wood] = tree.children, tuft = new T.Mesh(new T.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2).translate(3, 2, 0), wood.material); tuft.userData.snowSoft = true; wood.userData.snowSoft = 'wood';
    const open = await after([]), beside = await after([tuft, tree]), part = round(beside, 0.5) / round(open, 0.5); assert.ok(part < 0.8 && part > 0.35, `${part.toFixed(2)} of the snow at its bark`);
});

test('a crown that begins high above the ground digs no well below its boughs', async () => {
    const bough = new T.Group(), wood = new T.Mesh(new T.CylinderGeometry(0.06, 0.06, 4, 8).rotateZ(Math.PI / 2).translate(0, 2, 0), new T.MeshStandardNodeMaterial()); wood.userData.snowSoft = 'wood'; bough.add(wood);
    const open = await after([]), below = await after([bough]); assert.ok(below(0.5, 0) / open(0.5, 0) > 0.72, `${(below(0.5, 0) / open(0.5, 0)).toFixed(2)}`); for (const field of all) field.dispose();
});

test('the raised snow on plain wood lies on the back of a bough, not around the foot of a stem', () => {
    const snow = {uniforms:{depth:T.uniform(DEEP)}, shading:snowShading(T)}, tree = stem(), bough = new T.Mesh(new T.CylinderGeometry(0.08, 0.08, 2, 10, 6).rotateZ(Math.PI / 2 - 0.3).translate(1, 2, 0), new T.MeshStandardNodeMaterial()); tree.add(bough);
    const handle = dressPlant(T, tree, {snow}), shells = handle.meshes.filter(m => m.name === 'snow ridges'), cpu = new Cpu(), camera = new T.PerspectiveCamera(); camera.position.set(0, 2, 5); camera.updateMatrixWorld(true); cpu.camera = camera; tree.updateMatrixWorld(true); assert.equal(shells.length, 2);
    // how far its own vertex shader lifts every corner off the wood
    const back = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    const lifted = mesh => { const c = cpu.corners(mesh, camera), {position:p} = mesh.geometry.attributes, o = c.at.builtinClipSpace[0], out = []; for (let i = 0; i < p.count; i++) { const v = new T.Vector4(...[0, 1, 2, 3].map(k => c.all[i * c.width + o + k])).applyMatrix4(back).divideScalar(1); out.push([p.getY(i), new T.Vector3(v.x / v.w, v.y / v.w, v.z / v.w).distanceTo(new T.Vector3().fromBufferAttribute(p, i))]); } return out; };
    const [low, high] = [shells.find(m => m.geometry.attributes.position.count > 200), shells.find(m => m.geometry.attributes.position.count < 200)].map(m => lifted(m));
    for (const [y, by] of low) if (y > 0.2 && y < 1) assert.ok(by < 0.012, `${(by * 100).toFixed(1)} cm of snow stand out from the stem at ${y.toFixed(2)} m`); assert.ok(Math.max(...high.map(([, by]) => by)) > 0.03, 'and on the bough there is some'); handle.dispose();
});

test('the grain of snow on a plant runs no way in particular, on a steep flank either: no folds like those of a cloth', () => {
    // two faces, upright, 40 cm wide and high; without snow both rest on one line, as the flank of a loaf does
    const g = new T.BufferGeometry(), put = (name, each, list) => g.setAttribute(name, new T.Float32BufferAttribute(list, each)), corners = [[-0.2, 0], [0.2, 0], [0.2, 0.4], [-0.2, 0.4]];
    put('position', 3, corners.flatMap(([x]) => [x + 3.1, 1, 2.3])); put('snowWay', 3, corners.flatMap(([, y]) => [0, y, 0])); put('normal', 3, corners.flatMap(() => [0, 0, 1])); put('snowLie', 4, corners.flatMap(() => [0.1, 1, 1, 1])); g.setIndex([0, 1, 2, 0, 2, 3]);
    const root = new T.Group(), leaves = new T.Mesh(new T.PlaneGeometry(0.4, 0.4).rotateX(-1.4).translate(0, 2, 0), new T.MeshStandardNodeMaterial({alphaTest:0.4})); root.add(leaves);
    const handle = dressPlant(T, root, {snow:{uniforms:{depth:T.uniform(0.25)}, shading:snowShading(T)}, cell:0.05}), {material} = handle.meshes[0], mesh = new T.Mesh(g, material); mesh.updateMatrixWorld(true);
    const cpu = new Cpu(), camera = new T.PerspectiveCamera(20, 1, 0.1, 20), side = 96, sun = new T.DirectionalLight(0xffffff, 3), into = {d:new Float32Array(side * side * 4), w:side, h:side, c:4, type:T.FloatType}; camera.position.set(3.1, 1.2, 3.2); camera.lookAt(3.1, 1.2, 2.3); camera.updateMatrixWorld(true); camera.updateProjectionMatrix();
    sun.position.set(5, 4, 3); sun.updateMatrixWorld(true); sun.target.updateMatrixWorld(true); cpu.camera = camera; cpu.wide = cpu.tall = side; cpu.mesh(mesh, camera, into, {world:{lit:true, lights:[sun], scene:new T.Scene(), camera}});
    let across = 0, down = 0, n = 0; const at = (x, y) => into.d[(y * side + x) * 4 + 1]; for (let y = 12; y < side - 12; y++) for (let x = 12; x < side - 12; x++) { across += Math.abs(at(x + 1, y) - at(x, y)); down += Math.abs(at(x, y + 1) - at(x, y)); n++; }
    assert.ok(across / n > 1e-4, 'there is some grain'); assert.ok(down / across > 0.5 && down / across < 2, `${(down / across).toFixed(2)} as much up and down as sideways`); handle.dispose();
});
