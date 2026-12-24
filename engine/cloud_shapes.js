// The data a cloud is shaped from, baked once per page and shared by every sky:
//
//   bodies   3D, one 20 km tile: cumulus as solid bodies, each a heap of bulbs
//            with smaller bulbs on them. Stored is the distance to the surface
//            in metres, so a view ray knows how far it may go.
//   cells    2D, the same tile from above: how tall each cloud is, how far the
//            next one is and one random number per cloud.
//   billows  3D: rounded lumps at three sizes, for the large relief.
//   detail   3D: the same at a finer scale, for the edges.
//
// Every size of lump has a channel of its own. The shader fades a channel to
// its mean when the lumps fall below what a pixel can show, which is what
// keeps distant edges free of noise without any blending between frames.

const TAU = Math.PI * 2;

/** Small seeded generator (mulberry32): the same clouds on every machine. */
export function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * How far every cell of a coarse grid is from the nearest cloud (m, never too
 * far). `near` holds the distance where it is known, `limit` elsewhere.
 */
function spread(near, size, layers, wide, tall) {
    // Two sweeps there and back. Each cell asks the 13 neighbours the sweep has already
    // passed; the way back takes the other half. (The weights never overshoot.)
    const sheet = size * size, side = wide * 0.94, corner = Math.hypot(wide, wide) * 0.94;
    const up = Math.hypot(0, 0, tall) * 0.94, upSide = Math.hypot(wide, 0, tall) * 0.94, upCorner = Math.hypot(wide, wide, tall) * 0.94;
    for (let round = 0; round < 2; round++) for (const way of [1, -1]) {
        for (let n = 0; n < layers; n++) {
            const z = way > 0 ? n : layers - 1 - n, floor = z * sheet, other = n > 0 ? -way * sheet : 0;
            for (let m = 0; m < size; m++) {
                const y = way > 0 ? m : size - 1 - m, row = floor + y * size;
                const back = floor + (y - way + size) % size * size, on = floor + (y + way + size) % size * size;
                for (let k = 0; k < size; k++) {
                    const x = way > 0 ? k : size - 1 - k, l = x > 0 ? x - 1 : size - 1, r = x < size - 1 ? x + 1 : 0;
                    let best = Math.min(near[row + x], near[row + (way > 0 ? l : r)] + side, near[back + x] + side, near[back + l] + corner, near[back + r] + corner);
                    if (other) {
                        const here = row + other, a = back + other, b = on + other;
                        best = Math.min(best, near[here + x] + up, near[here + l] + upSide, near[here + r] + upSide, near[a + x] + upSide, near[b + x] + upSide,
                            near[a + l] + upCorner, near[a + r] + upCorner, near[b + l] + upCorner, near[b + r] + upCorner);
                    }
                    near[row + x] = best;
                }
            }
        }
    }
    return near;
}

/**
 * Turns "metres inside the nearest bulb" into metres from the skin of the whole heap.
 * Small clouds are made by shrinking large ones: by the bulbs alone a heap would fall
 * apart into balls, by its skin it stays one cloud. The base is not a skin.
 */
