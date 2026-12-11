//! Farscape: a web client for MeshCore companion radios that runs entirely in the browser.
//!
//! This library is the companion service: the protocol, the app state and actions, and the
//! message history. `hosted/` compiles it to WebAssembly; the page (web/hosted/hosted.js) opens
//! the visitor's radio over USB or Bluetooth and passes frames in and out. It also builds
//! natively, for `cargo test`.

// `n.is_multiple_of(m)` needs Rust 1.87; `n % m != 0` keeps older toolchains building.
#![allow(clippy::manual_is_multiple_of)]

pub mod app;
pub mod clock;
pub mod files;
pub mod radio;
pub mod repeater;
pub mod service;
pub mod store;
pub mod util;

/// User-visible application name. "MeshCore" is used only to say what the app works with.
pub const APP_NAME: &str = "Farscape";
/// Shown wherever the app is presented, so it is never mistaken for the official app.
pub const DISCLAIMER: &str = "Independent open-source software, compatible with MeshCore radios. \
Not affiliated with or endorsed by the MeshCore project.";
pub const SOURCE_URL: &str = "https://github.com/sblandford/meshcore-rust-client";
