//! The companion service shared by both ways of running Farscape: the state the page polls
//! (`/api/state`), the actions it posts (`/api/action`), and the bookkeeping between them
//! (reconnecting to the saved companion, logging back into rooms, conversation numbers).
//!
//! The installed service (`web.rs`) serves this over HTTP; hosted mode (`hosted/`) calls it
//! directly from the page. Neither the HTTP server nor the transports live here.

use crate::app::{App, ChatKey, Conn};
use crate::clock::Instant;
use crate::files;
use crate::link::Target;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

pub(crate) fn channel_preference_id(seed: &[u8;32], secret: &[u8;16]) -> String {
    let mut input=b"farscape-channel-preference-v1\0".to_vec(); input.extend_from_slice(secret);
    crate::util::hex(&crate::util::hmac_sha256(seed,&input))
}
pub(crate) fn contact_preference_id(seed: &[u8;32], key: &[u8;32]) -> String {
    let mut input=b"farscape-contact-preference-v1\0".to_vec(); input.extend_from_slice(key);
    crate::util::hex(&crate::util::hmac_sha256(seed,&input))
}
pub(crate) fn preference_seed(path:&std::path::Path) -> std::io::Result<[u8;32]> {
    match files::read(path) {
        Ok(bytes)=>if let Ok(seed)=<[u8;32]>::try_from(bytes) { return Ok(seed) },
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
        Err(e)=>return Err(e),
    }
    // Missing, or cut short by power loss while it was first written (so no preference can have been
    // stored under it): make a new one. Written whole and renamed into place, so it is never partial.
    let mut seed=[0u8;32];crate::util::random(&mut seed).map_err(std::io::Error::other)?;
    files::write_private(path,&seed).map(|_|seed)
}
pub(crate) fn message_time(m: &crate::app::Message) -> u64 { if m.ts == 0 { m.recv } else { u64::from(m.ts) } }

pub(crate) fn web_message(id: usize, m: &crate::app::Message) -> Value {
    let timestamp = message_time(m);
    json!([id,timestamp,if m.out {"You"} else {&m.author},m.text,m.id,format!("{:?}",m.status),m.snr,m.out])
}

pub(crate) fn contact_kind(kind: u8) -> Option<&'static str> {
    match kind { crate::proto::ADV_CHAT => Some("dm"), crate::proto::ADV_ROOM => Some("room"), _ => None }
}

/// Companions whose messages are kept but who are no longer on the radio's contact list (the radio dropped them, for
/// example to make room for new contacts), in a fixed order. They stay listed so their conversations are not lost.
pub(crate) fn history_only_contacts(app: &App) -> Vec<[u8; 32]> {
    let mut keys: Vec<[u8; 32]> = app.chats.iter().filter_map(|(key, chat)| match key {
        ChatKey::Contact(pk) if !chat.msgs.is_empty() && app.contact(pk).is_none() => Some(*pk),
        _ => None,
    }).collect();
    keys.sort();
    keys
}

/// Validate an "add contact" request: 64 hex digit public key, optional name, companion or room.
/// A business card sent with a new contact: `meshcore://` and the hex of its advert, read and checked here rather
/// than trusting the page's reading of it. Only companions and room servers can be added.
pub(crate) fn parse_contact_card_link(v: &Value) -> Option<Result<(crate::proto::ContactCard, Vec<u8>), &'static str>> {
    let link = v["card"].as_str()?.trim();
    let raw = link.strip_prefix("meshcore://").filter(|h| h.len() <= 512).and_then(crate::util::unhex);
    let Some(card) = raw.as_deref().and_then(crate::proto::parse_contact_card) else { return Some(Err("That is not a valid MeshCore contact card")) };
    if !matches!(card.kind, crate::proto::ADV_CHAT | crate::proto::ADV_ROOM) { return Some(Err("Only companion and room server contacts can be added here")); }
    Some(Ok((card, raw.unwrap_or_default())))
}

pub(crate) fn parse_new_contact(v: &Value) -> Result<([u8;32], String, u8), &'static str> {
    let pk: [u8;32] = v["key"].as_str().map(str::trim).filter(|k|k.len()==64).and_then(crate::util::unhex)
        .and_then(|b|b.try_into().ok()).filter(|k|*k!=[0u8;32]).ok_or("Enter the contact's public key: 64 hexadecimal digits")?;
    let kind = match v["type"].as_str().unwrap_or("dm") { "dm" => crate::proto::ADV_CHAT, "room" => crate::proto::ADV_ROOM, _ => return Err("Choose companion or room server") };
    let name = v["name"].as_str().unwrap_or("").trim();
    if name.len() > 31 || name.chars().any(char::is_control) { return Err("Name must be at most 31 bytes, without control characters"); }
    let name = if name.is_empty() { crate::util::hex(&pk[..4]) } else { name.to_string() };
    Ok((pk, name, kind))
}

/// An action's largest body: room for a bulk change to every contact a radio can hold (about 67 bytes a key).
pub const MAX_ACTION_BYTES: usize = 40_000;
/// The most contacts one bulk change takes.
pub(crate) const MAX_BULK: usize = 500;

/// Whether an action asks for the conversation's message history to be deleted too.
pub(crate) fn clear_history_too(v: &Value) -> bool { v["clearHistory"].as_bool() == Some(true) }

pub(crate) fn confirmed(v: &Value, expected: &str) -> bool { v["confirm"].as_str() == Some(expected) }

/// A contact's public key from an action's `key`: 64 hexadecimal digits.
pub(crate) fn contact_key(v: &Value) -> Option<[u8;32]> {
    v["key"].as_str().map(str::trim).filter(|k|k.len()==64).and_then(crate::util::unhex).and_then(|b|b.try_into().ok())
}

pub(crate) fn contact_type(kind: u8) -> &'static str {
    match kind { crate::proto::ADV_CHAT=>"companion", crate::proto::ADV_REPEATER=>"repeater", crate::proto::ADV_ROOM=>"room", crate::proto::ADV_SENSOR=>"sensor", _=>"unknown" }
}

/// One change applied to many contacts (or heard nodes) at once from Settings → Contacts. Contacts the change
/// does not apply to (already a favourite, no route to reset, gone from the radio) are skipped. Returns how many changed.
pub(crate) fn bulk_contact_change(app: &mut App, value: &Value) -> Result<usize, &'static str> {
    let keys: Vec<[u8;32]> = value["keys"].as_array().ok_or("Select some contacts")?.iter()
        .filter_map(|k| k.as_str().filter(|k| k.len()==64).and_then(crate::util::unhex).and_then(|b| b.try_into().ok())).collect();
    if keys.is_empty() {return Err("Select some contacts");}
    if keys.len() > MAX_BULK {return Err("Select fewer contacts");}
    let mut changed = 0;
    match value["change"].as_str().unwrap_or("") {
        change @ ("favourite" | "unfavourite") => {
            let on = change == "favourite";
            for pk in keys { if app.contact(&pk).is_some_and(|c| (c.flags & 1 != 0) != on) && app.set_favourite(pk,on) {changed += 1;} }
        }
        "reset-route" => for pk in keys {
            if app.contact(&pk).is_some_and(|c| c.out_path_len != crate::proto::OUT_PATH_UNKNOWN) && app.reset_contact_path(pk) {changed += 1;}
        },
        "remove" => {
            if !confirmed(value,"REMOVE") {return Err("Contact removal requires confirmation");}
            for pk in keys {
                let Some(name) = app.contact(&pk).map(|c| c.name.clone()) else { continue };
                app.remove_contact(pk,&name);
                if clear_history_too(value) {app.clear_history(ChatKey::Contact(pk));}
                changed += 1;
            }
        }
        "clear-history" => {
            if !confirmed(value,"CLEAR") {return Err("Deleting message history requires confirmation");}
            for pk in keys { if app.clear_history(ChatKey::Contact(pk)) > 0 {changed += 1;} }
        }
        "add" => for pk in keys { if app.contact(&pk).is_none() && app.add_discovered(pk) {changed += 1;} },
        "dismiss" => for pk in keys { if app.discovered.iter().any(|d| d.pubkey == pk) {app.dismiss_discovered(pk); changed += 1;} },
        _ => return Err("Unknown bulk change"),
    }
    Ok(changed)
}

