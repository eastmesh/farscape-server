const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
function harness(trackClickAction='select'){
 const handlers={},tasks=new Map(),opened=[],focused=[],large=[];let id=0;
 const board={addEventListener:(n,fn)=>{(handlers[n]??=[]).push(fn)},setPointerCapture(){},classList:{add(){},remove(){}},querySelectorAll:()=>[]};
 const lane={dataset:{channel:'7'},clientWidth:500,getBoundingClientRect:()=>({left:0,right:500}),closest:()=>({dataset:{trackKey:'channel:7'}})};
 const target={closest:s=>s.split(',').includes('.lane')?lane:null};
 const ctx={largeBubblesOnly:false,board,timelineLanes:'.lane,.track-group-bar',drag:null,trackResize:null,reorderDrag:null,start:0,span:100,liveTrack:false,followLive:false,lastTrackTap:null,trackClickAction,openMessageZoomCompose:id=>large.push(id),trackTapTimer:0,performance:{now:()=>0},tapTime:e=>e&&e.timeStamp>0?e.timeStamp:0,Math,JSON,getComputedStyle:()=>({getPropertyValue:()=>0}),openTimelineComposer:(...a)=>opened.push(a),toggleTrackFocus:k=>focused.push(k),selectTrack(){},setTimeout:(fn)=>{tasks.set(++id,fn);return id},clearTimeout:i=>tasks.delete(i),window:{},document:{},requestAnimationFrame(){},cancelAnimationFrame(){}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf("board.addEventListener('pointerdown'"),source.indexOf("$('exitTrackFocus').onclick")),ctx);
 return {opened,focused,large,emit(type,overrides={}){const e={type,target,button:0,pointerId:1,pointerType:'mouse',clientX:50,clientY:60,preventDefault(){this.prevented=true},stopPropagation(){},...overrides};for(const fn of handlers[type]||[])fn(e);return e},flush(){for(const [i,fn] of [...tasks]){tasks.delete(i);fn()}}};
}
test('holding an empty destination track opens its composer at the press point',()=>{for(const pointerType of ['mouse','touch']){const h=harness();h.emit('pointerdown',{pointerType});h.flush();assert.equal(h.opened.length,1);assert.equal(h.opened[0][0],'7');assert.equal(h.opened[0][1].clientX,50);assert.equal(h.opened[0][1].clientY,60);}});
test('movement, scroll, release and cancellation stop a pending hold',()=>{for(const action of ['move','scroll','up','cancel']){const h=harness();h.emit('pointerdown');if(action==='move')h.emit('pointermove',{clientY:70});if(action==='scroll')h.emit('scroll');if(action==='up')h.emit('pointerup');if(action==='cancel')h.emit('pointercancel');h.flush();assert.equal(h.opened.length,0,action);}});
test('the click following a completed hold is suppressed',()=>{const h=harness();h.emit('pointerdown');h.flush();h.emit('pointerup');const click=h.emit('click');assert.equal(click.prevented,true);});

test('mouse and touch double gestures focus and restore their track',()=>{for(const pointerType of ['mouse','touch']){const h=harness();for(let i=0;i<2;i++){h.emit('pointerdown',{pointerType});h.emit('pointerup',{pointerType});}h.flush();assert.deepEqual(h.focused,['channel:7']);for(let i=0;i<2;i++){h.emit('pointerdown',{pointerType});h.emit('pointerup',{pointerType});}h.flush();assert.deepEqual(h.focused,['channel:7','channel:7']);assert.equal(h.opened.length,0);}});

test('with the compose setting a click on an empty track opens the text bubble and a double click the large one',()=>{
 for(const pointerType of ['mouse','touch']){
  let h=harness('compose');h.emit('pointerdown',{pointerType});h.emit('pointerup',{pointerType});
  assert.equal(h.opened.length,0,'waits to see whether a second click follows');h.flush();
  assert.equal(h.opened.length,1);assert.equal(h.opened[0][0],7);assert.equal(h.opened[0][1].clientX,50);assert.deepEqual(h.large,[]);
  h=harness('compose');for(let i=0;i<2;i++){h.emit('pointerdown',{pointerType});h.emit('pointerup',{pointerType});}h.flush();
  assert.deepEqual(h.large,[7]);assert.equal(h.opened.length,0,'the double click does not also open the small bubble');assert.deepEqual(h.focused,[],'nor focus the track');
 }
});
