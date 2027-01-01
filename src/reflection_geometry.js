// Current geometry, with the previous position of each visible sample. This
// inexpensive unlit pass lets native PBR trace moving/skinned objects without
// intersecting their stale silhouettes in last frame's depth buffer.
// The alpha of its second picture names the object, 2 and more: 1 is what a renderer
// empties all pictures but the first with, and no object may be called like the sky.
// A material must cut the same holes here as in the main picture, or things cast soft
// shade where there is nothing, and clouds are missing where there is a hole.
export function makeReflectionGeometry(T,renderer,scene,camera,receiverIds){
    const target=new T.RenderTarget(1,1,{count:2,type:T.HalfFloatType,samples:0,
        minFilter:T.NearestFilter,magFilter:T.NearestFilter});
    target.texture.name='output';
    target.textures[1].name='motion';
    target.name='reflection-current-geometry';
    target.depthTexture=new T.DepthTexture(1,1,T.FloatType);
    const identity=new WeakMap();let nextId=2;
    const objectId=object=>{if(!identity.has(object))identity.set(object,nextId++);return identity.get(object);};
    const convex=T.uniform(1).onObjectUpdate(({object})=>receiverIds(object));
    const key=T.uniform(0).onObjectUpdate(({object})=>objectId(object));
    const previousPosition=T.velocity.previousCameraViewMatrix.mul(T.velocity.previousModelWorldMatrix)
        .mul(T.vec4(T.positionPrevious,1));
    const previousZ=T.varying(previousPosition.z,'reflectionPreviousViewZ');
    const face=T.cross(T.dFdx(T.positionView),T.dFdy(T.positionView)).normalize();
    const faceNormal=T.select(T.dot(face,T.positionView).greaterThan(0),face.negate(),face);
    const mrt=T.mrt({output:T.vec4(T.packNormalToRGB(faceNormal),convex),
        motion:T.vec4(T.velocity.mul(T.vec2(.5,-.5)),previousZ,key)});
    // IDs are exact through 2048 in half float; use float for arbitrary host
    // object counts and previous depth at the kilometre scale.
    target.textures[1].type=T.FloatType;
    const materials=new Map(),versions=new Map(),releases=new Map(),hidden=[],swapped=[];
    const context=T.context({eanpaReflectionSurfacePass:false});
    const size=new T.Vector2();let disposed=false;
    const skipMaterial=new T.MeshBasicNodeMaterial({visible:false});
    let seenThrough=0;
    const captureMaterial=source=>{
        if(!source||!source.visible||!source.depthWrite)return skipMaterial;
        let material=materials.get(source);
        if(material && versions.get(source)!==source.version){releases.get(source)();material=null;}
        if(material){
            for(const k of ['displacementScale','displacementBias','alphaTest','opacity'])if(source[k]!==undefined)material[k]=source[k];
            return material;
        }
        material=new T.MeshBasicNodeMaterial({side:source.side,fog:false,toneMapped:false});
        material.name='reflection-geometry:'+source.name;
        for(const k of ['positionNode','vertexNode','displacementMap','displacementScale','displacementBias',
            'alphaTest','alphaTestNode','alphaMap','alphaHash','maskNode','clippingPlanes','clipIntersection'])if(source[k]!==undefined)material[k]=source[k];
        // (what is cut away follows from the alpha of picture, colour and corners together)
        if(source.alphaTest>0||source.alphaTestNode||source.alphaHash)for(const k of ['map','colorNode','opacityNode','vertexColors'])if(source[k]!==undefined)material[k]=source[k];
        material.mrtNode=mrt;
        const release=()=>{material.dispose();materials.delete(source);versions.delete(source);releases.delete(source);source.removeEventListener('dispose',release);};
        source.addEventListener('dispose',release);releases.set(source,release);
        materials.set(source,material);versions.set(source,source.version);return material;
    };
    const resize=()=>{renderer.getDrawingBufferSize(size);if(size.x!==target.width||size.y!==target.height){
        target.setSize(size.x,size.y);renderer.initRenderTarget(target);}};
    // A picture asks for every thing as it is drawn, and for what stands still once, as its draws are recorded. Only a compiler, which visits
    // everything at once, is handed the scene with other materials on it.
    const isSource=object=>{for(let o=object;o;o=o.parent)if(o.userData?.noSSRSource||o.userData?.farPicture)return false;return true;};
    const draw=(object,inScene,view,geometry,material,...rest)=>{
        if(!isSource(object))return;
        const own=object.isMesh?captureMaterial(material):material;
        if(own===skipMaterial)return;
        // (A decal has soft edges too, but it lies on a surface, for which it is pulled nearer, and that one hides what is behind. None of these is replayed without being asked for.)
        if((material.transparent&&!(material.polygonOffset&&material.polygonOffsetFactor<0))||!object.isMesh)seenThrough++;
        renderer.renderObject(object,inScene,view,geometry,own,...rest);
    };
    const capture=async(callback,compiles=false)=>{
        const state=T.RendererUtils.saveRendererState(renderer),oldContext=renderer.contextNode;
        const background=scene.background,override=scene.overrideMaterial,shadows=renderer.shadowMap.enabled;
        try{
            resize();scene.background=null;scene.overrideMaterial=null;renderer.shadowMap.enabled=false;
            if(compiles)scene.traverseVisible(object=>{
                // (a far picture of a plant turns to the viewer: its card is no surface to find)
                if(object.userData?.noSSRSource||object.userData?.farPicture){hidden.push(object);object.visible=false;return;}
                if(!object.isMesh)return;
                const source=object.material;
                swapped.push([object,source]);object.material=Array.isArray(source)?source.map(captureMaterial):captureMaterial(source);
            });
            renderer.contextNode=context;renderer.setMRT(mrt);renderer.setRenderTarget(target);if(!compiles)renderer.setRenderObjectFunction(draw);
            renderer.setClearColor(0,0);return await callback();
        }finally{
            for(const [object,material]of swapped)object.material=material;swapped.length=0;
            for(const object of hidden)object.visible=true;hidden.length=0;
            scene.background=background;scene.overrideMaterial=override;renderer.shadowMap.enabled=shadows;renderer.contextNode=oldContext;
            T.RendererUtils.restoreRendererState(renderer,state);
        }
    };
    return {target,objectId,
        /** Whether all that the last picture holds hides what lies behind it. (Glass does not.) */
        get hidesAll(){return seenThrough===0;},
        render:()=>{if(disposed)return undefined;seenThrough=0;return capture(()=>renderer.render(scene,camera));},
        compileAsync:()=>capture(()=>renderer.compileAsync(scene,camera),true),
        dispose(){if(disposed)return;disposed=true;target.dispose();skipMaterial.dispose();for(const release of [...releases.values()])release();},
    };
}
