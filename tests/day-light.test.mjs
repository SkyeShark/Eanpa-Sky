import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import { AIR, SUNS, airAt, airVolume } from '../engine/sky_air.js';

// The light of a whole day, without a renderer: it must pass without a jump, and the
// clear sky must show its colours where nature has them.
const THREE = globalThis.THREE = {...WebGPU, ...WebGPU.TSL};
globalThis.EANPA_NO_MRT = true;
await import('../engine/sky_system.js');
const quiet = console.log; console.log = () => {};
const cirrus = new THREE.DataTexture(new Uint8Array(4), 1, 1);
const luminance = ([r, g, b]) => r * .2126 + g * .7152 + b * .0722;
const { WIDE, SIDE } = AIR, volume = airVolume();
/** what the volume holds `up` degrees above the horizon, side 0 = the sun's, 1 = opposite, for one of SUNS */
const look = (sun, up, side) => {
    const k = SUNS.indexOf(sun), i = Math.round(Math.sqrt(up / 90) * (WIDE - 1)), j = Math.round(side * (SIDE - 1));
    assert.ok(k >= 0); return [0, 1, 2].map((c) => volume[((k * SIDE + j) * WIDE + i) * 4 + c]);
};

for (const [name, opts] of [['Earth', {}], ['ring', {ringCurve: 5000, noonAzimuth: Math.PI / 2, moonLightColor: [1, .92, .82]}], ['shield', {paletteTint: {zen: [.72, .32, .20], hor: [1, .42, .22], sun: [1, .62, .35]}, moonLightColor: [1, .62, .35]}]])
    test(`${name}: no light jumps between two moments of a day`, async () => {
        const sky = await globalThis.makeSkySystem({scene: new THREE.Scene(), textures: {cirrus}, opts: {skySamples: 32, ...opts}});
        const sun = new THREE.DirectionalLight(), hemi = new THREE.HemisphereLight(), fog = new THREE.FogExp2(0xffffff, 1e-4), u = sky.uniforms;
        const now = () => {
            sky.applyToLights({sun, hemi, fog});
            const key = u.cloudLightColor.value.toArray(), way = u.cloudLightDir.value.toArray(), way2 = sun.position.clone().normalize().toArray();
            return {zenith: u.zenith.value.toArray(), horizon: u.horizon.value.toArray(), dome: u.cloudAmbSky.value.toArray(), land: u.cloudAmbGround.value.toArray(), ice: u.iceLightColor.value.toArray(), sheet: u.wispColor.value.toArray(),
                // a light and where it comes from belong together: a dark lamp may be carried anywhere
                clouds: key.flatMap((v) => way.map((w) => v * w)), key: sun.color.toArray().flatMap((v) => way2.map((w) => v * w * sun.intensity)),
                hemi: hemi.color.toArray().map((v) => v * hemi.intensity), fog: fog.color.toArray(), disc: u.sunColor.value.toArray()};
        };
        const most = {}, worst = {}; let before = null;
        // a true jump does not get smaller with the step: steps of 18 seconds while the sun is low
        for (let h = 0; h <= 24.0001; h += (h > 4.4 && h < 7.6) || (h > 16.4 && h < 19.6) ? .005 : .04) {
            sky.setTime(h % 24); const n = now();
            for (const [k, v] of Object.entries(n)) {
                assert.ok(v.every(Number.isFinite), `${k} at ${h.toFixed(2)} h`);
                most[k] = Math.max(most[k] ?? 0, ...v.map(Math.abs));
                if (before) v.forEach((x, i) => { const d = Math.abs(x - before[k][i]); if (d > (worst[k]?.[0] ?? 0)) worst[k] = [d, h]; });
            }
            before = n;
        }
        for (const [k, [d, h]] of Object.entries(worst)) assert.ok(d < most[k] * .06, `${k} changes by ${(100 * d / most[k]).toFixed(1)} % of its range in one step at ${h.toFixed(3)} h`);
        sky.dispose();
    });

test('the colours of a sunset stand in their real order', () => {
    const warm = (c) => c[0] / Math.max(1e-9, c[2]);
    const foot = look(0, 1.5, 0), above = look(0, 12, 0), top = look(0, 85, 0);
    assert.ok(warm(foot) > 1.6 && warm(foot) > warm(above) && warm(above) > warm(top), 'gold at the horizon, blue overhead');
    assert.ok(warm(top) < .5, 'ozone keeps the top of the sky blue');
    // opposite the sun: the planet's shadow, and the pink belt over it
    const shadow = look(-2, .8, 1), belt = look(-2, 9, 1);
    assert.ok(warm(belt) > warm(shadow) * 1.25 && luminance(belt) > luminance(shadow), 'the shadow of the planet is blue and dark, the belt over it pink');
    assert.ok(luminance(look(-6, 2, 0)) > 4 * luminance(look(-6, 2, 1)), 'dusk glows on the side of the sun');
});

test('a cloud loses the sun from its foot upward', () => {
    const at = airAt(-1);
    assert.ok(luminance(at.sun) < 1e-3 && luminance(at.low) < luminance(at.middle) && luminance(at.middle) < luminance(at.high));
    const low = airAt(3); assert.ok(low.low[2] / low.low[0] < low.high[2] / low.high[0], 'red below, gold on top');
});
