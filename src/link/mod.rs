//! The link to the companion radio. The page opens the radio itself, over Web Serial (USB) or Web
//! Bluetooth, and passes whole frames in (`App::page_frame`) and out (`Link::take_outgoing`).

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};

/// A radio the page opened: `transport` is "serial" (USB) or "ble" (Bluetooth), and `name` is what
/// the visitor knows it by.
#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub transport: String,
    pub name: String,
}

impl Target {
    pub fn new(transport: &str, name: &str) -> Target {
        Target { transport: transport.into(), name: name.into() }
    }

    pub fn label(&self) -> String {
        format!("{} {}", if self.transport == "ble" { "BLE" } else { "USB" }, self.name)
    }
}

pub enum LinkEvent {
    Status(String),
    Connected,
    Frame(Vec<u8>),
    Closed(Option<String>),
}

/// Callback that delivers link events to the app.
pub type Notify = Arc<dyn Fn(LinkEvent) + Send + Sync>;

/// Handle to an open link: frames sent here wait for the page to write them to the radio.
pub struct Link {
    tx: Sender<Vec<u8>>,
    rx: Mutex<Receiver<Vec<u8>>>,
}

impl Link {
    #[cfg(test)]
    pub(crate) fn fake() -> (Link, std::sync::mpsc::Receiver<Vec<u8>>) {
        let (tx, rx) = channel();
        let (_, unused) = channel();
        (Link { tx, rx: Mutex::new(unused) }, rx)
    }

    /// The page has already opened the radio, so the link is up as soon as it exists.
    pub fn open(_target: Target, notify: Notify) -> Link {
        let (tx, rx) = channel::<Vec<u8>>();
        notify(LinkEvent::Connected);
        Link { tx, rx: Mutex::new(rx) }
    }

    /// Frames queued for the page to write to the radio.
    pub fn take_outgoing(&self) -> Vec<Vec<u8>> {
        drain(&self.rx.lock().unwrap())
    }

    pub fn send(&self, frame: Vec<u8>) {
        let _ = self.tx.send(frame);
    }
}

pub(crate) fn drain(rx: &Receiver<Vec<u8>>) -> Vec<Vec<u8>> {
    rx.try_iter().collect()
}
