// The destroyed moon: our own, far in the future, torn apart by the tides of the red giant. Its near side still
// looks at us, seas and all: a body whose crust has burst, plates and boulders that drift off, and a thin stream
// of rubble and dust along its old path. The star of the world lights it from wherever it stands: craters
// and the rim of the break throw their shadows, the body throws its own through the dust, and in the depth
// of the break the core still glows.
//
//   const moon = await makeShatteredMoon(THREE, { base: './assets/moon/', loadTexture });
//   scene.add(moon.group);                          // one unit is the moon's radius: scale and place it
//   moon.uniforms.sunDir.value.copy(towardsTheStar);
//   moon.update(seconds, camera, height, hours);    // turns it to the viewer, moves every piece to where it is then
//
// Everything in it is in orbit around the Earth, each loose piece on a path of its own (pathOf, Hill's equations),
// so they swing, overtake each other, and some go round the body; and each turns and wobbles as a body of its shape
// does. A moment is worked out directly from the seconds of the page and the hour of the day: nothing adds up, any
// time can be shown at once, and the paths were chosen so that no piece ever touches another or the body.
//
// All of it was worked out beforehand (qa/bake-moon.py, from the relief of the real moon, NASA LOLA, and
// the same picture of it that the sky of the Earth uses; every plate wears the piece it broke out of). Two pictures
// make the body: its old surface, laid round the side that looks at us, and the break, a solid of thick blocks, worked
// out along the rays of the eye. That can be, since the moon always turns the same side to the viewer: so no pixel of
// the break is ever drawn out over a cliff. For shadows every place knows how high its horizon stands in eight
// directions. It is so far away that only its direction counts, never the viewer's place.
const decode = (text, Kind = Float32Array) => {
    const raw = atob(text), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Kind(bytes.buffer);
};
/** How the corners of a piece are numbered, for all kinds alike: `rings` of corners round the middle of its front, the same of its back, then its rim in
 *  `parts`, `rows` high. Every one of these is a chart of its own in the pictures, so the corners along their edges are there twice. */
const chartsOf = ({ around, rows, rings, parts }) => { const disc = rings.reduce((a, b) => a + b, 1), each = around / parts, strip = rows * (each + 1); return { disc, each, strip, corners: 2 * disc + parts * strip }; };
/** The net over them, against the clock as seen from outside. coarse: every fifth corner round the piece, for rubble */
export const netOf = (layout, coarse = false) => {
    const { rows, rings, parts } = layout, { disc, each, strip } = chartsOf(layout), g = coarse ? 5 : 1, index = [];
    for (let back = 0; back < 2; back++) {
        const o = back * disc, put = (a, b, c) => (back ? index.push(a, c, b) : index.push(a, b, c)), circles = []; let first = o;
        for (const many of rings) { if (!coarse || circles.length < 2) circles.push(Array.from({ length: many / g }, (_, i) => first + i * g)); first += many; }
        for (let k = 1; k < circles.length; k++) { const a = circles[k - 1], b = circles[k]; b.forEach((x, i) => { const y = b[(i + 1) % b.length], p = a[2 * i], q = a[2 * i + 1], r = a[(2 * i + 2) % a.length]; put(p, q, x); put(q, y, x); put(q, r, y); }); }
        circles.at(-1).forEach((a, i, all) => put(a, all[(i + 1) % all.length], o + disc - 1));
    }
    const heights = coarse ? [0, rows - 1] : Array.from({ length: rows }, (_, j) => j);
    for (let p = 0; p < parts; p++) for (let j = 1; j < heights.length; j++) for (let i = 0; i < each; i += g) { const [a, c] = [heights[j - 1], heights[j]].map((r) => 2 * disc + p * strip + r * (each + 1) + i); index.push(a, c, a + g, a + g, c, c + g); }
    return index;
};

// ---------------------------------------------------------------- how it moves
/** An orbit in seconds of the page and in hours of the day; how many seconds of turning an hour of the day brings; after how many of them all turning begins anew. */
export const PACE = { orbit: 420, orbitHours: 7, hour: 25, again: 7200 };
/** the farthest corner of a grain, in its own size */
export const GRAIN = 0.42;
const TAU = 2 * Math.PI, part = (x) => x - Math.floor(x);
/** A moment for the shaders, all of it small numbers however long the page has been open: the orbit's cosine and sine, how much of
 *  the `orbits` after which the paths repeat themselves is over, how much of the turning. hours: of the day, counted from any one. */
