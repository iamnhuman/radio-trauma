import {elasticity} from './elastic.mjs';
import {tracts,armourMask} from './emblem-guides.mjs';

const h=16,sub=4,spacing=h/sub,width=2048/spacing,stride=2048/h+1,sheet=stride*stride;
const recruitment=[1.08,1.19,1.36]; // upright, sling, outer cuff
const mix=(x,y,t)=>x+t*(y-x);
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>clamp(x)**2*(3-2*clamp(x));
const sub3=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=v=>{const n=Math.sqrt(dot(v,v));return v.map(c=>c/n);};

// The base casting has one continuous span in Z. Intersect the closed
// triangles at four samples per cell on each axis. Hanging blood is a
// separate solid and must never take part in the elastic solve.
function sectionMap(mesh) {
  const p=new Int16Array(mesh.points.buffer),faces=new Uint32Array(mesh.faces.buffer);
  const front=new Float32Array(width*width).fill(-Infinity);
  const back=new Float32Array(width*width).fill(Infinity);
  const scale=1/(spacing*32);
  for(let i=0;i<faces.length;i+=3) {
    const a=8*faces[i],b=8*faces[i+1],c=8*faces[i+2];
    if(mesh.points[a*2+14] || mesh.points[a*2+15])continue;
    const x=p[a]*scale+width/2-.5,y=p[a+1]*scale+width/2-.5;
    const u=(p[b]-p[a])*scale,v=(p[b+1]-p[a+1])*scale;
    const U=(p[c]-p[a])*scale,V=(p[c+1]-p[a+1])*scale;
    const det=u*V-v*U;
    if(!det)continue;
    const x0=Math.ceil(x+Math.min(0,u,U)),x1=x+Math.max(0,u,U);
    const y0=Math.ceil(y+Math.min(0,v,V)),y1=y+Math.max(0,v,V);
    for(let j=y0;j<=y1;j++)for(let k=x0;k<=x1;k++) {
      const r=((k-x)*V-(j-y)*U)/det,s=((j-y)*u-(k-x)*v)/det;
      if(r<0 || s<0 || r+s>1)continue;
      const z=(p[a+2]*(1-r-s)+p[b+2]*r+p[c+2]*s)/32,off=j*width+k;
      front[off]=Math.max(front[off],z);
      back[off]=Math.min(back[off],z);
    }
  }
  return {front,back};
}

// Lift each guide to a curved axis inside the volume. The sling passes
// in front of the upright at their crossing. Width and depth are separate
// radii so the flat tendons cannot recruit the full thickness of a lobe.
function bundle([strength,...guide],group,{front,back}) {
  const nodes=guide.map(([u,v,r])=>{
    const x=(u+.5)*2048/1920-1024,y=1024-(v+.5)*2048/1920;
    const at=Math.floor((y+1024)/spacing)*width+Math.floor((x+1024)/spacing);
    let lo=Infinity,hi=-Infinity;
    for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++) {
      const k=at+j*width+i;
      lo=Math.min(lo,back[k]);hi=Math.max(hi,front[k]);
    }
    if(hi-lo<10)throw Error('No section at '+[u,v]);
    const depth=.5*(hi-lo);
    const bias=group===1 ? .105 : group===0 ? -.18 : -.055;
    return {p:[x,y,(hi+lo)/2+bias*depth],radius:r*2048/1920,depth};
  });
  let length=0;
  const chords=[];
  for(const [i,a] of nodes.entries()) {
    const b=nodes[i-1]||a,c=nodes[i+1]||a;
    a.t=unit(sub3(c.p,b.p));
    a.s=length;
    if(a===c)break;
    const axis=sub3(c.p,a.p);
    length+=Math.sqrt(dot(axis,axis));
    chords.push({a,b:c,axis,inv:1/dot(axis,axis)});
  }
  return {chords,length,strength,group};
}

