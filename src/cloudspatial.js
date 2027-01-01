import { makeCachedCloudDisplay } from '../engine/cached_cloud_display.js';

// Current-frame spatial sky downsampling, or Performance's world panorama.
//
// Balanced/High render the world cloud dome for the current camera at reduced
// resolution. Performance uses completed world-direction cloud panoramas with
// wind/translation correction; neither path accumulates screen-space history.
// A panorama is seconds old, so whatever moves faster than the clouds would show
// twice in it: while a tornado or a storm line is near, Performance draws the
// clouds live as well and fades over to them. The
// background and cloud volume use separate targets so authored layers can
// remain between them (Ringworld background -100, structure -99, cloud -98,
// curved high cloud -97) instead of being flattened into the wrong order.
// Whoever knows by then what stands in front of the sky hands it to render():
// clouds that land and houses cover are not worked out.

const LUMINANCE = [0.2126, 0.7152, 0.0722];

/**
 * A texel of the clouds without what is chance in it. Between two bulges of a cloud the light changes faster than a ray's few
 * looks for it can follow, and single texels stand out there, or frayed lines. What no slope beside it explains is such a
 * texel, and it takes the light of its neighbours. (A real peak goes on falling farther out.) Its cover stays, and so do outlines
 * and shapes.
 * texel(x, y): the premultiplied picture so many texels to the right and below.
 */
export const evenLight = (T, texel) => T.Fn(() => {
    const own = texel(0, 0).toVar();
    T.If(own.a.greaterThan(0.01), () => {
        const weigh = T.vec3(...LUMINANCE), mine = own.rgb.div(own.a).toVar(), sum = T.vec3(0).toVar(), all = T.float(0).toVar();
        const look = (x, y, share) => {
            const t = texel(x, y).toVar(), light = t.rgb.div(t.a.max(1e-3)).toVar(), alike = T.min(t.a.div(own.a), 1).toVar(), w = alike.mul(alike).mul(share).toVar();
            sum.addAssign(light.mul(w)); all.addAssign(w);
            return T.dot(light, weigh);
        };
        const [right, left, below, above] = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => look(x, y, 1).toVar());
        const slope = T.max(T.abs(right.sub(left)), T.abs(below.sub(above))).mul(0.25).toVar(), ring = right.add(left).add(below).add(above).mul(0.25).toVar();
        const wide = [[2, 0], [-2, 0], [0, 2], [0, -2]].map(([x, y]) => look(x, y, 0)).reduce((a, b) => a.add(b)).mul(0.25);
        for (const [x, y] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) look(x, y, 0.5);
        const mean = sum.div(all.max(1e-3)).toVar(), bright = T.dot(mine, weigh).toVar(), out = bright.sub(T.dot(mean, weigh)).toVar();
        const goesOn = T.max(ring.sub(wide).mul(out.lessThan(0).select(T.float(-1), T.float(1))), 0);
        const odd = T.abs(out).div(slope.add(goesOn.mul(0.6)).add(bright.mul(0.006)).add(1e-4));
        own.assign(T.vec4(T.mix(mine, mean, T.smoothstep(1.4, 2.6, odd).mul(all.min(1)).mul(0.85)).mul(own.a), own.a));
    });
    return own;
})();

/**
 * 1 where a block of pixels shows some of the sky, 0 where something covers all of it. stands(x, y): above zero where something stands
 * that hides what lies behind it. from, to: the first pixel of the block, and the first one after it.
 */
export const showsSky = (T, stands, from, to) => T.Fn(() => {
    const open = T.float(0).toVar(), first = from.toVar(), end = to.toVar();
    T.Loop({ start: T.int(first.y), end: T.int(end.y), type: 'int', name: 'row' }, ({ row }) => {
        T.Loop({ start: T.int(first.x), end: T.int(end.x), type: 'int', name: 'column' }, ({ column }) => {
            T.If(stands(column, row).lessThanEqual(0), () => { open.assign(1); T.Break(); });
        });
        T.If(open.greaterThan(0.5), () => { T.Break(); });
    });
    return open;
})();


