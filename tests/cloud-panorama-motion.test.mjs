import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as Real, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {T, Vec, pictures} from './fixtures/shader-numbers.mjs';
import {makeCachedCloudDisplay} from '../engine/cached_cloud_display.js';
import {panoramaDirection} from '../engine/cloud_panorama_map.js';

// The Performance setting shows a picture of the clouds that is up to some twenty seconds old and moves it along with the wind. Here a field of simple
// clouds, whose true look is known at every moment, is captured once; then the wind blows, and the real display code shows it.
const WIDE = 2048, HIGH = 1024, EYE = [0, 1.8, 0];
const field = (base, tall, many) => {
    let seed = 11; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, balls = [];
    for (let i = 0; i < many; i++) { const a = rnd() * Math.PI * 2, far = 500 + 7000 * Math.sqrt(rnd()), size = (90 + 330 * rnd() ** 2) * tall; for (let k = 5 + Math.floor(rnd() * 7); k > 0; k--) { const r = size * (0.35 + 0.65 * rnd()); balls.push([Math.cos(a) * far + (rnd() - 0.5) * size * 3.4, base + r * 0.5 + rnd() * size * 1.5, Math.sin(a) * far + (rnd() - 0.5) * size * 2.4, r]); } }
    // (only what stands in the direction of a ray is asked)
    const BINS = 256, turn = Math.PI * 2, kept = new Map(), bins = shift => { let all = kept.get(shift[0]); if (all) return all; kept.set(shift[0], all = Array.from({length:BINS}, () => [])); for (const b of balls) { const x = b[0] + shift[0] - EYE[0], z = b[2] + shift[1] - EYE[2], far = Math.hypot(x, z), a = Math.atan2(z, x), w = far > b[3] * 1.02 ? Math.asin(b[3] / far) : Math.PI, first = Math.floor((a - w) / turn * BINS) - 1, last = Math.min(Math.ceil((a + w) / turn * BINS) + 1, first + BINS - 1); for (let k = first; k <= last; k++) all[((k % BINS) + BINS) % BINS].push(b); } return all; };
    /** colour and cover (the first times the second), and kilometres times cover, along a ray, the field drifted by `shift` */
    return (d, shift) => {
        const hits = []; for (const [x, y, z, r] of bins(shift)[((Math.floor(Math.atan2(d[2], d[0]) / turn * BINS) % BINS) + BINS) % BINS]) { const cx = x + shift[0] - EYE[0], cy = y - EYE[1], cz = z + shift[1] - EYE[2], b = cx * d[0] + cy * d[1] + cz * d[2]; if (b < 0) continue; const h2 = cx * cx + cy * cy + cz * cz - b * b; if (h2 < r * r) { const half = Math.sqrt(r * r - h2); hits.push([b - half, half, (EYE[1] + d[1] * (b - half) - y) / r]); } }
        hits.sort((p, q) => p[0] - q[0]); let through = 1, c = 0, km = 0; for (const [t, half, up] of hits) { const a = through * (1 - Math.exp(-((2 * half) ** 1.5) / 5000)); c += a * (0.65 + 0.3 * up); km += a * t / 1000; through -= a; } return [c, 1 - through, km];
    };
};
const nothing = () => {}, uniformsOf = T => { const u = {}, V = (x, y = x, z = x) => new Real.Vector3(x, y, z); for (const [n, v] of Object.entries({cloudDisplacement:V(0), stretch:V(1), cloudLightColor:V(1), cloudAmbSky:V(0.2), cloudAmbGround:V(0.1), cloudLightDir:V(0.5, 0.75, 0.43), lightningStrike:new Real.Vector4(), lightningFlashColor:V(0),
    time:0, finalMul:0.24, wispOn:0, stormCanopy:0, cloudWeatherGrey:0, wispOpacity:0, cloudSunK:1, lightK:1, cloudRadiance:1, cloudRadianceScale:1, fadeDist:26000, cloudStart:1050, cloudHeight:620, cellK:1, solarSkyVisibility:1})) u[n] = T.uniform(v); return u; };
