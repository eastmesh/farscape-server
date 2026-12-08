use crate::{app::{App, ChatKey, Conn}, link::{self, Target, Scanner}};
use serde_json::{Value, json};
use std::{collections::HashMap, io::Read, net::SocketAddr, sync::Arc, time::Duration};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

fn channel_preference_id(seed: &[u8;32], secret: &[u8;16]) -> String {
    let mut input=b"farscape-channel-preference-v1\0".to_vec(); input.extend_from_slice(secret);
    crate::util::hex(&crate::util::hmac_sha256(seed,&input))
}
fn contact_preference_id(seed: &[u8;32], key: &[u8;32]) -> String {
    let mut input=b"farscape-contact-preference-v1\0".to_vec(); input.extend_from_slice(key);
    crate::util::hex(&crate::util::hmac_sha256(seed,&input))
}
fn preference_seed(path:&std::path::Path) -> std::io::Result<[u8;32]> {
    match std::fs::read(path) {
        Ok(bytes)=>if let Ok(seed)=<[u8;32]>::try_from(bytes) { return Ok(seed) },
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
        Err(e)=>return Err(e),
    }
    // Missing, or cut short by power loss while it was first written (so no preference can have been
    // stored under it): make a new one. Written whole and renamed into place, so it is never partial.
    let mut seed=[0u8;32];getrandom::fill(&mut seed).map_err(|e|std::io::Error::other(e.to_string()))?;
    let tmp=path.with_extension("new");
    let mut opts=std::fs::OpenOptions::new();opts.write(true).create(true).truncate(true);
    #[cfg(unix)] {use std::os::unix::fs::OpenOptionsExt;opts.mode(0o600);}
    let result=(||{ use std::io::Write; let mut f=opts.open(&tmp)?; f.write_all(&seed)?; f.sync_all()?; std::fs::rename(&tmp,path) })();
    if result.is_err(){let _=std::fs::remove_file(&tmp);}
    result.map(|_|seed)
}
fn message_time(m: &crate::app::Message) -> u64 { if m.ts == 0 { m.recv } else { u64::from(m.ts) } }

fn web_message(id: usize, m: &crate::app::Message) -> Value {
    let timestamp = message_time(m);
    json!([id,timestamp,if m.out {"You"} else {&m.author},m.text,m.id,format!("{:?}",m.status),m.snr,m.out])
}

fn contact_kind(kind: u8) -> Option<&'static str> {
    match kind { crate::proto::ADV_CHAT => Some("dm"), crate::proto::ADV_ROOM => Some("room"), _ => None }
}

/// Companions whose messages are kept but who are no longer on the radio's contact list (the radio dropped them, for
/// example to make room for new contacts), in a fixed order. They stay listed so their conversations are not lost.
fn history_only_contacts(app: &App) -> Vec<[u8; 32]> {
    let mut keys: Vec<[u8; 32]> = app.chats.iter().filter_map(|(key, chat)| match key {
        ChatKey::Contact(pk) if !chat.msgs.is_empty() && app.contact(pk).is_none() => Some(*pk),
        _ => None,
    }).collect();
    keys.sort();
    keys
}

/// Everything the read-only e-reader page shows, using the same conversation ids as the main page.
fn kindle_snapshot<'a>(app: &'a App, ids: &mut HashMap<ChatKey, usize>) -> crate::kindle::Snapshot<'a> {
    use crate::app::Status;
    use crate::kindle::{Entry, Kind, Snapshot, Track};
    let mut conversations: Vec<(ChatKey, Kind)> = app.channels.iter().map(|c| (ChatKey::Channel(c.secret), Kind::Channel)).collect();
    conversations.extend(app.contacts.iter().filter_map(|c| {
        let kind = match contact_kind(c.kind)? { "room" => Kind::Room, _ => Kind::Dm };
        Some((ChatKey::Contact(c.pubkey), kind))
    }));
    conversations.extend(history_only_contacts(app).into_iter().map(|pk| (ChatKey::Contact(pk), Kind::Dm)));
    let mut snap = Snapshot { connection: match &app.conn {Conn::Connected=>"Connected",Conn::Disconnected=>"Disconnected",Conn::Connecting(_)=>"Connecting"}, tracks: Vec::new(), entries: Vec::new() };
    for (key, kind) in conversations {
        let next = ids.len(); let id = *ids.entry(key).or_insert(next);
        snap.tracks.push(Track { id, name: app.chat_title(&key), kind });
        for m in app.chats.get(&key).into_iter().flat_map(|c| &c.msgs) {
            // Outgoing messages are only marked when they fail.
            let status = (m.out && m.status == Status::Failed).then_some("Failed");
            snap.entries.push(Entry { track: id, time: message_time(m), id: m.id, author: &m.author, text: &m.text, out: m.out, status });
        }
    }
    snap
}

/// Validate an "add contact" request: 64 hex digit public key, optional name, companion or room.
/// A business card sent with a new contact: `meshcore://` and the hex of its advert, read and checked here rather
/// than trusting the page's reading of it. Only companions and room servers can be added.
fn parse_contact_card_link(v: &Value) -> Option<Result<(crate::proto::ContactCard, Vec<u8>), &'static str>> {
    let link = v["card"].as_str()?.trim();
    let raw = link.strip_prefix("meshcore://").filter(|h| h.len() <= 512).and_then(crate::util::unhex);
    let Some(card) = raw.as_deref().and_then(crate::proto::parse_contact_card) else { return Some(Err("That is not a valid MeshCore contact card")) };
    if !matches!(card.kind, crate::proto::ADV_CHAT | crate::proto::ADV_ROOM) { return Some(Err("Only companion and room server contacts can be added here")); }
    Some(Ok((card, raw.unwrap_or_default())))
}

fn parse_new_contact(v: &Value) -> Result<([u8;32], String, u8), &'static str> {
    let pk: [u8;32] = v["key"].as_str().map(str::trim).filter(|k|k.len()==64).and_then(crate::util::unhex)
        .and_then(|b|b.try_into().ok()).filter(|k|*k!=[0u8;32]).ok_or("Enter the contact's public key: 64 hexadecimal digits")?;
    let kind = match v["type"].as_str().unwrap_or("dm") { "dm" => crate::proto::ADV_CHAT, "room" => crate::proto::ADV_ROOM, _ => return Err("Choose companion or room server") };
    let name = v["name"].as_str().unwrap_or("").trim();
    if name.len() > 31 || name.chars().any(char::is_control) { return Err("Name must be at most 31 bytes, without control characters"); }
    let name = if name.is_empty() { crate::util::hex(&pk[..4]) } else { name.to_string() };
    Ok((pk, name, kind))
}

/// An action's largest body: room for a bulk change to every contact a radio can hold (about 67 bytes a key).
const MAX_ACTION_BYTES: usize = 40_000;
/// The most contacts one bulk change takes.
const MAX_BULK: usize = 500;

