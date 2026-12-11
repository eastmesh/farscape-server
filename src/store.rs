//! Local persistence: per-device message history (append-only, tab-separated text)
//! and a tiny key=value settings file.

use crate::app::{ChatKey, Message, Status};
use crate::util::{hex, unhex};
use std::collections::HashMap;
use crate::files::{self, write_private, Appender};
use std::path::{Path, PathBuf};

fn channel_cache_path(dir: &Path, pubkey: &[u8; 32]) -> PathBuf {
    dir.join(format!("channels-{}.json", hex(pubkey)))
}
fn load_channels_at(dir: &Path, pubkey: &[u8; 32]) -> Vec<crate::app::Channel> {
    let data = files::read_limited(&channel_cache_path(dir, pubkey), 262_144);
    let Some(values) = data.and_then(|b| serde_json::from_slice::<Vec<serde_json::Value>>(&b).ok()) else { return Vec::new() };
    values.into_iter().filter_map(|v| Some(crate::app::Channel {
        idx: u8::try_from(v.get("idx")?.as_u64()?).ok()?,
        name: v.get("name")?.as_str()?.to_owned(),
        secret: unhex(v.get("secret")?.as_str()?)?.try_into().ok()?,
    })).collect()
}
fn save_channels_at(dir: &Path, pubkey: &[u8; 32], channels: &[crate::app::Channel]) -> std::io::Result<()> {
    let records: Vec<_> = channels.iter().map(|c| serde_json::json!({"idx":c.idx,"name":c.name,"secret":hex(&c.secret)})).collect();
    write_private(&channel_cache_path(dir, pubkey), &serde_json::to_vec(&records)?)
}

// The radio's contact list, kept per radio so its companions and rooms are listed straight after a reconnect or a
// restart, before (or without) the radio sending the list again.
fn contact_cache_path(dir: &Path, pubkey: &[u8; 32]) -> PathBuf {
    dir.join(format!("contacts-{}.json", hex(pubkey)))
}
fn load_contacts_at(dir: &Path, pubkey: &[u8; 32]) -> Vec<crate::radio::Contact> {
    let data = files::read_limited(&contact_cache_path(dir, pubkey), 4_194_304);
    let Some(values) = data.and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()) else { return Vec::new() };
    values.iter().filter_map(|v| crate::radio::Contact::from_record(&unhex(v)?)).collect()
}
fn save_contacts_at(dir: &Path, pubkey: &[u8; 32], contacts: &[crate::radio::Contact]) -> std::io::Result<()> {
    let records: Vec<String> = contacts.iter().map(|c| hex(&c.to_record())).collect();
    write_private(&contact_cache_path(dir, pubkey), &serde_json::to_vec(&records)?)
}
// Every contact a radio has had, kept on the server so a contact the radio drops (to make room, say) can be added back,
// and is still known as a room or a companion. Per radio, alongside its contact list.
#[derive(Clone, Debug, PartialEq)]
pub struct KnownContact {
    pub pubkey: [u8; 32],
    pub kind: u8,
    pub name: String,
    /// When it left the radio, and who removed it ("radio" or "you"); `None` while it is on the radio.
    pub removed: Option<(u64, String)>,
}
fn known_contacts_path(dir: &Path, pubkey: &[u8; 32]) -> PathBuf { dir.join(format!("contacts-known-{}.json", hex(pubkey))) }
fn load_known_contacts_at(dir: &Path, pubkey: &[u8; 32]) -> Vec<KnownContact> {
    let data = files::read_limited(&known_contacts_path(dir, pubkey), 16_777_216);
    let Some(values) = data.and_then(|b| serde_json::from_slice::<Vec<serde_json::Value>>(&b).ok()) else { return Vec::new() };
    values.iter().filter_map(|v| {
        let pubkey: [u8; 32] = unhex(v["key"].as_str()?)?.try_into().ok()?;
        let removed = v["removedAt"].as_u64().map(|at| (at, v["removedBy"].as_str().unwrap_or("radio").to_string()));
        Some(KnownContact { pubkey, kind: u8::try_from(v["kind"].as_u64()?).ok()?, name: v["name"].as_str()?.to_string(), removed })
    }).collect()
}
fn save_known_contacts_at(dir: &Path, pubkey: &[u8; 32], list: &[KnownContact]) -> std::io::Result<()> {
    let records: Vec<_> = list.iter().map(|k| {
        let mut v = serde_json::json!({"key":hex(&k.pubkey),"kind":k.kind,"name":k.name});
        if let Some((at, by)) = &k.removed { v["removedAt"] = (*at).into(); v["removedBy"] = by.clone().into(); }
        v
    }).collect();
    write_private(&known_contacts_path(dir, pubkey), &serde_json::to_vec(&records)?)
}
pub fn load_known_contacts(pubkey: &[u8; 32]) -> Vec<KnownContact> { load_known_contacts_at(&crate::util::data_dir(), pubkey) }
pub fn save_known_contacts(pubkey: &[u8; 32], list: &[KnownContact]) -> std::io::Result<()> {
    let dir = crate::util::data_dir();
    files::create_dir_all(&dir)?;
    save_known_contacts_at(&dir, pubkey, list)
}
pub fn load_contacts(pubkey: &[u8; 32]) -> Vec<crate::radio::Contact> { load_contacts_at(&crate::util::data_dir(), pubkey) }
pub fn save_contacts(pubkey: &[u8; 32], contacts: &[crate::radio::Contact]) -> std::io::Result<()> { save_contacts_at(&crate::util::data_dir(), pubkey, contacts) }

