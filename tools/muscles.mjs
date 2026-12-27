// Bake three constrained contractions on the actual triangles of each word.
// Re-running this tool replaces only the motion stream. The original
// indexed rest mesh, materials and static exports are left intact.
import {readFileSync,writeFileSync} from 'node:fs';
import {MeshoptEncoder} from 'meshoptimizer';
import {unpack,muscleStride} from '../src/geometry.mjs';
import {BloodFilm} from '../src/stains.mjs';
import {partition} from '../src/strands.mjs';
import {attachment} from '../src/pulse.mjs';
import {buildEmblem,deformEmblem} from './emblem.mjs';
import {radio,toyota,inLetter,wordLetter,steelMap,steelThreshold} from './muscle-guides.mjs';

const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=t=>clamp(t)**2*(3-2*clamp(t));
const mix=(a,b,t)=>a+t*(b-a);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const unit=a=>{
  const length=Math.sqrt(dot(a,a))||1;
  return [a[0]/length,a[1]/length,a[2]/length];
};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

function fibre([,start,...stations],points,verts,scale) {
  const nodes=stations.map(([u,v,r])=>{
    const x=(u+.5)*scale-1024, y=1024-(v+.5)*scale;
    let lo=Infinity,hi=-Infinity;
    for(const i of verts) {
      if((points[i*8]/32-x)**2+(points[i*8+1]/32-y)**2>100)continue;
      const z=points[i*8+2]/32;
      lo=Math.min(lo,z);hi=Math.max(hi,z);
    }
    if(!(hi>lo))throw Error('Missing cross section at '+[u,v]);
    return {p:[x,y,(hi+lo)/2],width:r*scale,depth:(hi-lo)/2};
  });
  let length=0;
  for(const [i,node] of nodes.entries()) {
    const prev=nodes[i-1]||node,next=nodes[i+1]||node;
    node.t=unit(sub(next.p,prev.p));
    const step=sub(node.p,prev.p);
    length+=Math.sqrt(dot(step,step));
    node.s=length;
  }
  const chords=nodes.slice(1).map((b,i)=>{
    const a=nodes[i],axis=sub(b.p,a.p);
    return {a,b,axis,inv:1/dot(axis,axis)};
  });
  return {start,length,chords,first:nodes[0].p,last:nodes.at(-1).p};
}

// Project onto a curved 3D fibre. The belly shortens along the tangent,
// the insertions stay in place, and the free cross section widens as
// roughly 1/sqrt(axial stretch). Curved fibres also draw towards the
// straight line between their ends. No imposed translation of a letter.
function contract(p,f,turn) {
  let best=Infinity,hit;
  for(const {a,b,axis,inv} of f.chords) {
    const t=clamp(dot(sub(p,a.p),axis)*inv);
    const d=p.map((v,k)=>v-mix(a.p[k],b.p[k],t));
    const r2=dot(d,d);
    if(r2>=best)continue;
    best=r2;
    hit={a,b,t,d};
  }
  const {a,b,t,d}=hit;
  const s=mix(a.s,b.s,t)/f.length;
  if(s<=0 || s>=1)return;
  const tangent=unit(a.t.map((v,k)=>mix(v,b.t[k],t)));
  const side=unit([-tangent[1],tangent[0],0]),front=cross(tangent,side);
  const lateral=dot(d,side),depth=dot(d,front);
  const width=mix(a.width,b.width,t),radius=mix(a.depth,b.depth,t);
  const r2=(lateral/width)**2+(depth/radius)**2;
  const weight=smooth((2.35-r2)/1.25);
  if(weight===0)return;
  const belly=Math.sin(Math.PI*s)**2;
  const strain=turn ? .30:.45;
  const axial=Math.min(21,strain*f.length/(2*Math.PI))*Math.sin(2*Math.PI*s);
  // A narrow steel channel resists lateral expansion. Transfer more
  // of the volume to the exposed faces while preserving cross-section.
  const stretch=1-strain*belly;
  const lateralScale=stretch**(-.5+.17*smooth((radius-width)/width));
  const depthScale=1/(stretch*lateralScale);
  // Two additional contractions bias the pull toward opposite insertions.
  // Roll about the curved fibre axis: the two sides slide in opposite
  // directions. The tendon ends keep zero displacement and zero twist.
  const angle=turn*belly*Math.min(.41,.60*width/radius);
  const c=Math.cos(angle),sn=Math.sin(angle);
  const u=lateral*lateralScale,v=depth*depthScale;
  const slide=turn*belly*Math.min(25,.12*f.length,1.08*width);
  const displacement=tangent.map((axis,k)=>{
    const radial=side[k]*(c*u-sn*v-lateral)+front[k]*(sn*u+c*v-depth);
    const chord=mix(f.first[k],f.last[k],s)-(p[k]-d[k]);
    return (axial+slide)*axis+radial+belly*chord*(turn ? .13:.21);
  });
  return {displacement,weight,belly:turn ? .78*belly:belly,delay:f.start+120*s};
}

