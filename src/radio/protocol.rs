//! The MeshCore companion protocol: the frames an app and its companion radio exchange.
//!
//! A frame is one code byte followed by its fields. The app sends [`Request`]s. The radio answers each with one
//! [`Reply`] (the contact list comes as a run of them), and sends a [`Push`] whenever something happens on its own,
//! such as a message arriving. Push codes have the top bit set. The transports carry whole frames: see
//! `transport` for how each one marks where a frame ends.

use super::packet::path_shape;
use super::wire::{Reader, Writer};
use crate::util::hex;

/// The protocol version Farscape speaks, sent with the device query so the radio answers in kind.
const PROTOCOL_VERSION: u8 = 3;
/// How Farscape introduces itself when it starts a session.
const APP_NAME: &str = "Farscape";

/// What kind of node a contact is, as adverts and contact records give it.
pub mod kind {
    pub const COMPANION: u8 = 1;
    pub const REPEATER: u8 = 2;
    pub const ROOM: u8 = 3;
    pub const SENSOR: u8 = 4;

    pub fn name(kind: u8) -> &'static str {
        match kind {
            COMPANION => "Companion",
            REPEATER => "Repeater",
            ROOM => "Room server",
            SENSOR => "Sensor",
            _ => "Unknown",
        }
    }
}

/// What a text message is, as sent and received.
pub mod text {
    pub const PLAIN: u8 = 0;
    /// A command for a repeater's console.
    pub const COMMAND: u8 = 1;
    /// A room server's post, carrying the start of its author's key.
    pub const SIGNED: u8 = 2;
}

/// The longest text the firmware sends, in UTF-8 bytes (`MAX_TEXT_LEN`, ten cipher blocks).
pub const MAX_TEXT_BYTES: usize = 160;
/// Room servers keep this much of a post (`MAX_POST_TEXT_LEN`) and drop the rest without saying.
pub const MAX_ROOM_POST_BYTES: usize = 151;

/// Room left for a channel post's text. The radio sends a post as "<node name>: <text>" and cuts that to
/// `MAX_TEXT_BYTES`, so a longer node name leaves less.
pub fn channel_text_limit(node_name: &str) -> usize {
    MAX_TEXT_BYTES.saturating_sub(node_name.len() + 2)
}

/// Why the radio refused a request.
pub fn error_text(code: u8) -> &'static str {
    match code {
        1 => "unsupported command",
        2 => "not found",
        3 => "table full / busy",
        4 => "bad state",
        5 => "file I/O error",
        6 => "illegal argument",
        _ => "error",
    }
}

mod request_code {
    pub const APP_START: u8 = 1;
    pub const SEND_TEXT: u8 = 2;
    pub const SEND_CHANNEL_TEXT: u8 = 3;
    pub const GET_CONTACTS: u8 = 4;
    pub const GET_DEVICE_TIME: u8 = 5;
    pub const SET_DEVICE_TIME: u8 = 6;
    pub const ADVERTISE: u8 = 7;
    pub const SET_NAME: u8 = 8;
    pub const SAVE_CONTACT: u8 = 9;
    pub const NEXT_MESSAGE: u8 = 10;
    pub const SET_RADIO: u8 = 11;
    pub const SET_TX_POWER: u8 = 12;
    pub const RESET_PATH: u8 = 13;
    pub const SET_LOCATION: u8 = 14;
    pub const REMOVE_CONTACT: u8 = 15;
    pub const IMPORT_CONTACT: u8 = 18;
    pub const REBOOT: u8 = 19;
    pub const GET_BATTERY: u8 = 20;
    pub const SET_TUNING: u8 = 21;
    pub const DEVICE_QUERY: u8 = 22;
    pub const EXPORT_PRIVATE_KEY: u8 = 23;
    pub const IMPORT_PRIVATE_KEY: u8 = 24;
    pub const LOGIN: u8 = 26;
    pub const STATUS_REQUEST: u8 = 27;
    pub const LOGOUT: u8 = 29;
    pub const GET_CONTACT: u8 = 30;
    pub const GET_CHANNEL: u8 = 31;
    pub const SET_CHANNEL: u8 = 32;
    pub const SET_PIN: u8 = 37;
    pub const SET_PREFERENCES: u8 = 38;
    pub const TELEMETRY: u8 = 39;
    pub const GET_CUSTOM_VARS: u8 = 40;
    pub const SET_CUSTOM_VAR: u8 = 41;
    pub const GET_TUNING: u8 = 43;
    pub const BINARY_REQUEST: u8 = 50;
    pub const FACTORY_RESET: u8 = 51;
    pub const SET_AUTO_ADD: u8 = 58;
    pub const GET_AUTO_ADD: u8 = 59;
    pub const GET_REPEAT_FREQUENCIES: u8 = 60;
    pub const SET_PATH_HASH_MODE: u8 = 61;
    pub const SET_SEND_SCOPE: u8 = 54;
    pub const SET_FLOOD_SCOPE: u8 = 63;
    pub const GET_FLOOD_SCOPE: u8 = 64;
    pub const RUN_COMMAND: u8 = 66;
}

mod reply_code {
    pub const OK: u8 = 0;
    pub const ERROR: u8 = 1;
    pub const CONTACTS_START: u8 = 2;
    pub const CONTACT: u8 = 3;
    pub const CONTACTS_END: u8 = 4;
    pub const SELF_INFO: u8 = 5;
    pub const SENT: u8 = 6;
    pub const CONTACT_MESSAGE: u8 = 7;
    pub const CHANNEL_MESSAGE: u8 = 8;
    pub const DEVICE_TIME: u8 = 9;
    pub const NO_MORE_MESSAGES: u8 = 10;
    pub const BATTERY: u8 = 12;
    pub const DEVICE_INFO: u8 = 13;
    pub const PRIVATE_KEY: u8 = 14;
    pub const DISABLED: u8 = 15;
    pub const CONTACT_MESSAGE_V3: u8 = 16;
    pub const CHANNEL_MESSAGE_V3: u8 = 17;
    pub const CHANNEL: u8 = 18;
    pub const CUSTOM_VARS: u8 = 21;
    pub const TUNING: u8 = 23;
    pub const AUTO_ADD: u8 = 25;
    pub const REPEAT_FREQUENCIES: u8 = 26;
    pub const CHANNEL_DATA: u8 = 27;
    pub const FLOOD_SCOPE: u8 = 28;
    pub const COMMAND_OUTPUT: u8 = 29;
}

