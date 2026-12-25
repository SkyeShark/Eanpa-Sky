// Loads the ringworld's land (qa/bake-ring-land.py makes it) and makes the tile of its waves and clouds.
import { makeRingSwell } from '../engine/ring_swell.js';

const MAGIC = 0x48474e52; // "RNGH", little endian

/** The land's heights for its triangles: half floats, rows from the rim at -x to the one at +x. */
export function decodeRingHeights(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 16) throw new Error('Truncated ring heights header');
    const header = new DataView(buffer);
    const width = header.getUint32(8, true), height = header.getUint32(12, true);
    if (header.getUint32(0, true) !== MAGIC || header.getUint32(4, true) !== 1) throw new Error('Unsupported ring heights format');
    if (!width || !height || width > 8192 || height > 8192 || buffer.byteLength !== 16 + width * height * 2) {
        throw new Error('Invalid ring heights dimensions or payload length');
    }
    return { width, height, data: new Uint16Array(buffer, 16, width * height) };
}

/**
 * A small tile that joins on all sides: r, g slopes of waves, b gusts that roughen the sea, a the
 * billows of far clouds. Every wave fits the tile a whole number of times.
 */
export function makeRingTile(size = 256) {
    const random = (() => { let s = 20231; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const waves = [], gusts = [];
    while (waves.length < 18) {
        const long = 3 + 34 * random() ** 1.6, turn = 0.5 + (random() - 0.5) * 2.1, kx = Math.round(long * Math.cos(turn)), ky = Math.round(long * Math.sin(turn));
        if (kx || ky) waves.push([kx, ky, random(), 0.5 / Math.sqrt(waves.length + 2)]);
    }
    while (gusts.length < 10) {
        const kx = Math.round((random() * 2 - 1) * 5), ky = Math.round((random() * 2 - 1) * 5), long = Math.hypot(kx, ky);
        if (long > 0.9 && long < 5.2) gusts.push([kx, ky, random(), 1 / long ** 0.8]);
    }
    const sine = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i / 4096 * Math.PI * 2));
    const wave = (kx, ky, phase, x, y) => sine[(((kx * x + ky * y) / size + phase) * 4096 | 0) & 4095];
    // Billows are heaps of balls, each on the shoulders of a larger one: distances to scattered points, at four sizes.
    const grids = [4, 7, 14, 29].map((n) => ({ n, points: Float32Array.from({ length: n * n * 2 }, random) }));
    const ball = ({ n, points }, x, y) => {
        const gx = x / size * n, gy = y / size * n, ix = Math.floor(gx), iy = Math.floor(gy); let near = 9;
        for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
            const k = (((iy + j + n) % n) * n + (ix + i + n) % n) * 2, dx = ix + i + points[k] - gx, dy = iy + j + points[k + 1] - gy;
            near = Math.min(near, dx * dx + dy * dy);
        }
        return 1 - Math.sqrt(near);
    };
    const data = new Uint8Array(size * size * 4), byte = (v) => Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let a = 0, b = 0, c = 0, d = 0;
        for (const [kx, ky, phase, high] of waves) { const s = wave(kx, ky, phase, x, y) * high / Math.hypot(kx, ky); a += s * kx; b += s * ky; }
        for (const [kx, ky, phase, high] of gusts) c += wave(kx, ky, phase, x + a * 3, y + b * 3) * high;
        grids.forEach((grid, i) => { d += ball(grid, x + c * 2.6, y - c * 2) * 0.55 ** i; });
        data.set([byte(a * 0.55), byte(b * 0.55), byte(c * 0.32), byte((d - 1.05) * 1.35)], (y * size + x) * 4);
    }
    return { data, width: size, height: size };
}

const at = (name) => new URL(`../assets/ringworld/${name}`, import.meta.url);
const fetched = async (name) => {
    const response = await fetch(at(name));
    if (!response.ok) throw new Error(`${name} fetch failed: ${response.status}`);
    return response;
};
const picture = async (name) => {
    // (numbers, not colours: nobody may correct them)
    const bitmap = await createImageBitmap(await (await fetched(name)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0); bitmap.close();
    return context.getImageData(0, 0, canvas.width, canvas.height);
};

// The textures outlive sky and quality rebuilds, like the shared image cache.
let pendingTextures = null;
export function loadRingRelief(THREE) {
    if (!pendingTextures) pendingTextures = (async () => {
        const [heights, ground, height8, relief, waters] = await Promise.all([
            fetched('ring_heights.bin.gz').then((r) => r.arrayBuffer()), picture('ring_ground.jpg'), picture('ring_height.jpg'), picture('ring_relief.jpg'), picture('ring_waters.png'),
        ]);
        const packed = new Uint8Array(heights);
        const plain = packed[0] === 0x1f && packed[1] === 0x8b
            ? await new Response(new Blob([heights]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : heights;
        const decoded = decodeRingHeights(plain), { width, height } = ground;
        for (const other of [height8, relief, waters]) if (other.width !== width || other.height !== height) throw new Error('The pictures of the ring differ in size');
        // Two textures of four channels: plants, tone, height, cover of water; slopes, openness, settlements.
        const a = new Uint8Array(ground.data.buffer), b = new Uint8Array(relief.data.buffer), c = waters.data, h = height8.data;
        for (let i = 0; i < a.length; i += 4) { a[i + 2] = h[i]; a[i + 3] = c[i]; b[i + 3] = c[i + 1]; }
        const texture = (name, data, w, h, options = {}) => Object.assign(new THREE.DataTexture(data, w, h, options.format ?? THREE.RGBAFormat, options.type ?? THREE.UnsignedByteType), {
            name, colorSpace: THREE.NoColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter,
            // The band is seen from tens of times its width away and at flat angles.
            minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true }, options.set);
        const tile = makeRingTile(), swell = makeRingSwell((x, y) => h[(y * width + x) * 4] / 255, ground), lag = new Uint16Array(swell.width * swell.height * 4);
        for (let i = 0; i < swell.behind.length; i++) [swell.behind[i], swell.arrives[i], 0, 1].forEach((v, k) => { lag[i * 4 + k] = THREE.DataUtils.toHalfFloat(v); });
        return {
            repeat: 3,
            ground: texture('ring_ground', a, width, height, { set: { wrapT: THREE.ClampToEdgeWrapping } }),
            relief: texture('ring_relief', b, width, height, { set: { wrapT: THREE.ClampToEdgeWrapping } }),
            tile: texture('ring_tile', tile.data, tile.width, tile.height),
            swell: texture('ring_swell', lag, swell.width, swell.height, { type: THREE.HalfFloatType, set: { wrapT: THREE.ClampToEdgeWrapping, generateMipmaps: false, minFilter: THREE.LinearFilter, anisotropy: 1 } }),
            heights: texture('ring_heights', decoded.data, decoded.width, decoded.height, { format: THREE.RedFormat, type: THREE.HalfFloatType }),
        };
    })().catch((error) => { pendingTextures = null; throw error; });
    return pendingTextures;
}
