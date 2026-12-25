//! User-requested page galleries. gallery-dl only resolves media URLs; xr11 keeps selection,
//! naming, destination, and transfers in its normal download queue.

use super::{Core, ItemPatch, NewItem, StartMode};
use crate::model::{DownloadItem, ItemKind};
use anyhow::{Context, Result, anyhow};
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::net::IpAddr;
use std::path::PathBuf;
use std::time::Duration;
use tokio::process::Command;
use url::Url;

const MAX_GALLERY_IMAGES: usize = 50;
const MAX_TELEGRAM_PAGE_BYTES: usize = 4 << 20;
const GALLERY_PROBE_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryImage {
    /// 1-based position in the page gallery. The UI sends this back with the selected URL.
    pub index: u32,
    pub url: String,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryPreview {
    /// Clean page address used as the download referer; query tokens are not forwarded.
    pub page_url: String,
    pub title: String,
    pub images: Vec<GalleryImage>,
    /// The extractor returned some images but also exited with a failure status.
    pub partial: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct GalleryDecision {
    pub page_url: String,
    pub images: Vec<GallerySelection>,
    pub save_dir: Option<PathBuf>,
    pub mode: StartMode,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GallerySelection {
    pub index: u32,
    pub url: String,
}

impl Core {
    /// Resolve still images from one user-selected page supported by gallery-dl.
    pub async fn probe_gallery(&self, page_url: &str) -> Result<GalleryPreview> {
        let (source_url, referer_url) = gallery_page(page_url)?;
        let page = Url::parse(&referer_url)?;
        if is_telegram_public_post(&page) {
            return probe_telegram_post(&source_url, &referer_url).await;
        }
        let prefix = gallery_prefix(&page);
        let title = instagram_shortcode(&page)
            .map(|code| format!("Instagram post {code}"))
            .unwrap_or_else(|| format!("Images from {}", page.host_str().unwrap_or("page")));
        let settings = self.settings();
        let program = if settings.video.gallery_dl_path.trim().is_empty() {
            "gallery-dl".into()
        } else {
            settings.video.gallery_dl_path.trim().to_string()
        };

        let mut command = Command::new(&program);
        command
            .arg("--config-ignore")
            .arg("--no-input")
            .arg("--get-urls")
            .arg("--range")
            .arg(format!("1-{MAX_GALLERY_IMAGES}"));
        let browser = settings.video.cookies_from_browser.trim();
        if !browser.is_empty() {
            command.arg("--cookies-from-browser").arg(browser);
        }
        command.arg(source_url).kill_on_drop(true);

        let output = tokio::time::timeout(GALLERY_PROBE_TIMEOUT, command.output())
            .await
            .map_err(|_| anyhow!("gallery-dl took too long to read this page"))?
            .with_context(|| {
                format!(
                    "Could not start gallery-dl. Install gallery-dl or set its executable path in Settings → Video & streams → Custom tool paths. ({program})"
                )
            })?;

        let partial = !output.status.success();
        let mut seen = HashSet::new();
        let mut images = Vec::new();
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let url = line.trim();
            if url.is_empty() || !seen.insert(url.to_string()) {
                continue;
            }
            let Some(extension) = image_extension(url) else {
                continue;
            };
            if images.len() >= MAX_GALLERY_IMAGES {
                break;
            }
            let index = images.len() as u32 + 1;
            images.push(GalleryImage {
                index,
                url: url.to_string(),
                file_name: format!("{prefix}_{index:02}.{extension}"),
            });
        }

        if images.is_empty() {
            if partial {
                return Err(anyhow!(gallery_probe_error(&output.stderr)));
            }
            return Err(anyhow!(
                "No downloadable photos were found on this page. Check that gallery-dl supports it and that it contains still images."
            ));
        }

        Ok(GalleryPreview {
            page_url: referer_url,
            title,
            images,
            partial,
        })
    }

    /// Add the selected gallery images to xr11's normal queue.
    pub fn confirm_gallery(&self, decision: GalleryDecision) -> Result<Vec<DownloadItem>> {
        let (_, page_url) = gallery_page(&decision.page_url)?;
        let page = Url::parse(&page_url)?;
        let prefix = gallery_prefix(&page);
        if decision.images.is_empty() || decision.images.len() > MAX_GALLERY_IMAGES {
            return Err(anyhow!("Select between 1 and {MAX_GALLERY_IMAGES} images"));
        }

        let mut seen_urls = HashSet::new();
        let mut seen_indices = HashSet::new();
        let mut items = Vec::with_capacity(decision.images.len());
        for selection in decision.images {
            if selection.index == 0
                || selection.index as usize > MAX_GALLERY_IMAGES
                || !seen_indices.insert(selection.index)
            {
                return Err(anyhow!("The selected gallery image list is invalid"));
            }
            let extension = image_extension(&selection.url)
                .ok_or_else(|| anyhow!("The selected URL is not a supported image"))?;
            if !seen_urls.insert(selection.url.clone()) {
                continue;
            }
            items.push(NewItem {
                url: selection.url,
                kind: Some(ItemKind::Http),
                file_name: Some(format!("{prefix}_{:02}.{extension}", selection.index)),
                save_dir: decision.save_dir.clone(),
                category: Some("images".into()),
                description: format!(
                    "Gallery image {} from {}",
                    selection.index,
                    page.host_str().unwrap_or("page")
                ),
                referer: Some(page_url.clone()),
                ..Default::default()
            });
        }
        if items.is_empty() {
            return Err(anyhow!("No valid images were selected"));
        }
        self.add_items(items, decision.mode)
    }

    /// Re-resolve the selected image from its original page after a signed CDN URL expires.
    pub async fn refresh_gallery_item(&self, id: &str) -> Result<DownloadItem> {
        let item = self
            .item(id)
            .ok_or_else(|| anyhow!("The gallery download no longer exists"))?;
        if item.category != "images" || !item.description.starts_with("Gallery image ") {
            return Err(anyhow!(
                "This download does not have a refreshable gallery source"
            ));
        }
        let identity = gallery_image_identity(&item.url)
            .ok_or_else(|| anyhow!("The original gallery image URL could not be read"))?;
        let page_url = item
            .referer
            .as_deref()
            .ok_or_else(|| anyhow!("The original gallery page is not available"))?;
        let preview = self.probe_gallery(page_url).await?;
        let image = preview
            .images
            .iter()
            .find(|image| gallery_image_identity(&image.url).as_deref() == Some(identity.as_str()))
            .ok_or_else(|| {
                anyhow!("The image could not be matched after refreshing the source page; the download was left unchanged")
            })?;

        self.update_item(
            id,
            ItemPatch {
                url: Some(image.url.clone()),
                ..Default::default()
            },
        )?;
        self.redownload(id)?;
        self.item(id)
            .ok_or_else(|| anyhow!("The refreshed gallery download no longer exists"))
    }
}

/// Translate common extractor failures into safe next steps. Do not show raw stderr: it can
/// include signed URLs, account names, or other private page data.
fn gallery_probe_error(stderr: &[u8]) -> &'static str {
    let message = String::from_utf8_lossy(stderr).to_ascii_lowercase();
    if message.contains("no suitable extractor") || message.contains("unsupported url") {
        "gallery-dl does not support this page type. Check its supported sites and URL formats."
    } else if message.contains("unrecognized arguments: --cookies-from-browser")
        || message.contains("unknown option --cookies-from-browser")
    {
        "This gallery-dl version cannot read browser cookies. Update gallery-dl or turn off browser-cookie use in Settings."
    } else if message.contains("login required")
        || message.contains("authentication required")
        || message.contains("unauthorized")
        || message.contains("http error 401")
        || message.contains("status code 401")
        || message.contains("http error 403")
        || message.contains("status code 403")
        || message.contains("forbidden")
    {
        "This page requires sign-in or denied access. Sign in to the browser selected in Settings → Video & streams, then try again."
    } else if message.contains("too many requests")
        || message.contains("http error 429")
        || message.contains("status code 429")
    {
        "The site is limiting requests. Wait a little, then try again."
    } else {
        "gallery-dl could not read this page. Check that it is available and that the selected browser session is open."
    }
}

/// Resolve still photos from a public Telegram message preview. Telegram does not have a
/// gallery-dl extractor, but its public post HTML includes the photo CDN URL. Private `/c/`
/// message links are deliberately excluded and need the authenticated Telegram client.
async fn probe_telegram_post(source_url: &str, referer_url: &str) -> Result<GalleryPreview> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("xr11/", env!("CARGO_PKG_VERSION")))
        .timeout(GALLERY_PROBE_TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()?;
    let mut embed_url = Url::parse(source_url)?;
    embed_url.set_query(Some("embed=1&mode=tme"));
    let mut response = client
        .get(embed_url)
        .header(reqwest::header::ACCEPT, "text/html")
        .send()
        .await
        .context("Could not open the public Telegram post")?;
    if !response.status().is_success() {
        return Err(anyhow!("Telegram did not return this public post"));
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_TELEGRAM_PAGE_BYTES as u64)
    {
        return Err(anyhow!(
            "The public Telegram post page is unexpectedly large"
        ));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .context("Could not read the public Telegram post")?
    {
        if body.len().saturating_add(chunk.len()) > MAX_TELEGRAM_PAGE_BYTES {
            return Err(anyhow!(
                "The public Telegram post page is unexpectedly large"
            ));
        }
        body.extend_from_slice(&chunk);
    }
    let html = String::from_utf8_lossy(&body);
    let document = Html::parse_document(&html);
    let page = Url::parse(referer_url)?;
    let title = selector("meta[property='og:title']")
        .and_then(|selector| document.select(&selector).next())
        .and_then(|meta| meta.value().attr("content"))
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .unwrap_or("Telegram post")
        .to_string();

    let photo_selector = selector("a.tgme_widget_message_photo_wrap[style]")
        .ok_or_else(|| anyhow!("Telegram photo selector could not be prepared"))?;
    let photos: Vec<_> = document.select(&photo_selector).collect();
    if photos.is_empty() {
        return Err(anyhow!(
            "This public Telegram post does not expose downloadable still photos"
        ));
    }

    let mut candidates = Vec::new();
    if let Ok(background_url) = regex::Regex::new(r#"url\(\s*['"]?([^'")]+)"#) {
        for photo in photos {
            if let Some(style) = photo.value().attr("style") {
                candidates.extend(
                    background_url
                        .captures_iter(style)
                        .filter_map(|capture| capture.get(1).map(|value| value.as_str())),
                );
            }
        }
    }
    if let Some(selector) = selector("meta[property='og:image'], meta[name='twitter:image']") {
        candidates.extend(
            document
                .select(&selector)
                .filter_map(|meta| meta.value().attr("content")),
        );
    }

    let prefix = gallery_prefix(&page);
    let mut seen = HashSet::new();
    let mut images = Vec::new();
    for candidate in candidates {
        let Ok(url) = page.join(candidate) else {
            continue;
        };
        let url = url.to_string();
        let Some(extension) = image_extension(&url) else {
            continue;
        };
        if !seen.insert(url.clone()) {
            continue;
        }
        let index = images.len() as u32 + 1;
        images.push(GalleryImage {
            index,
            url,
            file_name: format!("{prefix}_{index:02}.{extension}"),
        });
        if images.len() >= MAX_GALLERY_IMAGES {
            break;
        }
    }
    if images.is_empty() {
        return Err(anyhow!(
            "This public Telegram post does not expose downloadable still photos"
        ));
    }

    Ok(GalleryPreview {
        page_url: referer_url.to_string(),
        title,
        images,
        partial: false,
    })
}

fn selector(query: &str) -> Option<Selector> {
    Selector::parse(query).ok()
}

fn is_telegram_public_post(url: &Url) -> bool {
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    if !matches!(
        host.as_str(),
        "t.me" | "www.t.me" | "telegram.me" | "www.telegram.me"
    ) {
        return false;
    }
    let Some(parts) = url
        .path_segments()
        .map(|segments| segments.filter(|part| !part.is_empty()).collect::<Vec<_>>())
    else {
        return false;
    };
    let (channel, message) = match parts.as_slice() {
        [channel, message] => (*channel, *message),
        [scope, channel, message] if *scope == "s" => (*channel, *message),
        _ => return false,
    };
    channel != "c"
        && !channel.starts_with('+')
        && !channel.is_empty()
        && !message.is_empty()
        && message.bytes().all(|b| b.is_ascii_digit())
        && message.bytes().any(|b| b != b'0')
}

/// Only hand HTTPS page URLs to the extractor. Strip query and fragment from the referer so a
/// signed source-page URL is not forwarded to an image CDN when the queued file is fetched.
fn gallery_page(input: &str) -> Result<(String, String)> {
    let mut parsed = Url::parse(input.trim()).context("Enter a valid web page URL")?;
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || !is_public_host(&host)
        || parsed.path() == "/"
    {
        return Err(anyhow!("Paste an HTTPS page URL with a public host"));
    }
    parsed.set_fragment(None);
    let source_url = parsed.to_string();
    parsed.set_query(None);
    Ok((source_url, parsed.to_string()))
}

fn is_public_host(host: &str) -> bool {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(ip) => {
                !ip.is_private()
                    && !ip.is_loopback()
                    && !ip.is_link_local()
                    && !ip.is_broadcast()
                    && !ip.is_unspecified()
                    && !ip.is_multicast()
                    && ip.octets()[0] != 0
            }
            IpAddr::V6(ip) => {
                !ip.is_loopback()
                    && !ip.is_unspecified()
                    && !ip.is_multicast()
                    && !ip.is_unique_local()
                    && !ip.is_unicast_link_local()
            }
        };
    }
    host.contains('.')
        && host != "localhost"
        && !host.ends_with(".localhost")
        && !host.ends_with(".local")
        && !host.ends_with(".internal")
}

