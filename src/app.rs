//! What Farscape knows about the radio and its conversations, kept up to date from the radio session.
//!
//! The web layer calls the methods here for what the user does, and `tick` regularly; `tick` handles what the radio
//! sent, retries and timers, and sends the next request.

use crate::radio::packet::{decrypt_channel_post, payload, ContactCard, Packet};
use crate::radio::protocol::{error_text, ReceivedMessage, Origin};
use crate::radio::session::{ContactList, Event, Session};
use crate::radio::transport::Target;
use crate::radio::protocol::SendScope;
use crate::radio::{kind, telemetry, text, Contact, DeviceInfo, Push, Reply, Request, SelfInfo};
use crate::repeater::{self, Admin, Ask};
use crate::store::{Settings, Store};
use crate::util::{self, hex, now};
use std::collections::{HashMap, HashSet, VecDeque};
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

#[derive(Clone, Debug)]
pub struct Channel {
    pub idx: u8,
    pub name: String,
    pub secret: [u8; 16],
}

/// Login state for a room server or repeater.
#[derive(Default)]
pub struct Remote {
    /// Logged in, and whether as an admin.
    pub logged_in: Option<bool>,
    /// The role its access list gives us (0 guest, 1 read-only, 2 read-write, 3 admin), when its firmware says.
    pub role: Option<u8>,
    pub busy: Option<&'static str>,
    login_deadline: Option<Instant>,
    pub login_error: Option<String>,
}

impl Remote {
    /// `noun` is what the node is ("room server", "repeater").
    fn expire_login(&mut self, now: Instant, noun: &str) {
        if self.login_deadline.is_some_and(|deadline| now >= deadline) {
            self.login_deadline = None;
            self.busy = None;
            self.login_error = Some(format!("No reply from the {noun}. Check reachability and try again."));
        }
    }
}

/// A request to a repeater the companion has sent, whose answer will come as a push. The companion keeps track of one
/// such request at a time (a login included), so no other is sent until this one is answered or given up.
struct RemoteWait {
    pk: [u8; 32],
    ask: Ask,
    /// The code the answer carries, for a binary request.
    tag: u32,
    /// Where a page of neighbours starts.
    offset: u16,
    deadline: Instant,
}

#[derive(PartialEq, Clone, Debug)]
pub enum Conn {
    Disconnected,
    Connecting(String),
    Connected,
}

/// A change asked of the radio, and whether it took.
#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub id: u64,
    /// What changed, as the log names it ("Tuning", "Channel 'Hike'").
    pub label: String,
    pub outcome: Outcome,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// Sent, or waiting its turn, with no answer yet.
    Waiting,
    /// The radio said it was done.
    Done,
    /// It did not take, and why.
    Failed(String),
}

/// How many changes are remembered: enough for every page that may still be waiting on one.
const CHANGES_KEPT: usize = 64;

/// What a request is for, beyond what the request itself says. It comes back with the answer.
#[derive(Debug)]
enum Purpose {
    /// The request says it all.
    Plain,
    /// Nothing is done with the answer, whatever it is.
    Quiet,
    /// Reading the device again after a change: only its record is replaced.
    Refresh,
    /// A change the user made, by its entry in `App::changes`: "{label}: done" once the radio accepts it.
    Change(u64),
    /// A change to the node itself, by its entry in `App::changes`: "{label}: saved", then the node's details are
    /// read again.
    NodeChange(u64),
    /// One of our messages going out.
    Send(ChatKey, u64),
    /// Asking about a node the radio just heard: whether it saved it decides contact or heard-only.
    NewNode(Box<Contact>),
    /// Removing a contact, by name.
    Removal(String),
    /// A request to a repeater, and for neighbours the page it asks for.
    Admin([u8; 32], Ask, u16),
    /// A command for a repeater's console.
    Command([u8; 32]),
}

/// How many times a direct message is sent before it is given up.
const MAX_ATTEMPTS: u8 = 3;

pub struct App {
    session: Session<Purpose>,
    pub conn: Conn,
    pub target: Option<Target>,
    /// When the current link came up (Unix seconds), and why the last one closed, for the Connection page.
    pub connected_since: Option<u64>,
    pub last_error: Option<String>,
    /// Messages are being fetched from the radio.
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
    /// Repeaters being looked after: what each said, and the console commands on their way.
    pub admins: HashMap<[u8; 32], Admin>,
    remote_wait: Option<RemoteWait>,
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
    /// Reloads asked for after a contact list arrived short, so a link that keeps losing frames does not loop.
    contact_retries: u8,
    /// Every contact this radio has had, on the server: see `store::KnownContact`.
    pub known: Vec<crate::store::KnownContact>,
    known_dirty: bool,
    /// Set when a message arrives; the UI clears it after alerting the user.
    pub attention: bool,

    // log + notices
    /// Recent diagnostic notes with the time each was made (most recent last), for Settings → Advanced → Activity log.
    pub log: VecDeque<(u64, String)>,
    pub toasts: VecDeque<(String, Instant)>,
    /// Changes asked of the radio, newest last, and how each went, so the page that asked can say whether it took.
    pub changes: VecDeque<Change>,
    next_change: u64,
    pub settings: Settings,
    /// Contacts whose direct messages are dropped.
    pub blocked_keys: Vec<[u8; 32]>,
    /// Sender names whose channel / room-server posts are dropped.
    pub blocked_names: Vec<String>,
    pub selected: Option<ChatKey>,
    /// The region each channel's messages are sent to, by channel key: a region name, or [`EVERYWHERE`]. A channel
    /// not listed uses the radio's default region.
    pub channel_regions: HashMap<[u8; 16], String>,
    /// The region the radio sends floods to now, as Farscape last set it; None until set on this link.
    send_scope: Option<SendScope>,
    /// Keep conversations on the radio: favourite the companions and rooms you write to, and add them back (as
    /// favourites) when the radio drops them. On unless turned off.
    pub keep_chats: bool,
    /// Contacts you took off the favourites yourself, which are then left alone until you favourite them again.
    pub keep_chats_off: HashSet<[u8; 32]>,
    /// Contacts already favourited or added back on this link, so a radio that refuses isn't asked again and again.
    kept_this_link: HashSet<[u8; 32]>,
}