export function makeSpatialCloudPass(THREE, renderer, camera, { div = 2 } = {}) {
    const T3 = THREE;
    let divisor = Math.max(1, Math.round(div));
    const width = () => Math.max(1, Math.ceil(innerWidth / divisor));
    const height = () => Math.max(1, Math.ceil(innerHeight / divisor));
    const full = () => [Math.max(1, Math.ceil(innerWidth)), Math.max(1, Math.ceil(innerHeight))];
    const makeTarget = (name, size = [width(), height()]) => {
        const result = new T3.RenderTarget(...size, {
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
    // (stars, moon and sun are fine and cost next to nothing: only the clouds are drawn smaller)
    const backgroundTarget = makeTarget('eanpa_current_spatial_background', full());
    const cloudTarget = makeTarget('eanpa_current_spatial_clouds'), evenTarget = makeTarget('eanpa_even_clouds');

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
    // tone-mapped once with the rest of the scene. A reduced target is enlarged
    // along a Catmull-Rom curve (five bilinear reads): plain bilinear filtering
    // makes half-resolution cloud edges soft and stepped.
    // It is enlarged as the eye will see it, not as light: a rim lit by the sun can be fifty times brighter than the
    // cloud beside it. Blended as light its texel would outshine all of the way to the next one, and the rim
    // stand there as a row of squares. So bright light is squeezed while it lies in the small picture.
    const LUMA = T3.vec3(...LUMINANCE);
    const squeeze = (rgb) => T3.vec3(rgb).div(T3.dot(rgb, LUMA).max(0).add(1)), release = (rgb) => rgb.div(T3.dot(rgb, LUMA).min(0.996).oneMinus());
    proxyMaterial.toneMapped = true;
    const source = T3.texture(evenTarget.texture);
    const targetSize = T3.uniform(new T3.Vector2(width(), height()));
    const reduced = T3.uniform(divisor > 1 ? 1 : 0);
    const livePicture = T3.Fn(() => {
        const uv = T3.screenUV, value = T3.vec4(0).toVar();
        T3.If(reduced.lessThan(0.5), () => { value.assign(source.sample(uv).level(0)); }).Else(() => {
            const p = uv.mul(targetSize).sub(0.5), i = p.floor().add(0.5).toVar(), f = p.fract().toVar();
            const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)).toVar();
            const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
            const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
            const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toVar();
            const w12 = w1.add(w2).toVar();
            const at = (offset) => i.add(offset).div(targetSize);
            const a = at(T3.vec2(-1)).toVar(), b = at(w2.div(w12)).toVar(), c = at(T3.vec2(2)).toVar();
            const tap = (x, y, w) => source.sample(T3.vec2(x, y)).level(0).mul(w);
            const wn = w12.x.mul(w0.y).toVar(), ww = w0.x.mul(w12.y).toVar(), wm = w12.x.mul(w12.y).toVar();
            const we = w3.x.mul(w12.y).toVar(), ws = w12.x.mul(w3.y).toVar();
            value.assign(tap(b.x, a.y, wn).add(tap(a.x, b.y, ww)).add(tap(b.x, b.y, wm))
                .add(tap(c.x, b.y, we)).add(tap(b.x, c.y, ws)).div(wn.add(ww).add(wm).add(we).add(ws)));
            // the curve may dip below zero beside a bright rim
            value.assign(T3.vec4(value.rgb.max(0), value.a.clamp(0, 1)));
        });
        return T3.vec4(release(value.rgb), value.a);
    });
    const evenQuad = new T3.QuadMesh(new T3.NodeMaterial());
    evenQuad.name = 'single_texels_out_of_line'; evenQuad.material.name = 'clouds without single odd texels';
    evenQuad.material.vertexNode = T3.vec4(T3.positionGeometry, 1);
    {
        const here = T3.screenCoordinate.xy.floor(), last = targetSize.sub(1);
        evenQuad.material.fragmentNode = evenLight(T3, (x, y) => T3.textureLoad(cloudTarget.texture, T3.ivec2(T3.clamp(here.add(T3.vec2(x, y)), T3.vec2(0), last))));
    }
    const drawEven = () => { renderer.setRenderTarget(evenTarget); renderer.render(evenQuad, evenQuad.camera); };
    const current = livePicture().toVar();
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

    // How far the air is clear, one texel per block of pixels. It is drawn first and
    // every ray then starts close to its cloud: the same picture in fewer steps.
    let clearTarget = null, clearQuad = null;
    const clearSize = () => [width(), height()].map((n) => Math.max(1, Math.ceil(n / sky.clearWay.BLOCK)));
    const makeClearWay = () => {
        clearTarget = new T3.RenderTarget(...clearSize(), {
            depthBuffer: false, type: T3.HalfFloatType, format: T3.RedFormat, minFilter: T3.NearestFilter, magFilter: T3.NearestFilter,
        });
        clearTarget.texture.name = 'eanpa_clear_way';
        clearTarget.texture.colorSpace = T3.NoColorSpace;
        clearTarget.texture.generateMipmaps = false;
        openTarget = clearTarget.clone();
        openTarget.texture.name = 'eanpa_blocks_with_sky';
        openQuad = new T3.QuadMesh(new T3.NodeMaterial());
        openQuad.name = openQuad.material.name = 'blocks that show some of the sky';
        openQuad.material.depthTest = openQuad.material.depthWrite = openQuad.material.toneMapped = false;
        openQuad.material.vertexNode = T3.vec4(T3.positionGeometry, 1);
        {
            const block = T3.screenCoordinate.xy.floor(), size = T3.vec2(T3.textureSize(standing, 0)), share = size.div(blocks);
            openQuad.material.fragmentNode = T3.vec4(showsSky(T3, (x, y) => T3.textureLoad(standing, T3.ivec2(x, y)).a.sub(1), block.mul(share).floor(), block.add(1).mul(share).ceil().min(size)), 0, 0, 1);
        }
        blocks.value.set(...clearSize());
        clearQuad = new T3.QuadMesh(sky.clearWay.createMaterial(open));
        // QuadMesh.render would swap the vertex graph, and what was compiled ahead would be built again.
        clearQuad.material.vertexNode = T3.vec4(T3.positionGeometry, 1);
        clearQuad.name = 'clear_way_to_the_clouds';
        sky.clearWay.use(clearTarget.texture);
    };
    const drawClearWay = (behind = null) => {
        open.value = behind ? openTarget.texture : anywhere;
        if (behind) { standing.value = behind; renderer.setRenderTarget(openTarget); renderer.render(openQuad, openQuad.camera); }
        renderer.setRenderTarget(clearTarget); renderer.render(clearQuad, clearQuad.camera);
    };
    const resizeClearWay = () => { clearTarget?.setSize(...clearSize()); openTarget?.setSize(...clearSize()); if (clearTarget) blocks.value.set(...clearSize()); };

    const savedClearColor = new T3.Color();
    let backgroundDome = null;
    let cloudDome = null;
    let sky = null;
    let attachedScene = null;
    let originalBackgroundToneMapped = null;
    let originalCloudToneMapped = null;
    let originalCloudColor = null;
    let disposed = false;
    let cachedClouds = null;
    // Performance only: share of the live picture, and how far its pipeline is.
    const live = T3.uniform(0);
    let livePipeline = null, liveCompiling = false, liveReady = false, lastTime = null, calmSince = null;
    // Which blocks of the clear way show any of the sky (`behind` in render()).
    let openTarget = null, openQuad = null;
    const nothing = new T3.DataTexture(new Float32Array(4), 1, 1, T3.RGBAFormat, T3.FloatType), anywhere = new T3.DataTexture(new Uint16Array([0x3c00]), 1, 1, T3.RedFormat, T3.HalfFloatType);
    nothing.needsUpdate = anywhere.needsUpdate = true;
    const standing = T3.texture(nothing), open = T3.texture(anywhere), blocks = T3.uniform(new T3.Vector2(1, 1));
    standing.updateMatrix = open.updateMatrix = false;
    const compileLive = async () => {
        const state = T3.RendererUtils.saveRendererState(renderer), dome = cloudDome, visible = dome.visible;
        liveCompiling = true;
        try {
            dome.visible = true; renderer.setMRT(null);
            const building = [];
            if (clearQuad) {
                renderer.setRenderTarget(openTarget); building.push(renderer.compileAsync(openQuad, openQuad.camera));
                renderer.setRenderTarget(clearTarget); building.push(renderer.compileAsync(clearQuad, clearQuad.camera));
            }
            renderer.setRenderTarget(cloudTarget);
            building.push(renderer.compileAsync(cloudScene, camera));
            renderer.setRenderTarget(evenTarget);
            building.push(renderer.compileAsync(evenQuad, evenQuad.camera));
            dome.visible = visible; T3.RendererUtils.restoreRendererState(renderer, state);
            await Promise.all(building);
            liveReady = !disposed;
        } catch (error) { if (!disposed) { console.error('[clouds] live pass', error); dome.visible = visible; } }
        liveCompiling = false;
    };
    /** Decides which picture shows; true while the live one has to be drawn. */
    const chooseLive = () => {
        const time = sky.uniforms.time.value, still = time === lastTime, dt = lastTime === null ? 0 : Math.max(0, Math.min(0.1, time - lastTime));
        lastTime = time;
        const needed = sky.needsLiveClouds;
        if (needed) { calmSince = null; livePipeline ??= compileLive(); }
        else calmSince = live.value > 0 ? Math.min(calmSince ?? time, time) : null;     // (the clock may jump back)
        // back to the panorama once every picture that shows there is from after the storm
        const oldest = cachedClouds.stats.oldestTime, fresh = calmSince !== null && oldest !== null && oldest > calmSince && oldest <= time;
        // (a storm chosen while the clock stands still comes up frame by frame)
        if (needed && liveReady) live.value = Math.min(1, live.value + (still ? 1 / 60 : dt) / 1.5);
        else if (fresh) live.value = Math.max(0, live.value - dt / 1.5);
        return live.value > 0;
    };

    return {
        proxy,
        backgroundProxy,
        get mode() { return cachedClouds ? 'banded-world-direction-cloud-panorama' : 'spatial-current-frame-sky'; },
        get captureStats() { return cachedClouds?.stats ?? null; },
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
            if (sky.clearWay) makeClearWay();
            if (sky.cloudCaptureOptions) {
                cachedClouds = makeCachedCloudDisplay(T3,renderer,sky,camera,sky.cloudCaptureOptions);
                sky.setCachedCloudDisplay(cachedClouds);
                const dir = T3.positionWorld.sub(T3.cameraPosition).normalize();
                const rgba = T3.Fn(() => {
                    const shown = T3.vec4(0).toVar();
                    T3.If(live.lessThan(1), () => { shown.assign(sky.tslUnderMist(cachedClouds.sample(dir,T3.cameraPosition),dir,T3.cameraPosition)); });
                    T3.If(live.greaterThan(0), () => { shown.assign(T3.mix(shown, livePicture(), live)); });
                    return shown;
                })().toVar();
                proxyMaterial.colorNode = rgba.rgb;proxyMaterial.opacityNode = rgba.a;
            }
            if (sky.tslIce) {
                // The ice trails are finer than a reduced pixel and cost one texture look:
                // they are drawn for every pixel and laid behind the low clouds.
                sky.uniforms.iceInDome.value = 0;
                const low = T3.vec4(proxyMaterial.colorNode, proxyMaterial.opacityNode).toVar();
                const ice = sky.tslIce(T3.positionWorld.sub(T3.cameraPosition).normalize(), T3.cameraPosition).toVar();
                proxyMaterial.colorNode = low.rgb.add(ice.rgb.mul(low.a.oneMinus()));
                proxyMaterial.opacityNode = low.a.add(ice.a.mul(low.a.oneMinus()));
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
                originalCloudColor = cloudDome.material.colorNode ?? null;
                if (originalCloudColor) cloudDome.material.colorNode = squeeze(T3.vec3(originalCloudColor).toVar());
                cloudDome.material.toneMapped = false;
                cloudDome.material.needsUpdate = true;
            }
            backgroundScene.add(backgroundDome);
            cloudScene.add(cloudDome);
            scene.add(backgroundProxy, proxy);
            return true;
        },
        async compileAsync() {
            if(disposed||!sky)return;
            const state=T3.RendererUtils.saveRendererState(renderer),visible=cloudDome.visible;
            // The driver works on all of these shaders side by side. Where a host has more of them on their way already
            // (renderer.overlapCompilations), this only asks for its own; called again once all are ready, it draws.
            const inside=renderer.compilationsOverlap===true,ready=inside?null:renderer.overlapCompilations?.();
            try{
                // A clear initial sky hides this mesh. It must nevertheless
                // compile before play, or the first cloudy preset pays for
                // the entire volume shader on the interaction thread.
                cloudDome.visible=true;renderer.setMRT(null);
                try{
                    if(cachedClouds)await cachedClouds.compileAsync();
                    else{
                        renderer.setRenderTarget(cloudTarget);
                        await renderer.compileAsync(cloudScene,camera);
                        if(clearQuad){renderer.setRenderTarget(openTarget);await renderer.compileAsync(openQuad,openQuad.camera);
                            renderer.setRenderTarget(clearTarget);await renderer.compileAsync(clearQuad,clearQuad.camera);}
                        renderer.setRenderTarget(evenTarget);
                        await renderer.compileAsync(evenQuad,evenQuad.camera);
                    }
                    renderer.setRenderTarget(backgroundTarget);
                    await renderer.compileAsync(backgroundScene,camera);
                }finally{await ready?.();}
                if(inside)return;
                if(cachedClouds)await cachedClouds.ensureReady();
                renderer.setRenderTarget(backgroundTarget);
                await renderer.renderAsync(backgroundScene,camera);
                // compileAsync alone does not exercise every final render
                // context variant in the pinned renderer. Submit this exact
                // transparent pass and finish its GPU work before revealing
                // the scene, including when the initial preset is clear.
                if(!cachedClouds){if(clearQuad)drawClearWay();
                renderer.setRenderTarget(cloudTarget);
                await renderer.renderAsync(cloudScene,camera);
                drawEven();}
                await renderer.backend.device.queue.onSubmittedWorkDone();
            }finally{cloudDome.visible=visible;T3.RendererUtils.restoreRendererState(renderer,state);}
        },
        /**
         * behind: a picture as large as the screen and of this very frame, from the same camera, whose alpha is above one where
         * something stands that hides the sky (32-bit numbers, as reflectionPipeline.look() gives it; a picture that is emptied
         * holds an alpha of one). Without it all clouds are worked out.
         */
        async render(behind = null) {
            if (disposed || !backgroundDome || !cloudDome) return;
            const drawLive = cachedClouds ? chooseLive() : true;
            // (also behind the live clouds: reflections are made from the panorama)
            if(cachedClouds)await cachedClouds.update();
            // Center the shells on the observer. Their content uses either
            // current screen UV or a world ray, independently of shell position.
            for(const shell of [backgroundProxy,proxy]){shell.position.copy(camera.position);shell.updateMatrixWorld();}
            const previousTarget = renderer.getRenderTarget();
            renderer.getClearColor(savedClearColor);
            const previousAlpha = renderer.getClearAlpha();
            try {
                renderer.setRenderTarget(backgroundTarget);
                renderer.setClearColor(0x000000, 1);
                await renderer.renderAsync(backgroundScene, camera);
                if(drawLive){if(clearQuad&&cloudDome.visible)drawClearWay(behind);
                renderer.setRenderTarget(cloudTarget);
                renderer.setClearColor(0x000000, 0);
                await renderer.renderAsync(cloudScene, camera);
                drawEven();}
            } finally {
                renderer.setRenderTarget(previousTarget);
                renderer.setClearColor(savedClearColor, previousAlpha);
            }
        },
        resize() {
            if (!disposed) {
                backgroundTarget.setSize(...full());
                cloudTarget.setSize(width(), height()); evenTarget.setSize(width(), height());
                resizeClearWay();
                targetSize.value.set(width(), height());
            }
        },
        getDivisor() { return divisor; },
        setDivisor(next) {
            if (disposed) return false;
            const resolved = Math.max(1, Math.round(next));
            if (resolved === divisor) return false;
            divisor = resolved;
            cloudTarget.setSize(width(), height()); evenTarget.setSize(width(), height());
            resizeClearWay();
            targetSize.value.set(width(), height());
            reduced.value = divisor > 1 ? 1 : 0;
            return true;
        },
        getResolution() { return { width: width(), height: height(), divisor }; },
        dispose() {
            if (disposed) return;
            disposed = true;
            if (sky?.uniforms?.iceInDome) sky.uniforms.iceInDome.value = 1;
            if(cachedClouds && sky?.cachedCloudDisplay===cachedClouds)sky.setCachedCloudDisplay(null);
            cachedClouds?.dispose();cachedClouds=null;
            backgroundScene.remove(backgroundDome);
            cloudScene.remove(cloudDome);
            if (backgroundDome?.material && originalBackgroundToneMapped !== null) {
                backgroundDome.material.toneMapped = originalBackgroundToneMapped;
                backgroundDome.material.needsUpdate = true;
            }
            if (cloudDome?.material && originalCloudToneMapped !== null) {
                cloudDome.material.colorNode = originalCloudColor;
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
            if (clearTarget) sky.clearWay.use(null);
            const owner = sky, way = clearTarget, quad = clearQuad, openWay = openTarget, openDraw = openQuad;
            const release = () => {
                backgroundTarget.dispose();
                cloudTarget.dispose();
                evenTarget.dispose();
                evenQuad.material.dispose();
                way?.dispose(); openWay?.dispose();
                quad?.material.dispose(); openDraw?.material.dispose();
                nothing.dispose(); anywhere.dispose();
                proxyGeometry.dispose();
                backgroundMaterial.dispose();
                proxyMaterial.dispose();
            };
            // A live pass that is still compiling takes what it needs into use again, also
            // after the sky has been thrown away: tidy up behind it.
            if (liveCompiling) void livePipeline.finally(() => { release(); owner?.releaseDomes?.(); });
            else release();
            clearTarget = clearQuad = openTarget = openQuad = null;
            backgroundDome = null;
            cloudDome = null;
            sky = null;
            attachedScene = null;
        },
    };
}
