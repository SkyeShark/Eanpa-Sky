// The text of the engine's real shaders, generated in node without a graphics card.
//
//   const world = await makeWorld('earth');      // or 'ringworld', 'shieldworld'
//   const { vertex, fragment } = shaderOf(world, mesh);
import * as WebGPU from '../../vendor/three/three.webgpu.js';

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
const HOSTS = {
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
        opts:{hours:11, skySamples:160, densityCache:{size:32}, ...HOSTS[kind], ...opts}});
    sky.applyToLights({sun, hemi});
    const weather = await globalThis.makeWeatherSystem({scene, sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:() => 0, dustDevils:true}});
    sky.update(1, camera); weather.update(1, camera);
    return {kind, scene, camera, sky, weather, sun, lights:[sun, hemi], dispose() { weather.dispose(); sky.dispose(); }};
});

export const quad = material => new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);

/** The shader of a mesh as the renderer would build it. `target`: what it is drawn into, `lit`: with the world's lights. */
export function shaderOf({scene, camera, lights}, mesh, {target = null, lit = false, fogNode = null} = {}) {
    const renderer = new THREE.WebGPURenderer(), {backend} = renderer;
    renderer.hasFeature = backend.hasFeature = () => true;
    backend.device = {limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728}};
    renderer.setRenderTarget(target);
    const builder = backend.createNodeBuilder(mesh, renderer);
    Object.assign(builder, {scene, camera, material:mesh.material, clippingContext:null, fogNode, environmentNode:null,
        lightsNode:lit ? new THREE.LightsNode().setLights(lights) : null});
    builder.context.material = mesh.material;
    builder.build();
    const textures = builder.uniforms.fragment.filter(u => u.type?.startsWith?.('texture') || u.node?.value?.isTexture)
        .map(u => u.node?.value?.name || 'without a name');
    return {vertex:builder.vertexShader, fragment:builder.fragmentShader, textures};
}
