/** Dimensionless illustrative models. No biological parameter calibration. */
export const DEFAULTS = Object.freeze({model:'three',schedule:'single',amplitude:1,load:1,rest:4,horizon:12,tauA:2,tauF:1,alpha:3,beta:4,delta:.05,kappa:1,c0:.15,a0:0,f0:0});
export const PRESETS = {
  recovery:{...DEFAULTS},
  cycles:{...DEFAULTS,schedule:'repeated',horizon:60},
  timing:{...DEFAULTS,model:'two',schedule:'repeated',load:4,rest:4,horizon:80,delta:.1},
};
export const BOUNDS = {amplitude:[0,1],load:[.05,20],rest:[.05,40],horizon:[1,200],tauA:[.05,20],tauF:[.05,20],alpha:[0,10],beta:[0,15],delta:[0,2],kappa:[.05,5],c0:[.001,5],a0:[0,1],f0:[0,1]};
export function validate(p){
  if(!['two','three'].includes(p.model)||!['single','repeated','constant'].includes(p.schedule)) throw new Error('Choose a valid model and loading schedule.');
  for(const [key,[min,max]] of Object.entries(BOUNDS)) if(!Number.isFinite(p[key])||p[key]<min||p[key]>max) throw new Error(`${key} must be between ${min} and ${max}.`);
  return p;
}
export function segments(p,constant=null){
  if(constant!==null) return [{start:0,end:p.horizon,u:constant}];
  if(p.schedule==='constant') return [{start:0,end:p.horizon,u:p.amplitude}];
  if(p.schedule==='single') return [{start:0,end:Math.min(p.load,p.horizon),u:p.amplitude},...(p.load<p.horizon?[{start:p.load,end:p.horizon,u:0}]:[])];
  const result=[];let t=0,on=true;
  while(t<p.horizon-1e-10){const end=Math.min(p.horizon,t+(on?p.load:p.rest));result.push({start:t,end,u:on?p.amplitude:0});t=end;on=!on;}
  return result;
}
export function meanLoad(p){return segments(p).reduce((s,x)=>s+(x.end-x.start)*x.u,0)/p.horizon;}
/** Exact A,F filters within constant-input segments; RK4 on log C.
 * Every input discontinuity is a step boundary; duplicate endpoints preserve jumps.
 */
export function simulate(p,constant=null,maxStep=.01){
  validate(p);let a=p.a0,f=p.f0,z=Math.log(p.c0);const points=[];
  const hmax=Math.min(maxStep,p.tauF/10,...(p.model==='three'?[p.tauA/10]:[]));
  const point=(t,u)=>({t,u,a:p.model==='three'?a:null,f,c:Math.exp(z)});
  for(const seg of segments(p,constant)){
    points.push(point(seg.start,seg.u));
    const n=Math.ceil((seg.end-seg.start)/hmax), h=(seg.end-seg.start)/n, u=seg.u;
    const ef=Math.exp(-h/p.tauF),efh=Math.exp(-h/(2*p.tauF));
    const ea=Math.exp(-h/p.tauA),eah=Math.exp(-h/(2*p.tauA));
    for(let i=1;i<=n;i++){
      const fm=u+(f-u)*efh,fe=u+(f-u)*ef;
      const am=p.model==='three'?u*u+(a-u*u)*eah:u*u;
      const ae=p.model==='three'?u*u+(a-u*u)*ea:u*u;
      const astart=p.model==='three'?a:u*u;
      const rate=(aa,ff,zz)=>p.alpha*aa-p.beta*ff*ff-p.delta-p.kappa*Math.exp(zz);
      const k1=rate(astart,f,z),k2=rate(am,fm,z+h*k1/2),k3=rate(am,fm,z+h*k2/2),k4=rate(ae,fe,z+h*k3);
      z+=h*(k1+2*k2+2*k3+k4)/6;a=ae;f=fe;
      if(!Number.isFinite(z)) throw new Error('Numerical integration failed. Try a smaller load or growth rate.');
      points.push(point(seg.start+i*h,u));
    }
  }
  return points;
}
export function periodicStats(p){
  const L=p.load,R=p.rest,T=L+R,tau=p.tauF,U=p.amplitude;
  const meanF2=U*U*(L-tau*(-Math.expm1(-L/tau))*(-Math.expm1(-R/tau))/(-Math.expm1(-T/tau)))/T;
  const growth=p.alpha*U*U*L/T-p.beta*meanF2-p.delta;
  return {growth,meanCapacity:Math.max(0,growth/p.kappa),meanF2};
}
export function summarize(points,p){
  const firstEnd=Math.min(p.load,p.horizon);
  const loadEnd=p.schedule==='constant'?points.at(-1):points.find(x=>Math.abs(x.t-firstEnd)<1e-8);
  const recoveryEnd=p.schedule==='single'?p.horizon:Math.min(p.horizon,p.load+p.rest);
  const recovery=p.schedule==='constant'?[]:points.filter(x=>x.t>=p.load&&x.t<=recoveryEnd+1e-8);
  const peak=recovery.length?recovery.reduce((a,b)=>a.c>b.c?a:b):null;
  return {loadEnd,peak,final:points.at(-1),mean:meanLoad(p)};
}
export function sampleAt(points,t){
  let lo=0,hi=points.length;
  while(lo<hi){const m=Math.floor((lo+hi)/2);if(points[m].t<=t)lo=m+1;else hi=m;}
  return points[Math.max(0,lo-1)];
}


