// Pure presentation helpers: how an item's state, type and numbers are shown.

import type { IconName } from "../design/icons/names";
import { fileExtension, formatBytes, hostOf, percent } from "./format";
import { t, tk } from "./i18n";
import type { Category, DownloadItem, Progress, Status } from "./types";
import { formatRange, ltr } from "./videoPart";

export type Tone = "accent" | "success" | "warning" | "danger" | "info" | "neutral";
export type ProgressState = "active" | "paused" | "queued" | "completed" | "error";

export interface StatusView {
  label: string;
  /** Longer text for tooltips / the status column (error message, queue position…). */
  detail: string;
  tone: Tone;
  icon: IconName;
  bar: ProgressState;
}

const STATUS: Record<Status, Omit<StatusView, "detail">> = {
  idle: { label: tk("Stopped"), tone: "neutral", icon: "status-paused", bar: "queued" },
  queued: { label: tk("Queued"), tone: "neutral", icon: "status-queued", bar: "queued" },
  connecting: { label: tk("Connecting"), tone: "accent", icon: "status-waiting", bar: "active" },
  downloading: { label: tk("Downloading"), tone: "accent", icon: "status-downloading", bar: "active" },
  retrying: { label: tk("Retrying"), tone: "warning", icon: "status-waiting", bar: "paused" },
  paused: { label: tk("Paused"), tone: "warning", icon: "status-paused", bar: "paused" },
  processing: { label: tk("Processing"), tone: "info", icon: "status-merging", bar: "active" },
  completed: { label: tk("Completed"), tone: "success", icon: "status-completed", bar: "completed" },
  failed: { label: tk("Failed"), tone: "danger", icon: "status-error", bar: "error" },
};

export function statusView(item: DownloadItem, progress?: Progress | null): StatusView {
  const status = progress?.status ?? item.status;
  const base = STATUS[status] ?? STATUS.idle;
  const label = t(base.label);
  let detail = label;
  if (status === "failed" && item.error) detail = item.error;
  else if (status === "downloading" && progress?.serverLimit != null) detail = t("Server allows {count} connections", { count: progress.serverLimit });
  else if (["connecting", "downloading", "retrying", "processing"].includes(status) && progress?.detail) detail = progress.detail;
  else if (status === "connecting") detail = t("Connecting…");
  return { ...base, label, detail };
}

/** Offer one-click retry only for failures likely to clear on another attempt. */
export function canRetryFailure(message?: string | null): boolean {
  return !!message && /HTTP (?:408|425|429|5\d\d)|rate limit|network problem|timed out|connection reset|server asked xr11 to retry/i.test(message);
}

/** Title-row status filter, applied on top of the sidebar view. */
export function matchesFilter(status: Status, filter: "all" | "active" | "queued" | "completed" | "failed"): boolean {
  switch (filter) {
    case "all":
      return true;
    case "active":
      return ["connecting", "downloading", "retrying", "processing"].includes(status);
    case "queued":
      return status === "queued" || status === "idle" || status === "paused";
    case "completed":
      return status === "completed";
    case "failed":
      return status === "failed";
  }
}

export const isUnfinished = (s: Status) => s !== "completed";
export const canPause = (s: Status) => ["queued", "connecting", "downloading", "retrying", "processing"].includes(s);
export const canResume = (s: Status) => ["idle", "paused", "failed"].includes(s);

/** Done bytes, total and 0..1 fraction (null when the size is unknown). A part of a video being
 *  cut has no size until it's done; its share done comes with the progress instead. */
export function progressOf(item: DownloadItem, progress?: Progress | null) {
  const done = progress?.downloaded ?? item.downloaded;
  const share = item.status === "completed" ? null : progress?.fraction;
  const total = share != null ? null : (progress?.size ?? item.size ?? null);
  const pct = item.status === "completed" ? 100 : share != null ? Math.min(100, Math.max(0, share * 100)) : percent(done, total);
  return { done, total, fraction: pct == null ? null : pct / 100, pct };
}

export function formatPct(pct: number | null): string {
  if (pct == null) return "—";
  if (pct >= 100) return "100%";
  return `${pct.toFixed(1)}%`;
}

/** "3.64 GB / 5.83 GB", or just the total once complete. */
export function bytesLine(item: DownloadItem, progress?: Progress | null): string {
  const { done, total } = progressOf(item, progress);
  if (item.status === "completed") return formatBytes(total ?? done);
  if (!total) return done ? formatBytes(done) : "";
  return `${formatBytes(done)} / ${formatBytes(total)}`;
}

