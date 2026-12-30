// A whole sky in plain numbers: what a visitor sees in a direction, without a graphics card. The real systems say
// what every uniform holds; a second sky, whose shader code runs on numbers, takes them over.
//
//   const {see, copy, sky, mist, weather, step} = await numberSky(({weather}) => weather.setWeather('rain', 1));
//   see(40, 12)        // light toward yaw 40, 12 degrees above the horizon: [r, g, b]
import {THREE, makeWorld, HOSTS} from './real-shaders.mjs';
import {T, Vec, Num} from './shader-numbers.mjs';
import {makeGroundMist} from '../../engine/ground_mist.js';

export {T, Vec, Num};
const picture = () => Object.assign(new T.DataTexture(new Uint8Array(16 * 16 * 4).fill(90), 16, 16), {wrapS:T.RepeatWrapping, wrapT:T.RepeatWrapping, needsUpdate:true});
const take = (to, from) => { for (const [k, u] of Object.entries(from)) { const v = u?.value; if (v === undefined || v?.isTexture || to[k]?.value === undefined) continue; to[k].value = v?.clone ? v.clone() : v; } };
let copies = 0;

export async function numberSky(prepare = () => {}, {kind = 'earth', hours = 14, pixel = 0.0011} = {}) {
    const log = console.log; console.log = () => {};
    const w = await makeWorld(kind, {hours}); w.camera.position.set(0, 1.7, 0); w.camera.updateMatrixWorld(true);
    let t = 40; const step = (dt = 1 / 30, n = 1) => { for (let i = 0; i < n; i++) { t += dt; w.sky.update(t, w.camera); w.weather.update(t, w.camera); } };
    step(); prepare({...w, step}); step(1 / 30, 3);
    // (the module puts itself in the place of the real one: the next world needs that again)
    const kept = globalThis.THREE, real = globalThis.makeSkySystem; globalThis.THREE = T; await import(`../../engine/sky_system.js?numbers=${++copies}`);
    const inNumbers = globalThis.makeSkySystem, mist = makeGroundMist(T); globalThis.makeSkySystem = real; let sky;
    try { sky = await inNumbers({scene:new T.Scene(), textures:{cirrus:picture(), stars:picture(), moon:picture()}, opts:{hours, mist, skySamples:160, ...HOSTS[kind]}}); } finally { globalThis.THREE = kept ?? THREE; console.log = log; }
    const copy = () => { take(sky.uniforms, w.sky.uniforms); take(sky.cloudVolume.funnel.uniforms, w.sky.cloudVolume.funnel.uniforms); take(mist.uniforms, w.weather.mist.uniforms); };
    copy(); const org = new Vec([0, 1.7, 0]), how = {pixel:new Num(pixel), steps:160};
    const way = (yaw, up) => { const a = yaw * Math.PI / 180, e = up * Math.PI / 180; return new Vec([Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)]); };
    const see = (yaw, up) => { const dir = way(yaw, up), c = sky.tslUnderMist(sky.tslClouds(dir, org, how), dir, org), g = sky.tslSkyGradient(dir); return [0, 1, 2].map(k => c.d[k] + (1 - c.d[3]) * g.d[k]); };
    return {...w, step, copy, see, way, org, number:sky, numberMist:mist};
}
export const luminance = ([r, g, b]) => r * 0.2126 + g * 0.7152 + b * 0.0722;
