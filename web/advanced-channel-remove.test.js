const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');

test('advanced channels offer removal from the radio behind a confirmation box',()=>{
  assert.match(source,/button\(row,'Remove from radio',async\(\)=>\{const answer=await confirmRemoval\(\{title:`Remove \$\{name\}\?`,[^]*?history:'Also delete its message history from this browser'\}\);if\(answer\) await queue\('channel',\{slot,remove:true,confirm:'REMOVE',clearHistory:answer\.clearHistory\},'Removed\.'\)/);
});

test('the track settings dialog removes any chat type from the radio after a confirmation box',()=>{
  assert.match(html,/<button id="channelSettingsDelete" type="button" hidden>Remove channel from radio<\/button>/);
  assert.match(source,/\$\('channelSettingsDelete'\)\.hidden=!\(radioReady && \(kind==='channel'\?channelSlots\.has\(id\):contacts\.get\(id\)\?\.kind===kind\)\)/);
  assert.match(source,/textContent=`Remove \$\{kind==='channel'\?'channel':kind==='room'\?'room':'contact'\} from radio`/);
  const helper=source.slice(source.indexOf('async function removeConversation('),source.indexOf("$('channelSettingsClearHistory').onclick"));
  assert.match(helper,/const answer=await confirmRemoval\(\{title:`Remove \$\{target\.name\}\?`/);
  assert.match(helper,/history:'Also delete its message history from this browser'/);
  assert.match(helper,/if\(!answer \|\| !conversationOnRadio\(target\) \|\| !proceed\(\)\)return false;/);
  assert.match(helper,/action\('channel',\{slot:channelSlots\.get\(target\.id\),remove:true,confirm:'REMOVE',clearHistory:answer\.clearHistory\}\)/);
  assert.match(helper,/action\('remove-contact',\{destination:target\.id,confirm:'REMOVE',clearHistory:answer\.clearHistory\}\)/);
  const handler=source.slice(source.indexOf("$('channelSettingsDelete').onclick"),source.indexOf("$('channelSettingsColor').addEventListener"));
  assert.match(handler,/removeConversation\(target,\(\)=>\{if\(channelSettingsTarget!==target\)return false;/,'a removal confirmed after the dialog moved on is dropped');
  assert.match(source,/if\(Number\.isInteger\(ch\.slot\)\)channelSlots\.set\(ch\.id,ch\.slot\)/);
});

test('advanced settings refresh after a button press but not while typing',()=>{
  const guard=source.match(/if \(signature===settingsSignature \|\|[^\n]*return;/)[0];
  assert.match(guard,/document\.activeElement\.matches\?\.\('input,select,textarea'\)/);
});

test('the connect-a-companion note hides once the settings it stands in for are shown',()=>{
  assert.match(html,/section:not\(\[hidden\]\)\+\.settings-unavailable\{display:none\}/);
  for(const id of ['radioSettings','deviceSettings','advanced'])assert.match(html,new RegExp(`<section id="${id}"[^]*?</section><p class="muted settings-unavailable">`));
});

test('a channel slot keeps its buttons together in one action group',()=>{
  assert.match(source,/element\('div','','channel-slot'\)/);
  assert.match(source,/const actions=element\('div','','channel-slot-actions'\);actions\.append\(\.\.\.row\.querySelectorAll\(':scope>button'\)\);row\.append\(actions\);/);
  assert.match(html,/#advanced \.channel-slot\{display:flex;flex-wrap:wrap;align-items:flex-end/);
});

test('track settings can delete a conversation\'s message history after a confirmation',()=>{
  assert.match(html,/<button id="channelSettingsClearHistory" type="button" hidden>Delete message history…<\/button>/);
  assert.match(source,/\$\('channelSettingsClearHistory'\)\.hidden=!conversationMessageCount\(kind,id\);/);
  const helper=source.slice(source.indexOf('async function deleteConversationHistory('),source.indexOf('function conversationOnRadio('));
  assert.match(helper,/if\(!await confirmRemoval\(\{[^]*action:'Delete history'\}\)\)return false;/);
  assert.match(helper,/action\('clear-history',\{destination:target\.id,confirm:'CLEAR'\}\)/);
  assert.match(source,/\$\('channelSettingsClearHistory'\)\.onclick=async\(\)=>\{[^]*?deleteConversationHistory\(target\)/);
});
