'use strict';
const el=id=>document.getElementById(id);
const config=JSON.parse(el('initial-config').textContent);
const copy=x=>JSON.parse(JSON.stringify(x));
let data=ReflowEngine.makeProblem(copy(config)), phase=1, playing=false, animation=0;
let job=0, worker=null, spatialBounds, sceneQueued=false, selected=null;
let workerURL=null, running=null, eulerSteps=4, curvesForStep=[];
const pathCache=new WeakMap();
const colors=['#f5ad77','#a6e686'];
function canvasInfo(canvas) {
  const rect=canvas.getBoundingClientRect(),w=rect.width,h=rect.height;
  if(w<1||h<1)return null;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  return {ctx,w,h};
}
function bounds(){
  let left=-2.8,right=2.8,low=-2.55,high=2.55;
  const track=([x,y])=>{left=Math.min(left,x);right=Math.max(right,x);low=Math.min(low,y);high=Math.max(high,y);};
  data.cloud.forEach(track);
  for(const layer of data.layers){
    layer.lines.forEach(path=>path.forEach(track));
    if(layer.extent){const [x0,x1,y0,y1]=layer.extent;track([x0,y0]);track([x1,y1]);}
  }
  spatialBounds={left:left-.15,right:right+.15,low:low-.15,high:high+.15};
}
function projection(w,h){
  const b=spatialBounds,scale=Math.min((w-22)/(b.right-b.left),(h-18)/(b.high-b.low));
  const centerX=(b.right+b.left)/2,centerY=(b.high+b.low)/2;
  return {
    x:v=>w/2+(v-centerX)*scale, y:v=>h/2-(v-centerY)*scale,
    worldX:px=>centerX+(px-w/2)/scale, worldY:py=>centerY-(py-h/2)/scale
  };
}
function drawLine(ctx,x1,y1,x2,y2){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();}
function dot(ctx,x,y,r,fill){ctx.fillStyle=fill;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
function frame(){
  if(sceneQueued)return;sceneQueued=true;
  requestAnimationFrame(()=>{
    sceneQueued=false;
    for(const plot of plots)drawPlot(plot);
  });
}
function at(path,t){
  const pos=t*(path.length-1),index=Math.min(Math.floor(pos),path.length-2),k=pos-index;
  return [path[index][0]*(1-k)+path[index+1][0]*k,path[index][1]*(1-k)+path[index+1][1]*k];
}
const plots=[
  {canvas:el('lines-before'),model:0,view:'lines'},
  {canvas:el('paths-before'),model:0,view:'paths'},
  {canvas:el('lines-after'),model:1,view:'lines'},
  {canvas:el('paths-after'),model:1,view:'paths'}
];
function drawVelocityField({ctx,w,h},p,weights,t){
  const spacing=24;
  if(w<spacing||h<spacing)return;
  const columns=Math.min(24,Math.round(w/spacing));
  const rows=Math.min(24,Math.round(h/spacing));
  const cellWidth=w/columns,cellHeight=h/rows;
  const maxLength=Math.min(14,cellWidth*.48,cellHeight*.48);
  const points=[];
  for(let row=0;row<rows;row++){
    for(let col=0;col<columns;col++){
      points.push([p.worldX((col+.5)*cellWidth),p.worldY((row+.5)*cellHeight)]);
    }
  }
  const velocities=ReflowEngine.sampleVelocities(weights,points,t);
  ctx.save();
  ctx.lineWidth=1.2;ctx.strokeStyle='#9ac5d3';ctx.globalAlpha=selected===null ? .60 : .35;
  ctx.beginPath();
  velocities.forEach(([vx,vy],i)=>{
    const speed=Math.hypot(vx,vy);
    const length=maxLength*Math.tanh(speed/2);
    if(length<1)return;
    const dx=vx/speed,dy=-vy/speed;
    const x=p.x(points[i][0]),y=p.y(points[i][1]);
    const tipX=x+dx*length,tipY=y+dy*length,head=Math.min(4,length*.40);
    ctx.moveTo(x,y);ctx.lineTo(tipX,tipY);
    ctx.moveTo(tipX-head*dx-head*.6*dy,tipY-head*dy+head*.6*dx);
    ctx.lineTo(tipX,tipY);
    ctx.lineTo(tipX-head*dx+head*.6*dy,tipY-head*dy-head*.6*dx);
  });
  ctx.stroke();ctx.restore();
}
function drawPlot({canvas,model:j,view}){
  const info=canvasInfo(canvas);if(!info)return;
  const {ctx,w,h}=info,p=projection(w,h),b=spatialBounds,layer=data.layers[j];
  ctx.lineWidth=1;
  for(let x=Math.ceil(b.left)-7;x<=b.right+7;x++){
    ctx.strokeStyle=x===0?'#456153':'#2b4237';drawLine(ctx,p.x(x),0,p.x(x),h);
  }
  for(let y=Math.ceil(b.low)-4;y<=b.high+4;y++){
    ctx.strokeStyle=y===0?'#456153':'#2b4237';drawLine(ctx,0,p.y(y),w,p.y(y));
  }
  if(view==='paths'&&layer?.weights&&el('show-field').checked){
    drawVelocityField(info,p,layer.weights,phase);
  }
  for(const [x,y] of data.cloud)dot(ctx,p.x(x),p.y(y),1.3,'#9daea175');
  const paths=view==='lines'?layer?.lines:curvesForStep[j]?.paths;
  if(!paths)return;
  function trace(index,highlight){
    const path=paths[index],color=colors[j];ctx.strokeStyle=color;
    ctx.globalAlpha=highlight?1:selected===null?.59:.25;ctx.lineWidth=highlight?2.8:1.05;
    ctx.lineJoin='round';ctx.beginPath();
    path.forEach(([x,y],k)=>{if(k===0)ctx.moveTo(p.x(x),p.y(y));else ctx.lineTo(p.x(x),p.y(y));});
    ctx.stroke();ctx.globalAlpha=highlight?1:selected===null?.87:.37;
    if(view==='paths'&&(eulerSteps<=8||highlight)){
      for(let k=1;k<path.length-1;k++)dot(ctx,p.x(path[k][0]),p.y(path[k][1]),highlight?2.1:1.45,color);
    }
    const [x0,y0]=path[0];
    ctx.lineWidth=highlight?1.6:.9;ctx.strokeStyle='#e3ead9';ctx.beginPath();ctx.arc(p.x(x0),p.y(y0),highlight?4:2.2,0,Math.PI*2);ctx.stroke();
    const [cx,cy]=at(path,phase);dot(ctx,p.x(cx),p.y(cy),highlight?4.4:2.15,color);
    ctx.globalAlpha=1;
  }
  paths.forEach((_,i)=>{if(i!==selected)trace(i,false);});
  if(selected!==null)trace(selected,true);
  if(view==='lines'&&el('marks').checked){
    ctx.lineWidth=1;ctx.strokeStyle='#f6f1d5cc';ctx.beginPath();
    for(const [worldX,worldY] of layer.lineCross){
      const x=p.x(worldX),y=p.y(worldY);
      ctx.moveTo(x-2,y-2);ctx.lineTo(x+2,y+2);ctx.moveTo(x+2,y-2);ctx.lineTo(x-2,y+2);
    }
    ctx.stroke();
  }
}
function updateStepPaths(){
  curvesForStep=data.layers.map(layer=>{
    if(!layer.weights)return null;
    let byStep=pathCache.get(layer);
    if(!byStep){byStep=new Map();pathCache.set(layer,byStep);}
    if(!byStep.has(eulerSteps))byStep.set(eulerSteps,ReflowEngine.eulerTrajectories(layer,eulerSteps));
    return byStep.get(eulerSteps);
  });
}
function comparisons(){
  for(let j=0;j<2;j++){
    const hits=data.layers[j]?.lineCross;
    el('lines-'+j).textContent=hits?hits.length.toLocaleString('ko-KR'):'–';
  }
  frame();
}
function setTime(t){
  phase=Math.max(0,Math.min(1,t));el('time').value=Math.round(phase*100);
  el('time-val').textContent='t = '+phase.toFixed(2);frame();
}
function stop(){playing=false;cancelAnimationFrame(animation);el('play').innerHTML='<span aria-hidden="true">▶</span>';el('play').setAttribute('aria-label','궤적 재생');}
el('play').onclick=()=>{
  if(playing){stop();return;}
  if(phase>=.999)setTime(0);
  playing=true;el('play').innerHTML='<span aria-hidden="true">Ⅱ</span>';el('play').setAttribute('aria-label','일시 정지');
  const start=performance.now()-phase*3000;
  function tick(now){setTime((now-start)/3000);if(phase<1&&playing)animation=requestAnimationFrame(tick);else stop();}
  animation=requestAnimationFrame(tick);
};
el('time').oninput=()=>{stop();setTime(+el('time').value/100);};
el('marks').onchange=frame;
el('show-field').onchange=frame;
for(const {canvas} of plots){
  canvas.onpointermove=e=>{
    const rect=canvas.getBoundingClientRect(),p=projection(rect.width,rect.height);
    const x=e.clientX-rect.left,y=e.clientY-rect.top;let best=14,nearest=null;
    if(!data.layers[0])return;
    data.layers[0].lines.forEach((path,i)=>{
      const d=Math.hypot(p.x(path[0][0])-x,p.y(path[0][1])-y);if(d<best){best=d;nearest=i;}
    });
    if(nearest!==selected){selected=nearest;frame();}
  };
  canvas.onpointerleave=()=>{selected=null;frame();};
}
function countWithin(sorted,radius){
  let lo=0,hi=sorted.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(sorted[mid]<=radius)lo=mid+1;else hi=mid;}
  return lo;
}
function measurements(){
  const radius=+el('radius').value,goal=+el('goal').value,n=eulerSteps;
  el('radius-val').textContent=radius.toFixed(2);el('goal-val').textContent=goal+'%';el('rate-heading').textContent=n+'스텝 도착률';
  const curves=[0,1].map(j=>{
    const rows=data.layers[j]?.errors;
    if(!rows){
      el('minimum-'+j).textContent='–';el('rate-'+j).textContent='';return null;
    }
    const counts=rows.map(row=>countWithin(row,radius));
    const first=counts.findIndex(cnt=>100*cnt>=goal*data.evaluation);
    el('minimum-'+j).textContent=first<0?'32 이내 미달':(first+1)+' 스텝';
    const cnt=counts[n-1];el('rate-'+j).textContent='Reflow '+(j?'후 ':'전 ')+(100*cnt/data.evaluation).toFixed(1)+'% ('+cnt+'/'+data.evaluation+')';
    return counts.map(cnt=>100*cnt/data.evaluation);
  });
  drawChart(curves,goal,n);
}
function chartLayout(w,h){return {left:41,right:w-12,top:12,bottom:h-24};}
function drawChart(curves,goal,n){
  const info=canvasInfo(el('success-chart'));if(!info)return;
  const {w,h,ctx}=info,{left,right,top,bottom}=chartLayout(w,h);
  const x=i=>left+(right-left)*(i-1)/31,y=v=>bottom-(bottom-top)*v/100;
  ctx.font='11px ui-monospace, monospace';ctx.textAlign='right';ctx.textBaseline='middle';
  for(const v of [0,25,50,75,100]){
    ctx.strokeStyle='#dfe5db';ctx.lineWidth=1;drawLine(ctx,left,y(v),right,y(v));
    ctx.fillStyle='#567060';ctx.fillText(v+'%',left-5,y(v));
  }
  ctx.textAlign='center';ctx.textBaseline='top';
  for(const i of [1,4,8,16,24,32]){ctx.fillStyle='#567060';ctx.fillText(String(i),x(i),bottom+7);}
  ctx.setLineDash([4,4]);ctx.strokeStyle='#6a7862';drawLine(ctx,left,y(goal),right,y(goal));
  ctx.setLineDash([2,3]);ctx.strokeStyle='#9aa89b';drawLine(ctx,x(n),top,x(n),bottom);ctx.setLineDash([]);
  ['#ad673b','#35754c'].forEach((color,j)=>{
    if(!curves[j])return;
    ctx.beginPath();curves[j].forEach((v,i)=>{if(i===0)ctx.moveTo(x(1),y(v));else ctx.lineTo(x(i+1),y(v));});
    ctx.strokeStyle=color;ctx.lineWidth=2.4;ctx.lineJoin='round';ctx.stroke();
    dot(ctx,x(n),y(curves[j][n-1]),4.7,'#fff');dot(ctx,x(n),y(curves[j][n-1]),3.1,color);
  });
}
el('plot-steps').oninput=()=>{
  eulerSteps=Number(el('plot-steps').value);
  el('plot-steps-val').textContent=eulerSteps;
  updateStepPaths();comparisons();measurements();
};
for(const id of ['goal','radius'])el(id).oninput=measurements;
function thumb(button){
  const info=canvasInfo(button.querySelector('canvas'));if(!info)return;
  const {w,h,ctx}=info,key=button.dataset.preset;
  const r=ReflowEngine.rng(606),cfg={preset:key,centers:ReflowEngine.presets[key]};
  // Fit both crescents at equal x/y scale in the small, wide thumbnail.
  const moonScale=Math.min(w/5.4,h/2.9);
  const scaleX=key==='moons'?moonScale:w/7.4;
  const scaleY=key==='moons'?moonScale:h/6.1;
  const radius=key==='moons'?Math.min(.85,moonScale*.1):1;
  for(let i=0;i<95;i++){
    const [x,y]=ReflowEngine.target(cfg,r);
    dot(ctx,w/2+x*scaleX,h/2-y*scaleY,radius,'#4b7356ad');
  }
}
const editorLimit=3.5;
function editorMap(w,h){
  // Controls use the same coordinate system as the sampled target.
  return {x:v=>w*(.5+v/(2*editorLimit)),y:v=>h*(.5-v/(2*editorLimit))};
}
function drawEditor(){
  const canvas=el('editor-canvas'),info=canvasInfo(canvas);if(!info)return;
  const {ctx,w,h}=info,p=editorMap(w,h),r=ReflowEngine.rng(513);
  for(let k=-3;k<=3;k++){
    ctx.strokeStyle=k===0?'#bdcbba':'#dce5d5';ctx.lineWidth=1;
    drawLine(ctx,p.x(k),0,p.x(k),h);drawLine(ctx,0,p.y(k),w,p.y(k));
  }
  for(let i=0;i<265;i++){const [x,y]=ReflowEngine.target(config,r);dot(ctx,p.x(x),p.y(y),1.3,'#507d5894');}
  const nodes=el('handles').children;
  config.centers.forEach(([x,y],i)=>{
    if(nodes[i]){nodes[i].style.left=(100*p.x(x)/w)+'%';nodes[i].style.top=(100*p.y(y)/h)+'%';}
  });
}
function clampCenter(x){return Math.max(-2.95,Math.min(2.95,Math.round(x*100)/100));}
function editHandles(){
  const host=el('handles');host.replaceChildren();
  config.centers.forEach((_,i)=>{
    const handle=document.createElement('button');handle.className='handle';
    handle.setAttribute('aria-label','중심점 '+(i+1)+' 이동. 방향키로 조절');handle.title='드래그하거나 방향키로 이동';
    let active=false,changed=false;
    handle.onpointerdown=e=>{e.preventDefault();active=true;changed=false;handle.setPointerCapture(e.pointerId);};
    handle.onpointermove=e=>{
      if(!active)return;const rect=host.getBoundingClientRect();
      const x=clampCenter(((e.clientX-rect.left)/rect.width-.5)*2*editorLimit);
      const y=clampCenter((.5-(e.clientY-rect.top)/rect.height)*2*editorLimit);
      if(x===config.centers[i][0]&&y===config.centers[i][1])return;
      config.centers[i]=[x,y];changed=true;drawEditor();
    };
    const end=()=>{if(!active)return;active=false;if(changed)resetExperiment();};
    handle.onpointerup=end;handle.onpointercancel=end;
    handle.onkeydown=e=>{
      const delta={ArrowLeft:[-.15,0],ArrowRight:[.15,0],ArrowUp:[0,.15],ArrowDown:[0,-.15]}[e.key];if(!delta)return;
      e.preventDefault();config.centers[i]=config.centers[i].map((v,j)=>clampCenter(v+delta[j]));drawEditor();resetExperiment();
    };
    host.append(handle);
  });drawEditor();
}
function settings(){
  el('seed-code').textContent=config.seed;
  document.querySelectorAll('[data-preset]').forEach(b=>b.setAttribute('aria-pressed',String(config.preset===b.dataset.preset)));
}
document.querySelectorAll('[data-preset]').forEach(b=>{
  b.onclick=()=>{const preset=b.dataset.preset;if(config.preset===preset)return;
    config.preset=preset;config.centers=copy(ReflowEngine.presets[preset]);editHandles();resetExperiment();};
});
el('reset-center').onclick=()=>{const centers=ReflowEngine.presets[config.preset];if(JSON.stringify(config.centers)===JSON.stringify(centers))return;config.centers=copy(centers);editHandles();resetExperiment();};
el('new-seed').onclick=()=>{
  config.seed=(Math.imul(config.seed,1664525)+1013904223)>>>0;
  resetExperiment();
};