// The preferred strain of an active fibre has eigenvalues (-s,s/2,s/2).
// It shortens along its tangent and displaces tissue into the transverse
// directions without a first-order change of volume. The actual motion
// is determined by the stiffness, insertions and adjoining passive tissue.
function activation(pos,bundles) {
  const targets=[null,null,null],slip=new Float64Array(9);
  let total=0;
  for(const {chords,length,strength,group} of bundles) {
    let best=215**2,closest,t;
    for(const segment of chords) {
      const {a,axis,inv}=segment;
      const x=pos[0]-a.p[0],y=pos[1]-a.p[1],z=pos[2]-a.p[2];
      const u=clamp((x*axis[0]+y*axis[1]+z*axis[2])*inv);
      const distance=(x-u*axis[0])**2+(y-u*axis[1])**2+(z-u*axis[2])**2;
      if(distance<best){best=distance;closest=segment;t=u;}
    }
    if(!closest)continue;
    const {a,b}=closest;
    const d=pos.map((v,k)=>v-mix(a.p[k],b.p[k],t));
    const axis=unit(a.t.map((v,k)=>mix(v,b.t[k],t)));
    const side=unit([-axis[1],axis[0],0]);
    const radius=mix(a.radius,b.radius,t),depth=mix(a.depth,b.depth,t);
    const s=mix(a.s,b.s,t)/length;
    const tangent=dot(d,axis),lateral=dot(d,side);
    const normal=(d[2]-tangent*axis[2])/Math.hypot(axis[0],axis[1]);
    const r2=(normal/depth)**2+(lateral/radius)**2+(tangent/radius)**2;
    if(r2>=2.4)continue;
    const radial=smooth((2.4-r2)/2.1),belly=Math.sin(s*Math.PI);
    const w=radial*(.13+.87*belly);
    total+=w;
    // Slightly oblique outer fibres make the front and rear skins roll
    // differently while sharing the same tendon endpoints.
    const angle=(group===0 ? .17 : -.13)*normal/depth;
    const f=unit(axis.map((v,k)=>v+angle*side[k]));
    const target=targets[group]??=new Float64Array(9);
    const load=strength*recruitment[group]*w;
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)
      target[3*i+j]+=load*((i===j ? .5 : 0)-1.5*f[i]*f[j]);

    // Sliding of the fascicles inside their sheath. The insertions have
    // zero slip and zero slope. Shortening is balanced by an area change
    // of 1/stretch, so the core thickens and tapers into the tendons.
    const c=2*Math.PI*s,amount=strength*(group===2 ? .96 : .76);
    const slide=amount*length/(2*Math.PI)*Math.sin(c)*belly;
    const stretch=1+amount*(Math.cos(c)*belly+.5*Math.sin(c)*Math.cos(Math.PI*s));
    const expand=1/Math.sqrt(stretch)-1;
    for(let i=0;i<3;i++) {
      const transverse=d[i]-axis[i]*tangent;
      slip[3*group+i]+=Math.sqrt(radial)*(slide*f[i]+expand*transverse);
    }
  }
  if(total>1) {
    for(const tensor of targets)if(tensor)for(let i=0;i<9;i++)tensor[i]/=total;
    for(let i=0;i<9;i++)slip[i]/=total;
  }
  return {targets,slip};
}

