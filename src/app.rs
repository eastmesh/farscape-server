//! Application state and protocol logic (independent of the GUI).

use crate::link::{Link, LinkEvent, Notify, Target};
use crate::proto::{self, Contact, DeviceInfo, Frame, SelfInfo};
use crate::store::{Settings, Store};
use crate::util::{self, hex, now};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use crate::clock::Instant;
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum ChatKey {
    Channel([u8; 16]),
    Contact([u8; 32]),
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Status {
    Received,
    Pending,
    Sent,
    Delivered(u32),
    Failed,
}

#[derive(Clone, Debug)]
pub struct Message {
    pub id: u64,
    pub out: bool,
    /// Sender's timestamp (unix seconds).
    pub ts: u32,
    /// Local receive/send time.
    pub recv: u64,
    pub author: String,
    pub text: String,
    pub status: Status,
    pub txt_type: u8,
    pub snr: Option<f32>,
    pub path_len: u8,
    pub ack: u32,
    pub attempt: u8,
    pub deadline: Option<Instant>,
    /// Relays heard re-transmitting this (outgoing) message: (relay hash, SNR).
    /// An empty hash means the relay could not be identified.
    pub repeats: Vec<(Vec<u8>, f32)>,
}

#[derive(Default)]
pub struct Chat {
    pub msgs: Vec<Message>,
    pub unread: u32,
}

impl Chat {
}

#[derive(Clone, Debug)]
pub struct Channel {
    pub idx: u8,
    pub name: String,
    pub secret: [u8; 16],
}

/// Per-contact state for repeaters / room servers / sensors.
#[derive(Default)]
pub struct Remote {
    pub logged_in: Option<bool>,
    pub busy: Option<&'static str>,
    login_deadline: Option<Instant>,
    pub login_error: Option<String>,
    pub status: Vec<(String, String)>,
    pub status_at: u64,
    pub telemetry: Vec<(String, String)>,
    pub telemetry_at: u64,
    pub discovery: Option<String>,
}

impl Remote {
    fn expire_login(&mut self, now: Instant) {
        if self.login_deadline.is_some_and(|deadline| now >= deadline) {
            self.login_deadline = None;
            self.busy = None;
            self.login_error = Some("No reply from the room server. Check reachability and try again.".into());
        }
    }
}

#[derive(PartialEq, Clone, Debug)]
pub enum Conn {
    Disconnected,
    Connecting(String),
    Connected,
}

/// What a queued command's reply means to us.
#[derive(Debug)]
enum Expect {
    Quiet,
    Label(String),
    DeviceInfo,
    SelfInfo,
    Contacts,
    OneContact,
    /// A node in a new-advert push: whether the radio saved it decides contact or heard-only.
    HeardAdvert(Box<Contact>),
    Channel(u8),
    ChannelWrite(u8, String),
    Sync,
    Batt,
    Dm(ChatKey, u64),
    ChannelMsg(ChatKey, u64),
    Login([u8; 32]),
    Reload(String),
    /// A contact removal: its key, to drop it from the list once the radio confirms, and its name.
    ContactRemoved([u8; 32], String),
    DeviceRefresh,
    AutoAdd,
    Tuning,
    Scope,
    CustomVars,
    RepeatFreqs,
    DeviceTime,
    PrivateKey,
    SelfTelemetry,
    Cli,
}

struct Cmd {
    frame: Vec<u8>,
    expect: Expect,
}

const CMD_TIMEOUT: Duration = Duration::from_secs(12);
const MAX_ATTEMPTS: u8 = 3;

pub struct App {
    // link
    link: Option<Link>,
    link_gen: u64,
    events: Receiver<(u64, LinkEvent)>,
    events_tx: std::sync::mpsc::Sender<(u64, LinkEvent)>,
    wake: Arc<dyn Fn() + Send + Sync>,
    pub conn: Conn,
    pub target: Option<Target>,
    /// When the current link came up (Unix seconds), and why the last one closed, for the Connection page.
    pub connected_since: Option<u64>,
    pub last_error: Option<String>,
    queue: VecDeque<Cmd>,
    inflight: Option<(Expect, Instant)>,
    syncing: bool,
    last_poll: Instant,
    last_channel_retry: Instant,

    // device model
    pub device: Option<DeviceInfo>,
    pub me: Option<SelfInfo>,
    pub batt: Option<(u16, u32, u32)>,
    pub contacts: Vec<Contact>,
    /// The contact list changed since it was last written to the radio's contact cache.
    contacts_dirty: bool,
    pub channels: Vec<Channel>,
    channel_cache_identity: Option<[u8; 32]>,
    confirmed_channels: HashSet<u8>,
    pub chats: HashMap<ChatKey, Chat>,
    pub remotes: HashMap<[u8; 32], Remote>,
    store: Option<Store>,
    next_id: u64,
    awaiting_ack: Vec<(ChatKey, u64)>,

    // optional device settings (None = not reported by this firmware)
    pub autoadd: Option<(u8, u8)>,
    pub tuning: Option<(u32, u32)>,
    pub default_scope: Option<Option<(String, [u8; 16])>>,
    pub custom_vars: Vec<(String, String)>,
    pub repeat_freqs: Vec<(u32, u32)>,
    /// (radio clock, local clock) when last read.
    pub device_clock: Option<(u32, u64)>,
    pub self_telemetry: Vec<(String, String)>,
    pub private_key: Option<Vec<u8>>,
    pub cli_log: VecDeque<String>,
    /// Nodes heard advertising that the radio did not add as contacts.
    pub discovered: Vec<Contact>,
    /// A full contact list arriving from the radio; it replaces `contacts` once complete, so contacts the radio no
    /// longer has disappear.
    contact_stream: Option<Vec<Contact>>,
    /// Set when a message arrives; the UI clears it after alerting the user.
    pub attention: bool,

    // log + notices
    /// Recent diagnostic notes (most recent last).
    pub log: VecDeque<String>,
    pub toasts: VecDeque<(String, Instant)>,
    pub settings: Settings,
    /// Contacts whose direct messages are dropped.
    pub blocked_keys: Vec<[u8; 32]>,
    /// Sender names whose channel / room-server posts are dropped.
    pub blocked_names: Vec<String>,
    pub selected: Option<ChatKey>,
}

impl App {
    pub fn new(wake: Arc<dyn Fn() + Send + Sync>) -> App {
        let mut app = App::build(wake);
        app.blocked_keys = app
            .settings
            .get("blocked_keys")
            .unwrap_or("")
            .split(',')
            .filter_map(|h| util::unhex(h)?.try_into().ok())
            .collect();
        app.blocked_names = app.settings.get("blocked_names").unwrap_or("").split('\n').filter(|n| !n.is_empty()).map(str::to_string).collect();
        app
    }

    fn build(wake: Arc<dyn Fn() + Send + Sync>) -> App {
        let (events_tx, events) = channel();
        App {
            link: None,
            link_gen: 0,
            events,
            events_tx,
            wake,
            conn: Conn::Disconnected,
            target: None,
            connected_since: None,
            last_error: None,
            queue: VecDeque::new(),
            inflight: None,
            syncing: false,
            last_poll: Instant::now(),
            last_channel_retry: Instant::now(),
            device: None,
            me: None,
            batt: None,
            contacts: Vec::new(),
            contacts_dirty: false,
            channels: Vec::new(),
            channel_cache_identity: None,
            confirmed_channels: HashSet::new(),
            chats: HashMap::new(),
            remotes: HashMap::new(),
            store: None,
            next_id: 1,
            awaiting_ack: Vec::new(),
            autoadd: None,
            tuning: None,
            default_scope: None,
            custom_vars: Vec::new(),
            repeat_freqs: Vec::new(),
            device_clock: None,
            self_telemetry: Vec::new(),
            private_key: None,
            cli_log: VecDeque::new(),
            discovered: Vec::new(),
            contact_stream: None,
            attention: false,
            log: VecDeque::new(),
            toasts: VecDeque::new(),
            settings: Settings::load(),
            blocked_keys: Vec::new(),
            blocked_names: Vec::new(),
            selected: None,
        }
    }

    // ------------------------------------------------------------ connection

    pub fn connect(&mut self, t: Target) {
        self.disconnect();
        self.link_gen += 1;
        let gen = self.link_gen;
        let tx = self.events_tx.clone();
        let wake = self.wake.clone();
        let notify: Notify = Arc::new(move |e| {
            let _ = tx.send((gen, e));
            wake();
        });
        self.note(format!("Connecting to {}", t.label()));
        self.conn = Conn::Connecting("Starting…".into());
        self.link = Some(Link::open(t.clone(), notify));
        self.target = Some(t);
    }

    pub fn disconnect(&mut self) {
        self.link_gen = self.link_gen.wrapping_add(1);
        if self.link.take().is_some() {
            self.note("Disconnected".into());
        }
        self.conn = Conn::Disconnected;
        self.connected_since = None;
        self.channel_cache_identity = None;
        self.confirmed_channels.clear();
        self.abandon_commands();
        self.remotes.clear();
    }

    /// Drop queued and in-flight commands. Messages that never reached the radio
    /// are marked failed rather than left "Sending…" forever.
    fn abandon_commands(&mut self) {
        let dropped: Vec<Expect> = self.queue.drain(..).map(|c| c.expect).chain(self.inflight.take().map(|(e, _)| e)).collect();
        self.syncing = false;
        for e in dropped {
            if let Expect::Dm(key, id) | Expect::ChannelMsg(key, id) = e {
                self.set_status(key, id, Status::Failed);
            }
        }
    }

    // ------------------------------------------------------------ a radio the page opened (hosted mode)

    /// Frames waiting for the page to write to the radio.
    pub fn take_outgoing(&self) -> Vec<Vec<u8>> {
        self.link.as_ref().map(Link::take_outgoing).unwrap_or_default()
    }

    /// A whole frame the page read from the radio; handled on the next `tick`.
    pub fn page_frame(&mut self, frame: Vec<u8>) {
        if matches!(self.target, Some(Target::Page { .. })) && self.link.is_some() {
            let _ = self.events_tx.send((self.link_gen, LinkEvent::Frame(frame)));
        }
    }

    /// The page lost the radio (unplugged, out of range, or closed by the visitor).
    pub fn page_closed(&mut self, error: Option<String>) {
        if matches!(self.target, Some(Target::Page { .. })) && self.link.is_some() {
            let _ = self.events_tx.send((self.link_gen, LinkEvent::Closed(error)));
        }
    }

    pub fn connected(&self) -> bool {
        self.conn == Conn::Connected
    }

    fn on_connected(&mut self) {
        self.conn = Conn::Connected;
        self.connected_since = Some(now());
        self.last_error = None;
        self.note("Link up, querying device".into());
        // Contacts stay listed through a reconnect; the radio's list replaces them once it has arrived in full.
        self.channels.clear();
        self.channel_cache_identity = None;
        self.confirmed_channels.clear();
        self.device = None;
        self.last_channel_retry = Instant::now();
        self.push(proto::device_query(), Expect::DeviceInfo);
        self.push(proto::app_start(), Expect::SelfInfo);
        self.push(proto::set_time(now() as u32), Expect::Quiet);
        self.push(proto::simple(proto::CMD_GET_BATT_AND_STORAGE), Expect::Batt);
        self.push(proto::get_contacts(0), Expect::Contacts);
        // channels are requested once DEVICE_INFO tells us how many there are
    }

    // ------------------------------------------------------------ command queue

    fn push(&mut self, frame: Vec<u8>, expect: Expect) {
        if self.link.is_some() {
            self.queue.push_back(Cmd { frame, expect });
        }
    }

    fn missing_channel_slots(&self) -> Vec<u8> {
        self.device.as_ref().map(|d| (0..d.max_channels.max(1)).filter(|i| !self.confirmed_channels.contains(i)).collect()).unwrap_or_default()
    }

    pub fn channel_sync_ready(&self) -> bool {
        self.channel_cache_identity.is_some() && self.device.as_ref().is_some_and(|d| (0..d.max_channels.max(1)).all(|i| self.confirmed_channels.contains(&i)))
    }

    fn next_command(queue: &mut VecDeque<Cmd>, login_pending: bool, channel_sync_ready: bool) -> Option<Cmd> {
        let index = queue.iter().position(|cmd| (channel_sync_ready || !matches!(cmd.expect, Expect::Sync)) && (!login_pending || !matches!(cmd.frame.first(),
            Some(&(proto::CMD_SEND_LOGIN | proto::CMD_SEND_STATUS_REQ |
                proto::CMD_SEND_PATH_DISCOVERY_REQ | proto::CMD_SEND_TELEMETRY_REQ | proto::CMD_SEND_BINARY_REQ)))))?;
        queue.remove(index)
    }

    fn pump(&mut self) {
        if !self.connected() {
            return;
        }
        if let Some((_, t)) = &self.inflight {
            if t.elapsed() < CMD_TIMEOUT {
                return;
            }
            // Clear the stale command so the timeout is handled (and logged) once.
            if let Some((e, _)) = self.inflight.take() {
                // Replies do not carry request IDs: any timed-out command can
                // otherwise be mistaken for a later channel or sync response.
                self.note(format!("No reply to command ({e:?}); reconnecting before retry"));
                self.on_timeout(e);
                self.disconnect();
                return;
            }
        }
        let login_pending = self.remotes.values().any(|r| r.login_deadline.is_some());
        let channel_sync_ready = self.channel_sync_ready();
        if let Some(c) = Self::next_command(&mut self.queue, login_pending, channel_sync_ready) {
            if let Expect::ChannelMsg(ChatKey::Channel(secret), id) = &c.expect {
                if !self.channel_confirmed(secret) || !c.frame.get(2).is_some_and(|idx| self.channels.iter().any(|ch| ch.idx == *idx && ch.secret == *secret && self.confirmed_channels.contains(idx))) {
                    self.set_status(ChatKey::Channel(*secret), *id, Status::Failed);
                    self.note("Channel changed before queued message could be sent".into());
                    return;
                }
            }
            if let Expect::ChannelWrite(idx, _) = &c.expect {
                self.confirmed_channels.remove(idx);
            }
            if let Some(l) = &self.link {
                l.send(c.frame);
            }
            // Every queued command gets exactly one reply (or a contact stream).
            self.inflight = Some((c.expect, Instant::now()));
        }
    }

    /// Called every UI frame: process link events, timers and the queue.
    pub fn tick(&mut self) {
        self.save_contact_cache();
        while let Ok((gen, ev)) = self.events.try_recv() {
            if gen != self.link_gen {
                continue;
            }
            match ev {
                LinkEvent::Status(s) => {
                    if let Conn::Connecting(_) = self.conn {
                        self.conn = Conn::Connecting(s.clone());
                    }
                    self.note(s);
                }
                LinkEvent::Connected => self.on_connected(),
                LinkEvent::Frame(f) => self.on_frame(&f),
                LinkEvent::Closed(err) => {
                    self.link_gen = self.link_gen.wrapping_add(1);
                    self.link = None;
                    self.conn = Conn::Disconnected;
                    self.connected_since = None;
                    self.channel_cache_identity = None;
                    self.confirmed_channels.clear();
                    self.abandon_commands();
                    self.last_error = err.clone();
                    match err {
                        Some(e) => {
                            self.note(format!("Connection closed: {e}"));
                            self.toast(format!("Connection lost: {e}"));
                        }
                        None => self.note("Connection closed".into()),
                    }
                }
            }
        }
        self.check_acks();
        for r in self.remotes.values_mut() { r.expire_login(Instant::now()); }
        if self.connected() && self.last_poll.elapsed() > Duration::from_secs(60) {
            self.last_poll = Instant::now();
            self.push(proto::simple(proto::CMD_GET_BATT_AND_STORAGE), Expect::Batt);
            if !self.syncing {
                self.syncing = true;
                self.push(proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), Expect::Sync);
            }
        }
        if self.connected() && !self.channel_sync_ready() && self.last_channel_retry.elapsed() >= Duration::from_secs(10)
            && self.inflight.is_none() && self.queue.iter().all(|c| matches!(c.expect, Expect::Sync)) {
            self.last_channel_retry = Instant::now();
            if self.device.is_none() { self.push(proto::device_query(), Expect::DeviceInfo); }
            if self.channel_cache_identity.is_none() { self.push(proto::app_start(), Expect::SelfInfo); }
            for idx in self.missing_channel_slots() { self.push(proto::get_channel(idx), Expect::Channel(idx)); }
            self.note("Channel verification incomplete; retrying before fetching queued messages".into());
        }
        self.pump();
        while self.toasts.front().map(|t| t.1.elapsed() > Duration::from_secs(6)).unwrap_or(false) {
            self.toasts.pop_front();
        }
    }

    // ------------------------------------------------------------ incoming frames

    fn on_frame(&mut self, f: &[u8]) {
        let Some(&code) = f.first() else { return };
        let Some(frame) = proto::parse(f) else {
            self.note(format!("Malformed frame code {code}: {}", hex(f)));
            return;
        };
        if Frame::is_push(code) {
            if let (Frame::Telemetry { prefix, data }, Some((Expect::SelfTelemetry, _))) = (&frame, &self.inflight) {
                if self.me.as_ref().map(|m| m.pubkey.starts_with(prefix)).unwrap_or(false) {
                    self.self_telemetry = proto::decode_lpp(data);
                    self.inflight = None;
                    return;
                }
            }
            self.on_push(frame);
            return;
        }
        if let Frame::ChannelInfo { idx, .. } = &frame {
            if !matches!(&self.inflight, Some((Expect::Channel(expected), _)) if expected == idx) {
                self.note(format!("Ignoring late or mismatched channel response for slot {idx}"));
                return;
            }
        }
        // Contact streaming does not complete the in-flight command until END.
        if let (Frame::Contact(c), Some((Expect::Contacts, t))) = (&frame, &mut self.inflight) {
            *t = Instant::now();
            let c = c.clone();
            match &mut self.contact_stream {
                Some(list) => list.push(c),
                None => self.upsert_contact(c),
            }
            return;
        }
        if let (Frame::ContactsStart, Some((Expect::Contacts, _))) = (&frame, &self.inflight) {
            self.contact_stream = Some(Vec::new());
            return;
        }
        let expect = self.inflight.take().map(|e| e.0).unwrap_or(Expect::Quiet);
        self.on_reply(expect, frame);
    }

    fn on_reply(&mut self, expect: Expect, frame: Frame) {
        if let Frame::Err(code) = frame {
            self.on_error(expect, code);
            return;
        }
        if let Frame::Disabled = frame {
            // Release whatever was waiting on this reply, as for an error, so it is not stuck.
            match expect {
                Expect::HeardAdvert(c) => { self.heard_not_added(*c); return; }
                Expect::Sync => self.syncing = false,
                Expect::Dm(key, id) | Expect::ChannelMsg(key, id) => self.set_status(key, id, Status::Failed),
                Expect::Login(pk) => {
                    let remote = self.remote(pk);
                    remote.busy = None;
                    remote.login_deadline = None;
                    remote.login_error = Some("Room login is disabled in the radio firmware.".into());
                }
                _ => {}
            }
            self.toast("That feature is disabled in the radio firmware".into());
            return;
        }
        match (expect, frame) {
            (Expect::DeviceInfo, Frame::DeviceInfo(d)) => {
                self.note(format!("Device: {} {} ({}), protocol v{}", d.model, d.version, d.build_date, d.fw_ver));
                for i in 0..d.max_channels.max(1) {
                    self.push(proto::get_channel(i), Expect::Channel(i));
                }
                // Optional settings; older firmware answers "unsupported", which is ignored.
                self.push(proto::simple(proto::CMD_GET_AUTOADD_CONFIG), Expect::AutoAdd);
                self.push(proto::simple(proto::CMD_GET_TUNING_PARAMS), Expect::Tuning);
                self.push(proto::simple(proto::CMD_GET_DEFAULT_FLOOD_SCOPE), Expect::Scope);
                self.push(proto::simple(proto::CMD_GET_CUSTOM_VARS), Expect::CustomVars);
                if d.repeat.is_some() {
                    self.push(proto::simple(proto::CMD_GET_ALLOWED_REPEAT_FREQ), Expect::RepeatFreqs);
                }
                self.push(proto::simple(proto::CMD_GET_DEVICE_TIME), Expect::DeviceTime);
                // Messages are synced after channels are known so they can be attributed.
                self.syncing = true;
                self.push(proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), Expect::Sync);
                self.device = Some(d);
            }
            (Expect::SelfInfo, Frame::SelfInfo(s)) => {
                if self.channel_cache_identity != Some(s.pubkey) {
                    self.confirmed_channels.clear();
                    self.channels = crate::store::load_channels(&s.pubkey);
                    self.channel_cache_identity = Some(s.pubkey);
                }
                if self.me.as_ref().map(|m| m.pubkey) != Some(s.pubkey) {
                    // Another radio (or the first since starting): list the contacts it had last time until its own
                    // list arrives.
                    self.contacts = crate::store::load_contacts(&s.pubkey);
                    self.contacts_dirty = false;
                    let (store, hist, next) = Store::open(&s.pubkey);
                    self.store = Some(store);
                    self.chats = hist.into_iter().map(|(k, msgs)| (k, Chat { msgs, unread: 0 })).collect();
                    self.next_id = next;
                    self.selected = None;
                }
                self.me = Some(s);
            }
            (Expect::Reload(label), Frame::Ok) => {
                self.toast(format!("{label}: saved"));
                self.push(proto::app_start(), Expect::SelfInfo);
            }
            (Expect::Label(l), Frame::Ok) | (Expect::ChannelWrite(_, l), Frame::Ok) => self.toast(format!("{l}: done")),
            (Expect::ContactRemoved(pk, name), Frame::Ok) => {
                self.contacts.retain(|c| c.pubkey != pk);
                self.contacts_dirty = true;
                self.toast(format!("{name} removed from the radio"));
            }
            (Expect::Contacts, Frame::EndOfContacts) => {
                if let Some(list) = self.contact_stream.take() {
                    self.discovered.retain(|d| !list.iter().any(|c| c.pubkey == d.pubkey));
                    let dropped: Vec<_> = self.contacts.iter().filter(|c| !list.iter().any(|n| n.pubkey == c.pubkey)).map(|c| (c.pubkey, c.name.clone())).collect();
                    self.remember_dropped_names(dropped);
                    self.contacts = list;
                    self.contacts_dirty = true;
                }
                self.note(format!("{} contacts loaded", self.contacts.len()));
            }
            (Expect::OneContact, Frame::Contact(c)) => self.upsert_contact(c),
            (Expect::HeardAdvert(heard), Frame::Contact(c)) => {
                if c.pubkey == heard.pubkey {
                    if self.contact(&c.pubkey).is_none() { self.note(format!("Added {} ({}) from its advert", c.name, proto::type_name(c.kind))); }
                    self.upsert_contact(c);
                } else { self.heard_not_added(*heard); }
            }
            (Expect::Channel(i), Frame::ChannelInfo { idx, name, secret }) => {
                if i != idx { self.note(format!("Ignoring mismatched channel response: expected {i}, received {idx}")); return; }
                self.confirmed_channels.insert(idx);
                self.channels.retain(|c| c.idx != idx);
                if !name.is_empty() || secret != [0; 16] {
                    self.channels.push(Channel { idx, name, secret });
                    self.channels.sort_by_key(|c| c.idx);
                }
                if let Some(identity) = self.channel_cache_identity {
                    if let Err(err) = crate::store::save_channels(&identity, &self.channels) {
                        self.note(format!("Could not save channel cache: {err}"));
                    }
                }
            }
            (Expect::Sync, Frame::Msg(m)) => {
                self.on_message(m);
                self.push(proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), Expect::Sync);
            }
            (Expect::Sync, Frame::ChannelData) => {
                self.push(proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), Expect::Sync);
            }
            (Expect::Sync, Frame::NoMoreMessages) => self.syncing = false,
            (Expect::Batt, Frame::Batt { mv, used_kb, total_kb }) => self.batt = Some((mv, used_kb, total_kb)),
            (Expect::Dm(key, id), Frame::Sent { flood, tag, timeout_ms }) => {
                let wait = Duration::from_millis((timeout_ms as u64).max(4000) * 3 / 2);
                let mut track = false;
                if let Some(m) = self.msg_mut(key, id) {
                    m.ack = tag;
                    m.status = Status::Sent;
                    if tag != 0 {
                        m.deadline = Some(Instant::now() + wait);
                        track = true;
                    }
                }
                if track && !self.awaiting_ack.contains(&(key, id)) {
                    self.awaiting_ack.push((key, id));
                }
                if flood {
                    self.note("Message sent by flood routing".into());
                }
            }
            (Expect::ChannelMsg(key, id), Frame::Ok) => self.set_status(key, id, Status::Sent),
            (Expect::Login(pk), Frame::Sent { timeout_ms, .. }) => {
                let remote = self.remote(pk);
                remote.busy = Some("Logging in…");
                remote.login_deadline = Some(Instant::now() + Duration::from_millis(u64::from(timeout_ms).max(5_000) + 2_000));
            }
            (Expect::DeviceRefresh, Frame::DeviceInfo(d)) => self.device = Some(d),
            (Expect::AutoAdd, Frame::AutoAdd { config, max_hops }) => self.autoadd = Some((config, max_hops)),
            (Expect::Tuning, Frame::Tuning { rx_delay, airtime }) => self.tuning = Some((rx_delay, airtime)),
            (Expect::Scope, Frame::DefaultScope(sc)) => self.default_scope = Some(sc),
            (Expect::CustomVars, Frame::CustomVars(text)) => {
                self.custom_vars = text
                    .split(',')
                    .filter_map(|kv| kv.split_once(':'))
                    .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
                    .filter(|(k, _)| !k.is_empty())
                    .collect();
            }
            (Expect::RepeatFreqs, Frame::RepeatFreqs(v)) => self.repeat_freqs = v,
            (Expect::DeviceTime, Frame::CurrTime(t)) => self.device_clock = Some((t, now())),
            (Expect::PrivateKey, Frame::PrivateKey(k)) => self.private_key = Some(k),
            (Expect::Cli, Frame::CliReply(t)) => {
                for line in t.lines() {
                    self.cli_log.push_back(line.to_string());
                }
                while self.cli_log.len() > 500 {
                    self.cli_log.pop_front();
                }
            }
            (Expect::Quiet, _) => {}
            (e, f) => self.note(format!("Unexpected reply {f:?} for {e:?}")),
        }
    }

    fn on_timeout(&mut self, expect: Expect) {
        match expect {
            Expect::Sync => self.syncing = false,
            Expect::Login(pk) => {
                let remote = self.remote(pk);
                remote.busy = None;
                remote.login_error = Some("Companion did not acknowledge the login command.".into());
            }
            Expect::Dm(key, id) | Expect::ChannelMsg(key, id) => self.set_status(key, id, Status::Failed),
            _ => {}
        }
    }

    fn on_error(&mut self, expect: Expect, code: u8) {
        let why = proto::err_text(code);
        match expect {
            Expect::Quiet => {}
            // Not on the radio (or firmware without the look-up): heard, not added.
            Expect::HeardAdvert(c) => self.heard_not_added(*c),
            Expect::Sync => self.syncing = false,
            Expect::Channel(_) => {}
            Expect::Dm(key, id) | Expect::ChannelMsg(key, id) => {
                self.set_status(key, id, Status::Failed);
                self.toast(format!("Send failed: {why}"));
            }
            // Optional settings and look-ups: older firmware simply doesn't support them.
            Expect::AutoAdd | Expect::Tuning | Expect::Scope | Expect::CustomVars | Expect::RepeatFreqs | Expect::DeviceTime | Expect::OneContact | Expect::DeviceRefresh => {}
            Expect::Cli => self.toast(format!("Command failed: {why} (the local console needs firmware v1.18 or later)")),
            Expect::Login(pk) => {
                let remote = self.remote(pk);
                remote.busy = None;
                remote.login_deadline = None;
                remote.login_error = Some(format!("Companion could not start login: {why}"));
            }
            e => {
                let label = match e {
                    Expect::Label(l) | Expect::Reload(l) => l,
                    Expect::ContactRemoved(_, name) => format!("Removing {name}"),
                    e => format!("{e:?}"),
                };
                self.toast(format!("{label}: {why}"));
            }
        }
    }

    fn on_push(&mut self, f: Frame) {
        match f {
            Frame::MsgWaiting => {
                if !self.syncing {
                    self.syncing = true;
                    self.push(proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), Expect::Sync);
                }
            }
            Frame::SendConfirmed { ack, rtt_ms } => {
                if let Some(pos) = self.awaiting_ack.iter().position(|(k, id)| self.msg_ref(*k, *id).map(|m| m.ack == ack).unwrap_or(false)) {
                    let (k, id) = self.awaiting_ack.remove(pos);
                    self.set_status(k, id, Status::Delivered(rtt_ms));
                }
            }
            // An advert from a node new to the radio. The radio sends this both when it has just saved the node as a
            // contact (auto-add) and when its settings kept it from saving it (manual add, a type it doesn't
            // auto-add, the hop limit or a full list), so ask it which: a saved node joins the contacts, others are
            // listed as heard. Firmware without the look-up answers with an error, which also means heard.
            Frame::NewAdvert(c) => {
                let pk = c.pubkey;
                if self.contact(&pk).is_some() {
                    self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pk), Expect::OneContact);
                } else {
                    self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pk), Expect::HeardAdvert(Box::new(c)));
                }
            }
            // A contact was added or updated on the radio: fetch its current details.
            Frame::Advert(pk) | Frame::PathUpdated(pk) => {
                self.discovered.retain(|d| d.pubkey != pk);
                self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pk), Expect::OneContact);
            }
            Frame::ContactDeleted(pk) => {
                let dropped: Vec<_> = self.contacts.iter().filter(|c| c.pubkey == pk).map(|c| (c.pubkey, c.name.clone())).collect();
                self.remember_dropped_names(dropped);
                self.contacts.retain(|c| c.pubkey != pk); self.contacts_dirty = true;
            }
            Frame::ContactsFull => self.toast("The radio's contact list is full".into()),
            Frame::LoginSuccess { admin, prefix } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let r = self.remote(pk);
                    r.logged_in = Some(admin);
                    r.login_deadline = None;
                    r.login_error = None;
                    r.busy = None;
                    let name = self.name_of(&pk);
                    self.toast(format!("Logged in to {name}{}", if admin { " (admin)" } else { "" }));
                }
            }
            Frame::LoginFail { prefix } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let r = self.remote(pk);
                    r.logged_in = None;
                    r.login_deadline = None;
                    r.login_error = Some("Room server rejected login. Check the room password.".into());
                    r.busy = None;
                    self.toast("Login failed – wrong password?".into());
                }
            }
            Frame::StatusResponse { prefix, data } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let r = self.remote(pk);
                    r.status = proto::decode_status(&data);
                    r.status_at = now();
                    r.busy = None;
                }
            }
            Frame::Telemetry { prefix, data } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let r = self.remote(pk);
                    r.telemetry = proto::decode_lpp(&data);
                    r.telemetry_at = now();
                    r.busy = None;
                }
            }
            Frame::PathDiscovery { prefix, out_path, in_path } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let fmt = |p: &[u8]| if p.is_empty() { "direct".to_string() } else { p.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" → ") };
                    let r = self.remote(pk);
                    r.discovery = Some(format!("Outbound: {}\nReturn: {}", fmt(&out_path), fmt(&in_path)));
                    r.busy = None;
                    self.push(proto::with_key(30, &pk), Expect::OneContact);
                }
            }
            Frame::LogRx { snr, raw, .. } => self.match_repeat(&raw, snr),
            Frame::Other(c) => self.note(format!("Unhandled push 0x{c:02x}")),
            _ => {}
        }
    }

    fn on_message(&mut self, m: proto::RxMsg) {
        let (key, author) = if let Some(idx) = m.channel {
            if !self.confirmed_channels.contains(&idx) {
                self.note(format!("Message on unconfirmed channel {idx}; channel could not be verified"));
                return;
            }
            let Some(ch) = self.channels.iter().find(|c| c.idx == idx) else {
                self.note(format!("Message on unknown channel {idx}: {}", m.text));
                return;
            };
            (ChatKey::Channel(ch.secret), String::new())
        } else {
            let pk = match self.contact_by_prefix(&m.prefix) {
                Some(c) => c.pubkey,
                // A companion the radio dropped keeps its conversation under its full key; a new message from it goes
                // there rather than starting a second conversation under the six bytes the radio reports.
                None => self.chats.keys().find_map(|k| match k {
                    ChatKey::Contact(pk) if pk.starts_with(&m.prefix) && pk[6..].iter().any(|&b| b != 0) => Some(*pk),
                    _ => None,
                }).unwrap_or_else(|| {
                    let mut pk = [0u8; 32];
                    pk[..6].copy_from_slice(&m.prefix);
                    pk
                }),
            };
            let author = match m.author {
                Some(a) if self.me.as_ref().map(|me| me.pubkey[..4] == a).unwrap_or(false) => "me".to_string(),
                Some(a) => self.contacts.iter().find(|c| c.pubkey[..4] == a).map(|c| c.name.clone()).unwrap_or_else(|| hex(&a)),
                None => String::new(),
            };
            (ChatKey::Contact(pk), author)
        };
        let (author, text) = if m.channel.is_some() {
            match m.text.split_once(": ") {
                Some((a, t)) if a.len() <= 32 => (a.to_string(), t.to_string()),
                _ => (String::new(), m.text.clone()),
            }
        } else {
            (author, m.text.clone())
        };
        if let ChatKey::Contact(pk) = key {
            if self.blocked_keys.contains(&pk) {
                self.note(format!("Dropped message from blocked contact {}", self.name_of(&pk)));
                return;
            }
        }
        if !author.is_empty() && self.blocked_names.contains(&author) {
            self.note(format!("Dropped message from blocked sender {author}"));
            return;
        }
        // Duplicate suppression (the same message can arrive via several paths).
        if let Some(chat) = self.chats.get(&key) {
            if chat.msgs.iter().rev().take(50).any(|x| !x.out && x.ts == m.timestamp && x.text == text && x.author == author) {
                return;
            }
        }
        let msg = Message {
            id: self.next_id,
            out: false,
            ts: m.timestamp,
            recv: now(),
            author,
            text,
            status: Status::Received,
            txt_type: m.txt_type,
            snr: m.snr,
            path_len: m.path_len,
            ack: 0,
            attempt: 0,
            deadline: None,
            repeats: Vec::new(),
        };
        self.next_id += 1;
        if let Some(s) = &mut self.store {
            s.add(&key, &msg);
        }
        let chat = self.chats.entry(key).or_default();
        chat.msgs.push(msg);
        if self.selected != Some(key) {
            chat.unread += 1;
        }
        self.attention = true;
    }

    // ------------------------------------------------------------ delivery tracking

    fn check_acks(&mut self) {
        let nowi = Instant::now();
        let mut i = 0;
        while i < self.awaiting_ack.len() {
            let (key, id) = self.awaiting_ack[i];
            let Some(m) = self.msg_ref(key, id) else {
                self.awaiting_ack.remove(i);
                continue;
            };
            if m.status != Status::Sent || m.deadline.map(|d| d > nowi).unwrap_or(true) {
                if m.status != Status::Sent {
                    self.awaiting_ack.remove(i);
                } else {
                    i += 1;
                }
                continue;
            }
            let (attempt, ts, txt_type, text) = (m.attempt + 1, m.ts, m.txt_type, m.text.clone());
            self.awaiting_ack.remove(i);
            let ChatKey::Contact(pk) = key else { continue };
            if attempt >= MAX_ATTEMPTS || !self.connected() {
                self.set_status(key, id, Status::Failed);
                continue;
            }
            if let Some(m) = self.msg_mut(key, id) {
                m.attempt = attempt;
                m.status = Status::Pending;
                m.deadline = None;
            }
            if attempt == MAX_ATTEMPTS - 1 {
                // Final attempt: forget the (apparently broken) route so the radio floods.
                self.push(proto::with_key(proto::CMD_RESET_PATH, &pk), Expect::Quiet);
            }
            // Resend as the same kind of text (a repeater's CLI command stays one).
            self.push(proto::send_txt(txt_type, attempt, ts, &pk, &text), Expect::Dm(key, id));
        }
    }

    // ------------------------------------------------------------ user actions

    pub fn channel_confirmed(&self, secret: &[u8; 16]) -> bool {
        self.channels.iter().any(|c| &c.secret == secret && self.confirmed_channels.contains(&c.idx))
    }

    pub fn send_text(&mut self, key: ChatKey, text: &str) {
        let text = text.trim();
        if text.is_empty() || !self.connected() {
            return;
        }
        let ts = now() as u32;
        let (frame, txt_type) = match key {
            ChatKey::Channel(secret) => {
                if !self.channel_confirmed(&secret) { return; }
                let Some(ch) = self.channels.iter().find(|c| c.secret == secret && self.confirmed_channels.contains(&c.idx)) else { return };
                (proto::send_channel_txt(ch.idx, ts, text), proto::TXT_PLAIN)
            }
            ChatKey::Contact(pk) => {
                let t = if self.contact(&pk).map(|c| c.kind == proto::ADV_REPEATER).unwrap_or(false) { proto::TXT_CLI_DATA } else { proto::TXT_PLAIN };
                (proto::send_txt(t, 0, ts, &pk, text), t)
            }
        };
        let author = self.me.as_ref().map(|m| m.name.clone()).unwrap_or_default();
        let msg = Message {
            id: self.next_id,
            out: true,
            ts,
            recv: now(),
            author,
            text: text.to_string(),
            status: Status::Pending,
            txt_type,
            snr: None,
            path_len: 0xFF,
            ack: 0,
            attempt: 0,
            deadline: None,
            repeats: Vec::new(),
        };
        let id = msg.id;
        self.next_id += 1;
        if let Some(s) = &mut self.store {
            s.add(&key, &msg);
        }
        self.chats.entry(key).or_default().msgs.push(msg);
        let expect = if matches!(key, ChatKey::Channel(_)) { Expect::ChannelMsg(key, id) } else { Expect::Dm(key, id) };
        self.push(frame, expect);
    }

    /// Send a failed outgoing message again. It is sent as a fresh message, timestamped now, and the failed copy is
    /// removed, so the conversation does not show the message twice. False if it is not a failed message of ours or
    /// it could not be handed to the radio.
    pub fn retry_text(&mut self, key: ChatKey, id: u64) -> bool {
        let Some(text) = self.msg_ref(key, id).filter(|m| m.out && m.status == Status::Failed).map(|m| m.text.clone()) else { return false };
        let next = self.next_id;
        self.send_text(key, &text);
        if self.next_id == next {
            return false;
        }
        if let Some(chat) = self.chats.get_mut(&key) {
            chat.msgs.retain(|m| m.id != id);
        }
        if let Some(s) = &mut self.store {
            s.delete(id);
        }
        true
    }

    pub fn advert(&mut self, flood: bool) {
        let l = if flood { "Flood advert" } else { "Zero-hop advert" };
        self.push(proto::self_advert(flood), Expect::Label(l.into()));
    }

    pub fn login(&mut self, pk: [u8; 32], password: &str) {
        let remote = self.remote(pk);
        remote.busy = Some("Logging in…");
        remote.login_error = None;
        self.push(proto::login(&pk, password), Expect::Login(pk));
    }

    pub fn logout(&mut self, pk: [u8; 32]) {
        let remote = self.remote(pk);
        remote.logged_in = None;
        remote.login_deadline = None;
        remote.login_error = None;
        remote.busy = None;
        self.push(proto::with_key(proto::CMD_LOGOUT, &pk), Expect::Quiet);
    }

    /// Recognise our own outgoing messages being re-transmitted by relays.
    fn match_repeat(&mut self, raw: &[u8], snr: f32) {
        let Some(p) = proto::parse_raw(raw) else { return };
        let flood = matches!(raw[0] & 3, 0 | 1);
        let Some(me) = self.me.as_ref() else { return };
        let my_name = format!("{}: ", me.name);
        let my_hash = me.pubkey[0];
        match p.payload_type {
            proto::PAYLOAD_GRP_TXT if flood && !p.path.is_empty() => {
                let relay = p.path[p.path.len() - p.hash_size..].to_vec();
                let found = self.channels.iter().find_map(|ch| proto::decrypt_group_text(p.payload, &ch.secret).map(|r| (ch.secret, r)));
                if let Some((secret, (ts, text))) = found {
                    let Some(body) = text.strip_prefix(&my_name) else { return };
                    let key = ChatKey::Channel(secret);
                    let id = self.chats.get(&key).and_then(|c| c.msgs.iter().rev().find(|m| m.out && m.ts == ts && m.text == body).map(|m| m.id));
                    if let Some(id) = id {
                        self.add_repeat(key, id, relay, snr);
                    }
                }
            }
            proto::PAYLOAD_TXT_MSG if p.payload.len() >= 2 && p.payload[1] == my_hash => {
                // Direct message from us (src hash) to a contact (dest hash): attribute it to our latest
                // outgoing message to that contact sent within the last minute.
                let dest = p.payload[0];
                let t = now();
                let target = self
                    .chats
                    .iter()
                    .filter(|(k, _)| matches!(k, ChatKey::Contact(pk) if pk[0] == dest))
                    .filter_map(|(k, c)| c.msgs.iter().rev().find(|m| m.out && m.txt_type == proto::TXT_PLAIN && t.saturating_sub(m.recv) < 60).map(|m| (*k, m.id, m.recv)))
                    .max_by_key(|x| x.2);
                let Some((key, id, _)) = target else { return };
                let relay = if flood {
                    if p.path.is_empty() {
                        return;
                    }
                    p.path[p.path.len() - p.hash_size..].to_vec()
                } else {
                    // Direct routing: each relay removes itself, so the relay we heard is the hop
                    // just before the remaining path in the contact's route.
                    let ChatKey::Contact(pk) = key else { return };
                    match self.contact(&pk) {
                        Some(c) if c.out_path_len != proto::OUT_PATH_UNKNOWN => {
                            let (n, sz) = proto::path_dims(c.out_path_len);
                            let remaining = p.path.len() / p.hash_size.max(1);
                            // The radio reports the route's length; its stored path holds at most 64 bytes, so a
                            // longer claim must not index past it.
                            match n.checked_sub(remaining + 1).and_then(|i| c.path_bytes().get(i * sz..(i + 1) * sz)) {
                                Some(hop) => hop.to_vec(),
                                None => return,
                            }
                        }
                        _ => Vec::new(),
                    }
                };
                self.add_repeat(key, id, relay, snr);
            }
            _ => {}
        }
    }

    fn add_repeat(&mut self, key: ChatKey, id: u64, relay: Vec<u8>, snr: f32) {
        let Some(m) = self.msg_mut(key, id) else { return };
        if !relay.is_empty() && m.repeats.iter().any(|(h, _)| *h == relay) {
            return;
        }
        m.repeats.push((relay.clone(), snr));
        if let Some(st) = &mut self.store {
            st.add_repeat(id, &relay, snr);
        }
    }

    // ------------------------------------------------------------ device settings

    pub fn save_autoadd(&mut self, config: u8, max_hops: u8) {
        self.push(proto::set_autoadd(config, max_hops), Expect::Label("Contact auto-add settings saved".into()));
        self.push(proto::simple(proto::CMD_GET_AUTOADD_CONFIG), Expect::AutoAdd);
    }
    pub fn save_tuning(&mut self, rx_delay_x1000: u32, airtime_x1000: u32) {
        self.push(proto::set_tuning(rx_delay_x1000, airtime_x1000), Expect::Label("Tuning saved".into()));
        self.push(proto::simple(proto::CMD_GET_TUNING_PARAMS), Expect::Tuning);
    }
    pub fn save_scope(&mut self, name: Option<&str>) {
        let f = match name {
            Some(n) => {
                let n = n.trim().trim_start_matches('#');
                proto::set_default_scope(Some((n, &util::hashtag_secret(&format!("#{n}")))))
            }
            None => proto::set_default_scope(None),
        };
        self.push(f, Expect::Label("Region saved".into()));
        self.push(proto::simple(proto::CMD_GET_DEFAULT_FLOOD_SCOPE), Expect::Scope);
    }
    pub fn save_custom_var(&mut self, name: &str, value: &str) {
        self.push(proto::set_custom_var(name, value), Expect::Label(format!("{name} saved")));
        self.push(proto::simple(proto::CMD_GET_CUSTOM_VARS), Expect::CustomVars);
    }
    pub fn save_path_hash_mode(&mut self, mode: u8) {
        self.push(proto::set_path_hash_mode(mode), Expect::Label("Path hash size saved".into()));
        self.push(proto::device_query(), Expect::DeviceRefresh);
    }
    pub fn read_device_clock(&mut self) {
        self.push(proto::simple(proto::CMD_GET_DEVICE_TIME), Expect::DeviceTime);
    }
    pub fn request_self_telemetry(&mut self) {
        self.push(proto::self_telemetry_req(), Expect::SelfTelemetry);
    }
    pub fn export_private_key(&mut self) {
        self.push(proto::simple(proto::CMD_EXPORT_PRIVATE_KEY), Expect::PrivateKey);
    }
    pub fn import_private_key(&mut self, key: [u8; 64]) {
        self.push(proto::import_private_key(&key), Expect::Reload("Private key".into()));
        self.push(proto::get_contacts(0), Expect::Contacts);
    }
    pub fn factory_reset(&mut self) {
        if let Some(l) = &self.link {
            l.send(proto::factory_reset());
        }
        self.toast("Factory reset requested – the radio will erase its settings and restart".into());
    }
    pub fn run_cli(&mut self, cmd: &str) {
        self.cli_log.push_back(format!("> {cmd}"));
        self.push(proto::run_cli(cmd), Expect::Cli);
    }

    pub fn set_channel(&mut self, idx: u8, name: &str, secret: [u8; 16]) {
        // A channel leaving its slot keeps its name for the history it leaves behind.
        if let Some(old) = self.channels.iter().find(|c| c.idx == idx && (name.is_empty() || c.secret != secret)).map(|c| (c.secret, c.name.clone())) {
            if let Some(s) = &mut self.store { s.remember_name(&ChatKey::Channel(old.0), &old.1); }
        }
        self.push(proto::set_channel(idx, name, &secret), Expect::ChannelWrite(idx, if name.is_empty() { "Channel removed".into() } else { format!("Channel '{name}' saved") }));
        self.push(proto::get_channel(idx), Expect::Channel(idx));
    }

    pub fn free_channel_slot(&self) -> Option<u8> {
        let max = self.device.as_ref().map(|d| d.max_channels).unwrap_or(8);
        (0..max).find(|i| !self.channels.iter().any(|c| c.idx == *i))
    }

    pub fn save_name(&mut self, name: &str) {
        self.push(proto::set_name(name), Expect::Reload("Name".into()));
    }
    pub fn save_location(&mut self, lat: f64, lon: f64) {
        self.push(proto::set_latlon(lat, lon), Expect::Reload("Location".into()));
    }
    pub fn save_radio(&mut self, freq_khz: u32, bw_hz: u32, sf: u8, cr: u8, repeat: Option<bool>) {
        let f = match repeat {
            Some(rep) => proto::set_radio_repeat(freq_khz, bw_hz, sf, cr, rep),
            None => proto::set_radio(freq_khz, bw_hz, sf, cr),
        };
        self.push(f, Expect::Reload("Radio parameters".into()));
        if repeat.is_some() {
            self.push(proto::device_query(), Expect::DeviceRefresh);
        }
    }
    pub fn save_tx_power(&mut self, dbm: i8) {
        self.push(proto::set_tx_power(dbm), Expect::Reload("Transmit power".into()));
    }
    pub fn save_other(&mut self, manual_add: u8, telemetry: u8, loc_policy: u8, multi_acks: u8) {
        self.push(proto::set_other(manual_add, telemetry, loc_policy, multi_acks), Expect::Reload("Preferences".into()));
    }
    pub fn save_pin(&mut self, pin: u32) {
        self.push(proto::set_pin(pin), Expect::Label("BLE PIN (takes effect after reboot)".into()));
    }
    pub fn reboot(&mut self) {
        if let Some(l) = &self.link {
            l.send(proto::reboot());
        }
        self.toast("Reboot requested".into());
    }
    pub fn sync_clock(&mut self) {
        self.push(proto::set_time(now() as u32), Expect::Label("Clock sync".into()));
    }
    pub fn refresh_contacts(&mut self) {
        self.push(proto::get_contacts(0), Expect::Contacts);
    }

    /// Remove a contact from the radio; it leaves the contact list once the radio confirms.
    pub fn remove_contact(&mut self, pubkey: [u8; 32], name: &str) {
        if let Some(s) = &mut self.store { s.remember_name(&ChatKey::Contact(pubkey), name); }
        self.push(proto::with_key(proto::CMD_REMOVE_CONTACT, &pubkey), Expect::ContactRemoved(pubkey, name.to_string()));
    }

    /// Delete a conversation's message history, here and on disk. Returns how many messages it held.
    pub fn clear_history(&mut self, key: ChatKey) -> usize {
        let count = self.chats.remove(&key).map_or(0, |c| c.msgs.len());
        self.awaiting_ack.retain(|(k, _)| *k != key);
        if let Some(s) = &mut self.store { s.clear(&key); }
        count
    }

    /// Add a node heard advertising (but not added by the radio) as a contact, with the route it was heard on.
    pub fn add_discovered(&mut self, pubkey: [u8; 32]) -> bool {
        let Some(c) = self.discovered.iter().find(|d| d.pubkey == pubkey).cloned() else { return false };
        self.push(proto::update_contact(&c), Expect::Label(format!("Contact {} added", c.name)));
        self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pubkey), Expect::OneContact);
        true
    }

    /// Forget a node heard advertising without adding it.
    pub fn dismiss_discovered(&mut self, pubkey: [u8; 32]) {
        self.discovered.retain(|d| d.pubkey != pubkey);
    }

    /// Mark a contact as a favourite (contact flag bit 0), which the radio keeps when it overwrites old contacts.
    pub fn set_favourite(&mut self, pubkey: [u8; 32], favourite: bool) -> bool {
        let Some(mut c) = self.contact(&pubkey).cloned() else { return false };
        c.flags = if favourite { c.flags | 1 } else { c.flags & !1 };
        self.push(proto::update_contact(&c), Expect::Label(format!("{} {}", c.name, if favourite { "marked as a favourite" } else { "no longer a favourite" })));
        self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pubkey), Expect::OneContact);
        true
    }

    /// Forget a contact's learned route, so the next message floods and finds a new one.
    pub fn reset_contact_path(&mut self, pubkey: [u8; 32]) -> bool {
        let Some(name) = self.contact(&pubkey).map(|c| c.name.clone()) else { return false };
        self.push(proto::with_key(proto::CMD_RESET_PATH, &pubkey), Expect::Label(format!("Route to {name} reset")));
        self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pubkey), Expect::OneContact);
        true
    }

    /// Add a contact to the radio from its public key, then read it back so it appears once stored.
