"use strict";
// Phase 0 spike: the read-only queries the old native client's `--probe` ran, over a hosted link.
// Reads device info, identity, battery, channels and contacts. Sends nothing and changes no
// settings on the radio.
(function(root){
  // Unrequested pushes that can arrive between a query and its reply.
  const PUSHES={log_rx:1,msg_waiting:1,advert:1,new_advert:1};

  function Waiter(link,onEvent){
    this.queue=[]; this.wake=null;
    link.onEvents=list=>{
      for(const e of list){ onEvent(e); this.queue.push(e); }
      if(this.wake) this.wake();
    };
  }
  /** Next event matching `want`, skipping others; null after `ms` with nothing matching. */
  Waiter.prototype.next=async function(want,ms){
    const end=Date.now()+ms;
    for(;;){
      const i=this.queue.findIndex(want);
      if(i>=0) return this.queue.splice(i,1)[0];
      this.queue=this.queue.filter(e=>PUSHES[e.type]);
      const left=end-Date.now();
      if(left<=0) return null;
      await new Promise(res=>{
        const t=setTimeout(()=>{ this.wake=null; res(); },left);
        this.wake=()=>{ clearTimeout(t); this.wake=null; res(); };
      });
    }
  }

  async function probe(link,opts){
    opts=opts||{};
    const log=opts.log||(()=>{}), ms=opts.timeoutMs||8000;
    const started=Date.now(), step=()=>((Date.now()-started)/1000).toFixed(1)+' s';
    const result={device:null,self:null,battery:null,channels:[],contacts:[],errors:[],timings:{}};
    const w=new Waiter(link,opts.onEvent||(()=>{}));
    const ask=async(req,want,label)=>{
      await link.command(req);
      const e=await w.next(e=>want(e)||e.type==='error',ms);
      if(!e) result.errors.push(label+': no reply');
      else if(e.type==='error') result.errors.push(label+': '+e.text);
      return e && e.type!=='error' ? e : null;
    };

    log('Asking the radio what it is…');
    result.device=await ask({op:'device_query'},e=>e.type==='device_info','Device info');
    if(!result.device) return result;
    result.timings.device=step();
    log('Found '+(result.device.model||'a radio')+' '+result.device.version+'.');

    result.self=await ask({op:'app_start'},e=>e.type==='self_info','Identity');
    if(result.self) log('Node name: '+result.self.name);
    result.battery=await ask({op:'get_battery'},e=>e.type==='battery','Battery');

    log('Reading '+result.device.max_channels+' channel slots…');
    for(let i=0;i<result.device.max_channels;i++){
      await link.command({op:'get_channel',idx:i});
      const e=await w.next(e=>e.type==='channel_info'||e.type==='error',ms);
      if(!e){ result.errors.push('Channel '+i+': no reply'); break; }
      if(e.type==='channel_info' && e.name) result.channels.push({idx:e.idx,name:e.name});
    }
    result.timings.channels=step();

    log('Reading contacts…');
    await link.command({op:'get_contacts'});
    for(;;){
      const e=await w.next(e=>e.type==='contact'||e.type==='end_of_contacts'||e.type==='error',ms);
      if(!e){ result.errors.push('Contacts: stopped before the end of the list'); break; }
      if(e.type==='error'){ result.errors.push('Contacts: '+e.text); break; }
      if(e.type==='end_of_contacts') break;
      result.contacts.push({name:e.name,kind:e.kind,route:e.route});
    }
    result.timings.contacts=step();
    log('Done: '+result.contacts.length+' contacts and '+result.channels.length+' channels in '+step()+'.');
    return result;
  }

  /** Text for the support matrix: no names, keys or other personal details. */
  function report(r,ctx){
    const lines=[
      'Farscape hosted-mode spike report',
      'Browser: '+ctx.userAgent,
      'Transport: '+ctx.transport,
      'Result: '+(r.device && !r.errors.length?'OK':'problems'),
    ];
    if(r.device) lines.push('Radio: '+r.device.model+' '+r.device.version+' (protocol '+r.device.fw_ver+')');
    lines.push('Contacts: '+r.contacts.length+', channels: '+r.channels.length);
    lines.push('Timings: '+Object.keys(r.timings).map(k=>k+' '+r.timings[k]).join(', '));
    for(const e of r.errors) lines.push('Error: '+e);
    if(ctx.note) lines.push('Note: '+ctx.note);
    return lines.join('\n');
  }

  const api={probe,report};
  root.FarscapeProbe=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