// The number the web page knows each conversation by. Kept on disk so a conversation keeps its number when the service
// restarts: the page stores track order, groups, hidden and added tracks by these numbers.
fn conversation_ids_path(dir: &Path) -> PathBuf { dir.join("web-conversation-ids.json") }
fn load_conversation_ids_at(dir: &Path) -> HashMap<ChatKey, usize> {
    let data = files::read_limited(&conversation_ids_path(dir), 4_194_304);
    let Some(saved) = data.and_then(|b| serde_json::from_slice::<HashMap<String, usize>>(&b).ok()) else { return HashMap::new() };
    let ids: HashMap<ChatKey, usize> = saved.iter().filter_map(|(k, &id)| Some((parse_key(k)?, id))).collect();
    // New numbers are handed out as the count so far, so the saved ones must be exactly 0..count; anything else is
    // a damaged file, and numbering starts again rather than giving two conversations one number.
    let mut seen = vec![false; ids.len()];
    if ids.len() != saved.len() || !ids.values().all(|&id| id < seen.len() && !std::mem::replace(&mut seen[id], true)) { return HashMap::new(); }
    ids
}
fn save_conversation_ids_at(dir: &Path, ids: &HashMap<ChatKey, usize>) -> std::io::Result<()> {
    let saved: HashMap<String, usize> = ids.iter().map(|(k, &id)| (key_str(k), id)).collect();
    write_private(&conversation_ids_path(dir), &serde_json::to_vec(&saved)?)
}
pub fn load_conversation_ids() -> HashMap<ChatKey, usize> { load_conversation_ids_at(&crate::util::data_dir()) }
pub fn save_conversation_ids(ids: &HashMap<ChatKey, usize>) -> std::io::Result<()> {
    let dir = crate::util::data_dir();
    files::create_dir_all(&dir)?;
    save_conversation_ids_at(&dir, ids)
}
pub fn load_channels(pubkey: &[u8; 32]) -> Vec<crate::app::Channel> { load_channels_at(&crate::util::data_dir(), pubkey) }
pub fn save_channels(pubkey: &[u8; 32], channels: &[crate::app::Channel]) -> std::io::Result<()> { save_channels_at(&crate::util::data_dir(), pubkey, channels) }

fn esc(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\t', "\\t").replace('\n', "\\n").replace('\r', "")
}

fn unesc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '\\' {
            match it.next() {
                Some('t') => o.push('\t'),
                Some('n') => o.push('\n'),
                Some(c) => o.push(c),
                None => {}
            }
        } else {
            o.push(c);
        }
    }
    o
}

