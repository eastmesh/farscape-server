"use strict";
// Phase 0 spike page (web/hosted/index.html): connect to the visitor's radio and run the probe.
(function(){
  const $=id=>document.getElementById(id);
  const T=window.FarscapeTransports, P=window.FarscapeProbe;
  const logEl=$('log');
  let core=null, link=null, last=null, transport='';

  const log=text=>{
    const t=new Date().toLocaleTimeString();
    logEl.textContent+=(logEl.textContent?'\n':'')+t+'  '+text;
    logEl.scrollTop=logEl.scrollHeight;
  };
  const cell=(tr,text)=>{ const td=document.createElement('td'); td.textContent=text; tr.appendChild(td); };
  const row=(body,cells)=>{ const tr=document.createElement('tr'); cells.forEach(c=>cell(tr,c)); body.appendChild(tr); };

  const s=T.support();
  const list=$('support');
  [['Secure page (HTTPS or localhost)',s.secure],['USB (Web Serial)',s.usb],['Bluetooth (Web Bluetooth)',s.bluetooth]].forEach(([label,ok])=>{
    const li=document.createElement('li');
    li.dataset.ok=ok?'1':'0'; li.dataset.mark=ok?'✓':'✗'; li.textContent=label;
    list.appendChild(li);
  });
  if(!s.usb && !s.bluetooth){ $('unsupported').hidden=false; $('support-panel').classList.add('warn'); }

  const setBusy=busy=>{
    // One radio at a time: a serial port can only be open once.
    $('usb').disabled=busy||!!link||!core||!s.usb;
    $('ble').disabled=busy||!!link||!core||!s.bluetooth;
    $('disconnect').disabled=!link;
  };

  function showResults(r){
    $('results').hidden=false;
    const d=$('device'), ch=$('channels'), co=$('contacts');
    d.textContent=ch.textContent=co.textContent='';
    if(r.device){
      row(d,['Model',r.device.model]);
      row(d,['Firmware',r.device.version+' ('+r.device.build_date+', protocol '+r.device.fw_ver+')']);
    }
    if(r.self){
      row(d,['Node name',r.self.name]);
      row(d,['Radio',(r.self.freq_khz/1000).toFixed(3)+' MHz, '+(r.self.bw_hz/1000)+' kHz, SF'+r.self.sf+', CR'+r.self.cr+', '+r.self.tx_power+' dBm']);
    }
    if(r.battery) row(d,['Battery',(r.battery.mv/1000).toFixed(2)+' V']);
    r.channels.forEach(c=>row(ch,[String(c.idx),c.name]));
    r.contacts.forEach(c=>row(co,[c.name,c.kind,c.route]));
  }

  function updateReport(){
    if(!last) return;
    $('report-box').hidden=false;
    $('report').value=P.report(last,{userAgent:navigator.userAgent,transport,note:$('note').value.trim()});
  }

  async function connect(kind){
    setBusy(true);
    transport=kind==='usb'?'USB (Web Serial)':'Bluetooth (Web Bluetooth)';
    const raw=kind==='usb'?new T.SerialLink():new T.BleLink();
    let l;
    try {
      log('Choose your radio in the browser\'s list…');
      await (kind==='usb'?raw.open():raw.open(null,null,log));
      l=T.probeLink(raw,core);
    } catch(e){
      log((e && e.name==='NotFoundError')?'No radio chosen.':'Could not connect: '+(e && e.message||e));
      setBusy(false);
      return;
    }
    link=l;
    l.onClose=err=>{ if(err) log(err.message||String(err)); log('Disconnected.'); link=null; setBusy(false); };
    log('Connected by '+transport+'.');
    setBusy(true);
    try {
      last=await P.probe(l,{log});
      last.errors.forEach(e=>log('Problem: '+e));
      showResults(last);
      updateReport();
    } catch(e){
      log('Stopped: '+(e && e.message||e));
    }
    setBusy(false);
  }

  $('usb').addEventListener('click',()=>connect('usb'));
  $('ble').addEventListener('click',()=>connect('ble'));
  $('disconnect').addEventListener('click',()=>{ if(link) link.close(); });
  $('note').addEventListener('input',updateReport);
  $('copy').addEventListener('click',()=>{
    const ta=$('report');
    ta.select();
    const done=()=>log('Report copied.');
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done,()=>{ document.execCommand('copy'); done(); });
    else { document.execCommand('copy'); done(); }
  });

  logEl.textContent='';
  if(!s.usb && !s.bluetooth){ log('This browser has no way to reach a radio from a web page.'); return; }
  log('Loading the radio core…');
  window.FarscapeCore.loadCore('farscape_hosted.wasm').then(c=>{
    core=c;
    log('Ready. Plug in or switch on your radio, then connect.');
    setBusy(false);
  },e=>log(e.message||String(e)));
})();
