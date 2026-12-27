import test,{describe} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unpack} from '../src/geometry.mjs';
import {viewFor} from '../src/camera.mjs';

function topology(indices,points) {
  // Sorting directed keys also detects duplicate triangles and pinched edges.
  const count=points.length/8;
  const forward=new Float64Array(indices.length), backward=new Float64Array(indices.length);
  let volume=0;
  for(let i=0;i<indices.length;i+=3) {
    const a=indices[i], b=indices[i+1], c=indices[i+2];
    if(Math.max(a,b,c)>=count || a===b || b===c || c===a) throw Error('Invalid face '+i);
    forward[i]=a*count+b; forward[i+1]=b*count+c; forward[i+2]=c*count+a;
    backward[i]=b*count+a; backward[i+1]=c*count+b; backward[i+2]=a*count+c;
    const p=8*a,q=8*b,r=8*c;
    const x=points[q]-points[p],y=points[q+1]-points[p+1],z=points[q+2]-points[p+2];
    const X=points[r]-points[p],Y=points[r+1]-points[p+1],Z=points[r+2]-points[p+2];
    const u=y*Z-z*Y, v=z*X-x*Z,w=x*Y-y*X;
    const dot=u*(points[p+3]+points[q+3]+points[r+3])+
      v*(points[p+4]+points[q+4]+points[r+4])+w*(points[p+5]+points[q+5]+points[r+5]);
    if(!(dot>0))throw Error('Degenerate or reversed face '+i/3);
    volume+=points[p]*u+points[p+1]*v+points[p+2]*w;
  }
  forward.sort(); backward.sort();
  for(let i=0;i<forward.length;i++) {
    if(forward[i]!==backward[i] || forward[i]===forward[i-1])throw Error('Open or pinched edge '+i);
  }
  assert.ok(volume>0);
}

