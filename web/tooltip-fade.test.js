// A control's tooltip fades out after five seconds and stays away while the mouse rests; moving off and resting again
// brings it back. Message tooltips are not affected.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');

function sandbox(){
 const classes=new Set(),tip={hidden:true,style:{},offsetWidth:100,offsetHeight:30,parentNode:null,textContent:'',classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)}};
 const body={appendChild(n){n.parentNode=body;}};
 const el={attrs:{title:'Play · Space'},isConnected:true,hasAttribute(n){return n in this.attrs},getAttribute(n){return this.attrs[n]??null},setAttribute(n,v){this.attrs[n]=String(v)},removeAttribute(n){delete this.attrs[n]},
  closest(sel){return sel==='[title]'&&this.hasAttribute('title')||sel==='[data-tooltip-title]'&&this.hasAttribute('data-tooltip-title')?this:null},contains(n){return n===this},getBoundingClientRect:()=>({left:0,right:40,top:0,bottom:20,width:40,height:20})};
 const handlers={};let timers=new Map(),next=1;
 const ctx={tooltipsEnabled:true,tooltipFade:true,TOOLTIP_MOVE_SLOP:4,$:id=>id==='titleTooltip'?tip:null,window:{innerWidth:800,innerHeight:600},document:{body,addEventListener(t,f){(handlers[t]??=[]).push(f)}},Math,
  setTimeout:(f,ms)=>{timers.set(next,{f,ms});return next++},clearTimeout:id=>timers.delete(id),
  MutationObserver:class{observe(){}disconnect(){}}};
 vm.createContext(ctx);
 const start=app.indexOf("let titleTooltipElement="),end=app.indexOf('\n',app.indexOf("for(const type of ['pointerdown','wheel','keydown','scroll'])"));
 vm.runInContext(app.slice(start,end),ctx);
 // Runs the pending timer with this delay.
 const run=ms=>{const [id,t]=[...timers].find(([,t])=>t.ms===ms)||[];assert.ok(t,`a ${ms} ms timer is pending`);timers.delete(id);t.f();};
 const move=(x,y)=>handlers.pointermove[0]({pointerType:'mouse',clientX:x,clientY:y});
 handlers.pointerover[0]({pointerType:'mouse',target:el,clientX:0,clientY:0});
 return {tip,run,move,pending:ms=>[...timers.values()].some(t=>t.ms===ms),classes};
}

test('a control tooltip fades out after five seconds and stays away while the mouse rests',()=>{
 const t=sandbox();
 t.run(450);assert.equal(t.tip.hidden,false);
 t.run(5000);assert.ok(t.classes.has('fading'),'fades');assert.equal(t.tip.hidden,false,'still there while it fades');
 t.run(400);assert.equal(t.tip.hidden,true);assert.ok(!t.classes.has('fading'));
 t.move(2,1);assert.equal(t.pending(450),false,'a jitter does not bring it back');
 t.move(40,10);t.run(450);assert.equal(t.tip.hidden,false,'moving and resting again does');
 assert.ok(t.pending(5000),'and it fades again in its turn');
});

test('moving off before it fades starts its time again',()=>{
 const t=sandbox();
 t.run(450);t.move(40,10);assert.equal(t.pending(5000),false,'hidden while moving');
 t.run(450);assert.ok(t.pending(5000));
});

test('the fade is a short opacity transition, none with reduced motion',()=>{
 assert.match(html,/#titleTooltip\{transition:opacity \.4s ease\}\n#titleTooltip\.fading\{opacity:0\}/);
 assert.match(html,/@media\(prefers-reduced-motion:reduce\)\{#titleTooltip\{transition:none\}\}/);
 assert.doesNotMatch(app.slice(app.indexOf('function showMessageTooltip('),app.indexOf('function hideMessageTooltip(')),/Fade/,'message tooltips stay while the mouse rests');
});
