const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8');
test('DM default track colours follow the contact, not its slot',()=>{
 const code=app.slice(app.indexOf('function trackKey('),app.indexOf('function applyTrackColor('));
 const ctx={colors:['#79bdf2','#7cdbc2','#f2b776'],channels:[],contacts:new Map(),channelPreferenceIds:new Map(),contactPreferenceIds:new Map([[1,'alice'],[2,'bob'],[9,'alice']]),trackColorOverrides:{}};vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.equal(ctx.trackColor('dm',1),ctx.trackColor('dm',9),'the same contact keeps its colour in another slot');
 assert.ok(ctx.colors.includes(ctx.trackColor('dm',1)));
});
test('DM palette opens shared dialog and hides channel-only controls',()=>{
 assert.match(app,/openChannelSettings\(i,label,kind\)/);
 const html=fs.readFileSync(__dirname+'/index.html','utf8');assert.match(html,/data-channel-only/);
});
test('legacy numeric DM colors never follow a reused contact slot',()=>{
 const code=app.slice(app.indexOf('function trackKey('),app.indexOf('function applyTrackColor('));
 const ctx={colors:['#123456'],channels:[],contacts:new Map(),channelPreferenceIds:new Map(),contactPreferenceIds:new Map([[1,'alice']]),trackColorOverrides:{'dm:1':'#ff0000'}};vm.createContext(ctx);vm.runInContext(code,ctx);
 const alice=ctx.trackColor('dm',1);assert.notEqual(alice,'#ff0000');ctx.contactPreferenceIds.set(1,'bob');assert.notEqual(ctx.trackColor('dm',1),'#ff0000');ctx.contactPreferenceIds.clear();assert.notEqual(ctx.trackColor('dm',1),'#ff0000');
});
test('room defaults use palette and ignore legacy numeric colors',()=>{
 const code=app.slice(app.indexOf('function trackKey('),app.indexOf('function applyTrackColor('));
 const ctx={colors:['#123456'],channels:[],contacts:new Map(),channelPreferenceIds:new Map(),contactPreferenceIds:new Map([[1,'alice'],[9,'alice'],[2,'bob']]),trackColorOverrides:{'room:1':'#ff0000','dm-stable:alice':'#abcdef'}};vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.equal(ctx.trackColor('room',1),'#123456');assert.equal(ctx.trackColor('room',9),'#123456');assert.notEqual(ctx.trackColor('room',1),'#ff0000');assert.notEqual(ctx.trackColor('room',1),'#abcdef');
});
test('DM and room writes require a current stable identity and survive remapping',()=>{
 const code=app.slice(app.indexOf('function trackKey('),app.indexOf('let data = ['));
 const saved=[];const ctx={colors:['#123456'],channels:[],contacts:new Map(),channelPreferenceIds:new Map(),contactPreferenceIds:new Map(),trackColorOverrides:{},TRACK_COLOR_STORAGE:'colors',localStorage:{setItem:(...args)=>saved.push(args)},$:()=>({querySelectorAll:()=>[]}),contacts:new Map(),channel:()=>0,syncComposer(){},trackInk:()=>''};vm.createContext(ctx);vm.runInContext(code,ctx);
 ctx.applyTrackColor('dm',1,'#abcdef',true);ctx.applyTrackColor('room',1,'#abcdef',true);assert.deepEqual(ctx.trackColorOverrides,{});assert.equal(saved.length,0);
 ctx.contactPreferenceIds.set(1,'alice');ctx.applyTrackColor('dm',1,'#abcdef',true);ctx.applyTrackColor('room',1,'#fedcba',true);ctx.contactPreferenceIds.clear();ctx.contactPreferenceIds.set(7,'alice');ctx.contactPreferenceIds.set(1,'bob');assert.equal(ctx.trackColor('dm',7),'#abcdef');assert.equal(ctx.trackColor('room',7),'#fedcba');assert.notEqual(ctx.trackColor('dm',1),'#abcdef');
});
test('room dialog disables unverified identity and rejects a changed identity',async()=>{
 const code=app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications('));
 const els={};function $(id){return els[id]||(els[id]={value:'#abcdef',textContent:'',disabled:false,files:[],handlers:{},addEventListener(n,fn){this.handlers[n]=fn},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false;this.closed=true}})}
 const writes=[],ctx={$,radioReady:false,channelSlots:new Map(),contacts:new Map(),contactPreferenceIds:new Map(),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor:(...a)=>writes.push(a),window:{ChannelAudio:{soundMode:()=> 'default'},addEventListener(){}},channelAudioStore:{getAllRecords:async()=>[],getRecord:async()=>null,readRecord:async()=>({record:null,blob:null})},mode:'timeline',timeline(){}};ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(code,ctx);
 ctx.openChannelSettings(1,'Room','room');assert.equal($('channelSettingsColor').disabled,true);assert.match($('channelSettingsStatus').textContent,/identit/i);await $('channelSettingsSave').onclick();assert.equal(writes.length,0);
 ctx.contactPreferenceIds.set(1,'alice');await ctx.openChannelSettings(1,'Room','room');assert.equal($('channelSettingsColor').disabled,false);ctx.contactPreferenceIds.set(1,'bob');$('channelSettingsColor').handlers.input();await $('channelSettingsSave').onclick();assert.equal(writes.length,0);
});

