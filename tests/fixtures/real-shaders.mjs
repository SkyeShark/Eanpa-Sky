// The text of the engine's real shaders, generated in node without a graphics card.
//
//   const world = await makeWorld('earth');      // or 'ringworld', 'shieldworld'
//   const { vertex, fragment } = shaderOf(world, mesh);
import * as WebGPU from '../../vendor/three/three.webgpu.js';
import {readsBeforeWrites} from '../../qa/shader-assignments.mjs';

export const THREE = globalThis.THREE = {...WebGPU, ...WebGPU.TSL};
globalThis.EANPA_NO_MRT = true;
globalThis.GPUShaderStage ??= {VERTEX:1, FRAGMENT:2, COMPUTE:4};
globalThis.self ??= globalThis;
globalThis.innerWidth ??= 960; globalThis.innerHeight ??= 540;
const element = () => ({style:{}, addEventListener() {}, setAttribute() {}, getContext: () => null});
globalThis.document ??= {createElement:element, createElementNS:element};

const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };
await quietly(async () => { await import('../../engine/sky_system.js'); await import('../../engine/weather_system.js'); await import('../../engine/redgiant.js'); });

/** What the three hosts in src/ ask of the sky, as far as it changes a shader. */
export const HOSTS = {
    earth: {},
    ringworld: {ringCurve:5000, moonAngularDeg:16, noonAzimuth:Math.PI / 2, moonLightColor:[1, .92, .82]},
    shieldworld: {paletteTint:{zen:[.72, .32, .20], hor:[1, .42, .22], sun:[1, .62, .35]}, moonLightColor:[1, .62, .35]},
};
/** A picture whose content does not matter: mipmapped and filtered like the shipped ones. */
const picture = () => {
    const texture = new THREE.DataTexture(new Uint8Array(16 * 16 * 4).fill(90), 16, 16);
    Object.assign(texture, {wrapS:THREE.RepeatWrapping, wrapT:THREE.RepeatWrapping, minFilter:THREE.LinearMipmapLinearFilter,
        magFilter:THREE.LinearFilter, generateMipmaps:true, needsUpdate:true});
    return texture;
};

export const makeWorld = (kind = 'earth', opts = {}) => quietly(async () => {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 16 / 9, .18, 60000);
    camera.position.set(0, 2, 0); camera.updateMatrixWorld(true);
    const sun = new THREE.DirectionalLight(0xffffff, 3), hemi = new THREE.HemisphereLight(0xa6c8ef, 0x655447, 1);
    scene.add(sun, sun.target, hemi);
    const sky = await globalThis.makeSkySystem({scene, textures:{cirrus:picture(), stars:picture(), moon:picture()},
        opts:{hours:11, skySamples:160, ...HOSTS[kind], ...opts}});
    sky.applyToLights({sun, hemi});
    const weather = await globalThis.makeWeatherSystem({scene, sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:() => 0, dustDevils:true}});
    sky.update(1, camera); weather.update(1, camera);
    return {kind, scene, camera, sky, weather, sun, lights:[sun, hemi], dispose() { weather.dispose(); sky.dispose(); }};
});

export const quad = material => new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);

/** One renderer for a world, as a page has it: functions with a layout are written once and used in all its shaders. */
const renderers = new WeakMap(), rendererOf = scene => {
    if (!renderers.has(scene)) {
        const renderer = new THREE.WebGPURenderer(), {backend} = renderer;
        renderer.hasFeature = backend.hasFeature = () => true;
        backend.device = {limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728}};
        renderers.set(scene, renderer);
    }
    return renderers.get(scene);
};
/** The shader of a mesh as the renderer would build it. `target`: what it is drawn into, `lit`: with the world's lights. */
export function shaderOf({scene, camera, lights}, mesh, {target = null, lit = false, fogNode = null} = {}) {
    const renderer = rendererOf(scene), {backend} = renderer;
    renderer.setRenderTarget(target);
    const builder = backend.createNodeBuilder(mesh, renderer);
    Object.assign(builder, {scene, camera, material:mesh.material, clippingContext:null, fogNode, environmentNode:null,
        lightsNode:lit ? new THREE.LightsNode().setLights(lights) : null});
    builder.context.material = mesh.material;
    builder.build();
    const textures = builder.uniforms.fragment.filter(u => u.type?.startsWith?.('texture') || u.node?.value?.isTexture)
        .map(u => u.node?.value?.name || 'without a name');
    return {vertex:builder.vertexShader, fragment:builder.fragmentShader, textures, updates:builder.updateNodes};
}

