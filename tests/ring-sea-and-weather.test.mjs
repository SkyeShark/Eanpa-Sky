import assert from 'node:assert/strict';
import test from 'node:test';
import { T, Vec, num } from './fixtures/shader-numbers.mjs';
import { makeRingTile } from '../src/ring_relief.js';
import { makeRingSwell, RING_SWELL } from '../engine/ring_swell.js';
import { makeRingCloudField, ringLowsAt, ringLightningAt, RING_DRIFT } from '../engine/ring_cloud_field.js';

// ---- the sea
const LONG = 4096, WIDE = 966, W = 400, H = 96, SHORE = 0.35, k0 = Math.PI * 2 / RING_SWELL.length;
/** The swell before a coast: height(x, y) in metres above the waterline of the picture's code, negative below it. */
const swellBefore = (height) => {
    const from = { width: 800, height: 192 }, code = (x, y) => Math.max(0, Math.min(1, SHORE + height((x + 0.5) / 800 * LONG, (y + 0.5) / 192 * WIDE)));
    const s = makeRingSwell(code, from, { long: LONG, wide: WIDE, width: W, height: H }), dx = LONG / W, dy = WIDE / H, at = (a, x, y) => a[Math.round(y / dy - 0.5) * W + Math.round(x / dx - 0.5)];
    return { arrives: (x, y) => at(s.arrives, x, y),
        /** the wave there: its course (radians from +z toward +x) and its length in metres */
        wave: (x, y) => {
            const a = k0 * Math.cos(RING_SWELL.course) + (at(s.behind, x + dx, y) - at(s.behind, x - dx, y)) / (2 * dx), b = k0 * Math.sin(RING_SWELL.course) + (at(s.behind, x, y + dy) - at(s.behind, x, y - dy)) / (2 * dy);
            return { course: Math.atan2(b, a), length: Math.PI * 2 / Math.hypot(a, b) };
        } };
};

test('on open water the swell runs as told, and before a coast its crests turn toward it and move closer together', () => {
    // A straight coast along the ring, at 760 m across, with a shelf of 240 m before it: the swell comes in at a slant.
    const sea = swellBefore((x, y) => (y - 760) / 240 * SHORE), open = sea.wave(2000, 200), shelf = sea.wave(2000, 690), beach = sea.wave(2000, 735), toCoast = Math.PI / 2;
    assert.ok(Math.abs(open.course - RING_SWELL.course) < 0.03 && Math.abs(open.length - RING_SWELL.length) < 2, `open water: ${open.course} ${open.length}`);
    assert.ok(Math.abs(shelf.course - toCoast) < Math.abs(open.course - toCoast) * 0.8, `on the shelf it has turned: ${shelf.course}`);
    assert.ok(Math.abs(beach.course - toCoast) < Math.abs(open.course - toCoast) * 0.6, `on the beach nearly all the way: ${beach.course}`);
    assert.ok(beach.length < shelf.length && shelf.length < open.length * 0.85, `closer together: ${open.length} ${shelf.length} ${beach.length}`);
});

test('behind an island the sea is calm, beside and before it the swell arrives', () => {
    const X = 2000, Y = 420, away = (x, y) => Math.hypot(x - X, y - Y), sea = swellBefore((x, y) => Math.max(-SHORE, (110 - away(x, y)) / 60 * SHORE));
    const along = (metres) => [X + Math.cos(RING_SWELL.course) * metres, Y + Math.sin(RING_SWELL.course) * metres];
    assert.ok(sea.arrives(...along(-260)) > 0.98, 'before it');
    assert.ok(sea.arrives(...along(170)) < 0.5, 'right behind it');
    assert.ok(sea.arrives(...along(420)) > sea.arrives(...along(170)), 'the calm fills up again');
    assert.ok(sea.arrives(X + 700, Y) > 0.9 && sea.arrives(X - 1500, 800) > 0.98, 'far beside it');
});