// ---- file types -------------------------------------------------------------------

const EXT: Record<string, { icon: IconName; tint: string }> = {};
const add = (exts: string, icon: IconName, tint: string) => exts.split(" ").forEach((e) => (EXT[e] = { icon, tint }));
add("mp4 mkv webm mov avi m4v flv wmv ts m3u8 mpd", "file-video", "--type-video");
add("mp3 m4a flac wav ogg opus aac wma", "file-audio", "--type-audio");
add("jpg jpeg png gif webp avif bmp svg tif tiff heic raw", "file-image", "--type-image");
add("zip rar 7z tar gz xz zst bz2 tgz cab", "file-archive", "--type-archive");
add("pdf", "file-pdf", "--type-document");
add("doc docx txt md rtf odt xls xlsx csv ppt pptx epub", "file-document", "--type-document");
add("exe msi msix appx dmg pkg deb rpm appimage apk", "file-exe", "--type-program");
add("gguf ggml safetensors onnx pt pth ckpt tflite model weights", "model", "--type-program");
add("iso img vhd vhdx", "disk-image", "--type-program");
add("ttf otf woff woff2", "file-font", "--type-other");
add("js ts py rs go c cpp java json xml html css sh", "file-code", "--type-other");
add("torrent", "torrent", "--type-other");

export function fileVisual(item: Pick<DownloadItem, "fileName" | "kind" | "category">): { icon: IconName; tint: string } {
  if (item.kind === "torrent") return { icon: "magnet", tint: "--type-archive" };
  const byExt = EXT[fileExtension(item.fileName)];
  if (byExt) return byExt;
  if (item.kind === "video" || item.kind === "hls" || item.kind === "dash" || item.category === "video")
    return { icon: "file-video", tint: "--type-video" };
  if (item.category === "music") return { icon: "file-audio", tint: "--type-audio" };
  return { icon: "file", tint: "--type-other" };
}

const CATEGORY_ICONS: Record<string, IconName> = {
  video: "video",
  music: "music",
  documents: "documents",
  programs: "programs",
  compressed: "compressed",
  images: "images",
  other: "other",
  models: "model",
};

// Built-in categories and queues come from the core with English names: show them translated
// while they keep that name (a renamed one shows as typed). Folders on disk keep the real name.
const BUILTIN_NAMES = new Set([
  tk("Video"),
  tk("Music"),
  tk("Documents"),
  tk("Programs"),
  tk("Compressed"),
  tk("Images"),
  tk("Other"),
  tk("AI models"),
  tk("Main queue"),
  tk("One at a time"),
]);

/** A category's or queue's name as shown in the UI. */
export const displayName = (name: string): string => (BUILTIN_NAMES.has(name) ? t(name) : name);

/** The category of a set of files (a torrent): the one its largest file belongs to, else "other". */
export function categoryForFiles(files: { path: string; size: number }[], categories: Pick<Category, "id" | "extensions">[]): string {
  const biggest = files.reduce<{ path: string; size: number } | null>((a, f) => (!a || f.size > a.size ? f : a), null);
  const ext = biggest ? fileExtension(biggest.path) : "";
  const match = ext ? categories.find((c) => c.extensions.some((e) => e.replace(/^\./, "").toLowerCase() === ext)) : undefined;
  return match?.id ?? "other";
}

export function categoryIcon(c: Pick<Category, "id" | "builtin">): IconName {
  return CATEGORY_ICONS[c.id] ?? "custom-folder";
}

/** "host · category" meta line under a file name. */
export function metaLine(item: DownloadItem, categoryName: string): string {
  const host = item.media?.site || hostOf(item.finalUrl || item.url) || (item.url.startsWith("magnet:") ? "BitTorrent" : "");
  const quality = item.media?.quality;
  const cat = displayName(categoryName);
  const part = item.media?.section ? t("Part {range}", { range: ltr(formatRange(item.media.section)) }) : null;
  return [host, quality || cat, part].filter(Boolean).join(" · ");
}

// ---- input helpers ------------------------------------------------------------------

const URL_RE = /^(https?|ftps?):\/\/[^\s]+$/i;

export function looksLikeUrl(text: string): boolean {
  const s = text.trim();
  return URL_RE.test(s) || isTorrentLink(s);
}

