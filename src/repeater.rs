//! Looking after a repeater over the mesh, logged in to it as an admin or a guest.
//!
//! Two kinds of traffic go to a repeater. Requests (its status, its sensor readings, and its own binary requests for
//! its neighbours, access list and owner details) pass through the companion, which keeps track of only one at a time,
//! so `App` sends them one after another. Console commands are text messages of the command kind; the repeater answers
//! each with a text message of its own and nothing says which command it answers, so they too go one at a time, and an
//! answer is put down to the command waiting for it. Settings are read and changed with the console's `get` and `set`
//! commands, as the MeshCore app does.

use crate::radio::wire::Reader;
use std::collections::{BTreeMap, VecDeque};
use crate::clock::Instant;
use std::time::Duration;

/// The first byte of a repeater's binary requests.
mod request {
    pub const ACCESS_LIST: u8 = 0x05;
    pub const NEIGHBOURS: u8 = 0x06;
    pub const OWNER: u8 = 0x07;
}

/// The admin password a new repeater has until it is changed.
pub const DEFAULT_PASSWORD: &str = "password";
/// The longest console command, in bytes: a text message holds 160.
pub const MAX_COMMAND_BYTES: usize = 150;
/// How many console lines are kept for each repeater.
const CONSOLE_LINES: usize = 300;
/// How many pages of neighbours are read at most (each holds about a dozen).
const MAX_NEIGHBOUR_PAGES: u16 = 12;

/// Something asked of a repeater other than a console command.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Ask {
    Status,
    Telemetry,
    Owner,
    Neighbours,
    Acl,
}

impl Ask {
    /// Its name for the page.
    pub fn key(self) -> &'static str {
        match self {
            Ask::Status => "status",
            Ask::Telemetry => "telemetry",
            Ask::Owner => "owner",
            Ask::Neighbours => "neighbours",
            Ask::Acl => "acl",
        }
    }

    pub fn from_key(key: &str) -> Option<Ask> {
        [Ask::Status, Ask::Telemetry, Ask::Owner, Ask::Neighbours, Ask::Acl].into_iter().find(|a| a.key() == key)
    }
}

// ---------------------------------------------------------------- binary requests and their answers

/// Asks for a page of the repeater's neighbours, newest first, each named by the first six bytes of its key. `nonce`
/// keeps two asks from looking like the same packet.
pub fn neighbours_request(offset: u16, nonce: [u8; 4]) -> Vec<u8> {
    let mut data = vec![request::NEIGHBOURS, 0, 255];
    data.extend(offset.to_le_bytes());
    data.extend([0, NEIGHBOUR_KEY_BYTES]);
    data.extend(nonce);
    data
}

/// Asks an admin for the repeater's access list.
pub fn access_list_request() -> Vec<u8> {
    vec![request::ACCESS_LIST, 0, 0]
}

/// Asks for the repeater's firmware version, name and owner details.
pub fn owner_request() -> Vec<u8> {
    vec![request::OWNER]
}

const NEIGHBOUR_KEY_BYTES: u8 = 6;

/// A node the repeater hears directly.
#[derive(Clone, Debug, PartialEq)]
pub struct Neighbour {
    /// The start of its key.
    pub prefix: Vec<u8>,
    /// Seconds since the repeater last heard it.
    pub heard_ago: u32,
    pub snr: f32,
}

/// A page of neighbours: how many the repeater has in all, and this page's.
pub fn read_neighbours(data: &[u8]) -> Option<(u16, Vec<Neighbour>)> {
    let mut r = Reader::new(data);
    let total = r.u16()?;
    let count = r.u16()?;
    let mut list = Vec::new();
    for _ in 0..count {
        let prefix = r.take(usize::from(NEIGHBOUR_KEY_BYTES))?.to_vec();
        let heard_ago = r.u32()?;
        let snr = f32::from(r.i8()?) / 4.0;
        list.push(Neighbour { prefix, heard_ago, snr });
    }
    Some((total, list))
}

/// The console's `neighbors` answer: a line "<key start>:<seconds ago>:<SNR × 4>" for each, or "-none-".
pub fn read_neighbours_text(text: &str) -> Option<Vec<Neighbour>> {
    if text.trim() == "-none-" {
        return Some(Vec::new());
    }
    text.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|line| {
            let mut parts = line.trim().split(':');
            let prefix = crate::util::unhex(parts.next()?).filter(|p| !p.is_empty())?;
            let heard_ago = parts.next()?.trim().parse().ok()?;
            let snr = parts.next()?.trim().parse::<i32>().ok()? as f32 / 4.0;
            parts.next().is_none().then_some(Neighbour { prefix, heard_ago, snr })
        })
        .collect()
}

/// Someone on the repeater's access list.
#[derive(Clone, Debug, PartialEq)]
pub struct AclEntry {
    pub prefix: [u8; 6],
    pub permissions: u8,
}

