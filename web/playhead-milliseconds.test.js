import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
test('millisecond digits are separately styled without changing clock text',()=>{
 const output={textContent:'',append(...nodes){this.children=nodes;}};
 const document={createElement:()=>({className:'',textContent:''}),createTextNode:text=>({textContent:text})};
 const context={document,output,smallMeridiem:true};
 const start=app.indexOf('function playheadSmallParts(');
 assert.notEqual(start,-1,'clock rendering helper exists');
 const end=app.indexOf('\n}',app.indexOf('function renderPlayheadTime('))+2;
 runInNewContext(app.slice(start,end)+"\nrenderPlayheadTime(output, '02:03:04.567 PM', true);",context);
 assert.equal(output.children.map(n=>n.textContent).join(''),'02:03:04.567 PM');
 assert.equal(output.children[1].textContent,'567');
 assert.equal(output.children[1].className,'playhead-milliseconds');
 assert.equal(output.children[2].textContent,' PM','the day period and its space are drawn small too');
 assert.equal(output.children[2].className,'playhead-meridiem');
 runInNewContext("renderPlayheadTime(output, '14:03:04', false)",context);
 assert.equal(output.textContent,'14:03:04','24-hour time without milliseconds is plain text');
 runInNewContext("renderPlayheadTime(output, '02:03:04 PM', false)",context);
 assert.deepEqual(output.children.map(n=>n.textContent),['02:03:04',' PM']);
});

test('the day period is half height in every clock face, drawn in segments and LEDs where those faces have the letters',()=>{
 assert.match(html,/#playheadTimeDisplay :is\(\.playhead-milliseconds,\.playhead-meridiem\)\{[^}]*font-size:50%/);
 assert.match(app,/const LED_LETTERS=\{A:\[[^\]]+\],P:\[[^\]]+\],M:\[[^\]]+\]\}/);
 assert.match(app,/const letterPatterns=\{A:'abcefg',P:'abefg',M:'bcefhi'\}/);
 const start=app.indexOf('function playheadSmallParts(');
 const ctx={smallMeridiem:true};runInNewContext(app.slice(start,app.indexOf('\n}',start)+2)+';this.f=playheadSmallParts',ctx);
 const parts=(t,ms)=>JSON.parse(JSON.stringify(ctx.f(t,ms)));
 assert.deepEqual(parts('09:28:41.000 AM',true),[{start:9,end:12,className:'playhead-milliseconds'},{start:12,end:15,className:'playhead-meridiem'}]);
 assert.deepEqual(parts('9:28 a.m.',false),[{start:4,end:9,className:'playhead-meridiem'}]);
 assert.deepEqual(parts('오전 9:28',false),[{start:0,end:2,className:'playhead-meridiem'}],'a period before the time');
 assert.deepEqual(parts('21:28:41',false),[]);
 ctx.smallMeridiem=false;
 assert.deepEqual(parts('09:28:41.000 AM',true),[{start:9,end:12,className:'playhead-milliseconds'}],'turned off, AM and PM stay full size');
});
test('the header clock shows hours and minutes, and hides on phones',()=>{
 const body=app.slice(app.indexOf('function updateSystemClock('),app.indexOf('updateSystemClock();'));
 assert.match(body,/hour:'2-digit',minute:'2-digit'/);
 assert.match(html,/@media\(max-width:580px\) and \(orientation:portrait\)\{html:not\(\[data-header-clock-phones="on"\]\) body #systemClock\{display:none\}\}/,'upright, unless Show the header clock on phones held upright is on');
 assert.match(html,/@media\(max-height:500px\) and \(orientation:landscape\),\(max-width:580px\) and \(orientation:landscape\)\{html:not\(\[data-header-clock-landscape="on"\]\) body #systemClock\{display:none\}\}/,'sideways, unless its own switch is on');
 assert.match(app,/const landscape=localStorage\.getItem\('headerClockLandscape'\);headerClockLandscape=landscape\?landscape==='on':headerClockPhones;/,'the sideways switch starts as the phones one was');
 assert.match(body,/if\(headerClockSeconds\)options\.second='2-digit'/,'seconds only when chosen');
});
