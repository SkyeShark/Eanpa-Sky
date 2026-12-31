import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {makeSnow} from '../engine/snow.js';
import {makeSnowField} from '../engine/snow_field.js';
import {PIECE} from '../engine/snow_outline.js';
import {makeSnowSurface} from '../engine/snow_surface.js';
import {makeSnowPaint} from '../engine/snow_paint.js';
import {snowShading} from '../engine/snow_shading.js';
import {makeRainSurfaceField} from '../engine/rain_surface_field.js';

// Where the snow with thickness ends and the painted snow goes on, computed as the graphics card computes it.
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
const RADIUS = 24, DEEP = 0.25, EYE = 1.82;

test('the sheet sinks into the paint without a brow and as white as the paint: no ring around the viewer', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), cpu = new Cpu(), shading = snowShading(T), land = new T.Mesh(new T.PlaneGeometry(80, 80, 1, 1).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial({roughness:0.9}));
    scene.add(land); camera.position.set(0, EYE, 0); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const field = makeSnowField(T, {scene, radius:RADIUS, resolution:384, nearResolution:128}), surface = makeSnowSurface(T, {field, shading, quality:{cell:0.08, side:8, levels:4}}); cpu.floorY = () => field.uniforms.floorY.value; field.set(DEEP); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; }
    camera.lookAt(0, 0, -9); camera.updateMatrixWorld(true); surface.update(camera);
    // how high the net stands along the way ahead
    const c = cpu.corners(surface.mesh, camera), at = c.at.v_positionWorld[0], rows = new Map();
    for (let i = 0; i < c.n * c.many; i++) { const [x, y, z] = c.all.subarray(i * c.width + at, i * c.width + at + 3), r = Math.hypot(x, z), k = Math.round(r); if (Math.abs(r - k) < 0.2 && r < RADIUS * 0.79) { const row = rows.get(k) ?? [0, 0]; row[0] += y; row[1]++; rows.set(k, row); } }
    const high = r => rows.get(r)[0] / rows.get(r)[1], last = Math.floor(RADIUS * 0.79) - 1; assert.ok(high(2) > DEEP * 0.9 && high(last) < 0.02, `${high(2)} m at the feet, ${high(last)} m at its end`);
    for (let r = 3; r <= last; r++) { const falls = high(r - 1) - high(r), ray = (EYE - high(r)) / r; assert.ok(falls < ray * 0.6, `at ${r} m it falls ${falls.toFixed(3)} on a metre, the eye's ray ${ray.toFixed(3)}`); }
    // the same even light on both: as bright at its feet, where it ends, and beyond
    const paint = makeSnowPaint(T, {shading, cover:T.uniform(1), deep:T.uniform(DEEP), pixelWorldScale:T.uniform(0.004)}); paint.coat(land.material, {});
    const sky = new T.HemisphereLight(0xffffff, 0xffffff, 2); sky.position.set(0, 1, 0); sky.updateMatrixWorld(true); const world = {lit:true, lights:[sky], scene:new T.Scene(), camera}, N = 256, into = {d:new Float32Array(N * N * 4), w:N, h:N, c:4, type:T.FloatType}, depth = new Float32Array(N * N).fill(1);
    for (const mesh of [surface.mesh, land]) cpu.mesh(mesh, camera, into, {depth, world});
    const inverse = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert(), rings = new Map(), p = new T.Vector3();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = j * N + i; if (depth[k] === 1) continue; p.set((i + 0.5) / N * 2 - 1, 1 - (j + 0.5) / N * 2, depth[k]).applyMatrix4(inverse); const r = Math.round(Math.hypot(p.x, p.z)); if (r > 30) continue; const q = rings.get(r) ?? [0, 0]; q[0] += into.d[k * 4 + 1]; q[1]++; rings.set(r, q); }
    const bright = [...rings].filter(([, q]) => q[1] > 12).map(([r, q]) => [r, q[0] / q[1]]).sort((a, b) => a[0] - b[0]), mean = bright.reduce((s, b) => s + b[1], 0) / bright.length; assert.ok(bright.some(b => b[0] > 22) && bright.some(b => b[0] === 18), 'on both sides of its end');
    const say = bright.map(b => `${b[0]}:${(b[1] / mean).toFixed(3)}`).join(' '); for (const [i, [r, v]] of bright.entries()) if (r > 5) { assert.ok(Math.abs(v / mean - 1) < 0.03, `${r} m: ${say}`); assert.ok(Math.abs(v / bright[i - 1][1] - 1) < 0.012, `a step at ${r} m: ${say}`); }
    surface.dispose(); field.dispose();
});

