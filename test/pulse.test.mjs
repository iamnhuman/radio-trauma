import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EmblemPulse,pulseAnchor,attachment,TissuePulse} from '../src/pulse.mjs';
import {unpack} from '../src/geometry.mjs';
import {Strands} from '../src/strands.mjs';
import {BloodFilm} from '../src/stains.mjs';
import {Drops,release,latestHit} from '../src/drops.mjs';
import {inLetter,wordLetter,steelMap,steelThreshold} from '../tools/muscle-guides.mjs';

const offset=(mesh,pose,x,y,z)=>pulseAnchor(attachment(mesh,x,y,z))(pose,[]).slice(0,3);
const close=(a,b,tol=.002)=>assert.ok(Math.abs(a-b)<tol,a+' ≠ '+b);

test('Toyota recruits the upright, sling and outer cuff in a smooth double beat',()=>{
  const rig=new EmblemPulse();
  const frames=Array.from({length:121},(_,i)=>rig.sample(i/120).slice());
  assert.deepEqual(Array.from(frames[0]),[0,0,0]);
  assert.ok(rig.sample(.225,1).every(v=>v===0));
  const times=[];
  for(let i=0;i<3;i++) {
    const values=frames.map(w=>w[i]);
    const maxima=peaks(values);
    assert.equal(maxima.length,2);
    const [a,b]=maxima;
    assert.ok(values[a]>.89 && values[b]>values[a]*.55 && values[b]<values[a]*.82);
    assert.ok(Math.min(...values)<-.035);
    times.push(a/120);
  }
  assert.ok(times[0]<.19 && times[2]>.27);
  assert.ok(times[1]-times[0]>.04 && times[2]-times[1]>.04);
  assert.deepEqual(rig.sample(.225),new EmblemPulse().sample(.225));
});

test('heartbeat timing is continuous and independent of frame rate',()=>{
  const rig=new EmblemPulse();
  const previous=rig.sample(0).slice();
  for(let i=1;i<=1440;i++) {
    const current=rig.sample(i/120);
    for(let j=0;j<3;j++) {
      assert.ok(current[j]>=-.06 && current[j]<1.08);
      assert.ok(Math.abs(current[j]-previous[j])<.09);
    }
    previous.set(current);
  }
  const other=new EmblemPulse();
  for(let i=0;i<69;i++)other.sample(i/30);
  assert.deepEqual(rig.sample(2.33),other.sample(2.33));
});

