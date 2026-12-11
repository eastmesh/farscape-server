//! The companion service for a radio the page opened itself. The page calls these to answer its
//! own API requests: `state`, `settings` and `contacts` answer the GETs and `action` the POST.
//! The page owns the radio connection and moves bytes in (`link_data`) and out (`link_take`).

use meshcore_web::clock::Instant;
use meshcore_web::radio::transport::stream::{wrap, Unwrapper};
use meshcore_web::radio::transport::Target;
use meshcore_web::service::{Outcome, Service, MAX_ACTION_BYTES};
use serde_json::{json, Value};

pub struct Hosted {
    svc: Service,
    /// "serial" or "ble" while the page has a radio open.
    transport: Option<String>,
    /// Finds the frames in the bytes a USB radio sends.
    unwrapper: Unwrapper,
}

impl Default for Hosted {
    fn default() -> Self {
        Self::new()
    }
}

impl Hosted {
    /// Start the service. Load saved files first (`files::load`), as it reads them here.
    pub fn new() -> Hosted {
        Hosted { svc: Service::new(), transport: None, unwrapper: Unwrapper::default() }
    }

    pub fn tick(&mut self) {
        // A USB radio's line going quiet settles a frame held back in case it was a stray marker.
        if self.transport.as_deref() == Some("serial") {
            self.serial_frames(&[]);
        }
        self.svc.tick();
    }

    /// `/api/state`.
    pub fn state(&mut self) -> String {
        self.svc.state()
    }

    /// `/api/settings`: `{}` until connected, as the installed service's 404 leaves it.
    pub fn settings(&self) -> String {
        self.svc.settings().unwrap_or_else(|| json!({})).to_string()
    }

    /// `/api/contacts`.
    pub fn contacts(&mut self) -> String {
        self.svc.contacts().to_string()
    }

    /// `/api/repeater?key=`: `{"status", "body"}`, as for actions.
    pub fn repeater(&self, key: &str) -> String {
        match self.svc.repeater(key) {
            Ok(body) => json!({"status": 200, "body": body}),
            Err(e) => json!({"status": 400, "body": {"error": e}}),
        }
        .to_string()
    }

    /// `/api/log`.
    pub fn log(&self) -> String {
        self.svc.log().to_string()
    }

    /// `/api/changes?ids=`.
    pub fn changes(&self, ids: &str) -> String {
        self.svc.changes(ids).to_string()
    }

    /// `/api/action`: `{"status": <HTTP status>, "body": <JSON>}`, as the installed service answers.
    pub fn action(&mut self, body: &[u8]) -> String {
        let (status, body) = match self.action_outcome(body) {
            Outcome::Accepted => (202, json!({"accepted": true})),
            Outcome::Reply(status, body) => (status, body),
            Outcome::Refused(e) => (400, json!({"error": e})),
        };
        json!({"status": status, "body": body}).to_string()
    }

    fn action_outcome(&mut self, body: &[u8]) -> Outcome {
        if body.is_empty() || body.len() > MAX_ACTION_BYTES {
            return Outcome::Refused("Same-origin JSON required");
        }
        let value: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
        match value["op"].as_str().unwrap_or("") {
            // The page opens the radio itself (link_open), from a click, as browsers require.
            "connect" => Outcome::Refused("Use Connect radio to choose your radio"),
            "disconnect" => {
                self.transport = None;
                self.svc.disconnect();
                Outcome::Accepted
            }
            "forget" => {
                self.transport = None;
                self.svc.forget().into()
            }
            _ => self.svc.action(&value),
        }
    }

