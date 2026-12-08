const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');

test('chat destinations are in an accessible modal rather than a sidebar', () => {
  assert.match(html, /<button[^>]*id="chatPickerOpen"[^>]*type="button"/);
  assert.match(html, /<dialog id="chatPickerDialog" aria-labelledby="chatPickerTitle">/);
  const dialog = html.split('<dialog id="chatPickerDialog"')[1]?.split('</dialog>')[0] || '';
  for (const id of ['search', 'conversations', 'chatPickerClose']) assert.match(dialog, new RegExp(`id="${id}"`));
  assert.doesNotMatch(html, /<aside aria-label="Conversations">/);
});

test('polling preserves keyboard focus on the same conversation result', () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
  const sidebar = source.slice(source.indexOf('function destinationEntries()'), source.indexOf('function dmDelivery('));
  const document = {activeElement:null};
  function node(tag,text='') { return {tag,textContent:text,dataset:{},children:[], value:'', setAttribute(){}, append(child){this.children.push(child);this.firstElementChild=this.children[0]}, replaceChildren(...children){if(this.children.includes(document.activeElement)) document.activeElement=null;this.children=children;this.firstElementChild=children[0]}, focus(){document.activeElement=this}}; }
  const nodes={search:node('input'),conversations:node('div'),newChatTarget:node('select'),timelineChatTarget:node('select'),chatPickerDialog:{open:true,close(){this.open=false}}};
  const context={document,$:id=>nodes[id],element:node,channels:['#public','#ops'],contacts:new Map(),activeChannel:0,newestTime:()=>NaN,chatUnreadCount:()=>0,openConversation(){}};
  vm.createContext(context); vm.runInContext(sidebar,context);
  context.sidebar(); const focused=nodes.conversations.children.find(x=>x.dataset.destination==='1'); focused.focus();
  context.sidebar();
  assert.equal(document.activeElement?.dataset.destination,'1');
  assert.equal(document.activeElement?.dataset.kind,'channel');
});

test('chat picker has no redundant destination selector or stale handlers', () => {
  const dialog = html.split('<dialog id="chatPickerDialog"')[1].split('</dialog>')[0];
  assert.doesNotMatch(dialog, /id="(?:newChatTarget|newChat)"/);
  const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
  assert.doesNotMatch(source, /\$\('(?:newChatTarget|newChat)'\)/);
});

test('refresh keeps a pending timeline destination until submit', () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
  const sidebar = source.slice(source.indexOf('function destinationEntries()'), source.indexOf('function dmDelivery('));
  function node(tag,text='') { return {tag,textContent:text,dataset:{},children:[],value:'',setAttribute(){},append(child){this.children.push(child)},replaceChildren(...children){this.children=children;this.firstElementChild=children[0]}}; }
  const nodes={search:node('input'),conversations:node('div'),timelineChatTarget:node('select'),timelineChatDialog:{open:true}};
  nodes.timelineChatTarget.value='1';
  const context={document:{activeElement:null},$:id=>nodes[id],element:node,channels:['#public','#ops'],contacts:new Map(),activeChannel:0,newestTime:()=>NaN,chatUnreadCount:()=>0};
  vm.createContext(context);vm.runInContext(sidebar,context);context.sidebar();
  assert.equal(nodes.timelineChatTarget.value,'1');
});
