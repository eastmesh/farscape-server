'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),audio=require('./channel-audio');
test('insecure HTTP supports saving custom sound as an atomic record',async()=>{
 const els={},records=new Map();function $(id){return els[id]||(els[id]={value:'',textContent:'',disabled:false,files:[],addEventListener(){},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}})}
 const store={getAllRecords:async()=>[],getRecord:async k=>records.get(k),readRecord:async k=>({record:records.get(k),blob:null}),get:async()=>undefined,saveRecord:async(k,r,v)=>{assert.equal(r,0);const next={...v,revision:1};records.set(k,next);return next}};
 const ctx={$,radioReady:false,channelSlots:new Map(),contacts:new Map([[1,{kind:'dm'}]]),contactPreferenceIds:new Map([[1,'alice']]),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor(){},navigator:{},window:{ChannelAudio:audio,addEventListener(){}},mode:'timeline',localStorage:{getItem:()=>null,setItem(){}},channelAudioStore:store,timeline(){}};
 ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications(')),ctx);
 await ctx.openChannelSettings(1,'Alice','dm');assert.equal($('channelSettingsAudio').disabled,false);
 $('channelSettingsAudio').files=[new Blob(['sound'],{type:'audio/wav'})];$('channelSettingsSoundMode').value='custom';$('channelSettingsEmoji').value='🔔';await $('channelSettingsSave').onclick();
 assert.equal(records.get('dm:alice').emoji,'🔔');assert.equal(await records.get('dm:alice').blob.text(),'sound');assert.equal($('channelSettingsDialog').open,false);
});