const stages=[
  {fn:'trainFirst',button:'train-first',panel:'first-pending',label:'첫 모델 학습',busy:'첫 모델 학습 중'},
  {fn:'makeRectifiedPairs',button:'make-pairs',panel:'pairs-pending',label:'Rectified pair 생성',busy:'Rectified pair 생성 중'},
  {fn:'trainReflow',button:'train-reflow',panel:'reflow-pending',label:'Reflow 학습',busy:'Reflow 학습 중'}
];
function nextStage(){
  if(!data.layers[0].weights)return 0;
  if(!data.layers[1])return 1;
  return data.layers[1].weights?stages.length:2;
}
function refreshResults(){
  selected=null;
  el('show-field').disabled=!data.layers[0].weights;
  bounds();updateStepPaths();comparisons();measurements();
  const next=nextStage();
  stages.forEach((stage,index)=>{
    el(stage.panel).hidden=index<next;
    const button=el(stage.button);
    button.disabled=Boolean(running)||index!==next;
    button.textContent=running===stage?stage.busy:stage.label;
  });
}
function taskDone(){
  running=null;document.body.removeAttribute('data-busy');
  el('training-progress').hidden=true;
  el('run-status').textContent='';el('status-percent').textContent='';el('run-note').textContent='';
}
function resetExperiment(){
  ++job;
  if(worker){worker.terminate();worker=null;}
  stop();taskDone();settings();
  data=ReflowEngine.makeProblem(copy(config));
  refreshResults();
}
function accept(stage,result){
  taskDone();
  if(stage.fn==='trainFirst'){
    data.refs=result.refs;
    Object.assign(data.layers[0],result.trained);
  }else if(stage.fn==='makeRectifiedPairs'){
    data.layers.push(result);
  }else{
    Object.assign(data.layers[1],result);
  }
  refreshResults();
}
function report(stage,pct){
  el('run-status').textContent=stage;el('status-percent').textContent=pct+'%';
}
for(const stage of stages)el(stage.button).onclick=()=>launch(stage);
async function launch(stage){
  if(running||stage!==stages[nextStage()])return;
  const token=++job,fn=stage.fn,payload=data;
  running=stage;
  stop();
  document.body.setAttribute('data-busy',fn);
  el('run-note').textContent='';
  el('training-progress').hidden=false;
  report(stage.busy,0);refreshResults();
  function fail(){
    if(token!==job)return;
    taskDone();
    el('run-note').textContent=stage.label+' 중단. 다시 시도해 주세요.';
    refreshResults();
  }
  async function fallback(){
    try{
      const result=await ReflowEngine[fn](payload,(s,p)=>{
        if(token!==job)throw Error('superseded');report(s,p);
      });
      if(token===job)accept(stage,result);
    }catch(e){fail();}
  }
  try{
    if(!workerURL){
      const code=el('engine-source').textContent+'\nself.onmessage=async e=>{try{const {fn,payload}=e.data;const result=await ReflowEngine[fn](payload,(stage,pct)=>postMessage({stage,pct}));postMessage({result});}catch(err){postMessage({failed:true});}};';
      workerURL=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    }
    const own=new Worker(workerURL);worker=own;
    own.onmessage=e=>{
      if(token!==job)return;
      if(e.data.result){own.terminate();worker=null;accept(stage,e.data.result);}
      else if(e.data.failed){own.terminate();worker=null;fail();}
      else report(e.data.stage,e.data.pct);
    };
    own.onerror=()=>{own.terminate();if(token===job){worker=null;fallback();}};
    own.postMessage({fn,payload});
  }catch(e){await fallback();}
}
const method=el('method');
el('show-method').onclick=()=>method.showModal();
el('close-method').onclick=()=>method.close();
method.addEventListener('click',e=>{if(e.target!==method)return;const r=method.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)method.close();});
function resize(){
  document.querySelectorAll('[data-preset]').forEach(thumb);
  drawEditor();frame();measurements();
}
settings();editHandles();refreshResults();
if(typeof ResizeObserver!=='undefined'){
  const observer=new ResizeObserver(resize);['lines-before','editor','success-chart'].forEach(id=>observer.observe(el(id)));
}
window.addEventListener('resize',resize);resize();
