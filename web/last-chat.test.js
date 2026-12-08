// Chat reopens on the conversation last opened there, found again by its preference id after the service restarts.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8');
const storage=(values=new Map())=>({values,getItem:k=>values.has(k)?values.get(k):null,setItem(k,v){values.set(k,String(v));}});
const load=()=>{const ctx={};vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf("const LAST_CHAT_KEY="),app.indexOf('function restoreLastChat()')),ctx);return ctx;};

test('nothing saved, or storage blocked, leaves the default chat',()=>{
  const ctx=load();
  assert.equal(ctx.savedLastChat(storage(),[new Map()],()=>true),null);
  assert.equal(ctx.savedLastChat({getItem(){throw Error('blocked');}},[new Map()],()=>true),null);
  const s=storage(new Map([['farscape.last-chat.v1','not json']]));
  assert.equal(ctx.savedLastChat(s,[new Map()],()=>true),null);
});

test('the chat is found by preference id even when its number has changed',()=>{
  const ctx=load(),s=storage();
  ctx.rememberLastChat(s,4,'pref-ops');
  const channels=new Map([[0,'pref-public'],[2,'pref-ops']]),contacts=new Map([[5,'pref-bob']]);
  assert.equal(ctx.savedLastChat(s,[channels,contacts],()=>true),2);
  ctx.rememberLastChat(s,9,'pref-bob');
  assert.equal(ctx.savedLastChat(s,[channels,contacts],()=>true),5);
  assert.equal(ctx.savedLastChat(s,[channels,new Map()],()=>true),null,'waits until the chat is listed');
});

test('without a preference id the number is used, if that chat exists',()=>{
  const ctx=load(),s=storage();
  ctx.rememberLastChat(s,3,null);
  assert.equal(ctx.savedLastChat(s,[new Map()],id=>id===3),3);
  assert.equal(ctx.savedLastChat(s,[new Map()],()=>false),null);
});

test('opening a chat remembers it, and the first state restores it before the default is picked',()=>{
  const open=app.slice(app.indexOf('function openConversation(id)'),app.indexOf('function destinationEntries'));
  assert.match(open,/lastChatPending=false;/);
  assert.match(open,/if\(live\)rememberLastChat\(localStorage,id,/);
  assert.match(app,/restoreLastChat\(\);\n\s*if \(!title\(activeChannel\)\) activeChannel=/);
  const select=app.slice(app.indexOf('function selectTrack('),app.indexOf('function selectTrack(')+200);
  assert.match(select,/lastChatPending=false;/,'a track chosen by hand is not overridden later');
});