function volume(sections,mask,bundles) {
  const {front,back}=sections;
  const index=new Map(),cells=[];
  let count=0;
  function corner(x,y,z) {
    const id=x+y*stride+z*sheet;
    if(!index.has(id)) {
      const i=Math.min(2047,x*h),j=Math.min(2047,2048-y*h);
      index.set(id,mask[j*2048+i]?-1:count++);
    }
    return index.get(id);
  }
  // Integrate the occupied fraction of each boundary cell. The fine
  // mesh supplies a single interior model for both web detail levels.
  for(let y=0;y<stride-1;y++)for(let x=0;x<stride-1;x++) {
    const base=(y*width+x)*sub;
    let low=Infinity,high=-Infinity;
    for(let j=0;j<sub;j++)for(let i=0;i<sub;i++) {
      const id=base+j*width+i;
      low=Math.min(low,back[id]);high=Math.max(high,front[id]);
    }
    for(let z=Math.floor(low/h);z*h<high;z++) {
      let fill=0;
      for(let j=0;j<sub;j++)for(let i=0;i<sub;i++) {
        const id=base+j*width+i;
        fill+=Math.max(0,Math.min(front[id],h*(z+1))-Math.max(back[id],h*z));
      }
      fill/=sub*sub*h;
      if(fill<.004)continue;
      const corners=Array.from({length:8},(_,i)=>corner(x+(i&1),y+((i>>1)&1),z+(i>>2)));
      const pos=[(x+.5)*h-1024,(y+.5)*h-1024,(z+.5)*h];
      cells.push({fill,corners,...activation(pos,bundles)});
    }
  }
  console.log('Toyota interior:',cells.length,'elements,',count,'free nodes');
  const fields=elasticity(cells,count,h);
  const compliance=fields.pop();
  const activity=new Float32Array(3*count),mass=new Float32Array(count);
  const glide=new Float64Array(count*9);
  for(const {targets,corners,fill,slip} of cells) {
    const intensity=targets.map(m=>m ? Math.sqrt(m.reduce((sum,x)=>sum+x*x,0)/1.5)/.36 : 0);
    for(const i of corners)if(i>=0) {
      mass[i]+=fill;
      for(let k=0;k<9;k++)glide[9*i+k]+=slip[k]*fill;
      for(let k=0;k<3;k++)activity[3*i+k]+=intensity[k]*fill;
    }
  }
  for(let i=0;i<activity.length;i++)activity[i]/=mass[Math.floor(i/3)];
  for(let i=0;i<count;i++)for(let k=0;k<9;k++)
    fields[Math.floor(k/3)][3*i+k%3]+=glide[9*i+k]/mass[i];
  return {index,fields,activity,compliance};
}

export function buildEmblem(mesh) {
  const mask=armourMask(),sections=sectionMap(mesh);
  const bundles=tracts.flatMap((lines,g)=>lines.map(line=>bundle(line,g,sections)));
  return {mask,...volume(sections,mask,bundles)};
}

// Transfer the continuous volume to the two triangle meshes. A quadratic
// kernel follows the deformed interior through all three coordinates. Its
// normalized support avoids a sudden loss of motion on the free surface.
function displacements({index,fields,activity,compliance}) {
  const map=new Int32Array(32*sheet).fill(-2);
  for(const [id,i] of index)map[id+12*sheet]=i;
  function axis(x) {
    const i=Math.round(x),t=x-i;
    return [i-1,.5*(.5-t)**2,.75-t*t,.5*(.5+t)**2];
  }
  const out=new Float64Array(15);
  return (x,y,z)=>{
    const ix=axis((x+1024)/h),iy=axis((y+1024)/h),iz=axis(z/h+12);
    out.fill(0);
    let mass=0;
    for(let k=0;k<3;k++)for(let j=0;j<3;j++) {
      const row=(iz[0]+k)*sheet+(iy[0]+j)*stride+ix[0];
      const weight=iz[k+1]*iy[j+1];
      for(let i=0;i<3;i++) {
        const node=map[row+i];
        if(node===-2)continue;
        const w=weight*ix[i+1];
        mass+=w;
        if(node===-1)continue;
        for(let k=0;k<3;k++) {
          out[9+k]+=w*activity[3*node+k];
          out[12+k]+=w*compliance[3*node+k];
        }
        for(let mode=0;mode<3;mode++)for(let a=0;a<3;a++)
          out[3*mode+a]+=w*fields[mode][3*node+a];
      }
    }
    if(mass>1e-8)for(let k=0;k<out.length;k++)out[k]/=mass;
    return out;
  };
}

