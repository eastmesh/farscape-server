const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
test('emoji replaces only the visible track label, preserving the real accessible name',()=>{const code=app.slice(app.indexOf('function channelTrackLabel('),app.indexOf('function selectTimelineMessage('));const ctx={channelPreferenceIds:new Map([[2,'opaque']]),contactPreferenceIds:new Map(),channelEmojis:{opaque:'📻'},channels:[],contacts:new Map(),channelLabelMode:'emoji',Math};vm.createContext(ctx);vm.runInContext(code,ctx);assert.equal(ctx.channelTrackLabel('channel',2,'#ops'),'📻');assert.equal(ctx.channelTrackLabel('channel',3,'#ops'),'#ops');assert.equal(ctx.channelTrackLabel('dm',2,'Maya'),'Maya');});
test('channel label presentation supports name, emoji and name, and emoji-only modes',()=>{const code=app.slice(app.indexOf('function channelTrackLabel('),app.indexOf('function stableMessageKey('));const ctx={channelPreferenceIds:new Map([[2,'opaque']]),contactPreferenceIds:new Map(),channelEmojis:{opaque:'📻'},channels:[],contacts:new Map(),channelLabelMode:'name'};vm.createContext(ctx);vm.runInContext(code,ctx);assert.equal(ctx.channelTrackLabel('channel',2,'#ops'),'#ops');ctx.channelLabelMode='emoji-name';assert.equal(ctx.channelTrackLabel('channel',2,'#ops'),'📻 #ops');ctx.channelLabelMode='emoji';assert.equal(ctx.channelTrackLabel('channel',2,'#ops'),'📻');assert.equal(ctx.channelTrackLabel('channel',3,'#ops'),'#ops');assert.equal(ctx.channelTrackLabel('dm',2,'Maya'),'Maya');});
test('default, custom and silent channels are routed to the right playback source',async()=>{const code=app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement('));const played=[],warnings=[];const ctx={channelAudioDetector:{update:()=>['default-key','custom-key','silent-key'],reset(){}},channelSoundModes:{'custom-key':'custom','silent-key':'silent'},channelSoundKeys:{'custom-key':true},channelAudioStore:{get:async k=>`file:${k}`},window:{ChannelAudio:{soundMode:(m)=>m||'default',soundKey:(key,ref)=>ref===true?key:ref,defaultSound:()=> 'chime',builtInSound:m=>m==='default'?'chime':null,play:async b=>played.push(b)}},channelSoundWarning:s=>warnings.push(s)};ctx.readConversationRecord=async key=>({mode:ctx.channelSoundModes[key]||'default',blob:ctx.channelSoundKeys[key]?await ctx.channelAudioStore.get(key):null});vm.createContext(ctx);vm.runInContext(code,ctx);ctx.processChannelNotifications({connection:'Connected',channelSyncReady:true,radioIdentity:'r',preferenceSession:'s',channels:[]});await new Promise(r=>setTimeout(r,0));assert.deepEqual(played.sort(),['chime','file:custom-key']);assert.deepEqual(warnings,[]);});
test('palette exposes a labelled channel customization dialog with emoji, color and audio',()=>{for(const id of ['channelSettingsDialog','channelSettingsEmoji','channelSettingsColor','channelSettingsAudio','channelSettingsSave','channelSettingsTest'])assert.ok(html.includes(`id="${id}"`),id);assert.match(app,/openChannelSettings\(i,label\)/);});

test('Display label setting restores, persists, and redraws immediately',()=>{
 const startup=app.slice(app.indexOf("let channelLabelMode='emoji';"),app.indexOf("try {const saved=JSON.parse(localStorage.getItem('farscape.channel-emojis.v1')"));
 const wiring=app.slice(app.indexOf("$('channelLabelMode').value=channelLabelMode;"),app.indexOf("$('hideChannelNamesMobile').checked="));
 const values=new Map(),control={value:''};let redraws=0;const localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const run=()=>{const ctx={localStorage,$:()=>control,timeline:()=>redraws++};vm.createContext(ctx);vm.runInContext(startup+wiring,ctx);return ctx;};
 run();assert.equal(control.value,'emoji');control.value='emoji-name';control.onchange();assert.equal(values.get('channelLabelMode'),'emoji-name');assert.equal(redraws,1);run();assert.equal(control.value,'emoji-name');values.set('channelLabelMode','invalid');run();assert.equal(control.value,'emoji');
 assert.match(html,/<section class="settings-page settings-cards" data-settings-page="timeline"[\s\S]*?id="channelLabelMode"/);for(const mode of ['name','emoji-name','emoji'])assert.match(html,new RegExp(`<option value="${mode}">`));
 assert.match(app,/title\.setAttribute\('aria-label',`\$\{kind===/);
});

test('automatic playback failures do not show warnings',async()=>{const code=app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement('));for(const failure of [Object.assign(new Error('blocked'),{name:'NotAllowedError'}),new Error('Unable to decode audio data')]){const warnings=[],played=[];const ctx={channelAudioDetector:{update:()=>['key'],reset(){}},channelSoundModes:{},channelSoundKeys:{},channelAudioStore:{},window:{ChannelAudio:{soundMode:()=> 'default',defaultSound:()=> 'chime',builtInSound:m=>m==='default'?'chime':null,play:async sound=>{played.push(sound);throw failure;}}},channelSoundWarning:s=>warnings.push(s)};ctx.readConversationRecord=async key=>({mode:ctx.channelSoundModes[key]||'default',blob:ctx.channelSoundKeys[key]?await ctx.channelAudioStore.get(key):null});vm.createContext(ctx);vm.runInContext(code,ctx);ctx.processChannelNotifications({connection:'Connected',channelSyncReady:true,radioIdentity:'r',preferenceSession:'s',channels:[]});await new Promise(r=>setTimeout(r,0));assert.deepEqual(played,['chime']);assert.deepEqual(warnings,[]);}});

test('manual sound test reports playback failure in channel settings',async()=>{const code=app.slice(app.indexOf("$('channelSettingsTest').onclick="),app.indexOf("$('channelSettingsSave').onclick="));const elements={channelSettingsTest:{},channelSettingsAudio:{files:[]},channelSettingsSoundMode:{value:'default'},channelSettingsStatus:{textContent:''}};const ctx={$:id=>elements[id],channelSettingsTarget:{key:'key'},window:{ChannelAudio:{defaultSound:()=> 'chime',builtInSound:m=>m==='default'?'chime':null,play:async()=>{throw Error('Unable to decode audio data');}}}};vm.createContext(ctx);vm.runInContext(code,ctx);await elements.channelSettingsTest.onclick();assert.match(elements.channelSettingsStatus.textContent,/Unable to play sound: Unable to decode audio data/);});

test('channel emoji size setting restores, persists, applies a CSS size and redraws',()=>{
 const startup=app.slice(app.indexOf('const CHANNEL_EMOJI_SIZES='),app.indexOf('applyChannelEmojiSize();\n')+'applyChannelEmojiSize();\n'.length);
 const wiring=app.slice(app.indexOf("$('channelEmojiSize').value=channelEmojiSize;"),app.indexOf("$('compactTrackColumn').checked=compactTrackColumn;"));
 const values=new Map(),control={value:''};let redraws=0;const localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const run=()=>{const props={},root={style:{setProperty:(k,v)=>props[k]=v},dataset:{}};const ctx={localStorage,document:{documentElement:root},$:()=>control,timeline:()=>redraws++};vm.createContext(ctx);vm.runInContext(startup+wiring,ctx);return {props,root};};
 let r=run();assert.equal(control.value,'normal');assert.equal(r.props['--channel-emoji-size'],'1em');
 control.value='huge';control.onchange();assert.equal(values.get('channelEmojiSize'),'huge');assert.equal(r.props['--channel-emoji-size'],'2.5em');assert.equal(r.root.dataset.channelEmojiSize,'huge');assert.equal(redraws,1);
 r=run();assert.equal(control.value,'huge');values.set('channelEmojiSize','bogus');r=run();assert.equal(control.value,'normal');
 assert.match(html,/data-settings-page="timeline"[\s\S]*?id="channelEmojiSize"/);for(const v of ['small','normal','large','xlarge','huge'])assert.match(html,new RegExp(`id="channelEmojiSize"[^]*?<option value="${v}">`));
 assert.match(html,/#board \.track-emoji\{[^}]*font-size:var\(--channel-emoji-size/);
});

test('track labels wrap the emoji in a sizable span and keep the name in emoji-and-name mode',()=>{
 const code=app.slice(app.indexOf('function channelTrackLabel('),app.indexOf('function stableMessageKey('));
 const mk=(tag,text,cls)=>({tag,text,className:cls});
 const ctx={channelPreferenceIds:new Map([[2,'opaque']]),contactPreferenceIds:new Map(),channelEmojis:{opaque:'📻'},channels:[],contacts:new Map(),channelLabelMode:'emoji-name',element:mk};vm.createContext(ctx);vm.runInContext(code,ctx);
 const title={children:[],textContent:'',replaceChildren(...c){this.children=c;},append(...c){this.children.push(...c);}};
 ctx.fillChannelTrackLabel(title,'channel',2,'#ops');assert.equal(title.children[0].className,'track-emoji');assert.equal(title.children[0].text,'📻');assert.equal(title.children[1].className,'track-name');assert.equal(title.children[1].text,'#ops');
 ctx.channelLabelMode='emoji';const t2={...title,children:[]};ctx.fillChannelTrackLabel(t2,'channel',2,'#ops');assert.equal(t2.children.length,1);
 const t3={textContent:''};ctx.fillChannelTrackLabel(t3,'channel',3,'#ops');assert.equal(t3.textContent,'#ops');
});

test('auto channel emoji size is accepted, persisted and restored',()=>{
 const startup=app.slice(app.indexOf('const CHANNEL_EMOJI_SIZES='),app.indexOf('applyChannelEmojiSize();\n')+'applyChannelEmojiSize();\n'.length);
 const wiring=app.slice(app.indexOf("$('channelEmojiSize').value=channelEmojiSize;"),app.indexOf("$('compactTrackColumn').checked=compactTrackColumn;"));
 const values=new Map(),control={value:''};const localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const run=()=>{const root={style:{setProperty(){}},dataset:{}};const ctx={localStorage,document:{documentElement:root},$:()=>control,timeline(){}};vm.createContext(ctx);vm.runInContext(startup+wiring,ctx);return root;};
 run();control.value='auto';control.onchange();assert.equal(values.get('channelEmojiSize'),'auto');
 const root=run();assert.equal(control.value,'auto');assert.equal(root.dataset.channelEmojiSize,'auto');
});
test('channels set to a built-in sound play that sound',async()=>{const realAudio=require('./channel-audio.js');const code=app.slice(app.indexOf('function processChannelNotifications('),app.indexOf('function syncCollapseControlPlacement('));const played=[];const modes={'ping-key':'ping','bell-key':'bell','double-key':'double'};const ctx={channelAudioDetector:{update:()=>Object.keys(modes),reset(){}},channelSoundModes:modes,channelSoundKeys:{},window:{ChannelAudio:{...realAudio,play:async b=>played.push(b)}}};ctx.readConversationRecord=async key=>({mode:modes[key],blob:null});vm.createContext(ctx);vm.runInContext(code,ctx);ctx.processChannelNotifications({connection:'Connected',channelSyncReady:true,radioIdentity:'r',preferenceSession:'s',channels:[]});await new Promise(r=>setTimeout(r,0));assert.deepEqual(new Set(played),new Set(['ping','bell','double'].map(m=>realAudio.builtInSound(m))));});

test('an emoji is shifted so its drawn shape, not its line box, is centred',()=>{
 const code=app.slice(app.indexOf('const TRACK_EMOJI_FONT='),app.indexOf('let emojiMeasureContext'));
 const ctx={Map,Number,Math};vm.createContext(ctx);vm.runInContext(code,ctx);
 // Ascent 95 and descent 22 put the baseline 86.5px down a 100px box; ink from 90 above to 5 below it centres at 44px,
 // 6px above the box's centre, so it moves down 0.06em.
 assert.equal(ctx.emojiInkShift('🦊',()=>({fontBoundingBoxAscent:95,fontBoundingBoxDescent:22,actualBoundingBoxAscent:90,actualBoundingBoxDescent:5})),0.06);
 assert.equal(ctx.emojiInkShift('🦊',()=>{throw Error('measured twice');}),0.06,'measured once per emoji');
 assert.equal(ctx.emojiInkShift('🐙',()=>({actualBoundingBoxAscent:90,actualBoundingBoxDescent:5})),0,'no font metrics: left alone');
 assert.equal(ctx.emojiInkShift('🐝',()=>{throw Error('no canvas');}),0);
 assert.equal(ctx.emojiInkShift('🚀',()=>({fontBoundingBoxAscent:95,fontBoundingBoxDescent:22,actualBoundingBoxAscent:0,actualBoundingBoxDescent:0})),0,'nothing drawn');
 assert.match(html,/#board \.track-emoji\{[^}]*transform:translateY\(var\(--emoji-ink-shift,0\)\)/);
 assert.match(html,/#board \.track-header \.name\.has-track-emoji\{display:flex;align-items:center/);
});
