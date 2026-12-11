const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function load(stored={},names={}){
  const code=app.slice(app.indexOf('function trackChosenEmoji('),app.indexOf('function fillChannelTrackLabel('));
  const ctx={channelPreferenceIds:new Map([[0,'c0'],[1,'c1']]),contactPreferenceIds:new Map([[10,'bob'],[11,'amy']]),channelEmojis:stored,
    channels:{0:names[0]??'Public',1:names[1]??'#hike 🥾'},contacts:new Map([[10,{kind:'dm',name:names[10]??'Bob 🚲'}],[11,{kind:'dm',name:'Amy'}]])};
  vm.createContext(ctx);vm.runInContext(code,ctx);return ctx;
}
test('the first emoji in a name is the track emoji when none is chosen',()=>{
  const ctx=load();
  assert.equal(ctx.trackChosenEmoji('dm',10),'🚲');
  assert.equal(ctx.trackChosenEmoji('channel',1),'🥾');
  assert.equal(ctx.trackChosenEmoji('dm',11),'','no emoji in the name');
  assert.equal(ctx.trackChosenEmoji('channel',0),'');
  assert.equal(load({'dm:bob':'🐼'}).trackChosenEmoji('dm',10),'🐼','a chosen emoji wins');
});
test('whole emojis are taken, and text symbols are not',()=>{
  const {firstNameEmoji:f}=load();
  assert.equal(f('Ann 👍🏽 and 🐻'),'👍🏽');
  assert.equal(f('Crew 👩‍🚀 base'),'👩‍🚀');
  assert.equal(f('Team 🇬🇧'),'🇬🇧');
  assert.equal(f('Fam 👨‍👩‍👧‍👦'),'👨‍👩‍👧‍👦');
  assert.equal(f('Love ❤️ it'),'❤️','a text-style symbol with U+FE0F');
  assert.equal(f('Acme© ™ #1 ↔'),'','plain symbols and digits are not emojis');
  assert.equal(f(undefined),'');
});
test('a name emoji is not shown twice beside the name',()=>{
  const ctx=load();
  assert.equal(ctx.nameBesideTrackEmoji('dm',10,'Bob 🚲','🚲'),'Bob');
  assert.equal(load({},{10:'🚲 Bob 🚲'}).nameBesideTrackEmoji('dm',10,'🚲 Bob 🚲','🚲'),'Bob 🚲','only the first is taken out');
  assert.equal(load({'dm:bob':'🚲'}).nameBesideTrackEmoji('dm',10,'Bob 🚲','🚲'),'Bob 🚲','a chosen emoji leaves the name alone');
  assert.equal(load({},{10:'🚲'}).nameBesideTrackEmoji('dm',10,'🚲','🚲'),'🚲','a name that is only the emoji stays');
});
test('filling missing emojis reads the stored emojis and skips names with one',()=>{
  assert.match(app,/async function currentTrackEmojis\(\)\{/);
  const handler=app.slice(app.indexOf("$('channelEmojiAutofill').onclick"),app.indexOf("$('channelEmojiSize').value"));
  assert.ok(handler.indexOf('firstNameEmoji(trackNameForKey(key))')<handler.indexOf('autoAssignChannelEmojis('));
});
test('track labels never clip their emoji, which is as tall as its font',()=>{
  assert.match(html,/#board \.track-emoji\{[^}]*line-height:normal;/);
  assert.match(html,/#board \.track-header \.name\.has-track-emoji\{[^}]*overflow:visible\}/);
  assert.match(html,/#board \.row\.track-group-row \.track-header \.name\.has-track-emoji\{overflow:visible\}/);
});
