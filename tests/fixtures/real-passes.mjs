// A renderer in node that really draws: the engine's own passes with the engine's own shaders, on numbers, without a graphics card.
//
//   const cpu = new Cpu(); cpu.floorY = () => field.uniforms.floorY.value;
//   await field.prepare(cpu, camera, 0); await field.traced;          // every pass of the snow over the meshes of the scene
//   cpu.picture(field.pictures.ground.texture).d;                       // what stands in a picture now
//   cpu.corners(surface.hem, camera);                                   // where the vertex shader puts every corner, with all it hands on
//   cpu.mesh(mesh, camera, into, { depth });                            // a mesh with its own pixels
//
// Full-screen passes, the scene from straight above and from below, strips and marks, the rain's picture from above.
import { THREE as T } from './real-shaders.mjs';
import { translate } from './wgsl-numbers.mjs';

/** triangles of all visible meshes in the world, instanced ones too: Float32Array of 9 numbers each */
export const trianglesOf = (root, keep = () => true) => {
    const out = [], a = new T.Vector3(), m = new T.Matrix4(), own = new T.Matrix4();
    root.updateMatrixWorld(true);
    root.traverseVisible((o) => {
        if (!o.isMesh || !keep(o)) return;
        const p = o.geometry.attributes.position, index = o.geometry.index?.array, n = index ? index.length : p.count, local = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { const k = index ? index[i] : i; local[i * 3] = p.getX(k); local[i * 3 + 1] = p.getY(k); local[i * 3 + 2] = p.getZ(k); }
        for (let c = 0; c < (o.isInstancedMesh ? o.count : 1); c++) {
            m.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(c, own); m.multiply(own); }
            const w = new Float32Array(local.length); for (let i = 0; i < n; i++) { a.fromArray(local, i * 3).applyMatrix4(m).toArray(w, i * 3); }
            out.push(w);
        }
    });
    const all = new Float32Array(out.reduce((s, w) => s + w.length, 0)); let o = 0; for (const w of out) { all.set(w, o); o += w.length; } return all;
};
/** heights (y) into `size` x `size` texels of a window of `span` metres around (cx, cz); NaN where nothing is */
export const heightsFrom = (tri, { cx, cz, span, size, below = false, into = new Float32Array(size * size).fill(NaN) }) => {
    const s = size / span, x0 = cx - span / 2, z0 = cz - span / 2;
    for (let i = 0; i < tri.length; i += 9) {
        const ax = (tri[i] - x0) * s - 0.5, ay = (tri[i + 2] - z0) * s - 0.5, bx = (tri[i + 3] - x0) * s - 0.5, by = (tri[i + 5] - z0) * s - 0.5, cx1 = (tri[i + 6] - x0) * s - 0.5, cy = (tri[i + 8] - z0) * s - 0.5;
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx1 - ax); if (Math.abs(area) < 1e-12) continue;
        const u0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx1))), u1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx1))), v0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), v1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy)));
        if (u0 > u1 || v0 > v1) continue;
        const ha = tri[i + 1], hb = tri[i + 4], hc = tri[i + 7];
        for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
            const w1 = ((u - ax) * (cy - ay) - (v - ay) * (cx1 - ax)) / area, w2 = ((bx - ax) * (v - ay) - (by - ay) * (u - ax)) / area, w0 = 1 - w1 - w2;
            if (w0 < 0 || w1 < 0 || w2 < 0) continue;
            const h = ha * w0 + hb * w1 + hc * w2, k = v * size + u, old = into[k]; if (!(below ? old <= h : old >= h)) into[k] = h;
        }
    }
    return into;
};

