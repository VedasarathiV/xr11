//! `invoke` commands exposed to the UI. Thin wrappers over `prism_core::Core`.

use crate::windows;
use futures_util::StreamExt;
use prism_core::events::{BatchInfo, CaptureInfo, CaptureSource, VideoCapture};
use prism_core::grabber::GrabberConfig;
use prism_core::huggingface::{
    AddModel, Context as HfContext, Hit as HfHit, Present as HfPresent, Repo as HfRepo,
    RepoFile as HfRepoFile, RepoKind as HfRepoKind,
};
use prism_core::manager::{
    BatchDecision, Bootstrap, CaptureDecision, Core, ItemDetails, ItemPatch, NewItem, StartMode,
    VideoDecision,
};
use prism_core::model::*;
use prism_core::settings::Settings;
use prism_telegram::{TelegramConnector, TelegramStatus};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

pub(crate) type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

const TELEGRAM_KEYRING_SERVICE: &str = "xr11.telegram";

fn telegram_entry(user: &str) -> CmdResult<keyring::Entry> {
    keyring::Entry::new(TELEGRAM_KEYRING_SERVICE, user).map_err(err)
}

fn telegram_secret(user: &str) -> CmdResult<Option<String>> {
    match telegram_entry(user)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(err(error)),
    }
}

fn telegram_session_path(app: &AppHandle) -> CmdResult<PathBuf> {
    let directory = app.path().app_data_dir().map_err(err)?;
    std::fs::create_dir_all(&directory).map_err(err)?;
    Ok(directory.join("telegram-session.bin"))
}

fn telegram_session_key(app: &AppHandle) -> CmdResult<[u8; 32]> {
    let entry = telegram_entry("session-key")?;
    match entry.get_password() {
        Ok(encoded) => decode_telegram_key(&encoded),
        Err(keyring::Error::NoEntry) => {
            if telegram_session_path(app)?.exists() {
                return Err("The Telegram session key is missing from this system's credential store. Forget the Telegram account and connect again.".into());
            }
            let mut key = [0_u8; 32];
            getrandom::fill(&mut key).map_err(err)?;
            entry
                .set_password(&encode_telegram_key(&key))
                .map_err(err)?;
            Ok(key)
        }
        Err(error) => Err(err(error)),
    }
}

