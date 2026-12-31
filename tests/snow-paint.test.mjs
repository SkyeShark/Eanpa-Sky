import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {snowShading} from '../engine/snow_shading.js';
import {makeSnowPaint} from '../engine/snow_paint.js';
import {makeSnow} from '../engine/snow.js';
import {dressPlant} from '../engine/snow_on_plants.js';
import {Cpu} from './fixtures/real-passes.mjs';

const box = (w, material) => { const mesh = new T.Mesh(new T.BoxGeometry(), material); w.scene.add(mesh); return mesh; };
/** What in the functions of a shader reaches past what they are handed. three writes such a function once and gives it
 *  the names of the first material that uses it: in the next shader they belong to something else. */
const reachesPast = shader => ['vertex', 'fragment'].flatMap(stage => shader[stage].split(/\n(?=fn |@)/).filter(part => /^fn (?!main\b)/.test(part))
    .filter(part => /\bnodeUniform\d+|\b(?:object|render|frame)\.|\btexture(?:Sample|Load|Dimensions)/.test(part)).map(part => part.match(/^fn (\w+)/)[1])).filter(name => /^snow/i.test(name));

test('the paint goes on any lit material and keeps its own way of throwing light back', async () => {
    const w = await makeWorld('earth'), paint = makeSnowPaint(T, {shading:snowShading(T), cover:T.uniform(1), pixelWorldScale:T.uniform(0.001)});
    const plain = new T.MeshStandardNodeMaterial(), lacquer = new T.MeshPhysicalNodeMaterial({clearcoat:1, clearcoatRoughness:0.1}), shaders = {};
    for (const [name, material] of Object.entries({plain, lacquer})) {
        const mesh = box(w, material);
        paint.coat(material, {open:() => T.smoothstep(0, 1, T.positionWorld.y)});
        shaders[name] = shaderOf(w, mesh, {lit:true});
    }
    assert.deepEqual(faults(shaders), []);
    assert.ok(/clearcoat/i.test(shaders.lacquer.fragment) && !/clearcoatSpecularDirect/i.test(shaders.plain.fragment), 'a car keeps its clear coat below the snow');
    assert.deepEqual(shaders.plain.textures.filter(name => !/DFG/i.test(name) && name !== 'without a name'), [], 'it needs no picture of its own');
    // the lumps of the sheet: the same sizes and seeds, so that far off one passes into the other
    for (const {fragment} of Object.values(shaders)) for (const [metres,,, seed] of snowShading(T).sizes.slice(0, 4)) assert.ok(fragment.includes(`${metres}`) && fragment.includes(`${seed}.0`), `lumps of ${metres} m`);
    w.dispose();
});

