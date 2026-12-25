import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import * as T from '../vendor/three/three.core.js';
import {decodeRingHeights} from '../src/ring_relief.js';
import {makeRingTerrainGeometry,makeRingRimGeometry} from '../engine/ring_terrain_geometry.js';

const payload=gunzipSync(await readFile(new URL('../assets/ringworld/ring_heights.bin.gz',import.meta.url)));
const heights=decodeRingHeights(payload.buffer.slice(payload.byteOffset,payload.byteOffset+payload.byteLength));
const picture=(data,w,h)=>new T.DataTexture(data,w,h,T.RedFormat,T.HalfFloatType);

test('displaced ring closes its seam and renders water only on independent level triangles',()=>{
    const texture=picture(heights.data,heights.width,heights.height);
    const geometry=makeRingTerrainGeometry(T,null,texture,{around:256,across:64});
    const p=geometry.getAttribute('position'),info=geometry.userData.ringRelief,first=info.rows[0],last=info.rows.at(-1);
    // (the pictures repeat three times: both ends of the band meet in the same place of the land)
    for(let j=0;j<=first.segments;j++)for(let a=0;a<3;a++)assert.ok(Math.abs(p.array[j*3+a]-p.array[(last.offset+j)*3+a])<.01);
    const sea=i=>i>=info.seaOffset;let seaVertices=0,submerged=0;
    for(let i=0;i<p.count;i++){
        const radius=Math.hypot(p.getY(i),p.getZ(i));
        if(sea(i)){assert.ok(Math.abs(radius-5000)<.001,'every water vertex remains at sea level');seaVertices++;}
        else{assert.ok(radius<=5002.001&&radius>=4915);if(radius>5001.9)submerged++;}
    }
    assert.equal(seaVertices,514);assert.ok(submerged>1000,'land closes under the independent sea');
    for(let i=0;i<geometry.index.count;i+=3){
        const [a,b,c]=[0,1,2].map(k=>geometry.index.array[i+k]);
        assert.ok(sea(a)===sea(b)&&sea(b)===sea(c),'no water shading can interpolate onto a mountain triangle');
        if(i<256*6)assert.ok(sea(a),'the sea is drawn before the land');
        else assert.ok([a,b,c].some(k=>Math.hypot(p.getY(k),p.getZ(k))<5000.25),'land that lies wholly under water is left out');
    }
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),inward=new T.Vector3();
    for(let i=0;i<geometry.index.count;i+=81){
        a.fromBufferAttribute(p,geometry.index.array[i]);b.fromBufferAttribute(p,geometry.index.array[i+1]);c.fromBufferAttribute(p,geometry.index.array[i+2]);
        inward.set(0,-a.y,-a.z);assert.ok(b.sub(a).cross(c.sub(a)).dot(inward)>0);
    }
    assert.ok(geometry.index.count<256*64*6,'distant rows retain less geometry');
    geometry.dispose();texture.dispose();
});

test('an authored geometry hands on its own zero of the angle',()=>{
    const source=new T.BufferGeometry(),turn=.3;
    source.setAttribute('position',new T.Float32BufferAttribute([0,-5000*Math.cos(turn),-5000*Math.sin(turn),0,5000*Math.cos(turn),5000*Math.sin(turn)],3));
    source.setAttribute('uv',new T.Float32BufferAttribute([0,0,.5,1],2));
    const texture=picture(new Uint16Array(16),4,4),geometry=makeRingTerrainGeometry(T,source,texture,{around:16,across:8});
    assert.ok(Math.abs(geometry.userData.ringRelief.phase-turn)<1e-6);
    geometry.dispose();source.dispose();texture.dispose();
});

test('standalone relief transition leaves the playable patch clear and preserves distant mountains',()=>{
    const texture=picture(new Uint16Array(16).fill(T.DataUtils.toHalfFloat(1)),4,4);
    const geometry=makeRingTerrainGeometry(T,null,texture,{around:256,across:8,localReliefBlend:[700,2000]});
    const p=geometry.getAttribute('position');let near=0,far=0,transition=0;
    for(const row of geometry.userData.ringRelief.rows){
        const y=p.getY(row.offset),z=p.getZ(row.offset),r=Math.hypot(y,z);
        const distance=Math.abs(Math.atan2(z,-y))*5000;
        if(distance<=700.1){assert.ok(Math.abs(r-5002)<.001);near++;}
        else if(distance>2000){assert.ok(Math.abs(r-4917)<.001);far++;}
        else{assert.ok(r>=4917&&r<=5002.001);transition++;}
    }
    assert.ok(near>0&&far>0&&transition>20);
    geometry.dispose();texture.dispose();
});

test('the rims stand outside the land on both sides, close around the ring and turn their faces outward',()=>{
    const geometry=makeRingRimGeometry(T,{around:128,buttresses:64}),p=geometry.getAttribute('position'),n=geometry.getAttribute('normal'),part=geometry.getAttribute('ringPart');
    const sides=[0,0];let highest=0;
    for(let i=0;i<p.count;i++){
        const r=Math.hypot(p.getY(i),p.getZ(i)),x=Math.abs(p.getX(i));
        assert.ok(x>=483-20&&x<=483+40&&r>4940&&r<5070);sides[p.getX(i)>0?1:0]++;highest=Math.max(highest,5000-r);
        assert.ok(Math.abs(Math.hypot(n.getX(i),n.getY(i),n.getZ(i))-1)<.02);
        for(const v of [part.getX(i),part.getY(i)])assert.ok(v>=0&&v<=1);
    }
    assert.equal(sides[0],sides[1]);assert.ok(highest>25,'high enough to hold the air');
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),m=new T.Vector3(),angles=new Set();
    for(let i=0;i<geometry.index.count;i+=3){
        const [i0,i1,i2]=[0,1,2].map(k=>geometry.index.array[i+k]);
        a.fromBufferAttribute(p,i0);b.fromBufferAttribute(p,i1);c.fromBufferAttribute(p,i2);m.fromBufferAttribute(n,i0);
        assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).dot(m)>0,'the front of every face looks along its normal');
        angles.add(Math.floor((Math.atan2(a.z,a.y)/Math.PI/2+1)%1*64));
    }
    assert.equal(angles.size,64,'no gap around the ring');
    geometry.dispose();
    const near=makeRingRimGeometry(T,{around:128,buttresses:64,reach:1}),q=near.getAttribute('position');
    for(let i=0;i<q.count;i++)assert.ok(Math.abs(Math.atan2(q.getZ(i),-q.getY(i)))<1.03,'only as far up the arc as asked for');
    assert.ok(q.count>p.count*.2&&q.count<p.count*.6);near.dispose();
});
