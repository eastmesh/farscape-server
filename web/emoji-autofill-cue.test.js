const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');

function loadAutofill(){
 const code=app.slice(app.indexOf('const CHANNEL_EMOJI_FAMILIES='),app.indexOf('let channelEmojiFamily='));
 const ctx={};vm.createContext(ctx);vm.runInContext(code+';this.api={CHANNEL_EMOJI_FAMILIES,autoAssignChannelEmojis};',ctx);return ctx.api;
}

test('auto-assign fills only channels without an emoji, from the family, avoiding emojis in use',()=>{
 const {CHANNEL_EMOJI_FAMILIES:families,autoAssignChannelEmojis:assign}=loadAutofill();
 const animals=families.animals;
 const result={...assign(['a','b','c','d'],{b:'📻',c:animals[0],x:animals[1],d:'  '},'animals')};
 assert.deepEqual(Object.keys(result).sort(),['a','d'],'channels with an emoji keep it');
 assert.equal(result.a,animals[2]);assert.equal(result.d,animals[3],'emojis used anywhere are skipped');
 assert.deepEqual({...assign(['a'],{},'nope')},{},'an unknown family assigns nothing');
 const many=Array.from({length:animals.length+2},(_,i)=>`k${i}`),wrapped=assign(many,{},'animals');
 assert.equal(Object.keys(wrapped).length,many.length,'a family that runs out starts over');
 for(const list of Object.values(families))assert.ok(list.length>=20 && new Set(list).size===list.length);
});

