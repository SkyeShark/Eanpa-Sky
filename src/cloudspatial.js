import { makeCachedCloudDisplay } from '../engine/cached_cloud_display.js';

// Current-frame spatial sky downsampling, or Performance's world panorama.
//
// Balanced/High render the world cloud dome for the current camera at reduced
// resolution. Performance uses completed world-direction cloud panoramas with
// wind/translation correction. By default neither path accumulates screen-space
// history; enableTemporal() (below) opts the current-frame path into a
// reprojected temporal resolve.
// The
// background and cloud volume use separate targets so authored layers can
// remain between them (Ringworld background -100, structure -99, cloud -98,
// curved high cloud -97) instead of being flattened into the wrong order.
//
// SKYGATE local change (generic, opt-in; docs/rendering/clouds.md):
// enableTemporal() turns the reduced-resolution cloud target into a temporally
// resolved one. Without history the march phase is a per-pixel screen hash that
// is frozen in time, so every cloud-target texel keeps its own fixed slice
// offset: after the upscale that reads as a static dither / speckle at the
// cloud-target texel size, rims stair-step on the low-res grid, and an edge
// that moves across texels changes phase and crawls. With enableTemporal():
//   1. each frame the march phase rotates by a golden-ratio step
//      (sky.uniforms.temporalPhase) and the cloud rays are offset by a Halton
//      (2,3) sub-texel jitter (a jittered sky.uniforms.projInv);
//   2. a resolve pass at cloud-target resolution reprojects last frame's
//      history through the cloud layer (camera rotation exact, translation via
//      the mid-deck plane, so FOV / roll / race speed stay registered), clips it
//      to the current 3x3 neighbourhood (variance clip, Salvi 2016) and blends;
//   3. the shell proxy displays the resolved history instead of the raw target.
// Every other renderer of the cloud dome (sea reflection, env bakes, captures)
// keeps phase 0 and the unjittered projection: both are restored right after
// this pass's own cloud render. The Performance panorama path is unchanged.