test('a track goes on without a step where the thick snow ends and the painted snow begins', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), cpu = new Cpu(); scene.add(new T.Mesh(new T.PlaneGeometry(160, 160).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial()));
    camera.position.set(0, EYE, 0); camera.lookAt(0, 0, -19); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const snow = makeSnow(T, {scene, quality:{field:{radius:RADIUS, resolution:512, nearResolution:128}}}), {field} = snow, track = z => 0.6 * (z + 19); cpu.floorY = () => field.uniforms.floorY.value;
    snow.set(DEEP); for (let z = -8; z > -46; z--) snow.roll({from:{x:track(z), z}, to:{x:track(z - 1), z:z - 1}, width:0.5}); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; }
    const place = T.uniform(new T.Vector3()), material = new T.MeshBasicNodeMaterial({toneMapped:false, fog:false}), quad = new T.QuadMesh(material), target = new T.RenderTarget(1, 1, {type:T.FloatType, depthBuffer:false});
    material.fragmentNode = T.Fn(() => T.vec4(snow.seen(place, T.vec3(0, 1, 0)).z, field.share(place.xz), 0, 1))(); const ask = (x, z) => { place.value.set(x, 0, z); cpu.setRenderTarget(target); cpu.render(quad, camera); return cpu.picture(target.texture).d; };
    // On the ground beyond the sheet's end: where is the paint of the track, and where does the eye's ray meet the track itself, on snow that stands as high as the sheet still does there?
    for (const z of [-17.6, -18.4, -20, -26, -34]) {
        let sum = 0, all = 0; for (let x = track(z) - 2.6; x < track(z) + 2.6; x += 0.05) { const deep = ask(x, z)[0]; sum += deep * x; all += deep; } assert.ok(all > 3, `a track at ${-z} m: ${all}`);
        const high = ask(0, z)[1] * DEEP, there = 0.6 * (z + 19 / (1 - high / EYE)); assert.ok(high < 0.035 && Math.abs(sum / all - there) < 0.08, `${-z} m away the track is painted ${(sum / all - there).toFixed(2)} m beside itself`);
    }
    material.dispose(); target.dispose(); snow.field.clear();
});

test('where thin snow has holes the paint below it is just as white: no flecks of two tones', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(34, 2, 0.1, 500), cpu = new Cpu(), land = new T.Mesh(new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial({roughness:0.9})); scene.add(land);
    camera.position.set(0, EYE, 0); camera.lookAt(0, 0, -3.4); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const THINLY = 0.015, snow = makeSnow(T, {scene, quality:{field:{radius:12, resolution:512, nearResolution:64}, surface:{cell:0.04, side:8, levels:3}}}), {field, surface, shading} = snow; cpu.floorY = () => field.uniforms.floorY.value;
    snow.set(THINLY); snow.wind.set(5, 2); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t, {wind:snow.wind}); await field.traced; } surface.update(camera);
    makeSnowPaint(T, {shading, cover:T.uniform(1), deep:T.uniform(THINLY), pixelWorldScale:T.uniform(0.004)}).coat(land.material, {seen:(beyond, wide) => snow.seen(T.positionWorld, T.normalWorldGeometry, beyond ?? T.float(1), wide)});
    const sky = new T.HemisphereLight(0xffffff, 0xffffff, 2); sky.position.set(0, 1, 0); sky.updateMatrixWorld(true); const world = {lit:true, lights:[sky], scene:new T.Scene(), camera}, W = 200, H = 100, into = {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:T.FloatType}, depth = new Float32Array(W * H).fill(1);
    cpu.mesh(land, camera, into, {depth, world}); let sheet = 0; const painted = Float32Array.from({length:W * H}, (_, k) => into.d[k * 4 + 1]); cpu.mesh(surface.mesh, camera, into, {depth, world, keep:() => { sheet++; }});
    const off = Array.from(painted, (v, k) => Math.abs(into.d[k * 4 + 1] / v - 1)); assert.ok(sheet > W * H * 0.02 && sheet < W * H * 0.9, `the sheet shows in ${sheet} of ${W * H} pixels, beside the paint`);
    assert.ok(Math.max(...off) < 0.05, `the sheet is up to ${(Math.max(...off) * 100).toFixed(1)} % brighter or darker than the paint it lies on`); snow.field.clear();
});

