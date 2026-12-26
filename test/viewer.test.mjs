// Execute the offline bundle with in-memory inputs and a GL call recorder.
// No browser, DOM implementation, network or video capture is used here.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {pulseSize,pulseHeight} from '../src/pulse.mjs';

class Control extends EventTarget {
  dataset={};
  style={};
  classList={add(){},remove(){},toggle(){}};
  clientWidth=840;
  clientHeight=630;
  setAttribute(name,value){this[name]=value;}
  click(){this.dispatchEvent(new Event('click'));}
  async decode(){}
}

test('offline startup, on-demand Toyota, paused blood, repeated switches and context recovery',async()=>{
  const page=readFileSync('RadioTrauma.html','utf8');
  const code=page.split('<script type="module">')[1].split('</script>')[0];
  const fields=Object.fromEntries([...page.matchAll(/ id="([\w-]+)"/g)].map(m=>[m[1],new Control()]));
  fields.aspect.value='auto';
  const names=[],errors=[],passes=[],requests=[],poses=[],pulses=[],skinBindings=[];
  const uniforms=new Map();
  let pending, unit, allocated=0;
  const gl=new Proxy({
    canvas:fields.scene,TEXTURE0:0,TEXTURE1:1,TEXTURE2:2,TEXTURE4:4,TEXTURE6:6,
    getExtension:()=>null,getParameter:()=>8192,getInternalformatParameter:()=>[4],
    getShaderParameter:()=>true,getProgramParameter:()=>true,
    checkFramebufferStatus:()=>gl.FRAMEBUFFER_COMPLETE,
    getUniformLocation:(_,name)=>name,
    vertexAttribPointer:(index,...args)=>{if(index===7)skinBindings.push(args);},
    uniform1i:(name,value)=>uniforms.set(name,value),
    uniform3f:(name,...value)=>uniforms.set(name,value),
    uniform4fv:(name,value)=>{
      if(name==='uHorse[0]')poses.push(value.slice());
      uniforms.set(name,value);
    },
    drawElements:(_,n)=>{ if(!uniforms.get('uSamples'))passes.push(n); },
    drawElementsInstanced:(_,n,type,offset,count)=>{
      if(uniforms.get('uThread'))names.push(count);
    },
    createTexture:()=>++allocated,
    activeTexture:value=>{unit=value;},
    texSubImage2D:(_,level,x,y,width,height,format,type,data)=>{
      assert.equal(data.length,width*height*4);
      assert.ok(data.every(Number.isFinite));
      if(unit===gl.TEXTURE4) {
        assert.equal(width,pulseSize);
        assert.equal(height,pulseHeight);
        pulses.push(data.slice());
      }
    }
  },{get:(obj,key)=>obj[key]??(/^[A-Z]/.test(key)?key:()=>({}))});
  fields.scene.getContext=()=>gl;
  const elements=Object.assign(new Control(),{
    getElementById:id=>fields[id],querySelector:id=>fields[id.slice(1)]
  });
  const context=vm.createContext({
    console:{error:e=>errors.push(e)},window:new Control(),document:elements,
    navigator:{hardwareConcurrency:4},matchMedia:()=>new Control(),
    Image:class extends Control {async decode(){assert.match(this.src,/^data:image\/png/);}},
    ResizeObserver:class {observe(){}},
    fetch:async url=>{
      assert.ok(url.startsWith('data:'));
      const bytes=Buffer.from(url.slice(url.indexOf(',')+1),'base64');
      requests.push(bytes.length);
      return {ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),
        text:async()=>bytes.toString('utf8')};
    },
    requestAnimationFrame:fn=>{pending=fn;return 42;},
    setTimeout:()=>0,clearTimeout:()=>{}
  });
  vm.runInContext('"use strict";\n'+code,context);
  const until=async check=>{
    for(let i=0;i<100 && !check() && !errors.length;i++)await new Promise(done=>setTimeout(done,4));
    if(errors.length)throw errors[0];
    assert.ok(check());
  };
  let time=0;
  const step=()=>{const fn=pending;pending=null;fn(time+=17);};
  await until(()=>pending);
  step();
  assert.equal(fields.scene.dataset.model,'original');
  assert.equal(names.at(-1),41);
  assert.equal(poses[0].length,168);
  assert.deepEqual(skinBindings,[[4,gl.UNSIGNED_BYTE,false,0,0]]);
  assert.equal(requests.length,5);
  const original=passes.at(-1);
  fields.play.click();
  fields.drips.click();
  step();
  assert.ok(passes.at(-1)>original);
  const held=uniforms.get('uPose').slice();
  assert.equal(held.length,3);
  const pose=poses.at(-1);
  step();
  assert.deepEqual(uniforms.get('uPose'),held);
  assert.notDeepEqual(poses.at(-1),pose,'the horse moves even with the camera and liquid paused');
  const key=code=>context.window.dispatchEvent(Object.assign(new Event('keydown'),{code}));
  const beforePause=poses.at(-1);
  key('KeyH');
  step();
  assert.deepEqual(poses.at(-1),beforePause);
  assert.equal(pending,null,'idle viewer does not draw continuously');
  key('ArrowRight');
  step();
  const [yaw,pitch,chrome]=uniforms.get('uPose');
  assert.ok(yaw>held[0]);
  assert.equal(pitch,held[1]);
  assert.equal(chrome,held[2],'rotating the camera must not change the material');
  key('KeyH');
  step();
  assert.notDeepEqual(poses.at(-1),beforePause);
  const poseCount=poses.length;
  const previous=names.length;
  const swap=async()=>{
    fields.toyota.click();
    await until(()=>!fields.toyota.disabled);
    step();
  };
  await swap();
  assert.equal(fields.scene.dataset.model,'toyota');
  assert.equal(fields.drips['aria-pressed'],'false');
  assert.equal(uniforms.get('uToyota'),1);
  assert.equal(uniforms.get('uPulse'),4);
  assert.equal(poses.length,poseCount);
  assert.deepEqual(skinBindings[1],[2,gl.SHORT,false,0,0]);
  assert.equal(names.length,previous);
  const resting=pulses.at(-1), angle=uniforms.get('uPose').slice();
  for(let i=0;i<12;i++)step();
  assert.deepEqual(uniforms.get('uPose'),angle);
  assert.notDeepEqual(pulses.at(-1),resting,'Toyota beats with both drips and camera off');
  const beat=pulses.at(-1);
  const start=pulseSize*pulseSize*4;
  assert.notDeepEqual(beat.subarray(start),resting.subarray(start),'letters move during a stationary shot');
  key('KeyH');
  step();
  assert.deepEqual(pulses.at(-1),beat);
  assert.equal(pending,null,'pausing the last animation stops scheduling frames');
  const staticCount=passes.at(-1), textures=allocated;
  fields.drips.click();
  step();
  assert.deepEqual(pulses.at(-1),beat,'blood does not drive the heartbeat');
  assert.ok(passes.at(-1)<staticCount);
  assert.equal(names.at(-1),31);
  key('KeyH');
  step();
  assert.notDeepEqual(pulses.at(-1),beat);
  for(let i=0;i<4;i++) {
    await swap();
    assert.equal(names.at(-1),i%2?31:41);
    assert.equal(uniforms.get('uPulse'),i%2?4:0);
    assert.equal(fields.toyota['aria-pressed'],String(!!(i%2)));
  }
  assert.equal(requests.length,6);
  assert.equal(allocated,textures);
  fields.scene.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(fields.controls.hidden,true);
  fields.scene.dispatchEvent(new Event('webglcontextrestored'));
  step();
  assert.equal(fields.controls.hidden,false);
  assert.equal(names.at(-1),31);
  assert.equal(uniforms.get('uToyota'),1);
  await swap();
  assert.equal(passes.at(-1),original);
  assert.equal(names.at(-1),41);
  assert.deepEqual(errors,[]);
});
