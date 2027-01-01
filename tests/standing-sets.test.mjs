// What stands still (`object.standing`, vendor/three/EANPA_PATCHES.md) is drawn from recordings. The card must be told exactly what it
// would be told without them: the same draws into the same pictures, with the same values, pictures, corners and instances.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

const T = {...WebGPU, ...WebGPU.TSL};
globalThis.self ??= globalThis; globalThis.requestAnimationFrame ??= f => setTimeout(f, 0).unref(); globalThis.cancelAnimationFrame ??= () => {};

const picture = (name, grey = 120) => Object.assign(new T.DataTexture(new Uint8Array(4 * 4 * 4).fill(grey), 4, 4), {name, needsUpdate:true});

/** A yard with walls, trees in one instanced mesh, a ball that moves, sun and shadow. `standing`: whether walls, land and trees are recorded. */
async function yard(standing) {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 500), seen = {}; renderer.backend.jobs.together = standing;
    renderer.shadowMap.enabled = true; camera.position.set(0, 2, 12); camera.updateMatrixWorld(true);
    const sun = new T.DirectionalLight(0xffffff, 2); sun.position.set(20, 30, 10); sun.castShadow = true; sun.shadow.mapSize.set(64, 64); scene.add(sun, sun.target, new T.HemisphereLight(0xffffff, 0x444444, 1));
    const wind = T.uniform(0).setGroup(T.renderGroup), tint = T.uniform(new T.Color(1, 1, 1)), own = T.uniform(0).onObjectUpdate(({object}) => object.userData.age ?? 0);
    const bark = picture('bark'), stone = new T.MeshStandardNodeMaterial({name:'stone', color:0x887766, map:picture('stone')}), leaf = new T.MeshStandardNodeMaterial({name:'leaf', color:0x338833});
    leaf.colorNode = T.texture(bark).rgb.mul(tint).add(own.mul(0.01)); leaf.positionNode = T.positionLocal.add(T.vec3(wind, 0, 0));
    const add = (mesh, set, ...at) => { mesh.position.set(...at); mesh.castShadow = mesh.receiveShadow = true; if (standing && set) mesh.standing = set; scene.add(mesh); return mesh; };
    const land = add(new T.Mesh(new T.PlaneGeometry(40, 40), stone), 'yard', 0, 0, 0), walls = [-6, 0, 6].map(x => add(new T.Mesh(new T.BoxGeometry(4, 3, 1), stone), 'yard', x, 1.5, -5));
    const trees = add(new T.InstancedMesh(new T.ConeGeometry(1, 3, 5), leaf, 6), 'trees', 0, 0, 0); for (let i = 0; i < 6; i++) trees.setMatrixAt(i, new T.Matrix4().makeTranslation(i * 2 - 6, 1.5, -12)); trees.count = 4; trees.frustumCulled = false;
    const ball = add(new T.Mesh(new T.SphereGeometry(1, 8, 6), new T.MeshStandardNodeMaterial({name:'ball', color:0xff0000})), null, 0, 1, 0);
    const target = new T.RenderTarget(64, 64, {type:T.HalfFloatType, depthBuffer:true}); target.texture.name = 'view';
    let prepared = 0; const direct = renderer._renderObjectDirect; renderer._renderObjectDirect = function (...a) { prepared++; return direct.apply(this, a); };
    return Object.assign(seen, {gpu, renderer, scene, camera, sun, wind, tint, bark, stone, leaf, land, walls, trees, ball, target,
        /** one picture: what the card was told */
        frame(draw = null) {
            renderer._nodes.nodeFrame.update(); gpu.draws.length = 0; prepared = 0;
            if (draw) draw(seen); else { renderer.setRenderTarget(target); renderer.render(scene, camera); renderer.setRenderTarget(null); }
            seen.prepared = prepared; return gpu.draws.map(d => ({pipeline:d.pipeline.replace(/_\d+$/, ''), target:d.target, width:d.width, count:d.count, instances:d.instances, textures:d.textures, numbers:[...d.buffers, ...d.vertices].map(b => Array.from(b).join(' ')).sort()})).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
        }});
}

/** Two yards side by side, one of them recorded: whatever happens to both, the card is told the same. */
async function pair() {
    const [plain, kept] = [await yard(false), await yard(true)];
    return {plain, kept, both(change) { for (const y of [plain, kept]) change(y); },
        same(why, frames = 1) { for (let i = 0; i < frames; i++) { const a = plain.frame(), b = kept.frame(); assert.equal(b.length, a.length, `${why}: as many draws`); b.forEach((d, k) => assert.deepEqual(d, a[k], `${why}, frame ${i}: draw ${k} (${a[k].pipeline} into ${a[k].target})`)); } }};
}