/// Whether an action asks for the conversation's message history to be deleted too.
fn clear_history_too(v: &Value) -> bool { v["clearHistory"].as_bool() == Some(true) }

fn confirmed(v: &Value, expected: &str) -> bool { v["confirm"].as_str() == Some(expected) }

/// A contact's public key from an action's `key`: 64 hexadecimal digits.
fn contact_key(v: &Value) -> Option<[u8;32]> {
    v["key"].as_str().map(str::trim).filter(|k|k.len()==64).and_then(crate::util::unhex).and_then(|b|b.try_into().ok())
}

fn contact_type(kind: u8) -> &'static str {
    match kind { crate::proto::ADV_CHAT=>"companion", crate::proto::ADV_REPEATER=>"repeater", crate::proto::ADV_ROOM=>"room", crate::proto::ADV_SENSOR=>"sensor", _=>"unknown" }
}

/// One change applied to many contacts (or heard nodes) at once from Settings → Contacts. Contacts the change
/// does not apply to (already a favourite, no route to reset, gone from the radio) are skipped. Returns how many changed.
fn bulk_contact_change(app: &mut App, value: &Value) -> Result<usize, &'static str> {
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
fn contacts_json(app: &App, ids: &mut HashMap<ChatKey, usize>) -> Value {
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
const STATE_MESSAGES: usize = 250;

/// What /api/state keeps between polls. Every open page asks every 1.5 s, and nearly all of the answer is message
/// history that has not changed, so each conversation's messages are kept as JSON text and made again only when they
/// change.
#[derive(Default)]
struct StateCache {
    messages: HashMap<ChatKey, MessagesJson>,
    preference_ids: HashMap<ChatKey, Option<String>>,
}

#[derive(Default)]
struct MessagesJson {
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
fn with_raw_member(object: &Value, name: &str, raw: &str) -> String { with_raw_member_text(object.to_string(), name, raw) }

/// The body of /api/state: the connection, every channel and companion or room with its newest messages, and the radio.
fn state_body(app: &App, ids: &mut HashMap<ChatKey, usize>, cache: &mut StateCache, seed: Option<&[u8; 32]>, session: Option<&str>, saved: Option<&Target>, paused: bool) -> String {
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
fn with_raw_member_text(mut text: String, name: &str, raw: &str) -> String {
    text.pop();
    if text.len() > 1 { text.push(','); }
    text.push_str(&Value::from(name).to_string());
    text.push(':');
    text.push_str(raw);
    text.push('}');
    text
}

fn encode_target(t: &Target) -> Value {
    match t {
        Target::Tcp(a) => json!({"kind":"tcp","endpoint":a.to_string()}),
        Target::Serial(p) => json!({"kind":"serial","endpoint":p}),
        Target::Ble{id,name,pin} => json!({"kind":"ble","endpoint":id,"name":name,"pin":pin}),
    }
}
/// A companion for the Connection page: how it is reached, without its Bluetooth PIN.
fn describe_target(t: &Target) -> Value {
    match t {
        Target::Tcp(a) => json!({"kind":"tcp","endpoint":a.to_string()}),
        Target::Serial(p) => json!({"kind":"serial","endpoint":p}),
        Target::Ble{id,name,..} => json!({"kind":"ble","endpoint":id,"name":name}),
    }
}

/// What the Connection page shows about the link: its state, the companion it reaches (or last reached), the saved
/// companion this service reconnects to, and the connected radio's identity, hardware and battery.
fn link_json(app: &App, saved: Option<&Target>, paused: bool) -> Value {
    let (status, detail) = match &app.conn { Conn::Connected => ("Connected", None), Conn::Connecting(s) => ("Connecting", Some(s.as_str())), Conn::Disconnected => ("Disconnected", None) };
    let device = app.device.as_ref().map(|d| json!({"model":d.model,"version":d.version,"build":d.build_date,"protocol":d.fw_ver,"maxContacts":d.max_contacts,"maxChannels":d.max_channels}));
    let battery = app.batt.filter(|_| app.connected()).map(|(mv, used, total)| json!({"mv":mv,"usedKb":used,"totalKb":total}));
    json!({"status":status,"detail":detail,"target":app.target.as_ref().map(describe_target),"since":app.connected_since,"lastError":app.last_error,
           "saved":saved.map(describe_target),"autoReconnect":saved.is_some() && !paused,
           "node":app.me.as_ref().filter(|_| app.connected()).map(|m| json!({"name":m.name,"key":crate::util::hex(&m.pubkey)})),
           "device":device.filter(|_| app.connected()),"battery":battery})
}

fn decode_target(v: &Value) -> Option<Target> {
    let e=v["endpoint"].as_str().filter(|s| !s.is_empty() && !s.contains('\0'))?;
    match v["kind"].as_str()? {
        "tcp" => e.parse::<SocketAddr>().ok().filter(|a|a.port()!=0 && !a.ip().is_unspecified()).map(Target::Tcp),
        "serial" => Some(Target::Serial(e.into())),
        "ble" => Some(Target::Ble{id:e.into(),name:v["name"].as_str()?.into(),pin:v["pin"].as_u64().filter(|&n|n<=999999)? as u32}),
        _=>None,
    }
}
fn save_target(path:&std::path::Path, target:Option<&Target>) -> std::io::Result<()> {
    save_json(path, &target.map(encode_target).unwrap_or(Value::Null))
}
fn save_json(path:&std::path::Path, value:&Value) -> std::io::Result<()> {
    use std::io::Write;
    let tmp=path.with_extension("new");
    let mut opts=std::fs::OpenOptions::new(); opts.write(true).create_new(true);
    #[cfg(unix)] {use std::os::unix::fs::OpenOptionsExt; opts.mode(0o600);}
    // A save cut short before its rename (power loss) leaves the temporary file behind: clear it,
    // or every later save would fail. create_new still never writes through an existing file or link.
    let mut f=match opts.open(&tmp) {
        Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists => { std::fs::remove_file(&tmp)?; opts.open(&tmp)? }
        other => other?,
    };
    let result=(||{ f.write_all(value.to_string().as_bytes())?; f.sync_all()?; std::fs::rename(&tmp,path) })();
    if result.is_err(){let _=std::fs::remove_file(tmp);} result
}
/// The largest settings profile the server keeps: custom notification sounds travel inside it.
const MAX_PROFILE_BYTES: usize = 32 * 1024 * 1024;
/// The most named profiles the server keeps.
const MAX_PROFILES: usize = 100;
/// A profile the browser saved to the server, shared by every browser that loads it. Only its outline is checked here;
/// the page validates each value again when it loads one, as it does for a file.
fn shared_profile(value:Value) -> Result<Value, &'static str> {
    if value["format"] != "farscape-profile" || value["version"] != 1 || !value["settings"].is_object() {
        return Err("That is not a Farscape profile");
    }
    Ok(value)
}
/// A profile's name as typed, trimmed: up to 40 characters (100 bytes) and no control characters.
fn profile_name(raw:&str) -> Option<String> {
    let name=raw.trim();
    (!name.is_empty() && name.chars().count()<=40 && name.len()<=100 && !name.chars().any(char::is_control)).then(|| name.to_owned())
}
/// Each named profile is its own file, named by the hex of its name so any name is a safe file name.
fn profile_path(dir:&std::path::Path, name:&str) -> std::path::PathBuf { dir.join(format!("{}.json",crate::util::hex(name.as_bytes()))) }
fn list_profiles(dir:&std::path::Path) -> Vec<Value> {
    let mut list: Vec<(String,u64)> = std::fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|entry| {
        let file=entry.file_name().into_string().ok()?;
        let name=String::from_utf8(crate::util::unhex(file.strip_suffix(".json")?)?).ok().and_then(|n|profile_name(&n))?;
        let saved=entry.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
        Some((name,saved))
    }).collect();
    list.sort_by_key(|(name,_)|name.to_lowercase());
    list.into_iter().map(|(name,saved)|json!({"name":name,"saved":saved})).collect()
}
/// Saves, or with `delete` removes, a named profile from the body {"name", "profile"} or {"name", "delete": true}.
fn update_profile(dir:&std::path::Path, body:&[u8]) -> Result<(), &'static str> {
    let mut value: Value = serde_json::from_slice(body).map_err(|_| "The profile is not valid JSON")?;
    let name=value["name"].as_str().and_then(profile_name).ok_or("Give the profile a name of up to 40 characters")?;
    let path=profile_path(dir,&name);
    if value["delete"] == true {
        return match std::fs::remove_file(&path) { Ok(()) => Ok(()), Err(e) if e.kind()==std::io::ErrorKind::NotFound => Err("No profile has that name"), Err(_) => Err("The server could not delete the profile") };
    }
    let profile=shared_profile(value["profile"].take())?;
    if !path.exists() && list_profiles(dir).len()>=MAX_PROFILES { return Err("The server already keeps 100 profiles; delete one first"); }
    std::fs::create_dir_all(dir).map_err(|_| "The server could not save the profile")?;
    save_json(&path,&profile).map_err(|_| "The server could not save the profile")
}