test('stale contact kind or missing contact blocks palette input and save',async()=>{
 const code=app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications('));
 const els={};function $(id){return els[id]||(els[id]={value:'#abcdef',textContent:'',disabled:false,files:[],handlers:{},addEventListener(n,fn){this.handlers[n]=fn},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false;this.closed=true}})}
 const writes=[],contacts=new Map([[1,{kind:'dm'}]]),ctx={$,radioReady:false,channelSlots:new Map(),contacts,contactPreferenceIds:new Map([[1,'alice']]),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor:(...a)=>writes.push(a),window:{ChannelAudio:{soundMode:()=> 'default'},addEventListener(){}},channelAudioStore:{getAllRecords:async()=>[],getRecord:async()=>null,readRecord:async()=>({record:null,blob:null})},mode:'timeline',timeline(){}};ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(code,ctx);
 for(const [original,replacement] of [['dm','room'],['room','dm'],['dm',null]]){
  contacts.set(1,{kind:original});await ctx.openChannelSettings(1,'Contact',original);
  if(replacement)contacts.set(1,{kind:replacement});else contacts.delete(1);
  $('channelSettingsColor').handlers.input();await $('channelSettingsSave').onclick();
  assert.equal(writes.length,0,`${original} to ${replacement} must not write`);assert.notEqual($('channelSettingsDialog').closed,true);
 }
});

function palette(extra={}){
 const code=app.slice(app.indexOf('function trackKey('),app.indexOf('function applyTrackColor('));
 const colors=app.match(/^const colors = (\[[^\]]+\]);/m)[1];
 const ctx={channels:[],contacts:new Map(),channelPreferenceIds:new Map(),contactPreferenceIds:new Map(),trackColorOverrides:{},...extra};vm.createContext(ctx);vm.runInContext(`const colors=${colors};`+code+';this.colors=colors;',ctx);
 return ctx;
}
test('the default palette is twelve strong, distinct colours',()=>{
 const {colors}=palette();
 assert.equal(colors.length,12);assert.equal(new Set(colors).size,12);
 for(const hex of colors){
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255),max=Math.max(r,g,b),min=Math.min(r,g,b);
  assert.ok((max-min)/max>=.55,`${hex} is saturated`);assert.ok(max>=.55,`${hex} is not too dark`);
 }
});
test('default colours are spread at random, never repeat until all are used, and stay put',()=>{
 const names=['Public','#test','#hiking','#weather','#emergency','#ops','#news','#rail','#bikes','#food','#music','#games','#extra1','#extra2'];
 const ids=new Map(names.map((n,i)=>[i,`chan-${n}`]));
 const ctx=palette({channels:names,channelPreferenceIds:ids});
 const first=names.map((_,i)=>ctx.trackColor('channel',i));
 assert.equal(new Set(first.slice(0,12)).size,12,'the first twelve tracks all differ');
 assert.notDeepEqual(first.slice(0,12),[...ctx.colors],'not handed out in palette order');
 assert.notDeepEqual(first.slice(0,4),[first[0],first[0],first[0],first[0]]);
 // The same identities give the same colours in another browser, whatever the slot numbers say.
 const again=palette({channels:names,channelPreferenceIds:ids});
 assert.deepEqual(names.map((_,i)=>again.trackColor('channel',i)),first);
 // A new channel added at the end leaves the others alone.
 const grown=palette({channels:[...names,'#new'],channelPreferenceIds:new Map([...ids,[names.length,'chan-new']])});
 assert.deepEqual(names.map((_,i)=>grown.trackColor('channel',i)),first);
 // Choosing a colour for one track never moves another's default.
 const chosen=palette({channels:names,channelPreferenceIds:ids,trackColorOverrides:{'channel-stable:chan-Public':first[1]}});
 assert.equal(chosen.trackColor('channel',0),first[1]);
 assert.deepEqual(names.slice(1).map((_,i)=>chosen.trackColor('channel',i+1)),first.slice(1));
});
test('groups are offered a random colour no other group has, and a stable one by default',()=>{
 const code=app.slice(app.indexOf('function defaultTrackGroupColor('),app.indexOf('function renderTrackGroupSettings('));
 const colors=['#a00000','#00a000','#0000a0'];
 const ctx={colors,trackGroups:[{color:'#a00000'}],trackGroupAssignments:{},hashString:s=>s.length,trackColor:()=>'#123456',trackGroupColor:c=>c};vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.equal(ctx.defaultTrackGroupColor(()=>0),'#00a000');assert.equal(ctx.defaultTrackGroupColor(()=>.99),'#0000a0');
 ctx.trackGroups=colors.map(color=>({color}));assert.ok(colors.includes(ctx.defaultTrackGroupColor()),'when every colour is taken, any may repeat');
 assert.equal(ctx.trackGroupMemberColor('g1'),ctx.trackGroupMemberColor('g1'),'an empty group without a colour keeps one');
 ctx.trackGroupAssignments={'channel:2':'g1'};assert.equal(ctx.trackGroupMemberColor('g1'),'#123456','otherwise its first track’s');
});
