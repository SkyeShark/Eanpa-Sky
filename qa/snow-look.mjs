// The snow look page: things of a known size under a simple sun, without the sky
// engine, so that it starts in seconds and snow can be judged beside photographs.
// Same interface as weather-look.mjs; run with
//   node qa/weather-look-run.mjs views.json out --page qa/snow-look.html
//
//   look.apply({ light, snow, fresh, from, at, fov, marks, wind, t })
//     light: 'low' (sun 16 degrees up) | 'day' (28) | 'grey' (overcast) | {height, from, warm, power, sky}
//     snow:  metres lying (0.2); fresh: metres that fall after the tracks were made
//     from:  [x, y, z], y above the ground; at: the point looked at (y above the ground too)
//     yaw, pitch: instead of `at`; degrees, yaw 0 = into the sun
//     marks: false for untouched snow
//   ?trees=/trees     SeedThree trees, from a folder the runner mounts there; &which=fir,oak,birch,pine
//   ?only=field       the real field with a stand-in surface (or surface, or plants)
//   ?full=1           the net and the pictures of High on the processor too (slower to start)
//   ?tier=performance the settings of a quality preset
//   ?straight=1       everything stands along the axes, as houses are built
import * as GPU from 'three';
import * as TSL from 'three/tsl';
import { makeSnow } from '../engine/snow.js';
import { makeSnowPaint } from '../engine/snow_paint.js';
import { skyQualityPresets } from '../engine/quality_presets.js';
import { standInField, standInShading, standInSurface } from './snow-stand-ins.mjs';
import { readsBeforeWrites } from './shader-assignments.mjs';

const T = globalThis.THREE = { ...GPU, ...TSL };
const status = document.getElementById('status'), errors = [], began = performance.now();
const fail = (e) => { errors.push(String(e?.stack ?? e)); status.textContent = errors.join('\n'); };
addEventListener('error', (e) => fail(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => fail(e.reason));
const consoleError = console.error;
console.error = (...args) => { fail(args.join(' ')); consoleError(...args); };

const search = new URLSearchParams(location.search), only = search.get('only');
const adapter = await navigator.gpu?.requestAdapter(), soft = /swiftshader/i.test(`${adapter?.info?.vendor} ${adapter?.info?.architecture} ${adapter?.info?.description}`);
const lean = search.has('lean') || soft;       // on the processor: no smoothing of edges, a smaller shadow picture
const coarse = lean && !search.has('full');    // and a coarser net
const stage = (text) => console.warn(`${((performance.now() - began) / 1000).toFixed(1)} s  ${text}`);
const renderer = new T.WebGPURenderer({ antialias: !lean, powerPreference: 'high-performance', trackTimestamp: true });
await renderer.init();
stage(`renderer ready${soft ? ' (on the processor)' : ''}`);
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);
renderer.backend.device.addEventListener('uncapturederror', (e) => fail(e.error?.message ?? e.error));

const scene = new T.Scene(), camera = new T.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 400);
globalThis._c = camera;
const sun = new T.DirectionalLight(0xffffff, 3), hemi = new T.HemisphereLight(0xa6c8ef, 0x655447, 1);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(coarse ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 140 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target, hemi);

// ---- a sky that is only a gradient, with a glow around the sun
const sky = { zenith: T.uniform(new T.Color()), horizon: T.uniform(new T.Color()), glow: T.uniform(new T.Color()), way: T.uniform(new T.Vector3(1, 0.2, 0)) };
{
    const v = T.normalize(T.positionWorldDirection), up = v.y.max(0), near = T.dot(v, sky.way).max(0);
    scene.backgroundNode = T.mix(sky.horizon, sky.zenith, T.pow(up, 0.42)).add(sky.glow.mul(T.pow(near, 7).mul(0.35).add(T.pow(near, 220).mul(1.6))));
    scene.fogNode = T.fog(T.mix(sky.horizon, sky.zenith, 0.06), T.rangeFogFactor(90, 900));
}