mod push_code {
    pub const ADVERT: u8 = 0x80;
    pub const PATH_UPDATED: u8 = 0x81;
    pub const DELIVERED: u8 = 0x82;
    pub const MESSAGES_WAITING: u8 = 0x83;
    pub const LOGGED_IN: u8 = 0x85;
    pub const LOGIN_FAILED: u8 = 0x86;
    pub const STATUS_RESPONSE: u8 = 0x87;
    pub const HEARD: u8 = 0x88;
    pub const NEW_NODE: u8 = 0x8A;
    pub const TELEMETRY: u8 = 0x8B;
    pub const BINARY_RESPONSE: u8 = 0x8C;
    pub const CONTACT_DELETED: u8 = 0x8F;
    pub const CONTACTS_FULL: u8 = 0x90;
}

// ---------------------------------------------------------------- what the radio describes

/// The route a contact's messages take: flooded, or along a path of relays each named by the first bytes of its key.
/// Kept exactly as the radio gives it, so writing a contact back never changes its route.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OutPath {
    /// Hop count in the low six bits and bytes per hop, less one, in the top two; 0xFF when there is no route.
    pub len: u8,
    pub bytes: [u8; 64],
}

impl OutPath {
    pub const FLOOD: OutPath = OutPath { len: 0xFF, bytes: [0; 64] };

    /// A route of `hashes`, each relay named by one byte.
    #[cfg(test)]
    pub fn via(hashes: &[u8]) -> OutPath {
        let mut bytes = [0; 64];
        let n = hashes.len().min(63);
        bytes[..n].copy_from_slice(&hashes[..n]);
        OutPath { len: n as u8, bytes }
    }

    pub fn is_known(&self) -> bool {
        self.len != 0xFF
    }

    /// How many relays the route passes through (none for a neighbour); `None` when there is no route.
    pub fn hops(&self) -> Option<usize> {
        self.is_known().then(|| path_shape(self.len).0)
    }

    /// The relays' hashes, as many as the 64 stored bytes hold.
    pub fn hashes(&self) -> &[u8] {
        if !self.is_known() {
            return &[];
        }
        let (hops, size) = path_shape(self.len);
        &self.bytes[..(hops * size).min(64)]
    }

    /// The relay at `hop` along the route, counting from 0 at this end.
    pub fn hop(&self, hop: usize) -> Option<&[u8]> {
        let (_, size) = path_shape(self.len);
        self.hashes().get(hop * size..(hop + 1) * size)
    }

    /// "flood", "direct", or "2 hops: 5a,7c".
    pub fn describe(&self) -> String {
        let Some(hops) = self.hops() else { return "flood".into() };
        if hops == 0 {
            return "direct".into();
        }
        let size = path_shape(self.len).1;
        let relays: Vec<String> = self.hashes().chunks(size).map(hex).collect();
        format!("{hops} hop{}: {}", if hops == 1 { "" } else { "s" }, relays.join(","))
    }
}

/// A node the radio keeps in its contact list, or one it heard advertising.
#[derive(Clone, Debug, PartialEq)]
pub struct Contact {
    pub pubkey: [u8; 32],
    pub kind: u8,
    /// Bit 0 marks a favourite, which the radio keeps when it makes room for new contacts.
    pub flags: u8,
    pub path: OutPath,
    pub name: String,
    /// When the node last advertised, by its own clock.
    pub last_advert: u32,
    pub lat: f64,
    pub lon: f64,
    /// When the radio last changed this record.
    pub lastmod: u32,
}

impl Contact {
    /// A contact known only by key, name and kind, with no route yet.
    pub fn new(pubkey: [u8; 32], kind: u8, name: &str) -> Contact {
        Contact { pubkey, kind, flags: 0, path: OutPath::FLOOD, name: name.into(), last_advert: 0, lat: 0.0, lon: 0.0, lastmod: 0 }
    }

    pub fn is_favourite(&self) -> bool {
        self.flags & 1 != 0
    }

    fn read(r: &mut Reader) -> Option<Contact> {
        Some(Contact {
            pubkey: r.array()?,
            kind: r.u8()?,
            flags: r.u8()?,
            path: OutPath { len: r.u8()?, bytes: r.array()? },
            name: r.fixed_text(32)?,
            last_advert: r.u32()?,
            // Older firmware ends the record here.
            lat: r.degrees().unwrap_or(0.0),
            lon: r.degrees().unwrap_or(0.0),
            lastmod: r.u32().unwrap_or(0),
        })
    }

    fn write(&self, w: Writer) -> Writer {
        w.bytes(&self.pubkey)
            .u8(self.kind)
            .u8(self.flags)
            .u8(self.path.len)
            .bytes(&self.path.bytes)
            .fixed_text(&self.name, 32)
            .u32(self.last_advert)
            .degrees(self.lat)
            .degrees(self.lon)
    }

    /// The contact as one record, for keeping the radio's list on disk.
    pub fn to_record(&self) -> Vec<u8> {
        self.write(Writer::new(0)).done()[1..].to_vec()
    }

    pub fn from_record(record: &[u8]) -> Option<Contact> {
        Contact::read(&mut Reader::new(record))
    }
}

/// The node's own identity and radio settings (SELF_INFO).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct SelfInfo {
    pub kind: u8,
    pub tx_power: i8,
    pub max_tx_power: i8,
    pub pubkey: [u8; 32],
    pub lat: f64,
    pub lon: f64,
    pub multi_acks: u8,
    pub advert_loc_policy: u8,
    pub telemetry_modes: u8,
    pub manual_add_contacts: u8,
    pub freq_khz: u32,
    pub bw_hz: u32,
    pub sf: u8,
    pub cr: u8,
    pub name: String,
}

/// What the device is (DEVICE_INFO). Newer firmware adds fields at the end; older firmware leaves them out.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DeviceInfo {
    /// The protocol version the firmware speaks.
    pub protocol: u8,
    pub max_contacts: u16,
    pub max_channels: u8,
    pub ble_pin: u32,
    pub build_date: String,
    pub model: String,
    pub version: String,
    /// Client repeat mode (protocol 9 and later).
    pub repeat: Option<bool>,
    /// Bytes per hop hash, less one (protocol 10 and later).
    pub path_hash_mode: Option<u8>,
}

/// Where a received message came from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Origin {
    /// A channel, by its slot on the radio.
    Channel(u8),
    /// A contact, by the first six bytes of its key.
    Contact([u8; 6]),
}

