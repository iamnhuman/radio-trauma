import {outlets} from './outlets.mjs';

// Sphere meridians are deformed in the vertex shader. Two shared poles
// keep the surface closed, even when the neck contracts to a fine point.
export function dropMesh(sides=24,rows=24) {
  const positions=[0,1,0], indices=[];
  const bottom=1+(rows-1)*sides;
  for(let i=1;i<rows;i++) {
    const t=i*Math.PI/rows;
    for(let j=0;j<sides;j++) {
      const a=j*2*Math.PI/sides;
      positions.push(Math.cos(a)*Math.sin(t),Math.cos(t),Math.sin(a)*Math.sin(t));
      const first=1+(i-1)*sides, v=first+j, next=first+(j+1)%sides;
      if(i===1)indices.push(0,next,v);
      if(i===rows-1)indices.push(v,next,bottom);
      else indices.push(v,next,next+sides,v,next+sides,v+sides);
    }
  }
  positions.push(0,-1,0);
  return {positions:new Float32Array(positions),indices:new Uint16Array(indices)};
}

// Lengths are measured in source pixels. Y points up and Z faces the camera.
// The release clock for each strand is independent of camera motion and FPS.
const gravity=1760;
const randomAt=n=>{
  const v=Math.sin(15.673*n+3.18)*12541.431;
  return v-Math.floor(v);
};
const ease=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
export function dropSources() {
  return outlets.map(([x,y,z,bulb,gap=Infinity,nx=0,ny=1,nz=0],i)=>{
    const norm=Math.hypot(nx,ny,nz);
    const featured=y>=600 && y<=1560 && bulb>=4;
    const period=(featured?5.45:7.4)+randomAt(i+42)*2.85;
    // A low-discrepancy phase offsets neighbours on the same letter.
    const phase=((.61803398875*i+.21)%1)*period;
    const radius=Math.min((2.8+1.21*bulb)*(featured?1.1:1),gap*.148);
    return {x:x-1023.5,y:1023.5-y,z,bulb,gap,nx:nx/norm,ny:ny/norm,nz:nz/norm,
      period,phase,radius,duration:1.26+randomAt(i+11)*.65,id:i};
  });
}

// Use the same clock and flight equation for the transient volume and the
// permanent film. An impact between rendered frames must still be counted.
function release(s,cycle) {
  const seed=cycle*67+s.id;
  const at=cycle*s.period-s.phase+2.2+.42*(randomAt(seed+7)-.5);
  const r=s.radius*(.88+.19*randomAt(seed+91));
  const overlap=Math.min(.72*s.bulb,r*.55);
  const length=r*(1.9+1.23*randomAt(seed+57));
  const speed=(length+.22*r)*5/s.duration;
  return {at,r,overlap,length,speed,seed,start:1.22*r+length-overlap};
}
function flight(gap,r,start,speed) {
  return (Math.sqrt(speed*speed+2*gravity*(gap-r-start))-speed)/gravity;
}
export function latestHit(s,time) {
  function hit(cycle) {
    const {at,r,start,speed}=release(s,cycle);
    return {cycle,at:at+flight(s.gap,r,start,speed)};
  }
  const current=hit(Math.floor((time+s.phase)/s.period));
  return current.at<=time?current:hit(current.cycle-1);
}

// Each release can yield a bead, a satellite and a receding meniscus.
// Ten floats per instance: centre, radius, height, neck, pinch, contact axis.
export class Drops {
  constructor(sources=dropSources()) {
    this.sources=sources;
    this.data=new Float32Array(sources.length*3*10);
  }
  count=0;

  bead(x,y,z,r,h,tail=0,pinch=0,nx=0,ny=1,nz=0) {
    if(r<.12 || h<.08)return;
    const a=this.data, i=this.count++*10;
    a[i]=x; a[i+1]=y; a[i+2]=z;
    a[i+3]=r; a[i+4]=h; a[i+5]=tail; a[i+6]=pinch;
    a[i+7]=nx; a[i+8]=ny; a[i+9]=nz;
  }

  // The bead flattens into a film painted directly on the receiving mesh.
  impact(s,t,r) {
    const {x,y,z,gap,nx,ny,nz}=s;
    const spread=1-Math.exp(-25*t);
    const wet=1-ease((t-.17)/.73);
    const h=r*(1-.84*spread)*wet;
    const offset=h*(.93-.74*spread)*spread;
    const slide=r*ease(t/.84)*.61;
    this.bead(x+nx*(offset+ny*slide),y-gap+ny*offset-(1-ny*ny)*slide+r*(1-spread),
      z+nz*(offset+ny*slide),r*(1+.78*spread)*Math.sqrt(wet),h,0,0,nx,ny,nz);
  }

  fall(s,t,r,start,speed,tail=0) {
    const distance=start+t*(speed+.5*gravity*t);
    if(distance>=s.gap-r) {
      const hit=flight(s.gap,r,start,speed);
      if(t<hit+.9)this.impact(s,t-hit,r);
      return;
    }
    // Let the last trace leave tall portrait frames, even when zoomed out.
    const y=s.y-distance;
    if(y<-3900)return;
    r*=ease((y+3900)/420);
    const retract=Math.exp(-23*t);
    const wobble=.22*Math.cos(38*t)*Math.exp(-7*t);
    const stretch=1+wobble+.47*ease((speed+gravity*t)/2100);
    this.bead(s.x,y,s.z,r/Math.sqrt(stretch),r*stretch,tail*retract,
      tail?retract:0);
  }

  sample(time) {
    this.count=0;
    for(const s of this.sources) {
      const {at,r,overlap,length,speed,start,seed}=release(s,Math.floor((time+s.phase)/s.period));
      const age=time-at;
      if(age < -s.duration || age>2.58)continue;
      if(age<0) {
        const u=1+age/s.duration;
        const fill=1-(1-u)**2;
        const strain=u**5;
        const h=r*fill*(1+.22*strain), tail=length*strain;
        this.bead(s.x,s.y+overlap-h-tail,s.z,r*fill/Math.sqrt(1+.22*strain),h,
          tail,ease((u-.59)/.41));
        continue;
      }
      // Match the velocity of the stretching liquid at pinch-off.
      this.fall(s,age,r,start,speed,length);
      if(age<.18) {
        const recoil=1-ease(age/.18);
        this.bead(s.x,s.y+overlap*.4,s.z,s.bulb*.62*recoil,s.bulb*1.1*recoil);
      }
      if(r>7 && randomAt(seed+25)>.42) {
        const small=r*(.21+.15*randomAt(seed+81))*ease(age/.04);
        this.fall(s,age,small,r*.64,speed*.42);
      }
    }
    return this.count;
  }
}
