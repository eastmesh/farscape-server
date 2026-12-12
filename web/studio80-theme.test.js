import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
for(const scheme of ['standard-light','aurora-light','field-light','amber-light']) {
 test(`${scheme} is available independently of the studio structure`,()=>{
  assert.match(html,new RegExp(`<option value="${scheme.replace(/-light$/,'')}">`));
  assert.match(app,new RegExp(`'${scheme}'`));
 });
}
test('mixer fader remains visible in forced colors',()=>{
 assert.match(html,/@media\s*\(forced-colors:active\)\s*\{[^}]*studio80[^}]*::-webkit-slider-runnable-track\s*\{[^}]*background:\s*CanvasText/);
});
test('80s console has tactile controls without replacing the real slider',()=>{
 assert.match(html,/data-theme\^="studio80"[^\n]*#zoomSlider::-webkit-slider-thumb/);
 assert.match(html,/data-theme\^="studio80"[^\n]*button\[aria-pressed="true"\]:not\(#liveToggle\):not\(#playToggle\):not\(#showAll\)/);
});
