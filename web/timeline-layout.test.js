import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('./app.js', import.meta.url), 'utf8');

test('moves the playhead time box into the existing cue toolbar slot', () => {
  const controls = html.match(/<div class="tools" id="controls">([\s\S]*?)<\/div><\/div><p id="timelineNotice"/)?.[1] ?? '';
  assert.ok(!controls.includes('id="setCue"'));
  assert.equal((controls.match(/playheadTimeDisplay/g)||[]).length, 1);
  assert.match(controls, /id="playheadTimeDisplay"[\s\S]*?id="playToggle"/, 'time box is immediately before the play button');
  assert.ok(!controls.includes('id="cueLabel"'));
  assert.doesNotMatch(controls, /LOCAL TIME/i);
  assert.match(source, /const ruler = .*row\(''\)/);
  assert.doesNotMatch(source, /row\('Local time'\)/);
});

test('keeps the live edge one time-box width from the right edge', () => {
  assert.match(html, /--live-edge-gap:min\(340px,calc\(100vw - 170px\)\)/);
  assert.match(html, /right:var\(--live-marker-right,var\(--live-edge-gap\)\)/);
});

test('preserves the existing timeline controls and track header layout', () => {
  for (const id of ['previousMessage','nextMessage','showAll','playToggle','playbackSpeed','stopPlayback','followToggle','liveToggle','timelineNewChat']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.doesNotMatch(html, /id="trackSearch"/);
  assert.match(html, /<header id="pageHeader"><strong><span class="brand-wordmark"[^>]*>Farscape<\/span><\/strong><small id="connection"/);
  assert.match(html, /id="nextMessage"[\s\S]*?data-op="reset"/);
  assert.ok(html.includes('id="timelineChatDialog"'));
  assert.ok(html.includes('id="timelineChatTarget"'));
  assert.match(source, /\$\('timelineChatDialog'\)\.showModal\(\)/);
  assert.match(source, /\$\('timelineChatDialog'\)\.close\(\); showConversationTrack\(Number\(value\)\);/);
  assert.match(source, /function showConversationTrack\(id\)\{\n  activeChannel=id;/);
  assert.match(source, /header\.append\(title,picker,actions,heightControls\)/);
  assert.match(source, /actions\.append\(reorder,hide,colorButton\)/);
  assert.match(html, /\.track-header\{position:sticky;left:0;z-index:2;display:flex;flex-direction:column/);
  assert.match(source, /liveMarkerFraction/);
  assert.match(source, /liveMarkerFraction = \.5/);
  assert.match(source, /start=now-span\*liveMarkerFraction/);
  assert.match(source, /liveMarkerFraction=Math\.max/);
  assert.match(source, /now\.style\.left=`\$\{liveMarkerFraction\*100\}%`/);
  assert.match(html, /id="collapseHeader"/);
  assert.match(html, /id="collapseToolbar"/);
  assert.match(source, /header-collapsed/);
  assert.match(html, /id="messageActionCopy"/);
  assert.match(html, /id="messageActionReply"/);
  assert.match(source, /showMessageActionsBubble/);
  assert.match(source, /messageActionReply\.onclick=[\s\S]*?openTimelineComposer\(message\[0\]/);
  assert.match(source, /messageActionCopy/);
  assert.match(source, /messageActionsBubble[\s\S]*contains/);
  assert.match(source, /toolbar-collapsed/);
  assert.match(source, /function keyboardTargetIsTextEntry/);
  assert.match(source, /keyboardTargetIsTextEntry\(e\.target\)/);
  assert.match(source, /window\.handleTimelineShortcut\(e\)/);
  const shortcuts=readFileSync(new URL('./button-shortcuts.js',import.meta.url),'utf8');
  for(const key of ["'J'","'K'","'L'","'T'","'ArrowLeft'","'ArrowRight'","'Home'","'End'","'F'","'+'","'='","'-'","'_'"])assert.ok(shortcuts.includes(key),key);
  assert.match(shortcuts, /playbackRunning\?adjustPlaybackSpeed\(-1\):seekPlayback\(-1\)/);
  assert.match(shortcuts, /playbackRunning\?adjustPlaybackSpeed\(1\):seekPlayback\(1\)/);
  assert.match(source, /if\(!Number\.isFinite\(cueTime\)\) setCuePoint\(\)/);
  for (const tab of ['appearance','messages','timeline','clocks','profile']) assert.match(html, new RegExp(`data-settings-tab="${tab}"`));
  assert.match(html, /data-settings-tab="shortcuts"/);
  assert.match(html, /id="timeFormat"/);
  assert.match(html, /id="themeStyle"/);
  assert.match(html, /id="colorScheme"/);
  assert.match(html, /id="showBottomComposer"/);
  assert.match(html, /id="swapMessageGestures"/);
  assert.doesNotMatch(html, /id="(single|double)ClickEnabled"/);
  assert.match(html, /id="hideChannelNamesMobile"/);
  assert.match(source, /hideChannelNamesMobile/);
  assert.match(source, /tap\.count===3/);
  assert.doesNotMatch(source, /(single|double)ClickEnabled/);
  assert.match(source, /clickTimer=window\.setTimeout\(\(\)=>\{clickTimer=0;selectTimelineMessage\(b\.renderedMessage\);\},280\)/);
  assert.match(source, /b\.addEventListener\('dblclick'/);
  assert.match(source, /showMessageActionsBubble\(b\.renderedMessage,b\)/);
  assert.match(source, /openTimelineComposer\(state.channel,point\)/);
  assert.match(html, /height:0;padding:0/);
  assert.match(html, /#board \.row:first-child \.lane\{overflow:visible\}/);
  assert.match(html, /\.ruler-collapse-controls\{position:sticky;left:8px/);
  assert.match(html, /title="Collapse header" aria-label="Collapse header"/);
  assert.match(html, /title="Collapse toolbar" aria-label="Collapse toolbar"/);
  assert.match(html, /value="modern"/);
  assert.match(html, /value="standard"/);
  assert.match(source, /'standard-light'/);
  assert.match(source, /localStorage\.getItem\('themeChoice'\)/);
  assert.match(source, /'modern-light':\['modern','standard-light'\]/);
  assert.match(html, /id="shortcutReference"/);
  assert.match(source, /localStorage\.getItem\('timeFormat'\)/);
  assert.match(source, /hour12:timeFormat==='12'/);
  assert.match(source, /const tickLabel = .*now \? 'NOW'/);
  assert.match(source, /if\(liveTrack && hadTimeline && previous===undefined\) b\.classList\.add\('live-enter'\)/);
  assert.match(html, /\.live-enter\{animation:timeline-message-fade-in \.5s/);
  assert.match(html, /\.tick:last-child\{transform:translateX\(-100%\)\}/);
  assert.match(source, /slider\.id='zoomSlider'/);
  assert.doesNotMatch(html, /data-op="(?:in|out|day)"/);
  assert.match(html, /backdrop-filter:blur\(14px\)/);
  assert.match(html, /dialog::backdrop\{background:transparent\}/);
});
