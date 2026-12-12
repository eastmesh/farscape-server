const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(__dirname+'/index.html','utf8'),build=fs.readFileSync(__dirname+'/../scripts/build-hosted.sh','utf8'),source=fs.readFileSync(__dirname+'/button-shortcuts.js','utf8');
const ctx={module:{exports:{}}};vm.createContext(ctx);vm.runInContext(source,ctx);const api=ctx.module.exports;
test('settings use direct toolbar hotkeys without numbered picker',()=>{assert.doesNotMatch(html,/id="buttonShortcutsDialog"|buttonShortcutQuery/);assert.match(html,/id="shortcutTarget"/);assert.match(build,/ web\/button-shortcuts\.js /);});
test('default timeline keys and alternatives can all be changed or cleared',()=>{const {defaults,effectiveBinding,validateShortcut}=api;assert.equal(defaults['id:playToggle'],'K');assert.equal(defaults['alternate:playToggle'],'Space');assert.equal(defaults['context:previous'],'J');assert.equal(defaults['id:previousMessage'],'ArrowLeft');assert.equal(effectiveBinding({'id:playToggle':'P'},'id:playToggle'),'P');assert.equal(effectiveBinding({'id:playToggle':''},'id:playToggle'),'');assert.equal(validateShortcut({'context:previous':''},'id:playToggle','J'),'');assert.match(validateShortcut({},'id:playToggle','J'),/already assigned/i);assert.equal(validateShortcut({},'id:playToggle','Alt+Shift+K'),'');});
test('key capture supports letters, modifiers, arrows and space',()=>{const {shortcutFromKey}=api;assert.equal(shortcutFromKey({code:'KeyQ',key:'q'}),'Q');assert.equal(shortcutFromKey({altKey:true,shiftKey:true,code:'KeyQ',key:'Q'}),'Alt+Shift+Q');assert.equal(shortcutFromKey({code:'ArrowLeft',key:'ArrowLeft'}),'ArrowLeft');assert.equal(shortcutFromKey({code:'Space',key:' '}),'Space');});
test('reader, track reorder and floating composer shortcuts are configurable in their own contexts',()=>{const {defaults,validateShortcut}=api;assert.equal(defaults['reader:previous'],'ArrowLeft');assert.equal(defaults['reader:close'],'Escape');assert.equal(defaults['track:up'],'Alt+ArrowUp');assert.equal(defaults['compose:send'],'Enter');assert.equal(defaults['compose:close'],'Escape');assert.equal(defaults['reply:send'],'Enter');assert.equal(validateShortcut({},'reader:previous','ArrowLeft'),'');assert.match(validateShortcut({},'reader:next','ArrowLeft'),/already assigned/i);});
test('composer shortcuts cannot send or close from normal typing',()=>{assert.match(api.validateShortcut({},'compose:send','Q'),/modifier|Ctrl|Alt|Meta/i);assert.match(api.validateShortcut({},'compose:close','Space'),/modifier|Ctrl|Alt|Meta/i);assert.equal(api.validateShortcut({},'compose:send','Ctrl+Enter'),'');assert.equal(api.validateShortcut({},'compose:close','Escape'),'');});
test('previous semantic button shortcuts keep their identity without a positional fallback',()=>{assert.equal(api.legacyButtonKey({id:'connect',dataset:{}}),'id:connect');assert.equal(api.legacyButtonKey({id:'',dataset:{shortcutAction:'channel-slot-2-remove'}}),'action:channel-slot-2-remove');assert.equal(api.legacyButtonKey({id:'',dataset:{},closest:()=>null}),null);});
test('buttonless composer send actions always keep a usable shortcut',()=>{assert.equal(api.requiresBinding('compose:send'),true);assert.equal(api.requiresBinding('reply:send'),true);assert.equal(api.requiresBinding('compose:close'),false);});
test('direct shortcuts never activate while editing',()=>{assert.equal(api.shortcutMayActivate({target:{closest:()=>({})}}),false);assert.equal(api.shortcutMayActivate({target:{closest:()=>null}}),true);});
test('tooltip shows configured direct shortcut and no numeric picker',()=>{assert.equal(api.shortcutHint('Play','P'),'Play\nShortcut: P');assert.equal(api.shortcutHint('Play',''),'Play');assert.doesNotMatch(api.shortcutHint('Play','P'),/Alt\+Shift\+K|Enter/);});