/// A message the radio received and kept for us until asked.
#[derive(Clone, Debug, PartialEq)]
pub struct ReceivedMessage {
    pub origin: Origin,
    /// Path length byte of the route it arrived by (0xFF when flooded directly to us).
    pub path_len: u8,
    pub kind: u8,
    /// The sender's clock when it was sent.
    pub timestamp: u32,
    /// For a room server's post: the start of the key of the member who wrote it.
    pub author: Option<[u8; 4]>,
    pub text: String,
    /// Signal-to-noise ratio it was heard at, in dB (protocol 3 and later).
    pub snr: Option<f32>,
}

// ---------------------------------------------------------------- requests

/// Something to ask the radio.
#[derive(Clone, Debug, PartialEq)]
pub enum Request {
    DeviceQuery,
    /// Begin a session: answered with the node's own details.
    AppStart,
    GetBattery,
    GetDeviceTime,
    SetDeviceTime(u32),
    /// The whole contact list.
    GetContacts,
    GetContact([u8; 32]),
    /// Add a contact, or update one the radio has.
    SaveContact(Contact),
    /// Hand the radio a signed advert (a contact card), which it checks and keeps as if heard.
    ImportContact(Vec<u8>),
    RemoveContact([u8; 32]),
    /// Forget a contact's route, so the next message floods.
    ResetPath([u8; 32]),
    GetChannel(u8),
    SetChannel { index: u8, name: String, secret: [u8; 16] },
    /// The next message the radio is keeping for us.
    NextMessage,
    SendText { kind: u8, attempt: u8, timestamp: u32, to: [u8; 32], text: String },
    SendChannelText { index: u8, timestamp: u32, text: String },
    Advertise { flood: bool },
    Login { to: [u8; 32], password: String },
    Logout([u8; 32]),
    /// Ask a repeater (or room server) we are logged in to for its counters: answered with `Sent`, then a
    /// [`Push::StatusResponse`].
    RemoteStatus([u8; 32]),
    /// Ask a node for its sensor readings: answered with `Sent`, then a [`Push::Telemetry`] carrying its key.
    RemoteTelemetry([u8; 32]),
    /// A request of the node's own (its first byte says which): answered with `Sent`, whose code the
    /// [`Push::BinaryResponse`] carries.
    RemoteBinary { to: [u8; 32], data: Vec<u8> },
    SetName(String),
    SetLocation { lat: f64, lon: f64 },
    SetRadio { freq_khz: u32, bw_hz: u32, sf: u8, cr: u8, repeat: Option<bool> },
    SetTxPower(i8),
    SetPreferences { manual_add: u8, telemetry: u8, location_policy: u8, multi_acks: u8 },
    SetPin(u32),
    GetAutoAdd,
    SetAutoAdd { config: u8, max_hops: u8 },
    GetTuning,
    /// Receive delay and airtime factor, each times 1000.
    SetTuning { rx_delay: u32, airtime: u32 },
    GetFloodScope,
    SetFloodScope(Option<(String, [u8; 16])>),
    /// The region the next flood sends go to, until changed. Kept only in the radio's memory, so it can change for
    /// every message without wearing its flash.
    SetSendScope(SendScope),
    GetCustomVars,
    SetCustomVar { name: String, value: String },
    GetRepeatFrequencies,
    SetPathHashMode(u8),
    /// The radio's own sensor readings.
    SelfTelemetry,
    ExportPrivateKey,
    ImportPrivateKey([u8; 64]),
    /// A line for the radio's own console (firmware 1.18 and later).
    RunCommand(String),
    Reboot,
    FactoryReset,
}

/// How the radio answers a request.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Answer {
    /// One reply.
    Reply,
    /// A run of replies: the start of the list, each contact, the end.
    ContactList,
    /// A telemetry push.
    Telemetry,
    /// Nothing: the radio restarts.
    Nothing,
}