fn load_target(path:&std::path::Path)->Option<Target>{
    let f=std::fs::File::open(path).ok()?;
    let mut bytes=Vec::new(); f.take(4097).read_to_end(&mut bytes).ok()?;
    if bytes.len()>4096{return None;}
    decode_target(&serde_json::from_slice(&bytes).ok()?)
}

fn startup_retry_target(paused:bool,disconnected:bool,retry_due:bool,pending:Option<&Target>,saved:Option<&Target>)->Option<Target>{
    if !paused && disconnected && retry_due { pending.or(saved).cloned() } else { None }
}

fn valid_host(addr: SocketAddr, host: &str) -> bool {
    if !addr.ip().is_unspecified() {
        // Browsers leave the default port out of the Host header.
        let bare = match addr { SocketAddr::V4(a) => a.ip().to_string(), SocketAddr::V6(a) => format!("[{}]", a.ip()) };
        return host == addr.to_string() || (addr.port() == 80 && host == bare);
    }
    host.parse::<SocketAddr>().is_ok_and(|h| h.is_ipv4() && !h.ip().is_unspecified() && h.port() == addr.port())
        || (addr.port() == 80 && host.parse::<std::net::Ipv4Addr>().is_ok_and(|ip| !ip.is_unspecified()))
}

/// Send a response without holding up the service loop. Writing blocks while the client is not
/// reading (a phone asleep mid-download, a half-open connection), and that loop also serves every
/// other browser and the radio, so one stalled client froze them all. tiny_http still sends the
/// responses on one connection in request order. Should a thread be unavailable, the dropped
/// request is answered with a 500 by tiny_http.
fn send<R: Read + Send + 'static>(req: Request, response: Response<R>) {
    let _ = std::thread::Builder::new().name("http-response".into()).spawn(move || { let _ = req.respond(response); });
}
fn respond(req: Request, status: u16, mime: &str, data: Vec<u8>) {
    send(req, Response::from_data(data).with_status_code(StatusCode(status))
        .with_header(Header::from_bytes("Content-Type", mime).unwrap())
        .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap())
        .with_header(Header::from_bytes("X-Content-Type-Options", "nosniff").unwrap()));
}
/// Send the browser on to `to` with a GET (after a form post, so a refresh does not post it again).
fn see_other(req: Request, to: &str) {
    send(req, Response::empty(StatusCode(303)).with_header(Header::from_bytes("Location", to).unwrap())
        .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap()));
}

/// The largest form the e-ink page posts: a reply of a few hundred bytes, percent-encoded.
const MAX_FORM_BYTES: usize = 8192;

/// The fields of an `application/x-www-form-urlencoded` body (`+` is a space, `%XX` a byte, read as UTF-8).
fn form_fields(body: &[u8]) -> HashMap<String, String> {
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let decode = |s: &[u8]| {
        let mut out = Vec::with_capacity(s.len());
        let mut i = 0;
        while i < s.len() {
            match (s[i], s.get(i + 1).copied().and_then(hex), s.get(i + 2).copied().and_then(hex)) {
                (b'%', Some(hi), Some(lo)) => { out.push(hi << 4 | lo); i += 3; }
                (b'+', ..) => { out.push(b' '); i += 1; }
                (b, ..) => { out.push(b); i += 1; }
            }
        }
        String::from_utf8_lossy(&out).into_owned()
    };
    body.split(|&b| b == b'&').filter_map(|pair| {
        let mut it = pair.splitn(2, |&b| b == b'=');
        Some((decode(it.next()?), decode(it.next().unwrap_or(b""))))
    }).collect()
}

fn reply(req: Request, status: u16, data: Value) { respond(req, status, "application/json", data.to_string().into_bytes()); }

/// A validator for a response body. Tags are only compared against ones this build handed out,
/// so a fast hash plus the length is enough: it only decides whether to answer 304.
fn etag(body: &[u8]) -> String {
    use std::hash::Hasher;
    let mut h = std::hash::DefaultHasher::new(); h.write(body);
    format!("\"{:016x}-{:x}\"", h.finish(), body.len())
}
fn not_modified(req: &Request, tag: &str) -> bool {
    req.headers().iter().find(|h| h.field.equiv("If-None-Match"))
        .is_some_and(|h| h.value.as_str().split(',').any(|t| { let t = t.trim(); t == "*" || t.strip_prefix("W/").unwrap_or(t) == tag }))
}
/// Answer with a body the browser may keep, but must revalidate before every use ("no-cache"):
/// unchanged bodies cost a 304 with no payload instead of a full download.
fn respond_validated<R: Read + Send + 'static>(req: Request, mime: &str, tag: &str, body: R, len: usize) {
    let headers = [("Cache-Control", "no-cache"), ("ETag", tag), ("X-Content-Type-Options", "nosniff")];
    let headers = headers.iter().map(|(k, v)| Header::from_bytes(*k, *v).unwrap());
    if not_modified(&req, tag) {
        send(req, Response::new(StatusCode(304), headers.collect(), std::io::Cursor::new(Vec::new()), Some(0), None));
    } else {
        send(req, Response::new(StatusCode(200), headers.chain([Header::from_bytes("Content-Type", mime).unwrap()]).collect(), body, Some(len), None));
    }
}

