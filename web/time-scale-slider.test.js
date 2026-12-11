import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
test('time scale is hard limited and adjusted by a slider in the ruler',()=>{
 assert.match(app,/MIN_TIME_SPAN\s*=\s*60/);
 assert.match(app,/MAX_TIME_SPAN\s*=\s*86400/);
 assert.match(app,/zoomSlider/);
 assert.match(app,/Math\.max\(MIN_TIME_SPAN,\s*Math\.min\(MAX_TIME_SPAN/);
 assert.doesNotMatch(html, /data-op="(?:in|out|day)"/);
 // Only the slider, the wheel, pinches and the zoom shortcuts change the scale: showing a message keeps it.
 const inspect=app.slice(app.indexOf('function inspect('),app.indexOf('function read('));
 assert.match(inspect,/if\(jumpZoom\) span=/,'only when Zoom in when skipping to a message is on');
 assert.match(app,/existingRuler\?\.querySelector\('#zoomSlider'\)/);
 const shortcuts=readFileSync(new URL('./button-shortcuts.js',import.meta.url),'utf8');
 assert.match(shortcuts,/'context:zoomIn':'\+'/);
 assert.match(shortcuts,/zoom\(span\/1\.5\);timeline\(\)/);
});
test('ruler ticks are timestamp anchored and move in live mode',()=>{
 assert.match(app,/data-tick-time|dataset\.tickTime/);
 assert.match(app,/function positionRulerTicks\(lane,at=start\)/);
 assert.match(app,/tickTime\s*-\s*at/);
});

test('Previous, Next and search results centre the message without changing the time scale',()=>{
 const inspect=app.slice(app.indexOf('function inspect('),app.indexOf('function read('));
 const ctx={jumpZoom:false,MIN_TIME_SPAN:60,MAX_TIME_SPAN:86400,span:3600,start:0,selected:null,setFollow(){},inActiveTrack:()=>true,selectedGroupTrackKeys:()=>null,selectTrack(){},timeline(){},read(){}};
 vm.createContext(ctx);vm.runInContext(inspect+';this.inspect=inspect;',ctx);
 ctx.inspect([[1,50000,'A','hi']],[1,50000,'A','hi']);
 assert.equal(ctx.span,3600,'the scale stays');assert.equal(ctx.start,50000-1800,'the message is centred');
 ctx.jumpZoom=true;ctx.inspect([[1,50000,'A','hi']],[1,50000,'A','hi']);
 assert.equal(ctx.span,90,'with Zoom in when skipping to a message on, it zooms in as before');
});