const displayOf = (T, u) => {
    const own = {xr:{enabled:false}, backend:{device:{queue:{onSubmittedWorkDone:async () => {}}}}, compileAsync:async () => {}}, renderer = new Proxy(own, {get:(t, k) => (k in t ? t[k] : nothing), set:(t, k, v) => { t[k] = v; return true; }});
    return makeCachedCloudDisplay(Object.assign(Object.create(T), {RendererUtils:{saveRendererState:() => ({}), restoreRendererState:nothing}}), renderer, {uniforms:u, cloudUnit:1, createCloudCaptureMaterial:() => ({material:new T.NodeMaterial(), snapshot:{capture:nothing, dispose:nothing}})}, {getWorldPosition:v => v.set(...EYE)}, {width:WIDE, height:HIGH, bands:32});
};
/** a picture read between its texels, worked out where it is asked for */
const between = (w, h, texel) => { const kept = new Map(), at = (i, j) => { i = ((i % w) + w) % w; j = Math.max(0, Math.min(h - 1, j)); const k = j * w + i; let v = kept.get(k); if (!v) kept.set(k, v = texel((i + 0.5) / w, (j + 0.5) / h)); return v; };
    return (u, v) => { const x = u * w - 0.5, y = v * h - 0.5, i = Math.floor(x), j = Math.floor(y), p = x - i, q = y - j, [A, B, C, D] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)]; return A.map((a, k) => (a * (1 - p) + B[k] * p) * (1 - q) + (C[k] * (1 - p) + D[k] * p) * q); }; };

test('clouds that drift between two pictures of the Performance setting keep their outlines: no hard cuts, no slivers beside them, at any height and overhead', async () => {
    for (const [base, tall, many, pitch, most] of [[2400, 2, 80, 24, 1.1], [1700, 2, 170, 88, 2.4]]) {
        const truth = field(base, tall, many), u = uniformsOf(T), display = displayOf(T, u), picture = between(WIDE, HIGH, (a, b) => truth(panoramaDirection(T, new Vec([a, b])).d, [0, 0]));
        for (const r of display.records) { pictures.set(r.target.texture, (a, b) => { const [c, cover] = picture(a, b); return [c, c, c, cover]; }); pictures.set(r.target.textures[1], (a, b) => [picture(a, b)[2], 0, 0, 1]); }
        await display.ensureReady(); const shot = display.records.find(r => Number.isFinite(r.time)); display.taken.altitude.value = shot.altitude; display.taken.y.value = EYE[1]; display.taken.picture.value = shot.target.texture; display.taken.distance.value = shot.target.textures[1];
        const spread = between(256, 128, (a, b) => [display.spread(new Vec([a, b])).v, 0, 0, 1]); for (const r of display.records) pictures.set(r.depths.texture, spread);
        // overhead all directions are one: there the distances must not differ around the circle, or a star would show
        const top = [0, 0.13, 0.37, 0.5, 0.82].map(a => display.spread(new Vec([a, 0])).v); assert.ok(Math.max(...top) - Math.min(...top) < 0.02, `overhead ${top.map(v => v.toFixed(3))}`);
        const seconds = 18, shift = [12 * seconds * 0.94, 12 * seconds * 0.34]; u.cloudDisplacement.value.set(shift[0], 0, shift[1]); u.time.value = seconds;
        const W = 110, H = 62, f = Math.tan(Math.PI / 6), a = pitch * Math.PI / 180; let off = 0, n = 0, wrong = 0;
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = ((i + 0.5) / W * 2 - 1) * f * W / H, y = (1 - (j + 0.5) / H * 2) * f, d = [x, y * Math.cos(a) + Math.sin(a), y * Math.sin(a) - Math.cos(a)], l = Math.hypot(...d); if (d[1] / l < 0.02) continue; const ray = d.map(v => v / l), [, cover] = truth(ray, shift), e = Math.abs(display.sample(new Vec(ray), new Vec(EYE), false).d[3] - cover); off += e; if (e > 0.5) wrong++; n++; }
        assert.ok(off / n * 100 < most, `base ${base} m, ${pitch} degrees up: the cover is off by ${(off / n * 100).toFixed(2)} % on the mean`); assert.ok(wrong / n < 0.012, `${(wrong / n * 100).toFixed(2)} % of the picture is cloud where there is none, or the other way round`);
    }
});

test('the pass that spreads the distances is a shader that builds, reads two pictures and nothing before it is written', async () => {
    const w = await makeWorld('earth'), display = displayOf(Real, uniformsOf(Real)), material = new Real.NodeMaterial(); material.fragmentNode = Real.Fn(() => Real.vec4(display.spread(Real.uv()), 0, 0, 1))(); material.vertexNode = Real.vec4(Real.positionGeometry, 1);
    const shader = shaderOf(w, new Real.Mesh(new Real.PlaneGeometry(2, 2), material)); assert.deepEqual(faults({spread:shader}), []); assert.equal(new Set(shader.fragment.match(/var \w+ : texture_2d<f32>/g)).size, 2); w.dispose();
});
