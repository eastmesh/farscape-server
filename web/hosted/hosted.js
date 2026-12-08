"use strict";
// Hosted mode (docs/service-discovery.html): Farscape served as static files, with the visitor's
// own radio connected to this page over USB (Web Serial) or Bluetooth (Web Bluetooth).
//
// The interface (app.js) is the same as the installed service's. It talks to the service only
// through fetch('/api/...'); this script answers those requests from the companion service
// compiled to WebAssembly (core.js), so app.js runs unchanged. It also:
// - opens the radio when the visitor presses Connect, and reopens a saved one when it can,
// - keeps the service's files in IndexedDB, with a backup and restore in Settings → Connection,
// - lets only one tab at a time run the service,
// - hides what a browser can't do (TCP, Bluetooth scanning, updates, server-side profiles and
//   the e-reader page).
//
// Loaded with defer, after core.js and transports.js and before app.js.
(function(){
  const T=window.FarscapeTransports, C=window.FarscapeCore;
  const here=document.currentScript && document.currentScript.src || location.href;
  const WASM=new URL('farscape_hosted.wasm'+(document.currentScript && document.currentScript.dataset.wasmVersion?'?v='+document.currentScript.dataset.wasmVersion:''),here).href;
  const DB_NAME='farscape-hosted-files', STORE='files', LOCK='farscape-hosted';
  const TICK_MS=100, SAVE_MS=1000, RECONNECT_MS=10000;
  const support=T.support();
  const jsonHeaders={'Content-Type':'application/json'};

  let clock=null, clockTimer=null;
  let svc=null, started=false, db=null, link=null, linkKind=null, bleDevice=null, connecting=null, blocked=null;
  let pendingSave=Promise.resolve();

  // ---------------------------------------------------------------- notices

  function notice(id,text,action){
    let box=document.getElementById(id);
    if(!box){
      box=document.createElement('div');
      box.id=id; box.className='hosted-notice'; box.setAttribute('role','status');
      document.body.prepend(box);
    }
    box.replaceChildren();
    const p=document.createElement('p'); p.textContent=text; box.append(p);
    if(action){ const b=document.createElement('button'); b.type='button'; b.textContent=action.label; b.onclick=action.run; box.append(b); }
    const close=document.createElement('button'); close.type='button'; close.textContent='Dismiss'; close.onclick=()=>box.remove(); box.append(close);
  }

  // ---------------------------------------------------------------- storage (IndexedDB)

  const req2p=r=>new Promise((res,rej)=>{ r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); });
  function openDb(){
    const r=indexedDB.open(DB_NAME,1);
    r.onupgradeneeded=()=>r.result.createObjectStore(STORE);
    return req2p(r);
  }
  function allFiles(){
    return new Promise((res,rej)=>{
      const out=[], tx=db.transaction(STORE,'readonly'), r=tx.objectStore(STORE).openCursor();
      r.onsuccess=()=>{ const c=r.result; if(c){ out.push([String(c.key),new Uint8Array(c.value)]); c.continue(); } else res(out); };
      r.onerror=()=>rej(r.error);
    });
  }
  function writeFiles(changes,clear){
    return new Promise((res,rej)=>{
      const tx=db.transaction(STORE,'readwrite'), st=tx.objectStore(STORE);
      if(clear) st.clear();
      for(const [path,bytes] of changes){ if(bytes) st.put(bytes,path); else st.delete(path); }
      tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); tx.onabort=()=>rej(tx.error);
    });
  }
  /** Store what the service changed since the last save. */
  function save(){
    if(!svc || !db) return pendingSave;
    const changes=svc.takeFiles();
    if(!changes.length) return pendingSave;
    pendingSave=pendingSave.then(()=>writeFiles(changes)).catch(e=>{
      notice('hostedStorageNotice','Farscape could not save to this browser\'s storage: '+(e&&e.message||e)+'. Download a backup from Settings → Connection.');
    });
    return pendingSave;
  }

  // ---------------------------------------------------------------- the radio link

  /** Run the service, send what it queued to the radio, and save what changed. */
  function pump(){
    if(!svc) return;
    svc.tick();
    const out=svc.linkTake();
    if(out.length && link){
      const frames=linkKind==='ble'?C.splitFrames(out):[out];
      for(const f of frames) link.write(f).catch(e=>closeLink(link,e));
    }
  }

  function closeLink(which,err){
    if(which!==link) return;
    link=null;
    svc.linkClosed(err?(err.message||String(err)):'');
    pump();
  }

  /** Hand an opened link to the service. */
  function attach(l,kind){
    link=l; linkKind=kind;
    l.onData=bytes=>{ if(link===l){ svc.linkData(bytes); pump(); } };
    l.onClose=err=>closeLink(l,err);
    svc.linkOpen(kind,l.name);
    pump();
  }

  async function dropLink(){
    const l=link; link=null;
    if(l) await l.close().catch(()=>{});
  }

  /** USB ports this site may already use, by name. */
  async function grantedPorts(){
    if(!support.usb) return [];
    try { return await navigator.serial.getPorts(); } catch(e){ return []; }
  }

  /** Open a radio: `endpoint` 'new' asks the visitor to choose one; a name reopens that one. */
  async function connect(kind,endpoint,quiet){
    if(blocked) throw new Error(blocked);
    if(kind==='serial'){
      if(!support.usb) throw new Error(unsupportedText('USB'));
      let port=null;
      if(endpoint && endpoint!=='new') port=(await grantedPorts()).find(p=>T.portName(p)===endpoint)||null;
      if(!port && quiet) return false;
      if(!port) port=await navigator.serial.requestPort();
      await dropLink();
      const l=new T.SerialLink();
      await l.open(port);
      attach(l,'serial');
      return true;
    }
    if(kind==='ble'){
      if(!support.bluetooth) throw new Error(unsupportedText('Bluetooth'));
      let device=endpoint && endpoint!=='new' && bleDevice && bleDevice.name===endpoint ? bleDevice : null;
      if(!device && quiet) return false;
      if(!device) device=await T.BleLink.choose();
      await dropLink();
      const l=new T.BleLink();
      await l.open(device);
      bleDevice=device;
      attach(l,'ble');
      return true;
    }
    throw new Error('Choose USB or Bluetooth');
  }

  function unsupportedText(what){
    return support.secure
      ? 'This browser can\'t reach a radio by '+what+'. Use Chrome or Edge on a computer (or Chrome on Android for Bluetooth), or install Farscape.'
      : 'Connecting a radio needs this page to be opened over HTTPS.';
  }

  /** Reopen the saved radio without asking, where the browser allows it (a USB port this site
   *  was given, or a Bluetooth radio still known to this page). */
  async function reconnect(){
    if(!svc || link || connecting || blocked) return;
    let st;
    try { st=JSON.parse(svc.state()).link; } catch(e){ return; }
    const saved=st && st.saved;
    if(!saved || !saved.page || !st.autoReconnect || st.status!=='Disconnected') return;
    connecting=connect(saved.kind,saved.endpoint,true).catch(()=>false).finally(()=>{ connecting=null; });
    await connecting;
  }

  // ---------------------------------------------------------------- the API app.js calls

  const json=(status,body)=>new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:jsonHeaders});

  async function devices(){
    const serial=[['new','Choose a USB radio…']].concat((await grantedPorts()).map(p=>[T.portName(p),T.portName(p)]));
    const ble=[['new','Choose a Bluetooth radio…']].concat(bleDevice?[[bleDevice.name,bleDevice.name]]:[]);
    return {serial,ble};
  }

  async function action(body){
    let value; try { value=JSON.parse(body); } catch(e){ value={}; }
    switch(value && value.op){
      case 'connect':
        try {
          if(!['serial','ble'].includes(value.transport)) return json(400,{error:'Choose USB serial or Bluetooth LE'});
          await connect(value.transport,value.endpoint,false);
          return json(202,{accepted:true});
        } catch(e){
          return json(400,{error:e && e.name==='NotFoundError'?'No radio was chosen':(e&&e.message||String(e))});
        }
      case 'scan':
        // The browser's own list finds Bluetooth radios when Connect is pressed.
        return json(202,{accepted:true});
      case 'disconnect': case 'forget': {
        await dropLink();
        const r=svc.action(body); pump(); save();
        return json(r.status,r.body);
      }
      default: {
        const r=svc.action(body); pump();
        return json(r.status,r.body);
      }
    }
  }

  async function api(path,method,body){
    await ready;
    if(blocked) throw new TypeError(blocked);
    if(method==='GET'){
      switch(path){
        case '/api/state': return json(200,svc.state());
        case '/api/contacts': return json(200,svc.contacts());
        case '/api/settings': { const s=svc.settings(); return s==='{}'?json(404,{error:'Not connected'}):json(200,s); }
        case '/api/devices': return json(200,await devices());
        // No updater, and no profiles kept on a server: Export and Import keep settings.
        case '/api/update': case '/api/profiles': case '/api/profile': return json(404,{error:'Not available in the browser version'});
      }
    }
    if(method==='POST' && path==='/api/action') return action(body);
    if(method==='POST' && path==='/api/profile') return json(404,{error:'Profiles are not kept on a server in the browser version; use Export instead.'});
    return json(404,{error:'Not found'});
  }

  const realFetch=window.fetch.bind(window);
  window.fetch=function(input,init){
    const url=new URL(typeof input==='string'?input:(input&&input.url)||String(input),location.href);
    if(url.origin!==location.origin || !url.pathname.startsWith('/api/')) return realFetch(input,init);
    const method=String((init&&init.method)||(input&&input.method)||'GET').toUpperCase();
    const body=init && typeof init.body==='string' ? init.body : '';
    return api(url.pathname,method,body);
  };

  // ---------------------------------------------------------------- backup and restore

  const b64=bytes=>{ let s=''; for(let i=0;i<bytes.length;i+=0x8000) s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000)); return btoa(s); };
  const unb64=s=>{ const bin=atob(s), b=new Uint8Array(bin.length); for(let i=0;i<b.length;i++) b[i]=bin.charCodeAt(i); return b; };

  async function backup(){
    await save();
    const files={};
    for(const [path,bytes] of await allFiles()) files[path]=b64(bytes);
    const blob=new Blob([JSON.stringify({format:'farscape-hosted-data',version:1,exported:new Date().toISOString(),files})],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download='farscape-data-'+new Date().toISOString().slice(0,10)+'.json';
    document.body.append(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }

  async function restore(file){
    const status=document.getElementById('hostedDataStatus');
    let data;
    try { data=JSON.parse(await file.text()); } catch(e){ data=null; }
    if(!data || data.format!=='farscape-hosted-data' || data.version!==1 || typeof data.files!=='object'){
      status.textContent='That file is not a Farscape data backup.'; return;
    }
    if(!confirm('Replace the message history and radio data in this browser with the backup? The page will reload.')) return;
    try {
      const changes=Object.keys(data.files).filter(p=>typeof data.files[p]==='string').map(p=>[p,unb64(data.files[p])]);
      await dropLink();
      svc=null; // stop saving the data being replaced
      await writeFiles(changes,true);
      location.reload();
    } catch(e){ status.textContent='Restore failed: '+(e&&e.message||e); }
  }

  // ---------------------------------------------------------------- the interface

  function adaptPage(){
    const style=document.createElement('style');
    style.textContent=[
      // TCP, scanning and the PIN box don't apply: the browser's own list finds radios and
      // the operating system asks for a Bluetooth PIN.
      '#endpointLabel,#scan,#pinLabel,#kindleTab,[data-settings-tab="updates"]{display:none!important}',
      '.hosted-notice{position:relative;z-index:50;display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0;padding:8px 14px;background:#3a2b12;color:#f6e7c1;border-bottom:1px solid #6b5426;font-size:14px}',
      '.hosted-notice p{margin:0;flex:1 1 280px}',
      '.hosted-notice button{font:inherit}',
      '#hostedData p{margin:.4em 0}',
    ].join('\n');
    document.head.append(style);
    const tcp=document.querySelector('#transport option[value="tcp"]');
    if(tcp) tcp.remove();
    const transport=document.getElementById('transport');
    if(transport) transport.value=support.usb||!support.bluetooth?'serial':'ble';
    const serverProfiles=document.getElementById('profileServerList');
    const box=serverProfiles && serverProfiles.closest('fieldset');
    if(box) box.hidden=true;
    const connectHelp=document.querySelector('[data-settings-page="connection"] .settings-actions + p.muted');
    if(connectHelp) connectHelp.textContent='Your radio connects straight to this browser by USB or Bluetooth; nothing is sent to the website. Choose a radio and press Connect. A radio is saved once it answers, and is reopened when you come back where the browser allows it (USB radios this site may use; Bluetooth while the page stays open).';
    const page=document.querySelector('[data-settings-page="connection"]');
    if(page){
      const data=document.createElement('fieldset');
      data.id='hostedData';
      const legend=document.createElement('legend'); legend.textContent='Data in this browser';
      const about=document.createElement('p'); about.className='muted';
      about.textContent='Message history, contacts, channels and saved room logins are kept in this browser only. Download a backup now and then: clearing site data, or a browser short of space, can remove them. Display settings are saved with Export in Display settings.';
      const actions=document.createElement('div'); actions.className='settings-actions';
      const down=document.createElement('button'); down.type='button'; down.id='hostedBackup'; down.textContent='Download backup';
      const up=document.createElement('button'); up.type='button'; up.id='hostedRestore'; up.textContent='Restore backup…';
      const input=document.createElement('input'); input.type='file'; input.accept='application/json,.json'; input.hidden=true; input.id='hostedRestoreFile';
      const status=document.createElement('p'); status.id='hostedDataStatus'; status.className='muted'; status.setAttribute('aria-live','polite');
      down.onclick=()=>backup().then(()=>{ status.textContent='Backup downloaded.'; },e=>{ status.textContent='Backup failed: '+(e&&e.message||e); });
      up.onclick=()=>input.click();
      input.onchange=()=>{ if(input.files[0]) restore(input.files[0]); input.value=''; };
      actions.append(down,up,input);
      data.append(legend,about,actions,status);
      page.append(data);
    }
  }

  // ---------------------------------------------------------------- start

  async function holdLock(){
    if(!navigator.locks) return true;
    return new Promise(res=>{
      navigator.locks.request(LOCK,{ifAvailable:true},lock=>{
        res(!!lock);
        // Held for as long as this page is open.
        return lock?new Promise(()=>{}):undefined;
      }).catch(()=>res(true));
    });
  }

  /** Run the service every TICK_MS, save every SAVE_MS and try to reopen the radio every
   *  RECONNECT_MS. The ticks come from a worker (ticker.js), so they keep coming while the tab is
   *  hidden; where a worker can't start, page timers do the same, more slowly in the background. */
  function startClock(){
    let n=0;
    const tick=()=>{
      n++;
      pump();
      if(n%(SAVE_MS/TICK_MS)===0) save();
      if(n%(RECONNECT_MS/TICK_MS)===0) reconnect();
    };
    try {
      const worker=new Worker(new URL('ticker.js',here).href);
      worker.onmessage=tick;
      worker.onerror=()=>{ worker.terminate(); fallback(); };
      worker.postMessage({ms:TICK_MS});
      clock=worker;
    } catch(e){ fallback(); }
    function fallback(){ if(!clockTimer) clockTimer=setInterval(tick,TICK_MS); }
  }

  async function boot(){
    if(!await holdLock()){
      blocked='Farscape is already open in another tab or window. Close it there, then reload this page.';
      notice('hostedTabNotice',blocked,{label:'Reload',run:()=>location.reload()});
      return;
    }
    if(!support.usb && !support.bluetooth) notice('hostedSupportNotice',unsupportedText('USB or Bluetooth')+' You can still read the messages kept in this browser.');
    const core=await C.loadCore(WASM);
    svc=core.service;
    try {
      db=await openDb();
      for(const [path,bytes] of await allFiles()) svc.loadFile(path,bytes);
    } catch(e){
      db=null;
      notice('hostedStorageNotice','This browser won\'t let Farscape keep data (private browsing, or storage turned off), so messages are lost when the page closes.');
    }
    svc.start();
    started=true;
    if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
    startClock();
    // Save before the page goes away; hidden tabs run timers rarely.
    document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='hidden') save(); });
    window.addEventListener('pagehide',()=>{ save(); });
    // A USB radio this site may use was plugged back in.
    if(support.usb && navigator.serial.addEventListener) navigator.serial.addEventListener('connect',()=>reconnect());
    pump();
    reconnect();
    if('serviceWorker' in navigator && location.protocol==='https:') navigator.serviceWorker.register(new URL('../sw.js',here).href).catch(()=>{});
  }

  adaptPage();
  const ready=boot().catch(e=>{
    blocked='Farscape could not start in this browser: '+(e&&e.message||e);
    notice('hostedStartNotice',blocked);
  });

  window.FarscapeHosted={ready,pump,save,clock:()=>clock?'worker':clockTimer?'timers':null,state:()=>started&&svc?JSON.parse(svc.state()):null};
})();
