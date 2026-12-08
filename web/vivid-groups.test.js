// With vivid track colours on, group headers and bars are filled with the group colour, as tracks are.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const P='html[data-vivid-timeline="on"]:not([data-color-scheme="contrast-dark"]):not([data-color-scheme="contrast-light"])[data-theme] #board .row.track-group-row';
const rule=sel=>{const i=html.indexOf(P+sel+'{');assert.ok(i>=0,sel);return html.slice(html.indexOf('{',i),html.indexOf('}',i));};
test('vivid groups use their own colour, keep their style, and take no theme colour',()=>{
  assert.match(rule(' .track-header'),/background:var\(--track\);color:var\(--track-ink,#111\)/);
  assert.match(rule(' .track-header .name'),/background:transparent/);
  const bar=rule(' .track-group-bar');
  assert.match(bar,/background-color:var\(--track\)/);
  assert.doesNotMatch(bar,/theme/);
  // Each group style still shows, drawn in a shade of the group colour rather than over the theme.
  assert.match(bar,/background-image:repeating-linear-gradient\(135deg,transparent 0 8px,color-mix\(in srgb,var\(--track-shade/);
  for(const style of ['checker','fade','band','split']){const r=rule(`[data-group-style="${style}"] .track-group-bar`);assert.match(r,/background-image:[^;]*var\(--track-shade/,style);assert.doesNotMatch(r,/theme/,style);}
  assert.match(rule('[data-group-style="solid"] .track-group-bar'),/background-image:none/);
  assert.match(rule('.active .track-group-bar'),/inset 0 0 0 2px var\(--track-ink/);
});
