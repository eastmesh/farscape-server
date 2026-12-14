// Chat: a sender's name carries their DM track's emoji, and holding a chat in the list offers to delete or remove it.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const slice=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to));

test('a sender name takes the emoji of the companion with that name, and a DM its own',()=>{
 const contacts=new Map([[5,{kind:'dm',name:'Ann'}],[6,{kind:'room',name:'Base'}],[7,{kind:'dm',name:'Bob'}]]);
 const emojis={5:'🚲',6:'🏠'};
 const ctx={contacts,isOutgoingMessage:m=>m[7]===true,trackChosenEmoji:(kind,id)=>emojis[id]||''};vm.createContext(ctx);
 vm.runInContext(slice('function senderTrackEmoji(','// The emoji chosen for a track with its palette button'),ctx);
 const byName=ctx.companionIdsByName();
 assert.equal(ctx.senderTrackEmoji('channel',[0,0,' ann ','hi'],byName),'🚲','matched by name, ignoring case and spaces');
 assert.equal(ctx.senderTrackEmoji('channel',[0,0,'Base','hi'],byName),'','rooms are not senders');
 assert.equal(ctx.senderTrackEmoji('channel',[0,0,'Bob','hi'],byName),'','no emoji chosen');
 assert.equal(ctx.senderTrackEmoji('dm',[5,0,'','hi'],byName),'🚲','a DM uses its own track');
 assert.equal(ctx.senderTrackEmoji('channel',[0,0,'Ann','hi',0,null,null,true],byName),'','not on your own messages');
});

test('holding a chat row opens its menu once, and the click that ends the hold is ignored',()=>{
 const listeners={},timers=[];
 const row={addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn)};
 const fire=(type,e={})=>{for(const fn of listeners[type]||[])fn({preventDefault(){},button:0,pointerType:'touch',clientX:0,clientY:0,...e});};
 const ctx={setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:id=>{timers[id-1]=null;},Math};vm.createContext(ctx);
 vm.runInContext(slice('function holdSideRow(','function rememberSideCollapsed('),ctx);
 let clicks=0,holds=0;ctx.holdSideRow(row,()=>clicks++,()=>holds++);
 fire('pointerdown');timers.at(-1)();fire('contextmenu');row.onclick({});
 assert.deepEqual([holds,clicks],[1,0],'a touch hold, with the contextmenu the browser adds, opens the menu once');
 fire('pointerdown');fire('pointerup');assert.equal(timers.at(-1),null,'lifting early cancels the hold');row.onclick({});
 assert.deepEqual([holds,clicks],[1,1],'a tap opens the chat');
 fire('pointerdown');fire('pointermove',{clientX:20});assert.equal(timers.at(-1),null,'scrolling the list cancels it');
 fire('pointerdown',{button:2,pointerType:'mouse'});fire('contextmenu');assert.equal(holds,2,'a right-click opens it');
 assert.match(html,/<dialog id="chatRowMenu"[^]*?id="chatRowMenuHistory"[^]*?id="chatRowMenuRemove"[^]*?id="chatRowMenuCancel"/);
 assert.match(app,/\$\('chatRowMenuHistory'\)\.onclick=\(\)=>runChatRowMenu\(deleteConversationHistory\);/);
 assert.match(app,/\$\('chatRowMenuRemove'\)\.onclick=\(\)=>runChatRowMenu\(target=>removeConversation\(target\)\);/);
});

