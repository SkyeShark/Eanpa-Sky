import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {capBuilding} from '../engine/snow_caps.js';

// Snow on what is built, seen from farther off: a lid on every level top and a rounded rim along its free edges.
const box = (group, w, h, d, x, y, z) => { const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardNodeMaterial()); mesh.position.set(x, y, z); group.add(mesh); return mesh; };
const capped = (fill, deep = 0.25) => { const group = new T.Group(), depth = T.uniform(deep); fill(group); const caps = capBuilding(T, group, {snow:{uniforms:{depth}}}); caps.update(); return {caps, depth, group}; };
/** what the vertex stage makes of a corner at this depth */
const placed = (g, i, deep) => { const p = g.attributes.position, s = g.attributes.capSide, r = g.attributes.capRow, d = Math.min(deep, s.getW(i)), reach = r.getX(i) < 0 ? -Math.min(s.getZ(i), 1.2) : r.getX(i) * Math.min(d * 0.2, 0.045) + r.getY(i) * Math.min(d * 0.7, s.getZ(i) * 0.6); return [p.getX(i) + s.getX(i) * reach, p.getY(i) + (r.getZ(i) < 0.001 ? -0.012 : r.getZ(i) * d), p.getZ(i) + s.getY(i) * reach]; };
const bodyOf = ({caps}, deep = 0.25) => { const g = caps.meshes[0].geometry; return {g, at:Array.from({length:g.attributes.position.count}, (_, i) => placed(g, i, deep)), index:[...g.index.array]}; };

test('a wall wears a closed lid of snow with a round rim, as high as the snow is deep', () => {
    const {at, index, g} = bodyOf(capped(group => box(group, 6, 3, 0.8, 0, 1.5, 0))), ys = at.map(p => p[1]);
    assert.ok(Math.abs(Math.max(...ys) - 3.25) < 1e-6, 'as high as the snow is deep'); assert.ok(Math.min(...ys) > 2.98, 'and nothing hangs down the wall');
    for (const [x, , z] of at) assert.ok(Math.abs(x) < 3 + 0.1 && Math.abs(z) < 0.4 + 0.1, 'it overhangs by a finger at most');
    // closed: every edge of the body belongs to two faces, but for its lower border, which lies hidden on the wall
    const spot = p => p.map(v => Math.round(v * 200)).join(), edges = new Map(); for (let t = 0; t < index.length; t += 3) for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) { const a = spot(at[index[t + i]]), b = spot(at[index[t + j]]); if (a === b) continue; const k = a < b ? a + '|' + b : b + '|' + a; edges.set(k, (edges.get(k) ?? 0) + 1); }
    const open = [...edges].filter(([, n]) => n === 1).map(([k]) => k.split('|').map(q => q.split(',').map(v => v / 200))); const high = open.filter(([a, b]) => Math.min(a[1], b[1]) > 3.02);
    // (along a side the lid has one long edge and the rim several short ones on the same line)
    for (const [a, b] of high) assert.ok(a[1] > 3.24 && b[1] > 3.24 && (Math.abs(a[0] - b[0]) < 0.02 || Math.abs(a[2] - b[2]) < 0.02), `open at ${a} to ${b}`);
    // and all of it looks up or out
    const v = i => new T.Vector3(...at[i]), n = new T.Vector3(), e = new T.Vector3(); for (let t = 0; t < index.length; t += 3) { const [a, b, c] = [v(index[t]), v(index[t + 1]), v(index[t + 2])]; n.subVectors(b, a).cross(e.subVectors(c, a)); if (n.length() < 1e-6) continue; n.normalize(); const m = a.add(b).add(c).divideScalar(3); assert.ok(n.y > 0.05 || n.x * m.x + n.z * m.z > 0 || m.y < 3.03, `faces inward at ${m.toArray()}`); }
    assert.ok(g.index.count / 3 < 400);
});

test('no caps on what is narrower than a hand, under a roof, or on stairs', () => {
    assert.equal(capped(group => box(group, 4, 1, 0.08, 0, 0.5, 0)).caps.meshes.length, 0, 'a board on edge');
    const hut = bodyOf(capped(group => { box(group, 4, 0.2, 4, 0, 0.1, 0); box(group, 5, 0.2, 5, 0, 3, 0); })); assert.ok(hut.at.every(p => p[1] > 3), 'the floor below stays bare');
    assert.equal(capped(group => { box(group, 4, 1, 2, 0, 0.5, 0).userData.noSnowCap = true; }).caps.meshes.length, 0);
});

