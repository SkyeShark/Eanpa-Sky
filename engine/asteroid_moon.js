// ASTEROID MOON — bake-once asset pipeline + thin runtime loader.
// Recipe: subdivided irregular chunk → tileable height + MATCHING
// albedo (AI-generated) → TESSELLATED HIGH-POLY (analytic potato evaluated
// per sub-vertex, NOT interpolated) displaced from the height into REAL
// crater geometry → bake down to the runtime mesh's 1:1 UV: shaded albedo
// (cavity + slope, light-neutral) AND an OBJECT-SPACE NORMAL atlas from the
// high-poly — crater interiors then shade dynamically under the moving sun,
// which is where the depth read comes from (vertex displacement alone on a
// runtime-density mesh leaves craters as painted shadow-circles).
// Bake runs ONCE via bakeAsteroidMoon (a tool, not engine behavior); the
// engine only ever loads the three artifacts with makeAsteroidMoon.
//
// BAKE (once, from a browser bake scene):
//   const directory = await showDirectoryPicker();
//   const writeArtifact = async (name, data) => {
//       const file = await directory.getFileHandle(name, { create: true });
//       const output = await file.createWritable();
//       await output.write(data); await output.close();
//   };
//   const out = await globalThis.bakeAsteroidMoon({ renderer,
//       textures: { height, albedo }, writeArtifact });
//   → writes asteroid_moon_mesh.f32 + asteroid_moon_baked.png +
//     asteroid_moon_normal.png; returns { mesh } for the lookdev turntable
// RUNTIME (any scene — ASSETS values are base64 CONTENT, decode the mesh
// with b64toArrayBuffer; load normal atlas WITHOUT srgb):
//   const moon = await globalThis.makeAsteroidMoon({ meshBytes, baked, normal });
//   scene.add(moon.mesh);   // unit-ish radius — scale/orbit is the scene's job

globalThis._asteroidGeoFromArrays = function (pos, norm, uvA) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
    return geo;
};

// CELESTIAL-BODY material (same treatment as the sky system's standard moon
// and rock planet): UNLIT self-emissive — scene lights/fog/aerial haze blow a
// lit Standard material out to a white blob at sky distances. Shading is the
// body's OWN analytic lambert: baked object-space normals rotated by the
// model matrix vs a sun-direction uniform, with a wrap floor for sky-shine.
// Feed uniforms per frame: sunDir (copy sky.sunDir), sunCol (palette sun).
globalThis._asteroidMoonMaterial = function (bakedTex, normalTex) {
    const T3 = THREE;
    const uSunDir = T3.uniform(new T3.Vector3(0, 0.4, -0.9).normalize());
    const uSunCol = T3.uniform(new T3.Color(1, 1, 1));
    const uGain = T3.uniform(2.0);
    const mat = new T3.MeshBasicNodeMaterial({ fog: false });
    const alb = T3.texture(bakedTex, T3.uv()).rgb;
    let lit;
    if (normalTex) {
        const nObj = T3.texture(normalTex, T3.uv()).xyz.mul(2).sub(1);
        const nWorld = T3.normalize(T3.modelWorldMatrix.mul(T3.vec4(nObj, 0)).xyz);
        lit = T3.max(T3.dot(nWorld, uSunDir), 0).mul(0.92).add(0.08);
    } else {
        const nWorld = T3.normalize(T3.modelWorldMatrix.mul(T3.vec4(T3.normalLocal, 0)).xyz);
        lit = T3.max(T3.dot(nWorld, uSunDir), 0).mul(0.92).add(0.08);
    }
    mat.colorNode = alb.mul(lit).mul(uSunCol).mul(uGain);
    return { mat, uniforms: { sunDir: uSunDir, sunCol: uSunCol, gain: uGain } };
};

