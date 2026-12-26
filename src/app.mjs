import {Camera} from './camera.mjs';
import {bindControls} from './controls.mjs';
import {Stage,loadAssets,loadModel} from './stage.mjs';
import {bindVideo} from './record.mjs';
import {BloodFilm} from './stains.mjs';

const canvas=document.querySelector('#scene');
const viewer=document.querySelector('#viewer');
const controls=document.querySelector('#controls');
const status=document.querySelector('#message');
let storage;
try {storage=window.localStorage;} catch { /* Keep working without persistent storage. */ }
let bloodFilm=new BloodFilm(storage);
const gl=canvas.getContext('webgl2',{
  alpha:false,antialias:false,depth:false,stencil:false,
  premultipliedAlpha:false,preserveDrawingBuffer:false
});
const camera=new Camera(matchMedia('(prefers-reduced-motion: reduce)').matches);
const small=matchMedia('(pointer:coarse) and (max-width: 1024px)').matches ||
  navigator.hardwareConcurrency<=4 || navigator.connection?.saveData;
const tier=small?'light':'fine';
const models=new Map();
let assets, stage, video, handle=0, last=0, sum=0, samples=0;
let bound=false, lost=false;

async function switchModel() {
  if(!stage || lost)return;
  const next=!assets.scene.toyota;
  if(!models.has(next)) {
    const scene=await loadModel(tier);
    models.set(next,{scene,film:new BloodFilm(storage,true)});
  }
  if(!stage || lost)return;
  const entry=models.get(next);
  stage.setModel(entry.scene,entry.film);
  models.get(!next).view={...camera.state};
  bloodFilm.save();
  bloodFilm=entry.film;
  assets.scene=entry.scene;
  camera.setModel(entry.scene.mesh,entry.view);
  canvas.dataset.model=next?'toyota':'original';
  canvas.setAttribute('aria-label','Объёмная композиция '+(next?'Toyota':'RadioTrauma'));
  last=sum=samples=0;
  request();
}

function request() {
  if(!handle && !document.hidden && !video?.reviewing && stage && !lost)handle=requestAnimationFrame(frame);
}
function paint() {
  stage.draw(camera.state,camera.dripping?bloodFilm.time:null,assets.scene.motionTime);
}
function frame(time) {
  handle=0;
  if(lost || document.hidden || !stage || video.reviewing) {
    last=0;
    return;
  }
  const interval=last?time-last:0;
  last=time;
  const dt=interval?Math.min(.12,interval*.001):1/60;
  if(camera.dripping)bloodFilm.update(dt);
  const {scene}=assets;
  const animated=scene.toyota?camera.toyotaPulsing:camera.horseMoving;
  if(animated)scene.motionTime+=dt;
  const moving=camera.step(dt) || animated || camera.dripping || video.active;
  paint();
  video.tick();
  // On sustained slow devices spend fewer pixels on multisampling. Keep
  // mesh detail, full-resolution maps and interaction independent of fps.
  if (moving && !video.active && interval>0 && interval<220 && stage.quality>.69) {
    sum+=interval;
    if (++samples===80) {
      if (sum/samples>37) stage.resize(stage.quality*.82);
      samples=sum=0;
    }
  }
  if(moving)request();
  else last=0;
}
function fallback(text) {
  viewer.classList.remove('ready');
  controls.hidden=true;
  status.hidden=false;
  status.classList.remove('loading');
  status.textContent=text;
}
function ready() {
  if(lost || !assets)return;
  camera.points=new Int16Array(assets.scene.mesh.points.buffer);
  stage=new Stage(gl,assets,small,bloodFilm);
  if(!bound) {
    video=bindVideo(canvas,viewer,size=>{
      if(!stage || lost)return;
      stage.resize(stage.quality,size);
      paint();
      request();
    },request);
    bindControls(camera,request,video,()=>bloodFilm.clear(),switchModel);
    new ResizeObserver(video.layout).observe(viewer);
    window.addEventListener('resize',video.layout);
    window.addEventListener('pagehide',()=>{bloodFilm.save();video.stop();});
    document.addEventListener('visibilitychange',()=>{
      last=0;
      if(document.hidden){bloodFilm.save();video.stop();}
      else request();
    });
    bound=true;
  }
  video.layout();
  status.hidden=true;
  controls.hidden=false;
  viewer.classList.add('ready');
  request();
}
function failed(error) {
  console.error(error);
  fallback('Не удалось загрузить модель. Обновите страницу, чтобы попробовать снова.');
}
if(!gl) {
  fallback('Показано изображение. Для вращения модели нужен WebGL 2.');
} else {
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    lost=true;
    stage=null;
    last=0;
    video?.stop();
    fallback('Восстанавливаю 3D…');
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    lost=false;
    try {ready();} catch(error) {failed(error);}
  });
  loadAssets(tier,document.querySelector('#plate')).then(result=>{
    assets=result;
    models.set(false,{scene:assets.scene,film:bloodFilm});
    canvas.dataset.model='original';
    ready();
  }).catch(failed);
}
