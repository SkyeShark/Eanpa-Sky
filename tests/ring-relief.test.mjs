import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { DataUtils } from '../vendor/three/three.core.js';
import { decodeRingHeights, makeRingTile } from '../src/ring_relief.js';

const asset = (name) => new URL(`../assets/ringworld/${name}`, import.meta.url);
const bytes = gunzipSync(await readFile(asset('ring_heights.bin.gz')));
const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const manifest = JSON.parse(await readFile(asset('ring_heights.json')));

test('the heights of the land match their manifest and stay between the sea floor and the peaks', () => {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
    const { width, height, data } = decodeRingHeights(buffer);
    assert.deepEqual([width, height], [manifest.width, manifest.height]);
    let land = 0;
    for (const half of data) {
        const h = DataUtils.fromHalfFloat(half);
        assert.ok(Number.isFinite(h) && h >= 0 && h * manifest.heightMeters - manifest.seaFloorMeters <= manifest.peakMeters + 1);
        if (h * manifest.heightMeters > manifest.seaFloorMeters) land++;
    }
    const share = land / data.length;
    assert.ok(share > 0.25 && share < 0.6 && Math.abs(share - manifest.landShare) < 0.05, `land and sea both: ${share}`);
});

test('the land joins itself around the ring and rises gently enough for its triangles', () => {
    const { width: W, height: H, data } = decodeRingHeights(buffer), at = (x, y) => DataUtils.fromHalfFloat(data[y * W + (x + W) % W]) * manifest.heightMeters;
    const dx = manifest.tileMeters / W, dy = manifest.widthMeters / H, slopes = [];
    for (let y = 1; y < H - 1; y++) for (let x = 0; x < W; x += 3) slopes.push(Math.hypot((at(x + 1, y) - at(x - 1, y)) / (2 * dx), (at(x, y + 1) - at(x, y - 1)) / (2 * dy)));
    slopes.sort((a, b) => a - b);
    assert.ok(slopes.at(-1) < 1.6 && slopes[Math.floor(slopes.length * 0.999)] < 1.1, 'no cliffs of one texel');
    assert.ok(slopes[Math.floor(slopes.length * 0.9)] > 0.15, 'there are mountains');
    let seam = 0, inside = 0;
    for (let y = 0; y < H; y++) { seam += Math.abs(at(0, y) - at(-1, y)); inside += Math.abs(at(W / 2, y) - at(W / 2 - 1, y)); }
    assert.ok(seam < inside * 3 + H * 0.4, 'no step where the picture repeats');
});

test('damaged heights fail before a texture is made', () => {
    assert.throws(() => decodeRingHeights(new ArrayBuffer(8)), /header/);
    assert.throws(() => decodeRingHeights(new ArrayBuffer(16)), /format/);
    assert.throws(() => decodeRingHeights(buffer.slice(0, buffer.byteLength - 1)), /length/);
});

test('the tile of waves and clouds joins on all sides, is level on average and is the same every time', () => {
    const { data, width: n } = makeRingTile(64), again = makeRingTile(64), at = (x, y, c) => data[(((y + n) % n) * n + (x + n) % n) * 4 + c];
    assert.deepEqual(data, again.data);
    for (const c of [0, 1, 2, 3]) {
        let sum = 0, edge = 0, inside = 0;
        for (let i = 0; i < data.length; i += 4) sum += data[i + c];
        assert.ok(Math.abs(sum / (n * n) - 127.5) < (c === 3 ? 45 : 6), 'no slope of its own');
        for (let y = 0; y < n; y++) { edge += Math.abs(at(0, y, c) - at(-1, y, c)); inside += Math.abs(at(n / 2, y, c) - at(n / 2 - 1, y, c)); }
        assert.ok(edge < inside * 2 + n, 'the edges meet');
    }
});
