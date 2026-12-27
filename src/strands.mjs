import {horseAnchor} from './horse.mjs';
import {attachment,pulseAnchor} from './pulse.mjs';
import {dropMesh} from './drops.mjs';

// Rows from the buried cap to the neck, then a second set around the bulb.
// Each row in the texture is a whole strand, in model-space pixels.
const shaft=32, bulbRows=24;
const knots=Array.from({length:shaft+1},(_,i)=>{
  const t=i/shaft;
  return t-.78*t*(1-t)*(1-2*t);
});
const blend=(a,b,t)=>a+(b-a)*t;
const ramp=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
const meridian=Array.from({length:bulbRows},(_,i)=>{
  const angle=(i+1)*Math.PI/bulbRows;
  const y=Math.cos(angle), u=Math.max(0,y);
  return {y,sin:i+1===bulbRows?0:Math.sin(angle),neck:u**4,shoulder:u**3,tail:u**6};
});

export function strandMesh(sides=18) {
  const rows=shaft+bulbRows;
  const mesh=dropMesh(sides,rows);
  const p=mesh.positions;
  p[1]=0;
  for(let i=1;i<rows;i++)for(let j=0;j<sides;j++) {
    const v=3*(1+(i-1)*sides+j), a=2*Math.PI*j/sides;
    p[v]=Math.cos(a);
    p[v+1]=i;
    p[v+2]=Math.sin(a);
  }
  p[p.length-2]=rows;
  return mesh;
}

// Identify the original swept solids by their exact free poles. This leaves
// bridges and occluded strands alone, including ones on the same letter.
export function partition(mesh,sources) {
  const p=new Int16Array(mesh.points.buffer), f=new Uint32Array(mesh.faces.buffer);
  const parent=new Int32Array(p.length/8).fill(-1);
  const root=i=>{
    while(parent[i]!==-1) {
      if(parent[parent[i]]!==-1)parent[i]=parent[parent[i]];
      i=parent[i];
    }
    return i;
  };
  const pendant=i=>mesh.points[16*i+15]===255;
  for(let i=0;i<f.length;i+=3) {
    if(!pendant(f[i]))continue;
    const a=root(f[i]), b=root(f[i+1]), c=root(f[i+2]);
    if(a!==b)parent[b]=a;
    if(a!==c)parent[c]=a;
  }
  const poles=new Map(sources.map(s=>[[32*s.x,32*s.y,32*s.z].join(),s.id]));
  const owner=new Map();
  for(let i=0;i<parent.length;i++)if(pendant(i)) {
    const j=8*i, id=poles.get(p[j]+','+p[j+1]+','+p[j+2]);
    if(id!==undefined)owner.set(root(i),id);
  }
  if(owner.size!==sources.length)throw Error('Missing free strand');
  // The original pose can still be drawn in one call with the effect off.
  const indices=new Uint32Array(f.length), groups=sources.map(()=>[]);
  let fixedCount=0, tail=f.length;
  for(let i=0;i<f.length;i+=3) {
    const a=f[i], b=f[i+1], c=f[i+2];
    const id=pendant(a)?owner.get(root(a)):undefined;
    let j;
    if(id===undefined) {
      j=fixedCount;
      fixedCount+=3;
    } else {
      j=tail-=3;
      groups[id].push(8*a,8*b,8*c);
    }
    indices[j]=a;
    indices[j+1]=b;
    indices[j+2]=c;
  }
  const profiles=groups.map((g,i)=>section(p,g,sources[i],mesh.points[2*g[0]+14]));
  return {indices,fixedCount,profiles,groups};
}

// Horizontal cuts through the actual triangles work on both decimated meshes.
// Keep bends, tapers and the buried cap, replacing the old bulb by a neck.
function section(p,triangles,s,part) {
  let cap=triangles[0];
  for(const i of triangles)if(p[i+1]>p[cap+1])cap=i;
  const top=p[cap+1]/32, length=top-s.y;
  const rows=[{x:p[cap]/32,y:top,z:p[cap+2]/32,r:0}];
  let waist=s.bulb*.58;
  for(let k=1;k<=shaft;k++) {
    const t=knots[k], y=top-length*t;
    if(t>=.83) {
      rows.push({x:s.x,y,z:s.z,r:waist});
      continue;
    }
    let left=Infinity,right=-Infinity,back=Infinity,front=-Infinity;
    for(let i=0;i<triangles.length;i++) {
      const a=triangles[i], b=triangles[i%3===2?i-2:i+1];
      if(p[a+1]<32*y || p[b+1]>=32*y)continue;
      const u=(32*y-p[a+1])/(p[b+1]-p[a+1]);
      const x=blend(p[a],p[b],u)/32, z=blend(p[a+2],p[b+2],u)/32;
      left=Math.min(left,x); right=Math.max(right,x);
      back=Math.min(back,z); front=Math.max(front,z);
    }
    const r=(right-left+front-back)*.25;
    if(!(r>0))throw Error('Invalid strand section '+s.id);
    if(t>.4 && t<.75)waist=Math.min(waist,Math.max(.95,r));
    const align=ramp((t-.48)/.35);
    rows.push({x:blend((left+right)*.5,s.x,align),y,
      z:blend((back+front)*.5,s.z,align),r});
  }
  for(const [k,row] of rows.entries()) {
    const t=knots[k], q=Math.max(0,(t-.12)/.88);
    row.r=blend(row.r,waist,ramp((t-.54)/.28));
    row.pull=q*q*(2-q);
    row.tip=ramp((t-.77)/.23);
  }
  return {rows,length,waist,part,root:rows[6]};
}

