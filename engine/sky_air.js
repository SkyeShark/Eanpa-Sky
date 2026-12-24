// The clear air: its colour in every direction, for every height of the sun.
//
// Computed once per page from what the air is made of, so that the colours of a day
// come in their real order: sunlight is followed through round, layered air, for
// eight wavelengths. Molecules scatter the blue, haze scatters all colours forward,
// ozone takes the yellow out of long paths (it is what keeps the sky blue after
// sunset), and the planet's own shadow rises in the east. Light that is scattered
// more than once is taken as even in all directions.
//
// The result is a small volume: height above the horizon x side of the sun x height
// of the sun, twice: the smooth part of the light, and the haze's part without its
// lobe, which is applied where it is read and stays sharp.
//
// Nothing here knows THREE except `airTexture`. Lengths in km, angles in radians.

const R = 6360, TOP = 6460, EYE = 0.15;
const WAVES = [415, 450, 485, 520, 555, 590, 625, 660], N = WAVES.length, STEP = 35;
const RAY_H = 8, HAZE_H = 1.25;                          // height over which each thins to 1/e
const HAZE = 9;                                          // 1 is the clearest air there is; 9 (depth 0.05 overhead) a fine day in the country
const rayleigh = WAVES.map((w) => 1.24062e-3 / (w / 1000) ** 4);
const hazeScatter = WAVES.map((w) => 3.996e-3 * HAZE * (550 / w) ** 0.9), hazeAll = hazeScatter.map((v) => v * 1.11);
const ozone = [2.2e-5, 1.245e-4, 4.51e-4, 1.15e-3, 2.087e-3, 2.526e-3, 1.869e-3, 9.95e-4];
const sunPower = [1.71, 2.035, 1.946, 1.8685, 1.842, 1.7816, 1.664, 1.556];
const LAND = 0.22;                                       // share of the light the land sends back

/** heights of the sun the volume holds, in degrees */
export const SUNS = [-20, -16, -13, -11, -9.5, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3.2, 4.8, 7, 10, 14, 20, 28, 40, 55, 75];
const UP = 32, ROUND = 9;                               // computed; the volume is finer, by smooth interpolation
const WIDE = 80, SIDE = 24;

// ---- from wavelengths to a screen's red, green, blue
const bell = (x, m, a, b) => Math.exp(-0.5 * ((x - m) / (x < m ? a : b)) ** 2);
const eye = (l) => {
    const X = 1.056 * bell(l, 599.8, 37.9, 31) + 0.362 * bell(l, 442, 16, 26.7) - 0.065 * bell(l, 501.1, 20.4, 26.2);
    const Y = 0.821 * bell(l, 568.8, 46.9, 40.5) + 0.286 * bell(l, 530.9, 16.3, 31.1);
    const Z = 1.217 * bell(l, 437, 11.8, 36) + 0.681 * bell(l, 459, 26, 13.8);
    return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.2040 * Y + 1.0570 * Z];
};
const weights = WAVES.map((w, i) => {
    const sum = [0, 0, 0], from = i ? w - STEP / 2 : 385, to = i < N - 1 ? w + STEP / 2 : 730;
    for (let l = from; l < to; l += 2.5) eye(l).forEach((v, c) => { sum[c] += v * 2.5; });
    return sum.map((v) => v * sunPower[i]);
});