/// Adds the contact a business card describes, then hands the radio the card's signed advert so it keeps it as if
    /// heard over the air (with its location and the advert it can share on). Adding first means the contact is saved
    /// whatever the radio's own rules for adding new contacts.
    pub fn add_contact_card(&mut self, card: &proto::ContactCard, raw: &[u8]) {
        if self.contact(&card.pubkey).is_none() {
            let c = Contact { pubkey: card.pubkey, kind: card.kind, flags: 0, out_path_len: proto::OUT_PATH_UNKNOWN, out_path: [0; 64], name: card.name.clone(),
                last_advert: 0, lat: card.lat, lon: card.lon, lastmod: 0 };
            self.push(proto::update_contact(&c), Expect::Label(format!("Contact {} added", c.name)));
        }
        self.push(proto::import_contact(raw), Expect::Quiet);
        self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &card.pubkey), Expect::OneContact);
    }

    pub fn add_contact(&mut self, pubkey: [u8; 32], name: &str, kind: u8) {
        let c = Contact {
            pubkey,
            kind,
            flags: 0,
            out_path_len: proto::OUT_PATH_UNKNOWN,
            out_path: [0; 64],
            name: name.to_string(),
            last_advert: 0,
            lat: 0.0,
            lon: 0.0,
            lastmod: 0,
        };
        self.push(proto::update_contact(&c), Expect::Label(format!("Contact {name} added")));
        self.push(proto::with_key(proto::CMD_GET_CONTACT_BY_KEY, &pubkey), Expect::OneContact);
    }

    // ------------------------------------------------------------ blocking

    // ------------------------------------------------------------ helpers

    pub fn note(&mut self, text: String) {
        if self.log.len() >= 300 {
            self.log.pop_front();
        }
        self.log.push_back(text);
    }

    pub fn toast(&mut self, text: String) {
        self.note(text.clone());
        self.toasts.push_back((text, Instant::now()));
        if self.toasts.len() > 4 {
            self.toasts.pop_front();
        }
    }

    pub fn contact(&self, pk: &[u8; 32]) -> Option<&Contact> {
        self.contacts.iter().find(|c| &c.pubkey == pk)
    }

    pub fn contact_by_prefix(&self, p: &[u8]) -> Option<&Contact> {
        self.contacts.iter().find(|c| c.pubkey.starts_with(p))
    }

    pub fn name_of(&self, pk: &[u8; 32]) -> String {
        self.contact(pk).map(|c| c.name.clone())
            .or_else(|| self.store.as_ref().and_then(|s| s.names.get(&ChatKey::Contact(*pk)).cloned()))
            .unwrap_or_else(|| format!("Unknown {}", hex(&pk[..6])))
    }

    pub fn chat_title(&self, key: &ChatKey) -> String {
        match key {
            ChatKey::Channel(s) => self.channels.iter().find(|c| &c.secret == s).map(|c| c.name.clone())
                .or_else(|| self.store.as_ref().and_then(|st| st.names.get(key).cloned()))
                .unwrap_or_else(|| "Old channel".into()),
            ChatKey::Contact(pk) => self.name_of(pk),
        }
    }

    pub fn remote(&mut self, pk: [u8; 32]) -> &mut Remote {
        self.remotes.entry(pk).or_default()
    }

    /// Lists a node the radio heard advertising but did not save, newest first, unless it has become a contact.
    fn heard_not_added(&mut self, c: Contact) {
        if self.contact(&c.pubkey).is_some() { return; }
        self.note(format!("Discovered {} ({}), not added", c.name, proto::type_name(c.kind)));
        self.discovered.retain(|d| d.pubkey != c.pubkey);
        self.discovered.insert(0, c);
        self.discovered.truncate(100);
    }
    fn upsert_contact(&mut self, c: Contact) {
        self.discovered.retain(|d| d.pubkey != c.pubkey);
        match self.contacts.iter_mut().find(|x| x.pubkey == c.pubkey) {
            Some(x) => *x = c,
            None => self.contacts.push(c),
        }
        self.contacts_dirty = true;
    }
    /// A companion the radio drops keeps its conversation, so its name is kept with the history to go on titling it.
    fn remember_dropped_names(&mut self, dropped: Vec<([u8; 32], String)>) {
        for (pk, name) in dropped {
            let key = ChatKey::Contact(pk);
            if self.chats.get(&key).is_some_and(|c| !c.msgs.is_empty()) { if let Some(s) = &mut self.store { s.remember_name(&key, &name); } }
        }
    }
    /// Writes the contact list to this radio's cache. Only once a radio's history is open, so tests never write.
    fn save_contact_cache(&mut self) {
        if !self.contacts_dirty || self.store.is_none() { return; }
        let Some(pubkey) = self.me.as_ref().map(|m| m.pubkey) else { return };
        self.contacts_dirty = false;
        if let Err(e) = crate::store::save_contacts(&pubkey, &self.contacts) { self.note(format!("Could not save the contact list: {e}")); }
    }

    fn msg_ref(&self, key: ChatKey, id: u64) -> Option<&Message> {
        self.chats.get(&key)?.msgs.iter().rev().find(|m| m.id == id)
    }

    fn msg_mut(&mut self, key: ChatKey, id: u64) -> Option<&mut Message> {
        self.chats.get_mut(&key)?.msgs.iter_mut().rev().find(|m| m.id == id)
    }

    fn set_status(&mut self, key: ChatKey, id: u64, s: Status) {
        if let Some(m) = self.msg_mut(key, id) {
            m.status = s;
            m.deadline = None;
            if let Some(st) = &mut self.store {
                st.set_status(id, s);
            }
        }
    }

}

