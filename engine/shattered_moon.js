// The destroyed moon: our own, far in the future, torn apart by the tides of the red giant. Its near side still
// looks at us, seas and all: a body whose crust has burst, plates and boulders that drift off, and a thin stream
// of rubble and dust along its old path. The star of the world lights it from wherever it stands: craters
// and the rim of the break throw their shadows, the body throws its own through the dust, and in the depth
// of the break the core still glows.
//
//   const moon = await makeShatteredMoon(THREE, { base: './assets/moon/', loadTexture });
//   scene.add(moon.group);                          // one unit is the moon's radius: scale and place it
//   moon.uniforms.sunDir.value.copy(towardsTheStar);
//   moon.update(seconds, camera);                   // turns it to the viewer, lets everything drift
//
// All of it was worked out beforehand (qa/bake-moon.py, from the relief of the real moon, NASA LOLA, and
// the same picture of it that the sky of the Earth uses; every plate wears the piece it broke out of). Two maps
// make the body: the old surface seen from its middle, and the broken face seen straight on; where they cut
// each other the picture is clipped. For shadows every place knows how high its horizon stands in eight
// directions. It is so far away that only its direction counts, never the viewer's place.
const decode = (text, Kind = Float32Array) => {
    const raw = atob(text), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Kind(bytes.buffer);
};
/** a square picture <-> directions: an octahedron laid flat, its +Z point in the middle */
const direction = (u, v) => {
    let x = u * 2 - 1, y = v * 2 - 1; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)];
    const l = Math.hypot(x, y, z); return [x / l, y / l, z / l];
};