// ---- ground: soft bumps, a bank on one side, a hollow
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const value = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const FLATS = [[-8, -11, 4.2], [8.2, -6.2, 2.6], [3.6, -3.4, 1.6], [-3.2, -5.4, 3]];     // level places under the things
const groundHeight = (x, z) => {
    const soft = (value(x * 0.13 + 4, z * 0.13) - 0.5) * 0.55 + (value(x * 0.47, z * 0.47 + 9) - 0.5) * 0.12 + (value(x * 1.9 + 3, z * 1.9) - 0.5) * 0.035;
    let level = 1;
    for (const [fx, fz, r] of FLATS) level *= smooth(r * 0.75, r * 1.35, Math.hypot(x - fx, z - fz));
    const bank = 1.5 * smooth(6, 13, z + 0.25 * x) + 0.7 * smooth(18, 60, Math.hypot(x, z)) * value(x * 0.05, z * 0.05) * 3;
    return soft * level + bank;
};
const grain = (at, size) => T.mx_noise_float(T.vec3(at.mul(size), 2.2));
const roots = [], painted = T.uniform(0), pixelWorldScale = T.uniform(0.001);
let land = null;
const material = (color, roughness, { rough = 0.18, size = 7, metalness = 0 } = {}) => {
    const m = new T.MeshStandardNodeMaterial({ roughness, metalness }), p = T.positionWorld;
    // (each shader takes the processor a second or two to translate)
    if (!lean) m.colorNode = T.color(color).mul(T.mx_noise_float(p.mul(size)).mul(rough).add(T.mx_noise_float(p.mul(size * 0.21)).mul(rough)).add(1));
    else m.color.set(color);
    roots.push(m); return m;
};
{
    const near = new T.PlaneGeometry(70, 70, 280, 280), far = new T.RingGeometry(34, 380, 96, 24);
    for (const g of [near, far]) {
        g.rotateX(-Math.PI / 2); const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) p.setY(i, groundHeight(p.getX(i), p.getZ(i)) - (g === far && Math.hypot(p.getX(i), p.getZ(i)) < 36 ? 0.35 : 0));
        g.computeVertexNormals();
    }
    const m = new T.MeshStandardNodeMaterial({ roughness: 0.96 }), p = T.positionWorld.xz;
    m.colorNode = lean ? T.color(0x5c5238).mul(grain(p, 9).mul(0.5).add(1))
        : T.mix(T.color(0x6a6440), T.color(0x4e4130), grain(p, 0.7).mul(0.9).add(0.45).clamp(0, 1)).mul(grain(p, 23).mul(0.35).add(grain(p, 5).mul(0.25)).add(1));
    roots.push(m); land = m;
    for (const g of [near, far]) { const ground = new T.Mesh(g, m); ground.receiveShadow = true; ground.castShadow = g === near; ground.name = g === near ? 'ground' : 'far ground'; scene.add(ground); }
}
const add = (geometry, mat, x, y, z, { turn = 0, tilt = 0, roll = 0, parent = scene, name = '' } = {}) => {
    const mesh = new T.Mesh(geometry, mat); mesh.position.set(x, y, z); mesh.rotation.set(tilt, turn, roll, 'YXZ'); mesh.castShadow = mesh.receiveShadow = true; mesh.name = name; parent.add(mesh); return mesh;
};
const place = (x, z, turn = 0, name = '') => { const g = new T.Group(); g.position.set(x, groundHeight(x, z), z); g.rotation.y = search.has('straight') ? 0 : turn; g.name = name; scene.add(g); return g; };
const box = (w, h, d) => new T.BoxGeometry(w, h, d);
{
    const planks = material(0x6d4a35, 0.88, { size: 9 }), roof = material(0x4a3f3b, 0.8, { size: 11 }), stone = material(0x8a857b, 0.93, { size: 6, rough: 0.3 }), concrete = material(0x9d9a92, 0.9, { size: 4 });
    const wood = material(0x7d6146, 0.86, { size: 12, rough: 0.25 }), paint = material(0x7c1f1c, 0.35, { rough: 0.02 }), glass = material(0x10151a, 0.12, { rough: 0 }), rubber = material(0x16161a, 0.9), chrome = material(0xb8bcc0, 0.3, { rough: 0, metalness: 1 });
    // shed 4 x 3 m, eaves 2.2 m, ridge 3.25 m, the roof stands out 0.3 m
    const shed = place(-8, -11, 0.42, 'shed');
    add(box(4, 2.3, 3), planks, 0, 1.15, 0, { parent: shed });
    const gable = new T.BufferGeometry().setFromPoints([[2, 2.3, 1.5], [2, 2.3, -1.5], [2, 3.2, 0], [-2, 2.3, -1.5], [-2, 2.3, 1.5], [-2, 3.2, 0]].map((p) => new T.Vector3(...p))); gable.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(12), 2)); gable.computeVertexNormals();
    add(gable, planks, 0, 0, 0, { parent: shed });
    const pitch = Math.atan2(0.9, 1.5), length = 1.5 / Math.cos(pitch) + 0.36;
    for (const side of [-1, 1]) add(box(4.6, 0.07, length), roof, 0, 3.24 - Math.sin(pitch) * length / 2, side * Math.cos(pitch) * length / 2, { tilt: side * pitch, parent: shed, name: 'roof' });
    add(box(0.9, 1.9, 0.05), material(0x3f3127, 0.8), 0.7, 0.95, 1.52, { parent: shed }); add(box(0.7, 0.6, 0.05), glass, -0.95, 1.45, 1.52, { parent: shed });
    // wall 6 m, 1.1 m high, with a coping
    const wall = place(5.4, -10.4, -0.12, 'wall'); add(box(6, 1.05, 0.3), stone, 0, 0.4, 0, { parent: wall }); add(box(6.1, 0.09, 0.42), concrete, 0, 0.97, 0, { parent: wall });
    // five steps, 0.17 m each
    const steps = place(8.2, -6.2, -0.35, 'steps'); for (let i = 0; i < 5; i++) add(box(1.7, 0.17 * (i + 1) + 0.3, 0.31), concrete, 0, 0.17 * (i + 1) / 2 - 0.15, -0.31 * i, { parent: steps }); add(box(1.7, 1.15, 1.2), concrete, 0, 0.275, -0.31 * 4 - 0.75, { parent: steps });
    // a plank on trestles: snow on it, the ground below stays bare
    const bench = place(3.6, -3.4, 0.5, 'plank'); add(box(2.6, 0.05, 0.42), wood, 0, 0.76, 0, { parent: bench });
    for (const side of [-1, 1]) for (const s of [-1, 1]) add(box(0.05, 0.86, 0.05), wood, side * 0.95, 0.36, s * 0.16, { tilt: s * 0.32, parent: bench });
    // a car: 4.3 x 1.76 x 1.42 m, rounded boxes
    const car = place(-3.2, -5.4, 0.22, 'car'), round = (w, h, d, r) => { const s = new T.Shape(), x = w / 2 - r, y = h / 2 - r; s.absarc(x, y, r, 0, Math.PI / 2); s.absarc(-x, y, r, Math.PI / 2, Math.PI); s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5); s.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2); const g = new T.ExtrudeGeometry(s, { depth: d - 0.1, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 4, curveSegments: 8 }); g.translate(0, 0, -(d - 0.1) / 2); return g; };
    add(round(4.3, 0.62, 1.72, 0.2), paint, 0, 0.62, 0, { parent: car, name: 'car body' });
    const cabin = new T.Shape(); cabin.moveTo(-1.55, 0); cabin.lineTo(-1.2, 0.46); cabin.quadraticCurveTo(-1.1, 0.55, -0.9, 0.55); cabin.lineTo(0.35, 0.55); cabin.quadraticCurveTo(0.5, 0.55, 0.62, 0.46); cabin.lineTo(1.2, 0); cabin.closePath();
    const top = new T.ExtrudeGeometry(cabin, { depth: 1.36, bevelSize: 0.05, bevelThickness: 0.08, bevelSegments: 4, curveSegments: 8 }); top.translate(-0.15, 0.93, -0.68); add(top, paint, 0, 0, 0, { parent: car, name: 'car cabin' });
    for (const s of [-1, 1]) { const pane = new T.ShapeGeometry(new T.Shape([[-1.32, 0.05], [-1.06, 0.44], [0.4, 0.44], [0.95, 0.05]].map((p) => new T.Vector2(...p)))); if (s < 0) pane.rotateY(Math.PI).translate(0, 0, 0), pane.scale(-1, 1, 1); add(pane, glass, -0.15, 0.93, s * 0.772, { parent: car }).material.side = T.DoubleSide; }
    for (const x of [-1.32, 1.36]) for (const s of [-1, 1]) { const wheel = new T.CylinderGeometry(0.32, 0.32, 0.2, 28); wheel.rotateX(Math.PI / 2); add(wheel, rubber, x, 0.32, s * 0.78, { parent: car }); const hub = new T.CylinderGeometry(0.19, 0.19, 0.21, 20); hub.rotateX(Math.PI / 2); add(hub, chrome, x, 0.32, s * 0.785, { parent: car }); }
    // a fence along the east side, posts every 2 m
    const posts = [], z0 = -9; for (let i = 0; i < 9; i++) { const x = 11.6 + Math.sin(i * 0.4) * 0.2, z = z0 + i * 2, y = groundHeight(x, z); posts.push([x, y, z]); add(new T.CylinderGeometry(0.055, 0.065, 1.35, 10), wood, x, y + 0.5, z, { name: 'fence' }); }
    for (let i = 0; i < 8; i++) for (const h of [0.45, 0.95]) { const [ax, ay, az] = posts[i], [bx, by, bz] = posts[i + 1], len = Math.hypot(bx - ax, by - ay, bz - az), rail = add(box(0.045, 0.1, len + 0.12), wood, (ax + bx) / 2 - 0.07, (ay + by) / 2 + h, (az + bz) / 2, { name: 'fence' }); rail.lookAt(bx - 0.07, by + h, bz); }
    // stones and a log
    for (const [x, z, r, s] of [[1.2, -6.6, 0.42, 1], [1.9, -6.1, 0.24, 2], [-1.6, 4.2, 0.55, 3], [6.2, 0.8, 0.34, 4], [-6.4, -3.4, 0.3, 5]]) { const g = new T.IcosahedronGeometry(r, 4), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = new T.Vector3().fromBufferAttribute(p, i), k = 1 + (value(v.x * 3 / r + s * 7, v.z * 3 / r + v.y * 2 / r) - 0.5) * 0.5; p.setXYZ(i, v.x * k * 1.15, v.y * k * 0.72, v.z * k); } g.computeVertexNormals(); add(g, stone, x, groundHeight(x, z) + r * 0.25, z, { turn: s, name: 'stone' }); }
    const log = new T.CylinderGeometry(0.17, 0.2, 2.6, 20); log.rotateZ(Math.PI / 2); add(log, wood, -5.6, groundHeight(-5.6, 1.4) + 0.14, 1.4, { turn: 0.6, name: 'log' });
}