/// Settings → Contacts: every contact on the radio (repeaters and sensors included), the nodes it heard advertising
/// without adding, how full it is, and the rules it adds new contacts by.
pub(crate) fn contacts_json(app: &App, ids: &mut HashMap<ChatKey, usize>) -> Value {
    let mut entry = |c: &crate::proto::Contact, saved: bool| {
        let id = (saved && contact_kind(c.kind).is_some()).then(|| { let next=ids.len(); *ids.entry(ChatKey::Contact(c.pubkey)).or_insert(next) });
        let hops = (c.out_path_len != crate::proto::OUT_PATH_UNKNOWN).then(|| crate::proto::path_dims(c.out_path_len).0);
        let messages = app.chats.get(&ChatKey::Contact(c.pubkey)).map_or(0, |h| h.msgs.len());
        json!({"key":crate::util::hex(&c.pubkey),"name":c.name,"type":contact_type(c.kind),"favourite":c.flags & 1 != 0,"route":c.route_text(),"hops":hops,
               "lastAdvert":c.last_advert,"lat":c.lat,"lon":c.lon,"id":id,"messages":messages})
    };
    // Message history kept for channels and contacts no longer on the radio, newest first, so it can be deleted.
    let mut histories: Vec<_> = app.chats.iter().filter(|(k, h)| !h.msgs.is_empty() && match k {
        ChatKey::Channel(secret) => !app.channels.iter().any(|ch| &ch.secret == secret),
        ChatKey::Contact(pk) => app.contact(pk).is_none(),
    }).map(|(k, h)| {
        let last = h.msgs.iter().max_by_key(|m| m.recv);
        json!({"history":crate::store::key_str(k),"kind":if matches!(k, ChatKey::Channel(_)) {"channel"} else {"contact"},"name":app.chat_title(k),
               "messages":h.msgs.len(),"last":last.map(|m| m.recv),"preview":last.map(|m| m.text.chars().take(80).collect::<String>())})
    }).collect();
    histories.sort_by_key(|h| std::cmp::Reverse(h["last"].as_u64()));
    let contacts: Vec<_> = app.contacts.iter().map(|c| entry(c, true)).collect();
    let heard: Vec<_> = app.discovered.iter().filter(|d| app.contact(&d.pubkey).is_none()).map(|c| entry(c, false)).collect();
    json!({"connected":app.connected() && app.me.is_some(),"contacts":contacts,"heard":heard,"histories":histories,
           "max":app.device.as_ref().map(|d|d.max_contacts),
           "manualAdd":app.me.as_ref().map(|m|m.manual_add_contacts != 0),
           "autoadd":app.autoadd.map(|(config,hops)|json!({"config":config,"hops":hops}))})
}

/// How many of a conversation's newest messages the page is sent.
pub(crate) const STATE_MESSAGES: usize = 250;

/// What /api/state keeps between polls. Every open page asks every 1.5 s, and nearly all of the answer is message
/// history that has not changed, so each conversation's messages are kept as JSON text and made again only when they
/// change.
#[derive(Default)]
pub(crate) struct StateCache {
    messages: HashMap<ChatKey, MessagesJson>,
    preference_ids: HashMap<ChatKey, Option<String>>,
}

#[derive(Default)]
pub(crate) struct MessagesJson {
    id: usize,
    shown: Vec<(u64, crate::app::Status)>,
    json: String,
}

impl StateCache {
    /// The conversation's newest messages as a JSON array. Once stored, a message only ever changes its status, so the
    /// ids and statuses of the messages shown say exactly when the text is out of date.
    fn messages(&mut self, key: ChatKey, id: usize, chat: Option<&crate::app::Chat>) -> &str {
        let newest = || chat.into_iter().flat_map(|c| c.msgs.iter().rev().take(STATE_MESSAGES));
        let entry = self.messages.entry(key).or_default();
        let current = entry.id == id && !entry.json.is_empty() && entry.shown.len() == newest().count()
            && newest().zip(&entry.shown).all(|(m, &(i, s))| m.id == i && m.status == s);
        if !current {
            *entry = MessagesJson {
                id,
                shown: newest().map(|m| (m.id, m.status)).collect(),
                json: Value::Array(newest().map(|m| web_message(id, m)).collect()).to_string(),
            };
        }
        &entry.json
    }

    /// A conversation's preference id is fixed by the seed and its key, so it is worked out once.
    fn preference_id(&mut self, key: ChatKey, seed: Option<&[u8; 32]>) -> Option<String> {
        self.preference_ids.entry(key).or_insert_with(|| seed.map(|seed| match &key {
            ChatKey::Channel(secret) => channel_preference_id(seed, secret),
            ChatKey::Contact(pk) => contact_preference_id(seed, pk),
        })).clone()
    }
}

/// `object`, a JSON object, written out with one more member, `name`, whose value is the JSON text `raw`.
pub(crate) fn with_raw_member(object: &Value, name: &str, raw: &str) -> String { with_raw_member_text(object.to_string(), name, raw) }

/// The body of /api/state: the connection, every channel and companion or room with its newest messages, and the radio.
pub(crate) fn state_body(app: &App, ids: &mut HashMap<ChatKey, usize>, cache: &mut StateCache, seed: Option<&[u8; 32]>, session: Option<&str>, saved: Option<&Target>, paused: bool) -> String {
    let mut id_of = |key| { let next = ids.len(); *ids.entry(key).or_insert(next) };
    let mut shown = std::collections::HashSet::new();
    let mut channels = Vec::new();
    for ch in &app.channels {
        let key = ChatKey::Channel(ch.secret);
        let (id, chat) = (id_of(key), app.chats.get(&key));
        shown.insert(key);
        let meta = json!({"id":id,"slot":ch.idx,"preferenceId":cache.preference_id(key, seed),"name":app.chat_title(&key),"confirmed":app.channel_confirmed(&ch.secret),"unread":chat.map_or(0,|c| c.unread)});
        channels.push(with_raw_member(&meta, "messages", cache.messages(key, id, chat)));
    }
    let mut contacts = Vec::new();
    for c in &app.contacts {
        let Some(kind) = contact_kind(c.kind) else { continue };
        let key = ChatKey::Contact(c.pubkey);
        let (id, chat, remote) = (id_of(key), app.chats.get(&key), app.remotes.get(&c.pubkey));
        shown.insert(key);
        let meta = json!({"id":id,"preferenceId":cache.preference_id(key, seed),"kind":kind,"name":app.chat_title(&key),"unread":chat.map_or(0,|c|c.unread),"joined":remote.and_then(|r|r.logged_in).is_some(),"busy":remote.and_then(|r|r.busy),"login_error":remote.and_then(|r|r.login_error.as_deref())});
        contacts.push(with_raw_member(&meta, "messages", cache.messages(key, id, chat)));
    }
    for pk in history_only_contacts(app) {
        let key = ChatKey::Contact(pk);
        let (id, chat) = (id_of(key), app.chats.get(&key));
        shown.insert(key);
        let meta = json!({"id":id,"preferenceId":cache.preference_id(key, seed),"kind":"dm","name":app.chat_title(&key),"unread":chat.map_or(0,|c|c.unread),"joined":false,"busy":null,"login_error":null,"onRadio":false});
        contacts.push(with_raw_member(&meta, "messages", cache.messages(key, id, chat)));
    }
    cache.messages.retain(|key, _| shown.contains(key));
    let radio = app.me.as_ref().map(|m| json!({"name":m.name,"frequency":m.freq_khz,"bandwidth":m.bw_hz,"sf":m.sf,"cr":m.cr,"power":m.tx_power,"maxPower":m.max_tx_power,"lat":m.lat,"lon":m.lon,"repeat":app.device.as_ref().and_then(|d| d.repeat),"clock":app.device_clock.map(|(t,_)|t)}));
    let channel_limit = crate::proto::channel_text_limit(app.me.as_ref().map_or("",|m|m.name.as_str()));
    let rest = json!({"connection":match &app.conn {Conn::Connected=>"Connected",Conn::Disconnected=>"Disconnected",Conn::Connecting(_)=>"Connecting"},"channelSyncReady":app.channel_sync_ready(),"preferenceSession":session,"radioIdentity":app.me.as_ref().map(|m|crate::util::hex(&m.pubkey)),"radio":radio,"remembered":saved.is_some(),"link":link_json(app,saved,paused),"limit":channel_limit,"limits":{"dm":crate::proto::MAX_TEXT_LEN,"room":crate::proto::MAX_ROOM_POST_LEN,"channel":channel_limit}});
    let body = with_raw_member(&rest, "channels", &format!("[{}]", channels.join(",")));
    with_raw_member_text(body, "contacts", &format!("[{}]", contacts.join(",")))
}

