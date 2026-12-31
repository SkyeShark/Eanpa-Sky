import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {makeSnowField} from '../engine/snow_field.js';
import {makeSnowSurface} from '../engine/snow_surface.js';
import {snowShading} from '../engine/snow_shading.js';
import {diskLoader} from './fixtures/real-plants.mjs';

// Snow on a wall with ribs, whose foot is a slanted plinth and whose top is bevelled: seven metres high, half a metre between one level
// and the next. All passes, the outline, the strips and the net are computed here as the graphics card computes them.
const DEEP = 0.25;
/** a stretch of wall from x0 to x1 that stands out so far */
const panel = (x0, x1, out, top) => {
    const s = new T.Shape(); [[0, 0], [out, 0], [out, 0.84], [out - 0.65, 1.81], [out - 0.65, top - 0.4], [out - 0.82, top], [0, top]].forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
    const half = new T.ExtrudeGeometry(s, {depth:x1 - x0, bevelEnabled:false}).rotateY(-Math.PI / 2).translate(x1, 0, 0), other = half.clone().rotateY(Math.PI).translate(x0 + x1, 0, 0); return [half, other];
};
const wall = () => {
    const g = new T.Group(), stone = new T.MeshStandardNodeMaterial({side:T.DoubleSide});
    // (off the round numbers, as a wall in a scene stands)
    for (let i = -3; i < 3; i++) { const x = i * 2.13 + 0.317; for (const [a, b, out, top] of [[0, 0.48, 1.62, 6.84], [0.48, 0.96, 1.95, 6.84], [0.96, 1.44, 1.62, 6.84], [1.44, 2.13, 1.33, 6.65]]) for (const half of panel(x + a, x + b, out, top)) g.add(new T.Mesh(half, stone)); }
    g.position.z = -3.41; return g;
};
const snowOver = async (thing, {deep = DEEP, eye = [0.3, 1.82, 0]} = {}) => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(120, 1, 0.1, 500), cpu = new Cpu(), shading = snowShading(T);
    scene.add(new T.Mesh(new T.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()), thing); camera.position.set(...eye); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const field = makeSnowField(T, {scene, radius:14, resolution:768, nearResolution:256}), surface = makeSnowSurface(T, {field, shading, quality:{cell:0.05, side:12, levels:4}}); cpu.floorY = () => field.uniforms.floorY.value;
    field.set(deep); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; }
    // (every strip and square is asked for, also what lies behind the viewer)
    const over = camera.clone(); over.position.y += 40; over.up.set(0, 0, -1); over.lookAt(over.position.x, 0, over.position.z); over.updateMatrixWorld(true); surface.update(over);
    return {field, surface, cpu, camera, at(name, x, z, c = 0) { const p = cpu.picture(field.pictures[name].texture), {center, span} = field.uniforms, i = Math.floor(((x - center.value.x) / span.value + 0.5) * p.w), j = Math.floor(((z - center.value.y) / span.value + 0.5) * p.w); return p.d[(j * p.w + i) * p.c + c]; }};
};
const SPOTS = [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2], [0.45, 0.45], [0.1, 0.45], [0.45, 0.1], [0.85, 0.08], [0.08, 0.85], [0.07, 0.07]];
/** The triangles of a mesh that are drawn and taller than `most`: its own pixel shader is asked at ten places of each. (`few`: so many of
 *  them may be there: at its ends, where a cell still lies on the snow of either level.) */