const ASSETS: &[(&str, &str, &[u8])] = &[
    ("/", "text/html; charset=utf-8", include_bytes!("../web/index.html")),
    ("/compat.js", "text/javascript; charset=utf-8", include_bytes!("../web/compat.js")),
    ("/channel-audio.js", "text/javascript; charset=utf-8", include_bytes!("../web/channel-audio.js")),
    ("/app.js", "text/javascript; charset=utf-8", include_bytes!("../web/app.js")),
    ("/button-shortcuts.js", "text/javascript; charset=utf-8", include_bytes!("../web/button-shortcuts.js")),
    ("/global-search.js", "text/javascript; charset=utf-8", include_bytes!("../web/global-search.js")),
    ("/assets/farscape-wordmark.png", "image/png", include_bytes!("../web/assets/farscape-wordmark.png")),
    ("/assets/farscape-icon-black.png", "image/png", include_bytes!("../web/assets/farscape-icon-black.png")),
    ("/assets/farscape-icon-white.png", "image/png", include_bytes!("../web/assets/farscape-icon-white.png")),
    ("/assets/farscape-app-192.png", "image/png", include_bytes!("../web/assets/farscape-app-192.png")),
    ("/assets/farscape-app-512.png", "image/png", include_bytes!("../web/assets/farscape-app-512.png")),
    ("/manifest.webmanifest", "application/manifest+json", include_bytes!("../web/manifest.webmanifest")),
    ("/fonts/Lora-Variable.ttf", "font/ttf", include_bytes!("../assets/fonts/Lora-Variable.ttf")),
    ("/fonts/Ubuntu-Light.ttf", "font/ttf", include_bytes!("../assets/fonts/Ubuntu-Light.ttf")),
];

fn update_config() -> std::path::PathBuf {
    std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default().join(".config/meshcore-timeline")
}
fn update_status_at(config: &std::path::Path) -> Value {
    let unsupported=json!({"state":"unsupported","message":"Update requires an installation made with the service installer.","installed":null,"latest":null,"available":false});
    if !config.join("checkout").is_file() || !config.join("installed-commit").is_file() { return unsupported; }
    let installed=std::fs::read_to_string(config.join("installed-commit")).unwrap_or_default().trim().to_string();
    let mut status:Value=std::fs::read(config.join("update-status.json")).ok().and_then(|b|serde_json::from_slice(&b).ok()).unwrap_or(json!({"state":"idle","message":"Check for updates.","latest":null}));
    if matches!(status["state"].as_str(), Some("checking" | "installing")) {
        let active = std::process::Command::new("systemctl").args(["--user", "is-active", "meshcore-web-update.service"]).output()
            .is_ok_and(|o| o.status.success() || String::from_utf8_lossy(&o.stdout).trim() == "activating");
        if !active {
            status["state"] = json!("error");
            status["message"] = json!("Update worker stopped before completing; retry the update.");
        }
    }
    let latest=status["latest"].as_str().map(str::to_owned);
    status["installed"]=json!(installed);
    status["available"]=json!(status["state"] == "ready" && latest.as_ref().is_some_and(|s| !installed.is_empty() && *s!=installed));
    status
}
fn start_update(op:&str) -> Result<(), &'static str> {
    let config=update_config();
    if update_status_at(&config)["state"] == "unsupported" {return Err("Updates are not supported by this installation");}
    let helper=std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default().join(".local/libexec/meshcore-update-worker.py");
    if !helper.is_file() {return Err("Update helper is not installed; rerun the installer");}
    let output=std::process::Command::new("systemd-run").args(["--user","--collect","--unit=meshcore-web-update","--property=Type=exec","--"]).arg("/usr/bin/python3").arg(helper).arg(op).output().map_err(|_|"Could not start update service")?;
    if !output.status.success() { return Err("Could not start update service (another update may be running)"); }
    Ok(())
}

