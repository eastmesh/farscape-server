import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
test('each theme style has its own icon and control signature independent of palette',()=>{
 for(const theme of ['modern','original','logic','mixer','studio80']) {
  assert.match(html,new RegExp(`html\\[data-theme="${theme}"\\]\\{[^}]*--style-icon-weight:`));
  assert.match(html,new RegExp(`html\\[data-theme="${theme}"\\]\\{[^}]*--style-icon-cap:`));
  assert.match(html,new RegExp(`html\\[data-theme="${theme}"\\]\\{[^}]*--style-icon-size:`));
  assert.match(html,new RegExp(`html\\[data-theme="${theme}"\\]\\{[^}]*--style-icon-join:`));
 }
 assert.match(html,/stroke-linejoin:var\(--style-icon-join\)/);
 assert.match(html,/html:root\[data-theme="original"\] #controls \.icon-button\{[^}]*min-width:32px;min-height:32px/);
 assert.match(html,/html:root\[data-theme="modern"\] #controls \.icon-button svg\{[^}]*stroke-width:var\(--style-icon-weight/);
 assert.match(html,/html:root\[data-theme="modern"\] #controls \.icon-button\{border-radius:var\(--style-control-radius/);
 assert.match(html,/data-color-scheme\^="aurora"/);
 assert.match(html,/html\[data-color-scheme="aurora-dark"\]\{/);
});
test('theme style cues decorate the toolbar without replacing accessible labels',()=>{
 assert.match(html,/html\[data-theme="original"\] \.timeline-toolbar::before/);
 assert.match(html,/html\[data-theme="logic"\] \.timeline-toolbar::before/);
 assert.match(html,/html\[data-theme="mixer"\] #controls \.icon-button::after/);
 assert.match(html,/html\[data-theme="studio80"\] \.timeline-toolbar::before/);
 assert.match(html,/html:root\[data-theme="studio80"\] #controls #playToggle::after/);
 assert.match(html,/html:root\[data-theme="studio80"\] #controls #playToggle\[aria-pressed=true\]::after/);
 for(const id of ['showAll','playToggle','liveToggle','singleLineTracks']) assert.match(html,new RegExp(`id="${id}"[^>]*aria-label=`));
});
test('toolbar controls remain in labeled semantic groups',()=>{
 const groups=[...html.matchAll(/<div class="control-group control-group--([^"]+)" role="group" aria-label="([^"]+)">([\s\S]*?)<\/div>/g)];
 assert.deepEqual(groups.map(([,name,label])=>[name,label]),[
  ['navigation','Track navigation controls'],
  ['track-height','Track height controls'],
  ['transport','Message playback controls'],
  ['tracking','Timeline tracking controls']
 ]);
 const ids=groups.map(([, , ,content])=>[...content.matchAll(/id="([^\"]+)"/g)].map(([,id])=>id));
 assert.deepEqual(ids,[
  ['timelineNewChat','showAll','timelineViewSelect'],
  ['trackHeightSlider','singleLineTracks'],
  ['playheadClock','playheadTimeDisplay','playToggle','previousMessage','nextMessage','stopPlayback','playbackSpeed'],
  ['followToggle','liveToggle','exitTrackFocus']
 ]);
});
test('Logic, Mixer, and Studio80 use distinct grouped-control treatments',()=>{
 assert.match(html,/html\[data-theme="logic"\] #controls \.control-group/);
 assert.match(html,/html\[data-theme="mixer"\] #controls \.control-group--transport/);
 assert.match(html,/html\[data-theme="studio80"\] #controls \.control-group::before/);
 assert.match(html,/html\[data-theme="studio80"\] #controls \.control-group\{[^}]*var\(--console-accent,var\(--scene-accent\)\)/);
});