/// A JSON object already written out (`{...}`), with one more member, `name`, whose value is the JSON text `raw`.
pub(crate) fn with_raw_member_text(mut text: String, name: &str, raw: &str) -> String {
    text.pop();
    if text.len() > 1 { text.push(','); }
    text.push_str(&Value::from(name).to_string());
    text.push(':');
    text.push_str(raw);
    text.push('}');
    text
}

pub(crate) fn encode_target(t: &Target) -> Value {
    match t {
        Target::Tcp(a) => json!({"kind":"tcp","endpoint":a.to_string()}),
        Target::Serial(p) => json!({"kind":"serial","endpoint":p}),
        Target::Ble{id,name,pin} => json!({"kind":"ble","endpoint":id,"name":name,"pin":pin}),
        Target::Page{transport,name} => json!({"kind":transport,"endpoint":name,"name":name,"page":true}),
    }
}
/// A companion for the Connection page: how it is reached, without its Bluetooth PIN.
pub(crate) fn describe_target(t: &Target) -> Value {
    match t {
        Target::Tcp(a) => json!({"kind":"tcp","endpoint":a.to_string()}),
        Target::Serial(p) => json!({"kind":"serial","endpoint":p}),
        Target::Ble{id,name,..} => json!({"kind":"ble","endpoint":id,"name":name}),
        Target::Page{transport,name} => json!({"kind":transport,"endpoint":name,"name":name,"page":true}),
    }
}

/// What the Connection page shows about the link: its state, the companion it reaches (or last reached), the saved
/// companion this service reconnects to, and the connected radio's identity, hardware and battery.
pub(crate) fn link_json(app: &App, saved: Option<&Target>, paused: bool) -> Value {
    let (status, detail) = match &app.conn { Conn::Connected => ("Connected", None), Conn::Connecting(s) => ("Connecting", Some(s.as_str())), Conn::Disconnected => ("Disconnected", None) };
    let device = app.device.as_ref().map(|d| json!({"model":d.model,"version":d.version,"build":d.build_date,"protocol":d.fw_ver,"maxContacts":d.max_contacts,"maxChannels":d.max_channels}));
    let battery = app.batt.filter(|_| app.connected()).map(|(mv, used, total)| json!({"mv":mv,"usedKb":used,"totalKb":total}));
    json!({"status":status,"detail":detail,"target":app.target.as_ref().map(describe_target),"since":app.connected_since,"lastError":app.last_error,
           "saved":saved.map(describe_target),"autoReconnect":saved.is_some() && !paused,
           "node":app.me.as_ref().filter(|_| app.connected()).map(|m| json!({"name":m.name,"key":crate::util::hex(&m.pubkey)})),
           "device":device.filter(|_| app.connected()),"battery":battery})
}

pub(crate) fn decode_target(v: &Value) -> Option<Target> {
    let e=v["endpoint"].as_str().filter(|s| !s.is_empty() && !s.contains('\0'))?;
    if v["page"]==true {
        let transport=v["kind"].as_str().filter(|k|matches!(*k,"serial"|"ble"))?;
        return Some(Target::Page{transport:transport.into(),name:e.into()});
    }
    match v["kind"].as_str()? {
        "tcp" => e.parse::<SocketAddr>().ok().filter(|a|a.port()!=0 && !a.ip().is_unspecified()).map(Target::Tcp),
        "serial" => Some(Target::Serial(e.into())),
        "ble" => Some(Target::Ble{id:e.into(),name:v["name"].as_str()?.into(),pin:v["pin"].as_u64().filter(|&n|n<=999999)? as u32}),
        _=>None,
    }
}
pub(crate) fn load_target(path:&std::path::Path)->Option<Target>{
    decode_target(&serde_json::from_slice(&files::read_limited(path,4096)?).ok()?)
}

/// The companion to reconnect to. A radio the page opened is reopened by the page, never from here.
pub(crate) fn startup_retry_target(paused:bool,disconnected:bool,retry_due:bool,pending:Option<&Target>,saved:Option<&Target>)->Option<Target>{
    if !paused && disconnected && retry_due { pending.or(saved).filter(|t|!matches!(t,Target::Page{..})).cloned() } else { None }
}

pub(crate) fn save_target(path:&std::path::Path, target:Option<&Target>) -> std::io::Result<()> {
    save_json(path, &target.map(encode_target).unwrap_or(Value::Null))
}

pub(crate) fn save_json(path:&std::path::Path, value:&Value) -> std::io::Result<()> {
    files::write_private(path, value.to_string().as_bytes())
}

/// What an action leads to, beyond being accepted.
#[derive(Debug, PartialEq)]
pub enum Outcome {
    /// Accepted; the page sees the effect in the next state.
    Accepted,
    /// Answered with this status and body (a key the page asked to reveal, a new conversation's number).
    Reply(u16, Value),
    /// Refused, with the reason to show.
    Refused(&'static str),
}

impl From<Result<(), &'static str>> for Outcome {
    fn from(r: Result<(), &'static str>) -> Outcome {
        match r { Ok(()) => Outcome::Accepted, Err(e) => Outcome::Refused(e) }
    }
}

/// One companion radio and everything kept about it between page requests.
pub struct Service {
    pub app: App,
    /// The number the page knows each conversation by.
    pub ids: HashMap<ChatKey, usize>,
    saved_ids: usize,
    preference_seed: Option<[u8;32]>,
    session_id: Option<String>,
    state_cache: StateCache,
    /// Where the companion to reconnect to is saved, and that companion.
    profile: PathBuf,
    pub saved: Option<Target>,
    /// A companion just chosen; it is saved once it has connected and identified itself.
    pending: Option<Target>,
    /// Set by Disconnect: don't reconnect until a companion is chosen again.
    pub paused: bool,
    retry: Instant,
    room_file: PathBuf,
    room_credentials: serde_json::Map<String,Value>,
    /// Room logins sent with a saved or typed password, to remember once they succeed.
    room_pending: HashMap<[u8;32],(String,String)>,
    /// Rooms already logged into automatically on this connection.
    attempted: HashSet<[u8;32]>,
}

impl Default for Service {
    fn default() -> Self { Self::new() }
}

