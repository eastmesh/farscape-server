// A companion the radio dropped keeps its conversation, but the page does not offer to send to it.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8');
test('a conversation not on the radio cannot be sent to, and says why',()=>{
  const code=app.slice(app.indexOf('function canSendTo(id)'),app.indexOf('// Reply mode has no hint line'));
  const ctx={live:true,radioReady:true,contacts:new Map([[4,{kind:'dm',onRadio:false}],[5,{kind:'dm'}]]),title:()=>'Ann',trackKind:()=>'dm',OFF_RADIO_HINT:'off'};
  vm.createContext(ctx);vm.runInContext(code,ctx);
  assert.equal(ctx.canSendTo(4),false);assert.equal(ctx.replyHintText(4),'off');
  assert.equal(ctx.canSendTo(5),true);
  const sync=app.slice(app.indexOf('function syncComposer()'),app.indexOf('function syncComposer()')+1500);
  assert.match(sync,/c\?\.onRadio!==false/);assert.match(sync,/OFF_RADIO_HINT/);
  assert.ok(app.indexOf('const OFF_RADIO_HINT=')<app.indexOf('function syncComposer()'),'defined before first use');
});
