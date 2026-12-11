//! Farscape in the browser (hosted mode, see docs/service-discovery.html).
//!
//! The whole companion service from the main crate, compiled to WebAssembly. The page owns the
//! radio connection (Web Serial or Web Bluetooth) and the storage (IndexedDB), and calls the
//! service in place of the installed server's HTTP API.
//!
//! The WebAssembly interface is a plain C ABI with no generated bindings, so the build needs
//! nothing beyond `rustup target add wasm32-unknown-unknown`. `web/hosted/core.js` wraps it.

pub mod page;
pub mod probe;

#[cfg(target_arch = "wasm32")]
use page::Hosted;
#[cfg(target_arch = "wasm32")]
use probe::{command, Core};
#[cfg(target_arch = "wasm32")]
use serde_json::{json, Value};

// ---------------------------------------------------------------- WebAssembly interface
//
// The page copies input into memory from `fs_alloc`, calls an export, then reads the result
// from `fs_out_ptr()`/`fs_out_len()` (valid until the next call). Calls that can fail return
// 0 on success and 1 with UTF-8 error text in the output buffer.

#[cfg(target_arch = "wasm32")]
mod abi {
    use super::*;
    use meshcore_web::files;
    use std::cell::RefCell;

    thread_local! {
        static CORE: RefCell<Core> = RefCell::default();
        static PAGE: RefCell<Option<Hosted>> = const { RefCell::new(None) };
        static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    /// Run `f` on the started service; the page calls `fs_start` first.
    fn page<R>(f: impl FnOnce(&mut Hosted) -> R) -> Option<R> {
        PAGE.with(|p| p.borrow_mut().as_mut().map(f))
    }

    fn set_out_str(s: String) {
        set_out(s.into_bytes());
    }

    fn set_out(v: Vec<u8>) {
        OUT.with(|o| *o.borrow_mut() = v);
    }

    unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
        if len == 0 { &[] } else { std::slice::from_raw_parts(ptr, len) }
    }

    #[no_mangle]
    pub extern "C" fn fs_alloc(len: usize) -> *mut u8 {
        let mut v = Vec::<u8>::with_capacity(len.max(1));
        let p = v.as_mut_ptr();
        std::mem::forget(v);
        p
    }

    /// # Safety
    /// `ptr` and `len` must come from one `fs_alloc` call.
    #[no_mangle]
    pub unsafe extern "C" fn fs_free(ptr: *mut u8, len: usize) {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }

