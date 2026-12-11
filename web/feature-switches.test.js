// Settings: the large bubble only option, and an on/off switch for each newer feature.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const picker=fs.readFileSync(__dirname+'/color-picker.js','utf8');
const SWITCHES={largeBubblesOnly:false,distinctSenderColors:true,pageColorPicker:true,tooltipFade:true,jumpZoom:false,smallMeridiem:true,headerClockSeconds:false,headerClockPhones:false,chatBubbleColors:false,chatTrackBackground:false,chatArrivalAnimation:true,chatSideGlow:true};

test('every switch has a checkbox with its default, is wired, and travels in profiles',()=>{
 for(const [id,on] of Object.entries(SWITCHES)){
  assert.match(html,new RegExp(`<input id="${id}" type="checkbox"${on?' checked':''}>`),id);
  assert.ok(app.includes(`['${id}','${id}']`),`${id} is wired`);
  assert.ok(app.includes(`'${id}',`)&&/PROFILE_KEYS=[\s\S]*?\];/.exec(app)[0].includes(`'${id}'`),`${id} is in profiles`);
 }
 assert.match(html,/<input id="rulerDayNight" type="checkbox">/,'day and night already had one');
});

function composer(largeBubblesOnly){
 const calls=[];
 const ctx={largeBubblesOnly,activeChannel:3,openMessageZoomCompose:id=>calls.push(['compose',id]),openMessageZoom:m=>calls.push(['zoom',m[1]]),openMessageZoomReply:()=>calls.push(['reply']),
  $:()=>{throw new Error('the small bubble was used')}};
 const start=app.indexOf('function openTimelineComposer(');let depth=0,i=app.indexOf('{',start);
 for(;i<app.length;i++){if(app[i]==='{')depth++;else if(app[i]==='}'&&--depth===0)break;}
 vm.createContext(ctx);vm.runInContext(app.slice(start,i+1),ctx);
 return {ctx,calls};
}
test('with the large bubble only, writing and Reply open the large bubble',()=>{
 const t=composer(true);
 t.ctx.openTimelineComposer(7,{clientX:1,clientY:1});
 t.ctx.openTimelineComposer(7,{clientX:1,clientY:1},{text:'@[Sam] ',draftKey:'k',message:[7,1234,'Sam','hi']});
 assert.deepEqual(t.calls,[['compose',7],['zoom',1234],['reply']]);
 assert.throws(()=>composer(false).ctx.openTimelineComposer(7,{clientX:1,clientY:1}),/small bubble/,'off, the small bubble opens as before');
 assert.match(app,/openTimelineComposer\(state\.channel,point\);\n\s*\/\/[^\n]*\n\s*if\(largeBubblesOnly\)zoomOpenedByPress=true;/,'a hold keeps the large bubble open when the finger lifts');
});

test('sender colours: off, a name has its plain hash colour and nothing is saved',()=>{
 const saved=new Map(),localStorage={getItem:k=>k==='distinctSenderColors'?'off':saved.get(k)??null,setItem:(k,v)=>saved.set(k,v)};
 const ctx={localStorage};vm.createContext(ctx);
 vm.runInContext(app.slice(app.indexOf('function readableInk('),app.indexOf('function trackKey('))+';this.api={senderColor,senderCandidate};',ctx);
 assert.deepEqual([...ctx.api.senderColor('Node1')],[...ctx.api.senderCandidate('Node1',0)]);
 assert.equal(saved.size,0);
});

test("the colour picker steps aside when switched off",()=>{
 const listeners=[],store={pageColorPicker:'off'};
 const ctx={document:{addEventListener:(t,f)=>listeners.push(f)},localStorage:{getItem:k=>store[k]??null}};ctx.globalThis=ctx;
 vm.createContext(ctx);vm.runInContext(picker,ctx);
 let prevented=false;listeners[0]({target:{tagName:'INPUT',type:'color'},preventDefault(){prevented=true;}});
 assert.equal(prevented,false,'the browser picker opens');
});

test('tooltips fade only when the switch is on',()=>{
 assert.match(app,/if\(tip\.hidden&&tooltipFade\)startTitleTooltipFade\(\);/);
 assert.match(app,/tooltipFade=localStorage\.getItem\('tooltipFade'\)!=='off'/);
});

test('every switch exists before the settings page wires it up',()=>{
 // A switch declared after the wiring would stop the page script there (a let is not usable before its line).
 const wiring=app.indexOf('const featureSwitches={');
 for(const name of ['largeBubblesOnly','jumpZoom','smallMeridiem','headerClockSeconds','headerClockPhones','tooltipFade','distinctSenderColors']){
  const declared=new RegExp(`let [^;]*\\b${name}=`).exec(app);
  assert.ok(declared&&declared.index<wiring,`${name} is declared before the wiring`);
 }
});
