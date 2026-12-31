// The weather look page: the engine's own sky over open ground with things of a
// known size (a road, 9 m poles every 60 m, a barn), for judging a weather by
// eye beside photographs and for timing its passes. No demo assets are loaded.
//
//   look.apply({weather, clouds, tod, yaw, pitch, fov, t, x, y, z, after, dry, snowCover, snowDepth, steps})
//     yaw: degrees from the sun's side of the horizon (0 = into the sun)
//     snowDepth: metres of snow with thickness; steps: true for a path of prints and a pair of tracks
//   look.step(dt, n)      advance n frames of dt seconds
//   look.profile(n)       GPU milliseconds of each pass over n frames
import * as GPU from 'three';
import * as TSL from 'three/tsl';
import { skyQualityPresets } from '../engine/quality_presets.js';
import { makeSpatialCloudPass } from '../src/cloudspatial.js';
import { makeReflectionEnvironment } from '../src/reflection_environment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeSkyGeometryLayer } from '../src/sky_geometry_layer.js';
import { readsBeforeWrites } from './shader-assignments.mjs';
import { makeTrees, makeYard } from './yard.mjs';
// (An older version of the engine, laid over this one to compare them, does not have these.)
const { sharedGroundMist } = await import('../engine/ground_mist.js').catch(() => ({}));
const { ditherToScreen = (T, picture) => picture } = await import('../src/screen_dither.js').catch(() => ({}));
const { makeMirrorProbes } = await import('../src/mirror_probes.js').catch(() => ({})), { makeSceneCapture } = await import('../src/scene_capture.js').catch(() => ({}));

const T = globalThis.THREE = { ...GPU, ...TSL };
globalThis.GLTFLoader = GLTFLoader;       // the ring's parts are models
globalThis.EANPA_NO_MRT = true;
const status = document.getElementById('status');
const errors = [];
const fail = (e) => { errors.push(String(e?.stack ?? e)); status.textContent = errors.join('\n'); };
addEventListener('error', (e) => fail(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => fail(e.reason));
const consoleError = console.error;
console.error = (...args) => { fail(args.join(' ')); consoleError(...args); };

const search = new URLSearchParams(location.search);
const kind = search.get('sky') ?? 'earth', tier = search.get('quality') ?? 'balanced';
const lean = search.has('lean');      // for software rendering: no shadows, no light bake, coarse ground
const lightless = lean && !search.has('ground');      // &lean=1&ground=1: coarse, but with cloud shadows and light from the sky
const quality = skyQualityPresets()[tier];
if (lean) quality.cloudDiv = 1;
if (lean && quality.cloudDisplayCapture) Object.assign(quality.cloudDisplayCapture, { width: 1024, height: 160, bands: 10 });
if (!quality) throw new Error('Unknown quality tier');
if (search.has('bake')) quality.reflectionBake = { width: Number(search.get('bake')), height: Number(search.get('bake')) / 2 };      // (&bake=1024: a sharper sky in water and metal)
if (search.has('steps')) quality.skySamples = Number(search.get('steps'));      // (&steps=480: more looks along a view ray than the preset takes, to see what it misses)

// (A browser gives a page 16 pictures a shader unless it asks for more. Rich bark with rain, snow, mist and shadow on it needs 17.)
const most = (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }))?.limits.maxSampledTexturesPerShaderStage ?? 16;
const renderer = new T.WebGPURenderer({ antialias: !lean, powerPreference: 'high-performance', trackTimestamp: true, requiredLimits: { maxSampledTexturesPerShaderStage: Math.min(Number(search.get('pictures') ?? 32), most) } });          // (&pictures=16: as a page that does not ask)
await renderer.init();
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = !lean;
document.body.prepend(renderer.domElement);
renderer.backend.device.addEventListener('uncapturederror', (e) => fail(e.error?.message ?? e.error));

const scene = new T.Scene();
const camera = new T.PerspectiveCamera(62, innerWidth / innerHeight, 0.18, 60000);
globalThis._c = camera;
const sun = new T.DirectionalLight(0xffffff, 3), hemi = new T.HemisphereLight(0xa6c8ef, 0x655447, 1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow, { bias: -0.0003, normalBias: 0.06 });       // (as in the demo)
Object.assign(sun.shadow.camera, { left: -140, right: 140, top: 140, bottom: -140, near: 1, far: 400 });
scene.add(sun, sun.target, hemi);