globalThis.bakeAsteroidMoon = async function ({ renderer, textures = {}, writeArtifact = null, opts = {} } = {}) {
    const T3 = THREE;
    const { vec2, vec3, float, texture, normalize, clamp, abs, attribute } = T3;
    const SEED = opts.seed ?? 7;
    const TILE = opts.tile ?? 2.2;
    const AMP = opts.reliefAmp ?? 0.055;
    const SQ = opts.squash ?? [1.15, 0.82, 1.0];
    const W = opts.bakeSize ?? 1024;
    const HSUB = opts.hiSub ?? 4;                    // high-poly: HSUB² sub-tris per base face
    for (const t of [textures.height, textures.albedo]) if (t) t.wrapS = t.wrapT = T3.RepeatWrapping;

    // ---- the analytic potato: radius as a pure function of direction, so
    // the high-poly evaluates the TRUE smooth surface at any density ----
    const h3 = (x, y, z) => {
        const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + SEED * 91.3) * 43758.5453;
        return v - Math.floor(v);
    };
    const vn3 = (x, y, z) => {
        const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
        const xf = x - xi, yf = y - yi, zf = z - zi;
        const s = (t) => t * t * (3 - 2 * t);
        const sx = s(xf), sy = s(yf), sz = s(zf);
        let acc = 0;
        for (let dz = 0; dz <= 1; dz++) for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
            acc += h3(xi + dx, yi + dy, zi + dz) * ((dx ? sx : 1 - sx) * (dy ? sy : 1 - sy) * (dz ? sz : 1 - sz));
        }
        return acc;
    };
    const potato = (d, out) => {
        const r = 1
            + (vn3(d.x * 1.4 + 9, d.y * 1.4, d.z * 1.4) - 0.5) * 0.52
            + (vn3(d.x * 3.1, d.y * 3.1 + 4, d.z * 3.1) - 0.5) * 0.18;
        return out.set(d.x * r * SQ[0], d.y * r * SQ[1], d.z * r * SQ[2]);
    };
    const uvOf = (d) => [Math.atan2(d.z, d.x) / (Math.PI * 2) + 0.5,
        Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI + 0.5];
    const seamFix = (uvArr, count) => {
        for (let f = 0; f < count / 3; f++) {
            const u0 = uvArr[f * 6], u1 = uvArr[f * 6 + 2], u2 = uvArr[f * 6 + 4];
            if (Math.max(u0, u1, u2) - Math.min(u0, u1, u2) > 0.5) {
                for (let k = 0; k < 3; k++) if (uvArr[f * 6 + k * 2] < 0.5) uvArr[f * 6 + k * 2] += 1;
            }
        }
    };
    const smoothNormals = (g) => {
        g.computeVertexNormals();                    // flat on non-indexed — weld and average
        const p = g.getAttribute('position'), n = g.getAttribute('normal');
        const acc = new Map();
        const key = (i) => `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)}`;
        for (let i = 0; i < p.count; i++) {
            const k = key(i);
            let a = acc.get(k);
            if (!a) acc.set(k, a = [0, 0, 0]);
            a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i);
        }
        for (let i = 0; i < p.count; i++) {
            const a = acc.get(key(i));
            const l = Math.hypot(a[0], a[1], a[2]) || 1;
            n.setXYZ(i, a[0] / l, a[1] / l, a[2] / l);
        }
    };

    // ---- height map → JS pixels (displacement source for both meshes) ----
    const hRT = new T3.RenderTarget(W, W, { depthBuffer: false });
    {
        const m = new T3.MeshBasicNodeMaterial();
        m.colorNode = texture(textures.height, T3.uv()).rgb;
        const s = new T3.Scene(); s.add(new T3.Mesh(new T3.PlaneGeometry(2, 2), m));
        const cam = new T3.OrthographicCamera(-1, 1, 1, -1, -1, 1);
        const prev = renderer.getRenderTarget?.();
        renderer.setRenderTarget(hRT);
        if (renderer.renderAsync) await renderer.renderAsync(s, cam);
        else renderer.render(s, cam);
        renderer.setRenderTarget(prev ?? null);
    }
    const hPix = await renderer.readRenderTargetPixelsAsync(hRT, 0, 0, W, W);
    const hAt = (u, x) => {
        const fx = (((u % 1) + 1) % 1) * W - 0.5, fy = (((x % 1) + 1) % 1) * W - 0.5;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = fx - x0, ty = fy - y0;
        const g = (xi, yi) => hPix[((((yi % W) + W) % W) * W + (((xi % W) + W) % W)) * 4] / 255;
        return g(x0, y0) * (1 - tx) * (1 - ty) + g(x0 + 1, y0) * tx * (1 - ty)
            + g(x0, y0 + 1) * (1 - tx) * ty + g(x0 + 1, y0 + 1) * tx * ty;
    };
    const triH = (p, n) => {
        const wx = Math.abs(n.x) ** 4, wy = Math.abs(n.y) ** 4, wz = Math.abs(n.z) ** 4;
        const ws = wx + wy + wz;
        return (hAt(p.y * TILE, p.z * TILE) * wx + hAt(p.x * TILE, p.z * TILE) * wy + hAt(p.x * TILE, p.y * TILE) * wz) / ws;
    };
    const displace = (g) => {
        const p = g.getAttribute('position'), n = g.getAttribute('normal');
        const v = new T3.Vector3(), nv = new T3.Vector3();
        for (let i = 0; i < p.count; i++) {
            v.fromBufferAttribute(p, i); nv.fromBufferAttribute(n, i);
            const h = (triH(v, nv) - 0.5) * AMP * 2;
            p.setXYZ(i, v.x + nv.x * h, v.y + nv.y * h, v.z + nv.z * h);
        }
        smoothNormals(g);                            // TRUE displaced normals
    };

    // ---- RUNTIME mesh: icosphere base, analytic potato, displaced ----
    // (NOTE: three's icosahedron detail = 20·(d+1)² faces, not 4^d)
    const geo = new T3.IcosahedronGeometry(1, opts.detail ?? 24).toNonIndexed();
    const basePos = geo.getAttribute('position');
    const baseCount = basePos.count;
    const baseDirs = new Float32Array(baseCount * 3); // unit dirs — the high-poly tessellates FROM THESE
    {
        const v = new T3.Vector3(), o = new T3.Vector3();
        for (let i = 0; i < baseCount; i++) {
            v.fromBufferAttribute(basePos, i).normalize();
            baseDirs[i * 3] = v.x; baseDirs[i * 3 + 1] = v.y; baseDirs[i * 3 + 2] = v.z;
            potato(v, o);
            basePos.setXYZ(i, o.x, o.y, o.z);
        }
    }
    smoothNormals(geo);
    const uvArr = new Float32Array(baseCount * 2);
    {
        const v = new T3.Vector3();
        for (let i = 0; i < baseCount; i++) {
            v.set(baseDirs[i * 3], baseDirs[i * 3 + 1], baseDirs[i * 3 + 2]);
            const [u, vv] = uvOf(v);
            uvArr[i * 2] = u; uvArr[i * 2 + 1] = vv;
        }
        seamFix(uvArr, baseCount);
    }
    geo.setAttribute('uv', new T3.BufferAttribute(uvArr, 2));
    displace(geo);

    // ---- HIGH-POLY: barycentric tessellation of each base face, with the
    // potato re-evaluated ANALYTICALLY at every sub-vertex (real smooth
    // surface, no base faceting), then displaced into real crater bowls ----
    const faces = baseCount / 3;
    const triPerFace = HSUB * HSUB;
    const hiCount = faces * triPerFace * 3;
    const hiPos = new Float32Array(hiCount * 3);
    const hiOpos = new Float32Array(hiCount * 3);
    const hiUv = new Float32Array(hiCount * 2);
    {
        const d0 = new T3.Vector3(), d1 = new T3.Vector3(), d2 = new T3.Vector3();
        const d = new T3.Vector3(), o = new T3.Vector3();
        let w = 0, wu = 0;
        const emit = (a, b) => {
            const c = 1 - a - b;
            d.set(
                baseDirs[fi * 9] * c + baseDirs[fi * 9 + 3] * a + baseDirs[fi * 9 + 6] * b,
                baseDirs[fi * 9 + 1] * c + baseDirs[fi * 9 + 4] * a + baseDirs[fi * 9 + 7] * b,
                baseDirs[fi * 9 + 2] * c + baseDirs[fi * 9 + 5] * a + baseDirs[fi * 9 + 8] * b,
            ).normalize();
            potato(d, o);
            hiPos[w] = o.x; hiPos[w + 1] = o.y; hiPos[w + 2] = o.z;
            hiOpos[w] = o.x; hiOpos[w + 1] = o.y; hiOpos[w + 2] = o.z;
            w += 3;
            const [u, vv] = uvOf(d);
            hiUv[wu] = u; hiUv[wu + 1] = vv; wu += 2;
        };
        var fi = 0;
        for (fi = 0; fi < faces; fi++) {
            for (let i = 0; i < HSUB; i++) {
                for (let j = 0; j < HSUB - i; j++) {
                    const a0 = i / HSUB, b0 = j / HSUB, s = 1 / HSUB;
                    emit(a0, b0); emit(a0 + s, b0); emit(a0, b0 + s);
                    if (j < HSUB - i - 1) { emit(a0 + s, b0); emit(a0 + s, b0 + s); emit(a0, b0 + s); }
                }
            }
        }
        seamFix(hiUv, hiCount);
    }
    const hiGeo = new T3.BufferGeometry();
    hiGeo.setAttribute('position', new T3.BufferAttribute(hiPos, 3));
    hiGeo.setAttribute('uv', new T3.BufferAttribute(hiUv, 2));
    smoothNormals(hiGeo);
    displace(hiGeo);                                 // REAL crater geometry
    console.log(`[asteroid_moon] high-poly for bake: ${hiCount / 3} tris`);

    // ---- bake twins: rasterize the HIGH poly in its UV space, writing
    // (1) shaded albedo (cavity + slope, light-neutral) and (2) the high
    // poly's OBJECT-SPACE normals — the runtime normal atlas ----
    const tri = (tex, p, n, scale) => {
        const wgt = abs(n).pow(4);
        const ws = wgt.x.add(wgt.y).add(wgt.z);
        return texture(tex, p.yz.mul(scale)).mul(wgt.x.div(ws))
            .add(texture(tex, p.xz.mul(scale)).mul(wgt.y.div(ws)))
            .add(texture(tex, p.xy.mul(scale)).mul(wgt.z.div(ws)));
    };
    const bakeGeo = new T3.BufferGeometry();
    {
        const flat = new Float32Array(hiCount * 3);
        for (let i = 0; i < hiCount; i++) { flat[i * 3] = hiUv[i * 2]; flat[i * 3 + 1] = hiUv[i * 2 + 1]; flat[i * 3 + 2] = 0; }
        bakeGeo.setAttribute('position', new T3.BufferAttribute(flat, 3));
        bakeGeo.setAttribute('opos', new T3.BufferAttribute(hiOpos, 3));
        bakeGeo.setAttribute('hnrm', hiGeo.getAttribute('normal'));
    }
    const runBake = async (mat, clearCol) => {
        const target = new T3.RenderTarget(W, W, { depthBuffer: false });
        target.texture.colorSpace = T3.NoColorSpace;
        const s = new T3.Scene();
        s.background = clearCol;
        s.add(new T3.Mesh(bakeGeo, mat));
        const wrapCopy = new T3.Mesh(bakeGeo, mat);  // seam faces live at u ∈ [1, 1.5]
        wrapCopy.position.x = -1;
        s.add(wrapCopy);
        const cam = new T3.OrthographicCamera(0, 1, 0, 1, -1, 1);   // WebGPU RTs get no flipY — orientation must match sampling
        const prev = renderer.getRenderTarget?.();
        renderer.setRenderTarget(target);
        if (renderer.renderAsync) await renderer.renderAsync(s, cam);
        else renderer.render(s, cam);
        renderer.setRenderTarget(prev ?? null);
        target.texture.wrapS = target.texture.wrapT = T3.RepeatWrapping;
        return target;
    };
    // (1) shaded albedo
    const albMat = new T3.MeshBasicNodeMaterial({ side: T3.DoubleSide, fog: false });
    {
        const op = attribute('opos', 'vec3');
        const n = normalize(op);
        const hC = tri(textures.height, op, n, TILE).r;
        const t1 = normalize(T3.cross(n, vec3(0.2, 1, 0.1)));
        const t2 = normalize(T3.cross(n, t1));
        const e = float(0.02);
        const h1t = tri(textures.height, op.add(t1.mul(e)), n, TILE).r;
        const h2t = tri(textures.height, op.sub(t1.mul(e)), n, TILE).r;
        const h3t = tri(textures.height, op.add(t2.mul(e)), n, TILE).r;
        const h4t = tri(textures.height, op.sub(t2.mul(e)), n, TILE).r;
        const hAvg = h1t.add(h2t).add(h3t).add(h4t).mul(0.25);
        const cavity = clamp(float(1).sub(hAvg.sub(hC).mul(5.5)), 0.5, 1.12);
        const slope = abs(h1t.sub(h2t)).add(abs(h3t.sub(h4t)));
        const slopeK = clamp(float(1).sub(slope.mul(1.6)), 0.72, 1);
        albMat.colorNode = tri(textures.albedo, op, n, TILE).rgb.mul(cavity).mul(slopeK);
    }
    const albRT = await runBake(albMat, new T3.Color(0.40, 0.36, 0.32));
    // (2) object-space normal atlas from the displaced high poly
    const nrmMat = new T3.MeshBasicNodeMaterial({ side: T3.DoubleSide, fog: false });
    nrmMat.colorNode = attribute('hnrm', 'vec3').mul(0.5).add(0.5);
    const nrmRT = await runBake(nrmMat, new T3.Color(0.5, 0.5, 0.5));

    // ---- optional browser artifact sink ----
    if (writeArtifact !== null && typeof writeArtifact !== 'function') {
        throw new TypeError('bakeAsteroidMoon writeArtifact must be a function');
    }
    if (writeArtifact) {
        const pos = geo.getAttribute('position'), nrm = geo.getAttribute('normal');
        const count = pos.count;
        const bytes = new Uint8Array(4 + count * 32);
        bytes.set(new Uint8Array(new Uint32Array([count]).buffer), 0);
        bytes.set(new Uint8Array(pos.array.buffer, pos.array.byteOffset, count * 12), 4);
        bytes.set(new Uint8Array(nrm.array.buffer, nrm.array.byteOffset, count * 12), 4 + count * 12);
        bytes.set(new Uint8Array(uvArr.buffer), 4 + count * 24);
        await writeArtifact('asteroid_moon_mesh.f32', new Blob(
            [bytes], { type: 'application/octet-stream' },
        ));
        const encodeAtlas = async (rt) => {
            const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, W, W);
            const flipped = new Uint8Array(px.length);   // readback bottom-up; canvas pixels top-down
            for (let y = 0; y < W; y++) flipped.set(px.subarray(y * W * 4, (y + 1) * W * 4), (W - 1 - y) * W * 4);
            const canvas = new OffscreenCanvas(W, W);
            const context = canvas.getContext('2d');
            if (!context) throw new Error('2D canvas unavailable for asteroid atlas encoding');
            const rgba = new Uint8ClampedArray(
                flipped.buffer, flipped.byteOffset, flipped.byteLength,
            );
            context.putImageData(new ImageData(rgba, W, W), 0, 0);
            return canvas.convertToBlob({ type: 'image/png' });
        };
        await writeArtifact('asteroid_moon_baked.png', await encodeAtlas(albRT));
        await writeArtifact('asteroid_moon_normal.png', await encodeAtlas(nrmRT));
        console.log(`[asteroid_moon] wrote browser artifacts: asteroid_moon_mesh.f32 + asteroid_moon_baked.png + asteroid_moon_normal.png (${count} runtime verts, ${hiCount / 3} bake tris)`);
    }

    // lookdev mesh straight from the live targets (celestial-body material)
    const built = globalThis._asteroidMoonMaterial(albRT.texture, nrmRT.texture);
    const mesh = new T3.Mesh(geo, built.mat);
    mesh.name = 'asteroid_moon';
    mesh.userData.noSupportCheck = true; mesh.userData.noWet = true;
    return { mesh, uniforms: built.uniforms };
};

