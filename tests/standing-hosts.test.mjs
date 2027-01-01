// What hosts do with things that stand still (`object.standing`, vendor/three/EANPA_PATCHES.md): each habit once in a world that is recorded
// and once in one that is not. The card must be told the same in every picture, and never be asked for what a real one refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

const T = {...WebGPU, ...WebGPU.TSL};
globalThis.self ??= globalThis; globalThis.requestAnimationFrame ??= f => setTimeout(f, 0).unref(); globalThis.cancelAnimationFrame ??= () => {};

const picture = (name, grey = 120, size = 4) => Object.assign(new T.DataTexture(new Uint8Array(size * size * 4).fill(grey), size, size), {name, needsUpdate:true});
const around = name => Object.assign(picture(name, 90, 16), {mapping:T.CubeUVReflectionMapping, isPMREMTexture:true});
const box = (s = 2) => new T.BoxGeometry(s, s, s), plain = (name, more = {}) => Object.assign(new T.MeshBasicNodeMaterial(), {name}, more), lit = (name, more = {}) => Object.assign(new T.MeshStandardNodeMaterial(), {name}, more);

/** A world: build(w) fills w.scene, w.put(thing, set, x, y, z) joins a thing to a set if this world is a recorded one. */
async function world(standing, build, options) {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T, options); renderer.backend.jobs.together = standing; const scene = new T.Scene(), eye = (x, y, z) => { const c = new T.PerspectiveCamera(60, 1, 0.1, 500); c.position.set(x, y, z); c.updateMatrixWorld(true); return c; };
    const into = (name, more = {}) => { const t = new T.RenderTarget(64, 64, {type:T.HalfFloatType, ...more}); t.texture.name = name; return t; }, w = {gpu, renderer, scene, eye, into, camera:eye(0, 2, 12), target:into('view'), stats:renderer.standing.stats};
    w.put = (thing, set, x = 0, y = 1, z = 0) => { thing.position.set(x, y, z); thing.frustumCulled = false; if (standing && set) thing.standing = set; (thing.parent ?? scene).add(thing); return thing; };
    w.look = (target = w.target, camera = w.camera, what = scene) => { renderer.setRenderTarget(target); renderer.render(what, camera); renderer.setRenderTarget(null); };
    w.sun = () => { renderer.shadowMap.enabled = true; const sun = new T.DirectionalLight(0xffffff, 2); sun.position.set(5, 10, 5); sun.castShadow = true; sun.shadow.mapSize.set(32, 32); scene.add(sun, sun.target); return sun; };
    await build(w); w.draw ??= () => w.look();
    w.frame = () => { renderer._nodes.nodeFrame.update(); gpu.draws.length = 0; w.draw(w); return gpu.draws; }; return w;
}
// (two worlds in one process may list the same values in another order)
const told = draws => draws.map(d => ({pipeline:d.pipeline.replace(/_\d+$/, ''), target:d.target, width:d.width, count:d.count, instances:d.instances, textures:[...d.textures].sort(), numbers:[...d.buffers, ...d.vertices].map(b => Array.from(b).sort((a, c) => a - c).join(' ')).sort()}));
const sorted = list => list.map(d => JSON.stringify(d)).sort();

/** build(w); each(w, i): before every picture; order: draws come in the same order as well; rests: how many of the last pictures are replayed at least (share) */
async function host(why, {build, each, options, order = false, frames = 14, quiet = 5}) {
    const a = await world(false, build, options), b = await world(true, build, options), names = draws => draws.map(d => d.pipeline.replace(/^renderPipeline_|_\d+$/g, ''));
    for (let i = 0; i < quiet + frames; i++) {
        if (each && i >= quiet) for (const w of [a, b]) each(w, i - quiet); const x = a.frame(), y = b.frame();
        assert.equal(y.length, x.length, `${why}, picture ${i}: as many draws (${names(x)} / ${names(y)})`); const [p, q] = [sorted(told(x)), sorted(told(y))]; p.forEach((d, k) => assert.deepEqual(JSON.parse(q[k]), JSON.parse(d), `${why}, picture ${i}, draw ${k}`));
        if (order) assert.deepEqual(names(y), names(x), `${why}, picture ${i}: in the same order`);
    }
    assert.deepEqual(b.gpu.faults, a.gpu.faults, why); assert.ok(![...a.gpu.faults, ...b.gpu.faults].some(f => /written again/.test(f)), why); return {a, b, stats:b.stats};
}
const habits = (title, all) => test(title, async () => { for (const [why, spec] of Object.entries(all)) await host(why, spec); });
const second = w => { w.other = w.eye(9, 2, 3); w.map = w.into('second view'); };

