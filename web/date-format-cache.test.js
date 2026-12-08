const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const app=fs.readFileSync(__dirname+'/app.js','utf8');
function load(extra={}){
  const ctx={Intl,Date,JSON,Map,live:true,timeFormat:'24',clockLayout:'seconds',span:600,...extra};
  vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('const dateFormats='),app.indexOf('function renderPlayheadTime(')),ctx);
  const line=name=>app.slice(app.indexOf(name),app.indexOf('\n',app.indexOf(name)));
  vm.runInContext(`${line('const clock = ')}\n${line('const tickLabel = ')}\nthis.clock=clock;this.tickLabel=tickLabel;this.dateFormats=dateFormats;`,ctx);
  return ctx;
}

test('cached formatters match toLocaleTimeString and toLocaleString', () => {
  const t=1796679033;
  for(const timeFormat of ['24','12']) {
    const ctx=load({timeFormat});
    assert.equal(ctx.clock(t),new Date(t*1000).toLocaleTimeString([],{hour12:timeFormat==='12'}));
    for(const clockLayout of ['minutes','seconds','milliseconds']) {
      ctx.clockLayout=clockLayout;
      const options={hour:'2-digit',minute:'2-digit',hour12:timeFormat==='12'};
      if(clockLayout!=='minutes') options.second='2-digit';
      if(clockLayout==='milliseconds') options.fractionalSecondDigits=3;
      assert.equal(ctx.playheadClockText(t+.25),new Date((t+.25)*1000).toLocaleTimeString([],options));
    }
    ctx.span=86400;
    assert.equal(ctx.tickLabel(t),new Date(t*1000).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}));
  }
  const demo=load({live:false});
  assert.equal(demo.clock(90),new Date(Date.UTC(2000,0,1,14,0,90)).toLocaleTimeString([],{hour12:false,timeZone:'UTC'}));
});

test('one formatter is kept per set of options', () => {
  const ctx=load();
  for(let i=0;i<50;i++) ctx.clock(1796679033+i);
  assert.equal(ctx.dateFormats.size,1);
});
