const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const storeCode=app.slice(app.indexOf("const TRACK_GROUPS_STORAGE="),app.indexOf("try {\n  const saved=localStorage.getItem(TRACK_HEIGHT_LINES_STORAGE)"));
function load(values=new Map()){
 const localStorage={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,v)};
 const ctx={localStorage,values,timeline(){},refreshPlaybackQueue(){},$:()=>({querySelector:()=>null})};
 vm.createContext(ctx);vm.runInContext(storeCode+';this.state=()=>({trackGroups,trackGroupAssignments,collapsedTrackGroups});',ctx);return ctx;
}
const order=units=>[...units].map(u=>u.group?`${u.group}[${u.items.join(',')}]`:u.items[0]);

test('groups sit at their first member and keep member order',()=>{
 const {timelineTrackUnits}=load(),groups={b:'g',d:'g'};
 assert.deepEqual(order(timelineTrackUnits(['a','b','c','d','e'],k=>groups[k]||null)),['a','g[b,d]','c','e']);
});

test('tracks move within their group, ungrouped tracks and groups move past whole units',()=>{
 const {moveTimelineUnit}=load(),groups={b:'g',d:'g'},of=k=>groups[k]||null,keys=['a','b','c','d','e'];
 assert.deepEqual([...moveTimelineUnit(keys,of,'d',-1)],['a','d','b','c','e']);
 assert.equal(moveTimelineUnit(keys,of,'b',-1),null,'a grouped track cannot leave its group');
 assert.deepEqual([...moveTimelineUnit(keys,of,'a',1)],['b','d','a','c','e']);
 assert.deepEqual([...moveTimelineUnit(keys,of,'c',-1)],['a','c','b','d','e']);
 assert.deepEqual([...moveTimelineUnit(keys,of,'group:g',1)],['a','c','b','d','e']);
 assert.equal(moveTimelineUnit(keys,of,'e',1),null);
});

test('groups, assignments and collapsed state persist and drop invalid data',()=>{
 const values=new Map();let ctx=load(values);
 const g=ctx.createTrackGroup('  Local nets  ','📡');ctx.setTrackGroup('channel:2',g.id);ctx.setTrackGroup('dm:4',g.id);ctx.toggleTrackGroupCollapsed(g.id);
 ctx=load(values);let s=ctx.state();
 assert.equal(s.trackGroups[0].name,'Local nets');assert.equal(s.trackGroups[0].emoji,'📡');
 assert.equal(ctx.trackGroupOf('channel:2'),g.id);assert.ok(s.collapsedTrackGroups.has(g.id));
 ctx.updateTrackGroup(g.id,{emoji:'🛰️',name:''});assert.equal(ctx.trackGroupById(g.id).name,'Local nets');assert.equal(ctx.trackGroupById(g.id).emoji,'🛰️');
 ctx.deleteTrackGroup(g.id);ctx=load(values);s=ctx.state();
 assert.equal(s.trackGroups.length,0);assert.equal(ctx.trackGroupOf('channel:2'),null);assert.equal(s.collapsedTrackGroups.size,0);
 values.set('farscape.track-groups.v1','[{"id":"ok1","name":"A"},{"id":"bad id","name":"B"},{"id":"ok1","name":"dup"}]');
 values.set('farscape.track-group-assignments.v1','{"channel:1":"ok1","channel:2":"missing","nonsense":"ok1"}');
 s=load(values).state();assert.deepEqual([...s.trackGroups.map(g=>g.id)],['ok1']);assert.deepEqual({...s.trackGroupAssignments},{'channel:1':'ok1'});
});

test('palette dialog offers none, existing and new groups; settings has a Groups page',()=>{
 assert.match(html,/<select id="channelSettingsGroup"><option value="">None<\/option><option value="__new">New group…<\/option><\/select>/);
 for(const id of ['channelSettingsNewGroupName','channelSettingsNewGroupEmoji','channelSettingsNewGroupCreate','trackGroupName','trackGroupEmoji','trackGroupAdd','trackGroupList'])assert.ok(html.includes(`id="${id}"`),id);
 assert.match(html,/data-settings-tab="groups"/);assert.match(html,/data-settings-page="groups"/);
 assert.match(app,/new Option\('None',''\),\.\.\.trackGroups\.map/);assert.match(app,/prepareChannelSettingsGroup\(kind,i\)/);
});

