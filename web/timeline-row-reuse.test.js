const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const app=fs.readFileSync(__dirname+'/app.js','utf8');
function load(favourites=new Set()){
  const ctx={favoriteEmoji:'⭐',isFavoriteMessage:m=>favourites.has(m)};
  vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('function dmDelivery('),app.indexOf('function renderTimelineClipContent(')),ctx);
  return ctx;
}

test('a kept bubble is filled again whenever what it shows changes', () => {
  const favourites=new Set(),ctx=load(favourites);
  const message=[0,100,'Ann','hello',1,'Sent',null,true];
  const clip={messages:[message],visibleMessages:[message]};
  const key=ctx.timelineClipContentKey(clip,message);
  assert.equal(ctx.timelineClipContentKey(clip,[...message]),key,'an equal message keeps the bubble as it is');
  assert.notEqual(ctx.timelineClipContentKey(clip,[0,100,'Ann','hello!',1,'Sent',null,true]),key,'text');
  assert.notEqual(ctx.timelineClipContentKey(clip,[0,100,'Bob','hello',1,'Sent',null,true]),key,'author');
  assert.notEqual(ctx.timelineClipContentKey(clip,[0,100,'Ann','hello',1,'Failed',null,true]),key,'failed delivery');
  assert.notEqual(ctx.timelineClipContentKey({...clip,visibleMessages:[message,message]},message),key,'count shown in a merged bubble');
  favourites.add(message);
  assert.notEqual(ctx.timelineClipContentKey(clip,message),key,'favourite');
});

test('rendering a bubble records the key it was filled for', () => {
  const body=app.slice(app.indexOf('function renderTimelineClipContent('),app.indexOf('function renderTimelineClipContent(')+200);
  assert.match(body,/clip\.contentKey=timelineClipContentKey\(clip,message\)/);
  assert.match(app,/if\(b\.contentKey!==timelineClipContentKey\(b,m\)\) renderTimelineClipContent\(b,m\);/);
});

test('a kept track row starts its lane as a new one would', () => {
  const row=app.slice(app.indexOf('  function row(label, i, kind) {'),app.indexOf('    const title=element(i===undefined'));
  assert.match(row,/previousRows\.get\(trackKey\(kind,i\)\)/);
  assert.match(row,/removeProperty\('--timeline-pan-x'\)/);
  assert.match(row,/!liveTrack && lane\.style\.getPropertyValue\('--live-marker-right'\)\) lane\.style\.removeProperty\('--live-marker-right'\)/);
  assert.match(row,/lane\.timelineStackHeights=undefined/);
});
