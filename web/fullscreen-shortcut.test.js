const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const shortcuts=require('./button-shortcuts.js');
test('E is the default fullscreen shortcut and does not clash with another timeline default',()=>{
  assert.equal(shortcuts.defaults['id:fullscreenToggle'],'E');
  assert.equal(shortcuts.validateShortcut({},'id:fullscreenToggle','E'),'');
});
function exitFrom({focus=null,fullscreen=false,dialog=false,bubble=false,compose=false}={}){
  const code=js.slice(js.indexOf('function exitFullscreenFromKeyboard('),js.indexOf('document.addEventListener(\'fullscreenchange\''));let clicked=0;
  const ctx={focusModeRestore:focus,activeFullscreenElement:()=>fullscreen?{}:null,document:{querySelector:()=>dialog?{}:null},
    $:id=>({messageActionsBubble:{hidden:!bubble},timelineComposeBubble:{hidden:!compose}})[id],fullscreenButton:{click(){clicked++}}};
  vm.createContext(ctx);vm.runInContext(code,ctx);return {result:ctx.exitFullscreenFromKeyboard(),clicked};
}
test('Escape leaves fullscreen or focus mode only when nothing else owns Escape',()=>{
  assert.deepEqual(exitFrom({fullscreen:true}),{result:true,clicked:1});
  assert.deepEqual(exitFrom({focus:{header:false,toolbar:false}}),{result:true,clicked:1});
  assert.deepEqual(exitFrom(),{result:false,clicked:0},'nothing to leave');
  for(const owner of ['dialog','bubble','compose']) assert.deepEqual(exitFrom({fullscreen:true,[owner]:true}),{result:false,clicked:0},owner);
});
test('Escape is tried after timeline shortcuts and never from a text box',()=>{
  const start=js.indexOf("if(e.repeat || keyboardTargetIsTextEntry(e.target)) return;"),handler=js.slice(start,js.indexOf('});',start));
  assert.ok(start>0);
  assert.ok(handler.indexOf('handleTimelineShortcut(e)')<handler.indexOf('exitFullscreenFromKeyboard()'));
  assert.match(html,/Press Escape to leave it\./);
});
test('the fullscreen key works in Chat too, as the header key does',()=>{
  const source=fs.readFileSync(__dirname+'/button-shortcuts.js','utf8');
  const handler=source.slice(source.indexOf('window.handleChatShortcut='),source.indexOf('window.handleReaderShortcut='));
  assert.match(handler,/\['id:collapseHeader','id:fullscreenToggle'\]/);
});
