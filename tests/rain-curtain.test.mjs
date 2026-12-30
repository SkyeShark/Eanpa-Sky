import test from 'node:test';
import assert from 'node:assert/strict';
import {numberSky, luminance, Num} from './fixtures/number-sky.mjs';
import {THREE, makeWorld} from './fixtures/real-shaders.mjs';

// The storm that rolls in brings its rain along, seen from kilometres away: a slate curtain with shafts and gaps, in
// front of the sky and of the land alike.
const mean = v => v.reduce((a, b) => a + b, 0) / v.length, uneven = v => { const m = mean(v); return Math.sqrt(mean(v.map(x => (x - m) ** 2))) / m; };
const storm = metres => ({weather, camera, step}) => { weather.setWeather('stormfront', 1); weather.stormFront.clear(); weather.stormFront.start(camera, {distance:metres, heading:1}); weather.stormFront.pace = 0; step(0.1, 120); };
const TOWARD = 180 / Math.PI;

test('below a coming storm it is as dark as its base, down to the horizon, and no even haze', async () => {
    const {see} = await numberSky(storm(4500)), band = up => Array.from({length:60}, (_, i) => luminance(see(TOWARD - 30 + i, up)));
    const base = mean(band(8)), rain = [1, 2, 3, 4].map(band);
    // (before a curtain hung there, the light tripled from the base to the horizon)
    assert.ok(mean(rain.map(mean)) < base * 1.9, `rain ${mean(rain.map(mean)).toFixed(3)}, base ${base.toFixed(3)}`);
    assert.ok(mean(rain.map(uneven)) > 0.18, `shafts and gaps differ by ${uneven(rain[2]).toFixed(2)} only`);
});

test('land beyond the line fades into the same curtain, land in front of it is free', async () => {
    const {numberMist:mist, org, way, weather, copy, see} = await numberSky(storm(4500)), before = metres => Array.from({length:40}, (_, i) => mist.rainBefore(org, way(TOWARD - 20 + i, 0.3), new Num(metres)));
    assert.ok(before(3000).every(it => it.cover.v < 0.02), 'three kilometres off, before the storm');
    const far = before(14000); assert.ok(mean(far.map(it => it.cover.v)) > 0.5, 'far behind its line');
    // where the curtain is dense, a hill has the light of the sky's rain beside it
    const thick = far.map((it, i) => [it, luminance(see(TOWARD - 20 + i, 0.6))]).filter(([it]) => it.cover.v > 0.9);
    assert.ok(thick.length > 3); for (const [it, sky] of thick) assert.ok(Math.abs(luminance(it.color.d) / sky - 1) < 0.45, `land ${luminance(it.color.d).toFixed(3)}, sky ${sky.toFixed(3)}`);
    // without a storm there is none anywhere
    weather.setWeather('fair', 1); weather.stormFront.clear(); weather.update(100, null); copy(); assert.ok(before(14000).every(it => it.cover.v === 0));
});

test('it takes the light of its world: slate on the Earth, rust under a red star', async () => {
    const tint = async kind => { const {numberMist:mist, org, way} = await numberSky(storm(3500), {kind}), c = [0, 1, 2].map(k => mean(Array.from({length:20}, (_, i) => mist.rainBefore(org, way(TOWARD - 20 + i * 2, 3), new Num(14000)).color.d[k]))); return c[0] / c[2]; };
    const earth = await tint('earth'), star = await tint('shieldworld'); assert.ok(earth < 0.8, `red to blue on the Earth: ${earth.toFixed(2)}`); assert.ok(star > 1.2, `in Shieldworld: ${star.toFixed(2)}`);
});

test('on a ring it stands between the land that rises before it, its base and the edge of the band', async () => {
    const {see, numberMist:mist} = await numberSky(storm(800), {kind:'ringworld'}), on = mist.uniforms.curtain.value.w; assert.ok(on > 0.9);
    // light with it against light without it
    const share = (yaw, up) => { const with_ = Array.from({length:12}, (_, i) => luminance(see(yaw - 11 + i * 2, up))); mist.uniforms.curtain.value.w = 0; const without = Array.from({length:12}, (_, i) => luminance(see(yaw - 11 + i * 2, up))); mist.uniforms.curtain.value.w = on; return mean(with_) / mean(without); };
    assert.ok(Math.abs(share(90, 3) - 1) < 1e-6, 'three degrees up there is land in front of the storm'); assert.ok(share(90, 11) < 0.97, `below the deck it is darker: ${share(90, 11).toFixed(3)}`);
    assert.ok(Math.abs(share(0, 11) - 1) < 0.01, 'and beyond the wall of the band no rain falls');
});

test('every material of a scene asks for it, without a texture of its own', async () => {
    const w = await makeWorld('earth'), T = THREE, material = new T.MeshStandardNodeMaterial(), renderer = new T.WebGPURenderer(), {backend} = renderer;
    renderer.hasFeature = backend.hasFeature = () => true; backend.device = {limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728}};
    const count = fogNode => { const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material), builder = backend.createNodeBuilder(mesh, renderer); Object.assign(builder, {scene:w.scene, camera:w.camera, material, clippingContext:null, fogNode, environmentNode:null, lightsNode:null}); builder.context.material = material; builder.build(); return [(builder.fragmentShader.match(/texture_2d|texture_3d/g) ?? []).length, builder.fragmentShader.length]; };
    const [bare, length] = count(null), [fogged, longer] = count(w.weather.mist.fogNode({color:new T.Color(1, 1, 1), density:T.float(1e-4)}));
    assert.equal(fogged, bare); assert.ok(longer > length); w.dispose();
});
