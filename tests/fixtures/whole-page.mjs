// A page with everything on it (sky, weather, cloud shadows, contact shadows, reflections) in node: the real renderer over a device
// that draws nothing. Every pipeline is kept with its shader and its bindings, so a test can ask what a material needs.
//
//   const page = await wholePage('earth');
//   page.pictures('stone');      // the textures that the largest fragment shader of this material reads: [{ name, size }]
import {register} from 'node:module';
import {readFileSync} from 'node:fs';
import {pretendGPU} from './pretend-gpu.mjs';

const root = new URL('../../', import.meta.url), vendor = new URL('vendor/three/', root).href;
register('data:text/javascript,' + encodeURIComponent(`
    const names = {'three':'three.webgpu.js', 'three/webgpu':'three.webgpu.js', 'three/tsl':'three.tsl.js'};
    export const resolve = (name, context, next) => next(names[name] ? '${vendor}' + names[name] : name.startsWith('three/addons/') ? '${vendor}addons/' + name.slice(13) : name, context);`));

// What a browser would bring along. A picture is a small grey one, and there at once.
const image = () => { const on = {}; return {style:{}, width:16, height:16, addEventListener(k, f) { (on[k] ??= []).push(f); }, removeEventListener() {}, getContext:() => null,
    set src(url) { setTimeout(() => { for (const f of on.load ?? []) f.call(this, {}); }, 0); }}; };
globalThis.self ??= globalThis; globalThis.location ??= {search:''}; globalThis.document ??= {createElement:image, createElementNS:image};
globalThis.requestAnimationFrame ??= f => setTimeout(f, 0).unref();      // (its loop does not keep a test from ending)
globalThis.cancelAnimationFrame ??= () => {};
globalThis.createImageBitmap ??= async () => ({width:64, height:32, close() {}});
globalThis.OffscreenCanvas ??= class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return {drawImage() {}, getImageData:(x, y, w, h) => ({width:w, height:h, data:new Uint8ClampedArray(w * h * 4).fill(120)})}; } };
const fetched = globalThis.fetch;
globalThis.fetch = async (url, options) => {
    const at = new URL(String(url).replace(/^\//, ''), root); if (at.protocol !== 'file:') return fetched(url, options);
    try { const b = readFileSync(at); return {ok:true, status:200, json:async () => JSON.parse(b), text:async () => String(b), blob:async () => new Blob([b]), arrayBuffer:async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)}; } catch { return {ok:false, status:404}; }
};

export async function wholePage(kind = 'earth', {weather:name = 'rain', quality:level = 'balanced', options = {}} = {}) {
    const T = globalThis.THREE = {...await import('three'), ...await import('three/tsl')}; globalThis.EANPA_NO_MRT = true;
    const from = path => import(new URL(path, root).href), [{skyQualityPresets}, {makeNativeReflectionPipeline}, {fxaa}, factory] = await Promise.all([from('engine/quality_presets.js'), from('src/native_reflection_pipeline.js'), import('three/addons/tsl/display/FXAANode.js'),
        {earth:() => from('src/weathersky.js').then(m => m.makeWeatherSky), ringworld:() => from('src/ringsky.js').then(m => m.makeRingworld), shieldworld:() => from('src/shieldworld.js').then(m => m.makeShieldworld)}[kind]()]);
    globalThis.loadImageTexture = async () => Object.assign(new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(120), 16, 16), {wrapS:T.RepeatWrapping, wrapT:T.RepeatWrapping, needsUpdate:true});
    const log = console.log, said = [], loud = {error:console.error, warn:console.warn}; console.log = () => {}; for (const k of ['error', 'warn']) console[k] = (...a) => said.push(`${k}: ${a.map(String).join(' ')}`);
    try {
        const gpu = pretendGPU(), pipelines = [], held = new Map(), {device} = gpu, group = device.createBindGroup;
        for (const make of ['createRenderPipeline', 'createRenderPipelineAsync']) { const own = device[make]; device[make] = d => { pipelines.push({label:d.label, layouts:d.layout?.bindGroupLayouts ?? []}); return own(d); }; }
        device.createBindGroup = d => { const g = group(d); held.set(d.layout, g.entries); return g; };
        const renderer = await gpu.renderer(T), quality = skyQualityPresets()[level]; renderer.setSize(320, 180); renderer.shadowMap.enabled = true;
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(62, 16 / 9, 0.18, 60000); camera.position.set(0, 2.2, 13); camera.lookAt(0, 1, -8); scene.add(camera);
        const sun = new T.DirectionalLight(0xffffff, 3), hemi = new T.HemisphereLight(0xa6c8ef, 0x655447, 1), lamp = new T.SpotLight(0xeaf6ff, 330, 80, 0.5, 0.65, 2); lamp.position.set(0, 2, 5); lamp.target.position.set(0, 0, -2);
        sun.castShadow = true; sun.shadow.mapSize.set(256, 256); scene.add(sun, sun.target, hemi, lamp, lamp.target);
        const add = (material, geometry, ...at) => { const m = new T.Mesh(geometry, material); m.position.set(...at); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
        add(new T.MeshStandardNodeMaterial({name:'stone', color:0x807466}), new T.BoxGeometry(180, 0.4, 180), 0, -0.2, 0);
        const ball = add(new T.MeshStandardNodeMaterial({name:'chrome', metalness:1, roughness:0.06}), new T.SphereGeometry(1.3, 24, 12), 0, 1.4, -3); Object.assign(ball.userData, {noWet:true, ssrConvexGroup:'ball'});
        const active = await factory({THREE:T, scene, camera, renderer, sun, hemi, loadEngine:file => from('engine/' + file), quality, hours:11, cloudPreset:'cumulus', weatherState:'none', weatherOptions:{strikeHeightAt:null, ...options}});
        await active.preloadWeather?.(); const {sky} = active, weather = globalThis.__eanpaWeatherByScene.get(scene);
        weather.wrapScene({budget:Infinity}); weather.setWeather(name, 1); active.update(0); sky.wrapCloudShadows(scene);
        const around = Object.assign(new T.DataTexture(new Uint16Array(64 * 32 * 4).fill(15000), 64, 32, T.RGBAFormat, T.HalfFloatType), {mapping:T.EquirectangularReflectionMapping, needsUpdate:true});
        const pipeline = makeNativeReflectionPipeline(T, renderer, scene, camera, sky, quality, fxaa); pipeline.setEnvironment(around);
        for (let i = 0; i < 3; i++) { active.update(0.1 + i / 60, 1 / 60); scene.updateMatrixWorld(true); await weather.prepareFrame(renderer, camera); await sky.prepareCloudShadows(renderer, camera); await pipeline.render(); }
        const pictures = material => pipelines.filter(p => p.label.includes(`_${material}_`)).map(p => p.layouts.flatMap(l => [...l.entries].filter(e => e.texture && e.visibility & 2).map(e => { const t = [...held.get(l) ?? []].find(h => h.binding === e.binding)?.resource?.texture; return {name:t?.label || 'no name', size:t ? `${t.width}x${t.height}` : ''}; }))).sort((a, b) => b.length - a.length)[0] ?? [];
        return {T, gpu, scene, camera, renderer, active, sky, weather, pipeline, pipelines, pictures, said};
    } finally { console.log = log; Object.assign(console, loud); }
}
