use prism_core::manager::Core;
use prism_core::model::{DownloadItem, Status};
use prism_telegram::{TelegramConnector, TelegramTransferCommand};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use tokio::sync::{Mutex, watch};

#[derive(Clone, Default)]
pub(crate) struct TelegramJobs {
    senders: Arc<Mutex<HashMap<String, watch::Sender<TelegramTransferCommand>>>>,
    admission: Arc<Mutex<()>>,
}

impl TelegramJobs {
    pub(crate) async fn start(
        &self,
        item: DownloadItem,
        core: Core,
        connector: Arc<TelegramConnector>,
        app: AppHandle,
    ) -> Result<(), String> {
        let Some(item) = core
            .prepare_telegram_item(&item.id)
            .map_err(|error| error.to_string())?
        else {
            return Ok(());
        };
        if item.kind != prism_core::model::ItemKind::Telegram {
            return Err("This is not a Telegram download".into());
        }
        let mut senders = self.senders.lock().await;
        if let Some(sender) = senders.get(&item.id) {
            sender
                .send(TelegramTransferCommand::Run)
                .map_err(|_| "Telegram transfer stopped; press Resume to restart it".to_string())?;
            core.update_telegram_progress(
                &item.id,
                Status::Downloading,
                item.downloaded,
                item.size,
                0,
                None,
            )
            .map_err(|error| error.to_string())?;
            return Ok(());
        }

        let (sender, receiver) = watch::channel(TelegramTransferCommand::Run);
        senders.insert(item.id.clone(), sender);
        drop(senders);
        core.update_telegram_progress(
            &item.id,
            Status::Connecting,
            item.downloaded,
            item.size,
            0,
            None,
        )
        .map_err(|error| error.to_string())?;

        let id = item.id.clone();
        let registry = Arc::clone(&self.senders);
        let overwrite = item
            .request
            .as_ref()
            .and_then(|request| request.get("destination"))
            .and_then(|destination| destination.get("conflict"))
            .and_then(serde_json::Value::as_str)
            == Some("overwrite");
        tokio::spawn(async move {
            let final_path = item.path();
            let partial_path = partial_path(&item);
            let mut last_bytes = item.downloaded;
            let mut last_tick = Instant::now();
            let progress_control = receiver.clone();
            let result = connector
                .download_message_managed(
                    &item.url,
                    &final_path,
                    &partial_path,
                    overwrite,
                    receiver,
                    |progress| {
                        let now = Instant::now();
                        let elapsed = now.duration_since(last_tick).as_secs_f64();
                        let speed = if elapsed > 0.0 {
                            progress.downloaded.saturating_sub(last_bytes) as f64 / elapsed
                        } else {
                            0.0
                        } as u64;
                        last_bytes = progress.downloaded;
                        last_tick = now;
                        let status = match *progress_control.borrow() {
                            TelegramTransferCommand::Pause => Status::Paused,
                            _ => Status::Downloading,
                        };
                        let _ = core.update_telegram_progress(
                            &id,
                            status,
                            progress.downloaded,
                            progress.size,
                            speed,
                            None,
                        );
                        let _ = app.emit("telegram-progress", &progress);
                    },
                )
                .await;
            registry.lock().await.remove(&id);
            match result {
                Ok(Some(download)) => {
                    let _ = core.finish_telegram_item(&id, download.size);
                }
                Ok(None) => {
                    // Delete cancels and removes the partial; pause waits in the transfer task.
                }
                Err(error) => {
                    let current = core.item(&id);
                    let downloaded = current
                        .as_ref()
                        .map(|current| current.downloaded)
                        .unwrap_or(item.downloaded);
                    let size = current
                        .as_ref()
                        .and_then(|current| current.size)
                        .or(item.size);
                    let _ = core.update_telegram_progress(
                        &id,
                        Status::Failed,
                        downloaded,
                        size,
                        0,
                        Some(error.to_string()),
                    );
                }
            }
        });
        Ok(())
    }

    pub(crate) async fn pause(&self, id: &str) -> bool {
        let senders = self.senders.lock().await;
        senders
            .get(id)
            .is_some_and(|sender| sender.send(TelegramTransferCommand::Pause).is_ok())
    }

    pub(crate) async fn cancel(&self, item: &DownloadItem) {
        let sender = self.senders.lock().await.get(&item.id).cloned();
        if let Some(sender) = sender {
            let _ = sender.send(TelegramTransferCommand::Cancel);
        } else {
            let _ = tokio::fs::remove_file(partial_path(item)).await;
        }
    }

    /// Admit queued Telegram items into running queues without exceeding each queue's
    /// shared concurrency limit. Called after queue changes and by the desktop scheduler.
    pub(crate) async fn admit_queued(
        &self,
        core: Core,
        connector: Arc<TelegramConnector>,
        app: AppHandle,
    ) {
        let _admission = self.admission.lock().await;
        let snapshot = core.bootstrap();
        for queue in snapshot.queues.iter().filter(|queue| queue.running) {
            let limit = queue.max_concurrent.max(1) as usize;
            let mut active = snapshot
                .items
                .iter()
                .filter(|item| {
                    item.queue_id.as_deref() == Some(queue.id.as_str()) && item.status.is_active()
                })
                .count();
            if active >= limit {
                continue;
            }
            let mut waiting: Vec<_> = snapshot
                .items
                .iter()
                .filter(|item| {
                    item.kind == prism_core::model::ItemKind::Telegram
                        && item.queue_id.as_deref() == Some(queue.id.as_str())
                        && item.status == Status::Queued
                        && !item.trashed
                })
                .cloned()
                .collect();
            waiting.sort_by_key(|item| item.position);
            for item in waiting {
                if active >= limit {
                    break;
                }
                match crate::commands::configure_telegram_from_keyring(&app, &connector).await {
                    Ok(true) => match self
                        .start(item.clone(), core.clone(), connector.clone(), app.clone())
                        .await
                    {
                        Ok(()) => active += 1,
                        Err(error) => {
                            let _ = core.update_telegram_progress(
                                &item.id,
                                Status::Failed,
                                item.downloaded,
                                item.size,
                                0,
                                Some(error),
                            );
                        }
                    },
                    Ok(false) => {
                        let _ = core.update_telegram_progress(
                            &item.id,
                            Status::Failed,
                            item.downloaded,
                            item.size,
                            0,
                            Some("Connect a Telegram account in Settings → Telegram first".into()),
                        );
                    }
                    Err(error) => {
                        let _ = core.update_telegram_progress(
                            &item.id,
                            Status::Failed,
                            item.downloaded,
                            item.size,
                            0,
                            Some(error),
                        );
                    }
                }
            }
        }
    }
}

fn partial_path(item: &DownloadItem) -> std::path::PathBuf {
    item.save_dir.join(format!(".{}.telegram.part", item.id))
}