#[cfg(test)]
#[test]
fn pending_login_holds_other_logins_but_not_message_fetches() {
    let mut queue = VecDeque::from([
        Cmd { frame: proto::login(&[2; 32], "fixture"), expect: Expect::Login([2; 32]) },
        Cmd { frame: proto::login(&[3; 32], "fixture"), expect: Expect::Login([3; 32]) },
        Cmd { frame: proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), expect: Expect::Sync },
    ]);
    assert!(matches!(App::next_command(&mut queue, true, true).unwrap().expect, Expect::Sync));
    assert!(App::next_command(&mut queue, true, true).is_none());
    let first = App::next_command(&mut queue, false, true).unwrap();
    assert!(matches!(first.expect, Expect::Login(pk) if pk == [2;32]));
    assert!(App::next_command(&mut queue, true, true).is_none());
    let second = App::next_command(&mut queue, false, true).unwrap();
    assert!(matches!(second.expect, Expect::Login(pk) if pk == [3;32]));
}

#[cfg(test)]
#[test]
fn room_login_without_reply_clears_busy_and_reports_timeout() {
    let now = Instant::now();
    let mut remote = Remote { busy: Some("Logging in…"), login_deadline: Some(now), ..Default::default() };
    remote.expire_login(now);
    assert_eq!(remote.busy, None);
    assert_eq!(remote.login_error.as_deref(), Some("No reply from the room server. Check reachability and try again."));
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn test_app() -> App {
        unsafe { std::env::set_var("XDG_DATA_HOME", std::env::temp_dir().join("mc-app-test")) };
        let mut app = App::new(Arc::new(|| {}));
        app.me = Some(SelfInfo { name: "Desk Node".into(), pubkey: [0xD1; 32], ..Default::default() });
        app
    }

    fn outgoing(app: &mut App, key: ChatKey, ts: u32, text: &str) -> u64 {
        let id = app.next_id;
        app.next_id += 1;
        let m = Message {
            id,
            out: true,
            ts,
            recv: now(),
            author: "Desk Node".into(),
            text: text.into(),
            status: Status::Sent,
            txt_type: proto::TXT_PLAIN,
            snr: None,
            path_len: 0xFF,
            ack: 0,
            attempt: 0,
            deadline: None,
            repeats: Vec::new(),
        };
        app.chats.entry(key).or_default().msgs.push(m);
        id
    }

    fn log_rx(app: &mut App, raw: Vec<u8>) {
        let mut f = vec![proto::PUSH_LOG_RX_DATA, 24, (-80i8) as u8];
        f.extend(raw);
        app.on_frame(&f);
    }

    /// A connected app with these contacts saved and these nodes heard but not added, for tests elsewhere.
    pub(crate) fn app_with_contacts(saved: &[([u8; 32], &str)], heard: &[([u8; 32], &str)]) -> App {
        let mut app = test_app();
        let (link, _rx) = Link::fake(); app.link = Some(link); app.conn = Conn::Connected;
        for &(pk, name) in saved { hear(&mut app, pk, proto::ADV_CHAT, name, &[], true); }
        for &(pk, name) in heard { hear(&mut app, pk, proto::ADV_CHAT, name, &[], false); }
        app
    }

    /// The radio pushes a new node's advert, then answers the look-up that follows: with the contact when it saved
    /// the node (`saved`), or not found when it didn't.
    pub(crate) fn hear(app: &mut App, pk: [u8; 32], kind: u8, name: &str, path: &[u8], saved: bool) {
        app.on_frame(&contact_bytes(proto::PUSH_NEW_ADVERT, pk, kind, name, path));
        let i = app.queue.iter().rposition(|c| c.frame[0] == proto::CMD_GET_CONTACT_BY_KEY && c.frame[1..33] == pk).expect("the radio is asked whether it saved the node");
        let cmd = app.queue.remove(i).unwrap();
        app.inflight = Some((cmd.expect, Instant::now()));
        if saved { app.on_frame(&contact_bytes(proto::RESP_CONTACT, pk, kind, name, path)); } else { app.on_frame(&[proto::RESP_ERR, 2]); }
    }

    /// The command codes waiting to go to the radio.
    pub(crate) fn queued_commands(app: &App) -> Vec<u8> { app.queue.iter().map(|c| c.frame[0]).collect() }

    pub(crate) fn contact_bytes(code: u8, pk: [u8; 32], kind: u8, name: &str, path: &[u8]) -> Vec<u8> {
        let mut f = vec![code];
        f.extend(pk);
        f.extend([kind, 0, if path.is_empty() { proto::OUT_PATH_UNKNOWN } else { path.len() as u8 }]);
        let mut p = path.to_vec(); p.resize(64, 0); f.extend(p);
        let mut n = name.as_bytes().to_vec(); n.resize(32, 0); f.extend(n);
        f.extend(1000u32.to_le_bytes()); f.extend(0i32.to_le_bytes()); f.extend(0i32.to_le_bytes()); f.extend(1000u32.to_le_bytes());
        f
    }

    #[test]
    fn a_new_advert_joins_the_contacts_when_the_radio_saved_the_node() {
        let mut app = test_app();
        let (link, _rx) = Link::fake(); app.link = Some(link); app.conn = Conn::Connected;
        let (dan, rex, old) = ([0x31; 32], [0x32; 32], [0x33; 32]);
        // Auto-add saved this companion: the radio pushes it as a new advert all the same.
        hear(&mut app, dan, proto::ADV_CHAT, "Dan", &[], true);
        assert_eq!(app.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Dan"], "a saved companion is a contact");
        assert!(app.discovered.is_empty(), "and not listed as heard, not added");
        // A repeater the auto-add settings left out: the radio doesn't have it.
        hear(&mut app, rex, proto::ADV_REPEATER, "Rex", &[], false);
        assert_eq!(app.discovered.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Rex"]);
        assert_eq!(app.contacts.len(), 1);
        // Firmware without the look-up says the command is unsupported: listed as heard, as before.
        app.on_frame(&contact_bytes(proto::PUSH_NEW_ADVERT, old, proto::ADV_CHAT, "Old", &[]));
        let cmd = app.queue.pop_back().unwrap();
        app.inflight = Some((cmd.expect, Instant::now()));
        app.on_frame(&[proto::RESP_ERR, 1]);
        assert_eq!(app.discovered.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Old", "Rex"]);
        // A known contact's advert only refreshes it.
        app.on_frame(&contact_bytes(proto::PUSH_NEW_ADVERT, dan, proto::ADV_CHAT, "Dan", &[]));
        assert!(matches!(app.queue.back().map(|c| &c.expect), Some(Expect::OneContact)));
        assert_eq!(app.discovered.len(), 2);
    }

    #[test]
    fn nodes_heard_but_not_added_can_be_added_with_their_route() {
        let mut app = test_app();
        let (link, _rx) = Link::fake(); app.link = Some(link); app.conn = Conn::Connected;
        let carol = [0x77; 32];
        hear(&mut app, carol, proto::ADV_CHAT, "Carol", &[0x5A], false);
        assert_eq!(app.discovered.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Carol"], "heard, not added");
        assert!(app.add_discovered(carol));
        let add = app.queue.iter().find(|c| c.frame[0] == proto::CMD_ADD_UPDATE_CONTACT).expect("an add command");
        assert_eq!(&add.frame[1..33], &carol);
        assert_eq!((add.frame[33], add.frame[35], add.frame[36]), (proto::ADV_CHAT, 1, 0x5A), "kind and the route it was heard on");
        assert!(app.queue.iter().any(|c| c.frame[0] == proto::CMD_GET_CONTACT_BY_KEY), "read back once stored");
        let stored = app.discovered[0].clone();
        app.upsert_contact(stored);
        assert!(app.discovered.is_empty(), "once a contact, it leaves the heard list");
        assert!(!app.add_discovered([0x99; 32]), "only nodes that were heard");
    }

    #[test]
    fn favourites_set_the_contact_flag() {
        let mut app = test_app();
        let (link, _rx) = Link::fake(); app.link = Some(link); app.conn = Conn::Connected;
        let bob = [0x44; 32];
        hear(&mut app, bob, proto::ADV_CHAT, "Bob", &[], true);
        assert!(app.set_favourite(bob, true));
        let add = app.queue.iter().rev().find(|c| c.frame[0] == proto::CMD_ADD_UPDATE_CONTACT).unwrap();
        assert_eq!(add.frame[34] & 1, 1);
        assert!(!app.set_favourite([0x55; 32], true), "only saved contacts");
    }

    #[test]
    fn a_message_from_a_dropped_companion_joins_its_kept_conversation() {
        let mut app = app_with_contacts(&[], &[]);
        let ann = [0x11; 32];
        app.chats.entry(ChatKey::Contact(ann)).or_default().msgs.push(Message { id: 1, out: false, ts: 1, recv: 1, author: "Ann".into(), text: "kept".into(),
            status: Status::Received, txt_type: 0, snr: None, path_len: 0, ack: 0, attempt: 0, deadline: None, repeats: Vec::new() });
        let mut frame = vec![16, 28, 0, 0]; frame.extend_from_slice(&ann[..6]); frame.extend_from_slice(&[0xFF, 0]); frame.extend_from_slice(&1000u32.to_le_bytes()); frame.extend_from_slice(b"back again");
        app.inflight = Some((Expect::Sync, Instant::now()));
        app.on_frame(&frame);
        assert_eq!(app.chats[&ChatKey::Contact(ann)].msgs.last().map(|m| m.text.as_str()), Some("back again"));
        assert_eq!(app.chats.len(), 1, "no second conversation under the short key");
    }

    #[test]
    fn a_business_card_adds_the_contact_and_imports_its_advert() {
        let mut app = app_with_contacts(&[], &[]);
        let raw = proto::tests::sample_card("Ann");
        app.add_contact_card(&proto::parse_contact_card(&raw).unwrap(), &raw);
        assert_eq!(queued_commands(&app), [proto::CMD_ADD_UPDATE_CONTACT, proto::CMD_IMPORT_CONTACT, proto::CMD_GET_CONTACT_BY_KEY]);
        assert_eq!(app.queue.iter().find(|c| c.frame[0] == proto::CMD_IMPORT_CONTACT).unwrap().frame[1..], raw[..]);
    }

    #[test]
    fn contacts_stay_listed_through_a_reconnect() {
        let mut app = app_with_contacts(&[([0x11; 32], "Alice")], &[]);
        app.on_connected();
        assert_eq!(app.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Alice"], "a reconnect does not empty the list");
        assert!(queued_commands(&app).contains(&proto::CMD_GET_CONTACTS), "the radio's list is still fetched to replace it");
    }

    #[test]
    fn a_full_contact_reload_drops_contacts_the_radio_no_longer_has() {
        let mut app = test_app();
        let (link, _rx) = Link::fake(); app.link = Some(link);
        for (pk, name) in [([0x11; 32], "Alice"), ([0x22; 32], "Gone")] {
            hear(&mut app, pk, proto::ADV_CHAT, name, &[], true);
        }
        app.inflight = Some((Expect::Contacts, Instant::now()));
        app.on_frame(&[2, 1, 0, 0, 0]);
        app.on_frame(&contact_bytes(3, [0x11; 32], proto::ADV_CHAT, "Alice", &[]));
        assert_eq!(app.contacts.len(), 2, "the list is replaced only once complete");
        app.on_frame(&[4, 0, 0, 0, 0]);
        assert_eq!(app.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Alice"]);
    }

    #[test]
    fn retrying_a_failed_message_sends_it_again_and_drops_the_failed_copy() {
        let mut app=test_app();let (link,_rx)=Link::fake();app.link=Some(link);app.conn=Conn::Connected;
        let key=ChatKey::Contact([0x42;32]);
        let sent=outgoing(&mut app,key,100,"are you there");
        assert!(!app.retry_text(key,sent),"only failed messages are retried");
        let failed=outgoing(&mut app,key,200,"hello room");app.set_status(key,failed,Status::Failed);
        assert!(app.retry_text(key,failed));
        let msgs=&app.chats[&key].msgs;
        assert!(msgs.iter().all(|m|m.id!=failed),"the failed copy is gone");
        let resent=msgs.last().unwrap();
        assert_eq!((resent.text.as_str(),resent.status,resent.out),("hello room",Status::Pending,true));
        assert!(resent.id>failed);assert!(resent.ts>200,"sent again now");
        assert!(app.queue.iter().any(|c|matches!(c.expect,Expect::Dm(k,id) if k==key && id==resent.id)));
        assert!(!app.retry_text(key,failed),"a retried message cannot be retried twice");
        let again=outgoing(&mut app,key,300,"offline");app.set_status(key,again,Status::Failed);app.conn=Conn::Disconnected;
        assert!(!app.retry_text(key,again));assert!(app.chats[&key].msgs.iter().any(|m|m.id==again),"kept when it could not be sent");
    }

    #[test]
    fn timed_out_channel_request_invalidates_connection_before_next_command() {
        let mut app=test_app();let (link,rx)=Link::fake();app.link=Some(link);app.conn=Conn::Connected;
        app.channel_cache_identity=Some([0xD1;32]);app.device=Some(DeviceInfo{max_channels:1,..Default::default()});
        app.inflight=Some((Expect::Channel(0),Instant::now()-CMD_TIMEOUT-Duration::from_millis(1)));
        app.queue.push_back(Cmd{frame:proto::simple(proto::CMD_SYNC_NEXT_MESSAGE),expect:Expect::Sync});
        let generation=app.link_gen;app.pump();
        assert_eq!(app.conn,Conn::Disconnected);assert!(app.link_gen>generation);assert!(rx.try_recv().is_err());
    }

    #[test]
    fn queued_channel_message_is_not_sent_after_slot_changes() {
        let mut app=test_app();let (link,rx)=Link::fake();app.link=Some(link);app.conn=Conn::Connected;
        let key=ChatKey::Channel([5;16]);let id=outgoing(&mut app,key,100,"hello");
        app.channels.push(Channel{idx:0,name:"replacement".into(),secret:[6;16]});app.confirmed_channels.insert(0);
        app.queue.push_back(Cmd{frame:proto::send_channel_txt(0,100,"hello"),expect:Expect::ChannelMsg(key,id)});
        app.pump();
        assert!(rx.try_recv().is_err());assert_eq!(app.msg_ref(key,id).unwrap().status,Status::Failed);
    }

    #[test]
    fn disabled_reply_releases_pending_sends_sync_and_logins() {
        let mut app = test_app();
        let key = ChatKey::Contact([4; 32]);
        let id = outgoing(&mut app, key, 100, "hello");
        app.chats.get_mut(&key).unwrap().msgs.last_mut().unwrap().status = Status::Pending;
        app.on_reply(Expect::Dm(key, id), Frame::Disabled);
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
        app.syncing = true;
        app.on_reply(Expect::Sync, Frame::Disabled);
        assert!(!app.syncing);
        app.login([3; 32], "pw");
        app.on_reply(Expect::Login([3; 32]), Frame::Disabled);
        let remote = &app.remotes[&[3; 32]];
        assert_eq!(remote.busy, None);
        assert!(remote.login_error.is_some());
    }

    #[test]
    fn late_channel_response_does_not_consume_a_different_command() {
        let mut app=test_app();
        app.inflight=Some((Expect::Channel(1),Instant::now()));
        let mut late=vec![proto::RESP_CHANNEL_INFO,0];late.extend([0u8;32]);late.extend([0u8;16]);
        app.on_frame(&late);
        assert!(matches!(app.inflight,Some((Expect::Channel(1),_))));
    }

    #[test]
    fn channel_edit_revokes_confirmation_when_write_is_dispatched() {
        let mut app=test_app(); let (link,rx)=Link::fake(); app.link=Some(link); app.conn=Conn::Connected;
        app.channel_cache_identity=Some([0xD1;32]); app.device=Some(DeviceInfo{max_channels:1,..Default::default()});
        app.channels.push(Channel{idx:0,name:"old".into(),secret:[5;16]});app.confirmed_channels.insert(0);
        app.set_channel(0,"new",[6;16]);
        assert!(app.channel_confirmed(&[5;16]));
        app.pump();
        assert_eq!(rx.try_recv().unwrap(),proto::set_channel(0,"new",&[6;16]));
        assert!(!app.channel_confirmed(&[5;16]));
        assert!(!app.channel_sync_ready());
    }

    #[test]
    fn send_uses_verified_slot_when_cached_slots_share_a_key() {
        let mut app = test_app(); let (link, _) = Link::fake(); app.link=Some(link); app.conn=Conn::Connected;
        app.channels=vec![Channel { idx:0, name:"old".into(), secret:[7;16] }, Channel { idx:1, name:"current".into(), secret:[7;16] }];
        app.confirmed_channels.insert(1);
        app.send_text(ChatKey::Channel([7;16]), "hello");
        let cmd=app.queue.back().unwrap(); assert_eq!(cmd.frame[2],1);
    }

    #[test]
    fn timeout_retries_slot_before_fetching_radio_queue() {
        let mut app = test_app();
        let (link, rx) = Link::fake();
        app.link = Some(link); app.conn = Conn::Connected;
        app.channel_cache_identity = Some([0xE8; 32]);
        app.device = Some(DeviceInfo { max_channels: 2, ..Default::default() });
        app.confirmed_channels.insert(0);
        app.queue.push_back(Cmd { frame: proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), expect: Expect::Sync });
        app.syncing = true;
        app.last_channel_retry = Instant::now() - Duration::from_secs(11);
        app.tick();
        assert_eq!(rx.try_recv().unwrap(), proto::get_channel(1));
        assert!(rx.try_recv().is_err());
        app.inflight = None;
        app.on_timeout(Expect::Channel(1));
        app.last_channel_retry = Instant::now() - Duration::from_secs(11);
        app.tick();
        assert_eq!(rx.try_recv().unwrap(), proto::get_channel(1));
        app.inflight = None;
        app.on_reply(Expect::Channel(1), Frame::ChannelInfo { idx: 1, name: "one".into(), secret: [1; 16] });
        app.tick();
        assert_eq!(rx.try_recv().unwrap(), proto::simple(proto::CMD_SYNC_NEXT_MESSAGE));
        let _ = std::fs::remove_file(crate::util::data_dir().join(format!("channels-{}.json", util::hex(&[0xE8;32]))));
    }

    #[test]
    fn missing_channel_slots_are_retried_without_touching_confirmed_slots() {
        let mut app = test_app();
        app.channel_cache_identity = Some([0xD1; 32]);
        app.device = Some(DeviceInfo { max_channels: 3, ..Default::default() });
        app.confirmed_channels.extend([0, 2]);
        assert_eq!(app.missing_channel_slots(), vec![1]);
        app.confirmed_channels.insert(1);
        assert!(app.missing_channel_slots().is_empty());
    }

    #[test]
    fn queued_message_fetch_waits_for_verified_channel_slots() {
        let mut app = test_app();
        app.channel_cache_identity = Some([0xD1; 32]);
        app.device = Some(DeviceInfo { max_channels: 2, ..Default::default() });
        app.confirmed_channels.insert(0);
        let mut queue = VecDeque::from(vec![Cmd { frame: proto::simple(proto::CMD_SYNC_NEXT_MESSAGE), expect: Expect::Sync }, Cmd { frame: proto::get_channel(1), expect: Expect::Channel(1) }]);
        assert!(!app.channel_sync_ready());
        assert!(matches!(App::next_command(&mut queue, false, app.channel_sync_ready()).unwrap().expect, Expect::Channel(1)));
        assert!(App::next_command(&mut queue, false, app.channel_sync_ready()).is_none());
        app.confirmed_channels.insert(1);
        assert!(matches!(App::next_command(&mut queue, false, app.channel_sync_ready()).unwrap().expect, Expect::Sync));
    }

    #[test]
    fn reconnect_restores_cache_and_partial_channel_replies_preserve_other_slots() {
        let mut app = test_app();
        let key = [0xE7; 32];
        let info = SelfInfo { name: "cache test".into(), pubkey: key, ..Default::default() };
        let _ = std::fs::remove_file(crate::util::data_dir().join(format!("channels-{}.json", util::hex(&key))));
        app.on_connected();
        app.on_reply(Expect::SelfInfo, Frame::SelfInfo(info.clone()));
        app.on_reply(Expect::Channel(1), Frame::ChannelInfo { idx: 1, name: "one".into(), secret: [1; 16] });
        app.on_reply(Expect::Channel(2), Frame::ChannelInfo { idx: 2, name: "two".into(), secret: [2; 16] });
        app.on_connected();
        app.on_reply(Expect::SelfInfo, Frame::SelfInfo(info));
        assert_eq!(app.channels.len(), 2);
        assert!(!app.channel_confirmed(&[1; 16]));
        assert!(!app.channel_confirmed(&[2; 16]));
        app.send_text(ChatKey::Channel([2; 16]), "must not send");
        assert!(!app.chats.contains_key(&ChatKey::Channel([2; 16])));
        app.on_timeout(Expect::Channel(2));
        app.on_reply(Expect::Channel(1), Frame::ChannelInfo { idx: 1, name: "updated".into(), secret: [3; 16] });
        assert_eq!(app.channels.len(), 2);
        assert_eq!(app.channels[0].name, "updated");
        assert!(app.channel_confirmed(&[3; 16]));
        assert!(!app.channel_confirmed(&[2; 16]));
        assert_eq!(crate::store::load_channels(&key).len(), 2);
        app.on_reply(Expect::Channel(1), Frame::ChannelInfo { idx: 1, name: String::new(), secret: [0; 16] });
        assert_eq!(crate::store::load_channels(&key).iter().map(|c| c.idx).collect::<Vec<_>>(), vec![2]);
        let _ = std::fs::remove_file(crate::util::data_dir().join(format!("channels-{}.json", util::hex(&key))));
    }

    #[test]
    fn channel_post_repeats_are_matched() {
        let mut app = test_app();
        let secret = util::hashtag_secret("#test");
        app.channels.push(Channel { idx: 1, name: "#test".into(), secret });
        let key = ChatKey::Channel(secret);
        let id = outgoing(&mut app, key, 5000, "hello mesh");
        let other = outgoing(&mut app, key, 5001, "another");
        let payload = proto::tests::make_group_payload(&secret, 5000, "Desk Node: hello mesh");
        // flood GRP_TXT relayed by 5a then 7c (we hear 7c's retransmission)
        let mut raw = vec![(proto::PAYLOAD_GRP_TXT << 2) | 1, 2, 0x5a, 0x7c];
        raw.extend(&payload);
        log_rx(&mut app, raw.clone());
        log_rx(&mut app, raw); // the same relay again is not double-counted
        let mut raw2 = vec![(proto::PAYLOAD_GRP_TXT << 2) | 1, 1, 0x5a];
        raw2.extend(&payload);
        log_rx(&mut app, raw2);
        // someone else's post on the same channel must not count
        let mut raw3 = vec![(proto::PAYLOAD_GRP_TXT << 2) | 1, 1, 0x33];
        raw3.extend(proto::tests::make_group_payload(&secret, 5000, "Bob: hello mesh"));
        log_rx(&mut app, raw3);
        let m = app.msg_ref(key, id).unwrap();
        assert_eq!(m.repeats.iter().map(|r| r.0.clone()).collect::<Vec<_>>(), vec![vec![0x7c], vec![0x5a]]);
        assert_eq!(m.repeats[0].1, 6.0);
        assert!(app.msg_ref(key, other).unwrap().repeats.is_empty());
    }

    #[test]
    fn direct_message_repeats_are_matched() {
        let mut app = test_app();
        let pk = [0x42; 32];
        let key = ChatKey::Contact(pk);
        let id = outgoing(&mut app, key, 7000, "hi");
        // flood TXT_MSG: payload starts dest hash, src hash
        let raw = vec![(proto::PAYLOAD_TXT_MSG << 2) | 1, 1, 0x5a, 0x42, 0xD1, 0, 0, 1, 2, 3];
        log_rx(&mut app, raw);
        // a message from someone else to the same contact is ignored
        log_rx(&mut app, vec![(proto::PAYLOAD_TXT_MSG << 2) | 1, 1, 0x5a, 0x42, 0x99, 0, 0]);
        let m = app.msg_ref(key, id).unwrap();
        assert_eq!(m.repeats.len(), 1);
        assert_eq!(m.repeats[0].0, vec![0x5a]);
    }
    #[test]
    fn a_route_longer_than_the_stored_path_does_not_panic() {
        let mut app = test_app();
        let pk = [0x42; 32];
        // 20 hops of 4-byte hashes claims 80 bytes; the radio only stores 64.
        let mut f = contact_bytes(proto::RESP_CONTACT, pk, proto::ADV_CHAT, "Far", &[0x11; 64]);
        f[1 + 32 + 2] = (3 << 6) | 20;
        let Some(Frame::Contact(c)) = proto::parse(&f) else { panic!("contact frame") };
        app.contacts.push(c);
        let key = ChatKey::Contact(pk);
        let id = outgoing(&mut app, key, 7000, "hi");
        // Direct TXT_MSG with no path left: the relay heard would be the route's last hop, past the stored bytes.
        log_rx(&mut app, vec![(proto::PAYLOAD_TXT_MSG << 2) | 2, 0, 0x42, 0xD1, 0, 0]);
        assert!(app.msg_ref(key, id).unwrap().repeats.is_empty());
    }

    #[test]
    fn dm_retries_keep_the_text_type() {
        let mut app = test_app();
        let (link, _rx) = Link::fake(); app.link = Some(link); app.conn = Conn::Connected;
        let key = ChatKey::Contact([0x42; 32]);
        let id = outgoing(&mut app, key, 7000, "neighbors");
        let m = app.msg_mut(key, id).unwrap();
        m.txt_type = proto::TXT_CLI_DATA;
        m.deadline = Some(Instant::now() - Duration::from_secs(1));
        app.awaiting_ack.push((key, id));
        app.check_acks();
        let frame = &app.queue.back().expect("a retry is queued").frame;
        assert_eq!(frame, &proto::send_txt(proto::TXT_CLI_DATA, 1, 7000, &[0x42; 32], "neighbors"));
    }

    #[test]
    fn unanswered_send_fails_once_and_clears_inflight() {
        let mut app = test_app();
        app.conn = Conn::Connected;
        let key = ChatKey::Contact([0x42; 32]);
        let id = outgoing(&mut app, key, 7000, "hi");
        app.msg_mut(key, id).unwrap().status = Status::Pending;
        app.inflight = Some((Expect::Dm(key, id), Instant::now() - CMD_TIMEOUT));
        app.pump();
        assert!(app.inflight.is_none());
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
        let logged = app.log.len();
        app.pump();
        assert_eq!(app.log.len(), logged, "a timed-out command is reported once, not every tick");
    }

    #[test]
    fn queued_sends_fail_when_the_link_drops() {
        let mut app = test_app();
        let key = ChatKey::Channel([7; 16]);
        let id = outgoing(&mut app, key, 7000, "queued");
        app.msg_mut(key, id).unwrap().status = Status::Pending;
        app.queue.push_back(Cmd { frame: vec![], expect: Expect::ChannelMsg(key, id) });
        app.disconnect();
        assert!(app.queue.is_empty());
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
    }
}