export const momentOf = (seconds, hours, orbits) => {
    const gone = seconds / PACE.orbit + hours / PACE.orbitHours;
    return [Math.cos(TAU * gone), Math.sin(TAU * gone), part(gone / orbits), part((seconds + hours * PACE.hour) / PACE.again)];
};
/**
 * Where a piece is, and how large (what drifts comes and goes at the ends of its way). Seen from the wreck, which goes round the
 * Earth itself: q along its path (+ to the right, where it comes from), u towards the Earth, v over the plane of the orbit, o the orbit's phase:
 *   q = q0 - 1.5 u0 o - 2 A sin(o + a)     u = u0 + A cos(o + a)     v = v0 + V cos(o + b)
 * So what is nearer to the Earth runs ahead and what is farther falls behind. way: q0 (or where the way begins), u0, v0, the way's length;
 * drift: how much of it was done at the start, laps in all; swing: A cos a, A sin a, V cos b, V sin b. Works on nodes and is tested on numbers.
 */
export const pathOf = (T, { way, drift, swing }, now, { bend, across, over }) => {
    const { vec3, float, smoothstep, step, mix, sin, cos, sqrt } = T, s = drift.x.add(drift.y.mul(now.z)).fract().toVar(), moves = step(0.5, drift.y.abs());
    const q = way.x.add(way.w.mul(s)).sub(swing.y.mul(now.x).add(swing.x.mul(now.y)).mul(2)).toVar(), a = q.div(bend);
    const u = way.y.add(swing.x.mul(now.x)).sub(swing.y.mul(now.y)), v = way.z.add(swing.z.mul(now.x)).sub(swing.w.mul(now.y));
    const middle = vec3(sin(a).mul(bend), cos(a).sub(1).mul(bend).add(q.mul(0.05)), q.mul(0.16).add(sqrt(q.mul(q).add(0.25)).sub(0.5).mul(0.06)));
    return { at: middle.add(vec3(...across).mul(u)).add(vec3(...over).mul(v)), size: mix(float(1), smoothstep(0, 0.06, s).mul(smoothstep(0.90, 1, s).oneMinus()), moves) };
};
/** The dust streams with it, away from the break and along the old path. Two pictures of it are carried along, each fades while it goes back to where
 *  it began, and not everywhere at once. here: a place in it (radii of the moon). Gives how far each of the two is carried, and the share of the second. */
export const dustOf = (T, here, now, { bend, orbits }) => {
    const { vec2, mix, max, sin, normalize, smoothstep } = T, from = here.sub(vec2(0.25, 0.02)).toVar(), far = from.length().toVar(), along = vec2(1, here.x.div(-bend).add(0.05)).mul(from.x.sign());
    const flow = normalize(mix(from.div(max(far, 0.01)), along, smoothstep(1.6, 3.2, far)).add(vec2(1e-5, 0))).mul(smoothstep(0.1, 0.9, far).mul(0.42)).toVar();
    const phase = now.z.mul(3 * orbits).add(sin(here.x.mul(1.3).add(here.y.mul(0.7))).mul(0.35)).add(sin(here.y.mul(2.1).sub(here.x.mul(0.6))).mul(0.25)).fract().toVar();
    return { one: flow.mul(phase.sub(0.5)), two: flow.mul(phase.add(0.5).fract().sub(0.5)), share: smoothstep(0.2, 0.8, phase.mul(2).sub(1).abs()) };
};
/** Which share of the dust on the way to a place lies before it. z: how near to us the place is; before: the share before each of three depths; depths: those
 *  between the one before which there is none and the one behind which there is none. */
export const beforeOf = (T, before, z, [none, a, b, c, all]) => {
    const { clamp, float } = T, part = (from, to) => clamp(float(from).sub(z).div(from - to), 0, 1);
    return before.x.mul(part(none, a)).add(before.y.sub(before.x).mul(part(a, b))).add(before.z.sub(before.y).mul(part(b, c))).add(before.z.oneMinus().mul(part(c, all)));
};
/** A small stone, worked out for one ray: what lies between six pairs of planes, its farthest corner at 1. from, along: a point of the ray and its
 *  direction in the stone's own space. Gives how thick the stone is there (less than nothing beside it) and the face that the ray sees. */
