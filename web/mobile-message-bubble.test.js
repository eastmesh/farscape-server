const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
test('mobile hold menu is the same floating Copy/Reply/Favourite bubble as desktop',()=>{
 assert.ok(!source.includes('showMobileMessageBubble'));
 assert.ok(!source.includes('mobile-message-body'));
 assert.doesNotMatch(html,/mobile-message-bubble/);
 const show=source.slice(source.indexOf('function showMessageActionsBubble('),source.indexOf('messageActionFavorite.onclick='));
 assert.ok(!show.includes('matchMedia'));
 assert.ok(show.includes('[messageActionRetry]:[]),messageActionCopy,messageActionReply,messageActionFavorite,...(messageBlockTarget(message)?[messageActionBlock]:[]),...(title(message[0])?[messageActionOpen]:[])]'));
 assert.ok(show.includes('replaceChildren(...buttons)'));
});
test('mobile message inspection no longer diverts to a separate bubble',()=>{
 const open=source.slice(source.indexOf('function openMessageReader(message) {'),source.indexOf('function navigateMessageReader('));
 assert.ok(!open.includes('max-width:580px'));
});
