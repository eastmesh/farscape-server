//! The installed service's HTTP server: serves the page and its files, answers the page's API
//! calls through `service::Service`, and adds what only a native install has (finding USB and
//! Bluetooth radios, updates, server-side settings profiles and the e-reader pages).

use crate::{app::{App, ChatKey, Conn}, link::{self, Target, Scanner}};
use crate::service::{contact_kind, history_only_contacts, message_time, save_json, Outcome, Service, MAX_ACTION_BYTES};
use serde_json::{Value, json};
use std::{collections::HashMap, io::Read, net::SocketAddr, sync::Arc, time::Duration};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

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
    // Conversation numbers are kept between runs: the page stores its track layout by them.
    let mut svc = Service::new();
    let mut scan: Option<(Scanner, std::time::Instant)> = None;
    let profile_dir=crate::util::data_dir().join("web-profiles");
    // The single profile kept before profiles had names becomes "Default".
    let legacy_profile=crate::util::data_dir().join("web-profile.json");
    if legacy_profile.is_file() && std::fs::create_dir_all(&profile_dir).is_ok() && !profile_path(&profile_dir,"Default").exists() {
        let _=std::fs::rename(&legacy_profile,profile_path(&profile_dir,"Default"));
    }
    let mut asset_tags = HashMap::<String, String>::new();
    loop {
        svc.tick();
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
                let page = crate::kindle::render(&kindle_snapshot(&svc.app, &mut svc.ids), &query, crate::util::now());
                respond(req, 200, "text/html; charset=utf-8", page.into_bytes()); continue;
            }
            if path == "/kindle/stamp" {
                let query = req.url().split_once('?').map_or("", |(_, q)| q).to_string();
                let stamp = crate::kindle::stamp(&kindle_snapshot(&svc.app, &mut svc.ids), &query, crate::util::now());
                respond(req, 200, "text/plain; charset=utf-8", stamp.into_bytes()); continue;
            }
            // The e-ink page (the main page's e-reader button opens it): /kindle's own copy, with replies.
            if path == "/eink" || path == "/eink/stamp" || path == "/eink/reply" {
                let query = req.url().split_once('?').map_or("", |(_, q)| q).to_string();
                let snap = kindle_snapshot(&svc.app, &mut svc.ids);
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
                    let body = svc.state();
                    let tag = etag(body.as_bytes()); let len = body.len();
                    respond_validated(req, "application/json", &tag, std::io::Cursor::new(body), len); continue;
                }
                "/api/settings" if svc.app.connected() => svc.settings().unwrap_or_default(),
                "/api/contacts" => svc.contacts(),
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
        let outcome: Outcome = match text("op") {
            "check-update" | "install-update" => start_update(text("op")).into(),
            "scan" => { if scan.as_ref().is_none_or(|(_,t)|t.elapsed()>Duration::from_secs(12)) { scan = Some((Scanner::start(Arc::new(||{})),std::time::Instant::now())); } Outcome::Accepted }
            "connect" => {
                let endpoint = text("endpoint");
                // The saved or current companion was checked when it first connected, so it can be chosen again even
                // when a scan no longer reports it (a Bluetooth device not advertising, a port the scan misses).
                let known = svc.known_target(text("transport"), endpoint)
                    .map(|t| match t { Target::Ble{id,name,pin} => Target::Ble{id,name,pin:value["pin"].as_u64().filter(|p|*p>0 && *p<=999999).map_or(pin,|p|p as u32)}, t => t });
                let target = known.or_else(|| match text("transport") {
                    "tcp" => endpoint.parse::<SocketAddr>().ok().filter(|a| a.port()!=0 && !a.ip().is_unspecified()).map(Target::Tcp),
                    "serial" => link::serial::list_ports().into_iter().find(|(p,_)| p==endpoint).map(|(p,_)|Target::Serial(p)),
                    "ble" => scan.as_ref().and_then(|(s,_)|s.results.lock().unwrap().iter().find(|f|f.id==endpoint).cloned()).map(|f|Target::Ble{id:f.id,name:f.name,pin:value["pin"].as_u64().filter(|p|*p<=999999).unwrap_or(0) as u32}),
                    _ => None,
                });
                if let Some(t)=target { svc.connect(t); Outcome::Accepted } else { Outcome::Refused("Select a discovered device or enter a TCP IP:port") }
            }
            "disconnect" => { svc.disconnect(); Outcome::Accepted }
            "forget" => svc.forget().into(),
            _ => svc.action(&value),
        };
        if let Some((reply_query, typed)) = eink_form {
            // Sent: back to the latest page, where the reply appears. Not sent: the reply page again, with the reason
            // and the text kept.
            match outcome {
                Outcome::Refused(e) => match crate::eink::reply_page(&kindle_snapshot(&svc.app, &mut svc.ids), &reply_query, Some(&typed), Some(e)) {
                    Some(page) => respond(req, 400, "text/html; charset=utf-8", page.into_bytes()),
                    None => see_other(req, "/eink"),
                },
                _ => see_other(req, "/eink"),
            }
            continue;
        }
        match outcome {
            Outcome::Accepted => reply(req,202,json!({"accepted":true})),
            Outcome::Reply(status, body) => reply(req,status,body),
            Outcome::Refused(e) => reply(req,400,json!({"error":e})),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
