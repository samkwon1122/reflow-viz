// Coordinates and time are dimensionless. Every experiment uses independent RNG streams.
const ReflowEngine = (() => {
  const visible = 40, evaluation = 128, maxSteps = 32;
  const presets = {
    peaks: [[-1.65,1.0],[1.65,-1.0]], moons: [[-0.80,-0.42],[0.80,0.42]],
    ring: [[0,0]], spiral: [[0,0]]
  };
  const pause = () => new Promise(resolve => setTimeout(resolve,0));
  function rng(seed) {
    let state = seed >>> 0;
    function next() {
      state = (Math.imul(1664525,state) + 1013904223) >>> 0;
      return (state+.5)/4294967296;
    }
    let spare;
    function normal() {
      if (spare !== undefined) { const value=spare; spare=undefined; return value; }
      const r=Math.sqrt(-2*Math.log(next())), a=2*Math.PI*next();
      spare=r*Math.sin(a); return r*Math.cos(a);
    }
    return {next,normal};
  }
  function target(config,r) {
    const k=Math.floor(r.next()*config.centers.length), [cx,cy]=config.centers[k];
    if(config.preset==='moons') {
      const a=Math.PI*r.next(), sign=k===0?1:-1;
      return [cx+1.55*Math.cos(a)+.13*r.normal(),cy+sign*1.55*Math.sin(a)+.13*r.normal()];
    }
    if(config.preset==='spiral') {
      const u=r.next(), angle=2.5*Math.PI*u-.65*Math.PI, radius=.18+2.15*u;
      return [cx+radius*Math.cos(angle)+.10*r.normal(),cy+radius*Math.sin(angle)+.10*r.normal()];
    }
    if(config.preset==='ring') {
      const a=2*Math.PI*r.next(), radius=1.95+.16*r.normal();
      return [cx+radius*Math.cos(a),cy+radius*Math.sin(a)];
    }
    return [cx+.38*r.normal(),cy+.38*r.normal()];
  }
  function model(r, savedWeights) {
    // One tanh hidden layer, continuous time as the third input.
    const width=64, weights=new Float64Array(savedWeights || (6*width+2));
    if (!savedWeights) {
      for(let k=0;k<6*width;k++) weights[k]=r.normal()*(k<4*width?.79:.11);
    }
    return {width,weights,hidden:new Float64Array(width),output:[0,0]};
  }
  function field(net,x,y,t) {
    const {width,weights:w,hidden:h,output}=net;
    let u=w[6*width],v=w[6*width+1];
    for(let i=0;i<width;i++) {
      const j=4*i,k=4*width+2*i;
      const act=Math.tanh(w[j]*x+w[j+1]*y+w[j+2]*(2*t-1)+w[j+3]);
      h[i]=act; u+=act*w[k]; v+=act*w[k+1];
    }
    output[0]=u;output[1]=v;return output;
  }
  async function train(net,config,r,pairs,notify) {
    const {width,weights:w,hidden:h}=net, batch=96, count=2400;
    const grad=new Float64Array(w.length), m=new Float64Array(w.length),v=new Float64Array(w.length);
    for(let step=1;step<=count;step++) {
      grad.fill(0);
      for(let s=0;s<batch;s++) {
        let x0,y0,x1,y1;
        if(pairs) {
          [x0,y0,x1,y1]=pairs[Math.floor(r.next()*pairs.length)];
        } else {
          x0=r.normal();y0=r.normal();[x1,y1]=target(config,r);
        }
        const t=r.next(),x=x0+t*(x1-x0),y=y0+t*(y1-y0);
        const [u,vv]=field(net,x,y,t);
        const dx=(u-(x1-x0))/batch,dy=(vv-(y1-y0))/batch;
        for(let i=0;i<width;i++) {
          const j=4*i,k=4*width+2*i,act=h[i];
          const dh=(dx*w[k]+dy*w[k+1])*(1-act*act);
          grad[j]+=dh*x;grad[j+1]+=dh*y;grad[j+2]+=dh*(2*t-1);grad[j+3]+=dh;
          grad[k]+=dx*act;grad[k+1]+=dy*act;
        }
        grad[6*width]+=dx;grad[6*width+1]+=dy;
      }
      const lr=.003*(step>1800?.65:1)*Math.sqrt(1-.999**step)/(1-.9**step);
      for(let i=0;i<w.length;i++) {
        m[i]=.9*m[i]+.1*grad[i];v[i]=.999*v[i]+.001*grad[i]*grad[i];
        w[i]-=lr*m[i]/(Math.sqrt(v[i])+1e-8);
      }
      if(step%200===0){notify(step/count);await pause();}
    }
  }
  function integrate(net,start,n,method,record=false) {
    let [x,y]=start; const path=record?[[x,y]]:null,dt=1/n;
    for(let i=0;i<n;i++){
      const t=i*dt,[u,v]=field(net,x,y,t);
      if(method==='rk4'){
        const [u2,v2]=field(net,x+dt*u/2,y+dt*v/2,t+dt/2);
        const [u3,v3]=field(net,x+dt*u2/2,y+dt*v2/2,t+dt/2);
        const [u4,v4]=field(net,x+dt*u3,y+dt*v3,t+dt);
        x+=dt*(u+2*u2+2*u3+u4)/6;y+=dt*(v+2*v2+2*v3+v4)/6;
      }else{x+=dt*u;y+=dt*v;}
      if(path)path.push([x,y]);
    }
    return path||[x,y];
  }
  function intersections(paths) {
    // Keep spatial crossings of training lines whose normalized passage times are close.
    const hits=[],eps=1e-9, timeWindow=.05;
    const segments=paths.map(path=>path.slice(1).map((b,j)=>{
      const a=path[j];return {x:a[0],y:a[1],dx:b[0]-a[0],dy:b[1]-a[1],
        left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0]),low:Math.min(a[1],b[1]),high:Math.max(a[1],b[1])};
    }));
    for(let i=0;i<segments.length;i++) for(let j=i+1;j<segments.length;j++){
      const aa=segments[i],bb=segments[j];
      for(let k=0;k<aa.length;k++) for(let l=0;l<bb.length;l++){
        const a=aa[k],b=bb[l];
        if(a.right<b.left||b.right<a.left||a.high<b.low||b.high<a.low) continue;
        const det=a.dx*b.dy-a.dy*b.dx;
        if(Math.abs(det)<eps)continue;
        const x=b.x-a.x,y=b.y-a.y;
        const s=(x*b.dy-y*b.dx)/det,t=(x*a.dy-y*a.dx)/det;
        // Half-open internal segments avoid counting an interior vertex twice.
        if(s<0||s>=1||t<0||t>=1||(k===0&&s<eps)||(l===0&&t<eps))continue;
        const timeA=(k+s)/aa.length,timeB=(l+t)/bb.length;
        if(Math.abs(timeA-timeB)<=timeWindow+Number.EPSILON){
          hits.push([a.x+s*a.dx,a.y+s*a.dy,timeA,timeB]);
        }
      }
    }
    return hits;
  }
  function stream(config,offset) {
    return rng((Number(config.seed)+Math.imul(offset,2654435761))>>>0);
  }
  function makeProblem(config) {
    const seeds=stream(config,6), backdrop=stream(config,8);
    const starts=Array.from({length:evaluation},()=>[seeds.normal(),seeds.normal()]);
    const cloud=Array.from({length:360},()=>target(config,backdrop));
    const targets=stream(config,7);
    const lines=starts.slice(0,visible).map(start=>[start,target(config,targets)]);
    return {config, starts, cloud, visible, evaluation, maxSteps, layers:[{lines,lineCross:intersections(lines)}]};
  }
  async function evaluate(net,starts,refs,notify) {
    const errors=[], extent=[-2.8,2.8,-2.55,2.55];
    for(let n=1;n<=maxSteps;n++){
      const row=starts.map((start,i)=>{
        let end;
        if(i<visible) {
          const path=integrate(net,start,n,'euler',true);
          for(const [x,y] of path) {
            extent[0]=Math.min(extent[0],x);extent[1]=Math.max(extent[1],x);
            extent[2]=Math.min(extent[2],y);extent[3]=Math.max(extent[3],y);
          }
          end=path[n];
        } else {
          end=integrate(net,start,n,'euler');
        }
        return Math.hypot(end[0]-refs[i][0],end[1]-refs[i][1]);
      });
      errors.push(row.sort((a,b)=>a-b));
      if(n%4===0){notify(n/maxSteps);await pause();}
    }
    return {weights:Array.from(net.weights),errors,extent};
  }
  async function trainFirst({config,starts},progress=()=>{}) {
    const first=model(stream(config,1));
    await train(first,config,stream(config,3),null,f=>progress('첫 모델 학습',Math.round(75*f)));
    // Use the same integrator for the shared reference and all coarse candidates.
    const refs=[];
    for (const start of starts) {
      refs.push(integrate(first,start,1024,'euler'));
      if (refs.length%16===0) {
        progress('Euler 기준 도착점 계산',75+Math.round(10*refs.length/starts.length));
        await pause();
      }
    }
    const trained=await evaluate(first,starts,refs,f=>progress('첫 모델 도착률 측정',85+Math.round(15*f)));
    return {refs,trained};
  }
  async function makeRectifiedPairs({config,starts,layers},progress=()=>{}) {
    const first=model(null,layers[0].weights);
    const source=stream(config,4),pairs=[];
    for(let i=0;i<3072;i++){
      const start=[source.normal(),source.normal()];
      pairs.push([...start,...integrate(first,start,24,'rk4')]);
      if(i%512===511){progress('Rectified pair 생성',Math.round(100*(i+1)/3072));await pause();}
    }
    // Display the same teacher pairing rule used to train, independently of the evaluation reference.
    const lines=starts.slice(0,visible).map(start=>[start,integrate(first,start,24,'rk4')]);
    return {pairs,lines,lineCross:intersections(lines)};
  }
  async function trainReflow({config,starts,refs,layers},progress=()=>{}) {
    const second=model(stream(config,2));
    await train(second,config,stream(config,5),layers[1].pairs,f=>progress('Reflow 학습',Math.round(80*f)));
    return evaluate(second,starts,refs,f=>progress('Reflow 도착률 측정',80+Math.round(20*f)));
  }
  function eulerTrajectories(layer,n) {
    const net=model(null,layer.weights);
    const paths=layer.lines.map(([start])=>integrate(net,start,n,'euler',true));
    return {paths};
  }
  function sampleVelocities(weights,points,t) {
    const net=model(null,weights);
    return points.map(([x,y])=>[...field(net,x,y,t)]);
  }
  return {presets,visible,evaluation,maxSteps,target,rng,makeProblem,trainFirst,makeRectifiedPairs,trainReflow,eulerTrajectories,sampleVelocities,intersections};
})();