// ---- ground: a polar grid, fine near the camera, hills from 2 km, ranges far out
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const value = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};
const fbm = (x, y, octaves) => {
    let sum = 0, amp = 0.5;
    for (let i = 0; i < octaves; i++) { sum += amp * value(x, y); x = x * 2.03 + 17.1; y = y * 2.01 - 9.7; amp *= 0.5; }
    return sum;
};
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const groundHeight = (x, z) => {
    const r = Math.hypot(x, z);
    const roll = (fbm(x * 0.004, z * 0.004, 4) - 0.47) * 14 * smooth(60, 700, r);
    const ridge = 1 - Math.abs(fbm(x * 0.00016 + 3.1, z * 0.00016 - 5.7, 5) * 2 - 0.96);
    return roll + Math.pow(Math.max(0, ridge), 5) * 900 * smooth(5000, 19000, r);
};
{
    const rings = lean ? 110 : 260, spokes = lean ? 150 : 420, r0 = 1.2, r1 = 42000;
    const positions = new Float32Array(rings * (spokes + 1) * 3), indices = [];
    for (let i = 0; i < rings; i++) {
        const r = i === 0 ? 0 : r0 * Math.pow(r1 / r0, (i - 1) / (rings - 2));
        for (let j = 0; j <= spokes; j++) {
            const a = j / spokes * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
            positions.set([x, groundHeight(x, z), z], (i * (spokes + 1) + j) * 3);
            if (i && j) {
                const p = (i - 1) * (spokes + 1) + j - 1, q = i * (spokes + 1) + j - 1;
                indices.push(p, p + 1, q, p + 1, q + 1, q);
            }
        }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = new T.MeshStandardNodeMaterial({ roughness: 0.95 });
    const p = T.positionWorld.xz;
    const n1 = T.mx_noise_float(T.vec3(p.mul(0.011), 1.3)), n2 = T.mx_noise_float(T.vec3(p.mul(0.09), 4.1));
    const n3 = T.mx_noise_float(T.vec3(p.mul(1.7), 9.2));
    const near = T.smoothstep(40, 220, T.length(T.positionWorld.sub(T.cameraPosition))).oneMinus();
    const grass = T.mix(T.color(0x6f6b3c), T.color(0x97875a), n1.mul(0.6).add(n2.mul(0.35)).add(0.5).clamp(0, 1));
    const soil = T.color(0x6b5a46);
    const road = T.smoothstep(2.6, 3.3, p.x.sub(9).abs()).oneMinus();
    material.colorNode = T.mix(grass, soil, road).mul(n3.mul(0.34).mul(near).add(1));
    // Water stands in the ruts of the road first, and in few places of the meadow.
    const ruts = T.smoothstep(0.12, 0.55, p.x.sub(9).abs().sub(0.85).abs()).oneMinus();
    material.userData.puddleMaskNode = T.mx_noise_float(T.vec3(p.mul(T.vec2(0.62, 0.21)), 3.3)).mul(0.42).add(0.40)
        .add(road.mul(0.10)).add(road.mul(ruts).mul(0.15)).clamp(0, 1);
    const ground = new T.Mesh(geometry, material);
    ground.receiveShadow = true;
    ground.name = 'ground';
    scene.add(ground);
}
{
    const wood = new T.MeshStandardNodeMaterial({ color: 0x5b4a3a, roughness: 0.9 });
    const count = 68, poles = new T.InstancedMesh(new T.CylinderGeometry(0.13, 0.17, 9, 10), wood, count);
    const arms = new T.InstancedMesh(new T.BoxGeometry(2.4, 0.14, 0.14), wood, count);
    const m = new T.Matrix4();
    for (let i = 0; i < count; i++) {
        const z = (i - count / 2) * 60 + 22, y = groundHeight(15, z);
        poles.setMatrixAt(i, m.makeTranslation(15, y + 4.4, z));
        arms.setMatrixAt(i, m.makeTranslation(15, y + 8.2, z));
    }
    for (const mesh of [poles, arms]) { mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; scene.add(mesh); }
    // barn: 12 x 9 m, 7.5 m to the ridge
    const red = new T.MeshStandardNodeMaterial({ color: 0x7a3227, roughness: 0.85 });
    const tin = new T.MeshStandardNodeMaterial({ color: 0x8b8f92, roughness: 0.45, metalness: 0.6 });
    for (const [bx, bz, turn] of [[-46, -96, 0.35], [70, 120, 1.2]]) {
        const barn = new T.Group();
        const body = new T.Mesh(new T.BoxGeometry(12, 4.6, 9), red);
        body.position.y = 2.3;
        barn.add(body);
        for (const side of [-1, 1]) {
            const roof = new T.Mesh(new T.BoxGeometry(12.8, 0.14, 5.7), tin);
            roof.position.set(0, 6.05, side * 2.35);
            roof.rotation.x = side * 0.55;
            barn.add(roof);
            const gable = new T.Mesh(new T.CylinderGeometry(0.01, 4.5, 2.9, 4, 1), red);
            gable.scale.set(0.02, 1, 1);
            gable.rotation.y = 0;
            gable.position.set(side * 5.98, 6.05, 0);
            barn.add(gable);
        }
        barn.traverse((o) => { o.castShadow = o.receiveShadow = true; });
        barn.position.set(bx, groundHeight(bx, bz), bz);
        barn.rotation.y = turn;
        scene.add(barn);
    }
}
// With &things=1: what a wet or snowy surface is judged by. A strip of asphalt with a
// concrete kerb, a shed close by, balls of polished and brushed metal, still water.
if (search.has('things')) {
    const p = T.positionWorld, grain = T.mx_noise_float(T.vec3(p.xz.mul(38), 2.2)), blotch = T.mx_noise_float(T.vec3(p.xz.mul(0.55), 7.7));
    const near = T.smoothstep(6, 30, T.length(p.sub(T.cameraPosition))).oneMinus();
    const asphalt = new T.MeshStandardNodeMaterial({ roughness: 0.92 });
    asphalt.colorNode = T.color(0x585550).mul(grain.mul(0.40).mul(near).add(blotch.mul(0.12)).add(1));
    const concrete = new T.MeshStandardNodeMaterial({ roughness: 0.88 });
    concrete.colorNode = T.color(0xa6a297).mul(blotch.mul(0.10).add(1));
    const tin = new T.MeshStandardNodeMaterial({ color: 0x8b8f92, roughness: 0.45, metalness: 0.6 }), planks = new T.MeshStandardNodeMaterial({ color: 0x6d5a47, roughness: 0.88 });
    const chrome = new T.MeshStandardNodeMaterial({ color: 0xd8dadd, roughness: 0.04, metalness: 1 }), steel = new T.MeshStandardNodeMaterial({ color: 0xb4b7bb, roughness: 0.34, metalness: 1 });
    const water = new T.MeshStandardNodeMaterial({ color: 0x10171a, roughness: 0.03 });
    const add = (geometry, material, x, y, z, turn = 0, tilt = 0) => {
        const mesh = new T.Mesh(geometry, material); mesh.position.set(x, groundHeight(x, z) + y, z); mesh.rotation.set(tilt, turn, 0, 'YXZ');
        mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); return mesh;
    };
    add(new T.BoxGeometry(7, 0.2, 90), asphalt, -10, -0.02, 0).name = 'asphalt';
    for (const side of [-1, 1]) add(new T.BoxGeometry(0.4, 0.3, 90), concrete, -10 + side * 3.7, 0.03, 0);
    add(new T.BoxGeometry(5, 0.24, 5), concrete, -3, -0.02, -9).name = 'slab';
    Object.assign(add(new T.SphereGeometry(0.6, 64, 48), chrome, -4, 0.75, -8.4).userData, { noWet: true, ssrConvexGroup: 'chrome' });
    Object.assign(add(new T.SphereGeometry(0.6, 64, 48), steel, -2.2, 0.75, -9.4).userData, { ssrConvexGroup: 'steel' });
    add(new T.CylinderGeometry(2.4, 2.4, 0.16, 48), water, 3.4, 0, -10).userData.noWet = true;
    add(new T.BoxGeometry(4, 2.6, 3), planks, -18, 1.3, -13, 0.5);
    add(new T.BoxGeometry(3.9, 1, 1), planks, -18, 2.6, -13, 0.5, Math.PI / 4);
    for (const side of [-1, 1]) {
        const roof = add(new T.BoxGeometry(4.6, 0.10, 2.1), tin, -18, 3.42, -13, 0.5, side * 0.5);
        roof.translateZ(side * 1.02);
    }
}
// With &yard=1 a yard to the left ahead: shed, car, wall, steps, fence, stones. With &yard=/trees also three
// trees beside it, from SeedThree in a folder that the runner mounts there (a view's "mount"); &bare=1: no
// leaves; &wood=1 to 3: so many rows of a wood behind them, eleven trees each, which take minutes to load;
// &tree=joshuaTree: that species in place of the oak, nearer.
const trees = [], rails = new T.Group();
if (search.has('yard')) {
    const yard = makeYard(T, { heightAt: groundHeight, lean, at: [-14, -13] }).group;
    for (const part of [...yard.children]) if (/fence|bench|plank/.test(part.name)) rails.add(part);
    yard.add(rails); scene.add(yard);
    if (search.get('yard').startsWith('/')) {
        const bare = search.has('bare') ? { leavesPerBranch: 0 } : {}, list = [
            search.has('tree') ? { species: search.get('tree'), x: -3, z: -9, height: Number(search.get('tall') ?? 5.5) } : { species: 'whiteOak', x: 1.5, z: -19, height: 10, controls: bare }, { species: 'paperBirch', x: -27.5, z: -15, height: 9, controls: bare }, { species: 'douglasFir', x: -30, z: -27, height: 14 }];
        for (let row = 0; row < Math.min(3, Number(search.get('wood') ?? 0)); row++) for (let i = 0; i < 11; i++) {
            const pick = hash(i * 3.1 + 5, row * 7.7), a = hash(i + 0.5, row + 11), b = hash(i + 9.5, row + 3), level = row ? 'LOD2' : 'LOD1';
            list.push({ x: -66 + i * 9.4 + a * 5, z: -36 - row * 10 - b * 6, turn: a * 6.28, level, ...(pick < 0.55 ? { species: 'douglasFir', height: b < 0.5 ? 15 : 19 }
                : pick < 0.8 ? { species: 'paperBirch', height: 12, controls: bare } : { species: 'redMaple', height: 12, controls: bare }) });
        }
        trees.push(...await makeTrees(T, { base: search.get('yard'), heightAt: groundHeight, list }));
        for (const tree of trees) scene.add(tree);
    }
}
// Radial haze like the demo's, but with an open country's visibility.
scene.fog = new T.FogExp2(0xb2a18d, 0.000045);
const fogColor = T.uniform(scene.fog.color);
if (sharedGroundMist) scene.fogNode = sharedGroundMist(T).fogNode({ color: fogColor, density: T.uniform(scene.fog.density) });

