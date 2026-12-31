import { panoramaDirection, panoramaUV } from './cloud_panorama_map.js';

// Performance display only. World density, rain and cloud-shadow maps continue
// to update independently. Completed panoramas publish atomically; an unfinished
// scissor band never becomes visible or enters a reflection bake.
export function makeCachedCloudDisplay(T, renderer, sky, camera, options = {}) {
    const bounded = (name, fallback, min, max, integer = false) => {
        const value = options[name] ?? fallback;
        if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
            throw new RangeError(`Invalid cloud capture ${name}: ${value}`);
        return value;
    };
    const width = bounded('width',4096,16,8192,true), height = bounded('height',640,16,2048,true);
    const bands = bounded('bands',Math.min(height,40),1,height,true);
    const refreshSeconds = bounded('refreshSeconds',9,.1,60);
    const blendSeconds = bounded('blendSeconds',9,.05,60);
    const u = sky.uniforms;
    const shared = value => T.uniform(value).setGroup(T.renderGroup);
    // How far away the clouds of a picture are, by direction: small, and smooth over some degrees.
    const DEPTHS = [256,128];
    const makeRecord = index => {
        const target = new T.RenderTarget(width, height, {count:2,type:T.HalfFloatType, depthBuffer:false});
        for(const texture of target.textures)Object.assign(texture, {wrapS:T.RepeatWrapping, wrapT:T.ClampToEdgeWrapping,
            minFilter:T.LinearFilter, magFilter:T.LinearFilter, generateMipmaps:false,
            colorSpace:T.NoColorSpace});
        target.texture.name = `eanpa-cloud-panorama-${index}`;
        target.textures[1].format = T.RedFormat;
        target.textures[1].name = `eanpa-cloud-distance-${index}`;
        const depths = new T.RenderTarget(DEPTHS[0],DEPTHS[1],{type:T.HalfFloatType,format:T.RedFormat,depthBuffer:false});
        Object.assign(depths.texture,{name:`eanpa-cloud-depths-${index}`,wrapS:T.RepeatWrapping,wrapT:T.ClampToEdgeWrapping,
            minFilter:T.LinearFilter,magFilter:T.LinearFilter,generateMipmaps:false,colorSpace:T.NoColorSpace});
        return {target, depths, origin:new T.Vector3(), wind:new T.Vector3(), light:new T.Vector3(),
            sun:new T.Vector3(), stretch:new T.Vector3(1,1,1), flow:new T.Vector2(),
            altitude:1000, time:-Infinity, signature:[]};
    };
    const records = [0,1,2].map(makeRecord);
    let current = records[0], previous = records[1], staging = records[2];
    const makeView = record => ({
        texture:T.texture(record.target.texture), depths:T.texture(record.depths.texture), origin:shared(new T.Vector3()),
        wind:shared(new T.Vector3()), light:shared(new T.Vector3(1,1,1)), altitude:shared(1000),
        stretch:shared(new T.Vector3(1,1,1)), flow:shared(new T.Vector2()), time:shared(0),
    });
    const oldView = makeView(previous), newView = makeView(current), blend = shared(1);
    for (const view of [oldView,newView]) view.texture.updateMatrix = view.depths.updateMatrix = false;
    const captureOrigin = shared(new T.Vector3());
    const capture = sky.createCloudCaptureMaterial(captureOrigin, {width, height});
    const quad = new T.QuadMesh(capture.material);
    // Use exactly the same vertex graph for warmup and draws. QuadMesh.render
    // temporarily replaces it, which would create a second pipeline at startup.
    capture.material.vertexNode = T.vec4(T.positionGeometry,1);
    // Where the wind has carried a cloud since its picture was taken follows from its distance. Told pixel by pixel that distance jumps at
    // every outline, from the cloud to the usual height of clouds behind it, and the picture tore there: soft rims were cut hard, scraps became
    // slivers and hooks. So the distances of a finished picture are spread over some degrees, each by how much cloud there is, also over
    // the clear sky beside a cloud: rim, cloud and surroundings then move as one. Kept as a share of the usual distance in that direction, which
    // is what there is where no cloud is near.
    const usual = (dir, altitude, y) => altitude.sub(y).max(1).div(dir.y.max(.04)).min(u.fadeDist);
    const taken = {picture:T.texture(staging.target.texture),distance:T.texture(staging.target.textures[1]),altitude:T.uniform(1000),y:T.uniform(0)};
    taken.picture.updateMatrix = taken.distance.updateMatrix = false;
    const REACH = 4, STRIDE = 6.5;          // looks to each side, and texels of the picture between two of them
    const spread = uv => {
        const sum = T.float(0).toVar(), weight = T.float(0).toVar();
        // (As wide around as it is high: overhead, where all directions meet, that is the whole circle, looked at in the same places
        // from everywhere. Or the distances would differ around that point, and the picture would show a star there.)
        const up = panoramaDirection(T,uv).y, around = 1/(2*REACH+1);
        const across = T.float(STRIDE/width).div(up.mul(up).oneMinus().max(1e-8).sqrt()).min(around).toVar(), middle = T.select(across.greaterThan(around*.98),T.float(0),uv.x).toVar();
        for (let j=-REACH;j<=REACH;j++) for (let i=-REACH;i<=REACH;i++) {
            const near = Math.exp(-(i*i+j*j)/(REACH*REACH*.45)); if (near<.02) continue;
            const at = T.vec2(middle.add(across.mul(i+.5*(j&1))),uv.y.add(j*STRIDE/height).clamp(.5/height,1-.5/height));
            sum.addAssign(taken.distance.sample(at).level(0).r.mul(1000).div(usual(panoramaDirection(T,at),taken.altitude,taken.y)).mul(near));
            weight.addAssign(taken.picture.sample(at).level(0).a.mul(near));
        }
        return sum.add(.02).div(weight.add(.02)).clamp(.4,2.5);
    };
    const spreading = new T.NodeMaterial();
    spreading.name='Distances of the cloud panorama';spreading.depthTest=spreading.depthWrite=spreading.toneMapped=false;
    spreading.fragmentNode=T.Fn(() => T.vec4(spread(T.uv()),0,0,1))();spreading.vertexNode=T.vec4(T.positionGeometry,1);
    const spreadQuad = new T.QuadMesh(spreading);
    let ready = false, disposed = false, released = false, band = -1, publishedAt = 0;
    let lastUpdateTime = null, bandSeconds = .5, catching = false;
    let initialization = null, updating = null, compiling = false;
    let savedState;
    const observer = new T.Vector3();
    const observerNode = shared(new T.Vector3());
    const signatureNames = ['finalMul','wispOn','stormCanopy','cloudWeatherGrey','wispOpacity'];
    const sunK = u.cloudSunK ?? u.lightK;       // the share of sunlight that the clouds themselves use
    const lightNode = u.cloudLightColor.mul(sunK).add(u.cloudAmbSky.mul(.5))
        .add(u.cloudAmbGround.mul(.15)).mul(u.cloudRadiance).mul(u.cloudRadianceScale).max(.001);
    const lightFloor = new T.Vector3(.001,.001,.001);
    const lightValue = target => target.copy(u.cloudLightColor.value).multiplyScalar(sunK.value)
        .addScaledVector(u.cloudAmbSky.value,.5).addScaledVector(u.cloudAmbGround.value,.15)
        .multiplyScalar(u.cloudRadiance.value*u.cloudRadianceScale.value).max(lightFloor);
    const stats = {mode:'banded-world-direction-cloud-panorama',width,height,bands,
        refreshSeconds,blendSeconds,activeBlendSeconds:blendSeconds,captures:0,bandDraws:0,fullDraws:0,failures:0,
        distanceReprojection:true,textureBytes:(width*height*10+DEPTHS[0]*DEPTHS[1]*2)*3,
        publishedTime:null,captureTime:null,band:-1,blend:1,liveCloudShadows:true,liveLocalReflections:true,
        /** when the oldest picture that still shows was taken; the outgoing one counts until its fade is over */
        oldestTime:null};
    const setBlend = value => {
        stats.blend = blend.value = value;
        stats.oldestTime = value<1 ? previous.time : current.time;
    };
    const publishView = (view, record) => {
        view.texture.value = record.target.texture;
        view.depths.value = record.depths.texture;
        view.origin.value.copy(record.origin);view.wind.value.copy(record.wind);
        view.light.value.copy(record.light);view.altitude.value = record.altitude;
        view.stretch.value.copy(record.stretch);view.flow.value.copy(record.flow);
        view.time.value=Number.isFinite(record.time)?record.time:u.time.value;
    };
    // The height of what one sees of the low clouds: a third up a cumulus, just above the
    // underside of a deck. Between two captures the picture moves as clouds of that height do.
    const seenAt = () => {
        const unit = sky.cloudUnit ?? 1, own = u.cellK?.value ?? 1, deep = unit < 1 ? 620 * unit : u.cloudHeight.value;
        return (sky.cloudBaseAt?.(observer.x, observer.z) ?? u.cloudStart.value) + 60 * unit + (deep * .3 - 60 * unit) * own;
    };
    const begin = async () => {
        camera.getWorldPosition(observer);observerNode.value.copy(observer);staging.origin.copy(observer);
        staging.wind.copy(u.cloudDisplacement.value);staging.sun.copy(u.cloudLightDir.value);
        staging.time = u.time.value;staging.signature = signatureNames.map(name => u[name].value);
        staging.stretch.copy(u.stretch.value);
        // The low clouds drift with the wind in their stretched space, the high
        // sheet with the wind itself. Kept per capture, so a weather change
        // never alters the motion of an older picture.
        staging.flow.set(u.finalMul.value>.0001 ? 1 : 0,0);
        staging.altitude = u.finalMul.value > .001 ? seenAt()
            : u.cloudStart.value + u.cloudHeight.value + 1000;
        lightValue(staging.light);captureOrigin.value.copy(observer);capture.snapshot.capture();
        band = 0;stats.captureTime = staging.time;stats.band = band;
        return true;
    };
    const renderBand = async full => {
        const target = staging.target;
        const start = full ? 0 : Math.floor(band*height/bands);
        const end = full ? height : Math.floor((band+1)*height/bands);
        savedState = T.RendererUtils.saveRendererState(renderer,savedState);
        const xr = renderer.xr.enabled;
        try {
            renderer.xr.enabled = false;renderer.setMRT(null);renderer.setRenderObjectFunction(null);
            renderer.autoClear = false;target.scissor.set(0,start,width,end-start);target.scissorTest = !full;
            // r186 takes the rectangle from the target, but the enable flag
            // from the renderer's canvas target. Both must be set: target-only
            // scissoring silently rerenders the full panorama for every band.
            renderer.setScissorTest(!full);
            renderer.setRenderTarget(target);
            if (full && !ready) await renderer.compileAsync(quad,quad.camera);
            if(disposed)return false;
            renderer.render(quad,quad.camera);
            if(full)stats.fullDraws++;else stats.bandDraws++;
            if(full||band+1>=bands){
                Object.assign(taken.picture,{value:target.texture});Object.assign(taken.distance,{value:target.textures[1]});
                taken.altitude.value=staging.altitude;taken.y.value=staging.origin.y;
                renderer.setScissorTest(false);renderer.setRenderTarget(staging.depths);
                if(full&&!ready)await renderer.compileAsync(spreadQuad,spreadQuad.camera);
                if(disposed)return false;
                renderer.render(spreadQuad,spreadQuad.camera);
            }
        } catch(error) {stats.failures++;throw error;}
        finally {
            target.scissorTest = false;renderer.xr.enabled = xr;
            T.RendererUtils.restoreRendererState(renderer,savedState);
        }
        band = full ? bands : band+1;stats.band = band;
        return true;
    };
    const publish = time => {
        const recycled = previous;previous = current;current = staging;staging = recycled;
        publishView(newView,current);publishView(oldView,previous);
        publishedAt = ready ? time : time-blendSeconds;setBlend(ready ? 0 : 1);
        lastUpdateTime = time;
        ready = true;band = -1;stats.band = -1;stats.captures++;
        stats.publishedTime = current.time;
    };
    const release = () => {
        if(!disposed || released || initialization || updating || compiling)return;
        released=true;
        for(const record of records){record.target.dispose();record.depths.dispose();}
        spreading.dispose();capture.material.dispose();capture.snapshot.dispose();
    };
    const directionUV = ray => {
        const uv = panoramaUV(T,ray);
        return T.vec2(uv.x,uv.y.clamp(.5/height,1-.5/height));
    };
    const sampleView = (view, dir, origin) => {
        const delta = u.cloudDisplacement.sub(view.wind);
        const advection = T.mix(delta,T.vec3(delta.x,0,delta.z).div(view.stretch.max(.01)),view.flow.x);
        const distance = usual(dir,view.altitude,origin.y).toVar();
        const from = travel => origin.add(dir.mul(travel)).sub(view.origin).sub(advection).normalize().toVar();
        // Reconstruct the captured visible cloud, then solve its distance on
        // the current ray, twice. This also handles the curved deck and high cirrus;
        // a fixed plane alone slides different cloud depths out of alignment.
        let warped = from(distance);
        for (let turn=0;turn<2;turn++) {
            const away = usual(warped,view.altitude,view.origin.y).mul(view.depths.sample(directionUV(warped)).level(0).r);
            warped = from(view.origin.add(warped.mul(away)).add(advection).sub(origin).dot(dir).clamp(distance.mul(.4),distance.mul(2.5)));
        }
        const ray = T.mix(dir,warped,T.smoothstep(.005,.025,dir.y)).normalize();
        const rgba = view.texture.sample(directionUV(ray));
        const relight = lightNode.div(view.light.max(.001)).clamp(0,4);
        return T.vec4(rgba.rgb.mul(relight),rgba.a);
    };
    const api = {
        stats, records, originNode:observerNode, get ready(){return ready;},
        /** for tests: the pass that spreads the distances of a picture, as a function of uv, and what it reads */
        spread, taken,
        sample(dir, origin, transient = true) {
            // The outgoing image only while the crossfade runs. Between fades
            // (most of the time) blend is exactly 1 and mix(old, new, 1) is the
            // new image, so a uniform branch skips the old one's reads and its
            // reprojection. options.fadeSkip=false reads both always (A/B).
            let rgba;
            if (options.fadeSkip === false) rgba = T.mix(sampleView(oldView,dir,origin),sampleView(newView,dir,origin),blend);
            else {
                rgba = sampleView(newView,dir,origin).toVar();
                T.If(blend.lessThan(1), () => { rgba.assign(T.mix(sampleView(oldView,dir,origin),rgba,blend)); });
            }
            let radiance = rgba.rgb;
            if(transient){
                const distance = newView.altitude
                    .sub(origin.y).max(1).div(dir.y.max(.04)).min(u.fadeDist);
                const hit = origin.add(dir.mul(distance));
                // the same falloff as in cloud_volume.js: light of a channel, not of the whole sky
                const away = hit.xz.sub(u.lightningStrike.xz).length(), q = away.mul(away).add(3600);
                const line = T.float(1).div(q.sqrt()).sub(T.float(1).div(q.add(u.lightningStrike.y.mul(u.lightningStrike.y)).sqrt()));
                const reach = line.mul(46).add(away.mul(-.0008).exp().mul(.13));
                radiance = radiance.add(u.lightningFlashColor.mul(u.lightningStrike.w.clamp(0,1.15))
                    .mul(reach).mul(.5).mul(rgba.a));      // (half of it stays in the creases and inside the cloud)
            }
            return T.vec4(radiance.mul(u.solarSkyVisibility),rgba.a);
        },
        /** Asks for the panorama's shader ahead of ensureReady(), so that the driver may work on it beside others (renderer.overlapCompilations). */
        async compileAsync() {
            if(disposed || ready || compiling || initialization)return;
            compiling = true;
            const state = T.RendererUtils.saveRendererState(renderer), xr = renderer.xr.enabled;
            try {
                for(const record of records){renderer.initRenderTarget(record.target);renderer.initRenderTarget(record.depths);}
                renderer.xr.enabled = false;renderer.setMRT(null);renderer.setRenderObjectFunction(null);
                renderer.setRenderTarget(staging.target);
                await renderer.compileAsync(quad,quad.camera);
                renderer.setRenderTarget(staging.depths);await renderer.compileAsync(spreadQuad,spreadQuad.camera);
            } finally {
                renderer.xr.enabled = xr;T.RendererUtils.restoreRendererState(renderer,state);
                compiling = false;release();
            }
        },
        async ensureReady() {
            if(disposed)return false;
            if(ready)return true;
            if(!initialization)initialization=(async()=>{
                // Keep old/new texture identities distinct during the first
                // shader build. Pointing both at the first capture makes TSL
                // deduplicate them into one binding, breaking every later fade.
                // The zero-initialized old target has zero weight at startup.
                for(const record of records){renderer.initRenderTarget(record.target);renderer.initRenderTarget(record.depths);}
                if(!await begin() || !await renderBand(true))return false;
                await renderer.backend.device.queue.onSubmittedWorkDone();
                if(disposed)return false;
                publish(u.time.value);return true;
            })().finally(()=>{initialization=null;release();});
            return initialization;
        },
        async update() {
            if(disposed)return;
            if(updating)return updating;
            updating=(async()=>{
                if(!await api.ensureReady() || disposed)return;
                const time = u.time.value;
                camera.getWorldPosition(observer);observerNode.value.copy(observer);
                const age = time-current.time;
                const changed = signatureNames.some((name,i)=>Math.abs(u[name].value-current.signature[i])>.035);
                const moved = observer.distanceToSquared(current.origin)>32*32;
                const sunMoved = current.sun.dot(u.cloudLightDir.value)<.999;
                const responsive = changed||moved||sunMoved;
                const cadence = responsive ? Math.min(refreshSeconds,3) : refreshSeconds;
                const duration = responsive ? Math.min(blendSeconds,3) : blendSeconds;
                // Another weather chosen while the clock stands still (a photo mode) is taken
                // and faded in frame by frame. Otherwise a moment keeps its picture.
                if(time!==lastUpdateTime)catching=false;else if(changed)catching=true;
                const dt = lastUpdateTime===null ? 0 : catching ? .05 : Math.max(0,time-lastUpdateTime);
                // Continuous interpolation, not a held image followed by a
                // half-second catch-up pulse. Changing weather may accelerate
                // the fade, but never jumps its weight or replaces a live slot.
                const rewound = time<publishedAt;
                if(rewound){band=-1;publishedAt=time-blendSeconds;}
                setBlend(rewound ? 1 : Math.min(1,blend.value+dt/duration));
                lastUpdateTime = time;stats.activeBlendSeconds=duration;
                const lead = Math.min(bandSeconds,cadence*.5);
                if(band<0 && (1-blend.value)*duration<=lead && (age>=cadence-lead || age<0 || catching&&changed)) {
                    if(!await begin())return;
                }
                if(band>=0 && band<bands && await renderBand(false) && band>=bands) {
                    // Measure drawing, not time waiting for the previous fade.
                    // Otherwise a slow frame period permanently schedules all
                    // later captures too early after the frame rate recovers.
                    if(!catching)bandSeconds=Math.max(.01,Math.min(refreshSeconds,time-staging.time));
                }
                if(band>=bands && blend.value>=1)publish(time);
            })().finally(()=>{updating=null;release();});
            return updating;
        },
        dispose() {
            if(disposed)return;disposed=true;
            // A sky/quality switch may arrive during async warmup. Never draw
            // into released targets or publish that obsolete sky afterwards.
            release();
        },
    };
    return api;
}