test('stairs lower than the snow is deep are lit as the slope they make, treads and risers alike; higher ones as they are', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), cpu = new Cpu(), stone = new T.MeshStandardNodeMaterial(), RISE = 0.2, RUN = 0.3, STEPS = 40;
    scene.add(new T.Mesh(new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), stone)); for (let k = 0; k < STEPS; k++) { const step = new T.Mesh(new T.BoxGeometry(8, (k + 1) * RISE, RUN), stone); step.position.set(0.13, (k + 1) * RISE / 2, -k * RUN - 0.07); scene.add(step); }
    camera.position.set(0, EYE, 4); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const field = makeRainSurfaceField(T, scene, {radius:72, resolution:1024}), place = T.uniform(new T.Vector3()), normal = T.uniform(new T.Vector3()), material = new T.MeshBasicNodeMaterial({toneMapped:false, fog:false}), quad = new T.QuadMesh(material), target = new T.RenderTarget(1, 1, {type:T.FloatType, depthBuffer:false});
    material.fragmentNode = T.Fn(() => T.vec4(field.snowAt(place, normal)))(); const ask = (at, n) => { place.value.set(...at); normal.value.set(...n); cpu.setRenderTarget(target); cpu.render(quad, camera); return [...cpu.picture(target.texture).d]; };
    const all = []; for (let k = 6; k < STEPS - 7; k++) for (const x of [-2.9, 0.4, 3.1]) { const y = (k + 1) * RISE, front = -k * RUN - 0.07 + RUN / 2; all.push([[x, y, front - 0.12], [0, 1, 0]], [[x, y - 0.03, front + 0.001], [0, 0, 1]], [[x, y - 0.17, front + 0.001], [0, 0, 1]]); }
    const slopes = async snow => { await field.prepareFrame(cpu, camera, {time:snow * 100, still:true, snow}); return all.map(([at, n]) => ask(at, n)); };
    for (const [open, above, x, z] of await slopes(DEEP)) { assert.ok(open > 0.99 && above < RISE + 0.03, `${open}, ${above}`); assert.ok(Math.abs(x) < 0.03 && Math.abs(z + RISE / RUN) < 0.07, `it slopes ${x.toFixed(3)}, ${z.toFixed(3)}`); }
    // a wall beside them stands in that slope up to a nearly straight line, not to one with a tooth as high as every step
    const line = []; for (let z = -2.8; z > -8.6; z -= 0.037) line.push(ask([3.7, RISE * ((-z - 0.07) / RUN + 1) + 0.12, z], [-1, 0, 0])[1]); assert.ok(Math.max(...line) - Math.min(...line) < 0.17 && Math.abs(line.reduce((a, b) => a + b) / line.length - 0.12) < 0.03, `${Math.min(...line).toFixed(3)} to ${Math.max(...line).toFixed(3)} m above it`);
    // under thinner snow every tread is level
    for (const [i, [,, x, z]] of (await slopes(0.1)).entries()) if (i % 3 === 0) assert.ok(Math.hypot(x, z) < 0.03, `a tread slopes ${x.toFixed(3)}, ${z.toFixed(3)}`);
    field.dispose();
});

