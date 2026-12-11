const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
const app = fs.readFileSync(__dirname + '/app.js', 'utf8');

test('chat has a side panel for chats and devices that shows on computers and tablets, not phones', () => {
  assert.match(html, /<aside id="chatSidebar" aria-label="Chats and devices"><div class="side-tools"><input id="chatSidebarSearch" type="search"[^>]*><button id="chatMarkAllRead" type="button"[^>]*>.*?<\/button><button id="chatSidebarFilterToggle" type="button" aria-expanded="false" aria-controls="chatSidebarFilters"[^>]*>/);
  assert.match(html, /<div id="chatSidebarList"><\/div><\/aside><div class="conversation">/);
  assert.match(html, /#chat>#chatSidebar\{display:none\}/, 'hidden by default, outranking the older #chat aside phone rules');
  const wide = html.split('@media(min-width:700px) and (min-height:501px){')[1]?.split('\n}')[0] || '';
  assert.match(wide, /#chat>#chatSidebar\{display:flex;/);
  assert.match(wide, /#chatPickerOpen\{display:none\}/, 'the Conversations button is not needed beside the panel');
  assert.match(app, /const CHAT_SIDE_PANEL_MEDIA='\(min-width:700px\) and \(min-height:501px\)';/, 'script and CSS agree on when it shows');
  assert.doesNotMatch(html, /#chatSidebar[^{]*:has\(/, 'no :has() (Safari before 15.4)');
});

test('chat redraws the side panel, which is set up after the contacts code it uses', () => {
  assert.match(app, /renderChatSide=\(\)=>\{\};/);
  assert.match(app, /markVisibleChatRead\(id\);\n  syncChatJumpBottom\(\);\n  renderChatSide\(\);\n\}/);
  assert.ok(app.indexOf('renderChatSide=renderChatSidePanel;') > app.indexOf('const CONTACT_TYPES='));
});

function panelContext(extra = {}) {
  const source = app.slice(app.indexOf('function sideDeviceList()'), app.indexOf('function sideAvatar('));
  const context = {Date, String, Number, contacts: new Map(), sideDevices: null, live: true, isOutgoingMessage: m => !!m[7],
    CONTACT_TYPES: {companion: 'Companion', repeater: 'Repeater', room: 'Room server', sensor: 'Sensor', unknown: 'Unknown'},
    heardAgo: () => 'heard just now', ...extra};
  vm.createContext(context);
  vm.runInContext(source, context);
  return context;
}

test('side panel previews name the sender only when there is one', () => {
  const ctx = panelContext();
  assert.equal(ctx.sidePreview([0, 1, 'Gary', 'Good   morning\nmesh']), 'Gary: Good morning mesh');
  assert.equal(ctx.sidePreview([0, 1, '', 'Hi there']), 'Hi there');
  assert.equal(ctx.sidePreview([0, 1, 'Me', 'Sent it', 0, 0, 0, true]), 'You: Sent it');
});

test('side panel describes devices by type, route and when they were heard', () => {
  const ctx = panelContext();
  assert.equal(ctx.sideDeviceDetails({type: 'repeater', hops: 2, lastAdvert: 5}), 'Repeater · 2 hops · heard just now');
  assert.equal(ctx.sideDeviceDetails({type: 'companion', hops: 0, lastAdvert: 5}), 'Companion · direct · heard just now');
  assert.equal(ctx.sideDeviceDetails({type: 'mystery', hops: null, lastAdvert: 0}), 'Unknown');
  const now = Date.now() / 1000;
  assert.equal(ctx.sideDeviceFreshness(0), 'never');
  assert.equal(ctx.sideDeviceFreshness(now - 60), 'recent');
  assert.equal(ctx.sideDeviceFreshness(now - 7200), 'today');
  assert.equal(ctx.sideDeviceFreshness(now - 200000), 'old');
});

test('before the radio list arrives, the conversations stand in for the devices', () => {
  const ctx = panelContext();
  ctx.contacts.set(3, {id: 3, name: 'Village Room', kind: 'room'});
  ctx.contacts.set(4, {id: 4, name: 'Bob', kind: 'dm'});
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sideDeviceList().map(d => [d.name, d.type, d.id]))), [['Village Room', 'room', 3], ['Bob', 'companion', 4]]);
  ctx.sideDevices = [{name: 'Hilltop', type: 'repeater', id: null}];
  assert.equal(ctx.sideDeviceList()[0].name, 'Hilltop');
});

