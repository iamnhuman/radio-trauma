import { MeshoptDecoder } from './vendor/meshopt_decoder.mjs';

export async function unpack(data) {
  const header = new Uint32Array(data, 0, 5);
  const [magic, vertices, indices, vb, ib] = header;
  if (magic !== 0x31415254 || 20 + vb + ib !== data.byteLength ||
      !vertices || vertices > 2_000_000 || !indices || indices > 12_000_000 || indices % 3) {
    throw new Error('Неверный формат 3D-модели');
  }
  await MeshoptDecoder.ready;
  const points = new Uint8Array(vertices * 16);
  const faces = new Uint8Array(indices * 4);
  MeshoptDecoder.decodeVertexBuffer(points, vertices, 16, new Uint8Array(data, 20, vb));
  MeshoptDecoder.decodeIndexBuffer(faces, indices, 4, new Uint8Array(data, 20 + vb, ib));
  return {points, faces, indices, envelope: bounds(new Int16Array(points.buffer))};
}

// Cluster the cast in XY. Every vertex is inside one of these small boxes,
// whose projected corners give a conservative fit also in perspective.
function bounds(shorts) {
  const boxes = new Map();
  for (let i=0; i<shorts.length; i+=8) {
    const x=shorts[i], y=shorts[i+1], z=shorts[i+2];
    const cell = ((x+32768) >> 12)*16 + ((y+32768) >> 12);
    const box = boxes.get(cell);
    if (!box) {
      boxes.set(cell, [x,y,z,x,y,z]);
      continue;
    }
    box[0]=Math.min(box[0],x); box[3]=Math.max(box[3],x);
    box[1]=Math.min(box[1],y); box[4]=Math.max(box[4],y);
    box[2]=Math.min(box[2],z); box[5]=Math.max(box[5],z);
  }
  const corners=[];
  for (const box of boxes.values()) {
    for(let j=0; j<8; ++j) {
      corners.push(box[j&1?3:0]/32768, box[j&2?4:1]/32768, box[j&4?5:2]/32768);
    }
  }
  return new Float32Array(corners);
}
