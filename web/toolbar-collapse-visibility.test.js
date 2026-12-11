const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
test('collapsed toolbar leaves the ruler zoom visible and removes the empty toolbar',()=>{
 assert.doesNotMatch(html,/body\.toolbar-collapsed\s+#board\s+\.ruler-zoom\s*\{[^}]*visibility\s*:\s*hidden/);
 assert.match(html,/body\.toolbar-collapsed\s+\.timeline-toolbar\s*\{[^}]*display\s*:\s*none/);
 assert.doesNotMatch(html,/body\.toolbar-collapsed\s+#fullscreenToggle:not\(\[aria-pressed=["']?true["']?\]\)\s*\{[^}]*display\s*:\s*none/);
});
test('mobile collapsed controls share the ruler row with timestamps',()=>{
 assert.match(html,/body\.toolbar-collapsed #board \.row:first-child\{grid-template-rows:52px\}/);
 assert.match(html,/body\.toolbar-collapsed #board \.row:first-child \.lane\{grid-row:1/);
 assert.match(html,/body\.toolbar-collapsed #board \.row:first-child \.ruler-top-controls\{grid-column:1\/-1;grid-row:1;left:calc\(var\(--ruler-zoom-width,140px\) \+ 8px\)/);
 // Narrow phones give the zoom slider and buttons less room, so the ruler clock fits beside them.
 assert.match(html,/@media\(max-width:400px\)\{\n #board\{--ruler-zoom-width:88px\}/);
 assert.match(html,/@media\(max-width:340px\)\{#board\{--ruler-zoom-width:72px\}/);
});
