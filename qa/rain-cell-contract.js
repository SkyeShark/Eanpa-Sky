(async()=>{
    const wasPaused=_eanpaTest.paused;
    _eanpaTest.pauseAfterFrame=true;
    while(!_eanpaTest.paused)await new Promise(r=>setTimeout(r,10));
    const T=THREE,w=__eanpaWeatherByScene.get(_c.parent),r=_reflectionPipeline.pipeline.renderer;
    const saved=T.RendererUtils.saveRendererState(r),time=w.uniforms.time.value;
    const target=new T.RenderTarget(256,256,{type:T.FloatType,depthBuffer:false});
    const scanMaterial=new T.MeshBasicNodeMaterial();
    // far enough to hold a shower and the dry land beside it
    const reach=9600,scanPosition=T.vec3(T.uv().x.sub(.5).mul(reach),2,T.uv().y.sub(.5).mul(reach));
    scanMaterial.fragmentNode=T.vec4(w.rainCellAt(scanPosition),0,0,1);
    const quad=new T.QuadMesh(scanMaterial),scene=new T.Scene();
    const source=new T.MeshStandardNodeMaterial();w.wrapMaterial(source);
    const response=w.getSurfaceNodes(source),probe=new T.MeshBasicNodeMaterial();
    probe.fragmentNode=T.vec4(response.rippleSlope,w.rainCellAt(T.positionWorld),1);
    const geometry=new T.PlaneGeometry(16,16),plane=new T.Mesh(geometry,probe);
    plane.rotation.x=-Math.PI/2;scene.add(plane);
    const camera=new T.OrthographicCamera(-8,8,8,-8,.1,50);
    try{
        r.setMRT(null);r.setRenderTarget(target);await quad.renderAsync(r);
        const cells=await r.readRenderTargetPixelsAsync(target,0,0,256,256);
        const candidates={wet:null,dry:null},kindAt=(x,z)=>{const cell=cells[(z*256+x)*4];return cell>.98?'wet':cell<1e-6?'dry':null;};
        // the nearest places of either kind, away from the edge of a shower
        for(let z=1;z<255;z++)for(let x=1;x<255;x++){
            const kind=kindAt(x,z);if(!kind||[-1,0,1].some(a=>[-1,0,1].some(b=>kindAt(x+a,z+b)!==kind)))continue;
            const p=[((x+.5)/256-.5)*reach,2,((z+.5)/256-.5)*reach],distance=Math.hypot(p[0],p[2]);
            if(!candidates[kind]||distance<candidates[kind].distance)candidates[kind]={p,cell:cells[(z*256+x)*4],distance};
        }
        if(!candidates.wet||!candidates.dry)throw new Error('Sunshower needs both raining and dry cloud cells');
        const results=[];
        for(const [name,candidate]of Object.entries(candidates)){
            plane.position.fromArray(candidate.p);camera.position.copy(plane.position).add(new T.Vector3(0,8,0));
            camera.lookAt(plane.position);camera.updateMatrixWorld(true);
            // The ground learns from the history of its water whether it rains there: take that history along.
            await w.accumulation.prepare(r,camera,time,{force:true});
            r.setMRT(null);r.setRenderTarget(target);
            for(const advance of [0,.27]){
                w.uniforms.time.value=time+advance;await new Promise(requestAnimationFrame);
                await r.renderAsync(scene,camera);
                const pixels=await r.readRenderTargetPixelsAsync(target,0,0,256,256);
                let dry=0,wet=0,leaks=0,nonzero=0,maxSlope=0,finite=true;
                for(let i=0;i<pixels.length;i+=4){
                    const slope=Math.hypot(pixels[i],pixels[i+1]),cell=pixels[i+2];
                    finite&&=Number.isFinite(slope)&&Number.isFinite(cell);maxSlope=Math.max(maxSlope,slope);
                    if(cell<1e-6){dry++;if(slope>1e-7)leaks++;}
                    if(cell>.9){wet++;if(slope>1e-5)nonzero++;}
                }
                results.push({name,advance,dry,wet,leaks,nonzero,maxSlope,finite,
                    pass:finite&&leaks===0&&(name==='dry'?dry>1000:wet>60000&&nonzero>100)});
            }
        }
        // The drops around the viewer and the shower that is seen from afar are the same rain:
        // where drops fall, the shower's cloud has to stand. Over 16 km, at the clouds' base.
        const shower=new T.MeshBasicNodeMaterial(),at=T.vec3(T.uv().x.sub(.5).mul(16000),_sky.uniforms.cloudStart,T.uv().y.sub(.5).mul(16000));
        shower.fragmentNode=T.Fn(()=>T.vec4(w.rainCellAt(at),_sky.cloudVolume.rainUnder(at.xz,T.float(1)),0,1))();
        quad.material=shower;r.setRenderTarget(target);await quad.renderAsync(r);
        const both=await r.readRenderTargetPixelsAsync(target,0,0,256,256);shower.dispose();
        let drops=0,showers=0,together=0;for(let i=0;i<both.length;i+=4){const d=both[i]>.5,s=both[i+1]>.3;drops+=d;showers+=s;together+=d&&s;}
        const under=together/Math.max(1,drops),anywhere=showers/65536;
        results.push({name:'drops fall below the shower that is seen',dropsUnderAShower:under,showersOverTheLand:anywhere,dropsOverTheLand:drops/65536,pass:drops>0&&under>.6});
        return{pass:results.every(x=>x.pass),weather:w.state.name,time,wetness:w.uniforms.wetness.value,
            water:w.uniforms.surfaceWater.value,candidates,results};
    }finally{
        w.uniforms.time.value=time;T.RendererUtils.restoreRendererState(r,saved);
        target.dispose();scanMaterial.dispose();source.dispose();probe.dispose();geometry.dispose();
        _eanpaTest.paused=wasPaused;
    }
})()