const tall = ({cpu, camera, at:picture, field}, mesh, most, few = 0) => {
    // (what dives under the snow, at the end of an edge, nobody sees)
    const hidden = p => { const [x, y, z] = [0, 1, 2].map(k => (p[0][k] + p[1][k] + p[2][k]) / 3); return y < picture('ground', x, z) + field.uniforms.floorY.value + picture('cover', x, z) - 0.02; };
    const c = cpu.corners(mesh, camera), f = c.program.fragment, W = c.width, a = c.all, y = c.at.v_positionWorld[0], whole = c.at.vSnowWhole[0], names = f.inputs.filter(i => !i.builtin).map(i => ({o:c.at[i.name][0], n:i.n})), found = []; let drawn = 0;
    for (let i = 0; i < c.many; i++) for (let t = 0; t < c.index.length; t += 3) {
        const v = [0, 1, 2].map(k => (i * c.n + c.index[t + k]) * W); if (v.some(o => !(a[o + whole] > 0))) continue; drawn++;
        const p = v.map(o => [a[o + y], a[o + y + 1], a[o + y + 2]]), high = Math.max(...p.map(q => q[1])) - Math.min(...p.map(q => q[1])), wide = Math.max(...[0, 1, 2].map(k => Math.hypot(p[k][0] - p[(k + 1) % 3][0], p[k][2] - p[(k + 1) % 3][2])));
        if (!(high > most(wide))) continue; const e = new T.Triangle(...p.map(q => new T.Vector3(...q))); if (e.getArea() < 1e-5 || hidden(p)) continue;
        const at = (o, s, t1) => a[v[0] + o] * (1 - s - t1) + a[v[1] + o] * s + a[v[2] + o] * t1;
        if (SPOTS.filter(([s, t1]) => { const args = []; for (const {o, n} of names) for (let j = 0; j < n; j++) args.push(at(o + j, s, t1)); for (const {o, n} of names) for (const [ds, dt] of [[0.02, 0], [0, 0.02]]) for (let j = 0; j < n; j++) args.push(at(o + j, s + ds, t1 + dt) - at(o + j, s, t1)); f.main(...args); return !f.gone; }).length > few) found.push(`${high.toFixed(2)} m at ${p[0].map(q => q.toFixed(2))}`);
    }
    return {found, drawn, strips:c.many};
};

test('nothing stands up along a wall with ribs, plinth and bevel: no strip and no cell of the net climbs from one level to the next', async () => {
    for (const deep of [DEEP, 0.1]) {
        const w = await snowOver(wall(), {deep}), strips = tall(w, w.surface.hem, () => deep * 1.05 + 0.13), net = tall(w, w.surface.mesh, wide => Math.max(0.7, 2.6 * wide + 0.12), 3);
        assert.ok(strips.drawn > 2000 && net.drawn > 50000, `${strips.drawn} and ${net.drawn} triangles are drawn`);
        assert.deepEqual(strips.found.slice(0, 5), [], `${strips.found.length} triangles of strips at ${deep} m`); assert.deepEqual(net.found.slice(0, 5), [], `${net.found.length} triangles of the net at ${deep} m`);
        w.surface.dispose(); w.field.dispose();
    }
});

test('a plinth too steep for snow carries none, up to its very edge, and nothing hangs in the air before it; the top and the ground do', async () => {
    const w = await snowOver(wall()), rib = 0.317 + 0.72, bay = 0.317 + 1.78;          // middle of a rib that stands out most, and of the wall between two
    for (const [x, out] of [[rib, 1.95], [bay, 1.33]]) {
        const foot = -3.41 + out;
        for (let d = 0.04; d < 0.6; d += 0.04) { const cover = w.at('cover', x, foot - d), over = w.at('ground', x, foot - d) - w.at('heights', x, foot - d); assert.ok(cover < 0.01, `${cover} m of snow ${d.toFixed(2)} m inside its edge`); assert.ok(over < 0.03, `the ground of the snow stands ${over} m before the plinth`); }
        // (nor does the paint: its picture says of such a flank that something lies above it, so a level facet in it wears no scrap of white)
        const over = d => w.at('paint', x, foot - d) - w.at('heights', x, foot - d) + 300; for (const d of [0.2, 0.3, 0.4]) assert.ok(over(d) > 0.4, `${over(d).toFixed(2)} on the plinth`); for (const d of [-0.5, -0.9]) assert.ok(over(d) < 0.1, `${over(d).toFixed(2)} on the ground`);
        assert.ok(w.at('cover', x, foot + 0.5) > 0.2, 'deep on the ground before it'); assert.ok(w.at('cover', x, -3.41) > 0.2, 'and on the wall');
        // up there it thins out before the bevel: ending at its full depth it would hang in the air, and from the ground one would look in below it
        const edge = foot - 0.82, near = w.at('cover', x, edge - 0.03), inside = w.at('cover', x, edge - 0.32); assert.ok(near < 0.09 && inside > 0.17, `${near} m at the edge, ${inside} m a foot inside`);
    }
    w.surface.dispose(); w.field.dispose();
});

