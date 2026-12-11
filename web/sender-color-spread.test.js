// Sender bubble colours: names that differ by a letter look different, names keep their colour, and your own
// bubbles can have a colour of their own (Settings → Appearance → Your bubble colour).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const slice=app.slice(app.indexOf('function readableInk('),app.indexOf('function trackKey('));
function storage(entries={}){const m=new Map(Object.entries(entries));return {m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};}
function load(localStorage){const ctx=localStorage?{localStorage}:{};vm.createContext(ctx);vm.runInContext(slice+';this.api={senderColor,setSenderBubbleColor,hslRgb,colorLab,set own(v){ownBubbleColor=v}};',ctx);return ctx.api;}
const distance=(api,a,b)=>{const x=api.colorLab(api.hslRgb(...a)),y=api.colorLab(api.hslRgb(...b));return Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2]);};

test('senders shown together get colours that look different, even with near-identical names',()=>{
 for(const names of [Array.from({length:16},(_,i)=>`Node${i}`),['Dave','Davf','Dan','Dana','Sam','Sami','Tom','Tim','Tam','Ben','Ken','Jen']]){
  const api=load(),colors=names.map(n=>api.senderColor(n));
  for(let i=0;i<colors.length;i++)for(let j=i+1;j<colors.length;j++)
   assert.ok(distance(api,colors[i],colors[j])>=12,`${names[i]} and ${names[j]} look alike`);
 }
});

test('a name keeps its colour, across reloads too',()=>{
 const saved=storage(),first=load(saved);
 const alice=first.senderColor('Alice');first.senderColor('Bob');
 assert.deepEqual(first.senderColor('Alice'),alice);
 const again=load(saved);again.senderColor('Zed');
 assert.deepEqual([...again.senderColor('Alice')],[...alice],'a new name seen first does not move a saved one');
 assert.ok(JSON.parse(saved.getItem('farscape.sender-colors.v1')).Alice);
});

test('a name seen alone gets its hash colour, the same in every browser',()=>{
 assert.deepEqual([...load().senderColor('Alice')],[...load(storage()).senderColor('Alice')]);
});

test('your bubble colour colours your messages in every kind of conversation, and only yours',()=>{
 const api=load(),v={},style={setProperty:(k,x)=>v[k]=x,removeProperty:k=>delete v[k]};
 api.own='#ffff00';
 for(const kind of ['channel','dm','room']){
  api.setSenderBubbleColor(style,kind,[1,0,'Me','',0,'Sent',null,true],'c');
  assert.equal(v['--bubble-color'],'#ffff00',kind);assert.equal(v['--bubble-ink'],'#111',kind);
  api.setSenderBubbleColor(style,kind,[1,0,'Alice','',0,'',null,false],'c');
  assert.notEqual(v['--bubble-color'],'#ffff00',`${kind}: others keep their own`);
 }
 api.own='';api.setSenderBubbleColor(style,'dm',[1,0,'Me','',0,'Sent',null,true],'c');
 assert.match(v['--bubble-color'],/^hsl\(/,'automatic again');
});

test('Appearance settings offer your bubble colour with a way back to automatic',()=>{
 assert.match(html,/<input id="ownBubbleColor" type="color"/);
 assert.match(html,/<button id="ownBubbleColorReset" type="button">Automatic<\/button>/);
 assert.match(app,/PROFILE_KEYS=[\s\S]*?SENDER_COLOR_STORAGE,OWN_BUBBLE_COLOR_STORAGE,'farscape\.recent-colors\.v1'[,\]]/);
});