    /// The page opened a radio: `transport` is "serial" (bytes in serial framing) or "ble" (whole
    /// frames). `name` is what the visitor knows it by.
    pub fn link_open(&mut self, transport: &str, name: &str) -> Result<(), &'static str> {
        if !matches!(transport, "serial" | "ble") {
            return Err("transport must be serial or ble");
        }
        let name: String = name.chars().filter(|c| !c.is_control()).take(64).collect();
        self.transport = Some(transport.to_owned());
        self.unwrapper = Unwrapper::default();
        self.svc.connect(Target::new(transport, &name));
        Ok(())
    }

    /// Data read from the radio.
    pub fn link_data(&mut self, data: &[u8]) {
        match self.transport.as_deref() {
            Some("serial") => self.serial_frames(data),
            Some(_) => self.svc.app.page_frame(data.to_vec()),
            None => {}
        }
    }

    /// Bytes from a USB radio (none when only time has passed): each whole frame found goes to the service.
    fn serial_frames(&mut self, data: &[u8]) {
        let mut frames = Vec::new();
        self.unwrapper.feed(data, Instant::now(), |f| frames.push(f));
        for f in frames {
            self.svc.app.page_frame(f);
        }
    }

    /// The page lost the radio, or closed it.
    pub fn link_closed(&mut self, error: Option<String>) {
        self.transport = None;
        self.svc.app.page_closed(error);
    }

    /// Frames for the page to write to the radio, each as `'<' len16 frame` (the serial framing).
    /// Over USB the bytes go out as they are; over Bluetooth the page sends each frame without
    /// its three-byte header, one per write.
    pub fn link_take(&mut self) -> Vec<u8> {
        self.svc.app.take_outgoing().iter().flat_map(|f| wrap(f)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use meshcore_web::radio::Request;

    #[test]
    fn the_page_drives_a_radio_through_the_same_api_as_the_installed_service() {
        unsafe { std::env::set_var("XDG_DATA_HOME", std::env::temp_dir().join(format!("farscape-hosted-test-{}", std::process::id()))) };
        let mut h = Hosted::new();
        let state: Value = serde_json::from_str(&h.state()).unwrap();
        assert_eq!(state["connection"], "Disconnected");

        let refused: Value = serde_json::from_str(&h.action(br#"{"op":"connect","transport":"serial","endpoint":"/dev/ttyACM0"}"#)).unwrap();
        assert_eq!(refused["status"], 400);
        let not_ready: Value = serde_json::from_str(&h.action(br#"{"op":"advert"}"#)).unwrap();
        assert_eq!(not_ready, json!({"status":400,"body":{"error":"Radio is not ready"}}));
        assert!(h.link_open("tcp", "x").is_err());

        h.link_open("serial", "T-Echo").unwrap();
        h.tick();
        assert_eq!(h.link_take(), wrap(&Request::DeviceQuery.encode()));
        // A reply split across reads, after boot text.
        let mut info = vec![13, 9, 175, 8, 0, 0, 0, 0];
        info.extend_from_slice(b"1 Nov 2026\0\0");
        info.extend_from_slice(&{ let mut m = b"Simulated T-Echo".to_vec(); m.resize(40, 0); m });
        info.extend_from_slice(&{ let mut m = b"v1.18.0".to_vec(); m.resize(20, 0); m });
        let mut bytes = b"boot\r\n>".to_vec();
        bytes.extend_from_slice(&(info.len() as u16).to_le_bytes());
        bytes.extend_from_slice(&info);
        let (a, b) = bytes.split_at(9);
        h.link_data(a);
        h.link_data(b);
        h.tick();
        let state: Value = serde_json::from_str(&h.state()).unwrap();
        assert_eq!(state["connection"], "Connected");
        assert_eq!(state["link"]["device"]["model"], "Simulated T-Echo");
        assert_eq!(h.link_take(), wrap(&Request::AppStart.encode()));

        let done: Value = serde_json::from_str(&h.action(br#"{"op":"disconnect"}"#)).unwrap();
        assert_eq!(done, json!({"status":202,"body":{"accepted":true}}));
        h.tick();
        let state: Value = serde_json::from_str(&h.state()).unwrap();
        assert_eq!(state["connection"], "Disconnected");
        h.link_data(&bytes);
        assert!(h.link_take().is_empty());
    }
}