test('the cover of a wall top is closed up to where it thins out: no gap between the net and the rim', async () => {
    const w = await snowOver(wall(), {eye:[0.3, 1.82, 0]}), into = {d:new Float32Array(400 * 400 * 4), w:400, h:400, c:4, type:T.FloatType}, eye = new T.OrthographicCamera(-2, 2, 2, -2, 0.1, 60); eye.up.set(0, 0, -1); eye.position.set(1, 30, -3.41); eye.lookAt(1, 0, -3.41); eye.coordinateSystem = T.WebGPUCoordinateSystem; eye.updateProjectionMatrix(); eye.updateMatrixWorld(true);
    const depth = new Float32Array(400 * 400).fill(1); for (const mesh of [w.surface.mesh, w.surface.hem]) w.cpu.mesh(mesh, eye, into, {depth});
    // wherever snow more than five centimetres deep lies, the sheet is seen from above
    let bare = 0, white = 0; for (let j = 0; j < 400; j++) for (let i = 0; i < 400; i++) { const x = 1 + (i + 0.5) / 100 - 2, z = -3.41 + (j + 0.5) / 100 - 2; if (w.at('heights', x, z) - 300 < 5 || Math.min(w.at('cover', x - 0.05, z), w.at('cover', x + 0.05, z), w.at('cover', x, z - 0.05), w.at('cover', x, z + 0.05), w.at('cover', x, z)) < 0.05) continue; white++; if (depth[j * 400 + i] === 1) bare++; }
    assert.ok(white > 20000, `${white}`); assert.ok(bare / white < 0.015, `${(bare / white * 100).toFixed(2)} % of it shows the wall`);
    w.surface.dispose(); w.field.dispose();
});