fn encode_telegram_key(key: &[u8; 32]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(64);
    for byte in key {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

fn decode_telegram_key(text: &str) -> CmdResult<[u8; 32]> {
    if text.len() != 64 {
        return Err("The Telegram session key stored by the system is invalid. Forget the Telegram account and connect again.".into());
    }
    let mut key = [0_u8; 32];
    for (index, pair) in text.as_bytes().as_chunks::<2>().0.iter().enumerate() {
        let high = (pair[0] as char).to_digit(16);
        let low = (pair[1] as char).to_digit(16);
        let (Some(high), Some(low)) = (high, low) else {
            return Err("The Telegram session key stored by the system is invalid. Forget the Telegram account and connect again.".into());
        };
        key[index] = ((high << 4) | low) as u8;
    }
    Ok(key)
}

pub(crate) async fn configure_telegram_from_keyring(
    app: &AppHandle,
    connector: &TelegramConnector,
) -> CmdResult<bool> {
    let Some(id) = telegram_secret("api-id")? else {
        return Ok(false);
    };
    let Some(hash) = telegram_secret("api-hash")? else {
        return Err(
            "Telegram API credentials are incomplete. Enter the API ID and hash again.".into(),
        );
    };
    let api_id = id
        .parse::<i32>()
        .map_err(|_| "The Telegram API ID stored on this device is invalid")?;
    let session_path = telegram_session_path(app)?;
    let session_key = telegram_session_key(app)?;
    connector
        .configure(api_id, hash, session_path, session_key)
        .await
        .map_err(err)?;
    Ok(true)
}

#[tauri::command]
pub async fn telegram_status(
    app: AppHandle,
    connector: State<'_, Arc<TelegramConnector>>,
) -> CmdResult<TelegramStatus> {
    let configured = configure_telegram_from_keyring(&app, &connector).await?;
    if !configured {
        return Ok(TelegramStatus {
            configured: false,
            authorized: false,
            account_name: None,
            account_phone: None,
        });
    }
    connector.status().await.map_err(err)
}

#[tauri::command]
pub async fn telegram_configure(
    app: AppHandle,
    connector: State<'_, Arc<TelegramConnector>>,
    api_id: i32,
    api_hash: String,
) -> CmdResult<TelegramStatus> {
    let api_hash = api_hash.trim().to_ascii_lowercase();
    if api_id <= 0 || api_hash.len() != 32 || !api_hash.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Enter the numeric Telegram API ID and the 32-character API hash from my.telegram.org/apps".into());
    }
    telegram_entry("api-hash")?
        .set_password(&api_hash)
        .map_err(err)?;
    telegram_entry("api-id")?
        .set_password(&api_id.to_string())
        .map_err(err)?;
    let session_path = telegram_session_path(&app)?;
    let session_key = telegram_session_key(&app)?;
    connector
        .configure(api_id, api_hash, session_path, session_key)
        .await
        .map_err(err)?;
    Ok(TelegramStatus {
        configured: true,
        authorized: false,
        account_name: None,
        account_phone: None,
    })
}

#[tauri::command]
pub async fn telegram_request_code(
    app: AppHandle,
    connector: State<'_, Arc<TelegramConnector>>,
    phone: String,
) -> CmdResult<()> {
    if !configure_telegram_from_keyring(&app, &connector).await? {
        return Err("Save your Telegram API ID and hash first".into());
    }
    connector.request_login_code(&phone).await.map_err(err)
}

#[tauri::command]
pub async fn telegram_sign_in_code(
    connector: State<'_, Arc<TelegramConnector>>,
    code: String,
) -> CmdResult<bool> {
    connector.sign_in_code(&code).await.map_err(err)
}

#[tauri::command]
pub async fn telegram_sign_in_password(
    connector: State<'_, Arc<TelegramConnector>>,
    password: String,
) -> CmdResult<()> {
    connector.sign_in_password(&password).await.map_err(err)
}

#[tauri::command]
pub async fn telegram_download_message(
    app: AppHandle,
    core: State<'_, Core>,
    connector: State<'_, Arc<TelegramConnector>>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    link: String,
) -> CmdResult<DownloadItem> {
    if !configure_telegram_from_keyring(&app, &connector).await? {
        return Err("Connect a Telegram account in Settings → Telegram first".into());
    }
    let attachment = connector.inspect_message(&link).await.map_err(err)?;
    let core = core.inner().clone();
    let item = core
        .add_telegram_item(
            attachment.source_link,
            attachment.file_name,
            attachment.size,
        )
        .map_err(err)?;
    jobs.start(item.clone(), core.clone(), connector.inner().clone(), app)
        .await?;
    core.item(&item.id)
        .ok_or_else(|| "Telegram download was not added".to_string())
}

#[tauri::command]
pub async fn telegram_sign_out(connector: State<'_, Arc<TelegramConnector>>) -> CmdResult<()> {
    connector.sign_out().await.map_err(err)
}

#[tauri::command]
pub async fn telegram_forget(
    app: AppHandle,
    connector: State<'_, Arc<TelegramConnector>>,
) -> CmdResult<()> {
    connector.clear().await.map_err(err)?;
    let path = telegram_session_path(&app)?;
    if path.exists() {
        std::fs::remove_file(path).map_err(err)?;
    }
    for name in ["api-id", "api-hash", "session-key"] {
        match telegram_entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(error) => return Err(err(error)),
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn bootstrap(core: State<'_, Core>) -> CmdResult<Bootstrap> {
    Ok(core.bootstrap())
}

#[tauri::command]
pub async fn update_settings(
    core: State<'_, Core>,
    app: AppHandle,
    patch: serde_json::Value,
) -> CmdResult<Settings> {
    let settings = core.update_settings(&patch).map_err(err)?;
    crate::apply_shell_settings(&app, &settings);
    Ok(settings)
}

#[tauri::command]
pub async fn toggle_speed_limiter(core: State<'_, Core>, app: AppHandle) -> CmdResult<bool> {
    let on = core.toggle_speed_limiter().map_err(err)?;
    crate::tray::refresh(&app);
    Ok(on)
}

#[tauri::command]
pub async fn host_profiles(
    core: State<'_, Core>,
) -> CmdResult<Vec<prism_core::manager::HostProfile>> {
    core.host_profiles().map_err(err)
}

#[tauri::command]
pub async fn forget_host_profile(core: State<'_, Core>, host: String) -> CmdResult<()> {
    core.forget_host_profile(&host).map_err(err)
}

// ----- adding downloads ---------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddUrlArgs {
    url: String,
    referer: Option<String>,
    username: Option<String>,
    password: Option<String>,
    /// Bearer token (Kaggle, ModelScope, private GitHub files): sent as `Authorization`.
    token: Option<String>,
    /// `Cookie` header value pasted from the browser (private downloads).
    cookies: Option<String>,
    file_name: Option<String>,
    category: Option<String>,
    save_dir: Option<PathBuf>,
}

/// Open the "Download File" dialog for a URL typed or pasted by the user.
#[tauri::command]
pub async fn add_url(core: State<'_, Core>, args: AddUrlArgs) -> CmdResult<CaptureInfo> {
    let url = args.url.trim().to_string();
    if url.is_empty() {
        return Err("Enter an address".into());
    }
    if !(url.contains("://") || url.starts_with("magnet:")) {
        return Err("The address must start with http://, https://, ftp:// or magnet:".into());
    }
    let mut headers = Vec::new();
    if let Some(token) = args.token.filter(|t| !t.trim().is_empty()) {
        headers.push((
            "Authorization".to_string(),
            format!("Bearer {}", token.trim()),
        ));
    }
    let n = NewItem {
        url,
        referer: args.referer,
        username: args.username.filter(|u| !u.is_empty()),
        password: args.password,
        cookies: args.cookies.filter(|c| !c.trim().is_empty()),
        headers,
        file_name: args.file_name.filter(|f| !f.is_empty()),
        category: args.category,
        save_dir: args.save_dir,
        ..Default::default()
    };
    Ok(core.capture(n, CaptureSource::Manual))
}

#[tauri::command]
pub async fn get_capture(core: State<'_, Core>, id: String) -> CmdResult<Option<CaptureInfo>> {
    Ok(core.pending_capture(&id))
}

#[tauri::command]
pub async fn confirm_capture(
    core: State<'_, Core>,
    decision: CaptureDecision,
) -> CmdResult<DownloadItem> {
    core.confirm_capture(decision).map_err(err)
}

#[tauri::command]
pub async fn cancel_capture(core: State<'_, Core>, id: String) -> CmdResult<()> {
    core.cancel_capture(&id);
    Ok(())
}

#[tauri::command]
pub async fn reprobe_capture(
    core: State<'_, Core>,
    id: String,
    username: Option<String>,
    password: Option<String>,
) -> CmdResult<()> {
    core.reprobe_capture(&id, username, password);
    Ok(())
}

#[tauri::command]
pub async fn batch_from_pattern(core: State<'_, Core>, pattern: String) -> CmdResult<BatchInfo> {
    core.batch_from_pattern(&pattern).map_err(err)
}

fn batch_entries(text: &str) -> Vec<prism_core::events::BatchEntry> {
    text.split_whitespace()
        .filter(|t| t.contains("://") || t.starts_with("magnet:"))
        .map(|u| prism_core::events::BatchEntry {
            url: u.to_string(),
            ..Default::default()
        })
        .collect()
}

fn read_url_list(path: &str) -> CmdResult<(String, Vec<prism_core::events::BatchEntry>)> {
    let source = std::path::Path::new(path);
    let supported = source
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "txt" | "text" | "list" | "urls"
            )
        })
        .unwrap_or(false);
    if !supported {
        return Err(format!("Unsupported URL list file: {path}"));
    }
    const MAX_URL_LIST_BYTES: u64 = 8 * 1024 * 1024;
    let metadata = std::fs::metadata(source).map_err(|e| format!("Could not read {path}: {e}"))?;
    if metadata.len() > MAX_URL_LIST_BYTES {
        return Err(format!(
            "URL list is larger than {} MiB",
            MAX_URL_LIST_BYTES / (1024 * 1024)
        ));
    }
    let text =
        std::fs::read_to_string(source).map_err(|e| format!("Could not read {path}: {e}"))?;
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Links from file".into());
    Ok((name, batch_entries(&text)))
}