impl Request {
    pub fn encode(&self) -> Vec<u8> {
        use request_code as c;
        let key = |code: u8, pk: &[u8; 32]| Writer::new(code).bytes(pk).done();
        match self {
            Request::DeviceQuery => Writer::new(c::DEVICE_QUERY).u8(PROTOCOL_VERSION).done(),
            // App version, six reserved bytes, then the app's name.
            Request::AppStart => Writer::new(c::APP_START).u8(1).bytes(&[0; 6]).text(APP_NAME, 32).done(),
            Request::GetBattery => vec![c::GET_BATTERY],
            Request::GetDeviceTime => vec![c::GET_DEVICE_TIME],
            Request::SetDeviceTime(t) => Writer::new(c::SET_DEVICE_TIME).u32(*t).done(),
            Request::GetContacts => vec![c::GET_CONTACTS],
            Request::GetContact(pk) => key(c::GET_CONTACT, pk),
            Request::SaveContact(contact) => contact.write(Writer::new(c::SAVE_CONTACT)).done(),
            Request::ImportContact(card) => Writer::new(c::IMPORT_CONTACT).bytes(card).done(),
            Request::RemoveContact(pk) => key(c::REMOVE_CONTACT, pk),
            Request::ResetPath(pk) => key(c::RESET_PATH, pk),
            Request::GetChannel(index) => vec![c::GET_CHANNEL, *index],
            Request::SetChannel { index, name, secret } => Writer::new(c::SET_CHANNEL).u8(*index).fixed_text(name, 32).bytes(secret).done(),
            Request::NextMessage => vec![c::NEXT_MESSAGE],
            // Only the first six bytes of the recipient's key are sent.
            Request::SendText { kind, attempt, timestamp, to, text } => {
                Writer::new(c::SEND_TEXT).u8(*kind).u8(*attempt).u32(*timestamp).bytes(&to[..6]).bytes(text.as_bytes()).done()
            }
            Request::SendChannelText { index, timestamp, text } => {
                Writer::new(c::SEND_CHANNEL_TEXT).u8(text::PLAIN).u8(*index).u32(*timestamp).bytes(text.as_bytes()).done()
            }
            Request::Advertise { flood } => vec![c::ADVERTISE, u8::from(*flood)],
            Request::Login { to, password } => Writer::new(c::LOGIN).bytes(to).bytes(password.as_bytes()).done(),
            Request::Logout(pk) => key(c::LOGOUT, pk),
            Request::RemoteStatus(pk) => key(c::STATUS_REQUEST, pk),
            // Three reserved bytes, then the key: without one it would be the radio's own readings.
            Request::RemoteTelemetry(pk) => Writer::new(c::TELEMETRY).bytes(&[0; 3]).bytes(pk).done(),
            Request::RemoteBinary { to, data } => Writer::new(c::BINARY_REQUEST).bytes(to).bytes(data).done(),
            Request::SetName(name) => Writer::new(c::SET_NAME).text(name, 31).done(),
            Request::SetLocation { lat, lon } => Writer::new(c::SET_LOCATION).degrees(*lat).degrees(*lon).done(),
            Request::SetRadio { freq_khz, bw_hz, sf, cr, repeat } => {
                let w = Writer::new(c::SET_RADIO).u32(*freq_khz).u32(*bw_hz).u8(*sf).u8(*cr);
                match repeat {
                    Some(on) => w.u8(u8::from(*on)).done(),
                    None => w.done(),
                }
            }
            Request::SetTxPower(dbm) => vec![c::SET_TX_POWER, *dbm as u8],
            Request::SetPreferences { manual_add, telemetry, location_policy, multi_acks } => {
                vec![c::SET_PREFERENCES, *manual_add, *telemetry, *location_policy, *multi_acks]
            }
            Request::SetPin(pin) => Writer::new(c::SET_PIN).u32(*pin).done(),
            Request::GetAutoAdd => vec![c::GET_AUTO_ADD],
            Request::SetAutoAdd { config, max_hops } => vec![c::SET_AUTO_ADD, *config, *max_hops],
            Request::GetTuning => vec![c::GET_TUNING],
            Request::SetTuning { rx_delay, airtime } => Writer::new(c::SET_TUNING).u32(*rx_delay).u32(*airtime).done(),
            Request::GetFloodScope => vec![c::GET_FLOOD_SCOPE],
            Request::SetSendScope(SendScope::Default) => vec![c::SET_SEND_SCOPE, 0],
            Request::SetSendScope(SendScope::Region(key)) => Writer::new(c::SET_SEND_SCOPE).u8(0).bytes(key).done(),
            Request::SetSendScope(SendScope::Everywhere) => vec![c::SET_SEND_SCOPE, 1],
            // No name clears the scope.
            Request::SetFloodScope(None) => vec![c::SET_FLOOD_SCOPE],
            Request::SetFloodScope(Some((name, key))) => Writer::new(c::SET_FLOOD_SCOPE).fixed_text(name, 31).bytes(key).done(),
            Request::GetCustomVars => vec![c::GET_CUSTOM_VARS],
            Request::SetCustomVar { name, value } => Writer::new(c::SET_CUSTOM_VAR).bytes(format!("{name}:{value}").as_bytes()).done(),
            Request::GetRepeatFrequencies => vec![c::GET_REPEAT_FREQUENCIES],
            // A reserved byte comes before the mode.
            Request::SetPathHashMode(mode) => vec![c::SET_PATH_HASH_MODE, 0, *mode],
            // Three reserved bytes and no key: the radio's own readings.
            Request::SelfTelemetry => vec![c::TELEMETRY, 0, 0, 0],
            Request::ExportPrivateKey => vec![c::EXPORT_PRIVATE_KEY],
            Request::ImportPrivateKey(k) => Writer::new(c::IMPORT_PRIVATE_KEY).bytes(k).done(),
            Request::RunCommand(line) => Writer::new(c::RUN_COMMAND).bytes(line.as_bytes()).done(),
            // These two carry a word, so a stray byte can't restart or erase the radio.
            Request::Reboot => Writer::new(c::REBOOT).bytes(b"reboot").done(),
            Request::FactoryReset => Writer::new(c::FACTORY_RESET).bytes(b"reset").done(),
        }
    }

    /// What the request does, for messages. Unlike its `Debug` form it never shows a password or a key.
    pub fn name(&self) -> &'static str {
        match self {
            Request::DeviceQuery => "Device query",
            Request::AppStart => "Node details",
            Request::GetBattery => "Battery",
            Request::GetDeviceTime => "Clock",
            Request::SetDeviceTime(_) => "Clock sync",
            Request::GetContacts => "Contact list",
            Request::GetContact(_) => "Contact",
            Request::SaveContact(_) => "Saving a contact",
            Request::ImportContact(_) => "Importing a contact",
            Request::RemoveContact(_) => "Removing a contact",
            Request::ResetPath(_) => "Route reset",
            Request::GetChannel(_) => "Channel",
            Request::SetChannel { .. } => "Saving a channel",
            Request::NextMessage => "Message fetch",
            Request::SendText { .. } => "Message",
            Request::SendChannelText { .. } => "Channel message",
            Request::Advertise { .. } => "Advert",
            Request::Login { .. } => "Login",
            Request::Logout(_) => "Logout",
            Request::RemoteStatus(_) => "Status request",
            Request::RemoteTelemetry(_) => "Sensor readings request",
            Request::RemoteBinary { .. } => "Request",
            Request::SetName(_) => "Name",
            Request::SetLocation { .. } => "Location",
            Request::SetRadio { .. } => "Radio parameters",
            Request::SetTxPower(_) => "Transmit power",
            Request::SetPreferences { .. } => "Preferences",
            Request::SetPin(_) => "BLE PIN",
            Request::GetAutoAdd | Request::SetAutoAdd { .. } => "Contact auto-add settings",
            Request::GetTuning | Request::SetTuning { .. } => "Tuning",
            Request::GetFloodScope | Request::SetFloodScope(_) | Request::SetSendScope(_) => "Region",
            Request::GetCustomVars | Request::SetCustomVar { .. } => "Sensor settings",
            Request::GetRepeatFrequencies => "Repeat frequencies",
            Request::SetPathHashMode(_) => "Path hash size",
            Request::SelfTelemetry => "Sensor readings",
            Request::ExportPrivateKey => "Private key export",
            Request::ImportPrivateKey(_) => "Private key import",
            Request::RunCommand(_) => "Command",
            Request::Reboot => "Reboot",
            Request::FactoryReset => "Factory reset",
        }
    }

    pub fn answer(&self) -> Answer {
        match self {
            Request::GetContacts => Answer::ContactList,
            Request::SelfTelemetry => Answer::Telemetry,
            Request::Reboot | Request::FactoryReset => Answer::Nothing,
            _ => Answer::Reply,
        }
    }

    /// Whether `reply` can be this request's answer. Channel replies name their slot, so one for another slot is a
    /// late answer to an earlier request.
    pub fn accepts(&self, reply: &Reply) -> bool {
        match (self, reply) {
            (Request::GetChannel(asked), Reply::Channel { index, .. }) => asked == index,
            (_, Reply::Channel { .. }) => false,
            _ => true,
        }
    }
}

