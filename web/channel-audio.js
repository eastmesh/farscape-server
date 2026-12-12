(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.ChannelAudio=api;})(typeof window!=='undefined'?window:null,function(){
'use strict';
function createDetector(){
 let session,seen=new Map(),present=new Set(),gaps=new Set(),initialized=false;
 return {reset(){session=undefined;seen=new Map();present=new Set();gaps=new Set();initialized=false;},update(identity,channels){
  if(!initialized||identity!==session){session=identity;seen=new Map();present=new Set();gaps=new Set();initialized=true;}
  const next=new Set(),result=[],arrivals=new Map();
  for(const c of channels){
   if(next.has(c.id))continue;next.add(c.id);
   if(!present.has(c.id)||gaps.has(c.id)){if(c.messages.length||!present.has(c.id)){seen.set(c.id,new Set(c.messages.map(m=>m[4]).filter(id=>id!=null)));if(c.messages.length)gaps.delete(c.id);}continue;}
   const ids=seen.get(c.id);if(!c.messages.length&&ids.size){gaps.add(c.id);continue;}
   const fresh=[];for(const m of c.messages){if(m[4]!=null&&!ids.has(m[4])&&m[7]===false)fresh.push(m);if(m[4]!=null)ids.add(m[4]);}if(fresh.length){result.push(c.id);arrivals.set(c.id,fresh);}
  }
  // The new incoming messages of each conversation, for notifications; not enumerable, so the result is still a plain list of ids.
  Object.defineProperty(result,'messages',{value:arrivals});
  present=next;return result;
 }};
}
let sharedAudioContext,sharedAudioContextCtor;
function getAudioContext(env){const Ctor=env.AudioContext;if(!Ctor)return null;if(!sharedAudioContext||sharedAudioContextCtor!==Ctor){sharedAudioContext=new Ctor();sharedAudioContextCtor=Ctor;}return sharedAudioContext;}
async function unlock(env=globalThis){const context=getAudioContext(env);if(!context)return false;if(context.state!=='running')await context.resume();return context.state==='running';}
function withTimeout(promise,timeoutMs){let timer;return Promise.race([Promise.resolve(promise),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Audio playback timed out')),timeoutMs);})]).finally(()=>clearTimeout(timer));}
async function playElement(blob,env,timeoutMs){
 const url=env.URL.createObjectURL(blob);let player;
 try{
  player=new env.Audio(url);
  await withTimeout(player.play(),timeoutMs);
  player.addEventListener('ended',()=>env.URL.revokeObjectURL(url),{once:true});player.addEventListener('error',()=>env.URL.revokeObjectURL(url),{once:true});
 }catch(e){player?.pause?.();env.URL.revokeObjectURL(url);throw e;}
}
// Web Audio is preferred because an unlocked context can play later notifications
// without a gesture. Some Linux audio stacks leave resume() pending or reject the
// file's codec in decodeAudioData, so fall back to an <audio> element when they do.
async function play(blob,env=globalThis,timeoutMs=2000){
 const context=getAudioContext(env);
 if(context){
  try{
   if(context.state!=='running')await withTimeout(context.resume(),timeoutMs);
   const buffer=await withTimeout(context.decodeAudioData(await blob.arrayBuffer()),timeoutMs);
   const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);source.start();return;
  }catch(error){if(!env.Audio||!env.URL)throw error;}
 }
 await playElement(blob,env,timeoutMs);
}
const MAX_FILE_BYTES=1024*1024,MAX_TOTAL_BYTES=10*MAX_FILE_BYTES;
const BUILT_IN_SOUNDS=['default','ping','double','bell'],SOUND_MODES=[...BUILT_IN_SOUNDS,'custom','silent'];
function soundMode(mode,hasFile){return SOUND_MODES.includes(mode)?mode:(hasFile?'custom':'default');}
// Each built-in sound is a list of notes: [start s, length s, Hz, peak, decay per s (0 = flat with short fades)].
const SOUND_NOTES={
 default:[[0,.16,660,7000,0]],
 ping:[[0,.12,1320,6000,18]],
 double:[[0,.11,587,6500,0],[.13,.15,880,6500,0]],
 bell:[[0,.7,523,6500,5],[0,.7,1046,2500,7],[0,.7,1569,1200,9]]
};
const builtInBlobs=new Map();
function synthesize(notes){
 const rate=8000,count=Math.ceil(rate*Math.max(...notes.map(([start,length])=>start+length))),bytes=new ArrayBuffer(44+count*2),v=new DataView(bytes),samples=new Float64Array(count);
 const text=(offset,s)=>{for(let i=0;i<s.length;i++)v.setUint8(offset+i,s.charCodeAt(i));};
 text(0,'RIFF');v.setUint32(4,36+count*2,true);text(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,count*2,true);
 for(const [start,length,hz,peak,decay] of notes){
  const first=Math.round(start*rate),n=Math.round(length*rate);
  for(let i=0;i<n&&first+i<count;i++){const t=i/rate,fade=Math.min(1,i/(rate*.005),(n-i)/(rate*.03))*(decay?Math.exp(-decay*t):1);samples[first+i]+=Math.sin(2*Math.PI*hz*t)*peak*fade;}
 }
 for(let i=0;i<count;i++)v.setInt16(44+i*2,Math.max(-32767,Math.min(32767,Math.round(samples[i]))),true);
 return new Blob([bytes],{type:'audio/wav'});
}
function builtInSound(mode){if(!BUILT_IN_SOUNDS.includes(mode))return null;if(!builtInBlobs.has(mode))builtInBlobs.set(mode,synthesize(SOUND_NOTES[mode]));return builtInBlobs.get(mode);}
function defaultSound(){return builtInSound('default');}
function validateKey(key){if(typeof key!=='string'||!key)throw new TypeError('Channel key must be a nonempty string');}
function soundKey(key,reference){validateKey(key);if(reference===true)return key;if(typeof reference==='string' && reference.startsWith(key+':v:') && reference.length>key.length+3)return reference;throw new TypeError('Invalid sound reference');}
function validateSound(key,blob){validateKey(key);if(!(blob instanceof Blob)||!blob.type.startsWith('audio/'))throw new TypeError('Sound must be an audio Blob');if(blob.size===0||blob.size>MAX_FILE_BYTES)throw new RangeError('Sound size must be between 1 byte and 1 MiB');}
function createStore(options={}){
 const idb=Object.prototype.hasOwnProperty.call(options,'indexedDB')?options.indexedDB:globalThis.indexedDB;
 const name=options.name||'channel-audio';
 function open(){return new Promise((resolve,reject)=>{if(!idb){reject(new Error('IndexedDB unavailable'));return;}const req=idb.open(name,2);let blocked=false;req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('sounds'))req.result.createObjectStore('sounds');if(!req.result.objectStoreNames.contains('conversations'))req.result.createObjectStore('conversations');};req.onsuccess=()=>{if(blocked)req.result.close();else resolve(req.result);};req.onerror=()=>reject(req.error);req.onblocked=()=>{blocked=true;reject(new Error('IndexedDB open blocked'));};});}
 async function runRecords(mode,action){const db=await open();try{return await new Promise((resolve,reject)=>{let result,error;const tx=db.transaction(['sounds','conversations'],mode);tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(error||tx.error||new Error('IndexedDB transaction failed'));try{action(tx.objectStore('conversations'),tx.objectStore('sounds'),value=>{result=value;},e=>{error=e;tx.abort();});}catch(e){error=e;tx.abort();}});}finally{db.close();}}
 async function getRecord(key){validateKey(key);return runRecords('readonly',(records,_sounds,done)=>{const r=records.get(key);r.onsuccess=()=>done(r.result);});}
 async function readRecord(key,legacyKey){validateKey(key);if(legacyKey!=null)validateKey(legacyKey);return runRecords('readonly',(records,sounds,done)=>{const r=records.get(key);r.onsuccess=()=>{if(r.result||!legacyKey){done({record:r.result,blob:null});return;}const s=sounds.get(legacyKey);s.onsuccess=()=>done({record:undefined,blob:s.result});};});}
 async function getAllRecords(){return runRecords('readonly',(records,_sounds,done)=>{const r=records.getAllKeys(),v=records.getAll();v.onsuccess=()=>{if(r.readyState==='done')done(r.result.map((k,i)=>[k,v.result[i]]));};r.onsuccess=()=>{if(v.readyState==='done')done(r.result.map((k,i)=>[k,v.result[i]]));};});}
 async function saveRecord(key,revision,value,legacyKey){
  validateKey(key);if(!Number.isSafeInteger(revision)||revision<0)throw new TypeError('Invalid revision');
  if(!value||!SOUND_MODES.includes(value.mode)||typeof value.emoji!=='string')throw new TypeError('Invalid sound settings');
  if(value.blob!=null)validateSound(key,value.blob);if(value.mode==='custom'&&!value.blob)throw new Error('Choose an audio file for the custom sound.');
  return runRecords('readwrite',(records,sounds,done,fail)=>{
   const current=records.get(key);current.onsuccess=()=>{
    if((current.result?.revision||0)!==revision){fail(new Error('These settings changed in another tab. Close and reopen this dialog.'));return;}
    let total=value.blob?.size||0;const cursor=records.openCursor();cursor.onsuccess=()=>{const c=cursor.result;if(c){if(c.key!==key)total+=c.value.blob?.size||0;c.continue();}else {const legacy=sounds.openCursor();legacy.onsuccess=()=>{const item=legacy.result;if(item){if(item.key!==legacyKey)total+=item.value.size||0;item.continue();}else if(total>MAX_TOTAL_BYTES)fail(new RangeError('Total sound storage exceeds 10 MiB'));else{const next={blob:value.blob||null,mode:value.mode,emoji:value.emoji,revision:revision+1};records.put(next,key);if(legacyKey)sounds.delete(legacyKey);done(next);}};}};
   };
  });
 }
 async function run(mode,action){const db=await open();try{return await new Promise((resolve,reject)=>{let result,error;const tx=db.transaction('sounds',mode),store=tx.objectStore('sounds');tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(error||tx.error||new Error('IndexedDB transaction failed'));try{action(store,value=>{result=value;},e=>{error=e;tx.abort();});}catch(e){error=e;tx.abort();}});}finally{db.close();}}
 return {getRecord,readRecord,getAllRecords,saveRecord,async get(key){validateKey(key);return run('readonly',(s,done)=>{const r=s.get(key);r.onsuccess=()=>done(r.result);});},async delete(key){validateKey(key);return run('readwrite',s=>{s.delete(key);});},async put(key,blob){validateSound(key,blob);return runRecords('readwrite',(records,s,done,fail)=>{let total=blob.size;const r=s.openCursor();r.onsuccess=()=>{const c=r.result;if(c){if(c.key!==key)total+=c.value.size;c.continue();}else{const q=records.openCursor();q.onsuccess=()=>{const item=q.result;if(item){total+=item.value.blob?.size||0;item.continue();}else if(total>MAX_TOTAL_BYTES)fail(new RangeError('Total sound storage exceeds 10 MiB'));else s.put(blob,key);};}};});}};
}
return {createDetector,play,unlock,validateSound,createStore,soundMode,soundKey,defaultSound,builtInSound,BUILT_IN_SOUNDS,MAX_FILE_BYTES,MAX_TOTAL_BYTES};
});