habits('light and pictures that a host changes are seen in the next picture', {
    'the light around the scene gets weaker':{build:w => { w.scene.environment = around('sky light'); w.put(new T.Mesh(box(), lit('wall')), 'yard'); }, each:(w, i) => { if (i === 2) w.scene.environmentIntensity = 0.2; if (i > 7) w.scene.environmentIntensity += 0.01; }},
    'and turns':{build:w => { w.scene.environment = around('sky light'); w.put(new T.Mesh(box(), lit('wall')), 'yard'); }, each:(w, i) => { if (i === 2) w.scene.environmentRotation.y = 1; }},
    'another sky in envNode':{build:w => { w.all = [around('morning'), around('evening')]; w.node = T.pmremTexture(w.all[0]); w.put(new T.Mesh(box(), lit('wall', {envNode:w.node})), 'yard'); }, each:(w, i) => { if (i === 2) w.node.value = w.all[1]; }},
    'another picture in a node without uv of its own':{build:w => { w.all = [picture('first'), picture('second', 30)]; w.node = T.texture(w.all[0]); w.put(new T.Mesh(box(), plain('belt', {colorNode:w.node.sample(T.uv().mul(2)).add(w.node)})), 'yard'); }, each:(w, i) => { if (i === 2) w.node.value = w.all[1]; }},
    'a picture that moves over its surface':{build:w => { w.map = picture('belt'); w.put(new T.Mesh(box(), plain('belt', {colorNode:T.texture(w.map)})), 'yard'); w.put(new T.Mesh(box(), plain('other belt', {map:w.map, opacityNode:T.float(1)})), 'yard', 3); }, each:w => { w.map.offset.x += 0.01; }},
    'the level of a picture':{build:w => { w.level = T.uniform(0); w.put(new T.Mesh(box(), plain('far picture', {colorNode:T.texture(picture('map', 120, 16)).level(w.level)})), 'yard'); }, each:w => { w.level.value += 0.25; }},
    'a picture on a screen that gets another size':{build:w => { w.shown = w.into('on the screen'); w.inside = new T.Scene(); w.inside.add(new T.Mesh(box(), plain('inside'))); w.put(new T.Mesh(box(), plain('screen', {colorNode:T.texture(w.shown.texture, T.uv())})), 'yard'); w.look(w.shown, w.camera, w.inside); }, each:(w, i) => { if (i === 2) w.shown.setSize(32, 32); if (i === 6) w.look(w.shown, w.camera, w.inside); if (i === 9) w.shown.dispose(); }},
});