pub fn key_str(k: &ChatKey) -> String {
    match k {
        ChatKey::Channel(s) => format!("c{}", hex(s)),
        ChatKey::Contact(p) => format!("k{}", hex(p)),
    }
}

pub fn parse_key(s: &str) -> Option<ChatKey> {
    let b = unhex(s.get(1..)?)?;
    match s.as_bytes()[0] {
        b'c' => Some(ChatKey::Channel(b.try_into().ok()?)),
        b'k' => Some(ChatKey::Contact(b.try_into().ok()?)),
        _ => None,
    }
}

fn status_code(s: Status) -> String {
    match s {
        Status::Received => "r".into(),
        Status::Pending => "p".into(),
        Status::Sent => "s".into(),
        Status::Delivered(rtt) => format!("d{rtt}"),
        Status::Failed => "f".into(),
    }
}

fn parse_status(s: &str) -> Status {
    match s.as_bytes().first() {
        Some(b'r') => Status::Received,
        Some(b'd') => Status::Delivered(s[1..].parse().unwrap_or(0)),
        Some(b'f') => Status::Failed,
        Some(b'p') => Status::Pending,
        // "s", and older history files that wrote pending messages as sent.
        _ => Status::Sent,
    }
}

pub struct Store {
    file: Option<Appender>,
    path: PathBuf,
    /// The names of channels and contacts removed from the radio, so their kept history is still labelled.
    pub names: HashMap<ChatKey, String>,
}

pub type History = HashMap<ChatKey, Vec<Message>>;

impl Store {
    /// Open (creating if needed) the history for the radio with the given public key.
    pub fn open(pubkey: &[u8; 32]) -> (Store, History, u64) {
        Self::open_path(crate::util::data_dir().join(format!("history-{}.log", hex(&pubkey[..8]))))
    }

    fn open_path(path: PathBuf) -> (Store, History, u64) {
        let mut hist: History = HashMap::new();
        let mut max_id = 0;
        let mut index: HashMap<u64, ChatKey> = HashMap::new();
        let mut names: HashMap<ChatKey, String> = HashMap::new();
        if let Ok(data) = files::read(&path) {
            // Lines are read as bytes: a write cut short (power loss) can split a character, and a
            // line that is not valid UTF-8 must cost that one record, not every record after it.
            for line in data.split(|&b| b == b'\n').filter(|l| !l.is_empty()) {
                let line = String::from_utf8_lossy(line);
                let p: Vec<&str> = line.split('\t').collect();
                match p.first().copied() {
                    Some("M") if p.len() >= 10 => {
                        let (Some(key), Ok(id)) = (parse_key(p[2]), p[1].parse::<u64>()) else { continue };
                        let m = Message {
                            id,
                            out: p[3] == "1",
                            ts: p[4].parse().unwrap_or(0),
                            recv: p[5].parse().unwrap_or(0),
                            status: parse_status(p[6]),
                            txt_type: p[7].parse().unwrap_or(0),
                            author: unesc(p[8]),
                            text: unesc(p[9]),
                            snr: p.get(10).and_then(|s| s.parse().ok()),
                            path_len: p.get(11).and_then(|s| s.parse().ok()).unwrap_or(0xFF),
                            ack: 0,
                            attempt: 0,
                            deadline: None,
                            repeats: Vec::new(),
                        };
                        max_id = max_id.max(id);
                        index.insert(id, key);
                        hist.entry(key).or_default().push(m);
                    }
                    Some("S") if p.len() >= 3 => {
                        let Ok(id) = p[1].parse::<u64>() else { continue };
                        if let Some(m) = index.get(&id).and_then(|k| hist.get_mut(k)).and_then(|v| v.iter_mut().rev().find(|m| m.id == id)) {
                            m.status = parse_status(p[2]);
                        }
                    }
                    Some("R") if p.len() >= 4 => {
                        let Ok(id) = p[1].parse::<u64>() else { continue };
                        if let Some(m) = index.get(&id).and_then(|k| hist.get_mut(k)).and_then(|v| v.iter_mut().rev().find(|m| m.id == id)) {
                            m.repeats.push((unhex(p[2]).unwrap_or_default(), p[3].parse().unwrap_or(0.0)));
                        }
                    }
                    Some("D") if p.len() >= 2 => {
                        let Ok(id) = p[1].parse::<u64>() else { continue };
                        if let Some(v) = index.get(&id).and_then(|k| hist.get_mut(k)) {
                            v.retain(|m| m.id != id);
                        }
                    }
                    Some("C") if p.len() >= 2 => {
                        if let Some(k) = parse_key(p[1]) {
                            hist.remove(&k);
                            names.remove(&k);
                        }
                    }
                    Some("N") if p.len() >= 3 => {
                        if let Some(k) = parse_key(p[1]) {
                            names.insert(k, unesc(p[2]));
                        }
                    }
                    _ => {}
                }
            }
        }
        // Anything never handed to the radio, or still awaiting an ACK, when the app last
        // closed is unknown/failed.
        for (k, v) in hist.iter_mut() {
            for m in v.iter_mut() {
                let unacked_dm = m.status == Status::Sent && m.txt_type == 0 && matches!(k, ChatKey::Contact(_));
                if m.out && (m.status == Status::Pending || unacked_dm) {
                    m.status = Status::Failed;
                }
            }
        }
        let mut file = Appender::open(&path).ok();
        // A last line cut short has no newline: start a fresh line so the next record is not glued to it.
        if let Some(f) = &mut file {
            if files::ends_mid_line(&path) { let _ = f.append(b"\n"); }
        }
        (Store { file, path, names }, hist, max_id + 1)
    }