// ---- how much air lies between a height and the sun
const HIGH = 56, WAY = 56;
const heightOf = (i) => (TOP - R) * (i / (HIGH - 1)) ** 2;
const horizonOf = (h) => -Math.sqrt(Math.max(0, 1 - (R / (R + h)) ** 2));
const density = (h) => [Math.exp(-h / RAY_H), Math.exp(-h / HAZE_H), Math.max(0, 1 - Math.abs(h - 25) / 15)];
let columns = null;
const makeColumns = () => {
    columns = new Float32Array(HIGH * WAY * 3);
    for (let i = 0; i < HIGH; i++) for (let j = 0; j < WAY; j++) {
        const r = R + heightOf(i), low = horizonOf(r - R), mu = low + (1 - low) * (j / (WAY - 1)) ** 2;
        const far = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + TOP * TOP)), steps = 40;
        let a = 0, b = 0, c = 0;
        for (let k = 0; k < steps; k++) {
            const t = far * ((k + 0.5) / steps), h = Math.sqrt(r * r + t * t + 2 * r * t * mu) - R, d = density(Math.max(0, h));
            a += d[0]; b += d[1]; c += d[2];
        }
        columns.set([a * far / steps, b * far / steps, c * far / steps], (i * WAY + j) * 3);
    }
};
/** writes the light of the sun that arrives at a height into `out`; mu: cosine of its angle from straight up */
const arrives = (h, mu, out) => {
    const low = horizonOf(h), above = (mu - low) / 0.0093;       // the sun is half a degree wide
    if (above <= -0.5) { out.fill(0); return false; }
    const y = Math.sqrt(Math.max(0, h) / (TOP - R)) * (HIGH - 1), x = Math.sqrt(Math.max(0, (mu - low) / (1 - low))) * (WAY - 1);
    const i = Math.min(HIGH - 2, Math.floor(y)), j = Math.min(WAY - 2, Math.floor(x)), fy = Math.min(1, y - i), fx = Math.min(1, x - j);
    const o = (i * WAY + j) * 3, p = o + WAY * 3, share = Math.min(1, above + 0.5);
    const at = (c) => (columns[o + c] * (1 - fx) + columns[o + 3 + c] * fx) * (1 - fy) + (columns[p + c] * (1 - fx) + columns[p + 3 + c] * fx) * fy;
    const a = at(0), b = at(1), z = at(2);
    for (let w = 0; w < N; w++) out[w] = share * Math.exp(-(rayleigh[w] * a + hazeAll[w] * b + ozone[w] * z));
    return true;
};

