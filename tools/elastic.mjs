// Small-strain elasticity on trilinear hexahedra. Solve the three active
// strain fields at bake time. In the viewer, linear superposition costs
// just three weights, regardless of the number of interior nodes.
const bulk=5.5; // first Lamé parameter, in units of shear modulus

// Unit cube, local corner bits XYZ. Integrate shear with 2x2x2 Gauss
// quadrature. A single pressure sample avoids volumetric locking.
function element() {
  const K=new Float64Array(8*8*9);
  const sign=(i,a)=>((i>>a)&1)?1:-1;
  const centre=Array.from({length:8},(_,i)=>[0,1,2].map(a=>sign(i,a)/4));
  for(let g=0;g<8;g++) {
    const d=centre.map((v,i)=>v.map((value,a)=>{
      for(let b=0;b<3;b++)if(a!==b)value*=1+sign(g,b)*sign(i,b)/Math.sqrt(3);
      return value;
    }));
    for(let i=0;i<8;i++)for(let j=0;j<8;j++) {
      const dot=d[i][0]*d[j][0]+d[i][1]*d[j][1]+d[i][2]*d[j][2];
      for(let a=0;a<3;a++)for(let b=0;b<3;b++) {
        K[9*(8*i+j)+3*a+b]+=((a===b?dot:0)+d[i][b]*d[j][a]+bulk*centre[i][a]*centre[j][b])/8;
      }
    }
  }
  return {K,centre};
}

function inner(x,y) {
  let s=0;
  for(let i=0;i<x.length;i++)s+=x[i]*y[i];
  return s;
}

// Jacobi-preconditioned conjugate gradients. Fixed nodes have been
// eliminated, so their reactions cannot pull a spur out of its socket.
function solve(load,columns,blocks,diagonal) {
  const n=load.length,x=new Float64Array(n),r=load.slice();
  const p=new Float64Array(n),q=new Float64Array(n);
  for(let i=0;i<n;i++)p[i]=r[i]*diagonal[i];
  let error=inner(p,r);
  const tolerance=error*1e-10;
  for(let step=0;error>tolerance;step++) {
    if(step===700)throw Error('Elasticity solve did not converge');
    for(let i=0;i<n;i+=3) {
      let u=0,v=0,w=0;
      for(let c=i*9;c<i*9+27;c++) {
        const j=columns[c];
        if(j<0)continue;
        const a=p[j],b=p[j+1],d=p[j+2],k=9*c;
        u+=blocks[k]*a+blocks[k+1]*b+blocks[k+2]*d;
        v+=blocks[k+3]*a+blocks[k+4]*b+blocks[k+5]*d;
        w+=blocks[k+6]*a+blocks[k+7]*b+blocks[k+8]*d;
      }
      q[i]=u;q[i+1]=v;q[i+2]=w;
    }
    const alpha=error/inner(p,q);
    let next=0;
    for(let i=0;i<n;i++) {
      x[i]+=alpha*p[i];
      r[i]-=alpha*q[i];
      next+=r[i]*r[i]*diagonal[i];
    }
    const beta=next/error;
    for(let i=0;i<n;i++)p[i]=diagonal[i]*r[i]+beta*p[i];
    error=next;
  }
  if(!Number.isFinite(error))throw Error('Invalid strain field');
  return x;
}

// For each partially filled cube the supplied 3x3 tensors describe
// preferred, volume-preserving shortening along the local fibres.
// The assembled shared nodes enforce compatibility through the junctions.
export function elasticity(cells,nodeCount,spacing) {
  const {K,centre}=element();
  const blocks=new Float64Array(nodeCount*27*9);
  const columns=new Int32Array(nodeCount*27).fill(-1);
  const diagonal=new Float64Array(3*nodeCount);
  const loads=Array.from({length:4},()=>new Float64Array(3*nodeCount));
  const index=i=>(i&1)+3*((i>>1)&1)+9*(i>>2);
  for(const {corners,fill,targets} of cells) {
    for(let i=0;i<8;i++) {
      const row=corners[i];
      if(row<0)continue;
      for(let j=0;j<8;j++) {
        const col=corners[j];
        if(col<0)continue;
        const k=27*row+13+index(j)-index(i);
        columns[k]=3*col;
        for(let s=0;s<9;s++)blocks[9*k+s]+=fill*K[9*(8*i+j)+s];
      }
      for(let mode=0;mode<3;mode++) {
        const strain=targets[mode];
        if(!strain)continue;
        for(let a=0;a<3;a++)for(let b=0;b<3;b++)
          loads[mode][3*row+a]+=2*fill*spacing*strain[3*a+b]*centre[i][b];
      }
      // Response to a unit pressure. Adjacent interior faces cancel.
      for(let a=0;a<3;a++)loads[3][3*row+a]+=fill*spacing*centre[i][a];
    }
  }
  // A weak tether represents the surrounding connective tissue. It also
  // removes the translation modes of very thin, isolated pieces.
  for(let i=0;i<nodeCount;i++)for(let j=0;j<3;j++) {
    const k=9*(27*i+13)+4*j;
    blocks[k]+=.011;
    diagonal[3*i+j]=1/blocks[k];
  }
  return loads.map(load=>solve(load,columns,blocks,diagonal));
}
