const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('web/app.js','utf8');
class Element {
  constructor(){this.children=[];this.dataset={};this.className='';this.classList={add:()=>{},toggle:()=>{}};this.textContent='';}
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(){}
}
const document={createElement:()=>new Element(),createElementNS:()=>new Element(),createTextNode:text=>({textContent:text})};
const start=source.indexOf('function renderStyledPlayhead('),end=source.indexOf('\nconst clock =',start);
const ctx=vm.createContext({document,playbackClockStyle:'seven-segment',smallMeridiem:true});
// The styled clock marks its small parts (milliseconds, AM/PM) with the classic clock's helper.
const parts=source.indexOf('function playheadSmallParts(');
vm.runInContext(source.slice(parts,source.indexOf('\n}',parts)+2)+source.slice(start,end),ctx);
test('localized decimal digits stay visible and fractional digits retain sizing',()=>{
  const output=new Element();
  ctx.renderStyledPlayhead(output,'١٢:٣٤:٥٦٫٧٨٩ م',true);
  assert.equal(output.children.length,14);
  assert.ok(output.children.slice(9,12).every(node=>node.className.includes('playhead-milliseconds')));
  assert.ok(output.children.filter(node=>/\p{Decimal_Number}/u.test(node.dataset.glyph||'')).every(node=>node.children.length || node.textContent));
  assert.ok(output.children[0].children.length,'localized digits should use seven segment glyphs');
  assert.equal(output.children[0].children[0].children.length,2,'Arabic ١ uses the segments for one');
  assert.equal(output.children[1].children[0].children.length,5,'Arabic ٢ uses the segments for two');
});
test('supplementary digits do not shift millisecond highlighting',()=>{
  const output=new Element();
  ctx.renderStyledPlayhead(output,'𝟙𝟚:𝟛𝟜:𝟝𝟞.𝟟𝟠𝟡',true);
  assert.equal(output.children[0].children[0].children.length,2);
  assert.ok(output.children.slice(9,12).every(node=>node.className.includes('playhead-milliseconds')));
});
