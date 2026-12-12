import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
function deniedStorage(ctx) { Object.defineProperty(ctx,'localStorage',{get(){throw new Error('Storage access denied');}}); return ctx; }
test('startup falls back safely when browser storage is blocked',()=>{
 const source=app.slice(app.indexOf('const appearanceThemes='),app.indexOf('let timeFormat='));
 const context=deniedStorage({document:{documentElement:{dataset:{}}}});
 const result=runInNewContext(source+'\n({themeStyle,colorScheme})',context);
 assert.equal(result.themeStyle,'leaf');assert.equal(result.colorScheme,'field-dark');assert.equal(context.document.documentElement.dataset.theme,'leaf');
});
test('theme and time controls still apply when storage writes are blocked',()=>{
 const lines=app.split('\n').filter(line=>line.startsWith("$('themeStyle').onchange=") || line.startsWith("$('colorScheme').onchange=") || line.startsWith("$('timeFormat').onchange="));
 assert.equal(lines.length,3);
 const theme={value:'original'},scheme={value:'amber'},format={value:'12'},ctx=deniedStorage({themeStyle:'modern',colorScheme:'standard-dark',timeFormat:'24',mode:'timeline',document:{documentElement:{dataset:{}}},$:id=>({themeStyle:theme,colorScheme:scheme,timeFormat:format})[id],applyAppearance(){ctx.document.documentElement.dataset.theme=ctx.themeStyle;ctx.document.documentElement.dataset.colorScheme=ctx.colorScheme},updateSystemClock(){ctx.clockUpdated=true},timeline(){ctx.rerendered=true},chat(){}});
 runInNewContext(app.slice(app.indexOf('const appearanceThemes='),app.indexOf('let timeFormat='))+'\n'+lines.join('\n')+'\nthis.toggleColorMode=toggleColorMode;',ctx);theme.onchange();scheme.onchange();format.onchange();
 assert.equal(ctx.document.documentElement.dataset.theme,'original');assert.equal(ctx.document.documentElement.dataset.colorScheme,'amber-dark');ctx.toggleColorMode();assert.equal(ctx.document.documentElement.dataset.colorScheme,'amber-light');assert.equal(ctx.timeFormat,'12');assert.equal(ctx.clockUpdated,true);assert.equal(ctx.rerendered,true);
});
