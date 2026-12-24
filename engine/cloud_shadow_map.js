// The light that clouds let through to the land, for every receiving material:
// a field of columns along the light, near the viewer in fine steps and, with
// `farExtent`, over the country beyond in coarse ones, so hills on the horizon
// lie under the shadows of the clouds above them.
// Two completed captures of each field share one atlas and sampler, so temporal
// blending does not repeatedly filter or resample the previous field. The host
// serializes prepare() with rendering.
// softness(): half the width of a shadow's rim in metres. The sun is a disc, so a
// rim is the softer the farther away its cloud is. Two small passes blur the
// columns before they are published; receivers pay nothing for it.
export function makeCloudShadowMap(T, {transmittance, lightDirection, time, displacement, softness=null,
    resolution=384, extent=6144, verticalSpan=1024, refreshSeconds=.1, farExtent=0, farRefreshSeconds=2}={}) {
    const size=Math.max(64,Math.round(resolution)),fields=farExtent>extent?2:1,tiles=fields*2;
    const target=new T.RenderTarget(size*tiles,size,{type:T.HalfFloatType,depthBuffer:false,
        minFilter:T.LinearFilter,magFilter:T.LinearFilter,generateMipmaps:false});
    target.texture.name='cloud-column-transmittance';
    const shared=value=>T.uniform(value).setGroup(T.renderGroup);
    const placed=()=>({origin:shared(new T.Vector3()),right:shared(new T.Vector3(1,0,0)),up:shared(new T.Vector3(0,0,-1)),
        span:shared(new T.Vector2(1,1)),drift:shared(new T.Vector3()),tile:shared(0)});
    const names=['origin','right','up','span','drift'];
    const copy=(to,from)=>{for(const name of names)to[name].value.copy(from[name].value);to.tile.value=from.tile.value;};
    const makeField=(index,reach,refresh)=>{
        const now=placed(),before=placed();now.tile.value=index*2;before.tile.value=index*2+1;
        now.span.value.set(reach,reach);before.span.value.set(reach,reach);
        return {index,reach,refresh,now,before,light:shared(new T.Vector3(0,1,0)),capturedAt:shared(0),history:shared(0),ready:shared(0),
            current:0,lastTime:-Infinity};
    };
    const near=makeField(0,extent,refreshSeconds),far=fields>1?makeField(1,farExtent,farRefreshSeconds):null;
    // What is being captured. Receivers read the published numbers above, so a
    // capture that fails leaves them as they were.
    const next=placed(),pixel=shared(9);
    const material=new T.MeshBasicNodeMaterial();material.name='Cloud shadow column integration';
    const p=next.origin.add(next.right.mul(T.uv().x.sub(.5).mul(next.span.x)))
        .add(next.up.mul(T.uv().y.sub(.5).mul(next.span.y)));
    // written first: the low clouds and the ice ask for the place in branches of their own
    material.fragmentNode=T.Fn(()=>T.vec4(transmittance(p.toVar(),pixel),0,0,1))();
    const quad=new T.QuadMesh(material),captureContext=T.context({});
    // The blur: a bell of looks across, then the same along. They never stand farther
    // apart than their filter reaches (1.6 texels), or the wide rim of a giant star
    // would show the steps between them: 17 looks for the sun, some 60 under a star of 32 degrees.
    const half=T.uniform(8,'int').setGroup(T.renderGroup);
    const sharp=softness?[0,1].map(()=>new T.RenderTarget(size,size,{type:T.HalfFloatType,depthBuffer:false,
        minFilter:T.LinearFilter,magFilter:T.LinearFilter,generateMipmaps:false})):null;
    const blurs=sharp?.map((source,k)=>{
        const spread=shared(new T.Vector2()),blurring=new T.MeshBasicNodeMaterial();blurring.name='Cloud shadow rim '+(k?'along':'across');
        source.texture.name='cloud-column-raw-'+k;
        const image=T.texture(source.texture,T.screenUV);
        blurring.fragmentNode=T.Fn(()=>{
            const at=T.uv().toVar(),sum=T.float(0).toVar(),all=T.float(0).toVar();
            T.Loop({start:0,end:half.mul(2).add(1),type:'int',condition:'<'},({i})=>{
                const q=T.float(i).div(T.float(half)).sub(1).toVar(),w=T.exp(q.mul(q).mul(-2.42)).toVar();
                sum.addAssign(image.sample(at.add(spread.mul(q))).level(0).r.mul(w));all.addAssign(w);
            });
            return T.vec4(sum.div(all),0,0,1);
        })();
        return {spread,material:blurring,quad:new T.QuadMesh(blurring)};
    });
    const map=T.texture(target.texture,T.screenUV);
    const stats={resolution:size,extent,farExtent:far?farExtent:0,refreshSeconds,captures:0,farCaptures:0,projection:'orthographic-light-columns',
        publication:'two-capture-atlas',receiverTextureReads:'one when settled, two during blending'};
    const cameraWorld=new T.Vector3(),nextOrigin=new T.Vector3(),nextRight=new T.Vector3(),nextUp=new T.Vector3();
    let disposed=false;
    /** x the light, y how much this field knows about the place: 1 inside, 0 beyond its edge */
    const lookAt=(world,at,endless)=>{
        const drift=displacement?displacement.sub(at.drift):T.vec3(0);
        const relative=world.sub(at.origin).sub(drift);
        const uv=T.vec2(T.dot(relative,at.right),T.dot(relative,at.up)).div(at.span).add(.5).toVar();
        const edge=T.max(T.abs(uv.x.sub(.5)),T.abs(uv.y.sub(.5)));
        const weight=endless?T.float(1):T.smoothstep(.40,.49,edge).oneMinus();
        // Beyond the far field the same country is laid on once more, mirrored: a
        // closed deck stays closed, and nobody can count clouds at that distance.
        const inside=endless?T.abs(T.fract(uv.mul(.5)).mul(2).sub(1)).oneMinus():uv;
        // Linear filtering must stay within this tile's texel centres.
        const safeUV=inside.clamp(.5/size,1-.5/size);
        const atlasUV=T.vec2(safeUV.x.add(at.tile).div(tiles),safeUV.y);
        return T.vec2(map.sample(atlasUV).level(0).r,weight);
    };
    const settled=(field,world,endless)=>{
        const value=lookAt(world,field.now,endless).toVar();
        const blend=time.sub(field.capturedAt).div(field.refresh).clamp();
        T.If(field.history.greaterThan(0).and(blend.lessThan(1)),()=>{
            const previous=lookAt(world,field.before,endless).toVar();
            value.x.assign(T.mix(T.mix(value.x,previous.x,previous.y),value.x,blend));
        });
        return value;
    };
    const capture=async(renderer,field,force)=>{
        const light=lightDirection.value,t=time.value,{now,reach}=field;
        nextRight.set(light.z,0,-light.x);
        if(nextRight.lengthSq()<.000001)nextRight.set(1,0,0);else nextRight.normalize();
        nextUp.crossVectors(light,nextRight).normalize();
        // Project the ground footprint and host height instead of wasting
        // most of a square light-plane map's rows above/below the host.
        const spanY=Math.max(verticalSpan,reach*Math.abs(light.y)+verticalSpan*Math.abs(nextUp.y));
        const texelX=reach/size,texelY=spanY/size;
        const x=Math.floor(cameraWorld.dot(nextRight)/texelX)*texelX;
        const y=Math.floor(cameraWorld.dot(nextUp)/texelY)*texelY;
        const along=cameraWorld.dot(light)-(cameraWorld.y+64+spanY*.5*Math.abs(nextUp.y))/Math.max(light.y,.001);
        nextOrigin.copy(nextRight).multiplyScalar(x).addScaledVector(nextUp,y).addScaledVector(light,along);
        const relative=cameraWorld.clone().sub(now.origin.value);
        const moved=Math.abs(relative.dot(now.right.value))>now.span.value.x*.125||Math.abs(relative.dot(now.up.value))>now.span.value.y*.125;
        const lightAlignment=field.light.value.dot(light),turned=lightAlignment<1-1e-10;
        const lightJump=lightAlignment<.995;
        // Retain the older tile until its blend finishes. Normal movement
        // has a generous guard band and can wait for this cadence.
        if(!force&&field.ready.value&&!lightJump&&t>=field.lastTime&&t-field.lastTime<field.refresh)return false;
        const saved={target:renderer.getRenderTarget(),mrt:renderer.getMRT(),context:renderer.contextNode,autoClear:renderer.autoClear};
        const tile=field.index*2+(1-field.current);
        try{
            // Fixed-sun walking retains a world-stable lattice. On a day
            // cycle, each completed capture matches its current ray direction.
            copy(next,now);
            if(!field.ready.value||moved||turned){next.origin.value.copy(nextOrigin);next.right.value.copy(nextRight);next.up.value.copy(nextUp);next.span.value.set(reach,spanY);}
            if(displacement)next.drift.value.copy(displacement.value);
            // Lumps finer than a texel fade to their mean.
            pixel.value=Math.max(9,reach/size*.5);
            target.viewport.set(tile*size,0,size,size);target.scissor.copy(target.viewport);target.scissorTest=true;
            // The opaque quad overwrites its tile; retain the others.
            renderer.setMRT(null);renderer.contextNode=captureContext;renderer.autoClear=false;
            if(blurs){
                const wide=1.1*Math.max(0,softness()); // 2.2 sigma of a disc of that radius
                half.value=Math.min(40,Math.max(8,Math.ceil(wide/(1.6*Math.min(next.span.value.x,next.span.value.y)/size))));
                blurs[0].spread.value.set(wide/next.span.value.x,0);blurs[1].spread.value.set(0,wide/next.span.value.y);
                renderer.setRenderTarget(sharp[0]);await quad.renderAsync(renderer);
                renderer.setRenderTarget(sharp[1]);await blurs[0].quad.renderAsync(renderer);
            }
            renderer.setRenderTarget(target);await (blurs?blurs[1].quad:quad).renderAsync(renderer);
            copy(field.before,now);copy(now,next);now.tile.value=tile;field.light.value.copy(light);
            field.history.value=!force&&field.ready.value&&!lightJump&&t>=field.lastTime?1:0;
            field.current=1-field.current;field.capturedAt.value=t;
            field.ready.value=1;field.lastTime=t;if(field===near)stats.captures++;else stats.farCaptures++;return true;
        }finally{
            renderer.autoClear=saved.autoClear;renderer.contextNode=saved.context;
            renderer.setRenderTarget(saved.target);renderer.setMRT(saved.mrt);
        }
    };
    const {origin,right,up,span}=near.now;
    return {target,stats,projection:{origin,right,up,span,light:near.light},
        materials:{columns:material,...(blurs?{across:blurs[0].material,along:blurs[1].material}:{})},     // for a look at their shaders
        sample(world){return T.Fn(()=>{
            const value=settled(near,world,false).toVar();
            if(!far)return T.mix(1,T.mix(1,value.x,value.y),near.ready);
            const light=value.x.toVar();
            T.If(value.y.lessThan(1),()=>{ light.assign(T.mix(T.mix(1,settled(far,world,true).x,far.ready),value.x,value.y)); });
            return T.mix(1,light,near.ready);
        })();},
        async prepare(renderer,camera,force=false){
            if(disposed||!camera)return false;
            if(typeof force==='object')force=force?.force===true;
            camera.getWorldPosition(cameraWorld);
            const done=await capture(renderer,near,force);
            // The far field takes a frame in which the near one rests.
            const late=far&&time.value-far.lastTime>far.refresh*1.5;
            const beyond=far&&(force||!done||late||!far.ready.value)?await capture(renderer,far,force):false;
            return done||beyond;
        },
        dispose(){if(disposed)return;disposed=true;target.dispose();material.dispose();sharp?.forEach(t=>t.dispose());blurs?.forEach(b=>b.material.dispose());},
    };
}
