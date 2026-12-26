import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dropMesh,Drops} from '../src/drops.mjs';
import {unpack} from '../src/geometry.mjs';
import {outlets} from '../src/outlets.mjs';

test('each active source is the free end of an actual filament in both casts',async()=>{
  assert.equal(outlets.length,41);
  assert.equal(outlets.filter(a=>a.length===8).length,21);
  for(const tier of ['fine','light']) {
    const bytes=readFileSync('assets/'+tier+'.bin');
    const mesh=await unpack(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    const p=new Int16Array(mesh.points.buffer);
    const tips=new Set();
    for(let i=0;i<p.length;i+=8) {
      if(mesh.points[i*2+15]!==255)continue;
      tips.add([1023.5+p[i]/32,1023.5-p[i+1]/32,p[i+2]/32].join());
    }
    for(const [x,y,z,r,gap,nx,ny,nz] of outlets) {
      assert.ok(tips.has([x,y,z].join()),tier+' '+x+','+y);
      if(gap===undefined)continue;
      assert.ok(gap>5*r && ny>0);
      assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<.001);
    }
  }
});

test('both liquid meshes are watertight and have outward-facing triangles',()=>{
  for(const params of [[],[16,18]]) {
    const {positions:p,indices:f}=dropMesh(...params);
    const edges=new Set();
    for(let i=0;i<f.length;i+=3) {
      const a=3*f[i],b=3*f[i+1],c=3*f[i+2];
      const dot=p[a]*(p[b+1]*p[c+2]-p[c+1]*p[b+2])+
        p[a+1]*(p[b+2]*p[c]-p[c+2]*p[b])+p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c]);
      assert.ok(dot>0);
      for(const [x,y] of [[a,b],[b,c],[c,a]]) {
        assert.ok(!edges.has(x+','+y));
        edges.add(x+','+y);
      }
    }
    for(const pair of edges)assert.ok(edges.has(pair.split(',').reverse().join()));
    assert.equal(p.length/3-edges.size/2+f.length/3,2);
  }
});

function sample(drops,t) {
  const count=drops.sample(t);
  return Array.from({length:count},(_,i)=>Array.from(drops.data.slice(i*10,i*10+10)));
}

test('drop clock is repeatable and independent of frame rate',()=>{
  const field=new Drops(), seen=new Set();
  const first=sample(field,.39);
  let maxCount=0;
  for(let i=0;i<=1200;i++) {
    const rows=sample(field,i/60);
    maxCount=Math.max(maxCount,rows.length);
    assert.ok(rows.length*10<=field.data.length);
    for(const row of rows) {
      assert.ok(row.every(Number.isFinite));
      const [x,y,z,r,h,tail,pinch,nx,ny,nz]=row;
      assert.ok(r>0 && h>0 && pinch>=0 && pinch<=1 && tail>=0);
      assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<1e-5);
      if(tail>1 && pinch>.5 && y>-1024)seen.add(x+','+z);
    }
  }
  assert.equal(seen.size,outlets.length);
  assert.ok(maxCount<outlets.length*2);
  assert.deepEqual(sample(field,.39),first);
});

test('central drop stretches, separates, accelerates, splays against the body and dissipates',()=>{
  const d=new Drops();
  const read=t=>sample(d,t).find(([x,y,z,r])=>Math.abs(x-3.5)<2 && Math.abs(z-164.5)<8 && r>4);
  const early=read(.08), late=read(.34);
  assert.ok(early[5]<late[5] && late[6]>.95);
  assert.ok(Math.abs(early[1]+early[4]+early[5]-(late[1]+late[4]+late[5]))<.01);
  const a=read(.5),b=read(.6),c=read(.7);
  assert.ok(a[1]>b[1] && b[1]>c[1]);
  assert.ok(Math.abs((a[1]-2*b[1]+c[1])/.01+1760)<.01);
  const contact=read(1.02);
  assert.ok(contact[3]>contact[4]*5 && contact[9]>.3);
  assert.equal(read(2.1),undefined);
});
