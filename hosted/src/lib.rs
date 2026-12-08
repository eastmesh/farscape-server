//! Farscape's radio core for the browser (hosted mode, Phase 0 spike).
//!
//! The page owns the transport (Web Serial or Web Bluetooth) and hands this core the bytes it
//! receives; the core decodes them with the same protocol code the installed server uses
//! (`src/proto.rs`) and returns events as JSON. It also builds the command frames to send.
//!
//! The WebAssembly interface is a plain C ABI with no generated bindings, so the build needs
//! nothing beyond `rustup target add wasm32-unknown-unknown`. `web/hosted/core.js` wraps it.

// `n.is_multiple_of(m)` needs Rust 1.87; `n % m != 0` keeps older toolchains building.
#![allow(clippy::manual_is_multiple_of)]

#[allow(dead_code)]
#[path = "../../src/proto.rs"]
mod proto;
#[allow(dead_code)]
#[path = "../../src/util.rs"]
mod util;

use proto::{Frame, SerialDeframer};
use serde_json::{json, Value};

/// Decodes incoming radio data into JSON events and builds outgoing frames.
#[derive(Default)]
pub struct Core {
    deframer: SerialDeframer,
    events: Vec<Value>,
}

impl Core {
    /// Bytes read from a USB serial port: `'>' len16 frame`, possibly split or with boot text.
    pub fn push_serial(&mut self, data: &[u8]) -> usize {
        let mut frames = Vec::new();
        self.deframer.push(data, |f| frames.push(f));
        let n = frames.len();
        for f in frames {
            self.push_frame(&f);
        }
        n
    }

    /// One whole frame, as Bluetooth delivers them (one per notification).
    pub fn push_frame(&mut self, frame: &[u8]) {
        self.events.push(match proto::parse(frame) {
            Some(f) => frame_json(&f),
            None => json!({ "type": "unparsed", "hex": util::hex(frame) }),
        });
    }

    /// Events decoded since the last call, as a JSON array.
    pub fn take_events(&mut self) -> String {
        Value::Array(std::mem::take(&mut self.events)).to_string()
    }
}

/// Build a command frame (unwrapped) from `{"op": ...}`. Only the read-only queries the
/// spike needs; sending and settings come with the shared app core in Phase 2.
pub fn command(req: &str) -> Result<Vec<u8>, String> {
    let v: Value = serde_json::from_str(req).map_err(|e| format!("bad command JSON: {e}"))?;
    let num = |k: &str| v.get(k).and_then(Value::as_u64);
    Ok(match v.get("op").and_then(Value::as_str).unwrap_or("") {
        "device_query" => proto::device_query(),
        "app_start" => proto::app_start(),
        "get_contacts" => proto::get_contacts(num("since").unwrap_or(0) as u32),
        "get_channel" => {
            let idx = num("idx").filter(|&i| i < 256).ok_or("get_channel needs idx 0–255")?;
            proto::get_channel(idx as u8)
        }
        "get_battery" => proto::simple(proto::CMD_GET_BATT_AND_STORAGE),
        "get_time" => proto::simple(proto::CMD_GET_DEVICE_TIME),
        op => return Err(format!("unknown op {op:?}")),
    })
}

fn frame_json(f: &Frame) -> Value {
    match f {
        Frame::Ok => json!({ "type": "ok" }),
        Frame::Err(code) => json!({ "type": "error", "code": code, "text": proto::err_text(*code) }),
        Frame::Disabled => json!({ "type": "disabled" }),
        Frame::DeviceInfo(d) => json!({
            "type": "device_info", "fw_ver": d.fw_ver, "max_contacts": d.max_contacts,
            "max_channels": d.max_channels, "build_date": d.build_date, "model": d.model,
            "version": d.version, "repeat": d.repeat, "path_hash_mode": d.path_hash_mode,
        }),
        Frame::SelfInfo(s) => json!({
            "type": "self_info", "name": s.name, "pubkey": util::hex(&s.pubkey),
            "tx_power": s.tx_power, "max_tx_power": s.max_tx_power,
            "freq_khz": s.freq_khz, "bw_hz": s.bw_hz, "sf": s.sf, "cr": s.cr,
        }),
        Frame::ContactsStart => json!({ "type": "contacts_start" }),
        Frame::Contact(c) | Frame::NewAdvert(c) => json!({
            "type": if matches!(f, Frame::Contact(_)) { "contact" } else { "new_advert" },
            "name": c.name, "pubkey": util::hex(&c.pubkey), "kind": proto::type_name(c.kind),
            "route": c.route_text(), "last_advert": c.last_advert,
        }),
        Frame::EndOfContacts => json!({ "type": "end_of_contacts" }),
        // The channel secret stays inside the core.
        Frame::ChannelInfo { idx, name, .. } => json!({ "type": "channel_info", "idx": idx, "name": name }),
        Frame::Batt { mv, used_kb, total_kb } => json!({ "type": "battery", "mv": mv, "used_kb": used_kb, "total_kb": total_kb }),
        Frame::CurrTime(t) => json!({ "type": "time", "t": t, "text": util::fmt_time(u64::from(*t)) }),
        Frame::MsgWaiting => json!({ "type": "msg_waiting" }),
        Frame::Advert(k) => json!({ "type": "advert", "pubkey": util::hex(k) }),
        Frame::LogRx { snr, raw } => json!({ "type": "log_rx", "snr": snr, "len": raw.len() }),
        Frame::Msg(_) => json!({ "type": "message" }),
        Frame::PrivateKey(_) => json!({ "type": "private_key" }),
        Frame::Other(code) => json!({ "type": "other", "code": code }),
        other => {
            let dbg = format!("{other:?}");
            json!({ "type": dbg.split(|c: char| !c.is_alphanumeric()).next().unwrap_or("other").to_lowercase() })
        }
    }
}

