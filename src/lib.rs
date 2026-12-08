//! Farscape: a web client and companion-radio service for MeshCore radios.
//!
//! The library holds everything shared by the installed service (`src/main.rs`) and hosted mode
//! (`hosted/`, the same core compiled to WebAssembly so the page talks to the visitor's radio).
//! Modules that need the operating system (the HTTP server, the native USB, TCP and Bluetooth
//! transports, the e-reader pages) are built only for native targets.

// `n.is_multiple_of(m)` needs Rust 1.87; `n % m != 0` keeps older toolchains building.
#![allow(clippy::manual_is_multiple_of)]

pub mod app;
pub mod clock;
pub mod files;
pub mod link;
pub mod proto;
pub mod service;
pub mod store;
pub mod util;

#[cfg(not(target_arch = "wasm32"))]
mod eink;
#[cfg(not(target_arch = "wasm32"))]
mod kindle;
#[cfg(not(target_arch = "wasm32"))]
mod themes;
#[cfg(not(target_arch = "wasm32"))]
pub mod web;

/// User-visible application name. "MeshCore" is used only to say what the app works with.
pub const APP_NAME: &str = "Farscape";
/// Shown wherever the app is presented, so it is never mistaken for the official app.
pub const DISCLAIMER: &str = "Independent open-source software, compatible with MeshCore radios. \
Not affiliated with or endorsed by the MeshCore project.";
pub const SOURCE_URL: &str = "https://github.com/sblandford/meshcore-rust-client";
