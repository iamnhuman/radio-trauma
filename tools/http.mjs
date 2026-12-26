// Only check HTTP headers. Runtime assets and the GLB are validated from disk.
import {stat,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {pageFor} from '../server.mjs';

const root='http://127.0.0.1:'+(process.env.PORT||4178);
const paths=['/','/src/style.css','/src/app.mjs','/src/camera.mjs','/src/controls.mjs',
  '/src/geometry.mjs','/src/stage.mjs','/src/vendor/meshopt_decoder.mjs',
  '/src/outlets.mjs','/src/drops.mjs','/src/record.mjs',
  '/src/toyota.mjs','/src/strands.mjs','/src/horse.mjs','/src/pulse.mjs','/assets/toyota/plate.png','/assets/toyota/finish.png',
  '/assets/toyota/fine.bin','/assets/toyota/light.bin','/Toyota.glb',
  '/src/stains.mjs','/assets/radiotrauma-preview.jpg',
  '/src/sculpture.vert','/src/sculpture.frag','/src/film.vert','/src/film.frag',
  '/photo_2026-12-26_15-15-06.jpg','/assets/finish.png','/assets/fine.bin','/assets/light.bin'];
for (const path of paths) {
  const r=await fetch(root+path,{method:'HEAD'});
  const file=new URL(root+path).pathname;
  const size=file==='/'?Buffer.byteLength(pageFor(await readFile('index.html','utf8'),process.env.SITE_URL||root)):
    (await stat('.'+file)).size;
  assert.equal(r.status,200,path);
  assert.equal(+r.headers.get('content-length'),size,path);
  assert.equal(r.headers.get('cache-control'),'no-cache');
  if(file==='/')assert.match(r.headers.get('content-type'),/text\/html/);
  if(file.endsWith('.jpg'))assert.equal(r.headers.get('content-type'),'image/jpeg');
  if(path.endsWith('.mjs')) assert.match(r.headers.get('content-type'),/javascript/);
  console.log(r.status,size,path);
}
assert.equal((await fetch(root+'/tools/prepare.py',{method:'HEAD'})).status,404);