/** a terrace three metres high under a cornice, and stairs that rise along its right end from the ground to its level (they stand half a metre under that end); its front right corner is half a metre beside x, at z */
const terrace = (x, z) => {
    const g = new T.Group(), stone = new T.MeshStandardNodeMaterial(), box = (x0, x1, y0, y1, z0, z1) => { const m = new T.Mesh(new T.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), stone); m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); g.add(m); };
    box(-7, 0.5, 2.6, 3, -8, 0); box(-6.7, 0.2, 0, 2.6, -8, -0.3); for (let k = 0; k < 20; k++) box(0, 6, 0, 3 - k * 0.15, -8, -2 + (k + 1) * 0.224);
    g.position.set(x, 0, z); return g;
};
test('where a terrace grows level with the stairs beside it no notch is left in the snow, and the rim of the stairs runs straight in below the cornice', async () => {
    let bare = 0, turn = 0, rims = 0, holes = 0, seen = 0, leap = 0; const N = 300, wide = 1.8;
    for (const [x, z] of [[0.29, -3.387], [0.34, -3.44]]) {
        const thing = terrace(x, z), w = await snowOver(thing, {eye:[3, 4.2, -2.5]}), into = {d:new Float32Array(N * N * 4), w:N, h:N, c:4, type:T.FloatType}, depth = new Float32Array(N * N).fill(1), cx = x + 0.5, cz = z - 1.6;
        const eye = new T.OrthographicCamera(-wide / 2, wide / 2, wide / 2, -wide / 2, 0.1, 60); eye.up.set(0, 0, -1); eye.position.set(cx, 30, cz); eye.lookAt(cx, 0, cz); eye.coordinateSystem = T.WebGPUCoordinateSystem; eye.updateProjectionMatrix(); eye.updateMatrixWorld(true);
        // the end of the terrace's right edge from above: square centimetres that neither the net nor a strip covers
        for (const mesh of [w.surface.mesh, w.surface.hem]) w.cpu.mesh(mesh, eye, into, {depth});
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (depth[j * N + i] === 1 && w.at('cover', cx + ((i + 0.5) / N - 0.5) * wide, cz + ((j + 0.5) / N - 0.5) * wide) > 0.06) bare += (wide / N) ** 2 * 1e4;
        // the rim along the flank of the stairs: how far it turns from its way before it reaches the front of the terrace
        const {data, count} = w.field.hems; for (let i = 0; i < count; i++) { const q = data.subarray(i * 18, i * 18 + 18); if (q[14] < 0 || q[16] > 2.5 || Math.hypot(q[0] - x, q[1] - z) > 0.5) continue; rims++; for (const [a, b] of [[q[4], q[5]], [q[6], q[7]]]) turn = Math.max(turn, Math.abs(Math.atan2(b, a)) * 180 / Math.PI); }
        // the ground of the snow beside that edge, on the stairs: it grows level with the terrace evenly, not from one tread to the next
        for (let d = 0.3; d < 1.9; d += 0.05) leap = Math.max(leap, Math.abs(w.at('ground', x + 0.58, z - d) - w.at('ground', x + 0.58, z - d - 0.05)));
        // and from the stairs, close by: stone that lies lower than the snow before it is seen through a hole
        const side = new T.PerspectiveCamera(16, 1, 0.05, 60), M = 200, look = {d:new Float32Array(M * M * 4), w:M, h:M, c:4, type:T.FloatType}, near = new Float32Array(M * M).fill(1), q = new T.Vector3(), plain = new T.MeshBasicNodeMaterial();
        side.coordinateSystem = T.WebGPUCoordinateSystem; side.position.set(x + 2.6, 3.35, z + 1.7); side.lookAt(x + 0.5, 3, z - 1.4); side.updateProjectionMatrix(); side.updateMatrixWorld(true);
        for (const mesh of [w.surface.mesh, w.surface.hem]) w.cpu.mesh(mesh, side, look, {depth:near}); const snow = near.slice();
        thing.traverse(o => { if (o.isMesh) { const own = o.material; o.material = plain; w.cpu.mesh(o, side, look, {depth:near}); o.material = own; } });
        for (let i = 0; i < M * M; i++) { if (near[i] === snow[i]) continue; q.set((i % M + 0.5) / M * 2 - 1, 1 - (Math.floor(i / M) + 0.5) / M * 2, near[i]).unproject(side); seen++; if (q.y < w.at('ground', q.x + 0.12, q.z) + w.field.uniforms.floorY.value + w.at('cover', q.x + 0.12, q.z) - 0.03) holes++; }
        w.surface.dispose(); w.field.dispose();
    }
    assert.ok(leap < 0.2, `from one place to the next the ground beside the edge leaps by ${leap.toFixed(2)} m`); assert.ok(seen > 500 && holes < 12, `${holes} of ${seen} pixels of stone are seen through a hole`);
    assert.ok(bare < 16, `${bare.toFixed(0)} cm2 of stone show through the snow`); assert.ok(rims > 8 && turn < 16, `the rim of the stairs turns by ${turn.toFixed(0)} degrees`);
});

