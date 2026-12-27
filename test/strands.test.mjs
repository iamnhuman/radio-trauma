import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unpack} from '../src/geometry.mjs';
import {Strands,strandMesh,partition} from '../src/strands.mjs';
import {attachment} from '../src/pulse.mjs';
import {Drops,latestHit,release} from '../src/drops.mjs';
import {BloodFilm} from '../src/stains.mjs';
import {horseAnchor,horsePose,horseSkin} from '../src/horse.mjs';

const close=(a,b,eps=.001)=>assert.ok(Math.abs(a-b)<eps,a+' ≠ '+b);

for(const [model,toyota] of [['RadioTrauma',false],['Toyota',true]]) {
  for(const tier of ['fine','light'])test(model+' '+tier+' replaces complete strands and keeps the roots pinned',async()=>{
    const bytes=readFileSync('assets/'+(toyota?'toyota/':'')+tier+'.bin');
    const mesh=await unpack(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
    const {sources,channels}=new BloodFilm(null,toyota);
    const strands=new Strands(mesh,sources,channels,toyota);
    const {indices,fixedCount,width,height,data,profiles}=strands;
    assert.equal(height,toyota?31:41);
    assert.equal(profiles.length,height);
    assert.equal(indices.length,mesh.indices);
    assert.ok(fixedCount>mesh.indices*.9 && fixedCount<mesh.indices && fixedCount%3===0);
    const fixed=new Set(indices.slice(0,fixedCount));
    for(let i=fixedCount;i<indices.length;i++) {
      assert.equal(mesh.points[indices[i]*16+15],255);
      assert.ok(!fixed.has(indices[i]),'old pendant remains in base draw');
    }
    const removed=new Set(indices.slice(fixedCount));
    const p=new Int16Array(mesh.points.buffer);
    const tips=new Set([...removed].map(i=>[p[8*i]/32,p[8*i+1]/32,p[8*i+2]/32].join()));
    for(const s of sources) {
      assert.ok(tips.has([s.x,s.y,s.z].join()));
      const d=new Drops([s]);
      const base=4*width*s.id, end=base+4*(width-1), join=end-24*4;
      const {at,r,start,overlap,length}=release(s,1);
      // The still-attached profile ends in the exact same stretched body
      // as the first free frame. No extra bead or jump at the transition.
      assert.equal(d.sample(at-1e-7,strands),0);
      const root=data.slice(base,base+4);
      const before=data.slice(join,end+4);
      close(before[1],s.y+overlap);
      close(before.at(-3),s.y-start-1.22*r);
      assert.equal(d.sample(at,strands),1);
      const [x,y,z,span,h,tail,pinch]=d.data;
      assert.equal(pinch,1);
      close(x,s.x);close(y,s.y-start);close(z,s.z);
      close(h,1.22*r);close(tail,length);
      for(let k=0;k<=24;k++) {
        const v=Math.cos(Math.PI*k/24), u=Math.max(v,0);
        close(before[4*k],x);
        close(before[4*k+1],y+v*h+tail*u**6);
        close(before[4*k+2],z);
        close(before[4*k+3],Math.sin(Math.PI*k/24)*span*(1-.88*u**4));
      }
      const after=data[join+1], middle=data[base+4*18+1];
      d.sample(at+.225,strands);
      assert.deepEqual(data.slice(base,base+4),root);
      assert.ok(data[join+1]-after>.35*profiles[s.id].length);
      assert.ok(data[base+4*18+1]-middle>.09*profiles[s.id].length,'shaft itself must recoil');
      const high=data[end+1];
      d.sample(at+s.period*.71,strands);
      assert.ok(data[end+1]<high-.18*profiles[s.id].length,'strand must grow back');
      for(let k=0;k<110;k++) {
        d.sample(at+k*.01*s.period,strands);
        for(let v=base+4;v<=end;v+=4) {
          if(!(data[v+1]<data[v-3] && data[v+3]>=0))throw Error('Fold at '+s.id+' ring '+(v-base)/4);
        }
      }
    }
    assert.ok(data.every(Number.isFinite));
    assert.equal(strands.anchors.size,toyota?15:14);
    assert.equal(strands.hits.size,toyota?8:14);
    if(toyota) {
      const motion=new Int16Array(mesh.muscles.buffer);
      const {groups}=partition(mesh,sources);
      for(const [i,{part,root}] of profiles.entries()) {
        const mount=part===0?attachment(mesh,root.x,root.y,root.z):new Float32Array(9);
        for(const v of new Set(groups[i]))for(let mode=0;mode<3;mode++)for(let a=0;a<3;a++) {
          const shift=motion[(v/8)*18+mode*6+a]/512;
          if(Math.abs(mount[3*mode+a]-shift)>.001)assert.fail('misaligned pendant '+i);
        }
      }
    }
  });
}

test('the moving tube has shared poles and a closed triangle fan at either end',()=>{
  for(const sides of [12,18]) {
    const {positions,indices}=strandMesh(sides), total=positions.length/3;
    const edges=new Set();
    for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++) {
      const a=indices[i+j], b=indices[i+(j+1)%3];
      assert.ok(a<total && b<total && a!==b);
      assert.ok(!edges.has(total*a+b));
      edges.add(total*a+b);
    }
    for(const key of edges)assert.ok(edges.has(key%total*total+Math.floor(key/total)));
    assert.equal(total-edges.size/2+indices.length/3,2);
    assert.equal(positions[1],0);
    assert.equal(positions.at(-2),56);
  }
});

