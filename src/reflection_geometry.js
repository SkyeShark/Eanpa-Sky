// Current geometry, with the previous position of each visible sample. This
// inexpensive unlit pass lets native PBR trace moving/skinned objects without
// intersecting their stale silhouettes in last frame's depth buffer.
// The alpha of its second picture names the object, 2 and more: 1 is what a renderer
// empties all pictures but the first with, and no object may be called like the sky.
// A material must cut the same holes here as in the main picture, or things cast soft
// shade where there is nothing, and clouds are missing where there is a hole. If it
// cannot be told whether it does, it counts as something that one can see through.
import { seldom } from './standing.js';
export function makeReflectionGeometry(T,renderer,scene,camera,receiverIds){
    const target=new T.RenderTarget(1,1,{count:2,type:T.HalfFloatType,samples:0,
        minFilter:T.NearestFilter,magFilter:T.NearestFilter});
    target.texture.name='output';
    target.textures[1].name='motion';
    target.name='reflection-current-geometry';
    target.depthTexture=new T.DepthTexture(1,1,T.FloatType);
    const identity=new WeakMap();let nextId=2;
    const objectId=object=>{if(!identity.has(object))identity.set(object,nextId++);return identity.get(object);};
    const convex=seldom(T.uniform(1).onObjectUpdate(({object})=>receiverIds(object)));
    const key=seldom(T.uniform(0).onObjectUpdate(({object})=>objectId(object)));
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
    const materials=new Map(),versions=new Map(),releases=new Map(),taken=new WeakMap(),hidden=[],swapped=[];
    const context=T.context({eanpaReflectionSurfacePass:false});
    const size=new T.Vector2();let disposed=false;
    const skipMaterial=new T.MeshBasicNodeMaterial({visible:false});
    let seenThrough=0;
    // (what is cut away follows from the alpha of picture, colour and corners together)
    const cuts=source=>source.alphaTest>0||source.alphaTestNode||source.alphaHash;
    // A material that builds its corners in a way of its own (a fat line) cannot be drawn by another one.
    const plain=T.NodeMaterial.prototype,own=['setupPosition','setupPositionView','setupModelViewProjection','setupVertex'].filter(k=>plain[k]);
    const isOfItsOwnShape=source=>source.isNodeMaterial===true&&own.some(k=>source[k]!==plain[k]);
    const captureMaterial=source=>{
        if(!source||!source.visible||!source.depthWrite||isOfItsOwnShape(source))return skipMaterial;
        let material=materials.get(source);
        if(material && versions.get(source)!==source.version){releases.get(source)();material=null;}
        // (a host may put another picture into a material without a word)
        if(material){for(const k of taken.get(source))if(material[k]!==source[k])material[k]=source[k];return material;}
        material=new T.MeshBasicNodeMaterial({side:source.side,fog:false,toneMapped:false});
        material.name='reflection-geometry:'+source.name;
        const names=['positionNode','vertexNode','displacementMap','displacementScale','displacementBias','wireframe','opacity',
            'alphaTest','alphaTestNode','alphaMap','alphaHash','maskNode','clippingPlanes','clipIntersection',
            ...(cuts(source)?['map','colorNode','opacityNode','vertexColors']:[])].filter(k=>source[k]!==undefined);
        for(const k of names)material[k]=source[k];
        taken.set(source,names);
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
    // Whether a thing hides all that lies behind it where it is drawn here. Glass does not (three draws it after the clouds, with what is behind it), and neither
    // does a thing with holes that are not cut here. (A decal has soft edges too, but it lies on a surface, for which it is pulled nearer, and that one hides what is behind.)
    const hides=material=>!(material.transparent&&!(material.polygonOffset&&material.polygonOffsetFactor<0))
        &&!(material.transmission>0)&&!material.transmissionNode&&!material.backdropNode
        &&Boolean(cuts(material)||material.maskNode||renderer.leavesOutPixels(material)===false);
    // (three records what is in a bundle group by itself, and does not ask for it again)
    const bundled=new Map(),groupOf=object=>{for(let o=object.parent;o;o=o.parent)if(o.isBundleGroup)return o;return null;};
    const isShown=object=>{let o=object;for(;o.parent;o=o.parent)if(!o.visible)return false;return o===scene;};
    const draw=(object,inScene,view,geometry,material,...rest)=>{
        if(!isSource(object))return;
        const own=object.isMesh?captureMaterial(material):material;
        if(own===skipMaterial)return;
        if(!object.isMesh||!hides(material)){seenThrough++;if(groupOf(object))bundled.set(object,material);}
        renderer.renderObject(object,inScene,view,geometry,own,...rest);
    };
    // (what it does with a thing that hides what is behind it follows from the thing and its material alone, so the draws of such things may be recorded)
    draw.standing=material=>hides(material);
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
        render:()=>{
            if(disposed)return undefined;
            seenThrough=0;for(const [object,material]of bundled)if(!isShown(object)||object.isMesh&&hides(material))bundled.delete(object);else seenThrough++;
            return capture(()=>renderer.render(scene,camera));
        },
        compileAsync:()=>capture(()=>renderer.compileAsync(scene,camera),true),
        dispose(){if(disposed)return;disposed=true;target.dispose();skipMaterial.dispose();for(const release of [...releases.values()])release();},
    };
}