test('the display settings offer an emoji family and a fill button',()=>{
 assert.match(html,/id="channelEmojiFamily"/);assert.match(html,/id="channelEmojiAutofill"/);assert.match(html,/id="channelEmojiAutofillStatus"[^>]*role="status"/);
 for(const family of Object.keys(loadAutofill().CHANNEL_EMOJI_FAMILIES))assert.match(html,new RegExp(`id="channelEmojiFamily"[^]*?<option value="${family}">`));
 assert.match(app,/localStorage\.setItem\('channelEmojiFamily'/);
});

test('auto emoji height does not depend on :has(), and refits after resizes and font loads',()=>{
 assert.match(html,/\.track-header \.name\.has-track-emoji\{height:auto\}/);
 assert.doesNotMatch(html,/:has\(\.track-emoji\)/);
 assert.match(app,/title\.classList\?\.add\('has-track-emoji'\)/);
 assert.match(app,/document\.fonts\.addEventListener\?\.\('loadingdone',scheduleAutoEmojiRefit\)/);
 assert.match(app,/renderRulerTicks\(ruler\);syncCollapseControlPlacement\(\);scheduleAutoEmojiRefit\(\);/);
});

test('vivid mode shades the selected track header by 10%, outlines its lane and shades the selected message by 20%',()=>{
 const css=html.slice(html.indexOf('/* Vivid selection'));
 assert.match(css,/\.row\[data-track-key\]\.active \.track-header\{background:color-mix\(in srgb,var\(--track\) 90%,#000\)\}/);
 assert.match(css,/\.row\[data-track-key\]\.active \.lane\{box-shadow:inset 0 0 0 2px var\(--track-ink,#111\)\}/);
 assert.match(css,/\.clip\[aria-current=true\]:not\(\.dm-failed\)\{background:color-mix\(in srgb,var\(--bubble-color,var\(--track\)\) 80%,#000\)\}/);
});

test('skipping to a message moves the cue point to it',()=>{
 const code=app.slice(app.indexOf('function moveCueToMessage('),app.indexOf('function setRulerPosition('));
 const seek=app.slice(app.indexOf('function seekPlayback('),app.indexOf('function inspect('));
 const messages=[[1,100,'a','one',1],[1,200,'b','two',2],[1,300,'c','three',3]];
 const ctx={cueTime:null,cueMessageKey:null,playheadTime:null,playbackRunning:false,playbackQueue:[],playbackIndex:-1,selected:null,
  messageKey:m=>`k${m[4]}`,pausePlayback(){},syncPlaybackControls(){},inspect(group,m){ctx.selected=m;},
  activeTrackJumpMessage:d=>{const i=ctx.selected?messages.indexOf(ctx.selected):-1;return messages[i+d]||null;}};
 vm.createContext(ctx);vm.runInContext(code+seek,ctx);
 ctx.seekPlayback(1);assert.equal(ctx.cueTime,100);assert.equal(ctx.playheadTime,100);assert.equal(ctx.cueMessageKey,'k1');
 ctx.seekPlayback(1);assert.equal(ctx.cueTime,200);assert.equal(ctx.cueMessageKey,'k2');
 ctx.seekPlayback(-1);assert.equal(ctx.cueTime,100);
});

test('the cue point can be dragged in the time ruler',()=>{
 assert.match(app,/element\('span','','cue-handle'\)/);
 assert.match(html,/#board\.has-cue \.cue-handle\{display:block\}/);
 const code=app.slice(app.indexOf('function isRulerLane('),app.indexOf('// The rows of the unit a row belongs to:'));
 const ruler={},lane={parentElement:ruler,clientWidth:1000,getBoundingClientRect:()=>({left:100})},other={parentElement:{parentElement:null}};
 const board={firstElementChild:ruler};ruler.parentElement=board;
 const ctx={board,cueTime:50,start:0,span:100,liveTrack:false};vm.createContext(ctx);vm.runInContext(code,ctx);
 const at=(x,pointerType='mouse')=>({clientX:x,pointerType,target:{closest:()=>null}});
 assert.equal(ctx.isCueGrab(lane,at(600)),true);assert.equal(ctx.isCueGrab(lane,at(606)),true);assert.equal(ctx.isCueGrab(lane,at(620)),false);
 assert.equal(ctx.isCueGrab(lane,at(614,'touch')),true,'touch gets a wider grab area');
 assert.equal(ctx.isCueGrab(other,at(600)),false,'only the ruler lane grabs the cue');
 ctx.cueTime=null;assert.equal(ctx.isCueGrab(lane,at(600)),false);
 assert.equal(ctx.cueTimeAtPointer({laneLeft:100,width:1000},{clientX:350}),25);
 assert.equal(ctx.cueTimeAtPointer({laneLeft:100,width:1000},{clientX:5000}),100,'the cue stays inside the visible range');
});

test('autofill covers channels, then rooms and DMs that have a track',()=>{
 const code=app.slice(app.indexOf('function autofillConversationKeys('),app.indexOf('let channelEmojiFamily='));
 const contacts=new Map([[10,{id:10,kind:'dm',name:'Zed'}],[11,{id:11,kind:'dm',name:'Amy'}],[12,{id:12,kind:'room',name:'Hill'}],[13,{id:13,kind:'dm',name:'Quiet'}],[14,{id:14,kind:'repeater',name:'Rpt'}],[15,{id:15,kind:'dm',name:'Unverified'}],[16,{id:16,kind:'room',name:'Added'}]]);
 const ctx={contacts,channelPreferenceIds:new Map([[1,'c1'],[0,'c0']]),contactPreferenceIds:new Map([[10,'z'],[11,'a'],[12,'h'],[13,'q'],[14,'r'],[16,'ad']]),
  trackMessages:id=>[10,11,12,14,15].includes(id)?[[id]]:[],addedTimelineTracks:new Set(['room:16']),trackKey:(k,id)=>`${k}:${id}`};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.deepEqual([...ctx.autofillConversationKeys()],['c0','c1','room:ad','room:h','dm:a','dm:z']);
});

test('a selected track is outlined in its colour like a selected group, not shaded',()=>{
 assert.match(html,/#board \.row\.track-group-row\.active \.track-group-bar,#board \.row\[data-track-key\]\.active \.lane\{box-shadow:inset 0 0 0 2px var\(--track\)\}/);
 assert.doesNotMatch(html,/\.active \.lane\{background-color:(color-mix|#)/,'no theme shades the selected lane');
});
