"use strict";
// Hosted mode: reach the visitor's own radio from the page. USB uses Web Serial and Bluetooth
// uses Web Bluetooth (Nordic UART service), the same transports as src/link/serial.rs and
// src/link/ble_*.rs. Both are Chromium-only and need HTTPS (or localhost) and a user click.
(function(root){
  const NUS_SERVICE='6e400001-b5a3-f393-e0a9-e50e24dcca9e';
  const NUS_RX='6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // app -> radio (write)
  const NUS_TX='6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // radio -> app (notify)

  function support(nav){
    nav=nav||root.navigator||{};
    const secure=root.isSecureContext!==false;
    return {secure, usb:secure && !!nav.serial, bluetooth:secure && !!nav.bluetooth};
  }

  // Shared by both links: send() queues frames so only one write is in flight, as the native
  // Bluetooth code does; onEvents(list) and onClose(error) are set by the caller.
  function Base(core){
    this.core=core; this.onEvents=()=>{}; this.onClose=()=>{}; this.closed=false;
    this._chain=Promise.resolve();
  }
  Base.prototype.command=function(req){ return this.send(this.core.command(req)); };
  Base.prototype.send=function(frame){
    const p=this._chain.then(()=>this._write(frame));
    this._chain=p.catch(()=>{});
    return p;
  };
  Base.prototype._deliver=function(){
    const ev=this.core.takeEvents();
    if(ev.length) this.onEvents(ev);
  };
  Base.prototype._closed=function(err){
    if(this.closed) return;
    this.closed=true;
    this.onClose(err||null);
  };

  function SerialLink(core){ Base.call(this,core); }
  SerialLink.prototype=Object.create(Base.prototype);
  SerialLink.prototype.constructor=SerialLink;
  /** Opens `port`, or asks the visitor to pick one. */
  SerialLink.prototype.open=async function(port,nav){
    nav=nav||root.navigator;
    this.port=port||await nav.serial.requestPort();
    await this.port.open({baudRate:115200});
    this.reader=this.port.readable.getReader();
    this.writer=this.port.writable.getWriter();
    this._reading=this._readLoop();
    return this;
  };
  SerialLink.prototype._write=function(frame){ return this.writer.write(this.core.serialWrap(frame)); };
  SerialLink.prototype._readLoop=async function(){
    let err=null;
    try {
      for(;;){
        const r=await this.reader.read();
        if(r.done) break;
        if(r.value && r.value.length && this.core.pushSerial(r.value)) this._deliver();
      }
    } catch(e){ err=e; }
    this._closed(this.closing?null:(err||new Error('The radio was disconnected')));
  };
  SerialLink.prototype.close=async function(){
    this.closing=true;
    try { await this.reader.cancel(); } catch(e){}
    try { this.reader.releaseLock(); } catch(e){}
    try { this.writer.releaseLock(); } catch(e){}
    try { await this.port.close(); } catch(e){}
    this._closed(null);
  };

  function BleLink(core){ Base.call(this,core); }
  BleLink.prototype=Object.create(Base.prototype);
  BleLink.prototype.constructor=BleLink;
  /** Opens `device`, or asks the visitor to pick a MeshCore radio. */
  BleLink.prototype.open=async function(device,nav,status){
    nav=nav||root.navigator; status=status||(()=>{});
    this.device=device||await nav.bluetooth.requestDevice({
      filters:[{services:[NUS_SERVICE]},{namePrefix:'MeshCore'}],
      optionalServices:[NUS_SERVICE],
    });
    this.device.addEventListener('gattserverdisconnected',()=>this._closed(this.closing?null:new Error('The radio disconnected')));
    status('Connecting to '+(this.device.name||'the radio')+'…');
    const server=await this.device.gatt.connect();
    const svc=await server.getPrimaryService(NUS_SERVICE);
    this.rx=await svc.getCharacteristic(NUS_RX);
    this.tx=await svc.getCharacteristic(NUS_TX);
    this.tx.addEventListener('characteristicvaluechanged',ev=>{
      const v=ev.target.value;
      this.core.pushFrame(new Uint8Array(v.buffer,v.byteOffset,v.byteLength));
      this._deliver();
    });
    // The radio's characteristics need an encrypted link, so the operating system may ask
    // for the radio's PIN here (Phase 0 records how each OS behaves).
    status('Subscribing (your computer may ask for the radio\'s PIN)…');
    await this.tx.startNotifications();
    return this;
  };
  BleLink.prototype._write=function(frame){
    return this.rx.writeValueWithResponse ? this.rx.writeValueWithResponse(frame) : this.rx.writeValue(frame);
  };
  BleLink.prototype.close=async function(){
    this.closing=true;
    try { if(this.device.gatt.connected) this.device.gatt.disconnect(); } catch(e){}
    this._closed(null);
  };

  const api={support,SerialLink,BleLink,NUS_SERVICE,NUS_RX,NUS_TX};
  root.FarscapeTransports=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