export async function makeShatteredMoon(T, { base = './assets/moon/', loadTexture, data = null } = {}) {
    const { Fn, If, Discard, attribute, varying, vec2, vec3, vec4, float, texture, uniform, clamp, max, min, mix, smoothstep, normalize, dot, cross, cos, sin, sqrt, abs, mod, step } = T;
    const info = data ?? await (await fetch(base + 'moon.json')).json(), textures = [];
    const load = async (name, srgb) => {
        const map = await loadTexture(base + name, { srgb, mipmaps: true });
        Object.assign(map, { wrapS: T.ClampToEdgeWrapping, wrapT: T.ClampToEdgeWrapping, anisotropy: 4, needsUpdate: true });
        textures.push(map); return map;
    };
    const [skin, bumps, horizons, stone, facets, dust] = await Promise.all([load('body_color.jpg', true), load('body_normal.jpg'), load('body_horizons.png'),
        load('pieces_color.jpg', true), load('pieces_normal.jpg'), load('dust.png')]);
    /** Three pictures stand on top of each other in one: the k-th of them, counted from above. */
    const third = (map, at, k) => texture(map, vec2(at.x, at.y.add(2 - k).div(3)));

    const uniforms = {
        sunDir: uniform(new T.Vector3(0, 0.4, -0.9).normalize()),       // towards the star, in the world
        sunCol: uniform(new T.Color(1, 1, 1)), gain: uniform(2),
        shield: uniform(new T.Color(0.034, 0.078, 0.120)),              // the cool light on its night side
        ember: uniform(1),                                              // how hot the core still is
        time: uniform(0), pixel: uniform(1 / 120),                      // seconds; how much of its radius one pixel of the screen covers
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

    // ---------------------------------------------------------------- the body
    {
        const n = info.grid, row = n + 1, all = decode(info.bodies), count = row * row * 2, up = new Float32Array(count * 3), side = new Float32Array(count * 3), uv = new Float32Array(count * 2), index = [];
        const B = info.breakTo, U = info.breakAcross;
        for (let half = 0; half < 2; half++) for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
            const o = (half * row + j) * row + i, [x, y, z] = all.subarray(o * 3, o * 3 + 3), l = Math.hypot(x, y, z);
            uv.set([(half + i / n) / 2, 1 - j / n], o * 2);
            if (half) { up.set(B, o * 3); side.set(U, o * 3); continue; }
            const u = [x / l, y / l, z / l], a = 1 / (1 + Math.max(u[2], -0.9999));
            up.set(u, o * 3); side.set([1 - u[0] * u[0] * a, -u[0] * u[1] * a, -u[0]], o * 3);
        }
        // what the other map has cut away for certain is not drawn at all
        const at = (o) => [all[o * 3], all[o * 3 + 1], all[o * 3 + 2]], height = (p) => p[0] * B[0] + p[1] * B[1] + p[2] * B[2];
        const outside = (p) => { const h = height(p), r2 = p[0] ** 2 + p[1] ** 2 + p[2] ** 2; return r2 > 1.3 || r2 - h * h > 1.12; };
        for (let half = 0; half < 2; half++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const a = (half * row + j) * row + i, corners = [a, a + 1, a + row, a + row + 1];
            if (half ? corners.every((o) => outside(at(o))) : Math.hypot((i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1) > 1.02 || corners.every((o) => height(at(o)) > 0.72)) continue;
            index.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
        }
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
            const warm = third(dust, at, 2).b, flicker = sin(uniforms.time.mul(0.23).add(at.x.mul(90))).mul(sin(uniforms.time.mul(0.31).add(at.y.mul(70)))).mul(0.12).add(1);
            return texture(skin, at).rgb.mul(0.5).mul(star.mul(lit(n, free)).add(uniforms.shield.mul(cool(n)).mul(open))).add(hot(warm.mul(warm).mul(flicker)));
        })();
        add(g, material, 'broken moon');
    }

    // ---------------------------------------------------------------- what has broken off
    const pieces = info.pieces, spokes = decode(info.spokes), per = info.pieceGrid, table = new T.DataTexture(spokes, per + 1, (per + 1) * pieces, T.RedFormat, T.FloatType);
    table.needsUpdate = true; textures.push(table);
    const { bend } = info.stream, path = (q) => { const a = q / bend; return [bend * Math.sin(a), -bend * (1 - Math.cos(a)) + 0.05 * q, (q > 0 ? 0.22 : 0.10) * q]; };
    const places = decode(info.places), all = [];
    for (let i = 0; i < info.floating; i++) {
        const [kind, x, y, z, size, a, b, c, d, plate] = places.subarray(i * info.stride, (i + 1) * info.stride), large = size > 0.24 || plate > 0;
        // The large ones hang where they are; the small ones drift outwards along the stream, and new ones come after them.
        const q = bend * Math.asin(Math.max(-0.99, Math.min(0.99, x / bend))), m = path(q);
        all.push({ kind, size, plate, large, q, at: large ? [x, y, z] : [x - m[0], y - m[1], z - m[2]], turned: [a, b, c, d], chance: (i * 0.6180339887) % 1 });
    }
    /** One shape for all: a net of `cells` x `cells` squares over the octahedron; how far each corner reaches stands in the table. */
    const net = (cells, list) => {
        const row = cells + 1, position = new Float32Array(row * row * 3), cell = new Float32Array(row * row * 2), index = [], by = per / cells;
        for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) { position.set(direction(i / cells, j / cells), (j * row + i) * 3); cell.set([i * by, j * by], (j * row + i) * 2); }
        for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
            const a = j * row + i, b = a + 1, c = a + row, d = c + 1;      // (split along the edges of the octahedron)
            if ((i < cells / 2) === (j < cells / 2)) index.push(a, b, c, b, d, c); else index.push(a, b, d, a, d, c);
        }
        const g = new T.InstancedBufferGeometry(); g.setAttribute('position', new T.BufferAttribute(position, 3)); g.setAttribute('cell', new T.BufferAttribute(cell, 2)); g.setIndex(index);
        const put = (name, size, of) => { const v = new Float32Array(list.length * size); list.forEach((p, i) => v.set(of(p), i * size)); g.setAttribute(name, new T.InstancedBufferAttribute(v, size)); };
        put('piece', 4, (p) => [p.kind, p.size, p.chance, p.plate ? 2 : p.large ? 1 : 0]); put('floats', 4, (p) => [...p.at, p.q]); put('turned', 4, (p) => p.turned);
        g.instanceCount = list.length; return g;
    };
    const quatTurn = (q, v) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
    const quatTimes = (a, b) => vec4(a.xyz.mul(b.w).add(b.xyz.mul(a.w)).add(cross(a.xyz, b.xyz)), a.w.mul(b.w).sub(dot(a.xyz, b.xyz)));
    /** where a piece is and how it is turned now. small: 1 for those of a pixel or less */
    const float_ = (tiny) => {
        const piece = attribute('piece', 'vec4'), floats = attribute('floats', 'vec4'), chance = piece.z, t = uniforms.time, now = {};
        now.position = Fn(() => {
            const axis = normalize(vec3(sin(chance.mul(71)), cos(chance.mul(113)), sin(chance.mul(197).add(1)))).toVar(), fixed = step(0.5, piece.w), plate = step(1.5, piece.w);
            // plates only rock, boulders tumble, the smaller the faster
            const angle = mix(t.mul(float(0.010).div(piece.y.add(0.12))).mul(chance.sub(0.5).sign()), sin(t.mul(0.021).add(chance.mul(6.28))).mul(0.09), plate).mul(0.5);
            const spin = quatTimes(vec4(axis.mul(sin(angle)), cos(angle)), attribute('turned', 'vec4')).toVar();
            now.spin.assign(spin);
            const right = step(0, floats.w), from = mix(float(-4.3), float(0.92), right), length = mix(float(3.35), float(4.9), right);
            const drift = t.mul(chance.mul(0.0011).add(0.0007)), q = mix(mod(floats.w.sub(from).add(drift.mul(right.mul(2).sub(1))), length).add(from), floats.w, fixed).toVar();
            const a = q.div(bend), middle = vec3(sin(a).mul(bend), cos(a).oneMinus().mul(-bend).add(q.mul(0.05)), q.mul(mix(float(0.10), float(0.22), right)));
            const at = mix(middle.add(floats.xyz), floats.xyz.add(axis.mul(sin(t.mul(0.013).add(chance.mul(40))).mul(0.012))), fixed).toVar();
            now.at.assign(at);
            // (they come and go at the ends of the stream)
            const s = q.sub(from).div(length), size = piece.y.mul(mix(smoothstep(0, 0.04, s).mul(smoothstep(0.90, 1, s).oneMinus()), float(1), fixed)).toVar();
            const reach = T.textureLoad(table, T.ivec2(attribute('cell', 'vec2').add(vec2(0, piece.x.mul(per + 1))))).r;
            // What is smaller than a pixel is drawn as large as one and as much fainter: else it would flicker.
            if (tiny) { const across = size.mul(0.8), least = uniforms.pixel.mul(1.6); now.faint.assign(min(across.mul(across).div(least.mul(least)), 1)); size.assign(max(across, least).div(0.8)); }
            now.local.assign(T.positionGeometry);
            return at.add(quatTurn(spin, T.positionGeometry.mul(reach)).mul(size));
        });
        for (const [name, type] of [['spin', 'vec4'], ['at', 'vec3'], ['local', 'vec3'], ['faint', 'float']]) now[name] = T.varyingProperty(type, 'moon' + name);
        return now;
    };
    const big = all.filter((p) => p.large), middling = all.filter((p) => !p.large && p.size > 0.030), grains = all.filter((p) => !p.large && p.size <= 0.030);
    {
        const now = float_(false), material = own({});
        material.positionNode = now.position();
        const tile = varying(vec2(mod(attribute('piece', 'vec4').x, 4), T.floor(attribute('piece', 'vec4').x.div(4)))), cell = varying(attribute('cell', 'vec2')).div(per);
        const flat = tile.add(cell.mul(244 / 256).add(6 / 256)).div(4), at = vec2(flat.x, flat.y.oneMinus());
        material.colorNode = Fn(() => {
            const n = normalize(quatTurn(normalize(now.spin), texture(facets, at).rgb.mul(2).sub(1))).toVar(), p = T.positionLocal;
            return texture(stone, at).rgb.mul(0.5).mul(star.mul(lit(n, behind(now.at, 0.90, 1.02))).add(uniforms.shield.mul(cool(n))));
        })();
        add(net(24, big), material, 'plates and boulders'); add(net(8, middling), material, 'rubble');
    }
    {
        const now = float_(true), material = alone(own({ ...premultiplied }));
        material.positionNode = now.position();
        const n = normalize(quatTurn(normalize(now.spin), now.local));
        material.colorNode = vec3(0.17, 0.165, 0.155).mul(star.mul(lit(n, behind(now.at, 0.90, 1.02))).add(uniforms.shield)).mul(now.faint); material.opacityNode = now.faint;
        add(net(2, grains), material, 'grains');
    }

    // ---------------------------------------------------------------- the dust among it: one picture, worked out for light from six sides
    {
        const [x0, x1, y0, y1] = info.dust.box, g = new T.PlaneGeometry(x1 - x0, y1 - y0), material = alone(own({ ...premultiplied, depthTest: false, side: T.DoubleSide })), most = float(info.dust.most);
        material.colorNode = Fn(() => {
            const flat = T.uv(), slow = vec2(sin(flat.y.mul(21).add(uniforms.time.mul(0.021))), cos(flat.x.mul(34).add(uniforms.time.mul(0.017)))).mul(0.0022), at = flat.add(slow).toVar();
            const a = third(dust, at, 0).toVar(), b = third(dust, at, 1).toVar(), c = third(dust, at, 2).toVar(), w = sun.mul(sun), sq = (v) => v.mul(v), right = step(0, sun.x), up = step(0, sun.y), front = step(0, sun.z);
            const glows = w.x.mul(mix(sq(a.g), sq(a.r), right)).add(w.y.mul(mix(sq(b.r), sq(a.b), up))).add(w.z.mul(mix(sq(b.b).mul(1.8), sq(b.g), front))).mul(most);          // (dust before the star shines)
            const p = vec3(flat.x.mul(x1 - x0).add(x0), flat.y.mul(y1 - y0).add(y0), 0).toVar(); p.z.assign(p.x.mul(0.2));
            const core = sq(c.g).mul(info.dust.core * 0.9).mul(uniforms.ember);
            return vec4(star.mul(vec3(0.215, 0.215, 0.225)).mul(glows).mul(behind(p, 0.80, 1.15)).add(uniforms.shield.mul(sq(a.b).add(sq(b.g)).mul(most).mul(0.15))).add(vec3(4.2, 1.1, 0.25).mul(core)), sq(c.r));
        })();
        // (colour and cover come out of one sum)
        const both = material.colorNode; material.colorNode = both.rgb; material.opacityNode = both.a;
        const mesh = add(g, material, 'dust'); mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, 1.5);
    }

    const towards = new T.Vector3(), right = new T.Vector3(), up = new T.Vector3(), eye = new T.Vector3(), basis = new T.Matrix4(), back = new T.Quaternion(), size = new T.Vector2();
    let gone = false;
    return {
        group, uniforms, stats: { triangles: group.children.reduce((s, m) => s + m.geometry.index.count / 3 * (m.geometry.instanceCount ?? 1), 0), draws: group.children.length, pieces: all.length },
        /** seconds since anything; the camera, or nothing if the group is turned by the host */
        update(seconds, camera = null, height = globalThis.innerHeight || 1080) {
            uniforms.time.value = seconds;
            if (camera) {
                camera.getWorldPosition(eye); group.updateWorldMatrix(true, false);
                towards.copy(eye).sub(size && group.getWorldPosition(up)); const far = towards.length(); towards.divideScalar(far || 1);
                // upright in the sky, whatever way it goes
                right.set(0, 1, 0).cross(towards); if (right.lengthSq() < 1e-6) right.set(1, 0, 0); right.normalize(); up.copy(towards).cross(right);
                group.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, towards)); group.updateWorldMatrix(false, false);
                if (camera.isPerspectiveCamera) uniforms.pixel.value = far * 2 * Math.tan(camera.fov * Math.PI / 360) / height / Math.max(1e-6, group.scale.x);
            }
            sun.value.copy(uniforms.sunDir.value).normalize().applyQuaternion(group.getWorldQuaternion(back).invert());
        },
        disposeTextures() { if (gone) return; gone = true; for (const map of textures) map.dispose(); },
    };
}
