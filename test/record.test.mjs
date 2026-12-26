// Unit-test the encoder boundary with in-memory streams and synthetic events.
// This suite never starts a browser or requests a screen or audio device.
import test from 'node:test';
import assert from 'node:assert/strict';
import {movieSize,fitFrame,durationLabel,recordCanvas,bindVideo} from '../src/record.mjs';

test('recording presets preserve framing across portrait, desktop and rotated windows',()=>{
  const presets={'1:1':[1440,1440],'16:9':[1920,1080],'9:16':[1080,1920]};
  for(const [w,h] of [[391,847],[1440,900],[768,1024],[2312,814],[5120,2880]]) {
    assert.deepEqual(fitFrame(w,h,null),[w,h]);
    for(const [format,size] of Object.entries(presets)) {
      assert.deepEqual(movieSize(w,h,format),size);
      const [vw,vh]=fitFrame(w,h,size);
      assert.ok(vw<=w && vh<=h && (vw===w || vh===h));
      assert.ok(Math.abs(vw/vh-size[0]/size[1])<.01);
    }
  }
  assert.deepEqual(fitFrame(900,1600,[1920,1080]),[900,506]);
  assert.deepEqual(fitFrame(1600,900,[1920,1080]),[1600,900]);
});

test('window encoding uses even dimensions within the H.264 block budget',()=>{
  for(let i=175;i<2400;i++) {
    const [w,h]=movieSize(i,901);
    assert.ok(w>0 && h>0 && w<=1920 && h<=1920);
    assert.equal(w%2+h%2,0);
    assert.ok(Math.ceil(w/16)*Math.ceil(h/16)<=8192);
    assert.ok(Math.abs(w/h-i/901)<.006);
  }
  assert.equal(durationLabel(991),'00:00');
  assert.equal(durationLabel(83489),'01:23');
  assert.equal(durationLabel(3600000),'60:00');
});

function source() {
  const track={stops:0,stop(){this.stops++;}};
  const stream={getTracks:()=>[track]};
  const canvas={width:1440,height:1440,captureStream(rate){
    assert.equal(rate,30);
    return stream;
  }};
  return {canvas,track,stream};
}

class Encoder {
  static isTypeSupported(type){return type.startsWith('video/mp4');}
  constructor(stream,options) {
    this.stream=stream;
    this.mimeType=options.mimeType;
    this.rate=options.videoBitsPerSecond;
    this.state='inactive';
    this.constructor.instance=this;
  }
  start(ms){this.state='recording';this.interval=ms;}
  stop() {
    assert.equal(this.state,'recording');
    this.state='inactive';
    queueMicrotask(()=>{
      this.ondataavailable({data:new Blob(['last'],{type:this.mimeType})});
      this.onstop();
    });
  }
}

test('stopping once collects all chunks including the final asynchronous MP4 chunk',async()=>{
  const {canvas,track,stream}=source();
  let result;
  const recording=recordCanvas(canvas,r=>result=r,Encoder);
  const encoder=Encoder.instance;
  assert.equal(encoder.stream,stream);
  assert.equal(encoder.interval,1000);
  assert.ok(encoder.rate>12_000_000);
  assert.match(encoder.mimeType,/^video\/mp4/);
  encoder.ondataavailable({data:new Blob([])});
  encoder.ondataavailable({data:new Blob(['first'],{type:'application/octet-stream'})});
  recording.stop();
  recording.stop();
  assert.equal(track.stops,0);
  assert.equal(result,undefined);
  await Promise.resolve();
  assert.equal(track.stops,1);
  assert.equal(result.ext,'mp4');
  assert.equal(await result.blob.text(),'firstlast');
  assert.match(result.blob.type,/^video\/mp4/);
  encoder.onstop();
  assert.equal(track.stops,1);
});

test('a failed MP4 start falls back to WebM, actual chunk type wins',async()=>{
  class Fallback extends Encoder {
    static isTypeSupported(type){return type!=='video/webm;codecs=vp9';}
    start(ms) {
      if(this.mimeType.includes('mp4'))throw Error('unavailable');
      super.start(ms);
    }
  }
  const {canvas,track}=source();
  let result;
  const recording=recordCanvas(canvas,r=>result=r,Fallback);
  assert.equal(Fallback.instance.mimeType,'video/webm;codecs=vp8');
  Fallback.instance.ondataavailable({data:new Blob(['early'],{type:'video/webm'})});
  recording.stop();
  await Promise.resolve();
  assert.equal(track.stops,1);
  assert.equal(result.ext,'webm');
  assert.equal(result.blob.type,'video/webm');
  assert.equal(await result.blob.text(),'earlylast');
});

