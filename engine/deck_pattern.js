// The pattern of a broad deck, baked once on the tile of the weather map: long
// rolls side by side, round cells, and stretches with neither. 1 in the middle
// of a roll, where the cloud is thick and hangs low; toward 0 in the seam between
// two, where it is thin and light comes through.

const TAU = Math.PI * 2;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A roll is round and the seam beside it a third as wide. Where `deep` is small, two grow together. */
const roll = (phase, deep) => 1 - deep * Math.pow(0.5 + 0.5 * Math.cos(phase), 1.8);

/**
 * fbm(u, v, seed, cells, octaves): wrapping noise 0..1, hash(i, j, seed): 0..1.
 * Returns size x size values, 0 .. 1.15.
 */
export function bakeDeckPattern(fbm, hash, size = 256) {
    const out = new Float32Array(size * size), cells = 7, wrap = (i) => ((i % cells) + cells) % cells;
    const offsets = new Float32Array(cells * cells * 2);
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
        offsets[(j * cells + i) * 2] = 0.1 + 0.8 * hash(i, j, 31);
        offsets[(j * cells + i) * 2 + 1] = 0.1 + 0.8 * hash(i, j, 32);
    }
    for (let y = 0, at = 0; y < size; y++) for (let x = 0; x < size; x++, at++) {
        const u = x / size, v = y / size, bend = fbm(u, v, 203, 4, 3) - 0.5, stir = fbm(u, v, 204, 13, 3) - 0.5;
        // two families of rolls, each where it has room
        const first = roll(TAU * (4 * u + 15 * v) + bend * 11 + stir * 1.5, 0.45 + 0.55 * smooth(0.25, 0.60, fbm(u, v, 205, 6, 2)));
        const second = roll(TAU * (5 * v - 9 * u) - bend * 9 + stir * 1.5, 0.45 + 0.55 * smooth(0.25, 0.65, fbm(u, v, 206, 5, 2)));
        // cells of uneven size: how much further the second nearest middle is than the nearest
        const cx = u * cells + bend * 0.9 + stir * 0.3, cy = v * cells - bend * 0.8 + stir * 0.3, i0 = Math.floor(cx), j0 = Math.floor(cy);
        let near = 9, next = 9;
        for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
            const k = (wrap(j) * cells + wrap(i)) * 2, d = Math.hypot(i + offsets[k] - cx, j + offsets[k + 1] - cy);
            if (d < near) { next = near; near = d; } else if (d < next) next = d;
        }
        const cell = 0.12 + 0.88 * smooth(-0.08, 0.55, next - near);
        const a = smooth(0.40, 0.64, fbm(u, v, 211, 3, 2)), b = smooth(0.40, 0.64, fbm(u, v, 212, 3, 2)) * 0.85;
        const mixed = (cell * (1 - a) + first * a) * (1 - b) + second * b;
        out[at] = Math.min(1.15, mixed * (0.80 + 0.40 * fbm(u, v, 213, 11, 3)));
    }
    return out;
}