test('that corner is closed in thin snow and in deep snow too: no upright stone looks out where snow should lie against it', async () => {
    const M = 240, plain = new T.MeshBasicNodeMaterial(), x = 0.29, z = -3.387; for (const deep of [0.15, 0.45]) {
        const thing = terrace(x, z), w = await snowOver(thing, {deep, eye:[x + 2.4, 4.7, z + 0.6]}), side = new T.PerspectiveCamera(20, 1, 0.05, 60), look = {d:new Float32Array(M * M * 4), w:M, h:M, c:4, type:T.FloatType}, near = new Float32Array(M * M).fill(1), floor = w.field.uniforms.floorY.value;
        side.coordinateSystem = T.WebGPUCoordinateSystem; side.position.copy(w.camera.position); side.lookAt(x + 0.5, 3.2, z - 0.9); side.updateProjectionMatrix(); side.updateMatrixWorld(true); for (const mesh of [w.surface.mesh, w.surface.hem]) w.cpu.mesh(mesh, side, look, {depth:near}); const snow = near.slice(); thing.traverse(o => { if (o.isMesh) { const own = o.material; o.material = plain; w.cpu.mesh(o, side, look, {depth:near}); o.material = own; } });
        const back = new T.Matrix4().multiplyMatrices(side.projectionMatrix, side.matrixWorldInverse).invert(), p = new T.Vector3(), ray = new T.Raycaster(); let bare = 0, seen = 0;
        for (let i = 0; i < M * M; i++) { if (near[i] === snow[i]) continue; p.set((i % M + 0.5) / M * 2 - 1, 1 - (Math.floor(i / M) + 0.5) / M * 2, near[i]).applyMatrix4(back); if (Math.hypot(p.x - x - 0.5, p.z - z + 0.6) > 1.3) continue; ray.set(side.position, p.sub(side.position).normalize()); const [h] = ray.intersectObject(thing, true); if (!h) continue; seen++; const n = h.face.normal, q = h.point; if (n.y > 0.7) continue;
            // (this bit of stone, with nothing built above it, should lie under the snow before it)
            const fx = q.x + n.x * 0.08, fz = q.z + n.z * 0.08, lies = w.at('cover', fx, fz); if (lies > 0.05 && w.at('heights', fx, fz) + floor < q.y + 0.08 && q.y < w.at('ground', fx, fz) + floor + lies - 0.03) bare += (side.position.distanceTo(q) * 2 * Math.tan(10 * Math.PI / 180) / M * 100) ** 2; }
        assert.ok(seen > 100, `${seen} pixels of stone`); assert.ok(bare < 6, `${bare.toFixed(0)} square centimetres of bare upright stone in ${deep * 100} cm of snow`); w.surface.dispose(); w.field.dispose();
    }
});

test('under a cornice the snow lies up to the wall that carries it, and no trench runs along its foot; under a car it runs out as flat as snow lies', async () => {
    // (how high a strip along the ground stands so far behind the edge above it, as a share of the snow's depth)
    const behind = (w, far, pick) => {
        const mesh = w.surface.hem, c = w.cpu.corners(mesh, w.camera), W = c.width, y = c.at.v_positionWorld[0], h = mesh.geometry.attributes.hemEnds.data.array, all = [];
        for (let i = 0; i < c.many; i++) { const q = h.subarray(i * 18, i * 18 + 18); if (q[14] > 0 || !pick(q)) continue; let before = null, high = 0;          // (0: it ends before that)
            for (let v = 0; v < c.n; v += 2) { const o = (i * c.n + v) * W + y, d = (c.all[o] - q[0]) * q[4] + (c.all[o + 2] - q[1]) * q[5], up = c.all[o + 1]; if (before && (before[0] - far) * (d - far) <= 0 && before[0] !== d) { high = before[1] + (up - before[1]) * (far - before[0]) / (d - before[0]); break; } before = [d, up]; } all.push(high); }
        assert.ok(all.length > 8, `${all.length} strips`); return all.map(v => v / DEEP).sort((a, b) => a - b)[all.length >> 1];
    };
    const g = terrace(0.29, -3.387), w = await snowOver(g, {eye:[-2, 1.82, -1]}), front = q => Math.abs(q[5]) > 0.98 && Math.abs(q[1] + 3.387) < 0.05 && q[0] < -0.6 && q[0] > -3;
    const high = behind(w, 0.28, front); assert.ok(high > 0.5 && high < 1.01, `${high.toFixed(2)} of the snow's depth at the wall`); w.surface.dispose(); w.field.dispose();
    const body = new T.Group(), low = new T.Mesh(new T.BoxGeometry(4, 0.4, 1.8), new T.MeshStandardNodeMaterial()); low.position.set(-0.3, 0.48, -2.6); body.add(low); const car = await snowOver(body, {eye:[0, 1.82, 0]});
    const beside = q => Math.abs(q[5]) > 0.98 && Math.abs(q[1] + 1.7) < 0.05 && Math.abs(q[0]) < 1.2, near = behind(car, 0.10, beside), deeper = behind(car, 0.30, beside);
    assert.ok(near > 0.75 && deeper > 0.05 && deeper < 0.5, `below the car ${near.toFixed(2)}, then ${deeper.toFixed(2)} of the depth`); car.surface.dispose(); car.field.dispose();
});

