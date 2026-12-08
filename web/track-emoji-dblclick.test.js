import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const code=app.slice(app.indexOf('let trackEmojiPending=null;'),app.indexOf('// Group labels follow the channel label setting'));
function setup(){
 const timers=[];
 const ctx={setTimeout:f=>{timers.push(f);return timers.length;},clearTimeout:t=>{if(t)timers[t-1]=null;},window:{}};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 return {ctx,flush:()=>{for(const f of timers.splice(0))f?.();}};
}
const mark={},emoji={closest:s=>s==='.track-emoji'?mark:null},other={closest:s=>s==='.track-emoji'?{}:null},plain={closest:()=>null};
test('a click away from the emoji acts at once',()=>{
 const {ctx}=setup();const calls=[];
 ctx.trackEmojiClick({target:plain,detail:1},()=>calls.push('single'),()=>calls.push('double'));
 assert.deepEqual(calls,['single']);
});
test('a single click on the emoji acts after the double-click window',()=>{
 const {ctx,flush}=setup();const calls=[];
 ctx.trackEmojiClick({target:emoji,detail:1},()=>calls.push('single'),()=>calls.push('double'));
 assert.deepEqual(calls,[]);flush();assert.deepEqual(calls,['single']);
});
test('a double click on the emoji opens settings instead',()=>{
 const {ctx,flush}=setup();const calls=[];
 ctx.trackEmojiClick({target:emoji,detail:1},()=>calls.push('single'),()=>calls.push('double'));
 ctx.trackEmojiClick({target:emoji,detail:2},()=>calls.push('single'),()=>calls.push('double'));
 flush();assert.deepEqual(calls,['double']);
});
test('two clicks on different emojis are two single clicks',()=>{
 const {ctx,flush}=setup();const calls=[];
 ctx.trackEmojiClick({target:emoji,detail:1},()=>calls.push('a'),()=>calls.push('double'));
 ctx.trackEmojiClick({target:other,detail:1},()=>calls.push('b'),()=>calls.push('double'));
 flush();assert.deepEqual(calls,['a','b']);
});
test('a double tap counts even where the browser reports no click count',()=>{
 const {ctx,flush}=setup();const calls=[];
 ctx.trackEmojiClick({target:emoji,detail:1},()=>calls.push('single'),()=>calls.push('double'));
 ctx.trackEmojiClick({target:emoji,detail:1},()=>calls.push('single'),()=>calls.push('double'));
 flush();assert.deepEqual(calls,['double']);
});
test('tracks and groups both route their label clicks through it',()=>{
 assert.match(app,/title\.onclick=e=>trackEmojiClick\(e,\(\)=>selectTrack\(i\),\(\)=>colorButton\.onclick\(e\)\)/);
 assert.match(app,/toggle\.onclick=e=>trackEmojiClick\(e,\(\)=>focused\?toggleTrackFocus\(key\):toggleTrackGroupCollapsed\(id\),\(\)=>openTrackGroupSettings\(id\)\)/);
});