function heapDepth(inside, size, layers, wide, tall, limit) {
    const sheet = size * size, side = wide * 0.94, corner = Math.hypot(wide, wide) * 0.94;
    const up = tall * 0.94, upSide = Math.hypot(wide, tall) * 0.94, upCorner = Math.hypot(wide, wide, tall) * 0.94;
    const deep = inside.slice(), last = size - 1, near = Math.min(size, Math.ceil(limit / side) + 1);
    // The cells inside clouds in the order of a sweep; ~cell where a neighbour lies across the
    // tile's rim or outside the volume. Clouds cross the rim: the cells there need a second round.
    let count = 0, edge = 0;
    for (let at = 0; at < inside.length; at++) if (inside[at] > 0) count++;
    const cells = new Int32Array(count), rim = new Int32Array(count);
    count = 0;
    for (let z = 0, at = 0; z < layers; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, at++) if (inside[at] > 0) {
        cells[count++] = x > 0 && x < last && y > 0 && y < last && z > 0 && z < layers - 1 ? at : ~at;
        deep[at] = limit;
        if (x < near || y < near || x > last - near || y > last - near) rim[edge++] = ~at;
    }
    const least = (now, a, b, c, d, more) => { const p = a < b ? a : b, q = c < d ? c : d, r = (p < q ? p : q) + more; return r < now ? r : now; };
    for (const list of [cells, rim.subarray(0, edge)]) for (const way of [1, -1]) for (let n = 0; n < list.length; n++) {
        const cell = list[way > 0 ? n : list.length - 1 - n];
        let at = cell, l = -1, r = 1, back = -way * size, on = -back, step = -way * sheet;
        if (cell < 0) {
            at = ~cell;
            const x = at % size, y = Math.floor(at / size) % size, z = Math.floor(at / sheet);
            if (x === 0) l = last; else if (x === last) r = -last;
            if (y - way < 0 || y - way > last) back = way * last * size;
            if (y + way < 0 || y + way > last) on = -way * last * size;
            if (z - way < 0 || z - way >= layers) step = 0;
        }
        const a = at + back, before = deep[at + (way > 0 ? l : r)];
        let best = least(deep[at], before, before, deep[a], deep[a], side);
        best = least(best, deep[a + l], deep[a + l], deep[a + r], deep[a + r], corner);
        if (step) {
            const b = at + step, c = b + back, d = b + on;
            if (deep[b] + up < best) best = deep[b] + up;
            best = least(best, deep[b + l], deep[b + r], deep[c], deep[d], upSide);
            best = least(best, deep[c + l], deep[c + r], deep[d + l], deep[d + r], upCorner);
        }
        deep[at] = best;
    }
    for (let n = 0; n < cells.length; n++) { const at = cells[n] < 0 ? ~cells[n] : cells[n]; if (deep[at] > inside[at]) inside[at] = deep[at]; }
}

/** Metres from every texel to the nearest cloud outline (never too far), wrapping. */
function outlineDistance(dome, size, texel, limit) {
    const gap = new Float32Array(size * size);
    for (let k = 0; k < gap.length; k++) gap[k] = dome[k] > 0 ? 0 : limit;
    const straight = texel * 0.95509, diagonal = texel * 1.36930;   // chamfer weights that never overshoot
    for (let round = 0; round < 2; round++) for (const way of [1, -1]) {
        for (let n = 0; n < size; n++) {
            const z = way > 0 ? n : size - 1 - n, row = z * size, back = ((z - way + size) % size) * size;
            for (let m = 0; m < size; m++) {
                const x = way > 0 ? m : size - 1 - m, l = (x - 1 + size) % size, r = (x + 1) % size;
                const v = Math.min(gap[row + x], gap[row + (way > 0 ? l : r)] + straight, gap[back + x] + straight,
                    gap[back + l] + diagonal, gap[back + r] + diagonal);
                gap[row + x] = v;
            }
        }
    }
    return gap;
}

/**
 * Cumulus over a wrapping square tile, as solid bodies with a flat base at 0.
 * body: metres inside a cloud (negative outside). The upper three quarters of
 *      the byte hold -range .. range, the lowest quarter the clear air beyond,
 *      down to -beyond.
 * map R: height of the top / ceiling, falling off softly within two texels beside a cloud
 *     G: metres to the nearest outline / reach
 *     B: a random phase per cloud (its age: crisp or dissolving)
 *     A: where the large clouds stand, blurred: the places showers fall from
 */