habits('values that are worked out for each thing are asked for as ever', {
    'the place of something else':{build:w => { w.walker = new T.Object3D(); w.scene.add(w.walker); w.put(new T.Mesh(box(), plain('grass', {positionNode:T.positionLocal.add(T.objectPosition(w.walker).mul(0.1))})), 'yard'); }, each:w => { w.walker.position.x += 0.5; }},
    'a property of the host':{build:w => { w.params = {glow:0.1}; w.put(new T.Mesh(box(), plain('lamp', {colorNode:T.reference('glow', 'float', w.params).toVec3()})), 'yard'); }, each:w => { w.params.glow += 0.1; }},
    'onObjectUpdate()':{build:w => { w.lamps = [-3, 3].map(x => w.put(new T.Mesh(box(), w.lit ??= plain('lamps', {colorNode:T.uniform(0).onObjectUpdate(({object}) => object.userData.glow ?? 0).toVec3()})), 'yard', x)); }, each:(w, i) => { if (i % 5 === 2) w.lamps[i % 2].userData.glow = i; }},
    'onRenderUpdate() of a thing that is not the nearest':{build:w => { w.stove = w.put(new T.Mesh(box(), plain('stove', {colorNode:T.uniform(0).onRenderUpdate(({object}) => object.userData.heat ?? -1).toVec3()})), 'yard', 0, 1, -3); w.stove.userData.heat = 0.5; w.put(new T.Mesh(box(), plain('wall')), 'yard', 0, 1, 5); }, each:(w, i) => { if (i === 4) w.stove.userData.heat = 0.9; }},
    'where a thing stands before the viewer':{build:w => { w.put(new T.Mesh(box(), plain('sign', {colorNode:T.modelViewPosition.z.negate().div(50).toVec3()})), 'yard'); }, each:w => { w.camera.position.z += 0.5; w.camera.updateMatrixWorld(true); }},
    'high precision':{build:w => { w.renderer.highPrecision = true; w.put(new T.Mesh(box(), lit('wall')), 'yard'); }, each:w => { w.camera.position.x += 0.5; w.camera.updateMatrixWorld(true); }},
    'a thin film':{build:w => { w.scene.add(new T.DirectionalLight(0xffffff, 2)); w.film = Object.assign(new T.MeshPhysicalNodeMaterial({iridescence:1, iridescenceThicknessRange:[100, 400]}), {name:'shell', opacityNode:T.float(1)}); w.put(new T.Mesh(box(), w.film), 'yard'); }, each:(w, i) => { if (i === 2) w.film.iridescenceThicknessRange[1] = 800; }},
    'onBeforeRender()':{build:w => { w.glow = T.uniform(0); w.now = 0; w.put(new T.Mesh(box(), plain('lamp', {colorNode:w.glow.toVec3()})), 'yard').onBeforeRender = () => { w.glow.value = w.now; }; }, each:w => { w.now += 0.1; }},
    'instances without an InstancedMesh':{build:w => { w.grass = w.put(new T.Mesh(box(), plain('grass', {positionNode:T.positionLocal.add(T.vec3(T.instanceIndex.toFloat(), 0, 0))})), 'yard'); w.grass.count = 10;
        const g = new T.InstancedBufferGeometry(), b = box(); g.setAttribute('position', b.attributes.position); g.setIndex(b.index); g.setAttribute('at', new T.InstancedBufferAttribute(new Float32Array(120), 3)); g.instanceCount = 10; g.boundingSphere = new T.Sphere(new T.Vector3(), 9); w.stones = w.put(new T.Mesh(g, plain('stones', {positionNode:T.positionLocal.add(T.attribute('at', 'vec3'))})), 'yard', 4); }, each:(w, i) => { if (i === 2) w.grass.count = 25; if (i === 5) w.stones.geometry.instanceCount = 25; if (i === 9) w.grass.count = 0; }},
    'two lists that take turns':{build:w => { w.lists = [1, 2].map(k => new T.StorageInstancedBufferAttribute(new Float32Array(40).fill(k), 4)); w.node = T.storage(w.lists[0], 'vec4', 10); w.put(new T.Mesh(box(), plain('swarm', {positionNode:T.positionLocal.add(w.node.toReadOnly().element(T.instanceIndex).xyz)})), 'yard').count = 10; }, each:(w, i) => { if (i < 8) w.node.value = w.lists[(i + 1) % 2]; }},
    'a list that a node brings':{build:w => { w.list = new T.InstancedBufferAttribute(new Float32Array(12).fill(1), 3); w.put(new T.Mesh(box(), plain('posts', {positionNode:T.positionLocal.add(T.instancedBufferAttribute(w.list))})), 'yard').count = 4; }, each:(w, i) => { if (i === 2) { w.list.array.fill(5); w.list.needsUpdate = true; } }},
});

