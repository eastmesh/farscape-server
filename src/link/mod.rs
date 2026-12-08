//! Transports to the companion radio. Each native link runs on its own thread and exchanges
//! whole protocol frames with the app through channels. In hosted mode the page opens the radio
//! itself (Web Serial or Web Bluetooth) and passes frames in and out through `Target::Page`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};

#[cfg(not(target_arch = "wasm32"))]
pub mod serial;
#[cfg(not(target_arch = "wasm32"))]
mod tcp;

#[cfg(target_os = "linux")]
mod dbus;
#[cfg(target_os = "linux")]
#[path = "ble_linux.rs"]
pub mod ble;
#[cfg(windows)]
#[path = "ble_windows.rs"]
pub mod ble;
#[cfg(target_os = "macos")]
#[path = "ble_macos.rs"]
pub mod ble;

/// BLE Nordic UART service used by MeshCore companion firmware.
#[cfg_attr(windows, allow(dead_code))]
pub const NUS_SERVICE: &str = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
/// App -> radio (write).
#[cfg_attr(windows, allow(dead_code))]
pub const NUS_RX: &str = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
/// Radio -> app (notify).
#[cfg_attr(windows, allow(dead_code))]
pub const NUS_TX: &str = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    Serial(String),
    Tcp(std::net::SocketAddr),
    Ble { id: String, name: String, pin: u32 },
    /// A radio the page opened itself (hosted mode): `transport` is "serial" or "ble".
    Page { transport: String, name: String },
}

impl Target {
    pub fn label(&self) -> String {
        match self {
            Target::Tcp(addr) => format!("TCP {addr}"),
            Target::Serial(p) => format!("USB {p}"),
            Target::Ble { name, .. } => format!("BLE {name}"),
            Target::Page { transport, name } => format!("{} {name}", if transport == "ble" { "BLE" } else { "USB" }),
        }
    }
}

pub enum LinkEvent {
    Status(String),
    Connected,
    Frame(Vec<u8>),
    Closed(Option<String>),
}

/// Callback used by link threads to deliver events (also wakes the UI).
pub type Notify = Arc<dyn Fn(LinkEvent) + Send + Sync>;

/// Handle to an open link. Dropping it closes the connection.
pub struct Link {
    tx: Sender<Vec<u8>>,
    stop: Arc<AtomicBool>,
    /// For a `Target::Page` link: frames waiting for the page to send to the radio.
    page: Option<Mutex<Receiver<Vec<u8>>>>,
}

impl Link {
    #[cfg(test)]
    pub(crate) fn fake() -> (Link, std::sync::mpsc::Receiver<Vec<u8>>) {
        let (tx, rx) = channel();
        (Link { tx, stop: Arc::new(AtomicBool::new(false)), page: None }, rx)
    }

    pub fn open(target: Target, notify: Notify) -> Link {
        if let Target::Page { .. } = target {
            // The page has already opened the radio: the link is up as soon as it exists.
            let (tx, rx) = channel::<Vec<u8>>();
            notify(LinkEvent::Connected);
            return Link { tx, stop: Arc::new(AtomicBool::new(false)), page: Some(Mutex::new(rx)) };
        }
        Self::open_native(target, notify)
    }

    /// Frames queued for the page to write to the radio (empty for native links).
    pub fn take_outgoing(&self) -> Vec<Vec<u8>> {
        self.page.as_ref().map(|rx| drain(&rx.lock().unwrap())).unwrap_or_default()
    }

    #[cfg(target_arch = "wasm32")]
    fn open_native(target: Target, notify: Notify) -> Link {
        notify(LinkEvent::Closed(Some(format!("{} can only be opened by the page in a browser", target.label()))));
        let (tx, _) = channel();
        Link { tx, stop: Arc::new(AtomicBool::new(true)), page: None }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn open_native(target: Target, notify: Notify) -> Link {
        let (tx, rx) = channel::<Vec<u8>>();
        let stop = Arc::new(AtomicBool::new(false));
        let st = stop.clone();
        std::thread::Builder::new()
            .name("link".into())
            .spawn(move || {
                let res = match &target {
                    Target::Tcp(addr) => tcp::run(*addr, rx, &st, &notify),
                    Target::Serial(path) => serial::run(path, rx, &st, &notify),
                    Target::Ble { id, pin, .. } => ble::run(id, *pin, rx, &st, &notify),
                    Target::Page { .. } => Err("the page's own link has no native transport".into()),
                };
                notify(LinkEvent::Closed(res.err()));
            })
            .expect("spawn link thread");
        Link { tx, stop, page: None }
    }

    pub fn send(&self, frame: Vec<u8>) {
        let _ = self.tx.send(frame);
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// A BLE device found while scanning.
#[derive(Clone, Debug)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub rssi: Option<i16>,
    pub paired: bool,
}

/// Background BLE scan. Results accumulate in `results` until dropped.
#[cfg(not(target_arch = "wasm32"))]
pub struct Scanner {
    pub results: Arc<Mutex<Vec<Found>>>,
    pub error: Arc<Mutex<Option<String>>>,
    stop: Arc<AtomicBool>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Scanner {
    pub fn start(wake: Arc<dyn Fn() + Send + Sync>) -> Scanner {
        let results = Arc::new(Mutex::new(Vec::new()));
        let error = Arc::new(Mutex::new(None));
        let stop = Arc::new(AtomicBool::new(false));
        let (r, e, s) = (results.clone(), error.clone(), stop.clone());
        std::thread::Builder::new()
            .name("ble-scan".into())
            .spawn(move || {
                if let Err(err) = ble::scan(r, &s, wake.clone()) {
                    *e.lock().unwrap() = Some(err);
                    wake();
                }
            })
            .expect("spawn scan thread");
        Scanner { results, error, stop }
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Drop for Scanner {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// Insert or refresh a scan result; returns true if the list changed.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn upsert(list: &Mutex<Vec<Found>>, f: Found) -> bool {
    let mut l = list.lock().unwrap();
    if let Some(e) = l.iter_mut().find(|e| e.id == f.id) {
        let changed = e.name != f.name || e.rssi != f.rssi || e.paired != f.paired;
        if !f.name.is_empty() {
            e.name = f.name;
        }
        e.rssi = f.rssi.or(e.rssi);
        e.paired = f.paired;
        changed
    } else {
        l.push(f);
        true
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn stopped(s: &AtomicBool) -> bool {
    s.load(Ordering::Relaxed)
}

pub(crate) fn drain(rx: &Receiver<Vec<u8>>) -> Vec<Vec<u8>> {
    rx.try_iter().collect()
}

#[cfg(test)]
#[test]
fn tcp_companion_exchanges_framed_messages() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::time::Duration;
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = channel();
    let link = Link::open(Target::Tcp(addr), Arc::new(move |e| { let _ = tx.send(e); }));
    assert!(matches!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), LinkEvent::Connected));
    let (mut peer, _) = listener.accept().unwrap();
    peer.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    link.send(vec![1, 2]);
    let mut bytes = [0; 5];
    peer.read_exact(&mut bytes).unwrap();
    assert_eq!(&bytes, b"<\x02\x00\x01\x02");
    peer.write_all(b">\x02").unwrap();
    peer.write_all(b"\x00\x03\x04>\x01\x00\x05").unwrap();
    for expected in [vec![3, 4], vec![5]] {
        assert!(matches!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), LinkEvent::Frame(f) if f == expected));
    }
    drop(peer);
    assert!(matches!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), LinkEvent::Closed(_)));
}
