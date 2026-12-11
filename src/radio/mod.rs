//! Everything that talks to a MeshCore companion radio: the links that carry its frames (USB serial, TCP and
//! Bluetooth LE), the companion protocol spoken over them, and the session that pairs each request with its answer.
//! None of it knows about conversations or the web page; `app` builds those on top.

pub mod packet;
pub mod protocol;
pub mod session;
pub mod telemetry;
pub mod transport;
pub(crate) mod wire;

pub use protocol::{kind, text, Contact, DeviceInfo, Push, Reply, Request, SelfInfo};