    fn write(&mut self, line: String) {
        if let Some(f) = &mut self.file {
            let _ = f.append(line.as_bytes());
        }
    }

    pub fn add(&mut self, key: &ChatKey, m: &Message) {
        let snr = m.snr.map(|s| s.to_string()).unwrap_or_default();
        self.write(format!(
            "M\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
            m.id,
            key_str(key),
            m.out as u8,
            m.ts,
            m.recv,
            status_code(m.status),
            m.txt_type,
            esc(&m.author),
            esc(&m.text),
            snr,
            m.path_len
        ));
    }

    /// Record that a relay was heard re-transmitting an outgoing message.
    pub fn add_repeat(&mut self, id: u64, relay: &[u8], snr: f32) {
        self.write(format!("R\t{id}\t{}\t{snr}\n", hex(relay)));
    }

    pub fn delete(&mut self, id: u64) {
        self.write(format!("D\t{id}\n"));
    }

    pub fn set_status(&mut self, id: u64, s: Status) {
        self.write(format!("S\t{id}\t{}\n", status_code(s)));
    }

    /// Note the name of a channel or contact being removed from the radio, to label the history it leaves behind.
    pub fn remember_name(&mut self, key: &ChatKey, name: &str) {
        if name.is_empty() || self.names.get(key).is_some_and(|n| n == name) { return; }
        self.names.insert(*key, name.to_owned());
        self.write(format!("N\t{}\t{}\n", key_str(key), esc(name)));
    }

    /// Delete one conversation's history. The file is rewritten without its records, so its messages are
    /// gone from the disk as well as from the page; if that fails, a clear record still hides them.
    pub fn clear(&mut self, key: &ChatKey) {
        let gone = key_str(key);
        self.names.remove(key);
        if self.rewrite_without(&gone).is_err() {
            self.write(format!("C\t{gone}\n"));
        }
    }