    #[no_mangle]
    pub extern "C" fn fs_out_ptr() -> *const u8 {
        OUT.with(|o| o.borrow().as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn fs_out_len() -> usize {
        OUT.with(|o| o.borrow().len())
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_push_serial(ptr: *const u8, len: usize) -> usize {
        let data = input(ptr, len);
        CORE.with(|c| c.borrow_mut().push_serial(data))
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_push_frame(ptr: *const u8, len: usize) {
        let data = input(ptr, len);
        CORE.with(|c| c.borrow_mut().push_frame(data))
    }

    #[no_mangle]
    pub extern "C" fn fs_take_events() {
        set_out(CORE.with(|c| c.borrow_mut().take_events()).into_bytes());
    }

    /// # Safety
    /// `ptr` must point to `len` bytes of UTF-8 JSON.
    #[no_mangle]
    pub unsafe extern "C" fn fs_command(ptr: *const u8, len: usize) -> u32 {
        let req = String::from_utf8_lossy(input(ptr, len));
        match command(&req) {
            Ok(frame) => { set_out(frame); 0 }
            Err(e) => { set_out(e.into_bytes()); 1 }
        }
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_serial_wrap(ptr: *const u8, len: usize) {
        set_out(meshcore_web::radio::transport::stream::wrap(input(ptr, len)));
    }


    // ------------------------------------------------ the companion service (hosted mode)

    /// # Safety
    /// `ptr` must point to `len` bytes: a UTF-8 path, a NUL, then the file's contents.
    #[no_mangle]
    pub unsafe extern "C" fn fs_file_load(ptr: *const u8, len: usize) -> u32 {
        let data = input(ptr, len);
        let Some(nul) = data.iter().position(|&b| b == 0) else { return 1 };
        let Ok(path) = std::str::from_utf8(&data[..nul]) else { return 1 };
        files::load(path, data[nul + 1..].to_vec());
        0
    }

    /// Files changed since the last call, for the page to store: JSON `[[path, hex or null], ...]`.
    #[no_mangle]
    pub extern "C" fn fs_files_take() {
        let list: Vec<Value> = files::take_changes().into_iter()
            .map(|(p, d)| json!([p, d.map(|d| meshcore_web::util::hex(&d))])).collect();
        set_out_str(Value::Array(list).to_string());
    }

    /// Start the service, once saved files are loaded.
    #[no_mangle]
    pub extern "C" fn fs_start() {
        PAGE.with(|p| { p.borrow_mut().get_or_insert_with(Hosted::new); });
    }

    #[no_mangle]
    pub extern "C" fn fs_tick() {
        page(|h| h.tick());
    }

    #[no_mangle]
    pub extern "C" fn fs_state() {
        set_out_str(page(|h| h.state()).unwrap_or_default());
    }

    #[no_mangle]
    pub extern "C" fn fs_settings() {
        set_out_str(page(|h| h.settings()).unwrap_or_default());
    }

    #[no_mangle]
    pub extern "C" fn fs_contacts() {
        set_out_str(page(|h| h.contacts()).unwrap_or_default());
    }

    /// # Safety
    /// `ptr` must point to `len` bytes of UTF-8: the repeater's key in hex.
    #[no_mangle]
    pub unsafe extern "C" fn fs_repeater(ptr: *const u8, len: usize) {
        let key = String::from_utf8_lossy(input(ptr, len)).into_owned();
        set_out_str(page(|h| h.repeater(&key)).unwrap_or_default());
    }

    #[no_mangle]
    pub extern "C" fn fs_log() {
        set_out_str(page(|h| h.log()).unwrap_or_default());
    }

    /// # Safety
    /// `ptr` must point to `len` bytes of UTF-8: change numbers, comma-separated.
    #[no_mangle]
    pub unsafe extern "C" fn fs_changes(ptr: *const u8, len: usize) {
        let ids = String::from_utf8_lossy(input(ptr, len)).into_owned();
        set_out_str(page(|h| h.changes(&ids)).unwrap_or_default());
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes (the action's JSON).
    #[no_mangle]
    pub unsafe extern "C" fn fs_action(ptr: *const u8, len: usize) {
        let body = input(ptr, len);
        set_out_str(page(|h| h.action(body)).unwrap_or_default());
    }

    /// # Safety
    /// `ptr` must point to `len` bytes of JSON `{"transport": "serial"|"ble", "name": ...}`.
    #[no_mangle]
    pub unsafe extern "C" fn fs_link_open(ptr: *const u8, len: usize) -> u32 {
        let v: Value = serde_json::from_slice(input(ptr, len)).unwrap_or(Value::Null);
        let (t, n) = (v["transport"].as_str().unwrap_or(""), v["name"].as_str().unwrap_or(""));
        match page(|h| h.link_open(t, n)) {
            Some(Ok(())) => 0,
            Some(Err(e)) => { set_out_str(e.into()); 1 }
            None => { set_out_str("call fs_start first".into()); 1 }
        }
    }

    /// # Safety
    /// `ptr` must point to `len` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn fs_link_data(ptr: *const u8, len: usize) {
        let data = input(ptr, len);
        page(|h| h.link_data(data));
    }

    /// # Safety
    /// `ptr` must point to `len` bytes of UTF-8: why the link closed, or nothing if on purpose.
    #[no_mangle]
    pub unsafe extern "C" fn fs_link_closed(ptr: *const u8, len: usize) {
        let why = String::from_utf8_lossy(input(ptr, len)).into_owned();
        page(|h| h.link_closed((!why.is_empty()).then_some(why)));
    }

    #[no_mangle]
    pub extern "C" fn fs_link_take() {
        set_out(page(|h| h.link_take()).unwrap_or_default());
    }
}
