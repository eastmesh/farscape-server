// Channel regions: Farscape keeps a region for each channel and sets it on the radio just before the channel's
// messages go out. The palette dialog on the timeline and a chip in Chat's heading both set it.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const between=(a,b)=>{const from=app.indexOf(a),to=app.indexOf(b,from);assert.ok(from>=0 && to>from,`${a} … ${b}`);return app.slice(from,to);};

// Just enough of the DOM for the control: elements with children, attributes and a few properties.
function el(tag,text=''){
  return {tag,textContent:text,children:[],hidden:false,disabled:false,value:'',attrs:{},classes:new Set(),
    classList:{toggle(c,on){on?this.owner.classes.add(c):this.owner.classes.delete(c);}},
    append(...k){this.children.push(...k);},replaceChildren(...k){this.children=k;},setAttribute(k,v){this.attrs[k]=v;},focus(){}};
}
function regions({regions=[],support={supported:true,everywhere:true,default:null},open=3,isContact=false,action}={}){
  const els={chatRegion:el('button'),chatRegionText:el('span'),channelRegionClose:el('button'),channelRegionName:el('p'),channelRegionBox:el('div'),channelRegionDialog:{showModal(){this.open=true;},close(){this.open=false;}}};
  const calls=[];
  const element=(tag,text,cls)=>{const e=el(tag,text);e.classList.owner=e;if(cls)e.className=cls;return e;};
  els.chatRegion.classList.owner=els.chatRegion;
  const ctx={els,calls,$:id=>els[id],element,channel:()=>open,live:true,radioReady:true,title:id=>id===3?'#weather':'Alice',
    contacts:new Map(isContact?[[open,{kind:'dm'}]]:[]),channelSlots:new Map([[3,2]]),channelRegions:new Map(regions),regionSupport:support,
    TextEncoder,refresh(){calls.push('refresh');},action:action||(async(op,fields)=>{calls.push([op,fields]);return {};})};
  vm.createContext(ctx);
  vm.runInContext(between('// Channel regions. A region keeps','// Favourite contacts:')+';this.api={regionLabel,regionDescription,renderRegionControl,renderChatRegion,openChannelRegion};',ctx);
  return ctx;
}
const find=(box,tag)=>{const all=[];const walk=e=>{if(e.tag===tag)all.push(e);(e.children||[]).forEach(walk);};walk(box);return all;};

test('the palette dialog and Chat heading have a region control, and the state carries each channel’s region',()=>{
  assert.match(html,/<fieldset id="channelSettingsRegion" class="channel-region" hidden><legend>Region<\/legend><div id="channelSettingsRegionBox"><\/div><\/fieldset>/);
  assert.match(html,/<button id="chatMute"[^]*?<\/button><button id="chatRegion" class="chat-region" type="button" hidden>/,'the chip sits after the mute bell');
  assert.match(html,/<dialog id="channelRegionDialog" aria-labelledby="channelRegionTitle">/);
  assert.match(app,/if\(typeof ch\.region==='string'\)channelRegions\.set\(ch\.id,ch\.region\);/);
  assert.match(app,/renderChatMute\(\);renderChatFavourite\(\);renderChatRegion\(\);/);
  assert.match(app,/if\(kind==='channel'&&channelSlots\.has\(id\)\)renderRegionControl\(\$\('channelSettingsRegionBox'\),id\);/);
});

test('labels name the region, no region, or the radio’s default',()=>{
  const {api}=regions({support:{supported:true,everywhere:true,default:'uk'}});
  assert.equal(api.regionLabel('coast'),'#coast');
  assert.equal(api.regionLabel('*'),'No region');
  assert.equal(api.regionLabel(''),'Default (#uk)');
  assert.match(api.regionDescription(''),/default region, #uk/);
  assert.match(regions().api.regionDescription(''),/has none, so they go everywhere/);
});

test('the control saves a region without its #, no region, or the default',async()=>{
  const ctx=regions({regions:[[3,'coast']]}),box=el('div');
  ctx.api.renderRegionControl(box,3);
  const [select]=find(box,'select'),[name]=find(box,'input'),[save]=find(box,'button');
  assert.equal(select.value,'region');assert.equal(name.value,'#coast');
  assert.equal(find(select,'option').map(o=>o.value).join(),',region,*');
  name.value='  #north  ';await save.onclick();
  assert.equal(JSON.stringify(ctx.calls[0]),JSON.stringify(['channel-region',{channel:3,region:'north'}]));
  assert.equal(ctx.channelRegions.get(3),'north');
  select.value='';await save.onclick();
  assert.equal(JSON.stringify(ctx.calls.at(-2)),JSON.stringify(['channel-region',{channel:3,region:''}]));
  assert.equal(ctx.channelRegions.has(3),false);
  select.value='region';name.value='#';await save.onclick();
  assert.equal(ctx.calls.filter(c=>c[0]==='channel-region').length,2,'an empty name is not sent');
  name.value='x'.repeat(31);await save.onclick();
  assert.equal(ctx.calls.filter(c=>c[0]==='channel-region').length,2,'nor one longer than the radio keeps');
});

test('no region is offered only where the firmware can send that way, and old firmware can’t set one',()=>{
  const box=el('div');regions({support:{supported:true,everywhere:false,default:null}}).api.renderRegionControl(box,3);
  assert.equal(find(box,'option').map(o=>o.value).join(),',region');
  const old=el('div');regions({support:{supported:false,everywhere:false,default:null}}).api.renderRegionControl(old,3);
  assert.equal(find(old,'button')[0].disabled,true);
  assert.equal(find(old,'select')[0].disabled,true);
});

test('a refused save says why and keeps the old region',async()=>{
  const ctx=regions({regions:[[3,'coast']],action:async()=>{throw Error('Radio is not ready');}}),box=el('div');
  ctx.api.renderRegionControl(box,3);
  const [select]=find(box,'select'),[save]=find(box,'button'),status=box.children[1];
  select.value='*';await save.onclick();
  assert.equal(ctx.channelRegions.get(3),'coast');
  assert.match(status.textContent,/Couldn’t save the region: Radio is not ready/);
  assert.equal(save.disabled,false);
});

test('Chat’s chip shows a channel’s region and hides for contacts and old firmware',()=>{
  const ctx=regions({regions:[[3,'coast']]});ctx.api.renderChatRegion();
  assert.equal(ctx.els.chatRegion.hidden,false);assert.equal(ctx.els.chatRegionText.textContent,'#coast');
  assert.match(ctx.els.chatRegion.attrs['aria-label'],/Region: #coast/);
  const dm=regions({isContact:true});dm.api.renderChatRegion();assert.equal(dm.els.chatRegion.hidden,true);
  const old=regions({support:{supported:false,everywhere:false,default:null}});old.api.renderChatRegion();assert.equal(old.els.chatRegion.hidden,true);
  ctx.els.chatRegion.onclick();assert.equal(ctx.els.channelRegionDialog.open,true);assert.equal(ctx.els.channelRegionName.textContent,'#weather');
});

test('Settings → Contacts has the keep-conversations switch',()=>{
  assert.match(html,/<input id="contactsKeepChats" type="checkbox" checked> Keep my conversations on the radio<\/label>/);
  assert.match(app,/await action\('keep-chats',\{on\}\);/);
  assert.match(app,/catch\(err\)\{box\.checked=!on;/,'a refused change flips the box back');
});
