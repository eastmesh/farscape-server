const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
const code=source.slice(source.indexOf('function messageSampleClip('),source.indexOf('function styleMessageActionsForTrack('));
function sandbox(rows){
  const style=()=>{const props={};return {props,setProperty:(k,v)=>props[k]=v};};
  const ctx={trackKey:(kind,id)=>`${kind}:${id}`,trackColor:()=>'#79bdf2',trackInk:()=>'#000',trackShade:()=>'#123',
    $:()=>({querySelectorAll:sel=>rows.filter(r=>sel.includes('group-message-row')?r.groupRow:!r.groupRow)}),
    document:{createElement:()=>({style:style()})}};
  vm.createContext(ctx);vm.runInContext(code,ctx);return ctx;
}
test('a track folded into a collapsed group samples its colours from the group bar',()=>{
  const bar={},ctx=sandbox([{groupRow:true,dataset:{groupKeys:'channel:1 channel:2'},querySelector:sel=>sel==='.track-group-bar'?bar:null}]);
  const sample=ctx.messageSampleClip('channel',2);
  assert.equal(sample.lane,bar,'the sample is drawn where the message is');
  assert.equal(sample.style.props['--track'],'#79bdf2','with the track colour its grouped clip carries');
});
test('a track with its own row samples from its lane and keeps the row colours',()=>{
  const lane={},ctx=sandbox([{dataset:{trackKey:'channel:2'},querySelector:()=>lane}]);
  const sample=ctx.messageSampleClip('channel',2);
  assert.equal(sample.lane,lane);assert.equal(sample.style.props['--track'],undefined);
});
test('a track that is not drawn at all has no sample',()=>{assert.equal(sandbox([]).messageSampleClip('channel',9),null);});
