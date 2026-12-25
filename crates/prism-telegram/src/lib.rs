//! Local-only Telegram client primitives for xr11.
//!
//! API credentials and the encryption key are supplied by the desktop shell from the OS
//! credential store. This crate never reads environment variables or embeds account secrets.

mod connector;
mod link;
mod session;

pub use connector::{
    TelegramAttachmentInfo, TelegramConnector, TelegramDownload, TelegramProgress, TelegramStatus,
    TelegramTransferCommand,
};
pub use link::{TelegramLink, TelegramPeer, parse_telegram_link};
pub use session::{EncryptedSession, SessionStoreError};
