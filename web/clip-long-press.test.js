const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
function harness(group=1,messageGestures='standard'){
 const start=source.indexOf('      let longPressTimer=');
 const end=source.indexOf('\n      }\n      orderedClips.push(b);',start);
 assert.ok(start>=0&&end>start);
 let now=0,id=0;const timers=new Map(),handlers={},actions=[],message=[1,2,'A','hello',3];
 const b={renderedMessage:message,visibleMessages:Array(group).fill(message),addEventListener:(name,fn)=>handlers[name]=fn};
 const setTimeout=(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},clearTimeout=id=>timers.delete(id);
 const zoom={open:false};
 const ctx={b,window:{setTimeout},clearTimeout,messageGestures,$:id=>id==='messageZoomDialog'?zoom:null,openMessageZoom:m=>{zoom.open=true;actions.push(['zoom',m]);},showMessageActionsBubble:(m,anchor)=>actions.push(['bubble',m,anchor]),selectTimelineMessage:m=>actions.push(['select',m])};
 vm.runInNewContext(source.slice(start,end),ctx);
 return {b,actions,emit:(type,props={})=>handlers[type]?.({button:0,pointerId:1,pointerType:'mouse',clientX:10,clientY:10,preventDefault(){},...props}),advance(ms){now+=ms;for(const [key,t] of [...timers])if(t.at<=now){timers.delete(key);t.fn()}}};
}
test('mouse and touch holds enlarge the message once and suppress the following click',()=>{
 for(const pointerType of ['mouse','touch']){const h=harness();h.emit('pointerdown',{pointerType});h.advance(550);assert.equal(h.actions.length,1);assert.equal(h.actions[0][0],'zoom');h.emit('pointerup',{pointerType});h.b.onclick();h.advance(300);assert.equal(h.actions.length,1)}
});

test('movement, release, cancellation and leaving cancel pending holds',()=>{
 for(const pointerType of ['mouse','touch']) for(const type of ['pointermove','pointerup','pointercancel','pointerleave']){const h=harness();h.emit('pointerdown',{pointerType});h.emit(type,{pointerType,clientX:type==='pointermove'?30:10});h.advance(600);assert.equal(h.actions.length,0,`${pointerType} ${type}`)}
});
test('single clicks select and double clicks open the actions bubble, grouped or not',()=>{
 let h=harness();h.b.onclick();h.advance(280);assert.equal(h.actions[0][0],'select');
 for(const group of [1,2]){h=harness(group);h.b.onclick();h.b.onclick();assert.deepEqual(h.actions.map(a=>a[0]),['bubble']);h.advance(300);assert.equal(h.actions.length,1);}
 h=harness();h.emit('dblclick');assert.deepEqual(h.actions.map(a=>a[0]),['bubble']);
});
test('the swap setting makes a hold open the actions and a double click enlarge, once',()=>{
 for(const pointerType of ['mouse','touch']){const h=harness(1,'swap');h.emit('pointerdown',{pointerType});h.advance(550);assert.deepEqual(h.actions.map(a=>a[0]),['bubble']);h.emit('pointerup',{pointerType});h.b.onclick();h.advance(300);assert.equal(h.actions.length,1,'the click after a hold is ignored');}
 let h=harness(1,'swap');h.b.onclick();h.b.onclick();h.emit('dblclick');assert.deepEqual(h.actions.map(a=>a[0]),['zoom'],'the timed double click and dblclick open it once');
 h.advance(300);assert.equal(h.actions.length,1);
 h=harness(1,'swap');h.b.onclick();h.advance(280);assert.deepEqual(h.actions.map(a=>a[0]),['select'],'a single click still selects');
});
test('the gesture setting is saved and offered in Settings',()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 assert.match(html,/<input id="swapMessageGestures" type="checkbox"> Swap click and hold with double click on messages<\/label>/);
 assert.match(source,/\$\('swapMessageGestures'\)\.checked=messageGestures==='swap';/);
 assert.match(source,/messageGestures=\$\('swapMessageGestures'\)\.checked\?'swap':'standard';/);
 assert.match(source,/messageGestures=localStorage\.getItem\('messageGestures'\)==='swap'\?'swap':'standard';/);
 assert.match(source,/localStorage\.setItem\('messageGestures',messageGestures\)/);
});
