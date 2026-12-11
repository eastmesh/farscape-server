const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');

test('on narrow screens the side panel opens full screen as the Conversations view', () => {
  assert.match(html, /<button[^>]*id="chatPickerOpen"[^>]*type="button"/);
  assert.match(html, /<dialog id="chatPickerDialog" aria-labelledby="chatPickerTitle">/);
  const dialog = html.split('<dialog id="chatPickerDialog"')[1]?.split('</dialog>')[0] || '';
  assert.match(dialog, /id="chatPickerClose"/);
  assert.doesNotMatch(dialog, /id="(?:search|conversations)"/, 'the old list is gone: the panel brings its own search and filter');
  assert.match(html, /#chatPickerDialog\{position:fixed;top:0;right:0;bottom:0;left:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;/);
  const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
  assert.match(source, /\$\('chatPickerOpen'\)\.onclick = openChatPicker;/);
  assert.match(source, /sub,onclick:\(\)=>\{openConversation\(entry\.id\);closeChatPicker\(\);\},onhold:/, 'choosing a chat returns to it');
});

test('the panel moves between the side of Chat and the Conversations view as the window changes', () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
  const code = source.slice(source.indexOf('function placeChatSidebar(){'), source.indexOf('function openChatPicker(){'));
  const conversation = {id: 'conversation'};
  const chat = {id: 'chat', insertBefore(node) { node.parentElement = this; }, querySelector: () => conversation};
  const dialog = {id: 'dialog', open: false, append(node) { node.parentElement = this; }, close() { this.open = false; }};
  const side = {parentElement: chat};
  const query = {matches: false};
  const ctx = {$: id => ({chatSidebar: side, chatPickerDialog: dialog, chat})[id], chatSidePanelQuery: query};
  vm.createContext(ctx); vm.runInContext(code, ctx);
  ctx.placeChatSidebar(); assert.equal(side.parentElement, dialog);
  dialog.open = true; query.matches = true;
  ctx.placeChatSidebar(); assert.equal(side.parentElement, chat); assert.equal(dialog.open, false, 'growing the window closes the full-screen view');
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
  const nodes={timelineChatTarget:node('select'),timelineChatDialog:{open:true}};
  nodes.timelineChatTarget.value='1';
  const context={document:{activeElement:null},$:id=>nodes[id],element:node,channels:['#public','#ops'],contacts:new Map(),activeChannel:0,newestTime:()=>NaN,chatUnreadCount:()=>0,chatIsMuted:()=>false,trackGroups:[],trackGroupOf:()=>null,trackKey:(k,i)=>`${k}:${i}`};
  vm.createContext(context);vm.runInContext(sidebar,context);context.sidebar();
  assert.equal(nodes.timelineChatTarget.value,'1');
});

test('the button that opens the full-screen list of chats on phones says Chats', () => {
  assert.match(html, /aria-controls="chatPickerDialog">Chats<\/button>/);
  assert.match(html, /<h1 id="chatPickerTitle">Chats<\/h1>/);
});
