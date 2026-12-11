// Favourite contacts: the radio keeps them when it replaces old contacts to make room for new ones. A chat's heading
// star and its menu set it, the side panel marks it, and the repeater page has its own star.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8'),repeater=fs.readFileSync(__dirname+'/repeater-admin.js','utf8');
const between=(a,b)=>{const from=app.indexOf(a),to=app.indexOf(b,from);assert.ok(from>=0 && to>from,`${a} … ${b}`);return app.slice(from,to);};

function button(){return {hidden:false,title:'',attrs:{},setAttribute(k,v){this.attrs[k]=v;}};}
function favourites({live=true,contacts,open=3,action}={}){
  const els={chatFavourite:button()},calls=[];
  const ctx={Date,Map,live,contacts,els,calls,$:id=>els[id],channel:()=>open,renderChatSide(){calls.push('side');},
    loadSideDevices(force){calls.push(['devices',force]);},refresh(){calls.push('refresh');},contactsSignature:'x',
    action:action||(async(op,fields)=>{calls.push([op,fields]);return {};})};
  vm.createContext(ctx);
  vm.runInContext(between('const favouritePending=new Map();','// The index of the first message received after the read mark')+';this.api={canFavourite,contactIsFavourite,setContactFavourite,renderChatFavourite,favouritePending};',ctx);
  return ctx;
}

test('the heading has a star beside the mute bell, and the chat menu can add or remove a favourite',()=>{
  assert.match(html,/<h1 id="chatTitle"><\/h1><button id="chatFavourite" class="icon-button" type="button" aria-pressed="false" aria-label="[^"]+" title="[^"]+" hidden><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path [^>]+\/><\/svg><\/button><button id="chatMute"/);
  assert.match(html,/<button id="chatRowMenuFavourite" type="button" hidden>Add to favourites<\/button><button id="chatRowMenuHistory"/);
  assert.match(html,/#chatFavourite:not\(\[hidden\]\)\+#chatMute\{margin-left:0\}/,'the pair sits at the right together');
  assert.match(app,/renderChatMute\(\);renderChatFavourite\(\);/,'redrawn with the chat');
  assert.match(app,/\$\('chatRowMenuFavourite'\)\.onclick=\(\)=>runChatRowMenu\(target=>setContactFavourite\(target,!contactIsFavourite\(target\.id\)\)\);/);
  assert.match(app,/const favourite=target\.kind!=='channel' && canFavourite\(target\.id\);\n  \$\('chatRowMenuFavourite'\)\.hidden=!favourite;/);
});

test('only a contact on a connected radio can be a favourite, and the star says which it is',()=>{
  const contacts=new Map([[3,{kind:'dm',favourite:false}],[4,{kind:'room',favourite:true}],[5,{kind:'dm',onRadio:false}]]);
  const ctx=favourites({contacts}),{canFavourite,contactIsFavourite,renderChatFavourite}=ctx.api;
  assert.deepEqual([3,4,5,9].map(canFavourite),[true,true,false,false],'not a contact only kept for its history, nor a channel');
  assert.deepEqual([3,4].map(contactIsFavourite),[false,true]);
  renderChatFavourite();
  const star=ctx.els.chatFavourite;
  assert.equal(star.hidden,false);assert.equal(star.attrs['aria-pressed'],'false');assert.match(star.title,/^Add to favourites, so the radio keeps this contact/);
  ctx.channel=()=>4;renderChatFavourite();
  assert.equal(star.attrs['aria-pressed'],'true');assert.match(star.title,/^Favourite: the radio keeps this contact/);
  ctx.channel=()=>5;renderChatFavourite();assert.equal(star.hidden,true);
  const demo=favourites({live:false,contacts});demo.api.renderChatFavourite();
  assert.equal(demo.els.chatFavourite.hidden,true,'not in the demo');
});

test('the star changes at once, asks the radio by chat, and goes back if the radio refuses',async()=>{
  const contacts=new Map([[3,{kind:'dm',favourite:false}]]);
  const ctx=favourites({contacts}),{setContactFavourite,contactIsFavourite}=ctx.api;
  await setContactFavourite({id:3,name:'Ann'},true);
  assert.equal(JSON.stringify(ctx.calls.find(c=>c[0]==='contact-favourite')),JSON.stringify(['contact-favourite',{destination:3,favourite:true}]));
  assert.equal(contactIsFavourite(3),true,'before the radio answers');
  assert.equal(ctx.contactsSignature,'','Settings → Contacts is redrawn');
  assert.ok(ctx.calls.some(c=>c[0]==='devices' && c[1]===true) && ctx.calls.includes('refresh'));
  contacts.get(3).favourite=true;assert.equal(contactIsFavourite(3),true);
  assert.equal(ctx.api.favouritePending.size,0,'forgotten once the radio agrees');
  const refused=favourites({contacts:new Map([[3,{kind:'dm',favourite:false}]]),action:async()=>{throw Error('Contact unavailable');}});
  await assert.rejects(refused.api.setContactFavourite({id:3,name:'Ann'},true),/Contact unavailable/);
  assert.equal(refused.api.contactIsFavourite(3),false);
  const stale=favourites({contacts:new Map([[3,{kind:'dm',favourite:false}]])});
  stale.api.favouritePending.set(3,{on:true,until:Date.now()-1});
  assert.equal(stale.api.contactIsFavourite(3),false,'a radio that never answers leaves it as it was');
});

test('favourites are starred in the chat list, and the repeater page has its own star',()=>{
  assert.match(app,/if\(favourite\)top\.append\(favouriteIcon\(\)\);\n  if\(muted\)top\.append\(mutedIcon\(\)\);/);
  assert.match(app,/favourite:entry\.kind!=='channel'&&contactIsFavourite\(entry\.id\)/,'chats');
  assert.match(app,/freshness:sideDeviceFreshness\(d\.lastAdvert\),favourite:d\.favourite===true,/,'repeaters');
  assert.match(app,/favourite:chattable\?contactIsFavourite\(d\.id\):d\.favourite===true,/,'companions and rooms');
  assert.match(repeater,/run\('contact-favourite',\{favourite:on\}/);
  assert.match(repeater,/const head=h\('div',\{class:'repeater-head'\},refs\.title,refs\.favourite,/);
  assert.match(repeater,/const on=data\?\.favourite===true,shown=!!data\?\.connected && !!data\?\.onRadio;/);
  assert.match(repeater,/if\(refs\.favouriteWas!==undefined && refs\.favouriteWas!==on && typeof loadSideDevices==='function'\)loadSideDevices\(true\);/,'the list follows');
});