// Cancel the residual change in enclosed volume after transferring
// the interior solution onto the detailed surface. Evaluate the volume
// gradient midway through the coupled stroke; use the unit pressure
// response, which is zero on metal, as the direction of correction.
function balance(p,faces,active,fields,compliance) {
  const xyz=new Float64Array(3*active.length);
  const flux=new Float64Array(4),modes=[...fields,compliance];
  for(let i=0;i<active.length;i++)for(let k=0;k<3;k++) {
    const j=5*i+k;
    xyz[3*i+k]=p[8*i+k]/32+.36*(fields[0][j]+fields[1][j]+fields[2][j]);
  }
  for(let i=0;i<faces.length;i+=3) {
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    if(!active[a]&&!active[b]&&!active[c])continue;
    const u=3*a,v=3*b,w=3*c;
    const x=xyz[v]-xyz[u],y=xyz[v+1]-xyz[u+1],z=xyz[v+2]-xyz[u+2];
    const X=xyz[w]-xyz[u],Y=xyz[w+1]-xyz[u+1],Z=xyz[w+2]-xyz[u+2];
    const nx=y*Z-z*Y,ny=z*X-x*Z,nz=x*Y-y*X;
    for(let k=0;k<4;k++) {
      const f=modes[k];
      flux[k]+=nx*(f[5*a]+f[5*b]+f[5*c])+ny*(f[5*a+1]+f[5*b+1]+f[5*c+1])
        +nz*(f[5*a+2]+f[5*b+2]+f[5*c+2]);
    }
  }
  for(let k=0;k<3;k++) {
    const stress=flux[k]/flux[3];
    for(let i=0;i<active.length;i++)for(let j=5*i;j<5*i+3;j++)fields[k][j]-=stress*compliance[j];
  }
}

// A thin facet can cross the edge of a rigid socket. Bound displacement
// across both the longest edge and its altitude. Bound the sum over the
// modes so that intermediate combinations of activation remain valid.
function limitStrain(p,faces,active,fields) {
  const rows=new Float64Array(faces.length*2);
  let end=0;
  const touched=new Uint16Array(active.length).fill(1);
  const distance=(a,b)=>Math.hypot(p[8*a]-p[8*b],p[8*a+1]-p[8*b+1],p[8*a+2]-p[8*b+2])/32;
  function strain(a,b,c,t) {
    let s=0;
    for(let i=0;i<3;i++) {
      const f=fields[i];
      const x=f[c]-mix(f[a],f[b],t),y=f[c+1]-mix(f[a+1],f[b+1],t),z=f[c+2]-mix(f[a+2],f[b+2],t);
      s+=Math.sqrt(x*x+y*y+z*z);
    }
    return s;
  }
  // Revisit all neighbours of a corrected facet, including ones whose
  // original deformation was safe. This matters along thin membranes.
  function project(a,b,c,t,h,stamp) {
    const u=a*5,v=b*5,w=c*5;
    const s=strain(u,v,w,t);
    if(s<=.47*h)return 0;
    const mass=active[a]*(1-t)**2+active[b]*t*t+active[c];
    if(!mass)return 0;
    const corr=(1-.448*h/s)/mass;
    for(const f of fields)for(let k=0;k<3;k++) {
      const delta=corr*(f[w+k]-mix(f[u+k],f[v+k],t));
      if(active[a])f[u+k]+=delta*(1-t);
      if(active[b])f[v+k]+=delta*t;
      if(active[c])f[w+k]-=delta;
    }
    touched[a]=touched[b]=touched[c]=stamp;
    return 1;
  }
  for(let i=0;i<faces.length;i+=3) {
    let a=faces[i],b=faces[i+1],c=faces[i+2];
    if(!(active[a]||active[b]||active[c]))continue;
    const ab=distance(a,b),bc=distance(b,c),ca=distance(c,a);
    if(bc>=ab && bc>=ca)[a,b,c]=[b,c,a];
    else if(ca>=ab && ca>=bc)[a,b,c]=[c,a,b];
    const len=Math.max(ab,bc,ca),ac2=distance(a,c)**2;
    const t=(ac2+len*len-distance(b,c)**2)/(2*len*len);
    const h=Math.sqrt(Math.max(0,ac2-(t*len)**2));
    rows[end++]=a;rows[end++]=b;rows[end++]=c;
    rows[end++]=len;rows[end++]=t;rows[end++]=h;
  }
  // A few nearly collinear faces are thinner than the signed offset
  // encoding. Give their three corners one common translation, then
  // propagate that correction to the neighbouring full-size faces.
  const slivers=[];
  for(let j=0;j<end;j+=6)if(rows[j+5]<.0075)slivers.push([rows[j],rows[j+1],rows[j+2]]);
  for(let step=1;step<=420;step++) {
    let count=0;
    for(let i=0;i<end;i+=6) {
      const a=rows[i],b=rows[i+1],c=rows[i+2];
      if(touched[a]<step && touched[b]<step && touched[c]<step)continue;
      count+=project(a,a,b,0,rows[i+3],step+1);
      count+=project(a,b,c,rows[i+4],rows[i+5],step+1);
    }
    for(const [a,b,c] of slivers) {
      if(touched[a]<step && touched[b]<step && touched[c]<step)continue;
      let drift=0;
      for(const f of fields)for(let k=0;k<3;k++) {
        const u=5*a+k,v=5*b+k,w=5*c+k;
        const mean=active[a]&&active[b]&&active[c] ? (f[u]+f[v]+f[w])/3 : 0;
        drift=Math.max(drift,Math.abs(f[u]-mean),Math.abs(f[v]-mean),Math.abs(f[w]-mean));
        f[u]=f[v]=f[w]=mean;
      }
      if(drift>1e-7) {
        touched[a]=touched[b]=touched[c]=step+1;
        count++;
      }
    }
    if(count===0)break;
  }
}

