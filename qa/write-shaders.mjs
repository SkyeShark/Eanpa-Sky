// Every shader that a page builds, written out as text, so that a real compiler can read it before a graphics card does:
//
//   node qa/write-shaders.mjs <folder> [earth|ringworld|shieldworld] [balanced|high|performance]
//   deno run --unstable-webgpu --no-config --allow-read qa/read-shaders.js <folder>
//
// The whole page of tests/fixtures/whole-page.mjs runs in node through every weather, with a storm line, a tornado, a wall of dust,
// deep snow with prints, a rock of many copies and a Joshua tree in snow. Nothing is drawn.
import fs from 'node:fs';
import {wholePage} from '../tests/fixtures/whole-page.mjs';

const [folder, kind = 'earth', quality = 'balanced'] = process.argv.slice(2);
if (!folder) { console.error('where to? node qa/write-shaders.mjs <folder> [world] [quality]'); process.exit(2); }
fs.mkdirSync(folder, {recursive:true}); const awake = setInterval(() => {}, 1000);          // (its loop does not keep node awake)
const page = await wholePage(kind, {weather:'fair', quality, options:{dustDevils:true}}), {T, scene, camera, renderer, active, sky, weather, pipeline} = page, kept = new Map(); let t = 1;
const gather = why => { for (const stage of ['vertex', 'fragment', 'compute']) for (const [code, program] of renderer._pipelines.programs[stage]) if (!kept.has(code)) kept.set(code, `${stage}_${(program.name || why).replace(/[^\w]+/g, '_').slice(0, 50)}`); };
// (what the page complains of is kept: a shader that cannot be built is missing from the folder, and nobody would notice)
const said = new Set(), quietly = async work => { const before = {...console}; for (const k of ['log', 'info', 'warn']) console[k] = () => {}; console.error = (...a) => said.add(a.map(v => v?.stack ?? String(v)).join(' ').slice(0, 600)); try { return await work(); } finally { Object.assign(console, before); } };
const frame = async (dt) => { t += dt; active.update(t, dt); scene.updateMatrixWorld(true); await weather.prepareFrame(renderer, camera); await sky.prepareCloudShadows(renderer, camera); await pipeline.render(); };
const show = async (why, change, frames = 3, dt = 0.1) => {
    await quietly(async () => {
        await change?.();
        for (let i = 0; i < frames; i++) await frame(dt);
        // (what the page builds in the background arrives only when it has a moment of rest: until nothing new has come for a while.
        // Without that a folder held no tornado of the ring, and nobody noticed)
        const count = () => ['vertex', 'fragment', 'compute'].reduce((n, stage) => n + renderer._pipelines.programs[stage].size, 0);
        for (let still = 0, before = -1; still < 3;) { await new Promise(done => setTimeout(done, 60)); await frame(0.01); const now = count(); still = now === before ? still + 1 : 0; before = now; }
    });
    gather(why);
};
gather('start');
for (const name of Object.keys(weather.WEATHER)) await show(name, () => weather.setWeather(name, 1));
await show('storm line', () => { weather.setWeather('stormfront', 1); weather.stormFront.clear(); weather.stormFront.start(camera, {distance:900, heading:Math.PI}); }, 6);
await show('tornado', () => { weather.setWeather('tornado', 1); weather.tornado.spawn({x:300, z:-700, radius:26, heading:1, age:60}); }, 6);
await show('dust devil', () => { weather.setWeather('fair', 1); weather.dustDevils.spawn(camera, {x:6, z:-20}); }, 30);
await show('wall of dust', () => { weather.setWeather('fair', 1); weather.transitionTo('sandstorm', 1, 45); }, 60, 0.5);
await show('deep snow', () => { weather.setWeather('snow', 1); weather.snow.thaw = 0; weather.snow.set(0.25); }, 6);
await show('prints', () => { weather.snow.step({x:0.5, z:9}); weather.snow.roll({from:{x:0, z:8}, to:{x:1, z:9}}); }, 4);
if (kind === 'earth') {
    await show('rock', () => {
        const map = Object.assign(new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(120), 16, 16), {needsUpdate:true}), material = new T.MeshStandardNodeMaterial({name:'rock', map, normalMap:map, roughnessMap:map, aoMap:map, side:T.DoubleSide});
        const rock = new T.InstancedMesh(new T.IcosahedronGeometry(0.6, 2), material, 3); for (let i = 0; i < 3; i++) rock.setMatrixAt(i, new T.Matrix4().makeTranslation(i * 2 - 2, 0.5, 4));
        rock.frustumCulled = false; rock.castShadow = rock.receiveShadow = true; scene.add(rock); weather.wrapMaterial(material, rock); sky.wrapCloudShadows(rock); rock.userData.snowCapped = true;
        const cap = weather.snow.dressPlant(new T.Mesh(rock.geometry, material), {copies:3, into:scene, rock:true}); cap?.lay(0, [0, 1, 2].map(i => new T.Matrix4().makeTranslation(i * 2 - 2, 0.5, 4))); for (const mesh of cap?.meshes ?? []) sky.wrapCloudShadows(mesh);
    });
    await show('Joshua tree', async () => {
        const {diskLoader} = await import('../tests/fixtures/real-plants.mjs'), tree = (await diskLoader().loadAsync('assets/vegetation/joshua_tree.glb')).scene;
        tree.position.set(0, 0, 3); scene.add(tree); weather.wrapScene({budget:Infinity}); sky.wrapCloudShadows(tree); await weather.snow.dressPlant(tree)?.ready;
    }, 40);
    await show('Joshua tree', () => new Promise(done => setTimeout(done, 4000)), 60);
}
// what has to be there on every world
for (const name of ['weather_tornado', 'weather_dust_front', 'weather_dust_devil', 'snow_with_thickness', 'weather_ground_drift']) if (![...kept.values()].includes(`fragment_${name}`)) said.add(`${name} was never built`);
let i = 0; for (const [code, name] of kept) fs.writeFileSync(`${folder}/${kind}_${quality}_${String(i++).padStart(3, '0')}_${name}.wgsl`, code);
console.log(`${kind}, ${quality}: ${kept.size} shaders, ${([...kept.keys()].reduce((n, code) => n + code.length, 0) / 1e6).toFixed(2)} million characters`);
for (const line of said) console.error(`${kind}, ${quality}: ${line}`);
clearInterval(awake); process.exit(said.size ? 1 : 0);
