import test from 'node:test';
import assert from 'node:assert/strict';
import * as CORE from '../vendor/three/three.core.js';
import { makeSceneCapture } from '../src/scene_capture.js';

// What a mirror shows is drawn with the shaders of the viewer's own picture: into targets of the same kind, with the same outputs,
// in the same context. Another of any of these would be another shader for every material of the scene. The renderer only takes notes.
class Target {
    constructor(width, height, { count = 1, type, format, depthBuffer = true, stencilBuffer = false, samples = 0 } = {}) {
        Object.assign(this, { width, height, depthBuffer, stencilBuffer, samples, depthTexture: null, disposals: 0, textures: Array.from({ length: count }, () => ({ type, format, colorSpace: '', of: this })) });
    }
    get texture() { return this.textures[0]; }
    dispose() { this.disposals++; }
}
function fixture() {
    const notes = [], name = (texture) => (texture.isCube ? 'cube' : texture.of === viewer.target ? 'the viewer\'s own' : texture.sky ? 'sky' : 'tile');
    const renderer = {
        contextNode: { own: true }, target: null, mrt: null, toneMapping: 'aces', outputColorSpace: 'display', autoClearColor: true,
        initRenderTarget() {}, setRenderTarget(target, face = 0) { this.target = target; this.face = face; }, setMRT(mrt) { this.mrt = mrt; },
        copyTextureToTexture(from, to, region, at) { notes.push(`${name(from)} to ${name(to)}${at ? ` side ${at.z}` : ''}`); },
        render() { notes.push('draw'); this.onDraw?.(); }, async compileAsync() { notes.push('compile'); this.onDraw?.(); },
    };
    const saved = ({ contextNode, target, face, mrt, toneMapping, outputColorSpace }) => ({ contextNode, target, face, mrt, toneMapping, outputColorSpace });
    const T = { ...CORE, RenderTarget: Target, DepthTexture: class { constructor(w, h, type) { this.type = type; } }, context: (value) => value, mrt: (value) => value, output: 'output', RendererUtils: { saveRendererState: saved, restoreRendererState: Object.assign } };
    const scene = new CORE.Scene(), wall = new CORE.Mesh(new CORE.BoxGeometry(), new CORE.MeshStandardMaterial()), pane = new CORE.Mesh(new CORE.BoxGeometry(), new CORE.MeshStandardMaterial({ depthWrite: false }));
    scene.add(wall, pane);
    const target = new Target(1920, 1080, { count: 4, type: CORE.HalfFloatType, format: CORE.RGBAFormat }); ['output', 'normal', 'metalrough', 'emissive'].forEach((n, i) => Object.assign(target.textures[i], { name: n, type: i < 2 ? CORE.HalfFloatType : CORE.UnsignedByteType })); target.depthTexture = { type: CORE.FloatType, format: CORE.DepthFormat };
    const screen = [], context = { surfaces: true }, outputs = { four: true }, viewer = { target, outputs, context: () => context, onScreen: (on) => screen.push(on) };
    const cube = { width: 256, height: 256, texture: { isCube: true } }, capture = makeSceneCapture(T, renderer, scene);
    return { T, renderer, scene, wall, pane, viewer, screen, context, outputs, cube, capture, notes };
}

test('a side is drawn as the viewer\'s picture is, into targets of its own, and laid into the cube', () => {
    const { renderer, scene, pane, viewer, screen, context, outputs, cube, capture, notes } = fixture(), before = [renderer.contextNode, renderer.mrt, renderer.target];
    capture.asViewer(viewer); let drawn = null;
    renderer.onDraw = () => {
        const { target } = renderer; drawn = target;
        assert.equal(renderer.contextNode, context, 'the very same context'); assert.equal(renderer.mrt, outputs, 'the very same outputs'); assert.notEqual(target, viewer.target); assert.deepEqual([target.width, target.height, renderer.face], [256, 256, 0]);
        for (const key of ['name', 'type', 'format', 'colorSpace']) assert.deepEqual(target.textures.map((t) => t[key]), viewer.target.textures.map((t) => t[key]), key);
        assert.deepEqual([target.samples, target.depthBuffer, target.stencilBuffer, target.depthTexture.type, target.depthTexture.format], [0, true, false, CORE.FloatType, CORE.DepthFormat]);
        assert.deepEqual(screen, [false], 'what only the screen knows is switched off'); assert.equal(pane.visible, false); assert.equal(renderer.autoClearColor, false); assert.equal(scene.background, null);
    };
    capture.side(cube, 3, {}, { behind: { sky: true }, background: { name: 'light of the sky' } });
    assert.deepEqual(notes, ['sky to tile', 'draw', 'tile to cube side 3']); assert.deepEqual(screen, [false, true]); assert.deepEqual([renderer.contextNode, renderer.mrt, renderer.target, renderer.autoClearColor, pane.visible], [...before, true, true]);
    // the next side uses the same targets, and without a painted sky its light stands behind
    const first = drawn; screen.length = notes.length = 0; renderer.onDraw = () => { drawn = renderer.target; assert.equal(scene.background.name, 'light of the sky'); assert.equal(renderer.autoClearColor, true); };
    capture.side(cube, 4, {}, { background: { name: 'light of the sky' } }); assert.equal(drawn, first); assert.deepEqual(notes, ['draw', 'tile to cube side 4']);
    capture.dispose(); assert.equal(first.disposals, 1);
});

test('after an error everything is as before, and on the screen again', async () => {
    const { renderer, pane, viewer, screen, cube, capture, notes } = fixture(), own = renderer.contextNode; capture.asViewer(viewer); renderer.onDraw = () => { throw new Error('lost'); };
    assert.throws(() => capture.side(cube, 0, {}), /lost/); assert.deepEqual(notes, ['draw'], 'nothing half drawn reaches the cube');
    await assert.rejects(capture.prepare(cube, {}), /lost/); assert.deepEqual(screen, [false, true, false, true]); assert.deepEqual([renderer.contextNode, renderer.target, pane.visible], [own, null, true]);
});

test('without a picture of the viewer\'s it draws straight into the cube, with shaders of its own', () => {
    const { renderer, cube, capture, notes } = fixture(); renderer.onDraw = () => { assert.equal(renderer.target, cube); assert.equal(renderer.face, 2); assert.equal(renderer.contextNode.eanpaReflectionSurfacePass, false); };
    capture.side(cube, 2, {}, { behind: { sky: true } }); assert.deepEqual(notes, ['sky to cube side 2', 'draw']);
});
