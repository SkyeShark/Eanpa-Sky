import { makeAmbientOcclusion } from './ambient_occlusion.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { createConvexReceiverIds } from './reflection_receiver_id.js';
import { makeScreenSpaceTrace, worthOf } from './screen_space_trace.js';
import { seldom } from './standing.js';
import { LEVEL } from './nearest_blocks.js';
import { makeLocalReflectionProbe } from './local_reflection_probe.js';
import { makeMirrorProbes } from './mirror_probes.js';
import { makeSceneCapture } from './scene_capture.js';
import { makeSkyGeometryLayer } from './sky_geometry_layer.js';
import { makeReflectionGeometry } from './reflection_geometry.js';
import { hasVisibleEmission } from './visible_emission.js';
import { ditherToScreen } from './screen_dither.js';

// Resolve incoming radiance before Three evaluates each native material BRDF.
// Trace current unlit geometry; reproject only the previous HDR radiance.
// Moving and skinned sources retain their reflections without stale self hits.
// Fresnel, clearcoat, anisotropy and iridescence remain native Three lighting.
export function makeNativeReflectionPipeline(T, renderer, scene, camera, sky, quality, fxaaFactory) {
    const skyLayers = (sky.depthLayers ?? []).map(options => makeSkyGeometryLayer(T,renderer,scene,camera,options));
    const capture = makeSceneCapture(T,renderer,scene);
    // What a mirror sees of the sky: a ring or a moon through its own camera, then sky and clouds, the clouds in front.
    const bodies = skyLayers[0] && sky.bakeView ? new T.RenderTarget(256,256,{type:T.HalfFloatType,depthBuffer:true}) : null;
    if (bodies) bodies.texture.name = 'output';
    const paintSky = (target,view) => {
        if (bodies) skyLayers[0].renderThrough(view,bodies);
        return sky.bakeView(renderer,target,view,bodies ? {behindClouds:bodies.texture,...skyLayers[0].mixing} : {});
    };
    const mirrors = makeMirrorProbes(T,renderer,scene,camera,capture,{paintSky:sky.bakeView ? paintSky : null});
    const localProbe = makeLocalReflectionProbe(T,renderer,scene,camera,{capture,hasMirror:mirrors.has});
    const receiverIds = createConvexReceiverIds();
    const geometry = makeReflectionGeometry(T,renderer,scene,camera,receiverIds);
    const ambientOcclusion = makeAmbientOcclusion(T,renderer,scene,camera,geometry);
    const receiverId = seldom(T.uniform(1).onObjectUpdate(({object}) => receiverIds(object)));
    const sourceReceiverId = seldom(T.uniform(1).onObjectUpdate(({object,material}) =>
        object.userData?.noSSRSource || material.depthWrite === false ? 0 : receiverIds(object)));
    const ssrAllowed = seldom(T.uniform(1).onObjectUpdate(({object}) =>
        object.userData?.noSSR || object.userData?.noSkyReflection ? 0 : 1));
    const shared = value => T.uniform(value).setGroup(T.renderGroup);
    const history = new T.RenderTarget(1, 1, {count: 2, type: T.HalfFloatType});
    history.texture.name = 'Reflection radiance history';
    history.texture.generateMipmaps = true;
    history.texture.minFilter = T.LinearMipmapLinearFilter;
    history.textures[1].name = 'Reflection source history';
    history.textures[1].type = T.FloatType;
    history.textures[1].minFilter=history.textures[1].magFilter=T.NearestFilter;
    history.depthTexture = new T.DepthTexture(1, 1, T.FloatType);
    // Explicit screen UVs avoid per-object texture-matrix uniforms. The local
    // TextureNode.clone() patch preserves this policy through sample/LOD chains.
    const sourceColor = T.texture(history.texture,T.screenUV);
    const sourceDepth = T.texture(history.depthTexture,T.screenUV);
    const sourceIds = T.texture(history.textures[1],T.screenUV);
    for (const node of [sourceColor, sourceDepth, sourceIds]) node.updateMatrix = false;
    const currentDepth=T.texture(geometry.target.depthTexture,T.screenUV);
    const currentIds=ambientOcclusion.textureNode;
    const motion=T.texture(geometry.target.textures[1],T.screenUV);
    for(const node of [currentDepth,currentIds,motion])node.updateMatrix=false;
    for(const node of [sourceIds,currentIds,motion])node.setSampler(false);
    const previousProjection = shared(camera.projectionMatrix.clone());
    const previousNear = shared(camera.near), previousFar = shared(camera.far);
    const historyValid = shared(0);
    const historySize=shared(new T.Vector2(1,1));
    const params = {maxDistance: shared(32), thickness: shared(0.15), quality: shared(1), coarseDepthGate: shared(1)};
    // (rays leap over blocks of pixels in which nothing stands as near as they run: a third of the looks, and the same hits)
    const {nearest} = ambientOcclusion, nearestIn = nearest ? {count:nearest.count, around:nearest.around, of:block=>currentIds.load(T.ivec2(block)).level(T.int(LEVEL)).rgb} : null;
    const trace = makeScreenSpaceTrace({colorNode: sourceColor, depthNode: currentDepth, nearestIn,
        objectIdNode: T.sample(coord => currentIds.load(coord.mul(historySize).floor()).a),
        hitNormalNode:T.sample(coord=>ambientOcclusion.unpackNormal(currentIds.load(coord.mul(historySize).floor()).rg)),
        sampleRadiance:T.Fn(([coord,lod])=>{
            const m=motion.load(coord.mul(historySize).floor()).toVar();
            const uv=coord.sub(m.xy).toVar(),result=T.vec4(0).toVar();
            T.If(uv.greaterThan(T.vec2(0)).all().and(uv.lessThan(T.vec2(1)).all()),()=>{
                const old=sourceIds.load(uv.mul(historySize).floor()).toVar();
                const rawDepth=sourceDepth.sample(uv).r;
                const z=renderer.logarithmicDepthBuffer ? T.logarithmicDepthToViewZ(rawDepth,previousNear,previousFar)
                    : camera.isPerspectiveCamera ? T.perspectiveDepthToViewZ(rawDepth,previousNear,previousFar)
                    : T.orthographicDepthToViewZ(rawDepth,previousNear,previousFar);
                const tolerance=m.z.abs().mul(.003).max(.03);
                const valid=T.abs(old.a.sub(m.a)).lessThan(.25).and(T.abs(z.sub(m.z)).lessThan(tolerance));
                T.If(valid,()=>{result.assign(sourceColor.sample(uv).level(lod));});
            });
            return result;
        }),
        camera, projection: T.cameraProjectionMatrix, projectionInverse: T.cameraProjectionMatrixInverse,
        near: T.cameraNear, far: T.cameraFar, ...params,
        logarithmicDepthBuffer: renderer.logarithmicDepthBuffer});
    const ssrWeight = shared(1), skyWeight = shared(1), probeWeight = shared(1), raysFrom = shared(0.003);
    const installed = new Map();
    let environmentTexture = null;
    const registerObject = root => { capture.registerObject(root); mirrors.registerObject(root); localProbe.registerObject(root); root.traverse(object => {
        for(const material of (Array.isArray(object.material) ? object.material : [object.material])) {
            // (a mirror ball has its surroundings in its own environment: nothing to trace)
            if(!material || installed.has(material) || mirrors.owns(material) || material.userData?.noSSR || material.userData?.noSkyReflection) continue;
            if(!(material.isMeshStandardMaterial || material.isMeshStandardNodeMaterial || material.isMeshPhysicalMaterial || material.isMeshPhysicalNodeMaterial)) continue;
            if(!material.envMap && !material.envNode && environmentTexture) material.envMap=environmentTexture;
            const own = Object.hasOwn(material, 'setupEnvironment');
            const original = material.setupEnvironment ?? T.MeshStandardNodeMaterial.prototype.setupEnvironment;
            const replacement = function(builder) {
                const native = original.call(this, builder);
                if(!native || builder.context.eanpaReflectionSurfacePass !== true) return native;
                return new class extends T.Node {
                    constructor() { super('vec3'); this.isLightingNode = true; }
                    setup(b) {
                        native.setup(b);
                        const model = b.context.lightingModel;
                        const nativeRadiance = b.context.radiance;
                        const coatRadiance = model.clearcoatRadiance;
                        const baseNormal = material.anisotropy > 0 || material.useAnisotropy
                            ? T.bentNormalView : T.normalView;
                        // A ray that could not change one of the 255 steps in which the picture is kept is not sent. (Dry ground mirrors three or four hundredths and is so rough
                        // that a tenth of that is believed. Two thirds of all rays were of that kind, and where one pixel in a few sends one, all of its neighbours wait for it.)
                        // What is a little above that limit counts by degrees: in the dark, beside a bright lamp, one would see where it ends.
                        const applyLobe = (radiance, normal, roughness, f0) => {
                            const worth = worthOf(f0, roughness, normal.dot(T.positionViewDirection).clamp());
                            const reflected = T.positionViewDirection.negate().reflect(normal);
                            const direction = T.mix(reflected, normal, roughness.pow(4)).normalize();
                            const resolved = T.Fn(([incoming]) => {
                                const worldRay = T.cameraWorldMatrix.mul(T.vec4(direction,0)).xyz;
                                const probe = localProbe.sample(T.positionWorld,worldRay,roughness).toVar();
                                const influence = probe.a.mul(probeWeight);
                                const fallback = incoming.mul(skyWeight).mul(influence.oneMinus())
                                    .add(probe.rgb.mul(influence)).toVar();
                                const result = fallback.toVar();
                                T.If(historyValid.greaterThan(0).and(ssrAllowed.greaterThan(0)).and(roughness.lessThan(0.8)).and(worth.greaterThan(raysFrom)), () => {
                                    const origin = T.positionView;
                                    const ray = direction;
                                    const plane = T.normalViewGeometry;
                                    const hit = trace(origin, ray, plane, receiverId, roughness).mul(worth.smoothstep(raysFrom, raysFrom.mul(2).add(1e-6))).toVar();
                                    const confidence = hit.a.mul(ssrWeight);
                                    result.assign(fallback.mul(confidence.oneMinus())
                                        .add(hit.rgb.mul(ssrWeight)));
                                });
                                return result;
                            })(radiance);
                            radiance.assign(resolved);
                        };
                        // (a thin film throws back more than what is under it)
                        const f0 = T.specularColorBlended, film = material.useIridescence ? T.iridescence : 0;
                        applyLobe(nativeRadiance, baseNormal, T.roughness, T.max(f0.r, f0.g, f0.b, film));
                        if(coatRadiance) applyLobe(coatRadiance, T.clearcoatNormalView, T.clearcoatRoughness, T.float(0.04));
                        return T.vec3(0);
                    }
                }();
            };
            const release = () => {
                if (material.setupEnvironment === replacement) {
                    if (own) material.setupEnvironment=original; else delete material.setupEnvironment;
                }
                material.removeEventListener('dispose',release);
                installed.delete(material);
            };
            installed.set(material, {own, original, replacement, release});
            material.addEventListener('dispose',release);
            material.setupEnvironment = replacement;
            material.needsUpdate = true;
        }
    }); };
    registerObject(scene);
    const scenePass = T.pass(scene, camera, {samples: 0});
    // WebGPU depth24plus cannot be copied into depth32float. Keep both
    // attachments explicitly identical; failed GPU copies otherwise read zero.
    scenePass.getTexture('depth').type = T.FloatType;
    scenePass.name = 'Native PBR with local radiance';
    scenePass.contextNode = T.context({eanpaReflectionSurfacePass: true, getAO:ambientOcclusion.getAO});
    const outputs = {output: T.output,
        normal: T.vec4(T.packNormalToRGB(T.normalView), sourceReceiverId),
        metalrough: T.vec4(T.metalness, T.roughness, 1, T.diffuseColor.a),
        emissive: T.vec4(T.emissive, T.diffuseColor.a)};
    const mrt = T.mrt(outputs);
    for(const channel of ['normal','metalrough','emissive']) mrt.setBlendMode(channel, {blending:T.MaterialBlending});
    scenePass.setMRT(mrt);
    for(const channel of ['metalrough','emissive']) scenePass.getTexture(channel).type = T.UnsignedByteType;
    // What a mirror or the probe takes is drawn with this pass's own shaders: without rays on the screen, its occlusion and the probe itself.
    let kept = null;
    capture.asViewer({target:scenePass.renderTarget, outputs:mrt, context:()=>scenePass._getPassContext(renderer), onScreen(on) {
        if(!on) kept ??= [historyValid.value,probeWeight.value];
        if(kept) [historyValid.value,probeWeight.value] = on ? kept : [0,0];
        if(on) kept = null;
        ambientOcclusion.onScreen(on);
    }});
    const sceneColor = scenePass.getTextureNode('output');
    const bloomWeight = T.uniform(1);
    const beauty = sceneColor;
    const glow = bloom(scenePass.getTextureNode('emissive'), .28, .42);
    const display = T.convertToTexture(T.renderOutput(beauty.add(glow.mul(bloomWeight))));
    const pipeline = new T.RenderPipeline(renderer);
    pipeline.outputNode = ditherToScreen(T, fxaaFactory(display));
    pipeline.outputColorTransform = false;
    let disposed = false, aoEnabled = true, bloomEnabled = true, auditing = false;
    let emissionPresent = true;
    const renderBloom = glow.updateBefore.bind(glow);
    glow.updateBefore = frame => { if (bloomEnabled && emissionPresent) renderBloom(frame); };
    const bufferSize = new T.Vector2(), lastPosition = new T.Vector3();
    const lastOrientation = new T.Quaternion();
    let hasHistory = false;
    const invalidateHistory = () => { historyValid.value = 0; hasHistory = false; };
    const prepareHistory = () => {
        renderer.getDrawingBufferSize(bufferSize);
        historySize.value.copy(bufferSize);
        if (history.width !== bufferSize.x || history.height !== bufferSize.y) {
            history.setSize(bufferSize.x, bufferSize.y);
            renderer.initRenderTarget(history);
            invalidateHistory();
        }
        // Camera reprojection handles ordinary movement. Cuts and a changed
        // lens must start with the native environment, never stale geometry.
        if (hasHistory && (camera.position.distanceToSquared(lastPosition) > 25
            || Math.abs(camera.quaternion.dot(lastOrientation)) < 0.95
            || !camera.projectionMatrix.equals(previousProjection.value))) invalidateHistory();
    };
    const captureHistory = () => {
        for (const [channel, target] of [['output', history.texture], ['depth', history.depthTexture]]) {
            renderer.copyTextureToTexture(scenePass.getTexture(channel), target);
        }
        renderer.copyTextureToTexture(geometry.target.textures[1],history.textures[1]);
        previousProjection.value.copy(camera.projectionMatrix);
        previousNear.value = camera.near; previousFar.value = camera.far;
        lastPosition.copy(camera.position); lastOrientation.copy(camera.quaternion);
        hasHistory = true; historyValid.value = 1;
    };
    prepareHistory();
    // (nothing moves between the passes of one picture: where everything stands is worked out once)
    let placed = false;
    const inPlace = async draw => {
        const moves = scene.matrixWorldAutoUpdate;
        if (moves) { if (!placed) scene.updateMatrixWorld(); placed = true; scene.matrixWorldAutoUpdate = false; }
        try { return await draw(); } finally { scene.matrixWorldAutoUpdate = moves; }
    };
    let looked = false;
    const lookAround = async () => { await geometry.render(); ambientOcclusion.measure(); };
    return {supported:true, mode:'native-pbr-screen-space-radiance', pipeline, scenePass, history, trace, geometry, localProbe, mirrors, ambientOcclusion, skyLayers, registerObject, invalidateHistory,
        ssrImplementation:'current-geometry-motion-reprojected-radiance', ssrNode:params,
        ssrMaterialResponse:'native-three-base-clearcoat-anisotropy-iridescence-specular-ior',
        nativeEnvironmentPbr:true, get sceneColorAttachments(){return scenePass.renderTarget.textures.length;}, aoAvailable:true, aoQuality:'Medium',
        bloomAvailable:true, get aoEnabled(){return aoEnabled}, get bloomEnabled(){return bloomEnabled},
        get bloomActive(){return bloomEnabled && emissionPresent},
        setAOEnabled(value){aoEnabled=!!value;ambientOcclusion.setEnabled(aoEnabled);return aoEnabled;},
        setBloomEnabled(value){bloomEnabled=!!value;return bloomEnabled;},
        setAuditContributions({ssr=true,sky=true,probe=true}={}){ssrWeight.value=ssr?1:0;skyWeight.value=sky?1:0;probeWeight.value=probe?1:0;auditing=!ssr||!sky||!probe;},
        /** the least that a ray must be able to change for it to be sent, as a share of white (0: every ray, to compare) */
        raysFrom,
        setSsrParams(values={}){for(const k of ['maxDistance','thickness','quality','coarseDepthGate'])if(values[k]!==undefined)params[k].value=values[k];},
        setEnvironment(texture){environmentTexture=texture;invalidateHistory();localProbe.setEnvironment(texture);mirrors.setEnvironment(texture);
            for(const material of installed.keys())if(material.envMap!==texture){material.envMap=texture;material.needsUpdate=true;}
            texture.userData.eanpaReflectionMaterialCount=installed.size;return texture;},
        update(){}, resize(w,h){scenePass.setSize(w,h);ambientOcclusion.resize(w,h);invalidateHistory();},
        async compileAsync(onProgress){
            // The pinned PassNode uses the same merged context for compilation
            // and rendering, so the warmed native-PBR variant is reusable.
            const savedContext=renderer.contextNode, savedTarget=renderer.getRenderTarget(), savedMrt=renderer.getMRT();
            // One pass is written while the driver works on the ones before. Inside a host's own overlap this only asks
            // for the shaders; once they and the sky are ready the host has the mirrors drawn.
            const inside=renderer.compilationsOverlap===true, ready=inside ? null : renderer.overlapCompilations?.();
            try {
                try {
                    onProgress?.('preparing distant sky geometry…');
                    for(const layer of skyLayers)await layer.compileAsync();
                    onProgress?.('preparing surface lighting and weather…');
                    await scenePass.compileAsync(renderer);
                    onProgress?.('preparing local reflections…');
                    await localProbe.compileAsync();
                    await geometry.compileAsync();
                } finally { await ready?.(); }
                if(!inside)mirrors.captureAll();
                return true;
            }
            finally {for(const layer of skyLayers)layer.restoreVisibility();renderer.contextNode=savedContext;renderer.setRenderTarget(savedTarget);renderer.setMRT(savedMrt);}
        },
        /**
         * Draws where everything stands, the first step of render(), for whoever wants to know it earlier: what something covers
         * of the sky needs no clouds. Gives a small picture over the whole screen whose green is above zero in every block of pixels that
         * shows some of the sky (null while something that can be seen through stands in view). Nothing may be moved between this and render().
         */
        async look(){if(disposed)return null;looked=placed=false;
            await inPlace(lookAround);looked=true;return geometry.hidesAll ? ambientOcclusion.nearest?.skyIn ?? null : null;
        },
        async render(){if(!disposed)await inPlace(async()=>{
            try{prepareHistory();for(const layer of skyLayers)await layer.render();
            if(!auditing)mirrors.update(localProbe.update());if(!looked)await lookAround();ambientOcclusion.render();
            emissionPresent=hasVisibleEmission(scene,camera);
            bloomWeight.value=bloomEnabled && emissionPresent ? 1 : 0;
            pipeline.render();if(!auditing)captureHistory();
        }finally{looked=placed=false;for(const layer of skyLayers)layer.restoreVisibility();}});},
        dispose(){if(disposed)return;disposed=true;pipeline.dispose();for(const layer of skyLayers)layer.dispose();localProbe.dispose();mirrors.dispose();bodies?.dispose();capture.dispose();geometry.dispose();history.dispose();scenePass.dispose();ambientOcclusion.dispose();glow.dispose();
            display._quadMesh?.material?.dispose();display.renderTarget?.dispose();display.dispose();
            for(const [material,state]of installed){state.release();material.needsUpdate=true;}
            installed.clear();},
    };
}