stage('scene built');
// ---- the parts of the snow; whatever is not there yet is a plain stand-in
const parts = {}, missing = [];                // (engine/snow.js imports the parts itself; this only swaps in stand-ins)
const take = async (name, file, key, instead) => {
    try { if (only && !only.split(',').includes(name)) throw new Error('left out'); const m = await import('../engine/' + file); if (!m[key]) throw new Error(`${file} has no ${key}`); parts[key] = m[key]; }
    catch (error) { const absent = /left out|Failed to fetch|dynamically imported|404/.test(error.message); missing.push(name + (absent ? '' : ` (${error.message.slice(0, 200)})`)); if (instead) parts[key] = instead; }
};
await Promise.all([take('field', 'snow_field.js', 'makeSnowField', standInField), take('surface', 'snow_surface.js', 'makeSnowSurface', standInSurface),
    take('shading', 'snow_shading.js', 'snowShading', standInShading), take('plants', 'snow_on_plants.js', 'dressPlant', null)]);
if (missing.length) console.warn('stand-ins for: ' + missing.join(', '));
const tier = skyQualityPresets()[search.get('tier')]?.weather.snow;
const snow = makeSnow(T, { scene, parts, quality: tier ? { limit: 0.4, ...tier } : { limit: 0.4, field: { radius: 24, resolution: Number(search.get('resolution') ?? (coarse ? 768 : 1536)) },
    surface: coarse ? { cell: 0.08, side: 8, levels: 4, shadowSteps: 5 } : {} } });

