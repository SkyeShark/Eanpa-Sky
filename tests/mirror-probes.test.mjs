import test from 'node:test';
import assert from 'node:assert/strict';
import * as CORE from '../vendor/three/three.core.js';
import { makeMirrorProbes } from '../src/mirror_probes.js';
import { makeSceneCapture } from '../src/scene_capture.js';

const { Vector3, Scene, Mesh, SphereGeometry, BoxGeometry, MeshStandardMaterial, DirectionalLight, PerspectiveCamera } = CORE;

// A scene with a mirror ball far from the viewer, a wall beside it, a pane of glass and a sun; the renderer only takes notes.
function fixture(options = {}) {
    const notes = [], resources = [];
    class Target {
        constructor(width, height) { Object.assign(this, { width, height, texture: {}, viewport: { set() {} }, disposals: 0 }); resources.push(this); }
        dispose() { this.disposals++; }
    }
    class CubeTarget extends Target {
        constructor(size) { super(size, size); this.texture = { isCubeTexture: true, image: Array(6).fill({ width: size }) }; }
    }
    class CubeCamera {
        constructor() { this.position = new Vector3(); this.children = Array.from({ length: 6 }, (_, face) => ({ face, rig: this })); }
        updateCoordinateSystem() {} updateMatrixWorld() {}
    }
    class Generator {
        constructor() { this._lodMeshes = []; resources.push(this); this.disposals = 0; }
        fromCubemap(source, target) { notes.push('filter'); return target ?? Object.assign(new Target(768, 1024), { texture: { pmremVersion: 0, mapping: 'cube-uv' } }); }
        _setSizeFromTexture() {} _allocateTarget() { return new Target(768, 1024); } _init() { this._lodMeshes = [0, 1, 2]; }
        _textureToCubeUV() { notes.push('slice'); } _applyGGXFilter() { notes.push('slice'); }
        dispose() { this.disposals++; }
    }
    const renderer = {
        contextNode: { original: true }, target: null, mrt: null, outputColorSpace: 'display', toneMapping: 'aces', autoClear: true, autoClearColor: true, coordinateSystem: 2001,
        initRenderTarget() {}, setRenderTarget(target, face = 0) { this.target = target; this.face = face; }, setMRT(mrt) { this.mrt = mrt; },
        copyTextureToTexture(from, to, region, at) { notes.push(at ? `sky ${at.z}` : 'publish'); },
        render(scene, camera) { this.onDraw?.(scene, camera); notes.push(`side ${camera.face}`); },
    };
    const T = { ...CORE, RenderTarget: Target, CubeRenderTarget: CubeTarget, CubeCamera, PMREMGenerator: Generator, NodeMaterial: class { dispose() {} }, QuadMesh: class { render() { notes.push('flow'); } },
        uniform: (value) => ({ value }), vec4: (...v) => v, ivec2: (v) => v, textureLoad: () => ({ rgb: 0 }), screenCoordinate: {}, context: (value) => value, mrt: (value) => value,
        RendererUtils: { saveRendererState: ({ contextNode, target, face, mrt, toneMapping, outputColorSpace, autoClear }) => ({ contextNode, target, face, mrt, toneMapping, outputColorSpace, autoClear }), restoreRendererState: Object.assign } };
    const scene = new Scene(), camera = new PerspectiveCamera(60, 16 / 9, 0.1, 5000);
    camera.position.set(0, 2, 84); camera.updateMatrixWorld();
    const ball = new Mesh(new SphereGeometry(2, 8, 6), new MeshStandardMaterial({ metalness: 1, roughness: 0 }));
    ball.position.set(0, 4, 0); ball.userData.ssrConvexGroup = 'ball';
    const wall = new Mesh(new BoxGeometry(), new MeshStandardMaterial()), pane = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ depthWrite: false }));
    const light = new DirectionalLight(); light.shadow.autoUpdate = true;
    scene.add(ball, wall, pane, light); scene.updateMatrixWorld(true);
    let time = 0;
    const capture = makeSceneCapture(T, renderer, scene);
    const mirrors = makeMirrorProbes(T, renderer, scene, camera, capture, { fade: 3, now: () => time, paintSky: () => true, ...options });
    mirrors.setEnvironment({ name: 'sky' });
    return { mirrors, renderer, scene, camera, ball, wall, pane, light, notes, resources, T, pass: (ms) => { time += ms; } };
}

