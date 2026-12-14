import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const source=app.slice(app.indexOf("let signature = '', refreshing = false;"),app.indexOf('async function devices()'));
const connectionIndicator=app.slice(app.indexOf('function setConnectionIndicator('),app.indexOf('const messageActionCopy='));
function harness(fetchImpl,view) {
 const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,{textContent:'Loading…',hidden:false,value:'',dataset:{},querySelector:()=>({textContent:''}),querySelectorAll:()=>[],setAttribute(k,v){this[k]=v}});return elements.get(id)};
 const context={AbortController,setTimeout,clearTimeout,fetch:fetchImpl,view,document:{},$:element,live:false,latest:600,start:0,span:600,selected:null,zoomMessage:null,zoomReplying:false,closeMessageZoom(){},renderMessageZoom(){},refreshServerProfiles(){},renderConnectionNow(){},activeChannel:0,drafts:[],radioReady:false,channelSlots:new Map(),channelRegions:new Map(),regionSupport:null,byteLimits:{dm:160,room:151,channel:0},syncByteNotice(){},channels:[],channelPreferenceIds:new Map(),contactPreferenceIds:new Map(),channelAudioDetector:{reset(){}},processChannelNotifications(){},contacts:new Map(),data:[],mode:'timeline',closeReader(){},syncComposer(){},hardwareSettingsPage(){return false},selectSettingsPage(){},restoreLastChat(){},initialiseChatReadMarks(){},resetDefaultTrackColors(){},title(){return ''}};
 runInNewContext(connectionIndicator+source,context);return {context,element};
}
test('initial API failure replaces loading with an actionable status',async()=>{
 const {context,element}=harness(async()=>({ok:false}),()=>{});await context.refresh();
 assert.equal(element('connection')['aria-label'],'Farscape isn’t answering');assert.equal(element('connection').dataset.state,'disconnected');
 assert.equal(element('connectionDetail').textContent,'Farscape isn’t answering');
});
test('a refresh keeps the enlarged message current, closes it once removed, and leaves a reply being typed alone',async()=>{
 const kept=[0,100,'Maya','Edited',17],state={connection:'Connected',radio:null,remembered:false,limit:160,channels:[{id:0,name:'#test',messages:[kept]}],contacts:[]};
 let {context}=harness(async()=>({ok:true,json:async()=>state}),()=>{});
 let closed=0,rendered=0;context.closeMessageZoom=()=>closed++;context.renderMessageZoom=()=>rendered++;
 context.live=true;context.zoomMessage=[0,100,'Maya','Old',17];
 await context.refresh();
 assert.equal(context.zoomMessage,kept,'follows the refreshed copy');assert.equal(rendered,1);assert.equal(closed,0);
 state.channels[0].messages=[];
 ({context}=harness(async()=>({ok:true,json:async()=>state}),()=>{}));
 closed=0;context.closeMessageZoom=()=>closed++;context.live=true;context.zoomMessage=kept;
 await context.refresh();assert.equal(closed,1,'a removed message closes the view');
 ({context}=harness(async()=>({ok:true,json:async()=>state}),()=>{}));
 closed=0;context.closeMessageZoom=()=>closed++;context.live=true;context.zoomMessage=kept;context.zoomReplying=true;
 await context.refresh();assert.equal(closed,0,'a reply in progress is not thrown away');
});
test('identical state is retried if its first render throws',async()=>{
 let calls=0;const state={connection:'Connected',radio:null,remembered:false,limit:160,channels:[],contacts:[]};
 const {context,element}=harness(async()=>({ok:true,json:async()=>state}),()=>{calls++;if(calls===1)throw Error('fixture render failed')});
 await context.refresh();assert.equal(element('connection')['aria-label'],'fixture render failed');await context.refresh();assert.equal(calls,2);
});
test('a stalled state request times out so later polls can leave demo mode',async()=>{
 const state={connection:'Connected',radio:null,remembered:false,limit:160,channels:[],contacts:[]};
 let calls=0;
 const {context,element}=harness((url,{signal})=>{calls++;if(calls>1)return Promise.resolve({ok:true,json:async()=>state});return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted'))));},()=>{});
 context.setTimeout=(fn)=>setTimeout(fn,0);
 await context.refresh();
 assert.equal(element('connection')['aria-label'],'Farscape isn’t answering; trying again');assert.equal(context.live,false);
 await context.refresh();
 assert.equal(calls,2);assert.equal(context.live,true);
});
