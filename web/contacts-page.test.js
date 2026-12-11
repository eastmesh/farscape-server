// Settings → Contacts: the radio's contacts, the nodes it heard but did not save, and its auto-add rules in words.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function load(now=1_000_000){
  const ctx={Date:{now:()=>now*1000},Math,Number};vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('let contactsData=null'),app.indexOf('function contactButton('))+';this.api={autoAddText,heardAgo,contactDetails};',ctx);
  return ctx.api;
}
test('the page is a settings tab that needs a radio',()=>{
  assert.match(html,/<button type="button" data-settings-tab="contacts" aria-pressed="false" disabled><svg class="settings-tab-icon"[^>]*>.*?<\/svg>Contacts<\/button>/);
  assert.match(html,/data-settings-page="contacts"/);
  assert.match(app,/function hardwareSettingsPage\(page\) \{ return \['radio','device','contacts','advanced'\]\.includes\(page\); \}/);
  for(const id of ['contactsHeardList','contactsList','contactsAddAll','contactsReload','contactsAddKey','contactsAutoAddSettings','contactsSearch','contactsType','contactsSort'])assert.match(html,new RegExp(`id="${id}"`),id);
});
test('auto-add rules are explained, including why heard nodes were not saved',()=>{
  const {autoAddText}=load();
  assert.deepEqual({...autoAddText({manualAdd:false})},{limited:false,text:'The radio adds every radio it hears announcing itself to your contacts.'});
  assert.match(autoAddText({manualAdd:true,autoadd:{config:0b00011,hops:3}}).text,/^The radio only saves companions heard within 3 hops; other nodes/);
  assert.match(autoAddText({manualAdd:true,autoadd:{config:0b10100,hops:0}}).text,/only saves repeaters, sensors;/);
  assert.match(autoAddText({manualAdd:true,autoadd:null}).text,/saves no new contacts by itself/);
  assert.equal(autoAddText({manualAdd:true,autoadd:{config:1,hops:0}}).limited,true);
  assert.equal(autoAddText({}).text,'','unknown before the radio reports');
});
test('each contact says what it is, how it is reached and when it was last heard',()=>{
  const {contactDetails,heardAgo}=load(1_000_000);
  assert.equal(contactDetails({type:'repeater',hops:2,lastAdvert:1_000_000-600,key:'aabbccdd11'}),'Repeater · 2 hops · heard 10 min ago · key aabbccdd');
  assert.equal(contactDetails({type:'companion',hops:null,lastAdvert:0,key:'0011223344'}),'Companion · route unknown (floods) · never heard · key 00112233');
  assert.equal(contactDetails({type:'room',hops:0,lastAdvert:1_000_000-30,key:'ffffffff00'}),'Room server · direct · heard just now · key ffffffff');
  assert.equal(heardAgo(1_000_000-7200),'heard 2 h ago');assert.equal(heardAgo(1_000_000-86400*3),'heard 3 days ago');
});
test('actions go to the server by public key and removal is confirmed',()=>{
  for(const op of ['contact-add-heard','contact-add-all-heard','contact-dismiss','contact-favourite','contact-reset-path','contact-delete','refresh-contacts','clear-history','contact-bulk'])assert.ok(app.includes(`'${op}'`),op);
  assert.match(app,/const answer=await confirmRemoval\(\{title:`Remove \$\{c\.name\}\?`[^]*?if\(answer\)contactAction\('contact-delete',\{key:c\.key,confirm:'REMOVE',clearHistory:answer\.clearHistory\}/);
});
test('ticked contacts change together, and removing them can delete their history',()=>{
  for(const id of ['contactsSelectAll','contactsBulkFavourite','contactsBulkUnfavourite','contactsBulkResetRoute','contactsBulkClearHistory','contactsBulkRemove','contactsHeardSelectAll','contactsHeardAddSelected','contactsHeardDismissSelected','contactsHistoriesList','contactsHistoriesDeleteSelected','removeConfirmDialog','removeConfirmHistory'])assert.match(html,new RegExp(`id="${id}"`),id);
  assert.match(app,/action\('contact-bulk',\{change,keys,\.\.\.fields\}\)/);
  for(const change of ['favourite','unfavourite','reset-route','clear-history','remove','add','dismiss'])assert.match(app,new RegExp(`bulkContactChange\\('${change}'`),change);
  assert.match(app,/bulkContactChange\('remove',contactSelection,[^]*?\{confirm:'REMOVE',clearHistory:answer\.clearHistory\}\)/);
  assert.match(app,/action\('clear-history',\{history:h\.history,confirm:'CLEAR'\}\)/);
});
test('the removal box resolves once, with the history choice only when it was offered',async()=>{
  const els={};const $=id=>els[id]||(els[id]={hidden:false,checked:false,textContent:'',open:false,listeners:{},showModal(){this.open=true},close(){this.open=false;this.listeners.close?.()},focus(){},addEventListener(n,f){this.listeners[n]=f}});
  const ctx={$};vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('let removeConfirmResolve=null'),app.indexOf('// How many of a conversation'))+';this.api={confirmRemoval};',ctx);
  const {confirmRemoval}=ctx.api;
  let answer=confirmRemoval({title:'Remove Ann?',text:'',history:'Also delete'});
  assert.equal($('removeConfirmDialog').open,true);assert.equal($('removeConfirmHistoryRow').hidden,false);
  $('removeConfirmHistory').checked=true;$('removeConfirmGo').onclick();
  assert.deepEqual({...await answer},{clearHistory:true});assert.equal($('removeConfirmDialog').open,false);
  answer=confirmRemoval({title:'Delete?',text:'',action:'Delete history'});
  assert.equal($('removeConfirmHistory').checked,false,'never ticked in advance');assert.equal($('removeConfirmGo').textContent,'Delete history');
  $('removeConfirmHistory').checked=true;$('removeConfirmGo').onclick();
  assert.deepEqual({...await answer},{clearHistory:false},'no history choice was offered');
  answer=confirmRemoval({title:'Remove?',text:''});$('removeConfirmDialog').close();
  assert.equal(await answer,null,'Escape or closing cancels');
  answer=confirmRemoval({title:'Remove?',text:''});$('removeConfirmCancel').onclick();
  assert.equal(await answer,null);
});