test('a lamp on a wall, too narrow for a rim of its own, wears paint and no cushion open below; a shelf as wide as an arm is long keeps its snow', async () => {
    const g = new T.Group(), stone = new T.MeshStandardNodeMaterial({side:T.DoubleSide}), box = (w, h, d, x, y, z) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), stone); m.position.set(x, y, z); g.add(m); };
    box(9, 5, 0.6, 0.31, 2.5, -4.3); box(0.65, 0.16, 0.085, -1.52, 2.5, -4.0 + 0.0425); box(1.4, 0.12, 0.42, 1.63, 2.1, -4.0 + 0.21);
    const w = await snowOver(g, {eye:[0.3, 1.82, 0]}), deepest = (x, z0, z1) => { let most = 0; for (let z = z0; z <= z1; z += 0.012) for (const dx of [-0.2, 0, 0.2]) most = Math.max(most, w.at('cover', x + dx, z)); return most; };
    assert.ok(Math.abs(w.at('heights', -1.52, -3.965) - w.at('heights', -1.52, -3.6) - 2.58) < 0.1, 'the lamp is seen from above');
    assert.ok(deepest(-1.52, -3.98, -3.93) < 0.01, `${deepest(-1.52, -3.98, -3.93).toFixed(3)} m of snow on a lamp of eight centimetres`); assert.ok(deepest(1.63, -3.9, -3.65) > 0.12, `only ${deepest(1.63, -3.9, -3.65).toFixed(3)} m on the shelf`); assert.ok(w.at('cover', 0.3, -2) > 0.2, 'and the ground has all of it');
    w.surface.dispose(); w.field.dispose();
});

test('before the sky the snow on a wall ends in a smooth line, not like torn paper; thin snow on open ground has its holes', async () => {
    // (a wall whose top slants off to the front too steep for snow, a good hand and a half wide: there the cushion thins out to a round shoulder)
    const thing = new T.Group(), s = new T.Shape(); [[0, 0], [1.6, 0], [1.6, 6.18], [1.3, 6.84], [0, 6.84]].forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y))); const half = new T.ExtrudeGeometry(s, {depth:5.2, bevelEnabled:false}).rotateY(-Math.PI / 2).translate(2.917, 0, -3.91);
    thing.add(new T.Mesh(half, new T.MeshStandardNodeMaterial({side:T.DoubleSide})));
    const w = await snowOver(thing), {cpu, surface, field} = w, W = 480, H = 270, look = new T.PerspectiveCamera(9, W / H, 0.1, 500), rib = 0.31; look.position.set(0.3, 1.9, 0.6); look.lookAt(rib, 6.98, -2.6); look.updateMatrixWorld(true);
    const into = {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:T.FloatType}, depth = new Float32Array(W * H).fill(1), stone = new Float32Array(W * H).fill(1); surface.update(look);
    cpu.mesh(surface.mesh, look, into, {depth}); cpu.mesh(surface.hem, look, into, {depth}); const snow = (x, y) => into.d[(y * W + x) * 4 + 3] > 0;
    // the highest snow in every column of the picture, over the middle of the rib
    const px = X => { const p = new T.Vector3(X, 6.9, -2.3).project(look); return Math.round((p.x * 0.5 + 0.5) * W); }, line = []; for (let x = px(rib - 0.6); x <= px(rib + 0.6); x++) { let y = 0; while (y < H && !snow(x, y)) y++; if (y < H) line.push(y); }
    assert.ok(line.length > 60, `snow stands in ${line.length} columns`); let up = 0; for (let i = 1; i < line.length; i++) up += Math.abs(line[i] - line[i - 1]);
    assert.ok(up < 12, `on ${line.length} pixels its edge goes up and down by ${up}`);
    // one centimetre of it on the open ground: some of it is missing, for tufts and stones
    field.set(0.012); for (const t of [0.04, 0.06]) { await field.prepare(cpu, w.camera, t); await field.traced; } const down = new T.PerspectiveCamera(40, 1, 0.1, 100); down.position.set(0.3, 1.82, 1.4); down.up.set(0, 0, -1); down.lookAt(0.3, 0, 1.4); down.updateMatrixWorld(true); surface.update(down);
    const g = {d:new Float32Array(160 * 160 * 4), w:160, h:160, c:4, type:T.FloatType}; cpu.mesh(surface.mesh, down, g, {depth:new Float32Array(160 * 160).fill(1)}); let there = 0; for (let i = 0; i < 160 * 160; i++) if (g.d[i * 4 + 3] > 0) there++; const share = there / 160 / 160; assert.ok(share > 0.1 && share < 0.95, `${(share * 100).toFixed(0)} % of the thin sheet is there`);
    w.surface.dispose(); w.field.dispose();
});

