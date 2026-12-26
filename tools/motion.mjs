// Prepare a native still or fixed-camera animation using the exact browser
// streams and timing. No window, screen capture or browser is involved.
import fs from 'node:fs';
import {unpack} from '../src/geometry.mjs';
import {BloodFilm,stainPatches} from '../src/stains.mjs';
import {dropMesh,Drops} from '../src/drops.mjs';

const args=process.argv.slice(2);
if(args[0]==='main')args.shift();
const [tier='fine',time='0',rate='60',frames='1']=args;
if(!['fine','light'].includes(tier) ||
    ![rate,frames,time].every(x=>Number.isFinite(+x)) || +rate<=0 ||
    !Number.isSafeInteger(+frames) || +frames<1 || +frames>0xffffffff || +time<0)
  throw Error('Invalid motion parameters');
const prefix='.work/main-'+tier;
const data=fs.readFileSync('assets/'+tier+'.bin');
const mesh=await unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
fs.mkdirSync('.work',{recursive:true});
const pending=prefix+'.'+process.pid;
fs.writeFileSync(pending+'.raw',Buffer.concat([data.subarray(0,20),mesh.points,mesh.faces]));
const blood=new BloodFilm();
const {indices,patches}=stainPatches(mesh,blood.channels);
const drops=new Drops(blood.sources);
const ball=dropMesh(20,20);
const out=fs.openSync(pending+'.motion','w');
const write=arr=>fs.writeSync(out,arr);
const header=(...args)=>write(new Uint32Array(args));
header(ball.positions.length,ball.indices.length,indices.length,patches.length,+frames);
write(ball.positions);
write(ball.indices);
write(indices);
for(const {channel,offset,count} of patches) {
  header(offset,count,channel.path.length/4);
  write(channel.path);
}
for(let frame=0;frame<+frames;frame++) {
  blood.update(frame===0?+time:1/(+rate));
  for(const {channel} of patches)write(channel.paint);
  header(drops.sample(blood.time));
  write(drops.data.subarray(0,drops.count*10));
}
fs.closeSync(out);
// Keep an already running render on its own uninterrupted stream.
fs.renameSync(pending+'.raw',prefix+'.raw');
fs.renameSync(pending+'.motion',prefix+'.motion');
console.log(prefix,frames,'frames');
