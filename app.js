import {
  DEFAULTS,PRESETS,BOUNDS,validate,simulate,segments,meanLoad,summarize,periodicStats,sampleAt,
  INSTANT_DEFAULTS,INSTANT_BOUNDS,validateInstant,simulateInstant,responseAt,
  LAG_DEFAULTS,LAG_BOUNDS,validateLag,simulateLag,expectedRandomLag,advancePlayback
} from './model.js?v=526ef725d2b1';

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const COLORS={main:'#1e7461',mean:'#ac862d',best:'#85908c',high:'#b25f4c',signal:'#ac862d',fatigue:'#657fba'};
const configs={
  instant:{defaults:INSTANT_DEFAULTS,bounds:INSTANT_BOUNDS,validate:validateInstant},
  lag:{defaults:LAG_DEFAULTS,bounds:LAG_BOUNDS,validate:validateLag},
  dynamics:{defaults:DEFAULTS,bounds:BOUNDS,validate}
};
const settings=Object.fromEntries(Object.entries(configs).map(([k,v])=>[k,{...v.defaults}]));
let family='instant',p=settings.instant,comparisons={high:false,mean:false,none:false},activePreset='equal';
let data={},horizon=24,time=24,playing=false,frameId=0,lastFrame=0,runTimer,resizeTimer,toastTimer;
let charts=[],responseMarker=null,metricNodes=[],validRun=false;
const examples={
  instant:[['equal','Equal mean',{...INSTANT_DEFAULTS}],['free','No mean constraint',{...INSTANT_DEFAULTS,constraint:'free'}],['cost','Benefit & harm',{...INSTANT_DEFAULTS,constraint:'free',cost:.25}],['convex','S-curve: convex region',{...INSTANT_DEFAULTS,curve:'sigmoid',mean:.25,spread:.5}],['concave','S-curve: concave region',{...INSTANT_DEFAULTS,curve:'sigmoid',mean:.75,spread:.5}]],
  lag:[['alternating','Alternation',{...LAG_DEFAULTS}],['random','Random input',{...LAG_DEFAULTS,pattern:'random'}],['blocks','Longer blocks',{...LAG_DEFAULTS,pattern:'blocks'}]],
  dynamics:[['recovery','Recovery after loading',PRESETS.recovery],['cycles','Sustained cycles',PRESETS.cycles],['timing','Timing matters',PRESETS.timing]]
};
// Schema 1 links are retained as loading/recovery experiments.
try {
  if(location.hash.startsWith('#experiment=')) {
    const saved=JSON.parse(decodeURIComponent(location.hash.slice(12)));
    const requested=saved.schemaVersion===2?saved.family:'dynamics';
    if(!configs[requested])throw new Error('Unknown experiment');
    const candidate=Object.fromEntries(Object.entries(configs[requested].defaults).map(([k,v])=>[k,saved.parameters?.[k]??v]));
    configs[requested].validate(candidate);family=requested;p=settings[family]=candidate;activePreset='';
    comparisons=Object.fromEntries(Object.keys(comparisons).map(k=>[k,saved.comparisons?.[k]===true]));
  }
} catch {setTimeout(()=>toast('This settings link is invalid. Loaded the default experiment.'),300);}