test('the filter box offers every section, and the sort orders', () => {
  const filters = html.split('<div id="chatSidebarFilters"')[1].split('<div id="chatSidebarList">')[0];
  assert.match(filters, /^ role="group" aria-label="Show and sort" hidden>/, 'closed until the filter button opens it');
  const offered = [...filters.matchAll(/data-side-filter="(\w+)" checked/g)].map(m => m[1]);
  const sections = [...app.split('const CHAT_SIDE_SECTIONS=')[1].split(';')[0].matchAll(/\['(\w+)'/g)].map(m => m[1]);
  assert.deepEqual(offered, sections);
  assert.deepEqual(sections, ['recent', 'groups', 'channels', 'companions', 'rooms', 'repeaters'], 'companions, rooms and repeaters are listed separately, repeaters last; sensors are not listed');
  assert.deepEqual([...filters.matchAll(/<option value="(\w+)">/g)].map(m => m[1]), ['activity', 'name', 'heard']);
  assert.match(app, /CHAT_SIDE_HIDDEN_STORAGE,CHAT_SIDE_SORT_STORAGE,'chatBubbleColors','chatTrackBackground'[,\]]/, 'the choices travel in profiles');
});

test('devices go to companions, rooms or repeaters, and sensors to none', () => {
  const ctx = panelContext();
  assert.deepEqual(['companion', 'room', 'repeater', 'sensor', 'unknown'].map(type => ctx.sideDeviceSection({type})), ['companions', 'rooms', 'repeaters', 'others', 'others']);
  const hidden = {};vm.createContext(hidden);
  vm.runInContext(app.split('\n').find(line => line.startsWith('const CHAT_SIDE_SECTIONS=')) + app.split('\n').find(line => line.startsWith('function sanitizeChatSideHidden(')) + ';this.sanitize=sanitizeChatSideHidden;', hidden);
  assert.deepEqual(JSON.parse(JSON.stringify(hidden.sanitize(['rooms', 'nope', 3, 'others']))), ['rooms']);
  assert.deepEqual(JSON.parse(JSON.stringify(hidden.sanitize('rooms'))), []);
});

test('rows sort by newest message, name or last heard, falling back sensibly', () => {
  const ctx = panelContext();
  const rows = [{name: 'bob', time: 5, heard: 100}, {name: 'Alice', time: -Infinity, heard: 300}, {name: 'carol', time: 9, heard: NaN}, {name: 'Dave', time: 5, heard: 200}];
  const order = sort => ctx.sortSideItems(rows, sort).map(r => r.name).join();
  assert.equal(order('activity'), 'carol,Dave,bob,Alice', 'newest message first, ties by last heard');
  assert.equal(order('name'), 'Alice,bob,carol,Dave', 'names ignore case');
  assert.equal(order('heard'), 'Alice,Dave,bob,carol', 'never heard goes last');
  assert.equal(ctx.sortSideItems(rows, 'name').length, 4);
  assert.equal(rows[0].name, 'bob', 'the list given is not reordered');
});

test('groups show in the panel with their colour, falling back to their first chat', () => {
  assert.match(app, /const color=group\.color \|\| \(members\[0\]\?trackColor\(kindOf\(members\[0\]\.entry\),members\[0\]\.entry\.id\):null\);/);
  assert.match(app, /trackGroupOf\(trackKey\(kindOf\(item\.entry\),item\.entry\.id\)\)===group\.id/);
});