pub fn read_access_list(data: &[u8]) -> Vec<AclEntry> {
    data.chunks_exact(7).map(|c| AclEntry { prefix: c[..6].try_into().expect("six bytes"), permissions: c[6] }).collect()
}

/// A role on a repeater's access list (the low two bits of the permissions).
pub fn role_name(permissions: u8) -> &'static str {
    match permissions & 3 {
        0 => "Guest",
        1 => "Read-only",
        2 => "Read-write",
        _ => "Admin",
    }
}

/// The repeater's firmware, name and owner details.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Owner {
    pub firmware: String,
    pub name: String,
    pub info: String,
}

/// "<firmware>\n<name>\n<owner details>"; the details may have lines of their own.
pub fn read_owner(data: &[u8]) -> Owner {
    let text = String::from_utf8_lossy(data).trim_end_matches('\0').to_string();
    let mut parts = text.splitn(3, '\n');
    Owner { firmware: parts.next().unwrap_or("").into(), name: parts.next().unwrap_or("").into(), info: parts.next().unwrap_or("").into() }
}

/// A repeater's counters (`RepeaterStats`). Older firmware stops before the last fields.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Status {
    pub battery_mv: u16,
    pub tx_queue: u16,
    pub noise_floor: i16,
    pub last_rssi: i16,
    pub packets_received: u32,
    pub packets_sent: u32,
    pub tx_airtime_s: u32,
    pub uptime_s: u32,
    pub sent_flood: u32,
    pub sent_direct: u32,
    pub received_flood: u32,
    pub received_direct: u32,
    pub error_events: Option<u16>,
    pub last_snr: Option<f32>,
    pub direct_duplicates: Option<u16>,
    pub flood_duplicates: Option<u16>,
    pub rx_airtime_s: Option<u32>,
    pub receive_errors: Option<u32>,
}

pub fn read_status(data: &[u8]) -> Option<Status> {
    let mut r = Reader::new(data);
    Some(Status {
        battery_mv: r.u16()?,
        tx_queue: r.u16()?,
        noise_floor: r.u16()? as i16,
        last_rssi: r.u16()? as i16,
        packets_received: r.u32()?,
        packets_sent: r.u32()?,
        tx_airtime_s: r.u32()?,
        uptime_s: r.u32()?,
        sent_flood: r.u32()?,
        sent_direct: r.u32()?,
        received_flood: r.u32()?,
        received_direct: r.u32()?,
        error_events: r.u16(),
        last_snr: r.u16().map(|v| f32::from(v as i16) / 4.0),
        direct_duplicates: r.u16(),
        flood_duplicates: r.u16(),
        rx_airtime_s: r.u32(),
        receive_errors: r.u32(),
    })
}

/// The repeater's clock as its console shows it ("14:05 - 9/12/2026 UTC", perhaps after "OK - clock set: "), in Unix
/// seconds, to the minute.
pub fn read_clock(text: &str) -> Option<u64> {
    let text = text.trim().trim_end_matches("UTC").trim();
    let (left, date) = text.rsplit_once(" - ")?;
    let (hour, minute) = left.rsplit(' ').next()?.split_once(':')?;
    let mut date = date.split('/').map(|n| n.trim().parse::<i64>().ok());
    let (day, month, year) = (date.next()??, date.next()??, date.next()??);
    let (hour, minute) = (hour.trim().parse::<i64>().ok()?, minute.trim().parse::<i64>().ok()?);
    if !(1..=31).contains(&day) || !(1..=12).contains(&month) || !(0..24).contains(&hour) || !(0..60).contains(&minute) {
        return None;
    }
    // Days from 1970-01-01 to the date (Howard Hinnant's days_from_civil).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    u64::try_from(days * 86_400 + hour * 3600 + minute * 60).ok()
}

// ---------------------------------------------------------------- settings

/// The settings the page reads and changes, by their console names: the ones setting up a repeater needs, then the
/// rest. `ver` and `clock` are read with them but are not settings.
pub const BASIC_SETTINGS: &[&str] =
    &["name", "radio", "tx", "repeat", "lat", "lon", "owner.info", "guest.password", "advert.interval", "flood.advert.interval", "flood.max"];
pub const ADVANCED_SETTINGS: &[&str] =
    &["allow.read.only", "advert.loc", "af", "rxdelay", "txdelay", "direct.txdelay", "int.thresh", "agc.reset.interval", "multi.acks", "loop.detect", "path.hash.mode"];

/// The console commands that read a group of settings.
pub fn read_commands(advanced: bool) -> Vec<String> {
    if advanced {
        ADVANCED_SETTINGS.iter().map(|k| format!("get {k}")).collect()
    } else {
        ["ver", "clock"].iter().map(|c| c.to_string()).chain(BASIC_SETTINGS.iter().map(|k| format!("get {k}"))).collect()
    }
}