// ---- light that was scattered more than once, even in all directions
const MS_H = 12, MS_MU = 26, msHeight = (i) => (TOP - R) * 0.85 * (i / (MS_H - 1)) ** 2, msMu = (j) => -0.42 + 1.42 * (j / (MS_MU - 1)) ** 1.35;
let many = null;
const makeMany = () => {
    many = new Float32Array(MS_H * MS_MU * N);
    const sun = new Float64Array(N), twice = new Float64Array(N), again = new Float64Array(N), through = new Float64Array(N);
    for (let i = 0; i < MS_H; i++) for (let j = 0; j < MS_MU; j++) {
        const r = R + Math.max(0.05, msHeight(i)), sz = msMu(j), sx = Math.sqrt(Math.max(0, 1 - sz * sz));
        twice.fill(0); again.fill(0);
        const POLAR = 7, TURN = 4, STEPS = 12;
        for (let a = 0; a < POLAR; a++) for (let b = 0; b < TURN; b++) {
            const cz = -1 + 2 * (a + 0.5) / POLAR, s = Math.sqrt(1 - cz * cz), dx = s * Math.cos(Math.PI * (b + 0.5) / TURN);
            const ground = r * r * (cz * cz - 1) + R * R, lands = cz < 0 && ground > 0;
            const far = lands ? -r * cz - Math.sqrt(ground) : -r * cz + Math.sqrt(Math.max(0, r * r * (cz * cz - 1) + TOP * TOP));
            through.fill(1);
            let before = 0;
            for (let k = 0; k < STEPS; k++) {
                const t1 = far * ((k + 1) / STEPS) ** 1.6, dt = t1 - before, t = before + dt * 0.5; before = t1;
                const px = dx * t, pz = r + cz * t, q = Math.sqrt(px * px + pz * pz + (s * s - dx * dx) * t * t), h = Math.max(0, q - R), d = density(h);
                arrives(h, (px * sx + pz * sz) / q, sun);
                for (let w = 0; w < N; w++) {
                    const scatter = rayleigh[w] * d[0] + hazeScatter[w] * d[1], all = rayleigh[w] * d[0] + hazeAll[w] * d[1] + ozone[w] * d[2];
                    const T = Math.exp(-all * dt), share = through[w] * scatter * (1 - T) / Math.max(all, 1e-9);
                    twice[w] += share * sun[w] / (4 * Math.PI); again[w] += share;
                    through[w] *= T;
                }
            }
            if (lands) {
                const px = dx * far, pz = r + cz * far, q = Math.sqrt(px * px + pz * pz + (s * s - dx * dx) * far * far), up = (px * sx + pz * sz) / q;
                arrives(0, up, sun);
                for (let w = 0; w < N; w++) twice[w] += through[w] * sun[w] * Math.max(0, up) * LAND / Math.PI;
            }
        }
        for (let w = 0; w < N; w++) many[(i * MS_MU + j) * N + w] = twice[w] / 28 / (1 - Math.min(0.95, again[w] / 28));
    }
};
const manyAt = (h, mu, out) => {
    const y = Math.sqrt(Math.max(0, h) / ((TOP - R) * 0.85)) * (MS_H - 1), x = Math.max(0, (mu + 0.42) / 1.42) ** (1 / 1.35) * (MS_MU - 1);
    const i = Math.min(MS_H - 2, Math.floor(y)), j = Math.min(MS_MU - 2, Math.floor(x)), fy = Math.min(1, y - i), fx = Math.min(1, x - j), o = (i * MS_MU + j) * N;
    for (let w = 0; w < N; w++) out[w] = (many[o + w] * (1 - fx) + many[o + N + w] * fx) * (1 - fy) + (many[o + MS_MU * N + w] * (1 - fx) + many[o + (MS_MU + 1) * N + w] * fx) * fy;
};

/** One look into the sky: [smooth part, haze part without its lobe], eight wavelengths each. `up`, `sunUp`: angles above the horizon, `side`: cosine of the turn away from the sun */
const buffers = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
const march = (up, side, sunUp, smooth, haze) => {
    const [sun, more, through] = buffers, r = R + EYE, cz = Math.sin(up), s = Math.cos(up), sz = Math.sin(sunUp), sx = Math.cos(sunUp);
    const far = -r * cz + Math.sqrt(r * r * (cz * cz - 1) + TOP * TOP), mu = s * side * sx + cz * sz, ray = 3 / (16 * Math.PI) * (1 + mu * mu), STEPS = 28;
    smooth.fill(0); haze.fill(0); through.fill(1);
    let before = 0;
    for (let k = 0; k < STEPS; k++) {
        const t1 = far * ((k + 1) / STEPS) ** 2.1, dt = t1 - before, t = before + dt * 0.5; before = t1;
        const q = Math.sqrt(r * r + t * t + 2 * r * t * cz), h = Math.max(0, q - R), d = density(h), sunMu = (s * side * t * sx + (r + cz * t) * sz) / q;
        arrives(h, sunMu, sun); manyAt(h, sunMu, more);
        for (let w = 0; w < N; w++) {
            const a = rayleigh[w] * d[0], b = hazeScatter[w] * d[1], all = a + hazeAll[w] * d[1] + ozone[w] * d[2], T = Math.exp(-all * dt);
            const share = through[w] * (1 - T) / Math.max(all, 1e-9);
            smooth[w] += share * (a * sun[w] * ray + (a + b) * more[w]);
            haze[w] += share * b * sun[w];
            through[w] *= T;
        }
    }
};
const toRGB = (light, white) => {
    const out = [0, 0, 0];
    for (let w = 0; w < N; w++) for (let c = 0; c < 3; c++) out[c] += light[w] * weights[w][c];
    return out.map((v, c) => Math.max(0, v / white[c]));
};
/** film and cameras show the colours of a low sun stronger than the eye does */
const vivid = (c, k) => { const l = luminance(c); return c.map((v) => Math.max(0, l + (v - l) * k)); };
const luminance = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const rise = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
/** 1 while the sun stands low enough for gold (2 to 9 degrees), 0 by day and after sunset */
export const goldAt = (deg) => rise(-1.5, 2, deg) * rise(19, 9, deg);
/**
 * Opposite a low sun the last light comes back from haze far up, rose above the blue
 * shadow of the planet, and climbs with that shadow. The air above has too little haze
 * in it for this, so the belt is laid on: its strength for a direction. `up`: degrees.
 * It arches: highest opposite the sun, down to the horizon at its sides.
 */
