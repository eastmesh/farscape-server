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
// Browsers leave fullscreen on Escape themselves; Keyboard Lock (where offered) holds Escape for the page so an open
// text box can take it, and an Escape nothing takes still leaves fullscreen, from a text box too.
test('fullscreen holds Escape for the page where Keyboard Lock is offered, and lets it go on leaving',async()=>{
  const code=js.slice(js.indexOf('let fullscreenEscapeLocked=false;'),js.indexOf('function exitFullscreenFromKeyboard('));
  const calls=[];let fullscreen=true;
  const ctx={activeFullscreenElement:()=>fullscreen?{}:null,Promise,globalThis:{navigator:{keyboard:{lock:async keys=>{calls.push(['lock',keys]);},unlock:()=>calls.push(['unlock'])}}}};
  vm.createContext(ctx);vm.runInContext(code.replace('let fullscreenEscapeLocked','var fullscreenEscapeLocked'),ctx);
  ctx.lockFullscreenEscape();await new Promise(r=>setTimeout(r,0));
  assert.equal(JSON.stringify(calls),'[["lock",["Escape"]]]');assert.equal(ctx.fullscreenEscapeLocked,true);
  ctx.unlockFullscreenEscape();assert.equal(calls.length,1,'still fullscreen: kept');
  fullscreen=false;ctx.unlockFullscreenEscape();assert.deepEqual(calls.at(-1),['unlock']);assert.equal(ctx.fullscreenEscapeLocked,false);
  // Browsers without the API (Safari, Firefox) keep their own Escape.
  const bare={activeFullscreenElement:()=>({}),Promise,globalThis:{navigator:{}}};vm.createContext(bare);vm.runInContext(code,bare);
  assert.doesNotThrow(()=>{bare.lockFullscreenEscape();bare.unlockFullscreenEscape();});
});
test('with Escape held, an Escape a text box did not take still leaves fullscreen',()=>{
  const start=js.indexOf("document.addEventListener('keydown',e=>{\n  if($('messageZoomDialog').open) return;"),handler=js.slice(start,js.indexOf('});',start));
  assert.match(handler,/keyboardTargetIsTextEntry\(e\.target\) && fullscreenEscapeLocked && e\.key==='Escape' && !e\.defaultPrevented[^\n]*exitFullscreenFromKeyboard\(\)/);
  assert.match(js,/await request\.call\(document\.documentElement\);\n\s*lockFullscreenEscape\(\);/);
});
