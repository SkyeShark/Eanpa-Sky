// Where everything stands is drawn before the clouds and the picture (src/reflection_geometry.js, look() of the pipeline). Soft shade, traced
// reflections and the clouds all go by it: so it must cut the same holes as the picture, and never take the sky for a thing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {wholePage} from './fixtures/whole-page.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

const page = await wholePage('earth', {weather:'fair'}), {T, renderer, scene, camera, pipeline} = page, {backend} = renderer, {device} = backend;
/** One picture: every pass of it, in order, and what look() gives for the clouds. */
const picture = async () => {
    const steps = [], own = device.createCommandEncoder, log = console.log; console.log = () => {}; let skyIn;
    device.createCommandEncoder = (...a) => { const e = own(...a), begin = e.beginRenderPass;
        e.beginRenderPass = d => { const [first] = [...d.colorAttachments ?? []]; steps.push({into:first?.view?.texture?.label ?? '', level:first?.view?.baseMipLevel ?? 0, texture:first?.view?.texture, empty:[...d.colorAttachments ?? []].map(c => ({...c.clearValue}))}); return begin(d); }; return e; };
    try { renderer._nodes.nodeFrame.update(); skyIn = await pipeline.look(); steps.push({into:'(the clouds)'}); await pipeline.render(); } finally { device.createCommandEncoder = own; console.log = log; }
    return {steps, skyIn, at:is => steps.findIndex(is)};
};

test('the clouds are told where the sky shows before they are drawn, and rays how near things stand before they are traced', async () => {
    const {steps, skyIn, at} = await picture(), clouds = at(s => s.into === '(the clouds)'), around = backend.get(pipeline.geometry.target.texture).texture, ids = backend.get(pipeline.ambientOcclusion.target.texture).texture, main = backend.get(pipeline.scenePass.renderTarget.texture).texture;
    const look = at(s => s.texture === around), blocks = at(s => s.texture === backend.get(skyIn).texture), levels = at(s => s.texture === ids && s.level === 3), drawn = at(s => s.texture === main);
    assert.ok(look >= 0 && look < blocks && blocks < levels && levels < clouds && clouds < drawn, [look, blocks, levels, clouds, drawn].join(' '));
    assert.equal(steps.filter(s => s.texture === around).length, 1, 'the geometry is drawn once a picture'); assert.equal(ids.mipLevelCount, 4);
});

test('what it says of an empty sky is not the name of any thing', async () => {
    const {steps, at} = await picture(), around = backend.get(pipeline.geometry.target.texture).texture, sky = steps[at(s => s.texture === around)].empty[1].a; assert.ok(Number.isFinite(sky) && sky <= 1, `an empty sky has ${sky}`);
    let things = 0; scene.traverse(o => { if (o.isMesh) { things++; assert.ok(pipeline.geometry.objectId(o) > 1); } }); assert.ok(things > 2);
});

test('behind glass all clouds are worked out', async () => {
    const glass = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshStandardNodeMaterial({name:'glass', transparent:true, opacity:0.4})); glass.position.set(0, 1.6, 9); scene.add(glass);
    camera.updateMatrixWorld(true); assert.equal((await picture()).skyIn, null, 'a pane that writes its depth looks like a wall'); glass.position.z = 400; assert.ok((await picture()).skyIn, 'one that is out of view hides nothing'); scene.remove(glass);
    const decal = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshStandardNodeMaterial({name:'decal', transparent:true, alphaTest:0.1, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1})); decal.position.set(0, 1.6, 9); scene.add(decal);
    assert.ok((await picture()).skyIn, 'a decal lies on something that hides the sky'); scene.remove(decal);
});

