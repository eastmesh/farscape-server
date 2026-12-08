const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const app=fs.readFileSync(__dirname+'/app.js','utf8');
function load(extra={}){
  const ctx={trackHeightLines:3,trackGroupById:id=>id==='g1'?{id,heightLines:5}:id==='g2'?{id,heightLines:null}:null,getTrackHeightLines:(kind,id)=>kind==='dm'&&id===7?4:3,...extra};
  vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('function trackGroupHeightLines('),app.indexOf('\n',app.indexOf('function trackGroupHeightLines('))),ctx);
  vm.runInContext(app.slice(app.indexOf('const PINCH_AXIS_SLOP='),app.indexOf('function timelinePinchGeometry(')),ctx);
  return ctx;
}
const row=(dataset,classes=[])=>({dataset,classList:{contains:c=>classes.includes(c)}});
const start={gapX:40,gapY:120,mid:300,midY:400,height:{kind:'channel'}};
const at=(gapX,gapY,mid=300,midY=400)=>({gapX,gapY,mid,midY});

test('the first movement decides whether a pinch zooms time or resizes the track', () => {
  const {timelinePinchAxis}=load();
  assert.equal(timelinePinchAxis(start,at(45,126,302,401)),null,'too little movement to tell');
  assert.equal(timelinePinchAxis(start,at(42,150)),'height','fingers spreading vertically');
  assert.equal(timelinePinchAxis(start,at(40,90)),'height','fingers closing vertically');
  assert.equal(timelinePinchAxis(start,at(80,125)),'time','fingers spreading horizontally');
  assert.equal(timelinePinchAxis(start,at(40,120,340)),'time','a two-finger slide still pans time');
  assert.equal(timelinePinchAxis({...start,height:null},at(42,150)),'time','nothing to resize, as over the ruler');
});

test('a vertical pinch resizes a track or a closed group, not an open one', () => {
  const {pinchHeightTarget}=load();
  const dm=row({trackKey:'dm:7'});
  assert.deepEqual({...pinchHeightTarget(dm)},{row:dm,kind:'dm',trackId:7,startLines:4,currentLines:4});
  assert.equal(pinchHeightTarget(row({trackKey:'channel:0'})).kind,'channel');
  assert.equal(pinchHeightTarget(row({trackKey:'room:2'})).startLines,3);
  const closed=pinchHeightTarget(row({trackGroupRow:'g1'},['collapsed']));
  assert.equal(closed.kind,'group');assert.equal(closed.groupId,'g1');assert.equal(closed.startLines,5);
  assert.equal(pinchHeightTarget(row({trackGroupRow:'g2'},['collapsed'])).startLines,3,'a group without its own height follows every track');
  assert.equal(pinchHeightTarget(row({trackGroupRow:'g1'})),null,'open group');
  assert.equal(pinchHeightTarget(row({trackGroupRow:'gone'},['collapsed'])),null);
  assert.equal(pinchHeightTarget(row({})),null,'ruler');
  assert.equal(pinchHeightTarget(null),null);
});

test('a vertical pinch previews like the resize edge and saves when the fingers lift', () => {
  const move=app.slice(app.indexOf("board.addEventListener('pointermove',e=>{\n  const touch=timelineTouches"),app.indexOf('function endTimelineTouch('));
  assert.match(move,/trackHeightFromDrag\(state\.startLines,geometry\.gapY-timelinePinch\.gapY,trackHeightForLines\(1,mobile\)\)/);
  assert.match(move,/previewTrackResize\(state,lines\)/);
  const end=app.slice(app.indexOf('function endTimelineTouch('),app.indexOf("for(const type of ['pointerup','pointercancel']) board.addEventListener(type,endTimelineTouch"));
  assert.match(end,/setTrackGroupHeight\(resized\.groupId,resized\.currentLines\)/);
  assert.match(end,/setTrackHeight\(resized\.kind,resized\.trackId,resized\.currentLines\)/);
  assert.match(end,/if\(e\.type!=='pointerup'\) timeline\(\);/,'a cancelled pinch puts the old height back');
});
