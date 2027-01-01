import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import './fixtures/real-plants.mjs';          // (module names as the page has them)
import {Cpu} from './fixtures/real-passes.mjs';
const {makeScreenSpaceTrace, worthOf} = await import('../src/screen_space_trace.js');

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

// A ray leaps over blocks of pixels in which nothing stands as near as it runs (src/nearest_blocks.js). What it finds must be the same as
// with every single look, to the last digit, whatever stands there.
const {makeNearestBlocks, AROUND, BLOCK} = await import('../src/nearest_blocks.js');
const yard = (seed, {w = W, h = H, bits = 64, pitch = 0} = {}) => {
    const camera = new T.PerspectiveCamera(55, w / h, 0.18, 60000); camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.updateProjectionMatrix(); const back = camera.projectionMatrix.clone().invert(), v = new T.Vector3(), depth = new Float32Array(w * h), ids = new Float32Array(w * h * 4), [tilt, lean] = [Math.cos(pitch), Math.sin(pitch)], upright = new T.Vector3(0, tilt, -lean);
    let n = seed; const chance = () => (n = (n * 16807) % 2147483647) / 2147483647, boxes = Array.from({length:14}, (_, i) => { const z = 2 + chance() * 40; return {z, x:(chance() - 0.5) * z * 1.6, wide:0.1 + chance() * z * 0.12, high:-1.6 + chance() * z * 0.3, id:i % 3 ? 1 : 5 + i}; });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x; v.set((x + 0.5) / w * 2 - 1, 1 - (y + 0.5) / h * 2, 0.5).applyMatrix4(back); const dx = v.x / -v.z, dy = v.y / -v.z; let z = Infinity, id = 1;
        // rolling ground 1.6 m below the eye, and posts and walls on it. (Or looked at with a pitch, and then it is even: rays run straight up the picture.)
        const down = -(dy * tilt + lean); if (down > 0) { const far = 1.6 / down; if (far < 900) { z = far * (pitch ? 1 : 1 + 0.03 * Math.sin(far * 1.7 + dx * 9)); id = 1; } }
        for (const b of boxes) if (b.z < z && Math.abs(dx * b.z - b.x) < b.wide && dy * b.z > -1.6 && dy * b.z < b.high) { z = b.z; id = b.id; }
        depth[i] = z === Infinity ? 1 : v.set(0, 0, -z).applyMatrix4(camera.projectionMatrix).z; ids[i * 4 + 3] = z === Infinity ? 0 : id;
    }
    const map = (data, format) => Object.assign(new T.DataTexture(data, w, h, format, T.FloatType), {minFilter:T.NearestFilter, magFilter:T.NearestFilter, needsUpdate:true}), cpu = new Cpu({width:w, height:h, bits}), D = T.texture(map(depth, T.RedFormat), T.screenUV), I = T.texture(map(ids, T.RGBAFormat), T.screenUV);
    const near = T.uniform(camera.near), far = T.uniform(camera.far), count = [w, h].map(k => k >> 3), into = new T.RenderTarget(...count, {type:T.HalfFloatType, depthBuffer:false}), blocks = makeNearestBlocks(T, cpu, {depthNode:D, distanceOf:d => T.perspectiveDepthToViewZ(d, near, far).negate(), into});
    blocks.resize(w, h); blocks.render(); const level = T.texture(into.texture), nearestIn = {count:blocks.count, around:blocks.around, of:b => T.textureLoad(level, T.ivec2(b)).rgb};
    const rays = (leaps, rough, rows = null, columns = [0, w]) => {
        const looks = T.float(0).toVar(), projection = T.uniform(camera.projectionMatrix), inverse = T.uniform(back), one = k => T.uniform(k), counted = T.property('float', 'looksOfThisRay');
        const trace = makeScreenSpaceTrace({depthNode:D, objectIdNode:T.sample(uv => I.sample(uv).a), sampleRadiance:T.Fn(([uv, lod]) => T.vec4(uv, lod, 1)), camera, projection, projectionInverse:inverse, near, far, maxDistance:one(32), thickness:one(0.15), quality:one(1), nearestIn:leaps ? nearestIn : null, counted});
        const at = T.getViewPosition(T.screenUV, D.r, inverse), up = T.uniform(upright), material = new T.NodeMaterial();
        material.fragmentNode = T.Fn(() => { counted.assign(0); const hit = T.vec4(0).toVar(); T.If(D.r.lessThan(0.99999), () => { const p = at.toVar(), id = I.a.toVar(), side = T.select(id.greaterThan(4.5), T.vec3(0.2, 0.1, 1), up).normalize(); hit.assign(trace(p, p.normalize().reflect(side), side, id, T.float(rough))); }); return T.vec4(hit.xy, hit.a, counted); })();
        const target = new T.RenderTarget(w, h, {type:T.FloatType, depthBuffer:false}), quad = new T.QuadMesh(material); if (rows) target.viewport.set(columns[0], rows[0], columns[1], rows[1]); cpu.setRenderTarget(target); quad.render(cpu); return cpu.picture(target.texture).d;
    };
    return {rays, depth, blocks, cpu, near:camera.near, far:camera.far, near3:cpu.picture(into.texture).d, count, w, h};
};

