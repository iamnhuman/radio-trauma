// Keep the H.264 frame within 1080p's pixel budget and make both dimensions
// even for 4:2:0 encoders. A square keeps all the detail of the central cast.
export function movieSize(width,height,format='auto',maxSize=1920) {
  const preset={'1:1':[1440,1440],'9:16':[1080,1920],'16:9':[1920,1080]}[format];
  const [w,h]=preset || [Math.max(1,width),Math.max(1,height)];
  let scale=Math.min(Math.min(1920,maxSize)/Math.max(w,h),Math.sqrt(2073600/(w*h)));
  const even=n=>Math.max(2,2*Math.round(n*scale/2));
  // Cropped 16x16 edge blocks still count towards the AVC level 4 limit.
  while(Math.ceil(even(w)/16)*Math.ceil(even(h)/16)>8192)scale*=.998;
  return [even(w),even(h)];
}

export function fitFrame(width,height,size) {
  if(!size)return [width,height];
  const scale=Math.min(width/size[0],height/size[1]);
  return size.map(n=>Math.round(n*scale));
}

export function durationLabel(ms) {
  const seconds=Math.max(0,Math.floor(ms/1000));
  const pad=n=>String(n).padStart(2,'0');
  return pad(Math.floor(seconds/60))+':'+pad(seconds%60);
}

const formats=[
  'video/mp4;codecs=avc1.4D4028','video/mp4;codecs=avc1.42E028','video/mp4',
  'video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm',''
];
const unavailable='Этот браузер не поддерживает запись сцены. Попробуйте другой браузер.';

// Capture the WebGL canvas directly. No microphone, display capture, UI or
// framebuffer readback. Some platforms advertise codecs they cannot start.
export function recordCanvas(canvas,onend,Recorder=globalThis.MediaRecorder) {
  if(!Recorder || !canvas.captureStream)throw new Error(unavailable);
  const stream=canvas.captureStream(30);
  const release=()=>stream.getTracks().forEach(track=>track.stop());
  const videoBitsPerSecond=Math.max(6_000_000,Math.round(canvas.width*canvas.height*8));
  const parts=[], candidates=formats.values();
  let encoder, requested, started, stopped, failure, finished=false;
  function finish() {
    if(finished)return;
    // Hardware encoders may reject a profile asynchronously on the first
    // frame. Only retry when there's no footage to lose and Stop wasn't hit.
    if(failure && !parts.length && stopped===undefined && performance.now()-started<1200 &&
       stream.getTracks().some(t=>t.readyState!=='ended') && startNext())return;
    finished=true;
    release();
    const type=[parts[0]?.type,encoder.mimeType,requested].find(t=>/^video\/(mp4|webm)/i.test(t));
    const ext=/^video\/mp4/i.test(type)?'mp4':'webm';
    const blob=parts.length?new Blob(parts,{type:type || 'video/'+ext}):null;
    parts.length=0;
    onend({blob,ext,ms:(stopped??performance.now())-started,error:failure});
  }
  function startNext() {
    for(const mimeType of candidates) {
      let next;
      try {
        if(mimeType && Recorder.isTypeSupported && !Recorder.isTypeSupported(mimeType))continue;
        next=new Recorder(stream,mimeType?{mimeType,videoBitsPerSecond}:{});
        next.ondataavailable=e=>{ if(e.data?.size && !finished && next===encoder)parts.push(e.data); };
        next.onerror=e=>{ if(next===encoder)failure=e.error || new Error('Ошибка записи'); };
        next.onstop=()=>{ if(next===encoder)finish(); };
        next.start(1000);
        encoder=next;
        requested=mimeType;
        started=performance.now();
        failure=null;
        return true;
      } catch {
        if(next)next.onstop=next.onerror=next.ondataavailable=null;
      }
    }
    return false;
  }
  if(!startNext()) {
    release();
    throw new Error(unavailable);
  }
  return {
    get started(){return started;},
    stop() {
      if(stopped!==undefined || finished)return;
      stopped=performance.now();
      // Keep collecting through the final data event before releasing tracks.
      try { if(encoder.state!=='inactive')encoder.stop(); }
      catch(error) { failure=error; finish(); }
    }
  };
}

