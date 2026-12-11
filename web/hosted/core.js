"use strict";
// Loads Farscape's core (farscape_hosted.wasm, built from hosted/) and wraps its plain C
// interface: the Phase 0 probe (pushSerial, takeEvents, command...) and the companion service
// (core.service), which answers the same calls as the installed server's /api/state and
// /api/action. Hosted mode only: see docs/service-discovery.html.
(function(root){
  const enc=new TextEncoder(), dec=new TextDecoder();

  const hexBytes=h=>{ const b=new Uint8Array(h.length>>1); for(let i=0;i<b.length;i++) b[i]=parseInt(h.substr(i*2,2),16); return b; };

  async function loadCore(source){
    let memory=null;
    const perf=typeof performance!=='undefined' && performance.now ? performance : null;
    const imports={farscape:{
      now_ms:()=>Date.now(),
      mono_ms:()=>perf?perf.now():Date.now(),
      // Seconds east of UTC at UTC time t (seconds), like tm_gmtoff.
      utc_offset:t=>-new Date(t*1000).getTimezoneOffset()*60,
      random_fill:(ptr,len)=>{
        try {
          // getRandomValues takes at most 64 KiB at a time.
          for(let i=0;i<len;i+=65536) crypto.getRandomValues(new Uint8Array(memory.buffer,ptr+i,Math.min(65536,len-i)));
          return 0;
        } catch(e){ return 1; }
      },
    }};
    let bytes=source;
    if(typeof source==='string'){
      const res=await fetch(source);
      if(!res.ok) throw new Error('Could not load the radio core ('+res.status+')');
      bytes=await res.arrayBuffer();
    }
    const {instance}=await WebAssembly.instantiate(bytes,imports);
    memory=instance.exports.memory;
    return wrap(instance.exports);
  }

  function wrap(x){
    const out=()=>new Uint8Array(x.memory.buffer,x.fs_out_ptr(),x.fs_out_len()).slice();
    const text=()=>dec.decode(out());
    // Copy input into the core's memory for one call.
    const call=(fn,data)=>{
      const len=data.length, p=x.fs_alloc(len);
      new Uint8Array(x.memory.buffer,p,len).set(data);
      try { return fn(p,len); } finally { x.fs_free(p,len); }
    };
    return {
      /** Bytes from a USB serial port; returns how many frames completed. */
      pushSerial:bytes=>call(x.fs_push_serial,bytes),
      /** One whole frame (one Bluetooth notification). */
      pushFrame:frame=>{ call(x.fs_push_frame,frame); },
      /** Events decoded since the last call. */
      takeEvents:()=>{ x.fs_take_events(); return JSON.parse(dec.decode(out())); },
      /** Command frame for {op:...}; throws on an unknown or bad command. */
      command:req=>{
        const failed=call(x.fs_command,enc.encode(JSON.stringify(req)));
        const bytes=out();
        if(failed) throw new Error(dec.decode(bytes));
        return bytes;
      },
      serialWrap:frame=>{ call(x.fs_serial_wrap,frame); return out(); },
      service:{
        /** Put a saved file back before start(). */
        loadFile:(path,bytes)=>{
          const p=enc.encode(path), buf=new Uint8Array(p.length+1+bytes.length);
          buf.set(p); buf.set(bytes,p.length+1);
          if(call(x.fs_file_load,buf)) throw new Error('Bad saved file '+path);
        },
        start:()=>{ x.fs_start(); },
        /** Run the radio and timers: call every 50–100 ms, and after link data arrives. */
        tick:()=>{ x.fs_tick(); },
        /** Same JSON text as GET /api/state, /api/settings and /api/contacts. */
        state:()=>{ x.fs_state(); return text(); },
        settings:()=>{ x.fs_settings(); return text(); },
        contacts:()=>{ x.fs_contacts(); return text(); },
        /** GET /api/repeater?key=: {status, body}. */
        repeater:key=>{ call(x.fs_repeater,enc.encode(String(key))); return JSON.parse(text()); },
        /** GET /api/log and /api/changes?ids= (numbers, comma-separated). */
        log:()=>{ x.fs_log(); return text(); },
        changes:ids=>{ call(x.fs_changes,enc.encode(String(ids))); return text(); },
        /** Same as POST /api/action: {status, body}. */
        action:req=>{
          call(x.fs_action,enc.encode(typeof req==='string'?req:JSON.stringify(req)));
          return JSON.parse(text());
        },
        /** The page opened a radio: transport 'serial' or 'ble'. */
        linkOpen:(transport,name)=>{
          if(call(x.fs_link_open,enc.encode(JSON.stringify({transport,name})))) throw new Error(text());
        },
        linkData:bytes=>{ call(x.fs_link_data,bytes); },
        linkClosed:why=>{ call(x.fs_link_closed,enc.encode(why||'')); },
        /** Frames to write to the radio, each '<' len16 frame (serial framing). */
        linkTake:()=>{ x.fs_link_take(); return out(); },
        /** Files changed since the last call: [[path, Uint8Array or null if removed]]. */
        takeFiles:()=>{ x.fs_files_take(); return JSON.parse(text()).map(([p,h])=>[p,h===null?null:hexBytes(h)]); },
      },
    };
  }

  /** Split serial-framed bytes ('<' len16 frame ...) into frames, for Bluetooth writes. */
  function splitFrames(bytes){
    const frames=[];
    for(let i=0;i+3<=bytes.length;){
      const len=bytes[i+1]|bytes[i+2]<<8;
      frames.push(bytes.slice(i+3,i+3+len));
      i+=3+len;
    }
    return frames;
  }

  const api={loadCore,splitFrames};
  root.FarscapeCore=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