habits('what several pictures of one frame have in common is not mixed up', {
    'a value that is one thing for each of two viewers':{build:w => { second(w); w.tint = T.uniform(0); w.put(new T.Mesh(box(), plain('wall', {colorNode:w.tint.toVec3()})), 'yard'); w.draw = () => { w.tint.value = 1; w.look(w.map, w.other); w.tint.value = 0.25; w.look(); }; }},
    'a colour':{build:w => { second(w); const m = plain('wall'); w.put(new T.Mesh(box(), m), 'yard'); w.draw = () => { m.color.setRGB(1, 0, 0); w.look(w.map, w.other); m.color.setRGB(0, 0.5, 0.25); w.look(); }; }},
    'a place':{build:w => { second(w); const wall = w.put(new T.Mesh(box(), plain('wall')), 'yard'); w.draw = () => { wall.position.x = 5; w.look(w.map, w.other); wall.position.x = -5; w.look(); }; }},
    'pictures whose depths are of two kinds':{build:w => { w.put(new T.Mesh(box(), plain('wall')), 'yard'); w.first = w.into('depth first'); w.first.depthTexture = new T.DepthTexture(64, 64, T.FloatType); w.draw = () => { w.look(w.first); w.look(); }; }},
    'pictures of two colour spaces':{build:w => { w.put(new T.Mesh(box(), plain('wall')), 'yard'); w.both = [w.into('linear', {type:T.UnsignedByteType}), w.into('srgb', {type:T.UnsignedByteType, colorSpace:T.SRGBColorSpace})]; w.draw = () => w.both.forEach(t => w.look(t)); }},
    'a picture of names, and then the picture itself':{build:w => { for (const x of [-4, 0, 4]) w.put(new T.Mesh(box(), plain(`wall ${x}`)), 'yard', x); w.names = w.into('names'); const name = plain('name', {colorNode:T.vec3(1, 0, 0)}), byName = (object, s, c, g, m, ...rest) => w.renderer.renderObject(object, s, c, g, name, ...rest); w.draw = () => { w.renderer.setRenderObjectFunction(byName); w.look(w.names); w.renderer.setRenderObjectFunction(null); w.look(); }; }},
    'the outline of what is chosen':{build:w => { w.walls = [-4, 0, 4].map(x => w.put(new T.Mesh(box(), plain(`wall ${x}`)), 'yard', x)); w.chosen = new Set(); w.outline = w.into('outline'); const choose = (object, ...rest) => { if (w.chosen.has(object)) w.renderer.renderObject(object, ...rest); }; w.draw = () => { w.renderer.setRenderObjectFunction(choose); w.look(w.outline); w.renderer.setRenderObjectFunction(null); }; }, each:(w, i) => { if (i === 3) w.chosen.add(w.walls[1]); }},
    'a stencil that all things write':{build:w => { w.put(new T.Mesh(box(), plain('wall')), 'yard'); const mask = plain('mask', {stencilWrite:true, stencilRef:1, stencilFunc:T.AlwaysStencilFunc, stencilZPass:T.ReplaceStencilOp}), t = w.into('mask', {stencilBuffer:true}); w.draw = () => { w.scene.overrideMaterial = mask; w.look(t); w.scene.overrideMaterial = null; w.look(); }; }},
    'water that looks at what is drawn already':{build:w => { w.put(new T.Mesh(box(), plain('water', {colorNode:T.viewportSharedTexture(T.screenUV).rgb.mul(0.5)})), 'yard'); w.put(new T.Mesh(box(), plain('wall')), 'yard', 4); }},
    'a bundle group of three':{build:w => { const group = new T.BundleGroup(), inside = new T.Mesh(box(), plain('inside')); w.scene.add(group); group.add(inside); w.put(inside, 'yard', -3); w.put(new T.Mesh(box(), plain('beside')), 'yard', 3); }},
});

test('where the order of drawing counts, it is that of three', async () => {
    await host('a sky of the host: a ball around the viewer that asks for no depth', {order:true, build:w => { const ball = w.put(new T.Mesh(new T.SphereGeometry(100, 8, 6), plain('ball', {side:T.BackSide, depthTest:false, depthWrite:false})), null); ball.position.copy(w.camera.position); for (const x of [-3, 3]) w.put(new T.Mesh(box(), plain('wall')), 'yard', x); }});
    await host('something unseen that hides what is behind it', {order:true, build:w => { w.put(new T.Mesh(box(), plain('unseen', {colorWrite:false})), 'yard', 0, 1, 2); w.put(new T.Mesh(box(), plain('wall')), 'yard', 0, 1, -2); }, each:(w, i) => { if (i === 2) { w.camera.position.set(0, 2, -12); w.camera.lookAt(0, 1, 0); w.camera.updateMatrixWorld(true); } }});
});