/** Draws nothing: remembers what it was asked to draw. */
export const pretend = () => ({backend:{}, drawn:null, getRenderTarget:() => null, setRenderTarget() {}, render(scene) { this.drawn = scene.children[0]; }});

/** Everything the sky and the weather draw with a shader of their own, by name. */
export const parts = {
    background:w => shaderOf(w, w.sky.domes[0]),
    clouds:w => shaderOf(w, w.sky.domes[1]),
    'clear way':w => shaderOf(w, quad(w.sky.clearWay.createMaterial())),
    'shadow map':w => {
        const material = new THREE.MeshBasicNodeMaterial();
        material.fragmentNode = THREE.vec4(w.sky.tslCloudTransmittance(THREE.positionWorld), 0, 0, 1);
        return shaderOf(w, quad(material));
    },
    panorama:w => {
        const {material, snapshot} = w.sky.createCloudCaptureMaterial(THREE.uniform(new THREE.Vector3()), {width:4096, height:640});
        try { return shaderOf(w, quad(material), {target:new THREE.RenderTarget(16, 16, {count:2})}); } finally { snapshot.dispose(); }
    },
    'reflection bake':async w => { const renderer = pretend(); await quietly(() => w.sky.bakeEnv(renderer, {width:384, height:192})); return shaderOf(w, renderer.drawn); },
    'your material':w => {
        // wetness, puddles, snow, cloud shadow and mist on a host's own material
        const material = new THREE.MeshStandardNodeMaterial(), mesh = quad(material);
        w.scene.add(mesh); w.weather.wrapMaterial(material, mesh);
        return quietly(() => { w.sky.wrapCloudShadows(mesh); return shaderOf(w, mesh, {lit:true, fogNode:w.weather.mist.fogNode({density:THREE.uniform(1e-4)})}); });
    },
};
/**
 * Uniforms and textures that a shader reads and does not have. A function with a layout is written once for all materials of a
 * page, with the names of the first of them: whatever it reads by itself, and is not handed, is called otherwise in the next.
 */
export const strangers = shaders => Object.entries(shaders).flatMap(([name, {vertex, fragment}]) => [vertex, fragment].flatMap(code => {
    const members = new Map([...code.matchAll(/struct (\w+) \{([^}]*)\}/g)].map(([, type, body]) => [type, new Set([...body.matchAll(/(\w+) *:/g)].map(m => m[1]))]));
    const groups = new Map([...code.matchAll(/var<uniform> (\w+) *: *(\w+)/g)].map(([, group, type]) => [group, members.get(type) ?? new Set()])), known = new Set([...code.matchAll(/\bvar(?:<[^>]*>)? (nodeUniform\w+) *:/g)].map(m => m[1]));
    const missing = [...code.matchAll(/(\w+)\.(nodeUniform\d+)/g)].filter(([, group, member]) => !groups.get(group)?.has(member)).map(([text]) => text), alone = [...code.matchAll(/(?<![\w.])(nodeUniform\d+(?:_sampler)?)\b(?! *:)/g)].map(m => m[1]).filter(n => !known.has(n));
    return [...new Set([...missing, ...alone])].map(text => `${name}: ${text}`);
}));
/** a smoothstep of nothing but plain numbers: Chrome works it out, Firefox refuses the whole shader (work it out in the script). And one whose first edge is not the smaller one:
 *  some browsers refuse that as well (turn the edges round and take it from one) */
export const plainSteps = code => [...code.matchAll(/smoothstep\( *-?[\d.e-]+, *-?[\d.e-]+, *-?[\d.e-]+ *\)/g)].map(([text]) => text)
    .concat([...code.matchAll(/smoothstep\( *(-?[\d.]+(?:e-?\d+)?), *(-?[\d.]+(?:e-?\d+)?),/g)].filter(([, from, to]) => +from >= +to).map(([text]) => text));
/** every read of a value that was not written before, with its line, and every plain smoothstep */
export const faults = shaders => Object.entries(shaders).flatMap(([name, {vertex, fragment}]) =>
    [...[...readsBeforeWrites(vertex), ...readsBeforeWrites(fragment)].map(f => `${name}, ${f.name}: ${f.text}`), ...plainSteps(vertex + fragment).map(text => `${name}: ${text}`)]);