/// Batch from pasted text / a text file: every URL found becomes an entry.
#[tauri::command]
pub async fn batch_from_text(core: State<'_, Core>, text: String) -> CmdResult<BatchInfo> {
    let entries = batch_entries(&text);
    if entries.is_empty() {
        return Err("No addresses found".into());
    }
    Ok(core.open_batch("Links from text".into(), None, entries))
}

/// Batch from a text file's path (the dialog's file picker): same as pasted text.
#[tauri::command]
pub async fn batch_from_file(core: State<'_, Core>, path: String) -> CmdResult<BatchInfo> {
    let (name, entries) = read_url_list(&path)?;
    if entries.is_empty() {
        return Err("No addresses found".into());
    }
    Ok(core.open_batch(format!("Links from {name}"), None, entries))
}

/// Combine one or more dropped URL-list files into a single review batch.
#[tauri::command]
pub async fn batch_from_files(core: State<'_, Core>, paths: Vec<String>) -> CmdResult<BatchInfo> {
    let mut seen = std::collections::HashSet::new();
    let mut names = Vec::new();
    let mut entries = Vec::new();
    for path in paths.into_iter().filter(|path| seen.insert(path.clone())) {
        let (name, mut found) = read_url_list(&path)?;
        names.push(name);
        entries.append(&mut found);
    }
    if entries.is_empty() {
        return Err("No addresses found".into());
    }
    let title = if names.len() == 1 {
        format!("Links from {}", names[0])
    } else {
        format!("Links from {} files", names.len())
    };
    Ok(core.open_batch(title, None, entries))
}

#[tauri::command]
pub async fn get_batch(core: State<'_, Core>, id: String) -> CmdResult<Option<BatchInfo>> {
    Ok(core.pending_batch(&id))
}

#[tauri::command]
pub async fn confirm_batch(core: State<'_, Core>, decision: BatchDecision) -> CmdResult<usize> {
    core.confirm_batch(decision).map(|v| v.len()).map_err(err)
}

#[tauri::command]
pub async fn cancel_batch(core: State<'_, Core>, id: String) -> CmdResult<()> {
    core.cancel_batch(&id);
    Ok(())
}

#[tauri::command]
pub async fn get_video(core: State<'_, Core>, id: String) -> CmdResult<Option<VideoCapture>> {
    Ok(core.pending_video(&id))
}

/// Open the video quality picker for a page URL typed by the user.
#[tauri::command]
pub async fn open_video_url(core: State<'_, Core>, url: String) -> CmdResult<VideoCapture> {
    Ok(core.open_video(url, None, Vec::new(), None))
}

