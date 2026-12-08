const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
// The site build copies every PNG in web/assets.
const build=fs.readFileSync(path.join(__dirname,'../scripts/build-hosted.sh'),'utf8');

test('header uses the supplied wordmark and an accessible name',()=>{
  assert.match(html,/<strong[^>]*><span class="brand-wordmark" role="img" aria-label="Farscape">Farscape<\/span><\/strong>/);
  assert.match(html,/mask:\s*url\(['"]?assets\/farscape-wordmark\.png/);
});
test('light and dark favicon assets are embedded and transparent',()=>{
  assert.match(build,/cp web\/assets\/\*\.png/);
  for(const name of ['farscape-wordmark','farscape-icon-black','farscape-icon-white']){
    const filename=`${name}.png`;
    const image=fs.readFileSync(path.join(__dirname,'assets',filename));
    assert.equal(image.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.ok([4,6].includes(image[25]),`${filename} has an alpha channel`);
  }
  assert.match(html,/farscape-icon-black\.png[^>]*prefers-color-scheme:\s*light/);
  assert.match(html,/farscape-icon-white\.png[^>]*prefers-color-scheme:\s*dark/);
});
