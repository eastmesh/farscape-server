/* Repeater admin. Repeaters are listed at the bottom of the chat list; choosing one opens this panel in place of the
   conversation, to log in to it and look after it: how it is doing, setting it up, its neighbours, who may log in, and
   its console. The server does the talking (src/repeater.rs) and this page polls /api/repeater while one is open. */
(function(){
  'use strict';

  // ------------------------------------------------------------ reading what the repeater says (tested in node)

  // Approximate charge of a single lithium cell from its voltage, as most repeaters run on one.
  const LIION=[[4200,100],[4150,95],[4110,90],[4080,85],[4020,80],[3980,75],[3950,70],[3910,65],[3870,60],[3850,55],[3840,50],[3820,45],[3800,40],[3790,35],[3770,30],[3750,25],[3730,20],[3710,15],[3690,10],[3610,5],[3270,0]];
  function batteryPercent(mv){
    mv=Number(mv);if(!Number.isFinite(mv)||mv<=0)return null;
    if(mv>=LIION[0][0])return 100;
    for(let i=1;i<LIION.length;i++){
      const [v1,p1]=LIION[i-1],[v2,p2]=LIION[i];
      if(mv>=v2)return Math.round(p2+(p1-p2)*(mv-v2)/(v1-v2));
    }
    return 0;
  }
  function batteryText(mv){
    const percent=batteryPercent(mv);
    return percent===null?'Unknown':`${(mv/1000).toFixed(2)} V (about ${percent}%)`;
  }
  function duration(seconds){
    const s=Math.max(0,Math.round(Number(seconds)||0)),d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);
    return d?`${d} d ${h} h`:h?`${h} h ${m} min`:m?`${m} min`:`${s} s`;
  }
  // How far the repeater's clock is from this computer's.
  function clockDifference(offset){
    if(!Number.isFinite(offset))return '';
    return Math.abs(offset)<90?'matches this computer':`${duration(Math.abs(offset))} ${offset<0?'behind':'ahead of'} this computer`;
  }
  // The console writes line breaks in the owner details as "|".
  function ownerInfoText(value){return String(value??'').replace(/\|/g,'\n');}
  // A `radio` setting: frequency (MHz), bandwidth (kHz), spreading factor, coding rate.
  function splitRadio(value){
    const parts=String(value??'').split(',').map(s=>s.trim());
    if(parts.length!==4 || parts.some(p=>p==='' || !Number.isFinite(Number(p))))return null;
    const [freq,bw,sf,cr]=parts.map(Number);
    return {freq:String(freq),bw:String(bw),sf:String(sf),cr:String(cr)};
  }
  function radioValue(r){return [r.freq,r.bw,r.sf,r.cr].map(v=>String(v??'').trim()).join(',');}
  function radioText(value){const r=splitRadio(value);return r?`${r.freq} MHz · ${r.bw} kHz · SF ${r.sf} · CR ${r.cr}`:'';}
  function sameValue(a,b){
    const x=String(a??'').trim(),y=String(b??'').trim();
    if(x!=='' && y!=='' && Number.isFinite(Number(x)) && Number.isFinite(Number(y)))return Math.abs(Number(x)-Number(y))<1e-6;
    return x===y;
  }
  function sameSetting(key,a,b){
    if(key==='radio'){const x=splitRadio(a),y=splitRadio(b);return !!x && !!y && ['freq','bw','sf','cr'].every(k=>sameValue(x[k],y[k]));}
    if(key==='owner.info')return ownerInfoText(a).trim()===ownerInfoText(b).trim();
    return sameValue(a,b);
  }
  // The values typed that differ from what the repeater last said. One never read is sent as typed.
  function settingChanges(values,settings){
    const changes={};
    for(const [key,value] of Object.entries(values)){
      const read=settings?.[key]?.value;
      if(read==null || !sameSetting(key,value,read))changes[key]=value;
    }
    return changes;
  }
  // Whether a console command for this setting is still on its way.
  function settingPending(pending,key){
    return (pending||[]).some(c=>key==='password'?c.startsWith('password '):c===`get ${key}` || c.startsWith(`set ${key} `) || c===`set ${key}`);
  }
  // Console history: up and down step through the commands typed, newest first.
  function historyStep(history,at,direction){
    const next=Math.max(-1,Math.min(history.length-1,at+direction));
    return {at:next,text:next<0?'':history[history.length-1-next]};
  }

  if(typeof module!=='undefined' && module.exports)module.exports={batteryPercent,batteryText,duration,clockDifference,ownerInfoText,splitRadio,radioValue,radioText,sameSetting,settingChanges,settingPending,historyStep};
  if(typeof document==='undefined')return;

  // ------------------------------------------------------------ the panel

  const panel=document.getElementById('repeaterAdmin');
  if(!panel)return;
  const POLL_MS=1500;
  const BANDWIDTHS=['7.8','10.4','15.6','20.8','31.25','41.7','62.5','125','250','500'];
  const ROLES=[[1,'Read-only'],[2,'Read and write'],[3,'Admin']];
  const QUICK_COMMANDS=['ver','board','clock','neighbors','get name','get radio','get tx','advert','advert.zerohop'];
  // Each setting the Setup tab offers, by its console name.
  const FIELDS={
    name:{label:'Name',type:'text',maxlength:31,hint:'How other radios list it.'},
    'owner.info':{label:'Owner details',type:'textarea',maxlength:119,hint:'Who looks after it and how to reach them. Anyone who logs in can read this.'},
    lat:{label:'Latitude',type:'number',step:'any',min:-90,max:90},
    lon:{label:'Longitude',type:'number',step:'any',min:-180,max:180},
    password:{label:'New admin password',type:'password',maxlength:15,hint:'Up to 15 characters. Keep it somewhere safe: it is the only way to manage the repeater over the air.'},
    'guest.password':{label:'Guest password',type:'text',maxlength:15,hint:'Lets others see its status and neighbours. Leave blank to let anyone.'},
    tx:{label:'Transmit power (dBm)',type:'number',min:-9,max:30,step:1},
    repeat:{label:'Repeating',type:'select',options:[['on','On'],['off','Off']],hint:'On: it relays other radios’ packets. Off: it only answers for itself.'},
    'advert.interval':{label:'Zero-hop advert every (minutes)',type:'number',min:0,max:240,step:1,hint:'60 to 240, or 0 for never. Lets radios in range find it.'},
    'flood.advert.interval':{label:'Flood advert every (hours)',type:'number',min:0,max:168,step:1,hint:'3 to 168, or 0 for never. Announces it across the mesh.'},
    'flood.max':{label:'Most hops for flood packets',type:'number',min:0,max:64,step:1},
    'allow.read.only':{label:'Read-only logins',type:'select',options:[['on','Allowed'],['off','Not allowed']]},
    'advert.loc':{label:'Location in adverts',type:'select',options:[['none','Not shared'],['share','Shared'],['prefs','As its preferences say']]},
    af:{label:'Airtime factor',type:'number',min:0,max:9,step:'any',hint:'0 to 9. Higher waits longer between its own transmissions.'},
    rxdelay:{label:'Receive delay base',type:'number',min:0,max:20,step:'any',hint:'0 to 20. 0 turns it off.'},
    txdelay:{label:'Flood retransmit delay factor',type:'number',min:0,max:2,step:'any',hint:'0 to 2.'},
    'direct.txdelay':{label:'Direct retransmit delay factor',type:'number',min:0,max:2,step:'any',hint:'0 to 2.'},
    'int.thresh':{label:'Interference threshold',type:'number',min:0,max:255,step:1},
    'agc.reset.interval':{label:'Receiver gain reset every (seconds)',type:'number',min:0,max:1000,step:1,hint:'0 turns it off.'},
    'multi.acks':{label:'Extra acknowledgements',type:'select',options:[['0','Off'],['1','On']]},
    'loop.detect':{label:'Loop detection',type:'select',options:[['off','Off'],['minimal','Minimal'],['moderate','Moderate'],['strict','Strict']]},
    'path.hash.mode':{label:'Path hash size',type:'select',options:[['0','1 byte'],['1','2 bytes'],['2','3 bytes']]},
  };
  const SETUP_GROUPS=[
    ['1. Name and owner',['name','owner.info']],
    ['2. Location',['lat','lon'],'location'],
    ['3. Passwords',['password','guest.password']],
    ['4. Radio',['radio','tx','repeat'],'radio'],
    ['5. Adverts and flooding',['advert.interval','flood.advert.interval','flood.max']],
  ];
  const ADVANCED=['allow.read.only','advert.loc','af','rxdelay','txdelay','direct.txdelay','int.thresh','agc.reset.interval','multi.acks','loop.detect','path.hash.mode'];

  let key=null,device=null,data=null,error='',phase='',tab='overview',loading=false,timer=0;
  // Set up afresh for each repeater opened.
  let refs={},shown={},dirty=new Set(),saving=new Set(),autoLogin=new Set(),autoAsked=new Set(),history=[],historyAt=-1,status='';

  function h(tag,props,...children){
    const el=document.createElement(tag);
    for(const [name,value] of Object.entries(props||{})){
      if(value==null || value===false)continue;
      if(name==='text')el.textContent=value;
      else if(name==='class')el.className=value;
      else if(name.startsWith('on') && typeof value==='function')el.addEventListener(name.slice(2),value);
      else el.setAttribute(name,value===true?'':String(value));
    }
    for(const child of children.flat())if(child!=null && child!==false)el.append(child instanceof Node?child:String(child));
    return el;
  }
  const button=(text,onclick,props={})=>h('button',{type:'button',onclick,...props,text});
  // Rebuilds a part of the panel only when what it shows changed, so focus and scrolling stay put between polls.
  function fill(name,container,signature,build){
    if(!container || shown[name]===signature)return;
    shown[name]=signature;
    container.replaceChildren(...[].concat(build()).filter(Boolean));
  }
  const at=seconds=>seconds?(typeof clock==='function'?clock(seconds):new Date(seconds*1000).toLocaleTimeString()):'';
  const conversation=()=>document.querySelector('#chat .conversation');

  function setStatus(text,isError=false){
    status=text;
    if(refs.status){refs.status.textContent=text;refs.status.classList.toggle('error',isError);}
  }
  async function run(op,fields={},{busy,done}={}){
    if(busy)busy.disabled=true;
    try{
      const result=await action(op,{key,...fields});
      if(done)setStatus(typeof done==='function'?done(result):done);
      poll(true);
      return result;
    }catch(e){setStatus(e.message||String(e),true);return null;}
    finally{if(busy)busy.disabled=false;}
  }
  const ask=(what,busy)=>run('repeater-ask',{ask:what},{busy});
  const command=(text,busy,done)=>run('repeater-cli',{command:text},{busy,done});

  // ------------------------------------------------------------ opening and closing

  function open(d){
    if(!d?.key)return;
    if(key!==d.key){
      key=d.key;data=null;error='';tab='overview';refs={};shown={};phase='';
      autoLogin.delete(d.key);
      dirty=new Set();saving=new Set();autoAsked=new Set();history=[];historyAt=-1;status='';
    }
    device=d;
    panel.hidden=false;
    const talk=conversation();if(talk)talk.hidden=true;
    render();poll(true);
    clearInterval(timer);timer=setInterval(()=>poll(false),POLL_MS);
    if(typeof renderChatSideNow==='function')renderChatSideNow();
  }
  function close(){
    if(!key)return;
    key=null;device=null;data=null;
    clearInterval(timer);timer=0;
    panel.hidden=true;
    const talk=conversation();if(talk)talk.hidden=false;
  }
  async function poll(now){
    if(!key || loading || (!now && (document.hidden || (typeof mode!=='undefined' && mode!=='chat'))))return;
    loading=true;const asked=key;
    try{
      const response=await fetch(`/api/repeater?key=${encodeURIComponent(asked)}`,{cache:'no-store'});
      const body=await response.json();
      if(asked!==key)return;
      if(!response.ok)throw Error(body.error||'Farscape isn’t answering');
      const before=data?.login?.state;
      data=body;error='';
      // Logging in or out changes the row in the chat list.
      if(before!==data.login.state && typeof loadSideDevices==='function')loadSideDevices(true);
    }catch(e){if(asked===key)error=e.message||String(e);}
    finally{loading=false;}
    if(asked===key){render();loginIfRemembered();}
  }
  // A saved password logs in by itself, once each time the repeater is opened.
  function loginIfRemembered(){
    if(!data || data.login.state!=='out' || !data.login.remembered || !data.connected || autoLogin.has(key) || data.login.error)return;
    autoLogin.add(key);
    run('repeater-login',{saved:true});
  }

  // ------------------------------------------------------------ drawing

  function stage(){
    if(!data)return error?'error':'loading';
    if(!data.connected)return 'offline';
    if(!data.onRadio || !data.isRepeater)return 'gone';
    if(data.login.state==='in')return data.login.admin?'admin':'guest';
    return 'login';
  }
  function render(){
    if(!key)return;
    const name=data?.name || device?.name || key.slice(0,8);
    const next=stage();
    if(next!==phase){phase=next;refs={};shown={};build(name);}
    refs.title.textContent=name;
    const route=data?.hops===0?'direct':Number.isInteger(data?.hops)?`${data.hops} hop${data.hops===1?'':'s'} away`:data?.route?'route unknown (floods)':'';
    const heard=data?.lastAdvert && typeof heardAgo==='function'?heardAgo(data.lastAdvert):'';
    const role=data?.login?.state==='in'?(data.login.admin?'logged in as admin':`logged in as ${String(data.login.role||'guest').toLowerCase()}`):'';
    refs.sub.textContent=['Repeater',route,heard,role].filter(Boolean).join(' · ');
    updateFavourite();
    if(refs.status && refs.status.textContent!==status)refs.status.textContent=status;
    if(phase==='login')updateLogin();
    if(phase==='admin' || phase==='guest')updateManage();
  }
  function updateFavourite(){
    const on=data?.favourite===true,shown=!!data?.connected && !!data?.onRadio;
    refs.favourite.hidden=!shown;
    refs.favourite.setAttribute('aria-pressed',String(on));
    // Once the radio confirms a change, the chat list's star follows at once rather than at its next reload.
    if(refs.favouriteWas!==undefined && refs.favouriteWas!==on && typeof loadSideDevices==='function')loadSideDevices(true);
    refs.favouriteWas=on;
    const label=on?'Favourite: the radio keeps this repeater when it makes room for new contacts. Select to remove it from favourites':'Add to favourites, so the radio keeps this repeater when it makes room for new contacts';
    if(refs.favourite.title!==label){refs.favourite.title=label;refs.favourite.setAttribute('aria-label',label);}
  }
  function build(name){
    refs.title=h('h1',{id:'repeaterTitle',text:name});
    refs.sub=h('p',{class:'muted repeater-sub'});
    // A favourite is kept when the radio replaces old contacts to make room for new ones.
    refs.favourite=button('',()=>{const on=!data.favourite;run('contact-favourite',{favourite:on},{busy:refs.favourite,done:on?`${data.name} is a favourite, so the radio keeps it.`:`${data.name} is no longer a favourite.`});},{class:'icon-button repeater-favourite','aria-pressed':'false',hidden:true});
    refs.favourite.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
    const head=h('div',{class:'repeater-head'},refs.title,refs.favourite,
      button('Chats',()=>{if(typeof openChatPicker==='function')openChatPicker();},{id:'repeaterChats','aria-haspopup':'dialog'}),
      button('Close',()=>{close();if(typeof chat==='function')chat();},{class:'repeater-close',title:'Back to the conversation'}));
    refs.status=h('p',{class:'repeater-status',role:'status','aria-live':'polite'});
    const body=h('div',{class:'repeater-body'});
    if(phase==='loading')body.append(h('p',{class:'muted',text:'Loading…'}));
    else if(phase==='error')body.append(h('p',{class:'error',text:error}));
    else if(phase==='offline')body.append(h('p',{text:'Connect a radio to log in to this repeater.'}));
    else if(phase==='gone')body.append(h('p',{text:'This repeater is no longer on the radio’s contact list. Add it again from Settings → Contacts to manage it.'}));
    else if(phase==='login')body.append(buildLogin());
    else body.append(buildManage());
    panel.replaceChildren(head,refs.sub,body,refs.status);
    refs.status.textContent=status;
  }

  // ------------------------------------------------------------ logging in

  function buildLogin(){
    refs.password=h('input',{type:'password',id:'repeaterPassword',maxlength:15,autocomplete:'off',autocapitalize:'off',spellcheck:'false',enterkeyhint:'go','aria-describedby':'repeaterLoginHint'});
    refs.remember=h('input',{type:'checkbox',checked:true});
    refs.loginButton=h('button',{type:'submit',text:'Log in'});
    refs.loginNote=h('p',{class:'repeater-login-note',role:'status'});
    const form=h('form',{class:'repeater-login',onsubmit:e=>{e.preventDefault();login(refs.password.value);}},
      h('h2',{text:'Log in to manage it'}),
      h('p',{id:'repeaterLoginHint'},'Log in as its admin to set it up and change it. A new repeater’s admin password is ',h('code',{text:'password'}),'. ',
        h('span',{class:'muted',text:'With the guest password (often blank) you can see its status and neighbours.'})),
      h('label',{class:'repeater-field',for:'repeaterPassword'},h('span',{text:'Password'}),refs.password),
      h('label',{class:'repeater-check'},refs.remember,' Remember it in this browser'),
      h('div',{class:'repeater-actions'},refs.loginButton,
        button('Use the default password',()=>{refs.password.value='password';login('password');}),
        button('Log in as guest',()=>login(''))),
      refs.loginNote);
    return form;
  }
  function login(password){
    autoLogin.add(key);
    run('repeater-login',{password,remember:refs.remember?.checked!==false},{busy:refs.loginButton,done:''});
  }
  function updateLogin(){
    const pending=data.login.state==='pending';
    refs.loginButton.disabled=pending;
    const note=pending?'Logging in… A repeater several hops away can take half a minute to answer.':data.login.error||(data.login.remembered?'A password is saved for this repeater.':'');
    if(refs.loginNote.textContent!==note)refs.loginNote.textContent=note;
    refs.loginNote.classList.toggle('error',!pending && !!data.login.error);
  }

  // ------------------------------------------------------------ managing it

  function tabs(){return phase==='admin'?[['overview','Overview'],['setup','Setup'],['neighbours','Neighbours'],['access','Access'],['console','Console']]:[['overview','Overview'],['neighbours','Neighbours']];}
  function buildManage(){
    const wrap=h('div',{class:'repeater-manage'});
    refs.banner=h('div',{class:'repeater-banner',hidden:true},
      h('strong',{text:'This repeater still has the default admin password,'}),' so anyone can take it over. ',
      button('Set a new password',()=>{selectTab('setup');setTimeout(()=>refs.fields?.password?.focus(),0);}));
    refs.waiting=h('p',{class:'muted repeater-waiting'});
    const bar=h('div',{class:'repeater-toolbar'},
      button('Log out',()=>run('repeater-logout',{},{done:'Logged out.'})),
      refs.forget=button('Forget saved password',e=>run('repeater-logout',{forget:true},{busy:e.currentTarget,done:'Logged out, and the saved password forgotten.'}),{hidden:true}));
    refs.tablist=h('div',{class:'repeater-tabs',role:'tablist','aria-label':'Repeater'});
    refs.panels={};
    for(const [id,label] of tabs()){
      const tabButton=h('button',{type:'button',role:'tab',id:`repeaterTab-${id}`,'aria-controls':`repeaterPanel-${id}`,'aria-selected':String(id===tab),tabindex:id===tab?'0':'-1',text:label,onclick:()=>selectTab(id)});
      tabButton.addEventListener('keydown',e=>{
        const list=tabs().map(t=>t[0]),i=list.indexOf(id);
        const next=e.key==='ArrowRight'?list[(i+1)%list.length]:e.key==='ArrowLeft'?list[(i+list.length-1)%list.length]:null;
        if(next){e.preventDefault();selectTab(next);document.getElementById(`repeaterTab-${next}`)?.focus();}
      });
      refs.tablist.append(tabButton);
      refs.panels[id]=h('div',{role:'tabpanel',id:`repeaterPanel-${id}`,'aria-labelledby':`repeaterTab-${id}`,class:'repeater-panel',hidden:id!==tab});
    }
    if(!tabs().some(t=>t[0]===tab))tab='overview';
    buildOverview();
    if(phase==='admin'){buildSetup();buildAccess();buildConsole();}
    buildNeighbours();
    wrap.append(refs.banner,bar,refs.tablist,...Object.values(refs.panels),refs.waiting);
    selectTab(tab);
    return wrap;
  }
  function selectTab(id){
    if(!refs.panels?.[id])return;
    tab=id;
    for(const [name,el] of Object.entries(refs.panels)){
      el.hidden=name!==id;
      const t=document.getElementById(`repeaterTab-${name}`);
      if(t){t.setAttribute('aria-selected',String(name===id));t.tabIndex=name===id?0:-1;}
    }
    // The first look at a tab reads what it shows.
    if(!data || autoAsked.has(id))return;
    autoAsked.add(id);
    if(id==='neighbours' && !data.neighbours)ask('neighbours');
    if(id==='access' && !data.acl)ask('acl');
    if(id==='console'){const log=refs.log;if(log)log.scrollTop=log.scrollHeight;}
  }
  function updateManage(){
    refs.banner.hidden=!(data.login.admin && data.defaultPassword);
    refs.forget.hidden=!data.login.remembered;
    const pending=data.pending||[];
    const waiting=pending.length?`Waiting for the repeater: ${pending.slice(0,3).join(', ')}${pending.length>3?` and ${pending.length-3} more`:''}`:'';
    if(refs.waiting.textContent!==waiting)refs.waiting.textContent=waiting;
    updateOverview();
    updateNeighbours();
    if(phase==='admin'){updateSetup();updateAccess();updateConsole();}
  }
  const failed=what=>data.failed?.[what];
  const asking=what=>(data.asking||[]).includes(what);
  function readLine(what,item,label){
    if(asking(what))return h('p',{class:'muted',text:'Asking the repeater…'});
    if(failed(what))return h('p',{class:'error',text:failed(what)});
    if(!item)return h('p',{class:'muted',text:`Not read yet. ${label}`});
    return h('p',{class:'muted',text:`Read at ${at(item.at)}`});
  }
  function facts(rows){
    return h('dl',{class:'repeater-facts'},rows.filter(r=>r && r[1]!=null && r[1]!=='').map(([term,value])=>h('div',{},h('dt',{text:term}),h('dd',{text:String(value)}))));
  }

  // ---------------- overview

  function buildOverview(){
    const p=refs.panels.overview;
    refs.statusCard=h('section',{class:'repeater-card'});
    refs.sensorCard=h('section',{class:'repeater-card'});
    refs.aboutCard=h('section',{class:'repeater-card'});
    p.append(refs.statusCard,refs.sensorCard,refs.aboutCard);
    if(phase==='admin'){
      refs.clockCard=h('section',{class:'repeater-card'});
      const actions=h('section',{class:'repeater-card'},h('h2',{text:'Actions'}),
        h('div',{class:'repeater-actions'},
          button('Send flood advert',e=>command('advert',e.currentTarget,'Advert sent: it announces itself across the mesh.'),{title:'Announce the repeater across the mesh'}),
          button('Send zero-hop advert',e=>command('advert.zerohop',e.currentTarget,'Zero-hop advert sent to radios in range.'),{title:'Announce the repeater to radios in range only'}),
          button('Clear statistics',e=>command('clear stats',e.currentTarget,'Statistics cleared.')),
          button('Reboot…',async e=>{
            const target=e.currentTarget;
            const ok=typeof confirmRemoval==='function'?await confirmRemoval({title:`Reboot ${data?.name||'the repeater'}?`,text:'It stops relaying for a moment while it restarts, and does not answer the command. Radio changes take effect after a reboot.',action:'Reboot'}):confirm('Reboot the repeater?');
            if(ok)command('reboot',target,'Reboot sent. It won’t answer; give it a minute.');
          })));
      p.append(refs.clockCard,actions);
    }
  }
  function updateOverview(){
    const s=data.status;
    fill('status',refs.statusCard,JSON.stringify([s,asking('status'),failed('status')]),()=>[
      h('h2',{text:'Status'}),
      s?facts([
        ['Battery',batteryText(s.batteryMv)],['Up for',duration(s.uptime)],
        ['Noise floor',`${s.noiseFloor} dBm`],['Last packet',`${s.lastRssi} dBm${s.lastSnr!=null?`, SNR ${s.lastSnr} dB`:''}`],
        ['Received',`${s.received} (${s.receivedFlood} flood, ${s.receivedDirect} direct)`],['Sent',`${s.sent} (${s.sentFlood} flood, ${s.sentDirect} direct)`],
        ['Time transmitting',`${duration(s.txAirtime)}${s.uptime?` (${(100*s.txAirtime/s.uptime).toFixed(1)}%)`:''}`],
        ['Time receiving',s.rxAirtime!=null?duration(s.rxAirtime):null],
        ['Waiting to send',s.txQueue],['Duplicates dropped',s.floodDuplicates!=null?`${s.floodDuplicates} flood, ${s.directDuplicates} direct`:null],
        ['Receive errors',s.receiveErrors],['Error flags',s.errorEvents||null],
      ]):null,
      readLine('status',s,'Refresh to read it.'),
      h('div',{class:'repeater-actions'},button('Refresh status',e=>ask('status',e.currentTarget),{disabled:asking('status')})),
    ]);
    const t=data.telemetry;
    fill('sensors',refs.sensorCard,JSON.stringify([t,asking('telemetry'),failed('telemetry')]),()=>[
      h('h2',{text:'Sensors'}),
      t?(t.readings.length?facts(t.readings):h('p',{text:'It has no sensor readings to share.'})):null,
      readLine('telemetry',t,'Read them to see its voltage, temperature and any sensors fitted.'),
      h('div',{class:'repeater-actions'},button('Read sensors',e=>ask('telemetry',e.currentTarget),{disabled:asking('telemetry')})),
    ]);
    const o=data.owner,ver=data.settings?.ver?.value;
    fill('about',refs.aboutCard,JSON.stringify([o,ver,asking('owner'),failed('owner')]),()=>[
      h('h2',{text:'About'}),
      facts([['Firmware',o?.firmware||ver],['Name',o?.name],['Owner',o?ownerInfoText(o.info)||'Not given':null]]),
      readLine('owner',o,'Read its owner details.'),
      h('div',{class:'repeater-actions'},button('Read owner details',e=>ask('owner',e.currentTarget),{disabled:asking('owner')})),
    ]);
    if(refs.clockCard){
      const c=data.clock,reading=data.settings?.clock;
      fill('clock',refs.clockCard,JSON.stringify([c,reading,settingPending(data.pending,'clock'),(data.pending||[]).includes('clock sync')]),()=>[
        h('h2',{text:'Clock'}),
        h('p',{text:reading?.value?`${reading.value}${c?` · ${clockDifference(c.offset)}`:''}`:'Not read yet.'}),
        c && c.offset< -90?h('p',{class:'muted',text:'Its clock is behind. Sync it so it keeps messages and logins in order.'}):null,
        c && c.offset>90?h('p',{class:'muted',text:'Its clock is ahead, and a repeater’s clock can only be moved forward. It catches up by itself in time.'}):null,
        h('div',{class:'repeater-actions'},
          button('Sync clock',e=>command('clock sync',e.currentTarget,'Clock sync sent.'),{title:'Set its clock to this computer’s time'}),
          button('Read clock',e=>command('clock',e.currentTarget))),
      ]);
    }
  }

  // ---------------- setup

  function field(name){
    const f=FIELDS[name],id=`repeaterField-${name.replace(/\./g,'-')}`;
    let input;
    if(f.type==='select')input=h('select',{id},f.options.map(([value,label])=>h('option',{value,text:label})));
    else if(f.type==='textarea')input=h('textarea',{id,rows:3,maxlength:f.maxlength});
    // Numbers are typed as text: a number box rounds or empties what it can't read, and iOS's decimal keypad has no
    // minus sign, which latitudes, longitudes and transmit powers can need.
    else input=h('input',{id,type:f.type==='number'?'text':f.type,maxlength:f.maxlength,autocomplete:f.type==='password'?'new-password':'off',autocapitalize:'off',spellcheck:'false',inputmode:f.type==='number' && f.min>=0?'decimal':null});
    input.dataset.setting=name;
    input.addEventListener('input',()=>dirty.add(name));
    input.addEventListener('change',()=>dirty.add(name));
    const note=h('small',{id:`${id}-note`});input.setAttribute('aria-describedby',`${id}-note`);
    refs.fields[name]=input;refs.notes[name]=note;
    const wrap=h('label',{class:'repeater-field',for:id},h('span',{text:f.label}),input,note);
    if(name==='password'){
      refs.confirm=h('input',{id:'repeaterField-confirm',type:'password',maxlength:15,autocomplete:'new-password',autocapitalize:'off',spellcheck:'false'});
      return [wrap,h('label',{class:'repeater-field',for:'repeaterField-confirm'},h('span',{text:'Type it again'}),refs.confirm)];
    }
    return wrap;
  }
  function radioFields(){
    const make=(part,label,el)=>{el.id=`repeaterRadio-${part}`;el.dataset.radio=part;el.addEventListener('input',()=>dirty.add('radio'));el.addEventListener('change',()=>dirty.add('radio'));refs.radio[part]=el;return h('label',{class:'repeater-field',for:el.id},h('span',{text:label}),el);};
    refs.radio={};
    refs.notes.radio=h('small',{class:'repeater-radio-note'});
    return [
      make('freq','Frequency (MHz)',h('input',{type:'text',inputmode:'decimal',autocomplete:'off'})),
      make('bw','Bandwidth (kHz)',h('select',{},BANDWIDTHS.map(v=>h('option',{value:v,text:v})))),
      make('sf','Spreading factor',h('select',{},[5,6,7,8,9,10,11,12].map(v=>h('option',{value:String(v),text:String(v)})))),
      make('cr','Coding rate',h('select',{},[5,6,7,8].map(v=>h('option',{value:String(v),text:`4/${v}`})))),
    ];
  }
  function buildSetup(){
    const p=refs.panels.setup;
    refs.fields={};refs.notes={};
    p.append(h('p',{class:'repeater-intro',text:'Change what you need, then save. Only the settings you change are sent, one at a time, and each is read back to show it took.'}));
    for(const [title,names,extra] of SETUP_GROUPS){
      const grid=h('div',{class:'repeater-grid'});
      const set=h('fieldset',{class:'repeater-card'},h('legend',{text:title}));
      if(extra==='radio'){
        set.append(h('p',{class:'muted',text:'Every radio in your mesh must use the same frequency, bandwidth, spreading factor and coding rate to hear each other. Changes take effect when the repeater restarts.'}));
        grid.append(...radioFields());
      }
      for(const name of names)if(FIELDS[name])grid.append(...[].concat(field(name)));
      set.append(grid);
      if(extra==='radio')set.append(refs.notes.radio,h('div',{class:'repeater-actions'},button('Use my companion’s radio settings',copyCompanionRadio)));
      if(extra==='location')set.append(h('div',{class:'repeater-actions'},
        button('Use my companion’s location',copyCompanionLocation),
        button('Clear location',()=>{setField('lat','0');setField('lon','0');})));
      p.append(set);
    }
    refs.advanced=h('details',{class:'repeater-card repeater-advanced'},h('summary',{text:'Advanced settings'}));
    const grid=h('div',{class:'repeater-grid'});
    for(const name of ADVANCED)grid.append(field(name));
    refs.advanced.append(h('p',{class:'muted',text:'Most repeaters work well as they come. Change these only if you know why.'}),grid);
    refs.advanced.addEventListener('toggle',()=>{if(refs.advanced.open && data && !data.advancedRead)run('repeater-read',{advanced:true});});
    p.append(refs.advanced);
    refs.save=button('Save changes',()=>save(false));
    refs.saveAdvert=button('Save and send advert',()=>save(true),{title:'Save, then announce the repeater across the mesh'});
    p.append(h('div',{class:'repeater-actions repeater-save'},refs.save,refs.saveAdvert,
      button('Read again',e=>run('repeater-read',{advanced:!!data?.advancedRead},{busy:e.currentTarget,done:'Reading its settings…'})),
      button('Undo my changes',()=>{dirty.clear();for(const el of Object.values(refs.fields))el.value='';if(refs.confirm)refs.confirm.value='';if(data)updateSetup(true);setStatus('');})));
  }
  function setField(name,value){const el=refs.fields[name];if(el){el.value=value;dirty.add(name);}}
  function copyCompanionLocation(){
    const c=data?.companion;
    if(!c || (!c.lat && !c.lon)){setStatus('Your companion has no location set. Set one in Settings, or type it here.',true);return;}
    setField('lat',String(c.lat));setField('lon',String(c.lon));
  }
  function copyCompanionRadio(){
    const r=splitRadio(data?.companion?.radio);
    if(!r){setStatus('Your companion’s radio settings aren’t known yet.',true);return;}
    setRadio(r);dirty.add('radio');
  }
  function setRadio(r){
    for(const part of ['freq','bw','sf','cr']){
      const el=refs.radio[part];if(!el)continue;
      if(el.tagName==='SELECT' && ![...el.options].some(o=>o.value===r[part]))el.append(h('option',{value:r[part],text:r[part]}));
      el.value=r[part];
    }
  }
  function settingValue(name,value){
    if(value==null)return '';
    if(name==='owner.info')return ownerInfoText(value);
    return String(value);
  }
  function updateSetup(force=false){
    const settings=data.settings||{},pending=data.pending||[];
    // A change stops being "yours" once the repeater has answered it; the field then shows what it says.
    const finished=[...saving].filter(name=>!settingPending(pending,name));
    for(const name of finished){saving.delete(name);dirty.delete(name);}
    if(finished.length && !saving.size){
      const refused=finished.filter(name=>settings[name]?.error);
      const label=name=>name==='radio'?'Radio settings':FIELDS[name]?.label||name;
      setStatus(refused.length?`Not saved: ${refused.map(label).join(', ')}. The note under each says why.`
        :`Saved.${finished.includes('radio')?' Restart the repeater to use the new radio settings.':''}`,refused.length>0);
    }
    for(const [name,el] of Object.entries(refs.fields)){
      const reading=settings[name];
      if(name!=='password' && !dirty.has(name) && (force || document.activeElement!==el)){
        const value=settingValue(name,reading?.value);
        if(el.tagName==='SELECT' && value && ![...el.options].some(o=>o.value===value))el.append(h('option',{value,text:value}));
        if(el.value!==value)el.value=value;
      }
      const note=refs.notes[name],f=FIELDS[name];
      const text=saving.has(name) && settingPending(pending,name)?'Saving…':settingPending(pending,name)?'Reading…':reading?.error?reading.error:reading?.value==null && name!=='password' && !dirty.has(name)?(ADVANCED.includes(name) && !data.advancedRead?'Open to read':'Not read yet'):f.hint||'';
      if(note.textContent!==text)note.textContent=text;
      note.classList.toggle('error',!!reading?.error && !settingPending(pending,name));
    }
    // Radio
    const radio=settings.radio,r=splitRadio(radio?.value);
    if(r && !dirty.has('radio') && !Object.values(refs.radio).includes(document.activeElement))setRadio(r);
    const companion=data.companion?.radio;
    const radioNote=saving.has('radio') && settingPending(pending,'radio')?'Saving…':settingPending(pending,'radio')?'Reading…':radio?.error?radio.error
      :r && companion && !sameSetting('radio',radio.value,companion)?`Different from your companion (${radioText(companion)}). Restart the repeater to use these, and set your companion to match to keep talking to it.`
      :r?'Matches your companion.':'Not read yet';
    if(refs.notes.radio.textContent!==radioNote)refs.notes.radio.textContent=radioNote;
    refs.notes.radio.classList.toggle('error',!!radio?.error);
    const busy=pending.some(c=>c.startsWith('set ')||c.startsWith('password '));
    refs.save.disabled=refs.saveAdvert.disabled=busy;
  }
  function fieldValue(name){
    if(name==='radio')return radioValue({freq:refs.radio.freq.value,bw:refs.radio.bw.value,sf:refs.radio.sf.value,cr:refs.radio.cr.value});
    const el=refs.fields[name];if(!el)return null;
    return name==='owner.info'?el.value.replace(/\r?\n/g,'|'):el.value.trim();
  }
  async function save(advert){
    const values={};
    for(const name of dirty)if(!saving.has(name))values[name]=fieldValue(name);
    if('password' in values){
      if(!values.password)delete values.password;
      else if(values.password!==refs.confirm.value){setStatus('The two admin passwords don’t match.',true);refs.confirm.focus();return;}
    }
    const changes=settingChanges(values,data?.settings);
    for(const name of Object.keys(values))if(!(name in changes))dirty.delete(name);
    const count=Object.keys(changes).length;
    if(!count && !advert){setStatus('Nothing has changed.');return;}
    if(count){
      const result=await run('repeater-save',{settings:changes},{busy:refs.save});
      if(!result)return;
      for(const name of Object.keys(changes))saving.add(name);
      if(changes.password){refs.fields.password.value='';refs.confirm.value='';}
      setStatus(`Sending ${count} change${count===1?'':'s'}…${changes.radio?' Restart the repeater to use the new radio settings.':''}`);
    }
    if(advert)await command('advert',refs.saveAdvert,count?`Sending ${count} change${count===1?'':'s'}, then an advert.`:'Advert sent.');
  }

  // ---------------- neighbours

  function buildNeighbours(){
    const p=refs.panels.neighbours;
    refs.neighbours=h('div',{});
    p.append(h('p',{class:'repeater-intro',text:'The radios this repeater hears directly, newest first, and how clearly (SNR: higher is better, below −10 dB is weak).'}),refs.neighbours);
  }
  function updateNeighbours(){
    const n=data.neighbours,admin=phase==='admin';
    fill('neighbours',refs.neighbours,JSON.stringify([n,asking('neighbours'),failed('neighbours'),admin,Math.floor(Date.now()/60000)]),()=>{
      const rows=(n?.list||[]).map(item=>h('tr',{},
        h('td',{},item.name?h('span',{},item.name,' ',h('small',{class:'muted',text:item.prefix.slice(0,8)})):h('code',{text:item.prefix})),
        h('td',{text:item.heardAgo!=null?`${duration(item.heardAgo+Math.max(0,Date.now()/1000-n.at))} ago`:''}),
        h('td',{text:`${item.snr} dB`}),
        admin?h('td',{},button('Remove',async e=>{
          const target=e.currentTarget;
          const ok=typeof confirmRemoval==='function'?await confirmRemoval({title:`Remove ${item.name||item.prefix} from its neighbours?`,text:'It is added back the next time the repeater hears it.',action:'Remove'}):true;
          if(ok)command(`neighbor.remove ${item.prefix}`,target,'Removing…');
        },{title:'Remove it from the list'})):null));
      return [
        n?h('p',{class:'muted',text:`${n.total} neighbour${n.total===1?'':'s'}${n.list.length<n.total?`, ${n.list.length} shown`:''}. Read at ${at(n.at)}.`}):null,
        rows.length?h('table',{class:'repeater-table'},h('thead',{},h('tr',{},h('th',{text:'Radio'}),h('th',{text:'Last heard'}),h('th',{text:'SNR'}),admin?h('th',{},h('span',{class:'sr-only',text:'Actions'})):null)),h('tbody',{},rows))
          :n?h('p',{text:'It hasn’t heard any other repeaters yet.'}):null,
        asking('neighbours')?h('p',{class:'muted',text:'Asking the repeater…'}):failed('neighbours')?h('p',{class:'error',text:failed('neighbours')}):null,
        h('div',{class:'repeater-actions'},button('Refresh neighbours',e=>ask('neighbours',e.currentTarget),{disabled:asking('neighbours')})),
      ];
    });
  }

  // ---------------- access

  function buildAccess(){
    const p=refs.panels.access;
    refs.acl=h('div',{});
    refs.addWho=h('select',{id:'repeaterAccessWho'});
    refs.addKey=h('input',{id:'repeaterAccessKey',type:'text',placeholder:'or paste a public key (64 hex digits)',autocomplete:'off',autocapitalize:'off',spellcheck:'false',maxlength:64});
    refs.addRole=h('select',{id:'repeaterAccessRole'},ROLES.map(([n,label])=>h('option',{value:String(n),text:label})));
    p.append(h('p',{class:'repeater-intro',text:'Who the repeater lets in without a shared password. Admins can change everything; read-only and read-write users can see more than a guest.'}),refs.acl,
      h('fieldset',{class:'repeater-card'},h('legend',{text:'Give someone access'}),
        h('div',{class:'repeater-grid'},
          h('label',{class:'repeater-field',for:'repeaterAccessWho'},h('span',{text:'Companion'}),refs.addWho),
          h('label',{class:'repeater-field',for:'repeaterAccessKey'},h('span',{text:'Public key'}),refs.addKey),
          h('label',{class:'repeater-field',for:'repeaterAccessRole'},h('span',{text:'Role'}),refs.addRole)),
        h('div',{class:'repeater-actions'},button('Give access',grant))));
  }
  function companions(){
    const list=(typeof sideDevices!=='undefined' && Array.isArray(sideDevices)?sideDevices:[]).filter(d=>d.type==='companion' && /^[0-9a-f]{64}$/i.test(d.key||''));
    const mine=typeof lastState!=='undefined'?lastState?.radioIdentity:null;
    return (mine?[{key:mine,name:'This companion'}]:[]).concat(list.map(d=>({key:d.key,name:d.name||d.key.slice(0,8)})));
  }
  function updateAccess(){
    const list=companions();
    fill('who',refs.addWho,JSON.stringify(list),()=>[h('option',{value:'',text:'Choose…'}),...list.map(c=>h('option',{value:c.key,text:c.name}))]);
    const acl=data.acl;
    fill('acl',refs.acl,JSON.stringify([acl,asking('acl'),failed('acl')]),()=>{
      const rows=(acl?.list||[]).map(entry=>{
        const role=h('select',{'aria-label':`Role for ${entry.name||entry.prefix}`},
          ROLES.map(([n,label])=>h('option',{value:String(n),text:label,disabled:!entry.key && n!==(entry.permissions&3)})),
          h('option',{value:'0',text:'Remove access'}));
        role.value=String(entry.permissions&3);
        role.onchange=async()=>{
          const n=Number(role.value);
          if(n===0){
            const ok=typeof confirmRemoval==='function'?await confirmRemoval({title:`Remove ${entry.name||entry.prefix}?`,text:'They can still log in with a password.',action:'Remove'}):true;
            if(!ok){role.value=String(entry.permissions&3);return;}
          }
          command(`setperm ${n===0?entry.prefix:entry.key} ${n}`,role,'Changing access…');
        };
        return h('tr',{},h('td',{},entry.name?h('span',{},entry.name,' ',h('small',{class:'muted',text:entry.prefix.slice(0,8)})):h('code',{text:entry.prefix})),h('td',{},role));
      });
      return [
        rows.length?h('table',{class:'repeater-table'},h('thead',{},h('tr',{},h('th',{text:'Who'}),h('th',{text:'Role'}))),h('tbody',{},rows))
          :acl?h('p',{text:'Nobody yet, apart from logins with a password.'}):null,
        asking('acl')?h('p',{class:'muted',text:'Asking the repeater…'}):failed('acl')?h('p',{class:'error',text:failed('acl')}):acl?h('p',{class:'muted',text:`Read at ${at(acl.at)}`}):null,
        h('div',{class:'repeater-actions'},button('Refresh list',e=>ask('acl',e.currentTarget),{disabled:asking('acl')})),
      ];
    });
  }
  function grant(e){
    const pasted=refs.addKey.value.trim(),who=pasted||refs.addWho.value;
    if(!/^[0-9a-fA-F]{64}$/.test(who)){setStatus('Choose a companion, or paste its whole public key.',true);return;}
    command(`setperm ${who.toLowerCase()} ${refs.addRole.value}`,e.currentTarget,'Giving access…');
    refs.addKey.value='';
  }

  // ---------------- console

  function buildConsole(){
    const p=refs.panels.console;
    refs.log=h('div',{class:'repeater-console-log',role:'log','aria-live':'polite','aria-label':'Repeater console',tabindex:'0'});
    refs.input=h('input',{id:'repeaterCommand',type:'text',autocomplete:'off',autocapitalize:'off',spellcheck:'false',enterkeyhint:'send',maxlength:150,placeholder:'Type a command, such as get radio','aria-label':'Command'});
    refs.input.addEventListener('keydown',e=>{
      if(e.key!=='ArrowUp' && e.key!=='ArrowDown')return;
      e.preventDefault();
      const step=historyStep(history,historyAt,e.key==='ArrowUp'?1:-1);
      historyAt=step.at;refs.input.value=step.text;
    });
    const form=h('form',{class:'repeater-console-form',onsubmit:e=>{
      e.preventDefault();
      const text=refs.input.value.trim();if(!text)return;
      if(history[history.length-1]!==text)history.push(text);
      if(history.length>50)history.shift();
      historyAt=-1;refs.input.value='';
      command(text);
    }},refs.input,h('button',{type:'submit',text:'Send'}));
    const chips=h('div',{class:'repeater-chips','aria-label':'Common commands'},QUICK_COMMANDS.map(c=>button(c,()=>{refs.input.value=c;refs.input.focus();},{title:`Put “${c}” in the command box`})));
    p.append(h('p',{class:'repeater-intro'},'Send the repeater any command its console takes, as on a USB cable. Answers can take a few seconds over the mesh. Commands that only work over USB answer “Unknown command”.'),
      refs.log,form,chips);
  }
  function updateConsole(){
    const lines=data.console||[],log=refs.log,stuck=log.scrollHeight-log.scrollTop-log.clientHeight<40;
    const last=lines[lines.length-1];
    fill('console',log,`${lines.length}|${last?.[0]}|${last?.[2]}`,()=>lines.length?lines.map(([time,kind,text])=>h('div',{class:`line ${kind}`},h('time',{text:at(time)}),' ',h('span',{text}))):h('p',{class:'muted',text:'Nothing sent yet.'}));
    if(stuck)log.scrollTop=log.scrollHeight;
  }

  window.repeaterAdmin={open,close,key:()=>key};
})();