const textures = new Map();
globalThis.loadImageTexture = async (url, { srgb = false, mipmaps = false } = {}) => {
    const key = url + srgb + mipmaps;
    if (textures.has(key)) return textures.get(key);
    const promise = (async () => {
        const bitmap = await createImageBitmap(await (await fetch(url)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        bitmap.close();
        const bytes = new Uint8Array(data.length), row = width * 4;
        for (let y = 0; y < height; y++) bytes.set(data.subarray((height - 1 - y) * row, (height - y) * row), y * row);
        const texture = new T.DataTexture(bytes, width, height);
        texture.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
        texture.generateMipmaps = mipmaps;
        texture.minFilter = mipmaps ? T.LinearMipmapLinearFilter : T.LinearFilter;
        texture.magFilter = T.LinearFilter;
        texture.needsUpdate = true;
        return texture;
    })();
    textures.set(key, promise);
    return promise;
};

const loadEngine = (name) => import('/engine/' + name);
const factory = kind === 'earth' ? (await import('../src/weathersky.js')).makeWeatherSky
    : kind === 'ringworld' ? (await import('../src/ringsky.js')).makeRingworld
        : (await import('../src/shieldworld.js')).makeShieldworld;
globalThis._terrain = { heightAt: groundHeight };
const active = await factory({
    THREE: T, scene, camera, renderer, sun, hemi, loadEngine, quality,
    hours: 11, cloudPreset: 'cumulus', weatherState: 'none',
    weatherOptions: { strikeTargets: () => [], strikeHeightAt: groundHeight, dustDevils: true },
});
await active.preloadWeather();
const sky = active.sky, weather = globalThis.__eanpaWeatherByScene.get(scene);
weather.wrapScene({ budget: Infinity });
sky.wrapCloudShadows(scene);
// (&div=3: clouds drawn in a third of the size)
const spatial = makeSpatialCloudPass(T, renderer, camera, { div: Number(search.get('div') ?? quality.cloudDiv) });
spatial.attach(scene, sky);

// Skylight on the ground comes from the sky itself, as in the demo.
const environment = makeReflectionEnvironment(T, renderer);
const lit = new Set();
scene.traverse((o) => { for (const m of [o.material].flat()) if (m?.isMeshStandardNodeMaterial && !m.transparent) lit.add(m); });
// (The two balls mirror the land and the things around them, as in the demo.)
const bodies = new T.RenderTarget(256, 256, { type: T.HalfFloatType }); bodies.texture.name = 'output';
const mirrors = makeMirrorProbes && search.has('things') && !lightless ? makeMirrorProbes(T, renderer, scene, camera, makeSceneCapture(T, renderer, scene),
    { paintSky: sky.bakeView ? (target, view) => {
        const far = layers[0]?.renderThrough ? layers[0] : null;       // (a ring, a broken moon)
        far?.renderThrough(view, bodies);
        return sky.bakeView(renderer, target, view, far ? { behindClouds: bodies.texture, ...far.mixing } : {});
    } : null }) : null;
const bakeLight = async () => {
    if (lightless) return;
    const map = environment.update(await sky.bakeEnv(renderer, { ...quality.reflectionBake, assign: false }));
    for (const m of lit) if (!mirrors?.owns(m) && m.envMap !== map) { m.envMap = map; m.needsUpdate = true; }
    if (!mirrors) return;
    mirrors.setEnvironment(map);
    mirrors.captureAll();
};

// Tone mapping, then half a step of noise: smooth fog and night skies would show
// the 256 steps of a screen as rings.
const pipeline = new T.RenderPipeline(renderer);
pipeline.outputColorTransform = false;
const scenePass = T.pass(scene, camera, { samples: lean ? 0 : 4 });
// A ring's band, a broken moon: solid things far out have a layer and depths of their own, behind shield and clouds, as in the demo.
const layers = (sky.depthLayers ?? []).map((options) => makeSkyGeometryLayer(T, renderer, scene, camera, options));
if (layers.length) scenePass.setMRT(T.mrt({ output: T.output, normal: T.vec4(0), metalrough: T.vec4(0), emissive: T.vec4(0) }));
pipeline.outputNode = ditherToScreen(T, T.renderOutput(scenePass));

let time = 0;
const frame = async (t) => {
    // Shared uniforms are uploaded once per display refresh. Two frames within one
    // refresh would draw the second with the first one's numbers.
    await new Promise(requestAnimationFrame);
    time = t;
    active.update(t, 1 / 60);
    renderer.toneMappingExposure = globalThis.look?.exposure ?? sky.exposure ?? 1;
    fogColor.value = scene.fog.color;
    sun.target.position.set(camera.position.x, 0, camera.position.z);
    sun.position.add(sun.target.position);
    scene.updateMatrixWorld(true);
    await active.prepareFrame?.(renderer, camera);
    await weather.prepareFrame(renderer, camera);
    if (!lightless) await sky.prepareCloudShadows(renderer, camera);
    await spatial.render();
    for (const layer of layers) await layer.render();
    pipeline.render();
    for (const layer of layers) layer.restoreVisibility();
};

const timePasses = async (frames, dt) => {
    // The labels are target names; every render and compute pass is timed.
    const device = renderer.backend.device;
    if (!device.features.has('timestamp-query')) throw new Error('GPU timestamps unavailable');
    const queries = device.createQuerySet({ type: 'timestamp', count: 512 });
    const resolve = device.createBuffer({ size: 4096, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size: 4096, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const proto = GPUCommandEncoder.prototype, render = proto.beginRenderPass, compute = proto.beginComputePass;
    let index = 0, labels = [];
    const timed = (input, type) => {
        const target = renderer.getRenderTarget();
        labels.push(type + ':' + (target?.name || target?.texture?.name || (target ? `${target.width}x${target.height}` : 'screen')));
        return { ...input, timestampWrites: { querySet: queries, beginningOfPassWriteIndex: index++, endOfPassWriteIndex: index++ } };
    };
    const totals = [], byPass = new Map();
    proto.beginRenderPass = function (d) { return render.call(this, timed(d, 'render')); };
    proto.beginComputePass = function (d = {}) { return compute.call(this, timed(d, 'compute')); };
    try {
        for (let i = 0; i < frames; i++) {
            index = 0; labels = [];
            await frame(time + dt);
            const count = index, names = labels;
            const encoder = device.createCommandEncoder();
            encoder.resolveQuerySet(queries, 0, count, resolve, 0);
            encoder.copyBufferToBuffer(resolve, 0, read, 0, count * 8);
            device.queue.submit([encoder.finish()]);
            await read.mapAsync(GPUMapMode.READ, 0, count * 8);
            const ticks = new BigUint64Array(read.getMappedRange(0, count * 8).slice(0));
            read.unmap();
            let total = 0;
            names.forEach((name, k) => {
                const ms = Number(ticks[k * 2 + 1] - ticks[k * 2]) / 1e6;
                if (!(ms >= 0 && ms < 1000)) return;
                total += ms;
                if (!byPass.has(name)) byPass.set(name, []);
                byPass.get(name).push(ms);
            });
            totals.push(total);
        }
    } finally {
        proto.beginRenderPass = render; proto.beginComputePass = compute;
        read.destroy(); resolve.destroy(); queries.destroy();
    }
    const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const passes = Object.fromEntries([...byPass].map(([name, list]) => [name, {
        median: +median(list).toFixed(3), perFrame: +(list.reduce((a, b) => a + b, 0) / frames).toFixed(3), count: list.length,
    }]).sort((a, b) => b[1].perFrame - a[1].perFrame));
    return { frames, medianMs: +median(totals).toFixed(3), maxMs: +Math.max(...totals).toFixed(3), passes };
};

/** Pictures of the canvas, and how far two of them differ (steps of 0..255, the largest of the three colours). */
function pictures() {
    const canvas = new OffscreenCanvas(renderer.domElement.width, renderer.domElement.height), ctx = canvas.getContext('2d', { willReadFrequently: true });
    return {
        async grab(step) {
            await frame(time + step);
            const bitmap = await createImageBitmap(renderer.domElement);
            ctx.drawImage(bitmap, 0, 0); bitmap.close();
            return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        },
        compare(a, b) {
            const steps = new Uint32Array(256); let sum = 0, more = 0;
            for (let i = 0; i < a.length; i += 4) { more += a[i + 1] - b[i + 1]; const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); steps[d]++; sum += d; }
            const n = a.length / 4, plain = steps.subarray(9).reduce((q, v) => q + v, 0); let seen = 0, most = 0, high = null;
            for (let d = 0; d < 256; d++) { seen += steps[d]; if (steps[d]) most = d; if (high === null && seen >= n * 0.999) high = d; }
            // brighter: by how much the first picture is brighter on the whole; plain: per cent of the pixels that differ by more than 8 steps
            return { mean: Math.round(sum / n * 1000) / 1000, most, thousandth: high, different: n - steps[0], brighter: Math.round(more / n * 1000) / 1000, plain: Math.round(plain / n * 1e5) / 1000 };
        },
    };
}

// The wetness of the ground is a history of the rain. A picture shows it as it is after
// a long fall of the weather, or, with `dry`, so many seconds after the rain `after`.
const soak = async ({ after = null, dry = 0 } = {}) => {
    const u = weather.uniforms, field = weather.accumulation, now = time, past = after ? weather.WEATHER[after] : null;
    const kept = [u.rainK, u.wetTarget, u.cellLo, u.cellHi].map((node) => [node, node.value]);
    if (past) { u.rainK.value = past.rain; u.wetTarget.value = past.wet; u.cellLo.value = past.cellLo ?? 0.9; u.cellHi.value = past.cellHi ?? 1.45; }
    field.reset();
    await field.prepare(renderer, camera, now - dry - 1200, { force: true });
    await field.prepare(renderer, camera, now - dry, { force: true });
    for (const [node, value] of kept) node.value = value;
    if (!past) return;
    // from here on it dries
    for (const t of [now - dry + 0.01, now]) await field.prepare(renderer, camera, t, { force: true });
    const less = (tau) => Math.exp(-dry / tau);
    u.wetness.value = u.wetTarget.value + (past.wet - u.wetTarget.value) * less(70);
    u.surfaceWater.value = Math.pow(u.wetTarget.value, 1.8) + (Math.pow(past.wet, 1.8) - Math.pow(u.wetTarget.value, 1.8)) * less(150);
};

const look = globalThis.look = {
    T, renderer, scene, camera, sky, weather, spatial, active, errors, ready: false, kind, tier, lean,
    get time() { return time; },
    async apply(view = {}) {
        look.exposure = view.exposure ?? null;      // (a number fixes it, or it follows the sky as in the demo)
        const { weather: name = 'none', clouds = null, tod = 11, yaw = 90, pitch = 14, fov = 62, t = 40, x = 0, y = 1.7, z = 0, k = 1 } = view;
        active.setTime(tod);
        weather.tornado?.clear();
        weather.dustDevils?.clear();
        weather.setWeather(name === 'none' ? 'clear' : name, k);
        if (clouds) sky.setClouds(clouds);
        weather.uniforms.wetness.value = weather.uniforms.wetTarget.value;
        weather.uniforms.surfaceWater.value = Math.pow(weather.uniforms.wetTarget.value, 1.8);
        if (weather.uniforms.snowCover) weather.uniforms.snowCover.value = view.snowCover ?? Math.min(1, (weather.state.def.snow ?? 0) * weather.state.def.rain * weather.state.k * 1.3);
        const light = sky.sunDir, azimuth = Math.atan2(light.z, light.x) + yaw * Math.PI / 180;
        const lift = pitch * Math.PI / 180;
        camera.position.set(x, groundHeight(x, z) + y, z);
        camera.fov = fov;
        camera.updateProjectionMatrix();
        camera.lookAt(camera.position.x + Math.cos(azimuth) * Math.cos(lift), camera.position.y + Math.sin(lift),
            camera.position.z + Math.sin(azimuth) * Math.cos(lift));
        const { snow } = weather;
        snow?.clear();
        if (snow && view.snowDepth) {
            snow.set(view.snowDepth); weather.uniforms.snowCover.value = Math.max(weather.uniforms.snowCover.value, snow.cover);
            for (const tree of trees.slice(0, 3)) snow.dressPlant(tree);        // (those close by; on the wood behind lies the paint)
            if (rails.children.length) snow.dressPlant(rails);
            if (view.steps) {
                const turn = (view.stepsYaw ?? yaw) * Math.PI / 180 + Math.atan2(light.z, light.x), ax = Math.cos(turn), az = Math.sin(turn);
                for (let i = 0; i < 26; i++) { const s = i % 2 ? 1 : -1, d = 1.4 + i * 0.7; snow.step({ x: x + ax * d - az * (0.5 + s * 0.1), z: z + az * d + ax * (0.5 + s * 0.1), heading: Math.atan2(-ax, -az), side: s > 0 ? 'right' : 'left' }); }
                for (const s of [-1, 1]) for (let i = 0; i < 40; i++) { const p = (k) => ({ x: x - az * (k - 20) + ax * (7 + s * 0.73), z: z + ax * (k - 20) + az * (7 + s * 0.73) }); snow.roll({ from: p(i), to: p(i + 1), width: 0.2, weight: 3, tread: 'tyre' }); }
            }
        }
        // Performance shows a captured panorama: give each view its own capture.
        const cached = sky.cachedCloudDisplay;
        await frame(Math.max(0, t - 0.2));
        await soak(view);
        if (cached) for (let i = 0; i < 80; i++) await frame(time + 0.35);
        await frame(cached ? time + 0.05 : t);
        if (!lightless) await sky.prepareCloudShadows(renderer, camera, true);
        await bakeLight();
        await snow?.field?.traced;          // (the outline of things that carry snow comes back from the graphics card)
        for (let i = 0; i < (lightless ? 0 : lean ? 1 : 4); i++) await frame(time + 1 / 60);
        await renderer.backend.device.queue.onSubmittedWorkDone();
        return { t: time, preset: sky.state.preset, errors: errors.length };
    },
    async step(dt = 1 / 30, n = 1) {
        for (let i = 0; i < n; i++) await frame(time + dt);
        await renderer.backend.device.queue.onSubmittedWorkDone();
        return time;
    },
    profile: (frames = 60, dt = 1 / 60) => timePasses(frames, dt),
    pictures,
    // Does any shader of the sky or the weather read a value before it is written?
    async shaderCheck() {
        const out = {}, seen = new Set();
        const check = async (name, root, object) => {
            if (!object?.material || seen.has(object.material)) return;
            seen.add(object.material);
            const shown = object.visible; object.visible = true;
            try {
                const { vertexShader, fragmentShader } = await renderer.debug.getShaderAsync(root, camera, object);
                const found = [...readsBeforeWrites(vertexShader), ...readsBeforeWrites(fragmentShader)];
                out[name] = found.length ? found.slice(0, 6).map((f) => `${f.name}, line ${f.line}: ${f.text}`) : 'fine';
            } catch (error) { out[name] = String(error).slice(0, 200); }
            object.visible = shown;
        };
        for (const [i, dome] of sky.domes.entries()) await check(['background', 'clouds'][i], dome.parent, dome);
        for (const object of active.weatherWarmupObjects()) await check(object.name || object.type, scene, object);
        for (const object of scene.children) if (object.isMesh && (object.renderOrder < -9 || ['ground', 'asphalt'].includes(object.name))) await check(object.name || object.type, scene, object);
        const bake = sky._envBake?.scene;
        if (bake) await check('reflection bake', bake, bake.children[0]);
        return out;
    },
    // Can what falls be seen? The same moment with and without the rain, snow or sand:
    // the share of pixels that differ by more than a few of 255 steps.
    async fallCheck() {
        const canvas = new OffscreenCanvas(renderer.domElement.width, renderer.domElement.height), ctx = canvas.getContext('2d', { willReadFrequently: true });
        const { material } = weather.rain;
        const grab = async (shown) => {
            material.visible = shown;                      // (the weather itself decides about weather.rain.visible, in every frame)
            await frame(time);
            const bitmap = await createImageBitmap(renderer.domElement);
            ctx.drawImage(bitmap, 0, 0); bitmap.close();
            return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const without = await grab(false), withIt = await grab(true), shown = weather.rain.visible;
        let changed = 0, sum = 0;
        for (let i = 0; i < withIt.length; i += 4) { const d = Math.abs(withIt[i + 1] - without[i + 1]); if (d > 5) { changed++; sum += withIt[i + 1] - without[i + 1]; } }
        return { falling: shown, changedPixels: Math.round(changed / (withIt.length / 4) * 1e5) / 1e3 + ' %', meanChange: changed ? Math.round(sum / changed) : 0 };
    },
    // Does a picture hold anything of the frames before it (ghosts, smears)? The
    // clouds move for a while, then the camera looks away and back with the clock
    // stopped: the same moment must give the same picture. `next`: how much one
    // more frame changes, for judging flicker.
    async historyCheck(frames = 60, dt = 1 / 30) {
        const { grab, compare } = pictures(), falling = [weather.rain, weather.splashes].filter(Boolean).map((o) => o.material);
        for (const m of falling) m.visible = false;        // (drops are somewhere else in the next frame, as they should be: this asks about the clouds)
        for (let i = 0; i < frames; i++) await frame(time + dt);
        const moving = await grab(0), turn = camera.quaternion.clone();
        camera.rotateY(Math.PI / 2); camera.updateMatrixWorld();
        for (let i = 0; i < 4; i++) await frame(time);
        camera.quaternion.copy(turn); camera.updateMatrixWorld();
        const again = await grab(0), next = await grab(dt);
        for (const m of falling) m.visible = true;
        return { sameMoment: compare(moving, again), next: compare(again, next) };
    },
    // The pass that looks how far the air is clear may only save time: the same moment
    // with and without it must give the same picture. (What is still being built in the background
    // may join in between two pictures, late on a busy machine. So the first one is taken once more:
    // only where those two agree does the one between them say anything about the pass.)
    async clearWayCheck() {
        const { grab, compare } = pictures(), on = sky.uniforms.clearWay, was = on.value;
        if (!was) return 'not in use';
        for (let tries = 1; ; tries++) {
            const withIt = await grab(0); on.value = 0;
            const without = await grab(0); on.value = was;
            const moved = compare(withIt, await grab(0)), still = moved.plain < 0.02 && Math.abs(moved.brighter) < 0.003;
            if (still || tries === 12) return { ...compare(withIt, without), still, tries, moved: moved.mean };
            await new Promise((go) => setTimeout(go, 250));
        }
    },
    // Do the shadows on the ground belong to the clouds in the sky? For a square of
    // ground points: the light the shadow map lets through, beside the light the
    // visible clouds let through on the way to the sun.
    async shadowCheck(size = 192, extent = 4096) {
        const target = new T.RenderTarget(size, size, { type: T.FloatType, depthBuffer: false }), material = new T.NodeMaterial();
        const p = T.vec3(T.uv().x.sub(0.5).mul(extent).add(camera.position.x), 0, T.uv().y.sub(0.5).mul(extent).add(camera.position.z));
        material.fragmentNode = T.Fn(() => T.vec4(sky.tslCloudShadow(p, 1), sky.tslClouds(sky.uniforms.cloudLightDir, p).a.oneMinus(), 0, 1))();
        const quad = new T.QuadMesh(material), state = T.RendererUtils.saveRendererState(renderer), context = renderer.contextNode;
        try {
            await sky.prepareCloudShadows(renderer, camera, true);
            await new Promise(requestAnimationFrame);
            renderer.setMRT(null); renderer.contextNode = T.context({}); renderer.setRenderTarget(target);
            quad.render(renderer);
            const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size);
            let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0, off = 0, wrong = 0;
            for (let i = 0; i < data.length; i += 4) {
                const map = data[i], seen = data[i + 1];
                n++; a += map; b += seen; aa += map * map; bb += seen * seen; ab += map * seen; off += Math.abs(map - seen);
                if (Math.abs(map - seen) > 0.5) wrong++;
            }
            const spread = Math.sqrt(Math.max(0, aa / n - (a / n) ** 2) * Math.max(0, bb / n - (b / n) ** 2));
            const round = (v) => Math.round(v * 1000) / 1000;
            return { points: n, lightThroughShadowMap: round(a / n), lightThroughVisibleClouds: round(b / n),
                agreement: spread > 1e-6 ? round((ab / n - a / n * b / n) / spread) : null, meanDifference: round(off / n), clearlyWrong: round(wrong / n) };
        } finally {
            renderer.contextNode = context;
            T.RendererUtils.restoreRendererState(renderer, state);
            target.dispose(); material.dispose();
        }
    },
};

const warm = active.weatherWarmupObjects(), visible = warm.map((o) => o.visible);
warm.forEach((o) => { o.visible = true; });
active.update(0);
await spatial.compileAsync();
if (!lightless) await sky.prepareCloudShadows(renderer, camera, true);      // (before anything reads them, or the first capture holds on to an empty picture)
await bakeLight();
await renderer.compileAsync(scene, camera);
warm.forEach((o, i) => { o.visible = visible[i]; });
if (!lean) await look.apply();
status.textContent = '';
look.ready = true;
if (!search.has('automated')) {
    const started = performance.now();
    let busy = false;
    const tick = () => {
        requestAnimationFrame(tick);
        if (busy) return;
        busy = true;
        frame(40 + (performance.now() - started) / 1000).catch(fail).finally(() => { busy = false; });
    };
    await look.apply({ weather: search.get('weather') ?? 'fair', tod: Number(search.get('tod') ?? 11), yaw: Number(search.get('yaw') ?? 90) });
    tick();
}