// Static response experiments: the input range is [0, 1], and larger payoffs are better.
export const INSTANT_DEFAULTS = Object.freeze({
  constraint:'fixed', curve:'power', pattern:'alternating', mean:.5, spread:1,
  power:2, cost:0, offset:0, midpoint:.5, steepness:10, steps:24, seed:42
});
export const INSTANT_BOUNDS = {
  mean:[0,1],spread:[0,1],power:[1,4],cost:[0,2],offset:[-2,1],
  midpoint:[.05,.95],steepness:[2,30],steps:[4,120],seed:[0,2147483647]
};
export const LAG_DEFAULTS = Object.freeze({
  pattern:'alternating',lambda:.2,q0:.15,previous:0,constant:.5,block:4,steps:60,seed:42
});
export const LAG_BOUNDS = {
  lambda:[.02,.98],q0:[0,1],previous:[0,1],constant:[0,1],block:[1,20],steps:[4,200],seed:[0,2147483647]
};
function bounded(p,bounds) {
  for(const [key,[min,max]] of Object.entries(bounds))
    if(!Number.isFinite(p[key])||p[key]<min||p[key]>max) throw new Error(key+' must be between '+min+' and '+max+'.');
}
export function validateInstant(p) {
  bounded(p,INSTANT_BOUNDS);
  if(!['fixed','free'].includes(p.constraint)||!['power','sigmoid'].includes(p.curve)||
     !['alternating','blocks','shuffled'].includes(p.pattern))
    throw new Error('Choose a valid response, comparison, and input order.');
  if(!Number.isInteger(p.steps)||p.steps%2) throw new Error('Use an even number of steps to preserve the mean exactly.');
  if(!Number.isInteger(p.seed)) throw new Error('The random seed must be an integer.');
  return p;
}
export function validateLag(p) {
  bounded(p,LAG_BOUNDS);
  if(!['alternating','random','blocks','constant'].includes(p.pattern)) throw new Error('Choose a valid input pattern.');
  if(![p.steps,p.seed,p.block].every(Number.isInteger)) throw new Error('Steps, block length, and seed must be integers.');
  return p;
}
export function seededRandom(seed) {
  let state=seed>>>0;
  return ()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;};
}
export function responseAt(u,p) {
  const benefit=p.curve==='sigmoid'?1/(1+Math.exp(-p.steepness*(u-p.midpoint))):u**p.power;
  return benefit-p.cost*u+p.offset;
}
/** Analytic global maximization over the declared [0,1] domain. */
export function bestConstant(p) {
  const candidates=[0,1];
  if(p.curve==='sigmoid'&&p.cost>0&&p.cost<=p.steepness/4) {
    const d=Math.sqrt(Math.max(0,1-4*p.cost/p.steepness));
    for(const s of [(1-d)/2,(1+d)/2]) {
      const u=p.midpoint+Math.log(s/(1-s))/p.steepness;
      if(u>0&&u<1)candidates.push(u);
    }
  }
  return candidates.map(u=>({u,payoff:responseAt(u,p)})).reduce((a,b)=>b.payoff>a.payoff?b:a);
}
export function instantInputs(p) {
  validateInstant(p);
  const delta=p.spread*Math.min(p.mean,1-p.mean),lo=p.mean-delta,hi=p.mean+delta;
  const inputs=Array.from({length:p.steps},(_,i)=>p.pattern==='alternating'?(i%2?hi:lo):(i<p.steps/2?lo:hi));
  if(p.pattern==='shuffled') {
    const random=seededRandom(p.seed);
    for(let i=inputs.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[inputs[i],inputs[j]]=[inputs[j],inputs[i]];}
  }
  return inputs;
}
export function simulateInstant(p) {
  const inputs=instantInputs(p),best=bestConstant(p),same=responseAt(p.mean,p),points=[];
  let accumulated=0;
  for(let n=0;n<p.steps;n++) {
    const u=inputs[n],payoff=responseAt(u,p);
    for(let j=0;j<=20;j++) {
      const local=j/20,t=n+local,total=accumulated+local*payoff;
      points.push({t,u,payoff,total,average:t?total/t:payoff});
    }
    accumulated+=payoff;
  }
  const average=accumulated/p.steps,delta=p.spread*Math.min(p.mean,1-p.mean);
  return {
    main:points,mean:points.map(v=>({...v,u:p.mean,payoff:same,average:same,total:same*v.t})),
    best:points.map(v=>({...v,u:best.u,payoff:best.payoff,average:best.payoff,total:best.payoff*v.t})),
    curve:Array.from({length:301},(_,i)=>({t:i/300,value:responseAt(i/300,p)})),
    inputs,stats:{average,same,gap:average-same,best,low:p.mean-delta,high:p.mean+delta,
      totalInput:p.mean*p.steps,bestFeasible:p.constraint==='free'||Math.abs(best.u-p.mean)<1e-12}
  };
}
export function lagInputs(p,pattern=p.pattern) {
  validateLag({...p,pattern});
  const random=seededRandom(p.seed);
  return Array.from({length:p.steps},(_,n)=>pattern==='constant'?p.constant:
    pattern==='random'?(random()<.5?0:1):pattern==='blocks'?(Math.floor(n/p.block)%2):n%2);
}
export function simulateLag(p,pattern=p.pattern) {
  const inputs=lagInputs(p,pattern),points=[];
  let q=p.q0,previous=p.previous;
  for(let n=0;n<p.steps;n++) {
    const u=inputs[n],drive=(u-previous)**2;
    points.push({t:n,u,drive,q});
    q=(1-p.lambda)*q+p.lambda*drive;previous=u;
  }
  points.push({t:p.steps,u:inputs.at(-1),drive:points.at(-1).drive,q});
  return points;
}
export function expectedRandomLag(p) {
  validateLag(p);
  const points=[{t:0,q:p.q0}];let q=p.q0;
  for(let n=0;n<p.steps;n++) {
    const drive=n===0?.5*(p.previous**2+(1-p.previous)**2):.5;
    q=(1-p.lambda)*q+p.lambda*drive;points.push({t:n+1,q});
  }
  return points;
}
/** Playback changes only the observation time, never the simulated solution. */
export function advancePlayback(time,elapsed,horizon,speed=1) {
  return Math.min(horizon,Math.max(0,time)+Math.max(0,elapsed)*horizon*speed/12);
}
