// The swell of the ringworld's sea between its islands.

/** The swell of the ring's sea: metres from crest to crest on open water, and where it runs, in radians from +z around the ring toward +x. */
export const RING_SWELL = { length: 64, course: 2.18 };

/**
 * How that swell runs between the islands. A wave is slower where it feels the bottom, so its crests turn toward the
 * coast and move closer together; behind an island the sea is calm. Worked out once, from the picture of the land.
 * For every place two numbers: how far the swell is behind that of open water, in radians, and how much of it arrives, 0..1.
 *
 * code(x, y): the height of the land or the depth of the water there, as in ground.b, for a picture of `from` places;
 * long, wide: metres that the picture covers. The picture repeats around the ring.
 */
export function makeRingSwell(code, from, { long = 10471.975511965977, wide = 966, width = 1024, height = 96, shore = 0.35, swell = RING_SWELL } = {}) {
    const dx = long / width, dy = wide / height, k0 = Math.PI * 2 / swell.length, kx = k0 * Math.cos(swell.course), ky = k0 * Math.sin(swell.course), n = width * height;
    const wrap = (x) => (x % width + width) % width, row = (y) => Math.max(0, Math.min(height - 1, y));
    const smooth = (a) => { for (const [sx, sy] of [[1, 0], [0, 1]]) { const b = a.slice(); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) a[y * width + x] = b[y * width + x] * 0.5 + (b[row(y - sy) * width + wrap(x - sx)] + b[row(y + sy) * width + wrap(x + sx)]) * 0.25; } return a; };
    let depth = new Float32Array(n);
    const across = from.width / width, down = from.height / height;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let sum = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += code(Math.floor((x + (i + 0.5) / 4) * across), Math.floor((y + (j + 0.5) / 4) * down));
        depth[y * width + x] = Math.max(0, 1 - sum / 16 / shore);
    }
    // How much shorter the waves are over this ground: the period stays, their speed is that over so much water.
    const calm = depth.slice(), slow = smooth(smooth(depth)).map((d) => {
        const water = 1.3 + 27 * d ** 1.4; let k = k0; for (let i = 0; i < 12; i++) k += (k0 / Math.tanh(k * water) - k) * 0.5;
        return Math.min(k, k0 * 2.5);
    });
    // The first arrival of every crest (fast sweeping): from the rim it comes in by, across the band.
    const phase = new Float64Array(n).fill(1e9), turn = kx * long;
    for (let x = 0; x < width; x++) phase[x] = kx * x * dx;
    for (let pass = 0; pass < 8; pass++) for (let j = 0; j < height; j++) for (let i = 0; i < width * 1.25; i++) {
        const y = pass & 2 ? height - 1 - j : j, x = wrap(pass & 1 ? width - 1 - i : i), o = y * width + x; if (!y) continue;
        const a = Math.min(x ? phase[o - 1] : phase[o + width - 1] - turn, x < width - 1 ? phase[o + 1] : phase[o - width + 1] + turn), b = Math.min(phase[o - width], y < height - 1 ? phase[o + width] : 1e9);
        const k = slow[o]; let t = Math.min(a + k * dx, b + k * dy);
        const A = 1 / dx ** 2, B = 1 / dy ** 2, half = a * A + b * B, root = half * half - (A + B) * (a * a * A + b * b * B - k * k);
        if (root >= 0) { const both = (half + Math.sqrt(root)) / (A + B); if (both >= a && both >= b) t = both; }
        if (t < phase[o]) phase[o] = t;
    }
    const behind = new Float32Array(n);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) behind[y * width + x] = phase[y * width + x] - kx * x * dx - ky * y * dy;
    smooth(smooth(behind));
    // How much of it arrives: along seven courses side by side, what the shallows and islands on the way have left.
    const arrives = new Float32Array(n), courses = [-0.5, -0.32, -0.15, 0, 0.15, 0.32, 0.5].map((a) => [swell.course + a, Math.cos(a * 2.2) ** 2]), all = courses.reduce((s, [, w]) => s + w, 0);
    for (const [course, weight] of courses) {
        const steps = Math.max(1, Math.ceil(Math.abs(dy / Math.tan(course) / dx))), shift = dy / Math.tan(course) / dx / steps, way = dy / Math.sin(course) / steps;
        let before = new Float32Array(width).fill(1), now = new Float32Array(width);
        for (let y = 0; y < height; y++) {
            for (let s = 0; s < steps; s++) {
                for (let x = 0; x < width; x++) {
                    const at = x - shift, i = Math.floor(at), f = at - i, d = calm[y * width + x], open = d > 0.4 ? 1 : d > 0.02 ? 0.66 + 0.34 * ((d - 0.02) / 0.38) ** 0.7 : 0.4;      // (over a bank the swell breaks at its edge, inside the water is still)
                    const v = before[wrap(i)] * (1 - f) + before[wrap(i + 1)] * f;
                    now[x] = (v + (1 - v) * way / 900) * open ** (way / 10);
                }
                [before, now] = [now, before];
            }
            for (let x = 0; x < width; x++) arrives[y * width + x] += before[x] * weight / all;
        }
    }
    smooth(arrives);
    return { behind, arrives: arrives.map((a) => Math.sqrt(Math.max(0, a))), width, height, shorter: slow.map((k) => k / k0) };
}
