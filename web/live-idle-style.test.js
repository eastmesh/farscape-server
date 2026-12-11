import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const code=app.slice(app.indexOf('function timelineGridGeometry('),app.indexOf('function revealLiveMarker('));
test('unchanged live ruler positions do not rewrite styles while pixel movement remains visible',()=>{
 let writes=0;
 const style=()=>new Proxy({getPropertyValue(k){return this[k]||''},setProperty(k,v){this[k]=v}},{set(o,k,v){writes++;o[k]=v;return true}});
 const tick={dataset:{tickTime:'100'},style:style(),hidden:false,classList:{toggle(){},contains:()=>true}};
 const marker={style:style()}; const lane={clientWidth:500,querySelectorAll:()=>[tick],querySelector:()=>marker};
 const board={style:style()};
 const ctx={span:600,liveTrack:true,liveMarkerFraction:.5,window:{devicePixelRatio:1},$:()=>board,rulerTickStep:()=>60,positionRulerSky(){}};
 runInNewContext(code,ctx);ctx.positionRulerTicks(lane,0);writes=0;
 ctx.positionRulerTicks(lane,.1);assert.equal(writes,0,'subpixel frame should not mutate unchanged styles');
 ctx.positionRulerTicks(lane,2);assert.ok(writes>0,'pixel movement updates positions');
});