test('where a wall rises beside it the snow lies against it, without a gap', () => {
    // a yard whose floor ends at the wall, as a mesh of its own
    const {at} = bodyOf(capped(group => { box(group, 4, 1, 4, 0, 0.5, 0); box(group, 0.6, 3, 4, 2.3, 1.5, 0); })), lid = at.filter(p => Math.abs(p[1] - 1.25) < 1e-6);
    assert.ok(Math.max(...lid.map(p => p[0])) > 1.995, 'it reaches the wall'); assert.ok(Math.min(...lid.map(p => p[0])) < -1.8 && Math.min(...lid.map(p => p[0])) > -1.9, 'and is round on the free side'); assert.ok(Math.max(...at.map(p => p[0])) < 2.65, 'not through it');
});

test('where only a part of an edge is free, lid and rim still share one line: no slit between them', () => {
    // a long wall whose top consists of two pieces, and a roof over one of them: there its edge is not free
    const {at, index} = bodyOf(capped(group => { const g = new T.PlaneGeometry(8, 0.9, 2, 1).rotateX(-Math.PI / 2); group.add(new T.Mesh(g, new T.MeshStandardNodeMaterial())); box(group, 4, 0.2, 3, 2, 1.6, 0); }));
    // every point of the rim's inner border lies on an edge of the lid (both are as high as the snow is deep)
    const high = 0.25, lid = [], seen = new Set(), key = p => p.map(v => Math.round(v * 1000)).join(); for (let t = 0; t < index.length; t += 3) { const q = [0, 1, 2].map(k => at[index[t + k]]); if (q.every(p => Math.abs(p[1] - high) < 1e-6)) lid.push(q); }
    const flat = (p, a, b, c) => { const area = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]); if (Math.abs(area) < 1e-9) return false; const v = ((p[0] - a[0]) * (c[2] - a[2]) - (p[2] - a[2]) * (c[0] - a[0])) / area, w = ((b[0] - a[0]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[0] - a[0])) / area; return v > -1e-3 && w > -1e-3 && v + w < 1.001; };
    // (looked at from above in steps of a centimetre, as far as the rim is level: there is snow everywhere)
    let holes = 0, asked = 0; for (let x = -3.8; x < -0.3; x += 0.05) for (let z = -0.26; z <= 0.26; z += 0.01) { asked++; if (!lid.some(([a, b, c]) => flat([x, 0, z], a, b, c))) holes++; } assert.ok(asked > 1000 && holes === 0, `${holes} of ${asked} places are bare`);
});