// Under and beyond the sheet lies the engine's own paint, the same that wrapMaterial gives to a host's materials.
if (snow.field?.support) {
    const paint = makeSnowPaint(T, { shading: snow.shading?.relief ? snow.shading : undefined, cover: painted, pixelWorldScale, wind: snow.field.uniforms.wind });
    for (const m of new Set(roots)) paint.coat(m, { open: () => snow.open(T.positionWorld, T.normalWorldGeometry) });
}

// ---- trees, from a folder outside this repository: a fir and a bare oak
const trees = [];
if (search.has('trees')) {
    const base = search.get('trees') || '/trees', generator = await import(base + '/src/api/seedthree.js'), loader = new T.TextureLoader();
    const loadTexture = async (url, { srgb = false } = {}) => { const t = await loader.loadAsync(url); t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; };
    const PLANTS = { fir: { species: 'douglasFir', controls: { height: 11 }, x: -13.2, z: -12.5 }, oak: { species: 'whiteOak', controls: { height: 9, leavesPerBranch: 0 }, x: 13.8, z: 4.5 }, birch: { species: 'paperBirch', controls: { height: 9, leavesPerBranch: 0 }, x: -1, z: -17 }, pine: { species: 'pine', controls: { height: 10 }, x: 2, z: -19 } };
    for (const name of (search.get('which') ?? 'fir,oak').split(',')) {
        try {
            const { x, z, species, controls } = PLANTS[name], made = await generator.createTree({ species, seed: 7, controls, level: 'LOD0', loadTexture, assetsDir: base + '/assets' });
            made.object.position.set(x, groundHeight(x, z) - 0.04, z); made.object.name = 'tree ' + name; made.object.visible = true;
            made.object.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
            scene.add(made.object); trees.push(made.object); stage(`tree ${name}`);
        } catch (error) { console.warn(`tree ${name}: ${error.stack}`); }
    }
}