export function bakeCumulus({ size = 512, layers = 32, tile = 20000, ceiling = 800, range = 180, beyond = 1400, reach = 1000, seed = 20261223 } = {}) {
    const random = seeded(seed), texel = tile / size, rise = ceiling / layers, sheet = size * size;
    const inside = new Float32Array(sheet * layers).fill(-range), phase = new Float32Array(sheet), own = new Float32Array(sheet).fill(Infinity), core = new Float32Array(sheet);
    const span = (a, b) => a + (b - a) * random();
    const wrap = (v) => ((v % size) + size) % size;
    let bulbs = 0, large = false;
    const bulb = (x, y, z, r, age) => {
        bulbs++;
        const far = r + range;
        const j0 = Math.ceil((z - far) / texel - 0.5), j1 = Math.floor((z + far) / texel - 0.5);
        for (let j = j0; j <= j1; j++) {
            const dz = (j + 0.5) * texel - z, row = wrap(j) * size, side = far * far - dz * dz;
            if (side <= 0) continue;
            const w = Math.sqrt(side), i0 = Math.ceil((x - w) / texel - 0.5), i1 = Math.floor((x + w) / texel - 0.5);
            for (let i = i0; i <= i1; i++) {
                const dx = (i + 0.5) * texel - x, flat = dx * dx + dz * dz, at = row + wrap(i);
                const away = flat - r * r;               // the cloud a place belongs to, or lies next to
                if (away < own[at]) { own[at] = away; phase[at] = age; }
                if (large && away < 0) core[at] = 1;
                const reach = Math.sqrt(Math.max(0, far * far - flat)), k1 = Math.min(layers - 1, Math.floor((y + reach) / rise - 0.5));
                for (let k = Math.max(0, Math.ceil((y - reach) / rise - 0.5)); k <= k1; k++) {
                    const dy = (k + 0.5) * rise - y, d2 = flat + dy * dy, cell = k * sheet + at, gone = r - inside[cell];
                    // only where this bulb's surface is the nearest one so far
                    if (gone > 0 && d2 < gone * gone) inside[cell] = r - Math.sqrt(d2);
                }
            }
        }
    };
    // One cloud: columns of bulbs over an oval, highest in its middle, and on
    // every column's head smaller bulbs, as rising air turns itself inside out.
    const cloud = (x, z, radius, tall, columns, buds) => {
        const age = random(), lean = random() * TAU, long = span(1.1, 1.6), c = Math.cos(lean), s = Math.sin(lean);
        for (let n = 0; n < columns; n++) {
            const q = n ? Math.sqrt(random()) * 0.88 : random() * 0.25, turn = random() * TAU, room = 1 - q * q;
            const along = Math.cos(turn) * q * radius * long, across = Math.sin(turn) * q * radius / long;
            const px = x + c * along - s * across, pz = z + s * along + c * across;
            const r = radius * span(0.30, 0.46) * (0.62 + 0.38 * room);
            const head = Math.min(ceiling - r * 1.35, Math.max(r * 0.35, room * tall * span(0.35, 1) - r * 0.6));
            for (let y = head, wide = r; y > -r * 0.2; y -= wide * 0.75, wide *= 1.12) bulb(px, y, pz, wide, age);
            for (let m = 0; m < buds; m++) {
                const up = span(-0.25, 1), round = Math.sqrt(1 - up * up), a = random() * TAU, small = r * span(0.30, 0.55), out = r * 0.92;
                bulb(px + Math.cos(a) * round * out, Math.max(small * 0.3, head + up * out), pz + Math.sin(a) * round * out, small, age);
            }
        }
    };
    // Everything is moved so that a visitor who has just arrived stands beside a chain of larger
    // clouds, some of them half overhead: a shower needs one, and a sky of small ones looks empty.
    const west = 9700, north = 5200;
    // a jittered grid per size keeps clouds apart without a regular look
    const scatter = (cells, chance, radius, tall, columns, buds) => {
        const spacing = tile / cells;
        for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
            const x = (i + 0.5 + span(-0.48, 0.48)) * spacing, z = (j + 0.5 + span(-0.48, 0.48)) * spacing;
            const keep = random() < chance, share = random();
            if (keep) cloud(x - west, z - north, radius[0] + (radius[1] - radius[0]) * share, tall[0] + (tall[1] - tall[0]) * share * span(0.7, 1), Math.round(span(...columns)), buds);
        }
    };
    // As in nature every halving of the size brings about twice as many clouds. (With more
    // large ones they grow together, and a sky holds nothing but one size.)
    large = true;
    scatter(10, 0.62, [440, 960], [280, 690], [11, 17], 7);
    large = false;
    scatter(17, 0.62, [260, 560], [150, 400], [8, 12], 6);
    scatter(31, 0.50, [140, 290], [60, 190], [5, 8], 5);
    scatter(60, 0.22, [70, 130], [25, 60], [3, 5], 3);
    // three passes of a sliding mean along both axes make a soft bell
    const soften = (field, metres) => {
        const blur = Math.round(metres / texel), line = new Float32Array(size + blur * 2 + 1), share = 1 / (blur * 2 + 1);
        for (let pass = 0; pass < 3; pass++) for (const [step, next] of [[1, size], [size, 1]]) for (let n = 0; n < size; n++) {
            const from = n * next;
            for (let m = 0; m < size; m++) line[m + blur] = field[from + m * step];
            for (let m = 0; m < blur; m++) { line[m] = line[m + size]; line[size + blur + m] = line[blur + m]; }      // (the tile repeats)
            let sum = 0;
            for (let m = 0; m <= blur * 2; m++) sum += line[m];
            for (let m = 0; m < size; m++) { field[from + m * step] = sum * share; sum += line[m + blur * 2 + 1] - line[m]; }
        }
    };
    soften(core, 180);
    // Where two clouds meet, one age passes into the other, or their border would show as an edge.
    const known = new Float32Array(sheet);
    for (let k = 0; k < sheet; k++) known[k] = own[k] < Infinity ? 1 : 0;
    soften(phase, 110);
    soften(known, 110);
    for (let k = 0; k < sheet; k++) phase[k] /= Math.max(known[k], 1e-3);
    heapDepth(inside, size, layers, texel, rise, range);
    const body = new Uint8Array(sheet * layers), top = new Float32Array(sheet);
    // clear air on a grid half as fine, each cell as near as its nearest corner
    const half = size / 2, floors = layers / 2, air = new Float32Array(half * half * floors).fill(beyond);
    for (let k = 0, cell = 0; k < layers; k++) for (let j = 0; j < size; j++) {
        const row = ((k >> 1) * half + (j >> 1)) * half;
        for (let i = 0; i < size; i++, cell++) if (inside[cell] > -range) air[row + (i >> 1)] = Math.min(air[row + (i >> 1)], Math.max(0, -inside[cell]));
    }
    spread(air, half, floors, texel * 2, rise * 2);
    const slip = Math.hypot(texel, texel, rise);
    for (let k = 0, cell = 0; k < layers; k++) for (let j = 0, at = 0; j < size; j++) {
        const row = ((k >> 1) * half + (j >> 1)) * half;
        for (let i = 0; i < size; i++, cell++, at++) {
            const v = inside[cell];
            if (v > -range) body[cell] = Math.round((Math.min(range, v) / range * 0.375 + 0.625) * 255);
            else body[cell] = Math.floor(Math.max(0, beyond - Math.max(range, air[row + (i >> 1)] - slip)) / (beyond - range) * 0.25 * 255);
            if (v > 0) top[at] = Math.max(top[at], (k + 0.5) * rise + Math.min(v, rise));
        }
    }
    const gap = outlineDistance(top, size, texel, reach), map = new Uint8Array(sheet * 4);
    // The map of heights falls off softly beside a cloud: lumps follow it, and where it dropped
    // to nothing inside one texel the surface would be too steep for a ray to find. (The mean
    // of the highest neighbours is never lower than the cloud itself.)
    const ofThree = (field, mean) => {
        for (const [step, next] of [[1, size], [size, 1]]) {
            const out = new Float32Array(sheet);
            for (let n = 0; n < size; n++) for (let m = 0, from = n * next; m < size; m++) {
                const a = field[from + (m ? m - 1 : size - 1) * step], b = field[from + m * step], c = field[from + (m < size - 1 ? m + 1 : 0) * step];
                out[from + m * step] = mean ? (a + b + c) / 3 : Math.max(a, b, c);
            }
            field = out;
        }
        return field;
    };
    const soft = ofThree(ofThree(top, false), true);
    for (let k = 0; k < sheet; k++) {
        map[k * 4] = Math.round(Math.min(1, soft[k] / ceiling) * 255);
        map[k * 4 + 1] = Math.floor(gap[k] / reach * 255);
        map[k * 4 + 2] = Math.round(phase[k] * 255);
        map[k * 4 + 3] = Math.round(core[k] * 255);
    }
    return { body, map, size, layers, tile, ceiling, range, beyond, reach, bulbs };
}