#[tauri::command]
pub async fn probe_video(core: State<'_, Core>, url: String) -> CmdResult<serde_json::Value> {
    // The browser tab's session when the window came from its in-page button.
    core.probe_video_for_window(&url)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn confirm_video(core: State<'_, Core>, decision: VideoDecision) -> CmdResult<usize> {
    core.confirm_video(decision).map(|v| v.len()).map_err(err)
}

#[tauri::command]
pub async fn cancel_video(core: State<'_, Core>, id: String) -> CmdResult<()> {
    core.cancel_video(&id);
    Ok(())
}

#[tauri::command]
pub async fn probe_gallery(
    core: State<'_, Core>,
    url: String,
) -> CmdResult<prism_core::manager::GalleryPreview> {
    core.probe_gallery(&url).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn confirm_gallery(
    core: State<'_, Core>,
    decision: prism_core::manager::GalleryDecision,
) -> CmdResult<usize> {
    core.confirm_gallery(decision)
        .map(|items| items.len())
        .map_err(err)
}

#[tauri::command]
pub async fn refresh_gallery_item(core: State<'_, Core>, id: String) -> CmdResult<DownloadItem> {
    core.refresh_gallery_item(&id)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamArgs {
    stream: prism_core::events::SniffedStream,
    page_url: Option<String>,
    title: Option<String>,
}

#[tauri::command]
pub async fn add_stream(core: State<'_, Core>, args: StreamArgs) -> CmdResult<DownloadItem> {
    core.add_stream(args.stream, args.page_url, args.title, StartMode::Now)
        .map_err(err)
}

#[tauri::command]
pub async fn inspect_torrent(
    core: State<'_, Core>,
    source: prism_torrent::TorrentSource,
) -> CmdResult<prism_torrent::TorrentMeta> {
    core.inspect_torrent(source)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn read_torrent_file(path: PathBuf) -> CmdResult<prism_torrent::TorrentSource> {
    let bytes = tokio::fs::read(&path).await.map_err(err)?;
    Ok(prism_torrent::TorrentSource::File(bytes))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddTorrentArgs {
    source: prism_torrent::TorrentSource,
    name: String,
    size: Option<u64>,
    only_files: Option<Vec<usize>>,
    save_dir: Option<PathBuf>,
    category: Option<String>,
    mode: Option<StartMode>,
}

#[tauri::command]
pub async fn add_torrent(core: State<'_, Core>, args: AddTorrentArgs) -> CmdResult<DownloadItem> {
    core.add_torrent(
        args.source,
        args.name,
        args.size,
        args.only_files,
        args.save_dir,
        args.category,
        args.mode.unwrap_or_default(),
    )
    .map_err(err)
}

// ----- "What's inside" a ZIP in the Download File window -------------------------------------

/// The files in the ZIP a Download File window is about to download. Errors are codes the
/// window explains (`zip:noRanges`, `zip:notZip`, `zip:protected`, …).
#[tauri::command]
pub async fn zip_contents(
    core: State<'_, Core>,
    id: String,
) -> CmdResult<Vec<prism_core::manager::ZipFile>> {
    core.zip_contents(&id).await.map_err(err)
}

/// Downloads one file of that ZIP into `dir`; returns where it was saved.
#[tauri::command]
pub async fn extract_zip_file(
    core: State<'_, Core>,
    id: String,
    index: u32,
    dir: PathBuf,
) -> CmdResult<PathBuf> {
    core.extract_zip_file(&id, index, &dir).await.map_err(err)
}

#[tauri::command]
pub async fn cancel_zip_file(core: State<'_, Core>, id: String, index: u32) -> CmdResult<()> {
    core.cancel_zip_file(&id, index);
    Ok(())
}

// ----- Hugging Face models -----------------------------------------------------------------

const OLLAMA_LOCAL_API: &str = "http://127.0.0.1:11434";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    available: bool,
    models: Vec<String>,
}

#[derive(Deserialize)]
struct OllamaTagsResponse {
    #[serde(default)]
    models: Vec<OllamaTagModel>,
}

#[derive(Deserialize)]
struct OllamaTagModel {
    name: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OllamaProgress {
    model: String,
    status: String,
    completed: Option<u64>,
    total: Option<u64>,
}

fn valid_ollama_model_name(model: &str) -> bool {
    let name = model.trim();
    !name.is_empty()
        && name.len() <= 128
        && !name.contains("..")
        && !name.ends_with('/')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'/' | b'-'))
        && name.as_bytes()[0].is_ascii_alphanumeric()
}

#[tauri::command]
pub async fn ollama_status() -> OllamaStatus {
    let client = match reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(2))
        .timeout(std::time::Duration::from_secs(4))
        .build()
    {
        Ok(client) => client,
        Err(_) => {
            return OllamaStatus {
                available: false,
                models: Vec::new(),
            };
        }
    };
    let Ok(response) = client
        .get(format!("{OLLAMA_LOCAL_API}/api/tags"))
        .send()
        .await
    else {
        return OllamaStatus {
            available: false,
            models: Vec::new(),
        };
    };
    if !response.status().is_success() {
        return OllamaStatus {
            available: false,
            models: Vec::new(),
        };
    }
    match response.json::<OllamaTagsResponse>().await {
        Ok(body) => OllamaStatus {
            available: true,
            models: body.models.into_iter().map(|item| item.name).collect(),
        },
        Err(_) => OllamaStatus {
            available: false,
            models: Vec::new(),
        },
    }
}

#[tauri::command]
pub async fn ollama_pull(app: AppHandle, model: String) -> CmdResult<()> {
    let model = model.trim();
    if !valid_ollama_model_name(model) {
        return Err("Enter an Ollama model name such as qwen3:8b or llama3.2:latest".into());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(3))
        .timeout(std::time::Duration::from_secs(7 * 24 * 60 * 60))
        .build()
        .map_err(err)?;
    let response = client
        .post(format!("{OLLAMA_LOCAL_API}/api/pull"))
        .json(&serde_json::json!({ "model": model, "stream": true }))
        .send()
        .await
        .map_err(|_| "Could not reach Ollama on this device. Start the Ollama app or service, then try again.".to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        let detail: String = detail.chars().take(240).collect();
        return Err(if detail.is_empty() {
            format!("Ollama returned {status} while starting the model download.")
        } else {
            format!("Ollama returned {status}: {detail}")
        });
    }

    let mut stream = response.bytes_stream();
    let mut pending = Vec::new();
    let mut saw_success = false;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| {
            "Ollama interrupted the model download. Check Ollama and try again.".to_string()
        })?;
        pending.extend_from_slice(&chunk);
        while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
            let line = pending.drain(..=end).collect::<Vec<_>>();
            if let Some(progress) = parse_ollama_progress(model, &line)? {
                saw_success |= progress.status == "success";
                let _ = app.emit("ollama-progress", progress);
            }
        }
        if pending.len() > 1024 * 1024 {
            return Err("Ollama sent an unexpectedly large progress message.".into());
        }
    }
    if !pending.is_empty()
        && let Some(progress) = parse_ollama_progress(model, &pending)?
    {
        saw_success |= progress.status == "success";
        let _ = app.emit("ollama-progress", progress);
    }
    if !saw_success {
        return Err("Ollama closed the pull before confirming the model was ready. Check Ollama’s model list and try again.".into());
    }
    Ok(())
}

fn parse_ollama_progress(model: &str, line: &[u8]) -> CmdResult<Option<OllamaProgress>> {
    if line.iter().all(u8::is_ascii_whitespace) {
        return Ok(None);
    }
    let value: serde_json::Value = serde_json::from_slice(line)
        .map_err(|_| "Ollama sent an invalid model-download progress message.".to_string())?;
    if let Some(error) = value.get("error").and_then(serde_json::Value::as_str) {
        let detail: String = error.chars().take(240).collect();
        return Err(format!("Ollama could not pull this model: {detail}"));
    }
    Ok(Some(OllamaProgress {
        model: model.to_string(),
        status: value
            .get("status")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("Downloading")
            .to_string(),
        completed: value.get("completed").and_then(serde_json::Value::as_u64),
        total: value.get("total").and_then(serde_json::Value::as_u64),
    }))
}

#[tauri::command]
pub fn hf_context(core: State<'_, Core>) -> HfContext {
    core.hf_context()
}

#[tauri::command]
pub async fn hf_search(core: State<'_, Core>, query: String) -> CmdResult<Vec<HfHit>> {
    core.hf_search(&query).await.map_err(err)
}