// (A value of the group that all things share is looked at by each material's list. Recorded or not.)
test('a shared value that is set anew between two things of one picture reaches the second', async () => {
    for (const group of ['renderGroup', 'frameGroup']) {
        const mix = T.uniform(0).setGroup(T[group]), mark = T.uniform(7).setGroup(T[group]); let now = 0;
        const w = await world(false, w => { w.put(new T.Mesh(box(1), plain('first', {colorNode:mix.toVec3()})), null).onBeforeRender = () => { mix.value = 1; }; w.put(new T.Mesh(box(1), plain('second', {colorNode:mix.mul(mark).toVec3()})), null, 0, 1, -5).onBeforeRender = () => { mix.value = now; }; });
        for (let i = 1; i < 6; i++) { now = i / 8; const list = w.frame()[1].buffers.map(b => [...b]).find(b => b.includes(7)); assert.equal(list[list.indexOf(7) - 1], now, `${group}, picture ${i}`); }
    }
});

test('the smaller levels of a picture that a compute shader paints follow it', async () => {
    const made = []; for (const standing of [false, true]) { const w = await world(standing, w => { const s = new T.StorageTexture(64, 64); s.minFilter = T.LinearMipmapLinearFilter; s.generateMipmaps = true; const turn = T.uniform(0), paint = T.Fn(() => { T.textureStore(s, T.uvec2(T.instanceIndex.mod(64), T.instanceIndex.div(64)), T.vec4(turn, 0, 0, 1)); })().compute(64 * 64);
        w.put(new T.Mesh(box(), plain('sea', {colorNode:T.texture(s, T.uv())})), 'yard'); const {textureUtils} = w.renderer.backend, make = textureUtils.generateMipmaps; w.made = 0; textureUtils.generateMipmaps = function (t) { if (t === s) w.made++; return make.call(this, t); }; w.draw = () => { turn.value++; w.renderer.compute(paint); w.look(); }; }); for (let i = 0; i < 12; i++) w.frame(); made.push(w.made); if (standing) assert.ok(w.stats.replayed > 6); }
    assert.deepEqual(made, [12, 12]);
});

test('a set that never comes to rest is left alone, and one that does is replayed', async () => {
    const run = async (build, frames = 200) => { const w = await world(true, build); for (let i = 0; i < 8; i++) w.frame(); const before = {...w.stats}; for (let i = 0; i < frames; i++) w.frame(); return {w, recorded:w.stats.recorded - before.recorded, replayed:w.stats.replayed - before.replayed, drawn:w.stats.drawn - before.drawn}; };
    const film = await run(w => { const v = new T.VideoTexture({readyState:4, videoWidth:4, videoHeight:4, width:4, height:4, requestVideoFrameCallback:() => 1, cancelVideoFrameCallback() {}}); v.colorSpace = T.SRGBColorSpace; w.put(new T.Mesh(box(), plain('screen', {colorNode:T.texture(v, T.uv())})), 'yard'); for (let i = 0; i < 5; i++) w.put(new T.Mesh(box(), plain('wall')), 'yard', i, 1, -5); }); assert.ok(film.recorded < 12 && film.replayed === 0, JSON.stringify([film.recorded, film.drawn]));
    // (without shadow_material_cache.js all things share one material for their shadows, and three writes the cut of each into it)
    const leaves = await run(w => { w.sun(); for (const [m, set, x] of [[lit('wall'), 'camp', -3], [lit('leaf', {alphaTest:0.5, map:picture('leaf')}), 'plants', 3]]) { const o = w.put(new T.Mesh(box(), m), set, x); o.castShadow = o.receiveShadow = true; } }); assert.ok(leaves.recorded < 20 && leaves.replayed >= 400, JSON.stringify([leaves.recorded, leaves.replayed, leaves.drawn]));
    for (const z of [5, -5]) { const metal = await run(w => { w.scene.add(new T.DirectionalLight(0xffffff, 2)); w.put(new T.Mesh(box(), Object.assign(new T.MeshPhysicalNodeMaterial({metalness:1, anisotropy:0.8, anisotropyRotation:0.5}), {name:'brushed metal'})), 'camp', 0, 1, z); w.put(new T.Mesh(box(), lit('wall')), 'camp', 3); }, 60); assert.deepEqual([metal.recorded, metal.replayed, metal.drawn], [0, 60, 0], `brushed metal at ${z}`); }
});

