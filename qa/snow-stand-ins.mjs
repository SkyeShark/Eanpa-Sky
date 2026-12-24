// Plain stand-ins for the parts of the snow, so that each part can be looked at
// before the others exist, or alone (?only=field, ?only=surface).
export function standInField(T, { scene, radius = 24, resolution = 1024 }) {
    const u = { center: T.uniform(new T.Vector2()), span: T.uniform(radius * 2), ready: T.uniform(0), depth: T.uniform(0), wind: T.uniform(new T.Vector2()) };
    const camera = new T.OrthographicCamera(-radius, radius, radius, -radius, 0.1, 60); camera.up.set(0, 0, -1);
    const target = new T.RenderTarget(resolution, resolution, { type: T.FloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false });
    const material = new T.MeshBasicNodeMaterial({ side: T.DoubleSide, fog: false, toneMapped: false });
    material.colorNode = T.vec4(T.positionWorld.y, 0, 0, 1);
    const size = 1024, marks = new Float32Array(size * size * 2), picture = new T.DataTexture(marks, size, size, T.RGFormat, T.FloatType); picture.needsUpdate = true;
    const uvAt = (xz) => xz.sub(u.center).div(u.span).add(0.5);
    const load = (map, n, uv) => T.textureLoad(map, T.ivec2(T.floor(uv.mul(n)).clamp(0, n - 1))).level(0);
    const soft = (map, n, uv) => { const p = uv.mul(n).sub(0.5), i = T.floor(p), f = T.fract(p), at = (x, y) => T.textureLoad(map, T.ivec2(i.add(T.vec2(x, y)).clamp(0, n - 1))).level(0); return T.mix(T.mix(at(0, 0), at(1, 0), f.x), T.mix(at(0, 1), at(1, 1), f.x), f.y); };
    let listed = [], drawn = 0, last = -1;
    const each = (cx, cz, reach, f) => {
        const texel = radius * 2 / size, x0 = Math.floor((cx - reach + radius) / texel), x1 = Math.ceil((cx + reach + radius) / texel), z0 = Math.floor((cz - reach + radius) / texel), z1 = Math.ceil((cz + reach + radius) / texel);
        for (let j = Math.max(0, z0); j <= Math.min(size - 1, z1); j++) for (let i = Math.max(0, x0); i <= Math.min(size - 1, x1); i++) f((j * size + i) * 2, (i + 0.5) * texel - radius - cx, (j + 0.5) * texel - radius - cz);
        picture.needsUpdate = true;
    };
    const press = (k, by, trampled) => { marks[k] = Math.max(marks[k], by); marks[k + 1] = Math.max(marks[k + 1], trampled); };
    return {
        standIn: true, uniforms: u, stats: { standIn: true },
        support: (xz) => load(target.texture, resolution, uvAt(xz)).x,
        lying: (xz) => { const m = soft(picture, size, xz.div(radius * 2).add(0.5)); return T.vec4(u.depth.mul(m.x.oneMinus()).max(0), u.depth.mul(m.x), m.y, u.ready); },
        depthAt: () => u.depth.value,
        step({ x, z, heading = 0, length = 0.3, width = 0.11 }) { each(x, z, length, (k, dx, dz) => { const a = dx * Math.cos(heading) + dz * Math.sin(heading), b = -dx * Math.sin(heading) + dz * Math.cos(heading); if ((a / (length / 2)) ** 2 + (b / (width / 2)) ** 2 < 1) press(k, 0.7, 1); }); },
        roll({ from, to, width = 0.22 }) { const L = Math.hypot(to.x - from.x, to.z - from.z) || 1, ax = (to.x - from.x) / L, az = (to.z - from.z) / L; each((from.x + to.x) / 2, (from.z + to.z) / 2, L / 2 + width, (k, dx, dz) => { const along = dx * ax + dz * az, across = -dx * az + dz * ax; if (Math.abs(along) < L / 2 && Math.abs(across) < width / 2) press(k, 0.75, 1); }); },
        addPresser() {}, removePresser() {},
        set(metres) { u.depth.value = metres; }, clear() { marks.fill(0); picture.needsUpdate = true; u.depth.value = 0; },
        async prepare(renderer, view, time, { growing = 0, melting = 0 } = {}) {
            u.depth.value = Math.max(0, u.depth.value + (growing - melting) * Math.max(0, last < 0 ? 0 : time - last)); last = time;
            if (drawn++) return false;
            camera.position.set(0, 40, 0); camera.lookAt(0, 0, 0); camera.coordinateSystem = renderer.coordinateSystem; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
            const state = T.RendererUtils.saveRendererState(renderer), kept = [scene.overrideMaterial, scene.background, scene.backgroundNode, scene.fogNode], hidden = [];
            scene.traverseVisible((o) => { if (o.isMesh && (o.userData.snowSurface || o.material?.transparent || o.userData.noRainOcclusion)) hidden.push(o); }); hidden.forEach((o) => { o.visible = false; });
            scene.overrideMaterial = material; scene.background = scene.backgroundNode = scene.fogNode = null;
            renderer.setMRT(null); renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0);
            await renderer.renderAsync(scene, camera);
            [scene.overrideMaterial, scene.background, scene.backgroundNode, scene.fogNode] = kept; hidden.forEach((o) => { o.visible = true; });
            T.RendererUtils.restoreRendererState(renderer, state); u.ready.value = 1; return true;
        },
        dispose() { target.dispose(); picture.dispose(); material.dispose(); },
    };
}

export function standInShading(T) {
    return { standIn: true, roughness: T.float(0.9), colour: () => T.vec3(0.9, 0.915, 0.93), normal: (slope) => T.normalize(T.vec3(slope.x.negate(), 1, slope.y.negate())), glint: () => T.float(0) };
}

export function standInSurface(T, { field, shading }) {
    const span = 44, cells = 360, geometry = new T.PlaneGeometry(span, span, cells, cells); geometry.rotateX(-Math.PI / 2);
    const material = new T.MeshStandardNodeMaterial({ roughness: 0.9 }), at = T.positionLocal.xz;
    const height = (p) => field.support(p).add(field.lying(p).x);
    material.positionNode = T.vec3(at.x, height(at), at.y);
    const p = T.positionWorld.xz, e = 0.04, h = T.Fn(() => { const c = height(p).toVar(); return T.vec4(height(p.add(T.vec2(e, 0))).sub(c).div(e), height(p.add(T.vec2(0, e))).sub(c).div(e), field.lying(p).x, c); })().toVar();
    material.normalNode = T.normalize(T.cameraViewMatrix.mul(T.vec4(shading.normal(h.xy.clamp(-3, 3)), 0)).xyz);
    material.colorNode = shading.colour({ slope: h.xy, depth: h.z, trampled: T.float(0), hollow: T.float(0), footprint: T.float(0.01) });
    material.maskNode = h.z.greaterThan(0.004).and(T.positionWorld.y.sub(h.w).abs().lessThan(0.12));
    const mesh = new T.Mesh(geometry, material); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; mesh.renderOrder = -5; mesh.name = 'snow (stand-in)';
    return { standIn: true, mesh, stats: { standIn: true }, update() {}, dispose() { geometry.dispose(); material.dispose(); } };
}
