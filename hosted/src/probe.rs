//! Phase 0's read-only probe: decode radio frames into JSON events and build the query commands,
//! for the radio test page (web/hosted/index.html).

use meshcore_web::clock::Instant;
use meshcore_web::radio::protocol::{decode, error_text, kind, Incoming};
use meshcore_web::radio::transport::stream::Unwrapper;
use meshcore_web::radio::{Push, Reply, Request};
use meshcore_web::util;
use serde_json::{json, Value};

/// Decodes incoming radio data into JSON events and builds outgoing frames.
#[derive(Default)]
pub struct Core {
    unwrapper: Unwrapper,
    events: Vec<Value>,
}

impl Core {
    /// Bytes read from a USB serial port: `'>' len16 frame`, possibly split or with boot text.
    pub fn push_serial(&mut self, data: &[u8]) -> usize {
        let mut frames = Vec::new();
        self.unwrapper.feed(data, Instant::now(), |f| frames.push(f));
        let n = frames.len();
        for f in frames {
            self.push_frame(&f);
        }
        n
    }

    /// One whole frame, as Bluetooth delivers them (one per notification).
    pub fn push_frame(&mut self, frame: &[u8]) {
        self.events.push(match decode(frame) {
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
/// radio test page needs.
pub fn command(req: &str) -> Result<Vec<u8>, String> {
    let v: Value = serde_json::from_str(req).map_err(|e| format!("bad command JSON: {e}"))?;
    let num = |k: &str| v.get(k).and_then(Value::as_u64);
    Ok(match v.get("op").and_then(Value::as_str).unwrap_or("") {
        "device_query" => Request::DeviceQuery,
        "app_start" => Request::AppStart,
        "get_contacts" => Request::GetContacts,
        "get_channel" => {
            let idx = num("idx").filter(|&i| i < 256).ok_or("get_channel needs idx 0–255")?;
            Request::GetChannel(idx as u8)
        }
        "get_battery" => Request::GetBattery,
        "get_time" => Request::GetDeviceTime,
        op => return Err(format!("unknown op {op:?}")),
    }
    .encode())
}

fn frame_json(f: &Incoming) -> Value {
    match f {
        Incoming::Reply(r) => match r {
            Reply::Ok => json!({ "type": "ok" }),
            Reply::Error(code) => json!({ "type": "error", "code": code, "text": error_text(*code) }),
            Reply::Disabled => json!({ "type": "disabled" }),
            Reply::DeviceInfo(d) => json!({
                "type": "device_info", "fw_ver": d.protocol, "max_contacts": d.max_contacts,
                "max_channels": d.max_channels, "build_date": d.build_date, "model": d.model,
                "version": d.version, "repeat": d.repeat, "path_hash_mode": d.path_hash_mode,
            }),
            Reply::SelfInfo(s) => json!({
                "type": "self_info", "name": s.name, "pubkey": util::hex(&s.pubkey),
                "tx_power": s.tx_power, "max_tx_power": s.max_tx_power,
                "freq_khz": s.freq_khz, "bw_hz": s.bw_hz, "sf": s.sf, "cr": s.cr,
            }),
            Reply::ContactsStart(_) => json!({ "type": "contacts_start" }),
            Reply::Contact(c) => json!({
                "type": "contact", "name": c.name, "pubkey": util::hex(&c.pubkey), "kind": kind::name(c.kind),
                "route": c.path.describe(), "last_advert": c.last_advert,
            }),
            Reply::ContactsEnd => json!({ "type": "end_of_contacts" }),
            // The channel secret stays inside the core.
            Reply::Channel { index, name, .. } => json!({ "type": "channel_info", "idx": index, "name": name }),
            Reply::Battery { millivolts, used_kb, total_kb } => json!({ "type": "battery", "mv": millivolts, "used_kb": used_kb, "total_kb": total_kb }),
            Reply::DeviceTime(t) => json!({ "type": "time", "t": t, "text": util::fmt_time(u64::from(*t)) }),
            Reply::Message(_) => json!({ "type": "message" }),
            Reply::PrivateKey(_) => json!({ "type": "private_key" }),
            Reply::Unknown(code) => json!({ "type": "other", "code": code }),
            other => json!({ "type": variant_name(other) }),
        },
        Incoming::Push(p) => match p {
            Push::NewNode(c) => json!({
                "type": "new_advert", "name": c.name, "pubkey": util::hex(&c.pubkey), "kind": kind::name(c.kind),
                "route": c.path.describe(), "last_advert": c.last_advert,
            }),
            Push::MessagesWaiting => json!({ "type": "msg_waiting" }),
            Push::Advert(k) => json!({ "type": "advert", "pubkey": util::hex(k) }),
            Push::Heard { snr, packet } => json!({ "type": "log_rx", "snr": snr, "len": packet.len() }),
            Push::Other(code) => json!({ "type": "other", "code": code }),
            other => json!({ "type": variant_name(other) }),
        },
    }
}

/// The name of an enum variant, lower-cased, from its debug text.
fn variant_name(v: &impl std::fmt::Debug) -> String {
    format!("{v:?}").split(|c: char| !c.is_alphanumeric()).next().unwrap_or("other").to_lowercase()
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
        let mut info = vec![13, 9, 175, 8, 0x40, 0xE2, 0x01, 0];
        info.extend_from_slice(b"1 Nov 2026\0\0");
        info.extend_from_slice(&{ let mut m = b"Simulated T-Echo".to_vec(); m.resize(40, 0); m });
        info.extend_from_slice(&{ let mut m = b"v1.18.0".to_vec(); m.resize(20, 0); m });
        let mut bytes = b"boot log\r\n".to_vec();
        bytes.extend(wrap_in(&info));
        bytes.extend(wrap_in(&[18, 0, b'P', b'u', b'b', 0]));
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
        let mut f = vec![18, 1];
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
        assert_eq!(command(r#"{"op":"device_query"}"#).unwrap(), Request::DeviceQuery.encode());
        assert_eq!(command(r#"{"op":"get_channel","idx":3}"#).unwrap(), Request::GetChannel(3).encode());
        assert_eq!(command(r#"{"op":"get_contacts"}"#).unwrap(), vec![4]);
        assert!(command(r#"{"op":"get_channel","idx":300}"#).is_err());
        assert!(command(r#"{"op":"factory_reset"}"#).is_err());
        assert!(command("nope").is_err());
    }
}