pub fn run(addr: SocketAddr) -> Result<(), String> {
    let server = Server::http(addr).map_err(|e| e.to_string())?;
    let mut app = App::new(Arc::new(|| {}));
    // Conversation numbers are kept between runs: the page stores its track layout by them.
    let mut ids = crate::store::load_conversation_ids();
    let mut saved_ids = ids.len();
    let preference_seed=preference_seed(&crate::util::data_dir().join("web-channel-preferences.key")).ok();
    let mut session_bytes=[0u8;16];
    let session_id=getrandom::fill(&mut session_bytes).ok().map(|_|crate::util::hex(&session_bytes));
    let mut scan: Option<(Scanner, std::time::Instant)> = None;
    let profile=crate::util::data_dir().join("web-companion.json");
    let profile_dir=crate::util::data_dir().join("web-profiles");
    // The single profile kept before profiles had names becomes "Default".
    let legacy_profile=crate::util::data_dir().join("web-profile.json");
    if legacy_profile.is_file() && std::fs::create_dir_all(&profile_dir).is_ok() && !profile_path(&profile_dir,"Default").exists() {
        let _=std::fs::rename(&legacy_profile,profile_path(&profile_dir,"Default"));
    }
    let mut saved=load_target(&profile);
    let mut pending:Option<Target>=None;
    let mut paused=false;
    let mut retry=std::time::Instant::now();
    let room_file=crate::util::data_dir().join("web-rooms.json");
    let mut room_credentials: serde_json::Map<String,Value> = std::fs::read(&room_file).ok().filter(|b|b.len()<=262144).and_then(|b|serde_json::from_slice(&b).ok()).unwrap_or_default();
    let mut room_pending = HashMap::<[u8;32],(String,String)>::new();
    let mut attempted = std::collections::HashSet::new();
    let mut asset_tags = HashMap::<String, String>::new();
    let mut state_cache = StateCache::default();
    loop {
        app.tick();
        if ids.len() != saved_ids {
            match crate::store::save_conversation_ids(&ids) { Ok(()) => saved_ids = ids.len(), Err(e) => { app.note(format!("Could not save conversation numbers: {e}")); saved_ids = ids.len(); } }
        }
        if let Some(t)=pending.as_ref().filter(|_|app.connected() && app.me.is_some()) {
            if save_target(&profile,Some(t)).is_ok(){saved=pending.take();} else {pending=None; app.toast("Could not save companion connection".into());}
        }
        if let Some(t)=startup_retry_target(paused,app.conn==Conn::Disconnected,std::time::Instant::now()>=retry,pending.as_ref(),saved.as_ref()) {
            app.remotes.clear();app.connect(t);retry=std::time::Instant::now()+Duration::from_secs(10);
        }
        if !app.connected() { room_pending.clear(); attempted.clear(); }
        else if let Some(me)=&app.me {
            let identity=crate::util::hex(&me.pubkey);
            let rooms: Vec<_>=app.contacts.iter().filter(|c|c.kind==crate::proto::ADV_ROOM).map(|c|c.pubkey).collect();
            for pk in rooms {
                let slot=format!("{identity}:{}",crate::util::hex(&pk));
                if let Some((pending_slot, password))=room_pending.get(&pk) {
                    if app.remotes.get(&pk).and_then(|r|r.logged_in).is_some() {
                        let mut next=room_credentials.clone();next.insert(pending_slot.clone(),json!(password));
                        if next==room_credentials || save_json(&room_file,&json!(next)).is_ok(){room_credentials=next;} else {app.toast("Could not remember room login".into());}
                        room_pending.remove(&pk);
                    } else if app.remotes.get(&pk).is_some_and(|r|r.busy.is_none()) {
                        room_pending.remove(&pk);
                    }
                }
                if let Some(pass)=room_credentials.get(&slot).and_then(Value::as_str).filter(|p|p.len()<=100 && !p.contains('\0')) {
                    if attempted.insert(pk) { room_pending.insert(pk,(slot,pass.into())); app.login(pk,pass); }
                }
            }
        }
        let Some(mut req) = server.recv_timeout(Duration::from_millis(50)).map_err(|e| e.to_string())? else { continue };
        let header = |name: &'static str| req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str());
        let host = header("Host").unwrap_or("");
        if !valid_host(addr, host) {
            reply(req, 403, json!({"error":"Use the configured server address"})); continue;
        }
        let path = req.url().split('?').next().unwrap_or("");
        if req.method() == &Method::Get {
            if let Some(&(_, mime, bytes)) = ASSETS.iter().find(|(p, _, _)| *p == path) {
                let tag = asset_tags.entry(path.to_owned()).or_insert_with(|| etag(bytes)).clone();
                respond_validated(req, mime, &tag, bytes, bytes.len()); continue;
            }
            // Themes made with the standalone Farscape Theme Tool (read fresh so refreshes pick up changes).
            if path == "/kindle" {
                let query = req.url().split_once('?').map_or("", |(_, q)| q).to_string();
                let page = crate::kindle::render(&kindle_snapshot(&app, &mut ids), &query, crate::util::now());
                respond(req, 200, "text/html; charset=utf-8", page.into_bytes()); continue;
            }
            if path == "/kindle/stamp" {
                let query = req.url().split_once('?').map_or("", |(_, q)| q).to_string();
                let stamp = crate::kindle::stamp(&kindle_snapshot(&app, &mut ids), &query, crate::util::now());
                respond(req, 200, "text/plain; charset=utf-8", stamp.into_bytes()); continue;
            }
            // The e-ink page (the main page's e-reader button opens it): /kindle's own copy, with replies.
            if path == "/eink" || path == "/eink/stamp" || path == "/eink/reply" {
                let query = req.url().split_once('?').map_or("", |(_, q)| q).to_string();
                let snap = kindle_snapshot(&app, &mut ids);
                match path {
                    "/eink" => respond(req, 200, "text/html; charset=utf-8", crate::eink::render(&snap, &query, crate::util::now()).into_bytes()),
                    "/eink/stamp" => respond(req, 200, "text/plain; charset=utf-8", crate::eink::stamp(&snap, &query, crate::util::now()).into_bytes()),
                    _ => match crate::eink::reply_page(&snap, &query, None, None) {
                        Some(page) => respond(req, 200, "text/html; charset=utf-8", page.into_bytes()),
                        None => see_other(req, "/eink"),
                    },
                }
                continue;
            }
            if path == "/api/profiles" { reply(req, 200, json!(list_profiles(&profile_dir))); continue; }
            if path == "/api/profile" {
                // ?name= carries the name's UTF-8 bytes in hex, as the page sends it.
                let name=req.url().split_once("?name=").and_then(|(_,h)|crate::util::unhex(h)).and_then(|b|String::from_utf8(b).ok()).and_then(|n|profile_name(&n));
                match name.and_then(|n|std::fs::read(profile_path(&profile_dir,&n)).ok()) {
                    Some(bytes) => respond(req, 200, "application/json", bytes),
                    None => reply(req, 404, json!({"error":"No profile with that name is saved on the server"})),
                }
                continue;
            }
            if path == "/custom-themes.css" { respond(req, 200, "text/css; charset=utf-8", crate::themes::css().into_bytes()); continue; }
            if path == "/custom-themes.json" { reply(req, 200, crate::themes::list_json()); continue; }
            let value = match path {
                "/api/update" => update_status_at(&update_config()),
                "/api/state" => {
                    let body = state_body(&app, &mut ids, &mut state_cache, preference_seed.as_ref(), session_id.as_deref(), saved.as_ref(), paused);
                    let tag = etag(body.as_bytes()); let len = body.len();
                    respond_validated(req, "application/json", &tag, std::io::Cursor::new(body), len); continue;
                }
                "/api/settings" if app.connected() => {
                    let device = app.device.as_ref();
                    json!({"model":device.map(|d| &d.model),"firmware":device.map(|d| &d.version),"console":device.is_some_and(|d|d.fw_ver>=14),"pathHash":device.and_then(|d|d.path_hash_mode),"scope":app.default_scope.as_ref().map(|s|s.as_ref().map(|c|c.0.as_str()).unwrap_or("")),"tuning":app.tuning,"autoadd":app.autoadd,"preferences":app.me.as_ref().map(|m|[m.manual_add_contacts,m.telemetry_modes,m.advert_loc_policy,m.multi_acks]),"channels":app.channels.iter().map(|c|json!([c.idx,c.name])).collect::<Vec<_>>(),"free":app.free_channel_slot(),"custom":app.custom_vars,"battery":app.batt})
                }
                "/api/contacts" => contacts_json(&app, &mut ids),
                "/api/devices" => json!({"serial":link::serial::list_ports(),"ble":scan.as_ref().map(|(s,_)| s.results.lock().unwrap().iter().map(|f| json!([f.id,f.name])).collect::<Vec<_>>()),"scanError":scan.as_ref().and_then(|(s,_)|s.error.lock().unwrap().clone())}),
                _ => { reply(req,404,json!({"error":"Not found"})); continue; }
            };
            reply(req,200,value); continue;
        }
        if req.method() == &Method::Post && path == "/api/profile" {
            if header("Origin") != Some(format!("http://{host}").as_str()) || header("Content-Type") != Some("application/json") {
                reply(req,403,json!({"error":"Same-origin JSON required"})); continue;
            }
            if !matches!(req.body_length(), Some(1..=MAX_PROFILE_BYTES)) {
                reply(req,413,json!({"error":"The profile is too large to save on the server"})); continue;
            }
            let mut body = Vec::new();
            if req.as_reader().take(MAX_PROFILE_BYTES as u64).read_to_end(&mut body).is_err() {
                reply(req,400,json!({"error":"The profile did not arrive in full"})); continue;
            }
            match update_profile(&profile_dir,&body) {
                Ok(()) => reply(req,200,json!({"ok":true})),
                Err(e) => reply(req,400,json!({"error":e})),
            }
            continue;
        }
        // A reply from the e-ink page is an ordinary form post; it is sent through the same checks as the main page's.
        let eink_send = req.method() == &Method::Post && path == "/eink/send";
        if req.method() != &Method::Post || (path != "/api/action" && !eink_send) {
            reply(req,404,json!({"error":"Not found"})); continue;
        }
        // For a form, the reply page's address (to show it again if sending fails) and the text typed.
        let mut eink_form: Option<(String, String)> = None;
        let value = if eink_send {
            let own = format!("http://{host}");
            // Same-origin by the Origin header, or by the Referer for e-reader browsers that send no Origin.
            let same_origin = match header("Origin") { Some(o) => o == own, None => header("Referer").is_some_and(|r| r.starts_with(&format!("{own}/eink"))) };
            let form_type = header("Content-Type").is_some_and(|t| t.starts_with("application/x-www-form-urlencoded"));
            if !same_origin || !form_type || !matches!(req.body_length(), Some(1..=MAX_FORM_BYTES)) {
                respond(req,403,"text/plain; charset=utf-8",b"Send replies from the e-ink page.".to_vec()); continue;
            }
            let mut body = Vec::new();
            let _ = req.as_reader().take(MAX_FORM_BYTES as u64).read_to_end(&mut body);
            let form = form_fields(&body);
            let field = |k: &str| form.get(k).map_or("", String::as_str);
            let (track, msg) = (field("track").parse::<u64>().ok(), field("msg").parse::<u64>().ok());
            eink_form = Some((format!("track={}&msg={}", track.unwrap_or(u64::MAX), msg.unwrap_or(0)), field("text").to_string()));
            json!({"op":"send","destination":track,"text":field("text")})
        } else {
            if header("Origin") != Some(format!("http://{host}").as_str()) || header("Content-Type") != Some("application/json") || !matches!(req.body_length(), Some(1..=MAX_ACTION_BYTES)) {
                reply(req,403,json!({"error":"Same-origin JSON required"})); continue;
            }
            let mut body = Vec::new();
            req.as_reader().take(MAX_ACTION_BYTES as u64).read_to_end(&mut body).ok().and_then(|_| serde_json::from_slice::<Value>(&body).ok()).unwrap_or(Value::Null)
        };
        let text = |k: &str| value[k].as_str().unwrap_or("");
        let result = match text("op") {
            "check-update" | "install-update" => start_update(text("op")),
            "scan" => { if scan.as_ref().is_none_or(|(_,t)|t.elapsed()>Duration::from_secs(12)) { scan = Some((Scanner::start(Arc::new(||{})),std::time::Instant::now())); } Ok(()) }
            "connect" => {
                let endpoint = text("endpoint");
                // The saved or current companion was checked when it first connected, so it can be chosen again even
                // when a scan no longer reports it (a Bluetooth device not advertising, a port the scan misses).
                let known = [saved.as_ref(),app.target.as_ref()].into_iter().flatten().find(|t| match (t,text("transport")) {
                    (Target::Serial(p),"serial") => p==endpoint, (Target::Ble{id,..},"ble") => id==endpoint, _ => false }).cloned()
                    .map(|t| match t { Target::Ble{id,name,pin} => Target::Ble{id,name,pin:value["pin"].as_u64().filter(|p|*p>0 && *p<=999999).map_or(pin,|p|p as u32)}, t => t });
                let target = known.or_else(|| match text("transport") {
                    "tcp" => endpoint.parse::<SocketAddr>().ok().filter(|a| a.port()!=0 && !a.ip().is_unspecified()).map(Target::Tcp),
                    "serial" => link::serial::list_ports().into_iter().find(|(p,_)| p==endpoint).map(|(p,_)|Target::Serial(p)),
                    "ble" => scan.as_ref().and_then(|(s,_)|s.results.lock().unwrap().iter().find(|f|f.id==endpoint).cloned()).map(|f|Target::Ble{id:f.id,name:f.name,pin:value["pin"].as_u64().filter(|p|*p<=999999).unwrap_or(0) as u32}),
                    _ => None,
                });
                if let Some(t)=target { pending=Some(t.clone()); paused=false; retry=std::time::Instant::now()+Duration::from_secs(10); app.me=None; app.remotes.clear(); room_pending.clear(); attempted.clear(); app.connect(t); Ok(()) } else { Err("Select a discovered device or enter a TCP IP:port") }
            }
            "disconnect" => { paused=true;pending=None;app.disconnect(); Ok(()) }
            "forget" => { if save_target(&profile,None).is_ok(){saved=None;pending=None;paused=true;app.disconnect();Ok(())}else{Err("Could not clear saved companion")} }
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
                        if next.remove(&slot).is_some(){save_json(&room_file,&json!(next)).map_err(|_|"Could not forget room password")?;room_credentials=next;}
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
                    let Some(secret)=existing.map(|c|c.secret).filter(|_|confirmed(&value,"REMOVE")) else {return Err("Channel removal requires confirmation")};
                    app.set_channel(slot,"",[0;16]);
                    if clear_history_too(&value) {app.clear_history(ChatKey::Channel(secret));}
                    return Ok(());
                }
                let name=text("name").trim();
                if name.is_empty() || name.len()>31 || name.contains('\0') {return Err("Invalid channel name");}
                let key=if !text("key").is_empty() {crate::util::unhex(text("key")).and_then(|v|<[u8;16]>::try_from(v).ok())} else if name.starts_with('#') {Some(crate::util::hashtag_secret(name))} else {existing.map(|c|c.secret)};
                app.set_channel(slot,name,key.ok_or("Enter a 32-digit hex channel key or a #hashtag name")?);Ok(())
            })(),
            "channel-key" if confirmed(&value,"REVEAL") => {
                if let Some(ch)=app.channels.iter().find(|c|Some(u64::from(c.idx))==value["slot"].as_u64()) {reply(req,200,json!({"key":crate::util::hex(&ch.secret)}));continue;}
                Err("Channel not found")
            }
            "key-export" if confirmed(&value,"EXPORT") => {app.private_key=None;app.export_private_key();Ok(())}
            "key-read" if confirmed(&value,"EXPORT") => {reply(req,200,json!({"key":app.private_key.take().map(|k|crate::util::hex(&k))}));continue;}
            "key-import" if confirmed(&value,"IMPORT") => {
                if let Some(k)=crate::util::unhex(text("key")).and_then(|v|<[u8;64]>::try_from(v).ok()) {app.import_private_key(k);Ok(())} else {Err("Enter a 128-digit hexadecimal key")}
            }
            "reset" if confirmed(&value,"RESET") => {app.factory_reset();Ok(())}
            "reboot" if confirmed(&value,"REBOOT") => {app.reboot();Ok(())}
            "remove-contact" => (|| {
                let id = value["destination"].as_u64().ok_or("Select a contact")?;
                let key = ids.iter().find(|(_,i)| **i as u64==id).map(|(k,_)|*k).ok_or("Unknown contact")?;
                let ChatKey::Contact(pk) = key else { return Err("Select a contact") };
                let contact = app.contact(&pk).filter(|c|contact_kind(c.kind).is_some()).ok_or("Contact unavailable")?;
                if !confirmed(&value,"REMOVE") {return Err("Contact removal requires confirmation");}
                let name = contact.name.clone(); app.remove_contact(pk,&name);
                if clear_history_too(&value) {app.clear_history(key);}
                Ok(())
            })(),
            "clear-history" => (|| {
                if !confirmed(&value,"CLEAR") {return Err("Deleting message history requires confirmation");}
                let key = if let Some(id)=value["destination"].as_u64() { ids.iter().find(|(_,i)| **i as u64==id).map(|(k,_)|*k).ok_or("Unknown conversation")? }
                    else if let Some(pk)=contact_key(&value) { ChatKey::Contact(pk) }
                    else { crate::store::parse_key(text("history")).ok_or("Select a conversation")? };
                app.clear_history(key); Ok(())
            })(),
            "telemetry" => {app.request_self_telemetry();Ok(())}
            "diagnostics" => {reply(req,200,json!({"telemetry":app.self_telemetry,"console":app.cli_log}));continue;}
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
            "add-contact" if value["card"].is_string() => match parse_contact_card_link(&value).unwrap_or(Err("Missing card")) {
                Ok((card,raw)) => {
                    if app.me.as_ref().is_some_and(|m|m.pubkey==card.pubkey) {Err("That is this companion's own card")}
                    else {
                        let existing=app.contact(&card.pubkey).is_some();
                        app.add_contact_card(&card,&raw);
                        let key=ChatKey::Contact(card.pubkey); let next=ids.len(); let id=*ids.entry(key).or_insert(next);
                        reply(req,202,json!({"accepted":true,"id":id,"existing":existing}));continue;
                    }
                }
                Err(e) => Err(e),
            },
            "add-contact" => match parse_new_contact(&value) {
                Ok((pk,name,kind)) => {
                    if app.me.as_ref().is_some_and(|m|m.pubkey==pk) {Err("That is this companion's own key")}
                    else {
                        let existing=app.contact(&pk).is_some();
                        if !existing {app.add_contact(pk,&name,kind);}
                        // The conversation id is fixed now, so the page can open it once the radio confirms.
                        let key=ChatKey::Contact(pk); let next=ids.len(); let id=*ids.entry(key).or_insert(next);
                        reply(req,202,json!({"accepted":true,"id":id,"existing":existing}));continue;
                    }
                }
                Err(e) => Err(e),
            },
            "contact-add-heard" => match contact_key(&value) {
                Some(pk) if app.contact(&pk).is_some() => Err("That node is already a contact"),
                Some(pk) => if app.add_discovered(pk) {Ok(())} else {Err("That node is no longer in the heard list")},
                None => Err("Select a node"),
            },
            "contact-add-all-heard" => {
                let keys: Vec<_> = app.discovered.iter().map(|d|d.pubkey).filter(|pk|app.contact(pk).is_none()).collect();
                if keys.is_empty() {Err("No heard nodes to add")} else {for pk in keys {app.add_discovered(pk);} Ok(())}
            }
            "contact-dismiss" => match contact_key(&value) { Some(pk) => {app.dismiss_discovered(pk);Ok(())}, None => Err("Select a node") },
            "contact-favourite" => match (contact_key(&value), value["favourite"].as_bool()) {
                (Some(pk), Some(on)) => if app.set_favourite(pk,on) {Ok(())} else {Err("Contact unavailable")},
                _ => Err("Select a contact"),
            },
            "contact-reset-path" => match contact_key(&value) {
                Some(pk) => if app.reset_contact_path(pk) {Ok(())} else {Err("Contact unavailable")},
                None => Err("Select a contact"),
            },
            "contact-delete" => (|| {
                let pk = contact_key(&value).ok_or("Select a contact")?;
                let name = app.contact(&pk).map(|c|c.name.clone()).ok_or("Contact unavailable")?;
                if !confirmed(&value,"REMOVE") {return Err("Contact removal requires confirmation");}
                app.remove_contact(pk,&name);
                if clear_history_too(&value) {app.clear_history(ChatKey::Contact(pk));}
                Ok(())
            })(),
            "contact-bulk" => match bulk_contact_change(&mut app,&value) {
                Ok(changed) => {reply(req,202,json!({"accepted":true,"changed":changed}));continue;}
                Err(e) => Err(e),
            },
            "advert" => {app.advert(value["flood"].as_bool().unwrap_or(false));Ok(())}
            "clock" => {app.sync_clock();Ok(())}
            "name" if !text("name").trim().is_empty() && text("name").len()<=31 && !text("name").contains('\0') => {app.save_name(text("name"));Ok(())}
            _ => Err("Unsupported or invalid action"),
        };
        if let Some((reply_query, typed)) = eink_form {
            // Sent: back to the latest page, where the reply appears. Not sent: the reply page again, with the reason
            // and the text kept.
            match result {
                Ok(()) => see_other(req, "/eink"),
                Err(e) => match crate::eink::reply_page(&kindle_snapshot(&app, &mut ids), &reply_query, Some(&typed), Some(e)) {
                    Some(page) => respond(req, 400, "text/html; charset=utf-8", page.into_bytes()),
                    None => see_other(req, "/eink"),
                },
            }
            continue;
        }
        if let Err(e)=result {reply(req,400,json!({"error":e}));} else {reply(req,202,json!({"accepted":true}));}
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
    fn updater_error_never_advertises_available() {
        let dir = std::env::temp_dir().join(format!("updater-error-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("checkout"), "/tmp/checkout").unwrap();
        std::fs::write(dir.join("installed-commit"), "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").unwrap();
        std::fs::write(dir.join("update-status.json"), r#"{"state":"error","latest":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}"#).unwrap();
        assert_eq!(update_status_at(&dir)["available"], false);
        std::fs::write(dir.join("update-status.json"), r#"{"state":"checking","latest":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}"#).unwrap();
        assert_eq!(update_status_at(&dir)["available"], false);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn named_profiles_save_list_and_delete() {
        let dir=std::env::temp_dir().join(format!("farscape-profiles-{}",std::process::id()));
        let _=std::fs::remove_dir_all(&dir);
        let good=|name:&str|format!(r#"{{"name":{},"profile":{{"format":"farscape-profile","version":1,"settings":{{"themeStyle":"leaf"}}}}}}"#,json!(name));
        assert!(update_profile(&dir,good("  Kitchen tablet 📡 ").as_bytes()).is_ok());
        assert!(update_profile(&dir,good("alice").as_bytes()).is_ok());
        let names: Vec<_>=list_profiles(&dir).iter().map(|p|p["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names,["alice","Kitchen tablet 📡"]);
        assert_eq!(std::fs::read_to_string(profile_path(&dir,"alice")).unwrap().contains("leaf"),true);
        assert!(update_profile(&dir,good("../escape").as_bytes()).is_ok());
        assert!(std::fs::read_dir(&dir).unwrap().count()==3,"any name stays inside the folder");
        assert!(update_profile(&dir,good("").as_bytes()).is_err());
        assert!(update_profile(&dir,good(&"x".repeat(41)).as_bytes()).is_err());
        assert!(update_profile(&dir,br#"{"name":"bad","profile":{"format":"farscape-track-layout","version":1,"settings":{}}}"#).is_err());
        assert!(update_profile(&dir,br#"{"name":"bad","profile":{"format":"farscape-profile","version":1,"settings":[]}}"#).is_err());
        assert!(update_profile(&dir,b"not json").is_err());
        assert!(update_profile(&dir,br#"{"name":"alice","delete":true}"#).is_ok());
        assert!(update_profile(&dir,br#"{"name":"alice","delete":true}"#).is_err());
        assert_eq!(list_profiles(&dir).len(),2);
        std::fs::remove_dir_all(dir).unwrap();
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
    fn eink_reply_forms_are_decoded() {
        let f = form_fields(b"track=3&msg=12&text=%40%5BSam%5D+hi+%F0%9F%93%A1+50%25&empty=&bad=%zz%4");
        assert_eq!(f["track"], "3"); assert_eq!(f["msg"], "12");
        assert_eq!(f["text"], "@[Sam] hi \u{1F4E1} 50%");
        assert_eq!(f["empty"], ""); assert_eq!(f["bad"], "%zz%4", "broken escapes are kept as typed");
    }

    #[test]
    fn updater_without_installer_is_explicitly_unsupported() {
        let status=update_status_at(std::path::Path::new("/nonexistent-farscape-updater"));
        assert_eq!(status["state"], "unsupported");
        assert_eq!(status["available"], false);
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
    fn wildcard_bind_accepts_numeric_hosts_on_its_port() {
        let wildcard = "0.0.0.0:8876".parse().unwrap();
        assert!(valid_host(wildcard, "127.0.0.1:8876"));
        assert!(valid_host(wildcard, "192.168.1.25:8876"));
        assert!(!valid_host(wildcard, "example.com:8876"));
        assert!(!valid_host(wildcard, "192.168.1.25:9999"));
        assert!(!valid_host("127.0.0.1:8876".parse().unwrap(), "192.168.1.25:8876"));
        assert!(!valid_host("127.0.0.1:8876".parse().unwrap(), "127.0.0.1"));
    }

    #[test]
    fn specific_bind_on_port_80_accepts_host_without_port() {
        assert!(valid_host("192.168.1.25:80".parse().unwrap(), "192.168.1.25"));
        assert!(valid_host("192.168.1.25:80".parse().unwrap(), "192.168.1.25:80"));
        assert!(valid_host("[::1]:80".parse().unwrap(), "[::1]"));
        assert!(!valid_host("192.168.1.25:80".parse().unwrap(), "192.168.1.26"));
    }

    #[test]
    fn companion_profiles_reopen_and_can_be_forgotten() {
        let dir=std::env::var_os("TMPDIR").map(std::path::PathBuf::from).unwrap_or_else(std::env::temp_dir).join(format!("mesh-profile-test-{}",std::process::id()));
        std::fs::create_dir(&dir).unwrap(); let path=dir.join("profile.json");
        for target in [Target::Tcp("127.0.0.1:4500".parse().unwrap()),Target::Serial("/dev/ttyACM0".into()),Target::Ble{id:"id".into(),name:"Companion".into(),pin:123456}] {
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
    fn connection_burst_is_answered() {
        // A browser loading the page opens several keep-alive connections at once and keeps them
        // open. Each must be served without waiting for another to close (vendor/tiny_http).
        use std::io::{Read as _, Write as _};
        let server = std::sync::Arc::new(Server::http("127.0.0.1:0").unwrap());
        let port = server.server_addr().to_ip().unwrap().port();
        let responder = server.clone();
        std::thread::spawn(move || { for req in responder.incoming_requests() { send(req, Response::from_string("ok")); } });
        for round in 0..3 {
            let mut socks: Vec<_> = (0..8).map(|_| std::net::TcpStream::connect(("127.0.0.1", port)).unwrap()).collect();
            for s in &mut socks {
                s.write_all(format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: keep-alive\r\n\r\n").as_bytes()).unwrap();
                s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            }
            let answered = socks.iter_mut().map(|s| { let mut b = [0u8; 12]; s.read_exact(&mut b).is_ok() && b.starts_with(b"HTTP/1.1 200") }).filter(|&ok| ok).count();
            assert_eq!(answered, 8, "round {round}: only {answered} of 8 connections were answered");
            // Keep the connections open into the next round, as a browser would.
            std::mem::forget(socks);
        }
    }

    #[test]
    fn etags_follow_the_body_and_match_conditional_requests() {
        let a=etag(b"{\"x\":1}");
        assert_eq!(a,etag(b"{\"x\":1}"));
        assert_ne!(a,etag(b"{\"x\":2}"));
        assert!(a.starts_with('"') && a.ends_with('"'));
        let req=|value:&str| -> Request { tiny_http::TestRequest::new().with_header(Header::from_bytes("If-None-Match",value).unwrap()).into() };
        assert!(not_modified(&req(&a),&a));
        assert!(not_modified(&req(&format!("\"other\", W/{a}")),&a));
        assert!(not_modified(&req("*"),&a));
        assert!(!not_modified(&req("\"other\""),&a));
        assert!(!not_modified(&tiny_http::TestRequest::new().into(),&a));
    }

    #[test]
    fn every_embedded_asset_has_a_unique_path() {
        let mut paths: Vec<_>=ASSETS.iter().map(|(p,_,_)|*p).collect(); paths.sort(); paths.dedup();
        assert_eq!(paths.len(),ASSETS.len());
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
}
