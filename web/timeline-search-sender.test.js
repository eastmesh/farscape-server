import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
test('header search was removed while the chat conversation search remains',()=>{
 assert.doesNotMatch(app,/\$\('trackSearch'\)/);
 assert.doesNotMatch(html,/id="trackSearch"/);
 assert.match(html,/id="chatSidebarSearch" type="search" aria-label="Search chats and devices"/);
});
test('message sender is rendered as a separately shaded element',()=>{
 assert.match(app,/function renderTimelineClipContent\(/);
 assert.match(app,/clip-sender/);
 assert.match(html,/\.clip-sender\s*\{/);
 assert.doesNotMatch(app,/clip\.textContent=timelineMessageText\(message\)/);
});
test('a message without an author name shows no empty sender chip',()=>{
 const code=app.slice(app.indexOf('function dmDelivery('),app.indexOf('function parseMeshcoreInvite('));
 const made=[];const element=(tag,text,cls)=>{const e={tag,text,cls,parts:[],prepend(n){this.parts.unshift(n)},get body(){return this.parts.map(p=>p.text).join('')}};made.push(e);return e;};
 const renderInviteText=(target,text,inert)=>{assert.equal(inert,true,'links in a bubble are inert spans');target.parts=[{text}];};
 const ctx={element,renderInviteText,isFavoriteMessage:()=>false,favoriteEmoji:'*',document:{createTextNode:t=>({text:t})}};vm.createContext(ctx);vm.runInContext(code,ctx);
 let children;const clip={replaceChildren:(...c)=>children=c,removeAttribute(){},setAttribute(){},dataset:{}};
 ctx.renderTimelineClipContent(clip,[2,0,'','Copy that',0,'Received',7,false]);
 assert.equal(children.some(c=>c.cls==='clip-sender'),false);assert.equal(children.at(-1).body,'Copy that');
 ctx.renderTimelineClipContent(clip,[0,0,'Gary','Morning',0,'Received',7,false]);
 assert.equal(children.find(c=>c.cls==='clip-sender').text,'Gary');assert.equal(children.at(-1).body,' · Morning');
});