// ---------------------------------------------------------------- replies and pushes

/// The radio's answer to a request.
#[derive(Clone, Debug, PartialEq)]
pub enum Reply {
    Ok,
    Error(u8),
    /// The firmware was built without this feature.
    Disabled,
    /// The contact list begins, with how many contacts the radio says follow.
    ContactsStart(Option<u32>),
    Contact(Contact),
    ContactsEnd,
    SelfInfo(SelfInfo),
    /// A message left the radio. `ack` is the code its delivery confirmation will carry (0 for none), and
    /// `timeout_ms` how long the radio expects that to take.
    Sent { flood: bool, ack: u32, timeout_ms: u32 },
    Message(ReceivedMessage),
    /// Binary data on a channel, which Farscape doesn't show.
    ChannelData,
    NoMoreMessages,
    Battery { millivolts: u16, used_kb: u32, total_kb: u32 },
    DeviceInfo(DeviceInfo),
    Channel { index: u8, name: String, secret: [u8; 16] },
    DeviceTime(u32),
    PrivateKey(Vec<u8>),
    CustomVars(Vec<(String, String)>),
    Tuning { rx_delay: u32, airtime: u32 },
    AutoAdd { config: u8, max_hops: u8 },
    RepeatFrequencies(Vec<(u32, u32)>),
    /// The default flood scope (region), if one is set: its name and key.
    FloodScope(Option<(String, [u8; 16])>),
    CommandOutput(String),
    Unknown(u8),
}

/// Where the radio sends flood messages for now (see [`Request::SetSendScope`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SendScope {
    /// The radio's default region, if it has one.
    Default,
    /// A region, by its key (see `util::region_key`). Repeaters outside the region don't pass the message on.
    Region([u8; 16]),
    /// No region at all, whatever the radio's default (protocol 12 and later).
    Everywhere,
}

/// Something the radio reports on its own.
#[derive(Clone, Debug, PartialEq)]
pub enum Push {
    /// A contact's advert updated its record.
    Advert([u8; 32]),
    /// A contact's route changed.
    PathUpdated([u8; 32]),
    /// A direct message was confirmed delivered: the code from its `Sent` reply, and the round trip.
    Delivered { ack: u32, round_trip_ms: u32 },
    /// Messages are waiting to be fetched.
    MessagesWaiting,
    /// Logged in to a repeater or room server. `role` is its access list's role for us (0 guest, 1 read-only,
    /// 2 read-write, 3 admin); firmware before access lists leaves it out.
    LoggedIn { prefix: [u8; 6], admin: bool, role: Option<u8> },
    LoginFailed { prefix: [u8; 6] },
    /// A repeater's or room server's counters, from the node whose key starts with `prefix`.
    StatusResponse { prefix: [u8; 6], data: Vec<u8> },
    /// The answer to a [`Request::RemoteBinary`], with the code its `Sent` reply gave.
    BinaryResponse { tag: u32, data: Vec<u8> },
    /// A packet the radio heard over the air, and its signal-to-noise ratio in dB.
    Heard { snr: f32, packet: Vec<u8> },
    /// A node advertising that the radio had not listed before; whether it saved the node depends on its settings.
    NewNode(Contact),
    /// Sensor readings (Cayenne LPP) from the node whose key starts with `prefix`.
    Telemetry { prefix: [u8; 6], data: Vec<u8> },
    /// The radio removed a contact by itself, usually to make room for a new one.
    ContactDeleted([u8; 32]),
    ContactsFull,
    Other(u8),
}

/// A frame from the radio.
#[derive(Clone, Debug, PartialEq)]
pub enum Incoming {
    Reply(Reply),
    Push(Push),
}

/// Read a frame from the radio; `None` if it is cut short.
pub fn decode(frame: &[u8]) -> Option<Incoming> {
    let (&code, body) = frame.split_first()?;
    let mut r = Reader::new(body);
    Some(if code & 0x80 != 0 { Incoming::Push(decode_push(code, &mut r)?) } else { Incoming::Reply(decode_reply(code, &mut r)?) })
}