// Relax the active surface against its actual edge graph. Steel, the
// tendon margins, separate webbing and pendant meshes are Dirichlet
// constraints. They participate in the solve but cannot be displaced.
function relax(p,faces,active,goal) {
  const edges=[],thin=[];
  // A decimated face can be a long sliver. Its three edges may each
  // keep their length and still invert. Limit movement across the
  // altitude relative to the closest point of the opposite edge.
  const distance=(a,b)=>Math.hypot(p[a*8]-p[b*8],p[a*8+1]-p[b*8+1],p[a*8+2]-p[b*8+2])/32;
  for(let i=0;i<faces.length;i+=3) {
    let a=faces[i],b=faces[i+1],c=faces[i+2];
    if(!(active[a]||active[b]||active[c]))continue;
    const ab=distance(a,b),bc=distance(b,c),ac=distance(a,c);
    const len=Math.max(ab,bc,ac);
    if(len===bc)[a,b,c]=[b,c,a];
    else if(len===ac)[a,b,c]=[a,c,b];
    const t=(distance(a,c)**2+len*len-distance(b,c)**2)/(2*len*len);
    const h=Math.sqrt(Math.max(0,distance(a,c)**2-(t*len)**2));
    if(h>.78*len)continue;
    const mass=active[a]*(1-t)**2+active[b]*t*t+active[c];
    if(!mass)continue;
    const inv=1/mass;
    thin.push([a,b,c,t,h,inv]);
  }
  // Process narrow triangles last so the smallest constraints dominate.
  thin.sort((a,b)=>b[4]-a[4]);
  const braces=new Float64Array(thin.length*6);
  for(let i=0;i<thin.length;i++)braces.set(thin[i],i*6);
  for(let i=0;i<faces.length;i+=3)for(let j=0;j<3;j++) {
    const a=faces[i+j],b=faces[i+(j+1)%3];
    if(!active[a] && !active[b])continue;
    // Each directed edge of the closed surface occurs exactly once.
    const len=distance(a,b);
    edges.push(a,b,len);
  }
  const list=Float64Array.from(edges);
  const sum=new Float64Array(goal.length),mass=new Float64Array(active.length);
  const result=goal.slice(),free=[];
  for(let i=0;i<active.length;i++)if(active[i])free.push(i);
  const liveMass=new Float64Array(active.length);
  for(let i=0;i<list.length;i+=3) {
    const weight=1/Math.max(1,list[i+2]);
    mass[list[i]]+=weight;
    if(active[list[i+1]])liveMass[list[i]]+=weight;
  }
  for(let pass=0;pass<14;pass++) {
    sum.fill(0);
    for(let i=0;i<list.length;i+=3) {
      const a=list[i],b=list[i+1];
      if(!active[a])continue;
      const w=1/Math.max(1,list[i+2]);
      for(let k=0;k<5;k++)sum[5*a+k]+=result[5*b+k]*w;
    }
    for(const a of free)for(let k=0;k<5;k++) {
      const j=a*5+k;
      // A pinned neighbour has no phase. Keep its zero displacement
      // without pulling the remaining muscle's contraction earlier.
      if(k===3 && !liveMass[a])continue;
      result[j]=mix(goal[j],sum[j]/(k===3?liveMass[a]:mass[a]),.90);
    }
  }
  // A vertex cannot travel farther than a fraction of the distance
  // to its nearest fixed attachment along the surface. Enforce the
  // accumulated edge limit before solving the local strains.
  const reach=Float64Array.from(active,v=>v?Infinity:0);
  for(let pass=0;pass<30;pass++) {
    let changed=false;
    for(let i=0;i<list.length;i+=3) {
      const a=list[i],b=list[i+1],cost=reach[b]+list[i+2];
      if(cost<reach[a]){reach[a]=cost;changed=true;}
    }
    if(!changed)break;
  }
  for(const a of free) {
    const j=5*a,limit=.61*reach[a];
    const travel=Math.hypot(result[j],result[j+1],result[j+2]);
    if(travel>limit)for(let k=0;k<3;k++)result[j+k]*=limit/travel;
  }

  // Bound strain on short edges near a chrome socket. This is a
  // projection onto the permitted extension of each spring.
  for(let pass=0;pass<130;pass++) {
    const maxStrain=.54+.11*(pass/130)**2;
    for(let i=0;i<list.length;i+=3) {
      const a=list[i],b=list[i+1],s=5*a,t=5*b;
      const x=result[t]-result[s],y=result[t+1]-result[s+1],z=result[t+2]-result[s+2];
      const r2=x*x+y*y+z*z,limit=maxStrain*list[i+2];
      if(result[s+3]>0 && result[t+3]>0) {
        const lag=result[t+3]-result[s+3],cap=1.25*list[i+2];
        if(Math.abs(lag)>cap) {
          const corr=.5*(lag-Math.sign(lag)*cap);
          result[s+3]+=corr;result[t+3]-=corr;
        }
      }
      if(r2<=limit*limit)continue;
      const correction=(1-limit/Math.sqrt(r2))/(active[a]+active[b]);
      for(let k=0;k<3;k++) {
        const pull=correction*(result[t+k]-result[s+k]);
        if(active[a])result[s+k]+=pull;
        if(active[b])result[t+k]-=pull;
      }
    }
    for(let i=0;i<braces.length;i+=6) {
      const a=braces[i],b=braces[i+1],c=braces[i+2],t=braces[i+3],h=braces[i+4],inv=braces[i+5];
      const u=5*a,v=5*b,w=5*c;
      const x=result[w]-mix(result[u],result[v],t),
            y=result[w+1]-mix(result[u+1],result[v+1],t),
            z=result[w+2]-mix(result[u+2],result[v+2],t);
      const r2=x*x+y*y+z*z,limit=maxStrain*h;
      if(r2>limit*limit) {
        const k=(1-limit/Math.sqrt(r2))*inv;
        for(let j=0;j<3;j++) {
          const d=k*(result[w+j]-mix(result[u+j],result[v+j],t));
          if(active[a])result[u+j]+=d*(1-t);
          if(active[b])result[v+j]+=d*t;
          if(active[c])result[w+j]-=d;
        }
      }
      if(h<.075 && active[a] && active[b] && active[c] && result[u+3]>0) {
        const mean=(result[u+3]+result[v+3]+result[w+3])/3;
        result[u+3]=result[v+3]=result[w+3]=mean;
      } else if(result[u+3]>0 && result[v+3]>0 && result[w+3]>0) {
        const lag=result[w+3]-mix(result[u+3],result[v+3],t);
        if(Math.abs(lag)>h) {
          const d=inv*(lag-Math.sign(lag)*h);
          result[u+3]+=d*(1-t);result[v+3]+=d*t;result[w+3]-=d;
        }
      }
    }
  }
  return result;
}