/**
 * Distance to the nearest of `cells`^3 jittered points in a wrapping cube, in
 * units of the point spacing: 0 on a point, about 1 in the creases between.
 */
function lumps(out, channel, size, cells, random) {
    const spacing = size / cells, n = size * size * size, reach = Math.ceil(spacing);
    const nearest = new Float32Array(n).fill(1);
    const wrap = Int32Array.from({ length: size + 2 * reach + 2 }, (_, v) => ((v - reach - 1) % size + size) % size);
    for (let k = 0; k < cells; k++) for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
        const x = (i + 0.08 + 0.84 * random()) * spacing, y = (j + 0.08 + 0.84 * random()) * spacing;
        const z = (k + 0.08 + 0.84 * random()) * spacing;
        for (let vz = Math.ceil(z - spacing - 0.5); vz + 0.5 < z + spacing; vz++) {
            const oz = (vz + 0.5 - z) / spacing, roomY = 1 - oz * oz;
            if (roomY <= 0) continue;
            const slab = wrap[vz + reach + 1] * size, ry = Math.sqrt(roomY) * spacing;
            for (let vy = Math.ceil(y - ry - 0.5); vy + 0.5 < y + ry; vy++) {
                const oy = (vy + 0.5 - y) / spacing, side = oy * oy + oz * oz;
                if (side >= 1) continue;
                const row = (slab + wrap[vy + reach + 1]) * size, rx = Math.sqrt(1 - side) * spacing;
                for (let vx = Math.ceil(x - rx - 0.5); vx + 0.5 < x + rx; vx++) {
                    const ox = (vx + 0.5 - x) / spacing, d2 = ox * ox + side, at = row + wrap[vx + reach + 1];
                    if (d2 < nearest[at]) nearest[at] = d2;
                }
            }
        }
    }
    let sum = 0;
    for (let at = 0; at < n; at++) {
        const v = Math.min(1, Math.sqrt(nearest[at]));
        sum += v;
        out[at * 4 + channel] = Math.round(v * 255);
    }
    return sum / n;
}

