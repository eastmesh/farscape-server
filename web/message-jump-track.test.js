const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8');
const code=app.slice(app.indexOf('function selectedGroupTrackKeys('),app.indexOf('function activeTrackJumpMessage('));
const load=extra=>{const ctx={selectedTrackGroup:null,trackKind:()=>'channel',trackKey:(k,id)=>`${k}:${id}`,...extra};vm.createContext(ctx);vm.runInContext(code+';this.q=playbackQueueTrackIndex;this.inGroup=messagesForActiveTrack;',ctx);return ctx;};
const m=(id,time,n)=>[id,time,'s','t',n];

test('during playback, previous and next skip messages from other tracks',()=>{
 const queue=[m(0,1,0),m(1,2,0),m(2,3,0),m(1,4,1),m(0,5,1)];
 const ctx=load({channel:()=>1,playbackQueue:queue,playbackIndex:0});
 assert.equal(ctx.q(1),1);ctx.playbackIndex=1;assert.equal(ctx.q(1),3);assert.equal(ctx.q(-1),-1);
 ctx.playbackIndex=4;assert.equal(ctx.q(-1),3);ctx.playbackIndex=3;assert.equal(ctx.q(1),-1,'no later message in the selected track');
});

test('outside playback, jumps stay in the selected track and start from the current position',()=>{
 const {activeTrackJumpTarget:jump}=load({});const list=[m(1,10,0),m(1,20,1),m(1,30,2)];
 assert.equal(jump(list,1,{selected:list[1],reference:20}),list[2]);
 assert.equal(jump(list,-1,{selected:list[0],reference:10}),null);
 assert.equal(jump(list,1,{selected:null,reference:15}),list[1],'a message in another track at 15s: next is this track’s next after it');
 assert.equal(jump(list,-1,{selected:null,reference:15}),list[0]);
 assert.equal(jump(list,1,{selected:null,reference:35}),null);
 assert.equal(jump(list,-1,{selected:null,reference:NaN}),list[2]);
 assert.equal(jump([],1,{selected:null,reference:0}),null);
});

test('a selected group whose bar shows messages is the track previous and next step through',()=>{
 const queue=[m(0,1,0),m(1,2,0),m(2,3,0),m(3,4,0),m(1,5,1)];
 const rows=[{dataset:{trackGroupRow:'g',groupKeys:'channel:1 channel:2'}}];
 const lists={0:[queue[0]],1:[queue[1],queue[4]],2:[queue[2]],3:[queue[3]]};
 const ctx=load({channel:()=>0,selectedTrackGroup:'g',$:()=>({querySelectorAll:()=>rows}),playbackQueue:queue,playbackIndex:0,
  trackMessages:id=>lists[id]||[],compareMessages:(a,b)=>a[1]-b[1]});
 assert.equal(ctx.q(1),1);ctx.playbackIndex=1;assert.equal(ctx.q(1),2,'the next message from any of its tracks');
 ctx.playbackIndex=2;assert.equal(ctx.q(1),4,'skipping tracks outside the group');
 assert.deepEqual([...ctx.inGroup().map(x=>x[1])],[2,3,5],'merged in time order');
 rows.length=0;ctx.playbackIndex=0;assert.equal(ctx.q(1),-1,'once the bar no longer shows them, the selected track is used again');
 const app=fs.readFileSync(__dirname+'/app.js','utf8');
 assert.match(app,/if\(!inActiveTrack\(group\[0\]\) \|\| !selectedGroupTrackKeys\(\)\) selectTrack\(group\[0\]\[0\],false\);/,'jumping keeps the group selected');
 assert.match(app,/const ownSelection=selected && inActiveTrack\(selected\) \? selected : null;/);
});
