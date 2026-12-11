const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function harness(){
 const nodes={}; for(const id of ['inviteDialog','inviteName','inviteType','inviteOpen','inviteCancel','inviteStatus','inviteAdd','inviteAcknowledge']) nodes[id]={textContent:'',open:false,showModal(){this.open=true},close(){this.open=false},focus(){this.focused=true},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},addEventListener(type,fn){this['on'+type]=fn}};
 const calls=[]; const document={createTextNode:text=>({textContent:text}),createElement:tag=>({tag,children:[],setAttribute(k,v){this[k]=v},addEventListener(type,fn){this[type]=fn},append(...x){this.children.push(...x)}})};
 const ctx={document,URLSearchParams,TextEncoder,TextDecoder,URL,$:id=>nodes[id],action:(...args)=>calls.push(args),fetch:(...args)=>calls.push(args)};vm.createContext(ctx);
 const start=source.indexOf('function parseContactCard('),end=source.indexOf('// END MESHCORE INVITES');assert.ok(start>=0&&end>start);vm.runInContext(source.slice(start,end),ctx);return {ctx,nodes,calls};
}
function target(){return {children:[],replaceChildren(...x){this.children=x},append(...x){this.children.push(...x)}}}
test('channel and contact handoff preserves exact invite and never calls server',()=>{
 for(const url of ['meshcore://channel/add?name=Test+Channel&secret=8b3387e9c5cdea6ac9e5edbaa115cd72','meshcore://contact/add?type=1&name=Test&public_key='+'a'.repeat(64)]){
  const {ctx,nodes,calls}=harness(),t=target();ctx.renderInviteText(t,'hello '+url);const button=t.children.find(x=>x.tag==='button');assert.ok(button);button.click({stopPropagation(){}});assert.equal(nodes.inviteDialog.open,true);assert.equal(nodes.inviteOpen.href,url);assert.equal(nodes.inviteCancel.focused,true);assert.deepEqual(calls,[]);if(nodes.inviteOpen.onclick)nodes.inviteOpen.onclick({});assert.deepEqual(calls,[]);nodes.inviteCancel.onclick();assert.equal(nodes.inviteDialog.open,false);
 }
});
test('unsafe and malformed links stay plain text',()=>{const {ctx}=harness();const t=target();for(const url of ['https://evil.test/meshcore://channel/add?name=x&secret='+'a'.repeat(32),'meshcore://channel/add?name=x&secret=00','meshcore://contact/add?name=x&name=y&public_key='+'a'.repeat(64)+'&type=1','meshcore://contact/add?name=%00&public_key='+'a'.repeat(64)+'&type=1']){ctx.renderInviteText(t,url);assert.equal(t.children.some(x=>x.tag==='button'),false,url)}});
test('dialog identifies native handoff and supports accessible cancellation',()=>{assert.match(html,/<dialog id="inviteDialog"[^>]*aria-labelledby="inviteTitle"[^>]*aria-describedby="inviteDescription"/);assert.match(html,/id="inviteOpen"[^>]*>Open in MeshCore app<\/a>/);assert.match(html,/MeshCore app instead, if it is installed/);assert.match(html,/<button id="inviteAdd" type="button" hidden>Add contact<\/button>/);assert.doesNotMatch(html,/id="inviteAcknowledge"/);});
test('invites in brackets or before punctuation are linked without the punctuation',()=>{
  const {ctx}=harness(),url='meshcore://channel/add?name=Hike&secret='+'ab'.repeat(16);
  for(const [text,after] of [['('+url+')',')'],['join '+url+'.','.'],['see '+url+', thanks',', thanks'],['['+url+'];',']'+';']]){
    const t=target();ctx.renderInviteText(t,text);
    const i=t.children.findIndex(x=>x.tag==='button');assert.ok(i>=0,text);
    assert.equal(t.children[i].textContent,url,text);assert.equal(t.children[i+1].text??t.children[i+1].textContent,after,text);
  }
});
