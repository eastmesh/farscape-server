const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8');
function helpers(){const ctx={};vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('function readableInk('),app.indexOf('function trackKey(')),ctx);return ctx;}
test('DM and room bubbles use stable sender names and clear reused bubble styles',()=>{
 const ctx=helpers(),values={},style={setProperty:(k,v)=>values[k]=v,removeProperty:k=>delete values[k]};
 for(const kind of ['room','channel']){
  ctx.setSenderBubbleColor(style,kind,[1,123,'Alice','hello']);const alice=values['--bubble-color'];
  ctx.setSenderBubbleColor(style,kind,[1,124,'Bob','hello']);assert.notEqual(values['--bubble-color'],alice);
  ctx.setSenderBubbleColor(style,kind,[1,125,'Alice','hello']);assert.equal(values['--bubble-color'],alice);
  ctx.setSenderBubbleColor(style,kind,[1,126,'','hello']);if(kind==='channel'){assert.equal(values['--bubble-color'],undefined);assert.equal(values['--bubble-ink'],undefined);}else assert.ok(values['--bubble-color']);
 }
});
test('unnamed incoming DM uses stable contact identity rather than track colour',()=>{
 const ctx=helpers(),values={},style={setProperty:(k,v)=>values[k]=v,removeProperty:k=>delete values[k]};
 ctx.setSenderBubbleColor(style,'dm',[1,123,'','hello',1,'Received',null,false],'contact-1');const remote=values['--bubble-color'];assert.ok(remote);
 ctx.setSenderBubbleColor(style,'dm',[1,124,'You','hello',2,'Sent',null,true],'contact-1');assert.notEqual(values['--bubble-color'],remote);
 ctx.setSenderBubbleColor(style,'dm',[9,125,'','hello',3,'Received',null,false],'contact-1');assert.equal(values['--bubble-color'],remote);
});
test('timeline renderer applies sender colour to the actual representative message',()=>{
 const renderer=app.slice(app.indexOf('function createTimelineTrackRenderer('),app.indexOf('function timeline('));
 assert.match(renderer,/setSenderBubbleColor\(b\.style,messageKind,m,contactPreferenceIds\.get\(m\[0\]\)\)/);
 assert.match(renderer,/const messageKind=mergedGroup\?trackKind\(m\[0\]\):kind;/);
});

test('DM identity ignores mutable labels and separates incoming You from outgoing',()=>{
 const ctx=helpers(),v={},style={setProperty:(k,x)=>v[k]=x,removeProperty:k=>delete v[k]};
 const color=(name,out)=>{ctx.setSenderBubbleColor(style,'dm',[1,0,name,'',0,'',null,out],'contact-1');return v['--bubble-color']};
 const incoming=color('You',false);assert.equal(color('',false),incoming);assert.equal(color('Renamed',false),incoming);assert.notEqual(color('You',true),incoming);
});
test('unnamed room messages have a deterministic sender fallback',()=>{
 const ctx=helpers(),v={},style={setProperty:(k,x)=>v[k]=x,removeProperty:k=>delete v[k]};
 ctx.setSenderBubbleColor(style,'room',[1,0,'','',0,'',null,false],'room-1');assert.ok(v['--bubble-color']);
});

test('live grouped representative change updates rendered sender colour',()=>{
 const values={},style={setProperty:(k,v)=>values[k]=v,removeProperty:k=>delete values[k]};
 const a=[1,80,'Alice','a',1,'',null,false],b=[1,99,'Bob','b',2,'',null,false];
 const clip={messages:[a,b],hidden:false,dataset:{visibleCount:'2'},style,classList:{toggle(){}},renderedMessage:a,title:'',offsetWidth:0};
 const lane={clientWidth:500,style:{setProperty(){},getPropertyValue(){return ''}},querySelectorAll:()=>[clip]},board={querySelector:()=>null,querySelectorAll:()=>[lane]};
 const ctx={liveTrack:true,mode:'timeline',liveFrame:0,span:20,liveMarkerFraction:.5,liveLastSecond:-1,clockLayout:'seconds',Date:{now:()=>100000},$:()=>board,requestAnimationFrame:()=>1,cancelAnimationFrame(){},renderTimelineClipContent(c,m){c.renderedMessage=m},updateTimeReadout(){},trackKind:()=> 'room',contactPreferenceIds:new Map([[1,'room-id']])};
 vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('function readableInk('),app.indexOf('function trackKey('))+app.slice(app.indexOf('let lastLiveFrameAt='),app.indexOf('function moveComposerTo(')),ctx);
 ctx.setSenderBubbleColor(style,'room',a,'room-id');const before=values['--bubble-color'];ctx.updateLiveFrame();assert.equal(clip.renderedMessage,b);assert.notEqual(values['--bubble-color'],before);
});
test('DM composer preview uses the outgoing bubble colour',()=>{
 const vals={},sample={style:{setProperty:(k,v)=>vals[k]=v,removeProperty:k=>delete vals[k]},remove(){}},lane={append(){}},row={dataset:{trackKey:'dm:1'},querySelector:()=>lane};
 const ctx={document:{createElement:()=>sample},trackKind:()=> 'dm',trackKey:(k,id)=>`${k}:${id}`,$:()=>({querySelectorAll:()=>[row]}),data:[],live:true,contactPreferenceIds:new Map([[1,'contact']]),getComputedStyle:()=>({getPropertyValue:p=>p})};
 vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('function readableInk('),app.indexOf('function trackKey('))+app.slice(app.indexOf('function styleTimelineComposer('),app.indexOf('function keepTimelineComposerVisible('))+app.slice(app.indexOf('function messageSampleClip('),app.indexOf('function styleMessageActionsForTrack(')),ctx);
 ctx.styleTimelineComposer(1,{style:{setProperty(){}}});const expected={};ctx.setSenderBubbleColor({setProperty:(k,v)=>expected[k]=v,removeProperty(){}},'dm',[1,0,'You','',0,'',null,true],'contact');assert.equal(vals['--bubble-color'],expected['--bubble-color']);
});

test('channel composer preview matches serialized outgoing sender, not local node name',()=>{
 const vals={},sample={style:{setProperty:(k,v)=>vals[k]=v,removeProperty:k=>delete vals[k]},remove(){}},lane={append(){}},row={dataset:{trackKey:'channel:1'},querySelector:()=>lane};
 const ctx={document:{createElement:()=>sample},trackKind:()=> 'channel',trackKey:(k,id)=>`${k}:${id}`,$:id=>id==='board'?{querySelectorAll:()=>[row]}:{value:'Alice'},data:[],live:true,contactPreferenceIds:new Map(),getComputedStyle:()=>({getPropertyValue:p=>p})};
 vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('function readableInk('),app.indexOf('function trackKey('))+app.slice(app.indexOf('function styleTimelineComposer('),app.indexOf('function keepTimelineComposerVisible('))+app.slice(app.indexOf('function messageSampleClip('),app.indexOf('function styleMessageActionsForTrack(')),ctx);
 ctx.styleTimelineComposer(1,{style:{setProperty(){}}});const expected={};ctx.setSenderBubbleColor({setProperty:(k,v)=>expected[k]=v,removeProperty(){}},'channel',[1,0,'You','',0,'',null,true]);assert.equal(vals['--bubble-color'],expected['--bubble-color']);
});