// ---- light
// Measured on panoramas of snowy fields: on level snow the sun gives four fifths of the light and
// the sky one fifth; the low sky stands 0.7 stops under lit snow, the zenith 2.5. Exposed like photographs:
// lit snow at 180 to 200 of 255 in a low sun, 215 in a high one. (At 240 its relief drowns.)
const LIGHTS = {
    low: { height: 16, from: 118, warm: [1.16, 1, 0.82], power: 13.4, zenith: [0.16, 0.243, 0.42], horizon: [0.78, 0.83, 0.92], glow: [1.1, 0.72, 0.38], exposure: 0.40, air: 0.94, tint: [0.66, 1, 1.74] },
    day: { height: 27, from: 118, warm: [1.08, 1, 0.92], power: 8.3, zenith: [0.15, 0.235, 0.42], horizon: [0.70, 0.83, 1.0], glow: [0.9, 0.85, 0.7], exposure: 0.62, air: 0.94, tint: [0.66, 1, 1.74] },
    grey: { height: 45, from: 118, warm: [1, 0.98, 0.95], power: 0.12, zenith: [0.52, 0.55, 0.60], horizon: [0.60, 0.62, 0.65], glow: [0, 0, 0], air: 2.3, tint: [0.96, 1, 1.06] },
};
const setLight = (wanted) => {
    const l = typeof wanted === 'object' && wanted ? { ...LIGHTS[wanted.like ?? 'day'], ...wanted } : LIGHTS[wanted ?? 'low'];
    const a = l.from * Math.PI / 180, h = l.height * Math.PI / 180, way = sky.way.value.set(Math.cos(a) * Math.cos(h), Math.sin(h), Math.sin(a) * Math.cos(h));
    renderer.toneMappingExposure = l.exposure ?? 1;
    sun.color.setRGB(...l.warm); sun.intensity = l.power; sun.position.copy(way).multiplyScalar(70); sun.target.position.set(0, 0, -4); sun.position.add(sun.target.position);
    sky.zenith.value.setRGB(...l.zenith); sky.horizon.value.setRGB(...l.horizon); sky.glow.value.setRGB(...l.glow);
    // light from the sky above; from below half of what the snow throws back (things stand in their own shade)
    hemi.color.setRGB(...l.tint); hemi.intensity = l.air;
    const cover = Math.min(1, snow.depth / 0.02), back = new T.Color(...l.warm).multiplyScalar(l.power * Math.sin(h) / l.air).add(hemi.color).multiplyScalar(0.45);
    hemi.groundColor.setRGB(0.28, 0.23, 0.18).lerp(back, cover);
    return l;
};

