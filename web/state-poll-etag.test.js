import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const server=readFileSync(new URL('../src/web.rs',import.meta.url),'utf8');
const source=app.slice(app.indexOf("let signature = '', refreshing = false;"),app.indexOf('async function devices()'));
const connectionIndicator=app.slice(app.indexOf('function setConnectionIndicator('),app.indexOf('const messageActionCopy='));
function harness(fetchImpl,view) {
 const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,{textContent:'Loading…',hidden:false,value:'',dataset:{},querySelector:()=>({textContent:''}),querySelectorAll:()=>[],setAttribute(k,v){this[k]=v}});return elements.get(id)};
 const notified=[];
 const context={AbortController,setTimeout,clearTimeout,fetch:fetchImpl,view,document:{},$:element,live:false,latest:600,start:0,span:600,selected:null,zoomMessage:null,zoomReplying:false,closeMessageZoom(){},refreshServerProfiles(){},renderConnectionNow(){},activeChannel:0,drafts:[],radioReady:false,channelSlots:new Map(),byteLimits:{dm:160,room:151,channel:0},syncByteNotice(){},channels:[],channelPreferenceIds:new Map(),contactPreferenceIds:new Map(),channelAudioDetector:{reset(){}},processChannelNotifications(s){notified.push(s)},contacts:new Map(),data:[],mode:'timeline',closeReader(){},syncComposer(){},hardwareSettingsPage(){return false},selectSettingsPage(){},restoreLastChat(){},initialiseChatReadMarks(){},title(){return 'x'}};
 runInNewContext(connectionIndicator+source,context);return {context,element,notified};
}
const ok=(state,tag)=>({ok:true,status:200,headers:{get:k=>k==='ETag'?tag:null},json:async()=>state});
const notModified={ok:false,status:304,headers:{get:()=>null},json:async()=>{throw Error('304 has no body')}};
const state={connection:'Connected',radio:null,remembered:false,limit:160,channels:[{id:0,name:'#test',messages:[[0,100,'Maya','hi',1]]}],contacts:[]};

test('unchanged state is revalidated with its ETag and reused without re-rendering',async()=>{
 const requests=[];let renders=0;const replies=[ok(state,'"a-1"'),notModified,notModified];
 const {context,element,notified}=harness(async(url,init)=>{requests.push(init.headers?.['If-None-Match']);return replies.shift();},()=>renders++);
 await context.refresh();await context.refresh();await context.refresh();
 assert.deepEqual(requests,[undefined,'"a-1"','"a-1"']);
 assert.equal(renders,1);assert.equal(context.data.length,1);
 assert.equal(element('connectionDetail').textContent,'Connected');
 assert.equal(notified.length,3);assert.equal(notified[2],notified[0],'notifications still see the current state');
});
test('a 304 after an error restores the connected status and retries a failed render',async()=>{
 let renders=0;const replies=[ok(state,'"a-1"'),{ok:false,status:503,headers:{get:()=>null}},notModified];
 const {context,element}=harness(async()=>replies.shift(),()=>{renders++;if(renders===1)throw Error('fixture render failed')});
 await context.refresh();assert.equal(element('connection')['aria-label'],'fixture render failed');
 await context.refresh();assert.equal(element('connectionDetail').textContent,'Radio server unavailable');
 await context.refresh();assert.equal(element('connectionDetail').textContent,'Connected');assert.equal(renders,2);
});
test('changed state replaces the ETag and re-renders',async()=>{
 const changed={...state,channels:[{id:0,name:'#test',messages:[[0,100,'Maya','hi',1],[0,101,'Sam','yo',2]]}]};
 const requests=[];let renders=0;const replies=[ok(state,'"a-1"'),ok(changed,'"b-2"'),notModified];
 const {context}=harness(async(url,init)=>{requests.push(init.headers?.['If-None-Match']);return replies.shift();},()=>renders++);
 await context.refresh();await context.refresh();await context.refresh();
 assert.deepEqual(requests,[undefined,'"a-1"','"b-2"']);assert.equal(renders,2);assert.equal(context.data.length,2);
});
test('state and static assets are served with validators rather than no-store',()=>{
 const stateRoute=server.slice(server.indexOf('"/api/state" => {'),server.indexOf('"/api/settings"'));
 assert.match(stateRoute,/respond_validated\(/);
 assert.match(server,/ASSETS\.iter\(\)\.find[\s\S]{0,200}respond_validated\(/);
 assert.match(server,/"Cache-Control", "no-cache"/);
});
