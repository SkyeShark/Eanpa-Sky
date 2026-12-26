import test from 'node:test';
import assert from 'node:assert/strict';
import { makeReflectionEnvironment } from '../src/reflection_environment.js';

function fixture() {
    const targets=[];
    const renderer={mrt:{name:'scene'},setMRT(value){this.mrt=value;}};
    let generator;
    class Generator {
        constructor(){generator=this;this.disposals=0;}
        fromEquirectangular(source,target){
            assert.equal(renderer.mrt,null);
            if(source.fail)throw new Error('failed bake');
            if(!target){target={texture:{pmremVersion:0},disposals:0,dispose(){this.disposals++;}};targets.push(target);}
            return target;
        }
        dispose(){this.disposals++;}
    }
    const T={PMREMGenerator:Generator,RendererUtils:{
        saveRendererState:r=>({mrt:r.mrt}),restoreRendererState:(r,s)=>{r.mrt=s.mrt;}}};
    return {owner:makeReflectionEnvironment(T,renderer),renderer,targets,get generator(){return generator;}};
}
test('filtered environment reuses matching targets and retires a resized target exactly once',()=>{
    const f=fixture(),mrt=f.renderer.mrt;
    const first=f.owner.update({image:{width:384}});
    assert.equal(f.owner.update({image:{width:256}}),first); // same native cube-size bucket
    assert.equal(first.pmremVersion,2);
    const larger=f.owner.update({image:{width:512}});
    assert.notEqual(larger,first);assert.equal(f.targets[0].disposals,1);
    assert.equal(f.renderer.mrt,mrt);
    f.owner.dispose();f.owner.dispose();
    assert.equal(f.targets[1].disposals,1);assert.equal(f.generator.disposals,1);
    assert.throws(()=>f.owner.update({image:{width:512}}),/disposed/);
});
test('a failed resize restores renderer state and preserves the last usable environment',()=>{
    const f=fixture(),mrt=f.renderer.mrt;
    const first=f.owner.update({image:{width:256}});
    assert.throws(()=>f.owner.update({image:{width:512},fail:true}),/failed bake/);
    assert.equal(f.targets[0].disposals,0);assert.equal(f.renderer.mrt,mrt);
    assert.equal(f.owner.update({image:{width:256}}),first);
    f.owner.dispose();
});
test('a sliced refresh runs the generator stages one per step into staging and publishes into the same target',()=>{
    const calls=[],targets=[];
    const renderer={mrt:{name:'scene'},autoClear:true,setMRT(value){this.mrt=value;},
        initRenderTarget(t){calls.push(['init',t.name]);},
        copyTextureToTexture(src,dst){calls.push(['copy',src.name,dst.name]);}};
    class Generator {
        constructor(){this._lodMeshes=[];}
        fromEquirectangular(source,target){
            if(!target){target={texture:{pmremVersion:0,name:'out'},dispose(){}};targets.push(target);}
            return target;
        }
        _setSizeFromTexture(source){calls.push(['size',source.image.width]);}
        _allocateTarget(){return {texture:{name:'staging'},scissorTest:false,dispose(){}};}
        _init(){this._lodMeshes=[0,1,2,3];}
        _textureToCubeUV(source,target){assert.equal(renderer.mrt,null);calls.push(['cubeUV',target.texture.name]);}
        _applyGGXFilter(target,lodIn,lodOut){assert.equal(renderer.autoClear,false);calls.push(['ggx',lodIn,lodOut]);}
        dispose(){}
    }
    const T={PMREMGenerator:Generator,RendererUtils:{
        saveRendererState:r=>({mrt:r.mrt,autoClear:r.autoClear}),restoreRendererState:(r,s)=>{r.mrt=s.mrt;r.autoClear=s.autoClear;}}};
    const owner=makeReflectionEnvironment(T,renderer),mrt=renderer.mrt;
    assert.equal(owner.begin({image:{width:384}}),false); // no target yet: update() makes it
    const texture=owner.update({image:{width:384}});
    assert.equal(owner.begin({image:{width:512}}),false); // another cube size: update() again
    assert.equal(owner.begin({image:{width:384}}),true);
    assert.equal(owner.busy,true);
    assert.equal(owner.begin({image:{width:384}}),false); // one refresh at a time
    const version=texture.pmremVersion;
    const published=[];
    for(let i=0;i<10&&owner.busy;i++)published.push(owner.step());
    assert.deepEqual(published,[null,null,null,null,texture]); // cube-UV, three GGX levels, the copy
    assert.equal(texture.pmremVersion,version+1);
    assert.equal(renderer.mrt,mrt);assert.equal(renderer.autoClear,true);
    assert.deepEqual(calls.filter(c=>c[0]!=='size'&&c[0]!=='init'),
        [['cubeUV','eanpa-owned-sky-pmrem-staging'],['ggx',0,1],['ggx',1,2],['ggx',2,3],
         ['copy','eanpa-owned-sky-pmrem-staging','eanpa-owned-sky-pmrem']]);
    assert.equal(targets.length,1);
    // with a fade the finished filter flows in by equal shares, and the copy ends it
    const shares=[];
    class QuadMesh{constructor(m){this.material=m;}render(){assert.equal(renderer.autoClear,false);shares.push(this.material.fragmentNode.value);}}
    Object.assign(T,{QuadMesh,NodeMaterial:class{dispose(){shares.push('gone');}},NormalBlending:1,uniform:value=>({value}),
        textureLoad:()=>({rgb:0}),ivec2:()=>0,screenCoordinate:{},vec4:(rgb,share)=>({get value(){return share.value;}})});
    renderer.setRenderTarget=t=>{assert.equal(t,targets[0]);};
    targets[0].viewport={set(){}};
    assert.equal(owner.begin({image:{width:384}},{fade:4}),true);
    let steps=0;while(owner.busy){steps++;owner.step();}
    assert.equal(steps,8);assert.deepEqual(shares,[1/4,1/3,1/2]);assert.equal(calls.at(-1)[0],'copy');
    assert.equal(owner.begin({image:{width:384}}),true);owner.step();owner.cancel();
    assert.equal(owner.busy,false);assert.equal(owner.step(),null);
    owner.dispose();
});
test('the crossfade is built when it is asked for, not with the first refresh, and leaves the filter as it is',()=>{
    let made=0;const shares=[],built=[],out={width:3,height:4,texture:{pmremVersion:0},viewport:{set(){}},dispose(){}};
    const renderer={autoClear:true,mrt:'scene',setMRT(v){this.mrt=v;},setRenderTarget(t){this.target=t;},initRenderTarget(){made++;},copyTextureToTexture(){}};
    class Generator{constructor(){this._lodMeshes=[0,1];}_setSizeFromTexture(){}fromEquirectangular(){return out;}_allocateTarget(){return{texture:{},dispose(){}};}_init(){}_textureToCubeUV(){}_applyGGXFilter(){}dispose(){}}
    const T={PMREMGenerator:Generator,RendererUtils:{saveRendererState:r=>({mrt:r.mrt,autoClear:r.autoClear,target:r.target}),restoreRendererState:(r,s)=>Object.assign(r,s)},
        QuadMesh:class{constructor(m){this.material=m;}render(){assert.equal(renderer.mrt,null);assert.equal(renderer.target,out);shares.push(this.material.fragmentNode.value);}},
        NodeMaterial:class{constructor(){built.push(this);}dispose(){}},NormalBlending:1,uniform:value=>({value}),textureLoad:()=>({rgb:0}),ivec2:()=>0,screenCoordinate:{},vec4:(rgb,share)=>({get value(){return share.value;}})};
    const owner=makeReflectionEnvironment(T,renderer);owner.prepare();assert.equal(built.length,0);          // nothing to prepare for yet
    const texture=owner.update({image:{width:384}}),version=texture.pmremVersion;owner.prepare();owner.prepare();
    assert.deepEqual(shares,[0]);assert.equal(texture.pmremVersion,version);assert.equal(owner.busy,false);assert.equal(renderer.mrt,'scene');assert.equal(renderer.autoClear,true);assert.equal(renderer.target,undefined);
    assert.equal(owner.begin({image:{width:384}},{fade:3}),true);while(owner.busy)owner.step();
    assert.equal(built.length,1);assert.equal(made,1);assert.deepEqual(shares,[0,1/3,1/2]);owner.dispose();
});
test('after a change of quality a refresh of another size is filtered in a target of that size',()=>{
    let size=0;const made=[],copies=[],gone=[];
    const target=name=>({width:size*3,height:size*4,texture:{name,pmremVersion:0},viewport:{set(){}},dispose(){gone.push(name+' '+size);}});
    const renderer={autoClear:true,setMRT(){},setRenderTarget(){},initRenderTarget(t){made.push(t.width);},
        copyTextureToTexture(from,to){copies.push([from,to]);}};
    class Generator {
        constructor(){this._lodMeshes=[0,1,2];}
        _setSizeFromTexture(s){size=2**Math.floor(Math.log2(s.image.width/4));}
        fromEquirectangular(s,into){this._setSizeFromTexture(s);return into??target('out');}
        _allocateTarget(){return target('staging');}
        _init(){} _textureToCubeUV(){} _applyGGXFilter(){} dispose(){}
    }
    const T={PMREMGenerator:Generator,RendererUtils:{saveRendererState:()=>({}),restoreRendererState(){}},
        QuadMesh:class{constructor(m){this.material=m;}render(){}},NodeMaterial:class{dispose(){gone.push('fade');}},NormalBlending:1,
        uniform:value=>({value}),textureLoad:()=>({rgb:0}),ivec2:()=>0,screenCoordinate:{},vec4:()=>({})};
    const owner=makeReflectionEnvironment(T,renderer),refresh=width=>{assert.equal(owner.begin({image:{width}},{fade:3}),true);while(owner.busy)owner.step();};
    owner.update({image:{width:1024}});refresh(1024);refresh(1024);
    owner.update({image:{width:512}});refresh(512);
    assert.deepEqual(made,[768,384]);                      // one for each size, not one for ever
    assert.equal(copies.length,3);assert.ok(gone.includes('fade'));
    owner.dispose();
});
