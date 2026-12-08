// A failed outgoing message (direct, room or channel) offers Retry, which asks the radio server to send it again.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function harness(answer){
  const calls=[],els={};const el=id=>els[id]??={id,hidden:true,textContent:''};
  const ctx={live:true,mode:'timeline',$:el,refresh:async()=>calls.push('refresh'),action:async(op,body)=>{calls.push([op,body]);return answer();}};
  vm.createContext(ctx);
  vm.runInContext(js.slice(js.indexOf('const canRetryMessage='),js.indexOf('function closeMessageActionsBubble(){'))+';this.can=canRetryMessage;this.retry=retryMessage;',ctx);
  return {ctx,calls,el};
}
test('only failed messages we sent can be retried, and only with a radio',()=>{
  const {ctx}=harness();
  assert.equal(ctx.can([3,100,'You','hi',42,'Failed',null,true]),true);
  assert.equal(ctx.can([3,100,'You','hi',42,'Sent',null,true]),false);
  assert.equal(ctx.can([3,100,'Bob','hi',42,'Failed',null,false]),false,'not incoming messages');
  ctx.live=false;assert.equal(ctx.can([3,100,'You','hi',42,'Failed',null,true]),false,'not in the demo');
});
test('retry sends the message id to the server and refreshes',async()=>{
  const {ctx,calls}=harness(async()=>({}));const button={disabled:false};
  await ctx.retry([3,100,'You','hi',42,'Failed',null,true],button);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['retry',{destination:3,message:42}],'refresh']);
  assert.equal(button.disabled,true,'the button stays disabled while the message is replaced');
});
test('a failed retry says why and can be tried again',async()=>{
  const {ctx,el}=harness(async()=>{throw Error('Log into the room first');});const button={disabled:false};
  await ctx.retry([3,100,'You','hi',42,'Failed',null,true],button);
  assert.equal(button.disabled,false);assert.equal(el('timelineNotice').textContent,'Log into the room first');assert.equal(el('timelineNotice').hidden,false);
});
test('Retry appears in the message actions bubble and beside Failed in chat',()=>{
  assert.match(html,/<button id="messageActionRetry" type="button" aria-label="Retry sending" title="Retry sending">/);
  assert.match(js,/if \(canRetryMessage\(m\)\) \{ const retry=element\('button','Retry','message-retry'\)/);
  assert.match(js,/messageActionRetry\.onclick=\(\)=>\{const message=actionBubbleMessage;closeMessageActionsBubble\(\);if\(message\)retryMessage\(message\);\};/);
});