// Area-weighted vertex normals from the two endpoint poses. Transfer the
// rotation between them to the high-detail normals of the original cast.
function normals(p,faces,active,delta) {
  const out=new Float64Array(active.length*3);
  const xyz=new Float64Array(out.length);
  for(let i=0;i<active.length;i++)for(let k=0;k<3;k++)
    xyz[3*i+k]=p[8*i+k]/32+(delta?delta[5*i+k]:0);
  for(let i=0;i<faces.length;i+=3) {
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    if(!(active[a]||active[b]||active[c]))continue;
    const u=3*a,v=3*b,w=3*c;
    const x=xyz[v]-xyz[u],y=xyz[v+1]-xyz[u+1],z=xyz[v+2]-xyz[u+2];
    const X=xyz[w]-xyz[u],Y=xyz[w+1]-xyz[u+1],Z=xyz[w+2]-xyz[u+2];
    for(let j=0;j<3;j++) {
      const t=3*faces[i+j];
      out[t]+=y*Z-z*Y;out[t+1]+=z*X-x*Z;out[t+2]+=x*Y-y*X;
    }
  }
  return out;
}

// The metalness map is sampled inside triangles too. Use the three edge
// normals plus the bounding box (separating axis test) to include every
// texel touched by the projected triangle, even along a narrow highlight.
function pinSteel(p,faces,steel,active,goals) {
  const xy=new Float64Array(6);
  for(let i=0;i<faces.length;i+=3) {
    if(!active[faces[i]]&&!active[faces[i+1]]&&!active[faces[i+2]])continue;
    for(let k=0;k<3;k++) {
      const v=8*faces[i+k];
      xy[2*k]=1024+p[v]/32;xy[2*k+1]=1024-p[v+1]/32;
    }
    const [ax,ay,bx,by,cx,cy]=xy;
    const x0=Math.floor(Math.min(ax,bx,cx)),x1=Math.floor(Math.max(ax,bx,cx));
    const y0=Math.floor(Math.min(ay,by,cy)),y1=Math.floor(Math.max(ay,by,cy));
    const side=(bx-ax)*(cy-ay)<(cx-ax)*(by-ay)?-1:1;
    const outside=(x,y,a,b,u,v)=>side*((u-a)*(y-b)-(v-b)*(x-a))<-.5*(Math.abs(u-a)+Math.abs(v-b));
    coverage:for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
      if(steel[2048*y+x]<steelThreshold)continue;
      if(outside(x+.5,y+.5,ax,ay,bx,by) || outside(x+.5,y+.5,bx,by,cx,cy) ||
          outside(x+.5,y+.5,cx,cy,ax,ay))continue;
      for(let k=0;k<3;k++) {
        const v=faces[i+k];
        active[v]=0;
        for(const goal of goals)goal.fill(0,5*v,5*v+5);
      }
      break coverage;
    }
  }
}

