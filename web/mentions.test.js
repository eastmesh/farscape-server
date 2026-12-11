// Typing @ lists people to mention; the Chat message box fills the column before its text shrinks.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
function load(data,contacts=[],me='Desk'){
  const ctx={data,contacts:new Map(contacts.map((c,i)=>[100+i,c])),lastState:{radio:{name:me}},String};vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('const MENTION_LIMIT='),app.indexOf('function mentionConversation('))+';this.api={mentionQuery,mentionCandidates};',ctx);
  return ctx.api;
}
const box=(value,caret=value.length)=>({value,selectionStart:caret,selectionEnd:caret});
test('the list opens after an @ that starts a word, and follows what is typed after it',()=>{
  const {mentionQuery}=load([]);
  assert.deepEqual({...mentionQuery(box('@'))},{start:0,query:''});
  assert.deepEqual({...mentionQuery(box('hi @Ma'))},{start:3,query:'Ma'});
  assert.deepEqual({...mentionQuery(box('hi @Ma and',6))},{start:3,query:'Ma'},'up to the caret');
  assert.equal(mentionQuery(box('mail@host')),null,'not inside a word');
  assert.equal(mentionQuery(box('@[Maya] ')),null,'not after a finished mention');
  assert.equal(mentionQuery(box('@a\nb')),null);
  assert.equal(mentionQuery(box('no at sign')),null);
  assert.equal(mentionQuery({value:'@ab',selectionStart:1,selectionEnd:3}),null,'not while text is selected');
});
test('people who wrote here come first, newest first, then companions; you are left out',()=>{
  const data=[[1,1,'Sam','a'],[1,2,'Maya','b'],[2,3,'Jo','c'],[1,4,'You','d'],[1,5,'Desk','e'],[1,6,'Sam','f']];
  const {mentionCandidates}=load(data,[{kind:'dm',name:'Zed'},{kind:'room',name:'Hut'},{kind:'dm',name:'alex'},{kind:'dm',name:'maya'}]);
  assert.deepEqual([...mentionCandidates(1,'')],['Sam','Maya','alex','Zed']);
  assert.deepEqual([...mentionCandidates(1,'a')],['alex','Sam','Maya'],'names starting with the text first');
  assert.deepEqual([...mentionCandidates(2,'')],['Jo','alex','maya','Zed']);
  assert.deepEqual([...mentionCandidates(1,'q')],[]);
});
test('the picker is a list of 44-pixel rows, and every message box offers it',()=>{
  assert.match(html,/<ul id="mentionPicker" role="listbox" aria-label="Mention someone" hidden><\/ul>/);
  assert.match(html,/#mentionPicker li\{min-height:44px/);
  assert.match(app,/for\(const id of \['draft','messageZoomReplyInput','timelineComposeInput'\]\)/);
  for(const id of ['draft','messageZoomReplyInput','timelineComposeInput'])assert.match(app,new RegExp(`\\$\\('${id}'\\)\\.addEventListener\\('keydown',e=>\\{(?:\\n  )?if\\(mentionKeydown\\(e\\)\\)return;`),id);
  assert.match(app,/const \{input,start,names,index\}=mentionState,caret=input\.selectionStart,text=`@\[\$\{names\[index\]\}\] `;/,'written like a reply');
});
test('the Chat message box takes the messages’ space, then shrinks its text to 12 px before scrolling',()=>{
  assert.match(app,/const MIN_DRAFT_TEXT_PX=12;/);
  assert.match(app,/return Math\.max\(44,Math\.round\(box\.height\+list\.height-Math\.max\(0,box\.bottom-screenBottom\)-6\)\);/);
  assert.match(html,/#chat \.conversation>#messages\{min-height:0;flex:1 1 auto\}/);
});
