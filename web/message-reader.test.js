import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
function load(name,extra={}) {
 const match=app.match(new RegExp(`function ${name}\\([^]*?\\n\\}`));
 assert.ok(match,`${name} must exist`);
 const context={...extra};runInNewContext(match[0],context);return context[name];
}
test('the old message reader is gone; global search and the shortcuts use the enlarged message',()=>{
 assert.doesNotMatch(html,/<dialog id="reader"|#reader\b|--reader-/);
 assert.doesNotMatch(app,/openMessageReader|closeReader|readerMessage|syncReaderViewport|readerComposer/);
 const search=readFileSync(new URL('./global-search.js',import.meta.url),'utf8');
 assert.match(search,/openMessageZoom\(current\)/);assert.doesNotMatch(search,/openMessageReader/);
 const shortcuts=readFileSync(new URL('./button-shortcuts.js',import.meta.url),'utf8');
 assert.match(shortcuts,/open\.at\(-1\)!==document\.getElementById\('messageZoomDialog'\)/);
 assert.match(shortcuts,/'reader:close'\) && \(shortcutMayActivate\(event\)\|\|chord==='Escape'\)\)dismissMessageZoom\(\);/);
 assert.match(shortcuts,/'reader:previous'\)\)navigateMessageZoom\(-1\);/);
 assert.match(shortcuts,/'reader:previous':'Enlarged message: previous'/);
 assert.match(app,/longPressTimer/);
 assert.match(app,/navigator\.clipboard/);
 assert.match(app,/touchDoubleTapTimer/);
 assert.match(app,/pointerType==='touch'/);
});
test('reader navigation stays in the selected channel and respects boundaries',()=>{
 const adjacent=load('readerAdjacentMessage');
 const a=[1,20,'A','a',10],b=[1,20,'B','b',11],c=[1,30,'C','c',12],other=[2,21,'X','x',13];
 const rows=[c,other,b,a];
 assert.equal(adjacent(rows,b,-1),a);assert.equal(adjacent(rows,b,1),c);
 assert.equal(adjacent(rows,a,-1),null);assert.equal(adjacent(rows,c,1),null);
 assert.equal(adjacent(rows,[...b],1),c);
});
test('polling leaves a focused composer in place when its host has not changed',()=>{
 let calls=0;const host={append(node){calls++;node.parentElement=this}};
 const nodes={composer:{parentElement:host},demoNotice:{parentElement:host}};
 const move=load('moveComposerTo',{$:id=>nodes[id]});
 move(host);assert.equal(calls,0);
 const other={append:host.append};move(other);assert.equal(calls,2);
});
test('a drag is a swipe when it goes far enough or is flicked, along its main axis',()=>{
 const axis=load('bubbleSwipeAxis',{BUBBLE_SWIPE_DISTANCE:80,BUBBLE_FLICK_SPEED:.6});
 const j=v=>JSON.stringify(v);
 assert.equal(j(axis({dx:-90,dy:10,vx:-.1,vy:0})),j({horizontal:true,sign:-1}),'far enough to the left');
 assert.equal(j(axis({dx:20,dy:120,vx:0,vy:.2})),j({horizontal:false,sign:1}),'far enough downwards');
 assert.equal(axis({dx:60,dy:5,vx:.2,vy:0}),null,'short and slow springs back');
 assert.equal(j(axis({dx:40,dy:5,vx:.9,vy:0})),j({horizontal:true,sign:1}),'a quick flick is enough');
 assert.equal(axis({dx:40,dy:5,vx:-.9,vy:0}),null,'a flick back the other way is not');
 assert.equal(axis({dx:20,dy:5,vx:2,vy:0}),null,'a flick still has to move 30px');
});
test('big bubbles follow the finger and fly off, or spring back',()=>{
 assert.match(app,/bubbleSwipe\(\$\('messageZoomBubble'\),\{/,'the enlarged message');
 assert.match(app,/bubbleSwipe\(\$\('messageZoomReply'\),\{follow:\(dx,dy\)=>\[dx,dy\],decide:gesture=>bubbleSwipeAxis\(gesture\)&&zoomReplying\?\(\)=>closeMessageZoomReply\(\):null\}\);/,'writing and replying put away, keeping the draft');
 assert.match(app,/follow:\(dx,dy\)=>\[readerAdjacentMessage\(data,zoomMessage,dx<0\?1:-1\)\?dx:dx\*\.3,messageZoomScrolls\(\)\?0:dy\]/,'resisting at either end, and vertically while it scrolls');
 assert.match(app,/return readerAdjacentMessage\(data,zoomMessage,direction\)\?\(\)=>\{navigateMessageZoom\(direction,!zoomPeek\);hideMessageZoomPeek\(\);\}:null;\}\n\s*return messageZoomScrolls\(\)\?null:\(\)=>closeMessageZoom\(\);/,'sideways steps, up or down closes');
 assert.match(app,/if\(e\.pointerType==='mouse' \|\| element\.classList\.contains\('flying'\)\)return;/,'touch and pen only: a mouse drag selects text');
 assert.match(app,/if\(window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches\)\{finish\(\);return;\}/,'no fly-off with reduced motion');
 const transform=load('bubbleSwipeTransform');
 assert.equal(transform(48,-10),'translate(48px,-10px) rotate(2deg)');assert.equal(transform(-900,0),'translate(-900px,0px) rotate(-12deg)','the tilt is capped');
});
test('every big bubble keeps a drop shadow, length colours included',()=>{
 assert.match(html,/\.message-zoom-bubble\{[^}]*--zoom-drop:0 14px 44px #000a;box-shadow:var\(--zoom-drop\)/);
 assert.match(html,/#messageZoomReply\[data-length=room\]\{box-shadow:0 0 0 2px #30a46c99,var\(--zoom-drop\)!important\}/);
 assert.match(html,/#messageZoomReply\[data-length=near\]\{box-shadow:0 0 0 2px #e5484d99,var\(--zoom-drop\)!important\}/);
 assert.match(html,/<form id="messageZoomReply" class="message-zoom-bubble message-zoom-reply"/,'writing and replying are big bubbles too');
});
test('an automatic mention alone is not a sendable reply',()=>{
 const hasText=load('readerHasReplyText');
 assert.equal(hasText('@[Maya] ','@[Maya] '),false);
 assert.equal(hasText('@[Maya]   ','@[Maya] '),false);
 assert.equal(hasText('@[Maya] hello','@[Maya] '),true);
 assert.equal(hasText('hello',''),true);
});
test('channel reply mentions the sender without losing draft; DM reply stays private',()=>{
 const reply=load('readerReplyDraft');
 assert.deepEqual({...reply('hello','','Maya','channel',false)},{text:'@[Maya] hello',autoPrefix:'@[Maya] '});
 assert.deepEqual({...reply('@[Maya] hello','@[Maya] ','Lee','channel',false)},{text:'@[Lee] hello',autoPrefix:'@[Lee] '});
 assert.deepEqual({...reply('hello','','Maya','dm',false)},{text:'hello',autoPrefix:''});
 assert.deepEqual({...reply('hello','','You','channel',true)},{text:'hello',autoPrefix:''});
});
test('pressing and holding a timeline message enlarges it into a large swipeable bubble scoped to its channel',()=>{
 for(const id of ['messageZoomDialog','messageZoomBubble','messageZoomBody','messageZoomPrevious','messageZoomNext']) assert.match(html,new RegExp(`id="${id}"`));
 assert.match(app,/b\.longPressTriggered=true;window\.getSelection\?\.\(\)\?\.removeAllRanges\(\);holdAction\(\);\},550\);/,'a hold enlarges the message');
 assert.equal((app.match(/clickTimer=0;doubleAction\(\);/g)||[]).length,2,'dblclick and the second click open Copy/Reply/Favourite');
 assert.match(app,/\$\('messageZoomBubble'\)\.addEventListener\('dblclick',[^\n]*showMessageZoomActions\(\);\}\);/,'inside the enlarged view, double-click opens the actions');
 assert.match(html,/\.message-zoom-bubble\{[^}]*padding:8px 14px/,'tighter padding');
 assert.doesNotMatch(html+app,/messageActionEnlarge/,'the actions bubble has no Enlarge button');
 assert.match(app,/const buttons=\[\.\.\.\(canRetryMessage\(message\)\?\[messageActionRetry\]:\[\]\),messageActionCopy,messageActionReply,messageActionFavorite,\.\.\.\(messageBlockTarget\(message\)\?\[messageActionBlock\]:\[\]\),\.\.\.\(title\(message\[0\]\)\?\[messageActionOpen\]:\[\]\)\];/);
 const nav=app.slice(app.indexOf('function navigateMessageZoom('),app.indexOf('function closeMessageZoom('));
 assert.match(nav,/readerAdjacentMessage\(data,zoomMessage,direction\)/);
 assert.match(html,/\.message-zoom-bubble p\{[^}]*font-size:clamp\(/);
 const position=load('messageZoomPosition');
 const news='NEWS\n\nROGUE REPEATER UPDATE 🚨 \n\nBreaking news! One of the prime suspects in the case of the Rogue Repeater has been switched';
 const a=[1,20,'A','a',10],b=[1,20,'Reporter',news,11],c=[1,30,'C','c',12],other=[2,21,'X','x',13];
 assert.equal(position([c,other,b,a],b),'2 of 3');
 assert.equal(load('readerAdjacentMessage')([c,other,b,a],b,1),c);assert.equal(position([c,other,b,a],other),'1 of 1');
});
test('enlarged message arrows are a saved option and press-and-hold opens the actions without Enlarge',()=>{
 assert.match(html,/id="zoomArrowsEnabled" type="checkbox" checked/);
 assert.match(app,/zoomArrowsEnabled=localStorage\.getItem\('zoomArrowsEnabled'\)!=='off'/);
 assert.match(html,/\.message-zoom\.no-arrows \.message-zoom-stage>button\{display:none!important\}/);
 assert.match(app,/classList\.toggle\('no-arrows',!zoomArrowsEnabled\)/);
 assert.match(app,/zoomHoldTimer=window\.setTimeout\(\(\)=>\{[^}]*showMessageZoomActions\(\);\},500\)/);
 assert.match(app,/messageZoomBubble'\)\.addEventListener\('contextmenu'/);
 const show=app.slice(app.indexOf('function showMessageActionsBubble('),app.indexOf('messageActionFavorite.onclick='));
 assert.match(show,/inZoom=zoom\.open,host=inZoom\?zoom:messageActionsHome/);
 const reply=app.slice(app.indexOf('messageActionReply.onclick='));
 assert.match(reply,/if\(\$\('messageZoomDialog'\)\.open\)\{zoomMessage=message;openMessageZoomReply\(\);return;\}\n  if\(mode==='chat'\)\{replyInChat\(message\);return;\}\n  openTimelineComposer/,'Reply inside the enlarged view switches it to reply mode');
});
test('the enlarged message has no header, backdrop or hint, and a click off the bubble closes it',()=>{
 const dialog=html.slice(html.indexOf('<dialog id="messageZoomDialog"'),html.indexOf('</dialog>',html.indexOf('<dialog id="messageZoomDialog"')));
 assert.doesNotMatch(dialog,/<header|messageZoomClose|messageZoomChannel|message-zoom-hint/);
 assert.match(html,/\.message-zoom::backdrop\{background:transparent\}/);
 assert.match(html,/#messageZoomDialog\.message-zoom\{background:transparent!important;/,'themes cannot paint a background behind it');
 assert.match(app,/e\.target===\$\('messageZoomDialog'\)\|\|e\.target\.classList\.contains\('message-zoom-stage'\)\)\(zoomReplying\?closeMessageZoomReply\(\):closeMessageZoom\(\)\)/);
 assert.match(app,/\$\('messageZoomDialog'\)\.setAttribute\('aria-label',/);
});
test('reply mode turns the big bubble into a big reply bubble',()=>{
 const form=html.slice(html.indexOf('<form id="messageZoomReply"'),html.indexOf('</form>',html.indexOf('<form id="messageZoomReply"')));
 assert.match(form,/class="message-zoom-bubble message-zoom-reply" hidden/);
 assert.match(form,/id="messageZoomReplyInput"/);assert.doesNotMatch(form,/<blockquote|messageZoomReplyQuote/,'the replied-to message is not quoted');
 assert.doesNotMatch(form,/<button|<small/,'reply mode has no buttons or hint line');assert.match(form,/enterkeyhint="send"/);
 const open=app.slice(app.indexOf('function openMessageZoomReply('),app.indexOf('function closeMessageZoomReply('));
 assert.match(open,/styleAsOutgoingMessage\(message\[0\],form,/,'the reply bubble takes the outgoing colours');
 assert.match(open,/\$\('messageZoomBubble'\)\.hidden=true;form\.hidden=false;\$\('messageZoomDialog'\)\.classList\.add\('replying'\);/);
 assert.match(open,/readerReplyDraft\('','',message\[2\]/,'channel replies start with the @mention');
 assert.match(open,/timelineReplyDrafts\.has\(key\)/,'drafts are shared with the floating reply composer');
 assert.match(html,/\.message-zoom\.replying \.message-zoom-stage>button\{display:none\}/);
 assert.match(app,/dialog\.style\.height=`\$\{viewport\.height\}px`;/,'the view follows the visible viewport above an on-screen keyboard');
 const send=app.slice(app.indexOf('async function sendMessageZoomReply('),app.indexOf("$('messageZoomReply').addEventListener('submit'"));
 assert.match(send,/readerHasReplyText\(original,input\.dataset\.replyPrefix\|\|''\)/,'a bare @mention is not sent');
 assert.match(send,/if\(live\)await sendMessageParts\(destination,text,sendProgress\(destination\),dots\);/,'long replies are split');
 assert.match(send,/closeMessageZoomReply\(\);/,'after sending, the bubble returns to the message');
 assert.match(app,/window\.handleComposerShortcut\(e,'reply',sendMessageZoomReply,/);
 const dismiss=load('dismissMessageZoom',{});assert.ok(dismiss);
 const calls=[],ctx={zoomReplying:true,$:id=>id==='messageActionsBubble'?{hidden:true}:{contains:()=>false},closeMessageActionsBubble:()=>calls.push('actions'),closeMessageZoomReply:()=>calls.push('reply'),closeMessageZoom:()=>calls.push('zoom')};
 const layered=runInNewContext('('+app.match(/function dismissMessageZoom\(\)\{[^]*?\n\}/)[0]+')',ctx);
 layered();ctx.zoomReplying=false;layered();assert.deepEqual(calls,['reply','zoom'],'Escape leaves reply mode before closing');
 assert.match(app,/function navigateMessageZoom\(direction,animate=true\)\{\n  if\(zoomReplying\)return;/);
});
test('the large view can write a new message to a track, with no quoted message',()=>{
 assert.match(html,/<select id="trackClickAction"><option value="select">Selects it \(double click focuses it\)<\/option><option value="compose">Writes a message \(double click for the large bubble\)<\/option><\/select>/);
 const open=app.slice(app.indexOf('function openMessageZoomCompose('),app.indexOf('function openMessageZoomReply('));
 assert.match(open,/input\.value=timelineComposerDrafts\.get\(key\)\|\|'';/,'shares drafts with the floating composer');
 assert.match(app,/if\(restore && composing\)closeMessageZoom\(\);/,'leaving a new message closes the view');
 assert.match(app,/form\.dataset\.compose\?\{drafts:timelineComposerDrafts,key:form\.dataset\.destination\}:\{drafts:timelineReplyDrafts,key:form\.dataset\.replyKey\}/);
});

test('swiping to another message brings it in behind the old one as you drag',()=>{
 assert.match(html,/<article id="messageZoomPeek" class="message-zoom-bubble message-zoom-peek" aria-hidden="true" hidden><strong id="messageZoomPeekMeta"><\/strong><p id="messageZoomPeekBody"><\/p><\/article>/);
 assert.match(html,/\.message-zoom-bubble\.dragging,\.message-zoom-bubble\.settling,\.message-zoom-bubble\.flying\{position:relative;z-index:1\}/,'the old bubble stays on top');
 assert.match(app,/moved:moveMessageZoomPeek,released:releaseMessageZoomPeek,/);
 assert.match(app,/const progress=Math\.min\(1,Math\.abs\(dx\)\/\(zoomPeek\.width\*\.6\)\);/,'it comes in as far as the drag has gone');
 assert.match(app,/styleMessageZoomBubble\(next,peek\);/,'dressed as the bubble will be');
 assert.match(app,/navigateMessageZoom\(direction,!zoomPeek\)/,'no second slide-in once it has come in');
 const code=app.slice(app.indexOf('function messageZoomPeekTransform('),app.indexOf('function hideMessageZoomPeek('));
 const ctx={};runInNewContext(code+';this.messageZoomPeekTransform=messageZoomPeekTransform;',ctx);
 assert.equal(ctx.messageZoomPeekTransform(1,1,400),'translate(180px,-50%) scale(0.88)','the next message waits off to the right');
 assert.equal(ctx.messageZoomPeekTransform(-1,0,400),'translate(0px,-50%) scale(1)','and ends in place');
});
