const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
const code=source.slice(source.indexOf('function styleMessageActionsForTrack('),source.indexOf('function showMessageActionsBubble('))+source.slice(source.indexOf('function messageSampleClip('),source.indexOf('function styleMessageActionsForTrack('));
test('DM and room popups sample the selected sender, including grouped messages and failures',()=>{
 for(const kind of ['dm','room']){
  const values={},sample={style:{setProperty(k,v){values[k]=v}},classList:{toggle(k,v){values[k]=v}},remove(){values.removed=true}};
  const lane={append(node){assert.equal(node,sample)}},row={dataset:{trackKey:`${kind}:3`},querySelector:()=>lane,style:{getPropertyValue:()=> '#ff8800'}};
  const ctx={$:()=>({querySelectorAll:()=>[row]}),trackKind:()=>kind,trackKey:(k,id)=>`${k}:${id}`,trackInk:()=> '#111',document:{createElement:()=>sample},contactPreferenceIds:new Map([[3,'identity']]),setSenderBubbleColor(style,k,message,id){values.sender=message[2];assert.equal(id,'identity')},getComputedStyle:()=>({getPropertyValue:p=>`${p}:${values.sender}:${values['dm-failed']}`})};
  vm.createContext(ctx);vm.runInContext(code,ctx);
  for(const message of [[3,1,'Alice','a',1,'Received',null,false],[3,2,'Bob','b',2,'Failed',null,true]]){
   const result={},bubble={style:{setProperty:(k,v)=>result[k]=v}};ctx.styleMessageActionsForTrack(message,bubble);
   const failed=message[7]&&message[5]==='Failed';
   assert.equal(result.background,`background:${message[2]}:${failed}`);assert.equal(result.color,`color:${message[2]}:${failed}`);assert.equal(result['border-left'],`border-left:${message[2]}:${failed}`);assert.equal(values.removed,true);
  }
 }
});
