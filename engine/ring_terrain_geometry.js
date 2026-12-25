// The triangles of the ringworld's band and of the rims on both sides of it.

/**
 * Land and sea share one draw, but never share displaced triangles. The sea is an undisplaced
 * inner cylinder; submerged land closes every shoreline beneath it. (Which of the two a pixel
 * shows is decided by the picture of the land, so a coast is as fine as that.)
 *
 * source: a geometry whose angular origin the land keeps, or null. heightTexture: half floats,
 * its rows from one rim to the other. localReliefBlend: metres from the viewer along the ring
 * between which the relief rises out of the plain that the host's own land covers.
 */
export function makeRingTerrainGeometry(T, source, heightTexture, {
    radius=5000,halfWidth=483,heightMeters=85,around=3072,across=512,repeat=3,localReliefBlend=[0,0],seaFloorDepth=2,
}={}) {
    around=Math.max(16,Math.round(around/2)*2);
    across=Math.max(8,Math.round(across/8)*8);
    const {data,width:W,height:H}=heightTexture.image;
    const at=(a,b)=>T.DataUtils.fromHalfFloat(data[Math.max(0,Math.min(H-1,b))*W+(a%W+W)%W]);
    const sample=(u,v)=>{
        const x=((u%1)+1)%1*W-.5,y=v*H-.5;
        const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
        return (at(ix,iy)*(1-fx)+at(ix+1,iy)*fx)*(1-fy)+(at(ix,iy+1)*(1-fx)+at(ix+1,iy+1)*fx)*fy;
    };
    let phase=0;
    if(source){
        const sourceP=source.getAttribute('position'),sourceUV=source.getAttribute('uv');
        let phaseX=0,phaseY=0;
        for(let i=0;i<sourceP.count;i++){
            const delta=Math.atan2(sourceP.getZ(i),sourceP.getY(i))-(.5-sourceUV.getX(i))*Math.PI*2;
            phaseX+=Math.cos(delta);phaseY+=Math.sin(delta);
        }
        phase=Math.atan2(phaseY,phaseX);
    }
    // Rows lie closest where the relief begins, near the viewer, and farther apart up the arc,
    // where they also need fewer samples across; stitched transitions share every edge.
    const [flat,full]=localReliefBlend,plain=full>flat?flat:0,half=Math.PI*radius,rows=[];let surfaceCount=0;
    for(let i=0;i<=around;i++){
        const t=i/around*2-1,distance=t===0?0:plain+(half-plain)*Math.pow(Math.abs(t),1.8),s=Math.sign(t)*distance/half;
        const segments=t===0?8:Math.max(8,across/(distance<300?1:distance<1000?2:distance<3500?4:8));
        rows.push({u:s*.5+phase/(Math.PI*2),angle:Math.PI-s*Math.PI,distance,segments,offset:surfaceCount});
        surfaceCount+=segments+1;
    }
    const seaOffset=surfaceCount,count=seaOffset+(around+1)*2;
    const positions=new Float32Array(count*3),uv=new Float32Array(count*2),elevation=new Float32Array(surfaceCount);
    let minHeight=Infinity,maxHeight=-Infinity;
    for(let i=0;i<=around;i++){
        const {u,angle,distance,segments,offset}=rows[i],cy=Math.cos(angle),cz=Math.sin(angle);
        let reliefWeight=full>flat?Math.max(0,Math.min(1,(distance-flat)/(full-flat))):1;
        reliefWeight=reliefWeight*reliefWeight*(3-2*reliefWeight);
        for(let j=0;j<=segments;j++){
            const v=j/segments,index=offset+j;
            const h=(reliefWeight&&sample(u*repeat,v)*heightMeters*reliefWeight)-seaFloorDepth;
            if(h<minHeight)minHeight=h;if(h>maxHeight)maxHeight=h;
            positions[index*3]=(v-.5)*halfWidth*2;positions[index*3+1]=(radius-h)*cy;positions[index*3+2]=(radius-h)*cz;
            elevation[index]=h;uv[index*2]=u;uv[index*2+1]=v;
        }
        // Two vertices per angular row suffice for water: its cross-band
        // section is exactly level. The cylindrical chord error is <2 cm.
        for(let side=0;side<2;side++){
            const sea=seaOffset+i*2+side;
            positions[sea*3]=(side-.5)*halfWidth*2;positions[sea*3+1]=radius*cy;positions[sea*3+2]=radius*cz;
            uv[sea*2]=u;uv[sea*2+1]=side;
        }
    }
    const most=rows.slice(1).reduce((n,row,i)=>n+row.segments+rows[i].segments,0)+around*2;
    const indices=new Uint32Array(most*3);let k=0;
    const triangle=(a,b,c)=>{indices[k++]=a;indices[k++]=b;indices[k++]=c;};
    // The sea comes first: what lies behind it is then never shaded.
    for(let i=0;i<around;i++){const sea=seaOffset+i*2;triangle(sea,sea+2,sea+1);triangle(sea+1,sea+2,sea+3);}
    // Land that lies wholly under water can be left out. The rest is drawn from the top of the arc down
    // to the viewer on both sides: near ranges cover far ones also in a host that keeps no depth for the sky.
    const land=(a,b,c)=>{if(elevation[a]>-.25||elevation[b]>-.25||elevation[c]>-.25)triangle(a,b,c);};
    for(let n=0;n<around;n++){
        const i=n*2<around?n:around*3/2-1-n,a=rows[i],b=rows[i+1];let j=0,l=0;
        while(j<a.segments||l<b.segments){
            const nextA=(j+1)/a.segments,nextB=(l+1)/b.segments;
            if(nextA<=nextB&&j<a.segments){land(a.offset+j,b.offset+l,a.offset+j+1);j++;}
            else{land(a.offset+j,b.offset+l,b.offset+l+1);l++;}
        }
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(positions,3));
    geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
    geometry.setIndex(new T.BufferAttribute(indices.slice(0,k),1));
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
    geometry.userData.ringRelief={around,across,vertices:count,triangles:k/3,heightMeters,minHeight,maxHeight,phase,localReliefBlend,seaFloorDepth,seaOffset,
        rows:rows.map(row=>({offset:row.offset,segments:row.segments})),surfaceVertices:surfaceCount};
    return geometry;
}

