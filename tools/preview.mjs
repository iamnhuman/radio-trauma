// Render the actual letter meshes without the lower group, UI or browser.
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {unpack} from '../src/geometry.mjs';

const run=(tool,...args)=>execFileSync(tool,args,{stdio:'inherit'});
const ffmpeg=(...args)=>run('ffmpeg','-nostdin','-v','error','-y',...args);
const data=readFileSync('assets/fine.bin');
const mesh=await unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
const indices=new Uint32Array(mesh.faces.buffer);
// Every triangle belongs to one object. The first 14 form the logo.
const faces=indices.filter(i=>mesh.points[16*i+14]<14);
if(!faces.length || faces.length%3)throw Error('Invalid logo mesh');
const header=new Uint32Array([data.readUInt32LE(0),mesh.points.length/16,faces.length,0,0]);
mkdirSync('.work',{recursive:true});
writeFileSync('.work/title.raw',Buffer.concat([Buffer.from(header.buffer),mesh.points,Buffer.from(faces.buffer)]));
run(process.env.CXX||'c++','-std=c++20','-O3','tools/study.cpp','-framework','OpenGL','-o','.work/study');
for(const [src,dest] of [['photo_2026-12-26_15-15-06.jpg','plate'],['assets/finish.png','finish']]) {
  ffmpeg('-i',src,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','.work/'+dest+'.rgb');
}
run('.work/study','-6','2','0','2400x1260','.97','.002','-.424','.17','title','.work/card.rgba');
ffmpeg('-f','rawvideo','-pixel_format','rgba','-video_size','2400x1260','-i','.work/card.rgba',
  '-vf','scale=1200:630:flags=lanczos,format=yuvj444p','-frames:v','1','-q:v','2','.work/card.jpg');
renameSync('.work/card.jpg','assets/radiotrauma-preview.jpg');
