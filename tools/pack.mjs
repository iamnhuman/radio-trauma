// The browser uses a single indexed draw; the interchange model keeps every
// independent sculpture as a named glTF node with ordinary PBR textures.
import fs from 'node:fs';
import {MeshoptEncoder} from 'meshoptimizer';
import {MeshoptDecoder} from '../src/vendor/meshopt_decoder.mjs';

const pieces = JSON.parse(fs.readFileSync('.work/parts.json'));
const toyota=process.argv.includes('--toyota');
const title=toyota?'Toyota':'RadioTrauma';
const folder=toyota?'assets/toyota/':'assets/';
const split=toyota?1:pieces.findIndex(p=>p.kind>=3);
if(toyota ? pieces.length!==2 || pieces[0].name!=='Emblem' : split!==14 || pieces.length!==25)
  throw Error('Incomplete '+title+' cast');
const plate=fs.readFileSync(toyota?folder+'plate.png':'photo_2026-12-26_15-15-06.jpg');
const finish = fs.readFileSync('.work/finish.png');
await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready]);

function load(tier) {
  const occlusion = fs.readFileSync('.work/'+tier+'-ao.bin');
  let first=0;
  return pieces.map(({name,kind},id)=>{
    const src=fs.readFileSync('.work/'+tier+'-'+id+'.bin');
    const [count,nf]=new Uint32Array(src.buffer,src.byteOffset,2);
    const vertices=new Float32Array(src.buffer,src.byteOffset+8,count*8);
    const faces=new Uint32Array(src.buffer,src.byteOffset+8+count*32,nf*3);
    const ao=new Float32Array(occlusion.buffer,occlusion.byteOffset+first*4,count);
    first+=count;
    return {id,name,kind,vertices,faces,ao,count};
  });
}

const raw = x=>new Uint8Array(x.buffer,x.byteOffset,x.byteLength);
function quantize({count,vertices,faces,ao,id}) {
  const short=new Int16Array(count*8);
  const byte=raw(short);
  const sat=x=>Math.min(255,Math.max(0,Math.round(x*255)));
  for (let i=0;i<count;i++) {
    for (let k=0;k<3;k++) {
      short[i*8+k]=Math.round(vertices[i*8+k]*32);
      short[i*8+k+3]=Math.round(vertices[i*8+k+3]*4095)*8;
    }
    byte[16*i+12]=sat(.5+.5*vertices[i*8+6]);
    byte[16*i+13]=sat(ao[i]);
    byte[16*i+14]=id;
    byte[16*i+15]=sat(vertices[i*8+7]);
  }
  // Choose the nearest alternative grid point if naive rounding changes
  // triangle orientation. Recheck every incident face before accepting it.
  const score = i=>{
    const a=faces[i]*8,b=faces[i+1]*8,c=faces[i+2]*8;
    const x=short[b]-short[a],y=short[b+1]-short[a+1],z=short[b+2]-short[a+2];
    const X=short[c]-short[a],Y=short[c+1]-short[a+1],Z=short[c+2]-short[a+2];
    return (y*Z-z*Y)*(short[a+3]+short[b+3]+short[c+3])+
      (z*X-x*Z)*(short[a+4]+short[b+4]+short[c+4])+
      (x*Y-y*X)*(short[a+5]+short[b+5]+short[c+5]);
  };
  const weak=[];
  for(let i=0;i<faces.length;i+=3) if(score(i)<=0) weak.push(i);
  if (weak.length) {
    const incident=new Map();
    for(const q of weak) for(let j=q;j<q+3;j++) incident.set(faces[j],[]);
    for(let i=0;i<faces.length;i++) incident.get(faces[i])?.push(i-i%3);
    for(const q of weak) {
      if(score(q)>0)continue;
      let best=-Infinity, update;
      for(let k=q;k<q+3;k++) {
        const j=faces[k], neighbours=incident.get(j);
        for(let ax=0;ax<3;ax++) {
          const at=8*j+ax, start=short[at];
          for(const delta of [-1,1,-2,2]) {
            short[at]=start+delta;
            const gain=Math.min(...neighbours.map(score))/(delta*delta);
            if(gain>best) { best=gain; update=[at,start+delta]; }
          }
          short[at]=start;
        }
      }
      if(best<=0) {
        // Two near-collinear faces can share the edge that needs to move.
        // Adjust two grid coordinates together, accepting
        // the change only if every face in both vertex fans stays positive.
        const axes=[];
        const vertices=new Set(faces.subarray(q,q+3));
        for(const v of faces.subarray(q,q+3))for(const i of incident.get(v)) {
          if(score(i)<=0)for(const w of faces.subarray(i,i+3))vertices.add(w);
        }
        for(const j of vertices)axes.push(8*j,8*j+1,8*j+2);
        for(const a of axes)for(const b of axes)if(a<b) {
          const neighbours=[q,...incident.get(a>>3),...incident.get(b>>3)];
          for(const da of [-1,1,-2,2])for(const db of [-1,1,-2,2]) {
            short[a]+=da;
            short[b]+=db;
            const gain=Math.min(...neighbours.map(score));
            if(gain>best) { best=gain; update=[a,short[a],b,short[b]]; }
            short[a]-=da;
            short[b]-=db;
          }
        }
      }
      if(!update || best<=0) throw Error('Unstable face on '+id+' at '+q);
      for(let j=0;j<update.length;j+=2)short[update[j]]=update[j+1];
    }
  }
  for(let i=0;i<faces.length;i+=3) if(score(i)<=0)throw Error('Folded after packing');
  return byte;
}