test('beyond the sheet steps lie in the snow from tread to tread, but a slanted plinth is no flight of steps: no white bars on it', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(50, 1, 0.1, 500), cpu = new Cpu(), stone = new T.MeshStandardNodeMaterial({color:0x101010, roughness:0.9, side:T.DoubleSide}), meshes = [new T.Mesh(new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), stone)];
    for (let k = 0; k < 14; k++) { const step = new T.Mesh(new T.BoxGeometry(5, (k + 1) * 0.2, 0.3), stone); step.position.set(3.6, (k + 1) * 0.1, -k * 0.3 - 0.07); meshes.push(step); }
    // ribs of a wall, one deeper than the other: a foot of 0.84 m, then a metre of 56 degrees, then the wall
    for (const [i, out] of [0.33, 0, 0.33, 0].entries()) { const s = new T.Shape(); [[0, 0], [1.4 + out, 0], [1.4 + out, 0.84], [0.75 + out, 1.81], [0.75 + out, 5], [0, 5]].forEach(([z, y], n) => (n ? s.lineTo(z, y) : s.moveTo(z, y))); const rib = new T.Mesh(new T.ExtrudeGeometry(s, {depth:1.3, bevelEnabled:false}).rotateY(-Math.PI / 2).translate(-0.4 - i * 1.3, 0, -1.63), stone); meshes.push(rib); }
    scene.add(...meshes); camera.position.set(-0.6, EYE, 9); camera.lookAt(-0.6, 1.2, -1); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const field = makeRainSurfaceField(T, scene, {radius:72, resolution:1024}); await field.prepareFrame(cpu, camera, {time:1, still:true, snow:DEEP});
    const lying = T.Fn(() => field.snowAt(T.positionWorld, T.normalWorldGeometry))().toVar(); makeSnowPaint(T, {shading:snowShading(T), cover:T.uniform(1), deep:T.uniform(DEEP), pixelWorldScale:T.uniform(0.002)}).coat(stone, {beyond:lying.x, above:lying.y, slopes:lying.zw});
    const sky = new T.HemisphereLight(0xffffff, 0xffffff, 2); sky.position.set(0, 1, 0); sky.updateMatrixWorld(true); const world = {lit:true, lights:[sky], scene:new T.Scene(), camera}, N = 320, into = {d:new Float32Array(N * N * 4), w:N, h:N, c:4, type:T.FloatType}, depth = new Float32Array(N * N).fill(1); for (const mesh of meshes) cpu.mesh(mesh, camera, into, {depth, world});
    const inverse = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert(), p = new T.Vector3(), count = {plinth:[0, 0], stairs:[0, 0]};
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = j * N + i; if (depth[k] === 1) continue; p.set((i + 0.5) / N * 2 - 1, 1 - (j + 0.5) / N * 2, depth[k]).applyMatrix4(inverse); const on = p.x < -0.5 && p.y > 0.9 && p.y < 1.75 ? 'plinth' : p.x > 1.4 && p.y > 0.4 && p.y < 2.4 ? 'stairs' : null; if (on) { count[on][0] += into.d[k * 4 + 1] > 0.25 ? 1 : 0; count[on][1]++; } }
    const share = ({plinth, stairs}) => [plinth[0] / plinth[1], stairs[0] / stairs[1]], [plinth, stairs] = share(count); assert.ok(count.plinth[1] > 800 && count.stairs[1] > 800, JSON.stringify(count));
    assert.ok(plinth < 0.004, `${(plinth * 100).toFixed(1)} % of the plinth is white`); assert.ok(stairs > 0.97, `${(stairs * 100).toFixed(1)} % of the stairs`); field.dispose();
});

test('near by the paint lies where the ground as a whole holds snow: no steep face stays bare in the middle of it, and no flank, wall or leaf turns white', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(56, 2, 0.1, 500), cpu = new Cpu(), stone = new T.MeshStandardNodeMaterial({color:0x101010, roughness:0.9, side:T.DoubleSide}), LEAN = Math.tan(58 * Math.PI / 180), FOOT = -3;
    // from the left, each three metres wide: a face of 58 degrees that is 35 cm high, with level land before and behind it; one of two metres; a wall. And a leaf in the air that leans as they do.
    const rise = (x, high, out) => { const s = new T.Shape(); [[0, 0], [0, high], [-9, high], [-9, 0]].map(([z, y]) => [y ? z - out : z, y]).forEach(([z, y], n) => (n ? s.lineTo(z, y) : s.moveTo(z, y))); return new T.Mesh(new T.ExtrudeGeometry(s, {depth:3, bevelEnabled:false}).rotateY(-Math.PI / 2).translate(x + 3, 0, FOOT), stone); };
    const leaf = new T.Mesh(new T.PlaneGeometry(0.8, 0.5).rotateX(-Math.PI / 2 + 58 * Math.PI / 180).translate(-3, 0.95, -1.6), stone); leaf.userData.snowOnPlant = true;
    const meshes = [new T.Mesh(new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), stone), rise(-4.5, 0.35, 0.35 / LEAN), rise(-1.5, 2, 2 / LEAN), rise(1.5, 2, 0), leaf]; scene.add(...meshes); camera.position.set(0, EYE, 3); camera.lookAt(0, 0.8, -4); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const snow = makeSnow(T, {scene, quality:{field:{radius:12, resolution:512, nearResolution:64}}}), {field, shading} = snow; cpu.floorY = () => field.uniforms.floorY.value; snow.set(DEEP); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; }
    makeSnowPaint(T, {shading, cover:T.uniform(1), deep:T.uniform(DEEP), pixelWorldScale:T.uniform(0.002)}).coat(stone, {seen:(beyond, wide) => snow.seen(T.positionWorld, T.normalWorldGeometry, beyond ?? T.float(1), wide)});
    const sky = new T.HemisphereLight(0xffffff, 0xffffff, 2); sky.position.set(0, 1, 0); sky.updateMatrixWorld(true); const world = {lit:true, lights:[sky], scene:new T.Scene(), camera}, W = 480, H = 240, into = {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:T.FloatType}, depth = new Float32Array(W * H).fill(1); for (const mesh of meshes) cpu.mesh(mesh, camera, into, {depth, world});
    const inverse = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert(), p = new T.Vector3(), count = {face:[0, 0], flank:[0, 0], wall:[0, 0], leaf:[0, 0], land:[0, 0]};
    const on = ({x, y, z}) => (z > -2.4 ? (y > 0.7 ? 'leaf' : y < 0.01 ? 'land' : null) : x > -4.3 && x < -1.7 && z < FOOT - 0.02 && y > 0.05 && y < 0.31 ? 'face' : x > -1.3 && x < 1.3 && y > 0.45 && y < 1.6 ? 'flank' : x > 1.7 && x < 4.3 && y > 0.1 && y < 1.97 ? 'wall' : null);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (depth[k] === 1) continue; const at = on(p.set((i + 0.5) / W * 2 - 1, 1 - (j + 0.5) / H * 2, depth[k]).applyMatrix4(inverse)); if (at) { count[at][0] += into.d[k * 4 + 1] > 0.25 ? 1 : 0; count[at][1]++; } }
    const say = JSON.stringify(count), {face, flank, wall, land} = Object.fromEntries(Object.entries(count).map(([k, [white, all]]) => [k, white / all])); assert.ok(Object.values(count).every(([, all]) => all > 300), say);
    assert.ok(land > 0.99 && face > 0.97, `the short face stays bare: ${say}`); assert.ok(flank < 0.01 && wall < 0.01 && count.leaf[0] / count.leaf[1] < 0.02, `too much is white: ${say}`); snow.field.clear();
});

