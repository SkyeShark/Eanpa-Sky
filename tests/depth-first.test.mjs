// What something in front covers is not shaded: the main picture begins with the depth that the look around has found
// (src/native_reflection_pipeline.js, src/reflection_geometry.js). That must leave no holes: both must cut the same pixels away,
// and behind what can be seen through everything must still be drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {wholePage} from './fixtures/whole-page.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

const page = await wholePage('earth', {weather:'fair'}), {T, renderer, scene, camera, pipeline} = page, {backend} = renderer, {device} = backend;
/** One picture: every pass and every copy of it, in order. */
const picture = async () => {
    const steps = [], own = device.createCommandEncoder, log = console.log; console.log = () => {};
    device.createCommandEncoder = (...a) => { const e = own(...a), begin = e.beginRenderPass;
        e.beginRenderPass = d => { const z = d.depthStencilAttachment; steps.push({into:d.colorAttachments?.[0]?.view?.texture?.label ?? z?.view.texture.label ?? '', depth:z?.view.texture, load:z?.depthLoadOp, empty:[...d.colorAttachments ?? []].map(c => ({...c.clearValue}))}); return begin(d); };
        e.copyTextureToTexture = (from, to) => { steps.push({from:from.texture, to:to.texture}); }; return e; };
    try { renderer._nodes.nodeFrame.update(); scene.traverse(o => { if (o.isLight && o.shadow) o.shadow.needsUpdate = true; }); await pipeline.look(); await pipeline.render(); } finally { device.createCommandEncoder = own; console.log = log; }
    const found = backend.get(pipeline.geometry.target.depthTexture).texture, shown = backend.get(pipeline.scenePass.getTexture('depth')).texture, at = is => steps.findIndex(is);
    return {steps, look:at(s => s.depth === found), copy:at(s => s.from === found && s.to === shown), main:at(s => s.depth === shown), shadows:steps.filter(s => /shadow/i.test(s.into) || (s.depth && s.depth !== found && s.depth !== shown && !s.from))};
};

test('the main picture begins with the depth of the look around, and a shadow map with an empty one', async () => {
    for (let i = 0; i < 2; i++) {
        const {steps, look, copy, main, shadows} = await picture();
        assert.ok(look >= 0 && copy > look && main > copy, `looked ${look}, copied ${copy}, drew ${main}`);
        assert.equal(steps[look].load, 'clear'); assert.equal(steps[main].load, 'load');
        assert.ok(shadows.length > 0, 'the sun throws its shadows'); for (const s of shadows) assert.equal(s.load, 'clear', s.into);
    }
});

// (clouds are left out where the alpha of this picture is above one: an empty sky must not look like something that stands there)
test('what the look around says of an empty sky is not the name of any thing', async () => {
    const {steps, look} = await picture(), sky = steps[look].empty[1].a; assert.ok(Number.isFinite(sky) && sky <= 1, `an empty sky has ${sky}`);
    let things = 0; scene.traverse(o => { if (o.isMesh) { things++; assert.ok(pipeline.geometry.objectId(o) > 1); } }); assert.ok(things > 2);
});

test('behind glass everything is drawn, and whoever wants to compare can have it all drawn', async () => {
    const glass = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshStandardNodeMaterial({name:'glass', transparent:true, opacity:0.4})); glass.position.set(0, 1.6, 9); scene.add(glass);
    const as = async () => { const {steps, copy, main} = await picture(); return [steps[main].load, copy >= 0]; };
    assert.deepEqual(await as(), ['clear', false], 'a pane that writes its depth would hide what stands behind it');
    glass.position.z = 400; camera.updateMatrixWorld(true); assert.deepEqual(await as(), ['load', true], 'one that is out of view hides nothing');
    scene.remove(glass); assert.equal(pipeline.setDepthFirst(false), false); assert.deepEqual(await as(), ['clear', false]); assert.equal(pipeline.setDepthFirst(true), true); assert.deepEqual(await as(), ['load', true]);
});

