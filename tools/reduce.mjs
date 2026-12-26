// Preserve the normals of the dense cast when decimating, especially on steel.
import fs from 'node:fs';
import { MeshoptEncoder as encode, MeshoptSimplifier as simplify } from 'meshoptimizer';

const parts = JSON.parse(fs.readFileSync('.work/parts.json'));
await Promise.all([encode.ready, simplify.ready]);

function compact(vertices, triangles) {
  const [map, count] = encode.reorderMesh(triangles, true, false);
  const smaller = new Float32Array(count * 8);
  for (let i = 0; i < map.length; ++i) {
    if (map[i] === 0xffffffff) continue;
    for (let j = 0; j < 8; ++j) smaller[8 * map[i] + j] = vertices[8 * i + j];
  }
  return smaller;
}

// Mesh decimation can pinch the last few triangles of a thorn into one edge.
// Lock its original neighbourhood and re-run until every directed edge is
// unique and all faces still point toward the original smoothed normals.
function repair(indices, v) {
  const seen = new Map(), bad = new Set(), slivers = [], n = v.length / 8;
  function area(i, j, k) {
    const a = i*8, b = j*8, c = k*8;
    const x = v[b]-v[a], y = v[b+1]-v[a+1], z = v[b+2]-v[a+2];
    const X = v[c]-v[a], Y = v[c+1]-v[a+1], Z = v[c+2]-v[a+2];
    const nx = v[a+3]+v[b+3]+v[c+3], ny = v[a+4]+v[b+4]+v[c+4], nz = v[a+5]+v[b+5]+v[c+5];
    return (y*Z-z*Y)*nx+(z*X-x*Z)*ny+(x*Y-y*X)*nz;
  }
  function add(i) {
    for (let k = 0; k < 3; ++k) {
      const from = indices[i+k], to = indices[i+(k+1)%3];
      const key = from*n+to;
      if (seen.has(key)) {
        bad.add(from); bad.add(to);
      }
      seen.set(key, i+k);
    }
  }
  for (let i = 0; i < indices.length; i += 3) {
    add(i);
    if (area(indices[i],indices[i+1],indices[i+2]) < 1e-5) slivers.push(i);
  }
  if (bad.size) return bad;
  // Retriangulate a concave quadrilateral along the inside diagonal. Keep
  // every vertex and check both new faces and the link before committing.
  for (const i of slivers) {
    const a = indices[i], b = indices[i+1], c = indices[i+2];
    if (area(a,b,c)>1e-5) continue;
    let choice, best = 1e-5;
    for (let k=0;k<3;k++) {
      const x=indices[i+k], y=indices[i+(k+1)%3], z=indices[i+(k+2)%3];
      const rev=seen.get(y*n+x);
      if (rev === undefined) throw Error('Boundary after decimation');
      const j=rev-rev%3, w=indices[j+(rev%3+2)%3];
      if (w===z || seen.has(w*n+z) || seen.has(z*n+w)) continue;
      const score = Math.min(area(x,w,z),area(y,z,w));
      if (score>best) { best=score; choice={j,x,y,z,w}; }
    }
    if (!choice) {
      bad.add(a); bad.add(b); bad.add(c);
      continue;
    }
    const {j,x,y,z,w} = choice;
    for (const p of [i,j]) for(let k=0;k<3;k++)
      seen.delete(indices[p+k]*n+indices[p+(k+1)%3]);
    indices.set([x,w,z],i);
    indices.set([y,z,w],j);
    add(i); add(j);
  }
  return bad;
}

function protect(bad, vertices, locks, radius) {
  const size = radius * 2, buckets = new Map();
  for (const i of bad) {
    const a = vertices[i*8], b = vertices[i*8+1], c = vertices[i*8+2];
    locks[i] = 1;
    for (let x = Math.floor((a-radius)/size); x <= Math.floor((a+radius)/size); x++)
      for (let y = Math.floor((b-radius)/size); y <= Math.floor((b+radius)/size); y++)
        for (let z = Math.floor((c-radius)/size); z <= Math.floor((c+radius)/size); z++) {
          const key = (x*4096 + y)*4096+z;
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push([a,b,c]);
        }
  }
  for(let i = 0; i < vertices.length; i+=8) {
    const u = vertices[i], v = vertices[i+1], w = vertices[i+2];
    const key = (Math.floor(u/size)*4096+Math.floor(v/size))*4096+Math.floor(w/size);
    const points = buckets.get(key);
    if (points) for(const [x,y,z] of points) {
      if ((x-u)**2+(y-v)**2+(z-w)**2 <= radius*radius) {
        locks[i/8] = 1;
        break;
      }
    }
  }
}

function level(vertices, source, kind, tier) {
  const rich = tier === 'fine';
  const ratios = rich ? [.078, .075, .054, .046, .12] : [.36, .4, .34, .36, .48];
  const count = vertices.length / 8;
  const minimum = rich ? 680 : 240;
  const wanted = Math.max(minimum, Math.round(source.length / 3 * ratios[kind]));
  const attrs = new Float32Array(count * 4);
  for (let i = 0; i < count; ++i) {
    for (let j = 0; j < 4; j++) attrs[i * 4 + j] = vertices[i * 8 + j + 3];
  }
  const locks = new Uint8Array(count);
  let indices, error;
  for (let pass=0;pass<25;pass++) {
    const budget = Math.min(source.length/3, Math.ceil(wanted * (1+pass*.019)) + 2*locks.reduce((a,b)=>a+b,0));
    [indices, error] = simplify.simplifyWithAttributes(
      source, vertices, 8, attrs, 4, [2.25, 2.25, 2.25, .35], locks,
      budget * 3, rich ? 1.0 : 2.5, ['ErrorAbsolute','RegularizeLight','PreserveFolds']
    );
    const bad = repair(indices,vertices);
    if (!bad.size) break;
    console.log(tier,'protect vertices',bad.size);
    if (pass===24) throw Error('Unable to protect silhouette');
    protect(bad,vertices,locks,(rich?3.5:6)+Math.min(pass,4));
  }
  return { indices, error, vertices: compact(vertices,indices) };
}

for (const [id, part] of parts.entries()) {
  const buf = fs.readFileSync('.work/cast-'+id+'.bin');
  const [nv, nf] = new Uint32Array(buf.buffer, buf.byteOffset, 2);
  let vertices = new Float32Array(buf.buffer,buf.byteOffset+8,nv*8);
  let faces = new Uint32Array(buf.buffer,buf.byteOffset+8+nv*32,nf*3);
  for (const tier of ['fine', 'light']) {
    const mesh = level(vertices,faces,part.kind,tier);
    vertices = mesh.vertices;
    faces = mesh.indices;
    console.log(id, part.name, tier, nf,'->',faces.length/3, mesh.error.toFixed(3));
    const out = fs.openSync('.work/'+tier+'-'+id+'.bin','w');
    fs.writeSync(out, new Uint32Array([vertices.length/8,faces.length/3]));
    fs.writeSync(out, vertices);
    fs.writeSync(out, faces);
    fs.closeSync(out);
  }
}