test('ruler mutations do not schedule a tooltip refresh',()=>{
  const start=source.indexOf('  const tooltipMutationSelector='),end=source.indexOf("  document.addEventListener('pointerover'",start);
  assert.ok(start>=0 && end>start);
  let callback,scheduled=0;
  const element={nodeType:1,observe(){},matches(){return false},querySelector(){return null}};
  const sandbox={MutationObserver:class{constructor(fn){callback=fn}observe(){}},toolbarButtons:()=>[],document:{getElementById:()=>element},setTimeout:()=>{scheduled++;return 1},refreshTooltips:()=>{}};
  vm.runInNewContext(source.slice(start,end),sandbox);
  callback([{type:'childList',addedNodes:[element],removedNodes:[]}]);
  assert.equal(scheduled,0);
});

test('observer refreshes for control additions, removals, descendants and title changes, coalescing bursts',()=>{
  const start=source.indexOf('  const tooltipMutationSelector='),end=source.indexOf("  document.addEventListener('pointerover'",start);
  let callback,scheduled=0,refreshes=0,pending;
  const host={};
  const sandbox={MutationObserver:class{constructor(fn){callback=fn}observe(){}},toolbarButtons:()=>[],document:{getElementById:()=>host},setTimeout:fn=>{scheduled++;pending=fn;return scheduled},refreshTooltips:()=>refreshes++};
  vm.runInNewContext(source.slice(start,end),sandbox);
  const direct={nodeType:1,matches:()=>true,querySelector:()=>null};
  const wrapped={nodeType:1,matches:()=>false,querySelector:()=>direct};
  for(const record of [{type:'childList',addedNodes:[direct],removedNodes:[]},{type:'childList',addedNodes:[],removedNodes:[wrapped]},{type:'attributes'}]) callback([record]);
  assert.equal(scheduled,1);pending();assert.equal(refreshes,1);
  callback([{type:'childList',addedNodes:[wrapped],removedNodes:[direct]}]);
  assert.equal(scheduled,2);pending();assert.equal(refreshes,2);
});
test('track heights have shortcuts for every track and for the selected one',()=>{
  const {defaults,validateShortcut,shortcutFromKey}=api;
  assert.deepEqual([defaults['height:allTaller'],defaults['height:allShorter'],defaults['height:selectedTaller'],defaults['height:selectedShorter']],['Alt+=','Alt+-','Alt++','Alt+_']);
  for(const key of ['height:allTaller','height:allShorter','height:selectedTaller','height:selectedShorter'])assert.equal(validateShortcut({},key,defaults[key]),'',`${key} clashes with nothing`);
  assert.match(validateShortcut({},'height:allTaller','+'),/already assigned/i,'plain + and - stay zoom');
  // Alt with the +/= key: every track; add Shift (which makes it +): the selected track. Likewise -/_.
  assert.equal(shortcutFromKey({altKey:true,code:'Equal',key:'='}),'Alt+=');
  assert.equal(shortcutFromKey({altKey:true,shiftKey:true,code:'Equal',key:'+'}),'Alt++');
  assert.equal(shortcutFromKey({altKey:true,code:'Minus',key:'-'}),'Alt+-');
  assert.equal(shortcutFromKey({altKey:true,shiftKey:true,code:'Minus',key:'_'}),'Alt+_');
  assert.equal(shortcutFromKey({altKey:true,code:'NumpadSubtract',key:'-'}),'Alt+-','the keypad works too');
  // macOS Option turns them into other characters; the key's position still says which.
  assert.equal(shortcutFromKey({altKey:true,code:'Equal',key:'≠'}),'Alt+=');
  assert.equal(shortcutFromKey({altKey:true,shiftKey:true,code:'Equal',key:'±'}),'Alt++');
  assert.equal(shortcutFromKey({altKey:true,code:'Minus',key:'–'}),'Alt+-');
  assert.equal(shortcutFromKey({altKey:true,shiftKey:true,code:'Minus',key:'—'}),'Alt+_');
  assert.equal(shortcutFromKey({code:'Minus',key:'ß'}),null,'without Alt another layout\'s key is left alone');
  assert.match(source,/'height:allTaller':'All tracks: one line taller'/,'listed in Settings → Shortcuts');
  assert.match(source,/key==='height:allTaller'\|\|key==='height:allShorter'\)changeAllTrackHeights\(key==='height:allTaller'\?1:-1\)/);
  assert.match(source,/if\(!changeSelectedTrackHeight\(key==='height:selectedTaller'\?1:-1\)\)return false;/,'with no track selected the key does nothing and is not swallowed');
});
test('stepping every track keeps custom heights in proportion, between 1 and 40 lines',()=>{
  const app=fs.readFileSync(__dirname+'/app.js','utf8'),stored=new Map();
  const c={trackHeightLines:3,trackHeightOverrides:{'channel:1':5,'dm:2':2},trackGroups:[{id:'g',heightLines:6},{id:'h',heightLines:null}],
    localStorage:{setItem:(k,v)=>stored.set(k,v)},persistTrackGroups(){c.groupsSaved=true;},persistTrackHeights(){},syncTrackHeightSlider(){},timeline(){c.drawn=(c.drawn||0)+1;},
    TRACK_HEIGHT_LINES_STORAGE:'lines',activeChannel:1,selectedTrackGroup:null,trackGroupById:id=>c.trackGroups.find(g=>g.id===id),trackGroupHeightLines:g=>g.heightLines??c.trackHeightLines,setTrackGroupHeight:(id,lines)=>{c.groupSet=[id,lines];},title:id=>id===1?'Public':'',trackKind:()=>'channel',
    getTrackHeightLines:(k,id)=>c.trackHeightOverrides[`${k}:${id}`]??c.trackHeightLines,setTrackHeight:(k,id,lines)=>{c.set=[k,id,lines];}};
  vm.createContext(c);
  vm.runInContext(app.slice(app.indexOf('function normalizeTrackHeight('),app.indexOf('function resolveTrackHeight('))+app.slice(app.indexOf('const MAX_TRACK_STEP_LINES'),app.indexOf('function resetAllTrackHeights(){'))+';this.api={changeAllTrackHeights,changeSelectedTrackHeight};',c);
  c.api.changeAllTrackHeights(1);
  assert.equal(c.trackHeightLines,4);assert.deepEqual({...c.trackHeightOverrides},{'channel:1':6,'dm:2':3});assert.equal(c.trackGroups[0].heightLines,7);assert.equal(c.trackGroups[1].heightLines,null);
  assert.equal(stored.get('lines'),'4');assert.equal(c.groupsSaved,true);
  c.api.changeAllTrackHeights(-1);c.api.changeAllTrackHeights(-1);c.api.changeAllTrackHeights(-1);
  assert.equal(c.trackHeightLines,1);assert.deepEqual({...c.trackHeightOverrides},{'channel:1':3},'an override that meets the global height is dropped');
  c.trackHeightLines=40;c.api.changeAllTrackHeights(1);assert.equal(c.trackHeightLines,40,'no taller than the slider allows');
  assert.equal(c.api.changeSelectedTrackHeight(1),true);assert.deepEqual([...c.set],['channel',1,5],'Public was 4 lines after the last step');
  c.activeChannel=undefined;assert.equal(c.api.changeSelectedTrackHeight(1),false);
  // A selected group takes the selected-track keys, as a selected track does.
  c.selectedTrackGroup='h';c.trackHeightLines=5;assert.equal(c.api.changeSelectedTrackHeight(-1),true);assert.deepEqual([...c.groupSet],['h',4]);
  c.selectedTrackGroup='gone';assert.equal(c.api.changeSelectedTrackHeight(1),false,'a deleted group is not selected');
});
test('R replies to the selected timeline message and can be changed',()=>{const {defaults,validateShortcut}=api;assert.equal(defaults['context:reply'],'R');assert.match(validateShortcut({},'id:liveToggle','R'),/already assigned/i);assert.equal(validateShortcut({'context:reply':''},'id:liveToggle','R'),'');assert.match(source,/key==='context:reply'\)\{if\(!replyToSelectedMessage\(\)\)return false;\}/);const app=fs.readFileSync(__dirname+'/app.js','utf8');const fn=app.slice(app.indexOf('function replyToSelectedMessage('));assert.match(fn,/if\(mode!=='timeline' \|\| !selected\)return false;/);assert.match(fn,/replyToMessage\(selected,/);});
