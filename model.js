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
  let lo=0,hi=points.length-1;
  while(lo<hi){const m=Math.floor((lo+hi)/2);if(points[m].t<t)lo=m+1;else hi=m;}
  return points[lo];
}
