/* Desktop notifications for new messages: which arrivals to show, what they say, and the browser's permission.
   Only for Farscape served over HTTPS (for example behind a reverse proxy with a certificate). Farscape itself serves
   plain HTTP; browsers would allow notifications on http://localhost too, but Farscape supports them on HTTPS installs
   only, so every device behaves the same way. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.MessageNotifications=api;})(typeof window!=='undefined'?window:null,function(){
'use strict';
const MODES=['off','direct','all'];
function normaliseMode(value){return MODES.includes(value)?value:'off';}
// A mention of us is written @[our name], as the mention picker inserts it.
function mentions(text,ownName){
  const name=String(ownName??'').trim().toLowerCase();
  return !!name && String(text??'').toLowerCase().includes(`@[${name}]`);
}
// 'direct' shows direct messages and messages that mention us; 'all' every incoming message. Muted chats never notify.
function wanted(mode,{kind,text,ownName,muted}){
  if(mode==='off'||muted)return false;
  return mode==='all' || kind==='dm' || mentions(text,ownName);
}
function plainText(text){return String(text??'').replace(/@\[([^\]]+)\]/g,'@$1').replace(/\s+/g,' ').trim();}
// One notification per conversation: the latest message, and how many more came with it.
function content({kind,conversation,sender,messages,showText}){
  const name=String(sender??'').trim(),last=messages[messages.length-1],more=messages.length-1;
  const title=kind==='dm'||!name?conversation:`${name} · ${conversation}`;
  let body=showText?plainText(last&&last[3]):'New message';
  if(body.length>180)body=`${body.slice(0,179)}…`;
  if(more>0)body+=`${body?'\n':''}+${more} more`;
  return {title,body};
}
// 'insecure' (not served over HTTPS), 'unsupported', or the permission: 'default', 'granted' or 'denied'.
function availability(env){
  if(env.location?.protocol!=='https:' || env.isSecureContext===false)return 'insecure';
  if(!env.Notification||typeof env.Notification!=='function')return 'unsupported';
  return ['default','granted','denied'].includes(env.Notification.permission)?env.Notification.permission:'default';
}
// Older Safari takes a callback; newer browsers return a promise. Either way this resolves to the permission.
function requestPermission(env){
  return new Promise(resolve=>{
    let done=false;const finish=value=>{if(!done){done=true;resolve(value||availability(env));}};
    try{const result=env.Notification.requestPermission(finish);if(result&&typeof result.then==='function')result.then(finish,()=>finish());}
    catch{finish();}
  });
}
// Shows one notification; false where the browser refuses (Android, for one, only allows them from a service worker).
function show(env,{title,body,tag,icon,onclick}){
  try{
    const note=new env.Notification(title,{body,tag,icon,renotify:!!tag});
    if(onclick)note.onclick=event=>{event?.preventDefault?.();try{note.close();}catch{}onclick();};
    return true;
  }catch{return false;}
}
function statusText(state){
  return {
    insecure:'Notifications need Farscape served over HTTPS, for example behind a reverse proxy with a certificate. This page uses plain HTTP, so they are off.',
    unsupported:'This browser can’t show notifications.',
    denied:'Notifications are blocked for this page. Allow them in the browser’s site settings (the icon left of the address), then choose again here.',
    default:'The browser will ask to allow notifications when you turn them on.',
    granted:'Notifications are allowed.'
  }[state]||'';
}
return {MODES,normaliseMode,mentions,wanted,plainText,content,availability,requestPermission,show,statusText};
});
