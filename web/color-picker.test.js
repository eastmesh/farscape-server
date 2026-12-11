// The page's own colour picker (color-picker.js): its colour arithmetic, and that it is served and loaded.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync(__dirname+'/color-picker.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
// The site build copies each script it serves.
const build=fs.readFileSync(__dirname+'/../scripts/build-hosted.sh','utf8');
function load(){const listeners=[];const ctx={document:{addEventListener:(type,fn,capture)=>listeners.push({type,fn,capture})}};ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(code,ctx);return {api:ctx.FarscapeColorPicker,listeners};}

test('hex, RGB and HSV convert both ways',()=>{
 const {api}=load();
 for(const hex of ['#000000','#ffffff','#ff0000','#00ff00','#0000ff','#7cdbc2','#3e63dd','#808080','#123456']){
  const [h,s,v]=api.rgbToHsv(...api.hexToRgb(hex));assert.equal(api.rgbToHex(...api.hsvToRgb(h,s,v)),hex);
 }
 assert.deepEqual([...api.rgbToHsv(255,0,0)],[0,1,1]);
 assert.equal(api.normalHex('ABC'),'#aabbcc');assert.equal(api.normalHex(' #7CDBC2 '),'#7cdbc2');
 assert.equal(api.normalHex('#12345'),null);assert.equal(api.normalHex('red'),null);
});

test('it takes over clicks on colour inputs, before the browser opens its own picker',()=>{
 const {listeners}=load(),click=listeners.find(l=>l.type==='click');
 assert.ok(click&&click.capture,'a capturing click listener');
 let prevented=false;
 click.fn({target:{tagName:'INPUT',type:'text'},preventDefault(){prevented=true;}});
 assert.equal(prevented,false,'other inputs are left alone');
 click.fn({target:{tagName:'INPUT',type:'color',disabled:true},preventDefault(){prevented=true;}});
 assert.equal(prevented,false,'disabled colour inputs stay disabled');
});

test('the page loads it and the site build copies it',()=>{
 assert.ok(html.includes('<script src="color-picker.js" defer></script>'));
 assert.match(build,/^cp [^\n]*web\/color-picker\.js[^\n]*"\$out\/"$/m);
});

test('it uses nothing Safari 15.0 lacks',()=>{
 for(const bad of ['showPopover','popover=','structuredClone','.at(','findLast','hasOwn(','color-mix','dvh','inert'])
  assert.ok(!code.replace(/\/\/.*$/gm,'').includes(bad),bad);
 assert.ok(code.includes("typeof input.showPicker==='function'"),'showPicker only where it exists (Safari 16)');
});
