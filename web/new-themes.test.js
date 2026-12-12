import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const NEW_STYLES=['capsule','block','leaf','wire','ticket'];
const FAMILIES=['ember','tidepool','topo','paper','blueprint','contrast'];
const NEW_SCHEMES=FAMILIES.flatMap(f=>[`${f}-dark`,`${f}-light`]);
const VARS=['ink','muted','surface','input','button','border','ruler','track','lane','bubble','chat'].map(n=>`theme-${n}`)
  .concat(['scene-body','scene-header','scene-accent','scene-active','scene-outgoing']);
function palette(id) {
  const m=html.match(new RegExp(`html\\[data-color-scheme="${id}"\\]\\{([^}]*)\\}`));
  assert.ok(m,`${id} palette missing`);
  return Object.fromEntries([...m[1].matchAll(/--([a-z-]+):((?:[^;()]|\([^)]*\))+)/g)].map(x=>[x[1],x[2]]));
}
const lum=hex=>{const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=.03928?c/12.92:((c+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b;};
const ratio=(a,b)=>{const [hi,lo]=[lum(a),lum(b)].sort((x,y)=>y-x);return (hi+.05)/(lo+.05);};

test('new styles and schemes are selectable and persist through stored settings',()=>{
  for(const id of [...NEW_STYLES,...FAMILIES]) assert.match(html,new RegExp(`<option value="${id}">`),id);
  for(const id of NEW_SCHEMES) assert.ok(app.includes(`'${id}'`),id);
  const {storedAppearance}=runInNewContext(app.slice(app.indexOf('const appearanceThemes='),app.indexOf('function applyAppearance'))+'\n({storedAppearance})',{});
  for(const theme of NEW_STYLES) for(const scheme of NEW_SCHEMES) {
    assert.deepEqual({...storedAppearance(theme,scheme,null)},{theme,scheme},`${theme}/${scheme}`);
  }
  assert.deepEqual({...storedAppearance('nope','nope',null)},{theme:'leaf',scheme:'field-dark'});
});
test('every new scheme defines the full palette and pairs a dark and light variant',()=>{
  for(const id of NEW_SCHEMES) {
    const p=palette(id);
    for(const name of VARS) assert.ok(p[name],`${id} lacks --${name}`);
    assert.match(p['scene-header'],/linear-gradient\(115deg,#[0-9a-f]{6},#[0-9a-f]{6}\)/i,`${id} header gradient keeps the editor-readable shape`);
  }
});
test('new palettes keep text readable (AA; AAA for high contrast) and borders visible',()=>{
  for(const id of NEW_SCHEMES) {
    const p=palette(id),hc=id.startsWith('contrast-'),text=hc?7:4.5,edge=hc?7:3;
    for(const [fg,bg] of [['ink','lane'],['ink','surface'],['ink','button'],['ink','input'],['ink','bubble'],['ink','chat'],['ink','outgoing'],['ink','active'],['ink','ruler'],['ink','track'],['muted','surface'],['muted','lane'],['muted','chat'],['muted','ruler'],['accent','body'],['accent','surface'],['accent','lane']]) {
      const a=p[`theme-${fg}`]??p[`scene-${fg}`],b=p[`theme-${bg}`]??p[`scene-${bg}`];
      assert.ok(ratio(a,b)>=text,`${id}: ${fg} ${a} on ${bg} ${b} = ${ratio(a,b).toFixed(2)}`);
    }
    for(const bg of ['lane','surface','button']) assert.ok(ratio(p['theme-border'],p[`theme-${bg}`])>=edge,`${id}: border on ${bg}`);
  }
});
test('new schemes use the shared surface rules, including light focus rings',()=>{
  for(const f of FAMILIES) {
    assert.match(html,new RegExp(`html:is\\([^)]*\\[data-color-scheme\\^="${f}-"\\][^)]*\\) body\\{`),`${f} shared body rule`);
    assert.match(html,new RegExp(`\\[data-color-scheme="${f}-light"\\]`),`${f} light focus rule`);
  }
});
test('each new style gives buttons, inputs, bubbles, chat and dialogs its own shape',()=>{
  for(const t of NEW_STYLES) {
    const T=`html\\[data-theme="${t}"\\]`;
    for(const v of ['--style-icon-weight','--style-icon-cap','--style-icon-join','--style-icon-size','--style-control-radius']) assert.match(html,new RegExp(`${T}\\{[^}]*${v}:`),`${t} ${v}`);
    assert.match(html,new RegExp(`html:root\\[data-theme="${t}"\\] #controls \\.icon-button svg\\{[^}]*stroke-width:var\\(--style-icon-weight`),`${t} icon weight`);
    for(const part of ['button:not(.name)','#board .clip{','.chatlog article{','dialog{']) assert.ok(new RegExp(`${T} [^{]*${part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}`).test(html)||new RegExp(`${T} ${part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}`).test(html),`${t}: ${part}`);
  }
  assert.match(html,/html\[data-theme="capsule"\] [^{]*button:not\(\.name\)\{[^}]*border-radius:999px/);
  assert.match(html,/html\[data-theme="block"\] [^{]*button:not\(\.name\)\{[^}]*box-shadow:3px 3px 0/);
  assert.match(html,/html\[data-theme="leaf"\] [^{]*button:not\(\.name\)\{[^}]*border-radius:14px 4px 14px 4px/);
  assert.match(html,/html\[data-theme="wire"\] [^{]*button:not\(\.name\)\{[^}]*border-width:0 0 2px/);
  assert.match(html,/html\[data-theme="ticket"\] [^{]*button:not\(\.name\)\{[^}]*border-style:dashed/);
});
test('small-screen ruler zoom and header icons keep touch targets',()=>{
  assert.doesNotMatch(html,/id="trackSearch"/);
  assert.match(html,/@media\(max-width:580px\)\{#zoomSlider\{min-height:44px\}\}/);
  assert.match(html,/#pageHeader :is\(#chatTab,#timelineTab,#radioButton\)\{[^}]*width:44px;height:44px/);
  assert.match(html,/@media\(max-height:500px\) and \(orientation:landscape\)\{#zoomSlider\{min-height:44px\}\}/);
});

test('new theme dialog selectors do not leak #reader styles across themes',()=>{
  assert.doesNotMatch(html,/html\[data-theme="(?:capsule|block|leaf|wire|ticket)"\] dialog,#reader\{/, 'reader selectors must stay scoped to the active theme');
});

test('block keeps the current-message ring and theme styles do not alter control minimums',()=>{
  assert.match(html,/html\[data-theme="block"\] #board \.clip\[aria-current=true\]\{box-shadow:0 0 0 3px var\(--scene-accent\)/);
  const block=html.slice(html.indexOf('/* ---- New theme styles'),html.indexOf('/* Compact controls scale')) .replace(/@media\(max-width:580px\)\{ \/\* Compact single-row header \*\/[\s\S]*?\n\}/,'');
  assert.doesNotMatch(block,/[{;]min-(?:height|width):/,'new styles must not shrink touch targets');
  assert.match(block,/@media\(min-width:581px\)\{html\[data-theme="capsule"\] body>header/);
});
test('scheme textures sit above the timeline time grid instead of replacing it',()=>{
  for(const f of ['topo','blueprint','paper','tidepool']) {
    const rule=html.match(new RegExp(`html\\[data-color-scheme\\^="${f}-"\\] #board \\.row\\[data-track-key\\] \\.lane\\{([^}]*(?:\\([^)]*\\)[^}]*)*)\\}`));
    assert.ok(rule,`${f} lane rule`);
    assert.match(rule[1],/background-size:var\(--timeline-grid-spacing,20%\) 100%,/,`${f} keeps grid spacing`);
    assert.match(rule[1],/background-position:var\(--timeline-grid-offset,0px\) 0,/,`${f} keeps grid offset`);
    assert.match(rule[1],/background-repeat:repeat-x,/,`${f} keeps horizontal tiling`);
  }
  assert.match(html,/html\[data-color-scheme\^="contrast-"\] #board \.row\[data-track-key\] \.lane[^{]*\{[^}]*var\(--timeline-grid-offset/);
});
test('high contrast is flat, bordered, and overrides the hide-outlines preferences',()=>{
  const H='html\\[data-color-scheme\\^="contrast-"\\]';
  assert.match(html,new RegExp(`${H}\\[data-button-outlines="off"\\] button:not\\(\\.clip\\)\\{border-color:var\\(--theme-border\\)!important`));
  assert.match(html,new RegExp(`${H}\\[data-message-outlines="off"\\][^{]*\\{border-color:var\\(--theme-ink\\)!important`));
  assert.match(html,new RegExp(`${H} :is\\(button,input,select\\):focus-visible,${H} :is\\(button,textarea\\.draft-input,select\\):focus-visible\\{outline:3px solid var\\(--scene-accent\\)!important`));
  assert.match(html,new RegExp(`${H} #board\\.has-playhead \\.lane::after\\{width:4px`));
});
test('prefers-contrast selects the high-contrast scheme only when nothing was chosen',()=>{
  const source=app.slice(app.indexOf('const appearanceThemes='),app.indexOf('function applyAppearance'));
  const run=({stored={},contrast=true,light=false}={})=>runInNewContext(source+'\n({themeStyle,colorScheme})',{
    localStorage:{getItem:k=>stored[k]??null},
    matchMedia:q=>({matches:q.includes('prefers-contrast')?contrast:q.includes('prefers-color-scheme: light')?light:false})
  });
  assert.equal(run().colorScheme,'contrast-dark');
  assert.equal(run({light:true}).colorScheme,'contrast-light');
  assert.equal(run({contrast:false}).colorScheme,'field-dark');
  assert.equal(run({stored:{colorScheme:'amber-dark'}}).colorScheme,'amber-dark');
  assert.equal(run({stored:{themeChoice:'aurora'}}).colorScheme,'aurora-dark');
  assert.doesNotThrow(()=>runInNewContext(source,{}),'works without matchMedia or storage');
});
test('Logic · Vivid inherits every Logic rule and adds saturated message colours',()=>{
  assert.match(html,/<option value="logic-vivid">Logic · Vivid/);
  const {storedAppearance}=runInNewContext(app.slice(app.indexOf('const appearanceThemes='),app.indexOf('function applyAppearance'))+'\n({storedAppearance})',{});
  for(const scheme of ['standard-dark','standard-light','amber-dark',...NEW_SCHEMES]) assert.deepEqual({...storedAppearance('logic-vivid',scheme,null)},{theme:'logic-vivid',scheme});
  const logicRules=[...html.matchAll(/data-theme="logic"\]/g)].length,vividRules=[...html.matchAll(/data-theme="logic-vivid"\]/g)].length;
  assert.ok(vividRules>=logicRules,`every Logic selector needs a vivid twin (${vividRules} < ${logicRules})`);
  assert.match(html,/html\[data-theme="logic-vivid"\]\{--style-icon-weight:1\.55;/);
  assert.match(html,/html\[data-theme="logic-vivid"\] #controls \.control-group/);
  const vivid=html.slice(html.indexOf('/* ---- Logic · Vivid'),html.indexOf('/* Compact controls scale')).replace(/@media\(max-width:580px\)\{ \/\* Compact single-row header \*\/[\s\S]*?\n\}/,'');
  assert.match(vivid,/:not\(\.dm-failed\)\{background:color-mix\(in srgb,var\(--bubble-color,var\(--track\)\) 55%,#000\)/,'muted bubbles preserve the selected color');
  assert.match(vivid,/border-left-color:var\(--bubble-color,var\(--track\)\)/,'selected color remains the message edge highlight');
  assert.match(vivid,/logic-vivid-color-preserving-override/,'vibrant skin overrides fixed-lightness color conversion');
  assert.match(vivid,/body \.chatlog article\.outgoing\{background:var\(--vivid-out\)/);
  assert.match(vivid,/\[data-color-scheme\$="-light"\] [^{]*:not\(\.dm-failed\)\{background:oklch\(from/,'light schemes get light vivid bubbles with dark text');
  assert.doesNotMatch(vivid,/[{;]min-(?:height|width):/);
});
