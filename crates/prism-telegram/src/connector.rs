use crate::{EncryptedSession, TelegramPeer, parse_telegram_link};
use grammers_client::client::{LoginToken, PasswordToken};
use grammers_client::media::Media;
use grammers_client::{Client, SignInError};
use grammers_mtsender::SenderPool;
use grammers_session::types::{PeerId, PeerKind};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::{Mutex, watch};
use tokio::task::JoinHandle;

#[derive(Debug, thiserror::Error)]
pub enum TelegramError {
    #[error("Telegram API credentials are invalid")]
    InvalidCredentials,
    #[error("Telegram is not connected")]
    NotConfigured,
    #[error("Telegram login has not been started")]
    LoginNotStarted,
    #[error("Telegram login code was rejected")]
    InvalidCode,
    #[error("Telegram two-step verification password was rejected")]
    InvalidPassword,
    #[error("This Telegram account needs to be created in an official Telegram app first")]
    SignUpRequired,
    #[error("Telegram request failed: {0}")]
    Api(String),
    #[error("The Telegram message link is invalid or unsupported: {0}")]
    Link(String),
    #[error("Telegram message was not found or is not accessible to this account")]
    MessageNotFound,
    #[error("The Telegram message does not contain a downloadable attachment")]
    NoAttachment,
    #[error("Telegram marked this message as protected or temporary; xr11 will not save it")]
    ProtectedMedia,
    #[error("Telegram transfer was cancelled")]
    Cancelled,
    #[error("Telegram transfer stopped at {received} of {expected} bytes")]
    IncompleteFile { received: u64, expected: u64 },
    #[error("Could not save the Telegram attachment: {0}")]
    Io(#[from] std::io::Error),
    #[error("The Telegram authorization session could not be opened")]
    Session(#[from] crate::SessionStoreError),
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelegramStatus {
    pub configured: bool,
    pub authorized: bool,
    pub account_name: Option<String>,
    pub account_phone: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelegramProgress {
    pub downloaded: u64,
    pub size: Option<u64>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelegramDownload {
    pub file_name: String,
    pub path: PathBuf,
    pub size: u64,
    pub source_link: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TelegramTransferCommand {
    Run,
    Pause,
    Cancel,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelegramAttachmentInfo {
    pub file_name: String,
    pub size: Option<u64>,
    pub source_link: String,
}

struct ActiveClient {
    client: Client,
    api_hash: String,
    session: Arc<EncryptedSession>,
    runner: JoinHandle<()>,
    pending_login: Option<LoginToken>,
    pending_password: Option<PasswordToken>,
}

#[derive(Default)]
pub struct TelegramConnector {
    active: Mutex<Option<(i32, ActiveClient)>>,
}

impl TelegramConnector {
    pub async fn configure(
        &self,
        api_id: i32,
        api_hash: String,
        session_path: impl AsRef<Path>,
        session_key: [u8; 32],
    ) -> Result<(), TelegramError> {
        if api_id <= 0 || api_hash.len() != 32 || !api_hash.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(TelegramError::InvalidCredentials);
        }

        let mut active = self.active.lock().await;
        if let Some((existing_id, client)) = active.as_ref()
            && *existing_id == api_id
            && client.api_hash == api_hash
        {
            return Ok(());
        }
        if let Some((_, client)) = active.take() {
            client.runner.abort();
        }

        let session = Arc::new(EncryptedSession::open(session_path, session_key)?);
        let SenderPool { runner, handle, .. } = SenderPool::new(session.clone(), api_id);
        let client = Client::new(handle);
        let runner = tokio::spawn(runner.run());
        *active = Some((
            api_id,
            ActiveClient {
                client,
                api_hash,
                session,
                runner,
                pending_login: None,
                pending_password: None,
            },
        ));
        Ok(())
    }

    pub async fn status(&self) -> Result<TelegramStatus, TelegramError> {
        let client = {
            let active = self.active.lock().await;
            active.as_ref().map(|(_, state)| state.client.clone())
        };
        let Some(client) = client else {
            return Ok(TelegramStatus {
                configured: false,
                authorized: false,
                account_name: None,
                account_phone: None,
            });
        };
        let authorized = client.is_authorized().await.map_err(api_error)?;
        let (account_name, account_phone) = if authorized {
            let user = client.get_me().await.map_err(api_error)?;
            (Some(user.full_name()), user.phone().map(str::to_owned))
        } else {
            (None, None)
        };
        Ok(TelegramStatus {
            configured: true,
            authorized,
            account_name,
            account_phone,
        })
    }

    pub async fn request_login_code(&self, phone: &str) -> Result<(), TelegramError> {
        let mut active = self.active.lock().await;
        let (_, state) = active.as_mut().ok_or(TelegramError::NotConfigured)?;
        let token = state
            .client
            .request_login_code(phone.trim(), &state.api_hash)
            .await
            .map_err(api_error)?;
        state.pending_login = Some(token);
        state.pending_password = None;
        Ok(())
    }

    /// Returns `passwordRequired` when the account has Telegram two-step verification enabled.
    pub async fn sign_in_code(&self, code: &str) -> Result<bool, TelegramError> {
        let mut active = self.active.lock().await;
        let (_, state) = active.as_mut().ok_or(TelegramError::NotConfigured)?;
        let token = state
            .pending_login
            .take()
            .ok_or(TelegramError::LoginNotStarted)?;
        match state.client.sign_in(&token, code.trim()).await {
            Ok(_) => Ok(true),
            Err(SignInError::PasswordRequired(token)) => {
                state.pending_password = Some(token);
                Ok(false)
            }
            Err(SignInError::InvalidCode) => {
                state.pending_login = Some(token);
                Err(TelegramError::InvalidCode)
            }
            Err(SignInError::SignUpRequired) => Err(TelegramError::SignUpRequired),
            Err(SignInError::InvalidPassword(_)) => Err(TelegramError::InvalidPassword),
            Err(SignInError::Other(error)) => Err(api_error(error)),
        }
    }

    pub async fn sign_in_password(&self, password: &str) -> Result<(), TelegramError> {
        let mut active = self.active.lock().await;
        let (_, state) = active.as_mut().ok_or(TelegramError::NotConfigured)?;
        let token = state
            .pending_password
            .take()
            .ok_or(TelegramError::LoginNotStarted)?;
        match state.client.check_password(token, password).await {
            Ok(_) => Ok(()),
            Err(SignInError::InvalidPassword(token)) => {
                state.pending_password = Some(token);
                Err(TelegramError::InvalidPassword)
            }
            Err(SignInError::PasswordRequired(token)) => {
                state.pending_password = Some(token);
                Err(TelegramError::InvalidPassword)
            }
            Err(SignInError::InvalidCode) => Err(TelegramError::InvalidCode),
            Err(SignInError::SignUpRequired) => Err(TelegramError::SignUpRequired),
            Err(SignInError::Other(error)) => Err(api_error(error)),
        }
    }

    pub async fn sign_out(&self) -> Result<(), TelegramError> {
        let active = self.active.lock().await;
        let (_, state) = active.as_ref().ok_or(TelegramError::NotConfigured)?;
        if state.client.is_authorized().await.map_err(api_error)? {
            state.client.sign_out().await.map_err(api_error)?;
        }
        state.session.erase()?;
        Ok(())
    }

    pub async fn clear(&self) -> Result<(), TelegramError> {
        let mut active = self.active.lock().await;
        if let Some((_, state)) = active.take() {
            let _ = state.session.erase();
            state.runner.abort();
        }
        Ok(())
    }

    pub async fn inspect_message(
        &self,
        link_text: &str,
    ) -> Result<TelegramAttachmentInfo, TelegramError> {
        let link = parse_telegram_link(link_text).map_err(TelegramError::Link)?;
        let client = self.authorized_client().await?;
        let media = resolve_media(&client, &link).await?;
        Ok(TelegramAttachmentInfo {
            file_name: media_name(&media, link.message_id),
            size: media.size().map(|size| size as u64),
            source_link: link_text.trim().to_owned(),
        })
    }

    /// Download to a stable partial file. A paused transfer returns `Ok(None)` and leaves the
    /// synced partial file in place. Starting the same item later resumes from the last complete
    /// Telegram chunk, including after an xr11 restart.
    pub async fn download_message_managed(
        &self,
        link_text: &str,
        destination: impl AsRef<Path>,
        partial_path: impl AsRef<Path>,
        overwrite: bool,
        mut control: watch::Receiver<TelegramTransferCommand>,
        mut progress: impl FnMut(TelegramProgress),
    ) -> Result<Option<TelegramDownload>, TelegramError> {
        const CHUNK: u64 = 512 * 1024;
        let link = parse_telegram_link(link_text).map_err(TelegramError::Link)?;
        let client = self.authorized_client().await?;
        let media = resolve_media(&client, &link).await?;
        let destination = destination.as_ref();
        let partial_path = partial_path.as_ref();
        if let Some(parent) = destination.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        if let Some(parent) = partial_path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }

        let size = media.size().map(|value| value as u64);
        let existing = match tokio::fs::metadata(partial_path).await {
            Ok(metadata) if metadata.is_file() => metadata.len(),
            Ok(_) => {
                return Err(TelegramError::Io(std::io::Error::other(
                    "partial download path is not a file",
                )));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
            Err(error) => return Err(error.into()),
        };
        let resume_at = (existing / CHUNK) * CHUNK;
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .read(true)
            .open(partial_path)
            .await?;
        file.set_len(resume_at).await?;
        file.seek(std::io::SeekFrom::Start(resume_at)).await?;
        let mut downloaded = resume_at;
        progress(TelegramProgress { downloaded, size });
        let mut iter = client.iter_download(&media).chunk_size(CHUNK as i32);
        if resume_at > 0 {
            iter = iter.skip_chunks((resume_at / CHUNK).min(i32::MAX as u64) as i32);
        }

        loop {
            let command = *control.borrow();
            match command {
                TelegramTransferCommand::Cancel => {
                    drop(file);
                    let _ = tokio::fs::remove_file(partial_path).await;
                    return Ok(None);
                }
                TelegramTransferCommand::Pause => {
                    progress(TelegramProgress { downloaded, size });
                    if control.changed().await.is_err() {
                        return Err(TelegramError::Cancelled);
                    }
                    continue;
                }
                TelegramTransferCommand::Run => {}
            }

            let Some(chunk) = iter.next().await.map_err(api_error)? else {
                break;
            };
            file.write_all(&chunk).await?;
            file.sync_data().await?;
            downloaded = downloaded.saturating_add(chunk.len() as u64);
            progress(TelegramProgress { downloaded, size });
        }
        file.flush().await?;
        file.sync_all().await?;
        drop(file);

        if *control.borrow() == TelegramTransferCommand::Pause {
            return Ok(None);
        }
        if *control.borrow() == TelegramTransferCommand::Cancel {
            let _ = tokio::fs::remove_file(partial_path).await;
            return Ok(None);
        }
        let metadata = tokio::fs::metadata(partial_path).await?;
        if let Some(size) = size
            && metadata.len() != size
        {
            return Err(TelegramError::IncompleteFile {
                received: metadata.len(),
                expected: size,
            });
        }
        commit_partial(partial_path, destination, overwrite).await?;
        Ok(Some(TelegramDownload {
            file_name: destination
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("telegram-file")
                .to_owned(),
            path: destination.to_path_buf(),
            size: metadata.len(),
            source_link: link_text.trim().to_owned(),
        }))
    }

    async fn authorized_client(&self) -> Result<Client, TelegramError> {
        let client = {
            let active = self.active.lock().await;
            active
                .as_ref()
                .map(|(_, state)| state.client.clone())
                .ok_or(TelegramError::NotConfigured)?
        };
        if !client.is_authorized().await.map_err(api_error)? {
            return Err(TelegramError::NotConfigured);
        }
        Ok(client)
    }

    pub async fn download_message(
        &self,
        link_text: &str,
        destination: impl AsRef<Path>,
        mut progress: impl FnMut(TelegramProgress),
    ) -> Result<TelegramDownload, TelegramError> {
        let link = parse_telegram_link(link_text).map_err(TelegramError::Link)?;
        let client = {
            let active = self.active.lock().await;
            active
                .as_ref()
                .map(|(_, state)| state.client.clone())
                .ok_or(TelegramError::NotConfigured)?
        };
        if !client.is_authorized().await.map_err(api_error)? {
            return Err(TelegramError::NotConfigured);
        }

        let peer_ref = match link.peer {
            TelegramPeer::Username(username) => {
                let peer = client
                    .resolve_username(&username)
                    .await
                    .map_err(api_error)?
                    .ok_or(TelegramError::MessageNotFound)?;
                peer.to_ref()
                    .await
                    .map_err(api_error)?
                    .ok_or(TelegramError::MessageNotFound)?
            }
            TelegramPeer::PrivateChannel(channel_id) => {
                let id = PeerId::channel(channel_id).ok_or(TelegramError::MessageNotFound)?;
                let mut dialogs = client.iter_dialogs();
                let mut found = None;
                while let Some(dialog) = dialogs.next().await.map_err(api_error)? {
                    let peer = dialog.peer();
                    if peer.id().kind() == PeerKind::Channel && peer.id() == id {
                        found = peer.to_ref().await.map_err(api_error)?;
                        break;
                    }
                }
                found.ok_or(TelegramError::MessageNotFound)?
            }
        };
        let message = client
            .get_messages_by_id(peer_ref, &[link.message_id])
            .await
            .map_err(api_error)?
            .into_iter()
            .next()
            .flatten()
            .ok_or(TelegramError::MessageNotFound)?;
        if matches!(
            &message.raw,
            grammers_client::tl::enums::Message::Message(raw) if raw.noforwards
        ) {
            return Err(TelegramError::ProtectedMedia);
        }
        let media = message.media().ok_or(TelegramError::NoAttachment)?;
        let temporary = match &media {
            Media::Photo(photo) => photo.raw.ttl_seconds.is_some(),
            Media::Document(document) => document.raw.ttl_seconds.is_some(),
            Media::Sticker(sticker) => sticker.document.raw.ttl_seconds.is_some(),
            _ => false,
        };
        if temporary {
            return Err(TelegramError::ProtectedMedia);
        }
        if matches!(
            media,
            Media::Contact(_)
                | Media::Poll(_)
                | Media::Geo(_)
                | Media::Dice(_)
                | Media::Venue(_)
                | Media::GeoLive(_)
                | Media::WebPage(_)
        ) {
            return Err(TelegramError::NoAttachment);
        }
        let raw_name = media_name(&media, link.message_id);
        let destination = destination.as_ref();
        tokio::fs::create_dir_all(destination).await?;
        let path = unique_path(destination, &raw_name).await?;
        let size = media.size().map(|n| n as u64);
        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .await?;
        let mut downloaded = 0_u64;
        let mut iter = client.iter_download(&media);
        let result = async {
            while let Some(chunk) = iter.next().await.map_err(api_error)? {
                file.write_all(&chunk).await?;
                downloaded = downloaded.saturating_add(chunk.len() as u64);
                progress(TelegramProgress { downloaded, size });
            }
            file.flush().await?;
            file.sync_all().await?;
            Ok::<(), TelegramError>(())
        }
        .await;
        if let Err(error) = result {
            drop(file);
            let _ = tokio::fs::remove_file(&path).await;
            return Err(error);
        }
        drop(file);
        let metadata = tokio::fs::metadata(&path).await?;
        Ok(TelegramDownload {
            file_name: path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("telegram-file")
                .to_owned(),
            path,
            size: metadata.len(),
            source_link: link_text.trim().to_owned(),
        })
    }
}

async fn resolve_media(
    client: &Client,
    link: &crate::TelegramLink,
) -> Result<Media, TelegramError> {
    let peer_ref = match &link.peer {
        TelegramPeer::Username(username) => {
            let peer = client
                .resolve_username(username)
                .await
                .map_err(api_error)?
                .ok_or(TelegramError::MessageNotFound)?;
            peer.to_ref()
                .await
                .map_err(api_error)?
                .ok_or(TelegramError::MessageNotFound)?
        }
        TelegramPeer::PrivateChannel(channel_id) => {
            let id = PeerId::channel(*channel_id).ok_or(TelegramError::MessageNotFound)?;
            let mut dialogs = client.iter_dialogs();
            let mut found = None;
            while let Some(dialog) = dialogs.next().await.map_err(api_error)? {
                let peer = dialog.peer();
                if peer.id().kind() == PeerKind::Channel && peer.id() == id {
                    found = peer.to_ref().await.map_err(api_error)?;
                    break;
                }
            }
            found.ok_or(TelegramError::MessageNotFound)?
        }
    };
    let message = client
        .get_messages_by_id(peer_ref, &[link.message_id])
        .await
        .map_err(api_error)?
        .into_iter()
        .next()
        .flatten()
        .ok_or(TelegramError::MessageNotFound)?;
    if matches!(
        &message.raw,
        grammers_client::tl::enums::Message::Message(raw) if raw.noforwards
    ) {
        return Err(TelegramError::ProtectedMedia);
    }
    let media = message.media().ok_or(TelegramError::NoAttachment)?;
    let temporary = match &media {
        Media::Photo(photo) => photo.raw.ttl_seconds.is_some(),
        Media::Document(document) => document.raw.ttl_seconds.is_some(),
        Media::Sticker(sticker) => sticker.document.raw.ttl_seconds.is_some(),
        _ => false,
    };
    if temporary {
        return Err(TelegramError::ProtectedMedia);
    }
    if matches!(
        media,
        Media::Contact(_)
            | Media::Poll(_)
            | Media::Geo(_)
            | Media::Dice(_)
            | Media::Venue(_)
            | Media::GeoLive(_)
            | Media::WebPage(_)
    ) {
        return Err(TelegramError::NoAttachment);
    }
    Ok(media)
}

async fn commit_partial(
    partial_path: &Path,
    destination: &Path,
    overwrite: bool,
) -> Result<(), TelegramError> {
    if !overwrite {
        tokio::fs::hard_link(partial_path, destination).await?;
        tokio::fs::remove_file(partial_path).await?;
        return Ok(());
    }
    if !tokio::fs::try_exists(destination).await? {
        tokio::fs::rename(partial_path, destination).await?;
        return Ok(());
    }

    let parent = destination.parent().unwrap_or_else(|| Path::new("."));
    let file_name = destination
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("download");
    let backup = (0..10_000_u32)
        .map(|index| parent.join(format!(".{file_name}.xr11-backup-{index}")))
        .find(|path| !path.exists())
        .ok_or_else(|| {
            TelegramError::Io(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "Could not reserve a temporary file for replacement",
            ))
        })?;
    tokio::fs::rename(destination, &backup).await?;
    match tokio::fs::rename(partial_path, destination).await {
        Ok(()) => {
            let _ = tokio::fs::remove_file(backup).await;
            Ok(())
        }
        Err(error) => {
            if let Err(restore_error) = tokio::fs::rename(&backup, destination).await {
                return Err(TelegramError::Io(std::io::Error::other(format!(
                    "replacement failed ({error}) and the original file could not be restored ({restore_error}); backup is at {}",
                    backup.display()
                ))));
            }
            Err(error.into())
        }
    }
}

fn api_error(error: impl std::fmt::Display) -> TelegramError {
    TelegramError::Api(error.to_string())
}

fn media_name(media: &Media, message_id: i32) -> String {
    let supplied = match media {
        Media::Document(document) => document.name(),
        Media::Sticker(sticker) => sticker.document.name(),
        _ => None,
    };
    if let Some(name) = supplied.filter(|name| !name.trim().is_empty()) {
        return sanitize_file_name(name, message_id);
    }
    match media {
        Media::Photo(_) => format!("telegram-{message_id}.jpg"),
        Media::Sticker(sticker) => mime_name(sticker.document.mime_type(), message_id),
        Media::Document(document) => mime_name(document.mime_type(), message_id),
        _ => format!("telegram-{message_id}.bin"),
    }
}

fn mime_name(mime: Option<&str>, message_id: i32) -> String {
    let extension = mime
        .and_then(|value| value.parse::<mime_guess::mime::Mime>().ok())
        .and_then(|mime| {
            mime_guess::get_mime_extensions(&mime)
                .and_then(|extensions| extensions.first().copied())
        })
        .unwrap_or("bin");
    format!("telegram-{message_id}.{extension}")
}

fn sanitize_file_name(value: &str, message_id: i32) -> String {
    let leaf = value.rsplit(['/', '\\']).next().unwrap_or_default();
    let filtered = leaf
        .chars()
        .filter(|ch| {
            !ch.is_control() && !matches!(ch, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*')
        })
        .collect::<String>();
    let trimmed = filtered.trim().trim_matches('.');
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return format!("telegram-{message_id}.bin");
    }
    let mut output = trimmed.chars().take(120).collect::<String>();
    if output.is_empty() {
        output = format!("telegram-{message_id}.bin");
    }
    let device_name = output
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    if matches!(
        device_name.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        output.insert(0, '_');
    }
    output
}

async fn unique_path(directory: &Path, name: &str) -> Result<PathBuf, std::io::Error> {
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() && !extension.is_empty() => {
            (stem, Some(extension))
        }
        _ => (name, None),
    };
    for index in 0..10_000_u32 {
        let candidate_name = if index == 0 {
            name.to_owned()
        } else if let Some(extension) = extension {
            format!("{stem} ({index}).{extension}")
        } else {
            format!("{name} ({index})")
        };
        let candidate = directory.join(candidate_name);
        if !tokio::fs::try_exists(&candidate).await? {
            return Ok(candidate);
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "Could not find an unused file name",
    ))
}