test('a group hidden on the timeline is left out of Chat’s groups, and W and Q hide the toolbar and header',()=>{
 const groups=app.slice(app.indexOf("} else if(id==='groups'){"),app.indexOf("} else if(id==='channels'){"));
 assert.match(groups,/if\(!showAllOverride && trackGroupHidden\(members\.map\(item=>\(\{kind:kindOf\(item\.entry\),id:item\.entry\.id\}\)\)\)\)continue;/);
 assert.match(groups,/trackGroups\.length\?'Every group is hidden on the timeline\.'/);
 const shortcuts=require('./button-shortcuts.js');
 assert.equal(shortcuts.defaults['id:collapseToolbar'],'W');assert.equal(shortcuts.defaults['id:collapseHeader'],'Q');
 assert.equal(new Set(Object.entries(shortcuts.defaults).filter(([k,v])=>v && !/^(reader|compose|reply|global|track|height|chat):/.test(k)).map(([,v])=>v)).size,
  Object.entries(shortcuts.defaults).filter(([k,v])=>v && !/^(reader|compose|reply|global|track|height|chat):/.test(k)).length,'no two timeline shortcuts share a key');
 assert.match(app,/if\(mode==='chat' && window\.handleChatShortcut && window\.handleChatShortcut\(e\)\) return;/);
});

test('chat messages answer the timeline gestures: hold enlarges, a double tap opens the actions; Reply fills the message box',()=>{
 const listeners={},timers=[],done=[];let now=0;
 const log={addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),querySelectorAll:()=>[]};
 const article={message:[0,1,'Ann','hi'],closest:sel=>sel==='article'?article:null};
 const target={closest:sel=>sel==='article'?article:null};
 const fire=(type,e={})=>{for(const fn of listeners[type]||[])fn({target,button:0,pointerType:'touch',clientX:0,clientY:0,preventDefault(){},...e});};
 const drafts=['hello'],focused=[],zoom={open:false};
 const ctx={$:id=>id==='messages'?log:id==='messageZoomDialog'?zoom:{disabled:false,focus(){focused.push(id)},setSelectionRange(){}},
  setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:id=>{timers[id-1]=null;},Math,chatShowComposer:true,window:{},performance:{now:()=>now},
  showMessageActionsBubble:(m,anchor)=>done.push(['actions',m[2],anchor===article]),openMessageZoom:m=>done.push(['enlarge',m[2]]),zoomOpenedByPress:false,messageGestures:'standard',
  stableMessageKey:()=>'k',drafts,activeChannel:0,openConversation(){},syncComposer(){},trackKind:()=>'channel',isOutgoingMessage:()=>false};
 vm.createContext(ctx);
 vm.runInContext(slice('function readerReplyDraft(','function rulerTickStep('),ctx);
 vm.runInContext(slice('function chatMessageArticle(','// Pressing and holding a timeline message'),ctx);
 fire('pointerdown');fire('pointerup');fire('click');assert.equal(timers.at(-1),null);assert.deepEqual(done,[],'one tap does nothing');
 now+=200;fire('pointerdown');fire('pointerup');fire('click');assert.deepEqual(done,[['actions','Ann',true]],'a double tap opens the actions');
 now+=1000;fire('pointerdown');fire('pointermove',{clientY:20});assert.equal(timers.at(-1),null,'scrolling cancels the hold');
 fire('pointerdown');timers.at(-1)();fire('pointerup');fire('click');
 assert.deepEqual(done.slice(1),[['enlarge','Ann']],'a hold enlarges it, and the click that ends the hold is ignored');assert.equal(ctx.zoomOpenedByPress,true);
 now+=1000;fire('click');now+=500;fire('click');assert.equal(done.length,2,'taps far apart are not a double tap');
 vm.runInContext("messageGestures='swap'",ctx);now+=1000;fire('pointerdown');timers.at(-1)();fire('pointerup');fire('click');assert.deepEqual(done.at(-1),['actions','Ann',true],'swapped, a hold opens the actions');
 now+=1000;fire('pointerdown');fire('click');now+=100;fire('pointerdown');fire('click');assert.deepEqual(done.at(-1),['enlarge','Ann'],'and a double tap enlarges');
 const before=done.length;let stopped=0;
 fire('pointerdown');fire('contextmenu',{preventDefault(){stopped++}});assert.equal(stopped,1,'a touch hold stops the browser menu');
 timers.at(-1)();assert.equal(done.length,before+1,'and still ends as a hold');fire('pointerup');fire('click');
 fire('pointerdown',{pointerType:'mouse',button:2});fire('contextmenu',{preventDefault(){stopped++}});assert.equal(stopped,1,'a mouse right-click keeps the browser menu');
 assert.equal(done.length,before+1,'and opens nothing');
 fire('selectstart',{preventDefault(){stopped++}});assert.equal(stopped,1,'mouse can select text');
 fire('pointerdown',{pointerType:'touch'});fire('selectstart',{target:{nodeType:1,closest:sel=>sel==='article'?article:null},preventDefault(){stopped++}});assert.equal(stopped,2,'a touch hold does not');
 fire('pointerup');
 ctx.replyInChat([0,1,'Ann','hi']);assert.equal(drafts[0],'@[Ann] hello','the mention goes before what was typed');assert.deepEqual(focused,['draft']);
 assert.match(app,/if\(mode==='chat'\)\{replyInChat\(message\);return;\}/);
 const zoomed=[];ctx.chatShowComposer=false;ctx.openMessageZoom=m=>zoomed.push(['zoom',m[2]]);ctx.openMessageZoomReply=()=>zoomed.push(['reply',ctx.zoomMessage[2]]);
 ctx.replyInChat([0,2,'Bob','yo']);assert.deepEqual(zoomed,[['zoom','Bob'],['reply','Bob']],'without the message box, Reply uses the large reply bubble');
 assert.match(html,/id="chatShowComposer" type="checkbox" checked> Show the message box in Chat/);
 assert.match(html,/#chatComposer\[hidden\]\{display:none!important\}/);
});

