"use strict";
// Loads Farscape's radio core (farscape_hosted.wasm, built from hosted/) and wraps its plain C
// interface. Hosted mode only: see docs/service-discovery.html.
(function(root){
  const enc=new TextEncoder(), dec=new TextDecoder();

  async function loadCore(source){
    const imports={farscape:{
      now_ms:()=>Date.now(),
      // Seconds east of UTC at UTC time t (seconds), like tm_gmtoff.
      utc_offset:t=>-new Date(t*1000).getTimezoneOffset()*60,
    }};
    let bytes=source;
    if(typeof source==='string'){
      const res=await fetch(source);
      if(!res.ok) throw new Error('Could not load the radio core ('+res.status+')');
      bytes=await res.arrayBuffer();
    }
    const {instance}=await WebAssembly.instantiate(bytes,imports);
    return wrap(instance.exports);
  }

  function wrap(x){
    const out=()=>new Uint8Array(x.memory.buffer,x.fs_out_ptr(),x.fs_out_len()).slice();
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
    };
  }

  const api={loadCore};
  root.FarscapeCore=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
