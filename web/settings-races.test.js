'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),audio=require('./channel-audio');
let indexedDB;try{({indexedDB}=require('fake-indexeddb'));}catch{}
function fixture(store){
 const elements={};function $(id){return elements[id]||(elements[id]={value:'',textContent:'',disabled:false,files:[],addEventListener(){},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}})}
 const ctx={$,radioReady:false,channelSlots:new Map(),contacts:new Map([[1,{kind:'dm'}],[2,{kind:'dm'}]]),contactPreferenceIds:new Map([[1,'alice'],[2,'bob']]),channelPreferenceIds:new Map(),channelEmojis:{},channelSoundModes:{},channelSoundKeys:{},trackColor:()=> '#123456',applyTrackColor(){},window:{ChannelAudio:audio,addEventListener(){}},localStorage:{setItem(){}},channelAudioStore:store,mode:'timeline',timeline(){}};
 ctx.firstNameEmoji=()=>'';vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('let channelSettingsTarget=null'),app.indexOf('function processChannelNotifications(')),ctx);return {ctx,$};
}
function storeFixture(){
 const records=new Map();return {records,getAllRecords:async()=>[...records],getRecord:async k=>records.get(k),readRecord:async k=>({record:records.get(k),blob:undefined}),get:async()=>undefined,saveRecord:async(k,revision,v)=>{const current=records.get(k);if((current?.revision||0)!==revision)throw Error('changed in another tab');const record={...v,revision:revision+1};records.set(k,record);return record}};
}
test('storage events refresh conversation preferences and redraw',()=>{
 const start=app.indexOf('function refreshConversationPreferences('),end=app.indexOf('function loadFavoriteMessages(');assert.ok(start>=0);
 const calls=[],ctx={TRACK_COLOR_STORAGE:'colors',trackColorOverrides:{},channelEmojis:{},channelSoundKeys:{},channelSoundModes:{},mode:'timeline',timeline:()=>calls.push('timeline'),chat:()=>calls.push('chat')};vm.createContext(ctx);vm.runInContext(app.slice(start,end),ctx);
 ctx.refreshConversationPreferences({key:'farscape.channel-emojis.v1',newValue:'{"dm:alice":"🌟"}'});assert.equal(ctx.channelEmojis['dm:alice'],'🌟');
 ctx.refreshConversationPreferences({key:'farscape.channel-sounds.v1',newValue:'{"dm:alice":true}'});assert.equal(ctx.channelSoundKeys['dm:alice'],true);
 ctx.refreshConversationPreferences({key:'farscape.channel-sound-modes.v1',newValue:'{"dm:alice":"silent"}'});assert.equal(ctx.channelSoundModes['dm:alice'],'silent');assert.ok(calls.length);
 ctx.refreshConversationPreferences({key:'colors',newValue:'{"dm-stable:alice":"#123456"}'});assert.equal(ctx.trackColorOverrides['dm-stable:alice'],'#123456');assert.match(app,/addEventListener\('storage',refreshConversationPreferences\)/);
});
test('old playback completion does not alter a newly opened dialog',async()=>{
 const store=storeFixture();store.records.set('dm:alice',{revision:1,blob:new Blob(['old'],{type:'audio/wav'}),mode:'custom',emoji:''});const {ctx,$}=fixture(store);let finish;ctx.window.ChannelAudio={...audio,play:()=>new Promise(r=>finish=r)};
 await ctx.openChannelSettings(1,'Alice','dm');const pending=$('channelSettingsTest').onclick();$('channelSettingsDialog').close();await ctx.openChannelSettings(2,'Bob','dm');$('channelSettingsStatus').textContent='Bob';finish();await pending;assert.equal($('channelSettingsStatus').textContent,'Bob');
});
test('old save completion cannot close or alter a newly opened dialog',async()=>{
 const store=storeFixture(),save=store.saveRecord;let release;store.saveRecord=async(...args)=>{await new Promise(r=>release=r);return save(...args)};const {ctx,$}=fixture(store);
 await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsEmoji').value='A';const pending=$('channelSettingsSave').onclick();$('channelSettingsDialog').close();await ctx.openChannelSettings(2,'Bob','dm');$('channelSettingsStatus').textContent='Bob';release();await pending;assert.equal($('channelSettingsDialog').open,true);assert.equal($('channelSettingsStatus').textContent,'Bob');assert.equal(store.records.get('dm:alice').emoji,'A');
});
test('failed save preserves prior record and reports error',async()=>{
 const store=storeFixture(),old=new Blob(['old'],{type:'audio/wav'});store.records.set('dm:alice',{revision:1,blob:old,mode:'custom',emoji:'old'});store.saveRecord=async()=>{throw Error('quota')};const {ctx,$}=fixture(store);await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsAudio').files=[new Blob(['new'],{type:'audio/wav'})];$('channelSettingsSoundMode').value='custom';await $('channelSettingsSave').onclick();assert.equal(await store.records.get('dm:alice').blob.text(),'old');assert.match($('channelSettingsStatus').textContent,/quota/);assert.equal($('channelSettingsDialog').open,true);
});
test('migration between reads cannot hide a legacy custom sound', {skip:!indexedDB},async()=>{
 const name='read-migration-'+Math.random(),base=audio.createStore({indexedDB,name});
 const blob=new Blob(['legacy'],{type:'audio/wav'});await base.put('dm:alice',blob);
 let migrated=false;const migrate=async()=>{if(!migrated){migrated=true;await base.saveRecord('dm:alice',0,{blob,mode:'custom',emoji:'new'},'dm:alice');}};
 const store={...base,getRecord:async(...args)=>{const result=await base.getRecord(...args);await migrate();return result;},readRecord:async(...args)=>{const result=await base.readRecord(...args);await migrate();return result;}};
 const {ctx}=fixture(store);ctx.channelSoundKeys['dm:alice']=true;ctx.channelSoundModes['dm:alice']='custom';
 const result=await ctx.readConversationRecord('dm:alice');assert.equal(migrated,true);assert.equal(result.mode,'custom');assert.equal(await result.blob.text(),'legacy');
});

