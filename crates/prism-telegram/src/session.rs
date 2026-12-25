use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use grammers_session::types::{DcOption, PeerId, PeerInfo, UpdateState, UpdatesState};
use grammers_session::{Session, SessionData};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::AddrParseError;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAGIC: &[u8; 4] = b"XRTG";
const NONCE_LEN: usize = 12;

#[derive(Debug, thiserror::Error)]
pub enum SessionStoreError {
    #[error("Telegram session lock is unavailable")]
    Poisoned,
    #[error("Could not read or write the Telegram session")]
    Io(#[from] std::io::Error),
    #[error("Telegram session data is invalid or the local key changed")]
    InvalidData,
    #[error("Telegram session address is invalid")]
    Address(#[from] AddrParseError),
}

#[derive(Clone, Serialize, Deserialize)]
struct PersistedSession {
    home_dc: i32,
    dc_options: HashMap<i32, DcOption>,
    peer_infos: HashMap<PeerId, PeerInfo>,
    updates_state: UpdatesState,
}

impl From<SessionData> for PersistedSession {
    fn from(data: SessionData) -> Self {
        Self {
            home_dc: data.home_dc,
            dc_options: data.dc_options,
            peer_infos: data.peer_infos,
            updates_state: data.updates_state,
        }
    }
}

impl From<PersistedSession> for SessionData {
    fn from(data: PersistedSession) -> Self {
        Self {
            home_dc: data.home_dc,
            dc_options: data.dc_options,
            peer_infos: data.peer_infos,
            updates_state: data.updates_state,
        }
    }
}

/// Telegram authorization state encrypted with an OS-keychain-held key.
///
/// The key is passed in by the desktop shell and is never written beside this file. Each update
/// is atomically persisted so process termination cannot leave a half-written auth database.
pub struct EncryptedSession {
    path: PathBuf,
    cipher: ChaCha20Poly1305,
    data: Mutex<SessionData>,
}

impl EncryptedSession {
    pub fn open(path: impl AsRef<Path>, key: [u8; 32]) -> Result<Self, SessionStoreError> {
        let path = path.as_ref().to_path_buf();
        let cipher = ChaCha20Poly1305::new((&key).into());
        let data = if path.exists() {
            let bytes = fs::read(&path)?;
            decrypt(&cipher, &bytes)?.into()
        } else {
            SessionData::default()
        };
        Ok(Self {
            path,
            cipher,
            data: Mutex::new(data),
        })
    }

    pub fn erase(&self) -> Result<(), SessionStoreError> {
        let mut data = self.data.lock().map_err(|_| SessionStoreError::Poisoned)?;
        if self.path.exists() {
            fs::remove_file(&self.path)?;
        }
        *data = SessionData::default();
        Ok(())
    }

    fn persist(&self, data: &SessionData) -> Result<(), SessionStoreError> {
        let snapshot = PersistedSession {
            home_dc: data.home_dc,
            dc_options: data.dc_options.clone(),
            peer_infos: data.peer_infos.clone(),
            updates_state: data.updates_state.clone(),
        };
        let clear = serde_json::to_vec(&snapshot).map_err(|_| SessionStoreError::InvalidData)?;
        let mut nonce = [0_u8; NONCE_LEN];
        getrandom::fill(&mut nonce).map_err(|_| SessionStoreError::InvalidData)?;
        let encrypted = self
            .cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &clear,
                    aad: MAGIC,
                },
            )
            .map_err(|_| SessionStoreError::InvalidData)?;
        let parent = self.path.parent().ok_or(SessionStoreError::InvalidData)?;
        fs::create_dir_all(parent)?;
        let temp = self.path.with_extension("session.tmp");
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&temp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        file.write_all(MAGIC)?;
        file.write_all(&nonce)?;
        file.write_all(&encrypted)?;
        file.sync_all()?;
        fs::rename(temp, &self.path)?;
        Ok(())
    }
}

fn decrypt(cipher: &ChaCha20Poly1305, bytes: &[u8]) -> Result<PersistedSession, SessionStoreError> {
    if bytes.len() < MAGIC.len() + NONCE_LEN || &bytes[..MAGIC.len()] != MAGIC {
        return Err(SessionStoreError::InvalidData);
    }
    let nonce = Nonce::from_slice(&bytes[MAGIC.len()..MAGIC.len() + NONCE_LEN]);
    let encrypted = &bytes[MAGIC.len() + NONCE_LEN..];
    let clear = cipher
        .decrypt(
            nonce,
            Payload {
                msg: encrypted,
                aad: MAGIC,
            },
        )
        .map_err(|_| SessionStoreError::InvalidData)?;
    serde_json::from_slice(&clear).map_err(|_| SessionStoreError::InvalidData)
}

