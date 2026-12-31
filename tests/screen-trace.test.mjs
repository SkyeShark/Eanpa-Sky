import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import './fixtures/real-plants.mjs';          // (module names as the page has them)
import {Cpu} from './fixtures/real-passes.mjs';
const {makeScreenSpaceTrace} = await import('../src/screen_space_trace.js');

// Rays on the screen, computed on numbers: a wide floor of bumpy metal, and on it a dark box before an open sky.
const W = 240, H = 135;
const scene = (rough, bumps) => {
    const camera = new T.PerspectiveCamera(50, W / H, 0.1, 100); camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.updateProjectionMatrix(); const back = camera.projectionMatrix.clone().invert(), v = new T.Vector3(), depth = new Float32Array(W * H), ids = new Float32Array(W * H * 4), bump = new Float32Array(W * H * 4); let seed = 7; const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; v.set((x + 0.5) / W * 2 - 1, 1 - (y + 0.5) / H * 2, 0.5).applyMatrix4(back); const [dx, dy] = [v.x / -v.z, v.y / -v.z]; let z = Infinity, id = 0;
        // the floor 1.2 m below the eye, the front of the box 6 m away, 2 m wide and 3 m high
        if (dy < 0 && 1.2 / -dy < 60) { z = 1.2 / -dy; id = 1; } if (z > 6 && Math.abs(dx * 6) < 1 && dy * 6 > -1.2 && dy * 6 < 1.8) { z = 6; id = 3; }
        depth[i] = z === Infinity ? 1 : v.set(0, 0, -z).applyMatrix4(camera.projectionMatrix).z; ids[i * 4 + 3] = id; bump.set([chance() * bumps, chance() * bumps, 0, 1], i * 4);
    }
    const map = (data, format) => { const t = new T.DataTexture(data, W, H, format, T.FloatType); t.minFilter = t.magFilter = T.NearestFilter; t.needsUpdate = true; return t; }, D = T.texture(map(depth, T.RedFormat), T.screenUV), I = T.texture(map(ids, T.RGBAFormat), T.screenUV), B = T.texture(map(bump, T.RGBAFormat), T.screenUV);
    const projection = T.uniform(camera.projectionMatrix), inverse = T.uniform(back), one = (n) => T.uniform(n), trace = makeScreenSpaceTrace({depthNode:D, objectIdNode:T.sample(uv => I.sample(uv).a), sampleRadiance:T.Fn(([uv]) => T.vec4(uv, 0, 1)), hitNormalNode:T.sample(() => T.vec3(0, 0, 1)), camera, projection, projectionInverse:inverse, near:one(0.1), far:one(100), maxDistance:one(32), thickness:one(0.15), quality:one(1)});
    const at = T.getViewPosition(T.screenUV, D.r, inverse), n = T.vec3(B.r, 1, B.g).normalize(), up = T.vec3(0, 1, 0), material = new T.NodeMaterial(); material.fragmentNode = T.select(I.a.lessThan(1.5).and(D.r.lessThan(0.99999)), trace(at, at.normalize().reflect(n), up, float1(1), T.float(rough)), T.vec4(0)); return {material, ids};
};
const float1 = v => T.float(v);
const confidence = (rough, bumps) => {
    const {material, ids} = scene(rough, bumps), target = new T.RenderTarget(W, H, {type:T.FloatType, depthBuffer:false}), cpu = new Cpu({width:W, height:H}), quad = new T.QuadMesh(material); cpu.setRenderTarget(target); quad.render(cpu); const p = cpu.picture(target.texture, target); return {at:(x, y) => p.d[(y * W + x) * p.c + 3], floor:(x, y) => ids[(y * W + x) * 4 + 3] === 1};
};
/** Along every row that crosses the image of the box: how much more goes up and down than one clean way in and one out would take. 0: a clean edge, however soft. */
const torn = ({at, floor}) => { let extra = 0, rows = 0; for (let y = 92; y < H - 2; y++) { let sum = 0, most = 0, whole = true; for (let x = 2; x < W - 3; x++) { if (!floor(x, y)) { whole = false; break; } sum += Math.abs(at(x, y) - at(x + 1, y)); most = Math.max(most, at(x, y)); } if (whole && most > 0.5) { extra += sum / (2 * most) - 1; rows++; } } return {torn:extra / rows, rows}; };

test('a smooth floor shows the box whole, and ends at its outline', () => {
    const c = confidence(0.02, 0); let whole = 0; for (let y = 80; y < 130; y++) if (c.floor(W / 2, y)) whole = Math.max(whole, c.at(W / 2, y)); assert.ok(whole > 0.95, `${whole}`); assert.equal(c.at(10, 100), 0, 'beside it there is only sky'); const {torn:now, rows} = torn(c); assert.ok(rows > 20 && now < 0.05, `${rows} rows, ${now}`);
});

test('on rough, bumpy metal the image of a thing fades over its outline instead of being torn there', () => {
    const c = confidence(0.42, 0.24), {torn:now, rows} = torn(c); let whole = 0; for (let y = 80; y < 130; y++) whole = Math.max(whole, c.at(W / 2, y)); assert.ok(whole > 0.8, `in its middle the box is still there: ${whole}`); assert.ok(rows > 20); assert.ok(now < 0.4, `it goes ${now.toFixed(2)} times as often up and down as it should`);
});