/// A number written briefly: no more decimals than it needs, up to `decimals`.
fn number(value: f64, decimals: usize) -> String {
    let text = format!("{value:.decimals$}");
    if text.contains('.') { text.trim_end_matches('0').trim_end_matches('.').to_string() } else { text }
}

fn parse_number(value: &str, min: f64, max: f64) -> Option<f64> {
    value.trim().parse::<f64>().ok().filter(|v| v.is_finite() && (min..=max).contains(v))
}

/// Text that fits in `max` bytes and carries no control characters.
fn plain(value: &str, max: usize) -> Option<&str> {
    (value.len() <= max && !value.chars().any(char::is_control)).then_some(value)
}

/// The console command that changes a setting, or why the value can't be used. The admin password is `password`.
pub fn set_command(key: &str, value: &str) -> Result<String, &'static str> {
    let one_of = |choices: &[&str], why| choices.iter().find(|c| value.trim().eq_ignore_ascii_case(c)).map(|c| format!("set {key} {c}")).ok_or(why);
    let ranged = |min, max, decimals, why| parse_number(value, min, max).map(|v| format!("set {key} {}", number(v, decimals))).ok_or(why);
    match key {
        "password" => {
            let pw = plain(value, 15).filter(|p| !p.is_empty() && !p.starts_with(' ')).ok_or("Use 1 to 15 characters for the admin password")?;
            Ok(format!("password {pw}"))
        }
        "guest.password" => Ok(format!("set guest.password {}", plain(value, 15).ok_or("Use up to 15 characters for the guest password")?)),
        "name" => {
            let name = plain(value.trim(), 31).filter(|n| !n.is_empty()).ok_or("Use 1 to 31 bytes for the name, without line breaks")?;
            Ok(format!("set name {name}"))
        }
        // Line breaks are written as "|" on the console.
        "owner.info" => {
            let info = value.trim().replace("\r\n", "\n").replace('\n', "|");
            Ok(format!("set owner.info {}", plain(&info, 119).ok_or("Owner details can be up to 119 bytes")?))
        }
        "lat" => ranged(-90.0, 90.0, 6, "Latitude is between -90 and 90"),
        "lon" => ranged(-180.0, 180.0, 6, "Longitude is between -180 and 180"),
        // Frequency and bandwidth in MHz and kHz, then spreading factor and coding rate.
        "radio" => {
            let parts: Vec<&str> = value.split(',').map(str::trim).collect();
            let [freq, bw, sf, cr] = parts[..] else { return Err("Radio settings are frequency, bandwidth, spreading factor and coding rate") };
            let freq = parse_number(freq, 150.0, 2500.0).ok_or("Frequency is 150 to 2500 MHz")?;
            let bw = parse_number(bw, 7.0, 500.0).ok_or("Bandwidth is 7 to 500 kHz")?;
            let sf = sf.parse::<u8>().ok().filter(|n| (5..=12).contains(n)).ok_or("Spreading factor is 5 to 12")?;
            let cr = cr.parse::<u8>().ok().filter(|n| (5..=8).contains(n)).ok_or("Coding rate is 5 to 8")?;
            Ok(format!("set radio {},{},{sf},{cr}", number(freq, 4), number(bw, 3)))
        }
        "tx" => ranged(-9.0, 30.0, 0, "Transmit power is -9 to 30 dBm"),
        "repeat" | "allow.read.only" => one_of(&["on", "off"], "Choose on or off"),
        "advert.loc" => one_of(&["none", "share", "prefs"], "Choose none, share or prefs"),
        "loop.detect" => one_of(&["off", "minimal", "moderate", "strict"], "Choose off, minimal, moderate or strict"),
        "multi.acks" => one_of(&["0", "1"], "Choose 0 or 1"),
        "path.hash.mode" => one_of(&["0", "1", "2"], "Choose 0, 1 or 2"),
        "advert.interval" => match parse_number(value, 0.0, 240.0).map(|v| v.round()) {
            Some(v) if v == 0.0 || v >= 60.0 => Ok(format!("set advert.interval {v}")),
            _ => Err("Local adverts are every 60 to 240 minutes, or 0 for none"),
        },
        "flood.advert.interval" => match parse_number(value, 0.0, 168.0).map(|v| v.round()) {
            Some(v) if v == 0.0 || v >= 3.0 => Ok(format!("set flood.advert.interval {v}")),
            _ => Err("Flood adverts are every 3 to 168 hours, or 0 for none"),
        },
        "flood.max" => ranged(0.0, 64.0, 0, "Flood hops are 0 to 64"),
        "af" => ranged(0.0, 9.0, 2, "Airtime factor is 0 to 9"),
        "rxdelay" => ranged(0.0, 20.0, 2, "Receive delay is 0 to 20"),
        "txdelay" | "direct.txdelay" => ranged(0.0, 2.0, 2, "Transmit delay is 0 to 2"),
        "int.thresh" => ranged(0.0, 255.0, 0, "Interference threshold is 0 to 255"),
        "agc.reset.interval" => ranged(0.0, 1000.0, 0, "The AGC reset interval is 0 to 1000 seconds"),
        _ => Err("Unknown setting"),
    }
}

