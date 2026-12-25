import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from '../vendor/three/three.core.js';
import {createVegetationCollisionStreamer, setCollisionTemplate, stemsOf} from '../src/vegetation_collision.js';

const file = name => { const b = readFileSync(new URL(`../assets/vegetation/${name}`, import.meta.url)), size = b.readUInt32LE(12); return {json:JSON.parse(b.subarray(20, 20 + size)), bytes:b.subarray(28 + size)}; };
/** the wood of a level of the plant file, as the loader would build it */
const level = ({json, bytes}, name) => {
    const group = new T.Group(), read = i => {
        const a = json.accessors[i], v = json.bufferViews[a.bufferView], Kind = {5121:Uint8Array, 5123:Uint16Array, 5125:Uint32Array, 5126:Float32Array}[a.componentType], each = {SCALAR:1, VEC2:2, VEC3:3, VEC4:4}[a.type], from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
        return new T.BufferAttribute(new Kind(bytes.buffer.slice(bytes.byteOffset + from, bytes.byteOffset + from + a.count * each * Kind.BYTES_PER_ELEMENT)), each);
    };
    for (const i of json.nodes.find(n => n.name === name).children) for (const p of json.meshes[json.nodes[i].mesh].primitives) {
        const m = json.materials[p.material], g = new T.BufferGeometry().setAttribute('position', read(p.attributes.POSITION)).setIndex(read(p.indices));
        const mesh = new T.Mesh(g, new T.MeshStandardMaterial({name:m.name, alphaTest:m.alphaMode === 'MASK' ? m.alphaCutoff : 0}));
        mesh.userData.snowSoft = !!m.extensions?.KHR_materials_diffuse_transmission; group.add(mesh);
    }
    return group;
};
const none = new T.Matrix4();

test('a stem and a limb are found by cutting through the wood, leaves are not', () => {
    const wood = new T.MeshStandardMaterial(), group = new T.Group(), stem = new T.Mesh(new T.CylinderGeometry(0.2, 0.3, 6, 12).translate(0, 3, 0), wood), limb = new T.Mesh(new T.CylinderGeometry(0.1, 0.1, 3, 8).translate(0, 1.5, 0), wood);
    limb.position.set(0.9, 0.8, 0); const leaves = new T.Mesh(new T.SphereGeometry(2, 8, 6).translate(0, 1.5, 0), new T.MeshStandardMaterial({alphaTest:0.4})); group.add(stem, limb, leaves); group.updateMatrixWorld(true);
    const found = stemsOf(T, group, none); assert.ok(found.every(c => c.slice(0, 7).every(Number.isFinite)));
    const near = (x, r) => found.filter(c => Math.hypot(c[3] - x, c[5]) < 0.05 && Math.abs(c[6] - r) < 0.06).length;
    assert.equal(near(0, 0.27), 6, 'the stem from the ground to 2.4 m'); assert.ok(near(0.9, 0.1) >= 3, 'the limb where it begins'); assert.equal(found.length, 6 + near(0.9, 0.1));
});

test('the desert plants stop a player at their stems and let him pass beside them', () => {
    for (const [name, plant, widest] of [['saguaro.glb', 'saguaro_grown', 0.5], ['saguaro.glb', 'saguaro_young', 0.4], ['joshua_tree.glb', 'joshua_tree_grown', 0.45], ['joshua_tree.glb', 'joshua_tree_young', 0.45]]) {
        const from = file(name), levels = [0, 1, 2, 3].map(i => from.json.nodes.some(n => n.name === `${plant}_LOD${i}`)); assert.deepEqual(levels, [true, true, true, true], `${plant} has all its levels`);
        const stems = stemsOf(T, level(from, `${plant}_LOD2`), none), foot = stems.filter(c => c[1] < 0.1);
        assert.ok(foot.length >= 1 && foot.length <= 3, `${plant}: ${foot.length} stems at the ground`); assert.ok(foot.some(c => Math.hypot(c[0], c[2]) < 0.35 && c[6] > 0.06 && c[6] < widest), `${plant}: ${foot[0]}`);
        setCollisionTemplate(plant, stems); const streamer = createVegetationCollisionStreamer(); streamer.registerSpecies(plant, [{id:0, x:10, y:0, z:-4, scale:1, yaw:0.7}]);
        const walk = side => { const at = new T.Vector3(10 + side, 1.82, 0); for (let i = 0; i < 80; i++) { const before = at.clone(); at.z -= 0.1; streamer.refresh(at, i * 0.05, true); streamer.resolve(at, before, i * 0.05, 1.82); } return at; };
        const straight = walk(0); assert.ok(straight.z > -4.2 || Math.abs(straight.x - 10) > 0.3, `${plant}: he walks through the stem`); assert.ok(Math.abs(walk(3.2).z + 8) < 0.05, `${plant}: nothing stands three metres beside it`);
        streamer.dispose();
    }
});
