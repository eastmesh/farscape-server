import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
test('new theme surfaces preserve special playback state colors and light-theme focus',()=>{
 assert.match(html,/button\[aria-pressed="true"\]:not\(#liveToggle\):not\(#playToggle\):not\(#showAll\)/);
 assert.match(html,/data-color-scheme="aurora-light"[^\n]*data-color-scheme="field-light"[^\n]*data-color-scheme="amber-light"[^\n]*:focus-visible\s*\{[^}]*outline[^:]*:\s*2px solid var\(--scene-accent\)/);
});
for(const scheme of ['aurora-dark','aurora-light','field-dark','field-light','amber-dark','amber-light']) {
 test(`${scheme} color scheme is selectable and restorable`,()=>{
  assert.match(html,new RegExp(`<option value="${scheme.replace(/-(?:dark|light)$/,'')}">`));
  assert.ok(app.includes(`'${scheme}'`));
  assert.ok(html.includes(`html[data-color-scheme="${scheme}"]`));
 });
}