test('legacy sound migrates through the dialog and removal persists', {skip:!indexedDB},async()=>{
 const name='app-migration-'+Date.now()+'-'+Math.random(),store=audio.createStore({indexedDB,name});await store.put('dm:alice',new Blob(['legacy'],{type:'audio/wav'}));
 const {ctx,$}=fixture(store);ctx.channelSoundKeys['dm:alice']=true;ctx.channelSoundModes['dm:alice']='custom';ctx.channelEmojis['dm:alice']='🔔';
 await ctx.openChannelSettings(1,'Alice','dm');assert.equal($('channelSettingsEmoji').value,'🔔');assert.equal($('channelSettingsSoundMode').value,'custom');await $('channelSettingsSave').onclick();
 let record=await store.getRecord('dm:alice');assert.equal(await record.blob.text(),'legacy');assert.equal(record.emoji,'🔔');assert.equal(await store.get('dm:alice'),undefined);
 await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsRemove').onclick();await $('channelSettingsSave').onclick();record=await store.getRecord('dm:alice');assert.equal(record.blob,null);assert.equal(record.mode,'default');assert.equal(record.emoji,'🔔');
});
test('two dialogs using actual IndexedDB reject stale replacement without losing the winner', {skip:!indexedDB},async()=>{
 const name='app-races-'+Date.now()+'-'+Math.random(),a=audio.createStore({indexedDB,name}),b=audio.createStore({indexedDB,name});await a.saveRecord('dm:alice',0,{blob:new Blob(['old'],{type:'audio/wav'}),mode:'custom',emoji:'old'});
 const first=fixture(a),second=fixture(b);await first.ctx.openChannelSettings(1,'Alice','dm');await second.ctx.openChannelSettings(1,'Alice','dm');
 first.$('channelSettingsAudio').files=[new Blob(['winner'],{type:'audio/wav'})];first.$('channelSettingsEmoji').value='winner';await first.$('channelSettingsSave').onclick();
 second.$('channelSettingsRemove').onclick();second.$('channelSettingsEmoji').value='loser';await second.$('channelSettingsSave').onclick();
 const record=await b.getRecord('dm:alice');assert.equal(record.revision,2);assert.equal(await record.blob.text(),'winner');assert.equal(record.emoji,'winner');assert.match(second.$('channelSettingsStatus').textContent,/changed/i);assert.equal(second.$('channelSettingsDialog').open,true);
});

test('startup snapshot invalidated by a save reloads all records',async()=>{
 const store=storeFixture();store.records.set('dm:bob',{revision:1,emoji:'Bob',mode:'silent',blob:null});let release;
 store.getAllRecords=(()=>{let first=true;return async()=>{if(first){first=false;const snapshot=[...store.records];return new Promise(r=>release=()=>r(snapshot));}return [...store.records];};})();
 const {ctx,$}=fixture(store);await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsEmoji').value='Alice';await $('channelSettingsSave').onclick();release();await new Promise(r=>setImmediate(r));
 assert.equal(ctx.channelEmojis['dm:alice'],'Alice');assert.equal(ctx.channelEmojis['dm:bob'],'Bob');
});

test('late save completion cannot overwrite a newer refreshed revision',async()=>{
 const store=storeFixture();let release,committed;store.saveRecord=async(k,revision,v)=>{const record={...v,revision:revision+1};store.records.set(k,record);committed=true;return new Promise(r=>release=()=>r(record));};
 const {ctx,$}=fixture(store);await ctx.openChannelSettings(1,'Alice','dm');$('channelSettingsEmoji').value='old';const pending=$('channelSettingsSave').onclick();assert.equal(committed,true);
 store.records.set('dm:alice',{revision:2,emoji:'new',mode:'silent',blob:null});await ctx.refreshAtomicConversationPreferences();assert.equal(ctx.channelEmojis['dm:alice'],'new');release();await pending;assert.equal(ctx.channelEmojis['dm:alice'],'new');
});

test('notifications use default chime when IndexedDB is unavailable',async()=>{
 const played=[],store=audio.createStore({indexedDB:null}),{ctx}=fixture(store);ctx.channelAudioDetector={update:()=>['dm:alice'],reset(){}};ctx.window.ChannelAudio={...audio,play:async blob=>played.push(blob)};
 vm.runInContext(app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement(')),ctx);
 ctx.processChannelNotifications({connection:'Connected',radioIdentity:'r',preferenceSession:'s',channelSyncReady:false,contacts:[]});await new Promise(r=>setImmediate(r));
 assert.equal(played.length,1);assert.equal(played[0],audio.defaultSound());
});

test('unavailable storage preserves silent and unavailable custom choices',async()=>{
 const played=[],store=audio.createStore({indexedDB:null}),{ctx}=fixture(store);ctx.channelAudioDetector={update:()=>['dm:silent','dm:custom','dm:legacy'],reset(){}};ctx.window.ChannelAudio={...audio,play:async blob=>played.push(blob)};
 ctx.channelSoundModes['dm:silent']='silent';ctx.channelSoundModes['dm:custom']='custom';ctx.channelSoundKeys['dm:legacy']=true;
 vm.runInContext(app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement(')),ctx);
 ctx.processChannelNotifications({connection:'Connected',radioIdentity:'r',preferenceSession:'s',channelSyncReady:false,contacts:[]});await new Promise(r=>setImmediate(r));assert.equal(played.length,0);
});