export class Strands {
  constructor(mesh,sources,channels=[],toyota=false) {
    const {indices,fixedCount,profiles,groups}=partition(mesh,sources);
    Object.assign(this,{indices,fixedCount,profiles});
    this.width=shaft+bulbRows+1;
    this.height=sources.length;
    this.data=new Float32Array(this.height*this.width*4);
    // The hanging liquid inherits the motion of the attachment, while
    // impacts follow the receiving triangle, even on a different part.
    this.anchors=new Map();
    this.offsets=new Float32Array(this.height*4);
    this.launch=new Map();
    this.impact=new Float32Array(4);
    this.hits=new Map();
    const modes=new Int16Array(mesh.muscles.buffer);
    for(const [i,{root,part}] of profiles.entries()) {
      if(toyota && part===0) {
        // The whole original pendant carries the same three translations.
        // Read them once so the live stem shares its exact attachment.
        const at=18*(groups[i][0]/8);
        const values=Float32Array.from({length:9},(_,k)=>modes[at+6*Math.floor(k/3)+k%3]/512);
        this.anchors.set(i,pulseAnchor(values));
      } else if(!toyota && part>=14)this.anchors.set(i,horseAnchor(part,root.x,root.y,root.z));
    }
    for(const {part,source,path} of channels) {
      const [x,y,z]=path;
      if(toyota && part===0)this.hits.set(source.id,pulseAnchor(attachment(mesh,x,y,z)));
      else if(!toyota && part>=14)this.hits.set(source.id,horseAnchor(part,x,y,z));
    }
  }

  track(drops,s,first,last) {
    const source=this.launch.get(s.id);
    const hit=this.hits.get(s.id);
    const impact=hit?.(this.pose,this.impact);
    for(let i=first;i<drops.count;i++) {
      const travel=s.y-drops.data[i*10+1]-last.start;
      const weight=Number.isFinite(s.gap)?ramp(travel/Math.max(1,s.gap-last.r-last.start)):0;
      for(let j=0;j<3;j++) {
        drops.anchors[4*i+j]=blend(source?.offset[j]??0,impact?.[j]??0,weight);
      }
    }
  }

  write(s,time,last,next) {
    const anchor=this.anchors.get(s.id);
    if(anchor) {
      const offset=4*s.id;
      anchor(this.pose,this.offsets,offset);
      // Once released the bead retains its launch point even when a leg
      // swings back. A later impact blends into the moving receiver.
      if(this.launch.get(s.id)?.at!==last.at) {
        this.launch.set(s.id,{at:last.at,offset:this.offsets.slice(offset,offset+3)});
      }
    }
    const {rows,length,waist}=this.profiles[s.id];
    const age=time-last.at, cycle=age/(next.at-last.at);
    const fill=ramp(cycle), u=Math.max(0,1-(next.at-time)/s.duration);
    const strain=u**5, pinch=ramp((u-.59)/.41);
    // Damped recoil starts with zero displacement and velocity at separation.
    // Only the free part retreats. Gravity gradually stretches it out again.
    const spring=1-Math.exp(-12*age)*(Math.cos(14*age)+12/14*Math.sin(14*age));
    const lift=length*(.44+.046*Math.sin(5*s.id))*(1-fill)*spring;
    const stem=blend(waist*1.17,.91*s.bulb,fill)*(1-Math.exp(-24*age));
    const radius=Math.max(.035,blend(stem,next.r,u*(2-u)));
    // A rounded shoulder draws out from the shaft before the last, faster
    // stretch. Keep the transition and its velocity continuous at release.
    const rest=1-ramp((u-.38)/.62);
    const shoulder=.94*rest*radius;
    const rise=blend(last.overlap,next.overlap,fill)+lift+.85*shoulder;
    const stretch=1+.22*strain+.16*rest, h=radius*stretch, tail=next.length*strain;
    const neck=Math.min(radius*.86,waist*(1-.35*strain))*(1-pinch);
    const a=this.data;
    let v=s.id*this.width*4;
    for(let k=0;k<=shaft;k++) {
      const row=rows[k], t=knots[k];
      const wave=(t-.1-.82*cycle)*6;
      const swell=.29*Math.exp(-wave*wave)+.65*lift/length-.24*strain;
      a[v++]=row.x;
      a[v++]=row.y+rise*row.pull;
      a[v++]=row.z;
      a[v++]=blend(row.r*(1+swell*row.pull),neck,row.tip);
    }
    // At pinch-off this profile is exactly the free drop shader's meridian,
    // including its narrow tail. No second sphere is attached to the old tip.
    const span=radius/Math.sqrt(stretch);
    for(const m of meridian) {
      const r=span*m.sin*(1-(.88*pinch+.32*rest)*m.neck);
      a[v++]=s.x;
      a[v++]=s.y+rise-h*(1-m.y)-tail*(1-m.tail)-shoulder*(1-m.shoulder);
      a[v++]=s.z;
      a[v++]=Math.sqrt(r*r+neck*neck*m.neck);
    }
  }
}
