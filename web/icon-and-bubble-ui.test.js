const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/index.html','utf8'),app=fs.readFileSync(__dirname+'/app.js','utf8'),keys=fs.readFileSync(__dirname+'/button-shortcuts.js','utf8');
test('header uses labelled icons without the timeline search bar',()=>{for(const [id,label] of [['chatTab','Chat'],['timelineTab','Timeline'],['kindleTab','E-reader \\(Kindle\\) view'],['radioButton','Settings']]){assert.match(html,new RegExp(`<button[^>]*id="${id}"[^>]*aria-label="${label}"[^>]*>[\\s\\S]*?<svg`));}assert.doesNotMatch(html,/id="trackSearch"/);assert.doesNotMatch(app,/\$\('trackSearch'\)/);});
test('single-click selects the message rather than opening the reader',()=>{assert.match(app,/function selectTimelineMessage\(/);assert.match(app,/clickTimer=0;selectTimelineMessage\(b\.renderedMessage\);\},280\)/);});
test('floating and reply text bubbles have no send or close buttons',()=>{assert.doesNotMatch(html,/id="timelineComposeSend"|id="timelineComposeClose"/);assert.doesNotMatch(app,/id='messageReplySend'/);assert.match(keys,/handleComposerShortcut/);assert.match(html,/id="timelineComposeInput"[^>]*enterkeyhint="send"/i);});
test('the e-reader view sits with the Chat and Timeline buttons and opens its /eink copy',()=>{
  const nav=html.slice(html.indexOf('<nav aria-label="View"'),html.indexOf('</nav>',html.indexOf('<nav aria-label="View"')));
  assert.deepEqual([...nav.matchAll(/<button id="(\w+)"/g)].map(m=>m[1]),['chatTab','timelineTab','kindleTab','globalSearchButton']);
  assert.match(app,/\$\('kindleTab'\)\.onclick = \(\) => \{ location\.href = '\/eink'; \};/);
  // Styled with the other header buttons in every rule that lists them.
  assert.equal((html.match(/#timelineTab,/g)||[]).length,(html.match(/#timelineTab,#kindleTab,/g)||[]).length);
});