/// A channel region meaning "no region": the channel's messages go everywhere, whatever the radio's default.
pub const EVERYWHERE: &str = "*";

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
        app.load_regions_and_keeping();
        app
    }

    fn load_regions_and_keeping(&mut self) {
        self.channel_regions = self
            .settings
            .get("channel_regions")
            .unwrap_or("")
            .lines()
            .filter_map(|l| {
                let (key, name) = l.split_once(' ')?;
                let name = if name == EVERYWHERE { name.to_string() } else { util::region_name(name)? };
                Some((util::unhex(key)?.try_into().ok()?, name))
            })
            .collect();
        self.keep_chats = self.settings.get("keep_chats") != Some("off");
        self.keep_chats_off = self.settings.get("keep_chats_off").unwrap_or("").split(',').filter_map(|h| util::unhex(h)?.try_into().ok()).collect();
    }

    fn build(wake: Arc<dyn Fn() + Send + Sync>) -> App {
        App {
            session: Session::new(wake),
            conn: Conn::Disconnected,
            target: None,
            connected_since: None,
            last_error: None,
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
            admins: HashMap::new(),
            remote_wait: None,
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
            contact_retries: 0,
            known: Vec::new(),
            known_dirty: false,
            attention: false,
            log: VecDeque::new(),
            toasts: VecDeque::new(),
            changes: VecDeque::new(),
            next_change: 0,
            settings: Settings::load(),
            blocked_keys: Vec::new(),
            blocked_names: Vec::new(),
            selected: None,
            channel_regions: HashMap::new(),
            send_scope: None,
            keep_chats: true,
            keep_chats_off: HashSet::new(),
            kept_this_link: HashSet::new(),
        }
    }

    // ------------------------------------------------------------ connection

    pub fn connect(&mut self, target: Target) {
        self.disconnect();
        self.note(format!("Connecting to {}", target.label()));
        self.conn = Conn::Connecting("Starting…".into());
        self.session.open(target.clone());
        self.target = Some(target);
    }

    pub fn disconnect(&mut self) {
        let was_open = self.session.is_open();
        let abandoned = self.session.close();
        if was_open {
            self.note("Disconnected".into());
        }
        self.link_down(abandoned);
        self.remotes.clear();
    }

    /// Forget what only holds while the link is up. Messages that never reached the radio are marked failed rather
    /// than left "Sending…" forever.
    fn link_down(&mut self, abandoned: Vec<Purpose>) {
        self.conn = Conn::Disconnected;
        self.connected_since = None;
        self.channel_cache_identity = None;
        self.confirmed_channels.clear();
        self.syncing = false;
        self.remote_wait = None;
        for admin in self.admins.values_mut() {
            admin.stop("Disconnected", now());
        }
        for purpose in abandoned {
            if let Purpose::Send(key, id) = purpose {
                self.set_status(key, id, Status::Failed);
            }
        }
        // Whatever was not answered by now never will be: the radio may or may not have it.
        let waiting: Vec<u64> = self.changes.iter().filter(|c| c.outcome == Outcome::Waiting).map(|c| c.id).collect();
        for id in waiting {
            self.settle(id, Err("the radio disconnected before answering, so it may not have been saved"));
        }
    }

    // ------------------------------------------------------------ a radio the page opened

    /// Frames waiting for the page to write to the radio.
    pub fn take_outgoing(&self) -> Vec<Vec<u8>> {
        self.session.take_outgoing()
    }

    /// A whole frame the page read from the radio; handled on the next `tick`.
    pub fn page_frame(&mut self, frame: Vec<u8>) {
        self.session.page_frame(frame);
    }

    /// The page lost the radio (unplugged, out of range, or closed by the visitor).
    pub fn page_closed(&mut self, error: Option<String>) {
        self.session.page_closed(error);
    }

    pub fn connected(&self) -> bool {
        self.conn == Conn::Connected
    }

    fn ask(&mut self, request: Request, purpose: Purpose) {
        self.session.enqueue(request, purpose);
    }

    fn on_connected(&mut self) {
        self.conn = Conn::Connected;
        self.connected_since = Some(now());
        self.last_error = None;
        self.note("Link up, querying device".into());
        self.contact_retries = 0;
        // Contacts stay listed through a reconnect; the radio's list replaces them once it has arrived in full.
        self.channels.clear();
        self.channel_cache_identity = None;
        self.confirmed_channels.clear();
        self.device = None;
        self.send_scope = None;
        self.kept_this_link.clear();
        self.last_channel_retry = Instant::now();
        self.ask(Request::DeviceQuery, Purpose::Plain);
        self.ask(Request::AppStart, Purpose::Plain);
        self.ask(Request::SetDeviceTime(now() as u32), Purpose::Quiet);
        self.ask(Request::GetBattery, Purpose::Plain);
        self.ask(Request::GetContacts, Purpose::Plain);
        // Channels are read once the device info says how many slots there are.
    }

    fn missing_channel_slots(&self) -> Vec<u8> {
        self.device.as_ref().map(|d| (0..d.max_channels.max(1)).filter(|i| !self.confirmed_channels.contains(i)).collect()).unwrap_or_default()
    }

    /// Whether every channel slot has been read from this radio, so a message on any channel can be told apart.
    pub fn channel_sync_ready(&self) -> bool {
        self.channel_cache_identity.is_some() && self.device.as_ref().is_some_and(|d| (0..d.max_channels.max(1)).all(|i| self.confirmed_channels.contains(&i)))
    }

    /// Send the next request the radio may have now. Messages wait until every channel slot is known, so each can be
    /// put in its conversation, and only one login or other request to a remote node is in progress at a time: the
    /// companion keeps track of one, and would drop the answer to the first.
    fn pump(&mut self) {
        if !self.connected() {
            return;
        }
        let remote_pending = self.remote_wait.is_some() || self.remotes.values().any(|r| r.login_deadline.is_some());
        let sync_ready = self.channel_sync_ready();
        let ready = |request: &Request, _: &Purpose| match request {
            Request::NextMessage => sync_ready,
            Request::Login { .. } | Request::RemoteStatus(_) | Request::RemoteTelemetry(_) | Request::RemoteBinary { .. } => !remote_pending,
            _ => true,
        };
        let Some((request, purpose)) = self.session.next(ready) else { return };
        if let (Request::SendChannelText { index, .. }, Purpose::Send(key @ ChatKey::Channel(secret), id)) = (&request, &purpose) {
            // The slot was checked when the message was written; it may have been changed since.
            if !self.channels.iter().any(|c| c.idx == *index && c.secret == *secret && self.confirmed_channels.contains(index)) {
                self.set_status(*key, *id, Status::Failed);
                self.note("Channel changed before queued message could be sent".into());
                return;
            }
        }
        if let Request::SetChannel { index, .. } = &request {
            // Until it is read back, the slot holds what the radio says, not what was cached.
            self.confirmed_channels.remove(index);
        }
        // The radio has one region for all its flood sends, so it is set just before each send that may flood:
        // the channel's region for a channel message, the default for anything to a contact.
        if let Some(scope) = self.scope_for(&request, &purpose).filter(|s| self.send_scope != Some(*s)) {
            self.session.put_back(request, purpose);
            self.send_scope = Some(scope);
            self.session.send(Request::SetSendScope(scope), Purpose::Quiet);
            return;
        }
        self.session.send(request, purpose);
    }

    /// The region a request should go out in, if it may flood and the radio can be told (protocol 8 and later).
    fn scope_for(&self, request: &Request, purpose: &Purpose) -> Option<SendScope> {
        let protocol = self.device.as_ref()?.protocol;
        if protocol < 8 {
            return None;
        }
        let scope = match (request, purpose) {
            (Request::SendChannelText { .. }, Purpose::Send(ChatKey::Channel(secret), _)) => self.channel_scope(secret, protocol),
            (Request::SendChannelText { .. } | Request::SendText { .. } | Request::Login { .. } | Request::RemoteStatus(_)
                | Request::RemoteTelemetry(_) | Request::RemoteBinary { .. }, _) => SendScope::Default,
            _ => return None,
        };
        // Nothing to undo: with no channel regions in use, the radio is left as it is.
        if scope == SendScope::Default && self.send_scope.is_none() && self.channel_regions.is_empty() {
            return None;
        }
        Some(scope)
    }

    fn channel_scope(&self, secret: &[u8; 16], protocol: u8) -> SendScope {
        match self.channel_regions.get(secret).map(String::as_str) {
            Some(EVERYWHERE) if protocol >= 12 => SendScope::Everywhere,
            Some(EVERYWHERE) | None => SendScope::Default,
            Some(name) => SendScope::Region(util::region_key(name)),
        }
    }

    /// Called regularly: handle what the radio sent, timers and retries, and send the next request.
    pub fn tick(&mut self) {
        self.save_contact_cache();
        for event in self.session.poll() {
            self.on_event(event);
        }
        self.check_acks();
        let instant = Instant::now();
        let nouns: Vec<([u8; 32], &'static str)> = self.remotes.keys().map(|pk| (*pk, self.node_noun(pk))).collect();
        for (pk, noun) in nouns {
            if let Some(remote) = self.remotes.get_mut(&pk) {
                remote.expire_login(instant, noun);
            }
        }
        self.tend_repeaters(instant);
        if self.connected() && self.last_poll.elapsed() > Duration::from_secs(60) {
            self.last_poll = Instant::now();
            self.ask(Request::GetBattery, Purpose::Plain);
            self.fetch_messages();
        }
        let only_fetches_queued = self.session.queued().all(|(request, _)| *request == Request::NextMessage);
        if self.connected() && !self.channel_sync_ready() && self.last_channel_retry.elapsed() >= Duration::from_secs(10) && !self.session.busy() && only_fetches_queued {
            self.last_channel_retry = Instant::now();
            if self.device.is_none() {
                self.ask(Request::DeviceQuery, Purpose::Plain);
            }
            if self.channel_cache_identity.is_none() {
                self.ask(Request::AppStart, Purpose::Plain);
            }
            for index in self.missing_channel_slots() {
                self.ask(Request::GetChannel(index), Purpose::Plain);
            }
            self.note("Channel verification incomplete; retrying before fetching queued messages".into());
        }
        self.pump();
        while self.toasts.front().is_some_and(|t| t.1.elapsed() > Duration::from_secs(6)) {
            self.toasts.pop_front();
        }
    }

    /// Start fetching the messages waiting on the radio, unless that is under way.
    fn fetch_messages(&mut self) {
        if !self.syncing {
            self.syncing = true;
            self.ask(Request::NextMessage, Purpose::Plain);
        }
    }

    // ------------------------------------------------------------ what the radio said

    fn on_event(&mut self, event: Event<Purpose>) {
        match event {
            Event::Status(text) => {
                if let Conn::Connecting(_) = self.conn {
                    self.conn = Conn::Connecting(text.clone());
                }
                self.note(text);
            }
            Event::Up => self.on_connected(),
            Event::Down { error, abandoned } => {
                self.link_down(abandoned);
                self.last_error = error.clone();
                match error {
                    Some(e) => {
                        self.note(format!("Connection closed: {e}"));
                        self.toast(format!("Connection lost: {e}"));
                    }
                    None => self.note("Connection closed".into()),
                }
            }
            Event::Answer { request, purpose, reply } => self.on_answer(request, purpose, reply),
            Event::Contacts(list) => self.on_contact_list(list),
            Event::Telemetry { prefix, data } => {
                if self.me.as_ref().is_some_and(|me| me.pubkey.starts_with(&prefix)) {
                    self.self_telemetry = telemetry::readings(&data);
                } else {
                    self.note(format!("Ignoring sensor readings from {}", hex(&prefix)));
                }
            }
            Event::NoAnswer { request, purpose } => {
                // Answers carry no request id: once one is missed, a late one could be taken for the next request's.
                self.note(format!("No reply to command ({}); reconnecting before retry", request.name()));
                match (&request, purpose) {
                    (Request::NextMessage, _) => self.syncing = false,
                    (Request::Login { to, .. }, _) => {
                        let remote = self.remote(*to);
                        remote.busy = None;
                        remote.login_error = Some("Companion did not acknowledge the login command.".into());
                    }
                    (_, Purpose::Send(key, id)) => self.set_status(key, id, Status::Failed),
                    (_, Purpose::Admin(pk, ask, _)) => self.admin(pk).ask_failed(ask, "The companion did not answer".into()),
                    (_, Purpose::Command(pk)) => self.admin(pk).refused("the companion did not answer", now()),
                    (_, Purpose::Change(id) | Purpose::NodeChange(id)) => self.settle(id, Err("the radio did not answer, so it may not have been saved")),
                    _ => {}
                }
                self.disconnect();
            }
            Event::Push(push) => self.on_push(push),
            Event::Stray(Reply::Channel { index, .. }) => self.note(format!("Ignoring late or mismatched channel response for slot {index}")),
            Event::Stray(_) => {}
            Event::Unreadable(frame) => self.note(format!("Malformed frame code {}: {}", frame.first().copied().unwrap_or(0), hex(&frame))),
        }
    }

    fn on_answer(&mut self, request: Request, purpose: Purpose, reply: Reply) {
        match reply {
            Reply::Error(code) => return self.on_refusal(request, purpose, error_text(code)),
            Reply::Disabled => return self.on_disabled(request, purpose),
            _ => {}
        }
        match (request, purpose, reply) {
            (_, Purpose::Quiet, _) => {}
            (Request::DeviceQuery, Purpose::Refresh, Reply::DeviceInfo(d)) => self.device = Some(d),
            (Request::DeviceQuery, _, Reply::DeviceInfo(d)) => self.on_device_info(d),
            (Request::AppStart, _, Reply::SelfInfo(me)) => self.on_self_info(me),
            (_, Purpose::NodeChange(id), Reply::Ok) => {
                self.settle(id, Ok("saved"));
                self.ask(Request::AppStart, Purpose::Plain);
            }
            (_, Purpose::Change(id), Reply::Ok) => self.settle(id, Ok("done")),
            (Request::RemoveContact(pk), Purpose::Removal(name), Reply::Ok) => {
                self.mark_removed(pk, "you");
                self.contacts.retain(|c| c.pubkey != pk);
                self.contacts_dirty = true;
                self.toast(format!("{name} removed from the radio"));
            }
            (Request::GetContact(_), Purpose::NewNode(heard), Reply::Contact(c)) => {
                if c.pubkey == heard.pubkey {
                    if self.contact(&c.pubkey).is_none() {
                        self.note(format!("Added {} ({}) from its advert", c.name, kind::name(c.kind)));
                    }
                    self.upsert_contact(c);
                } else {
                    self.heard_not_added(*heard);
                }
            }
            (Request::GetContact(_), _, Reply::Contact(c)) => self.upsert_contact(c),
            (Request::GetChannel(_), _, Reply::Channel { index, name, secret }) => self.on_channel(index, name, secret),
            (Request::NextMessage, _, Reply::Message(m)) => {
                self.on_message(m);
                self.ask(Request::NextMessage, Purpose::Plain);
            }
            // Channel data this app doesn't use: skip it and fetch on.
            (Request::NextMessage, _, Reply::ChannelData) => self.ask(Request::NextMessage, Purpose::Plain),
            (Request::NextMessage, _, Reply::NoMoreMessages) => self.syncing = false,
            (Request::GetBattery, _, Reply::Battery { millivolts, used_kb, total_kb }) => self.batt = Some((millivolts, used_kb, total_kb)),
            (Request::SendText { .. }, Purpose::Send(key, id), Reply::Sent { flood, ack, timeout_ms }) => {
                let wait = Duration::from_millis(u64::from(timeout_ms).max(4000) * 3 / 2);
                let mut track = false;
                if let Some(m) = self.msg_mut(key, id) {
                    m.ack = ack;
                    m.status = Status::Sent;
                    if ack != 0 {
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
            (Request::SendChannelText { .. }, Purpose::Send(key, id), Reply::Ok) => self.set_status(key, id, Status::Sent),
            (Request::Login { to, .. }, _, Reply::Sent { timeout_ms, .. }) => {
                let remote = self.remote(to);
                remote.busy = Some("Logging in…");
                remote.login_deadline = Some(Instant::now() + Duration::from_millis(u64::from(timeout_ms).max(5_000) + 2_000));
            }
            (Request::RemoteStatus(_) | Request::RemoteTelemetry(_) | Request::RemoteBinary { .. }, Purpose::Admin(pk, ask, offset), Reply::Sent { ack, timeout_ms, .. }) => {
                self.remote_wait = Some(RemoteWait { pk, ask, tag: ack, offset, deadline: Instant::now() + repeater::answer_wait(timeout_ms) });
            }
            (Request::SendText { .. }, Purpose::Command(pk), Reply::Sent { timeout_ms, .. }) => self.admin(pk).sent(timeout_ms, Instant::now()),
            (Request::GetAutoAdd, _, Reply::AutoAdd { config, max_hops }) => self.autoadd = Some((config, max_hops)),
            (Request::GetTuning, _, Reply::Tuning { rx_delay, airtime }) => self.tuning = Some((rx_delay, airtime)),
            (Request::GetFloodScope, _, Reply::FloodScope(scope)) => self.default_scope = Some(scope),
            (Request::GetCustomVars, _, Reply::CustomVars(vars)) => self.custom_vars = vars,
            (Request::GetRepeatFrequencies, _, Reply::RepeatFrequencies(ranges)) => self.repeat_freqs = ranges,
            (Request::GetDeviceTime, _, Reply::DeviceTime(t)) => self.device_clock = Some((t, now())),
            (Request::ExportPrivateKey, _, Reply::PrivateKey(key)) => self.private_key = Some(key),
            (Request::RunCommand(_), _, Reply::CommandOutput(output)) => {
                self.cli_log.extend(output.lines().map(str::to_string));
                while self.cli_log.len() > 500 {
                    self.cli_log.pop_front();
                }
            }
            (request, purpose, reply) => {
                // Never a key in the log.
                let shown = match reply {
                    Reply::PrivateKey(_) => "PrivateKey(…)".to_string(),
                    other => format!("{other:?}"),
                };
                self.note(format!("Unexpected reply {shown} to {}", request.name()));
                self.release(&request, purpose, "The companion gave an unexpected answer to the login command.");
            }
        }
    }

    /// Let go of what was waiting on a request the radio answered without doing it, so nothing is left stuck: a
    /// message fetch that would never finish, a message left "Sending…", a room login left "Logging in…".
    fn release(&mut self, request: &Request, purpose: Purpose, login_error: &str) {
        match (request, purpose) {
            (_, Purpose::NewNode(c)) => self.heard_not_added(*c),
            (Request::NextMessage, _) => self.syncing = false,
            (_, Purpose::Send(key, id)) => self.set_status(key, id, Status::Failed),
            (_, Purpose::Admin(pk, ask, _)) => self.admin(pk).ask_failed(ask, "The companion couldn't send the request".into()),
            (_, Purpose::Command(pk)) => self.admin(pk).refused("the companion couldn't send it", now()),
            (_, Purpose::Change(id) | Purpose::NodeChange(id)) => self.settle(id, Err("the radio gave an answer Farscape doesn't understand")),
            (Request::Login { to, .. }, _) => {
                let remote = self.remote(*to);
                remote.busy = None;
                remote.login_deadline = None;
                remote.login_error = Some(login_error.into());
            }
            _ => {}
        }
    }

    /// The radio refused a request.
    fn on_refusal(&mut self, request: Request, purpose: Purpose, why: &str) {
        match (&request, purpose) {
            // The radio's region is no longer known: it is set again before the next send.
            (Request::SetSendScope(_), _) => self.send_scope = None,
            (_, Purpose::Quiet) => {}
            // Not on the radio (or firmware without the look-up): heard, not added.
            (_, Purpose::NewNode(c)) => self.heard_not_added(*c),
            (Request::NextMessage, _) => self.syncing = false,
            (Request::GetChannel(_), _) => {}
            (_, Purpose::Send(key, id)) => {
                self.set_status(key, id, Status::Failed);
                self.toast(format!("Send failed: {why}"));
            }
            // Optional settings and look-ups: older firmware simply doesn't support them.
            (
                Request::GetAutoAdd
                | Request::GetTuning
                | Request::GetFloodScope
                | Request::GetCustomVars
                | Request::GetRepeatFrequencies
                | Request::GetDeviceTime
                | Request::GetContact(_),
                _,
            )
            | (_, Purpose::Refresh) => {}
            (Request::RunCommand(_), _) => self.toast(format!("Command failed: {why} (the local console needs firmware v1.18 or later)")),
            (Request::Login { to, .. }, _) => {
                let remote = self.remote(*to);
                remote.busy = None;
                remote.login_deadline = None;
                remote.login_error = Some(format!("Companion could not start login: {why}"));
            }
            (_, Purpose::Change(id) | Purpose::NodeChange(id)) => self.settle(id, Err(&format!("the radio refused it ({why})"))),
            (_, Purpose::Removal(name)) => self.toast(format!("Removing {name}: {why}")),
            (_, Purpose::Admin(pk, ask, _)) => self.admin(pk).ask_failed(ask, format!("The companion couldn't send the request: {why}")),
            (_, Purpose::Command(pk)) => self.admin(pk).refused(why, now()),
            (request, Purpose::Plain) => self.toast(format!("{}: {why}", request.name())),
        }
    }

    /// The radio's firmware has the feature a request needs switched off.
    fn on_disabled(&mut self, request: Request, purpose: Purpose) {
        // A node the radio can't be asked about is simply listed as heard.
        let looking_up_node = matches!(purpose, Purpose::NewNode(_));
        if let Purpose::Change(id) | Purpose::NodeChange(id) = purpose {
            return self.settle(id, Err("that feature is turned off in the radio's firmware"));
        }
        self.release(&request, purpose, "Room login is disabled in the radio firmware.");
        if !looking_up_node {
            self.toast("That feature is disabled in the radio firmware".into());
        }
    }

    fn on_device_info(&mut self, d: DeviceInfo) {
        self.note(format!("Device: {} {} ({}), protocol v{}", d.model, d.version, d.build_date, d.protocol));
        for index in 0..d.max_channels.max(1) {
            self.ask(Request::GetChannel(index), Purpose::Plain);
        }
        // Optional settings; older firmware answers "unsupported", which is ignored.
        self.ask(Request::GetAutoAdd, Purpose::Plain);
        self.ask(Request::GetTuning, Purpose::Plain);
        self.ask(Request::GetFloodScope, Purpose::Plain);
        self.ask(Request::GetCustomVars, Purpose::Plain);
        if d.repeat.is_some() {
            self.ask(Request::GetRepeatFrequencies, Purpose::Plain);
        }
        self.ask(Request::GetDeviceTime, Purpose::Plain);
        // Messages are fetched once the channels are known, so each can be put in its conversation.
        self.syncing = true;
        self.ask(Request::NextMessage, Purpose::Plain);
        self.device = Some(d);
    }

    fn on_self_info(&mut self, me: SelfInfo) {
        if self.channel_cache_identity != Some(me.pubkey) {
            self.confirmed_channels.clear();
            self.channels = crate::store::load_channels(&me.pubkey);
            self.channel_cache_identity = Some(me.pubkey);
        }
        if self.me.as_ref().map(|m| m.pubkey) != Some(me.pubkey) {
            // Another radio (or the first since starting): list the contacts it had last time until its own list
            // arrives.
            self.contacts = crate::store::load_contacts(&me.pubkey);
            self.contacts_dirty = false;
            self.known = crate::store::load_known_contacts(&me.pubkey);
            self.known_dirty = false;
            for c in self.contacts.clone() {
                self.remember_known(&c);
            }
            let (store, history, next) = Store::open(&me.pubkey);
            self.store = Some(store);
            self.chats = history.into_iter().map(|(k, msgs)| (k, Chat { msgs, unread: 0 })).collect();
            self.next_id = next;
            self.selected = None;
        }
        self.me = Some(me);
    }

    fn on_contact_list(&mut self, list: ContactList) {
        self.discovered.retain(|d| !list.contacts.iter().any(|c| c.pubkey == d.pubkey));
        if list.complete() {
            let dropped: Vec<_> = self.contacts.iter().filter(|c| !list.contacts.iter().any(|n| n.pubkey == c.pubkey)).map(|c| (c.pubkey, c.name.clone())).collect();
            for (pk, _) in &dropped {
                self.mark_removed(*pk, "radio");
                self.keep_dropped(*pk);
            }
            self.remember_dropped_names(dropped);
            for c in &list.contacts {
                self.remember_known(c);
            }
            self.contacts = list.contacts;
            self.contacts_dirty = true;
            self.contact_retries = 0;
            self.keep_conversations();
        } else {
            // Some of the list was lost on the way (a dropped or damaged frame): a contact missing from it may well
            // still be on the radio, so nothing is removed, and the list is read again.
            let arrived = list.contacts.len();
            self.note(match list.announced.filter(|_| list.started) {
                Some(count) => format!("The radio announced {count} contacts but {arrived} arrived; keeping the rest and reading the list again"),
                None => format!("The start of the contact list was lost ({arrived} arrived); keeping the rest and reading the list again"),
            });
            for c in list.contacts {
                self.upsert_contact(c);
            }
            if self.contact_retries < 2 {
                self.contact_retries += 1;
                self.ask(Request::GetContacts, Purpose::Plain);
            }
        }
        self.note(format!("{} contacts loaded", self.contacts.len()));
    }

    fn on_channel(&mut self, index: u8, name: String, secret: [u8; 16]) {
        self.confirmed_channels.insert(index);
        self.channels.retain(|c| c.idx != index);
        if !name.is_empty() || secret != [0; 16] {
            self.channels.push(Channel { idx: index, name, secret });
            self.channels.sort_by_key(|c| c.idx);
        }
        if let Some(identity) = self.channel_cache_identity {
            if let Err(err) = crate::store::save_channels(&identity, &self.channels) {
                self.note(format!("Could not save channel cache: {err}"));
            }
        }
    }

    fn on_push(&mut self, push: Push) {
        match push {
            Push::MessagesWaiting => self.fetch_messages(),
            Push::Delivered { ack, round_trip_ms } => {
                if let Some(pos) = self.awaiting_ack.iter().position(|(k, id)| self.msg_ref(*k, *id).is_some_and(|m| m.ack == ack)) {
                    let (key, id) = self.awaiting_ack.remove(pos);
                    self.set_status(key, id, Status::Delivered(round_trip_ms));
                }
            }
            // An advert from a node new to the radio. The radio sends this both when it has just saved the node as a
            // contact (auto-add) and when its settings kept it from saving it (manual add, a type it doesn't
            // auto-add, the hop limit or a full list), so ask it which: a saved node joins the contacts, others are
            // listed as heard. Firmware without the look-up answers with an error, which also means heard.
            Push::NewNode(c) => {
                let pk = c.pubkey;
                let purpose = if self.contact(&pk).is_some() { Purpose::Plain } else { Purpose::NewNode(Box::new(c)) };
                self.ask(Request::GetContact(pk), purpose);
            }
            // A contact was added or updated on the radio: fetch its current details.
            Push::Advert(pk) | Push::PathUpdated(pk) => {
                self.discovered.retain(|d| d.pubkey != pk);
                self.ask(Request::GetContact(pk), Purpose::Plain);
            }
            Push::ContactDeleted(pk) => {
                // The radio removed it by itself, usually to make room for a new contact when its list is full.
                self.mark_removed(pk, "radio");
                self.keep_dropped(pk);
                let dropped: Vec<_> = self.contacts.iter().filter(|c| c.pubkey == pk).map(|c| (c.pubkey, c.name.clone())).collect();
                self.remember_dropped_names(dropped);
                self.contacts.retain(|c| c.pubkey != pk);
                self.contacts_dirty = true;
            }
            Push::ContactsFull => self.toast("The radio's contact list is full".into()),
            Push::LoggedIn { prefix, admin, role } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let remote = self.remote(pk);
                    remote.logged_in = Some(admin);
                    remote.role = role;
                    remote.login_deadline = None;
                    remote.login_error = None;
                    remote.busy = None;
                    let name = self.name_of(&pk);
                    self.toast(format!("Logged in to {name}{}", if admin { " (admin)" } else { "" }));
                    if self.contact(&pk).is_some_and(|c| c.kind == kind::REPEATER) {
                        self.repeater_logged_in(pk, admin);
                    }
                }
            }
            Push::LoginFailed { prefix } => {
                if let Some(pk) = self.contact_by_prefix(&prefix).map(|c| c.pubkey) {
                    let noun = self.node_noun(&pk);
                    let remote = self.remote(pk);
                    remote.logged_in = None;
                    remote.role = None;
                    remote.login_deadline = None;
                    remote.login_error = Some(if noun == "repeater" {
                        "The repeater refused the login. Check the password.".into()
                    } else {
                        "Room server rejected login. Check the room password.".into()
                    });
                    remote.busy = None;
                    self.toast("Login failed – wrong password?".into());
                }
            }
            Push::StatusResponse { prefix, data } => match self.remote_wait.take() {
                Some(w) if w.ask == Ask::Status && w.pk.starts_with(&prefix) => {
                    let admin = self.admin(w.pk);
                    match repeater::read_status(&data) {
                        Some(status) => {
                            admin.status = Some((now(), status));
                            admin.answered(Ask::Status);
                        }
                        None => admin.ask_failed(Ask::Status, "The repeater's answer could not be read".into()),
                    }
                }
                other => self.remote_wait = other,
            },
            Push::BinaryResponse { tag, data } => match self.remote_wait.take() {
                Some(w) if w.tag == tag => self.on_binary_answer(w, &data),
                other => self.remote_wait = other,
            },
            Push::Heard { snr, packet } => self.match_repeat(&packet, snr),
            Push::Telemetry { prefix, data } => match self.remote_wait.take() {
                Some(w) if w.ask == Ask::Telemetry && w.pk.starts_with(&prefix) => {
                    let admin = self.admin(w.pk);
                    admin.telemetry = Some((now(), telemetry::readings(&data)));
                    admin.answered(Ask::Telemetry);
                }
                // Readings nobody asked for.
                other => self.remote_wait = other,
            },
            Push::Other(code) => self.note(format!("Unhandled push 0x{code:02x}")),
        }
    }

    fn on_message(&mut self, m: ReceivedMessage) {
        let (key, author, text) = match m.origin {
            Origin::Channel(index) => {
                if !self.confirmed_channels.contains(&index) {
                    self.note(format!("Message on unconfirmed channel {index}; channel could not be verified"));
                    return;
                }
                let Some(ch) = self.channels.iter().find(|c| c.idx == index) else {
                    self.note(format!("Message on unknown channel {index}: {}", m.text));
                    return;
                };
                // Channel posts carry their author in the text.
                let (author, text) = match m.text.split_once(": ") {
                    Some((a, t)) if a.len() <= 32 => (a.to_string(), t.to_string()),
                    _ => (String::new(), m.text.clone()),
                };
                (ChatKey::Channel(ch.secret), author, text)
            }
            Origin::Contact(prefix) if self.contact_by_prefix(&prefix).is_some_and(|c| c.kind == kind::REPEATER) => {
                // A repeater only ever answers console commands.
                let pk = self.contact_by_prefix(&prefix).expect("checked above").pubkey;
                let answered = self.admin(pk).reply(&m.text, now());
                // A change to who may log in, or to its neighbours, is read back so the page shows it.
                let worked = m.text.trim_start().get(..2).is_some_and(|s| s.eq_ignore_ascii_case("ok"));
                match answered.as_deref() {
                    Some(c) if worked && c.starts_with("setperm ") => self.repeater_ask(pk, Ask::Acl),
                    Some(c) if worked && c.starts_with("neighbor.remove ") => self.repeater_ask(pk, Ask::Neighbours),
                    _ => {}
                }
                return;
            }
            Origin::Contact(prefix) => {
                let pk = match self.contact_by_prefix(&prefix) {
                    Some(c) => c.pubkey,
                    // A companion the radio dropped keeps its conversation under its full key; a new message from it
                    // goes there rather than starting a second conversation under the six bytes the radio reports.
                    None => self
                        .chats
                        .keys()
                        .find_map(|k| match k {
                            ChatKey::Contact(pk) if pk.starts_with(&prefix) && pk[6..].iter().any(|&b| b != 0) => Some(*pk),
                            _ => None,
                        })
                        .unwrap_or_else(|| {
                            let mut pk = [0u8; 32];
                            pk[..6].copy_from_slice(&prefix);
                            pk
                        }),
                };
                // A room server names the member who posted.
                let author = match m.author {
                    Some(a) if self.me.as_ref().is_some_and(|me| me.pubkey[..4] == a) => "me".to_string(),
                    Some(a) => self.contacts.iter().find(|c| c.pubkey[..4] == a).map(|c| c.name.clone()).unwrap_or_else(|| hex(&a)),
                    None => String::new(),
                };
                (ChatKey::Contact(pk), author, m.text.clone())
            }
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
        // The same message can arrive by more than one path.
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
            txt_type: m.kind,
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

    /// Send again the direct messages whose delivery wasn't confirmed in time, or give them up.
    fn check_acks(&mut self) {
        let now = Instant::now();
        let mut i = 0;
        while i < self.awaiting_ack.len() {
            let (key, id) = self.awaiting_ack[i];
            let Some(m) = self.msg_ref(key, id) else {
                self.awaiting_ack.remove(i);
                continue;
            };
            if m.status != Status::Sent {
                self.awaiting_ack.remove(i);
                continue;
            }
            if m.deadline.is_none_or(|d| d > now) {
                i += 1;
                continue;
            }
            let (attempt, ts, kind, text) = (m.attempt + 1, m.ts, m.txt_type, m.text.clone());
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
                self.ask(Request::ResetPath(pk), Purpose::Quiet);
            }
            // Resend as the same kind of text (a repeater's CLI command stays one).
            self.ask(Request::SendText { kind, attempt, timestamp: ts, to: pk, text }, Purpose::Send(key, id));
        }
    }

    // ------------------------------------------------------------ user actions

    pub fn channel_confirmed(&self, secret: &[u8; 16]) -> bool {
        self.channels.iter().any(|c| &c.secret == secret && self.confirmed_channels.contains(&c.idx))
    }

    pub fn send_text(&mut self, key: ChatKey, body: &str) {
        let body = body.trim();
        if body.is_empty() || !self.connected() {
            return;
        }
        let timestamp = now() as u32;
        let (request, txt_type) = match key {
            ChatKey::Channel(secret) => {
                let Some(ch) = self.channels.iter().find(|c| c.secret == secret && self.confirmed_channels.contains(&c.idx)) else { return };
                (Request::SendChannelText { index: ch.idx, timestamp, text: body.to_string() }, text::PLAIN)
            }
            ChatKey::Contact(pk) => {
                // A repeater takes what it is sent as a command for its console.
                let kind = if self.contact(&pk).is_some_and(|c| c.kind == kind::REPEATER) { text::COMMAND } else { text::PLAIN };
                (Request::SendText { kind, attempt: 0, timestamp, to: pk, text: body.to_string() }, kind)
            }
        };
        let author = self.me.as_ref().map(|m| m.name.clone()).unwrap_or_default();
        let msg = Message {
            id: self.next_id,
            out: true,
            ts: timestamp,
            recv: now(),
            author,
            text: body.to_string(),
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
        self.ask(request, Purpose::Send(key, id));
        if let ChatKey::Contact(pk) = key {
            self.keep_favourite(pk);
        }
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
        let label = if flood { "Flood advert" } else { "Zero-hop advert" };
        let purpose = self.change(label);
        self.ask(Request::Advertise { flood }, purpose);
    }

    pub fn login(&mut self, pk: [u8; 32], password: &str) {
        let remote = self.remote(pk);
        remote.busy = Some("Logging in…");
        remote.login_error = None;
        if self.contact(&pk).is_some_and(|c| c.kind == kind::REPEATER) {
            let at = self.radio_now();
            let admin = self.admin(pk);
            admin.default_password = password == repeater::DEFAULT_PASSWORD;
            // The login carries the companion's clock; console commands after it must carry a newer time.
            admin.logged_in_at(at);
        }
        self.ask(Request::Login { to: pk, password: password.to_string() }, Purpose::Plain);
    }

    pub fn logout(&mut self, pk: [u8; 32]) {
        let remote = self.remote(pk);
        remote.logged_in = None;
        remote.role = None;
        remote.login_deadline = None;
        remote.login_error = None;
        remote.busy = None;
        if let Some(admin) = self.admins.get_mut(&pk) {
            admin.stop("Logged out", now());
        }
        self.ask(Request::Logout(pk), Purpose::Quiet);
    }

    /// Recognise our own outgoing messages being re-transmitted by relays.
    fn match_repeat(&mut self, raw: &[u8], snr: f32) {
        let Some(packet) = Packet::parse(raw) else { return };
        let Some(me) = self.me.as_ref() else { return };
        let my_prefix = format!("{}: ", me.name);
        let my_hash = me.pubkey[0];
        match packet.payload_type {
            payload::GROUP_TEXT if packet.flood => {
                let Some(relay) = packet.last_relay() else { return };
                let found = self.channels.iter().find_map(|ch| decrypt_channel_post(packet.payload, &ch.secret).map(|post| (ch.secret, post)));
                let Some((secret, (ts, text))) = found else { return };
                let Some(body) = text.strip_prefix(&my_prefix) else { return };
                let key = ChatKey::Channel(secret);
                let id = self.chats.get(&key).and_then(|c| c.msgs.iter().rev().find(|m| m.out && m.ts == ts && m.text == body).map(|m| m.id));
                if let Some(id) = id {
                    self.add_repeat(key, id, relay.to_vec(), snr);
                }
            }
            // A direct message from us (source hash) to a contact (destination hash): put it down to our latest
            // message to that contact sent within the last minute.
            payload::TEXT if packet.payload.len() >= 2 && packet.payload[1] == my_hash => {
                let dest = packet.payload[0];
                let t = now();
                let target = self
                    .chats
                    .iter()
                    .filter(|(k, _)| matches!(k, ChatKey::Contact(pk) if pk[0] == dest))
                    .filter_map(|(k, c)| c.msgs.iter().rev().find(|m| m.out && m.txt_type == text::PLAIN && t.saturating_sub(m.recv) < 60).map(|m| (*k, m.id, m.recv)))
                    .max_by_key(|x| x.2);
                let Some((key, id, _)) = target else { return };
                let relay = if packet.flood {
                    let Some(relay) = packet.last_relay() else { return };
                    relay.to_vec()
                } else {
                    // Along a set route each relay removes itself, so the relay heard is the hop just before what is
                    // left of the contact's route.
                    let ChatKey::Contact(pk) = key else { return };
                    match self.contact(&pk).map(|c| &c.path) {
                        Some(route) if route.is_known() => {
                            let left = packet.path.len() / packet.hash_size.max(1);
                            // The route's length is as the radio reports it; past the 64 bytes it keeps, the hop is
                            // unknown.
                            match route.hops().and_then(|hops| hops.checked_sub(left + 1)).and_then(|i| route.hop(i)) {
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

    // ------------------------------------------------------------ blocking

    /// Whether a message is hidden because its sender is blocked. Our own messages never are.
    pub fn is_blocked(&self, key: &ChatKey, m: &Message) -> bool {
        !m.out && (matches!(key, ChatKey::Contact(pk) if self.blocked_keys.contains(pk)) || (!m.author.is_empty() && self.blocked_names.contains(&m.author)))
    }

    /// Whether a companion is blocked.
    pub fn is_blocked_contact(&self, pk: &[u8; 32]) -> bool {
        self.blocked_keys.contains(pk)
    }

    fn save_blocked(&mut self) -> Result<(), &'static str> {
        let keys = self.blocked_keys.iter().map(|k| hex(k)).collect::<Vec<_>>().join(",");
        let names = self.blocked_names.join("\n");
        self.settings.set("blocked_keys", &keys);
        self.settings.set("blocked_names", &names);
        self.settings.save().map_err(|_| "Could not save the blocked list")
    }

    /// Block a companion or let it through again: its direct messages, and posts under its name in channels and
    /// rooms, are dropped from now on and hidden from the conversations they are already in.
    pub fn set_blocked_contact(&mut self, pk: [u8; 32], on: bool) -> Result<(), &'static str> {
        let name = self.contact(&pk).map(|c| c.name.clone()).or_else(|| self.known.iter().find(|k| k.pubkey == pk).map(|k| k.name.clone()));
        self.blocked_keys.retain(|k| *k != pk);
        if on {
            self.blocked_keys.push(pk);
        }
        if let Some(name) = name.filter(|n| !n.is_empty()) {
            self.blocked_names.retain(|n| *n != name);
            if on {
                self.blocked_names.push(name);
            }
        }
        self.save_blocked()?;
        self.note(format!("{} {}", if on { "Blocked" } else { "Unblocked" }, self.name_of(&pk)));
        Ok(())
    }

    /// Block a sender by the name it posts under, or let it through again. Companions on the radio with that name
    /// are blocked or unblocked with it.
    pub fn set_blocked_name(&mut self, name: &str, on: bool) -> Result<(), &'static str> {
        let name = name.trim();
        if name.is_empty() || name.len() > 64 || name.contains(['\n', '\r', '\0']) {
            return Err("Select a sender");
        }
        self.blocked_names.retain(|n| n != name);
        let keys: Vec<[u8; 32]> = self.contacts.iter().filter(|c| c.kind == kind::COMPANION && c.name == name).map(|c| c.pubkey).collect();
        self.blocked_keys.retain(|k| !keys.contains(k));
        if on {
            self.blocked_names.push(name.to_string());
            self.blocked_keys.extend(keys);
        }
        self.save_blocked()?;
        self.note(format!("{} {name}", if on { "Blocked" } else { "Unblocked" }));
        Ok(())
    }

    // ------------------------------------------------------------ repeaters

    /// What Farscape keeps for a repeater it looks after.
    pub fn admin(&mut self, pk: [u8; 32]) -> &mut Admin {
        self.admins.entry(pk).or_default()
    }

    /// Whether we are logged in to a node as an admin.
    pub fn is_admin_of(&self, pk: &[u8; 32]) -> bool {
        self.remotes.get(pk).and_then(|r| r.logged_in) == Some(true)
    }

    /// What a remote node is, for messages.
    fn node_noun(&self, pk: &[u8; 32]) -> &'static str {
        match self.contact(pk).map(|c| c.kind).or_else(|| self.known_kind(pk)) {
            Some(kind::REPEATER) => "repeater",
            Some(kind::SENSOR) => "sensor",
            _ => "room server",
        }
    }

    /// The time by the companion's clock as near as known: the host's, or the radio's if it was found to be ahead
    /// (it can't be set back). Logins carry the companion's time, and a repeater ignores commands older than its login.
    fn radio_now(&self) -> u32 {
        let ahead = self.device_clock.map_or(0, |(radio, local)| u64::from(radio).saturating_sub(local));
        (now() + ahead) as u32
    }

    /// After logging in to a repeater: read how it is doing, and as an admin its settings for the setup page.
    fn repeater_logged_in(&mut self, pk: [u8; 32], admin: bool) {
        let at = self.radio_now();
        let state = self.admin(pk);
        state.logged_in_at(at);
        if !admin {
            state.default_password = false;
        }
        self.repeater_ask(pk, Ask::Status);
        if admin {
            for command in repeater::read_commands(false) {
                self.admin(pk).command(&command);
            }
        }
    }

    /// Ask a repeater for its status, sensor readings, owner details, neighbours or access list. Asking again while
    /// the answer is on its way does nothing.
    pub fn repeater_ask(&mut self, pk: [u8; 32], ask: Ask) {
        if self.admin(pk).asking.contains(&ask) {
            return;
        }
        self.admin(pk).asked(ask);
        let request = match ask {
            Ask::Status => Request::RemoteStatus(pk),
            Ask::Telemetry => Request::RemoteTelemetry(pk),
            Ask::Owner => Request::RemoteBinary { to: pk, data: repeater::owner_request() },
            Ask::Acl => Request::RemoteBinary { to: pk, data: repeater::access_list_request() },
            Ask::Neighbours => return self.ask_neighbours(pk, 0),
        };
        self.ask(request, Purpose::Admin(pk, ask, 0));
    }

    fn ask_neighbours(&mut self, pk: [u8; 32], offset: u16) {
        let mut nonce = [0u8; 4];
        if util::random(&mut nonce).is_err() {
            nonce = (now() as u32 ^ u32::from(offset)).to_le_bytes();
        }
        self.ask(Request::RemoteBinary { to: pk, data: repeater::neighbours_request(offset, nonce) }, Purpose::Admin(pk, Ask::Neighbours, offset));
    }

    fn on_binary_answer(&mut self, wait: RemoteWait, data: &[u8]) {
        let at = now();
        let admin = self.admin(wait.pk);
        match wait.ask {
            Ask::Owner => {
                admin.owner = Some((at, repeater::read_owner(data)));
                admin.answered(Ask::Owner);
            }
            Ask::Acl => {
                admin.acl = Some((at, repeater::read_access_list(data)));
                admin.answered(Ask::Acl);
            }
            Ask::Neighbours => {
                if let Some(next) = admin.neighbours_page(wait.offset, data, at) {
                    self.ask_neighbours(wait.pk, next);
                }
            }
            Ask::Status | Ask::Telemetry => {}
        }
    }

    /// Queue a command for a repeater's console. Only an admin's commands are answered.
    pub fn repeater_command(&mut self, pk: [u8; 32], command: &str) -> Result<(), &'static str> {
        if !self.is_admin_of(&pk) {
            return Err("Log in to the repeater as an admin to use its console");
        }
        self.admin(pk).command(command);
        Ok(())
    }

    /// Read a repeater's settings: the ones setting it up needs, or the rest.
    pub fn repeater_read_settings(&mut self, pk: [u8; 32], advanced: bool) -> Result<(), &'static str> {
        if !self.is_admin_of(&pk) {
            return Err("Log in to the repeater as an admin to read its settings");
        }
        let admin = self.admin(pk);
        admin.advanced_read |= advanced;
        for command in repeater::read_commands(advanced) {
            admin.command(&command);
        }
        Ok(())
    }

    /// Change a repeater's settings, each checked first: nothing is sent unless every value can be used.
    pub fn repeater_change(&mut self, pk: [u8; 32], changes: &[(String, String)]) -> Result<usize, String> {
        if !self.is_admin_of(&pk) {
            return Err("Log in to the repeater as an admin to change its settings".into());
        }
        let commands = changes.iter().map(|(key, value)| repeater::set_command(key, value).map_err(|why| why.to_string())).collect::<Result<Vec<_>, _>>()?;
        let admin = self.admin(pk);
        for command in &commands {
            admin.command(command);
        }
        Ok(commands.len())
    }

    /// Requests and commands for repeaters: give up on answers that are overdue, and send each repeater its next
    /// console command once the last is answered.
    fn tend_repeaters(&mut self, instant: Instant) {
        if self.remote_wait.as_ref().is_some_and(|w| instant >= w.deadline) {
            let wait = self.remote_wait.take().expect("checked above");
            let name = self.name_of(&wait.pk);
            let console = self.is_admin_of(&wait.pk);
            let admin = self.admin(wait.pk);
            admin.ask_failed(wait.ask, format!("No answer from {name}"));
            // Firmware that can't list its neighbours on request still lists them on its console.
            if wait.ask == Ask::Neighbours && wait.offset == 0 && console {
                admin.asked(Ask::Neighbours);
                admin.command("neighbors");
            }
        }
        let at = now();
        for admin in self.admins.values_mut() {
            admin.expire(instant, at);
        }
        if !self.connected() {
            return;
        }
        let stamp = self.radio_now();
        let ready: Vec<[u8; 32]> = self.admins.iter().filter(|(pk, a)| !a.waiting() && a.pending().next().is_some() && self.is_admin_of(pk)).map(|(pk, _)| *pk).collect();
        for pk in ready {
            if let Some((timestamp, text)) = self.admin(pk).next_command(stamp, at) {
                self.ask(Request::SendText { kind: text::COMMAND, attempt: 0, timestamp, to: pk, text }, Purpose::Command(pk));
            }
        }
    }

    // ------------------------------------------------------------ device settings

    pub fn save_autoadd(&mut self, config: u8, max_hops: u8) {
        let purpose = self.change("Contact auto-add settings");
        self.ask(Request::SetAutoAdd { config, max_hops }, purpose);
        self.ask(Request::GetAutoAdd, Purpose::Plain);
    }
    pub fn save_tuning(&mut self, rx_delay_x1000: u32, airtime_x1000: u32) {
        let purpose = self.change("Tuning");
        self.ask(Request::SetTuning { rx_delay: rx_delay_x1000, airtime: airtime_x1000 }, purpose);
        self.ask(Request::GetTuning, Purpose::Plain);
    }
    pub fn save_scope(&mut self, name: Option<&str>) {
        let scope = name.and_then(util::region_name).map(|n| {
            let key = util::region_key(&n);
            (n, key)
        });
        let purpose = self.change("Region");
        self.ask(Request::SetFloodScope(scope), purpose);
        self.ask(Request::GetFloodScope, Purpose::Plain);
    }
    /// Sets the region a channel's messages go to: a region name, [`EVERYWHERE`], or empty for the radio's default.
    /// Kept by Farscape, not the radio, so it can be set with no radio connected.
    pub fn set_channel_region(&mut self, secret: [u8; 16], region: &str) -> Result<(), &'static str> {
        let region = region.trim();
        match region {
            "" => {
                self.channel_regions.remove(&secret);
            }
            EVERYWHERE => {
                self.channel_regions.insert(secret, EVERYWHERE.to_string());
            }
            name => {
                let name = util::region_name(name).ok_or("A region name is 1 to 30 characters")?;
                self.channel_regions.insert(secret, name);
            }
        }
        let mut lines: Vec<String> = self.channel_regions.iter().map(|(k, n)| format!("{} {n}", util::hex(k))).collect();
        lines.sort();
        self.settings.set("channel_regions", &lines.join("\n"));
        self.settings.save().map_err(|_| "Could not save the channel's region")?;
        let name = self.channels.iter().find(|c| c.secret == secret).map_or_else(|| "a channel".to_string(), |c| c.name.clone());
        self.note(match self.channel_regions.get(&secret).map(String::as_str) {
            None => format!("{name} sends in the radio's default region"),
            Some(EVERYWHERE) => format!("{name} sends with no region"),
            Some(r) => format!("{name} sends in region #{r}"),
        });
        Ok(())
    }

    /// The region a channel's messages go to: Some(name), Some([`EVERYWHERE`]), or None for the radio's default.
    pub fn channel_region(&self, secret: &[u8; 16]) -> Option<&str> {
        self.channel_regions.get(secret).map(String::as_str)
    }

    /// Turns keeping conversations on the radio on or off.
    pub fn set_keep_chats(&mut self, on: bool) -> Result<(), &'static str> {
        self.keep_chats = on;
        self.settings.set("keep_chats", if on { "" } else { "off" });
        self.settings.save().map_err(|_| "Could not save the setting")?;
        if on {
            self.keep_conversations();
        }
        Ok(())
    }

    fn save_keep_chats_off(&mut self) {
        let mut keys: Vec<String> = self.keep_chats_off.iter().map(|pk| util::hex(pk)).collect();
        keys.sort();
        self.settings.set("keep_chats_off", &keys.join(","));
        let _ = self.settings.save();
    }

    /// Whether Farscape keeps this contact on the radio: a companion or room you have written to, unless you took it off
    /// the favourites yourself.
    fn kept(&self, pk: &[u8; 32], kind: u8) -> bool {
        self.keep_chats
            && (kind == kind::COMPANION || kind == kind::ROOM)
            && !self.keep_chats_off.contains(pk)
            && self.chats.get(&ChatKey::Contact(*pk)).is_some_and(|c| c.msgs.iter().any(|m| m.out))
    }

    /// Favourites a kept contact that isn't yet, once per link.
    fn keep_favourite(&mut self, pk: [u8; 32]) {
        let Some(mut c) = self.contact(&pk).cloned() else { return };
        if c.is_favourite() || !self.kept(&pk, c.kind) || !self.kept_this_link.insert(pk) {
            return;
        }
        c.flags |= 1;
        self.note(format!("{} marked as a favourite, so the radio keeps your conversation", c.name));
        self.ask(Request::SaveContact(c), Purpose::Quiet);
        self.ask(Request::GetContact(pk), Purpose::Plain);
    }

    /// Favourites every contact Farscape keeps that the radio has but not as a favourite.
    fn keep_conversations(&mut self) {
        if !self.connected() || !self.keep_chats {
            return;
        }
        let keys: Vec<[u8; 32]> = self.contacts.iter().filter(|c| !c.is_favourite()).map(|c| c.pubkey).collect();
        for pk in keys {
            self.keep_favourite(pk);
        }
    }

    /// Puts a kept contact the radio dropped back on it, as a favourite so it isn't dropped again. Once per link.
    fn keep_dropped(&mut self, pk: [u8; 32]) {
        let Some(mut c) = self.contact(&pk).cloned() else { return };
        if !self.connected() || !self.kept(&pk, c.kind) || !self.kept_this_link.insert(pk) {
            return;
        }
        c.flags |= 1;
        self.note(format!("The radio dropped {}; added it back as a favourite to keep your conversation", c.name));
        self.ask(Request::SaveContact(c), Purpose::Quiet);
        self.ask(Request::GetContact(pk), Purpose::Plain);
    }

    pub fn save_custom_var(&mut self, name: &str, value: &str) {
        let purpose = self.change(name);
        self.ask(Request::SetCustomVar { name: name.to_string(), value: value.to_string() }, purpose);
        self.ask(Request::GetCustomVars, Purpose::Plain);
    }
    pub fn save_path_hash_mode(&mut self, mode: u8) {
        let purpose = self.change("Path hash size");
        self.ask(Request::SetPathHashMode(mode), purpose);
        self.ask(Request::DeviceQuery, Purpose::Refresh);
    }
    pub fn read_device_clock(&mut self) {
        self.ask(Request::GetDeviceTime, Purpose::Plain);
    }
    pub fn request_self_telemetry(&mut self) {
        self.ask(Request::SelfTelemetry, Purpose::Plain);
    }
    pub fn export_private_key(&mut self) {
        self.ask(Request::ExportPrivateKey, Purpose::Plain);
    }
    pub fn import_private_key(&mut self, key: [u8; 64]) {
        let purpose = self.node_change("Private key");
        self.ask(Request::ImportPrivateKey(key), purpose);
        self.ask(Request::GetContacts, Purpose::Plain);
    }
    pub fn factory_reset(&mut self) {
        self.session.send_now(&Request::FactoryReset);
        self.toast("Factory reset requested – the radio will erase its settings and restart".into());
    }
    pub fn run_cli(&mut self, command: &str) {
        self.cli_log.push_back(format!("> {command}"));
        self.ask(Request::RunCommand(command.to_string()), Purpose::Plain);
    }

    pub fn set_channel(&mut self, idx: u8, name: &str, secret: [u8; 16]) {
        // A channel leaving its slot keeps its name for the history it leaves behind.
        if let Some(old) = self.channels.iter().find(|c| c.idx == idx && (name.is_empty() || c.secret != secret)).map(|c| (c.secret, c.name.clone())) {
            if let Some(s) = &mut self.store {
                s.remember_name(&ChatKey::Channel(old.0), &old.1);
            }
        }
        let label = if name.is_empty() { format!("Removing the channel in slot {idx}") } else { format!("Channel '{name}'") };
        let purpose = self.change(label);
        self.ask(Request::SetChannel { index: idx, name: name.to_string(), secret }, purpose);
        self.ask(Request::GetChannel(idx), Purpose::Plain);
    }

    pub fn free_channel_slot(&self) -> Option<u8> {
        let max = self.device.as_ref().map(|d| d.max_channels).unwrap_or(8);
        (0..max).find(|i| !self.channels.iter().any(|c| c.idx == *i))
    }

    pub fn save_name(&mut self, name: &str) {
        let purpose = self.node_change("Name");
        self.ask(Request::SetName(name.to_string()), purpose);
    }
    pub fn save_location(&mut self, lat: f64, lon: f64) {
        let purpose = self.node_change("Location");
        self.ask(Request::SetLocation { lat, lon }, purpose);
    }
    pub fn save_radio(&mut self, freq_khz: u32, bw_hz: u32, sf: u8, cr: u8, repeat: Option<bool>) {
        let purpose = self.node_change("Radio parameters");
        self.ask(Request::SetRadio { freq_khz, bw_hz, sf, cr, repeat }, purpose);
        if repeat.is_some() {
            self.ask(Request::DeviceQuery, Purpose::Refresh);
        }
    }
    pub fn save_tx_power(&mut self, dbm: i8) {
        let purpose = self.node_change("Transmit power");
        self.ask(Request::SetTxPower(dbm), purpose);
    }
    pub fn save_other(&mut self, manual_add: u8, telemetry: u8, loc_policy: u8, multi_acks: u8) {
        let purpose = self.node_change("Preferences");
        self.ask(Request::SetPreferences { manual_add, telemetry, location_policy: loc_policy, multi_acks }, purpose);
    }
    pub fn save_pin(&mut self, pin: u32) {
        let purpose = self.change("BLE PIN (takes effect after reboot)");
        self.ask(Request::SetPin(pin), purpose);
    }
    pub fn reboot(&mut self) {
        self.session.send_now(&Request::Reboot);
        self.toast("Reboot requested".into());
    }
    pub fn sync_clock(&mut self) {
        let purpose = self.change("Clock sync");
        self.ask(Request::SetDeviceTime(now() as u32), purpose);
    }
    pub fn refresh_contacts(&mut self) {
        self.ask(Request::GetContacts, Purpose::Plain);
    }

    /// Remove a contact from the radio; it leaves the contact list once the radio confirms.
    pub fn remove_contact(&mut self, pubkey: [u8; 32], name: &str) {
        if let Some(s) = &mut self.store {
            s.remember_name(&ChatKey::Contact(pubkey), name);
        }
        self.ask(Request::RemoveContact(pubkey), Purpose::Removal(name.to_string()));
    }

    /// Delete a conversation's message history, here and on disk. Returns how many messages it held.
    pub fn clear_history(&mut self, key: ChatKey) -> usize {
        let count = self.chats.remove(&key).map_or(0, |c| c.msgs.len());
        self.awaiting_ack.retain(|(k, _)| *k != key);
        if let Some(s) = &mut self.store {
            s.clear(&key);
        }
        count
    }

    /// Add a node heard advertising (but not added by the radio) as a contact, with the route it was heard on.
    pub fn add_discovered(&mut self, pubkey: [u8; 32]) -> bool {
        let Some(c) = self.discovered.iter().find(|d| d.pubkey == pubkey).cloned() else { return false };
        let label = format!("Contact {} added", c.name);
        let purpose = self.change(label);
        self.ask(Request::SaveContact(c), purpose);
        self.ask(Request::GetContact(pubkey), Purpose::Plain);
        true
    }

    /// Forget a node heard advertising without adding it.
    pub fn dismiss_discovered(&mut self, pubkey: [u8; 32]) {
        self.discovered.retain(|d| d.pubkey != pubkey);
    }

    /// Mark a contact as a favourite (contact flag bit 0), which the radio keeps when it overwrites old contacts.
    /// You choosing: taking a contact off the favourites also stops Farscape favouriting it for you.
    pub fn set_favourite(&mut self, pubkey: [u8; 32], favourite: bool) -> bool {
        let Some(mut c) = self.contact(&pubkey).cloned() else { return false };
        if favourite == self.keep_chats_off.contains(&pubkey) {
            if favourite { self.keep_chats_off.remove(&pubkey) } else { self.keep_chats_off.insert(pubkey) };
            self.save_keep_chats_off();
        }
        c.flags = if favourite { c.flags | 1 } else { c.flags & !1 };
        let label = format!("{} {}", c.name, if favourite { "marked as a favourite" } else { "no longer a favourite" });
        let purpose = self.change(label);
        self.ask(Request::SaveContact(c), purpose);
        self.ask(Request::GetContact(pubkey), Purpose::Plain);
        true
    }

    /// Forget a contact's learned route, so the next message floods and finds a new one.
    pub fn reset_contact_path(&mut self, pubkey: [u8; 32]) -> bool {
        let Some(name) = self.contact(&pubkey).map(|c| c.name.clone()) else { return false };
        let purpose = self.change(format!("Route to {name} reset"));
        self.ask(Request::ResetPath(pubkey), purpose);
        self.ask(Request::GetContact(pubkey), Purpose::Plain);
        true
    }

    /// Adds the contact a business card describes, then hands the radio the card's signed advert so it keeps it as if
    /// heard over the air (with its location and the advert it can share on). Adding first means the contact is saved
    /// whatever the radio's own rules for adding new contacts.
    pub fn add_contact_card(&mut self, card: &ContactCard, raw: &[u8]) {
        if self.contact(&card.pubkey).is_none() {
            let c = Contact { lat: card.lat, lon: card.lon, ..Contact::new(card.pubkey, card.kind, &card.name) };
            let purpose = self.change(format!("Contact {} added", card.name));
            self.ask(Request::SaveContact(c), purpose);
        }
        self.ask(Request::ImportContact(raw.to_vec()), Purpose::Quiet);
        self.ask(Request::GetContact(card.pubkey), Purpose::Plain);
    }

    /// Add a contact to the radio from its public key, then read it back so it appears once stored.
    pub fn add_contact(&mut self, pubkey: [u8; 32], name: &str, kind: u8) {
        let purpose = self.change(format!("Contact {name} added"));
        self.ask(Request::SaveContact(Contact::new(pubkey, kind, name)), purpose);
        self.ask(Request::GetContact(pubkey), Purpose::Plain);
    }

    // ------------------------------------------------------------ helpers

    pub fn note(&mut self, text: String) {
        if self.log.len() >= 300 {
            self.log.pop_front();
        }
        self.log.push_back((now(), text));
    }

    /// Start keeping track of a change the radio is about to be asked for.
    fn change(&mut self, label: impl Into<String>) -> Purpose {
        Purpose::Change(self.new_change(label.into()))
    }
    /// A change to the node itself: its details are read again once the radio accepts it.
    fn node_change(&mut self, label: impl Into<String>) -> Purpose {
        Purpose::NodeChange(self.new_change(label.into()))
    }
    fn new_change(&mut self, label: String) -> u64 {
        self.next_change += 1;
        self.changes.push_back(Change { id: self.next_change, label, outcome: Outcome::Waiting });
        while self.changes.len() > CHANGES_KEPT {
            self.changes.pop_front();
        }
        self.next_change
    }
    /// The number the next change will get: the ones asked for after this are `changes_since` it.
    pub fn next_change_id(&self) -> u64 {
        self.next_change + 1
    }
    pub fn changes_since(&self, first: u64) -> Vec<u64> {
        (first..=self.next_change).collect()
    }
    /// Record how a change went, in the log too.
    fn settle(&mut self, id: u64, outcome: Result<&str, &str>) {
        let Some(change) = self.changes.iter_mut().find(|c| c.id == id) else { return };
        change.outcome = match outcome {
            Ok(_) => Outcome::Done,
            Err(why) => Outcome::Failed(why.to_string()),
        };
        let text = format!("{}: {}", change.label, outcome.unwrap_or_else(|why| why));
        self.toast(text);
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
        self.contact(pk)
            .map(|c| c.name.clone())
            .or_else(|| self.store.as_ref().and_then(|s| s.names.get(&ChatKey::Contact(*pk)).cloned()))
            .unwrap_or_else(|| format!("Unknown {}", hex(&pk[..6])))
    }

    pub fn chat_title(&self, key: &ChatKey) -> String {
        match key {
            ChatKey::Channel(s) => self
                .channels
                .iter()
                .find(|c| &c.secret == s)
                .map(|c| c.name.clone())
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
        if self.contact(&c.pubkey).is_some() {
            return;
        }
        self.note(format!("Discovered {} ({}), not added", c.name, kind::name(c.kind)));
        self.discovered.retain(|d| d.pubkey != c.pubkey);
        self.discovered.insert(0, c);
        self.discovered.truncate(100);
    }

    fn upsert_contact(&mut self, c: Contact) {
        self.remember_known(&c);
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
            if self.chats.get(&key).is_some_and(|c| !c.msgs.is_empty()) {
                if let Some(s) = &mut self.store {
                    s.remember_name(&key, &name);
                }
            }
        }
    }

    /// Records a contact that is on the radio: its current name and type, and that it is no longer removed.
    fn remember_known(&mut self, c: &Contact) {
        match self.known.iter_mut().find(|k| k.pubkey == c.pubkey) {
            Some(k) => {
                if k.name != c.name || k.kind != c.kind || k.removed.is_some() {
                    k.name = c.name.clone();
                    k.kind = c.kind;
                    k.removed = None;
                    self.known_dirty = true;
                }
            }
            None => {
                self.known.push(crate::store::KnownContact { pubkey: c.pubkey, kind: c.kind, name: c.name.clone(), removed: None });
                self.known_dirty = true;
            }
        }
    }

    /// Notes that a contact left the radio, and who removed it ("radio" or "you").
    fn mark_removed(&mut self, pk: [u8; 32], by: &str) {
        if let Some(c) = self.contact(&pk).cloned() {
            self.remember_known(&c);
        }
        let Some(k) = self.known.iter_mut().find(|k| k.pubkey == pk) else { return };
        if k.removed.is_some() {
            return;
        }
        k.removed = Some((now(), by.to_string()));
        self.known_dirty = true;
        if by == "radio" {
            let (name, kind) = (k.name.clone(), k.kind);
            self.note(format!("The radio removed {name} ({}) from its contacts", kind::name(kind)));
        }
    }

    /// The type a contact had, from the record of every contact the radio has had.
    pub fn known_kind(&self, pk: &[u8; 32]) -> Option<u8> {
        self.known.iter().find(|k| &k.pubkey == pk).map(|k| k.kind)
    }

    /// Adds a removed contact back to the radio, under its last name and type.
    pub fn restore_contact(&mut self, pk: [u8; 32]) -> Result<(), &'static str> {
        if self.contact(&pk).is_some() {
            return Err("That contact is already on the radio");
        }
        let k = self.known.iter().find(|k| k.pubkey == pk).ok_or("That contact is not known")?.clone();
        self.add_contact(k.pubkey, &k.name, k.kind);
        Ok(())
    }

    /// Forgets a contact that is no longer on the radio.
    pub fn forget_known(&mut self, pk: [u8; 32]) -> Result<(), &'static str> {
        if self.contact(&pk).is_some() {
            return Err("That contact is on the radio; remove it first");
        }
        let before = self.known.len();
        self.known.retain(|k| k.pubkey != pk);
        if self.known.len() == before {
            return Err("That contact is not known");
        }
        self.known_dirty = true;
        Ok(())
    }

    /// Writes the contact list to this radio's cache. Only once a radio's history is open, so tests never write.
    fn save_contact_cache(&mut self) {
        if self.known_dirty && self.store.is_some() {
            if let Some(pubkey) = self.me.as_ref().map(|m| m.pubkey) {
                self.known_dirty = false;
                if let Err(e) = crate::store::save_known_contacts(&pubkey, &self.known) {
                    self.note(format!("Could not save the record of contacts: {e}"));
                }
            }
        }
        if !self.contacts_dirty || self.store.is_none() {
            return;
        }
        let Some(pubkey) = self.me.as_ref().map(|m| m.pubkey) else { return };
        self.contacts_dirty = false;
        if let Err(e) = crate::store::save_contacts(&pubkey, &self.contacts) {
            self.note(format!("Could not save the contact list: {e}"));
        }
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
pub(crate) mod tests {
    use super::*;
    use crate::radio::protocol::tests::contact_frame;
    use crate::radio::session::ANSWER_TIMEOUT;
    use std::sync::mpsc::Receiver;

    pub(crate) fn test_app() -> App {
        unsafe { std::env::set_var("XDG_DATA_HOME", std::env::temp_dir().join("mc-app-test")) };
        let mut app = App::new(Arc::new(|| {}));
        app.me = Some(SelfInfo { name: "Desk Node".into(), pubkey: [0xD1; 32], ..Default::default() });
        app
    }

    /// A test app with a link up that goes nowhere; returns what is sent on it.
    fn connected_app() -> (App, Receiver<Vec<u8>>) {
        let mut app = test_app();
        let sent = app.session.fake_link();
        app.conn = Conn::Connected;
        (app, sent)
    }

    impl App {
        /// A frame from the radio.
        fn receive(&mut self, frame: &[u8]) {
            if let Some(event) = self.session.receive(frame) {
                self.on_event(event);
            }
        }

        /// Have `request` wait for its answer.
        fn sent(&mut self, request: Request, purpose: Purpose) {
            self.session.sent(request, purpose, Duration::ZERO);
        }

        /// Take the last queued request `pick` accepts, as if it had been sent.
        fn send_queued(&mut self, pick: impl Fn(&Request) -> bool) -> Request {
            let queue = self.session.queue_mut();
            let index = queue.iter().rposition(|(r, _)| pick(r)).expect("such a request is queued");
            let (request, purpose) = queue.remove(index).unwrap();
            self.sent(request.clone(), purpose);
            request
        }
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
            txt_type: text::PLAIN,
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

    /// The radio hears a packet over the air.
    fn heard(app: &mut App, raw: Vec<u8>) {
        let mut f = vec![0x88, 24, (-80i8) as u8];
        f.extend(raw);
        app.receive(&f);
    }

    /// A connected app with these contacts saved and these nodes heard but not added, for tests elsewhere.
    pub(crate) fn app_with_contacts(saved: &[([u8; 32], &str)], heard: &[([u8; 32], &str)]) -> App {
        let (mut app, _sent) = connected_app();
        for &(pk, name) in saved {
            hear(&mut app, pk, kind::COMPANION, name, &[], true);
        }
        for &(pk, name) in heard {
            hear(&mut app, pk, kind::COMPANION, name, &[], false);
        }
        app
    }

    /// The radio pushes a new node's advert, then answers the look-up that follows: with the contact when it saved
    /// the node (`saved`), or not found when it didn't.
    pub(crate) fn hear(app: &mut App, pk: [u8; 32], kind: u8, name: &str, path: &[u8], saved: bool) {
        app.receive(&contact_frame(0x8A, pk, kind, name, path));
        app.send_queued(|r| *r == Request::GetContact(pk));
        if saved {
            app.receive(&contact_frame(3, pk, kind, name, path));
        } else {
            app.receive(&[1, 2]);
        }
    }

    /// The requests waiting to go to the radio.
    pub(crate) fn queued_commands(app: &App) -> Vec<Request> {
        app.session.queued().map(|(r, _)| r.clone()).collect()
    }

    fn waiting(app: &App) -> Option<&Request> {
        app.session.waiting().map(|(r, _)| r)
    }

    #[test]
    fn pending_login_holds_other_logins_but_not_message_fetches() {
        let (mut app, sent) = connected_app();
        app.channel_cache_identity = Some([0xD1; 32]);
        app.device = Some(DeviceInfo { max_channels: 1, ..Default::default() });
        app.confirmed_channels.insert(0);
        app.login([2; 32], "fixture");
        app.login([3; 32], "fixture");
        app.ask(Request::NextMessage, Purpose::Plain);
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::Login { to: [2; 32], password: "fixture".into() }.encode());
        // The companion accepts the first login: the room's answer is awaited.
        app.receive(&[6, 0, 1, 0, 0, 0, 0x88, 0x13, 0, 0]);
        assert!(app.remotes[&[2; 32]].login_deadline.is_some());
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::NextMessage.encode(), "the message fetch overtakes the second login");
        app.receive(&[10]);
        app.pump();
        assert!(sent.try_recv().is_err(), "the second login waits");
        app.remote([2; 32]).login_deadline = None;
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::Login { to: [3; 32], password: "fixture".into() }.encode());
    }

    #[test]
    fn room_login_without_reply_clears_busy_and_reports_timeout() {
        let now = Instant::now();
        let mut remote = Remote { busy: Some("Logging in…"), login_deadline: Some(now), ..Default::default() };
        remote.expire_login(now, "room server");
        assert_eq!(remote.busy, None);
        assert_eq!(remote.login_error.as_deref(), Some("No reply from the room server. Check reachability and try again."));
    }

    #[test]
    fn a_new_advert_joins_the_contacts_when_the_radio_saved_the_node() {
        let (mut app, _sent) = connected_app();
        let (dan, rex, old) = ([0x31; 32], [0x32; 32], [0x33; 32]);
        // Auto-add saved this companion: the radio pushes it as a new advert all the same.
        hear(&mut app, dan, kind::COMPANION, "Dan", &[], true);
        assert_eq!(app.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Dan"], "a saved companion is a contact");
        assert!(app.discovered.is_empty(), "and not listed as heard, not added");
        // A repeater the auto-add settings left out: the radio doesn't have it.
        hear(&mut app, rex, kind::REPEATER, "Rex", &[], false);
        assert_eq!(app.discovered.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Rex"]);
        assert_eq!(app.contacts.len(), 1);
        // Firmware without the look-up says the command is unsupported: listed as heard, as before.
        app.receive(&contact_frame(0x8A, old, kind::COMPANION, "Old", &[]));
        app.send_queued(|r| *r == Request::GetContact(old));
        app.receive(&[1, 1]);
        assert_eq!(app.discovered.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Old", "Rex"]);
        // A known contact's advert only refreshes it.
        app.receive(&contact_frame(0x8A, dan, kind::COMPANION, "Dan", &[]));
        assert!(matches!(app.session.queued().last(), Some((Request::GetContact(pk), Purpose::Plain)) if *pk == dan));
        assert_eq!(app.discovered.len(), 2);
    }

    #[test]
    fn nodes_heard_but_not_added_can_be_added_with_their_route() {
        let (mut app, _sent) = connected_app();
        let carol = [0x77; 32];
        hear(&mut app, carol, kind::COMPANION, "Carol", &[0x5A], false);
        assert_eq!(app.discovered.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Carol"], "heard, not added");
        assert!(app.add_discovered(carol));
        let queued = queued_commands(&app);
        let Some(Request::SaveContact(added)) = queued.iter().find(|r| matches!(r, Request::SaveContact(_))) else { panic!("an add command") };
        assert_eq!((added.pubkey, added.kind, added.path.hashes()), (carol, kind::COMPANION, &[0x5A][..]), "kind and the route it was heard on");
        assert!(queued.contains(&Request::GetContact(carol)), "read back once stored");
        let stored = app.discovered[0].clone();
        app.upsert_contact(stored);
        assert!(app.discovered.is_empty(), "once a contact, it leaves the heard list");
        assert!(!app.add_discovered([0x99; 32]), "only nodes that were heard");
    }

    /// A connected app speaking `protocol`, with one confirmed channel.
    fn app_with_channel(protocol: u8, secret: [u8; 16]) -> (App, Receiver<Vec<u8>>) {
        let (mut app, sent) = connected_app();
        app.channel_regions.clear();
        app.device = Some(DeviceInfo { max_channels: 1, protocol, ..Default::default() });
        app.channels.push(Channel { idx: 0, name: "#hike".into(), secret });
        app.confirmed_channels.insert(0);
        (app, sent)
    }

    #[test]
    fn a_channel_region_is_set_just_before_its_messages_and_undone_for_contacts() {
        let secret = [0x31; 16];
        let (mut app, sent) = app_with_channel(14, secret);
        let bob = [0x44; 32];
        hear(&mut app, bob, kind::COMPANION, "Bob", &[], true);
        while sent.try_recv().is_ok() {}
        app.set_channel_region(secret, "#north").unwrap();
        assert_eq!(app.channel_region(&secret), Some("north"), "kept without the #");

        app.send_text(ChatKey::Channel(secret), "hello");
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::SetSendScope(SendScope::Region(util::region_key("north"))).encode());
        app.receive(&[0]);
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 3, "then the message");
        app.receive(&[0]);

        // A second message in the same region doesn't set it again.
        app.send_text(ChatKey::Channel(secret), "again");
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 3);
        app.receive(&[0]);

        // A message to a contact goes back to the radio's default region first.
        app.keep_chats = false;
        app.send_text(ChatKey::Contact(bob), "hi Bob");
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::SetSendScope(SendScope::Default).encode());
    }

    #[test]
    fn no_region_needs_newer_firmware_and_old_firmware_is_left_alone() {
        let secret = [0x32; 16];
        let (mut app, sent) = app_with_channel(12, secret);
        app.set_channel_region(secret, EVERYWHERE).unwrap();
        app.send_text(ChatKey::Channel(secret), "everyone");
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::SetSendScope(SendScope::Everywhere).encode());

        let (mut app, sent) = app_with_channel(11, secret);
        app.set_channel_region(secret, EVERYWHERE).unwrap();
        app.send_text(ChatKey::Channel(secret), "everyone");
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::SetSendScope(SendScope::Default).encode(), "protocol 11 has no unscoped sends");

        let (mut app, sent) = app_with_channel(7, secret);
        app.set_channel_region(secret, "north").unwrap();
        app.send_text(ChatKey::Channel(secret), "hello");
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 3, "firmware before protocol 8 just sends");

        let (mut app, sent) = app_with_channel(14, secret);
        app.send_text(ChatKey::Channel(secret), "hello");
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 3, "with no regions in use the radio is left as it is");
        assert!(app.set_channel_region(secret, &"x".repeat(31)).is_err());
        app.set_channel_region(secret, "north").unwrap();
        app.set_channel_region(secret, "").unwrap();
        assert_eq!(app.channel_region(&secret), None);
    }

    #[test]
    fn writing_to_a_contact_favourites_it_unless_you_unfavourited_it() {
        let (mut app, _sent) = connected_app();
        app.keep_chats = true;
        app.keep_chats_off.clear();
        let (bob, rep) = ([0x46; 32], [0x47; 32]);
        hear(&mut app, bob, kind::COMPANION, "Bob", &[], true);
        hear(&mut app, rep, kind::REPEATER, "Hilltop", &[], true);
        app.send_text(ChatKey::Contact(bob), "hi");
        let saves = |app: &App| queued_commands(app).into_iter().filter_map(|r| match r { Request::SaveContact(c) => Some(c), _ => None }).collect::<Vec<_>>();
        assert!(matches!(&saves(&app)[..], [c] if c.pubkey == bob && c.is_favourite()));
        app.send_text(ChatKey::Contact(rep), "ver");
        assert_eq!(saves(&app).len(), 1, "a repeater's console isn't a conversation");

        // Taking it off the favourites yourself is respected.
        let (mut app, _sent) = connected_app();
        app.keep_chats = true;
        app.keep_chats_off.clear();
        hear(&mut app, bob, kind::COMPANION, "Bob", &[], true);
        assert!(app.set_favourite(bob, false));
        app.send_text(ChatKey::Contact(bob), "hi");
        assert!(saves(&app).iter().all(|c| !c.is_favourite()));
        assert!(app.set_favourite(bob, true));
        assert!(!app.keep_chats_off.contains(&bob), "favouriting it again hands it back");
    }

    #[test]
    fn a_kept_conversation_the_radio_drops_is_added_back_as_a_favourite() {
        let (mut app, _sent) = connected_app();
        app.keep_chats = true;
        app.keep_chats_off.clear();
        let (bob, ann) = ([0x48; 32], [0x49; 32]);
        hear(&mut app, bob, kind::COMPANION, "Bob", &[], true);
        hear(&mut app, ann, kind::COMPANION, "Ann", &[], true);
        outgoing(&mut app, ChatKey::Contact(bob), 100, "hi");
        app.receive(&{
            let mut f = vec![0x8F];
            f.extend(bob);
            f
        });
        let queued = queued_commands(&app);
        assert!(queued.iter().any(|r| matches!(r, Request::SaveContact(c) if c.pubkey == bob && c.is_favourite() && c.name == "Bob")));
        app.receive(&{
            let mut f = vec![0x8F];
            f.extend(ann);
            f
        });
        assert!(!queued_commands(&app).iter().any(|r| matches!(r, Request::SaveContact(c) if c.pubkey == ann)), "never written to");

        // With keeping turned off, nothing is added back.
        let (mut app, _sent) = connected_app();
        app.keep_chats = true;
        hear(&mut app, bob, kind::COMPANION, "Bob", &[], true);
        outgoing(&mut app, ChatKey::Contact(bob), 100, "hi");
        app.keep_chats = false;
        app.receive(&{
            let mut f = vec![0x8F];
            f.extend(bob);
            f
        });
        assert!(!queued_commands(&app).iter().any(|r| matches!(r, Request::SaveContact(_))), "off: nothing added back");
    }

    #[test]
    fn favourites_set_the_contact_flag() {
        let (mut app, _sent) = connected_app();
        let bob = [0x44; 32];
        hear(&mut app, bob, kind::COMPANION, "Bob", &[], true);
        assert!(app.set_favourite(bob, true));
        let queued = queued_commands(&app);
        let Some(Request::SaveContact(saved)) = queued.iter().rev().find(|r| matches!(r, Request::SaveContact(_))) else { panic!("a save") };
        assert!(saved.is_favourite());
        assert!(!app.set_favourite([0x55; 32], true), "only saved contacts");
    }

    #[test]
    fn a_message_from_a_dropped_companion_joins_its_kept_conversation() {
        let mut app = app_with_contacts(&[], &[]);
        let ann = [0x11; 32];
        app.chats.entry(ChatKey::Contact(ann)).or_default().msgs.push(Message {
            id: 1,
            out: false,
            ts: 1,
            recv: 1,
            author: "Ann".into(),
            text: "kept".into(),
            status: Status::Received,
            txt_type: 0,
            snr: None,
            path_len: 0,
            ack: 0,
            attempt: 0,
            deadline: None,
            repeats: Vec::new(),
        });
        let mut frame = vec![16, 28, 0, 0];
        frame.extend_from_slice(&ann[..6]);
        frame.extend_from_slice(&[0xFF, 0]);
        frame.extend_from_slice(&1000u32.to_le_bytes());
        frame.extend_from_slice(b"back again");
        app.sent(Request::NextMessage, Purpose::Plain);
        app.receive(&frame);
        assert_eq!(app.chats[&ChatKey::Contact(ann)].msgs.last().map(|m| m.text.as_str()), Some("back again"));
        assert_eq!(app.chats.len(), 1, "no second conversation under the short key");
    }

    #[test]
    fn a_business_card_adds_the_contact_and_imports_its_advert() {
        let mut app = app_with_contacts(&[], &[]);
        let raw = crate::radio::packet::tests::sample_card("Ann");
        let card = crate::radio::packet::read_contact_card(&raw).unwrap();
        app.add_contact_card(&card, &raw);
        let queued = queued_commands(&app);
        assert!(matches!(&queued[..], [Request::SaveContact(_), Request::ImportContact(card), Request::GetContact(_)] if *card == raw));
    }

    #[test]
    fn contacts_stay_listed_through_a_reconnect() {
        let mut app = app_with_contacts(&[([0x11; 32], "Alice")], &[]);
        app.on_connected();
        assert_eq!(app.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Alice"], "a reconnect does not empty the list");
        assert!(queued_commands(&app).contains(&Request::GetContacts), "the radio's list is still fetched to replace it");
    }

    #[test]
    fn a_full_contact_reload_drops_contacts_the_radio_no_longer_has() {
        let (mut app, _sent) = connected_app();
        for (pk, name) in [([0x11; 32], "Alice"), ([0x22; 32], "Gone")] {
            hear(&mut app, pk, kind::COMPANION, name, &[], true);
        }
        app.sent(Request::GetContacts, Purpose::Plain);
        app.receive(&[2, 1, 0, 0, 0]);
        app.receive(&contact_frame(3, [0x11; 32], kind::COMPANION, "Alice", &[]));
        assert_eq!(app.contacts.len(), 2, "the list is replaced only once complete");
        app.receive(&[4]);
        assert_eq!(app.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Alice"]);
    }

    #[test]
    fn a_contact_list_that_arrives_short_removes_nothing_and_is_read_again() {
        let (mut app, _sent) = connected_app();
        for (pk, name) in [([0x11; 32], "Alice"), ([0x22; 32], "Bob")] {
            hear(&mut app, pk, kind::COMPANION, name, &[], true);
        }
        app.session.queue_mut().clear();
        app.sent(Request::GetContacts, Purpose::Plain);
        app.receive(&[2, 3, 0, 0, 0]);
        app.receive(&contact_frame(3, [0x11; 32], kind::COMPANION, "Alice", &[]));
        app.receive(&contact_frame(3, [0x33; 32], kind::ROOM, "Hut", &[]));
        app.receive(&[4]);
        let mut names: Vec<_> = app.contacts.iter().map(|c| c.name.as_str()).collect();
        names.sort();
        assert_eq!(names, ["Alice", "Bob", "Hut"], "two of three arrived: Bob is kept, Hut is added");
        assert!(app.known.iter().all(|k| k.removed.is_none()), "nothing is marked removed");
        assert_eq!(queued_commands(&app), [Request::GetContacts], "the list is read again");
        // A link that keeps losing frames is not asked forever.
        for _ in 0..3 {
            app.session.queue_mut().clear();
            app.sent(Request::GetContacts, Purpose::Plain);
            app.receive(&[2, 9, 0, 0, 0]);
            app.receive(&[4]);
        }
        assert!(queued_commands(&app).is_empty(), "two more tries at most");
    }

    #[test]
    fn a_contact_list_missing_its_start_is_merged_and_read_again() {
        let (mut app, _sent) = connected_app();
        hear(&mut app, [0x11; 32], kind::COMPANION, "Alice", &[], true);
        app.session.queue_mut().clear();
        app.sent(Request::GetContacts, Purpose::Plain);
        app.receive(&contact_frame(3, [0x22; 32], kind::COMPANION, "Bob", &[]));
        app.receive(&[4]);
        assert_eq!(app.contacts.len(), 2, "Alice is kept");
        assert_eq!(queued_commands(&app), [Request::GetContacts]);
    }

    #[test]
    fn contacts_the_radio_drops_are_remembered_and_can_be_added_back_or_forgotten() {
        let (mut app, _sent) = connected_app();
        for (pk, kind, name) in [([0x11; 32], kind::COMPANION, "Alice"), ([0x22; 32], kind::ROOM, "Hut"), ([0x33; 32], kind::REPEATER, "Hill")] {
            hear(&mut app, pk, kind, name, &[], true);
        }
        // The radio overwrites the room to make room for a new contact.
        app.receive(&{
            let mut f = vec![0x8F];
            f.extend([0x22; 32]);
            f
        });
        assert!(app.contact(&[0x22; 32]).is_none());
        let hut = app.known.iter().find(|k| k.pubkey == [0x22; 32]).unwrap();
        assert_eq!((hut.kind, hut.removed.as_ref().map(|r| r.1.as_str())), (kind::ROOM, Some("radio")));
        assert!(app.log.iter().any(|(_, line)| line == "The radio removed Hut (Room server) from its contacts"), "logged");
        assert_eq!(app.known_kind(&[0x22; 32]), Some(kind::ROOM), "still known as a room");
        // A full reload without the repeater: removed by the radio too.
        app.session.queue_mut().clear();
        app.sent(Request::GetContacts, Purpose::Plain);
        app.receive(&[2, 1, 0, 0, 0]);
        app.receive(&contact_frame(3, [0x11; 32], kind::COMPANION, "Alice", &[]));
        app.receive(&[4]);
        let hill = app.known.iter().find(|k| k.pubkey == [0x33; 32]).unwrap();
        assert_eq!(hill.removed.as_ref().map(|r| r.1.as_str()), Some("radio"), "listed as removed by the radio");
        // Removing one yourself is recorded as yours, and does not count as the radio's doing.
        app.sent(Request::RemoveContact([0x11; 32]), Purpose::Removal("Alice".into()));
        app.receive(&[0]);
        assert_eq!(app.known.iter().find(|k| k.pubkey == [0x11; 32]).unwrap().removed.as_ref().unwrap().1, "you");
        // Adding the room back asks the radio for it under its old name and type; once it answers, it is not removed.
        app.session.queue_mut().clear();
        assert!(app.restore_contact([0x22; 32]).is_ok());
        let queued = queued_commands(&app);
        let Some(Request::SaveContact(added)) = queued.iter().find(|r| matches!(r, Request::SaveContact(_))) else { panic!("an add") };
        assert_eq!((added.pubkey, added.kind, added.name.as_str()), ([0x22; 32], kind::ROOM, "Hut"));
        app.sent(Request::GetContact([0x22; 32]), Purpose::Plain);
        app.receive(&contact_frame(3, [0x22; 32], kind::ROOM, "Hut", &[]));
        assert!(app.known.iter().find(|k| k.pubkey == [0x22; 32]).unwrap().removed.is_none());
        assert!(app.restore_contact([0x22; 32]).is_err(), "already on the radio");
        assert!(app.forget_known([0x22; 32]).is_err(), "on the radio: not forgotten");
        assert!(app.forget_known([0x33; 32]).is_ok());
        assert!(app.known.iter().all(|k| k.pubkey != [0x33; 32]));
        assert!(app.forget_known([0x33; 32]).is_err());
    }

    #[test]
    fn retrying_a_failed_message_sends_it_again_and_drops_the_failed_copy() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Contact([0x42; 32]);
        let sent = outgoing(&mut app, key, 100, "are you there");
        assert!(!app.retry_text(key, sent), "only failed messages are retried");
        let failed = outgoing(&mut app, key, 200, "hello room");
        app.set_status(key, failed, Status::Failed);
        assert!(app.retry_text(key, failed));
        let msgs = &app.chats[&key].msgs;
        assert!(msgs.iter().all(|m| m.id != failed), "the failed copy is gone");
        let resent = msgs.last().unwrap();
        assert_eq!((resent.text.as_str(), resent.status, resent.out), ("hello room", Status::Pending, true));
        assert!(resent.id > failed);
        assert!(resent.ts > 200, "sent again now");
        let resent_id = resent.id;
        assert!(app.session.queued().any(|(_, p)| matches!(p, Purpose::Send(k, id) if *k == key && *id == resent_id)));
        assert!(!app.retry_text(key, failed), "a retried message cannot be retried twice");
        let again = outgoing(&mut app, key, 300, "offline");
        app.set_status(key, again, Status::Failed);
        app.conn = Conn::Disconnected;
        assert!(!app.retry_text(key, again));
        assert!(app.chats[&key].msgs.iter().any(|m| m.id == again), "kept when it could not be sent");
    }

    #[test]
    fn timed_out_channel_request_invalidates_connection_before_next_command() {
        let (mut app, sent) = connected_app();
        app.channel_cache_identity = Some([0xD1; 32]);
        app.device = Some(DeviceInfo { max_channels: 1, ..Default::default() });
        app.session.sent(Request::GetChannel(0), Purpose::Plain, ANSWER_TIMEOUT);
        app.ask(Request::NextMessage, Purpose::Plain);
        app.tick();
        assert_eq!(app.conn, Conn::Disconnected);
        assert!(!app.session.is_open(), "the link is closed rather than risk a late answer");
        assert!(sent.try_recv().is_err());
    }

    #[test]
    fn queued_channel_message_is_not_sent_after_slot_changes() {
        let (mut app, sent) = connected_app();
        let key = ChatKey::Channel([5; 16]);
        let id = outgoing(&mut app, key, 100, "hello");
        app.channels.push(Channel { idx: 0, name: "replacement".into(), secret: [6; 16] });
        app.confirmed_channels.insert(0);
        app.ask(Request::SendChannelText { index: 0, timestamp: 100, text: "hello".into() }, Purpose::Send(key, id));
        app.pump();
        assert!(sent.try_recv().is_err());
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
    }

    #[test]
    fn disabled_reply_releases_pending_sends_sync_and_logins() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Contact([4; 32]);
        let id = outgoing(&mut app, key, 100, "hello");
        app.chats.get_mut(&key).unwrap().msgs.last_mut().unwrap().status = Status::Pending;
        app.sent(Request::SendText { kind: text::PLAIN, attempt: 0, timestamp: 100, to: [4; 32], text: "hello".into() }, Purpose::Send(key, id));
        app.receive(&[15]);
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
        app.syncing = true;
        app.sent(Request::NextMessage, Purpose::Plain);
        app.receive(&[15]);
        assert!(!app.syncing);
        app.login([3; 32], "pw");
        app.send_queued(|r| matches!(r, Request::Login { .. }));
        app.receive(&[15]);
        let remote = &app.remotes[&[3; 32]];
        assert_eq!(remote.busy, None);
        assert!(remote.login_error.is_some());
    }

    #[test]
    fn an_unexpected_reply_leaves_nothing_stuck() {
        let (mut app, _sent) = connected_app();
        // A message fetch answered with a code this version doesn't know: fetching can start again later.
        app.syncing = true;
        app.sent(Request::NextMessage, Purpose::Plain);
        app.receive(&[99]);
        assert!(!app.syncing);
        app.session.queue_mut().clear();
        app.receive(&[0x83]);
        assert!(queued_commands(&app).contains(&Request::NextMessage), "messages waiting are fetched again");
        // A direct message answered with a plain OK instead of its delivery code: failed, so it can be sent again.
        let key = ChatKey::Contact([4; 32]);
        let id = outgoing(&mut app, key, 100, "hello");
        app.chats.get_mut(&key).unwrap().msgs.last_mut().unwrap().status = Status::Pending;
        app.sent(Request::SendText { kind: text::PLAIN, attempt: 0, timestamp: 100, to: [4; 32], text: "hello".into() }, Purpose::Send(key, id));
        app.receive(&[0]);
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
        // A room login answered with a plain OK: no longer "Logging in…".
        app.login([3; 32], "pw");
        app.send_queued(|r| matches!(r, Request::Login { .. }));
        app.receive(&[0]);
        let remote = &app.remotes[&[3; 32]];
        assert_eq!(remote.busy, None);
        assert!(remote.login_error.as_deref().is_some_and(|e| e.contains("unexpected answer")));
        assert!(app.log.iter().any(|(_, line)| line.starts_with("Unexpected reply Ok to Login")));
    }

    #[test]
    fn late_channel_response_does_not_consume_a_different_command() {
        let (mut app, _sent) = connected_app();
        app.sent(Request::GetChannel(1), Purpose::Plain);
        let mut late = vec![18, 0];
        late.extend([0u8; 32]);
        late.extend([0u8; 16]);
        app.receive(&late);
        assert_eq!(waiting(&app), Some(&Request::GetChannel(1)));
        assert!(app.log.back().is_some_and(|(_, text)| text.contains("slot 0")));
    }

    #[test]
    fn channel_edit_revokes_confirmation_when_write_is_dispatched() {
        let (mut app, sent) = connected_app();
        app.channel_cache_identity = Some([0xD1; 32]);
        app.device = Some(DeviceInfo { max_channels: 1, ..Default::default() });
        app.channels.push(Channel { idx: 0, name: "old".into(), secret: [5; 16] });
        app.confirmed_channels.insert(0);
        app.set_channel(0, "new", [6; 16]);
        assert!(app.channel_confirmed(&[5; 16]));
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::SetChannel { index: 0, name: "new".into(), secret: [6; 16] }.encode());
        assert!(!app.channel_confirmed(&[5; 16]));
        assert!(!app.channel_sync_ready());
    }

    #[test]
    fn send_uses_verified_slot_when_cached_slots_share_a_key() {
        let (mut app, _sent) = connected_app();
        app.channels = vec![Channel { idx: 0, name: "old".into(), secret: [7; 16] }, Channel { idx: 1, name: "current".into(), secret: [7; 16] }];
        app.confirmed_channels.insert(1);
        app.send_text(ChatKey::Channel([7; 16]), "hello");
        assert!(matches!(queued_commands(&app).last(), Some(Request::SendChannelText { index: 1, .. })));
    }

    #[test]
    fn timeout_retries_slot_before_fetching_radio_queue() {
        let (mut app, sent) = connected_app();
        app.channel_cache_identity = Some([0xE8; 32]);
        app.device = Some(DeviceInfo { max_channels: 2, ..Default::default() });
        app.confirmed_channels.insert(0);
        app.ask(Request::NextMessage, Purpose::Plain);
        app.syncing = true;
        app.last_channel_retry = Instant::now() - Duration::from_secs(11);
        app.tick();
        assert_eq!(sent.try_recv().unwrap(), Request::GetChannel(1).encode());
        assert!(sent.try_recv().is_err());
        // The slot doesn't answer: it is asked again ten seconds on, and still before the messages are fetched.
        app.session.close();
        let sent = app.session.fake_link();
        app.ask(Request::NextMessage, Purpose::Plain);
        app.last_channel_retry = Instant::now() - Duration::from_secs(11);
        app.tick();
        assert_eq!(sent.try_recv().unwrap(), Request::GetChannel(1).encode());
        app.receive(&{
            let mut f = vec![18, 1];
            f.extend(b"one");
            f.extend([0; 29]);
            f.extend([1; 16]);
            f
        });
        app.tick();
        assert_eq!(sent.try_recv().unwrap(), Request::NextMessage.encode());
        let _ = std::fs::remove_file(crate::util::data_dir().join(format!("channels-{}.json", util::hex(&[0xE8; 32]))));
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
        let (mut app, sent) = connected_app();
        app.channel_cache_identity = Some([0xD1; 32]);
        app.device = Some(DeviceInfo { max_channels: 2, ..Default::default() });
        app.confirmed_channels.insert(0);
        app.ask(Request::NextMessage, Purpose::Plain);
        app.ask(Request::GetChannel(1), Purpose::Plain);
        assert!(!app.channel_sync_ready());
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::GetChannel(1).encode(), "the slot goes first");
        app.receive(&{
            let mut f = vec![18, 1];
            f.extend([0; 48]);
            f
        });
        assert!(app.channel_sync_ready());
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::NextMessage.encode());
        let _ = std::fs::remove_file(crate::util::data_dir().join(format!("channels-{}.json", util::hex(&[0xD1; 32]))));
    }

    #[test]
    fn reconnect_restores_cache_and_partial_channel_replies_preserve_other_slots() {
        let (mut app, _sent) = connected_app();
        let key = [0xE7; 32];
        let info = SelfInfo { name: "cache test".into(), pubkey: key, ..Default::default() };
        let _ = std::fs::remove_file(crate::util::data_dir().join(format!("channels-{}.json", util::hex(&key))));
        let channel = |app: &mut App, index: u8, name: &str, secret: [u8; 16]| {
            app.on_answer(Request::GetChannel(index), Purpose::Plain, Reply::Channel { index, name: name.into(), secret });
        };
        app.on_connected();
        app.on_answer(Request::AppStart, Purpose::Plain, Reply::SelfInfo(info.clone()));
        channel(&mut app, 1, "one", [1; 16]);
        channel(&mut app, 2, "two", [2; 16]);
        app.on_connected();
        app.on_answer(Request::AppStart, Purpose::Plain, Reply::SelfInfo(info));
        assert_eq!(app.channels.len(), 2);
        assert!(!app.channel_confirmed(&[1; 16]));
        assert!(!app.channel_confirmed(&[2; 16]));
        app.send_text(ChatKey::Channel([2; 16]), "must not send");
        assert!(!app.chats.contains_key(&ChatKey::Channel([2; 16])));
        channel(&mut app, 1, "updated", [3; 16]);
        assert_eq!(app.channels.len(), 2);
        assert_eq!(app.channels[0].name, "updated");
        assert!(app.channel_confirmed(&[3; 16]));
        assert!(!app.channel_confirmed(&[2; 16]));
        assert_eq!(crate::store::load_channels(&key).len(), 2);
        channel(&mut app, 1, "", [0; 16]);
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
        let post = crate::radio::packet::tests::channel_post(&secret, 5000, "Desk Node: hello mesh");
        // A flooded channel post relayed by 5a then 7c (7c's retransmission is heard).
        let mut raw = vec![(payload::GROUP_TEXT << 2) | 1, 2, 0x5a, 0x7c];
        raw.extend(&post);
        heard(&mut app, raw.clone());
        heard(&mut app, raw); // the same relay again is not counted twice
        let mut raw2 = vec![(payload::GROUP_TEXT << 2) | 1, 1, 0x5a];
        raw2.extend(&post);
        heard(&mut app, raw2);
        // Someone else's post on the same channel doesn't count.
        let mut raw3 = vec![(payload::GROUP_TEXT << 2) | 1, 1, 0x33];
        raw3.extend(crate::radio::packet::tests::channel_post(&secret, 5000, "Bob: hello mesh"));
        heard(&mut app, raw3);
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
        // A flooded direct message: the payload starts with the destination's hash, then the source's.
        heard(&mut app, vec![(payload::TEXT << 2) | 1, 1, 0x5a, 0x42, 0xD1, 0, 0, 1, 2, 3]);
        // A message from someone else to the same contact is ignored.
        heard(&mut app, vec![(payload::TEXT << 2) | 1, 1, 0x5a, 0x42, 0x99, 0, 0]);
        let m = app.msg_ref(key, id).unwrap();
        assert_eq!(m.repeats.len(), 1);
        assert_eq!(m.repeats[0].0, vec![0x5a]);
    }

    #[test]
    fn a_direct_repeat_is_put_down_to_the_hop_along_the_route() {
        let mut app = test_app();
        let pk = [0x42; 32];
        let mut c = Contact::new(pk, kind::COMPANION, "Far");
        c.path = crate::radio::protocol::OutPath::via(&[0x11, 0x22, 0x33]);
        app.contacts.push(c);
        let key = ChatKey::Contact(pk);
        let id = outgoing(&mut app, key, 7000, "hi");
        // Sent along the route: one relay left after the one heard, so 0x22 sent it.
        heard(&mut app, vec![(payload::TEXT << 2) | 2, 1, 0x33, 0x42, 0xD1, 0, 0]);
        assert_eq!(app.msg_ref(key, id).unwrap().repeats.iter().map(|r| r.0.clone()).collect::<Vec<_>>(), vec![vec![0x22]]);
    }

    #[test]
    fn a_route_longer_than_the_stored_path_does_not_panic() {
        let mut app = test_app();
        let pk = [0x42; 32];
        // 20 hops of 4-byte hashes claims 80 bytes; the radio only stores 64.
        let mut c = Contact::new(pk, kind::COMPANION, "Far");
        c.path = crate::radio::protocol::OutPath { len: (3 << 6) | 20, bytes: [0x11; 64] };
        app.contacts.push(c);
        let key = ChatKey::Contact(pk);
        let id = outgoing(&mut app, key, 7000, "hi");
        // A direct message with no path left: the relay heard would be the route's last hop, past the stored bytes.
        heard(&mut app, vec![(payload::TEXT << 2) | 2, 0, 0x42, 0xD1, 0, 0]);
        assert!(app.msg_ref(key, id).unwrap().repeats.is_empty());
    }

    #[test]
    fn dm_retries_keep_the_text_type() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Contact([0x42; 32]);
        let id = outgoing(&mut app, key, 7000, "neighbors");
        let m = app.msg_mut(key, id).unwrap();
        m.txt_type = text::COMMAND;
        m.deadline = Some(Instant::now() - Duration::from_secs(1));
        app.awaiting_ack.push((key, id));
        app.check_acks();
        assert_eq!(
            queued_commands(&app).last(),
            Some(&Request::SendText { kind: text::COMMAND, attempt: 1, timestamp: 7000, to: [0x42; 32], text: "neighbors".into() })
        );
    }

    #[test]
    fn the_last_retry_resets_the_route_first() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Contact([0x42; 32]);
        let id = outgoing(&mut app, key, 7000, "hello");
        let m = app.msg_mut(key, id).unwrap();
        m.attempt = 1;
        m.deadline = Some(Instant::now() - Duration::from_secs(1));
        app.awaiting_ack.push((key, id));
        app.check_acks();
        assert!(matches!(&queued_commands(&app)[..], [Request::ResetPath(pk), Request::SendText { attempt: 2, .. }] if *pk == [0x42; 32]));
        // The third goes unconfirmed too: given up.
        app.session.queue_mut().clear();
        let m = app.msg_mut(key, id).unwrap();
        m.status = Status::Sent;
        m.deadline = Some(Instant::now() - Duration::from_secs(1));
        app.awaiting_ack.push((key, id));
        app.check_acks();
        assert!(queued_commands(&app).is_empty());
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
    }

    #[test]
    fn a_direct_message_is_delivered_when_the_radio_confirms_its_code() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Contact([0x42; 32]);
        app.send_text(key, "hello");
        let id = app.chats[&key].msgs[0].id;
        app.send_queued(|r| matches!(r, Request::SendText { .. }));
        app.receive(&[6, 0, 0xEF, 0xBE, 0xAD, 0xDE, 0x88, 0x13, 0, 0]);
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Sent);
        app.receive(&[0x82, 0xEF, 0xBE, 0xAD, 0xDE, 200, 0, 0, 0]);
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Delivered(200));
    }

    #[test]
    fn unanswered_send_fails_once_and_clears_the_wait() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Contact([0x42; 32]);
        let id = outgoing(&mut app, key, 7000, "hi");
        app.msg_mut(key, id).unwrap().status = Status::Pending;
        let request = Request::SendText { kind: text::PLAIN, attempt: 0, timestamp: 7000, to: [0x42; 32], text: "hi".into() };
        app.session.sent(request, Purpose::Send(key, id), ANSWER_TIMEOUT);
        app.tick();
        assert!(!app.session.busy());
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
        let logged = app.log.len();
        app.tick();
        assert_eq!(app.log.len(), logged, "a timed-out command is reported once, not every tick");
    }

    #[test]
    fn queued_sends_fail_when_the_link_drops() {
        let (mut app, _sent) = connected_app();
        let key = ChatKey::Channel([7; 16]);
        let id = outgoing(&mut app, key, 7000, "queued");
        app.msg_mut(key, id).unwrap().status = Status::Pending;
        app.ask(Request::SendChannelText { index: 0, timestamp: 7000, text: "queued".into() }, Purpose::Send(key, id));
        app.disconnect();
        assert!(app.session.queued().next().is_none());
        assert_eq!(app.msg_ref(key, id).unwrap().status, Status::Failed);
    }

    #[test]
    fn the_link_coming_up_reads_the_radio_then_its_channels_then_its_messages() {
        let (mut app, _sent) = connected_app();
        app.on_connected();
        assert_eq!(
            queued_commands(&app)[..2],
            [Request::DeviceQuery, Request::AppStart],
            "the device and the node are read first"
        );
        app.session.queue_mut().clear();
        app.on_device_info(DeviceInfo { max_channels: 2, repeat: Some(false), ..Default::default() });
        let queued = queued_commands(&app);
        assert_eq!(queued[..2], [Request::GetChannel(0), Request::GetChannel(1)]);
        assert!(queued.contains(&Request::GetRepeatFrequencies), "this firmware repeats");
        assert_eq!(queued.last(), Some(&Request::NextMessage));
    }

    #[test]
    fn passwords_and_keys_stay_out_of_the_log() {
        let (mut app, _sent) = connected_app();
        app.sent(Request::Login { to: [3; 32], password: "hunter2".into() }, Purpose::Plain);
        app.receive(&[0]);
        app.session.sent(Request::ImportPrivateKey([0xAB; 64]), Purpose::Plain, ANSWER_TIMEOUT);
        app.tick();
        assert!(app.log.iter().all(|(_, line)| !line.contains("hunter2") && !line.contains("171")), "{:?}", app.log);
    }

    /// A connected app with the repeater `pk` on the radio and nothing waiting to go.
    fn outcome(app: &App, id: u64) -> Option<Outcome> {
        app.changes.iter().find(|c| c.id == id).map(|c| c.outcome.clone())
    }

    #[test]
    fn each_change_says_whether_the_radio_took_it() {
        let (mut app, sent) = connected_app();
        let first = app.next_change_id();
        app.save_tuning(500, 2000);
        app.save_scope(Some("west"));
        let ids = app.changes_since(first);
        assert_eq!(ids.len(), 2, "one for each change, not for the read-backs");
        assert_eq!(outcome(&app, ids[0]), Some(Outcome::Waiting));
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 21);
        app.receive(&[0]);
        assert_eq!(outcome(&app, ids[0]), Some(Outcome::Done));
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 43, "then it is read back");
        app.receive(&[&[23u8][..], &500u32.to_le_bytes(), &2000u32.to_le_bytes()].concat());
        assert_eq!(app.tuning, Some((500, 2000)));
        app.pump();
        sent.try_recv().unwrap();
        app.receive(&[1, 1]);
        assert_eq!(outcome(&app, ids[1]), Some(Outcome::Failed("the radio refused it (unsupported command)".into())));
        assert!(app.log.iter().any(|(_, line)| line == "Tuning: done"), "and the log says so");
        assert!(app.changes_since(app.next_change_id()).is_empty());
    }

    #[test]
    fn a_node_change_is_read_back_once_saved() {
        let (mut app, sent) = connected_app();
        let first = app.next_change_id();
        app.save_name("Hill Walker");
        let id = app.changes_since(first)[0];
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 8);
        app.receive(&[0]);
        assert_eq!(outcome(&app, id), Some(Outcome::Done));
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 1, "the node's details are read again");
    }

    #[test]
    fn changes_left_unanswered_fail_when_the_link_drops() {
        let (mut app, sent) = connected_app();
        let first = app.next_change_id();
        app.save_tx_power(20);
        app.save_pin(123456);
        app.pump();
        sent.try_recv().unwrap();
        app.disconnect();
        for id in app.changes_since(first) {
            assert!(matches!(outcome(&app, id), Some(Outcome::Failed(why)) if why.contains("disconnected")), "sent or still queued");
        }
    }

    #[test]
    fn only_the_newest_changes_are_remembered() {
        let mut app = test_app();
        for _ in 0..CHANGES_KEPT + 5 {
            app.save_pin(0);
        }
        assert_eq!(app.changes.len(), CHANGES_KEPT);
        assert_eq!(app.changes.front().map(|c| c.id), Some(6));
    }

    fn app_with_repeater(pk: [u8; 32]) -> (App, Receiver<Vec<u8>>) {
        let (mut app, sent) = connected_app();
        hear(&mut app, pk, kind::REPEATER, "Hilltop", &[0x5A], true);
        (app, sent)
    }

    /// The companion's answer to a remote request: sent, with this code, expecting an answer within 3 s.
    fn sent_reply(tag: [u8; 4]) -> Vec<u8> {
        [&[6u8, 0][..], &tag, &3000u32.to_le_bytes()].concat()
    }

    /// Log in to the repeater: the login goes out and the repeater accepts it, as an admin or a guest.
    fn log_in(app: &mut App, sent: &Receiver<Vec<u8>>, pk: [u8; 32], password: &str, admin: bool) {
        app.login(pk, password);
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::Login { to: pk, password: password.into() }.encode());
        app.receive(&sent_reply([0x22; 4]));
        app.receive(&[&[0x85, u8::from(admin)][..], &pk[..6], &[0x22; 4], &[if admin { 3 } else { 0 }, 2]].concat());
    }

    /// A message from a contact, as the radio hands it over.
    fn message_from(pk: [u8; 32], kind: u8, text: &str) -> Vec<u8> {
        [&[16u8, 20, 0, 0][..], &pk[..6], &[0xFF, kind], &1000u32.to_le_bytes(), text.as_bytes()].concat()
    }

    #[test]
    fn requests_to_repeaters_go_one_at_a_time_and_their_answers_are_kept() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        app.repeater_ask(pk, Ask::Status);
        app.repeater_ask(pk, Ask::Owner);
        app.repeater_ask(pk, Ask::Status);
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::RemoteStatus(pk).encode());
        app.receive(&sent_reply([1, 2, 3, 4]));
        app.pump();
        assert!(sent.try_recv().is_err(), "the companion keeps track of one request at a time");
        let mut status = vec![0x87, 0];
        status.extend(&pk[..6]);
        status.extend(4105u16.to_le_bytes());
        status.extend([0; 38]);
        app.receive(&status);
        assert_eq!(app.admins[&pk].status.as_ref().map(|s| s.1.battery_mv), Some(4105));
        assert!(!app.admins[&pk].asking.contains(&Ask::Status));
        app.pump();
        let owner = sent.try_recv().unwrap();
        assert_eq!((owner[0], &owner[33..]), (50, &[7u8][..]), "then the owner details, once");
        app.receive(&sent_reply([9, 8, 7, 6]));
        app.receive(&[&[0x8C, 0, 1, 1, 1, 1][..], b"other answer"].concat());
        assert!(app.admins[&pk].owner.is_none(), "an answer with another code is not this one");
        app.receive(&[&[0x8C, 0, 9, 8, 7, 6][..], b"v1.19.0\nHilltop\nG7XYZ"].concat());
        assert_eq!(app.admins[&pk].owner.as_ref().map(|o| o.1.info.as_str()), Some("G7XYZ"));
        app.pump();
        assert!(sent.try_recv().is_err(), "nothing else was asked");
    }

    #[test]
    fn a_login_holds_repeater_requests_until_it_is_answered() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        app.login(pk, "hello");
        app.repeater_ask(pk, Ask::Telemetry);
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[0], 26);
        app.receive(&sent_reply([0x22; 4]));
        app.pump();
        assert!(sent.try_recv().is_err(), "the login is still waiting for the repeater");
        app.receive(&[&[0x85, 0][..], &pk[..6]].concat());
        assert_eq!((app.remotes[&pk].logged_in, app.remotes[&pk].role), (Some(false), None), "a guest, by older firmware");
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::RemoteTelemetry(pk).encode());
    }

    #[test]
    fn an_admin_login_reads_the_repeater_and_its_console_answers_stay_out_of_the_chats() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        assert!(app.repeater_command(pk, "ver").is_err(), "not logged in");
        log_in(&mut app, &sent, pk, "password", true);
        assert_eq!(app.remotes[&pk].role, Some(3));
        assert!(app.admins[&pk].default_password, "still the password it shipped with");
        assert!(app.admins[&pk].asking.contains(&Ask::Status));
        assert_eq!(app.admins[&pk].pending().next(), Some("ver"), "then its settings, starting with the firmware");
        app.tend_repeaters(Instant::now());
        let command = queued_commands(&app).into_iter().find(|r| matches!(r, Request::SendText { .. })).expect("a console command");
        let Request::SendText { kind, timestamp, to, text, .. } = command else { unreachable!() };
        assert_eq!((kind, to, text.as_str()), (text::COMMAND, pk, "ver"));
        assert!(timestamp > now() as u32, "newer than the login, or the repeater takes it for the login again");
        app.tend_repeaters(Instant::now());
        assert_eq!(queued_commands(&app).iter().filter(|r| matches!(r, Request::SendText { .. })).count(), 1, "one command at a time");
        app.sent(Request::NextMessage, Purpose::Plain);
        app.receive(&message_from(pk, text::COMMAND, "v1.19.0 (Build: 3 Dec 2026)"));
        assert_eq!(app.admins[&pk].readings["ver"].value.as_deref(), Some("v1.19.0 (Build: 3 Dec 2026)"));
        assert!(!app.chats.contains_key(&ChatKey::Contact(pk)), "a repeater has no chat");
        assert_eq!(app.admins[&pk].pending().next(), Some("clock"));
    }

    #[test]
    fn a_guest_reads_only_the_status_and_has_no_console() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        log_in(&mut app, &sent, pk, "", false);
        assert_eq!((app.remotes[&pk].logged_in, app.remotes[&pk].role), (Some(false), Some(0)));
        assert_eq!(app.admins[&pk].pending().count(), 0);
        assert!(app.repeater_command(pk, "get name").is_err());
        assert!(app.repeater_read_settings(pk, false).is_err());
        assert!(app.repeater_change(pk, &[("name".into(), "X".into())]).is_err());
    }

    #[test]
    fn repeater_settings_are_all_checked_before_any_is_sent() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        log_in(&mut app, &sent, pk, "password", true);
        let before = app.admins[&pk].pending().count();
        let bad = [("name".to_string(), "Hilltop".to_string()), ("radio".into(), "869.525,250,13,5".into())];
        assert_eq!(app.repeater_change(pk, &bad), Err("Spreading factor is 5 to 12".into()));
        assert_eq!(app.admins[&pk].pending().count(), before, "nothing queued");
        let good = [("name".to_string(), "Hilltop".to_string()), ("password".into(), "s3cret".into())];
        assert_eq!(app.repeater_change(pk, &good), Ok(2));
        assert_eq!(app.admins[&pk].pending().skip(before).collect::<Vec<_>>(), ["set name Hilltop", "password s3cret"]);
    }

    #[test]
    fn neighbours_are_listed_on_the_console_when_the_request_goes_unanswered() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        log_in(&mut app, &sent, pk, "password", true);
        app.admin(pk).stop("test", 0);
        app.pump();
        assert_eq!(sent.try_recv().unwrap(), Request::RemoteStatus(pk).encode());
        app.receive(&sent_reply([4; 4]));
        app.tend_repeaters(Instant::now() + Duration::from_secs(60));
        assert_eq!(app.admins[&pk].failed, [(Ask::Status, "No answer from Hilltop".to_string())]);
        app.repeater_ask(pk, Ask::Neighbours);
        app.pump();
        assert_eq!(sent.try_recv().unwrap()[33..36], [6, 0, 255]);
        app.receive(&sent_reply([5; 4]));
        app.tend_repeaters(Instant::now() + Duration::from_secs(60));
        assert!(app.remote_wait.is_none());
        let admin = &app.admins[&pk];
        assert_eq!((admin.pending().next(), admin.asking.contains(&Ask::Neighbours)), (Some("neighbors"), true));
    }

    #[test]
    fn dropping_the_link_drops_what_repeaters_were_waiting_for() {
        let pk = [0x22; 32];
        let (mut app, sent) = app_with_repeater(pk);
        log_in(&mut app, &sent, pk, "password", true);
        app.repeater_ask(pk, Ask::Acl);
        app.disconnect();
        let admin = &app.admins[&pk];
        assert_eq!((admin.pending().count(), admin.asking.len()), (0, 0));
        assert!(app.remote_wait.is_none() && app.remotes.is_empty());
    }
}
