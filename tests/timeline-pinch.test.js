const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function harness({live=false}={}){
 const source=fs.readFileSync('web/app.js','utf8');
 const section=source.slice(source.indexOf('const timelineTouches=new Map();'),source.indexOf('let gestureScale=1;'));
 assert.ok(section.length>100);
 const handlers={},frames=new Map(),renders=[],cancels=[],zooms=[];let id=0;
 const lane={clientWidth:100,closest:sel=>sel.split(',').includes('.lane')?lane:null,getBoundingClientRect:()=>({left:0,width:100})};
 const clip={closest:sel=>sel.split(',').includes('.lane')||sel==='.clip'?clip:null,dispatchEvent:e=>{cancels.push(e);for(const fn of handlers.pointercancel||[])fn(e);}}; // board capture listeners see it too
 const board={addEventListener:(name,fn)=>(handlers[name]||=[]).push(fn),setPointerCapture(){},classList:{remove(){}}};
 const ctx={board,document:{elementFromPoint:()=>null},timelineLanes:'.lane,.track-group-bar',start:1000,span:600,MIN_TIME_SPAN:60,MAX_TIME_SPAN:86400,liveTrack:live,followLive:false,drag:{holdTimer:0,renderFrame:0},reorderDrag:undefined,trackResize:undefined,Math,trackHeightLines:1,snapshotTrackHeights:()=>({}),
   timeline:()=>renders.push([ctx.start,ctx.span]),zoom:(...a)=>zooms.push(a),clearTimeout(){},performance:{now:()=>0},
   PointerEvent:class{constructor(type,init){this.type=type;Object.assign(this,init)}},
   requestAnimationFrame:fn=>{frames.set(++id,fn);return id},cancelAnimationFrame:n=>frames.delete(n)};
 vm.createContext(ctx);vm.runInContext(section,ctx);
 function emit(type,props){const e={pointerType:'touch',target:lane,preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true},...props};for(const fn of handlers[type]||[])fn(e);return e;}
 return {ctx,emit,clip,renders,cancels,zooms,frame(){const work=[...frames.values()];frames.clear();work.forEach(fn=>fn())}};
}
test('spreading two fingers zooms in around their midpoint and cancels the one-finger drag',()=>{
 const h=harness();
 assert.equal(h.emit('pointerdown',{pointerId:1,clientX:40,clientY:10,target:h.clip}).stopped,undefined);
 const second=h.emit('pointerdown',{pointerId:2,clientX:60,clientY:10});
 assert.equal(second.stopped,true);assert.equal(h.ctx.drag,undefined);
 assert.deepEqual(h.cancels.map(e=>[e.type,e.pointerId]),[['pointercancel',1]]);
 // Anchor: the midpoint (x=50) sits at 1000+0.5*600=1300.
 assert.equal(h.emit('pointermove',{pointerId:2,clientX:80,clientY:10}).prevented,true);
 // Distance 20→40 halves the span; the midpoint moved to x=60.
 assert.equal(h.ctx.span,300);assert.equal(h.ctx.start,1300-300*.6);
 h.emit('pointermove',{pointerId:1,clientX:20,clientY:10});
 assert.equal(h.ctx.span,200);assert.equal(h.renders.length,0);
 h.frame();assert.deepEqual(h.renders,[[1300-200*.5,200]]);
 h.emit('pointerup',{pointerId:2});assert.equal(h.renders.length,2);
 h.emit('pointermove',{pointerId:1,clientX:0,clientY:10});assert.equal(h.ctx.span,200);
});
test('pinches are clamped to the time scale limits',()=>{
 const h=harness();
 h.emit('pointerdown',{pointerId:1,clientX:49,clientY:0});h.emit('pointerdown',{pointerId:2,clientX:51,clientY:0});
 h.emit('pointermove',{pointerId:2,clientX:99,clientY:0});assert.equal(h.ctx.span,60);
 h.emit('pointerup',{pointerId:2});h.ctx.span=1000;h.emit('pointerdown',{pointerId:3,clientX:100,clientY:200});h.emit('pointermove',{pointerId:3,clientX:49,clientY:0});assert.equal(h.ctx.span,86400);
});
test('live tracking keeps running and only changes the scale',()=>{
 const h=harness({live:true});
 h.emit('pointerdown',{pointerId:1,clientX:40,clientY:0});h.emit('pointerdown',{pointerId:2,clientX:60,clientY:0});
 h.emit('pointermove',{pointerId:2,clientX:80,clientY:0});
 assert.deepEqual(h.zooms,[[300,.6]]);assert.equal(h.ctx.start,1000);
});
test('mouse pointers and single touches never pinch',()=>{
 const h=harness();
 h.emit('pointerdown',{pointerId:1,pointerType:'mouse',clientX:40,clientY:0});h.emit('pointerdown',{pointerId:2,clientX:60,clientY:0});
 assert.equal(h.emit('pointermove',{pointerId:2,clientX:90,clientY:0}).prevented,undefined);assert.equal(h.ctx.span,600);
});
test('a finger whose lift never arrived does not turn the next single touch into a pinch',()=>{
 const h=harness();
 // The first finger goes down, then its pointerup is lost (a dialog opened over it, for example).
 h.emit('pointerdown',{pointerId:1,isPrimary:true,clientX:40,clientY:0});
 // Later a new touch starts: it is primary, so no other finger can be down.
 const next=h.emit('pointerdown',{pointerId:7,isPrimary:true,clientX:60,clientY:0});
 assert.equal(next.stopped,undefined);
 assert.equal(h.emit('pointermove',{pointerId:7,clientX:90,clientY:0}).prevented,undefined);
 assert.equal(h.ctx.span,600);
 // A real second finger alongside it still pinches.
 assert.equal(h.emit('pointerdown',{pointerId:8,isPrimary:false,clientX:30,clientY:0}).stopped,true);
});