impl Service {
    pub fn new() -> Service {
        let dir = crate::util::data_dir();
        let profile = dir.join("web-companion.json");
        let room_file = dir.join("web-rooms.json");
        let ids = crate::store::load_conversation_ids();
        let mut session_bytes = [0u8;16];
        Service {
            app: App::new(Arc::new(|| {})),
            saved_ids: ids.len(),
            ids,
            preference_seed: preference_seed(&dir.join("web-channel-preferences.key")).ok(),
            session_id: crate::util::random(&mut session_bytes).ok().map(|_| crate::util::hex(&session_bytes)),
            state_cache: StateCache::default(),
            saved: load_target(&profile),
            profile,
            pending: None,
            paused: false,
            retry: Instant::now(),
            room_credentials: files::read_limited(&room_file, 262_144).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default(),
            room_file,
            room_pending: HashMap::new(),
            attempted: HashSet::new(),
        }
    }

    /// Run the radio and the service's own timers: call often (the installed service does every 50 ms).
    pub fn tick(&mut self) {
        let app = &mut self.app;
        app.tick();
        if self.ids.len() != self.saved_ids {
            match crate::store::save_conversation_ids(&self.ids) { Ok(()) => self.saved_ids = self.ids.len(), Err(e) => { app.note(format!("Could not save conversation numbers: {e}")); self.saved_ids = self.ids.len(); } }
        }
        if let Some(t)=self.pending.as_ref().filter(|_|app.connected() && app.me.is_some()) {
            // A radio the page opened is saved too: the page reopens it (never this service), if the browser allows.
            if save_target(&self.profile,Some(t)).is_ok(){self.saved=self.pending.take();} else {self.pending=None; app.toast("Could not save companion connection".into());}
        }
        if let Some(t)=startup_retry_target(self.paused,app.conn==Conn::Disconnected,Instant::now()>=self.retry,self.pending.as_ref(),self.saved.as_ref()) {
            app.remotes.clear();app.connect(t);self.retry=Instant::now()+Duration::from_secs(10);
        }
        if !app.connected() { self.room_pending.clear(); self.attempted.clear(); }
        else if let Some(me)=&app.me {
            let identity=crate::util::hex(&me.pubkey);
            let rooms: Vec<_>=app.contacts.iter().filter(|c|c.kind==crate::proto::ADV_ROOM).map(|c|c.pubkey).collect();
            for pk in rooms {
                let slot=format!("{identity}:{}",crate::util::hex(&pk));
                if let Some((pending_slot, password))=self.room_pending.get(&pk) {
                    if app.remotes.get(&pk).and_then(|r|r.logged_in).is_some() {
                        let mut next=self.room_credentials.clone();next.insert(pending_slot.clone(),json!(password));
                        if next==self.room_credentials || save_json(&self.room_file,&json!(next)).is_ok(){self.room_credentials=next;} else {app.toast("Could not remember room login".into());}
                        self.room_pending.remove(&pk);
                    } else if app.remotes.get(&pk).is_some_and(|r|r.busy.is_none()) {
                        self.room_pending.remove(&pk);
                    }
                }
                if let Some(pass)=self.room_credentials.get(&slot).and_then(Value::as_str).filter(|p|p.len()<=100 && !p.contains('\0')) {
                    if self.attempted.insert(pk) { self.room_pending.insert(pk,(slot,pass.into())); app.login(pk,pass); }
                }
            }
        }
    }

    /// The body of /api/state.
    pub fn state(&mut self) -> String {
        state_body(&self.app, &mut self.ids, &mut self.state_cache, self.preference_seed.as_ref(), self.session_id.as_deref(), self.saved.as_ref(), self.paused)
    }

    /// Settings → Radio, while connected.
    pub fn settings(&self) -> Option<Value> {
        let app = &self.app;
        if !app.connected() { return None; }
        let device = app.device.as_ref();
        Some(json!({"model":device.map(|d| &d.model),"firmware":device.map(|d| &d.version),"console":device.is_some_and(|d|d.fw_ver>=14),"pathHash":device.and_then(|d|d.path_hash_mode),"scope":app.default_scope.as_ref().map(|s|s.as_ref().map(|c|c.0.as_str()).unwrap_or("")),"tuning":app.tuning,"autoadd":app.autoadd,"preferences":app.me.as_ref().map(|m|[m.manual_add_contacts,m.telemetry_modes,m.advert_loc_policy,m.multi_acks]),"channels":app.channels.iter().map(|c|json!([c.idx,c.name])).collect::<Vec<_>>(),"free":app.free_channel_slot(),"custom":app.custom_vars,"battery":app.batt}))
    }

    /// Settings → Contacts.
    pub fn contacts(&mut self) -> Value {
        contacts_json(&self.app, &mut self.ids)
    }

    /// The saved or current companion, if it is the one this transport and endpoint name.
    pub fn known_target(&self, transport: &str, endpoint: &str) -> Option<Target> {
        [self.saved.as_ref(),self.app.target.as_ref()].into_iter().flatten().find(|t| match (t,transport) {
            (Target::Serial(p),"serial") => p==endpoint, (Target::Ble{id,..},"ble") => id==endpoint, _ => false }).cloned()
    }

    /// Connect to a companion the visitor chose; it is saved for reconnecting once it identifies itself.
    pub fn connect(&mut self, t: Target) {
        self.pending=Some(t.clone()); self.paused=false; self.retry=Instant::now()+Duration::from_secs(10);
        self.app.me=None; self.app.remotes.clear(); self.room_pending.clear(); self.attempted.clear();
        self.app.connect(t);
    }

    pub fn disconnect(&mut self) {
        self.paused=true; self.pending=None; self.app.disconnect();
    }

