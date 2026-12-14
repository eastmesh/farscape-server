const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
function harness(){
 const code=source.slice(source.indexOf('function endDrag(e) {'),source.indexOf("for (const type of ['pointerup'"));
 let now=0, tasks=new Map(), next=0, opened=[], focused=[];
 const ctx={largeBubblesOnly:false,drag:null,liveTrack:false,reorderDrag:null,trackResize:null,lastTrackTap:null,trackClickAction:'select',trackTapTimer:0,performance:{now:()=>now},tapTime:e=>e&&e.timeStamp>0?e.timeStamp:now,Math,JSON,board:{classList:{remove(){}},querySelectorAll:()=>[]},selectTrack(){},toggleTrackFocus:k=>focused.push(k),openTimelineComposer:(...args)=>opened.push(args),setTimeout:(fn,ms)=>{tasks.set(++next,{fn,at:now+ms});return next},clearTimeout:id=>tasks.delete(id)};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 return {ctx,opened,focused,tap(){ctx.drag={id:1,channel:'7',trackKey:'channel:7',hasClip:false,moved:false};ctx.endDrag({type:'pointerup',pointerId:1,clientX:40,clientY:60});now+=100;},flush(){now+=1000; for(const [id,t] of [...tasks]) if(t.at<=now){tasks.delete(id);t.fn();}}};
}
test('two empty track taps focus the destination instead of composing',()=>{const h=harness();h.tap();h.tap();h.flush();assert.deepEqual(h.focused,['channel:7']);assert.equal(h.opened.length,0);});
test('three track taps focus track without opening composer',()=>{const h=harness();h.tap();h.tap();h.tap();h.flush();assert.deepEqual(h.focused,['channel:7']);assert.equal(h.opened.length,0);});
test('floating composer sends to its original track even after selection changes',async()=>{
 const code=source.slice(source.indexOf('const timelineComposerDrafts='),source.indexOf("$('timelineComposeInput').addEventListener"));
 const elements={timelineComposeBubble:{hidden:true,style:{},dataset:{}},timelineComposeInput:{value:'',dataset:{},focus(){},setCustomValidity(){},setAttribute(){},setSelectionRange(){}}};let sent;
 const ctx={largeBubblesOnly:false,activeChannel:1,window:{innerWidth:1000,innerHeight:800},Math,Number,resizeMessageBubble(){},markTimelineComposerLength(){},packetDotsSending:()=>Object.assign(()=>{},{done(){}}),timelineReplyDrafts:new Map(),readerHasReplyText:(t,p)=>!!(p&&t.startsWith(p)?t.slice(p.length):t).trim(),splitMessage:t=>[t],messageByteLimit:()=>160,sendProgress:()=>()=>{},sendMessageParts:(destination,text)=>ctx.action('send',{destination,text}),styleTimelineComposer(){},$:id=>elements[id],action:async(type,data)=>{sent=data},refresh:async()=>{}};
 vm.createContext(ctx);vm.runInContext(code,ctx);ctx.openTimelineComposer(7,{clientX:100,clientY:100});ctx.activeChannel=2;elements.timelineComposeInput.value='hello';await ctx.sendTimelineComposer();assert.equal(sent.destination,7);
});
test('floating composer retains draft and reports send errors',async()=>{
 const code=source.slice(source.indexOf('const timelineComposerDrafts='),source.indexOf("$('timelineComposeInput').addEventListener"));let reported=false;
 const input={value:'',dataset:{},focus(){},setAttribute(){},setSelectionRange(){},setCustomValidity(s){this.error=s},reportValidity(){reported=true}},bubble={hidden:true,style:{},dataset:{}};
 const elements={timelineComposeBubble:bubble,timelineComposeInput:input};
 const ctx={largeBubblesOnly:false,activeChannel:1,window:{innerWidth:1000,innerHeight:800},Math,Number,resizeMessageBubble(){},markTimelineComposerLength(){},packetDotsSending:()=>Object.assign(()=>{},{done(){}}),timelineReplyDrafts:new Map(),readerHasReplyText:(t,p)=>!!(p&&t.startsWith(p)?t.slice(p.length):t).trim(),splitMessage:t=>[t],messageByteLimit:()=>160,sendProgress:()=>()=>{},sendMessageParts:(destination,text)=>ctx.action('send',{destination,text}),styleTimelineComposer(){},$:id=>elements[id],action:async()=>{throw Error('Radio still verifying')},refresh:async()=>{}};
 vm.createContext(ctx);vm.runInContext(code,ctx);ctx.openTimelineComposer(7,{clientX:100,clientY:100});input.value='keep this';await ctx.sendTimelineComposer();assert.equal(input.value,'keep this');assert.equal(bubble.hidden,false);assert.equal(input.error,'Radio still verifying');assert.equal(reported,true);
});
test('dismissing and reopening restores the draft for its destination',()=>{
 const code=source.slice(source.indexOf('const timelineComposerDrafts='),source.indexOf("$('timelineComposeInput').addEventListener"));const input={value:'',dataset:{},focus(){},setAttribute(){},setSelectionRange(){},setCustomValidity(){}},bubble={hidden:true,style:{},dataset:{}};const elements={timelineComposeBubble:bubble,timelineComposeInput:input};
 const ctx={largeBubblesOnly:false,activeChannel:0,window:{innerWidth:800,innerHeight:600},Math,Number,resizeMessageBubble(){},markTimelineComposerLength(){},packetDotsSending:()=>Object.assign(()=>{},{done(){}}),timelineReplyDrafts:new Map(),readerHasReplyText:(t,p)=>!!(p&&t.startsWith(p)?t.slice(p.length):t).trim(),splitMessage:t=>[t],messageByteLimit:()=>160,sendProgress:()=>()=>{},sendMessageParts:(destination,text)=>ctx.action('send',{destination,text}),styleTimelineComposer(){},$:id=>elements[id]};vm.createContext(ctx);vm.runInContext(code,ctx);ctx.openTimelineComposer(7,{clientX:10,clientY:10});input.value='unsent';ctx.closeTimelineComposer();ctx.openTimelineComposer(2,{clientX:10,clientY:10});assert.equal(input.value,'');ctx.openTimelineComposer(7,{clientX:10,clientY:10});assert.equal(input.value,'unsent');
});
test('sending an edited restored draft does not resurrect its earlier version',async()=>{
 const code=source.slice(source.indexOf('const timelineComposerDrafts='),source.indexOf("$('timelineComposeInput').addEventListener"));const input={value:'',dataset:{},focus(){},setAttribute(){},setSelectionRange(){},setCustomValidity(){}},bubble={hidden:true,style:{},dataset:{}};const elements={timelineComposeBubble:bubble,timelineComposeInput:input};const ctx={largeBubblesOnly:false,activeChannel:0,window:{innerWidth:800,innerHeight:600},Math,Number,resizeMessageBubble(){},markTimelineComposerLength(){},packetDotsSending:()=>Object.assign(()=>{},{done(){}}),timelineReplyDrafts:new Map(),readerHasReplyText:(t,p)=>!!(p&&t.startsWith(p)?t.slice(p.length):t).trim(),splitMessage:t=>[t],messageByteLimit:()=>160,sendProgress:()=>()=>{},sendMessageParts:(destination,text)=>ctx.action('send',{destination,text}),styleTimelineComposer(){},$:id=>elements[id],action:async()=>{},refresh:async()=>{}};vm.createContext(ctx);vm.runInContext(code,ctx);ctx.openTimelineComposer(7,{clientX:10,clientY:10});input.value='old draft';ctx.closeTimelineComposer();ctx.openTimelineComposer(7,{clientX:10,clientY:10});input.value='new draft';await ctx.sendTimelineComposer();ctx.openTimelineComposer(7,{clientX:10,clientY:10});assert.equal(input.value,'');
});
test('a delayed send cannot erase a newly opened destination draft',async()=>{
 const code=source.slice(source.indexOf('const timelineComposerDrafts='),source.indexOf("$('timelineComposeInput').addEventListener"));const input={value:'',dataset:{},focus(){},setAttribute(){},setSelectionRange(){},setCustomValidity(){}},bubble={hidden:true,style:{},dataset:{}};const elements={timelineComposeBubble:bubble,timelineComposeInput:input};let finish;
 const ctx={largeBubblesOnly:false,activeChannel:0,window:{innerWidth:800,innerHeight:600},Math,Number,resizeMessageBubble(){},markTimelineComposerLength(){},packetDotsSending:()=>Object.assign(()=>{},{done(){}}),timelineReplyDrafts:new Map(),readerHasReplyText:(t,p)=>!!(p&&t.startsWith(p)?t.slice(p.length):t).trim(),splitMessage:t=>[t],messageByteLimit:()=>160,sendProgress:()=>()=>{},sendMessageParts:(destination,text)=>ctx.action('send',{destination,text}),styleTimelineComposer(){},$:id=>elements[id],action:()=>new Promise(resolve=>finish=resolve),refresh:async()=>{}};vm.createContext(ctx);vm.runInContext(code,ctx);ctx.openTimelineComposer(7,{clientX:10,clientY:10});input.value='first';const sending=ctx.sendTimelineComposer();ctx.openTimelineComposer(2,{clientX:10,clientY:10});input.value='second';finish();await sending;assert.equal(input.value,'second');assert.equal(bubble.hidden,false);assert.equal(bubble.dataset.destination,'2');
});
test('double click on ruler never opens a composer',()=>{
 const code=source.slice(source.indexOf('function handleTimelineBackgroundClick('),source.indexOf("board.addEventListener('pointerdown'"));
 let id=0,opened=0,positions=[]; const pending=new Map();
 const ctx={largeBubblesOnly:false,timelineClickTimer:0,start:0,span:100,setRulerPosition(t){positions.push(t)},openTimelineComposer(){opened++},setTimeout(fn){pending.set(++id,fn);return id},clearTimeout(n){pending.delete(n)}};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 const lane={dataset:{},clientWidth:100,getBoundingClientRect:()=>({left:0})};
 ctx.handleTimelineBackgroundClick(lane,{clientX:40});ctx.handleTimelineBackgroundClick(lane,{clientX:40});for(const fn of pending.values())fn();assert.equal(opened,0);assert.deepEqual(positions,[40,40]);
});
