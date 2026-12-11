const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');

// A tiny element tree: enough of append/prepend and the sibling getters for the clock placement code.
function tree(id){
 const el={id,parentElement:null,isConnected:true,offsetWidth:120,children:[],dataset:{},style:{setProperty(k,v){this[k]=v;}},
  get firstElementChild(){return this.children[0]||null;},get lastElementChild(){return this.children.at(-1)||null;},
  get nextElementSibling(){const s=this.parentElement?.children;return s?s[s.indexOf(this)+1]||null:null;},
  get previousElementSibling(){const s=this.parentElement?.children;return s?s[s.indexOf(this)-1]||null:null;},
  detach(){if(this.parentElement){const s=this.parentElement.children;s.splice(s.indexOf(this),1);}this.parentElement=null;},
  append(...cs){for(const c of cs){c.detach();c.parentElement=this;this.children.push(c);}},
  prepend(...cs){for(const c of cs.reverse()){c.detach();c.parentElement=this;this.children.unshift(c);}},
  remove(){this.isConnected=false;this.detach();},
  getBoundingClientRect:()=>({left:0,top:0,right:id==='host'?200:1000}),querySelector:()=>null};
 return el;
}
test('playhead clock moves to the ruler only when enabled and the toolbar is collapsed',()=>{
 const code=app.slice(app.indexOf('let rulerPlayheadClock=false;'),app.indexOf('let actionBubbleMessage='));
 const node=tree;
 const transport=tree('transport'),clock=tree('playheadClock'),home=tree('previousMessage'),speed=tree('playbackSpeed'),host=tree('host');transport.append(clock,home,speed);
 const classes=new Set(),values=new Map(),timeline=node('timeline'),board=node('board');
 board.clientWidth=1000;board.clientLeft=0;board.clientTop=0;const ruler={offsetHeight:44};board.querySelector=sel=>sel==='.row:first-child'?ruler:null;
 const ctx={localStorage:{getItem:k=>values.get(k)??null},$:id=>({playheadClock:clock,previousMessage:home,playbackSpeed:speed,timeline,board})[id],element:(t,x,c)=>tree(c),window:{addEventListener(){}},
  document:{body:{classList:{contains:c=>classes.has(c),toggle:(c,on)=>on?classes.add(c):classes.delete(c)}}}};
 vm.createContext(ctx);vm.runInContext(code+';this.set=v=>rulerPlayheadClock=v;',ctx);
 classes.add('toolbar-collapsed');ctx.syncRulerPlayheadClock(host);assert.equal(clock.parentElement,transport,'off by default');
 ctx.set(true);ctx.syncRulerPlayheadClock(host);assert.equal(clock.parentElement.id,'ruler-clock-slot');assert.equal(timeline.lastElementChild,clock.parentElement);assert.equal(clock.parentElement.style.left,'500px','centred over the visible board');assert.equal(clock.parentElement.style.top,'22px','vertically centred on the ruler');assert.ok(classes.has('ruler-playhead-clock'));
 classes.delete('toolbar-collapsed');ctx.syncRulerPlayheadClock(host);assert.equal(clock.parentElement,transport);assert.deepEqual(transport.children.map(c=>c.id),['playheadClock','previousMessage','playbackSpeed'],'back beside the play buttons');assert.ok(!classes.has('ruler-playhead-clock'));
 values.set('rulerPlayheadClock','on');const ctx2={...ctx};vm.createContext(ctx2);vm.runInContext(code,ctx2);assert.equal(vm.runInContext('rulerPlayheadClock',ctx2),true,'restores the saved choice');
});

test('ruler clock option is in the Timeline settings and keeps clock styles on the ruler',()=>{
 assert.match(html,/data-settings-page="timeline"[\s\S]*?id="rulerPlayheadClock" type="checkbox"/);
 assert.match(html,/\.ruler-clock-slot\{position:absolute;left:50%[^}]*translate\(-50%,-50%\) scale\(var\(--ruler-clock-scale/);
 assert.match(html,/html :is\(#controls,\.ruler-clock-slot\) #playheadClock#playheadClock\[data-clock-style="led"\]/);
 assert.match(app,/localStorage\.setItem\('rulerPlayheadClock'/);
 const sync=app.slice(app.indexOf('function syncCollapseControlPlacement('),app.indexOf('let rulerPlayheadClock=false;'));assert.match(sync,/syncRulerPlayheadClock\(host\)/);
});

test('the toolbar clock sits left or right of the play buttons, and the choice is saved',()=>{
 const code=app.slice(app.indexOf('let rulerPlayheadClock=false;'),app.indexOf('function syncRulerPlayheadClock('));
 const transport=tree('transport'),speed=tree('playbackSpeed'),clock=tree('playheadClock'),keys=['playToggle','previousMessage','nextMessage','stopPlayback','latest'].map(tree);
 transport.append(clock,...keys,speed);
 const values=new Map([['playheadClockSide','right']]);
 const ctx={localStorage:{getItem:k=>values.get(k)??null},$:id=>({playheadClock:clock,previousMessage:keys[1],playbackSpeed:speed})[id]};
 vm.createContext(ctx);vm.runInContext(code+';this.side=v=>playheadClockSide=v;',ctx);
 assert.equal(vm.runInContext('playheadClockSide',ctx),'right','restores the saved side');
 ctx.placePlayheadClockHome();
 assert.deepEqual(transport.children.map(c=>c.id),['playToggle','previousMessage','nextMessage','stopPlayback','latest','playheadClock','playbackSpeed']);
 ctx.side('left');ctx.placePlayheadClockHome();
 assert.deepEqual(transport.children.map(c=>c.id),['playheadClock','playToggle','previousMessage','nextMessage','stopPlayback','latest','playbackSpeed'],'speed stays on the right');
 assert.equal(transport.dataset.clockSide,'left');
 assert.match(html,/data-settings-page="clocks"[\s\S]*?<select id="playheadClockSide"><option value="left">Left of the play buttons<\/option><option value="right">Right of the play buttons<\/option><\/select>/);
 assert.match(app,/localStorage\.setItem\('playheadClockSide',playheadClockSide\)/);
});
