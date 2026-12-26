import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EmblemPulse,pulseAnchor,pulseSize,pulseHeight} from '../src/pulse.mjs';
import {unpack} from '../src/geometry.mjs';
import {Strands} from '../src/strands.mjs';
import {BloodFilm} from '../src/stains.mjs';
import {Drops,release,latestHit} from '../src/drops.mjs';

const offset=(pose,x,y,z,part=0)=>pulseAnchor(x,y,z,part)(pose,[]).slice(0,3);
const close=(a,b,tol=.002)=>assert.ok(Math.abs(a-b)<tol,a+' ≠ '+b);

test('pulse starts at rest, thickens the upright in depth and reaches the rim later',()=>{
  const rig=new EmblemPulse();
  assert.equal(rig.sample(0).length,pulseSize*pulseHeight*4);
  assert.ok(rig.sample(0).every(v=>v===0));
  const initial=rig.sample(.125);
  assert.ok(offset(initial,144,270,100)[2]>18);
  assert.ok(Math.abs(offset(initial,664,285,100)[0])<1);
  const squeeze=rig.sample(.19);
  const front=offset(squeeze,144,270,100),back=offset(squeeze,144,270,-50);
  assert.ok(front[2]-back[2]>12,'depth must change even at identical UVs');
  assert.ok(front[0]<-8 && offset(squeeze,-144,270,100)[0]>8);
  assert.ok(offset(squeeze,0,710,70)[1]<-17);
  assert.ok(offset(squeeze,0,-160,70)[1]>8);
  assert.ok(offset(rig.sample(.285),664,285,100)[0]<-18);
});

test('two smooth beats and recovery are deterministic at different frame rates',()=>{
  const rig=new EmblemPulse(), sample=pulseAnchor(120,290,88);
  const values=Array.from({length:121},(_,i)=>sample(rig.sample(i/120),[])[2]);
  const peaks=values.filter((v,i)=>v>values[i-1] && v>values[i+1]);
  assert.equal(peaks.length,2);
  assert.ok(peaks[1]>peaks[0]*.52 && peaks[1]<peaks[0]*.85);
  assert.ok(Math.abs(values.at(-1))<1);
  let previous=rig.sample(0).slice();
  for(let i=1;i<420;i++) {
    const current=rig.sample(i/120);
    for(let j=0;j<current.length;j++) {
      if(!(Math.abs(current[j]-previous[j])<3.5))throw Error('Discontinuity at '+i+' / '+j);
    }
    previous.set(current);
  }
  const at=rig.sample(2.33).slice();
  const second=new EmblemPulse();
  for(let i=0;i<69;i++)second.sample(i/30);
  assert.deepEqual(second.sample(2.33),at);
});

test('all six letters swell in depth, sway and receive a gentler pulse from the centre out',()=>{
  const rig=new EmblemPulse();
  const peaks=[];
  for(const x of [-592,-456,-129,209,360,662]) {
    const front=pulseAnchor(x,-520,35,1),back=pulseAnchor(x,-520,-35,1);
    const positions=[],depth=[];
    for(let i=0;i<=120;i++) {
      const pose=rig.sample(i/120),p=front(pose,[]);
      positions.push(p);
      depth.push(p[2]-back(pose,[])[2]);
    }
    const max=Math.max(...depth);
    assert.ok(max>2 && max<6,'limited expansion across the section at '+x);
    peaks.push(depth.indexOf(max)/120);
    const travel=positions.map(p=>Math.hypot(p[0],p[1]));
    assert.ok(Math.max(...travel)>5 && Math.max(...travel)<16,'subtle front motion at '+x);
    assert.ok(positions.slice(105).some(p=>Math.abs(p[0])>.25),'slight sway between beats');
  }
  assert.ok(peaks[0]>peaks[1] && peaks[1]>peaks[2]);
  assert.ok(peaks[3]<peaks[4] && peaks[4]<peaks[5]);
  const pose=rig.sample(.19);
  const rim=offset(pose,-480,-163,-8),letter=offset(pose,-480,-163,-8,1);
  assert.ok(Math.hypot(...rim)>Math.hypot(...letter)+4,'lattices are independent at overlapping XY');
});

test('embedded chrome moves with its socket without lengthening the blade',()=>{
  const rig=new EmblemPulse();
  for(const [tip,base,part=0] of [
    [[-187,603,31],[-171,536,38]],[[237,49,-12],[210,146,6]],
    [[-791,165,-42],[-680,79,-38]],[[245,830,-9],[315,749,-1]],
    [[-384,-295,-22],[-487,-373,-12],1],[[-339,-312,-23],[-367,-389,-2],1],
    [[84,-304,-29],[-31,-387,4],1],[[801,-574,-29],[701,-650,-38],1]
  ]) {
    const delta=tip.map((x,i)=>x-base[i]);
    const a=pulseAnchor(...tip,part),b=pulseAnchor(...base,part);
    let movement=0;
    for(let i=0;i<125;i++) {
      const pose=rig.sample(i/60),p=a(pose,[]),q=b(pose,[]);
      close(Math.hypot(...delta.map((d,j)=>d+p[j]-q[j])),Math.hypot(...delta),.025);
      movement=Math.max(movement,Math.hypot(p[0],p[1],p[2]));
    }
    assert.ok(movement>10);
  }
});

test('liquid follows the correct lattice at launch, on impact and while spreading',async()=>{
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
    const launch=offset(strands.pose,root.x,root.y,root.z,origin);
    assert.equal(drops.sample(at,strands),1);
    for(let j=0;j<3;j++)close(drops.anchors[j],launch[j]);
    for(const age of [0,.13,.27]) {
      strands.pose=rig.sample(.34+hit.at+age-at);
      assert.ok(drops.sample(hit.at+age,strands)>0);
      const contact=offset(strands.pose,...path.slice(0,3),part);
      for(let j=0;j<3;j++)close(drops.anchors[j],contact[j],.01);
    }
  }
  assert.equal(ring,8);
  assert.equal(between,7);
  assert.equal(word,6);

  // Drops escaping the bottom edge retain their release position while
  // their parent letter continues to rock and the next strand grows.
  const free=sources.filter(s=>!Number.isFinite(s.gap));
  assert.equal(free.length,10);
  for(const source of free) {
    const {root,part}=strands.profiles[source.id];
    assert.equal(part,1);
    const drops=new Drops([source]),{at}=release(source,1);
    strands.pose=rig.sample(.365);
    const launch=offset(strands.pose,root.x,root.y,root.z,part);
    drops.sample(at,strands);
    strands.pose=rig.sample(.91);
    assert.ok(drops.sample(at+.545,strands)>0);
    const pin=offset(strands.pose,root.x,root.y,root.z,part);
    assert.ok(Math.hypot(...pin.map((v,i)=>v-launch[i]))>3);
    for(let j=0;j<3;j++) {
      close(strands.offsets[source.id*4+j],pin[j]);
      close(drops.anchors[j],launch[j]);
    }
  }
});
