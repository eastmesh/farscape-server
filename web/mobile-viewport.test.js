import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
test('phone composer keeps long names and controls inside one row',()=>{
 const responsive=html.slice(html.indexOf('/* Responsive viewport shell */'));
 assert.match(responsive,/#destination\{[^}]*overflow:hidden;[^}]*text-overflow:ellipsis/);
 assert.match(responsive,/#composer\{[^}]*flex-wrap:nowrap/);
 assert.match(responsive,/#composer input,#composer button,#composer textarea\.draft-input\{[^}]*min-height:44px/);
});
test('short landscape phones use a compact, viewport-bounded layout',()=>{
 assert.match(html,/@media\s*\(max-height:\s*500px\)\s*and\s*\(orientation:\s*landscape\)/);
 assert.match(html,/body\.phone-viewport|body\s*\{[^}]*height:\s*100dvh;[^}]*display:\s*flex/);
 assert.match(html,/#controls\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*overflow-x:\s*auto/);
 assert.match(html,/#timeline\s*\{[^}]*min-height:\s*0/);
 assert.match(html,/#chatPickerDialog #chatSidebar\{[^}]*flex:1 1 auto;min-height:0;max-height:none/,'the conversations list fills the full-screen view');
});