fn instagram_shortcode(url: &Url) -> Option<&str> {
    let host = url.host_str()?.to_ascii_lowercase();
    if !(host == "instagram.com" || host.ends_with(".instagram.com")) {
        return None;
    }
    let parts: Vec<_> = url
        .path_segments()?
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() < 2 || parts[0] != "p" {
        return None;
    }
    let code = parts[1];
    (!code.is_empty()
        && code.len() <= 64
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
    .then_some(code)
}

fn gallery_prefix(url: &Url) -> String {
    if let Some(code) = instagram_shortcode(url) {
        return format!("instagram_{code}");
    }
    let identity = format!("{}{}", url.host_str().unwrap_or("page"), url.path());
    let digest = Sha256::digest(identity.as_bytes());
    format!("gallery_{}", hex::encode(&digest[..4]))
}

/// Extractors may return redirects or unrelated links. Only queue HTTPS files on public hosts
/// and recognized still-image extensions. Some CDNs put the extension in a query parameter.
fn image_extension(input: &str) -> Option<&'static str> {
    let url = Url::parse(input).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !is_public_host(&host)
    {
        return None;
    }
    let path = url.path().rsplit('/').next()?;
    let path_ext = path.rsplit_once('.').map(|(_, ext)| ext);
    let query_ext = url.query_pairs().find_map(|(key, value)| {
        matches!(key.to_ascii_lowercase().as_str(), "format" | "fm" | "ext")
            .then(|| value.to_ascii_lowercase())
    });
    let extension = query_ext.as_deref().or(path_ext)?.to_ascii_lowercase();
    match extension.as_str() {
        "jpg" | "jpeg" => Some("jpg"),
        "png" => Some("png"),
        "webp" => Some("webp"),
        "avif" => Some("avif"),
        "gif" => Some("gif"),
        _ => None,
    }
}