test('drops track the moving oval and land on the correct band or fixed letter',async()=>{
  const bytes=readFileSync('assets/toyota/light.bin');
  const mesh=await unpack(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const {sources,channels}=new BloodFilm(null,true);
  const strands=new Strands(mesh,sources,channels,true),rig=new EmblemPulse();
  let ring=0,word=0,between=0;
  for(const {source,part,path} of channels) {
    const {root,part:origin}=strands.profiles[source.id];
    if(part===0)ring++;else if(origin===0)between++;else word++;
    const drops=new Drops([source]);
    const {at}=release(source,1);
    const hit=latestHit(source,at+1);
    strands.pose=rig.sample(.34);
    const launch=origin===0?offset(mesh,strands.pose,root.x,root.y,root.z):[0,0,0];
    assert.equal(drops.sample(at,strands),1);
    for(let j=0;j<3;j++)close(drops.anchors[j],launch[j]);
    for(const age of [0,.13,.27]) {
      strands.pose=rig.sample(.34+hit.at+age-at);
      assert.ok(drops.sample(hit.at+age,strands)>0);
      const contact=part===0?offset(mesh,strands.pose,...path.slice(0,3)):[0,0,0];
      for(let j=0;j<3;j++)close(drops.anchors[j],contact[j],.01);
    }
  }
  assert.equal(ring,8);
  assert.equal(between,7);
  assert.equal(word,6);
});

// The three pose weights add up to the contraction at a fibre end.
// A difference between the last two gives its direction of twist.
const force=(w,j)=>w[j]+w[j+1]+w[j+2];
const peaks=values=>values.flatMap((x,i)=>x>values[i-1] && x>values[i+1]?[i]:[]);

test('all six Toyota letters follow the two beats of the emblem, centre first',()=>{
  const rig=new TissuePulse(true),oval=new EmblemPulse();
  const frames=Array.from({length:121},(_,i)=>rig.sample(i/120).slice());
  const centre=frames.map((_,i)=>oval.sample(i/120)[0]);
  const [first,second]=peaks(centre);
  const times=[];
  for(let j=0;j<48;j+=8) {
    const values=frames.map(w=>(force(w,j)+force(w,j+4))*.5);
    const maxima=peaks(values);
    assert.equal(maxima.length,2);
    const [a,b]=maxima;
    assert.ok(a>first && a-first<28);
    close(b-a,second-first,3);
    assert.ok(values[a]>.9 && values[b]>.55*values[a] && values[b]<.8*values[a]);
    assert.ok(Math.min(...values)<-.03);
    times.push(a);
  }
  assert.ok(times[0]>times[1] && times[1]>times[2]);
  assert.ok(times[3]<times[4] && times[4]<times[5]);
});

for(const toyota of [false,true])test((toyota?'Toyota':'RadioTrauma')+' varies muscle recruitment smoothly on every letter',()=>{
  const rig=new TissuePulse(toyota);
  const frames=Array.from({length:1440},(_,i)=>rig.sample(i/120).slice());
  assert.equal(frames[0].length,(toyota?6:11)*8);
  assert.ok(frames[0].every(v=>v===0));
  for(let j=0;j<frames[0].length;j+=8) {
    const twist=frames.map(w=>w[j+1]-w[j+2]);
    assert.ok(Math.min(...twist)<-.4 && Math.max(...twist)>.4);
    const values=frames.map(w=>(force(w,j)+force(w,j+4))*.5);
    assert.ok(Math.max(...values)>.8);
    assert.ok(frames.some(w=>Math.abs(force(w,j)-force(w,j+4))>.1));
    if(!toyota) {
      const times=peaks(values).slice(1);
      const periods=times.slice(1).map((t,i)=>t-times[i]);
      assert.ok(times.length>=5 && Math.max(...periods)-Math.min(...periods)>12);
    }
    for(let i=1;i<frames.length;i++)for(let k=j;k<j+8;k++) {
      if(!(Math.abs(frames[i][k]-frames[i-1][k])<(toyota ? .09:.06)))
        assert.fail('discontinuity in letter '+(j/8)+' at frame '+i);
    }
  }
  assert.deepEqual(rig.sample(2.33),new TissuePulse(toyota).sample(2.33));
});

// Compare actual 3D cross sections. The two ends of a contracting
// fibre travel towards one another, its front and back move apart.
function checkBelly(points,motion,toyota) {
  function section(u,v) {
    const scale=toyota?2048/1920:1;
    const x=(u+.5)*scale-1024,y=1024-(v+.5)*scale;
    let front=-Infinity,back=Infinity,high,low;
    for(let j=0;j<points.length/8;j++) {
      if(motion[18*j+3]<=0 || (points[8*j]/32-x)**2+(points[8*j+1]/32-y)**2>144)continue;
      const z=points[8*j+2];
      if(z>front){front=z;high=j;}
      if(z<back){back=z;low=j;}
    }
    assert.ok(front>back);
    return [motion[18*high+1]/512,motion[18*high+2]/512,motion[18*low+2]/512];
  }
  const [top,mid,bottom]=toyota?[[1005,1384],[979,1440],[1012,1520]]:[[1026,380],[1026,420],[1031,500]];
  assert.ok(section(...top)[0]<-1);
  assert.ok(section(...bottom)[0]>1);
  const [,outward,inward]=section(...mid);
  assert.ok(outward>2 && inward< -2,'the belly gains real depth');
}

function area(points,motion,a,b,c,pose=-1) {
  const shift=(v,k)=>pose<0?0:motion[18*v+6*pose+k];
  const vec=(v,k)=>(points[8*v+k]-points[8*a+k])*16+shift(v,k)-shift(a,k);
  const x=vec(b,0),y=vec(b,1),z=vec(b,2),X=vec(c,0),Y=vec(c,1),Z=vec(c,2);
  return [y*Z-z*Y,z*X-x*Z,x*Y-y*X];
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

for(const [name,toyota] of [['RadioTrauma',false],['Toyota',true]])for(const tier of ['fine','light']) {
  const bytes=readFileSync('assets/'+(toyota?'toyota/':'')+tier+'.bin');
  const decoded=unpack(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  test(name+' '+tier+' moves the separate fibres, with rigid trim, webs and pendants',async()=>{
    const mesh=await decoded;
    const p=new Int16Array(mesh.points.buffer),m=new Int16Array(mesh.muscles.buffer);
    assert.equal(m.length,p.length/8*18);
    const letters=Array.from({length:toyota?6:11},()=>({count:0,travel:0,depth:0,twist:0,normals:0}));
    for(let i=0;i<p.length/8;i++) {
      const part=mesh.points[16*i+14],j=18*i,code=m[j+3];
      if(toyota && part===0)continue;
      if(!code) {
        for(let k=j;k<j+18;k++)if(m[k])assert.fail('nonzero rigid offset');
        continue;
      }
      assert.ok(part<11 && !mesh.points[16*i+15]);
      const x=p[8*i]/32,y=p[8*i+1]/32;
      const id=toyota?wordLetter(x,y):part;
      if(toyota)assert.ok(part===1 && id>=0);
      else assert.ok(inLetter(part,x,y));
      assert.equal(code,id+1);
      assert.ok(m[j+9]>=0);
      const l=letters[id];
      l.count++;
      l.travel=Math.max(l.travel,Math.hypot(m[j],m[j+1])/512);
      l.depth=Math.max(l.depth,Math.abs(m[j+2])/512);
      l.twist=Math.max(l.twist,Math.hypot(m[j+6]-m[j+12],m[j+7]-m[j+13],m[j+8]-m[j+14])/512);
      if(m[j+4] || mesh.muscles[36*i+10])l.normals++;
    }
    for(const l of letters) {
      assert.ok(l.count>100 && l.normals>.6*l.count);
      assert.ok(l.travel>5 && l.travel<26 && l.depth>1.5 && l.twist>5);
    }
    checkBelly(p,m,toyota);
  });

  test(name+' '+tier+' keeps every letter moving in front view after startup',async()=>{
    const mesh=await decoded;
    const p=new Int16Array(mesh.points.buffer),m=new Int16Array(mesh.muscles.buffer);
    const rig=new TissuePulse(toyota);
    const frames=Array.from({length:60},(_,i)=>rig.sample(1+i/12).slice());
    const letters=Array.from({length:toyota?6:11},()=>({front:0,moving:0}));
    // Evaluate the actual blend at each front-facing muscle vertex.
    // A strong signal by itself can still cancel out in the projection.
    for(let i=0;i<p.length/8;i++) {
      const j=18*i,id=m[j+3]-1;
      if(id<0 || p[8*i+5]<8192)continue;
      const k=8*id,t=m[j+9]/32767;
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      for(const w of frames) {
        const a=w[k]*(1-t)+w[k+4]*t,b=w[k+1]*(1-t)+w[k+5]*t,c=w[k+2]*(1-t)+w[k+6]*t;
        const x=m[j]*a+m[j+6]*b+m[j+12]*c,y=m[j+1]*a+m[j+7]*b+m[j+13]*c;
        x0=Math.min(x0,x);x1=Math.max(x1,x);
        y0=Math.min(y0,y);y1=Math.max(y1,y);
      }
      letters[id].front++;
      if(Math.max(x1-x0,y1-y0)>3*512)letters[id].moving++;
    }
    for(const [i,{moving,front}] of letters.entries())
      assert.ok(moving>front*.25,'insufficient motion on letter '+(i+1));
  });

  test(name+' '+tier+' pins steel even inside triangles crossing a material seam',async t=>{
    let steel;
    try {steel=steelMap(toyota);}
    catch(error) {
      if(error.code==='ENOENT')return t.skip('Material atlas check requires FFmpeg');
      throw error;
    }
    const mesh=await decoded;
    const p=new Int16Array(mesh.points.buffer),m=new Int16Array(mesh.muscles.buffer);
    const faces=new Uint32Array(mesh.faces.buffer);
    // Independent samples on each edge and in the triangle interior.
    for(let i=0;i<faces.length;i+=3) {
      const a=faces[i],b=faces[i+1],c=faces[i+2];
      if(!m[a*18+3] && !m[b*18+3] && !m[c*18+3])continue;
      for(let u=0;u<=8;u++)for(let v=0;v<=8-u;v++) {
        const w=8-u-v;
        const x=Math.floor(1024+(p[8*a]*u+p[8*b]*v+p[8*c]*w)/256);
        const y=Math.floor(1024-(p[8*a+1]*u+p[8*b+1]*v+p[8*c+1]*w)/256);
        if(steel[y*2048+x]>=steelThreshold)assert.fail('mobile steel at '+[x,y].join());
      }
    }
  });

  test(name+' '+tier+' mounts the letter threads and impacts on fixed trim',async()=>{
    const mesh=await decoded;
    const {sources,channels}=new BloodFilm(null,toyota);
    const {profiles}=new Strands(mesh,sources,channels,toyota);
    const p=new Int16Array(mesh.points.buffer),m=new Int16Array(mesh.muscles.buffer);
    const faces=new Uint32Array(mesh.faces.buffer);
    const contacts=profiles.map(({part,root})=>[part,root.x,root.y,root.z]);
    for(const {part,path} of channels)contacts.push([part,path[0],path[1],path[2]]);
    for(const [part,x,y,z] of contacts) {
      if(part>=14 || (toyota && part===0))continue;
      // Intersect the vertical through each attachment with moving
      // triangles of its own solid, including the lighter decimation.
      for(let j=0;j<faces.length;j+=3) {
        const a=faces[j],b=faces[j+1],c=faces[j+2];
        if(mesh.points[16*a+14]!==part || !(m[18*a+3]||m[18*b+3]||m[18*c+3]))continue;
        const dx=x*32-p[8*a],dz=z*32-p[8*a+2];
        const bx=p[8*b]-p[8*a],bz=p[8*b+2]-p[8*a+2];
        const cx=p[8*c]-p[8*a],cz=p[8*c+2]-p[8*a+2],det=bx*cz-bz*cx;
        if(!det)continue;
        const u=(dx*cz-dz*cx)/det,v=(dz*bx-dx*bz)/det,w=1-u-v;
        if(u<0 || v<0 || w<0)continue;
        const gap=Math.abs(y*32-w*p[8*a+1]-u*p[8*b+1]-v*p[8*c+1])/32;
        if(gap<8)assert.fail('muscle under attachment '+[part,x,y,z].join());
      }
    }
  });

  test(name+' '+tier+' retains face orientation at maximum contraction',async()=>{
    const mesh=await decoded;
    const p=new Int16Array(mesh.points.buffer),m=new Int16Array(mesh.muscles.buffer);
    const faces=new Uint32Array(mesh.faces.buffer);
    for(let i=0;i<faces.length;i+=3) {
      const a=faces[i],b=faces[i+1],c=faces[i+2];
      if(!(m[18*a+3] || m[18*b+3] || m[18*c+3]))continue;
      const rest=area(p,m,a,b,c);
      for(let pose=0;pose<3;pose++) {
        const peak=area(p,m,a,b,c,pose);
        const ratio=dot(rest,peak)/dot(rest,rest);
        if(!(ratio>.1 && ratio<3))assert.fail('folded or stretched face '+i/3+' pose '+pose);
      }
    }
  });
}

test('mesh decoder accepts a rest mesh and rejects incomplete or unknown motion chunks',async()=>{
  const bytes=readFileSync('assets/light.bin');
  const end=20+bytes.readUInt32LE(12)+bytes.readUInt32LE(16);
  const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length);
  const base=await unpack(data.slice(0,end));
  assert.ok(base.muscles.every(v=>v===0));
  const rigged=await unpack(data);
  assert.deepEqual(rigged.points,base.points);
  assert.deepEqual(rigged.faces,base.faces);
  await assert.rejects(unpack(data.slice(0,-1)),/формат мышц/);
  new Uint8Array(data)[end]^=1;
  await assert.rejects(unpack(data),/формат мышц/);
});