test('timeline renders each group bar before its tracks and skips collapsed tracks',()=>{
 assert.match(app,/if\(unit\.group\) displayRows\.push\(\{groupBar:unit\.group,items:unit\.items\}\);/);
 assert.match(app,/if\(!unit\.group \|\| \(!focusedGroup && !collapsedTrackGroups\.has\(unit\.group\)\)\)/);
 assert.match(app,/for\(const entry of displayRows\) \{\n    if\(entry\.groupBar\) \{\n      const focused=entry\.groupBar===focusedGroup,bar=groupRow\(entry\.groupBar,entry\.items,focused\);/);
});

test('groups keep a colour that can be set on creation and edited later',()=>{
 const values=new Map();let ctx=load(values);
 const g=ctx.createTrackGroup('Nets','','#AABBCC');assert.equal(g.color,'#aabbcc');
 assert.equal(ctx.createTrackGroup('Plain').color,'','no colour means the bar follows its first track');
 ctx.updateTrackGroup(g.id,{color:'#112233'});ctx=load(values);assert.equal(ctx.trackGroupById(g.id).color,'#112233');
 ctx.updateTrackGroup(g.id,{color:'red'});assert.equal(ctx.trackGroupById(g.id).color,'','invalid colours are dropped');
 values.set('farscape.track-groups.v1','[{"id":"a","name":"A","color":"#123456"},{"id":"b","name":"B","color":"url(x)"},{"id":"c","name":"C"}]');
 assert.deepEqual([...load(values).state().trackGroups.map(g=>g.color)],['#123456','','']);
 for(const id of ['trackGroupColor','channelSettingsNewGroupColor'])assert.match(html,new RegExp(`id="${id}" type="color"`),id);
 assert.match(app,/const color=group\.color\|\|trackColor\(items\[0\]\.kind,items\[0\]\.id\);/);
 assert.match(app,/updateTrackGroup\(group\.id,\{color:color\.value\}\)/);
});

test('collapsed group bars can show their tracks\' messages',()=>{
 const values=new Map();let ctx=load(values);
 assert.equal(vm.runInContext('showCollapsedGroupMessages',ctx),false,'off by default');
 ctx.setShowCollapsedGroupMessages(true);assert.equal(values.get('farscape.collapsed-group-messages.v1'),'on');
 ctx=load(values);assert.equal(vm.runInContext('showCollapsedGroupMessages',ctx),true);
 assert.match(html,/<input id="showCollapsedGroupMessages" type="checkbox"> Show messages in collapsed group bars/);
 assert.match(app,/if\(!focused && \(!collapsed \|\| !showCollapsedGroupMessages\)\) return null;/);
 assert.match(app,/trackRows\.push\(\{lane:bar,i:null,kind:null,trackIds:entry\.items\.map\(t=>t\.id\),rowHeight,clipInset:lines===1&&!focused\?0:3\}\);/);
 assert.match(html,/:is\(\.row\[data-track-key\],\.row\.group-message-row\) \.clip\{/);
 const merged=app.slice(app.indexOf('const compareMessages='),app.indexOf('function newestTime'));
 const c={Map};vm.createContext(c);vm.runInContext(`var data=[[1,30],[2,20],[1,10]];${merged};this.setData=d=>{data=d;};`,c);
 const bar={trackIds:[1,2]},first=c.timelineRowMessages(bar);
 assert.deepEqual([...first.map(m=>m[1])],[10,20,30]);
 assert.deepEqual([...c.timelineRowMessages({i:2}).map(m=>m[1])],[20]);
 assert.equal(c.timelineRowMessages(bar),first,'a redraw reuses the merged list');
 c.setData([[1,30],[2,20],[1,10],[2,40]]);
 assert.deepEqual([...c.timelineRowMessages(bar).map(m=>m[1])],[10,20,30,40],'new messages rebuild it');
});

const fnSource=name=>{const start=app.indexOf(`function ${name}(`);let depth=0,i=app.indexOf('{',start);for(;i<app.length;i++){if(app[i]==='{')depth++;else if(app[i]==='}'&&--depth===0)break;}return app.slice(start,i+1);};

test('group bars follow the global track height unless they have their own',()=>{
 const values=new Map();let ctx=load(values);ctx.trackHeightLines=3;
 const g=ctx.createTrackGroup('Nets');assert.equal(g.heightLines,null,'new groups follow the global height');
 assert.equal(ctx.trackGroupHeightLines(g),3);
 ctx.updateTrackGroup(g.id,{heightLines:5});ctx=load(values);ctx.trackHeightLines=3;assert.equal(ctx.trackGroupHeightLines(ctx.trackGroupById(g.id)),5);
 ctx.updateTrackGroup(g.id,{heightLines:0});assert.equal(ctx.trackGroupById(g.id).heightLines,null,'invalid heights fall back to the global height');
 values.set('farscape.track-groups.v1','[{"id":"a","name":"A","heightLines":4},{"id":"b","name":"B","heightLines":"x"},{"id":"c","name":"C","lines":1}]');
 assert.deepEqual([...load(values).state().trackGroups.map(g=>g.heightLines)],[4,null,null],'the old collapsed-bar `lines` field no longer pins a height');
 // Setting a group to the global height clears its override; the slider and reset clear them all.
 ctx=load(values);ctx.trackHeightLines=4;
 vm.runInContext(fnSource('normalizeTrackHeight')+fnSource('setTrackGroupHeight')+fnSource('resetTrackGroupHeights'),ctx);
 ctx.setTrackGroupHeight('c',6);assert.equal(ctx.trackGroupById('c').heightLines,6);
 ctx.setTrackGroupHeight('a',4);assert.equal(ctx.trackGroupById('a').heightLines,null);
 ctx.resetTrackGroupHeights();assert.deepEqual([...ctx.state().trackGroups.map(g=>g.heightLines)],[null,null,null]);
 assert.match(fnSource('setGlobalTrackHeight'),/resetTrackGroupHeights\(\)/,'the height slider resizes groups too');
 assert.match(fnSource('resetAllTrackHeights'),/resetTrackGroupHeights\(\)/);
 assert.match(app,/const lines=collapsed\?trackGroupHeightLines\(group\):1,rowHeight=focused\?focusedRowHeight\(lines\):trackHeightForLines\(lines,mobileTracks\);\n    r\.classList\.toggle\('compact-track-row',lines===1&&!focused\);[^\n]*\n    bar\.style\.height=bar\.style\.minHeight=`\$\{focused\?rowHeight:rowHeight\+2\}px`;/,'a closed group bar takes its height; an open one is a single line');
 assert.match(app,/header\.append\(toggle,actions,heightControls,\.\.\.\(collapsed&&!focused\?\[resize\]:\[\]\)\);/,'only a closed group bar can be resized');
 assert.match(app,/resize\.setAttribute\('aria-label',`Resize group: \$\{group\.name\}`\)/);
 assert.match(app,/const groupRowEl=resize\.closest\('\.row\[data-track-group-row\]'\);/,'any group bar can be drag-resized');
 assert.match(app,/trackResize=\{id:e\.pointerId,row:groupRowEl,handle:resize,kind:'group',groupId/);
 assert.match(app,/setTrackGroupHeight\(state\.groupId,state\.currentLines\)/);
});

test('groups have a bar style that persists and falls back to stripes',()=>{
 const values=new Map();let ctx=load(values);
 assert.equal(ctx.createTrackGroup('A').style,'stripes');
 const g=ctx.createTrackGroup('B','','','checker');assert.equal(g.style,'checker');
 ctx.updateTrackGroup(g.id,{style:'fade'});ctx=load(values);assert.equal(ctx.trackGroupById(g.id).style,'fade');
 ctx.updateTrackGroup(g.id,{style:'nonsense'});assert.equal(ctx.trackGroupById(g.id).style,'stripes');
 const styles=vm.runInContext('TRACK_GROUP_STYLES.map(([id])=>id)',ctx);
 assert.deepEqual([...styles],['stripes','checker','fade','band','split','solid']);
 for(const style of styles.filter(s=>s!=='stripes'))assert.match(html,new RegExp(`\\[data-group-style="${style}"\\] \\.track-group-bar\\{background:`),style);
 assert.match(app,/r\.dataset\.groupStyle=group\.style;/);
 assert.match(html,/<select id="trackGroupStyle"><\/select>/);assert.match(html,/<select id="trackGroupSettingsStyle"><\/select>/);
});

test('group headers have the same reorder, hide and palette controls as tracks',()=>{
 assert.match(app,/actions\.append\(reorder,hide,colorButton\);\n    const heightControls=element\('div','','track-height-controls'\);\n    heightControls\.hidden=!showTrackHeightButtons;\n    const decrease=element\('button','−','track-height-decrease'\)[^\n]*\n[^\n]*decrease\.disabled=lines<=1;/,'groups use the track action strip and height buttons');
 assert.match(app,/header\.append\(toggle,actions,heightControls,\.\.\.\(collapsed&&!focused\?\[resize\]:\[\]\)\);/);
 assert.match(app,/colorButton\.onclick=e=>\{e\.stopPropagation\(\);openTrackGroupSettings\(id\);\};/,'the palette opens the group settings dialog');
 for(const id of ['trackGroupSettingsDialog','trackGroupSettingsName','trackGroupSettingsEmoji','trackGroupSettingsColor','trackGroupSettingsFollow','trackGroupSettingsStyle','trackGroupSettingsDelete'])assert.ok(html.includes(`id="${id}"`),id);
 assert.match(app,/hide\.setAttribute\('aria-pressed',String\(isHidden\)\);/);
 // Hide toggles like a track's: hide the group's tracks, then unhide them.
 const c={hiddenTracks:new Set(['dm:9']),trackKey:(k,i)=>`${k}:${i}`,persistHiddenTracks(){},timeline(){},refreshPlaybackQueue(){}};
 vm.createContext(c);vm.runInContext(fnSource('trackGroupHidden')+fnSource('hideTrackGroup'),c);
 const items=[{kind:'channel',id:1},{kind:'dm',id:2}];
 c.hideTrackGroup(items);assert.deepEqual([...c.hiddenTracks].sort(),['channel:1','dm:2','dm:9']);assert.equal(c.trackGroupHidden(items),true);
 c.hideTrackGroup(items);assert.deepEqual([...c.hiddenTracks],['dm:9']);assert.equal(c.trackGroupHidden(items),false);
});

test('group labels follow the channel label setting and auto emoji sizing',()=>{
 const fill=app.slice(app.indexOf('function fillTrackGroupLabel('),app.indexOf('function channelTrackLabel('));
 const el=(tag,text,cls)=>({text,cls});
 const run=(mode,emoji)=>{const toggle={children:[],classList:{add(){}},replaceChildren(...c){this.children=c;},append(...c){this.children.push(...c);}};
  const c={element:el,channelLabelMode:mode,trackEmojiMark:t=>el('span',t,'track-emoji')};vm.createContext(c);vm.runInContext(fill,c);c.fillTrackGroupLabel(toggle,{name:'Nets',emoji},false);return toggle.children.map(n=>n.cls);};
 assert.deepEqual(run('emoji','📡'),['track-group-chevron','track-emoji'],'emoji mode hides the name');
 assert.deepEqual(run('emoji-name','📡'),['track-group-chevron','track-emoji','track-group-name']);
 assert.deepEqual(run('name','📡'),['track-group-chevron','track-group-name']);
 assert.deepEqual(run('emoji',''),['track-group-chevron','track-group-name'],'no emoji falls back to the name');
 assert.match(app,/fitAutoTrackEmojis\(\[\.\.\.namedTrackRows,\.\.\.\[\.\.\.board\.querySelectorAll\('\.row\[data-track-group-row\] > \.track-group-bar'\)\]/,'auto size fits group emojis');
 assert.match(app,/querySelectorAll\('\.row\[data-track-key\] > \.lane,\.row\[data-track-group-row\] > \.track-group-bar'\)/,'and refits them on resize');
 assert.match(app,/label\.querySelector\('\.track-type-icon,\.track-group-chevron'\)/);
 assert.match(html,/#board :is\(\.row\[data-track-key\],\.row\.track-group-row\):not\(\.compact-track-row\) \.track-header \.name\.has-track-emoji\{height:auto\}/);
});
test('a group bar works the timeline like a lane; only the group name collapses it',()=>{
 assert.match(app,/const timelineLanes='\.lane,\.track-group-bar';/);
 for(const handler of ["board.addEventListener('wheel', e => {\n  const lane=e.target.closest(timelineLanes);","const lane = e.target.closest(timelineLanes);\n  if (!lane || e.target.closest('button')","board.addEventListener('gesturestart',e=>{if(!e.target.closest?.(timelineLanes))return;"])assert.ok(app.includes(handler),handler);
 const groupRow=app.slice(app.indexOf('function groupRow('),app.indexOf("const ruler = existingRuler"));
 assert.doesNotMatch(groupRow,/bar\.onclick/,'tapping or dragging the bar no longer collapses the group');
 assert.match(groupRow,/toggle\.onclick=e=>trackEmojiClick\(e,\(\)=>focused\?toggleTrackFocus\(key\):toggleTrackGroupCollapsed\(id\)/);
 assert.match(html,/\.track-group-bar\{[^}]*cursor:grab;touch-action:pan-y;/);
});

test('double-clicking a group bar focuses the group: one bar of all its messages fills the timeline',()=>{
 assert.match(app,/const focusedGroup=focusedTrackKey\?\.startsWith\('group:'\) \? focusedTrackKey\.slice\(6\) : null;/);
 assert.match(app,/if\(focusedTrackKey\?\.startsWith\('group:'\) && !trackGroupById\(focusedTrackKey\.slice\(6\)\)\)\{focusedTrackKey=null;/,'a deleted group lets go of the focus');
 const groupRow=app.slice(app.indexOf('function groupRow('),app.indexOf("const ruler = existingRuler"));
 assert.match(groupRow,/collapsed=focused\|\|collapsedTrackGroups\.has\(id\)/,'a focused group shows as one bar, open or closed');
 assert.match(groupRow,/if\(focused\)heightControls\.hidden=true;/);
 assert.match(groupRow,/header\.addEventListener\('click',e=>\{if\(!e\.target\.closest\('button,input,\.track-resize-edge'\)\)selectTrackGroup\(id\);\}\);/,'the empty header selects it, as a track header does');
 assert.match(groupRow,/r\.classList\.toggle\('active',selectedTrackGroup===id\)/);
 // The bar runs through the same tap code as a track's lane, timed by the page so touch works.
 const end=app.slice(app.indexOf('function endDrag('),app.indexOf("for (const type of ['pointerup','pointercancel','lostpointercapture'])"));
 const now={t:0},tasks=[],c={lastTrackTap:null,trackTapTimer:0,trackClickAction:'select',focused:[],selected:[],cue:[],performance:{now:()=>now.t},
  tapTime:e=>e&&e.timeStamp>0?e.timeStamp:now.t,liveTrack:false,reorderDrag:null,trackResize:null,Math,
  board:{classList:{remove(){}}},drag:null,toggleTrackFocus:k=>c.focused.push(k),selectTrackGroup:id=>c.selected.push(id),selectTrack:i=>c.selected.push(i),
  handleTimelineBackgroundClick:()=>c.cue.push(1),setTimeout:fn=>{tasks.push(fn);return tasks.length},clearTimeout:id=>{tasks[id-1]=null;}};
 vm.createContext(c);vm.runInContext(end,c);
 const bar=id=>({classList:{contains:k=>k==='track-group-bar'},closest:()=>({dataset:{trackGroupRow:id}})});
 const tap=(lane,t,x=10,stamp)=>{now.t=t;c.drag={id:1,lane,moved:false,hasClip:false};c.endDrag({type:'pointerup',pointerId:1,clientX:x,clientY:10,timeStamp:stamp});};
 const flush=()=>{for(const fn of tasks.splice(0))fn?.();};
 tap(bar('a'),0);assert.deepEqual([...c.selected],['a'],'one tap selects the group');assert.equal(c.cue.length,0,'and leaves the cue alone, so nothing redraws');
 tap(bar('a'),300,12);flush();assert.deepEqual([...c.focused],['group:a'],'two taps focus it');
 now.t=1000;tap(bar('a'),1000);tap(bar('b'),1200);tap(bar('b'),2000);flush();
 assert.deepEqual([...c.focused],['group:a'],'another bar, or too slow, is not a double tap');
 // On a slow device a redraw can delay the second handler; the taps' own times still count.
 c.lastTrackTap=null;tap(bar('a'),5000,10,5000);tap(bar('a'),5900,10,5250);flush();
 assert.deepEqual([...c.focused],['group:a','group:a'],'timed by the events, not by when they were handled');
 tap({classList:{contains:()=>false}},9000);assert.equal(c.cue.length,1,'the ruler still sets the cue');
 assert.match(app,/const tapTime=e=>e&&e\.timeStamp>0\?e\.timeStamp:performance\.now\(\);/);
});
test('in the compact track column a group header is cut to its bar, as a track header is, so the bar fills the row',()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 assert.match(html,/body\.compact-track-column #board \.row\.track-group-row \.track-header\{overflow:hidden;max-height:var\(--group-bar-height,none\)\}/);
 assert.match(app,/bar\.style\.height=bar\.style\.minHeight=`\$\{focused\?rowHeight:rowHeight\+2\}px`;r\.style\.setProperty\('--group-bar-height',bar\.style\.height\);/);
 assert.match(app,/groupBar\.style\.height=groupBar\.style\.minHeight=`\$\{height\+2\}px`;row\.style\.setProperty\('--group-bar-height',groupBar\.style\.height\);/,'and while its edge is dragged');
});

test('dragging one track by its handle into a group joins it, and out of one leaves it',()=>{
 const vm=require('node:vm'),src=require('node:fs').readFileSync(__dirname+'/app.js','utf8');
 // A board of rows: a plain track, a group bar with one member, then another plain track.
 const board={children:[],insertBefore(node,ref){const list=this.children;const i=list.indexOf(node);if(i>=0)list.splice(i,1);const j=ref?list.indexOf(ref):list.length;list.splice(j<0?list.length:j,0,node);}};
 const row=(data,top)=>{const r={dataset:data,classList:{on:false,toggle(c,v){this.on=v;}},top,getBoundingClientRect(){return {top:this.top,bottom:this.top+100,height:100};},matches:()=>true,after(n){board.insertBefore(n,board.children[board.children.indexOf(this)+1]||null);}};
  Object.defineProperty(r,'previousElementSibling',{get(){return board.children[board.children.indexOf(r)-1]||null;}});
  Object.defineProperty(r,'nextElementSibling',{get(){return board.children[board.children.indexOf(r)+1]||null;}});return r;};
 const a=row({trackKey:'channel:0'},0),bar=row({trackGroupRow:'g1'},100),m=row({trackKey:'channel:1',trackGroup:'g1'},200),b=row({trackKey:'channel:2'},300);
 board.children.push(a,bar,m,b);board.querySelectorAll=()=>[bar];
 const ctx={$:()=>board};vm.createContext(ctx);
 vm.runInContext(src.slice(src.indexOf('function dragTrackOver('),src.indexOf('function reorderBlockElements(')),ctx);
 const order=()=>board.children.map(r=>r.dataset.trackKey||'bar').join(' ');
 const state={row:b};
 ctx.dragTrackOver(state,m,280);assert.equal(order(),'channel:0 bar channel:1 channel:2');assert.equal(state.group,'g1','below a member joins its group');assert.equal(bar.classList.on,true,'and outlines the bar');
 ctx.dragTrackOver(state,bar,180);assert.equal(order(),'channel:0 bar channel:2 channel:1');assert.equal(state.group,'g1','the lower half of the bar joins as the first track');
 ctx.dragTrackOver(state,bar,120);assert.equal(order(),'channel:0 channel:2 bar channel:1');assert.equal(state.group,null,'the upper half goes above the group, ungrouped');assert.equal(bar.classList.on,false);
 ctx.dragTrackOver(state,a,20);assert.equal(order(),'channel:2 channel:0 bar channel:1');assert.equal(state.group,null);
 ctx.dragTrackOver(state,null,900);assert.equal(order(),'channel:0 bar channel:1 channel:2');assert.equal(state.group,null,'below the last track is the end, ungrouped');
 assert.match(src,/regrouped=!!key && e\.type==='pointerup' && state\.moved && state\.group!==undefined && state\.group!==trackGroupOf\(key\);\n    if\(regrouped\)\{setTrackGroup\(key,state\.group\);/);
});