function clearance(mask) {
  const gap=Float32Array.from(mask,m=>m?0:225);
  for(const step of [1,-1]) {
    const d=2048*step;
    for(let y=1;y<2047;y++)for(let x=1;x<2047;x++) {
      const k=step>0 ? y*2048+x : gap.length-1-y*2048-x;
      gap[k]=Math.min(gap[k],gap[k-d]+1,gap[k-step]+1,gap[k-d-step]+1.4142,gap[k-d+step]+1.4142);
    }
  }
  return gap;
}

export function deformEmblem(mesh,volume,pinSteel) {
  const p=new Int16Array(mesh.points.buffer),faces=new Uint32Array(mesh.faces.buffer);
  const n=p.length/8,active=new Uint8Array(n),fields=[0,1,2].map(()=>new Float64Array(n*5));
  const correction=new Float64Array(n*5);
  const space=clearance(volume.mask);
  const sample=displacements(volume);
  for(let i=0;i<n;i++) {
    if(mesh.points[16*i+14] || mesh.points[16*i+15])continue;
    const x=p[8*i]/32,y=p[8*i+1]/32,z=p[8*i+2]/32;
    const u=x+1023.5,v=1023.5-y;
    const j=Math.floor(v)*2048+Math.floor(u),a=u%1,b=v%1;
    const distance=mix(mix(space[j],space[j+1],a),mix(space[j+2048],space[j+2049],a),b);
    if(distance<=4)continue;
    const modes=sample(x,y,z);
    let travel=0;
    for(let m=0;m<9;m+=3)travel+=Math.hypot(modes[m],modes[m+1],modes[m+2]);
    const strength=smooth((distance-4)/25)*(1+(travel/(.4*(distance-4)))**4)**(-.25);
    active[i]=1;
    for(let k=0;k<3;k++) {
      for(let a=0;a<3;a++)fields[k][i*5+a]=strength*modes[3*k+a];
      fields[k][i*5+4]=strength*modes[9+k];
      correction[i*5+k]=strength*modes[12+k];
    }
  }
  pinSteel(p,faces,volume.mask,active,[...fields,correction]);
  balance(p,faces,active,fields,correction);
  limitStrain(p,faces,active,fields);
  return {active,fields};
}