const numeric=(key,label,step,symbol='',hint='')=>({key,label,step,symbol,hint});
const select=(key,label,options)=>({key,label,options});
function groups() {
  if(family==='instant')return [
    ['Comparison',[
      select('constraint','Admissible comparisons',[['fixed','Fixed mean input'],['free','No mean constraint']]),
      numeric('mean','Schedule mean',.01,'μ'),numeric('spread','Spread',.01,'s','0 = constant; 1 = widest symmetric pair within [0, 1].'),
      select('pattern','Input order',[['alternating','Alternate low / high'],['blocks','Low block, then high block'],['shuffled','Shuffled, equal counts']]),numeric('steps','Duration (even)',2,'T'),numeric('seed','Random seed',1)
    ]],
    ['Response function',[
      select('curve','Response shape',[['power','Convex power'],['sigmoid','S-shaped response']]),
      numeric('power','Power',.1,'r'),numeric('midpoint','Inflection input',.01,'m'),numeric('steepness','Steepness',.5,'k'),
      numeric('cost','Linear harm weight',.05,'a'),numeric('offset','Payoff offset',.05,'b','Zero is the displayed benefit / harm benchmark.')
    ]]
  ];
  if(family==='lag')return [
    ['Input sequence',[
      select('pattern','Pattern',[['alternating','Alternate 0 / 1'],['random','Independent fair 0 / 1'],['blocks','Blocks of 0 / 1'],['constant','Constant input']]),
      numeric('constant','Constant comparator',.01,'c'),numeric('block','Block length',1),numeric('steps','Number of updates',1,'N'),numeric('seed','Random seed',1)
    ]],
    ['Memory & initial state',[numeric('lambda','Update weight',.01,'λ'),numeric('q0','Initial capacity',.01,'q₀'),numeric('previous','Previous input',.01,'u₋₁','The full state includes the previous input.')]]
  ];
  return [
    ['Model & loading',[
      select('model','State variables',[['three','Three: signal, fatigue, capacity'],['two','Two: fatigue, capacity']]),
      select('schedule','Pattern',[['single','One bout, then rest'],['repeated','Repeated load / rest'],['constant','Constant load']]),
      numeric('amplitude','Load intensity',.01,'u'),numeric('load','Loading duration',.05),numeric('rest','Rest duration',.05),numeric('horizon','Simulation duration',1,'T')
    ]],
    ['Response parameters',[numeric('tauA','Signal persistence',.05,'τA'),numeric('tauF','Fatigue recovery',.05,'τF'),numeric('alpha','Adaptation strength',.05,'α'),numeric('beta','Fatigue penalty',.05,'β'),numeric('delta','Background decay',.01,'δ'),numeric('kappa','Capacity limitation',.05,'κ')]],
    ['Initial state',[numeric('c0','Initial capacity',.001,'C₀'),numeric('a0','Initial signal',.01,'A₀'),numeric('f0','Initial fatigue',.01,'F₀')],true]
  ];
}
function buildControls() {
  clearTimeout(runTimer);pause();
  $$('[data-family]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.family===family)));
  $('#controls-body').innerHTML=groups().map(([title,fields,fold])=>{
    const content=fields.map(f=>{
      if(f.options)return `<div data-param="${f.key}"><label class="select-label" for="${f.key}">${f.label}</label><select id="${f.key}">${f.options.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></div>`;
      const [min,max]=configs[family].bounds[f.key];
      return `<div class="param" data-param="${f.key}"><div class="param-heading"><label for="num-${f.key}">${f.label}<span>${f.symbol}</span></label><input id="num-${f.key}" type="number" min="${min}" max="${max}" step="${f.step}" ${f.key==='seed'?'class="wide"':''}></div>${f.key==='seed'?'':`<input type="range" id="range-${f.key}" aria-label="${f.label}" min="${min}" max="${max}" step="${f.step}">`}${f.hint?`<small>${f.hint}</small>`:''}</div>`;
    }).join('');
    return fold?`<details class="control-section"><summary>${title}</summary>${content}</details>`:`<section class="control-section"><h3>${title}</h3>${content}</section>`;
  }).join('');
  for(const [,fields] of groups())for(const f of fields) {
    if(f.options){$(`#${f.key}`).value=p[f.key];$(`#${f.key}`).addEventListener('change',e=>{p[f.key]=e.target.value;changed();});continue;}
    const input=$(`#num-${f.key}`),range=$(`#range-${f.key}`);input.value=p[f.key];if(range)range.value=p[f.key];
    input.addEventListener('change',e=>{
      const value=Number(e.target.value),candidate={...p,[f.key]:value};
      try{if(e.target.value==='')throw new Error('Enter a number.');configs[family].validate(candidate);}
      catch(error){input.value=p[f.key];toast(error.message);return;}
      p[f.key]=value;if(range)range.value=value;changed();
    });
    range?.addEventListener('input',e=>{p[f.key]=Number(e.target.value);input.value=p[f.key];changed();});
  }
  $('#presets').innerHTML='<span>START WITH</span>'+examples[family].map(([id,title])=>`<button data-preset="${id}" class="${id===activePreset?'active':''}">${title}</button>`).join('');
  $$('[data-preset]').forEach(b=>b.addEventListener('click',()=>{
    const [id,,params]=examples[family].find(x=>x[0]===b.dataset.preset);p=settings[family]={...params};activePreset=id;
    if(family==='dynamics')comparisons={high:id!=='recovery',mean:id!=='recovery',none:id!=='recovery'};
    buildControls();run();
  }));
  $('#comparisons').innerHTML='<span>COMPARE</span>'+[['high','Constant peak'],['mean','Constant mean'],['none','No load']].map(([key,label])=>`<label><input type="checkbox" id="compare-${key}" ${comparisons[key]?'checked':''}>${label}</label>`).join('');
  for(const key of Object.keys(comparisons))$(`#compare-${key}`).addEventListener('change',e=>{comparisons[key]=e.target.checked;renderCharts();});
  syncVisibility();
}
function syncVisibility() {
  const hide=(key,condition)=>{const node=$(`[data-param="${key}"]`);if(node)node.hidden=condition;};
  if(family==='instant'){hide('seed',p.pattern!=='shuffled');hide('power',p.curve!=='power');hide('midpoint',p.curve!=='sigmoid');hide('steepness',p.curve!=='sigmoid');}
  if(family==='lag'){hide('seed',p.pattern!=='random');hide('block',p.pattern!=='blocks');}
  if(family==='dynamics'){hide('tauA',p.model==='two');hide('a0',p.model==='two');hide('rest',p.schedule!=='repeated');hide('load',p.schedule==='constant');}
  $('#comparisons').hidden=family!=='dynamics';
}
function changed(){pause();validRun=false;$('#play').disabled=true;activePreset='';$$('[data-preset]').forEach(b=>b.classList.remove('active'));syncVisibility();clearTimeout(runTimer);runTimer=setTimeout(run,70);}
$$('[data-family]').forEach(b=>b.addEventListener('click',()=>{family=b.dataset.family;p=settings[family];activePreset='';buildControls();run();}));
$('#reset').addEventListener('click',()=>{p=settings[family]={...configs[family].defaults};activePreset=examples[family][0][0];if(family==='dynamics')comparisons={high:false,mean:false,none:false};buildControls();run();toast('Restored this experiment’s defaults.');});
const fmt=(x,d=3)=>Math.abs(x)>=10000?x.toExponential(2):Number(x).toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:0});
const pct=c=>`${fmt(100*c/p.c0,1)}%`;
function metrics(labels) {
  $('#metrics').innerHTML=labels.map(([label,note])=>`<div class="metric"><span class="metric-label">${label}</span><strong class="metric-value">—</strong><span class="metric-note">${note}</span></div>`).join('');
  metricNodes=$$('.metric-value');
}
function run() {
  pause();
  try {
    configs[family].validate(p);horizon=family==='dynamics'?p.horizon:p.steps;time=horizon;
    if(family==='instant')prepareInstant();else if(family==='lag')prepareLag();else prepareDynamics();
    validRun=true;$('#error').hidden=true;$('#play').disabled=false;
    $('#seek').max=horizon;renderCharts();updateTime();
  } catch(error) {validRun=false;$('#error').hidden=false;$('#error').textContent=error.message;$('#play').disabled=true;}
}
function prepareInstant() {
  data=simulateInstant(p);const s=data.stats;
  $('#experiment-label').textContent='01 / MEMORYLESS PAYOFF';$('#primary-title').textContent='Average payoff over time';
  $('#state-title').textContent='Instantaneous response';$('#state-tag').textContent='f(u)';$('#input-tag').textContent=`full-run mean ${fmt(p.mean)}`;
  $('#primary-caption').textContent=`Each value occurs for half the complete horizon: u = ${fmt(s.low)} and ${fmt(s.high)}. The mean is ${fmt(p.mean)} over the full run, not necessarily over each partial run. Input order changes the running average, but not the final average payoff.`;
  metrics([['AVERAGE SO FAR','variable schedule'],['CURRENT INPUT','at the playback cursor'],['TOTAL INPUT SO FAR','integral of input over time']]);
  $('#comparison-card').hidden=false;
  const rows=[['Variable schedule',p.mean,s.average,true],['Constant at mean',p.mean,s.same,true],['Best constant on [0, 1]',s.best.u,s.best.payoff,s.bestFeasible]];
  $('#comparison-body').innerHTML=rows.map(([label,u,payoff,allowed])=>`<tr class="${allowed?'':'excluded'}"><td>${label}</td><td>${fmt(u)}</td><td>${fmt(u*horizon)}</td><td>${fmt(payoff)}</td><td>${allowed?'Yes':'Excluded by mean'}</td></tr>`).join('');
  $('#comparison-note').textContent=p.constraint==='fixed'?`The fixed-mean restriction is an additional assumption. The constant u = ${fmt(p.mean)} is the only admissible constant. The unconstrained best constant is shown as a reference${s.bestFeasible?' and happens to satisfy this mean constraint.':', not as a feasible alternative under this restriction.'}`:'All constants in [0, 1] are admissible. Total input may differ. The globally best constant weakly dominates every schedule under this memoryless average-payoff objective.';
  const gap=Math.abs(s.gap)<1e-10?0:s.gap;
  $('#insight-title').textContent=p.constraint==='free'?'Without the mean constraint, a best constant remains available.':gap>0?'Variation improves on the same-mean constant.':gap<0?'Variation reduces payoff at the same mean.':'This comparison has no dispersion advantage.';
  $('#insight-body').textContent=`The complete-horizon gap is ${fmt(gap,4)}: average f(u) minus f(average u). ${p.curve==='power'?'Convexity gives a nonnegative same-mean gap; it does not establish that variation beats every constant.':'The S-curve is convex below its inflection and concave above it. Moving the entire input interval between these regions can reverse the gap; if it crosses the inflection, use the actual finite comparison.'} ${p.cost>0?'The linear harm term is included in every payoff. A higher-input constant can still yield the best net payoff. ':''}Changing the offset moves the payoff above or below zero without changing the gap. A relative gain alone does not show that constant input is harmful.`;
  $('#model-details-body').innerHTML=`<div class="equations"><span>${p.curve==='power'?'f(u) = uʳ − au + b':'f(u) = 1 / (1 + exp[−k(u − m)]) − au + b'}</span><span>u ∈ [0, 1], d = s min(μ, 1 − μ), u = μ − d or μ + d</span><span>J(t) = (1/t) ∫₀ᵗ f(u(τ)) dτ</span></div><p>Larger payoff is better; zero is a specified benchmark, not a physiological threshold. The linear term represents a chosen instantaneous harm tradeoff. It is not a cumulative-dose ceiling.</p><p>Equal counts preserve the mean over the complete horizon. “Shuffled” permutes those counts using the displayed seed; it is not independent random dosing. Every segment’s integral is calculated exactly. The curve and running average are sampled for drawing. At t = 0, the average shows its right-hand limit.</p><p>The best constant maximizes f over [0, 1]: endpoints suffice for the convex power model; endpoints and analytic stationary points are compared for the S-curve. The S-curve illustration assumes a known response; changing it demonstrates sensitivity to its shape, not an estimate of clinical uncertainty.</p>`;
}
function prepareLag() {
  data={main:simulateLag(p),constant:simulateLag(p,'constant'),alternating:simulateLag(p,'alternating'),expected:expectedRandomLag(p)};
  $('#experiment-label').textContent='02 / A CAPACITY THAT REMEMBERS';$('#primary-title').textContent='Capacity responds to changes';
  $('#state-title').textContent='Change-driven input';$('#state-tag').textContent='(uₙ − uₙ₋₁)²';$('#input-tag').textContent=p.pattern==='random'?`seed ${p.seed}`:p.pattern;
  $('#primary-caption').textContent='Capacity qₙ is measured before update n. The input uₙ and its squared change drive qₙ₊₁. Steps are discrete: playback holds each value until the next update. The random expectation is an ensemble mean, not an individual trajectory.';
  metrics([['CAPACITY NOW','q at this update'],['CURRENT INPUT','u for the next update'],['SQUARED CHANGE','drive for the next update']]);
  $('#comparison-card').hidden=true;
  $('#insight-title').textContent='Order now matters; randomness is not required.';
  $('#insight-body').textContent='Every constant input eventually drives capacity to zero, after any first-step transient. Alternation drives it toward one. Independent fair 0/1 input has long-run expected capacity one half, while individual runs fluctuate. Longer blocks repeat the same input and allow capacity to decay between changes. This dependence comes from retaining the previous input—not from the curvature of a current-input-only payoff.';
  $('#model-details-body').innerHTML='<div class="equations"><span>qₙ₊₁ = (1 − λ) qₙ + λ (uₙ − uₙ₋₁)²</span><span>0 &lt; λ &lt; 1, uₙ ∈ [0, 1], q₀ ∈ [0, 1]</span></div><p>This is the paper’s first constructed case. The full state is (qₙ, uₙ₋₁). Each update is a convex combination of values in [0, 1], so capacity stays bounded. The recurrence is evaluated directly, without a differential-equation solver.</p><p>Alternation and blocks start at zero. A constant comparator uses the same q₀ and previous input as the selected sequence. The random trajectory uses independent fair 0/1 draws from a reproducible pseudorandom generator. Its expectation is computed analytically: the first expected squared change is ½[u₋₁² + (1 − u₋₁)²]; subsequent ones are ½. The input mean of an individual random run is not constrained.</p>';
}
function prepareDynamics() {
  data={main:simulate(p),high:simulate(p,p.amplitude),mean:simulate(p,meanLoad(p)),none:simulate(p,0)};
  const summary=summarize(data.main,p),per=periodicStats(p);
  $('#experiment-label').textContent=`03 / ${p.model==='three'?'THREE':'TWO'} STATES WITH MEMORY`;$('#primary-title').textContent='Stress, recovery, adaptation';
  $('#state-title').textContent=p.model==='three'?'Signal & fatigue':'Accumulated fatigue';$('#state-tag').textContent=p.model==='three'?'A, F':'F';$('#input-tag').textContent=`mean ${fmt(summary.mean)}`;
  $('#primary-caption').textContent=summary.peak?`Full-run reference: the first bout ends at ${pct(summary.loadEnd.c)} of initial capacity; the highest capacity in the following rest interval is ${pct(summary.peak.c)} at t = ${fmt(summary.peak.t,2)}. The horizontal dashed line marks the initial level.`:'A constant input has no recovery interval. The horizontal dashed line marks the starting capacity.';
  metrics([['CAPACITY NOW','percent of initial capacity'],[p.model==='three'?'RETAINED SIGNAL':'CURRENT STIMULUS',p.model==='three'?'adaptation A':'squared input u²'],['FATIGUE NOW','accumulated fatigue F']]);
  $('#comparison-card').hidden=true;
  if(p.schedule==='repeated') {
    $('#insight-title').textContent=per.growth>0?'This cycle can sustain positive capacity.':'This cycle cannot sustain positive capacity.';
    $('#insight-body').textContent=`After initial transients, mean per-capita growth before capacity limitation is ${fmt(per.growth,4)}. ${per.growth>0?`The attracting periodic orbit has mean capacity ${fmt(per.meanCapacity,4)} (${fmt(100*per.meanCapacity/p.c0,1)}% of the starting value).`:'Capacity tends to zero in the long run.'} This is an asymptotic result; a short simulation may still show transient growth.`;
  } else if(p.schedule==='single'&&summary.peak) {
    const overshoot=summary.peak.c>p.c0;
    $('#insight-title').textContent=overshoot?'Recovery carries capacity above its starting level.':'This setting does not recover above its starting level.';
    $('#insight-body').textContent=`${p.model==='three'?'A retained adaptation signal can drive growth after loading stops, while fatigue fades.':'With immediate adaptation proportional to u², capacity cannot grow during zero-input rest. The three-state extension retains a positive signal that can support recovery-phase growth.'} ${overshoot?`The peak during rest is ${fmt(100*(summary.peak.c/p.c0-1),1)}% above initial capacity.`:'Recovery overshoot is parameter dependent, not imposed on every run.'} Without further loading, capacity eventually declines.`;
  } else {
    const g=(p.alpha-p.beta)*p.amplitude**2-p.delta;
    $('#insight-title').textContent='Constant input reveals the long-run equilibrium.';
    $('#insight-body').textContent=`At equilibrium, ${p.model==='three'?'A = u² and ':''}F = u. With this constant input, capacity tends to ${fmt(Math.max(0,g/p.kappa),4)}. Initial signal and fatigue can still create a temporary rise or fall.`;
  }
  $('#model-details-body').innerHTML=`<div class="equations">${p.model==='three'?'<span>Ȧ = (u² − A) / τ<sub>A</sub></span>':''}<span>Ḟ = (u − F) / τ<sub>F</sub></span><span>Ċ = C (α${p.model==='three'?'A':'u²'} − βF² − δ − κC)</span></div><p>${p.beta>=p.alpha&&p.delta>0?'Here β ≥ α and δ > 0: every constant input u ∈ [0, 1] drives capacity to zero asymptotically.':'The sufficient condition β ≥ α with δ > 0 is not satisfied here; some constants may support positive capacity.'} That property depends on the dynamic model and its parameters.</p><p>Comparators share the same initial state. The constant-mean comparator matches input averaged over the entire displayed horizon. Linear A and F filters are advanced analytically within each input interval. Fourth-order Runge–Kutta advances log capacity with a maximum step of min(0.01, τF/10${p.model==='three'?', τA/10':''}). Input switches are resolved exactly. Very small capacity can underflow to numerical zero; reported peaks are maxima on the integration grid.</p><p>These models are uncalibrated illustrations, not fitted muscle data. The progression motivates an extra retained signal in this construction; it does not establish a universally minimal number of states.</p>`;
}