const CUTS = [[0.160, 0.919, 0.360, 0.576, 0.506], [-0.100, 0.441, -0.892, 0.472, 0.611], [0.802, 0.581, -0.140, 0.646, 0.541], [0.623, -0.773, 0.121, 0.524, 0.594], [0.833, 0.050, 0.552, 0.611, 0.681], [-0.900, 0.120, 0.420, 0.699, 0.559]];
export const stoneOf = (T, from, along) => {
    const { vec3, float, dot, step, mix, abs, min, max } = T, leaves = float(9).toVar(), enters = float(-9).toVar(), face = vec3(0, 0, 1).toVar();
    for (const [x, y, z, high, low] of CUTS) {
        const axis = vec3(x, y, z), a = dot(axis, from).toVar(), b = dot(axis, along).toVar(), ahead = step(0, b).toVar(), side = ahead.mul(2).sub(1).toVar(), steep = max(abs(b), 1e-4).toVar();
        const out = mix(float(low), float(high), ahead).sub(a.mul(side)).div(steep).toVar(), into = mix(float(high), float(low), ahead).add(a.mul(side)).div(steep).negate();
        face.assign(mix(face, axis.mul(side), step(out, leaves))); leaves.assign(min(leaves, out)); enters.assign(max(enters, into));
    }
    return { thick: leaves.sub(enters).toVar(), face };
};
/** How much of a grain a pixel sees. A stone has a rim as soft as a pixel; below four pixels it becomes a soft round dot with the light of the stone, as large as
 *  two pixels at least: so it neither blinks nor crawls as it moves on. over: place from its middle, in its own size; change: how much `thick` changes from
 *  pixel to pixel; size: its own in pixels, that of the dot in its own, the light of the dot. */
export const seenOf = (T, over, thick, change, size) => {
    const { dot, min, max, clamp, mix, smoothstep } = T, near = dot(over, over).div(size.y.mul(size.y)).min(1).oneMinus(), whole = smoothstep(2.2, 4, size.x);
    return { cover: mix(near.mul(near).mul(size.z), clamp(thick.div(max(change.mul(1.3), 1e-5)).add(0.5), 0, 1), whole), whole };
};
/** A grain so many pixels large, for seenOf(). (1.4 of its size squared is what a stone covers, 1.05 the light of a dot.) */
export const dotOf = (T, pixels) => { const { max, min, vec3 } = T, dot_ = max(pixels.mul(1.18), 1.8).div(pixels).toVar(); return vec3(pixels, dot_, min(T.float(1.385).div(dot_.mul(dot_)), 1)); };
/** How a piece turns: about an axis of its own, while that axis swings round a fixed direction, as every free body does that is no ball. The axis is its long one
 *  (slim: how much harder it is to turn over than to roll); but one plate, rank 3, turns in its plane like a wheel (wide: the same for that), since it lies before
 *  the most ragged part of the rim. Whole numbers of turns until all turning begins anew. */
export const turningOf = (i, { turned, rank, size }, kind) => {
    const plate = rank > 1, wheel = rank > 2, long = wheel ? kind.pole : kind.long, slim = wheel ? kind.wide : kind.slim;
    const chance = (k) => part(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453), [x, y, z, w] = turned, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const c = cross([x, y, z], long).map((v, k) => v + long[k] * w), d = cross([x, y, z], c), axis = long.map((v, k) => v + 2 * d[k]);          // (as it lies at the start)
    const e = cross(axis, Math.abs(axis[2]) < 0.99 ? [0, 0, 1] : [0, 1, 0]), l = Math.hypot(...e), f = cross(axis, e).map((v) => v / l), tilt = (wheel ? 18 : plate ? 18 + 24 * chance(1) : 22 + 34 * chance(1)) * Math.PI / 180;
    // (a plate turns over across our view, so that in time it shows its old face, its edge and its broken back; the wheel keeps its face to us)
    const over = Math.asin(Math.max(-1, Math.min(1, -axis[2] / Math.tan(tilt) / f[2]))), about = wheel ? Math.PI / 2 * Math.sign(f[2]) : plate ? chance(2) < 0.5 ? over : Math.PI - over : chance(2) * TAU, fixed = axis.map((v, k) => v * Math.cos(tilt) + (e[k] / l * Math.cos(about) + f[k] * Math.sin(about)) * Math.sin(tilt));
    // plates take three to five minutes, boulders one to two and a half, grains less than one
    const seconds = plate ? 170 + 110 * chance(3) : (26 + 130 * size ** 0.8) * (0.75 + 0.6 * chance(3)), both = PACE.again / seconds, swings = both / (1 + slim * Math.cos(tilt)) * (chance(4) < 0.5 ? 1 : -1);
    return { fixed, own: long, swings: Math.round(swings) || 1, rolls: Math.round(swings * slim * Math.cos(tilt)) };
};