test('what is thrown away ends only the recordings it is in, and nobody keeps what nobody looks at', async () => {
    const w = await world(true, w => { w.sun(); ['land', 'camp', 'plants', 'rocks'].forEach((set, i) => { const m = w.put(new T.Mesh(box(), lit(set)), set, i * 3); m.castShadow = m.receiveShadow = true; }); w.cap = w.put(new T.Mesh(box(), lit('cap')), 'rocks', 0, 5); });
    for (let i = 0; i < 6; i++) w.frame(); let before = {...w.stats}; w.cap.geometry.dispose(); w.frame(); assert.deepEqual([w.stats.recorded - before.recorded, w.stats.replayed - before.replayed], [1, 7], 'a cap of the rocks is gone, which throws no shadow');
    w.cap.removeFromParent(); for (let i = 0; i < 6; i++) w.frame(); before = {...w.stats}; w.cap.material.dispose(); w.frame(); assert.equal(w.stats.replayed - before.replayed, 8, 'it is in no set any more');
    const {standing, _nodes:{nodeFrame}} = w.renderer, kept = standing.all.size, held = () => Math.max(...[...w.renderer._objects._renderObjects].map(r => r.records?.size ?? 0));
    for (let i = 0; i < 9; i++) { const passer = w.eye(i, 2, 12); for (let k = 0; k < 4; k++) { nodeFrame.update(); w.look(w.target, passer); } } assert.ok(standing.all.size >= kept + 36 && held() >= 10);
    for (let i = 0; i < 4300; i++) { nodeFrame.update(); if (i % 300 === 0) w.look(); } assert.ok(standing.all.size <= kept && held() === 1, `${standing.all.size} recordings of ${kept}, ${held()} of one thing`);
});

test('renderer.info counts what the card was given', async () => {
    const all = []; for (const standing of [false, true]) { const w = await world(standing, w => { w.sun(); for (let i = 0; i < 5; i++) { const m = w.put(new T.Mesh(box(), lit('wall')), 'camp', i * 3); m.castShadow = m.receiveShadow = true; } }); all.push(Array.from({length:7}, () => { const {render} = w.renderer.info, before = [render.drawCalls, render.triangles], draws = w.frame(); return [render.drawCalls - before[0], render.triangles - before[1], draws.length]; })); }
    assert.deepEqual(all[1], all[0]); assert.deepEqual(all[0][6], [10, 120, 10]);
});

// (A mark that hardly ever changes, whether snow may lie on a thing, say, need not be asked of two hundred things in every picture.)
test('a mark that says it may wait is asked of a few things in turn, and seen within eight pictures', async () => {
    let asked = 0; const w = await world(true, w => { const mark = T.uniform(0).onObjectUpdate(({object}) => { asked++; return object.userData.mark ?? 0; }); mark.inTurn = true; w.posts = Array.from({length:40}, (_, i) => w.put(new T.Mesh(box(1), w.post ??= plain('post', {colorNode:mark.toVec3()})), 'yard', i - 20)); });
    for (let i = 0; i < 8; i++) w.frame(); asked = 0; for (let i = 0; i < 8; i++) w.frame(); assert.equal(asked, 40, 'each once in eight pictures');
    for (const k of [0, 17, 39]) { w.posts[k].userData.mark = 0.5; let waited = 0; for (let i = 1; i < 12 && !waited; i++) if (w.frame().some(d => d.buffers.some(b => [...b].includes(0.5)))) waited = i; assert.ok(waited > 0 && waited <= 8, `post ${k}: seen in picture ${waited}`); w.posts[k].userData.mark = 0; for (let i = 0; i < 20; i++) w.frame(); }
});

test('a function of the host that draws a pass is asked whether it goes by the material alone', async () => {
    const w = await world(true, w => { for (const x of [-4, 0, 4]) w.put(new T.Mesh(box(), plain(`wall ${x}`)), 'yard', x); w.seen = []; w.by = (object, ...rest) => { w.seen.push(object.material.name); w.renderer.renderObject(object, ...rest); }; w.draw = () => { w.renderer.setRenderObjectFunction(w.by); w.look(); w.renderer.setRenderObjectFunction(null); }; });
    const last = () => { w.seen.length = 0; assert.equal(w.frame().length, 3); return [...w.seen].sort().join(); }, all = 'wall -4,wall 0,wall 4';
    for (let i = 0; i < 6; i++) assert.equal(last(), all, 'it says nothing: it is called for each, every time'); w.by.standing = true; for (let i = 0; i < 6; i++) last(); assert.equal(last(), '');
    w.by.standing = material => material.name !== 'wall 0' && {says:'yes'}; for (let i = 0; i < 6; i++) last(); assert.equal(last(), 'wall 0');
});