impl Session for EncryptedSession {
    type Error = SessionStoreError;

    fn home_dc_id(&self) -> Result<i32, Self::Error> {
        Ok(self
            .data
            .lock()
            .map_err(|_| SessionStoreError::Poisoned)?
            .home_dc)
    }

    fn set_home_dc_id(
        &self,
        dc_id: i32,
    ) -> grammers_session::BoxFuture<'_, Result<(), Self::Error>> {
        Box::pin(async move {
            let mut data = self.data.lock().map_err(|_| SessionStoreError::Poisoned)?;
            data.home_dc = dc_id;
            self.persist(&data)
        })
    }

    fn dc_option(&self, dc_id: i32) -> Result<Option<DcOption>, Self::Error> {
        Ok(self
            .data
            .lock()
            .map_err(|_| SessionStoreError::Poisoned)?
            .dc_options
            .get(&dc_id)
            .cloned())
    }

    fn set_dc_option(
        &self,
        dc_option: &DcOption,
    ) -> grammers_session::BoxFuture<'_, Result<(), Self::Error>> {
        let dc_option = dc_option.clone();
        Box::pin(async move {
            let mut data = self.data.lock().map_err(|_| SessionStoreError::Poisoned)?;
            data.dc_options.insert(dc_option.id, dc_option);
            self.persist(&data)
        })
    }

    fn peer(
        &self,
        peer: PeerId,
    ) -> grammers_session::BoxFuture<'_, Result<Option<PeerInfo>, Self::Error>> {
        Box::pin(async move {
            Ok(self
                .data
                .lock()
                .map_err(|_| SessionStoreError::Poisoned)?
                .peer_infos
                .get(&peer)
                .cloned())
        })
    }

    fn cache_peer(
        &self,
        peer: PeerInfo,
    ) -> grammers_session::BoxFuture<'_, Result<(), Self::Error>> {
        Box::pin(async move {
            let id = peer.id();
            let mut data = self.data.lock().map_err(|_| SessionStoreError::Poisoned)?;
            data.peer_infos.insert(id, peer);
            self.persist(&data)
        })
    }

    fn updates_state(&self) -> grammers_session::BoxFuture<'_, Result<UpdatesState, Self::Error>> {
        Box::pin(async move {
            Ok(self
                .data
                .lock()
                .map_err(|_| SessionStoreError::Poisoned)?
                .updates_state
                .clone())
        })
    }

    fn set_update_state(
        &self,
        update: UpdateState,
    ) -> grammers_session::BoxFuture<'_, Result<(), Self::Error>> {
        Box::pin(async move {
            let mut data = self.data.lock().map_err(|_| SessionStoreError::Poisoned)?;
            match update {
                UpdateState::All(state) => data.updates_state = state,
                UpdateState::Primary { pts, date, seq } => {
                    data.updates_state.pts = pts;
                    data.updates_state.date = date;
                    data.updates_state.seq = seq;
                }
                UpdateState::Secondary { qts } => data.updates_state.qts = qts,
                UpdateState::Channel { id, pts } => {
                    if let Some(existing) = data
                        .updates_state
                        .channels
                        .iter_mut()
                        .find(|channel| channel.id == id)
                    {
                        existing.pts = pts;
                    } else {
                        data.updates_state
                            .channels
                            .push(grammers_session::types::ChannelState { id, pts });
                    }
                }
            }
            self.persist(&data)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn session_is_encrypted_and_survives_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("telegram/session.bin");
        let key = [9_u8; 32];
        let session = EncryptedSession::open(&path, key).unwrap();
        session.set_home_dc_id(4).await.unwrap();
        let bytes = fs::read(&path).unwrap();
        assert_eq!(&bytes[..4], MAGIC);
        assert!(!bytes.windows(3).any(|w| w == b"149"));
        drop(session);
        let reopened = EncryptedSession::open(&path, key).unwrap();
        assert_eq!(reopened.home_dc_id().unwrap(), 4);
    }

    #[tokio::test]
    async fn wrong_key_does_not_open_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.bin");
        EncryptedSession::open(&path, [1; 32]).unwrap();
        drop(EncryptedSession::open(&path, [1; 32]).unwrap());
        // Persist data before validating the wrong key.
        let session = EncryptedSession::open(&path, [1; 32]).unwrap();
        session.set_home_dc_id(2).await.unwrap();
        drop(session);
        assert!(matches!(
            EncryptedSession::open(&path, [2; 32]),
            Err(SessionStoreError::InvalidData)
        ));
    }
}