test('the nearest thing of a block and of what lies around it is never farther than any pixel there, and hardly nearer', () => {
    const {depth, near3, count, w, h, near, far} = yard(77), z = d => near * far / (far - d * (far - near));
    for (let by = 0; by < count[1]; by++) for (let bx = 0; bx < count[0]; bx++) AROUND.forEach((reach, k) => {
        let least = Infinity, wide = Infinity; const px = [w / count[0], h / count[1]];
        for (let y = Math.max(0, Math.floor((by - reach) * px[1]) - 2); y < Math.min(h, Math.ceil((by + reach + 1) * px[1]) + 2); y++) for (let x = Math.max(0, Math.floor((bx - reach) * px[0]) - 2); x < Math.min(w, Math.ceil((bx + reach + 1) * px[0]) + 2); x++) { const m = z(depth[y * w + x]); wide = Math.min(wide, m); if (x + 1 > (bx - reach) * px[0] && x < (bx + reach + 1) * px[0] && y + 1 > (by - reach) * px[1] && y < (by + reach + 1) * px[1]) least = Math.min(least, m); }
        const says = near3[(by * count[0] + bx) * 4 + k]; assert.ok(says <= least, `block ${bx} ${by}, ${reach} around: ${says} of ${least} m`); assert.ok(says >= Math.min(65000, wide) * 0.998, `block ${bx} ${by}, ${reach} around: ${says}, and the nearest is ${wide} m`);
    });
});

test('a ray that leaps over empty air finds the same as one that looks everywhere, in a fraction of the looks', () => {
    const count = (seed, size, rough, rows = null) => {
        const {rays, w, h} = yard(seed, size), a = rays(false, rough, rows), b = rays(true, rough, rows), sum = {every:0, leapt:0, hits:0}, [top, tall] = rows ?? [0, h];
        for (let i = top * w; i < (top + tall) * w; i++) { for (let k = 0; k < 3; k++) if (a[i * 4 + k] !== b[i * 4 + k]) assert.fail(`yard ${seed}, roughness ${rough}, pixel ${i % w} ${Math.floor(i / w)}: ${b.slice(i * 4, i * 4 + 3)} and not ${a.slice(i * 4, i * 4 + 3)}`); sum.every += a[i * 4 + 3]; sum.leapt += b[i * 4 + 3]; if (a[i * 4 + 2] > 0) sum.hits++; }
        return sum;
    };
    let hits = 0, share = 0; for (const [seed, size] of [[3, {}], [1234, {}], [99, {w:200, h:117}]]) for (const rough of [0.02, 0.5]) { const c = count(seed, size, rough); hits += c.hits; share = Math.max(share, c.leapt / c.every); }
    assert.ok(hits > 3000, `${hits} rays met something`); assert.ok(share < 0.65, `a small picture: ${(100 * share).toFixed(0)} % of the looks`);
    // (the larger the picture, the more a ray has to leap over)
    for (const row of [620, 860]) { const {every, leapt} = count(3, {w:1920, h:1080}, 0.5, [row, 1]); assert.ok(leapt < every * 0.5, `row ${row} of a large one: ${(100 * leapt / every).toFixed(0)} % of the looks`); }
});