export async function makeShatteredMoon(T, { base = './assets/moon/', loadTexture, data = null } = {}) {
    const { Fn, If, Discard, attribute, varying, vec2, vec3, vec4, float, texture, uniform, clamp, max, min, mix, smoothstep, normalize, dot, cross, cos, sin, sqrt, abs, mod, step } = T;
    const info = data ?? await (await fetch(base + 'moon.json')).json(), textures = [];
    const load = async (name, srgb) => {
        const map = await loadTexture(base + name, { srgb, mipmaps: true });
        Object.assign(map, { wrapS: T.ClampToEdgeWrapping, wrapT: T.ClampToEdgeWrapping, anisotropy: 4, needsUpdate: true });
        textures.push(map); return map;
    };
    const [skin, bumps, horizons, stone, facets, clouds] = await Promise.all([load('body_color.jpg', true), load('body_normal.jpg'), load('body_horizons.png'),
        load('pieces_color.jpg', true), load('pieces_normal.jpg'), load('dust.png')]);
    /** Three pictures stand on top of each other in one: the k-th of them, counted from above. */
    const third = (map, at, k) => texture(map, vec2(at.x, at.y.add(2 - k).div(3)));

    const uniforms = {
        sunDir: uniform(new T.Vector3(0, 0.4, -0.9).normalize()),       // towards the star, in the world
        sunCol: uniform(new T.Color(1, 1, 1)), gain: uniform(2),
        shield: uniform(new T.Color(0.034, 0.078, 0.120)),              // the cool light on its night side
        ember: uniform(1),                                              // how hot the core still is
        time: uniform(0), pixel: uniform(1 / 120),                      // seconds; how much of its radius one pixel of the screen covers
        now: uniform(new T.Vector4(1, 0, 0, 0)),                        // the moment of all paths: momentOf()
        far: uniform(12.3),                                             // how far away the viewer is, in its radii
    };
    const sun = uniform(new T.Vector3(0, 0, 1)), star = uniforms.sunCol.mul(uniforms.gain).mul(2.1);         // (towards the star in the moon's own space)
    const group = new T.Group(); group.name = 'shattered moon';

    // ---------------------------------------------------------------- light
    /** Dust-covered rock is as bright at its rim as in its middle: half Lommel and Seeliger, half Lambert. */
    const lit = (n, free) => {
        const at = max(dot(n, sun), 0).toVar(), to = max(n.z, 0);
        return at.div(max(at.add(to), 0.05)).mul(0.75).add(at.mul(0.25)).mul(free);
    };
    const cool = (n) => max(dot(n, vec3(0.30, 0.42, 0.86)), 0).mul(0.75).add(0.25);
    /** 1 in the light, 0 in the shadow that the body throws behind itself */
    const behind = (p, from, to) => {
        const along = dot(p, sun).toVar(), off = sqrt(max(dot(p, p).sub(along.mul(along)), 0));
        return max(smoothstep(from, to, off), smoothstep(-0.38, 0.22, along));          // (it begins softly, or a straight edge would cross the dust before the break)
    };
    /** the glow of something hot: the hotter, the yellower */
    const hot = (heat) => vec3(4.2, 1.7, 0.62).mul(vec3(heat, heat.mul(sqrt(heat)), heat.mul(heat))).mul(uniforms.ember);

    const own = (options) => new T.MeshBasicNodeMaterial({ fog: false, ...options });
    const add = (geometry, material, name) => {
        const mesh = new T.Mesh(geometry, material); mesh.name = name; mesh.frustumCulled = false;
        Object.assign(mesh.userData, { noSupportCheck: true, noWet: true }); group.add(mesh); return mesh;
    };
    // (Drawn straight into a scene that writes more than colour, a transparent material must fill those pictures too.)
    const alone = (material) => { if (T.mrt && !globalThis.EANPA_NO_MRT) material.mrtNode = T.mrt({ normal: vec4(0), metalrough: vec4(0) }); return material; };
    const premultiplied = { transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor };

    // ---------------------------------------------------------------- the dust: one picture of it, worked out for light from six sides
    // (four pictures in one; its outermost rows are empty and never looked at, or a small mip level would mix in the edge of the next)
    const [x0, x1, y0, y1] = info.dust.box, wide = vec2(x1 - x0, y1 - y0), sheet = (at, k) => texture(clouds, vec2(at.x, clamp(at.y, 0.01, 0.99).add(3 - k).div(4)));
    /** The dust on the way to a place: its light, and how much it covers. here: where the view to it crosses the middle of the moon; z: how near to us it lies,
     *  so that only what floats before it counts (without z: all of it). glow: the light of all the dust there, before and behind. */
    const dustAt = (here, z = null) => {
        const flat = here.sub(vec2(x0, y0)).div(wide).toVar(), slow = vec2(sin(flat.y.mul(21).add(uniforms.time.mul(0.021))), cos(flat.x.mul(34).add(uniforms.time.mul(0.017)))).mul(0.0022);
        const carried = dustOf(T, here, uniforms.now, info.stream), one = flat.add(slow).sub(carried.one.div(wide)).toVar(), two = flat.add(slow).sub(carried.two.div(wide)).toVar(), share = carried.share.toVar(), both = (k) => mix(sheet(one, k), sheet(two, k), share).toVar();
        const a = both(0), b = both(1), c = both(2), w = sun.mul(sun), sq = (v) => v.mul(v), right = step(0, sun.x), up = step(0, sun.y), front = step(0, sun.z);
        const glows = w.x.mul(mix(sq(a.g), sq(a.r), right)).add(w.y.mul(mix(sq(b.r), sq(a.b), up))).add(w.z.mul(mix(sq(b.b).mul(1.8), sq(b.g), front))).mul(info.dust.most);          // (dust before the star shines)
        const core = sq(c.g).mul(info.dust.core * 0.9).mul(uniforms.ember), all = sq(c.r).toVar();
        const light = star.mul(vec3(0.215, 0.215, 0.225)).mul(glows).mul(behind(vec3(here, here.x.mul(0.2)), 0.80, 1.15)).add(uniforms.shield.mul(sq(a.b).add(sq(b.g)).mul(info.dust.most * 0.15))).add(vec3(4.2, 1.1, 0.25).mul(core)).toVar();
        if (!z) return { glow: light, seen: vec4(light, all) };
        const covers = all.oneMinus().max(1e-3).pow(beforeOf(T, both(3), z, info.dust.depths)).oneMinus().toVar();
        return { glow: light, seen: vec4(light.mul(covers.div(max(all, 1e-3))), covers) };
    };
    /** Something solid of the colour `skin`, seen through the dust before it. That dust and what is behind it also throws light on it from all around:
     *  what is turned away from the star is black in empty space only. */
    const AROUND = 0.7;            // how much of the sky over a stone is dust as bright as what we see there
    const through = (colour, skin, place) => {
        const dust = dustAt(place.xy.mul(uniforms.far.div(uniforms.far.sub(place.z))).toVar(), place.z), seen = dust.seen.toVar();
        return colour.add(skin.mul(dust.glow).mul(AROUND)).mul(seen.a.oneMinus()).add(seen.rgb);
    };

    // ---------------------------------------------------------------- the body
    {
        const n = info.grid, row = n + 1, all = decode(info.bodies), count = row * row * 2, up = new Float32Array(count * 3), side = new Float32Array(count * 3), uv = new Float32Array(count * 2), index = [];
        for (let half = 0; half < 2; half++) for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
            const o = (half * row + j) * row + i, [x, y, z] = all.subarray(o * 3, o * 3 + 3), l = Math.hypot(x, y, z);
            uv.set([(half + i / n) / 2, 1 - j / n], o * 2);
            if (half) { up.set([0, 0, 1], o * 3); side.set(info.breakSide, o * 3); continue; }          // (its horizons stand over the plane of the picture)
            const u = [x / l, y / l, z / l], a = 1 / (1 + Math.max(u[2], -0.9999));
            up.set(u, o * 3); side.set([1 - u[0] * u[0] * a, -u[0] * u[1] * a, -u[0]], o * 3);
        }
        // (only the cells in which anything of their picture counts)
        const shown = decode(info.cells, Uint8Array);
        for (let c = 0; c < n * n * 2; c++) if (shown[c >> 3] >> (7 - c % 8) & 1) { const a = (Math.floor(c / n / n) * row + Math.floor(c / n) % n) * row + c % n; index.push(a, a + 1, a + row + 1, a, a + row + 1, a + row); }
        const g = new T.BufferGeometry();
        for (const [name, array, size] of [['position', all, 3], ['up', up, 3], ['side', side, 3], ['uv', uv, 2]]) g.setAttribute(name, new T.BufferAttribute(array, size));
        g.setIndex(index); g.computeBoundingSphere();
        const material = own({ side: T.DoubleSide });
        material.colorNode = Fn(() => {
            const at = T.uv(), a = third(horizons, at, 0).toVar(), b = third(horizons, at, 1).toVar(), c = third(horizons, at, 2).toVar();
            Discard(c.b.lessThan(0.5));
            const n = normalize(texture(bumps, at).rgb.mul(2).sub(1)).toVar(), u = normalize(varying(attribute('up', 'vec3'))).toVar(), s = normalize(varying(attribute('side', 'vec3'))).toVar(), o = cross(u, s);
            const first = vec4(a.rgb, b.r).toVar(), last = vec4(b.gb, c.rg).toVar();
            // the horizon towards the star, between the two of its eight directions that lie beside it
            const turn = T.atan(dot(sun, o), dot(sun, s)).div(Math.PI / 4).add(8).toVar(), near = (k) => max(abs(mod(turn.sub(k).add(4), 8).sub(4)).oneMinus(), 0);
            const horizon = dot(near(vec4(0, 1, 2, 3)), first).add(dot(near(vec4(4, 5, 6, 7)), last)).sub(0.5).mul(Math.PI);
            const free = smoothstep(-0.07, 0.07, T.asin(clamp(dot(sun, u), -1, 1)).sub(horizon));
            const open = clamp(dot(max(first.sub(0.5), 0).add(max(last.sub(0.5), 0)), vec4(1)).mul(-0.30).add(1), 0.12, 1);
            const warm = sheet(at, 2).b, flicker = sin(uniforms.time.mul(0.23).add(at.x.mul(90))).mul(sin(uniforms.time.mul(0.31).add(at.y.mul(70)))).mul(0.12).add(1);
            const own = texture(skin, at).rgb.mul(0.5).toVar();
            return through(own.mul(star.mul(lit(n, free)).add(uniforms.shield.mul(cool(n)).mul(open))).add(hot(warm.mul(warm).mul(flicker))), own.mul(open), varying(attribute('position', 'vec3')).toVar());
        })();
        add(g, material, 'broken moon');
    }

    // ---------------------------------------------------------------- what has broken off
    // the corners of every kind of piece, seen from its middle of mass, about which it turns, and where each lies in the pictures. There a length is as
    // many pixels on every piece and every side of it (what is much larger or smaller than others of its shape is a kind of its own)
    const { kinds, layout } = info, many = chartsOf(layout).corners, packed = decode(info.corners, Int16Array), corners = new Float32Array(kinds.length * many * 8);
    for (let i = 0; i < kinds.length * many; i++) { const [x, y, z, u, v] = packed.subarray(i * 5, i * 5 + 5), s = layout.unit / 32767; corners.set([x * s, y * s, z * s, 1, u / 32767, 1 - v / 32767], i * 8); }
    const table = new T.DataTexture(corners, many * 2, kinds.length, T.RGBAFormat, T.FloatType); table.needsUpdate = true; textures.push(table);
    const places = decode(info.places), all = [];
    for (let i = 0; i < info.floating; i++) {
        const [kind, size, rank, q, u, v, length, done, laps, ...rest] = places.subarray(i * info.stride, (i + 1) * info.stride), turned = rest.slice(4);
        all.push({ kind, size, large: rank > 0, way: [q, u, v, length], drift: [done, laps], swing: rest.slice(0, 4), turned, ...turningOf(i, { turned, rank, size }, kinds[kind]) });
    }
    /** all that is said of the pieces of a list, in one buffer (a browser gives a shader eight) */
    const each = (g, list) => {
        const said = { piece: (p) => [p.kind, p.size, ...p.drift], way: (p) => p.way, swing: (p) => p.swing, turned: (p) => p.turned, swung: (p) => [...p.fixed, p.swings], rolled: (p) => [...p.own, p.rolls] }, names = Object.keys(said), stride = names.length * 4;
        const rows = new T.InstancedInterleavedBuffer(new Float32Array(list.length * stride), stride); list.forEach((p, i) => names.forEach((name, k) => rows.array.set(said[name](p), i * stride + k * 4)));
        names.forEach((name, k) => g.setAttribute(name, new T.InterleavedBufferAttribute(rows, 4, k * 4)));
        g.instanceCount = list.length; return g;
    };
    /** One net for all kinds; its corners know only their number (x), the table knows the rest. */
    const net = (coarse, list) => {
        const index = netOf(layout, coarse), used = [...new Set(index)].sort((a, b) => a - b), at = new Map(used.map((c, i) => [c, i])), position = new Float32Array(used.length * 3); used.forEach((c, i) => { position[i * 3] = c; });
        const g = new T.InstancedBufferGeometry(); g.setAttribute('position', new T.BufferAttribute(position, 3)); g.setIndex(index.map((c) => at.get(c)));
        return each(g, list);
    };
    const quatTurn = (q, v) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
    const quatTimes = (a, b) => vec4(a.xyz.mul(b.w).add(b.xyz.mul(a.w)).add(cross(a.xyz, b.xyz)), a.w.mul(b.w).sub(dot(a.xyz, b.xyz)));
    const quatAbout = (axis, turns) => vec4(axis.mul(sin(turns.mul(Math.PI))), cos(turns.mul(Math.PI)));
    const said = (name) => attribute(name, 'vec4'), carry = (type, name) => T.varyingProperty(type, 'moon' + name);
    /** where a piece is, how large and how it is turned at this moment */
    const adrift = () => {
        const piece = said('piece').toVar(), { now } = uniforms, swung = said('swung'), rolled = said('rolled'), { at, size } = pathOf(T, { way: said('way'), drift: piece.zw, swing: said('swing') }, now, info.stream);
        return { kind: piece.x, at, size: piece.y.mul(size).toVar(), spin: quatTimes(quatTimes(quatAbout(swung.xyz, swung.w.mul(now.w)), said('turned')), quatAbout(rolled.xyz, rolled.w.mul(now.w))).toVar() };
    };
    const big = all.filter((p) => p.large), middling = all.filter((p) => !p.large && p.size > 0.050), grains = all.filter((p) => !p.large && p.size <= 0.050);
    {
        const material = own({}), turned = carry('vec4', 'spin'), where = carry('vec3', 'place'), at = carry('vec2', 'sheet');
        material.positionNode = Fn(() => {
            const { kind, at: middle, size, spin } = adrift(), told = (k) => T.textureLoad(table, T.ivec2(vec2(T.positionGeometry.x.mul(2).add(k), kind).add(0.5))), place = middle.add(quatTurn(spin, told(0).xyz).mul(size)).toVar();
            turned.assign(spin); where.assign(place); at.assign(told(1).xy); return place;
        })();
        material.colorNode = Fn(() => {
            const n = normalize(quatTurn(normalize(turned), texture(facets, at).rgb.mul(2).sub(1))).toVar();
            const own = texture(stone, at).rgb.mul(0.5).toVar();
            return through(own.mul(star.mul(lit(n, behind(where, 0.90, 1.02))).add(uniforms.shield.mul(cool(n)))), own.mul(max(n.z, 0).mul(0.4).add(0.6)), where);
        })();
        add(net(false, big), material, 'plates and boulders'); add(net(true, middling), material, 'rubble');
    }
    {
        // Grains, a pixel or a few in size: each is a small square turned to us, and in every pixel of it a stone is worked out that turns like the others.
        const material = alone(own({ ...premultiplied })), turned = carry('vec4', 'spin'), where = carry('vec3', 'place'), over = carry('vec2', 'over'), from = carry('vec3', 'from'), along = carry('vec3', 'along'), pixels = carry('vec3', 'pixels');
        material.positionNode = Fn(() => {
            const { at, size, spin } = adrift(), reach = max(size.mul(GRAIN), 1e-6).toVar(), seen = dotOf(T, reach.div(uniforms.pixel)).toVar();
            const flat = T.positionGeometry.xy.mul(max(seen.y, seen.x.reciprocal().add(1))).toVar(), against = vec4(spin.xyz.negate(), spin.w).toVar(), place = at.add(vec3(flat.mul(reach), 0)).toVar();
            turned.assign(spin); where.assign(place); over.assign(flat); from.assign(quatTurn(against, vec3(flat, 0))); along.assign(quatTurn(against, vec3(0, 0, 1))); pixels.assign(seen); return place;
        })();
        const both = Fn(() => {
            const spin = normalize(turned).toVar(), { thick, face } = stoneOf(T, from, along), seen = seenOf(T, over, thick, T.fwidth(thick), pixels), cover = seen.cover.toVar(), round = over.div(pixels.y).toVar();
            const n = normalize(mix(vec3(round, sqrt(max(dot(round, round).oneMinus(), 0))), quatTurn(spin, face), seen.whole)).toVar();          // (a dot is lit like a ball, or it would blink from face to face)
            // when one of its faces stands between the star and the eye it glints, for a second or two
            const glint = abs(dot(quatTurn(spin, vec3(0.36, 0.48, 0.80)), normalize(sun.add(vec3(0, 0, 1))))).pow(24).mul(1.6).add(0.92);
            const own = vec3(0.17, 0.165, 0.155);
            return vec4(through(own.mul(star.mul(lit(n, behind(where, 0.90, 1.02))).mul(glint).add(uniforms.shield)), own, where).mul(cover), cover);
        })();
        material.colorNode = both.rgb; material.opacityNode = both.a;
        const g = new T.InstancedBufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 1, 3, 2]);
        add(each(g, grains), material, 'grains');
    }

    // ---------------------------------------------------------------- the dust against the sky: behind all of it (what stands before it has looked through its own share)
    {
        // (no piece ever goes as far back as it hangs. By so much it is larger there, and seems to stand in the middle; two-sided, it would be drawn twice)
        const depth = 2.7, g = new T.PlaneGeometry(x1 - x0, y1 - y0), material = alone(own({ ...premultiplied, side: T.DoubleSide, forceSinglePass: true })), mesh = add(g, material, 'dust'); g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0); mesh.position.z = -depth;
        material.positionNode = vec3(T.positionGeometry.xy.mul(uniforms.far.add(depth).div(uniforms.far)), 0);
        // (colour and cover come out of one sum)
        const both = Fn(() => dustAt(T.uv().mul(wide).add(vec2(x0, y0)).toVar()).seen)(); material.colorNode = both.rgb; material.opacityNode = both.a;
    }

    const towards = new T.Vector3(), right = new T.Vector3(), up = new T.Vector3(), eye = new T.Vector3(), basis = new T.Matrix4(), back = new T.Quaternion(), size = new T.Vector2();
    let gone = false;
    return {
        group, uniforms, stats: { triangles: group.children.reduce((s, m) => s + m.geometry.index.count / 3 * (m.geometry.instanceCount ?? 1), 0), draws: group.children.length, pieces: all.length },
        /** seconds since anything; the camera, or nothing if the group is turned by the host; hours of the day, counted from one at which nobody sees it start anew */
        update(seconds, camera = null, height = globalThis.innerHeight || 1080, hours = 0) {
            uniforms.time.value = seconds; uniforms.now.value.set(...momentOf(seconds, hours, info.stream.orbits));
            if (camera) {
                camera.getWorldPosition(eye); group.updateWorldMatrix(true, false);
                towards.copy(eye).sub(size && group.getWorldPosition(up)); const far = towards.length(); towards.divideScalar(far || 1);
                // upright in the sky, whatever way it goes
                right.set(0, 1, 0).cross(towards); if (right.lengthSq() < 1e-6) right.set(1, 0, 0); right.normalize(); up.copy(towards).cross(right);
                group.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, towards)); group.updateWorldMatrix(false, false);
                uniforms.far.value = Math.max(2, far / Math.max(1e-6, group.scale.x));
                if (camera.isPerspectiveCamera) uniforms.pixel.value = far * 2 * Math.tan(camera.fov * Math.PI / 360) / height / Math.max(1e-6, group.scale.x);
            }
            sun.value.copy(uniforms.sunDir.value).normalize().applyQuaternion(group.getWorldQuaternion(back).invert());
        },
        disposeTextures() { if (gone) return; gone = true; for (const map of textures) map.dispose(); },
    };
}