/** Smooth wrapping noise (three octaves of value noise), centred on 0.5. */
function drift(out, channel, size, cells, random) {
    const n = size * size * size, field = new Float32Array(n);
    let gain = 0.57, total = 0;
    for (let octave = 0, c = cells; octave < 3; octave++, c *= 2, gain *= 0.5) {
        total += gain;
        const lattice = new Float32Array(c * c * c);
        for (let k = 0; k < lattice.length; k++) lattice[k] = random();
        const low = new Int32Array(size), high = new Int32Array(size), soft = new Float64Array(size);
        for (let v = 0; v < size; v++) {
            const p = (v + 0.5) / size * c, i = Math.floor(p), f = p - i;
            low[v] = i % c; high[v] = (i + 1) % c; soft[v] = f * f * f * (f * (f * 6 - 15) + 10);
        }
        let at = 0;
        for (let z = 0; z < size; z++) {
            const z0 = low[z], z1 = high[z], fz = soft[z];
            for (let y = 0; y < size; y++) {
                const y0 = low[y], y1 = high[y], fy = soft[y];
                const a = (z0 * c + y0) * c, b = (z0 * c + y1) * c, d = (z1 * c + y0) * c, e = (z1 * c + y1) * c;
                for (let x = 0; x < size; x++, at++) {
                    const x0 = low[x], x1 = high[x], fx = soft[x];
                    const p = lattice[a + x0] + (lattice[a + x1] - lattice[a + x0]) * fx;
                    const q = lattice[b + x0] + (lattice[b + x1] - lattice[b + x0]) * fx;
                    const r = lattice[d + x0] + (lattice[d + x1] - lattice[d + x0]) * fx;
                    const s = lattice[e + x0] + (lattice[e + x1] - lattice[e + x0]) * fx;
                    const near = p + (q - p) * fy, far = r + (s - r) * fy;
                    field[at] += gain * (near + (far - near) * fz);
                }
            }
        }
    }
    for (let at = 0; at < n; at++) out[at * 4 + channel] = Math.round(Math.max(0, Math.min(1, (field[at] / total - 0.5) * 1.5 + 0.5)) * 255);
    return 0.5;
}

