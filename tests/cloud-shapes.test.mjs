import test from 'node:test';
import assert from 'node:assert/strict';
import {bakeCumulus, bakeLumpVolume} from '../engine/cloud_shapes.js';

const size = 256, layers = 16, tile = 20000, made = bakeCumulus({size, layers, tile}), texel = tile / size, rise = made.ceiling / layers;
// the same decoding as in cloud_volume.js: metres inside a cloud, negative outside
const inside = (x, y, z) => {
    const v = made.body[((y * size) + (z + size) % size) * size + (x + size) % size] / 255;
    return v < .25 ? v * 4 * (made.beyond - made.range) - made.beyond : (v - .625) * made.range / .375;
};

test('cumulus bodies: separate clouds with broad flat bases, and no towers', () => {
    const cover = Array.from({length: layers}, (_, y) => { let n = 0; for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) if (inside(x, y, z) > 0) n++; return n / size ** 2; });
    assert.ok(cover[1] > .2 && cover[1] < .6, `clouds cover ${cover[1]}`);
    for (let y = 3; y < layers; y++) assert.ok(cover[y] <= cover[y - 1] + .01, `wider at layer ${y} than below it`);
    // as tall as wide at the very most: nothing stands 300 m high on less than 150 m
    let thin = 0;
    for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) if (inside(x, 7, z) > 0) {
        let wide = 0; for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (inside(x + dx, 2, z + dz) > 0) wide++;
        if (wide < 6) thin++;
    }
    assert.ok(thin < size ** 2 * .0005, `${thin} thin towers`);
});
test('the distance stored in clear air is never longer than the way to the next cloud', () => {
    // A view ray strides by this number: too short costs a step, too long jumps over a cloud.
    let looked = 0, useful = 0;
    for (let n = 0; n < 3000; n++) {
        const x = (n * 97) % size, z = (n * 61) % size, y = n % layers, free = -inside(x, y, z); if (free <= 0) continue;
        let nearest = Infinity; const reach = Math.ceil(free / texel) + 1, up = Math.ceil(free / rise) + 1;
        for (let dy = -up; dy <= up; dy++) if (y + dy >= 0 && y + dy < layers) for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++)
            if (inside(x + dx, y + dy, z + dz) > 0) nearest = Math.min(nearest, Math.hypot(dx * texel, dy * rise, dz * texel));
        looked++; if (free > 300) useful++;
        assert.ok(free <= nearest + texel * .5, `promised ${free.toFixed(0)} m, a cloud is ${nearest.toFixed(0)} m away`);
    }
    assert.ok(looked > 800 && useful > 60, `${useful} of ${looked} places allow long strides`);
});
test('the tile repeats without a seam, and the map agrees with the bodies', () => {
    let seam = 0, inner = 0, tall = 0, off = 0;
    for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
        const step = Math.abs(inside(x, 3, z) - inside(x + 1, 3, z)); if (x === size - 1) seam += step; else inner += step;
        const top = made.map[(z * size + x) * 4] / 255 * made.ceiling;
        for (let y = 0; y < layers; y++) if (inside(x, y, z) > 4 && (y + .5) * rise > top + rise) off++;
        // (beside a cloud the height falls off over two texels, so that its lumps do not end in a step)
        if (top > 350) { tall++; assert.ok(made.map[(z * size + x) * 4 + 1] / 255 * made.reach <= texel * 2.9, 'heights end within two texels of their cloud'); }
    }
    assert.ok(seam / size < inner / (size * (size - 1)) * 1.6); assert.equal(off, 0); assert.ok(tall > 20);
    const rain = Array.from({length: size * size}, (_, k) => made.map[k * 4 + 3] / 255);
    assert.ok(Math.max(...rain) > .8 && rain.filter((v) => v > .8).length < size * size * .25, 'showers fall from the middle of large clouds only');
});

test('lump volumes repeat without a seam and report the mean they fade to', () => {
    const size = 32, {data, means} = bakeLumpVolume({size, cells: [2, 4, 7], driftCells: 2, seed: 3});
    const at = (x, y, z, c) => data[(((z % size) * size + y % size) * size + x % size) * 4 + c];
    for (let c = 0; c < 4; c++) {
        let sum = 0, seam = 0, inner = 0;
        for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const v = at(x, y, z, c), d = Math.abs(v - at(x + 1, y, z, c)); sum += v;
            if (x === size - 1) seam += d; else inner += d;
        }
        assert.ok(Math.abs(sum / size ** 3 / 255 - means[c]) < (c < 3 ? .004 : .08));
        assert.ok(seam / size ** 2 < inner / (size ** 2 * (size - 1)) * 1.5);
    }
    assert.deepEqual(bakeLumpVolume({size: 16, cells: [2, 3, 4], driftCells: 2, seed: 3}).data,
        bakeLumpVolume({size: 16, cells: [2, 3, 4], driftCells: 2, seed: 3}).data, 'the same clouds on every machine');
});
