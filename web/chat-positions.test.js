// Each chat keeps its scroll position and read mark across refreshes, and shows where unread messages begin.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const slice=(from,to)=>{const ctx={};vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf(from),app.indexOf(to)),ctx);return ctx;};
const keyOf=m=>`k${m[4]}`,outgoing=m=>!!m[7];
const msgs=[[1,10,'a','one',1],[1,20,'me','two',2,null,null,true],[1,30,'b','three',3],[1,30,'c','four',4]];

test('the first unread message follows the read mark and skips the reader\'s own',()=>{
  const ctx=slice('function firstUnreadIndex','function chatUnreadCount');
  assert.equal(ctx.firstUnreadIndex(msgs,{key:'k1',time:10},keyOf,outgoing),2,'own message two is not unread');
  assert.equal(ctx.unreadFrom(msgs,2,outgoing),2);
  assert.equal(ctx.firstUnreadIndex(msgs,{key:'k4',time:30},keyOf,outgoing),-1,'all read');
  assert.equal(ctx.firstUnreadIndex(msgs,{key:'gone',time:20},keyOf,outgoing),2,'a mark whose message is gone falls back to its time');
  assert.equal(ctx.firstUnreadIndex(msgs,undefined,keyOf,outgoing),-1,'no mark: nothing unread');
  assert.equal(ctx.unreadFrom(msgs,-1,outgoing),0);
});

test('saved positions load safely',()=>{
  const ctx=slice('const CHAT_POSITIONS_KEY=','let chatPositions=');
  const store=v=>({getItem:()=>v});
  const j=v=>JSON.stringify(v);
  assert.equal(j(ctx.loadChatPositions(store('{"pref:x":{"read":{"key":"k","time":1}}}'))),j({'pref:x':{read:{key:'k',time:1}}}));
  for(const bad of [null,'nonsense','[]','3']) assert.equal(j(ctx.loadChatPositions(store(bad))),'{}');
  assert.equal(j(ctx.loadChatPositions({getItem(){throw Error('blocked');}})),'{}');
});

test('chat keeps the scroll of the chat it re-renders, restores it on return, and marks what was seen',()=>{
  const fn=app.slice(app.indexOf('function chat() {'),app.indexOf('let chatScrollQueued'));
  assert.match(fn,/if\(same\)saveChatScroll\(id\);/);
  assert.match(fn,/restoreChatScroll\(log,chatRecord\(id\)\?\.scroll,same\?null:divider\);/);
  assert.match(fn,/markVisibleChatRead\(id\);/);
  assert.doesNotMatch(fn,/scrollTop = \$\('messages'\)\.scrollHeight/,'no longer always jumps to the bottom');
  assert.match(app,/if\(next!=='chat'\)\{chatShown=null;chatRendered=\{look:'',items:\[\]\};\}/,'returning to chat recomputes the divider and redraws');
  // A poll that changes nothing in the open chat leaves its log (and scroll) alone; new messages are only appended.
  assert.match(fn,/const grows=same && look===chatRendered\.look && sigs\.length>=old\.length && old\.every\(\(sig,i\)=>sig===sigs\[i\]\);/);
  assert.match(fn,/log\.append\(\.\.\.items\.slice\(old\.length\)\);\n\s*if\(atBottom\)log\.scrollTop=log\.scrollHeight;/);
  assert.match(fn,/sigs\.push\(`divider:\$\{key\}`\)/,'the unread line\'s count changing does not force a redraw');
  assert.match(app,/initialiseChatReadMarks\(\);\n\s*restoreLastChat\(\);/);
  assert.match(html,/\.chatlog \.unread-divider\{/);
  assert.match(html,/\.unread-count\{/);
});