for(const title of ['RadioTrauma','Toyota'])describe(title,()=>{
  const toyota=title==='Toyota';
  const folder=toyota?'assets/toyota/':'assets/';
  const glb=readFileSync(title+'.glb');
  const length=glb.readUInt32LE(12);
  const doc=JSON.parse(glb.toString('utf8',20,20+length));
  const data=glb.subarray(28+length);

  function viewBytes(id) {
    const {byteOffset=0,byteLength}=doc.bufferViews[id];
    assert.ok(byteOffset%4===0 && byteOffset+byteLength<=data.length);
    return data.subarray(byteOffset,byteOffset+byteLength);
  }

  function read(id) {
    const spec=doc.accessors[id], bytes=viewBytes(spec.bufferView);
    const Type=({5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[spec.componentType];
    const array=new Type(bytes.buffer,bytes.byteOffset,bytes.byteLength/Type.BYTES_PER_ELEMENT);
    assert.equal(array.length,({VEC3:3,VEC2:2,VEC4:4,SCALAR:1})[spec.type]*spec.count);
    return array;
  }

  test('GLB has two independently editable groups and full-resolution source textures',()=>{
    assert.equal(glb.toString('ascii',0,4),'glTF');
    assert.equal(glb.readUInt32LE(4),2);
    assert.equal(glb.readUInt32LE(8),glb.length);
    assert.equal(glb.readUInt32LE(20+length),data.length);
    assert.equal(doc.buffers[0].byteLength,data.length);
    assert.deepEqual(doc.scenes[0].nodes.map(i=>doc.nodes[i].children.length),toyota?[1,1]:[14,11]);
    assert.equal(doc.meshes.length,toyota?2:25);
    const source=toyota?folder+'plate.png':'photo_2026-12-26_15-15-06.jpg';
    assert.equal(doc.images[0].mimeType,toyota?'image/png':'image/jpeg');
    const plate=viewBytes(doc.images[0].bufferView);
    assert.deepEqual(plate,readFileSync(source));
    if(toyota) {
      assert.equal(plate.readUInt32BE(16),2048);
      assert.equal(plate.readUInt32BE(20),2048);
    }
    const map=viewBytes(doc.images[1].bufferView);
    assert.deepEqual(map,readFileSync(folder+'finish.png'));
    assert.equal(map.readUInt32BE(16),2048);
    assert.equal(map.readUInt32BE(20),2048);
    assert.equal(doc.scenes[0].name,title);
    assert.equal(doc.images.length,2);
    assert.equal(doc.materials.length,1);
    assert.ok(doc.meshes.every(m=>m.primitives[0].material===0));
  });

  test('All GLB surfaces are closed, consistently oriented and UV-mapped',()=>{
    for(const mesh of doc.meshes) {
      const {attributes,indices}=mesh.primitives[0];
      const p=read(attributes.POSITION), n=read(attributes.NORMAL), uv=read(attributes.TEXCOORD_0);
      assert.ok(uv.every(x=>x>=0 && x<=1));
      assert.equal(p.length,n.length);
      assert.equal(uv.length,p.length*2/3);
      const points=new Float32Array(p.length*8/3);
      for(let i=0;i<p.length/3;i++) {
        for(let j=0;j<3;j++) {
          points[8*i+j]=p[i*3+j];
          points[8*i+j+3]=n[i*3+j];
        }
        if(Math.abs(Math.hypot(n[i*3],n[i*3+1],n[i*3+2])-1)>.0001)throw Error('Invalid normal');
      }
      topology(read(indices),points);
    }
  });

  for(const tier of ['fine','light']) {
    const stream=readFileSync(folder+tier+'.bin');
    const decoded=unpack(stream.buffer.slice(stream.byteOffset,stream.byteOffset+stream.length));
    test(tier+' mesh survives packing with no lost parts or damaged edges',async()=>{
      const {points,faces,indices}=await decoded;
      assert.equal(faces.byteLength,indices*4);
      assert.equal(points.byteLength%16,0);
      const ids=new Set();
      for(let i=0;i<points.length;i+=16) ids.add(points[i+14]);
      assert.equal(ids.size,doc.meshes.length);
      const counts=toyota?{fine:942686,light:348940}:{fine:793302,light:284502};
      assert.equal(indices/3,counts[tier]);
      const pos=new Int16Array(points.buffer);
      topology(new Uint32Array(faces.buffer),pos);
      if(tier==='fine') {
        let base=0, numIndices=0;
        for(const mesh of doc.meshes) {
          const {attributes,indices:id}=mesh.primitives[0];
          const original=read(attributes.POSITION);
          numIndices+=doc.accessors[id].count;
          for(let i=0;i<original.length;i+=3) {
            const error=Math.hypot(original[i]*32768-pos[base],
              original[i+1]*32768-pos[base+1],original[i+2]*32768-pos[base+2])/32;
            if(error>.09)throw Error('Packing error exceeds 0.09 px');
            base+=8;
          }
        }
        assert.equal(base,pos.length);
        assert.equal(numIndices,indices);
      }
    });

    test(tier+' envelope keeps tips in frame on portrait, landscape and square screens',async()=>{
      const {points,envelope}=await decoded;
      const short=new Int16Array(points.buffer);
      for(const [w,h] of [[390,844],[1920,1080],[1024,1024]]) {
        for(let i=0;i<36;i++) {
          const yaw=Math.PI*2*i/36,pitch=Math.sin(i*1.4)*1.52;
          const [sx,sy]=viewFor(envelope,{yaw,pitch,zoom:1,x:0,y:0},w,h);
          const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(pitch),b=Math.sin(pitch);
          const t=Math.min(1,(1-c*a)/.36), lens=.176*t*t*(3-2*t);
          let far=0;
          for(let k=0;k<short.length;k+=8) {
            const x=short[k],y=short[k+1],z=short[k+2];
            const dz=c*z-s*x, width=32768-lens*(b*y+a*dz);
            far=Math.max(far,Math.abs((c*x+s*z)*sx/width),Math.abs((a*y-b*dz)*sy/width));
          }
          assert.ok(far<.95701, 'clipping angle '+yaw);
          if(i===0) {
            const leftRight=toyota ? .81393 : .93533, topBottom=toyota ? .92041 : .90784;
            const expected=Math.max(leftRight*Math.min(1,h/w),topBottom*Math.min(1,w/h));
            assert.ok(Math.abs(far-expected)<.001,'unexpected front framing '+far);
          }
        }
      }
    });
  }
});

test('Truncated geometry fails before GPU upload',async()=>{
  await assert.rejects(unpack(new ArrayBuffer(40)),/формат/);
});
