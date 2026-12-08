import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
test('updates settings are accessible without a companion',()=>{
 assert.match(html,/data-settings-tab="updates"/); assert.match(html,/data-settings-page="updates"/);
 const hardware=app.match(/function hardwareSettingsPage\(page\) \{[^}]+\}/)[0];
 assert.doesNotMatch(hardware,/'updates'/);
});
test('checking and installing use explicit actions and confirmation',async()=>{
 const start=app.indexOf('// Updates controller'); const end=app.indexOf('// End updates controller');
 assert.ok(start>=0 && end>start,'updates controller exists');
 const elements=Object.fromEntries(['updateStatus','updateInstalled','updateLatest','updateCheck','updateInstall','radio','updateChanges','updateChangesTitle','updateChangesList'].map(id=>[id,{dataset:{page:'updates'},open:true,replaceChildren(...c){this.children=c;}}]));
 const requests=[];let confirmed=false;
 const ctx={$:id=>elements[id],confirm:()=>confirmed,fetch:async(url,opts)=>{requests.push([url,opts]);return {ok:true,json:async()=>url==='/api/update'?{state:'idle',message:'Ready',installed:'1',latest:'2',available:true}:{}};},setInterval:()=>0};
 runInNewContext(app.slice(start,end),ctx);
 await runInNewContext('updatePoll()',ctx);requests.length=0;
 await elements.updateCheck.onclick();
 assert.equal(JSON.parse(requests[0][1].body).op,'check-update');
 assert.equal(elements.updateInstalled.textContent,'1');assert.equal(elements.updateLatest.textContent,'2');assert.equal(elements.updateInstall.disabled,true);
 // Simulate a completed check after the bounded startup window.
 runInNewContext('updateStarting.deadline=0',ctx);await runInNewContext('updatePoll()',ctx);
 requests.length=0;await elements.updateInstall.onclick();assert.equal(requests.length,0);
 confirmed=true;await elements.updateInstall.onclick();assert.equal(JSON.parse(requests[0][1].body).op,'install-update');
});

test('polling reports progress, loss during restart, and recovery',async()=>{
 const source=app.slice(app.indexOf('// Updates controller'),app.indexOf('// End updates controller'));
 const elements=Object.fromEntries(['updateStatus','updateInstalled','updateLatest','updateCheck','updateInstall','radio','updateChanges','updateChangesTitle','updateChangesList'].map(id=>[id,{dataset:{page:'updates'},open:true,replaceChildren(...c){this.children=c;}}]));
 let tick,mode='progress';
 const ctx={$:id=>elements[id],confirm:()=>true,setInterval:fn=>{tick=fn;},fetch:async()=>{
  if(mode==='offline')throw Error('network down');
  return {ok:true,json:async()=>mode==='progress'?{state:'installing',message:'Building',installed:'old',latest:'new',available:true}:{state:'idle',message:'Done',installed:'new',latest:'new',available:false}};
 }};
 runInNewContext(source,ctx);
 await runInNewContext('updatePoll()',ctx);assert.match(elements.updateStatus.textContent,/Building/);assert.equal(elements.updateInstall.disabled,true);
 mode='offline';await runInNewContext('updatePoll()',ctx);assert.match(elements.updateStatus.textContent,/reconnecting/i);
 mode='done';tick();await new Promise(resolve=>setImmediate(resolve));assert.match(elements.updateStatus.textContent,/Done/);assert.equal(elements.updateInstalled.textContent,'new');
});
test('unavailable status and rejected requests remain visible',async()=>{
 const source=app.slice(app.indexOf('// Updates controller'),app.indexOf('// End updates controller'));
 const elements=Object.fromEntries(['updateStatus','updateInstalled','updateLatest','updateCheck','updateInstall','radio','updateChanges','updateChangesTitle','updateChangesList'].map(id=>[id,{dataset:{page:'updates'},open:true,replaceChildren(...c){this.children=c;}}]));
 let reject=false;
 const ctx={$:id=>elements[id],confirm:()=>true,setInterval:()=>{},fetch:async()=>reject?{ok:false,json:async()=>({error:'permission denied'})}:{ok:false,status:404}};
 runInNewContext(source,ctx);await runInNewContext('updatePoll()',ctx);assert.match(elements.updateStatus.textContent,/not supported/);assert.equal(elements.updateInstall.disabled,true);
 reject=true;await elements.updateCheck.onclick();assert.match(elements.updateStatus.textContent,/permission denied/);assert.equal(elements.updateCheck.disabled,false);
});


