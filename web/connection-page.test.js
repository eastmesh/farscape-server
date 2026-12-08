// Settings → Connection: the radio this browser is connected to, or why not and what happens next.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function load(){
  const ctx={Math,Date};vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('const LINK_KINDS='),app.indexOf('function renderConnectionNow('))+';this.api={linkSummary,linkDetails,linkRoute,linkDuration};',ctx);
  return ctx.api;
}
const usb={kind:'serial',endpoint:'USB radio 239a:8029',name:'USB radio 239a:8029',page:true},ble={kind:'ble',endpoint:'MeshPod',name:'MeshPod',page:true};
test('the page opens with a panel for the current connection',()=>{
  for(const id of ['connectionNow','connectionNowTitle','connectionNowRoute','connectionNowDetails','connectionNowNote'])assert.match(html,new RegExp(`id="${id}"`),id);
  assert.ok(html.indexOf('id="connectionNow"')<html.indexOf('<h2>Connect your radio</h2>'),'above the connect form');
  assert.match(app,/\$\('connectionDetail'\)\.textContent=state\.connection\+channelNotice;\n    renderConnectionNow\(state\);/,'refreshed with every state poll');
  assert.match(app,/renderConnectionNow\(null\); \}/,'and says when the service itself is unreachable');
  assert.match(app,/\$\('radio'\)\.showModal\(\); prefillConnectionForm\(lastState\?\.link\);/);
});
test('connected: names the companion, how it is reached, and whether it is saved',()=>{
  const {linkSummary,linkDetails}=load();
  const link={status:'Connected',target:usb,saved:usb,node:{name:'Desk Node',key:'d1'.repeat(32)},device:{model:'Heltec V3',version:'v1.9.1',build:'1 Dec 2026',protocol:9},battery:{mv:4012,usedKb:12,totalKb:256},since:1000};
  assert.deepEqual({...linkSummary(link)},{title:'Connected to Desk Node',route:'USB · USB radio 239a:8029',note:'Saved: this browser reopens it when it can.'});
  const rows=JSON.parse(JSON.stringify(linkDetails(link,{frequency:869525,bandwidth:250000,sf:11,cr:5,power:22},1000+3725).map(r=>[r[0],r[1]])));
  assert.deepEqual(rows,[['Public key','d1d1d1d1d1d1d1d1…'],['Hardware','Heltec V3'],['Firmware','v1.9.1 · built 1 Dec 2026 · protocol 9'],['Radio','869.525 MHz · 250 kHz · SF11 · CR5 · 22 dBm'],['Battery','4.01 V · storage 12 of 256 KB used'],['Connected for','1 h 2 min']]);
  assert.match(linkSummary({...link,saved:null}).note,/^Not saved yet/);
});
test('connecting and disconnected say what is happening next',()=>{
  const {linkSummary,linkDetails}=load();
  assert.deepEqual({...linkSummary({status:'Connecting',target:ble,detail:'Scanning…'})},{title:'Connecting to MeshPod…',route:'Bluetooth · MeshPod · Scanning…',note:''});
  const lost=linkSummary({status:'Disconnected',target:usb,saved:usb,autoReconnect:true,lastError:'device unplugged'});
  assert.equal(lost.title,'Not connected');assert.equal(lost.route,'Last companion: USB · USB radio 239a:8029');
  assert.equal(lost.note,'The last connection closed: device unplugged. Saved radio: USB radio 239a:8029. It reopens by itself when it is plugged in.');
  assert.match(linkSummary({status:'Disconnected',saved:ble,autoReconnect:false}).note,/Saved radio: MeshPod\. It is not reopened by itself until you press Connect\./);
  assert.match(linkSummary({status:'Disconnected'}).note,/No radio is saved/);
  assert.match(linkSummary({status:'Disconnected',saved:ble,autoReconnect:true}).note,/Saved radio: MeshPod\. Press Connect to choose it again\./,'Bluetooth needs a click');
  assert.deepEqual([...linkDetails({status:'Disconnected',target:usb})],[],'no stale hardware details');
});
test('durations read naturally',()=>{
  const {linkDuration}=load();
  assert.equal(linkDuration(42),'42 s');assert.equal(linkDuration(600),'10 min');assert.equal(linkDuration(90061),'1 d 1 h');
});
