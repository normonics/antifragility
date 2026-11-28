import {DEFAULTS,PRESETS,BOUNDS,validate,simulate,segments,meanLoad,summarize,periodicStats,sampleAt} from './model.js';

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
let p={...DEFAULTS},data={},summary,activePreset='recovery',runTimer,toastTimer;
let comparisons={high:false,mean:false,none:false};
try{if(location.hash.startsWith('#experiment=')){const saved=JSON.parse(decodeURIComponent(location.hash.slice(12)));p=validate(Object.fromEntries(Object.entries(DEFAULTS).map(([k,v])=>[k,saved.parameters?.[k]??v])));comparisons=Object.fromEntries(Object.keys(comparisons).map(k=>[k,saved.comparisons?.[k]===true]));activePreset='';}}catch{setTimeout(()=>toast('This settings link is invalid. Loaded the default experiment.'),500);p={...DEFAULTS};}
const fields={
  schedule:[['amplitude','Load intensity','u',.01,'During each loading interval.'],['load','Loading duration','',.05],['rest','Rest duration','',.05],['horizon','Simulation duration','T',1]],
  response:[['tauA','Signal persistence','τA',.05,'Larger values retain the signal longer.'],['tauF','Fatigue recovery time','τF',.05],['alpha','Adaptation strength','α',.05],['beta','Fatigue penalty','β',.05],['delta','Background decay','δ',.01],['kappa','Capacity limitation','κ',.05]],
  initial:[['c0','Initial capacity','C₀',.001],['a0','Initial adaptation signal','A₀',.01],['f0','Initial fatigue','F₀',.01]]
};
for(const [group,list] of Object.entries(fields)){
  $(`#${group}-controls`).innerHTML=list.map(([key,label,symbol,step,hint])=>`<div class="param" data-param="${key}"><div class="param-heading"><label for="num-${key}">${label}<span>${symbol}</span></label><input id="num-${key}" type="number" value="${p[key]}" min="${BOUNDS[key][0]}" max="${BOUNDS[key][1]}" step="${step}"></div><input type="range" id="range-${key}" aria-label="${label}" value="${p[key]}" min="${BOUNDS[key][0]}" max="${BOUNDS[key][1]}" step="${step}">${hint?`<small>${hint}</small>`:''}</div>`).join('');
  for(const [key] of list){
    $(`#range-${key}`).addEventListener('input',e=>{p[key]=Number(e.target.value);$(`#num-${key}`).value=p[key];changed();});
    $(`#num-${key}`).addEventListener('change',e=>{const value=Number(e.target.value),[min,max]=BOUNDS[key];if(e.target.value===''||!Number.isFinite(value)||value<min||value>max){e.target.value=p[key];toast(`Choose a value from ${min} to ${max}.`);return;}p[key]=value;$(`#range-${key}`).value=value;changed();});
  }
}
function changed(){activePreset='';sync();clearTimeout(runTimer);runTimer=setTimeout(run,60);}
function sync(){
  $$('[data-model]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.model===p.model)));
  $$('[data-preset]').forEach(b=>b.classList.toggle('active',b.dataset.preset===activePreset));
  $('#schedule').value=p.schedule;
  for(const key of Object.keys(BOUNDS)){$(`#num-${key}`).value=p[key];$(`#range-${key}`).value=p[key];}
  $('[data-param="tauA"]').hidden=$('[data-param="a0"]').hidden=p.model==='two';
  $('[data-param="rest"]').hidden=p.schedule!=='repeated';$('[data-param="load"]').hidden=p.schedule==='constant';
  $('#model-hint').textContent=p.model==='three'?'Adaptation signal + fatigue + capacity':'Fatigue + capacity · immediate adaptation';
  $('#state-heading').textContent=p.model==='three'?'Signal & fatigue':'Accumulated fatigue';$('#signal-legend').hidden=p.model==='two';
  for(const key of Object.keys(comparisons))$(`#compare-${key}`).checked=comparisons[key];
}
$$('[data-model]').forEach(b=>b.addEventListener('click',()=>{p.model=b.dataset.model;changed();}));
$('#schedule').addEventListener('change',e=>{p.schedule=e.target.value;changed();});
$$('[data-preset]').forEach(b=>b.addEventListener('click',()=>{p={...PRESETS[b.dataset.preset]};activePreset=b.dataset.preset;comparisons={high:activePreset!=='recovery',mean:activePreset!=='recovery',none:activePreset!=='recovery'};clearTimeout(runTimer);sync();run();}));
$('#reset').addEventListener('click',()=>{p={...DEFAULTS};activePreset='recovery';comparisons={high:false,mean:false,none:false};clearTimeout(runTimer);sync();run();toast('Restored the recovery experiment.');});
for(const key of Object.keys(comparisons))$(`#compare-${key}`).addEventListener('change',e=>{comparisons[key]=e.target.checked;renderCharts();});
const fmt=(x,d=1)=>Math.abs(x)>=10000?x.toExponential(1):Number(x).toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d});
const pct=c=>`${fmt(100*c/p.c0)}%`;
function run(){
  try{
    validate(p);data={main:simulate(p),high:simulate(p,p.amplitude),mean:simulate(p,meanLoad(p)),none:simulate(p,0)};
    summary=summarize(data.main,p);$('#error').hidden=true;
    $('#load-metric-label').textContent=p.schedule==='constant'?'AT END OF CONSTANT LOAD':'AT END OF FIRST LOAD';
    $('#metric-load').textContent=pct(summary.loadEnd.c);
    $('#metric-peak').textContent=summary.peak?pct(summary.peak.c):'—';
    $('#metric-peak-note').textContent=summary.peak?`at t = ${fmt(summary.peak.t,2)}`:'no recovery interval';
    $('#metric-final').textContent=pct(summary.final.c);$('#metric-final-note').textContent=`of initial capacity · t = ${fmt(p.horizon,0)}`;
    $('#mean-load').textContent=`mean ${fmt(summary.mean,3)}`;
    $('#response-caption').textContent=summary.peak?`Capacity starts at ${fmt(p.c0,3)}. The first loading bout ends at ${pct(summary.loadEnd.c)} of that level; the highest capacity in the following rest interval is ${pct(summary.peak.c)}. The dashed line marks the starting level.`:'A constant input has no recovery interval. The dashed line marks the starting capacity.';
    const allConstantsFail=p.beta>=p.alpha&&p.delta>0;
    const per=periodicStats(p);
    if(p.schedule==='repeated'){
      $('#insight-title').textContent=per.growth>0?'This cycle can sustain positive capacity.':'This cycle cannot sustain positive capacity.';
      $('#insight-body').textContent=`After initial transients, the mean per-capita growth before capacity limitation is ${fmt(per.growth,4)}. ${per.growth>0?`The attracting periodic orbit has mean capacity ${fmt(per.meanCapacity,4)} (${fmt(100*per.meanCapacity/p.c0)}% of the starting value).`:'Capacity tends to zero in the long run.'} This is an asymptotic result; a short simulation may still show transient growth.`;
    }else if(p.schedule==='single'&&summary.peak){
      const overshoot=summary.peak.c>p.c0;
      $('#insight-title').textContent=overshoot?'Recovery carries capacity above its starting level.':'This setting does not recover above its starting level.';
      $('#insight-body').textContent=overshoot?`The peak during rest is ${fmt(100*(summary.peak.c/p.c0-1))}% above the initial capacity. ${p.model==='three'?'The retained adaptation signal can drive growth after loading stops, while fatigue fades.':'This result includes the accumulated history of fatigue and capacity.'} Without further loading, capacity eventually declines.`:'Try changing signal persistence, fatigue recovery, or the duration of the loading bout. Recovery overshoot is a parameter-dependent behavior, not an assumption imposed on every run.';
    }else{
      $('#insight-title').textContent='Constant input reveals the long-run equilibrium.';
      const g=(p.alpha-p.beta)*p.amplitude*p.amplitude-p.delta;
      $('#insight-body').textContent=`At equilibrium, ${p.model==='three'?'A = u² and ':''}F = u. With this constant input, capacity tends to ${fmt(Math.max(0,g/p.kappa),4)}. Initial signal and fatigue can still create a temporary rise or fall.`;
    }
    $('#equation-text').innerHTML=`${p.model==='three'?`<span>Ȧ = (u² − A) / τ<sub>A</sub></span>`:''}<span>Ḟ = (u − F) / τ<sub>F</sub></span><span>Ċ = C (α${p.model==='three'?'A':'u²'} − βF² − δ − κC)</span>`;
    $('#theory-note').textContent=allConstantsFail?'Here β ≥ α and δ > 0: every constant load u ∈ [0, 1] drives capacity to zero asymptotically. This is a property of the dynamic model and these parameter conditions.':'The sufficient condition β ≥ α with δ > 0 is not satisfied here. Do not infer that every constant input drives capacity to zero; some settings can support a positive constant-input equilibrium.';
    renderCharts();
  }catch(e){$('#error').hidden=false;$('#error').textContent=e.message;}
}
const NS='http://www.w3.org/2000/svg';
function el(tag,attrs={},text){const node=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));if(text!==undefined)node.textContent=text;return node;}
function thin(points,value,limit){
  if(points.length<=limit)return points;
  const out=[points[0]],bucket=Math.ceil(points.length/(limit/2));
  for(let i=1;i<points.length-1;i+=bucket){let lo=i,hi=i;for(let j=i;j<Math.min(i+bucket,points.length-1);j++){if(value(points[j])<value(points[lo]))lo=j;if(value(points[j])>value(points[hi]))hi=j;}for(const j of [...new Set([lo,hi])].sort((a,b)=>a-b))out.push(points[j]);}
  out.push(points.at(-1));return out;
}
function niceMax(v){const pow=10**Math.floor(Math.log10(v||1));return Math.ceil(v/pow*2)/2*pow;}
function chart(target,series,{height=300,baseline=null,shade=false,maxY=null,description=''}){
  const host=$(target),width=Math.max(250,host.clientWidth),H=height,left=width<350?35:44,right=12,top=18,bottom=34,W=width-left-right,PH=H-top-bottom;
  let largest=0;for(const s of series)for(const v of s.points)largest=Math.max(largest,s.value(v));
  const ceiling=maxY??niceMax(Math.max(largest,baseline??0,.1)*1.13),x=t=>left+t/p.horizon*W,y=v=>top+PH-v/ceiling*PH;
  const svg=el('svg',{viewBox:`0 0 ${width} ${H}`,role:'img','aria-label':description,xmlns:NS});svg.append(el('title',{},description));
  svg.append(el('rect',{width,height:H,fill:'#fff'}));
  if(shade){for(const seg of segments(p))if(seg.u>0)svg.append(el('rect',{x:x(seg.start),y:top,width:Math.max(0,x(seg.end)-x(seg.start)),height:PH,fill:'#f4f2e9'}));}
  const ticks=4;for(let i=0;i<=ticks;i++){const val=ceiling*i/ticks,yy=y(val);svg.append(el('line',{x1:left,x2:width-right,y1:yy,y2:yy,stroke:'#edf0e8','stroke-width':1}));svg.append(el('text',{x:left-8,y:yy+3,'text-anchor':'end',fill:'#8e9787','font-family':'system-ui,sans-serif','font-size':9},fmt(val,val<2?2:val<10?1:0)));}
  const xticks=width<450?4:6;for(let i=0;i<=xticks;i++){const val=p.horizon*i/xticks;svg.append(el('text',{x:x(val),y:H-15,'text-anchor':i===0?'start':i===xticks?'end':'middle',fill:'#8e9787','font-family':'system-ui,sans-serif','font-size':9},fmt(val,p.horizon<10?1:0)));}
  svg.append(el('text',{x:width-right,y:H-1,'text-anchor':'end',fill:'#a1a996','font-family':'system-ui,sans-serif','font-size':8},'Time'));
  if(baseline!==null)svg.append(el('line',{x1:left,x2:width-right,y1:y(baseline),y2:y(baseline),stroke:'#b6bfb1','stroke-width':1,'stroke-dasharray':'4 4'}));
  for(const s of series){const pts=thin(s.points,s.value,Math.max(500,Math.floor(width*3)));const d=pts.map((v,i)=>`${i?'L':'M'}${x(v.t).toFixed(2)},${y(s.value(v)).toFixed(2)}`).join(' ');svg.append(el('path',{d,fill:'none',stroke:s.color,'stroke-width':s.dashed?1.5:2.25,'stroke-linejoin':'round','stroke-linecap':'round',...(s.dashed?{'stroke-dasharray':'5 4'}:{})}));}
  const cursor=el('line',{x1:left,x2:left,y1:top,y2:H-bottom,stroke:'#789c87','stroke-width':1,visibility:'hidden'});svg.append(cursor);
  const hit=el('rect',{x:left,y:top,width:W,height:PH,fill:'transparent',class:'hit-area',tabindex:0,role:'slider','aria-label':'Inspect chart time','aria-valuemin':0,'aria-valuemax':p.horizon,'aria-valuenow':0});svg.append(hit);
  host.replaceChildren(svg);const tooltip=document.createElement('div');tooltip.className='chart-tooltip';tooltip.hidden=true;host.append(tooltip);let currentTime=0;
  const inspect=t=>{currentTime=Math.min(p.horizon,Math.max(0,t));cursor.setAttribute('x1',x(currentTime));cursor.setAttribute('x2',x(currentTime));cursor.setAttribute('visibility','visible');const lines=[`t = ${fmt(currentTime,2)}`,...series.map(s=>`${s.label}: ${fmt(s.value(sampleAt(s.points,currentTime)),2)}`)];tooltip.textContent='';lines.forEach((line,i)=>{if(i)tooltip.append(document.createElement('br'));tooltip.append(document.createTextNode(line));});tooltip.hidden=false;tooltip.style.left=`${Math.max(0,Math.min(width-175,x(currentTime)+10))}px`;hit.setAttribute('aria-valuenow',currentTime.toFixed(2));hit.setAttribute('aria-valuetext',lines.join(', '));};
  hit.addEventListener('pointermove',e=>{const r=svg.getBoundingClientRect();inspect(((e.clientX-r.left)*width/r.width-left)/W*p.horizon);});
  hit.addEventListener('pointerleave',()=>{tooltip.hidden=true;cursor.setAttribute('visibility','hidden');});
  hit.addEventListener('focus',()=>inspect(currentTime));hit.addEventListener('blur',()=>{tooltip.hidden=true;cursor.setAttribute('visibility','hidden');});
  hit.addEventListener('keydown',e=>{if(['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){e.preventDefault();inspect(e.key==='Home'?0:e.key==='End'?p.horizon:currentTime+(e.key==='ArrowRight'?1:-1)*p.horizon/100);}});
}
function renderCharts(){
  if(!data.main)return;
  const cap=[{points:data.main,value:v=>100*v.c/p.c0,color:'#1e7461',label:'Capacity (%)'}];
  for(const [key,color,label] of [['high','#b25f4c','Constant peak (%)'],['mean','#ac862d','Constant mean (%)'],['none','#85908c','No load (%)']])if(comparisons[key])cap.push({points:data[key],value:v=>100*v.c/p.c0,color,label,dashed:true});
  chart('#capacity-chart',cap,{height:$('#capacity-chart').clientWidth<500?260:310,baseline:100,shade:true,description:'Adaptive capacity over time, expressed as a percentage of its initial level. Use arrow keys to inspect values.'});
  const states=[{points:data.main,value:v=>v.f,color:'#657fba',label:'Fatigue F'}];if(p.model==='three')states.unshift({points:data.main,value:v=>v.a,color:'#ac862d',label:'Adaptation A'});
  chart('#state-chart',states,{height:210,description:'Internal adaptation and fatigue states over time.'});
  chart('#load-chart',[{points:data.main,value:v=>v.u,color:'#7b8780',label:'Load u'}],{height:210,maxY:1.1,description:'Applied load over time.'});
}
let resizeTimer;new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(renderCharts,80);}).observe($('.results'));
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function snapshot(){return {schemaVersion:1,parameters:p,comparisons};}
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),4000);}
$('#share').addEventListener('click',async()=>{const url=new URL(location.href);url.hash=`experiment=${encodeURIComponent(JSON.stringify(snapshot()))}`;history.replaceState(null,'',url);try{await navigator.clipboard.writeText(url.href);toast('Settings link copied. Local links require your local server.');}catch{toast('Settings are in the address bar. Copy that URL to save them.');}});
$('#export-json').addEventListener('click',()=>download('antifragility-experiment.json',JSON.stringify(snapshot(),null,2),'application/json'));
$('#export-csv').addEventListener('click',()=>{
  // Parameter columns make every CSV independently reproducible; comparison rows
  // carry their actual constant input and use the same configured initial states.
  const keys=Object.keys(p),rows=[['scenario','time','load','adaptation','fatigue','capacity','capacity_percent_initial',...keys.map(k=>`parameter_${k}`)].join(',')];
  for(const [key,points] of Object.entries(data))if(key==='main'||comparisons[key])for(const v of points)rows.push([key,v.t,v.u,v.a??'',v.f,v.c,100*v.c/p.c0,...keys.map(k=>p[k])].join(','));
  download('antifragility-simulation.csv',rows.join('\n'),'text/csv');toast('Exported trajectories and parameters.');
});
$('#export-svg').addEventListener('click',()=>{const svg=$('#capacity-chart svg').cloneNode(true);svg.querySelector('.hit-area')?.remove();const title=el('text',{x:50,y:15,fill:'#273831','font-family':'system-ui,sans-serif','font-size':10},'Adaptive capacity (% of initial) · dimensionless time');svg.append(title);const meta=el('metadata',{},JSON.stringify(snapshot()));svg.append(meta);download('adaptive-capacity.svg',new XMLSerializer().serializeToString(svg),'image/svg+xml');toast('Downloaded chart with embedded parameters.');});
sync();run();
