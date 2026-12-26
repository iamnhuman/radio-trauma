// Exercise the event handlers with in-memory event targets, without a browser.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Camera} from '../src/camera.mjs';
import {bindControls} from '../src/controls.mjs';

class Target {
  handlers={};
  dataset={};
  classList={toggle(){},add(){},remove(){}};
  clientWidth=900;
  clientHeight=900;
  addEventListener(name,callback) { this.handlers[name]=callback; }
  setAttribute(name,value) { this[name]=value; }
  setPointerCapture() {}
  getBoundingClientRect() {return {left:0,top:0,width:this.clientWidth,height:this.clientHeight};}
  emit(type,fields={}) {
    this.handlers[type]({type,target:this,preventDefault(){},...fields});
  }
}

test('drag, wheel, desktop shortcuts, two touches, double tap and pointer cancel',async ctx=>{
  const targets={};
  for(const id of ['viewer','scene','finish','play','reset','screen','drips','erase','toyota']) targets[id]=new Target();
  globalThis.document={getElementById:id=>targets[id]};
  globalThis.window=new Target();
  const preference=new Target();
  globalThis.matchMedia=()=>preference;
  ctx.mock.method(globalThis,'setTimeout',()=>0);
  const c=new Camera(true);
  let paints=0;
  const video={reviewing:false,n:0,toggle(){this.n++;}};
  let erased=0;
  let swaps=0;
  bindControls(c,()=>paints++,video,()=>erased++,async()=>{
    targets.scene.dataset.model=++swaps%2?'toyota':'original';
  });
  assert.equal(c.dripping,true);
  assert.equal(targets.drips['aria-pressed'],'true');
  preference.emit('change',{matches:true});
  assert.equal(c.playing,false);
  assert.equal(c.horseMoving,true);
  window.emit('keydown',{code:'KeyH'});
  window.emit('keydown',{code:'KeyH',repeat:true});
  assert.equal(c.horseMoving,false);
  window.emit('keydown',{code:'KeyH'});
  assert.equal(c.horseMoving,true);
  const pausedPaints=paints;
  for(const code of ['KeyL','BracketLeft','BracketRight'])window.emit('keydown',{code});
  assert.equal(paints,pausedPaints);
  assert.equal(c.dripping,true);
  targets.drips.emit('click');
  assert.equal(c.dripping,false);
  targets.drips.emit('click');
  assert.equal(c.dripping,true);
  let time=500;
  const pointer=(type,pointerId,clientX,clientY)=>targets.scene.emit('pointer'+type,{
    pointerId,clientX,clientY,button:0,timeStamp:time+=16,pointerType:'touch',
  });
  const tick=()=>c.step(1/60);
  pointer('down',1,400,300);
  pointer('move',1,500,430);
  pointer('up',1,500,430);
  tick();
  assert.ok(c.state.yaw>.25 && c.state.pitch>.25);
  targets.reset.emit('click');
  tick();
  assert.equal(c.state.yaw,0);
  targets.scene.emit('wheel',{deltaMode:0,deltaY:-100,clientX:450,clientY:450});
  tick();
  assert.ok(c.state.zoom>1);
  const first=c.state.zoom;
  pointer('down',1,300,450);
  pointer('down',2,600,450);
  pointer('move',2,760,450);
  pointer('up',2,760,450);
  pointer('move',1,250,450);
  pointer('up',1,250,450);
  tick();
  assert.ok(c.state.zoom>first*1.5);
  assert.equal(c.state.yaw,0);
  targets.reset.emit('click');
  tick();
  for(let i=0;i<2;i++) {
    pointer('down',3,280,460);
    pointer('up',3,280,460);
  }
  tick();
  assert.equal(c.state.zoom,2.55);
  assert.ok(c.state.x>.3);
  targets.finish.emit('click');
  tick();
  assert.equal(c.state.chrome,1);
  window.emit('keydown',{code:'KeyC'});
  tick();
  assert.equal(c.state.chrome,0);
  targets.play.emit('click');
  assert.equal(c.playing,true);
  window.emit('keydown',{code:'Space'});
  assert.equal(c.playing,false);
  assert.equal(c.dripping,true,'camera interaction never disables drops');
  window.emit('keydown',{code:'KeyD'});
  assert.equal(c.dripping,false);
  targets.toyota.emit('click');
  window.emit('keydown',{code:'KeyT'});
  assert.equal(targets.toyota['aria-busy'],'true');
  await Promise.resolve();
  assert.equal(swaps,1);
  assert.equal(targets.toyota['aria-pressed'],'true');
  assert.equal(targets.toyota['aria-label'],'Вернуть RadioTrauma');
  assert.equal(c.dripping,false);
  assert.equal(c.toyotaPulsing,true);
  window.emit('keydown',{code:'KeyH'});
  window.emit('keydown',{code:'KeyH',repeat:true});
  assert.equal(c.toyotaPulsing,false);
  assert.equal(c.horseMoving,true,'Toyota has no horse');
  window.emit('keydown',{code:'KeyT',repeat:true});
  window.emit('keydown',{code:'KeyT'});
  await Promise.resolve();
  assert.equal(swaps,2);
  assert.equal(c.toyotaPulsing,false,'a model switch keeps each motion setting');
  assert.equal(c.horseMoving,true);
  assert.equal(targets.toyota['aria-pressed'],'false');
  assert.equal(targets.toyota['aria-label'],'Включить Toyota');
  assert.equal(erased,0);
  targets.erase.emit('click');
  window.emit('keydown',{code:'KeyX'});
  assert.equal(erased,2);
  window.emit('keydown',{code:'KeyR'});
  window.emit('keydown',{code:'KeyR',repeat:true});
  assert.equal(video.n,1);
  video.reviewing=true;
  window.emit('keydown',{code:'KeyR'});
  window.emit('keydown',{code:'KeyT'});
  assert.equal(swaps,2);
  assert.equal(video.n,1);
  video.reviewing=false;
  pointer('down',4,230,700);
  pointer('cancel',4,230,700);
  pointer('move',4,900,900);
  tick();
  assert.equal(c.state.pitch,0);
  window.emit('keydown',{code:'Digit0'});
  tick();
  assert.equal(c.state.zoom,1);
  // In a wide window the portrait canvas has large margins on both sides.
  // Zoom at the exact centre of that canvas must not introduce a pan.
  targets.scene.clientWidth=506;
  targets.scene.getBoundingClientRect=()=>({left:467,top:0,width:506,height:900});
  targets.scene.emit('wheel',{deltaMode:0,deltaY:-150,clientX:720,clientY:450});
  tick();
  assert.ok(c.state.zoom>1);
  assert.equal(c.state.x,0);
  assert.equal(c.state.y,0);
  assert.ok(paints>9);
});
