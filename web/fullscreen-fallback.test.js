const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const js=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8'),build=fs.readFileSync(__dirname+'/../scripts/build-hosted.sh','utf8');
function harness({native,priorHeader=false,priorToolbar=false}={}) {
  const state=new Set([...(priorHeader?['header-collapsed']:[]),...(priorToolbar?['toolbar-collapsed']:[])]);
  const classList={contains:x=>state.has(x),toggle(x){state.has(x)?state.delete(x):state.add(x);return state.has(x)}};
  const elements={};for(const id of ['fullscreenToggle','fullscreenNotice','fullscreenNoticeText','fullscreenNoticeClose','collapseHeader','collapseToolbar'])elements[id]={hidden:true,attrs:{},setAttribute(k,v){this.attrs[k]=v}};
  elements.collapseHeader.click=()=>classList.toggle('header-collapsed');elements.collapseToolbar.click=()=>classList.toggle('toolbar-collapsed');
  const document={body:{classList},documentElement:{},fullscreenElement:null,addEventListener(){}};
  if(native)document.documentElement.requestFullscreen=async()=>{document.fullscreenElement={}};
  const context={document,$:id=>elements[id]};vm.createContext(context);
  vm.runInContext(js.slice(js.indexOf("const fullscreenButton=$('fullscreenToggle');"),js.indexOf("const board = $('board');")),context);
  return {elements,document,state};
}
test('unsupported fullscreen enters distraction-free mode, explains limitation, and restores previous controls',async()=>{
  const h=harness({priorHeader:true});await h.elements.fullscreenToggle.onclick();assert.ok(h.state.has('header-collapsed'));assert.ok(h.state.has('toolbar-collapsed'));assert.equal(h.elements.fullscreenNotice.hidden,false);assert.equal(h.elements.fullscreenToggle.attrs['aria-pressed'],'true');await h.elements.fullscreenToggle.onclick();assert.ok(h.state.has('header-collapsed'));assert.ok(!h.state.has('toolbar-collapsed'));assert.equal(h.elements.fullscreenNotice.hidden,true);
});
test('native fullscreen uses browser API rather than fallback',async()=>{const h=harness({native:true});await h.elements.fullscreenToggle.onclick();assert.ok(h.document.fullscreenElement);assert.equal(h.elements.fullscreenNotice.hidden,true);assert.equal(h.state.size,0)});
test('rejected fullscreen requests fall back without losing the exit control',async()=>{const h=harness();h.document.documentElement.requestFullscreen=async()=>{throw new Error('denied')};await h.elements.fullscreenToggle.onclick();assert.ok(h.state.has('header-collapsed'));assert.ok(h.state.has('toolbar-collapsed'));assert.equal(h.elements.fullscreenNotice.hidden,false);await h.elements.fullscreenToggle.onclick();assert.equal(h.state.size,0)});
test('legacy webkit fullscreen is used when provided',async()=>{const h=harness();h.document.documentElement.webkitRequestFullscreen=async()=>{h.document.webkitFullscreenElement={}};await h.elements.fullscreenToggle.onclick();assert.ok(h.document.webkitFullscreenElement);assert.equal(h.state.size,0)});
test('standalone home-screen metadata and assets are served',()=>{assert.match(html,/apple-mobile-web-app-capable" content="yes/);assert.match(html,/rel="manifest" href="manifest\.webmanifest"/);assert.match(build,/manifest\.webmanifest/);const manifest=JSON.parse(fs.readFileSync(__dirname+'/manifest.webmanifest','utf8'));assert.equal(manifest.display,'standalone');assert.equal(manifest.start_url,'./');assert.ok(manifest.icons.some(i=>i.src==='assets/farscape-app-192.png'));});
