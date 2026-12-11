'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),audio=require('./channel-audio.js');
test('room and DM incoming notifications use independent stable identities and baseline on reconnect',async()=>{
 const code=app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement('));
 const played=[],ctx={channelAudioDetector:audio.createDetector(),channelSoundModes:{'dm:alice':'custom','room:alice':'silent'},channelSoundKeys:{'dm:alice':true},channelAudioStore:{get:async k=>`file:${k}`},window:{ChannelAudio:{...audio,defaultSound:()=> 'default',builtInSound:m=>m==='default'?'default':null,play:async x=>played.push(x)}}};ctx.readConversationRecord=async key=>({mode:ctx.channelSoundModes[key]||'default',blob:ctx.channelSoundKeys[key]?await ctx.channelAudioStore.get(key):null});vm.createContext(ctx);vm.runInContext(code,ctx);
 const msg=(id,outgoing=false)=>[0,0,'x','x',id,null,null,outgoing];
 const state={connection:'Connected',channelSyncReady:true,radioIdentity:'r',preferenceSession:'s',channels:[],contacts:[{id:1,kind:'dm',preferenceId:'alice',messages:[msg(1)]},{id:2,kind:'room',preferenceId:'alice',messages:[msg(2)]},{id:3,kind:'dm',preferenceId:'bob',messages:[]}]};
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 ctx.processChannelNotifications(state);await settle();assert.deepEqual(played,[]);
 state.contacts[0].messages.push(msg(3,true),msg(4));state.contacts[1].messages.push(msg(5));state.contacts[2].messages.push(msg(6));ctx.processChannelNotifications(state);await settle();assert.deepEqual([...played].sort(),['default','file:dm:alice']);
 state.preferenceSession='new';state.contacts[0].messages.push(msg(7));ctx.processChannelNotifications(state);await settle();assert.equal(played.length,2);
 state.contacts[0].id=9;state.contacts[0].messages.push(msg(8));ctx.processChannelNotifications(state);await settle();assert.equal(played[2],'file:dm:alice');
});

test('room and DM emoji labels remain distinct across stable identity remaps',()=>{
 const code=app.slice(app.indexOf('function channelTrackLabel('),app.indexOf('function stableMessageKey('));
 const ctx={channelPreferenceIds:new Map([[1,'shared']]),contactPreferenceIds:new Map([[2,'shared'],[3,'shared'],[8,'shared']]),channelEmojis:{shared:'📻','dm:shared':'💬','room:shared':'🏠'},channelLabelMode:'emoji'};vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.equal(ctx.channelTrackLabel('channel',1,'radio'),'📻');assert.equal(ctx.channelTrackLabel('dm',2,'Alice'),'💬');assert.equal(ctx.channelTrackLabel('room',3,'Room'),'🏠');assert.equal(ctx.channelTrackLabel('dm',8,'Alice'),'💬');
});

test('saving an atomic record preserves a different conversation',async()=>{
 const code=app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications('));
 const els={},records=new Map([['room:bob',{revision:1,emoji:'🏠',mode:'silent',blob:null}]]);function $(id){return els[id]||(els[id]={value:'',textContent:'',disabled:false,files:[],addEventListener(){},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}})}
 const store={getAllRecords:async()=>[...records],getRecord:async k=>records.get(k),readRecord:async k=>({record:records.get(k),blob:null}),get:async()=>undefined,saveRecord:async(k,r,v)=>{assert.equal(r,0);const next={...v,revision:1};records.set(k,next);return next}};
 const ctx={$,radioReady:false,channelSlots:new Map(),contacts:new Map([[1,{kind:'dm'}]]),contactPreferenceIds:new Map([[1,'alice']]),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor(){},window:{ChannelAudio:audio,addEventListener(){}},localStorage:{setItem(){}},channelAudioStore:store,mode:'timeline',timeline(){}};ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(code,ctx);
 await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsEmoji').value='💬';$('channelSettingsSoundMode').value='silent';await $('channelSettingsSave').onclick();
 assert.equal(records.get('dm:alice').emoji,'💬');assert.equal(records.get('dm:alice').mode,'silent');assert.equal(records.get('room:bob').emoji,'🏠');assert.equal(records.get('room:bob').mode,'silent');
});

test('automatic notification resolves a versioned sound reference',async()=>{
 const code=app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement('));const key='room:alice:v:version',played=[];const ctx={channelAudioDetector:{update:()=>['room:alice'],reset(){}},channelSoundModes:{'room:alice':'custom'},channelSoundKeys:{'room:alice':key},channelAudioStore:{get:async k=>k},window:{ChannelAudio:{...audio,play:async b=>played.push(b)}}};ctx.readConversationRecord=async key=>({mode:ctx.channelSoundModes[key]||'default',blob:await ctx.channelAudioStore.get(ctx.channelSoundKeys[key])});vm.createContext(ctx);vm.runInContext(code,ctx);ctx.processChannelNotifications({connection:'Connected',radioIdentity:'r',preferenceSession:'s',channelSyncReady:true,channels:[]});await new Promise(r=>setImmediate(r));assert.deepEqual(played,[key]);
});