test('Chat centres its messages by default, as a saved option that turns off',()=>{
 assert.match(html,/<input id="chatCentredBubbles" type="checkbox" checked> Centre messages in the chat column<\/label>/);
 assert.match(html,/html\[data-chat-centred-bubbles="on"\] #messages article\{margin-left:auto;margin-right:auto\}/);
 assert.match(app,/chatCentredBubbles=localStorage\.getItem\('chatCentredBubbles'\)!=='off';/,'on unless turned off');
 assert.match(app,/\['chatCentredBubbles','chatCentredBubbles'\]/,'the checkbox saves it');
 assert.match(app,/'chatSideGlow','chatCentredBubbles',/,'profiles carry it');
});

test('the actions bubble shows the message in the other view: Chat from the timeline, the timeline from Chat',()=>{
 assert.match(html,/id="messageActionOpen" type="button" aria-label="Show in Chat" title="Show in Chat"/);
 const show=slice('function showMessageActionsBubble(','messageActionRetry.onclick=');
 assert.match(show,/messageActionFavorite,\.\.\.\(messageBlockTarget\(message\)\?\[messageActionBlock\]:\[\]\),\.\.\.\(title\(message\[0\]\)\?\[messageActionOpen\]:\[\]\)\]/,'only for a chat the radio has');
 assert.match(show,/const openLabel=mode==='chat'\?'Show on the timeline':'Show in Chat'/);
 const calls=[],message=[4,100,'Ann','hi'];
 const ctx={calls,message,actionBubbleMessage:message,mode:'timeline',live:false,playbackRunning:false,playbackQueue:[1],playbackIndex:3,
  closeMessageActionsBubble(){calls.push('close')},view(m){calls.push(`view:${m}`);ctx.mode=m},chatMessageArticle:()=>null,
  showConversationTrack(id){calls.push(`track:${id}`)},moveCueToMessage(m){calls.push(m===message?'cue':'?')},
  inspect(g,m){calls.push(g[0]===message&&m===message?'inspect':'?')},syncPlaybackControls(){},pausePlayback(){calls.push('pause')},
  messageActionOpen:{},$:()=>({}),window:{repeaterAdmin:{close(){calls.push('close-repeater')}}}};
 vm.createContext(ctx);vm.runInContext(slice('messageActionOpen.onclick=','messageActionRetry.onclick='),ctx);ctx.revealSelectedClip=()=>calls.push('reveal');
 ctx.messageActionOpen.onclick();
 assert.deepEqual(calls,['close','close-repeater','view:chat'],'a repeater admin panel gives way to the chat');assert.equal(ctx.activeChannel,4);
 calls.length=0;ctx.actionBubbleMessage=message;ctx.messageActionOpen.onclick();
 assert.deepEqual(calls,['close','view:timeline','track:4','cue','inspect','reveal']);
 assert.equal(ctx.playbackIndex,-1);
});

