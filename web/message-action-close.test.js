const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
test('message actions have no close button; clicking off closes the bubble',()=>{
 assert.doesNotMatch(html,/id="messageActionClose"/);
 assert.ok(!app.includes('messageActionClose'));
 assert.match(app,/document\.addEventListener\('pointerdown',e=>dismissFloatingBoxes\(e\),true\)/);
});
test('the actions, message and reply boxes close when pressing elsewhere or scrolling',()=>{
  const vm=require('node:vm');
  const code=app.slice(app.indexOf('function dismissFloatingBoxes('),app.indexOf("document.addEventListener('pointerdown',e=>dismissFloatingBoxes(e),true)"));
  assert.match(app,/for\(const type of \['wheel','touchmove'\]\)document\.addEventListener\(type,e=>dismissFloatingBoxes\(e,\{scrolling:true\}\),\{capture:true,passive:true\}\)/);
  const actions={hidden:false},composer={hidden:false},anchor={},reply={},lane={},closed=[];
  const ctx={$:id=>({messageActionsBubble:actions,timelineComposeBubble:composer})[id],actionBubbleAnchor:anchor,messageActionReply:reply,
    closeMessageActionsBubble:()=>{closed.push('actions');actions.hidden=true;},closeTimelineComposer:()=>{closed.push('composer');composer.hidden=true;}};
  vm.createContext(ctx);vm.runInContext(code,ctx);
  const at=(...path)=>({composedPath:()=>path});
  const reset=()=>{actions.hidden=false;composer.hidden=false;closed.length=0;};
  ctx.dismissFloatingBoxes(at(lane));assert.deepEqual(closed,['actions','composer'],'pressing a lane closes both');
  reset();ctx.dismissFloatingBoxes(at(actions));assert.deepEqual(closed,['composer'],'pressing inside the actions keeps them open');
  reset();ctx.dismissFloatingBoxes(at(composer));assert.deepEqual(closed,['actions'],'pressing inside the composer keeps it open');
  reset();ctx.dismissFloatingBoxes(at(anchor));assert.deepEqual(closed,['composer'],'pressing the message that opened the actions keeps them');
  reset();ctx.dismissFloatingBoxes(at(reply,actions));assert.deepEqual(closed,[],'Reply opens the composer without closing it');
  reset();ctx.dismissFloatingBoxes(at(anchor,lane),{scrolling:true});assert.deepEqual(closed,['actions','composer'],'scrolling closes both, even over the message');
  reset();ctx.dismissFloatingBoxes(at(composer),{scrolling:true});assert.deepEqual(closed,['actions'],'scrolling inside the composer keeps it');
});
test('Escape closes the message actions',()=>{
  assert.match(app,/if\(e\.key==='Escape' && !e\.defaultPrevented && !\$\('messageActionsBubble'\)\.hidden\)\{closeMessageActionsBubble\(\);e\.preventDefault\(\);return;\}/);
});
test('bubble reply prefills the sender mention and refuses a mention-only reply', () => {
  const app = require('node:fs').readFileSync(__dirname + '/app.js', 'utf8');
  const assert = require('node:assert/strict');
  assert.match(app, /const initial=readerReplyDraft\(''/);
  assert.match(app, /\{text:initial\.text,autoPrefix:initial\.autoPrefix,draftKey:messageKey\(message\),message\}/);
  assert.match(app, /!readerHasReplyText\(original,input\.dataset\.replyPrefix\|\|''\)/);
});
