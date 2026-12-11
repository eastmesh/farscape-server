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

test('a vertical pinch resizes every track by the same number of lines and saves when the fingers lift', () => {
  const move=app.slice(app.indexOf("board.addEventListener('pointermove',e=>{\n  const touch=timelineTouches"),app.indexOf('function endTimelineTouch('));
  assert.match(move,/trackHeightFromDrag\(state\.startLines,geometry\.gapY-timelinePinch\.gapY,trackHeightForLines\(1,mobile\)\),delta=lines-state\.startLines/);
  assert.match(move,/applyTrackHeightDelta\(state\.snapshot,delta,false\)/);
  const end=app.slice(app.indexOf('function endTimelineTouch('),app.indexOf("for(const type of ['pointerup','pointercancel']) board.addEventListener(type,endTimelineTouch"));
  assert.match(end,/applyTrackHeightDelta\(resized\.snapshot,e\.type==='pointerup'\?resized\.delta:0,e\.type==='pointerup'\)/,'lifting saves; a cancelled pinch puts every height back');
  const saved={},calls=[];
  const ctx={trackHeightLines:2,trackHeightOverrides:{'channel:a':4,'dm:b':1},trackGroups:[{id:'g1',heightLines:6},{id:'g2',heightLines:null}],
    localStorage:{setItem:(k,v)=>saved[k]=v},TRACK_HEIGHT_LINES_STORAGE:'lines',persistTrackHeights:()=>calls.push('heights'),persistTrackGroups:()=>calls.push('groups'),
    syncTrackHeightSlider(){},timeline:()=>calls.push('draw'),stepTrackHeight:(l,d)=>Math.min(40,Math.max(1,l+d))};
  vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('function snapshotTrackHeights('),app.indexOf('// The selected track (the one a click')),ctx);
  const snap=ctx.snapshotTrackHeights();
  ctx.applyTrackHeightDelta(snap,2,false);
  assert.equal(ctx.trackHeightLines,4);assert.deepEqual({...ctx.trackHeightOverrides},{'channel:a':6,'dm:b':3});
  assert.deepEqual(ctx.trackGroups.map(g=>g.heightLines),[8,null]);assert.deepEqual(calls,['draw'],'a preview is not saved');
  ctx.applyTrackHeightDelta(snap,-3,true);
  assert.equal(ctx.trackHeightLines,1,'never below one line');assert.deepEqual({...ctx.trackHeightOverrides},{},'tracks that land on the common height follow it');
  assert.deepEqual(ctx.trackGroups.map(g=>g.heightLines),[3,null]);assert.equal(saved.lines,'1');assert.deepEqual(calls.slice(1),['heights','groups','draw']);
  ctx.applyTrackHeightDelta(snap,0,false);assert.equal(ctx.trackHeightLines,2);assert.deepEqual({...ctx.trackHeightOverrides},{'channel:a':4,'dm:b':1},'back where it began');
});