test('a codec can also fail on receiving its first frame, before recording any data',async()=>{
  class Profile extends Encoder {
    static isTypeSupported(type){return ['video/mp4','video/webm'].includes(type);}
  }
  const {canvas,track}=source();
  let result;
  const recording=recordCanvas(canvas,r=>result=r,Profile);
  const rejected=Profile.instance;
  assert.equal(rejected.mimeType,'video/mp4');
  rejected.onerror({error:new Error('encoder rejected input')});
  rejected.onstop();
  assert.equal(result,undefined);
  assert.equal(track.stops,0);
  assert.equal(Profile.instance.mimeType,'video/webm');
  rejected.ondataavailable({data:new Blob(['stale'])});
  rejected.onstop();
  recording.stop();
  await Promise.resolve();
  assert.equal(result.ext,'webm');
  assert.equal(await result.blob.text(),'last');
  assert.equal(track.stops,1);
});

test('unsupported, interrupted and empty recordings do not leak tracks or create empty clips',()=>{
  class Blocked extends Encoder {start(){throw Error('cannot start');}}
  assert.throws(()=>recordCanvas({},()=>{},Encoder),/не поддерживает/);
  const {canvas,track}=source();
  assert.throws(()=>recordCanvas(canvas,()=>{},Blocked),/не поддерживает/);
  assert.equal(track.stops,1);
  let result;
  const recording=recordCanvas(canvas,r=>result=r,Encoder);
  const error=new Error('interrupted');
  Encoder.instance.state='inactive';
  recording.stop();
  Encoder.instance.onerror({error});
  Encoder.instance.onstop();
  recording.stop();
  assert.equal(track.stops,2);
  assert.equal(result.blob,null);
  assert.equal(result.error,error);
});

test('the video controller keeps output size locked until review, then accepts a fresh take',async ctx=>{
  class Control extends EventTarget {
    dataset={};
    classList={toggle(){}};
    setAttribute(key,val){this[key]=val;}
    removeAttribute(key){delete this[key];}
    showModal(){this.open=true;}
    close(){this.open=false;this.dispatchEvent(new Event('close'));}
    click(){this.dispatchEvent(new Event('click'));}
    play(){return Promise.resolve();}
    pause(){}
    load(){}
  }
  const fields={};
  for(const name of ['record','aspect','timer','review','clip','save','notice','ratio','info',
    'controls','close','save-label'])fields[name]=new Control();
  globalThis.document={getElementById:name=>fields[name]};
  globalThis.matchMedia=()=>({matches:false});
  globalThis.MediaRecorder=Encoder;
  ctx.after(()=>{
    delete globalThis.MediaRecorder;
    delete globalThis.matchMedia;
    delete globalThis.document;
  });
  const {canvas,track}=source();
  Object.assign(canvas,{style:{},focus(){}});
  const viewer=Object.assign(new Control(),{clientWidth:1440,clientHeight:900});
  let size;
  const video=bindVideo(canvas,viewer,dims=>size=dims,()=>{});
  fields.aspect.value='9:16';
  fields.aspect.dispatchEvent(new Event('change'));
  assert.equal(canvas.style.width,'506px');
  assert.equal(size,null);
  fields.record.click();
  assert.deepEqual(size,[1080,1920]);
  assert.equal(fields.aspect.disabled,true);
  assert.equal(fields.timer.hidden,false);
  assert.equal(video.active,true);
  viewer.clientWidth=390;
  viewer.clientHeight=844;
  video.layout();
  assert.deepEqual(size,[1080,1920]);
  assert.equal(canvas.style.height,'693px');
  fields.timer.click();
  video.stop();
  assert.equal(fields.record.disabled,true);
  await Promise.resolve();
  assert.equal(track.stops,1);
  assert.equal(fields.timer.hidden,true);
  assert.equal(fields.aspect.disabled,false);
  assert.equal(video.reviewing,true);
  assert.match(fields.save.download,/^RadioTrauma-/);
  assert.match(fields.info.textContent,/1080 × 1920/);
  fields.close.click();
  assert.equal(video.reviewing,false);
  assert.equal(fields.clip.src,undefined);
  fields.aspect.value='1:1';
  canvas.dataset={model:'toyota'};
  video.toggle();
  assert.deepEqual(size,[1440,1440]);
  video.stop();
  await Promise.resolve();
  assert.equal(track.stops,2);
  assert.equal(video.reviewing,true);
  assert.match(fields.save.download,/^Toyota-/);
  fields.close.click();
});
