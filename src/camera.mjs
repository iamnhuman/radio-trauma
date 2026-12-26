const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
const tilt = a => clamp(a,-Math.PI*.49,Math.PI*.49);
const turn = 2*Math.PI;

function pose(yaw,pitch) {
  const cy=Math.cos(yaw), sy=Math.sin(yaw), cp=Math.cos(pitch), sp=Math.sin(pitch);
  const t=clamp((1-cy*cp)/.36,0,1);
  return {cy,sy,cp,sp,lens:.176*t*t*(3-2*t)};
}

export function projectPoint(point,state) {
  const {cy,sy,cp,sp,lens}=pose(state.yaw,state.pitch);
  const [x,y,z]=point;
  const h=cy*z-sy*x;
  const w=1-lens*(sp*y+cp*h);
  return [(cy*x+sy*z)/w,(cp*y-sp*h)/w];
}

// When examining one spike, orbit around that surface instead of the centre
// of the whole group. Pick once at the beginning of a close-up gesture.
function nearest(points,state) {
  const {cy,sy,cp,sp,lens}=pose(state.yaw,state.pitch);
  let distance=Infinity, offset=0;
  const x=state.x/state.zoom, y=state.y/state.zoom;
  for(let i=0;i<points.length;i+=8) {
    const a=points[i]/32768, b=points[i+1]/32768, c=points[i+2]/32768;
    const h=cy*c-sy*a, depth=sp*b+cp*h;
    const w=1-lens*depth;
    const dx=x+(cy*a+sy*c)/w, dy=y+(cp*b-sp*h)/w;
    // Prefer the nearest visible surface over the back of the same casting.
    const score=dx*dx+dy*dy-.0011*depth;
    if(score<distance) {
      distance=score;
      offset=i;
    }
  }
  return [points[offset]/32768,points[offset+1]/32768,points[offset+2]/32768];
}

export function viewFor(envelope, state, width, height) {
  const {yaw,pitch,zoom,x,y}=state;
  const {cy,sy,cp,sp,lens}=pose(yaw,pitch);
  const sx=Math.min(1,height/width), syView=Math.min(1,width/height);
  let extent=0;
  for(let i=0; i<envelope.length; i+=3) {
    const a=envelope[i], b=envelope[i+1], c=envelope[i+2];
    const z=cy*c-sy*a;
    const px=(cy*a+sy*c)*sx, py=(cp*b-sp*z)*syView;
    extent=Math.max(extent,Math.max(Math.abs(px),Math.abs(py))/(1-lens*(sp*b+cp*z)));
  }
  // No zoom breathing near the front. Only retreat for very oblique views.
  const room=Math.min(1,.957/Math.max(.01,extent));
  const fit=room+(1-room)*clamp((zoom-1)*2.5,0,1);
  return [sx*fit*zoom, syView*fit*zoom, sx*x, syView*y];
}

export class Camera {
  constructor(reduced=false) {
    this.reduced=reduced;
    this.state={yaw:0,pitch:0,x:0,y:0,zoom:1,chrome:0};
    this.target={...this.state};
    this.playing=!reduced;
    this.dripping=true;
    this.horseMoving=true;
    this.toyotaPulsing=true;
    this.elapsed=0;
    this.vx=0;
    this.vy=0;
    this.pivot=null;
  }
  setModel(mesh,view) {
    this.points=new Int16Array(mesh.points.buffer);
    this.pivot=null;
    this.elapsed=this.vx=this.vy=0;
    this.state={yaw:0,pitch:0,x:0,y:0,zoom:1,...view,chrome:this.target.chrome};
    this.target={...this.state};
    if(this.playing)this.selectPivot();
  }
  selectPivot() {
    if(!this.pivot && this.points && this.state.zoom>=1.4) {
      this.pivot=nearest(this.points,this.state);
    }
  }
  play(enabled) {
    if (this.playing === enabled) return;
    this.playing=enabled;
    this.elapsed=0;
    this.target={...this.state,chrome:this.target.chrome};
    this.vx=this.vy=0;
    if(enabled)this.selectPivot();
  }
  stop() {
    this.play(false);
    this.vx=this.vy=0;
  }
  home() {
    this.stop();
    this.pivot=null;
    // Follow the shorter arc back to the photograph, even after several turns.
    this.state.yaw-=Math.round(this.state.yaw/turn)*turn;
    Object.assign(this.target,{yaw:0,pitch:0,zoom:1,x:0,y:0});
  }
  rotate(dx,dy) {
    this.stop();
    this.selectPivot();
    this.target.yaw+=dx;
    this.target.pitch=tilt(this.target.pitch+dy);
  }
  momentum(dx,dy) {
    if (this.reduced) return;
    this.vx=clamp(dx,-4.2,4.2);
    this.vy=clamp(dy,-2,2);
  }
  pan(dx,dy) {
    this.stop();
    this.pivot=null;
    this.target.x+=dx;
    this.target.y+=dy;
    this.constrain();
  }
  constrain() {
    const s=this.target;
    // Leave part of the sculpture in reach even at the maximum magnification.
    const maxX=s.zoom*(.23+.63*Math.abs(Math.cos(s.yaw)))+.24;
    const maxY=s.zoom*(.24+.64*Math.abs(Math.cos(s.pitch)))+.23;
    s.x=clamp(s.x,-maxX,maxX);
    s.y=clamp(s.y,-maxY,maxY);
  }
  zoomTo(value,px=0,py=0,center=false) {
    this.stop();
    this.pivot=null;
    const s=this.target;
    const next=clamp(value,.64,5.5);
    const ratio=next/s.zoom;
    s.x=(center ? 0 : px)-(px-s.x)*ratio;
    s.y=(center ? 0 : py)-(py-s.y)*ratio;
    s.zoom=next;
    if(!center && next<=1 && ratio<1) {
      s.x=s.y=0;
    }
    this.constrain();
  }
  step(dt) {
    const s=this.state, t=this.target;
    const before=this.pivot && projectPoint(this.pivot,s);
    const k=this.reduced ? 1 : 1-Math.exp(-dt*16);
    let moving=this.playing;
    if (this.playing) {
      this.elapsed+=dt;
      const a=this.elapsed;
      const fade=1-Math.exp(-a*1.75);
      s.yaw=t.yaw+.284*Math.sin(a*.337)*fade;
      s.pitch=tilt(t.pitch+.061*Math.sin(a*.479)*fade);
    } else if (Math.abs(this.vx)+Math.abs(this.vy)>.002) {
      const decay=Math.exp(-dt*5.25);
      t.yaw+=this.vx*(1-decay)/5.25;
      t.pitch=tilt(t.pitch+this.vy*(1-decay)/5.25);
      this.vx*=decay;
      this.vy*=decay;
      moving=true;
    }
    for(const key of ['yaw','pitch','zoom','x','y','chrome']) {
      if (this.playing && (key==='yaw'||key==='pitch')) continue;
      s[key]+=(t[key]-s[key])*k;
      if (Math.abs(t[key]-s[key])<.000015) s[key]=t[key];
      else moving=true;
    }
    if(this.pivot) {
      const after=projectPoint(this.pivot,s);
      const dx=before[0]-after[0], dy=before[1]-after[1];
      s.x+=s.zoom*dx;
      s.y+=s.zoom*dy;
      t.x+=t.zoom*dx;
      t.y+=t.zoom*dy;
    }
    return moving;
  }
}
