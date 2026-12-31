import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';
import {groundMirrorsAsGrains} from '../src/low_sun_glare.js';
import {snowShading} from '../engine/snow_shading.js';

// The bushes and the grass of the sample scene, lit with their own shader. The sun has a strength of pi: a white sheet that faces it is 1.
// In place of the leaf pictures stands one flat leaf of their mean colour and thickness.
const LEAVES = {sagebrush:[[0.431, 0.441, 0.343], 0.51], creosote:[[0.273, 0.228, 0.078], 0.20], blackbrush:[[0.293, 0.260, 0.181], 0.066], blades_meadow:[[0.124, 0.268, 0.023], 0.034]};
const flat = (r, g = r, b = r, srgb = false) => { const n = 4, d = new Uint8Array(n * n * 4), c = new T.Color(r, g, b); if (srgb) c.convertLinearToSRGB(); for (let i = 0; i < n * n; i++) d.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4); return Object.assign(new T.DataTexture(d, n, n), {needsUpdate:true, colorSpace:srgb ? T.SRGBColorSpace : T.NoColorSpace}); };
const grown = async (species, look) => {
    const before = [globalThis.loadImageTexture, globalThis.fetch, console.log]; console.log = () => {};
    globalThis.loadImageTexture = async url => { const [, name, what] = String(url?.url ?? url).match(/(sagebrush|creosote|blackbrush|blades_meadow)\w*?_(albedo|normal|roughness|translucency)/) ?? [], [leaf, thin] = LEAVES[name] ?? [[0.2, 0.2, 0.2], 0.1]; return what === 'albedo' ? flat(...leaf, true) : what === 'normal' ? flat(0.5, 0.5, 1) : what === 'translucency' ? flat(thin, thin, thin, true) : flat(1); };
    globalThis.fetch = async url => ({ok:true, json:async () => JSON.parse(readFileSync(new URL('../' + String(url).replace(/^.*?assets\//, 'assets/'), import.meta.url), 'utf8'))});
    try { const {createFloraField} = await import('../src/mojave_flora.js'); return await look(await createFloraField({species, seed:4505, woodRange:40, placements:[{x:0, y:0, z:0, yaw:0.7, scale:1, colorVar:0.5, phase:0, tx:0, tz:0}], windDir:[1, 0.3]})); }
    finally { [globalThis.loadImageTexture, globalThis.fetch, console.log] = before; }
};
/** the light of every pixel of the leaves, seen from the south: the sun `up` degrees high, in front of the eye or behind it */
const seen = (field, up, ahead, strength = Math.PI) => {
    const side = 56, cpu = new Cpu(), camera = new T.PerspectiveCamera(34, 1, 0.1, 50), into = {d:new Float32Array(side * side * 4).fill(-1), w:side, h:side, c:4, type:T.FloatType}, sun = new T.DirectionalLight(0xffffff, strength), high = up * Math.PI / 180;
    camera.position.set(0, 1.3, 4); camera.lookAt(0, 0.5, 0); camera.updateMatrixWorld(true); field.updateVisibility(camera.position, true); field.setTime(0);
    sun.position.set(0, Math.sin(high), Math.cos(high) * (ahead ? -1 : 1)).multiplyScalar(50); sun.updateMatrixWorld(true); sun.target.updateMatrixWorld(true); const [leaves] = field.meshes; leaves.updateMatrixWorld(true); cpu.camera = camera; cpu.wide = cpu.tall = side;
    cpu.mesh(leaves, camera, into, {depth:new Float32Array(side * side).fill(Infinity), world:{lit:true, lights:[sun], scene:new T.Scene(), camera}});
    const light = []; for (let i = 0; i < side * side; i++) if (into.d[i * 4] >= 0) light.push(into.d[i * 4] * 0.2126 + into.d[i * 4 + 1] * 0.7152 + into.d[i * 4 + 2] * 0.0722); assert.ok(light.length > 60, `${light.length} pixels of leaves`);
    light.sort((a, b) => a - b); return {mean:light.reduce((a, b) => a + b, 0) / light.length, most:light[Math.floor(light.length * 0.99)]};
};

for (const [species, most, full] of [['sagebrush', 0.15, 0.3], ['creosote', 0.3, 0.3], ['blackbrush', 0.15, 0.3], ['galleta_dry', 0.45, 0.5]]) test(`${species}: a low sun behind it shines through the leaves and burns no white into them, and it does not glow by itself`, () => grown(species, field => {
    const against = seen(field, 12, true), low = seen(field, 3, true), noon = seen(field, 60, false), dark = seen(field, 60, false, 0);
    // (the leaves of these bushes throw back some 10 to 25 % of the light and let through less than that, dry straw nearly half and a third; a white patch is above 1)
    assert.ok(against.most < most && low.most < most, `against the sun ${against.most.toFixed(3)} at 12 degrees, ${low.most.toFixed(3)} at 3`); assert.ok(against.mean > 0.004, `some light comes through: ${against.mean.toFixed(4)}`);
    assert.ok(noon.mean > 0.08 && noon.mean < full, `${noon.mean.toFixed(3)} in full sun`); assert.ok(noon.mean > against.mean * 0.9, `${against.mean.toFixed(3)} against the sun, ${noon.mean.toFixed(3)} with it`);
    assert.equal(dark.most, 0, 'without light it is black');
}));

test('dry ground has no wet shine toward a low sun; under a film of water it mirrors as before, and snow keeps its own', () => {
    /** the light of level ground toward the sun, seen flat, with and without the rule */
    const look = (rough, {rule = true, snow = 0, ahead = true} = {}) => {
        const material = new T.MeshStandardNodeMaterial({color:new T.Color(0.3, 0.16, 0.1), roughness:rough}); if (rule) groundMirrorsAsGrains(T, material); if (snow) snowShading(T).light(material, {share:T.float(snow), glints:false});
        const side = 16, cpu = new Cpu(), mesh = new T.Mesh(new T.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), material), camera = new T.PerspectiveCamera(4, 1, 0.1, 500), sun = new T.DirectionalLight(0xffffff, Math.PI), high = 10 * Math.PI / 180;
        camera.position.set(0, 1.8, 0); camera.lookAt(0, 0, -14); camera.updateMatrixWorld(true); sun.position.set(0, Math.sin(high), Math.cos(high) * (ahead ? -1 : 1)).multiplyScalar(50); for (const o of [sun, sun.target, mesh]) o.updateMatrixWorld(true); cpu.camera = camera; cpu.wide = cpu.tall = side;
        const into = {d:new Float32Array(side * side * 4), w:side, h:side, c:4, type:T.FloatType}; cpu.mesh(mesh, camera, into, {world:{lit:true, lights:[sun], scene:new T.Scene(), camera}}); return into.d[(8 * side + 8) * 4 + 1];
    };
    const own = 0.16 * Math.sin(10 * Math.PI / 180), dry = look(0.8), smooth = look(0.8, {rule:false}); assert.ok(smooth > own * 8, `the fault: ${(smooth / own).toFixed(1)} times its own colour`);
    // (photographs and measurements of soils: up to two or three times as bright toward a low sun as away from it)
    assert.ok(dry > own * 0.7 && dry < own * 3, `${(dry / own).toFixed(2)} times its own colour toward the sun`); assert.ok(look(0.8, {ahead:false}) < dry * 1.1, 'and no brighter with the sun behind the eye');
    for (const film of [0.1, 0.3]) assert.ok(Math.abs(look(film) / look(film, {rule:false}) - 1) < 1e-3, `a film of water, roughness ${film}`); assert.ok(Math.abs(look(0.92, {snow:1}) / look(0.92, {snow:1, rule:false}) - 1) < 1e-3, 'closed snow');
});
