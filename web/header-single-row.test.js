const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
test('desktop header buttons are compact without changing ruler restore targets',()=>{
 assert.match(html,/#pageHeader \.brand-wordmark\{[^}]*width:min\(180px,calc\(100vw - 390px\)\);height:20px/);
 assert.match(html,/@media\(min-width:581px\)\{#pageHeader :is\(#chatTab,#timelineTab,#globalSearchButton,#colorModeToggle,#radioButton,#collapseHeader\)\{width:36px;height:36px;min-inline-size:36px;min-block-size:36px/);
});
test('mobile header keeps brand, status, navigation and clock in one compact row',()=>{
 assert.match(html,/@media\(max-width:580px\)\{\s*\/\* Compact single-row header \*\/[\s\S]*?#pageHeader\{display:flex;flex-wrap:nowrap/);
 assert.match(html,/#pageHeader \.brand-wordmark\{width:clamp\(64px,calc\(100vw - 250px\),300px\);height:32px\}/);
 assert.match(html,/#pageHeader :is\(#chatTab,#timelineTab,#globalSearchButton,#colorModeToggle,#radioButton,#collapseHeader\)\{width:32px;height:32px;min-width:32px;min-height:32px/);
});
test('only the brand stays left; all other header controls sit right',()=>{
 assert.match(html,/#pageHeader>strong\{margin-right:auto\}/);
 assert.match(html,/#pageHeader #connection\{flex:0 0 auto;margin-inline:auto 4px\}/);
});
