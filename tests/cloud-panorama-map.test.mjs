import test from 'node:test';
import assert from 'node:assert/strict';
import {panoramaUV, panoramaDirection, panoramaPixel} from '../engine/cloud_panorama_map.js';

// The two shader functions, run on plain numbers.
const value = v => v instanceof N ? v.v : v;
class N {
    constructor(v) { this.v = v; }
    add(o) { return new N(this.v + value(o)); } sub(o) { return new N(this.v - value(o)); }
    mul(o) { return new N(this.v * value(o)); } div(o) { return new N(this.v / value(o)); }
    max(o) { return new N(Math.max(this.v, value(o))); } oneMinus() { return new N(1 - this.v); }
    clamp(a = 0, b = 1) { return new N(Math.min(b, Math.max(a, this.v))); }
}
const T = {asin: a => new N(Math.asin(a.v)), atan: (a, b) => new N(Math.atan2(a.v, b.v)), pow: (a, b) => new N(a.v ** value(b)),
    sin: a => new N(Math.sin(a.v)), cos: a => new N(Math.cos(a.v)), vec2: (x, y) => ({x, y}), vec3: (x, y, z) => ({x, y, z})};
const degrees = Math.PI / 180;
const look = (azimuth, elevation) => T.vec3(...[Math.cos(elevation * degrees) * Math.cos(azimuth * degrees), Math.sin(elevation * degrees),
    Math.cos(elevation * degrees) * Math.sin(azimuth * degrees)].map(v => new N(v)));

test('every direction above the horizon comes back from the panorama unchanged', () => {
    for (let azimuth = -175; azimuth < 180; azimuth += 25) for (const elevation of [0, .5, 2, 7, 20, 45, 70, 89]) {
        const from = look(azimuth, elevation), back = panoramaDirection(T, panoramaUV(T, from));
        for (const axis of 'xyz') assert.ok(Math.abs(from[axis].v - back[axis].v) < 1e-4, `${azimuth}/${elevation} ${axis}`);
    }
});
test('rows are finest near the horizon, and the stated pixel is no finer than the real ones there', () => {
    const height = 640, rowAt = elevation => panoramaUV(T, look(0, elevation)).y.v * height;
    const near = rowAt(4) - rowAt(5), high = rowAt(60) - rowAt(61);
    assert.ok(near > high * 1.5); assert.ok(near > 9, `${near} rows a degree near the horizon`);
    assert.ok(panoramaPixel(4096, height) >= degrees / near);
    assert.ok(rowAt(0) < height && rowAt(90) >= 0);
});