// ---- tracks: a walk to the shed, a second one crossing it, a car that has been here
const walk = (points, stride = 0.68, spread = 0.09) => {
    const line = new T.CatmullRomCurve3(points.map(([x, z]) => new T.Vector3(x, 0, z))), total = line.getLength(), n = Math.floor(total / stride);
    for (let i = 0; i <= n; i++) {
        const u = Math.min(1, i / n + (hash(i, 3) - 0.5) * 0.12 / n), p = line.getPointAt(u), d = line.getTangentAt(u), side = i % 2 ? 1 : -1, heading = Math.atan2(-d.x, -d.z) - side * 0.12 + (hash(i, 7) - 0.5) * 0.16;
        snow.step({ x: p.x - d.z * side * spread, z: p.z + d.x * side * spread, heading, side: side > 0 ? 'right' : 'left', length: 0.3, width: 0.11, weight: 1 });
    }
};
const drive = (points, gauge = 1.46) => {
    const line = new T.CatmullRomCurve3(points.map(([x, z]) => new T.Vector3(x, 0, z))), n = Math.ceil(line.getLength() / 0.5);
    for (const side of [-1, 1]) { let last = null; for (let i = 0; i <= n; i++) { const p = line.getPointAt(i / n), d = line.getTangentAt(i / n), at = { x: p.x - d.z * side * gauge / 2, z: p.z + d.x * side * gauge / 2 }; if (last) snow.roll({ from: last, to: at, width: 0.2, weight: 3, tread: 'tyre' }); last = at; } }
};
const makeMarks = () => {
    walk([[2.4, 5.2], [1.6, 2.4], [0.4, 0], [-2.6, -1.9], [-5.4, -3.0], [-6.9, -5.4], [-7.1, -8.9]]);
    walk([[9.5, 2.6], [6.2, 0.2], [2.6, -0.6], [0.2, -3.2], [-0.1, -8], [1.6, -13]], 0.74);
    drive([[20, 3.4], [11, 3.2], [5, 3.0], [-2, 2.2], [-9, 2.6], [-20, 5.2]]);
};

let time = 0, laid = '';
const told = new Set();        // on the processor: says how far a slow run has come
// draw: false lets time pass for the snow alone, without a picture
const frame = async (t, { fall = 0, thaw = 0, wind = [0, 0], draw = true } = {}) => {
    await new Promise(requestAnimationFrame);
    const dt = Math.max(0, Math.min(0.2, t - time)); time = t;
    camera.updateMatrixWorld(true); scene.updateMatrixWorld(true);
    snow.update(dt, camera, { fall, thaw, wind: { x: wind[0], z: wind[1] }, time: t }); painted.value = snow.cover; pixelWorldScale.value = 2 * Math.tan(camera.fov * Math.PI / 360) / innerHeight;
    const said = soft && told.size < 8 && ((text) => { if (!told.has(text)) { told.add(text); stage(text); } });
    await snow.prepare(renderer, camera); if (said && snow.depth > 0) { await renderer.backend.device.queue.onSubmittedWorkDone(); said(told.has('first snow laid') ? 'tracks pressed' : 'first snow laid'); }
    if (draw) { await renderer.renderAsync(scene, camera); if (said) { await renderer.backend.device.queue.onSubmittedWorkDone(); said('first picture drawn'); } }
};