test('a ball far from the viewer gets a picture of its own surroundings, taken from its middle', () => {
    const { mirrors, renderer, ball, wall, pane, light, scene, notes } = fixture();
    assert.ok(mirrors.owns(ball.material)); assert.ok(!mirrors.owns(wall.material)); assert.ok(mirrors.has(ball));
    const own = ball.material.envMap, seen = [];
    assert.equal(own.mapping, 'cube-uv');
    notes.length = 0;
    renderer.onDraw = (drawn, side) => {
        seen.push([ball.visible, wall.visible, pane.visible, light.shadow.autoUpdate, renderer.contextNode.eanpaReflectionSurfacePass, renderer.autoClearColor]);
        assert.ok(side.rig.position.distanceTo(new Vector3(0, 4, 0)) < 1e-6, 'from the middle of the ball, not from the eye');
    };
    const context = renderer.contextNode;
    for (let i = 0; i < 6; i++) mirrors.update();
    assert.deepEqual(notes, [0, 1, 2, 3, 4, 5].flatMap((side) => [`sky ${side}`, `side ${side}`]), 'one side a frame, the sky first');
    assert.deepEqual(seen, Array(6).fill([false, true, false, false, false, false]), 'without the ball itself and panes, over the sky, shadows as they lie');
    assert.deepEqual([ball.visible, pane.visible, light.shadow.autoUpdate, renderer.contextNode, renderer.autoClearColor, renderer.target, scene.background], [true, true, true, context, true, null, null]);
    notes.length = 0;
    while (mirrors.stats.captures === 0) { mirrors.update(); assert.ok(notes.length < 40); }
    assert.deepEqual(notes, ['slice', 'slice', 'slice', 'flow', 'flow', 'publish'], 'filtered in slices, then it flows into the picture before');
    assert.equal(ball.material.envMap, own, 'the material keeps its environment: nothing is compiled anew');
});

test('a small mirror is renewed less often than a large one, and hardly ever behind the viewer', () => {
    const { mirrors, camera, pass } = fixture();
    const settle = () => { const before = mirrors.stats.captures; for (let i = 0; i < 40 && mirrors.stats.captures === before; i++) mirrors.update(); };
    const wait = () => { settle(); const sides = mirrors.stats.faces; let ms = 0; while (mirrors.stats.faces === sides) { pass(500); ms += 500; mirrors.update(); assert.ok(ms < 60000); } settle(); return ms; };
    const far = wait();
    camera.position.set(0, 4, 8); camera.updateMatrixWorld(); const near = wait();
    camera.position.set(0, 4, -8); camera.updateMatrixWorld(); const behind = wait();
    assert.ok(near <= 2500 && far > near * 1.5 && behind >= 15000, `${near} ms near, ${far} far, ${behind} behind the viewer`);
    mirrors.invalidate(); const sides = mirrors.stats.faces; mirrors.update();
    assert.equal(mirrors.stats.faces, sides + 1, 'at once after a jump of the light');
});

test('one that comes into view with an old picture is next, and so is one that shows another weather', () => {
    const { mirrors, camera, pass } = fixture(), settle = () => { const before = mirrors.stats.captures; for (let i = 0; i < 40 && mirrors.stats.captures === before; i++) mirrors.update(); }, looks = [0, 1, 0.4]; mirrors.watch(() => looks);
    const wait = () => { const sides = mirrors.stats.faces; let ms = 0; while (mirrors.stats.faces === sides) { pass(250); ms += 250; mirrors.update(); assert.ok(ms < 60000); } settle(); return ms; };
    settle(); const usual = wait(); assert.ok(usual >= 6000, `seen from afar it is renewed every ${usual} ms`);
    camera.position.set(0, 4, -84); camera.updateMatrixWorld(); wait(); pass(9000); mirrors.update(); const sides = mirrors.stats.faces; camera.position.set(0, 4, 84); camera.updateMatrixWorld(); mirrors.update(); assert.equal(mirrors.stats.faces, sides + 1, 'the viewer turns around to it'); settle();
    assert.ok(wait() >= 6000, 'and then as before'); looks[0] = 0.05; assert.ok(wait() >= 6000, 'a few flakes are no other weather'); looks[0] = 1; assert.ok(wait() <= 1250, 'snow lies now'); assert.ok(wait() >= 6000);
});

test('it waits while another capture draws, survives an error, and gives back what it has taken', () => {
    const { mirrors, renderer, ball, light, resources } = fixture();
    mirrors.update(true); assert.equal(mirrors.stats.faces, 0);
    renderer.onDraw = () => { throw new Error('lost'); };
    assert.throws(() => mirrors.update(), /lost/);
    assert.equal(ball.visible, true); assert.equal(light.shadow.autoUpdate, true); assert.equal(renderer.target, null);
    renderer.onDraw = null; mirrors.update(); assert.equal(mirrors.stats.faces, 1, 'the same side again');
    mirrors.dispose(); mirrors.dispose();
    assert.equal(ball.material.envMap, null);
    assert.ok(resources.every(({ disposals }) => disposals === 1), 'everything released, and once');
    mirrors.update(); assert.equal(mirrors.stats.faces, 1);
});

test('without a painter of the sky its light stands behind the things; a switched-off mirror costs nothing', () => {
    const { mirrors, renderer, scene, notes } = fixture({ paintSky: null });
    notes.length = 0;
    renderer.onDraw = () => { assert.equal(scene.background.name, 'sky'); assert.equal(renderer.autoClearColor, true); };
    mirrors.captureAll();
    // (and the crossfade is built here, behind the loading screen, not with the first refresh)
    assert.deepEqual(notes, ['side 0', 'side 1', 'side 2', 'side 3', 'side 4', 'side 5', 'filter', 'flow']);
    const off = fixture(); off.ball.visible = false;
    for (let i = 0; i < 10; i++) off.mirrors.update();
    assert.equal(off.mirrors.stats.faces, 0);
});