test('the head, chest, tail and four legs move smoothly from rest, with the top join pinned',()=>{
  const poses=Array.from({length:600},(_,i)=>horsePose(i/60));
  assert.equal(poses[0].length,42*4);
  poses[0].forEach((v,i)=>close(v,Number(i%12===0 || i%12===5 || i%12===10)));
  function excursion(part,x,y) {
    const sample=horseAnchor(part,x-1023.5,1023.5-y,0);
    const points=poses.map(pose=>sample(pose,new Float32Array(4)));
    for(let i=1;i<points.length;i++) {
      const shift=points[i].map((v,j)=>v-points[i-1][j]);
      assert.ok(Math.hypot(...shift)<4,'discontinuous motion near '+[part,x,y]);
    }
    return [0,1,2].map(j=>{
      const values=points.map(p=>p[j]);
      return Math.max(...values)-Math.min(...values);
    });
  }
  assert.deepEqual(excursion(14,795,610),[0,0,0]);
  assert.ok(excursion(14,889,730)[1]>60);
  assert.ok(excursion(14,973,1323)[2]>12);
  assert.ok(excursion(14,1664,1190)[1]>60);
  for(const [part,x,y] of [[15,1350,1830],[16,1193,1685],[17,695,1734],[18,411,1716]]) {
    const [dx,dy]=excursion(part,x,y);
    assert.ok(dx>45 && dx<200 && dy>20);
  }
});

test('only the lower cast is skinned and a released drop stops following the swinging leg',async()=>{
  const data=readFileSync('assets/light.bin');
  const mesh=await unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.length));
  const skin=horseSkin(mesh), joints=new Set();
  assert.equal(skin.length,mesh.points.length/4);
  for(let i=0;i<skin.length;i+=4) {
    if(mesh.points[i*4+14]<14)assert.equal(skin[i+3],0);
    if(skin[i+3])joints.add(skin[i]).add(skin[i+1]);
  }
  assert.deepEqual([...joints].sort((a,b)=>a-b),Array.from({length:14},(_,i)=>3*i));
  const {sources,channels}=new BloodFilm(null);
  const strands=new Strands(mesh,sources,channels);
  const s=sources.find(s=>strands.profiles[s.id].part===15 && !Number.isFinite(s.gap));
  const drops=new Drops([s]), {at}=release(s,1);
  const anchor=()=>strands.offsets.slice(s.id*4,s.id*4+3);
  strands.pose=horsePose(.9);
  drops.sample(at,strands);
  const launch=anchor();
  assert.deepEqual(drops.anchors.slice(0,3),launch);
  strands.pose=horsePose(1.14);
  drops.sample(at+.24,strands);
  assert.notDeepEqual(anchor(),launch);
  assert.deepEqual(drops.anchors.slice(0,3),launch);
});

test('each impact follows the moving surface from contact to the start of the stain',async()=>{
  const data=readFileSync('assets/light.bin');
  const mesh=await unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.length));
  const {sources,channels}=new BloodFilm(null);
  const strands=new Strands(mesh,sources,channels);
  for(const {source,part,path} of channels) {
    if(part<14)continue;
    const drops=new Drops([source]);
    const attach=horseAnchor(part,path[0],path[1],path[2]);
    const {at}=release(source,1);
    const contact=latestHit(source,at+1);
    assert.equal(contact.cycle,1);
    strands.pose=horsePose(.4);
    drops.sample(at,strands);
    for(const age of [0,.14,.32]) {
      const time=contact.at+age;
      strands.pose=horsePose(.4+time-at);
      assert.ok(drops.sample(time,strands)>0);
      const expected=attach(strands.pose,new Float32Array(4));
      for(let j=0;j<3;j++)close(drops.anchors[j],expected[j],.01);
    }
  }
});
