import {dropSources,latestHit} from './drops.mjs';
import {runs} from './outlets.mjs';
import {toyotaOutlets,toyotaRuns} from './toyota.mjs';

// The release sequence is deterministic. Two times reconstruct every trace,
// including partly extended ones, without saving a texture or an event log.
export class BloodFilm {
  constructor(storage=null,toyota=false) {
    const prefix='radiotrauma.blood.v1.';
    this.key=prefix+(toyota?'toyota':'original');
    this.storage=storage;
    this.time=this.cleaned=0;
    try {
      const saved=JSON.parse(storage?.getItem(this.key) || 'null');
      if(Array.isArray(saved) && saved.length===2 && saved.every(Number.isFinite) &&
        saved[0]>=saved[1] && saved[1]>=0 && saved[0]<1e10) {
        [this.time,this.cleaned]=saved;
      }
      // Discard orphaned clocks in our v1 namespace without clearing this
      // sculpture's history or other applications sharing the same origin.
      for(let i=(storage?.length??0)-1;i>=0;i--) {
        const key=storage.key(i);
        if(key?.startsWith(prefix) && key!==prefix+'original' && key!==prefix+'toyota')storage.removeItem(key);
      }
    } catch { /* Private windows can deny storage. Keep the in-memory film. */ }
    this.saved=this.time;
    this.sources=dropSources(toyota?toyotaOutlets:undefined);
    this.channels=(toyota?toyotaRuns:runs).map(([id,part,...path])=>{
      const source=this.sources[id];
      return {source,part,path:new Float32Array(path),length:path.at(-1),
        start:latestHit(source,this.cleaned).cycle,paint:new Float32Array(4)};
    });
    this.update(0);
  }
  save() {
    this.saved=this.time;
    try {this.storage?.setItem(this.key,JSON.stringify([this.time,this.cleaned]));}
    catch {this.storage=null;}
  }
  clear() {
    this.cleaned=this.time;
    for(const c of this.channels)c.start=latestHit(c.source,this.time).cycle;
    this.update(0);
    this.save();
  }
  update(dt) {
    this.time+=dt;
    this.visible=false;
    let changed=false;
    for(const c of this.channels) {
      const {source,length,paint}=c;
      const hit=latestHit(source,this.time);
      const count=hit.cycle-c.start;
      if(count!==c.count)changed=true;
      c.count=count;
      if(count<=0) {
        paint.fill(0);
        continue;
      }
      this.visible=true;
      const age=this.time-hit.at;
      const u=Math.min(1,age/(1.03+length*.007));
      const volume=count-1+u*u*(3-2*u);
      // Subsequent drops advance the same front and widen the wet channel.
      // Only the highlight settles. The coverage never decreases.
      paint[0]=source.radius*(count===1?Math.min(1,age/.16):1);
      paint[1]=1-Math.exp(-volume*.45);
      paint[2]=length*(1-Math.exp(-volume*.72));
      paint[3]=Math.exp(-age*1.7);
    }
    if(dt && this.storage && (changed || this.time-this.saved>1.5))this.save();
  }
}

// Build small index lists once. Each patch reuses the exact triangles of
// its receiving solid, so stains do not float, stretch or bleed through
// another layer when the camera passes behind the sculpture.
export function stainPatches(mesh,channels) {
  const pos=new Int16Array(mesh.points.buffer);
  const index=new Uint32Array(mesh.faces.buffer);
  const chunks=new Map();
  for(let i=0;i<index.length;i+=3) {
    const part=mesh.points[16*index[i]+14];
    if(!chunks.has(part))chunks.set(part,[i,i+3]);
    else chunks.get(part)[1]=i+3;
  }
  const indices=[];
  const patches=channels.map(channel=>{
    const {source,part,path}=channel;
    const offset=indices.length;
    const [first,last]=chunks.get(part);
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    const padding=3.35*source.radius+3;
    for(let i=0;i<path.length;i+=4)for(let k=0;k<3;k++) {
      lo[k]=Math.min(lo[k],32*(path[i+k]-padding));
      hi[k]=Math.max(hi[k],32*(path[i+k]+padding));
    }
    faces: for(let i=first;i<last;i+=3) {
      const a=8*index[i],b=8*index[i+1],c=8*index[i+2];
      if(mesh.points[2*a+15] || mesh.points[2*a+14]!==part)continue;
      for(let k=0;k<3;k++) {
        if(pos[a+k]<lo[k] && pos[b+k]<lo[k] && pos[c+k]<lo[k])continue faces;
        if(pos[a+k]>hi[k] && pos[b+k]>hi[k] && pos[c+k]>hi[k])continue faces;
      }
      indices.push(index[i],index[i+1],index[i+2]);
    }
    return {channel,offset:4*offset,count:indices.length-offset};
  });
  return {patches,indices:new Uint32Array(indices)};
}