// ---- the weather
const CLIMATES = [{ at: 0, reach: 0.062, dry: 1, cold: -0.1 }, { at: 0.185, reach: 0.06, dry: 0, cold: 0.62 }, { at: -0.335, reach: 0.045, dry: 0.75, cold: 0 }, { at: 0.5, reach: 0.07, dry: 0.85, cold: 0 }];
const tile = makeRingTile(64), billow = (u, v) => { const n = 64, x = ((Math.floor(u * n) % n) + n) % n, y = ((Math.floor(v * n) % n) + n) % n; return tile.data[(y * n + x) * 4 + 3] / 255; };
const weatherAt = (t, cover) => {
    const u = { displacement: T.uniform(new T.Vector2(RING_DRIFT * t / 29657, 0)), cover: T.uniform(cover), dens: T.uniform(1) };
    const field = makeRingCloudField(T, u, T.uniform(t), { climates: CLIMATES }); field.update(t);
    return { field, drift: u.displacement.value.x };
};
/** The share of the ring under clouds, from where the sheet begins (2.5 km away, over the viewer hang other clouds), and by tenths of the whole ring. */
const covered = (t, cover, long = 240, wide = 8) => {
    const { field, drift } = weatherAt(t, cover), tenths = new Array(10).fill(0); let all = 0, places = 0;
    for (let i = 0; i < long; i++) for (let j = 0; j < wide; j++) {
        const x = (i + 0.5) / long, y = (j + 0.5) / wide, at = x - 0.25, deep = num(field.weather(new Vec([at, y])).y), heaps = billow((at - drift) * 41, y * 1.31) * 0.62 + billow((at - drift + 0.0031) * 97, (y + 0.37) * 3.17) * 0.38;
        const cloudy = deep + (heaps - 0.59) * 0.55 > 0.03; if (cloudy) tenths[Math.floor(x * 10)]++;
        if (x > 0.08 && x < 0.92) { places++; all += cloudy; }
    }
    return { all: all / places, tenths: tenths.map((n) => n / (long * wide / 10)) };
};

test('the far side has its own weather: a fifth to a half of the ring lies under clouds, on a clear day here as in a storm', () => {
    for (const t of [40, 400, 1500, 5000]) {
        const clear = covered(t, 0.1), storm = covered(t, 0.98);
        for (const { all } of [clear, storm]) assert.ok(all > 0.2 && all < 0.5, `at ${t} s ${(all * 100).toFixed(0)} % is covered`);
        const far = [2, 3, 4, 5, 6, 7]; for (const k of far) assert.equal(clear.tenths[k], storm.tenths[k], 'far away nothing changes with the weather here');
        assert.ok(far.some((k) => clear.tenths[k] < 0.35) && far.some((k) => clear.tenths[k] > 0.4), `some of it clear, some of it closed: ${clear.tenths.map((x) => x.toFixed(2))}`);
        assert.ok(storm.tenths[0] + storm.tenths[9] > clear.tenths[0] + clear.tenths[9] + 0.2, 'next to the viewer it is the weather here');
    }
});

test('the lows drift as fast as a gale, turn, and come and go without a jump', () => {
    let seen = 0;
    for (let t = 0; t < 4000; t += 20) {
        const a = ringLowsAt(t), b = ringLowsAt(t + 1);
        a.forEach((low, i) => a.slice(i + 1).forEach((other) => { const apart = Math.abs((other.around - low.around + 1.5) % 1 - 0.5); assert.ok(apart > 0.1 || low.strong * other.strong < 0.01, `two lows ${(apart * 29657).toFixed(0)} m apart`); }));
        a.forEach((low, i) => {
            const next = b[i], step = ((next.around - low.around + 1.5) % 1 - 0.5) * 29657;
            assert.ok(Math.abs(next.strong - low.strong) < 0.02, 'none appears at once');
            if (low.strong < 0.02 || next.strong < 0.02) return;
            seen++;
            assert.ok(step > 20 && step < 32, `${step} m in a second`); assert.ok(next.spin > low.spin && next.spin - low.spin < 0.08, 'it turns, slowly');
            assert.ok(low.across > 0.25 && low.across < 0.75 && low.size > 150 && low.size < 300);
        });
    }
    assert.ok(seen > 400, 'there are always some');
});

test('lightning: short strokes in a low, dark most of the time, the same for the same second', () => {
    let dark = 0, bright = 0, n = 0;
    for (let t = 0; t < 600; t += 0.05, n++) { const flash = ringLightningAt(t, ringLowsAt(t)); if (flash.strong < 0.02) dark++; if (flash.strong > 0.4) bright++; assert.ok(flash.strong >= 0 && flash.strong < 2.2 && Number.isFinite(flash.around + flash.across)); }
    assert.ok(dark / n > 0.6 && bright > 20, `${dark} dark, ${bright} bright of ${n}`);
    assert.deepEqual(ringLightningAt(123.4, ringLowsAt(123.4)), ringLightningAt(123.4, ringLowsAt(123.4)));
});