// Each fixed root or landing has a small wet contact patch. Keep it
// stationary even where the tissue guide reaches past the trim.
function mounts(mesh,isToyota) {
  const {sources,channels}=new BloodFilm(null,isToyota);
  const {profiles}=partition(mesh,sources);
  const patches=profiles.map(({part,root},i)=>[part,root.x,root.y,root.z,sources[i].bulb]);
  for(const {part,path,source} of channels)patches.push([part,path[0],path[1],path[2],source.radius]);
  return (id,[x,y,z])=>patches.some(([part,u,v,w,r])=>part===id &&
    (x-u)**2+(y-v)**2+(z-w)**2<Math.max(8,r*1.5)**2);
}

function bake(mesh,steel,isToyota,interior) {
  const p=new Int16Array(mesh.points.buffer),faces=new Uint32Array(mesh.faces.buffer);
  const n=p.length/8,groups=Array.from({length:11},()=>[]);
  const guides=groups.map(()=>[]),active=new Uint8Array(n);
  const letter=new Uint8Array(n);
  for(let i=0;i<n;i++) {
    const part=mesh.points[16*i+14];
    if((isToyota?part===1:part<11) && !mesh.points[16*i+15])groups[part].push(i);
  }
  for(const row of isToyota?toyota:radio)
    guides[row[0]].push(fibre(row,p,groups[row[0]],isToyota?2048/1920:1));
  const fixed=mounts(mesh,isToyota);
  const turns=[0,1,-1],goals=turns.map(()=>new Float64Array(n*5));
  for(const [part,vertices] of groups.entries())for(const i of vertices) {
    const pos=[p[8*i]/32,p[8*i+1]/32,p[8*i+2]/32];
    const u=Math.floor(1024+pos[0]),v=Math.floor(1024-pos[1]);
    // Conservative footprint on the existing metallic/roughness map.
    // A highlight on the rim must not get a moving island inside it.
    let metal=0;
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)
      metal=Math.max(metal,steel[(v+dy)*2048+u+dx]);
    if(metal>=steelThreshold || (!isToyota && !inLetter(part,pos[0],pos[1])))continue;
    const id=isToyota?wordLetter(pos[0],pos[1]):part;
    if(id<0 || fixed(part,pos))continue;
    const start=isToyota?2*id:0;
    const end=isToyota?start+2:guides[part].length;
    for(let pose=0;pose<3;pose++) {
      const goal=goals[pose];
      let sum=0;
      for(let j=start;j<end;j++) {
        const hit=contract(pos,guides[part][j],turns[pose]);
        if(!hit)continue;
        const {weight,displacement,belly,delay}=hit;
        sum+=weight;
        for(let k=0;k<3;k++)goal[i*5+k]+=weight*displacement[k];
        goal[i*5+3]+=delay*weight;
        goal[i*5+4]+=weight*belly;
      }
      if(sum<.00001)break;
      goal[i*5+3]/=sum;
      const weight=smooth(1-metal/steelThreshold)/Math.max(1,sum);
      for(const k of [0,1,2,4])goal[i*5+k]*=weight;
      letter[i]=id;
      active[i]=1;
    }
  }
  pinSteel(p,faces,steel,active,goals);
  const stream=new Int8Array(mesh.muscles.buffer);
  function encode(active,poseField,letters) {
    const original=normals(p,faces,active,null);
    const shorts=new Int16Array(stream.buffer);
    const snorm=x=>Math.max(-127,Math.min(127,Math.round(x*127)));
    const low=new Float64Array(11).fill(Infinity),high=new Float64Array(11);
    for(let pose=0;pose<3;pose++) {
      const delta=poseField(pose);
      const posed=normals(p,faces,active,delta);
      if(letters && !pose)for(let i=0;i<n;i++)if(active[i]) {
        const id=letter[i],lag=delta[5*i+3];
        low[id]=Math.min(low[id],lag);
        high[id]=Math.max(high[id],lag);
      }
      for(let i=0;i<n;i++)if(active[i]) {
        const a=unit(original.subarray(i*3,i*3+3));
        const b=unit(posed.subarray(i*3,i*3+3));
        const rest=unit(p.subarray(8*i+3,8*i+6));
        const axis=cross(a,b),v=cross(axis,rest),vv=cross(axis,v);
        const offset=i*muscleStride+12*pose;
        for(let k=0;k<3;k++) {
          const shift=Math.round(delta[5*i+k]*512);
          if(!Number.isFinite(shift) || Math.abs(shift)>32767)throw Error('Displacement overflow');
          shorts[offset/2+k]=shift;
          stream[offset+8+k]=snorm(v[k]+vv[k]/(1+dot(a,b)));
        }
        // Only letters need an id and a coordinate along the fibre.
        if(letters) {
          const id=letter[i];
          if(!pose)shorts[offset/2+3]=id+1;
          if(pose===1)shorts[offset/2+3]=Math.round(32767*(delta[5*i+3]-low[id])/(high[id]-low[id]));
        }
        stream[offset+11]=snorm(delta[5*i+4]);
      }
    }
  }
  encode(active,pose=>relax(p,faces,active,goals[pose]),true);
  if(interior) {
    const oval=deformEmblem(mesh,interior,pinSteel);
    encode(oval.active,pose=>oval.fields[pose],false);
    const {sources}=new BloodFilm(null,true);
    const {profiles,groups}=partition(mesh,sources);
    const offsets=new Int16Array(stream.buffer);
    // A free thread always hangs under its socket, even with drops off.
    for(const [i,{part,root}] of profiles.entries())if(part===0) {
      const modes=attachment(mesh,root.x,root.y,root.z);
      for(const v of groups[i])for(let m=0;m<3;m++)for(let a=0;a<3;a++)
        offsets[18*(v/8)+6*m+a]=Math.round(512*modes[m*3+a]);
    }
  }
  return MeshoptEncoder.encodeVertexBufferLevel(new Uint8Array(stream.buffer),n,muscleStride,3,1);
}

await MeshoptEncoder.ready;
const isToyota=process.argv.includes('--toyota');
const folder=isToyota?'assets/toyota/':'assets/';
const steel=steelMap(isToyota);
let interior;
for(const tier of ['fine','light']) {
  const path=folder+tier+'.bin';
  const bytes=readFileSync(path);
  const base=bytes.subarray(0,20+bytes.readUInt32LE(12)+bytes.readUInt32LE(16));
  const mesh=await unpack(base.buffer.slice(base.byteOffset,base.byteOffset+base.length));
  if(isToyota && !interior)interior=buildEmblem(mesh);
  const encoded=bake(mesh,steel,isToyota,interior);
  const header=Buffer.alloc(8);
  header.write('MUS2');header.writeUInt32LE(encoded.length,4);
  writeFileSync(path,Buffer.concat([base,header,encoded]));
  console.log(path,'+',encoded.length,'motion bytes');
}