function packScene(parts,tier) {
  const n=parts.reduce((total,p)=>total+p.count,0);
  const m=parts.reduce((total,p)=>total+p.faces.length,0);
  const verts=new Uint8Array(n*16), index=new Uint32Array(m);
  let first=0,next=0;
  for (const part of parts) {
    verts.set(quantize(part),first*16);
    for(const i of part.faces) index[next++]=first+i;
    first+=part.count;
  }
  const vc=MeshoptEncoder.encodeVertexBufferLevel(verts,n,16,3,1);
  const ic=MeshoptEncoder.encodeIndexBuffer(raw(index),m,4);
  const header=new Uint32Array([0x31415254,n,m,vc.length,ic.length]);
  const model=Buffer.concat([raw(header),vc,ic]);
  fs.writeFileSync(folder+tier+'.bin',model);
  // Raw streams are used only for offline material studies.
  fs.writeFileSync('.work/'+tier+'.raw',Buffer.concat([raw(header),verts,raw(index)]));
  console.log(tier, n, 'vertices', m/3, 'triangles',model.byteLength, 'bytes');
}

function interchange(parts) {
  const data=[], bufferViews=[], accessors=[], meshes=[], nodes=[];
  let offset=0;
  function padding(n,fill=0) {return Buffer.alloc((4-n%4)%4,fill);}
  function put(array, target) {
    const bytes=raw(array);
    const view={buffer:0,byteOffset:offset,byteLength:bytes.byteLength};
    if(target)view.target=target;
    const pad=padding(bytes.length);
    data.push(bytes,pad);
    offset+=bytes.byteLength+pad.length;
    return bufferViews.push(view)-1;
  }
  function accessor(a,type,componentType,count,settings={}) {
    const bufferView=put(a,type==='SCALAR'?34963:34962);
    return accessors.push({bufferView,componentType,count,type,...settings})-1;
  }
  const images=[{bufferView:put(plate),mimeType:toyota?'image/png':'image/jpeg',name:title+(toyota?' · 1920':' · 2048')},
                {bufferView:put(finish),mimeType:'image/png',name:'Finish · roughness · metal'}];
  for(const part of parts) {
    const {count:n,name,vertices:v,ao,faces}=part;
    const positions=new Float32Array(n*3), normals=new Float32Array(n*3);
    const uv=new Float32Array(n*2), ambient=new Uint8Array(n*4);
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<n;i++) {
      for(let j=0;j<3;j++) {
        const x=positions[i*3+j]=v[i*8+j]/1024;
        min[j]=Math.min(min[j],x);
        max[j]=Math.max(max[j],x);
        normals[i*3+j]=v[i*8+j+3];
        ambient[i*4+j]=Math.round(255*(.48+.52*ao[i]));
      }
      ambient[i*4+3]=255;
      uv[i*2]=.5+v[i*8]/2048;
      uv[i*2+1]=.5-v[i*8+1]/2048;
    }
    const attributes={
      POSITION:accessor(positions,'VEC3',5126,n,{min,max}),
      NORMAL:accessor(normals,'VEC3',5126,n),
      TEXCOORD_0:accessor(uv,'VEC2',5126,n),
      COLOR_0:accessor(ambient,'VEC4',5121,n,{normalized:true}),
    };
    const indices=n>65535?accessor(faces,'SCALAR',5125,faces.length):
      accessor(new Uint16Array(faces),'SCALAR',5123,faces.length);
    const mesh=meshes.push({name,primitives:[{attributes,indices,material:0}]})-1;
    nodes.push({name,mesh});
  }
  const children=nodes.map((_,i)=>i);
  const logo=nodes.push({name:title,children:children.slice(0,split)})-1;
  const figure=nodes.push({name:toyota?'Wordmark':'Corpus',children:children.slice(split)})-1;
  const doc={
    asset:{version:'2.0',generator:'RadioTrauma / contour sculptor'},
    scene:0,scenes:[{name:title,nodes:[logo,figure]}],nodes,meshes,
    materials:[{name:'Steel and tissue',pbrMetallicRoughness:{
      baseColorTexture:{index:0},metallicRoughnessTexture:{index:1},metallicFactor:.88,
      roughnessFactor:1,
    }}],
    samplers:[{magFilter:9729,minFilter:9987,wrapS:33071,wrapT:33071}],
    textures:images.map((_,source)=>({sampler:0,source})),images,accessors,
    buffers:[{byteLength:offset}],bufferViews,
  };
  const json=Buffer.from(JSON.stringify(doc)), pad=padding(json.length,32);
  const size=json.length+pad.length;
  const header=new Uint32Array([0x46546c67,2,28+size+offset,size,0x4e4f534a]);
  const bin=new Uint32Array([offset,0x004e4942]);
  fs.writeFileSync(title+'.glb', Buffer.concat([raw(header),json,pad,raw(bin),...data]));
}
const fine=load('fine');
packScene(fine,'fine');
packScene(load('light'),'light');
interchange(fine);
fs.copyFileSync('.work/finish.png',folder+'finish.png');