// In a window whose sides are no multiple of 8 the edges of the blocks lie at fractions of a pixel. With the numbers of a card, 32 bits, a ray that runs
// up the picture right beside such an edge once crept along it without end, and the card hung.
test('with the numbers of a card every ray comes to its end, also beside the edge of a block, and finds the same', () => {
    for (const [w, column] of [[1361, 668], [1121, 548]]) {
        const {rays, h} = yard(5, {w, h:767, bits:32, pitch:-0.002}), rows = [Math.floor(h * 0.52), Math.floor(h * 0.46)], columns = [column, 10], a = rays(false, 0.05, rows, columns), b = rays(true, 0.05, rows, columns); let every = 0, most = 0, other = 0;
        for (let y = rows[0]; y < rows[0] + rows[1]; y++) for (let x = column; x < column + 10; x++) { const i = (y * w + x) * 4; if (a[i + 3] > 0) every++; most = Math.max(most, b[i + 3]); if ([0, 1, 2].some(k => a[i + k] !== b[i + k])) other++; }
        assert.ok(every > 3000, `${w}: ${every} rays`); assert.equal(other, 0, `${w}: as with every look`); assert.ok(most < 128, `${w}: ${most} looks at most`);
    }
});

// A ray is sent only if what it finds can be seen in the end. (What a surface throws back of the light around it, worked out as it is defined: the mean over its small facets.)
const thrownBack = (f0, rough, facing) => {
    const a = rough * rough, k = a / 2, view = [Math.sqrt(1 - facing * facing), 0, facing], n = 4096; let sum = 0;
    for (let i = 0; i < n; i++) { let bits = i, y = 0, f = 0.5; while (bits) { if (bits & 1) y += f; bits >>= 1; f /= 2; } const phi = 2 * Math.PI * (i + 0.5) / n, c = Math.sqrt((1 - y) / (1 + (a * a - 1) * y)), s = Math.sqrt(1 - c * c), h = [s * Math.cos(phi), s * Math.sin(phi), c], vh = Math.max(0, view[0] * h[0] + view[2] * h[2]), nl = 2 * vh * h[2] - view[2]; if (nl <= 0) continue; const g = facing / (facing * (1 - k) + k) * nl / (nl * (1 - k) + k); sum += (f0 + (1 - f0) * (1 - vh) ** 5) * g * vh / (c * facing); }
    return sum / n;
};
test('what a ray could change is known before it is sent: wet ground, polished things and metal send theirs, dry ground none', () => {
    const material = new T.NodeMaterial(), W1 = 21, H1 = 9, target = new T.RenderTarget(W1, H1, {type:T.FloatType, depthBuffer:false}), cpu = new Cpu({width:W1, height:H1}), f0 = T.uniform(0.04), facing = T.screenCoordinate.y.div(H1), rough = T.screenCoordinate.x.sub(0.5).div(W1 - 1);
    material.fragmentNode = T.vec4(worthOf(f0, rough, facing), 0, 0, 1); const quad = new T.QuadMesh(material), worth = () => { cpu.setRenderTarget(target); quad.render(cpu); const {d} = cpu.picture(target.texture); return (r, v) => d[(v * W1 + Math.round(r * (W1 - 1))) * 4]; }, SENT = 0.003;
    for (const metal of [0.04, 0.6]) {
        f0.value = metal; const at = worth();
        for (let v = 1; v < H1; v++) for (const r of [0.1, 0.3, 0.5, 0.65, 0.7, 0.75]) { const believed = 1 - ((x) => x * x * (3 - 2 * x))(Math.min(1, Math.max(0, (r - 0.55) / 0.25))), true1 = thrownBack(metal, r, (v + 0.5) / H1) * believed; /* (rather too much than too little) */ assert.ok(at(r, v) > true1 * 0.75 - 0.001 && at(r, v) < true1 * 1.4 + 0.01, `f0 ${metal}, roughness ${r}, facing ${((v + 0.5) / H1).toFixed(2)}: ${at(r, v).toFixed(4)}, and it is ${true1.toFixed(4)}`); }
        for (let v = 0; v < H1; v++) { assert.ok(at(0.3, v) > SENT && at(0.6, v) > SENT, 'wet ground and worn paint'); assert.ok(metal < 0.1 ? at(0.8, v) < SENT : at(0.75, v) > SENT, metal < 0.1 ? 'dry sand' : 'rough metal'); }
    }
});
