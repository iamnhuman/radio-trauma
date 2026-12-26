import test from 'node:test';
import assert from 'node:assert/strict';
import {Camera, projectPoint} from '../src/camera.mjs';
import {outputSize} from '../src/stage.mjs';

const near=(a,b,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<epsilon,a+' ≠ '+b);

function settle(camera) {
  let i=0;
  while(camera.step(1/60))assert.ok(i++<300,'camera did not settle');
}

test('motion starts at the photograph, can pause and does not creep when stopped',()=>{
  const c=new Camera();
  assert.equal(c.dripping,true);
  assert.deepEqual(c.state,{yaw:0,pitch:0,x:0,y:0,zoom:1,chrome:0});
  for(let i=0;i<720;i++)c.step(1/60);
  assert.ok(Math.abs(c.state.yaw)>.2);
  c.play(false);
  const paused={...c.state};
  assert.equal(c.step(1/60),false);
  assert.deepEqual(c.state,paused);
  c.play(true);
  c.step(1/60);
  near(c.state.yaw,paused.yaw,.0001);
  assert.equal(c.playing,true);
});

test('manual drag respects tilt limits, damping and shortest route home',()=>{
  const c=new Camera();
  c.rotate(2*Math.PI*4+2.5,Math.PI);
  c.momentum(2.8,1);
  settle(c);
  assert.ok(c.state.pitch<Math.PI/2);
  assert.ok(c.state.yaw>Math.PI*8+2.85);
  c.target.chrome=1;
  c.home();
  assert.ok(Math.abs(c.state.yaw)<=Math.PI);
  settle(c);
  assert.deepEqual(c.state,{yaw:0,pitch:0,x:0,y:0,zoom:1,chrome:1});
});

test('wheel and pinch anchor the indicated point and double tap centres it',()=>{
  const c=new Camera();
  c.zoomTo(2,.52,-.38);
  settle(c);
  near(.52*2+c.state.x,.52);
  near(-.38*2+c.state.y,-.38);
  c.zoomTo(.3,.18,.58);
  settle(c);
  near(c.state.zoom,.64);
  assert.equal(c.state.x,0);
  assert.equal(c.state.y,0);
  c.home();
  settle(c);
  c.zoomTo(2.55,-.55,.33,true);
  settle(c);
  near(-.55*c.state.zoom+c.state.x,0);
  near(.33*c.state.zoom+c.state.y,0);
  c.pan(-.35,.42);
  settle(c);
  near(c.state.x,.55*2.55-.35);
  c.zoomTo(20);
  settle(c);
  near(c.state.zoom,5.5);
});

test('a close-up stays anchored to the front surface on a complete turn',()=>{
  const c=new Camera();
  c.points=new Int16Array([
    12000,8000,-2000,0,0,0,0,0,
    12000,8000,4000,0,0,0,0,0,
    -1000,7000,8000,0,0,0,0,0,
  ]);
  c.zoomTo(3.5,12000/32768,8000/32768,true);
  settle(c);
  c.rotate(2*Math.PI,1.05);
  assert.equal(c.pivot[2],4000/32768);
  for(let i=0;i<120;i++) {
    c.step(1/60);
    const [x,y]=projectPoint(c.pivot,c.state);
    near(x*c.state.zoom+c.state.x,0);
    near(y*c.state.zoom+c.state.y,0);
  }
  c.home();
  settle(c);
  assert.equal(c.pivot,null);
  near(c.state.x,0);
  near(c.state.y,0);
});

test('reduced motion still allows immediate material and camera changes',()=>{
  const c=new Camera(true);
  assert.equal(c.dripping,true);
  assert.equal(c.playing,false);
  c.rotate(.5,-.3);
  c.momentum(2,1);
  c.target.chrome=1;
  assert.equal(c.step(.01),false);
  near(c.state.yaw,.5);
  near(c.state.pitch,-.3);
  near(c.state.chrome,1);
  c.home();
  assert.equal(c.step(.01),false);
  near(c.state.yaw,0);
});

test('drawing buffer stays bounded on retina displays and extreme ratios',()=>{
  for(const [w,h,dpr,mobile] of [[390,844,3,true],[1920,1080,2,false],
    [4096,2160,1,false],[1280,720,1,false],[844,390,3,true],[5600,320,2,false]]) {
    const [a,b]=outputSize(w,h,dpr,mobile,4096);
    assert.ok(a<=4096 && b<=4096 && a>0 && b>0);
    assert.ok(a*b<=(mobile?2.11:4.21)*1e6);
    near(a/b,w/h,.03);
  }
});