test('the go-to-newest button shows once scrolled up, counts unread messages below and scrolls to the bottom',()=>{
 assert.match(html,/<div class="chatlog" id="messages" aria-label="Messages"><\/div><div class="chat-jump-slot"><button id="chatJumpBottom" type="button"[^>]* hidden>/);
 const el=()=>({hidden:true,textContent:'',title:'',attrs:{},setAttribute(k,v){this.attrs[k]=v}});
 const log={clientHeight:400,scrollHeight:2000,scrollTop:1600},button=el(),badge=el(),saved=[];
 const ids={messages:log,chatJumpBottom:button,chatJumpUnread:badge};
 const msgs=[[1,1,'A','a'],[1,2,'B','b'],[1,3,'You','c',0,null,null,true],[1,4,'C','d']];
 const ctx={$:id=>ids[id],mode:'chat',chatShown:1,trackMessages:()=>msgs,chatRecord:()=>({read:'k1'}),stableMessageKey:m=>`k${m[1]}`,
  isOutgoingMessage:m=>m[7]===true,firstUnreadIndex:(ms,read,key)=>ms.findIndex(m=>key(m)===read)+1,
  unreadFrom:(ms,i,out)=>ms.slice(i).filter(m=>!out(m)).length,saveChatScroll:id=>saved.push(id),markVisibleChatRead(){},addEventListener(){}};
 vm.createContext(ctx);vm.runInContext(slice('function syncChatJumpBottom(','document.addEventListener(\'visibilitychange\''),ctx);
 ctx.syncChatJumpBottom();assert.equal(button.hidden,true,'hidden at the bottom');
 log.scrollTop=100;ctx.syncChatJumpBottom();
 assert.equal(button.hidden,false);assert.equal(badge.hidden,false);assert.equal(badge.textContent,'2','your own messages are not counted');
 assert.equal(button.attrs['aria-label'],'Go to the newest message (2 unread)');
 ids.chatJumpBottom.onclick();assert.equal(log.scrollTop,2000);assert.deepEqual(saved,[1]);assert.equal(button.hidden,true);
 ctx.mode='timeline';log.scrollTop=0;ctx.syncChatJumpBottom();assert.equal(button.hidden,true,'not outside Chat');
});

test('the timeline opens on the last 30 minutes, and following a quiet track no longer goes back to its last message',()=>{
 assert.match(app,/const OPENING_TIME_SPAN=1800;/);assert.match(app,/span = OPENING_TIME_SPAN,/);
 assert.match(app,/if \(!live\) \{ live=true; latest=Math\.floor\(Date\.now\(\)\/1000\); start=latest-span;/);
 const ctx={span:1800,live:true,Date:{now:()=>1e6*1000},newest:-Infinity,newestTime(){return ctx.newest;}};vm.createContext(ctx);
 vm.runInContext(slice('function followStart(','function newestTime('),ctx);
 ctx.newest=1e6-3*86400;assert.equal(ctx.followStart(0),1e6-1800,'a message days old: the last half hour');
 ctx.newest=1e6-60;assert.equal(ctx.followStart(0),1e6-60-1800*.82,'one just arrived: it sits where following puts it');
 ctx.newest=-Infinity;assert.equal(ctx.followStart(0),1e6-1800,'no messages');
 ctx.live=false;ctx.newest=500;assert.equal(ctx.followStart(0),500-1800*.82,'the demo has no clock: its newest message');
 ctx.newest=-Infinity;assert.equal(ctx.followStart(0),null);
});