/// Whether a console answer says the command worked ("OK", "OK - …", "(OK - stats reset)").
fn worked(reply: &str) -> bool {
    reply.trim_start().trim_start_matches('(').get(..2).is_some_and(|s| s.eq_ignore_ascii_case("ok"))
}

/// Commands that only read, so one that goes unanswered can be sent again without doing anything twice.
fn reads_only(command: &str) -> bool {
    command.starts_with("get ") || matches!(command, "ver" | "clock" | "neighbors" | "board")
}

/// The command as the console shows it: an admin password never appears.
pub fn shown_command(command: &str) -> String {
    match command.strip_prefix("password ") {
        Some(_) => "password ••••••".into(),
        None => command.into(),
    }
}

// ---------------------------------------------------------------- one repeater

/// A line of a repeater's console.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum LineKind {
    /// A command sent.
    Command,
    /// The repeater's answer.
    Reply,
    /// Something Farscape noted, such as a command left unanswered.
    Note,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub at: u64,
    pub kind: LineKind,
    pub text: String,
}

/// A setting as last read or changed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reading {
    pub value: Option<String>,
    /// Why the last read or change of it failed.
    pub error: Option<String>,
    pub at: u64,
}

struct InFlight {
    text: String,
    retried: bool,
    /// Set once the companion has sent it.
    deadline: Option<Instant>,
}

/// What Farscape knows about one repeater it looks after, and the console commands on their way to it.
#[derive(Default)]
pub struct Admin {
    /// Each with when it arrived (Unix seconds).
    pub status: Option<(u64, Status)>,
    pub telemetry: Option<(u64, Vec<(String, String)>)>,
    pub owner: Option<(u64, Owner)>,
    /// When, how many the repeater has, and those read.
    pub neighbours: Option<(u64, u16, Vec<Neighbour>)>,
    paging: Vec<Neighbour>,
    pub acl: Option<(u64, Vec<AclEntry>)>,
    pub readings: BTreeMap<String, Reading>,
    pub console: VecDeque<Line>,
    queue: VecDeque<(String, bool)>,
    in_flight: Option<InFlight>,
    /// Requests asked and not answered yet.
    pub asking: Vec<Ask>,
    /// Why the last request of each kind failed.
    pub failed: Vec<(Ask, String)>,
    /// The last timestamp a command (or the login) carried: the repeater ignores one that isn't newer.
    last_timestamp: u32,
    /// Logged in with the password new repeaters ship with, and not changed since.
    pub default_password: bool,
    /// The advanced settings have been asked for.
    pub advanced_read: bool,
    /// An admin password the repeater just took, until whoever keeps the saved password has updated it.
    pub new_password: Option<String>,
}

/// How long to wait for a repeater's answer, from the companion's estimate of the round trip.
pub fn answer_wait(timeout_ms: u32) -> Duration {
    Duration::from_millis(u64::from(timeout_ms).max(5_000) * 3 / 2 + 2_000)
}

impl Admin {
    fn note(&mut self, at: u64, kind: LineKind, text: String) {
        self.console.push_back(Line { at, kind, text });
        while self.console.len() > CONSOLE_LINES {
            self.console.pop_front();
        }
    }

    /// Queue a console command. A read already waiting to go isn't queued twice.
    pub fn command(&mut self, text: &str) {
        // A trailing space stays: `set guest.password ` with nothing after it clears that password.
        let text = text.trim_start().trim_end_matches(char::is_control).to_string();
        if text.trim().is_empty() || (reads_only(&text) && self.queue.iter().any(|(t, _)| *t == text)) {
            return;
        }
        self.queue.push_back((text, false));
    }

    /// The commands waiting, the one on its way first.
    pub fn pending(&self) -> impl Iterator<Item = &str> {
        self.in_flight.iter().map(|f| f.text.as_str()).chain(self.queue.iter().map(|(t, _)| t.as_str()))
    }

    /// Whether a command is on its way and not answered.
    pub fn waiting(&self) -> bool {
        self.in_flight.is_some()
    }

    /// The next command to send and the timestamp it carries, if none is waiting for its answer. `now` is the time by
    /// the companion's clock; each command's timestamp is newer than the last.
    pub fn next_command(&mut self, now: u32, at: u64) -> Option<(u32, String)> {
        if self.in_flight.is_some() {
            return None;
        }
        let (text, retried) = self.queue.pop_front()?;
        let timestamp = now.max(self.last_timestamp.saturating_add(1));
        self.last_timestamp = timestamp;
        self.note(at, LineKind::Command, shown_command(&text));
        self.in_flight = Some(InFlight { text: text.clone(), retried, deadline: None });
        Some((timestamp, text))
    }

