import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
function geometry(start,span,width,step) {
 const match=app.match(/function timelineGridGeometry\([^]*?\n\}/);
 assert.ok(match,'timeline grid geometry should be computed from ruler time');
 return runInNewContext(`${match[0]}\ntimelineGridGeometry(${start},${span},${width},${step})`);
}
test('live ruler positions snap to physical pixels without changing static positioning',()=>{
 const match=app.match(/function rulerPixelPosition\([^]*?\n\}/);assert.ok(match,'ruler position helper exists');
 const f=runInNewContext(`${match[0]}\nrulerPixelPosition`);
 assert.equal(f(10.26,2,true),10.5);assert.equal(f(10.26,1,true),10);assert.equal(f(10.26,2,false),10.26);
});
test('grid lines align with major time markers while panning and zooming',()=>{
 for(const [start,span,width,step] of [[1000,600,900,120],[1025,600,900,120],[1025,60,550,10],[100000,86400,1100,10800]]) {
  const {spacing,offset}=geometry(start,span,width,step);
  assert.ok(spacing>0);
  for(let time=Math.ceil(start/step)*step;time<=start+span;time+=step){
   const marker=(time-start)/span*width;
   const gridIndex=Math.round((marker-offset)/spacing);
   assert.ok(Math.abs(marker-(offset+gridIndex*spacing))<1e-7,`grid misaligned at ${time}`);
  }
 }
});
test('timed playback updates ruler and grid together on animation frames',()=>{
 const match=app.match(/function updatePlaybackRulerFrame\([^]*?\n\}/);
 assert.ok(match,'timed playback should update the ruler on animation frames');
 const ctx={playbackRulerFrame:5,playbackRunning:true,playbackSpeed:'16',mode:'timeline',liveTrack:false,playbackClockTime:1000,playbackClockAt:0,playbackQueue:[],span:60,start:0,performance:{now:()=>500},requestAnimationFrame:()=>7,$:()=>({querySelector:()=>({})}),syncRulerTicks:(_lane,at)=>{ctx.renderedStart=at}};
 runInNewContext(match[0]+'\nupdatePlaybackRulerFrame();',ctx);
 assert.equal(ctx.renderedStart,978);
 assert.equal(ctx.start,0);
 assert.equal(ctx.playbackRulerFrame,7);
 assert.match(html,/#board\s+\.row:first-child\s+\.playback-ruler\s+\.tick\{transition:none\}/);
 ctx.playbackQueue=[[0,1005]];
 runInNewContext('updatePlaybackRulerFrame();',ctx);
 assert.equal(ctx.renderedStart,975,'ruler cannot advance past final message');
 ctx.playbackRunning=false;ctx.renderedStart=null;
 runInNewContext('updatePlaybackRulerFrame();',ctx);
 assert.equal(ctx.renderedStart,0,'paused ruler must return to the actual paused window');
 assert.equal(ctx.playbackRulerFrame,0);
});
test('grid pattern is driven by ruler geometry rather than fixed fifths',()=>{
 assert.match(app,/--timeline-grid-spacing/);
 assert.match(app,/--timeline-grid-offset/);
 assert.match(html,/background-size:\s*var\(--timeline-grid-spacing/);
 assert.match(html,/background-position:\s*var\(--timeline-grid-offset/);
});
test('grid properties reach lanes without being inherited by bubbles',()=>{
 for(const name of ['--timeline-grid-spacing','--timeline-grid-offset']) assert.match(html,new RegExp(`@property ${name}\\{syntax:"\\*";inherits:false\\}`));
 assert.match(html,/#board>\.row,#board>\.row>\.lane\{--timeline-grid-spacing:inherit;--timeline-grid-offset:inherit\}/);
});
