import {viewFor} from './camera.mjs';
import {unpack} from './geometry.mjs';
import {Drops,dropMesh} from './drops.mjs';
import {stainPatches} from './stains.mjs';

// The standalone edition supplies local data URLs here.
const bundled = {};
const urlFor = path => bundled[path] || path;

async function fetchAsset(path, binary=false) {
  const response=await fetch(urlFor(path));
  if (!response.ok) throw new Error(path+' '+response.status);
  return binary ? response.arrayBuffer() : response.text();
}

async function loadTexture(url) {
  const image=new Image();
  image.src=urlFor(url);
  await image.decode();
  return image;
}

export async function loadAssets(tier, plate) {
  const [mesh, finish, modelVS, modelFS, filmVS, filmFS] = await Promise.all([
    fetchAsset('assets/'+tier+'.bin',true).then(unpack),
    loadTexture('assets/finish.png'),
    fetchAsset('src/sculpture.vert'), fetchAsset('src/sculpture.frag'),
    fetchAsset('src/film.vert'), fetchAsset('src/film.frag'),
    plate.decode()
  ]);
  return {mesh, plate, finish, modelVS, modelFS, filmVS, filmFS};
}

function program(gl, vs, fs, names) {
  const object=gl.createProgram();
  for(const [type, code] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.attachShader(object,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(object);
  if (!gl.getProgramParameter(object,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(object));
  const uniforms={object};
  for (const name of names) uniforms[name]=gl.getUniformLocation(object,name);
  return uniforms;
}

function texture(gl,unit,source) {
  const name=gl.createTexture();
  gl.activeTexture(gl.TEXTURE0+unit);
  gl.bindTexture(gl.TEXTURE_2D,name);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  if(source) {
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    gl.generateMipmap(gl.TEXTURE_2D);
    const ext=gl.getExtension('EXT_texture_filter_anisotropic');
    if(ext) gl.texParameterf(gl.TEXTURE_2D,ext.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(8,gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }
  return name;
}

// One opaque pass with MSAA. The resolved mip chain also supplies
// the optical glow, so the film pass needs just three texture reads.
function target(gl,width,height,samples) {
  const output=gl.createFramebuffer();
  const radiance=texture(gl,2);
  const scratch=[];
  const release=()=>{
    gl.deleteFramebuffer(output);
    gl.deleteTexture(radiance);
    for(const item of scratch) gl.deleteRenderbuffer(item);
    if(fbo!==output) gl.deleteFramebuffer(fbo);
  };
  const ok=()=>gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
  function storage(channel,format) {
    const buf=gl.createRenderbuffer();
    scratch.push(buf);
    gl.bindRenderbuffer(gl.RENDERBUFFER,buf);
    if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,format,width,height);
    else gl.renderbufferStorage(gl.RENDERBUFFER,format,width,height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,channel,gl.RENDERBUFFER,buf);
  }
  const fbo=samples?gl.createFramebuffer():output;
  gl.bindFramebuffer(gl.FRAMEBUFFER,output);
  gl.texStorage2D(gl.TEXTURE_2D,1+Math.floor(Math.log2(Math.max(width,height))),
    gl.RGBA8,width,height);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,radiance,0);
  const connected=ok();
  if(samples) {
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    storage(gl.COLOR_ATTACHMENT0,gl.RGBA8);
  }
  storage(gl.DEPTH_ATTACHMENT,gl.DEPTH_COMPONENT24);
  if(!connected || !ok()) {
    release();
    if(samples) return target(gl,width,height,0);
    throw new Error('Не удалось выделить буфер WebGL');
  }
  return {width,height,release,fbo,resolve(){
    if (samples) {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,output);
      gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER,[gl.COLOR_ATTACHMENT0,gl.DEPTH_ATTACHMENT]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,radiance);
    gl.generateMipmap(gl.TEXTURE_2D);
  }};
}

export function outputSize(width,height,dpr,small,maxSize,quality=1) {
  const budget=small?2_100_000:4_200_000;
  const ratio=Math.min(Math.max(1,dpr),small?3:2.5,Math.sqrt(budget/(width*height)),
    maxSize/width,maxSize/height)*quality;
  return [Math.max(1,Math.round(width*ratio)),Math.max(1,Math.round(height*ratio))];
}

// The entire liquid batch shares the cast's framebuffer, depth and lights.
// Only the short list of instance transforms changes between frames.
function liquidBatch(gl,small,sources) {
  const drops=new Drops(sources);
  const {positions,indices}=small?dropMesh(16,18):dropMesh();
  const vao=gl.createVertexArray(), instances=gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,positions,gl.STATIC_DRAW);
  gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  gl.enableVertexAttribArray(0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,instances);
  gl.bufferData(gl.ARRAY_BUFFER,drops.data.byteLength,gl.DYNAMIC_DRAW);
  for(const [location,size,offset] of [[3,3,0],[4,4,12],[5,3,28]]) {
    gl.vertexAttribPointer(location,size,gl.FLOAT,false,40,offset);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribDivisor(location,1);
  }
  gl.bindVertexArray(null);
  return time=>{
    const count=drops.sample(time);
    if(!count)return;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,instances);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,drops.data,0,count*10);
    gl.drawElementsInstanced(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0,count);
  };
}