export function bindVideo(canvas,viewer,resize,redraw) {
  const get=id=>document.getElementById(id);
  const record=get('record'), aspect=get('aspect'), timer=get('timer');
  const dialog=get('review'), clip=get('clip'), save=get('save'), notice=get('notice');
  let take=null, fixed=null, ending=false, url, hideNotice, subject;

  function layout() {
    const w=viewer.clientWidth, h=viewer.clientHeight;
    const size=fixed || (aspect.value==='auto'?null:movieSize(w,h,aspect.value));
    const [width,height]=fitFrame(w,h,size);
    canvas.style.width=width+'px';
    canvas.style.height=height+'px';
    viewer.classList.toggle('framed',aspect.value!=='auto');
    get('ratio').textContent=aspect.value==='auto'?'':aspect.value;
    resize(fixed);
  }
  function update() {
    const active=!!take;
    const label=ending?'Завершаю запись':active?'Остановить запись':'Записать видео';
    viewer.classList.toggle('recording',active);
    record.dataset.label=label;
    record.setAttribute('aria-label',label);
    record.setAttribute('aria-pressed',String(active));
    record.disabled=ending;
    timer.hidden=!active;
    aspect.disabled=active;
  }
  function tick() {
    if(!take || ending)return;
    const time=durationLabel(performance.now()-take.started);
    if(timer.textContent!==time)timer.textContent=time;
  }
  function warn(text) {
    clearTimeout(hideNotice);
    notice.textContent=text;
    notice.hidden=false;
    hideNotice=setTimeout(()=>notice.hidden=true,6500);
  }
  function cleanup() {
    clip.pause();
    clip.removeAttribute('src');
    clip.load();
    save.removeAttribute('href');
    URL.revokeObjectURL(url);
    url=null;
    redraw();
  }
  function complete({blob,ms,ext,error}) {
    const [width,height]=fixed;
    take=fixed=null;
    ending=false;
    update();
    layout();
    if(!blob) {
      warn('Запись не получилась. Запустите её снова и оставьте вкладку открытой.');
      return;
    }
    url=URL.createObjectURL(blob);
    const stamp=new Date().toISOString().slice(0,19).replace(/[T:]/g,'-');
    clip.src=save.href=url;
    save.download=subject+'-'+stamp+'.'+ext;
    get('save-label').textContent='Сохранить '+ext.toUpperCase();
    get('info').textContent=(error?'Запись прервана · ':'')+durationLabel(ms)+' · '+width+' × '+height;
    dialog.showModal();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)clip.play().catch(()=>{});
  }
  function stop() {
    if(!take || ending)return;
    ending=true;
    update();
    take.stop();
  }
  function toggle() {
    if(dialog.open || get('controls').hidden)return;
    if(take)return stop();
    notice.hidden=true;
    fixed=movieSize(viewer.clientWidth,viewer.clientHeight,aspect.value);
    subject=canvas.dataset?.model==='toyota'?'Toyota':'RadioTrauma';
    try {
      layout(); // Lock and paint the first full resolution frame before capture.
      take=recordCanvas(canvas,complete);
      update();
      tick();
      redraw();
    } catch(error) {
      fixed=take=null;
      update();
      layout();
      warn(error.message===unavailable?unavailable:'Не удалось начать запись видео в этом браузере.');
    }
  }
  record.addEventListener('click',toggle);
  timer.addEventListener('click',stop);
  aspect.addEventListener('change',()=>{
    if(!take)layout();
    canvas.focus({preventScroll:true});
  });
  get('close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',cleanup);
  return {toggle,stop,tick,layout,warn,get active(){return !!take;},get reviewing(){return dialog.open;}};
}