    /// A login carries a timestamp too: commands after it must be newer.
    pub fn logged_in_at(&mut self, timestamp: u32) {
        self.last_timestamp = self.last_timestamp.max(timestamp);
    }

    /// The companion sent the command, expecting the answer within `timeout_ms`.
    pub fn sent(&mut self, timeout_ms: u32, now: Instant) {
        if let Some(f) = &mut self.in_flight {
            f.deadline = Some(now + answer_wait(timeout_ms));
        }
    }

    /// The companion couldn't send the command.
    pub fn refused(&mut self, why: &str, at: u64) {
        if let Some(f) = self.in_flight.take() {
            self.note(at, LineKind::Note, format!("Not sent ({why}): {}", shown_command(&f.text)));
            self.gave_up(&f.text, format!("Not sent: {why}"));
        }
    }

    /// A command that went unanswered leaves nothing waiting on it.
    fn gave_up(&mut self, command: &str, why: String) {
        if command == "neighbors" && self.asking.contains(&Ask::Neighbours) {
            self.ask_failed(Ask::Neighbours, why);
        }
    }

    /// An answer from the repeater's console. Returns the command it answers.
    pub fn reply(&mut self, text: &str, at: u64) -> Option<String> {
        let command = self.in_flight.take().map(|f| f.text);
        let shown = match &command {
            Some(c) if c.starts_with("password ") && text.starts_with("password now:") => "password now: ••••••".to_string(),
            _ => text.to_string(),
        };
        self.note(at, LineKind::Reply, shown);
        if let Some(command) = &command {
            self.understand(command, text, at);
        }
        command
    }

    /// Keep what an answer says about the repeater.
    fn understand(&mut self, command: &str, reply: &str, at: u64) {
        let reply = reply.trim();
        if let Some(key) = command.strip_prefix("get ").map(str::trim) {
            match reply.strip_prefix('>') {
                Some(value) => self.keep(key, Some(value.trim().to_string()), at),
                None => self.keep_error(key, reply, at),
            }
        } else if let Some(rest) = command.strip_prefix("set ") {
            let (key, value) = rest.split_once(' ').unwrap_or((rest, ""));
            if worked(reply) {
                self.keep(key, Some(value.to_string()), at);
            } else {
                self.keep_error(key, reply, at);
            }
        } else if let Some(password) = command.strip_prefix("password ") {
            // Never kept as a reading: only whether the change was refused.
            if reply.starts_with("password now") {
                self.default_password = password == DEFAULT_PASSWORD;
                self.new_password = Some(password.to_string());
                self.readings.remove("password");
            } else {
                self.keep_error("password", reply, at);
            }
        } else if command == "ver" {
            self.keep("ver", Some(reply.to_string()), at);
        } else if command == "clock" || (command == "clock sync" && worked(reply)) {
            self.keep("clock", Some(reply.trim_start_matches("OK - clock set:").trim().to_string()), at);
        } else if command == "neighbors" {
            if let Some(list) = read_neighbours_text(reply) {
                self.neighbours = Some((at, list.len() as u16, list));
                self.answered(Ask::Neighbours);
            }
        }
    }

    /// A setting's value, as read or changed.
    fn keep(&mut self, key: &str, value: Option<String>, at: u64) {
        self.readings.insert(key.to_string(), Reading { value, error: None, at });
    }

    /// Why reading or changing a setting failed; the value last read stays.
    fn keep_error(&mut self, key: &str, error: &str, at: u64) {
        let value = self.readings.get(key).and_then(|r| r.value.clone());
        self.readings.insert(key.to_string(), Reading { value, error: Some(error.to_string()), at });
    }

    /// Give up on a command whose answer is overdue; one that only reads is sent once more first.
    pub fn expire(&mut self, now: Instant, at: u64) {
        let Some(f) = self.in_flight.as_ref().filter(|f| f.deadline.is_some_and(|d| now >= d)) else { return };
        let (text, retried) = (f.text.clone(), f.retried);
        self.in_flight = None;
        if reads_only(&text) && !retried {
            self.note(at, LineKind::Note, "No answer yet; asking again".into());
            self.queue.push_front((text, true));
        } else if reads_only(&text) {
            self.note(at, LineKind::Note, "No answer from the repeater".into());
            if let Some(key) = text.strip_prefix("get ") {
                self.keep_error(key, "No answer", at);
            }
            self.gave_up(&text, "No answer from the repeater".into());
        } else {
            self.note(at, LineKind::Note, "No answer from the repeater. The command may still have worked: read the settings again to check.".into());
        }
    }

