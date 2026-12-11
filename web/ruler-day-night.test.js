// Day and night on the time ruler (Settings → Timeline → Time ruler): the sky's light follows the time of day, ticks
// take ink that reads on it, and a sun marks midday and a moon midnight.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const code=app.slice(app.indexOf('let rulerDayNight=false;'),app.indexOf('function renderRulerTicks('));
const ink=app.slice(app.indexOf('function readableInk('),app.indexOf('function trackInk('));
function load(live){const ctx={live,Date,Math};vm.createContext(ctx);vm.runInContext(ink+code+';this.api={rulerDaylight,rulerSkyRgb,rulerDayStart,rulerNextDayStart,readableInk};',ctx);return ctx.api;}

test('dark at midnight, light at midday, on the local clock when live',()=>{
 const api=load(true),day=new Date(2026,11,9).getTime()/1000;
 assert.ok(api.rulerDaylight(day)<.01,'midnight');
 assert.ok(api.rulerDaylight(day+12*3600)>.99,'midday');
 assert.ok(Math.abs(api.rulerDaylight(day+6*3600)-.5)<.01,'dawn is halfway');
 assert.equal(api.rulerDayStart(day+5*3600),day);
 assert.equal(api.rulerNextDayStart(day),new Date(2026,11,10).getTime()/1000);
});

test('the sample timeline keeps its own day, which starts its clock at 14:00',()=>{
 const api=load(false);
 assert.equal(api.rulerDayStart(0),-14*3600);
 assert.ok(api.rulerDaylight(-2*3600)>.99,'its noon');
});

test('ticks read on the sky at every hour',()=>{
 const api=load(true);
 for(let h=0;h<=1;h+=1/48){const [r,g,b]=api.rulerSkyRgb(h);assert.ok(['#000','#111','#fff'].includes(api.readableInk(r,g,b)));}
 assert.equal(api.readableInk(...api.rulerSkyRgb(0)),'#fff');assert.equal(api.readableInk(...api.rulerSkyRgb(1)),'#111');
});

test('Settings offer it, off by default, and the profile keeps it',()=>{
 assert.match(html,/<input id="rulerDayNight" type="checkbox"> Show day and night on the time ruler/);
 assert.match(app,/rulerDayNight=localStorage\.getItem\('rulerDayNight'\)==='on'/);
 assert.match(app,/'rulerPlayheadClock','rulerDayNight',/);
 assert.match(app,/renderRulerSky\(lane,base-step,base\+span\+2\*step\)/,'the band covers the ruler until the next redraw');
});