fn decode_reply(code: u8, r: &mut Reader) -> Option<Reply> {
    use reply_code as c;
    Some(match code {
        c::OK => Reply::Ok,
        c::ERROR => Reply::Error(r.u8().unwrap_or(0)),
        c::DISABLED => Reply::Disabled,
        c::CONTACTS_START => Reply::ContactsStart(r.u32()),
        c::CONTACT => Reply::Contact(Contact::read(r)?),
        c::CONTACTS_END => Reply::ContactsEnd,
        c::SELF_INFO => Reply::SelfInfo(SelfInfo {
            kind: r.u8()?,
            tx_power: r.i8()?,
            max_tx_power: r.i8()?,
            pubkey: r.array()?,
            lat: r.degrees()?,
            lon: r.degrees()?,
            multi_acks: r.u8()?,
            advert_loc_policy: r.u8()?,
            telemetry_modes: r.u8()?,
            manual_add_contacts: r.u8()?,
            freq_khz: r.u32()?,
            bw_hz: r.u32()?,
            sf: r.u8()?,
            cr: r.u8()?,
            name: r.rest_text(),
        }),
        c::SENT => Reply::Sent { flood: r.u8()? == 1, ack: r.u32()?, timeout_ms: r.u32()? },
        c::CONTACT_MESSAGE | c::CHANNEL_MESSAGE | c::CONTACT_MESSAGE_V3 | c::CHANNEL_MESSAGE_V3 => {
            let v3 = matches!(code, c::CONTACT_MESSAGE_V3 | c::CHANNEL_MESSAGE_V3);
            // Version 3 adds the signal-to-noise ratio (in quarter dB) and two reserved bytes.
            let snr = if v3 {
                let snr = f32::from(r.i8()?) / 4.0;
                r.take(2)?;
                Some(snr)
            } else {
                None
            };
            let origin = if matches!(code, c::CHANNEL_MESSAGE | c::CHANNEL_MESSAGE_V3) { Origin::Channel(r.u8()?) } else { Origin::Contact(r.array()?) };
            let path_len = r.u8()?;
            let kind = r.u8()?;
            let timestamp = r.u32()?;
            let author = match origin {
                Origin::Contact(_) if kind == text::SIGNED => Some(r.array()?),
                _ => None,
            };
            Reply::Message(ReceivedMessage { origin, path_len, kind, timestamp, author, text: r.rest_text(), snr })
        }
        c::CHANNEL_DATA => Reply::ChannelData,
        c::NO_MORE_MESSAGES => Reply::NoMoreMessages,
        c::BATTERY => Reply::Battery { millivolts: r.u16()?, used_kb: r.u32().unwrap_or(0), total_kb: r.u32().unwrap_or(0) },
        c::DEVICE_INFO => Reply::DeviceInfo(DeviceInfo {
            protocol: r.u8()?,
            // Sent halved, to fit a byte.
            max_contacts: r.u8().map_or(0, |n| u16::from(n) * 2),
            max_channels: r.u8().unwrap_or(0),
            ble_pin: r.u32().unwrap_or(0),
            build_date: r.fixed_text(12).unwrap_or_default(),
            model: r.fixed_text(40).unwrap_or_default(),
            version: r.fixed_text(20).unwrap_or_default(),
            repeat: r.u8().map(|on| on != 0),
            path_hash_mode: r.u8(),
        }),
        c::CHANNEL => Reply::Channel { index: r.u8()?, name: r.fixed_text(32)?, secret: r.array()? },
        c::DEVICE_TIME => Reply::DeviceTime(r.u32()?),
        c::PRIVATE_KEY => Reply::PrivateKey(r.rest().to_vec()),
        // "name:value" pairs, separated by commas.
        c::CUSTOM_VARS => Reply::CustomVars(
            r.rest_text()
                .split(',')
                .filter_map(|pair| pair.split_once(':'))
                .map(|(name, value)| (name.trim().to_owned(), value.trim().to_owned()))
                .filter(|(name, _)| !name.is_empty())
                .collect(),
        ),
        c::TUNING => Reply::Tuning { rx_delay: r.u32()?, airtime: r.u32()? },
        c::AUTO_ADD => Reply::AutoAdd { config: r.u8()?, max_hops: r.u8().unwrap_or(0) },
        c::REPEAT_FREQUENCIES => Reply::RepeatFrequencies(std::iter::from_fn(|| Some((r.u32()?, r.u32()?))).collect()),
        // An empty answer means no scope is set.
        c::FLOOD_SCOPE => Reply::FloodScope(match (r.fixed_text(31), r.array()) {
            (Some(name), Some(key)) if !name.is_empty() => Some((name, key)),
            _ => None,
        }),
        c::COMMAND_OUTPUT => Reply::CommandOutput(r.rest_text()),
        other => Reply::Unknown(other),
    })
}

