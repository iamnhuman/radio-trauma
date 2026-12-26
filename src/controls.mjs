const select=id=>document.getElementById(id);
const label=(button,text)=>{
  button.dataset.label=text;
  button.setAttribute('aria-label',text);
};

export function bindControls(camera,redraw,video,clearFilm,switchModel) {
  const canvas=select('scene'), viewer=select('viewer');
  const finish=select('finish'), play=select('play'), reset=select('reset'), screen=select('screen');
  const drips=select('drips'), toyota=select('toyota');
  const pointers=new Map();
  let idleTimer, lastTap, velocity=[0,0], lastDrag=0;

  function show() {
    viewer.classList.remove('quiet');
    clearTimeout(idleTimer);
    idleTimer=setTimeout(()=>viewer.classList.add('quiet'),3000);
  }
  function sync() {
    play.classList.toggle('paused',!camera.playing);
    label(play,camera.playing?'Остановить камеру':'Включить движение камеры');
    drips.setAttribute('aria-pressed',String(camera.dripping));
    label(drips,camera.dripping?'Выключить капли':'Включить капли');
    finish.setAttribute('aria-pressed',String(!!camera.target.chrome));
    label(finish,camera.target.chrome?'Исходный материал':'Хром');
    redraw();
  }
  function togglePlay() { camera.play(!camera.playing); sync(); }
  function toggleDrops() { camera.dripping=!camera.dripping; sync(); }
  async function toggleModel() {
    if(toyota.disabled || video.reviewing)return;
    toyota.disabled=true;
    toyota.setAttribute('aria-busy','true');
    label(toyota,'Загружаю модель…');
    try {
      await switchModel();
    } catch(error) {
      console.error(error);
      video.warn('Не удалось загрузить модель. Попробуйте ещё раз.');
    } finally {
      const active=canvas.dataset.model==='toyota';
      toyota.setAttribute('aria-pressed',String(active));
      label(toyota,active?'Вернуть RadioTrauma':'Включить Toyota');
      toyota.setAttribute('aria-busy','false');
      toyota.disabled=false;
      sync();
    }
  }
  function erase() { clearFilm();sync(); }
  function toggleFinish() { camera.target.chrome=1-camera.target.chrome; sync(); }
  function home() { camera.home(); sync(); }
  function expanded() {
    const active=document.fullscreenElement===viewer;
    screen.classList.toggle('expanded',active);
    label(screen,active?'Выйти из полного экрана':'На весь экран');
    redraw();
  }
  function fullscreen() {
    if(screen.hidden)return;
    const action=document.fullscreenElement ? document.exitFullscreen() : viewer.requestFullscreen();
    action?.catch(()=>{screen.hidden=true;});
  }
  finish.addEventListener('click',toggleFinish);
  drips.addEventListener('click',toggleDrops);
  toyota.addEventListener('click',toggleModel);
  select('erase').addEventListener('click',erase);
  play.addEventListener('click',togglePlay);
  reset.addEventListener('click',home);
  if(document.fullscreenEnabled && viewer.requestFullscreen) {
    screen.hidden=false;
    screen.addEventListener('click',fullscreen);
    document.addEventListener('fullscreenchange',expanded);
  }

  const edge=()=>Math.max(1,Math.min(canvas.clientWidth,canvas.clientHeight));
  const local=(x,y)=>{
    const rect=canvas.getBoundingClientRect();
    return [(2*(x-rect.left)-rect.width)/edge(),(rect.height-2*(y-rect.top))/edge()];
  };
  const gesture=()=>{
    const [a,b]=pointers.values();
    return {
      x:(a.x+b.x)*.5, y:(a.y+b.y)*.5,
      span:Math.max(8,Math.hypot(a.x-b.x,a.y-b.y)),
    };
  };
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('pointerdown',e=>{
    if(pointers.size>=2 || e.button>2)return;
    canvas.setPointerCapture(e.pointerId);
    const p={x:e.clientX,y:e.clientY,time:e.timeStamp,down:e.timeStamp,dist:0,
      pan:e.button!==0 || e.shiftKey, pinched:false};
    pointers.set(e.pointerId,p);
    if(pointers.size===2) for(const hit of pointers.values())hit.pinched=true;
    camera.vx=camera.vy=0;
    velocity=[0,0];
    lastDrag=0;
    show();
  });
  canvas.addEventListener('pointermove',e=>{
    const p=pointers.get(e.pointerId);
    if(!p)return;
    const dx=e.clientX-p.x, dy=e.clientY-p.y;
    if(dx===0 && dy===0)return;
    const scale=edge();
    p.dist+=Math.hypot(dx,dy);
    if(pointers.size===2) {
      const before=gesture();
      p.x=e.clientX;
      p.y=e.clientY;
      const next=gesture();
      camera.zoomTo(camera.target.zoom*next.span/before.span,...local(before.x,before.y));
      camera.pan(2*(next.x-before.x)/scale,-2*(next.y-before.y)/scale);
    } else if(p.pan || p.pinched || e.shiftKey) {
      camera.pan(2*dx/scale,-2*dy/scale);
    } else {
      const speed=(e.pointerType==='touch'?4.2:3.65)/scale/Math.sqrt(camera.target.zoom);
      camera.rotate(dx*speed,dy*speed);
      const elapsed=Math.max(8,e.timeStamp-p.time)*.001;
      velocity=[.44*velocity[0]+.56*speed*dx/elapsed,.44*velocity[1]+.56*speed*dy/elapsed];
      lastDrag=e.timeStamp;
    }
    p.time=e.timeStamp;
    p.x=e.clientX;
    p.y=e.clientY;
    viewer.classList.add('dragging');
    sync();
  });

  function release(e) {
    const p=pointers.get(e.pointerId);
    if(!p)return;
    pointers.delete(e.pointerId);
    if(!pointers.size) {
      viewer.classList.remove('dragging');
      show();
    }
    if(e.type!=='pointerup' || p.pinched || p.pan || e.shiftKey) {
      velocity=[0,0];
      lastTap=null;
      return;
    }
    if(p.dist<7 && e.timeStamp-p.down<420) {
      if(lastTap && e.timeStamp-lastTap.t<335 && Math.hypot(lastTap.x-p.x,lastTap.y-p.y)<29) {
        if(camera.target.zoom>1.35) {
          camera.zoomTo(1);
          camera.target.x=camera.target.y=0;
        } else {
          camera.zoomTo(2.55,...local(p.x,p.y),true);
        }
        lastTap=null;
      } else lastTap={x:p.x,y:p.y,t:e.timeStamp};
    } else {
      lastTap=null;
      if(e.timeStamp-lastDrag<70)camera.momentum(...velocity);
    }
    sync();
  }
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,release);
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    const unit=e.deltaMode===1?16:e.deltaMode===2?edge():1;
    const step=Math.max(-.48,Math.min(.48,e.deltaY*unit*(e.ctrlKey ? .009 : .0016)));
    camera.zoomTo(camera.target.zoom*Math.exp(-step),...local(e.clientX,e.clientY));
    sync();
  },{passive:false});

  window.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||video.reviewing||e.target.closest?.('select,dialog'))return;
    if(e.target.closest?.('button') && (e.code==='Space'||e.code==='Enter'))return;
    const spin=e.shiftKey ? .19 : .085;
    switch(e.code) {
      case 'Space': if(!e.repeat)togglePlay(); break;
      case 'KeyC': if(!e.repeat)toggleFinish(); break;
      case 'KeyD': if(!e.repeat)toggleDrops(); break;
      case 'KeyH':
        if(e.repeat)break;
        if(canvas.dataset.model==='toyota')camera.toyotaPulsing=!camera.toyotaPulsing;
        else camera.horseMoving=!camera.horseMoving;
        break;
      case 'KeyT': if(!e.repeat)toggleModel(); break;
      case 'KeyX': if(!e.repeat)erase(); break;
      case 'KeyR': if(!e.repeat)video.toggle(); break;
      case 'KeyF': if(!e.repeat)fullscreen(); break;
      case 'Digit0': case 'Numpad0': case 'Home': home(); break;
      case 'Equal': case 'NumpadAdd': camera.zoomTo(camera.target.zoom*1.18); break;
      case 'Minus': case 'NumpadSubtract': camera.zoomTo(camera.target.zoom/1.18); break;
      case 'ArrowRight': camera.rotate(spin,0); break;
      case 'ArrowLeft': camera.rotate(-spin,0); break;
      case 'ArrowUp': camera.rotate(0,-spin); break;
      case 'ArrowDown': camera.rotate(0,spin); break;
      default: return;
    }
    e.preventDefault();
    show();
    sync();
  });
  viewer.addEventListener('pointermove',show,{passive:true});
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  reduced.addEventListener('change',e=>{
    camera.reduced=e.matches;
    if(e.matches)camera.stop();
    sync();
  });
  show();
  sync();
}
