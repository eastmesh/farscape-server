"use strict";
// The page's own colour picker, for every <input type="color">.
//
// Browsers each show something different for a colour input: Safari a popover of swatches that needs another
// click to reach a real picker, Chrome its own panel, Firefox the system dialog. This opens the same picker
// everywhere instead: a saturation and brightness square, a hue bar, a hex box, preset and recent swatches, and a
// "System picker…" button for the browser's own one (with its eyedropper, where it has one).
//
// The inputs stay in the page and keep their value: the picker sets `value` and sends `input` events while the
// colour changes and one `change` when it is chosen, so code written for the native input works unchanged.
// Cancel (or Escape) puts the colour it opened with back.
//
// Uses what Safari 15.0 has: pointer events with capture, CSS gradients, and <dialog> through compat.js.
(function(root){
  const doc=root.document;
  if(!doc)return;
  const RECENT_STORAGE='farscape.recent-colors.v1',RECENT_MAX=8;
  const PRESETS=['#e5484d','#f76b15','#ffc53d','#46a758','#12a594','#00a2c7','#3e63dd','#8e4ec6',
    '#d6409f','#a18072','#f2f2f2','#8b8d98','#3a3f44','#111111','#79bdf2','#7cdbc2'];

  // Colour arithmetic. Hue is in degrees, saturation and value from 0 to 1.
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  function hexToRgb(hex){const m=/^#?([0-9a-f]{6})$/i.exec(String(hex||'').trim());if(!m)return null;const n=parseInt(m[1],16);return [n>>16&255,n>>8&255,n&255];}
  function rgbToHex(r,g,b){return '#'+[r,g,b].map(v=>clamp(Math.round(v),0,255).toString(16).padStart(2,'0')).join('');}
  function rgbToHsv(r,g,b){
    r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
    let h=0;if(d){h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;h*=60;if(h<0)h+=360;}
    return [h,max?d/max:0,max];
  }
  function hsvToRgb(h,s,v){
    const f=n=>{const k=(n+h/60)%6;return (v-v*s*Math.max(0,Math.min(k,4-k,1)))*255;};
    return [f(5),f(3),f(1)];
  }
  function normalHex(text){
    let t=String(text||'').trim().replace(/^#/,'');
    if(/^[0-9a-f]{3}$/i.test(t))t=t.split('').map(c=>c+c).join('');
    return /^[0-9a-f]{6}$/i.test(t)?'#'+t.toLowerCase():null;
  }

  function readRecent(){try{const list=JSON.parse(root.localStorage.getItem(RECENT_STORAGE)||'[]');return Array.isArray(list)?list.map(normalHex).filter(Boolean).slice(0,RECENT_MAX):[];}catch(e){return [];}}
  function remember(hex){
    const list=[hex,...readRecent().filter(c=>c!==hex)].slice(0,RECENT_MAX);
    try{root.localStorage.setItem(RECENT_STORAGE,JSON.stringify(list));}catch(e){}
  }

  function el(tag,cls,attrs){const e=doc.createElement(tag);if(cls)e.className=cls;if(attrs)for(const k in attrs)e.setAttribute(k,attrs[k]);return e;}

  let dialog=null,parts=null,state=null;
  // An input the picker is opening the browser's own picker for, which the click handler lets through once.
  let passThrough=null;

  function build(){
    dialog=el('dialog','color-picker',{id:'colorPickerDialog','aria-label':'Choose a colour'});
    const sv=el('div','color-picker-sv',{role:'slider',tabindex:'0','aria-label':'Saturation and brightness','aria-valuemin':'0','aria-valuemax':'100'});
    const svThumb=el('span','color-picker-thumb');sv.append(svThumb);
    const hue=el('div','color-picker-hue',{role:'slider',tabindex:'0','aria-label':'Hue','aria-valuemin':'0','aria-valuemax':'359'});
    const hueThumb=el('span','color-picker-thumb');hue.append(hueThumb);
    const row=el('div','color-picker-row');
    const before=el('span','color-picker-before',{title:'Colour before','role':'img'}),after=el('span','color-picker-after',{title:'New colour','role':'img'});
    const swatch=el('span','color-picker-compare');swatch.append(before,after);
    const hexLabel=el('label','color-picker-hex');hexLabel.append('Hex ');
    const hex=el('input','',{type:'text',maxlength:'7',spellcheck:'false',autocomplete:'off',autocapitalize:'off','aria-label':'Hex colour'});
    hexLabel.append(hex);row.append(swatch,hexLabel);
    const presets=el('div','color-picker-swatches',{role:'group','aria-label':'Preset colours'});
    const recentTitle=el('p','color-picker-caption');recentTitle.textContent='Recent';
    const recent=el('div','color-picker-swatches',{role:'group','aria-label':'Recent colours'});
    const actions=el('div','color-picker-actions');
    const system=el('button','color-picker-system',{type:'button'});system.textContent='System picker…';
    const cancel=el('button','',{type:'button'});cancel.textContent='Cancel';
    const done=el('button','color-picker-done',{type:'button'});done.textContent='Done';
    actions.append(system,cancel,done);
    dialog.append(sv,hue,row,presets,recentTitle,recent,actions);
    doc.body.append(dialog);
    if(root.FarscapeCompat&&root.FarscapeCompat.upgradeDialog)root.FarscapeCompat.upgradeDialog(dialog);
    parts={sv,svThumb,hue,hueThumb,before,after,hex,presets,recentTitle,recent,system,cancel,done};

    for(const c of PRESETS)presets.append(swatchButton(c));
    drag(sv,(x,y)=>{state.s=x;state.v=1-y;update(true);});
    drag(hue,x=>{state.h=Math.min(359.9,x*360);update(true);});
    sv.addEventListener('keydown',e=>{
      const step=e.shiftKey?.1:.02,d={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[e.key];
      if(!d)return;e.preventDefault();state.s=clamp(state.s+d[0],0,1);state.v=clamp(state.v+d[1],0,1);update(true);
    });
    hue.addEventListener('keydown',e=>{
      const step=e.shiftKey?15:1,d={ArrowLeft:-step,ArrowDown:-step,ArrowRight:step,ArrowUp:step}[e.key];
      if(d===undefined)return;e.preventDefault();state.h=(state.h+d+360)%360;update(true);
    });
    hex.addEventListener('input',()=>{const c=normalHex(hex.value);if(c)setHex(c);});
    hex.addEventListener('change',()=>{if(state)hex.value=state.hex;});
    hex.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();finish(true);}});
    done.addEventListener('click',()=>finish(true));
    cancel.addEventListener('click',()=>finish(false));
    system.addEventListener('click',()=>{
      const input=state.input;finish(true);
      passThrough=input;
      try{if(typeof input.showPicker==='function')input.showPicker();else input.click();}catch(e){try{input.click();}catch(e2){}}
      passThrough=null;
    });
    // Escape: the dialog (or compat.js's stand-in) sends cancel first.
    dialog.addEventListener('cancel',e=>{e.preventDefault();finish(false);});
    // A click on the backdrop lands on the dialog itself: it keeps the colour, as a click away from a popover does.
    dialog.addEventListener('click',e=>{if(e.target===dialog&&outside(e))finish(true);});
  }

  function outside(e){
    const r=dialog.getBoundingClientRect();
    return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;
  }

  function swatchButton(c){
    const b=el('button','color-picker-swatch',{type:'button',title:c,'aria-label':c});
    b.style.background=c;b.addEventListener('click',()=>setHex(c));
    return b;
  }

  // Pointer drags on the square and the bar, reported as fractions of their size.
  function drag(area,move){
    const at=e=>{const r=area.getBoundingClientRect();move(clamp((e.clientX-r.left)/(r.width||1),0,1),clamp((e.clientY-r.top)/(r.height||1),0,1));};
    area.addEventListener('pointerdown',e=>{
      if(e.button>0)return;e.preventDefault();area.focus();
      try{area.setPointerCapture(e.pointerId);}catch(err){}
      at(e);
      const onMove=ev=>at(ev);
      const onUp=()=>{area.removeEventListener('pointermove',onMove);area.removeEventListener('pointerup',onUp);area.removeEventListener('pointercancel',onUp);};
      area.addEventListener('pointermove',onMove);area.addEventListener('pointerup',onUp);area.addEventListener('pointercancel',onUp);
    });
  }

  function setHex(c){
    const rgb=hexToRgb(c);if(!rgb)return;
    const [h,s,v]=rgbToHsv(...rgb);
    // Greys and black have no hue of their own: keep the one shown.
    if(s>0&&v>0)state.h=h;
    state.s=s;state.v=v;
    update(true,c);
  }

  function update(notify,exact){
    const hex=exact||rgbToHex(...hsvToRgb(state.h,state.s,state.v));
    state.hex=hex;
    const p=parts;
    p.sv.style.backgroundColor=`hsl(${Math.round(state.h)},100%,50%)`;
    p.svThumb.style.left=`${state.s*100}%`;p.svThumb.style.top=`${(1-state.v)*100}%`;p.svThumb.style.backgroundColor=hex;
    p.hueThumb.style.left=`${state.h/360*100}%`;p.hueThumb.style.backgroundColor=`hsl(${Math.round(state.h)},100%,50%)`;
    p.sv.setAttribute('aria-valuenow',String(Math.round(state.v*100)));
    p.sv.setAttribute('aria-valuetext',`Saturation ${Math.round(state.s*100)}%, brightness ${Math.round(state.v*100)}%`);
    p.hue.setAttribute('aria-valuenow',String(Math.round(state.h)));
    p.after.style.background=hex;
    // Not while the hex box is being typed in: it would rewrite what is typed.
    if(doc.activeElement!==p.hex)p.hex.value=hex;
    if(notify&&state.input.value!==hex){state.input.value=hex;state.input.dispatchEvent(new Event('input',{bubbles:true}));}
  }

  function fillRecent(){
    const list=readRecent();
    parts.recent.replaceChildren(...list.map(swatchButton));
    parts.recent.hidden=parts.recentTitle.hidden=!list.length;
  }

  function place(input){
    // Next to the input where there is room; otherwise (a phone) the dialog's own centred place.
    dialog.style.margin='';dialog.style.left='';dialog.style.top='';
    const vw=root.innerWidth,vh=root.innerHeight;
    if(vw<560)return;
    const r=input.getBoundingClientRect(),d=dialog.getBoundingClientRect();
    if(!r.width&&!r.height)return;
    let top=r.bottom+6;if(top+d.height>vh-8)top=Math.max(8,r.top-6-d.height);
    const left=clamp(r.left,8,Math.max(8,vw-d.width-8));
    dialog.style.margin='0';dialog.style.left=`${left}px`;dialog.style.top=`${top}px`;
  }

  function open(input){
    if(!dialog)build();
    if(state)finish(false);
    const start=normalHex(input.value)||'#000000';
    const [h,s,v]=rgbToHsv(...hexToRgb(start));
    state={input,start,h,s,v,hex:start,returnFocus:doc.activeElement};
    parts.before.style.background=start;
    fillRecent();
    update(false,start);
    try{dialog.showModal();}catch(e){dialog.setAttribute('open','');}
    place(input);
    parts.sv.focus();
  }

  function finish(keep){
    if(!state)return;
    const s=state;state=null;
    if(!keep&&s.input.value!==s.start){s.input.value=s.start;s.input.dispatchEvent(new Event('input',{bubbles:true}));}
    if(s.input.value!==s.start){s.input.dispatchEvent(new Event('change',{bubbles:true}));remember(s.input.value);}
    try{dialog.close();}catch(e){dialog.removeAttribute('open');}
    const back=s.returnFocus&&s.returnFocus.isConnected?s.returnFocus:s.input;
    if(back&&typeof back.focus==='function'&&back.tabIndex>=0)try{back.focus();}catch(e){}
  }

  // Every colour input, wherever it is and whenever it was added: a click (a label's, a tap and Enter or Space
  // included, which all arrive as clicks) opens this picker instead of the browser's.
  doc.addEventListener('click',e=>{
    const input=e.target;
    if(!input||input.tagName!=='INPUT'||input.type!=='color'||input.disabled||input===passThrough)return;
    // Settings → Appearance → Use Farscape's colour picker: off, the browser's own opens as before.
    try{if(root.localStorage.getItem('pageColorPicker')==='off')return;}catch(err){}
    e.preventDefault();
    open(input);
  },true);

  root.FarscapeColorPicker={open,normalHex,hexToRgb,rgbToHex,rgbToHsv,hsvToRgb,RECENT_STORAGE};
})(typeof globalThis!=='undefined'?globalThis:this);