export function isTorrentLink(url: string): boolean {
  const u = url.trim().toLowerCase();
  return u.startsWith("magnet:?") || /\.torrent(?:[?#].*)?$/.test(u);
}

/** A pasted Instagram photo post/carousel. Reels stay in the existing video picker. */
export function isInstagramPhotoPost(url: string): boolean {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase();
    return u.protocol === "https:" && (host === "instagram.com" || host === "www.instagram.com" || host === "m.instagram.com") && /^\/p\/[A-Za-z0-9_-]+(?:\/|$)/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Private Telegram chat and invite links do not expose a stable download URL to xr11. */
export function isTelegramPrivateLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (!/^https?:$/.test(u.protocol)) return false;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "t.me" && host !== "telegram.me") return false;
    const parts = u.pathname.split("/").filter(Boolean);
    return parts[0] === "c" || parts[0] === "joinchat" || parts[0]?.startsWith("+") === true;
  } catch {
    return false;
  }
}

/** A Telegram message URL that can identify one attachment for local download. */
export function isTelegramMessageLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol === "tg:" && u.hostname.toLowerCase() === "privatepost") {
      const channel = Number(u.searchParams.get("channel"));
      const post = Number(u.searchParams.get("post"));
      return Number.isSafeInteger(channel) && channel > 0 && Number.isSafeInteger(post) && post > 0;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "t.me" && host !== "telegram.me") return false;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length === 3 && parts[0] === "c") return /^\d+$/.test(parts[1]!) && /^[1-9]\d*$/.test(parts[2]!);
    const [peer, message] = parts.length === 2 ? parts : parts.length === 3 && parts[0] === "s" ? parts.slice(1) : [];
    return !!peer && peer !== "c" && !peer.startsWith("+") && peer !== "joinchat" && /^[1-9]\d*$/.test(message ?? "");
  } catch {
    return false;
  }
}

/** Keep equal to `VIDEO_SITES` in prism-core `manager/capture.rs` (and the extension's `DEFAULT_VIDEO_SITES`). */
const VIDEO_SITES = [
  "youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "vimeo.com",
  "twitch.tv",
  "x.com",
  "twitter.com",
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "fb.watch",
  "reddit.com",
  "dailymotion.com",
  "soundcloud.com",
  "bilibili.com",
  "rumble.com",
  "streamable.com",
  "bandcamp.com",
  "ted.com",
  "nicovideo.jp",
  "odysee.com",
  "vk.com",
  "vk.ru",
  "vkvideo.ru",
  "ok.ru",
  "linkedin.com",
  "snapchat.com",
  "hotstar.com",
  "jiohotstar.com",
  "t.me",
  "telegram.me",
];

/** A page on a known video site (not a direct file): the quality picker opens for it. Mirrors core `is_video_page`. */
export function looksLikeVideoPage(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.replace(/^(www\.|m\.)+/, "");
  if (host === "t.me" || host === "telegram.me") {
    const parts = u.pathname.split("/").filter(Boolean);
    const [channel, message] = parts.length === 2
      ? parts
      : parts.length === 3 && parts[0] === "s"
        ? parts.slice(1)
        : [];
    return !!channel && channel !== "c" && !channel.startsWith("+") && !!message && /^[0-9]+$/.test(message) && /[1-9]/.test(message);
  }
  if (!VIDEO_SITES.some((s) => host === s || host.endsWith(`.${s}`))) return false;
  const last = u.pathname.split("/").pop() ?? "";
  const dot = last.lastIndexOf(".");
  const ext = dot >= 0 ? last.slice(dot + 1) : "";
  return !(ext && ext.length <= 4 && ext !== "html" && ext !== "php");
}

/** Extract URLs from dropped/pasted text (uri-list or plain text). */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s\r\n]+/)) {
    let s = raw.trim().replace(/^[([{<"'`]+/, "").replace(/[,'"`.;!?}>]+$/, "");
    for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
      while (s.endsWith(close) && s.split(close).length > s.split(open).length) s = s.slice(0, -1);
    }
    if (!s || s.startsWith("#")) continue;
    if (looksLikeUrl(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

/** Middle-truncate a file name keeping its extension. */
export function middleTruncate(name: string, max = 48): string {
  if (name.length <= max) return name;
  const ext = fileExtension(name);
  const tail = ext ? ext.length + 6 : 8;
  return `${name.slice(0, max - tail - 1)}…${name.slice(name.length - tail)}`;
}
