// Packet dots: under a compose box, one dot for each message a long text will go out as. Once sent, each dot fades
// away as its part has gone out.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function element(tagName='DIV'){
  const el={tagName,children:[],dataset:{},style:{},hidden:false,title:'',parentElement:null,offsetLeft:10,offsetTop:20,offsetWidth:300,offsetHeight:40,
    classes:new Set(),setAttribute(){},
    append(...kids){for(const k of kids){k.parentElement=el;el.children.push(k);}},
    replaceChildren(...kids){el.children=[];el.append(...kids);},
    querySelector(sel){return sel==='.sent'?el.children.find(c=>c.classes.has('sent'))||null:null;}};
  el.classList={add:c=>el.classes.add(c),contains:c=>el.classes.has(c),toggle:(c,on)=>on?el.classes.add(c):el.classes.delete(c)};
  Object.defineProperty(el,'className',{set:v=>{el.classes=new Set(String(v).split(' ').filter(Boolean));}});
  return el;
}
function load(){
  const timers=[];
  const ctx={TextEncoder,document:{createElement:tag=>element(tag.toUpperCase())},requestAnimationFrame:fn=>fn(),trackKind:()=>'channel',
    setTimeout:fn=>{timers.push(fn);return timers.length;},timers,action:async()=>{}};
  vm.createContext(ctx);
  vm.runInContext(js.slice(js.indexOf('let byteLimits ='),js.indexOf('const appearanceThemes='))+';this.set=v=>byteLimits=v;this.api={showPacketDots,packetDotsSending,packetDotsSpace,sendMessageParts,splitPartGap:()=>0};',ctx);
  ctx.set({dm:160,room:151,channel:20});
  return ctx;
}
const words=n=>Array.from({length:n},(_,i)=>`word${i}`).join(' ');
const dots=box=>box.children.find(c=>c.classes.has('packet-dots'));

test('a message that fits shows no dots; a longer one shows one per part',()=>{
  const {api}=load(),box=element();
  api.showPacketDots(box,0,'short');assert.equal(dots(box),undefined,'nothing added while it fits');
  api.showPacketDots(box,0,words(8));const row=dots(box);
  assert.equal(row.hidden,false);assert.equal(row.children.length,3,'three parts of up to 20 bytes');
  assert.equal(api.packetDotsSpace(box),16);
  api.showPacketDots(box,0,'short again');assert.equal(row.hidden,true);assert.equal(api.packetDotsSpace(box),0);
});
test('under the bottom composer the dots sit below the text area, and its form makes room for them',()=>{
  const {api}=load(),form=element('FORM'),draft=element('TEXTAREA');form.append(draft);
  api.showPacketDots(draft,0,words(8));const row=dots(form);
  assert.equal(row.children.length,3);assert.ok(form.classes.has('has-packet-dots'));
  assert.deepEqual({...row.style},{left:'10px',width:'300px',top:'62px'});
  api.showPacketDots(draft,0,'');assert.ok(!form.classes.has('has-packet-dots'));
});
test('each dot fades as its part is sent, then the dots follow the box again',async()=>{
  const ctx=load(),{api}=ctx,box=element(),text=words(8);
  let typed='';const sent=api.packetDotsSending(box,0,text,()=>({destination:0,text:typed}));
  const row=dots(box);assert.equal(row.children.length,3);
  api.showPacketDots(box,0,'');assert.equal(row.hidden,false,'clearing the box while sending keeps the dots');
  const states=[];ctx.action=async()=>{states.push(row.children.map(d=>d.classes.has('sent')?'○':'●').join(''));};
  // Run the parts without the five-second gaps.
  const parts=api.sendMessageParts(0,text,null,sent);for(let i=0;i<10;i++){await null;while(ctx.timers.length)ctx.timers.shift()();}
  assert.equal(await parts,3);
  assert.deepEqual(states,['●●●','○●●','○○●'],'a part’s dot goes once that part has gone out');
  assert.deepEqual(row.children.map(d=>d.classes.has('sent')),[true,true,true]);
  sent.done();assert.equal(row.hidden,false,'the last dot fades before the row changes');
  ctx.timers.shift()();assert.equal(row.hidden,true,'then the empty box shows none');
});
test('a newer send keeps its dots when an older one finishes',()=>{
  const ctx=load(),{api}=ctx,box=element();
  const first=api.packetDotsSending(box,0,words(8),()=>({destination:0,text:''}));
  const second=api.packetDotsSending(box,0,words(12),()=>({destination:0,text:''}));
  first.done();ctx.timers.shift()();
  assert.equal(dots(box).hidden,false);assert.equal(dots(box).children.length,4);
  first(1,3);assert.ok(!dots(box).children[0].classes.has('sent'),'the older send no longer marks dots');
  second(1,4);assert.ok(dots(box).children[0].classes.has('sent'));
});
test('all three composers show dots and pass them to the send',()=>{
  assert.match(js,/function markMessageLength\(box,destination,text\)\{[^}]*\n[^}]*\n  showPacketDots\(box,destination,text\);/);
  assert.equal(js.match(/const dots=(?:live\?)?packetDotsSending\(/g).length,3);
  assert.equal(js.match(/,dots\);/g).length,3);
  assert.match(html,/\.packet-dots i\.sent\{opacity:0;/);
  assert.match(html,/#composer\.has-packet-dots\{padding-bottom:11px\}/);
});