    /// Disconnect and stop reconnecting to the saved companion.
    pub fn forget(&mut self) -> Result<(), &'static str> {
        if save_target(&self.profile,None).is_err() { return Err("Could not clear saved companion"); }
        self.saved=None; self.pending=None; self.paused=true; self.app.disconnect();
        Ok(())
    }

    /// Everything the page can ask of the radio once it is connected (connecting, scanning and
    /// updating are the caller's, as they depend on how Farscape is run).
    pub fn action(&mut self, value: &Value) -> Outcome {
        let Service { app, ids, room_credentials, room_pending, attempted, room_file, .. } = self;
        let text = |k: &str| value[k].as_str().unwrap_or("");
        let result = match text("op") {
            _ if !app.connected() || app.me.is_none() => Err("Radio is not ready"),
            "send" | "retry" | "room-login" | "room-logout" | "room-resync" => (|| {
                let id = value["destination"].as_u64().or(value["channel"].as_u64()).ok_or("Select a destination")?;
                let key = ids.iter().find(|(_,i)| **i as u64==id).map(|(k,_)|*k).ok_or("Unknown destination")?;
                let contact = match key { ChatKey::Contact(pk) => Some(app.contact(&pk).filter(|c|contact_kind(c.kind).is_some()).ok_or("This contact is no longer on the radio; add it again from Contacts to send")?), _=>None };
                if !matches!(text("op"), "send" | "retry") {
                    let pk=contact.filter(|c|c.kind==crate::proto::ADV_ROOM).ok_or("Select a room")?.pubkey;
                    let pass=text("password");
                    let slot=format!("{}:{}",crate::util::hex(&app.me.as_ref().unwrap().pubkey),crate::util::hex(&pk));
                    if text("op")=="room-logout" {
                        let mut next=room_credentials.clone();
                        if next.remove(&slot).is_some(){save_json(room_file,&json!(next)).map_err(|_|"Could not forget room password")?;*room_credentials=next;}
                        attempted.insert(pk);room_pending.remove(&pk);app.logout(pk);
                    }
                    else if text("op")=="room-resync" {
                        if app.remotes.get(&pk).is_some_and(|r|r.busy.is_some()) {return Err("Room login already pending");}
                        let pass=room_credentials.get(&slot).and_then(Value::as_str).ok_or("Log in once to save this room password")?;
                        attempted.insert(pk);
                        app.remote(pk).logged_in=None;
                        room_pending.insert(pk,(slot,pass.into()));
                        app.login(pk,pass);
                    }
                    else if pass.len()<=100 && !pass.contains('\0') {
                        if app.remotes.get(&pk).is_some_and(|r|r.busy.is_some() || r.logged_in.is_some()) {return Err("Room already logged in or login pending");}
                        attempted.insert(pk);
                        room_pending.insert(pk,(slot,pass.into()));
                        app.login(pk,pass);
                    }
                    else { return Err("Invalid room password"); }
                    return Ok(());
                }
                let mut limit=crate::proto::MAX_TEXT_LEN;
                match key {
                    ChatKey::Channel(secret) => {
                        if !app.channels.iter().any(|c|c.secret==secret) {return Err("Channel unavailable");}
                        if !app.channel_confirmed(&secret) {return Err("Channel is cached but not confirmed by the radio; verification will retry automatically");}
                        limit=crate::proto::channel_text_limit(&app.me.as_ref().unwrap().name);
                    }
                    ChatKey::Contact(pk) if contact.is_some_and(|c|c.kind==crate::proto::ADV_ROOM) => {
                        if app.remotes.get(&pk).and_then(|r|r.logged_in).is_none() {return Err("Log into the room first");}
                        limit=crate::proto::MAX_ROOM_POST_LEN;
                    }
                    _=>{}
                }
                if text("op")=="retry" {
                    let message=value["message"].as_u64().ok_or("Select a message")?;
                    return if app.retry_text(key,message) {Ok(())} else {Err("That message can no longer be retried")};
                }
                let msg=text("text").trim();
                if msg.is_empty() || msg.contains('\0') {return Err("Invalid message content");}
                if msg.len()>limit {return Err("Message is longer than this conversation allows");}
                app.send_text(key,msg); Ok(())
            })(),
            "path-hash" if app.device.as_ref().and_then(|d|d.path_hash_mode).is_some() => {
                if let Some(n)=value["mode"].as_u64().filter(|&n|n<=2) {app.save_path_hash_mode(n as u8);Ok(())} else {Err("Invalid path hash size")}
            }
            "scope" if app.default_scope.is_some() && value["name"].is_string() && text("name").len()<=30 && !text("name").contains('\0') => {
                let n=text("name").trim().trim_start_matches('#'); app.save_scope((!n.is_empty()).then_some(n));Ok(())
            }
            "tuning" if app.tuning.is_some() => {
                let int=|key|value[key].as_u64().and_then(|v|u32::try_from(v).ok());
                if let (Some(rx),Some(air))=(int("rx"),int("air")) {app.save_tuning(rx,air);Ok(())} else {Err("Invalid tuning values")}
            }
            "preferences" => (|| {
                let int=|key,max|value[key].as_u64().filter(|&n|n<=max).map(|n|n as u8).ok_or("Invalid preferences");
                let telemetry = int("basic",2)? | int("location",2)?<<2 | int("sensor",2)?<<4;
                let manual=int("manual",1)?; let share=int("share",1)?; let acks=int("acks",1)?;
                if app.autoadd.is_some() {app.save_autoadd(int("config",31)?,int("hops",64)?);}
                app.save_other(manual,telemetry,share,acks); Ok(())
            })(),
            "custom" if app.custom_vars.iter().any(|(k,_)|k==text("name")) && value["value"].is_string() && text("value").len()<=100 && !text("value").contains('\0') => {app.save_custom_var(text("name"),text("value"));Ok(())}
            "channel" => (|| {
                let max=app.device.as_ref().ok_or("Channel capacity not available")?.max_channels;
                let slot=value["slot"].as_u64().filter(|&s|s<u64::from(max)).ok_or("Invalid channel slot")? as u8;
                let existing=app.channels.iter().find(|c|c.idx==slot);
                if value["remove"].as_bool()==Some(true) {
                    let Some(secret)=existing.map(|c|c.secret).filter(|_|confirmed(value,"REMOVE")) else {return Err("Channel removal requires confirmation")};
                    app.set_channel(slot,"",[0;16]);
                    if clear_history_too(value) {app.clear_history(ChatKey::Channel(secret));}
                    return Ok(());
                }
                let name=text("name").trim();
                if name.is_empty() || name.len()>31 || name.contains('\0') {return Err("Invalid channel name");}
                let key=if !text("key").is_empty() {crate::util::unhex(text("key")).and_then(|v|<[u8;16]>::try_from(v).ok())} else if name.starts_with('#') {Some(crate::util::hashtag_secret(name))} else {existing.map(|c|c.secret)};
                app.set_channel(slot,name,key.ok_or("Enter a 32-digit hex channel key or a #hashtag name")?);Ok(())
            })(),
            "channel-key" if confirmed(value,"REVEAL") => {
                if let Some(ch)=app.channels.iter().find(|c|Some(u64::from(c.idx))==value["slot"].as_u64()) {return Outcome::Reply(200,json!({"key":crate::util::hex(&ch.secret)}));}
                Err("Channel not found")
            }
            "key-export" if confirmed(value,"EXPORT") => {app.private_key=None;app.export_private_key();Ok(())}
            "key-read" if confirmed(value,"EXPORT") => {return Outcome::Reply(200,json!({"key":app.private_key.take().map(|k|crate::util::hex(&k))}));}
            "key-import" if confirmed(value,"IMPORT") => {
                if let Some(k)=crate::util::unhex(text("key")).and_then(|v|<[u8;64]>::try_from(v).ok()) {app.import_private_key(k);Ok(())} else {Err("Enter a 128-digit hexadecimal key")}
            }
            "reset" if confirmed(value,"RESET") => {app.factory_reset();Ok(())}
            "reboot" if confirmed(value,"REBOOT") => {app.reboot();Ok(())}
            "remove-contact" => (|| {
                let id = value["destination"].as_u64().ok_or("Select a contact")?;
                let key = ids.iter().find(|(_,i)| **i as u64==id).map(|(k,_)|*k).ok_or("Unknown contact")?;
                let ChatKey::Contact(pk) = key else { return Err("Select a contact") };
                let contact = app.contact(&pk).filter(|c|contact_kind(c.kind).is_some()).ok_or("Contact unavailable")?;
                if !confirmed(value,"REMOVE") {return Err("Contact removal requires confirmation");}
                let name = contact.name.clone(); app.remove_contact(pk,&name);
                if clear_history_too(value) {app.clear_history(key);}
                Ok(())
            })(),
            "clear-history" => (|| {
                if !confirmed(value,"CLEAR") {return Err("Deleting message history requires confirmation");}
                let key = if let Some(id)=value["destination"].as_u64() { ids.iter().find(|(_,i)| **i as u64==id).map(|(k,_)|*k).ok_or("Unknown conversation")? }
                    else if let Some(pk)=contact_key(value) { ChatKey::Contact(pk) }
                    else { crate::store::parse_key(text("history")).ok_or("Select a conversation")? };
                app.clear_history(key); Ok(())
            })(),
            "telemetry" => {app.request_self_telemetry();Ok(())}
            "diagnostics" => {return Outcome::Reply(200,json!({"telemetry":app.self_telemetry,"console":app.cli_log}));}
            "cli" if app.device.as_ref().is_some_and(|d|d.fw_ver>=14) && !text("command").trim().is_empty() && text("command").len()<=120 && !text("command").contains(['\0','\r','\n']) => {app.run_cli(text("command"));Ok(())}
            "rf" => (|| {
                let int = |name: &str, min: i64, max: i64| value[name].as_i64().filter(|n| (min..=max).contains(n)).ok_or("Invalid RF parameters");
                let khz = int("frequency",150000,2500000)? as u32;
                let bw = int("bandwidth",1000,500000)? as u32;
                let sf = int("sf",5,12)? as u8;
                let cr = int("cr",5,8)? as u8;
                let me = app.me.as_ref().ok_or("Radio is not ready")?;
                let tx = int("power",-9,i64::from(me.max_tx_power))? as i8;
                let old_repeat = app.device.as_ref().and_then(|d|d.repeat);
                let repeat = old_repeat.map(|old|value["repeat"].as_bool().unwrap_or(old));
                if repeat == Some(true) && !app.repeat_freqs.is_empty() && !app.repeat_freqs.iter().any(|&(lo,hi)|(lo..=hi).contains(&khz)) {return Err("Repeat is not allowed on this frequency");}
                let change_power = me.tx_power != tx;
                if (khz,bw,sf,cr) != (me.freq_khz,me.bw_hz,me.sf,me.cr) || repeat != old_repeat {app.save_radio(khz,bw,sf,cr,repeat);}
                if change_power {app.save_tx_power(tx);}
                Ok(())
            })(),
            "location" => {
                if let (Some(lat),Some(lon)) = (value["lat"].as_f64().filter(|n|(-90.0..=90.0).contains(n)),value["lon"].as_f64().filter(|n|(-180.0..=180.0).contains(n))) {app.save_location(lat,lon);Ok(())} else {Err("Invalid latitude or longitude")}
            }
            "pin" => {
                if let Some(pin)=value["pin"].as_u64().filter(|p|*p==0 || (100000..=999999).contains(p)) {app.save_pin(pin as u32);Ok(())} else {Err("Use six digits or 0 to clear the PIN")}
            }
            "read-clock" => {app.read_device_clock();Ok(())}
            "refresh-contacts" => {app.refresh_contacts();Ok(())}
            "add-contact" if value["card"].is_string() => match parse_contact_card_link(value).unwrap_or(Err("Missing card")) {
                Ok((card,raw)) => {
                    if app.me.as_ref().is_some_and(|m|m.pubkey==card.pubkey) {Err("That is this companion's own card")}
                    else {
                        let existing=app.contact(&card.pubkey).is_some();
                        app.add_contact_card(&card,&raw);
                        let key=ChatKey::Contact(card.pubkey); let next=ids.len(); let id=*ids.entry(key).or_insert(next);
                        return Outcome::Reply(202,json!({"accepted":true,"id":id,"existing":existing}));
                    }
                }
                Err(e) => Err(e),
            },
            "add-contact" => match parse_new_contact(value) {
                Ok((pk,name,kind)) => {
                    if app.me.as_ref().is_some_and(|m|m.pubkey==pk) {Err("That is this companion's own key")}
                    else {
                        let existing=app.contact(&pk).is_some();
                        if !existing {app.add_contact(pk,&name,kind);}
                        // The conversation id is fixed now, so the page can open it once the radio confirms.
                        let key=ChatKey::Contact(pk); let next=ids.len(); let id=*ids.entry(key).or_insert(next);
                        return Outcome::Reply(202,json!({"accepted":true,"id":id,"existing":existing}));
                    }
                }
                Err(e) => Err(e),
            },
            "contact-add-heard" => match contact_key(value) {
                Some(pk) if app.contact(&pk).is_some() => Err("That node is already a contact"),
                Some(pk) => if app.add_discovered(pk) {Ok(())} else {Err("That node is no longer in the heard list")},
                None => Err("Select a node"),
            },
            "contact-add-all-heard" => {
                let keys: Vec<_> = app.discovered.iter().map(|d|d.pubkey).filter(|pk|app.contact(pk).is_none()).collect();
                if keys.is_empty() {Err("No heard nodes to add")} else {for pk in keys {app.add_discovered(pk);} Ok(())}
            }
            "contact-dismiss" => match contact_key(value) { Some(pk) => {app.dismiss_discovered(pk);Ok(())}, None => Err("Select a node") },
            "contact-favourite" => match (contact_key(value), value["favourite"].as_bool()) {
                (Some(pk), Some(on)) => if app.set_favourite(pk,on) {Ok(())} else {Err("Contact unavailable")},
                _ => Err("Select a contact"),
            },
            "contact-reset-path" => match contact_key(value) {
                Some(pk) => if app.reset_contact_path(pk) {Ok(())} else {Err("Contact unavailable")},
                None => Err("Select a contact"),
            },
            "contact-delete" => (|| {
                let pk = contact_key(value).ok_or("Select a contact")?;
                let name = app.contact(&pk).map(|c|c.name.clone()).ok_or("Contact unavailable")?;
                if !confirmed(value,"REMOVE") {return Err("Contact removal requires confirmation");}
                app.remove_contact(pk,&name);
                if clear_history_too(value) {app.clear_history(ChatKey::Contact(pk));}
                Ok(())
            })(),
            "contact-bulk" => match bulk_contact_change(app,value) {
                Ok(changed) => return Outcome::Reply(202,json!({"accepted":true,"changed":changed})),
                Err(e) => Err(e),
            },
            "advert" => {app.advert(value["flood"].as_bool().unwrap_or(false));Ok(())}
            "clock" => {app.sync_clock();Ok(())}
            "name" if !text("name").trim().is_empty() && text("name").len()<=31 && !text("name").contains('\0') => {app.save_name(text("name"));Ok(())}
            _ => Err("Unsupported or invalid action"),
        };
        result.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// /api/state as it was built before its messages were kept between polls.
    fn reference_state(app: &App, ids: &mut HashMap<ChatKey, usize>, seed: Option<&[u8;32]>, session: Option<&str>, saved: Option<&Target>, paused: bool) -> Value {
        let channels: Vec<_> = app.channels.iter().map(|ch| {
            let k = ChatKey::Channel(ch.secret);
            let next = ids.len(); let id = *ids.entry(k).or_insert(next);
            let chat = app.chats.get(&k);
            let messages: Vec<_> = chat.into_iter().flat_map(|c| c.msgs.iter().rev().take(250)).map(|m| web_message(id, m)).collect();
            json!({"id":id,"slot":ch.idx,"preferenceId":seed.map(|seed|channel_preference_id(seed,&ch.secret)),"name":app.chat_title(&k),"confirmed":app.channel_confirmed(&ch.secret),"unread":chat.map_or(0,|c| c.unread),"messages":messages})
        }).collect();
        let mut contacts: Vec<_> = app.contacts.iter().filter_map(|c| {
            let kind = contact_kind(c.kind)?;
            let key = ChatKey::Contact(c.pubkey);
            let next = ids.len(); let id = *ids.entry(key).or_insert(next);
            let chat = app.chats.get(&key);
            let messages: Vec<_> = chat.into_iter().flat_map(|c| c.msgs.iter().rev().take(250)).map(|m| web_message(id,m)).collect();
            let remote = app.remotes.get(&c.pubkey);
            Some(json!({"id":id,"preferenceId":seed.map(|seed|contact_preference_id(seed,&c.pubkey)),"kind":kind,"name":app.chat_title(&key),"unread":chat.map_or(0,|c|c.unread),"messages":messages,"joined":remote.and_then(|r|r.logged_in).is_some(),"busy":remote.and_then(|r|r.busy),"login_error":remote.and_then(|r|r.login_error.as_deref())}))
        }).collect();
        contacts.extend(history_only_contacts(app).into_iter().map(|pk| {
            let key = ChatKey::Contact(pk);
            let next = ids.len(); let id = *ids.entry(key).or_insert(next);
            let chat = app.chats.get(&key);
            let messages: Vec<_> = chat.into_iter().flat_map(|c| c.msgs.iter().rev().take(250)).map(|m| web_message(id,m)).collect();
            json!({"id":id,"preferenceId":seed.map(|seed|contact_preference_id(seed,&pk)),"kind":"dm","name":app.chat_title(&key),"unread":chat.map_or(0,|c|c.unread),"messages":messages,"joined":false,"busy":null,"login_error":null,"onRadio":false})
        }));
        let radio = app.me.as_ref().map(|m| json!({"name":m.name,"frequency":m.freq_khz,"bandwidth":m.bw_hz,"sf":m.sf,"cr":m.cr,"power":m.tx_power,"maxPower":m.max_tx_power,"lat":m.lat,"lon":m.lon,"repeat":app.device.as_ref().and_then(|d| d.repeat),"clock":app.device_clock.map(|(t,_)|t)}));
        json!({"connection":match &app.conn {Conn::Connected=>"Connected",Conn::Disconnected=>"Disconnected",Conn::Connecting(_)=>"Connecting"},"channelSyncReady":app.channel_sync_ready(),"preferenceSession":session,"radioIdentity":app.me.as_ref().map(|m|crate::util::hex(&m.pubkey)),"channels":channels,"contacts":contacts,"radio":radio,"remembered":saved.is_some(),"link":link_json(app,saved,paused),"limit":crate::proto::channel_text_limit(app.me.as_ref().map_or("",|m|m.name.as_str())),"limits":{"dm":crate::proto::MAX_TEXT_LEN,"room":crate::proto::MAX_ROOM_POST_LEN,"channel":crate::proto::channel_text_limit(app.me.as_ref().map_or("",|m|m.name.as_str()))}})
    }

    #[test]
    fn kept_state_messages_match_a_fresh_build_after_every_change() {
        use crate::app::{Channel, Message, Status};
        let (ann, ben) = ([0xA1; 32], [0xB2; 32]);
        let mut app = crate::app::tests::app_with_contacts(&[(ann, "Ann"), (ben, "Ben")], &[]);
        let (public, quiet) = ([1; 16], [2; 16]);
        app.channels = vec![Channel { idx: 0, name: "Public".into(), secret: public }, Channel { idx: 1, name: "#quiet".into(), secret: quiet }];
        let message = |id: u64, out: bool| Message { id, out, ts: 1_000 + id as u32, recv: 1_000 + id, author: format!("Sam {id}"), text: format!("text \"{id}\"\n"),
            status: if out { Status::Sent } else { Status::Received }, txt_type: 0, snr: Some(-3.5), path_len: 2, ack: 0, attempt: 0, deadline: None, repeats: Vec::new() };
        for id in 1..=300 { app.chats.entry(ChatKey::Channel(public)).or_default().msgs.push(message(id, id % 7 == 0)); }
        for id in 301..=310 { app.chats.entry(ChatKey::Contact(ann)).or_default().msgs.push(message(id, id % 2 == 0)); }
        let seed = [9; 32];
        let (mut ids, mut fresh_ids, mut cache) = (HashMap::new(), HashMap::new(), StateCache::default());
        let mut check = |app: &App, what: &str| {
            let body: Value = serde_json::from_str(&state_body(app, &mut ids, &mut cache, Some(&seed), Some("session"), None, false)).unwrap();
            assert_eq!(body, reference_state(app, &mut fresh_ids, Some(&seed), Some("session"), None, false), "{what}");
            cache.messages.get(&ChatKey::Contact(ann)).map(|m| m.json.as_ptr())
        };
        let kept = check(&app, "first poll");
        assert_eq!(check(&app, "unchanged"), kept, "an unchanged conversation reuses its JSON");
        app.chats.get_mut(&ChatKey::Channel(public)).unwrap().msgs[290].status = Status::Delivered(1200);
        check(&app, "a status change among the newest messages");
        app.chats.get_mut(&ChatKey::Channel(public)).unwrap().msgs[3].status = Status::Failed;
        check(&app, "a status change in a message too old to be sent");
        app.chats.get_mut(&ChatKey::Contact(ann)).unwrap().msgs.push(message(311, true));
        assert_ne!(check(&app, "a new message"), kept);
        app.chats.get_mut(&ChatKey::Contact(ann)).unwrap().msgs.retain(|m| m.id != 305);
        check(&app, "a message removed");
        app.chats.entry(ChatKey::Channel(quiet)).or_default().msgs.push(message(400, false));
        check(&app, "a first message in a quiet channel");
        app.contacts.retain(|c| c.pubkey != ann);
        assert!(check(&app, "a contact removed").is_some(), "a companion dropped from the radio keeps its conversation");
        app.contacts.retain(|c| c.pubkey != ben);
        check(&app, "a contact with no messages removed");
        app.chats.remove(&ChatKey::Contact(ann));
        assert_eq!(check(&app, "its history deleted"), None, "a conversation no longer listed is forgotten");
        app.chats.remove(&ChatKey::Channel(public));
        check(&app, "history deleted");
    }

    #[test]
    fn bulk_contact_changes_apply_to_each_selected_contact() {
        let (ann, ben, cat) = ([0x11; 32], [0x22; 32], [0x33; 32]);
        let mut app = crate::app::tests::app_with_contacts(&[(ann, "Ann"), (ben, "Ben")], &[(cat, "Cat")]);
        let hex = |pk: &[u8; 32]| crate::util::hex(pk);
        let bulk = |app: &mut App, v: Value| bulk_contact_change(app, &v);
        assert_eq!(bulk(&mut app, json!({"change":"favourite","keys":[hex(&ann),hex(&ben),hex(&cat)]})), Ok(2), "the heard node is skipped");
        assert_eq!(bulk(&mut app, json!({"change":"remove","keys":[hex(&ann)]})), Err("Contact removal requires confirmation"));
        assert_eq!(bulk(&mut app, json!({"change":"add","keys":[hex(&cat),hex(&ann)]})), Ok(1), "only heard nodes are added");
        assert_eq!(bulk(&mut app, json!({"change":"dismiss","keys":[hex(&cat)]})), Ok(1));
        assert!(app.discovered.is_empty());
        assert_eq!(bulk(&mut app, json!({"change":"favourite","keys":[]})), Err("Select some contacts"));
        assert_eq!(bulk(&mut app, json!({"change":"melt","keys":[hex(&ann)]})), Err("Unknown bulk change"));
        let removals = crate::app::tests::queued_commands(&app).len();
        assert_eq!(bulk(&mut app, json!({"change":"remove","confirm":"REMOVE","keys":[hex(&ann),hex(&ben)]})), Ok(2));
        assert_eq!(crate::app::tests::queued_commands(&app)[removals..].iter().filter(|&&c| c == crate::proto::CMD_REMOVE_CONTACT).count(), 2);
    }

    #[test]
    fn the_connection_page_never_shows_the_bluetooth_pin() {
        let ble=Target::Ble{id:"AA:BB".into(),name:"MeshPod".into(),pin:123456};
        let shown=describe_target(&ble);
        assert_eq!(shown,json!({"kind":"ble","endpoint":"AA:BB","name":"MeshPod"}));
        let app=crate::app::tests::app_with_contacts(&[],&[]);
        let link=link_json(&app,Some(&ble),false);
        assert!(!link.to_string().contains("123456"));
        assert_eq!(link["status"],"Connected");assert_eq!(link["autoReconnect"],true);
        assert_eq!(link_json(&app,Some(&ble),true)["autoReconnect"],false,"a manual disconnect pauses reconnection");
        assert_eq!(link_json(&app,None,false)["saved"],Value::Null);
    }

    #[test]
    fn saved_ble_target_is_selected_for_startup_retry() {
        let target=Target::Ble{id:"device-address".into(),name:"Companion".into(),pin:123456};
        let saved=decode_target(&encode_target(&target));
        assert_eq!(startup_retry_target(false,true,true,None,saved.as_ref()),Some(target));
    }

    #[test]
    fn startup_retry_respects_pause_connection_and_retry_deadline() {
        let target=Target::Tcp("127.0.0.1:4500".parse().unwrap());
        assert_eq!(startup_retry_target(true,true,true,None,Some(&target)),None);
        assert_eq!(startup_retry_target(false,false,true,None,Some(&target)),None);
        assert_eq!(startup_retry_target(false,true,false,None,Some(&target)),None);
    }

    #[test]
    fn companion_profiles_reopen_and_can_be_forgotten() {
        let dir=std::env::var_os("TMPDIR").map(std::path::PathBuf::from).unwrap_or_else(std::env::temp_dir).join(format!("mesh-profile-test-{}",std::process::id()));
        std::fs::create_dir(&dir).unwrap(); let path=dir.join("profile.json");
        for target in [Target::Tcp("127.0.0.1:4500".parse().unwrap()),Target::Serial("/dev/ttyACM0".into()),Target::Ble{id:"id".into(),name:"Companion".into(),pin:123456},Target::Page{transport:"ble".into(),name:"MeshCore-1a2b".into()}] {
            save_target(&path,Some(&target)).unwrap(); assert_eq!(load_target(&path),Some(target));
        }
        #[cfg(unix)] {use std::os::unix::fs::PermissionsExt;assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode()&0o777,0o600);}
        save_target(&path,None).unwrap();assert_eq!(load_target(&path),None);
        // A save interrupted before its rename (power loss) leaves the temporary file behind;
        // later saves must still work.
        std::fs::write(path.with_extension("new"),b"{\"partial").unwrap();
        let target=Target::Tcp("127.0.0.1:4501".parse().unwrap());
        save_target(&path,Some(&target)).unwrap();assert_eq!(load_target(&path),Some(target));
        assert!(!path.with_extension("new").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn new_contact_requests_are_validated() {
        let key = "ab".repeat(32);
        assert_eq!(parse_new_contact(&json!({"key":key,"name":" Sam ","type":"room"})), Ok(([0xab;32],"Sam".into(),crate::proto::ADV_ROOM)));
        assert_eq!(parse_new_contact(&json!({"key":key.to_uppercase()})), Ok(([0xab;32],"abababab".into(),crate::proto::ADV_CHAT)));
        assert!(parse_new_contact(&json!({"key":&key[2..]})).is_err());
        assert!(parse_new_contact(&json!({"key":"0".repeat(64)})).is_err());
        assert!(parse_new_contact(&json!({"key":"zz".repeat(32)})).is_err());
        assert!(parse_new_contact(&json!({"key":key,"type":"repeater"})).is_err());
        assert!(parse_new_contact(&json!({"key":key,"name":"x".repeat(32)})).is_err());
        assert!(parse_new_contact(&json!({"key":key,"name":"a\nb"})).is_err());
    }

    #[test]
    fn reset_requires_explicit_confirmation() {
        assert!(!confirmed(&json!({"op":"reset"}), "RESET"));
        assert!(!confirmed(&json!({"confirm":"reset"}), "RESET"));
        assert!(confirmed(&json!({"confirm":"RESET"}), "RESET"));
    }

    #[test]
    fn preference_seed_is_persistent_and_private() {
        let dir=std::env::temp_dir().join(format!("farscape-preference-key-{}-{}",std::process::id(),crate::util::now()));
        std::fs::create_dir_all(&dir).unwrap(); let path=dir.join("key");
        let first=preference_seed(&path).unwrap(); assert_eq!(first,preference_seed(&path).unwrap());
        #[cfg(unix)] {use std::os::unix::fs::PermissionsExt;assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,0o600);}
        // A key file cut short while first written (power loss) is replaced, not rejected forever.
        for partial in [&[][..],&first[..5]] {
            std::fs::write(&path,partial).unwrap();
            let fresh=preference_seed(&path).unwrap(); assert_eq!(fresh,preference_seed(&path).unwrap()); assert_ne!(fresh,first);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn channel_preference_ids_are_stable_opaque_and_keyed() {
        let seed=[7u8;32]; let secret=[9u8;16];
        let id=channel_preference_id(&seed,&secret);
        assert_eq!(id,channel_preference_id(&seed,&secret));
        assert_ne!(id,channel_preference_id(&[8;32],&secret));
        assert_ne!(id,channel_preference_id(&seed,&[10;16]));
        assert!(!id.contains(&crate::util::hex(&secret)));
        assert_ne!(id,contact_preference_id(&seed,&[9;32]));
    }

    #[test]
    fn web_message_uses_sender_timestamp_unless_missing() {
        let mut m = crate::app::Message { id: 4, out: false, ts: 1_700_000_000, recv: 1_700_003_600,
            author: "Sam".into(), text: "Delayed message".into(), status: crate::app::Status::Received,
            txt_type: 0, snr: None, path_len: 0, ack: 0, attempt: 0, deadline: None, repeats: vec![] };
        assert_eq!(web_message(0, &m)[1], json!(1_700_000_000u64));
        m.ts = 0;
        assert_eq!(web_message(0, &m)[1], json!(1_700_003_600u64));
    }

    #[test]
    fn a_radio_the_page_opened_runs_through_the_service_and_is_never_reopened_from_here() {
        unsafe { std::env::set_var("XDG_DATA_HOME", std::env::temp_dir().join("mc-app-test")) };
        let mut svc = Service::new();
        let saved_before = svc.saved.clone();
        svc.connect(Target::Page { transport: "serial".into(), name: "T-Echo".into() });
        svc.tick();
        assert!(svc.app.connected(), "the page opened the radio before telling the service");
        // One command at a time, as with a native link.
        assert_eq!(svc.app.take_outgoing(), vec![crate::proto::device_query()]);
        assert!(svc.app.take_outgoing().is_empty());

        let mut info = vec![crate::proto::RESP_DEVICE_INFO, 9, 175, 8, 0, 0, 0, 0];
        info.extend_from_slice(b"1 Nov 2026\0\0");
        info.extend_from_slice(&{ let mut m = b"Simulated T-Echo".to_vec(); m.resize(40, 0); m });
        info.extend_from_slice(&{ let mut m = b"v1.18.0".to_vec(); m.resize(20, 0); m });
        svc.app.page_frame(info);
        svc.tick();
        assert_eq!(svc.app.device.as_ref().map(|d| d.model.as_str()), Some("Simulated T-Echo"));
        assert_eq!(svc.app.take_outgoing(), vec![crate::proto::app_start()]);
        let state: Value = serde_json::from_str(&svc.state()).unwrap();
        assert_eq!(state["link"]["target"], json!({"kind":"serial","endpoint":"T-Echo","name":"T-Echo","page":true}));

        svc.app.page_closed(Some("The radio was unplugged".into()));
        svc.tick();
        assert_eq!(svc.app.conn, Conn::Disconnected);
        assert_eq!(svc.app.last_error.as_deref(), Some("The radio was unplugged"));
        // Frames after the link closed are ignored, and the page's radio is not reopened or saved.
        svc.app.page_frame(vec![crate::proto::RESP_OK]);
        svc.retry = Instant::now() - Duration::from_secs(1);
        svc.tick();
        assert_eq!(svc.app.conn, Conn::Disconnected);
        assert_eq!(svc.saved, saved_before);
        assert!(svc.app.take_outgoing().is_empty());
    }
}