function stainBatch(gl,model,mesh,film,baseIndices) {
  const {patches,indices}=stainPatches(mesh,film.channels);
  const coverage=gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,coverage);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,baseIndices);
  return ()=>{
    if(!film.visible)return;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,coverage);
    gl.depthFunc(gl.EQUAL);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    // Radiance alpha measures glow, so a dark stain also mutes the glow
    // from chrome underneath it.
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE_MINUS_SRC_ALPHA);
    for(const {channel,offset,count} of patches) {
      if(!channel.count || channel.paint[0]<.05)continue;
      gl.uniform4fv(model.uInk,channel.paint);
      gl.uniform4fv(model['uPath[0]'],channel.path);
      gl.uniform1i(model.uSamples,channel.path.length/4);
      gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,offset);
    }
    gl.uniform1i(model.uSamples,0);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,baseIndices);
  };
}

export class Stage {
  constructor(gl,assets,small,bloodFilm) {
    this.gl=gl;
    this.canvas=gl.canvas;
    this.small=small;
    this.mesh=assets.mesh;
    this.model=program(gl,assets.modelVS,assets.modelFS,['uView','uPose','uPlate','uFinish','uDrops',
      'uSamples','uPath[0]','uInk']);
    this.film=program(gl,assets.filmVS,assets.filmFS,['uScene','uRadius']);
    gl.useProgram(this.model.object);
    texture(gl,0,assets.plate);
    texture(gl,1,assets.finish);
    gl.uniform1i(this.model.uPlate,0);
    gl.uniform1i(this.model.uFinish,1);
    gl.useProgram(this.film.object);
    gl.uniform1i(this.film.uScene,2);

    this.vao=gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,this.mesh.points,gl.STATIC_DRAW);
    const baseIndices=gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,baseIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,this.mesh.faces,gl.STATIC_DRAW);
    gl.vertexAttribPointer(0,3,gl.SHORT,false,16,0);
    gl.vertexAttribPointer(1,3,gl.SHORT,true,16,6);
    gl.vertexAttribPointer(2,4,gl.UNSIGNED_BYTE,true,16,12);
    for(let i=0;i<3;i++)gl.enableVertexAttribArray(i);
    this.drawStains=stainBatch(gl,this.model,this.mesh,bloodFilm,baseIndices);
    gl.bindVertexArray(null);
    this.drawLiquid=liquidBatch(gl,small,bloodFilm.sources);

    const counts=format=>gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES);
    const depth=counts(gl.DEPTH_COMPONENT24);
    this.samples=[...counts(gl.RGBA8)].filter(n=>n<=4 && depth.includes(n))[0] || 0;
    this.maxSize=Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE));
    gl.clearColor(3/255,3/255,4/255,0);
    this.resize();
  }

  resize(quality=this.quality || 1,recordSize=null) {
    this.quality=quality;
    const {canvas,gl}=this;
    const [w,h]=recordSize || outputSize(Math.max(1,canvas.clientWidth),Math.max(1,canvas.clientHeight),
      window.devicePixelRatio||1,this.small,this.maxSize,quality);
    if(this.target && this.target.width===w && this.target.height===h) return;
    this.target?.release();
    canvas.width=w;
    canvas.height=h;
    this.target=target(gl,w,h,this.samples);
    gl.viewport(0,0,w,h);
  }

  draw(state,time=null) {
    const {gl,target,model,film}=this;
    const {width,height}=target;
    gl.bindFramebuffer(gl.FRAMEBUFFER,target.fbo);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(model.object);
    gl.uniform4fv(model.uView,viewFor(this.mesh.envelope,state,width,height));
    gl.uniform4f(model.uPose,state.yaw,state.pitch,state.light,state.chrome);
    gl.uniform1i(model.uDrops,0);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES,this.mesh.indices,gl.UNSIGNED_INT,0);
    this.drawStains();
    if(time!==null) {
      gl.uniform1i(model.uDrops,1);
      this.drawLiquid(time);
    }
    gl.bindVertexArray(null);
    target.resolve();

    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(film.object);
    gl.uniform1f(film.uRadius,Math.max(2,Math.log2(Math.min(width,height)*.01)));
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
}
