// Keys 1 to 0 switch between ten timeline views. Each keeps its own hidden tracks, order, heights, collapsed groups,
// focus and time scale; changes save as they are made, and a view used for the first time copies the one left.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
const slice=source.slice(source.indexOf('// Timeline views: ten layouts'),source.indexOf('\nasync function action(op'));
function harness(){
  const values=new Map(),elements={};
  const $=id=>elements[id]||(elements[id]={hidden:false,value:'',textContent:'',blur(){}});
  const ctx={$,localStorage:{getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v))},JSON,Number,Object,Array,Set,String,setTimeout:()=>0,clearTimeout(){},window:{},
    TIMELINE_VIEWS_STORAGE:'farscape.timeline-views.v1',TRACK_HEIGHT_LINES_STORAGE:'lines',
    hiddenTracks:new Set(['dm:2']),trackOrder:['channel:1','dm:2'],trackHeightLines:5,trackHeightOverrides:{'channel:1':3},
    collapsedTrackGroups:new Set(['g1']),trackGroups:[{id:'g1',heightLines:4},{id:'g2',heightLines:null}],showCollapsedGroupMessages:false,
    focusedTrackKey:null,span:1800,mode:'timeline',showAllOverride:true,selectedTrackGroup:'g1',calls:[],
    normalizeTrackHeight:n=>Math.max(1,Math.round(n)),trackGroupLines:v=>Number.isInteger(v)&&v>=1?v:null,
    zoom(next){ctx.span=next;},timeline(){ctx.calls.push('draw');},view(m){ctx.mode=m;ctx.calls.push('view:'+m);},refreshPlaybackQueue(){},
    updateTrackVisibilityControls(){},syncTrackHeightSlider(){},
    persistHiddenTracks(){values.set('hidden',JSON.stringify([...ctx.hiddenTracks]));},persistTrackOrder(){},persistTrackHeights(){},persistTrackGroups(){},
    setShowCollapsedGroupMessages(on){ctx.showCollapsedGroupMessages=on;}};
  vm.createContext(ctx);
  vm.runInContext(slice.replace(/\blet (timelineViews|timelineViewNoticeTimer)\b/g,'var $1').replace(/^const /gm,'var '),ctx);
  // The slice's own bindings for the app's globals are the context's properties.
  return {ctx,values,elements};
}
test('a new view starts as a copy; each view keeps its own layout when switching back',()=>{
  const {ctx,values,elements}=harness();
  assert.equal(elements.timelineViewSelect.value,'1');
  assert.equal(ctx.switchTimelineView(2),true);
  assert.equal(elements.timelineViewSelect.value,'2');
  assert.deepEqual([...ctx.hiddenTracks],['dm:2'],'view 2 starts as a copy of view 1');
  assert.equal(ctx.showAllOverride,false,'showing hidden tracks is not carried into another view');
  // Change view 2 the way the page does: in memory, saved to the layout keys.
  ctx.hiddenTracks=new Set(['channel:1']);ctx.trackHeightLines=2;ctx.trackHeightOverrides={};ctx.collapsedTrackGroups=new Set();ctx.focusedTrackKey='group:g2';ctx.span=600;ctx.trackGroups[0].heightLines=null;
  ctx.switchTimelineView(1);
  assert.deepEqual([...ctx.hiddenTracks],['dm:2']);assert.equal(ctx.trackHeightLines,5);assert.deepEqual({...ctx.trackHeightOverrides},{'channel:1':3});
  assert.deepEqual([...ctx.collapsedTrackGroups],['g1']);assert.equal(ctx.trackGroups[0].heightLines,4);assert.equal(ctx.focusedTrackKey,null);assert.equal(ctx.span,1800);
  assert.equal(values.get('hidden'),'["dm:2"]','the layout keys hold the view in use');
  ctx.switchTimelineView(2);
  assert.deepEqual([...ctx.hiddenTracks],['channel:1'],'view 2 kept its change without saving it by hand');
  assert.equal(ctx.trackHeightLines,2);assert.equal(ctx.focusedTrackKey,'group:g2');assert.equal(ctx.span,600);assert.deepEqual([...ctx.collapsedTrackGroups],[]);
  assert.equal(JSON.parse(values.get('farscape.timeline-views.v1')).active,2,'the view in use is remembered');
});
test('a view key in Chat opens the timeline; a deleted group is dropped from a view',()=>{
  const {ctx}=harness();ctx.mode='chat';
  ctx.switchTimelineView(10);
  assert.equal(ctx.mode,'timeline');assert.ok(ctx.calls.includes('view:timeline'));
  ctx.focusedTrackKey='group:g2';ctx.collapsedTrackGroups=new Set(['g2']);
  ctx.switchTimelineView(1);ctx.trackGroups=[{id:'g1',heightLines:null}];
  ctx.switchTimelineView(10);
  assert.equal(ctx.focusedTrackKey,null);assert.deepEqual([...ctx.collapsedTrackGroups],[]);
  assert.equal(ctx.switchTimelineView(11),false);assert.equal(ctx.switchTimelineView(0),false);
});
test('the views travel with profiles and the keys reach the page',()=>{
  assert.match(source,/const TRACK_LAYOUT_KEYS=\[TIMELINE_VIEWS_STORAGE,/);
  const shortcuts=fs.readFileSync(__dirname+'/button-shortcuts.js','utf8');
  assert.match(shortcuts,/window\.switchTimelineView\?\.\(Number\(viewNumber\[1\]\)\)/);
  assert.match(fs.readFileSync(__dirname+'/index.html','utf8'),/<span class="view-picker"><svg class="view-picker-icon"[^>]*>.*?<\/svg><select id="timelineViewSelect"[^>]*>(<option value="(\d+)">\2<\/option>){10}<\/select><\/span>/);
});