/**
 * Lumps at three sizes (R, G, B: `cells` per tile) and smooth drift noise (A).
 * `means` are the channel averages, the value a channel fades to.
 */
export function bakeLumpVolume({ size = 128, cells = [4, 9, 19], driftCells = 3, seed = 7 } = {}) {
    const random = seeded(seed), data = new Uint8Array(size * size * size * 4);
    const means = cells.map((count, channel) => lumps(data, channel, size, count, random));
    means.push(drift(data, 3, size, driftCells, random));
    return { data, size, cells, means };
}

/** The textures of one page. Later skies reuse them; nothing is baked twice. */
export function cloudShapeTextures(T) {
    const store = globalThis.__eanpaCloudShapes ??= new WeakMap();
    if (store.has(T.Data3DTexture)) return store.get(T.Data3DTexture);
    const cumulus = bakeCumulus();
    const billowBake = bakeLumpVolume({ size: 128, cells: [4, 9, 19], driftCells: 3, seed: 41 });
    const detailBake = bakeLumpVolume({ size: 96, cells: [5, 11, 23], driftCells: 4, seed: 97 });
    const finish = (texture, name, format = T.RGBAFormat) => {
        texture.name = name;
        texture.format = format;
        texture.type = T.UnsignedByteType;
        texture.wrapS = texture.wrapT = T.RepeatWrapping;
        texture.minFilter = texture.magFilter = T.LinearFilter;
        texture.generateMipmaps = false;
        texture.colorSpace = T.NoColorSpace;
        texture.needsUpdate = true;
        return texture;
    };
    const volume = (bake, name) => {
        const texture = new T.Data3DTexture(bake.data, bake.size, bake.size, bake.size);
        texture.wrapR = T.RepeatWrapping;
        texture.unpackAlignment = 1;
        return finish(texture, name);
    };
    const bodies = new T.Data3DTexture(cumulus.body, cumulus.size, cumulus.size, cumulus.layers);
    bodies.wrapR = T.ClampToEdgeWrapping;
    bodies.unpackAlignment = 1;
    const shapes = {
        bodies: finish(bodies, 'eanpa_cloud_bodies', T.RedFormat),
        cells: finish(new T.DataTexture(cumulus.map, cumulus.size, cumulus.size), 'eanpa_cloud_cells'),
        cumulus: { ceiling: cumulus.ceiling, range: cumulus.range, beyond: cumulus.beyond },
        billows: volume(billowBake, 'eanpa_cloud_billows'),
        detail: volume(detailBake, 'eanpa_cloud_detail'),
        billow: { cells: billowBake.cells, means: billowBake.means },
        fine: { cells: detailBake.cells, means: detailBake.means },
    };
    store.set(T.Data3DTexture, shapes);
    return shapes;
}