test('snow lies over a crack between two pieces of the land; at the end of the land it ends', async () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), cpu = new Cpu(), stone = new T.MeshStandardNodeMaterial();
    for (const [from, to] of [[-30, 7.97], [8.03, 16]]) scene.add(new T.Mesh(new T.PlaneGeometry(to - from, 60).rotateX(-Math.PI / 2).translate((from + to) / 2, 0, 0), stone));
    camera.position.set(9, EYE, 0); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true); const field = makeSnowField(T, {scene, radius:14, resolution:768, nearResolution:128}); cpu.floorY = () => field.uniforms.floorY.value; field.set(DEEP); for (const t of [0, 0.02]) { await field.prepare(cpu, camera, t); await field.traced; }
    const at = (name, x, z) => { const p = cpu.picture(field.pictures[name].texture), {center, span} = field.uniforms, i = Math.floor(((x - center.value.x) / span.value + 0.5) * p.w), j = Math.floor(((z - center.value.y) / span.value + 0.5) * p.w); return p.d[(j * p.w + i) * p.c]; }, high = at('ground', 5, 1);
    for (const x of [7.98, 8, 8.02]) for (const z of [-3.1, 0.4, 2.7]) assert.ok(Math.abs(at('ground', x, z) - high) < 0.02 && at('cover', x, z) > 0.2, `${at('ground', x, z)} and ${at('cover', x, z)} m of snow in the crack`);
    assert.ok(at('ground', 16.3, 1) < 1e-3 && at('cover', 16.3, 1) < 1e-3, 'nothing beyond the end'); assert.equal(field.hems.count > 0 && [...Array(field.hems.count).keys()].some(i => Math.abs(field.hems.data[i * PIECE] - 8) < 0.3), false, 'no edge along the crack'); field.dispose();
});

test('snow covers the mark that lightning burnt', async () => {
    const w = await makeWorld('earth'), {weather, camera} = w, uniformOf = node => (!node ? null : node.isUniformNode ? node : uniformOf(node.node) ?? uniformOf(node.bNode) ?? uniformOf(node.aNode)); let t = 2; const run = s => { for (let i = 0; i < s * 20; i++) weather.update(t += 0.05, camera); };
    const strike = async () => quietly(() => { const {localImpact} = weather.diagnostics.lightning, n = localImpact.strikes; for (let i = 0; i < 40 && localImpact.strikes === n; i++) { weather.debugForceLocalStrike(); run(1); } return localImpact.strikes > n; });
    const marks = () => weather.pipelineWarmupObjects().filter(m => /scorch/.test(m.name) && m.visible).map(m => uniformOf(m.material.opacityNode).value);
    weather.setWeather('darkstorm', 1); assert.ok(await strike(), 'it strikes close by'); run(3); assert.ok(Math.max(...marks()) > 0.5, `on bare ground a mark stays: ${marks()}`);
    weather.snow.thaw = 0; weather.snow.set(0.2); weather.uniforms.snowCover.value = 1; run(0.1); assert.ok(marks().every(a => a < 0.01), `under snow: ${marks()}`); w.dispose();
});
