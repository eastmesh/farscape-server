/* Configurable direct shortcuts for the timeline toolbar. */
(function(){
  'use strict';
  const defaults=Object.freeze({
    'context:previous':'J','id:previousMessage':'ArrowLeft',
    'id:playToggle':'K','alternate:playToggle':'Space',
    'context:next':'L','id:nextMessage':'ArrowRight',
    'context:reply':'R','op:earlier':'Home','op:reset':'End','id:liveToggle':'T','id:followToggle':'F','id:fullscreenToggle':'E','id:collapseToolbar':'W','id:collapseHeader':'Q',
    'context:zoomIn':'+','alternate:zoomIn':'=','context:zoomOut':'-','alternate:zoomOut':'_',
    'reader:previous':'ArrowLeft','reader:next':'ArrowRight','reader:close':'Escape',
    'track:up':'Alt+ArrowUp','track:down':'Alt+ArrowDown',
    'height:allTaller':'Alt+=','height:allShorter':'Alt+-','height:selectedTaller':'Alt++','height:selectedShorter':'Alt+_',
    'compose:send':'Enter','compose:close':'Escape','reply:send':'Enter','global:search':'Ctrl+Space'
  });
  function effectiveBinding(bindings,key){return Object.prototype.hasOwnProperty.call(bindings,key)?bindings[key]:(defaults[key]||'');}
  function shortcutFromKey(event){
    if(event.repeat)return null;
    const key=event.key||'',code=event.code||'';
    if(['Control','Shift','Alt','Meta','Tab'].includes(key))return null;
    let name;
    if(/^(Key[A-Z]|Digit[0-9])$/.test(code))name=code.startsWith('Key')?code.slice(3):code.slice(5);
    else if(code==='Space'||key===' ')name='Space';
    else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Escape','Enter'].includes(key))name=key;
    else if(['+','=','-','_'].includes(key))name=key;
    // macOS turns Option with these keys into other characters (≠, –, ±, —): read the key itself instead.
    else if(event.altKey && (code==='Equal'||code==='Minus'))name=code==='Equal'?(event.shiftKey?'+':'='):(event.shiftKey?'_':'-');
    else return null;
    const modifiers=[];if(event.ctrlKey)modifiers.push('Ctrl');if(event.altKey)modifiers.push('Alt');if(event.shiftKey && name!=='+' && name!=='_')modifiers.push('Shift');if(event.metaKey)modifiers.push('Meta');
    return [...modifiers,name].join('+');
  }
  function shortcutMayActivate(event){return !event.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])');}
  function shortcutScope(key){return ['global','reader','track','compose','reply'].find(scope=>key.startsWith(`${scope}:`))||'timeline';}
  function shortcutScopesOverlap(a,b){const x=shortcutScope(a),y=shortcutScope(b);return x==='global'||y==='global'||x===y || (['timeline','track'].includes(x)&&['timeline','track'].includes(y));}
  function validateShortcut(bindings,key,chord,actionKeys){
    if(!/^(?:(?:Ctrl|Alt|Shift|Meta)\+)*(?:[A-Z0-9]|Space|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|PageUp|PageDown|Escape|Enter|\+|=|-|_)$/.test(chord||''))return 'Press a supported key or key combination.';
    if(shortcutScope(key)==='global' && !/(?:^|\+)(?:Ctrl|Alt|Meta)\+/.test(chord))return 'Use a key with Ctrl, Alt or Meta for the global search shortcut.';
    if(['compose','reply'].includes(shortcutScope(key)) && !['Enter','Shift+Enter','Escape'].includes(chord) && !/(?:^|\+)(?:Ctrl|Alt|Meta)\+/.test(chord))return 'Use Enter, Escape, or a key with Ctrl, Alt or Meta for composer actions.';
    const keys=actionKeys||[...new Set([...Object.keys(defaults),...Object.keys(bindings)])];
    if(keys.some(id=>id!==key && shortcutScopesOverlap(id,key) && effectiveBinding(bindings,id)===chord))return 'That shortcut is already assigned to another action in this context.';
    return '';
  }
  function legacyButtonKey(button){
    if(button.id)return `id:${button.id}`;
    if(button.dataset.shortcutAction)return `action:${button.dataset.shortcutAction}`;
    if(button.dataset.op)return `op:${button.dataset.op}`;
    if(button.dataset.settingsTab)return `tab:${button.dataset.settingsTab}`;
    if(button.dataset.destination && button.dataset.kind){let heading=button.previousElementSibling;while(heading && heading.tagName!=='H2')heading=heading.previousElementSibling;return `conversation:${heading?.textContent||''}:${button.dataset.kind}:${button.dataset.destination}`;}
    const row=button.closest?.('[data-track-key]');
    if(row){const suffix=button.dataset.timelineKey||['track-reorder','track-hide','track-color-button','name'].find(c=>button.classList.contains(c));if(suffix)return `track:${row.dataset.trackKey}:${suffix}`;}
    return null;
  }
  function requiresBinding(key){return key==='compose:send'||key==='reply:send';}
  function shortcutHint(label,shortcuts){const value=Array.isArray(shortcuts)?shortcuts.filter(Boolean).join(' / '):shortcuts;return value?`${label}\nShortcut: ${value}`:label;}
  if(typeof module!=='undefined' && module.exports)module.exports={defaults,effectiveBinding,shortcutFromKey,shortcutMayActivate,validateShortcut,legacyButtonKey,requiresBinding,shortcutHint};
  if(typeof document==='undefined')return;
  const storageKey='farscape.button-shortcuts.v1',target=document.getElementById('shortcutTarget'),capture=document.getElementById('shortcutCapture'),status=document.getElementById('shortcutEditStatus');
  let saved={};try{const value=JSON.parse(localStorage.getItem(storageKey)||'{}');if(value && typeof value==='object' && !Array.isArray(value))saved=value;}catch{}
  const legacyAliases=[['id:timelineComposeSend','compose:send'],['id:timelineComposeClose','compose:close'],['id:messageReplySend','reply:send'],['id:readerPrevious','reader:previous'],['id:readerNext','reader:next'],['id:close','reader:close']];
  for(const [oldKey,newKey] of legacyAliases){
    if(!Object.prototype.hasOwnProperty.call(saved,newKey) && typeof saved[oldKey]==='string' && (!saved[oldKey]||!validateShortcut({},newKey,saved[oldKey],[])))saved[newKey]=saved[oldKey];
  }
  const labels={
    'context:previous':'Previous message / slower playback','context:next':'Next message / faster playback',
    'context:reply':'Reply to the selected message','alternate:playToggle':'Play or pause (alternate)','context:zoomIn':'Zoom in','alternate:zoomIn':'Zoom in (alternate)',
    'context:zoomOut':'Zoom out','alternate:zoomOut':'Zoom out (alternate)',
    'reader:previous':'Enlarged message: previous','reader:next':'Enlarged message: next','reader:close':'Enlarged message: close',
    'track:up':'Focused track: move up','track:down':'Focused track: move down',
    'height:allTaller':'All tracks: one line taller','height:allShorter':'All tracks: one line shorter',
    'height:selectedTaller':'Selected track: one line taller','height:selectedShorter':'Selected track: one line shorter',
    'compose:send':'Floating composer: send','compose:close':'Floating composer: close','reply:send':'Reply bubble: send','global:search':'Search messages'
  };
  const linked={
    'context:previous':'previousMessage','context:next':'nextMessage','context:reply':null,'alternate:playToggle':'playToggle',
    'context:zoomIn':null,'alternate:zoomIn':null,'context:zoomOut':null,'alternate:zoomOut':null,
    'reader:previous':'messageZoomPrevious','reader:next':'messageZoomNext','reader:close':null,
    'track:up':null,'track:down':null,'height:allTaller':null,'height:allShorter':null,'height:selectedTaller':null,'height:selectedShorter':null,'compose:send':null,'compose:close':null,'reply:send':null,'global:search':'globalSearchButton'
  };
  function toolbarButtons(){return [...document.querySelectorAll('#controls button'),document.getElementById('fullscreenToggle'),document.getElementById('collapseToolbar'),document.getElementById('collapseHeader')].filter(Boolean);}
  function keyFor(button){return button.id?`id:${button.id}`:button.dataset.op?`op:${button.dataset.op}`:null;}
  function baseLabel(button){return button.getAttribute('aria-label')||button.textContent.trim()||button.getAttribute('title')||button.getAttribute('data-tooltip-title')||'Toolbar button';}
  // While the page draws an element's tooltip, its title is held in data-tooltip-title (see app.js); write there then.
  function setTitle(el,text){const held=el.hasAttribute('data-tooltip-title')?'data-tooltip-title':'title';if(el.getAttribute(held)!==text)el.setAttribute(held,text);}
  function actions(){
    const buttons=toolbarButtons(),base=buttons.map(button=>({key:keyFor(button),label:baseLabel(button),button})).filter(a=>a.key);
    const special=Object.entries(labels).map(([key,label])=>({key,label,button:linked[key]?document.getElementById(linked[key]):null}));
    return [...base,...special];
  }
  function toolbarBindings(){const keys=new Set(actions().map(a=>a.key));return Object.fromEntries(Object.entries(saved).filter(([key,value])=>keys.has(key)&&typeof value==='string'&&(!requiresBinding(key)||!!value)&&(!value||!validateShortcut({},key,value,[]))));}
  function globalBindingConflict(chord){return !!chord && Object.entries(saved).some(([key,value])=>key!=='global:search' && value===chord);}
  function refreshTooltips(){
    const list=actions(),bindings=toolbarBindings();
    const speed=document.getElementById('playbackSpeed'),speedKeys=['context:previous','context:next'].map(key=>effectiveBinding(bindings,key)).filter(Boolean);
    if(speed)setTitle(speed,speedKeys.length?`Playback speed · ${speedKeys.join(' / ')} adjust while playing`:'Playback speed');
    const slider=document.getElementById('trackHeightSlider'),heightKeys=['height:allShorter','height:allTaller'].map(key=>effectiveBinding(bindings,key)).filter(Boolean);
    if(slider)setTitle(slider,heightKeys.length?`Track height in lines · ${heightKeys.join(' / ')} change every track`:'Track height in lines');
    const extra=['messageZoomPrevious','messageZoomNext','globalSearchButton'].map(id=>document.getElementById(id)).filter(Boolean);
    for(const [selector,sendKey,closeKey] of [['#timelineComposeInput','compose:send','compose:close'],['.message-reply-compose textarea','reply:send',null],['#messageZoomReplyInput','reply:send',null]]){
      const input=document.querySelector(selector);if(!input)continue;
      const send=effectiveBinding(bindings,sendKey)||'unassigned',close=closeKey?effectiveBinding(bindings,closeKey):'';
      setTitle(input,`Send: ${send}${close?` · Close: ${close}`:''} · Tap outside to dismiss`);
    }
    for(const button of [...toolbarButtons(),...extra,...document.querySelectorAll('#board .track-reorder')]){
      const shortcuts=button.classList.contains('track-reorder')?['track:up','track:down'].map(key=>effectiveBinding(bindings,key)):list.filter(a=>a.button===button).map(a=>effectiveBinding(bindings,a.key)).filter(Boolean);
      const title=shortcutHint(baseLabel(button),shortcuts)+(button.id==='globalSearchButton' && globalBindingConflict(shortcuts[0])?'\nShortcut conflicts with a previously saved binding; change one in Settings.':'');setTitle(button,title);
      const aria=shortcuts.join(' ');if(aria)button.setAttribute('aria-keyshortcuts',aria);else button.removeAttribute('aria-keyshortcuts');
    }
  }
  function renderTargets(){
    const current=target.value,bindings=toolbarBindings(),items=actions();
    target.replaceChildren(...items.map(item=>{const option=document.createElement('option'),chord=effectiveBinding(bindings,item.key);option.value=item.key;option.textContent=`${item.label} — ${chord||'Unassigned'}${item.key==='global:search' && globalBindingConflict(chord)?' (conflicts with saved shortcut)':''}`;return option;}));
    if(items.some(item=>item.key===current))target.value=current;
    capture.value=effectiveBinding(bindings,target.value);
  }
  function store(mode){
    const key=target.value,items=actions(),keys=items.map(a=>a.key);if(!keys.includes(key)){status.textContent='Choose a toolbar action first.';return;}
    const updated={...saved},bindings=toolbarBindings();
    if(mode==='save'){
      const chord=capture.value,error=validateShortcut(bindings,key,chord,keys);if(error){status.textContent=error;return;}updated[key]=chord;
    }else if(mode==='clear'){
      if(requiresBinding(key)){status.textContent='Choose a different send shortcut instead; this composer has no send button.';return;}
      updated[key]='';
    }
    else{
      delete updated[key];for(const [oldKey,newKey] of legacyAliases)if(newKey===key)delete updated[oldKey];const fallback=defaults[key]||'',error=fallback&&validateShortcut(toolbarBindings(),key,fallback,keys);
      if(error){status.textContent=`Cannot restore default: ${error}`;return;}
    }
    try{localStorage.setItem(storageKey,JSON.stringify(updated));}catch{status.textContent='Unable to save shortcuts in this browser.';return;}
    saved=updated;renderTargets();refreshTooltips();status.textContent=mode==='clear'?'Shortcut cleared.':mode==='reset'?'Default restored.':'Shortcut saved.';
  }
  target.addEventListener('change',()=>{capture.value=effectiveBinding(toolbarBindings(),target.value);status.textContent='';});
  document.getElementById('shortcutSave').addEventListener('click',()=>store('save'));
  document.getElementById('shortcutClear').addEventListener('click',()=>store('clear'));
  document.getElementById('shortcutReset').addEventListener('click',()=>store('reset'));
  document.addEventListener('click',event=>{if(event.target.closest?.('[data-settings-tab="shortcuts"]'))setTimeout(renderTargets,0);});
  document.addEventListener('keydown',event=>{
    if(event.target===capture){
      const chord=shortcutFromKey(event);if(chord){event.preventDefault();event.stopImmediatePropagation();capture.value=chord;status.textContent='Press Save shortcut to apply.';}
      else if(!['Alt','Shift','Control','Meta'].includes(event.key)){event.preventDefault();event.stopImmediatePropagation();status.textContent='Press a supported key or combination.';}
      return;
    }
    const globalChord=shortcutFromKey(event),bindingsForGlobal=toolbarBindings();
    const existingConflict=globalBindingConflict(globalChord);
    if(globalChord && globalChord===effectiveBinding(bindingsForGlobal,'global:search') && !existingConflict && !document.querySelector('dialog[open]')){
      event.preventDefault();event.stopImmediatePropagation();window.openGlobalSearch?.();return;
    }
    if(!shortcutMayActivate(event))return;
    const chord=shortcutFromKey(event);if(!chord || !Object.values(saved).includes(chord))return;
    const list=actions(),known=new Set([...list.map(item=>item.key),...legacyAliases.map(([oldKey])=>oldKey)]),bindings=toolbarBindings();
    const open=[...document.querySelectorAll('dialog[open]')],activeDialog=open.at(-1),readerActive=activeDialog===document.getElementById('messageZoomDialog');
    if(list.some(item=>(readerActive?shortcutScope(item.key)==='reader':!activeDialog && mode==='timeline' && ['timeline','track'].includes(shortcutScope(item.key))) && effectiveBinding(bindings,item.key)===chord))return;
    const matchingKeys=Object.keys(saved).filter(key=>!known.has(key) && !key.startsWith('path:') && saved[key]===chord && !validateShortcut({},key,chord,[]));
    if(matchingKeys.length!==1)return;
    const candidates=[...document.querySelectorAll('button')].filter(button=>legacyButtonKey(button)===matchingKeys[0] && !button.disabled && !button.closest('[hidden],[inert]') && button.getClientRects().length && (!activeDialog||activeDialog.contains(button)) && getComputedStyle(button).visibility!=='hidden');
    if(candidates.length===1){event.preventDefault();event.stopImmediatePropagation();candidates[0].click();}
  },true);
  window.handleTimelineShortcut=function(event){
    if(!shortcutMayActivate(event)||document.querySelector('dialog[open]'))return false;
    if(event.code==='Space' && event.target.closest?.('button'))return false;
    const chord=shortcutFromKey(event),bindings=toolbarBindings(),action=actions().find(item=>shortcutScope(item.key)==='timeline' && chord && effectiveBinding(bindings,item.key)===chord);
    if(!action)return false;
    const key=action.key;
    if(key==='context:previous')playbackRunning?adjustPlaybackSpeed(-1):seekPlayback(-1);
    else if(key==='context:next')playbackRunning?adjustPlaybackSpeed(1):seekPlayback(1);
    else if(key==='context:reply'){if(!replyToSelectedMessage())return false;}
    else if(key==='id:playToggle'||key==='alternate:playToggle')togglePlayback();
    else if(key==='id:previousMessage')seekPlayback(-1);
    else if(key==='id:nextMessage')seekPlayback(1);
    else if(key==='id:liveToggle')setLiveTrack(!liveTrack);
    else if(key==='id:followToggle')setFollow(!followLive);
    else if(key==='context:zoomIn'||key==='alternate:zoomIn'){zoom(span/1.5);timeline();}
    else if(key==='context:zoomOut'||key==='alternate:zoomOut'){zoom(span*1.5);timeline();}
    else if(key==='height:allTaller'||key==='height:allShorter')changeAllTrackHeights(key==='height:allTaller'?1:-1);
    else if(key==='height:selectedTaller'||key==='height:selectedShorter'){if(!changeSelectedTrackHeight(key==='height:selectedTaller'?1:-1))return false;}
    else if(action.button && !action.button.disabled && !action.button.hidden)action.button.click();
    else return false;
    event.preventDefault();return true;
  };
  // Chat has no toolbar, but its header can be hidden and the page made fullscreen: those two keys work there too.
  window.handleChatShortcut=function(event){
    if(!shortcutMayActivate(event)||document.querySelector('dialog[open]'))return false;
    const chord=shortcutFromKey(event),bindings=toolbarBindings();if(!chord)return false;
    const key=['id:collapseHeader','id:fullscreenToggle'].find(key=>chord===effectiveBinding(bindings,key)),button=key&&document.getElementById(key.slice(3));
    if(!button)return false;
    button.click();event.preventDefault();return true;
  };
  // The 'reader:*' keys (kept so saved bindings carry over) now drive the enlarged message view.
  window.handleReaderShortcut=function(event){
    const open=[...document.querySelectorAll('dialog[open]')];if(open.at(-1)!==document.getElementById('messageZoomDialog'))return false;
    const chord=shortcutFromKey(event),bindings=toolbarBindings();if(!chord)return false;
    if(chord===effectiveBinding(bindings,'reader:close') && (shortcutMayActivate(event)||chord==='Escape'))dismissMessageZoom();
    else if(shortcutMayActivate(event) && chord===effectiveBinding(bindings,'reader:previous'))navigateMessageZoom(-1);
    else if(shortcutMayActivate(event) && chord===effectiveBinding(bindings,'reader:next'))navigateMessageZoom(1);
    else return false;
    event.preventDefault();return true;
  };
  window.handleTrackShortcut=function(event,trackKey){
    if(document.querySelector('dialog[open]'))return false;
    const chord=shortcutFromKey(event),bindings=toolbarBindings();let direction=0;
    if(chord && chord===effectiveBinding(bindings,'track:up'))direction=-1;
    else if(chord && chord===effectiveBinding(bindings,'track:down'))direction=1;
    if(!direction)return false;
    event.preventDefault();event.stopPropagation();moveVisibleTrack(trackKey,direction);return true;
  };
  window.handleComposerShortcut=function(event,scope,send,close){
    const chord=shortcutFromKey(event),bindings=toolbarBindings();if(!chord)return false;
    if(scope==='compose' && chord===effectiveBinding(bindings,'compose:send'))send();
    else if(scope==='compose' && chord===effectiveBinding(bindings,'compose:close'))close();
    else if(scope==='reply' && chord===effectiveBinding(bindings,'reply:send'))send();
    else return false;
    event.preventDefault();event.stopPropagation();return true;
  };
  const tooltipMutationSelector='button,textarea';
  function hasTooltipControl(node){return node.nodeType===1 && (node.matches(tooltipMutationSelector)||node.querySelector(tooltipMutationSelector));}
  function observeTooltipButtons(){
    for(const button of [...toolbarButtons(),...['messageZoomPrevious','messageZoomNext'].map(id=>document.getElementById(id)).filter(Boolean)])tooltipObserver.observe(button,{attributes:true,attributeFilter:['title','aria-label']});
  }
  let tooltipTimer=0;const tooltipObserver=new MutationObserver(records=>{
    const relevant=records.some(record=>record.type==='attributes' || [...record.addedNodes,...record.removedNodes].some(hasTooltipControl));
    if(relevant && !tooltipTimer)tooltipTimer=setTimeout(()=>{tooltipTimer=0;observeTooltipButtons();refreshTooltips();},0);
  });
  observeTooltipButtons();
  for(const id of ['board','messageActionsBubble','controls','messageZoomDialog']){
    const root=document.getElementById(id);if(root)tooltipObserver.observe(root,{childList:true,subtree:true});
  }
  document.addEventListener('pointerover',event=>{if(event.target.closest?.('#controls button,#fullscreenToggle,#collapseToolbar,#messageZoomDialog button,#timelineComposeInput,#messageZoomReplyInput,.message-reply-compose textarea,#board .track-reorder'))refreshTooltips();},true);
  document.addEventListener('focusin',event=>{if(event.target.closest?.('#controls button,#fullscreenToggle,#collapseToolbar,#messageZoomDialog button,#timelineComposeInput,#messageZoomReplyInput,.message-reply-compose textarea,#board .track-reorder'))refreshTooltips();},true);
  refreshTooltips();renderTargets();
})();
