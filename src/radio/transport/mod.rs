//! The link that carries frames between Farscape and the radio. In the browser the page opens the radio itself, over
//! Web Serial (USB) or Web Bluetooth, and passes whole frames in (`Session::page_frame`) and out
//! (`Session::take_outgoing`); `stream` finds the frames in the bytes a USB radio sends.

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};

pub mod stream;

/// A radio the page opened: `transport` is "serial" (USB) or "ble" (Bluetooth), and `name` is what the visitor knows
/// it by.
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

/// What a link reports.
pub enum LinkEvent {
    /// Progress while connecting, or a problem worth knowing about.
    Status(String),
    /// The link is up: frames can be sent.
    Connected,
    Frame(Vec<u8>),
    /// The link has closed, with the reason if it failed.
    Closed(Option<String>),
}

/// How a link reports events.
pub type Notify = Arc<dyn Fn(LinkEvent) + Send + Sync>;

/// An open link: frames sent here wait for the page to write them to the radio.
pub struct Link {
    outgoing: Sender<Vec<u8>>,
    frames: Mutex<Receiver<Vec<u8>>>,
    notify: Notify,
}

impl Link {
    /// The page has already opened the radio, so the link is up as soon as it exists.
    pub fn open(_target: Target, notify: Notify) -> Link {
        let (outgoing, frames) = channel();
        notify(LinkEvent::Connected);
        Link { outgoing, frames: Mutex::new(frames), notify }
    }

    /// A link that goes nowhere, for tests: the frames sent on it come out of the receiver.
    #[cfg(test)]
    pub fn fake() -> (Link, Receiver<Vec<u8>>) {
        let (outgoing, frames) = channel();
        let (_, unused) = channel();
        (Link { outgoing, frames: Mutex::new(unused), notify: Arc::new(|_| {}) }, frames)
    }

    /// Queue a frame for the radio. Frames go in the order they are sent.
    pub fn send(&self, frame: Vec<u8>) {
        let _ = self.outgoing.send(frame);
    }

    /// Frames queued for the page to write to the radio, oldest first.
    pub fn take_outgoing(&self) -> Vec<Vec<u8>> {
        self.frames.lock().unwrap().try_iter().collect()
    }

    /// A whole frame the page read from the radio.
    pub fn received(&self, frame: Vec<u8>) {
        (self.notify)(LinkEvent::Frame(frame));
    }

    /// The page lost the radio (unplugged, out of range, or closed by the visitor).
    pub fn closed(&self, error: Option<String>) {
        (self.notify)(LinkEvent::Closed(error));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets_are_labelled_by_transport() {
        assert_eq!(Target::new("serial", "T-Echo").label(), "USB T-Echo");
        assert_eq!(Target::new("ble", "MeshPod").label(), "BLE MeshPod");
    }

    #[test]
    fn a_page_link_is_up_at_once_and_reports_what_the_page_passes_in() {
        let events = Arc::new(Mutex::new(Vec::new()));
        let seen = events.clone();
        let link = Link::open(Target::new("serial", "x"), Arc::new(move |e| seen.lock().unwrap().push(match e {
            LinkEvent::Connected => "up".to_string(),
            LinkEvent::Frame(f) => format!("frame {f:?}"),
            LinkEvent::Closed(e) => format!("closed {e:?}"),
            LinkEvent::Status(s) => s,
        })));
        link.send(vec![1]);
        link.send(vec![2]);
        assert_eq!(link.take_outgoing(), [vec![1], vec![2]]);
        assert!(link.take_outgoing().is_empty());
        link.received(vec![9]);
        link.closed(Some("unplugged".into()));
        assert_eq!(*events.lock().unwrap(), ["up", "frame [9]", "closed Some(\"unplugged\")"]);
    }
}
