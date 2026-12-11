// Settings: grouped sections down the side on wide screens, with the old Display tab split into smaller pages.
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('fs');
const html=fs.readFileSync(__dirname+'/index.html','utf8');const app=fs.readFileSync(__dirname+'/app.js','utf8');
const nav=html.slice(html.indexOf('<nav id="radioTabs"'),html.indexOf('</nav>',html.indexOf('<nav id="radioTabs"')));
const tabs=[...nav.matchAll(/data-settings-tab="(\w+)"/g)].map(m=>m[1]);
const pages=[...html.matchAll(/data-settings-page="(\w+)"/g)].map(m=>m[1]);
test('every section has one tab and one page, and the old Display page is gone',()=>{
 assert.deepEqual([...tabs].sort(),[...pages].sort());
 assert.equal(new Set(tabs).size,tabs.length);
 assert.ok(!tabs.includes('display'));
 for(const page of ['appearance','messages','timeline','clocks','profile'])assert.ok(tabs.includes(page),page);
});
// The site has no software updates page: visitors get each new version when the host updates the site.
test('tabs are grouped: companion, then this browser',()=>{
 const groups=[...nav.matchAll(/<span class="settings-nav-group" aria-hidden="true">([^<]+)<\/span>/g)].map(m=>m[1]);
 assert.deepEqual(groups,['Companion','This browser']);
 const after=name=>nav.slice(nav.indexOf(`>${name}</span>`)).match(/data-settings-tab="(\w+)"/)[1];
 assert.equal(after('Companion'),'connection');assert.equal(after('This browser'),'appearance');
 assert.ok(!tabs.includes('updates'));
 assert.match(nav,/data-settings-tab="connection" aria-pressed="true"/,'opens on Connection');
});
test('each option sits on the page it belongs to',()=>{
 const page=name=>{const at=html.indexOf(`data-settings-page="${name}"`);return html.slice(at,html.indexOf('</section>',at));};
 const where={appearance:['themeStyle','colorScheme','vividTimeline','noExtraPadding','messageOutlines','messageEdgeHighlights','buttonOutlines','ownBubbleColor','distinctSenderColors','pageColorPicker'],
  messages:['messageStacking','favoriteMessageEmoji','showBottomComposer','largeBubblesOnly','swapMessageGestures','zoomArrowsEnabled','tooltipsEnabled','tooltipFade'],
  timeline:['trackClickAction','timelineGridLines','showTrackHeightButtons','jumpZoom','channelLabelMode','compactTrackColumn','hideChannelNamesMobile','channelEmojiSize','channelEmojiFamily','channelEmojiAutofill','rulerDayNight','rulerPlayheadClock'],
  clocks:['timeFormat','playbackClockStyle','playbackClockColor','playheadClockSide','smallMeridiem','headerClockSeconds','headerClockPhones'],
  profile:['profileExport','profileImport','profileReset','profileFile']};
 for(const [name,ids] of Object.entries(where))for(const id of ids){assert.ok(page(name).includes(`id="${id}"`),`${id} on ${name}`);assert.equal(html.split(`id="${id}"`).length,2,`${id} once`);}
});
// Profiles live in files the visitor exports and imports: there is no server to keep named ones.
test('the Profile page has no list of profiles saved on a server',()=>{
 assert.doesNotMatch(html+app,/profileServer|refreshServerProfiles|\/api\/profile/);
 assert.doesNotMatch(app,/page==='display'/);
});
test('wide screens show the sections as a sidebar; narrow ones keep the tabs across the top',()=>{
 assert.match(html,/\.settings-nav-group\{display:none\}/);
 assert.match(html,/@media\(min-width:760px\) and \(min-height:501px\)\{\n #radio\[open\]\{display:grid;grid-template-columns:176px minmax\(0,1fr\)/);
 assert.match(html,/\.settings-cards:not\(\[hidden\]\)\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,270px\),1fr\)\)/);
});

test('every settings section button has a decorative icon drawn like the header icons',()=>{
 const buttons=[...nav.matchAll(/<button type="button" data-settings-tab="(\w+)"[^>]*>(.*?)<\/button>/g)];
 assert.equal(buttons.length,12);
 for(const [,tab,inner] of buttons){
  assert.match(inner,/^<svg class="settings-tab-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">.+<\/svg>[A-Z][a-z]+$/,`${tab} has an icon before its name`);
 }
 const icons=buttons.map(([,,inner])=>inner.split('</svg>')[0]);
 assert.equal(new Set(icons).size,icons.length,'no two sections share an icon');
 assert.match(html,/\.settings-tab-icon\{[^}]*stroke:currentColor;stroke-width:var\(--style-icon-weight,1\.8\)/);
});
