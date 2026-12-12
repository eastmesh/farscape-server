const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function load(stored){
  const store={...stored},els={colorScheme:{value:''},colorModeToggle:{attrs:{},setAttribute(k,v){this.attrs[k]=v;},disabled:false,title:''}};
  const ctx={document:{documentElement:{dataset:{}}},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;}},matchMedia:()=>({matches:false}),$:id=>els[id]};
  vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf('const appearanceThemes='),app.indexOf('let timeFormat='))+'\nthis.api={toggleColorMode,setColorScheme,schemeVersion,syncColorSchemeControls,knownSchemes,get scheme(){return colorScheme}};',ctx);
  ctx.api.syncColorSchemeControls();return {api:ctx.api,els,store,root:ctx.document.documentElement};
}
test('Settings lists each colour scheme once; the header button switches it between dark and light',()=>{
  const options=[...html.match(/<select id="colorScheme">(.*?)<\/select>/)[1].matchAll(/value="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(options,['standard','aurora','field','amber','ember','tidepool','topo','paper','blueprint','contrast']);
  assert.match(html,/<nav aria-label="View" class="view-nav">.*<button id="colorModeToggle" type="button" aria-label="Light mode" aria-pressed="false"/);
  const {api,els,store,root}=load({colorScheme:'amber-dark'});
  assert.equal(els.colorScheme.value,'amber');assert.equal(els.colorModeToggle.attrs['aria-pressed'],'false');assert.equal(els.colorModeToggle.title,'Switch to light mode');
  api.toggleColorMode();
  assert.equal(api.scheme,'amber-light');assert.equal(root.dataset.colorScheme,'amber-light');assert.equal(store.colorScheme,'amber-light');
  assert.equal(els.colorScheme.value,'amber');assert.equal(els.colorModeToggle.attrs['aria-pressed'],'true');assert.equal(els.colorModeToggle.title,'Switch to dark mode');
  // Picking another scheme keeps the mode.
  api.setColorScheme(api.schemeVersion('topo','light'));assert.equal(api.scheme,'topo-light');
});
test('a custom scheme with only one version keeps it and the switch says so',()=>{
  const {api,els}=load({colorScheme:'standard-dark'});
  api.knownSchemes.add('x-sunset-dark');
  assert.equal(api.schemeVersion('x-sunset','light'),'x-sunset-dark');
  api.setColorScheme('x-sunset-dark');
  assert.equal(els.colorModeToggle.disabled,true);assert.match(els.colorModeToggle.title,/only has a dark version/);
});
