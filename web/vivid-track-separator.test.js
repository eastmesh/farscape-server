const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
test('vivid tracks distinguish the header from its lane without changing the track colour',()=>{
 assert.match(html,/html\[data-vivid-timeline="on"\]:not\(\[data-color-scheme="contrast-dark"\]\):not\(\[data-color-scheme="contrast-light"\]\)\[data-theme\] #board \.row\[data-track-key\] \.track-header\{background:var\(--track\);color:var\(--track-ink,#111\);border-right:2px solid color-mix\(in srgb,var\(--track-ink,#111\) 25%,transparent\)/);
});
test('logic vivid tracks and groups with vivid timelines have no dark separator between them',()=>{
 assert.ok(html.includes('html[data-theme="logic-vivid"]:not([data-color-scheme="contrast-dark"]):not([data-color-scheme="contrast-light"])[data-vivid-timeline="on"] #board .row:is([data-track-key],.track-group-row){border-bottom-color:var(--track)}'));
});