const CH = new Map([[T.RedFormat, 1], [T.RGFormat, 2], [T.RGBAFormat, 4], [T.RedIntegerFormat, 1], [T.DepthFormat, 1], [T.DepthStencilFormat, 1]]);
const half = (() => { const f = new Float32Array(1), i = new Int32Array(f.buffer); return (v) => { f[0] = v; const e = ((i[0] >> 23) & 255) - 127; if (v === 0 || v !== v) return v; if (e < -24) return 0; if (e > 15) return v > 0 ? 65504 : -65504; const s = Math.pow(2, Math.max(e, -14) - 10); return Math.round(v / s) * s; }; })();
const numbers = (v) => (typeof v === 'number' ? [v] : typeof v === 'boolean' ? [v] : v?.isColor ? [v.r, v.g, v.b] : v?.isMatrix4 || v?.isMatrix3 ? v.elements : v?.toArray ? v.toArray() : Array.isArray(v) ? v.flatMap((x) => (typeof x === 'number' ? [x] : numbers(x))) : ArrayBuffer.isView(v) ? v : null);

export class Cpu {
    constructor({ width = 960, height = 540, bits = 64 } = {}) {
        this.bits = bits;
        this.drawn = []; this.shadowMap = { enabled: true }; this.coordinateSystem = T.WebGPUCoordinateSystem; this.contextNode = null; this.target = null; this.autoClear = true; this.toneMapping = 0; this.toneMappingExposure = 1; this.outputColorSpace = 'srgb';
        this.kept = new WeakMap(); this.programs = new Map(); this.wide = width; this.tall = height; this.clear = [0, 0, 0, 0]; this.floorY = () => 0; this.times = {}; this.late = 0;
    }
    getRenderTarget() { return this.target; } setRenderTarget(t) { this.target = t; } getActiveCubeFace() { return 0; } getActiveMipmapLevel() { return 0; } getRenderObjectFunction() { return null; } setRenderObjectFunction() {} getPixelRatio() { return 1; } setPixelRatio() {}
    getMRT() { return null; } setMRT() {} getScissorTest() { return false; } setScissorTest() {} getClearColor(c) { return c; } getClearAlpha() { return 1; } setClearColor(c, a = 1) { const k = new T.Color(c); this.clear = [k.r, k.g, k.b, a]; }
    getDrawingBufferSize(v) { return v.set(this.wide, this.tall); } getSize(v) { return v.set(this.wide, this.tall); }
    /** the numbers of a texture: { d, w, h, c, linear, repeat } */
    picture(texture, target = null) {
        let p = this.kept.get(texture); if (p && texture.isDepthTexture) return p;
        if (!p && !target && !texture.isRenderTargetTexture && texture.image?.data) {
            const { data, width: w, height: h } = texture.image, c = CH.get(texture.format) ?? 4, d = texture.type === T.HalfFloatType ? Float32Array.from(data, T.DataUtils.fromHalfFloat) : texture.type === T.UnsignedByteType ? Float32Array.from(data, (v) => v / 255) : Float32Array.from(data);
            p = { d, w, h, c, n: texture.image.depth ?? 1, repeatR: texture.wrapR === T.RepeatWrapping }; this.kept.set(texture, p);
        }
        if (!p || (target && (p.w !== target.width || p.h !== target.height || p.c !== CH.get(texture.format)))) { const w = target?.width ?? texture.image?.width ?? 1, h = target?.height ?? texture.image?.height ?? 1, c = CH.get(texture.format) ?? 4; p = { d: new Float32Array(w * h * c), w, h, c }; this.kept.set(texture, p); }
        if (texture.isDepthTexture) return p;
        p.linear = texture.magFilter === T.LinearFilter || texture.magFilter === T.LinearMipmapLinearFilter; p.repeat = texture.wrapS === T.RepeatWrapping; p.type = texture.type; return p;
    }
    compile(mesh, world = null) {
        const material = mesh.material, key = material.uuid + '|' + material.version + (world?.lit ? '|lit' : ''); let made = this.programs.get(key); if (made) return made;
        const renderer = new T.WebGPURenderer(), { backend } = renderer; renderer.hasFeature = backend.hasFeature = () => true; backend.device = { limits: { maxUniformBufferBindingSize: 65536, maxStorageBufferBindingSize: 134217728 } };
        renderer.setRenderTarget(this.target ?? null);
        const builder = backend.createNodeBuilder(mesh, renderer); Object.assign(builder, { scene: world?.scene ?? new T.Scene(), camera: world?.camera ?? this.camera, material, clippingContext: null, fogNode: world?.fogNode ?? null, environmentNode: null, lightsNode: world?.lit ? new T.LightsNode().setLights(world.lights) : null });
        builder.context.material = material; builder.build();
        const all = [...builder.uniforms.vertex, ...builder.uniforms.fragment], channels = {}; for (const u of all) { const v = u.node?.value; if (v?.isTexture) channels[u.name] = CH.get(v.format) ?? 4; }
        const side = (text) => { const p = translate(text, { channels, bits: this.bits }); p.uniformOf = p.uniforms.map((n) => [n, all.find((u) => u.name === n.split('.').pop() || `${u.name}.value` === n)]); p.textureOf = p.textures.map((n) => [n, all.find((u) => u.name === n)]); p.missing = p.uniformOf.filter(([, u]) => !u).map(([n]) => n); return p; };
        made = { vertex: side(builder.vertexShader), fragment: side(builder.fragmentShader), updates: [...builder.updateNodes, ...(builder.updateBeforeNodes ?? [])], text: builder };
        this.programs.set(key, made); return made;
    }
    bind(program, mesh, camera) {
        const frame = { renderer: this, camera, object: mesh, material: mesh.material, scene: this.scene, time: 0, deltaTime: 0, frameId: ++this.late, renderId: this.late, updateMap: new WeakMap() };
        for (const n of program.updates) { try { n.updateReference?.(frame); n.update?.(frame); } catch (e) { if (!this.told) { this.told = true; console.log('an update failed:', String(e).slice(0, 200)); } } }
        for (const p of [program.vertex, program.fragment]) {
            const U = {}, X = {}; for (const [n, u] of p.uniformOf) if (u) { const v = numbers(u.node.value ?? u.node.array); if (v) U[n] = v; } for (const [n, u] of p.textureOf) if (u?.node?.value?.isTexture) X[n] = this.picture(u.node.value);
            p.bind(U, X);
        }
    }
    render(what, camera) {
        const target = this.target, t0 = performance.now(), name = what.isScene ? `scene into ${target?.texture?.name}` : what.material?.name; this.camera = camera;
        if (what.isScene) this.scene1(what, camera); else if (what.geometry.isInstancedBufferGeometry) { const p = this.picture(target.texture, target); if (this.autoClear) for (let i = 0; i < p.d.length; i++) p.d[i] = this.clear[i % p.c]; this.mesh(what, camera, p, { view: target.viewport.toArray() }); } else this.quad(what, camera);
        const t = this.times[name] ??= [0, 0]; t[0]++; t[1] += performance.now() - t0; this.drawn.push(name);
    }
    async renderAsync(what, camera) { this.render(what, camera); }
    scene1(scene, camera) {
        const target = this.target, p = this.picture(target.texture, target); scene.updateMatrixWorld();
        if (/rain-surface/.test(target.texture.name)) { this.rain(scene, camera, target, p); return; }
        // (leaves and stems take their share of the light one after the other)
        if (/crowns/.test(target.texture.name)) { p.d.fill(1); const list = []; scene.traverseVisible((o) => { if (o.isMesh && !o.isInstancedMesh && /^snow-crowns/.test(o.material?.name ?? '')) list.push(o); }); for (const o of list) this.mesh(o, camera, p, {}); return; }
        const below = camera.up.z > 0, tri = trianglesOf(scene, (o) => /^snow-heights/.test((Array.isArray(o.material) ? o.material.find((m) => /^snow-heights/.test(m.name)) : o.material)?.name ?? '')), span = camera.right - camera.left, size = p.w;
        const h = heightsFrom(tri, { cx: camera.position.x, cz: camera.position.z, span, size, below });
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const v = h[y * size + x], to = (below ? size - 1 - y : y) * size + x; p.d[to] = Number.isNaN(v) ? 0 : v - this.floorY(); }
    }
    /** the rain's own picture from above: normals in colour, and depth */
    rain(scene, camera, target, p) {
        const tri = trianglesOf(scene, (o) => o.material && !/^invisible/.test(o.material.name ?? '')), n = p.w, span = camera.right - camera.left, m = camera.matrixWorldInverse.elements, q = camera.projectionMatrix.elements, dt = target.depthTexture, z = new Float32Array(n * n).fill(1); p.d.fill(0);
        if (Math.abs(m[5]) > 1e-6 || Math.abs(m[2]) > 1e-6) { if (!this.toldRain) { this.toldRain = true; console.log('(the picture for the rain leans: left empty)'); } }
        else for (let i = 0; i < tri.length; i += 9) {
            const s = n / span, x0 = camera.position.x - span / 2, z0 = camera.position.z - span / 2, ax = (tri[i] - x0) * s - 0.5, ay = (tri[i + 2] - z0) * s - 0.5, bx = (tri[i + 3] - x0) * s - 0.5, by = (tri[i + 5] - z0) * s - 0.5, cx = (tri[i + 6] - x0) * s - 0.5, cy = (tri[i + 8] - z0) * s - 0.5, area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(area) < 1e-12) continue;
            const u0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), u1 = Math.min(n - 1, Math.floor(Math.max(ax, bx, cx))), v0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), v1 = Math.min(n - 1, Math.floor(Math.max(ay, by, cy))); if (u0 > u1 || v0 > v1) continue;
            const e = [tri[i + 3] - tri[i], tri[i + 4] - tri[i + 1], tri[i + 5] - tri[i + 2]], g = [tri[i + 6] - tri[i], tri[i + 7] - tri[i + 1], tri[i + 8] - tri[i + 2]], N = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], l = Math.hypot(...N) || 1;
            for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) { const w1 = ((u - ax) * (cy - ay) - (v - ay) * (cx - ax)) / area, w2 = ((bx - ax) * (v - ay) - (by - ay) * (u - ax)) / area, w0 = 1 - w1 - w2; if (w0 < 0 || w1 < 0 || w2 < 0) continue; const y = tri[i + 1] * w0 + tri[i + 4] * w1 + tri[i + 7] * w2, d = q[10] * (y - camera.position.y) * 1 + q[14], k = v * n + u; if (d < 0 || d >= z[k]) continue; z[k] = d; for (let c = 0; c < 3; c++) p.d[k * 4 + c] = Math.round((N[c] / l * 0.5 + 0.5) * 255) / 255; p.d[k * 4 + 3] = 1; }
        }
        this.kept.set(dt, { d: z, w: n, h: n, c: 1, linear: false });
    }
    /** rounds to what the picture can hold */
    round(p) { return p.type === T.HalfFloatType ? half : p.type === T.UnsignedByteType ? (v) => Math.round(Math.min(1, Math.max(0, v)) * 255) / 255 : (v) => v; }
    quad(mesh, camera) {
        const target = this.target, p = this.picture(target.texture, target), program = this.compile(mesh); this.bind(program, mesh, camera);
        const { main, out } = program.fragment, [vx, vy, vw, vh] = target.viewport.toArray(), c = p.c, to = new Float32Array(vw * vh * c), round = this.round(p), highest = mesh.material.blending === T.CustomBlending && mesh.material.blendEquation === T.MaxEquation;
        let o = 0; for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) { main(vx + x + 0.5, vy + y + 0.5, 0, 1); for (let k = 0; k < c; k++) to[o++] = round(out[k]); }
        o = 0; for (let y = 0; y < vh; y++) { let i = ((vy + y) * p.w + vx) * c; for (let x = 0; x < vw * c; x++, i++, o++) p.d[i] = highest ? Math.max(p.d[i], to[o]) : to[o]; }
    }
    /** the corners of a mesh, every instance: numbers of all outputs of its vertex shader */
    corners(mesh, camera, world = null) {
        const program = this.compile(mesh, world); this.bind(program, mesh, camera);
        const g = mesh.geometry, { inputs, outputs, main, out } = program.vertex, n = g.attributes.position.count, many = g.isInstancedBufferGeometry ? g.instanceCount : mesh.isInstancedMesh ? mesh.count : 1, width = out.length, all = new Float32Array(n * many * width);
        const own = program.text.getAttributesArray();          // (the places of instances stand in attributes that the shader brings along)
        const from = inputs.map((i) => { if (i.builtin) return { builtin: i.builtin, n: 1 }; const a = i.name === 'instanceMatrix' ? null : g.attributes[i.name] ?? own.find((q) => q.name === i.name)?.node?.attribute; if (!a) throw new Error(`no ${i.name} in ${mesh.name}`); const l = a.isInterleavedBufferAttribute; return { d: l ? a.data.array : a.array, s: l ? a.data.stride : a.itemSize, o: l ? a.offset : 0, n: i.n, has: a.itemSize, each: !!(a.isInstancedBufferAttribute || a.data?.isInstancedInterleavedBuffer) }; });
        const args = []; let o = 0;
        for (let i = 0; i < many; i++) for (let v = 0; v < n; v++) {
            args.length = 0; for (const a of from) { if (a.builtin) { args.push(a.builtin === 'instance_index' ? i : v); continue; } const b = (a.each ? i : v) * a.s + a.o; for (let k = 0; k < a.n; k++) args.push(k < a.has ? a.d[b + k] : k === 3 ? 1 : 0); }
            main(...args); for (let k = 0; k < width; k++) all[o++] = out[k];
        }
        const at = {}; let w = 0; for (const { name, n: k } of outputs) { at[name] = [w, k]; w += k; }
        return { all, width, n, many, at, index: g.index?.array ?? null, program };
    }
    /** draws a mesh with its own shader. into: a picture; view: the part of it that is drawn on (x y w h); depth: Float32Array for a depth test; world: for lights */
    mesh(mesh, camera, into, { depth = null, world = null, keep = null, peek = null, view = null }) {
        const [vx, vy, vw, vh] = view ?? [0, 0, into.w, into.h];
        const c = this.corners(mesh, camera, world), { program } = c, f = program.fragment, clip = c.at.builtinClipSpace[0], { w, h, d, c: ch } = into, round = this.round(into), m = mesh.material, op = m.blending === T.CustomBlending ? m.blendEquation : null, blend = !op && m.transparent, both = m.side === T.DoubleSide;
        const names = f.inputs.map((i) => (i.builtin ? { builtin: i.builtin, n: i.n } : { o: c.at[i.name][0], n: i.n })), plain = f.inputs.filter((i) => !i.builtin), slopes = plain.some((i) => i.slopes), index = c.index ?? Array.from({ length: c.n }, (_, i) => i), a = c.all, W = c.width; let pixels = 0;
        const total = names.reduce((s, n) => s + (n.builtin ? 0 : n.n), 0), args = new Array(f.inputs.reduce((s, i) => s + i.n * (i.slopes ? 3 : 1), 0));
        const tri = (P) => {      // three corners as arrays of numbers
            const s = P.map((p) => { const q = 1 / p[clip + 3]; return [(p[clip] * q * 0.5 + 0.5) * vw + vx, (0.5 - p[clip + 1] * q * 0.5) * vh + vy, p[clip + 2] * q, q]; }), [A, B, C] = s, area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); if (!(Math.abs(area) > 1e-9)) return;
            if (!both && area > 0) return;
            const x0 = Math.max(vx, Math.ceil(Math.min(A[0], B[0], C[0]) - 0.5)), x1 = Math.min(vx + vw - 1, Math.floor(Math.max(A[0], B[0], C[0]) - 0.5)), y0 = Math.max(vy, Math.ceil(Math.min(A[1], B[1], C[1]) - 0.5)), y1 = Math.min(vy + vh - 1, Math.floor(Math.max(A[1], B[1], C[1]) - 0.5));
            const share = (x, y) => { const u = ((x - A[0]) * (C[1] - A[1]) - (y - A[1]) * (C[0] - A[0])) / area, v = ((B[0] - A[0]) * (y - A[1]) - (B[1] - A[1]) * (x - A[0])) / area; return [1 - u - v, u, v]; };
            const at = (l, o) => { const k0 = l[0] * A[3], k1 = l[1] * B[3], k2 = l[2] * C[3], k = k0 + k1 + k2; return (P[0][o] * k0 + P[1][o] * k1 + P[2][o] * k2) / k; };
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const l = share(x + 0.5, y + 0.5); if (l[0] < 0 || l[1] < 0 || l[2] < 0) continue;
                const z = l[0] * A[2] + l[1] * B[2] + l[2] * C[2], i = y * w + x; if (depth && !(z < depth[i])) continue;
                let k = 0; for (const n of names) { if (n.builtin) { if (n.builtin === 'front_facing') args[k++] = area < 0; else { args[k++] = x + 0.5; args[k++] = y + 0.5; args[k++] = z; args[k++] = 1 / (l[0] * A[3] + l[1] * B[3] + l[2] * C[3]); } continue; } for (let j = 0; j < n.n; j++) args[k++] = at(l, n.o + j); }
                if (slopes) { const lx = share(x + 1.5, y + 0.5), ly = share(x + 0.5, y + 1.5); for (const n of names) if (!n.builtin) for (const s1 of [lx, ly]) for (let j = 0; j < n.n; j++) args[k++] = at(s1, n.o + j) - at(l, n.o + j); }
                f.main(...args); if (peek) peek(i, f.gone, args, z); if (f.gone) continue; pixels++;
                const out = f.out; if (keep) { if (keep(i, out, args) === false) continue; }
                for (let j = 0; j < ch; j++) { const v = round(out[j]), e = i * ch + j; d[e] = op !== null && m.blendDst === T.SrcColorFactor ? d[e] * v : op === T.MaxEquation ? Math.max(d[e], v) : op === T.MinEquation ? Math.min(d[e], v) : blend ? (j < 3 ? d[e] * (1 - out[3]) + v * out[3] : Math.max(d[e], out[3])) : v; }
                if (depth && m.depthWrite !== false) depth[i] = z;
            }
        };
        const near = 0.02, corner = (i, v) => a.subarray((i * c.n + v) * W, (i * c.n + v + 1) * W);
        for (let i = 0; i < c.many; i++) for (let t = 0; t < index.length; t += 3) {
            const P = [corner(i, index[t]), corner(i, index[t + 1]), corner(i, index[t + 2])], in1 = P.map((p) => p[clip + 3] > near); if (P.some((p) => p[clip + 3] !== p[clip + 3])) continue;
            if (in1.every(Boolean)) { tri(P); continue; } if (!in1.some(Boolean)) continue;
            const cut = []; for (let k = 0; k < 3; k++) { const p = P[k], q = P[(k + 1) % 3], pi = in1[k], qi = in1[(k + 1) % 3]; if (pi) cut.push(p); if (pi !== qi) { const s = (near - p[clip + 3]) / (q[clip + 3] - p[clip + 3]), r = new Float32Array(W); for (let j = 0; j < W; j++) r[j] = p[j] + (q[j] - p[j]) * s; cut.push(r); } }
            for (let k = 1; k + 1 < cut.length; k++) tri([cut[0], cut[k], cut[k + 1]]);
        }
        return { pixels, corners: c };
    }
    readRenderTargetPixelsAsync(target, x, y, w, h) {
        const p = this.picture(target.texture, target), is16 = target.texture.type === T.HalfFloatType, bytes = (is16 ? 2 : target.texture.type === T.FloatType ? 4 : 1) * p.c, row = Math.ceil(w * bytes / 256) * 256 / (bytes / p.c), all = is16 ? new Uint16Array(row * h) : new Float32Array(row * h);
        for (let j = 0; j < h; j++) for (let i = 0; i < w * p.c; i++) { const v = p.d[((y + j) * p.w + x) * p.c + i]; all[j * row + i] = is16 ? T.DataUtils.toHalfFloat(Math.max(-65504, Math.min(65504, v))) : v; }
        return Promise.resolve(all);
    }
}