test('whatever lets one see what is behind it takes no clouds away', async () => {
    const pane = (name, material, geometry = new T.PlaneGeometry(1, 1)) => { const m = new T.Mesh(geometry, Object.assign(material, {name})); m.name = name; m.position.set(0, 1.6, 9); return m; }, basic = () => new T.MeshBasicNodeMaterial();
    const line = new T.InstancedBufferGeometry(); line.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, 2, 0, 1, 2, 0, -1, 1, 0, 1, 1, 0, -1, 0, 0, 1, 0, 0]), 3)); line.setAttribute('uv', new T.BufferAttribute(new Float32Array(12), 2)); line.setIndex([0, 2, 1, 2, 3, 1]); line.instanceCount = 1;
    for (const k of ['instanceStart', 'instanceEnd']) line.setAttribute(k, new T.InstancedBufferAttribute(new Float32Array(k === 'instanceStart' ? [0, 0, 0] : [1, 1, 0]), 3));
    const hole = () => T.Fn(() => { T.Discard(T.uv().x.greaterThan(0.5)); return T.vec4(1, 0, 0, 1); })();
    const see = {transmission:pane('transmission', new T.MeshPhysicalNodeMaterial({transmission:1})), backdrop:pane('backdrop', Object.assign(basic(), {backdropNode:T.vec3(0.5)})), 'a hole in the colour':pane('hole', Object.assign(basic(), {colorNode:hole()})), 'a hole in the output':pane('output', Object.assign(basic(), {outputNode:hole()}))};
    const hide = {wall:pane('wall', basic()), 'a wall with a node':pane('painted', Object.assign(basic(), {colorNode:T.vec3(T.uv(), 0)})), 'a fence, cut here as well':pane('fence', Object.assign(basic(), {alphaTest:0.5, colorNode:T.vec4(1, 1, 1, T.uv().x)}))};
    const shows = async mesh => { scene.add(mesh); camera.updateMatrixWorld(true); await picture(); await picture(); const {skyIn} = await picture(); scene.remove(mesh); return skyIn === null; };
    for (const [why, mesh] of Object.entries(see)) assert.ok(await shows(mesh), why); for (const [why, mesh] of Object.entries(hide)) assert.equal(await shows(mesh), false, why);
    // in a bundle group it is drawn once and then replayed by three, without a word
    const group = new T.BundleGroup(); group.add(pane('glass in a bundle', new T.MeshStandardNodeMaterial({transparent:true, opacity:0.4}))); assert.ok(await shows(group), 'glass in a bundle group'); assert.ok((await picture()).skyIn, 'and not once it is gone');
    // wires are wires here as well, and a line with corners of its own making is no wall
    const looked = mesh => [...renderer._objects._renderObjects].filter(r => r.object === mesh && r.context.renderTarget?.name === 'reflection-current-geometry');
    const wires = pane('wires', new T.MeshBasicNodeMaterial({wireframe:true})); await shows(wires); assert.equal(looked(wires)[0].material.wireframe, true); const fat = pane('a fat line', new T.Line2NodeMaterial({linewidth:3}), line); await shows(fat); assert.equal(looked(fat).length, 0);
    // another picture needs no word either
    const dots = grey => Object.assign(new T.DataTexture(new Uint8Array(16).fill(grey), 2, 2), {needsUpdate:true}), sign = pane('sign', new T.MeshStandardNodeMaterial({alphaTest:0.5, map:dots(255)})); scene.add(sign); await picture(); const next = sign.material.map = dots(9); await picture(); assert.equal(looked(sign)[0].material.map, next); scene.remove(sign);
});

test('it cuts the same holes as the picture, wherever the cut comes from', async () => {
    const grid = (channels, f) => { const d = new Uint8Array(8 * 8 * 4).fill(255); for (let i = 0; i < 64; i++) for (const c of channels) d[i * 4 + c] = f(i % 8, i >> 3); return Object.assign(new T.DataTexture(d, 8, 8), {needsUpdate:true}); };
    const checks = grid([3], (x, y) => (x + y) % 2 ? 255 : 20), green = grid([0, 1, 2], (x, y) => x % 3 ? 255 : 20), cut = own => new T.MeshStandardNodeMaterial({alphaTest:0.5, side:T.DoubleSide, ...own}), plane = () => new T.PlaneGeometry(2, 2, 6, 6);
    const painted = plane(), n = painted.attributes.position.count; painted.setAttribute('color', new T.BufferAttribute(new Float32Array(n * 4).map((_, i) => i % 4 === 3 ? (i >> 2) % 3 ? 1 : 0 : 0.8), 4));
    const all = {picture:[cut({map:checks})], 'picture of holes':[cut({alphaMap:green})], colour:[Object.assign(cut(), {colorNode:T.texture(checks)})], 'colour and not the picture':[Object.assign(cut({map:green}), {colorNode:T.texture(checks)})],
        corners:[cut({vertexColors:true}), painted], opacity:[Object.assign(cut(), {opacityNode:T.texture(checks).a})], mask:[Object.assign(cut({alphaTest:0}), {maskNode:T.uv().x.mul(7).fract().greaterThan(0.4)})], none:[cut({alphaTest:0})]};
    const things = Object.entries(all).map(([name, [material, geometry = plane()]]) => { const m = new T.Mesh(geometry, material); m.name = material.name = name; m.position.set(0, 2, 6); scene.add(m); return m; });
    camera.updateMatrixWorld(true); await picture();
    const cpu = new Cpu({width:96, height:64}), eye = new T.PerspectiveCamera(40, 1.5, 0.1, 100); eye.position.set(0, 2, 9.5); eye.updateMatrixWorld(true); cpu.camera = eye;
    for (const thing of things) {
        const look = [...renderer._objects._renderObjects ?? []].find(r => r.object === thing && r.context.renderTarget?.name === 'reflection-current-geometry')?.material; assert.ok(look, `${thing.name} is looked at`);
        const own = thing.material, holes = material => { const list = [], into = {d:new Float32Array(96 * 64 * 4), w:96, h:64, c:4, type:T.FloatType}; thing.material = material; try { cpu.mesh(thing, eye, into, {peek:(i, gone) => list.push(gone ? 1 : 0), keep:() => false}); } finally { thing.material = own; } return list; };
        const a = holes(own), b = holes(look), gone = a.reduce((s, v) => s + v, 0); assert.ok(a.length > 500, `${thing.name}: ${a.length} pixels`); assert.deepEqual(b, a, thing.name);
        if (thing.name !== 'none') assert.ok(gone > a.length * 0.15 && gone < a.length * 0.85, `${thing.name}: ${gone} of ${a.length} are holes`); else assert.equal(gone, 0);
    }
    for (const thing of things) scene.remove(thing);
});

test('nothing is said about an error', () => { assert.deepEqual(page.said.filter(s => s.startsWith('error')), []); });
