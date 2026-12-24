import test from 'node:test';
import assert from 'node:assert/strict';
import {bakeDeckPattern} from '../engine/deck_pattern.js';

// the noise of the weather map, in short
const hash = (i, j, s) => { let n = (i * 374761393 + j * 668265263 + s * 2246822519) >>> 0; n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const fbm = (u, v, seed, cells, octaves) => {
    let sum = 0, gain = .5, all = 0;
    for (let o = 0; o < octaves; o++, gain *= .55, cells *= 2) {
        const x = u * cells, y = v * cells, i = Math.floor(x), j = Math.floor(y), s = (t) => t * t * (3 - 2 * t), a = s(x - i), b = s(y - j), at = (p, q) => hash(p % cells, q % cells, seed + o);
        sum += gain * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b); all += gain;
    }
    return Math.min(1, Math.max(0, (sum / all - .5) * 1.9 + .5));
};
const size = 128, made = bakeDeckPattern(fbm, hash, size), at = (x, y) => made[((y + size) % size) * size + (x + size) % size];

test('a deck is mostly cloud, with narrow seams', () => {
    let thin = 0, thick = 0, sum = 0;
    for (const v of made) { assert.ok(v >= 0 && v <= 1.15); sum += v; if (v < .35) thin++; if (v > .7) thick++; }
    assert.ok(sum / made.length > .6 && sum / made.length < .8, `mean ${sum / made.length}`);
    assert.ok(thin / made.length > .03 && thin / made.length < .2, `seams ${thin / made.length}`);
    assert.ok(thick / made.length > .5, `bellies ${thick / made.length}`);
});
test('the pattern repeats without a line', () => {
    let seam = 0, inner = 0;
    for (let k = 0; k < size; k++) for (let n = 0; n < size; n++) {
        const d = Math.abs(at(n, k) - at(n + 1, k)) + Math.abs(at(k, n) - at(k, n + 1));
        if (n === size - 1) seam += d; else inner += d;
    }
    assert.ok(seam / size < inner / (size * (size - 1)) * 1.6);
});