#[tauri::command]
pub async fn hf_repo(core: State<'_, Core>, input: String) -> CmdResult<HfRepo> {
    core.hf_repo(&input).await.map_err(err)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HfPresentArgs {
    kind: HfRepoKind,
    id: String,
    sha: String,
    folder: PathBuf,
    files: Vec<HfRepoFile>,
}

#[tauri::command]
pub fn hf_present(core: State<'_, Core>, args: HfPresentArgs) -> HfPresent {
    core.hf_present(args.kind, &args.id, &args.sha, &args.folder, &args.files)
}

#[tauri::command]
pub fn hf_add(core: State<'_, Core>, args: AddModel) -> CmdResult<usize> {
    core.hf_add(args).map_err(err)
}

/// Whether the OS puts a material (Mica / vibrancy) behind the window (see main.rs).
#[tauri::command]
pub fn native_material() -> bool {
    crate::native_material_supported()
}

/// Open a file (a Tools result). A file that's gone is an error, not a new folder.
#[tauri::command]
pub async fn open_file(app: AppHandle, path: PathBuf) -> CmdResult<()> {
    if !path.is_file() {
        return Err("The file isn’t there any more".into());
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(err)
}

/// Expose a completed downloaded image to the webview's asset protocol for local previews.
#[tauri::command]
pub async fn media_preview_path(
    core: State<'_, Core>,
    app: AppHandle,
    id: String,
) -> CmdResult<String> {
    let item = core
        .item(&id)
        .ok_or_else(|| "Media item not found".to_string())?;
    if item.trashed
        || item.status != prism_core::model::Status::Completed
        || item.category != "images"
    {
        return Err("This item has no local image preview".into());
    }
    let name = Path::new(&item.file_name);
    if !matches!(
        name.components().collect::<Vec<_>>().as_slice(),
        [Component::Normal(_)]
    ) {
        return Err("This item has an invalid file name".into());
    }
    let path = item.path();
    let canonical_dir = item.save_dir.canonicalize().map_err(err)?;
    let canonical_path = path.canonicalize().map_err(err)?;
    if canonical_path.parent() != Some(canonical_dir.as_path()) {
        return Err("The image is outside its download folder".into());
    }
    let extension = canonical_path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if !matches!(
        extension.as_str(),
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "avif" | "bmp" | "tif" | "tiff" | "heic"
    ) {
        return Err("This file type cannot be shown as an image preview".into());
    }
    if !canonical_path.is_file() {
        return Err("The downloaded image is no longer available".into());
    }
    app.asset_protocol_scope()
        .allow_file(&canonical_path)
        .map_err(err)?;
    Ok(canonical_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn open_external_url(app: AppHandle, url: String) -> CmdResult<()> {
    let parsed = url::Url::parse(&url).map_err(err)?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only web links can be opened outside xr11".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(err)
}

/// Show a file in its folder (or the folder, if the file is gone).
#[tauri::command]
pub async fn reveal_path(app: AppHandle, path: PathBuf) -> CmdResult<()> {
    if path.exists() {
        return app.opener().reveal_item_in_dir(&path).map_err(err);
    }
    let dir = path
        .parent()
        .filter(|d| d.is_dir())
        .ok_or("The folder isn’t there any more")?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(err)
}

// ----- item control -----------------------------------------------------------------------

#[tauri::command]
pub async fn start_items(
    app: AppHandle,
    core: State<'_, Core>,
    connector: State<'_, Arc<TelegramConnector>>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    ids: Vec<String>,
) -> CmdResult<()> {
    let core = core.inner().clone();
    let mut normal = Vec::new();
    for id in ids {
        let Some(item) = core.item(&id) else { continue };
        if item.kind == prism_core::model::ItemKind::Telegram {
            if !configure_telegram_from_keyring(&app, &connector).await? {
                return Err("Connect a Telegram account in Settings → Telegram first".into());
            }
            jobs.start(item, core.clone(), connector.inner().clone(), app.clone())
                .await?;
        } else {
            normal.push(id);
        }
    }
    core.start_items(&normal);
    Ok(())
}

#[tauri::command]
pub async fn pause_items(
    core: State<'_, Core>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    ids: Vec<String>,
) -> CmdResult<()> {
    let core = core.inner().clone();
    let mut normal = Vec::new();
    for id in ids {
        let Some(item) = core.item(&id) else { continue };
        if item.kind == prism_core::model::ItemKind::Telegram {
            if jobs.pause(&id).await {
                core.update_telegram_progress(
                    &id,
                    prism_core::model::Status::Paused,
                    item.downloaded,
                    item.size,
                    0,
                    None,
                )
                .map_err(err)?;
            }
        } else {
            normal.push(id);
        }
    }
    core.pause_items(&normal);
    Ok(())
}

#[tauri::command]
pub async fn pause_all(
    core: State<'_, Core>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
) -> CmdResult<()> {
    let core = core.inner().clone();
    let telegram: Vec<_> = core
        .bootstrap()
        .items
        .into_iter()
        .filter(|item| {
            item.kind == prism_core::model::ItemKind::Telegram && item.status.is_active()
        })
        .collect();
    core.pause_all();
    for item in telegram {
        if jobs.pause(&item.id).await {
            core.update_telegram_progress(
                &item.id,
                prism_core::model::Status::Paused,
                item.downloaded,
                item.size,
                0,
                None,
            )
            .map_err(err)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn resume_all(
    app: AppHandle,
    core: State<'_, Core>,
    connector: State<'_, Arc<TelegramConnector>>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
) -> CmdResult<()> {
    let core = core.inner().clone();
    let candidates: Vec<_> = core
        .bootstrap()
        .items
        .into_iter()
        .filter(|item| {
            !item.trashed
                && matches!(
                    item.status,
                    prism_core::model::Status::Paused
                        | prism_core::model::Status::Failed
                        | prism_core::model::Status::Idle
                )
        })
        .collect();
    let mut normal = Vec::new();
    for item in candidates {
        if item.kind == prism_core::model::ItemKind::Telegram {
            if !configure_telegram_from_keyring(&app, &connector).await? {
                return Err("Connect a Telegram account in Settings → Telegram first".into());
            }
            jobs.start(item, core.clone(), connector.inner().clone(), app.clone())
                .await?;
        } else {
            normal.push(item.id);
        }
    }
    core.start_items(&normal);
    Ok(())
}

#[tauri::command]
pub async fn delete_items(
    core: State<'_, Core>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    ids: Vec<String>,
    delete_files: bool,
    permanent: bool,
) -> CmdResult<()> {
    for id in &ids {
        if let Some(item) = core.item(id)
            && item.kind == prism_core::model::ItemKind::Telegram
        {
            jobs.cancel(&item).await;
        }
    }
    core.delete_items(&ids, delete_files, permanent)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn restore_items(core: State<'_, Core>, ids: Vec<String>) -> CmdResult<()> {
    core.restore_items(&ids);
    Ok(())
}

#[tauri::command]
pub async fn empty_trash(core: State<'_, Core>) -> CmdResult<()> {
    core.empty_trash().await.map_err(err)
}

#[tauri::command]
pub async fn remove_completed(core: State<'_, Core>) -> CmdResult<()> {
    core.remove_completed().await.map_err(err)
}

#[tauri::command]
pub async fn redownload(core: State<'_, Core>, id: String) -> CmdResult<()> {
    core.redownload(&id).map_err(err)
}

#[tauri::command]
pub async fn update_item(
    core: State<'_, Core>,
    id: String,
    patch: ItemPatch,
) -> CmdResult<DownloadItem> {
    core.update_item(&id, patch).map_err(err)
}

#[tauri::command]
pub async fn item_details(core: State<'_, Core>, id: String) -> CmdResult<Option<ItemDetails>> {
    Ok(core.item_details(&id))
}

#[tauri::command]
pub async fn open_item(core: State<'_, Core>, app: AppHandle, id: String) -> CmdResult<()> {
    let item = core.item(&id).ok_or("unknown item")?;
    app.opener()
        .open_path(item.path().to_string_lossy(), None::<&str>)
        .map_err(err)
}

#[tauri::command]
pub async fn reveal_item(core: State<'_, Core>, app: AppHandle, id: String) -> CmdResult<()> {
    let item = core.item(&id).ok_or("unknown item")?;
    let path = item.path();
    if path.exists() {
        return app.opener().reveal_item_in_dir(&path).map_err(err);
    }
    // Never resurrect a deleted folder with create_dir_all: open the folder only if it
    // is still there, else say so.
    if item.save_dir.is_dir() {
        return app
            .opener()
            .open_path(item.save_dir.to_string_lossy(), None::<&str>)
            .map_err(err);
    }
    Err("The folder isn’t there any more".into())
}

#[tauri::command]
pub async fn open_path(app: AppHandle, path: PathBuf) -> CmdResult<()> {
    if !path.exists() {
        return Err("The folder isn’t there any more".into());
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(err)
}

// ----- queues & categories ----------------------------------------------------------------

#[tauri::command]
pub async fn assign_to_queue(
    core: State<'_, Core>,
    app: AppHandle,
    connector: State<'_, Arc<TelegramConnector>>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    ids: Vec<String>,
    queue_id: Option<String>,
) -> CmdResult<()> {
    core.assign_to_queue(&ids, queue_id);
    jobs.admit_queued(core.inner().clone(), connector.inner().clone(), app)
        .await;
    Ok(())
}

#[tauri::command]
pub async fn move_in_queue(core: State<'_, Core>, ids: Vec<String>, delta: i64) -> CmdResult<()> {
    core.move_in_queue(&ids, delta);
    Ok(())
}

#[tauri::command]
pub async fn upsert_queue(
    core: State<'_, Core>,
    app: AppHandle,
    queue: Queue,
) -> CmdResult<Vec<Queue>> {
    let r = core.upsert_queue(queue).map_err(err);
    core.arm_wake_timers();
    let _ = app;
    r
}

#[tauri::command]
pub async fn delete_queue(core: State<'_, Core>, id: String) -> CmdResult<Vec<Queue>> {
    core.delete_queue(&id).map_err(err)
}

#[tauri::command]
pub async fn start_queue(
    core: State<'_, Core>,
    app: AppHandle,
    connector: State<'_, Arc<TelegramConnector>>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    id: String,
) -> CmdResult<()> {
    core.start_queue(&id);
    jobs.admit_queued(core.inner().clone(), connector.inner().clone(), app)
        .await;
    Ok(())
}

#[tauri::command]
pub async fn stop_queue(
    core: State<'_, Core>,
    jobs: State<'_, crate::telegram_jobs::TelegramJobs>,
    id: String,
) -> CmdResult<()> {
    for item in core.bootstrap().items.iter().filter(|item| {
        item.kind == ItemKind::Telegram
            && item.queue_id.as_deref() == Some(id.as_str())
            && item.status.is_active()
    }) {
        let _ = jobs.pause(&item.id).await;
    }
    core.stop_queue(&id);
    Ok(())
}

#[tauri::command]
pub async fn next_schedule_runs(core: State<'_, Core>) -> CmdResult<Vec<(String, Option<String>)>> {
    Ok(core.next_schedule_runs())
}

#[tauri::command]
pub async fn cancel_post_action(core: State<'_, Core>) -> CmdResult<()> {
    core.cancel_post_action();
    Ok(())
}

#[tauri::command]
pub async fn upsert_category(
    core: State<'_, Core>,
    category: Category,
) -> CmdResult<Vec<Category>> {
    core.upsert_category(category).map_err(err)
}

#[tauri::command]
pub async fn delete_category(core: State<'_, Core>, id: String) -> CmdResult<Vec<Category>> {
    core.delete_category(&id).map_err(err)
}

// ----- grabber ------------------------------------------------------------------------------

#[tauri::command]
pub async fn grabber_projects(core: State<'_, Core>) -> CmdResult<Vec<GrabberProject>> {
    Ok(core.grabber_projects())
}

#[tauri::command]
pub async fn start_grabber(
    core: State<'_, Core>,
    project_id: Option<String>,
    name: String,
    config: GrabberConfig,
) -> CmdResult<GrabberProject> {
    core.start_grabber(project_id, name, config).map_err(err)
}

#[tauri::command]
pub async fn stop_grabber(core: State<'_, Core>, project_id: String) -> CmdResult<()> {
    core.stop_grabber(&project_id);
    Ok(())
}

#[tauri::command]
pub async fn delete_grabber_project(core: State<'_, Core>, project_id: String) -> CmdResult<()> {
    core.delete_grabber_project(&project_id).map_err(err)
}

#[tauri::command]
pub async fn download_grabbed(
    core: State<'_, Core>,
    project_id: String,
    urls: Vec<String>,
    save_dir: Option<PathBuf>,
    keep_structure: bool,
    mode: Option<StartMode>,
) -> CmdResult<usize> {
    core.download_grabbed(
        &project_id,
        &urls,
        save_dir,
        keep_structure,
        mode.unwrap_or(StartMode::Now),
    )
    .map(|v| v.len())
    .map_err(err)
}

// ----- import / export ----------------------------------------------------------------------

#[tauri::command]
pub async fn export_list(core: State<'_, Core>, path: PathBuf) -> CmdResult<()> {
    std::fs::write(path, core.export_list().map_err(err)?).map_err(err)
}

#[tauri::command]
pub async fn import_list(core: State<'_, Core>, path: PathBuf) -> CmdResult<usize> {
    let text = std::fs::read_to_string(path).map_err(err)?;
    core.import_list(&text).map_err(err)
}

#[tauri::command]
pub async fn export_settings(core: State<'_, Core>, path: PathBuf) -> CmdResult<()> {
    std::fs::write(path, core.export_settings().map_err(err)?).map_err(err)
}

#[tauri::command]
pub async fn import_settings(
    core: State<'_, Core>,
    app: AppHandle,
    path: PathBuf,
) -> CmdResult<Settings> {
    let text = std::fs::read_to_string(path).map_err(err)?;
    let s = core.import_settings(&text).map_err(err)?;
    crate::apply_shell_settings(&app, &s);
    Ok(s)
}

#[tauri::command]
pub async fn export_diagnostics(core: State<'_, Core>, path: PathBuf) -> CmdResult<()> {
    core.export_diagnostics(&path).map_err(err)
}

// ----- tools & integration -----------------------------------------------------------------

#[tauri::command]
pub async fn tool_status(core: State<'_, Core>) -> CmdResult<serde_json::Value> {
    Ok(core.tool_status().await)
}

#[tauri::command]
pub async fn ensure_tools(core: State<'_, Core>) -> CmdResult<serde_json::Value> {
    core.ensure_tools().await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn update_ytdlp(core: State<'_, Core>) -> CmdResult<serde_json::Value> {
    core.update_ytdlp().await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn integration_status(core: State<'_, Core>) -> CmdResult<serde_json::Value> {
    Ok(with_extension_state(crate::integration::status(), &core))
}

#[tauri::command]
pub async fn repair_integration(core: State<'_, Core>) -> CmdResult<serde_json::Value> {
    crate::integration::register()
        .map(|s| with_extension_state(s, &core))
        .map_err(err)
}

fn with_extension_state(mut status: serde_json::Value, core: &Core) -> serde_json::Value {
    let seen = core.extension_last_seen();
    status["lastSeen"] = serde_json::json!(seen);
    // The extension says hello on browser start and every few minutes while active.
    status["extensionConnected"] =
        serde_json::json!(seen.is_some_and(|t| now_ms() - t < 10 * 60 * 1000));
    // The browser keeps running an unpacked extension's old files until it is reloaded.
    status["extensionVersion"] = serde_json::json!(core.extension_version());
    status["extensionInstallType"] = serde_json::json!(core.extension_install_type());
    status["extensionOutdated"] = serde_json::json!(core.extension_outdated());
    status["appVersion"] = serde_json::json!(prism_core::APP_VERSION);
    status
}

#[tauri::command]
pub async fn extension_dir(app: AppHandle) -> CmdResult<Option<PathBuf>> {
    Ok(crate::integration::extension_dir(&app))
}

#[tauri::command]
pub async fn extension_folder(app: AppHandle, firefox: bool) -> CmdResult<Option<PathBuf>> {
    Ok(crate::integration::extension_folder(&app, firefox))
}

#[tauri::command]
pub async fn open_browser(browser: String) -> CmdResult<()> {
    crate::integration::open_browser(&browser)
}

/// Opens xr11's Chrome Web Store page in `browser`, or in the default browser when that one
/// can't be started.
/// Linux and macOS: play sounds through the OS audio player, including the macOS Glass alert.
#[tauri::command]
pub async fn play_sound(
    core: State<'_, Core>,
    kind: String,
    complete_sound: Option<String>,
) -> CmdResult<()> {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        let s = core.settings().sounds;
        let complete = complete_sound.unwrap_or(s.complete_sound);
        crate::sound::play(&kind, &complete, s.volume);
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let _ = (core, kind, complete_sound);
    Ok(())
}

#[tauri::command]
pub async fn open_extension_store(app: AppHandle, browser: String) -> CmdResult<()> {
    if crate::integration::open_extension_store(&browser).is_ok() {
        return Ok(());
    }
    app.opener()
        .open_url(crate::integration::store_url(&browser), None::<&str>)
        .map_err(err)
}

// ----- shell / windows ---------------------------------------------------------------------

#[tauri::command]
pub async fn open_details(app: AppHandle, id: String) -> CmdResult<()> {
    windows::open_details(&app, &id).map_err(err)
}

#[tauri::command]
pub async fn open_window(app: AppHandle, kind: String, id: Option<String>) -> CmdResult<()> {
    windows::open(&app, &kind, id.as_deref()).map_err(err)
}

#[tauri::command]
pub async fn toggle_mini(app: AppHandle) -> CmdResult<bool> {
    windows::toggle_mini(&app).map_err(err)
}

#[tauri::command]
pub async fn toggle_dropzone(app: AppHandle) -> CmdResult<bool> {
    windows::toggle_dropzone(&app).map_err(err)
}

#[tauri::command]
pub async fn main_window_starts_visible(core: State<'_, Core>) -> CmdResult<bool> {
    // The main window is created hidden and the UI shows it after its first paint, unless
    // xr11 started in the background (autostart) or "Start minimized" is on: then it stays
    // in the tray until the user opens it. A main window created again (after it was closed in
    // the tray, see windows::release_main_later) is one the user asked for.
    use std::sync::atomic::Ordering;
    let background = crate::STARTED_IN_BACKGROUND.load(Ordering::Relaxed);
    Ok(crate::windows::MAIN_WANTED.load(Ordering::SeqCst)
        || (!background && !core.settings().general.start_minimized))
}

/// Identifies this run of xr11, so a main window created again after a while in the tray can
/// keep choices that last until xr11 quits (an update postponed with "Later").
#[tauri::command]
pub fn app_run_id() -> u64 {
    static RUN: std::sync::OnceLock<u64> = std::sync::OnceLock::new();
    *RUN.get_or_init(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(1)
    })
}

/// The language the UI shows (already resolved from the setting), for the tray and notifications.
#[tauri::command]
pub async fn set_ui_language(app: AppHandle, language: String) -> CmdResult<()> {
    if crate::i18n::set_language(&language) {
        crate::tray::relabel(&app);
    }
    Ok(())
}

/// Settings › General › "Remove downloads whose files were deleted" (the main window asks when it
/// comes to the front). Returns how many were removed.
#[tauri::command]
pub async fn remove_deleted_files(core: State<'_, Core>) -> CmdResult<usize> {
    Ok(core.remove_deleted_files().await)
}

#[tauri::command]
pub async fn show_main(app: AppHandle) -> CmdResult<()> {
    windows::show_main(&app);
    Ok(())
}

/// May this window take the keyboard focus when it shows? Background opens (a browser
/// download while xr11 sits in the tray) show without stealing focus.
#[tauri::command]
pub async fn window_may_focus(window: tauri::WebviewWindow) -> CmdResult<bool> {
    Ok(windows::window_may_focus(window.label()))
}

/// Tools: read files (kind, size, problems) for convert / make-smaller / ZIP.
#[tauri::command]
pub async fn media_inspect(
    core: State<'_, Core>,
    paths: Vec<String>,
) -> CmdResult<Vec<prism_core::media::MediaInfo>> {
    Ok(core
        .media_inspect(paths.into_iter().map(PathBuf::from).collect())
        .await)
}

/// Tools: what "Make smaller" would do with each file (no work done).
#[tauri::command]
pub async fn media_plan(
    core: State<'_, Core>,
    files: Vec<prism_core::media::MediaInfo>,
    target_bytes: u64,
) -> CmdResult<Vec<prism_core::media::ShrinkPlan>> {
    Ok(core.media_plan(&files, target_bytes))
}

/// Tools: start convert / make-smaller / ZIP jobs; they run in the background.
#[tauri::command]
pub async fn media_start(
    core: State<'_, Core>,
    req: prism_core::media::MediaRequest,
) -> CmdResult<Vec<prism_core::media::MediaJob>> {
    core.media_start(req).map_err(err)
}

/// Tools: current jobs (the window also hears every change as `mediaJob` events).
#[tauri::command]
pub async fn media_jobs(core: State<'_, Core>) -> CmdResult<Vec<prism_core::media::MediaJob>> {
    Ok(core.media_jobs())
}

/// Tools: stop a job (a queued one doesn't start).
#[tauri::command]
pub async fn media_cancel(core: State<'_, Core>, id: String) -> CmdResult<()> {
    core.media_cancel(&id);
    Ok(())
}

/// Tools: remove finished jobs from the list.
#[tauri::command]
pub async fn media_clear(core: State<'_, Core>) -> CmdResult<Vec<prism_core::media::MediaJob>> {
    Ok(core.media_clear())
}

/// Which antivirus scanner the settings resolve to (honesty row in Settings).
#[tauri::command]
pub async fn antivirus_status(
    core: State<'_, Core>,
) -> CmdResult<prism_core::antivirus::ScannerStatus> {
    Ok(prism_core::antivirus::status(&core.settings().antivirus))
}

/// Where a category's files go (single source of truth for the UI's folder suggestions).
#[tauri::command]
pub async fn resolve_save_dir(core: State<'_, Core>, category_id: String) -> CmdResult<String> {
    Ok(core
        .category_folder(&category_id)
        .to_string_lossy()
        .into_owned())
}

/// Can a schedule wake the computer (Windows wake timers; macOS `pmset` and Linux `rtcwake`
/// need administrator rights, so the toggle is off there).
#[tauri::command]
pub async fn wake_supported() -> CmdResult<bool> {
    Ok(cfg!(windows))
}

#[tauri::command]
pub async fn set_autostart(app: AppHandle, enabled: bool) -> CmdResult<bool> {
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    if enabled { al.enable() } else { al.disable() }.map_err(err)?;
    al.is_enabled().map_err(err)
}

#[tauri::command]
pub async fn quit_app(app: AppHandle) {
    crate::quit(&app).await
}

#[tauri::command]
pub async fn free_space(path: PathBuf) -> CmdResult<Option<u64>> {
    Ok(prism_core::platform::available_space(&path))
}

#[tauri::command]
pub async fn clipboard_read() -> CmdResult<String> {
    Ok({
        arboard::Clipboard::new()
            .and_then(|mut c| c.get_text())
            .unwrap_or_default()
    })
}

#[tauri::command]
pub async fn clipboard_write(text: String) -> CmdResult<()> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.set_text(text))
        .map_err(err)
}

#[tauri::command]
pub async fn data_dir(app: AppHandle) -> CmdResult<PathBuf> {
    Ok(app.state::<Core>().data_dir().to_path_buf())
}

#[cfg(test)]
mod ollama_tests {
    use super::{parse_ollama_progress, valid_ollama_model_name};

    #[test]
    fn validates_ollama_model_names_without_accepting_path_syntax() {
        assert!(valid_ollama_model_name("qwen3:8b"));
        assert!(valid_ollama_model_name("library/llama3.2:latest"));
        assert!(!valid_ollama_model_name(""));
        assert!(!valid_ollama_model_name("../outside"));
        assert!(!valid_ollama_model_name("qwen 3"));
        assert!(!valid_ollama_model_name("qwen;rm -rf"));
    }

    #[test]
    fn parses_ollama_progress_and_reports_server_errors() {
        let progress = parse_ollama_progress(
            "qwen3:8b",
            br#"{"status":"pulling model","completed":25,"total":100}"#,
        )
        .unwrap()
        .unwrap();
        assert_eq!(progress.model, "qwen3:8b");
        assert_eq!(progress.status, "pulling model");
        assert_eq!(progress.completed, Some(25));
        assert_eq!(progress.total, Some(100));
        assert!(parse_ollama_progress("missing", br#"{"error":"model not found"}"#).is_err());
    }
}
