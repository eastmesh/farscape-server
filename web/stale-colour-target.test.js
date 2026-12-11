'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),audio=require('./channel-audio');
test('a colour changed during async sound save is not overwritten by the earlier captured value',async()=>{
 let release;const writes=[],els={};function $(id){return els[id]||(els[id]={value:'',textContent:'',disabled:false,files:[],addEventListener(name,fn){this.handlers??={};this.handlers[name]=fn},handlers:{},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}})}
 const store={getAllRecords:async()=>[],getRecord:async()=>null,readRecord:async()=>({record:{revision:0,blob:null,mode:'default',emoji:''},blob:null}),saveRecord:async(k,r,v)=>{await new Promise(resolve=>release=resolve);return {...v,revision:1}}};
 const ctx={$,lastState:null,radioReady:false,channelSlots:new Map(),contacts:new Map([[1,{kind:'dm'}]]),contactPreferenceIds:new Map([[1,'alice']]),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor:(...args)=>writes.push(args),window:{ChannelAudio:audio,addEventListener(){}},localStorage:{setItem(){}},channelAudioStore:store,mode:'timeline',timeline(){}};
 ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications(')),ctx);
 await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsColor').value='#aaaaaa';const pending=$('channelSettingsSave').onclick();$('channelSettingsColor').value='#abcdef';$('channelSettingsColor').handlers.input();release();await pending;
 assert.equal(writes.length,1);assert.equal(writes[0][2],'#abcdef');assert.equal($('channelSettingsDialog').open,false);
});
test('colour remains available when sound settings fail to load',async()=>{
 const els={},writes=[];function $(id){return els[id]||(els[id]={value:'',textContent:'',disabled:false,files:[],handlers:{},addEventListener(n,fn){this.handlers[n]=fn},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}})}
 const ctx={$,lastState:null,radioReady:false,channelSlots:new Map(),contacts:new Map(),contactPreferenceIds:new Map(),channelPreferenceIds:new Map([[0,'channel-a']]),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor:(...args)=>writes.push(args),window:{ChannelAudio:audio,addEventListener(){}},localStorage:{setItem(){}},channelAudioStore:{readRecord:async()=>{throw Error('IDB unavailable')}},mode:'timeline',timeline(){}};
 ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications(')),ctx);
 const loading=ctx.openChannelSettings(0,'Channel','channel');await loading;assert.equal($('channelSettingsColor').disabled,false);$('channelSettingsColor').value='#abcdef';$('channelSettingsColor').handlers.input();assert.equal(writes.length,1);assert.match($('channelSettingsStatus').textContent,/IDB unavailable/);
});
test('a remapped conversation during async save never receives the original colour',async()=>{
 let release;const writes=[],els={};function $(id){return els[id]||(els[id]={value:'',textContent:'',disabled:false,files:[],addEventListener(){},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}})}
 const store={getAllRecords:async()=>[],getRecord:async()=>null,readRecord:async()=>({record:null,blob:null}),get:async()=>null,saveRecord:async(k,r,v)=>{await new Promise(resolve=>release=resolve);return {...v,revision:1}}};
 const ctx={$,lastState:null,radioReady:false,channelSlots:new Map(),contacts:new Map([[1,{kind:'dm'}]]),contactPreferenceIds:new Map([[1,'alice']]),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor:(...args)=>writes.push(args),window:{ChannelAudio:audio,addEventListener(){}},localStorage:{setItem(){}},channelAudioStore:store,mode:'timeline',timeline(){}};
 ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications(')),ctx);
 await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsColor').value='#abcdef';const pending=$('channelSettingsSave').onclick();ctx.contactPreferenceIds.set(1,'bob');release();await pending;
 assert.deepEqual(writes,[]);assert.equal($('channelSettingsDialog').open,true);assert.match($('channelSettingsStatus').textContent,/conversation changed/i);
});
