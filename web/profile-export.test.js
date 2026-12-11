// Settings → Profile: export, import and reset of every browser setting, emoji and sound.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const shortcuts=fs.readFileSync(__dirname+'/button-shortcuts.js','utf8');
const code=app.slice(app.indexOf("const TRACK_LAYOUT_FORMAT="),app.indexOf("function blobToBase64("));
const constants=app.split('\n').filter(line=>/^const [A-Z_]+_STORAGE\b|^const TRACK_GROUPS_STORAGE=|^const COLLAPSED_GROUP_MESSAGES_STORAGE=/.test(line)).join('\n')+'\n';
function storage(entries={}){const m=new Map(Object.entries(entries));return {m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};}
function load(){const ctx={localStorage:storage()};vm.createContext(ctx);vm.runInContext(constants+code+';this.api={profileExport,parseProfile,applyProfileSettings,PROFILE_KEYS,TRACK_LAYOUT_KEYS,PROFILE_EXCLUDED_KEYS,sanitizeProfileConversations};',ctx);return ctx.api;}

test('every setting the page stores is in the profile, or deliberately left out',()=>{
 const api=load(),known=new Set([...api.PROFILE_KEYS,...api.PROFILE_EXCLUDED_KEYS]);
 const literal=[...app.matchAll(/localStorage\.(?:setItem|getItem)\('([^']+)'/g)].map(m=>m[1]);
 for(const loop of app.matchAll(/for\(const \[id,(?:key|attribute)\] of (\[\[[^\n]*?\]\])\)/g))for(const m of loop[1].matchAll(/\['(\w+)'/g))literal.push(m[1]);
 literal.push(shortcuts.match(/const storageKey='([^']+)'/)[1]);
 for(const key of new Set(literal))assert.ok(known.has(key),`${key} is neither exported nor excluded`);
 for(const key of ['themeStyle','colorScheme','messageGestures','trackClickAction','farscape.button-shortcuts.v1','meshcore.timeline.track-colors.v1','farscape.track-groups.v1'])assert.ok(api.PROFILE_KEYS.includes(key),key);
 assert.ok(!api.PROFILE_KEYS.includes('farscape.favorite-messages.v1'),'favourite messages are not settings');
});
test('a profile round-trips every setting and replaces the old ones',()=>{
 const api=load(),source=storage({themeStyle:'leaf',colorScheme:'ember-dark',messageGestures:'swap','meshcore.timeline.track-colors.v1':'{"channel:0":"#123456"}','farscape.favorite-messages.v1':'["x"]'});
 const file=JSON.stringify(api.profileExport(source,{abc:{emoji:' 📡 ',mode:'bell'},quiet:{emoji:'',mode:'silent'},plain:{emoji:'',mode:'default'},tune:{emoji:'',mode:'custom',sound:{type:'audio/ogg',data:'AAEC'}}}));
 const parsed=JSON.parse(file);assert.equal(parsed.format,'farscape-profile');
 assert.deepEqual(Object.keys(parsed.settings).sort(),['colorScheme','meshcore.timeline.track-colors.v1','messageGestures','themeStyle']);
 assert.deepEqual(parsed.conversations,{abc:{emoji:'📡',mode:'bell'},quiet:{emoji:'',mode:'silent'},tune:{emoji:'',mode:'custom',sound:{type:'audio/ogg',data:'AAEC'}}},'defaults are left out; custom sounds carry their file');
 const target=storage({themeStyle:'modern',timeFormat:'12','farscape.favorite-messages.v1':'["mine"]'});
 const profile=api.parseProfile(file);assert.equal(profile.kind,'profile');
 api.applyProfileSettings(profile.settings,profile.keys,target);
 assert.equal(target.getItem('themeStyle'),'leaf');assert.equal(target.getItem('messageGestures'),'swap');
 assert.equal(target.getItem('timeFormat'),null,'settings missing from the file return to their defaults');
 assert.equal(target.getItem('farscape.favorite-messages.v1'),'["mine"]','favourite messages are kept');
});
test('reset clears every setting but keeps favourite messages',()=>{
 const api=load(),target=storage({themeStyle:'leaf','farscape.button-shortcuts.v1':'{}','farscape.track-groups.v1':'[]','farscape.favorite-messages.v1':'["mine"]'});
 api.applyProfileSettings({},api.PROFILE_KEYS,target);
 assert.deepEqual([...target.m.keys()],['farscape.favorite-messages.v1']);
});
test('older track layout files still import, replacing only the layout',()=>{
 const api=load();
 const layout=api.parseProfile(JSON.stringify({format:'farscape-track-layout',version:1,settings:{'meshcore.timeline.track-order.v1':'["channel:1"]',themeStyle:'x'},emojis:{abc:' 📡 '}}));
 assert.equal(layout.kind,'layout');assert.deepEqual({...layout.settings},{'meshcore.timeline.track-order.v1':'["channel:1"]'});
 assert.deepEqual(JSON.parse(JSON.stringify(layout.conversations)),{abc:{emoji:'📡'}});
 const target=storage({themeStyle:'modern','meshcore.timeline.hidden-tracks.v1':'["channel:2"]'});
 api.applyProfileSettings(layout.settings,layout.keys,target);
 assert.equal(target.getItem('themeStyle'),'modern','a layout file leaves other settings alone');assert.equal(target.getItem('meshcore.timeline.hidden-tracks.v1'),null);
 assert.equal(api.parseProfile(JSON.stringify({format:'farscape-track-layout',version:1,settings:{}})).conversations,null,'layouts without emojis leave emojis alone');
});
test('imports reject other files and bad conversation entries',()=>{
 const api=load();
 assert.throws(()=>api.parseProfile('nope'),/isn’t a Farscape profile/);
 assert.throws(()=>api.parseProfile('{"format":"other","version":1,"settings":{}}'),/not a Farscape profile/);
 assert.throws(()=>api.parseProfile('{"format":"farscape-profile","version":2,"settings":{}}'),/not a Farscape profile/);
 const clean=api.sanitizeProfileConversations({a:{mode:'custom'},b:{mode:'loud',emoji:'🐝'},c:{mode:'custom',sound:{type:'text/html',data:'AA'}},d:{mode:'custom',sound:{type:'audio/mp3',data:'<script>'}},e:{emoji:'x'.repeat(30)},'':{emoji:'🐝'}});
 assert.deepEqual(JSON.parse(JSON.stringify(clean)),{b:{emoji:'🐝',mode:'default'}});
});
test('The Profile page offers export, import and reset, and the reload does not save over them',()=>{
 for(const id of ['profileExport','profileImport','profileReset','profileStatus'])assert.ok(html.includes(`id="${id}"`),id);
 const profile=html.slice(html.indexOf('data-settings-page="profile"'),html.indexOf('</section>',html.indexOf('data-settings-page="profile"')));
 assert.ok(html.includes('data-settings-tab="profile"')&&profile.includes('id="profileReset"'),'on the Profile page');
 assert.match(html,/<input id="profileFile" type="file" accept="application\/json,\.json" hidden>/);
 assert.match(app,/window\.addEventListener\('beforeunload',\(\)=>\{if\(profileReloading\)return;/);
 const reset=app.slice(app.indexOf("$('profileReset').onclick"),app.indexOf('location.reload();',app.indexOf("$('profileReset').onclick")));
 assert.match(reset,/confirm\(/);assert.match(reset,/applyProfileConversations\(\{\},true\)/);assert.match(reset,/applyProfileSettings\(\{\}\)/);
 const apply=app.slice(app.indexOf('async function applyProfileConversations'),app.indexOf('function saveProfileState'));
 assert.match(apply,/const mode=withSounds\?\(wanted\.mode\|\|'default'\):record\.mode;/,'a layout import keeps each sound');
});

test('profiles are kept as files: Export and Import, with nothing stored on a server',()=>{
 for(const id of ['profileExport','profileImport','profileReset','profileFile'])assert.ok(html.includes(`id="${id}"`),id);
 assert.doesNotMatch(html,/profileServer/);
 assert.doesNotMatch(app,/\/api\/profile/);
});
