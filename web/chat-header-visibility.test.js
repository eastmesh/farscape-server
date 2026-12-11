const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');

test('chat and timeline each keep whether the header is collapsed',()=>{
  const classes=new Set(['header-collapsed']);
  const classList={contains:k=>classes.has(k),toggle(k,force){const on=force===undefined?!classes.has(k):force;on?classes.add(k):classes.delete(k);return on}};
  const elements={};
  function $(id){return elements[id]||(elements[id]={hidden:false,open:false,parentElement:null,setAttribute(){},before(){},prepend(){},append(){},click(){this.onclick()}})}
  const context={$,localStorage:{setItem(){}},document:{body:{classList}},mode:'timeline',focusModeRestore:null,toggleFocusMode(){},showBottomComposer:true,closeMessageZoom(){},moveComposerTo(){},chat(){},syncChatComposerLift(){},syncComposer(){},timeline(){},syncCollapseControlPlacement(){},fitDraft(){},syncChatComposerShown(){}};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('// Chat and Timeline each keep whether their header is collapsed.'),source.indexOf("$('collapseToolbar').onclick=")),context);
  context.view('chat');
  assert.equal(classes.has('header-collapsed'),false,'chat header must be visible');
  $('collapseHeader').click();
  assert.equal(classes.has('header-collapsed'),true,'chat can hide the header');
  context.view('timeline');
  assert.equal(classes.has('header-collapsed'),true,'timeline collapse preference restored');
  $('collapseHeader').click();
  assert.equal(classes.has('header-collapsed'),false);
  context.view('chat');
  assert.equal(classes.has('header-collapsed'),true,'chat keeps its own choice');
  context.view('timeline');
  assert.equal(classes.has('header-collapsed'),false,'and the timeline its own');
});

test('focus mode survives chat and exits to the original timeline chrome',()=>{
  for(const initial of [[],['header-collapsed'],['toolbar-collapsed'],['header-collapsed','toolbar-collapsed']]) {
    const classes=new Set(initial);
    const classList={contains:k=>classes.has(k),toggle(k,force){const on=force===undefined?!classes.has(k):force;on?classes.add(k):classes.delete(k);return on}};
    const elements={};
    function $(id){return elements[id]||(elements[id]={hidden:false,open:false,textContent:'focus',setAttribute(k,v){this[k]=v},before(){},prepend(){},append(){},click(){return this.onclick()}})}
    const context={$,document:{body:{classList},documentElement:{},addEventListener(){}},mode:'timeline',showBottomComposer:true,closeMessageZoom(){},moveComposerTo(){},chat(){},syncChatComposerLift(){},syncComposer(){},timeline(){},syncCollapseControlPlacement(){},fitDraft(){},syncChatComposerShown(){}};
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf('// Chat and Timeline each keep whether their header is collapsed.'),source.indexOf("$('chatPickerOpen').onclick")),context);
    vm.runInContext(source.slice(source.indexOf("const fullscreenButton=$('fullscreenToggle');"),source.indexOf("const board = $('board');")),context);
    context.toggleFocusMode();
    assert.equal($('fullscreenToggle')['aria-pressed'],'true');
    context.view('chat');
    assert.equal(classes.has('header-collapsed'),false,'chat header visible');
    context.view('timeline');
    assert.equal(classes.has('header-collapsed'),true,'focus header restored');
    assert.equal(classes.has('toolbar-collapsed'),true,'focus toolbar restored');
    assert.equal($('fullscreenToggle')['aria-pressed'],'true','focus remains active');
    $('fullscreenToggle').click();
    assert.equal(classes.has('header-collapsed'),initial.includes('header-collapsed'),'exit restores original header');
    assert.equal(classes.has('toolbar-collapsed'),initial.includes('toolbar-collapsed'),'exit restores original toolbar');
    assert.equal($('fullscreenToggle')['aria-pressed'],'false');
  }
});