/**
 * The rims: on each side a wall that leans outward, a walk on its top that catches the sun, and
 * the outer face, with buttresses at even steps near the viewer. `ringPart` tells the material how much of a
 * face is solar panels (x) and how open it lies to the sky (y). `reach`: how far up the arc they are built, as
 * an angle around the axis from the viewer's place, pi for the whole ring.
 */
export function makeRingRimGeometry(T,{radius=5000,halfWidth=483,around=512,buttresses=512,tile=60,reach=Math.PI}={}) {
    // metres outward from the band's edge, metres above its sea, share of panels, openness at the lower and the upper end
    const faces=[
        [-1.5,-4, 2.5,21, 1,.45,.9], [2.5,21, 6,26.5, 0,.9,1], [6,26.5, 6,29, 0,.7,.9], [6,29, 8,31, 0,1,1],
        [8,31, 20,31, 0,1,1], [20,31, 23,28, 0,1,1], [23,28, 23,-44, 0,.8,.6], [23,-44, 14,-54, 0,.5,.4],
    ];
    const position=[],normal=[],uv=[],part=[],index=[];
    const ring=(angle,out,high,side)=>[side*(halfWidth+out),(radius-high)*Math.cos(angle),(radius-high)*Math.sin(angle)];
    // a square given by its corners, wound so that its front looks along n
    const quad=(corners,n,coordinates,glass,open)=>{
        const at=position.length/3;
        corners.forEach((c,i)=>{position.push(...c);normal.push(...(Array.isArray(n[0])?n[i]:n));uv.push(...coordinates[i]);part.push(glass,open[i]);});
        const [a,b,c]=corners,m=Array.isArray(n[0])?n[0]:n,e=[0,1,2].map(k=>b[k]-a[k]),f=[0,1,2].map(k=>c[k]-a[k]);
        const turn=(e[1]*f[2]-e[2]*f[1])*m[0]+(e[2]*f[0]-e[0]*f[2])*m[1]+(e[0]*f[1]-e[1]*f[0])*m[2];
        index.push(...(turn>0?[0,1,2,0,2,3]:[0,2,1,0,3,2]).map(i=>at+i));
    };
    for(const side of [-1,1]){
        for(const [out0,high0,out1,high1,glass,open0,open1] of faces){
            // seen along the ring: a face from (out0, high0) to (out1, high1) looks to its left, toward the axis and the land
            const long=Math.hypot(out1-out0,high1-high0),nOut=-(high1-high0)/long,nUp=(out1-out0)/long;
            for(let i=0;i<around;i++){
                if(Math.abs((i+.5)/around*2-1)*Math.PI>reach)continue;
                const a=i/around*Math.PI*2,b=(i+1)/around*Math.PI*2,n=[a,b].map(t=>[side*nOut,-nUp*Math.cos(t),-nUp*Math.sin(t)]);
                const u0=i/around*Math.PI*2*radius/tile,u1=(i+1)/around*Math.PI*2*radius/tile,v0=high0/tile,v1=v0+long/tile;
                quad([ring(a,out0,high0,side),ring(b,out0,high0,side),ring(b,out1,high1,side),ring(a,out1,high1,side)],[n[0],n[1],n[1],n[0]],
                    [[u0,v0],[u1,v0],[u1,v1],[u0,v1]],glass,[open0,open0,open1,open1]);
            }
        }
        for(let i=0;i<buttresses;i++){
            // Up the arc they are finer than a pixel and would only flicker: they shrink into the wall and end.
            const mid=(i+.5)/buttresses*Math.PI*2,way=Math.min(1,Math.max(0,(Math.abs(mid-Math.PI)-.55)/.45)),grown=1-way*way*(3-2*way);
            if(grown<.02||Math.abs(mid-Math.PI)>reach)continue;
            const half=1.7*grown/radius,a=mid-half,b=mid+half,cos=Math.cos(mid),sin=Math.sin(mid),flat=[[0,0],[.1,0],[.1,.4],[0,.4]];
            const foot=[-1.2-2.4*grown,-4],head=[2.2-2*grown,22.5],back0=[1,-4],back1=[5,26];
            const p=(t,[out,high])=>ring(t,out,high,side);
            const long=Math.hypot(head[0]-foot[0],head[1]-foot[1]),nOut=-(head[1]-foot[1])/long,nUp=(head[0]-foot[0])/long;
            quad([p(a,foot),p(b,foot),p(b,head),p(a,head)],[side*nOut,-nUp*cos,-nUp*sin],flat,.55,[.6,.6,1,1]);
            quad([p(a,head),p(b,head),p(b,back1),p(a,back1)],[-side*.45,-.89*cos,-.89*sin],flat,.3,[1,1,1,1]);
            quad([p(a,foot),p(a,back0),p(a,back1),p(a,head)],[0,sin,-cos],flat,.55,[.45,.35,.6,.8]);
            quad([p(b,foot),p(b,back0),p(b,back1),p(b,head)],[0,-sin,cos],flat,.55,[.45,.35,.6,.8]);
        }
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
    geometry.setAttribute('normal',new T.Float32BufferAttribute(normal,3));
    geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geometry.setAttribute('ringPart',new T.Float32BufferAttribute(part,2));
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    return geometry;
}