test('both cut the same holes, wherever the cut comes from, and the look around stands a hair behind', async () => {
    const grid = (channels, f) => { const d = new Uint8Array(8 * 8 * 4).fill(255); for (let i = 0; i < 64; i++) for (const c of channels) d[i * 4 + c] = f(i % 8, i >> 3); return Object.assign(new T.DataTexture(d, 8, 8), {needsUpdate:true}); };
    const checks = grid([3], (x, y) => (x + y) % 2 ? 255 : 20), green = grid([0, 1, 2], (x, y) => x % 3 ? 255 : 20), cut = own => new T.MeshStandardNodeMaterial({alphaTest:0.5, side:T.DoubleSide, ...own}), plane = () => new T.PlaneGeometry(2, 2, 6, 6);
    const painted = plane(), n = painted.attributes.position.count; painted.setAttribute('color', new T.BufferAttribute(new Float32Array(n * 4).map((_, i) => i % 4 === 3 ? (i >> 2) % 3 ? 1 : 0 : 0.8), 4));
    const all = {picture:[cut({map:checks})], 'picture of holes':[cut({alphaMap:green})], colour:[Object.assign(cut(), {colorNode:T.texture(checks)})], 'colour and not the picture':[Object.assign(cut({map:green}), {colorNode:T.texture(checks)})],
        corners:[cut({vertexColors:true}), painted], opacity:[Object.assign(cut(), {opacityNode:T.texture(checks).a})], mask:[Object.assign(cut({alphaTest:0}), {maskNode:T.uv().x.mul(7).fract().greaterThan(0.4)})], none:[cut({alphaTest:0})],
        'pulled nearer':[cut({alphaTest:0, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-3})]};
    const things = Object.entries(all).map(([name, [material, geometry = plane()]]) => { const m = new T.Mesh(geometry, material); m.name = material.name = name; m.position.set(0, 2, 6); scene.add(m); return m; });
    camera.updateMatrixWorld(true); await picture();
    const cpu = new Cpu({width:96, height:64}), eye = new T.PerspectiveCamera(40, 1.5, 0.1, 100); eye.position.set(0, 2, 9.5); eye.updateMatrixWorld(true); cpu.camera = eye;
    for (const thing of things) {
        const look = [...renderer._objects._renderObjects ?? []].find(r => r.object === thing && r.context.renderTarget?.name === 'reflection-current-geometry')?.material; assert.ok(look, `${thing.name} is looked at`);
        const own = thing.material, holes = material => { const list = [], into = {d:new Float32Array(96 * 64 * 4), w:96, h:64, c:4, type:T.FloatType}; thing.material = material; try { cpu.mesh(thing, eye, into, {peek:(i, gone) => list.push(gone ? 1 : 0), keep:() => false}); } finally { thing.material = own; } return list; };
        const a = holes(own), b = holes(look), gone = a.reduce((s, v) => s + v, 0); assert.ok(a.length > 500, `${thing.name}: ${a.length} pixels`); assert.deepEqual(b, a, thing.name);
        if (thing.name !== 'none' && thing.name !== 'pulled nearer') assert.ok(gone > a.length * 0.15 && gone < a.length * 0.85, `${thing.name}: ${gone} of ${a.length} are holes`); else assert.equal(gone, 0);
        assert.equal(look.polygonOffset, true); assert.deepEqual([look.polygonOffsetFactor, look.polygonOffsetUnits], own.polygonOffset ? [-1, 1] : [0, 4], thing.name);
    }
    for (const thing of things) scene.remove(thing);
});

test('two passes work out a corner with the same words, and say so', () => {
    const {vertex} = renderer._pipelines.programs, texts = [...vertex.keys()]; assert.ok(texts.length > 10);
    for (const text of texts) assert.match(text, /@builtin\( position \) @invariant builtinClipSpace/);
    assert.deepEqual(page.said.filter(s => s.startsWith('error')), []);
});