// ---------- runtime: load the baked artifacts, nothing else ----------
globalThis.makeAsteroidMoon = async function ({ meshBytes, meshPath, baked, normal } = {}) {
    let bytes;
    if (meshBytes !== undefined && meshBytes !== null) {
        if (meshBytes instanceof ArrayBuffer) {
            bytes = new Uint8Array(meshBytes);
        } else if (ArrayBuffer.isView(meshBytes)) {
            bytes = new Uint8Array(
                meshBytes.buffer, meshBytes.byteOffset, meshBytes.byteLength,
            );
        } else {
            throw new TypeError('makeAsteroidMoon meshBytes must be an ArrayBuffer or typed-array view');
        }
    } else {
        if (!meshPath) throw new TypeError('makeAsteroidMoon requires meshBytes or meshPath');
        const response = await fetch(meshPath);
        if (!response.ok) {
            throw new Error(`Failed to fetch asteroid moon mesh ${meshPath}: HTTP ${response.status}`);
        }
        bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (bytes.byteLength < 4) throw new Error('Asteroid moon mesh is truncated');
    const base = bytes.byteOffset;
    const count = new Uint32Array(bytes.buffer.slice(base, base + 4))[0];
    if (4 + count * 32 > bytes.byteLength) throw new Error('Asteroid moon mesh payload is truncated');
    const posA = new Float32Array(bytes.buffer.slice(base + 4, base + 4 + count * 12));
    const nrmA = new Float32Array(bytes.buffer.slice(base + 4 + count * 12, base + 4 + count * 24));
    const uvA = new Float32Array(bytes.buffer.slice(base + 4 + count * 24, base + 4 + count * 32));
    const geo = globalThis._asteroidGeoFromArrays(posA, nrmA, uvA);
    baked.wrapS = baked.wrapT = THREE.RepeatWrapping;
    if (normal) normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
    const built = globalThis._asteroidMoonMaterial(baked, normal);
    const mesh = new THREE.Mesh(geo, built.mat);
    mesh.name = 'asteroid_moon';
    mesh.userData.noSupportCheck = true; mesh.userData.noWet = true;
    return { mesh, uniforms: built.uniforms };
};
