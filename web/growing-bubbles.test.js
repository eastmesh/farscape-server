const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');const html=fs.readFileSync(__dirname+'/index.html','utf8'),js=fs.readFileSync(__dirname+'/app.js','utf8');
test('reply replacement does not dismiss its own bubble',()=>{assert.match(js,/!path\.includes\(composer\)&&\(scrolling\|\|!path\.includes\(messageActionReply\)\)\)closeTimelineComposer\(\)/,'the Reply press does not dismiss the composer it opened');});
test('floating and reply composers use auto-growing textareas',()=>{assert.match(html,/<textarea id="timelineComposeInput"[^>]*rows="1"/);assert.match(js,/document\.createElement\('textarea'\)/);assert.match(js,/function resizeMessageBubble\(/);assert.match(js,/scrollHeight/);assert.match(js,/resizeMessageBubble\(input\)/);});
test('reply and floating composers grow instead of scrolling',()=>{
 for(const sel of ['.timeline-compose-bubble textarea{']){const rule=html.slice(html.indexOf(sel),html.indexOf('}',html.indexOf(sel)));assert.match(rule,/overflow-y:hidden/);assert.doesNotMatch(rule,/max-height/);}
 const vm=require('node:vm'),code=js.slice(js.indexOf('function resizeMessageBubble('),js.indexOf('messageActionReply.onclick'));
 const ctx={window:{innerHeight:800},Math,packetDotsSpace:()=>0};vm.createContext(ctx);vm.runInContext(code,ctx);
 const input={style:{},offsetHeight:34,clientHeight:32,scrollHeight:240};ctx.resizeMessageBubble(input);
 assert.equal(input.style.height,'242px');assert.equal(input.style.overflowY,'hidden');
 input.scrollHeight=2000;ctx.resizeMessageBubble(input);assert.equal(input.style.height,'784px');assert.equal(input.style.overflowY,'auto');
});
test('touch holds on the timeline suppress the browser long-press menu and text selection',()=>{
 assert.match(html,/#board :is\(\.lane,\.clip[^)]*\)\{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none\}/);
 assert.match(js,/board\.addEventListener\('contextmenu',e=>\{if\(boardPointerType!=='mouse'/);
 assert.match(js,/board\.addEventListener\('selectstart'/);
});
