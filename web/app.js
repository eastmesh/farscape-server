"use strict";
const $ = id => document.getElementById(id);
const channels = ['#public', '#eastmesh', '#ops'];
const colors = ['#79bdf2', '#7cdbc2', '#f2b776'];
const TRACK_COLOR_STORAGE = 'meshcore.timeline.track-colors.v1';
const HIDDEN_TRACKS_STORAGE = 'meshcore.timeline.hidden-tracks.v1';
const TRACK_ORDER_STORAGE = 'meshcore.timeline.track-order.v1';
const TRACK_HEIGHT_STORAGE = 'meshcore.timeline.track-height.v1';
const TRACK_HEIGHT_LINES_STORAGE = 'meshcore.timeline.track-height-lines.v2';
const TRACK_HEIGHT_OVERRIDES_STORAGE = 'meshcore.timeline.track-heights.v1';
function legacyTrackHeightLines(scale) {
  if(!Number.isFinite(scale) || scale<.5 || scale>3) return 5;
  return scale===.5 ? 1 : Math.max(1,Math.round(scale*5));
}
function normalizeTrackHeight(lines) {
  return Number.isFinite(Number(lines))?Math.max(1,Math.round(Number(lines))):1;
}
function resolveTrackHeight(overrides,key,fallback) {
  return Object.prototype.hasOwnProperty.call(overrides,key)?normalizeTrackHeight(overrides[key]):normalizeTrackHeight(fallback);
}
function resetTrackHeightOverrides() { return {}; }
function trackHeightFromDrag(startLines,deltaY,lineHeight) {
  return normalizeTrackHeight(startLines+Math.round(deltaY/lineHeight));
}
function trackHeightForLines(lines,mobile) {
  return lines*(mobile?44:32);
}
const ADDED_TRACKS_STORAGE = 'meshcore.timeline.added-tracks.v1';
let addedTimelineTracks=new Set();
try { const saved=JSON.parse(localStorage.getItem(ADDED_TRACKS_STORAGE)||'[]'); if(Array.isArray(saved)) addedTimelineTracks=new Set(saved.filter(k=>typeof k==='string' && /^(channel|dm|room):[0-9]+$/.test(k))); } catch {}
let trackColorOverrides = {}, hiddenTracks = new Set(), trackOrder=[], showAllOverride=false;
const channelPreferenceIds=new Map();
// Radio slot of each channel track, for removing a channel from the radio.
const channelSlots=new Map();
let channelEmojis={},channelSoundKeys={},channelSoundModes={};
let channelLabelMode='emoji';
try {const saved=localStorage.getItem('channelLabelMode');if(['name','emoji-name','emoji'].includes(saved))channelLabelMode=saved;}catch{}
try {const saved=JSON.parse(localStorage.getItem('farscape.channel-sounds.v1')||'{}');if(saved && typeof saved==='object' && !Array.isArray(saved))channelSoundKeys=saved;}catch{}
try {const saved=JSON.parse(localStorage.getItem('farscape.channel-sound-modes.v1')||'{}');if(saved && typeof saved==='object' && !Array.isArray(saved))channelSoundModes=saved;}catch{}
try {const saved=JSON.parse(localStorage.getItem('farscape.channel-emojis.v1')||'{}');if(saved && typeof saved==='object' && !Array.isArray(saved))channelEmojis=saved;}catch{}
// Auto starts at the normal size; fitAutoTrackEmojis then sizes each emoji to its track.
const CHANNEL_EMOJI_SIZES={small:.8,normal:1,large:1.4,xlarge:1.9,huge:2.5,auto:1};
let channelEmojiSize='normal';
try {const saved=localStorage.getItem('channelEmojiSize');if(Object.hasOwn(CHANNEL_EMOJI_SIZES,saved))channelEmojiSize=saved;}catch{}
function applyChannelEmojiSize(){document.documentElement.style.setProperty('--channel-emoji-size',`${CHANNEL_EMOJI_SIZES[channelEmojiSize]}em`);document.documentElement.dataset.channelEmojiSize=channelEmojiSize;}
applyChannelEmojiSize();
const contactPreferenceIds=new Map();
let favoriteMessages=new Set(),favoriteEmoji='⭐';
function refreshConversationPreferences(event){
  const keys=['farscape.channel-sounds.v1','farscape.channel-sound-modes.v1','farscape.channel-emojis.v1',TRACK_COLOR_STORAGE];
  if(event.storageArea){try{if(event.storageArea!==localStorage)return;}catch{return;}}
  if(event.key!==null && !keys.includes(event.key))return;
  const parse=value=>{try{const data=JSON.parse(value||'{}');return data && typeof data==='object' && !Array.isArray(data)?data:{};}catch{return {};}};
  if(event.key===null || event.key===keys[0])channelSoundKeys=parse(event.newValue);
  if(event.key===null || event.key===keys[1])channelSoundModes=parse(event.newValue);
  if(event.key===null || event.key===keys[2])channelEmojis=parse(event.newValue);
  if(event.key===null || event.key===keys[3])trackColorOverrides=parse(event.newValue);
  if(mode==='chat')chat();else timeline();
}
function loadFavoriteMessages(){try{const saved=JSON.parse(localStorage.getItem('farscape.favorite-messages.v1')||'[]');if(Array.isArray(saved))favoriteMessages=new Set(saved.filter(x=>typeof x==='string'));}catch{favoriteMessages=new Set();}}
loadFavoriteMessages();
try{favoriteEmoji=localStorage.getItem('farscape.favorite-emoji.v1')||'⭐';}catch{}
let trackHeightLines=5, trackHeightOverrides={}, focusedTrackKey=null, lastTrackTap=null, lastTrackMobile=null, hideChannelNamesMobile=false, trackTapTimer=0;
function toggleTrackFocus(key) {
  focusedTrackKey=focusedTrackKey === key ? null : key;
  $('exitTrackFocus').hidden=!focusedTrackKey;
  timeline();
  $('board').scrollTop=0;
}
try {
  const saved=JSON.parse(localStorage.getItem(TRACK_COLOR_STORAGE)||'{}');
  if(saved && typeof saved==='object' && !Array.isArray(saved)) trackColorOverrides=saved;
} catch {}
try {
  const saved=JSON.parse(localStorage.getItem(HIDDEN_TRACKS_STORAGE)||'[]');
  if(Array.isArray(saved)) hiddenTracks=new Set(saved.filter(key=>typeof key==='string' && /^(channel|dm|room):[0-9]+$/.test(key)));
} catch {}
try {
  const saved=JSON.parse(localStorage.getItem(TRACK_ORDER_STORAGE)||'[]');
  if(Array.isArray(saved)) trackOrder=[...new Set(saved.filter(key=>typeof key==='string' && /^(channel|dm|room):[0-9]+$/.test(key)))];
} catch {}
// Track groups gather tracks under a collapsible bar on the timeline. Assignments use the
// same slot keys as track order and hiding, so they follow the timeline row.
const TRACK_GROUPS_STORAGE='farscape.track-groups.v1',TRACK_GROUP_ASSIGNMENTS_STORAGE='farscape.track-group-assignments.v1',COLLAPSED_TRACK_GROUPS_STORAGE='farscape.collapsed-track-groups.v1';
let trackGroups=[],trackGroupAssignments={},collapsedTrackGroups=new Set(),lastTimelineTrackKeys=[];
// Optionally, a collapsed group's bar shows its tracks' messages, each in its own track's colour.
const COLLAPSED_GROUP_MESSAGES_STORAGE='farscape.collapsed-group-messages.v1';
let showCollapsedGroupMessages=false;
// A group is selected the way a track is, by tapping its bar or the empty part of its header; selecting a track clears it.
let selectedTrackGroup=null;
try{showCollapsedGroupMessages=localStorage.getItem(COLLAPSED_GROUP_MESSAGES_STORAGE)==='on';}catch{}
function setShowCollapsedGroupMessages(on){
  showCollapsedGroupMessages=!!on;
  try{localStorage.setItem(COLLAPSED_GROUP_MESSAGES_STORAGE,showCollapsedGroupMessages?'on':'off');}catch{}
}
function sanitizeTrackGroups(value){
  if(!Array.isArray(value))return [];
  const seen=new Set();
  return value.filter(g=>g && typeof g.id==='string' && /^[a-z0-9]{1,32}$/.test(g.id) && typeof g.name==='string' && !seen.has(g.id) && seen.add(g.id))
    .map(g=>({id:g.id,name:g.name.trim().slice(0,40)||'Group',emoji:typeof g.emoji==='string'?g.emoji.trim().slice(0,24):'',color:trackGroupColor(g.color),style:trackGroupStyle(g.style),heightLines:trackGroupLines(g.heightLines)}));
}
// A group colour is a #rrggbb hex; '' means the bar follows its first track's colour.
// A group bar's own height in track lines; null follows the global track height, like a track
// without an override. (The older `lines` field only sized collapsed message bars and is ignored.)
function trackGroupLines(value){return Number.isInteger(value) && value>=1 ? Math.min(value,99) : null;}
function trackGroupHeightLines(group){return group?.heightLines ?? trackHeightLines;}
// How a group bar is filled. Stripes is the original look.
const TRACK_GROUP_STYLES=[['stripes','Diagonal stripes'],['checker','Checkerboard'],['fade','Gradient fade'],['band','Gradient band'],['split','Two-tone gradient'],['solid','Solid']];
function trackGroupStyle(value){return TRACK_GROUP_STYLES.some(([id])=>id===value)?value:'stripes';}
function trackGroupColor(value){return typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value.trim())?value.trim().toLowerCase():'';}
function loadTrackGroups(){
  const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||fallback);}catch{return JSON.parse(fallback);}};
  trackGroups=sanitizeTrackGroups(read(TRACK_GROUPS_STORAGE,'[]'));
  const ids=new Set(trackGroups.map(g=>g.id)),assignments=read(TRACK_GROUP_ASSIGNMENTS_STORAGE,'{}');
  trackGroupAssignments={};
  if(assignments && typeof assignments==='object' && !Array.isArray(assignments))for(const [key,id] of Object.entries(assignments))if(/^(channel|dm|room):[0-9]+$/.test(key) && ids.has(id))trackGroupAssignments[key]=id;
  const collapsed=read(COLLAPSED_TRACK_GROUPS_STORAGE,'[]');
  collapsedTrackGroups=new Set(Array.isArray(collapsed)?collapsed.filter(id=>ids.has(id)):[]);
}
loadTrackGroups();
function persistTrackGroups(){
  try{
    localStorage.setItem(TRACK_GROUPS_STORAGE,JSON.stringify(trackGroups));
    localStorage.setItem(TRACK_GROUP_ASSIGNMENTS_STORAGE,JSON.stringify(trackGroupAssignments));
    localStorage.setItem(COLLAPSED_TRACK_GROUPS_STORAGE,JSON.stringify([...collapsedTrackGroups]));
  }catch{}
}
function trackGroupById(id){return trackGroups.find(g=>g.id===id)||null;}
function trackGroupOf(key){const id=trackGroupAssignments[key];return id && trackGroupById(id)?id:null;}
function createTrackGroup(name,emoji='',color='',style='stripes'){
  let id;do id=`g${Date.now().toString(36)}${Math.random().toString(36).slice(2,6)}`;while(trackGroupById(id));
  const group={id,name:String(name).trim().slice(0,40)||'Group',emoji:String(emoji||'').trim().slice(0,24),color:trackGroupColor(color),style:trackGroupStyle(style),heightLines:null};
  trackGroups.push(group);persistTrackGroups();return group;
}
function updateTrackGroup(id,changes){
  const group=trackGroupById(id);if(!group)return;
  if(typeof changes.name==='string')group.name=changes.name.trim().slice(0,40)||group.name;
  if(typeof changes.emoji==='string')group.emoji=changes.emoji.trim().slice(0,24);
  if(typeof changes.color==='string')group.color=trackGroupColor(changes.color);
  if(typeof changes.style==='string')group.style=trackGroupStyle(changes.style);
  if(changes.heightLines!==undefined)group.heightLines=changes.heightLines===null?null:trackGroupLines(Math.round(Number(changes.heightLines)));
  persistTrackGroups();
}
function deleteTrackGroup(id){
  trackGroups=trackGroups.filter(g=>g.id!==id);collapsedTrackGroups.delete(id);
  for(const key of Object.keys(trackGroupAssignments))if(trackGroupAssignments[key]===id)delete trackGroupAssignments[key];
  persistTrackGroups();
}
function setTrackGroup(key,id){
  if(id && trackGroupById(id))trackGroupAssignments[key]=id;else delete trackGroupAssignments[key];
  persistTrackGroups();
}
function toggleTrackGroupCollapsed(id){
  if(collapsedTrackGroups.has(id))collapsedTrackGroups.delete(id);else collapsedTrackGroups.add(id);
  persistTrackGroups();timeline();refreshPlaybackQueue();
  $('board').querySelector(`.row[data-track-group-row="${id}"] .track-group-toggle`)?.focus({preventScroll:true});
}
// Groups sit where their first member would be in track order; ungrouped tracks keep their place.
function timelineTrackUnits(items,groupOf){
  const units=[],byGroup=new Map();
  for(const item of items){
    const group=groupOf(item);
    if(!group){units.push({group:null,items:[item]});continue;}
    let unit=byGroup.get(group);
    if(!unit){unit={group,items:[]};byGroup.set(group,unit);units.push(unit);}
    unit.items.push(item);
  }
  return units;
}
// Moves a track within its group, or an ungrouped track or whole group (key `group:<id>`)
// past its neighbouring unit. Returns the new flat key order, or null when it cannot move.
function moveTimelineUnit(keys,groupOf,key,direction){
  const units=timelineTrackUnits(keys,groupOf),groupKey=key.startsWith('group:')?key.slice(6):null,memberGroup=groupKey?null:groupOf(key);
  if(memberGroup){
    const unit=units.find(u=>u.group===memberGroup),from=unit?unit.items.indexOf(key):-1,to=from+direction;
    if(from<0 || to<0 || to>=unit.items.length)return null;
    [unit.items[from],unit.items[to]]=[unit.items[to],unit.items[from]];
  } else {
    const from=units.findIndex(u=>groupKey?u.group===groupKey:!u.group && u.items[0]===key),to=from+direction;
    if(from<0 || to<0 || to>=units.length)return null;
    [units[from],units[to]]=[units[to],units[from]];
  }
  return units.flatMap(u=>u.items);
}
try {
  const saved=localStorage.getItem(TRACK_HEIGHT_LINES_STORAGE);
  if(saved!==null && /^\d+$/.test(saved)) trackHeightLines=Math.max(1,Number(saved));
  else {
    const legacy=localStorage.getItem(TRACK_HEIGHT_STORAGE);
    if(legacy!==null) trackHeightLines=legacyTrackHeightLines(Number(legacy));
  }
} catch {}
try {const saved=JSON.parse(localStorage.getItem(TRACK_HEIGHT_OVERRIDES_STORAGE)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))trackHeightOverrides=Object.fromEntries(Object.entries(saved).filter(([k,v])=>typeof k==='string'&&/^(channel|dm|room)(-stable)?:[A-Za-z0-9:_-]+$/.test(k)&&Number.isInteger(v)&&v>=1));}catch{}
function readableInk(r,g,b) {
  const linear=v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4};
  const luminance=0.2126*linear(r)+0.7152*linear(g)+0.0722*linear(b);
  const dark=(luminance+0.05)/(linear(17)+0.05), light=1.05/(luminance+0.05);
  return Math.max(dark,light)<4.5 ? '#000' : dark>=light ? '#111' : '#fff';
}
function trackInk(color) { return readableInk(...[1,3,5].map(i=>parseInt(color.slice(i,i+2),16))); }
// The direction to shade a track colour so its ink keeps (or gains) contrast: away from the ink.
function trackShade(color) { return trackInk(color)==='#fff' ? '#000' : '#fff'; }
function hueInk(hue) {
  const a=0.65*Math.min(0.5,1-0.5),component=n=>{const k=(n+hue/30)%12;return (0.5-a*Math.max(-1,Math.min(k-3,9-k,1)))*255};
  return readableInk(component(0),component(8),component(4));
}
function senderHue(name) {
  let hash=0;const identity=`name:${name}`;
  for(let j=0;j<identity.length;j++)hash=((hash<<5)-hash+identity.charCodeAt(j))|0;
  return Math.abs(hash)%360;
}
function setSenderBubbleColor(style,kind,message,contactIdentity) {
  // The web snapshot exposes a room author's name, but no stable sender key.
  // Unnamed room authors therefore share a deterministic room-specific fallback.
  const name=kind==='channel' ? message[2] : message[7]===true ? 'outgoing' :
    kind==='dm' ? `contact:${contactIdentity || message[0]}` :
    kind==='room' ? (String(message[2] || '').trim() ? `room-sender:${message[2]}` : `room-unknown:${contactIdentity || message[0]}`) : '';
  if(['channel','dm','room'].includes(kind) && typeof name==='string' && name.trim()) {
    const hue=senderHue(name);
    style.setProperty('--bubble-color',`hsl(${hue} 65% 50%)`);
    style.setProperty('--bubble-ink',hueInk(hue));
  } else {
    style.removeProperty('--bubble-color');style.removeProperty('--bubble-ink');
  }
}
function trackKey(kind,id) { return `${kind}:${id}`; }
function trackColor(kind,id) {
  const stable=kind==='channel'?channelPreferenceIds.get(id):contactPreferenceIds.get(id);
  const color=(stable && trackColorOverrides[`${kind}-stable:${stable}`]) || (kind==='channel'?trackColorOverrides[trackKey(kind,id)]:null);
  if(typeof color==='string' && /^#[0-9a-f]{6}$/i.test(color)) return color;
  return colors[Math.abs(Number(id)||0)%colors.length];
}
function applyTrackColor(kind,id,color,persist=false) {
  if(!/^#[0-9a-f]{6}$/i.test(color)) return;
  const key=trackKey(kind,id);
  const stable=kind==='channel'?channelPreferenceIds.get(id):contactPreferenceIds.get(id);
  if(kind!=='channel' && !stable) return;
  trackColorOverrides[stable?`${kind}-stable:${stable}`:key]=color;
  if(persist) try { localStorage.setItem(TRACK_COLOR_STORAGE,JSON.stringify(trackColorOverrides)); } catch {}
  for(const row of $('board').querySelectorAll('.row[data-track-key]')) if(row.dataset.trackKey===key) {row.style.setProperty('--track',color);row.style.setProperty('--track-ink',trackInk(color));row.style.setProperty('--track-shade',trackShade(color));}
  const current=contacts.get(channel());
  if(trackKey(current?.kind||'channel',channel())===key) syncComposer();
}
let data = [
  [0,25,'Sam','Radio check from the trailhead.'], [1,173,'Maya','At the ridge now. I’ll stay here for another ten minutes. The southern track is slippery after the rain.'],
  [0,295,'Lee','Copy, receiving you clearly.'], [2,325,'Jo','Heading back to base.'],
  [1,470,'Lee','Heading up from the trailhead.'], [1,475,'Maya','I can see the southern track from here.'], [1,479,'Sam','Thanks, I’ll take the northern route.']
];
const MIN_TIME_SPAN=60, MAX_TIME_SPAN=86400;
let mode = 'timeline', start = 0, span = 600, latest = 600, selected = null, followLive = true, liveTrack = false, liveFrame = 0, liveLastSecond = -1, liveMarkerFraction = .5;
let cueTime=null, cueMessageKey=null, playheadTime=null, playbackRunning=false, playbackQueue=[], playbackIndex=-1, playbackTimer=0;
let playbackSpeed='1', playbackClockAt=0, playbackClockTime=0, playbackRulerFrame=0;
let timedPlaybackLayout=null, timelinePanLayout=null;
const drafts = ['', '', ''];
const element = (tag, text, cls) => { const el = document.createElement(tag); el.textContent = text; if (cls) el.className = cls; return el; };
let live = false, radioReady = false;
// MeshCore firmware limits in UTF-8 bytes; the host reports them, the channel one depends on the companion's name.
let byteLimits = {dm:160, room:151, channel:0};
const utf8Length = text => new TextEncoder().encode(String(text ?? '')).length;
function messageByteLimit(destination) { const kind=trackKind(destination); return kind==='room' ? byteLimits.room : kind==='channel' ? byteLimits.channel : byteLimits.dm; }
// What is sent is the trimmed text, so that is what counts toward the limit.
function messageBytes(destination,text) { const used=utf8Length(String(text ?? '').trim()), limit=messageByteLimit(destination); return {used,limit,left:limit-used,over:used>limit}; }
// A compose box is green while there is room, and red as its text nears the next split point: the last 15% (at least
// 20 bytes) of the part being typed. Once a part is full the text carries on in a new part, and the box is green
// again until that one nears its end too.
function messageLengthState(destination,text){
  const limit=messageByteLimit(destination);
  if(!(limit>0))return ''; // no limit known (demo mode, or before the radio reports one)
  const parts=splitMessage(text,limit),last=parts.length?utf8Length(parts[parts.length-1]):0;
  return last>=limit-Math.max(20,Math.round(limit*.15))?'near':'room';
}
function markMessageLength(box,destination,text){
  const state=messageLengthState(destination,text);
  if(state)box.dataset.length=state;else delete box.dataset.length;
}
// A message longer than the destination's byte limit is sent as several messages, in order. Each part breaks after
// the last space or line break that fits (a word too long for one part is cut between characters), and is trimmed.
const charBytes=ch=>{const code=ch.codePointAt(0);return code<0x80?1:code<0x800?2:code<0x10000?3:4;};
function splitMessage(text,limit){
  const chars=Array.from(String(text ?? '').trim()),parts=[];
  if(!chars.length || !(limit>=4)) return chars.length && utf8Length(chars.join(''))<=limit ? [chars.join('')] : [];
  let from=0;
  while(from<chars.length){
    let to=from,bytes=0;
    while(to<chars.length && bytes+charBytes(chars[to])<=limit) bytes+=charBytes(chars[to++]);
    if(to<chars.length){
      let space=to;while(space>from && !/\s/.test(chars[space])) space--;
      if(space>from && space-from>=(to-from)/2) to=space;
    }
    const part=chars.slice(from,to).join('').trim();if(part) parts.push(part);
    from=to;while(from<chars.length && /\s/.test(chars[from])) from++;
  }
  return parts;
}
// Send `text` to `destination`, split to fit the radio's limit. If a part fails, the error says what was not sent.
// A long message goes out as several, five seconds apart, so the mesh carries each before the next.
const SPLIT_PART_GAP_MS=5000;
const splitPartGap=()=>new Promise(resolve=>setTimeout(resolve,SPLIT_PART_GAP_MS));
// `onPart(part,total)` is told before each part goes out, and with part>total once all have.
async function sendMessageParts(destination,text,onPart) {
  const parts=splitMessage(text,messageByteLimit(destination));
  for(let i=0;i<parts.length;i++){
    try{if(i)await splitPartGap();if(onPart)onPart(i+1,parts.length);await action('send',{destination,text:parts[i]});}
    catch(err){if(i)err.unsent=parts.slice(i).join(' ');if(onPart)onPart(parts.length+1,parts.length);throw err;}
  }
  if(onPart)onPart(parts.length+1,parts.length);
  return parts.length;
}
// While a long message goes out in parts (seconds apart), the timeline notice says how far it has got.
function sendProgress(destination){
  return (part,total)=>{
    if(total<2)return;
    const notice=$('timelineNotice');
    if(part<=total){notice.textContent=`Sending part ${part} of ${total} to ${title(destination)||'this conversation'}…`;notice.hidden=false;}
    else if(notice.textContent.startsWith('Sending part '))notice.hidden=true;
  };
}
const appearanceThemes=['modern','original','logic','logic-vivid','mixer','studio80','capsule','block','leaf','wire','ticket'];
const colorSchemes=['standard-dark','standard-light','aurora-dark','aurora-light','field-dark','field-light','amber-dark','amber-light','ember-dark','ember-light','tidepool-dark','tidepool-light','topo-dark','topo-light','paper-dark','paper-light','blueprint-dark','blueprint-light','contrast-dark','contrast-light'];
function legacyAppearance(choice) {
  const paired={
    'modern':['modern','standard-dark'],'modern-light':['modern','standard-light'],
    'original':['original','standard-dark'],'original-light':['original','standard-light'],
    'logic':['logic','standard-dark'],'logic-light':['logic','standard-light'],
    'mixer':['mixer','standard-dark'],'studio80':['studio80','standard-dark'],'studio80-light':['studio80','standard-light'],
    'aurora':['modern','aurora-dark'],'aurora-light':['modern','aurora-light'],
    'field':['modern','field-dark'],'field-light':['modern','field-light'],
    'amber':['modern','amber-dark'],'amber-light':['modern','amber-light']
  };
  const pair=paired[choice] || (choice ? ['modern','standard-dark'] : ['leaf','field-dark']);
  return {theme:pair[0],scheme:pair[1]};
}
// Styles and color schemes made with the Farscape theme editor use ids like x-my-theme (see custom-themes.json).
const customAppearance=id=>/^x-[a-z0-9-]{1,38}$/.test(id||'');
function storedAppearance(savedTheme,savedScheme,legacyChoice) {
  const legacy=legacyAppearance(legacyChoice);
  return {theme:appearanceThemes.includes(savedTheme)||customAppearance(savedTheme)?savedTheme:legacy.theme,scheme:colorSchemes.includes(savedScheme)||customAppearance(savedScheme)?savedScheme:legacy.scheme};
}
let themeStyle='leaf', colorScheme='field-dark';
let showBottomComposer=true, tooltipsEnabled=true, messageGestures='standard', trackClickAction='select', zoomArrowsEnabled=true, messageStacking='individual', showTrackHeightButtons=false;
try {
  showBottomComposer=localStorage.getItem('showBottomComposer')!=='off';
  showTrackHeightButtons=localStorage.getItem('showTrackHeightButtons')==='on';
  messageStacking=localStorage.getItem('messageStacking')==='grouped'?'grouped':'individual';
  messageGestures=localStorage.getItem('messageGestures')==='swap'?'swap':'standard';
  tooltipsEnabled=localStorage.getItem('tooltipsEnabled')!=='off';
  trackClickAction=localStorage.getItem('trackClickAction')==='compose'?'compose':'select';
  zoomArrowsEnabled=localStorage.getItem('zoomArrowsEnabled')!=='off';
  hideChannelNamesMobile=localStorage.getItem('hideChannelNamesMobile')==='on';
} catch {}
try {
  const saved=storedAppearance(localStorage.getItem('themeStyle'),localStorage.getItem('colorScheme'),localStorage.getItem('themeChoice'));
  themeStyle=saved.theme;colorScheme=saved.scheme;
} catch {}
try { if(!localStorage.getItem('colorScheme')&&!localStorage.getItem('themeChoice')&&matchMedia('(prefers-contrast: more)').matches) colorScheme=matchMedia('(prefers-color-scheme: light)').matches?'contrast-light':'contrast-dark'; } catch {}
function applyAppearance(theme=themeStyle,scheme=colorScheme) {
  document.documentElement.dataset.theme=theme;
  document.documentElement.dataset.colorScheme=scheme;
}
applyAppearance();
let timeFormat='24';
try { if(localStorage.getItem('timeFormat')==='12') timeFormat='12'; } catch {}
let clockLayout='seconds';
try { const saved=localStorage.getItem('meshcore.timeline.clock-layout.v1'); if(['minutes','seconds','milliseconds'].includes(saved)) clockLayout=saved; } catch {}
const playbackClockStyles=['classic','seven-segment','led','flip','terminal','minimal'];
const CLOCK_COLOR_STORAGE='meshcore.timeline.clock-color.v1';
let playbackClockColor='';
try { const saved=localStorage.getItem(CLOCK_COLOR_STORAGE); if(/^#[0-9a-f]{6}$/i.test(saved||'')) playbackClockColor=saved.toLowerCase(); } catch {}
function applyPlaybackClockColor(){const output=$('playheadTimeDisplay');if(!output)return;if(playbackClockColor){output.dataset.clockColor='custom';output.style.setProperty('--clock-ink',playbackClockColor);}else{delete output.dataset.clockColor;output.style.removeProperty('--clock-ink');}}
let playbackClockStyle='classic';
try { const saved=localStorage.getItem('meshcore.timeline.clock-style.v1'); if(playbackClockStyles.includes(saved)) playbackClockStyle=saved; } catch {}
// toLocaleTimeString and toLocaleString build a new formatter on every call (about 40 µs); the ruler and the playhead
// clock redraw many times a second while playing or panning, so keep one formatter per set of options. TIME_FIELDS are
// the fields toLocaleTimeString adds when given none.
const dateFormats=new Map(), TIME_FIELDS={hour:'numeric',minute:'numeric',second:'numeric'};
function formatDate(date,options) {
  const key=JSON.stringify(options);
  let format=dateFormats.get(key);
  if(!format){format=new Intl.DateTimeFormat([],options);dateFormats.set(key,format);}
  return format.format(date);
}
function playheadClockText(t) {
  const options={hour:'2-digit',minute:'2-digit',hour12:timeFormat==='12'};
  if(clockLayout!=='minutes') options.second='2-digit';
  if(clockLayout==='milliseconds') options.fractionalSecondDigits=3;
  if(!live) options.timeZone='UTC';
  const date=live?new Date(t*1000):new Date(Date.UTC(2000,0,1,14,0,0)+t*1000);
  return formatDate(date,options);
}
function renderPlayheadTime(output,text,milliseconds) {
  const match=milliseconds && text.match(/\p{Number}{3}(?=\D|$)/u);
  if(!match) { output.textContent=text; return; }
  const fraction=document.createElement('span');
  fraction.className='playhead-milliseconds';
  fraction.textContent=match[0];
  output.textContent='';
  output.append(document.createTextNode(text.slice(0,match.index)),fraction,document.createTextNode(text.slice(match.index+match[0].length)));
}
// Reuse digit nodes during playback; only changed glyphs are updated.
// LED face: 5x7 matrix of round 5mm LED lenses; unlit lenses stay visible as dim domes.
const LED_FONT=[['01110','10001','10011','10101','11001','10001','01110'],['00100','01100','00100','00100','00100','00100','01110'],['01110','10001','00001','00010','00100','01000','11111'],['11110','00001','00001','01110','00001','00001','11110'],['00010','00110','01010','10010','11111','00010','00010'],['11111','10000','11110','00001','00001','10001','01110'],['00110','01000','10000','11110','10001','10001','01110'],['11111','00001','00010','00100','01000','01000','01000'],['01110','10001','10001','01110','10001','10001','01110'],['01110','10001','10001','01111','00001','00010','01100']];
const LED_COLON=['0','0','1','0','1','0','0'];
function ledGlyph(rows) {
  const ns='http://www.w3.org/2000/svg',cols=rows[0].length,svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox',`0 0 ${cols*6} 42`);svg.setAttribute('aria-hidden','true');
  const off=document.createElementNS(ns,'g'),on=document.createElementNS(ns,'g');off.setAttribute('class','led-off');on.setAttribute('class','led-on');
  rows.forEach((row,y)=>{for(let x=0;x<cols;x++){
    const lit=row[x]==='1',cx=x*6+3,cy=y*6+3,dome=document.createElementNS(ns,'circle'),shine=document.createElementNS(ns,'circle');
    dome.setAttribute('cx',cx);dome.setAttribute('cy',cy);dome.setAttribute('r','2.5');
    shine.setAttribute('cx',cx-.7);shine.setAttribute('cy',cy-.8);shine.setAttribute('r','.8');shine.setAttribute('class','led-shine');
    (lit?on:off).append(dome,shine);
  }});
  svg.append(off,on);return svg;
}
function renderStyledPlayhead(output,text,milliseconds) {
  if(playbackClockStyle==='classic') { renderPlayheadTime(output,text,milliseconds); return; }
  const fraction=milliseconds && text.match(/\p{Number}{3}(?=\D|$)/u);
  const chars=Array.from(text);
  const fractionStart=fraction ? Array.from(text.slice(0,fraction.index)).length : -1;
  const signature=playbackClockStyle+':'+chars.length+':'+fractionStart;
  if(output.dataset.clockSignature!==signature) {
    output.replaceChildren();
    chars.forEach((ch,i)=>{
      const node=document.createElement('span');
      node.className='clock-glyph'+(fraction && i>=fractionStart && i<fractionStart+3?' playhead-milliseconds':'');
      output.append(node);
    });
    output.dataset.clockSignature=signature;
  }
  const patterns=['abcdef','bc','abged','abgcd','fgbc','afgcd','afgecd','abc','abcdefg','abfgcd'];
  const paths={a:'3,1 13,1 11,3 5,3',b:'13,2 14,3 14,10 12,11 12,4',c:'12,13 14,14 14,21 13,22 12,20',d:'5,21 11,21 13,23 3,23',e:'2,13 4,14 4,20 3,22 2,21',f:'2,3 3,2 4,4 4,10 2,11',g:'3,12 5,11 11,11 13,12 11,13 5,13'};
  chars.forEach((ch,i)=>{
    const node=output.children[i]; if(node.dataset.glyph===ch) return;
    node.dataset.glyph=ch;
    const digit=/^\p{Decimal_Number}$/u.test(ch);
    // Unicode decimal digits occur in consecutive sets of ten, including
    // adjacent mathematical digit sets; modulo ten handles both cases.
    let value=0;
    if(digit) { let code=ch.codePointAt(0); while(code>0 && /^\p{Decimal_Number}$/u.test(String.fromCodePoint(code-1))) { code--; value++; } value%=10; }
    if(playbackClockStyle==='led' && (digit||ch===':')) {
      node.replaceChildren(ledGlyph(digit?LED_FONT[value]:LED_COLON)); node.classList.add('clock-digit'); node.classList.toggle('led-colon',!digit);
    } else if(playbackClockStyle==='seven-segment' && digit) {
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 16 24'); svg.setAttribute('aria-hidden','true');
      for(const segment of patterns[value]) { const polygon=document.createElementNS('http://www.w3.org/2000/svg','polygon'); polygon.setAttribute('points',paths[segment]); svg.append(polygon); }
      node.replaceChildren(svg); node.classList.add('clock-digit');
    } else { node.textContent=ch; node.classList.toggle('clock-digit',digit); }
  });
}
const clock = t => live ? formatDate(new Date(t*1000), {...TIME_FIELDS,hour12:timeFormat==='12'}) : formatDate(new Date(Date.UTC(2000,0,1,14,0,Math.round(t))), {...TIME_FIELDS,hour12:timeFormat==='12',timeZone:'UTC'});
function updateSystemClock() {
  const now=new Date();
  $('systemClock').dateTime=now.toISOString();
  $('systemClock').textContent=now.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:timeFormat==='12'});
}
updateSystemClock();
setInterval(updateSystemClock,1000);
const tickLabel = (t,now=false) => now ? 'NOW' : span>=86400 && live ? formatDate(new Date(t*1000), {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : clock(t);
function zoomLabel(seconds) {
  if(seconds>=86400) return `${Math.round(seconds/3600)}h`;
  if(seconds>=3600){const hours=seconds/3600;return `${Number.isInteger(hours)?hours:hours.toFixed(1)}h`;}
  if(seconds>=60) return `${Math.round(seconds/60)}m`;
  return `${Math.round(seconds)}s`;
}
function updateZoomLevel() {
  const output=$('zoomLevel'),slider=$('zoomSlider');
  if(!output || !slider) return;
  output.textContent=zoomLabel(span);
  output.title=`Visible time range: ${zoomLabel(span)}`;
  slider.value=String(Math.round(1000*(1-Math.log(span/MIN_TIME_SPAN)/Math.log(MAX_TIME_SPAN/MIN_TIME_SPAN))));
  slider.setAttribute('aria-valuetext',zoomLabel(span));
}
let activeChannel = 0;
const contacts = new Map();
const trackKind = id => contacts.get(id)?.kind || 'channel';
const messageKey = m => `${trackKey(trackKind(m[0]),m[0])}:${m[4] ?? `${m[1]}-${m[2]}-${m[3]}`}`;
// Tracks whose messages are on screen, including those shown in a collapsed group's bar.
function visibleTrackKeys() {
  const board=$('board'),keys=new Set([...board.querySelectorAll('.row[data-track-key]')].map(row=>row.dataset.trackKey));
  for(const row of board.querySelectorAll('.row.group-message-row[data-group-keys]')) for(const key of row.dataset.groupKeys.split(' ')) keys.add(key);
  return keys;
}
function visibleTimeMidpoint() {
  const board=$('board'),lane=board.querySelector('.row:first-child .lane');
  if(!lane || !lane.clientWidth || !board.clientWidth) return start+span/2;
  const view=board.getBoundingClientRect(),area=lane.getBoundingClientRect();
  const header=lane.previousElementSibling?.getBoundingClientRect();
  const left=Math.max(area.left,view.left+board.clientLeft,header?.right ?? -Infinity);
  const right=Math.min(area.right,view.left+board.clientLeft+board.clientWidth);
  if(right<=left) return start+span/2;
  return start+span*((left+right)/2-area.left)/area.width;
}
function updateTimeReadout(now=Date.now()/1000) {
  const box=document.querySelector('.playhead-readout');
  box.classList.toggle('live',liveTrack);
  const isMidpoint=!liveTrack && !Number.isFinite(playheadTime);
  const displayTime=liveTrack ? now : Number.isFinite(playheadTime) ? playheadTime : visibleTimeMidpoint();
  const clockText=playheadClockText(displayTime);
  const output=$('playheadTimeDisplay');
  output.dataset.clockStyle=playbackClockStyle;
  // Mirrored on the clock button so its face can be styled without :has() (Safari before 15.4).
  $('playheadClock').dataset.clockStyle=playbackClockStyle;
  if(playbackClockStyle==='classic') delete output.dataset.clockSignature;
  renderStyledPlayhead(output,clockText,clockLayout==='milliseconds');
  const description=isMidpoint?'visible time-range midpoint; no playhead set':'playhead';
  $('playheadClock').title=`${description}, ${clockLayout}; click to change precision; press and hold (or right-click) to jump to a time`;
  $('playheadClock').setAttribute('aria-label',`${description} clock, ${clockText}, ${clockLayout}; activate to change precision; open the context menu to jump to a time`);
}
function updatePlaybackMarkers() {
  const board=$('board'),hasCue=Number.isFinite(cueTime),hasPlayhead=Number.isFinite(playheadTime);
  updateTimeReadout();
  board.classList.toggle('has-cue',hasCue);board.classList.toggle('has-playhead',hasPlayhead);
  const rulerLane=board.querySelector(':scope > .row:first-child .lane');
  if(rulerLane && !rulerLane.querySelector('.cue-handle')) {
    const handle=element('span','','cue-handle');handle.title='Cue point · drag along the ruler to move it';handle.setAttribute('aria-hidden','true');
    rulerLane.append(handle);
  }
  if(!hasCue && !hasPlayhead) return;
  // Group bars stand in for a lane, so the cue and playhead lines cross them too.
  const lanes=[...board.querySelectorAll('.lane,.track-group-bar')],widths=lanes.map(lane=>lane.clientWidth);
  for(const [index,lane] of lanes.entries()) {
    const width=widths[index];
    if(hasCue) lane.style.setProperty('--cue-x',`${(cueTime-start)/span*width}px`);
    if(hasPlayhead) lane.style.setProperty('--playhead-x',`${(playheadTime-start)/span*width}px`);
  }
}
function syncPlaybackControls() {
  if(!$('playToggle')) return;
  $('playToggle').setAttribute('aria-pressed',String(playbackRunning));
  $('playToggle').setAttribute('aria-label',playbackRunning?'Pause message playback':'Play messages from cue');
  $('playToggle').title=playbackRunning?'Pause message playback · Space / K':'Play messages from cue · Space / K';
  $('playToggle').querySelector('.play-icon').hidden=playbackRunning;
  $('playToggle').querySelector('.pause-icon').hidden=!playbackRunning;
  $('stopPlayback').disabled=!Number.isFinite(cueTime) && !playbackRunning && playbackIndex<0;
  updateMessageNav();
}
function persistHiddenTracks() {
  try { localStorage.setItem(HIDDEN_TRACKS_STORAGE,JSON.stringify([...hiddenTracks].sort())); } catch {}
}
function updateTrackVisibilityControls() {
  const button=$('showAll');
  button.disabled=false;
  button.setAttribute('aria-pressed',String(showAllOverride));
  button.setAttribute('aria-label',showAllOverride?'Show all tracks is on; restore hidden tracks':'Show all tracks');
  button.title=showAllOverride?'Showing hidden tracks; click to restore hiding':hiddenTracks.size?'Hidden tracks excluded; click to show all':'Show all tracks';
  button.classList.toggle('has-hidden-tracks',!showAllOverride && hiddenTracks.size>0);
}
// Hiding, showing or collapsing tracks changes which messages play. Rebuild the queue from the
// tracks now on screen and carry on from the same playhead instead of stopping. Call it after
// timeline() so the visible tracks are current.
function playbackIndexAfterRebuild(queue,{jump,current,playhead}) {
  if(jump && current) {
    const after=(m,c)=>m[1]>c[1] || (m[1]===c[1] && (m[4]??0)>(c[4]??0));
    const exact=queue.findIndex(m=>messageKey(m)===messageKey(current));
    if(exact>=0) return exact;
    const next=queue.findIndex(m=>after(m,current));
    return (next<0?queue.length:next)-1;
  }
  if(!Number.isFinite(playhead)) return -1;
  const next=queue.findIndex(m=>m[1]>playhead);
  return (next<0?queue.length:next)-1;
}
function refreshPlaybackQueue() {
  if(!playbackQueue.length) return;
  const jump=playbackSpeed==='jump',current=playbackQueue[playbackIndex]||null;
  const direction=playbackDirection();
  playbackQueue=playbackMessagesFromCue(direction,playheadTime);
  if(direction<0) {
    playbackIndex=Number.isFinite(playheadTime)?playbackIndexAtPlayhead(playbackQueue,-1,playheadTime):playbackQueue.length-1;
    if(playbackRunning && (!playbackQueue.length || (playbackIndex<0 && playheadTime<=playbackQueue[0][1]))) playbackEndNotice(-1);
  } else {
    playbackIndex=playbackIndexAfterRebuild(playbackQueue,{jump,current,playhead:playheadTime});
    if(playbackRunning && (!playbackQueue.length || (playbackIndex>=playbackQueue.length-1 && (jump || playheadTime>=playbackQueue.at(-1)[1])))) playbackEndNotice(1);
  }
  syncPlaybackControls();
}
function mergeVisibleTrackOrder(fullOrder,beforeOrder,afterOrder) {
  const visible=new Set(beforeOrder),replacement=[...afterOrder],merged=[];
  for(const key of fullOrder) merged.push(visible.has(key)?replacement.shift():key);
  return merged.concat(replacement);
}
function persistTrackOrder() {
  try { localStorage.setItem(TRACK_ORDER_STORAGE,JSON.stringify(trackOrder)); } catch {}
}
function moveVisibleTrack(key,direction) {
  const shown=lastTimelineTrackKeys,next=moveTimelineUnit(shown,trackGroupOf,key,direction);
  if(!next) return false;
  trackOrder=mergeVisibleTrackOrder(trackOrder,shown,next);
  persistTrackOrder();timeline();
  $('board').querySelector(`[data-reorder-key="${key}"]`)?.focus({preventScroll:true});
  return true;
}
function trackHeightKey(kind,id){const stable=kind==='channel'?channelPreferenceIds.get(id):contactPreferenceIds.get(id);return stable?`${kind}-stable:${stable}`:trackKey(kind,id);}
function getTrackHeightLines(kind,id){return resolveTrackHeight(trackHeightOverrides,trackHeightKey(kind,id),trackHeightLines);}
function persistTrackHeights(){try{localStorage.setItem(TRACK_HEIGHT_OVERRIDES_STORAGE,JSON.stringify(trackHeightOverrides));}catch{}}
function updateSingleLineButton(){$('singleLineTracks').title='Set every timeline track to a single line';$('singleLineTracks').setAttribute('aria-label','Set every timeline track to a single line');}
// Like setTrackHeight: a height equal to the global one clears the group's override.
function setTrackGroupHeight(id,lines){
  if(!trackGroupById(id))return;
  const height=normalizeTrackHeight(lines);
  updateTrackGroup(id,{heightLines:height===trackHeightLines?null:height});timeline();
}
function resetTrackGroupHeights(){
  if(trackGroups.some(g=>g.heightLines!==null)){for(const g of trackGroups)g.heightLines=null;persistTrackGroups();}
}
function setTrackHeight(kind,id,lines,persist=true){
  if(kind!=='channel'&&kind!=='dm'&&kind!=='room')return;
  const key=trackHeightKey(kind,id),height=normalizeTrackHeight(lines);
  if(height===trackHeightLines)delete trackHeightOverrides[key];else trackHeightOverrides[key]=height;
  if(persist)persistTrackHeights();
  timeline();
}
function syncTrackHeightSlider(){const slider=$('trackHeightSlider');if(!slider)return;slider.value=String(trackHeightLines);slider.setAttribute('aria-valuetext',`${trackHeightLines} lines`);}
function setGlobalTrackHeight(lines){
  trackHeightLines=normalizeTrackHeight(lines);trackHeightOverrides=resetTrackHeightOverrides();resetTrackGroupHeights();
  try{localStorage.setItem(TRACK_HEIGHT_LINES_STORAGE,String(trackHeightLines));localStorage.setItem(TRACK_HEIGHT_OVERRIDES_STORAGE,'{}');}catch{}
  syncTrackHeightSlider();timeline();
}
// Keyboard height steps (Settings → Shortcuts), one line at a time between 1 and the slider's 40.
const MAX_TRACK_STEP_LINES=40;
const stepTrackHeight=(lines,delta)=>Math.min(MAX_TRACK_STEP_LINES,Math.max(1,normalizeTrackHeight(lines)+delta));
// Every track and group bar taller or shorter by one line, keeping the differences between them.
function changeAllTrackHeights(delta){
  trackHeightLines=stepTrackHeight(trackHeightLines,delta);
  for(const key of Object.keys(trackHeightOverrides)){const next=stepTrackHeight(trackHeightOverrides[key],delta);if(next===trackHeightLines)delete trackHeightOverrides[key];else trackHeightOverrides[key]=next;}
  let groupsChanged=false;
  for(const g of trackGroups)if(g.heightLines!==null){const next=stepTrackHeight(g.heightLines,delta);g.heightLines=next===trackHeightLines?null:next;groupsChanged=true;}
  if(groupsChanged)persistTrackGroups();
  try{localStorage.setItem(TRACK_HEIGHT_LINES_STORAGE,String(trackHeightLines));}catch{}
  persistTrackHeights();syncTrackHeightSlider();timeline();
}
// The selected track (the one a click on the timeline chose, which the composer sends to) taller or shorter.
function changeSelectedTrackHeight(delta){
  const group=selectedTrackGroup&&trackGroupById(selectedTrackGroup);
  if(group){setTrackGroupHeight(group.id,stepTrackHeight(trackGroupHeightLines(group),delta));return true;}
  if(!Number.isInteger(activeChannel)||!title(activeChannel))return false;
  const kind=trackKind(activeChannel);
  setTrackHeight(kind,activeChannel,stepTrackHeight(getTrackHeightLines(kind,activeChannel),delta));
  return true;
}
function resetAllTrackHeights(){
  trackHeightLines=1;trackHeightOverrides=resetTrackHeightOverrides();
  try{localStorage.setItem(TRACK_HEIGHT_LINES_STORAGE,'1');localStorage.setItem(TRACK_HEIGHT_OVERRIDES_STORAGE,'{}');}catch{}
  resetTrackGroupHeights();
  updateSingleLineButton();timeline();
}
function compactTrackColumnWidth(labelWidths,controlWidth,normalWidth=160) {
  return Math.min(normalWidth,Math.ceil(Math.max(0,controlWidth,...labelWidths)));
}
let compactTrackColumn=false;
try{compactTrackColumn=localStorage.getItem('compactTrackColumn')==='on';}catch{}
let timelineGridLines=true;
try{timelineGridLines=localStorage.getItem('timelineGridLines')!=='off';}catch{}
document.documentElement.dataset.gridLines=timelineGridLines?'on':'off';
document.body.classList.toggle('compact-track-column',compactTrackColumn);
// Hide toggles like a track's: it hides the group's shown tracks, or unhides them when all are hidden.
function trackGroupHidden(items){return items.length>0 && items.every(t=>hiddenTracks.has(trackKey(t.kind,t.id)));}
function hideTrackGroup(items) {
  const unhide=trackGroupHidden(items);
  for(const t of items) {const key=trackKey(t.kind,t.id);if(unhide)hiddenTracks.delete(key);else hiddenTracks.add(key);}
  persistHiddenTracks();timeline();refreshPlaybackQueue();
}
function hideTrack(kind,id) {
  const key=trackKey(kind,id);
  if(hiddenTracks.has(key)) hiddenTracks.delete(key); else hiddenTracks.add(key);
  persistHiddenTracks();timeline();
}
function showAllTracks() {
  showAllOverride=!showAllOverride;
  timeline();refreshPlaybackQueue();
}

const title = id => contacts.get(id)?.name || channels[id];
const channel = () => activeChannel;
// The chat last opened is reopened after a refresh. Conversation ids are numbered afresh each time the service
// starts, so it is found again by its preference id when it has one, and by its number only when it has none.
const LAST_CHAT_KEY='farscape.last-chat.v1';
let lastChatPending=true;
function rememberLastChat(storage,id,preferenceId){try{storage.setItem(LAST_CHAT_KEY,JSON.stringify(preferenceId?{id,preferenceId}:{id}));}catch{}}
// The id to reopen, or null while the saved chat is not (yet) listed.
function savedLastChat(storage,preferenceIds,exists){
  let saved;try{saved=JSON.parse(storage.getItem(LAST_CHAT_KEY)||'null');}catch{return null;}
  if(!saved||typeof saved!=='object')return null;
  if(typeof saved.preferenceId==='string'){for(const map of preferenceIds)for(const [id,pref] of map)if(pref===saved.preferenceId&&exists(id))return id;return null;}
  return Number.isInteger(saved.id)&&exists(saved.id)?saved.id:null;
}
function restoreLastChat(){
  if(!lastChatPending)return;
  const id=savedLastChat(localStorage,[channelPreferenceIds,contactPreferenceIds],id=>!!title(id));
  if(id!==null){activeChannel=id;lastChatPending=false;}
}
function openConversation(id) {
  activeChannel=id;
  lastChatPending=false;
  if(live)rememberLastChat(localStorage,id,channelPreferenceIds.get(id)||contactPreferenceIds.get(id)||null);

  $('roomPassword').value='';
  $('roomStatus').textContent='';
  chat();
}
function destinationEntries() {
  const rows=channels.flatMap((name,id)=>name?[{id,name,kind:'channel'}]:[]);
  return rows.concat([...contacts.values()].map(c=>({id:c.id,name:c.name,kind:c.kind||'dm'})));
}
function destinationLabel(entry) {
  return entry.kind==='channel'?entry.name:`${entry.kind==='room'?'Room':'Companion'} · ${entry.name}`;
}
function sidebar() {
  const query = $('search').value.trim().toLowerCase();
  const entries=destinationEntries().filter(entry=>destinationLabel(entry).toLowerCase().includes(query));
  const groups={channel:[],room:[],dm:[]};
  entries.forEach(entry=>(groups[entry.kind] ||= []).push(entry));
  const recent=entries.map(entry=>({entry,time:newestTime(entry.id)})).filter(item=>Number.isFinite(item.time)).sort((a,b)=>b.time-a.time || a.entry.id-b.entry.id).slice(0,8).map(item=>item.entry);
  const focused=document.activeElement;
  const focusedResult=focused?.dataset?.pickerGroup ? {...focused.dataset} : null;
  let replacement=null;
  const children=[];
  for(const [kind,label] of [['recent','Recent'],['channel','Channels'],['room','Rooms'],['dm','Companions']]) {
    const items=kind==='recent'?recent:groups[kind];
    if(!items.length) continue;
    children.push(element('h2',label));
    for(const entry of items) {
      const b=element('button',destinationLabel(entry));
      b.dataset.kind=entry.kind;b.dataset.destination=String(entry.id);b.dataset.pickerGroup=kind;
      if(focusedResult && focusedResult.pickerGroup===kind && focusedResult.kind===entry.kind && focusedResult.destination===String(entry.id)) replacement=b;
      b.setAttribute('aria-pressed',String(entry.id===activeChannel));
      const unread=chatUnreadCount(entry.id);if(unread){const badge=element('span',String(unread),'unread-count');badge.setAttribute('aria-label',`${unread} unread`);b.append(' ',badge);}
      b.onclick=()=>{ openConversation(entry.id); if($('chatPickerDialog').open) $('chatPickerDialog').close(); };children.push(b);
    }
  }
  $('conversations').replaceChildren(...(children.length?children:[element('p','No conversations found.','muted')]));
  if(replacement) replacement.focus();
  for(const target of [$('timelineChatTarget')].filter(Boolean)) {
    const current=$('timelineChatDialog')?.open ? target.value : String(activeChannel);
    target.replaceChildren(element('option','Choose a destination…'));
    target.firstElementChild.disabled=true;target.firstElementChild.value='';
    for(const entry of destinationEntries()) { const option=element('option',destinationLabel(entry));option.value=String(entry.id);option.dataset.kind=entry.kind;target.append(option); }
    target.value=destinationEntries().some(e=>String(e.id)===current)?current:'';
  }
}
// Outgoing messages (direct, channel or room) are only marked when they fail.
function dmDelivery(status) {
  return status === 'Failed' ? 'Failed' : '';
}
// Everything a bubble's content shows. A bubble kept between redraws is filled again only when this changes.
function timelineClipContentKey(clip,message) {
  const messages=clip.visibleMessages||clip.messages||[message];
  return [messages.length,message[7]===true?dmDelivery(message[5]):'',(clip.messages||[message]).some(isFavoriteMessage)?favoriteEmoji:'',message[2]??'',message[3]??''].join('\u0000');
}
function renderTimelineClipContent(clip,message) {
  clip.contentKey=timelineClipContentKey(clip,message);
  const status=message[7]===true ? dmDelivery(message[5]) : '';
  // Incoming direct messages carry no author name: show the text alone rather than an empty sender chip.
  const name=String(message[2] ?? '');
  const author=name.trim()?element('span',name,'clip-sender'):null;
  const body=document.createTextNode(author?` · ${message[3] ?? ''}`:String(message[3] ?? ''));
  const count=(clip.visibleMessages||clip.messages||[]).length;
  const badge=count>1?element('span',`${count} messages`,'clip-group-count'):null;
  const favorite=(clip.messages||[message]).some(isFavoriteMessage)?element('span',favoriteEmoji,'favorite-message-marker'):null;
  clip.replaceChildren(...(badge?[badge]:[]),...(status?[document.createTextNode(`${status} · `)]:[]),...(favorite?[favorite]:[]),...(author?[author]:[]),body);
  if(count>1)clip.setAttribute('aria-label',`${count} messages. Open to read and use Previous and Next to navigate.`);
  else clip.removeAttribute('aria-label');
  clip.renderedMessage=message;clip.dataset.visibleCount=String(count);
}
// A MeshCore business card: meshcore:// and the hex of a contact's signed advert packet, as the MeshCore app's Share
// contact and meshcore-cli's export_contact give. Read for its key, name and type; the server reads it again itself.
function parseContactCard(text) {
  try {
    const match=/^meshcore:\/\/([0-9a-f]+)$/i.exec(String(text??'').trim());
    if(!match || match[1].length%2 || match[1].length>512) return null;
    const b=match[1].match(/../g).map(h=>parseInt(h,16));let i=0;
    const header=b[i++];if(((header>>2)&15)!==4) return null;
    if((header&3)===0 || (header&3)===3) i+=4;
    const path=b[i++];if(path===undefined) return null;i+=(path&63)*((path>>6)+1);
    if(b.length<i+32+4+64+2) return null;
    const keyBytes=b.slice(i,i+32);i+=32+4+64;
    const flags=b[i++];if(flags&0x10)i+=8;if(flags&0x20)i+=2;if(flags&0x40)i+=2;
    if(!(flags&0x80) || i>=b.length) return null;
    const name=new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(b.slice(i))).replace(/\0+$/,'').trim();
    if(!name || new TextEncoder().encode(name).length>31 || /[\u0000-\u001f\u007f-\u009f]/.test(name) || keyBytes.every(x=>x===0)) return null;
    return {key:keyBytes.map(x=>x.toString(16).padStart(2,'0')).join(''),name,typeCode:flags&15};
  } catch { return null; }
}
function parseMeshcoreInvite(invite) {
  try {
    const card=parseContactCard(invite);
    if(card) return {name:card.name,type:`Contact card (type ${card.typeCode})`,contact:true};
    if(invite.length>2048 || /%(?![0-9a-fA-F]{2})/.test(invite)) return null;
    const match=/^meshcore:\/\/(channel|contact)\/add\?([^#]+)$/.exec(invite);
    if(!match) return null;
    const params=new URLSearchParams(match[2]), keys=[...params.keys()];
    const expected=match[1]==='channel'?['name','secret']:['name','public_key','type'];
    if(keys.length!==expected.length || expected.some(k=>params.getAll(k).length!==1) || keys.some(k=>!expected.includes(k))) return null;
    const name=params.get('name');
    if(!name.trim() || new TextEncoder().encode(name).length>31 || /[\u0000-\u001f\u007f-\u009f\ufffd]/.test(name)) return null;
    if(match[1]==='channel' ? !/^[a-f\d]{32}$/i.test(params.get('secret')) : !/^[a-f\d]{64}$/i.test(params.get('public_key')) || !/^[1-4]$/.test(params.get('type'))) return null;
    return {name,type:match[1]==='channel'?'Channel':`Contact (type ${params.get('type')})`,contact:match[1]==='contact'};
  } catch { return null; }
}
// Accepts a bare 64-hex public key (spaces and colons ignored), a meshcore://contact/add link or a business card.
function parseContactKeyInput(text) {
  text=String(text??'').trim();
  if(/^meshcore:\/\//i.test(text)) {
    const card=parseContactCard(text);
    if(card) {
      if(card.typeCode!==1 && card.typeCode!==3) return {link:true,error:'Only companion and room server contacts can be added here.'};
      return {link:true,card:text,key:card.key,name:card.name,type:card.typeCode===3?'room':'dm'};
    }
    if(!text.startsWith('meshcore://contact/add?') || !parseMeshcoreInvite(text)) return {link:true,error:'That is not a valid MeshCore contact link.'};
    const params=new URLSearchParams(text.slice(text.indexOf('?')+1)), type=params.get('type');
    if(type!=='1' && type!=='3') return {link:true,error:'Only companion and room server contacts can be added here.'};
    return {link:true,key:params.get('public_key').toLowerCase(),name:params.get('name').trim(),type:type==='3'?'room':'dm'};
  }
  const key=text.replace(/[\s:]+/g,'');
  if(!/^[0-9a-f]{64}$/i.test(key)) return {error:'Enter a public key of 64 hexadecimal characters.'};
  if(/^0+$/.test(key)) return {error:'That public key is not valid.'};
  return {key:key.toLowerCase()};
}
function contactNameError(name) {
  if(new TextEncoder().encode(name).length>31) return 'Contact names are limited to 31 bytes.';
  if(/[\u0000-\u001f\u007f-\u009f]/.test(name)) return 'Contact names cannot contain control characters.';
  return '';
}
// Message text with its links made live: web links open in a new tab, and MeshCore invitations and contact cards open
// a dialog to review them. Taps and double-clicks on a link do not reach the message under it.
const MESSAGE_LINK_PATTERN=/meshcore:\/\/(?:(?:channel|contact)\/add\?[^\s<>"']+|[0-9a-f]{200,512}(?![0-9a-z]))|https?:\/\/[^\s<>"']+/gi;
// A link ends before closing punctuation, keeping a closing bracket that has its opening one inside the link.
function trimMessageLink(link) {
  for(;;) {
    const last=link.slice(-1),open={')':'(',']':'[','}':'{'}[last];
    if(/[.,;:!?'"]/.test(last) || (open && link.split(open).length<=link.split(last).length-1)) link=link.slice(0,-1);
    else return link;
  }
}
function webLinkHref(link) {
  try { const url=new URL(link); return url.protocol==='http:'||url.protocol==='https:'?url.href:null; } catch { return null; }
}
function guardMessageLink(el) {
  el.addEventListener('dblclick',e=>e.stopPropagation());
  el.addEventListener('pointerdown',e=>e.stopPropagation());
  el.addEventListener('click',e=>e.stopPropagation());
}
function renderInviteText(target,text) {
  text=String(text??'');target.replaceChildren();
  const pattern=new RegExp(MESSAGE_LINK_PATTERN.source,'gi');let last=0,match;
  while((match=pattern.exec(text))) {
    if(match.index>0 && !/[\s(\[{<'"]/.test(text[match.index-1])) continue;
    const link=trimMessageLink(match[0]);
    if(/^https?:/i.test(link)) {
      const href=webLinkHref(link);if(!href) continue;
      pattern.lastIndex=match.index+link.length;
      target.append(document.createTextNode(text.slice(last,match.index)));
      const a=document.createElement('a');a.className='message-link';a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.textContent=link;
      guardMessageLink(a);target.append(a);last=pattern.lastIndex;continue;
    }
    const parsed=parseMeshcoreInvite(link);if(!parsed) continue;
    pattern.lastIndex=match.index+link.length;
    target.append(document.createTextNode(text.slice(last,match.index)));
    const button=document.createElement('button');button.type='button';button.className='meshcore-invite-link';button.textContent=link;
    guardMessageLink(button);
    button.addEventListener('click',()=>openInviteDialog(link,parsed));
    target.append(button);last=pattern.lastIndex;
  }
  target.append(document.createTextNode(text.slice(last)));
}
let inviteDialogLink='';
function openInviteDialog(invite,parsed) {
  $('inviteName').textContent=parsed.name;$('inviteType').textContent=parsed.type;$('inviteOpen').setAttribute('href',invite);
  $('inviteAdd').hidden=!parsed.contact;inviteDialogLink=invite;
  $('inviteDialog').showModal();$('inviteCancel').focus();
}
// Adding a contact from an invitation fills in the Add contact form, where it is reviewed and sent to the radio.
$('inviteAdd').onclick=()=>{
  const invite=inviteDialogLink;$('inviteDialog').close();
  $('timelineNewChat').onclick();
  $('addContactKey').value=invite;$('addContactKey').oninput();$('addContactSubmit').focus();
};
$('inviteCancel').onclick=()=>$('inviteDialog').close();
$('inviteDialog').addEventListener('close',()=>{$('inviteOpen').removeAttribute('href');inviteDialogLink='';});
// END MESHCORE INVITES
// Each chat keeps its scroll position and the newest message read in it, across refreshes. A chat is keyed by its
// preference id where it has one, since conversation numbers change when the service restarts.
const CHAT_POSITIONS_KEY='farscape.chat-positions.v1';
function loadChatPositions(storage){try{const saved=JSON.parse(storage.getItem(CHAT_POSITIONS_KEY)||'{}');return saved&&typeof saved==='object'&&!Array.isArray(saved)?saved:{};}catch{return {};}}
let chatPositions=loadChatPositions(localStorage),chatPositionsTimer=0;
function persistChatPositions(){clearTimeout(chatPositionsTimer);chatPositionsTimer=setTimeout(()=>{try{localStorage.setItem(CHAT_POSITIONS_KEY,JSON.stringify(chatPositions));}catch{}},250);}
function chatPositionKey(id){const pref=channelPreferenceIds.get(id)||contactPreferenceIds.get(id);return pref?`pref:${pref}`:`id:${id}`;}
function chatRecord(id){const record=chatPositions[chatPositionKey(id)];return record&&typeof record==='object'?record:null;}
function isOutgoingMessage(m){return !!(m[7] ?? (!live && m[2]==='You'));}
// The index of the first message received after the read mark ({key,time}), or -1. A mark whose message is gone
// falls back to its time.
function firstUnreadIndex(messages,read,keyOf,outgoing){
  if(!read||typeof read!=='object')return -1;
  const at=typeof read.key==='string'?messages.findIndex(m=>keyOf(m)===read.key):-1;
  if(at<0&&!Number.isFinite(read.time))return -1;
  for(let i=at<0?0:at+1;i<messages.length;i++) if((at>=0||messages[i][1]>read.time)&&!outgoing(messages[i])) return i;
  return -1;
}
function unreadFrom(messages,index,outgoing){let count=0;if(index>=0)for(let i=index;i<messages.length;i++)if(!outgoing(messages[i]))count++;return count;}
function chatUnreadCount(id){const messages=trackMessages(id);return unreadFrom(messages,firstUnreadIndex(messages,chatRecord(id)?.read,stableMessageKey,isOutgoingMessage),isOutgoingMessage);}
// Moves a chat's read mark forward to a message, never back.
function markChatRead(id,message){
  if(!message)return;
  const messages=trackMessages(id),key=chatPositionKey(id),record=chatPositions[key]&&typeof chatPositions[key]==='object'?chatPositions[key]:(chatPositions[key]={});
  const index=messages.indexOf(message),current=record.read?messages.findIndex(m=>stableMessageKey(m)===record.read.key):-1;
  if(record.read&&(current>=0?index<=current:message[1]<=record.read.time))return;
  record.read={key:stableMessageKey(message),time:message[1]};persistChatPositions();
}
// A conversation seen for the first time starts with everything read, so only messages that arrive later are unread.
function initialiseChatReadMarks(){
  if(!live)return;
  for(const entry of destinationEntries()){const messages=trackMessages(entry.id);if(messages.length&&!chatRecord(entry.id)?.read)markChatRead(entry.id,messages[messages.length-1]);}
}
let chatShown=null,chatDividerKey=null;
// Where the log is scrolled: at the bottom, or the first message in view and how far its top is from the log's top.
function chatScrollPosition(log){
  if(!log.clientHeight)return null;
  if(log.scrollHeight-log.scrollTop-log.clientHeight<=4)return {bottom:true};
  const top=log.getBoundingClientRect().top;
  for(const item of log.querySelectorAll('article')){const box=item.getBoundingClientRect();if(box.bottom>top)return {bottom:false,anchor:item.dataset.key,offset:Math.round(box.top-top)};}
  return {bottom:true};
}
function saveChatScroll(id){
  const position=chatScrollPosition($('messages'));if(!position)return;
  const key=chatPositionKey(id),record=chatPositions[key]&&typeof chatPositions[key]==='object'?chatPositions[key]:(chatPositions[key]={});
  if(JSON.stringify(record.scroll)!==JSON.stringify(position)){record.scroll=position;persistChatPositions();}
}
// Messages count as read once they have been on screen in the chat view.
function markVisibleChatRead(id){
  if(mode!=='chat'||document.visibilityState==='hidden')return;
  const log=$('messages'),bottom=log.getBoundingClientRect().bottom;let last=null;
  for(const item of log.querySelectorAll('article'))if(item.getBoundingClientRect().top<bottom-8)last=item;else break;
  if(last?.message)markChatRead(id,last.message);
}
function restoreChatScroll(log,position,divider){
  if(divider&&(!position||position.bottom)){log.scrollTop+=divider.getBoundingClientRect().top-log.getBoundingClientRect().top-8;return;}
  const anchor=position&&!position.bottom?[...log.querySelectorAll('article')].find(item=>item.dataset.key===position.anchor):null;
  if(anchor)log.scrollTop+=anchor.getBoundingClientRect().top-log.getBoundingClientRect().top-position.offset;
  else log.scrollTop=log.scrollHeight;
}
function chat() {
  sidebar();
  const id=channel(),log=$('messages'),same=chatShown===id;
  if(same)saveChatScroll(id);
  $('chatTitle').textContent = title(id) || 'No conversation';
  const messages=trackMessages(id),record=chatRecord(id);
  if(!same)chatDividerKey=null;
  // The divider marks where unread messages began when the chat was opened, and stays there while it is open.
  // One is added later only for messages that arrive while the reader is scrolled up.
  if(chatDividerKey===null&&!(same&&record?.scroll?.bottom)){const index=firstUnreadIndex(messages,record?.read,stableMessageKey,isOutgoingMessage);if(index>=0)chatDividerKey=stableMessageKey(messages[index]);}
  let divider=null;
  const items=[];
  messages.forEach((m,index) => {
    const outgoing = isOutgoingMessage(m);
    const key=stableMessageKey(m);
    if(key===chatDividerKey&&!divider){const count=unreadFrom(messages,index,isOutgoingMessage);divider=element('div',count?`${count} unread message${count===1?'':'s'}`:'Unread messages','unread-divider');divider.setAttribute('role','separator');items.push(divider);}
    const item = element('article', '', outgoing ? 'outgoing' : '');
    item.dataset.key=key;item.message=m;
    const authorLine=element('strong',m[2]);if(isFavoriteMessage(m))authorLine.append(document.createTextNode(` ${favoriteEmoji}`));
    const body=element('p','');renderInviteText(body,m[3]);
    item.append(authorLine,element('time',` · ${clock(m[1])}`),body);
    if (outgoing) {
      const label = dmDelivery(m[5]);
      if (label) {
        const note=element('small',label,'dm-delivery failed');
        if (canRetryMessage(m)) { const retry=element('button','Retry','message-retry');retry.type='button';retry.title='Send this message again';retry.onclick=()=>retryMessage(m,retry);note.append(' ',retry); }
        item.append(note);
      }
    }
    items.push(item);
  });
  log.replaceChildren(...items);
  chatShown=id;
  syncComposer();
  restoreChatScroll(log,chatRecord(id)?.scroll,same?null:divider);
  saveChatScroll(id);
  markVisibleChatRead(id);
}
let chatScrollQueued=false;
$('messages').addEventListener('scroll',()=>{
  if(chatScrollQueued||chatShown===null)return;
  chatScrollQueued=true;
  requestAnimationFrame(()=>{chatScrollQueued=false;if(chatShown===null)return;saveChatScroll(chatShown);markVisibleChatRead(chatShown);});
},{passive:true});
document.addEventListener('visibilitychange',()=>{if(chatShown!==null)markVisibleChatRead(chatShown);});
addEventListener('pagehide',()=>{if(chatShown!==null)saveChatScroll(chatShown);clearTimeout(chatPositionsTimer);try{localStorage.setItem(CHAT_POSITIONS_KEY,JSON.stringify(chatPositions));}catch{}});
// A companion the radio dropped from its contact list keeps its conversation but cannot be sent to until added again.
const OFF_RADIO_HINT='Not on the radio’s contact list: add it again from Contacts to send.';
function syncComposer() {
  const c=contacts.get(channel()), room=c?.kind==='room';
  document.documentElement.style.setProperty('--active-track-color',trackColor(c?.kind||'channel',channel()));
  $('roomControls').hidden=!room;
  $('roomJoin').hidden=$('roomPassword').hidden=!!c?.joined;
  $('roomLeave').hidden=!c?.joined;
  $('roomJoin').disabled=!radioReady || !!c?.busy;
  $('roomLeave').disabled=!radioReady;
  $('roomResync').disabled=!radioReady || !!c?.busy;
  if (room) $('roomStatus').textContent=radioReady ? (c.busy || (c.joined ? 'Logged in' : c.login_error || 'Not logged in')) : 'Companion disconnected';
  $('destination').textContent = title(channel()) || 'No conversation';
  const draftValue=drafts[channel()] || '';
  if($('draft').value!==draftValue) $('draft').value=draftValue;
  markMessageLength($('draft'),channel(),draftValue);
  $('draft').disabled = $('composer').querySelector('button').disabled = live && !(radioReady && title(channel()) && c?.onRadio!==false && (c?.kind!=='room' || c.joined));
  if(live) $('draft').placeholder = c?.onRadio===false ? OFF_RADIO_HINT : 'Type a message…';
  syncMessageZoomReplyHint();
  syncByteNotice();
}
function selectTrack(i, redraw=true) {
  if (activeChannel !== i) $('roomPassword').value='';
  selectedTrackGroup=null;
  activeChannel = i;
  lastChatPending=false;
  $('timelineNotice').hidden=true;
  if(followLive){const newest=newestTime(i);if(Number.isFinite(newest))start=newest-span*.82;}
  syncComposer();
  for (const label of $('board').querySelectorAll('button.name')) {
    const active = Number(label.dataset.channel) === i;
    label.setAttribute('aria-pressed', String(active));
    label.closest('.row')?.classList.toggle('active', active);
  }
  if (redraw && followLive) timeline();
  else updateMessageNav();
}
// Messages grouped by track and sorted by time. Rebuilt only when `data` is replaced
// (each refresh) or grows (demo sends), so timeline redraws stop rescanning every message per track.
const compareMessages=(a,b)=>a[1]-b[1] || (a[4]??0)-(b[4]??0);
let trackMessageIndex={source:null,length:-1,byTrack:new Map()};
function trackMessages(id) {
  if(trackMessageIndex.source!==data || trackMessageIndex.length!==data.length) {
    const byTrack=new Map();
    for(const m of data) { let list=byTrack.get(m[0]); if(!list) byTrack.set(m[0],list=[]); list.push(m); }
    for(const list of byTrack.values()) list.sort(compareMessages);
    trackMessageIndex={source:data,length:data.length,byTrack};
  }
  return trackMessageIndex.byTrack.get(id) || [];
}
function timelineRowMessages(row) {
  if(!row.trackIds) return trackMessages(row.i);
  if(row.trackIds.length===1) return trackMessages(row.trackIds[0]);
  // A group bar's merged list is kept on its row until the index is rebuilt: a redraw reads it several times, and a
  // pan reads it again each time a bar crosses a layout boundary.
  trackMessages(row.trackIds[0]);
  if(row.mergedIndex!==trackMessageIndex) {row.mergedMessages=row.trackIds.flatMap(id=>trackMessages(id)).sort(compareMessages);row.mergedIndex=trackMessageIndex;}
  return row.mergedMessages;
}
function newestTime(id) {
  let time=-Infinity;
  for(const m of trackMessages(id)) if(Number.isFinite(m[1])) time=Math.max(time,m[1]);
  return time;
}
function syncTrackingControls() {
  $('followToggle').setAttribute('aria-pressed',String(followLive));
  $('followToggle').setAttribute('aria-label',followLive?'Pause following latest':'Follow latest');
  $('followToggle').title=followLive?'Pause following latest · F':'Follow latest · F';
  $('liveToggle').setAttribute('aria-pressed',String(liveTrack));
  $('liveToggle').setAttribute('aria-label',liveTrack?'Stop live edge tracking':'Start live edge tracking');
  $('liveToggle').title=liveTrack?'Stop live edge tracking · T':'Live edge · T';
  $('board').classList.toggle('live-tracking',liveTrack);
  updateTimeReadout();
  if(liveTrack) scheduleLiveFrame();
  else if(liveFrame){cancelAnimationFrame(liveFrame);liveFrame=0;}
}
function setFollow(enabled) {
  if(playbackRunning) pausePlayback();
  followLive=enabled;
  liveTrack=false;
  syncTrackingControls();
  if(enabled) timeline();
}
function setLiveTrack(enabled) {
  if(enabled) {
    if(playbackRunning) pausePlayback();
    cueTime=null;cueMessageKey=null;playheadTime=null;playbackQueue=[];playbackIndex=-1;
  }
  liveTrack=enabled && live;
  followLive=false;
  liveLastSecond=-1;
  syncTrackingControls();syncPlaybackControls();
  timeline();
}
// Changing the timescale keeps playback, Live and Follow running: live and follow re-anchor the
// view on every redraw, and timed playback centres on the playhead.
function zoom(next, fraction = .5, anchorOverride = null) {
  next = Math.max(MIN_TIME_SPAN, Math.min(MAX_TIME_SPAN, next));
  const anchorTime=Number.isFinite(anchorOverride)?anchorOverride:playheadTime;
  if(Number.isFinite(anchorTime)) {
    const position=(anchorTime-start)/span;
    fraction=position>=0 && position<=1 ? position : .5;
    start=anchorTime-next*fraction;
  } else start += (span - next) * fraction;
  span = next;
}
// A selected group stands in for the selected track while its bar shows its tracks' messages (a collapsed group with
// "Show messages in collapsed group bars" on, or a focused group): previous and next step through all of them.
function selectedGroupTrackKeys() {
  if(!selectedTrackGroup) return null;
  for(const row of $('board').querySelectorAll('.row.group-message-row[data-group-keys]'))
    if(row.dataset.trackGroupRow===selectedTrackGroup) return new Set(row.dataset.groupKeys.split(' '));
  return null;
}
function inActiveTrack(message,keys=selectedGroupTrackKeys()) {
  return keys ? keys.has(trackKey(trackKind(message[0]),message[0])) : message[0]===channel();
}
function messagesForActiveTrack() {
  const keys=selectedGroupTrackKeys();
  if(!keys) return trackMessages(channel());
  return [...keys].flatMap(key=>trackMessages(Number(key.slice(key.indexOf(':')+1)))).filter(m=>inActiveTrack(m,keys)).sort(compareMessages);
}
// Previous/next message stay in the selected track (or group) and skip messages in every other track.
function playbackQueueTrackIndex(direction) {
  const keys=selectedGroupTrackKeys();
  for(let i=playbackIndex+direction;i>=0 && i<playbackQueue.length;i+=direction) if(inActiveTrack(playbackQueue[i],keys)) return i;
  return -1;
}
function activeTrackJumpTarget(messages,direction,{selected,reference}) {
  if(!messages.length) return null;
  const index=selected ? messages.findIndex(m=>m===selected || (m[4]!=null && m[4]===selected[4])) : -1;
  if(index>=0) return messages[index+direction]||null;
  // Nothing in this track is selected: step from the current position instead.
  if(!Number.isFinite(reference)) return direction<0?messages.at(-1):messages[0];
  if(direction>0) return messages.find(m=>m[1]>reference)||null;
  return messages.findLast(m=>m[1]<reference)||null;
}
function activeTrackJumpMessage(direction) {
  const ownSelection=selected && inActiveTrack(selected) ? selected : null;
  const reference=selected ? selected[1] : Number.isFinite(playheadTime) ? playheadTime : visibleTimeMidpoint();
  return activeTrackJumpTarget(messagesForActiveTrack(),direction,{selected:ownSelection,reference});
}
function updateMessageNav() {
  if(playbackQueue.length && playbackIndex>=0) {
    $('previousMessage').disabled=playbackQueueTrackIndex(-1)<0;
    $('nextMessage').disabled=playbackQueueTrackIndex(1)<0;
    return;
  }
  $('previousMessage').disabled=!activeTrackJumpMessage(-1);
  $('nextMessage').disabled=!activeTrackJumpMessage(1);
}
// Skipping to a message moves the cue point (and the stopped playhead) to it, so play and stop start from there.
function moveCueToMessage(message) {
  cueTime=message[1];cueMessageKey=messageKey(message);
  if(!playbackRunning) playheadTime=cueTime;
}
function jumpMessage(direction) {
  const target=activeTrackJumpMessage(direction);
  if(!target) return;
  if(playbackRunning) pausePlayback();
  moveCueToMessage(target);playbackQueue=[];playbackIndex=-1;
  inspect([target],target);syncPlaybackControls();
}
function selectTrackGroup(id) {
  selectedTrackGroup=id;
  for(const row of $('board').querySelectorAll('.row[data-track-key],.row[data-track-group-row]'))row.classList.toggle('active',row.dataset.trackGroupRow===id);
  for(const label of $('board').querySelectorAll('.row[data-track-key] button.name'))label.setAttribute('aria-pressed','false');
  updateMessageNav();
}
function setRulerPosition(time) {
  if(playbackRunning) pausePlayback();
  followLive=false;liveTrack=false;syncTrackingControls();
  cueTime=time;cueMessageKey=null;playheadTime=time;selected=null;playbackQueue=[];playbackIndex=-1;
  closeMessageZoom();$('timelineNotice').hidden=true;timeline();
}
function setCuePoint() {
  if(playbackRunning) pausePlayback();
  const keys=visibleTrackKeys();
  const selectedVisible=selected && keys.has(trackKey(trackKind(selected[0]),selected[0]));
  cueTime=selectedVisible?selected[1]:start;
  cueMessageKey=selectedVisible?messageKey(selected):null;
  playheadTime=cueTime;playbackQueue=[];playbackIndex=-1;
  setFollow(false);
  if(cueTime<start || cueTime>=start+span) start=cueTime;
  $('timelineNotice').hidden=true;
  timeline();syncPlaybackControls();
}
// Negative speeds play backwards in time. Jump always steps forwards.
const PLAYBACK_SPEEDS=['-128','-64','-32','-16','-8','-4','-2','-1','1','2','4','8','16','32','64','128','jump'];
function playbackDirection(speed=playbackSpeed){return speed!=='jump' && Number(speed)<0?-1:1;}
let playbackQueueDirection=1;
// The queue is always in time order. Forwards it holds the messages from the cue (or from an
// earlier playhead) onwards; backwards it holds those up to the cue (or a later playhead).
function playbackMessagesFromCue(direction=playbackDirection(),through=cueTime) {
  const keys=visibleTrackKeys(),edge=Number.isFinite(through)?through:cueTime;
  const from=direction<0?-Infinity:Math.min(cueTime,edge),to=direction<0?Math.max(cueTime,edge):Infinity;
  playbackQueueDirection=direction;
  return data.filter(m=>keys.has(trackKey(trackKind(m[0]),m[0])) && m[1]>=from && m[1]<=to)
    .sort((a,b)=>a[1]-b[1] || (a[4]??0)-(b[4]??0));
}
// Forwards, playbackIndex is the last message reached; backwards, it is the next one to reach.
function playbackIndexAtPlayhead(queue,direction,playhead) {
  const next=queue.findIndex(m=>direction<0?m[1]>=playhead:m[1]>playhead);
  return (next<0?queue.length:next)-1;
}
// Changing between forward and reverse speeds rebuilds the queue around the playhead.
function syncPlaybackDirection() {
  const direction=playbackDirection();
  if(playbackQueueDirection===direction || !playbackQueue.length) {playbackQueueDirection=direction;return;}
  playbackQueue=playbackMessagesFromCue(direction,playheadTime);
  playbackIndex=Number.isFinite(playheadTime)?playbackIndexAtPlayhead(playbackQueue,direction,playheadTime):direction<0?playbackQueue.length-1:-1;
}
function playbackEndNotice(direction=playbackDirection()) {
  pausePlayback();$('timelineNotice').textContent=direction<0?'Playback reached the first visible message.':'Playback reached the last visible message.';$('timelineNotice').hidden=false;
}
function showPlaybackMessage(message) {
  playheadTime=message[1];selected=message;
  start=message[1]-span/2;
  timeline();read([message],message);updatePlaybackMarkers();
}
function pausePlayback() {
  if(playbackTimer){clearInterval(playbackTimer);playbackTimer=0;}
  playbackRunning=false;syncPlaybackControls();
}
function advancePlayback() {
  const next=playbackIndex+1;
  if(next>=playbackQueue.length) {
    pausePlayback();$('timelineNotice').textContent='Playback reached the last visible message.';$('timelineNotice').hidden=false;return;
  }
  playbackIndex=next;showPlaybackMessage(playbackQueue[playbackIndex]);
}
function moveTimedPlaybackTimeline() {
  const layout=timedPlaybackLayout,board=$('board');
  if(!layout || liveTrack || followLive || layout.board!==board || layout.span!==span || start<layout.start || start>=layout.nextBoundary || board.clientWidth!==layout.width || window.innerWidth!==layout.viewportWidth) return false;
  if(layout.lanes.some(({lane,width})=>lane.clientWidth!==width)) return false;
  timelinePanLayout=null;
  for(const {lane} of layout.lanes) for(const clip of lane.querySelectorAll('.clip')) {
    clip.style.left=`${(clip.messages[0][1]-start)/span*100}%`;
  }
  return true;
}
function tickTimedPlayback(now=performance.now()) {
  if(!playbackRunning || playbackSpeed==='jump') return;
  playheadTime=playbackClockTime+(now-playbackClockAt)/1000*Number(playbackSpeed);
  const reverse=playbackDirection()<0;
  let latestMessage=null;
  if(reverse) while(playbackIndex>=0 && playbackQueue[playbackIndex][1]>=playheadTime) latestMessage=playbackQueue[playbackIndex--];
  else while(playbackIndex+1<playbackQueue.length && playbackQueue[playbackIndex+1][1]<=playheadTime) latestMessage=playbackQueue[++playbackIndex];
  const last=reverse?playbackQueue[0]:playbackQueue.at(-1),ended=last && (reverse?playheadTime<=last[1]:playheadTime>=last[1]);
  if(ended) playheadTime=last[1];
  start=playheadTime-span/2;
  if(latestMessage || !moveTimedPlaybackTimeline()) timeline();
  if(latestMessage){selected=latestMessage;read([latestMessage],latestMessage);}
  updatePlaybackMarkers();
  if(ended) playbackEndNotice(reverse?-1:1);
}
function adjustPlaybackSpeed(direction) {
  const speeds=PLAYBACK_SPEEDS;
  let index=speeds.indexOf(playbackSpeed);
  index=Math.max(0,Math.min(speeds.length-1,index+(direction>0?1:-1)));
  playbackSpeed=speeds[index];
  $('playbackSpeed').value=playbackSpeed;
  if(playbackRunning) startPlaybackTimer();
  syncPlaybackControls();
}
function startPlaybackTimer() {
  if(playbackTimer) clearInterval(playbackTimer);
  syncPlaybackDirection();
  playbackClockTime=playheadTime;playbackClockAt=performance.now();
  playbackTimer=window.setInterval(playbackSpeed==='jump'?advancePlayback:tickTimedPlayback,playbackSpeed==='jump'?2500:50);
}
function togglePlayback() {
  if(playbackRunning){pausePlayback();return;}
  if(!Number.isFinite(cueTime)) setCuePoint();
  setFollow(false);
  const direction=playbackDirection();
  if(!playbackQueue.length) playbackQueue=playbackMessagesFromCue(direction);
  else syncPlaybackDirection();
  if(!playbackQueue.length) {
    $('timelineNotice').textContent=direction<0?'No visible messages at or before the cue point.':'No visible messages at or after the cue point.';$('timelineNotice').hidden=false;return;
  }
  if(playbackSpeed==='jump') {
    if(playbackIndex<0 || playbackIndex>=playbackQueue.length-1) {
      playbackIndex=cueMessageKey?playbackQueue.findIndex(m=>messageKey(m)===cueMessageKey):-1;
      if(playbackIndex<0) playbackIndex=playbackQueue.findIndex(m=>m[1]>=cueTime);
    }
    if(playbackIndex<0){$('timelineNotice').textContent='No visible messages at or after the cue point.';$('timelineNotice').hidden=false;return;}
    showPlaybackMessage(playbackQueue[playbackIndex]);
  } else if(direction<0) {
    if(!Number.isFinite(playheadTime) || (playbackIndex<0 && playheadTime<=playbackQueue[0][1])) {
      playheadTime=cueTime;playbackQueue=playbackMessagesFromCue(-1);playbackIndex=playbackQueue.length-1;
      if(!playbackQueue.length){$('timelineNotice').textContent='No visible messages at or before the cue point.';$('timelineNotice').hidden=false;return;}
    }
  } else {
    if(!Number.isFinite(playheadTime) || (playbackIndex>=playbackQueue.length-1 && playheadTime>=playbackQueue.at(-1)[1])) {playheadTime=cueTime;playbackIndex=-1;}
  }
  playbackRunning=true;syncPlaybackControls();
  startPlaybackTimer();
  if(playbackSpeed!=='jump') tickTimedPlayback(playbackClockAt);
}
function stopPlayback() {
  if(playbackTimer){clearInterval(playbackTimer);playbackTimer=0;}
  playbackRunning=false;playbackQueue=[];playbackIndex=-1;playheadTime=cueTime;selected=null;
  closeMessageZoom();$('timelineNotice').hidden=true;
  timeline();syncPlaybackControls();
}
function seekPlayback(direction) {
  if(playbackQueue.length && playbackIndex>=0) {
    const target=playbackQueueTrackIndex(direction);
    if(target<0) return;
    playbackIndex=target;moveCueToMessage(playbackQueue[target]);showPlaybackMessage(playbackQueue[target]);
    if(playbackRunning && playbackSpeed!=='jump') {playbackClockTime=playheadTime;playbackClockAt=performance.now();}
    syncPlaybackControls();
    return;
  }
  jumpMessage(direction);
}
function inspect(group, message) {
  setFollow(false);
  // A message reached inside the selected group's bar keeps the group selected.
  if(!inActiveTrack(group[0]) || !selectedGroupTrackKeys()) selectTrack(group[0][0],false);
  const first = group[0][1], last = group.at(-1)[1];
  const target = Math.max(MIN_TIME_SPAN, Math.min(MAX_TIME_SPAN, message ? 90 : (last - first) * 1.4));
  if (span > target) span=target;
  if(message) start=message[1]-span/2;
  else start=(first+last)/2-span/2;
  if(message) selected=message;
  timeline();
  read(group, message);
}
function read(group, message) {
  selected = message;
  for (const b of $('board').querySelectorAll('.clip')) b.setAttribute('aria-current', String(b.messages.includes(selected)));
  updateMessageNav();
}
function readerAdjacentMessage(messages,current,direction) {
  if(!current || !direction) return null;
  const list=messages.filter(m=>m[0]===current[0]).sort((a,b)=>a[1]-b[1] || (a[4]??0)-(b[4]??0));
  const index=list.findIndex(m=>m===current || (m[4]!=null && current[4]!=null && m[4]===current[4]));
  return index<0 ? null : list[index+direction] || null;
}
function readerSwipeDirection(dx,dy) {
  return Math.abs(dx)>=50 && Math.abs(dx)>Math.abs(dy)*1.3 ? (dx<0?1:-1) : 0;
}
function readerHasReplyText(text,prefix) {
  return !!(prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text).trim();
}
function readerReplyDraft(text,previousPrefix,author,kind,outgoing) {
  if(previousPrefix && text.startsWith(previousPrefix)) text=text.slice(previousPrefix.length);
  const prefix=kind!=='dm' && !outgoing && author && author!=='You' ? `@[${author}] ` : '';
  return prefix && !text.startsWith(prefix) ? {text:prefix+text,autoPrefix:prefix} : {text,autoPrefix:''};
}
function rulerTickStep(width) {
  const desired=Math.max(5,Math.min(12,Math.floor(width/110)));
  const raw=span/desired;
  return [1,2,5,10,15,30,60,120,300,600,900,1800,3600,7200,10800,21600,43200,86400].find(n=>n>=raw);
}
function renderRulerTicks(lane,at=start) {
  const step=rulerTickStep(lane.clientWidth),base=Math.floor(at/step)*step;
  lane.dataset.tickBase=String(base);lane.dataset.tickStep=String(step);lane.dataset.tickSpan=String(span);lane.dataset.tickTimeFormat=timeFormat;
  const existing=new Map([...lane.querySelectorAll('[data-tick-time]')].map(tick=>[tick.dataset.tickTime,tick]));
  for(let t=base;t<=at+span+step;t+=step) {
    for(let part=0;part<4;part++) {
      const tickTime=t+part*step/4,key=String(tickTime),kind=part?'ruler-minor':'ruler-major';
      let tick=existing.get(key);
      if(tick && !tick.classList.contains(kind)){tick.remove();tick=null;}
      if(!tick){
        tick=element(part?'span':'time',part?'':tickLabel(tickTime),'tick '+kind);
        tick.dataset.tickTime=key;
        if(part) tick.setAttribute('aria-hidden','true');
        lane.append(tick);
      }else if(!part){const label=tickLabel(tickTime);if(tick.textContent!==label)tick.textContent=label;}
      existing.delete(key);
    }
  }
  for(const tick of existing.values())tick.remove();
  const now=lane.querySelector('.now-marker');
  if(liveTrack&&!now){const marker=element('time','NOW','tick now-marker');marker.setAttribute('aria-label','Live edge now');lane.append(marker);}
  else if(!liveTrack&&now)now.remove();
  positionRulerTicks(lane,at);
}
function syncRulerTicks(lane,at=start) {
  const step=rulerTickStep(lane.clientWidth),base=Math.floor(at/step)*step;
  if(Number(lane.dataset.tickBase)!==base || Number(lane.dataset.tickStep)!==step || Number(lane.dataset.tickSpan)!==span || lane.dataset.tickTimeFormat!==timeFormat || !!lane.querySelector('.now-marker')!==liveTrack) renderRulerTicks(lane,at);
  else positionRulerTicks(lane,at);
}
function timelineGridGeometry(start,span,width,step) {
  return {spacing:width*step/span,offset:width*(Math.floor(start/step)*step-start)/span};
}
function rulerPixelPosition(position,pixelRatio,animate) {
  const ratio=Number.isFinite(pixelRatio)&&pixelRatio>0?pixelRatio:1;
  return animate?Math.round(position*ratio)/ratio:position;
}
function positionRulerTicks(lane,at=start) {
  const width=lane.clientWidth,pixelRatio=window.devicePixelRatio||1;
  if(width) {
    const {spacing,offset}=timelineGridGeometry(at,span,width,rulerTickStep(width));
    const board=$('board');
    const gridSpacing=`${spacing}px`,gridOffset=`${rulerPixelPosition(offset,pixelRatio,liveTrack)}px`;
    if(board.style.getPropertyValue?.('--timeline-grid-spacing')!==gridSpacing) board.style.setProperty('--timeline-grid-spacing',gridSpacing);
    if(board.style.getPropertyValue?.('--timeline-grid-offset')!==gridOffset) board.style.setProperty('--timeline-grid-offset',gridOffset);
  }
  for(const tick of lane.querySelectorAll('[data-tick-time]')) {
    const tickTime=Number(tick.dataset.tickTime),fraction=(tickTime-at)/span;
    const left=liveTrack?`${rulerPixelPosition(fraction*width,pixelRatio,true)}px`:`${fraction*100}%`;
    if(tick.style.left!==left) tick.style.left=left;
    tick.classList.toggle('edge-right',fraction>.9);
    const hidden=fraction<0 || fraction>1;
    if(tick.hidden!==hidden) tick.hidden=hidden;
    const isMajor=tick.classList.contains('ruler-major');
    const visibility=isMajor && (fraction>.9 || (liveTrack && Math.abs(fraction-liveMarkerFraction)<.055))?'hidden':'';
    if(tick.style.visibility!==visibility) tick.style.visibility=visibility;
  }
  const now=lane.querySelector('.now-marker');if(now && now.style.left!==`${liveMarkerFraction*100}%`) now.style.left=`${liveMarkerFraction*100}%`;
}
function revealLiveMarker(board,ruler) {
  const viewport=board.getBoundingClientRect(),lane=ruler.getBoundingClientRect();
  const header=ruler.previousElementSibling?.getBoundingClientRect();
  const left=Math.max(viewport.left+board.clientLeft,header?.right ?? -Infinity);
  const right=viewport.left+board.clientLeft+board.clientWidth;
  if(right<=left || !lane.width) return;
  const marker=lane.left+lane.width*liveMarkerFraction;
  if(marker<left+16 || marker>right-16) board.scrollLeft+=marker-(left+right)/2;
}
function timelineClipMaxHeight(rowHeight,clipInset,stackCount,stackGap=8,overlay=false) {
  const available=Math.max(1,rowHeight-2*clipInset);
  if(overlay)return available;
  return Math.min(available,Math.max(32,Math.floor((available-(stackCount-1)*stackGap)/stackCount)));
}
function groupDenseTimelineItems(items,bubbleWidth) {
  const groups=[];
  for(const item of items){
    let group=groups[groups.length-1];
    if(!group || item.left>=group.left+bubbleWidth){group={...item,messages:[]};groups.push(group);}
    group.messages.push(item.message);
  }
  return groups;
}
// The off-screen messages, oldest first, in the run of overlapping bubbles that leads into view.
// A bubble starts a fresh run when it begins at or after the previous one ends (all bubbles are as
// wide). Capped so a long unbroken run when zoomed far out stays cheap.
function timelineLeadInMessages(messages,visibleFrom,bubbleSpan,limit=500) {
  let first=messages.findIndex(m=>m[1]>=visibleFrom);
  if(first<0)first=messages.length;
  let from=first;
  // Message k joins the run before it unless it starts at least one bubble width after message k-1.
  while(from>0 && from<messages.length && first-from<limit && messages[from][1]-messages[from-1][1]<bubbleSpan)from--;
  return messages.slice(from,first);
}
// Items flagged leadIn are off-screen messages that still overlap the first visible ones. They take part
// in stack assignment, so a bubble keeps its stack when an earlier one scrolls away, but are not drawn.
function layoutTimelineMessages(placed,bubbleWidth,rowHeight,clipInset,groupMessages) {
  const stackEnds=[];
  for(const item of placed){
    let stack=stackEnds.findIndex(end=>end<=item.left);
    if(stack<0){stack=stackEnds.length;stackEnds.push(item.right);}else stackEnds[stack]=item.right;
    item.stack=stack;
  }
  placed=placed.filter(item=>!item.leadIn);
  const count=Math.max(1,...placed.map(item=>item.stack+1)),maxReadableStacks=Math.max(1,Math.floor((rowHeight-2*clipInset+8)/40));
  const dense=groupMessages && count>maxReadableStacks;
  return {items:dense?groupDenseTimelineItems(placed,bubbleWidth):placed.map(item=>({...item,messages:[item.message]})),dense,rowHeight,stackCount:dense?1:count};
}
// Double-clicking a track or group emoji opens the same settings as its palette button. A click on the
// emoji waits out the double-click window before its usual action, because that action can redraw the
// label and a second click would then land on a new element. A second click on the same emoji while
// the first is still waiting counts as the double-click: timing it here rather than reading the click
// count works the same for mouse, touch and older browsers (iOS Safari does not count taps).
let trackEmojiPending=null;
function trackEmojiClick(e,single,double){
  const emoji=e.target?.closest?.('.track-emoji');
  if(!emoji){single();return;}
  const pending=trackEmojiPending;
  if(pending){clearTimeout(pending.timer);trackEmojiPending=null;}
  if(pending?.emoji===emoji){e.preventDefault?.();e.stopPropagation?.();window.getSelection?.()?.removeAllRanges();double();return;}
  // A click on another emoji first finishes the one still waiting.
  pending?.single();
  const state={emoji,single,timer:setTimeout(()=>{if(trackEmojiPending===state)trackEmojiPending=null;single();},300)};
  trackEmojiPending=state;
}
// Group labels follow the channel label setting: an emoji alone, the emoji and name, or the name alone.
function fillTrackGroupLabel(toggle,group,collapsed) {
  toggle.replaceChildren(element('span',collapsed?'▸':'▾','track-group-chevron'));
  const emoji=channelLabelMode==='name'?'':group.emoji;
  if(!emoji){toggle.append(element('span',group.name,'track-group-name'));return;}
  toggle.classList?.add('has-track-emoji');
  toggle.append(trackEmojiMark(emoji));
  if(channelLabelMode==='emoji-name')toggle.append(element('span',group.name,'track-group-name'));
}
function channelTrackLabel(kind,id,name) {
  const emoji=channelTrackEmoji(kind,id);
  if(!emoji)return name;
  return channelLabelMode==='emoji-name'?`${emoji} ${name}`:emoji;
}
function channelTrackEmoji(kind,id) {
  if(channelLabelMode==='name')return '';
  const stable=kind==='channel'?channelPreferenceIds.get(id):contactPreferenceIds.get(id);
  const key=stable?(kind==='channel'?stable:`${kind}:${stable}`):null,emoji=key && channelEmojis[key];
  return typeof emoji==='string' && emoji.trim()?emoji:'';
}
function fillChannelTrackLabel(title,kind,id,name) {
  const emoji=channelTrackEmoji(kind,id);
  if(!emoji){title.textContent=name;return;}
  const mark=trackEmojiMark(emoji);
  // A class rather than :has(), which older Firefox, Safari and Chrome ignore along with the whole rule.
  title.classList?.add('has-track-emoji');
  title.replaceChildren(mark);
  // The name has its own box so the label can centre the emoji with flex layout and still cut a long name short.
  if(channelLabelMode==='emoji-name')title.append(element('span',name,'track-name'));
}
// How far (in em) to move an emoji so its drawn shape, not its line box, is centred. Emoji fonts place their glyphs
// differently (Apple Color Emoji sits high in its box), so each one is measured once with canvas text metrics. A
// browser without those metrics leaves the emoji where the font puts it.
const TRACK_EMOJI_FONT='"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const emojiInkShifts=new Map();
function emojiInkShift(emoji,measure){
  if(emojiInkShifts.has(emoji))return emojiInkShifts.get(emoji);
  let shift=0;
  try{
    const m=measure(emoji),fontA=m.fontBoundingBoxAscent,fontD=m.fontBoundingBoxDescent,inkA=m.actualBoundingBoxAscent,inkD=m.actualBoundingBoxDescent;
    if([fontA,fontD,inkA,inkD].every(Number.isFinite)&&inkA+inkD>0){
      // With line-height:1 the box is 1em tall and the baseline sits (1em + ascent - descent) / 2 below its top.
      const baseline=(100+fontA-fontD)/2,inkCentre=baseline+(inkD-inkA)/2;
      shift=(50-inkCentre)/100;
      if(Math.abs(shift)>.3)shift=0;
      shift=Math.round(shift*1000)/1000;
    }
  }catch{}
  emojiInkShifts.set(emoji,shift);
  return shift;
}
// Draws the emoji at 100px on its baseline and scans the pixels for where it is drawn: text metrics report the font's
// box for colour emoji rather than the shape itself.
let emojiMeasureContext=null;
function measureEmojiAt100px(emoji){
  if(!emojiMeasureContext){const canvas=document.createElement('canvas');canvas.width=canvas.height=240;emojiMeasureContext=canvas.getContext('2d',{willReadFrequently:true});}
  const c=emojiMeasureContext,baseline=160;
  c.clearRect(0,0,240,240);c.font=`100px ${TRACK_EMOJI_FONT}`;c.textBaseline='alphabetic';c.fillStyle='#000';c.fillText(emoji,20,baseline);
  const font=c.measureText(emoji),pixels=c.getImageData(0,0,240,240).data;
  let top=-1,bottom=-1;
  for(let y=0;y<240;y++){for(let x=0;x<240;x++)if(pixels[(y*240+x)*4+3]>40){if(top<0)top=y;bottom=y;break;}}
  if(top<0)return {};
  return {fontBoundingBoxAscent:font.fontBoundingBoxAscent,fontBoundingBoxDescent:font.fontBoundingBoxDescent,actualBoundingBoxAscent:baseline-top,actualBoundingBoxDescent:bottom+1-baseline};
}
function trackEmojiMark(emoji){
  const mark=element('span',emoji,'track-emoji'),shift=emojiInkShift(emoji,measureEmojiAt100px);
  if(shift)mark.style?.setProperty('--emoji-ink-shift',`${shift}em`);
  return mark;
}
// Auto emoji size: each track emoji fills the height its header leaves free (all of a one-line
// track's label; the space above the track buttons on taller tracks), then shrinks if it would be
// wider than the label. In emoji-and-name mode up to half the label width stays for the name.
function fitAutoTrackEmojis(trackRows) {
  const auto=channelEmojiSize==='auto';
  if(!auto&&CHANNEL_EMOJI_SIZES[channelEmojiSize]<=1)return;
  const px=value=>parseFloat(value)||0;
  for(const {lane} of trackRows) {
    const header=lane.previousElementSibling,label=header?.querySelector('.name'),mark=label?.querySelector('.track-emoji');
    if(!mark)continue;
    mark.style.fontSize='';
    const headerStyle=getComputedStyle(header),labelStyle=getComputedStyle(label);
    const compact=header.parentElement.classList.contains('compact-track-row');
    const labelChrome=px(labelStyle.paddingTop)+px(labelStyle.paddingBottom)+px(labelStyle.borderTopWidth)+px(labelStyle.borderBottomWidth);
    let height;
    if(compact) height=label.getBoundingClientRect().height-labelChrome;
    else {
      const others=[...header.children].filter(child=>child!==label && !child.hidden && !['absolute','fixed'].includes(getComputedStyle(child).position) && child.getBoundingClientRect().height>0);
      const othersHeight=others.reduce((sum,child)=>{const cs=getComputedStyle(child);return sum+child.getBoundingClientRect().height+px(cs.marginTop)+px(cs.marginBottom);},0);
      height=header.clientHeight-px(headerStyle.paddingTop)-px(headerStyle.paddingBottom)-othersHeight-px(headerStyle.rowGap)*others.length-labelChrome;
    }
    // Space taken before the emoji: a DM/room icon, or a group's chevron and the gap after it.
    const icon=label.querySelector('.track-type-icon,.track-group-chevron'),iconWidth=icon?icon.getBoundingClientRect().width+px(getComputedStyle(icon).marginLeft)+px(getComputedStyle(icon).marginRight)+(icon.nextSibling?px(labelStyle.columnGap):0):0;
    const contentWidth=label.clientWidth-px(labelStyle.paddingLeft)-px(labelStyle.paddingRight)-iconWidth;
    let nameWidth=0;
    if(mark.nextSibling) {const range=document.createRange();range.setStartAfter(mark);range.setEndAfter(label.lastChild);nameWidth=range.getBoundingClientRect().width;}
    const width=contentWidth-Math.min(nameWidth,contentWidth/2);
    if(!(height>0 && width>0))continue;
    // A chosen size stays as it is where it fits, and shrinks to fit a track too short or narrow for it.
    if(!auto){const natural=mark.getBoundingClientRect();if(natural.height<=height && natural.width<=width)continue;height=Math.min(height,parseFloat(getComputedStyle(mark).fontSize)||height);}
    mark.style.fontSize=`${height}px`;
    const box=mark.getBoundingClientRect();
    let size=Math.max(8,Math.floor(height*Math.min(1,width/box.width,height/box.height)));
    mark.style.fontSize=`${size}px`;
    // The label's line box can be a little taller than the emoji; trim any remaining overflow.
    for(let tries=0;tries<4;tries++) {
      const over=Math.max(compact?label.scrollHeight-label.clientHeight:header.scrollHeight-header.clientHeight,mark.getBoundingClientRect().width-width);
      if(over<=0 || size<=8)break;
      size=Math.max(8,size-Math.ceil(over));mark.style.fontSize=`${size}px`;
    }
  }
}
// Refit after layout changes that do not redraw the timeline (window resizes) and once late
// emoji or label fonts arrive: measuring with a fallback font leaves the emoji the wrong size.
function refitAutoTrackEmojis() {
  if(CHANNEL_EMOJI_SIZES[channelEmojiSize]<=1&&channelEmojiSize!=='auto' || mode!=='timeline')return;
  const board=$('board');if(!board)return;
  fitAutoTrackEmojis([...board.querySelectorAll('.row[data-track-key] > .lane,.row[data-track-group-row] > .track-group-bar')].map(lane=>({lane})));
}
let autoEmojiRefitFrame=0;
function scheduleAutoEmojiRefit(){if(autoEmojiRefitFrame)return;autoEmojiRefitFrame=requestAnimationFrame(()=>{autoEmojiRefitFrame=0;refitAutoTrackEmojis();});}
function stableMessageKey(message){
  if(!message)return '';
  const [id,time,sender,text,messageId]=message;
  const stable=channelPreferenceIds.get(id)||contactPreferenceIds.get(id)||`legacy:${trackKind(id)}:${id}`;
  const messageKey=messageId!=null?`id:${messageId}`:`fallback:${time}:${sender}:${text}`;
  return `${stable}:${messageKey}`;
}
function isFavoriteMessage(message){return favoriteMessages.has(stableMessageKey(message));}
function toggleFavoriteMessage(message){const key=stableMessageKey(message);if(!key)return false;if(favoriteMessages.has(key))favoriteMessages.delete(key);else favoriteMessages.add(key);try{localStorage.setItem('farscape.favorite-messages.v1',JSON.stringify([...favoriteMessages]));}catch{}return favoriteMessages.has(key);}
function favoriteMarker(message){return isFavoriteMessage(message)?element('span',favoriteEmoji,'favorite-message-marker'):null;}
function selectTimelineMessage(message) {
  if(!message)return;
  activeChannel=message[0];selected=message;setCuePoint();syncComposer();
}
function createTimelineTrackRenderer({laneWidths,timedPlayback,oldPositions,hadTimeline,animateFollow,previousSpan,previousStart,followTargets}) {
  let nextPlaybackBoundary=Infinity;
  function renderTrack(trackRow,rowIndex) {
    let {lane,kind,rowHeight,clipInset}=trackRow;
    const laneWidth=laneWidths[rowIndex],mergedGroup=!!trackRow.trackIds,allMessages=timelineRowMessages(trackRow);
    const bubbleWidth=Math.min(340,Math.max(0,window.innerWidth-170));
    if(timedPlayback && laneWidth>0) for(const message of allMessages) {
      const entry=message[1]-span,exit=message[1]+bubbleWidth/laneWidth*span;
      if(entry>=start) nextPlaybackBoundary=Math.min(nextPlaybackBoundary,entry);
      if(exit>=start) nextPlaybackBoundary=Math.min(nextPlaybackBoundary,exit);
    }
    const visibleFrom=start-(bubbleWidth/laneWidth)*span;
    const messages=allMessages.filter(m=>m[1]>=visibleFrom && m[1]<start+span);
    // Messages stack first-fit from the left, so a bubble's stack depends on the bubbles it overlaps
    // before it. Lay out from the start of the overlapping run that reaches into view, not from the
    // view's edge, so bubbles keep their places as earlier ones scroll off.
    const leadIn=timelineLeadInMessages(allMessages,visibleFrom,(bubbleWidth/laneWidth)*span);
    const placed=[...leadIn.map(message=>({message,leadIn:true})),...messages.map(message=>({message}))].map(item=>{
      const x=(item.message[1]-start)/span*laneWidth;
      const left=x;
      return {...item,x,left,right:left+bubbleWidth};
    }).sort((a,b)=>a.left-b.left || a.message[1]-b.message[1] || (a.message[4]??0)-(b.message[4]??0));
    const layout=layoutTimelineMessages(placed,bubbleWidth,rowHeight,clipInset,messageStacking==='grouped');
    const {items:renderItems,dense,stackCount}=layout,stackGap=messageStacking==='individual'?0:8;
    if(layout.rowHeight!==rowHeight){rowHeight=layout.rowHeight;lane.parentElement.style.height=`${rowHeight}px`;lane.parentElement.style.minHeight=`${rowHeight}px`;lane.style.setProperty('--track-row-height',`${rowHeight}px`);}
    const overlay=clipInset===0&&messageStacking==='individual';
    const clipHeight=timelineClipMaxHeight(rowHeight,clipInset,stackCount,stackGap,overlay);
    // Track height is a fixed limit. Bubbles fit their text (up to the track height), stack below the previous one while there is room, and overlap once there is not (see positionTrackStacks).
    lane.style.setProperty('--track-clip-height',`${clipInset>0?Math.max(1,rowHeight-2*clipInset):clipHeight}px`);
    const stackClips=[];
    let renderOrder=0;
    const clipFragment=document.createDocumentFragment(), orderedClips=[];
    const oldClips=[...lane.querySelectorAll('.clip')], reusable=new Map();
    for(const clip of oldClips) {const key=clip.dataset.timelineKey;if(!reusable.has(key)) reusable.set(key,[]);reusable.get(key).push(clip);}
    for(const {message:m,x,stack:originalStack,messages:group} of renderItems) {
      const stack=dense?0:originalStack;
      const key=`${m[0]}:${m[4] ?? `${m[1]}-${m[2]}-${m[3]}`}`;
      const kept=reusable.get(key)?.shift(),b=kept||element('button','','clip');
      b.messages=group;b.visibleMessages=group;
      if(b.contentKey!==timelineClipContentKey(b,m)) renderTimelineClipContent(b,m);
      else b.renderedMessage=m;
      b.classList.toggle('dm-failed',m[7]===true && m[5]==='Failed');
      const messageKind=mergedGroup?trackKind(m[0]):kind;
      if(mergedGroup) {const color=trackColor(messageKind,m[0]);b.style.setProperty('--track',color);b.style.setProperty('--track-ink',trackInk(color));b.style.setProperty('--track-shade',trackShade(color));}
      setSenderBubbleColor(b.style,messageKind,m,contactPreferenceIds.get(m[0]));
      b.style.height='';
      b.style.left=liveTrack?`${x}px`:`${(m[1]-start)/span*100}%`;
      // A kept bubble stays where it was until its stack is placed below (its height does not depend on it), so an
      // unmoved bubble is not restyled.
      if(!kept) b.style.top=`${clipInset}px`;
      b.style.zIndex=String(group.includes(selected)?1000000:20+(overlay?renderOrder++:stack));
      b.dataset.timelineKey=key;
      b.dataset.stack=String(stack);
      const previous=oldPositions?.get(b.dataset.timelineKey);
      if(liveTrack && hadTimeline && previous===undefined) b.classList.add('live-enter');
      if(animateFollow && hadTimeline && previousSpan===span && (previous!==undefined || start!==previousStart)) {
        b.style.left=`${previous!==undefined?previous:(m[1]-previousStart)/previousSpan*laneWidth}px`;
        followTargets.push([b,`${(m[1]-start)/span*100}%`]);
      }
      b.dataset.tip=group.length>1?`${group.length} messages — open and use Previous/Next` : m[3];b.setAttribute('aria-current',String(group.includes(selected)));
      if(!b.timelineHandlersInstalled) {
      b.timelineHandlersInstalled=true;
      let longPressTimer=0, touchDoubleTapTimer=0, lastTouchAt=0, clickTimer=0, pressPointer=null, pressX=0, pressY=0;
      const cancelLongPress=()=>{if(longPressTimer){clearTimeout(longPressTimer);longPressTimer=0;}pressPointer=null;};
      // A hold enlarges the message and a double click opens its actions, unless Settings swaps them. A double click
      // reaches here twice (the timed second click, then dblclick), so the enlarged view only opens once.
      const enlarge=(byHold=false)=>{if(!$('messageZoomDialog').open){openMessageZoom(b.renderedMessage);zoomOpenedByPress=byHold;}},actions=()=>showMessageActionsBubble(b.renderedMessage,b);
      const holdAction=()=>messageGestures==='swap'?actions():enlarge(true),doubleAction=()=>messageGestures==='swap'?enlarge():actions();
      b.addEventListener('pointerdown',e=>{
        if(e.button!==0 && e.pointerType!=='touch') return;
        cancelLongPress();b.longPressTriggered=false;
        pressPointer=e.pointerId;pressX=e.clientX;pressY=e.clientY;
        longPressTimer=window.setTimeout(()=>{longPressTimer=0;pressPointer=null;if(clickTimer)clearTimeout(clickTimer);clickTimer=0;b.longPressTriggered=true;window.getSelection?.()?.removeAllRanges();holdAction();},550);
      });
      b.addEventListener('pointermove',e=>{if(e.pointerId===pressPointer && Math.hypot(e.clientX-pressX,e.clientY-pressY)>8) cancelLongPress();});
      b.addEventListener('pointerup',e=>{if(e.pointerId===pressPointer) cancelLongPress();});
      b.addEventListener('pointercancel',e=>{if(e.pointerId===pressPointer) cancelLongPress();});
      b.addEventListener('pointerleave',e=>{if(e.pointerId===pressPointer) cancelLongPress();});
      b.addEventListener('dblclick',e=>{e.preventDefault();if(clickTimer)clearTimeout(clickTimer);clickTimer=0;doubleAction();});
      b.onclick=()=>{
        if(b.longPressTriggered){b.longPressTriggered=false;return;}
        if(clickTimer){clearTimeout(clickTimer);clickTimer=0;doubleAction();return;}
        clickTimer=window.setTimeout(()=>{clickTimer=0;selectTimelineMessage(b.renderedMessage);},280);
      };
      }
      orderedClips.push(b);
      if(!reusable.size) clipFragment.append(b);
      (stackClips[stack] ||= []).push(b);
    }
    if(!reusable.size) lane.replaceChildren(clipFragment);
    else {
      const keep=new Set(orderedClips);
      for(const clip of oldClips) if(!keep.has(clip)) clip.remove();
      let next=lane.firstElementChild;
      for(const clip of orderedClips) {
        if(clip===next) next=next.nextElementSibling;
        else lane.insertBefore(clip,next);
      }
    }
    scheduleTimelineLogo();
    return {stackClips,rowHeight,clipInset,stackGap,lane};
  }
  return {renderTrack,nextBoundary:()=>nextPlaybackBoundary};
}
function moveCachedTimelinePan() {
  const layout=timelinePanLayout, board=$('board');
  if(!layout || layout.board!==board || liveTrack || followLive || layout.span!==span || board.clientWidth!==layout.width || window.innerWidth!==layout.viewportWidth) return false;
  if(layout.lanes.some(({lane,width})=>lane.clientWidth!==width)) return false;
  const changed=[];
  for(const track of layout.lanes) if(start<=track.lower || start>=track.upper) {const pending=track.reconcile();if(pending) changed.push(pending);}
  const heights=changed.map(track=>track.measure());
  changed.forEach((track,index)=>track.position(heights[index]));
  syncRulerTicks(layout.ruler);
  updatePlaybackMarkers();
  timedPlaybackLayout=null;
  for(const {lane,width,baseStart} of layout.lanes) lane.style.setProperty('--timeline-pan-x',`${(baseStart-start)/span*width}px`);
  return true;
}
function timeline() {
  if(arguments[0]==='pan' && moveCachedTimelinePan()) return;
  timedPlaybackLayout=null; timelinePanLayout=null;
  const board = $('board'), left = board.scrollLeft, top = board.scrollTop;
  const mobileTracks=window.matchMedia('(max-width:580px)').matches;
  lastTrackMobile=mobileTracks;
  const timedPlayback=playbackRunning && playbackSpeed!=='jump' && !liveTrack && !followLive;
  // Prior positions are only used for live/follow animations.
  const oldPositions=liveTrack || followLive ? new Map([...board.querySelectorAll('.clip[data-timeline-key],.tick[data-timeline-key]')].map(el=>[el.dataset.timelineKey,el.offsetLeft+(parseFloat(el.parentElement?.style.getPropertyValue('--timeline-pan-x'))||0)])) : null;
  const previousStart=start, previousSpan=span, hadTimeline=!!board.querySelector('.row[data-track-key]');
  const animateFollow=followLive && !liveTrack;
  if(liveTrack) start=Date.now()/1000-span*liveMarkerFraction;
  else if(followLive){const newest=newestTime(channel());if(Number.isFinite(newest))start=newest-span*.82;}
  const followTargets=[];
  const existingRuler=board.querySelector(':scope > .row:first-child');
  // Track rows stay on the board between redraws, so their bubbles keep their computed styles: styling every bubble
  // afresh cost far more than the rest of a redraw. Each kept row gets a new header; anything else is rebuilt.
  const previousRows=new Map();
  if(existingRuler?.querySelector('#zoomSlider')) {
    for(const child of [...board.children]) {
      if(child===existingRuler) continue;
      if(child.dataset?.trackKey && !previousRows.has(child.dataset.trackKey)) previousRows.set(child.dataset.trackKey,child);
      else child.remove();
    }
  } else board.replaceChildren();
  let rowCursor=null;
  // Rows go on the board in display order. A kept row already in place is left there: moving it would restyle it.
  function placeRow(r) {
    if(r===rowCursor) rowCursor=r.nextElementSibling;
    else board.insertBefore(r,rowCursor);
  }
  function row(label, i, kind) {
    const kept=i===undefined?null:previousRows.get(trackKey(kind,i));
    const r=kept||element('div','','row'),lane=kept?.querySelector(':scope > .lane')||element('div','','lane'),header=element('div','','track-header');
    if(kept) {
      kept.querySelector(':scope > .track-header')?.remove();
      // Start the kept lane as a new one would: no pan offset and no remembered stack heights.
      if(lane.style.getPropertyValue('--timeline-pan-x')) lane.style.removeProperty('--timeline-pan-x');
      // The live frame keeps the live edge's place up to date; it means nothing once Live is off.
      if(!liveTrack && lane.style.getPropertyValue('--live-marker-right')) lane.style.removeProperty('--live-marker-right');
      lane.timelineStackHeights=undefined;
    }
    const title=element(i===undefined?'div':'button',i===undefined?label:'','name');
    if(i!==undefined) {
      fillChannelTrackLabel(title,kind,i,label);
      const key=trackKey(kind,i),color=trackColor(kind,i);
      r.dataset.trackKey=key;r.style.setProperty('--track',color);r.style.setProperty('--track-ink',trackInk(color));r.style.setProperty('--track-shade',trackShade(color));
      title.dataset.channel=i;
      title.setAttribute('aria-pressed',String(i===channel()));
      title.title=`Select track: ${label}`;
      title.setAttribute('aria-label',`${kind==='dm'?'Direct message':kind==='room'?'Room':'Channel'}: ${label}`);
      if(kind==='dm' || kind==='room') {
        const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
        icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');icon.classList.add('track-type-icon');
        const path=document.createElementNS('http://www.w3.org/2000/svg','path');
        path.setAttribute('d',kind==='dm'?'M3 5h18v14H3z M3 6l9 7 9-7':'M3 11 12 3l9 8 M5 10v10h14V10 M10 20v-6h4v6');
        icon.append(path);title.prepend(icon);
      }
      lane.dataset.channel=i;
      r.classList.toggle('active',i===channel()&&!selectedTrackGroup);
      const reorder=element('button','⠿','track-reorder');
      reorder.type='button';reorder.dataset.reorderKey=key;reorder.title=`Drag to reorder ${label}; focus and use Alt+Up/Down to move`;
      reorder.setAttribute('aria-label',`Reorder track: ${label}`);reorder.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
      reorder.addEventListener('keydown',e=>{if(window.handleTrackShortcut)window.handleTrackShortcut(e,key);});
      const picker=document.createElement('input');
      picker.type='color';picker.className='track-color';picker.value=color;picker.tabIndex=-1;
      picker.title=`Track color: ${label}`;picker.setAttribute('aria-label',`Track color: ${label}`);
      title.onclick=e=>trackEmojiClick(e,()=>selectTrack(i),()=>colorButton.onclick(e));
      header.addEventListener('click',e=>{if(!e.target.closest('button,input,.track-resize-edge')) selectTrack(i);});
      const colorButton=element('button','','track-color-button');
      const paletteIcon=document.createElementNS('http://www.w3.org/2000/svg','svg');
      paletteIcon.setAttribute('viewBox','0 0 24 24');paletteIcon.setAttribute('aria-hidden','true');paletteIcon.classList.add('palette-icon');
      const palettePath=document.createElementNS('http://www.w3.org/2000/svg','path');
      palettePath.setAttribute('d','M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4h3.5A5.5 5.5 0 0 0 21 7.5 9 9 0 0 0 12 3Z M7.5 9h.01 M10 6.5h.01 M15 7h.01 M17 10.5h.01');
      paletteIcon.append(palettePath);colorButton.append(paletteIcon);
      colorButton.type='button';colorButton.title=`Change track color: ${label}`;colorButton.setAttribute('aria-label',`Change track color: ${label}`);
      colorButton.onclick=e=>{e.stopPropagation();prepareChannelSettingsGroup(kind,i);if(kind==='channel')openChannelSettings(i,label);else openChannelSettings(i,label,kind);};
      picker.addEventListener('input',()=>applyTrackColor(kind,i,picker.value,true));
      picker.addEventListener('change',()=>applyTrackColor(kind,i,picker.value,true));
      const hide=element('button','','track-hide');
      const isHidden=hiddenTracks.has(key);
      hide.type='button';hide.title=`${isHidden?'Unhide':'Hide'} track: ${label}`;hide.setAttribute('aria-label',`${isHidden?'Unhide':'Hide'} track: ${label}`);
      hide.setAttribute('aria-pressed',String(isHidden));
      hide.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/><path d="m4 4 16 16"/></svg>';
      hide.onclick=e=>{e.stopPropagation();hideTrack(kind,i);refreshPlaybackQueue();};
      const actions=element('div','','track-actions');
      actions.append(reorder,hide,colorButton);
      const heightControls=element('div','','track-height-controls');
      heightControls.hidden=!showTrackHeightButtons;
      const trackLines=getTrackHeightLines(kind,i);
      const decrease=element('button','−','track-height-decrease'),increase=element('button','+','track-height-increase');
      decrease.type=increase.type='button';decrease.disabled=trackLines<=1;increase.disabled=false;
      decrease.title=`Make ${label} track shorter`;increase.title=`Make ${label} track taller`;
      decrease.setAttribute('aria-label',`Decrease ${label} track height; currently ${trackLines} lines`);increase.setAttribute('aria-label',`Increase ${label} track height; currently ${trackLines} lines`);
      decrease.onclick=e=>{e.stopPropagation();setTrackHeight(kind,i,trackLines-1);};increase.onclick=e=>{e.stopPropagation();setTrackHeight(kind,i,trackLines+1);};
      heightControls.append(decrease,element('span',`${trackLines}L`,'track-height-value'),increase);
      header.append(title,picker,actions,heightControls);
      if(kept) r.insertBefore(header,lane); else r.append(header,lane);
    } else r.append(title,lane);
    if(i!==undefined) {
      const resize=element('div','','track-resize-edge');
      const lines=getTrackHeightLines(kind,i);
      resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('tabindex','0');
      resize.setAttribute('aria-label',`Resize ${label} timeline track`);resize.setAttribute('aria-valuemin','1');resize.setAttribute('aria-valuenow',String(lines));resize.setAttribute('aria-valuetext',`${lines} lines`);
      resize.title=`Drag to resize ${label}; use Up and Down arrow keys`;
      resize.onkeydown=e=>{if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;e.preventDefault();e.stopPropagation();setTrackHeight(kind,i,lines+(e.key==='ArrowDown'?1:-1));};
      header.append(resize);
    }
    if(i===undefined) board.append(r); else placeRow(r);
    return lane;
  }
  // A focused group (double-click its bar) fills the timeline with one bar showing all its tracks' messages.
  function groupRow(id,items,focused=false) {
    const group=trackGroupById(id),collapsed=focused||collapsedTrackGroups.has(id),key=`group:${id}`;
    const r=element('div','','row track-group-row'),header=element('div','','track-header'),bar=element('div','','track-group-bar');
    r.classList.toggle('active',selectedTrackGroup===id);r.dataset.trackGroupRow=id;r.dataset.groupKeys=items.map(t=>trackKey(t.kind,t.id)).join(' ');r.dataset.groupStyle=group.style;r.classList.toggle('collapsed',collapsed);
    const color=group.color||trackColor(items[0].kind,items[0].id);
    r.style.setProperty('--track',color);r.style.setProperty('--track-ink',trackInk(color));r.style.setProperty('--track-shade',trackShade(color));
    // An open group's bar shrinks to a single line: its tracks are on show below it. A closed bar
    // follows the global track height unless the group has its own, exactly like a track.
    const lines=collapsed?trackGroupHeightLines(group):1,rowHeight=focused?focusedRowHeight(lines):trackHeightForLines(lines,mobileTracks);
    r.classList.toggle('compact-track-row',lines===1&&!focused);r.classList.toggle('focused-group-row',focused);
    bar.style.height=bar.style.minHeight=`${focused?rowHeight:rowHeight+2}px`;r.style.setProperty('--group-bar-height',bar.style.height);bar.style.setProperty('--track-row-height',`${rowHeight}px`);
    const toggle=element('button','','name track-group-toggle');
    toggle.type='button';toggle.setAttribute('aria-expanded',String(!collapsed));
    const count=`${items.length} track${items.length===1?'':'s'}`;
    toggle.title=focused?`Show every track again (leave ${group.name})`:`${collapsed?'Expand':'Collapse'} group: ${group.name}`;
    toggle.setAttribute('aria-label',`Group: ${group.name}, ${count}; ${collapsed?'collapsed':'expanded'}`);
    fillTrackGroupLabel(toggle,group,collapsed);
    toggle.onclick=e=>trackEmojiClick(e,()=>focused?toggleTrackFocus(key):toggleTrackGroupCollapsed(id),()=>openTrackGroupSettings(id));
    // Reorder, hide and palette sit in the same action strip, in the same order, as a track's.
    const reorder=element('button','⠿','track-reorder');
    reorder.type='button';reorder.dataset.reorderKey=key;reorder.title=`Drag to reorder group ${group.name}; focus and use Alt+Up/Down to move`;
    reorder.setAttribute('aria-label',`Reorder group: ${group.name}`);reorder.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
    reorder.addEventListener('keydown',e=>{if(window.handleTrackShortcut)window.handleTrackShortcut(e,key);});
    const hide=element('button','','track-hide'),isHidden=trackGroupHidden(items);
    hide.type='button';hide.title=`${isHidden?'Unhide':'Hide'} group: ${group.name}`;hide.setAttribute('aria-label',`${isHidden?'Unhide':'Hide'} group: ${group.name}`);
    hide.setAttribute('aria-pressed',String(isHidden));
    hide.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/><path d="m4 4 16 16"/></svg>';
    hide.onclick=e=>{e.stopPropagation();hideTrackGroup(items);};
    const colorButton=element('button','','track-color-button');
    colorButton.type='button';colorButton.title=`Group settings: ${group.name}`;colorButton.setAttribute('aria-label',`Group appearance: ${group.name}`);
    colorButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" class="palette-icon"><path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4h3.5A5.5 5.5 0 0 0 21 7.5 9 9 0 0 0 12 3Z M7.5 9h.01 M10 6.5h.01 M15 7h.01 M17 10.5h.01"/></svg>';
    colorButton.onclick=e=>{e.stopPropagation();openTrackGroupSettings(id);};
    const actions=element('div','','track-actions');
    actions.append(reorder,hide,colorButton);
    const heightControls=element('div','','track-height-controls');
    heightControls.hidden=!showTrackHeightButtons;
    const decrease=element('button','−','track-height-decrease'),increase=element('button','+','track-height-increase');
    decrease.type=increase.type='button';decrease.disabled=lines<=1;
    decrease.title=`Make group ${group.name} shorter`;increase.title=`Make group ${group.name} taller`;
    decrease.setAttribute('aria-label',`Decrease group ${group.name} height; currently ${lines} lines`);increase.setAttribute('aria-label',`Increase group ${group.name} height; currently ${lines} lines`);
    decrease.onclick=e=>{e.stopPropagation();setTrackGroupHeight(id,lines-1);};increase.onclick=e=>{e.stopPropagation();setTrackGroupHeight(id,lines+1);};
    heightControls.append(decrease,element('span',`${lines}L`,'track-height-value'),increase);
    const resize=element('div','','track-resize-edge');
    resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('tabindex','0');
    resize.setAttribute('aria-label',`Resize group: ${group.name}`);resize.setAttribute('aria-valuemin','1');resize.setAttribute('aria-valuenow',String(lines));resize.setAttribute('aria-valuetext',`${lines} lines`);
    resize.title=`Drag to resize ${group.name}; use Up and Down arrow keys`;
    resize.onkeydown=e=>{if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;e.preventDefault();e.stopPropagation();setTrackGroupHeight(id,lines+(e.key==='ArrowDown'?1:-1));};
    header.addEventListener('click',e=>{if(!e.target.closest('button,input,.track-resize-edge'))selectTrackGroup(id);});
    // Only a closed bar's height can change, so only it has the resize edge; a focused bar fills the timeline.
    if(focused)heightControls.hidden=true;
    header.append(toggle,actions,heightControls,...(collapsed&&!focused?[resize]:[]));
    const names=items.map(t=>channelTrackLabel(t.kind,t.id,t.name));
    bar.append(element('span',`${group.emoji?`${group.emoji} `:''}${group.name} · ${collapsed?`${count} hidden: ${names.join(', ')}`:count}`,'track-group-summary'));
    // The bar is a lane like a track's: taps, drags, wheel and pinches work the timeline. The name collapses it.
    r.append(header,bar);placeRow(r);
    if(!focused && (!collapsed || !showCollapsedGroupMessages)) return null;
    r.classList.add('group-message-row');bar.classList.add('track-group-messages');
    bar.title=`${group.name}: ${names.join(', ')}`;
    return bar;
  }
  const ruler = existingRuler?.querySelector('#zoomSlider') ? existingRuler.querySelector('.lane') : row('');
  if(!existingRuler?.querySelector('#zoomSlider')) {
    const cell=ruler.previousElementSibling;
    cell.classList.add('ruler-zoom');
    const slider=document.createElement('input');
    slider.type='range';slider.id='zoomSlider';slider.min='0';slider.max='1000';slider.step='1';
    slider.setAttribute('aria-label','Timeline time range');slider.title='Adjust timeline time range (1 minute to 24 hours)';
    slider.addEventListener('input',()=>{
      const value=Number(slider.value)/1000;
      zoom(MIN_TIME_SPAN*Math.pow(MAX_TIME_SPAN/MIN_TIME_SPAN,1-value));
      timeline();
    });
    const output=element('output','','zoom-level');output.id='zoomLevel';output.setAttribute('aria-label','Visible time range');
    cell.append(slider,output);
  }
  ruler.title='Click to set playback position';
  ruler.classList.toggle('live-ruler',liveTrack);
  ruler.classList.toggle('playback-ruler',playbackRunning && playbackSpeed!=='jump');
  const allTracks=[...channels.flatMap((name,id)=>name?[{id,name,kind:'channel'}]:[]),...contacts.values()];
  const allTrackKeys=allTracks.map(t=>trackKey(t.kind,t.id));
  const knownOrder=new Set(trackOrder);
  trackOrder=[...trackOrder,...allTrackKeys.filter(key=>!knownOrder.has(key))];
  const orderIndex=new Map(trackOrder.map((key,index)=>[key,index]));
  const matching=allTracks;
  // A focused track shows alone; a focused group (key `group:<id>`) shows its tracks' messages in one bar.
  // A focused group that has since been deleted lets go of the focus.
  if(focusedTrackKey?.startsWith('group:') && !trackGroupById(focusedTrackKey.slice(6))){focusedTrackKey=null;$('exitTrackFocus').hidden=true;}
  if(selectedTrackGroup && !trackGroupById(selectedTrackGroup))selectedTrackGroup=null;
  const focusedGroup=focusedTrackKey?.startsWith('group:') ? focusedTrackKey.slice(6) : null;
  const inFocus=t=>!focusedTrackKey || (focusedGroup ? trackGroupOf(trackKey(t.kind,t.id))===focusedGroup : trackKey(t.kind,t.id)===focusedTrackKey);
  const focusedRowHeight=lines=>Math.max(trackHeightForLines(lines,mobileTracks),board.clientHeight-(board.querySelector('.row:first-child')?.offsetHeight||40)-2);
  const tracks=matching.filter(t=>(t.kind === 'channel' || trackMessages(t.id).length || addedTimelineTracks.has(trackKey(t.kind,t.id))) && (showAllOverride || !hiddenTracks.has(trackKey(t.kind,t.id)))).filter(inFocus).sort((a,b)=>orderIndex.get(trackKey(a.kind,a.id))-orderIndex.get(trackKey(b.kind,b.id)));
  if(!tracks.length) {
    const hasContent=matching.some(t=>t.kind === 'channel' || trackMessages(t.id).length || addedTimelineTracks.has(trackKey(t.kind,t.id)));
    const reason=focusedTrackKey && hasContent?`Tracks are outside the focused ${focusedGroup?'group':'track'}.`:hasContent?'Tracks are hidden. Use Show all to reveal them.':'No tracks have messages yet.';
    board.append(element('p',reason,'muted'));
  }
  // Layout is batched across tracks: build every row, read lane widths once, add all clips,
  // then measure clip heights once. Interleaving reads and writes forced a reflow per track.
  lastTimelineTrackKeys=tracks.map(t=>trackKey(t.kind,t.id));
  // Rows are appended in on-screen order: each group bar directly precedes its tracks.
  const displayRows=[];
  for(const unit of timelineTrackUnits(tracks,t=>focusedTrackKey&&!focusedGroup?null:trackGroupOf(trackKey(t.kind,t.id)))) {
    if(unit.group) displayRows.push({groupBar:unit.group,items:unit.items});
    if(!unit.group || (!focusedGroup && !collapsedTrackGroups.has(unit.group))) for(const t of unit.items) displayRows.push({...t,group:unit.group});
  }
  const shownRowKeys=new Set(displayRows.filter(entry=>!entry.groupBar).map(entry=>trackKey(entry.kind,entry.id)));
  for(const [key,kept] of previousRows) if(!shownRowKeys.has(key)) {kept.remove();previousRows.delete(key);}
  rowCursor=ruler.parentElement.nextElementSibling;
  const trackRows=[];
  for(const entry of displayRows) {
    if(entry.groupBar) {
      const focused=entry.groupBar===focusedGroup,bar=groupRow(entry.groupBar,entry.items,focused);
      if(bar) {
        // A collapsed group bar showing messages renders like a track of all its members, at the group's own height.
        const lines=trackGroupHeightLines(trackGroupById(entry.groupBar)),rowHeight=focused?focusedRowHeight(lines):trackHeightForLines(lines,mobileTracks);
        bar.parentElement.classList.toggle('compact-message-row',lines===1&&!focused&&messageStacking==='grouped');
        trackRows.push({lane:bar,i:null,kind:null,trackIds:entry.items.map(t=>t.id),rowHeight,clipInset:lines===1&&!focused?0:3});
      }
      continue;
    }
    const {name,id:i,kind,group}=entry;
    const lane=row(name,i,kind);
    if(group) lane.parentElement.dataset.trackGroup=group; else delete lane.parentElement.dataset.trackGroup;
    lane.parentElement.classList.toggle('grouped-track-row',!!group);
    const trackLines=getTrackHeightLines(kind,i);
    const trackRow=lane.parentElement,compactTrackRow=!focusedTrackKey&&trackLines===1;
    trackRow.classList.toggle('compact-track-row',compactTrackRow);
    trackRow.classList.toggle('compact-message-row',compactTrackRow&&messageStacking==='grouped');
    const rowHeight=focusedTrackKey ? Math.max(trackHeightForLines(trackLines,mobileTracks),board.clientHeight-(board.querySelector('.row:first-child')?.offsetHeight||40)-2) : trackHeightForLines(trackLines,mobileTracks);
    const clipInset=trackLines===1 && !focusedTrackKey ? 0 : 3;
    lane.parentElement.style.height=`${rowHeight}px`;
    lane.parentElement.style.minHeight=`${rowHeight}px`;
    lane.style.setProperty('--track-row-height',`${rowHeight}px`);
    trackRows.push({lane,i,kind,rowHeight,clipInset});
  }
  const namedTrackRows=trackRows.filter(row=>!row.trackIds);
  if(compactTrackColumn && namedTrackRows.length) {
    const canvas=document.createElement('canvas'),context=canvas.getContext('2d'),labelWidths=[];
    let controlsWidth=0;
    for(const {lane} of namedTrackRows) {
      const header=lane.previousElementSibling,label=header.querySelector('.name'),style=getComputedStyle(label);
      if(context) {
        context.font=style.font;
        const spacing=parseFloat(style.letterSpacing)||0;
        const iconWidth=label.querySelector('svg')?.getBoundingClientRect().width||0;
        const chrome=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+parseFloat(style.borderLeftWidth)+parseFloat(style.borderRightWidth)+iconWidth;
        // Room for about four letters regardless of name length; longer names ellipsise.
        const fourLetters=context.measureText('abcd').width+spacing*3;
        labelWidths.push(fourLetters+chrome);
      }
      for(const group of header.querySelectorAll('.track-actions:not([hidden]),.track-height-controls:not([hidden])')) {
        if(getComputedStyle(group).display==='none')continue;
        // Controls wrap onto extra lines in the minimised column, so only the widest single control has to fit.
        const cs=getComputedStyle(group),children=[...group.children].filter(child=>!child.hidden);
        controlsWidth=Math.max(controlsWidth,Math.max(0,...children.map(child=>child.getBoundingClientRect().width))+(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0));
      }
    }
    const normalWidth=10*(parseFloat(getComputedStyle(document.documentElement).fontSize)||16);
    board.style.setProperty('--compact-track-width',`${compactTrackColumnWidth(labelWidths,controlsWidth,normalWidth)}px`);
  }
  // Group bars sit after their headers just as lanes do, so auto emoji sizing fits group emojis too.
  fitAutoTrackEmojis([...namedTrackRows,...[...board.querySelectorAll('.row[data-track-group-row] > .track-group-bar')].map(lane=>({lane}))]);
  syncRulerTicks(ruler);
  const laneWidths=trackRows.map(({lane})=>lane.clientWidth);
  const renderer=createTimelineTrackRenderer({laneWidths,timedPlayback,oldPositions,hadTimeline,animateFollow,previousSpan,previousStart,followTargets});
  const renderTrack=renderer.renderTrack;
  const stackLayouts=trackRows.map(renderTrack);
  const measuredStacks=stackLayouts.map(({stackClips})=>Array.from(stackClips,clips=>(clips||[]).reduce((height,clip)=>Math.max(height,clip.offsetHeight),0)));
  function positionTrackStacks({stackClips,rowHeight,clipInset,stackGap,lane},stackHeights) {
    // A stack whose bubbles have all scrolled away keeps its last height, so the stacks below stay put.
    const remembered=lane?.timelineStackHeights||[];
    stackHeights=Array.from(stackHeights,(height,stack)=>stackClips[stack]?.length?height:(remembered[stack]||0));
    if(lane)lane.timelineStackHeights=stackHeights;
    let stackTop=clipInset, spacingScale=1;
    for(const height of stackHeights) {
      const offset=stackTop-clipInset;
      if(offset>0) spacingScale=Math.min(spacingScale,Math.max(0,(rowHeight-2*clipInset-height)/offset));
      stackTop+=height+stackGap;
    }
    stackTop=clipInset;
    for(let stack=0;stack<stackHeights.length;stack++) {
      for(const clip of stackClips[stack]||[]) clip.style.top=`${clipInset+(stackTop-clipInset)*spacingScale}px`;
      stackTop+=stackHeights[stack]+stackGap;
    }
  }
  stackLayouts.forEach((layout,index)=>positionTrackStacks(layout,measuredStacks[index]));
  if(!liveTrack && !followLive && trackRows.every((_,i)=>laneWidths[i]>0)) {
    const bubbleWidth=Math.min(340,Math.max(0,window.innerWidth-170));
    const lanes=trackRows.map((trackRow,index)=>{
      const {lane}=trackRow,width=laneWidths[index]; let lower=-Infinity,upper=Infinity;
      for(const message of timelineRowMessages(trackRow)) for(const boundary of [message[1]-span,message[1]+bubbleWidth/width*span]) {
        if(boundary<=start) lower=Math.max(lower,boundary);
        if(boundary>=start) upper=Math.min(upper,boundary);
      }
      lane.classList.add('timeline-pan-cache');
      const cached={lane,width,lower,upper,baseStart:start};
      cached.reconcile=()=>{
        const layout=renderTrack(trackRows[index],index);
        cached.baseStart=start;
        cached.lower=-Infinity;cached.upper=Infinity;
        for(const message of timelineRowMessages(trackRow)) for(const boundary of [message[1]-span,message[1]+bubbleWidth/width*span]) {
          if(boundary<=start) cached.lower=Math.max(cached.lower,boundary);
          if(boundary>=start) cached.upper=Math.min(cached.upper,boundary);
        }
        return {measure:()=>Array.from(layout.stackClips,clips=>(clips||[]).reduce((height,clip)=>Math.max(height,clip.offsetHeight),0)),position:heights=>positionTrackStacks(layout,heights)};
      };
      return cached;
    });
    timelinePanLayout={board,ruler,span,width:board.clientWidth,viewportWidth:window.innerWidth,lanes};
  } else for(const {lane} of trackRows) lane.classList.remove('timeline-pan-cache'); // kept lanes may still have it
  if(timedPlayback && trackRows.every((_,i)=>laneWidths[i]>0)) timedPlaybackLayout={board,start,span,nextBoundary:renderer.nextBoundary(),width:board.clientWidth,viewportWidth:window.innerWidth,lanes:trackRows.map(({lane},i)=>({lane,width:laneWidths[i]}))};
  board.scrollLeft=left;
  if(liveTrack) revealLiveMarker(board,ruler);
  board.scrollTop=top;
  if(followTargets.length) {
    void board.offsetWidth;
    requestAnimationFrame(()=>followTargets.forEach(([el,target])=>{if(el.isConnected)el.style.left=target;}));
  }
  updateMessageNav();
  updatePlaybackMarkers();
  syncPlaybackControls();
  updateZoomLevel();
  updateSingleLineButton();
  syncTrackHeightSlider();
  updateTrackVisibilityControls();
  syncCollapseControlPlacement();
  scheduleTimelineLogo();
  if(liveTrack) scheduleLiveFrame();
  else schedulePlaybackRulerFrame();
}
function schedulePlaybackRulerFrame() {
  if(playbackRunning && playbackSpeed!=='jump' && mode==='timeline' && !playbackRulerFrame) playbackRulerFrame=requestAnimationFrame(updatePlaybackRulerFrame);
}
function updatePlaybackRulerFrame(now=performance.now()) {
  playbackRulerFrame=0;
  if(!playbackRunning || playbackSpeed==='jump' || mode!=='timeline' || liveTrack) {
    if(mode==='timeline' && !liveTrack) {
      const ruler=$('board').querySelector('.row:first-child .lane');
      if(ruler) syncRulerTicks(ruler,start);
    }
    return;
  }
  let time=playbackClockTime+(now-playbackClockAt)/1000*Number(playbackSpeed);
  if(Number(playbackSpeed)<0){const first=playbackQueue[0];if(first) time=Math.max(time,first[1]);}
  else {const last=playbackQueue.at(-1);if(last) time=Math.min(time,last[1]);}
  const ruler=$('board').querySelector('.row:first-child .lane');
  if(ruler) syncRulerTicks(ruler,time-span/2);
  playbackRulerFrame=requestAnimationFrame(updatePlaybackRulerFrame);
}
let lastLiveFrameAt=-Infinity;
function scheduleLiveFrame() {
  if(liveTrack && mode==='timeline' && !liveFrame) liveFrame=requestAnimationFrame(animateLiveFrame);
}
function animateLiveFrame(timestamp) {
  liveFrame=0;
  if(!liveTrack || mode!=='timeline') return;
  // Bound layout measurements on high-refresh displays; drag updates stay immediate.
  if(timestamp-lastLiveFrameAt<1000/30-.1) {scheduleLiveFrame();return;}
  lastLiveFrameAt=timestamp;
  updateLiveFrame();
}
function updateLiveFrame() {
  if(liveFrame) cancelAnimationFrame(liveFrame);
  liveFrame=0;
  if(!liveTrack || mode!=='timeline') return;
  const now=Date.now()/1000;
  start=now-span*liveMarkerFraction;
  const board=$('board');
  const ruler=board.querySelector('.row:first-child .lane');
  // Read clip geometry before ruler updates mutate styles and invalidate layout. Group bars take part
  // too: they draw the live edge, and a closed group's bar holds its tracks' messages.
  const measuredLanes=[...board.querySelectorAll('.lane,.track-group-bar')].map(lane=>({
    lane,width:lane.clientWidth,clips:[...lane.querySelectorAll('.clip')].map(clip=>({clip,width:clip.offsetWidth}))
  }));
  if(ruler) syncRulerTicks(ruler);
  for(const {lane,width,clips} of measuredLanes) {
    const markerRight=`${Math.max(0,(1-liveMarkerFraction)*width)}px`;
    if(lane.style.getPropertyValue?.('--live-marker-right')!==markerRight) lane.style.setProperty('--live-marker-right',markerRight);
    for(const {clip,width:clipWidth} of clips) {
      const visible=clip.messages.filter(m=>m[1]>=start-clipWidth/width*span && m[1]<now);
      if(clip.hidden===!!visible.length) clip.hidden=!visible.length;
      clip.visibleMessages=visible;
      if(!visible.length) continue;
      const message=visible[0],x=(message[1]-start)/span*width;
      clip.style.left=`${x}px`;
      if(clip.renderedMessage!==message || Number(clip.dataset.visibleCount)!==visible.length) {
        renderTimelineClipContent(clip,message);
        const kind=trackKind(message[0]);
        setSenderBubbleColor(clip.style,kind,message,contactPreferenceIds.get(message[0]));
        clip.classList.toggle('dm-failed',message[7]===true && message[5]==='Failed');
      }
      const title=visible.length>1?`${visible.length} messages — open and use Previous/Next`:message[3];
      if(clip.dataset.tip!==title) clip.dataset.tip=title;
    }
  }
  if(clockLayout==='milliseconds') updateTimeReadout(now);
  const second=Math.floor(now);
  if(second!==liveLastSecond) {
    liveLastSecond=second;
    if(clockLayout!=='milliseconds') updateTimeReadout(now);
  }
  scheduleLiveFrame();
}
function moveComposerTo(host) {
  const composer=$('composer'),notice=$('demoNotice');
  if(composer.parentElement!==host) host.append(composer);
  if(notice.parentElement!==host) host.append(notice);
}
let timelineHeaderCollapsed=false;
const VIEW_KEY='farscape.view.v1';
function savedView(storage){try{return storage.getItem(VIEW_KEY)==='chat'?'chat':'timeline';}catch{return 'timeline';}}
// A link can ask for a view (the e-ink page's Back to timeline opens /?view=timeline); otherwise the remembered one.
function startView(search,storage){const asked=new URLSearchParams(search).get('view');return asked==='chat'||asked==='timeline'?asked:savedView(storage);}
function view(next) {
  if(next==='chat' && mode==='timeline') {
    timelineHeaderCollapsed=document.body.classList.contains('header-collapsed');
    setHeaderCollapsed(false);
  }
  if(next==='timeline' && mode==='chat') setHeaderCollapsed(timelineHeaderCollapsed);
  if(next!=='timeline') closeMessageZoom();
  if(next!=='chat') chatShown=null;
  mode = next;
  // A refresh returns to the view last used; the first visit opens on the timeline.
  try{localStorage.setItem(VIEW_KEY,mode);}catch{}
  $('collapseHeader').disabled=mode==='chat';
  if(mode==='chat') $('messages').before($('roomControls'));
  if(mode==='timeline') $('timelineComposer').prepend($('roomControls'));
  for (const name of ['chat','timeline']) {
    $(name).hidden = name !== mode;
    $(`${name}Tab`).setAttribute('aria-pressed',String(name === mode));
  }
  moveComposerTo($(mode === 'chat' ? 'chatComposer' : 'timelineComposer'));
  $('timelineComposer').hidden=mode==='timeline' && !showBottomComposer;
  if(mode === 'chat') chat(); else { syncComposer(); timeline(); }
}
$('chatTab').onclick = () => view('chat');
$('timelineTab').onclick = () => view('timeline');
// The e-reader view is its own server-rendered page, for e-ink readers and other simple browsers. The button opens the
// copy at /eink; /kindle stays for bookmarks made before.
$('kindleTab').onclick = () => { location.href = '/eink'; };
const headerCollapseIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18M8 12l4 4 4-4"/></svg>';
const headerExpandIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18M8 16l4-4 4 4"/></svg>';
const toolbarCollapseIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="11" cy="18" r="2"/></svg>';
const toolbarExpandIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="11" cy="18" r="2"/></svg>';
// While the header is collapsed the brand floats at the bottom-right of the timeline. Lanes paint
// opaque backgrounds and are their own stacking contexts, so each lane carries a clipped slice of
// the logo at z-index:-1: the slices line up into one logo above the lane colour but beneath bubbles.
let timelineLogoFrame=0;
function scheduleTimelineLogo(){if(!timelineLogoFrame && typeof requestAnimationFrame==='function')timelineLogoFrame=requestAnimationFrame(syncTimelineLogo);}
function syncTimelineLogo(){
  timelineLogoFrame=0;
  const board=$('board');
  if(!document.body.classList.contains('header-collapsed') || mode!=='timeline'){for(const el of board.querySelectorAll('.timeline-logo,.timeline-logo-space'))el.remove();return;}
  // A tall portrait screen can leave empty board below the last track, exactly where the logo
  // sits; a spacer fills that gap so it carries a slice too.
  let space=board.querySelector(':scope > .timeline-logo-space');
  const rows=[...board.children].filter(el=>el!==space),last=rows[rows.length-1];
  const rect=board.getBoundingClientRect(),boardBottom=rect.top+board.clientTop+board.clientHeight;
  const gap=last?Math.floor(boardBottom-last.getBoundingClientRect().bottom):0;
  if(gap>=1){
    if(!space){space=element('div','','timeline-logo-space');space.setAttribute('aria-hidden','true');}
    if(space.parentElement!==board || board.lastElementChild!==space)board.append(space);
    space.style.height=`${gap}px`;
  } else space?.remove();
  const lanes=[...board.querySelectorAll('.row[data-track-key] .lane,.track-group-bar,:scope > .timeline-logo-space')];
  for(const lane of lanes) if(!lane.querySelector(':scope > .timeline-logo')) {
    const logo=element('span','','timeline-logo');logo.setAttribute('aria-hidden','true');
    logo.append(element('span','','timeline-logo-wordmark'));lane.append(logo);
  }
  const first=lanes[0]?.querySelector(':scope > .timeline-logo');if(!first)return;
  const inset=parseFloat(getComputedStyle(first).getPropertyValue('--timeline-logo-inset'))||16;
  const right=rect.left+board.clientLeft+board.clientWidth-inset,bottom=rect.top+board.clientTop+board.clientHeight-inset;
  const width=first.offsetWidth,height=first.offsetHeight;
  for(const lane of lanes) {
    const box=lane.getBoundingClientRect(),logo=lane.querySelector(':scope > .timeline-logo');
    logo.style.transform=`translate(${Math.round(right-width-box.left)}px,${Math.round(bottom-height-box.top)}px)`;
  }
}
function setHeaderCollapsed(collapsed){
  document.body.classList.toggle('header-collapsed',collapsed);
  $('collapseHeader').setAttribute('aria-expanded',String(!collapsed));
  $('collapseHeader').innerHTML=collapsed?headerExpandIcon:headerCollapseIcon;
  $('collapseHeader').title=collapsed?'Expand header':'Collapse header';
  syncCollapseControlPlacement();
  scheduleTimelineLogo();
}
$('collapseHeader').onclick=()=>{if(mode==='timeline') setHeaderCollapsed(!document.body.classList.contains('header-collapsed'));};
$('collapseToolbar').onclick=()=>{
  const collapsed=document.body.classList.toggle('toolbar-collapsed');
  $('collapseToolbar').setAttribute('aria-expanded',String(!collapsed));
  $('collapseToolbar').innerHTML=collapsed?toolbarExpandIcon:toolbarCollapseIcon;
  $('collapseToolbar').title=collapsed?'Expand toolbar':'Collapse toolbar';
  syncCollapseControlPlacement();
};
$('chatPickerOpen').onclick = () => { sidebar(); $('chatPickerDialog').showModal(); $('search').focus(); };
$('chatPickerClose').onclick = () => $('chatPickerDialog').close();
$('timelineNewChat').onclick = () => { sidebar(); if(!addingContact) setAddContactStatus(''); $('timelineChatDialog').showModal(); $('timelineChatTarget').focus(); };
$('timelineChatCancel').onclick = () => $('timelineChatDialog').close();
$('timelineChatForm').onsubmit = e => {
  e.preventDefault(); const value=$('timelineChatTarget').value; if(value==='') return;
  $('timelineChatDialog').close(); showConversationTrack(Number(value));
};
// Gives a conversation a timeline track (shown even before it has messages), selects it and scrolls it into view.
function showConversationTrack(id){
  activeChannel=id; const kind=trackKind(activeChannel),key=trackKey(kind,activeChannel);
  lastChatPending=false;
  addedTimelineTracks.add(trackKey(kind,activeChannel));
  try { localStorage.setItem(ADDED_TRACKS_STORAGE,JSON.stringify([...addedTimelineTracks])); } catch {}
  hiddenTracks.delete(key); persistHiddenTracks(); focusedTrackKey=null; $('exitTrackFocus').hidden=true;
  syncComposer(); timeline();
  const board=$('board'), row=[...board.querySelectorAll('.row[data-track-key]')].find(r=>r.dataset.trackKey===key);
  if(row) { const bounds=board.getBoundingClientRect(), target=row.getBoundingClientRect(); if(target.bottom>bounds.bottom) board.scrollTop+=target.bottom-bounds.bottom; else if(target.top<bounds.top) board.scrollTop-=bounds.top-target.top; }
}
let addingContact=false;
function setAddContactStatus(text,error=false){ const status=$('addContactStatus'); status.textContent=text; status.classList.toggle('error',error); }
// A pasted business card fills in the form like a link does, and is kept to send with the key: the server adds the
// contact from it and hands the radio its signed advert.
let pendingContactCard=null;
$('addContactKey').oninput = () => {
  const parsed=parseContactKeyInput($('addContactKey').value);
  if(!parsed.link || parsed.error) return;
  pendingContactCard=parsed.card?{card:parsed.card,key:parsed.key}:null;
  $('addContactKey').value=parsed.key; $('addContactName').value=parsed.name; $('addContactType').value=parsed.type;
  setAddContactStatus(`Filled in from the ${parsed.type==='room'?'room server':'companion'} ${parsed.card?'contact card':'link'} for ${parsed.name}.`);
};
$('addContactForm').onsubmit = async e => {
  e.preventDefault(); if(addingContact) return;
  const parsed=parseContactKeyInput($('addContactKey').value), name=$('addContactName').value.trim();
  if(parsed.error) { setAddContactStatus(parsed.error,true); $('addContactKey').focus(); return; }
  const nameError=contactNameError(name);
  if(nameError) { setAddContactStatus(nameError,true); $('addContactName').focus(); return; }
  if(!radioReady) { setAddContactStatus('Connect a companion before adding contacts.',true); return; }
  addingContact=true; $('addContactSubmit').disabled=true; setAddContactStatus('Adding contact…');
  try {
    const card=pendingContactCard && pendingContactCard.key===parsed.key ? pendingContactCard.card : null;
    const result=await action('add-contact',card?{card}:{key:parsed.key,name,type:parsed.link?parsed.type:$('addContactType').value});
    pendingContactCard=null;
    const id=Number(result.id), deadline=Date.now()+20000;
    while(!contacts.has(id) && Date.now()<deadline) { await new Promise(resolve=>setTimeout(resolve,1000)); await refresh(); }
    if(!contacts.has(id)) { setAddContactStatus("The companion didn't confirm the contact. Check the connection and try again.",true); return; }
    sidebar(); $('timelineChatTarget').value=String(id);
    $('addContactKey').value=''; $('addContactName').value='';
    setAddContactStatus(`${result.existing?'Already in your contacts':'Added'}: ${contacts.get(id).name}. It is selected above; choose Start chat to open it.`);
    if($('timelineChatDialog').open) $('timelineChatSubmit').focus();
  } catch(err) { setAddContactStatus(err.message || 'Could not add the contact.',true); }
  finally { addingContact=false; $('addContactSubmit').disabled=false; }
};
$('search').oninput = sidebar;
$('draft').oninput = () => { drafts[channel()] = $('draft').value; markMessageLength($('draft'),channel(),$('draft').value); };
function syncByteNotice() {
  if(!live) return;
  $('demoNotice').textContent=radioReady ? `Messages over ${messageByteLimit(channel())} UTF-8 bytes are sent in parts` : 'Connect a companion to send and receive.';
}
let composerSending = false;
$('composer').onsubmit = async e => {
  e.preventDefault();
  const draftText=drafts[channel()] || '';
  const text=draftText.trim(); if (!text) return;
  const draft=$('draft');
  if(!$('draft').disabled) draft.focus({preventScroll:true});
  if (live) {
    const ch = channel();
    if (!splitMessage(text,messageByteLimit(ch)).length) return;
    // A second Enter or tap while a send is in flight must not send it twice.
    if (composerSending) return;
    composerSending = true;
    // A long message takes seconds to go out in parts, so the box empties at once; anything unsent comes back.
    if (drafts[ch]?.trim() === text) { drafts[ch]=''; syncComposer(); }
    try { await sendMessageParts(ch,text,sendProgress(ch)); await refresh(); }
    catch (err) { if (!drafts[ch]?.trim()) { drafts[ch]=err.unsent || draftText; syncComposer(); } $('demoNotice').textContent = err.message; }
    finally { composerSending = false; }
    return;
  }
  const atLatest = start + span >= latest - 1 && start <= latest;
  data.push([channel(),latest++,'You',text]);
  if (atLatest) start = latest + span * .18 - span; drafts[channel()] = '';
  if (mode === 'chat') chat(); else { syncComposer(); timeline(); }
};
$('playheadClock').onclick=()=>{ if(clockHoldFired){clockHoldFired=false;return;} const layouts=['seconds','milliseconds','minutes']; clockLayout=layouts[(layouts.indexOf(clockLayout)+1)%layouts.length]; try {localStorage.setItem('meshcore.timeline.clock-layout.v1',clockLayout);} catch {} updateTimeReadout(); };
$('followToggle').onclick=()=>setFollow(!followLive);
$('liveToggle').onclick=()=>setLiveTrack(!liveTrack);
$('previousMessage').onclick=()=>seekPlayback(-1);
$('nextMessage').onclick=()=>seekPlayback(1);
$('playToggle').onclick=togglePlayback;
$('playbackSpeed').onchange=()=>{
  if(playbackRunning && playbackSpeed!=='jump') tickTimedPlayback();
  playbackSpeed=$('playbackSpeed').value;
  if(playbackRunning) startPlaybackTimer();
};
$('stopPlayback').onclick=stopPlayback;
$('showAll').onclick=showAllTracks;
$('controls').onclick = e => {
  const button=e.target.closest('button[data-op]');
  if(!button) return;
  const op=button.dataset.op;
  if (op === 'earlier') {setFollow(false);start -= span/4;}
  if (op === 'later') {setFollow(false);start += span/4;}
  if (op === 'reset') {
    const time=data.reduce((t,m)=>m[0]===channel()?Math.max(t,m[1]):t,-Infinity);
    $('timelineNotice').hidden=Number.isFinite(time);
    if(Number.isFinite(time)) {setFollow(true);start=time-span*.82;}
    else $('timelineNotice').textContent='No messages in the selected conversation.';
  }
  if (op) timeline();
};
$('singleLineTracks').onclick=resetAllTrackHeights;
$('trackHeightSlider').oninput=()=>setGlobalTrackHeight(Number($('trackHeightSlider').value));
const fullscreenButton=$('fullscreenToggle');
const focusModeMessage=$('fullscreenNoticeText').textContent;
let focusModeRestore=null;
function activeFullscreenElement(){return document.fullscreenElement||document.webkitFullscreenElement;}
function updateFullscreenButton(){const active=!!activeFullscreenElement()||!!focusModeRestore;fullscreenButton.setAttribute('aria-label',active?'Exit fullscreen or focus mode':'Enter fullscreen or focus mode');fullscreenButton.title=active?'Exit fullscreen or focus mode':'Enter fullscreen or focus mode';fullscreenButton.setAttribute('aria-pressed',String(active));}
function toggleFocusMode(){
  if(focusModeRestore){
    const restore=focusModeRestore;focusModeRestore=null;
    if(document.body.classList.contains('header-collapsed')!==restore.header)$('collapseHeader').click();
    if(document.body.classList.contains('toolbar-collapsed')!==restore.toolbar)$('collapseToolbar').click();
    $('fullscreenNotice').hidden=true;
  }else{
    focusModeRestore={header:document.body.classList.contains('header-collapsed'),toolbar:document.body.classList.contains('toolbar-collapsed')};
    if(!focusModeRestore.header)$('collapseHeader').click();
    if(!focusModeRestore.toolbar)$('collapseToolbar').click();
    $('fullscreenNoticeText').textContent=focusModeMessage;
    $('fullscreenNotice').hidden=false;
  }
  updateFullscreenButton();
}
fullscreenButton.onclick=async()=>{
  if(focusModeRestore){toggleFocusMode();return;}
  try {
    if(activeFullscreenElement()){
      const exit=document.exitFullscreen||document.webkitExitFullscreen;
      if(typeof exit!=='function')throw new Error('Fullscreen exit unavailable');
      await exit.call(document);
    }else{
      const request=document.documentElement.requestFullscreen||document.documentElement.webkitRequestFullscreen;
      if(typeof request!=='function'){toggleFocusMode();return;}
      await request.call(document.documentElement);
    }
    updateFullscreenButton();
  }catch(err){if(!activeFullscreenElement())toggleFocusMode();else {$('fullscreenNoticeText').textContent='Unable to exit fullscreen. Use your browser or device controls to exit.';$('fullscreenNotice').hidden=false;}}
};
$('fullscreenNoticeClose').onclick=()=>{$('fullscreenNotice').hidden=true;};
// Escape leaves fullscreen or focus mode, unless something on screen owns Escape (a dialog or an open bubble).
// Browsers usually exit true fullscreen on Escape themselves; this also covers focus mode and browsers that don't.
function exitFullscreenFromKeyboard(){
  if(!focusModeRestore && !activeFullscreenElement()) return false;
  if(document.querySelector('dialog[open]') || !$('messageActionsBubble').hidden || !$('timelineComposeBubble').hidden) return false;
  fullscreenButton.click();return true;
}
document.addEventListener('fullscreenchange',updateFullscreenButton);
document.addEventListener('webkitfullscreenchange',updateFullscreenButton);
updateFullscreenButton();
const board = $('board');
board.addEventListener('scroll',()=>{if(!liveTrack && !Number.isFinite(playheadTime)) updateTimeReadout();},{passive:true});
board.addEventListener('scroll',scheduleTimelineLogo,{passive:true});
window.addEventListener('resize',scheduleTimelineLogo);
let wheelPanFrame=0, wheelPanStart, wheelPanSpan;
function panTimelinePixels(deltaPixels,width) {
  if(!Number.isFinite(deltaPixels) || !Number.isFinite(width) || width<=0 || !deltaPixels) return;
  if(followLive || liveTrack) {followLive=false;liveTrack=false;liveLastSecond=-1;syncTrackingControls();}
  start+=deltaPixels/width*span;
  wheelPanStart=start;wheelPanSpan=span;
  if(!wheelPanFrame) wheelPanFrame=requestAnimationFrame(()=>{
    wheelPanFrame=0;
    if(start===wheelPanStart && span===wheelPanSpan) timeline('pan');
  });
}
// Everything that scrolls, zooms and takes taps like a track's lane: channel lanes and group bars alike.
const timelineLanes='.lane,.track-group-bar';
board.addEventListener('wheel', e => {
  const lane=e.target.closest(timelineLanes);
  if(e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.deltaY && Math.abs(e.deltaY)>=Math.abs(e.deltaX)) {
    const row=lane?.closest('.row[data-track-key]');if(!row)return;
    e.preventDefault();const [kind,id]=row.dataset.trackKey.split(':');
    setTrackHeight(kind,Number(id),getTrackHeightLines(kind,Number(id))+(e.deltaY<0?1:-1));
    return;
  }
  if(!lane) return;
  if((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.deltaX || e.deltaY)) {
    e.preventDefault();
    const r=lane.getBoundingClientRect();
    const horizontal=Math.abs(e.deltaX)>Math.abs(e.deltaY);
    const delta=horizontal?e.deltaX:e.deltaY;
    const selectedAnchor=horizontal && selected && selected[0]===channel() && Number.isFinite(selected[1])?selected[1]:null;
    // Trackpad pinches arrive as many small ctrl+wheel deltas: scale with the delta so they zoom
    // smoothly, while a mouse wheel notch still steps by 25%.
    const pixels=delta*(e.deltaMode===1?40:e.deltaMode===2?800:1);
    zoom(span*Math.max(1/1.25,Math.min(1.25,Math.exp(pixels*.01))),(e.clientX-r.left)/r.width,selectedAnchor);
    timeline();return;
  }
  if(e.ctrlKey || e.metaKey) return;
  const delta=e.shiftKey && e.deltaY ? e.deltaY : e.deltaX;
  if(!delta) return;
  e.preventDefault();
  panTimelinePixels(delta,lane.clientWidth);
}, {passive:false});
let drag,reorderDrag,trackResize;
const channelAudioStore=window.ChannelAudio.createStore(),channelAudioDetector=window.ChannelAudio.createDetector();
function unlockChannelAudio(){window.ChannelAudio.unlock().then(ready=>{if(ready){document.removeEventListener('pointerdown',unlockChannelAudio,true);document.removeEventListener('keydown',unlockChannelAudio,true);}}).catch(()=>{});}
document.addEventListener('pointerdown',unlockChannelAudio,true);document.addEventListener('keydown',unlockChannelAudio,true);
let channelSettingsTarget=null,channelSoundRemovePending=false;
const conversationRecords=new Map();let conversationRefreshGeneration=0;
function applyConversationRecord(key,record){
  if(!record || (conversationRecords.get(key)?.revision||0)>record.revision)return;
  conversationRecords.set(key,record);channelEmojis[key]=record.emoji;channelSoundModes[key]=record.mode;channelSoundKeys[key]=!!record.blob;
}
async function refreshAtomicConversationPreferences(){
  const generation=++conversationRefreshGeneration;
  try{const entries=await channelAudioStore.getAllRecords();if(generation!==conversationRefreshGeneration)return;
    for(const [key,record] of entries)applyConversationRecord(key,record);
    if(mode==='chat')chat();else timeline();
  }catch{}
}
refreshAtomicConversationPreferences();
window.addEventListener('storage',event=>{if(event.key==='farscape.conversation-records.changed.v1')refreshAtomicConversationPreferences();});
async function readConversationRecord(key){
  const reference=channelSoundKeys[key],legacyKey=reference?window.ChannelAudio.soundKey(key,reference):null;
  const {record,blob}=await channelAudioStore.readRecord(key,legacyKey);if(record)return record;
  return {revision:0,blob:blob||null,mode:window.ChannelAudio.soundMode(channelSoundModes[key],!!reference),emoji:channelEmojis[key]||'',legacyKey};
}
// The file input is always empty when the dialog opens, so say what is already stored.
function savedSoundDescription(record){
  if(!record?.blob)return record?.mode==='custom'?'No custom sound is saved yet. Choose an audio file.':'';
  const name=typeof record.blob.name==='string'&&record.blob.name?`“${record.blob.name}”`:'A custom sound';
  return `${name} is saved (${Math.max(1,Math.round(record.blob.size/1024))} KiB)${record.mode==='custom'?'':' but not in use; choose Custom sound to use it'}.`;
}
async function openChannelSettings(id,name,kind='channel'){
  const identity=(kind==='channel'?channelPreferenceIds:contactPreferenceIds).get(id)||null;
  const key=identity?(kind==='channel'?identity:`${kind}:${identity}`):null;
  const target=channelSettingsTarget={id,key,kind,identity,name,record:null};
  $('channelSettingsDelete').hidden=!(radioReady && (kind==='channel'?channelSlots.has(id):contacts.get(id)?.kind===kind));$('channelSettingsDelete').disabled=false;
  $('channelSettingsDelete').textContent=`Remove ${kind==='channel'?'channel':kind==='room'?'room':'contact'} from radio`;
  $('channelSettingsClearHistory').hidden=!conversationMessageCount(kind,id);
  $('channelSettingsTitle').textContent=kind==='channel'?'Channel appearance and sound':kind==='room'?'Room appearance and sound':'Direct message appearance and sound';
  $('channelSettingsDialog').querySelectorAll('[data-channel-only]').forEach(el=>el.hidden=false);channelSoundRemovePending=false;
  $('channelSettingsName').textContent=name;$('channelSettingsEmoji').value='';$('channelSettingsColor').value=trackColor(kind,id);$('channelSettingsColor').disabled=kind!=='channel'&&!identity;
  $('channelSettingsAudio').value='';$('channelSettingsSoundMode').value='default';
  $('channelSettingsSave').disabled=true;
  $('channelSettingsEmoji').disabled=$('channelSettingsSoundMode').disabled=$('channelSettingsTest').disabled=true;
  $('channelSettingsAudio').disabled=$('channelSettingsRemove').disabled=true;
  $('channelSettingsStatus').textContent=key?'Loading sound settings…':(kind==='channel'?'Emoji and sound are unavailable until the channel identity is verified. Colour remains available.':'Customization is unavailable until the contact identity is verified. The group can still be changed.');
  $('channelSettingsDialog').showModal();
  if(!key){$('channelSettingsColor').disabled=kind!=='channel';$('channelSettingsSave').disabled=kind!=='channel';return;}
  try{const record=await readConversationRecord(key);if(channelSettingsTarget!==target || !$('channelSettingsDialog').open)return;
    target.record=record;if(record.revision)applyConversationRecord(key,record);$('channelSettingsEmoji').value=record.emoji;
    $('channelSettingsSoundMode').value=record.mode;$('channelSettingsColor').disabled=false;
    $('channelSettingsSave').disabled=$('channelSettingsEmoji').disabled=$('channelSettingsSoundMode').disabled=$('channelSettingsTest').disabled=$('channelSettingsAudio').disabled=$('channelSettingsRemove').disabled=false;
    $('channelSettingsStatus').textContent=savedSoundDescription(record);
  }catch(error){if(channelSettingsTarget===target)$('channelSettingsStatus').textContent=`Unable to load sound settings: ${error.message||error}`;}
}
$('channelSettingsClose').onclick=()=>$('channelSettingsDialog').close();
// Asks before removing a conversation or deleting messages, in the page's own box so it can offer to delete the
// message history too. Resolves to null when cancelled, or to {clearHistory}.
let removeConfirmResolve=null;
function confirmRemoval({title,text,action:label='Remove',history=null}){
  if(removeConfirmResolve)finishRemoval(false);
  $('removeConfirmTitle').textContent=title;$('removeConfirmText').textContent=text;$('removeConfirmGo').textContent=label;
  $('removeConfirmHistoryRow').hidden=!history;$('removeConfirmHistoryLabel').textContent=history||'';$('removeConfirmHistory').checked=false;
  return new Promise(resolve=>{removeConfirmResolve=resolve;$('removeConfirmDialog').showModal();$('removeConfirmCancel').focus();});
}
function finishRemoval(ok){
  const resolve=removeConfirmResolve;removeConfirmResolve=null;
  const clearHistory=!$('removeConfirmHistoryRow').hidden && $('removeConfirmHistory').checked;
  if($('removeConfirmDialog').open)$('removeConfirmDialog').close();
  if(resolve)resolve(ok?{clearHistory}:null);
}
$('removeConfirmGo').onclick=()=>finishRemoval(true);
$('removeConfirmCancel').onclick=()=>finishRemoval(false);
$('removeConfirmDialog').addEventListener('close',()=>finishRemoval(false));
// How many of a conversation's messages the page holds (the newest 250 at most), to say what deleting removes.
function conversationMessageCount(kind,id){
  const list=kind==='channel'?(lastState?.channels||[]).find(c=>c.id===id)?.messages:contacts.get(id)?.messages;
  return list?.length||0;
}
// Removing a channel, room or contact from the radio asks once more in a confirmation box, which can also delete its
// message history, then takes its track off the timeline.
$('channelSettingsClearHistory').onclick=async()=>{
  const target=channelSettingsTarget;if(!target)return;
  const count=conversationMessageCount(target.kind,target.id);
  if(!await confirmRemoval({title:`Delete the messages in ${target.name}?`,text:`${count?`Every message stored for ${target.name}`:'Any messages stored'} is deleted from this service, for every browser using it. The ${target.kind==='channel'?'channel':'contact'} stays on the radio. This cannot be undone.`,action:'Delete history'}))return;
  try{await action('clear-history',{destination:target.id,confirm:'CLEAR'});$('channelSettingsStatus').textContent='Message history deleted.';refresh();}
  catch(error){if(channelSettingsTarget===target)$('channelSettingsStatus').textContent=`Unable to delete the history: ${error.message||error}`;}
};
$('channelSettingsDelete').onclick=async()=>{
  const target=channelSettingsTarget;if(!target)return;
  const isChannel=target.kind==='channel';
  if(isChannel?!channelSlots.has(target.id):contacts.get(target.id)?.kind!==target.kind)return;
  const answer=await confirmRemoval({title:`Remove ${target.name}?`,text:`${target.name} is removed from the radio${isChannel?'; you can add the channel again with its key or #name':' and can be added again when it next advertises'}.`,history:'Also delete its message history from this service'});
  if(!answer || channelSettingsTarget!==target)return;
  $('channelSettingsDelete').disabled=true;
  try{
    if(isChannel)await action('channel',{slot:channelSlots.get(target.id),remove:true,confirm:'REMOVE',clearHistory:answer.clearHistory});
    else await action('remove-contact',{destination:target.id,confirm:'REMOVE',clearHistory:answer.clearHistory});
    if(channelSettingsTarget===target)$('channelSettingsDialog').close();refresh();
  }
  catch(error){if(channelSettingsTarget===target){$('channelSettingsStatus').textContent=`Unable to remove ${target.name}: ${error.message||error}`;$('channelSettingsDelete').disabled=false;}}
};
$('channelSettingsColor').addEventListener('input',()=>{
  const target=channelSettingsTarget;if(!target)return;
  if(((target.kind==='channel'?channelPreferenceIds:contactPreferenceIds).get(target.id)||null)!==target.identity)return;
  if(target.kind!=='channel' && contacts.get(target.id)?.kind!==target.kind)return;
  applyTrackColor(target.kind,target.id,$('channelSettingsColor').value,true);
});
$('channelSettingsRemove').onclick=()=>{channelSoundRemovePending=true;$('channelSettingsAudio').value='';$('channelSettingsSoundMode').value='default';$('channelSettingsStatus').textContent='Custom sound will be removed when you save; the default chime will be used.';};
$('channelSettingsAudio').onchange=()=>{channelSoundRemovePending=false;if($('channelSettingsAudio').files[0])$('channelSettingsSoundMode').value='custom';$('channelSettingsStatus').textContent=$('channelSettingsAudio').files[0]?'New sound selected; test it or save.':'No new sound selected.';};
$('channelSettingsTest').onclick=async()=>{
  const target=channelSettingsTarget;if(!target?.key)return;
  try{
    const selected=$('channelSettingsAudio').files[0],mode=$('channelSettingsSoundMode').value;
    if(selected)window.ChannelAudio.validateSound(target.key,selected);
    if(mode==='silent')throw Error('This channel is set to silent.');
    const sound=window.ChannelAudio.builtInSound(mode)||(selected||(!channelSoundRemovePending && target.record?.blob));
    if(!sound)throw Error('Choose a sound file first.');
    if(channelSettingsTarget!==target)return;
    await window.ChannelAudio.play(sound);if(channelSettingsTarget===target)$('channelSettingsStatus').textContent='Sound playback started.';
  }catch(error){if(channelSettingsTarget===target)$('channelSettingsStatus').textContent=`Unable to play sound: ${error.message || error}. ${/timed out/i.test(String(error?.message||error))?' The browser did not start audio output. Check that an output device is available and the site is allowed to play sound.':' Your browser may require a tap to allow audio.'}`;}
};
$('channelSettingsSave').onclick=async()=>{
  const target=channelSettingsTarget;if(!target)return;
  if(((target.kind==='channel'?channelPreferenceIds:contactPreferenceIds).get(target.id)||null)!==target.identity){$('channelSettingsStatus').textContent='The conversation changed while this dialog was open. Close and reopen it.';return;}
  if(target.kind!=='channel' && !target.key){$('channelSettingsStatus').textContent='Colour customization is unavailable until the contact identity is verified.';return;}
  if(target.kind!=='channel' && contacts.get(target.id)?.kind!==target.kind){$('channelSettingsStatus').textContent='The conversation changed while this dialog was open. Close and reopen it.';return;}

  const file=$('channelSettingsAudio').files[0],emoji=$('channelSettingsEmoji').value.trim(),soundMode=$('channelSettingsSoundMode').value,removeSound=channelSoundRemovePending;
  $('channelSettingsSave').disabled=true;
  try{
    if(target.key){
      if(!target.record)throw Error('Sound settings are still loading.');
      if(file)window.ChannelAudio.validateSound(target.key,file);
      const blob=removeSound?null:(file||target.record.blob||null);
      const saved=await channelAudioStore.saveRecord(target.key,target.record.revision,{blob,mode:soundMode,emoji},target.record.legacyKey);
      ++conversationRefreshGeneration;applyConversationRecord(target.key,saved);
      refreshAtomicConversationPreferences();
      try{localStorage.setItem('farscape.conversation-records.changed.v1',String(Date.now())+Math.random());}catch{}
    }
    if(channelSettingsTarget!==target || !$('channelSettingsDialog').open)return;
    if(((target.kind==='channel'?channelPreferenceIds:contactPreferenceIds).get(target.id)||null)!==target.identity || (target.kind!=='channel' && contacts.get(target.id)?.kind!==target.kind)){
      $('channelSettingsStatus').textContent='The conversation changed while this dialog was open. Close and reopen it.';return;
    }
    $('channelSettingsDialog').close();timeline();
  }catch(error){if(channelSettingsTarget===target)$('channelSettingsStatus').textContent=`Could not save channel settings: ${error.message || error}`;}
  finally{if(channelSettingsTarget===target)$('channelSettingsSave').disabled=false;}
};
function processChannelNotifications(state){
  if(state.connection!=='Connected' || !state.radioIdentity || !state.preferenceSession){channelAudioDetector.reset();return;}
  // A channel verification gap must not reset contact notification baselines.
  // Excluding channels during the gap makes their return rebaseline safely.
  const channels=state.channelSyncReady ? state.channels.filter(ch=>ch.confirmed!==false && ch.preferenceId).map(ch=>({id:ch.preferenceId,messages:ch.messages})) : [];
  const conversations=(state.contacts||[]).filter(c=>(c.kind==='dm'||c.kind==='room') && c.preferenceId).map(c=>({id:`${c.kind}:${c.preferenceId}`,messages:c.messages}));
  for(const key of channelAudioDetector.update(`${state.preferenceSession}:${state.radioIdentity}`,[...channels,...conversations])){
    Promise.resolve().then(()=>readConversationRecord(key)).catch(()=>conversationRecords.get(key)||{
      mode:window.ChannelAudio.soundMode(channelSoundModes[key],!!channelSoundKeys[key]),blob:null
    }).then(record=>{
      if(record.mode==='silent')return;
      const blob=record.mode==='custom'?record.blob:(window.ChannelAudio.builtInSound(record.mode)||window.ChannelAudio.defaultSound());
      if(blob)return window.ChannelAudio.play(blob);
      throw Error('The saved sound is unavailable.');
    }).catch(()=>{});
  }
}
let rulerLiveToggle=null;
function rulerLiveToggleButton(){
  if(rulerLiveToggle)return rulerLiveToggle;
  const button=rulerLiveToggle=document.createElement('button'),source=$('liveToggle');
  button.id='rulerLiveToggle';button.type='button';button.className='icon-button';button.innerHTML=source.innerHTML;
  const mirror=()=>{for(const name of ['aria-pressed','aria-label','title'])button.setAttribute(name,source.getAttribute(name)||'');button.disabled=source.disabled;};
  new MutationObserver(mirror).observe(source,{attributes:true,attributeFilter:['aria-pressed','aria-label','title','disabled']});
  mirror();button.onclick=()=>source.click();
  return button;
}
function syncCollapseControlPlacement() {
  const rulerLane=$('board').querySelector('.row:first-child .lane');
  if(!rulerLane) return;
  const rulerRow=rulerLane.parentElement;
  let host=rulerRow.querySelector('.ruler-collapse-controls');
  if(!host)host=element('span','','ruler-collapse-controls');
  let mobileHost=rulerRow.querySelector('.ruler-top-controls');
  if(window.matchMedia('(max-width:580px), (max-height:500px) and (orientation:landscape)').matches){
    if(!mobileHost){mobileHost=element('span','','ruler-top-controls');rulerRow.insertBefore(mobileHost,rulerLane.previousElementSibling);}
    mobileHost.append(host);
  }else{
    rulerLane.append(host);if(mobileHost)mobileHost.remove();
  }
  host.prepend($('fullscreenToggle'));
  const headerTarget=document.body.classList.contains('header-collapsed')?host:$('headerCollapseSlot');
  const toolbarTarget=document.body.classList.contains('toolbar-collapsed')?host:$('toolbarCollapseSlot');
  headerTarget.append($('collapseHeader'));
  toolbarTarget.append($('collapseToolbar'));
  // With the toolbar hidden, the ruler carries a live-edge button that mirrors the toolbar's.
  if(document.body.classList.contains('toolbar-collapsed'))host.append(rulerLiveToggleButton());else rulerLiveToggle?.remove();
  syncRulerPlayheadClock(host);
}
// Optionally carry the playhead clock onto the time ruler while the toolbar is collapsed, centred
// over the visible timeline (nudged right of the ruler's own controls when space is tight), and
// return it to its slot between the transport buttons otherwise. The node keeps its id and handlers.
let rulerPlayheadClock=false;
try{rulerPlayheadClock=localStorage.getItem('rulerPlayheadClock')==='on';}catch{}
const playheadClockButton=$('playheadClock'),playheadClockHome=$('previousMessage');
// In the toolbar the clock sits beside the transport buttons, on the left or the right (Display settings),
// and the speed selector always on the far right: [clock] ⏯ ⏪ ⏩ ■ ⏭ [speed]  or  ⏯ ⏪ ⏩ ■ ⏭ [clock][speed].
let playheadClockSide='left';
try{if(localStorage.getItem('playheadClockSide')==='right')playheadClockSide='right';}catch{}
function placePlayheadClockHome(){
  const group=playheadClockHome.parentElement,speed=$('playbackSpeed');
  if(!group)return;
  if(playheadClockSide==='right'){if(group.lastElementChild!==speed || speed.previousElementSibling!==playheadClockButton)group.append(playheadClockButton,speed);}
  else {if(group.firstElementChild!==playheadClockButton)group.prepend(playheadClockButton);if(group.lastElementChild!==speed)group.append(speed);}
  group.dataset.clockSide=playheadClockSide;
}
let rulerClockSlot=null;
function syncRulerPlayheadClock(host){
  const onRuler=rulerPlayheadClock && document.body.classList.contains('toolbar-collapsed') && !!host;
  if(onRuler){
    if(!rulerClockSlot){rulerClockSlot=element('div','','ruler-clock-slot');$('timeline').append(rulerClockSlot);}
    if(playheadClockButton.parentElement!==rulerClockSlot)rulerClockSlot.append(playheadClockButton);
    positionRulerClock(host);
  } else {
    placePlayheadClockHome();
    rulerClockSlot?.remove();rulerClockSlot=null;
  }
  document.body.classList.toggle('ruler-playhead-clock',onRuler);
}
function positionRulerClock(host=$('board').querySelector('.ruler-collapse-controls')){
  if(!rulerClockSlot?.isConnected)return;
  const board=$('board'),ruler=board.querySelector('.row:first-child'),timelineBox=$('timeline').getBoundingClientRect(),boardBox=board.getBoundingClientRect();
  if(!ruler)return;
  const natural=rulerClockSlot.offsetWidth,left=boardBox.left+board.clientLeft-timelineBox.left,width=board.clientWidth;
  const controls=[host,board.querySelector('.ruler-zoom')].filter(Boolean).map(el=>el.getBoundingClientRect().right-timelineBox.left);
  const floor=controls.length?Math.max(left,...controls)+6:left+4,ceiling=left+width-4;
  // Narrow screens: shrink the clock to the room beside the ruler controls rather than cover them.
  const scale=natural>0?Math.max(.6,Math.min(1,(ceiling-floor)/natural)):1,half=natural*scale/2;
  rulerClockSlot.style.setProperty('--ruler-clock-scale',String(Math.round(scale*100)/100));
  let centre=Math.max(left+width/2,floor+half);
  centre=Math.min(centre,ceiling-half);
  rulerClockSlot.style.left=`${Math.round(centre)}px`;
  rulerClockSlot.style.top=`${Math.round(boardBox.top+board.clientTop-timelineBox.top+ruler.offsetHeight/2)}px`;
}
window.addEventListener('resize',()=>positionRulerClock());
if(typeof ResizeObserver==='function')new ResizeObserver(()=>positionRulerClock()).observe($('board'));
let actionBubbleMessage=null,actionBubbleAnchor=null;
function setConnectionIndicator(label,connected,detail=''){const el=$('connection');if(!el)return;el.dataset.state=connected?'connected':'disconnected';el.setAttribute('aria-label',label);el.title=detail||label;}
const messageActionCopy=$('messageActionCopy'),messageActionReply=$('messageActionReply'),messageActionFavorite=$('messageActionFavorite'),messageActionRetry=$('messageActionRetry');
const timelineReplyDrafts=new Map(),messageActionsHome=$('messageActionsBubble').parentElement;
// A failed outgoing message (direct, room or channel) can be sent again. The radio server sends it afresh and drops
// the failed copy, so it moves to the present instead of appearing twice.
const canRetryMessage=message=>live && message?.[7]===true && message[5]==='Failed';
async function retryMessage(message,button=null){
  if(button)button.disabled=true;
  try{await action('retry',{destination:message[0],message:message[4]});await refresh();}
  catch(err){
    if(button)button.disabled=false;
    const notice=mode==='chat'?$('demoNotice'):$('timelineNotice');notice.textContent=err.message||'Unable to retry';notice.hidden=false;
  }
}
function closeMessageActionsBubble(){actionBubbleMessage=null;actionBubbleAnchor=null;$('messageActionsBubble').hidden=true;}
// Icon and text ink for the actions bubble follows the colour actually painted behind it, not the track colour.
let colorProbe=null;
function cssColorRgba(value){
  colorProbe??=document.createElement('canvas').getContext?.('2d',{willReadFrequently:true});
  if(!colorProbe)return null;
  colorProbe.clearRect(0,0,1,1);colorProbe.fillStyle='#000';colorProbe.fillStyle=value;colorProbe.fillRect(0,0,1,1);
  return [...colorProbe.getImageData(0,0,1,1).data];
}
function paintedBackground(node){
  const layers=[];
  for(let current=node;current&&current.nodeType===1;current=current.parentElement){
    const rgba=cssColorRgba(getComputedStyle(current).backgroundColor);
    if(rgba&&rgba[3]>0){layers.push(rgba);if(rgba[3]===255)break;}
  }
  let rgb=[255,255,255];
  for(const [r,g,b,a] of layers.reverse()){const alpha=a/255;rgb=[r*alpha+rgb[0]*(1-alpha),g*alpha+rgb[1]*(1-alpha),b*alpha+rgb[2]*(1-alpha)];}
  return rgb.map(Math.round);
}
function inkMessageActionsByBackground(bubble){
  bubble.style.setProperty('color',readableInk(...paintedBackground(bubble)));
  for(const button of bubble.querySelectorAll('button'))button.style.setProperty('color',readableInk(...paintedBackground(button)));
}
// Where a track's messages are drawn: its own lane, or the bar of a collapsed group that shows them. A clip in a
// group's bar carries its track's colours itself, so a hidden sample put there needs them too.
function messageSampleClip(kind,id){
  const key=trackKey(kind,id),board=$('board');
  const row=[...board.querySelectorAll('.row[data-track-key]')].find(r=>r.dataset?.trackKey===key);
  const group=row?null:[...board.querySelectorAll('.row.group-message-row[data-group-keys]')].find(r=>r.dataset.groupKeys.split(' ').includes(key));
  const lane=row?row.querySelector('.lane'):group?.querySelector('.track-group-bar');
  if(!lane)return null;
  const sample=document.createElement('button');sample.type='button';sample.className='clip';
  sample.style.setProperty('visibility','hidden');sample.style.setProperty('pointer-events','none');
  if(group){const color=trackColor(kind,id);sample.style.setProperty('--track',color);sample.style.setProperty('--track-ink',trackInk(color));sample.style.setProperty('--track-shade',trackShade(color));}
  sample.lane=lane;return sample;
}
function styleMessageActionsForTrack(message,bubble){
  const kind=trackKind(message[0]),key=trackKey(kind,message[0]);
  const row=[...$('board').querySelectorAll('.row[data-track-key]')].find(r=>r.dataset?.trackKey===key);
  if(kind==='dm'||kind==='room'){
    const sample=messageSampleClip(kind,message[0]);if(!sample)return;
    const lane=sample.lane;
    sample.classList.toggle('dm-failed',message[7]===true && message[5]==='Failed');
    const original=[...(lane.querySelectorAll?.('.clip')||[])].find(clip=>clip.messages?.includes(message));
    if(original?.getAttribute('aria-current')==='true')sample.setAttribute('aria-current','true');
    setSenderBubbleColor(sample.style,kind,message,contactPreferenceIds.get(message[0]));
    lane.append(sample);
    const appearance=getComputedStyle(sample);
    for(const property of ['background','color','border-top','border-right','border-bottom','border-left','border-radius','box-shadow','font-family','font-size','font-weight','line-height'])bubble.style.setProperty(property,appearance.getPropertyValue(property));
    sample.remove();return;
  }
  const color=row?row.style.getPropertyValue('--track'):messageSampleClip(kind,message[0])&&trackColor(kind,message[0]);
  if(!color)return;
  bubble.style.setProperty('background',color);bubble.style.setProperty('color',trackInk(color));bubble.style.setProperty('border-color',color);
}
function showMessageActionsBubble(message,clip){
  actionBubbleMessage=message;
  actionBubbleAnchor=clip;
  const bubble=$('messageActionsBubble'),rect=clip.getBoundingClientRect();
  // Over the enlarged message the bubble must sit in the modal dialog's top layer, so it moves in there (and back out after).
  const zoom=$('messageZoomDialog'),inZoom=zoom.open,host=inZoom?zoom:messageActionsHome;
  if(bubble.parentElement!==host)host.append(bubble);
  bubble.style.cssText='';
  const invite=/meshcore:\/\/(?:channel|contact)\/add\?/.test(String(message[3]??''));
  const buttons=[...(canRetryMessage(message)?[messageActionRetry]:[]),messageActionCopy,messageActionReply,messageActionFavorite];
  bubble.classList.toggle('has-invite',invite); // a class rather than :has(), which Safari before 15.4 drops
  if(invite){
    const body=element('div','','invite-action-body'),actions=element('div','','invite-action-buttons');
    renderInviteText(body,message[3]);actions.append(...buttons);bubble.replaceChildren(body,actions);
  }else bubble.replaceChildren(...buttons);
  const favourite=isFavoriteMessage(message);messageActionFavorite.setAttribute('aria-label',favourite?'Unfavourite':'Favourite');messageActionFavorite.title=favourite?'Unfavourite':'Favourite';
  messageActionFavorite.setAttribute('aria-pressed',String(favourite));
  styleMessageActionsForTrack(message,bubble);
  bubble.hidden=false;
  inkMessageActionsByBackground(bubble);
  if(inZoom)bubble.style.setProperty('position','fixed');
  const scrollX=inZoom?0:window.scrollX,scrollY=inZoom?0:window.scrollY;
  bubble.style.left=`${scrollX+Math.max(8,Math.min(window.innerWidth-bubble.offsetWidth-8,rect.left+4))}px`;
  bubble.style.top=`${scrollY+Math.max(8,Math.min(window.innerHeight-bubble.offsetHeight-8,rect.bottom+6))}px`;
}
messageActionRetry.onclick=()=>{const message=actionBubbleMessage;closeMessageActionsBubble();if(message)retryMessage(message);};
messageActionFavorite.onclick=()=>{
  if(!actionBubbleMessage)return;
  const message=actionBubbleMessage;toggleFavoriteMessage(message);
  if(mode==='chat')chat();else timeline();
  if($('messageZoomDialog').open){renderMessageZoom();showMessageActionsBubble(message,actionBubbleAnchor||$('messageZoomBubble'));return;}
  const freshAnchor=[...$('board').querySelectorAll('.clip')].find(clip=>clip.messages?.includes(message));
  // Re-showing the bubble also relabels the button from the message's new favourite state.
  showMessageActionsBubble(message,freshAnchor||{getBoundingClientRect:()=>({left:8,bottom:window.innerHeight/3}),visibleMessages:[message]});
};
// Pressing and holding a timeline message shows it as one big bubble in large type over the page; swiping (or the arrows)
// steps through the same channel, and clicking anywhere off the bubble (or Escape) closes it.
let zoomMessage=null,zoomSwipe=null,zoomHoldTimer=0,zoomReplying=false,zoomReplySending=false;
// When a press (a hold, or the second click or tap of a double) opens the view, lifting the finger can still fire a
// mousedown and click, which land on the view now covering the page: they must neither close it nor take focus from
// its text box. The next real press clears the flag (iOS fires no such events after a hold).
let zoomOpenedByPress=false;
document.addEventListener('pointerdown',()=>{zoomOpenedByPress=false;},true);
document.addEventListener('mousedown',e=>{if(zoomOpenedByPress && $('messageZoomDialog').open)e.preventDefault();},true);
// Double-clicking (or pressing and holding) the enlarged message opens Copy/Reply/Favourite for it.
function showMessageZoomActions(){if(zoomMessage)showMessageActionsBubble(zoomMessage,$('messageZoomBubble'));}
function messageZoomPosition(messages,current){
  if(!current)return '';
  const list=messages.filter(m=>m[0]===current[0]);
  const index=list.filter(m=>m[1]<current[1]||(m[1]===current[1]&&(m[4]??0)<(current[4]??0))).length;
  return list.length?`${index+1} of ${list.length}`:'';
}
// The large bubble copies how the message's own clip is painted (sender colour, accent edge), but keeps its own large type.
function styleMessageZoomBubble(message,bubble){
  bubble.style.cssText='';
  const kind=trackKind(message[0]),sample=messageSampleClip(kind,message[0]),lane=sample?.lane;
  if(!lane){styleMessageActionsForTrack(message,bubble);bubble.style.removeProperty('font-size');bubble.style.removeProperty('line-height');return;}
  sample.classList.toggle('dm-failed',message[7]===true && message[5]==='Failed');
  setSenderBubbleColor(sample.style,kind,message,contactPreferenceIds.get(message[0]));
  lane.append(sample);
  const appearance=getComputedStyle(sample);
  for(const property of ['background','color','border-top','border-right','border-bottom','border-left','font-family'])bubble.style.setProperty(property,appearance.getPropertyValue(property));
  const accent=Number.parseFloat(appearance.borderLeftWidth)||0;
  if(accent>1)bubble.style.setProperty('border-left-width',`${Math.round(accent*2)}px`);
  sample.remove();
}
function renderMessageZoom(direction=0){
  if(!zoomMessage)return;
  const message=zoomMessage,[id,time,author,text]=message,bubble=$('messageZoomBubble');
  // There is no visible header: the channel and position are announced through the dialog's label.
  const position=messageZoomPosition(data,message);
  $('messageZoomDialog').setAttribute('aria-label',`${title(id)||'Conversation'}${position?`, message ${position}`:''}`);
  $('messageZoomMeta').textContent=`${author} · ${clock(time)}${isFavoriteMessage(message)?` ${favoriteEmoji}`:''}`;
  renderInviteText($('messageZoomBody'),text);
  styleMessageZoomBubble(message,bubble);
  if($('messageZoomDialog').open)bubble.style.setProperty('color',readableInk(...paintedBackground(bubble)));
  $('messageZoomDialog').classList.toggle('no-arrows',!zoomArrowsEnabled);
  $('messageZoomPrevious').disabled=!readerAdjacentMessage(data,message,-1);
  $('messageZoomNext').disabled=!readerAdjacentMessage(data,message,1);
  bubble.scrollTop=0;
  bubble.classList.remove('slide-next','slide-previous');
  if(direction){void bubble.offsetWidth;bubble.classList.add(direction>0?'slide-next':'slide-previous');}
}
function openMessageZoom(message){
  if(!message)return;
  if(zoomReplying)closeMessageZoomReply(false);
  zoomMessage=message;
  closeMessageActionsBubble();
  const dialog=$('messageZoomDialog');
  if(!dialog.open)dialog.showModal();
  syncMessageZoomViewport();
  renderMessageZoom();
  $('messageZoomBubble').focus({preventScroll:true});
}
function navigateMessageZoom(direction){
  if(zoomReplying)return;
  const next=readerAdjacentMessage(data,zoomMessage,direction);
  if(!next)return;
  zoomMessage=next;selected=next;
  for(const clip of $('board').querySelectorAll('.clip'))clip.setAttribute('aria-current',String(clip.messages.includes(next)));
  updateMessageNav();
  renderMessageZoom(direction);
}
function closeMessageZoom(){
  const dialog=$('messageZoomDialog');
  clearTimeout(zoomHoldTimer);zoomHoldTimer=0;
  if(dialog.contains($('messageActionsBubble')))closeMessageActionsBubble();
  if(zoomReplying)closeMessageZoomReply(false);
  if(dialog.open)dialog.close();
  zoomMessage=null;zoomSwipe=null;
}
// Escape (or the configured close shortcut) peels one layer at a time: the actions bubble, then reply mode, then the view.
function dismissMessageZoom(){
  if(!$('messageActionsBubble').hidden && $('messageZoomDialog').contains($('messageActionsBubble')))closeMessageActionsBubble();
  else if(zoomReplying)closeMessageZoomReply();
  else closeMessageZoom();
}
// Reply mode turns the big bubble into a big reply bubble: a large text box in the colours of a message we send there,
// without the replied-to message quoted above it. Drafts are kept per message, like the floating reply composer's.
function canSendTo(id){
  const c=contacts.get(id);
  return !live || !!(radioReady && title(id) && c?.onRadio!==false && (c?.kind!=='room' || c.joined));
}
function replyHintText(id){
  const contact=contacts.get(id);
  return live && !radioReady ? 'Companion disconnected.' : contact?.onRadio===false ? OFF_RADIO_HINT : contact?.kind==='room' && !contact.joined ? 'Log into the room in Chat before sending.' : trackKind(id)==='dm' ? `Reply privately to ${title(id)}.` : `Reply in ${title(id)}; channel messages are visible to its members.`;
}
// Reply mode has no hint line or buttons: the box says why it cannot send in its placeholder and tooltip.
function syncMessageZoomReplyHint(){
  if(!zoomReplying)return;
  const form=$('messageZoomReply'),id=Number(form.dataset.destination),input=$('messageZoomReplyInput');
  input.disabled=!canSendTo(id);
  input.placeholder=input.disabled?replyHintText(id):form.dataset.compose?'Message…':'Reply…';
}
// The large view's text box keeps its draft with the floating composer's: per message for a reply, per track for a
// new message.
function zoomDraftStore(){
  const form=$('messageZoomReply');
  return form.dataset.compose?{drafts:timelineComposerDrafts,key:form.dataset.destination}:{drafts:timelineReplyDrafts,key:form.dataset.replyKey};
}
// Writing a new message in the large view: the reply bubble with no quoted message, for one track.
function openMessageZoomCompose(channelId){
  const dialog=$('messageZoomDialog'),form=$('messageZoomReply'),input=$('messageZoomReplyInput'),key=String(channelId);
  closeMessageActionsBubble();if(zoomReplying)closeMessageZoomReply(false);
  zoomMessage=null;zoomReplying=true;clearTimeout(zoomHoldTimer);zoomHoldTimer=0;zoomSwipe=null;
  if(!dialog.open)dialog.showModal();
  syncMessageZoomViewport();
  delete form.dataset.replyKey;form.dataset.compose='1';form.dataset.destination=key;input.dataset.replyPrefix='';
  form.style.cssText='';
  styleAsOutgoingMessage(channelId,form,['background','color','border-top','border-right','border-bottom','border-left','font-family']);
  form.style.removeProperty('font-size');
  input.value=timelineComposerDrafts.get(key)||'';input.setCustomValidity('');
  $('messageZoomBubble').hidden=true;form.hidden=false;dialog.classList.add('replying');
  dialog.setAttribute('aria-label',`New message to ${title(channelId)||'this track'}`);
  form.classList.remove('slide-next');void form.offsetWidth;form.classList.add('slide-next');
  syncMessageZoomReplyHint();resizeMessageZoomReply();
  input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);
}
function openMessageZoomReply(){
  const message=zoomMessage;if(!message)return;
  const form=$('messageZoomReply'),input=$('messageZoomReplyInput'),key=messageKey(message);
  const initial=readerReplyDraft('','',message[2],trackKind(message[0]),message[7]===true||message[2]==='You');
  zoomReplying=true;clearTimeout(zoomHoldTimer);zoomHoldTimer=0;zoomSwipe=null;
  delete form.dataset.compose;
  form.dataset.replyKey=key;form.dataset.destination=String(message[0]);input.dataset.replyPrefix=initial.autoPrefix;
  form.style.cssText='';
  styleAsOutgoingMessage(message[0],form,['background','color','border-top','border-right','border-bottom','border-left','font-family']);
  form.style.removeProperty('font-size');
  input.value=timelineReplyDrafts.has(key)?timelineReplyDrafts.get(key):initial.text;input.setCustomValidity('');
  $('messageZoomBubble').hidden=true;form.hidden=false;$('messageZoomDialog').classList.add('replying');
  form.classList.remove('slide-next');void form.offsetWidth;form.classList.add('slide-next');
  syncMessageZoomReplyHint();resizeMessageZoomReply();
  input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);
}
function closeMessageZoomReply(restore=true){
  const form=$('messageZoomReply'),{drafts,key}=zoomDraftStore(),composing=!!form.dataset.compose;
  if(zoomReplying && key!==undefined)drafts.set(key,$('messageZoomReplyInput').value);
  zoomReplying=false;form.hidden=true;$('messageZoomBubble').hidden=false;$('messageZoomDialog').classList.remove('replying');
  delete form.dataset.compose;
  // A new message has no enlarged message underneath it, so leaving it closes the view.
  if(restore && composing)closeMessageZoom();
  else if(restore && zoomMessage){renderMessageZoom();$('messageZoomBubble').focus({preventScroll:true});}
}
function resizeMessageZoomReply(){
  const input=$('messageZoomReplyInput'),form=$('messageZoomReply');
  markMessageLength(form,Number(form.dataset.destination),input.value);
  input.style.height='auto';
  const limit=Math.max(60,(window.visualViewport?.height||window.innerHeight)-220);
  input.style.height=`${Math.min(input.scrollHeight,limit)}px`;input.style.overflowY=input.scrollHeight>limit?'auto':'hidden';
}
async function sendMessageZoomReply(){
  const form=$('messageZoomReply'),input=$('messageZoomReplyInput'),original=input.value,text=original.trim();
  const destination=Number(form.dataset.destination),{drafts,key}=zoomDraftStore(),same=()=>zoomReplying && zoomDraftStore().drafts===drafts && zoomDraftStore().key===key;
  if(!zoomReplying || zoomReplySending || input.disabled)return;
  if(!text || !readerHasReplyText(original,input.dataset.replyPrefix||'')){input.focus();return;}
  // Byte limits come from the radio, which splits long replies; demo mode has none (the bottom composer behaves the same).
  if(live && !splitMessage(text,messageByteLimit(destination)).length)return;
  zoomReplySending=true;syncMessageZoomReplyHint();
  try{
    if(live)await sendMessageParts(destination,text,sendProgress(destination));
    else{const atLatest=start+span>=latest-1 && start<=latest;data.push([destination,latest++,'You',text]);if(atLatest)start=latest+span*.18-span;timeline();}
    if(drafts.get(key)===original)drafts.delete(key);
    if(same()){input.value='';drafts.delete(key);closeMessageZoomReply();}
    if(live)await refresh();
  }catch(err){
    if(err.unsent && drafts.get(key)===original)drafts.set(key,err.unsent);
    if(err.unsent && same() && input.value===original){input.value=err.unsent;resizeMessageZoomReply();}
    if(same()){input.setCustomValidity(err.message||'Unable to send');input.reportValidity();}
    else{const notice=$('timelineNotice');notice.textContent=err.message||'Unable to send';notice.hidden=false;}
  }finally{zoomReplySending=false;syncMessageZoomReplyHint();}
}
$('messageZoomReply').addEventListener('submit',e=>{e.preventDefault();sendMessageZoomReply();});
// The view fills the visible viewport, so an on-screen keyboard pushes the reply bubble up instead of covering it.
function syncMessageZoomViewport(){
  const dialog=$('messageZoomDialog'),viewport=window.visualViewport;
  if(!dialog.open || !viewport || !viewport.height){dialog.style.removeProperty('top');dialog.style.removeProperty('height');return;}
  dialog.style.top=`${viewport.offsetTop}px`;dialog.style.height=`${viewport.height}px`;
  if(zoomReplying)resizeMessageZoomReply();
}
window.visualViewport?.addEventListener('resize',syncMessageZoomViewport);
window.visualViewport?.addEventListener('scroll',syncMessageZoomViewport);
$('messageZoomReplyInput').addEventListener('focus',()=>setTimeout(syncMessageZoomViewport,0));
$('messageZoomReplyInput').addEventListener('input',e=>{
  e.target.setCustomValidity('');
  const {drafts,key}=zoomDraftStore();if(key!==undefined)drafts.set(key,e.target.value);
  resizeMessageZoomReply();
});
$('messageZoomReplyInput').addEventListener('keydown',e=>{if(e.key!=='Escape' && window.handleComposerShortcut)window.handleComposerShortcut(e,'reply',sendMessageZoomReply,()=>closeMessageZoomReply());});
$('messageZoomPrevious').onclick=()=>navigateMessageZoom(-1);
$('messageZoomNext').onclick=()=>navigateMessageZoom(1);
// Escape is handled on keydown (so it can be rebound); `cancel` only covers what keydown did not, such as a mobile back gesture.
let zoomKeyHandled=false;
$('messageZoomDialog').addEventListener('cancel',e=>{e.preventDefault();if(!zoomKeyHandled)dismissMessageZoom();});
// The dialog and its stage are transparent and fill the window, so a click on either is a click off the bubble.
$('messageZoomDialog').addEventListener('click',e=>{if(zoomOpenedByPress){zoomOpenedByPress=false;return;}if(e.target===$('messageZoomDialog')||e.target.classList.contains('message-zoom-stage'))(zoomReplying?closeMessageZoomReply():closeMessageZoom());});
// Previous, next and close use the configurable message shortcuts (Arrow keys and Escape by default).
$('messageZoomDialog').addEventListener('keydown',e=>{
  const handled=window.handleReaderShortcut?window.handleReaderShortcut(e):(e.key==='Escape'?(dismissMessageZoom(),true):false);
  if(!handled)return;
  e.preventDefault();e.stopPropagation();
  zoomKeyHandled=true;setTimeout(()=>{zoomKeyHandled=false;},0);
});
$('messageZoomBubble').addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse'&&e.button!==0)return;
  zoomSwipe={id:e.pointerId,x:e.clientX,y:e.clientY,touch:e.pointerType!=='mouse'};
  clearTimeout(zoomHoldTimer);
  zoomHoldTimer=window.setTimeout(()=>{zoomHoldTimer=0;zoomSwipe=null;window.getSelection?.()?.removeAllRanges();showMessageZoomActions();},500);
});
$('messageZoomBubble').addEventListener('pointermove',e=>{
  if(zoomSwipe?.id===e.pointerId&&zoomHoldTimer&&Math.hypot(e.clientX-zoomSwipe.x,e.clientY-zoomSwipe.y)>10){clearTimeout(zoomHoldTimer);zoomHoldTimer=0;}
});
$('messageZoomBubble').addEventListener('dblclick',e=>{e.preventDefault();clearTimeout(zoomHoldTimer);zoomHoldTimer=0;zoomSwipe=null;window.getSelection?.()?.removeAllRanges();showMessageZoomActions();});
$('messageZoomBubble').addEventListener('contextmenu',e=>{e.preventDefault();clearTimeout(zoomHoldTimer);zoomHoldTimer=0;zoomSwipe=null;showMessageZoomActions();});
$('messageZoomBubble').addEventListener('pointerup',e=>{
  clearTimeout(zoomHoldTimer);zoomHoldTimer=0;
  if(zoomSwipe?.id!==e.pointerId||!zoomSwipe.touch){zoomSwipe=null;return;}
  const direction=readerSwipeDirection(e.clientX-zoomSwipe.x,e.clientY-zoomSwipe.y);
  zoomSwipe=null;
  if(direction)navigateMessageZoom(direction);
});
$('messageZoomBubble').addEventListener('pointercancel',()=>{zoomSwipe=null;clearTimeout(zoomHoldTimer);zoomHoldTimer=0;});
messageActionCopy.onclick=async()=>{if(!actionBubbleMessage)return;try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(String(actionBubbleMessage[3]??''));else{const a=document.createElement('textarea');a.value=String(actionBubbleMessage[3]??'');a.setAttribute('readonly','');a.style.position='fixed';a.style.opacity='0';document.body.append(a);try{a.select();if(!document.execCommand('copy'))throw Error('copy failed');}finally{a.remove();}}closeMessageActionsBubble();}catch{}};
// Grow with the text instead of scrolling; only past the viewport height does a scroll bar appear.
// The actions bubble is placed while it holds only the buttons; the reply box is wider and grows, so pull it back on screen.
function keepActionsBubbleOnScreen(bubble){
  const rect=bubble.getBoundingClientRect(),left=Number.parseFloat(bubble.style.left)||0,top=Number.parseFloat(bubble.style.top)||0;
  // clientWidth ignores the overflow an off-screen bubble itself adds to the page.
  const width=Math.min(window.innerWidth,document.documentElement.clientWidth||window.innerWidth),height=window.innerHeight;
  const over=(start,end,size)=>{const back=Math.min(0,size-8-end);return back+Math.max(0,8-(start+back));};
  const dx=over(rect.left,rect.right,width),dy=over(rect.top,rect.bottom,height);
  if(dx)bubble.style.left=`${left+dx}px`;if(dy)bubble.style.top=`${top+dy}px`;
}
function markTimelineComposerLength(){const box=$('timelineComposeBubble');markMessageLength(box,Number(box.dataset.destination),$('timelineComposeInput').value);}
function resizeMessageBubble(input){
  input.style.height='auto';
  const borders=input.offsetHeight-input.clientHeight,limit=Math.max(32,(window.innerHeight||0)-16),height=input.scrollHeight+borders;
  input.style.height=`${Math.min(height,limit)}px`;input.style.overflowY=height>limit?'auto':'hidden';
}
// Reply uses the normal floating composer, placed where the actions bubble was, with the reply mention filled in.
messageActionReply.onclick=()=>{
  if(!actionBubbleMessage)return;
  const message=actionBubbleMessage,rect=$('messageActionsBubble').getBoundingClientRect();
  const initial=readerReplyDraft('','',message[2],trackKind(message[0]),message[7]===true||message[2]==='You');
  closeMessageActionsBubble();
  if($('messageZoomDialog').open){zoomMessage=message;openMessageZoomReply();return;}
  openTimelineComposer(message[0],{clientX:rect.left-8,clientY:rect.top-8},{text:initial.text,autoPrefix:initial.autoPrefix,draftKey:messageKey(message)});
};
function styleTimelineComposer(destination,bubble) { styleAsOutgoingMessage(destination,bubble,[...outgoingLook,'width']); }
// Copy the look of a message we send to `destination` (a hidden sample clip in its lane), so what we type matches what appears after sending.
function styleAsOutgoingMessage(destination,bubble,properties) {
  const kind=trackKind(destination),sample=messageSampleClip(kind,destination),lane=sample?.lane;if(!lane)return false;
  setSenderBubbleColor(sample.style,kind,[destination,0,'You','',null,null,null,true],contactPreferenceIds.get(destination));
  lane.append(sample);
  const appearance=getComputedStyle(sample);
  for(const property of properties)bubble.style.setProperty(property,appearance.getPropertyValue(property));
  sample.remove();return true;
}
const outgoingLook=['background','color','border-top','border-right','border-bottom','border-left','border-radius','box-shadow','font-family','font-size','font-weight','line-height'];
function keepTimelineComposerVisible(bubble,viewportHeight) {
  const top=Number.parseFloat(bubble.style.top)||8;
  bubble.style.top=`${Math.max(8,Math.min(top,viewportHeight-bubble.offsetHeight-8))}px`;
}
const timelineComposerDrafts=new Map();
function saveTimelineComposerDraft(){
  const bubble=$('timelineComposeBubble'),input=$('timelineComposeInput');if(bubble.dataset.destination===undefined)return;
  if(bubble.dataset.replyKey!==undefined)timelineReplyDrafts.set(bubble.dataset.replyKey,input.value);
  else timelineComposerDrafts.set(bubble.dataset.destination,input.value);
}
function closeTimelineComposer(){saveTimelineComposerDraft();$('timelineComposeBubble').hidden=true;}
async function sendTimelineComposer(){
  const bubble=$('timelineComposeBubble'),input=$('timelineComposeInput'),original=input.value,text=original.trim(),destination=bubble.dataset.destination,replyKey=bubble.dataset.replyKey;
  if(!text||input.dataset.sending||!readerHasReplyText(original,input.dataset.replyPrefix||''))return;
  if(!splitMessage(text,messageByteLimit(Number(destination))).length)return;
  saveTimelineComposerDraft();
  input.dataset.sending='1';
  try{await sendMessageParts(Number(destination),text,sendProgress(Number(destination)));const drafts=replyKey!==undefined?timelineReplyDrafts:timelineComposerDrafts,key=replyKey!==undefined?replyKey:destination;if(drafts.get(key)===original)drafts.delete(key);if(bubble.dataset.destination===destination && bubble.dataset.replyKey===replyKey && input.value===original){bubble.hidden=true;input.value='';}await refresh();}
  catch(err){const error=err.message||'Unable to send';if(err.unsent){const drafts=replyKey!==undefined?timelineReplyDrafts:timelineComposerDrafts,key=replyKey!==undefined?replyKey:destination;if(drafts.get(key)===original)drafts.set(key,err.unsent);if(bubble.dataset.destination===destination && bubble.dataset.replyKey===replyKey && input.value===original){input.value=err.unsent;resizeMessageBubble(input);}}if(!bubble.hidden && bubble.dataset.destination===destination){input.setCustomValidity(error);input.reportValidity();}else{const notice=$('timelineNotice');notice.textContent=error;notice.hidden=false;}}
  finally{delete input.dataset.sending;}
}
function openTimelineComposer(channelId=activeChannel,point=null,reply=null) {
  activeChannel=Number.isFinite(Number(channelId))?Number(channelId):activeChannel;
  if(point) {
    const bubble=$('timelineComposeBubble'),input=$('timelineComposeInput');
    if(!bubble.hidden)saveTimelineComposerDraft();
    bubble.dataset.destination=String(activeChannel);
    if(reply){bubble.dataset.replyKey=reply.draftKey;input.dataset.replyPrefix=reply.autoPrefix||'';}else{delete bubble.dataset.replyKey;delete input.dataset.replyPrefix;}
    input.placeholder=reply?'Reply…':'Message…';input.setAttribute('aria-label',reply?'Reply message':'Timeline message');
    styleTimelineComposer(activeChannel,bubble);
    bubble.hidden=false;
    input.value=reply?(timelineReplyDrafts.has(reply.draftKey)?timelineReplyDrafts.get(reply.draftKey):reply.text):(timelineComposerDrafts.get(bubble.dataset.destination)||'');input.setCustomValidity('');markTimelineComposerLength();resizeMessageBubble(input);
    bubble.style.left=`${Math.max(8,Math.min(window.innerWidth-(bubble.offsetWidth||300)-8,point.clientX+8))}px`;
    bubble.style.top=`${Math.max(8,Math.min(window.innerHeight-(bubble.offsetHeight||70)-8,point.clientY+8))}px`;
    input.focus();input.setSelectionRange(input.value.length,input.value.length);
    return;
  }
  $('timelineComposer').hidden=false;
  moveComposerTo($('timelineComposer'));
  syncComposer();
  $('draft').focus();
}
$('timelineComposeInput').addEventListener('input',e=>{saveTimelineComposerDraft();e.target.setCustomValidity('');markTimelineComposerLength();resizeMessageBubble(e.target);keepTimelineComposerVisible($('timelineComposeBubble'),window.innerHeight);});
$('timelineComposeInput').addEventListener('keydown',e=>{if(window.handleComposerShortcut)window.handleComposerShortcut(e,'compose',sendTimelineComposer,closeTimelineComposer);});
// The floating actions, message and reply boxes close when the user presses anywhere else or scrolls.
// Pointer-down (in the capture phase) is used rather than click: the timeline's own pointer
// handling captures and re-renders lanes, so a click there never reaches the document.
// Only user scrolling (wheel or a touch drag) closes them; live tracking scrolls the board itself.
function dismissFloatingBoxes(event,{scrolling=false}={}){
  const path=event.composedPath?.()||[],actions=$('messageActionsBubble'),composer=$('timelineComposeBubble');
  if(!actions.hidden&&!path.includes(actions)&&(scrolling||!path.includes(actionBubbleAnchor)))closeMessageActionsBubble();
  if(!composer.hidden&&!path.includes(composer)&&(scrolling||!path.includes(messageActionReply)))closeTimelineComposer();
}
document.addEventListener('pointerdown',e=>dismissFloatingBoxes(e),true);
for(const type of ['wheel','touchmove'])document.addEventListener(type,e=>dismissFloatingBoxes(e,{scrolling:true}),{capture:true,passive:true});
// When a tap happened, from the event rather than the clock: the first tap of a double tap can redraw the timeline,
// and on a slow device that redraw delays the second tap's handler past the double-tap window.
const tapTime=e=>e&&e.timeStamp>0?e.timeStamp:performance.now();
function handleTimelineBackgroundClick(lane,event) {
  const time=start+Math.max(0,Math.min(1,(event.clientX-lane.getBoundingClientRect().left)/lane.clientWidth))*span;
  setRulerPosition(time);
}
function previewTrackResize(state,lines) {
  const row=state.row,groupBar=state.kind==='group'?row.querySelector('.track-group-bar'):null,lane=groupBar||row.querySelector('.lane');
  const mobile=lastTrackMobile??window.matchMedia('(max-width:580px)').matches;
  const height=groupBar?trackHeightForLines(lines,mobile):focusedTrackKey?Math.max(trackHeightForLines(lines,mobile),$('board').clientHeight-($('board').querySelector('.row:first-child')?.offsetHeight||40)-2):trackHeightForLines(lines,mobile);
  if(groupBar){groupBar.style.height=groupBar.style.minHeight=`${height+2}px`;row.style.setProperty('--group-bar-height',groupBar.style.height);}
  else{row.style.height=`${height}px`;row.style.minHeight=`${height}px`;}
  lane.style.setProperty('--track-row-height',`${height}px`);
  const clips=[...lane.querySelectorAll('.clip')],stacks=clips.map(clip=>Number(clip.dataset.stack)||0);
  const stackCount=Math.max(0,...stacks)+1,clipInset=lines===1&&!focusedTrackKey?0:3,stackGap=messageStacking==='individual'?0:8;
  const overlay=clipInset===0&&messageStacking==='individual',clipHeight=timelineClipMaxHeight(height,clipInset,stackCount,stackGap,overlay);
  lane.style.setProperty('--track-clip-height',`${clipInset>0?Math.max(1,height-2*clipInset):clipHeight}px`);
  if(clipInset>0&&clips.some(clip=>clip.offsetHeight>0)){
    const heights=Array.from({length:stackCount},(_,stack)=>clips.reduce((n,clip,index)=>stacks[index]===stack?Math.max(n,clip.offsetHeight):n,0));
    let top=clipInset,scale=1;
    for(const h of heights){const offset=top-clipInset;if(offset>0)scale=Math.min(scale,Math.max(0,(height-2*clipInset-h)/offset));top+=h+stackGap;}
    const tops=[];top=clipInset;for(const h of heights){tops.push(clipInset+(top-clipInset)*scale);top+=h+stackGap;}
    clips.forEach((clip,index)=>{clip.style.height='';clip.style.top=`${tops[stacks[index]]}px`;});
  }else{
    const available=height-2*clipInset,step=clipHeight+stackGap;
    const scale=stackCount>1?Math.min(1,Math.max(0,(available-clipHeight)/((stackCount-1)*step))):1;
    clips.forEach((clip,index)=>{clip.style.height='';clip.style.top=`${clipInset+stacks[index]*step*scale}px`;});
  }
  const value=row.querySelector('.track-height-value');if(value)value.textContent=`${lines}L`;
  const decrease=row.querySelector('.track-height-decrease'),increase=row.querySelector('.track-height-increase');
  if(decrease){decrease.disabled=lines<=1;decrease.setAttribute('aria-label',`Decrease track height; currently ${lines} lines`);}
  if(increase){increase.disabled=false;increase.setAttribute('aria-label',`Increase track height; currently ${lines} lines`);}
  const handle=row.querySelector('.track-resize-edge');if(handle){handle.setAttribute('aria-valuenow',String(lines));handle.setAttribute('aria-valuetext',`${lines} lines`);}
  state.currentLines=lines;
}
// A touch hold opens the message actions or the composer: keep the browser's own long-press
// menu and text selection out of the way. A mouse right-click keeps the normal menu.
let boardPointerType='mouse';
board.addEventListener('pointerdown',e=>{boardPointerType=e.pointerType;},true);
board.addEventListener('contextmenu',e=>{if(boardPointerType!=='mouse' && e.target.closest?.('.lane,.track-group-bar,.clip,.track-reorder,.track-resize-edge') && !e.target.closest('input,textarea,select,a'))e.preventDefault();});
board.addEventListener('selectstart',e=>{const node=e.target?.nodeType===3?e.target.parentElement:e.target;if(node?.closest?.('.lane,.track-group-bar,.clip'))e.preventDefault();});
// Two-finger pinch on the timeline changes the time scale. The time under the fingers' midpoint
// stays under it, so a pinch can also pan; Live and Follow keep running and only the scale changes.
// Spreading or closing the fingers vertically instead changes the height of the track (or closed
// group) under them, a line at a time as the gap between the fingers grows or shrinks, like its
// resize edge. Which one a pinch does is decided by how the fingers first move, and then kept.
// A pinch replaces any one-finger drag, hold or tap that its first finger started.
const timelineTouches=new Map();let timelinePinch=null,cancellingPinchHolds=false;
const PINCH_AXIS_SLOP=12;
// 'height' when the fingers' vertical gap has changed more than their horizontal gap, 'time' for a
// horizontal pinch or a two-finger slide, or null while they have barely moved.
function timelinePinchAxis(pinch,{gapX,gapY,mid,midY}) {
  const spreadX=Math.abs(gapX-pinch.gapX),spreadY=Math.abs(gapY-pinch.gapY),slide=Math.hypot(mid-pinch.mid,midY-pinch.midY);
  if(Math.max(spreadX,spreadY,slide)<PINCH_AXIS_SLOP) return null;
  return pinch.height && spreadY>spreadX && spreadY>=PINCH_AXIS_SLOP ? 'height' : 'time';
}
// What a vertical pinch on this row resizes: a track, or a closed group's bar (an open group's bar is always one line).
function pinchHeightTarget(row) {
  if(row?.dataset.trackGroupRow) {
    const groupId=row.dataset.trackGroupRow,group=trackGroupById(groupId);
    if(!group || !row.classList.contains('collapsed')) return null;
    const lines=trackGroupHeightLines(group);
    return {row,kind:'group',groupId,startLines:lines,currentLines:lines};
  }
  const [kind,rawId]=String(row?.dataset.trackKey||'').split(':');
  if(!['channel','dm','room'].includes(kind)) return null;
  const lines=getTrackHeightLines(kind,Number(rawId));
  return {row,kind,trackId:Number(rawId),startLines:lines,currentLines:lines};
}
function pinchTimeScale(pinch,distance,midX) {
  const next=Math.max(MIN_TIME_SPAN,Math.min(MAX_TIME_SPAN,pinch.span*pinch.distance/Math.max(1,distance)));
  const fraction=Math.max(0,Math.min(1,(midX-pinch.laneLeft)/pinch.width));
  return {span:next,fraction,start:pinch.anchor-next*fraction};
}
function timelinePinchGeometry() {
  const [a,b]=[...timelineTouches.values()];
  return {distance:Math.hypot(b.x-a.x,b.y-a.y),mid:(a.x+b.x)/2,midY:(a.y+b.y)/2,gapX:Math.abs(b.x-a.x),gapY:Math.abs(b.y-a.y)};
}
function cancelDragForPinch() {
  if(!drag) return;
  if(drag.holdTimer) clearTimeout(drag.holdTimer);
  if(drag.renderFrame) cancelAnimationFrame(drag.renderFrame);
  drag=undefined;board.classList.remove('dragging','cue-dragging');
}
board.addEventListener('pointerdown',e=>{
  if(e.pointerType!=='touch') return;
  const lane=e.target.closest?.(timelineLanes);
  if(!lane) return;
  // A primary touch means no other finger is down. Forget any finger whose lift never reached the
  // board (some browsers drop it when a dialog opens over the finger), or this touch would pinch.
  if(e.isPrimary) {
    if(timelinePinch?.frame) cancelAnimationFrame(timelinePinch.frame);
    timelineTouches.clear();timelinePinch=null;
  }
  timelineTouches.set(e.pointerId,{x:e.clientX,y:e.clientY,target:e.target});
  if(timelineTouches.size!==2 || timelinePinch || reorderDrag || trackResize) return;
  e.preventDefault();e.stopPropagation();
  cancelDragForPinch();
  // The first finger may have started a message hold: cancel it like a lifted finger would.
  const rect=lane.getBoundingClientRect(),width=lane.clientWidth||rect.width,{distance,mid,midY,gapX,gapY}=timelinePinchGeometry();
  if(!width) {timelinePinch=null;return;}
  // The row between the fingers is the one a vertical pinch resizes; the fingers may rest on the rows either side.
  const rows='.row[data-track-key],.row[data-track-group-row]',height=pinchHeightTarget(document.elementFromPoint(mid,midY)?.closest?.(rows)||lane.closest(rows));
  timelinePinch={distance:Math.max(1,distance),span,laneLeft:rect.left,width,anchor:start+(mid-rect.left)/width*span,frame:0,moved:false,axis:null,mid,midY,gapX,gapY,height};
  board.setPointerCapture(e.pointerId);
  // The first finger may have started a message hold: cancel it like a lifted finger would.
  cancellingPinchHolds=true;
  try {for(const [id,touch] of timelineTouches) if(id!==e.pointerId) touch.target?.closest?.('.clip')?.dispatchEvent(new PointerEvent('pointercancel',{pointerId:id,pointerType:'touch'}));}
  finally {cancellingPinchHolds=false;}
},true);
board.addEventListener('pointermove',e=>{
  const touch=timelineTouches.get(e.pointerId);
  if(!touch) return;
  touch.x=e.clientX;touch.y=e.clientY;
  if(!timelinePinch || timelineTouches.size<2) return;
  e.preventDefault();e.stopPropagation();
  const geometry=timelinePinchGeometry();
  timelinePinch.axis||=timelinePinchAxis(timelinePinch,geometry);
  if(!timelinePinch.axis) return;
  timelinePinch.moved=true;
  if(timelinePinch.axis==='height') {
    const state=timelinePinch.height,mobile=lastTrackMobile??window.matchMedia('(max-width:580px)').matches;
    const lines=trackHeightFromDrag(state.startLines,geometry.gapY-timelinePinch.gapY,trackHeightForLines(1,mobile));
    if(lines!==state.currentLines) previewTrackResize(state,lines);
    return;
  }
  const next=pinchTimeScale(timelinePinch,geometry.distance,geometry.mid);
  if(liveTrack || followLive) zoom(next.span,next.fraction);
  else {span=next.span;start=next.start;}
  if(!timelinePinch.frame) {
    const state=timelinePinch;
    state.frame=requestAnimationFrame(()=>{state.frame=0;timeline();});
  }
},true);
function endTimelineTouch(e) {
  if(cancellingPinchHolds) return;
  if(!timelineTouches.delete(e.pointerId) || !timelinePinch) return;
  // The fingers lift one at a time: a click from either finger belongs to the pinch.
  board.suppressHoldClickUntil=performance.now()+600;
  if(timelineTouches.size>=2) return;
  const state=timelinePinch;timelinePinch=null;
  if(state.frame) cancelAnimationFrame(state.frame);
  if(state.axis==='height') {
    const resized=state.height;
    if(resized.currentLines===resized.startLines) return;
    if(e.type!=='pointerup') timeline();
    else if(resized.kind==='group') setTrackGroupHeight(resized.groupId,resized.currentLines);
    else setTrackHeight(resized.kind,resized.trackId,resized.currentLines);
    return;
  }
  if(state.moved) timeline();
}
for(const type of ['pointerup','pointercancel']) board.addEventListener(type,endTimelineTouch,true);
// Keep the browser from scrolling the board while two fingers pinch the timeline.
board.addEventListener('touchmove',e=>{if(timelinePinch && e.touches.length>1 && e.cancelable)e.preventDefault();},{passive:false});
// Safari reports trackpad pinches as gesture events rather than ctrl+wheel.
let gestureScale=1;
board.addEventListener('gesturestart',e=>{if(!e.target.closest?.(timelineLanes))return;e.preventDefault();gestureScale=1;});
board.addEventListener('gesturechange',e=>{
  const lane=e.target.closest?.(timelineLanes);
  if(!lane || !(e.scale>0)) return;
  e.preventDefault();
  const r=lane.getBoundingClientRect();
  zoom(span*gestureScale/e.scale,Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)));
  gestureScale=e.scale;timeline();
});
board.addEventListener('pointerdown', e => {
  const resize=e.target.closest('.track-resize-edge');
  if(resize && (e.button===0||e.pointerType==='touch') && !trackResize && !reorderDrag) {
    const groupRowEl=resize.closest('.row[data-track-group-row]');
    if(groupRowEl) {
      const groupId=groupRowEl.dataset.trackGroupRow,startLines=trackGroupHeightLines(trackGroupById(groupId));
      e.preventDefault();e.stopPropagation();
      trackResize={id:e.pointerId,row:groupRowEl,handle:resize,kind:'group',groupId,startY:e.clientY,startLines,currentLines:startLines};
      board.setPointerCapture(e.pointerId);return;
    }
    const row=resize.closest('.row[data-track-key]');
    if(!row)return;
    const [kind,rawId]=row.dataset.trackKey.split(':');
    e.preventDefault();e.stopPropagation();
    const [trackKind,trackId]=[kind,Number(rawId)],startLines=getTrackHeightLines(kind,Number(rawId));
    trackResize={id:e.pointerId,row,handle:resize,kind:trackKind,trackId,startY:e.clientY,startLines,currentLines:startLines};
    board.setPointerCapture(e.pointerId);return;
  }
  const handle=e.target.closest('.track-reorder');
  if(handle && e.button===0 && !reorderDrag) {
    const row=handle.closest('.row[data-track-key],.row[data-track-group-row]');
    if(!row) return;
    e.preventDefault();
    reorderDrag={id:e.pointerId,row,handle,startY:e.clientY,initial:timelineDomTrackOrder(board),elements:row.dataset.trackGroupRow?reorderBlockElements(board,row):[row],moved:false};
    board.setPointerCapture(e.pointerId);return;
  }
  const lane = e.target.closest(timelineLanes);
  if (!lane || e.target.closest('button') || e.button !== 0 || drag || reorderDrag || trackResize) return;
  if(isCueGrab(lane,e)) {
    e.preventDefault();
    const rect=lane.getBoundingClientRect();
    if(playbackRunning) pausePlayback();
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,start,width:lane.clientWidth,laneLeft:rect.left,lane,moved:false,cue:true};
    board.classList.add('cue-dragging');
    board.setPointerCapture(e.pointerId);return;
  }
  const rect=lane.getBoundingClientRect(), markerRight=parseFloat(getComputedStyle(lane).getPropertyValue('--live-marker-right')) || parseFloat(getComputedStyle(board).getPropertyValue('--live-edge-gap')), markerX=rect.right-markerRight;
  if(liveTrack && Math.abs(e.clientX-markerX)<=12) {
    e.preventDefault();
    liveLastSecond=-1;
    drag={id:e.pointerId,x:e.clientX,start,width:lane.clientWidth,laneLeft:rect.left,channel:lane.dataset.channel,moved:false,liveMarker:true};
    board.setPointerCapture(e.pointerId);return;
  }
  drag = {id:e.pointerId, x:e.clientX, y:e.clientY, start, width:lane.clientWidth, laneLeft:rect.left, lane, channel:lane.dataset.channel, trackKey:lane.closest('.row[data-track-key]')?.dataset.trackKey, hasClip:!!e.target.closest('.clip'), moved:false};
  if(drag.channel!==undefined && drag.trackKey && !drag.hasClip) {
    const state=drag, point={clientX:e.clientX,clientY:e.clientY};
    state.holdTimer=setTimeout(()=>{
      state.holdTimer=0;
      if(drag!==state)return;
      state.held=true;
      if(trackTapTimer){clearTimeout(trackTapTimer);trackTapTimer=0;}
      lastTrackTap=null;
      window.getSelection?.()?.removeAllRanges();
      openTimelineComposer(state.channel,point);
    },550);
  }
  board.setPointerCapture(e.pointerId);
});
board.addEventListener('pointermove', e => {
  if(trackResize?.id===e.pointerId) {
    e.preventDefault();
    const mobile=lastTrackMobile??window.matchMedia('(max-width:580px)').matches;
    const next=trackHeightFromDrag(trackResize.startLines,e.clientY-trackResize.startY,trackHeightForLines(1,mobile));
    if(next!==trackResize.currentLines)previewTrackResize(trackResize,next);
    return;
  }
  if(reorderDrag?.id===e.pointerId) {
    if(!reorderDrag.moved && Math.abs(e.clientY-reorderDrag.startY)<5) return;
    reorderDrag.moved=true;
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.row[data-track-key],.row[data-track-group-row]');
    if(!target || reorderDrag.elements.includes(target)) return;
    const memberGroup=reorderDrag.row.dataset.trackGroup;
    if(memberGroup) {
      // Grouped tracks reorder only among their own group's tracks.
      if(target.dataset.trackGroup!==memberGroup) return;
      const rect=target.getBoundingClientRect();
      if(e.clientY<rect.top+rect.height/2) {
        if(reorderDrag.row.nextElementSibling!==target) board.insertBefore(reorderDrag.row,target);
      } else {
        const after=target.nextElementSibling;
        if(after!==reorderDrag.row) board.insertBefore(reorderDrag.row,after);
      }
      return;
    }
    // Ungrouped tracks and whole groups move past an ungrouped track or a whole group block.
    const block=reorderBlockElements(board,target),first=block[0],last=block[block.length-1];
    if(block.some(el=>reorderDrag.elements.includes(el))) return;
    const top=first.getBoundingClientRect().top,bottom=last.getBoundingClientRect().bottom;
    const before=e.clientY<(top+bottom)/2?first:last.nextElementSibling;
    if(before===reorderDrag.elements[0]) return;
    for(const el of reorderDrag.elements) board.insertBefore(el,before);
    return;
  }
  if(drag?.id===e.pointerId && drag.cue) {
    e.preventDefault();
    if(!drag.moved && Math.abs(e.clientX-drag.x)<3) return;
    drag.moved=true;
    cueTime=cueTimeAtPointer(drag,e);cueMessageKey=null;playheadTime=cueTime;
    updatePlaybackMarkers();
    return;
  }
  if(drag?.id!==e.pointerId) {
    if(!drag && !reorderDrag && !trackResize && e.pointerType==='mouse') board.classList[isCueGrab(e.target.closest?.(timelineLanes),e)?'add':'remove']('cue-hover');
    return;
  }
  const delta = e.clientX - drag.x;
  if(drag.holdTimer && Math.hypot(delta,e.clientY-drag.y)>=5){clearTimeout(drag.holdTimer);drag.holdTimer=0;}
  if(drag.held)return;
  if (!drag.moved && Math.abs(delta) < 5) return;
  drag.moved = true;
  if(drag.liveMarker) {
    liveMarkerFraction=Math.max(.05,Math.min(1,(e.clientX-drag.laneLeft)/drag.width));
    updateLiveFrame();
    return;
  }
  // In live mode the view is pinned to now, so dragging the timeline moves the now point with the
  // time under the pointer instead of panning.
  if(liveTrack) {
    drag.liveFraction??=liveMarkerFraction;
    liveMarkerFraction=Math.max(.05,Math.min(1,drag.liveFraction+delta/drag.width));
    updateLiveFrame();
    return;
  }
  if(followLive)setFollow(false);
  board.classList.add('dragging');
  start = drag.start - delta * span / drag.width;
  if(!drag.renderFrame) {
    const state=drag;
    state.renderFrame=requestAnimationFrame(()=>{state.renderFrame=0;timeline('pan');});
  }
});
// The cue point can be grabbed in the time ruler: on its handle, or within a few pixels of its line.
function isRulerLane(lane){const row=lane?.parentElement;return !!row && row.parentElement===board && row===board.firstElementChild;}
function isCueGrab(lane,event) {
  if(!isRulerLane(lane) || !Number.isFinite(cueTime) || liveTrack) return false;
  if(event.target?.closest?.('.cue-handle')) return true;
  const rect=lane.getBoundingClientRect(),x=rect.left+(cueTime-start)/span*lane.clientWidth;
  return Math.abs(event.clientX-x)<=(event.pointerType==='touch'?16:8);
}
function cueTimeAtPointer(state,event){return start+Math.max(0,Math.min(1,(event.clientX-state.laneLeft)/state.width))*span;}
// The rows of the unit a row belongs to: an ungrouped track alone, or a group bar and its tracks.
function reorderBlockElements(board,row) {
  const group=row.dataset.trackGroupRow||row.dataset.trackGroup;
  if(!group) return [row];
  const header=board.querySelector(`.row[data-track-group-row="${group}"]`);
  if(!header) return [row];
  const rows=[header];
  for(let next=header.nextElementSibling;next?.dataset?.trackGroup===group;next=next.nextElementSibling) rows.push(next);
  return rows;
}
// Track keys in on-screen order, with a collapsed group's tracks at its bar.
function timelineDomTrackOrder(board) {
  const keys=[];
  for(const row of board.children) {
    if(row.dataset?.trackKey) keys.push(row.dataset.trackKey);
    else if(row.dataset?.trackGroupRow && row.classList.contains('collapsed') && row.dataset.groupKeys) keys.push(...row.dataset.groupKeys.split(' '));
  }
  return keys;
}
function endDrag(e) {
  if(trackResize?.id===e.pointerId) {
    const state=trackResize;trackResize=undefined;
    if(e.type==='pointerup' && state.currentLines!==state.startLines && state.kind==='group') {
      setTrackGroupHeight(state.groupId,state.currentLines);
      $('board').querySelector(`.row[data-track-group-row="${state.groupId}"] .track-resize-edge`)?.focus({preventScroll:true});
    } else if(e.type==='pointerup' && state.currentLines!==state.startLines) {
      setTrackHeight(state.kind,state.trackId,state.currentLines);
      $('board').querySelector(`.row[data-track-key="${state.row.dataset.trackKey}"] .track-resize-edge`)?.focus({preventScroll:true});
    } else if(e.type!=='pointerup' && state.currentLines!==state.startLines) timeline();
    return;
  }
  if(reorderDrag?.id===e.pointerId) {
    const state=reorderDrag;reorderDrag=undefined;board.classList.remove('reordering');
    const current=timelineDomTrackOrder(board);
    if(e.type==='pointerup' && JSON.stringify(current)!==JSON.stringify(state.initial)) {
      trackOrder=mergeVisibleTrackOrder(trackOrder,state.initial,current);persistTrackOrder();timeline();
      board.querySelector(`[data-reorder-key="${state.handle.dataset.reorderKey}"]`)?.focus({preventScroll:true});
    } else if(e.type!=='pointerup' && JSON.stringify(current)!==JSON.stringify(state.initial)) timeline();
    return;
  }
  if (drag?.id !== e.pointerId) return;
  if(drag.cue) {
    const state=drag;drag=undefined;board.classList.remove('cue-dragging');
    // A plain tap on the handle sets the cue where it was pressed, like any other ruler click.
    if(e.type==='pointerup') setRulerPosition(cueTimeAtPointer(state,e));
    else timeline();
    return;
  }
  if(drag.holdTimer){clearTimeout(drag.holdTimer);drag.holdTimer=0;}
  if(drag.held){
    if(e.type==='pointerup')board.suppressHoldClickUntil=performance.now()+1000;
    drag=undefined;board.classList.remove('dragging');return;
  }
  if(drag.renderFrame) {
    cancelAnimationFrame(drag.renderFrame);
    drag.renderFrame=0;
    timeline('pan');
  }
  // Live frames only move the bubbles already drawn; redraw so ones the drag brought into view appear.
  if(liveTrack && drag.moved) timeline();
  if (e.type === 'pointerup' && !drag.moved && !drag.liveMarker) {
    // A group bar answers taps as a track's lane does: one selects it, two on empty space focus it (three focus at
    // once). Only the lanes that are neither, such as the ruler, move the cue. Taps are timed here: touch
    // browsers do not count them.
    const groupId=drag.channel===undefined && drag.lane?.classList.contains('track-group-bar') ? drag.lane.closest('.row[data-track-group-row]')?.dataset.trackGroupRow : undefined;
    if(drag.channel!==undefined || groupId) {
      const tap={key:groupId?`group:${groupId}`:drag.trackKey,x:e.clientX,y:e.clientY,time:tapTime(e)};
      const same=lastTrackTap && tap.key && lastTrackTap.key===tap.key && tap.time-lastTrackTap.time<500 && Math.hypot(tap.x-lastTrackTap.x,tap.y-lastTrackTap.y)<20;
      if(!same && trackTapTimer){clearTimeout(trackTapTimer);trackTapTimer=0;}
      tap.count=same?lastTrackTap.count+1:1;
      lastTrackTap=tap.count===3?null:tap;
      if(trackClickAction==='compose' && drag.channel!==undefined && !drag.hasClip) {
        // Settings can make a click on an empty part of a track write to it: once for the floating text bubble at
        // that point, twice for the large one. The single click waits to see whether a second one follows.
        const channelId=Number(drag.channel),point={clientX:e.clientX,clientY:e.clientY};
        if(trackTapTimer){clearTimeout(trackTapTimer);trackTapTimer=0;}
        if(tap.count>=2){lastTrackTap=null;openMessageZoomCompose(channelId);zoomOpenedByPress=true;}
        else {
          selectTrack(channelId);
          trackTapTimer=setTimeout(()=>{trackTapTimer=0;openTimelineComposer(channelId,point);},300);
        }
      } else if(tap.count===3) {
        if(trackTapTimer){clearTimeout(trackTapTimer);trackTapTimer=0;}
        const key=tap.key; drag=undefined; toggleTrackFocus(key);
      } else {
        if(tap.count===2 && !drag.hasClip){
          const key=tap.key;
          trackTapTimer=setTimeout(()=>{trackTapTimer=0;lastTrackTap=null;toggleTrackFocus(key);},500);
        }
        if(groupId)selectTrackGroup(groupId);else selectTrack(Number(drag.channel));
      }
    }
    else {
      handleTimelineBackgroundClick(drag.lane,e);
    }
  }
  drag = undefined;
  board.classList.remove('dragging');
}
for (const type of ['pointerup','pointercancel','lostpointercapture']) board.addEventListener(type,endDrag);
board.addEventListener('scroll',()=>{if(drag?.holdTimer){clearTimeout(drag.holdTimer);drag.holdTimer=0;}},true);
board.addEventListener('click',e=>{if(board.suppressHoldClickUntil && performance.now()<=board.suppressHoldClickUntil){board.suppressHoldClickUntil=0;e.preventDefault();e.stopPropagation();}},true);
$('exitTrackFocus').onclick=()=>{if(focusedTrackKey) toggleTrackFocus(focusedTrackKey);};
if(document.fonts){document.fonts.addEventListener?.('loadingdone',scheduleAutoEmojiRefit);document.fonts.ready?.then(scheduleAutoEmojiRefit,()=>{});}
window.addEventListener('resize',()=>{
  if(focusedTrackKey || (mode==='timeline' && window.matchMedia('(max-width:580px)').matches!==lastTrackMobile)) timeline();
  else if(mode==='timeline') {const ruler=$('board').querySelector('.row:first-child .lane');if(ruler) renderRulerTicks(ruler);syncCollapseControlPlacement();scheduleAutoEmojiRefit();}
  if(!liveTrack && !Number.isFinite(playheadTime)) updateTimeReadout();
});
function keyboardTargetIsTextEntry(target) {
  return target instanceof HTMLElement && (target.matches('input,textarea,select,[contenteditable="true"]') || target.closest('input,textarea,select,[contenteditable="true"]'));
}
document.addEventListener('keydown',e=>{
  if($('messageZoomDialog').open) return;
  if(e.repeat || keyboardTargetIsTextEntry(e.target)) return;
  if(mode==='timeline' && window.handleTimelineShortcut && window.handleTimelineShortcut(e)) return;
  if(e.key==='Escape' && !e.defaultPrevented && !$('messageActionsBubble').hidden){closeMessageActionsBubble();e.preventDefault();return;}
  if(e.key==='Escape' && !e.defaultPrevented && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && exitFullscreenFromKeyboard()) e.preventDefault();
});
view(startView(location.search,localStorage));
// Drop ?view= from the address once used, so a later refresh returns to whichever view is in use then.
if(new URLSearchParams(location.search).has('view')){const params=new URLSearchParams(location.search);params.delete('view');const rest=params.toString();try{history.replaceState(null,'',location.pathname+(rest?`?${rest}`:'')+location.hash);}catch{}}

async function action(op, fields={}) {
  const response = await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,...fields})});
  const result = await response.json(); if (!response.ok) {const err=Error(result.error);err.serverRejected=true;throw err;} return result;
}
let signature = '', refreshing = false;
// The server answers 304 when the state is unchanged since the last poll, so keep that state
// (and its signature) instead of downloading, parsing and re-serialising it every 1.5 s.
let stateETag = null, lastState = null, lastStateSignature = '';
// A state request can stall without ever failing, for example on a connection left half-open
// by laptop sleep or a Wi-Fi change. Because only one refresh runs at a time, one stalled
// request would stop every later poll and leave the page in demo mode, so give up and retry.
const STATE_REQUEST_TIMEOUT_MS = 8000;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), STATE_REQUEST_TIMEOUT_MS);
  try {
    let state, next;
    try {
      const response = await fetch('/api/state',{cache:'no-store',signal:abort.signal,...(stateETag && lastState ? {headers:{'If-None-Match':stateETag}} : {})});
      if (response.status===304 && lastState) { state=lastState; next=lastStateSignature; }
      else {
        if (!response.ok) throw Error('Radio server unavailable');
        state = await response.json();
        next=JSON.stringify([state.channels,state.contacts]);
        lastState=state; lastStateSignature=next; stateETag=response.headers?.get?.('ETag') || null;
      }
    } catch(err) { throw abort.signal.aborted ? Error('Radio server not responding; retrying') : err; }
    finally { clearTimeout(timer); }
    if (!live) { live=true; latest=Math.floor(Date.now()/1000); start=latest-span*.82; selected=null; closeMessageZoom(); drafts.fill(''); refreshServerProfiles(); }
    $('liveToggle').disabled=!live;
    const channelNotice=state.connection==='Connected' && state.channelSyncReady===false ? ' · verifying channels; message sync paused' : '';
    setConnectionIndicator(state.connection+channelNotice, state.connection==='Connected' && !channelNotice, channelNotice ? 'Waiting for radio channel verification; retrying automatically before fetching messages.' : '');
    $('connectionDetail').textContent=state.connection+channelNotice;
    renderConnectionNow(state);
    $('forget').hidden=!state.remembered;
    radioReady=state.connection==='Connected' && !!state.radio;
    if(state.limits) byteLimits={...byteLimits,...state.limits}; else if(Number.isFinite(state.limit)) byteLimits.channel=state.limit;
    $('radioSettings').hidden=!radioReady;
    $('deviceSettings').hidden=!radioReady;
    for(const tab of $('radioTabs').querySelectorAll('[data-settings-tab]')) tab.disabled=!radioReady && hardwareSettingsPage(tab.dataset.settingsTab);
    if(!radioReady && hardwareSettingsPage($('radio').dataset.page)) selectSettingsPage('connection');
    if (state.radio) {
      const r=state.radio;
      $('rf').textContent=`${r.frequency/1000} MHz · ${r.bandwidth/1000} kHz · SF${r.sf} · CR ${r.cr} · ${r.power} dBm`;
      for (const [id,v] of Object.entries({nodeName:r.name,frequency:r.frequency/1000,bandwidth:r.bandwidth/1000,sf:r.sf,cr:r.cr,power:r.power,lat:r.lat,lon:r.lon})) {
        const input=$(id); if (document.activeElement!==input && !input.dataset.edited) input.value=v;
      }
      $('power').max=r.maxPower;
      $('repeatRow').hidden=r.repeat===null;
      if (!$('repeat').dataset.edited) $('repeat').checked=!!r.repeat;
      $('clockValue').textContent=r.clock ? new Date(r.clock*1000).toLocaleString() : '';
    }
    $('composer').querySelector('button').textContent='Send';
    $('draft').placeholder='Type a message…';
    syncByteNotice();
    if (next!==signature) {
      const prior=selected, priorZoom=zoomMessage;
      channels.length=0;
      channelPreferenceIds.clear();channelSlots.clear();
      state.channels.forEach(ch=>{if(Number.isInteger(ch.slot))channelSlots.set(ch.id,ch.slot);channels[ch.id]=ch.confirmed===false?`${ch.name} (cached; unverified)`:ch.name;if(ch.confirmed!==false && ch.preferenceId)channelPreferenceIds.set(ch.id,ch.preferenceId);});
      contacts.clear();contactPreferenceIds.clear(); (state.contacts||[]).forEach(c=>{contacts.set(c.id,c);if(c.preferenceId)contactPreferenceIds.set(c.id,c.preferenceId);});
      data=[...state.channels,...contacts.values()].flatMap(ch=>ch.messages).sort((a,b)=>a[1]-b[1] || a[4]-b[4]);
      if (prior) selected=data.find(m=>m[0]===prior[0] && m[4]===prior[4]) || null;
      // The enlarged message follows its refreshed copy; a reply being typed is left alone.
      if (priorZoom) {
        const refreshedZoom=data.find(m=>m[0]===priorZoom[0] && m[4]===priorZoom[4]);
        if(refreshedZoom) {zoomMessage=refreshedZoom;if(!zoomReplying)renderMessageZoom();} else if(!zoomReplying) closeMessageZoom();
      }
      initialiseChatReadMarks();
      restoreLastChat();
      if (!title(activeChannel)) activeChannel=state.channels[0]?.id ?? contacts.keys().next().value ?? 0;
      view(mode);
      signature=next;
    } else syncComposer();
    processChannelNotifications(state);
  } catch(err) { channelAudioDetector.reset();radioReady=false; syncComposer(); setConnectionIndicator(err.message,false); $('connectionDetail').textContent=err.message; renderConnectionNow(null); }
  finally { refreshing=false; }
}
async function devices() {
  const response=await fetch('/api/devices'); if (!response.ok) return;
  const list=await response.json(), kind=$('transport').value, select=$('devices'), current=select.value;
  const rows=kind==='ble'?(list.ble||[]):list.serial;
  const known=connectionFormDevice?.kind===kind?connectionFormDevice:null;
  const options=known && !rows.some(([id])=>id===known.endpoint)?[...rows,[known.endpoint,`${known.name||known.endpoint} (${known.note})`]]:rows;
  select.replaceChildren(...options.map(([id,name])=>{const o=element('option',name||id);o.value=id;return o;}));
  if (known && !current) select.value=known.endpoint;
  else if (options.some(([id])=>id===current)) select.value=current;
  if(kind==='ble' && list.scanError) $('radioError').textContent=list.scanError;
}
// Settings → Connection opens with what the service is connected to: the companion, how it is reached, its hardware,
// radio and battery while connected, and otherwise why it is not and whether it will reconnect by itself.
const LINK_KINDS={tcp:'Wi-Fi (TCP)',serial:'USB serial',ble:'Bluetooth LE'};
function linkRoute(t){return t?`${LINK_KINDS[t.kind]||t.kind} · ${t.kind==='ble'&&t.name?`${t.name} (${t.endpoint})`:t.endpoint}`:'';}
function linkName(t){return t?(t.kind==='ble'&&t.name)||t.endpoint:'';}
function linkDuration(seconds){
  const s=Math.max(0,Math.floor(seconds)),d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);
  return d?`${d} d ${h} h`:h?`${h} h ${m} min`:m?`${m} min`:`${s} s`;
}
const sameLink=(a,b)=>!!a&&!!b&&a.kind===b.kind&&a.endpoint===b.endpoint;
// Rows of [label, value, class]: only what is known.
function linkDetails(link,radio,now=Date.now()/1000){
  const rows=[];if(link.status!=='Connected')return rows;
  if(link.node)rows.push(['Public key',`${link.node.key.slice(0,16)}…`,'key',link.node.key]);
  if(link.device){
    if(link.device.model)rows.push(['Hardware',link.device.model]);
    rows.push(['Firmware',[link.device.version,link.device.build&&`built ${link.device.build}`,`protocol ${link.device.protocol}`].filter(Boolean).join(' · ')]);
  }
  if(radio&&radio.frequency)rows.push(['Radio',`${(radio.frequency/1000).toFixed(3)} MHz · ${radio.bandwidth/1000} kHz · SF${radio.sf} · CR${radio.cr} · ${radio.power} dBm`]);
  if(link.battery){const b=link.battery;rows.push(['Battery',`${(b.mv/1000).toFixed(2)} V${b.totalKb?` · storage ${b.usedKb} of ${b.totalKb} KB used`:''}`]);}
  if(link.since)rows.push(['Connected for',linkDuration(now-link.since)]);
  return rows;
}
function linkSummary(link){
  const target=link.target,saved=link.saved;
  if(link.status==='Connected')return {title:`Connected to ${link.node?.name||linkName(target)||'a companion'}`,route:linkRoute(target),
    note:sameLink(target,saved)?'Saved: this service reconnects to it when it starts or the link drops.':'Not saved yet: it is saved once the companion has answered.'};
  if(link.status==='Connecting')return {title:`Connecting to ${linkName(target)||'a companion'}…`,route:[linkRoute(target),link.detail].filter(Boolean).join(' · '),note:''};
  const why=link.lastError?`The last connection closed: ${link.lastError}.`:'';
  const next=saved?(link.autoReconnect?`Reconnecting to the saved companion (${linkName(saved)}) automatically every 10 seconds.`:`Saved companion: ${linkName(saved)}. Automatic reconnection is off until you press Connect.`):'No companion is saved. Choose one below and press Connect.';
  return {title:'Not connected',route:target?`Last companion: ${linkRoute(target)}`:'',note:[why,next].filter(Boolean).join(' ')};
}
function renderConnectionNow(state){
  const box=$('connectionNow');if(!box)return;
  if(!state){box.dataset.status='Unavailable';$('connectionNowTitle').textContent='The Farscape service is not responding';$('connectionNowRoute').textContent='';$('connectionNowDetails').replaceChildren();$('connectionNowNote').textContent='Check that the service is running; this page retries every few seconds.';return;}
  const link=state.link||{status:state.connection};const summary=linkSummary(link);
  box.dataset.status=link.status;$('connectionNowTitle').textContent=summary.title;$('connectionNowRoute').textContent=summary.route;$('connectionNowNote').textContent=summary.note;
  $('connectionNowDetails').replaceChildren(...linkDetails(link,state.radio).flatMap(([label,value,cls,title])=>{const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;if(cls)dd.className=cls;if(title)dd.title=title;return [dt,dd];}));
}
// Opening settings shows the current (or last) companion in the connect form too.
function prefillConnectionForm(link){
  const t=link?.target||link?.saved;if(!t||!LINK_KINDS[t.kind])return;
  $('transport').value=t.kind;
  if(t.kind==='tcp'){$('endpoint').value=t.endpoint;return;}
  connectionFormDevice={...t,note:link.status==='Connected'&&link.target?'in use':'last used'};
  if([...$('devices').options].some(o=>o.value===t.endpoint))$('devices').value=t.endpoint;
}
// The serial port or Bluetooth device in use, kept in the device list even when a scan does not report it.
let connectionFormDevice=null;
function transport() {
  const type=$('transport').value;
  $('endpointLabel').hidden=type!=='tcp'; $('devices').hidden=type==='tcp'; $('pinLabel').hidden=$('scan').hidden=type!=='ble';
  if (type!=='tcp') devices().catch(()=>{});
}
// Updates controller
let updateBusy=false, updateAvailable=false, updateRestarting=false;
let updateLastStatus=null, updateStarting=null;
const updateStatusKey=data=>JSON.stringify([data.state,data.message,data.installed,data.latest,data.available]);
async function updatePoll() {
  if(updateBusy)return;
  updateBusy=true;
  try {
    const response=await fetch('/api/update',{cache:'no-store'});
    if(!response.ok)throw Error(response.status===404?'Updates are not supported by this service':`Update status unavailable (HTTP ${response.status})`);
    const data=await response.json();
    const busy=['checking','installing','updating','restarting'].includes(String(data.state).toLowerCase());
    const key=updateStatusKey(data);
    // The detached worker may not have written its first status when POST returns.
    if(updateStarting && !busy && Date.now()<updateStarting.deadline &&
       (updateStarting.previous===null || key===updateStarting.previous)) return;
    updateStarting=null;updateLastStatus=key;
    updateAvailable=data.available===true;
    updateRestarting=busy && ['installing','updating','restarting'].includes(String(data.state).toLowerCase());
    $('updateInstalled').textContent=data.installed || 'Unknown';
    $('updateLatest').textContent=data.latest || 'Unknown';
    $('updateStatus').textContent=[data.state,data.message].filter(Boolean).join(': ') || 'Update status unavailable';
    $('updateCheck').disabled=busy;
    $('updateInstall').disabled=busy || !updateAvailable;
    renderUpdateChanges(data);
  } catch(error) {
    updateAvailable=false;
    $('updateCheck').disabled=!!updateStarting && Date.now()<updateStarting.deadline;$('updateInstall').disabled=true;
    $('updateStatus').textContent=updateRestarting?'Service restarting or unavailable; reconnecting automatically…':`Update status unavailable: ${error.message || error}`;
  } finally { updateBusy=false; }
}
// The changelog entries the update worker found between the installed version and the newest one. Before installing
// they are what the update brings; after, what it brought, until the next check finds nothing new.
function renderUpdateChanges(data){
  const sections=Array.isArray(data.changes)?data.changes.filter(s=>s && typeof s.title==='string' && Array.isArray(s.items) && s.items.length):[];
  $('updateChanges').hidden=!sections.length;
  if(!sections.length){$('updateChangesList').replaceChildren();return;}
  const installedNow=data.changesFrom && data.installed && data.changesFrom!==data.installed;
  $('updateChangesTitle').textContent=installedNow?'What changed in the update you installed':'What’s new since your version';
  $('updateChangesList').replaceChildren(...sections.flatMap(section=>{
    const heading=document.createElement('h4'),list=document.createElement('ul');
    heading.textContent=section.title;
    for(const item of section.items){const li=document.createElement('li');li.textContent=String(item);list.append(li);}
    return [heading,list];
  }));
}
async function updateAction(op) {
  if(updateBusy)return;
  if(op==='install-update' && (!updateAvailable || !confirm('Install this update? The service will restart and connections will be interrupted. Existing user data is preserved.')))return;
  updateBusy=true;$('updateCheck').disabled=true;$('updateInstall').disabled=true;
  if(op==='install-update')updateRestarting=true;
  $('updateStatus').textContent=op==='install-update'?'Starting installation; the service may restart…':'Checking for updates…';
  try {
    const response=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error || result.message || `HTTP ${response.status}`);
  } catch(error) {
    updateRestarting=false;updateAvailable=false;$('updateCheck').disabled=false;
    $('updateStatus').textContent=`Update request failed: ${error.message || error}`;
    updateBusy=false;return;
  }
  updateStarting={previous:updateLastStatus,deadline:Date.now()+10000};
  updateBusy=false;await updatePoll();
}
$('updateCheck').onclick=()=>updateAction('check-update');
$('updateInstall').onclick=()=>updateAction('install-update');
setInterval(()=>{if($('radio').open && $('radio').dataset.page==='updates')updatePoll();},2000);
// End updates controller
function hardwareSettingsPage(page) { return ['radio','device','contacts','advanced'].includes(page); }
function selectSettingsPage(page) {
  if(hardwareSettingsPage(page) && !radioReady) page='connection';
  $('radio').dataset.page=page;
  if(page==='updates')updatePoll();
  if(page==='groups')renderTrackGroupSettings();
  if(page==='display')refreshServerProfiles();
  if(page==='contacts')loadContacts();
  for(const section of $('radio').querySelectorAll('[data-settings-page]')) section.hidden=section.dataset.settingsPage!==page;
  for(const tab of $('radioTabs').querySelectorAll('[data-settings-tab]')) tab.setAttribute('aria-pressed',String(tab.dataset.settingsTab===page));
}
for(const tab of $('radioTabs').querySelectorAll('[data-settings-tab]')) tab.onclick=()=>selectSettingsPage(tab.dataset.settingsTab);
// Settings → Contacts: every contact on the radio (repeaters and sensors too), the nodes it heard advertising but did
// not save, and the auto-add rules that decide which those are. Radio commands answer asynchronously, so the list is
// read again shortly after each action, and every few seconds while the page is open.
let contactsData=null,contactsSignature='',contactsLoading=false;
const CONTACT_TYPES={companion:'Companion',repeater:'Repeater',room:'Room server',sensor:'Sensor',unknown:'Unknown'};
const AUTO_ADD_TYPES=['companions','repeaters','room servers','sensors'];
function heardAgo(seconds){
  if(!seconds)return 'never heard';
  const age=Math.max(0,Date.now()/1000-seconds);
  return age<90?'heard just now':age<5400?`heard ${Math.round(age/60)} min ago`:age<129600?`heard ${Math.round(age/3600)} h ago`:`heard ${Math.round(age/86400)} days ago`;
}
function contactDetails(c){
  return [CONTACT_TYPES[c.type]||'Unknown',c.hops===null?'route unknown (floods)':c.hops===0?'direct':`${c.hops} hop${c.hops===1?'':'s'}`,heardAgo(c.lastAdvert),`key ${c.key.slice(0,8)}`].join(' · ');
}
// What the radio does with a node it hears advertising, in words.
function autoAddText(data){
  if(data.manualAdd===false)return {limited:false,text:'The radio saves every node it hears advertising as a contact.'};
  if(data.manualAdd===null || data.manualAdd===undefined)return {limited:false,text:''};
  const config=data.autoadd?.config??0,hops=data.autoadd?.hops??0;
  const types=AUTO_ADD_TYPES.filter((_,i)=>config&(1<<(i+1)));
  const rule=types.length?`The radio only saves ${types.join(', ')}${hops?` heard within ${hops} hop${hops===1?'':'s'}`:''}; other nodes it hears are listed under Heard, not added.`:'The radio saves no new contacts by itself: nodes it hears are listed under Heard, not added.';
  return {limited:true,text:`${rule} Change this under Auto-add settings.`};
}
function contactButton(label,onclick,title){const b=document.createElement('button');b.type='button';b.textContent=label;if(title)b.title=title;b.onclick=onclick;return b;}
// Ticked rows on the Contacts page, by public key (or history key), kept across the page's periodic reloads.
const contactSelection=new Set(),heardSelection=new Set(),historySelection=new Set();
function selectBox(set,key,label,row){
  const box=document.createElement('input');box.type='checkbox';box.className='contact-select';box.checked=set.has(key);box.setAttribute('aria-label',`Select ${label}`);
  row.classList.toggle('selected',box.checked);
  box.onchange=()=>{if(box.checked)set.add(key);else set.delete(key);row.classList.toggle('selected',box.checked);syncContactsBulk();};
  return box;
}
const messageCount=n=>`${n} message${n===1?'':'s'}`,isOrAre=n=>n===1?'is':'are';
function contactRow(c,heard){
  const li=document.createElement('li'),main=document.createElement('div'),name=document.createElement('strong'),details=document.createElement('small'),actions=document.createElement('div');
  li.className='contact-row';main.className='contact-main';actions.className='contact-actions';
  name.textContent=c.name||c.key.slice(0,8);details.textContent=contactDetails(c);main.append(name,details);
  if(heard){
    actions.append(contactButton('Add',()=>contactAction('contact-add-heard',{key:c.key},`Adding ${c.name}…`)),contactButton('Dismiss',()=>contactAction('contact-dismiss',{key:c.key},'')));
    li.append(selectBox(heardSelection,c.key,c.name,li),main,actions);return li;
  }
  const star=contactButton(c.favourite?'★':'☆',()=>contactAction('contact-favourite',{key:c.key,favourite:!c.favourite},''),'Favourite: the radio keeps favourites when it replaces old contacts');
  star.className='contact-favourite';star.setAttribute('aria-pressed',String(c.favourite));star.setAttribute('aria-label',`Favourite ${c.name}`);
  if(Number.isInteger(c.id))actions.append(contactButton('Show on timeline',()=>{$('radio').close();if(mode!=='timeline')view('timeline');showConversationTrack(c.id);}));
  if(c.hops!==null)actions.append(contactButton('Reset route',()=>contactAction('contact-reset-path',{key:c.key},`Resetting the route to ${c.name}…`),'Forget the learned route; the next message floods to find a new one'));
  if(c.messages)actions.append(contactButton('Delete history',async()=>{
    if(await confirmRemoval({title:`Delete the messages with ${c.name}?`,text:`The ${messageCount(c.messages)} stored for ${c.name} ${isOrAre(c.messages)} deleted from this service, for every browser using it. ${c.name} stays a contact. This cannot be undone.`,action:'Delete history'}))
      contactAction('clear-history',{key:c.key,confirm:'CLEAR'},`Deleting the messages with ${c.name}…`);
  },`Delete the ${messageCount(c.messages)} stored for this conversation`));
  actions.append(contactButton('Remove',async()=>{
    const answer=await confirmRemoval({title:`Remove ${c.name}?`,text:`${c.name} is removed from the radio's contacts. It can be added again when it next advertises.`,history:c.messages?`Also delete the ${messageCount(c.messages)} stored for ${c.name}`:null});
    if(answer)contactAction('contact-delete',{key:c.key,confirm:'REMOVE',clearHistory:answer.clearHistory},`Removing ${c.name}…`);
  }));
  li.append(selectBox(contactSelection,c.key,c.name,li),star,main,actions);return li;
}
function historyRow(h){
  const li=document.createElement('li'),main=document.createElement('div'),name=document.createElement('strong'),details=document.createElement('small'),preview=document.createElement('small'),actions=document.createElement('div');
  li.className='contact-row';main.className='contact-main';actions.className='contact-actions';preview.className='contact-preview';
  name.textContent=h.name;
  details.textContent=[h.kind==='channel'?'Removed channel':'Removed contact',messageCount(h.messages),h.last?`last ${new Date(h.last*1000).toLocaleString()}`:''].filter(Boolean).join(' · ');
  preview.textContent=h.preview||'';main.append(name,details,preview);
  actions.append(contactButton('Delete history',async()=>{
    if(await confirmRemoval({title:`Delete the history of ${h.name}?`,text:`The ${messageCount(h.messages)} kept from ${h.name} ${isOrAre(h.messages)} deleted from this service, for every browser using it. This cannot be undone.`,action:'Delete history'}))
      contactAction('clear-history',{history:h.history,confirm:'CLEAR'},`Deleting the history of ${h.name}…`);
  }));
  li.append(selectBox(historySelection,h.history,h.name,li),main,actions);return li;
}
let contactsShown=[];
// Every contact the filters show is the target of "Select all shown"; the bulk buttons act on what is ticked.
function syncContactsBulk(){
  const data=contactsData;if(!data)return;
  const sync=(set,shown,box,label,noun,buttons)=>{
    const ticked=shown.filter(k=>set.has(k)).length;
    box.checked=!!shown.length && ticked===shown.length;box.indeterminate=ticked>0 && ticked<shown.length;box.disabled=!shown.length;
    label.textContent=set.size?`${set.size} selected`:noun;
    for(const b of buttons)b.disabled=!set.size;
  };
  sync(contactSelection,contactsShown.map(c=>c.key),$('contactsSelectAll'),$('contactsSelected'),'Select all shown',['contactsBulkFavourite','contactsBulkUnfavourite','contactsBulkResetRoute','contactsBulkClearHistory','contactsBulkRemove'].map($));
  sync(heardSelection,data.heard.map(c=>c.key),$('contactsHeardSelectAll'),$('contactsHeardSelected'),'Select all',[$('contactsHeardAddSelected'),$('contactsHeardDismissSelected')]);
  sync(historySelection,(data.histories||[]).map(h=>h.history),$('contactsHistoriesSelectAll'),$('contactsHistoriesSelected'),'Select all',[$('contactsHistoriesDeleteSelected')]);
}
// Ticked keys that are gone from the radio (or the lists) are dropped, so a bulk change never reaches them.
function pruneSelection(set,keys){const present=new Set(keys);for(const k of [...set])if(!present.has(k))set.delete(k);}
function renderContacts(){
  const data=contactsData;if(!data)return;
  const query=$('contactsSearch').value.trim().toLowerCase(),type=$('contactsType').value,sort=$('contactsSort').value;
  const count=data.contacts.length,histories=data.histories||[];
  pruneSelection(contactSelection,data.contacts.map(c=>c.key));pruneSelection(heardSelection,data.heard.map(c=>c.key));pruneSelection(historySelection,histories.map(h=>h.history));
  $('contactsSummary').textContent=data.connected?`${count} contact${count===1?'':'s'} on the radio${data.max?` (room for ${data.max})`:''}.${data.max && count>=data.max?(data.manualAdd && data.autoadd && data.autoadd.config&1?' The list is full: new contacts replace the oldest non-favourites.':' The list is full: the radio cannot save new contacts until some are removed.'):''}`:'Connect a companion to manage its contacts.';
  const rule=autoAddText(data);$('contactsAutoAdd').textContent=rule.text;$('contactsAutoAdd').hidden=!rule.text;$('contactsAutoAdd').classList.toggle('limited',rule.limited);
  $('contactsHeard').hidden=!data.heard.length;
  $('contactsHeardTitle').textContent=`Heard, not added (${data.heard.length})`;
  $('contactsHeardList').replaceChildren(...data.heard.map(c=>contactRow(c,true)));
  const shown=contactsShown=data.contacts.filter(c=>(!type || (type==='favourite'?c.favourite:c.type===type)) && (!query || c.name.toLowerCase().includes(query) || c.key.startsWith(query)))
    .sort((a,b)=>sort==='heard'?b.lastAdvert-a.lastAdvert:sort==='favourite'&&a.favourite!==b.favourite?(a.favourite?-1:1):a.name.localeCompare(b.name,undefined,{sensitivity:'base'}));
  $('contactsBulk').hidden=!count;
  $('contactsList').replaceChildren(...shown.map(c=>contactRow(c,false)));
  if(!shown.length){const li=document.createElement('li');li.className='contact-row muted';li.textContent=count?'No contacts match.':'No contacts on the radio yet.';$('contactsList').append(li);}
  $('contactsHistories').hidden=!histories.length;
  $('contactsHistoriesTitle').textContent=`History of removed conversations (${histories.length})`;
  $('contactsHistoriesList').replaceChildren(...histories.map(historyRow));
  syncContactsBulk();
}
async function loadContacts(){
  if(contactsLoading)return;contactsLoading=true;
  try{
    const response=await fetch('/api/contacts',{cache:'no-store'});if(!response.ok)throw Error(`HTTP ${response.status}`);
    const text=await response.text();
    if(text!==contactsSignature){contactsSignature=text;contactsData=JSON.parse(text);renderContacts();}
  }catch(err){$('contactsStatus').textContent=`Could not read the contacts: ${err.message||err}`;}
  finally{contactsLoading=false;}
}
async function contactAction(op,fields,pending){
  if(pending)$('contactsStatus').textContent=pending;
  try{await action(op,fields);}catch(err){$('contactsStatus').textContent=err.message||String(err);return;}
  if(pending)$('contactsStatus').textContent='';
  loadContacts();setTimeout(loadContacts,800);setTimeout(loadContacts,2500);
}
setInterval(()=>{if($('radio').open && $('radio').dataset.page==='contacts')loadContacts();},5000);
for(const id of ['contactsSearch','contactsType','contactsSort'])$(id).addEventListener(id==='contactsSearch'?'input':'change',renderContacts);
$('contactsReload').onclick=()=>contactAction('refresh-contacts',{},'Reading the contacts from the radio…');
// "Select all" ticks every row it covers, or clears them when they are all ticked already.
function selectAllRows(set,keys,on){for(const k of keys){if(on)set.add(k);else set.delete(k);}renderContacts();}
$('contactsSelectAll').onchange=()=>selectAllRows(contactSelection,contactsShown.map(c=>c.key),$('contactsSelectAll').checked);
$('contactsHeardSelectAll').onchange=()=>selectAllRows(heardSelection,(contactsData?.heard||[]).map(c=>c.key),$('contactsHeardSelectAll').checked);
$('contactsHistoriesSelectAll').onchange=()=>selectAllRows(historySelection,(contactsData?.histories||[]).map(h=>h.history),$('contactsHistoriesSelectAll').checked);
// One request changes every ticked contact; the server skips those a change does not apply to.
async function bulkContactChange(change,set,pending,fields={}){
  const keys=[...set];if(!keys.length)return;
  $('contactsStatus').textContent=pending;
  try{
    const result=await action('contact-bulk',{change,keys,...fields});
    const changed=result.changed??keys.length,skipped=keys.length-changed;
    $('contactsStatus').textContent=`${changed} of ${keys.length} ${change==='add'||change==='dismiss'?'node':'contact'}${keys.length===1?'':'s'} changed${skipped?` (${skipped} needed no change)`:''}.`;
    if(change==='remove'||change==='add'||change==='dismiss')set.clear();
  }catch(err){$('contactsStatus').textContent=err.message||String(err);return;}
  loadContacts();setTimeout(loadContacts,800);setTimeout(loadContacts,2500);setTimeout(loadContacts,6000);
}
const selectedContacts=()=>(contactsData?.contacts||[]).filter(c=>contactSelection.has(c.key));
$('contactsBulkFavourite').onclick=()=>bulkContactChange('favourite',contactSelection,'Marking the selected contacts as favourites…');
$('contactsBulkUnfavourite').onclick=()=>bulkContactChange('unfavourite',contactSelection,'Removing the selected contacts from favourites…');
$('contactsBulkResetRoute').onclick=()=>bulkContactChange('reset-route',contactSelection,'Resetting the routes of the selected contacts…');
$('contactsBulkClearHistory').onclick=async()=>{
  const picked=selectedContacts(),messages=picked.reduce((n,c)=>n+(c.messages||0),0);if(!picked.length)return;
  if(await confirmRemoval({title:`Delete the messages of ${picked.length} contact${picked.length===1?'':'s'}?`,text:`${messages?`The ${messageCount(messages)}`:'Any messages'} stored for the selected contacts ${isOrAre(messages||2)} deleted from this service, for every browser using it. They stay contacts. This cannot be undone.`,action:'Delete history'}))
    bulkContactChange('clear-history',contactSelection,'Deleting the selected contacts’ messages…',{confirm:'CLEAR'});
};
$('contactsBulkRemove').onclick=async()=>{
  const picked=selectedContacts(),messages=picked.reduce((n,c)=>n+(c.messages||0),0);if(!picked.length)return;
  const names=picked.slice(0,5).map(c=>c.name).join(', ')+(picked.length>5?` and ${picked.length-5} more`:'');
  const answer=await confirmRemoval({title:`Remove ${picked.length} contact${picked.length===1?'':'s'}?`,text:`${names} will be removed from the radio's contacts.`,history:messages?`Also delete the ${messageCount(messages)} stored for them`:null});
  if(answer)bulkContactChange('remove',contactSelection,`Removing ${picked.length} contact${picked.length===1?'':'s'}…`,{confirm:'REMOVE',clearHistory:answer.clearHistory});
};
$('contactsHeardAddSelected').onclick=()=>bulkContactChange('add',heardSelection,'Adding the selected nodes…');
$('contactsHeardDismissSelected').onclick=()=>bulkContactChange('dismiss',heardSelection,'Dismissing the selected nodes…');
$('contactsHistoriesDeleteSelected').onclick=async()=>{
  const picked=(contactsData?.histories||[]).filter(h=>historySelection.has(h.history));if(!picked.length)return;
  const messages=picked.reduce((n,h)=>n+h.messages,0);
  if(!await confirmRemoval({title:`Delete ${picked.length} conversation histor${picked.length===1?'y':'ies'}?`,text:`The ${messageCount(messages)} kept from ${picked.length===1?picked[0].name:'the selected removed conversations'} ${isOrAre(messages)} deleted from this service, for every browser using it. This cannot be undone.`,action:'Delete history'}))return;
  $('contactsStatus').textContent='Deleting the selected histories…';
  try{for(const h of picked)await action('clear-history',{history:h.history,confirm:'CLEAR'});$('contactsStatus').textContent=`Deleted ${messageCount(messages)}.`;historySelection.clear();}
  catch(err){$('contactsStatus').textContent=err.message||String(err);}
  loadContacts();
};
$('contactsAddAll').onclick=()=>contactAction('contact-add-all-heard',{},'Adding every heard node…');
$('contactsAutoAddSettings').onclick=()=>selectSettingsPage('advanced');
$('contactsAddKey').onclick=()=>{$('radio').close();$('timelineNewChat').click();$('addContactKey').focus();};
function trackDisplayName(key) {
  const [kind,raw]=key.split(':'),id=Number(raw);
  const name=kind==='channel'?channels[id]:contacts.get(id)?.kind===kind?contacts.get(id).name:'';
  return name||key;
}
// The palette dialog's group control applies immediately, like its colour control,
// and works before a conversation's identity is verified.
let channelSettingsGroupKey=null;
function fillTrackGroupSelect(select,value) {
  const options=[new Option('None',''),...trackGroups.map(g=>new Option(g.emoji?`${g.emoji} ${g.name}`:g.name,g.id)),new Option('New group…','__new')];
  select.replaceChildren(...options);select.value=value;
}
function syncChannelSettingsGroup() {
  const key=channelSettingsGroupKey;
  fillTrackGroupSelect($('channelSettingsGroup'),key?trackGroupOf(key)||'':'');
  $('channelSettingsNewGroup').hidden=true;
}
function prepareChannelSettingsGroup(kind,id) {
  channelSettingsGroupKey=trackKey(kind,id);
  $('channelSettingsNewGroupName').value=$('channelSettingsNewGroupEmoji').value='';$('channelSettingsNewGroupColor').value=defaultTrackGroupColor();
  syncChannelSettingsGroup();
}
$('channelSettingsGroup').onchange=()=>{
  const key=channelSettingsGroupKey,value=$('channelSettingsGroup').value;if(!key)return;
  if(value==='__new'){$('channelSettingsNewGroup').hidden=false;$('channelSettingsNewGroupName').focus();return;}
  $('channelSettingsNewGroup').hidden=true;
  setTrackGroup(key,value||null);renderTrackGroupSettings();timeline();refreshPlaybackQueue();
  const group=trackGroupById(value);$('channelSettingsStatus').textContent=group?`Added to ${group.name}.`:'Removed from its group.';
};
function createChannelSettingsGroup() {
  const key=channelSettingsGroupKey,name=$('channelSettingsNewGroupName').value.trim();if(!key)return;
  if(!name){$('channelSettingsStatus').textContent='Enter a name for the new group.';$('channelSettingsNewGroupName').focus();return;}
  const group=createTrackGroup(name,$('channelSettingsNewGroupEmoji').value,$('channelSettingsNewGroupColor').value);
  setTrackGroup(key,group.id);
  $('channelSettingsNewGroupName').value=$('channelSettingsNewGroupEmoji').value='';$('channelSettingsNewGroupColor').value=defaultTrackGroupColor();
  syncChannelSettingsGroup();renderTrackGroupSettings();timeline();refreshPlaybackQueue();
  $('channelSettingsStatus').textContent=`Created ${group.name} and added this track.`;$('channelSettingsGroup').focus();
}
$('channelSettingsNewGroupCreate').onclick=createChannelSettingsGroup;
for(const id of ['channelSettingsNewGroupName','channelSettingsNewGroupEmoji'])$(id).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();createChannelSettingsGroup();}});
$('channelSettingsDialog').addEventListener('close',()=>{channelSettingsGroupKey=null;});
// New groups get the next colour from a small rotating palette, so consecutive groups differ.
const TRACK_GROUP_PALETTE=['#4f8cff','#2fbf71','#f0ad4e','#e75b90','#9b6bff','#2bb5c4','#e5533d','#8bbf2f'];
function defaultTrackGroupColor(){return TRACK_GROUP_PALETTE[trackGroups.length%TRACK_GROUP_PALETTE.length];}
// The colour a group without its own colour shows: its first assigned track's, or the next palette colour.
function trackGroupMemberColor(id){
  const key=Object.keys(trackGroupAssignments).find(k=>trackGroupAssignments[k]===id);
  if(!key)return defaultTrackGroupColor();
  const [kind,raw]=key.split(':');
  return trackGroupColor(trackColor(kind,Number(raw)))||defaultTrackGroupColor();
}
function renderTrackGroupSettings() {
  const list=$('trackGroupList');if(!list)return;
  if(!trackGroups.length){list.replaceChildren(element('p','No groups yet. Create one above, or choose “New group…” from a track’s palette button.','muted'));return;}
  list.replaceChildren(...trackGroups.map(group=>{
    const item=element('div','','track-group-setting');item.dataset.groupId=group.id;
    const emojiLabel=element('label','Emoji '),emoji=document.createElement('input');
    emoji.type='text';emoji.maxLength=24;emoji.autocomplete='off';emoji.placeholder='None';emoji.value=group.emoji;emoji.setAttribute('aria-label',`Emoji for group ${group.name}`);
    emoji.onchange=()=>{updateTrackGroup(group.id,{emoji:emoji.value});timeline();$('trackGroupStatus').textContent=`Updated ${group.name}.`;};
    emojiLabel.append(emoji);
    const colorLabel=element('label','Colour '),color=document.createElement('input');
    color.type='color';color.value=group.color||trackGroupMemberColor(group.id);color.setAttribute('aria-label',`Colour for group ${group.name}`);
    color.title=group.color?'Group colour':'Following the first track’s colour; pick one to set the group colour';
    color.onchange=()=>{updateTrackGroup(group.id,{color:color.value});color.title='Group colour';timeline();$('trackGroupStatus').textContent=`Updated the colour of ${group.name}.`;};
    colorLabel.append(color);
    const nameLabel=element('label','Name '),name=document.createElement('input');
    name.type='text';name.maxLength=40;name.autocomplete='off';name.value=group.name;name.setAttribute('aria-label',`Name for group ${group.name}`);
    name.onchange=()=>{if(!name.value.trim()){name.value=group.name;return;}updateTrackGroup(group.id,{name:name.value});timeline();$('trackGroupStatus').textContent=`Renamed group to ${group.name}.`;};
    nameLabel.append(name);
    const styleLabel=element('label','Bar style '),style=document.createElement('select');
    fillTrackGroupStyleSelect(style,group.style);style.setAttribute('aria-label',`Bar style for group ${group.name}`);
    style.onchange=()=>{updateTrackGroup(group.id,{style:style.value});timeline();$('trackGroupStatus').textContent=`Updated the bar style of ${group.name}.`;};
    styleLabel.append(style);
    const remove=element('button','Delete');remove.type='button';remove.setAttribute('aria-label',`Delete group ${group.name}`);
    remove.onclick=()=>{deleteTrackGroup(group.id);renderTrackGroupSettings();timeline();refreshPlaybackQueue();$('trackGroupStatus').textContent=`Deleted ${group.name}; its tracks are ungrouped.`;};
    const members=Object.keys(trackGroupAssignments).filter(key=>trackGroupAssignments[key]===group.id).map(trackDisplayName);
    item.append(emojiLabel,colorLabel,nameLabel,styleLabel,remove,element('p',members.length?`Tracks: ${members.join(', ')}`:'No tracks yet. Use a track’s palette button to add one.','muted track-group-members'));
    return item;
  }));
}
$('trackGroupCreate').onsubmit=e=>{
  e.preventDefault();
  const name=$('trackGroupName').value.trim();
  if(!name){$('trackGroupStatus').textContent='Enter a group name.';$('trackGroupName').focus();return;}
  const group=createTrackGroup(name,$('trackGroupEmoji').value,$('trackGroupColor').value,$('trackGroupStyle').value);
  $('trackGroupName').value=$('trackGroupEmoji').value='';$('trackGroupColor').value=defaultTrackGroupColor();$('trackGroupStyle').value='stripes';
  renderTrackGroupSettings();$('trackGroupStatus').textContent=`Created ${group.name}.`;
};
$('trackGroupColor').value=defaultTrackGroupColor();
fillTrackGroupStyleSelect($('trackGroupStyle'),'stripes');
renderTrackGroupSettings();
// A group's palette button opens this dialog, as a track's opens its own: name, emoji, colour and
// bar style apply immediately, and the bar behind the dialog follows along.
let trackGroupSettingsId=null;
function fillTrackGroupStyleSelect(select,value){
  select.replaceChildren(...TRACK_GROUP_STYLES.map(([id,label])=>new Option(label,id)));select.value=trackGroupStyle(value);
}
function trackGroupDisplayColor(group){return group.color||trackGroupMemberColor(group.id);}
function syncTrackGroupSettingsPreview(){
  const group=trackGroupById(trackGroupSettingsId);if(!group)return;
  const preview=$('trackGroupSettingsPreview'),color=$('trackGroupSettingsColor').value;
  preview.dataset.groupStyle=$('trackGroupSettingsStyle').value;
  for(const [prop,value] of [['--track',color],['--track-ink',trackInk(color)],['--track-shade',trackShade(color)]])preview.style.setProperty(prop,value);
  preview.querySelector('.track-group-summary').textContent=`${group.emoji?`${group.emoji} `:''}${group.name}`;
}
function openTrackGroupSettings(id){
  const group=trackGroupById(id);if(!group)return;
  trackGroupSettingsId=id;
  $('trackGroupSettingsTitle').textContent=`Group appearance: ${group.name}`;
  $('trackGroupSettingsName').value=group.name;$('trackGroupSettingsEmoji').value=group.emoji;
  $('trackGroupSettingsColor').value=trackGroupDisplayColor(group);$('trackGroupSettingsFollow').checked=!group.color;
  fillTrackGroupStyleSelect($('trackGroupSettingsStyle'),group.style);
  const members=Object.keys(trackGroupAssignments).filter(key=>trackGroupAssignments[key]===id).map(trackDisplayName);
  $('trackGroupSettingsMembers').textContent=members.length?`Tracks: ${members.join(', ')}`:'No tracks yet.';
  $('trackGroupSettingsStatus').textContent='';
  syncTrackGroupSettingsPreview();
  $('trackGroupSettingsDialog').showModal();
}
function changeTrackGroupSettings(changes,status){
  const id=trackGroupSettingsId;if(!trackGroupById(id))return;
  updateTrackGroup(id,changes);renderTrackGroupSettings();timeline();syncTrackGroupSettingsPreview();
  if(status)$('trackGroupSettingsStatus').textContent=status;
}
$('trackGroupSettingsName').onchange=()=>{
  const group=trackGroupById(trackGroupSettingsId),name=$('trackGroupSettingsName');if(!group)return;
  if(!name.value.trim()){name.value=group.name;return;}
  changeTrackGroupSettings({name:name.value},`Renamed group to ${name.value.trim().slice(0,40)}.`);
  $('trackGroupSettingsTitle').textContent=`Group appearance: ${group.name}`;
};
$('trackGroupSettingsEmoji').onchange=()=>changeTrackGroupSettings({emoji:$('trackGroupSettingsEmoji').value},'Emoji updated.');
// Dragging in the colour picker recolours the bar in place; the colour is saved when the picker commits.
$('trackGroupSettingsColor').addEventListener('input',()=>{
  const color=$('trackGroupSettingsColor').value;$('trackGroupSettingsFollow').checked=false;
  const row=$('board').querySelector(`.row[data-track-group-row="${trackGroupSettingsId}"]`);
  if(row)for(const [prop,value] of [['--track',color],['--track-ink',trackInk(color)],['--track-shade',trackShade(color)]])row.style.setProperty(prop,value);
  syncTrackGroupSettingsPreview();
});
$('trackGroupSettingsColor').addEventListener('change',()=>changeTrackGroupSettings({color:$('trackGroupSettingsColor').value},'Colour updated.'));
$('trackGroupSettingsFollow').onchange=()=>{
  const follow=$('trackGroupSettingsFollow').checked;
  changeTrackGroupSettings({color:follow?'':$('trackGroupSettingsColor').value},follow?'Following the first track’s colour.':'Colour updated.');
  const group=trackGroupById(trackGroupSettingsId);if(group)$('trackGroupSettingsColor').value=trackGroupDisplayColor(group);
  syncTrackGroupSettingsPreview();
};
$('trackGroupSettingsStyle').onchange=()=>{
  const style=$('trackGroupSettingsStyle');
  changeTrackGroupSettings({style:style.value},`Bar style: ${style.selectedOptions[0]?.textContent||style.value}.`);
};
$('trackGroupSettingsDelete').onclick=()=>{
  const group=trackGroupById(trackGroupSettingsId);if(!group)return;
  if(!confirm(`Delete the group “${group.name}”? Its tracks stay on the timeline, ungrouped.`))return;
  deleteTrackGroup(group.id);$('trackGroupSettingsDialog').close();renderTrackGroupSettings();timeline();refreshPlaybackQueue();
};
$('trackGroupSettingsClose').onclick=$('trackGroupSettingsDone').onclick=()=>$('trackGroupSettingsDialog').close();
$('trackGroupSettingsDialog').addEventListener('close',()=>{
  const id=trackGroupSettingsId;trackGroupSettingsId=null;
  $('board').querySelector(`.row[data-track-group-row="${id}"] .track-color-button`)?.focus({preventScroll:true});
});
window.addEventListener('storage',event=>{
  if(![TRACK_GROUPS_STORAGE,TRACK_GROUP_ASSIGNMENTS_STORAGE,COLLAPSED_TRACK_GROUPS_STORAGE].includes(event.key) && event.key!==null)return;
  loadTrackGroups();renderTrackGroupSettings();if(mode==='timeline')timeline();
  if(trackGroupSettingsId && !trackGroupById(trackGroupSettingsId))$('trackGroupSettingsDialog').close();
});
$('themeStyle').value=themeStyle;
$('colorScheme').value=colorScheme;
$('themeStyle').onchange=()=>{themeStyle=$('themeStyle').value;applyAppearance();try{localStorage.setItem('themeStyle',themeStyle);}catch{}};
$('colorScheme').onchange=()=>{colorScheme=$('colorScheme').value;applyAppearance();try{localStorage.setItem('colorScheme',colorScheme);}catch{}};
fetch('custom-themes.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(custom=>{
  if(!custom||typeof custom!=='object'||Array.isArray(custom)||
     (custom.styles!==undefined&&!Array.isArray(custom.styles))||
     (custom.schemes!==undefined&&!Array.isArray(custom.schemes))) throw new Error('Invalid custom themes manifest');
  const addCustom=(select,list,current,fallback,reset)=>{
    const ids=[],group=document.createElement('optgroup');group.label='Custom';
    for(const item of Array.isArray(list)?list:[]) {
      if(!customAppearance(item?.id)) continue;
      const option=document.createElement('option');option.value=item.id;option.textContent=String(item.label||item.id);group.append(option);ids.push(item.id);
    }
    if(ids.length) select.append(group);
    if(customAppearance(current)) { if(ids.includes(current)) select.value=current; else { reset(fallback); select.value=fallback; } }
  };
  addCustom($('themeStyle'),custom.styles,themeStyle,'modern',value=>{themeStyle=value;applyAppearance();try{localStorage.setItem('themeStyle',value);}catch{}});
  addCustom($('colorScheme'),custom.schemes,colorScheme,'standard-dark',value=>{colorScheme=value;applyAppearance();try{localStorage.setItem('colorScheme',value);}catch{}});
}).catch(()=>{
  // A failed manifest cannot tell us whether saved custom IDs are invalid.
  // Use built-in defaults for this session, but leave the saved choices intact.
  if(customAppearance(themeStyle)) {themeStyle='modern';$('themeStyle').value=themeStyle;}
  if(customAppearance(colorScheme)) {colorScheme='standard-dark';$('colorScheme').value=colorScheme;}
  applyAppearance();
});
let vividTimeline=false;
try {vividTimeline=localStorage.getItem('vividTimeline')==='on';} catch {}
$('vividTimeline').checked=vividTimeline;
document.documentElement.dataset.vividTimeline=vividTimeline?'on':'off';
// No extra padding preference
let noExtraPadding=false;
try{noExtraPadding=localStorage.getItem('noExtraPadding')==='on';}catch{}
$('noExtraPadding').checked=noExtraPadding;
document.documentElement.dataset.noExtraPadding=noExtraPadding?'on':'off';
$('noExtraPadding').onchange=()=>{const value=$('noExtraPadding').checked?'on':'off';document.documentElement.dataset.noExtraPadding=value;try{localStorage.setItem('noExtraPadding',value);}catch{}};
// End no extra padding preference
$('vividTimeline').onchange=()=>{const value=$('vividTimeline').checked?'on':'off';document.documentElement.dataset.vividTimeline=value;try{localStorage.setItem('vividTimeline',value);}catch{}};
for(const [id,attribute] of [['messageOutlines','messageOutlines'],['messageEdgeHighlights','messageEdgeHighlights'],['buttonOutlines','buttonOutlines']]) {
  let enabled=true;
  try { enabled=localStorage.getItem(id)!=='off'; } catch {}
  $(id).checked=enabled;document.documentElement.dataset[attribute]=enabled?'on':'off';
}
$('messageOutlines').onchange=()=>{const value=$('messageOutlines').checked?'on':'off';document.documentElement.dataset.messageOutlines=value;try{localStorage.setItem('messageOutlines',value);}catch{}};
$('messageEdgeHighlights').onchange=()=>{const value=$('messageEdgeHighlights').checked?'on':'off';document.documentElement.dataset.messageEdgeHighlights=value;try{localStorage.setItem('messageEdgeHighlights',value);}catch{}};
$('buttonOutlines').onchange=()=>{const value=$('buttonOutlines').checked?'on':'off';document.documentElement.dataset.buttonOutlines=value;try{localStorage.setItem('buttonOutlines',value);}catch{}};
$('favoriteMessageEmoji').value=favoriteEmoji;
$('favoriteMessageEmoji').onchange=()=>{favoriteEmoji=[...$('favoriteMessageEmoji').value.trim()].slice(0,4).join('')||'⭐';$('favoriteMessageEmoji').value=favoriteEmoji;try{localStorage.setItem('farscape.favorite-emoji.v1',favoriteEmoji);}catch{}if(mode==='chat')chat();else timeline();if(!$('messageActionsBubble').hidden&&actionBubbleMessage){const m=actionBubbleMessage,fresh=[...$('board').querySelectorAll('.clip')].find(c=>c.messages?.includes(m));showMessageActionsBubble(m,fresh||actionBubbleAnchor);}};
$('messageStacking').value=messageStacking;
$('messageStacking').onchange=()=>{messageStacking=$('messageStacking').value==='individual'?'individual':'grouped';try{localStorage.setItem('messageStacking',messageStacking);}catch{}timeline();};
$('showBottomComposer').checked=showBottomComposer;
$('showBottomComposer').onchange=()=>{showBottomComposer=$('showBottomComposer').checked;try{localStorage.setItem('showBottomComposer',showBottomComposer?'on':'off');}catch{};view(mode);};
$('channelLabelMode').value=channelLabelMode;
$('channelLabelMode').onchange=()=>{channelLabelMode=$('channelLabelMode').value;try{localStorage.setItem('channelLabelMode',channelLabelMode);}catch{};timeline();};
$('hideChannelNamesMobile').checked=hideChannelNamesMobile;
document.body.classList.toggle('hide-channel-names-mobile',hideChannelNamesMobile);
$('hideChannelNamesMobile').onchange=()=>{hideChannelNamesMobile=$('hideChannelNamesMobile').checked;document.body.classList.toggle('hide-channel-names-mobile',hideChannelNamesMobile);try{localStorage.setItem('hideChannelNamesMobile',hideChannelNamesMobile?'on':'off');}catch{};timeline();};
// Emoji families for filling in channels that have no emoji yet.
const CHANNEL_EMOJI_FAMILIES={
  animals:['🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐵','🐔','🐧','🦉','🦅','🦆','🐺','🐗','🐴','🦄','🐝','🦋','🐢','🐍','🐙','🦀','🐬','🐳','🦈','🐘','🦒','🦓','🦔','🐿️','🦘','🦩','🦜'],
  nature:['🌲','🌳','🌴','🌵','🌿','🍀','🍁','🍄','🌷','🌹','🌻','🌼','🌸','💐','🌾','🪴','🌊','⛰️','🌋','🏔️','🪨','🌱','🍃','🌺'],
  food:['🍎','🍊','🍋','🍌','🍉','🍇','🍓','🍒','🍑','🥝','🍍','🥥','🥑','🥕','🌽','🌶️','🍕','🍔','🌮','🍩','🍪','🧁','🍰','☕','🍵','🧃','🥨','🧀'],
  space:['🌞','🌝','🌛','⭐','🌟','☄️','🪐','🌍','🚀','🛰️','🛸','🌈','⚡','❄️','🔥','💧','🌪️','☁️','🌙','🌌','☀️','🌦️','🌫️','🌠'],
  travel:['🚗','🚕','🚌','🚎','🚑','🚒','🚓','🚜','🚲','🛵','🚂','🚁','✈️','⛵','🚤','🛳️','⚓','🗼','🏰','🏠','⛺','🏕️','🗺️','🧭','🚦','🏝️','🌉','🎡'],
  sport:['⚽','🏀','🏈','⚾','🎾','🏐','🏉','🎱','🏓','🏸','🥊','⛳','🎣','🛹','⛸️','🎿','🏆','🥇','🎯','🎲','♟️','🎮','🧩','🪁'],
  objects:['📻','📡','🔦','🔋','💡','🔭','🔬','🧲','🔧','🔨','⚙️','🧰','📌','📎','✏️','📓','📦','🔔','🎒','⏰','🧪','🗝️','🎈','🎁'],
  shapes:['🔴','🟠','🟡','🟢','🔵','🟣','🟤','⚫','⚪','🟥','🟧','🟨','🟩','🟦','🟪','🟫','⬛','⬜','🔶','🔷','🔺','🔻','💠','🔘'],
  faces:['😀','😎','🤓','🤠','🥳','😇','🤖','👽','👻','🤡','😺','🙂','😜','🤩','😴','🧐','🥶','🤗','🐱','👾','🎃','💀','🙃','😏'],
};
// Picks emojis for the channels (in the order given) that have none, from the family, skipping
// emojis already used by any conversation; once the family runs out it starts over.
function autoAssignChannelEmojis(keys,current,family) {
  const pool=[...new Set(CHANNEL_EMOJI_FAMILIES[family]||[])];if(!pool.length)return {};
  const used=new Set(Object.values(current).filter(v=>typeof v==='string' && v.trim()).map(v=>v.trim()));
  const fresh=pool.filter(emoji=>!used.has(emoji)),assigned={};let index=0;
  for(const key of keys) {
    if(typeof current[key]==='string' && current[key].trim())continue;
    assigned[key]=index<fresh.length?fresh[index]:pool[(index-fresh.length)%pool.length];index++;
  }
  return assigned;
}
// Channels, then rooms and DMs that have a timeline track (messages, or added by hand), in a stable order.
function autofillConversationKeys() {
  const keys=[...channelPreferenceIds.entries()].sort((a,b)=>a[0]-b[0]).map(([,key])=>key).filter(Boolean);
  for(const kind of ['room','dm']) {
    const tracked=[...contacts.values()].filter(c=>c.kind===kind && contactPreferenceIds.get(c.id) && (trackMessages(c.id).length || addedTimelineTracks.has(trackKey(kind,c.id))));
    tracked.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))||a.id-b.id);
    for(const c of tracked) keys.push(`${kind}:${contactPreferenceIds.get(c.id)}`);
  }
  return keys;
}
let channelEmojiFamily='animals';
try {const saved=localStorage.getItem('channelEmojiFamily');if(Object.hasOwn(CHANNEL_EMOJI_FAMILIES,saved))channelEmojiFamily=saved;}catch{}
$('channelEmojiFamily').value=channelEmojiFamily;
$('channelEmojiFamily').onchange=()=>{const value=$('channelEmojiFamily').value;channelEmojiFamily=Object.hasOwn(CHANNEL_EMOJI_FAMILIES,value)?value:'animals';try{localStorage.setItem('channelEmojiFamily',channelEmojiFamily);}catch{}};
$('channelEmojiAutofill').onclick=async()=>{
  const status=$('channelEmojiAutofillStatus'),button=$('channelEmojiAutofill');
  const keys=autofillConversationKeys();
  if(!keys.length){status.textContent='No verified channels or conversations yet. Connect to the radio and try again.';return;}
  button.disabled=true;
  try{
    const current=await currentTrackEmojis().catch(()=>({...channelEmojis}));
    const assigned=autoAssignChannelEmojis(keys,current,channelEmojiFamily);
    const entries=Object.entries(assigned);
    if(!entries.length){status.textContent='Every channel, room and DM already has an emoji.';return;}
    for(const [key,emoji] of entries){
      const record=await readConversationRecord(key);
      if((record.emoji||'').trim())continue;
      const saved=await channelAudioStore.saveRecord(key,record.revision,{blob:record.blob||null,mode:record.mode,emoji},record.legacyKey);
      ++conversationRefreshGeneration;applyConversationRecord(key,saved);
    }
    try{localStorage.setItem('farscape.channel-emojis.v1',JSON.stringify({...channelEmojis}));localStorage.setItem('farscape.conversation-records.changed.v1',String(Date.now())+Math.random());}catch{}
    status.textContent=`Gave ${entries.length} track${entries.length===1?'':'s'} an emoji.${channelLabelMode==='name'?' Set Channel labels to show emojis to see them.':''}`;
    if(mode==='chat')chat();else timeline();
  }catch(error){status.textContent=`Could not fill channel emojis: ${error.message||error}`;}
  finally{button.disabled=false;}
};
$('channelEmojiSize').value=channelEmojiSize;
$('channelEmojiSize').onchange=()=>{const value=$('channelEmojiSize').value;channelEmojiSize=Object.hasOwn(CHANNEL_EMOJI_SIZES,value)?value:'normal';applyChannelEmojiSize();try{localStorage.setItem('channelEmojiSize',channelEmojiSize);}catch{};timeline();};
$('compactTrackColumn').checked=compactTrackColumn;
$('compactTrackColumn').onchange=()=>{compactTrackColumn=$('compactTrackColumn').checked;document.body.classList.toggle('compact-track-column',compactTrackColumn);try{localStorage.setItem('compactTrackColumn',compactTrackColumn?'on':'off');}catch{}timeline();};
$('timelineGridLines').checked=timelineGridLines;
$('timelineGridLines').onchange=()=>{timelineGridLines=$('timelineGridLines').checked;document.documentElement.dataset.gridLines=timelineGridLines?'on':'off';try{localStorage.setItem('timelineGridLines',timelineGridLines?'on':'off');}catch{}};
$('playheadClockSide').value=playheadClockSide;
$('playheadClockSide').onchange=()=>{playheadClockSide=$('playheadClockSide').value==='right'?'right':'left';try{localStorage.setItem('playheadClockSide',playheadClockSide);}catch{}placePlayheadClockHome();};
placePlayheadClockHome();
$('rulerPlayheadClock').checked=rulerPlayheadClock;
$('rulerPlayheadClock').onchange=()=>{rulerPlayheadClock=$('rulerPlayheadClock').checked;try{localStorage.setItem('rulerPlayheadClock',rulerPlayheadClock?'on':'off');}catch{}syncCollapseControlPlacement();};
$('showTrackHeightButtons').checked=showTrackHeightButtons;
// Profile export/import: every browser setting (appearance, behaviour, clock, gestures, shortcuts, the track layout and
// groups) and each conversation's emoji and notification sound, custom sound files included, as a JSON file. Favourite
// messages are not settings and stay as they are. Importing replaces all of it (anything the file leaves out returns
// to its default) and reloads, so every value passes through the same validation as at start-up. Older track-layout
// files still import, replacing only the layout. Resetting returns everything to its default the same way.
const TRACK_LAYOUT_FORMAT='farscape-track-layout',PROFILE_FORMAT='farscape-profile';
const TRACK_LAYOUT_KEYS=[TRACK_COLOR_STORAGE,HIDDEN_TRACKS_STORAGE,TRACK_ORDER_STORAGE,TRACK_HEIGHT_LINES_STORAGE,TRACK_HEIGHT_OVERRIDES_STORAGE,ADDED_TRACKS_STORAGE,
  TRACK_GROUPS_STORAGE,TRACK_GROUP_ASSIGNMENTS_STORAGE,COLLAPSED_TRACK_GROUPS_STORAGE,COLLAPSED_GROUP_MESSAGES_STORAGE,
  'compactTrackColumn','channelLabelMode','channelEmojiSize','showTrackHeightButtons','hideChannelNamesMobile'];
const PROFILE_KEYS=[...TRACK_LAYOUT_KEYS,TRACK_HEIGHT_STORAGE,'themeStyle','colorScheme','themeChoice','vividTimeline','messageOutlines','messageEdgeHighlights','buttonOutlines',
  'noExtraPadding','timelineGridLines','timeFormat',CLOCK_COLOR_STORAGE,'meshcore.timeline.clock-style.v1','meshcore.timeline.clock-layout.v1','playheadClockSide','rulerPlayheadClock',
  'showBottomComposer','tooltipsEnabled','messageGestures','trackClickAction','zoomArrowsEnabled','messageStacking','channelEmojiFamily',
  'farscape.favorite-emoji.v1','farscape.button-shortcuts.v1'];
// Kept by export, import and reset alike: messages are not settings, and the rest are signals or older copies of
// what the conversation records hold.
const PROFILE_EXCLUDED_KEYS=['farscape.favorite-messages.v1','farscape.conversation-records.changed.v1','farscape.channel-emojis.v1','farscape.channel-sounds.v1','farscape.channel-sound-modes.v1'];
let profileReloading=false;
function profileExport(storage=localStorage,conversations={}){
  const settings={};
  for(const key of PROFILE_KEYS){const value=storage.getItem(key);if(value!==null)settings[key]=value;}
  return {format:PROFILE_FORMAT,version:1,exported:new Date().toISOString(),settings,conversations:sanitizeProfileConversations(conversations)};
}
// Emojis are keyed by a conversation's stable preference id, so they follow the conversation
// rather than its position in the list. Blank emojis are left out.
const cleanProfileEmoji=emoji=>typeof emoji==='string' && emoji.trim().length<=24 ? emoji.trim() : '';
function sanitizeTrackLayoutEmojis(value){
  const emojis={};
  if(!value || typeof value!=='object' || Array.isArray(value))return emojis;
  for(const [key,emoji] of Object.entries(value))if(key.length && key.length<=200 && cleanProfileEmoji(emoji))emojis[key]=cleanProfileEmoji(emoji);
  return emojis;
}
// A conversation's emoji and sound: {emoji, mode, sound:{type,data}} with the custom sound file in base64. Only
// conversations that differ from the default are kept; a custom sound without its file falls back to the default.
const PROFILE_SOUND_MODES=['default','ping','double','bell','custom','silent'];
function sanitizeProfileConversations(value){
  const conversations={};
  if(!value || typeof value!=='object' || Array.isArray(value))return conversations;
  for(const [key,entry] of Object.entries(value)){
    if(!key.length || key.length>200 || !entry || typeof entry!=='object')continue;
    const sound=entry.sound && typeof entry.sound.type==='string' && /^audio\/[\w.+-]{1,60}$/.test(entry.sound.type) && typeof entry.sound.data==='string' && entry.sound.data.length<=1500000 && /^[A-Za-z0-9+/]*={0,2}$/.test(entry.sound.data) ? {type:entry.sound.type,data:entry.sound.data} : null;
    let mode=PROFILE_SOUND_MODES.includes(entry.mode)?entry.mode:'default';
    if(mode==='custom' && !sound)mode='default';
    const emoji=cleanProfileEmoji(entry.emoji);
    if(!emoji && mode==='default')continue;
    conversations[key]={emoji,mode,...(mode==='custom'?{sound}:{})};
  }
  return conversations;
}
function parseProfile(text){
  let parsed;try{parsed=JSON.parse(text);}catch{throw new Error('The file is not valid JSON.');}
  const layout=parsed?.format===TRACK_LAYOUT_FORMAT,profile=parsed?.format===PROFILE_FORMAT;
  if((!layout && !profile) || parsed.version!==1 || !parsed.settings || typeof parsed.settings!=='object' || Array.isArray(parsed.settings))
    throw new Error('The file is not a Farscape profile or track layout.');
  const keys=profile?PROFILE_KEYS:TRACK_LAYOUT_KEYS,settings={};
  for(const key of keys)if(typeof parsed.settings[key]==='string' && parsed.settings[key].length<=1000000)settings[key]=parsed.settings[key];
  if(profile)return {kind:'profile',keys,settings,conversations:sanitizeProfileConversations(parsed.conversations)};
  // Layout files exported before emojis were included leave the current emojis alone.
  const emojis=Object.hasOwn(parsed,'emojis')?sanitizeTrackLayoutEmojis(parsed.emojis):null;
  return {kind:'layout',keys,settings,conversations:emojis&&Object.fromEntries(Object.entries(emojis).map(([key,emoji])=>[key,{emoji}]))};
}
function applyProfileSettings(settings,keys=PROFILE_KEYS,storage=localStorage){
  for(const key of keys){if(Object.hasOwn(settings,key))storage.setItem(key,settings[key]);else storage.removeItem(key);}
}
function blobToBase64(blob){
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).slice(String(reader.result).indexOf(',')+1));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
}
function base64ToBlob(data,type){
  const bytes=atob(data),out=new Uint8Array(bytes.length);
  for(let i=0;i<bytes.length;i++)out[i]=bytes.charCodeAt(i);
  return new Blob([out],{type});
}
// Every conversation with a record, an emoji or a sound, old-style ones included.
async function profileConversationKeys(){
  const keys=new Set([...Object.keys(channelEmojis),...Object.keys(channelSoundKeys),...Object.keys(channelSoundModes)]);
  for(const [key] of await channelAudioStore.getAllRecords())keys.add(key);
  return keys;
}
async function currentProfileConversations(){
  const conversations={};
  for(const key of await profileConversationKeys()){
    const record=await readConversationRecord(key),mode=window.ChannelAudio.soundMode(record.mode,!!record.blob);
    conversations[key]={emoji:record.emoji||'',mode,...(mode==='custom'&&record.blob?{sound:{type:record.blob.type,data:await blobToBase64(record.blob)}}:{})};
  }
  return sanitizeProfileConversations(conversations);
}
// Sets every conversation's emoji to the given one (blank where there is none). With `withSounds` its sound is set
// too (the default where there is none); otherwise it keeps its sound.
async function applyProfileConversations(conversations,withSounds){
  const keys=await profileConversationKeys();for(const key of Object.keys(conversations))keys.add(key);
  const emojis={};
  for(const key of keys){
    const wanted=conversations[key]||{},record=await readConversationRecord(key),emoji=wanted.emoji||'';
    if(emoji)emojis[key]=emoji;
    const mode=withSounds?(wanted.mode||'default'):record.mode;
    const blob=withSounds?(mode==='custom'?base64ToBlob(wanted.sound.data,wanted.sound.type):null):(record.blob||null);
    if((record.emoji||'')===emoji && record.mode===mode && (record.blob||null)===blob)continue;
    await channelAudioStore.saveRecord(key,record.revision,{blob,mode,emoji},record.legacyKey);
  }
  localStorage.setItem('farscape.channel-emojis.v1',JSON.stringify(emojis));
  try{localStorage.setItem('farscape.conversation-records.changed.v1',String(Date.now())+Math.random());}catch{}
}
function saveProfileState(){persistTrackOrder();persistTrackGroups();try{localStorage.setItem(TRACK_COLOR_STORAGE,JSON.stringify(trackColorOverrides));}catch{}}
async function currentProfile(){
  saveProfileState();
  try{return profileExport(localStorage,await currentProfileConversations());}
  catch{$('profileStatus').textContent='The settings could not be read from this browser’s storage.';return null;}
}
$('profileExport').onclick=async()=>{
  const profile=await currentProfile();if(!profile)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(profile,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=`farscape-profile-${new Date().toISOString().slice(0,10)}.json`;
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  $('profileStatus').textContent='Profile exported.';
};
$('profileImport').onclick=()=>$('profileFile').click();
// Replaces this browser's settings with a parsed profile or layout, from a file or the server, and reloads.
async function applyLoadedProfile(profile,source='this profile'){
  const question=profile.kind==='profile'
    ?`Replace all of this browser’s settings, track layout, groups, emojis and sounds with ${source}? The page will reload.`
    :`Replace the current track order, colours, heights, hidden tracks${profile.conversations?', emojis':''} and groups with this layout? The page will reload.`;
  if(!confirm(question))return;
  try{if(profile.conversations)await applyProfileConversations(profile.conversations,profile.kind==='profile');}
  catch(err){$('profileStatus').textContent=`Import failed while saving emojis and sounds: ${err.message||err}`;return;}
  try{applyProfileSettings(profile.settings,profile.keys);}catch{$('profileStatus').textContent='Import failed: the settings could not be saved in this browser.';return;}
  profileReloading=true;location.reload();
}
$('profileFile').onchange=async()=>{
  const file=$('profileFile').files[0];$('profileFile').value='';if(!file)return;
  let profile;
  try{profile=parseProfile(await file.text());}catch(err){$('profileStatus').textContent=`Import failed: ${err.message}`;return;}
  await applyLoadedProfile(profile);
};
// The server keeps named profiles in its data folder, so every browser using it can load the same settings. Export
// and Import stay for backups. Demo mode has no server to keep them.
let serverProfiles=[];
const profileNameHex=name=>[...new TextEncoder().encode(name)].map(b=>b.toString(16).padStart(2,'0')).join('');
async function serverProfileError(response,fallback){
  try{const body=await response.json();if(body?.error)return body.error;}catch{}
  return fallback;
}
async function refreshServerProfiles(select){
  const list=$('profileServerList'),wanted=select??list.value;
  serverProfiles=[];
  if(live)try{const response=await fetch('/api/profiles',{cache:'no-store'});if(response.ok)serverProfiles=await response.json();}catch{}
  const options=serverProfiles.map(p=>{const option=document.createElement('option');option.value=p.name;option.textContent=`${p.name} · ${new Date(p.saved*1000).toLocaleString()}`;return option;});
  if(!options.length){const option=document.createElement('option');option.value='';option.textContent=live?'No profiles saved yet':'Needs a Farscape server';options.push(option);}
  list.replaceChildren(...options);
  if(serverProfiles.some(p=>p.name===wanted))list.value=wanted;
  for(const id of ['profileServerList','profileLoadServer','profileDeleteServer'])$(id).disabled=!serverProfiles.length;
}
// Picking a saved profile puts its name in the box, so saving again updates it.
$('profileServerList').onchange=()=>{$('profileServerName').value=$('profileServerList').value;};
async function postServerProfile(body){
  const response=await fetch('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw new Error(await serverProfileError(response,`the server answered ${response.status}`));
}
$('profileSaveServer').onclick=async()=>{
  if(!live){$('profileStatus').textContent='Saving to the server needs a Farscape server; demo mode has none.';return;}
  const name=$('profileServerName').value.trim();
  if(!name){$('profileStatus').textContent='Type a name for the profile first.';$('profileServerName').focus();return;}
  await refreshServerProfiles();
  if(serverProfiles.some(p=>p.name===name) && !confirm(`Replace the profile “${name}” saved on the server with this browser’s settings?`))return;
  const profile=await currentProfile();if(!profile)return;
  $('profileStatus').textContent=`Saving “${name}” to the server…`;
  try{await postServerProfile({name,profile});$('profileStatus').textContent=`Saved “${name}” to the server.`;}
  catch(err){$('profileStatus').textContent=`Save failed: ${err instanceof TypeError?'the server could not be reached':err.message}.`;}
  await refreshServerProfiles(name);
};
$('profileLoadServer').onclick=async()=>{
  const name=$('profileServerList').value;if(!live || !name)return;
  let profile,saved;
  try{
    const response=await fetch(`/api/profile?name=${profileNameHex(name)}`,{cache:'no-store'});
    if(!response.ok){$('profileStatus').textContent=`Load failed: ${await serverProfileError(response,`the server answered ${response.status}`)}.`;return;}
    const text=await response.text();
    profile=parseProfile(text);saved=Date.parse(JSON.parse(text).exported);
  }catch(err){$('profileStatus').textContent=`Load failed: ${err instanceof TypeError?'the server could not be reached':err.message}`;return;}
  await applyLoadedProfile(profile,`the profile “${name}” saved on the server${Number.isFinite(saved)?` on ${new Date(saved).toLocaleString()}`:''}`);
};
$('profileDeleteServer').onclick=async()=>{
  const name=$('profileServerList').value;if(!live || !name)return;
  if(!confirm(`Delete the profile “${name}” from the server? Browsers that loaded it keep their settings.`))return;
  try{await postServerProfile({name,delete:true});$('profileStatus').textContent=`Deleted “${name}” from the server.`;}
  catch(err){$('profileStatus').textContent=`Delete failed: ${err instanceof TypeError?'the server could not be reached':err.message}.`;}
  await refreshServerProfiles();
};
$('profileReset').onclick=async()=>{
  if(!confirm('Reset every setting to its default: theme, display, clock, gestures, shortcuts, track layout, groups, emojis and sounds? Favourite messages are kept. Export a profile first if you may want them back. The page will reload.'))return;
  try{await applyProfileConversations({},true);}catch(err){$('profileStatus').textContent=`Reset failed while clearing emojis and sounds: ${err.message||err}`;return;}
  try{applyProfileSettings({});}catch{$('profileStatus').textContent='Reset failed: the settings could not be cleared in this browser.';return;}
  profileReloading=true;location.reload();
};
$('showCollapsedGroupMessages').checked=showCollapsedGroupMessages;
$('showCollapsedGroupMessages').onchange=()=>{setShowCollapsedGroupMessages($('showCollapsedGroupMessages').checked);timeline();refreshPlaybackQueue();};
$('showTrackHeightButtons').onchange=()=>{showTrackHeightButtons=$('showTrackHeightButtons').checked;try{localStorage.setItem('showTrackHeightButtons',showTrackHeightButtons?'on':'off');}catch{};timeline();};
$('zoomArrowsEnabled').checked=zoomArrowsEnabled;
$('zoomArrowsEnabled').onchange=()=>{zoomArrowsEnabled=$('zoomArrowsEnabled').checked;$('messageZoomDialog').classList.toggle('no-arrows',!zoomArrowsEnabled);try{localStorage.setItem('zoomArrowsEnabled',zoomArrowsEnabled?'on':'off');}catch{}};
$('swapMessageGestures').checked=messageGestures==='swap';
$('tooltipsEnabled').checked=tooltipsEnabled;
$('tooltipsEnabled').onchange=()=>{tooltipsEnabled=$('tooltipsEnabled').checked;if(!tooltipsEnabled){hideMessageTooltip();$('titleTooltip').hidden=true;}try{localStorage.setItem('tooltipsEnabled',tooltipsEnabled?'on':'off');}catch{}};
$('trackClickAction').value=trackClickAction;
$('trackClickAction').onchange=()=>{trackClickAction=$('trackClickAction').value==='compose'?'compose':'select';try{localStorage.setItem('trackClickAction',trackClickAction);}catch{}};
$('swapMessageGestures').onchange=()=>{messageGestures=$('swapMessageGestures').checked?'swap':'standard';try{localStorage.setItem('messageGestures',messageGestures);}catch{}};
$('playbackClockStyle').value=playbackClockStyle;
$('playbackClockColor').value=playbackClockColor||'#f5e7bb';applyPlaybackClockColor();
$('playbackClockColor').oninput=()=>{playbackClockColor=$('playbackClockColor').value.toLowerCase();try{localStorage.setItem(CLOCK_COLOR_STORAGE,playbackClockColor);}catch{}applyPlaybackClockColor();};
$('playbackClockColorReset').onclick=()=>{playbackClockColor='';$('playbackClockColor').value='#f5e7bb';try{localStorage.removeItem(CLOCK_COLOR_STORAGE);}catch{}applyPlaybackClockColor();};
$('playbackClockStyle').onchange=()=>{ playbackClockStyle=playbackClockStyles.includes($('playbackClockStyle').value)?$('playbackClockStyle').value:'classic'; try{localStorage.setItem('meshcore.timeline.clock-style.v1',playbackClockStyle);}catch{} updateTimeReadout(); };
$('timeFormat').value=timeFormat;
$('timeFormat').onchange=()=>{ timeFormat=$('timeFormat').value; try{localStorage.setItem('timeFormat',timeFormat);}catch{} updateSystemClock(); if(mode==='chat') chat(); else timeline(); };
$('transport').onchange=transport;
window.addEventListener('storage',refreshConversationPreferences);
window.addEventListener('beforeunload',()=>{if(profileReloading)return;persistTrackOrder();try{localStorage.setItem(TRACK_COLOR_STORAGE,JSON.stringify(trackColorOverrides));}catch{}});
$('settingsClose').onclick=()=> $('radio').close();
$('radioButton').onclick=()=>{ for (const el of $('radio').querySelectorAll('[data-edited]')) delete el.dataset.edited; $('radio').showModal(); prefillConnectionForm(lastState?.link); transport(); refresh(); selectSettingsPage($('radio').dataset.page && !hardwareSettingsPage($('radio').dataset.page)?$('radio').dataset.page:(radioReady?($('radio').dataset.page||'radio'):'connection')); };
function command(id,op,fields=()=>({})) {
  $(id).onclick=async()=>{try{await action(op,fields());$('radioError').textContent='Request queued';await refresh();}catch(err){$('radioError').textContent=err.message;}};
}
command('connect','connect',()=>({transport:$('transport').value,endpoint:$('transport').value==='tcp'?$('endpoint').value.trim():$('devices').value,pin:Number($('pin').value)}));
command('disconnect','disconnect'); command('forget','forget'); command('scan','scan'); command('syncClock','clock'); command('advert','advert'); command('floodAdvert','advert',()=>({flood:true})); command('saveName','name',()=>({name:$('nodeName').value}));
for (const id of ['nodeName','frequency','bandwidth','sf','cr','power','lat','lon','repeat']) $(id).addEventListener('input',()=>$(id).dataset.edited='1');
command('saveRf','rf',()=>({frequency:Math.round($('frequency').valueAsNumber*1000),bandwidth:Math.round($('bandwidth').valueAsNumber*1000),sf:$('sf').valueAsNumber,cr:$('cr').valueAsNumber,power:$('power').valueAsNumber,repeat:$('repeat').checked}));
command('saveLocation','location',()=>({lat:$('lat').valueAsNumber,lon:$('lon').valueAsNumber}));
command('savePin','pin',()=>({pin:/^(0|[1-9]\d{5})$/.test($('newPin').value) ? Number($('newPin').value) : null}));
command('readClock','read-clock'); command('refreshContacts','refresh-contacts');
refresh(); setInterval(()=>{refresh();if($('radio').open && $('transport').value!=='tcp')devices().catch(()=>{});},1500);

const advanced = $('advanced');
let settingsSignature = '';
async function loadSettings() {
  if (!$('radio').open || !radioReady) { advanced.hidden=true; settingsSignature=''; return; }
  const response=await fetch('/api/settings'); if(!response.ok) return;
  const cfg=await response.json(), signature=JSON.stringify(cfg);
  // Only hold the readback while something is being typed: after a button (Save, Remove)
  // the list must catch up, or a removed channel looks as if it is still there.
  if (signature===settingsSignature || (advanced.contains(document.activeElement) && document.activeElement.matches?.('input,select,textarea'))) return;
  // The readback changes often (battery voltage is re-polled every minute), so keep the
  // sections the user opened and any values they typed but have not saved yet.
  const openGroups=new Set([...advanced.querySelectorAll('details[open]')].map(d=>d.dataset.shortcutScope));
  const editedValues=new Map([...advanced.querySelectorAll('[data-edited]')].map(input=>[input.dataset.fieldKey,input.type==='checkbox'?input.checked:input.value]));
  // Diagnostics read and a key revealed are results, not readback: they stay until hidden or the dialog closes.
  const shownDiagnostics=advanced.querySelector('.advanced-diagnostics')?.textContent||'',shownKey=advanced.querySelector('.exported-key')?.value||'';
  settingsSignature=signature; advanced.hidden=false; advanced.replaceChildren();
  const group=title=>{const d=element('details','');d.dataset.shortcutScope=title;d.open=openGroups.has(title);d.append(element('summary',title)); advanced.append(d); return d;};
  const field=(parent,label,value='',type='text')=>{
    const l=element('label',label+' '), input=element('input',''); input.type=type;
    if(type==='checkbox') input.checked=!!value; else input.value=value;
    input.dataset.fieldKey=`${parent.closest('[data-shortcut-scope]')?.dataset.shortcutScope||''}\n${label}`;
    if(editedValues.has(input.dataset.fieldKey)){const saved=editedValues.get(input.dataset.fieldKey);if(type==='checkbox')input.checked=saved;else input.value=saved;input.dataset.edited='1';}
    for(const event of ['input','change'])input.addEventListener(event,()=>{input.dataset.edited='1';});
    l.append(input); parent.append(l); return input;
  };
  const button=(parent,label,fn)=>{const b=element('button',label);b.dataset.shortcutAction=JSON.stringify([parent.closest('[data-shortcut-scope]')?.dataset.shortcutScope||'advanced',label]); b.onclick=async()=>{
    try { $('radioError').textContent=''; await fn(); } catch(e) { $('radioError').textContent=e.message; }
  }; parent.append(b);};
  const queue=async(op,values)=>{await action(op,values); $('radioError').textContent='Request queued; waiting for device readback';};
  const ask=(phrase,label)=>window.prompt(`${label} Type ${phrase} to continue.`)===phrase;
  const run=(parent,label,op,args)=>button(parent,label,async()=>{await queue(op,args());for(const input of parent.querySelectorAll('[data-edited]'))delete input.dataset.edited;});
  const dev=group('Device information and maintenance');
  dev.append(element('p',[cfg.model,cfg.firmware,cfg.battery ? (cfg.battery[0]/1000).toFixed(2)+' V':null].filter(Boolean).join(' · ')));
  const diagnostics=element('pre',shownDiagnostics,'advanced-diagnostics'); diagnostics.style.whiteSpace='pre-wrap';
  run(dev,'Request telemetry','telemetry',()=>({}));
  if(cfg.console){const cmd=field(dev,'Radio console');run(dev,'Run','cli',()=>({command:cmd.value}));}
  button(dev,'Read diagnostics',async()=>{const d=await action('diagnostics'); (advanced.querySelector('.advanced-diagnostics')||diagnostics).textContent=[...d.telemetry.map(([k,v])=>`${k}: ${v}`),...d.console].join('\n');}); dev.append(diagnostics);
  button(dev,'Reboot radio',async()=>{if(ask('REBOOT','Reboot this companion?'))await queue('reboot',{confirm:'REBOOT'});});
  button(dev,'Factory reset',async()=>{if(ask('RESET','Erase this companion’s settings?'))await queue('reset',{confirm:'RESET'});});
  const adv=group('Routing and tuning');
  if(cfg.pathHash!==null){const h=field(adv,'Path hash bytes (1–3)',cfg.pathHash+1,'number');run(adv,'Save path hash','path-hash',()=>({mode:h.valueAsNumber-1}));}
  if(cfg.scope!==null){const scope=field(adv,'Flood region',cfg.scope);run(adv,'Save region','scope',()=>({name:scope.value}));}
  if(cfg.tuning){const rx=field(adv,'Receive delay base',cfg.tuning[0]/1000,'number'), air=field(adv,'Airtime factor',cfg.tuning[1]/1000,'number');run(adv,'Save tuning','tuning',()=>({rx:Math.round(rx.valueAsNumber*1000),air:Math.round(air.valueAsNumber*1000)}));}
  if(cfg.preferences){const [manual,telemetry,share,acks]=cfg.preferences, node=group('Node preferences');
    const m=field(node,'Limit automatic contact additions',manual,'checkbox'), l=field(node,'Include location in adverts',share,'checkbox'), a=field(node,'Extra ACKs',acks,'checkbox');
    const modes=['Basic','Location','Sensor'].map((label,i)=>{const el=element('select',''); const wrap=element('label',label+' telemetry '); ['Nobody','Favourites','Everyone'].forEach((name,n)=>{const o=element('option',name);o.value=n;el.append(o);}); el.value=Math.min(2,(telemetry>>(i*2))&3);el.dataset.fieldKey=`${node.dataset.shortcutScope}\n${label} telemetry`;if(editedValues.has(el.dataset.fieldKey)){el.value=editedValues.get(el.dataset.fieldKey);el.dataset.edited='1';}el.addEventListener('change',()=>{el.dataset.edited='1';});wrap.append(el);node.append(wrap);return el;});
    const types=cfg.autoadd?['Overwrite oldest non-favourite','Companions','Repeaters','Room servers','Sensors'].map((x,i)=>field(node,x,cfg.autoadd[0]&(1<<i),'checkbox')):[];
    const hops=cfg.autoadd?field(node,'Maximum hops (0 = unlimited)',cfg.autoadd[1],'number'):null;
    run(node,'Save preferences','preferences',()=>({manual:+m.checked,share:+l.checked,acks:+a.checked,basic:+modes[0].value,location:+modes[1].value,sensor:+modes[2].value,config:types.reduce((v,e,i)=>v|(+e.checked<<i),0),hops:hops?.valueAsNumber}));
  }
  const ch=group('Channels');
  for(const [slot,name] of [...cfg.channels,...(cfg.free===null?[]:[[cfg.free,'']])]){
    const row=element('div','','channel-slot');row.dataset.shortcutScope=`Channels:slot:${slot}`;ch.append(row);
    const n=field(row,`Slot ${slot}`,name), key=field(row,'Channel key','','password');
    run(row,name?'Save channel':'Add channel','channel',()=>({slot,name:n.value,key:key.value}));
    if(name){button(row,'Reveal key',async()=>{if(ask('REVEAL','Show this channel key over the LAN?')){const d=await action('channel-key',{slot,confirm:'REVEAL'}); key.value=d.key;key.type='text';}});
      button(row,'Remove from radio',async()=>{const answer=await confirmRemoval({title:`Remove ${name}?`,text:`${name} is removed from the radio; you can add it again with its key or #name.`,history:'Also delete its message history from this service'});if(answer) await queue('channel',{slot,remove:true,confirm:'REMOVE',clearHistory:answer.clearHistory});});}
    // Keep a slot's buttons together beside its fields instead of wrapping under the name.
    const actions=element('div','','channel-slot-actions');actions.append(...row.querySelectorAll(':scope>button'));row.append(actions);
  }
  if(cfg.custom.length){const custom=group('Sensor settings');for(const [name,value] of cfg.custom){const fieldValue=field(custom,name,value);run(custom,'Save '+name,'custom',()=>({name,value:fieldValue.value}));}}
  const identity=group('Identity (private key)'); identity.append(element('p','Anyone who obtains this key can impersonate your node. This LAN connection is not encrypted.'));
  const imported=field(identity,'Import key','','password');
  button(identity,'Replace identity',async()=>{if(ask('IMPORT','Replace this companion identity?')){await queue('key-import',{key:imported.value,confirm:'IMPORT'});imported.value='';delete imported.dataset.edited;}});
  const output=field(identity,'Exported key'); output.readOnly=true; output.classList.add('exported-key'); output.value=shownKey; output.hidden=!shownKey;
  // The panel may be rebuilt while the key is awaited, so write to whichever field is current.
  const keyField=()=>advanced.querySelector('.exported-key')||output;
  button(identity,'Export key',async()=>{if(!ask('EXPORT','Reveal this private key?'))return; await action('key-export',{confirm:'EXPORT'}); for(let i=0;i<10 && $('radio').open;i++){await new Promise(r=>setTimeout(r,400));const d=await action('key-read',{confirm:'EXPORT'});if(d.key){const field=keyField();field.value=d.key;field.hidden=false;return;}}throw Error('No private key received');});
  button(identity,'Hide key',()=>{const field=keyField();field.value='';field.hidden=true;});
}
$('radio').addEventListener('close',()=>{advanced.replaceChildren();settingsSignature='';$('newPin').value='';});
setInterval(()=>{loadSettings().catch(()=>{});},1000);

for (const [id,op] of [['roomJoin','room-login'],['roomLeave','room-logout'],['roomResync','room-resync']]) $(id).onclick=async()=>{
  const destination=channel(), password=$('roomPassword').value;
  $('roomPassword').value='';
  try { await action(op,{destination,password}); if(channel()===destination) $('roomStatus').textContent=op==='room-logout'?'Logged out':'Login requested'; await refresh(); }
  catch(e){if(channel()===destination) $('roomStatus').textContent=e.message;}
};
// Pressing and holding the playhead clock (or right-clicking it, or its context-menu key) opens a box to type a
// date and time; Go centres the timeline there and puts the cue and playhead on it. A plain click still cycles precision.
let clockHoldTimer=0,clockHoldFired=false;
// Times are local when connected; demo timestamps count from 14:00 UTC on 1 Jan 2000, as the clock shows them.
const DEMO_CLOCK_BASE=Date.UTC(2000,0,1,14,0,0);
function clockJumpValue(seconds,connected=live){
  const d=new Date(connected?seconds*1000:DEMO_CLOCK_BASE+seconds*1000),pad=n=>String(n).padStart(2,'0');
  const [y,mo,da,h,mi,se]=connected?[d.getFullYear(),d.getMonth(),d.getDate(),d.getHours(),d.getMinutes(),d.getSeconds()]:[d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),d.getUTCHours(),d.getUTCMinutes(),d.getUTCSeconds()];
  return `${y}-${pad(mo+1)}-${pad(da)}T${pad(h)}:${pad(mi)}:${pad(se)}`;
}
function parseClockJumpValue(value,connected=live){
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value||'');
  if(!m)return NaN;
  const parts=[Number(m[1]),Number(m[2])-1,Number(m[3]),Number(m[4]),Number(m[5]),Number(m[6]||0)];
  return connected?new Date(...parts).getTime()/1000:(Date.UTC(...parts)-DEMO_CLOCK_BASE)/1000;
}
function openClockJump(){
  const form=$('clockJump'),input=$('clockJumpInput'),clock=$('playheadClock');
  const current=liveTrack?Date.now()/1000:Number.isFinite(playheadTime)?playheadTime:visibleTimeMidpoint();
  input.value=clockJumpValue(Number.isFinite(current)?current:Date.now()/1000);
  $('clockJumpStatus').textContent='';form.hidden=false;
  const rect=clock.getBoundingClientRect(),width=form.offsetWidth,height=form.offsetHeight;
  form.style.left=`${Math.max(8,Math.min(window.innerWidth-width-8,rect.left+rect.width/2-width/2))}px`;
  form.style.top=`${rect.bottom+8+height>window.innerHeight-8?Math.max(8,rect.top-height-8):rect.bottom+8}px`;
  input.focus();
}
function closeClockJump(restoreFocus=true){
  if($('clockJump').hidden)return;
  $('clockJump').hidden=true;
  if(restoreFocus)$('playheadClock').focus({preventScroll:true});
}
function jumpToTime(time){
  if(!Number.isFinite(time))return;
  if(playbackRunning)pausePlayback();
  start=time-span/2;
  setRulerPosition(time);
}
$('playheadClock').addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse' && e.button!==0)return;
  clockHoldFired=false;clearTimeout(clockHoldTimer);
  clockHoldTimer=setTimeout(()=>{clockHoldTimer=0;clockHoldFired=true;openClockJump();},500);
});
for(const type of ['pointerup','pointerleave','pointercancel'])$('playheadClock').addEventListener(type,()=>{clearTimeout(clockHoldTimer);clockHoldTimer=0;});
$('playheadClock').addEventListener('contextmenu',e=>{e.preventDefault();clearTimeout(clockHoldTimer);clockHoldTimer=0;if($('clockJump').hidden)openClockJump();});
$('clockJump').addEventListener('submit',e=>{
  e.preventDefault();
  const time=parseClockJumpValue($('clockJumpInput').value);
  if(!Number.isFinite(time)){$('clockJumpStatus').textContent='Enter a date and time.';$('clockJumpInput').focus();return;}
  closeClockJump();jumpToTime(time);
});
$('clockJumpCancel').onclick=()=>closeClockJump();
$('clockJump').addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeClockJump();}});
document.addEventListener('pointerdown',e=>{if(!$('clockJump').hidden && !e.target.closest?.('#clockJump,#playheadClock'))closeClockJump(false);},true);
// Message tooltips are drawn by the page, in larger type than the browser's own `title` tooltips. They appear
// once the mouse rests on a clip, follow the clip's text if it changes (live and playback updates), and go away as
// soon as the mouse moves; resting again shows them again.
const TOOLTIP_MOVE_SLOP=4;
let messageTooltipClip=null,messageTooltipTimer=0,messageTooltipPoint={x:0,y:0};
// Live and playback updates rewrite a clip's text in place; an open tooltip follows it.
const messageTooltipObserver=new MutationObserver(()=>{if(messageTooltipClip)showMessageTooltip(messageTooltipClip);});
function showMessageTooltip(clip){
  const tip=$('messageTooltip'),text=clip?.dataset.tip;
  if(!tooltipsEnabled || !clip?.isConnected || !text){hideMessageTooltip();return;}
  if(messageTooltipClip!==clip){messageTooltipObserver.disconnect();messageTooltipObserver.observe(clip,{attributes:true,attributeFilter:['data-tip']});}
  messageTooltipClip=clip;tip.textContent=text;
  // Dressed like the message it previews: its colours, edges and text margin, in the tooltip's larger type.
  const look=getComputedStyle(clip);tip.style.cssText='';
  for(const property of ['background','color','border-top','border-right','border-bottom','border-left','padding-top','padding-right','padding-bottom','padding-left','font-family'])tip.style.setProperty(property,look.getPropertyValue(property));
  tip.hidden=false;
  const width=tip.offsetWidth,height=tip.offsetHeight,{x,y}=messageTooltipPoint;
  tip.style.left=`${Math.max(8,Math.min(window.innerWidth-width-8,x+12))}px`;
  tip.style.top=`${y+20+height>window.innerHeight-8?Math.max(8,y-height-12):y+20}px`;
}
function hideMessageTooltip(){
  clearTimeout(messageTooltipTimer);messageTooltipTimer=0;messageTooltipClip=null;messageTooltipObserver.disconnect();
  $('messageTooltip').hidden=true;
}
$('board').addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  const clip=e.target.closest?.('.clip');
  if(!clip || clip===messageTooltipClip)return;
  hideMessageTooltip();messageTooltipPoint={x:e.clientX,y:e.clientY};
  messageTooltipTimer=setTimeout(()=>{messageTooltipTimer=0;showMessageTooltip(clip);},450);
});
$('board').addEventListener('pointermove',e=>{
  if(e.pointerType!=='mouse')return;
  if(messageTooltipClip && Math.hypot(e.clientX-messageTooltipPoint.x,e.clientY-messageTooltipPoint.y)<=TOOLTIP_MOVE_SLOP)return;
  hideMessageTooltip();
  const clip=e.target.closest?.('.clip');if(!clip)return;
  messageTooltipPoint={x:e.clientX,y:e.clientY};
  messageTooltipTimer=setTimeout(()=>{messageTooltipTimer=0;showMessageTooltip(clip);},450);
});
$('board').addEventListener('pointerout',e=>{
  const clip=e.target.closest?.('.clip');
  if(clip && !clip.contains(e.relatedTarget))hideMessageTooltip();
});
for(const type of ['pointerdown','wheel','keydown'])document.addEventListener(type,hideMessageTooltip,{capture:true,passive:true});
document.addEventListener('scroll',hideMessageTooltip,{capture:true,passive:true});
// Button and control tooltips (`title`) are drawn the same way, because the browser's own cannot be made larger. While
// the mouse is over an element its title is held in data-tooltip-title, so the browser does not show its small one
// as well; it is put back when the mouse leaves. Text written to `title` meanwhile is moved there too. Like message
// tooltips, they hide when the mouse moves and come back once it rests.
// Over a message the message's own tooltip shows: a title held from the bar or lane under it waits until the mouse
// leaves the message, so the two never show together.
let titleTooltipElement=null,titleTooltipTimer=0,titleTooltipPoint={x:0,y:0},titleTooltipOverClip=false;
function pauseTitleTooltip(){clearTimeout(titleTooltipTimer);titleTooltipTimer=0;$('titleTooltip').hidden=true;}
const titleTooltipObserver=new MutationObserver(()=>{
  const el=titleTooltipElement;if(!el)return;
  if(el.hasAttribute('title')){el.setAttribute('data-tooltip-title',el.getAttribute('title'));el.removeAttribute('title');}
  if(!$('titleTooltip').hidden)showTitleTooltip();
});
function showTitleTooltip(){
  const el=titleTooltipElement,tip=$('titleTooltip'),text=el?.getAttribute('data-tooltip-title');
  if(!tooltipsEnabled || !el?.isConnected || !text){tip.hidden=true;return;}
  // A modal dialog sits above the page, so the tooltip goes inside it to be seen.
  const host=el.closest('dialog[open]')||document.body;if(tip.parentNode!==host)host.appendChild(tip);
  tip.textContent=text;tip.hidden=false;
  const box=el.getBoundingClientRect(),width=tip.offsetWidth,height=tip.offsetHeight;
  tip.style.left=`${Math.max(8,Math.min(window.innerWidth-width-8,box.left+box.width/2-width/2))}px`;
  tip.style.top=`${box.bottom+8+height>window.innerHeight-8?Math.max(8,box.top-height-8):box.bottom+8}px`;
}
function hideTitleTooltip(){
  clearTimeout(titleTooltipTimer);titleTooltipTimer=0;titleTooltipObserver.disconnect();
  const el=titleTooltipElement;titleTooltipElement=null;$('titleTooltip').hidden=true;
  if(el?.hasAttribute('data-tooltip-title')){if(!el.hasAttribute('title'))el.setAttribute('title',el.getAttribute('data-tooltip-title'));el.removeAttribute('data-tooltip-title');}
}
document.addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  titleTooltipOverClip=!!e.target?.closest?.('.clip');
  if(titleTooltipOverClip && titleTooltipElement)pauseTitleTooltip();
  const el=e.target.closest?.('[title]');
  if(!el || el===titleTooltipElement || el.closest('.clip'))return;
  hideTitleTooltip();titleTooltipElement=el;titleTooltipPoint={x:e.clientX,y:e.clientY};
  el.setAttribute('data-tooltip-title',el.getAttribute('title'));el.removeAttribute('title');
  titleTooltipObserver.observe(el,{attributes:true,attributeFilter:['title']});
  if(!titleTooltipOverClip)titleTooltipTimer=setTimeout(()=>{titleTooltipTimer=0;showTitleTooltip();},450);
},true);
document.addEventListener('pointerout',e=>{const el=titleTooltipElement;if(el && e.target.closest?.('[data-tooltip-title]')===el && !el.contains(e.relatedTarget))hideTitleTooltip();},true);
document.addEventListener('pointermove',e=>{
  const el=titleTooltipElement;if(!el)return;
  if(!el.isConnected){hideTitleTooltip();return;}
  if(e.pointerType!=='mouse')return;
  titleTooltipOverClip=!!e.target?.closest?.('.clip');
  if(titleTooltipOverClip){pauseTitleTooltip();return;}
  const tip=$('titleTooltip');
  if(!tip.hidden && Math.hypot(e.clientX-titleTooltipPoint.x,e.clientY-titleTooltipPoint.y)<=TOOLTIP_MOVE_SLOP)return;
  tip.hidden=true;clearTimeout(titleTooltipTimer);titleTooltipPoint={x:e.clientX,y:e.clientY};
  titleTooltipTimer=setTimeout(()=>{titleTooltipTimer=0;showTitleTooltip();},450);
},{capture:true,passive:true});
for(const type of ['pointerdown','wheel','keydown','scroll'])document.addEventListener(type,()=>{if(!$('titleTooltip').hidden || titleTooltipTimer)hideTitleTooltip();},{capture:true,passive:true});
