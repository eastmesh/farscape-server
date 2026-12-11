// Web links in messages open in a new tab; MeshCore business cards are recognised as contact invitations.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
function harness(){
 const nodes={};for(const id of ['inviteDialog','inviteName','inviteType','inviteOpen','inviteCancel','inviteAdd','timelineNewChat','addContactKey','addContactSubmit'])nodes[id]={textContent:'',showModal(){this.open=true},close(){this.open=false},focus(){},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},addEventListener(){}};
 const document={createTextNode:text=>({textContent:text}),createElement:tag=>({tag,addEventListener(type,fn){(this.listeners??={})[type]=fn},append(){}})};
 const ctx={document,URL,URLSearchParams,TextEncoder,TextDecoder,$:id=>nodes[id],utf8Length:t=>new TextEncoder().encode(String(t)).length};vm.createContext(ctx);
 vm.runInContext(source.slice(source.indexOf('function parseContactCard('),source.indexOf('// END MESHCORE INVITES')),ctx);
 return {ctx,nodes};
}
const render2=(ctx,text)=>{const t={children:[],replaceChildren(...x){this.children=x},append(...x){this.children.push(...x)}};ctx.renderInviteText(t,text,true);return t.children;};
const render=(ctx,text)=>{const t={children:[],replaceChildren(...x){this.children=x},append(...x){this.children.push(...x)}};ctx.renderInviteText(t,text);return t.children;};
// The same card the Rust tests read: a flood advert from key ab…ab with a location and a name.
function card(name,flagsType=1){
 const b=[(4<<2)|1,0,...Array(32).fill(0xab),0,0xf1,0x53,0x65,...Array(64).fill(7),0x80|0x10|flagsType,0x60,0xd3,0x11,0x03,0xc0,0x29,0xfe,0xff,...new TextEncoder().encode(name)];
 return 'meshcore://'+b.map(x=>x.toString(16).padStart(2,'0')).join('');
}
test('web links become links that open in a new tab, without trailing punctuation',()=>{
 const {ctx}=harness();
 for(const [text,link,after] of [['see https://example.com/a?b=1.','https://example.com/a?b=1','.'],['(http://example.com/x_(y))','http://example.com/x_(y)',')'],['"https://example.org/"','https://example.org/','"']]){
  const parts=render(ctx,text),i=parts.findIndex(p=>p.tag==='a');
  assert.ok(i>=0,text);assert.equal(parts[i].textContent,link);assert.equal(parts[i].target,'_blank');assert.equal(parts[i].rel,'noopener noreferrer');
  assert.equal(parts[i].href,new URL(link).href);assert.equal(parts[i+1].textContent,after,text);
  for(const type of ['pointerdown','dblclick','click'])assert.ok(parts[i].listeners[type],`${type} stays on the link`);
 }
 for(const text of ['javascript:alert(1)','ftp://example.com','nohttps://example.com','https://'])assert.ok(!render(ctx,text).some(p=>p.tag==='a'),text);
});
test('a business card is read for its key, name and type, and offered as a contact invitation',()=>{
 const {ctx,nodes}=harness();
 assert.deepEqual({...ctx.parseContactCard(card('Ann 🚲'))},{key:'ab'.repeat(32),name:'Ann 🚲',typeCode:1});
 assert.equal(ctx.parseContactCard(card('Ann').replace('meshcore://11','meshcore://09')),null,'not an advert');
 assert.equal(ctx.parseContactCard(card('Ann').slice(0,120)),null,'cut short');
 assert.equal(ctx.parseContactCard('meshcore://abc'),null);
 const input=ctx.parseContactKeyInput(card('Base','\x03'.charCodeAt(0)));
 assert.deepEqual({...input},{link:true,card:card('Base',3),key:'ab'.repeat(32),name:'Base',type:'room'});
 assert.equal(ctx.parseContactKeyInput(card('Rpt',2)).type,'repeater');
 const parts=render(ctx,'my card: '+card('Ann')),button=parts.find(p=>p.tag==='button');
 assert.ok(button);button.listeners.click();
 assert.equal(nodes.inviteDialog.open,true);assert.equal(nodes.inviteAdd.hidden,false,'contacts can be added here');assert.equal(nodes.inviteName.textContent,'Ann');
 const channel=render(ctx,'meshcore://channel/add?name=Ops&secret='+'a'.repeat(32)).find(p=>p.tag==='button');
 channel.listeners.click();assert.equal(nodes.inviteAdd.hidden,true,'channels are only handed to the app');
});
test('#channel names become links that open the chat, or Settings with the name ready to add',()=>{
 const {ctx,nodes}=harness();
 const calls=[];nodes.messageZoomDialog={open:false};nodes.radioButton={onclick(){calls.push('settings')}};
 Object.assign(ctx,{channels:['Public','#EastMesh'],mode:'chat',settingsSignature:'x',openConversation:id=>calls.push(['chat',id]),showConversationTrack:id=>calls.push(['track',id]),selectSettingsPage:page=>calls.push(page),closeMessageZoom(){}});
 const parts=render(ctx,'join #eastmesh, or (#new-one).'),links=parts.filter(p=>p.tag==='button');
 assert.deepEqual(links.map(b=>b.textContent),['#eastmesh','#new-one'],'trailing punctuation stays outside');
 assert.equal(parts[parts.indexOf(links[0])+1].textContent,', or (');
 for(const type of ['pointerdown','dblclick','click'])assert.ok(links[0].listeners[type]);
 links[0].listeners.click();assert.deepEqual(calls,[['chat',1]],'a channel already on the radio opens its chat');
 vm.runInContext("mode='timeline'",ctx);calls.length=0;links[0].listeners.click();assert.deepEqual(calls,[['track',1]]);
 calls.length=0;links[1].listeners.click();
 assert.deepEqual(calls,['settings','advanced']);assert.equal(vm.runInContext('pendingChannelLink',ctx),'#new-one');
 for(const text of ['issue #1','a#b','https://example.com/#top','#'+'x'.repeat(31)])assert.ok(!render(ctx,text).some(p=>p.tag==='button'),text);
});
test('inside a timeline bubble, links are spans that carry their action for the bubble to follow',()=>{
 const {ctx,nodes}=harness();const opened=[];ctx.window={open:(...a)=>opened.push(a)};
 const parts=render2(ctx,'go https://example.com/x and '+card('Ann'));
 const [web,invite]=parts.filter(p=>p.className?.includes('clip-link'));
 assert.equal(web.tag,'span');assert.equal(web.className,'message-link clip-link');assert.equal(web.href,undefined);assert.equal(web.listeners,undefined,'the bubble handles taps');
 web.linkAction();assert.deepEqual(opened,[['https://example.com/x','_blank','noopener,noreferrer']]);
 assert.equal(invite.tag,'span');invite.linkAction();assert.equal(nodes.inviteDialog.open,true);
});
test('hovering a message in a group bar shows only the message tooltip',()=>{
 const app=source,tip={hidden:true,style:{},offsetWidth:100,offsetHeight:30,parentNode:null,classList:new Set()};tip.classList.remove=tip.classList.delete;
 const clip={closest:sel=>sel==='.clip'?clip:sel==='[title]'?bar:null};
 const bar={attrs:{title:'Team: #a, #b'},isConnected:true,hasAttribute(n){return n in this.attrs},getAttribute(n){return this.attrs[n]??null},setAttribute(n,v){this.attrs[n]=v},removeAttribute(n){delete this.attrs[n]},
  closest(sel){return sel==='.clip'?null:sel==='[title]'&&this.hasAttribute('title')?this:null},contains:n=>n===bar||n===clip,getBoundingClientRect:()=>({left:0,top:0,width:10,bottom:10})};
 const handlers={},timers=[];
 const ctx={tooltipsEnabled:true,tooltipFade:true,TOOLTIP_MOVE_SLOP:4,$:()=>tip,window:{innerWidth:800,innerHeight:600},document:{body:{appendChild(){}},addEventListener(t,f){(handlers[t]??=[]).push(f)}},Math,
  setTimeout:f=>{timers.push(f);return timers.length},clearTimeout(){},MutationObserver:class{observe(){}disconnect(){}}};
 vm.createContext(ctx);
 vm.runInContext(app.slice(app.indexOf('// Over a message the message'),app.indexOf('\n',app.indexOf("for(const type of ['pointerdown','wheel','keydown','scroll'])"))),ctx);
 handlers.pointerover[0]({pointerType:'mouse',target:clip,clientX:5,clientY:5});
 assert.equal(bar.hasAttribute('title'),false,'the browser’s own tooltip for the bar is held back');
 assert.equal(timers.length,0,'and the bar’s page tooltip is not scheduled');
 handlers.pointermove[0]({pointerType:'mouse',target:clip,clientX:40,clientY:5});
 assert.equal(timers.length,0);assert.equal(tip.hidden,true);
 handlers.pointermove[0]({pointerType:'mouse',target:bar,clientX:80,clientY:5});
 assert.equal(timers.length,1,'off the message, the bar’s tooltip comes back');
});
test('a <public key:type:name> share code in a message opens the contact invitation',()=>{
 const {ctx,nodes}=harness(),k='cbba1f78b16ebd33f85796aaadc533e7519582df7c77bdbc178a0ae5d323d4e1',code=`<${k}:2:3156_RPTR_NRW>`;
 const parts=render(ctx,`add this one ${code} thanks`),button=parts.find(p=>p.tag==='button');
 assert.ok(button);assert.equal(button.textContent,code,'shown as written');
 button.listeners.click();
 assert.equal(nodes.inviteDialog.open,true);assert.equal(nodes.inviteName.textContent,'3156_RPTR_NRW');assert.equal(nodes.inviteType.textContent,'Repeater');
 assert.equal(nodes.inviteAdd.hidden,false);
 const inert=render2(ctx,code).find(p=>p.tag==='span');assert.ok(inert?.linkAction,'timeline bubbles get a link too');
 assert.ok(!render(ctx,`<${k}:9:Nope>`).some(p=>p.tag==='button'),'an unknown type stays text');
});