test('a recorded yard is told to the card draw by draw as an unrecorded one, and prepares only what moves', async () => {
    const {plain, kept, both, same} = await pair();
    same('at first', 4);
    assert.ok(kept.renderer.standing.stats.recorded >= 4, 'two sets, for the viewer and for the sun, are recorded');
    both(y => { y.ball.position.x += 0.5; y.wind.value = 0.25; y.camera.position.x += 0.3; y.camera.updateMatrixWorld(true); });
    same('the ball rolls, the wind blows, the viewer steps aside');
    assert.equal(plain.prepared, 12, 'without recordings: six meshes, for the viewer and for the sun');
    assert.equal(kept.prepared, 2, 'with them: the ball alone');
    assert.ok(kept.gpu.draws.some(d => d.replayed), 'and the rest was replayed');
});

test('whatever changes about what stands still is seen in the very next picture', async () => {
    const {both, kept, same} = await pair(), then = (why, change) => { same(`before ${why}`, 4); both(change); same(why, 4); };
    same('at first', 4);
    then('a wall is moved', y => { y.walls[1].position.y = 4; });
    then('a wall is hidden', y => { y.walls[0].visible = false; });
    then('and shown again', y => { y.walls[0].visible = true; });
    then('the stone gets another colour', y => { y.stone.color.set(0x112233); });
    then('the stone gets rougher', y => { y.stone.roughness = 0.2; });
    then('the stone gets another picture', y => { y.stone.map = picture('slate', 40); });
    then('the picture of the bark is painted over', y => { y.bark.image.data.fill(7); y.bark.needsUpdate = true; });
    then('a value that the host sets for one material', y => { y.tint.value.set(0.2, 0.4, 0.6); });
    then('a tree is planted', y => { y.trees.count = 5; });
    then('the trees stand elsewhere', y => { y.trees.setMatrixAt(0, new T.Matrix4().makeTranslation(9, 1, -9)); y.trees.instanceMatrix.needsUpdate = true; });
    then('all trees are felled', y => { y.trees.count = 0; });
    then('and planted again', y => { y.trees.count = 6; });
    then('the land is dug up', y => { const p = y.land.geometry.attributes.position; p.setZ(0, 3); p.needsUpdate = true; });
    then('only a part of the land is drawn', y => { y.land.geometry.setDrawRange(0, 3); });
    then('a wall throws no shadow', y => { y.walls[2].castShadow = false; });
    then('the stone is seen from both sides', y => { y.stone.side = T.DoubleSide; y.stone.needsUpdate = true; });
    then('the picture gets another size', y => { y.target.setSize(32, 32); });
    then('the sun goes round', y => { y.sun.position.set(-20, 15, 3); });
    then('a new wall', y => { const w = y.walls[0].clone(); w.position.x = 12; y.scene.add(w); y.walls.push(w); });
    then('and it is taken away', y => { const w = y.walls.pop(); w.removeFromParent(); });
    then('the walls get a geometry of their own, and the old one goes', y => { const old = y.walls[0].geometry; y.walls[0].geometry = new T.BoxGeometry(2, 2, 2); old.dispose(); });
    then('the material is thrown away and drawn all the same', y => { y.stone.dispose(); });
    assert.ok(kept.renderer.standing.stats.replayed > 60, 'and in between it was replayed');
});

test('a set that changes in every frame is drawn as always, and recorded once it is still', async () => {
    const {both, kept, same} = await pair(); same('at first', 4);
    const before = kept.renderer.standing.stats.recorded;
    for (let i = 0; i < 8; i++) { both(y => { y.trees.count = 3 + i % 3; }); same(`tree lists that change, ${i}`); }
    assert.equal(kept.renderer.standing.stats.recorded, before, 'no recording for one picture each');
    same('still again', 4); assert.ok(kept.renderer.standing.stats.recorded > before);
});

// (A change of weather or of the hour moves the haze in every frame, for minutes: as a value of each object's own it would end every recording.)
test('haze that changes in every frame ends no recording, as long as all share its values', async () => {
    const {both, kept, same} = await pair();
    both(y => { const shared = v => T.uniform(v).setGroup(T.renderGroup); y.haze = {color:shared(new T.Color(0.5, 0.6, 0.7)), density:shared(0.01)}; y.scene.fogNode = T.fog(y.haze.color, T.densityFogFactor(y.haze.density)); });
    same('at first', 5); const {recorded, drawn} = kept.renderer.standing.stats;
    for (let i = 0; i < 12; i++) { both(y => { y.haze.density.value += 0.002; y.haze.color.value.r += 0.01; }); same(`haze, ${i}`); }
    assert.deepEqual([kept.renderer.standing.stats.recorded, kept.renderer.standing.stats.drawn], [recorded, drawn]); assert.equal(kept.prepared, 2, 'the ball alone');
});