test('accepted action ignores stale ready status until progress or a bounded recovery',async()=>{
 const source=app.slice(app.indexOf('// Updates controller'),app.indexOf('// End updates controller'));
 const elements=Object.fromEntries(['updateStatus','updateInstalled','updateLatest','updateCheck','updateInstall','radio','updateChanges','updateChangesTitle','updateChangesList'].map(id=>[id,{dataset:{page:'updates'},open:true,replaceChildren(...c){this.children=c;}}]));
 let now=0, status={state:'idle',message:'Ready',installed:'1',latest:'2',available:true};
 const ctx={$:id=>elements[id],confirm:()=>true,Date:{now:()=>now},setInterval:()=>{},fetch:async(url)=>({ok:true,json:async()=>url==='/api/update'?status:{}})};
 runInNewContext(source,ctx);await runInNewContext('updatePoll()',ctx);
 await elements.updateInstall.onclick();
 assert.match(elements.updateStatus.textContent,/Starting installation/);assert.equal(elements.updateCheck.disabled,true);assert.equal(elements.updateInstall.disabled,true);
 status={...status,state:'installing',message:'Building'};await runInNewContext('updatePoll()',ctx);assert.match(elements.updateStatus.textContent,/Building/);
 status={...status,state:'idle',message:'Done',installed:'2',available:false};await runInNewContext('updatePoll()',ctx);assert.match(elements.updateStatus.textContent,/Done/);assert.equal(elements.updateCheck.disabled,false);
 status={state:'idle',message:'Ready',installed:'1',latest:'2',available:true};await runInNewContext('updatePoll()',ctx);await elements.updateCheck.onclick();
 now=11000;await runInNewContext('updatePoll()',ctx);assert.equal(elements.updateCheck.disabled,false);assert.match(elements.updateStatus.textContent,/Ready/);
});
test('the Updates page lists the changelog entries between the installed and newest versions',async()=>{
 const start=app.indexOf('// Updates controller'),end=app.indexOf('// End updates controller');
 const elements=Object.fromEntries(['updateStatus','updateInstalled','updateLatest','updateCheck','updateInstall','radio','updateChanges','updateChangesTitle','updateChangesList'].map(id=>[id,{dataset:{page:'updates'},open:true,hidden:true,replaceChildren(...c){this.children=c;}}]));
 const node=tag=>({tag,textContent:'',children:[],append(...c){this.children.push(...c);}});
 let status={state:'ready',message:'Update available',installed:'1',latest:'2',available:true,changesFrom:'1',changes:[{title:'2026-12-07',items:['Newest <b>thing</b>.','Another.']},{title:'2026-12-06',items:['Older.']}]};
 const ctx={$:id=>elements[id],document:{createElement:node},confirm:()=>true,setInterval:()=>0,fetch:async()=>({ok:true,json:async()=>status})};
 runInNewContext(app.slice(start,end),ctx);await runInNewContext('updatePoll()',ctx);
 const list=elements.updateChangesList.children;
 assert.equal(elements.updateChanges.hidden,false);assert.match(elements.updateChangesTitle.textContent,/since your version/);
 assert.deepEqual(list.map(n=>n.tag),['h4','ul','h4','ul']);assert.equal(list[0].textContent,'2026-12-07');
 assert.deepEqual(list[1].children.map(li=>li.textContent),['Newest <b>thing</b>.','Another.'],'entries are shown as text, never markup');
 status={...status,installed:'2',available:false,message:'Update installed successfully'};await runInNewContext('updatePoll()',ctx);
 assert.match(elements.updateChangesTitle.textContent,/update you installed/);
 status={state:'ready',message:'Already up to date',installed:'2',latest:'2',available:false};await runInNewContext('updatePoll()',ctx);
 assert.equal(elements.updateChanges.hidden,true);
});