/// Signed CDN parameters expire or rotate. Keep stable query parameters while ignoring common
/// signature fields, so refreshes identify the same image without relying on result position.
fn gallery_image_identity(input: &str) -> Option<String> {
    let url = Url::parse(input).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    // Instagram and Facebook rotate the regional CDN subdomain on signed URL refreshes.
    // Those subdomains point at the same stable media paths, so compare the CDN family.
    let host = if host == "cdninstagram.com" || host.ends_with(".cdninstagram.com") {
        "cdninstagram.com"
    } else if host == "fbcdn.net" || host.ends_with(".fbcdn.net") {
        "fbcdn.net"
    } else {
        &host
    };
    let mut stable_query: Vec<String> = url
        .query_pairs()
        .filter_map(|(key, value)| {
            let key_lower = key.to_ascii_lowercase();
            let is_signature = matches!(
                key_lower.as_str(),
                "token"
                    | "sig"
                    | "signature"
                    | "expires"
                    | "expire"
                    | "expiry"
                    | "auth"
                    | "policy"
                    | "key-pair-id"
                    | "hdnea"
                    | "hdnts"
                    | "oe"
            ) || key_lower.starts_with("x-amz-")
                || key_lower.starts_with("x-goog-")
                || key_lower.starts_with("x-ms-")
                || key_lower.starts_with("_nc_");
            (!is_signature).then(|| format!("{key}={value}"))
        })
        .collect();
    stable_query.sort();
    let query = if stable_query.is_empty() {
        String::new()
    } else {
        format!("?{}", stable_query.join("&"))
    };
    Some(format!("{}{}{}", host, url.path(), query))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gallery_page_keeps_extractor_query_but_cleans_referer() {
        let (source, referer) =
            gallery_page("https://example.com/post/123?share_token=secret#preview").unwrap();

        assert_eq!(source, "https://example.com/post/123?share_token=secret");
        assert_eq!(referer, "https://example.com/post/123");
    }

    #[test]
    fn gallery_page_rejects_local_or_credentialed_sources() {
        for input in [
            "http://example.com/post/123",
            "https://127.0.0.1/post/123",
            "https://[::1]/post/123",
            "https://localhost/post/123",
            "https://files.internal/post/123",
            "https://user:password@example.com/post/123",
            "https://example.com:8443/post/123",
            "https://example.com/",
        ] {
            assert!(
                gallery_page(input).is_err(),
                "accepted unsafe page: {input}"
            );
        }
    }

    #[test]
    fn image_extension_accepts_only_supported_public_https_images() {
        assert_eq!(
            image_extension("https://cdn.example.com/photo?format=webp&token=secret"),
            Some("webp")
        );
        assert_eq!(
            image_extension("https://cdn.example.com/photo.JPG"),
            Some("jpg")
        );
        assert_eq!(image_extension("http://cdn.example.com/photo.jpg"), None);
        assert_eq!(image_extension("https://127.0.0.1/photo.jpg"), None);
        assert_eq!(image_extension("https://cdn.example.com/archive.zip"), None);
    }

    #[test]
    fn refresh_identity_ignores_rotating_signatures_and_cdn_region() {
        let original = "https://scontent-iad3-2.cdninstagram.com/v/t51.29350-15/media.jpg?stp=dst-jpg_e35&token=old&expires=123&_nc_cat=104";
        let refreshed = "https://scontent-ams4-1.cdninstagram.com/v/t51.29350-15/media.jpg?expires=456&_nc_cat=106&token=new&stp=dst-jpg_e35";

        assert_eq!(
            gallery_image_identity(original),
            gallery_image_identity(refreshed)
        );
        assert_ne!(
            gallery_image_identity(original),
            gallery_image_identity(
                "https://scontent-ams4-1.cdninstagram.com/v/t51.29350-15/other.jpg?stp=dst-jpg_e35"
            )
        );
    }

    #[test]
    fn public_telegram_message_links_are_distinguished_from_private_links() {
        let public = [
            "https://t.me/channel_name/123",
            "https://www.t.me/s/channel_name/123",
            "https://telegram.me/channel_name/123",
        ];
        for input in public {
            assert!(
                is_telegram_public_post(&Url::parse(input).unwrap()),
                "rejected {input}"
            );
        }
        for input in [
            "https://t.me/c/123456/789",
            "https://t.me/+invitehash",
            "https://t.me/channel_name",
            "https://t.me/channel_name/0",
        ] {
            assert!(
                !is_telegram_public_post(&Url::parse(input).unwrap()),
                "accepted {input}"
            );
        }
    }
}