// (A mirror ball gets a new picture every few seconds, one side a frame. With a recording for each side there would be a new one every time.)
test('the six sides of a cube have one recording together, and each is drawn as it would be without', async () => {
    const {plain, kept, both} = await pair(), {stats} = kept.renderer.standing;
    both(y => { y.rig = new T.CubeCamera(0.1, 200, new T.CubeRenderTarget(32, {type:T.HalfFloatType})); y.rig.position.set(1, 2, 3); y.rig.coordinateSystem = y.renderer.coordinateSystem; y.rig.updateCoordinateSystem(); y.rig.updateMatrixWorld(true); y.scene.traverse(o => { o.frustumCulled = false; }); });          // (a set is not culled: to compare, nothing is)
    const side = i => y => { y.renderer.setRenderTarget(y.rig.renderTarget, i); y.renderer.render(y.scene, y.rig.children[i]); y.renderer.setRenderTarget(null); }, same = (i, why) => { const [a, b] = [plain.frame(side(i)), kept.frame(side(i))]; assert.equal(b.length, a.length, why); b.forEach((d, k) => assert.deepEqual(d, a[k], `${why}: draw ${k}`)); };
    for (let i = 0; i < 6; i++) same(i, `first round, side ${i}`);
    const {recorded, drawn} = stats, sets = 2; assert.equal(recorded % sets, 0);
    for (let round = 2; round < 5; round++) { for (let i = 0; i < 400; i++) kept.renderer._nodes.nodeFrame.update(); both(y => { y.rig.position.x += 2; y.rig.updateMatrixWorld(true); }); for (let i = 0; i < 6; i++) same(i, `round ${round}, side ${i}`); }
    assert.deepEqual([stats.recorded, stats.drawn], [recorded, drawn], 'nothing has changed about what stands there');
    // another mirror with the same camera leaves other things out (the shadows lie as they are, as in a capture)
    both(y => { y.sun.shadow.autoUpdate = false; });
    both(y => { for (const s of y.rig.children) s.standingView = y.walls; y.walls[0].visible = false; }); for (let i = 0; i < 6; i++) same(i, `another mirror, side ${i}`);
    const after = stats.recorded; both(y => { for (const s of y.rig.children) delete s.standingView; y.walls[0].visible = true; }); for (let i = 0; i < 6; i++) same(i, `the first again, side ${i}`);
    assert.equal(stats.recorded, after, 'and the first one goes on with what it has');
});

// (The card shades every surface as it comes: land that is drawn first is shaded below the walls and trees that cover it a moment later.)
test('what all the rest stands on is drawn after it, recorded or not', async () => {
    const {kept} = await pair(), {standing} = kept.renderer, view = () => { kept.frame(); const {draws} = kept.gpu, at = (is) => draws.findLastIndex(is); return {land:at(d => d.count === 6), trees:at(d => d.instances === 4), all:draws.length}; };
    const before = view(); assert.ok(before.land >= 0 && before.land < before.trees, 'as the sets come');
    standing.last = ['yard', 'a set that there is none of'];
    for (let i = 0; i < 6; i++) { const {land, trees, all} = view(); assert.equal(all, before.all); assert.ok(land > trees, `frame ${i}`); }
    assert.ok(kept.gpu.draws.some(d => d.replayed), 'also from the recordings');
});

// (three draws a picture that is set as the scene's background first of all and without asking for depth: drawn later it would cover everything.)
test('the background of a scene is drawn before all that stands there, recorded or not', async () => {
    const {plain, kept, both, same} = await pair(); both(y => { y.scene.background = Object.assign(new T.DataTexture(new Uint16Array(32 * 16 * 4).fill(14000), 32, 16, T.RGBAFormat, T.HalfFloatType), {mapping:T.EquirectangularReflectionMapping, name:'sky all around', needsUpdate:true}); });
    for (let i = 0; i < 6; i++) { same(`with a background, ${i}`); for (const y of [plain, kept]) { const view = y.gpu.draws.filter(d => d.target === 'view'); assert.ok(view.length > 4); assert.ok(/Background/.test(view[0].pipeline) && view.slice(1).every(d => !/Background/.test(d.pipeline)), `frame ${i}: ${view.map(d => d.pipeline).join(', ')}`); } }
    assert.ok(kept.gpu.draws.some(d => d.replayed));
});

test('a thing that is thrown away ends every recording it is in', async () => {
    const {both, kept, same} = await pair(); same('at first', 5); const {stats} = kept.renderer.standing, {recorded} = stats, objects = [...kept.renderer._objects._renderObjects ?? []].filter(r => r.object === kept.walls[0]);
    assert.ok(objects.length >= 2 && objects.every(r => r.records?.size === 1), 'the wall is drawn for the viewer and for the sun'); objects[0].records.add(objects[1].records.values().next().value); objects[0].dispose();
    same('after that', 3); assert.ok(stats.recorded >= recorded + 2, `${stats.recorded - recorded} recorded anew`);
});

test('recordings can be switched off, and what cannot be recorded is drawn as always', async () => {
    const {both, kept, same} = await pair(); same('at first', 4);
    kept.renderer.standing.enabled = false; same('switched off', 2); assert.equal(kept.prepared, 12);
    kept.renderer.standing.enabled = true; same('and on', 4); assert.equal(kept.prepared, 2);
    both(y => { y.stone.transparent = true; y.stone.opacity = 0.5; y.stone.needsUpdate = true; }); same('glass walls', 4);
    both(y => { y.walls[1].renderOrder = -1; }); same('one of them before all others', 4);
});