const belt = (deg, up, side) => {
    const down = Math.max(0, -deg), centre = 2 + (4.5 + down * 2.4) * Math.max(0, -side) ** 0.7, wide = up < centre ? 2.4 + down * 0.6 : 9;
    return Math.exp(-(((up - centre) / wide) ** 2)) * rise(10.5, 1, deg) * rise(-5.5, -1, deg) * rise(0.25, -0.8, side);
};
const ROSE = [0.0084, 0.0040, 0.0063];

const upAt = (v) => v * v * Math.PI / 2;                 // finest at the horizon
/** smooth interpolation in a row of numbers */
const between = (row, x) => {
    const n = row.length, i = Math.max(0, Math.min(n - 2, Math.floor(x))), f = x - i, at = (k) => row[Math.max(0, Math.min(n - 1, k))];
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    return Math.max(0, b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a))));
};

/** Everything the sky needs, for each of SUNS. Radiance and light share one measure: sunlight outside the air is 1. */
export function computeAir() {
    makeColumns(); makeMany();
    const light = new Float64Array(N), smooth = new Float64Array(N), haze = new Float64Array(N), RAD = Math.PI / 180;
    // white is a noon sun on the ground, as a camera is set by day
    arrives(EYE, Math.sin(60 * RAD), light);
    const white = [0, 0, 0];
    for (let w = 0; w < N; w++) for (let c = 0; c < 3; c++) white[c] += light[w] * weights[w][c];
    const bright = luminance(toRGB(light, white));
    const slices = SUNS.map((deg) => {
        const sunUp = deg * RAD, film = 1 + 0.28 * Math.max(0, Math.min(1, (16 - deg) / 10)), grid = [0, 1].map(() => new Float32Array(UP * ROUND * 3));
        for (let j = 0; j < ROUND; j++) for (let i = 0; i < UP; i++) {
            march(upAt(i / (UP - 1)), 1 - 2 * j / (ROUND - 1), sunUp, smooth, haze);
            const side = 1 - 2 * j / (ROUND - 1), rose = belt(deg, upAt(i / (UP - 1)) / RAD, side);
            grid[0].set(vivid(toRGB(smooth, white), film).map((v, c) => v * (1 - 0.35 * rose) + ROSE[c] * rose * 36 / skyExposure(deg)), (j * UP + i) * 3);
            // what haze throws forward carries the gold of the hour; what it throws back is part of the belt
            grid[1].set(vivid(toRGB(haze, white), film + 0.55 * goldAt(deg) * Math.max(0, side)).map((v) => v * (1 - 0.7 * rose)), (j * UP + i) * 3);
        }
        const reach = (h) => { arrives(h, Math.sin(sunUp), light); return toRGB(light, white); };
        const cell = (part, up, j) => [0, 1, 2].map((c) => grid[part][(j * UP + up) * 3 + c]);
        // all sides together; 0.027 is what the haze's lobe comes to on average
        const ring = (up) => { const sum = [0, 0, 0]; for (let j = 0; j < ROUND; j++) { const a = cell(0, up, j), b = cell(1, up, j); a.forEach((v, c) => { sum[c] += (v + b[c] * 0.027) / ROUND; }); } return sum; };
        const dome = [0, 0, 0]; let all = 0;
        for (let i = 0; i < UP; i++) { const share = Math.cos(upAt(i / (UP - 1))) * i; all += share; ring(i).forEach((v, c) => { dome[c] += v * share; }); }
        return { deg, grid, sun: reach(EYE), low: vivid(reach(1.9), 1 + 0.5 * goldAt(deg)), middle: reach(4), high: reach(9), zenith: cell(0, UP - 1, 0), horizon: ring(6), dome: dome.map((v) => v / all),
            // the foot of the sky in three directions, for the haze in front of far land
            toward: cell(0, 4, 0).map((v, c) => v + cell(1, 4, 0)[c] * 0.10), beside: cell(0, 4, (ROUND - 1) / 2), away: cell(0, 4, ROUND - 1) };
    });
    return { slices, bright };
}

