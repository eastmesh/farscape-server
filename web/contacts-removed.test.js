// Contacts the radio dropped: listed under Settings → Contacts with Add back, and the activity log that records it.
// There is no notice over the messages: the list and the log are where to look.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const between=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b));
function element(){return {children:[],textContent:'',className:'',hidden:false,append(...c){this.children.push(...c)},setAttribute(k,v){this[k]=v},onclick:null};}
test('the page has a Removed from the radio list and an activity log, and no notice about it',()=>{
  for(const id of ['contactsRemoved','contactsRemovedList','contactsRemovedRestoreAll','activityLog','activityLogList'])assert.match(html,new RegExp(`id="${id}"`),id);
  assert.ok(html.indexOf('id="contactsRemoved"')<html.indexOf('id="contactsHistories"'),'before the old conversations');
  for(const gone of [/radioNotice/,/radioRemovals/,/RADIO_REMOVALS/])assert.doesNotMatch(app+html,gone);
  assert.doesNotMatch(fs.readFileSync(__dirname+'/../src/service.rs','utf8'),/radioRemovals/,'the state no longer carries them');
});
test('a removed contact says what it was, who removed it and when, and can be added back or forgotten',async()=>{
  const actions=[];
  const ctx={Date:{now:()=>1_000_000_000},Math,Number,document:{createElement:element},CONTACT_TYPES:{companion:'Companion',room:'Room server'},
    messageCount:n=>`${n} message${n===1?'':'s'}`,isOrAre:n=>n===1?'is':'are',confirmRemoval:async()=>true,
    contactAction:(op,f)=>actions.push([op,f.key]),contactButton:(label,onclick)=>({label,onclick})};
  vm.createContext(ctx);
  vm.runInContext(between('function agoText(','function historyRow(')+';this.api={removedRow};',ctx);
  const row=ctx.api.removedRow({key:'ab'.repeat(32),name:'Hilltop Room',type:'room',removedAt:1_000_000-7200,removedBy:'radio',messages:0});
  const [, main, buttons]=[null,...row.children];
  assert.equal(main.children[1].textContent,'Room server · removed by the radio 2 h ago · key abababab');
  assert.deepEqual(buttons.children.map(b=>b.label),['Add back','Forget']);
  buttons.children[0].onclick();await buttons.children[1].onclick();
  assert.deepEqual(actions,[['contact-restore','ab'.repeat(32)],['contact-forget','ab'.repeat(32)]]);
  const mine=ctx.api.removedRow({key:'cd'.repeat(32),name:'Sam',type:'companion',removedAt:1_000_000-60,removedBy:'you',messages:3});
  assert.equal(mine.children[0].children[1].textContent,'Companion · removed by you just now · 3 messages · key cdcdcdcd');
});