test('on a rail with rounded edges, level or aslant, the lid stays inside of its round rim: no flat plate stands out over it', () => {
    for (const tilt of [0, 0.55]) {
        const s = new T.Shape(), a = 0.22, b = 0.02, c = 0.007; [[-a, 0], [a, 0], [a, 0.3 - c], [a - b, 0.3], [-a + b, 0.3], [-a, 0.3 - c]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
        const rail = new T.Mesh(new T.ExtrudeGeometry(s, {depth:9, bevelEnabled:false}), new T.MeshStandardNodeMaterial()); rail.rotation.x = -tilt; const {g, at} = bodyOf(capped(group => group.add(rail))), r = g.attributes.capRow, lid = at.filter((_, i) => r.getX(i) < -0.5);
        assert.ok(lid.length > 8, `${lid.length} corners`); const out = Math.max(...lid.map(p => Math.abs(p[0]))), most = Math.max(...at.map(p => Math.abs(p[0])));
        assert.ok(out < 0.13, `its lid reaches ${out.toFixed(3)} m to the side, the rail 0.22`); assert.ok(most > 0.22 && most < 0.29, 'and the round rim hangs over a little');
    }
});

test('copies, turned and moved groups: the caps lie where the things stand', () => {
    const {caps, group} = capped(g => { const walls = new T.InstancedMesh(new T.BoxGeometry(2, 2, 1), new T.MeshStandardNodeMaterial(), 3); for (let i = 0; i < 3; i++) walls.setMatrixAt(i, new T.Matrix4().makeRotationY(i * 0.5).setPosition(i * 5, 1, 0)); g.add(walls); g.position.set(10, 4, -3); g.rotation.y = 0.7; });
    const {at} = bodyOf({caps}); for (let i = 0; i < 3; i++) assert.ok(at.some(p => Math.hypot(p[0] - i * 5, p[2]) < 1.2 && Math.abs(p[1] - 2.25) < 1e-6), `copy ${i}`); assert.equal(caps.meshes[0].parent, group);
});

test('the snow on a gate goes down with the gate; what is hidden or taken away takes its snow along, and a house that moves as a whole keeps all of it', () => {
    let gate, wall, shed; const {caps, depth, group} = capped(g => { wall = box(g, 6, 3, 0.8, 0, 1.5, 0); gate = box(g, 4, 3, 0.5, 6, 1.5, 0); shed = box(g, 2, 1, 2, 0, 0.5, 6); }), frame = () => { group.updateMatrixWorld(true); caps.update(0.016); };
    const drawn = m => m.visible && m.parent, area = (g, t) => { const [a, b, c] = [0, 1, 2].map(k => new T.Vector3(...placed(g, g.index.getX(t + k), 0.25))); return b.sub(a).cross(c.sub(a)).length(); };
    /** the highest snow above a place, wherever it is drawn */
    const high = (x, z) => { let top = -Infinity; group.updateMatrixWorld(true); for (const m of caps.meshes.filter(drawn)) for (let t = 0; t < m.geometry.index.count; t += 3) if (area(m.geometry, t) > 1e-6) for (let k = 0; k < 3; k++) { const p = new T.Vector3(...placed(m.geometry, m.geometry.index.getX(t + k), 0.25)).applyMatrix4(m.matrixWorld); if (Math.abs(p.x - x) < 1.2 && Math.abs(p.z - z) < 1.2) top = Math.max(top, p.y); } return top; };
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} instead of ${b}`); frame(); assert.equal(caps.meshes.length, 1, 'one body as long as nothing moves'); near(high(5, 0), 3.25);
    for (const down of [0.4, 2.2, 3.34]) { gate.position.y = 1.5 - down; frame(); near(high(5, 0), 3.25 - down); near(high(-1.5, 0), 3.25); }
    assert.equal(caps.meshes.length, 2); gate.position.y = 1.5; frame(); near(high(5, 0), 3.25);
    wall.visible = false; frame(); assert.equal(high(-1.5, 0), -Infinity, 'hidden with its wall'); wall.visible = true; frame(); near(high(-1.5, 0), 3.25);
    group.remove(shed); frame(); assert.equal(high(0, 6), -Infinity, 'gone with the shed'); const many = caps.meshes.length;
    group.position.set(40, 2, -7); group.rotation.y = 0.4; frame(); assert.equal(caps.meshes.length, many, 'a house that moves as a whole needs no new bodies'); group.position.set(0, 0, 0); group.rotation.y = 0; frame(); near(high(5, 0), 3.25);
    depth.value = 0; caps.update(0.016); assert.ok(caps.meshes.every(m => !m.visible), 'without snow none of them is there'); depth.value = 0.25; frame(); near(high(5, 0), 3.25); caps.dispose(); assert.equal(caps.meshes.length, 0);
    assert.ok(!group.children.some(o => /snow/.test(o.name)));
});

test('it is built in slices by the first snow, hidden without snow, and gone when it is put away', () => {
    const {caps, depth, group} = capped(g => { for (let i = 0; i < 40; i++) box(g, 3, 2, 1, i * 4, 1, 0); }, 0); assert.equal(caps.built, false); assert.equal(caps.early.length, 1, 'one corner stands ready for the compiler');
    depth.value = 0.03; let turns = 0; while (!caps.built && turns++ < 500) caps.update(1 / 60); assert.ok(caps.built); assert.equal(caps.meshes[0].visible, true); depth.value = 0; caps.update(1 / 60); assert.equal(caps.meshes[0].visible, false);
    caps.dispose(); assert.equal(group.children.filter(o => o.userData.snowSurface).length, 0);
});

test('as part of the weather\'s snow: made once, compiled ahead, drawn beyond the sheet, put away with it', async () => {
    const w = await makeWorld('earth'), {snow} = w.weather, house = new T.Group(); box(house, 6, 3, 1, 40, 1.5, 0); w.scene.add(house);
    const caps = snow.capBuilding(house); assert.equal(snow.capBuilding(house), caps, 'one is enough'); assert.ok(snow.meshes().includes(caps.early[0]));
    snow.thaw = 0; snow.set(0.25); w.weather.update(1, w.camera); assert.ok(caps.built && caps.meshes[0].visible); assert.equal(snow.stats.buildings[0].triangles, caps.stats.triangles);
    const shader = shaderOf(w, caps.meshes[0], {lit:true}); assert.deepEqual(faults({caps:shader}), []); assert.ok(/discard/.test(shader.fragment), 'it gives way to the sheet around the viewer');
    assert.ok((shader.fragment.match(/: texture_/g) ?? []).length <= 16); snow.dispose(); assert.equal(house.children.length, 1); w.dispose?.();
});