    fn rewrite_without(&mut self, gone: &str) -> std::io::Result<()> {
        let data = files::read(&self.path)?;
        let mut ids = std::collections::HashSet::new();
        let mut kept = Vec::with_capacity(data.len());
        for line in data.split(|&b| b == b'\n').filter(|l| !l.is_empty()) {
            let mut fields = line.split(|&b| b == b'\t');
            let (tag, second, third) = (fields.next(), fields.next(), fields.next());
            let drop = match tag {
                Some(b"M") if third == Some(gone.as_bytes()) => { if let Some(id) = second { ids.insert(id); } true }
                Some(b"S" | b"R" | b"D") => second.is_some_and(|id| ids.contains(id)),
                Some(b"C" | b"N") => second == Some(gone.as_bytes()),
                _ => false,
            };
            if !drop { kept.extend_from_slice(line); kept.push(b'\n'); }
        }
        // Close the old handle before the file is replaced, which Windows requires.
        self.file = None;
        let replaced = write_private(&self.path, &kept);
        self.file = Appender::open(&self.path).ok();
        replaced
    }
}

// ---------------------------------------------------------------- settings

pub struct Settings {
    pub map: Vec<(String, String)>,
}

impl Settings {
    fn path() -> PathBuf {
        crate::util::data_dir().join("settings.txt")
    }
    pub fn load() -> Settings {
        let map = files::read_to_string(&Self::path())
            .unwrap_or_default()
            .lines()
            .filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), unesc(v))))
            .collect();
        Settings { map }
    }
    pub fn get(&self, k: &str) -> Option<&str> {
        self.map.iter().find(|(a, _)| a == k).map(|(_, v)| v.as_str())
    }
    /// Set a value, or remove it when empty. [`Settings::save`] keeps it.
    pub fn set(&mut self, k: &str, v: &str) {
        match self.map.iter_mut().find(|(a, _)| a == k) {
            Some(entry) if !v.is_empty() => entry.1 = v.to_string(),
            Some(_) => self.map.retain(|(a, _)| a != k),
            None if !v.is_empty() => self.map.push((k.to_string(), v.to_string())),
            None => {}
        }
    }
    fn text(&self) -> String {
        self.map.iter().map(|(k, v)| format!("{k}={}\n", esc(v))).collect()
    }
    /// Write the settings back to their file. Tests keep theirs in memory, so one test's settings never reach another.
    pub fn save(&self) -> std::io::Result<()> {
        if cfg!(test) {
            return Ok(());
        }
        write_private(&Self::path(), self.text().as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_records_survive_reload() {
        let path = std::env::temp_dir().join(format!("mc-store-test-{}.log", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let msg = |id: u64, text: &str| Message {
            id,
            out: true,
            ts: 1,
            recv: 2,
            author: "me".into(),
            text: text.into(),
            status: Status::Sent,
            txt_type: 0,
            snr: None,
            path_len: 0xFF,
            ack: 0,
            attempt: 0,
            deadline: None,
            repeats: Vec::new(),
        };
        let (a, b) = (ChatKey::Contact([1; 32]), ChatKey::Channel([2; 16]));
        {
            let (mut st, _, _) = Store::open_path(path.clone());
            st.add(&a, &msg(1, "keep\twith tab"));
            st.add(&a, &msg(2, "delete me"));
            st.add(&a, &msg(3, "delivered"));
            st.set_status(3, Status::Delivered(900));
            st.write("D\t2\n".into()); // delete record, as older versions wrote it
            st.add(&b, &msg(4, "cleared"));
            st.write(format!("C\t{}\n", key_str(&b))); // clear record, as older versions wrote it
            st.add(&b, &msg(5, "after clear"));
            let mut queued = msg(6, "never reached the radio");
            queued.status = Status::Pending;
            st.add(&b, &queued);
        }
        let (_, h, next) = Store::open_path(path.clone());
        let _ = std::fs::remove_file(&path);
        let ta: Vec<_> = h[&a].iter().map(|m| (m.id, m.text.as_str(), m.status)).collect();
        // unacknowledged DM from a previous session is shown as failed
        assert_eq!(ta, vec![(1, "keep\twith tab", Status::Failed), (3, "delivered", Status::Delivered(900))]);
        // A channel post confirmed by the radio stays sent; one still queued at shutdown failed.
        assert_eq!(h[&b].iter().map(|m| (m.id, m.status)).collect::<Vec<_>>(), vec![(5, Status::Sent), (6, Status::Failed)]);
        assert_eq!(next, 7);
    }

    #[test]
    fn the_record_of_contacts_survives_a_restart() {
        let dir = std::env::temp_dir().join(format!("mc-known-contacts-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let list = vec![
            KnownContact { pubkey: [5; 32], kind: crate::radio::kind::ROOM, name: "Hut".into(), removed: Some((1700, "radio".into())) },
            KnownContact { pubkey: [6; 32], kind: crate::radio::kind::COMPANION, name: "Ann 🚲".into(), removed: None },
        ];
        save_known_contacts_at(&dir, &[1; 32], &list).unwrap();
        assert_eq!(load_known_contacts_at(&dir, &[1; 32]), list);
        assert!(load_known_contacts_at(&dir, &[2; 32]).is_empty(), "kept per radio");
        std::fs::write(known_contacts_path(&dir, &[3; 32]), b"not json").unwrap();
        assert!(load_known_contacts_at(&dir, &[3; 32]).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn channel_cache_survives_reload_and_is_scoped_by_radio() {
        let dir = std::env::temp_dir().join(format!("mc-channel-cache-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let a = [1; 32]; let b = [2; 32];
        let channels = vec![crate::app::Channel { idx: 3, name: "#field".into(), secret: [9; 16] }];
        save_channels_at(&dir, &a, &channels).unwrap();
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(channel_cache_path(&dir, &a)).unwrap().permissions().mode() & 0o777, 0o600); }
        let loaded = load_channels_at(&dir, &a);
        assert_eq!(loaded.len(), 1); assert_eq!(loaded[0].idx, 3); assert_eq!(loaded[0].name, "#field"); assert_eq!(loaded[0].secret, [9; 16]);
        assert!(load_channels_at(&dir, &b).is_empty());
        save_channels_at(&dir, &a, &[]).unwrap(); assert!(load_channels_at(&dir, &a).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn contact_cache_survives_reload_and_is_scoped_by_radio() {
        let dir = std::env::temp_dir().join(format!("mc-contact-cache-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let c = crate::radio::Contact { last_advert: 7, ..crate::radio::Contact::new([5; 32], crate::radio::kind::COMPANION, "Ann") };
        save_contacts_at(&dir, &[1; 32], &[c]).unwrap();
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(contact_cache_path(&dir, &[1; 32])).unwrap().permissions().mode() & 0o777, 0o600); }
        let loaded = load_contacts_at(&dir, &[1; 32]);
        assert_eq!(loaded.iter().map(|c| (c.pubkey, c.name.as_str())).collect::<Vec<_>>(), [([5; 32], "Ann")]);
        assert!(load_contacts_at(&dir, &[2; 32]).is_empty(), "another radio's contacts are not shown");
        std::fs::write(contact_cache_path(&dir, &[1; 32]), "not json").unwrap();
        assert!(load_contacts_at(&dir, &[1; 32]).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn conversation_numbers_survive_a_restart() {
        let dir = std::env::temp_dir().join(format!("mc-conversation-ids-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load_conversation_ids_at(&dir).is_empty());
        let ids: HashMap<ChatKey, usize> = [(ChatKey::Channel([1; 16]), 0), (ChatKey::Contact([2; 32]), 1), (ChatKey::Channel([3; 16]), 2)].into();
        save_conversation_ids_at(&dir, &ids).unwrap();
        assert_eq!(load_conversation_ids_at(&dir), ids);
        // Numbers that are not exactly 0..count would let a new conversation reuse one.
        for damaged in [r#"{"c01010101010101010101010101010101":0,"c03030303030303030303030303030303":2}"#, r#"{"c01010101010101010101010101010101":0,"c03030303030303030303030303030303":0}"#, "[]"] {
            std::fs::write(conversation_ids_path(&dir), damaged).unwrap();
            assert!(load_conversation_ids_at(&dir).is_empty(), "{damaged}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn a_record_cut_short_costs_only_itself() {
        let path = std::env::temp_dir().join(format!("mc-store-cut-{}.log", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let key = key_str(&ChatKey::Channel([3; 16]));
        let line = |id: u64, text: &str| format!("M\t{id}\t{key}\t0\t1\t2\tr\t0\tSam\t{text}\t\t255\n");
        // A write cut by power loss: the second record ends half-way through an emoji, with no newline.
        let mut bytes = line(1, "before").into_bytes();
        let cut = line(2, "cut \u{1F600}");
        bytes.extend_from_slice(&cut.as_bytes()[..cut.find('\u{1F600}').unwrap() + 2]);
        std::fs::write(&path, &bytes).unwrap();
        assert!(std::str::from_utf8(&bytes).is_err());
        {
            let (mut store, hist, next) = Store::open_path(path.clone());
            // The cut record keeps what survived, with the broken character replaced.
            assert_eq!(hist.values().flatten().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["before", "cut \u{FFFD}"]);
            let mut later = Message { id: next, out: false, ts: 3, recv: 4, author: "Sam".into(), text: "after".into(), status: Status::Received,
                txt_type: 0, snr: None, path_len: 0xFF, ack: 0, attempt: 0, deadline: None, repeats: Vec::new() };
            store.add(&ChatKey::Channel([3; 16]), &later);
            later.id += 1; later.text = "and later".into();
            store.add(&ChatKey::Channel([3; 16]), &later);
        }
        let (_, hist, _) = Store::open_path(path.clone());
        let texts: Vec<_> = hist.values().flatten().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, ["before", "cut \u{FFFD}", "after", "and later"]);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn clearing_a_conversation_removes_it_from_the_file() {
        let path = std::env::temp_dir().join(format!("mc-store-clear-{}.log", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let (a, b) = (ChatKey::Contact([7; 32]), ChatKey::Channel([8; 16]));
        let msg = |id: u64, text: &str| Message { id, out: true, ts: id as u32, recv: id, author: "Me".into(), text: text.into(), status: Status::Sent,
            txt_type: 0, snr: None, path_len: 0xFF, ack: 0, attempt: 0, deadline: None, repeats: Vec::new() };
        {
            let (mut st, _, _) = Store::open_path(path.clone());
            st.add(&a, &msg(1, "secret to forget"));
            st.remember_name(&a, "Forgotten Fred");
            st.remember_name(&b, "#kept");
            st.add(&b, &msg(2, "channel keeps"));
            st.set_status(1, Status::Delivered(5));
            st.add_repeat(1, &[0xAB], 3.5);
            st.set_status(2, Status::Delivered(6));
            st.clear(&a);
            st.add(&b, &msg(3, "written after the clear"));
        }
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains("secret to forget") && !text.contains(&key_str(&a)), "{text}");
        assert!(!text.lines().any(|l| l.starts_with("S\t1\t") || l.starts_with("R\t1\t")), "{text}");
        let (reopened, h, _) = Store::open_path(path.clone());
        let _ = std::fs::remove_file(&path);
        assert!(!h.contains_key(&a));
        assert!(!text.contains("Forgotten Fred"));
        assert_eq!(reopened.names.get(&b).map(String::as_str), Some("#kept"));
        assert!(!reopened.names.contains_key(&a));
        assert_eq!(h[&b].iter().map(|m| (m.id, m.status)).collect::<Vec<_>>(), vec![(2, Status::Delivered(6)), (3, Status::Sent)]);
    }

    #[test]
    fn settings_are_written_as_they_are_read() {
        let mut settings = Settings { map: vec![("theme".into(), "dark".into())] };
        settings.set("blocked_names", "Bob\nAl\\ice");
        settings.set("theme", "");
        settings.set("unused", "");
        assert_eq!(settings.text(), "blocked_names=Bob\\nAl\\\\ice\n");
        let read: Vec<(String, String)> = settings.text().lines().filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), unesc(v)))).collect();
        assert_eq!(read, settings.map);
    }

    #[test]
    fn escaping() {
        let s = "a\tb\nc\\d";
        assert_eq!(unesc(&esc(s)), s);
        assert!(!esc(s).contains('\t'));
    }
}
