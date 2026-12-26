// Integrate gravity in the tangent plane, re-projecting each short step on
// the receiving solid. The resulting polyline is independent of the camera.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const norm=a=>Math.sqrt(dot(a,a));
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const add=(a,b,t)=>[a[0]+t*b[0],a[1]+t*b[1],a[2]+t*b[2]];
const unit=a=>a.map(x=>x/Math.max(.0001,norm(a)));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

// Orthogonal projection onto a triangle or the nearest of its three edges.
function closest(point,a,b,c) {
  const ab=sub(b,a),ac=sub(c,a),ap=sub(point,a);
  const d1=dot(ab,ap),d2=dot(ac,ap);
  if(d1<=0 && d2<=0)return [0,0];
  const bp=sub(point,b),d3=dot(ab,bp),d4=dot(ac,bp);
  if(d3>=0 && d4<=d3)return [1,0];
  const vc=d1*d4-d3*d2;
  if(vc<=0 && d1>=0 && d3<=0)return [d1/(d1-d3),0];
  const cp=sub(point,c),d5=dot(ab,cp),d6=dot(ac,cp);
  if(d6>=0 && d5<=d6)return [0,1];
  const vb=d5*d2-d1*d6;
  if(vb<=0 && d2>=0 && d6<=0)return [0,d2/(d2-d6)];
  const va=d3*d6-d5*d4;
  if(va<=0 && d4>=d3 && d5>=d6) {
    const t=(d4-d3)/(d4-d3+d5-d6);
    return [1-t,t];
  }
  return [vb/(va+vb+vc),vc/(va+vb+vc)];
}

function nearby(xyz,bytes,indices,part,origin) {
  const field=new Map();
  const vertex=i=>[xyz[i]/32,xyz[i+1]/32,xyz[i+2]/32];
  const normal=i=>[xyz[i+3]/32767,xyz[i+4]/32767,xyz[i+5]/32767];
  const cell=(x,y,z)=>x*65536+y*256+z;
  const bin=x=>Math.floor(x/12);
  const [ox,oy,oz]=origin.map(x=>x*32);
  for(let i=0;i<indices.length;i+=3) {
    const a=indices[i]*8;
    if(bytes[2*a+14]!==part || bytes[2*a+15] || Math.abs(xyz[a]-ox)>6600 ||
       xyz[a+1]>oy+1100 || xyz[a+1]<oy-6800 || Math.abs(xyz[a+2]-oz)>6600)continue;
    const b=indices[i+1]*8, c=indices[i+2]*8;
    const p=vertex(a),q=vertex(b),r=vertex(c);
    const face=[p,q,r,normal(a),normal(b),normal(c)];
    const lo=p.map((v,j)=>bin(Math.min(v,q[j],r[j])-4));
    const hi=p.map((v,j)=>bin(Math.max(v,q[j],r[j])+4));
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++) {
      const key=cell(x,y,z);
      if(!field.has(key))field.set(key,[]);
      field.get(key).push(face);
    }
  }
  return (p,n)=>{
    let result,best=3.5;
    for(const [a,b,c,na,nb,nc] of field.get(cell(...p.map(bin))) || []) {
      const [u,v]=closest(p,a,b,c);
      const interpolate=(l,m,h)=>l.map((k,j)=>(1-u-v)*k+m[j]*u+h[j]*v);
      const q=interpolate(a,b,c);
      const d=norm(sub(p,q));
      if(d>=best)continue;
      const axis=unit(interpolate(na,nb,nc));
      if(dot(n,axis)<.24)continue;
      best=d;
      result={q,axis};
    }
    return result;
  };
}

export function runoff(xyz,bytes,indices,part,row,id) {
  const [x,y,z,bulb,gap,...n0]=row;
  let p=[x-1023.5,1023.5-y-gap,z], n=unit(n0);
  const project=nearby(xyz,bytes,indices,part,p);
  const path=[[...p,0]];
  const reach=Math.min(178,Math.max(26,gap*.86),bulb*(part>=14?23:13)+9*(id%4));
  const forward=[0,-1,0];
  let velocity=[0,0,0],length=0;
  for(let j=0;j<140 && length<reach;j++) {
    const down=add(forward,n,-dot(forward,n));
    const lateral=unit(cross(n,forward));
    const waves=.12*Math.sin(id+length*.09)+.09*Math.cos(length*.21+id*3);
    let steer=add(add(down,lateral,waves),velocity,.94);
    if(n[1]>.7)steer[2]+=(n0[2]<0?-.17:.17);
    velocity=unit(add(steer,n,-dot(n,steer)));
    const step=project(add(p,velocity,1.6),n);
    if(!step || step.q[1]>p[1]+.22)break;
    const d=norm(sub(step.q,p));
    if(d<.28)break;
    length+=d;
    p=step.q;
    n=unit(add(n,step.axis,1.5));
    if(length-path.at(-1)[3]>=reach/22)path.push([...p,length]);
  }
  if(length-path.at(-1)[3]>.1)path.push([...p,length]);
  return [id,part,...path.slice(0,24).flat().map(x=>Math.round(x*100)/100)];
}
