'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const notify=require('./notifications.js');
const app=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8'),build=fs.readFileSync(__dirname+'/../scripts/build-hosted.sh','utf8'),hosted=fs.readFileSync(__dirname+'/hosted/hosted.js','utf8'),sw=fs.readFileSync(__dirname+'/hosted/sw.js','utf8');
const msg=(text,sender='Sam')=>[3,100,sender,text,1,null,null,false];

test('notifications are only offered on HTTPS installs',()=>{
  const Notification=function(){};Notification.permission='granted';
  assert.equal(notify.availability({location:{protocol:'http:'},isSecureContext:true,Notification}),'insecure','not even on http://localhost');
  assert.equal(notify.availability({location:{protocol:'https:'},isSecureContext:true,Notification}),'granted');
  assert.equal(notify.availability({location:{protocol:'https:'},isSecureContext:true}),'unsupported');
  Notification.permission='denied';assert.equal(notify.availability({location:{protocol:'https:'},Notification}),'denied');
  assert.match(notify.statusText('insecure'),/HTTPS/);
  assert.match(html,/Only available when Farscape is served over HTTPS\./);
});
test('direct mode shows DMs and mentions of us; all shows everything; muted chats never notify',()=>{
  assert.equal(notify.wanted('direct',{kind:'dm',text:'hi',ownName:'Me'}),true);
  assert.equal(notify.wanted('direct',{kind:'channel',text:'hi',ownName:'Me'}),false);
  assert.equal(notify.wanted('direct',{kind:'channel',text:'@[me] look',ownName:'Me'}),true);
  assert.equal(notify.wanted('direct',{kind:'room',text:'@[Me]',ownName:''}),false);
  assert.equal(notify.wanted('all',{kind:'channel',text:'hi'}),true);
  assert.equal(notify.wanted('all',{kind:'dm',text:'hi',muted:true}),false);
  assert.equal(notify.wanted('off',{kind:'dm',text:'hi'}),false);
  assert.equal(notify.normaliseMode('nope'),'off');
});
test('one notification per conversation: latest message, sender, and how many more',()=>{
  assert.deepEqual(notify.content({kind:'channel',conversation:'#public',sender:'Sam',messages:[msg('a'),msg('@[Me] b')],showText:true}),{title:'Sam · #public',body:'@Me b\n+1 more'});
  assert.deepEqual(notify.content({kind:'dm',conversation:'Sam',sender:'Sam',messages:[msg('hello')],showText:false}),{title:'Sam',body:'New message'});
  assert.equal(notify.content({kind:'dm',conversation:'Sam',sender:'Sam',messages:[msg('x'.repeat(300))],showText:true}).body.length,180);
});
test('permission works with promise and callback browsers, and a refused notification reports false',async()=>{
  const promised=function(){};promised.permission='default';promised.requestPermission=()=>Promise.resolve('granted');
  assert.equal(await notify.requestPermission({Notification:promised}),'granted');
  const callback=function(){};callback.permission='default';callback.requestPermission=cb=>{cb('denied');};
  assert.equal(await notify.requestPermission({Notification:callback}),'denied');
  const shown=[];class Note{constructor(t,o){shown.push([t,o]);}}
  assert.equal(notify.show({Notification:Note},{title:'T',body:'B',tag:'farscape:x'}),true);
  assert.deepEqual(shown,[['T',{body:'B',tag:'farscape:x',icon:undefined,renotify:true}]]);
  assert.equal(notify.show({Notification:class{constructor(){throw new TypeError('Illegal constructor');}}},{title:'T'}),false);
});
test('the detector hands over the new incoming messages without changing its result',()=>{
  const d=require('./channel-audio.js').createDetector(),m=(id,out=false)=>[0,0,'s','t',id,null,null,out];
  d.update('s',[{id:'a',messages:[m(1)]}]);
  const arrived=d.update('s',[{id:'a',messages:[m(1),m(2),m(3,true)]}]);
  assert.deepEqual(arrived,['a']);assert.deepEqual(arrived.messages.get('a').map(x=>x[4]),[2]);
});
test('the page wires notifications to arrivals, settings and profiles, and the site ships the script',()=>{
  assert.match(app,/if\(arrived\?\.length\)notifyArrivals\(arrived\);/);
  assert.match(app,/if\(notifyBackgroundOnly && document\.visibilityState==='visible' && document\.hasFocus\(\)\)return;/);
  assert.match(app,/PROFILE_KEYS\.push\('notificationMode','notifyBackgroundOnly','notifyShowText'\);/);
  assert.match(html,/<script src="channel-audio\.js" defer><\/script><script src="notifications\.js" defer><\/script><script src="browser\/core\.js"/,"before hosted.js, which wraps show(), and app.js");
  assert.match(build,/cp web\/color-picker\.js web\/channel-audio\.js web\/notifications\.js /);
});
test('where the browser refuses page notifications (Chrome on Android), the service worker shows them and a click brings Farscape forward',async()=>{
  assert.match(hosted,/const pageShow=notifications\.show;/);
  assert.match(sw,/self\.addEventListener\('notificationclick'/);
  // Run hosted.js's wrapper on its own.
  const start=hosted.indexOf('  const notifications=window.MessageNotifications;'),end=hosted.indexOf('  setUpPage();');
  const shown=[],api={show:()=>false};
  const registration={showNotification:(t,o)=>{shown.push([t,o.tag]);return Promise.resolve();}};
  const navigator={serviceWorker:{controller:{},getRegistration:()=>Promise.resolve(registration)}};
  new Function('window','navigator',hosted.slice(start,end))({MessageNotifications:api},navigator);
  assert.equal(api.show({}, {title:'Sam',body:'hi',tag:'farscape:k'}),true);
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(shown,[['Sam','farscape:k']]);
  navigator.serviceWorker.controller=null;
  assert.equal(api.show({}, {title:'Sam',body:'hi',tag:'farscape:k'}),false,'no worker in control: reports it could not show it');
});
