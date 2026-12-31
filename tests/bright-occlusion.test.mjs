import test from 'node:test';
import assert from 'node:assert/strict';
import {T, Vec, Num} from './fixtures/shader-numbers.mjs';
import {THREE} from './fixtures/real-shaders.mjs';
import './fixtures/real-plants.mjs';          // (module names as the page has them)

const {amongBright, makeAmbientOcclusion} = await import('../src/ambient_occlusion.js');
const at = (ao, ...colour) => amongBright(T, new Num(ao), new Vec(colour)).v;

test('in the hollows of snow light goes to and fro, rock keeps its shade', () => {
    const snow = [0.90, 0.92, 0.95], rock = [0.35, 0.18, 0.11], sand = [0.45, 0.38, 0.29];
    for (const ao of [0.1, 0.3, 0.5, 0.7, 0.9]) { assert.ok(at(ao, ...snow) > ao, `${ao}`); assert.ok(at(ao, ...snow) <= 1.0001); for (const dark of [rock, sand]) assert.ok(Math.abs(at(ao, ...dark) - ao) < 1e-6); }
    assert.ok(at(0.5, ...snow) > 0.82 && at(0.5, ...snow) < 0.92, `${at(0.5, ...snow)}`); assert.ok(at(0.3, ...snow) > 0.55); assert.equal(at(1, 1.3, 1.3, 1.3) > 0.99, true, 'and nothing changes in the open');
    let last = 0; for (let ao = 0; ao <= 1; ao += 0.02) { const now = at(ao, ...snow); assert.ok(now >= last - 1e-6, 'less open is never brighter'); last = now; }
});

test('the shader of a material asks for its own colour, and that of a metal does not', () => {
    const renderer = new THREE.WebGPURenderer(), {backend} = renderer; renderer.hasFeature = backend.hasFeature = () => true; backend.device = {limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728}};
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), target = new THREE.RenderTarget(16, 16, {count:2, depthTexture:new THREE.DepthTexture(16, 16)}), ao = makeAmbientOcclusion(THREE, renderer, scene, camera, {target});
    const text = material => {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material), builder = backend.createNodeBuilder(mesh, renderer); Object.assign(builder, {scene, camera, material, clippingContext:null, fogNode:null, environmentNode:null, lightsNode:new THREE.LightsNode().setLights([new THREE.HemisphereLight()])});
        builder.context.material = material; builder.context.getAO = ao.getAO; builder.build(); return builder.fragmentShader;
    };
    const white = text(new THREE.MeshStandardNodeMaterial()), metal = text(new THREE.MeshStandardNodeMaterial({metalness:1}));
    assert.match(white, /4\.7951/); assert.doesNotMatch(metal, /4\.7951/); const colour = white.indexOf('DiffuseColor = '), asked = white.indexOf('4.7951'); assert.ok(colour > 0 && colour < asked, 'its colour is there before it is asked for');
    // a glTF file says metal 1 and leaves the rest to a picture: such a wall is asked pixel by pixel, for it need not be metal at all
    const picture = new THREE.DataTexture(new Uint8Array(4), 1, 1), pictured = text(new THREE.MeshStandardNodeMaterial({metalness:1, metalnessMap:picture, roughnessMap:picture})), noded = text(Object.assign(new THREE.MeshStandardNodeMaterial({metalness:1}), {metalnessNode:THREE.texture(picture).b}));
    for (const one of [pictured, noded]) { assert.match(one, /4\.7951/); assert.match(one, /DiffuseColor\.xyz \* vec3<f32>\( \( 1\.0 - /, 'as far as it is no metal'); } ao.dispose();
});
