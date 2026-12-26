import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unpack} from '../src/geometry.mjs';
import {BloodFilm,stainPatches} from '../src/stains.mjs';
import {latestHit} from '../src/drops.mjs';

const snapshot=s=>s.channels.map(({paint,count})=>[count,...paint]);
function memory() {
  const values=new Map();
  return {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
}

test('RadioTrauma stain footprints persist and grow through later releases',()=>{
  const film=new BloodFilm();
  assert.equal(film.visible,false);
  assert.equal(film.channels.length,21);
  assert.equal(film.sources.length,41);
  const initial=film.channels.map(c=>c.start);
  for(let i=0;i<480;i++) {
    const previous=snapshot(film);
    film.update(.125);
    for(const [j,c] of film.channels.entries()) {
      const [old,r,load,reach]=previous[j];
      assert.ok(c.count>=old && c.paint[0]>=r && c.paint[1]>=load && c.paint[2]>=reach);
      assert.ok(c.paint.every(Number.isFinite));
      assert.equal(c.count,latestHit(c.source,film.time).cycle-initial[j]);
      assert.ok(c.paint[2]<=c.length+.001);
    }
  }
  assert.ok(film.channels.every(c=>c.count>3 && c.paint[0]>0));
  const skipped=new BloodFilm();
  skipped.update(60);
  assert.deepEqual(snapshot(skipped),snapshot(film),'render frequency must not change the film');
  film.update(86_400);
  for(const c of film.channels) {
    assert.ok(c.paint[1]===1);
    assert.ok(Math.abs(c.paint[2]-c.length)<.001);
  }
  film.clear();
  film.update(0);
  assert.ok(!film.visible && film.channels.every(c=>!c.count && c.paint.every(v=>v===0)));
  film.update(12);
  assert.ok(film.channels.every(c=>c.count>=1));
});

for(const folder of ['assets/','assets/toyota/'])for(const tier of ['fine','light'])
test(folder+tier+' traces attach only to their receiving surface',async()=>{
  const film=new BloodFilm(null,folder==='assets/toyota/');
  const bytes=readFileSync(folder+tier+'.bin');
  const mesh=await unpack(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const {patches,indices}=stainPatches(mesh,film.channels);
  assert.ok(indices.length<mesh.indices*.12);
  const xyz=new Int16Array(mesh.points.buffer);
  const tips=new Set();
  for(let i=0;i<xyz.length;i+=8) {
    if(mesh.points[2*i+15])tips.add([xyz[i]/32,xyz[i+1]/32,xyz[i+2]/32].join());
  }
  for(const {x,y,z} of film.sources)assert.ok(tips.has([x,y,z].join()));
  for(const {channel:c,offset,count} of patches) {
    const {source:s,part,path:p}=c;
    assert.ok(count>0 && count%3===0 && p.length<=4*24 && p.length>=8);
    assert.ok(Math.hypot(p[0]-s.x,p[1]-(s.y-s.gap),p[2]-s.z)<.02);
    for(let j=4;j<p.length;j+=4)assert.ok(p[j+3]>p[j-1]);
    for(let i=offset/4;i<offset/4+count;i++) {
      const k=indices[i]*16;
      assert.equal(mesh.points[k+14],part);
      assert.equal(mesh.points[k+15],0);
    }
  }
});

test('reload restores partial runs and manual cleaning is durable',()=>{
  const storage=memory();
  const a=new BloodFilm(storage);
  a.update(3.75);
  assert.deepEqual(snapshot(new BloodFilm(storage)),snapshot(a));
  a.clear();
  assert.equal(new BloodFilm(storage).visible,false);
  a.update(9.1);
  assert.deepEqual(snapshot(new BloodFilm(storage)),snapshot(a));
});

test('switching and cleaning keep independent clocks, even after reloading',()=>{
  const store=new Map();
  const storage={
    get length(){return store.size;},key:i=>[...store.keys()][i],
    getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)
  };
  const radio=new BloodFilm(storage);
  const toyota=new BloodFilm(storage,true);
  assert.equal(toyota.sources.length,31);
  assert.equal(toyota.channels.length,21);
  assert.notEqual(radio.key,toyota.key);
  radio.update(19);
  toyota.update(14);
  assert.ok(toyota.channels.every(c=>c.count>0 && c.paint[2]>0));
  assert.deepEqual(snapshot(new BloodFilm(storage,true)),snapshot(toyota));
  toyota.clear();
  assert.equal(new BloodFilm(storage,true).visible,false);
  assert.deepEqual(snapshot(new BloodFilm(storage)),snapshot(radio));
  toyota.update(6);
  radio.clear();
  assert.ok(new BloodFilm(storage,true).visible);
  assert.equal(new BloodFilm(storage).visible,false);
  assert.equal(store.size,2);
});

test('storage unavailable or corrupt does not stop the scene',()=>{
  for(const value of ['invalid','{}','[5,200]','[null,0]']) {
    const f=new BloodFilm({getItem:()=>value,setItem(){throw Error('denied');}});
    assert.equal(f.time,0);
    f.update(10);
    assert.ok(f.visible);
    f.clear();
    assert.equal(f.visible,false);
  }
});

test('cleanup keeps the original clock and leaves other storage alone',()=>{
  const values=new Map([
    ['radiotrauma.blood.v1.original','[15,3]'],
    ['radiotrauma.blood.v1.retired','[18,0]'],
    ['unrelated','hello']
  ]);
  const film=new BloodFilm({
    length:values.size,key:i=>[...values.keys()][i],
    getItem:k=>values.get(k),removeItem:k=>values.delete(k)
  });
  assert.equal(film.time,15);
  assert.equal(film.cleaned,3);
  assert.deepEqual([...values.keys()],[film.key,'unrelated']);
});
