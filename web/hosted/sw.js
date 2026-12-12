"use strict";
// Hosted mode's service worker: keeps the site usable offline once visited, so the messages kept
// in this browser can be read, and a radio connected, with no network. Network first: whenever
// the host is reachable the page is current; otherwise the copy from the last visit is used.
// scripts/build-hosted.sh fills in the version.
const CACHE='farscape-hosted-__VERSION__';

self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys()
    .then(keys=>Promise.all(keys.filter(k=>k.startsWith('farscape-hosted-')&&k!==CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const req=event.request, url=new URL(req.url);
  if(req.method!=='GET' || url.origin!==self.location.origin) return;
  event.respondWith(fetch(req).then(res=>{
    if(res.ok && res.type==='basic'){
      const copy=res.clone();
      caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});
    }
    return res;
  }).catch(()=>caches.match(req,{ignoreSearch:req.mode==='navigate'}).then(hit=>hit||Promise.reject(new Error('offline')))));
});
// A message notification shown through this worker (Chrome on Android): clicking it brings Farscape forward.
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    const open=list.find(c=>new URL(c.url).origin===self.location.origin);
    return open?open.focus():self.clients.openWindow(new URL('./',self.registration.scope).href);
  }));
});