/** Every strip of the higher sides, as the vertex shader lays it: [{ from, rows: [{ x, y, z, drawn }] }], the hidden end of its lip first. */
const strips = ({cpu, camera, surface}) => {
    const {hem} = surface, c = cpu.corners(hem, camera), d = hem.geometry.attributes.hemEnds.data.array, W = c.width, at = c.at.v_positionWorld[0], whole = c.at.vSnowWhole[0], out = [];
    for (let i = 0; i < c.many; i++) { const o = i * 18; if (d[o + 14] < 0) continue; out.push({from:[d[o], d[o + 1]], level:d[o + 16], rows:Array.from({length:c.n / 2}, (_, k) => { const q = (i * c.n + k * 2) * W; return {x:c.all[q + at], y:c.all[q + at + 1], z:c.all[q + at + 2], drawn:c.all[q + whole] > 0}; })}); } return out;
};
const solid = (g, points, long, place) => { const s = new T.Shape(); points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); const m = new T.Mesh(new T.ExtrudeGeometry(s, {depth:long, bevelEnabled:false}), new T.MeshStandardNodeMaterial({side:T.DoubleSide})); place(m); g.add(m); return m; };

test('where snow fills the bend between a steep window and a level lid, its open side goes down to what stands there: no hole to look into', async () => {
    const g = new T.Group(); solid(g, [[-2.2, 0.4], [2.2, 0.4], [2.2, 0.92], [0.92, 0.92], [0.52, 1.52], [-0.9, 1.52], [-1.32, 0.92], [-2.2, 0.92]], 1.7, m => m.position.set(-0.31, 0, -4.13));
    const w = await snowOver(g), height = x => { const v = x + 0.31; return v > 0.92 || v < -1.32 ? 0.92 : v > 0.52 ? 1.52 - (v - 0.52) * 1.5 : v < -0.9 ? 1.52 + (v + 0.9) / 0.42 * 0.6 : 1.52; };
    const near = strips(w).filter(({from:[x, z]}) => Math.abs(z + 2.43) < 0.06 && x > -2.3 && x < 1.7), gaps = near.filter(q => q.rows[0].drawn).map(({rows:[end]}) => end.y - height(end.x)); assert.ok(gaps.length > 30, `${gaps.length} strips along its side`);
    const open = gaps.filter(v => v > 0.012).length; assert.ok(open <= 2, `${open} of ${gaps.length} strips end up to ${Math.max(...gaps).toFixed(3)} m above it`); w.surface.dispose(); w.field.dispose();
});