    /// Drop the commands waiting (the link went down, or we logged out), saying why.
    pub fn stop(&mut self, why: &str, at: u64) {
        let dropped = self.queue.len() + usize::from(self.in_flight.is_some());
        self.queue.clear();
        self.in_flight = None;
        self.asking.clear();
        self.paging.clear();
        if dropped > 0 {
            self.note(at, LineKind::Note, format!("{why}: {dropped} command{} not sent", if dropped == 1 { "" } else { "s" }));
        }
    }

    pub fn asked(&mut self, ask: Ask) {
        if !self.asking.contains(&ask) {
            self.asking.push(ask);
        }
        self.failed.retain(|(a, _)| *a != ask);
    }

    pub fn answered(&mut self, ask: Ask) {
        self.asking.retain(|a| *a != ask);
        self.failed.retain(|(a, _)| *a != ask);
    }

    pub fn ask_failed(&mut self, ask: Ask, why: String) {
        self.asking.retain(|a| *a != ask);
        self.failed.retain(|(a, _)| *a != ask);
        self.failed.push((ask, why));
        if ask == Ask::Neighbours {
            self.paging.clear();
        }
    }

    /// A page of neighbours arrived from `offset`. Returns the offset of the next page to ask for, if there is more.
    pub fn neighbours_page(&mut self, offset: u16, data: &[u8], at: u64) -> Option<u16> {
        let Some((total, page)) = read_neighbours(data) else {
            self.ask_failed(Ask::Neighbours, "The repeater's answer could not be read".into());
            return None;
        };
        if offset == 0 {
            self.paging.clear();
        }
        let got = page.len() as u16;
        self.paging.extend(page);
        let next = offset.saturating_add(got);
        if got > 0 && next < total && next / got.max(1) < MAX_NEIGHBOUR_PAGES {
            return Some(next);
        }
        self.neighbours = Some((at, total, std::mem::take(&mut self.paging)));
        self.answered(Ask::Neighbours);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The simulator's status answer, laid out as `RepeaterStats`.
    fn stats() -> Vec<u8> {
        let mut d = Vec::new();
        for v in [4105u16, 0, (-112i16) as u16, (-87i16) as u16] { d.extend(v.to_le_bytes()); }
        for v in [5321u32, 1210, 3600, 86400 * 3 + 7200, 900, 310, 4000, 1300] { d.extend(v.to_le_bytes()); }
        for v in [2u16, (-22i16) as u16, 12, 340] { d.extend(v.to_le_bytes()); }
        for v in [7200u32, 3] { d.extend(v.to_le_bytes()); }
        d
    }

    #[test]
    fn status_is_read_in_full_or_as_far_as_older_firmware_goes() {
        let s = read_status(&stats()).unwrap();
        assert_eq!((s.battery_mv, s.noise_floor, s.last_rssi, s.uptime_s), (4105, -112, -87, 86400 * 3 + 7200));
        assert_eq!((s.last_snr, s.flood_duplicates, s.rx_airtime_s, s.receive_errors), (Some(-5.5), Some(340), Some(7200), Some(3)));
        let old = read_status(&stats()[..48]).unwrap();
        assert_eq!((old.flood_duplicates, old.rx_airtime_s, old.receive_errors), (Some(340), None, None));
        assert!(read_status(&stats()[..30]).is_none());
    }

    #[test]
    fn neighbours_are_read_from_pages_and_from_the_console() {
        assert_eq!(neighbours_request(12, [1, 2, 3, 4]), [6, 0, 255, 12, 0, 0, 6, 1, 2, 3, 4]);
        let mut page = vec![3, 0, 2, 0];
        page.extend([0x22; 6]);
        page.extend(120u32.to_le_bytes());
        page.push(28);
        page.extend([0x55; 6]);
        page.extend(3600u32.to_le_bytes());
        page.push((-14i8) as u8);
        let (total, list) = read_neighbours(&page).unwrap();
        assert_eq!((total, list.len(), list[0].heard_ago, list[0].snr, list[1].snr), (3, 2, 120, 7.0, -3.5));
        assert!(read_neighbours(&page[..10]).is_none(), "an entry cut short");
        let text = read_neighbours_text("2222AAAA:120:28\n5555BBBB:3600:-14").unwrap();
        assert_eq!((text[0].prefix.clone(), text[1].heard_ago, text[1].snr), (vec![0x22, 0x22, 0xAA, 0xAA], 3600, -3.5));
        assert_eq!(read_neighbours_text("-none-"), Some(vec![]));
        assert_eq!(read_neighbours_text("OK - Advert sent"), None);
    }

    #[test]
    fn neighbours_are_gathered_page_by_page() {
        let page = |total: u16, keys: &[u8]| {
            let mut d = total.to_le_bytes().to_vec();
            d.extend((keys.len() as u16).to_le_bytes());
            for k in keys { d.extend([*k; 6]); d.extend(5u32.to_le_bytes()); d.push(4); }
            d
        };
        let mut admin = Admin::default();
        admin.asked(Ask::Neighbours);
        assert_eq!(admin.neighbours_page(0, &page(3, &[1, 2]), 10), Some(2));
        assert!(admin.neighbours.is_none() && admin.asking.contains(&Ask::Neighbours), "still reading");
        assert_eq!(admin.neighbours_page(2, &page(3, &[3]), 11), None);
        let (at, total, list) = admin.neighbours.clone().unwrap();
        assert_eq!((at, total, list.iter().map(|n| n.prefix[0]).collect::<Vec<_>>()), (11, 3, vec![1, 2, 3]));
        assert!(admin.asking.is_empty());
    }

    #[test]
    fn access_list_and_owner_details() {
        let acl = read_access_list(&[1, 2, 3, 4, 5, 6, 3, 9, 9, 9, 9, 9, 9, 1, 7]);
        assert_eq!(acl, vec![AclEntry { prefix: [1, 2, 3, 4, 5, 6], permissions: 3 }, AclEntry { prefix: [9; 6], permissions: 1 }]);
        assert_eq!((role_name(3), role_name(0), role_name(0x81)), ("Admin", "Guest", "Read-only"));
        let owner = read_owner(b"v1.19.0\nHilltop\nG7XYZ\nmast at the farm\0");
        assert_eq!((owner.firmware.as_str(), owner.name.as_str(), owner.info.as_str()), ("v1.19.0", "Hilltop", "G7XYZ\nmast at the farm"));
    }

    #[test]
    fn the_clock_is_read_as_the_console_writes_it() {
        assert_eq!(read_clock("14:05 - 9/12/2026 UTC"), Some(1_796_825_100));
        assert_eq!(read_clock("OK - clock set: 00:00 - 1/1/1970 UTC"), Some(0));
        assert_eq!(read_clock("00:01 - 29/2/2024 UTC"), Some(1_709_164_860));
        assert_eq!(read_clock("ERR: clock cannot go backwards"), None);
        assert_eq!(read_clock("25:00 - 1/1/2026 UTC"), None);
    }

    #[test]
    fn settings_are_checked_before_they_become_commands() {
        assert_eq!(set_command("name", "  Hilltop  "), Ok("set name Hilltop".into()));
        assert!(set_command("name", "").is_err() && set_command("name", &"x".repeat(32)).is_err() && set_command("name", "a\nb").is_err());
        assert_eq!(set_command("radio", "869.525, 250, 11, 5"), Ok("set radio 869.525,250,11,5".into()));
        assert_eq!(set_command("radio", "869.5250,62.500,8,8"), Ok("set radio 869.525,62.5,8,8".into()));
        assert!(set_command("radio", "869.525,250,13,5").is_err() && set_command("radio", "869.525,250").is_err());
        assert_eq!(set_command("lat", "51.50740001"), Ok("set lat 51.5074".into()));
        assert!(set_command("lon", "181").is_err() && set_command("lat", "NaN").is_err());
        assert_eq!(set_command("repeat", "OFF"), Ok("set repeat off".into()));
        assert_eq!(set_command("advert.interval", "0"), Ok("set advert.interval 0".into()));
        assert!(set_command("advert.interval", "30").is_err(), "the firmware refuses under an hour");
        assert_eq!(set_command("flood.advert.interval", "12"), Ok("set flood.advert.interval 12".into()));
        assert!(set_command("flood.advert.interval", "2").is_err());
        assert_eq!(set_command("owner.info", "G7XYZ\nmast"), Ok("set owner.info G7XYZ|mast".into()));
        assert_eq!(set_command("guest.password", ""), Ok("set guest.password ".into()), "no guest password");
        assert_eq!(set_command("password", "s3cret"), Ok("password s3cret".into()));
        assert!(set_command("password", "").is_err() && set_command("password", &"p".repeat(16)).is_err());
        assert_eq!(set_command("tx", "22"), Ok("set tx 22".into()));
        assert_eq!(set_command("af", "1.50"), Ok("set af 1.5".into()));
        assert!(set_command("prv.key", "00").is_err(), "not a setting the page changes");
        assert_eq!(read_commands(false)[..3], ["ver".to_string(), "clock".into(), "get name".into()]);
        assert_eq!(read_commands(true).len(), ADVANCED_SETTINGS.len());
    }

    #[test]
    fn commands_go_one_at_a_time_with_newer_timestamps() {
        let mut admin = Admin::default();
        admin.logged_in_at(1000);
        admin.command("get name");
        admin.command("get name");
        admin.command("set repeat off");
        assert_eq!(admin.pending().collect::<Vec<_>>(), ["get name", "set repeat off"], "a read waiting is not queued twice");
        assert_eq!(admin.next_command(1000, 5), Some((1001, "get name".into())), "newer than the login");
        assert_eq!(admin.next_command(1000, 5), None, "the first is waiting for its answer");
        assert_eq!(admin.reply("> Hilltop", 6), Some("get name".into()));
        assert_eq!(admin.readings["name"].value.as_deref(), Some("Hilltop"));
        assert_eq!(admin.next_command(999, 7), Some((1002, "set repeat off".into())), "even when the clock says otherwise");
        admin.reply("OK - repeat is now OFF", 8);
        assert_eq!(admin.readings["repeat"].value.as_deref(), Some("off"));
        assert!(!admin.waiting());
    }

    #[test]
    fn answers_say_what_the_repeater_is_like() {
        let mut admin = Admin::default();
        let mut run = |command: &str, reply: &str| {
            admin.command(command);
            admin.next_command(2000, 1).unwrap();
            admin.reply(reply, 1);
        };
        run("get tx", "> 22");
        run("set tx 40", "Error: max 30");
        run("get advert.loc", "unknown config: advert.loc");
        run("ver", "v1.19.0 (Build: 3 Dec 2026)");
        run("clock sync", "OK - clock set: 14:05 - 9/12/2026 UTC");
        run("neighbors", "2222AAAA:120:28");
        run("set guest.password ", "OK");
        let r = &admin.readings;
        assert_eq!(r["guest.password"].value.as_deref(), Some(""), "the trailing space that clears it was sent");
        assert_eq!((r["tx"].value.as_deref(), r["tx"].error.as_deref()), (Some("22"), Some("Error: max 30")), "a failed change keeps the value read");
        assert_eq!((r["advert.loc"].value.as_deref(), r["advert.loc"].error.as_deref()), (None, Some("unknown config: advert.loc")));
        assert_eq!(r["ver"].value.as_deref(), Some("v1.19.0 (Build: 3 Dec 2026)"));
        assert_eq!(r["clock"].value.as_deref(), Some("14:05 - 9/12/2026 UTC"));
        assert_eq!(admin.neighbours.as_ref().map(|n| n.2.len()), Some(1));
    }

    #[test]
    fn an_admin_password_never_reaches_the_console() {
        let mut admin = Admin { default_password: true, ..Default::default() };
        admin.command("password s3cret");
        admin.next_command(5, 1);
        admin.reply("password now: s3cret", 2);
        assert!(admin.console.iter().all(|l| !l.text.contains("s3cret")), "{:?}", admin.console);
        assert!(!admin.default_password);
        assert_eq!(admin.new_password.as_deref(), Some("s3cret"), "for the saved password to follow");
        admin.command("password s3cret2");
        admin.next_command(6, 3);
        admin.reply("Error, must differ from guest and ro passwords", 4);
        assert_eq!(admin.new_password.as_deref(), Some("s3cret"), "a refused password changes nothing");
        assert_eq!(admin.readings["password"], Reading { value: None, error: Some("Error, must differ from guest and ro passwords".into()), at: 4 });
    }

    #[test]
    fn unanswered_reads_are_asked_again_once_and_changes_are_not() {
        let start = Instant::now();
        let mut admin = Admin::default();
        admin.command("get name");
        admin.command("set name X");
        admin.next_command(10, 1);
        admin.expire(start + Duration::from_secs(600), 2);
        assert!(admin.waiting(), "not sent yet, so not overdue");
        admin.sent(1000, start);
        admin.expire(start + answer_wait(1000), 3);
        assert_eq!(admin.pending().collect::<Vec<_>>(), ["get name", "set name X"], "asked again first");
        assert_eq!(admin.next_command(10, 4), Some((11, "get name".into())), "with a new timestamp, or the repeater ignores it");
        admin.sent(1000, start);
        admin.expire(start + answer_wait(1000), 5);
        assert_eq!(admin.readings["name"].error.as_deref(), Some("No answer"));
        admin.next_command(10, 6);
        admin.sent(1000, start);
        admin.expire(start + answer_wait(1000), 7);
        assert_eq!(admin.pending().count(), 0, "a change is not sent twice");
        assert!(admin.console.back().unwrap().text.contains("may still have worked"));
    }

    #[test]
    fn stopping_drops_what_was_waiting() {
        let mut admin = Admin::default();
        admin.command("get name");
        admin.command("get tx");
        admin.next_command(1, 1);
        admin.asked(Ask::Status);
        admin.stop("Disconnected", 2);
        assert_eq!((admin.pending().count(), admin.asking.len()), (0, 0));
        assert_eq!(admin.console.back().unwrap().text, "Disconnected: 2 commands not sent");
        assert_eq!(admin.reply("> late", 3), None, "a late answer is shown but explains nothing");
    }
}