test('chat can take the timeline colours, following the vivid option', () => {
  assert.match(html, /<input id="chatBubbleColors" type="checkbox"> Use timeline bubble colours in Chat<\/label>/);
  assert.match(html, /<input id="chatTrackBackground" type="checkbox"> Colour the chat background with the track colour<\/label>/);
  assert.match(app, /if\(chatBubbleColors\)setSenderBubbleColor\(item\.style,kind,m,contactPreferenceIds\.get\(m\[0\]\)\);/);
  assert.match(app, /log\.dataset\.kind=kind;log\.style\.setProperty\('--track',color\);log\.style\.setProperty\('--track-ink',trackInk\(color\)\);/);
  // As on the timeline: a tint of the track colour normally, the full colour with vivid timelines (not in High Contrast).
  assert.match(html, /html\[data-chat-track-background="on"\]\[data-theme\] #messages\{background-color:color-mix\(in srgb,var\(--track\) 8%,var\(--theme-lane\)\)\}/);
  assert.match(html, /html\[data-chat-track-background="on"\]\[data-vivid-timeline="on"\]:not\(\[data-color-scheme\^="contrast-"\]\)\[data-theme\] #messages\{background-color:var\(--track\);color:var\(--track-ink,#111\)\}/);
  assert.match(html, /html\[data-chat-bubble-colors="on"\]\[data-theme\] #messages article\{background:color-mix\(in srgb,var\(--bubble-color\) 12%,var\(--theme-bubble\)\);color:var\(--theme-ink\)\}/);
  assert.match(html, /html\[data-chat-bubble-colors="on"\]\[data-vivid-timeline="on"\]:not\(\[data-color-scheme\^="contrast-"\]\)\[data-theme\] #messages article\{background:var\(--bubble-color\);color:var\(--bubble-ink,#111\)/);
  assert.doesNotMatch(html, /var\(--bubble-color,var\(--track\)\)[^}]*#messages|#messages[^{]*\{[^}]*var\(--bubble-color,var\(--track\)\)/, 'chat bubbles always carry their own colour');
});

test('chat is a fixed-width column beside the panel, the pair centred in the window', () => {
  const wide = html.split('@media(min-width:700px) and (min-height:501px){')[1]?.split('\n}')[0] || '';
  assert.match(wide, /#chat\.chat-layout\{grid-template-columns:minmax\(220px,300px\) minmax\(0,760px\);justify-content:center\}/);
});

test('messages arriving in the open chat are animated in, unless switched off', () => {
  assert.match(app, /if\(chatArrivalAnimation && same && !outgoing && !chatShownKeys\.has\(key\)\)item\.classList\.add\('arrived'\);/, 'only new incoming messages in the chat already open');
  assert.match(app, /chatShownKeys=new Set\(messages\.map\(stableMessageKey\)\);/);
  assert.match(html, /#messages article\.arrived\{animation:chat-arrive /);
  assert.match(html, /@media\(prefers-reduced-motion:reduce\)\{#messages article\.arrived\{animation:none\}/);
});

function glowContext({muted = [], mode = 'chat', on = true, sidebarLeft = 300, conversationRight = 1360, width = 1660, hidden = false} = {}) {
  const code = app.slice(app.indexOf('// Chat: the empty space either side of the centred chat glows'), app.indexOf('for(const glow of [$(\'chatGlowLeft\'),$(\'chatGlowRight\')])glow.addEventListener('));
  const glow = () => ({hidden: true, offsetWidth: 0, props: {}, style: {setProperty(k, v) { this[k] = v; }}, classList: {set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }}});
  const nodes = {chatGlowLeft: glow(), chatGlowRight: glow(),
    chatSidebar: {getClientRects: () => [1], getBoundingClientRect: () => ({left: sidebarLeft})},
    chat: {hidden: mode !== 'chat', getBoundingClientRect: () => ({top: 60}), querySelector: () => ({getBoundingClientRect: () => ({right: conversationRight})})}};
  const ctx = {$: id => nodes[id], mode, chatSideGlow: on, chatIsMuted: id => muted.includes(id), getComputedStyle: () => ({display: 'flex'}), document: {hidden, documentElement: {clientWidth: width}},
    trackColor: (kind, id) => ({'channel:3': '#e53935', 'dm:0': '#1e88e5'})[`${kind}:${id}`]};
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return {ctx, nodes};
}
const glowState = {channels: [{id: 3, preferenceId: 'pub'}], contacts: [{id: 0, kind: 'dm', preferenceId: 'alice'}]};

test('a message arriving glows the free space either side in its conversation colour', () => {
  const {ctx, nodes} = glowContext();
  ctx.glowForArrivals(['pub', 'dm:alice'], glowState);
  const {chatGlowLeft: left, chatGlowRight: right} = nodes;
  assert.equal(left.hidden, false); assert.equal(right.hidden, false);
  assert.equal(left.style.width, '292px', 'up to the panel, less a small gap');
  assert.equal(right.style.width, '292px', 'from the chat column to the window edge');
  assert.equal(left.style.top, '60px', 'below the header');
  assert.equal(left.style['--glow'], 'rgba(30,136,229,.55)', 'the colour of the newest arrival');
  assert.equal(left.style['--glow-clear'], 'rgba(30,136,229,0)');
  assert.ok(left.classList.set.has('glowing') && right.classList.set.has('glowing'));
  assert.equal(ctx.arrivalTrackColor('pub', glowState), '#e53935');
});

test('no glow outside Chat, when switched off, in a hidden tab, or where there is no free space', () => {
  for (const options of [{mode: 'timeline'}, {on: false}, {hidden: true}]) {
    const {ctx, nodes} = glowContext(options);
    ctx.glowForArrivals(['pub'], glowState);
    assert.equal(nodes.chatGlowLeft.hidden, true, JSON.stringify(options));
  }
  const {ctx, nodes} = glowContext({sidebarLeft: 20, conversationRight: 1000, width: 1020});
  ctx.glowForArrivals(['pub'], glowState);
  assert.equal(nodes.chatGlowLeft.hidden, true, 'a margin narrower than 24px stays dark');
  assert.equal(nodes.chatGlowRight.hidden, true);
  assert.match(html, /\.chat-glow\[hidden\],#chat\[hidden\]~\.chat-glow\{display:none\}/, 'leaving Chat hides a glow at once');
  assert.match(app, /const arrived=processChannelNotifications\(state\);\n\s*if\(arrived\?\.length\)glowForArrivals\(arrived,state\);/);
});

test('a muted chat does not glow, but another arrival alongside it still does', () => {
  let {ctx, nodes} = glowContext({muted: [3, 0]});
  ctx.glowForArrivals(['pub', 'dm:alice'], glowState);
  assert.equal(nodes.chatGlowLeft.classList.set.has('glowing'), false);
  ({ctx, nodes} = glowContext({muted: [0]}));
  ctx.glowForArrivals(['pub', 'dm:alice'], glowState);
  assert.equal(nodes.chatGlowLeft.style['--glow'], 'rgba(229,57,53,.55)', 'the unmuted channel glows');
});

test('muting a chat hides its unread count everywhere and marks it muted', () => {
  const code = app.slice(app.indexOf('// Muted chats show no unread counter anywhere.'), app.indexOf('function isOutgoingMessage(m){'));
  const store = {};
  const ctx = {localStorage: {getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }},
    channelPreferenceIds: new Map([[3, 'pub']]), contactPreferenceIds: new Map(), chatPositionKey: id => `pref:${id === 3 ? 'pub' : id}`,
    $: () => null, sidebar() {}, renderChatSide() {}, channel: () => 3, destinationEntries: () => []};
  vm.createContext(ctx); vm.runInContext(code + ';this.get=()=>chatMuted;', ctx);
  ctx.setChatMuted(3, true);
  assert.equal(ctx.chatIsMuted(3), true);
  assert.deepEqual(JSON.parse(store['farscape.chat-muted.v1']), ['pref:pub'], 'kept by preference id, so it survives a restart');
  ctx.setChatMuted(3, false);
  assert.equal(ctx.chatIsMuted(3), false);
  assert.match(app, /function chatUnreadCount\(id\)\{if\(chatIsMuted\(id\)\)return 0;/, 'every counter reads chatUnreadCount');
  assert.match(app, /'chatSideGlow','chatCentredBubbles','chatShowComposer','farscape\.chat-muted\.v1',/, 'saved in profiles');
  assert.match(app, /if\(muted\)top\.append\(mutedIcon\(\)\);/);
  assert.match(html, /<h1 id="chatTitle"><\/h1><button id="chatFavourite" [^>]*hidden>.*?<\/button><button id="chatMute" class="icon-button" type="button" aria-pressed="false"/);
});

test('mark all as read clears every unread count, muted chats included, and the open chat\'s unread line', () => {
  const code = app.slice(app.indexOf('// Marks every chat read up to its newest message.'), app.indexOf('function renderChatSidePanel(){'));
  const marked = [], button = {disabled: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }};
  let unread = {1: 3, 2: 0, 3: 2};
  const ctx = {destinationEntries: () => [{id: 1}, {id: 2}, {id: 3}], trackMessages: id => id === 2 ? [] : [['a', 1], ['b', 2]],
    markChatRead(id, m) { marked.push([id, m[0]]); unread[id] = 0; ctx.renderChatSide(); }, chatUnreadCount: id => unread[id] || 0,
    renderChatSide() { throw Error('one redraw at the end, not one per chat'); }, mode: 'chat', chatDividerKey: 'k', chats: 0, $: () => button};
  ctx.chat = () => { ctx.chats++; };
  vm.createContext(ctx); vm.runInContext(code + ';this.divider=()=>chatDividerKey;', ctx);
  ctx.syncMarkAllRead();
  assert.equal(button.disabled, false); assert.equal(button.attrs['aria-label'], 'Mark all as read (5 unread)');
  ctx.markAllChatsRead();
  assert.deepEqual(marked, [[1, 'b'], [3, 'b']], 'each chat up to its newest message');
  assert.equal(ctx.chats, 1, 'the open chat redraws without its unread line');
  ctx.syncMarkAllRead();
  assert.equal(button.disabled, true, 'nothing left to mark');
  assert.match(app, /\$\('chatMarkAllRead'\)\.onclick=markAllChatsRead;/);
});

test('polls do not redraw the panel while it is being scrolled, but your own changes do at once', () => {
  assert.match(app, /if\(Date\.now\(\)-chatSideScrolledAt<1200\)\{clearTimeout\(chatSideRedrawTimer\);chatSideRedrawTimer=setTimeout\(renderChatSidePanel,1200\);return;\}/);
  assert.match(app, /for\(const type of \['scroll','touchmove','wheel'\]\)\$\('chatSidebarList'\)\.addEventListener\(type,\(\)=>\{chatSideScrolledAt=Date\.now\(\);\},\{passive:true\}\);/);
  assert.match(app, /\$\('chatSidebarSearch'\)\.addEventListener\('input',renderChatSideNow\);/);
});

test('the chat message box can be dragged up the column, leaving empty space below, and stays where it was left', () => {
  assert.match(html, /<div id="chatComposer"><div id="chatComposerHandle" role="slider" tabindex="0" aria-orientation="vertical"/);
  assert.match(html, /#chatComposerHandle\{[^}]*cursor:ns-resize;touch-action:none/);
  assert.match(app, /'farscape\.chat-muted\.v1',CHAT_COMPOSER_LIFT_STORAGE,'chatTextSize'\];/, 'saved in profiles');
  const code = app.slice(app.indexOf("const CHAT_COMPOSER_LIFT_STORAGE="), app.indexOf('{\n  const handle=$(\'chatComposerHandle\')'));
  const store = {}, attrs = {};
  const host = {style: {marginBottom: ''}, getClientRects: () => [1]};
  const log = {clientHeight: 500, scrollHeight: 2000, scrollTop: 1500};
  const nodes = {chatComposer: host, messages: log, chatComposerHandle: {setAttribute(k, v) { attrs[k] = v; }},
    chat: {hidden: false, querySelector: () => ({clientHeight: 800})}};
  const ctx = {$: id => nodes[id], localStorage: {getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }}};
  vm.createContext(ctx); vm.runInContext(code + ';this.lift=()=>chatComposerLift;', ctx);
  ctx.setChatComposerLift(200);
  assert.equal(host.style.marginBottom, '200px', 'the space below the box');
  assert.equal(store['farscape.chat-composer-lift.v1'], '0.25', 'kept as a share of the column, for other screens');
  assert.equal(log.scrollTop, log.scrollHeight, 'a reader at the bottom stays at the bottom');
  log.clientHeight = 300;
  ctx.setChatComposerLift(10000);
  assert.equal(host.style.marginBottom, '380px', 'never squeezing the messages below 120 pixels');
  ctx.setChatComposerLift(-50);
  assert.equal(host.style.marginBottom, '', 'down to the bottom and no further');
  assert.equal(attrs['aria-valuetext'], 'At the bottom');
});

test('Chat has a text size setting that scales its messages and message box', () => {
  assert.match(html, /<label class="field-setting" for="chatTextSize"><span>Chat text size<\/span><select id="chatTextSize">/);
  assert.match(html, /#messages article\{font-size:calc\(16px \* var\(--chat-text-scale,1\)\)\}/);
  assert.match(html, /#chatComposer #draft\{font-size:calc\(16px \* var\(--chat-text-scale,1\)\)\}/);
  assert.match(html, /@media\(pointer:coarse\)\{#chatComposer #draft\{font-size:max\(16px,/, 'never below 16px on touch screens, where iOS would zoom in');
  const code = app.slice(app.indexOf('const CHAT_TEXT_SIZES='), app.indexOf('let chatTextSize='));
  const ctx = {}; vm.createContext(ctx); vm.runInContext(code + ';this.s=sanitizeChatTextSize;', ctx);
  assert.equal(ctx.s('150'), 150); assert.equal(ctx.s('37'), 100); assert.equal(ctx.s(null), 100);
});

test('chats show the emoji chosen for their track on the timeline, as groups do', () => {
  const code = app.slice(app.indexOf('function channelTrackEmoji(kind,id) {'), app.indexOf('function fillChannelTrackLabel('));
  const ctx = {channelLabelMode: 'name', channelPreferenceIds: new Map([[3, 'pub']]), contactPreferenceIds: new Map([[7, 'alice']]), channelEmojis: {pub: '🦊', 'dm:alice': '🌻'}, channels: [], contacts: new Map([[8, {kind: 'dm', name: 'Bob'}]])};
  vm.createContext(ctx); vm.runInContext(code, ctx);
  assert.equal(ctx.trackChosenEmoji('channel', 3), '🦊');
  assert.equal(ctx.trackChosenEmoji('dm', 7), '🌻');
  assert.equal(ctx.trackChosenEmoji('dm', 8), '');
  assert.equal(ctx.channelTrackEmoji('channel', 3), '', 'the timeline still follows its own label setting');
  assert.match(app, /emoji:trackChosenEmoji\(kindOf\(entry\),entry\.id\),/, 'in the chat list');
  assert.match(app, /emoji:chattable\?trackChosenEmoji\(kind,d\.id\):'',/, 'and the DMs and Rooms sections');
  assert.match(app, /\$\('chatTitle'\)\.textContent = title\(id\) \? `\$\{titleEmoji\?`\$\{titleEmoji\} `:''\}\$\{nameBesideTrackEmoji\(titleKind,id,title\(id\),titleEmoji\)\}`/, 'and before the chat name');
});