/** a boulder of the desert as it lies in the sample scene: five metres wide, a little askew */
const boulder = async () => {
    const {scene} = await diskLoader().loadAsync('assets/terrain/Desert_rock_chunks_12_pieces_runtime_2k_lods.glb'); scene.updateMatrixWorld(true); let rock = null; scene.traverse(o => { if (o.name === 'DesertRockPiece04_LOD1') rock = o; });
    const g = rock.geometry.clone().applyMatrix4(rock.matrixWorld); g.computeBoundingBox(); const {min, max} = g.boundingBox; g.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2); g.applyMatrix4(new T.Matrix4().set(5.45, -0.79, -4.10, 0, 1.08, 6.78, 0.13, -0.03, 4.03, -0.75, 5.50, 0, 0, 0, 0, 1)); const thing = new T.Group(); thing.add(new T.Mesh(g, new T.MeshStandardNodeMaterial())); return thing;
};
test('on a boulder of the desert no cell of the net hangs down its flank like a splinter', async () => {
    const thing = await boulder();
    const w = await snowOver(thing, {eye:[7, 2.4, 8.5]}), {data, count} = w.field.hems; let deep = 0, over = 0, most = 0;
    // (what is added to the sixteenth number, an eighth and a quarter, says that the net goes on over the ends of a piece: over a shallow end, not where a deep edge ends)
    for (let i = 0; i < count; i++) { const q = data.subarray(i * 18, i * 18 + 18), falls = Math.max(q[8], q[9]); if (falls > 0.6) deep++; if (q[15] % 1 > 0) { over++; most = Math.max(most, falls); } }
    assert.ok(deep > 40 && over > 10, `${deep} pieces of deep edges, over ${over} the net goes on`); assert.ok(most < 0.6, `it goes on over one that falls ${most.toFixed(2)} m, and hangs down the flank`); w.surface.dispose(); w.field.dispose();
});

test('the snow on a boulder ends in one round cushion: its lower edge hangs evenly, and nothing runs up its face like a fold in cloth', async () => {
    const w = await snowOver(await boulder(), {eye:[7, 2.4, 8.5]}), hem = w.surface.hem, G = hem.geometry, D = G.attributes.hemEnds.data.array, c = w.cpu.corners(hem, w.camera), o = c.at.v_positionWorld[0], P = G.attributes.position, R = G.attributes.hemRim;
    // of every row (part 0: from the bulge in and down, part 1: the round face) its corner at the first and at the second end of a piece
    const rows = [[0, 1.5708], [1, 0.3927], [1, 0.7854]].map(([part, a]) => [0, 1].map(end => Array.from({length:P.count}, (_, k) => k).find(k => P.getX(k) === end && R.getX(k) === part && Math.abs(R.getY(k) - a) < 1e-3))), steps = rows.map(() => []);
    for (let i = 0; i < G.instanceCount; i++) {
        const q = D.subarray(i * 18, i * 18 + 18); if (q[14] < 0 || q[15] !== 0 || Math.min(q[8], q[9]) < 0.45) continue;
        // how much more it goes up or down, and in or out, from one end to the other (five centimetres on) than the edge itself
        rows.forEach((row, r) => { const [a, b] = row.map((k, end) => { const at = (i * c.n + k) * c.width + o, x = end * 2, way = 4 + end * 2; return [c.all[at + 1] - q[16 + end], (c.all[at] - q[x]) * q[way] + (c.all[at + 2] - q[x + 1]) * q[way + 1]]; }); steps[r].push(Math.hypot(a[0] - b[0], a[1] - b[1])); });
    }
    const most = steps.map(v => v.sort((a, b) => a - b)[Math.floor(v.length * 0.95)]), say = most.map(v => `${(v * 100).toFixed(1)} cm`).join(', '); assert.ok(steps[0].length > 60, `${steps[0].length} pieces`); assert.ok(most[0] < 0.030, `its lower edge jumps: ${say}`); assert.ok(most[1] < 0.028 && most[2] < 0.024, `its face has folds: ${say}`);
    w.surface.dispose(); w.field.dispose();
});
