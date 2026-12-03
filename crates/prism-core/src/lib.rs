//! xr11 application core.
//!
//! Everything the app does that is not UI: persistence, the download manager,
//! queues and scheduling, categories, browser IPC, the site grabber, clipboard
//! monitoring, antivirus scanning and OS integration. The Tauri shell is a thin
//! layer over this crate, which keeps all business logic testable headlessly.

pub mod antivirus;
pub mod categories;
pub mod clipboard;
pub mod db;
pub mod events;
pub mod grabber;
pub mod huggingface;
pub mod ipc;
pub mod manager;
pub mod media;
pub mod model;
pub mod paths;
pub mod platform;
mod rt;
pub mod scheduler;
pub mod settings;
mod zipdir;

/// User agent used when neither the browser nor the user supplied one. Honest on purpose:
/// a browser UA over a non-browser TLS handshake reads as a lying bot to Cloudflare and gets
/// challenged, while plain clients pass.
pub const DEFAULT_USER_AGENT: &str = concat!("xr11/", env!("CARGO_PKG_VERSION"));

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