const NS='http://www.w3.org/2000/svg';
function el(tag,attrs={},text) {
  const node=document.createElementNS(NS,tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
  if(text!==undefined)node.textContent=text;return node;
}
function thin(points,value,limit) {
  if(points.length<=limit)return points;
  const out=[points[0]],bucket=Math.ceil(points.length/(limit/2));
  for(let i=1;i<points.length-1;i+=bucket) {
    let lo=i,hi=i;
    for(let j=i;j<Math.min(i+bucket,points.length-1);j++){if(value(points[j])<value(points[lo]))lo=j;if(value(points[j])>value(points[hi]))hi=j;}
    for(const j of [...new Set([lo,hi])].sort((a,b)=>a-b))out.push(points[j]);
  }
  out.push(points.at(-1));return out;
}
function legend(target,series) {
  $(target).innerHTML=series.map(s=>`<span><i style="--swatch:${s.color}" class="${s.dashed?'dashed':''}"></i>${s.label}</span>`).join('');
}
function chart(target,series,{height=280,baseline=null,shade=false,domain=null,xMax=horizon,staticPlot=false,description='',markers=[]}={}) {
  const host=$(target),width=Math.max(250,host.clientWidth),left=45,right=14,top=20,bottom=35,W=width-left-right,H=height-top-bottom;
  let low=0,high=baseline??0;
  for(const s of series)for(const v of s.points){low=Math.min(low,s.value(v));high=Math.max(high,s.value(v));}
  for(const m of markers){low=Math.min(low,m.value);high=Math.max(high,m.value);}
  const range=Math.max(high-low,.1);
  const [floor,ceiling]=domain??[low<0?low-range*.12:0,high+range*.12];
  const x=t=>left+t/xMax*W,y=v=>top+H-(v-floor)/(ceiling-floor)*H;
  const svg=el('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':description,xmlns:NS});
  svg.append(el('title',{},description),el('rect',{width,height,fill:'#fff'}));
  if(shade)for(const seg of segments(p))if(seg.u>0)svg.append(el('rect',{x:x(seg.start),y:top,width:x(seg.end)-x(seg.start),height:H,fill:'#f5f3eb'}));
  for(let i=0;i<=4;i++) {
    const v=floor+(ceiling-floor)*i/4,yy=y(v);
    svg.append(el('line',{x1:left,x2:width-right,y1:yy,y2:yy,stroke:'#ecf0e7'}));
    svg.append(el('text',{x:left-7,y:yy+3,'text-anchor':'end',fill:'#87947d','font-family':'system-ui,sans-serif','font-size':9},fmt(v,Math.abs(v)<2?2:Math.abs(v)<10?1:0)));
  }
  for(let i=0;i<=4;i++)svg.append(el('text',{x:x(xMax*i/4),y:height-15,'text-anchor':i===0?'start':i===4?'end':'middle',fill:'#87947d','font-family':'system-ui,sans-serif','font-size':9},fmt(xMax*i/4,2)));
  svg.append(el('text',{x:width-right,y:height-1,'text-anchor':'end',fill:'#87947d','font-family':'system-ui,sans-serif','font-size':8},staticPlot?'Input u':family==='lag'?'Update n':'Time t'));
  if(baseline!==null&&baseline>=floor&&baseline<=ceiling)svg.append(el('line',{x1:left,x2:width-right,y1:y(baseline),y2:y(baseline),stroke:'#a6b49d','stroke-width':1,'stroke-dasharray':'4 4'}));
  const defs=el('defs'),clip=el('clipPath',{id:`clip-${target.slice(1)}`}),clipRect=el('rect',{x:left-.5,y:top-2,width:W+1,height:H+4});
  clip.append(clipRect);defs.append(clip);svg.append(defs);
  const paths=el('g',staticPlot?{}:{'clip-path':`url(#clip-${target.slice(1)})`});
  for(const s of series) {
    const points=family==='dynamics'?thin(s.points,s.value,Math.max(1200,width*3)):s.points;
    const d=points.map((v,i)=>i?(s.step?`H${x(v.t).toFixed(2)}V${y(s.value(v)).toFixed(2)}`:`L${x(v.t).toFixed(2)},${y(s.value(v)).toFixed(2)}`):`M${x(v.t).toFixed(2)},${y(s.value(v)).toFixed(2)}`).join(' ');
    paths.append(el('path',{d,fill:'none',stroke:s.color,'stroke-width':s.dashed?1.6:2.2,'stroke-linejoin':'round',...(s.dashed?{'stroke-dasharray':'5 4'}:{})}));
  }
  svg.append(paths);
  for(const m of markers) {
    const circle=el('circle',{cx:x(m.t),cy:y(m.value),r:4,fill:m.color,stroke:'#fff','stroke-width':1.5});circle.append(el('title',{},m.label));svg.append(circle);
  }
  const playhead=el('line',{x1:x(time),x2:x(time),y1:top,y2:top+H,stroke:'#6e9a84','stroke-width':1,'stroke-dasharray':'2 3',class:'playhead'});
  if(!staticPlot)svg.append(playhead);
  const cursor=el('line',{x1:left,x2:left,y1:top,y2:top+H,stroke:'#92a68c',visibility:'hidden',class:'inspect-cursor'});svg.append(cursor);
  const hit=el('rect',{x:left,y:top,width:W,height:H,fill:'transparent',class:'hit-area',tabindex:0,role:'slider','aria-label':staticPlot?'Inspect response at input':'Inspect chart time','aria-valuemin':0,'aria-valuemax':xMax,'aria-valuenow':0});svg.append(hit);
  host.replaceChildren(svg);
  const tooltip=document.createElement('div');tooltip.className='chart-tooltip';tooltip.hidden=true;host.append(tooltip);
  let current=0;
  function inspect(t) {
    current=Math.max(0,Math.min(staticPlot?xMax:time,t));cursor.setAttribute('x1',x(current));cursor.setAttribute('x2',x(current));cursor.setAttribute('visibility','visible');
    const lines=[`${staticPlot?'u':'t'} = ${fmt(current,2)}`,...series.map(s=>{
      if(staticPlot){
        if(current<s.points[0].t||current>s.points.at(-1).t)return `${s.label}: outside interval`;
        const a=sampleAt(s.points,current),b=s.points.find(v=>v.t>a.t)??a;
        const value=b.t===a.t?s.value(a):s.value(a)+(s.value(b)-s.value(a))*(current-a.t)/(b.t-a.t);
        return `${s.label}: ${fmt(value,3)}`;
      }
      return `${s.label}: ${fmt(s.value(sampleAt(s.points,current)),3)}`;
    })];
    tooltip.replaceChildren();lines.forEach((line,i)=>{if(i)tooltip.append(document.createElement('br'));tooltip.append(document.createTextNode(line));});
    tooltip.hidden=false;tooltip.style.left=`${Math.max(0,Math.min(width-tooltip.offsetWidth,x(current)+10))}px`;
    hit.setAttribute('aria-valuenow',current.toFixed(3));hit.setAttribute('aria-valuetext',lines.join(', '));
  }
  const hideTooltip=()=>{tooltip.hidden=true;cursor.setAttribute('visibility','hidden');};
  hit.addEventListener('pointermove',e=>{const r=svg.getBoundingClientRect();inspect(((e.clientX-r.left)*width/r.width-left)/W*xMax);});
  hit.addEventListener('pointerleave',hideTooltip);hit.addEventListener('focus',()=>inspect(current));hit.addEventListener('blur',hideTooltip);
  hit.addEventListener('keydown',e=>{if(['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){e.preventDefault();inspect(e.key==='Home'?0:e.key==='End'?xMax:current+(e.key==='ArrowRight'?1:-1)*(family==='lag'&&!staticPlot?1:xMax/100));}});
  const api={svg,x,y,setTime(t){if(staticPlot)return;clipRect.setAttribute('width',Math.max(1,t/xMax*W+1));playhead.setAttribute('x1',x(t));playhead.setAttribute('x2',x(t));playhead.setAttribute('visibility',t>=xMax?'hidden':'visible');hit.setAttribute('aria-valuemax',t);if(playing)hideTooltip();}};
  if(!staticPlot)charts.push(api);
  return api;
}
const series=(points,value,color,label,extra={})=>({points,value,color,label,...extra});
function renderCharts() {
  if(!data.main||!validRun)return;
  charts=[];responseMarker=null;
  let primary,states,input;
  if(family==='instant') {
    const s=data.stats;
    primary=[series(data.main,v=>v.average,COLORS.main,'Variable schedule'),series(data.mean,v=>v.average,COLORS.mean,'Constant at mean',{dashed:true}),series(data.best,v=>v.average,COLORS.best,`Best constant${s.bestFeasible?'':' · excluded reference'}`,{dashed:true})];
    chart('#capacity-chart',primary,{baseline:0,description:'Running average payoff. The mean restriction applies to the complete horizon.'});
    states=[series(data.curve,v=>v.value,COLORS.main,'Response f(u)'),series([{t:s.low,value:responseAt(s.low,p)},{t:s.high,value:responseAt(s.high,p)}],v=>v.value,COLORS.mean,'Low–high chord',{dashed:true})];
    const r=chart('#state-chart',states,{height:225,xMax:1,staticPlot:true,baseline:0,description:'Instantaneous response and the chord between the two input levels.',markers:[
      {t:s.low,value:responseAt(s.low,p),color:COLORS.main,label:'Low input'},
      {t:s.high,value:responseAt(s.high,p),color:COLORS.main,label:'High input'},
      {t:p.mean,value:s.same,color:COLORS.main,label:'Response at the mean'},
      {t:p.mean,value:s.average,color:COLORS.mean,label:'Mean response'},
      {t:s.best.u,value:s.best.payoff,color:COLORS.best,label:'Best constant'}
    ]});
    const marker=el('circle',{r:6,fill:'none',stroke:COLORS.high,'stroke-width':2,'pointer-events':'none'});r.svg.append(marker);responseMarker={...r,node:marker};
    input=[series(data.main,v=>v.u,COLORS.main,'Variable input')];
  } else if(family==='lag') {
    primary=[series(data.main,v=>v.q,COLORS.main,'Selected sequence',{step:true}),series(data.constant,v=>v.q,COLORS.high,`Constant ${fmt(p.constant)}`,{dashed:true,step:true})];
    if(p.pattern!=='alternating')primary.push(series(data.alternating,v=>v.q,COLORS.mean,'Alternation',{dashed:true,step:true}));
    primary.push(series(data.expected,v=>v.q,COLORS.fatigue,'Fair random · expectation',{dashed:true,step:true}));
    chart('#capacity-chart',primary,{domain:[0,1.1],description:'Discrete capacity under the selected sequence, constant input, alternation, and random expectation.'});
    states=[series(data.main,v=>v.drive,COLORS.mean,'Squared input change',{step:true})];
    chart('#state-chart',states,{height:225,domain:[0,1.1],description:'Squared difference between current and previous input.'});
    input=[series(data.main,v=>v.u,COLORS.main,'Selected input',{step:true})];
  } else {
    primary=[series(data.main,v=>100*v.c/p.c0,COLORS.main,'Capacity (% of initial)')];
    for(const [key,color,label] of [['high',COLORS.high,'Constant peak'],['mean',COLORS.mean,'Constant mean'],['none',COLORS.best,'No load']])if(comparisons[key])primary.push(series(data[key],v=>100*v.c/p.c0,color,label,{dashed:true}));
    chart('#capacity-chart',primary,{baseline:100,shade:true,description:'Adaptive capacity as a percentage of its initial level.'});
    states=[series(data.main,v=>v.f,COLORS.fatigue,'Fatigue F')];if(p.model==='three')states.unshift(series(data.main,v=>v.a,COLORS.signal,'Signal A'));
    chart('#state-chart',states,{height:225,description:'Internal adaptation signal and fatigue states.'});
    input=[series(data.main,v=>v.u,COLORS.best,'Applied load')];
  }
  chart('#load-chart',input,{height:225,domain:[0,1.1],description:'Applied input over the simulated horizon.'});
  legend('#primary-legend',primary);legend('#state-legend',states);legend('#input-legend',input);updateTime();
}
function updateTime() {
  $('#seek').value=time;$('#clock').textContent=`t = ${fmt(time,1)} / ${fmt(horizon,1)}`;
  $('#view-status').textContent=time>=horizon?'Full run':`At t = ${fmt(time,1)}`;
  charts.forEach(c=>c.setTime(time));
  if(!data.main||metricNodes.length!==3)return;
  const v=sampleAt(data.main,time);
  let values;
  if(family==='instant') {
    const average=time?(v.total+(time-v.t)*v.payoff)/time:v.payoff;
    const completed=Math.min(p.steps,Math.floor(time));
    const total=data.inputs.slice(0,completed).reduce((a,b)=>a+b,0)+(time-completed)*(data.inputs[completed]??0);
    values=[fmt(average,4),fmt(v.u),fmt(total)];
    if(responseMarker){responseMarker.node.setAttribute('cx',responseMarker.x(v.u));responseMarker.node.setAttribute('cy',responseMarker.y(v.payoff));}
  } else if(family==='lag'){
    values=[fmt(v.q,4),fmt(v.u),fmt(v.drive)];
    const notes=$$('.metric-note');
    notes[1].textContent=time>=horizon?'last applied input':'u for the next update';
    notes[2].textContent=time>=horizon?'drive of the last update':'drive for the next update';
  }
  else values=[pct(v.c),fmt(p.model==='three'?v.a:v.u**2,4),fmt(v.f,4)];
  values.forEach((value,i)=>metricNodes[i].textContent=value);
}
function pause() {playing=false;cancelAnimationFrame(frameId);$('#play').textContent='▶ Play';$('#play').setAttribute('aria-pressed','false');}
function tick(now) {
  if(!playing)return;
  time=advancePlayback(time,(now-lastFrame)/1000,horizon,Number($('#speed').value));lastFrame=now;updateTime();
  if(time>=horizon){pause();return;}frameId=requestAnimationFrame(tick);
}
$('#play').addEventListener('click',()=>{
  if(playing){pause();return;}if(!validRun)return;
  if(time>=horizon)time=0;playing=true;$('#play').textContent='Ⅱ Pause';$('#play').setAttribute('aria-pressed','true');lastFrame=performance.now();updateTime();frameId=requestAnimationFrame(tick);
});
$('#restart').addEventListener('click',()=>{pause();time=0;updateTime();});
$('#step').addEventListener('click',()=>{pause();time=Math.min(horizon,time+(family==='dynamics'?.1:1));updateTime();});
$('#end').addEventListener('click',()=>{pause();time=horizon;updateTime();});
$('#seek').addEventListener('input',e=>{pause();time=Number(e.target.value);updateTime();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(renderCharts,80);}).observe($('.results'));

function download(name,content,type) {
  const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function snapshot(){return {schemaVersion:2,family,parameters:{...p},...(family==='dynamics'?{comparisons:{...comparisons}}:{})};}
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),4500);}
$('#share').addEventListener('click',async()=>{
  const url=new URL(location.href);url.hash=`experiment=${encodeURIComponent(JSON.stringify(snapshot()))}`;history.replaceState(null,'',url);
  try{await navigator.clipboard.writeText(url.href);toast('Settings link copied. It opens with the complete run visible.');}
  catch{toast('Settings are in the address bar. Copy that URL to save them.');}
});
$('#export-json').addEventListener('click',()=>download(`antifragility-${family}.json`,JSON.stringify(snapshot(),null,2),'application/json'));
$('#export-csv').addEventListener('click',()=>{
  if(!validRun)return;
  const keys=Object.keys(p),columns=family==='instant'?['input','payoff','cumulative_payoff','average_payoff']:family==='lag'?['input','squared_change','capacity','expected_capacity']:['input','adaptation','fatigue','capacity','capacity_percent_initial'];
  const rows=[['family','scenario','time',...columns,...keys.map(k=>`parameter_${k}`)].join(',')];
  const names=family==='instant'?['main','mean','best']:family==='lag'?['main','constant','alternating','expected']:['main',...Object.keys(comparisons).filter(k=>comparisons[k])];
  for(const name of names)for(const v of data[name]) {
    const values=family==='instant'?[v.u,v.payoff,v.total,v.average]:family==='lag'?[v.u??'',v.drive??'',name==='expected'?'':v.q,name==='expected'?v.q:'']:[v.u,v.a??'',v.f,v.c,100*v.c/p.c0];
    rows.push([family,name,v.t,...values,...keys.map(k=>p[k])].join(','));
  }
  download(`antifragility-${family}.csv`,rows.join('\n'),'text/csv');toast('Exported the complete trajectories and parameters.');
});
$('#export-svg').addEventListener('click',()=>{
  if(!validRun)return;
  const svg=$('#capacity-chart svg').cloneNode(true);svg.querySelector('.hit-area')?.remove();svg.querySelector('.inspect-cursor')?.remove();
  const [,,width,height]=svg.getAttribute('viewBox').split(' ').map(Number),extra=70;
  svg.setAttribute('viewBox',`0 -${extra} ${width} ${height+extra}`);
  svg.prepend(el('rect',{x:0,y:-extra,width,height:extra,fill:'#fff'}));
  svg.append(el('text',{x:10,y:-49,fill:'#283b34','font-family':'system-ui,sans-serif','font-size':12},$('#primary-title').textContent));
  svg.append(el('text',{x:10,y:-32,fill:'#667369','font-family':'system-ui,sans-serif','font-size':9},`Through t = ${fmt(time,2)} of ${horizon} · ${family==='instant'?p.constraint==='fixed'?'fixed mean':'no mean constraint':family}`));
  const legendLines=$$('#primary-legend span');legendLines.forEach((node,i)=>svg.append(el('text',{x:10+(i%2)*(width/2),y:-17+Math.floor(i/2)*12,fill:node.querySelector('i').style.getPropertyValue('--swatch'),'font-family':'system-ui,sans-serif','font-size':8},node.textContent)));
  svg.append(el('metadata',{},JSON.stringify({...snapshot(),viewTime:time})));
  download(`antifragility-${family}.svg`,new XMLSerializer().serializeToString(svg),'image/svg+xml');toast('Exported this chart view with its settings embedded.');
});
buildControls();run();