/**
 * How far a camera opens as the light goes, for each of SUNS: the same for the sky, the
 * sun and all it lights. After sunset the picture grows darker, but far slower than the
 * world does.
 */
const OPEN = [1.6e6, 7.5e5, 1.9e5, 5.2e4, 2.2e4, 8300, 4100, 1800, 860, 415, 195, 94, 56, 34, 23, 17, 13, 11, 10.3, 10.5, 11, 11.2, 11.1, 11, 10.7, 10.2];
/** place of a height of the sun (degrees) between two of SUNS */
const slot = (deg) => {
    const d = Math.max(SUNS[0], Math.min(SUNS[SUNS.length - 1], deg));
    let i = 0; while (i < SUNS.length - 2 && SUNS[i + 1] < d) i++;
    return i + (d - SUNS[i]) / (SUNS[i + 1] - SUNS[i]);
};
export const skyExposure = (deg) => { const x = slot(deg), i = Math.min(SUNS.length - 2, Math.floor(x)); return OPEN[i] + (OPEN[i + 1] - OPEN[i]) * (x - i); };

let table = null;
export const airTable = () => table ??= computeAir();
export const AIR = { UP, ROUND, WIDE, SIDE, between, luminance };

/**
 * Numbers of the clear sky for a height of the sun, as a camera shows them, [r, g, b] each:
 * sun, low, middle, high: sunlight on the ground, at 1.9, 4 and 9 km; zenith; horizon: all
 * around, 3 degrees up; dome: the mean of the whole sky; toward, beside, away: its foot
 * on the sun's side, at right angles and opposite.
 */
export function airAt(deg) {
    const { slices } = airTable(), x = slot(deg), i = Math.min(SUNS.length - 2, Math.floor(x)), k = x - i, out = {};
    for (const name of ['sun', 'low', 'middle', 'high', 'zenith', 'horizon', 'dome', 'toward', 'beside', 'away']) out[name] = slices[i][name].map((v, c) => v * OPEN[i] * (1 - k) + slices[i + 1][name][c] * OPEN[i + 1] * k);
    return out;
}

/** where in the volume's depth a height of the sun (degrees) stands */
export const airPlace = (deg) => (slot(deg) + 0.5) / (SUNS.length * 2);

/** Radiance for WIDE heights x SIDE turns x 2 parts of SUNS, [r, g, b, 1] each, smoothly interpolated between the computed directions */
export function airVolume() {
    const n = SUNS.length, { slices } = airTable(), data = new Float32Array(WIDE * SIDE * n * 2 * 4).fill(1), row = new Float32Array(UP), column = new Float32Array(ROUND), rows = new Float32Array(ROUND * WIDE);
    slices.forEach((s, k) => s.grid.forEach((grid, part) => {
        for (let c = 0; c < 3; c++) {
            for (let j = 0; j < ROUND; j++) { for (let i = 0; i < UP; i++) row[i] = grid[(j * UP + i) * 3 + c]; for (let i = 0; i < WIDE; i++) rows[j * WIDE + i] = between(row, i / (WIDE - 1) * (UP - 1)); }
            for (let i = 0; i < WIDE; i++) { for (let j = 0; j < ROUND; j++) column[j] = rows[j * WIDE + i]; for (let j = 0; j < SIDE; j++) data[(((k + part * n) * SIDE + j) * WIDE + i) * 4 + c] = Math.min(6e4, between(column, j / (SIDE - 1) * (ROUND - 1)) * OPEN[k]); }
        }
    }));
    return data;
}

