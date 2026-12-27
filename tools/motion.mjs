// Prepare a native still or fixed-camera animation using the exact browser
// streams and timing. No window, screen capture or browser is involved.
import fs from 'node:fs';
import {unpack} from '../src/geometry.mjs';
import {BloodFilm,stainPatches} from '../src/stains.mjs';
import {dropMesh,Drops} from '../src/drops.mjs';
import {strandMesh,Strands} from '../src/strands.mjs';
import {horsePose,horseSkin} from '../src/horse.mjs';
import {EmblemPulse,TissuePulse} from '../src/pulse.mjs';
import {execFileSync} from 'node:child_process';

const args=process.argv.slice(2);
const subject=['main','toyota'].includes(args[0])?args.shift():'main';
const toyota=subject==='toyota';
const [tier='fine',time='0',rate='60',frames='1']=args;
if(!['fine','light'].includes(tier) ||
    ![rate,frames,time].every(x=>Number.isFinite(+x)) || +rate<=0 ||
    !Number.isSafeInteger(+frames) || +frames<1 || +frames>0xffffffff || +time<0)
  throw Error('Invalid motion parameters');
const prefix='.work/'+subject+'-'+tier;
const folder=toyota?'assets/toyota/':'assets/';
const data=fs.readFileSync(folder+tier+'.bin');
const mesh=await unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
fs.mkdirSync('.work',{recursive:true});
const pending=prefix+'.'+process.pid;
const blood=new BloodFilm(null,toyota);
const pulse=new TissuePulse(toyota);
const emblem=toyota?new EmblemPulse():null;
const strands=new Strands(mesh,blood.sources,blood.channels,toyota);
const shape=strandMesh();
const info=Buffer.from(data.subarray(0,20));
info.writeUInt32LE(strands.fixedCount,12);
const skin=toyota?new Uint8Array(0):horseSkin(mesh);
info.writeUInt32LE(skin.length+mesh.muscles.length,16);
fs.writeFileSync(pending+'.raw',Buffer.concat([info,mesh.points,Buffer.from(strands.indices.buffer),skin,mesh.muscles]));
for(const [src,key] of [[toyota?folder+'plate.png':'photo_2026-12-26_15-15-06.jpg','plate'],
    [folder+'finish.png','finish']]) {
  execFileSync('ffmpeg',['-nostdin','-v','error','-y','-i',src,'-frames:v','1','-f','rawvideo',
    '-pix_fmt','rgb24',pending+'-'+key+'.rgb']);
  fs.renameSync(pending+'-'+key+'.rgb',prefix+'-'+key+'.rgb');
}
const {indices,patches}=stainPatches(mesh,blood.channels);
const drops=new Drops(blood.sources);
const ball=dropMesh();
const out=fs.openSync(pending+'.motion','w');
const write=arr=>fs.writeSync(out,arr);
const header=(...args)=>write(new Uint32Array(args));
header(ball.positions.length,ball.indices.length,indices.length,patches.length,+frames);
header(shape.positions.length,shape.indices.length,strands.width,strands.height);
header(pulse.data.length/4);
write(ball.positions);
write(ball.indices);
write(shape.positions);
write(shape.indices);
write(indices);
for(const {channel,offset,count} of patches) {
  header(offset,count,channel.path.length/4);
  write(channel.path);
}
for(let frame=0;frame<+frames;frame++) {
  blood.update(frame===0?+time:1/(+rate));
  write(pulse.sample(blood.time));
  strands.pose=toyota?emblem.sample(blood.time):horsePose(blood.time);
  write(strands.pose);
  for(const {channel} of patches)write(channel.paint);
  header(drops.sample(blood.time,strands));
  write(strands.data);
  write(strands.offsets);
  write(drops.data.subarray(0,drops.count*10));
  write(drops.anchors.subarray(0,drops.count*4));
}
fs.closeSync(out);
// Keep an already running render on its own uninterrupted stream.
fs.renameSync(pending+'.raw',prefix+'.raw');
fs.renameSync(pending+'.motion',prefix+'.motion');
console.log(prefix,frames,'frames');
