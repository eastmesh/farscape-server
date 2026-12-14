const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(__dirname+'/index.html','utf8'),js=fs.readFileSync(__dirname+'/app.js','utf8');
test('floating composer derives its look from the destination timeline message bubble',()=>{
 assert.match(js,/function styleTimelineComposer\(/);
 assert.match(js,/getComputedStyle\(sample\)/);
 assert.match(js,/styleTimelineComposer\(activeChannel,bubble\)/);
 assert.match(html,/timeline-compose-bubble textarea\{[^}]*background:transparent/);
});
test('a growing composer remains visible near the bottom of the screen',()=>{
 const code=js.slice(js.indexOf('function keepTimelineComposerVisible('),js.indexOf('function openTimelineComposer('))+js.slice(js.indexOf('function messageSampleClip('),js.indexOf('function styleMessageActionsForTrack('));const ctx={Math,Number,packetDotsSpace:()=>0};vm.createContext(ctx);vm.runInContext(code,ctx);
 const bubble={style:{top:'700px'},offsetHeight:180};ctx.keepTimelineComposerVisible(bubble,800);assert.equal(bubble.style.top,'612px');
});
test('sample uses the intended track and copies its computed appearance',()=>{
 const code=js.slice(js.indexOf('function styleTimelineComposer('),js.indexOf('function openTimelineComposer('))+js.slice(js.indexOf('function messageSampleClip('),js.indexOf('function styleMessageActionsForTrack('));let appended=false,removed=false;const copied={};
 const sample={style:{setProperty(k,v){this[k]=v}},remove(){removed=true}};const lane={append(e){assert.equal(e,sample);appended=true}};
 const rows=[{dataset:{trackKey:'channel:4'},querySelector(){throw Error('wrong track')}},{dataset:{trackKey:'channel:7'},querySelector(){return lane}}];
 const ctx={document:{createElement:()=>sample},trackKind:()=> 'channel',trackKey:(kind,id)=>`${kind}:${id}`,$:id=>id==='board'?{querySelectorAll:()=>rows}:{value:'Alice'},data:[],live:true,contactPreferenceIds:new Map(),setSenderBubbleColor:(style)=>style.setProperty('--bubble-color','hsl(60 65% 50%)'),getComputedStyle:el=>({getPropertyValue:p=>`computed-${p}`})};vm.createContext(ctx);vm.runInContext(code,ctx);
 ctx.styleTimelineComposer(7,{style:{setProperty:(k,v)=>copied[k]=v}});assert.equal(sample.style['--bubble-color'],'hsl(60 65% 50%)');assert.equal(copied.background,'computed-background');assert.equal(copied['border-left'],'computed-border-left');assert.equal(copied['border-radius'],'computed-border-radius');assert.equal(copied.width,'computed-width');assert.ok(appended&&removed);
});
test('the reply box takes the look our message will have after sending, not the replied-to message',()=>{
 const reply=js.slice(js.indexOf('messageActionReply.onclick='),js.indexOf('function styleTimelineComposer('));
 assert.match(reply,/openTimelineComposer\(message\[0\],/,'reply opens the floating composer, which samples an outgoing message');
 const code=js.slice(js.indexOf('function styleTimelineComposer('),js.indexOf('function openTimelineComposer('))+js.slice(js.indexOf('function messageSampleClip('),js.indexOf('function styleMessageActionsForTrack('));let marked;const copied={};
 const sample={style:{setProperty(k,v){this[k]=v}},remove(){}};const lane={append(){}};
 const rows=[{dataset:{trackKey:'dm:3'},querySelector:()=>lane}];
 const ctx={document:{createElement:()=>sample},trackKind:()=>'dm',trackKey:(kind,id)=>`${kind}:${id}`,$:()=>({querySelectorAll:()=>rows}),contactPreferenceIds:new Map(),
  setSenderBubbleColor:(style,kind,message)=>{marked=message;style.setProperty('--bubble-color','green')},getComputedStyle:()=>({getPropertyValue:p=>`computed-${p}`})};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.equal(vm.runInContext('styleAsOutgoingMessage',ctx)(3,{style:{setProperty:(k,v)=>copied[k]=v}},vm.runInContext('outgoingLook',ctx)),true);
 assert.equal(marked[7],true,'sampled as an outgoing message');assert.equal(marked[2],'You');
 assert.equal(copied.background,'computed-background');assert.equal(copied.color,'computed-color');
 assert.match(html,/timeline-compose-bubble textarea::placeholder\{color:inherit/);
});
