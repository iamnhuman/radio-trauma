import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unpack} from '../src/geometry.mjs';
import {EmblemPulse} from '../src/pulse.mjs';
import {armourMask} from '../tools/emblem-guides.mjs';

const armour=armourMask();
for(const tier of ['fine','light']) {
  const data=readFileSync('assets/toyota/'+tier+'.bin');
  const mesh=await unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.length));
  const p=new Int16Array(mesh.points.buffer),m=new Int16Array(mesh.muscles.buffer);
  const faces=new Uint32Array(mesh.faces.buffer);
  const ring=i=>mesh.points[16*i+14]===0 && !mesh.points[16*i+15];
  const shift=(i,k,w)=>(m[18*i+k]*w[0]+m[18*i+k+6]*w[1]+m[18*i+k+12]*w[2])/512;
  const pulse=new EmblemPulse();

  test('Toyota '+tier+' shortens real fibres and widens their cross sections in depth',()=>{
    // Pick opposite skins in a neighbourhood of a point on the source.
    const section=(x,y,time)=>{
      const u=(x+.5)*2048/1920-1024,v=1024-(y+.5)*2048/1920;
      let front,back,high=-Infinity,low=Infinity;
      for(let i=0;i<p.length/8;i++) {
        if(!ring(i))continue;
        const r2=(p[i*8]/32-u)**2+(p[i*8+1]/32-v)**2;
        if(r2>225)continue;
        const z=p[i*8+2]/32;
        if(z-.06*r2>high){high=z-.06*r2;front=i;}
        if(z+.06*r2<low){low=z+.06*r2;back=i;}
      }
      assert.ok(high>low);
      return [front,back].map(i=>[0,1,2].map(k=>shift(i,k,pulse.sample(time))));
    };
    const [top]=section(951,330,.175),[bottom]=section(960,1023,.175);
    assert.ok(top[1]<-9 && bottom[1]>18);
    const [left]=section(829,618,.23),[right]=section(1120,624,.23);
    assert.ok(left[0]>6 && right[0]<-6);
    for(const point of [[837,465,.175],[1075,467,.175],[960,644,.23],[350,824,.29]]) {
      const [anterior,posterior]=section(...point);
      assert.ok(anterior[2]>4 && posterior[2]<-4);
      assert.ok(anterior[2]-posterior[2]>10);
    }
    // A 2D warp gives the two skins identical motion in the image plane.
    const [a,b]=section(1290,590,.23);
    assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])>8);
  });

  test('Toyota '+tier+' holds every steel socket and blade rigid through both beats',()=>{
    let locked=0,moving=0;
    for(let i=0;i<p.length/8;i++)if(ring(i)) {
      const x=Math.floor(1024+p[8*i]/32),y=Math.floor(1024-p[8*i+1]/32);
      if(armour[2048*y+x]) {
        locked++;
        for(let k=0;k<18;k++)if(m[18*i+k])assert.fail('moving metal '+i);
      } else if(m[18*i] || m[18*i+6] || m[18*i+12])moving++;
    }
    assert.ok(locked>15000 && moving>3*locked);
  });

  test('Toyota '+tier+' remains unfolded for any mix of the three elastic modes',()=>{
    // The longest edge and its altitude form an orthogonal basis in a
    // face. The sum of modal displacement norms bounds both columns of
    // the displacement gradient for all possible phases, including recoil.
    const length=(a,b)=>Math.hypot(p[8*a]-p[8*b],p[8*a+1]-p[8*b+1],p[8*a+2]-p[8*b+2])/32;
    function bound(a,b,c,t) {
      let sum=0;
      for(let k=0;k<18;k+=6) {
        const diff=d=>m[18*c+k+d]-(1-t)*m[18*a+k+d]-t*m[18*b+k+d];
        sum+=Math.hypot(diff(0),diff(1),diff(2));
      }
      return 1.09*sum/512;
    }
    for(let i=0;i<faces.length;i+=3) {
      let a=faces[i],b=faces[i+1],c=faces[i+2];
      if(!ring(a))continue;
      const ab=length(a,b),bc=length(b,c),ca=length(c,a);
      if(bc>=ab && bc>=ca)[a,b,c]=[b,c,a];
      else if(ca>=ab && ca>=bc)[a,b,c]=[c,a,b];
      const l=Math.max(ab,bc,ca),ac=length(a,c)**2;
      const t=(ac+l*l-length(b,c)**2)/(2*l*l),h=Math.sqrt(ac-t*t*l*l);
      if(!(Math.hypot(bound(a,a,b,0)/l,bound(a,b,c,t)/h)<1))
        assert.fail('possible inversion at '+i/3);
    }
  });

  test('Toyota '+tier+' redistributes the volume of the enclosed tissue',()=>{
    const xyz=new Float64Array(3*p.length/8);
    function volume(time) {
      const w=pulse.sample(time);
      for(let i=0;i<p.length/8;i++)if(ring(i))for(let k=0;k<3;k++)
        xyz[3*i+k]=p[8*i+k]/32+shift(i,k,w);
      let v=0;
      for(let i=0;i<faces.length;i+=3) {
        if(!ring(faces[i]))continue;
        const a=3*faces[i],b=3*faces[i+1],c=3*faces[i+2];
        v+=xyz[a]*(xyz[b+1]*xyz[c+2]-xyz[b+2]*xyz[c+1])
          +xyz[a+1]*(xyz[b+2]*xyz[c]-xyz[b]*xyz[c+2])
          +xyz[a+2]*(xyz[b]*xyz[c+1]-xyz[b+1]*xyz[c]);
      }
      return v/6;
    }
    const rest=volume(0);
    for(const time of [.11,.17,.23,.28,.38,.46,.55,.82,1.32,3.42,6.55])
      assert.ok(Math.abs(volume(time)/rest-1)<.005,'volume change at '+time);
  });
}