export function makeSpatialCloudPass(THREE, renderer, camera, { div = 2 } = {}) {
    const T3 = THREE;
    let divisor = Math.max(1, Math.round(div));
    const width = () => Math.max(1, Math.ceil(innerWidth / divisor));
    const height = () => Math.max(1, Math.ceil(innerHeight / divisor));
    const makeTarget = (name) => {
        const result = new T3.RenderTarget(width(), height(), {
            depthBuffer: false,
            type: T3.HalfFloatType,
            minFilter: T3.LinearFilter,
            magFilter: T3.LinearFilter,
        });
        result.texture.name = name;
        result.texture.colorSpace = T3.NoColorSpace;
        result.texture.generateMipmaps = false;
        return result;
    };
    const backgroundTarget = makeTarget('eanpa_current_spatial_background');
    const cloudTarget = makeTarget('eanpa_current_spatial_clouds');

    const backgroundScene = new T3.Scene();
    const cloudScene = new T3.Scene();
    const backgroundMaterial = new T3.MeshBasicNodeMaterial({
        depthWrite: false,
        depthTest: true,
        side: T3.BackSide,
        fog: false,
    });
    backgroundMaterial.toneMapped = true;
    backgroundMaterial.colorNode = T3.texture(backgroundTarget.texture).sample(T3.screenUV).rgb;

    const proxyMaterial = new T3.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: T3.BackSide,
        fog: false,
        premultipliedAlpha: false,
        blending: T3.CustomBlending,
        blendEquation: T3.AddEquation,
        blendSrc: T3.OneFactor,
        blendDst: T3.OneMinusSrcAlphaFactor,
        blendEquationAlpha: T3.AddEquation,
        blendSrcAlpha: T3.OneFactor,
        blendDstAlpha: T3.OneMinusSrcAlphaFactor,
    });
    // The source dome writes linear HDR into this target and the proxy is
    // tone-mapped once with the rest of the scene. Hardware linear sampling
    // already performs a four-texel reconstruction. The earlier five-sample
    // tent added four full-screen texture reads to every main pass; after the
    // correlated jitter hash was fixed it no longer removed any artifact and
    // consumed most of Performance's remaining 8.33 ms budget.
    proxyMaterial.toneMapped = true;
    const source = T3.texture(cloudTarget.texture);
    const center = source.sample(T3.screenUV);
    const current = center;
    proxyMaterial.colorNode = current.rgb;
    proxyMaterial.opacityNode = current.a;

    const proxyGeometry = new T3.SphereGeometry(30000, 24, 12);
    const backgroundProxy = new T3.Mesh(proxyGeometry, backgroundMaterial);
    backgroundProxy.name = 'current_frame_background_proxy';
    // This is a screen-space sky reconstruction shell, never local geometry.
    // Lazy weather activation traverses the completed scene, so explicitly
    // exclude the shell from per-fragment wetness/puddle wrapping.
    backgroundProxy.userData.noWet = true;
    backgroundProxy.renderOrder = -100;
    backgroundProxy.frustumCulled = false;
    const proxy = new T3.Mesh(proxyGeometry, proxyMaterial);
    proxy.name = 'current_frame_cloud_proxy';
    proxy.userData.noWet = true;
    proxy.renderOrder = -98;
    proxy.frustumCulled = false;

    const savedClearColor = new T3.Color();
    let backgroundDome = null;
    let cloudDome = null;
    let sky = null;
    let attachedScene = null;
    let originalBackgroundToneMapped = null;
    let originalCloudToneMapped = null;
    let disposed = false;
    let cachedClouds = null;

    // ---------------- optional temporal resolve (enableTemporal) ----------------
    let temporal = null;
    const HALTON = [];
    const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
    for (let i = 1; i <= 16; i++) HALTON.push([halton(i, 2) - 0.5, halton(i, 3) - 0.5]);
    const GOLDEN = 0.6180339887498949;

    // History resolution (temporal upsampling): the jittered low-res samples are
    // scattered into a finer history grid, so the resolved clouds gain real
    // sub-texel detail instead of only being anti-aliased at cloud-target size.
    let histScale = 1, histMaxRows = Infinity;
    const histHeight = () => Math.max(height(), Math.min(Math.round(height() * histScale), Math.ceil(innerHeight), histMaxRows));
    const histWidth = () => Math.max(1, Math.round(histHeight() * width() / height()));
    const makeHistTarget = (name) => {
        const t = makeTarget(name);
        t.setSize(histWidth(), histHeight());
        return t;
    };

    function buildTemporal(o) {
        const T = T3;
        const hist = [makeHistTarget('eanpa_current_spatial_clouds_history_a'), makeHistTarget('eanpa_current_spatial_clouds_history_b')];
        const curNode = T.texture(cloudTarget.texture);
        const histNode = T.texture(hist[0].texture);
        const U = {
            projInv: T.uniform(new T.Matrix4()),   // current, unjittered
            camWorld: T.uniform(new T.Matrix4()),
            prevView: T.uniform(new T.Matrix4()),  // previous matrixWorldInverse
            prevProj: T.uniform(new T.Matrix4()),  // previous, unjittered
            planeY: T.uniform(960), farT: T.uniform(30000),
            blend: T.uniform(1), gamma: T.uniform(o.gamma),
            // this frame's sample offset inside each cloud-target texel, in
            // texels, in texture (uv) orientation (+y down)
            jit: T.uniform(new T.Vector2()),
            sharp: T.uniform(o.sharpness),
        };
        const lvl0 = (tn, p) => tn.sample(p).level(0);
        // 5-tap Catmull-Rom (Jimenez 2016) for the history fetch: a bilinear
        // history re-blurs on every reprojection and smears rims under motion.
        const catmull = (tn, uvIn, size) => {
            const st = uvIn.mul(size).sub(0.5);
            const i = T.floor(st), f = T.fract(st);
            const f2 = f.mul(f);
            const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5));
            const w1 = f2.mul(f.mul(1.5).sub(2.5)).add(1);
            const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
            const w3 = f2.mul(f.mul(0.5).sub(0.5));
            const w12 = w1.add(w2);
            const t0 = i.sub(0.5).div(size), t3 = i.add(2.5).div(size), t12 = i.add(0.5).add(w2.div(w12)).div(size);
            const kN = w12.x.mul(w0.y), kW = w0.x.mul(w12.y), kC = w12.x.mul(w12.y), kE = w3.x.mul(w12.y), kS = w12.x.mul(w3.y);
            return lvl0(tn, T.vec2(t12.x, t0.y)).mul(kN).add(lvl0(tn, T.vec2(t0.x, t12.y)).mul(kW)).add(lvl0(tn, T.vec2(t12.x, t12.y)).mul(kC))
                .add(lvl0(tn, T.vec2(t3.x, t12.y)).mul(kE)).add(lvl0(tn, T.vec2(t12.x, t3.y)).mul(kS)).div(kN.add(kW).add(kC).add(kE).add(kS));
        };
        const resolveNode = T.Fn(() => {
            const uv = T.screenUV;                          // this history texel
            const size = T.vec2(curNode.size(T.int(0)));    // cloud target
            const hsize = T.vec2(histNode.size(T.int(0)));  // history (>= cloud target)
            const px = T.vec2(1).div(size);
            // Cloud-target texel i holds the ray through (i + 0.5 + jit). Take the
            // jittered sample nearest to this history texel and weight it by its
            // distance (in history texels): temporal upsampling, not just AA.
            const pL = uv.mul(size);
            const iL = T.floor(pL.sub(U.jit));
            const dH = pL.sub(iL.add(0.5).add(U.jit)).mul(hsize.div(size));
            const w = T.exp(T.dot(dH, dH).mul(U.sharp).negate());
            // current (jittered, phase-rotated) frame at this texel's own position:
            // a jitter-compensated Catmull-Rom, not the nearest sample. Blending the
            // nearest sample (and clamping to a 3x3 box snapped to it) pasted
            // cloud-target-sized blocks into the history, which read as stair-stepped
            // rims at divisor >= 2 (sky-clouds-2, QA audit 7 #1). The 3x3 statistics
            // are taken around the same unsnapped position with bilinear taps, so the
            // clamp box varies smoothly across a cloud-target texel too.
            const uvF = pL.sub(U.jit).div(size);
            const c0 = lvl0(curNode, uvF);
            let m1 = c0, m2 = c0.mul(c0), mn = c0, mx = c0;
            for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
                const s = lvl0(curNode, uvF.add(T.vec2(x, y).mul(px)));
                m1 = m1.add(s); m2 = m2.add(s.mul(s)); mn = T.min(mn, s); mx = T.max(mx, s);
            }
            const mean = m1.div(9);
            const sd = T.sqrt(T.max(m2.div(9).sub(mean.mul(mean)), T.vec4(0)));
            const lo = T.max(mn, mean.sub(sd.mul(U.gamma)));
            const hi = T.min(mx, mean.add(sd.mul(U.gamma)));
            // the Catmull-Rom's negative lobes overshoot a hard rim: keep it inside the taps' range
            const c = T.clamp(catmull(curNode, uvF, size), mn, mx);
            // reproject: this texel's ray, through the cloud deck's mid plane,
            // into the previous camera (same view reconstruction as the dome)
            const vp = T.getViewPosition(uv, T.float(0.5), U.projInv);
            const wd = T.normalize(U.camWorld.mul(T.vec4(T.normalize(vp), 0)).xyz);
            const camPos = U.camWorld.mul(T.vec4(0, 0, 0, 1)).xyz;
            const tPlane = U.planeY.sub(camPos.y).div(T.max(wd.y, 1e-4));
            const t = T.select(wd.y.greaterThan(0.01).and(tPlane.greaterThan(0)), T.min(tPlane, U.farT), U.farT);
            const pv = U.prevView.mul(T.vec4(camPos.add(wd.mul(t)), 1)).xyz;
            const puv = T.getScreenPosition(pv, U.prevProj);
            const inside = pv.z.lessThan(0).and(puv.x.greaterThanEqual(0)).and(puv.x.lessThanEqual(1))
                .and(puv.y.greaterThanEqual(0)).and(puv.y.lessThanEqual(1));
            const h = T.clamp(catmull(histNode, puv, hsize), lo, hi);
            // no usable history (reset, off-screen): the same smooth jitter-compensated
            // reconstruction of the current frame (c)
            const out = T.select(inside.and(U.blend.lessThan(0.999)), T.mix(h, c, T.min(U.blend.mul(w), 1)), c);
            return T.vec4(T.max(out.rgb, T.vec3(0)), T.clamp(out.a, 0, 1));
        })();
        const material = new T.NodeMaterial();
        material.name = 'eanpa_cloud_temporal_resolve';
        material.fragmentNode = resolveNode;
        material.toneMapped = false;
        material.depthTest = false; material.depthWrite = false;
        material.blending = T.NoBlending;
        const quad = new T.QuadMesh(material);
        return {
            o, hist, histNode, U, material, quad, write: 0,
            frame: 0, sinceReset: 0, needsReset: true, havePrev: false, resets: 0,
            prevPos: new T.Vector3(), prevFwd: new T.Vector3(), pos: new T.Vector3(), fwd: new T.Vector3(),
            prevQuat: new T.Quaternion(), quat: new T.Quaternion(),
            savedProjInv: new T.Matrix4(), jProj: new T.Matrix4(),
        };
    }

    async function renderTemporalClouds() {
        const tp = temporal, U = tp.U, o = tp.o;
        const pu = sky.uniforms?.projInv, ph = sky.uniforms?.temporalPhase;
        // camera state of this frame (unjittered)
        camera.updateMatrixWorld();
        tp.pos.setFromMatrixPosition(camera.matrixWorld);
        tp.fwd.set(0, 0, -1).transformDirection(camera.matrixWorld);
        camera.getWorldQuaternion(tp.quat);
        // Turn test on the whole view rotation (|q.q'| = cos(angle / 2)), not only the
        // forward vector: a fast roll about the view axis keeps the forward vector but
        // rotates the whole picture, so it drops the history like a fast turn does.
        // cutRoll false restores the forward-only test (A/B).
        const turned = o.cutRoll ? Math.abs(tp.quat.dot(tp.prevQuat)) < o.cutCosHalf : tp.fwd.dot(tp.prevFwd) < o.cutCos;
        const cut = !tp.havePrev || tp.pos.distanceTo(tp.prevPos) > o.cutDistance || turned;
        if (cut || tp.needsReset) { tp.sinceReset = 0; tp.needsReset = false; tp.resets++; }
        tp.frame++;
        // 1. jittered, phase-rotated cloud render into the raw target
        const w = cloudTarget.width, h = cloudTarget.height;
        const [hx, hy] = HALTON[tp.frame % HALTON.length];
        tp.jProj.copy(camera.projectionMatrix);
        tp.jProj.elements[8] += hx * 2 * o.jitter / w;
        tp.jProj.elements[9] += hy * 2 * o.jitter / h;
        U.jit.value.set(hx * o.jitter, -hy * o.jitter); // NDC +y is texture -y
        if (pu) { tp.savedProjInv.copy(pu.value); pu.value.copy(tp.jProj).invert(); }
        if (ph) ph.value = (tp.frame * GOLDEN) % 1;
        try {
            renderer.setRenderTarget(cloudTarget);
            renderer.setClearColor(0x000000, 0);
            await renderer.renderAsync(cloudScene, camera);
        } finally {
            if (pu) pu.value.copy(tp.savedProjInv);
            if (ph) ph.value = 0;
        }
        // 2. resolve into the other history target
        const read = tp.hist[1 - tp.write], dst = tp.hist[tp.write];
        U.projInv.value.copy(camera.projectionMatrixInverse);
        U.camWorld.value.copy(camera.matrixWorld);
        const su = sky.uniforms;
        if (su?.cloudStart && su?.cloudHeight) U.planeY.value = su.cloudStart.value + su.cloudHeight.value * 0.5;
        // ramp in after a reset (1, 1/2, 1/3 ... down to the steady blend)
        U.blend.value = Math.max(o.blend, 1 / (tp.sinceReset + 1));
        tp.histNode.value = read.texture;
        renderer.setRenderTarget(dst);
        tp.quad.render(renderer);
        source.value = dst.texture; // the proxy (and any filter bound to it) shows the resolved history
        tp.write = 1 - tp.write;
        tp.sinceReset++;
        U.prevView.value.copy(camera.matrixWorldInverse);
        U.prevProj.value.copy(camera.projectionMatrix);
        tp.prevPos.copy(tp.pos); tp.prevFwd.copy(tp.fwd); tp.prevQuat.copy(tp.quat); tp.havePrev = true;
    }

    return {
        proxy,
        backgroundProxy,
        get mode() { return cachedClouds ? 'banded-world-direction-cloud-panorama' : 'spatial-current-frame-sky'; },
        get captureStats() { return cachedClouds?.stats ?? null; },
        /** Temporal resolve state: null when off (or in panorama mode), else {frame, resets, blend, sinceReset}. */
        get temporal() {
            if (!temporal || cachedClouds) return null;
            return { frame: temporal.frame, resets: temporal.resets, sinceReset: temporal.sinceReset, blend: temporal.U.blend.value,
                history: [temporal.hist[0].width, temporal.hist[0].height], target: [cloudTarget.width, cloudTarget.height] };
        },
        /**
         * Opt into the temporally resolved current-frame path (see the header).
         * Call after attach(). No effect in the panorama mode. Options:
         *   blend 0.1        steady-state weight of the new frame
         *   gamma 1.25       variance-clip box half-width in neighbourhood sigmas
         *   jitter 1         sub-texel ray jitter amplitude (cloud-target texels)
         *   cutDistance 60   camera jump (m) between frames that drops history
         *   cutDegrees 25    camera turn (deg) between frames that drops history
         *   cutRoll true     measure that turn on the whole view rotation (roll
         *                    included); false: forward vector only (A/B)
         *   sharpness 2      falloff of a jittered sample's weight with its distance
         *                    to a history texel: w = exp(-sharpness * d^2), d in history texels
         *   historyScale 1   history resolution / cloud-target resolution (temporal
         *                    upsampling when > 1; capped at the canvas and historyMaxRows)
         *   historyMaxRows   cap on the history height (rows)
         * Returns true when the resolve is active.
         */
        enableTemporal({ blend = 0.1, gamma = 1.25, jitter = 1, cutDistance = 60, cutDegrees = 25, cutRoll = true, sharpness = 2,
            historyScale = 1, historyMaxRows = Infinity } = {}) {
            if (disposed || cachedClouds || !sky?.uniforms?.temporalPhase || !sky?.uniforms?.projInv) return false;
            const o = { blend, gamma, jitter, sharpness, cutDistance, cutRoll: cutRoll !== false,
                cutCos: Math.cos(cutDegrees * Math.PI / 180), cutCosHalf: Math.cos(cutDegrees * Math.PI / 360) };
            histScale = Math.max(1, historyScale); histMaxRows = Math.max(1, historyMaxRows);
            if (temporal) {
                temporal.o = o; temporal.U.gamma.value = gamma; temporal.U.sharp.value = sharpness;
                temporal.hist.forEach((t) => t.setSize(histWidth(), histHeight())); temporal.needsReset = true;
                return true;
            }
            temporal = buildTemporal(o);
            return true;
        },
        /** Drop the cloud history (next frame starts fresh); e.g. after a teleport the cut test cannot see. */
        resetTemporal() { if (temporal) temporal.needsReset = true; },
        disableTemporal() {
            if (!temporal) return;
            source.value = cloudTarget.texture;
            if (sky?.uniforms?.temporalPhase) sky.uniforms.temporalPhase.value = 0;
            temporal.hist.forEach((t) => t.dispose()); temporal.material.dispose();
            temporal = null;
        },
        attach(scene, skyRef) {
            if (disposed) return false;
            // One pass owns one pair of domes. Refusing a second attachment
            // avoids orphaning the first pair in these private scenes.
            if (backgroundDome || cloudDome || attachedScene) return false;
            const nextBackgroundDome = skyRef?.domes?.[0] ?? null;
            const nextCloudDome = skyRef?.domes?.[1] ?? null;
            if (!nextBackgroundDome || !nextCloudDome) return false;
            backgroundDome = nextBackgroundDome;
            cloudDome = nextCloudDome;
            sky = skyRef;
            attachedScene = scene;
            if (sky.cloudCaptureOptions) {
                cachedClouds = makeCachedCloudDisplay(T3,renderer,sky,camera,sky.cloudCaptureOptions);
                sky.setCachedCloudDisplay(cachedClouds);
                const dir = T3.positionWorld.sub(T3.cameraPosition).normalize();
                const rgba = T3.Fn(() => cachedClouds.sample(dir,T3.cameraPosition))();
                proxyMaterial.colorNode = rgba.rgb;proxyMaterial.opacityNode = rgba.a;
            }
            // MeshBasicNodeMaterial normally tone-maps its output. Doing that
            // in this HDR target and again in the main scene made the high/2D
            // layer converge toward the same dull grey in optimized modes.
            originalBackgroundToneMapped = backgroundDome.material?.toneMapped;
            originalCloudToneMapped = cloudDome.material?.toneMapped;
            if (backgroundDome.material) {
                backgroundDome.material.toneMapped = false;
                backgroundDome.material.needsUpdate = true;
            }
            if (cloudDome.material) {
                cloudDome.material.toneMapped = false;
                cloudDome.material.needsUpdate = true;
            }
            backgroundScene.add(backgroundDome);
            cloudScene.add(cloudDome);
            scene.add(backgroundProxy, proxy);
            if (sky.uniforms?.frameJit) sky.uniforms.frameJit.value = 0;
            return true;
        },
        async compileAsync() {
            if(disposed||!sky)return;
            const state=T3.RendererUtils.saveRendererState(renderer),visible=cloudDome.visible;
            try{
                // A clear initial sky hides this mesh. It must nevertheless
                // compile before play, or the first cloudy preset pays for
                // the entire volume shader on the interaction thread.
                if(cachedClouds)await cachedClouds.ensureReady();
                else await sky.prepareOptimizedCaches?.(renderer,camera,true);
                cloudDome.visible=true;renderer.setMRT(null);
                renderer.setRenderTarget(backgroundTarget);
                await renderer.compileAsync(backgroundScene,camera);
                await renderer.renderAsync(backgroundScene,camera);
                if(!cachedClouds){renderer.setRenderTarget(cloudTarget);
                await renderer.compileAsync(cloudScene,camera);
                // compileAsync alone does not exercise every final render
                // context variant in the pinned renderer. Submit this exact
                // transparent pass and finish its GPU work before revealing
                // the scene, including when the initial preset is clear.
                await renderer.renderAsync(cloudScene,camera);
                // compile the resolve too (read history B, write A: never the same texture in one pass)
                if(temporal){temporal.histNode.value=temporal.hist[1].texture;renderer.setRenderTarget(temporal.hist[0]);temporal.quad.render(renderer);temporal.needsReset=true;}}
                await renderer.backend.device.queue.onSubmittedWorkDone();
            }finally{cloudDome.visible=visible;T3.RendererUtils.restoreRendererState(renderer,state);}
        },
        async render() {
            if (disposed || !backgroundDome || !cloudDome) return;
            if(cachedClouds)await cachedClouds.update();
            else await sky.prepareOptimizedCaches?.(renderer, camera);
            // Center the shells on the observer. Their content uses either
            // current screen UV or a world ray, independently of shell position.
            backgroundProxy.position.copy(camera.position);
            proxy.position.copy(camera.position);
            if (sky.uniforms?.frameJit) sky.uniforms.frameJit.value = 0;
            const previousTarget = renderer.getRenderTarget();
            renderer.getClearColor(savedClearColor);
            const previousAlpha = renderer.getClearAlpha();
            try {
                renderer.setRenderTarget(backgroundTarget);
                renderer.setClearColor(0x000000, 1);
                await renderer.renderAsync(backgroundScene, camera);
                if(!cachedClouds){
                    if (temporal && cloudDome.visible) await renderTemporalClouds();
                    else {
                        if (temporal) { temporal.needsReset = true; source.value = cloudTarget.texture; }
                        renderer.setRenderTarget(cloudTarget);
                        renderer.setClearColor(0x000000, 0);
                        await renderer.renderAsync(cloudScene, camera);
                    }
                }
            } finally {
                renderer.setRenderTarget(previousTarget);
                renderer.setClearColor(savedClearColor, previousAlpha);
            }
        },
        resize() {
            if (!disposed) {
                backgroundTarget.setSize(width(), height());
                cloudTarget.setSize(width(), height());
                if (temporal) { temporal.hist.forEach((t) => t.setSize(histWidth(), histHeight())); temporal.needsReset = true; }
            }
        },
        getDivisor() { return divisor; },
        setDivisor(next) {
            if (disposed) return false;
            const resolved = Math.max(1, Math.round(next));
            if (resolved === divisor) return false;
            divisor = resolved;
            backgroundTarget.setSize(width(), height());
            cloudTarget.setSize(width(), height());
            if (temporal) { temporal.hist.forEach((t) => t.setSize(histWidth(), histHeight())); temporal.needsReset = true; }
            return true;
        },
        getResolution() { return { width: width(), height: height(), divisor }; },
        dispose() {
            if (disposed) return;
            disposed = true;
            if (temporal) { temporal.hist.forEach((t) => t.dispose()); temporal.material.dispose(); temporal = null; }
            if (sky?.uniforms?.temporalPhase) sky.uniforms.temporalPhase.value = 0;
            if(cachedClouds && sky?.cachedCloudDisplay===cachedClouds)sky.setCachedCloudDisplay(null);
            cachedClouds?.dispose();cachedClouds=null;
            backgroundScene.remove(backgroundDome);
            cloudScene.remove(cloudDome);
            if (backgroundDome?.material && originalBackgroundToneMapped !== null) {
                backgroundDome.material.toneMapped = originalBackgroundToneMapped;
                backgroundDome.material.needsUpdate = true;
            }
            if (cloudDome?.material && originalCloudToneMapped !== null) {
                cloudDome.material.toneMapped = originalCloudToneMapped;
                cloudDome.material.needsUpdate = true;
            }
            if (attachedScene) {
                // attach() reparents the real domes into private offscreen
                // scenes. Restore them before releasing the pass so disposing
                // this optimization independently cannot make the sky vanish.
                if (backgroundDome) attachedScene.add(backgroundDome);
                if (cloudDome) attachedScene.add(cloudDome);
                attachedScene.remove(backgroundProxy, proxy);
            }
            backgroundTarget.dispose();
            cloudTarget.dispose();
            proxyGeometry.dispose();
            backgroundMaterial.dispose();
            proxyMaterial.dispose();
            backgroundDome = null;
            cloudDome = null;
            sky = null;
            attachedScene = null;
        },
    };
}