test('in the material of anything else snow takes one texture and less than 15 000 signs', async () => {
    const w = await makeWorld('earth'), snow = makeSnow(T, {scene:w.scene}), pictures = shader => shader.textures.length;
    const paint = makeSnowPaint(T, {shading:snow.shading, cover:T.uniform(1), deep:snow.uniforms.depth, pixelWorldScale:T.uniform(0.001), wind:T.vec2(1, 0)});
    for (const make of [() => new T.MeshStandardNodeMaterial(), () => new T.MeshPhysicalNodeMaterial({clearcoat:1})]) {
        const bare = shaderOf(w, box(w, make()), {lit:true}), mesh = box(w, make());
        paint.coat(mesh.material, {seen:(beyond, foot) => snow.seen(T.positionWorld, T.normalWorldGeometry, beyond, foot), beyond:T.float(1), above:T.positionWorld.y});
        const white = shaderOf(w, mesh, {lit:true}), more = white.fragment.length - bare.fragment.length;
        assert.ok(pictures(white) - pictures(bare) <= 1, `${pictures(white) - pictures(bare)} textures for snow`);
        // (the leaves of a plant get a dusting on top of that, for some 1500)
        assert.ok(more < 15000, `${more} signs for snow`); assert.ok((white.fragment.match(/snowNoise\(|snowLump\(/g) ?? []).length <= 8, 'four looks at the noise, two more on steep faces');
        assert.deepEqual(faults({white}), []);
    }
    // the same where the weather puts it on: beside the rain's own pictures there is one of the snow
    const thing = box(w, new T.MeshStandardNodeMaterial()); w.weather.wrapMaterial(thing.material, thing);
    const names = shaderOf(w, thing, {lit:true}).textures.filter(name => /snow|without a name/.test(name)); assert.ok(names.length <= 2, names.join());
    snow.dispose(); w.dispose();
});

test('what is marked noSnow stays bare, with everything that belongs to it, and a material that says so has no snow in its shader', async () => {
    const w = await makeWorld('earth'), car = new T.Group(), material = new T.MeshStandardNodeMaterial(), door = new T.Mesh(new T.BoxGeometry(), material), wall = box(w, material);
    car.userData.noSnow = true; car.add(door); w.scene.add(car); w.weather.wrapMaterial(material, wall);
    // the gate is asked for every mesh that is drawn: the same material on a wall and on a door of that car
    const gates = shaderOf(w, wall, {lit:true}).updates.filter(node => node.isUniformNode && node.updateType === 'object'), values = object => gates.map(node => { try { node.update({object, material, camera:w.camera}); } catch {} return node.value; });
    const onWall = values(wall), onDoor = values(door); assert.ok(onWall.some((v, i) => v === 1 && onDoor[i] === 0), `${onWall} on the wall, ${onDoor} on the door`); assert.ok(onWall.some((v, i) => v === 1 && onDoor[i] === 1), 'it still gets wet');
    const hand = new T.MeshStandardNodeMaterial(); hand.userData.noSnow = true; const glove = box(w, hand); w.weather.wrapMaterial(hand, glove);
    const text = shaderOf(w, glove, {lit:true}); assert.ok(!/snowLaid|snowStray/.test(text.fragment) && /snowLaid/.test(shaderOf(w, wall, {lit:true}).fragment)); assert.deepEqual(faults({text}), []);
    w.dispose();
});

test('no function that several shaders share reaches past what it is handed', async () => {
    const w = await makeWorld('earth'), snow = w.weather.snow, wrapped = box(w, new T.MeshStandardNodeMaterial()), shaders = {};
    w.weather.wrapMaterial(wrapped.material, wrapped); shaders.wrapped = shaderOf(w, wrapped, {lit:true});
    for (const mesh of snow.meshes()) shaders[mesh.name] = shaderOf(w, mesh, {lit:true});
    const tree = new T.Group(), leaves = new T.InstancedMesh(new T.PlaneGeometry(0.4, 0.4).rotateX(-1.2), new T.MeshStandardNodeMaterial({alphaTest:0.4}), 300);
    for (let i = 0; i < 300; i++) leaves.setMatrixAt(i, new T.Matrix4().makeRotationY(i * 2.4).setPosition(Math.cos(i * 2.4) * (0.3 + i % 30 / 20), 1.2 + i % 13 / 5, Math.sin(i * 2.4) * (0.3 + i % 30 / 20)));
    tree.add(new T.Mesh(new T.CylinderGeometry(0.1, 0.12, 4, 8, 8).translate(0, 2, 0), new T.MeshStandardNodeMaterial()), leaves); w.scene.add(tree); tree.updateMatrixWorld(true);
    const dressed = dressPlant(T, tree, {snow:{uniforms:{depth:T.uniform(0.2)}, shading:snow.shading}});
    tree.traverse(o => { if (o.isMesh) shaders[o.name || o.type] = shaderOf(w, o, {lit:true}); });
    assert.ok(Object.keys(shaders).length >= 6, Object.keys(shaders).join()); assert.ok(Object.values(shaders).some(s => /fn snowRelief/.test(s.fragment)) && /fn snowLaid/.test(shaders.wrapped.fragment));
    for (const [name, shader] of Object.entries(shaders)) assert.deepEqual(reachesPast(shader), [], name);
    // (and the search does find one that does)
    const own = T.uniform(0.5), culprit = new T.MeshStandardNodeMaterial(); culprit.colorNode = T.vec3(T.Fn(([x]) => x.mul(own)).setLayout({name:'snowCulprit', type:'float', inputs:[{name:'x', type:'float'}]})(T.positionWorld.x));
    assert.deepEqual(reachesPast(shaderOf(w, box(w, culprit), {lit:true})), ['snowCulprit']);
    dressed.dispose(); w.dispose();
});

test('where snow lies, the shade baked for the cracks of the ground is gone, and it comes back with the ground', async () => {
    // Without this the painted snow stood a quarter darker than the thick snow beside it under a grey sky.
    const w = await makeWorld('earth'), log = console.log, own = T.uniform(0.3), material = Object.assign(new T.MeshStandardNodeMaterial(), {aoNode:own}), plain = new T.MeshStandardNodeMaterial(), bare = Object.assign(new T.MeshStandardNodeMaterial(), {aoNode:own, userData:{noSnow:true}});
    console.log = () => {}; for (const m of [material, plain, bare]) { const mesh = box(w, m); w.weather.wrapMaterial(m, mesh); } console.log = log;
    assert.notEqual(material.aoNode, own, 'the snow covers it'); assert.equal(plain.aoNode, null, 'a ground without such shade gets none'); assert.equal(bare.aoNode, own, 'nor is it touched where no snow may lie');
    assert.deepEqual(faults({ground:shaderOf(w, w.scene.children.find(o => o.material === material), {lit:true})}), []);
    w.weather.dispose(); assert.equal(material.aoNode, own); w.sky.dispose();
});

test('the first flakes are as fine as salt and grow together; near and far the same share is white, and a steep smooth face stays bare', async () => {
    const {Cpu} = await import('./fixtures/real-passes.mjs'), N = 256, cpu = new Cpu(), cover = T.uniform(0), size = T.uniform(1), foot = T.uniform(0.002), up = T.uniform(1), target = new T.RenderTarget(N, N, {type:T.FloatType, depthBuffer:false});
    const paint = makeSnowPaint(T, {shading:snowShading(T), cover, pixelWorldScale:T.uniform(0.001)}), material = new T.MeshBasicNodeMaterial({toneMapped:false, fog:false}), quad = new T.QuadMesh(material), eye = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    material.fragmentNode = T.Fn(() => paint.pattern(T.vec3(T.screenUV.x.mul(size), 0, T.screenUV.y.mul(size)), T.vec3(T.sqrt(up.mul(up).oneMinus()), up, 0), foot, cover, T.float(0)))();
    const look = (c, metres = 0.5, steep = 1) => { Object.assign(cover, {value:c}); size.value = metres; foot.value = metres / N; up.value = steep; cpu.setRenderTarget(target); cpu.render(quad, eye); const d = cpu.picture(target.texture).d; let white = 0, turns = 0;
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { white += d[(j * N + i) * 4 + 3]; if (i && (d[(j * N + i) * 4 + 3] > 0.5) !== (d[(j * N + i - 1) * 4 + 3] > 0.5)) turns++; } return {share:white / N / N, grain:turns ? metres * N / turns / 1 : Infinity}; };
    assert.equal(look(0).share, 0); assert.ok(look(1).share > 0.9999, 'in the end it is closed');
    const states = [0.05, 0.1, 0.2, 0.35, 0.5, 0.7].map(c => look(c)); states.forEach((s, i) => assert.ok(!i || s.share > states[i - 1].share, `it only grows: ${states.map(s => s.share.toFixed(3))}`));
    assert.ok(states[2].share > 0.08 && states[2].share < 0.45 && states[5].share > 0.85, `${states.map(s => s.share.toFixed(3))}`);
    // on every line there is white and bare in turn every few centimetres: speckle, no blot
    assert.ok(states[3].grain < 0.045, `${states[3].grain.toFixed(3)} m from one border to the next`);
    for (const c of [0.2, 0.35, 0.5]) { const near = look(c, 2.5).share, far = look(c, 40).share; assert.ok(Math.abs(near - far) < 0.13, `${near.toFixed(2)} near, ${far.toFixed(2)} far`); }
    // A few steps off it is as crisp as pixels can show it. (How much two neighbours differ, against what pixels thrown at random would, with as much white
    // among them. It once was a blur there: 0.07.)
    const crisp = (c, metres) => { const {share} = look(c, metres), d = cpu.picture(target.texture).d, at = (i, j) => d[(j * N + i) * 4 + 3]; let sum = 0; for (let j = 0; j < N; j++) for (let i = 1; i < N; i++) sum += Math.abs(at(i, j) - at(i - 1, j)); return sum / N / (N - 1) / (2 * share * (1 - share)); };
    const steps = [2, 4, 7].map(away => crisp(0.244, N * away * 0.0011)); assert.ok(steps.every(v => v > 0.13), `at 2, 4 and 7 metres neighbours differ by ${steps.map(v => v.toFixed(2))}`);
    assert.ok(look(1, 1, Math.cos(56 * Math.PI / 180)).share < 0.001, 'a plinth of 56 degrees is bare'); assert.ok(look(1, 1, Math.cos(45 * Math.PI / 180)).share > 0.999, 'at 45 degrees it is closed');
});

test('a thin thing that shows both its sides is white above and bare below, and so is a leaf cut out of a picture, whatever its normals say', async () => {
    const w = await makeWorld('earth'), {weather} = w, look = (material, y, upright = false) => {
        const plane = new T.PlaneGeometry(1, 1).rotateX(upright ? 0 : -Math.PI / 2 + 0.2).translate(0, 2, 0); if (upright) for (let i = 0; i < 4; i++) plane.attributes.normal.setXYZ(i, 0, 1, 0);
        const mesh = new T.Mesh(plane, material), cpu = new Cpu(), camera = new T.PerspectiveCamera(40, 1, 0.1, 50), side = 24, into = {d:new Float32Array(side * side * 4), w:side, h:side, c:4, type:T.FloatType}, sky = new T.HemisphereLight(0xffffff, 0xffffff, 3);
        const log = console.log; console.log = () => {}; try { weather.wrapMaterial(material, mesh); } finally { console.log = log; }
        weather.uniforms.snowCover.value = 1; weather.snow.uniforms.depth.value = 0.1; weather.uniforms.pixelWorldScale.value = 0.02; camera.position.set(0, y, 0.6); camera.lookAt(0, 2, 0); camera.updateMatrixWorld(true); mesh.updateMatrixWorld(true); cpu.camera = camera; cpu.wide = cpu.tall = side; sky.updateMatrixWorld(true);
        cpu.mesh(mesh, camera, into, {world:{lit:true, lights:[sky], scene:new T.Scene(), camera}}); return into.d[(12 * side + 12) * 4 + 1];
    };
    const tin = () => new T.MeshStandardNodeMaterial({color:0x101010, side:T.DoubleSide}), above = look(tin(), 4), below = look(tin(), 0.4); assert.ok(above > 0.3, `${above}`); assert.ok(below < above * 0.15, `${below} from below, ${above} from above`);
    const leaf = () => new T.MeshStandardNodeMaterial({color:0x101010, side:T.DoubleSide, alphaTest:0.4}); const over = look(leaf(), 4), under = look(leaf(), 0.4), stands = look(leaf(), 2.05, true);
    // (its normal is that of the crown on both sides: how it really lies says which side one sees, and a card that stands upright has none)
    assert.ok(over > above * 0.8, `${over} on a leaf from above`); assert.ok(under < above * 0.3, `${under} on it from below`); assert.ok(stands > above * 0.6, `${stands} on one that stands upright`); w.dispose();
});

test('open snow in the sun is no blank sheet: it has the grain that photographs of calm new snow show, near and far, and no more', () => {
    // (there the light of a palm of sunlit snow varies by some 1 to 5 % from place to place, half of it from grain a few pixels wide)
    const shading = snowShading(T), cpu = new Cpu(), N = 160, target = new T.RenderTarget(N, N, {type:T.FloatType, depthBuffer:false}), pixel = T.uniform(0.004), material = new T.MeshBasicNodeMaterial({toneMapped:false, fog:false});
    material.fragmentNode = T.Fn(() => shading.relief(T.screenUV.mul(pixel.mul(N)).add(T.vec2(3.1, 7.7)), pixel, T.float(0), T.float(0.3)))(); const quad = new T.QuadMesh(material);
    for (const [metres, least, most] of [[0.004, 1, 5], [0.012, 1, 6], [0.03, 0.8, 7]]) {
        pixel.value = metres; cpu.setRenderTarget(target); cpu.render(quad, new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)); const {d} = cpu.picture(target.texture, target), high = Math.sin(48 * Math.PI / 180), level = Math.cos(48 * Math.PI / 180), light = [];
        for (let i = 0; i < N * N; i++) { const x = d[i * 4], z = d[i * 4 + 1]; light.push(0.2 + 0.8 * Math.max(0, (high - level * (0.8 * x + 0.6 * z)) / Math.hypot(x, 1, z)) / high); }
        const mean = light.reduce((a, b) => a + b, 0) / light.length, spread = Math.sqrt(light.reduce((a, b) => a + (b - mean) ** 2, 0) / light.length) / mean * 100; let fine = 0, n = 0; for (let j = 0; j < N; j++) for (let i = 1; i < N - 1; i++) { fine += (light[j * N + i] - (light[j * N + i - 1] + light[j * N + i + 1]) / 2) ** 2; n++; } fine = Math.sqrt(fine / n) / mean * 100;
        assert.ok(spread > least && spread < most, `${spread.toFixed(1)} % at ${metres * 1000} mm a pixel`); assert.ok(fine > 0.25 && fine < 3, `${fine.toFixed(2)} % from pixel to pixel at ${metres * 1000} mm`);
    }
    target.dispose();
});

test('thin snow on a great staircase: step by step from close by, one even share of white from so far that a pixel is taller than a step', () => {
    const rise = 0.2, run = 0.3, N = 60, deep = T.uniform(0.05), scale = T.uniform(1), cover = T.uniform(1), stairs = new T.Group(), above = T.positionWorld.y.sub(0.004).div(rise).fract().mul(rise), whites = {};
    for (const [name, steps] of [['told', {rise, run, toward:[0, 1]}], ['untold', null]]) for (const [where, eye] of [['close', [0, 5, 17]], ['far', [30, 6, 170]], ['far and high', [30, 50, 150]]]) {
        const material = new T.MeshBasicNodeMaterial(); material.colorNode = T.vec4(makeSnowPaint(T, {shading:snowShading(T), cover, deep, pixelWorldScale:scale}).lies({above, steps}).w, 0, 0, 1);
        // (one mesh: sixty treads and risers, facing +z)
        const at = []; for (let k = 0; k < N; k++) { const y = k * rise, z = -k * run; for (const q of [[-6, y, z], [6, y, z], [6, y + rise, z], [-6, y, z], [6, y + rise, z], [-6, y + rise, z], [-6, y + rise, z], [6, y + rise, z], [6, y + rise, z - run], [-6, y + rise, z], [6, y + rise, z - run], [-6, y + rise, z - run]]) at.push(...q); }
        const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(at, 3)); g.computeVertexNormals(); const mesh = new T.Mesh(g, material), M = 160, camera = new T.PerspectiveCamera(52 * M / 1080, 1, 0.1, 900); camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.position.set(...eye); camera.lookAt(0, 6, -9); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); mesh.updateMatrixWorld(true);
        scale.value = 2 * Math.tan(camera.fov * Math.PI / 360) / M; const cpu = Object.assign(new Cpu(), {camera}), into = {d:new Float32Array(M * M * 4).fill(-1), w:M, h:M, c:4, type:T.FloatType}; cpu.mesh(mesh, camera, into, {depth:new Float32Array(M * M).fill(1)}); const seen = []; for (let i = 0; i < M * M; i++) if (into.d[i * 4 + 3] === 1) seen.push(into.d[i * 4]); assert.ok(seen.length > 300, `${name}, ${where}: ${seen.length} pixels`);
        const mean = seen.reduce((a, b) => a + b, 0) / seen.length; whites[`${name}, ${where}`] = {mean, scatter:Math.sqrt(seen.reduce((a, b) => a + (b - mean) ** 2, 0) / seen.length)};
    }
    const w = whites, say = JSON.stringify(whites); assert.ok(w['told, close'].scatter > 0.1 && Math.abs(w['told, close'].mean - w['untold, close'].mean) < 0.02, `close by nothing changes: ${say}`);
    assert.ok(w['untold, far'].scatter > 0.15 && w['untold, far and high'].scatter > 0.35, `(untold it is chance: ${say})`); for (const far of ['told, far', 'told, far and high']) assert.ok(w[far].scatter < 0.035, `${far}: ${say}`);
    assert.ok(w['told, far'].mean > 0.05 && w['told, far'].mean < 0.35, `seen from below it is what lies before the risers: ${say}`); assert.ok(w['told, far and high'].mean > w['told, far'].mean + 0.1, `from higher up one sees the treads: ${say}`); assert.ok(Math.abs(w['told, far and high'].mean - w['untold, far and high'].mean) < 0.03, `and on the mean it is as white as step by step: ${say}`); stairs.clear();
});

