import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, HOSTS} from './fixtures/real-shaders.mjs';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';
import {installRebuildResourceCache} from '../src/rebuild_resource_cache.js';
import {skyQualityPresets} from '../engine/quality_presets.js';
import {sharedGroundMist} from '../engine/ground_mist.js';
import {compileFirst} from '../src/first_shader.js';

// The sample scene builds sky and weather anew for another quality or world. Its rocks, walls and plants stay, and
// so must their shaders: nothing in their text may say which quality it was, or which world came before.
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => {}; globalThis.scheduler ??= {yield:async () => {}};
const picture = () => { const t = new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(90), 16, 16); return Object.assign(t, {wrapS:T.RepeatWrapping, wrapT:T.RepeatWrapping, minFilter:T.LinearMipmapLinearFilter, magFilter:T.LinearFilter, generateMipmaps:true, needsUpdate:true}); };
const quietly = async work => { const log = console.log; console.log = () => {}; try { return await work(); } finally { console.log = log; } };

test('another quality, or the Earth\'s land under another star: none of its shaders is compiled again', async () => {
    const gpu = pretendGPU(), texts = [], {device} = gpu, make = device.createShaderModule; device.createShaderModule = d => { texts.push(d.code); return make(d); };
    const renderer = await gpu.renderer(T), owner = installRebuildResourceCache(renderer), scene = new T.Scene(), camera = new T.PerspectiveCamera(62, 16 / 9, .18, 60000), sun = new T.DirectionalLight(), hemi = new T.HemisphereLight();
    camera.position.set(0, 2, 9); camera.updateMatrixWorld(true); scene.fogNode = sharedGroundMist(T).fogNode({density:T.uniform(1e-4)}); scene.add(sun, sun.target, hemi);
    // (one material for each picture, as their owner made them: the pictures stay)
    const map = picture(), own = [() => new T.MeshStandardNodeMaterial(), () => new T.MeshStandardNodeMaterial({map, normalMap:map}), () => new T.MeshPhysicalNodeMaterial({map})];
    const build = async (kind, quality) => {
        const q = skyQualityPresets()[quality], {rainCount, splashCount, transitionSeconds, ...weatherOpts} = q.weather, before = new Set(scene.children);
        const sky = await globalThis.makeSkySystem({scene, textures:{cirrus:picture(), stars:picture(), moon:picture()}, opts:{hours:11, skySamples:q.skySamples, cloudShadowResolution:q.cloudShadowResolution, cloudDisplayCapture:q.cloudDisplayCapture, ...HOSTS[kind]}}); sky.applyToLights({sun, hemi});
        const weather = await globalThis.makeWeatherSystem({scene, sky, opts:{...weatherOpts, rainCount:20, splashCount:2, strikeHeightAt:() => 0, dustDevils:true}}); sky.update(1, camera); weather.update(1, camera);
        for (const o of scene.children) if (!before.has(o) && !o.isLight) o.visible = false;        // (its own shaders are another matter)
        const put = (material, x) => { const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), material); mesh.position.x = x; mesh.frustumCulled = false; scene.add(mesh); weather.wrapMaterial(material, mesh); sky.wrapCloudShadows(mesh); return mesh; };
        // (the first shader of a world writes the functions that all others share, and counts its variables on from there: in the scene that is one of the sky's)
        const ahead = put(new T.MeshStandardNodeMaterial(), 0); renderer.render(scene, camera); scene.remove(ahead);
        const meshes = own.map((material, i) => put(material(), i * 2 - 2));
        texts.length = 0; renderer.render(scene, camera); const made = texts.filter(t => t.length > 5000).length;
        return {made, end() { for (const m of meshes) { scene.remove(m); m.material.dispose(); m.geometry.dispose(); } weather.dispose(); sky.dispose(); }};
    };
    await quietly(async () => {
        // (first something small in the light of the page, as src/main.js does: what camera and lights bring into a shader is older than every world then)
        await compileFirst(T, renderer, scene, camera);
        let world = await build('earth', 'balanced'); assert.ok(world.made >= 4, `${world.made} large texts at first`);
        for (const [kind, quality] of [['earth', 'high'], ['earth', 'performance'], ['shieldworld', 'balanced'], ['earth', 'balanced']]) {
            const letGo = owner.hold(); owner.clear(); world.end(); world = await build(kind, quality); letGo();
            assert.equal(world.made, 0, `${kind}, ${quality}: ${world.made} texts compiled again`); assert.ok(owner.stats.usedAgain >= 3);
        }
        // and what nobody uses any more goes
        const letGo = owner.hold(); owner.clear(); world.end(); letGo(); assert.equal(owner.stats.usedAgain, 0); assert.equal(renderer._pipelines.caches.size, 0); assert.equal(renderer._pipelines.programs.fragment.size, 0);
    });
});
