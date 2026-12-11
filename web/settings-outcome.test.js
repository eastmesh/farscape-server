const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const slice=source.slice(source.indexOf('function radioStatus('),source.indexOf("let signature = '', refreshing = false;"));

// Runs the reporting code against /api/changes answers given in turn (the last one repeats).
function harness(answers){
  const fetched=[],line={textContent:'',dataset:{}};
  const context={
    $:id=>{assert.equal(id,'radioError');return line;},
    fetch:async url=>{fetched.push(url);const body=answers[Math.min(fetched.length,answers.length)-1];return {ok:true,json:async()=>body};},
    setTimeout:fn=>setTimeout(fn,0),Date,Array,Set,
  };
  vm.runInNewContext(slice+';this.reportChanges=reportChanges;this.radioStatus=radioStatus;',context);
  const shown=[];
  const show=(text,outcome='')=>{shown.push([text,outcome]);context.radioStatus(text,outcome);};
  return {context,fetched,line,shown,show};
}

test('a change the radio took says it was saved',async()=>{
  const h=harness([{changes:[{id:4,label:'Tuning',state:'waiting'}]},{changes:[{id:4,label:'Tuning',state:'done'}]}]);
  assert.equal(await h.context.reportChanges([4],h.show),true);
  assert.deepEqual(h.fetched,['/api/changes?ids=4','/api/changes?ids=4']);
  assert.deepEqual(h.shown,[['Sent to the radio; waiting for it to confirm…','waiting'],['Saved.','ok']]);
  assert.equal(h.line.dataset.outcome,'ok');
});

test('a refusal gives the radio’s reason, naming the part when only some failed',async()=>{
  let h=harness([{changes:[{id:1,label:'Region',state:'failed',error:'the radio refused it (unsupported command)'}]}]);
  assert.equal(await h.context.reportChanges([1],h.show),false);
  assert.deepEqual(h.shown.at(-1),['Not saved: the radio refused it (unsupported command).','error']);
  h=harness([{changes:[{id:2,label:'Contact auto-add settings',state:'failed',error:'that feature is turned off in the radio\'s firmware'},{id:3,label:'Preferences',state:'done'}]}]);
  assert.equal(await h.context.reportChanges([2,3],h.show),false);
  assert.deepEqual(h.shown.at(-1),['Contact auto-add settings not saved: that feature is turned off in the radio\'s firmware.','error']);
});

test('nothing to wait for asks nothing, and a newer request takes the line over',async()=>{
  let h=harness([]);
  assert.equal(await h.context.reportChanges([],h.show),null);
  assert.equal(await h.context.reportChanges(undefined,h.show),null);
  assert.deepEqual(h.fetched,[]);
  h=harness([{changes:[{id:3,label:'Name',state:'waiting'}]},{changes:[{id:3,label:'Name',state:'done'}]}]);
  const first=h.context.reportChanges([1],h.show),second=h.context.reportChanges([2],h.show),third=h.context.reportChanges([3],h.show);
  assert.deepEqual([await first,await second,await third],[null,null,true],'the older ones stop before asking');
  assert.deepEqual(h.fetched,['/api/changes?ids=3','/api/changes?ids=3']);
  assert.equal(h.shown.filter(([text])=>text==='Saved.').length,1);
  // A change too old for the server to remember leaves nothing to say.
  const gone=harness([{changes:[]}]);
  assert.equal(await gone.context.reportChanges([9],gone.show),null);
  assert.deepEqual(gone.shown.at(-1),['','']);
});

test('the Radio and Advanced pages wait for the radio instead of only saying it was queued',()=>{
  assert.doesNotMatch(source,/waiting for device readback/);
  assert.match(source,/if\(await reportChanges\(result\.changes,radioStatus,\{done\}\)\)\{for\(const field of saves\)delete \$\(field\)\.dataset\.edited;refresh\(\);\}/);
  assert.match(source,/const saved=await reportChanges\(result\.changes,radioStatus,\{done\}\);\n    if\(saved\)settingsSignature='';/);
  assert.match(source,/command\('saveRf','rf',[^\n]*\{saves:\['frequency','bandwidth','sf','cr','power','repeat'\]\}\);/);
  assert.match(html,/#radioError\[data-outcome="ok"\]\{color:#a8e6b8\}/);
});