const look = globalThis.look = {
    T, renderer, scene, camera, sun, hemi, snow, errors, trees, parts, missing, ready: false, groundHeight, makeMarks, walk, drive,
    get time() { return time; },
    async apply(view = {}) {
        const { snow: metres = 0.18, fresh = 0, marks = true, from = [0, 1.7, 4], at = null, yaw = 90, pitch = -8, fov = 50, wind = [0, 0], t = time + 1 } = view;
        const [x, y, z] = from;
        camera.position.set(x, groundHeight(x, z) + y, z); camera.fov = fov; camera.updateProjectionMatrix();
        // (the next view of the same snow finds it lying: only the light and the viewer change)
        const wanted = JSON.stringify([metres, fresh, marks, wind]), again = wanted === laid && metres > 0; laid = wanted;
        if (!again) { snow.clear(); snow.set(metres); }
        const light = setLight(view.light);
        if (at) camera.lookAt(at[0], groundHeight(at[0], at[2]) + at[1], at[2]);
        else { const a = (light.from + yaw) * Math.PI / 180, h = pitch * Math.PI / 180; camera.lookAt(camera.position.x + Math.cos(a) * Math.cos(h), camera.position.y + Math.sin(h), camera.position.z + Math.sin(a) * Math.cos(h)); }
        for (const object of trees) if (!object.userData.dressed) { object.userData.dressed = true; snow.dressPlant(object); }
        await frame(t, { wind, draw: false });
        if (metres > 0 && marks && !again) { makeMarks(); for (let i = 0; i < 3; i++) await frame(time + 0.12, { wind, draw: false }); }
        // fresh snow on old tracks falls in quick time
        if (fresh > 0 && !again) { const rate = snow.rate; snow.rate = 40; const goal = metres + fresh; for (let i = 0; i < 400 && snow.depth < goal; i++) await frame(time + 0.1, { fall: 1, wind, draw: false }); snow.rate = rate; }
        await snow.field?.traced;          // (the outline of things comes back from the graphics card a few frames later)
        for (let i = 0; i < (soft ? 1 : 3); i++) await frame(time + 1 / 60, { wind });
        await renderer.backend.device.queue.onSubmittedWorkDone();
        return { t: time, depth: +snow.depth.toFixed(3), standIns: missing, errors: errors.length, triangles: snow.surface?.stats.triangles, hems: snow.surface?.stats.hems,
            traceMs: snow.field?.stats.traceMs, traceError: snow.field?.stats.traceError, megabytes: snow.field?.stats.bytes / 2 ** 20 };
    },
    async step(dt = 1 / 30, n = 1, weather = {}) { for (let i = 0; i < n; i++) await frame(time + dt, weather); await renderer.backend.device.queue.onSubmittedWorkDone(); return time; },
    // Does any shader here read a value before it is written? (see shader-assignments.mjs)
    async shaderCheck() {
        const out = {}, seen = new Set(), list = [];
        scene.traverse((o) => { if (o.isMesh && !Array.isArray(o.material) && !seen.has(o.material)) { seen.add(o.material); list.push(o); } });
        for (const o of list) { try { const { vertexShader, fragmentShader } = await renderer.debug.getShaderAsync(scene, camera, o), found = [...readsBeforeWrites(vertexShader), ...readsBeforeWrites(fragmentShader)]; if (found.length || o.userData.snowSurface) out[o.name || o.type] = found.length ? found.slice(0, 5).map((f) => `${f.name}, line ${f.line}: ${f.text}`) : 'fine'; } catch (error) { out[o.name || o.type] = String(error).slice(0, 300); } }
        return out;
    },
};
stage('parts loaded');
if (search.has('steps')) { setLight('low'); snow.set(0); await frame(1); stage('first picture without snow'); snow.set(0.18); await frame(1.1); stage('first picture with snow'); }
status.textContent = '';
look.ready = true;
stage('ready');
if (!search.has('automated')) {
    const started = performance.now(), t0 = time; let busy = false;
    await look.apply({ light: search.get('light') ?? 'low' });
    const tick = () => { requestAnimationFrame(tick); if (busy) return; busy = true; frame(t0 + 2 + (performance.now() - started) / 1000).catch(fail).finally(() => { busy = false; }); };
    tick();
}
