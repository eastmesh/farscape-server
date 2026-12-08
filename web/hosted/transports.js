"use strict";
// Hosted mode: reach the visitor's own radio from the page. USB uses Web Serial and Bluetooth
// uses Web Bluetooth (Nordic UART service), the same transports as src/link/serial.rs and
// src/link/ble_*.rs. Both are Chromium-only and need HTTPS (or localhost); opening a radio the
// site has not used before needs a click, for the browser's picker.
//
// A link moves bytes only: set onData(bytes) and onClose(error or null), then write(bytes).
// Over USB the bytes are the serial stream ('<' / '>' len16 frame); over Bluetooth each write
// and each onData is one whole frame.
(function(root){
  const NUS_SERVICE='6e400001-b5a3-f393-e0a9-e50e24dcca9e';
  const NUS_RX='6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // app -> radio (write)
  const NUS_TX='6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // radio -> app (notify)

  function support(nav){
    nav=nav||root.navigator||{};
    const secure=root.isSecureContext!==false;
    return {secure, usb:secure && !!nav.serial, bluetooth:secure && !!nav.bluetooth};
  }

  /** What the visitor knows a USB radio by: its USB vendor and product ids. */
  function portName(port){
    const info=port && port.getInfo ? port.getInfo() : {};
    const hex=n=>Number(n).toString(16).padStart(4,'0');
    return info.usbVendorId!=null ? 'USB radio '+hex(info.usbVendorId)+':'+hex(info.usbProductId) : 'USB radio';
  }

  // Shared by both links. Writes are queued so only one is in flight, as the native Bluetooth
  // code does; onData and onClose are set by the caller.
  function Base(){
    this.onData=()=>{}; this.onClose=()=>{}; this.closed=false; this.closing=false;
    this._chain=Promise.resolve();
  }
  Base.prototype.write=function(bytes){
    const p=this._chain.then(()=>this._write(bytes));
    this._chain=p.catch(()=>{});
    return p;
  };
  Base.prototype._closed=function(err){
    if(this.closed) return;
    this.closed=true;
    this.onClose(this.closing?null:(err||null));
  };

  function SerialLink(){ Base.call(this); }
  SerialLink.prototype=Object.create(Base.prototype);
  SerialLink.prototype.constructor=SerialLink;
  /** Opens `port`, or asks the visitor to pick one. */
  SerialLink.prototype.open=async function(port,nav){
    nav=nav||root.navigator;
    this.port=port||await nav.serial.requestPort();
    this.name=portName(this.port);
    try { await this.port.open({baudRate:115200}); }
    catch(e){
      // The port is open elsewhere: another tab, the installed service or another app.
      if(e && e.name==='InvalidStateError') throw new Error('That radio is already open, in another tab or another program. Close it there first.');
      throw e;
    }
    this.reader=this.port.readable.getReader();
    this.writer=this.port.writable.getWriter();
    this._reading=this._readLoop();
    return this;
  };
  SerialLink.prototype._write=function(bytes){ return this.writer.write(bytes); };
  SerialLink.prototype._readLoop=async function(){
    let err=null;
    try {
      for(;;){
        const r=await this.reader.read();
        if(r.done) break;
        if(r.value && r.value.length) this.onData(r.value);
      }
    } catch(e){ err=e; }
    this._closed(err||new Error('The radio was disconnected'));
  };
  SerialLink.prototype.close=async function(){
    this.closing=true;
    try { await this.reader.cancel(); } catch(e){}
    try { this.reader.releaseLock(); } catch(e){}
    try { this.writer.releaseLock(); } catch(e){}
    try { await this.port.close(); } catch(e){}
    this._closed(null);
  };

  function BleLink(){ Base.call(this); }
  BleLink.prototype=Object.create(Base.prototype);
  BleLink.prototype.constructor=BleLink;
  /** Asks the visitor to pick a MeshCore radio. */
  BleLink.choose=function(nav){
    return (nav||root.navigator).bluetooth.requestDevice({
      filters:[{services:[NUS_SERVICE]},{namePrefix:'MeshCore'}],
      optionalServices:[NUS_SERVICE],
    });
  };
  /** Connects to `device` (from choose(), or kept from an earlier connection). */
  BleLink.prototype.open=async function(device,nav,status){
    status=status||(()=>{});
    this.device=device||await BleLink.choose(nav);
    this.name=this.device.name||'Bluetooth radio';
    this._onGone=()=>this._closed(new Error('The radio disconnected'));
    this.device.addEventListener('gattserverdisconnected',this._onGone);
    status('Connecting to '+this.name+'…');
    const server=await this.device.gatt.connect();
    const svc=await server.getPrimaryService(NUS_SERVICE);
    this.rx=await svc.getCharacteristic(NUS_RX);
    this.tx=await svc.getCharacteristic(NUS_TX);
    this._onValue=ev=>{
      const v=ev.target.value;
      this.onData(new Uint8Array(v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength)));
    };
    this.tx.addEventListener('characteristicvaluechanged',this._onValue);
    // The radio's characteristics need an encrypted link, so the operating system may ask
    // for the radio's PIN here.
    status('Subscribing (your computer may ask for the radio\'s PIN)…');
    await this.tx.startNotifications();
    return this;
  };
  BleLink.prototype._write=function(frame){
    return this.rx.writeValueWithResponse ? this.rx.writeValueWithResponse(frame) : this.rx.writeValue(frame);
  };
  BleLink.prototype.close=async function(){
    this.closing=true;
    try { if(this.tx && this.tx.removeEventListener) this.tx.removeEventListener('characteristicvaluechanged',this._onValue); } catch(e){}
    try { if(this.device.removeEventListener) this.device.removeEventListener('gattserverdisconnected',this._onGone); } catch(e){}
    try { if(this.device.gatt.connected) this.device.gatt.disconnect(); } catch(e){}
    this._closed(null);
  };

  /**
   * For the Phase 0 radio test page: a link that sends probe commands and hands decoded events
   * to onEvents, using the probe half of the core (pushSerial, pushFrame, command).
   */
  function probeLink(link,core){
    const serial=link instanceof SerialLink;
    const p={onEvents:()=>{}, onClose:()=>{}, link};
    link.onData=bytes=>{
      if(serial){ if(!core.pushSerial(bytes)) return; } else core.pushFrame(bytes);
      const ev=core.takeEvents();
      if(ev.length) p.onEvents(ev);
    };
    link.onClose=err=>p.onClose(err);
    p.command=req=>{ const f=core.command(req); return link.write(serial?core.serialWrap(f):f); };
    p.close=()=>link.close();
    return p;
  }

  const api={support,portName,SerialLink,BleLink,probeLink,NUS_SERVICE,NUS_RX,NUS_TX};
  root.FarscapeTransports=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