test('on a coarse rock the white ends in a line that waves a little, not in a blur as wide as its triangles', () => {
    const cover = T.uniform(1), scale = T.uniform(1), M = 220, paint = makeSnowPaint(T, {shading:snowShading(T), cover, deep:T.uniform(0.05), pixelWorldScale:scale}), material = new T.MeshBasicNodeMaterial(); material.colorNode = T.vec4(paint.lies({}).w, 0, 0, 1);
    // (a boulder of 320 large faces with one normal at every corner, three metres wide, seven metres away)
    const g = new T.IcosahedronGeometry(1.5, 3), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + 0.10 * Math.sin(p.getX(i) * 2.3 + 1) * Math.cos(p.getZ(i) * 1.9); p.setXYZ(i, p.getX(i) * k * 1.2, p.getY(i) * k * 0.9, p.getZ(i) * k); }
    const at = new Map(), n = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), key = i => [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(4)).join(); for (let i = 0; i < p.count; i += 3) { n.subVectors(a.fromBufferAttribute(p, i + 1), b.fromBufferAttribute(p, i)).cross(a.fromBufferAttribute(p, i + 2).sub(b)); for (let k = 0; k < 3; k++) at.set(key(i + k), (at.get(key(i + k)) ?? new T.Vector3()).clone().add(n)); } const N = g.attributes.normal; for (let i = 0; i < p.count; i++) { n.copy(at.get(key(i))).normalize(); N.setXYZ(i, n.x, n.y, n.z); }
    const mesh = new T.Mesh(g, material), camera = new T.PerspectiveCamera(28, 1, 0.1, 100); camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.position.set(0, 2.2, 7); camera.lookAt(0, 0.3, 0); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); mesh.updateMatrixWorld(true); scale.value = 2 * Math.tan(14 * Math.PI / 180) / M;
    const cpu = Object.assign(new Cpu(), {camera}), into = {d:new Float32Array(M * M * 4).fill(-1), w:M, h:M, c:4, type:T.FloatType}; cpu.mesh(mesh, camera, into, {depth:new Float32Array(M * M).fill(1)});
    // down every column from white to bare: how many pixels does it take?
    let long = 0, columns = 0, most = 0; for (let x = 0; x < M; x++) { let white = false, between = 0; for (let y = 0; y < M; y++) { const i = (y * M + x) * 4; if (into.d[i + 3] !== 1) continue; const w = into.d[i]; if (w > 0.95) { white = true; between = 0; } else if (white && w > 0.05) between++; else if (white) { long += between; most = Math.max(most, between); columns++; break; } } }
    assert.ok(columns > 80, `${columns} columns cross the border`); assert.ok(long / columns < 3 && most < 12, `the border is ${(long / columns).toFixed(1)} pixels wide on the mean, ${most} at most`);
});