fn decode_push(code: u8, r: &mut Reader) -> Option<Push> {
    use push_code as c;
    Some(match code {
        c::ADVERT => Push::Advert(r.array()?),
        c::PATH_UPDATED => Push::PathUpdated(r.array()?),
        c::DELIVERED => Push::Delivered { ack: r.u32()?, round_trip_ms: r.u32().unwrap_or(0) },
        c::MESSAGES_WAITING => Push::MessagesWaiting,
        // The first byte says whether we are an admin; newer firmware adds the server's clock, then our role.
        c::LOGGED_IN => {
            let permissions = r.u8()?;
            let prefix = r.array()?;
            let role = r.u32().and_then(|_| r.u8()).map(|acl| acl & 3);
            Push::LoggedIn { admin: permissions & 1 != 0, prefix, role }
        }
        c::LOGIN_FAILED => {
            r.u8()?;
            Push::LoginFailed { prefix: r.array()? }
        }
        c::STATUS_RESPONSE => {
            r.u8()?;
            Push::StatusResponse { prefix: r.array()?, data: r.rest().to_vec() }
        }
        c::BINARY_RESPONSE => {
            r.u8()?;
            Push::BinaryResponse { tag: r.u32()?, data: r.rest().to_vec() }
        }
        // Signal-to-noise ratio in quarter dB, then an RSSI byte Farscape doesn't use, then the packet.
        c::HEARD => {
            let snr = f32::from(r.i8()?) / 4.0;
            r.u8();
            Push::Heard { snr, packet: r.rest().to_vec() }
        }
        c::NEW_NODE => Push::NewNode(Contact::read(r)?),
        c::TELEMETRY => {
            r.u8()?;
            Push::Telemetry { prefix: r.array()?, data: r.rest().to_vec() }
        }
        c::CONTACT_DELETED => Push::ContactDeleted(r.array()?),
        c::CONTACTS_FULL => Push::ContactsFull,
        other => Push::Other(other),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A contact record as the radio sends one (`code` CONTACT or NEW_NODE), with a one-byte-per-hop `path`, or
    /// flood when it is empty.
    pub(crate) fn contact_frame(code: u8, pubkey: [u8; 32], kind: u8, name: &str, path: &[u8]) -> Vec<u8> {
        let mut c = Contact::new(pubkey, kind, name);
        c.last_advert = 1000;
        c.lastmod = 1000;
        if !path.is_empty() {
            c.path = OutPath::via(path);
        }
        let mut f = c.write(Writer::new(code)).done();
        f.extend(1000u32.to_le_bytes());
        f
    }

    fn reply(frame: &[u8]) -> Reply {
        match decode(frame) {
            Some(Incoming::Reply(r)) => r,
            other => panic!("not a reply: {other:?}"),
        }
    }

    fn push(frame: &[u8]) -> Push {
        match decode(frame) {
            Some(Incoming::Push(p)) => p,
            other => panic!("not a push: {other:?}"),
        }
    }

    #[test]
    fn requests_encode_as_the_firmware_reads_them() {
        let key = [7u8; 32];
        assert_eq!(Request::DeviceQuery.encode(), [22, 3]);
        assert_eq!(Request::AppStart.encode(), [&[1u8, 1, 0, 0, 0, 0, 0, 0][..], b"Farscape"].concat());
        assert_eq!(Request::RemoveContact(key).encode(), [&[15u8][..], &key].concat());
        assert_eq!(Request::GetChannel(3).encode(), [31, 3]);
        let send = Request::SendText { kind: text::COMMAND, attempt: 2, timestamp: 0x01020304, to: key, text: "hi".into() }.encode();
        assert_eq!(send, [2, 1, 2, 4, 3, 2, 1, 7, 7, 7, 7, 7, 7, b'h', b'i']);
        let post = Request::SendChannelText { index: 1, timestamp: 5, text: "yo".into() }.encode();
        assert_eq!(post, [3, 0, 1, 5, 0, 0, 0, b'y', b'o']);
        let channel = Request::SetChannel { index: 2, name: "#test".into(), secret: [9; 16] }.encode();
        assert_eq!((channel.len(), &channel[..7], &channel[34..]), (50, &[32, 2, b'#', b't', b'e', b's', b't'][..], &[9u8; 16][..]));
        assert_eq!(Request::SetName("x".repeat(40)).encode().len(), 1 + 31);
        assert_eq!(Request::SetRadio { freq_khz: 869525, bw_hz: 250000, sf: 11, cr: 5, repeat: None }.encode().len(), 11);
        assert_eq!(Request::SetRadio { freq_khz: 869525, bw_hz: 250000, sf: 11, cr: 5, repeat: Some(true) }.encode()[11], 1);
        assert_eq!(Request::SetFloodScope(None).encode(), [63]);
        assert_eq!(Request::SetSendScope(SendScope::Default).encode(), [54, 0]);
        assert_eq!(Request::SetSendScope(SendScope::Everywhere).encode(), [54, 1]);
        let region = Request::SetSendScope(SendScope::Region([7; 16])).encode();
        assert_eq!((&region[..2], &region[2..]), (&[54u8, 0][..], &[7u8; 16][..]));
        assert_eq!(Request::SetFloodScope(Some(("north".into(), [4; 16]))).encode().len(), 1 + 31 + 16);
        assert_eq!(Request::SetPathHashMode(1).encode(), [61, 0, 1]);
        assert_eq!(Request::SelfTelemetry.encode(), [39, 0, 0, 0]);
        assert_eq!(Request::Reboot.encode(), b"\x13reboot");
        assert_eq!(Request::SetCustomVar { name: "gps".into(), value: "1".into() }.encode(), b"\x29gps:1");
        assert_eq!(Request::SetTxPower(-3).encode(), [12, 0xFD]);
        assert_eq!(Request::SetLocation { lat: 51.5, lon: -0.12 }.encode()[1..], [&51_500_000i32.to_le_bytes()[..], &(-120_000i32).to_le_bytes()].concat()[..]);
        assert_eq!(Request::RemoteStatus(key).encode(), [&[27u8][..], &key].concat());
        assert_eq!(Request::RemoteTelemetry(key).encode(), [&[39u8, 0, 0, 0][..], &key].concat());
        assert_eq!(Request::RemoteBinary { to: key, data: vec![7] }.encode(), [&[50u8][..], &key, &[7]].concat());
        for remote in [Request::RemoteStatus(key), Request::RemoteTelemetry(key), Request::RemoteBinary { to: key, data: vec![7] }] {
            assert_eq!(remote.answer(), Answer::Reply, "{remote:?} is answered with Sent; its result comes as a push");
        }
    }

    #[test]
    fn each_request_says_how_it_is_answered() {
        assert_eq!(Request::GetContacts.answer(), Answer::ContactList);
        assert_eq!(Request::SelfTelemetry.answer(), Answer::Telemetry);
        assert_eq!(Request::Reboot.answer(), Answer::Nothing);
        assert_eq!(Request::GetBattery.answer(), Answer::Reply);
        let slot = |index| Reply::Channel { index, name: String::new(), secret: [0; 16] };
        assert!(Request::GetChannel(1).accepts(&slot(1)));
        assert!(!Request::GetChannel(1).accepts(&slot(0)), "a late answer for another slot");
        assert!(!Request::NextMessage.accepts(&slot(0)));
        assert!(Request::GetChannel(1).accepts(&Reply::Error(2)));
    }

    #[test]
    fn contacts_are_read_and_written_the_same_way() {
        let frame = contact_frame(3, [7; 32], kind::REPEATER, "Rptr", &[0xAB, 0xCD]);
        let Reply::Contact(c) = reply(&frame) else { panic!() };
        assert_eq!((c.name.as_str(), c.kind, c.path.hashes(), c.path.hops(), c.path.describe()), ("Rptr", kind::REPEATER, &[0xAB, 0xCD][..], Some(2), "2 hops: ab,cd".into()));
        assert_eq!(Request::SaveContact(c.clone()).encode()[1..], frame[1..frame.len() - 4], "the same record, without the last-changed time");
        assert_eq!(Contact::from_record(&c.to_record()), Some(Contact { lastmod: 0, ..c }));
        assert!(Contact::from_record(&[1, 2, 3]).is_none());
        // Older firmware stops after the advert time.
        let Reply::Contact(old) = reply(&frame[..1 + 32 + 3 + 64 + 32 + 4]) else { panic!() };
        assert_eq!((old.lat, old.lastmod), (0.0, 0));
    }

    #[test]
    fn routes_are_described_and_never_read_past_the_stored_path() {
        assert_eq!(OutPath::FLOOD.describe(), "flood");
        assert_eq!(OutPath::via(&[]).describe(), "direct");
        assert_eq!(OutPath::via(&[0x5A]).describe(), "1 hop: 5a");
        // 20 hops of four-byte hashes claims 80 bytes; only 64 are stored.
        let long = OutPath { len: (3 << 6) | 20, bytes: [0x11; 64] };
        assert_eq!((long.hops(), long.hashes().len()), (Some(20), 64));
        assert_eq!(long.hop(15), Some(&[0x11; 4][..]));
        assert_eq!(long.hop(16), None);
    }

    #[test]
    fn device_and_node_details() {
        let mut d = vec![13, 10, 175, 40];
        d.extend(123456u32.to_le_bytes());
        d.extend(b"1 Nov 2026\0\0");
        d.extend(format!("{:\0<40}", "T-Echo").as_bytes());
        d.extend(format!("{:\0<20}", "v1.18.0").as_bytes());
        d.extend([1, 2]);
        let Reply::DeviceInfo(info) = reply(&d) else { panic!() };
        assert_eq!((info.protocol, info.max_contacts, info.max_channels, info.ble_pin), (10, 350, 40, 123456));
        assert_eq!((info.model.as_str(), info.version.as_str(), info.repeat, info.path_hash_mode), ("T-Echo", "v1.18.0", Some(true), Some(2)));
        let Reply::DeviceInfo(old) = reply(&d[..d.len() - 2]) else { panic!() };
        assert_eq!((old.repeat, old.path_hash_mode), (None, None));

        let mut s = vec![5, 1, 20, 22];
        s.extend([0xA0; 32]);
        s.extend(51_507_400i32.to_le_bytes());
        s.extend((-127_800i32).to_le_bytes());
        s.extend([1, 1, 0, 0]);
        s.extend(869525u32.to_le_bytes());
        s.extend(250000u32.to_le_bytes());
        s.extend([11, 5]);
        s.extend(b"Desk Node\0");
        let Reply::SelfInfo(me) = reply(&s) else { panic!() };
        assert_eq!((me.name.as_str(), me.tx_power, me.freq_khz, me.sf, me.multi_acks), ("Desk Node", 20, 869525, 11, 1));
        assert!((me.lat - 51.5074).abs() < 1e-9);
        assert_eq!(decode(&s[..20]), None, "cut short");
    }

    #[test]
    fn messages_of_every_version() {
        let mut f = vec![17, 0xF8, 0, 0, 2, 3, 0];
        f.extend(1000u32.to_le_bytes());
        f.extend(b"Bob: hi");
        let Reply::Message(m) = reply(&f) else { panic!() };
        assert_eq!((m.origin, m.snr, m.timestamp, m.text.as_str()), (Origin::Channel(2), Some(-2.0), 1000, "Bob: hi"));

        let mut f = vec![16, 20, 0, 0, 1, 2, 3, 4, 5, 6, 0xFF, text::SIGNED];
        f.extend(7u32.to_le_bytes());
        f.extend([9, 9, 9, 9]);
        f.extend(b"room post\0\0");
        let Reply::Message(m) = reply(&f) else { panic!() };
        assert_eq!((m.origin, m.author, m.text.as_str(), m.snr), (Origin::Contact([1, 2, 3, 4, 5, 6]), Some([9; 4]), "room post", Some(5.0)));

        let mut f = vec![7, 1, 2, 3, 4, 5, 6, 0, text::PLAIN];
        f.extend(7u32.to_le_bytes());
        f.extend(b"legacy");
        let Reply::Message(m) = reply(&f) else { panic!() };
        assert_eq!((m.snr, m.path_len, m.text.as_str()), (None, 0, "legacy"));
    }

    #[test]
    fn settings_replies() {
        assert_eq!(reply(&[25, 7, 3]), Reply::AutoAdd { config: 7, max_hops: 3 });
        assert_eq!(reply(&[1, 2]), Reply::Error(2));
        assert_eq!(reply(&[28]), Reply::FloodScope(None));
        let mut scope = vec![28];
        scope.extend(format!("{:\0<31}", "north").as_bytes());
        scope.extend([4; 16]);
        assert_eq!(reply(&scope), Reply::FloodScope(Some(("north".into(), [4; 16]))));
        assert_eq!(reply(b"\x15gps:0, gps_interval:900,bad"), Reply::CustomVars(vec![("gps".into(), "0".into()), ("gps_interval".into(), "900".into())]));
        let mut freqs = vec![26];
        for v in [433000u32, 433000, 869495, 869495, 1] { freqs.extend(v.to_le_bytes()); }
        assert_eq!(reply(&freqs), Reply::RepeatFrequencies(vec![(433000, 433000), (869495, 869495)]));
        assert_eq!(reply(&[12, 0xAC, 0x0F]), Reply::Battery { millivolts: 4012, used_kb: 0, total_kb: 0 });
        assert_eq!(reply(&[2]), Reply::ContactsStart(None));
        assert_eq!(reply(&[2, 3, 0, 0, 0]), Reply::ContactsStart(Some(3)));
        assert_eq!(reply(&[6, 1, 4, 3, 2, 1, 0xC4, 9, 0, 0]), Reply::Sent { flood: true, ack: 0x01020304, timeout_ms: 2500 });
        assert_eq!(reply(&[99]), Reply::Unknown(99));
    }

    #[test]
    fn pushes() {
        assert_eq!(push(&[0x83]), Push::MessagesWaiting);
        assert_eq!(push(&[0x82, 4, 3, 2, 1, 0x98, 5, 0, 0]), Push::Delivered { ack: 0x01020304, round_trip_ms: 1432 });
        assert_eq!(push(&[0x85, 1, 1, 2, 3, 4, 5, 6]), Push::LoggedIn { prefix: [1, 2, 3, 4, 5, 6], admin: true, role: None });
        assert_eq!(push(&[0x85, 0, 1, 2, 3, 4, 5, 6, 9, 9, 9, 9, 0x80, 2]), Push::LoggedIn { prefix: [1, 2, 3, 4, 5, 6], admin: false, role: Some(0) });
        assert_eq!(push(&[0x85, 1, 1, 2, 3, 4, 5, 6, 9, 9, 9, 9, 3, 2]), Push::LoggedIn { prefix: [1, 2, 3, 4, 5, 6], admin: true, role: Some(3) });
        assert_eq!(push(&[0x87, 0, 1, 2, 3, 4, 5, 6, 0x68, 0x10]), Push::StatusResponse { prefix: [1, 2, 3, 4, 5, 6], data: vec![0x68, 0x10] });
        assert_eq!(push(&[0x8C, 0, 4, 3, 2, 1, b'v', b'1']), Push::BinaryResponse { tag: 0x01020304, data: b"v1".to_vec() });
        assert_eq!(push(&[0x86, 0, 1, 2, 3, 4, 5, 6]), Push::LoginFailed { prefix: [1, 2, 3, 4, 5, 6] });
        assert_eq!(push(&[0x88, 24, 0xB0, 0x15, 2]), Push::Heard { snr: 6.0, packet: vec![0x15, 2] });
        assert_eq!(push(&[0x8B, 0, 1, 2, 3, 4, 5, 6, 1, 116]), Push::Telemetry { prefix: [1, 2, 3, 4, 5, 6], data: vec![1, 116] });
        assert_eq!(push(&[0x90]), Push::ContactsFull);
        assert_eq!(push(&[0x8E, 1]), Push::Other(0x8E));
        assert_eq!(decode(&[0x8C, 0, 4, 3]), None, "a code cut short");
        let Push::NewNode(c) = push(&contact_frame(0x8A, [3; 32], kind::ROOM, "Hut", &[])) else { panic!() };
        assert_eq!((c.name.as_str(), c.path.is_known()), ("Hut", false));
        assert_eq!(decode(&[0x80, 1, 2]), None, "a key cut short");
        assert_eq!(decode(&[]), None);
    }

    #[test]
    fn text_limits_follow_the_firmware() {
        assert_eq!(channel_text_limit("Alice"), 153);
        assert_eq!(channel_text_limit("Desk Node"), 149);
        assert_eq!(channel_text_limit("Bob 🚲"), 160 - 8 - 2);
        assert_eq!(channel_text_limit(&"x".repeat(31)), 127);
    }
}