/** The glow around the sun is held back as it grows, in its own colour: else a low sun burns a white hole into the gold */
export const GLOW_SOFT = 1.1;
/**
 * The foot of a noon sky is whitish and thin, above it the blue is deep at once: shares of the
 * clear air's light at `y` = sine of the height. `day`: 0 low sun .. 1 high sun.
 */
export const footLight = (y, day) => {
    const veil = Math.exp(-Math.abs(y) * 45), deep = rise(0, 0.09, y) * rise(0.85, 0.3, y);
    return FOOT.veil.map((v, i) => 1 + day * (v * veil - FOOT.deep[i] * deep));
};
const FOOT = { veil: [0.95, 0.60, 0.20], deep: [0.27, 0.21, 0.21] };

/** The volume for the graphics card, and how to read it. wide: angle the light source fills (degrees). */
let volume = null;
export function makeAir(T, { wide = 0 } = {}) {
    const n = SUNS.length;
    if (!volume) {
        volume = new T.Data3DTexture(Uint16Array.from(airVolume(), T.DataUtils.toHalfFloat), WIDE, SIDE, n * 2);
        volume.format = T.RGBAFormat; volume.type = T.HalfFloatType;
        volume.minFilter = volume.magFilter = T.LinearFilter;
        volume.wrapS = volume.wrapT = volume.wrapR = T.ClampToEdgeWrapping;
        volume.generateMipmaps = false; volume.unpackAlignment = 1; volume.colorSpace = T.NoColorSpace;
        volume.name = 'eanpa_clear_air'; volume.needsUpdate = true;
    }
    const { vec3, float, max, clamp, dot, length, sqrt, asin, pow, exp, abs, smoothstep } = T, map = T.texture3D(volume);
    const lobe = (g, mu) => float((1 - g * g) / (4 * Math.PI)).div(pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5));
    return {
        texture: volume,
        place: airPlace,
        /** light of the clear air along `dir`, with the sun (or moon) at `source`; at: a uniform that holds place(its height in degrees) */
        light(dir, source, at) {
            const flat = max(length(dir.xz).mul(length(source.xz)), 1e-4), side = clamp(dot(dir.xz, source.xz).div(flat), -1, 1);
            const up = sqrt(asin(clamp(dir.y, 0, 1)).mul(2 / Math.PI));
            const where = vec3(up.mul((WIDE - 1) / WIDE).add(0.5 / WIDE), side.oneMinus().mul(0.5 * (SIDE - 1) / SIDE).add(0.5 / SIDE), at);
            const mu = dot(dir, source), forward = wide > 2 ? lobe(0.55, mu) : lobe(0.76, mu).mul(0.42).add(lobe(-0.3, mu).mul(0.08));
            const glow = map.sample(where.add(vec3(0, 0, 0.5))).level(0).rgb.mul(forward);
            return map.sample(where).level(0).rgb.add(glow.div(dot(glow, vec3(0.2126, 0.7152, 0.0722)).mul(GLOW_SOFT).add(1)));
        },
        /** `footLight` for the graphics card */
        foot: (y, day) => vec3(...FOOT.veil).mul(exp(abs(y).mul(-45)))
            .sub(vec3(...FOOT.deep).mul(smoothstep(0, 0.09, y).mul(smoothstep(0.3, 0.85, y).oneMinus()))).mul(day).add(1),
    };
}