// ---------------------------------------------------------------- WebAssembly interface
//
// The page copies input into memory from `fs_alloc`, calls an export, then reads the result
// from `fs_out_ptr()`/`fs_out_len()` (valid until the next call). Calls that can fail return
// 0 on success and 1 with UTF-8 error text in the output buffer.

#[cfg(target_arch = "wasm32")]
mod abi {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static CORE: RefCell<Core> = RefCell::default();
        static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    fn set_out(v: Vec<u8>) {
        OUT.with(|o| *o.borrow_mut() = v);
    }

    unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
        if len == 0 { &[] } else { std::slice::from_raw_parts(ptr, len) }
    }

    #[no_mangle]
    pub extern "C" fn fs_alloc(len: usize) -> *mut u8 {
        let mut v = Vec::<u8>::with_capacity(len.max(1));
        let p = v.as_mut_ptr();
        std::mem::forget(v);
        p
    }

    /// # Safety
    /// `ptr` and `len` must come from one `fs_alloc` call.
    #[no_mangle]
    pub unsafe extern "C" fn fs_free(ptr: *mut u8, len: usize) {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }

    #[no_mangle]
    pub extern "C" fn fs_out_ptr() -> *const u8 {
        OUT.with(|o| o.borrow().as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn fs_out_len() -> usize {
        OUT.with(|o| o.borrow().len())
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_push_serial(ptr: *const u8, len: usize) -> usize {
        let data = input(ptr, len);
        CORE.with(|c| c.borrow_mut().push_serial(data))
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_push_frame(ptr: *const u8, len: usize) {
        let data = input(ptr, len);
        CORE.with(|c| c.borrow_mut().push_frame(data))
    }

    #[no_mangle]
    pub extern "C" fn fs_take_events() {
        set_out(CORE.with(|c| c.borrow_mut().take_events()).into_bytes());
    }

    /// # Safety
    /// `ptr` must point to `len` bytes of UTF-8 JSON.
    #[no_mangle]
    pub unsafe extern "C" fn fs_command(ptr: *const u8, len: usize) -> u32 {
        let req = String::from_utf8_lossy(input(ptr, len));
        match command(&req) {
            Ok(frame) => { set_out(frame); 0 }
            Err(e) => { set_out(e.into_bytes()); 1 }
        }
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_serial_wrap(ptr: *const u8, len: usize) {
        set_out(proto::serial_wrap(input(ptr, len)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wrap_in(frame: &[u8]) -> Vec<u8> {
        let mut v = vec![b'>'];
        v.extend_from_slice(&(frame.len() as u16).to_le_bytes());
        v.extend_from_slice(frame);
        v
    }

    #[test]
    fn decodes_split_serial_frames_after_boot_text() {
        let mut info = vec![proto::RESP_DEVICE_INFO, 9, 175, 8, 0x40, 0xE2, 0x01, 0];
        info.extend_from_slice(b"1 Nov 2026\0\0");
        info.extend_from_slice(&{ let mut m = b"Simulated T-Echo".to_vec(); m.resize(40, 0); m });
        info.extend_from_slice(&{ let mut m = b"v1.18.0".to_vec(); m.resize(20, 0); m });
        let mut bytes = b"boot log\r\n".to_vec();
        bytes.extend(wrap_in(&info));
        bytes.extend(wrap_in(&[proto::RESP_CHANNEL_INFO, 0, b'P', b'u', b'b', 0]));
        let mut core = Core::default();
        let (a, b) = bytes.split_at(20);
        assert_eq!(core.push_serial(a) + core.push_serial(b), 2);
        let ev: Value = serde_json::from_str(&core.take_events()).unwrap();
        assert_eq!(ev[0]["type"], "device_info");
        assert_eq!(ev[0]["model"], "Simulated T-Echo");
        assert_eq!(ev[0]["max_channels"], 8);
        assert_eq!(ev[0]["max_contacts"], 350);
        // Too short to be a channel: reported, not dropped.
        assert_eq!(ev[1]["type"], "unparsed");
        assert_eq!(ev[1]["hex"], "120050756200");
        assert_eq!(core.take_events(), "[]");
    }

    #[test]
    fn channel_secrets_never_leave_the_core() {
        let mut f = vec![proto::RESP_CHANNEL_INFO, 1];
        f.extend_from_slice(&{ let mut n = b"#test".to_vec(); n.resize(32, 0); n });
        f.extend_from_slice(&[0xAB; 16]);
        let mut core = Core::default();
        core.push_frame(&f);
        let out = core.take_events();
        assert!(out.contains("\"name\":\"#test\""), "{out}");
        assert!(!out.contains("abab"), "{out}");
    }

    #[test]
    fn builds_read_only_commands() {
        assert_eq!(command(r#"{"op":"device_query"}"#).unwrap(), proto::device_query());
        assert_eq!(command(r#"{"op":"get_channel","idx":3}"#).unwrap(), proto::get_channel(3));
        assert_eq!(command(r#"{"op":"get_contacts"}"#).unwrap(), vec![proto::CMD_GET_CONTACTS]);
        assert!(command(r#"{"op":"get_channel","idx":300}"#).is_err());
        assert!(command(r#"{"op":"factory_reset"}"#).is_err());
        assert!(command("nope").is_err());
    }
}
