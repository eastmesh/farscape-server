import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const prefix=app.slice(app.indexOf('function timeline() {'),app.indexOf('  const followTargets=[];',app.indexOf('function timeline() {')));
function measure(liveTrack,followLive,playbackRunning=true,playbackSpeed='1') {
 let positionReads=0, scans=0;
 const clips=Array.from({length:1000},(_,i)=>({dataset:{timelineKey:String(i)},get offsetLeft(){positionReads++;return i;}}));
 const board={scrollLeft:0,scrollTop:0,querySelectorAll(){scans++;return clips;},querySelector(){return null;}};
 const ctx={$:()=>board,window:{matchMedia:()=>({matches:false})},lastTrackMobile:false,liveTrack,followLive,playbackRunning,playbackSpeed,start:100,span:60,liveMarkerFraction:.8,channel:()=>0,newestTime:()=>100,followStart:()=>100-60*.82,Date};
 runInNewContext(prefix+'\nreturn oldPositions;}',ctx);
 const positions=ctx.timeline();
 return {positionReads,scans,size:positions?.size ?? null};
}
test('timeline retains the timed playback state used by the renderer',()=>{
 assert.match(prefix,/const timedPlayback\s*=\s*playbackRunning/);
});
test('redraw skips old positions whenever live and follow are disabled',()=>{
 for(const flags of [[false,false],[false,false,false],[false,false,true,'jump']]) assert.deepEqual(measure(...flags),{positionReads:0,scans:0,size:null});
});
test('live and follow animation retain previous clip positions',()=>{
 for(const flags of [[true,false],[false,true],[true,true]]) assert.deepEqual(measure(...flags),{positionReads:1000,scans:1,size:1000});
});
