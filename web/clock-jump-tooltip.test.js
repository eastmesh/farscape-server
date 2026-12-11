const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const fn=name=>{const start=app.indexOf(`function ${name}(`);let depth=0,i=app.indexOf('{',start);for(;i<app.length;i++){if(app[i]==='{')depth++;else if(app[i]==='}'&&--depth===0)break;}return app.slice(start,i+1);};

test('holding or right-clicking the playhead clock opens a jump-to-time box; a plain click still cycles precision',()=>{
 assert.match(html,/<form id="clockJump" class="clock-jump" hidden novalidate><label for="clockJumpInput">Jump to<\/label><input id="clockJumpInput" type="datetime-local" step="1">/);
 assert.match(app,/clockHoldTimer=setTimeout\(\(\)=>\{clockHoldTimer=0;clockHoldFired=true;openClockJump\(\);\},500\);/);
 assert.match(app,/\$\('playheadClock'\)\.addEventListener\('contextmenu',e=>\{e\.preventDefault\(\);/);
 assert.match(app,/\$\('playheadClock'\)\.onclick=\(\)=>\{ if\(clockHoldFired\)\{clockHoldFired=false;return;\}/,'the click ending a hold does not change precision');
 assert.match(html,/#playheadClock\{-webkit-touch-callout:none;/,'no callout or text selection while holding on touch screens');
});

test('the jump box round-trips local date and times and centres the timeline on the chosen time',()=>{
 const c={live:true};vm.createContext(c);vm.runInContext('const DEMO_CLOCK_BASE=Date.UTC(2000,0,1,14,0,0);'+fn('clockJumpValue')+fn('parseClockJumpValue'),c);
 const t=new Date(2026,11,6,14,5,9).getTime()/1000;
 assert.equal(c.clockJumpValue(t),'2026-12-06T14:05:09');
 assert.equal(c.parseClockJumpValue('2026-12-06T14:05:09'),t);
 assert.equal(c.parseClockJumpValue('2026-12-06T14:05'),t-9,'seconds are optional');
 assert.ok(Number.isNaN(c.parseClockJumpValue('')));
 c.live=false;assert.equal(c.clockJumpValue(103),'2000-01-01T14:01:43','demo times match the demo clock');
 assert.equal(c.parseClockJumpValue('2000-01-01T14:01:43'),103);
 const calls=[],j={span:600,start:0,playbackRunning:false,pausePlayback(){},setRulerPosition:x=>calls.push(x)};vm.createContext(j);vm.runInContext(fn('jumpToTime'),j);
 j.jumpToTime(t);assert.equal(j.start,t-300,'centred');assert.deepEqual(calls,[t],'cue and playhead move there');
});

test('message hover tooltips are drawn by the page in readable type',()=>{
 assert.match(html,/<div id="messageTooltip" class="message-tooltip" role="tooltip" hidden><\/div>/);
 assert.match(html,/\.message-tooltip\{[^}]*font-size:18px/);
 assert.doesNotMatch(app,/\bb\.title=group\.length|clip\.title=title/,'clips no longer set the native title');
 assert.match(app,/b\.dataset\.tip=group\.length>1\?/);assert.match(app,/if\(clip\.dataset\.tip!==title\) clip\.dataset\.tip=title;/);
 assert.match(app,/messageTooltipObserver\.observe\(clip,\{attributes:true,attributeFilter:\['data-tip'\]\}\)/,'an open tooltip follows live text changes');
 assert.match(app,/for\(const type of \['pointerdown','wheel','keydown'\]\)document\.addEventListener\(type,hideMessageTooltip/);
});

test('button tooltips use the large page tooltip instead of the browser one',()=>{
 assert.match(html,/<div id="titleTooltip" class="message-tooltip title-tooltip" role="tooltip" hidden><\/div>/);
 const sandbox=(attrs)=>{
  const tip={hidden:true,style:{},offsetWidth:100,offsetHeight:30,parentNode:null,textContent:'',classList:new Set()};tip.classList.remove=tip.classList.delete;
  const body={appendChild(n){n.parentNode=body;}};
  const el={attrs:{...attrs},isConnected:true,hasAttribute(n){return n in this.attrs},getAttribute(n){return this.attrs[n]??null},setAttribute(n,v){this.attrs[n]=String(v)},removeAttribute(n){delete this.attrs[n]},closest(sel){return sel==='[title]'&&this.hasAttribute('title')||sel==='[data-tooltip-title]'&&this.hasAttribute('data-tooltip-title')?this:null},contains(n){return n===this},getBoundingClientRect:()=>({left:50,top:50,width:20,bottom:70})};
  const handlers={},timers=[],observed=[];
  const ctx={tooltipsEnabled:true,tooltipFade:true,TOOLTIP_MOVE_SLOP:4,$:id=>id==='titleTooltip'?tip:null,window:{innerWidth:800,innerHeight:600},document:{body,addEventListener(t,f){(handlers[t]??=[]).push(f)}},Math,
   setTimeout:f=>{timers.push(f);return timers.length},clearTimeout(){},
   MutationObserver:class{constructor(f){this.f=f}observe(n){observed.push(this)}disconnect(){}}};
  vm.createContext(ctx);
  const start=app.indexOf("let titleTooltipElement="),end=app.indexOf('\n',app.indexOf("for(const type of ['pointerdown','wheel','keydown','scroll'])"));
  vm.runInContext(app.slice(start,end),ctx);
  return {ctx,tip,el,handlers,timers,observed};
 };
 const t=sandbox({title:'Play · Space'});
 t.handlers.pointerover[0]({pointerType:'mouse',target:t.el,clientX:0,clientY:0});
 assert.equal(t.el.hasAttribute('title'),false,'the browser tooltip is held back');
 t.timers[0]();assert.equal(t.tip.hidden,false);assert.equal(t.tip.textContent,'Play · Space');
 t.el.setAttribute('title','Pause · Space');t.observed[0].f();
 assert.equal(t.el.hasAttribute('title'),false);assert.equal(t.tip.textContent,'Pause · Space','title changes while shown follow through');
 const move=(x,y)=>t.handlers.pointermove[0]({pointerType:'mouse',clientX:x,clientY:y});
 move(2,2);assert.equal(t.tip.hidden,false,'a small jitter keeps it');
 move(30,10);assert.equal(t.tip.hidden,true,'moving the mouse hides it');assert.equal(t.el.hasAttribute('title'),false,'without bringing back the browser tooltip');
 t.timers.at(-1)();assert.equal(t.tip.hidden,false,'resting again shows it');
 t.handlers.pointerout[0]({target:t.el,relatedTarget:null});
 assert.equal(t.tip.hidden,true);assert.equal(t.el.getAttribute('title'),'Pause · Space','the title is put back');assert.equal(t.el.hasAttribute('data-tooltip-title'),false);
 const off=sandbox({title:'Play'});off.ctx.tooltipsEnabled=false;off.handlers.pointerover[0]({pointerType:'mouse',target:off.el,clientX:0,clientY:0});off.timers[0]();
 assert.equal(off.tip.hidden,true,'turned off, no tooltip');assert.equal(off.el.hasAttribute('title'),false,'nor the browser one');
 const touch=sandbox({title:'Play'});touch.handlers.pointerover[0]({pointerType:'touch',target:touch.el});assert.equal(touch.el.getAttribute('title'),'Play','touch is left alone');
});
